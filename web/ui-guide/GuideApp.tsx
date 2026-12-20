import { useEffect } from 'react';
import {
  ClassicyApp,
  ClassicyAppManagerProvider,
  ClassicyButton,
  ClassicyDesktop,
  ClassicyWindow,
  dispatch,
  useAppManager,
} from '@classicy/classicy';
import editorIcon from '../assets/icons/editor.svg?no-inline';
import watchdogLogo from '../assets/icons/watchdog-logo.svg?no-inline';
import { ControlsExample } from './ControlsExample';
import { TextEditorExample } from './TextEditorExample';
import { WindowExample } from './WindowExample';

export type GuidePage = 'index' | 'controls' | 'window' | 'editor';

const WINDOW_ID = 'guide';

/** 每个示例用独立 app id，避免彼此共享窗口几何与 closed 状态（localStorage 残留）。 */
const APP_IDS: Record<GuidePage, string> = {
  index: 'uidev-index.app',
  controls: 'uidev-controls.app',
  window: 'uidev-window.app',
  editor: 'uidev-editor.app',
};

const TITLES: Record<GuidePage, string> = {
  index: 'UI Guide — 示例索引',
  controls: 'UI Guide — Controls',
  window: 'UI Guide — Window',
  editor: 'UI Guide — Text Editor',
};

/** 相对跳转：索引页用 ./xxx/，示例页用 ../xxx/，天然兼容 basePath 前缀。 */
const goto = (href: string) => {
  location.href = href;
};

/** 索引页：列出全部示例，点击整页跳转到独立 URL。 */
function GuideIndex() {
  return (
    <div className="pt-guide">
      <div className="pt-guide-body">
        <section className="pt-guide-page pt-guide-index">
          <header className="pt-guide-head">
            <h1>UI Guide</h1>
            <p>Classicy 原生组件示例，供后续应用开发参照。每个示例是独立页面。</p>
          </header>
          <div className="pt-guide-row">
            <ClassicyButton id="guide-nav-controls" onClickFunc={() => goto('./controls/')}>
              Controls…
            </ClassicyButton>
            <ClassicyButton id="guide-nav-window" onClickFunc={() => goto('./window/')}>
              Window…
            </ClassicyButton>
            <ClassicyButton id="guide-nav-editor" onClickFunc={() => goto('./editor/')}>
              Text Editor…
            </ClassicyButton>
          </div>
        </section>
      </div>
    </div>
  );
}

/** 示例页外壳：顶部返回索引，内容为对应示例。 */
function GuideExample({ page }: { page: Exclude<GuidePage, 'index'> }) {
  return (
    <div className="pt-guide">
      <header className="pt-guide-topbar">
        <ClassicyButton id="guide-nav-index" onClickFunc={() => goto('../')}>
          ← All examples
        </ClassicyButton>
      </header>
      <div className="pt-guide-body">
        {page === 'controls' ? (
          <ControlsExample />
        ) : page === 'editor' ? (
          <TextEditorExample />
        ) : (
          <WindowExample />
        )}
      </div>
    </div>
  );
}

/** 单个指南窗口：一个 app + 一个 window，内容由 page 决定。 */
function GuideWindow({ page }: { page: GuidePage }) {
  const appId = APP_IDS[page];

  // ClassicyApp 源码：children: S() && …（S = () => v?.open）。app 未 open 时 window 根本不挂载，
  // 所以必须主动 Open；而 window 挂载后若 localStorage 残留 closed=true 仍不显示，
  // 因此订阅 closed 状态，残留时再 Open 一次。
  const appOpen = useAppManager((s) => s.System.Manager.Applications.apps[appId]?.open === true);
  const windowClosed = useAppManager(
    (s) => s.System.Manager.Applications.apps[appId]?.windows?.[WINDOW_ID]?.closed === true
  );

  useEffect(() => {
    dispatch({
      type: 'ClassicyAppOpen',
      app: { id: appId, name: 'UI Guide', icon: watchdogLogo },
    });
  }, [appId]);

  useEffect(() => {
    if (appOpen && windowClosed) {
      dispatch({ type: 'ClassicyWindowOpen', app: { id: appId }, window: { id: WINDOW_ID } });
    }
  }, [appId, appOpen, windowClosed]);

  return (
    <ClassicyApp
      id={appId}
      name="UI Guide"
      icon={watchdogLogo}
      defaultWindow={WINDOW_ID}
      showDesktopIcon={false}
      showInApplicationsFolder={false}
    >
      <ClassicyWindow
        id={WINDOW_ID}
        appId={appId}
        title={TITLES[page]}
        icon={page === 'editor' ? editorIcon : watchdogLogo}
        initialSize={
          page === 'index' ? [460, 240] : page === 'window' ? [1000, 700] : [920, 640]
        }
        initialPosition={['center', 'center']}
        minimumSize={page === 'index' ? [360, 180] : [720, 480]}
        closable={false}
        scrollable={false}
        growable
      >
        {page === 'index' ? <GuideIndex /> : <GuideExample page={page} />}
      </ClassicyWindow>
    </ClassicyApp>
  );
}

/** 关闭从 localStorage 恢复的桌面应用：指南页只应显示自己的窗口，
 * 不能混进主应用上次留下的 Finder / Keyboard 等窗口。与 Desktop 的 resetRestoredDesktopApps 同理。 */
function CloseRestoredApps() {
  useEffect(() => {
    const apps = useAppManager.getState().System.Manager.Applications.apps as unknown as Record<
      string,
      { id?: string; open?: boolean; extension?: boolean }
    >;
    for (const app of Object.values(apps)) {
      if (app.open && !app.extension && app.id && !app.id.startsWith('uidev-')) {
        dispatch({ type: 'ClassicyAppClose', app: { id: app.id } });
      }
    }
  }, []);
  return null;
}

/** 主题宿主：ClassicyDesktop 注入 Platinum 主题变量，指南 app 作为正常 children 挂载，
 * 保证 ClassicyWindow 进入 window manager、能正常渲染与定位。
 * 桌面 shell（菜单栏 / 图标 / Control Strip）由 styles.css 的 .pt-guide-clean 隐藏。 */
export function GuideApp({ page }: { page: GuidePage }) {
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
        controlStrip={false}
        className="pt-guide-clean"
      >
        <CloseRestoredApps />
        <GuideWindow page={page} />
      </ClassicyDesktop>
    </ClassicyAppManagerProvider>
  );
}
