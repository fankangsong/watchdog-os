#!/usr/bin/env node
/**
 * 系统探针监控服务（零依赖 Node.js）—— 瘦入口
 *
 * 功能（实现按模块拆分在同级目录下，本文件只负责组装与生命周期）：
 *  - config.js        配置加载（.env，唯一配置来源）
 *  - lib/http.js      HTTP 基础工具
 *  - lib/auth.js      JWT 鉴权
 *  - api/metrics.js   指标采集（MonitorApp / DockerApp）
 *  - api/printer.js   打印机采集
 *  - api/terminal.js  终端 ttyd 代理（TerminalApp）
 *  - api/runner.js    脚本任务（RunnerApp）
 *  - api/blog.js      博客构建触发（BlogApp）
 *  - api/chat.js      Hermes 聊天代理（ImcolinApp）
 *  - api/fs.js        文件管理（FinderApp / EditorApp）
 *  - api/drafts.js    编辑器草稿缓存（EditorApp）
 *  - static.js        静态资源服务
 *  - router.js        API 路由分发与 WS 升级处理
 *
 * 启动：pnpm dev（tsx 直跑本 TS 源码）；生产先 pnpm build 再 pnpm start（跑 dist/server/index.js）
 * 配置：项目根目录的 .env（唯一来源，同名环境变量优先）
 */
'use strict';

import * as http from 'http';
import { cfg, BASE } from './config';
import { send } from './lib/http';
import { state, startCollectTimers } from './api/metrics';
import { startPrinterTimer, startPrinterHistoryTimer } from './api/printer';
import { startTerminal, stopTerminal, cleanupSync as terminalCleanupSync } from './api/terminal';
import { stopRunnerJob } from './api/runner';
import blog = require('./api/blog');
import { startAudit, flushPending } from './api/audit';
import { startDrafts } from './api/drafts';
import { stopArchiveJob, cleanupSync as archiveCleanupSync } from './api/archive';
import { startMounts } from './api/mounts';
import { route, handleUpgrade } from './router';
import { startTimeSync } from './api/time';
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
  console.log(`[sysprobe] listening on http://${cfg.host}:${cfg.port}${BASE === '/' ? '/' : BASE}`);
  console.log(`[sysprobe] basePath=${BASE}  鉴权已启用（密码来自 .env）`);
});

/* 后台采集：指标 / 打印机 / 终端 ttyd 子进程（失败自动退避重试）。
   全部置于 listen 之后，与 HTTP 服务解耦：任一后台模块启动异常只影响自身功能，
   不得阻止监听或波及其他接口（终端不可用时 /api/terminal/* 返回 503，其余接口照常）。 */
startCollectTimers();
startPrinterTimer(state);
startPrinterHistoryTimer();
// NTP 校时：仅影响 Clock 应用的时间源，失败只 warn，不影响其他接口
startTimeSync();
// 登录审计：建目录 + 清理过期日文件；失败只 warn（日志不可写时登录照常，只是没有审计记录）
try {
  startAudit();
} catch (e) {
  console.warn('[warn] 登录审计日志初始化失败（不影响其他接口）:', errField(e, 'message'));
}
// 编辑器草稿：建目录 + 清理残留临时文件 / 过期 / 超条数；失败只 warn（编辑器保存照常）
startDrafts().catch((e: unknown) => {
  console.warn('[warn] 草稿目录初始化失败（不影响编辑器保存）:', errField(e, 'message'));
});
// ttyd 再延后一个 tick 并包 try/catch：即使 spawn 同步抛错也只记 warn，不影响已开始的监听
setImmediate(() => {
  try {
    startTerminal();
  } catch (e) {
    console.warn('[warn] ttyd 启动异常，终端暂不可用（不影响其他接口）:', errField(e, 'message'));
  }
  // 网络挂载恢复：仅恢复标记 autoMount 的连接；能力探测/挂载全部内部 try/catch，
  // 无 sudoers / 无 cifs-utils 时只 warn，服务照常启动（Windows 开发机同样安全跳过）
  void startMounts();
});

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

/** 退出前清理 ttyd / runner / 归档子进程（systemd stop / Ctrl-C） */
let shuttingDown = false;
function shutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  stopTerminal();
  if (stopRunnerJob()) { /* 任务已 SIGTERM */ }
  if (blog.stopJob()) { /* 构建已 SIGTERM */ }
  if (stopArchiveJob()) { /* 归档任务已终止 */ }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('exit', () => {
  terminalCleanupSync();
  try { stopRunnerJob(); } catch { /* 已退出忽略 */ }
  try { blog.stopJob(); } catch { /* 已退出忽略 */ }
  // 归档：同步杀子进程 + 清理 .wdpart-* 半成品（异步来不及）
  try { archiveCleanupSync(); } catch { /* 已退出忽略 */ }
  // 审计日志：把 401 去重窗口里未落盘的计数同步写出（异步队列此时已来不及）
  try { flushPending(true); } catch { /* 落盘失败不影响退出 */ }
});
