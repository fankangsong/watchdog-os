# UI 设计与实现引导（AI 执行手册）

> **适用范围**：watchdog-os 中所有桌面、应用窗口与控件的 UI 设计和实现。
> **本文件的作用**：规定视觉事实来源、Classicy API 查询入口与两阶段执行顺序。它不提供第三套规范；具体数值和 props 回查原文。

## 0. 两份事实来源

| 来源 | 职权 | 回答的问题 | 禁止的用法 |
| --- | --- | --- | --- |
| [`platinum-ui/platinum.md`](platinum-ui/platinum.md) | **视觉唯一事实来源**。Mac OS 8 HIG + 真实 OS 9 像素实测，覆盖颜色、排版、控件尺寸、窗口铬、接缝、状态、夜间与图标 | “最终应该长什么样？差多少像素算错？” | 从中抄类名当组件 API；用静态 demo 的 HTML/CSS 代替 React 实现 |
| [`classicy-agent-reference/AGENT-REFERENCE.md`](classicy-agent-reference/AGENT-REFERENCE.md) + `node_modules/@classicy/classicy/dist/**/*.d.ts` | **Classicy API 查询入口与精确类型**。索引按 § 分册，类型以 `.d.ts` 为准 | “用哪个 Classicy 组件、哪些 props？” | 凭记忆写 props；把索引当视觉规范；覆盖组件库内部视觉 |

一句话流程：**先用 `platinum.md` 把设计做“准”，再用 Classicy API 参考把实现做“对”。** 两阶段都完成才叫做完。

---

## 1. 阶段一：按 platinum.md 做视觉设计

**输入**：用户需求 / 页面清单。
**输出**：一份可验收的规格（写在任务描述或 PR 描述中，不必新建文档），至少包含：

1. **窗口形态**：窗口类型（普通 / 对话框 / 向导 / 全屏手机窗）、内容尺寸与位置、内容是否自身滚动、是否可缩放 / 有 grow box、是否模态。
2. **控件清单**：逐项列出需要的按钮、文本域、复选框、弹出菜单、组合按钮、菜单、对话框、标签页等；每项写明 `platinum.md` 中对应的尺寸、间距、状态要求（`Controls, with the HIG's numbers` 一节）。
3. **状态清单**：默认 / 按下 `:active` / 禁用 / 默认按钮环 / 键盘焦点环 / 选中 / 夜间 / 手机窄屏。没有 hover 态（guide 明确点名的例外除外）。
4. **像素与排版表**：颜色取值（含两种红、三档灰文字）、字号与行高、1px 线的归属（每条接缝只有一条深色线）、验证倍率（1× / 1.25× / 1.5× / 2×）。
5. **边界与动效**：与相邻模块的接缝、`prefers-reduced-motion`、手机上的降级（按钮缩为字形、全屏窗口、安全区）。

### 设计阶段纪律

- 每个数字都要能在 `platinum.md` 找到出处；找不到时按 `Where the truth comes from` 回到 HIG 原图或真实 OS 9 采样，**不要发明数值**。
- `platinum.md` 描述的是 exe 的实现细节（Go 文件、内部脚本、测试名）。只取其中的视觉事实与设计意图，**不移植它的代码结构**。
- 需求是 `platinum.md` 没覆盖的新界面时，按最近似的 Platinum 规则推导，并在规格中明确记一句“原文未覆盖，按 X 推导”。
- 中文 / 日文界面按 `Palette and type` 的中文字体顺序处理；文案与语言由 `lang` 决定，不写死字体栈。

**阶段闸门**：规格没有写清窗口形态、控件清单和验收倍率之前，不进入实现。

---

## 2. 阶段二：按 Classicy API 参考实现

### 2.1 先查证，再写代码

对规格中出现的**每一个** Classicy 组件，按顺序查证：

1. 在本地 `classicy-agent-reference/AGENT-REFERENCE.md` 索引里找到 § 章节与分册。
2. 需要在线确认时查 `https://demo.classicy.ing/storybook/index.json` 拿 `id` / `importPath`，再读 `iframe.html?id=<id>&viewMode=docs` 的用途、props 与 Stories。
3. 在 `node_modules/@classicy/classicy/dist/**/*.d.ts` 核对精确类型、联合字面量与回调签名；以 `.d.ts` 为准。
4. 仍无法确认时按 `索引 → Docs → .d.ts → BUILDING-APPS → 源码` 穷尽，选替代方案并在代码注释说明取舍。

### 2.2 搭壳与选型

- 根组件下挂 `ClassicyApp`（`id` 用 `.app` 后缀）；每个窗口一个 `ClassicyWindow`，按规格设 `id` / `appId` / `title` / `initialSize` / `initialPosition` / `minimumSize`。
- 内容自身滚动（文本编辑器、分栏窗格、表格等）的窗口传 `scrollable={false}`，避免双滚动条；尺寸 / 位置交给框架 store，不自行保存几何。
- `appMenu` 必须 `useMemo`；右键菜单按 target → window → app → desktop 的最内层优先顺序提供；应用级注册（帮助菜单、Control Strip 模块、屏保、文件处理器）只在 app 外壳做一次。
- 控件优先用 Classicy 原生组件：按钮 `ClassicyButton`、工具栏图标 `ClassicyBevelButton`、固定下拉 `ClassicyPopUpMenu`、布尔 `ClassicyCheckbox`、输入 `ClassicyInput`、列表 `ClassicyListBox` / `ClassicyTable`、警告 `ClassicyAlert` 等。
- 按钮最小宽度 58px、默认按钮环 `isDefault`、按钮行 `ClassicyFormButtonRow`；表单确认按钮 `isDefault` + `buttonType="submit"` 才能让 Enter 生效；破坏性确认的 `defaultButtonId` 设为安全项。

### 2.3 视觉由外观包负责

- 颜色、字体、强调色、桌面图案全部来自当前主题；**不写死颜色或字号**，不覆盖组件库内部视觉。
- 不写 `.classicy*` / `#classicy` 选择器，不引入旧版覆盖补丁；自绘内容放在项目自有命名空间并与 Classicy 内部类名隔离。
- 窗口框、菜单栏、滚动条、气泡帮助、声音、文件系统、屏保等桌面能力直接用框架提供版本（§3），不重造。
- 状态写在单一 store：`useAppManager(selector)` 读、`useAppManagerDispatch()` 派发；应用自有数据放 `data` 包。

### 2.4 规格到组件的映射记录

实现时把设计规格逐条映射成一张表（随 PR 交付）：

| 规格条目（来自 platinum.md 的章节） | 使用的组件（来自 API 参考查证） | 关键 props / 主题 token | 备注 |
| --- | --- | --- | --- |

- 能用组件公开 props 或主题 token 满足的，直接实现。
- **映射不上的条目先停下报告，不用 CSS 补丁硬凑**。不写内部选择器、不改组件库视觉是红线，不能为了对齐一个像素而破坏它。

---

## 3. 阶段三：验收

1. **对照规格逐条验收**：控件尺寸、按钮行间距、1px 接缝、状态、夜间 / Auto、手机形态；在 1× / 1.25× / 1.5× / 2× 下截图目视检查（`platinum.md` `Pixels at every scale`）。有真实 OS 9 采样图时做像素对照。
2. **跨外观验证**：至少在 Platinum 与 Windows 98 两个 Package 下各看一遍，确认无视觉补丁、无双滚动条、模态与菜单栏位置正确。
3. **构建与实测**：`pnpm run build` 通过；浏览器里实际操作每个交互路径；所有动效在 `prefers-reduced-motion` 下退化正确。
4. **差异记录**：交付时列出“规格要求 vs 实现表现”的所有差异，不在组件内部打补丁，由人决定是否调整设计或提出框架层面的需求。

---

## 4. 快速索引

**platinum.md**（查视觉）：`Where the truth comes from` · `Pixels at every scale` · `Palette and type` · `Appearance: day and night` · `A second look: CDE` · `Controls, with the HIG's numbers` · `Chrome the desktop draws` · `Seams, stability, phones` · `Icons` · `Apps`

**Classicy API 参考**（查实现）：§1 安装 · §2 store/dispatch/events · §3 建应用 · §4 组件 · §5 资产登记 · §6 安全 · §7 文件系统 · §8 主题 · §14 规则与坑 · §15 视觉对齐检查

需要按 Platinum 像素规范还原界面时，使用 [`skills/platinum-ui/`](../skills/platinum-ui/SKILL.md)；其适用范围与边界由 skill 自身规定。

---

## 5. 一次完整任务的检查清单

- [ ] 已从 `platinum.md` 写出窗口形态 + 控件清单 + 状态清单 + 像素倍率的设计规格
- [ ] 每个用到的 Classicy 组件都走完索引 → index.json → Docs → `.d.ts` 查证
- [ ] 用 `ClassicyApp` / `ClassicyWindow` 搭壳，自滚动内容传 `scrollable={false}`
- [ ] `appMenu` 用 `useMemo`，应用级注册只有一处
- [ ] 无写死颜色 / 字号，无 `.classicy*` 覆盖，无重造桌面能力
- [ ] 规格 → 组件映射表随 PR 交付，差异已记录并报告
- [ ] `pnpm run build` 通过；1× / 1.25× / 1.5× / 2× 与两个外观包下实测无异常
