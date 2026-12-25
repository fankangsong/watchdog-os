import { useCallback, useState, type RefObject } from 'react';
import { readClipboardText } from '../../../utils/clipboard';
import type { TerminalScreenHandle } from './TerminalScreen';

/** 方向键 → VT 转义序列（xterm input() 原样发给 PTY） */
const ARROW_KEYS = [
  { label: '↑', data: '\x1b[A', name: 'Up arrow' },
  { label: '↓', data: '\x1b[B', name: 'Down arrow' },
  { label: '←', data: '\x1b[D', name: 'Left arrow' },
  { label: '→', data: '\x1b[C', name: 'Right arrow' },
] as const;

/** Ctrl 锁定后可点的控制字母：发 0x01–0x1a 控制字符（^a…^w），用后自复位 */
const CTRL_LETTERS = ['c', 'd', 'z', 'l', 'u', 'k', 'a', 'e', 'r', 'w'] as const;

interface TerminalKeyRowProps {
  screenRef: RefObject<TerminalScreenHandle | null>;
  fontSize: number;
  minFontSize: number;
  maxFontSize: number;
  onFontSizeDelta: (delta: number) => void;
}

/**
 * 移动端输入键条（仅 mobile 档渲染，见 TerminalWindow）：
 * Esc / Tab / 方向键 / Ctrl 锁定（锁定后点控制字母发 ^X）/ Paste / 字号增减。
 * 所有按键经 TerminalScreenHandle 直发 xterm，不在本地做按键解析。
 */
export function TerminalKeyRow({ screenRef, fontSize, minFontSize, maxFontSize, onFontSizeDelta }: TerminalKeyRowProps) {
  const [ctrl, setCtrl] = useState(false);

  const sendKey = useCallback(
    (data: string) => {
      screenRef.current?.sendKey(data);
    },
    [screenRef]
  );

  const tapControlLetter = useCallback(
    (letter: string) => {
      setCtrl(false);
      // 'a'..'w' → 0x01..0x17 控制字符（与键盘 Ctrl 组合键等价）
      sendKey(String.fromCharCode(letter.charCodeAt(0) - 96));
    },
    [sendKey]
  );

  const tapPaste = useCallback(() => {
    void readClipboardText().then((text) => screenRef.current?.paste(text));
  }, [screenRef]);

  return (
    <div className="wd-term-keys" role="toolbar" aria-label="Terminal input keys">
      {ctrl ? (
        <>
          <button
            type="button"
            className="wd-term-key wd-term-key-latch"
            aria-pressed="true"
            aria-label="Control held — tap a key"
            onClick={() => setCtrl(false)}
          >
            Ctrl
          </button>
          {CTRL_LETTERS.map((letter) => (
            <button
              key={letter}
              type="button"
              className="wd-term-key"
              aria-label={`Control+${letter.toUpperCase()}`}
              onClick={() => tapControlLetter(letter)}
            >
              {letter}
            </button>
          ))}
        </>
      ) : (
        <>
          <button type="button" className="wd-term-key" aria-label="Escape" onClick={() => sendKey('\x1b')}>
            Esc
          </button>
          <button type="button" className="wd-term-key" aria-label="Tab" onClick={() => sendKey('\t')}>
            ⇥
          </button>
          {ARROW_KEYS.map((key) => (
            <button
              key={key.name}
              type="button"
              className="wd-term-key"
              aria-label={key.name}
              onClick={() => sendKey(key.data)}
            >
              {key.label}
            </button>
          ))}
          <button
            type="button"
            className="wd-term-key"
            aria-pressed="false"
            aria-label="Hold Control for next key"
            onClick={() => setCtrl(true)}
          >
            Ctrl
          </button>
          <button type="button" className="wd-term-key" aria-label="Paste" onClick={tapPaste}>
            Paste
          </button>
        </>
      )}
      <span className="wd-term-keys-sep" aria-hidden="true" />
      <button
        type="button"
        className="wd-term-key"
        aria-label="Smaller font"
        disabled={fontSize <= minFontSize}
        onClick={() => onFontSizeDelta(-1)}
      >
        A−
      </button>
      <button
        type="button"
        className="wd-term-key"
        aria-label="Larger font"
        disabled={fontSize >= maxFontSize}
        onClick={() => onFontSizeDelta(1)}
      >
        A+
      </button>
    </div>
  );
}
