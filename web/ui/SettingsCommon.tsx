import type { CSSProperties, ReactNode } from 'react';
import { withCjkFallback } from '../utils/fontStacks';
import './SettingsCommon.css';

/** 应用 Settings 窗口共用的多行输入、提示行、错误行与重启提示。 */

const MONO_VAR = { '--pt-settings-mono': withCjkFallback('var(--pt-mono-font)') } as CSSProperties;

export function splitListInput(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function listToText(list: string[] | undefined): string {
  return (list || []).join('\n');
}

/** 严格解析整数输入；空串/非法/越界返回 null */
export function parseIntInRange(raw: string, min: number, max: number): number | null {
  const s = raw.trim();
  if (!/^-?\d+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < min || n > max) return null;
  return n;
}

export function SettingsBlock({
  id,
  label,
  children,
  hint,
  error,
}: {
  id: string;
  label: string;
  children: ReactNode;
  hint?: ReactNode;
  error?: string;
}) {
  return (
    <div className="pt-settings-block" style={MONO_VAR}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && !error && <div className="pt-settings-hint">{hint}</div>}
      {error && (
        <div className="pt-settings-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

export function SettingsTextArea({
  id,
  label,
  value,
  onChange,
  rows = 4,
  placeholder,
  hint,
  error,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  rows?: number;
  placeholder?: string;
  hint?: ReactNode;
  error?: string;
  disabled?: boolean;
}) {
  return (
    <SettingsBlock id={id} label={label} hint={hint} error={error}>
      <textarea
        id={id}
        className="pt-settings-textarea"
        rows={rows}
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        disabled={disabled}
        aria-invalid={error ? 'true' : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
    </SettingsBlock>
  );
}

export function SettingsHint({ children }: { children: ReactNode }) {
  return (
    <div className="pt-settings-hint" style={MONO_VAR}>
      {children}
    </div>
  );
}

export function SettingsError({ children }: { children: ReactNode }) {
  return (
    <div className="pt-settings-error" role="alert">
      {children}
    </div>
  );
}

export function SettingsRestartNotice({ fields }: { fields: string[] }) {
  if (!fields.length) return null;
  return (
    <div className="pt-settings-restart" role="status">
      Restart WatchDog OS to apply: {fields.join(', ')}
    </div>
  );
}
