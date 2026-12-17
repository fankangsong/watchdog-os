# Classicy 设计与组件开发 Guide（全站唯一规范）

> **适用范围**：watchdog-os 全站的桌面、应用、窗口与所有 UI；面向 AI 编码代理与开发者。
> **内容来源**：Classicy 官方 Storybook（`https://demo.classicy.ing/storybook/`）——索引中 656 个条目、92 个 Docs 页面已全部抓取核对。本 guide 是「最新版 Classicy 设计纯净贯穿全站」的唯一事实来源，不继承任何历史约定。
> **版本**：`@classicy/classicy` 与 `@classicy/appearance-platinum` 必须**同版本**（由 `package.json` 锁定）。
> **怎么读**：§1–§9 是设计原则与约束（必读）；§10 是 AI 自主调研任何组件的方法；§11 是所有组件的用途与选型速查；§12 是新应用落地清单。写某个具体组件前，先按 §10 用官网 Docs + `.d.ts` 核实 props，不要只凭 §11 的摘要写代码。

---

## 1. 设计哲学

Classicy 用 React 重现经典桌面：**Mac OS 8（Platinum）、System 7、Windows 98**。开发者只写 React 组件作为「应用」，Classicy 提供桌面本身——窗口、菜单、Finder、对话框、气泡帮助、声音、虚拟文件系统与状态保存。

核心思想一句话：**框架持有行为，外观包（Appearance Package）负责绘制**。

- 每一种「长相」是一个叠加在同一框架上的外观包。框架定义行为与语义，外观包把它画出来，并可按该系统的规范重新排布控件。
- **同一个组件在三套外观包下都能运行**。例如 Windows 98 下每个窗口各有自己的菜单栏、屏幕顶部菜单栏被任务栏取代；Platinum / System 7 则在屏幕顶部显示焦点窗口的菜单。
- 每套外观严格遵循对应系统的官方界面规范：Platinum 对齐 Apple 的 *Mac OS 8 Human Interface Guidelines*（HIGOS8），Windows 98 对齐 Microsoft 的 *Windows Interface Guidelines*（WIG），System 7 对齐 HIG7。组件文档会标注其复刻的页码或图号。

> **由此得出全站第一原则**：视觉由外观包与主题决定，行为由框架决定。我们只使用组件与布局，不重写视觉。

---

## 2. 三层应用模型

```
Classicy (= ClassicyAppManagerProvider + ClassicyDesktop)
└── ClassicyApp     一个应用：桌面图标 + Applications 条目 + 窗口容器
    └── ClassicyWindow  一个窗口：标题栏 / 控制框 / 内容 / 滚动条
        └── 应用内容与 Classicy 控件
```

### 2.1 `Classicy` 根

整页根节点，一个标签内含状态 / 声音 / 分析 provider（`ClassicyAppManagerProvider`）与桌面（`ClassicyDesktop`），应用是它的 children。**`ClassicyDesktop` 必须尽早（非懒加载）挂载**：它初始化所有后续 dispatch 依赖的 store。

### 2.2 `ClassicyApp`

一个应用在桌面上的表示。挂载即向桌面注册，自动获得桌面图标与 Applications 文件夹条目。

| prop | 语义 |
| --- | --- |
| `id` | 唯一应用 id，约定以 `.app` 结尾（如 `TV.app`），作为 `apps[id]` 的键。 |
| `name` | 内部名与默认显示名，决定 `ClassicyApp${name}OpenFile/CloseFile` 动作名。外观包可显示别名，但**内部名永不变**。 |
| `icon` | 应用图标（URL 或 data URI），用于桌面图标与菜单。 |
| `defaultWindow` | 应用被聚焦但无窗口聚焦时聚焦的窗口 id（须已打开）。 |
| `restoreWindowFocus`（`true`） | 无窗口聚焦时提升最近窗口（否则 `defaultWindow`）。Finder 关闭此项，因为「桌面」本身就是它的活动界面。 |
| `showDesktopIcon` / `showInApplicationsFolder` | 默认均为 `true`，彼此独立。 |
| `desktopIconBalloonHelp` | 桌面图标的气泡帮助；省略时用 `registerApp` 注册的 manifest description。 |
| `extension` | 纯后台应用：无桌面图标 / Applications 条目 / Apple 菜单项，开机 parade 时可注册全局快捷键。 |
| `handlesFileTypes` / `handlesOwnFiles` | Finder 用本应用打开的文件类型；`handlesOwnFiles` 时自己渲染排队打开的文件窗口（id 用 `classicyDocumentWindowId` 生成）。 |
| `windowlessMenu` | 应用在前台但无打开窗口时的菜单栏，**须 `useMemo`**（新数组会重复发送）。 |
| `onReopen` | 应用在运行且无窗口时被再次打开时调用（对齐 Mac OS 8 的 reopen application Apple event）。 |
| `quitMenuItem`（`true`） | Quit 项进入 File 菜单末尾，经 `requestClassicyAppQuit`，先走 quit guard。 |
| `children` | 应用的窗口与其他 UI，**仅应用 open 时渲染**。 |

关键行为：点击窗口聚焦并置前，同应用其他窗口呈非活动（变暗）处理；一个应用只有一个 App Switcher 条目。应用级注册（如 `useClassicyHelpMenu`）只能在应用外壳做一次——它卸载时会删除该 app 的全部帮助项，每窗口重复注册会互相覆盖。

### 2.3 `ClassicyWindow`

应用内容的承载框架：标题栏、关闭 / 缩放 / 折叠框、滚动条与尺寸框。**每个应用窗口与对话框都用它**。

| prop | 语义 / 默认值 |
| --- | --- |
| `title` | 标题栏文字，兼作无障碍名称与 analytics pageview 标题；工具窗口不显示标题。默认 `""`。 |
| `id` | 应用内唯一，作为 store 中窗口记录的键，与 `appId` 组成 DOM id `${appId}_${id}`。 |
| `appId` | 所属 `ClassicyApp` 的 id，窗口必须渲染在该应用内。 |
| `icon` / `hideIcon` / `iconVolume` | 文档窗口标题旁的代理图标；卷标图标在无活动时按系统规范隐藏。 |
| `closable`（`true`） | 标题栏左侧关闭框；模态下同时决定 Esc / Command-period 是关闭还是蜂鸣。 |
| `zoomable`（`true`） | 缩放框（Windows 98 下为 Maximize / Restore），模态永不显示。 |
| `collapsable`（`true`） | 折叠框（window-shade）；Windows 98 下为 Minimize，保留任务栏按钮。 |
| `resizable`（`true`） | 右下角尺寸框；Windows 98 下可从任意边框缩放。 |
| `scrollable`（`true`） | 内容溢出时用框架自己的滚动条（外观包绘制）。**内容自身滚动的窗口（全窗口文本域、SplitView 窗格）必须传 `false`**，否则出现双滚动条。 |
| `fitsScrollBars` | 内容未溢出时仍绘制无滑块滚动条（System 7 文档窗口规范）。 |
| `modal`（`false`） | 输入阻塞模态：Trap Tab 焦点、Esc / Command-period 取消、不画缩放框、可移动。Windows 98 为应用级模态，无遮罩，只阻塞本应用其它窗口。 |
| `movable`（`true`） | `false` 得到不可移动的模态对话框（HIGOS8 p.60）。 |
| `growable` | 内容区撑满窗口高度。 |
| `defaultWindow` | 标记应用默认窗口。 |
| `initialSize`（`[350, 0]`） | 内容区尺寸 `[宽, 高]`，可为像素或 `"${n}%"`；`0` 表示按内容定尺寸。有持久化尺寸时以持久值为准。 |
| `initialPosition`（`[110, 110]`） | 位置，可为像素 / `left|center|right` × `top|center|bottom` / 系统预设（`alert` / `finderAlert` / `standardFile`）/ `{ bottom: n }`。符号位置随内容尺寸重新定位，直到用户手动移动。 |
| `minimumSize`（`[300, 0]`） | 最小内容尺寸，同时是缩放下限。 |
| `header` | 标题栏与内容间的斜切条（HIGOS8 p.50），用于工具栏或列表列头。 |
| `appMenu` | 窗口聚焦时发布到菜单栏的菜单，**须 `useMemo`**（内联字面量会绕过 store 写入保护）。省略不会清空菜单栏——上次存储的菜单保留。 |
| `contextMenu` | 窗口级右键菜单。 |

**右键菜单解析顺序（innermost-first）**：`ClassicyContextualMenuTarget` → 窗口 `contextMenu` → 应用 `contextMenu` → 桌面。都没有时右键不显示内容（原生菜单仍被抑制），且右键会先聚焦窗口。

**布局随外观变化，不要写死**：Platinum 关闭框在左、缩放 / 折叠框在右；Windows 98 的 Minimize / Maximize / Close 在右、菜单栏在窗口内、模态框标题栏总有标题（无 `title` 时用应用显示名）；System 7 内容适合时仍保留无滑块滚动条。

---

## 3. 桌面提供的能力（全站共享，勿自行重造）

| 能力 | 说明 |
| --- | --- |
| **Menus** | 屏幕菜单栏外观（Platinum / System 7）显示焦点窗口菜单，并带系统菜单、Help 菜单与应用切换器；窗口内菜单栏外观（Windows 98）画在窗口里，任务栏取代屏幕菜单栏。 |
| **Balloon Help** | 指针停留时的简短说明。Platinum / System 7 画成气泡，Windows 98 画成 ToolTip。用 `ClassicyBalloonHelp` 包裹元素，或对已有元素用 `useClassicyBalloonHelp`；用户可全局关闭。 |
| **Control Strip** | 常用小模块按钮条，内置 Sound / Screen Saver，应用用 `registerClassicyControlStripModule` 扩展。Platinum / System 7 为桌面边缘浮动条，Windows 98 为任务栏状态区图标。用户可显隐与重排模块。 |
| **Screen savers** | 空闲超时后启动；Platinum / System 7 共用 12 个 After Dark 风格屏保，Windows 98 用系统自带。用 `registerClassicyScreenSaver` 注册自定义。 |
| **Files** | `ClassicyFileSystem` 是浏览器本地文件树，支撑 Finder、Open / Save 对话框与 `ClassicyFileBrowser`；注册的 adapter 可镜像到后端。 |
| **Sound** | 界面音按事件名从音频 sprite 播放，系统音量与警告音量独立。 |

---

## 4. 组件目录（Storybook 全量实测）

Storybook 索引共 656 个条目、其中 **92 个 Docs 页面**。目录按侧边栏分组，逐组件的用途与关键 props 见 [§12 全组件参考手册](#12-全组件参考手册)。

| 分类 | 组件（Docs 页） |
| --- | --- |
| **Controls**（控件） | BalloonHelp、BevelButton、Button、ButtonBar、ButtonToolbar、Checkbox、ColorPicker、ComboBox、ContextualMenu、ContextualMenuTarget、ControlGroup、ControlLabel、DatePicker、Disclosure、FileInput、HelpButton、Icon、ImageWell、Input、Kbd、KeyboardEquivalentField、Link、ListBox、LittleArrows、Meter、Output、Pager、PixelArt(System)、Placard、PopUpMenu、PopUpSlider、ProgressBar、QuickTime、RadioInput、RichTextEditor、SchemaForm、ScrollArea、Separator、Slider、Spinner、SplitView、Table、Tabs、TextEditor、TimePicker、ToggleButton、Tree、Triangle |
| **Dialogs**（对话框） | Alert、Assistant、FileOpenDialog、FileSaveDialog、InputDialog |
| **Desktop**（桌面） | App、Application Switcher、AboutWindow、Control Panels、ControlStrip、Desktop、DesktopIcon、Extension modal、FileBrowser、FindFile、Finder/Easy Open、Menu、MenuBar、MenuBar/Extension、Notification Manager、UI Scale、Window、WindowFrame |
| **System**（系统） | AppearanceManager、CrashScreen、Cursor、PixelArt、StartupScreen |
| **Extensions**（扩展） | AppleGuide、ScreenSaver |
| **Appearance**（外观场景） | System 7（含 Controls/Desktop/Dialogs/Icons/Menus/Scroll Bars/Windows）、Windows 98（含 Help/Shell/ToolTips/Screen Savers） |

每个组件都有 Docs 页：开头说明「它是什么、何时使用」，随后列出每个 Story 及其演示点与可编辑的 props 表。**使用某组件前先按 [§11](#11-ai-如何调研与正确使用组件库) 查其 Docs，不凭印象写 props。**

---

## 5. 控件使用规范（以 Button 为范式）

- **用语义正确的组件**：需要 `<button>` 的地方用 `ClassicyButton`，它渲染原生 `<button>`，自带无障碍与键盘行为。
- **短标签也有最小宽度**：`OK` / `Cancel` 这类短标签按 HIG 保证最小宽度（58px）对齐；对话框里用 `ClassicyFormButtonRow` 获得 HIG 规定的间距。
- **默认动作**：`isDefault` 画出粗的「默认按钮环」（HIGOS8 p.23），标记对话框最可能的动作。**环只是视觉，Return / Enter 的绑定由对话框或表单负责**。
- **禁用态**：`disabled` 后不触发 click、不播声音、不发 analytics 事件。
- **持续按下态**：`depressed` 保持按下外观并设 `aria-pressed`，用于表示「进行中的模式」。
- **尺寸 / 形状**：`buttonSize="small"` 用于密集面板与工具栏；`buttonShape="square"` 给单字形 / 图标用，与 `ClassicyBevelButton` 的 square 对齐同一网格。
- **键盘激活**：聚焦后 Return / Enter（或 Space）触发，带约 8 tick 的激活高亮并播放点击声，与鼠标按下一致。

Button 常用 props：`children`、`onClickFunc`、`isDefault`、`buttonType`、`buttonShape`、`disabled`、`depressed`、`padding`、`margin`。

---

## 6. 主题与外观

- **主题属于某个外观包**，设置字体排版、系统调色板、强调色以及桌面图案 / 图片，存为 JSON。
- **外观包对照**：Platinum 21 个主题（`Default`、`Bondi`、`Sunny`…）；System 7 两个；Windows 98 有 34 个配色方案。
- Toolbar 的 **Package 菜单**把所有 story 在三套外观间切换；**Theme 菜单（画笔图标）**列出各包主题并标注所属包。选择不属于当前包的主题会被忽略，story 继续用该包默认外观。
- **Appearance 控制面板**切换外观包与主题，并编辑颜色、字体、桌面。首次编辑内置主题会 fork 成 `Custom` 主题，内置主题永不改变；主题可导入 / 导出 `.json`。
- 真实桌面把状态存入 localStorage（键 `classicyDesktopState`）；Storybook story 不保存，每次从默认状态开始。

> **全站含义**：颜色、字体、强调色、桌面一律来自当前主题，**组件里不写死颜色或字号**，否则跨主题时视觉会断裂。

---

## 7. 状态、持久化、Manifest 与安全

- **单一 store**：应用与桌面状态在一个 Zustand store。用 `useAppManager(selector)`（始终带 selector）读，用 `useAppManagerDispatch()` 派发 action。
- **状态形状**：应用在 `state.System.Manager.Applications.apps[id]`；窗口是按 id 索引的 record，用 `getAppWindow` / `listAppWindows` / `setAppWindow` / `updateAppWindow` 等读写；应用自有数据放在 `data` 包里。
- **action 按前缀路由**：`ClassicyWindow*` → 窗口，`ClassicyDesktop*` → 桌面，`ClassicyApp*` → 应用生命周期。应用通过 manifest 声明自己的前缀。
- **Manifest**：`registerApp({ … })` 声明描述、reducer、actions（zod schema）与 data 形状。描述兼作桌面图标的气泡帮助；标记 `scriptable` 的 action 可供 HyperCard stack 脚本调用。
- **持久化**：状态在变更后约 0.5 秒写入 localStorage，旧版本状态加载时自动迁移。
- **日志**：内部诊断经 `classicyLog`；宿主用 `registerClassicyLogSink` 接收日志 / 错误 / 崩溃报告（生产同样生效）。
- **分析**：把 `gaMeasurementIds` 或 `gtmContainerId` 传给 `ClassicyAppManagerProvider`，窗口打开或获焦时发 pageview，`useClassicyAnalytics()` 发自定义事件；两者都不设则不发送任何数据。
- **不可信 action**：来自 HyperCard 脚本等不可信来源的 action 必须先过 store 内的固定 guard 与「默认拒绝」allowlist——脚本可打开应用，但永远触及不到桌面或窗口内部。

---

## 8. 安装、入口与构建

```bash
npm install @classicy/classicy @classicy/appearance-platinum
```

- 两者**同版本**；只用作用域包 `@classicy/classicy`（旧的无作用域包 `classicy` 已停止演进）。唯一 peer dependency 是 React 18 / 19。
- **样式与字体自动注入**：首次 import `@classicy/classicy` 会把它自己的样式表注入 `<head>`，无需 import CSS 或配置 loader；import 外观包同样自动注册外观。随包字体（ChicagoFLF、Charcoal、Geneva、Monaco 等）由 platinum 外观包在运行时注册，无需手动引入。
- **Vite 必须把两个包排除在依赖预打包之外**（`optimizeDeps.exclude`），否则 dev 预打包会破坏外观包入口与字体资源。
- 入口先 import 外观包，再挂载根组件。缺外观包 import 时桌面不绘制，框架会显示要求提供外观包的提示——框架本身不注册任何外观。

```tsx
import "@classicy/appearance-platinum";
import { ClassicyApp, ClassicyButton, Classicy, ClassicyWindow } from "@classicy/classicy";
import appIcon from "./my-app.png";

export const MyApp = () => (
  <ClassicyApp id="MyApp.app" name="MyApp" icon={appIcon} defaultWindow="myapp_main">
    <ClassicyWindow
      id="myapp_main"
      appId="MyApp.app"
      title="My App"
      icon={appIcon}
      initialSize={[400, 300]}
      initialPosition={["center", "center"]}
    >
      <ClassicyButton onClickFunc={() => alert("Hi")}>Click me</ClassicyButton>
    </ClassicyWindow>
  </ClassicyApp>
);

export const Root = () => (
  <Classicy>
    <MyApp />
  </Classicy>
);
```

---

## 9. 全站「纯净贯穿」原则（红线）

目标是让最新版 Classicy 视觉无补丁地覆盖全站：

1. **原生视觉优先**：按钮面色 / 按下态 / 禁用态、字体栈、表格、桌面图标、菜单、PopUpMenu、Alert、窗口内容区等，一律用 Classicy + 外观包原生表现，**不覆盖组件库内部视觉**。
2. **不写 `classicy*` 内部选择器**：项目样式不针对 `.classicy*` / `#classicy` 写规则，不引入为旧版写的覆盖补丁、窗口内容高度链、表格高度、标签页布局等脚手架。
3. **内容高度在组件层解决**：内容撑满、工具栏不随内容滚动等，用外观包原生支持的插槽或项目自有命名空间的自绘容器实现；自绘样式与 Classicy 内部类名保持隔离。自身会滚动的内容传 `scrollable={false}`。
4. **主题驱动颜色字体**：不写死颜色 / 字号；气泡帮助、声音、菜单等都用框架提供的组件与 hook，字体随外观包注册。
5. **单一注册点**：应用级帮助菜单、Control Strip 模块、屏保、文件处理器等注册在应用外壳做一次，不在多窗口里重复。
6. **升级同版本**：升级时两包一起升，逐份阅读对应 release notes，升级后回归组件 props / 导出变更。

---

## 10. AI 如何调研与正确使用组件库

这一节是给 AI（和开发者）的**操作手册**：遇到任何 Classicy 组件需求时，按此流程自行查证，禁止凭记忆或旧版本约定写 props。

### 10.1 官方信息源（按可信度排序）

| 来源 | 地址 / 位置 | 用途 |
| --- | --- | --- |
| Storybook 索引 | `https://demo.classicy.ing/storybook/index.json` | 全部条目的 `id` / `title` / `type`（docs 或 story）/ `importPath`；是「有没有这个组件」的权威清单。 |
| 组件 Docs 页 | `https://demo.classicy.ing/storybook/?path=/docs/<id>` | 人读的用途说明、每个 Story 的演示点。 |
| Docs 正文 iframe | `https://demo.classicy.ing/storybook/iframe.html?id=<id>&viewMode=docs` | 渲染后的正文：**用途段落 + 完整 props 表（名称/类型/默认值/说明）+ Stories**。抓取正文应请求此地址并读 `body.innerText`，不要用外层 `?path=` 页（那是 SPA 空壳）。 |
| 类型定义 | `node_modules/@classicy/classicy/dist/**/*.d.ts` | props 的精确 TypeScript 类型、联合字面量、回调签名；写 TSX 时的最终依据。 |
| 随包文档 | `node_modules/@classicy/classicy/docs/BUILDING-APPS.md`、`README`、Agent Reference | 应用搭建步骤、公开 API 全表。 |
| 组件源码 | `node_modules/@classicy/classicy/dist`（构建产物） | 仅在 Docs/类型说明不清时读，用于确认行为边界。 |

> 注意：本项目里 `docs/design-spec.md`、`docs/mobile-adaptation.md` 等是历史/外部参考，**不是**最新 Classicy 组件的事实来源；组件问题一律以官网 Storybook 与包内类型为准。

### 10.2 三步调研法（每个组件都照做）

1. **定位组件**：在 `index.json` 里按 `title` 或组件名搜，确认存在、拿到 `id`（如 `controls-popupmenu--docs`）和 `importPath`。没有对应组件就不要臆造，用最接近的原生语义组件替代（如固定选项用 `ClassicyPopUpMenu`，可输入用 `ClassicyComboBox`）。
2. **读用途与 props**：请求 `iframe.html?id=<id>&viewMode=docs`，读 `body.innerText`。First paragraph 是「是什么 / 何时用」；`Name/Description/Default/Control` 表是全部 props；`STORIES` 段给出典型场景（含边界行为，如 Mixed、Disabled、Mirrored）。把关键 props 与默认值记下来。
3. **核对类型**：在 `node_modules/@classicy/classicy/dist/**/*.d.ts` 找到该组件的导出类型，确认 props 的确切类型、联合值（如 `buttonShape: 'rectangle'|'square'`、`alertType: 'note'|'caution'|'stop'`）与回调签名。Docs 的 Control 类型（如 `unknown`）不够精确时必须以 `.d.ts` 为准。

### 10.3 可复用的抓取脚本（浏览器控制台 / CDP）

在已打开 Storybook 的浏览器页里执行，可一次拉取任意组件 Docs 正文：

```js
async function fetchClassicyDocs(ids) {
  const out = {};
  for (const id of ids) {
    const f = document.createElement('iframe');
    f.style.cssText = 'position:absolute;left:-9999px;width:1200px;height:2000px';
    f.src = '/storybook/iframe.html?id=' + id + '&viewMode=docs';
    document.body.appendChild(f);
    await new Promise(r => { f.onload = r; setTimeout(r, 6000); });
    await new Promise(r => setTimeout(r, 700)); // 等 Docs 由 JS 渲染完成
    out[id] = f.contentDocument.body.innerText; // 用途 + props 表 + stories
    f.remove();
  }
  return out;
}
// 用法：await fetchClassicyDocs(['controls-table--docs','dialogs-alert--docs'])
```

拿全量清单：`await (await fetch('/storybook/index.json')).json()`，过滤 `type === 'docs'` 即得全部组件 id。

### 10.4 选择组件的语义映射（先想 HTML 语义，再选 Classicy 组件）

Classicy 组件大多对应一个原生标签，按语义选不会错：

| 需求 | 用 | 不要 |
| --- | --- | --- |
| 普通按钮 / 对话框按钮 | `ClassicyButton` | 自绘 `<button>` |
| 工具栏 / 图标按钮 / 切换 / 单选 / 弹出菜单按钮 | `ClassicyBevelButton` | 用 `ClassicyButton` 硬凑 |
| 开关 boolean | `ClassicyCheckbox`（含 mixed） | 自绘开关 |
| 多选一（少量、选项需大空间） | `ClassicyButtonBar` / `ClassicyRadioInput` | 用一串 checkbox |
| 固定选项下拉 | `ClassicyPopUpMenu` | 原生 `<select>` |
| 可输入可下拉 | `ClassicyComboBox`（`freeText=false` 限选） | 自造补全 |
| 单行文本 / 数字 / 搜索 | `ClassicyInput` / `ClassicySpinner` | 原生 input |
| 多行文本 | `ClassicyTextEditor`；富文本 Markdown 用 `ClassicyRichTextEditor` | 原生 textarea |
| 日期 / 时间 | `ClassicyDatePicker` / `ClassicyTimePicker` | 原生 date/time input |
| 颜色 | `ClassicyColorPicker`（0xRRGGBB 整数） | 原生 color input |
| 滑块 / 步进 / 量程 | `ClassicySlider` / `ClassicyLittleArrows` / `ClassicyMeter` | 混用三者 |
| 进度（确定/不确定/后台） | `ClassicyProgressBar` | 用 Meter 表示进度 |
| 列表选择 | `ClassicyListBox`；可排序/多选/树形用 `ClassicyTable` / `ClassicyTree` | 自绘列表 |
| 分栏 / 滚动 / 折叠 / 标签 | `ClassicySplitView` / `ClassicyScrollArea` / `ClassicyDisclosure` / `ClassicyTabs` | CSS 硬排版 |
| 警告 / 确认 | `ClassicyAlert`（`alertType` 定严重度与默认按钮） | 自绘弹窗 |
| 选文件（本机） | `ClassicyFileInput` | 与 `ClassicyFileOpenDialog` 混用 |
| 选/存文件（Classicy 文件系统） | `ClassicyFileOpenDialog` / `ClassicyFileSaveDialog` | 用 `ClassicyFileInput` |
| 表单布局 / 由 zod 生成 | `ClassicyForm` / `ClassicySchemaForm` | 手写 `<form>` 排版 |
| 快捷帮助 / 快捷键展示 | `ClassicyHelpButton` / `ClassicyKbd` / `ClassicyBalloonHelp` | HTML title / 原生 kbd |

### 10.5 使用纪律

1. **props 以 Docs + `.d.ts` 为准**，逐项确认必填（Docs 表里带 `*`）、默认值与受控/非受控语义。
2. **受控 vs 非受控**：多数控件既支持 `value`/`checked`/`selected` 受控，也支持直接点击本地更新；写之前看清 Docs 里「seeds its own state and re-syncs when prop changes」这类描述。
3. **回调签名照抄**：如 `onChangeFunc`、`onSelectionChange`、`onClickFunc` 的参数类型以 `.d.ts` 为准，不要猜。
4. **默认按钮与键盘**：对话框/表单里把确认按钮设 `isDefault` + `buttonType="submit"`，Enter 才会触发；`ClassicyAlert` 涉及数据丢失时把 `defaultButtonId` 设为安全项（见 §5、§11 Dialogs）。
5. **无障碍**：用组件自带 label/aria（label、labelPosition、labelFor），不手写 `aria-*` 去覆盖。
6. **跨外观验证**：至少在 Platinum 与 Windows 98 两个 Package 下看一遍（Taskbar、菜单栏位置、气泡 vs ToolTip、模态行为差异最大），确认无补丁、无双滚动条。
7. **不写内部选择器**：样式只作用于自有命名空间；`className`/`style` 用组件公开的两个 props，不针对 `.classicy*` 写规则（§9）。
8. **查不到就下结论前先穷尽**：`index.json` → Docs → `.d.ts` → BUILDING-APPS → 源码，五步都查过仍无果，再选最接近的语义组件并在代码注释说明取舍，不臆造 API。

---

## 11. 全组件参考手册

> 按 Storybook 侧边栏分类逐项列出。每项 = **用途（官网 Docs 摘要）+ 关键 props / 变体 + 取舍**。完整 props 表与默认值请以该组件 Docs 与 `.d.ts` 为准（§10）。
> 命名：代码里一律用 `Classicy` 前缀（如 Docs 页 `Controls/Table` → 组件 `ClassicyTable`）。
> **链接**：每个组件名都链接到其官网 Docs 章节（`?path=/docs/<id>`，点击直达该组件的用途 / props / Stories）。

### 11.1 Controls — 按钮与选择

| 组件 | 用途 / 何时用 | 关键 props 与取舍 |
| --- | --- | --- |
| **[ClassicyButton](https://demo.classicy.ing/storybook/?path=/docs/controls-button--docs)** | 普通推按按钮，触发一个动作；渲染原生 `<button>`。 | `onClickFunc`、`isDefault`（默认按钮环）、`buttonType`、`buttonShape`（`rectangle`/`square`）、`buttonSize`（`small`）、`disabled`、`depressed`（aria-pressed）。短标签有 HIG 最小宽度 58px；按钮行用 `ClassicyFormButtonRow`。 |
| **[ClassicyBevelButton](https://demo.classicy.ing/storybook/?path=/docs/controls-bevelbutton--docs)** | 方形斜切按钮，用于工具面板、工具栏、图标按钮；可当 push/toggle/radio/popup。 | `mode`（`push`/`toggle`/`radio`/`popup`）、`bevelWidth`、`iconSmall`、`iconAlt`、`controlled`、`mixed`、`popupDirection`/`popupAlign`。普通对话框按钮用 `ClassicyButton`。 |
| **[ClassicyButtonBar](https://demo.classicy.ing/storybook/?path=/docs/controls-buttonbar--docs)** | 一组按钮中恰好一个按下：单选组，选项少但要更大空间（如协议、视图）。 | `options`、`value`、`onChangeFunc`、`label`、`disabled`、`bevelWidth`。自身不保存选择。 |
| **[ClassicyButtonToolbar](https://demo.classicy.ing/storybook/?path=/docs/controls-buttontoolbar--docs)** | 紧密排列的工具栏按钮，组间自动分隔线。 | 子组件放 `ClassicyButtonToolbarGroup`（通常内装 BevelButton）；`size`（`large`/`medium`/`small`）。分隔线自动画。 |
| **[ClassicyToggleButton](https://demo.classicy.ing/storybook/?path=/docs/controls-togglebutton--docs)** | 按一次按下、再按弹起的模式开关。 | 按下态用外观包的 pressed 样式；适合布尔模式。 |
| **[ClassicyCheckbox](https://demo.classicy.ing/storybook/?path=/docs/controls-checkbox--docs)** | 开关型布尔设置，含第三态 mixed（部分选中）；渲染 `<input type=checkbox>`。 | `id*`、`checked`、`mixed`、`onChangeFunc`（Docs 为 `onClickFunc` 接新值）、`label`、`labelPosition`、`mark`（`check`/`x`）、`isDefault`、`accessKey`、`disabled`。mixed 需自己在回调里清。 |
| **[ClassicyRadioInput](https://demo.classicy.ing/storybook/?path=/docs/controls-radioinput--docs)** | 一组单选按钮，恰好一个选中，整组一个组件。 | 从 inputs 生成整组；选项与当前值。 |
| **[ClassicyPopUpMenu](https://demo.classicy.ing/storybook/?path=/docs/controls-popupmenu--docs)** | 显示当前选择、点开选其一，替代 `<select>`；菜单浮在窗口之上不被裁剪。 | `id*`、`options`（可含 `{groupLabel, options}` 分组）、`selected`、`placeholder`、`size`（含 `mini`）、`onChangeFunc`（合成 ChangeEvent，兼容原生 handler）、`reportRepick`、`analyticsPrivate`。 |
| **[ClassicyComboBox](https://demo.classicy.ing/storybook/?path=/docs/controls-combobox--docs)** | 文本框 + 随输入收窄的建议菜单；可选已知值也可自输。 | `id*`、`options`、`prefillValue`、`filter`（`startsWith`/`contains`/`false`）、`freeText=false` 限选、`onChangeFunc`、`onSelectFunc`、`analyticsPrivate`。固定列表用 PopUpMenu。 |
| **[ClassicyPopUpSlider](https://demo.classicy.ing/storybook/?path=/docs/controls-popupslider--docs)** | 按钮弹出的小竖滑块，用于快速调整（如 Control Strip 音量）。 | 放在 `ClassicyBevelButton` 的 `popupContent` 里。 |

### 11.2 Controls — 文本、数值与日期

| 组件 | 用途 / 何时用 | 关键 props 与取舍 |
| --- | --- | --- |
| **[ClassicyInput](https://demo.classicy.ing/storybook/?path=/docs/controls-input--docs)** | 单行文本输入。 | `label`、`analyticsPrivate` 等。注意 4.x 已移除 `isDefault`。 |
| **[ClassicySpinner](https://demo.classicy.ing/storybook/?path=/docs/controls-spinner--docs)** | 数字输入 + 上下步进，替代 `<input type=number>`。 | `minValue`/`maxValue` 约束；键入或步进都夹在范围内。 |
| **[ClassicyLittleArrows](https://demo.classicy.ing/storybook/?path=/docs/controls-littlearrows--docs)** | 一对上下箭头，步进旁边的值；长按重复。 | Spinner、日期/时间选择器基于它；单独用于自有步进值。 |
| **[ClassicySlider](https://demo.classicy.ing/storybook/?path=/docs/controls-slider--docs)** | 轨道 + 滑块选择区间值，替代 `<input type=range>`。 | 横向/纵向、刻度、thumb 指向一侧或普通；拖拽期间用 `useClassicyCursor` 保持 resize 光标。 |
| **[ClassicyMeter](https://demo.classicy.ing/storybook/?path=/docs/controls-meter--docs)** | 已知范围的量程仪表（磁盘、电量、信号），替代 `<meter>`。 | `low`/`high`/`optimum` 着色。任务进度用 ProgressBar。 |
| **[ClassicyDatePicker](https://demo.classicy.ing/storybook/?path=/docs/controls-datepicker--docs)** | 月/日/年日期字段，共用一对步进箭头，替代 `<input type=date>`。 | `id*`（派生 `_month`/`_day`/`_year`/`_label`）；点击选段 + 箭头/上下键；日期自动合法。 |
| **[ClassicyTimePicker](https://demo.classicy.ing/storybook/?path=/docs/controls-timepicker--docs)** | 时/分/秒时间字段，默认 12 小时 + am/pm，替代 `<input type=time>`。 | `hourCycle` 切 24 小时制；点击选段 + 步进。 |
| **[ClassicyColorPicker](https://demo.classicy.ing/storybook/?path=/docs/controls-colorpicker--docs)** | 色板，点开颜色选择对话框，替代 `<input type=color>`。 | `id*`、`value`/`defaultValue`（0xRRGGBB 整数）、`crayons`、`onChangeFunc`（点 OK 才回传，Cancel 不变）、`labelPosition`。对话框 id 为 `${id}-dialog`。 |
| **[ClassicyTextEditor](https://demo.classicy.ing/storybook/?path=/docs/controls-texteditor--docs)** | 多行纯文本域，替代 `<textarea>`；默认填满父容器。 | 表单里打开 `border`，通常配 `autoHeight`。 |
| **[ClassicyRichTextEditor](https://demo.classicy.ing/storybook/?path=/docs/controls-richtexteditor--docs)** | 富文本编辑器，存为 Markdown，带常用样式工具栏；SimpleText 用它。 | 需要富文本时才用，否则用 TextEditor。 |
| **[ClassicyKeyboardEquivalentField](https://demo.classicy.ing/storybook/?path=/docs/controls-keyboardequivalentfield--docs)** | 偏好窗口里让用户自定义命令快捷键。 | 按钮打开录制对话框；拒绝无命令键或与 `inUse` 冲突的组合。 |
| **[ClassicyKbd](https://demo.classicy.ing/storybook/?path=/docs/controls-kbd--docs)** | 快捷键/按键展示，替代 `<kbd>`。 | `shortcut` 接受任意常见写法（`Cmd+Shift+S`/`⌘N`），自动规范顺序；跨平台字面随外观变化。 |

### 11.3 Controls — 列表、分组与容器

| 组件 | 用途 / 何时用 | 关键 props 与取舍 |
| --- | --- | --- |
| **[ClassicyTable](https://demo.classicy.ing/storybook/?path=/docs/controls-table--docs)** | 行列数据，画成列表视图，替代 `<table>`；列可排序/调整宽度，行可单选/多选/嵌套。 | `columns*`、`rows*`、`getRowId*`、`selectionMode`（`none`/`single`/`multi`）、`selected`/`onSelectionChange`、`onActivateRow`/`onActivateSelection`、`defaultSort`/`onSortChange`、`getSubRows`/`rowCanExpand`、`stickyHeader`、`scrollable`、`headerPlacement`（`inList`/`aboveList`）、`windowed`。内容自身滚动时 `scrollable=false`。 |
| **[ClassicyListBox](https://demo.classicy.ing/storybook/?path=/docs/controls-listbox--docs)** | 可滚动的单选/多行列表，替代 `<select size>`。 | 多选时 ⌘/Ctrl 切换、Shift 连选。 |
| **[ClassicyTree](https://demo.classicy.ing/storybook/?path=/docs/controls-tree--docs)** | 大纲：行可展开显示子行，用于文件夹/目录树。 | 行可带图标和小按钮，可选中；惰性子节点配 `rowCanExpand`。 |
| **[ClassicyTabs](https://demo.classicy.ing/storybook/?path=/docs/controls-tabs--docs)** | 面板顶部的标签页，把设置面板/对话框分页。 | 方向键切换，放不下时出现滚动箭头。 |
| **[ClassicyDisclosure](https://demo.classicy.ing/storybook/?path=/docs/controls-disclosure--docs)** | 带标题可展开/收起的区块，替代 `<details>/<summary>`；默认关闭。 | 点标题或 Enter/Space 展开；图标用 ClassicyTriangle。 |
| **[ClassicyTriangle](https://demo.classicy.ing/storybook/?path=/docs/controls-triangle--docs)** | 纯展开三角标记。 | 带标题区块用 Disclosure，大纲用 Tree，二者内部都会画它。 |
| **[ClassicySplitView](https://demo.classicy.ing/storybook/?path=/docs/controls-splitview--docs)** | 两/三个窗格可拖动分隔条，用于侧栏+内容、列表+预览。 | 可嵌套混合方向；拖拽期间用 `useClassicyCursor` 锁 resize 光标。自身滚动的内容记得窗口 `scrollable=false`。 |
| **[ClassicyScrollArea](https://demo.classicy.ing/storybook/?path=/docs/controls-scrollarea--docs)** | 带 Classicy 原生滚动条的可滚动区域。 | 内容按浏览器方式滚动（滚轮/键盘/触摸），只由外观包绘制滚动条。 |
| **[ClassicyControlGroup](https://demo.classicy.ing/storybook/?path=/docs/controls-controlgroup--docs)** | 归组相关控件的框，替代 `<fieldset>/<legend>`。 | `label`/`title`、`variant`（`primary`/`secondary`）、`checkboxTitle`/`popUpMenuTitle`、`layout="form"` 两列对齐、`columns`。 |
| **[ClassicyControlLabel](https://demo.classicy.ing/storybook/?path=/docs/controls-controllabel--docs)** | 控件名称文本，替代 `<label>`。 | Classicy 自有控件已内置 label，仅在给自绘控件标注时用：`labelFor`、`label`、`labelSize`、`accessKey`、`icon`、`direction`。 |
| **[ClassicyForm](https://demo.classicy.ing/storybook/?path=/docs/controls-form--docs)** | 表单，按对话框间距排版并处理提交，替代 `<form>`。 | 提交不离页，`onSubmitFunc` 收事件；确认按钮设 `isDefault` + `buttonType="submit"` 让 Enter 触发。 |
| **[ClassicySchemaForm](https://demo.classicy.ing/storybook/?path=/docs/controls-schemaform--docs)** | 由 zod schema 自动生成表单：number→spinner、boolean→checkbox、enum→pop-up、string→text。 | 字段 `.describe()` 作标签；嵌套对象成标题分组。无自身根节点，放在 `ClassicyControlGroup layout="form"` 里。 |
| **[ClassicySeparator](https://demo.classicy.ing/storybook/?path=/docs/controls-separator--docs)** | 区域间的细线，替代 `<hr>`。 | `orientation="vertical"` 竖排。 |
| **[ClassicyPlacard](https://demo.classicy.ing/storybook/?path=/docs/controls-placard--docs)** | 文档窗口左下角、水平滚动条旁的小信息面板（条目数、倍率）。 | 作为 `ClassicyWindow` 的 `placard` 传入；可为文本/按钮/弹出菜单。 |
| **[ClassicyFormButtonRow](https://demo.classicy.ing/storybook/?path=/docs/controls-button--docs)** | 对话框按钮行，保证 HIG 间距与最小宽度。 | 放 OK/Cancel 这类按钮对。 |

### 11.4 Controls — 反馈、媒体与其他

| 组件 | 用途 / 何时用 | 关键 props 与取舍 |
| --- | --- | --- |
| **[ClassicyBalloonHelp](https://demo.classicy.ing/storybook/?path=/docs/controls-balloonhelp--docs)** | 指针停留时的简短说明，替代 `title` 属性。Platinum/System 7 气泡，Windows 98 ToolTip。 | `content*`、`title`、`delay`、`position`；或 `useClassicyBalloonHelp` 用于自有元素。用户可全局关闭。 |
| **[ClassicyAlert](https://demo.classicy.ing/storybook/?path=/docs/dialogs-alert--docs)** | 警告/确认对话框，`alertType` 决定图标与默认按钮。 | `alertType`（`note`/`caution`/`stop`）、`label*`、`message`、`buttons`、`defaultButtonId`（数据丢失时设安全项 Cancel；`null` 表示无默认按钮）、`movable`、`dialogBox`、`position`、`playSound`、`onClose`（自己停止渲染）。 |
| **[ClassicyProgressBar](https://demo.classicy.ing/storybook/?path=/docs/controls-progressbar--docs)** | 任务进度，替代 `<progress>`。 | 确定（value/max）、不确定（动画）、`chasingArrows`（后台 spinning 箭头）三种。 |
| **[ClassicyOutput](https://demo.classicy.ing/storybook/?path=/docs/controls-output--docs)** | 只读结果（合计、换算值），替代 `<output>`。 | `variant="inset"` 画成白色凹显示。 |
| **[ClassicyPager](https://demo.classicy.ing/storybook/?path=/docs/controls-pager--docs)** | 前进/后退箭头 + 页码，短页数翻页。 | 自身不存页码，`onPageChange` 上报，两端箭头置灰。 |
| **[ClassicyQuickTime](https://demo.classicy.ing/storybook/?path=/docs/controls-quicktime--docs)** | 影片/音频播放器，替代 `<video>/<audio>`；内置 Movie Player 用之。 | 控制条含播放/暂停、拖动、跳过、字幕、音量、全屏。 |
| **[ClassicyIcon](https://demo.classicy.ing/storybook/?path=/docs/controls-icon--docs)** | 图标展示。 | 资源来自外观包的图标注册表；小图标用 PixelArt。 |
| **[ClassicyImageWell](https://demo.classicy.ing/storybook/?path=/docs/controls-imagewell--docs)** | 可放图片/拖放目标的凹框，替代 `<input type=image>` 场景。 | 拖放图片显示。 |
| **[ClassicyLink](https://demo.classicy.ing/storybook/?path=/docs/controls-link--docs)** | 超链接，替代 `<a>`。 | 默认在桌面内 Web Viewer 打开；`disposition` 送浏览器；用 `event` 代替 `href` 则派发 action。 |
| **[ClassicyContextualMenu](https://demo.classicy.ing/storybook/?path=/docs/controls-contextualmenu--docs)** | 已在屏幕某点打开的右键/扩展菜单底层界面。 | `name*`、`position*`、`menuItems*`、`onClose`、`keyboard`、`anchor`、`focusFirstItem`。多数 app 不直接用。 |
| **[ClassicyContextualMenuTarget](https://demo.classicy.ing/storybook/?path=/docs/controls-contextualmenutarget--docs)** | 包裹元素赋予右键菜单，Shift+F10/Application 键也可打开。 | `menuItems*`；解析顺序：target → window → app → desktop，最内层优先。 |
| **[ClassicyMenu](https://demo.classicy.ing/storybook/?path=/docs/desktop-menu--docs)** | 命令列表，画 `ClassicyMenuItem`（勾选、快捷键、图标、分隔线、子菜单）。 | 多数 app 把数据给 `appMenu`/`contextMenu`，不直接渲染。 |
| **[ClassicyNotificationManager](https://demo.classicy.ing/storybook/?path=/docs/desktop-notification-manager--docs)** | 后台应用请求用户注意：菜单名旁 ◆、图标闪烁、声音、警告。 | `classicyNotify` 指定信号；`onResponse` 在 OK 后调用。标记/闪烁需屏幕菜单栏（Win98 仅声音+警告）。 |
| **[ClassicyPixelArt](https://demo.classicy.ing/storybook/?path=/docs/system-pixelart--docs)** | 由调色板 token 网格画的像素图，随主题变色。 | 需精确像素又随主题变的小图（如 Control Strip 字形）。 |

---

### 11.5 Dialogs — 对话框与向导

| 组件 | 用途 / 何时用 | 关键 props 与取舍 |
| --- | --- | --- |
| **[ClassicyAlert](https://demo.classicy.ing/storybook/?path=/docs/dialogs-alert--docs)** | 见 §11.4。 | — |
| **[ClassicyAssistant](https://demo.classicy.ing/storybook/?path=/docs/dialogs-assistant--docs)** | 分页向导，一页一任务（安装/设置），Windows 98 用 Back/Next 代替 pager。 | `pages*`、`buttons`（每页默认底部按钮，最多 3）、`initialPage`、`page`/`onPageChange`（受控与否）、`canAdvance`。 |
| **[ClassicyFileOpenDialog](https://demo.classicy.ing/storybook/?path=/docs/dialogs-fileopendialog--docs)** | 从 Classicy 文件系统选一个或多个文件的模态窗口。 | 处理文档打开；本机文件用 `ClassicyFileInput`。 |
| **[ClassicyFileSaveDialog](https://demo.classicy.ing/storybook/?path=/docs/dialogs-filesavedialog--docs)** | 命名文档并选保存文件夹的模态窗口；多格式时显示 Format 弹出菜单。 | 处理文档保存。 |
| **[ClassicyInputDialog](https://demo.classicy.ing/storybook/?path=/docs/dialogs-inputdialog--docs)** | 要一行文本的对话框（如新建文件夹名），OK/Cancel。 | `validate` 函数使输入合格前 OK 置灰，默认非空即可。 |

### 11.6 Desktop — 桌面、窗口、应用

| 组件 | 用途 / 何时用 | 关键 props 与取舍 |
| --- | --- | --- |
| **[Classicy](https://demo.classicy.ing/storybook/?path=/docs/welcome--docs)** | 根：provider + 桌面二合一。 | 等价于 `ClassicyAppManagerProvider` 包 `ClassicyDesktop`。 |
| **[ClassicyDesktop](https://demo.classicy.ing/storybook/?path=/docs/desktop-desktop--docs)** | 所有 app 绘制其上的表面。 | 在 provider 内挂一次，apps 为 children；带整套 shell（菜单栏/任务栏、桌面图标、Finder、内置 app）。必须**尽早非懒加载**挂载。 |
| **[ClassicyApp](https://demo.classicy.ing/storybook/?path=/docs/desktop-app--docs)** | 桌面上的一个应用：桌面图标 + Applications 条目 + 窗口容器。 | `id*`/`name*`/`icon*`、`defaultWindow`、`showDesktopIcon`、`showInApplicationsFolder`、`appMenu`/`windowlessMenu`、`quitMenuItem`、`extension`、`handlesFileTypes`、`children`。详见 §2.2。 |
| **[ClassicyWindow](https://demo.classicy.ing/storybook/?path=/docs/desktop-window--docs)** | 应用内容的窗口框架（标题栏、控制框、滚动条、尺寸框）。 | `id*`/`appId*`/`title`、`icon`、`closable`/`zoomable`/`collapsable`/`resizable`、`scrollable`（自滚动内容传 false）、`modal`/`movable`、`initialSize`/`initialPosition`/`minimumSize`、`appMenu`/`contextMenu`/`header`/`placard`。详见 §2.3。 |
| **[ClassicyWindowFrame](https://demo.classicy.ing/storybook/?path=/docs/desktop-windowframe--docs)** | 空窗口框架（标题栏 + 主体），无控制框、无窗口管理器关联。 | 用于真实窗口尚不能存在的场合（桌面启动前的画面）。 |
| **[ClassicyMenuBar](https://demo.classicy.ing/storybook/?path=/docs/desktop-menubar--docs)** | 屏幕顶部菜单栏（Platinum/System 7）。 | 系统菜单、焦点窗口菜单、Help、时钟、应用切换器；由桌面自动挂载，app 通过窗口 `appMenu` 填充。Win98 无屏幕菜单栏。 |
| **[ClassicyMenuBar/Extension](https://demo.classicy.ing/storybook/?path=/docs/desktop-menubar-extension--docs)** | 菜单栏右侧（时钟旁）的状态图标/账户菜单。 | 在桌面内任意处渲染；Win98 下为任务栏状态区图标。 |
| **[ClassicyMenu](https://demo.classicy.ing/storybook/?path=/docs/desktop-menu--docs)** | 见 §11.4。 | — |
| **[ClassicyDesktopIcon](https://demo.classicy.ing/storybook/?path=/docs/desktop-desktopicon--docs)** | 桌面上的图标，双击打开应用/文件/网页。 | `ClassicyApp` 自动为每个 app 建一个；额外图标用 `ClassicyDesktopIconAdd`。 |
| **[ClassicyControlStrip](https://demo.classicy.ing/storybook/?path=/docs/desktop-controlstrip--docs)** | 常用小模块按钮条（音量等），应用用 `registerClassicyControlStripModule` 扩展。 | `disabledModules`、`defaultCollapsed`、`defaultWidth`。Win98 下为任务栏状态区图标。 |
| **[ClassicyApplicationSwitcher](https://demo.classicy.ing/storybook/?path=/docs/desktop-application-switcher--docs)** | Mac OS 8.5 应用切换器调板，桌面挂载。 | 拖拽 Apple 菜单底部撕出；点击切换、Option-click 切换并隐藏；Control-Tab 切换。 |
| **[ClassicyFileBrowser](https://demo.classicy.ing/storybook/?path=/docs/desktop-filebrowser--docs)** | 某文件夹的图标/列表视图，Finder 窗口的组成。 | 放进 `ClassicyWindow` 显示文件夹内容；不自行导航，双击回调 `dirOnClickFunc`/`fileOnClickFunc`。 |
| **[ClassicyFindFile](https://demo.classicy.ing/storybook/?path=/docs/desktop-findfile--docs)** | 搜索桌面文件系统（Win98 下为 Find: All Files）。 | 从 Finder File 菜单打开；`registerClassicyFindSource` 加自定义搜索源。 |
| **[ClassicyAboutWindow](https://demo.classicy.ing/storybook/?path=/docs/desktop-aboutwindow--docs)** | 标准 About 框：图标 + 名称 + 致谢 + OK。 | 用于 app 的 About 命令，不手写对话框。 |
| **[ClassicyExtensionModal](https://demo.classicy.ing/storybook/?path=/docs/desktop-extension-modal--docs)** | 属于扩展的模态对话框/警告，覆盖在前台 app 窗口之上（扩展从不是前台应用）。 | 扩展专用。 |
| **[ClassicyNotificationManager](https://demo.classicy.ing/storybook/?path=/docs/desktop-notification-manager--docs)** | 见 §11.4。 | — |
| **[ClassicyUI Scale](https://demo.classicy.ing/storybook/?path=/docs/desktop-ui-scale--docs)** | 界面整体缩放 100%–150%，由 Appearance 控制面板的 Interface scale 控制。 | 全部一起放大，无需逐组件处理。 |
| **[ClassicyControl Panels](https://demo.classicy.ing/storybook/?path=/docs/desktop-control-panels--docs)** | 内置控制面板（Easy Open、Date & Time、Apple Menu Options），桌面自动挂载为 app。 | 用于对照参考布局，无需自己实现。 |

### 11.7 System — 系统界面

| 组件 | 用途 / 何时用 | 关键 props 与取舍 |
| --- | --- | --- |
| **[ClassicyAppearanceManager](https://demo.classicy.ing/storybook/?path=/docs/system-appearancemanager--docs)** | Appearance 控制面板：切换外观包与主题、编辑壁纸/颜色/字体/尺寸/声音。 | 8 个标签页；首次编辑内置主题会 fork 成 Custom。由桌面提供，通常不直接用。 |
| **[ClassicyStartupScreen](https://demo.classicy.ing/storybook/?path=/docs/system-startupscreen--docs)** | 启动画面：加载时遮罩桌面、放启动音、填进度条、展示扩展 parade。 | `duration`（默认 4000）、`logo`、`wordmark`。宿主用 `startupLogo`/`startupWordmark` 设置。 |
| **[ClassicyCrashScreen](https://demo.classicy.ing/storybook/?path=/docs/system-crashscreen--docs)** | 错误边界：不可恢复错误时显示（Platinum/System 7 的 Sad Mac、Win98 的 fatal exception）。 | 作为 error boundary 包裹树；点击/按键重载。 |
| **[ClassicyCursor](https://demo.classicy.ing/storybook/?path=/docs/system-cursor--docs)** | `useClassicyCursor()` 改整页指针。 | 返回稳定的 `setCursor(name?)`；名为外观包注册的角色（arrow/watch/hand/…）；**全局改动，结束要 reset**。SplitView 拖拽时用。 |
| **[ClassicyPixelArt](https://demo.classicy.ing/storybook/?path=/docs/system-pixelart--docs)** | 见 §11.4。 | — |

### 11.8 Extensions — 扩展

| 组件 | 用途 / 何时用 | 关键 props 与取舍 |
| --- | --- | --- |
| **[ClassicyAppleGuide](https://demo.classicy.ing/storybook/?path=/docs/extensions-appleguide--docs)** | 分步帮助，小窗口，从 Help 菜单打开；主题含多页。 | `topicId*`（经 `registerAppleGuideTopic` 注册，未知 id 不渲染）；`registerAppleGuideTopic` 注册，dispatch `APPLE_GUIDE_SHOW_TOPIC_EVENT` 打开。Win98 用同类 Help 窗口。 |
| **[ClassicyScreenSaver](https://demo.classicy.ing/storybook/?path=/docs/extensions-screensaver--docs)** | 闲置超时后覆盖桌面的动态画面，任意键鼠唤醒。 | 由桌面自动挂载的扩展 app；`timeoutMinutes`（默认 5）、dispatch `ClassicyAppScreenSaverActivate`/`SetSaver`/`SetEnabled`/`SetConfig`；用 register API 注册自定义 saver。 |

### 11.9 Appearance — 外观场景（视觉参考页）

这些是**外观包的展示场景**，不是业务组件；用于「某外观下长什么样」的对照与验收，几乎不在应用里直接渲染。

| 场景组 | 页面 | 看什么 |
| --- | --- | --- |
| **[System 7](https://demo.classicy.ing/storybook/?path=/docs/appearance-system-7--docs)** | [总览](https://demo.classicy.ing/storybook/?path=/docs/appearance-system-7--docs) · [Controls](https://demo.classicy.ing/storybook/?path=/docs/appearance-system-7-controls--docs) · [Desktop](https://demo.classicy.ing/storybook/?path=/docs/appearance-system-7-desktop--docs) · [Dialogs](https://demo.classicy.ing/storybook/?path=/docs/appearance-system-7-dialogs--docs) · [Icons](https://demo.classicy.ing/storybook/?path=/docs/appearance-system-7-icons--docs) · [Menus](https://demo.classicy.ing/storybook/?path=/docs/appearance-system-7-menus--docs) · [Scroll Bars](https://demo.classicy.ing/storybook/?path=/docs/appearance-system-7-scroll-bars--docs) · [Windows](https://demo.classicy.ing/storybook/?path=/docs/appearance-system-7-windows--docs) | 两个主题：黑白 System 7 与带彩色的 System 7 Color；控件扁平无斜切、黑白/彩色对照。 |
| **[Windows 98](https://demo.classicy.ing/storybook/?path=/docs/appearance-windows-98--docs)** | [总览](https://demo.classicy.ing/storybook/?path=/docs/appearance-windows-98--docs) · [Help](https://demo.classicy.ing/storybook/?path=/docs/appearance-windows-98-help--docs) · [Shell](https://demo.classicy.ing/storybook/?path=/docs/appearance-windows-98-shell--docs) · [ToolTips](https://demo.classicy.ing/storybook/?path=/docs/appearance-windows-98-tooltips--docs) · [Screen Savers](https://demo.classicy.ing/storybook/?path=/docs/appearance-windows-98-screen-savers--docs) | 多种配色方案；Shell = 任务栏 + 开始菜单 + 状态区 + 窗口内菜单栏（取代屏幕菜单栏）；ToolTips 取代气泡帮助。 |

> System 7 Menus 的 Docs 在官网是占位骨架（只有示例 props 表），不要据它实现菜单；菜单数据用 `ClassicyMenuItem`，渲染交给 `ClassicyMenu`/`appMenu`。

---

## 12. 开发新应用清单

1. 定义 `id`（`.app`）、`name`、`icon`，在根 `Classicy` 下挂载一个 `ClassicyApp`。
2. 用 `ClassicyWindow` 写每个窗口：设 `id` / `appId` / `title` / `initialSize` / `initialPosition`；内容自滚动则 `scrollable={false}`。
3. 需要持久尺寸 / 位置时依赖框架 store（不自行存几何）；特殊放置用系统预设位置。
4. `appMenu` 用 `useMemo`；Help 用 `useClassicyHelpMenu` 注册；右键菜单按最内层优先提供 `contextMenu`。
5. 控件全部取自 Controls 目录对应的 `Classicy*` 组件，props 以该组件 Docs 为准；短标签按钮注意 HIG 最小宽度与默认按钮环。
6. 需要说明的元素用 `ClassicyBalloonHelp`，需要声音的动作用框架事件名。
7. 所有颜色 / 字体来自主题；自绘内容与 Classicy 内部样式隔离。
8. 用 `npm run build` 及浏览器实测（切换多外观包 / 多主题）确认视觉在各外观下都正确：无补丁、无双滚动条、无错乱布局。

---

## 13. 延伸阅读（官方）

- **Building a Classicy App**：应用、窗口、manifest、reducer、菜单、文件、对话框、声音、持久化与测试的逐步指南（随包发布于 `node_modules/@classicy/classicy/docs/BUILDING-APPS.md`）。
- **Appearance Packages**：三套外观对比与多外观加载方式。
- **Agent Reference**：所有公开组件、props、action 与注册项的扁平可搜索参考（面向 AI 编码代理）。
- **Storybook**：每个组件的 Docs 页、Stories 与可编辑 props 表。
