// Camera（服务端 Linux V4L2 采集）：实时取景 + 拍照 / 录像 + 相册回放/删除 + 设置。
// 取景画面由 <img> 原生渲染 MJPEG（multipart/x-mixed-replace）；前端不逐帧绘制。
// 进入时仅当 Camera 应用窗口处于打开态才拉取状态并挂载流，关闭窗口立即断开预览流。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ClassicyAlert,
  ClassicyApp,
  ClassicyWindow,
  dispatch,
  useAppManager,
  useClassicyAboutMenu,
  useClassicyHelpMenu,
} from '@classicy/classicy';
import type { ClassicyMenuItem } from '@classicy/classicy';
import {
  CameraError,
  Unauthorized,
  deleteCameraFile,
  fetchCameraAlbum,
  fetchCameraStatus,
  startCameraRecording,
  stopCameraRecording,
  takeCameraPhoto,
  type CameraItem,
  type CameraRecordingInfo,
  type CameraStatus,
} from '../../api';
import { useAppOpen } from '../../common/hooks/useAppOpen';
import { quitMenuItem } from '../../utils/quitMenuItem';
import { AlbumPanel } from './components/AlbumPanel';
import { CameraHelpWindow } from './components/CameraHelpWindow';
import { CameraSettingsWindow } from './components/CameraSettingsWindow';
import { Viewfinder } from './components/Viewfinder';
import { APP_ID, APP_NAME, ICON, MAIN_WIN_ID, type AlbumKind, type CameraAlert, type CameraMode } from './lib';
import './styles.css';

/** 首次拉取状态连续失败达到该次数后才展示错误覆盖层（之前保持启动中并快速自动重试） */
const STATUS_ERROR_THRESHOLD = 3;

/** 应用：Camera（实时预览 / 拍照 / 录像 / 相册） */
export function CameraApp({ onLogout }: { onLogout?: () => void }) {
  const open = useAppOpen(APP_ID);
  // 主窗口被关闭（应用可能仍在运行列表）同样视为不可见：停止拉流并收尾录像
  const mainWindowClosed = useAppManager((s) => {
    const app = s.System.Manager.Applications.apps[APP_ID];
    if (!app?.open) return true;
    const w = app.windows?.[MAIN_WIN_ID];
    return w ? Boolean(w.closed) : false;
  });
  const active = open && !mainWindowClosed;
  const handleLogout = useCallback(() => onLogout?.(), [onLogout]);

  const [status, setStatus] = useState<CameraStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [mode, setMode] = useState<CameraMode>('photo');
  const [busy, setBusy] = useState<'photo' | 'record' | null>(null);
  const [flash, setFlash] = useState(false);
  const [lastItem, setLastItem] = useState<CameraItem | null>(null);
  const [albumOpen, setAlbumOpen] = useState(false);
  const [albumKind, setAlbumKind] = useState<AlbumKind>('photo');
  const [albumItems, setAlbumItems] = useState<CameraItem[]>([]);
  const [albumLoading, setAlbumLoading] = useState(false);
  const [albumError, setAlbumError] = useState('');
  const [selected, setSelected] = useState<CameraItem | null>(null);
  const [recInfo, setRecInfo] = useState<CameraRecordingInfo | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [streamNonce, setStreamNonce] = useState(0);
  const [streamReady, setStreamReady] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [alert, setAlert] = useState<CameraAlert | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  /** 状态请求序号：只应用最新一次响应，避免慢轮询覆盖刚完成的操作结果 */
  const seqRef = useRef(0);
  const flashTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const statusRetryTimerRef = useRef<number | null>(null);
  const statusFailRef = useRef(0);
  const statusLoadedRef = useRef(false);
  const refreshStatusRef = useRef<((refreshProbe?: boolean) => Promise<CameraStatus | null>) | null>(null);
  const recRef = useRef<CameraRecordingInfo | null>(null);
  recRef.current = recInfo;

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);

  const showError = useCallback((label: string, e: unknown) => {
    const message = e instanceof Error ? e.message : String(e);
    setAlert({
      alertType: 'stop',
      label,
      message,
      buttons: [{ id: 'ok', label: 'OK', role: 'default' }],
    });
  }, []);

  /* ---------- 状态轮询（仅主窗口可见时） ---------- */

  const refreshStatus = useCallback(
    async (refreshProbe = false): Promise<CameraStatus | null> => {
      const seq = ++seqRef.current;
      try {
        const s = await fetchCameraStatus(refreshProbe);
        if (seq !== seqRef.current) return null;
        statusFailRef.current = 0;
        statusLoadedRef.current = true;
        setStatus(s);
        setStatusError('');
        setRecInfo(s.recording);
        return s;
      } catch (e) {
        if (seq !== seqRef.current) return null;
        if (e instanceof Unauthorized) {
          handleLogout();
          return null;
        }
        statusFailRef.current += 1;
        const failures = statusFailRef.current;
        // 首次打开时的偶发失败（网络抖动 / 服务端探测超时）保持「Starting Camera…」并快速重试，
        // 连续多次失败才展示错误覆盖层；轮询仍在继续，恢复后会自动出图。
        if (failures >= STATUS_ERROR_THRESHOLD) {
          setStatusError(e instanceof Error ? e.message : String(e));
        } else if (!statusLoadedRef.current) {
          const delay = 300 * failures;
          if (statusRetryTimerRef.current !== null) window.clearTimeout(statusRetryTimerRef.current);
          statusRetryTimerRef.current = window.setTimeout(() => {
            statusRetryTimerRef.current = null;
            void refreshStatusRef.current?.(false);
          }, delay);
        }
        return null;
      }
    },
    [handleLogout]
  );
  refreshStatusRef.current = refreshStatus;

  const refreshAlbum = useCallback(async () => {
    setAlbumLoading(true);
    try {
      const { items } = await fetchCameraAlbum();
      setAlbumItems(items);
      setAlbumError('');
      setLastItem((cur) => cur ?? items[0] ?? null);
      setSelected((cur) =>
        cur ? items.find((i) => i.kind === cur.kind && i.name === cur.name) ?? null : null
      );
    } catch (e) {
      if (e instanceof Unauthorized) {
        handleLogout();
        return;
      }
      setAlbumError(e instanceof Error ? e.message : String(e));
    } finally {
      setAlbumLoading(false);
    }
  }, [handleLogout]);

  const stopActiveRecording = useCallback(() => {
    if (!recRef.current) return;
    recRef.current = null;
    setRecInfo(null);
    void stopCameraRecording()
      .then((r) => {
        if (r.item) setLastItem(r.item);
      })
      .catch(() => {});
  }, []);

  // 打开事件：拉状态与最近缩略图并开始轮询；关闭时清空状态与子窗口
  useEffect(() => {
    if (!active) {
      setStatus(null);
      setStatusError('');
      setRecInfo(null);
      setBusy(null);
      setAlbumOpen(false);
      setSelected(null);
      setSettingsOpen(false);
      setHelpOpen(false);
      setReconnecting(false);
      setStreamReady(false);
      setFlash(false);
      statusFailRef.current = 0;
      statusLoadedRef.current = false;
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (statusRetryTimerRef.current !== null) {
        window.clearTimeout(statusRetryTimerRef.current);
        statusRetryTimerRef.current = null;
      }
      return;
    }
    setStreamNonce((n) => n + 1);
    setStreamReady(false);
    setReconnecting(false);
    reconnectAttemptRef.current = 0;
    statusFailRef.current = 0;
    statusLoadedRef.current = false;
    void refreshStatus();
    void refreshAlbum();
    const id = window.setInterval(() => {
      void refreshStatus();
    }, 3000);
    return () => window.clearInterval(id);
  }, [active, refreshStatus, refreshAlbum]);

  // 窗口关闭 / 退出应用：录像中先收尾保存（预览随 <img> 卸载断开，服务端空闲后释放摄像头）
  useEffect(() => {
    if (active) return;
    stopActiveRecording();
  }, [active, stopActiveRecording]);

  // 组件卸载兜底：清计时器并停止仍在进行的录像
  useEffect(
    () => () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
      if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
      if (statusRetryTimerRef.current !== null) window.clearTimeout(statusRetryTimerRef.current);
      if (recRef.current) {
        recRef.current = null;
        void stopCameraRecording().catch(() => {});
      }
    },
    []
  );

  // 录像计时显示（每 0.5s 由服务端 startedAt 计算，避免漂移）
  useEffect(() => {
    if (!recInfo) {
      setElapsedMs(0);
      return;
    }
    const update = () => setElapsedMs(Math.max(0, Date.now() - recInfo.startedAt));
    update();
    const id = window.setInterval(update, 500);
    return () => window.clearInterval(id);
  }, [recInfo]);

  /* ---------- 预览流重连 ---------- */

  const handleStreamError = useCallback(() => {
    setStreamReady(false);
    setReconnecting(true);
    const attempt = reconnectAttemptRef.current++;
    // 首次重连从 300ms 起（摄像头预热/短暂占用时快速恢复），退避上限 4s
    const delay = Math.min(4000, 300 * Math.pow(2, Math.min(attempt, 4)));
    if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = window.setTimeout(() => {
      reconnectTimerRef.current = null;
      setStreamNonce((n) => n + 1);
    }, delay);
    void refreshStatus();
  }, [refreshStatus]);

  const handleStreamLoad = useCallback(() => {
    setStreamReady(true);
    setReconnecting(false);
    reconnectAttemptRef.current = 0;
  }, []);

  /* ---------- 快门：拍照 / 开始或停止录像 ---------- */

  const triggerFlash = useCallback(() => {
    setFlash(true);
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => {
      flashTimerRef.current = null;
      setFlash(false);
    }, 140);
  }, []);

  const handleShutter = useCallback(async () => {
    if (busy) return;
    if (mode === 'photo') {
      if (recInfo) return;
      setBusy('photo');
      triggerFlash();
      try {
        const r = await takeCameraPhoto();
        setLastItem(r.item);
        if (albumOpen) void refreshAlbum();
        void refreshStatus();
      } catch (e) {
        if (e instanceof Unauthorized) {
          handleLogout();
          return;
        }
        if (e instanceof CameraError && e.code === 'RECORDING') {
          setMode('video');
          void refreshStatus();
        } else {
          showError('Photo Failed', e);
          void refreshStatus();
        }
      } finally {
        setBusy(null);
      }
      return;
    }

    // Video 模式
    setBusy('record');
    try {
      if (recInfo) {
        const r = await stopCameraRecording();
        setRecInfo(null);
        if (r.item) {
          setLastItem(r.item);
          if (albumOpen) void refreshAlbum();
        }
        void refreshStatus();
      } else {
        const r = await startCameraRecording();
        setRecInfo({ name: r.name, startedAt: r.startedAt, maxSeconds: r.maxSeconds });
        void refreshStatus();
      }
    } catch (e) {
      if (e instanceof Unauthorized) {
        handleLogout();
        return;
      }
      showError(recInfo ? 'Stop Recording Failed' : 'Recording Failed', e);
      void refreshStatus();
    } finally {
      setBusy(null);
    }
  }, [
    busy,
    mode,
    recInfo,
    albumOpen,
    refreshAlbum,
    refreshStatus,
    showError,
    triggerFlash,
    handleLogout,
  ]);

  const handleModeChange = useCallback(
    (next: CameraMode) => {
      if (recInfo || busy !== null) return;
      setMode(next);
    },
    [recInfo, busy]
  );

  /* ---------- 相册 ---------- */

  const openAlbum = useCallback(() => {
    setAlbumOpen(true);
    setSelected(null);
    void refreshAlbum();
  }, [refreshAlbum]);

  const closeAlbum = useCallback(() => {
    setAlbumOpen(false);
    setSelected(null);
  }, []);

  const changeAlbumKind = useCallback((kind: AlbumKind) => {
    setAlbumKind(kind);
  }, []);

  const confirmDelete = useCallback(
    async (item: CameraItem) => {
      try {
        await deleteCameraFile(item.kind, item.name);
        if (lastItem && lastItem.kind === item.kind && lastItem.name === item.name) setLastItem(null);
        setSelected(null);
        await refreshAlbum();
      } catch (e) {
        if (e instanceof Unauthorized) {
          handleLogout();
          return;
        }
        showError('Delete Failed', e);
      }
    },
    [lastItem, refreshAlbum, showError, handleLogout]
  );

  const requestDelete = useCallback(
    (item: CameraItem) => {
      setAlert({
        alertType: 'caution',
        label: 'Delete File',
        message: `Delete “${item.name}”? This cannot be undone.`,
        defaultButtonId: 'cancel',
        buttons: [
          { id: 'cancel', label: 'Cancel', role: 'cancel' },
          { id: 'ok', label: 'Delete', role: 'normal', onClick: () => void confirmDelete(item) },
        ],
      });
    },
    [confirmDelete]
  );

  /* ---------- 菜单 ---------- */

  const closeWindow = useCallback(() => {
    dispatch({ type: 'ClassicyWindowClose', app: { id: APP_ID }, window: { id: MAIN_WIN_ID } });
  }, []);
  const openSettings = useCallback(() => setSettingsOpen(true), []);
  const openHelp = useCallback(() => setHelpOpen(true), []);

  const helpItems = useMemo<ClassicyMenuItem[]>(
    () => [{ id: 'cam-m-help', title: 'Camera Help…', onClickFunc: openHelp }],
    [openHelp]
  );
  useClassicyHelpMenu(APP_ID, helpItems);

  const captureReady =
    !!status &&
    status.enabled &&
    status.supported &&
    status.ffmpeg.available &&
    status.devices.length > 0;
  const isRecording = !!recInfo;
  const canShutter = captureReady && busy === null && (mode === 'video' || !isRecording);

  const appMenu = useMemo(
    () => [
      {
        id: 'cam-menu',
        title: APP_NAME,
        menuChildren: [
          aboutMenuItem,
          { id: 'spacer' },
          {
            id: 'cam-m-settings',
            title: 'Settings…',
            keyboardShortcut: '⌘,',
            onClickFunc: openSettings,
          },
          { id: 'spacer' },
          quitMenuItem(APP_ID, APP_NAME, ICON),
        ],
      },
      {
        id: 'cam-file',
        title: 'File',
        menuChildren: [
          {
            id: 'cam-m-take-photo',
            title: 'Take Photo',
            keyboardShortcut: '⌘P',
            disabled: !captureReady || busy !== null || mode !== 'photo' || isRecording,
            onClickFunc: () => void handleShutter(),
          },
          {
            id: 'cam-m-record',
            title: isRecording ? 'Stop Recording' : 'Start Recording',
            keyboardShortcut: '⌘R',
            disabled: !captureReady || busy !== null || (!isRecording && mode !== 'video'),
            onClickFunc: () => void handleShutter(),
          },
          { id: 'spacer' },
          {
            id: 'cam-m-album',
            title: 'Open Album…',
            keyboardShortcut: '⌘L',
            onClickFunc: openAlbum,
          },
          { id: 'spacer' },
          { id: 'cam-m-close', title: 'Close Window', keyboardShortcut: '⌘W', onClickFunc: closeWindow },
        ],
      },
      {
        id: 'cam-view',
        title: 'View',
        menuChildren: [
          {
            id: 'cam-m-photo-mode',
            title: 'Photo Mode',
            checked: mode === 'photo',
            disabled: isRecording || busy !== null,
            onClickFunc: () => handleModeChange('photo'),
          },
          {
            id: 'cam-m-video-mode',
            title: 'Video Mode',
            checked: mode === 'video',
            disabled: isRecording || busy !== null,
            onClickFunc: () => handleModeChange('video'),
          },
        ],
      },
    ],
    [
      aboutMenuItem,
      openSettings,
      captureReady,
      busy,
      mode,
      isRecording,
      handleShutter,
      openAlbum,
      closeWindow,
      handleModeChange,
    ]
  );

  const albumItemsForKind = useMemo(
    () => albumItems.filter((i) => i.kind === albumKind),
    [albumItems, albumKind]
  );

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
        initialSize={[720, 640]}
        initialPosition={['center', 'center']}
        minimumSize={[480, 520]}
        appMenu={appMenu}
        onCloseFunc={() => stopActiveRecording()}
      >
        <div className="pt-cam">
          <Viewfinder
            active={active}
            status={status}
            statusError={statusError}
            mode={mode}
            recording={isRecording}
            elapsedMs={elapsedMs}
            flash={flash}
            busy={busy}
            streamNonce={streamNonce}
            streamReady={streamReady}
            reconnecting={reconnecting}
            lastItem={lastItem}
            canShutter={canShutter}
            onShutter={() => void handleShutter()}
            onModeChange={handleModeChange}
            onOpenAlbum={openAlbum}
            onRetry={() => void refreshStatus(true)}
            onStreamError={handleStreamError}
            onStreamLoad={handleStreamLoad}
          />
          {albumOpen && (
            <AlbumPanel
              items={albumItemsForKind}
              kind={albumKind}
              loading={albumLoading}
              error={albumError}
              selected={selected}
              onKindChange={changeAlbumKind}
              onSelect={setSelected}
              onRefresh={() => void refreshAlbum()}
              onDelete={requestDelete}
              onClose={closeAlbum}
            />
          )}
        </div>
      </ClassicyWindow>

      {helpOpen && <CameraHelpWindow onClose={() => setHelpOpen(false)} />}

      {settingsOpen && (
        <CameraSettingsWindow
          onClose={() => setSettingsOpen(false)}
          onSaved={() => void refreshStatus(true)}
          onLogout={handleLogout}
        />
      )}

      {alert && (
        <ClassicyAlert
          appId={APP_ID}
          alertType={alert.alertType}
          label={alert.label}
          message={alert.message}
          defaultButtonId={alert.defaultButtonId}
          buttons={alert.buttons}
          onClose={() => setAlert(null)}
        />
      )}
      {aboutWindow}
    </ClassicyApp>
  );
}
