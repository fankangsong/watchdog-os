// Certificates 帮助窗口：条件渲染（同 camera Help 窗配方，避免 classicy 常驻未开窗口抢焦点）；
// 窗口高度贴合内容（initialSize 高 0），桌面过矮时由 whenCapped 出外观原生滚动条。
import { ClassicyKbd, ClassicyWindow } from '@classicy/classicy';
import { APP_ID, HELP_WIN_ID, ICON } from '../lib';

export function CertsHelpWindow({ onClose }: { onClose: () => void }) {
  return (
    <ClassicyWindow
      id={HELP_WIN_ID}
      title="Certificates Help"
      icon={ICON}
      appId={APP_ID}
      closable
      resizable={false}
      zoomable={false}
      collapsable={false}
      scrollable="whenCapped"
      initialSize={[480, 0]}
      initialPosition={['center', 'center']}
      onCloseFunc={onClose}
    >
      <div className="ptc-help">
        <div className="ptc-help-title">How It Works</div>
        <ol className="ptc-help-list">
          <li>
            The sidebar lists monitored domains with a status dot and remaining days; select one to view its details.
          </li>
          <li>
            The <b>Runway</b> bar spans the certificate's validity from Issued (left) to Expires (right). Blocks
            light up on the right for the remaining validity between today and the expiry date, and shrink toward
            the right edge as expiry approaches (empty once expired). Hover a block for its date, or the amber
            {' '}<b>Warn</b> / red <b>Critical</b> lines (configured in Notification Center settings) for their dates.
          </li>
          <li>
            The <b>Pipeline</b> panel tracks each stage — Local acme.sh, NPM Sync, DSM (Manual) and Live TLS — and
            only shows the stages that apply to the domain.
          </li>
          <li>
            <b>History</b> merges renew.log / npm-sync.log / syno-sync.log entries by day; the filter chips narrow
            the list by source.
          </li>
        </ol>
        <div className="ptc-help-title">Notes</div>
        <ul className="ptc-help-list">
          <li>Domains without a local acme.sh certificate are probe-only (shown as External certificate).</li>
          <li>Run Renewal Check executes renew.sh on the server; domains not yet due are skipped automatically.</li>
          <li>The status bar dot mirrors overall health: red for errors, amber when the last check failed.</li>
        </ul>
        <div className="ptc-help-title">Keyboard Shortcuts</div>
        <div className="ptc-help-kbd">
          <span>
            <ClassicyKbd variant="keycaps" shortcut="⌘R" /> Refresh
          </span>
          <span>
            <ClassicyKbd variant="keycaps" shortcut="⌘," /> Settings
          </span>
        </div>
      </div>
    </ClassicyWindow>
  );
}
