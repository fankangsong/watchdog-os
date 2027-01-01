import { useEffect } from 'react';
import { dispatch } from '@classicy/classicy';
import {
  APP_ID,
  APP_NAME,
  ICON,
  STICKIES_ACTION_NEW_PINNED,
  STICKIES_ACTION_OPEN_MANAGER,
} from '../lib';

/**
 * 桌面上的 Stickies 图标：由 Desktop 壳显式注册（不随 ClassicyApp 自动建图标），
 * 双击派发打开管理器 action；右键菜单提供 Open Stickies 与 New Desktop Note。
 * 重复派发 ClassicyDesktopIconAdd 会原地更新 event/contextMenu 并保留用户拖动的图标位置。
 */
export function StickiesDesktopIcon() {
  useEffect(() => {
    const sync = () => {
      dispatch({
        type: 'ClassicyDesktopIconAdd',
        app: { id: APP_ID, name: APP_NAME, icon: ICON },
        label: APP_NAME,
        kind: 'icon',
        noLaunch: true,
        event: STICKIES_ACTION_OPEN_MANAGER,
        eventData: {},
        balloonHelp: 'Double-click to manage notes. Pinned notes stay on the desktop.',
        contextMenu: [
          {
            id: 'stickies-icon-open',
            title: 'Open Stickies',
            isDefault: true,
            event: STICKIES_ACTION_OPEN_MANAGER,
            eventData: {},
          },
          {
            id: 'stickies-icon-new',
            title: 'New Desktop Note',
            event: STICKIES_ACTION_NEW_PINNED,
            eventData: {},
          },
        ],
      });
    };
    sync();
    return () => {
      dispatch({ type: 'ClassicyDesktopIconRemove', app: { id: APP_ID } });
    };
  }, []);
  return null;
}
