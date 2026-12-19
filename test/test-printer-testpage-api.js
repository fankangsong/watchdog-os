#!/usr/bin/env node
/* Printer 测试页 API 冒烟测试（零依赖，假 CUPS HTTP 服务驱动，不出纸）。
 * 验证：鉴权 401 / 名称非法 400 / body 非法 400 / 打印机不存在 404（假 CUPS 0x0406）/
 * 上游鉴权失败 502 / CUPS 不可达 503 / 未启用 503 / 方法错误 404 / 成功提交 Print-Job PostScript。 */
'use strict';
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const PORT = 3216;
const MOCK_PORT = 3223;
const UNREACHABLE = 'http://127.0.0.1:59995';
const BASE = `http://127.0.0.1:${PORT}`;
const MOCK_BASE = `http://127.0.0.1:${MOCK_PORT}`;
const ROOT = path.join(__dirname, '..');
const { DEFAULT_PASSWORD, DEFAULT_JWT_SECRET, createTestConfig, serverEnv } = require('./helpers/test-config');
const PASSWORD = DEFAULT_PASSWORD;
let passed = 0;
let failed = 0;
function ok(name, cond, extra = '') {
  if (cond) passed++;
  else failed++;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- 假 CUPS 服务 ---------------- */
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
    else value = raw.toString('utf8');
    if (!nameLen && cur.attrs.length) cur.attrs[cur.attrs.length - 1].values.push(value);
    else cur.attrs.push({ name, tag, value, values: [value] });
  }
  return out;
}
function findGroup(parsed, tag) {
  return parsed.groups.find((g) => g.tag === tag);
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
function successResponse(requestId, extraOpAttrs = []) {
  return buildIppResponse({
    statusCode: 0,
    requestId,
    groups: [{ tag: 1, attrs: [{ name: 'status-message', tag: 0x41, value: 'successful-ok' }, ...extraOpAttrs] }],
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
    mockRequests.push({ url: req.url, parsed });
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
      if (name === 'L130' || name === 'FAKE') {
        return send(
          buildIppResponse({
            statusCode: 0,
            requestId: parsed.requestId,
            groups: [{ tag: 4, attrs: [{ name: 'printer-name', tag: 0x42, value: name }] }],
          })
        );
      }
      return send(notFoundResponse(parsed.requestId));
    }
    if (parsed.operationId === 0x0002) {
      if (name === 'L130') {
        return send(
          successResponse(parsed.requestId, [
            { name: 'job-id', tag: 0x21, value: 55 },
            { name: 'job-uri', tag: 0x45, value: `ipp://127.0.0.1:${MOCK_PORT}/jobs/55` },
          ])
        );
      }
      return send(notFoundResponse(parsed.requestId));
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
async function waitPortFree(timeoutMs = 10000) {
  for (let i = 0; i < timeoutMs / 100; i++) {
    try {
      await fetch(`${BASE}/api/health`);
    } catch {
      return true;
    }
    await sleep(100);
  }
  return false;
}
function startServer(printer = {}) {
  const tc = createTestConfig({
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
  });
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
function post(H, body, raw) {
  return fetch(`${BASE}/api/printer/test-page`, {
    method: 'POST',
    headers: { ...H, ...(raw ? {} : { 'content-type': 'application/json' }) },
    body: raw || JSON.stringify(body),
  });
}

(async () => {
  await new Promise((r) => mock.listen(MOCK_PORT, '127.0.0.1', r));
  try {
    /* ---- 实例 1：apps.printer.enabled=true，假 CUPS 可达 ---- */
    let { child, tc } = startServer();
    try {
      ok('server health', await waitHealth());
      const H = await login();

      ok('unauth 401', (await post({}, { printer: 'L130' })).status === 401);
      ok('bad name 400', (await post(H, { printer: '../etc/passwd' })).status === 400);
      ok('bad body 400', (await post(H, null, 'not-json{')).status === 400);

      const missing = await post(H, { printer: 'no-such-printer-xyz' });
      const missingBody = await missing.json().catch(() => ({}));
      ok('missing printer 404', missing.status === 404 && missingBody.error === 'Printer not found', `status=${missing.status} error=${missingBody.error}`);

      const authFail = await post(H, { printer: 'AUTHFAIL' });
      const authBody = await authFail.json().catch(() => ({}));
      ok('upstream auth 502', authFail.status === 502 && authBody.error === 'CUPS authentication failed', `status=${authFail.status} error=${authBody.error}`);

      /* 成功提交测试页：Print-Job + PostScript 文件头 */
      mockRequests.length = 0;
      const good = await post(H, { printer: 'L130' });
      const goodBody = await good.json().catch(() => ({}));
      ok('test page ok', good.status === 200 && goodBody.ok === true && goodBody.jobId === '55' && goodBody.title.startsWith('watchdog-os Test Page - '), JSON.stringify(goodBody));
      const tpReq = mockRequests.find((r) => r.parsed.operationId === 0x0002);
      ok('test page Print-Job ps', !!tpReq && tpReq.parsed.data.toString('utf8').startsWith('%!PS-Adobe-3.0') && findGroup(tpReq.parsed, 1).attrs.some((a) => a.name === 'document-format' && a.value === 'application/postscript'));

      ok('wrong method 404', (await fetch(`${BASE}/api/printer/test-page`, { headers: H })).status === 404);
      ok('GET /api/printer 200', (await fetch(`${BASE}/api/printer`, { headers: H })).status === 200);
    } finally {
      child.kill('SIGTERM');
      await waitPortFree();
      tc.cleanup();
    }

    /* ---- 实例 2：CUPS 不可达 → 503 CUPS unavailable ---- */
    ({ child, tc } = startServer({ cupsUrl: UNREACHABLE }));
    try {
      ok('server-down health', await waitHealth());
      const H2 = await login();
      const r = await post(H2, { printer: 'L130' });
      const b = await r.json().catch(() => ({}));
      ok('cups unavailable 503', r.status === 503 && b.error === 'CUPS unavailable', `status=${r.status} error=${b.error}`);
    } finally {
      child.kill('SIGTERM');
      await waitPortFree();
      tc.cleanup();
    }

    /* ---- 实例 3：apps.printer.enabled=false ---- */
    ({ child, tc } = startServer({ enabled: false }));
    try {
      ok('server2 health', await waitHealth());
      const H3 = await login();
      const r3 = await post(H3, { printer: 'L130' });
      ok('disabled 503', r3.status === 503, `status=${r3.status}`);
      const s3 = await (await fetch(`${BASE}/api/printer`, { headers: H3 })).json();
      ok('disabled status 503', s3.error === 'Printer disabled', `error=${s3.error}`);
    } finally {
      child.kill('SIGTERM');
      await waitPortFree();
      tc.cleanup();
    }
  } finally {
    await new Promise((r) => mock.close(r));
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('测试执行失败:', e);
  try {
    mock.close();
  } catch {}
  process.exit(1);
});
