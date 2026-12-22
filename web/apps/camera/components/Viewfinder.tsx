// 取景器 + 底部控制条：实时 MJPEG <img>、REC/设备覆盖层、空态与快门/模式切换。
import { Camera, Image, Video } from 'pixelarticons/react';
import { PixelArtIcon } from '../../../ui/icons/pixelart';
import { cameraStreamUrl, type CameraItem, type CameraStatus } from '../../../api';
import { fmtDuration, type CameraMode } from '../lib';

interface ViewfinderProps {
  active: boolean;
  status: CameraStatus | null;
  statusError: string;
  mode: CameraMode;
  recording: boolean;
  elapsedMs: number;
  flash: boolean;
  busy: 'photo' | 'record' | null;
  streamNonce: number;
  /** 首帧已渲染：false 时覆盖「Starting Camera…」，避免启动阶段只看到黑屏 */
  streamReady: boolean;
  reconnecting: boolean;
  lastItem: CameraItem | null;
  canShutter: boolean;
  onShutter: () => void;
  onModeChange: (mode: CameraMode) => void;
  onOpenAlbum: () => void;
  onRetry: () => void;
  onStreamError: () => void;
  onStreamLoad: () => void;
}

type BlockReason = 'inactive' | 'loading' | 'boot-error' | 'disabled' | 'unsupported' | 'no-ffmpeg' | 'no-device' | null;

function blockReasonFor(
  active: boolean,
  status: CameraStatus | null,
  statusError: string
): BlockReason {
  if (!active) return 'inactive';
  if (!status) return statusError ? 'boot-error' : 'loading';
  if (!status.enabled) return 'disabled';
  if (!status.supported) return 'unsupported';
  if (!status.ffmpeg.available) return 'no-ffmpeg';
  if (status.devices.length === 0) return 'no-device';
  return null;
}

export function Viewfinder({
  active,
  status,
  statusError,
  mode,
  recording,
  elapsedMs,
  flash,
  busy,
  streamNonce,
  streamReady,
  reconnecting,
  lastItem,
  canShutter,
  onShutter,
  onModeChange,
  onOpenAlbum,
  onRetry,
  onStreamError,
  onStreamLoad,
}: ViewfinderProps) {
  const reason = blockReasonFor(active, status, statusError);
  const showVideo = reason === null;
  const showStarting = showVideo && !streamReady;
  const busyBanner = showVideo && /busy/i.test(status?.error || '');
  const deviceName =
    status && status.devices.length > 0
      ? status.devices.find((d) => d.path === status.device)?.name || status.device
      : status?.device || '';
  const shutterLabel =
    mode === 'photo' ? 'Take Photo' : recording ? 'Stop Recording' : 'Start Recording';

  return (
    <div className="pt-cam-stage">
      <div className="pt-cam-frame">
        {showVideo && (
          <img
            key={streamNonce}
            className="pt-cam-view"
            src={cameraStreamUrl(streamNonce)}
            alt=""
            draggable={false}
            onError={onStreamError}
            onLoad={onStreamLoad}
          />
        )}

        {reason && (
          <div className="pt-cam-overlay" role="status">
            {reason === 'inactive' ? null : reason === 'loading' ? (
              <>
                <PixelArtIcon icon={Camera} size={48} />
                <div className="pt-cam-overlay-title">Starting Camera…</div>
              </>
            ) : reason === 'boot-error' ? (
              <>
                <PixelArtIcon icon={Camera} size={48} />
                <div className="pt-cam-overlay-title">Camera Unavailable</div>
                <div className="pt-cam-overlay-text">{statusError}</div>
                <div className="pt-cam-overlay-hint">Retrying automatically…</div>
                <button type="button" className="pt-cam-btn" onClick={onRetry}>
                  Retry
                </button>
              </>
            ) : reason === 'disabled' ? (
              <>
                <PixelArtIcon icon={Camera} size={48} />
                <div className="pt-cam-overlay-text">Camera is disabled in Settings.</div>
              </>
            ) : reason === 'unsupported' ? (
              <>
                <PixelArtIcon icon={Camera} size={48} />
                <div className="pt-cam-overlay-title">Not Supported on This Server</div>
                <div className="pt-cam-overlay-text">
                  Camera requires a Linux server with a V4L2 camera (not supported on Windows).
                </div>
              </>
            ) : reason === 'no-ffmpeg' ? (
              <>
                <PixelArtIcon icon={Camera} size={48} />
                <div className="pt-cam-overlay-title">FFmpeg Not Found</div>
                <div className="pt-cam-overlay-text">
                  FFmpeg is not available on the server.
                  {status?.ffmpeg.error ? ` ${status.ffmpeg.error}` : ''}
                </div>
                <div className="pt-cam-overlay-hint">
                  Install ffmpeg or set FFmpeg Binary in Settings, then retry.
                </div>
                <button type="button" className="pt-cam-btn" onClick={onRetry}>
                  Retry
                </button>
              </>
            ) : (
              <>
                <PixelArtIcon icon={Camera} size={48} />
                <div className="pt-cam-overlay-title">No Camera Detected</div>
                <div className="pt-cam-overlay-text">No camera detected on the server.</div>
                <button type="button" className="pt-cam-btn" onClick={onRetry}>
                  Refresh
                </button>
              </>
            )}
          </div>
        )}

        {showStarting && (
          <div className="pt-cam-overlay" role="status">
            <PixelArtIcon icon={Camera} size={48} />
            <div className="pt-cam-overlay-title">{reconnecting ? 'Reconnecting…' : 'Starting Camera…'}</div>
            {busyBanner && <div className="pt-cam-overlay-text">Camera is busy — retrying…</div>}
          </div>
        )}

        {showVideo && recording && (
          <div className="pt-cam-rec" role="status">
            <span className="pt-cam-rec-dot" aria-hidden="true" />
            REC {fmtDuration(elapsedMs)}
          </div>
        )}
        {showVideo && !recording && status && (
          <div className="pt-cam-device" title={deviceName}>
            {deviceName} · {status.preview.width}×{status.preview.height}
          </div>
        )}
        {showVideo && streamReady && reconnecting && <div className="pt-cam-banner">Reconnecting…</div>}
        {showVideo && streamReady && !reconnecting && busyBanner && (
          <div className="pt-cam-banner">Camera is busy — retrying…</div>
        )}
        {flash && <div className="pt-cam-flash" aria-hidden="true" />}
      </div>

      <div className="pt-cam-controls">
        <button type="button" className="pt-cam-thumb" onClick={onOpenAlbum} aria-label="Open Album" title="Album">
          {lastItem ? (
            lastItem.kind === 'photo' ? (
              <img src={lastItem.url} alt="" draggable={false} />
            ) : (
              <PixelArtIcon icon={Video} size={24} />
            )
          ) : (
            <PixelArtIcon icon={Image} size={24} />
          )}
        </button>

        <div className="pt-cam-modes" role="tablist" aria-label="Camera Mode">
          {(['photo', 'video'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              className={`pt-cam-mode${mode === m ? ' pt-cam-mode-on' : ''}`}
              disabled={recording || busy !== null}
              onClick={() => onModeChange(m)}
            >
              {m === 'photo' ? 'Photo' : 'Video'}
            </button>
          ))}
        </div>

        <button
          type="button"
          className={`pt-cam-shutter${mode === 'video' ? ' pt-cam-shutter-video' : ''}${
            recording ? ' pt-cam-shutter-rec' : ''
          }`}
          aria-label={shutterLabel}
          title={shutterLabel}
          disabled={!canShutter || busy !== null}
          onClick={onShutter}
        >
          <span className="pt-cam-shutter-core" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
