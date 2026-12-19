/**
 * CUPS 会话凭据（仅进程内存）：连接次窗输入的 CUPS Basic 密码只保存在这里。
 * 不写 .env、不落盘、不进日志；登出或服务重启后失效。
 * 地址与用户名仍来自 cfg.printer.cupsUrl / cfg.printer.cupsUser。
 */
'use strict';

let cupsPassword = '';

/** 设置密码（非空覆盖；供 /api/printer/password 调用） */
function setCupsPassword(password: string): void {
  cupsPassword = String(password ?? '');
}

/** 清空密码（断开连接 / 登出 / 重启） */
function clearCupsPassword(): void {
  cupsPassword = '';
}

/** 是否已设置非空密码 */
function hasCupsPassword(): boolean {
  return cupsPassword.length > 0;
}

/** 读取当前密码（仅供出站 IPP 请求拼 Basic 头，不得写入响应或日志） */
function getCupsPassword(): string {
  return cupsPassword;
}

export { setCupsPassword, clearCupsPassword, hasCupsPassword, getCupsPassword };
