# ClassicyWindow 内容区 React 配方

## 外壳边界

窗口壳一律用 `ClassicyWindow`（应用用 `ClassicyApp`）。标题条、状态栏外壳、菜单栏、滚动条、grow box、焦点与拖拽由 Classicy 负责；本文件只覆盖 `<ClassicyWindow>` 内部的内容区。

## Button / Form

- 内容区自绘按钮沿用 demo 的 `ghost` / `default` / `danger` / `sm` 语义；需要 Classicy 原生语义（表单提交、默认按钮环、破坏性确认）时优先 `ClassicyButton` / `ClassicyFormButtonRow`。
- 默认按钮环只有一个；不要因为“看起来像 demo”给普通按钮加 `default`。
- 输入框用 `ClassicyInput` 或原生 `input`，颜色字号从主题 token 取；不要全局引入 `platinum/controls.css`。
- 复选框用 `ClassicyCheckbox` 或 `wd-*` 自有规则，label 包 input；不要自造勾选标记。

## 内容区状态栏

如果应用内容区自己渲染状态栏，按 demo 的几何（例如 Chat 的 `gap: 10px; padding-right: 20px`）写在自有命名空间；不要改 Classicy 窗口自带状态栏。

## Menu / Popup

- 应用菜单（About / Edit / Help）用 `useClassicyAboutMenu` 等 Hook 提供 `appMenu`，不自行拼装菜单栏。
- 内容区内的弹出菜单按 `platinum/menu.css` 的类与行为实现，portal 挂到窗口内容区根，避免被 `overflow` 裁剪。
- 指针按下时追踪到菜单项释放；Esc 关闭、方向键移动高亮；按钮带 `aria-haspopup` 与 `aria-expanded`。

## Dialog

对话框外壳用 `ClassicyAlert` / `ClassicyWindow`，内部文字与按钮行按 demo 的 1px 线与间距规则放在自有命名空间。键盘 Enter/Esc 与焦点陷阱交给 React，不用 demo 的全局监听。

## Canvas 仪表

按 `platinum.md` 的 `Pixels at every scale`：

1. canvas 的 `width`/`height` 取 CSS 尺寸乘 `devicePixelRatio` 后取整。
2. 先在小画布按 2px 一个 art pixel 画，关闭平滑，`image-rendering: pixelated` 贴到大画布。
3. 水平图最右是新样本；窗口变宽显示更早历史，不拉伸。
4. 颜色遵循仪表 ramp（ idle 紫 → 蓝 → 绿 → 红）；超过 60% 琥珀、85% 红。
5. `prefers-reduced-motion` 下只画一帧，固定时钟 10fps，隐藏标签页停表。

## 命名空间与共享组件

- 内容区自有样式用现有 `wd-*` 或新 `pt-*` 前缀；禁止 `.classicy*`。
- 复用共享组件（如 MarkdownPreview）时，在应用作用域重置会泄漏的字体/行高；不要用全局规则影响其他应用。
