import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@classicy/classicy/dist/classicy.css';
import '@classicy/appearance-platinum/classicy-platinum.css';
import '@classicy/appearance-platinum/classicy-platinum.fonts.css';
import '@classicy/appearance-platinum';
// 指南页自有样式只做布局与对齐，视觉全部来自上面的 Classicy 主题。
import './styles.css';
import { initViewport } from '../utils/responsive';
import { GuideApp, type GuidePage } from './GuideApp';

const root = document.getElementById('root');
if (!root) throw new Error('Root element not found');

// 与生产入口一致：首帧前写好断点，避免窄屏闪动。
initViewport();

// 每个示例独立页面：由路径末段决定渲染哪一个（索引页默认）。
const tail = location.pathname.replace(/\/+$/, '').split('/').pop();
const page: GuidePage =
  tail === 'controls' || tail === 'window' || tail === 'editor' ? tail : 'index';

// 指南页不访问后端、不碰会话：不调用 ensureDeviceCookie / probeAuth / registerPwa。
createRoot(root).render(
  <StrictMode>
    <GuideApp page={page} />
  </StrictMode>
);
