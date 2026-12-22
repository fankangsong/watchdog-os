import { fetchCerts, fetchMetrics, fetchPrinter, fetchPrinterHistory, fetchProcesses } from '../api';
import { createSharedPoll } from './sharedPoll';

/**
 * 轮询数据源的应用级共享 store（模块单例）：
 *  - monitorPoll：系统指标 + 进程列表（MonitorApp，一次轮询内顺序两个请求）
 *  - printerPoll：CUPS 打印机 / 队列 / 历史（PrinterApp）
 *  - certsPoll：SSL 证书快照（CertificatesApp）
 * 各 App 用 useAppOpen 门控订阅：未启动时不发请求，启动即首拉并续轮，Quit 后停转。
 */
export const monitorPoll = createSharedPoll(
  async () => ({
    metrics: await fetchMetrics(),
    processes: await fetchProcesses(),
  }),
  { intervalMs: 5000 }
);

export const printerPoll = createSharedPoll(fetchPrinter, { intervalMs: 5000 });

/** 打印历史：变化慢，60s 一轮（服务端也是 60s 采集，避免无意义的重复拉取） */
export const printerHistoryPoll = createSharedPoll(fetchPrinterHistory, { intervalMs: 60000 });

/** SSL 证书快照：服务端默认 60s 采集（含 TLS 探活），前端同频轮询即可 */
export const CERTS_POLL_INTERVAL_MS = 60000;
/** 续期检查运行期间临时加速的轮询间隔：running 状态与结束结果（退出码 / 输出）需秒级可见 */
export const CERTS_RENEWAL_POLL_MS = 2000;
export const certsPoll = createSharedPoll(fetchCerts, { intervalMs: CERTS_POLL_INTERVAL_MS });
