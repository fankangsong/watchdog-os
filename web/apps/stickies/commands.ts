/**
 * Stickies 桌面命令通道：
 * 桌面图标与右键菜单的 event 会被 Classicy 持久化进 store（函数无法持久化），
 * 因此用 Classicy 官方 `registerApp` 插件前缀 `stickies:` 把 action 写入
 * `apps[APP_ID].data` 的请求计数器，React 组件订阅计数器执行真实逻辑。
 */
import { registerApp, type ActionMessage, type ClassicyStore } from '@classicy/classicy';
import {
  APP_ID,
  APP_NAME,
  ICON,
  STICKIES_ACTION_NEW_PINNED,
  STICKIES_ACTION_OPEN_MANAGER,
} from './lib';

export interface StickiesAppData {
  openManagerCount?: number;
  newPinnedCount?: number;
  [key: string]: unknown;
}

function appDataOf(ds: ClassicyStore): StickiesAppData {
  const app = ds.System.Manager.Applications.apps[APP_ID];
  if (!app) return {};
  app.data = (app.data ?? {}) as typeof app.data;
  return app.data as StickiesAppData;
}

registerApp({
  id: APP_ID,
  description: 'Persistent notes with desktop pinning and manager windows.',
  prefix: 'stickies:',
  handler: (ds: ClassicyStore, action: ActionMessage) => {
    if (!ds.System.Manager.Applications.apps[APP_ID]) {
      ds.System.Manager.Applications.apps[APP_ID] = {
        id: APP_ID,
        name: APP_NAME,
        icon: ICON,
        open: false,
        windows: {},
        data: {},
      } as (typeof ds.System.Manager.Applications.apps)[string];
    }
    const data = appDataOf(ds);
    if (action.type === STICKIES_ACTION_OPEN_MANAGER) {
      data.openManagerCount = (data.openManagerCount ?? 0) + 1;
    } else if (action.type === STICKIES_ACTION_NEW_PINNED) {
      data.newPinnedCount = (data.newPinnedCount ?? 0) + 1;
    }
    return ds;
  },
  actions: {
    [STICKIES_ACTION_OPEN_MANAGER]: {
      description: 'Open the Stickies manager window.',
    },
    [STICKIES_ACTION_NEW_PINNED]: {
      description: 'Create a new note pinned to the desktop.',
    },
  },
});

export function readStickiesCommands(ds: ClassicyStore): { openManagerCount: number; newPinnedCount: number } {
  const data = (ds.System.Manager.Applications.apps[APP_ID]?.data ?? {}) as StickiesAppData;
  return {
    openManagerCount: data.openManagerCount ?? 0,
    newPinnedCount: data.newPinnedCount ?? 0,
  };
}
