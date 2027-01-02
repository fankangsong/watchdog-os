#!/usr/bin/env node
/* Schedule crontab 托管块解析/序列化/变换回归测试（零依赖；通过 tsx 加载 TS 源码）。 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const crontabUrl = pathToFileURL(path.join(ROOT, 'server', 'lib', 'scheduleCrontab.ts')).href;

const code = `
const mod = await import(${JSON.stringify(crontabUrl)});
const {
  parseCrontab, appendTask, updateTask, deleteTask, importUnmanaged, crontabRevision, renderTasksWithHooks,
  posixQuote, buildScriptCommand, validateTaskName, validateTaskCommand,
  validateTaskExpression, validateScriptArgs, TASK_ID_RE, MAX_TASKS,
} = mod;
let passed = 0;
let failed = 0;
function ok(name, cond, extra = '') {
  if (cond) { passed++; console.log('PASS ' + name + (extra ? ' — ' + extra : '')); }
  else { failed++; console.log('FAIL ' + name + (extra ? ' — ' + extra : '')); }
}
const taskA = { id: 'cron_a', name: 'Nightly Backup', expression: '0 2 * * *', command: '/home/me/scripts/backup.sh', enabled: true };
const taskB = { id: 'cron_b', name: 'Cleanup', expression: '*/15 * * * *', command: 'echo hi', enabled: false };

ok('empty parse', parseCrontab('').tasks.length === 0 && parseCrontab('').unmanaged.length === 0);
ok('revision empty sha', crontabRevision('') === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
ok('revision changes', crontabRevision('a\\n') !== crontabRevision('b\\n'));

const t1 = appendTask('', taskA);
const expectT1 = '# >>> watchdog-os:task {"v":1,"id":"cron_a","name":"Nightly Backup"}\\n0 2 * * * /home/me/scripts/backup.sh\\n# <<< watchdog-os:task cron_a\\n';
ok('append exact format', t1 === expectT1, JSON.stringify(t1));
const p1 = parseCrontab(t1);
ok('parse appended task', p1.tasks.length === 1 && p1.tasks[0].id === 'cron_a' && p1.tasks[0].enabled === true && p1.tasks[0].line === 1);
ok('no warnings', p1.warnings.length === 0);

const t2 = appendTask(t1, taskB);
const p2 = parseCrontab(t2);
ok('append disabled parse', p2.tasks.length === 2 && p2.tasks[1].enabled === false && p2.tasks[1].expression === '*/15 * * * *');
ok('disabled line prefixed', t2.includes('\\n# */15 * * * * echo hi\\n'));

const updated = updateTask(t2, 'cron_a', { name: 'Backup Renamed', expression: '30 3 * * 1', command: '/opt/b.sh --full', enabled: false });
ok('update ok', updated.ok === true);
const p3 = parseCrontab(updated.ok ? updated.text : '');
ok('update fields', p3.tasks[0].name === 'Backup Renamed' && p3.tasks[0].expression === '30 3 * * 1' && p3.tasks[0].command === '/opt/b.sh --full' && p3.tasks[0].enabled === false);
ok('update keeps position', p3.tasks[0].line === 1 && p3.tasks[1].id === 'cron_b');

const deleted = deleteTask(updated.ok ? updated.text : '', 'cron_a');
ok('delete ok', deleted.ok === true);
const p4 = parseCrontab(deleted.ok ? deleted.text : '');
ok('delete removes block', p4.tasks.length === 1 && p4.tasks[0].id === 'cron_b');
ok('update missing', updateTask(t2, 'nope', taskA).code === 'not-found');
ok('delete missing', deleteTask(t2, 'nope').code === 'not-found');
const allDeleted = deleteTask(deleteTask(t2, 'cron_a').text, 'cron_b');
ok('delete last yields empty text', allDeleted.ok && allDeleted.text === '', JSON.stringify(allDeleted.text));

const raw = [
  '# my crontab',
  'SHELL=/bin/bash',
  'PATH=/usr/local/bin:/usr/bin',
  '',
  '5 4 * * * /opt/clean.sh',
  '* * * * * echo every-minute',
  '# disabled by hand: 0 1 * * * /bin/true',
  '0 9 * * 1-5 cd /srv && ./run.sh',
  '',
].join('\\n');
const rawBefore = parseCrontab(raw);
ok('raw unmanaged count', rawBefore.unmanaged.length === 3, rawBefore.unmanaged.map((u) => u.expression).join(' | '));
ok('raw unmanaged excludes env/comment', rawBefore.unmanaged.every((u) => !u.command.includes('SHELL') && !u.command.includes('disabled')));
ok('unmanaged keys unique', new Set(rawBefore.unmanaged.map((u) => u.key)).size === 3);
const appendToRaw = appendTask(raw, taskA);
ok('raw preserved prefix', appendToRaw.startsWith(raw));
const pRaw = parseCrontab(appendToRaw);
ok('raw tasks and unmanaged', pRaw.tasks.length === 1 && pRaw.unmanaged.length === 3 && pRaw.tasks[0].line === 9);
const delFromRaw = deleteTask(appendToRaw, 'cron_a');
ok('raw preserved after delete', delFromRaw.ok && delFromRaw.text === raw, JSON.stringify(delFromRaw.text));

const importTarget = rawBefore.unmanaged[0];
const imported = importUnmanaged(raw, [{ key: importTarget.key, name: 'Cleanup' }]);
ok('import ok', imported.ok === true);
const pImport = parseCrontab(imported.ok ? imported.text : '');
ok('import moved into tasks', pImport.tasks.length === 1 && pImport.tasks[0].name === 'Cleanup' && pImport.tasks[0].command === '/opt/clean.sh');
ok('import keeps remaining unmanaged', pImport.unmanaged.length === 2);
ok('import keeps order', imported.ok && imported.text.split('\\n').slice(0, 6).join('\\n') === ['# my crontab', 'SHELL=/bin/bash', 'PATH=/usr/local/bin:/usr/bin', '', '# >>> watchdog-os:task {"v":1,"id":"' + pImport.tasks[0].id + '","name":"Cleanup"}', '5 4 * * * /opt/clean.sh'].join('\\n'));
ok('import invalid key', importUnmanaged(raw, [{ key: 'L1:bad', name: 'X' }]).code === 'invalid-import');
ok('import empty', importUnmanaged(raw, []).code === 'invalid-import');
ok('import bad name', importUnmanaged(raw, [{ key: importTarget.key, name: '' }]).code === 'invalid-import');
ok('import duplicate key', importUnmanaged(raw, [{ key: importTarget.key, name: 'A' }, { key: importTarget.key, name: 'B' }]).code === 'invalid-import');
ok('import old key invalid after line shift', (() => {
  const shifted = '\\n' + raw;
  return importUnmanaged(shifted, [{ key: importTarget.key, name: 'Cleanup' }]).code === 'invalid-import';
})());

const broken = [
  'before',
  '# >>> watchdog-os:task {"v":1,"id":"bad1","name":"No end"}',
  '0 1 * * * /bin/true',
  '# >>> watchdog-os:task {"v":1,"id":"bad2","name":"Mismatch"}',
  '0 1 * * * /bin/true',
  '# <<< watchdog-os:task other',
  'after',
].join('\\n') + '\\n';
const pBroken = parseCrontab(broken);
ok('broken warnings', pBroken.warnings.length >= 2 && pBroken.warnings.some((w) => w.code === 'unterminated-block') && pBroken.warnings.some((w) => w.code === 'mismatched-end'), JSON.stringify(pBroken.warnings));
ok('broken preserves text after append', appendTask(broken, taskA).startsWith(broken));
const pBrokenAfter = parseCrontab(appendTask(broken, taskA));
ok('valid block after broken parsed', pBrokenAfter.tasks.length === 1 && pBrokenAfter.tasks[0].id === 'cron_a');
ok('broken interior not importable', pBroken.unmanaged.length === 0, JSON.stringify(pBroken.unmanaged));

const badMeta = '# >>> watchdog-os:task {oops}\\n0 1 * * * /bin/true\\n# <<< watchdog-os:task x\\n';
ok('bad metadata warning', parseCrontab(badMeta).warnings.some((w) => w.code === 'invalid-metadata'));
const extraLine = '# >>> watchdog-os:task {"v":1,"id":"x1","name":"X"}\\n0 1 * * * /bin/true\\nextra\\n# <<< watchdog-os:task x1\\n';
ok('extra line warning', parseCrontab(extraLine).warnings.some((w) => w.code === 'invalid-block'));
const badContent = '# >>> watchdog-os:task {"v":1,"id":"x1","name":"X"}\\nnot a cron line\\n# <<< watchdog-os:task x1\\n';
ok('bad content warning', parseCrontab(badContent).warnings.some((w) => w.code === 'invalid-content'));
const dup = expectT1 + expectT1;
const pDup = parseCrontab(dup);
ok('duplicate id handling', pDup.tasks.length === 1 && pDup.warnings.some((w) => w.code === 'duplicate-id'));
const orphan = '# <<< watchdog-os:task ghost\\n';
ok('orphan end warning', parseCrontab(orphan).warnings.some((w) => w.code === 'orphan-end-marker'));
ok('broken delete preserves', deleteTask(badMeta + expectT1, 'cron_a').ok === true);

const quote = posixQuote("/home/me/it's a.sh");
ok('posix quote', quote === "'/home/me/it'\\\\''s a.sh'", quote);
ok('script command', buildScriptCommand('/opt/my script.sh', '--full "a b"') === "'/opt/my script.sh' --full \\"a b\\"");
ok('script command no args', buildScriptCommand('/opt/a.sh') === "'/opt/a.sh'");

ok('name ok trimmed', validateTaskName('  Backup  ').value === 'Backup');
ok('name empty fails', validateTaskName('   ').ok === false);
ok('name newline fails', validateTaskName('a\\nb').ok === false);
ok('name too long fails', validateTaskName('x'.repeat(65)).ok === false);
ok('command ok', validateTaskCommand('  echo hi  ').value === 'echo hi');
ok('command newline fails', validateTaskCommand('echo\\nrm').ok === false);
ok('command too long fails', validateTaskCommand('x'.repeat(1025)).ok === false);
ok('expression ok', validateTaskExpression('0 2 * * *').value === '0 2 * * *');
ok('expression invalid field', validateTaskExpression('60 * * * *').field === 'minute');
ok('script args ok', validateScriptArgs(' --full ').value === '--full');
ok('script args newline fails', validateScriptArgs('a\\nb').ok === false);
ok('id regex', TASK_ID_RE.test('cron_abc-123') && !TASK_ID_RE.test('../x'));
ok('max tasks constant', MAX_TASKS === 200);

// 执行 hook：传入 opts 时所有托管任务都被包装，原始 command 存于元数据并解析还原；不传 opts 保持原始格式（旧测试）
const hookOpts = { hookPath: '/opt/watchdog/schedule-hook.sh', spoolDir: '/opt/watchdog/schedule-runs' };
const hookTask = { id: 'cron_n', name: 'Hook Task', expression: '*/5 * * * *', command: 'echo 100% ok', enabled: true };
const tn = appendTask('', hookTask, hookOpts);
ok('hook metadata stores original command', tn.includes('"command":"echo 100% ok"') && !tn.includes('"notify"'));
ok('hook wrapper line', tn.includes("'/opt/watchdog/schedule-hook.sh' '/opt/watchdog/schedule-runs' 'cron_n' 'Hook Task' 'echo 100\\\\% ok'"), JSON.stringify(tn));
const pn = parseCrontab(tn);
ok('hook parse restores original command', pn.tasks.length === 1 && pn.tasks[0].command === 'echo 100% ok' && pn.tasks[0].expression === '*/5 * * * *' && pn.warnings.length === 0, JSON.stringify(pn));
const hookUpdated = updateTask(tn, 'cron_n', { name: 'Hook Task 2', expression: '0 3 * * *', command: '/opt/job.sh --flag', enabled: true }, hookOpts);
ok('hook update keeps wrapper', hookUpdated.ok && hookUpdated.text.includes('"name":"Hook Task 2"') && hookUpdated.text.includes("'/opt/watchdog/schedule-hook.sh'"));
const pHookUpdated = parseCrontab(hookUpdated.ok ? hookUpdated.text : '');
ok('hook update parses', pHookUpdated.tasks[0].name === 'Hook Task 2' && pHookUpdated.tasks[0].command === '/opt/job.sh --flag');
const hookWithNormal = appendTask(hookUpdated.ok ? hookUpdated.text : '', taskA, hookOpts);
ok('normal task also wrapped when opts supplied', hookWithNormal.includes('"command":"/home/me/scripts/backup.sh"') && !hookWithNormal.includes('0 2 * * * /home/me/scripts/backup.sh'));
const hookDel = deleteTask(hookWithNormal, 'cron_a', hookOpts);
ok('delete keeps wrapper for remaining tasks', hookDel.ok && hookDel.text.includes("'/opt/watchdog/schedule-hook.sh'") && !hookDel.text.includes('cron_a'));
ok('hook metadata invalid command warning', parseCrontab('# >>> watchdog-os:task {"v":1,"id":"bad_c","name":"X","command":123}\\n0 1 * * * /bin/true\\n# <<< watchdog-os:task bad_c\\n').warnings.some((w) => w.code === 'invalid-metadata'));
ok('legacy metadata notify+command parses', (() => {
  const legacy = '# >>> watchdog-os:task {"v":1,"id":"old_n","name":"Old","notify":true,"command":"/opt/old.sh --flag"}\\n0 2 * * * /bin/true\\n# <<< watchdog-os:task old_n\\n';
  const p = parseCrontab(legacy);
  return p.warnings.length === 0 && p.tasks.length === 1 && p.tasks[0].command === '/opt/old.sh --flag';
})());
const legacyRaw = '# >>> watchdog-os:task {"v":1,"id":"legacy_a","name":"Legacy"}\\n0 2 * * * /home/me/scripts/backup.sh\\n# <<< watchdog-os:task legacy_a\\n';
const migratedRaw = renderTasksWithHooks(legacyRaw, hookOpts);
const pMigrated = parseCrontab(migratedRaw);
ok('renderTasksWithHooks migrates legacy raw task', migratedRaw !== legacyRaw && migratedRaw.includes("'/opt/watchdog/schedule-hook.sh'") && pMigrated.tasks.length === 1 && pMigrated.tasks[0].command === '/home/me/scripts/backup.sh' && pMigrated.warnings.length === 0, JSON.stringify(migratedRaw));
ok('renderTasksWithHooks idempotent', renderTasksWithHooks(migratedRaw, hookOpts) === migratedRaw);
ok('renderTasksWithHooks leaves no-task text unchanged', renderTasksWithHooks('# comment\\n', hookOpts) === '# comment\\n');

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
  console.error('test-schedule-crontab failed');
  process.exit(1);
}
