# demo 资产映射

## 共享 Platinum 块（`demo/platinum-ui/platinum/`，只读参考）

| 文件 | 作用 | 在 web 中的处理方式 |
| --- | --- | --- |
| `tokens.css` | 颜色与字体变量 | 数值用于校准主题/自有 token；不全局引入 |
| `chrome.css` | 窗口、标题条、关闭盒、按钮、状态栏 | 外壳由 Classicy 提供；只取状态栏等自有内容区规则 |
| `scrollbar.css` | Platinum 滚动条 | Classicy 原生滚动条优先，不覆盖 |
| `controls.css` | `button.ghost` 与输入框 | 像素数值移植到自有命名空间；Classicy 控件能覆盖时直接用原生 |
| `checkbox.css` | 复选框 | 同上 |
| `menu.css` / `menu.js` | 菜单下拉 | 菜单栏由 Classicy 提供；内容区弹出菜单取行为参考 |
| `popup.css` / `combo.css` | 弹出菜单与组合按钮 | 内容区自绘时取数值参考 |
| `dialog.css` / `dialog.js` | 对话框与警告 | 对话框外壳用 ClassicyAlert / ClassicyWindow；内容区取数值参考 |

这些文件使用全局选择器（`button`、`input`、`.window` 等）。**不要**复制到 `web/` 并全局引入；只把需要的数值与规则落到 `wd-*`/`pt-*` 自有命名空间。

## 页面与 web 应用内容区

| demo 页面 | 对应 web 应用内容区 | 主要 CSS | 行为 JS |
| --- | --- | --- | --- |
| `login.html` | 登录/启动阶段（现有实现） | `css/login.css` | `js/login.js` |
| `desktop.html` | 桌面外壳（Classicy 原生，仅作视觉对照） | `css/desk.css` | `js/desk.js` |
| `monitor.html` | 系统监控内容区 | `css/monitor.css` | `js/monitor.js` |
| `files.html` | Files（srv-finder.app）内容区 | `css/files.css` | `js/files.js` |
| `terminal.html` | Terminal 内容区 | `css/terminal.css` | `js/terminal.js` |
| `chat.html` | Chat 内容区（首个样板） | `css/chat.css` | `js/chat.js` |
| `code-editor.html` | Editor 内容区 | `css/code-editor.css` | `js/code-editor.js` |
| `controls.html` / `dialogs.html` / `window.html` | 控件与窗口四区布局验收基准（侧栏 / 顶部工具栏 / 底部状态栏 / 右侧扩展栏） | `platinum/*`、`css/window.css` | `js/controls.js` / `dialogs.js` / `window.js` |
| `index.html` / `boot.html` | 启动与导航 | `css/demo.css` | `js/boot.js` |

`img/` 是像素图标，`img/mac-os-default.png` 是桌面图案。需要位图时复用现有资源，避免重画。

## 移植纪律

- 静态 JS 的 `state` 与 DOM 操作只用来理解状态机；React 中改为 props/state/ref/effect。
- 复制 CSS 数值时保留 `box-shadow` 每一层；少一层就少一条 1px 线。
- `menu.js` / `dialog.js` 的键盘与指针追踪是参考实现；React 内容区必须覆盖同样的边界行为。
- 不要重写 demo 中的 exe 路径或示例标识符；它们是上游来源标记。
