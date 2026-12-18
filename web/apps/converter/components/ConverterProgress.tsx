// 转换进度区（任务进行中显示）：当前文件名 + 取消
import { ClassicyBalloonHelp, ClassicyButton } from '@classicy/classicy';

interface ConverterProgressProps {
  name: string;
  onCancel: () => void;
}

export function ConverterProgress({ name, onCancel }: ConverterProgressProps) {
  return (
    <div className="sp-conv-progress">
      <span className="sp-conv-progress-name" title={name}>
        {name}
      </span>
      <span className="sp-conv-progress-label">Converting…</span>
      <ClassicyBalloonHelp content="Cancel conversion">
        <ClassicyButton buttonSize="small" padding="sm" margin="sm" onClickFunc={onCancel}>
          ×
        </ClassicyButton>
      </ClassicyBalloonHelp>
    </div>
  );
}
