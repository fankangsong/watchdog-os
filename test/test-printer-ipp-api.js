#!/usr/bin/env node
/* Printer IPP 客户端与远程 CUPS API 测试（零依赖）。
 * 第一部分直接断言 server/api/ipp.ts 的纯函数（编解码 / URI / 状态映射 / 类型嗅探）；
 * 第二部分起假 CUPS（node:http），再 spawn server/index.ts 子进程，验证：
 *  - 读路径：CUPS-Get-Printers / Get-Jobs 的请求属性与响应映射、历史缓存
 *  - 写路径：Print-Job（测试页 / 文件）、Hold/Release/Cancel(+purge)、Resume+Enable
 *  - 连接与密码：connection 永不返回密码、密码仅内存、登出清空、Basic 头仅在设置密码后出现
 *  - 错误归一化：上游 401/403 → 502、坏包 → 502、断连 → 503;打印全程只打假 CUPS，不出纸。 */
'use strict';
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 3219;
const MOCK_PORT = 3220;
const UNREACHABLE = 'http://127.0.0.1:59996';
const BASE = `http://127.0.0.1:${PORT}`;
const MOCK_BASE = `http://127.0.0.1:${MOCK_PORT}`;
const ROOT = path.join(__dirname, '..');
const { DEFAULT_PASSWORD, DEFAULT_JWT_SECRET, createTestConfig, serverEnv } = require('./helpers/test-config');
const PASSWORD = DEFAULT_PASSWORD;
let passed = 0;
let failed = 0;
const ok = (n, c, x = '') => {
  if (c) passed++;
  else failed++;
  console.log(`${c ? 'PASS' : 'FAIL'} ${n}${x ? ' — ' + x : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- IPP 测试辅助：解析请求 / 构造响应 ---------------- */
const VALUE_TAGS = {
  int: 0x21,
  bool: 0x22,
  enum: 0x23,
  range: 0x33,
  text: 0x41,
  name: 0x42,
  keyword: 0x44,
  uri: 0x45,
  charset: 0x47,
  naturalLanguage: 0x48,
  mime: 0x49,
};

function parseIppRequest(buf) {
  const out = {
    versionMajor: buf[0],
    versionMinor: buf[1],
    operationId: buf.readUInt16BE(2),
    requestId: buf.readUInt32BE(4),
    groups: [],
    data: Buffer.alloc(0),
  };
  let off = 8;
  let cur = null;
  while (off < buf.length) {
    const tag = buf[off++];
    if (tag === 0x03) {
      out.data = buf.subarray(off);
      break;
    }
    if (tag < 0x10) {
      cur = { tag, attrs: [] };
      out.groups.push(cur);
      continue;
    }
    if (!cur) throw new Error('attribute before group');
    const nameLen = buf.readUInt16BE(off);
    off += 2;
    const name = buf.toString('utf8', off, off + nameLen);
    off += nameLen;
    const valLen = buf.readUInt16BE(off);
    off += 2;
    const raw = buf.subarray(off, off + valLen);
    off += valLen;
    let value;
    if (tag === 0x21 || tag === 0x23) value = raw.readInt32BE(0);
    else if (tag === 0x22) value = raw[0] !== 0;
    else if (tag === 0x33) value = [raw.readInt32BE(0), raw.readInt32BE(4)];
    else if (tag >= 0x41 && tag <= 0x4a) value = raw.toString('utf8');
    else value = Buffer.from(raw);
    if (!nameLen && cur.attrs.length) cur.attrs[cur.attrs.length - 1].values.push(value);
    else cur.attrs.push({ name, tag, value, values: [value] });
  }
  return out;
}

function findGroup(parsed, tag) {
  return parsed.groups.find((g) => g.tag === tag);
}
function attrValue(group, name) {
  const a = group && group.attrs.find((x) => x.name === name);
  return a ? a.value : undefined;
}
function attrValues(group, name) {
  const a = group && group.attrs.find((x) => x.name === name);
  return a ? a.values : [];
}
function attrAny(parsed, name) {
  for (const g of parsed.groups) {
    const a = g.attrs.find((x) => x.name === name);
    if (a) return a;
  }
  return undefined;
}

function encodeAttr(name, tag, values) {
  const parts = [];
  values.forEach((val, i) => {
    const nb = Buffer.from(i === 0 ? name : '', 'utf8');
    let vb;
    if (tag === VALUE_TAGS.int || tag === VALUE_TAGS.enum) {
      vb = Buffer.alloc(4);
      vb.writeInt32BE(val, 0);
    } else if (tag === VALUE_TAGS.bool) {
      vb = Buffer.from([val ? 1 : 0]);
    } else if (tag === VALUE_TAGS.range) {
      vb = Buffer.alloc(8);
      vb.writeInt32BE(val[0], 0);
      vb.writeInt32BE(val[1], 4);
    } else {
      vb = Buffer.from(String(val), 'utf8');
    }
    const head = Buffer.alloc(1 + 2 + nb.length + 2);
    head[0] = tag;
    head.writeUInt16BE(nb.length, 1);
    nb.copy(head, 3);
    head.writeUInt16BE(vb.length, 3 + nb.length);
    parts.push(head, vb);
  });
  return Buffer.concat(parts);
}

function buildIppResponse({ statusCode = 0, requestId = 1, groups = [] }) {
  const header = Buffer.alloc(8);
  header[0] = 2;
  header[1] = 0;
  header.writeUInt16BE(statusCode, 2);
  header.writeUInt32BE(requestId, 4);
  const chunks = [header];
  for (const g of groups) {
    chunks.push(Buffer.from([g.tag]));
    for (const a of g.attrs) chunks.push(encodeAttr(a.name, a.tag, a.values || [a.value]));
  }
  chunks.push(Buffer.from([0x03]));
  return Buffer.concat(chunks);
}

/** 快速构造常见分组：op 组（含 status-message）+ 附加分组 */
function successGroups(extraGroups = [], requestId = 1) {
  const groups = [
    { tag: 1, attrs: [{ name: 'attributes-charset', tag: 0x47, value: 'utf-8' }, { name: 'status-message', tag: 0x41, value: 'successful-ok' }] },
    ...extraGroups,
  ];
  return buildIppResponse({ statusCode: 0, requestId, groups });
}
function ippError(statusCode, message, requestId = 1) {
  return buildIppResponse({
    statusCode,
    requestId,
    groups: [{ tag: 1, attrs: [{ name: 'status-message', tag: 0x41, value: message }] }],
  });
}
function printerGroup(attrs) {
  return { tag: 4, attrs };
}
function jobGroup(attrs) {
  return { tag: 2, attrs };
}

/* ---------------- 进程内：ipp.ts 纯函数单测 ---------------- */
/** 生成隔离配置覆盖项（system + 打印机 / 文件根） */
function configOverrides({ printer = {}, fsRoots = [] } = {}) {
  return {
    system: {
      server: { port: PORT, host: '127.0.0.1', basePath: '/' },
      auth: { password: PASSWORD, username: '', jwtSecret: DEFAULT_JWT_SECRET },
    },
    apps: {
      files: { fsRoots },
      printer: {
        enabled: true,
        intervalMs: 600000,
        historyIntervalMs: 600000,
        cupsUrl: MOCK_BASE,
        cupsUser: 'fankangsong',
        ...printer,
      },
    },
  };
}
const unitTc = createTestConfig(configOverrides());
process.env.WATCHDOG_HOME = unitTc.dir;
require('tsx/cjs');
const ipp = require('../server/api/ipp.ts');

function pureTests() {
  /* encodeIppRequest：头部 / operation group 自动属性 / job group / document */
  const attrs = [
    { name: 'requesting-user-name', type: 'name', value: 'fankangsong' },
    { name: 'job-name', type: 'name', value: 'doc.pdf' },
    { name: 'document-format', type: 'mimeMediaType', value: 'application/pdf' },
    { name: 'media', type: 'keyword', value: 'A4', group: 'job' },
    { name: 'print-color-mode', type: 'keyword', value: 'monochrome', group: 'job' },
    { name: 'ColorModel', type: 'name', value: 'Gray', group: 'job' },
    { name: 'page-ranges', type: 'rangeOfInteger', value: [[1, 3], [5, 5]], group: 'job' },
  ];
  const doc = Buffer.from('%PDF-1.4 fake\n', 'utf8');
  const raw = ipp.encodeIppRequest('Print-Job', 'ipp://example:631/printers/FAKE', attrs, doc);
  const req = parseIppRequest(raw);
  ok('pure encode version 2.0', req.versionMajor === 2 && req.versionMinor === 0, `${req.versionMajor}.${req.versionMinor}`);
  ok('pure encode Print-Job op id', req.operationId === 0x0002, String(req.operationId));
  ok('pure encode requestId > 0', req.requestId > 0);
  const op = findGroup(req, 1);
  ok('pure encode charset/language', attrValue(op, 'attributes-charset') === 'utf-8' && attrValue(op, 'attributes-natural-language') === 'en');
  ok('pure encode printer-uri', attrValue(op, 'printer-uri') === 'ipp://example:631/printers/FAKE');
  ok('pure encode requesting-user-name', attrValue(op, 'requesting-user-name') === 'fankangsong');
  ok('pure encode job-name', attrValue(op, 'job-name') === 'doc.pdf');
  ok('pure encode document-format', attrValue(op, 'document-format') === 'application/pdf');
  const jg = findGroup(req, 2);
  ok('pure encode job group media', attrValue(jg, 'media') === 'A4');
  ok('pure encode job group color', attrValue(jg, 'print-color-mode') === 'monochrome' && attrValue(jg, 'ColorModel') === 'Gray');
  const pr = attrValues(jg, 'page-ranges');
  ok('pure encode page-ranges', JSON.stringify(pr) === JSON.stringify([[1, 3], [5, 5]]), JSON.stringify(pr));
  ok('pure encode document bytes', req.data.equals(doc), `${req.data.length} bytes`);

  /* 作业操作自动用 job-uri；purge-job 布尔；多值 keyword */
  const cancel = parseIppRequest(
    ipp.encodeIppRequest('Cancel-Job', 'ipp://example:631/jobs/42', [
      { name: 'job-id', type: 'integer', value: 42 },
      { name: 'purge-job', type: 'boolean', value: true },
    ])
  );
  const cop = findGroup(cancel, 1);
  ok('pure encode job op id', cancel.operationId === 0x0008);
  ok('pure encode job-uri auto', attrValue(cop, 'job-uri') === 'ipp://example:631/jobs/42');
  ok('pure encode job-id integer', attrValue(cop, 'job-id') === 42);
  ok('pure encode purge-job bool', attrValue(cop, 'purge-job') === true);

  const multi = parseIppRequest(
    ipp.encodeIppRequest('Get-Jobs', 'ipp://example:631/printers/FAKE', [
      { name: 'requested-attributes', type: 'keyword', value: ['job-id', 'job-name'] },
      { name: 'some-enum', type: 'enum', value: 7, group: 'job' },
      { name: 'single-range', type: 'rangeOfInteger', value: [8, 2147483647], group: 'job' },
    ])
  );
  const mop = findGroup(multi, 1);
  ok('pure encode multi-value keyword', JSON.stringify(attrValues(mop, 'requested-attributes')) === JSON.stringify(['job-id', 'job-name']));
  ok('pure encode enum', attrValue(findGroup(multi, 2), 'some-enum') === 7);
  ok('pure encode single range', JSON.stringify(attrValue(findGroup(multi, 2), 'single-range')) === JSON.stringify([8, 2147483647]));
  ok('pure encode job op uses job-uri for Hold', (() => {
    const r = parseIppRequest(ipp.encodeIppRequest('Hold-Job', 'ipp://x/jobs/1', []));
    return attrValue(findGroup(r, 1), 'job-uri') === 'ipp://x/jobs/1' && findGroup(r, 1).attrs.every((a) => a.name !== 'printer-uri');
  })());

  /* decodeIppResponse：分组 / 多值 / 布尔 / 整数 / 时间戳 */
  const respBuf = buildIppResponse({
    statusCode: 0,
    requestId: 77,
    groups: [
      { tag: 1, attrs: [{ name: 'status-message', tag: VALUE_TAGS.text, value: 'successful-ok' }] },
      printerGroup([
        { name: 'printer-name', tag: VALUE_TAGS.name, value: 'FAKE' },
        { name: 'printer-state', tag: VALUE_TAGS.enum, value: 4 },
        { name: 'printer-state-reasons', tag: VALUE_TAGS.keyword, values: ['media-empty', 'none'] },
        { name: 'printer-is-accepting-jobs', tag: VALUE_TAGS.bool, value: true },
      ]),
      jobGroup([
        { name: 'job-id', tag: VALUE_TAGS.int, value: 9 },
        { name: 'time-at-creation', tag: VALUE_TAGS.int, value: 1700000000 },
        { name: 'job-state', tag: VALUE_TAGS.enum, value: 5 },
      ]),
    ],
  });
  const resp = ipp.decodeIppResponse(respBuf);
  ok('pure decode header', resp.statusCode === 0 && resp.requestId === 77 && resp.versionMajor === 2);
  const dOp = ipp.findGroup(resp, 'operation-attributes-tag');
  const dPr = ipp.findGroup(resp, 'printer-attributes-tag');
  const dJob = ipp.findGroup(resp, 'job-attributes-tag');
  ok('pure decode op group', ipp.getAttr(dOp, 'status-message') === 'successful-ok');
  ok('pure decode printer attrs', ipp.getAttr(dPr, 'printer-name') === 'FAKE' && ipp.getAttr(dPr, 'printer-state') === 4 && ipp.getAttr(dPr, 'printer-is-accepting-jobs') === true);
  ok('pure decode multi-values', JSON.stringify(ipp.getAttrValues(dPr, 'printer-state-reasons')) === JSON.stringify(['media-empty', 'none']));
  ok('pure decode job attrs', ipp.getAttr(dJob, 'job-id') === 9 && ipp.getAttr(dJob, 'job-state') === 5);
  let badThrew = false;
  try {
    ipp.decodeIppResponse(Buffer.from([2, 0, 0, 0, 0, 0, 0, 1, 0x04, 0x42, 0x00, 0xff]));
  } catch (e) {
    badThrew = /Bad CUPS response/.test(e.message);
  }
  ok('pure decode malformed throws', badThrew);

  /* URI 构造 */
  ok('pure buildPrinterUri http→ipp', ipp.buildPrinterUri('http://192.168.100.10:631', 'L 130') === 'ipp://192.168.100.10:631/printers/L%20130');
  ok('pure buildJobUri', ipp.buildJobUri('http://192.168.100.10:631', '42') === 'ipp://192.168.100.10:631/jobs/42');
  ok('pure buildPrinterUri https→ipps', ipp.buildPrinterUri('https://cups.example:8443', 'FAKE') === 'ipps://cups.example:8443/printers/FAKE');
  ok('pure buildServerUri', ipp.buildServerUri('http://127.0.0.1:631') === 'ipp://127.0.0.1:631/');
  let invalidThrew = false;
  try {
    ipp.buildPrinterUri('ftp://x', 'FAKE');
  } catch (e) {
    invalidThrew = /Invalid CUPS URL/.test(e.message);
  }
  ok('pure invalid CUPS URL', invalidThrew);

  /* 状态映射 */
  ok('pure mapPrinterState', ipp.mapPrinterState(3) === 'idle' && ipp.mapPrinterState(4) === 'processing' && ipp.mapPrinterState(5) === 'stopped' && ipp.mapPrinterState(9) === 'unknown');
  ok('pure mapJobState', ipp.mapJobState(3) === 'pending' && ipp.mapJobState(4) === 'pending-held' && ipp.mapJobState(5) === 'processing' && ipp.mapJobState(6) === 'processing-stopped' && ipp.mapJobState(7) === 'canceled' && ipp.mapJobState(8) === 'aborted' && ipp.mapJobState(9) === 'completed' && ipp.mapJobState(99) === 'unknown');

  /* 文档类型嗅探 */
  ok('pure sniff PDF', ipp.sniffDocumentFormat(Buffer.from('%PDF-1.4\n')) === 'application/pdf');
  ok('pure sniff PS', ipp.sniffDocumentFormat(Buffer.from('%!PS-Adobe-3.0\n')) === 'application/postscript');
  ok('pure sniff PNG', ipp.sniffDocumentFormat(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])) === 'image/png');
  ok('pure sniff JPEG', ipp.sniffDocumentFormat(Buffer.from([0xff, 0xd8, 0xff, 0xe0])) === 'image/jpeg');
  ok('pure sniff GIF', ipp.sniffDocumentFormat(Buffer.from('GIF89a')) === 'image/gif');
  ok('pure sniff BMP', ipp.sniffDocumentFormat(Buffer.from('BM')) === 'image/bmp');
  ok('pure sniff TIFF', ipp.sniffDocumentFormat(Buffer.from([0x49, 0x49, 0x2a, 0x00])) === 'image/tiff' && ipp.sniffDocumentFormat(Buffer.from([0x4d, 0x4d, 0x00, 0x2a])) === 'image/tiff');
  ok('pure sniff text', ipp.sniffDocumentFormat(Buffer.from('hello 你好\n')) === 'text/plain');
  ok('pure sniff empty text', ipp.sniffDocumentFormat(Buffer.alloc(0)) === 'text/plain');
  ok('pure sniff binary null', ipp.sniffDocumentFormat(Buffer.from([0, 1, 2, 0, 255])) === null);
}

/* ---------------- 假 CUPS 服务端 ---------------- */
const mockRequests = [];
let mockServer;

function handleMock(req, res) {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    let parsed;
    try {
      parsed = parseIppRequest(body);
    } catch (e) {
      res.writeHead(400);
      return res.end(String(e.message));
    }
    const printerNameMatch = /\/printers\/([^/?]+)/.exec(req.url);
    const printerName = printerNameMatch ? decodeURIComponent(printerNameMatch[1]) : '';
    mockRequests.push({
      url: req.url,
      auth: req.headers.authorization || '',
      contentType: req.headers['content-type'] || '',
      parsed,
    });
    const opGroup = findGroup(parsed, 1);
    const jobGroupIn = findGroup(parsed, 2);
    const requestId = parsed.requestId;

    /* 按打印机名触发错误路径（用于错误归一化断言） */
    if (printerName === 'AUTHFAIL') {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="CUPS"', 'Content-Type': 'text/plain' });
      return res.end('Unauthorized');
    }
    if (printerName === 'DIGEST') {
      res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="CUPS", nonce="abc"' });
      return res.end('');
    }
    if (printerName === 'BADPACKET') {
      res.writeHead(200, { 'Content-Type': 'application/ipp' });
      return res.end('this is not ipp');
    }

    const send = (buf) => {
      res.writeHead(200, { 'Content-Type': 'application/ipp' });
      res.end(buf);
    };

    if (parsed.operationId === 0x4002) {
      /* CUPS-Get-Printers：两台打印机，分别覆盖 idle/usb 与 stopped/ipp */
      return send(
        successGroups(
          [
            printerGroup([
              { name: 'printer-name', tag: VALUE_TAGS.name, value: 'FAKE' },
              { name: 'printer-state', tag: VALUE_TAGS.enum, value: 3 },
              { name: 'printer-state-reasons', tag: VALUE_TAGS.keyword, values: ['none'] },
              { name: 'printer-state-message', tag: VALUE_TAGS.text, value: '' },
              { name: 'printer-is-accepting-jobs', tag: VALUE_TAGS.bool, value: true },
              { name: 'printer-make-and-model', tag: VALUE_TAGS.text, value: 'Test Printer' },
              { name: 'device-uri', tag: VALUE_TAGS.uri, value: 'usb://EPSON/L130?serial=ABC123' },
              { name: 'queued-job-count', tag: VALUE_TAGS.int, value: 2 },
              { name: 'printer-uri-supported', tag: VALUE_TAGS.uri, value: `ipp://127.0.0.1:${MOCK_PORT}/printers/FAKE` },
            ]),
            printerGroup([
              { name: 'printer-name', tag: VALUE_TAGS.name, value: 'STOPPED' },
              { name: 'printer-state', tag: VALUE_TAGS.enum, value: 5 },
              { name: 'printer-state-reasons', tag: VALUE_TAGS.keyword, values: ['media-empty', 'none'] },
              { name: 'printer-is-accepting-jobs', tag: VALUE_TAGS.bool, value: false },
              { name: 'printer-make-and-model', tag: VALUE_TAGS.text, value: 'Network Printer' },
              { name: 'device-uri', tag: VALUE_TAGS.uri, value: 'ipp://printer.local/ipp/print' },
              { name: 'queued-job-count', tag: VALUE_TAGS.int, value: 0 },
            ]),
          ],
          requestId
        )
      );
    }

    if (parsed.operationId === 0x000a) {
      /* Get-Jobs：按 printer + which-jobs 返回作业 */
      const which = attrValue(opGroup, 'which-jobs');
      if (printerName === 'FAKE' && which === 'completed') {
        return send(
          successGroups(
            [
              jobGroup([
                { name: 'job-id', tag: VALUE_TAGS.int, value: 41 },
                { name: 'job-name', tag: VALUE_TAGS.name, value: 'done.pdf' },
                { name: 'job-originating-user-name', tag: VALUE_TAGS.name, value: 'bob' },
                { name: 'job-originating-host-name', tag: VALUE_TAGS.name, value: '192.168.1.8' },
                { name: 'job-state', tag: VALUE_TAGS.enum, value: 9 },
                { name: 'job-k-octets', tag: VALUE_TAGS.int, value: 5 },
                { name: 'time-at-creation', tag: VALUE_TAGS.int, value: 1700000000 },
                { name: 'time-at-completed', tag: VALUE_TAGS.int, value: 1700000100 },
              ]),
            ],
            requestId
          )
        );
      }
      if (printerName === 'FAKE') {
        return send(
          successGroups(
            [
              jobGroup([
                { name: 'job-id', tag: VALUE_TAGS.int, value: 40 },
                { name: 'job-name', tag: VALUE_TAGS.name, value: 'doc.pdf' },
                { name: 'job-originating-user-name', tag: VALUE_TAGS.name, value: 'alice' },
                { name: 'job-originating-host-name', tag: VALUE_TAGS.name, value: '192.168.1.9' },
                { name: 'job-state', tag: VALUE_TAGS.enum, value: 5 },
                { name: 'job-state-message', tag: VALUE_TAGS.text, value: 'Printing page 1, 64%' },
                { name: 'job-media-sheets-completed', tag: VALUE_TAGS.int, value: 0 },
                { name: 'job-k-octets', tag: VALUE_TAGS.int, value: 12 },
                { name: 'time-at-creation', tag: VALUE_TAGS.int, value: 1700000000 },
                { name: 'time-at-completed', tag: VALUE_TAGS.int, value: 0 },
              ]),
            ],
            requestId
          )
        );
      }
      return send(successGroups([], requestId));
    }

    if (parsed.operationId === 0x000b) {
      /* Get-Printer-Attributes：仅 FAKE/STOPPED 存在 */
      if (printerName === 'FAKE' || printerName === 'STOPPED') {
        return send(
          successGroups(
            [printerGroup([{ name: 'printer-name', tag: VALUE_TAGS.name, value: printerName }])],
            requestId
          )
        );
      }
      return send(ippError(0x0406, 'The printer or class does not exist.', requestId));
    }

    if (parsed.operationId === 0x0002) {
      /* Print-Job：FAKE 成功，job-id / job-uri 位于 operation attributes group（与真实 CUPS 一致） */
      if (printerName === 'FAKE') {
        return send(
          buildIppResponse({
            statusCode: 0,
            requestId,
            groups: [
              {
                tag: 1,
                attrs: [
                  { name: 'attributes-charset', tag: 0x47, value: 'utf-8' },
                  { name: 'status-message', tag: VALUE_TAGS.text, value: 'successful-ok' },
                  { name: 'job-id', tag: VALUE_TAGS.int, value: 42 },
                  { name: 'job-uri', tag: VALUE_TAGS.uri, value: `ipp://127.0.0.1:${MOCK_PORT}/jobs/42` },
                ],
              },
            ],
          })
        );
      }
      return send(ippError(0x0406, 'The printer or class does not exist.', requestId));
    }

    if ([0x0008, 0x000c, 0x000d, 0x0011, 0x0022].includes(parsed.operationId)) {
      /* Cancel/Hold/Release/Resume/Enable：成功 */
      return send(successGroups([], requestId));
    }

    return send(ippError(0x0501, 'operation-not-supported', requestId));
  });
}

/* ---------------- 子进程服务辅助 ---------------- */
async function waitHealth(base) {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) return true;
    } catch {}
    await sleep(100);
  }
  return false;
}
async function waitPortFree(base) {
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`${base}/api/health`);
    } catch {
      return;
    }
    await sleep(100);
  }
}
function startServer(tc) {
  return spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server', 'index.ts')], {
    cwd: ROOT,
    env: serverEnv(tc),
    stdio: ['ignore', 'ignore', 'ignore'],
  });
}
async function login(base) {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  });
  return { Cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
async function getJson(url, H) {
  const r = await fetch(url, { headers: H || {} });
  const j = await r.json().catch(() => null);
  return { status: r.status, body: j };
}
async function postJson(url, H, body, raw) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { ...(H || {}), ...(raw ? {} : { 'content-type': 'application/json' }) },
    body: raw || JSON.stringify(body),
  });
  const j = await r.json().catch(() => null);
  return { status: r.status, body: j };
}
async function waitFor(fn, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await sleep(80);
  }
  return false;
}
function lastRequest() {
  return mockRequests[mockRequests.length - 1];
}

/* ---------------- API 集成测试 ---------------- */
async function apiTests() {
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-ipp-api-'));
  const FILES = path.join(TMP, 'root');
  fs.mkdirSync(FILES);
  const pdfPath = path.join(FILES, 'doc.pdf');
  const pdfBytes = Buffer.from('%PDF-1.4\nfake pdf body\n', 'utf8');
  fs.writeFileSync(pdfPath, pdfBytes);

  let tc = createTestConfig(configOverrides({ fsRoots: [FILES] }));
  let child = startServer(tc);
  try {
    ok('server health', await waitHealth(BASE));
    const H = await login(BASE);

    /* 读路径：等首轮采集完成 */
    let snapshot = null;
    const gotSnapshot = await waitFor(async () => {
      const r = await getJson(`${BASE}/api/printer`, H);
      if (r.status === 200 && r.body && r.body.available && r.body.collectedAt) {
        snapshot = r.body;
        return true;
      }
      return false;
    });
    ok('read snapshot available', gotSnapshot && snapshot.available === true, JSON.stringify(snapshot && snapshot.error));
    if (snapshot) {
      ok('read probe ipp', snapshot.probe && snapshot.probe.method === 'ipp' && snapshot.probe.degraded === false && typeof snapshot.probe.durationMs === 'number');
      ok('read printers count', snapshot.printers.length === 2, String(snapshot.printers.length));
      const fake = snapshot.printers.find((p) => p.name === 'FAKE');
      ok('read FAKE fields', !!fake && fake.model === 'Test Printer' && fake.state === 'idle' && fake.stateReasons === 'none' && fake.accepting === true && fake.queuedJobCount === 2 && fake.deviceUri === 'usb://EPSON/L130?serial=ABC123' && fake.transport === 'usb' && fake.link.state === 'connected' && fake.ready.state === 'ready', JSON.stringify(fake));
      const stopped = snapshot.printers.find((p) => p.name === 'STOPPED');
      ok('read STOPPED fields', !!stopped && stopped.state === 'stopped' && stopped.accepting === false && stopped.stateReasons === 'media-empty,none' && stopped.transport === 'network' && stopped.ready.state === 'paused' && stopped.ready.reasons.includes('media-empty'), JSON.stringify(stopped));
      ok('read active job mapping', snapshot.activeJobs.length === 1 && snapshot.activeJobs[0].id === '40' && snapshot.activeJobs[0].printer === 'FAKE' && snapshot.activeJobs[0].name === 'doc.pdf' && snapshot.activeJobs[0].user === 'alice' && snapshot.activeJobs[0].host === '192.168.1.9' && snapshot.activeJobs[0].state === 'processing' && snapshot.activeJobs[0].sizeKB === 12 && snapshot.activeJobs[0].createdMs === 1700000000000 && snapshot.activeJobs[0].completedMs === null && snapshot.activeJobs[0].stateMessage === 'Printing page 1, 64%' && snapshot.activeJobs[0].pagesCompleted === 0, JSON.stringify(snapshot.activeJobs));
    }

    const getPrintersReq = mockRequests.find((r) => r.parsed.operationId === 0x4002);
    ok('read request contentType', !!getPrintersReq && getPrintersReq.contentType === 'application/ipp');
    ok('read request URI path', !!getPrintersReq && getPrintersReq.url === '/');
    const gpOp = getPrintersReq && findGroup(getPrintersReq.parsed, 1);
    ok('read request attrs', !!gpOp && attrValue(gpOp, 'attributes-charset') === 'utf-8' && attrValue(gpOp, 'attributes-natural-language') === 'en' && attrValue(gpOp, 'printer-uri') === `ipp://127.0.0.1:${MOCK_PORT}/` && attrValue(gpOp, 'requesting-user-name') === 'fankangsong' && attrValues(gpOp, 'requested-attributes').includes('device-uri'));
    const jobsReq = mockRequests.find((r) => r.parsed.operationId === 0x000a);
    const jobsOp = jobsReq && findGroup(jobsReq.parsed, 1);
    ok('read Get-Jobs request', !!jobsReq && jobsReq.url === '/printers/FAKE' && !!jobsOp && attrValue(jobsOp, 'printer-uri') === `ipp://127.0.0.1:${MOCK_PORT}/printers/FAKE` && attrValue(jobsOp, 'which-jobs') === 'not-completed' && attrValue(jobsOp, 'requesting-user-name') === 'fankangsong', JSON.stringify(jobsReq && jobsOp && jobsOp.attrs));
    ok('read no auth header initially', mockRequests.every((r) => r.auth === ''));

    /* 历史接口 */
    let history = null;
    const gotHistory = await waitFor(async () => {
      const r = await getJson(`${BASE}/api/printer/history`, H);
      if (r.status === 200 && r.body && Array.isArray(r.body.history) && r.body.history.length > 0) {
        history = r.body;
        return true;
      }
      return false;
    });
    ok('history available', gotHistory && history.history[0].id === '41' && history.history[0].state === 'completed' && history.history[0].completedMs === 1700000100000 && history.history[0].createdMs === 1700000000000, JSON.stringify(history));
    ok('history requested completed', mockRequests.some((r) => r.parsed.operationId === 0x000a && attrValue(findGroup(r.parsed, 1), 'which-jobs') === 'completed'));

    /* 连接状态与密码（持久化到 config.yaml，API 脱敏） */
    const putPrinterConfig = async (body) => {
      const r = await fetch(`${BASE}/api/config/apps/printer`, {
        method: 'PUT',
        headers: { ...H, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: r.status, body: await r.json() };
    };
    ok('unauth connection 401', (await getJson(`${BASE}/api/printer/connection`)).status === 401);
    ok('unauth refresh 401', (await postJson(`${BASE}/api/printer/refresh`, {}, {})).status === 401);
    const c0 = await getJson(`${BASE}/api/printer/connection`, H);
    ok('connection initial', c0.status === 200 && c0.body.url === MOCK_BASE && c0.body.user === 'fankangsong' && c0.body.hasPassword === false && !('password' in c0.body), JSON.stringify(c0.body));
    ok('connection wrong method 404', (await postJson(`${BASE}/api/printer/connection`, H, {})).status === 404);
    ok('removed password endpoint 404', (await postJson(`${BASE}/api/printer/password`, H, { password: 'x' })).status === 404);

    const c1 = await putPrinterConfig({ cupsPassword: 'secret' });
    ok('password set via config API', c1.status === 200 && c1.body.secrets.cupsPassword === true && !('cupsPassword' in c1.body.config), JSON.stringify(c1.body));
    const c2 = await getJson(`${BASE}/api/printer/connection`, H);
    ok('connection hasPassword no secret', c2.status === 200 && c2.body.hasPassword === true && !JSON.stringify(c2.body).includes('secret'));
    const refreshed = await postJson(`${BASE}/api/printer/refresh`, H, {});
    ok('printer refresh returns fresh snapshot', refreshed.status === 200 && refreshed.body.available === true && Array.isArray(refreshed.body.printers), JSON.stringify(refreshed.body).slice(0, 120));

    /* 文件打印：Print-Job 属性 / 文档字节 / Basic 头 */
    mockRequests.length = 0;
    const printed = await postJson(`${BASE}/api/printer/print`, H, {
      path: pdfPath,
      printer: 'FAKE',
      paperSize: 'A4',
      colorMode: 'mono',
      pageRange: '1-3, 5',
    });
    ok('print file ok', printed.status === 200 && printed.body.ok === true && printed.body.printer === 'FAKE' && printed.body.jobId === '42' && printed.body.title === 'doc.pdf' && printed.body.pageRange === '1-3,5', JSON.stringify(printed.body));
    const printReq = mockRequests.find((r) => r.parsed.operationId === 0x0002);
    ok('print Print-Job request made', !!printReq && printReq.url === '/printers/FAKE');
    if (printReq) {
      const pop = findGroup(printReq.parsed, 1);
      const pj = findGroup(printReq.parsed, 2);
      ok('print Basic header', printReq.auth === `Basic ${Buffer.from('fankangsong:secret').toString('base64')}`, printReq.auth);
      ok('print operation attrs', attrValue(pop, 'printer-uri') === `ipp://127.0.0.1:${MOCK_PORT}/printers/FAKE` && attrValue(pop, 'requesting-user-name') === 'fankangsong' && attrValue(pop, 'job-name') === 'doc.pdf' && attrValue(pop, 'document-format') === 'application/pdf', JSON.stringify(pop && pop.attrs));
      ok('print job attrs', !!pj && attrValue(pj, 'media') === 'A4' && attrValue(pj, 'print-color-mode') === 'monochrome' && attrValue(pj, 'ColorModel') === 'Gray', JSON.stringify(pj && pj.attrs));
      const ranges = attrValues(pj, 'page-ranges');
      ok('print page-ranges', JSON.stringify(ranges) === JSON.stringify([[1, 3], [5, 5]]), JSON.stringify(ranges));
      ok('print document bytes', printReq.parsed.data.equals(pdfBytes), `${printReq.parsed.data.length} bytes`);
    }

    /* 测试页：Print-Job + PostScript 字节 */
    mockRequests.length = 0;
    const tp = await postJson(`${BASE}/api/printer/test-page`, H, { printer: 'FAKE' });
    ok('test-page ok', tp.status === 200 && tp.body.ok === true && tp.body.jobId === '42' && tp.body.title.startsWith('watchdog-os Test Page - '), JSON.stringify(tp.body));
    const tpReq = mockRequests.find((r) => r.parsed.operationId === 0x0002);
    ok('test-page Print-Job attrs', !!tpReq && attrValue(findGroup(tpReq.parsed, 1), 'job-name').startsWith('watchdog-os Test Page - ') && attrValue(findGroup(tpReq.parsed, 1), 'document-format') === 'application/postscript' && tpReq.parsed.data.toString('utf8').startsWith('%!PS-Adobe-3.0'), tpReq && JSON.stringify(findGroup(tpReq.parsed, 1).attrs));

    /* 队列任务控制：Hold / Release / Cancel / Delete(purge) */
    const jobActions = [
      ['hold', 0x000c, false],
      ['resume', 0x000d, false],
      ['cancel', 0x0008, false],
      ['delete', 0x0008, true],
    ];
    for (const [action, opId, purge] of jobActions) {
      mockRequests.length = 0;
      const r = await postJson(`${BASE}/api/printer/job`, H, { printer: 'FAKE', jobId: '42', action });
      ok(`job ${action} ok`, r.status === 200 && r.body.ok === true && r.body.action === action && r.body.jobId === '42', JSON.stringify(r.body));
      const jr = mockRequests.find((x) => x.parsed.operationId === opId);
      ok(`job ${action} request`, !!jr && jr.url === '/jobs/42', jr && `${jr.url} op=0x${jr.parsed.operationId.toString(16)}`);
      if (jr) {
        const jop = findGroup(jr.parsed, 1);
        ok(
          `job ${action} attrs`,
          attrValue(jop, 'job-uri') === `ipp://127.0.0.1:${MOCK_PORT}/jobs/42` &&
            attrValue(jop, 'printer-uri') === `ipp://127.0.0.1:${MOCK_PORT}/printers/FAKE` &&
            attrValue(jop, 'job-id') === 42 &&
            attrValue(jop, 'requesting-user-name') === 'fankangsong' &&
            attrValue(jop, 'purge-job') === (purge ? true : undefined),
          JSON.stringify(jop && jop.attrs)
        );
      }
    }

    /* 恢复打印机：Resume-Printer + Enable-Printer，均发往 /admin/ */
    mockRequests.length = 0;
    const resumed = await postJson(`${BASE}/api/printer/resume`, H, { printer: 'FAKE' });
    ok('resume ok', resumed.status === 200 && resumed.body.ok === true && resumed.body.printer === 'FAKE', JSON.stringify(resumed.body));
    const ops = mockRequests.filter((r) => [0x0011, 0x0022].includes(r.parsed.operationId));
    ok('resume both ops', ops.length === 2 && ops[0].parsed.operationId === 0x0011 && ops[1].parsed.operationId === 0x0022, ops.map((r) => r.parsed.operationId.toString(16)).join(','));
    ok('resume admin path + printer-uri', ops.every((r) => r.url === '/admin/' && attrValue(findGroup(r.parsed, 1), 'printer-uri') === `ipp://127.0.0.1:${MOCK_PORT}/printers/FAKE`), ops.map((r) => r.url).join(','));

    /* 错误归一化：404 / 502 鉴权 / 502 坏包 */
    const missing = await postJson(`${BASE}/api/printer/test-page`, H, { printer: 'NO_SUCH' });
    ok('missing printer 404', missing.status === 404 && missing.body.error === 'Printer not found', JSON.stringify(missing.body));
    const badName = await postJson(`${BASE}/api/printer/test-page`, H, { printer: '../etc' });
    ok('bad name 400', badName.status === 400 && badName.body.error === 'Bad printer name');
    const badId = await postJson(`${BASE}/api/printer/job`, H, { printer: 'FAKE', jobId: '4;rm', action: 'hold' });
    ok('bad job id 400', badId.status === 400 && badId.body.error === 'Bad job id');
    const badAction = await postJson(`${BASE}/api/printer/job`, H, { printer: 'FAKE', jobId: '42', action: 'nuke' });
    ok('bad job action 400', badAction.status === 400 && badAction.body.error === 'Bad job action');

    const authFail = await postJson(`${BASE}/api/printer/test-page`, H, { printer: 'AUTHFAIL' });
    ok('upstream basic 401→502', authFail.status === 502 && authFail.body.error === 'CUPS authentication failed', JSON.stringify(authFail.body));
    const badPacket = await postJson(`${BASE}/api/printer/test-page`, H, { printer: 'BADPACKET' });
    ok('upstream bad packet→502', badPacket.status === 502 && badPacket.body.error === 'Bad CUPS response', JSON.stringify(badPacket.body));

    /* 清空密码：不再发 Authorization；Digest challenge 给出明确错误 */
    const cleared = await putPrinterConfig({ cupsPassword: '' });
    ok('password clear via config API', cleared.status === 200 && cleared.body.secrets.cupsPassword === false, JSON.stringify(cleared.body));
    mockRequests.length = 0;
    const anonPrint = await postJson(`${BASE}/api/printer/print`, H, { path: pdfPath, printer: 'FAKE', paperSize: 'A4', colorMode: 'color', pageRange: '' });
    ok('anonymous print ok', anonPrint.status === 200 && anonPrint.body.ok === true, JSON.stringify(anonPrint.body));
    ok('anonymous no auth header', mockRequests.length > 0 && mockRequests.every((r) => r.auth === ''));

    const digestRes = await postJson(`${BASE}/api/printer/test-page`, H, { printer: 'DIGEST' });
    ok('upstream digest→502 explicit', digestRes.status === 502 && digestRes.body.error === 'CUPS authentication failed' && /Digest/i.test(digestRes.body.detail || ''), JSON.stringify(digestRes.body));

    /* 登出不再清空持久化密码；修改 URL/User 也保留密码 */
    const setAgain = await putPrinterConfig({ cupsPassword: 'again' });
    ok('password set again', setAgain.status === 200 && setAgain.body.secrets.cupsPassword === true);
    const changedUser = await putPrinterConfig({ cupsUser: 'other-user' });
    ok('changing user keeps password', changedUser.status === 200 && changedUser.body.secrets.cupsPassword === true);
    const loggedOut = await postJson(`${BASE}/api/logout`, {});
    ok('logout ok', loggedOut.status === 200 && loggedOut.body.ok === true);
    const c3 = await getJson(`${BASE}/api/printer/connection`, H);
    ok('logout keeps stored cups password', c3.status === 200 && c3.body.hasPassword === true, JSON.stringify(c3.body));
    const cfgRes = await getJson(`${BASE}/api/config/apps/printer`, H);
    ok('printer config keeps secret redacted', cfgRes.status === 200 && cfgRes.body.secrets.cupsPassword === true && !JSON.stringify(cfgRes.body).includes('again') && cfgRes.body.config.cupsPassword === undefined);
  } finally {
    child.kill('SIGTERM');
    await waitPortFree(BASE);
    tc.cleanup();
  }

  /* 断连 → 503 CUPS unavailable */
  tc = createTestConfig(configOverrides({ printer: { cupsUrl: UNREACHABLE } }));
  child = startServer(tc);
  try {
    ok('server2 health', await waitHealth(BASE));
    const H2 = await login(BASE);
    const down = await postJson(`${BASE}/api/printer/test-page`, H2, { printer: 'FAKE' });
    ok('unavailable 503', down.status === 503 && down.body.error === 'CUPS unavailable', JSON.stringify(down.body));
    const snap = await getJson(`${BASE}/api/printer`, H2);
    ok('unavailable status 200 snapshot', snap.status === 200 && snap.body.available === false && /CUPS unavailable/.test(snap.body.error || ''), JSON.stringify(snap.body && snap.body.error));
  } finally {
    child.kill('SIGTERM');
    await waitPortFree(BASE);
    tc.cleanup();
  }

  fs.rmSync(TMP, { recursive: true, force: true });
}

(async () => {
  pureTests();
  await new Promise((r) => {
    mockServer = http.createServer(handleMock);
    mockServer.listen(MOCK_PORT, '127.0.0.1', r);
  });
  try {
    await apiTests();
  } finally {
    unitTc.cleanup();
    await new Promise((r) => mockServer.close(r));
    console.log(`\n${passed} passed, ${failed} failed`);
  }
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('测试执行失败:', e);
  try {
    if (mockServer) mockServer.close();
  } catch {}
  process.exit(1);
});
