import { useMemo, useState } from 'react';
import {
  ClassicyButton,
  ClassicyButtonBar,
  ClassicyCheckbox,
  ClassicyComboBox,
  ClassicyControlGroup,
  ClassicyForm,
  ClassicyFormButtonRow,
  ClassicyInput,
  ClassicyListBox,
  ClassicyPopUpMenu,
  ClassicyProgressBar,
  ClassicyRadioInput,
  ClassicyTabs,
} from '@classicy/classicy';

const VIEW_OPTIONS = [
  { value: 'list', label: 'List' },
  { value: 'cards', label: 'Cards' },
  { value: 'table', label: 'Table' },
];

const POP_OPTIONS = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
];

const COMBO_OPTIONS = [
  { value: 'monaco', label: 'Monaco' },
  { value: 'charcoal', label: 'Charcoal' },
  { value: 'geneva', label: 'Geneva' },
];

const LIST_OPTIONS = [
  { value: 'alpha', label: 'Alpha' },
  { value: 'bravo', label: 'Bravo' },
  { value: 'charlie', label: 'Charlie' },
  { value: 'delta', label: 'Delta' },
];

const RADIO_INPUTS = [
  { id: 'guide-radio-small', label: 'Small' },
  { id: 'guide-radio-medium', label: 'Medium', checked: true },
  { id: 'guide-radio-large', label: 'Large' },
];

const TAB_PANES = [
  {
    title: 'General',
    children: (
      <div className="pt-guide-kv">
        <div className="pt-guide-kv-row"><span>Name</span><span>Example.app</span></div>
        <div className="pt-guide-kv-row"><span>Version</span><span>1.0</span></div>
      </div>
    ),
  },
  {
    title: 'Details',
    children: (
      <div className="pt-guide-kv">
        <div className="pt-guide-kv-row"><span>Kind</span><span>Application</span></div>
        <div className="pt-guide-kv-row"><span>Modified</span><span>Today</span></div>
      </div>
    ),
  },
];

/** 控件标本：按控件类别分组，所有控件与视觉都来自 Classicy 原生组件。 */
export function ControlsExample() {
  const [view, setView] = useState('list');
  const [schedule, setSchedule] = useState('weekly');
  const [font, setFont] = useState('Monaco');
  const [radio, setRadio] = useState('guide-radio-medium');
  const [enabled, setEnabled] = useState(true);
  const [notify, setNotify] = useState(false);
  const [selected, setSelected] = useState<string[]>(['alpha']);

  // ClassicyRadioInput 每次拿到新数组会重算选中项，必须稳定引用后再按 state 重建。
  const radioInputs = useMemo(
    () => RADIO_INPUTS.map((item) => ({ ...item, checked: item.id === radio })),
    [radio]
  );

  return (
    <section className="pt-guide-page">
      <header className="pt-guide-head">
        <h1>Controls</h1>
        <p>Classicy 原生控件标本：分组、左对齐、右对齐与统一字号。</p>
      </header>

      <ClassicyControlGroup label="Push buttons">
        <div className="pt-guide-row">
          <ClassicyButton id="guide-btn-normal">Normal</ClassicyButton>
          <ClassicyButton id="guide-btn-default" isDefault>Default</ClassicyButton>
          <ClassicyButton id="guide-btn-small" buttonSize="small">Small</ClassicyButton>
          <ClassicyButton id="guide-btn-disabled" disabled>Disabled</ClassicyButton>
        </div>
        <div className="pt-guide-row">
          <ClassicyButtonBar
            label="视图"
            options={VIEW_OPTIONS}
            value={view}
            onChangeFunc={setView}
          />
          <span className="pt-guide-hint">分段控件用 ClassicyButtonBar，选中态由 value 驱动。</span>
        </div>
      </ClassicyControlGroup>

      <ClassicyControlGroup label="Text fields" layout="form">
        <ClassicyInput id="guide-in-name" labelTitle="Name" labelPosition="left" prefillValue="Macintosh HD" />
        <ClassicyInput id="guide-in-password" labelTitle="Password" labelPosition="left" type="password" prefillValue="secret" analyticsPrivate />
        <ClassicyInput id="guide-in-placeholder" labelTitle="Placeholder" labelPosition="left" placeholder="Type here" />
        <ClassicyInput id="guide-in-disabled" labelTitle="Disabled" labelPosition="left" prefillValue="Read only" disabled />
      </ClassicyControlGroup>

      <ClassicyControlGroup label="Checkboxes, pop-up and combo">
        <div className="pt-guide-columns">
          <div className="pt-guide-column">
            <ClassicyCheckbox id="guide-cb-enabled" label="Enabled" checked={enabled} onClickFunc={setEnabled} />
            <ClassicyCheckbox id="guide-cb-notify" label="Notify me" checked={notify} onClickFunc={setNotify} />
            <ClassicyCheckbox id="guide-cb-mixed" label="Mixed state" mixed />
          </div>
          <div className="pt-guide-column">
            <ClassicyPopUpMenu
              id="guide-popup"
              label="Schedule"
              labelPosition="left"
              options={POP_OPTIONS}
              selected={schedule}
              onChangeFunc={(event) => setSchedule(event.target.value)}
            />
            <ClassicyComboBox
              id="guide-combo"
              label="Font"
              labelPosition="left"
              options={COMBO_OPTIONS}
              prefillValue={font}
              onSelectFunc={(value) => setFont(value)}
            />
          </div>
        </div>
      </ClassicyControlGroup>

      <ClassicyControlGroup label="Radio buttons">
        <ClassicyRadioInput
          name="guide-size"
          label="Size"
          labelPosition="left"
          inputs={radioInputs}
          onClickFunc={setRadio}
        />
      </ClassicyControlGroup>

      <ClassicyControlGroup label="Tabs">
        <ClassicyTabs tabs={TAB_PANES} />
      </ClassicyControlGroup>

      <ClassicyControlGroup label="List and progress">
        <div className="pt-guide-columns">
          <ClassicyListBox
            id="guide-list"
            options={LIST_OPTIONS}
            selected={selected}
            onChangeFunc={setSelected}
            visibleRows={4}
          />
          <div className="pt-guide-column">
            <ClassicyProgressBar label="Copying" value={60} max={100} />
            <ClassicyProgressBar label="Working" indeterminate />
          </div>
        </div>
      </ClassicyControlGroup>

      <ClassicyForm>
        <ClassicyFormButtonRow>
          <ClassicyButton id="guide-form-cancel">Cancel</ClassicyButton>
          <ClassicyButton id="guide-form-save" isDefault buttonType="submit">Save</ClassicyButton>
        </ClassicyFormButtonRow>
      </ClassicyForm>
    </section>
  );
}
