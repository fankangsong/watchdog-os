import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { fetchSetupStatus, probeAuth, type SetupStatus } from '../api';
import { consumeSignedOutFlag, endSession } from '../common/session';
import { useLayoutMode } from '../utils/responsive';
import { LoginApp } from './LoginApp';
import { SetupApp } from './SetupApp';
import { hideBootSplash } from './bootSplash';
import { Desktop, resetRestoredDesktopApps } from '../desktop/Desktop';

// 移动壳只在 layout === 'mobile' 时挂载：条件动态 import 让桌面端构建不产出/不加载该 chunk
const Mobile = lazy(() => import('../desktop/Mobile').then((m) => ({ default: m.Mobile })));

type Stage = 'checking' | 'setup' | 'login' | 'desktop';

// 启动状态机：checking → setup | login | desktop（Setup 完成后热切换，不再有 restart 阶段）
export function App() {
  // 布局档位必须在任何早退 return 之前订阅（Rules of Hooks）；
  // 只订阅档位原始值，任意 1px resize 不重渲染，仅跨断点（跨 768）触发壳层互切
  const layout = useLayoutMode();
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

  // 壳即将真正绘制时收起 index.html 的启动闪屏：登录 / Setup / 桌面档在 stage 切换后收；
  // 移动档等 Mobile chunk 就绪、壳实际挂载后再收（Mobile.tsx 挂载 effect 负责），避免 fallback 空窗
  useEffect(() => {
    if (stage !== 'checking' && !(stage === 'desktop' && layout === 'mobile')) hideBootSplash();
  }, [stage, layout]);

  // 移动档在登录前预取 Mobile chunk：与探测请求并行，登录提交完成时 chunk 已就绪（lazy 同源去重）
  useEffect(() => {
    if (layout === 'mobile' && stage !== 'desktop') void import('../desktop/Mobile');
  }, [layout, stage]);

  // 探测期间不渲染任何界面
  if (stage === 'checking') return null;
  if (stage === 'setup' && setupStatus) {
    return <SetupApp status={setupStatus} onLoginReady={() => setStage('login')} />;
  }
  // 布局档位决定壳：手机宽走 Mobile（仅挂载已适配移动端的应用），桌面/平板走完整 Desktop。
  // 档位变化（跨 768）时两壳互切，当前壳内的应用状态随之重置（见 mobile-adaptation 计划假设 2）。
  if (stage === 'desktop') {
    return layout === 'mobile' ? (
      <Suspense fallback={null}>
        <Mobile onLogout={endSession} />
      </Suspense>
    ) : (
      <Desktop onLogout={endSession} />
    );
  }
  return <LoginApp onSuccess={enterDesktop} />;
}
