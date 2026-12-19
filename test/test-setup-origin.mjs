#!/usr/bin/env node
/* 首次引导同源校验纯逻辑回归（覆盖直连、反向代理改写 Host、Sec-Fetch-Site 与跨站拒绝）。 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const setupUrl = pathToFileURL(path.join(ROOT, 'server', 'api', 'setup.ts')).href;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-origin-test-'));

const code = `
const { setupSameOrigin } = await import(${JSON.stringify(setupUrl)});
const cases = [
  ['no origin (curl)', {}, true],
  ['same host http', { host: 'nas.example.com:19841', origin: 'http://nas.example.com:19841' }, true],
  ['same host https', { host: 'nas.example.com:19841', origin: 'https://nas.example.com:19841' }, true],
  ['cross origin rejected', { host: '127.0.0.1:3000', origin: 'http://evil.example' }, false],
  ['proxy host rewritten, x-forwarded-host', { host: '127.0.0.1:3000', 'x-forwarded-host': 'nas.example.com:19841', origin: 'https://nas.example.com:19841' }, true],
  ['proxy host rewritten, sec-fetch-site same-origin', { host: '127.0.0.1:3000', origin: 'https://nas.example.com:19841', 'sec-fetch-site': 'same-origin' }, true],
  ['cross-site fetch rejected', { host: 'nas.example.com:19841', origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }, false],
  ['forwarded header host', { host: '127.0.0.1:3000', forwarded: 'for=1.2.3.4;proto=https;host="nas.example.com:19841"', origin: 'https://nas.example.com:19841' }, true],
  ['invalid origin rejected', { host: 'nas.example.com', origin: 'not a url' }, false],
];
const results = cases.map(([name, headers, expect]) => ({ name, ok: setupSameOrigin({ headers }) === expect }));
console.log(JSON.stringify(results));
`;
let results;
try {
  const out = execFileSync(process.execPath, ['--import', 'tsx', '-e', code], {
    cwd: ROOT,
    env: { ...process.env, WATCHDOG_HOME: TMP },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines = out.trim().split(/\r?\n/);
  results = JSON.parse(lines[lines.length - 1]);
} catch (e) {
  console.error('setup origin 测试执行失败:', e.stderr || e.message);
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(1);
}
let failed = 0;
for (const r of results) {
  if (!r.ok) failed++;
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}`);
}
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
