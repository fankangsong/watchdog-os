// Converter 帮助窗口：条件渲染，避免 classicy 常驻未开窗口在 app 打开时自注册抢焦点。
import { ClassicyKbd, ClassicyWindow } from '@classicy/classicy';
import { APP_ID, HELP_WIN_ID, ICON } from '../lib';

export function ConverterHelpWindow({ onClose }: { onClose: () => void }) {
  return (
    <ClassicyWindow
      id={HELP_WIN_ID}
      title="Converter Help"
      icon={ICON}
      appId={APP_ID}
      resizable
      closable
      scrollable={false}
      initialSize={[460, 400]}
      initialPosition={['center', 'center']}
      minimumSize={[400, 320]}
      onCloseFunc={onClose}
    >
      <div className="pt-conv pt-conv-help">
        <div className="pt-conv-help-title">How to Convert</div>
        <ol className="pt-conv-help-steps">
          <li>
            Click <b>Choose File…</b> — the file chooser opens.
          </li>
          <li>
            Open a folder and double-click a <b>.heic</b> / <b>.heif</b> file to choose it
            (or select it and click <b>Choose</b>).
          </li>
          <li>
            Click <b>Convert…</b>. The JPEG is saved next to the original file.
          </li>
          <li>
            When finished, copy the export address from the <b>Export</b> panel or download the JPEG.
          </li>
        </ol>
        <div className="pt-conv-help-title">Notes</div>
        <ul className="pt-conv-help-notes">
          <li>Only the primary image of the file is converted.</li>
          <li>EXIF orientation is applied automatically — portrait iPhone photos stay upright.</li>
          <li>An existing JPEG with the same name is never overwritten without confirmation.</li>
          <li>Conversion runs on the server with FFmpeg; files never leave this machine.</li>
        </ul>
        <div className="pt-conv-help-title">Keyboard Shortcuts</div>
        <div className="pt-conv-help-kbd">
          <span>
            <ClassicyKbd variant="keycaps" shortcut="⌘O" /> Choose File
          </span>
          <span>
            <ClassicyKbd variant="keycaps" shortcut="⌘E" /> Convert
          </span>
          <span>
            <ClassicyKbd variant="keycaps" shortcut="↩" /> Confirm in chooser
          </span>
          <span>
            <ClassicyKbd variant="keycaps" shortcut="Esc" /> Cancel choosing
          </span>
        </div>
      </div>
    </ClassicyWindow>
  );
}
