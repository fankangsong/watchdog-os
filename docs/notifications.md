# 桌面通知与提醒（Notifications & Reminders）设计说明

## UI 变更说明（docs/ui-design-process.md ① 定型）

- **改动类型**：B（组装既有 Classicy 组件：`ClassicyMenuBarExtension`、`ClassicyAlert`、`ClassicyApp`、`ClassicyWindow`、`ClassicyScrollArea`、`ClassicyButton`、`ClassicyCheckbox`、`ClassicyToggleButton`、`ClassicyInput`、`ClassicyPopUpMenu`、`ClassicyControlGroup`、`ClassicyControlGroupStack`、`ClassicyControlGroupFormRow`、`ClassicyForm`、`useClassicyAboutMenu`、`useClassicyHelpMenu`）+ C（新增 `pt-ntf-*` / `pt-ntf-toast-*` 内容区样式与非模态 Toast 层）。
- **改动范围**：
  - 菜单栏铃铛与未读数字角标（`ClassicyMenuBarExtension`，Desktop 与 Mobile 两壳均挂载）：点击在铃铛下方下拉原生 `menuItems` 通知清单（`buildNotificationMenuItems`）；
  - 底部 Control Strip 铃铛模块（`registerClassicyControlStripModule`，`id: 'wd-notifications-bell'`，order 40，绑定常驻宿主 `notify-host.app`）：点击在 Control Strip 上方弹出同一份通知清单；有未读时模块图标右上角带像素提示点；
  - 右上角非模态 Toast 层（最多 3 条 + 溢出计数卡，带 `Open` / `Snooze` / 关闭）；
  - 到点提醒串行 `ClassicyAlert` 队列（`Snooze 10 Minutes` / `Open` / `Dismiss`）；
  - 通知中心普通窗口（Notifications 列表 / Reminders 列表切换、过滤、标已读、Snooze、启停与删除提醒）；
  - 提醒新建/编辑窗口（一次性时间或 Cron + 时区 + 下次 3 次触发预览、声音开关）；
  - 通知设置独立窗口（入口在应用首菜单 `Settings…`（⌘,，位于 About 与 Quit 之间）与主窗口工具栏 `Settings…` 按钮；
    窗口内部用 `ClassicyTabs` 分 General / Do Not Disturb / Notification Center / Gmail 四页签切换，
    草稿跨页签保留，校验或保存报错自动跳到出错字段所在页签；只打开设置窗时不连带打开主窗口）。
  - `Sources` 改名 `Notification Center` + 三列 Grid（本轮追加，B/C 类）：
    `Notification Center` 页签（`settingsTabs.ts` 的 id 为 `notificationCenter`，字段映射同步更新）；
    桌面初始宽度由 540 调整为 `[680, 0]`（移动端仍为 `['94%', 0]`）；
    页内用自有 `.pt-ntf-nc-grid` 容器与 `.pt-ntf-nc-row` 行（CSS Grid 三列：`minmax(0, 1fr) minmax(0, 240px) auto`）列出各应用通知来源，
    三列依次为「标题和描述（`.pt-ntf-nc-title` + `.pt-ntf-nc-desc`）｜来源配置（阈值 / 冷却 / 恢复等 `ClassicyInput` 或 `ClassicyCheckbox`）｜开关（右侧 `Off` / `On` 双按钮 + 红/绿状态灯）」。
    页内保留 System Monitor、Certificates、Scheduled Reminders、Schedule Task、Shortcuts 五行来源开关（列 2 分别放 CPU/MEM/Disk/Samples 阈值与冷却/恢复、Warn Days / Critical Days / Check Interval / 冷却 / 恢复、Missed Grace 输入框、以及 Schedule/Shortcuts 的 Gmail 勾选）；
    Certificates 行的到期预警天数与检查间隔来自 `apps.certs`（`warnDays` / `criticalDays` / `intervalMs`），由通知设置页统一读取并随保存写回 certs 配置，Certificates 应用自身设置中不再重复提供；
    全局总开关、提示音、桌面 Toast 与历史保留归 `General` 页，免打扰开关与时段归 `Do Not Disturb` 页，Gmail 渠道归 `Gmail` 页。
    所有页签共享同一 `draft` 对象，`ClassicyInput` 的 `prefillValue` 在值变化时自动同步；
    校验错误提示与 `role="alert"` 放在该行列 2 的配置控件下方（列 1 保持标题与描述对齐，列 3 开关始终对齐），当前页已展示该字段时不跳页就地提示，否则跳到对应页签（非当前激活页签不渲染 `role="alert"`，避免 ClassicyTabs 隐藏保持挂载的面板被读屏器重复朗读）；
    Notification Center 页所有控件使用独立 `ntf-nc-*` id（与其他页 `ntf-set-*` 不冲突，避免 ClassicyTabs 隐藏面板保持挂载造成重复 id）。
    窄屏 `useLayoutMode() === 'mobile'` 时 `.pt-ntf-nc-row` 退化为单列卡片行（隐藏表头，标题描述 → 配置项目 → 开关右对齐），不覆盖 `.classicy*`。
  - 窄屏标签兜底（本轮追加，B/C 类）：设置窗与提醒表单内的 `LabeledCheckbox` 在 `useViewport().width <= 480` 时
    不传 `label` 给 `ClassicyCheckbox`，改由自有 `.pt-ntf-mobile-check-row` + `<label class="pt-ntf-mobile-label">`
    显示文字；提醒表单的 `ClassicyInput`（`labelTitle`）与 `ClassicyPopUpMenu`（`label`）在同宽度下同样切为自有
    `.pt-ntf-mobile-label` / `.pt-ntf-form-label`，避免 Classicy 的 480px `ControlLabelHolder` 隐藏规则导致无字复选框。
    页签保持 `medium` 档与原生窄屏滚动箭头，不覆盖 `.classicy*`。
  - 移除 `Monitoring` 页签（本轮追加，B 类）：该页全部字段（监控开关、CPU/MEM/Disk 阈值、连续采样、冷却、恢复通知）已完整重复在 `Notification Center` 页的 System Monitor 行中，删除后 `settingsTabs.ts` 页签顺序改为 General / Do Not Disturb / Notification Center / Gmail（下标 0–3），监控字段校验错误统一跳转到 Notification Center 页；共享 `draft`、保存载荷与后端 `apps.notifications.sources.monitor` 配置结构不变。
  - `Notification Center` 开关改为按钮组 + 状态灯（本轮追加，B/C 类）：三列 Grid 最右侧开关列使用 `ClassicyButtonBar`（`mode="radio"` 样式的单选 bevel 按钮组，`bevelWidth="small"`，受控 `value` / `onChangeFunc`，仅当选择变化时才提交），选项为 `Off`（左）/ `On`（右），替代原先的单个 `ClassicyToggleButton` / 大尺寸 `ClassicyButton`，按钮宽度更紧凑；键盘方向键 / 单一 Tab 停靠与选中态由 `ClassicyButtonBar` 原生处理。
    按钮组容器 `.pt-ntf-nc-switch` 设 `id={switchId}`，`ClassicyButtonBar` 的 `label` 取来源名 `switchLabel`（`aria-label`）。
    按钮右侧放状态灯：自有 `.pt-ntf-nc-lamp` 圆形灯（10×10、`border-radius: 50%`、独立 1px 边框），关闭为红色（`--pt-ntf-lamp-off` → `--color-error`），开启为绿色（`--pt-ntf-lamp-on` → `--color-theme-06`，因 Platinum 主题该 token 实为深蓝，开启态用 `filter: hue-rotate(-120deg) brightness(2)` 映射为亮绿色，保持零颜色字面量），由 `data-state="on|off"` 切换；`aria-hidden="true"`（状态由按钮组选中态表达）。
    新增布局类 `.pt-ntf-nc-switch-bar { flex-wrap: nowrap }`，`.pt-ntf-nc-switch` 为 flex 居中右对齐、gap 8px、`min-width: 96px`；窄屏仍右对齐并占满整行。不新增颜色 / 字号字面量、不覆盖 `.classicy*`；交互态：按钮沿用 ClassicyBevelButton 原生焦点环 / `:active` / `disabled`（保存中禁用），键盘方向键、Home/End 原生切换。
  - 设置页职责收敛（本轮追加，B/C 类）：`Notification Center` 页只保留「开启应用 / 配置应用的通知」，即 System Monitor、Certificates、Scheduled Reminders、Schedule Task、Shortcuts 五行来源开关与来源参数；删除页内重复的 `Enable Notifications` 总开关行（含 `Open Notification Center` 入口按钮，通知中心仍可从铃铛下拉 / 主窗口 / 菜单进入）以及 `Play Sound`、`Desktop Toasts`、`Do Not Disturb` 三行投递行为项。
    全局总开关 `enabled`、提示音 `sound`、桌面 Toast `toastEnabled` / `toastDurationMs`、历史保留 `retentionDays` / `historyLimit` 只归属 `General` 页；免打扰 `dndEnabled` / `dndStart` / `dndEnd` 只归属 `Do Not Disturb` 页；`missedGraceMinutes` 作为 Scheduled Reminders 的来源参数只保留在 Notification Center 页的 Scheduled Reminders 行（从 Do Not Disturb 页移除）。
    `settingsTabs.ts` 字段集合同步收缩（General / DND / Notification Center / Gmail 各字段只映射到一个页签），校验错误按所属页签跳转；移除不再使用的 `.pt-ntf-nc-action` 样式，不新增 token。
  - Gmail 邮件通知（本轮追加，B/C 类）：设置窗新增 `Gmail` 页签（`settingsTabs.ts` 的 id 为 `gmail`，字段映射 `gmail.enabled` / `gmail.address` / `gmail.appPassword` / `gmail.to` / `gmail.minLevel` 同步加入），采用与 General 页相同的 `.pt-ntf-set-page`「左标签列 + 控件列」表单行：
    包含总开关、Gmail 地址（`ClassicyInput type="email"`）、应用专用密码（`ClassicyInput type="password"` + `analyticsPrivate`，已保存时占位 `Stored — leave blank to keep`，可勾选 `Clear Stored App Password`）、收件地址（留空 = 发给自己）、最低级别（`ClassicyPopUpMenu`：Info (All) / Success and Above / Warning and Above / Critical Only）与 `Send Test Email` 按钮（提示使用已保存配置）。
    按应用（通知来源）控制是否发邮件：`Notification Center` 页每行（System Monitor / Certificates / Scheduled Reminders / Schedule Task / Shortcuts）配置列各有一个 `LabeledCheckbox` `Gmail Alerts`（id `ntf-nc-gmail-*`，未开启 `gmail.enabled` 时禁用，错误字段 `gmail.sources.*` 归属 Notification Center 页），对应 `apps.notifications.gmail.sources.{monitor,certs,reminders,schedule,shortcuts}`；`Send Test Email` 不要求 `gmail.enabled=true` 与来源勾选。
    新增布局类 `.pt-ntf-set-control-md`（宽 100%、上限 340px）与 `.pt-ntf-set-test-row`（按钮 `margin: 0`），不新增颜色 / 字号字面量、不覆盖 `.classicy*`；
    交互态：密码框与清除复选框原生禁用态、清除密码锁存后禁用新密码输入、测试按钮发送中 `disabled` 且文案切 `Sending…`、测试结果成功 `role="status"` / 失败 `role="alert"`（字段错误同步回填到对应控件下方）。
  - 通知配置去应用化（本轮追加，B/C 类）：Schedule 与 Shortcuts 应用内不再有任何通知配置（`TaskFormDialog` / `ShortcutFormDialog` 无 notify 复选框，`ScheduleList` 无 `· Notify` 标识，`shortcuts.json` 不存 notify 字段）；通知开关统一放到 `Notification Center` 页新增的 `Schedule Task` / `Shortcuts` 两行（`sources.schedule.enabled` / `sources.shortcuts.enabled` + `Gmail Alerts`）。Certificates 应用设置移除 `Warn Days` / `Critical Days` / `Interval (ms)` 三项，迁移到 `Notification Center` 的 Certificates 行（`ntf-nc-warn-days` / `ntf-nc-critical-days` / `ntf-nc-certs-interval`），保存通知设置时同步 `PUT /api/config/apps/certs`。全部复用既有 `renderMiniInput` / `LabeledCheckbox` / `renderNcRow` 样式，不新增 CSS / token / 交互态。
- **复用组件与参考实现**：
  - 骨架 / 工具栏 / 状态栏 / `appMenu`：`web/apps/stickies/components/ManagerWindow.tsx`、`web/apps/shortcuts`；
  - Settings 窗口与字段校验：`web/apps/printer/components/PrinterSettingsWindow.tsx`、`web/ui/SettingsCommon.tsx`；
  - 菜单栏扩展与 Control Strip：`ClassicyMenuBarExtension.d.ts`（只传 `menuItems`，不传打开窗口的 `onClick`，避免双触发）、`ClassicyControlStripRegistry.d.ts`（`menuItems` 函数形式作为 hook 在模块组件内调用，避免重注册导致已打开菜单被重挂载关闭）、`ClassicySoundControlStripModule` / `srv-monitor` 模块注册先例；
  - 下拉通知清单未读标记：`ClassicyMenuItem.mark: 'diamond'`（Classicy Notification Manager 原生 ◆ 记号，`04-11-notifications.md` §4.11；未读项不设 `checked`，因此不会被当成 checkbox 渲染）；
  - 提醒弹窗：`ClassicyAlert.d.ts` 与 `04-06-alerts-and-dialogs.md`（`onClick` 记录选择，`onClose` 统一执行并卸载）；
  - 跨组件打开通道：模块事件 / 回调注册（参考 `web/common/bridges` 桥接思路，避免把 `windowlessMenu` 挂在通知中心导致非本壳菜单污染）。
- **交互态清单**：
  - 铃铛：菜单栏原生 `<button>` 行为，点击展开 / 再点或点外部关闭下拉菜单，键盘 Enter/Space 原生支持；下拉项点击某条通知即标已读并跳转关联应用或提醒（未读 ◆ 标在 mark 列，最多列 8 条，超出提供 `And N More Notifications…`），底部固定 `Open Notification Center` / `New Reminder…` / `Mark All Read` / `Do Not Disturb` / `Settings…`；
  - Control Strip 铃铛：原生 `ClassicyBevelButton` pop-up bevel button，点击在其上方弹出同一份菜单；
  - Toast / 卡片自定义小按钮：无 `:hover`，`:active` 反色，`[aria-pressed="true"]` 锁存态，`:focus-visible` 2px `var(--color-outline)`；
  - 通知列表行：点击选中（1px 边框 + 选中底色），Enter/Space 可选中，`Open` 按钮跳转并标已读；
  - 表单：`ClassicyCheckbox` / `ClassicyInput` / `ClassicyPopUpMenu` 原生焦点与禁用态；错误字段下方 `role="alert"` 红字，保存按钮在非法输入或提交中 `disabled`；
  - 提醒弹窗：`defaultButtonId` 指向 `Dismiss`（`role="cancel"`），回车不误打开其他应用；
  - `prefers-reduced-motion: reduce` 下关闭 Toast 入场过渡。
- **新增 token**：不新增颜色/字体字面量；仅在 `.pt-ntf` 与 `.pt-ntf-toast` 根类内声明指向既有主题变量的局部别名（`--pt-ntf-ink`、`--pt-ntf-muted`、`--pt-ntf-chrome`、`--pt-ntf-canvas`、`--pt-ntf-focus`、`--pt-ntf-sel` 等）。

## 架构与边界

- **新应用接入指南**：后续给其他应用加通知或提醒，请先阅读 **[`docs/notification-integration.md`](./notification-integration.md)**（按场景选接入方式、`NotificationRecord` 字段与投递行为速查、REST/SSE 接口表、后端与前端接入示例，以及扩展跳转白名单、来源开关、`NotificationSource` 的完整改动清单）。
- **配置**：`config.yaml` 的 `apps.notifications` 只存策略（开关、提示音、Toast 时长、免打扰时段、宽限期、保留天数/上限、监控/证书/提醒来源参数、Gmail 邮件渠道参数），通过 `GET/PUT /api/config/apps/notifications` 读写并热生效。
- **通知设置页职责划分**：设置窗各页签职责不重叠，所有控件读写同一配置草稿、保存后热生效：
  - `General`：全局总开关 `enabled`、提示音 `sound`、桌面 Toast `toastEnabled` / `toastDurationMs`、历史保留 `retentionDays` / `historyLimit`；
  - `Do Not Disturb`：免打扰开关 `dndEnabled` 与起止时段 `dndStart` / `dndEnd`；
  - `Notification Center`：只列应用通知来源的三列 Grid（标题和描述 / 来源配置 / 开关）——System Monitor `sources.monitor.*`、Certificates `sources.certs.*`（含来自 `apps.certs` 的 `warnDays` / `criticalDays` / `intervalMs`）、Scheduled Reminders `sources.reminders.enabled` 与其宽限期 `missedGraceMinutes`、Schedule Task `sources.schedule.enabled`、Shortcuts `sources.shortcuts.enabled`；每行配置列含控制该应用是否发邮件的 `Gmail Alerts` 复选框（`gmail.sources.{monitor,certs,reminders,schedule,shortcuts}`）；
  - `Gmail`：邮件渠道 `apps.notifications.gmail` 的全局与凭据项（`enabled`、`address`、`appPassword`、`to`、`minLevel`）。
- **动态数据**：通知历史、提醒列表与单调递增 `seq` 落盘于 `<WATCHDOG_HOME>/notifications.json`（默认 `~/.watchdog-os/notifications.json`，0600）。服务端调度器与监控/证书规则引擎 7×24 运行，**关闭浏览器也会照常到点触发并落盘未读**。
- **Gmail 邮件通知（可选出站渠道）**：`apps.notifications.gmail` 默认关闭；开启并配置个人 Gmail 地址与 16 位应用专用密码（需先开启 Google 两步验证）后，服务端 `server/lib/emailChannel.ts` 经 `smtp.gmail.com:465`（TLS）直发，零第三方依赖。仅对启动后新产生、级别不低于 `minLevel`、`source !== 'test'` 且对应来源在 `gmail.sources` 中勾选开启（`monitor` / `certs` / `reminders` / `schedule` / `shortcuts`）的通知发信（不重放历史、不受浏览器端 DND / 提示音 / 页面可见性影响）；全局 `notifications.enabled=false` 时停止发信。内存队列串行发送（队列上限 50，每分钟最多 10 封），发送失败只打 `[gmail]` warn 日志且绝不会反向创建通知；`appPassword` 仅存 `config.yaml`（0600）、API 脱敏且不写日志。设置页 `Gmail` 页的 `Send Test Email` 调用 `POST /api/notifications/email/test`（使用已保存配置，不要求 `gmail.enabled=true`）。
- **任务执行通知（Schedule / Shortcuts，`source: 'schedule'` / `'shortcuts'`）**：
  - **Schedule**：应用内无逐任务配置；所有托管任务统一由 hook 包装（crontab 块元数据保存原始 command，块内仍显示原始 command），crontab 行调用 `<WATCHDOG_HOME>/schedule-hook.sh`；cron 每次执行后 hook 把 stdout/stderr 写入 `<WATCHDOG_HOME>/schedule-runs` 并把退出码 / 起止时间原子写成 `.ready`（hook 与 spool 目录按 0700 生成）。服务端每 2s 扫描 spool，消费 `.ready`/`.out`；仅当全局 `notifications.enabled` 与 `sources.schedule.enabled` 同时开启时生成 `source: 'schedule'` 通知：退出码 0 为 `success` 标题 `Schedule Task Succeeded: <name>`，非 0 为 `warning` 标题 `Schedule Task Failed: <name>`，正文含任务名/ID、结果、退出码、起止时间、耗时与输出尾部（≤1400 字符，正文上限 4000）。来源关闭或全局关闭时仍消费文件但不落通知。服务启动时 `migrateScheduleTaskHooks()` 会把旧版未包装的托管任务就地重写为 hook 包装（无托管任务时不写 crontab）。
  - **Shortcuts**：应用内无逐项配置；服务端每 2s 扫描所有快捷指令的运行记录，仅当全局 `notifications.enabled` 与 `sources.shortcuts.enabled` 同时开启时，每次运行结束（`succeeded` 为 `success`，`failed` / `stopped` / `interrupted` / `lost` 为 `warning`）生成一条 `source: 'shortcuts'` 通知，标题 `Shortcut Succeeded: <name>` 或 `Shortcut <Status>: <name>`，正文含快捷指令名、Run ID、前台/后台模式、结果、退出码、信号、起止时间、耗时、脚本路径与日志尾部（≤1400 字节，正文上限 4000）。启动时已有终态运行只建立基线不补发历史，运行中的任务完成后正常通知；来源关闭期间完成的运行记为已见，重新开启不补发历史。
  - 两类通知受全局 `notifications.enabled`、对应 `sources.<schedule|shortcuts>.enabled`、Gmail 级别阈值与 `gmail.sources.{schedule,shortcuts}` 约束。
- **不做的事**：不接 Web Push、不调 `Notification.requestPermission`、不做浏览器关闭后的系统级推送（Gmail 邮件是默认关闭的用户自选服务端出站渠道，不是浏览器推送）；Toast 与提醒弹窗只在已登录的桌面会话内呈现。
- **呈现规则**：
  - 首次拉取历史只恢复未读角标，绝不重播历史 Toast 或提示音；仅对宽限期（默认 10 分钟）内错过且未读的提醒合并补一张汇总卡（关闭即标已读）。
  - 页面切后台（`document.hidden`）时不弹 Toast / 提醒卡、不响铃，只更新角标；切回前台将积压项合并为一张汇总提醒卡呈现。
  - 免打扰（DND，按浏览器本地时间，支持跨夜如 `22:00`–`07:00`）期间不响铃、不弹普通 Toast 与提醒卡，只累计未读；`critical` 级别不受 DND 静默限制（也不自动消失）。
  - 普通通知 Snooze 通过 `POST /api/reminders/snooze` 创建 N 分钟后的单次提醒实现，避免前端本地定时器随刷新丢失。
