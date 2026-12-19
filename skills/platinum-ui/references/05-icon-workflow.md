# 图标设计流程

适用于 `web/assets/icons/*.svg`：桌面 / 标题栏 32×32 图标，以及工具栏按钮内嵌 16×16 图标。视觉权威是 `docs/platinum-ui/platinum.md` 的 `## Icons`（按标题检索）；像素画工具用 `skills/pixelart/`。本文只记项目约束和步骤，不重复上游数值。

## 1. 先决定要不要画

1. `ClassicyIcons` 内置命名空间若有语义贴近的图标，直接用内置常量传给 `ClassicyApp`，不要重画。
2. 只有内置缺失或语义明显更强时才自绘。图标是**能叫出名字的物体**（机器、文档、工具）；LOGO 不是图标，不要拿 logo 当应用图标。
3. 复用优先：`web/assets/icons/` 已有同名图标时先改，不新建重复文件。`demo/platinum-ui/img/icons/` 只是参考位图，不要复制进 `web/`。

## 2. 规格（硬指标）

| 项 | 32×32（桌面 / 标题栏） | 16×16（工具栏内嵌） |
| --- | --- | --- |
| 画布 | `viewBox="0 0 32 32" width="32" height="32"` | `viewBox="0 0 16 16" width="16" height="16"` |
| 渲染 | 正好 32 CSS px | 1:1 渲染在 16px，缩放即糊 |
| 元素 | 只 `<path>`；禁 `<text>` / `<font>` / `<title>` | 同左 |
| 网格 | 整数坐标、1px 网格、≥1px 透明边、`shape-rendering="crispEdges"` | 同左 |
| 颜色 | 8–16 色；纯黑描边、纯白高光 | 双色：`N #1b3d72` 描边 + `b #4a86d8` 面 |

- 列表与菜单把 32px 主图减半显示；**不要**为这些位置另画 16px 迷你图（历史尝试已回退，仅搜索结果 / About 残留）。
- 阴影用黑色 0.2–0.5 透明度，不画灰色阴影像素；图标自身不带投影，由桌面 filter 添加并在选中时压暗。
- 文件类型图标 = 文档页（轮廓 + 折角）+ 折角下方列 9–22 里的一件东西（风景、胶片、文本行、光盘、井号）；zip 拉链贯通整页，经典 Mac 归档用虎钳收腰。
- 会随状态变化的颜色（如 VM 屏绿 `#7fd67f`）用保留色交给代码运行时重绘，不烘进静态字形。

## 3. 绘制

- 用 `skills/pixelart` 生成 32×32（本 IDE 用自然语言触发，`/pixelart` 斜杠命令不支持），以字符网格 + 语义调色板表示，`.` 恒透明。
- 顺序：剪影 → 基色（每材质一色）→ 暗部（下 / 右）→ 高光（上 / 左）→ 细节 → 缩略可辨性检查。光源固定左上。
- 色板取自 `platinum.md` 的 `## Icons`：灰阶 `#000 #444 #777 #888 #aaa #ccc #eee #fff`、Platinum 米色 ramp、文件夹蓝紫 ramp `#222244` → `#ececfd`；一语义一强调色。换画法不换色。
- 16 档双色字形只画剪影再上色（外圈描边、内部面、细处保持实心），不手写两遍像素；1px 描边，面收在中央，尖端 / 横臂末端不出零碎面点。
- 先看 8× 放大图，再看 16px 缩略图；细于 2px 的细节在缩略图里会消失。

## 4. 导出与自检

- 每色一个 `<path>`，`M x y h w v h h -w z`；浅色先画、深色后画。同色相邻格合并为最大矩形时**高度 `h` 不能丢**（历史上漏 `h` 导致大矩形只画一行：预览正常但 SVG 镂空）。
- 预览必须与最终产物走同一条数据通路：回读落盘 SVG 还原网格逐像素比对，不要用内存网格直接预览。
- 历史上 `tools/pixel-icon.py` 提供 `verify` / `roundtrip` / `imports` 自动校验；该工具当前不在工作区，若恢复可直接用，否则按第 6 节清单手工核对。
- 不要写 `<title>`：内联 title 会产生浏览器 tooltip，盖住应用名。

## 5. 接入（硬性）

```ts
import chatIcon from '../assets/icons/chat.svg?no-inline';
```

- **必须 `?no-inline`**，`?url` 不够。否则 Vite 把 SVG 内联成 `data:image/svg+xml,<svg xmlns='...'>`；CSS 无引号 `url()` 不允许 `'`，classicy 的 `--classicy-icon-mask` 整条声明被静默丢弃，桌面图标变成黑底斜纹无轮廓，控制台无报错。
- 应用组件自己注册：`ClassicyApp icon` 决定桌面图标，`ClassicyWindow icon` 决定标题栏图标，两者都要传；`Desktop.tsx` 不含图标代码。
- 16 档工具栏图标三态只用 CSS filter 补偿，不改按钮面色：按下 `brightness(0) invert(1)`，禁用 `grayscale(1) opacity(.5)`；用 `:has(.sp-tb-icon)` 限定范围。图标 + 文字标签的按钮另加 `.sp-tb-icon-labeled { margin-left: -2px }` 抵消画布留白。
- PWA / favicon 位图从 `watchdog-logo.svg` 的像素网格铺底色生成，与桌面图标分开；改图后必须重新 build（见 `AGENTS.md` PWA 节）。
- 换图标后 classicy 持久化注册信息不会更新 `icon`：清 `classicyDesktopState` 再刷新验收。

## 6. 交付清单

- [ ] 语义检查：内置图标确实没有更合适的
- [ ] 32 档结构合规（只 `<path>` / `crispEdges` / 整数坐标 / ≥1px 透明边 / 无 `<title>`）
- [ ] 16px 缩略图主体仍可辨
- [ ] 落盘 SVG 回读与原网格逐像素一致
- [ ] 所有 import 带 `?no-inline`
- [ ] `pnpm build` + `pnpm typecheck` 通过，dist 里是独立 `.svg` 而非 data URI
- [ ] 清 localStorage 刷新后看过桌面与标题栏实际效果
