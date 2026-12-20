import {
  BottomPanelIcon,
  LeftPanelIcon,
  NewIcon,
  OpenIcon,
  RightPanelIcon,
  SaveIcon,
} from '../icons';

/** 顶部工具栏：左侧占位操作按钮，右侧三个面板显隐切换按钮 */
export function LayoutToolbar({
  leftOpen,
  rightOpen,
  bottomOpen,
  onLeftChange,
  onRightChange,
  onBottomChange,
  onAction,
}: {
  leftOpen: boolean;
  rightOpen: boolean;
  bottomOpen: boolean;
  onLeftChange: (open: boolean) => void;
  onRightChange: (open: boolean) => void;
  onBottomChange: (open: boolean) => void;
  onAction: (label: string) => void;
}) {
  const toggles: Array<{
    key: 'left' | 'bottom' | 'right';
    label: string;
    open: boolean;
    onChange: (open: boolean) => void;
    icon: typeof LeftPanelIcon;
  }> = [
    { key: 'left', label: 'Left Panel', open: leftOpen, onChange: onLeftChange, icon: LeftPanelIcon },
    { key: 'bottom', label: 'Bottom Panel', open: bottomOpen, onChange: onBottomChange, icon: BottomPanelIcon },
    { key: 'right', label: 'Right Panel', open: rightOpen, onChange: onRightChange, icon: RightPanelIcon },
  ];

  return (
    <div className="pt-ly-toolbar" role="toolbar" aria-label="Layout toolbar">
      <button type="button" className="pt-ly-btn" onClick={() => onAction('New')}>
        <NewIcon />
        <span className="pt-ly-btn-label">New</span>
      </button>
      <button type="button" className="pt-ly-btn" onClick={() => onAction('Open')}>
        <OpenIcon />
        <span className="pt-ly-btn-label">Open</span>
      </button>
      <button type="button" className="pt-ly-btn" onClick={() => onAction('Save')}>
        <SaveIcon />
        <span className="pt-ly-btn-label">Save</span>
      </button>

      <span className="pt-ly-spacer" aria-hidden="true" />

      <div className="pt-ly-toolbar-right" role="group" aria-label="Panels">
        {toggles.map((item) => {
          const Icon = item.icon;
          const label = item.open ? `Hide ${item.label}` : `Show ${item.label}`;
          return (
            <button
              key={item.key}
              type="button"
              className="pt-ly-tool-btn"
              aria-pressed={item.open}
              aria-label={label}
              title={label}
              onClick={() => item.onChange(!item.open)}
            >
              <Icon />
            </button>
          );
        })}
      </div>
    </div>
  );
}
