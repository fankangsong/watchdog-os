# Platinum UI 设计规范与使用指引

参考项目：[livid/exe](https://github.com/livid/exe)（本地完整浅克隆：`.ref/upstream`，提交 `1f405ad`）。上游项目的 Web UI 是 Mac OS 9 的 **Platinum** 外观，桌面、系统应用与公开站点共用同一套视觉规则。

本文件由两部分组成：

- **上半部分（本项目维护）**：使用指引、规范速览表、本地参考资料与静态 demo 索引。速览表仅作查阅入口，数值以原文为准。
- **下半部分（逐字保留的上游原文）**：从 `# Building exe's Platinum UI` 起，是颜色、排版、控件几何、像素与夜间规则的**唯一事实来源**；检索时按 `## ` 标题定位，不要改动原文。

## 在本项目中的使用方式

项目中的 UI 设计与 Classicy 组件使用流程见 [`docs/ui-design-workflow.md`](../ui-design-workflow.md)；需要按 Platinum 像素规范还原界面时，使用 [`skills/platinum-ui/`](../../skills/platinum-ui/SKILL.md)，其适用范围与边界由 skill 自身规定。

原文中的参考实现（源码位置）：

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
- 本文件下半部分「Building exe's Platinum UI」：设计规范原文（逐字复制自上游）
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
| `setup.html` | WatchDog OS 首次运行配置引导（Setup Assistant）：580 × 500 固定窗口、无状态栏与 grow box；左侧 132px 步骤栏（绿勾 / 6px 圆点加粗 / `#777`）、右侧 5 个步骤页（Start / Account / Security / Server / Review，无 Modules），收集 `config.yaml` 的 `system` 配置（访问密码、jwtSecret、会话/监听参数、publicOrigin）；校验拒绝态、Generate 密钥、Review 汇总与脱敏后的 `system` YAML 预览（password 显示 `********`、jwtSecret 仅露首尾，附 `# apps: defaults initialized automatically` 说明）、Write Config 后的完成说明或 Restart required 页；强制流程无 Cancel/关闭盒、Step x of y 窄屏步数计数与夜间桌面 |

---

# 构建 exe 的 Platinum UI

exe 的 Web UI 是 Mac OS 9 的 Platinum 外观，在其中打开的每一个应用也是如此。这是共享知识：事实来源、数值、颜色、要复制的块，以及 Livid 点名要求的规则。参考副本存在于代码中——逐字复制而非重新换肤：`internal/server/ui/index.html`（桌面）、`/www/exe-apps/Tides/index.html` 与 `Notes/index.html`（应用）、`internal/server/sysapps/bluepencil/index.html`（弹出菜单按钮）。

## 事实来源

- Mac OS 8 人机界面指南（HIG），镜像于 https://dev.os9.ca/techpubs/mac/HIGOS8Guide/（章节为 `thig-N.html`，图在 `graphics/` 下）。这是权威来源。下载一张图并用像素采样（PIL）获取精确颜色和间距；不要近似。thig-12 默认按钮（fig. 2-3 `HIG_CG-105.gif`）、thig-14 弹出菜单按钮（fig. 2-7 `HIG_CG-081.gif`）、thig-51 对话框间距、thig-52 控件布局、fig. 3-4 `HIG_CG-070.gif` 可移动告警。
- HIG 没有图示的，真实的 Mac OS 9 有：macos9.app（Infinite Mac）在浏览器中启动 OS 9。无头驱动它，用 `toDataURL` 读取 canvas（绝不用 `getContext`，那会使模拟器白屏），将像素转储为文本映射。`~/tools/playwright/ref/os9-control-strip/mac9d.js` 是完整示例；Control Strip 就是从中逐像素重建的。
- macthemes.garden 的 Platinum 数值是窗口铬的来源。

## 像素在每一个缩放下

- Livid 在 Windows 上以 150%（设备像素比 1.5）做视觉测试。以 1 / 1.25 / 1.5 / 2 倍验收，用 8 倍最近邻放大查看。
- 每条 1px 线都是自身独立盒上的 CSS border（一个元素或伪元素）。Border 在任何缩放下都精确绘制一个设备像素；背景渐变和精灵行则时而是 1 像素高、时而是 2 像素高，小三角形在顶点会长出尾巴。
- 客户机帧缓冲是位图艺术：选择整数**设备像素**缩放，除以 devicePixelRatio 得到 CSS 尺寸。整数 CSS 缩放在 Windows 150% 设置下会不均匀。保持查看器的输入缩放同步，密度变化时重新适配，并将渲染像素与原始帧缓冲比较，而不只是看窗口铬。只有 1× 放不下时才缩小。
- 带边框盒中的位图艺术（Hub 应用的绘图，`docs/hub-drawing.md`）：给图片每个源像素分配整数设备像素，其 CSS 尺寸**向上**取整到下一个 1/64px——布局保留六十四分之一并裁掉其余，256 像素在 125% 下变成了 255.996 宽。居中于遮罩上的面板随后移到设备网格上（canvas 的 rect 乘以密度，取整；遮罩固定在框架角上，浏览器把框架放在整数设备像素上，所以框架自身的位置除外）。在滚动列表中盒仍可能站在两个设备像素之间：图片的像素是均匀块，其最外层行列与边框混合。这两种情况都不是出路：Chromium 把任何小于 1px 的 border 宽度当作 1px，而 outline 有一半压在图片上。在整视口的截图上测量；裁剪到站在设备像素之间的元素的截图会被重采样，显示出屏幕上不存在的混合。
- 移动的位图艺术（Welcome 窗口的头部，一排 Mac 上的夜空）：在它自己的 canvas 上画小图，关闭平滑，blit 到一个每格持有一个设备像素的 canvas 上（`width` 和 `height` 为 CSS 盒乘以密度取整；`image-rendering: pixelated`）。一个艺术像素是 2 CSS 像素，所以在 100%、150% 和 200% 下是 2、3 或 4 个设备像素，其他缩放下是最近的整数。按得到的宽度布局场景，而不是缩放它，并把它立在盒的最后一行上，这样被奇数高度裁掉的一行就是天空的第一行。窗口偏离网格半个设备像素时，图片仍是逐格的；只有最外层一列与框架混合。色带的颜色是 canvas 自身的背景，所以第一帧之前不会闪烁。固定时钟每秒十帧（`setInterval`，步长 0.1s，所以每帧都是同一帧）；桥接的 `hide` 和隐藏标签页时停止；`prefers-reduced-motion` 时画一帧稳定帧且不开定时器。`~/tools/playwright/exe-welcome-test.js` 读回 canvas 并与屏幕比较。
- 作为位图艺术的实时数字（Activity Monitor，`sysapps/activity`）：每张图片是一个 canvas，每个 2px 艺术像素占整数设备像素，如上所述，按得到的宽度布局（CPU 的磁贴占据放得下的列），每次采样重绘。显示器是一个深色井（`#16162e`），由 Control Strip 的两个 L 嵌入窗口，`#808080` 顶和左，白底和右。有顶的数字是从左点亮的 2 像素段组成的电平表，绿色，60% 以上琥珀色，85% 以上红色；顶不是告警的数字（时钟）用单一颜色点亮，`#33bbdd`。随时间变化的数字是一行或一列一个采样，最新的在右边，颜色从空闲紫到蓝到绿到红的渐变——绝不拉伸以填充更宽的窗口：更宽的窗口显示更久以前。立了一会儿的列（一小时的平均值）后面跟着那段时间的峰值，其颜色取到显示器的 60% 处。比例尺是一个普通弹出菜单（Activity Monitor 的 "Each pixel"）：共享块围绕一个按钮，菜单的勾选在选中项旁边，不可用的项置灰。艺术旁边的文字是页面自身的字体，绝不在图片中画像素。
- 两种不同颜色的斜面在角落相遇时，浏览器会分割那个角落像素；当原始图把那个像素留为面颜色时，给每个 L 自己的盒（Control Strip 的井和磁贴）。
- 伪元素是 content-box：全局 `* { box-sizing: border-box }` 到不了 `::before` 和 `::after`。要显式声明。
- 只有字形是艺术：SVG 用 `shape-rendering: crispEdges`，在 `@media (min-resolution: 1.01dppx) and (max-resolution: 1.99dppx)` 下用 `geometricPrecision` 副本，使顶点保持干净的点。

## 调色板与字体

- 根值，桌面和每个应用相同：
  `--black #262626; --g200 #eee; --g300 #ddd; --g400 #ccc; --g500 #bbb;
  --g600 #999; --g700 #808080; --g800 #666; --hl #333399; --lav #ccf;
  --green #1f9e33; --red #cc3333`，外加 `--font` 和 `--mono`。
  高亮是 `--hl` 配白字。桌面是 Mac OS 9 的 Mac OS Default 图案铺在 `#ccf` 上，或 Apple → Appearance 设置的那个（下文，Controls）。应用不自己声明：它先链接 `<link rel="stylesheet" href="/platinum/tokens.css">`，在其他共享样式表和自身 `<style>` 之前（`internal/server/platinum/tokens.css`，桌面的值一一对应；`TestTokensAreShared` 把两者绑在一起，系统应用重复声明就失败），并在自身 `:root` 上只保留自己的（Solana 的 `--up` 和 `--down`，手机的安全边缘）。2026-11-19 之前每个应用都自己声明，三个已经分叉：`--red` 在三个向导中是 `#7a1010`，`--mono` 是三个栈加上四处写出的使用处。每个的夜间是主题管的，主题按名字知道它们（`internal/theme`，`root`；`TestRootIsTheTokens`）。
- 两种红。`--red`（`#cc3333`）是面：待删除的按钮、告警。说出了什么文字是 `#7a1010`，写出来的，11px 下足够暗可读：向导中的拒绝、对话框中失败的行、状态行的错误（Hub 应用的、Blue Pencil 的和 Dictionary 的曾用的是亮红）。
- 三种灰用于非主要文字，桌面就是这样：`#555` 用于要读的文字（便签、提示、图例、标签），`#777` 用于可以略过的文字（计数、时间、id、占位符、"none"、空状态、待定或无标题行），`#999` 用于旁边最弱的 10px 碎片（"+N"、配置文件的 id）。`#888` 是关闭的控件：菜单项、复选框标签、禁用字段的文字。中间的灰（`#666`、`#808080`）不是文字颜色；四个应用中的十五条规则用其中一个做这些工作，已合并。
- 字体是 `12px/1.45 "Charcoal", "Chicago", "Geneva", "Lucida Grande", "Lucida Sans", Geneva, Verdana, sans-serif`（`--font`）。id、路径或代码是 `--mono`，`"Monaco", ui-monospace, SFMono-Regular, Menlo, monospace`，绝不写出栈；Hub 应用在自身根上把 Berkeley Mono 放前面，直到 Livid 说每个应用用哪个字体。菜单标题、窗口标题和按钮用粗体。状态行和图标标签 11px，次要元信息 10px。绝不 13px，绝不用系统字体栈。有一行显示字体：Welcome 窗口的标题，18px 粗体在 22px 行上，旁边是 64px 图标。Dict 的欢迎页是 Livid 要求的例外：其每日词是斜体衬线显示字体，最大 46px（窄手机 38px），长词更小。它直接立在窗口的灰色上，有小装饰和日期，无面板或分节分隔线，无可见滚动条。最近的词在其下方排两列。触摸、滚轮和键盘仍可滚动短窗口。星形装饰是键盘可访问的按钮，有更大的不可见点击区域。短暂按下时星形变亮，周围淡入小像素火花，同时另一个保存的词条在加载；reduced motion 跳过动画。请求期间保持词条和最近列表位置不变。
- 在 Mac 上那个栈落在 Geneva 上，它只有一个字重：浏览器只把它加粗一点点，粗体标题读起来和下面的文字一样。公开站点（`site/site.css`）和 Platinum 站点模板用两条 `@font-face` 规则给 Geneva 配粗体，`local("Geneva")` 用于正常和 `local("Lucida Grande Bold")` 用于粗体；两个字体都没装时它们不起作用。桌面还没有。Linux 和 Windows 回落到自带粗体的字体，所以字重要在真 Mac 上判断，不在无头 Chromium 上。
- 中文和日文（Configuration → General，html 元素的 `lang`）：汉字和假名在拉丁字体之后来自语言自身的系统字体：PingFang SC、Microsoft YaHei、Noto Sans CJK SC；Osaka（Mac OS 9 画日文用的）、Hiragino、Yu Gothic、Meiryo、Noto Sans CJK JP。`lang` 选字体，所以汉字按每种语言的书写方式绘制。
- 桌面的文字用英文写，在绘制处翻译：`L("Save")`，以及 `` L`${n} items` ``（其键是 `{0} items`），在脚本中；标记自身的文字和提示由 `l10nDom` 在加载时处理（以及 `innerHTML` 窗口体设置之后）。行在 `internal/server/ui/i18n/<lang>.json` 中，英文原文到翻译；守护进程把配置的那个放进页面。新字符串在添加它的提交中在每一个目录中都有自己的行：`go test ./internal/server`（TestUITextTranslated）会叫出任何找不到的。代码绝不拿显示文字与英文比较：它把意思对应的词保留在 `data-` 属性或变量中（VM 的状态是 `data-state`，其 `vmStateText` 是画出来的）。
- 铬是 `user-select: none; -webkit-user-select: none; cursor: default`。Safari（WebKit 26）只读带前缀的属性：没有它整个桌面在那里都可选，iPad 触控板的标题栏拖拽会用 Safari 的蓝色选区覆盖它经过的一切。每个 `user-select`、`text` 的都有其 `-webkit-` 孪生。OS 9 没有指向的手和没有 hover 态：控件只在按下时变化（`:active`），菜单独自在指针下高亮（以及点名要求的 Show All Windows 磁贴）。Livid 还要求了 Dict 标签关闭 X 的 hover 反馈：15px 圆形点击区域，带细微的暗色 wash 和 120ms 背景色淡入。X 保持不动；按下时圆形立即变暗，reduced motion 去掉淡入。从 Dict 的欢迎页打开第一个标签时，整个面板（标签条和内容一起）在 150ms 内向上滑入，带轻微弹簧回稳。关闭最后一个标签时，整个面板在相同时间内向下滑出，然后回到欢迎页。在工具栏和状态行之间裁剪移动的面板。其他标签变化和恢复的标签不带动画；reduced motion 跳过两个滑动。

## 外观：昼与夜

Livid 从实时 mockup 要求的（hub 线程 35362804，2026-11-12）：桌面暗色和亮色，一个开关，以及跟随读者系统的 Auto。

- **三个选择：Light、Dark、Auto。** Auto 是默认且不需要脚本：样式表在系统为暗色时（`prefers-color-scheme`）变暗，并在桌面打开期间跟随。Light 或 Dark 的选择是浏览器自己的（`localStorage`，`exe-scheme`），在首次绘制前以 `data-scheme` 写在根上。它不是 config.json 的一行：夜间手机和白天显示器是一个节点的两个桌面。桌面和框中每个应用是同一 origin，所以一个选择就是它们全部的，框在制作时听到。
- **开关是一个 Control Strip 模块**，Appearance，最左边：按下在条上打开一个 Platinum 菜单，含 Light、Dark 和 Auto，每个带 16px 图标（太阳、月亮、半昼半夜的圆盘），生效的带勾选。模块戴那个的图标。三个图标在 `ICON_DEFS` 中（`look-light`、`look-dark`、`look-auto`）。
- **样式表仍按 Platinum 的方式写**：`#ccc`、`var(--g400)`、`#262626`。没有人在样式表中写夜间。守护进程在每页出去时读取（`internal/theme`）：桌面页在启动时、应用的页或样式表在被请求时、`/platinum/` 下的共享块。它在每个颜色所在处放一个变量，并在页面头部按昼（它替换的字面量）和夜定义变量，加上保持选择的脚本。
- **变量按颜色的工作和颜色命名**：`--t-666` 是文字用的 `#666`，`--b-fff` 是底色用的白，`--s-999` 是斜面阴影边。名字中有工作，因为一种 Platinum 灰做几件事，每件事需要另一个夜间。种类：`t` 文字、`b` 底色、`l` 边框或轮廓、`s` box-shadow、`f` 字形填充、`g` 渐变停靠点、`i` 样式表内画的图片。名字可以以颜色所在处结尾：`-p` 按住的按钮或选中行上的字形、`-etch` 刻线、`-ink` 墨底色上的白、`-float` 投下阴影的白盒、`-box` 滚动盒、`-grow` grow box、`-well` 条的滚动箭头、`-tri` 展开三角形、`-glint` 金上的白、`-bevel` 用 border 画的斜面阴影边、`-note` 便签的纸、其墨和通知的两个盒。
- **颜色所在处从规则读取，不只是选择器。** `#999` 的侧边 border 旁边有白线（对面的 border，或 `inset 0 1px 0 #fff`）是凹槽：夜间也是深色在浅色上的阴影，不是两条浅色线。投下阴影在页面上的白盒（`2px 2px 0 rgba(0,0,0,.35)`）是页面自己的菜单，比它浮在的页面浅一级（`#2b2b2b`）。墨底色（`background: var(--black)`，调色板的选中工具）夜间变亮，所以写在其上的白（在那条规则中或其中，`.tool.on svg { fill: #fff }`）变暗。选中或 hover 行上的白字形（`.sel`、`:hover`）保持白色，因为高亮在其下面。
- **颜色的夜间**在 `internal/theme/night.go` 中，当表有它时。桌面自身样式表和共享块的每个颜色都必须在其中：`go test ./internal/theme ./internal/server` 会叫出不在的（`TestDeskNight`、`TestThemedSharedBlocksNight`），所以用新颜色写的规则在其提交中就有夜间。应用自己的颜色不需要行：夜间从颜色和工作算出（`auto.go`）：文字变亮、浅色底变暗、斜面白变中灰、色相保留。浅灰（`#bbb`）中的词是暗词，保持暗。夜间框架上暗到看不见的色相中的线或字形被提升，其淡色调保持两者中更淡的（图表的线和其未完成尾部）。
- **夜间的调色板**保留斜面，从左上照亮，在更暗的灰上：窗口 `#3b3b3b`、按钮/条/对话框 `#4a4a4a`、白框 `#1c1c1c`、菜单和页签面板 `#2b2b2b`、文字 `#e2e2e2`、链接 `#a9a9ff`、斜面亮边 `#6c6c6c`、轮廓黑、高亮 `#3d3dad`。按住的按钮比其条更暗。桌面的磁贴是同一张图三分之一的亮度。
- **便签在夜间是暗纸上的黄色墨。** toast（`#ffffc9`）和通知（`#ffff99`）昼间是黄纸黑字。浅底的夜间保留其色相，深黄是橄榄色：通知曾是一块卡其色板配灰字，toast 是另一块橄榄。所以夜间黄色是墨，`#f4ef98`，纸是 `#1f1e0f`，白框的夜间加黄的暖度。任何底色为两种黄色之一的规则是便签，其 `color: #000` 跟着，所以 Blue Pencil 和 Hub 复制的 toast 不需要什么。通知的框架和井是用 border 画的斜面（`border-color: #fff #999 #999 #fff`）：那里的 `#999` 是阴影边，夜间 `#191919`，同 box-shadow 斜面一样，而 `#999` 作为线是 `#5c5c5c`，留框架一个平环。通知的两个盒是脚本画的，所以样式表把它们的灰各说一遍（`.nt-box [fill="#999"] { fill: #999; }`），表为它们有一条渐变：环 `#000`、斜面 `#222` 和 `#6c6c6c`、面 `#303030` 到 `#6c6c6c`，按下的井 `#0c0c0c` 到 `#464646`，比面暗，同昼间。在此之前它们保持昼间，是便签中最亮的东西。
- **滚动盒在夜间是石墨。** 昼间是 Platinum 的薰衣草渐变，`#eee #ccf #99f #66c #339 #006`：脊的尖端、亮边、体、暗边、脊的阴影，拖动的盒降一级。夜间同样六步是 `#9a9a9a #7a7a7a #5c5c5c #3c3c3c #1c1c1c #0c0c0c`（`night.go` 的 `boxNight`）：没有颜色，盒靠其斜面和脊与轨道区分。Livid 选的五个（hub 699ce8ab；mockup 的工具包是 `~/tools/exe-scrollbar-night`）：体曾保持昼间的 `#9999ff`，是暗窗口中最亮的东西。任何选择器说 `scrollbar-thumb` 的规则得到它，所以复制了块的应用不需要什么。轨道、箭头和空条有其灰的夜间。`~/tools/playwright/exe-scrollbox-night-test.js` 按昼、夜和按下读真实盒的像素。
- **展开三角形有自己的夜间。** Finder 列表和 Claude Code 窗口的日期画一个三角形（`FL_SHUT`、`FL_OPEN`），其填充由脚本写，所以样式表为 `.fl-tri` 和 `.sess-tri` 再说一遍，它们取 `-tri` 渐变。夜间其轮廓是文字的 `#e2e2e2`，因为黑色在 `#1c1c1c` 上会消失；其薰衣草是滚动盒的石墨，`#7a7a7a #5c5c5c #3c3c3c`；其两步阴影是 `#0c0c0c` 和 `#141414`，比它落上的框架更暗。按下时，体是 `#262626`，阴影 `#000` 和 `#060606`。在此之前它保持昼间：轮廓消失了，灰阴影读起来像亮边。`~/tools/playwright/exe-disclosure-night-test.js` 按昼和夜读每个填充，静止和按下。
- **图片保持昼间**：图标、照片、内存条、状态灯、终端。用铬的灰在样式表中画的图片（页签的形状、滚动盒、箭头）有自己的夜间；在打开页签的形状（`.tab.active`）中白面是它打开到的页面，取白底的夜间。铺底的 PNG（桌面图案、Notes 软木板）压暗到三分之一的亮度；显示一次的（`no-repeat`）是图片。
- **墨中的字形跟随文字，无论写在哪里。** 每页得到一条规则，同 grow box 一样：内联 SVG 的每个填充和描边都是墨（`#262626`、`#000`、`black`）就是字形，夜间变亮，无论在标记中还是由脚本构建的。第二种颜色使它变成图片，保持昼间。规则没有权重（`:where`），所以页面自身的规则赢。
- **标记中的其他填充在样式表说出之前没有夜间。** 内联 SVG 的 `fill="#555"` 在样式表中再说一遍，同色，同 Control Strip 的滚动箭头（`.cs-well [fill="#555"] { fill: #555; }`）。暗行上会消失的图片轮廓也是如此（Weather 的图标：`.icon [fill="#000000"] { fill: #000000; }`），或仪表盘的两个颜色（World Clock）。grow box 不需要页面提供什么：每页得到其规则，规则通过其两条黑线的路径知道那个盒。
- **必须被看到的线是墨，不是轮廓。** 轮廓在夜间是黑色，黑色在白框的夜间（`#1c1c1c`）上会消失。图表的轴、跑马灯、立在列表上的盒：`color: var(--black); border: 1px solid currentColor`。线在昼间和夜间都是文字的颜色。
- **保持昼间的颜色通过规则自身的变量说出。** 保持白色的纸上的墨（Paint 的文本字段在绘画上方）是 `--ink: #262626; color: var(--ink)`：只有根上的变量被读作颜色。QR 码自带白色方块。
- **页面根上的自身颜色也被读取。** `:root` 上的 `--red: #7a1010`，用作 `color: var(--red)`，得到那个红作为文字的夜间，同 `var(--g400)` 得到 `#ccc` 的夜间。另一条规则再次设置的变量，或页面脚本或 style 属性命名的（它们可以设置），保持页面自己的事。
- **脚本写的不被读取。** 设置颜色的脚本（`el.style.color = "#666"`、一串 CSS、canvas）写的是昼间。给元素一个类，给颜色一条规则；或写变量（`var(--t-666)`，任何页面规则使用它时就存在）；或，对 canvas，保留两套颜色，昼间集和从上面调色板来的夜间集，取 `exeDark()` 命名的那个，根听到 `exe-scheme` 时重绘（Solana 和 Tides 的图表、City 的整个窗口、桌面的 Stickies）。守护进程画的图片按页面的 scheme 请求（Ping 的图表，`dark=1`）。没有页面的框架被给予 `<meta name="color-scheme" content="light dark">` 作为其文档，否则浏览器把它画白。
- **有自己的夜间的页面**保持原样：说 `prefers-color-scheme` 或 `color-scheme` 的，或根上带 `data-exe-scheme="own"` 的。
- **昼间什么都不变。** 变量的昼值是它替换的字面量；`TestDay` 把颜色放回去，逐字节比较每个样式表。

## 第二外观：CDE

Platinum 是本指南描述的外观，也是默认。读者可以改选 CDE（Special → CDE Look；记录在 `docs/skins.md`）。那对每个改动要求：

- CDE 是一个样式表，`internal/server/platinum/cde.css`，每条规则都在 `:root[data-skin="cde"]` 下（`TestCDESheetIsServedAsWritten`），皮肤脚本在 `internal/theme/page.go`。Platinum 规则中没有任何东西为它改变，皮肤关闭时桌面逐像素和原来一样。
- **新颜色需要 CDE 回答。** internal/theme 按工作命名每个颜色（`--b-ddd`、`--l-262626`）；样式表的映射给每个一个 CDE 颜色集，或在其 `cde-keep` 列表中按名字保留（状态颜色、字形像素）。`TestCDEAnswersEveryColour` 会叫出两者都没有的。底色映射到 `var(--bg)`，线到 `var(--bs)`，浅色斜面到 `var(--ts)`，文字到 `var(--fg)`。
- **新形状在 CDE 下是 Platinum 的**，直到样式表画出它：没有测试看形状。新的窗口铬、控件或菜单种类需要 `cde.css` 中旁边的一条规则；用 `?skin=cde` 看。
- 标题栏由 `titleBar()` 构建（上文），所以其 CDE 形状是每个窗口的一组规则。
- CDE 桌面（`ui/cde.js`）从菜单栏的菜单当前状态构建其 Front Panel 的子面板：新菜单项自动在那里显示。菜单栏上菜单外的新东西（像 Show Desktop 的按钮）需要 Front Panel 上一个位置，或 `docs/skins.md` 中一行说明为什么没有。新的 Control Strip 模块也是如此：CDE 桌面把模块显示为 Front Panel 控件（`ui/cde.js` 的 `STRIP`），每个镜像其磁贴的 `.cs-ico` 和 `.cs-txt`，通过 `csMenuAt` 打开其菜单。

## 桌面绘制的铬

- 窗口：`#ccc` 体、1px `#262626` 边框、硬阴影 `2px 2px 0`、内嵌白与 `#999` 斜面。标题栏：13px 盒（关闭、缩放、折叠）带 2px 内嵌黑色环，`#ddd` 上的 2px 行 `#fff / #777` 条纹，`#ccc` 字段上粗体 12px 标题。告警有一个红条纹条（`#fcc` 字段、`#fff / #f66` 行、`#f99` 斜面），无标题和关闭盒，只容纳一个图标、旁边的粗体标签、一段纯叙述和按钮。`ui/offline.html`——守护进程不响应时服务工作者显示的告警——自带窗口、告警条和按钮块的副本（它必须在其他一切都不可达时仍能渲染）。它列出在设备上保留副本的应用，给每个一个按钮，Open 和应用的名称，在 Try Again 左边，Try Again 保留环；它只在知道它们后才显示，所以它以其保持的大小出现。Hub 应用（`sysapps/hub`）为它自身上方弹出的告警（当 hub 拒绝文件或帖子时）携带窗口和告警条块：在三个地方都改。应用的告警立在其对话框遮罩上，最宽 380px，距手机边缘 16px，容纳完整消息，可选择。
- 桌面窗口的标题栏由一个函数制作，绝不写出（docs/skins.md）。在页面的标记中，条在 `data-tb` 中说出它容纳什么，只保留其标题：`<div class="titlebar" data-tb="close zoom shade"><div class="title">Trash</div></div>`；`close:join-x` 给关闭盒一个 id，`""` 是无盒的条，`alert` 是告警的红条纹。脚本用 `titleBar("close zoom shade", text)` 制作一个，一个元素（`.outerHTML` 在模板字符串内）。两者都是主脚本之前小脚本中的 `tbFill`，在解析时填入页面的条。`TestTitleBarsAreBuilt` 在条纹或标题栏盒写在别处时失败。Stickies 的条是便签的，是唯一例外。
- Stickies（贴在桌面上的便签，`.sticky-window`），按 Mac OS 9 的 Stickies 绘制便签——2026-10-14 在 QEMU 客户机中采样，每个颜色通过其 Color 菜单。窗口是便签色调中的纸张，1px 边框为色调的边缘色，无斜面无阴影。标题栏是 1px 棋盘格抖动的 9px，边缘和色调，边缘在左上；其中 7px 关闭盒距左 4px，7px 折叠盒距右 4px，每个是色调的井，其字形在该颜色的墨色中（关闭 `M6 0h1v6H6zM1 1h4v1H1zM1 2h1v3H1zM0 6h7v1H0z`，折叠 `M6 0h1v6H6zM4 1h1v1H4zM3 2h1v1H3zM2 3h1v1H2zM1 4h1v1H1zM0 6h7v1H0z`）。文字紧随其后，中间无线，距边框 4px，紧贴条下方，便签无滚动条。8px 尺寸盒立在与边框的右下角上（`M4 0h4v1H4zM4 1h1v3H4zM7 1h1v6H7zM0 4h5v1H0zM0 5h1v2H0zM0 7h8v1H0z`）。非活动便签只有纸张：无抖动、无盒、无尺寸盒，只有其边框的右线和底线。色调/边缘/墨色：黄色 `#ffff99 / #ffcc00 / #ff9900`（桌面的 Notes 保留其更亮的 `#ffffcc`），蓝色 `#99ffff / #00ccff / #0099ff`（此处 `#ccffff`），绿色 `#ccffcc / #66ff66 / #00ee00`，粉色 `#ffcccc / #ff9999 / #ff66ff`，紫色 `#ccccff / #9999ff / #9999ff`，灰色 `#eeeeee / #bbbbbb / #777777`；白色是 Note Pad 的，不是 Stickies 的，取 `#999999 / #777777`。
- 通知（`#notices`，notices.go）：一个保持到被关闭的 toast，按 Kaleidoscope 2.3.1 安装后放在 Control Strip 上方的便签绘制，从 Mac OS 9 客户机的无损屏采样（`output/mac-os9/kaleidoscope/shots/v3.png`，2026-09-30），按比例 1 逐像素匹配。由外到内：1px `#000` 边框；距边框顶和左 2px 的 1px `#000` 阴影，在其右和底；`#fff` 顶和左、`#999` 底和右、两个混合角 `#ccc` 的斜面；然后并排一个 10px `#ccc` 条和井。条在顶部容纳 10px 关闭盒，底部容纳 10px 折叠盒（字形 `NT_CLOSE` 和 `NT_SHADE`：`#888` / `#fff` 斜面、`#222` 环、内部 `#999`→`#fff` 对角线；折叠盒用两条 `#222` 线交叉），它们之间，各距 2px，一组浮雕点：`#ccc` 的 3px 磁贴，(1, 0) 处 `#fff`，(2, 1) 处 `#777`。井是凹陷的：`#999` 顶和左、`#fff` 底和右、`#ccc` 角，然后围绕 `#ffff99`（Stickies 黄色）的 1px `#000` 线。文字是 13px 行上的 11px（客户机的 9 点 Geneva），距顶 4px，距两侧 5px，第一行粗体。有 `at` 的通知第二行以该时间开始，按 Recent Moves 的写法，然后 ` · `。通知最宽 418px，距左 16px，其边框在 Control Strip 上方 2px（距底 26px），通知向上以 2px 间距堆叠；手机上它们在 16px 边距内横跨屏幕。按下的盒保留其环和斜面；内部 6px 井是从 `#444`（左上）到 `#bbb`（右下）的斜坡（`#111` 沿任一轴一步：从盒的左上像素计，(x, y) 处的是 `0x11·(x+y−1)`，绝不低于 `#444`），其右列和底行有 `#999`，折叠盒保留其两条 `#222` 线（`NT_CLOSE_DOWN`、`NT_SHADE_DOWN`，2026-10-29 从客户机中 `output/mac-os9/notetest` 发出的 Notification Manager 便签采样）。折叠盒将该通知仅在此浏览器中折叠，直到通知被再次说出，按客户机折叠便签的方式：立即、无动画，缩到其全高的条，宽 14px，黑边框、斜面（`#fff` 顶和左、`#999` 右和底、`#ccc` 角）和阴影只画在条周围；井的东西不留。它保持在左边缘所在处，手机上也是。再次按下，它打开回原来的样子。无计时器：关闭盒是唯一出口。
- 每个标题栏都有一个菜单，对话框的也有：右键，或触摸屏上按住 550ms（`winMenu`）。其唯一项，**Save a Screenshot**（`shotWindow`），从标记副本和文档样式表在 SVG `foreignObject` 内再次绘制窗口，整数像素到点，并把该密度写入 PNG，按 Apple 的方式（`pHYs`，每英寸 72 像素：`shotDensity`），这就是 Preview 以窗口大小显示 2x 图片的原因。所以窗口在其显示的内容用标记和样式表说出时正确输出。由代码携带的：输入的文字、勾选、滚动位置、焦点环、canvas、视频帧、同源框架。不携带的：`:hover`、选区、沙箱框架、不是每帧都绘制的 WebGL canvas、留给浏览器自身主题的控件（`appearance: auto`），图片按自己方式画。Safari 在图片直接放到 canvas 时把每个 `box-shadow` 放错位置（斜面在 2x 消失），所以那里先通过 `ImageBitmap`（`shotShadowsBent` 问一次这是哪个浏览器）。新窗口种类用 `~/tools/playwright/exe-screenshot-compare.js` 对照浏览器截图检查。
- 一个要求什么的模态对话框（桌面的 API Token，API 回答 401 时由自身弹出）：一个标题、无关闭盒、最宽 380px。一行粗体说出它为什么在那里，引导说明跟随在 16px 行中，要运行的命令以等宽字体独立列出，可选择。其 20px 字段下方有一行状态始终存在：字段用途，然后是回答的结果（被拒时 `#7a1010`），每个短到手机宽面上 320px 一行，所以对话框永不改变高度。Cancel 和 OK 58px，间距 12px，在右下；OK 先问守护进程，对话框在拒绝时保持弹出。
- 菜单栏：20px `#ddd`，内嵌白顶和左、`#999` 底和右，1px 黑底线；粗体标题带 10px 侧边距；打开的标题反转为 `#333399`。菜单：`#eee`、1px 黑、硬阴影 `2px 2px 0 rgba(38,38,38,.85)`，项 `3px 22px 3px 18px`，hover 反转，禁用 `#888`，分隔线 1px `#999` 线在 1px 白线上。上下文菜单是 `#ddd`。一行是供阅读而非选择的（价格模块的 Recent Moves）是 `dis` 加 `info`：惰性、从不高亮，但用正常文字颜色；标题、脚注和空状态保持 `#888`。
- 桌面图标：32x32 像素艺术恰好 32 CSS px，11px 白色标签带 1px 黑文字阴影；选中是 `#333399` 标签和暗化图标。窗口列表显示 32px 艺术缩到 16。
- Control Strip（`#cstrip`，左下，24px，从 OS 9 逐像素重建）：黑轮廓、13px 凹陷滚动井、模块磁贴在 1px 分隔线后面（面 `#c0c0c0`、白顶/左 L、`#a0a0a0` 内和 `#808080` 外底/右 L、16px 图标在 x2 y3、实心 4x8 菜单三角形距右边缘 3px）、18px 标签。标准磁贴 30px；宽模块（`.cs-mod.wide`，Cloudflare 心跳带每秒字节、价格行情、agent 用量计和活动模块，如 OS 9 的电池计更宽）在更长的面周围保留边框和斜面，在固定宽度的槽中右对齐显示其 11px 数字。该槽按它能显示的最宽数字定宽，不再宽——数字前面的间隙读起来像磁贴太宽。字体栈以系统有的结尾，所以在首次绘制前用运行字体测量最宽字符串（`auFit`：字符串 + 2px，再加 34px 的边框、图标和三角形），而非固定在一台机器上调好的像素宽。绘图的模块（活动模块）在凹陷边框的两个 L 后面的白井中绘制——`#808080` 顶和左、白底和右，各是一个边框——在 `<canvas>` 上，按设备像素定尺寸，一个采样一 CSS 像素列，其边缘取整到整设备像素，所以列在 150% 下保持清晰。模块的菜单是上下文菜单，其左边缘立在磁贴的分隔线上，底线伸入条两行；其当前选择戴 OS 9 的点（项上的 `mark`），不是勾：真实模块菜单（9pt Geneva，文字距左 17px）在距边框 3px、距文字 10px 处放一个 5px 圆点，距大写字母顶两行、距基线一行；缩到 12px 菜单是 6px 点，其顶在 24px 行上距顶 9px，横列中心（7px 到边框，7px 到文字墨色；有图标的面板中硬币两侧各 6px），而不是像 OS 9 那样贴着边框——Livid 认为 OS 9 的间距不平衡。整数缩放下 crispEdges 精灵，1x 和 2x 之间画 `geometricPrecision`，所以 150% 显示圆点而不是 7 行然后 8 行的设备行带毛边。
  图标显示状态的模块（Cloudflare 灯、Tailscale 面板的亮灯）在其艺术中保留代码按状态重绘的颜色——图标保持一个可编辑的画。一对标记的行（Tailscale Active / Inactive，如 OS 9 的 AppleTalk Switch 模块有）是模块提供开关的方式，不是一行改变其文字。与机器可能缺的东西绑定的模块（Tailscale）在守护进程说时隐藏其磁贴，并按浏览器记住，所以条从首次绘制就有最终宽度。
- Show Desktop（菜单栏上 Show All Windows 左边的按钮，弹出时同样反转）：每个打开的窗口滑离桌面到其最近的边缘，留 8px 在视图中，与下文 Show All Windows 相同的 `transform` 和 200ms 飞行；桌面、其图标和 Control Strip 保持可用。停泊的窗口对指针是一个东西（子元素 `pointer-events: none`），按其碎片带它回到前面，按钮、Escape 和任何打开、关闭或重新布局窗口的操作也这样。
- Show All Windows（菜单栏上放大镜左边的按钮，弹出时像打开的菜单标题一样反转）：每个打开的窗口飞入桌面 24px 内缩区域上的网格，磁贴间距 24px，Control Strip 上方留 40px。列数是适配最差的窗口输出最大的那个（窗口从不缩放到超过 1；平局取更大均值）；磁贴保持空间顺序，顶行优先，短的末行居中。窗口仅用 `transform` 移动，原点在角上，所以保存的几何不受影响；桌面图标让开（`#rail` 隐藏），桌面屏蔽层接收指针。指针下的磁贴戴 wash（`.sa-hover`）：`--hl` 的 30% 加 1px `--hl` 边框和窗口名称粗体 12px 白色居中，带图标标签的 1px 黑阴影；其颜色在 150ms 内淡入淡出（名称随之），`prefers-reduced-motion` 下关闭。选择、桌面、按钮或 Escape 把一切都放回去。

## 接缝、稳定性、手机

- 每个铬件相遇的接缝恰好显示一条 1px 暗线。当两边都带边框时，去掉一个。堆叠是黑线，然后白高光，然后面。
- 后来加载的东西绝不能移动已在屏幕上的东西：以占位符绘制最终结构，就地填入。
- 手机在 20px 条下运行一个全屏窗口，保持安全区域和主屏指示器清晰，文字放不下时把按钮行缩到字形（Hub 的 Find、Refresh、Profile）。点按桌面图标像主屏一样启动其窗口：磁贴缩放到 1.35 并在 120ms ease-in 中淡出，然后窗口覆盖它，磁贴不可见地重置（`launchIcon`）。加上 Show Desktop 和 Show All Windows 的 200ms 飞行，这是桌面上除了 Software Update 理发店进度条（上文，Controls）之外的全部动效；全部遵守 `prefers-reduced-motion`。应用中唯一的动效目前还是 Notes 在软木板和便签之间的缩放（240ms ease-in-out：纸张从其卡片矩形放大并淡入，再缩回其中），也遵守它，不留变形。Activity Monitor 按卡片风扇速度转卡片风扇，移动其骰子亮格，以流量频率闪烁网络端口活动灯，每秒十帧，仍在 `prefers-reduced-motion` 和隐藏时。Welcome 有两个：其页面滑动（功能卡片从右边进入，第一页从左边离开，220ms `cubic-bezier(.3, .7, .2, 1)`，反向亦然；Web Animations 无填充，所以什么都不保持变形，少动时另一页就在那里），和其头部自行移动（上文，像素在每一个缩放下）。页面滑动时头部保持在原地：页面是整个窗口的前 120px 留空，其 64px 图标随它越过头部底线。
- 一个问候窗口（Welcome，按 Planet 应用的欢迎屏）：顶部一幅暗图，图标以两倍大小跨图底线，一个标题和下面一行，功能每行两个——32px 图标、粗体名称、11px `#444` 描述——分隔线下方按钮行：左边一个按钮，中间一个复选框（桌面打开时显示此窗口），右边 OK，戴环。卡片上的 Back 戴箭头，Hub 的字形加文字布局（字形 9px 内，距文字 5px）：5 by 7，2px 笔画，粗体字重，在大写字母中间，`currentColor`，整数缩放阶梯，1x 和 2x 之间平滑副本。功能按桌面图标选择的方式按下（`--hl`、白字、艺术暗化），无其他状态。卡片关于此机器的内容从首次绘制起保留两行；就绪功能名称旁的绿勾保留其 10px。
- 一个向导（Hub 应用的 Join a Hub，`#join`）：多步任务引导新用户走完全程，占满应用面在状态栏上方，绝不只是遮罩上的面板。头部：应用的 32px 图标、任务名称粗体、下面一行 `#555`。左侧，132px 在分隔线后面，步骤名称在 20px 行上，只读不可按：完成的戴通过标记的绿勾，进行中的戴 OS 9 的 6px 点和粗体（整数缩放阶梯，1x 和 2x 之间圆），未到的 `#777`。列表旁边是步骤页面：一行粗体说出步骤要求或展示什么，16px 行的叙述，应用自身的行和字段，最宽 420px。分隔线下方按钮行，四周 12px：Cancel 在左，Go Back 和 Continue 在右，按安装器的布局，Continue 戴环并按最后一步的操作命名（Join）。三个从首次绘制都在：Go Back 在第一步灰色，向导等待回答时两个都灰。Return 按戴环按钮，Escape 是 Cancel。一个页面要求或展示一件事，最后一步的按钮之前什么都不保留。页面字段下方的一行（`.j-note`）保留两行，说出向导在做什么和结果，被拒时 `#7a1010`；页面自身的按钮（Check Again）有一行在它旁边说出它做了什么，保留两行；按下按钮时文字变化的盒保持高度，所以按钮保持在指针下。460px 以下，列表把空间让给页面，头部行计步数（Step 2 of 4: The Hub）。手机键盘不被页面第一个字段唤起。向导后面的东西保持位置，隐藏（`visibility`，因为 `display: none` 滚动器丢失位置），留给取消的人；后面没有东西时，Cancel 关闭窗口。`~/tools/playwright/exe-hub-join-test.js` 对照模拟的 hub 走一遍。
- 一个有自己窗口的向导（Extras，`sysapps/extras`，从 Welcome 的 Apps 卡片来）：同样的头部、列表、页面和按钮行，下面无状态栏，在固定大小无 grow box 的窗口中，尺寸使其最高页面无滚动条即适配（580 by 500）。最高的是机器上没有某物的页面：三行文字，agent 行之前两行，三行它，字段下方两行 Find 说什么，这是窗口留的空间而非页面要求的高度。在 Mac 的 Safari 上数行，Geneva 和 SF Mono 比 Linux 测试主机的字体宽：每多一行是那里 Linux 截图看不到的滚动条。其步骤是四件可开关的事各一页，加最后 Review 页。页面说出那是什么，然后分隔线下方此机器上它如何——一行粗体和保留两行的回答，开着且无异常时绿勾下，有异常时 `#7a1010`——以及一个复选框，即选择。框下方一行，保留两行，在框与机器不同时说出最后一步将做什么。不能选择的事其框是死的，标签 `#777`，在行位置说出如何获取：编码 agent 的词在凹陷白盒中（等宽、可选择），Copy Prompt 一行旁边说出它做了什么，20px 字段和 Find 一行用于 exe 未找到副本的文件夹。Review 每件事一行，名称粗体在 84px 列中，其结果在旁边，无变化时 `#777`。有变化要改时按钮是 Apply，无变化时是 Done；Apply 后每行说出结果，绿勾下或 `#7a1010` 带守护进程自己的词，有剩余时按钮说 Apply again。关闭盒收走时，向导下次重新开始。其图标是拼图块，按 Mac 画扩展的方式。`~/tools/playwright/exe-extras-test.js` 走一遍。
- 一个无东西可应用的向导（Agent Setup，`sysapps/agents`，从 Welcome 的 Claude Code 和 Codex 卡片上的 **Set Up…** 打开，名称短以使卡片五个按钮一行）：同样的窗口（580 by 500，无 grow box），两个 CLI 各一页和 Review，其按钮是 Done。页面说出 CLI 是什么，然后分隔线下方此处它如何——Installed 带版本和路径在绿勾下，有但不说版本时 `#7a1010`——然后两件事之一。已安装的，一行粗体和四个要点关于 exe 加什么，其 Open 按钮一行旁边一行词。未安装的，到此种机器的方式：一行引导，命令在凹陷等宽盒中，另一方式在下面 11px `#555`，Copy Command 和 Install in Terminal… 一行旁边说出它们做了什么，一行关于之后的登录，Check Again 单独一行其回答在下方一行（一行；两行算空间，如 Extras 算 Find 的）。Review 每个 CLI 一行和 Sessions（tmux）一行，是时绿勾下，否时 `#777`。打开东西的按钮通过桌面桥，允许系统应用在命令上打开终端（`terminal`）并让桌面再看机器（`refresh`），所以桌面打开时安装的 CLI 获得其图标。其图标是 agent 的紧凑 Mac，其屏幕显示箭头降到线上。`~/tools/playwright/exe-agents-test.js` 走一遍，桌面半用桌面操作打桩，因为真实 Open 会启动 CLI，真实 Install 会在主机上运行安装器。

## 控件

- 按钮：20px 高、`#ddd` 面、1px `#262626` 边框、3px 圆角、粗体 12px、`2px 13px` 内边距，四层内斜面。按下 `#666` 面、白字、`#888/#333` 内斜面。禁用无斜面、`#888` 边、`#777` 字。默认按钮（`OK`、`Continue`）在边框外有 1px 黑环。危险（`.danger`，Join a Hub 的 Leave）红面、白字，其红是 `--red`；按下保持白色，所以白字在其上仍是白色。破坏性操作需要第二次确认（`.armed`，Hub 应用的 Delete、Leave）：第一次按下在按钮下方画一行——`Delete <name> from this app?`——按钮变为 14px 高、26px 宽、11px 字（`Delete?`），15px 内边距；第二次点击执行；离开或 3s 恢复。该行是按钮盒的一个元素而非绝对定位：按钮在行下方移动，所以它保持在手指或指针下。
- 文本域：白底、1px `#262626` 边框、20px 高、`2px 5px` 内边距、12px、`#262626` 文字，凹陷阴影 `#999`（上/左）与 `#fff`（下/右）。聚焦加 2px `#9999fe` 环。禁用 `#eee` 面、`#888` 边、`#888` 文字。
- 复选框：白 12px 框加 1px 黑边，选中时 `#262626` 中 10px 像素对勾；标签距 5px；键盘聚焦 2px `#9999fe` 环。
- 组合按钮（combo）：文本字段和箭头按钮在同一盒中共享 1px 黑边框，边框之间是 1px 白线，组合在凹陷井中；按下时箭头部分取按钮按下色。箭头是 16px 像素箭头（1px 黑轮廓，`#ccc` 面，`#999` 底，白顶）。
- 菜单：上下文菜单 `#ddd`（菜单栏是 `#eee`）、1px `#262626` 边、2px 硬阴影、内嵌白顶/左和 `#bbb` 底/右，项 24px 行高、`20px` 左内边距、`22px` 右内边距，选中时 `--hl` 加白字（在图标面板中 `--hl` 加白图标），禁用 `#888`，分隔线 1px `#999` 在 1px `#fff` 上。应用菜单是纯文本行；有图标的（桌面 Apple、文件管理器）是 16px 图标，2px 圆角，左内边距 20px，图标-标签 8px，勾选 34px。
- 弹出菜单按钮：19px 圆角黑色轮廓，`#ddd` 面，白顶/左，`#aaa` 底，右侧 21px 箭头井带自身斜面和两个 7px 三角形（`.arrow-p`，`#000` 轮廓、`#ccc` 顶、`#666` 底、白高光）。共享块 `platinum/popup.css`。
- 对话框：遮罩 `.veil` 12% 黑、`z-index: 10`；面板 `.dlg` 居中、最窄 16px、`#ddd` 配 1px 边框、默认 330px 宽、`12px` 内边距；标题 12px 粗体、下边距 10px；按钮右下、12px 间距、58px 宽、默认按钮最右。共享块 `platinum/dialog.css`。
- 状态行：总高 15px，1px `#262626` 顶边框，14px `#ddd` 面，11px `#333` 文字，`0 7px` 内边距，`overflow: clip`。
- 滚动条：15px 轨道，像素采样：`#777` 顶/左、`#888` 内、`#aaa`、`#bbb`、`#ccc` 底/右；滑块 `#ccccff/#9999ff/#6666cc` 带棱纹握把；16px 箭头按钮，8x4 箭头（`#262626` 带 1px 白高光）。共享块 `platinum/scrollbar.css`。
- 标签页：梯形标签，1px 黑边，`#ccc` 面；激活页签 `#ddd` 面、高 25px、向下压过面板边 3px，非激活 `#ccc` 面、高 22px；文字粗体 12px。
- 侧栏和 Inspector 的分组标题是 11px 粗体 `#888`，行是 22px 高（Files 的 Finder 列表是 24px 行、16px 图标）。
- 列表：凹陷 `#eee` 盒，1px `#999` 上/左和 1px `#fff` 下/右，16px 行距，选中 `--hl` 加白字。
- 凹陷白井（Files 的搜索字段）：白底、1px 黑边，凹陷阴影 `#999` 上/左、`#fff` 下/右。
- 搜索字段：12px 内嵌放大镜，17px 井，白底，凹陷阴影，可选占位符 11px `#777`，聚焦时井变为 `#fff`。
- 工具栏：`#eee` 面，1px 黑顶/底边，白上斜面和 `#999` 下斜面，按钮 22px 高。
- 工具栏图标按钮（`.tool`）：22px 宽 by 20px 高，1px `#262626` 边框，白顶和左、`#ccc` 底和右的斜面，16px 像素图标居中，`#262626` 文字 11px。激活工具（`.tool.on`）保留其环，其图标填 `#fff`、井 `#262626`，或 `--hl` 井中白图标。按下取按钮按下色。文字标签在图标下方 11px 时，盒高 32px。
- 带文字的工具栏图标按钮：20px 高，`#ddd` 面，1px `#262626` 边框，白顶/左、`#999` 底/右内斜面，粗体 12px 文字，`2px 10px` 内边距，图标距文字 5px。
- 纯图标按钮（`.ibtn`）：20px by 20px，1px `#262626` 边框，白顶/左、`#999` 底/右内斜面，12px 字形，按下取按钮按下色。
- 字形按钮（`.gbtn`）：透明、无环，12px 字形随 `currentColor`，按下背景 `#c8c8c8`——12px 字形太小画不出斜面。
- 带文字和图标的按钮：图标 16px，图标-文字 5px，按钮高 22px。
- 大斜面按钮（Software Update 的 Install Now、Software Update 窗口）：52px 宽 by 50px 高，1px `#262626` 边框，12px 像素图标，粗体 12px 文字，白顶/左、`#999` 底/右斜面。按下 `#666` 面、白字、`#888/#333` 内斜面。
- 理发店进度条（Software Update 的下载和安装步骤）：20px 高，1px `#262626` 边框，凹陷阴影，白底，8px 宽条 `#999` 加亮边 `#ddd` 和暗边 `#777`，条以 8px 间距从左到右移动。
- 刻线组（Software Update 的 "Select the disk to install to:"）：11px 文字，刻线 1px `#999` 上/左和 1px `#fff` 下/右。
- 单一任务控制面板（Software Update 的 "Install Now" 页面）：粗体标题居中，大斜面按钮，1-2 行状态，刻线组，底部行。
- 列表选择控制面板（Software Update 的 "Select a disk" 页面）：左侧 191px 宽 by 142px 高小屏幕，右侧粗体图例和列表，8px 行距，16px 行高，列表在 191px 凹陷 `#eee` 盒中。
- 菱形标记（`.dd-need`）：7px，`#ff0000`，表示需要关注，菜单项左内边距和菜单栏 Apple 图标右侧。
- 手册页面（Help → exe Documentation…）：一次显示一页的纸张，目录优先；按钮行 `#docs-nav`；搜索栏 `#docs-find`。
- 便签本（Notes，`/www/exe-apps/Notes/`）：白纸在框架中，底部两页边 `#eee` 各在 `#444` 上，页码居中，左下角 23px 折角。
- 滚动盒（应用内部内容，不是窗口铬的 Chromium 滚动条）：15px 轨道，像素采样，滑块是 6 步渐变 `#eee #ccf #99f #66c #339 #006`（`--box: #eee #ccf #99f #66c #339 #006`），箭头 16px by 15px，8x4 箭头（`#555` 带 1px `#aaa` 高光）。空轨道（内容适配时）是 15px 的 `#999 #aaa #bbb #ccc #ddd`。共享块 `platinum/scrollbar.css`。
- Grow box（窗口右下角，应用可缩放内容）：15px SVG，1px `#262626` 边框，凹陷井 `#999` 上/左、`#fff` 下/右，8x8 三角形。应用通过桥接流式传输 `{exe:"grow", dx, dy}`。
- 自增字段（`fitField`）：从浅高开始，随文字需要整行增长，到窗口限制后滚动；从字段自身读取高度。
- 文本标记（Hub 应用的蓝色铅笔）：textarea 上覆盖镜像 div，只在标记区域显示 2px `--hl` `border-bottom`；点击按标记的 client rect 匹配。
- 自动补全字段：Platinum 菜单块，字段下方 2px，最窄 170px，600ms 无输入后显示 2-8 个候选项。
- 单选按钮组：OS 9 风格的单选按钮，12px 白框，1px 黑边，选中时 8px 黑点，标签距 5px。
- 进度条（非理发店）：20px 高，1px 黑边，凹陷阴影，`#999` 填充带亮边。

## 应用绘制的铬

应用窗口是单个 `index.html`，原生 JS、内联 CSS、无框架、无 CDN。每个链接 `<link rel="stylesheet" href="/platinum/tokens.css">`，然后它需要的共享块（`controls.css`、`menu.css`、`checkbox.css`、`dialog.css`、`scrollbar.css`），然后自身 `<style>` 和 `<script>`。应用窗口从桌面打开，通过桥接与守护进程通信。

- **窗口体**（`.win`）：`#ccc` 面、1px `#262626` 边框、2px 硬阴影 `rgba(38,38,38,.5)`、内嵌白/`#999` 斜面。窗口体内容在 4px 内缩的凹陷框中（`.win-frame`）：1px 黑边 + 白/`#999` 外层斜边，内容底色 `#eee` 或白色纸面。
- **标题栏**：由 `titleBar()` 构建（见上文），应用窗口使用 `data-tb` 属性声明标题栏内容。
- **工具栏**：应用顶部工具栏，`#eee` 面，1px 黑顶/底边，按钮 22px 高。工具栏图标按钮（`.tool`）：22px 宽 by 20px 高，1px `#262626` 边框，白顶和左、`#ccc` 底和右的斜面，16px 像素图标居中，`#262626` 文字 11px。激活工具（`.tool.on`）保留其环，其图标填 `#fff`、井 `#262626`，或 `--hl` 井中白图标。按下取按钮按下色。文字标签在图标下方 11px 时，盒高 32px。
- **带文字的工具栏图标按钮**：20px 高，`#ddd` 面，1px `#262626` 边框，白顶/左、`#999` 底/右内斜面，粗体 12px 文字，`2px 10px` 内边距，图标距文字 5px。
- **纯图标按钮**（`.ibtn`）：20px by 20px，1px `#262626` 边框，白顶/左、`#999` 底/右内斜面，12px 字形，按下取按钮按下色。
- **字形按钮**（`.gbtn`）：透明、无环，12px 字形随 `currentColor`，按下背景 `#c8c8c8`——12px 字形太小画不出斜面。
- **带文字和图标的按钮**：图标 16px，图标-文字 5px，按钮高 22px。
- **大斜面按钮**（Software Update 的 Install Now）：52px 宽 by 50px 高，1px `#262626` 边框，12px 像素图标，粗体 12px 文字，白顶/左、`#999` 底/右斜面。按下 `#666` 面、白字、`#888/#333` 内斜面。
- **侧栏**：应用左侧栏，`#ddd` 面，1px 黑右边，分组标题 11px 粗体 `#888`，行 22px 高（Finder 列表 24px 行、16px 图标）。
- **Inspector 扩展栏**：右侧面板，`#ddd` 面，1px 黑左边，可编辑字段和凹槽（`.etch`：1px `#999` 上/左 + 1px `#fff` 下/右）。
- **状态栏**：总高 15px，1px `#262626` 顶边框，14px `#ddd` 面，11px `#333` 文字，`0 7px` 内边距，`overflow: clip`。
- **列表**：凹陷 `#eee` 盒，1px `#999` 上/左和 1px `#fff` 下/右，16px 行距，选中 `--hl` 加白字。
- **搜索字段**：12px 内嵌放大镜，17px 井，白底，凹陷阴影 `#999` 上/左、`#fff` 下/右，可选占位符 11px `#777`，聚焦时井变为 `#fff`。
- **对话框**：遮罩 `.veil` 12% 黑、`z-index: 10`；面板 `.dlg` 居中、`#ddd` 配 1px 边框、默认 330px 宽、`12px` 内边距；标题 12px 粗体、下边距 10px；按钮右下、12px 间距、58px 宽、默认按钮最右。Tab 锁在面板内。
- **弹出菜单按钮**：19px 圆角黑色轮廓，`#ddd` 面，白顶/左，`#aaa` 底，右侧 21px 箭头井带自身斜面和两个 7px 三角形。
- **组合按钮**：文本字段和箭头按钮在同一盒中共享 1px 黑边框，边框之间 1px 白线，组合在凹陷井中；按下时箭头部分取按钮按下色。
- **滚动条**：15px 轨道，像素采样，滑块 6 步渐变 `#eee #ccf #99f #66c #339 #006`，16px 箭头按钮。
- **标签页**：梯形标签，1px 黑边，`#ccc` 面；激活页签 `#ddd` 面、高 25px、向下压过面板边 3px，非激活 `#ccc` 面、高 22px；文字粗体 12px。
- **Grow box**：15px SVG，窗口右下角，1px `#262626` 边框，凹陷井 `#999` 上/左、`#fff` 下/右，8x8 三角形。应用通过桥接流式传输 `{exe:"grow", dx, dy}`。
- **自增字段**（`fitField`）：从浅高开始，随文字需要整行增长，到窗口限制后滚动。
- **文本标记**（Hub 应用的蓝色铅笔）：textarea 上覆盖镜像 div，只在标记区域显示 2px `--hl` `border-bottom`。
- **自动补全字段**：Platinum 菜单块，字段下方 2px，最窄 170px，600ms 无输入后显示 2-8 个候选项。
- **刻线组**（Software Update）：11px 文字，刻线 1px `#999` 上/左和 1px `#fff` 下/右。
- **单一任务控制面板**（Software Update "Install Now"）：粗体标题居中，大斜面按钮，1-2 行状态，刻线组，底部行。
- **列表选择控制面板**（Software Update "Select a disk"）：左侧 191px 宽 by 142px 高小屏幕，右侧粗体图例和列表，8px 行距，16px 行高。
- **理发店进度条**（Software Update 下载/安装）：20px 高，1px `#262626` 边框，凹陷阴影，白底，8px 宽条 `#999` 加亮边 `#ddd` 和暗边 `#777`，条以 8px 间距从左到右移动。
- **手册页面**（Help → exe Documentation…）：一次显示一页的纸张，目录优先；按钮行 `#docs-nav`；搜索栏 `#docs-find`。
- **便签本**（Notes）：白纸在框架中，底部两页边 `#eee` 各在 `#444` 上，页码居中，左下角 23px 折角。
- **菱形标记**（`.dd-need`）：7px，`#ff0000`，表示需要关注，菜单项左内边距和菜单栏 Apple 图标右侧。

## 公开站点

公开站点（`internal/server/site/`）是 Platinum 外观的独立页面，不在桌面窗口内。共享样式块 `chrome.css` 和 `popup.css` 来自 `github.com/livid/exe-stats`。

- **布局**：单列，最宽 720px，居中，`#eee` 背景，`#ccc` 内容面。
- **字体**：同桌面，`--font` 和 `--mono`。
- **控件**：按钮、文本域、复选框、菜单与桌面相同，使用共享块。
- **导航**：顶部导航栏，`#ddd` 面，1px 黑底边，粗体 12px 文字，选中 `--hl` 加白字。
- **卡片**：`#eee` 面，1px `#262626` 边框，12px 内边距，粗体 12px 标题。
- **状态颜色**：成功 `#1f9e33`，错误 `#7a1010`，警告 `#cc3333`，信息 `#333399`。

## 图标

- 32x32 像素 SVG，`shape-rendering: crispEdges`，整数坐标。
- 纯黑描边（`#262626`），纯白高光，阴影用 0.2-0.5 不透明度黑色，绝不用灰色像素。
- 列表/菜单中缩放为 16px，保持整数像素。
- 在 1x 下目视检查，确认无半像素模糊。
- 1x 和 2x 之间用 `geometricPrecision` 副本，使顶点保持干净的点。
- 夜间模式：图标保持昼间，除非使用 `currentColor` 或样式表变量。
- 桌面图标：32x32 像素艺术恰好 32 CSS px，11px 白色标签带 1px 黑文字阴影；选中 `#333399` 标签和暗化图标。

## Control Strip

- 左下，24px 高，从 OS 9 逐像素重建。
- 黑轮廓、13px 凹陷滚动井、模块磁贴在 1px 分隔线后面。
- 磁贴：面 `#c0c0c0`、白顶/左 L、`#a0a0a0` 内和 `#808080` 外底/右 L、16px 图标在 x2 y3、实心 4x8 菜单三角形距右边缘 3px、18px 标签。
- 标准磁贴 30px；宽模块（Cloudflare 心跳、价格行情、agent 用量计）在更长的面周围保留边框和斜面，在固定宽度的槽中右对齐显示其 11px 数字。
- 图标显示状态的模块（Cloudflare 灯、Tailscale 面板）在其艺术中保留代码按状态重绘的颜色。
- 模块的菜单是上下文菜单，其左边缘立在磁贴的分隔线上，底线伸入条两行；其当前选择戴 OS 9 的点（项上的 `mark`），不是勾。
- 绘图模块（活动模块）在凹陷边框的两个 L 后面的白井中绘制，按设备像素定尺寸，一个采样一 CSS 像素列。

## 夜间模式

- 服务端按语义替换颜色变量，夜间值在 `internal/theme/night.go` 中。
- 夜间调色板保留斜面，从左上照亮，在更暗的灰上：窗口 `#3b3b3b`、按钮/条/对话框 `#4a4a4a`、白框 `#1c1c1c`、菜单/页签 `#2b2b2b`、文字 `#e2e2e2`、链接 `#a9a9ff`、斜面亮边 `#6c6c6c`、轮廓黑、高亮 `#3d3dad`。
- 滚动盒在夜间是石墨：`#9a9a9a #7a7a7a #5c5c5c #3c3c3c #1c1c1c #0c0c0c`。
- 便签在夜间是暗纸上的黄色墨：纸 `#1f1e0f`，墨 `#f4ef98`。
- 图片保持昼间：图标、照片、内存条、状态灯、终端。
- 墨中的字形跟随文字，无论写在哪里：内联 SVG 的每个填充和描边都是墨就是字形，夜间变亮。
- 必须被看到的线是墨，不是轮廓：`color: var(--black); border: 1px solid currentColor`。
- 展开三角形有自己的夜间：轮廓 `#e2e2e2`，薰衣草 `#7a7a7a #5c5c5c #3c3c3c`，阴影 `#0c0c0c` 和 `#141414`。
- 昼间什么都不变：变量的昼值是它替换的字面量。

## 测试与验收

- `go test ./internal/server`（TestUITextTranslated、TestTokensAreShared、TestTitleBarsAreBuilt 等）
- `go test ./internal/theme`（TestDay、TestDeskNight、TestThemedSharedBlocksNight、TestCDEAnswersEveryColour 等）
- `~/tools/playwright/exe-*.js`：各功能的 Playwright 截图对比测试
- 以 1 / 1.25 / 1.5 / 2 倍验收，用 8 倍最近邻放大查看
- 遵守 `prefers-reduced-motion`

## 参考

- Mac OS 8 HIG：https://dev.os9.ca/techpubs/mac/HIGOS8Guide/（thig-12 默认按钮、thig-14 弹出菜单按钮、thig-51 对话框间距、thig-52 控件布局）
- 真实 Mac OS 9：macos9.app（Infinite Mac），无头驱动用 `toDataURL` 读 canvas
- macthemes.garden：Platinum 窗口铬数值
- 上游项目：`github.com/livid/exe`，提交 `1f405ad`
- 本仓库：`demo/platinum-ui/platinum/`（共享样式块）、`demo/platinum-ui/img/`（图标和桌面图案）
