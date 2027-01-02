import { useCallback, useEffect, useState } from 'react';
import {
  ClassicyAppManagerProvider,
  ClassicyDesktop,
  dispatch,
  useAppManager,
} from '@classicy/classicy';
import { HostFsLazyLoader } from '../common/bridges/hostFsAdapter';
import { resetRestoredDesktopApps, SystemMenuExtras } from './Desktop';
import { AboutSystemWindow } from './AboutSystem';
import { hideBootSplash } from '../framework/bootSplash';
import { TerminalApp } from '../apps/terminal';
import { FinderApp } from '../apps/finder';
import { EditorApp } from '../apps/editor';
import { ShortcutsApp } from '../apps/shortcuts';
import { ChatApp } from '../apps/chat';
import { APP_ID as TERMINAL_ID, APP_NAME as TERMINAL_NAME, ICON as TERMINAL_ICON } from '../apps/terminal/lib';
import { APP_ID as FINDER_ID, APP_NAME as FINDER_NAME, ICON as FINDER_ICON } from '../apps/finder/lib';
import { EDITOR_APP_ID, EDITOR_APP_NAME, EDITOR_ICON } from '../common/bridges/editorBridge';
import { APP_ID as SHORTCUTS_ID, APP_NAME as SHORTCUTS_NAME, ICON as SHORTCUTS_ICON } from '../apps/shortcuts/lib';
import { APP_ID as CHAT_ID, APP_NAME as CHAT_NAME, ICON as CHAT_ICON } from '../apps/chat/lib';
import { NotificationsApp } from '../apps/notifications';
import { APP_ID as NOTIFICATIONS_ID, APP_NAME as NOTIFICATIONS_NAME, ICON as NOTIFICATIONS_ICON } from '../apps/notifications/lib';
import { NotificationHost } from './NotificationHost';
import './mobile.css';

/**
 * 移动壳（App.tsx 在 layout === 'mobile' 时挂载，见 web/utils/responsive.ts 断点层）：
 * 与 Desktop.tsx 同构的 Classicy 桌面，但只挂载已适配移动端的应用（Terminal / Files / Shortcuts / Chat）。
 * 未适配的应用不在此挂载——手机上启动面板只出现它们；桌面端（Desktop.tsx）不受影响。
 */

/** 启动面板条目：已适配移动端的应用清单（新增适配后在此登记） */
const MOBILE_APPS = [
  { id: TERMINAL_ID, name: TERMINAL_NAME, icon: TERMINAL_ICON },
  { id: FINDER_ID, name: FINDER_NAME, icon: FINDER_ICON },
  { id: EDITOR_APP_ID, name: EDITOR_APP_NAME, icon: EDITOR_ICON },
  { id: SHORTCUTS_ID, name: SHORTCUTS_NAME, icon: SHORTCUTS_ICON },
  { id: CHAT_ID, name: CHAT_NAME, icon: CHAT_ICON },
  { id: NOTIFICATIONS_ID, name: NOTIFICATIONS_NAME, icon: NOTIFICATIONS_ICON },
] as const;

const MOBILE_APP_IDS = new Set<string>(MOBILE_APPS.map((a) => a.id));

/**
 * Mobile 壳挂载时的一次性清理（经 useState 初始化器在渲染期同步执行，先于壳内任何 effect）：
 * 1) resetRestoredDesktopApps —— 关掉 classicy 持久化恢复的「打开」应用，保持
 *    「进入桌面不自动启动任何应用」（Desktop↔Mobile 互切不经 App.tsx 的 enterDesktop，须在此兜底）；
 * 2) 移除非本壳应用的桌面图标记录 —— classicy 把 Desktop.icons 随 store 持久化到 localStorage，
 *    Desktop 壳（全量 13 应用）留下的图标记录会在 Mobile 桌面上全部画出（实测复现）。
 *    内置 Finder / 磁盘 / Trash 图标保留；本壳各应用的记录由 ClassicyApp 挂载时幂等重建。
 */
function cleanupMobileShell(): void {
  resetRestoredDesktopApps();
  const icons = useAppManager.getState().System.Manager.Desktop.icons ?? [];
  for (const icon of icons) {
    const appId = icon?.appId;
    if (!appId || MOBILE_APP_IDS.has(appId) || appId === 'Finder.app' || icon.kind === 'trash' || icon.kind === 'drive') {
      continue;
    }
    dispatch({ type: 'ClassicyDesktopIconRemove', app: { id: appId } });
  }
}

/**
 * 移动启动面板：标题行 + 图标网格（3 列纯图标格子，标题与启动区以 1px 分割线区分）。
 * 触屏对桌面图标的 dblclick 支持不可靠，这里走与 monitor 底部图标相同的
 * ClassicyAppOpen 编程启动路径（打开 app 并连带打开其已挂载窗口）。
 * 保持「进入桌面不自动启动任何应用」约束：面板只提供入口，不做任何自动 open。
 */
function MobileLauncher() {
  const open = useCallback((id: string, name: string, icon: string) => {
    dispatch({ type: 'ClassicyAppOpen', app: { id, name, icon } });
  }, []);
  return (
    <nav
      className="pt-m-launcher"
      aria-label="Mobile apps"
      // 面板不是桌面空地：拦下 pointer 事件，避免触发桌面的框选/取消选中语义
      onPointerDown={(e) => e.stopPropagation()}
      onPointerMove={(e) => e.stopPropagation()}
    >
      <div className="pt-m-launcher-title">WatchDog OS</div>
      <div className="pt-m-launcher-grid">
        {MOBILE_APPS.map((a) => (
          <button
            key={a.id}
            type="button"
            className="pt-m-launcher-item"
            aria-label={a.name}
            title={a.name}
            onClick={() => open(a.id, a.name, a.icon)}
          >
            <img src={a.icon} alt="" width={32} height={32} />
          </button>
        ))}
      </div>
    </nav>
  );
}

export function Mobile({ onLogout }: { onLogout: () => void }) {
  // 每次挂载同步执行一次的壳清理（渲染期、先于壳内任何 effect，见 cleanupMobileShell 注释）
  useState(cleanupMobileShell);
  // 壳已实际挂载（lazy chunk 就绪）才收 index.html 的启动闪屏，覆盖移动端直进桌面的路径
  // （App.tsx 在 stage==='desktop' && layout==='mobile' 时不收，交给这里）
  useEffect(hideBootSplash, []);
  return (
    <ClassicyAppManagerProvider>
      <ClassicyDesktop startupScreen={false}>
        <HostFsLazyLoader />
        <AboutSystemWindow />
        <MobileLauncher />
        <TerminalApp />
        <FinderApp onLogout={onLogout} />
        <EditorApp onLogout={onLogout} />
        <ShortcutsApp onLogout={onLogout} />
        <ChatApp onLogout={onLogout} />
        <NotificationHost />
        <NotificationsApp onLogout={onLogout} />
      </ClassicyDesktop>
      <SystemMenuExtras onLogout={onLogout} />
    </ClassicyAppManagerProvider>
  );
}
