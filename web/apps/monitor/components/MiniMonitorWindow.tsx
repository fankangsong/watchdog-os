import { ClassicyWindow } from '@classicy/classicy';
import { APP_ID, APP_NAME, ICON, MINI_WIN_ID, pct } from '../lib';
import type { MiniMonitorViewData } from '../useMiniMonitorData';
import { HistoryCanvas, PixelMeter } from './Canvases';

interface MiniMonitorWindowProps {
  /** 纯展示数据；阶段 A 来自 mock，阶段 B 由 useMiniMonitorData 换成真实 metrics */
  data: MiniMonitorViewData;
  onClose: () => void;
  /** 聚焦已存在的全页 System Monitor 窗口 */
  onOpenFull: () => void;
}

/**
 * Mini Monitor 次窗口：1:1 移植 demo/platinum-ui/desktop.html 的 #win-monitor 内容区
 * （标题行 + Processor / Memory / Disk 三行电平表 + 14px CPU 历史图 + 按钮行 + 状态栏）。
 * 外壳由 ClassicyWindow(utility) 负责；本组件不含任何数据请求或会话逻辑。
 */
export function MiniMonitorWindow({ data, onClose, onOpenFull }: MiniMonitorWindowProps) {
  const figures = [
    { key: 'cpu', label: 'Processor', value: data.cpuPct as number | null },
    { key: 'mem', label: 'Memory', value: data.memPct as number | null },
    { key: 'disk', label: 'Disk', value: data.diskPct },
  ];

  return (
    <ClassicyWindow
      id={MINI_WIN_ID}
      appId={APP_ID}
      title={APP_NAME}
      icon={ICON}
      windowType="utility"
      scrollable={false}
      resizable={false}
      zoomable={false}
      collapsable={false}
      closable
      initialSize={[390, 260]}
      initialPosition={[560, 286]}
      minimumSize={[340, 220]}
      onCloseFunc={onClose}
    >
      <div className="wd-mon-ui wd-mon-mini">
        <div className="wd-mon-mini-body">
          <div className="wd-mon-mini-h">
            <b>watchdog-os</b>
            <span>
              {data.coreCount} {data.coreCount === 1 ? 'core' : 'cores'} · updated now
            </span>
          </div>

          {figures.map((fig) => (
            <div className="wd-mon-mini-fig" key={fig.key}>
              <span className="wd-mon-mini-k">{fig.label}</span>
              <div className="wd-mon-lcd wd-mon-mini-meter">
                {fig.value != null ? (
                  <PixelMeter value={fig.value / 100} kind="meter" label={`${fig.label} ${pct(fig.value)}`} />
                ) : null}
              </div>
              <span className="wd-mon-mini-v">{fig.value != null ? pct(fig.value) : '—'}</span>
            </div>
          ))}

          <div className="wd-mon-lcd wd-mon-mini-hist">
            <HistoryCanvas
              points={data.history}
              range="live"
              height={14}
              label="CPU load over the last 60 seconds"
            />
          </div>
          <div className="wd-mon-mini-axis">
            <span>60 s ago</span>
            <span>now</span>
          </div>
        </div>

        <div className="wd-mon-mini-btnrow">
          <button type="button" className="wd-mon-btn default" onClick={onOpenFull}>
            Open Full Monitor…
          </button>
        </div>

        <div className="wd-mon-statusbar">
          <span>{data.platformText}</span>
          <span className="wd-mon-sp" />
          <span>{data.statusRight}</span>
        </div>
      </div>
    </ClassicyWindow>
  );
}
