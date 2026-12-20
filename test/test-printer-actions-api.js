#!/usr/bin/env node
/* Printer 恢复 / 管理列表过滤 / 队列任务控制 API 测试（零依赖，假 CUPS HTTP 服务，不触碰真实打印机）。
 * 覆盖：入参校验矩阵；Resume-Printer + Enable-Printer（/admin/）；apps.printer.printers 管理列表过滤
 * （null=全部 / 数组=仅列出 / []=不管理任何，删除打印机只改配置不动 CUPS）；
 * Hold-Job / Release-Job / Cancel-Job / Cancel-Job+purge-job（/jobs/<id>、job-uri、job-id、Basic 头）；
 * 路由 401/400/404/503。 */
'use strict';
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const PORT = 3218;
const MOCK_PORT = 3222;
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

/* ---------------- 假 CUPS 服务 ---------------- */
const mockRequests = [];
/** 模拟 CUPS 中没有任何打印机时 CUPS-Get-Printers 返回 0x0406 No destinations added. */
let emptyCups = false;
function parseIppRequest(buf) {
  const out = { operationId: buf.readUInt16BE(2), requestId: buf.readUInt32BE(4), groups: [] };
  let off = 8;
  let cur = null;
  while (off < buf.length) {
    const tag = buf[off++];
    if (tag === 0x03) break;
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
function encodeAttr(name, tag, values) {
  const parts = [];
  values.forEach((val, i) => {
    const nb = Buffer.from(i === 0 ? name : '', 'utf8');
    let vb;
    if (tag === 0x21 || tag === 0x23) {
      vb = Buffer.alloc(4);
      vb.writeInt32BE(val, 0);
    } else if (tag === 0x22) vb = Buffer.from([val ? 1 : 0]);
    else vb = Buffer.from(String(val), 'utf8');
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
function successResponse(requestId) {
  return buildIppResponse({
    statusCode: 0,
    requestId,
    groups: [{ tag: 1, attrs: [{ name: 'status-message', tag: 0x41, value: 'successful-ok' }] }],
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
    const parsed = parseIppRequest(Buffer.concat(chunks));
    const m = /\/printers\/([^/?]+)/.exec(req.url);
    const name = m ? decodeURIComponent(m[1]) : '';
    mockRequests.push({ url: req.url, auth: req.headers.authorization || '', parsed });
    const send = (buf) => {
      res.writeHead(200, { 'Content-Type': 'application/ipp' });
      res.end(buf);
    };
    if (parsed.operationId === 0x4002) {
      if (emptyCups) {
        return send(
          buildIppResponse({
            statusCode: 0x0406,
            requestId: parsed.requestId,
            groups: [{ tag: 1, attrs: [{ name: 'status-message', tag: 0x41, value: 'No destinations added.' }] }],
          })
        );
      }
      return send(
        buildIppResponse({
          statusCode: 0,
          requestId: parsed.requestId,
          groups: [
            { tag: 1, attrs: [{ name: 'status-message', tag: 0x41, value: 'successful-ok' }] },
            {
              tag: 4,
              attrs: [
                { name: 'printer-name', tag: 0x42, value: 'FAKE' },
                { name: 'printer-state', tag: 0x23, value: 3 },
                { name: 'printer-is-accepting-jobs', tag: 0x22, value: true },
              ],
            },
          ],
        })
      );
    }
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
    if ([0x0008, 0x000c, 0x000d, 0x0011, 0x0022].includes(parsed.operationId)) {
      return send(successResponse(parsed.requestId));
    }
    return send(successResponse(parsed.requestId));
  });
});

/* ---------------- 子进程服务辅助 ---------------- */
async function waitHealth() {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return true;
    } catch {}
    await sleep(200);
  }
  return false;
}
async function waitPortFree() {
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`${BASE}/api/health`);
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
function post(url, H, body, raw) {
  return fetch(url, {
    method: 'POST',
    headers: { ...H, ...(raw ? {} : { 'content-type': 'application/json' }) },
    body: raw || JSON.stringify(body),
  });
}

/* ---------------- A. 进程内：入参校验 + IPP 成功路径 ---------------- */
const unitTc = createTestConfig(configOverrides());
process.env.WATCHDOG_HOME = unitTc.dir;
require('tsx/cjs');
const { readPrinter, resumePrinter, controlPrinterJob } = require('../server/api/printer.ts');
const { cfg } = require('../server/config.ts');

async function unitTests() {
  ok('unit resume bad name', (await resumePrinter('../etc/passwd')).error === 'Bad printer name');
  ok('unit resume empty name', (await resumePrinter('')).error === 'Bad printer name');
  ok('unit job bad name', (await controlPrinterJob({ printer: '../etc', jobId: '42', action: 'hold' })).error === 'Bad printer name');
  ok('unit job bad id', (await controlPrinterJob({ printer: 'FAKE', jobId: '4;rm', action: 'hold' })).error === 'Bad job id');
  ok('unit job empty id', (await controlPrinterJob({ printer: 'FAKE', jobId: '', action: 'hold' })).error === 'Bad job id');
  ok('unit job bad action', (await controlPrinterJob({ printer: 'FAKE', jobId: '42', action: 'nuke' })).error === 'Bad job action');

  /* 合法但打印机不存在：Get-Printer-Attributes 返回 0x0406 → Printer not found */
  const r = await controlPrinterJob({ printer: 'NO_SUCH_PRINTER_XYZ', jobId: '42', action: 'hold' });
  ok('unit job missing printer', r.error === 'Printer not found', JSON.stringify(r));
  const rp = await resumePrinter('NO_SUCH_PRINTER_XYZ');
  ok('unit resume missing printer', rp.error === 'Printer not found', JSON.stringify(rp));

  /* 成功路径：直接对假 CUPS 发 IPP 请求，断言操作、路径、属性与 Basic 头 */
  cfg.printer.cupsPassword = 'secret';
  try {
    mockRequests.length = 0;
    const rr = await resumePrinter('FAKE');
    ok('unit resume ok', rr.ok === true && rr.printer === 'FAKE', JSON.stringify(rr));
    const ops = mockRequests.filter((x) => [0x0011, 0x0022].includes(x.parsed.operationId));
    ok('unit resume ops order', ops.length === 2 && ops[0].parsed.operationId === 0x0011 && ops[1].parsed.operationId === 0x0022);
    ok(
      'unit resume admin path/uri/basic',
      ops.every(
        (x) =>
          x.url === '/admin/' &&
          attrValue(findGroup(x.parsed, 1), 'printer-uri') === `ipp://127.0.0.1:${MOCK_PORT}/printers/FAKE` &&
          x.auth === `Basic ${Buffer.from('fankangsong:secret').toString('base64')}`
      ),
      ops.map((x) => `${x.url}|${x.auth}`).join(',')
    );

    /* 管理列表过滤：printers=null 管理全部；显式数组仅管理列出的；空数组不管理任何 */
    const snapAll = await readPrinter();
    ok(
      'unit printers null manages all',
      snapAll.available === true && snapAll.printers.length === 1 && snapAll.printers[0].name === 'FAKE',
      JSON.stringify(snapAll.printers.map((p) => p.name))
    );
    cfg.printer.printers = [];
    const snapNone = await readPrinter();
    ok(
      'unit printers [] hides all',
      snapNone.available === true && snapNone.printers.length === 0,
      JSON.stringify(snapNone.printers.map((p) => p.name))
    );
    mockRequests.length = 0;
    const unmanagedResume = await resumePrinter('FAKE');
    ok(
      'unit unmanaged printer not controllable',
      unmanagedResume.error === 'Printer not found' && mockRequests.length === 0,
      JSON.stringify(unmanagedResume)
    );
    cfg.printer.printers = ['OTHER'];
    const snapOther = await readPrinter();
    ok('unit printers explicit hides unlisted', snapOther.printers.length === 0, JSON.stringify(snapOther.printers.map((p) => p.name)));
    cfg.printer.printers = ['FAKE'];
    const snapListed = await readPrinter();
    ok(
      'unit printers explicit shows listed',
      snapListed.printers.length === 1 && snapListed.printers[0].name === 'FAKE',
      JSON.stringify(snapListed.printers.map((p) => p.name))
    );
    cfg.printer.printers = null;

    /* 空 CUPS：CUPS-Get-Printers 返回 0x0406 No destinations added. 应视为可用且零打印机，而不是错误 */
    emptyCups = true;
    try {
      const emptySnap = await readPrinter();
      ok(
        'unit empty CUPS treated as zero printers',
        emptySnap.available === true && emptySnap.printers.length === 0 && emptySnap.error === '',
        JSON.stringify(emptySnap)
      );
    } finally {
      emptyCups = false;
    }

    /* 未配置 CUPS 服务器（cupsUrl 为空）时直接返回明确错误，不发请求 */
    const savedUrl = cfg.printer.cupsUrl;
    cfg.printer.cupsUrl = '';
    try {
      const nc = await resumePrinter('FAKE');
      ok('unit unconfigured printer op', nc.error === 'CUPS server not configured', JSON.stringify(nc));
    } finally {
      cfg.printer.cupsUrl = savedUrl;
    }

    for (const [action, opId, purge] of [
      ['hold', 0x000c, false],
      ['resume', 0x000d, false],
      ['cancel', 0x0008, false],
      ['delete', 0x0008, true],
    ]) {
      mockRequests.length = 0;
      const j = await controlPrinterJob({ printer: 'FAKE', jobId: '42', action });
      ok(`unit job ${action} ok`, j.ok === true && j.action === action && j.jobId === '42', JSON.stringify(j));
      const jr = mockRequests.find((x) => x.parsed.operationId === opId);
      ok(`unit job ${action} op/path`, !!jr && jr.url === '/jobs/42', jr && `${jr.url} op=0x${jr.parsed.operationId.toString(16)}`);
      if (jr) {
        const op = findGroup(jr.parsed, 1);
        ok(
          `unit job ${action} attrs`,
          attrValue(op, 'job-uri') === `ipp://127.0.0.1:${MOCK_PORT}/jobs/42` &&
            attrValue(op, 'printer-uri') === `ipp://127.0.0.1:${MOCK_PORT}/printers/FAKE` &&
            attrValue(op, 'job-id') === 42 &&
            attrValue(op, 'purge-job') === (purge ? true : undefined),
          JSON.stringify(op && op.attrs)
        );
      }
    }
  } finally {
    cfg.printer.cupsPassword = '';
  }
}

/* ---------------- B. HTTP：路由 / 鉴权 / 状态码 ---------------- */
async function httpTests() {
  let { child, tc } = startServer();
  try {
    ok('server health', await waitHealth());
    const H = await login();

    ok('unauth resume 401', (await post(`${BASE}/api/printer/resume`, {}, { printer: 'FAKE' })).status === 401);
    ok('unauth job 401', (await post(`${BASE}/api/printer/job`, {}, { printer: 'FAKE', jobId: '1', action: 'hold' })).status === 401);

    ok('resume bad body 400', (await post(`${BASE}/api/printer/resume`, H, null, 'not-json{')).status === 400);
    ok('job bad body 400', (await post(`${BASE}/api/printer/job`, H, null, 'not-json{')).status === 400);
    ok('resume bad name 400', (await post(`${BASE}/api/printer/resume`, H, { printer: '../etc' })).status === 400);
    ok('job bad name 400', (await post(`${BASE}/api/printer/job`, H, { printer: '../etc', jobId: '1', action: 'hold' })).status === 400);
    ok('job bad id 400', (await post(`${BASE}/api/printer/job`, H, { printer: 'FAKE', jobId: '1;rm -rf', action: 'hold' })).status === 400);
    ok('job bad action 400', (await post(`${BASE}/api/printer/job`, H, { printer: 'FAKE', jobId: '1', action: 'nuke' })).status === 400);

    const mr = await post(`${BASE}/api/printer/resume`, H, { printer: 'NO_SUCH_PRINTER_XYZ' });
    const mrBody = await mr.json().catch(() => ({}));
    ok('resume missing printer 404', mr.status === 404 && mrBody.error === 'Printer not found', `status=${mr.status} error=${mrBody.error}`);
    const mj = await post(`${BASE}/api/printer/job`, H, { printer: 'NO_SUCH_PRINTER_XYZ', jobId: '1', action: 'hold' });
    const mjBody = await mj.json().catch(() => ({}));
    ok('job missing printer 404', mj.status === 404 && mjBody.error === 'Printer not found', `status=${mj.status} error=${mjBody.error}`);

    ok('resume success 200', (await post(`${BASE}/api/printer/resume`, H, { printer: 'FAKE' })).status === 200);
    ok('job hold success 200', (await post(`${BASE}/api/printer/job`, H, { printer: 'FAKE', jobId: '42', action: 'hold' })).status === 200);

    ok('resume wrong method 404', (await fetch(`${BASE}/api/printer/resume`, { headers: H })).status === 404);
    ok('job wrong method 404', (await fetch(`${BASE}/api/printer/job`, { headers: H })).status === 404);
    ok('GET /api/printer 200', (await fetch(`${BASE}/api/printer`, { headers: H })).status === 200);
    ok('test-page still guarded 400', (await post(`${BASE}/api/printer/test-page`, H, { printer: '../etc' })).status === 400);

    /* 从 Printer 移除打印机：只写 config.yaml 的 printers 列表，CUPS 中仍返回该打印机 */
    const putCfg = (body) =>
      fetch(`${BASE}/api/config/apps/printer`, {
        method: 'PUT',
        headers: { ...H, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const refreshState = async () =>
      (await fetch(`${BASE}/api/printer/refresh`, { method: 'POST', headers: H })).json();
    const s1 = await refreshState();
    ok('printers null shows CUPS printer', s1.available === true && s1.printers.some((p) => p.name === 'FAKE'), JSON.stringify(s1.printers.map((p) => p.name)));
    const put1 = await putCfg({ printers: [] });
    const s2 = await refreshState();
    ok(
      'removing printer only changes config (CUPS keeps it)',
      put1.status === 200 && s2.available === true && s2.printers.length === 0 && emptyCups === false,
      JSON.stringify(s2.printers.map((p) => p.name))
    );
    const getCfg = await (await fetch(`${BASE}/api/config/apps/printer`, { headers: H })).json();
    ok('printer config printers is explicit empty array', Array.isArray(getCfg.config.printers) && getCfg.config.printers.length === 0, JSON.stringify(getCfg.config.printers));
    const put2 = await putCfg({ printers: null });
    const s3 = await refreshState();
    ok('printers null restores all CUPS printers', put2.status === 200 && s3.printers.some((p) => p.name === 'FAKE'), JSON.stringify(s3.printers.map((p) => p.name)));
  } finally {
    child.kill('SIGTERM');
    await waitPortFree();
    tc.cleanup();
  }

  ({ child, tc } = startServer({ enabled: false }));
  try {
    ok('server2 health', await waitHealth());
    const H2 = await login();
    ok('disabled resume 503', (await post(`${BASE}/api/printer/resume`, H2, { printer: 'FAKE' })).status === 503);
    ok('disabled job 503', (await post(`${BASE}/api/printer/job`, H2, { printer: 'FAKE', jobId: '1', action: 'hold' })).status === 503);
    ok('disabled status 503', (await fetch(`${BASE}/api/printer`, { headers: H2 })).status === 503);
  } finally {
    child.kill('SIGTERM');
    await waitPortFree();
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
    console.log(`\n${passed} passed, ${failed} failed`);
  }
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('测试执行失败:', e);
  try {
    mock.close();
  } catch {}
  process.exit(1);
});
