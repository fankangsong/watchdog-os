import { useCallback, useMemo, useState, type CSSProperties } from 'react';
import './styles.css';
import {
  ClassicyApp,
  ClassicyWindow,
  useClassicyAboutMenu,
  type ClassicyMenuItem,
} from '@classicy/classicy';
import { quitMenuItem } from '../../utils/quitMenuItem';
import {
  APP_ID,
  APP_NAME,
  DEFAULT_SETTINGS,
  ICON,
  MAIN_WIN_ID,
  startupViewPanels,
  type LayoutSettings,
  type StatusNotice,
} from './lib';
import { LayoutToolbar } from './components/LayoutToolbar';
import { LayoutPanel } from './components/LayoutPanel';
import { LayoutMainContent } from './components/LayoutMainContent';
import { LayoutStatusBar } from './components/LayoutStatusBar';
import { LayoutSettingsWindow } from './components/LayoutSettingsWindow';

/**
 * 通用布局应用示例（仅在 pnpm dev 的桌面挂载，生产构建不包含）：
 * 工具栏（右侧左 / 下 / 右面板显隐切换）+ 左 / 右 / 底三面板 + 中间可纵向滚动主内容区 + 状态栏；
 * 设置窗口通过应用菜单打开，分组展示输入、选择菜单与开关。
 */
export function LayoutApp() {
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [bottomOpen, setBottomOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<LayoutSettings>(DEFAULT_SETTINGS);
  const [notice, setNotice] = useState<StatusNotice>({ text: 'Ready', tone: 'muted' });

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);

  const handleAction = useCallback((label: string) => {
    setNotice({ text: `${label} — placeholder action`, tone: 'muted' });
  }, []);

  const handleSaveSettings = useCallback(
    (next: LayoutSettings) => {
      // 仅当「Startup Layout」变化时套用面板显隐，避免保存其他设置时重置当前布局
      if (next.startupView !== settings.startupView) {
        const panels = startupViewPanels(next.startupView);
        setLeftOpen(panels.left);
        setRightOpen(panels.right);
        setBottomOpen(panels.bottom);
      }
      setSettings(next);
      setNotice({ text: 'Settings saved', tone: 'ok' });
    },
    [settings.startupView]
  );

  const appMenu = useMemo<ClassicyMenuItem[]>(
    () => [
      {
        id: 'layout-menu',
        title: APP_NAME,
        menuChildren: [
          aboutMenuItem,
          { id: 'spacer' },
          {
            id: 'layout-m-settings',
            title: 'Settings…',
            keyboardShortcut: '⌘,',
            onClickFunc: () => setSettingsOpen(true),
          },
          { id: 'spacer' },
          quitMenuItem(APP_ID, APP_NAME, ICON),
        ],
      },
      {
        id: 'layout-view',
        title: 'View',
        menuChildren: [
          {
            id: 'layout-m-toggle-left',
            title: 'Show Left Panel',
            checked: leftOpen,
            onClickFunc: () => setLeftOpen((v) => !v),
          },
          {
            id: 'layout-m-toggle-right',
            title: 'Show Right Panel',
            checked: rightOpen,
            onClickFunc: () => setRightOpen((v) => !v),
          },
          {
            id: 'layout-m-toggle-bottom',
            title: 'Show Bottom Panel',
            checked: bottomOpen,
            onClickFunc: () => setBottomOpen((v) => !v),
          },
        ],
      },
    ],
    [aboutMenuItem, leftOpen, rightOpen, bottomOpen]
  );

  const panelCount = (leftOpen ? 1 : 0) + (rightOpen ? 1 : 0) + (bottomOpen ? 1 : 0);

  return (
    <ClassicyApp id={APP_ID} name={APP_NAME} icon={ICON} defaultWindow={MAIN_WIN_ID}>
      <ClassicyWindow
        id={MAIN_WIN_ID}
        title={APP_NAME}
        icon={ICON}
        appId={APP_ID}
        scrollable={false}
        resizable
        zoomable
        collapsable
        closable
        initialSize={[1080, 680]}
        initialPosition={['center', 'center']}
        minimumSize={[820, 560]}
        appMenu={appMenu}
      >
        <div
          className="pt-ly"
          style={
            {
              '--pt-ly-left-w': `${settings.leftWidth}px`,
              '--pt-ly-right-w': `${settings.rightWidth}px`,
              '--pt-ly-bottom-h': `${settings.bottomHeight}px`,
            } as CSSProperties
          }
        >
          <LayoutToolbar
            leftOpen={leftOpen}
            rightOpen={rightOpen}
            bottomOpen={bottomOpen}
            onLeftChange={setLeftOpen}
            onRightChange={setRightOpen}
            onBottomChange={setBottomOpen}
            onAction={handleAction}
          />

          <div className="pt-ly-body">
            {leftOpen && <LayoutPanel side="left" title="Left Panel" />}
            <div className="pt-ly-center">
              <LayoutMainContent />
              {bottomOpen && <LayoutPanel side="bottom" title="Bottom Panel" />}
            </div>
            {rightOpen && <LayoutPanel side="right" title="Right Panel" />}
          </div>

          {settings.showStatusBar && (
            <LayoutStatusBar
              notice={notice}
              workspaceName={settings.workspaceName}
              panelCount={panelCount}
            />
          )}
        </div>
      </ClassicyWindow>

      {settingsOpen && (
        <LayoutSettingsWindow
          settings={settings}
          appMenu={appMenu}
          onSave={handleSaveSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {aboutWindow}
    </ClassicyApp>
  );
}
