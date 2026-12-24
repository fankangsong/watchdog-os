import { useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { HermesModelProvider } from '../../../api';

interface ModelPickerPopoverProps {
  providers: HermesModelProvider[];
  currentModel: string;
  currentProvider: string;
  /** 打开本面板的锚按钮：外点关闭时豁免，Esc 关闭后焦点归还 */
  anchorRef: RefObject<HTMLButtonElement | null>;
  onSelect: (model: string, provider: string) => void;
  onClose: () => void;
}

/**
 * 模型选择面板：按提供商分组、可折叠，向上弹出（footer 有 overflow: clip 不能承载，
 * 与 wd-chat-slash 同层同范式）。Classicy 子菜单高度受「行到底边剩余空间」限制，
 * 底部锚点放不下 20 行，故自绘；滚动视口 400px = 20 行 × 20px。
 */
export function ModelPickerPopover({
  providers,
  currentModel,
  currentProvider,
  anchorRef,
  onSelect,
  onClose,
}: ModelPickerPopoverProps) {
  // 默认展开当前提供商分组，其余折叠；条件渲染每次打开重新挂载，折叠态复位
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(
    () => Object.fromEntries(providers.map((p) => [p.slug, p.slug === currentProvider]))
  );
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      const t = e.target instanceof Node ? e.target : null;
      if (!t) return;
      if (panelRef.current?.contains(t)) return;
      if (anchorRef.current?.contains(t)) return;
      onClose();
    };
    const onDocKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      onClose();
      anchorRef.current?.focus();
    };
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('keydown', onDocKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('keydown', onDocKeyDown);
    };
  }, [onClose, anchorRef]);

  const totalModels = useMemo(() => providers.reduce((n, p) => n + p.models.length, 0), [providers]);

  return (
    <div className="wd-model-pop" ref={panelRef}>
      {providers.length === 0 || totalModels === 0 ? (
        <div className="wd-model-pop-empty">No Models Available</div>
      ) : (
        <div className="wd-model-pop-scroll" role="listbox" aria-label="Model">
          {providers.map((p) => {
            const open = openGroups[p.slug] ?? false;
            const empty = p.models.length === 0;
            return (
              <section className="wd-model-pop-group" role="group" aria-label={p.name} key={p.slug}>
                <button
                  type="button"
                  className="wd-model-pop-group-btn"
                  disabled={empty}
                  aria-expanded={empty ? undefined : open}
                  onClick={() => !empty && setOpenGroups((prev) => ({ ...prev, [p.slug]: !open }))}
                >
                  <span className="wd-model-pop-group-name">{p.name}</span>
                  <span className="wd-model-pop-group-count">{p.models.length}</span>
                </button>
                {open && !empty && (
                  <ul className="wd-model-pop-list">
                    {p.models.map((m) => {
                      const sel = m === currentModel && p.slug === currentProvider;
                      return (
                        <li key={m}>
                          <button
                            type="button"
                            className={`wd-model-pop-item${sel ? ' sel' : ''}`}
                            role="option"
                            aria-selected={sel}
                            onClick={() => {
                              onSelect(m, p.slug);
                              onClose();
                              anchorRef.current?.focus();
                            }}
                          >
                            <span className="wd-model-pop-check" aria-hidden="true">
                              {sel ? '✓' : ''}
                            </span>
                            <span className="wd-model-pop-name">{m}</span>
                            {p.capabilities?.[m]?.reasoning && <span className="wd-model-pop-mark">R</span>}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
