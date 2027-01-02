import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  ClassicyAppManagerProvider,
  ClassicyDesktop,
  ClassicyIcons,
  dispatch,
  registerClassicySystemArt,
  useAppManager,
} from '@classicy/classicy';
import type { ClassicyStore } from '@classicy/classicy';
import type { ClassicyMenuItem } from '@classicy/classicy';
import computerIcon from '../assets/icons/computer.svg?no-inline';
import signOutIcon from '../assets/icons/sign-out.svg?no-inline';
import { logout } from '../api';
import { HostFsLazyLoader } from '../common/bridges/hostFsAdapter';
import { openAboutSystem, AboutSystemWindow } from './AboutSystem';
import { MonitorApp } from '../apps/monitor';
import { FinderApp } from '../apps/finder';
import { EditorApp } from '../apps/editor';
import { PrinterApp } from '../apps/printer';
import { ChatApp } from '../apps/chat';
import { ConverterApp } from '../apps/converter';
import { CameraApp } from '../apps/camera';
import { LedgerApp } from '../apps/ledger';
import { TerminalApp } from '../apps/terminal';
import { ShortcutsApp } from '../apps/shortcuts';
import { ScheduleApp } from '../apps/schedule';
import { CertificatesApp } from '../apps/certs';
import { IconsApp } from '../apps/icons';
import { StickiesApp } from '../apps/stickies';
import { StickiesDesktopIcon } from '../apps/stickies/components/StickiesDesktopIcon';
import { APP_ID as STICKIES_APP_ID } from '../apps/stickies/lib';
import { NotificationsApp } from '../apps/notifications';
import { NotificationHost } from './NotificationHost';

const APPLE_MENU_LOGOUT_ID = 'sp-menu-logout';
const APPLE_MENU_ABOUT_ID = 'sp-menu-about';

// 通用布局 / 像素画示例应用仅在 pnpm dev（Vite 开发服务器）挂载；
// 条件动态 import 让生产构建在替换 import.meta.env.DEV=false 后整段消除，不产出该 chunk。
const DevLayoutApp = import.meta.env.DEV
  ? lazy(() => import('../apps/layout').then((mod) => ({ default: mod.LayoutApp })))
  : null;
const DevPixArtApp = import.meta.env.DEV
  ? lazy(() => import('../apps/pixart').then((mod) => ({ default: mod.PixArtApp })))
  : null;

// 菜单栏左上角的图标由 Platinum 的 system art `appleMenu` 绘制。
// 用同包 id 重新注册即可覆盖，换成电脑（computer）图标；
// 模块顶层注册，保证桌面首帧就显示目标图标，不会先闪一下 Apple 图标。
registerClassicySystemArt('platinum', { appleMenu: computerIcon });

/**
 * classicy 内置文件管理器（Finder.app）已重新接入宿主机文件系统：
 * 桌面图标「Macintosh HD」（DOM 上是 `#Finder.app.shortcut`）由内置 Finder 自行创建，
 * HostFsLazyLoader 在登录后的桌面挂载时注册 FS 适配器并把 FS_ROOTS 同步为真实目录树，
 * 与自研 Files（srv-finder.app）并存、各有分工，图标保留不再清理。
 */

// Zustand v5 将 setState 等 API 挂在 create 返回的 hook 函数对象上，
// 而 useAppManager() 调用得到的是状态本身；这里显式收敛成所需的写入接口。
type AppleMenuStoreApi = {
  setState: (updater: (state: ClassicyStore) => ClassicyStore | Partial<ClassicyStore>) => void;
};

/**
 * 进入桌面前调用：classicy 会把上次打开的应用持久化进 localStorage，
 * 这里在任何应用组件挂载、effect 发请求或弹出配置窗口之前，先同步关闭全部已恢复的应用，
 * 保证进入桌面不自动启动任何应用（只有用户主动打开应用时才检查配置并弹引导）。
 * 例外：Finder.app 为系统桌面本身；Stickies（stickies.app）由 StickiesApp 自行决定只恢复
 * pinned 便签小窗而不打开管理主窗口。
 */
export function resetRestoredDesktopApps(): void {
  const apps = useAppManager.getState().System.Manager.Applications.apps as unknown as Record<
    string,
    { id?: string; open?: boolean; extension?: boolean }
  >;
  for (const app of Object.values(apps)) {
    if (app.open && !app.extension && app.id && app.id !== 'Finder.app' && app.id !== STICKIES_APP_ID) {
      dispatch({ type: 'ClassicyAppClose', app: { id: app.id } });
    }
  }
}

// 在左上角苹果 LOGO 下拉菜单（系统菜单）中追加「退出登录」。
// 必须由组件重建：systemMenu 会被 classicy 持久化到 localStorage，
// 函数无法序列化；刷新后残留的空壳项点击没有任何处理函数（表现为「点 Sign Out 没反应」）。
// Desktop 与 Mobile 两个壳共用（Mobile.tsx 同样挂载，保证手机端也有 Sign Out）。
export function SystemMenuExtras({ onLogout }: { onLogout: () => void }) {
  const setAppleMenuState = useAppManager as unknown as AppleMenuStoreApi;
  // Classicy 的 ClassicyDesktopAppMenuAdd 用 push 追加应用项，晚于本组件注册的应用
  // 会把 Sign Out 挤离末位；订阅菜单本身，变化后重新把 Sign Out 收口到最后。
  const systemMenu = useAppManager((s) => s.System.Manager.Desktop.systemMenu);

  const handleLogout = useCallback(async () => {
    try {
      await logout();
    } catch {
      // 登出接口失败也照常收尾（如 token 已过期 / 后端不可达）：本地会话必须清干净
    }
    // onLogout = endSession：清本地会话存储 + 整页重载回登录页
    onLogout();
  }, [onLogout]);

  useEffect(() => {
    setAppleMenuState.setState((s) => {
      const menu = s.System.Manager.Desktop.systemMenu;
      // ⚠️ 这里**不能**写成「已存在同 id 项就跳过」：classicy 会把 systemMenu 持久化进
      // localStorage（classicyDesktopState），而函数无法被 JSON 序列化——刷新后残留项只剩
      // { id, title }，点击没有任何处理函数（表现为「点 Sign Out 没反应」）。
      // 因此每次挂载都先剔除旧项（连同尾部的分隔线），再用带 onClickFunc 的新项重建；
      // 菜单被应用追加项改动后会再次收口。
      const cleaned = menu.filter((i) => i.id !== APPLE_MENU_LOGOUT_ID && i.id !== APPLE_MENU_ABOUT_ID);
      while (cleaned.length > 0 && cleaned[cleaned.length - 1].id === 'spacer') cleaned.pop();
      // About This System 紧跟 classicy 内置的 About This Computer 之后（无内置项时置于首位）；
      // Sign Out 收口在末尾
      const aboutIdx = cleaned.findIndex((i) => i.id === 'about');
      const aboutItem: ClassicyMenuItem = {
        id: APPLE_MENU_ABOUT_ID,
        title: 'About This System',
        onClickFunc: openAboutSystem,
      };
      const insertAt = aboutIdx >= 0 ? aboutIdx + 1 : 0;
      const next = [
        ...cleaned.slice(0, insertAt),
        aboutItem,
        ...cleaned.slice(insertAt),
        { id: 'spacer' },
        {
          id: APPLE_MENU_LOGOUT_ID,
          title: 'Sign Out',
          icon: signOutIcon,
          keyboardShortcut: '⇧⌘Q',
          onClickFunc: handleLogout,
        },
      ];
      // 幂等判定：逐位置比较 id / 展示字段 / 处理函数。判定必须与 next 的实际构建方式一致
      // （此前检查 menu[0] 是否为 About 项，但该项实际插在内置 about 之后——恒判「已变化」，
      // effect 里无限 setState 触发 React #185 Maximum update depth，整桌崩溃）。
      const unchanged =
        menu.length === next.length &&
        menu.every((item, i) => {
          const n = next[i];
          return (
            item.id === n.id &&
            item.title === n.title &&
            item.icon === n.icon &&
            item.keyboardShortcut === n.keyboardShortcut &&
            item.onClickFunc === n.onClickFunc
          );
        });
      if (unchanged) return s;
      return {
        System: {
          ...s.System,
          Manager: {
            ...s.System.Manager,
            Desktop: {
              ...s.System.Manager.Desktop,
              systemMenu: next,
            },
          },
        },
      };
    });
  }, [setAppleMenuState, handleLogout, systemMenu]);

  return null;
}

// 桌面：系统监控 / Finder（文件管理器）/ 文本编辑器 / 打印机 / 聊天 / HEIC 转换器 / 相机 / 财务账本 / 终端 / 快捷指令 / 图标库
// （Layout 与 PixArt 为 dev-only 应用，仅 pnpm dev 挂载，见上方 DevLayoutApp / DevPixArtApp）
export function Desktop({ onLogout }: { onLogout: () => void }) {
  // 壳互切（Mobile→Desktop）不经 App.tsx 的 enterDesktop：挂载时同步兜底关掉
  // classicy 持久化恢复的「打开」应用，保持「进入桌面不自动启动任何应用」（幂等）
  useState(resetRestoredDesktopApps);
  return (
    <ClassicyAppManagerProvider
      // disableSimpleText
      // disablePDFViewer
      // disableMoviePlayer
      // disablePictureViewer
      // disableHyperCard
      // disableWebViewer
      // defaultMuted
    >
      <ClassicyDesktop startupScreen={false} startupLogo={ClassicyIcons.system.macosSvg}>
        <HostFsLazyLoader />
        <AboutSystemWindow />
        <MonitorApp onLogout={onLogout} />
        <FinderApp onLogout={onLogout} />
        <EditorApp onLogout={onLogout} />
        <PrinterApp onLogout={onLogout} />
        <ChatApp onLogout={onLogout} />
        <ConverterApp onLogout={onLogout} />
        <CameraApp onLogout={onLogout} />
        <LedgerApp onLogout={onLogout} />
        <TerminalApp />
        <ShortcutsApp onLogout={onLogout} />
        <ScheduleApp onLogout={onLogout} />
        <CertificatesApp onLogout={onLogout} />
        <IconsApp />
        <StickiesApp onLogout={onLogout} />
        <StickiesDesktopIcon />
        <NotificationHost />
        <NotificationsApp onLogout={onLogout} />
        {DevLayoutApp && (
          <Suspense fallback={null}>
            <DevLayoutApp />
          </Suspense>
        )}
        {DevPixArtApp && (
          <Suspense fallback={null}>
            <DevPixArtApp />
          </Suspense>
        )}
      </ClassicyDesktop>
      <SystemMenuExtras onLogout={onLogout} />
    </ClassicyAppManagerProvider>
  );
}
