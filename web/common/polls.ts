import { fetchPrinter, fetchPrinterHistory } from '../api';
import { createSharedPoll } from './sharedPoll';

/**
 * 轮询数据源的应用级共享 store（模块单例）：
 *  - printerPoll：CUPS 打印机 / 队列 / 历史（PrinterApp）
 * 各 App 用 useAppOpen 门控订阅：未启动时不发请求，启动即首拉并续轮，Quit 后停转。
 */
export const printerPoll = createSharedPoll(fetchPrinter, { intervalMs: 5000 });

/** 打印历史：变化慢，60s 一轮（服务端也是 60s 采集，避免无意义的重复拉取） */
export const printerHistoryPoll = createSharedPoll(fetchPrinterHistory, { intervalMs: 60000 });
