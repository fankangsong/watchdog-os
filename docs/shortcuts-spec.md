# Shortcuts — Platinum 设计规格

> 外壳（ClassicyWindow / 菜单栏 / 滚动条 / grow box / 对话框外壳）以 Classicy 原生为准；本规格只约束窗口内部内容区。视觉数值来自 `docs/platinum-ui/platinum.md` 与 `demo/platinum-ui/window.html` / `css/window.css`；两者冲突时以 `platinum.md` 为准。

## 1. 窗口形态（内容区部分）

- 窗口类型：主文档窗口 `ClassicyWindow`，内容区根 `.pt-shortcuts`。
- 内容尺寸/位置：初始 `1080 × 680`，最小 `820 × 560`，居中打开。
- 是否自滚动：内容区不自滚动；左侧栏、中央画布、右侧日志栏各自滚动。
- 可缩放 / grow box：Classicy 原生；底部状态行右侧保留 `22px` 让位。
- 模态：新建/编辑与脚本选择器用 `ClassicyWindow modal`；删除确认用 `ClassicyAlert`。

## 2. 控件清单

| 控件 | platinum.md 出处 | 尺寸/间距 | 状态要求 |
| --- | --- | --- | --- |
| 工具栏 | Window Layout | 高 33px：`padding: 6px 8px` + 20px 控件 + 1px 底线；项间距 8px；底面 `--color-system-02` | 默认 / 按下 / 禁用 / 焦点环；无 hover |
| New Shortcut | Ghost button | 20px 高，图标 12×12，`gap: 5px`，左 padding 9px、右 12px | 禁用无斜面 |
| 排序 popup | Popup menu | 20px 高（按 platinum.md 修正 demo 的 19px）、宽 132px、箭头井 21px | 焦点环内缩 2px；禁用灰化 |
| 搜索框 | Text field | 20px 高；`flex: 0 1 178px; min-width: 128px`；图标/清除键 12×12 | 空态占位、清除键、Escape 清空 |
| 面板开关 | Tool button | 20×20px，padding 3px，图标 12×12 | `aria-pressed` 同步；按下反白 |
| 面板头 | Panel header | 高 20px，`gap: 6px`，左 padding 8px，底线 1px | 标题 11/14 bold，meta 10/14 |
| Library 行 | Side row | 固定分栏；高 22px，`padding: 0 8px`，图标 12×12 或色块 8×8，计数 10/14 | 选中高亮反白；焦点环内缩 2px |
| 卡片 | Card | 网格 `repeat(auto-fill, minmax(196px, 1fr))`，间距 8px；卡片 padding `8px 10px 7px`，最小高 124px | 选中高亮反白；运行中状态点；禁用操作；焦点环外扩 1px |
| 卡片操作 | Ghost button `.sm` | 高 20px，字体 11px，padding `2px 8px`；`gap: 4px` | Run/Stop、Edit、Delete；Delete 危险文字色 |
| 日志井 | Terminal | 黑底 + 1px 黑边，`padding: 7px`，等宽 `calc(var(--ui-font-size) + 2px)`/20，四向滚动并预留滚动条槽位 | 只读、可选中、自动跟随、截断提示 |
| 键值井 | Sunken well | `padding: 5px 7px`，行 11/15，键左、值右 | 空值用 `—` |
| 状态行 | Status bar | 高 15px = 1px 黑顶线 + 14px 面；gap 10px；左消息省略，右侧计数 | 错误红字；运行/成功/失败状态点 |
| 表单字段 | Dialog controls | 标签 11/14；输入 20px；复选框 12×12、标签距 5px | 必填错误就地红字；保存中禁用 |
| 分栏把手 | Window Layout | 7px 命中区跨接缝，把手 3×17px | pointer capture、Arrow ±16px、双击复位、焦点环内缩 2px |

## 3. 状态清单

- 默认 / 按下 `:active` / 禁用 / 默认按钮环（仅对话框 Save / Alert 默认项）/ 焦点环 / 选中（高亮反白）。
- 卡片：Idle、Running、Succeeded、Failed、Stopped、Interrupted、Lost；运行中 Run 变 Stop，Edit/Delete 禁用。
- 日志：No Shortcut Selected、No Runs Yet、Waiting for output、Following、Jump to Latest、Earlier output was truncated。
- Run Log 分节：Run / Output / History 可折叠；默认 Output 展开，Run 与 History 收起。
- 搜索/筛选：有结果、No Shortcuts Found、No Shortcuts Yet。
- 夜间：颜色、字体、斜面全部走 Classicy 主题 token；不写手工夜间色值。

## 4. 像素与排版表

- 颜色（全部语义别名，不硬编码）：墨线 `--color-black`；白纸/输入底 `--color-window-document`；控制面 `--color-system-02`；画布 `--color-system-01`；边缘/斜面 `--color-system-03..07`；高亮 `--color-highlight` / `--color-highlight-text`；成功 `--color-theme-06`；错误 `--color-error`；警示 `--color-alert`；焦点 `--color-outline`。
- 字号与行高：正文/按钮 `--ui-font-size`/14；辅助/状态 `calc(var(--ui-font-size) - 1px)`/15；元信息 `calc(var(--ui-font-size) - 2px)`/14；字体 `--ui-font`；路径与日志 `--mono-font`。
- 1px 线归属：工具栏底线归工具栏；侧栏右边线归侧栏；日志栏左边线归日志栏；面板头底线归面板头；状态行顶线归状态行；卡片/井边线归自身；分节蚀刻线由 `border-top` + 下方 1px 白伴线组成。
- 验收倍率：1 / 1.25 / 1.5 / 2。

## 5. 边界与动效

- 相邻模块接缝：任何两段 chrome 相交只保留一条 1px 深线；分栏把手跨在既有接缝上，不新增边线。
- 日志跟随：内容更新且视口贴近底部时滚到底；用户上滚后停止跟随并显示 Jump to Latest。
- 键盘：搜索 Escape 清空；卡片正文 Enter/Space 选中；方向键在卡片间移动选择；分栏把手方向键调宽、双击复位；对话框 Escape 取消。
- `prefers-reduced-motion`：禁用所有动画/过渡。
- 手机窄屏降级：分栏保持固定；工具栏与状态行压缩，`<=560px` 带文字按钮收纯图标，`<=400px` 状态行右侧计数隐藏。

## 6. 规格 → 组件映射

| 规格条目 | demo 文件 | client 组件（pt-*） | 备注 |
| --- | --- | --- | --- |
| 五区骨架 | `window.html` / `window.css` | `index.tsx` + `.pt-shortcuts` | Classicy 外壳负责窗口框 |
| 工具栏 | `window.html:32-66` | `ShortcutsToolbar` | 排序 popup 改 20px |
| Library | `window.html:68-80` | `LibrarySidebar` | 分组为 Library / Mode |
| 卡片 | `window.html:83-97` | `ShortcutCard` | 增加操作行，正文按钮不嵌套 |
| Run Log | `window.html:100-164` | `RunLogPanel` | 固定右栏；Run / Output / History 可折叠，Output 为主区域 |
| 状态行 | `window.html:167-175` | `ShortcutsStatusBar` | 不渲染 demo 链接 |
| 分栏把手 | `window.css:122-135` | `PaneSeparator` | 行为照抄，宽度范围按本应用调整 |
| 新建/编辑 | `dialogs.html` | `ShortcutFormDialog` | Classicy 原生模态与表单 |
| 脚本选择器 | `files.html` 参照 | `ScriptPickerDialog` | 只列目录与受支持脚本 |
| 删除确认 | `dialogs.html` | `ClassicyAlert` | Cancel 为默认按钮 |

## 7. 差异台账

| 规格要求 | 实现表现 | 原因 | 处理决定 |
| --- | --- | --- | --- |
| demo 检查器 224px | Run Log 默认 284px（220–400） | 需要承载路径与等宽日志 | 按本应用内容调整；其余几何不变 |
| demo 排序 popup 112px | 排序 popup 132px | `Recently Used` 在 12px 字号下会截断 | 仅宽度调整；控件几何不变 |
| demo 卡片无操作行 | 卡片底部增加 Run/Edit/Delete | 本应用需求 | 保留 demo 卡片边框与间距规则 |
| demo 检查器为平铺详情 | Run Log 改为可折叠分节，Output 为主区域 | 日志需要主视野，避免信息拥挤 | 保留 demo 的面板头与分节蚀刻线 |
| demo 日志无终端风格 | Output 用黑底等宽井并四向滚动 | 运行日志以终端输出为主体 | 仅内容区样式，不覆盖 Classicy 滚动条 |
| demo 窗口页 Night 复选框 | 不实现 | 夜间由 Classicy Appearance 管理 | 外壳差异，不改内容区 |
| demo grow box / 标题条 | Classicy 原生 | 外壳由组件库负责 | 记录为外壳差异，不做覆盖 |
| 功能契约与 API | 阶段 2 后补齐 | 先完成静态 UI | 本文件后续扩展 |

