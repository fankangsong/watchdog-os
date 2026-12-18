// WatchDog OS 桌面/窗口图标：Platinum 规范自绘的 Mac 机器（品牌 LOGO 另见 watchdog-logo.svg，
// 用于登录页/PWA）；?no-inline 必需。
import watchdogIcon from '../../assets/icons/watchdog.svg?no-inline';

export const APP_ID = 'srv-monitor.app';
export const APP_NAME = 'WatchDog OS';
export const ICON = watchdogIcon;

/** 采样间隔下拉（秒） */
export const INTERVALS = [1, 2, 5, 10, 30];
