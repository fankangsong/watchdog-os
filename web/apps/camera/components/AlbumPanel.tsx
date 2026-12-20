// 相册覆盖层：照片/视频网格、全屏查看/播放、删除入口（确认由父级 ClassicyAlert 负责）。
import { Close, Refresh, Trash, Video } from 'pixelarticons/react';
import { PixelArtIcon } from '../../../ui/icons/pixelart';
import type { CameraItem } from '../../../api';
import { fmtBytes } from '../../../utils/format';
import { fmtDate, type AlbumKind } from '../lib';

interface AlbumPanelProps {
  items: CameraItem[];
  kind: AlbumKind;
  loading: boolean;
  error: string;
  selected: CameraItem | null;
  onKindChange: (kind: AlbumKind) => void;
  onSelect: (item: CameraItem | null) => void;
  onRefresh: () => void;
  onDelete: (item: CameraItem) => void;
  onClose: () => void;
}

export function AlbumPanel({
  items,
  kind,
  loading,
  error,
  selected,
  onKindChange,
  onSelect,
  onRefresh,
  onDelete,
  onClose,
}: AlbumPanelProps) {
  return (
    <div className="pt-cam-album" role="dialog" aria-label="Album">
      <div className="pt-cam-album-head">
        {selected ? (
          <>
            <button type="button" className="pt-cam-btn" onClick={() => onSelect(null)}>
              Back
            </button>
            <span className="pt-cam-album-title" title={selected.name}>
              {selected.name}
            </span>
          </>
        ) : (
          <>
            <span className="pt-cam-album-title">Album</span>
            <div className="pt-cam-modes" role="tablist" aria-label="Album Kind">
              {(['photo', 'video'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={kind === k}
                  className={`pt-cam-mode${kind === k ? ' pt-cam-mode-on' : ''}`}
                  onClick={() => {
                    onSelect(null);
                    onKindChange(k);
                  }}
                >
                  {k === 'photo' ? 'Photos' : 'Videos'}
                </button>
              ))}
            </div>
          </>
        )}
        <span className="pt-cam-album-sp" />
        {!selected && (
          <button
            type="button"
            className="pt-cam-icon-btn"
            onClick={onRefresh}
            aria-label="Refresh Album"
            title="Refresh"
          >
            <PixelArtIcon icon={Refresh} size={24} />
          </button>
        )}
        <button type="button" className="pt-cam-icon-btn" onClick={onClose} aria-label="Close Album" title="Close">
          <PixelArtIcon icon={Close} size={24} />
        </button>
      </div>

      {selected ? (
        <div className="pt-cam-detail">
          <div className="pt-cam-detail-media">
            {selected.kind === 'photo' ? (
              <img src={selected.url} alt={selected.name} draggable={false} />
            ) : (
              <video className="pt-cam-player" controls preload="metadata" src={selected.url} />
            )}
          </div>
          <div className="pt-cam-detail-meta">
            <span className="pt-cam-detail-name">{selected.name}</span>
            <span className="pt-cam-detail-sub">
              {selected.kind === 'photo' ? 'Photo' : 'Video'} · {fmtBytes(selected.size)} · {fmtDate(selected.mtime)}
            </span>
          </div>
          <div className="pt-cam-detail-actions">
            <button type="button" className="pt-cam-btn" onClick={() => onDelete(selected)}>
              <PixelArtIcon icon={Trash} size={24} />
              Delete
            </button>
            <button type="button" className="pt-cam-btn" onClick={() => onSelect(null)}>
              Close
            </button>
          </div>
        </div>
      ) : (
        <div className="pt-cam-album-body">
          {error ? (
            <div className="pt-cam-album-empty">
              <div className="pt-cam-overlay-text">{error}</div>
              <button type="button" className="pt-cam-btn" onClick={onRefresh}>
                Retry
              </button>
            </div>
          ) : loading && items.length === 0 ? (
            <div className="pt-cam-album-empty">Loading…</div>
          ) : items.length === 0 ? (
            <div className="pt-cam-album-empty">
              {kind === 'photo' ? 'No photos yet.' : 'No videos yet.'}
            </div>
          ) : (
            <div className="pt-cam-grid">
              {items.map((item) => (
                <button
                  key={`${item.kind}:${item.name}`}
                  type="button"
                  className="pt-cam-cell"
                  onClick={() => onSelect(item)}
                >
                  {item.kind === 'photo' ? (
                    <img src={item.url} alt={item.name} loading="lazy" draggable={false} />
                  ) : (
                    <span className="pt-cam-cell-video">
                      <PixelArtIcon icon={Video} size={48} />
                    </span>
                  )}
                  <span className="pt-cam-cell-name" title={item.name}>
                    {item.name}
                  </span>
                  <span className="pt-cam-cell-sub">{fmtBytes(item.size)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
