// 已选文件卡：图标 + 名称/路径/大小/修改时间 + 换选/转换操作
import { ClassicyButton } from '@classicy/classicy';
import type { FsEntry } from '../../../api';
import { fmtBytes } from '../../../utils/format';
import { fmtDate, iconFor } from '../lib';

interface ConverterFileCardProps {
  file: FsEntry;
  canConvert: boolean;
  busy: boolean;
  onChoose: () => void;
  onConvert: () => void;
}

export function ConverterFileCard({ file, canConvert, busy, onChoose, onConvert }: ConverterFileCardProps) {
  return (
    <>
      <div className="sp-conv-file">
        <img className="sp-conv-file-icon" src={iconFor(file)} alt="" draggable={false} />
        <div className="sp-conv-file-meta">
          <span className="sp-conv-file-name" title={file.name}>
            {file.name}
          </span>
          <span className="sp-conv-file-path" title={file.path}>
            {file.path}
          </span>
          <span className="sp-conv-file-sub">
            {file.type === 'dir'
              ? 'Folder'
              : `${fmtBytes(file.size)} · Modified ${file.mtime ? fmtDate(file.mtime) : '—'}`}
          </span>
        </div>
        <div className="sp-conv-file-actions">
          <ClassicyButton disabled={busy} onClickFunc={onChoose}>
            Choose Another…
          </ClassicyButton>
          <ClassicyButton isDefault disabled={!canConvert || busy} onClickFunc={onConvert}>
            Convert…
          </ClassicyButton>
        </div>
      </div>
      {!canConvert && !busy && (
        <div className="sp-conv-warn">
          Converter supports .heic / .heif pictures — choose another file.
        </div>
      )}
    </>
  );
}
