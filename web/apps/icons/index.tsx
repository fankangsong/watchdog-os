import { useEffect, useMemo, useState } from 'react';
import './styles.css';
import '../../ui/icons/styles.css';
import {
  ClassicyApp,
  ClassicyWindow,
  useClassicyAboutMenu,
  type ClassicyMenuItem,
} from '@classicy/classicy';
import { quitMenuItem } from '../../utils/quitMenuItem';
import {
  IconButton,
  IconGallery,
  IconInspector,
  PixelArtGallery,
  PixelArtInspector,
} from '../../ui/icons/components';
import {
  PIXEL_ART_STYLE_LABELS,
  PIXEL_ART_ZOOM_STEPS,
  type PixelArtEntry,
  type PixelArtStyle,
} from '../../ui/icons/pixelart';
import {
  ICON_BY_ID,
  ICON_REGISTRY,
  ICON_SCENARIOS,
  type IconScenario,
} from '../../ui/icons/registry';
import { APP_ID, APP_NAME, ICON } from './lib';

const ZOOM_STEPS = [12, 16, 24, 32, 48, 64, 96, 128] as const;
const STYLE_ORDER: PixelArtStyle[] = ['base', 'sharp', 'solid', 'glyph'];

type Library = 'system' | 'pixelarticons';

/** Icons 应用：展示通用图标库与 Pixelarticons，并提供实物尺寸与用法检视 */
export function IconsApp() {
  const [library, setLibrary] = useState<Library>('system');
  const [scenario, setScenario] = useState<IconScenario | 'all'>('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(ICON_REGISTRY[0]?.id ?? null);
  const [zoomIndex, setZoomIndex] = useState(5);
  const [pixelEntries, setPixelEntries] = useState<PixelArtEntry[] | null>(null);
  const [pixelStyle, setPixelStyle] = useState<PixelArtStyle | 'all'>('all');
  const [selectedPixelName, setSelectedPixelName] = useState<string | null>(null);

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);

  const appMenu = useMemo<ClassicyMenuItem[]>(
    () => [
      {
        id: 'icons-menu',
        title: APP_NAME,
        menuChildren: [aboutMenuItem, { id: 'spacer' }, quitMenuItem(APP_ID, APP_NAME, ICON)],
      },
    ],
    [aboutMenuItem]
  );

  const q = query.trim().toLowerCase();
  const entries = useMemo(
    () =>
      ICON_REGISTRY.filter(
        (entry) =>
          (scenario === 'all' || entry.scenario === scenario) &&
          (!q || entry.label.toLowerCase().includes(q) || entry.id.includes(q))
      ),
    [scenario, q]
  );
  const selected = selectedId ? ICON_BY_ID.get(selectedId) ?? null : null;

  // Pixelarticons 数据较大（1036 个 SVG），切到该库时才动态加载
  useEffect(() => {
    if (library !== 'pixelarticons' || pixelEntries) return;
    let cancelled = false;
    import('../../ui/icons/pixelartData').then((mod) => {
      if (!cancelled) setPixelEntries(mod.PIXEL_ART_ENTRIES);
    });
    return () => {
      cancelled = true;
    };
  }, [library, pixelEntries]);

  useEffect(() => {
    if (!pixelEntries || selectedPixelName) return;
    setSelectedPixelName(pixelEntries[0]?.name ?? null);
  }, [pixelEntries, selectedPixelName]);

  const pixelFiltered = useMemo(() => {
    if (!pixelEntries) return [];
    return pixelEntries.filter(
      (entry) =>
        (pixelStyle === 'all' || entry.style === pixelStyle) &&
        (!q || entry.name.includes(q) || entry.component.toLowerCase().includes(q))
    );
  }, [pixelEntries, pixelStyle, q]);

  const selectedPixel = selectedPixelName
    ? pixelEntries?.find((entry) => entry.name === selectedPixelName) ?? null
    : null;

  const zoomOut = ICON_BY_ID.get('zoom-out');
  const zoomIn = ICON_BY_ID.get('zoom-in');
  const zoomSteps = library === 'pixelarticons' ? PIXEL_ART_ZOOM_STEPS : ZOOM_STEPS;
  const zoomIndexClamped = Math.min(zoomIndex, zoomSteps.length - 1);
  const zoom = zoomSteps[zoomIndexClamped];

  const handleLibraryChange = (next: Library) => {
    setLibrary(next);
    setZoomIndex(next === 'pixelarticons' ? 1 : 5);
  };

  return (
    <ClassicyApp id={APP_ID} name={APP_NAME} icon={ICON} defaultWindow="icons-main">
      <ClassicyWindow
        id="icons-main"
        title={APP_NAME}
        icon={ICON}
        appId={APP_ID}
        scrollable={false}
        resizable
        zoomable
        collapsable
        closable
        initialSize={[860, 600]}
        initialPosition={['center', 'center']}
        minimumSize={[640, 480]}
        appMenu={appMenu}
      >
        <div className="pt-ic-app pt-icon-ui">
          <div className="pt-ic-toolbar">
            <label className="pt-ic-field">
              <span>Library</span>
              <select
                value={library}
                aria-label="Icon library"
                onChange={(event) => handleLibraryChange(event.target.value as Library)}
              >
                <option value="system">System Icons</option>
                <option value="pixelarticons">Pixelarticons</option>
              </select>
            </label>
            {library === 'system' ? (
              <label className="pt-ic-field">
                <span>Scenario</span>
                <select
                  value={scenario}
                  aria-label="Icon scenario"
                  onChange={(event) => setScenario(event.target.value as IconScenario | 'all')}
                >
                  <option value="all">All</option>
                  {ICON_SCENARIOS.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="pt-ic-field">
                <span>Style</span>
                <select
                  value={pixelStyle}
                  aria-label="Icon style"
                  onChange={(event) => setPixelStyle(event.target.value as PixelArtStyle | 'all')}
                >
                  <option value="all">All Styles</option>
                  {STYLE_ORDER.map((style) => (
                    <option key={style} value={style}>
                      {PIXEL_ART_STYLE_LABELS[style]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="pt-ic-field pt-ic-search">
              <span>Search</span>
              <input
                type="text"
                value={query}
                placeholder="Search icons"
                aria-label="Search icons"
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>

            <div className="pt-ic-zoom-controls" role="group" aria-label="Preview zoom">
              {zoomOut && (
                <IconButton
                  entry={zoomOut}
                  kind="toolbar"
                  title="Zoom Out"
                  disabled={zoomIndexClamped === 0}
                  onClick={() => setZoomIndex(Math.max(0, zoomIndexClamped - 1))}
                />
              )}
              <span className="pt-ic-zoom-value">{zoom}px</span>
              {zoomIn && (
                <IconButton
                  entry={zoomIn}
                  kind="toolbar"
                  title="Zoom In"
                  disabled={zoomIndexClamped === zoomSteps.length - 1}
                  onClick={() => setZoomIndex(Math.min(zoomSteps.length - 1, zoomIndexClamped + 1))}
                />
              )}
            </div>
          </div>

          <div className="pt-ic-body">
            <section className="pt-ic-pane" aria-label="Icon gallery">
              <div className="pt-ic-pane-head">
                <b>Gallery</b>
                <span>
                  {library === 'system'
                    ? `${entries.length} icons`
                    : pixelEntries
                      ? `${pixelFiltered.length} icons`
                      : 'Loading…'}
                </span>
              </div>
              <div className="pt-ic-gallery-scroll">
                {library === 'system' ? (
                  entries.length > 0 ? (
                    <IconGallery entries={entries} selectedId={selectedId} onSelect={setSelectedId} />
                  ) : (
                    <div className="pt-ic-empty">No icons found.</div>
                  )
                ) : pixelEntries === null ? (
                  <div className="pt-ic-empty">Loading pixelarticons…</div>
                ) : pixelFiltered.length > 0 ? (
                  <PixelArtGallery
                    entries={pixelFiltered}
                    selectedName={selectedPixelName}
                    onSelect={setSelectedPixelName}
                  />
                ) : (
                  <div className="pt-ic-empty">No icons found.</div>
                )}
              </div>
            </section>

            <section className="pt-ic-pane pt-ic-inspector" aria-label="Icon inspector">
              <div className="pt-ic-pane-head">
                <b>Inspector</b>
              </div>
              {library === 'system' ? (
                <IconInspector entry={selected} zoom={zoom} />
              ) : (
                <PixelArtInspector entry={selectedPixel} zoom={zoom} />
              )}
            </section>
          </div>
        </div>
      </ClassicyWindow>
      {aboutWindow}
    </ClassicyApp>
  );
}
