// HEIC 转换器（Converter）：启动仅提供 Choose File 按钮，点击后打开文件选择对话框
// （与 Shortcuts 共用 web/ui/FilePickerDialog，数据源为 /api/fs/list 白名单目录，
// 只列目录与 .heic/.heif 文件）；选中后由服务端 POST /api/converter/convert 转换
// （ffmpeg 写回原文件同目录的 .jpg），前端只负责选择、进度动画、覆盖确认与展示结果。
// 数据源与 Finder 一致（/api/fs/*，Cookie 鉴权）；fmtDate 等展示工具留在本地。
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
import { convertHeic, fsList, Unauthorized } from '../../api';
import type { FsEntry } from '../../api';
import { fmtBytes } from '../../utils/format';
import { FilePickerDialog, type FilePickerListing } from '../../ui/FilePickerDialog';
import { quitMenuItem } from '../../utils/quitMenuItem';
import type { ConvAlert, ConvPickerEntry, ConvResult, Prefs } from './lib';
import {
  APP_ID,
  APP_NAME,
  ICON,
  MAIN_WIN_ID,
  PREFS_KEY,
  QUALITY_LEVELS,
  isHeicName,
  jpgNameFor,
  loadPrefs,
  parentOf,
  pickerParent,
} from './lib';
import { ConverterFileCard } from './components/ConverterFileCard';
import { ConverterHelpWindow } from './components/ConverterHelpWindow';
import { ConverterSettingsWindow } from './components/ConverterSettingsWindow';
import { ConverterLanding } from './components/ConverterLanding';
import { ConverterProgress } from './components/ConverterProgress';
import { ConverterResult } from './components/ConverterResult';
import './styles.css';

/** 应用：启动仅 Choose File 按钮；选中文件后显示文件卡 + Convert（HEIC → JPEG） */
export function ConverterApp({ onLogout }: { onLogout: () => void }) {
  /** 经文件选择器选定的待转换文件（null 为空闲/取消） */
  const [picked, setPicked] = useState<FsEntry | null>(null);
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  /** 转换进行中的文件名（null 表示空闲） */
  const [job, setJob] = useState<string | null>(null);
  /** 上次转换结果摘要（状态栏左区） */
  const [summary, setSummary] = useState<{ text: string; error: boolean } | null>(null);
  /** 最近一次成功导出的 JPEG（导出面板展示地址与复制） */
  const [result, setResult] = useState<ConvResult | null>(null);
  const [alert, setAlert] = useState<ConvAlert | null>(null);
  /** 帮助窗口显隐（条件渲染：classicy 0.79 的常驻窗口会在 app 打开时自开并抢焦点，
   *  静态内容无保留状态的必要） */
  const [helpOpen, setHelpOpen] = useState(false);
  /** Settings 窗口显隐（条件渲染，仅用户从菜单主动打开） */
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** 文件选择对话框显隐（与 Shortcuts 共用 FilePickerDialog） */
  const [pickerOpen, setPickerOpen] = useState(false);

  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);
  /** 取消标志与在途请求中止句柄（Cancel 按钮用） */
  const cancelRef = useRef(false);
  const fetchAbortRef = useRef<AbortController | null>(null);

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

  // 文件选择对话框数据源：/api/fs/list 白名单目录，仅保留目录与 .heic/.heif 文件
  const loadPickerDir = useCallback(
    async (path: string): Promise<FilePickerListing<ConvPickerEntry>> => {
      try {
        const r = await fsList(path);
        const entries: ConvPickerEntry[] = [];
        for (const e of r.entries) {
          if (e.type === 'dir') {
            // 根列表（path 为空）用真实路径作显示名，避免 POSIX 根的统一标签
            entries.push({ ...e, name: path ? e.name : e.path || e.name, selectable: false });
          } else if (isHeicName(e.name)) {
            entries.push({ ...e, selectable: true });
          }
        }
        return { path: r.path, parent: pickerParent(r.path, r.roots), entries };
      } catch (e) {
        if (e instanceof Unauthorized) void handleLogout();
        throw e;
      }
    },
    [handleLogout]
  );

  /** 打开文件选择对话框（空闲与已选状态均可再次发起，换选文件） */
  const startPick = useCallback(() => {
    if (job) return;
    setPickerOpen(true);
  }, [job]);

  const qualityLevel = QUALITY_LEVELS.find((q) => q.value === prefs.quality) ?? QUALITY_LEVELS[0];

  /** 单文件转换 + 保存（overwrite=false 遇同名 409，由 runConvert 转 caution 确认） */
  const runConvert = useCallback(
    async (overwrite: boolean) => {
      if (!picked || job) return;
      cancelRef.current = false;
      setSummary(null);
      setResult(null);
      setJob(picked.name);
      const outName = jpgNameFor(picked.name);
      try {
        const controller = new AbortController();
        fetchAbortRef.current = controller;
        // 服务端 ffmpeg 转换并写回原文件同目录；409 同名冲突走下面的覆盖确认
        const r = await convertHeic(picked.path, qualityLevel.value, overwrite, controller.signal);
        setResult({
          path: r.path,
          name: r.name,
          size: r.size,
          qualityLabel: qualityLevel.label,
        });
      } catch (e) {
        if (e instanceof Unauthorized) {
          void handleLogout();
          return;
        }
        const msg = (e as Error).message || String(e);
        const aborted = cancelRef.current || (e as Error)?.name === 'AbortError';
        if (aborted) {
          setSummary({ text: 'Conversion canceled', error: false });
          return;
        }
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
        // 失败也落到状态栏（左上下文用错误色），不能停在误导性的 Ready
        setSummary({ text: `Conversion failed: ${msg}`, error: true });
        stopAlert('Conversion Failed', msg);
      } finally {
        fetchAbortRef.current = null;
        setJob(null);
      }
    },
    [picked, job, qualityLevel.value, qualityLevel.label, handleLogout, stopAlert]
  );

  // 覆盖确认按钮需要重新触发 runConvert（回调内自引用不便），经 ref 转发最新实例
  const runConvertRef = useRef<(overwrite: boolean) => void>(null);
  useEffect(() => {
    runConvertRef.current = (o) => void runConvert(o);
  }, [runConvert]);

  const cancelJob = useCallback(() => {
    cancelRef.current = true;
    fetchAbortRef.current?.abort();
  }, []);

  const closeWindow = useCallback(() => {
    dispatch({ type: 'ClassicyWindowClose', app: { id: APP_ID }, window: { id: MAIN_WIN_ID } });
  }, []);

  const openHelpWindow = useCallback(() => {
    setHelpOpen(true);
  }, []);

  const openSettings = useCallback(() => setSettingsOpen(true), []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);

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

  const settingsItem = useMemo<ClassicyMenuItem>(
    () => ({ id: 'cv-m-settings', title: 'Settings…', keyboardShortcut: '⌘,', onClickFunc: openSettings }),
    [openSettings]
  );

  const appMenu = useMemo(
    () => [
      {
        id: 'cv-app',
        title: APP_NAME,
        menuChildren: [
          aboutMenuItem,
          { id: 'spacer' },
          settingsItem,
          { id: 'spacer' },
          quitMenuItem(APP_ID, APP_NAME, ICON),
        ],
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
    [aboutMenuItem, settingsItem, job, startPick, canConvert, closeWindow]
  );

  // 状态栏左区：转换中 > 导出结果 > 错误/取消摘要 > 常规提示
  const statusLeft = job
    ? `Converting ${job}…`
    : result
      ? `Saved ${result.name}`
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
        initialSize={[840, 540]}
        initialPosition={['center', 'center']}
        minimumSize={[560, 400]}
        appMenu={appMenu}
      >
        {/* 内容区：工具栏 → 双栏工作区（Source / Export）→ 状态栏 */}
        <div className="pt-conv">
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

          <div className="pt-conv-body">
            <div className="pt-conv-workspace">
              <section className="pt-conv-pane" aria-label="Source">
                <header className="pt-conv-pane-head">
                  <span className="pt-conv-step" aria-hidden="true">
                    1
                  </span>
                  <span className="pt-conv-pane-title">Source</span>
                  <span className="pt-conv-pane-meta">HEIC / HEIF</span>
                </header>
                <div className="pt-conv-pane-body">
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
                </div>
              </section>

              <section className="pt-conv-pane" aria-label="Export">
                <header className="pt-conv-pane-head">
                  <span className="pt-conv-step" aria-hidden="true">
                    2
                  </span>
                  <span className="pt-conv-pane-title">Export</span>
                  <span className="pt-conv-pane-meta">JPEG · {qualityLevel.label}</span>
                </header>
                <div className="pt-conv-pane-body">
                  {job ? (
                    <ConverterProgress name={job} onCancel={cancelJob} />
                  ) : result ? (
                    <ConverterResult result={result} />
                  ) : (
                    <div className="pt-conv-export-idle">
                      <div className="pt-conv-stamp" aria-hidden="true">
                        JPG
                      </div>
                      <div className="pt-conv-idle-title">Nothing exported yet</div>
                      <div className="pt-conv-idle-text">
                        Converted pictures appear here with an export address you can copy. Files are saved
                        next to the original.
                      </div>
                    </div>
                  )}
                </div>
              </section>
            </div>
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

      {/* 文件选择器（与 Shortcuts 共用）：浏览 /api/fs 白名单目录，只列 HEIC/HEIF */}
      {pickerOpen && (
        <FilePickerDialog<ConvPickerEntry>
          id="converter-picker"
          appId={APP_ID}
          title="Choose a Picture"
          icon={ICON}
          initialPath={picked ? parentOf(picked.path) : ''}
          load={loadPickerDir}
          meta={(entry) => (entry.type === 'dir' ? 'Folder' : fmtBytes(entry.size))}
          emptyText="This folder has no HEIC pictures."
          hint={(selected) =>
            selected
              ? `Selected: ${selected.name}`
              : 'Select a .heic / .heif picture. Double-click a folder to open it.'
          }
          onChoose={(entry) => {
            setPicked(entry);
            setSummary(null);
            setResult(null);
            setPickerOpen(false);
          }}
          onClose={() => setPickerOpen(false)}
        />
      )}

      {/* 帮助窗口：条件渲染——classicy 0.79 中常驻渲染的
          未开窗口会在 app 打开时经挂载自注册变为可见并抢占焦点，故不用 Open/Focus 双发模式 */}
      {helpOpen && <ConverterHelpWindow onClose={() => setHelpOpen(false)} />}

      {settingsOpen && (
        <ConverterSettingsWindow onClose={closeSettings} onLogout={handleLogout} />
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
