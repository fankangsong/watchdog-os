import { useState } from 'react';
import {
  ClassicyButton,
  ClassicyCheckbox,
  ClassicyControlGroup,
  ClassicyControlGroupFormRow,
  ClassicyFormButtonRow,
  ClassicyPopUpMenu,
  ClassicySpinner,
  ClassicyWindow,
} from '@classicy/classicy';
import {
  APP_ID,
  DEFAULT_SETTINGS,
  FONT_OPTIONS,
  ICON,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  THEME_OPTIONS,
  type TerminalFont,
  type TerminalSettings,
  type TerminalTheme,
} from '../lib';

interface TerminalSettingsWindowProps {
  settings: TerminalSettings;
  saving: boolean;
  error: string;
  onSave: (next: TerminalSettings) => void;
  onClose: () => void;
}

/**
 * 设置面板用本地草稿：改控件不立刻改屏幕，Save 才提交并落盘
 * （~/.watchdog-os/data.json 的 terminal 键）。关闭窗口丢弃草稿。
 * Classicy form 网格保证标签同列、字号一致；按钮行交给 ClassicyFormButtonRow。
 */
export function TerminalSettingsWindow({ settings, saving, error, onSave, onClose }: TerminalSettingsWindowProps) {
  const [draft, setDraft] = useState<TerminalSettings>(settings);
  const patch = (p: Partial<TerminalSettings>) => setDraft((prev) => ({ ...prev, ...p }));
  const setFontSize = (value: string) => {
    const size = Number(value);
    if (Number.isFinite(size) && size !== draft.fontSize) patch({ fontSize: size });
  };

  return (
    <ClassicyWindow
      id="term-settings"
      appId={APP_ID}
      title="Terminal Settings"
      icon={ICON}
      windowType="utility"
      scrollable={false}
      resizable={false}
      zoomable={false}
      collapsable={false}
      closable
      initialSize={[340, 220]}
      initialPosition={['center', 'center']}
      onCloseFunc={onClose}
    >
      <div className="wd-term-set-form">
        <ClassicyControlGroup label="Terminal" layout="form">
          <ClassicySpinner
            id="term-set-size"
            labelTitle="Font size"
            labelPosition="left"
            labelSize="small"
            minValue={MIN_FONT_SIZE}
            maxValue={MAX_FONT_SIZE}
            prefillValue={draft.fontSize}
            onChangeFunc={(e) => setFontSize(e.target.value)}
          />
          <ClassicyPopUpMenu
            id="term-set-font"
            label="Font"
            labelPosition="left"
            labelSize="small"
            size="small"
            options={FONT_OPTIONS}
            selected={draft.font}
            onChangeFunc={(e) => patch({ font: e.target.value as TerminalFont })}
          />
          <ClassicyPopUpMenu
            id="term-set-theme"
            label="Theme"
            labelPosition="left"
            labelSize="small"
            size="small"
            options={THEME_OPTIONS}
            selected={draft.theme}
            onChangeFunc={(e) => patch({ theme: e.target.value as TerminalTheme })}
          />
          <ClassicyControlGroupFormRow>
            <ClassicyCheckbox
              id="term-set-copy"
              label="Copy selected text"
              labelSize="small"
              checked={draft.copyOnSelect}
              onClickFunc={(checked) => patch({ copyOnSelect: checked })}
            />
          </ClassicyControlGroupFormRow>
        </ClassicyControlGroup>
        {error && (
          <div className="wd-term-set-error" role="alert">
            {error}
          </div>
        )}
      </div>
      <ClassicyFormButtonRow>
        <ClassicyButton id="term-set-reset" onClickFunc={() => setDraft(DEFAULT_SETTINGS)}>
          Reset
        </ClassicyButton>
        <ClassicyButton id="term-set-save" isDefault disabled={saving} onClickFunc={() => onSave(draft)}>
          {saving ? 'Saving…' : 'Save'}
        </ClassicyButton>
      </ClassicyFormButtonRow>
    </ClassicyWindow>
  );
}
