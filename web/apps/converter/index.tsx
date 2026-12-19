// HEIC 转换器（Converter）：启动仅提供 Choose File 按钮，点击后经 converterBridge
// 调起 Files（Finder）选文件模式——用户在 Finder 中双击 .heic/.heif 文件确认，
// Finder 窗口自动关闭回到本窗口，转换结果 JPEG 保存到原文件所在目录。
// 数据源与 Finder 一致（/api/fs/*，Cookie 鉴权）；解码在浏览器端完成：
// heic-to（libheif WASM，动态 import 按需加载 ~2MB chunk），EXIF orientation 经
// exifr 读取后手动应用到 canvas——heic-to 不应用 EXIF 方向，竖拍 iPhone 照片
// （存储横向 + Orientation=6）会整体旋转 90°，必须补偿。
// 零后端改动：读经 /api/fs/raw，写经 /api/fs/upload（既有 50MB 上限与越权防护）。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ClassicyAlert,
  ClassicyApp,
  ClassicyPopUpMenu,
  ClassicyWindow,
  dispatch,
  useClassicyAboutMenu,
  useClassicyHelpMenu,
} from '@classicy/classicy';
import type { ClassicyMenuItem } from '@classicy/classicy';
import { fsUpload, Unauthorized } from '../../api';
import type { FsEntry } from '../../api';
import { quitMenuItem } from '../../utils/quitMenuItem';
import {
  CONVERTER_PICK_EVENT,
  startConverterPick,
} from '../../common/bridges/converterBridge';
import type { ConvAlert, Prefs } from './lib';
import {
  APP_ID,
  APP_NAME,
  ICON,
  MAIN_WIN_ID,
  PREFS_KEY,
  QUALITY_LEVELS,
  convertOne,
  isHeicName,
  joinPath,
  jpgNameFor,
  loadPrefs,
  parentOf,
} from './lib';
import { ConverterFileCard } from './components/ConverterFileCard';
import { ConverterHelpWindow } from './components/ConverterHelpWindow';
import { ConverterLanding } from './components/ConverterLanding';
import { ConverterProgress } from './components/ConverterProgress';
import './styles.css';

/** 应用：启动仅 Choose File 按钮；选中文件后显示文件卡 + Convert（HEIC → JPEG） */
export function ConverterApp({ onLogout }: { onLogout: () => void }) {
  /** 经 Files 选定的待转换文件（null 为空闲/取消） */
  const [picked, setPicked] = useState<FsEntry | null>(null);
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  /** 转换进行中的文件名（null 表示空闲） */
  const [job, setJob] = useState<string | null>(null);
  /** 上传阶段进度百分比；undefined 表示仍在解码（barber pole） */
  const [progress, setProgress] = useState<number | undefined>(undefined);
  /** 上次转换结果摘要（状态栏左区） */
  const [summary, setSummary] = useState<{ text: string; error: boolean } | null>(null);
  const [alert, setAlert] = useState<ConvAlert | null>(null);
  /** 帮助窗口显隐（条件渲染：classicy 0.79 的常驻窗口会在 app 打开时自开并抢焦点，
   *  静态内容无保留状态的必要） */
  const [helpOpen, setHelpOpen] = useState(false);

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);
  /** 取消标志与在途请求中止句柄（Cancel 按钮用） */
  const cancelRef = useRef(false);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const uploadAbortRef = useRef<(() => void) | null>(null);

  const setPref = useCallback(<K extends keyof Prefs>(key: K, value: Prefs[K]) => {
    setPrefs((prev) => {
      const next = { ...prev, [key]: value };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        // 持久化失败不影响本次切换
      }
      return next;
    });
  }, []);

  // 401 只做本地收尾（清会话存储 + 回登录页），**不再**发 /api/logout（见 web/session.ts）
  const handleLogout = useCallback(() => onLogout(), [onLogout]);

  const stopAlert = useCallback((label: string, message: string) => {
    setAlert({ alertType: 'stop', label, message, buttons: [{ id: 'ok', label: 'OK', role: 'default' }] });
  }, []);

  // 消费 Files 的选择结果：entry=确认选择；null=取消（含关窗/Esc）
  useEffect(() => {
    const onPick = (e: Event) => {
      const entry = (e as CustomEvent<{ entry: FsEntry | null }>).detail?.entry ?? null;
      setPicked(entry);
      setSummary(null);
    };
    window.addEventListener(CONVERTER_PICK_EVENT, onPick);
    return () => window.removeEventListener(CONVERTER_PICK_EVENT, onPick);
  }, []);

  /** 调起 Files 选文件（空闲与已选状态均可再次发起，换选文件） */
  const startPick = useCallback(() => {
    startConverterPick();
  }, []);

  const qualityLevel = QUALITY_LEVELS.find((q) => q.value === prefs.quality) ?? QUALITY_LEVELS[0];

  /** 单文件转换 + 保存（overwrite=false 遇同名 409，由 runConvert 转 caution 确认） */
  const runConvert = useCallback(
    async (overwrite: boolean) => {
      if (!picked || job) return;
      cancelRef.current = false;
      setSummary(null);
      setJob(picked.name);
      setProgress(undefined);
      const outName = jpgNameFor(picked.name);
      try {
        const controller = new AbortController();
        fetchAbortRef.current = controller;
        const blob = await convertOne(picked, qualityLevel.quality, controller.signal);
        const file = new File([blob], outName, { type: 'image/jpeg' });
        // 保存到原文件所在目录（覆盖策略由调用方经 alert 确认后决定）。
        // onProgress 一到就从解码的 barber pole 切到确定进度（autoSwitch）。
        const up = fsUpload(parentOf(picked.path), file, overwrite, (loaded, total) => {
          if (total > 0) setProgress(Math.min(100, Math.round((loaded / total) * 100)));
        });
        uploadAbortRef.current = up.abort;
        await up.promise;
        setSummary({ text: `Saved ${joinPath(parentOf(picked.path), outName)}`, error: false });
      } catch (e) {
        if (e instanceof Unauthorized) {
          void handleLogout();
          return;
        }
        const msg = (e as Error).message || String(e);
        if (msg === 'File already exists') {
          setAlert({
            alertType: 'caution',
            label: 'File Exists',
            message: `“${outName}” already exists in the original folder. Overwrite it?`,
            defaultButtonId: 'cancel',
            buttons: [
              { id: 'cancel', label: 'Cancel', role: 'cancel' },
              { id: 'ok', label: 'Overwrite', role: 'normal', onClick: () => void runConvertRef.current?.(true) },
            ],
          });
          return;
        }
        if (cancelRef.current || msg === 'Upload canceled') {
          setSummary({ text: 'Conversion canceled', error: false });
          return;
        }
        // 失败也落到状态栏（左上下文用错误色），不能停在误导性的 Ready
        setSummary({ text: `Conversion failed: ${msg}`, error: true });
        stopAlert('Conversion Failed', msg);
      } finally {
        fetchAbortRef.current = null;
        uploadAbortRef.current = null;
        setJob(null);
        setProgress(undefined);
      }
    },
    [picked, job, qualityLevel.quality, handleLogout, stopAlert]
  );

  // 覆盖确认按钮需要重新触发 runConvert（回调内自引用不便），经 ref 转发最新实例
  const runConvertRef = useRef<(overwrite: boolean) => void>(null);
  useEffect(() => {
    runConvertRef.current = (o) => void runConvert(o);
  }, [runConvert]);

  const cancelJob = useCallback(() => {
    cancelRef.current = true;
    fetchAbortRef.current?.abort();
    uploadAbortRef.current?.();
  }, []);

  const closeWindow = useCallback(() => {
    dispatch({ type: 'ClassicyWindowClose', app: { id: APP_ID }, window: { id: MAIN_WIN_ID } });
  }, []);

  const openHelpWindow = useCallback(() => {
    setHelpOpen(true);
  }, []);

  const canConvert = !!picked && picked.type === 'file' && isHeicName(picked.name);

  // ⌘O 选文件 / ⌘E 转换的兜底绑定：菜单声明由 Classicy 分发器处理，
  // 这里仅在分发器未接管时补位；焦点在输入框时放行，不劫持打字。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 菜单里已声明同名快捷键时，Classicy 的 document 分发器先处理并 preventDefault，
      // 这里跳过，避免一次按键触发两次动作。
      if (e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.altKey) return;
      if (e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        startPick();
      } else if (e.key === 'e' || e.key === 'E') {
        e.preventDefault();
        if (canConvert && !job) runConvertRef.current?.(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [startPick, canConvert, job]);

  // Help 菜单由系统渲染，这里只注册帮助项（items 需保持引用稳定）
  const helpItems = useMemo<ClassicyMenuItem[]>(
    () => [{ id: 'cv-m-help', title: 'Converter Help…', onClickFunc: openHelpWindow }],
    [openHelpWindow]
  );
  useClassicyHelpMenu(APP_ID, helpItems);

  const appMenu = useMemo(
    () => [
      {
        id: 'cv-app',
        title: APP_NAME,
        menuChildren: [aboutMenuItem, { id: 'spacer' }, quitMenuItem(APP_ID, APP_NAME, ICON)],
      },
      {
        id: 'cv-file',
        title: 'File',
        menuChildren: [
          {
            id: 'cv-m-choose',
            title: 'Choose File…',
            keyboardShortcut: '⌘O',
            disabled: !!job,
            onClickFunc: startPick,
          },
          {
            id: 'cv-m-convert',
            title: 'Convert…',
            keyboardShortcut: '⌘E',
            disabled: !canConvert || !!job,
            onClickFunc: () => runConvertRef.current?.(false),
          },
          { id: 'spacer' },
          { id: 'cv-m-close', title: 'Close Window', keyboardShortcut: '⌘W', onClickFunc: closeWindow },
        ],
      },
    ],
    [aboutMenuItem, job, startPick, canConvert, closeWindow]
  );

  // 状态栏左区：转换中 > 上次结果 > 常规提示（规范 §6.1）
  const statusLeft = job
    ? `Converting ${job}…`
    : summary
      ? summary.text
      : picked
        ? 'Ready'
        : 'No file selected';

  return (
    <ClassicyApp id={APP_ID} name={APP_NAME} icon={ICON} defaultWindow={MAIN_WIN_ID}>
      <ClassicyWindow
        id={MAIN_WIN_ID}
        title={`${APP_NAME}${picked ? ' · ' + picked.name : ''}`}
        icon={ICON}
        appId={APP_ID}
        scrollable={false}
        resizable
        zoomable
        collapsable
        closable
        initialSize={['52%', '52%']}
        initialPosition={['center', 'center']}
        minimumSize={[520, 360]}
        appMenu={appMenu}
      >
        {/* 内容区四区布局：工具栏 → 主体 → 状态栏（窗口壳由 Classicy 负责） */}
        <div className="pt-conv">
          {/* 工具栏仅在已选文件后出现（启动态只有内容区 Choose File 按钮，见 landing） */}
          {picked && (
            <div className="pt-conv-toolbar">
              <ClassicyPopUpMenu
                id="cv-quality"
                label="Quality"
                labelPosition="left"
                size="small"
                options={QUALITY_LEVELS.map((q) => ({ value: q.value, label: q.label }))}
                selected={prefs.quality}
                onChangeFunc={(e) => setPref('quality', e.target.value)}
              />
              <span className="pt-conv-toolbar-sp" />
              <span className="pt-conv-toolbar-hint">HEIC / HEIF → JPEG</span>
            </div>
          )}

          <div className="pt-conv-body">
            {!picked ? (
              <ConverterLanding onChoose={startPick} />
            ) : (
              <ConverterFileCard
                file={picked}
                canConvert={canConvert}
                busy={!!job}
                onChoose={startPick}
                onConvert={() => runConvertRef.current?.(false)}
              />
            )}
            {job && <ConverterProgress name={job} percent={progress} onCancel={cancelJob} />}
          </div>

          {/* 状态栏：左上下文 / 右全局信息（规范「Status bar」） */}
          <div className="pt-conv-status">
            <span className={`pt-conv-status-left${summary?.error ? ' pt-conv-status-err' : ''}`}>
              {statusLeft}
            </span>
            <span className="pt-conv-status-sp" />
            <span className="pt-conv-status-right">JPEG · {qualityLevel.label}</span>
          </div>
        </div>
      </ClassicyWindow>

      {/* 帮助窗口：条件渲染——classicy 0.79 中常驻渲染的
          未开窗口会在 app 打开时经挂载自注册变为可见并抢占焦点，故不用 Open/Focus 双发模式 */}
      {helpOpen && <ConverterHelpWindow onClose={() => setHelpOpen(false)} />}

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
