import { useEffect, useState } from 'react';
import {
  ClassicyButton,
  ClassicyCheckbox,
  ClassicyComboBox,
  ClassicyControlGroup,
  ClassicyControlGroupFormRow,
  ClassicyControlGroupStack,
  ClassicyFormButtonRow,
  ClassicyPopUpMenu,
  ClassicySpinner,
  ClassicyWindow,
} from '@classicy/classicy';
import {
  APP_ID,
  DEFAULT_SETTINGS,
  FALLBACK_FONT_FAMILIES,
  ICON,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  THEME_OPTIONS,
  listSystemFontFamilies,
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
 * 界面 / 功能分成两个 group box：前者是字体字号与主题，后者是选中即复制与右键粘贴。
 * 每个 group 的 form 网格保证标签同列、字号一致；按钮行交给 ClassicyFormButtonRow。
 */
export function TerminalSettingsWindow({ settings, saving, error, onSave, onClose }: TerminalSettingsWindowProps) {
  const [draft, setDraft] = useState<TerminalSettings>(settings);
  const [fontOptions, setFontOptions] = useState(FALLBACK_FONT_FAMILIES.map((value) => ({ value, label: value })));
  const patch = (p: Partial<TerminalSettings>) => setDraft((prev) => ({ ...prev, ...p }));
  const setFontSize = (value: string) => {
    const size = Number(value);
    if (Number.isFinite(size) && size !== draft.fontSize) patch({ fontSize: size });
  };

  // 字体列表来自浏览器所在系统；API 不可用 / 拒绝授权时保留常见字体兜底列表。
  useEffect(() => {
    let cancelled = false;
    void listSystemFontFamilies().then(({ families }) => {
      if (cancelled) return;
      setFontOptions(families.map((value) => ({ value, label: value })));
    });
    return () => {
      cancelled = true;
    };
  }, []);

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
      initialSize={[380, 340]}
      initialPosition={['center', 'center']}
      onCloseFunc={onClose}
    >
      <div className="wd-term-set-form">
        <ClassicyControlGroupStack>
          <ClassicyControlGroup label="Appearance" layout="form">
            <ClassicyComboBox
              id="term-set-font"
              label="Font"
              labelPosition="left"
              labelSize="small"
              options={fontOptions}
              prefillValue={draft.fontFamily}
              filter="contains"
              onSelectFunc={(value) => patch({ fontFamily: value })}
            />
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
              id="term-set-theme"
              label="Theme"
              labelPosition="left"
              labelSize="small"
              size="small"
              options={THEME_OPTIONS}
              selected={draft.theme}
              onChangeFunc={(e) => patch({ theme: e.target.value as TerminalTheme })}
            />
          </ClassicyControlGroup>
          <ClassicyControlGroup label="Behavior" layout="form">
            <ClassicyControlGroupFormRow>
              <ClassicyCheckbox
                id="term-set-copy"
                label="Copy selected text"
                labelSize="small"
                checked={draft.copyOnSelect}
                onClickFunc={(checked) => patch({ copyOnSelect: checked })}
              />
            </ClassicyControlGroupFormRow>
            <ClassicyControlGroupFormRow>
              <ClassicyCheckbox
                id="term-set-paste"
                label="Right-click to paste"
                labelSize="small"
                checked={draft.pasteOnRightClick}
                onClickFunc={(checked) => patch({ pasteOnRightClick: checked })}
              />
            </ClassicyControlGroupFormRow>
          </ClassicyControlGroup>
        </ClassicyControlGroupStack>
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
