// 来源面板空闲态：图标徽章 + 标题 + 说明 + 默认 Choose File 按钮
import { ClassicyButton } from '@classicy/classicy';
import { ICON } from '../lib';

export function ConverterLanding({ onChoose }: { onChoose: () => void }) {
  return (
    <div className="pt-conv-landing">
      <div className="pt-conv-landing-badge">
        <img className="pt-conv-landing-icon" src={ICON} alt="" draggable={false} />
      </div>
      <div className="pt-conv-landing-title">Choose a HEIC picture</div>
      <div className="pt-conv-landing-text">
        Pick a .heic or .heif picture. The JPEG is written next to the original file.
      </div>
      <ClassicyButton isDefault onClickFunc={onChoose}>
        Choose File…
      </ClassicyButton>
    </div>
  );
}
