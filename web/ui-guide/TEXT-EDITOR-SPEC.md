# UI Guide — Text Editor 内容区 — 设计规格

> 外壳（ClassicyWindow / 菜单栏 / 滚动条 / grow box）不在此规格内，以 Classicy 原生为准；本规格只约束窗口内部内容区。

## 1. 窗口形态（内容区部分）

- 窗口类型：`ClassicyWindow`（`scrollable={false}`，文本域自己滚动；`fitsScrollBars` 由 Appearance Package 决定）。
- 内容尺寸/位置：初始 920×640，最小 720×480，居中；随窗口缩放，内容区分三段（工具栏 / 文本域 / 状态栏）。
- 是否自滚动：否；`ClassicyTextEditor` 的 `<textarea>` 自己滚动。
- 可缩放 / grow box：Classicy 原生负责。
- 模态：打开 / 另存为 / 未保存确认是应用模态的 Classicy 窗口与 `ClassicyAlert`。

## 2. 控件清单

| 控件 | 设计依据（HIG） | 尺寸/间距 | 状态要求 |
| --- | --- | --- | --- |
| 工具栏 push 按钮（New / Open… / Save / Find… / Find Next / Close） | `Controls, with the HIG's numbers` | `ClassicyButton buttonSize="small"`；间距 6px；分隔线 1px 独立 box | 默认 / 按下 `:active` / 禁用（无文档时 Find/Save）/ 焦点环 |
| 字号弹出菜单 | `Controls, with the HIG's numbers` | `ClassicyPopUpMenu` small；右对齐 | 选中 / 展开 / 键盘 |
| 查找输入 | `Palette and type` | `ClassicyInput` small，左标签 `Find` | 输入 / 焦点 / 占位 |
| 文本域 | `Palette and type`（12px Charcoal 栈、Monaco 用于代码） | `ClassicyTextEditor` 填满剩余高度，`fitsScrollBars` 透传 | 选中 / 焦点环 / 夜间 / 窄屏 |
| 文档列表 | `Controls, with the HIG's numbers` | `ClassicyListBox`，6 行可见 | 单选 / 双击激活 / 键盘导航 |
| 状态栏 | `Palette and type`（11px 状态行） | 独立 1px 上边框；左右两端对齐 | 常规 / 未保存圆点 / 错误提示 |

## 3. 状态清单

- 默认 / 按下 `:active` / 禁用 / 默认按钮环（仅 Save As 的 Save）/ 焦点环（键盘 2px，点击不留）/ 选中 / 夜间 / 窄屏。
- 文档态：已保存（正文 == 基线）/ 未保存（`dirty` 圆点）/ 空文档（Find 与 Save 禁用）。
- 无 hover 态；除菜单展开外不因指针停留改变视觉。

## 4. 像素与排版表

- 颜色（含两种红、三档灰文字）：全部来自 Classicy 主题 token（`--color-system-01…05`、`--color-highlight-text`）；二级文字 `--color-system-05`，错误文字用主题红；不写死颜色。
- 字号与行高：正文 `--ui-font-size` / `1.45`，状态行 `--ui-font-size-small`；代码/路径用 `--mono` 栈（通过 Classicy 文本域自身）。
- 1px 线归属：工具栏与状态栏各用独立 box 的 `border-bottom` / `border-top`，不叠在文本域内部。
- 验收倍率：1 / 1.25 / 1.5 / 2；整设备像素下 1px 线不消失、不重影。

## 5. 边界与动效

- 相邻模块接缝：工具栏、文本域、状态栏依次纵向排列，文本域 `min-height: 0` 吃掉剩余空间；窄屏允许工具栏换行且状态栏隐藏次要计数。
- `prefers-reduced-motion`：本示例无动效；Classicy 自带弹窗动效遵循系统偏好。
- 手机窄屏降级：工具栏换行、状态栏仅保留光标位置与文档名，文本域保持可编辑。

## 6. 规格 → 组件映射

| 规格条目（章节） | 参考实现 | client 组件（pt-*） | 备注 |
| --- | --- | --- | --- |
| 工具栏 / 状态栏 | Classicy 原生工具栏与状态栏 | `TextEditorExample` 的 `pt-guide-editor-toolbar` / `pt-guide-editor-status` | 控件全部用 Classicy 原生组件 |
| 文本域 | Classicy 原生文本编辑器 | `ClassicyTextEditor` | 纯文本；`fitsScrollBars` 跟随外观包 |
| 打开 / 另存为 | Classicy 原生窗口与列表 | `ClassicyWindow` + `ClassicyForm` + `ClassicyListBox` / `ClassicyInput` | 文档存在 localStorage，示例不接后端 |
| 未保存确认 | Classicy 原生警告框 | `ClassicyAlert` | 安全默认值 = Cancel |

## 7. 差异台账

| 规格要求 | 实现表现 | 原因 | 处理决定 |
| --- | --- | --- | --- |
| 窗口框、标题条、grow box、滚动条 | 由 Classicy 原生绘制 | 外壳不属于本规格 | 以 Classicy 原生为准，不覆盖 `.classicy*` |
| 参考设计的行号与语法高亮 | 示例不实现 | 本示例是纯文本编辑器；`ClassicyTextEditor` 渲染原生 `<textarea>` | 不伪造镜像层；保持文本域可访问性 |
| 夜间色 | 由 Classicy 主题与 token 提供 | 内容区不自带夜间调色板 | 不写死夜间字面量 |
