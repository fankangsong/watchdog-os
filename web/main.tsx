import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@classicy/classicy/dist/classicy.css';
import '@classicy/appearance-platinum/classicy-platinum.css';
import '@classicy/appearance-platinum/classicy-platinum.fonts.css';
import '@classicy/appearance-platinum';
import './styles.css';
// 断点层：必须在任何渲染之前把布局档位写进 <html data-wd-layout>，
// 否则窄屏首帧会先按桌面布局画一次再切换（肉眼可见的闪动）
// 宿主文件系统适配器（内置 Finder / Macintosh HD 使用）：模块加载时不再自动注册，
// 由登录后桌面挂载的 HostFsLazyLoader 注册并同步，避免预登录阶段请求 /api/fs/* 触发 401
import './common/bridges/hostFsAdapter';
import { initViewport } from './utils/responsive';
import { ensureDeviceCookie } from './utils/device';
import { App } from './framework/App';
import { registerPwa } from './utils/pwa';

const root = document.getElementById('root');
if (!root) throw new Error('Root element not found');

initViewport();
// 同步写入设备 ID Cookie：必须在首屏渲染（触发 probeAuth）之前，
// 否则持有 remember token 的用户会被误判为未登录，7 天免登失效。
ensureDeviceCookie();

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>
);

// 注册 Service Worker（仅生产构建生效）：离线资源缓存 + PWA 安装/独立窗口能力
registerPwa();
