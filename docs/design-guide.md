# WatchDog OS — Classicy 应用设计规范

面向本项目新增 / 重构 Classicy 应用时的 UI 设计约定。权威约束见根目录 `AGENTS.md`（架构、会话安全、配置、验证）；Classicy 组件的精确 props 以 `node_modules/@classicy/classicy/dist/**/*.d.ts` 为准，禁止凭记忆书写 `Classicy*` API。本文描述的是"怎么画"，不重复"怎么接后端"。流程保障（改动顺序、门禁、兜底）见 [ui-design-process.md](./ui-design-process.md)。

参考实现：

- 布局骨架（工具栏 / 多面板 / 主滚动区 / 状态栏）：`web/apps/layout`
- 工具栏、状态栏、面板细节：`web/apps/shortcuts`
- 设置面板范式：官方 Date and Time 控制面板（Classicy 内置 `DateAndTimeManager`）
- 像素画（`ClassicyPixelArt`）glyph 集合与用法示例（仅 pnpm dev 挂载）：`web/apps/pixart`

## 1. 应用骨架

- 目录按职责拆分，不在根平铺：
  ```
  web/apps/<app>/
  ├── index.tsx          # 组件：ClassicyApp + 主窗口 + 菜单
  ├── lib.ts             # APP_ID / APP_NAME / ICON / 窗口 id / 类型 / 默认值
  ├── icons.tsx          # 12px 像素图标（currentColor + crispEdges）
  ├── styles.css         # 内容区样式，全部限定在应用根类内
  └── components/        # 工具栏 / 面板 / 设置窗口等子组件
  ```
- 入口 = `ClassicyApp`（`id` / `name` / `icon` / `defaultWindow`）+ 主 `ClassicyWindow`。
- 主窗口内容自管滚动时必须 `scrollable={false}`，避免双滚动条（见 §7）。
- 次窗口一律条件渲染 `{open && <ClassicyWindow … />}`，不依赖 Open/Focus 双发。
- 有轮询 / 请求的应用用 `useAppOpen(appId)` 门控，桌面加载不等于应用打开。
- 示例 / 开发专用应用（现有 Layout / PixArt）：在 `web/desktop/Desktop.tsx` 用
  `import.meta.env.DEV ? lazy(() => import(…)) : null` 条件动态引入；
  生产构建会整段消除，不产出 chunk 与资源。上线前 grep 产物确认无残留。

## 2. 命名空间

- 内容区只用项目自有命名空间：现有 `wd-*`，新代码 `pt-*`（如 `.pt-layout`、`.pt-ly-set-title`）。
- 全部规则限定在应用根类内（`.pt-<app>` / 相关表单类），不写全局规则。
- 禁止 `.classicy*` / `#classicy` 选择器，不为对齐像素覆盖 Classicy 内部视觉。
- 局部主题别名收敛为 `--pt-<app>-*` CSS 变量（如 `--pt-ly-ink`）。
- 菜单项 id：`<前缀>-m-<命令>`；窗口 id 全桌面唯一（多实例派生 id）。

## 3. 主题与颜色

- 颜色只取 Classicy 主题变量：
  `--color-black` / `--color-white`、`--color-system-01…07`、
  `--color-window-document`、`--color-outline`、
  语义色 `--color-error` / `--color-alert` / `--color-theme-06`。
- 不写十六进制、rgb 字面量到 CSS / JSX。
- 需要 blend（高光、描边、同色遮罩）用 `color-mix(in srgb, var(--token)…)`；
  "标题压边线遮罩"等必须引用与窗口底色相同的 token。
- 字面量只允许出现在主题层（本项目即 Classicy 主题 / 外观包），不进应用样式。

## 4. 字体

- 字体一律 `var(--ui-font)`；等宽场景（canvas 量宽、CodeMirror）用
  `web/utils/fontStacks.ts` 的 `CJK_MONO_FALLBACK` / `withCjkFallback`。
- **代码 / 等宽字体统一走操作系统默认等宽字体，禁止指定 "Monaco"**：
  - CSS 场景用项目 token `var(--pt-mono-font)`（定义于 `web/styles.css`：
    `ui-monospace, "Cascadia Mono", Consolas, Menlo` + 中文回落（同
    `CJK_MONO_FALLBACK`）+ `monospace`），字号仍走主题 knob
    `var(--mono-font-size)`（可带回退 `var(--mono-font-size, var(--ui-font-size))`）；
  - **禁止再引用 `var(--mono-font)`**：它由 Platinum 外观包注册，实际是打包的
    Monaco 位图字体（主题默认字号 14），12px 等小字号下笔画细、观感偏小，
    2026-12 已全量迁移到 `--pt-mono-font`，新代码同样不得回退到它；
  - JS 拼栈（xterm / canvas 量宽）与 CSS token 同栈：以 `ui-monospace` /
    `monospace` generic 族打底（参考 `web/apps/terminal/lib.ts` 的
    `BASE_MONO_STACK`；改栈时与 `--pt-mono-font` 两处同步）；
  - 编辑器 / 终端设置的字体选项清单不得包含 Monaco（见
    `EDITOR_FALLBACK_FONT_FAMILIES` / `FALLBACK_FONT_FAMILIES`）；
    历史偏好里存的 Monaco / 含 Monaco 字体栈在读取时归一到默认或 Menlo，
    不产生新的 Monaco 使用。
- 字号与字重统一走主题 token：
  - 正文、分组标题、标签、按钮、复选框：`var(--ui-font-size)`（12px）+ 常规字重 400；
  - 次级说明 / 注释：与正文同为 12px 下限，靠颜色 / 间距区分层级，不缩小字号。
- **最小字号 12px（中英文一致）**：中文与英文可见文本的字号下限统一为 12px，
  任何内容（次级说明 / 注释、标签、状态栏、角标等）不得使用小于 12px 的字号。
  主题 token `--ui-font-size-small`（约 10px）低于该下限，不得用于文本。
- 不自行放大或加粗标题；层级靠分组、间距与位置表达（对齐官方控制面板）。
- 压在边线上的标题 `line-height: var(--ui-font-size)`，其余 `normal`。
- 不写 `calc(var(--ui-font-size) + Npx)` 之类的派生字号。

## 5. 尺寸与 1px 线条

- 控件高 20px；**单行工具栏外高 33px** = `padding-top/bottom: 6px`（12px 面）
  + 20px 控件 + 1px `border-bottom` 黑线（用浏览器 `getBoundingClientRect` 量外高，别把
  1px 边框漏算成 32px 或重复加一遍 padding）；
  状态栏 = 1px `border-top` 黑线 + 14px 面 = 外高 **15px**，右侧预留约 22px 给窗口缩放角。
- **行内容器禁止因「按钮自带 margin」省掉纵向 padding**：当把按钮 `margin` 归零交给父容器
  `gap` 时，容器的 `padding-top/bottom: 6px` 必须保留；改成 `padding: 0 8px` 会让工具栏缩成
  22px、按钮上下贴边。验收工具栏先量 `toolbar.offsetHeight` 和首末控件的 `cy`
  （`rect.top + rect.height / 2`），而非只看 CSS 写了 6px。
- 1px 线必须是独立盒子的 border：
  工具栏 `border-bottom`、左/右面板 `border-right/left`、
  底部面板 `border-top`、状态栏 `border-top`、分组框 `border`。
- 不用 box-shadow 画结构线；bevel / 内凹高光可用多层 inset shadow + `color-mix`。

## 6. 交互态

- 无 hover 态；瞬时按下用 `:active`，锁存开关用 `aria-pressed="true"` 表达打开态。
- 焦点环统一：`:focus-visible { outline: 2px solid var(--color-outline); offset 1px }`。
- 图标按钮必须有 `aria-label` + `title`；表单控件用外部 `<label htmlFor>` 关联原生 input/button。
- `prefers-reduced-motion: reduce` 下关闭动画 / 过渡（文字扫光类动画须同时还原静态文字色，避免 `color: transparent` 隐形）。
- 流式等待态保持轻量：不用条纹进度条或边框进度盒，用次级文本色 + 主文本色高光扫过文字（`background-clip: text`）；
  列表项进行中状态保留原标题、前置旋转状态图标并置灰（`aria-disabled`），不拿占位文案覆盖标题。
- 中文回落：文本走主题字体即可；canvas / 编辑器等拿不到 CSS 变量的场景用 `withCjkFallback`。

## 7. 布局与滚动

- 骨架用 flex：纵向（工具栏 → 主体 → 状态栏），主体内横向 / 纵向分栏；
  面板用 `{open && <Panel />}` 条件渲染，不渲染即关闭。
- 单一滚动容器：需要内部滚动用 `ClassicyScrollArea`（获得外观原生滚动条），
  窗口保持 `scrollable={false}`，杜绝窗口级第二套滚动条。
- 可变尺寸通过 CSS 变量注入（`--pt-<app>-*`），由状态 / 设置驱动，不写死在样式里。
- 窄容器降级用 container query（`container-name: pt-<app>`）收起次要信息；
  组件不各自监听 resize，断点统一走 `web/utils/responsive.ts`
  （<768 mobile / 768–1024 tablet / >1024 desktop）。

## 8. 菜单

依据 `docs/classicy-agent-reference/BUILDING-APPS.md` §9 与
`reference/04-05-menus.md`（组件行为）、ClassicyAppMenuHooks / ClassicyAppQuit
的 `.d.ts`（助手签名）。本节定义全部应用统一的菜单骨架、分组语义与快捷键
分配；Classicy 行为以文档为准，本节只叠加项目约定。

### 8.1 骨架与顺序

- 顶级菜单顺序固定：`<APP_NAME>`（应用菜单）→ `File` → `Edit`
  （仅含文本编辑 / 查找的应用）→ `View` → 应用域菜单（`Go` / `Favorites` /
  `Range` 等，可选）→ Help（系统渲染，应用不自带）。
- 顶级菜单 id 统一 `<前缀>-menu` / `-file` / `-edit` / `-view` / `-<域>`；
  菜单项 id `<前缀>-m-<命令>`（§2）。
- 分组只用 `{ id: 'spacer' }`：同一组命令相邻，语义突变处才加分隔线，
  菜单首尾不放 spacer。
- `appMenu` / `contextMenu` / help 菜单项必须 `useMemo`；省略 `appMenu`
  不会清空菜单栏（回退窗口已存 menuBar），真要不带菜单的窗口传显式空结构。
- 应用不得在内容区自绘菜单栏 / 菜单条（finder 的窗内菜单条为存量遗留，
  其数据源已复用 `appMenu`，重构时迁回 Classicy 渲染）。

### 8.2 应用菜单（首菜单）：About / Settings / Quit 常驻

```
About <App>            ← useClassicyAboutMenu；id `${appId}_about` 不可改
────────
Settings…      ⌘,      ← 无设置窗口的应用可省（schedule / icons）
────────
Quit           ⌥Q      ← 必有
```

- 三项之外不得把应用业务命令堆进首菜单（业务命令归 File / View / 域菜单）。
- About 会被屏幕菜单栏提升进 Apple 菜单并从应用菜单剥离（Classicy 行为），
  因此本项目统一只放首菜单，不再向 File 里重复放置。
- `Settings…` 标题逐字固定，禁用 `Editor Settings…` 等变体；设置窗口范式见 §9。
- **Quit 必须显式提供，不依赖 ClassicyApp 自动追加的 File ▸ Quit**：菜单树中
  存在 title `"Quit"`（或 id 尾 `_quit`）的项会抑制自动追加，菜单结构因此
  稳定（icons / pixart 等无 File 菜单的应用不会被插入一个排最前的临时
  File 菜单）。统一用共享 `web/utils/quitMenuItem.ts`（id `<appId>-m-quit`）。
- 有未保存数据的应用（editor 范式）：注册 `registerClassicyAppQuitGuard`，
  Quit 必须经 `requestClassicyAppQuit`（守卫版）退出，不得直接 dispatch
  `ClassicyAppClose` 绕过守卫；共享助手应统一改走守卫版（无 guard 注册时
  行为不变）。
- Sign Out 仅由 `Desktop.tsx` 注入，应用菜单不放登出项。

### 8.3 File：文档 / 对象生命周期 + 应用主动作

语义分组（每组可省；整组顺序按应用主工作流可调，但同组命令必须相邻）：

1. 新建：`New…` ⌘N / `New Folder…` ⇧⌘N / `New Window`（多窗口应用）；
2. 打开：`Open…` ⌘O / `Choose File…` ⌘O / `Open Album…`；
3. 保存 / 导出：`Save` ⌘S / `Export…` / `Convert…` / `Backup Database…`；
4. 选中对象操作（作用于当前选中项，无选中 `disabled` 保留不隐藏）：
   `Get Info…` ⌘I / `Print…` ⌘P / `Extract…` / `Compress…` / `Edit Task…`；
5. 应用主命令（无对象概念的主操作）：`Take Photo` / `Start Recording` /
   `Run Shortcut` / `Run Renewal Check…`；
6. 数据进出与连接：`Import…` / `Restore Draft…` / `CUPS Server…`；
7. `Close Window` ⌘W：可选；提供时固定为末尾 spacer + 该项，onClickFunc
   用 `useClassicyWindowClose`（窗口关闭钮已可关窗，不强制提供）。

- 无任何文档 / 对象语义时整个 File 菜单可省略（monitor 移走 Refresh 后即省）。
- `Refresh` 不放 File（→ §8.5 View 首位）；`Delete…` ⌘⌫ 属选中对象操作，
  必须走确认对话框。

### 8.4 Edit：文本编辑与查找

- 提供条件：应用含可编辑文本（textarea / input / 编辑器）。
- 标准实现 `useClassicyEditMenu(<前缀>)`（Undo / Cut / Copy / Paste / Clear /
  Select All，`nativeShortcut`，作用于最后聚焦的文本框）；禁止自建这六项。
- 允许自建的两类例外（注释声明 + 内联实现）：
  - 自管编辑器（editor CodeMirror / terminal xterm）：Undo / Redo / Find
    走自身命令栈，非标准文本框；
  - 操作对象是文件选择而非文本框（finder）：Cut / Copy / Paste 作用于选中
    条目，与右键菜单、快捷键三路等价。
- 查找类命令固定在 Edit 末尾：`Find…` ⌘F / `Find Next` ⌘G /
  `Find Previous` ⇧⌘G / `Replace…` ⇧⌘H（不放 View）。
- 不使用 hook 的 `preferencesItem` 参数：Settings 固定在应用菜单（§8.2），
  不进 Edit 末尾。

### 8.5 View：显示状态

分组顺序（各组可省）：

1. `Refresh` ⌘R（`checked: false`）固定首位；
2. spacer；
3. 视图 / 模式互斥组（`View as Icons` / `View as List`、`Cards` / `List`、
   `Photo Mode` / `Video Mode`、内容区块 tabs）：checked，键位 ⌘1…⌘9；
4. spacer；
5. 面板 / 区域开合（`Show Library` / `Show Run Log` / `Mini Monitor` /
   `Show Left Panel` 等）：checked，键位 ⌥⌘<字母> 或空闲 ⌘ 组合；
6. 次级窗口类命令（`Dashboard…` 等）可放末尾。

### 8.6 域菜单

- 排在 View 之后，命名用域名词（`Go` / `Favorites` / `Range`）。
- 仅当 ≥3 条命令且构成独立工作流时独立成菜单，否则并入 View。

### 8.7 checked 显式声明（Classicy 渲染硬约束）

- 勾选列按 `checked !== undefined` 渲染：同一菜单内任何一项声明 `checked`，
  则该菜单**所有项**必须显式声明（动作项写 `checked: false`），否则无勾选列
  的项左移约 21px、标题起点错位（finder 已踩坑并注释）。
- 互斥组 / 开关项必声明；纯动作项在已含 checked 项的菜单里补 `checked: false`。

### 8.8 标准快捷键表

| 命令 | 键 | 归属 |
|---|---|---|
| Settings… | ⌘, | 应用菜单 |
| Quit | ⌥Q | 应用菜单 |
| New… / New Session / New Task… / New Window | ⌘N | File |
| New Folder… | ⇧⌘N | File |
| Open… / Choose File… | ⌘O | File |
| Save | ⌘S | File |
| Export… / Convert… / Edit… | ⌘E | File |
| Get Info… | ⌘I | File |
| Print… | ⌘P | File |
| Upload File… | ⌥⌘U | File |
| Extract… / Compress… | ⌥⌘E / ⌥⌘C | File |
| Delete… | ⌘⌫ | File |
| Close Window | ⌘W | File |
| Undo / Redo | ⌘Z / ⇧⌘Z | Edit |
| Select All | ⌘A | Edit（hook 自带） |
| Find… / Find Next / Find Previous / Replace… | ⌘F / ⌘G / ⇧⌘G / ⇧⌘H | Edit |
| Refresh | ⌘R（应用内被占时 ⇧⌘R） | View |
| 视图互斥 / 区块切换 | ⌘1…⌘9 | View |
| 次级切换（数据范围等） | ⌥1…⌥9 | 域菜单 |
| 面板 / 区域开合 | ⌥⌘<字母> | View |

- 键位应用内唯一；新命令先查本表，表外键位避开表内含义。
- 字形用 `⌘` / `⇧` / `⌥` / `⌃`；⌘ 的实际监听键由外观包 layout 决定，
  应用不自行拦截 / preventDefault。

### 8.9 文案与状态

- 英文 Title Case、动词开头；弹对话框的命令加 `…`；破坏性命令先确认。
- About / Settings… / Quit / Close Window / Refresh / Find… / Undo 等
  标准命令标题逐字固定，不造变体。
- 不可用置 `disabled` 而非隐藏（选中对象操作无选中时保留置灰）。
- Help 命令用 `useClassicyHelpMenu` 注册（items 必须 memo），不出现在
  `appMenu` 顶层。

### 8.10 存量对齐记录（2026-12 已按本节整改）

1. editor：`Editor Settings…` 移至应用菜单并统一为 `Settings…`
   （ExportDialog 的路径引用与按钮标签同步）；应用菜单补守卫版 Quit；
   `ed-app` → `ed-menu`。
2. chat / finder（含 PreviewWindow）：应用菜单补共享 `quitMenuItem`
   （原先依赖自动 File ▸ Quit，与其他应用结构不一）；
   `fm-app` / `fm-pv-app` → `-menu`。
3. printer / ledger / certs / shortcuts / layout：应用菜单统一三段式
   （About ─ Settings ─ Quit；chat / finder 原已符合）。
4. monitor：Refresh 移 View 首位（File 菜单随之省略）；`Range` 移 View 之后。
5. terminal：Find 组移 Edit 末尾，View 菜单随之省略；`tm-app` → `tm-menu`
   （windowlessMenu 同步）。
6. schedule：Refresh 快捷键 ⇧⌘R 改 ⌘R；shortcuts 因 `Run Shortcut` 占 ⌘R
   保留 ⇧⌘R（§8.8 冲突让位规则）。
7. pixart：View 菜单 `Refresh` 补 `checked: false`（勾选列对齐）。
8. camera / converter：`cam-app` / `cv-app` → `-menu`。
9. `web/utils/quitMenuItem.ts` 改为经 `requestClassicyAppQuit` 的守卫版
   （editor 已注册 quit guard，直接复用共享助手）。
10. notifications（srv-notifications.app）：主窗口只保留 `Notifications` / `Reminders`
    两个视图（不内嵌 Settings 视图）；设置用独立 `ClassicyWindow`（内部 `ClassicyTabs` 分
    General / Do Not Disturb / Monitoring / Notification Center 四页签，
    仅可关闭、`taskbarButton={false}`），菜单入口归位首菜单 `About / Settings… ⌘, / Quit`（§8.1、§8.2），
    `View` 只放 Notifications / Reminders 切换与 Refresh，主窗口工具栏右侧 `Settings…` 打开同一个独立设置窗；
    菜单栏铃铛与底部 Control Strip 铃铛点击弹出同一份原生 `menuItems` 下拉通知清单（不再直接打开主窗口）。

## 9. 设置窗口（控制面板范式）

参考官方 Date and Time 控制面板（Classicy 内置 `DateAndTimeManager`）。

- 独立 `ClassicyWindow`：仅可关闭（不可缩放 / 折叠 / 调整大小）+ 宽度固定、高度由内容
  决定（`initialSize={[W, 0]}`、`scrollable={false}`）+ 传入 `appMenu`（保持菜单栏不丢）。
- **长表单例外：`scrollable="whenCapped"`**。表单自然高度可能超过桌面可视高度时（多分组、
  多字段带提示的设置面板），`scrollable` 取 `"whenCapped"`：窗口按内容自然高度绘制，正常
  桌面下不滚动；仅当桌面剩余高度把窗口裁短时才出现外观原生滚动条（行为见 ClassicyWindow
  `.d.ts`）。禁止用「固定矮高度（如 `[W, 480]`）+ 整窗滚动」兜底——那会同时违反高度贴合
  内容（§16）与外观原生滚动条（§7）两条。
- 面板型设置用 `backgroundColor="var(--color-system-03)"` 灰底；
  对话框型可用默认白底。二选一，同一应用内保持一致。
- 分组：`2px groove` 浅灰边框（`color-mix(in srgb, var(--color-system-01), var(--color-white) 6%)`）；
  标题 `12px / 400` 压在边线上，并以与窗口底色相同的 token 做遮罩底；
  分组内边距 `12px 10px 10px`，表单左右内边距 `12px`。
- 控件紧凑不铺满：左侧标签列 + 三档控件宽（约 110 / 160 / 200px）；
  只用原生 `ClassicyInput` / `ClassicyPopUpMenu` / `ClassicyCheckbox` / `ClassicyButton`。
- 交互：本地草稿 + 显式 Save；`ClassicyForm` 提交、确认按钮 `isDefault buttonType="submit"`、
  Escape 关闭。有后端配置时改走 `GET/PUT /api/config/apps/:app`
  （字段校验、敏感字段脱敏、`restartFields` 语义见 `AGENTS.md`）。
- **多页签设置窗**：配置天然分为若干独立模块时用 `ClassicyTabs`（默认 `medium` 档，保持 12px 字号；
  禁用 `small` 档）替代分组框堆叠。页签标题即分组语义，页签内不再套同名 groove 分组框与压线标题，
  直接排 §14 的「左标签列 + 控件列」行。
  - 窄屏标签兜底：Classicy 基础样式在 `@media (max-width: 480px)` 下隐藏所有 `ClassicyControlLabelHolder`
    （`ClassicyCheckbox` 的 `label`、`ClassicyInput` 的 `labelTitle`、`ClassicyPopUpMenu` 的 `label` 均被隐藏）。
    在自有容器内用 `useViewport().width <= 480`（统一取自 `web/utils/responsive.ts`）判定，把组件内建
    `label`/`labelTitle` 置空并改由自有 `<label className="pt-*-label" htmlFor={id}>` 承载文字
    （范式：`ChatOnboardingWindow` 的 `pt-chat-mobile-label`）。禁止用 CSS 覆盖 `.classicyControlLabelHolder`
    或改 `.classicyTabs*` 内部视觉；窄屏 `ClassicyTabs` 保持原生横向滚动与左右步进箭头。
  - 白底对话框型：`ClassicyWindow` 默认白底（或显式 `backgroundColor="var(--color-window-document)"`）+
    `ClassicyForm layout="dialog"`；因 `ClassicyTabs` 面板自带 `system-02` 底色且禁止 `.classicy*` 覆盖，
    每个页签 `children` 内包一层自有 `pt-*` 白底容器（`background: var(--color-window-document)` +
    1px `var(--color-system-04)` border + 内边距）承载表单行。
  - 草稿与校验跳页签：草稿 state 放在 `ClassicyTabs` 外层父组件（切页签与重挂载均不丢草稿）。
    `ClassicyTabs` 非受控（`defaultTab` 仅挂载生效），保存校验或 `AppConfigError.field` 出错时，
    用 `activeTab` + 递增 nonce 作 `key` 跳转到第一个含错误的页签，避免错误落在隐藏页签不可见
    （范式：`ChatSettingsWindow`）。窗口高度可随当前页签贴合（`initialSize={[W, 0]}` +
    `scrollable="whenCapped"`），动作行紧跟页签放在正常流中，不用空白撑高。
- **窗口高度：由表单内容决定，表单内不允许任何「吃高度」的留白（设置窗口强制规范）**：
  - 设置窗口外框高度必须贴合内容：`initialSize={[W, 0]}`（高度 `0` = 按内容自适应）+
    `scrollable={false}`（参考 Editor 设置窗、`ExportDialog`、Finder 信息窗）。字段、提示、
    加载 / 错误态增删时窗口高度自动跟随；按钮行底边与内容区底边只保留表单 `padding-bottom`
    （10px）与 `ClassicyButton` 自带外边距（约 6px），不出现额外空白。
  - **禁止**用「固定大高度 + `growable` + 表单 `height: 100%` + 底部区 `margin-top: auto`
    把按钮钉到底部」来兜底：多余高度不会被消除，只会从按钮下方转移到最后一个分组与底部说明
    之间，变成大片空白（Camera Settings 两次踩坑：先是按钮下方留白，改成贴底后变成分组与
    说明之间留白）。同理禁止用 `flex: 1` 占位块 / 空白 `margin` 撑开中间。
  - 只有窗口必须固定高度（可调整大小、多页签固定面板、内容区自带滚动）时才允许
    `growable` + 表单 `height: 100%` + 底部区 `margin-top: auto`（如 `TerminalSettingsWindow`），
    且前提是中间内容自身能伸展（页签面板 / 滚动区），而不是靠空白填满。
  - 表单纵向结构统一：分组 →（可选）说明 / 错误 / 重启提示 → 动作行；间距只用父容器 `gap`
    （表单 `gap: 10px`，底部区内部 `gap: 6px`），动作行紧跟内容并右对齐，四边只保留
    `padding: 12px 12px 10px`，不额外添加纵向空白。

## 10. 内容与占位

- 面板 / 容器允许先交付空壳（标题条 + 空体），不提前设计业务内容。
- 仅为演示滚动等能力时放最小占位块（单个高占位区 + 一行说明），
  占位块边线同样走 1px border + 主题 token。

## 11. 状态栏

- `role="status"` + `aria-live="polite"`。
- 左侧状态点（ok / bad / warn / muted，颜色走语义 token）+ 消息；
  右侧统计信息 `font-variant-numeric: tabular-nums`。
- 外高 15px（`box-sizing: border-box; height: 15px` = 1px 黑线 border + 14px 内容面），
  内边距用 `padding: 0 22px 0 8px`（水平预留缩放角，纵向不额外撑高），
  并设 `overflow: clip; white-space: nowrap` + 消息 `text-overflow: ellipsis`。
  **不要用 `min-height: 20px` + 纵向 padding 拼状态栏**：`line-height: normal`（约 17px）
  叠加 `3px` 上下 padding 和 1px border 会把状态栏撑到 23–24px。
- 状态栏左侧是状态点+消息、右侧是统计信息，顺序不要颠倒；状态栏底色用
  `--color-system-02`（chrome 色）而非纸色或选中高亮色。

## 12. 像素图标

- 12px 内容区图标：inline SVG、整数坐标、`shape-rendering="crispEdges"`、
  颜色一律 `currentColor`，由 `.pt-*` token 决定。
- 应用 / 对象 32px 图标：独立 SVG 资源放 `web/assets/icons/`，
  `?no-inline` 导入（避免内联 data URI 破坏 Classicy 图标遮罩）。

## 13. 像素画（ClassicyPixelArt）

主题相关的小型位图 glyph（菜单记号、工具栏图案、状态点，7×7 / 16×16 级别）
用 `ClassicyPixelArt`（`@classicy/classicy`）绘制：字符画渲染成内联 SVG，
逐像素精确且颜色走主题 token，切 Appearance 主题自动重绘。集合与用法示例见
`web/apps/pixart`（仅 pnpm dev 挂载），新增 glyph 登记进其 `lib.ts` 的 `GLYPHS`。

- token 调色：每字符一像素，宽度取首行长度 —— `K` 黑、`W` 白、`1`–`7`
  系统灰、`b` `c` `d` 主题强调色 02–04、`m` `n` 混合色阶、`.` 透明；
  颜色全部来自 token 映射，不在 rows 之外写死颜色。
- 传参二选一：`rows={…}` 直接传字符画；`art="键名"` 引用 Appearance Package
  注册的像素 system art（如 `controlStripTab` / `popUpSliderThumb`），经
  asset registry 在渲染时解析当前包。包侧注册用 `encodeClassicyPixelArtRows`
  + `registerClassicySystemArt`，读取用 `useClassicyPixelArtRows`；
  精确 props 以包内 `.d.ts` 为准。
- 装饰性：输出的 SVG 为 `aria-hidden`，语义挂外层控件
  （`aria-label` + `title`）。
- 原生尺寸渲染（rows 行列数即 px）；放大只允许整数倍（×1 / ×2 / ×4 / ×8，
  `transform: scale` + 左上 origin，容器按倍数预留宽高），禁止非整数拉伸。
- 边界：彩色图片图标不走它（§12 的 32px SVG 资产 + `ClassicyIcon`）；
  可选中 / 拖拽的 Finder 图标同样是 `ClassicyIcon`。

## 14. 对齐原则

- **总则：用布局属性对齐，不靠魔法数字。** 对齐一律交给 flex / grid 的
  `align-items` / `justify-content` / `gap`，禁止用 `vertical-align`、
  目测 `margin-top`、`position: relative; top/left` 微调图标或文字。
  同一父容器内间距只用一个 `gap` 值（优先 Classicy 的
  `--control-padding-tight` / `--control-padding` / `--layout-item-gap` /
  `--button-gap` / `--control-label-gap`，或应用自有 `--pt-<app>-*` 变量）。

- **图标 + 文本（按钮、标签、菜单项）：水平垂直双居中。**
  容器 `display: inline-flex; align-items: center; justify-content: center`，
  图标与文字之间用 `gap`（约 4–6px）而非空格或 margin。
  图标 `flex: none`、按整数像素尺寸渲染（12 / 24px），不随文字压缩、
  不参与基线对齐；按钮高度 20px 时图标与文本中心与按钮中心重合。
  纯图标按钮固定宽高正方形 + 双居中，不靠 `padding` 凑居中。

- **文本 + 表单控件左右排版（输入框 + 按钮、前缀说明 + 输入等）：同行双居中。**
  行容器 `display: flex; align-items: center`（控件高统一 20px，中心落在
  同一条水平线上）；横向用 `gap` 分隔。
  可伸缩控件 `flex: 1 1 auto; min-width: 0`，固定按钮 / 图标按钮 `flex: none`；
  多行控件（textarea、带 hint 的块）整行改为 `align-items: flex-start`，
  让文本与控件首行对齐，不强行垂直居中。

- **工具栏内嵌表单控件：外层槽位约束宽度，禁止直接裸放。**
  `ClassicyPopUpMenu` 的外层 `.classicyPopUpMenuWrapper` 原生带 `flex: 1` / `width: 100%`，
  `ClassicyInput` 的外层 `.classicyInputHolder` 原生带 `width: 100%`，其 `className` / `style`
  也不会加在外层 holder 上（`ClassicyPopUpMenu` 的 `style` 只落在内部 pop-up box）。
  把它们直接放进 flex 工具栏会导致下拉框和输入框各自撑满一行、换行 2–3 行、标签与控件分家。
  正确做法（参考 `.ptl-field`、`.pt-note-field`）：
  1. 用 `<span className="pt-<app>-field">` 包裹每个控件，外层槽位上设
     `display: flex; align-items: center; flex: 0 1 <目标宽>; width: <目标宽>; min-width: 0`，
     宽度参考 §9 三档（如颜色筛选约 136px、搜索框约 184px，窄容器可 `flex: 0 1` 收缩）。
  2. 带文字标签直接传给组件的 `label` / `labelTitle` + `labelPosition="left"`，让 Classicy
     原生 `ClassicyControlLabel` 与控件绑定居中；不要再在组件外手写一个游离的 `<span>` 标签。
  3. **按钮组与表单槽位各自成组**：左侧动作按钮包进一个 `flex: none` 的 group 容器，
     右侧筛选槽位包进另一个 group 容器，外层工具栏 `justify-content: space-between; gap: 8px`
     左右撑开；中间不要再插一个空的 `flex: 1` spacer 元素（它会把左右组往中间推，破坏两端对齐）。

- **工具栏按钮 margin 归零、留白全部由父容器统一预算。**
  工具栏内的 `ClassicyButton` / `ClassicyToggleButton` 常放的是裸 `ClassicyButton`，不像
  `ClassicyControlGroupFormRow` 会自动帮子按钮去 margin。若按钮保留 `margin="sm"`（3px），
  父容器又有 `padding: 6px 8px; gap: 8px`，实测按钮左缘会变成 `8 + 3 = 11px`、相邻按钮中心距会多出
  `3 + 3 = 6px`。做法：通过按钮外层 group 容器给直接子按钮统一 `margin: 0`（普通 CSS 声明、
  非 `.classicy*` 选择器覆盖），由父 group 的 `gap`（`var(--layout-item-gap)`，4px）控制按钮间距、
  工具栏自身 `padding: 6px 8px` 控制四边留白，做到按钮左缘精确落在 `x + 8px`。

- **工具栏同组控件尺寸统一 20px、背景统一 chrome 色。**
  - 自定义色板 / 小图标按钮与同行 `ClassicyButton` 混排时，统一高度 **20px**（管理器详情栏用
    20×20；`windowType="utility"` 的紧凑 Pin 小窗可用 16×16 色板配 20px 高小按钮，同一组内
    保持垂直居中）。原生 `<button>` 不设 `font-size` 会落到浏览器 UA 默认 `13.3333px`（不会随父级 12px），
    必须显式写 `font-size: var(--ui-font-size); line-height: ...`。
  - **工具栏 / 详情栏背景统一用 chrome 色 `--color-system-02`**，不要把详情栏刷成便签纸色或
    选中高亮色——亮色底会让浅色色板和按钮失去边界对比。纸色只铺正文编辑区 / 便签面。
  - **窗口最小尺寸下不换行**：container query 的换行断点必须低于窗口 `minimumSize` 内容宽，
    或先靠槽位 `flex: 0 1` 收缩吸收（例：最小窗口 680px 时内容宽约 661px，断点设 560px，
    正常尺寸保持单行 33px，极窄窗口才 `flex-wrap: wrap` 并左对齐，不留 `space-between` 半行空白）。

- **一行多项：按单项宽度是否规律选择对齐方式，整行铺满容器内容宽。**
  工具栏、卡片行、统计格、列表行等同一行排多个项目时，首项左缘贴容器左内边距、
  末项右缘贴容器右内边距，不留单侧闲置空白，也不靠目测 margin 推齐。
  - **宽度不规则（各项按内容自适应宽度，如按钮组 + 搜索框、左标题 + 右操作）：
    左右对齐。** 首项左对齐容器左缘、末项右对齐容器右缘；中间间距交给
    `justify-content: space-between`，或由弹性项 `flex: 1 1 auto; min-width: 0`
    吸收剩余宽度，或末项用 `margin-left: auto` 推到最右（参考 `.pt-sch-import-meta`、
    `.pt-sch-search`）。禁止整组左堆叠后右侧留大片空白，禁止整组居中造成两端留白不等。
  - **宽度规律（各项等宽，如统计格、等宽按钮组、等宽卡片行）：
    左右两端对齐、居中均匀居中、间隔等比例。** 用
    `display: grid; grid-template-columns: repeat(N, minmax(0, 1fr)); gap: <统一 gap>`
    等分列宽（N 随容器查询切换），首列左缘与末列右缘贴齐容器，每格内容在格内
    水平居中（`justify-items: center` 或格内 flex 居中），剩余宽度由等分列等比吸收，
    项与项之间的可视间隔始终相等且一致缩放。项目有固定宽度时保持项宽不变，
    行容器用 `display: flex; justify-content: space-between; gap: <统一 gap>` 让间隔
    等比例分配；整组需要居中时（如空态操作组）用 `justify-content: center` + `gap`，
    保持相对容器中心居中、左右留白对称。

- **左 label + 右控件（设置表单）：左对齐 + 同列同线。**
  行用两列网格：`display: grid; grid-template-columns: max-content minmax(0, 1fr)`
  （或统一固定标签列宽，如 92–110px），`align-items: center`，单一 `column-gap`
  （对齐 Classicy 官方 `ClassicyControlGroup layout="form"` 的 `max-content 1fr`）。
  左侧 label 左对齐（不右对齐）、单行不换行；右侧控件左对齐，
  同一组内所有控件左边缘落在同一条垂直线上，宽度走 §9 的三档控件宽，
  不随内容长度抖动。单行控件与 label 垂直中心对齐；多行控件（textarea）
  标签顶部与控件顶线对齐（`align-items: start`）。
  错误 / 提示文本放在控件列内（`grid-column: 2`），不占用 label 列。

- **表单操作按钮：右对齐。**
  底部按钮区 `display: flex; justify-content: flex-end; gap: var(--button-gap)`
  （即 `ClassicyFormButtonRow` 语义）。顺序固定为次操作在左、主操作（default /
  submit）在最右；确认类对话框同理：Cancel 在左、确认在右。
  按钮区不居中、不与表单分散对齐；仅有一个按钮时同样靠右。
  设置窗口的动作行紧跟内容，按 §9 用 `initialSize={[W, 0]}` 让窗口高度贴合表单；
  不要用 `margin-top: auto` / 固定大高度制造按钮贴底的空白。

- **按钮行间距必须先算组件自带 margin，禁止与父容器 gap 叠加。**
  Classicy 原生组件不是无样式容器：`ClassicyFormButtonRow` 固定
  `margin-top: var(--layout-group-gap)`（Platinum 为 16px，用途是 `ClassicyForm`
  内分隔控件组）；`ClassicyButton` 默认 `margin="md"` =
  `var(--window-padding-size)`（Platinum 为 6px，`sm` 为其一半）。放进已有
  `gap: var(--layout-item-gap)`（4px）的 flex 列时，按钮上方会变成
  `4 + 16 + 6 = 26px`，按钮下方还有 `6 + 容器 padding`，形成"上方空一大块、
  下方贴边"的观感（文件选择器曾踩坑）。规避方法：
  1. 用 `ClassicyFormButtonRow` 就放在 `ClassicyForm` 内作为最后一行，
     父容器不再额外给它 gap；不要把它塞进普通 flex 列。
  2. 非表单的紧凑对话框（文件选择器、信息窗等）用自有 `pt-*` 容器实现同等
     按钮行语义：`display: flex; justify-content: flex-end; gap: var(--button-gap)`，
     不引入 group-gap。
  3. 不用 `style={{ marginTop: 0 }}` 或 `.classicy*` 选择器覆盖原生视觉（见 §2）；
     在"是否使用该组件"这一层做选择，而不是事后打补丁。
  4. 基准配方参考 Layout Settings（`.pt-ly-settings-form` / `.pt-ly-set-actions`）：
     表单 `gap: 10px`、`padding: 12px 12px 10px`，按钮行用自有 flex 容器，
     于是按钮上间距 = `10 + 6 = 16px`、下间距 = `6 + 10 = 16px`，上下一致。
     紧凑对话框沿用这组数值即可，不要只调按钮行而把容器 padding 留在 4px。
  5. 验收时算一遍：上间距 = 父 gap + 按钮 margin-top，下间距 =
     按钮 margin-bottom + 容器 padding，两者应接近；上间距明显大于下间距
     就说明有组件 margin 漏算，下间距明显过小说明容器 padding 不足。

- **例外：纯文本键值行可用基线对齐。**
  两侧都是文本（如 CUPS 信息 `.pt-cups-row`）时允许 `align-items: baseline`
  + 两列网格，保证字号不同的文本底部基线一致；一旦涉及输入框、按钮等控件，
  回到上面的中心对齐规则。

## 15. 容器原则

- **滚动容器撑满固定高度容器，四周留白等比一致。**
  固定高度容器（主窗口内容区、侧栏、底部面板等）用
  `display: flex; flex-direction: column`；滚动容器（`ClassicyScrollArea`）
  设 `flex: 1 1 auto; min-height: 0` 撑满剩余高度，不写死高度、
  不用 `height: calc(… - 标题条)` 预留空间（参考 `.pt-ly-main` / `.pt-ly-main-scroll`）。
  滚动内容内层 `box-sizing: border-box; min-height: 100%` + 四边同一内边距
  （如 `padding: 12px`），内容不足时仍铺满可视区、超出时滚动条贴容器边缘，
  上下左右留白一致（收敛为 `--pt-<app>-pad` 局部变量，不散落多个数字）。
  滚动容器的 padding 加在内容内层而非滚动容器本身，
  避免滚动条与内容之间出现错位留白。

- **容器内边距统一，文本 / 表单 / 卡片不贴边。**
  容器（窗口内容区、面板、分组框、卡片、对话框、占位块）内所有内容
  必须落在 padding 之内，不紧贴边框或窗口边缘：
  - 每个容器只用一个统一内边距值，优先四边同值；确需不对称时水平 / 垂直各自成对
    （如分组框 `12px 10px 10px`、表单左右 `12px`，见 §9），且同一应用内保持一致；
  - 间距用父容器 `gap` 表达，不在子元素上各写 `margin` 拼留白，
    避免相邻元素间距叠加失控；原生 / 第三方组件自带的 margin 同样计入
    间距预算（典型见 §14 `ClassicyFormButtonRow`）；
  - 嵌套容器（面板内有卡片、卡片内有表单）每层各自保留内边距，
    不因外层已留白而取消内层留白；选中 / 高亮背景可铺到容器内边距，
    但文本内容仍保持对齐线（§14）。

## 16. 验证基线

- `pnpm typecheck` + `pnpm build` 必跑；dev-only 应用 grep 生产产物确认无残留
  （应用 id、命名空间类名、专属资源均不应出现）。
- 按 1 / 1.25 / 1.5 / 2 倍验收；确认无 hover、有 `:active`、焦点环、reduced-motion 生效。
- **工具栏 / 表单控件实测验收（CDP 量盒模型，不凭肉眼猜）**：
  1. 单行工具栏 `getBoundingClientRect().height` 为 **33px**，详情工具行同样 **33px**，
     状态栏为 **15px**；
  2. 同行按钮 / 下拉框 / 输入框 / 色板的垂直中心 `rect.top + rect.height / 2` 完全相等，
     高度均为 `20px`（显式设计的紧凑小色板除外）；
  3. 工具栏首个按钮左缘 = `toolbar.x + 8px`（不含 1px border 的盒内左缘），最后一个控件右缘贴
     `toolbar.right - 1 - 8`，相邻按钮间距等于父 `gap`（无 margin 叠加）；
  4. 在 `minimumSize` 窗口宽度下工具栏仍单行不换行；DPR 1 / 1.25 / 1.5 / 2 下重复测量结果一致、
     无标签被挤出或孤行。
- 设置窗口验收：默认 / 加载 / 错误状态下窗口高度贴合表单内容；最后分组 → 说明/错误 →
  动作行的间距等于表单 `gap`（10px）与底部区 `gap`（6px）；按钮行下方只剩表单
  `padding-bottom`（10px）+ `ClassicyButton` 自身外边距（约 6px），不得出现大于正常间距的空白（见 §9）。
  采用 `whenCapped` 的长表单另验：正常桌面高度下无滚动条，窗口被桌面裁短时出现的是外观原生滚动条而非浏览器滚动条。
- 按钮行验收：上间距（父 gap + 按钮 margin-top）与下间距（按钮 margin-bottom +
  容器 padding）应接近；出现"按钮上方大块空白、下方贴边"时先查组件自带 margin（见 §14）。
- 交互用无头浏览器（CDP）冒烟：打开应用、面板开关、滚动、设置保存、
  刷新后不自动打开（`resetRestoredDesktopApps()` 语义），且无控制台报错。
- 按改动范围运行 `test/` 下对应脚本；提交前 `node scripts/check-commit-env.mjs`。
- 注释与提交信息用中文。

## 17. 桌面非模态通知 Toast、菜单栏铃铛与提醒弹窗

桌面通知分为三条互不混用的通道（不使用 `Notification.requestPermission` / Web Push）：

1. **日常通知 Toast（非模态、非窗口）**
   - 位置：portal 到 `#classicyDesktop`，`.pt-ntf-toast-layer` 绝对定位在菜单栏下方右侧
     （`top: calc(var(--menu-bar-height, 20px) + 8px)`，`right: 8px`），宽 `320px`
     （mobile 档 `min(320px, calc(100% - 16px))`，断点只取 `useLayoutMode()`，不监听 resize）。
   - 层级：`z-index: 340`（高于普通文档窗 300，低于固定模态遮罩 360），最多同时叠 3 条；
     超出部分合并为一条计数卡（"N More Notifications"）。
   - 形态：自有 `pt-ntf-toast` 容器，**不用 `ClassicyWindow`**（避免卸载时写 `closed:true`
     到窗口持久化）；外框 1px `border` 用 `var(--color-black)`，底色 `var(--color-system-01)`，
     文字 `var(--color-black)`，字体 `var(--ui-font)` / `var(--ui-font-size)`；
     严重级别用左侧 4px 状态条区分（`warning` → `var(--color-alert)`，`critical` → `var(--color-error)`，
     `success` → `var(--color-theme-06)`，`info` → `var(--color-theme-05)`），不新增颜色字面量。
   - 按钮：优先 `ClassicyButton`（`margin="sm" padding="sm"`）或自有 `pt-ntf-mini-btn`
     （高 20px、1px border、`font-size: var(--ui-font-size)`，`:active` 反色、
     `:focus-visible` 2px `var(--color-outline)`、无 `:hover`）。
   - 无障碍与生命周期：`role="status"` + `aria-live="polite"`（`critical` 用 `role="alert"`）；
     普通级别按 `toastDurationMs`（默认 7000ms）自动消失，`critical` 不自动消失；
     鼠标/键盘交互不抢焦点（`onPointerDown` 不主动 focus、容器不设 `autoFocus`）。
2. **菜单栏铃铛角标（`ClassicyMenuBarExtension`）**
   - 放在 `extension` 宿主 `ClassicyApp` 内；只传 `onClick`（点开通知中心），**不传 `menuItems`**。
   - `children` 内用 `PixelArtIcon`（12px，`currentColor`，AGENTS.md 允许 20px 菜单槽位用 12px）；
     未读数 > 0 时在铃铛右侧画数字角标（`var(--color-black)` 底、`var(--color-white)` 字、
     `var(--ui-font-size)`、最小宽 14px、左右各 2px 留白，不写小于 12px 的字号）。
3. **到点提醒弹窗（`ClassicyAlert` 串行队列）**
   - 放在常驻 `extension` 宿主内条件渲染 `<ClassicyAlert appId="<host>" playSound={false}>`：
     一次只弹一个，DND / 后台 / 宽限外历史不弹；提示音由 `useClassicyAlertSound()` 统一控制。
   - 按钮：`Snooze 10 Minutes`（normal）、`Open`（normal）、
     `Dismiss`（`role: 'cancel'`）；`defaultButtonId` 指向 `Dismiss`，防止误触回车打开窗口。
