import type { ReactNode } from 'react';
import { GlyphIcon, type GlyphName } from './glyphs';
import { ICON_SCENARIOS, type IconEntry } from './registry';

export function IconImage({
  src,
  size,
  className,
}: {
  src: string;
  size: number;
  className?: string;
}) {
  return (
    <img
      className={className ? `pt-icon-img ${className}` : 'pt-icon-img'}
      src={src}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
    />
  );
}

export function IconButton({
  entry,
  kind = 'glyph',
  pressed,
  disabled,
  title,
  className,
  onClick,
}: {
  entry: IconEntry;
  kind?: 'glyph' | 'toolbar';
  pressed?: boolean;
  disabled?: boolean;
  title?: string;
  className?: string;
  onClick?: () => void;
}) {
  const content: ReactNode =
    kind === 'toolbar' && entry.toolbar ? (
      <IconImage src={entry.toolbar} size={16} />
    ) : (
      <GlyphIcon name={entry.glyph} />
    );
  const label = title ?? entry.label;
  return (
    <button
      type="button"
      className={`pt-icon-btn pt-icon-btn-${kind}${className ? ` ${className}` : ''}`}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {content}
    </button>
  );
}

export function IconGallery({
  entries,
  selectedId,
  onSelect,
}: {
  entries: IconEntry[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const sections = ICON_SCENARIOS.map((scenario) => ({
    ...scenario,
    items: entries.filter((entry) => entry.scenario === scenario.id),
  })).filter((section) => section.items.length > 0);

  return (
    <div className="pt-icon-gallery-list" role="listbox" aria-label="Icons">
      {sections.map((section) => (
        <section key={section.id} className="pt-icon-section" aria-label={section.label}>
          <div className="pt-icon-section-title">
            <b>{section.label}</b>
            <span>{section.description}</span>
          </div>
          <div className="pt-icon-gallery">
            {section.items.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="option"
                aria-selected={entry.id === selectedId}
                className={`pt-icon-tile${entry.id === selectedId ? ' sel' : ''}`}
                onClick={() => onSelect(entry.id)}
              >
                <span className="pt-icon-tile-art">
                  {entry.app ? (
                    <IconImage src={entry.app} size={32} />
                  ) : entry.toolbar ? (
                    <IconImage src={entry.toolbar} size={16} />
                  ) : (
                    <GlyphIcon name={entry.glyph} size={16} />
                  )}
                </span>
                <span className="pt-icon-tile-label">{entry.label}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export function IconInspector({ entry, zoom }: { entry: IconEntry | null; zoom: number }) {
  if (!entry) {
    return (
      <div className="pt-icon-inspect pt-icon-inspect-empty">
        <b>No Icon Selected</b>
        <span>Choose an icon from the gallery.</span>
      </div>
    );
  }

  const zoomArt: ReactNode = entry.app ? (
    <IconImage src={entry.app} size={zoom} />
  ) : entry.toolbar ? (
    <IconImage src={entry.toolbar} size={zoom} />
  ) : (
    <GlyphIcon name={entry.glyph as GlyphName} size={zoom} />
  );

  const scenarioLabel = ICON_SCENARIOS.find((item) => item.id === entry.scenario)?.label ?? entry.scenario;

  return (
    <div className="pt-icon-inspect">
      <div className="pt-icon-zoom">{zoomArt}</div>
      <div className="pt-icon-meta">
        <b>{entry.label}</b>
        <span>{scenarioLabel}</span>
        <span>{entry.app ? '32 × 32 pixels' : entry.toolbar ? '16 × 16 pixels' : '12 × 12 glyph'} · Preview {zoom}px</span>
        <code>{entry.source32 ?? entry.source16 ?? 'inline currentColor'}</code>
      </div>
      <div className="pt-icon-samples" aria-label="Actual sizes">
        <span className="pt-icon-sample">
          {entry.app ? <IconImage src={entry.app} size={32} /> : <GlyphIcon name={entry.glyph} size={32} />}
          <i>32</i>
        </span>
        <span className="pt-icon-sample">
          {entry.toolbar ? <IconImage src={entry.toolbar} size={16} /> : <GlyphIcon name={entry.glyph} size={16} />}
          <i>16</i>
        </span>
        <span className="pt-icon-sample">
          <GlyphIcon name={entry.glyph} size={12} />
          <i>12</i>
        </span>
      </div>
      <div className="pt-icon-states" aria-label="Button states">
        <IconButton entry={entry} title="Default" />
        <IconButton entry={entry} title="Pressed" className="open" pressed />
        <IconButton entry={entry} title="Disabled" disabled />
        <IconButton entry={entry} title="Focus ring" className="is-focus" />
      </div>
    </div>
  );
}
