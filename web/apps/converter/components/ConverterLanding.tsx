// 启动落地页：仅一个 Choose File 按钮（点击调起 Files 选文件）
import { ClassicyButton } from '@classicy/classicy';
import { ICON } from '../lib';

export function ConverterLanding({ onChoose }: { onChoose: () => void }) {
  return (
    <div className="sp-conv-landing">
      <img className="sp-conv-landing-icon" src={ICON} alt="" draggable={false} />
      <div className="sp-conv-landing-title">Convert HEIC Pictures to JPEG</div>
      <div className="sp-conv-landing-text">
        Pick a .heic / .heif picture in Files.
        <br />
        Each JPEG is saved next to its original file.
      </div>
      <ClassicyButton isDefault onClickFunc={onChoose}>
        Choose File…
      </ClassicyButton>
    </div>
  );
}
