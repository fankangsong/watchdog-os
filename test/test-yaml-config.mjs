#!/usr/bin/env node
/* YAML 配置解析/序列化与精简配置自动补齐回归（零依赖；通过 tsx 加载 TS 源码）。 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const yamlUrl = pathToFileURL(path.join(ROOT, 'server', 'lib', 'yaml.ts')).href;
const configUrl = pathToFileURL(path.join(ROOT, 'server', 'config.ts')).href;
const envUrl = pathToFileURL(path.join(ROOT, 'server', 'lib', 'bootstrapEnv.ts')).href;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-yaml-test-'));

const code = `
const { parseYaml, stringifyYaml } = await import(${JSON.stringify(yamlUrl)});
const results = [];
const check = (name, cond, extra = '') => results.push({ name, ok: !!cond, extra });
const obj = { a: { s: '', star: '*', tilde: '~/.x/y', url: 'http://127.0.0.1:631', n: 42, b: false }, arr: ['x', '-NoLogo'], empty: [] };
const text = stringifyYaml(obj);
const back = parseYaml(text);
check('roundtrip deep equal', JSON.stringify(back) === JSON.stringify(obj), text);
check('comments ignored', JSON.stringify(parseYaml('# c\\na: 1 # inline\\n')) === JSON.stringify({ a: 1 }));
try { parseYaml('a: &anchor 1\\n'); check('anchor unsupported throws', false); } catch (e) { check('anchor unsupported throws', /第 1 行/.test(e.message), e.message); }
try { parseYaml('a: {b: 1}\\n'); check('flow map unsupported throws', false); } catch (e) { check('flow map unsupported throws', /第 1 行/.test(e.message), e.message); }
try { parseYaml('a:\\n\\tb: 1\\n'); check('tab indentation throws', false); } catch (e) { check('tab indentation throws', /Tab/.test(e.message), e.message); }
const { normalizeRawConfig, defaultRawConfig } = await import(${JSON.stringify(configUrl)});
const fs = await import('node:fs');
const def = defaultRawConfig();
check('default terminal enabled', def.apps.terminal.enabled === true);
check('default schedule config', def.apps.schedule.enabled === true && def.apps.schedule.crontabPath === 'crontab');
check('default schemaVersion=2', def.system.schemaVersion === 2);
const example = parseYaml(fs.readFileSync('config.example.yaml', 'utf8'));
check('config.example matches defaults', JSON.stringify(normalizeRawConfig(example)) === JSON.stringify(def));
const minimal = normalizeRawConfig({ system: { auth: { password: 'x', jwtSecret: 'y'.repeat(32) } } });
check('minimal config fills apps defaults', JSON.stringify(minimal.apps) === JSON.stringify(def.apps));
check('minimal config keeps system values', minimal.system.auth.password === 'x');
const legacy = normalizeRawConfig({
  system: { auth: { password: 'x', jwtSecret: 'y'.repeat(32) } },
  apps: { terminal: { enabled: false } },
});
check('legacy config migrates terminal enabled', legacy.apps.terminal.enabled === true && legacy.system.schemaVersion === 2);
const explicit = normalizeRawConfig({
  system: { schemaVersion: 2, auth: { password: 'x', jwtSecret: 'y'.repeat(32) } },
  apps: { terminal: { enabled: false } },
});
check('schemaVersion 2 preserves terminal false', explicit.apps.terminal.enabled === false);
const bad = normalizeRawConfig({ apps: { monitor: { processTopN: 'bad', collectIntervalMs: 10 } } });
check('invalid type falls back default', bad.apps.monitor.processTopN === 50);
check('out of range clamps', bad.apps.monitor.collectIntervalMs === 500, String(bad.apps.monitor.collectIntervalMs));
const { parseDotEnv, resolveListenerSettings } = await import(${JSON.stringify(envUrl)});
const envParsed = parseDotEnv('export HOST=127.0.0.1\\nPORT="8080" # comment\\nBASE_PATH=/tkp # inline\\nBAD LINE\\n');
check('dotenv parser', envParsed.HOST === '127.0.0.1' && envParsed.PORT === '8080' && envParsed.BASE_PATH === '/tkp', JSON.stringify(envParsed));
const l1 = resolveListenerSettings({
  config: { host: '0.0.0.0', port: 3000, basePath: '/' },
  envFile: { HOST: '10.0.0.1', PORT: '4000', BASE_PATH: '/env' },
  env: { PORT: '5000' },
});
check('listener precedence env > .env > config', l1.port === 5000 && l1.host === '10.0.0.1' && l1.basePath === '/env' && l1.source === 'env' && l1.sources.port === 'env', JSON.stringify(l1));
const l2 = resolveListenerSettings({
  config: { host: '127.0.0.1', port: 3001, basePath: '/cfg' },
  envFile: {},
  env: { HOST: '', PORT: 'bad', BASE_PATH: '   ' },
  warn: () => {},
});
check('empty/invalid env falls back to config', l2.port === 3001 && l2.host === '127.0.0.1' && l2.basePath === '/cfg' && l2.source === 'config', JSON.stringify(l2));
const l3 = resolveListenerSettings({ config: { host: '0.0.0.0', port: 3000, basePath: '/' }, envFile: { PORT: '70000' }, env: {}, warn: () => {} });
check('invalid port falls back', l3.port === 3000 && l3.source === 'config', JSON.stringify(l3));
const l4 = resolveListenerSettings({ config: { host: '0.0.0.0', port: 3000, basePath: '/' }, envFile: { BASE_PATH: 'tkp/' }, env: {}, warn: () => {} });
check('dotenv basePath normalized', l4.basePath === '/tkp' && l4.source === 'dotenv', JSON.stringify(l4));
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
  console.error('YAML 测试执行失败:', e.stderr || e.message);
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(1);
}

let passed = 0;
let failed = 0;
for (const r of results) {
  if (r.ok) {
    passed++;
    console.log(`PASS ${r.name}${r.extra ? ' — ' + r.extra : ''}`);
  } else {
    failed++;
    console.log(`FAIL ${r.name}${r.extra ? ' — ' + r.extra : ''}`);
  }
}
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
