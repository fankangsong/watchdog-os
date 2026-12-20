# WatchDog OS — Classicy 应用设计规范

面向本项目新增 / 重构 Classicy 应用时的 UI 设计约定。权威约束见根目录 `AGENTS.md`（架构、会话安全、配置、验证）；Classicy 组件的精确 props 以 `node_modules/@classicy/classicy/dist/**/*.d.ts` 为准，禁止凭记忆书写 `Classicy*` API。本文描述的是"怎么画"，不重复"怎么接后端"。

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
- 字号与字重统一走主题 token：
  - 正文、分组标题、标签、按钮、复选框：`var(--ui-font-size)`（12px）+ 常规字重 400；
  - 次级说明 / 注释：`var(--ui-font-size-small)`（10px）。
- 不自行放大或加粗标题；层级靠分组、间距与位置表达（对齐官方控制面板）。
- 压在边线上的标题 `line-height: var(--ui-font-size)`，其余 `normal`。
- 不写 `calc(var(--ui-font-size) + Npx)` 之类的派生字号。

## 5. 尺寸与 1px 线条

- 控件高 20px；工具栏 = 6px 面 + 20px 控件 + 1px 黑线；
  状态栏 = 1px 黑线 + 14px 面，右侧预留约 22px 给窗口缩放角。
- 1px 线必须是独立盒子的 border：
  工具栏 `border-bottom`、左/右面板 `border-right/left`、
  底部面板 `border-top`、状态栏 `border-top`、分组框 `border`。
- 不用 box-shadow 画结构线；bevel / 内凹高光可用多层 inset shadow + `color-mix`。

## 6. 交互态

- 无 hover 态；瞬时按下用 `:active`，锁存开关用 `aria-pressed="true"` 表达打开态。
- 焦点环统一：`:focus-visible { outline: 2px solid var(--color-outline); offset 1px }`。
- 图标按钮必须有 `aria-label` + `title`；表单控件用外部 `<label htmlFor>` 关联原生 input/button。
- `prefers-reduced-motion: reduce` 下关闭动画 / 过渡。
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

- `appMenu` 必须 `useMemo`；`contextMenu`、help 菜单项同理。
- 分隔线 `{ id: 'spacer' }`；菜单项 id `<前缀>-m-<命令>`。
- 文案英文 Title Case、动词开头；弹对话框的命令加 `…`；破坏性命令先确认；
  切换项全部显式声明 `checked`；不可用置 `disabled` 而非隐藏。
- 快捷键用 `⌘` / `⇧` / `⌥` / `⌃` 字形。
- About 用 `useClassicyAboutMenu`；Help 用 `useClassicyHelpMenu`（items 必须 memo）；
  退出用共享 `web/utils/quitMenuItem.ts` 助手；Sign Out 仅由 `Desktop.tsx` 注入。

## 9. 设置窗口（控制面板范式）

参考官方 Date and Time 控制面板（Classicy 内置 `DateAndTimeManager`）。

- 独立 `ClassicyWindow`：仅可关闭（不可缩放 / 折叠 / 调整大小）+ 固定尺寸 +
  传入 `appMenu`（保持菜单栏不丢）。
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

## 10. 内容与占位

- 面板 / 容器允许先交付空壳（标题条 + 空体），不提前设计业务内容。
- 仅为演示滚动等能力时放最小占位块（单个高占位区 + 一行说明），
  占位块边线同样走 1px border + 主题 token。

## 11. 状态栏

- `role="status"` + `aria-live="polite"`。
- 左侧状态点（ok / bad / warn / muted，颜色走语义 token）+ 消息；
  右侧统计信息 `font-variant-numeric: tabular-nums`。
- 高度 15px（1px 黑线 + 14px 面），消息可截断省略。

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

## 14. 验证基线

- `pnpm typecheck` + `pnpm build` 必跑；dev-only 应用 grep 生产产物确认无残留
  （应用 id、命名空间类名、专属资源均不应出现）。
- 按 1 / 1.25 / 1.5 / 2 倍验收；确认无 hover、有 `:active`、焦点环、reduced-motion 生效。
- 交互用无头浏览器（CDP）冒烟：打开应用、面板开关、滚动、设置保存、
  刷新后不自动打开（`resetRestoredDesktopApps()` 语义），且无控制台报错。
- 按改动范围运行 `test/` 下对应脚本；提交前 `node scripts/check-commit-env.mjs`。
- 注释与提交信息用中文。
