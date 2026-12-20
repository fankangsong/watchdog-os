// Camera 帮助窗口：条件渲染，避免 classicy 常驻未开窗口在 app 打开时自注册抢焦点。
import { ClassicyKbd, ClassicyWindow } from '@classicy/classicy';
import { APP_ID, HELP_WIN_ID, ICON } from '../lib';

export function CameraHelpWindow({ onClose }: { onClose: () => void }) {
  return (
    <ClassicyWindow
      id={HELP_WIN_ID}
      title="Camera Help"
      icon={ICON}
      appId={APP_ID}
      resizable
      closable
      scrollable={false}
      initialSize={[480, 440]}
      initialPosition={['center', 'center']}
      minimumSize={[400, 340]}
      onCloseFunc={onClose}
    >
      <div className="pt-cam-help">
        <div className="pt-cam-help-title">How to Use Camera</div>
        <ol className="pt-cam-help-steps">
          <li>
            Opening Camera starts the live view from the server camera. While the server is capturing, no other
            program can use the camera.
          </li>
          <li>
            Choose <b>Photo</b> or <b>Video</b> at the bottom of the window.
          </li>
          <li>
            In Photo mode click the white shutter button to save a picture. Enable <b>High-Quality Photos</b> in
            Settings to capture at 1600 × 1200 with a brief preview pause.
          </li>
          <li>
            In Video mode click the red button to start recording and click the red stop square to finish. Videos
            include microphone audio when an input is available.
          </li>
          <li>
            Click the thumbnail at the bottom-left to open the album, view or play items, and delete them.
          </li>
          <li>
            Closing the window or quitting releases the camera after a short idle timeout; an active recording is
            stopped and saved first.
          </li>
        </ol>
        <div className="pt-cam-help-title">Notes</div>
        <ul className="pt-cam-help-notes">
          <li>Photos are saved to ~/Pictures and videos to ~/Videos on the server (configurable in Settings).</li>
          <li>Camera runs on Linux servers with a V4L2 camera and FFmpeg; Windows is not supported.</li>
          <li>Recordings stop automatically at the configured maximum length.</li>
          <li>Preview is served as MJPEG over this panel; only one recording can run at a time.</li>
        </ul>
        <div className="pt-cam-help-title">Keyboard Shortcuts</div>
        <div className="pt-cam-help-kbd">
          <span>
            <ClassicyKbd variant="keycaps" shortcut="⌘P" /> Take Photo
          </span>
          <span>
            <ClassicyKbd variant="keycaps" shortcut="⌘R" /> Start / Stop Recording
          </span>
          <span>
            <ClassicyKbd variant="keycaps" shortcut="⌘L" /> Open Album
          </span>
          <span>
            <ClassicyKbd variant="keycaps" shortcut="⌘," /> Settings
          </span>
        </div>
      </div>
    </ClassicyWindow>
  );
}
