# 视觉事实来源检索

`docs/platinum-ui/platinum.md` 有 1700+ 行。按标题检索，不要整篇加载：

```bash
grep -n '^## ' docs/platinum-ui/platinum.md
grep -n '^### ' docs/platinum-ui/platinum.md
```

## 必读章节

| 章节 | 什么时候读 | 核心约束 |
| --- | --- | --- |
| `Where the truth comes from` | 数值有疑问时 | HIG 原图与真实 OS 9 采样优先；demo 的 CSS 是已采样结果，照抄而不是重画 |
| `Pixels at every scale` | 画任何边框、canvas、位图前 | 每 1px 线用独立 box 的 border；canvas 用整设备像素；验证 1/1.25/1.5/2 倍 |
| `Palette and type` | 写 token 或排版前 | 两种红、三档灰文字、字体栈、字号 12/11/10、无 hover（点名例外除外） |
| `Appearance: day and night` | 做主题时 | Light/Dark/Auto；Auto 跟系统；夜间色按颜色职责命名；首帧前定方案 |
| `Controls, with the HIG's numbers` | 做控件规格时 | 按钮/输入框/复选框/弹出菜单/滚动条的像素数值 |
| `Chrome the desktop draws` | 做窗口/菜单栏/Control Strip 时 | 窗口框、标题条、grow box、条纹的归属 |
| `Seams, stability, phones` | 收尾验收时 | 接缝、窄屏、键盘、100% 缩放 |

## 不可违背的要点

- `--black #262626`，`--hl #333399` 配白字；`--red #cc3333` 是面色，`#7a1010` 是错误文字。
- 字体走 token：12px/1.45 Charcoal→Geneva 栈，等宽 Monaco 栈；中文用系统字体回落，不另造栈。
- 按钮最小宽度 58px；默认按钮环只有一个；禁用态平面化；OS 9 没有 hover 态。
- 键盘焦点环 2px `#9999fe`，点击不留环；`user-select: none` 要带 `-webkit-` 前缀。
- 夜间不是把颜色整体压暗：bevel、文字、链接、高亮、黄色便签各有自己的夜色。
- 动效默认关闭；必须存在时用固定时钟与 `prefers-reduced-motion` 退化。
