/**
 * Gmail 邮件通知渠道（个人 Gmail + 应用专用密码，SMTP over TLS）。
 *
 * - 零第三方依赖：仅用 node:tls / node:crypto 实现最小 SMTP 事务（EHLO + AUTH PLAIN/LOGIN + DATA）；
 * - 固定连接 smtp.gmail.com:465（隐式 TLS，证书默认校验）；
 * - 常驻订阅 notificationStore 的新通知事件（仅新事件，不重放历史），命中 apps.notifications.gmail
 *   策略后串行限流发送，不阻塞落盘；配置每次实时从 getNotificationPolicy() 读取，支持热更新；
 * - 发送失败只打 [gmail] warn 日志，绝不反向创建通知（避免失败告警递归发信）；
 * - 对外提供纯函数（目标解析 / 过滤 / MIME 组装）便于无网络单测。
 */
'use strict';

import * as tls from 'node:tls';
import * as crypto from 'node:crypto';
import {
  EMAIL_ADDRESS_RE,
  GMAIL_APP_PASSWORD_RE,
  normalizeGmailAppPassword,
  type NotificationsGmailConfig,
} from '../config';
import { getNotificationPolicy, subscribeNotificationStream } from './notificationStore';
import type { NotificationLevel, NotificationRecord, NotificationSource } from './notificationTypes';

export const GMAIL_SMTP_HOST = 'smtp.gmail.com';
export const GMAIL_SMTP_PORT = 465;
export const GMAIL_SMTP_TIMEOUT_MS = 20_000;

const LEVEL_RANK: Record<NotificationLevel, number> = {
  info: 0,
  success: 1,
  warning: 2,
  critical: 3,
};

const LEVEL_LABELS: Record<NotificationLevel, string> = {
  info: 'Info',
  success: 'Success',
  warning: 'Warning',
  critical: 'Critical',
};

const SOURCE_LABELS: Record<NotificationSource, string> = {
  monitor: 'System Monitor',
  certs: 'Certificates',
  reminder: 'Scheduled Reminder',
  schedule: 'Schedule Task',
  shortcuts: 'Shortcuts',
  system: 'System',
  test: 'Test',
};

const MAX_QUEUE = 50;
const MAX_SENDS_PER_MINUTE = 10;
const SEND_WINDOW_MS = 60_000;
const SENT_ID_MEMORY = 500;
const EHLO_DOMAIN = 'watchdog-os.local';

export class EmailConfigError extends Error {
  field: string;
  constructor(field: string, message: string) {
    super(message);
    this.name = 'EmailConfigError';
    this.field = field;
  }
}

export class EmailSendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmailSendError';
  }
}

export interface ResolvedGmailTarget {
  from: string;
  to: string;
  password: string;
}

/** 脱敏：错误信息与日志中绝不出现应用专用密码 */
export function redactSecrets(text: string, secret: string): string {
  const raw = typeof secret === 'string' ? secret.trim() : '';
  const compact = normalizeGmailAppPassword(secret);
  let out = text;
  if (raw) out = out.split(raw).join('***');
  if (compact) out = out.split(compact).join('***');
  return out;
}

/** 校验并解析 Gmail 发送目标；缺少/非法字段抛 EmailConfigError（带前端字段路径） */
export function resolveGmailTarget(gmail: NotificationsGmailConfig): ResolvedGmailTarget {
  const from = (gmail.address || '').trim();
  if (!from) throw new EmailConfigError('gmail.address', 'Gmail address is required.');
  if (!EMAIL_ADDRESS_RE.test(from)) {
    throw new EmailConfigError('gmail.address', 'Gmail address is not a valid email address.');
  }
  const password = normalizeGmailAppPassword(gmail.appPassword);
  if (!password) {
    throw new EmailConfigError('gmail.appPassword', 'App Password is required.');
  }
  if (!GMAIL_APP_PASSWORD_RE.test(password)) {
    throw new EmailConfigError('gmail.appPassword', 'App Password must be 16 letters or digits.');
  }
  const toRaw = (gmail.to || '').trim();
  const to = toRaw || from;
  if (!EMAIL_ADDRESS_RE.test(to)) {
    throw new EmailConfigError('gmail.to', 'Send-to address is not a valid email address.');
  }
  return { from, to, password };
}

/** 纯策略判定：全局开关/队列状态由调用方处理，这里只看单条通知与 Gmail 配置 */
export function shouldEmailNotification(
  item: Pick<NotificationRecord, 'source' | 'level'>,
  gmail: NotificationsGmailConfig
): boolean {
  if (!gmail.enabled) return false;
  if (item.source === 'test') return false;
  if (item.source === 'monitor' && gmail.sources?.monitor === false) return false;
  if (item.source === 'certs' && gmail.sources?.certs === false) return false;
  if (item.source === 'reminder' && gmail.sources?.reminders === false) return false;
  if (item.source === 'schedule' && gmail.sources?.schedule === false) return false;
  if (item.source === 'shortcuts' && gmail.sources?.shortcuts === false) return false;
  const minRank = LEVEL_RANK[gmail.minLevel] ?? LEVEL_RANK.warning;
  const itemRank = LEVEL_RANK[item.level] ?? 0;
  if (itemRank < minRank) return false;
  if (!EMAIL_ADDRESS_RE.test((gmail.address || '').trim())) return false;
  if (!GMAIL_APP_PASSWORD_RE.test(normalizeGmailAppPassword(gmail.appPassword))) return false;
  const to = (gmail.to || '').trim() || (gmail.address || '').trim();
  if (!EMAIL_ADDRESS_RE.test(to)) return false;
  return true;
}

/** 去掉 header 注入（CR/LF）并转义非 ASCII 为 RFC 2047 编码字 */
export function encodeMimeHeaderValue(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ').trim();
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

/** 正文 base64 按 76 字符折行（CRLF） */
export function base64Wrap(text: string): string {
  const b64 = Buffer.from(text, 'utf8').toString('base64');
  const chunks = b64.match(/.{1,76}/g);
  return chunks ? chunks.join('\r\n') : '';
}

export function formatMailTimestamp(ms: number): string {
  return new Date(ms).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
}

export interface NotificationMailContent {
  subject: string;
  text: string;
}

export function buildNotificationEmailContent(item: NotificationRecord): NotificationMailContent {
  const title = (item.title || '').trim() || 'Notification';
  const lines = [
    'Watchdog OS Notification',
    '------------------------',
    `Title: ${title}`,
    `Level: ${LEVEL_LABELS[item.level] || item.level}`,
    `Source: ${SOURCE_LABELS[item.source] || item.source}`,
    `Time: ${formatMailTimestamp(item.createdAt || Date.now())}`,
    '',
  ];
  const body = (item.body || '').trim();
  lines.push(body || '(no details)');
  return { subject: `[Watchdog OS] ${title}`, text: lines.join('\n') };
}

export interface ComposeMimeInput {
  from: string;
  to: string;
  subject: string;
  text: string;
  date?: number;
  messageId?: string;
}

/** 组装纯文本 UTF-8 MIME 邮件（CRLF 行尾） */
export function composeMimeMessage(input: ComposeMimeInput): string {
  const dateMs = input.date ?? Date.now();
  const messageId = input.messageId || `<${crypto.randomUUID()}@watchdog-os.local>`;
  const headers = [
    `From: Watchdog OS <${input.from.replace(/[\r\n]+/g, '').trim()}>`,
    `To: <${input.to.replace(/[\r\n]+/g, '').trim()}>`,
    `Subject: ${encodeMimeHeaderValue(input.subject)}`,
    `Date: ${new Date(dateMs).toUTCString()}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
  ];
  const body = base64Wrap(input.text.replace(/\r?\n/g, '\r\n'));
  return `${headers.join('\r\n')}\r\n\r\n${body}\r\n`;
}

export function buildNotificationMime(
  item: NotificationRecord,
  gmail: NotificationsGmailConfig,
  date = Date.now()
): string {
  const target = resolveGmailTarget(gmail);
  const content = buildNotificationEmailContent(item);
  return composeMimeMessage({
    from: target.from,
    to: target.to,
    subject: content.subject,
    text: content.text,
    date,
  });
}

export function buildTestMime(gmail: NotificationsGmailConfig, date = Date.now()): string {
  const target = resolveGmailTarget(gmail);
  const text = [
    'Watchdog OS Gmail Test Email',
    '-----------------------------',
    '',
    'Your Gmail notification settings work. New notifications at or above the configured minimum level will be emailed to this address.',
    '',
    `From: ${target.from}`,
    `To: ${target.to}`,
    `Time: ${formatMailTimestamp(date)}`,
  ].join('\n');
  return composeMimeMessage({
    from: target.from,
    to: target.to,
    subject: '[Watchdog OS] Gmail Test Email',
    text,
    date,
  });
}

/** DATA 阶段点号转义（SMTP dot-stuffing），保证以 CRLF 结束 */
export function dotStuffMessage(mime: string): string {
  const normalized = mime.replace(/\r?\n/g, '\r\n');
  const withEnding = normalized.endsWith('\r\n') ? normalized : `${normalized}\r\n`;
  return withEnding
    .split('\r\n')
    .map((line) => (line.startsWith('.') ? `.${line}` : line))
    .join('\r\n');
}

/* ---------------- 最小 SMTP over TLS 客户端 ---------------- */

interface SmtpResponse {
  code: number;
  lines: string[];
}

class SmtpConnection {
  private socket: tls.TLSSocket;
  private buffer = '';
  private partialLines: string[] = [];
  private partialCode: number | null = null;
  private responses: SmtpResponse[] = [];
  private waiters: Array<{ resolve: (r: SmtpResponse) => void; reject: (e: Error) => void }> = [];
  private failure: Error | null = null;
  private protocolError: Error | null = null;

  constructor(socket: tls.TLSSocket) {
    this.socket = socket;
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      this.buffer += chunk;
      this.drainBuffer();
    });
    socket.on('error', (e: Error) => this.fail(e));
    socket.on('timeout', () => {
      this.fail(new Error('SMTP connection timed out'));
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
    });
    socket.on('close', () => this.fail(new Error('SMTP connection closed')));
  }

  private drainBuffer(): void {
    for (;;) {
      const idx = this.buffer.indexOf('\n');
      if (idx < 0) break;
      let line = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      this.handleLine(line);
    }
    this.flushWaiters();
  }

  private handleLine(line: string): void {
    if (this.protocolError) return;
    const m = /^(\d{3})([ -])(.*)$/.exec(line);
    if (!m) {
      this.protocolError = new Error('Unexpected SMTP response');
      return;
    }
    const code = Number(m[1]);
    if (this.partialCode === null) this.partialCode = code;
    this.partialLines.push(m[3]);
    if (m[2] === ' ') {
      this.responses.push({ code: this.partialCode, lines: this.partialLines });
      this.partialLines = [];
      this.partialCode = null;
    }
  }

  private flushWaiters(): void {
    if (this.protocolError) {
      while (this.waiters.length > 0) this.waiters.shift()!.reject(this.protocolError);
      return;
    }
    while (this.waiters.length > 0 && this.responses.length > 0) {
      const waiter = this.waiters.shift()!;
      waiter.resolve(this.responses.shift()!);
    }
  }

  private fail(err: Error): void {
    if (!this.failure) this.failure = err;
    while (this.waiters.length > 0) this.waiters.shift()!.reject(this.failure);
  }

  readResponse(): Promise<SmtpResponse> {
    if (this.responses.length > 0) return Promise.resolve(this.responses.shift()!);
    if (this.protocolError) return Promise.reject(this.protocolError);
    if (this.failure) return Promise.reject(this.failure);
    return new Promise<SmtpResponse>((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
  }

  private writeRaw(data: string): void {
    if (this.failure) throw this.failure;
    if (this.protocolError) throw this.protocolError;
    this.socket.write(data, 'utf8');
  }

  async command(line: string): Promise<SmtpResponse> {
    this.writeRaw(`${line}\r\n`);
    return this.readResponse();
  }

  async sendData(mime: string): Promise<SmtpResponse> {
    this.writeRaw(`${dotStuffMessage(mime)}.\r\n`);
    return this.readResponse();
  }

  close(): void {
    try {
      this.socket.end();
    } catch {
      /* ignore */
    }
    try {
      this.socket.destroy();
    } catch {
      /* ignore */
    }
  }
}

function connectSmtp(
  host: string,
  port: number,
  timeoutMs: number,
  extra?: tls.ConnectionOptions
): Promise<tls.TLSSocket> {
  return new Promise<tls.TLSSocket>((resolve, reject) => {
    let settled = false;
    const socket = tls.connect({ host, port, servername: host, ...(extra || {}) });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners('error');
      socket.on('error', () => {});
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
      reject(new Error('SMTP connection timed out'));
    }, timeoutMs);
    timer.unref?.();

    const onError = (e: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
      reject(e);
    };
    socket.once('error', onError);
    socket.once('secureConnect', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeListener('error', onError);
      socket.setTimeout(timeoutMs);
      resolve(socket);
    });
  });
}

function authMechanisms(ehlo: SmtpResponse): string[] {
  const out: string[] = [];
  for (const raw of ehlo.lines) {
    const m = /^AUTH\s+(.+)$/i.exec(raw.trim());
    if (!m) continue;
    for (const token of m[1].split(/\s+/)) {
      if (token) out.push(token.toUpperCase());
    }
  }
  return out;
}

function responseText(r: SmtpResponse): string {
  return `${r.code} ${r.lines.join(' ').replace(/\s+/g, ' ').trim()}`.slice(0, 300);
}

export interface SmtpSendOptions {
  user: string;
  pass: string;
  from: string;
  to: string;
  mime: string;
  /** 缺省固定 Gmail SMTP；仅测试时覆盖 */
  host?: string;
  port?: number;
  timeoutMs?: number;
  tlsOptions?: tls.ConnectionOptions;
}

export async function sendSmtpMail(opts: SmtpSendOptions): Promise<void> {
  const host = opts.host || GMAIL_SMTP_HOST;
  const port = opts.port || GMAIL_SMTP_PORT;
  const timeoutMs = opts.timeoutMs || GMAIL_SMTP_TIMEOUT_MS;
  const pass = normalizeGmailAppPassword(opts.pass);
  const user = opts.user.trim();
  const from = opts.from.trim();
  const to = opts.to.trim();

  const authFailure = (r: SmtpResponse): EmailSendError => {
    if (r.code === 535 || r.code === 534 || r.code === 530) {
      return new EmailSendError(
        'Gmail rejected the login. Check the Gmail address and 16-character App Password (2-Step Verification is required).'
      );
    }
    return new EmailSendError(`Gmail SMTP authentication failed (${responseText(r)})`);
  };

  let socket: tls.TLSSocket | null = null;
  let conn: SmtpConnection | null = null;
  try {
    socket = await connectSmtp(host, port, timeoutMs, opts.tlsOptions);
    conn = new SmtpConnection(socket);
    const greeting = await conn.readResponse();
    if (greeting.code !== 220) {
      throw new EmailSendError(`Gmail SMTP unavailable (${responseText(greeting)})`);
    }
    const ehlo = await conn.command(`EHLO ${EHLO_DOMAIN}`);
    if (ehlo.code !== 250) {
      throw new EmailSendError(`Gmail SMTP rejected EHLO (${responseText(ehlo)})`);
    }
    const mechs = authMechanisms(ehlo);
    if (mechs.includes('PLAIN')) {
      const token = Buffer.from(`\u0000${user}\u0000${pass}`, 'utf8').toString('base64');
      const r = await conn.command(`AUTH PLAIN ${token}`);
      if (r.code !== 235) throw authFailure(r);
    } else if (mechs.includes('LOGIN')) {
      const r1 = await conn.command('AUTH LOGIN');
      if (r1.code !== 334) throw authFailure(r1);
      const r2 = await conn.command(Buffer.from(user, 'utf8').toString('base64'));
      if (r2.code !== 334) throw authFailure(r2);
      const r3 = await conn.command(Buffer.from(pass, 'utf8').toString('base64'));
      if (r3.code !== 235) throw authFailure(r3);
    } else {
      throw new EmailSendError('Gmail SMTP did not offer a supported login method');
    }
    const mailFrom = await conn.command(`MAIL FROM:<${from}>`);
    if (mailFrom.code !== 250) {
      throw new EmailSendError(`Gmail rejected the sender address (${responseText(mailFrom)})`);
    }
    const rcpt = await conn.command(`RCPT TO:<${to}>`);
    if (rcpt.code !== 250 && rcpt.code !== 251) {
      throw new EmailSendError(`Gmail rejected the recipient address (${responseText(rcpt)})`);
    }
    const dataStart = await conn.command('DATA');
    if (dataStart.code !== 354) {
      throw new EmailSendError(`Gmail SMTP did not accept message data (${responseText(dataStart)})`);
    }
    const dataEnd = await conn.sendData(opts.mime);
    if (dataEnd.code !== 250) {
      throw new EmailSendError(`Gmail rejected the email (${responseText(dataEnd)})`);
    }
    try {
      await conn.command('QUIT');
    } catch {
      /* 已投递成功，QUIT 失败不影响结果 */
    }
  } catch (e) {
    const raw = e instanceof Error ? e.message : String(e);
    throw new EmailSendError(redactSecrets(raw, pass));
  } finally {
    if (conn) conn.close();
    else if (socket) {
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
    }
  }
}

/** 用当前已保存的 Gmail 配置发送一封测试邮件（不要求 enabled=true，但必须已有地址与密码） */
export async function sendGmailTestEmail(): Promise<void> {
  const gmail = getNotificationPolicy().gmail;
  const target = resolveGmailTarget(gmail);
  const now = Date.now();
  const mime = buildTestMime(gmail, now);
  await sendSmtpMail({
    user: target.from,
    pass: target.password,
    from: target.from,
    to: target.to,
    mime,
  });
}

/* ---------------- 运行期订阅队列（仅在服务端运行，浏览器关闭也发信） ---------------- */

let unsubscribeStream: (() => void) | null = null;
let channelRunning = false;
let queue: NotificationRecord[] = [];
let draining = false;
const sentIdOrder: string[] = [];
const sentIdSet = new Set<string>();
let sendTimestamps: number[] = [];

function rememberSentId(id: string): void {
  if (sentIdSet.has(id)) return;
  sentIdSet.add(id);
  sentIdOrder.push(id);
  while (sentIdOrder.length > SENT_ID_MEMORY) {
    const old = sentIdOrder.shift();
    if (old) sentIdSet.delete(old);
  }
}

function enqueueForEmail(item: NotificationRecord): void {
  const policy = getNotificationPolicy();
  if (!policy.enabled || !shouldEmailNotification(item, policy.gmail)) return;
  if (sentIdSet.has(item.id)) return;
  rememberSentId(item.id);
  if (queue.length >= MAX_QUEUE) {
    const dropped = queue.shift();
    if (dropped) console.warn('[gmail] 邮件队列已满，丢弃最早的通知:', dropped.id);
  }
  queue.push(item);
  void drainEmailQueue();
}

async function drainEmailQueue(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    while (channelRunning && queue.length > 0) {
      const item = queue.shift()!;
      const policy = getNotificationPolicy();
      if (!policy.enabled || !shouldEmailNotification(item, policy.gmail)) continue;
      const now = Date.now();
      sendTimestamps = sendTimestamps.filter((t) => now - t < SEND_WINDOW_MS);
      if (sendTimestamps.length >= MAX_SENDS_PER_MINUTE) {
        console.warn('[gmail] 已达到每分钟发送上限，跳过通知:', item.id);
        continue;
      }
      try {
        const target = resolveGmailTarget(policy.gmail);
        const mime = buildNotificationMime(item, policy.gmail, now);
        await sendSmtpMail({
          user: target.from,
          pass: target.password,
          from: target.from,
          to: target.to,
          mime,
        });
        sendTimestamps.push(Date.now());
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.warn('[gmail] 发送通知邮件失败:', redactSecrets(msg, policy.gmail.appPassword));
      }
    }
  } finally {
    draining = false;
  }
}

/** 启动 Gmail 渠道（幂等）：只订阅启动后的新通知，绝不补发历史 */
export function startEmailChannel(): void {
  if (unsubscribeStream) return;
  channelRunning = true;
  unsubscribeStream = subscribeNotificationStream((ev) => {
    if (ev.envelope.type !== 'upsert') return;
    enqueueForEmail(ev.envelope.item);
  });
}

/** 停止 Gmail 渠道并清空待发队列（幂等） */
export function stopEmailChannel(): void {
  channelRunning = false;
  if (unsubscribeStream) {
    unsubscribeStream();
    unsubscribeStream = null;
  }
  queue = [];
  sendTimestamps = [];
}
