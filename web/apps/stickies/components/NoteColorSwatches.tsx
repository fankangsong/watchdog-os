import { COLOR_LABEL, NOTE_COLORS, type NoteColor } from '../lib';

interface NoteColorSwatchesProps {
  value: NoteColor;
  onChange: (color: NoteColor) => void;
  disabled?: boolean;
  idPrefix: string;
}

export function NoteColorSwatches({ value, onChange, disabled, idPrefix }: NoteColorSwatchesProps) {
  return (
    <div className="pt-note-swatches" role="group" aria-label="Note color">
      {NOTE_COLORS.map((color) => (
        <button
          key={`${idPrefix}-${color}`}
          type="button"
          id={`${idPrefix}-${color}`}
          className={`pt-note-swatch-btn pt-note-swatch-${color}`}
          aria-label={COLOR_LABEL[color]}
          aria-pressed={value === color}
          title={COLOR_LABEL[color]}
          disabled={disabled}
          onClick={() => onChange(color)}
        />
      ))}
    </div>
  );
}
