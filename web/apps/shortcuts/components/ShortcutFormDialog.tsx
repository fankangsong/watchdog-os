import { useMemo, useState } from 'react';
import {
  ClassicyButton,
  ClassicyCheckbox,
  ClassicyForm,
  ClassicyFormButtonRow,
  ClassicyInput,
  ClassicyWindow,
} from '@classicy/classicy';
import {
  INTERPRETER_LABEL,
  MAX_NAME_LENGTH,
  MAX_PATH_LENGTH,
  detectInterpreter,
  type Shortcut,
} from '../lib';
import { ScriptPickerDialog } from './ScriptPickerDialog';
import { useViewport } from '../../../utils/responsive';

export interface ShortcutFormValues {
  name: string;
  scriptPath: string;
  background: boolean;
}

/** 新建 / 编辑快捷指令：Classicy 原生模态表单，错误就地显示 */
export function ShortcutFormDialog({
  mode,
  shortcut,
  roots,
  onSaved,
  onClose,
}: {
  mode: 'create' | 'edit';
  shortcut?: Shortcut;
  roots: string[];
  onSaved: (values: ShortcutFormValues) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(mode === 'edit' ? shortcut?.name ?? '' : '');
  const [scriptPath, setScriptPath] = useState(mode === 'edit' ? shortcut?.scriptPath ?? '' : '');
  const [background, setBackground] = useState(mode === 'edit' ? shortcut?.background ?? false : false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; scriptPath?: string }>({});
  // 移动档：固定 460px 宽超出手机屏，改为撑到桌面 94%
  const { layout } = useViewport();
  const mobile = layout === 'mobile';

  const interpreter = useMemo(() => detectInterpreter(scriptPath), [scriptPath]);
  const title = mode === 'edit' ? 'Edit Shortcut' : 'New Shortcut';

  const validate = (): boolean => {
    const next: { name?: string; scriptPath?: string } = {};
    const trimmedName = name.trim();
    const trimmedPath = scriptPath.trim();

    if (!trimmedName) next.name = 'Enter a shortcut name.';
    else if (trimmedName.length > MAX_NAME_LENGTH) next.name = `Use at most ${MAX_NAME_LENGTH} characters.`;

    if (!trimmedPath) next.scriptPath = 'Choose a script file.';
    else if (trimmedPath.length > MAX_PATH_LENGTH) next.scriptPath = 'The script path is too long.';
    else if (!interpreter) next.scriptPath = 'Use a supported script type: .sh, .py, .js or .ps1.';

    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = () => {
    if (!validate()) return;
    onSaved({ name: name.trim(), scriptPath: scriptPath.trim(), background });
  };

  return (
    <>
      <ClassicyWindow
        id="sc-form-dialog"
        appId="shortcuts"
        title={title}
        icon={undefined}
        modal
        closable={false}
        zoomable={false}
        collapsable={false}
        resizable={false}
        initialSize={mobile ? ['94%', 0] : [460, 0]}
        initialPosition={['center', 'center']}
      >
        <ClassicyForm
          layout="dialog"
          className="pt-sc-form"
          onSubmitFunc={handleSubmit}
          onKeyDown={(event) => {
            if (event.key === 'Escape') onClose();
          }}
        >
          <div className="pt-sc-form-field">
            <ClassicyInput
              id="sc-form-name"
              labelTitle="Name"
              labelPosition="above"
              prefillValue={name}
              placeholder="Nightly Backup"
              onChangeFunc={(event) => setName(event.target.value)}
            />
            {errors.name && <div className="pt-sc-field-error">{errors.name}</div>}
          </div>

          <div className="pt-sc-form-field">
            <span className="pt-sc-form-label">Script Path</span>
            <div className="pt-sc-path-row">
              <ClassicyInput
                id="sc-form-path"
                className="pt-sc-form-input"
                prefillValue={scriptPath}
                placeholder="/home/watchdog/scripts/backup/nightly.sh"
                onChangeFunc={(event) => setScriptPath(event.target.value)}
              />
              <ClassicyButton buttonSize="small" onClickFunc={() => setPickerOpen(true)}>
                Browse…
              </ClassicyButton>
            </div>
            {errors.scriptPath ? (
              <div className="pt-sc-field-error">{errors.scriptPath}</div>
            ) : (
              <div className="pt-sc-field-hint">
                {interpreter ? `Runs with: ${INTERPRETER_LABEL[interpreter]}` : 'Supported: .sh, .py, .js, .ps1'}
              </div>
            )}
          </div>

          <div className="pt-sc-form-field">
            <ClassicyCheckbox
              id="sc-form-background"
              label="Run in Background"
              checked={background}
              onClickFunc={setBackground}
            />
            <div className="pt-sc-check-note">
              Keep running after Shortcuts or the panel closes. Output still goes to the run log.
            </div>
          </div>

          <ClassicyFormButtonRow>
            <ClassicyButton onClickFunc={onClose}>Cancel</ClassicyButton>
            <ClassicyButton isDefault buttonType="submit">
              Save
            </ClassicyButton>
          </ClassicyFormButtonRow>
        </ClassicyForm>
      </ClassicyWindow>

      {pickerOpen && (
        <ScriptPickerDialog
          roots={roots}
          startPath={scriptPath || roots[0] || '/'}
          onChoose={(path) => {
            setScriptPath(path);
            setPickerOpen(false);
          }}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </>
  );
}
