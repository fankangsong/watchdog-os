import type { PanelSide } from '../lib';

/** 通用面板外壳：只保留标题条与空内容区，面板内容后续再设计 */
export function LayoutPanel({ side, title }: { side: PanelSide; title: string }) {
  return (
    <section className={`pt-ly-panel pt-ly-panel-${side}`} aria-label={title}>
      <header className="pt-ly-panel-head">
        <span className="pt-ly-panel-title">{title}</span>
      </header>
      <div className="pt-ly-panel-body" />
    </section>
  );
}
