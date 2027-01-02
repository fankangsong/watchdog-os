/**
 * 后台服务启动编排：指标 / 打印机 / 终端 / 草稿 / 快捷指令。
 * Setup Mode 下不启动；首次引导完成后由 setup API 调用启动（无需重启）。
 */
'use strict';

import { state, startCollectTimers } from './api/metrics';
import { startPrinterTimer, startPrinterHistoryTimer } from './api/printer';
import { startCertsTimer } from './api/certs';
import { startTerminal } from './api/terminal';
import { startDrafts } from './api/drafts';
import { recoverRuns } from './lib/shortcutsRunner';
import { startNotificationServices } from './lib/notificationServices';
import { migrateScheduleTaskHooks } from './api/schedule';

function errField(x: unknown, field: 'message' | 'stack'): unknown {
  const o = x as { message?: unknown; stack?: unknown } | null | undefined;
  return (o && o[field]) || x;
}

let started = false;

export function startBackgroundServices(): void {
  if (started) return;
  started = true;
  /* 后台采集：指标 / 打印机 / 终端子进程（失败自动退避重试）。
     任一后台模块启动异常只影响自身功能，不得阻止监听或波及其他接口。 */
  startCollectTimers();
  startPrinterTimer(state);
  startPrinterHistoryTimer();
  // 桌面通知与提醒：服务端 7×24 提醒调度 + 监控/证书规则引擎（失败只影响自身，不拖垮监听）
  try {
    startNotificationServices();
  } catch (e) {
    console.warn('[warn] 通知与提醒后台服务启动异常:', errField(e, 'message'));
  }
  // 旧版 Schedule 托管任务没有执行 hook：启动时迁移一次（仅 Linux 且存在托管任务时写 crontab；失败只 warn）
  migrateScheduleTaskHooks().catch((e: unknown) => {
    console.warn('[warn] Schedule 任务执行 hook 迁移失败:', errField(e, 'message'));
  });
  // SSL 证书采集：本机证书解析 + TLS 探活 + 日志解析（失败只影响自身接口）
  try {
    startCertsTimer();
  } catch (e) {
    console.warn('[warn] 证书监控启动异常，Certificates 暂不可用:', errField(e, 'message'));
  }
  // 编辑器草稿：建目录 + 清理残留临时文件 / 过期 / 超条数；失败只 warn（编辑器保存照常）
  startDrafts().catch((e: unknown) => {
    console.warn('[warn] 草稿目录初始化失败（不影响编辑器保存）:', errField(e, 'message'));
  });
  // 终端再延后一个 tick 并包 try/catch：即使 spawn 同步抛错也只记 warn
  setImmediate(() => {
    try {
      startTerminal();
    } catch (e) {
      console.warn('[warn] ttyd 启动异常，终端暂不可用（不影响其他接口）:', errField(e, 'message'));
    }
    // 快捷指令恢复：前台遗留任务清理，后台任务继续跑；失败只 warn
    recoverRuns().catch((e: unknown) => {
      console.warn('[warn] 快捷指令运行恢复失败（不影响其他接口）:', errField(e, 'message'));
    });
  });
}
