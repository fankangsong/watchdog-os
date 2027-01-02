import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ClassicyAlert,
  ClassicyApp,
  ClassicyBevelButton,
  ClassicyButtonToolbar,
  ClassicyScrollArea,
  ClassicyWindow,
  useClassicyAboutMenu,
  useClassicyHelpMenu,
  type ClassicyMenuItem,
} from '@classicy/classicy';
import { refreshCerts, runRenewalCheck, Unauthorized, type CertDomainSnapshot } from '../../api';
import { CERTS_POLL_INTERVAL_MS, CERTS_RENEWAL_POLL_MS, certsPoll } from '../../common/polls';
import { useSharedPoll } from '../../common/sharedPoll';
import { useAppOpen } from '../../common/hooks/useAppOpen';
import { quitMenuItem } from '../../utils/quitMenuItem';
import { APP_ID, APP_NAME, ICON, fmtDateTime } from './lib';
import { CertsSidebar } from './components/CertsSidebar';
import { DomainPanel } from './components/DomainPanel';
import { PipelineStages } from './components/PipelineStages';
import { HistoryTimeline } from './components/HistoryTimeline';
import { CertsSettingsWindow } from './components/CertsSettingsWindow';
import { CertsHelpWindow } from './components/CertsHelpWindow';
import './styles.css';

/** 应用：SSL 证书监控 / 续期链路可视化（Local acme → NPM → DSM → Live TLS） */
export function CertificatesApp({ onLogout }: { onLogout?: () => void }) {
  // 仅在本应用启动期间轮询 /api/certs：未启动 / Quit 后不发请求
  const open = useAppOpen(APP_ID);
  const poll = useSharedPoll(certsPoll, open);
  const state = poll.data;

  /** 左侧选中的域名（空 = 第一项） */
  const [selected, setSelected] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  /** Run Renewal Check… 的确认框 */
  const [confirmRun, setConfirmRun] = useState(false);
  /** 手动操作的反馈（刷新 / 续期检查启动失败等），就地展示在状态栏 */
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (poll.error instanceof Unauthorized) onLogout?.();
  }, [poll.error, onLogout]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    refreshCerts()
      .then(() => {
        // refreshCerts 只负责触发服务端强采；界面数据源是 certsPoll，必须同步重拉才会立即更新跑道/快照
        certsPoll.reload();
        setFeedback({ ok: true, text: 'Refreshed' });
      })
      .catch((e: unknown) => {
        if (e instanceof Unauthorized) onLogout?.();
        else setFeedback({ ok: false, text: e instanceof Error ? e.message : String(e) });
      })
      .finally(() => setRefreshing(false));
  }, [onLogout]);

  const domains = state?.domains ?? [];
  // 选中域名不存在（配置删除）时回落到第一项；保持用户上次选择
  const current: CertDomainSnapshot | null =
    (selected ? domains.find((d) => d.domain === selected) : null) ?? domains[0] ?? null;

  const startRun = useCallback(() => {
    setConfirmRun(false);
    runRenewalCheck()
      .then(() => {
        setFeedback({ ok: true, text: 'Renewal Check Started' });
        certsPoll.reload();
      })
      .catch((e: unknown) => {
        if (e instanceof Unauthorized) onLogout?.();
        else setFeedback({ ok: false, text: e instanceof Error ? e.message : String(e) });
      });
  }, [onLogout]);

  const renewalRun = state?.renewalRun;
  const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);
  // Help 菜单由系统渲染，这里只注册帮助项（items 需保持引用稳定，规范 §8.9）
  const helpItems = useMemo<ClassicyMenuItem[]>(
    () => [{ id: 'certs-m-help', title: 'Certificates Help…', onClickFunc: () => setHelpOpen(true) }],
    []
  );
  useClassicyHelpMenu(APP_ID, helpItems);

  const appMenu = useMemo(
    () => [
      {
        id: 'certs-menu',
        title: APP_NAME,
        menuChildren: [
          aboutMenuItem,
          { id: 'spacer' },
          {
            id: 'certs-m-settings',
            title: 'Settings…',
            keyboardShortcut: '⌘,',
            onClickFunc: () => setSettingsOpen(true),
          },
          { id: 'spacer' },
          quitMenuItem(APP_ID, APP_NAME, ICON),
        ],
      },
      {
        id: 'certs-file',
        title: 'File',
        menuChildren: [
          {
            id: 'certs-m-renew',
            title: 'Run Renewal Check…',
            checked: false,
            disabled: renewalRun?.running === true,
            onClickFunc: () => setConfirmRun(true),
          },
        ],
      },
      {
        id: 'certs-view',
        title: 'View',
        menuChildren: [
          {
            id: 'certs-m-refresh',
            title: 'Refresh',
            keyboardShortcut: '⌘R',
            checked: false,
            onClickFunc: refresh,
          },
        ],
      },
    ],
    [aboutMenuItem, refresh, renewalRun?.running]
  );

  // 续期检查结束瞬间主动拉一次快照（服务端已自动强刷，此处仅消除 UI 延迟）
  useEffect(() => {
    if (renewalRun && !renewalRun.running && renewalRun.finishedAt) certsPoll.reload();
  }, [renewalRun?.running, renewalRun?.finishedAt]);
  // 续期检查运行期间加速轮询：running 与结束结果要秒级呈现；空闲恢复默认节奏
  useEffect(() => {
    certsPoll.setIntervalMs(renewalRun?.running ? CERTS_RENEWAL_POLL_MS : CERTS_POLL_INTERVAL_MS);
  }, [renewalRun?.running]);

  const errorText = poll.error
    ? poll.error instanceof Error
      ? poll.error.message
      : String(poll.error)
    : state && !state.available
      ? state.error || 'Not Configured'
      : '';
  const feedbackBad = feedback && !feedback.ok ? feedback.text : '';
  const statusError = errorText || feedbackBad;
  // §11 状态点：错误红 / 运行中强调色 / 上次续期检查失败黄 / 就绪主题色 / 无数据灰
  const statusLevel = statusError
    ? 'bad'
    : renewalRun?.running
      ? 'info'
      : state?.summary.lastCheckOk === false
        ? 'warn'
        : state
          ? 'ok'
          : 'muted';
  const age = state?.collectedAt ? Math.max(0, Math.round((Date.now() - state.collectedAt) / 1000)) : null;

  return (
    <ClassicyApp id={APP_ID} name={APP_NAME} icon={ICON} defaultWindow="certs-main">
      <ClassicyWindow
        id="certs-main"
        title={APP_NAME}
        icon={ICON}
        appId={APP_ID}
        scrollable={false}
        resizable
        zoomable
        collapsable
        closable
        initialSize={[1080, 660]}
        initialPosition={['center', 'center']}
        minimumSize={[760, 460]}
        appMenu={appMenu}
      >
        <div className="pt-cert">
          <div className="ptc-toolbar">
            <span className="ptc-toolbar-note">
              {state?.summary
                ? `${domains.length} Domains` +
                  (state.summary.nextRenewAt ? ` · Next Renewal ${fmtDateTime(state.summary.nextRenewAt)}` : '') +
                  (state.summary.lastCheckAt
                    ? ` · Last Check ${fmtDateTime(state.summary.lastCheckAt)}${state.summary.lastCheckOk === false ? ' (Failed)' : ''}`
                    : '')
                : 'Loading…'}
            </span>
            <span className="ptc-spacer" />
            {renewalRun?.running ? (
              <span className="ptc-toolbar-running" role="status">
                <span className="ptc-run-spinner" aria-hidden />
                {`Renewal Check Running${renewalRun.startedAt ? ` · ${Math.max(0, Math.round((Date.now() - renewalRun.startedAt) / 1000))}s` : ''}…`}
              </span>
            ) : null}
            {/* 工具栏按钮试点：Classicy 原生工具栏原语（默认 large 档：字号 12px / 高 20px）。
                外层 .ptc-toolbar-buttons 只做布局（flex:none），不触碰 .classicy* 内部视觉 */}
            <div className="ptc-toolbar-buttons">
              <ClassicyButtonToolbar size="large" aria-label="Certificates Actions">
                <ClassicyBevelButton disabled={refreshing} onClickFunc={refresh}>
                  {refreshing ? 'Refreshing…' : 'Refresh'}
                </ClassicyBevelButton>
                <ClassicyBevelButton
                  disabled={renewalRun?.running === true || !!errorText}
                  title="Run renew.sh (Skips Automatically When Not Due)"
                  onClickFunc={() => setConfirmRun(true)}
                >
                  Run Renewal Check…
                </ClassicyBevelButton>
              </ClassicyButtonToolbar>
            </div>
          </div>
          <div className="ptc-body">
            <CertsSidebar
              domains={domains}
              summary={state?.summary ?? null}
              error={errorText}
              selected={current?.domain ?? null}
              onSelect={setSelected}
            />
            <ClassicyScrollArea className="ptc-main-scroll" vertical="auto" horizontal="never">
              {current ? (
                <div className="ptc-main">
                  <DomainPanel domain={current} thresholds={state?.thresholds ?? { warnDays: 30, criticalDays: 14 }} />
                  <PipelineStages domain={current} />
                  <HistoryTimeline history={state?.history ?? []} renewalRun={renewalRun ?? { running: false, startedAt: null, finishedAt: null, exitCode: null, timedOut: false, error: '', outputTail: '' }} />
                </div>
              ) : (
                <div className="ptc-main ptc-main-empty">
                  <div className="ptc-empty-note">No Domains Configured — Edit Settings To Add Monitoring Targets</div>
                </div>
              )}
            </ClassicyScrollArea>
          </div>
          <div className="ptc-statusbar" role="status" aria-live="polite">
            <span className={`ptc-dot ${statusLevel}`} aria-hidden />
            <span className={`ptc-status-text${statusError ? ' ptc-status-bad' : ''}`}>
              {statusError ||
                feedback?.text ||
                (state ? (state.summary.lastCheckOk === false ? 'Last Renewal Check Failed' : 'Ready') : 'Loading…')}
            </span>
            <span className="ptc-status-right">
              {age !== null ? <span>{age} Sec Ago</span> : null}
            </span>
          </div>
        </div>
      </ClassicyWindow>
      {settingsOpen && (
        <CertsSettingsWindow
          appMenu={appMenu}
          onClose={() => setSettingsOpen(false)}
          onSaved={() => {
            certsPoll.reload();
            setFeedback({ ok: true, text: 'Settings Saved' });
          }}
          onLogout={onLogout}
        />
      )}
      {helpOpen && <CertsHelpWindow onClose={() => setHelpOpen(false)} />}
      {confirmRun && (
        <ClassicyAlert
          id="certs-renewal-confirm"
          appId={APP_ID}
          alertType="caution"
          label="Run Renewal Check Now?"
          message="Executes renew.sh on the server. Domains not yet due are skipped automatically (acme.sh exit code 2); an actual renewal may take a few minutes."
          defaultButtonId="certs-renewal-cancel"
          buttons={[
            {
              id: 'certs-renewal-cancel',
              label: 'Cancel',
              role: 'cancel',
              onClick: () => setConfirmRun(false),
            },
            {
              id: 'certs-renewal-run',
              label: 'Run Check',
              role: 'normal',
              onClick: startRun,
            },
          ]}
          onClose={() => setConfirmRun(false)}
        />
      )}
      {aboutWindow}
    </ClassicyApp>
  );
}
