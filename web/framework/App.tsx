import { useEffect, useRef, useState } from 'react';
import { fetchSetupStatus, probeAuth, type SetupStatus } from '../api';
import { consumeSignedOutFlag, endSession } from '../common/session';
import { LoginApp } from './LoginApp';
import { SetupApp } from './SetupApp';
import { Desktop, resetRestoredDesktopApps } from '../desktop/Desktop';

type Stage = 'checking' | 'setup' | 'login' | 'desktop';

// 启动状态机：checking → setup | login | desktop（Setup 完成后热切换，不再有 restart 阶段）
export function App() {
  const [stage, setStage] = useState<Stage>('checking');
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  // 只判定一次：StrictMode 下 effect 会跑两遍，「刚退出」标记被第一遍消费后，
  // 第二遍的探测会把用户又弹回桌面（探测在服务不可达时按已登录处理）
  const settled = useRef(false);

  // 进入桌面统一入口：先关闭 classicy 持久化恢复的应用，保证进入桌面不自动启动任何应用
  const enterDesktop = () => {
    resetRestoredDesktopApps();
    setStage('desktop');
  };

  useEffect(() => {
    if (settled.current) return;
    settled.current = true;
    // 刚退出（主动 Sign Out 或 401 收尾）：直接落登录页，不再探测
    if (consumeSignedOutFlag()) {
      setStage('login');
      return;
    }
    const probe = () => {
      // 静默探测：401 表示「未登录」而非「会话失效」，因此不会触发全局登出
      probeAuth().then((ok) => (ok ? enterDesktop() : setStage('login')));
    };
    fetchSetupStatus()
      .then((status) => {
        if (!status.initialized) {
          setSetupStatus(status);
          setStage('setup');
        } else {
          probe();
        }
      })
      .catch(() => probe());
  }, []);

  // 探测期间不渲染任何界面
  if (stage === 'checking') return null;
  if (stage === 'setup' && setupStatus) {
    return <SetupApp status={setupStatus} onLoginReady={() => setStage('login')} />;
  }
  // 退出（主动 Sign Out 或任一接口 401）统一走 endSession：清本地会话存储 + 整页重载回登录页
  if (stage === 'desktop') return <Desktop onLogout={endSession} />;
  return <LoginApp onSuccess={enterDesktop} />;
}
