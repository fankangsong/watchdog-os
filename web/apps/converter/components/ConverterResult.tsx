// 导出面板完成态：输出文件信息 + 可复制的导出地址 + 下载。
import { useEffect, useRef, useState } from 'react';
import { ClassicyButton } from '@classicy/classicy';
import { fsRawUrl } from '../../../api';
import { copyText } from '../../../utils/clipboard';
import { fmtBytes } from '../../../utils/format';
import { JPEG_ICON, type ConvResult } from '../lib';

type CopyState = 'idle' | 'copied' | 'failed';

interface ConverterResultProps {
  result: ConvResult;
  /** 回路闭环：结果态直接发起下一张（打开文件选择器） */
  onChooseAnother: () => void;
}

export function ConverterResult({ result, onChooseAnother }: ConverterResultProps) {
  const [copyState, setCopyState] = useState<CopyState>('idle');
  const timerRef = useRef<number | null>(null);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  // 切换结果时复位复制反馈，卸载时清理计时器
  useEffect(() => {
    setCopyState('idle');
    return clearTimer;
  }, [result.path]);

  const handleCopy = async () => {
    const ok = await copyText(result.path);
    setCopyState(ok ? 'copied' : 'failed');
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setCopyState('idle');
    }, 1800);
  };

  const handleDownload = () => {
    const a = document.createElement('a');
    a.href = fsRawUrl(result.path, true);
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const feedback =
    copyState === 'copied'
      ? 'Address copied to clipboard.'
      : copyState === 'failed'
        ? 'Could not copy — select the address and copy it manually.'
        : 'Saved next to the original picture.';

  return (
    <div className="pt-conv-result">
      <div className="pt-conv-result-head">
        <img className="pt-conv-file-icon" src={JPEG_ICON} alt="" draggable={false} />
        <div className="pt-conv-result-meta">
          <span className="pt-conv-result-name" title={result.name}>
            {result.name}
          </span>
          <span className="pt-conv-result-sub">
            JPEG · {fmtBytes(result.size)} · Quality {result.qualityLabel}
          </span>
        </div>
        <span className="pt-conv-result-tag">Saved</span>
      </div>

      <div className="pt-conv-result-field">
        <span className="pt-conv-result-label">Export Address</span>
        <div className="pt-conv-addr-row">
          <div className="pt-conv-addr" title={result.path} role="textbox" aria-readonly="true" aria-label="Export address">
            {result.path}
          </div>
          <ClassicyButton onClickFunc={() => void handleCopy()}>
            {copyState === 'copied' ? 'Copied' : 'Copy'}
          </ClassicyButton>
        </div>
      </div>

      <div className="pt-conv-result-foot">
        <span
          className={`pt-conv-result-feedback${copyState === 'copied' ? ' ok' : copyState === 'failed' ? ' err' : ''}`}
          role="status"
        >
          {feedback}
        </span>
        <span className="pt-conv-result-foot-actions">
          <ClassicyButton isDefault onClickFunc={onChooseAnother}>
            Choose Another…
          </ClassicyButton>
          <ClassicyButton onClickFunc={handleDownload}>Download</ClassicyButton>
        </span>
      </div>
    </div>
  );
}
