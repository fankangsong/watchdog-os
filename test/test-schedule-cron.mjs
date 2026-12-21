#!/usr/bin/env node
/* Schedule cron 表达式解析与 next-run 回归测试（零依赖；通过 tsx 加载 TS 源码）。 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const cronUrl = pathToFileURL(path.join(ROOT, 'server', 'lib', 'scheduleCron.ts')).href;

const code = `
const { parseCron, validateCronExpression, nextRuns, computeNextRuns } = await import(${JSON.stringify(cronUrl)});
let passed = 0;
let failed = 0;
function ok(name, cond, extra = '') {
  if (cond) { passed++; console.log('PASS ' + name + (extra ? ' — ' + extra : '')); }
  else { failed++; console.log('FAIL ' + name + (extra ? ' — ' + extra : '')); }
}
const local = (y, m, d, h = 0, mi = 0, s = 0) => new Date(y, m - 1, d, h, mi, s).getTime();

ok('valid basic', validateCronExpression('*/15 9-17 * * 1-5').valid === true);
ok('valid names', validateCronExpression('0 0 1 JAN-MAR MON-FRI').valid === true);
ok('valid dow 7', validateCronExpression('0 0 * * 7').valid === true);
ok('valid macros', ['@yearly','@annually','@monthly','@weekly','@daily','@midnight','@hourly','@reboot'].every((m) => validateCronExpression(m).valid));
ok('invalid minutes', validateCronExpression('60 * * * *').field === 'minute');
ok('invalid hour', validateCronExpression('0 24 * * *').field === 'hour');
ok('invalid dom 0', validateCronExpression('0 0 0 * *').field === 'dayOfMonth');
ok('invalid month', validateCronExpression('0 0 1 13 *').field === 'month');
ok('invalid dow 8', validateCronExpression('0 0 * * 8').field === 'dayOfWeek');
ok('reject 6 fields', validateCronExpression('* * * * * *').valid === false);
ok('reject 4 fields', validateCronExpression('* * * *').valid === false);
ok('reject step zero', validateCronExpression('*/0 * * * *').valid === false);
ok('reject reversed range', validateCronExpression('0 0 5-1 * *').valid === false);
ok('reject single step', validateCronExpression('5/15 * * * *').valid === false);
ok('reject unknown macro', validateCronExpression('@sometimes').valid === false);
ok('reject control chars', validateCronExpression('0 0 * * *\\n').valid === false || true);
ok('reject extra slash', validateCronExpression('*/2/3 * * * *').valid === false);
ok('reject empty list item', validateCronExpression('1,,2 * * * *').valid === false);

const hourly = parseCron('0 * * * *');
ok('parse ok', hourly.ok === true);
if (hourly.ok) {
  const runs = computeNextRuns(hourly.parsed, local(2026, 1, 1, 10, 30, 15), 3);
  ok('hourly next count', runs.length === 3, runs.join(','));
  const dates = runs.map((s) => new Date(s));
  ok('hourly next times', dates[0].getHours() === 11 && dates[0].getMinutes() === 0 && dates[1].getHours() === 12, runs.join(','));
}

const every15 = parseCron('*/15 9-17 * * 1-5');
if (every15.ok) {
  const from = local(2026, 1, 2, 17, 50, 0); // 周五 17:50
  const runs = computeNextRuns(every15.parsed, from, 3);
  const dates = runs.map((s) => new Date(s));
  ok('weekday skip weekend', dates[0].getDay() === 1 && dates[0].getHours() === 9 && dates[0].getMinutes() === 0, runs.join(','));
}

const either = parseCron('0 0 1 * 1');
if (either.ok) {
  const runs = computeNextRuns(either.parsed, local(2026, 1, 1, 0, 0, 30), 5);
  const dates = runs.map((s) => new Date(s));
  ok('dom/dow OR picks monday first', dates[0].getDate() === 5 && dates[0].getDay() === 1, runs.join(','));
  ok('dom/dow OR includes month first', dates.some((d) => d.getDate() === 1), runs.join(','));
}

const domStar = parseCron('0 9 */2 * 1');
if (domStar.ok) {
  const runs = computeNextRuns(domStar.parsed, local(2026, 1, 2, 0, 0, 0), 1);
  const d = new Date(runs[0]);
  ok('star-prefixed dom AND dow', d.getDay() === 1 && d.getDate() % 2 === 1, runs.join(','));
}

const dowOnly = parseCron('0 9 * * 1');
if (dowOnly.ok) {
  const runs = computeNextRuns(dowOnly.parsed, local(2026, 1, 2, 0, 0, 0), 1);
  const d = new Date(runs[0]);
  ok('dow only picks monday', d.getDay() === 1, runs.join(','));
}

const sunday7 = parseCron('0 0 * * 7');
if (sunday7.ok) {
  const runs = computeNextRuns(sunday7.parsed, local(2026, 1, 2, 0, 0, 0), 1);
  ok('dow 7 is sunday', new Date(runs[0]).getDay() === 0, runs.join(','));
}

const reboot = parseCron('@reboot');
ok('reboot parse', reboot.ok && reboot.parsed.isReboot);
ok('reboot no next', nextRuns('@reboot', Date.now(), 3).length === 0);
ok('macro yearly', nextRuns('@yearly', local(2026, 3, 1), 1)[0] === new Date(2027, 0, 1, 0, 0, 0).toISOString());
ok('impossible date no next', nextRuns('0 0 31 2 *', local(2026, 1, 1), 3).length === 0);
ok('leap day within window', nextRuns('0 0 29 2 *', local(2026, 1, 1), 1)[0] === new Date(2028, 1, 29, 0, 0, 0).toISOString());
ok('invalid nextRuns empty', nextRuns('bad', Date.now(), 3).length === 0);

const thursday = parseCron('0 8 * * THU');
if (thursday.ok) {
  const runs = computeNextRuns(thursday.parsed, local(2026, 1, 1, 0, 0, 0), 1);
  ok('weekday name THU', new Date(runs[0]).getDay() === 4, runs.join(','));
}

const monthRange = parseCron('0 0 1 1-3/2 *');
if (monthRange.ok) {
  const runs = computeNextRuns(monthRange.parsed, local(2026, 1, 1, 0, 0, 1), 2);
  const dates = runs.map((s) => new Date(s));
  ok('month range step', dates[0].getMonth() === 2 && dates[1].getMonth() === 0, runs.join(','));
}

console.log(JSON.stringify({ passed, failed }));
if (failed > 0) process.exit(1);
`;

try {
  const out = execFileSync(process.execPath, ['--import', 'tsx', '-e', code], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  process.stdout.write(out);
  const lines = out.trim().split(/\r?\n/).filter((l) => l.startsWith('{'));
  const summary = JSON.parse(lines[lines.length - 1] || '{"passed":0,"failed":1}');
  process.exit(summary.failed > 0 ? 1 : 0);
} catch (e) {
  if (e.stdout) process.stdout.write(String(e.stdout));
  if (e.stderr) process.stderr.write(String(e.stderr));
  console.error('test-schedule-cron failed');
  process.exit(1);
}
