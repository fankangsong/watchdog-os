import ledgerIcon from '../../assets/icons/ledger.svg?no-inline';

/** 应用 id / 名称 / 图标：供入口与各子 Tab 共用，避免多处重复声明漂移 */
export const APP_ID = 'srv-ledger.app';
export const APP_NAME = 'Ledger';
/** 应用图标：自绘 SVG（金币：厚度 + 16 齿滚花币缘 + ¥ 压印；由 tools/pixel-icon.py 生成），见 web/assets/icons/ledger.svg */
export const ICON = ledgerIcon;

export type TabKey = 'import' | 'transactions' | 'reports' | 'maintenance';

/**
 * Tab 标题即 ClassicyTabs 生成的按钮 id 前缀（`${title}-tab`），供 View 菜单定位并切换。
 * 顺序即界面顺序：Import 放在第 3 位（先查流水 / 看报表，再回到导入）。
 */
export const TAB_DEFS: { key: TabKey; title: string }[] = [
  { key: 'transactions', title: 'Transactions' },
  { key: 'reports', title: 'Reports' },
  { key: 'import', title: 'Import' },
  { key: 'maintenance', title: 'Maintenance' },
];
