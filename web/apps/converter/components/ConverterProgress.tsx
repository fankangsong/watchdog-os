// 转换进度区（任务进行中显示）：当前文件名 + Platinum 进度条 + 取消。
// 进度条用 ClassicyProgressBar 原生：解码阶段 indeterminate（barber pole），
// fsUpload 的 onProgress 一到就传 value，autoSwitch 自动切成确定进度。
import { ClassicyBalloonHelp, ClassicyButton, ClassicyProgressBar } from '@classicy/classicy';

interface ConverterProgressProps {
  name: string;
  /** 0~100；undefined 表示解码阶段（长度未知） */
  percent?: number;
  onCancel: () => void;
}

export function ConverterProgress({ name, percent, onCancel }: ConverterProgressProps) {
  const determinate = typeof percent === 'number';
  return (
    <div className="pt-conv-progress">
      <span className="pt-conv-progress-name" title={name}>
        {name}
      </span>
      <ClassicyProgressBar
        className="pt-conv-progress-bar"
        indeterminate={!determinate}
        autoSwitch
        value={determinate ? percent : 0}
        max={100}
      />
      <span className="pt-conv-progress-label">
        {determinate ? `${percent}%` : 'Converting…'}
      </span>
      <ClassicyBalloonHelp content="Cancel conversion">
        <ClassicyButton buttonSize="small" padding="sm" margin="sm" onClickFunc={onCancel}>
          ×
        </ClassicyButton>
      </ClassicyBalloonHelp>
    </div>
  );
}
