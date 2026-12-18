// 产品主应用改用自绘像素图标（登录页品牌图标复用同一个，见 LoginApp.tsx）；?no-inline 必需。
import watchdogIcon from '../../assets/icons/watchdog.svg?no-inline';

export const APP_ID = 'srv-monitor.app';
export const APP_NAME = 'WatchDog OS';
export const ICON = watchdogIcon;

/** 采样间隔下拉（秒） */
export const INTERVALS = [1, 2, 5, 10, 30];
