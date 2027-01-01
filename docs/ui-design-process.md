# UI 设计流程 —— Classicy 规范的执行保障

本文定义 UI 改动从需求到验收的固定流程,目标是把 [design-guide.md](./design-guide.md)
的规范嵌入代码生成全程,让漂移在源头被拦住,而不是靠事后人眼发现。

三份文件的分工(互不重复):

| 文件 | 角色 |
|---|---|
| `AGENTS.md`「UI 规则」 | 硬约束(每次会话必读,违反即错误) |
| `docs/design-guide.md` | 规范细节(怎么画:骨架 / 颜色 / 字体 / 尺寸 / 交互) |
| `docs/ui-design-process.md`(本文) | 流程(怎么保证画对:顺序、门禁、兜底) |
| `pnpm check:style` | 机检(可自动化的规则,提交前拦截) |

## 流程总览

```
需求 → ① 定型 → ② 对齐 → ③ 生成 → ④ 自检 → ⑤ 验收 → 完成
        │         │         │         │          │
        └ UI 变更  └ props   └ 决策树   └ check:style └ 视觉回归
          说明      查证      + token    + 走查表      + review
                    (禁凭记忆)  顺序      (机检兜底)
```

适用范围:A 类改动(纯逻辑 / 数据,不触 UI)只走 typecheck/build;
B 类(组装既有 Classicy 组件)与 C 类(新内容区样式)必须全程走完五阶段。

## ① 定型 —— 写码前先写「UI 变更说明」

B / C 类改动在动手前必须产出一段 UI 变更说明(随提交描述或 PR 附带),
未写说明不开工。模板:

```
- 改动类型:B(组装既有组件)/ C(新内容区样式)
- 改动范围:<窗口 / 面板 / 控件清单>
- 复用组件:<Classicy 组件与参考实现清单,无则写「新增内容区」>
- 交互态清单:<按下 :active / 焦点环 / 禁用 / 锁存 aria-pressed,逐一列出>
- 新增 token:<无,或列出语义槽位与来源主题变量>
```

价值:强迫在写码前完成设计决策,交互态(最易漏的规范点)显式清点;
review 时对照说明验收,而不是凭感觉。

## ② 对齐 —— 检索查证,禁止凭记忆

按顺序完成三步,任何一步查不到就停下询问,不猜:

1. **props 查证**:先查 `docs/classicy-agent-reference/reference/04-*` 对应分册,
   再以 `node_modules/@classicy/classicy/dist/**/*.d.ts` 为准。
   禁止凭记忆书写 `Classicy*` API(AGENTS.md 硬约束)。
2. **参考实现**:同类场景先读现成范式——骨架 `web/apps/layout`、
   工具栏 / 状态栏 `web/apps/shortcuts`、设置面板 `DateAndTimeManager`。
   从参考实现复制结构,不从记忆或旧应用复制。
3. **规范缺口**:场景在 design-guide 没有覆盖 → **先补 design-guide 条目再写码**。
   规范先行,保证「写的时候有据可查,review 的时候有文可依」。

## ③ 生成 —— 决策树约束写法

样式实现按以下顺序取用,走到哪层停在哪层,字面量到不了任何一层:

```
1. Classicy 原生组件 / prop 能表达? → 直接用,不写自定义 CSS
2. 既有共享语义 token(--pt-*)能表达? → 用 var() 引用
3. 需要新语义? → 在 web/styles.css 增加共享 token(派生色用 color-mix)
4. 应用局部别名? → 应用根类内声明,指向 1-3 层的 token
5. 以上皆否 → 回到 ② 补规范,不允许写字面量
```

其余生成期约束(命名空间、骨架、次窗条件渲染等)以 design-guide §1–§7 为准;
新应用以 `web/apps/layout` 骨架为底起步,不从抄旧应用开始。

## ④ 自检 —— 机检 + 走查表

改动完成后立即执行,全部通过才算写完:

- `pnpm check:style` 违规清零(或确认为脚本头白名单例外并说明理由);
- `pnpm typecheck` 与 `pnpm build` 通过;
- **走查表**(机检覆盖不到的项,逐条过):
  - [ ] 1px 结构线全部是独立 box 的 border,无 box-shadow 画线;
  - [ ] 无 hover 态,瞬时按下有 `:active` 反馈,锁存开关用 `aria-pressed`;
  - [ ] 焦点环 `:focus-visible` 2px `var(--color-outline)`;
  - [ ] 可见文本 ≥ 12px,未用 `--ui-font-size-small`;
  - [ ] canvas 整设备像素绘制;DPR 1 / 1.25 / 1.5 / 2 下无模糊错位;
  - [ ] `prefers-reduced-motion: reduce` 下动画关闭;
  - [ ] 次窗条件渲染 `{open && <ClassicyWindow/>}`,内容区滚动无双滚动条（列表用 `ClassicyScrollArea`,不直接用 `overflow-y: auto` 画浏览器滚动条）;
  - [ ] 单行工具栏 / 详情工具行外高 33px、状态栏外高 15px(按钮 `margin` 归零后纵向 `padding: 6px` 未被省掉);
  - [ ] 工具栏内 `ClassicyPopUpMenu` / `ClassicyInput` 用外层定宽 `pt-*` 槽位包裹且带组件内建 label,没有撑满整行或游离标签;
  - [ ] 同行按钮、下拉框、输入框、色板高度一致(20px)且垂直中心重合;自定义按钮显式设了 `font-size: var(--ui-font-size)`;
  - [ ] 工具栏底色统一 chrome 色(`--color-system-02`),未把工具栏刷成业务纸色或选中高亮色;窗口 `minimumSize` 下工具栏不换行。

## ⑤ 验收 —— 完成定义

- 视觉回归基建建成后:每个被改的应用窗口在 ≥2 个主题 × DPR 四档下截图,
  与基线对比 AE=0(手法参照 `docs/classicy-agent-reference/reference/15-visual-parity-checks.md`:
  固定时钟、暂停动画、`--disable-gpu --disable-lcd-text`、fresh context);
- 建成前的替代:人工按走查表在两种主题下各过一遍,截图贴进 PR;
- review 以「UI 变更说明 + 走查表」为验收单,不凭印象。

## 持续演进

1. **走查表逐步机检化**:走查表里可自动化的项(如检测 `aria-pressed` 缺失、
   `box-shadow` 画结构线)持续迁入 `scripts/lint-style.mjs`,人只看机器看不了的;
2. **存量消化**:当前 86 处存量违规按 finder → 字号类 → `!important` 分析 →
   camera 的顺序清零,清完后再把 `check:style` 挂进 `.githooks/pre-commit`;
3. **新违规模式 → 加规则**:review 中发现的新漂移模式,先补 design-guide 条目,
   再落成机检规则或走查表项,不靠口头约定;
4. **例外显式化**:任何绕过规范的例外(画面内容色、桌面外无主题)必须落在
   `lint-style.mjs` 白名单并写明理由,代码里不留「自定约定」。
