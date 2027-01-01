// About This System 窗口：展示项目版本号与构建 commit（构建期常量注入），
// 以及服务端运行时信息（/api/version：服务端 commit / Node 版本 / 进程运行时长）。
//
// 挂载在 ClassicyDesktop 内部（Desktop / Mobile 两壳各挂一份），窗口显隐为条件渲染；
// SystemMenuExtras 的「About This System」菜单项经 window 事件请求打开——
// 菜单在壳外注册（classicy 持久化 systemMenu 会使函数丢失，见 Desktop.tsx 注释），
// 事件桥比共享状态更简单且两壳通用。
import { useEffect, useState } from 'react';
import './AboutSystem.css';
import { ClassicyWindow } from '@classicy/classicy';
import { fetchVersion } from '../api';
import type { VersionInfo } from '../api';
import { APP_VERSION, GIT_COMMIT } from '../utils/version';

const OPEN_EVENT = 'wd-about-system-open';

/** 打开 About This System 窗口（供系统菜单项调用；壳内未挂载窗口时事件静默丢弃） */
export function openAboutSystem(): void {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

/** 进程运行时长 → 紧凑人类可读（<1h 只给分钟，<1d 给时:分，其余带天数） */
function fmtUptime(s: number): string {
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h ${m % 60}m`;
}

export function AboutSystemWindow() {
  const [open, setOpen] = useState(false);
  const [server, setServer] = useState<VersionInfo | null>(null);
  const [serverError, setServerError] = useState(false);

  // 打开时拉取服务端版本信息；失败不阻塞窗口（构建期版本仍然可见）
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setServer(null);
    setServerError(false);
    fetchVersion()
      .then((v) => {
        if (alive) setServer(v);
      })
      .catch(() => {
        if (alive) setServerError(true);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);

  if (!open) return null;

  const rows: Array<[string, string]> = [
    ['Version', APP_VERSION || 'Unknown'],
    ['Build', GIT_COMMIT || 'Unknown'],
  ];
  if (server) {
    if (server.version) rows.push(['Server Version', server.version]);
    if (server.commit) rows.push(['Server Commit', server.commit]);
    if (server.node) rows.push(['Node', server.node]);
    if (Number.isFinite(server.uptime)) rows.push(['Uptime', fmtUptime(server.uptime)]);
  }

  return (
    <ClassicyWindow
      id="pt-about-system-win"
      /* classicy 的窗口必须挂在已注册应用名下（ClassicyWindowOpen 对未知 app 直接忽略），
         借用两壳都常驻挂载的 Files；窗口聚焦期间菜单栏显示 Files 为前台应用，可接受 */
      appId="srv-finder.app"
      title="About This System"
      closable
      zoomable={false}
      collapsable={false}
      resizable={false}
      scrollable={false}
      initialSize={[360, 0]}
      initialPosition={['center', 'center']}
      onCloseFunc={() => setOpen(false)}
    >
      <div className="pt-about">
        <h1 className="pt-about-title">WatchDog OS</h1>
        <div className="pt-about-rows">
          {rows.map(([k, v]) => (
            <div className="pt-about-row" key={k}>
              <span className="pt-about-key">{k}</span>
              <span className="pt-about-value">{v}</span>
            </div>
          ))}
        </div>
        {serverError && (
          <p className="pt-about-note">Server Information Unavailable</p>
        )}
      </div>
    </ClassicyWindow>
  );
}
