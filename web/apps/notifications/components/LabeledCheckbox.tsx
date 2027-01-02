import type { ReactNode } from 'react';
import { ClassicyCheckbox } from '@classicy/classicy';
import { useViewport } from '../../../utils/responsive';

/**
 * Classicy 基础样式在 `@media (max-width: 480px)` 下隐藏所有 `ClassicyControlLabelHolder`。
 * 统一从响应式单例 `useViewport()` 读取宽度与该断点对齐（组件不各自监听 resize），
 * 只在该宽度以下用自有 `<label htmlFor>` 替代组件内建 label，不覆盖任何 `.classicy*` 样式。
 */
export function useControlLabelHidden(): boolean {
  return useViewport().width <= 480;
}

export interface LabeledCheckboxProps {
  id: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  hint?: ReactNode;
}

/** 复选框 + 标签 + 可选说明行：窄屏标签改由自有 label 承载，点击文字同样原生切换复选框 */
export function LabeledCheckbox({ id, label, checked, disabled, onChange, hint }: LabeledCheckboxProps) {
  const labelHidden = useControlLabelHidden();
  const box = (
    <ClassicyCheckbox
      id={id}
      label={labelHidden ? undefined : label}
      checked={checked}
      disabled={disabled}
      onClickFunc={onChange}
    />
  );
  return (
    <div className="pt-ntf-set-check">
      {labelHidden ? (
        <div className="pt-ntf-mobile-check-row">
          {box}
          <label className="pt-ntf-mobile-label" htmlFor={id}>
            {label}
          </label>
        </div>
      ) : (
        box
      )}
      {hint}
    </div>
  );
}
