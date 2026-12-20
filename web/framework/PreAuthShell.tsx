import type { ReactNode } from 'react';
import {
  ClassicyAppManagerProvider,
  ClassicyDesktop,
  resetStartupScreenSession,
} from '@classicy/classicy';

/**
 * 登录前的主题宿主：借助 ClassicyDesktop 的 preBootScreen 模式注入外观包主题变量
 * （颜色 / 字体 / 尺寸等 CSS 变量由 ClassicyDesktop 以内联样式写在根节点上），
 * 让启动页与登录页的 Classicy 控件呈现原生 Platinum 视觉。
 *
 * preBootScreen 存在时 ClassicyDesktop 只渲染该屏，不挂载菜单栏 / Finder / 任何应用，
 * 因此不会产生鉴权前的接口请求；也不传 children，桌面 shell 完全不参与。
 * startupScreen={false} 避免登录后桌面再播一次启动动画（该会话标志已由启动页消费）。
 */
export function PreAuthShell({ children }: { children: ReactNode }) {
  // preBootScreen 与 ClassicyStartupScreen 共用「每会话一次」的 sessionStorage 标志；
  // 每次挂载前清掉，保证刷新 / 退出后重新进入都能看到启动与登录界面。
  resetStartupScreenSession();

  return (
    <ClassicyAppManagerProvider
      disableSimpleText
      disablePDFViewer
      disableMoviePlayer
      disablePictureViewer
      disableHyperCard
      disableWebViewer
    >
      <ClassicyDesktop
        startupScreen={false}
        shutdownCommands={false}
        sessionLock={false}
        preBootScreen={() => children}
      />
    </ClassicyAppManagerProvider>
  );
}
