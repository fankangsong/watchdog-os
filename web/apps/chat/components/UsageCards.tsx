import type { BigmodelBalance, DeepseekBalance } from '../../../api';
import type { UsageCard } from '../lib';

// UsageCard 定义于 ../lib（供 index 与组件共用），此处转发导出以保持原模块公开面
export type { UsageCard } from '../lib';

/** 用量卡片通用状态行（loading / error 态；ok 态返回 null 由各卡片自渲染） */
export function UsageState({ state }: { state: UsageCard<unknown> }) {
  if (state.status === 'loading') return <div className="wd-usage-state">Loading…</div>;
  if (state.status === 'error') {
    return <div className="wd-usage-state err">{state.disabled ? 'Not configured' : state.error}</div>;
  }
  return null;
}

/** DeepSeek 余额卡片内容（ok 态）：状态灯 + 多币种余额（总/赠金/充值） */
export function UsageDeepseekCard({ state }: { state: UsageCard<DeepseekBalance> }) {
  // 非 ok 态交给 UsageState 渲染（loading / error / 未配置）；ok 态才渲染余额
  if (state.status !== 'ok') return <UsageState state={state} />;
  const d = state.data;
  if (!d) return null;
  return (
    <>
      <div className={`wd-usage-avail ${d.is_available ? 'ok' : 'bad'}`}>
        {d.is_available ? 'Available' : 'Insufficient balance'}
      </div>
      {(d.balance_infos ?? []).map((b) => (
        <div key={b.currency} className="wd-usage-balance">
          <div className="wd-usage-balance-line">
            <span className="wd-usage-currency">{b.currency}</span>
            <span className="wd-usage-total">{b.total_balance}</span>
          </div>
          <div className="wd-usage-sub">
            Granted {b.granted_balance} · Topped up {b.topped_up_balance}
          </div>
        </div>
      ))}
    </>
  );
}

/** BigModel 余额卡片内容（ok 态）：可用余额大字 + 余额/充赠/累计消费明细 */
export function UsageBigmodelCard({ state }: { state: UsageCard<BigmodelBalance> }) {
  if (state.status !== 'ok') return <UsageState state={state} />;
  const b = state.data;
  if (b && b.success === false) return <div className="wd-usage-state err">{b.msg || 'Upstream error'}</div>;
  const a = b?.data;
  if (!a) return <div className="wd-usage-state">No balance data</div>;
  const fmt = (n?: number | null) => (typeof n === 'number' ? n.toFixed(2) : '—');
  return (
    <>
      <div className="wd-usage-balance">
        <div className="wd-usage-balance-line">
          <span className="wd-usage-currency">CNY</span>
          <span className="wd-usage-total">{fmt(a.availableBalance ?? a.balance)}</span>
        </div>
        <div className="wd-usage-sub">Available · Balance {fmt(a.balance)}</div>
      </div>
      <div className="wd-usage-sub">
        Recharged {fmt(a.rechargeAmount)} · Granted {fmt(a.giveAmount)} · Spent {fmt(a.totalSpendAmount)}
      </div>
      {typeof a.frozenBalance === 'number' && a.frozenBalance > 0 && (
        <div className="wd-usage-sub">Frozen {fmt(a.frozenBalance)}</div>
      )}
    </>
  );
}
