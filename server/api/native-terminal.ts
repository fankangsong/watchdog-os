/**
 * Windows 真实终端后端：node-pty(ConPTY) + ws，实现与 ttyd 相同的 HTTP/WS 契约，
 * 由 server/api/terminal.ts 的代理透明转发，前端 xterm 无需感知后端差异。
 *
 * 与 mock 的区别：这里真的用 ConPTY 拉起 PowerShell / cmd，支持光标键、ANSI 色、
 * Ctrl+C、窗口标题、resize —— 不再是回显假 shell。
 *
 * 协议：GET /token → {"token":"native"}；WS /ws（子协议 tty）首帧 JSON
 * {AuthToken, columns, rows}；服务端二进制帧首字节 '0'=输出 / '1'=标题；
 * 客户端 '0'+输入 / '1'+JSON resize。
 */
'use strict';

import * as http from 'http';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import * as pty from '@homebridge/node-pty-prebuilt-multiarch';
import type { IPty } from '@homebridge/node-pty-prebuilt-multiarch';

const argv = process.argv.slice(2);
let host = '127.0.0.1';
let port = 7681;
let cwd = process.cwd();
const shellArgs: string[] = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if ((a === '-i' || a === '--interface') && i + 1 < argv.length) host = argv[++i];
  else if ((a === '-p' || a === '--port') && i + 1 < argv.length) port = Number(argv[++i]) || 7681;
  else if ((a === '--cwd' || a === '-d') && i + 1 < argv.length) cwd = argv[++i];
  else shellArgs.push(a);
}
const shellFile = shellArgs[0] || (process.platform === 'win32' ? 'powershell.exe' : 'bash');
const shellRest = shellArgs.slice(1);

const server = http.createServer((req, res) => {
  if (req.url === '/token') {
    const body = JSON.stringify({ token: 'native' });
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
    return res.end(body);
  }
  res.writeHead(404);
  res.end();
});

const wss = new WebSocketServer({
  server,
  handleProtocols: (protocols) => (protocols.has('tty') ? 'tty' : false),
});

/** ttyd 风格二进制帧：首字节操作码 + 载荷 */
function frame(op: string, payload: string | Buffer): Buffer {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
  return Buffer.concat([Buffer.from(op, 'ascii'), body]);
}

/** OSC 0 / 2 标题串 → ttyd 的 '1' 帧；跨 chunk 的半串会漏，仅用于窗口标题装饰 */
function oscTitle(s: string): string {
  const m = /\x1b\](?:0|2);([^\x07\x1b]*)(?:\x07|\x1b\\)/.exec(s);
  return m && m[1] ? m[1] : '';
}

wss.on('connection', (ws: WebSocket) => {
  let term: IPty | null = null;
  let initialized = false;

  const cleanup = (): void => {
    if (term) {
      try { term.kill(); } catch { /* 已退出 */ }
      term = null;
    }
  };

  ws.on('message', (raw, isBinary) => {
    const data = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);

    if (!initialized) {
      initialized = true;
      let cols = 80;
      let rows = 24;
      try {
        const init = JSON.parse(data.toString('utf8')) as { columns?: number; rows?: number };
        cols = Number(init.columns) || 80;
        rows = Number(init.rows) || 24;
      } catch { /* 首帧非法时用默认尺寸 */ }

      try {
        term = pty.spawn(shellFile, shellRest, {
          name: 'xterm-256color',
          cols,
          rows,
          cwd,
          env: { ...process.env },
        });
      } catch (e) {
        ws.send(frame('0', `native PTY failed: ${(e as Error).message}\r\n`));
        return;
      }

      term.onData((d: string | Buffer) => {
        if (ws.readyState !== 1) return;
        const s = Buffer.isBuffer(d) ? d.toString('utf8') : d;
        const title = oscTitle(s);
        if (title) ws.send(frame('1', title));
        ws.send(frame('0', d));
      });
      term.onExit(() => {
        cleanup();
        try { ws.close(); } catch { /* 已关闭 */ }
      });
      return;
    }

    if (!term || !data.length) return;
    const op = String.fromCharCode(data[0]);
    const payload = data.subarray(1);
    if (op === '0') {
      term.write(payload.toString('utf8'));
    } else if (op === '1') {
      try {
        const size = JSON.parse(payload.toString('utf8')) as { columns?: number; rows?: number };
        term.resize(Number(size.columns) || 80, Number(size.rows) || 24);
      } catch { /* 非法 resize 帧忽略 */ }
    }
  });

  ws.on('close', cleanup);
  ws.on('error', cleanup);
});

server.on('error', (e) => {
  console.error('[native-pty] listen failed: ' + e.message);
  process.exit(1);
});

server.listen(port, host, () => {
  console.error(`[native-pty] listening on http://${host}:${port}/  shell=${shellFile} ${shellRest.join(' ')}`);
});

process.on('SIGTERM', () => {
  wss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
});
