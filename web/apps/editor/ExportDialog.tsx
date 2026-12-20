// Editor 导出面板：通过服务端 pandoc 把当前 Markdown 正文导出为 PDF / DOCX / HTML / EPUB / ODT / RTF。
// 打开时探测 pandoc 是否可用；不可用时展示原因并禁用导出（仅保留前往设置配置路径的入口）。
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ClassicyButton,
  ClassicyCheckbox,
  ClassicyControlGroup,
  ClassicyControlGroupFormRow,
  ClassicyForm,
  ClassicyFormButtonRow,
  ClassicyInput,
  ClassicyPopUpMenu,
  ClassicyWindow,
} from '@classicy/classicy';
import {
  Unauthorized,
  exportEditorDocument,
  fetchEditorExportStatus,
  type EditorExportResult,
  type EditorExportStatus,
} from '../../api';
import { EDITOR_APP_ID, EDITOR_APP_NAME, EDITOR_ICON } from '../../common/bridges/editorBridge';
import { SettingsError, SettingsHint } from '../../ui/SettingsCommon';
import { baseName } from './lib';
import { fmtBytes } from '../../utils/format';

const EXPORT_PREFS_KEY = 'srv-editor-export';

interface ExportUiPrefs {
  format?: string;
  theme?: string;
}

function loadExportPrefs(): ExportUiPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(EXPORT_PREFS_KEY) || '{}') as Record<string, unknown>;
    return {
      format: typeof raw.format === 'string' ? raw.format : undefined,
      theme: typeof raw.theme === 'string' ? raw.theme : undefined,
    };
  } catch {
    return {};
  }
}

function saveExportPrefs(patch: ExportUiPrefs): void {
  try {
    const prev = loadExportPrefs();
    localStorage.setItem(EXPORT_PREFS_KEY, JSON.stringify({ ...prev, ...patch }));
  } catch {
    // localStorage 不可用时忽略
  }
}

/** 替换路径末段的扩展名（保留目录与 Windows 反斜杠） */
function replaceExt(p: string, ext: string): string {
  const norm = p.replace(/[\\/]+$/, '');
  const sep = Math.max(norm.lastIndexOf('\\'), norm.lastIndexOf('/'));
  const dir = sep >= 0 ? norm.slice(0, sep + 1) : '';
  const base = sep >= 0 ? norm.slice(sep + 1) : norm;
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  return dir + stem + ext;
}

export function EditorExportDialog({
  sourcePath,
  content,
  isMarkdown,
  onClose,
  onOpenSettings,
  onLogout,
}: {
  sourcePath: string;
  content: string;
  isMarkdown: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  onLogout: () => void;
}) {
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [info, setInfo] = useState<EditorExportStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [format, setFormat] = useState('pdf');
  const [theme, setTheme] = useState('default');
  const [outputPath, setOutputPath] = useState('');
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<EditorExportResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const onLogoutRef = useRef(onLogout);
  onLogoutRef.current = onLogout;

  // 面板每次打开都是新挂载：挂载即探测 pandoc（绕过服务端短缓存，尊重刚修改的配置）
  useEffect(() => {
    let cancelled = false;
    setPhase('loading');
    setStatusError('');
    fetchEditorExportStatus(true)
      .then((s) => {
        if (cancelled) return;
        setInfo(s);
        setPhase('ready');
        const available = s.formats.filter((f) => f.available);
        const saved = loadExportPrefs();
        const savedFormat = available.find((f) => f.id === saved.format);
        const preferred =
          savedFormat ??
          available.find((f) => f.id === 'pdf') ??
          available.find((f) => f.id === 'docx') ??
          available[0] ??
          null;
        const savedTheme = s.themes.find((t) => t.id === saved.theme);
        const nextTheme = savedTheme?.id ?? s.themes[0]?.id ?? 'default';
        setTheme(nextTheme);
        if (preferred) {
          setFormat(preferred.id);
          if (sourcePath) setOutputPath(replaceExt(sourcePath, preferred.ext));
          saveExportPrefs({ format: preferred.id, theme: nextTheme });
        }
      })
      .catch((e) => {
        if (cancelled) return;
        if (e instanceof Unauthorized) {
          onLogoutRef.current();
          return;
        }
        setStatusError(e instanceof Error ? e.message : String(e));
        setPhase('error');
      });
    return () => {
      cancelled = true;
    };
  }, [sourcePath]);

  // 关闭 / 卸载时中止在途导出（服务端据此杀掉 pandoc）
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const availableFormats = useMemo(
    () => (info ? info.formats.filter((f) => f.available) : []),
    [info]
  );
  const selectedFormat = info?.formats.find((f) => f.id === format) ?? null;
  const selectedTheme = info?.themes.find((t) => t.id === theme) ?? null;

  const changeFormat = (next: string) => {
    setFormat(next);
    setResult(null);
    setError('');
    const fmt = info?.formats.find((f) => f.id === next);
    if (fmt) {
      setOutputPath((prev) => {
        if (prev.trim()) return replaceExt(prev.trim(), fmt.ext);
        return sourcePath ? replaceExt(sourcePath, fmt.ext) : '';
      });
    }
    saveExportPrefs({ format: next, theme });
  };

  const changeTheme = (next: string) => {
    setTheme(next);
    setResult(null);
    saveExportPrefs({ format, theme: next });
  };

  const handleClose = () => {
    abortRef.current?.abort();
    onClose();
  };

  const canExport =
    phase === 'ready' &&
    !!info?.available &&
    isMarkdown &&
    content.trim().length > 0 &&
    !!selectedFormat?.available &&
    outputPath.trim().length > 0 &&
    !busy;

  const doExport = async () => {
    if (!canExport || busy) return;
    setBusy(true);
    setError('');
    setResult(null);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const r = await exportEditorDocument(
        {
          content,
          ...(sourcePath ? { sourcePath } : {}),
          format,
          theme,
          outputPath: outputPath.trim(),
          overwrite,
        },
        ac.signal
      );
      setResult(r);
    } catch (e) {
      if (ac.signal.aborted) return;
      if (e instanceof Unauthorized) {
        onLogout();
        return;
      }
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
      setBusy(false);
    }
  };

  return (
    <ClassicyWindow
      id="ed-export-win"
      appId={EDITOR_APP_ID}
      title={`Export — ${EDITOR_APP_NAME}`}
      icon={EDITOR_ICON}
      modal
      closable
      zoomable={false}
      collapsable={false}
      resizable={false}
      scrollable={false}
      initialSize={[560, 0]}
      initialPosition={['center', 'center']}
      onCloseFunc={handleClose}
    >
      <ClassicyForm
        layout="dialog"
        onSubmitFunc={(e) => {
          e.preventDefault();
          void doExport();
        }}
      >
        {phase === 'loading' && <p className="wd-form-message">Checking Pandoc…</p>}

        {phase === 'error' && (
          <>
            <SettingsError>{`Could Not Check Pandoc: ${statusError}`}</SettingsError>
            <ClassicyFormButtonRow>
              <ClassicyButton
                buttonType="button"
                onClickFunc={() => {
                  handleClose();
                  onOpenSettings();
                }}
              >
                Editor Settings…
              </ClassicyButton>
              <ClassicyButton isDefault buttonType="button" onClickFunc={handleClose}>
                Close
              </ClassicyButton>
            </ClassicyFormButtonRow>
          </>
        )}

        {phase === 'ready' && info && !info.available && (
          <>
            <SettingsError>{info.error || 'Pandoc is not available on the server.'}</SettingsError>
            <SettingsHint>
              Exporting Markdown to PDF, DOCX and other formats requires Pandoc. Install it on the
              server, or set the Pandoc path under File &gt; Editor Settings… &gt; Export.
            </SettingsHint>
            <ClassicyFormButtonRow>
              <ClassicyButton
                buttonType="button"
                onClickFunc={() => {
                  handleClose();
                  onOpenSettings();
                }}
              >
                Editor Settings…
              </ClassicyButton>
              <ClassicyButton isDefault buttonType="button" onClickFunc={handleClose}>
                Close
              </ClassicyButton>
            </ClassicyFormButtonRow>
          </>
        )}

        {phase === 'ready' && info && info.available && (
          <>
            {!isMarkdown ? (
              <SettingsError>Only Markdown documents can be exported.</SettingsError>
            ) : !content.trim() ? (
              <SettingsError>This document is empty.</SettingsError>
            ) : (
              <p className="wd-form-message wd-break">
                {sourcePath
                  ? `Export ${baseName(sourcePath)} (${fmtBytes(new Blob([content]).size)}) with ${info.version}`
                  : `Export Untitled Markdown (${fmtBytes(new Blob([content]).size)}) with ${info.version}`}
              </p>
            )}

            <ClassicyControlGroup label="Export" layout="form">
              <ClassicyPopUpMenu
                id="ed-export-format"
                label="Format"
                labelPosition="left"
                labelSize="small"
                options={availableFormats.map((f) => ({ value: f.id, label: f.label }))}
                selected={format}
                disabled={busy || availableFormats.length === 0}
                onChangeFunc={(e) => changeFormat(e.target.value)}
              />
              {info.formats.some((f) => !f.available && f.note) && (
                <ClassicyControlGroupFormRow>
                  <SettingsHint>
                    {info.formats
                      .filter((f) => !f.available && f.note)
                      .map((f) => `${f.label}: ${f.note}`)
                      .join(' · ')}
                  </SettingsHint>
                </ClassicyControlGroupFormRow>
              )}
              <ClassicyPopUpMenu
                id="ed-export-theme"
                label="Theme"
                labelPosition="left"
                labelSize="small"
                options={info.themes.map((t) => ({ value: t.id, label: t.label }))}
                selected={theme}
                disabled={busy}
                onChangeFunc={(e) => changeTheme(e.target.value)}
              />
              {selectedTheme && (
                <ClassicyControlGroupFormRow>
                  <SettingsHint>{selectedTheme.description}</SettingsHint>
                </ClassicyControlGroupFormRow>
              )}
              <ClassicyInput
                id="ed-export-path"
                labelTitle="Output File"
                labelPosition="left"
                labelSize="small"
                placeholder="/path/to/document.pdf"
                prefillValue={outputPath}
                disabled={busy}
                onChangeFunc={(e) => {
                  setOutputPath(e.target.value);
                  setResult(null);
                  setError('');
                }}
              />
              <ClassicyControlGroupFormRow>
                {selectedFormat?.note ? (
                  <SettingsHint>{selectedFormat.note}</SettingsHint>
                ) : (
                  <SettingsHint>
                    Theme styles HTML, EPUB and PDF (HTML-based engines); code highlighting applies
                    where Pandoc supports it.
                  </SettingsHint>
                )}
              </ClassicyControlGroupFormRow>
              <ClassicyControlGroupFormRow>
                <ClassicyCheckbox
                  id="ed-export-overwrite"
                  label="Overwrite Existing File"
                  labelSize="small"
                  checked={overwrite}
                  disabled={busy}
                  onClickFunc={(checked) => setOverwrite(checked)}
                />
              </ClassicyControlGroupFormRow>
            </ClassicyControlGroup>
          </>
        )}

        {error && <SettingsError>{error}</SettingsError>}
        {result && (
          <p className="wd-form-message wd-break" role="status">
            {`Exported To ${result.path} (${fmtBytes(result.size)})`}
          </p>
        )}

        {phase === 'ready' && info?.available && (
          <ClassicyFormButtonRow>
            <ClassicyButton buttonType="button" disabled={busy} onClickFunc={handleClose}>
              Close
            </ClassicyButton>
            <ClassicyButton isDefault buttonType="submit" disabled={!canExport}>
              {busy ? 'Exporting…' : 'Export'}
            </ClassicyButton>
          </ClassicyFormButtonRow>
        )}
      </ClassicyForm>
    </ClassicyWindow>
  );
}
