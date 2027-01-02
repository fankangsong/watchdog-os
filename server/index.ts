#!/usr/bin/env node
/**
 * 系统探针监控服务（零依赖 Node.js）—— 瘦入口
 *
 * 功能（实现按模块拆分在同级目录下，本文件只负责组装与生命周期）：
 *  - config.ts        配置加载（~/.watchdog-os/config.yaml，唯一配置来源）
 *  - lib/http.js      HTTP 基础工具
 *  - lib/auth.js      JWT 鉴权
 *  - api/metrics.js   指标采集（MonitorApp）
 *  - api/printer.js   打印机采集
 *  - api/terminal.js  终端 ttyd 代理（ttyd 后端服务）
 *  - api/chat.js      Hermes 聊天代理（ChatApp）
 *  - api/fs.js        文件管理（FinderApp / EditorApp）
 *  - api/drafts.js    编辑器草稿缓存（EditorApp）
 *  - static.js        静态资源服务
 *  - router.js        API 路由分发与 WS 升级处理
 *
 * 启动：pnpm dev（tsx 直跑本 TS 源码）；生产先 pnpm build 再 pnpm start（跑 dist/server/index.js）
 * 配置：~/.watchdog-os/config.yaml（唯一来源，首次启动由 Setup Assistant 生成）
 */
'use strict';

import * as http from 'http';
import {
  cfg, BASE, getConfigFilePath, isSetupBlocked, isSetupMode, getListenerInfo,
} from './config';
import { send } from './lib/http';
import { stopTerminal, cleanupSync as terminalCleanupSync } from './api/terminal';
import { stopCameraSync } from './api/camera';
import { stopArchiveJob, cleanupSync as archiveCleanupSync } from './api/archive';
import { stopForegroundShortcutsSync } from './lib/shortcutsRunner';
import { stopNotificationServices } from './lib/notificationServices';
import { startBackgroundServices } from './runtime';
import { route, handleUpgrade } from './router';
import type { Req, Res } from './types';

/** 兼容 strict 下 catch(unknown)：保持原 (x && x.field) || x 的取值语义 */
function errField(x: unknown, field: 'message' | 'stack'): unknown {
  const o = x as { message?: unknown; stack?: unknown } | null | undefined;
  return (o && o[field]) || x;
}

const server = http.createServer(async (req: Req, res: Res) => {
  try {
    const url = new URL(req.url!, 'http://localhost');
    await route(req, res, url);
  } catch (e) {
    send(res, 500, { error: String(errField(e, 'message')) });
  }
});

server.on('upgrade', handleUpgrade);

/** 监听错误（端口被占用等）：给出可操作提示后退出。
 *  不加该监听时 EADDRINUSE 以裸堆栈崩溃（曾表现「重启后服务莫名不见、接口全失联」） */
server.on('error', (e) => {
  if (e && (e as NodeJS.ErrnoException).code === 'EADDRINUSE') {
    console.error(
      `[fatal] 端口 ${cfg.port} 已被占用，无法监听（${cfg.host}）。请先停止旧实例；` +
        `Windows 可用：Get-NetTCPConnection -LocalPort ${cfg.port} | ` +
        `ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`
    );
  } else {
    console.error('[fatal] HTTP 服务错误:', e);
  }
  process.exit(1);
});

server.listen(cfg.port, cfg.host, () => {
  const listenInfo = getListenerInfo();
  console.log(`[sysprobe] listening on http://${cfg.host}:${cfg.port}${BASE === '/' ? '/' : BASE}`);
  console.log(
    `[sysprobe] basePath=${BASE}  listener=${listenInfo.source}  mode=${isSetupMode() ? 'Setup' : 'Running'}  ` +
      `config=${getConfigFilePath()}`
  );
});

/* 后台采集：指标 / 打印机 / 终端子进程（失败自动退避重试）。
   Setup Mode 不启动；引导完成后由 setup API 调用 startBackgroundServices()（无需重启）。
   全部置于 listen 之后，与 HTTP 服务解耦：任一后台模块启动异常只影响自身功能。 */
if (!isSetupBlocked()) startBackgroundServices();

/* 进程级兜底：后台路径（采集定时器 / ttyd 子进程 / runner / 代理回调）的未捕获异常
   不得打翻整个服务——否则一次异步崩溃就会让所有接口一起失联（反代侧呈现为整片 5xx）。
   策略：打印堆栈并继续服务；短时间内反复崩溃（疑似状态已损坏）才退出，交由 systemd 重启。 */
const ASYNC_CRASH_WINDOW_MS = 60000; // 崩溃计数窗口
const ASYNC_CRASH_LIMIT = 10; // 窗口内达到该次数即退出
let asyncCrashCount = 0;
let asyncCrashWindowStart = Date.now();
function onAsyncCrash(origin: string, err: unknown): void {
  const now = Date.now();
  if (now - asyncCrashWindowStart > ASYNC_CRASH_WINDOW_MS) {
    asyncCrashWindowStart = now;
    asyncCrashCount = 0;
  }
  asyncCrashCount += 1;
  console.error(`[fatal] 未捕获异常（${origin}），服务保持运行：`, errField(err, 'stack'));
  if (asyncCrashCount >= ASYNC_CRASH_LIMIT) {
    console.error(`[fatal] ${ASYNC_CRASH_WINDOW_MS / 1000}s 内连续崩溃 ${asyncCrashCount} 次，退出并交由 systemd 重启`);
    process.exit(1);
  }
}
process.on('uncaughtException', (e) => onAsyncCrash('uncaughtException', e));
process.on('unhandledRejection', (e) => onAsyncCrash('unhandledRejection', e));

/** 退出前清理 ttyd / 归档子进程（systemd stop / Ctrl-C） */
let shuttingDown = false;
function shutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    stopNotificationServices();
  } catch { /* 后台通知未启动时忽略 */ }
  stopTerminal();
  stopCameraSync();
  if (stopArchiveJob()) { /* 归档任务已终止 */ }
  stopForegroundShortcutsSync();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('exit', () => {
  terminalCleanupSync();
  // 摄像头：同步杀 ffmpeg 子进程并清理未收尾的录像临时文件
  try { stopCameraSync(); } catch { /* 已退出忽略 */ }
  // 归档：同步杀子进程 + 清理 .wdpart-* 半成品（异步来不及）
  try { archiveCleanupSync(); } catch { /* 已退出忽略 */ }
  // 快捷指令：同步杀前台子进程；后台任务按设计继续运行
  try { stopForegroundShortcutsSync(); } catch { /* 已退出忽略 */ }
});
