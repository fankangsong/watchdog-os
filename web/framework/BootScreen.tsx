import { useEffect, useRef, useState } from 'react';
import { ClassicyStartupScreen } from '@classicy/classicy';
import { PreAuthShell } from './PreAuthShell';
import pwaIcon from '../../pwa/icons/icon-192.png';

// 与传给 ClassicyStartupScreen 的 duration 共用，避免计时器与进度条脱节
const STARTUP_DURATION = 1000;

/**
 * Classicy 启动画面宿主权：动画播完且鉴权探测就绪后回调 onDone。
 * 探测先返回也不跳帧，探测迟迟不返回则停在 splash 末尾等待。
 */
export function BootScreen({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const [animDone, setAnimDone] = useState(false);
  // 只通知一次：StrictMode 下 effect 会跑两遍，避免 onDone 触发两次
  const notified = useRef(false);

  useEffect(() => {
    const t = setTimeout(() => setAnimDone(true), STARTUP_DURATION);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (animDone && ready && !notified.current) {
      notified.current = true;
      onDone();
    }
  }, [animDone, ready, onDone]);

  // PreAuthShell 提供主题变量与开机音所需的 store；不设 defaultMuted，保留 ClassicyBoot。
  return (
    <PreAuthShell>
      <ClassicyStartupScreen
        duration={STARTUP_DURATION}
        logo={pwaIcon}
        wordmark="WatchDog OS"
      />
    </PreAuthShell>
  );
}
