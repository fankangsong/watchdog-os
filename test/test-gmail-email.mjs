#!/usr/bin/env node
/* Gmail 邮件通知渠道纯逻辑回归（隔离 WATCHDOG_HOME，无需网络）：
 *   node --import tsx test/test-gmail-email.mjs
 * 覆盖：配置默认值/归一化、Gmail 目标解析与字段错误、通知级别/来源过滤、MIME 编码/头注入/点号转义、测试邮件与密码脱敏。 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createTestConfig } = require('./helpers/test-config.js');

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tc = createTestConfig();
process.env.WATCHDOG_HOME = tc.dir;
process.env.WATCHDOG_ENV_FILE = path.join(tc.dir, '__no_env__');
process.env.HOST = '';
process.env.PORT = '';
process.env.BASE_PATH = '';

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (e) {
    failed++;
    console.error(`FAIL ${name}: ${e && e.stack ? e.stack : e}`);
  }
}

const configUrl = pathToFileURL(path.join(ROOT, 'server', 'config.ts')).href;
const channelUrl = pathToFileURL(path.join(ROOT, 'server', 'lib', 'emailChannel.ts')).href;
const { normalizeRawConfig, defaultRawConfig } = await import(configUrl);
const channel = await import(channelUrl);

const APP_PASSWORD = 'abcd efgh ijkl mnop';
const APP_PASSWORD_TRIMMED = 'abcdefghijklmnop';

function gmailCfg(overrides = {}) {
  return {
    enabled: true,
    address: 'me@gmail.com',
    appPassword: APP_PASSWORD_TRIMMED,
    to: '',
    minLevel: 'warning',
    sources: { monitor: true, certs: true, reminders: true, schedule: true, shortcuts: true },
    ...overrides,
  };
}

function item(overrides = {}) {
  return {
    id: 'ntf_test_1',
    seq: 1,
    source: 'monitor',
    level: 'warning',
    title: 'CPU Usage High',
    body: 'CPU has been above 90% for 3 samples.',
    dedupeKey: 'monitor:cpu',
    createdAt: Date.UTC(2027, 0, 2, 10, 0, 0),
    ...overrides,
  };
}

check('config: gmail 默认值与归一化（去空格、trim、非法值回落）', () => {
  const def = defaultRawConfig();
  assert.deepEqual(def.apps.notifications.gmail, {
    enabled: false,
    address: '',
    appPassword: '',
    to: '',
    minLevel: 'warning',
    sources: { monitor: true, certs: true, reminders: true, schedule: true, shortcuts: true },
  });
  assert.deepEqual(def.apps.notifications.sources.schedule, { enabled: true });
  assert.deepEqual(def.apps.notifications.sources.shortcuts, { enabled: true });

  const normalized = normalizeRawConfig({
    apps: {
      notifications: {
        gmail: {
          enabled: true,
          address: '  me@gmail.com  ',
          appPassword: APP_PASSWORD,
          to: ' alert@example.com ',
          minLevel: 'critical',
          sources: { monitor: false },
        },
      },
    },
  });
  assert.deepEqual(normalized.apps.notifications.gmail, {
    enabled: true,
    address: 'me@gmail.com',
    appPassword: APP_PASSWORD_TRIMMED,
    to: 'alert@example.com',
    minLevel: 'critical',
    sources: { monitor: false, certs: true, reminders: true, schedule: true, shortcuts: true },
  });

  const bad = normalizeRawConfig({
    apps: {
      notifications: {
        gmail: {
          enabled: 'yes',
          address: 'not-an-email',
          appPassword: 'too-short',
          to: 'bad@@example',
          minLevel: 'verbose',
          sources: { monitor: 'yes', reminders: false, schedule: false },
        },
      },
    },
  });
  assert.deepEqual(bad.apps.notifications.gmail, {
    enabled: false,
    address: '',
    appPassword: '',
    to: '',
    minLevel: 'warning',
    sources: { monitor: true, certs: true, reminders: false, schedule: false, shortcuts: true },
  });
});

check('target: 解析发件/收件地址，缺省收件人为自己；非法值抛 EmailConfigError 带字段', () => {
  assert.deepEqual(channel.resolveGmailTarget(gmailCfg()), {
    from: 'me@gmail.com',
    to: 'me@gmail.com',
    password: APP_PASSWORD_TRIMMED,
  });
  assert.deepEqual(channel.resolveGmailTarget(gmailCfg({ to: 'alerts@example.com' })), {
    from: 'me@gmail.com',
    to: 'alerts@example.com',
    password: APP_PASSWORD_TRIMMED,
  });
  // 兼容带展示空格的 16 位应用专用密码
  assert.equal(channel.resolveGmailTarget(gmailCfg({ appPassword: APP_PASSWORD })).password, APP_PASSWORD_TRIMMED);

  const cases = [
    [{ address: '' }, 'gmail.address'],
    [{ address: 'bad' }, 'gmail.address'],
    [{ appPassword: '' }, 'gmail.appPassword'],
    [{ appPassword: 'abcdef' }, 'gmail.appPassword'],
    [{ to: 'bad@@example' }, 'gmail.to'],
  ];
  for (const [overrides, field] of cases) {
    assert.throws(
      () => channel.resolveGmailTarget(gmailCfg(overrides)),
      (e) => e instanceof channel.EmailConfigError && e.field === field,
      `${field} -> ${JSON.stringify(overrides)}`
    );
  }
});

check('gating: 级别阈值、来源过滤与未配置凭据', () => {
  assert.equal(channel.shouldEmailNotification(item({ level: 'warning' }), gmailCfg()), true);
  assert.equal(channel.shouldEmailNotification(item({ level: 'critical' }), gmailCfg()), true);
  assert.equal(channel.shouldEmailNotification(item({ level: 'info' }), gmailCfg()), false);
  assert.equal(channel.shouldEmailNotification(item({ level: 'success' }), gmailCfg()), false);
  assert.equal(channel.shouldEmailNotification(item({ level: 'info' }), gmailCfg({ minLevel: 'info' })), true);
  assert.equal(channel.shouldEmailNotification(item({ level: 'success' }), gmailCfg({ minLevel: 'success' })), true);
  assert.equal(channel.shouldEmailNotification(item({ level: 'warning' }), gmailCfg({ minLevel: 'critical' })), false);
  assert.equal(channel.shouldEmailNotification(item({ level: 'critical' }), gmailCfg({ minLevel: 'critical' })), true);
  // 测试通知永不外发；关闭开关或凭据非法一律跳过
  assert.equal(channel.shouldEmailNotification(item({ source: 'test', level: 'critical' }), gmailCfg()), false);
  assert.equal(channel.shouldEmailNotification(item(), gmailCfg({ enabled: false })), false);
  assert.equal(channel.shouldEmailNotification(item(), gmailCfg({ address: '' })), false);
  assert.equal(channel.shouldEmailNotification(item(), gmailCfg({ appPassword: 'bad' })), false);
  assert.equal(channel.shouldEmailNotification(item(), gmailCfg({ to: 'bad' })), false);
  // 按通知来源（应用）勾选：关闭某一个来源不影响其它来源
  const allOn = { monitor: true, certs: true, reminders: true, schedule: true, shortcuts: true };
  const monitorOff = gmailCfg({ sources: { ...allOn, monitor: false } });
  assert.equal(channel.shouldEmailNotification(item({ source: 'monitor' }), monitorOff), false);
  assert.equal(channel.shouldEmailNotification(item({ source: 'certs' }), monitorOff), true);
  const certsOff = gmailCfg({ sources: { ...allOn, certs: false } });
  assert.equal(channel.shouldEmailNotification(item({ source: 'certs' }), certsOff), false);
  assert.equal(channel.shouldEmailNotification(item({ source: 'monitor' }), certsOff), true);
  const remindersOff = gmailCfg({ sources: { ...allOn, reminders: false }, minLevel: 'info' });
  assert.equal(channel.shouldEmailNotification(item({ source: 'reminder', level: 'info' }), remindersOff), false);
  const remindersOn = gmailCfg({ sources: allOn, minLevel: 'info' });
  assert.equal(channel.shouldEmailNotification(item({ source: 'reminder', level: 'info' }), remindersOn), true);
  const scheduleOff = gmailCfg({ sources: { ...allOn, schedule: false } });
  assert.equal(channel.shouldEmailNotification(item({ source: 'schedule' }), scheduleOff), false);
  assert.equal(channel.shouldEmailNotification(item({ source: 'shortcuts' }), scheduleOff), true);
  const shortcutsOff = gmailCfg({ sources: { ...allOn, shortcuts: false } });
  assert.equal(channel.shouldEmailNotification(item({ source: 'shortcuts' }), shortcutsOff), false);
  assert.equal(channel.shouldEmailNotification(item({ source: 'schedule' }), shortcutsOff), true);
});

check('mime: UTF-8 subject 编码、头注入清理、正文 base64 折行与 CRLF', () => {
  const text = '第一行\nSecond line\n' + 'x'.repeat(200);
  const mime = channel.composeMimeMessage({
    from: 'me@gmail.com',
    to: 'alerts@example.com',
    subject: '警报\r\nBcc: evil@example.com',
    text,
    date: Date.UTC(2027, 0, 2, 10, 0, 0),
    messageId: '<fixed@watchdog-os.local>',
  });
  assert.ok(mime.endsWith('\r\n'));
  assert.equal(mime.replace(/\r\n/g, '').includes('\n'), false, '只允许 CRLF 行尾');
  const split = mime.indexOf('\r\n\r\n');
  assert.ok(split > 0);
  const headerBlock = mime.slice(0, split);
  const bodyBlock = mime.slice(split + 4);
  assert.ok(headerBlock.includes('From: Watchdog OS <me@gmail.com>'));
  assert.ok(headerBlock.includes('To: <alerts@example.com>'));
  assert.ok(headerBlock.includes('Date: Sat, 02 Jan 2027 10:00:00 GMT'));
  assert.ok(headerBlock.includes('Message-ID: <fixed@watchdog-os.local>'));
  assert.ok(headerBlock.includes('Content-Type: text/plain; charset=UTF-8'));
  // 中文/换行标题整行按 RFC 2047 编码，且注入的 Bcc 不会成为独立头
  const subjectLine = headerBlock.split('\r\n').find((l) => l.startsWith('Subject: '));
  assert.ok(subjectLine && /^Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/.test(subjectLine));
  const decodedSubject = Buffer.from(subjectLine.slice('Subject: =?UTF-8?B?'.length, -2), 'base64').toString('utf8');
  assert.equal(decodedSubject, '警报 Bcc: evil@example.com');
  assert.equal(headerBlock.includes('\r\nBcc:'), false);
  // 正文 base64 折行到 76 字符并解码还原（CRLF 化）
  const bodyLines = bodyBlock.split('\r\n').filter(Boolean);
  assert.ok(bodyLines.length > 1 && bodyLines.every((l) => l.length <= 76));
  assert.equal(Buffer.from(bodyLines.join(''), 'base64').toString('utf8'), text.replace(/\n/g, '\r\n'));
});

check('mime: 通知邮件主题与正文包含级别/来源/内容；测试邮件可组装', () => {
  const mime = channel.buildNotificationMime(item(), gmailCfg({ to: 'alerts@example.com' }));
  const split = mime.indexOf('\r\n\r\n');
  const header = mime.slice(0, split);
  const decodedBody = Buffer.from(mime.slice(split + 4).split('\r\n').join(''), 'base64').toString('utf8');
  const subjectLine = header.split('\r\n').find((l) => l.startsWith('Subject: '));
  assert.equal(subjectLine, 'Subject: [Watchdog OS] CPU Usage High');
  assert.ok(decodedBody.includes('Title: CPU Usage High'));
  assert.ok(decodedBody.includes('Level: Warning'));
  assert.ok(decodedBody.includes('Source: System Monitor'));
  assert.ok(decodedBody.includes('CPU has been above 90% for 3 samples.'));
  assert.ok(decodedBody.includes('2027-01-02 10:00:00 UTC'));

  const testMime = channel.buildTestMime(gmailCfg(), Date.UTC(2027, 0, 2, 10, 0, 0));
  assert.ok(testMime.includes('Subject: [Watchdog OS] Gmail Test Email'));
  assert.ok(testMime.includes('To: <me@gmail.com>'));

  // 未配置时抛 EmailConfigError
  assert.throws(
    () => channel.buildNotificationMime(item(), gmailCfg({ address: '' })),
    (e) => e instanceof channel.EmailConfigError && e.field === 'gmail.address'
  );
});

check('smtp: dot-stuffing 转义以点号开头的行并保证 CRLF 结尾', () => {
  const mime = 'A: 1\r\n\r\n.hidden\r\n..two\r\nend';
  const stuffed = channel.dotStuffMessage(mime);
  assert.equal(stuffed, 'A: 1\r\n\r\n..hidden\r\n...two\r\nend\r\n');
});

check('redact: 错误信息中的密码被替换为 ***', () => {
  const msg = `AUTH failed for ${APP_PASSWORD_TRIMMED} (raw ${APP_PASSWORD})`;
  const redacted = channel.redactSecrets(msg, APP_PASSWORD);
  assert.equal(redacted.includes(APP_PASSWORD_TRIMMED), false);
  assert.equal(redacted.includes(APP_PASSWORD), false);
  assert.ok(redacted.includes('***'));
});

tc.cleanup();
console.log(`\ngmail email tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
