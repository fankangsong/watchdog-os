import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ClassicyAlert,
  ClassicyButton,
  ClassicyFileInput,
  ClassicyTable,
  type ClassicyTableColumn,
} from '@classicy/classicy';
import {
  createLedgerBackup,
  deleteLedgerBackup,
  downloadCurrentDb,
  downloadLedgerBackup,
  fetchLedgerBackups,
  fetchLedgerDbInfo,
  restoreLedgerBackup,
  uploadLedgerBackup,
  type LedgerBackup,
} from '../../../api';
import { fmtBytes } from '../../../utils/format';
import { useAppOpen } from '../../../common/hooks/useAppOpen';
import { APP_ID } from '../lib';



type DbInfo = Awaited<ReturnType<typeof fetchLedgerDbInfo>>;
type RestoreConfirm = { source: string; file?: File };

/** 备份类型徽标：安全快照（auto-before-restore）用醒目标识，Delete 由调用方禁用 */
function kindBadge(r: LedgerBackup) {
  if (r.isPreRestoreSafety || r.kind === 'auto-before-restore') {
    return <span className="ptl-badge safety">安全快照</span>;
  }
  if (r.kind === 'auto-before-import') {
    return <span className="ptl-badge auto">导入前自动</span>;
  }
  return <span className="ptl-badge manual">手动</span>;
}

/**
 * 备份 / 恢复：当前库信息卡片、手动备份、下载、备份列表、外部 .db 上传恢复。
 * 任何覆盖操作都经 ClassicyAlert 二次确认（Cancel 默认），恢复前快照可用于撤销。
 * 409 restore in progress 时禁用全部操作按钮并提示稍后重试。
 */
export function LedgerMaintenanceTab({
  refreshKey,
  onChanged,
  onError,
}: {
  refreshKey: number;
  onChanged: (msg: string) => void;
  onError: (e: unknown) => void;
}) {
  const open = useAppOpen(APP_ID);
  const [info, setInfo] = useState<DbInfo | null>(null);
  const [backups, setBackups] = useState<LedgerBackup[]>([]);
  const [dir, setDir] = useState('');
  const [error, setError] = useState<Error | null>(null);
  const [flash, setFlash] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyAction, setBusyAction] = useState('');
  const [restoreInProgress, setRestoreInProgress] = useState(false);
  const [confirm, setConfirm] = useState<RestoreConfirm | null>(null);

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const load = useCallback(async () => {
    if (!open) return;
    try {
      const [i, b] = await Promise.all([fetchLedgerDbInfo(), fetchLedgerBackups()]);
      setInfo(i);
      setBackups(b.backups);
      setDir(b.dir);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)));
      onErrorRef.current(e);
    }
  }, [open]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  /** 统一错误处理：409 恢复进行中 → 全局禁用；其余 → 状态栏红字 + 上报 */
  const handleFailure = (e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e);
    if (/409|in progress/i.test(msg)) {
      setRestoreInProgress(true);
      setError(new Error('另有恢复任务正在进行，请稍后再试'));
      return;
    }
    setError(e instanceof Error ? e : new Error(String(e)));
    onErrorRef.current(e);
  };

  /** 执行动作期间的按钮禁用 + 错误收口 */
  const withBusy = async (label: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setBusyAction(label);
    setError(null);
    setFlash('');
    try {
      await fn();
    } catch (e) {
      handleFailure(e);
    } finally {
      setBusy(false);
      setBusyAction('');
    }
  };

  const backupNow = () =>
    withBusy('备份', async () => {
      await createLedgerBackup();
      await load();
      setFlash('已创建手动备份');
    });

  const downloadCurrent = () =>
    withBusy('下载', async () => {
      await downloadCurrentDb();
      setFlash('已下载当前数据库');
    });

  const downloadBackup = (name: string) =>
    withBusy('下载', async () => {
      await downloadLedgerBackup(name);
      setFlash(`已下载备份 ${name}`);
    });

  const deleteBackup = (name: string) =>
    withBusy('删除', async () => {
      await deleteLedgerBackup(name);
      await load();
      setFlash(`已删除备份 ${name}`);
    });

  /** 确认后恢复：列表来源走 restoreLedgerBackup(name)，外部文件走 uploadLedgerBackup(file) */
  const doRestore = () =>
    withBusy('恢复', async () => {
      if (!confirm) return;
      const res = confirm.file
        ? await uploadLedgerBackup(confirm.file)
        : await restoreLedgerBackup(confirm.source);
      setRestoreInProgress(false);
      setConfirm(null);
      await load();
      onChanged(
        `已恢复至 ${res.dateMin ?? '—'} ~ ${res.dateMax ?? '—'}（${res.txnCount} 笔），恢复前快照 ${res.preRestoreBackup.name}`
      );
    });

  // 表格 actions 通过 ref 调用最新处理函数，避免列定义随回调每次重建
  const actionsRef = useRef<{
    download: (name: string) => void;
    restore: (name: string) => void;
    remove: (name: string) => void;
  }>({ download: () => {}, restore: () => {}, remove: () => {} });
  actionsRef.current = {
    download: (n) => {
      void downloadBackup(n);
    },
    restore: (n) => setConfirm({ source: n }),
    remove: (n) => {
      void deleteBackup(n);
    },
  };

  const columns = useMemo<ClassicyTableColumn<LedgerBackup>[]>(
    () => [
      {
        id: 'name',
        title: '名称',
        accessor: (r) => r.name,
        width: 220,
        render: (r) => (
          <span className="ptl-mono" title={r.name}>
            {r.name}
          </span>
        ),
      },
      { id: 'kind', title: '类型', accessor: (r) => r.kind, width: 120, render: (r) => kindBadge(r) },
      {
        id: 'created',
        title: '创建时间',
        accessor: (r) => r.createdAt,
        width: 158,
        render: (r) => <span className="ptl-mono">{r.createdAt || '—'}</span>,
      },
      {
        id: 'size',
        title: '大小',
        accessor: (r) => r.sizeBytes,
        width: 88,
        align: 'right',
        render: (r) => fmtBytes(r.sizeBytes),
      },
      {
        id: 'rows',
        title: '笔数',
        accessor: (r) => r.txnCount ?? 0,
        width: 76,
        align: 'right',
        render: (r) => (r.txnCount == null ? '—' : String(r.txnCount)),
      },
      {
        id: 'range',
        title: '日期范围',
        accessor: (r) => `${r.dateMin ?? ''}~${r.dateMax ?? ''}`,
        width: 178,
        render: (r) => (r.dateMin || r.dateMax ? `${r.dateMin ?? '—'} ~ ${r.dateMax ?? '—'}` : '—'),
      },
      {
        id: 'actions',
        title: '操作',
        accessor: (r) => r.name,
        width: 232,
        sortable: false,
        render: (r) => (
          <span className="ptl-row-actions">
            <ClassicyButton
              buttonSize="small"
              disabled={busy || restoreInProgress}
              onClickFunc={(e) => {
                e.stopPropagation();
                actionsRef.current.download(r.name);
              }}
            >
              下载
            </ClassicyButton>
            <ClassicyButton
              buttonSize="small"
              disabled={busy || restoreInProgress}
              onClickFunc={(e) => {
                e.stopPropagation();
                actionsRef.current.restore(r.name);
              }}
            >
              恢复…
            </ClassicyButton>
            <ClassicyButton
              buttonSize="small"
              disabled={busy || restoreInProgress || r.isPreRestoreSafety}
              onClickFunc={(e) => {
                e.stopPropagation();
                actionsRef.current.remove(r.name);
              }}
            >
              删除
            </ClassicyButton>
          </span>
        ),
      },
    ],
    [busy, restoreInProgress]
  );

  const statusText = restoreInProgress
    ? '另有恢复任务正在进行，请稍后再试'
    : error
      ? `失败：${error.message}（显示上次数据）`
      : flash || '就绪';

  return (
    <div className="ptl-tab-body">
      <div className="ptl-bar">
        <ClassicyButton disabled={busy || restoreInProgress} onClickFunc={() => void backupNow()}>
          {busyAction === '备份' ? '备份中…' : '立即备份'}
        </ClassicyButton>
        <ClassicyButton disabled={busy || restoreInProgress} onClickFunc={() => void downloadCurrent()}>
          下载当前 .db
        </ClassicyButton>
        <ClassicyButton disabled={busy || restoreInProgress} onClickFunc={() => void load()}>
          刷新
        </ClassicyButton>
        <span className="ptl-note">含完整原始流水，请妥善保管</span>
      </div>

      <div className="ptl-scroll">
        <div className="ptl-section">
          <div className="ptl-section-head">
            <span>当前数据库</span>
            {info ? <span className="ptl-count">{info.txnCount} 笔 · {info.backupCount} 份备份</span> : null}
          </div>
          {info ? (
            <div className="ptl-section-body">
              <div className="ptl-tiles">
                <div className="ptl-tile">
                  <span className="ptl-tile-label">数据库文件</span>
                  <span className="ptl-tile-value text ptl-mono" title={info.fileName}>{info.fileName || '—'}</span>
                  <span className="ptl-tile-desc">SQLite</span>
                </div>
                <div className="ptl-tile">
                  <span className="ptl-tile-label">大小</span>
                  <span className="ptl-tile-value">{fmtBytes(info.sizeBytes)}</span>
                  <span className="ptl-tile-desc">{info.journalMode || '—'} journal</span>
                </div>
                <div className="ptl-tile">
                  <span className="ptl-tile-label">修改时间</span>
                  <span className="ptl-tile-value text ptl-mono">{info.mtime || '—'}</span>
                  <span className="ptl-tile-desc">文件时间戳</span>
                </div>
                <div className="ptl-tile">
                  <span className="ptl-tile-label">流水规模</span>
                  <span className="ptl-tile-value">{info.txnCount}</span>
                  <span className="ptl-tile-desc">{info.dateMin ?? '—'} ~ {info.dateMax ?? '—'}</span>
                </div>
                <div className="ptl-tile">
                  <span className="ptl-tile-label">Journal 模式</span>
                  <span className="ptl-tile-value text">{info.journalMode || '—'}</span>
                  <span className="ptl-tile-desc">数据库日志策略</span>
                </div>
                <div className="ptl-tile">
                  <span className="ptl-tile-label">备份份数</span>
                  <span className="ptl-tile-value">{info.backupCount}</span>
                  <span className="ptl-tile-desc">保留上限 {info.backupKeep} 份</span>
                </div>
                <div className="ptl-tile">
                  <span className="ptl-tile-label">备份目录</span>
                  <span className="ptl-tile-value text ptl-mono" title={info.backupDir}>{info.backupDir || '—'}</span>
                  <span className="ptl-tile-desc">服务器路径</span>
                </div>
              </div>
            </div>
          ) : (
            <p className="ptl-empty">正在读取数据库信息…</p>
          )}
        </div>

        {/* 危险操作区：外部 .db 上传恢复 */}
        <div className="ptl-danger">
          <div className="ptl-danger-head">从外部 .db 文件恢复（危险操作）</div>
          <div className="ptl-danger-body">
            <span className="ptl-field ptl-field-db">
              <ClassicyFileInput
                id="ledger-restore-upload"
                accept=".db"
                labelTitle="选择 .db 文件"
                labelSize="small"
                labelPosition="left"
                disabled={busy || restoreInProgress}
                onChangeFunc={(files) => {
                  const f = files[0];
                  if (f) setConfirm({ source: `外部文件：${f.name}`, file: f });
                }}
              />
            </span>
            <p className="ptl-danger-hint">
              将覆盖当前数据库且不可自动撤销；选择文件后会二次确认，执行前系统自动保存恢复前快照。
            </p>
          </div>
        </div>

        <div className="ptl-section">
          <div className="ptl-section-head">
            <span>备份列表</span>
            <span className="ptl-count">{backups.length} 份</span>
          </div>
          {backups.length === 0 ? (
            <p className="ptl-empty">{error ? '加载失败' : '暂无备份'}</p>
          ) : (
            <div className="ptl-table">
              <ClassicyTable
                columns={columns}
                rows={backups}
                getRowId={(r) => r.name}
                scrollable={false}
                stickyHeader
              />
            </div>
          )}
        </div>
      </div>

      <div className="ptl-foot">
        <span className={`ptl-foot-text${error || restoreInProgress ? ' ptl-foot-err' : ''}`}>{statusText}</span>
        <span className="ptl-foot-actions">
          {restoreInProgress && (
            <ClassicyButton
              buttonSize="small"
              onClickFunc={() => {
                setRestoreInProgress(false);
                void load();
              }}
            >
              重新检查
            </ClassicyButton>
          )}
          <span className="ptl-mono" title={dir}>{dir}</span>
        </span>
      </div>

      {/* 二次确认：Cancel 默认，Restore 为危险操作（非默认按钮由 CSS 标红） */}
      {confirm && (
        <ClassicyAlert
          id="ledger-restore-alert"
          appId={APP_ID}
          alertType="caution"
          title="恢复数据库"
          label="⚠️ 此操作非常危险，将覆盖当前数据库且不可自动撤销"
          message={
            <div className="ptl-confirm-msg">
              <p>
                当前库：{info?.txnCount ?? '—'} 笔 · {info?.dateMin ?? '—'} ~ {info?.dateMax ?? '—'}
              </p>
              <p>恢复来源：{confirm.source}</p>
              <p className="ptl-confirm-safe">系统会自动保存一份恢复前快照，可用它撤销。</p>
            </div>
          }
          buttons={[
            { id: 'ledger-restore-cancel', label: '取消', role: 'cancel' },
            { id: 'ledger-restore-go', label: '覆盖并恢复', role: 'normal', onClick: () => void doRestore() },
          ]}
          defaultButtonId="ledger-restore-cancel"
          onClose={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
