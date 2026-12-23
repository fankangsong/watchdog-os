// 应用菜单通用「退出」项：经 requestClassicyAppQuit 退出——先跑应用的
// quit guard（未注册时直接放行），通过后才派发 ClassicyAppClose 关闭应用
// 全部窗口；有未保存数据的应用（editor 范式）注册守卫后自动被询问。
// 菜单树中存在 title "Quit" 的项会抑制 ClassicyApp 自动追加 File ▸ Quit。
import { requestClassicyAppQuit } from '@classicy/classicy';
import type { ClassicyMenuItem } from '@classicy/classicy';

// appName / icon 仅为兼容既有调用点保留（退出动作只依赖 appId）
export function quitMenuItem(appId: string, _appName: string, _icon: string): ClassicyMenuItem {
  return {
    id: `${appId}-m-quit`,
    title: 'Quit',
    keyboardShortcut: '⌥Q',
    onClickFunc: () => {
      void requestClassicyAppQuit(appId);
    },
  };
}
