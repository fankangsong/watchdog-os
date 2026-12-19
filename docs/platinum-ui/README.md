# Platinum UI 设计规范调研笔记

参考项目：[livid/exe](https://github.com/livid/exe)（本地完整浅克隆：`.ref/upstream`，提交 `1f405ad`）。

上游项目的 Web UI 是 Mac OS 9 的 **Platinum** 外观，桌面、系统应用与公开站点共用同一套视觉规则。

## 在本项目中的使用方式

本目录是 Platinum 视觉规范与静态 demo 的原样参考。项目中的 UI 设计与 Classicy 组件使用流程见 [`docs/ui-design-workflow.md`](../ui-design-workflow.md)；需要按 Platinum 像素规范还原界面时，使用 [`skills/platinum-ui/`](../../skills/platinum-ui/SKILL.md)，其适用范围与边界由 skill 自身规定。下方速览表仅作索引，数值以 `platinum.md` 原文为准。

权威设计文档是 [`docs/platinum.md`](platinum.md)（已原样复制到本目录），源码中的参考实现：

- 桌面：`internal/server/ui/index.html`（窗口、标题栏、菜单栏、桌面图标、Control Strip、滚动条等）
- 共享样式块：`internal/server/platinum/`（`tokens/controls/checkbox/dialog/menu/combo/scrollbar`）
- 公开站点：`internal/server/site/`（`chrome.css`、`popup.css` 来自 `github.com/livid/exe-stats`）
- 经典应用示例：`internal/server/sysapps/activity`（Activity Monitor）、`analytics` 等

## 规范要点速览

| 主题 | 规则 |
| --- | --- |
| 调色板 | `--black #262626`、`--g200 #eee`（窗口底）、`--g300 #ddd`（按钮/菜单）、`--g400 #ccc`（窗口铬）、`--g500 #bbb`、`--g600 #999`、`--g700 #808080`、`--g800 #666`、`--hl #333399`、`--lav #ccf`、`--green #1f9e33`、`--red #cc3333`；错误文字专用 `#7a1010` |
| 灰色文字 | `#555` 说明/标签、`#777` 次要/空状态、`#999` 最弱的 10px 元信息、`#888` 禁用/关闭 |
| 字体 | `12px/1.45 "Charcoal", "Chicago", "Geneva", "Lucida Grande", …`；等宽 `--mono`（Monaco）；状态行/图标标签 11px，次要元信息 10px；仅 Welcome 标题 18px |
| 窗口 | `#ccc` 体、1px `#262626` 边、2px 硬阴影、内嵌白/`#999` 斜面；13px 标题栏按钮（关闭/缩放/折叠），2px 行 `#fff/#777` 条纹；告警栏用红条纹 `#fcc` + `#fff/#f66` |
| 内框 | 4px 内缩的凹陷框 `.win-frame`：1px 黑边 + 白/`#999` 外层斜边，内容底色 `#eee` 或白色纸面 |
| 按钮 | 高 20px、`#ddd` 面、1px 黑边、3px 圆角、粗体 12px、`padding: 2px 13px`、四层内斜面；按下 `#666` 白字；禁用无斜面 `#888` 边 `#777` 字；默认按钮 2px 黑圈外扩 1px；危险 `.danger`、二次确认 `.armed` |
| 文本域 | 白底、1px 黑边、高 20px、`2px 5px` 内边距，外侧凹陷阴影 `#999`（上/左）与 `#fff`（下/右）；聚焦 2px `#9999fe` 环；禁用 `#eee`/`#888` |
| 复选框 | 12px 白框 + 1px 黑边 + 10px 像素对勾，标签距 5px，键盘聚焦 2px `#9999fe` 环 |
| 菜单 | 上下文菜单 `#ddd`、`#eee`（菜单栏）、1px 黑边、白/`#bbb` 内斜边、2px 硬阴影；行高 24px、选中 `--hl` 白字、禁用 `#888`；分隔线 1px `#999` + 1px 白 |
| 对话框 | 12% 黑遮罩 `.veil`；面板 `.dlg` 330px 宽（可覆盖）、`#ddd`、12px 内边距、标题粗体 12px 下距 10px；按钮右下、间距 12px、按钮宽 58px、默认按钮最右；Tab 锁在面板内 |
| 状态栏 | 总高 15px：1px 黑顶线 + 14px `#ddd` 面、11px `#333`；`overflow: clip` |
| 滚动条 | 15px 像素采样块：轨道 `#777/#888/#aaa/#bbb/#ccc`，滑块 `#ccccff/#9999ff/#6666cc` 带棱纹，16px 箭头按钮，双状态（可滚/空条） |
| 标签页 | 梯形标签，激活页签高 25px、向下压过面板边 3px |
| 布局 | 控件高 20px；OK/Cancel 宽 58px；按钮间距 12px；距窗口边缘 12px；同组 4–6px，组间 16px；复选框 5px 到标签 |
| 交互 | 全局 `cursor: default`、`user-select: none`；没有 hover 态，只有按下 `:active`（菜单行与明确要求的控件除外）；一切动效遵守 `prefers-reduced-motion` |
| 图标 | 32×32 `crispEdges` 像素 SVG、整数坐标、纯黑描边、纯白高光、阴影用 0.2–0.5 黑色；列表/菜单缩放为 16px；先目视检查 1× |
| 夜间模式 | 服务端按语义替换颜色变量；夜间值：窗口 `#3b3b3b`、按钮/条/对话框 `#4a4a4a`、白框 `#1c1c1c`、菜单/页签 `#2b2b2b`、文字 `#e2e2e2`、链接 `#a9a9ff`、高光 `#3d3dad`；滚动条改为石墨灰阶 |
| 桌面 | 菜单栏 20px；桌面图案 `#ccf` 上铺 OS 9 默认图案；桌面图标 32px + 11px 白字 1px 黑描影；Control Strip 左下 24px、像素级复刻 |
| 应用形态 | 单 `index.html` + 原生 JS + 内联 CSS，无框架无 CDN；共享块以 `<link>` 引入、不复制 |

## 本地已获取的参考

- `.ref/upstream/`：完整浅克隆（含桌面、系统应用、设计文档）
- `docs/platinum-ui/platinum.md`：设计规范原文
- `demo/platinum-ui/platinum/`：从仓库原样复制的共享样式/脚本块（`tokens.css`、`controls.css`、`checkbox.css`、`menu.css`、`menu.js`、`scrollbar.css`、`dialog.css`、`dialog.js`、`combo.css`、`popup.css`、`chrome.css`）
- `demo/platinum-ui/img/`：桌面默认图案 `mac-os-default.png` 与系统应用 32px 像素图标

## 静态 Demo（`demo/platinum-ui/`）

直接用浏览器打开 `demo/platinum-ui/index.html`（纯静态、无需构建或服务器）。

| 页面 | 内容 |
| --- | --- |
| `index.html` | Demo 索引 + 调色板 / 字体 / 控件尺寸速查 |
| `desktop.html` | Mac OS 9 桌面：菜单栏与下拉菜单、桌面图案与图标、可拖拽/置顶/关闭/折叠/缩放窗口、Control Strip、时钟 |
| `controls.html` | 控件标本：按钮各状态与二次确认、文本域、复选框、弹出菜单、组合按钮、Platinum 菜单（含图标/勾选/禁用）、标签页、列表、理发店进度条 |
| `icons.html` | 图标与图标按钮标本：32×32 像素图标与 16×16 缩略图标画廊（可点选 4× 放大预览）、桌面/纸张/列表/菜单中的放置与选中态、22×20 斜面工具栏图标按钮与状态、带文字/纯图标按钮、12px currentColor 字形按钮、Software Update 52×50 大斜面按钮、Control Strip 模块磁贴 |
| `login.html` | Platinum 登录窗口：用户名、密码与「记住密码」复选框，58px 按钮组与固定高度状态行（提示/错误/成功）；演示账号 `demo` / `watchdog`，记住的凭据只保存在本机浏览器，真实应用应使用系统钥匙串 |
| `boot.html` | WatchDog OS 启动页：Logo + 字标（沿用产品启动页的衬线显示字，其余文字仍是 12px Platinum）、160 × 12 的「Starting Up…」进度条、逐个出现的扩展图标队列、等待鉴权探测的停顿；可重播、切换时长与全屏，遵守 `prefers-reduced-motion`，每个浏览器标签页只自动播放一次 |
| `dialogs.html` | 可移动红色条纹警告框、遮罩对话框（Tab 锁定/Return/Escape）、OS 9 通知条（关闭/折叠）、Stickies 便签 |
| `monitor.html` | 系统监控应用（watchdog-os 风格）：LCD 电平表、CPU 核心负载、历史柱状图、标签页（概览/进程/存储）、夜间模式切换 |
| `chat.html` | ChatApp 行为复刻（仅功能，数据为页面内示例）：服务端会话列表与新建/删除确认、流式回复与推理/工具时间线、切换会话不中断的后台运行、思考计时与停止、`/` 技能补全、模型/思考级别菜单、token 统计、用量 Dashboard；Demo 菜单可切换离线、失败与夜间等静态页无法自然到达的状态 |
| `terminal.html` | Platinum 终端窗口：12px 等宽屏幕与示例 shell、agent 会话栏、OSC 式窗口副标题、tmux 手指拖动转滚轮、手机按键行、断链时的暂存行、放置高亮环、超宽状态行 glide、grow box 与夜间桌面；Demo 菜单切换静态页无法自然到达的状态 |
| `window.html` | 窗口布局标本（Field Notes）：左侧分组侧栏（Library / Notebooks / Tags，22px 行高与计数）、顶部工具栏（带文字按钮、List/Cards 分段、排序弹出菜单、搜索框、面板开关与夜间勾选）、中间列表/卡片画布、右侧 Inspector 扩展栏（可编辑标题/笔记本/标签/星标及 Details 凹槽）与底部 15px 状态栏；分栏可拖拽或双击复位，窄屏收缩为遮罩面板 |
