import { useState } from 'react';
import {
  ClassicyButton,
  ClassicyCheckbox,
  ClassicyForm,
  ClassicyInput,
  ClassicyPopUpMenu,
  ClassicyWindow,
  type ClassicyMenuItem,
} from '@classicy/classicy';
import {
  APP_ID,
  APP_NAME,
  BOTTOM_HEIGHT_OPTIONS,
  DEFAULT_SETTINGS,
  LEFT_WIDTH_OPTIONS,
  RIGHT_WIDTH_OPTIONS,
  SETTINGS_WIN_ID,
  STARTUP_VIEW_OPTIONS,
  SYNC_MODE_OPTIONS,
  type LayoutSettings,
  type StartupView,
  type SyncMode,
} from '../lib';

/**
 * Layout Settings 窗口：通过应用菜单打开，参考官方控制面板（Date and Time）样式，
 * 白底分组 + 粗体分组标题 + 紧凑控件，展示输入、选择菜单与开关。
 * 本地草稿 + 显式 Save；保存后应用到主窗口（状态栏显隐、面板尺寸、启动布局）。
 */
export function LayoutSettingsWindow({
  settings,
  appMenu,
  onSave,
  onClose,
}: {
  settings: LayoutSettings;
  appMenu: ClassicyMenuItem[];
  onSave: (next: LayoutSettings) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<LayoutSettings>(settings);

  const patch = (p: Partial<LayoutSettings>) => setDraft((prev) => ({ ...prev, ...p }));

  const handleSubmit = () => {
    const workspaceName = draft.workspaceName.trim() || DEFAULT_SETTINGS.workspaceName;
    onSave({ ...draft, workspaceName });
    onClose();
  };

  return (
    <ClassicyWindow
      id={SETTINGS_WIN_ID}
      appId={APP_ID}
      title={`${APP_NAME} Settings`}
      closable
      resizable={false}
      zoomable={false}
      collapsable={false}
      scrollable
      backgroundColor="var(--color-system-03)"
      initialSize={[440, 450]}
      initialPosition={['center', 'center']}
      appMenu={appMenu}
      onCloseFunc={onClose}
    >
      <ClassicyForm
        className="pt-ly-settings-form"
        onSubmitFunc={handleSubmit}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <section className="pt-ly-set-group" aria-labelledby="layout-set-general">
          <h2 id="layout-set-general" className="pt-ly-set-title">
            General
          </h2>
          <div className="pt-ly-set-body">
            <div className="pt-ly-set-row">
              <label className="pt-ly-set-label" htmlFor="layout-set-workspace">
                Workspace Name
              </label>
              <div className="pt-ly-set-control pt-ly-set-control-wide">
                <ClassicyInput
                  id="layout-set-workspace"
                  prefillValue={draft.workspaceName}
                  placeholder="Workspace"
                  onChangeFunc={(e) => patch({ workspaceName: e.target.value })}
                />
              </div>
            </div>
            <div className="pt-ly-set-row">
              <label className="pt-ly-set-label" htmlFor="layout-set-view">
                Startup Layout
              </label>
              <div className="pt-ly-set-control pt-ly-set-control-md">
                <ClassicyPopUpMenu
                  id="layout-set-view"
                  options={STARTUP_VIEW_OPTIONS}
                  selected={draft.startupView}
                  onChangeFunc={(e) => patch({ startupView: e.target.value as StartupView })}
                />
              </div>
            </div>
            <div className="pt-ly-set-check">
              <ClassicyCheckbox
                id="layout-set-statusbar"
                label="Show Status Bar"
                checked={draft.showStatusBar}
                onClickFunc={(checked) => patch({ showStatusBar: checked })}
              />
            </div>
          </div>
        </section>

        <section className="pt-ly-set-group" aria-labelledby="layout-set-panels">
          <h2 id="layout-set-panels" className="pt-ly-set-title">
            Panels
          </h2>
          <div className="pt-ly-set-body">
            <div className="pt-ly-set-row">
              <label className="pt-ly-set-label" htmlFor="layout-set-left-w">
                Left Panel Width
              </label>
              <div className="pt-ly-set-control pt-ly-set-control-sm">
                <ClassicyPopUpMenu
                  id="layout-set-left-w"
                  options={LEFT_WIDTH_OPTIONS}
                  selected={draft.leftWidth}
                  onChangeFunc={(e) => patch({ leftWidth: e.target.value })}
                />
              </div>
            </div>
            <div className="pt-ly-set-row">
              <label className="pt-ly-set-label" htmlFor="layout-set-right-w">
                Right Panel Width
              </label>
              <div className="pt-ly-set-control pt-ly-set-control-sm">
                <ClassicyPopUpMenu
                  id="layout-set-right-w"
                  options={RIGHT_WIDTH_OPTIONS}
                  selected={draft.rightWidth}
                  onChangeFunc={(e) => patch({ rightWidth: e.target.value })}
                />
              </div>
            </div>
            <div className="pt-ly-set-row">
              <label className="pt-ly-set-label" htmlFor="layout-set-bottom-h">
                Bottom Panel Height
              </label>
              <div className="pt-ly-set-control pt-ly-set-control-sm">
                <ClassicyPopUpMenu
                  id="layout-set-bottom-h"
                  options={BOTTOM_HEIGHT_OPTIONS}
                  selected={draft.bottomHeight}
                  onChangeFunc={(e) => patch({ bottomHeight: e.target.value })}
                />
              </div>
            </div>
          </div>
        </section>

        <section className="pt-ly-set-group" aria-labelledby="layout-set-behavior">
          <h2 id="layout-set-behavior" className="pt-ly-set-title">
            Behavior
          </h2>
          <div className="pt-ly-set-body">
            <div className="pt-ly-set-row">
              <label className="pt-ly-set-label" htmlFor="layout-set-refresh">
                Refresh Interval (s)
              </label>
              <div className="pt-ly-set-control pt-ly-set-control-sm">
                <ClassicyInput
                  id="layout-set-refresh"
                  prefillValue={draft.refreshInterval}
                  placeholder="30"
                  onChangeFunc={(e) => patch({ refreshInterval: e.target.value })}
                />
              </div>
            </div>
            <div className="pt-ly-set-row">
              <label className="pt-ly-set-label" htmlFor="layout-set-sync">
                Sync Mode
              </label>
              <div className="pt-ly-set-control pt-ly-set-control-md">
                <ClassicyPopUpMenu
                  id="layout-set-sync"
                  options={SYNC_MODE_OPTIONS}
                  selected={draft.syncMode}
                  onChangeFunc={(e) => patch({ syncMode: e.target.value as SyncMode })}
                />
              </div>
            </div>
            <div className="pt-ly-set-check">
              <ClassicyCheckbox
                id="layout-set-autosave"
                label="Auto Save"
                checked={draft.autoSave}
                onClickFunc={(checked) => patch({ autoSave: checked })}
              />
            </div>
            <div className="pt-ly-set-check">
              <ClassicyCheckbox
                id="layout-set-notify"
                label="Show Notifications"
                checked={draft.showNotifications}
                onClickFunc={(checked) => patch({ showNotifications: checked })}
              />
            </div>
          </div>
        </section>

        <div className="pt-ly-set-actions">
          <ClassicyButton onClickFunc={onClose}>Cancel</ClassicyButton>
          <ClassicyButton isDefault buttonType="submit">
            Save
          </ClassicyButton>
        </div>
      </ClassicyForm>
    </ClassicyWindow>
  );
}
