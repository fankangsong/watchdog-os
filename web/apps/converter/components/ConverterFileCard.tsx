// 来源面板已选态：文件头 + 白纸属性列表 + 换选/转换操作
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
    <div className="pt-conv-source">
      <div className="pt-conv-file-head">
        <img className="pt-conv-file-icon" src={iconFor(file)} alt="" draggable={false} />
        <div className="pt-conv-file-meta">
          <span className="pt-conv-file-name" title={file.name}>
            {file.name}
          </span>
          <span className="pt-conv-file-kind">
            {file.type === 'dir' ? 'Folder' : 'HEIC / HEIF picture'}
          </span>
        </div>
      </div>

      <div className="pt-conv-facts">
        <div className="pt-conv-fact">
          <span className="pt-conv-fact-k">Path</span>
          <span className="pt-conv-fact-v" title={file.path}>
            {file.path}
          </span>
        </div>
        <div className="pt-conv-fact">
          <span className="pt-conv-fact-k">Size</span>
          <span className="pt-conv-fact-v">{file.type === 'dir' ? '—' : fmtBytes(file.size)}</span>
        </div>
        <div className="pt-conv-fact">
          <span className="pt-conv-fact-k">Modified</span>
          <span className="pt-conv-fact-v">
            {file.type === 'dir' ? '—' : file.mtime ? fmtDate(file.mtime) : '—'}
          </span>
        </div>
      </div>

      {!canConvert && !busy && (
        <div className="pt-conv-warn" role="status">
          Converter supports .heic / .heif pictures — choose another file.
        </div>
      )}

      <div className="pt-conv-source-actions">
        <ClassicyButton disabled={busy} onClickFunc={onChoose}>
          Choose Another…
        </ClassicyButton>
        <ClassicyButton isDefault disabled={!canConvert || busy} onClickFunc={onConvert}>
          Convert…
        </ClassicyButton>
      </div>
    </div>
  );
}
