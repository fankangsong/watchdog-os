// 导出面板进行中态：文件名 + Platinum 理发店条纹中间态动画 + 取消。
// 服务端转换期间没有中间进度，条纹动画持续到请求返回。
import { ClassicyButton } from '@classicy/classicy';
import { ICON } from '../lib';

interface ConverterProgressProps {
  name: string;
  onCancel: () => void;
}

export function ConverterProgress({ name, onCancel }: ConverterProgressProps) {
  const stage = 'Converting HEIC on server…';
  return (
    <div className="pt-conv-job">
      <div className="pt-conv-job-head">
        <img className="pt-conv-file-icon" src={ICON} alt="" draggable={false} />
        <div className="pt-conv-job-meta">
          <span className="pt-conv-job-name" title={name}>
            {name}
          </span>
          <span className="pt-conv-job-sub">HEIC → JPEG</span>
        </div>
      </div>
      <div
        className="pt-conv-barber"
        role="progressbar"
        aria-label="Conversion in progress"
        aria-valuetext={stage}
      />
      <div className="pt-conv-job-foot">
        <span className="pt-conv-job-stage">{stage}</span>
        <ClassicyButton buttonSize="small" onClickFunc={onCancel}>
          Cancel
        </ClassicyButton>
      </div>
    </div>
  );
}
