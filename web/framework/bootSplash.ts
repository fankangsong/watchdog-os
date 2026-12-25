// 启动闪屏收起：闪屏本体是 index.html 里的静态层 #pt-boot-splash（位于 #root 之外，
// React 永不接管），盖住 JS 下载解析与 App 探测（checking 渲染 null）期间的 body 白屏。
// 各壳（登录 / Setup / Desktop / Mobile）真正绘制时调用本函数淡出收起。
const SPLASH_ID = 'pt-boot-splash';
// 保底展示时长：本地探测几十毫秒就切壳，闪屏一晃而过等于没看到 LOGO，
// 这里保证从模块加载起至少展示 800ms 再淡出（慢网络下本来就够长，不受影响）
const MIN_DISPLAY_MS = 800;
const shownAt = performance.now();
let hidden = false;

/** 收起启动闪屏：淡出后从 DOM 移除（幂等；闪屏不存在时为空操作） */
export function hideBootSplash(): void {
  if (hidden) return;
  const el = document.getElementById(SPLASH_ID);
  hidden = true;
  if (!el) return;
  const hide = () => {
    el.classList.add('pt-boot-splash--hide');
    const remove = () => el.remove();
    el.addEventListener('transitionend', remove, { once: true });
    // reduced-motion 下无过渡、不触发 transitionend，超时兜底移除
    window.setTimeout(remove, 300);
  };
  window.setTimeout(hide, Math.max(0, MIN_DISPLAY_MS - (performance.now() - shownAt)));
}
