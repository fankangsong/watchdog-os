#!/usr/bin/env node
/* Files「Print…」后端测试（零依赖，全程只打假 CUPS HTTP 服务，绝不向真实打印机出纸）。
 * 覆盖：入参/路径/文件类型校验矩阵、buildJobAttributes / sniffDocumentFormat 纯函数、
 * fsResolveRaw 对 % 文件名的兼容、Print-Job 请求属性与文档字节、路由 401/403/404/502/503。 */
'use strict';
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 3217;
const MOCK_PORT = 3221;
const UNREACHABLE = 'http://127.0.0.1:59997';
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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-print-api-'));
const FILES = path.join(TMP, 'root');
fs.mkdirSync(FILES);
fs.writeFileSync(path.join(FILES, 'doc.txt'), 'hello print\n', 'utf8');
fs.writeFileSync(path.join(FILES, 'blob.bin'), Buffer.from([0, 1, 2, 0, 255]));
const abs = path.join(FILES, 'doc.txt');
const percentPath = path.join(FILES, '50% off.txt');
fs.writeFileSync(percentPath, 'percent name text\n', 'utf8');
const goodBody = (over = {}) => ({ path: abs, printer: 'FAKE', paperSize: 'A4', colorMode: 'mono', pageRange: '1-3, 5', ...over });

/* ---------------- 假 CUPS 服务（只记录请求，不出纸） ---------------- */
const mockRequests = [];
function parseIppRequest(buf) {
  const out = { operationId: buf.readUInt16BE(2), requestId: buf.readUInt32BE(4), groups: [], data: Buffer.alloc(0) };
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
    else value = raw.toString('utf8');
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
function encodeAttr(name, tag, values) {
  const parts = [];
  values.forEach((val, i) => {
    const nb = Buffer.from(i === 0 ? name : '', 'utf8');
    let vb;
    if (tag === 0x21 || tag === 0x23) {
      vb = Buffer.alloc(4);
      vb.writeInt32BE(val, 0);
    } else if (tag === 0x22) vb = Buffer.from([val ? 1 : 0]);
    else if (tag === 0x33) {
      vb = Buffer.alloc(8);
      vb.writeInt32BE(val[0], 0);
      vb.writeInt32BE(val[1], 4);
    } else vb = Buffer.from(String(val), 'utf8');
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
function successResponse(requestId, extraOpAttrs = []) {
  return buildIppResponse({
    statusCode: 0,
    requestId,
    groups: [
      {
        tag: 1,
        attrs: [
          { name: 'attributes-charset', tag: 0x47, value: 'utf-8' },
          { name: 'status-message', tag: 0x41, value: 'successful-ok' },
          ...extraOpAttrs,
        ],
      },
    ],
  });
}
function notFoundResponse(requestId) {
  return buildIppResponse({
    statusCode: 0x0406,
    requestId,
    groups: [{ tag: 1, attrs: [{ name: 'status-message', tag: 0x41, value: 'The printer or class does not exist.' }] }],
  });
}

const mock = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const parsed = parseIppRequest(body);
    const m = /\/printers\/([^/?]+)/.exec(req.url);
    const name = m ? decodeURIComponent(m[1]) : '';
    mockRequests.push({ url: req.url, auth: req.headers.authorization || '', parsed });
    const send = (buf) => {
      res.writeHead(200, { 'Content-Type': 'application/ipp' });
      res.end(buf);
    };
    if (name === 'AUTHFAIL') {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="CUPS"' });
      return res.end('Unauthorized');
    }
    if (parsed.operationId === 0x4002) return send(successResponse(parsed.requestId));
    if (parsed.operationId === 0x000a) return send(successResponse(parsed.requestId));
    if (parsed.operationId === 0x000b) {
      if (name === 'FAKE') {
        return send(
          buildIppResponse({
            statusCode: 0,
            requestId: parsed.requestId,
            groups: [{ tag: 4, attrs: [{ name: 'printer-name', tag: 0x42, value: 'FAKE' }] }],
          })
        );
      }
      return send(notFoundResponse(parsed.requestId));
    }
    if (parsed.operationId === 0x0002) {
      if (name === 'FAKE') {
        return send(
          successResponse(parsed.requestId, [
            { name: 'job-id', tag: 0x21, value: 77 },
            { name: 'job-uri', tag: 0x45, value: `ipp://127.0.0.1:${MOCK_PORT}/jobs/77` },
          ])
        );
      }
      return send(notFoundResponse(parsed.requestId));
    }
    return send(successResponse(parsed.requestId));
  });
});

/* ---------------- 子进程服务辅助 ---------------- */
async function waitHealth(base) {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) return true;
    } catch {}
    await sleep(200);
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
function configOverrides(printer = {}) {
  return {
    system: {
      server: { port: PORT, host: '127.0.0.1', basePath: '/' },
      auth: { password: PASSWORD, username: '', jwtSecret: DEFAULT_JWT_SECRET },
    },
    apps: {
      files: { fsRoots: [FILES] },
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
function startServer(printer = {}) {
  const tc = createTestConfig(configOverrides(printer));
  const child = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server', 'index.ts')], {
    cwd: ROOT,
    env: serverEnv(tc),
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  return { child, tc };
}
async function login() {
  const r = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  });
  return { Cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
function postPrint(H, body, raw) {
  return fetch(`${BASE}/api/printer/print`, {
    method: 'POST',
    headers: { ...H, ...(raw ? {} : { 'content-type': 'application/json' }) },
    body: raw || JSON.stringify(body),
  });
}

/* ---------------- 进程内：入参/路径/类型校验 + 纯函数 ---------------- */
const unitTc = createTestConfig(configOverrides());
process.env.WATCHDOG_HOME = unitTc.dir;
require('tsx/cjs'); // 让 CJS 测试进程可直接 require 后端 .ts 源码
const { printFile, buildJobAttributes } = require('../server/api/printer.ts');
const { sniffDocumentFormat } = require('../server/api/ipp.ts');
const attrOf = (attrs, name, group = 'operation') => attrs.find((a) => a.name === name && (a.group || 'operation') === group);
const unitCases = [
  ['bad printer', { printer: '../etc/passwd' }, 'Bad printer name'],
  ['bad paper', { paperSize: 'A4_CUSTOM' }, 'Bad paper size'],
  ['bad color', { colorMode: 'RGB' }, 'Bad color mode'],
  ['bad range', { pageRange: '1-two' }, 'Bad page range'],
  ['outside roots', { path: '/etc/passwd' }, 'Path is outside the allowed roots'],
  ['missing file', { path: path.join(FILES, 'nope.txt') }, 'File not found'],
  ['binary file', { path: path.join(FILES, 'blob.bin') }, 'Unsupported file type'],
];
async function unitTests() {
  for (const [n, over, err] of unitCases) {
    const r = await printFile(goodBody(over));
    ok(`unit ${n}`, r.error === err, `error=${r.error}`);
  }
  const missingPrinter = await printFile(goodBody({ printer: 'NO_SUCH' }));
  ok('unit printer not found', missingPrinter.error === 'Printer not found', JSON.stringify(missingPrinter));

  /* buildJobAttributes：job-name / document-format / media / 色彩 / page-ranges */
  const a = buildJobAttributes({
    jobName: 'doc.txt',
    paperSize: 'A4',
    colorMode: 'mono',
    pageRange: '1-3,5',
    documentFormat: 'text/plain',
  });
  ok('unit job-name', attrOf(a, 'job-name')?.value === 'doc.txt');
  ok('unit document-format', attrOf(a, 'document-format')?.value === 'text/plain' && attrOf(a, 'document-format')?.type === 'mimeMediaType');
  ok('unit media=A4', attrOf(a, 'media', 'job')?.value === 'A4');
  ok('unit monochrome', attrOf(a, 'print-color-mode', 'job')?.value === 'monochrome' && attrOf(a, 'ColorModel', 'job')?.value === 'Gray');
  ok('unit page-ranges parsed', JSON.stringify(attrOf(a, 'page-ranges', 'job')?.value) === JSON.stringify([[1, 3], [5, 5]]));
  const c = buildJobAttributes({ jobName: 'doc.txt', paperSize: 'Letter', colorMode: 'color', pageRange: '', documentFormat: 'application/pdf' });
  ok('unit color options', attrOf(c, 'media', 'job')?.value === 'Letter' && attrOf(c, 'print-color-mode', 'job')?.value === 'color' && attrOf(c, 'ColorModel', 'job')?.value === 'RGB');
  ok('unit blank range omitted', !attrOf(c, 'page-ranges', 'job'));
  ok('unit document format switch', attrOf(c, 'document-format')?.value === 'application/pdf');
  const open = buildJobAttributes({ jobName: 'x', paperSize: 'A4', colorMode: 'mono', pageRange: '8-', documentFormat: 'text/plain' });
  ok('unit open page-range', JSON.stringify(attrOf(open, 'page-ranges', 'job')?.value) === JSON.stringify([[8, 2147483647]]));

  /* sniffDocumentFormat */
  ok('unit sniff pdf', sniffDocumentFormat(Buffer.from('%PDF-1.4')) === 'application/pdf');
  ok('unit sniff ps', sniffDocumentFormat(Buffer.from('%!PS-Adobe-3.0')) === 'application/postscript');
  ok('unit sniff images', sniffDocumentFormat(Buffer.from([0x89, 0x50, 0x4e, 0x47])) === 'image/png' && sniffDocumentFormat(Buffer.from([0xff, 0xd8, 0xff])) === 'image/jpeg' && sniffDocumentFormat(Buffer.from('GIF89a')) === 'image/gif' && sniffDocumentFormat(Buffer.from('BM')) === 'image/bmp' && sniffDocumentFormat(Buffer.from([0x49, 0x49, 0x2a, 0x00])) === 'image/tiff');
  ok('unit sniff text', sniffDocumentFormat(Buffer.from('hello\n')) === 'text/plain' && sniffDocumentFormat(Buffer.alloc(0)) === 'text/plain');
  ok('unit sniff binary', sniffDocumentFormat(Buffer.from([0, 1, 2, 0, 255])) === null);

  /* fsResolveRaw：JSON 路径中的 % 是字面量，不应被 URL 解码 */
  mockRequests.length = 0;
  const pct = await printFile(goodBody({ path: percentPath }));
  ok('unit percent filename printed', pct.ok === true && pct.title === '50% off.txt' && pct.jobId === '77', JSON.stringify(pct));
  const pr = mockRequests.find((r) => r.parsed.operationId === 0x0002);
  ok('unit percent job-name literal', !!pr && attrValue(findGroup(pr.parsed, 1), 'job-name') === '50% off.txt');
  ok('unit percent document bytes', !!pr && pr.parsed.data.equals(fs.readFileSync(percentPath)));
  ok('unit request document-format text/plain', !!pr && attrValue(findGroup(pr.parsed, 1), 'document-format') === 'text/plain');
}

/* ---------------- HTTP：路由/鉴权/状态码（假 CUPS 驱动 404/502/503） ---------------- */
async function httpTests() {
  let { child, tc } = startServer();
  try {
    ok('server health', await waitHealth(BASE));
    const H = await login();
    ok('unauth 401', (await postPrint({}, goodBody())).status === 401);
    ok('bad body 400', (await postPrint(H, null, 'not-json{')).status === 400);
    const cases = [
      ['bad paper', { paperSize: 'A4_CUSTOM' }, 400],
      ['outside roots', { path: '/etc/passwd' }, 403],
      ['missing file', { path: path.join(FILES, 'nope.txt') }, 404],
      ['binary file', { path: path.join(FILES, 'blob.bin') }, 400],
      ['printer missing', { printer: 'no-such-printer' }, 404],
      ['upstream auth', { printer: 'AUTHFAIL' }, 502],
    ];
    for (const [n, over, status] of cases) {
      const r = await postPrint(H, goodBody(over));
      ok(`http ${n}`, r.status === status, `status=${r.status}`);
    }
    const okPrint = await postPrint(H, goodBody());
    ok('http print ok', okPrint.status === 200 && (await okPrint.json()).jobId === '77');
    ok('wrong method 404', (await fetch(`${BASE}/api/printer/print`, { headers: H })).status === 404);
    ok('GET /api/printer 200', (await fetch(`${BASE}/api/printer`, { headers: H })).status === 200);
    const tp = await fetch(`${BASE}/api/printer/test-page`, {
      method: 'POST',
      headers: { ...H, 'content-type': 'application/json' },
      body: JSON.stringify({ printer: 'no-such-printer' }),
    });
    ok('test-page missing 404', tp.status === 404, `status=${tp.status}`);
  } finally {
    child.kill('SIGTERM');
    await waitPortFree(BASE);
    tc.cleanup();
  }

  /* CUPS 断连 → 503 */
  ({ child, tc } = startServer({ cupsUrl: UNREACHABLE }));
  try {
    ok('server-down health', await waitHealth(BASE));
    const H = await login();
    const r = await postPrint(H, goodBody());
    const b = await r.json().catch(() => ({}));
    ok('http printer unavailable 503', r.status === 503 && b.error === 'CUPS unavailable', `status=${r.status} error=${b.error}`);
  } finally {
    child.kill('SIGTERM');
    await waitPortFree(BASE);
    tc.cleanup();
  }

  ({ child, tc } = startServer({ enabled: false }));
  try {
    ok('server2 health', await waitHealth(BASE));
    const H2 = await login();
    ok('disabled 503', (await postPrint(H2, goodBody())).status === 503);
  } finally {
    child.kill('SIGTERM');
    await waitPortFree(BASE);
    tc.cleanup();
  }
}

(async () => {
  await new Promise((r) => mock.listen(MOCK_PORT, '127.0.0.1', r));
  try {
    await unitTests();
    await httpTests();
  } finally {
    unitTc.cleanup();
    await new Promise((r) => mock.close(r));
    fs.rmSync(TMP, { recursive: true, force: true });
    console.log(`\n${passed} passed, ${failed} failed`);
  }
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('测试执行失败:', e);
  try {
    mock.close();
  } catch {}
  unitTc.cleanup();
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(1);
});
