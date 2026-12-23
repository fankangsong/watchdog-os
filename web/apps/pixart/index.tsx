import { useCallback, useMemo, useState, type CSSProperties } from 'react';
import './styles.css';
import {
  ClassicyApp,
  ClassicyPixelArt,
  ClassicyWindow,
  useClassicyAboutMenu,
  useClassicyPixelArtRows,
  type ClassicyMenuItem,
  type ClassicyPixelArtRows,
  type ClassicySystemArtKey,
} from '@classicy/classicy';
import { quitMenuItem } from '../../utils/quitMenuItem';
import { withCjkFallback } from '../../utils/fontStacks';
import {
  APP_ID,
  APP_NAME,
  GLYPHS,
  ICON,
  MAIN_WIN_ID,
  REFRESH_ROWS,
  SYSTEM_ART_KEYS,
  type PixelGlyph,
} from './lib';

/** 选中项：应用自带 glyph（rows 绘制）或 Appearance Package 注册的像素 art（键经 asset registry 解析） */
type Selection = { kind: 'glyph'; id: string } | { kind: 'system'; key: ClassicySystemArtKey };

const ZOOMS = [1, 2, 4, 8] as const;

/**
 * 应用：PixArt（仅 pnpm dev 挂载，生产构建整段消除）。
 * 集合 ClassicyPixelArt 像素画：左侧是应用自带 glyph 网格与 Platinum 注册的
 * 像素 system art（controlStrip* / popUpSlider*），右侧检视器整数倍放大预览、
 * 展示 rows 源码并可复制；工具栏的 Refresh 按钮即「按钮 + aria-label +
 * ClassicyPixelArt」的用法示例。
 */
export function PixArtApp() {
  const [selection, setSelection] = useState<Selection>({ kind: 'glyph', id: GLYPHS[0]?.id ?? 'refresh' });
  const [zoom, setZoom] = useState<number>(4);
  const [showSystemArt, setShowSystemArt] = useState(true);
  const [notice, setNotice] = useState('Ready');

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);

  const selectedGlyph: PixelGlyph | null =
    selection.kind === 'glyph' ? (GLYPHS.find((glyph) => glyph.id === selection.id) ?? null) : null;
  const selectedKey: ClassicySystemArtKey =
    selection.kind === 'system' ? selection.key : (SYSTEM_ART_KEYS[0] ?? 'controlStripTab');
  // ClassicyPixelArt 输出的 SVG 是 aria-hidden 装饰：这里把当前选中的 system art 键
  // 解码成 rows 给检视器展示源码。钩子必须无条件调用（React 规则），glyph 选中时该值不使用。
  const systemRows = useClassicyPixelArtRows(selectedKey);

  const previewRows: ClassicyPixelArtRows = selectedGlyph?.rows ?? systemRows;

  const refreshDemo = useCallback(() => setNotice('Glyphs refreshed'), []);

  const selectGlyph = useCallback((id: string) => setSelection({ kind: 'glyph', id }), []);
  const selectSystem = useCallback(
    (key: ClassicySystemArtKey) => setSelection({ kind: 'system', key }),
    []
  );

  const copyRows = useCallback(async () => {
    const rows = selectedGlyph?.rows ?? systemRows;
    if (!rows || rows.length === 0) {
      setNotice('Nothing to copy');
      return;
    }
    // 复制成可直接粘贴进代码的 TS 数组字面量片段
    const text = rows.map((row) => `  "${row}",`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setNotice('Rows copied to clipboard');
    } catch {
      setNotice('Clipboard unavailable');
    }
  }, [selectedGlyph, systemRows]);

  const appMenu = useMemo<ClassicyMenuItem[]>(
    () => [
      {
        id: 'pixart-menu',
        title: APP_NAME,
        menuChildren: [aboutMenuItem, { id: 'spacer' }, quitMenuItem(APP_ID, APP_NAME, ICON)],
      },
      {
        id: 'pixart-view',
        title: 'View',
        menuChildren: [
          { id: 'px-m-refresh', title: 'Refresh', keyboardShortcut: '⌘R', checked: false, onClickFunc: refreshDemo },
          { id: 'spacer' },
          {
            id: 'px-m-system-art',
            title: 'Show System Art',
            checked: showSystemArt,
            onClickFunc: () => setShowSystemArt((v) => !v),
          },
        ],
      },
    ],
    [aboutMenuItem, refreshDemo, showSystemArt]
  );

  const width = previewRows[0]?.length ?? 0;
  const height = previewRows.length;

  return (
    <ClassicyApp id={APP_ID} name={APP_NAME} icon={ICON} defaultWindow={MAIN_WIN_ID}>
      <ClassicyWindow
        id={MAIN_WIN_ID}
        title={APP_NAME}
        icon={ICON}
        appId={APP_ID}
        scrollable={false}
        resizable
        zoomable
        collapsable
        closable
        initialSize={[920, 620]}
        initialPosition={['center', 'center']}
        minimumSize={[760, 520]}
        appMenu={appMenu}
      >
        <div
          className="pt-px"
          style={{ '--pt-px-mono': withCjkFallback('Consolas, var(--pt-mono-font)') } as CSSProperties}
        >
          <div className="pt-px-toolbar">
            <span className="pt-px-toolbar-title">Pixel Art Glyphs</span>
            <span className="pt-px-spacer" />
            <button
              type="button"
              className="pt-px-btn"
              aria-label="Refresh"
              title="Refresh — ClassicyPixelArt glyph 用法示例"
              onClick={refreshDemo}
            >
              <ClassicyPixelArt rows={REFRESH_ROWS} />
            </button>
          </div>

          <div className="pt-px-body">
            <div className="pt-px-gallery">
              <div className="pt-px-grid">
                {GLYPHS.map((glyph) => (
                  <button
                    key={glyph.id}
                    type="button"
                    className="pt-px-cell"
                    aria-pressed={selectedGlyph?.id === glyph.id}
                    onClick={() => selectGlyph(glyph.id)}
                  >
                    <span className="pt-px-cell-art">
                      <ClassicyPixelArt rows={glyph.rows} />
                    </span>
                    <span className="pt-px-cell-name">{glyph.name}</span>
                  </button>
                ))}
              </div>

              {showSystemArt && (
                <section className="pt-px-sysart">
                  <div className="pt-px-sysart-title">System Art — Appearance Package 像素 art 键</div>
                  <div className="pt-px-grid">
                    {SYSTEM_ART_KEYS.map((key) => (
                      <button
                        key={key}
                        type="button"
                        className="pt-px-cell"
                        aria-pressed={selection.kind === 'system' && selection.key === key}
                        onClick={() => selectSystem(key)}
                      >
                        <span className="pt-px-cell-art">
                          <ClassicyPixelArt art={key} />
                        </span>
                        <span className="pt-px-cell-name pt-px-cell-key">{key}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>

            <aside className="pt-px-inspector">
              <div className="pt-px-inspector-head">
                <span>Preview</span>
                <div className="pt-px-zoom" role="group" aria-label="Preview zoom">
                  {ZOOMS.map((z) => (
                    <button
                      key={z}
                      type="button"
                      className="pt-px-zoom-btn"
                      aria-pressed={zoom === z}
                      onClick={() => setZoom(z)}
                    >
                      ×{z}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-px-preview">
                {width > 0 && height > 0 ? (
                  <div
                    className="pt-px-preview-frame"
                    style={{ width: width * zoom, height: height * zoom }}
                  >
                    <div className="pt-px-preview-scale" style={{ transform: `scale(${zoom})` }}>
                      {selectedGlyph ? (
                        <ClassicyPixelArt rows={selectedGlyph.rows} />
                      ) : (
                        <ClassicyPixelArt art={selectedKey} />
                      )}
                    </div>
                  </div>
                ) : (
                  <span className="pt-px-preview-empty">
                    No pixel art for “{selectedKey}” under the active package
                  </span>
                )}
              </div>

              <div className="pt-px-meta">
                <span className="pt-px-size">
                  {width} × {height} px
                </span>
                <button
                  type="button"
                  className="pt-px-btn"
                  onClick={() => void copyRows()}
                  disabled={height === 0}
                >
                  Copy Rows
                </button>
              </div>

              <pre className="pt-px-source">{previewRows.join('\n')}</pre>
            </aside>
          </div>

          <footer className="pt-px-status">
            <span>{notice}</span>
            <span className="pt-px-spacer" />
            <span>
              {GLYPHS.length} glyphs · {SYSTEM_ART_KEYS.length} system art keys
            </span>
          </footer>
        </div>
      </ClassicyWindow>

      {aboutWindow}
    </ClassicyApp>
  );
}
