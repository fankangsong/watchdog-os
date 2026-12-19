import { useMemo, useState } from 'react';
import './styles.css';
import '../../ui/icons/styles.css';
import {
  ClassicyApp,
  ClassicyWindow,
  useClassicyAboutMenu,
  type ClassicyMenuItem,
} from '@classicy/classicy';
import { quitMenuItem } from '../../utils/quitMenuItem';
import { IconButton, IconGallery, IconInspector } from '../../ui/icons/components';
import {
  ICON_BY_ID,
  ICON_REGISTRY,
  ICON_SCENARIOS,
  type IconScenario,
} from '../../ui/icons/registry';
import { APP_ID, APP_NAME, ICON } from './lib';

const ZOOM_STEPS = [12, 16, 24, 32, 48, 64, 96, 128] as const;

/** Icons 应用：展示通用图标库，并提供 32/16/12 实物与按钮状态检视 */
export function IconsApp() {
  const [scenario, setScenario] = useState<IconScenario | 'all'>('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(ICON_REGISTRY[0]?.id ?? null);
  const [zoomIndex, setZoomIndex] = useState(5);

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
  const zoomOut = ICON_BY_ID.get('zoom-out');
  const zoomIn = ICON_BY_ID.get('zoom-in');
  const zoom = ZOOM_STEPS[zoomIndex];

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
                  disabled={zoomIndex === 0}
                  onClick={() => setZoomIndex((i) => Math.max(0, i - 1))}
                />
              )}
              <span className="pt-ic-zoom-value">{zoom}px</span>
              {zoomIn && (
                <IconButton
                  entry={zoomIn}
                  kind="toolbar"
                  title="Zoom In"
                  disabled={zoomIndex === ZOOM_STEPS.length - 1}
                  onClick={() => setZoomIndex((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))}
                />
              )}
            </div>
          </div>

          <div className="pt-ic-body">
            <section className="pt-ic-pane" aria-label="Icon gallery">
              <div className="pt-ic-pane-head">
                <b>Gallery</b>
                <span>{entries.length} icons</span>
              </div>
              <div className="pt-ic-gallery-scroll">
                {entries.length > 0 ? (
                  <IconGallery entries={entries} selectedId={selectedId} onSelect={setSelectedId} />
                ) : (
                  <div className="pt-ic-empty">No icons found.</div>
                )}
              </div>
            </section>

            <section className="pt-ic-pane pt-ic-inspector" aria-label="Icon inspector">
              <div className="pt-ic-pane-head">
                <b>Inspector</b>
              </div>
              <IconInspector entry={selected} zoom={zoom} />
            </section>
          </div>
        </div>
      </ClassicyWindow>
      {aboutWindow}
    </ClassicyApp>
  );
}
