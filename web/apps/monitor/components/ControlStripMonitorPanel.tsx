// ⚠️ 必须带 ?no-inline：classicy 把图标地址写进 CSS 的 --classicy-icon-mask / url()，
// Vite 内联 data URI 的引号会让 CSS 无引号 url() 非法、遮罩静默失效（见 docs/icon-pipeline.md §6.2）。
import openMonitorIcon from '../../../assets/icons/open-monitor16.svg?no-inline';
import { pct, requestOpenMiniMonitor } from '../lib';
import type { MiniMonitorViewData } from '../useMiniMonitorData';
import { ControlStripChart } from './Canvases';

interface ControlStripMonitorPanelProps {
  /** 纯展示数据；阶段 A 为 mock，阶段 B 换成真实 metrics 时本组件不变 */
  data: MiniMonitorViewData;
}

/**
 * Control Strip 模块点击后弹出的像素级监控面板。
 * 外壳（弹出位置、箭头、边框、关闭）由 Classicy Control Strip 负责；
 * 内容仿 demo 底部 activity 模块：32×14 白底热力图 + CPU 读数 + 次级读数；
 * 右上角是「打开 Mini Monitor」的像素图标按钮（无文字），点击打开/前置次窗口。
 */
export function ControlStripMonitorPanel({ data }: ControlStripMonitorPanelProps) {
  return (
    <div className="wd-mon-ui wd-cs-mon">
      <button
        type="button"
        className="wd-cs-mon-open"
        title="Open Mini Monitor"
        aria-label="Open Mini Monitor"
        onClick={requestOpenMiniMonitor}
      >
        <img src={openMonitorIcon} alt="" width={16} height={16} />
      </button>
      <div className="wd-cs-mon-head">
        <span className="wd-cs-mon-chart">
          <ControlStripChart points={data.history} />
        </span>
        <b>{pct(data.cpuPct)}</b>
      </div>
      <div className="wd-cs-mon-sub">
        Mem {pct(data.memPct)} · Disk {data.diskPct != null ? pct(data.diskPct) : '—'}
      </div>
    </div>
  );
}
