---
name: platinum-ui
description: Design and verify pixel-accurate Platinum content areas inside Classicy windows for watchdog-os web apps. Use docs/platinum-ui/platinum.md as the sole visual truth and demo/platinum-ui as implementation references when developing or aligning app content in web/apps, while leaving the Classicy desktop, window chrome, menus, scrolling, theme tokens and persistence to Classicy.
argument-hint: [app or component] [demo file]
---

# Platinum UI 开发

## Overview

在 `web/` 中开发 Classicy 应用时，用本 skill 设计**窗口内部内容区**的像素表现。桌面外壳、菜单栏、窗口框、标题条、grow box、滚动条、对话框外壳、文件系统、状态与主题 token 由 Classicy 原生负责；内容区的颜色、排版、控件几何、1px 接缝、canvas 仪表和夜间细节按 `docs/platinum-ui/platinum.md` 与 `demo/platinum-ui/` 做像素级还原。

本 skill 不提供第三套规范，也不改变项目的 Classicy 架构。它规定读取顺序、移植手法和验收闸门。

## Source of truth

- 视觉唯一事实来源：`docs/platinum-ui/platinum.md`。查颜色/排版/控件/状态/夜间/倍率时先按 `## ` 标题定位，不要整篇读入。
- 实现参考：`demo/platinum-ui/`。HTML/CSS/JS 是 exe 参考实现的原样副本，像素数值与状态机照抄理解；静态 JS 只用来理解行为，React 实现要重写状态与事件。
- Classicy API 查询入口：`docs/classicy-agent-reference/AGENT-REFERENCE.md` 索引及分册，精确类型以 `node_modules/@classicy/classicy/dist/**/*.d.ts` 为准。不要凭记忆写 props。
- 项目约束仍以根目录 `AGENTS.md` 为准；本 skill 只覆盖内容区的 Platinum 设计方法。

## Workflow

1. **写规格再写代码**：为内容区写出控件清单、状态清单（默认/按下/禁用/默认按钮环/焦点环/选中/夜间/窄屏）、像素与排版表、边界与动效。每个数字回查 `platinum.md`；查不到就回到 HIG 或真实 OS 9 采样，不要发明。用 `assets/spec-template.md` 作为模板。
2. **分离外壳与内容区**：外壳一律用 `ClassicyApp` / `ClassicyWindow` / `Classicy*` 组件。内容区样式放在项目自有命名空间（现有 `wd-*`，新代码用 `pt-*`），只读 Classicy 主题变量，例如 `var(--color-system-02)`。**不要**把 demo 的 `platinum/*.css` 全局引入 `web/`：其中的 `button`、`input`、`.window` 全局规则会与 Classicy 组件冲突。demo CSS 只作为数值和规则来源。
3. **选组件并移植**：按 `references/02-demo-map.md` 找到 demo 页面/CSS/JS，按 `references/03-component-recipes.md` 把静态 DOM 转成受控 React 内容区。保留能承载像素规则的类名层级；Classicy 原生控件能覆盖的语义直接用原生组件，不为对齐一个像素覆盖组件库内部。
4. **接线数据**：复用 `web/api/index.ts` 的现行接口，不臆造字段。鉴权只认 Cookie；401 统一走会话收口。
5. **主题与倍率**：颜色/字号/字体只通过主题 token 取值，字面量只在主题层。Light/Dark/Auto 跟随 Classicy 主题；内容区夜间细节按 `platinum.md` 在自有命名空间补齐。1px 线必须是独立 box 的 border；canvas 按整设备像素绘制，禁止拉伸。验收倍率 1 / 1.25 / 1.5 / 2。
6. **验收与差异台账**：逐条对照规格截图，并至少在 Platinum 与 Windows 98 两个外观包下各看一遍。记录“规格 vs 实现”的差异及归属：外壳差异以 Classicy 原生为准，内容区差异继续修；禁止用 `.classicy*` 补丁硬凑。
7. **图标**：需要新增或替换应用图标时，按 `references/05-icon-workflow.md` 先判断能否用 Classicy 内置图标，再走自绘 → 缩略检查 → `?no-inline` 接入 → 实机验收；不要凭感觉画一个就交付。

## References

- `references/01-visual-truth.md` — `platinum.md` 分节索引和检索命令；开始设计前读取。
- `references/02-demo-map.md` — demo 页面/CSS/JS 到 `web/` 应用内容区的映射；选组件前读取。
- `references/03-component-recipes.md` — ClassicyWindow 外壳中的内容区 React 配方：按钮、表单、菜单、对话框、canvas 仪表。
- `references/04-feature-parity.md` — `web/` 现有功能、demo 页面与后端接口对照；规划下一批应用时读取。
- `references/05-icon-workflow.md` — 32×32 桌面/标题栏与 16×16 工具栏图标的设计、导出、校验与接入流程；涉及图标时读取。
- `assets/spec-template.md` — 设计规格、规格→组件映射表、差异台账模板；写规格时复制。

## Stop rules

- 规格没有写清控件清单、状态清单和验收倍率时，不进入实现。
- 找不到 demo 对应块且 `platinum.md` 无规则时，按最近似 Platinum 规则推导并注明“原文未覆盖”。
- 不写 `.classicy*` / `#classicy` 选择器，不覆盖组件库内部视觉，不重造桌面能力。
- 不把 demo 共享 CSS 全局引入 `web/`；像素数值只移植到自有命名空间。
- 外壳与内容区冲突时：外壳以 Classicy 原生为准并记差异；内容区以 `platinum.md` 为准继续修。
- 不写死颜色/字号/字体到组件 JSX；只从 Classicy 主题 token 取值。
- 图标不写 `<text>` / `<title>`，不重画内置已有的语义；SVG import 一律带 `?no-inline`，否则 classicy 遮罩被 Vite 内联破坏且页面无报错。
