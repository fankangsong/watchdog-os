# 应用通知与提醒接入指南（Notification Integration Guide）

> 面向后续开发新应用 / 给既有应用加通知提醒的开发者与 AI 编码代理。
> 本文只描述**当前代码库已实现**的能力，并单独列出「需要扩展框架后才能解锁」的改造清单。
> 底层架构、UI 规范和免打扰/投递规则细节见 `docs/notifications.md` 与 `docs/design-guide.md` §17。

## 1. 先看结论：按场景选接入方式

桌面通知的**唯一可信数据源在服务端**：所有通知先写入 `<WATCHDOG_HOME>/notifications.json`（原子写、0600），再通过 SSE `/api/notifications/stream` 推送给在线桌面。

**铁律：**

- **禁止**各应用前端直接弹 `alert()` / 自建 DOM Toast / 直接调 `web/common/notificationDelivery.ts` 来「发通知」——那样不落盘、不进铃铛下拉清单、不跨标签页同步，也不受全局免打扰约束。
- **禁止**前端直接 `setTimeout` 定时提醒——刷新页面或关闭浏览器后就丢了。定时/周期提醒一律交给服务端提醒调度器。
- **禁止**把 Web Push、`Notification.requestPermission` 或关闭浏览器后的系统级推送接进来——本项目明确不做（通知只在已登录桌面会话内呈现）。

| 你的场景 | 现在就能用的接入方式 | 是否需要改框架代码 |
| --- | --- | --- |
| 后端任务完成/失败、定时任务结果、打印异常等**即时事件** | 后端调用 `createNotification()` | 否 |
| 周期性检查（监控阈值、证书到期、磁盘空间等）持续异常/恢复告警 | 规则引擎模式（参考 `server/lib/notificationRules.ts`） | 否（新增规则模块） |
| 到点提醒、一次性延时提醒、Cron 周期提醒（关浏览器也执行） | 后端 `createReminderRecord()` + `kickReminderScheduler()`，或 HTTP `POST /api/reminders` | 否 |
| 前端用户操作后需要 Snooze / 延时提醒（如「10 分钟后提醒我处理这个文件」） | 前端调用现成的 `snoozeReminderApi()` 或 `createReminderApi()` | 否 |
| **前端业务完成后希望立刻产生一条普通 Toast 通知**（非提醒卡） | 现无公开 `POST /api/notifications` 创建接口 | **是**（见 §6.1，改动很小） |
| 把通知额外同步到个人 Gmail 邮箱 | 让用户在通知设置 `Gmail` 页配置 Gmail 地址与 16 位应用专用密码（可选最低级别 / 收件人），并在 Notification Center 各应用行勾选 `Gmail Alerts`（含 Schedule Task / Shortcuts） | 否（服务端渠道自动生效，见 §2.3） |
| Schedule 定时任务每次执行后发执行记录通知 | 在 Notification Center 设置页开启 `Schedule Task` 来源开关（无需逐任务配置） | 否（服务端 hook + spool 扫描，见 §2.4） |
| Shortcuts 快捷指令每次运行结束后发结果通知 | 在 Notification Center 设置页开启 `Shortcuts` 来源开关 | 否（服务端扫描运行记录，见 §2.4） |
| 让自己的应用出现在「点击通知后打开」的白名单里 | 扩展 `NOTIFICATION_ACTION_APP_IDS`（前后端各一处） | **是**（见 §6.2） |
| 在设置窗 `Notification Center` 页拥有自己的独立开关 | 扩展 `apps.notifications.sources.<yourApp>` | **是**（见 §6.3） |
| 通知卡片/铃铛清单里显示自定义来源名（而不是 `System`） | 扩展 `NotificationSource` 与标签映射 | **是**（见 §6.4） |

---

## 2. 核心类型与行为速查

定义文件（前后端镜像，改动必须同步两边）：

- 服务端：`server/lib/notificationTypes.ts`
- 前端：`web/apps/notifications/types.ts`

### 2.1 `NotificationRecord` 关键字段

| 字段 | 类型 / 取值 | 说明 |
| --- | --- | --- |
| `source` | `'monitor' \| 'certs' \| 'reminder' \| 'system' \| 'test'` | **严格枚举**，不在列表内的值会被 `pushNotificationSilent` 回退成 `'system'`。非 `reminder` 走 Toast；`reminder` 走 `ClassicyAlert` 提醒卡 |
| `level` | `'info' \| 'success' \| 'warning' \| 'critical'` | 默认 `'info'`。`'critical'` 不受免打扰（DND）与 `toastEnabled=false` 限制、**DND 下也仍响铃**（除非 `silent=true` 或全局静音），且 **Toast 永不自动消失**，仅限真正紧急的故障使用 |
| `title` | `string`（≤200 字符） | 空字符串会回退为 `'Notification'`，自动截断到 200 字符 |
| `body` | `string`（≤4000 字符） | 自动截断到 4000 字符；提醒卡的 `message` 会展示它 |
| `dedupeKey` | `string`（≤200 字符，可选） | **仅作标签持久化，store 不做自动去重拦截**。防重复刷屏由调用方/规则引擎自己负责 |
| `silent` | `boolean`（可选） | `true` 时仍可弹 Toast / 提醒卡，但不播放提示音 |
| `missed` | `boolean`（可选） | 标记为补触发的错过提醒：不会单独弹卡，归入宽限期/后台汇总卡（普通告警不要设 `true`，否则前台不会单独弹） |
| `reminderId` | `string`（须匹配 `^[A-Za-z0-9_-]{1,80}$`，可选） | 关联提醒 id；点击通知且无外部跳转 action 时，会跳到通知中心 `Reminders` 页并高亮该提醒 |
| `action` | `{ kind: 'open-app', appId, windowId? }`（可选） | 点击通知 / Toast Open / 提醒 Open 时打开目标应用；`appId` 必须在白名单内，否则 `sanitizeAction` 会静默丢弃整个 `action` |

> **跳转优先级**（`web/desktop/NotificationHost.tsx` 的 `openItemTarget` 与通知中心窗口一致）：
> `action.appId` 存在且不是通知中心自身且目标 app 在当前壳已挂载 → 打开目标 app（若有 `windowId` 且存在于该 app 的 store 记录中，一并打开并聚焦该窗口）；
> 否则若有 `reminderId` → 打开通知中心 `Reminders` 并高亮；否则若 `source === 'reminder'` → 打开 `Reminders`；否则打开 `Notifications` 列表。

### 2.2 前端投递行为（`web/common/notificationDelivery.ts`）

这些规则由常驻桌面宿主 `NotificationHost` 统一执行，**接入方不需要自己处理**：

| 条件 | 非 `reminder` 来源 | `source === 'reminder'` |
| --- | --- | --- |
| 正常前台 + 非 DND | Toast（受 `toastEnabled` 控制，`critical` 例外强制弹）；时长 `toastDurationMs`（`critical` 永不自动关） | 串行 `ClassicyAlert` 提醒卡（`Snooze 10 Minutes` / `Open` / `Dismiss`） |
| 提示音 | `level === 'success'` 不响铃；其余在 `cfg.sound && !item.silent` 且音频已解锁时播放系统提示音 | 在 `cfg.sound && !item.silent` 时播放 |
| 页面切后台（`document.hidden`） | 不响铃不弹窗，累计到 `pendingBackground`，切回前台合并为一张汇总卡 | 同左（合并为汇总卡） |
| DND 期间（手动开关或 `dndStart`–`dndEnd` 时段） | 普通级别暂存到 DND 结束合并补呈；**`critical` 仍然弹 Toast、仍按 `canSound` 播放提示音且不自动消失**（以 `notificationDelivery.ts` 代码为准；若希望 DND 下连 critical 都静音，调用方设 `silent: true`） | `critical` 弹提醒卡并按 `canSound` 响铃，普通级别 DND 结束后补呈 |
| 首次进入桌面 / 刷新页面（`baseline`） | **绝不重播历史 Toast 和提示音**，只恢复未读角标 | 仅 `missed === true` 且距 `createdAt` 在 `missedGraceMinutes` 内的未读项合并成一张补触发汇总卡 |
| 断线重连追赶（`catchup`） | 合并为一张后台汇总卡（不逐条刷屏） | 同左 |

---

### 2.3 Gmail 邮件渠道（可选出站，服务端）

- **配置**：`apps.notifications.gmail`（`enabled` / `address` / `appPassword` / `to` / `minLevel` / `sources.{monitor,certs,reminders,schedule,shortcuts}`）。`appPassword` 是 16 位 Google 应用专用密码（需两步验证，保存时忽略展示空格），仅存 `config.yaml`（0600），API 脱敏为 `secrets['gmail.appPassword']`；`to` 留空发给自己；`sources` 控制各应用来源是否发邮件（默认全部开启，UI 复选框位于 Notification Center 页对应来源行）。全局设置在通知设置窗 `Gmail` 页签（含 `Send Test Email` 按钮，调用 `POST /api/notifications/email/test`，使用已保存配置）。
- **行为**：`server/lib/emailChannel.ts` 订阅服务端新通知事件（不重放历史），仅当全局 `notifications.enabled` 与 `gmail.enabled` 同时为真、`source !== 'test'`、对应 `gmail.sources.<source>` 未关闭、`level >= minLevel` 且地址/密码合法时，经 `smtp.gmail.com:465`（TLS，零第三方依赖）串行发送；不受前端 DND / 提示音 / 页面可见性影响。内存队列上限 50、每分钟最多 10 封，失败只打 `[gmail]` warn 日志，绝不反向创建通知。
- **生产方无需改动**：沿用 `createNotification()`、提醒调度器或规则引擎产生的通知会自动按上述策略进入 Gmail 渠道；**不要**在业务代码里自行发邮件或绕开 store。

### 2.4 任务执行通知（Schedule / Shortcuts，`source: 'schedule'` / `'shortcuts'`）

- **统一开关**：两类通知不再在应用内逐项配置，开关位于通知设置 `Notification Center` 页的 `Schedule Task` / `Shortcuts` 行（`apps.notifications.sources.schedule.enabled` / `sources.shortcuts.enabled`，默认 `true`，各自带 `Gmail Alerts` 勾选 `gmail.sources.{schedule,shortcuts}`）。应用表单中无 checkbox，存储中无 notify 字段。
- **Schedule**：所有托管 crontab 任务统一由 `<WATCHDOG_HOME>/schedule-hook.sh` 包装执行，输出与退出码写入 `<WATCHDOG_HOME>/schedule-runs`，`server/lib/scheduleNotify.ts` 每 2s 扫描；仅当全局通知与 `sources.schedule.enabled` 同时开启时生成 `source: 'schedule'` 通知（成功 `success` / 失败 `warning`，正文含退出码、耗时、输出尾部），关闭时仍消费 spool 文件但不落通知。任务原始 `command` 保存在托管块元数据中，UI 与 API 仍读写原始命令。服务启动时会把旧版未包装的托管任务迁移为 hook 包装；非 Linux 不支持 Schedule。
- **Shortcuts**：`server/lib/shortcutNotify.ts` 每 2s 扫描所有快捷指令的运行记录，仅当全局通知与 `sources.shortcuts.enabled` 同时开启时在运行结束后生成 `source: 'shortcuts'` 通知（成功 `success` / 其它状态 `warning`，正文含结果、退出码、耗时与日志尾部）；启动时已有终态运行只建基线不补发历史，来源关闭期间完成的运行记为已见，重新开启不补发历史。
- 两类通知都会进入通知中心与 SSE，并像其它来源一样按级别与 `gmail.sources` 参与 Gmail 渠道（默认 `minLevel=warning` 时只外发失败结果，`Success and Above` 才包含成功结果）。

---

## 3. 方式一：后端即时通知（推荐，改动最小）

适用于：后端接口执行耗时操作完成/失败、后台任务结束、设备离线/恢复、打印机异常等。

### 3.1 调用 `createNotification()`

在 `server/api/<yourApp>.ts` 或 `server/lib/<yourService>.ts` 中：

```ts
import { createNotification, getNotificationPolicy } from '../lib/notificationStore';

export async function notifyJobFinished(jobName: string, ok: boolean, detail: string): Promise<void> {
  // 注意：createNotification() 本身不检查任何 apps.notifications 开关！
  // 生产方必须先读 getNotificationPolicy() 自行判断。
  const policy = getNotificationPolicy();
  if (!policy.enabled) return;

  const input: Parameters<typeof createNotification>[0] = {
    source: 'system',
    level: ok ? 'success' : 'warning',
    title: ok ? 'Job Completed' : 'Job Failed',
    body: `${jobName}: ${detail}`.slice(0, 4000),
    dedupeKey: `job:${jobName}`, // 只是记录标签，不会自动拦截重复调用
    action: {
      kind: 'open-app',
      appId: 'srv-monitor.app', // 必须在 NOTIFICATION_ACTION_APP_IDS 白名单内
    },
  };

  // level === 'success' 时前端本来就不响铃；DND 时非 critical 前端会暂存不立即弹，
  // 这里对不希望发声的告警也可以显式 silent = true
  if (policy.dndEnabled) {
    input.silent = true;
  }

  await createNotification(input);
}
```

**要点：**

1. `createNotification()` 返回 `Promise<NotificationRecord>`，内部走串行 `mutateChain` + 原子写盘，**落盘成功后**才发 SSE 事件。如果写盘抛错，reject 的就是错误——后台任务里建议 `try/catch` 包住并打 `[warn]` 日志，不要让「发通知失败」把主业务拖崩：
   ```ts
   await createNotification(input).catch((e: unknown) => {
     console.warn('[your-app] 写通知失败:', e instanceof Error ? e.message : String(e));
   });
   ```
2. **防刷屏由你负责**：同一次状态持续异常时不要每次轮询都 `createNotification`。参考 `server/lib/notificationRules.ts` 的做法：维护内存状态（`active` / `alerted` / `lastAlertAt` / 上次 `collectedAt`），首次采样只建基线、连续 N 次满足条件才发、冷却期内不重发、恢复时（可选）发 `success` 通知。
3. **异步轮询模块生命周期**：如果新增常驻轮询器，参考 `server/lib/notificationServices.ts` 的 `startNotificationServices()` / `stopNotificationServices()` 接入服务启停（现有通知服务在 `server/runtime.ts` 启动、`server/index.ts` 关闭时停止），定时器注意清理，不要阻碍进程退出。

---

## 4. 方式二：定时 / 周期提醒（服务端调度，关浏览器也执行）

适用于：定时喝水提醒、报表生成提醒、周期性巡检提醒、用户设定的闹钟。

提醒落盘在 `<WATCHDOG_HOME>/notifications.json` 的 `reminders` 数组里，由 `server/lib/notificationScheduler.ts` 统一调度（支持 `once` 和 5 段 `cron` + IANA `timeZone`）。

### 4.1 后端直接调用

```ts
import {
  createReminderRecord,
  validateReminderCreateInput,
} from '../lib/notificationStore';
import { kickReminderScheduler } from '../lib/notificationScheduler';

const now = Date.now();
const input = validateReminderCreateInput({
  kind: 'once',                 // 'once' 或 'cron'
  title: 'Check Backup Result',
  note: 'Verify nightly backup log.',
  dueAt: now + 30 * 60_000,     // kind='once' 必填，整数 epoch ms，必须 > now
  // kind='cron' 时传 cron: '0 9 * * *'（5 段，不支持 @reboot），不要传 dueAt
  timeZone: 'Asia/Shanghai',     // 合法 IANA 时区，省略则取服务器本地时区
  enabled: true,                // 默认 true
  sound: true,                  // 默认 true；false 时产生通知带 silent=true
}, now);

const reminder = await createReminderRecord(input); // 上限 MAX_REMINDERS = 200，超限抛 NotificationFieldError('limit', ...)
kickReminderScheduler(); // 立即唤醒调度器重排，不必等 ≤5s 周期校准
```

调度触发时自动调用 `buildReminderNotification()` 生成 `source: 'reminder'`、`action.appId: 'srv-notifications.app'` 的通知，并通过 `applyReminderBatch()` **在一次原子写盘内**推进 `nextFireAt`/`completedAt` 和写入通知，保证崩溃重启不丢提醒、不重复触发。

**排期与错过宽限语义（`notificationScheduler.ts`）：**

- 准点容忍窗口为 30 秒（正常轮询抖动不标 `missed`）。
- 延迟超过 30 秒但在 `apps.notifications.missedGraceMinutes`（默认 10 分钟）内：补触发一次，通知标 `missed: true`（前端合并成汇总卡展示，不单独弹窗）。
- 超出宽限期：`once` 直接标 `completedAt` 且 `enabled=false`，不补通知；`cron` 推进到下一个未来时刻（积压多周期只补宽限内最近一次）。
- 全局 `notifications.enabled=false` 或 `sources.reminders.enabled=false` 时**暂停推进** `nextFireAt`，重新开启后按上述宽限规则处理（宽限期字段正是设置窗 `Notification Center` 页 Scheduled Reminders 行里的 `Missed Grace (min)`）。

### 4.2 HTTP REST 接口（前端或外部脚本调用）

所有接口都要求：

- 挂在 `BASE` 前缀下（例如 `BASE` 为 `/tkp/` 时路径是 `/tkp/api/reminders`；**前端代码里一律写相对路径 `./api/reminders`**，不要写死 `/api/...`）。
- 携带 HttpOnly 会话 Cookie（浏览器同源 `fetch` 自动携带）。**禁止**自己加 `Authorization` 或 `x-auth-token` 头。
- `POST` / `PATCH` / `DELETE` 会经过 `setupSameOrigin` 同源检查（浏览器同源请求自动满足；跨站 Origin 返回 `403 { error: 'Origin not allowed' }`）。
- 有 body 的写请求必须带 `Content-Type: application/json`，否则 `415`；body 上限 `64 KB`，超限 `413`；字段非法返回 `400 { error, field }`。
- 未登录返回 `401`（前端封装收到 401 会调 `notifyUnauthorized()` 走统一会话失效流程，**不要**自己调 `/api/logout`）。
- Setup Mode 期间除公开接口外 `/api/*` 由 router 统一拦截返回 `503`（`401` 优先于 `503`）。

| 方法 | 路径（相对 `BASE`） | 请求体 / 参数 | 成功响应 | 说明 |
| --- | --- | --- | --- | --- |
| `GET` | `/api/notifications?limit=&beforeSeq=&unread=1` | `limit` 1–500（默认 100）；`beforeSeq` 分页游标；`unread=1` 只看未读 | `200 { items, unreadCount, latestSeq }` | 按 `seq` 倒序排列 |
| `GET` | `/api/notifications/stream?lastSeq=` | `lastSeq` 非负整数（可选） | SSE `text/event-stream` | 业务帧事件名为默认 `message`（SSE `event: message`），data 为 `NotificationStreamEnvelope`；另有 `hello` 事件与 20s `: ping` 心跳；最多 32 个并发 SSE 连接，超限 `503` |
| `POST` | `/api/notifications/read-all` | 无 | `200 { ok, ids, readAt, unreadCount }` | 全部标已读（幂等） |
| `POST` | `/api/notifications/read` | `{ ids: string[] }`（≤1000 个） | `200 { ok, unreadCount }` | 批量标已读 |
| `POST` | `/api/notifications/:id/read` | 无 | `200 { ok }` | 单条标已读（幂等） |
| `POST` | `/api/notifications/:id/dismiss` | 无 | `200 { ok, unreadCount }` | 单条关闭（`dismissedAt` 置位，从列表与未读中排除，幂等） |
| `POST` | `/api/notifications/email/test` | 无 | `200 { ok: true }` / `400 { error, field }` / `502 { error }` | 用已保存的 Gmail 配置发送测试邮件（不要求 `gmail.enabled=true`，但地址/应用专用密码必须齐全合法） |
| `GET` | `/api/reminders` | — | `200 { items }` | 提醒列表 |
| `POST` | `/api/reminders` | `{ kind, title, note?, dueAt?, cron?, timeZone?, enabled?, sound? }` | `201 { item }` | 新建提醒（`title` 1–200 字符，`note` ≤4000 字符） |
| `POST` | `/api/reminders/preview` | `{ cron, timeZone?, count? }`（`count` 1–10，默认 3） | `200 { runs: string[], timestamps: number[] }` | 预览 cron 未来 N 次触发时间，不落盘 |
| `POST` | `/api/reminders/snooze` | `{ title, note?, delayMinutes? }`（`delayMinutes` 整数 1–1440，默认 10） | `201 { item }` | 创建 N 分钟后的单次提醒（`sound: true`） |
| `PATCH` | `/api/reminders/:id` | 部分字段（`note: null` 可清空备注） | `200 { item }` / `404` | 部分更新提醒，重算 `nextFireAt` |
| `DELETE` | `/api/reminders/:id` | 无 | `200 { ok }` | 删除提醒（幂等） |
| `POST` | `/api/reminders/:id/test` | 无 | `200 { ok, item }` | 立即写一条 `source: 'test'` 的测试通知（不改原提醒排期） |

> **注意**：`id` 参数必须匹配 `^[A-Za-z0-9_-]{1,80}$`，不匹配一律返回 `404`。
> **当前没有 `POST /api/notifications`（直接创建任意通知）**，往 `/api/notifications` 发 `POST` 会返回 `404`。见 §6.1 如何补上。

SSE `NotificationStreamEnvelope` 的 5 种 `type`（见 `notificationTypes.ts`）：

- `{ type: 'upsert', item: NotificationRecord }`
- `{ type: 'read', ids: string[], readAt: number }`
- `{ type: 'dismiss', ids: string[] }`
- `{ type: 'reminder-upsert', reminder: ReminderRecord }`
- `{ type: 'reminder-delete', id: string }`

---

## 5. 方式三：前端应用内接入（现在可用的做法）

### 5.1 订阅与读取通知状态（只读 / 已读管理）

如果你的应用要在自己的窗口里展示「最近通知」或「未读数」，直接读全局单例 `useNotificationCenter()`（`web/common/notificationCenter.ts`），不要自己再开一条 SSE：

```tsx
import { useNotificationCenter, markOneRead } from '../../common/notificationCenter';

export function MyAppNotificationPanel() {
  const { items, unreadCount, connected } = useNotificationCenter();
  const recent = items.slice(0, 10);
  return (
    <ul>
      {recent.map((n) => (
        <li key={n.id} onClick={() => { void markOneRead(n.id); }}>
          {n.title}
        </li>
      ))}
    </ul>
  );
}
```

> **注意**：`requestOpenNotificationCenter()` / `requestOpenNotificationSettings()` / `requestOpenNewReminder()`（同在 `web/common/notificationCenter.ts`）只是「打开通知中心窗口 / 打开设置窗 / 新建提醒窗口」的跨组件请求通道，**不是**发通知接口。
> `NotificationHost` 的 Toast 上自带 `Snooze 10m` 按钮（对 `source !== 'reminder'` 的通知显示），点击后调用 `snoozeItem()` 创建 10 分钟后提醒并标原通知已读，无需接入方开发。

### 5.2 前端调 REST 的封装位置

项目现有的通知 REST 封装在 `web/apps/notifications/api.ts`（内部 `ntfRequest` 统一处理 `401 → notifyUnauthorized()` 和 `NotificationApiError(message, status, field)`）。在其它应用组件中引用时用相对路径（例如从 `web/apps/shortcuts/components/` 引用是 `../../notifications/api`）：

```ts
import {
  createReminderApi,
  snoozeReminderApi,
  testReminderApi,
} from '../../notifications/api';

// 10 分钟后提醒我处理（snoozeReminderApi 直接返回 Promise<ReminderRecord>）
await snoozeReminderApi({ title: 'Review exported file', note: '/home/user/report.pdf', delayMinutes: 10 });

// 新建一次性提醒（createReminderApi 直接返回 Promise<ReminderRecord>）
const reminder = await createReminderApi({
  kind: 'once',
  title: 'Export finished, check output',
  dueAt: Date.now() + 60_000,
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  enabled: true,
  sound: true,
});

// 对已有 reminder.id 立即测试触发（testReminderApi 返回 { ok: true, item: NotificationRecord }，不解包）
const { item: testNotification } = await testReminderApi(reminder.id);
```

如果你要为新接口写前端封装：

1. 放在所属应用目录下（如 `web/apps/<app>/api.ts`）或 `web/api/index.ts`，**URL 一律以 `./api/...` 开头**（自动兼容任意 `basePath`）。
2. 复用 `ntfRequest` 的模式：`fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(...) })`；浏览器自动带 HttpOnly Cookie。
3. `r.status === 401` 时调 `notifyUnauthorized()`（来自 `web/common/session.ts`），然后抛出自己的 `Unauthorized` 错误；**绝不在 401 时 `POST /api/logout`**。

---

## 6. 需要小改框架才能解锁的扩展点（按步骤清单改）

以下 4 项是常见需求，目前框架写死了默认值，按下面清单逐项改即可，**漏一处会出现类型报错、配置被 `warnUnknown` 忽略或 UI 显示不一致**。

### 6.1 新增「前端 / 外部脚本直接创建普通通知」接口（`POST /api/notifications`）

当你需要在「用户点击按钮后立刻弹普通 Toast + 留档」时添加：

1. **`server/api/notifications.ts`**：
   - 在 `p === '/api/notifications'` 分支中保留 `GET`，新增 `POST` 分支（当前代码是 `if (method !== 'GET') return send(res, 404, ...)`，要拆开写）：
     ```ts
     if (p === '/api/notifications') {
       if (method === 'GET') {
         // 原有 GET 分页逻辑原样保留
       } else if (method === 'POST') {
         assertJsonContentType(req, true);
         const body = await parseJsonBody(req);
         // 严格字段校验（失败抛 new NotificationFieldError(field, msg)，外层已统一转 400 { error, field }）：
         // - title: 必填 string，trim 后非空，长度 ≤ MAX_NOTIFICATION_TITLE (200)
         // - body: 可选 string，≤ MAX_NOTIFICATION_BODY (4000)，默认 ''
         // - level: 可选，仅允许 'info' | 'success' | 'warning' | 'critical'（默认 'info'）
         // - source: 对外接口建议直接固定为 'system'（防调用方伪造 monitor/certs/reminder 来源标签）；
         //   如允许自定义须在 NotificationSource 白名单内
         // - dedupeKey: 可选 string ≤ 200
         // - silent: 可选 boolean
         // - action: 若传，kind 必须为 'open-app' 且 appId 在 NOTIFICATION_ACTION_APP_IDS 内
         // 组装 CreateNotificationInput 后调用 createNotification(input)，返回 send(res, 201, { item })
       } else {
         return send(res, 404, { error: 'not found' });
       }
     }
     ```
   - 常量与错误类从 `../lib/notificationTypes` 导入：`MAX_NOTIFICATION_TITLE`、`MAX_NOTIFICATION_BODY`、`NotificationFieldError`、`NOTIFICATION_ACTION_APP_IDS`（`NotificationFieldError` 当前已导入）。
   - `POST /api/notifications` 会自动经过 `notificationsRoute` 开头的 `setupSameOrigin(req)` 检查，且 `server/router.ts` 里 `/api/notifications` 前缀路由**已经**统一过 `checkAuth(req)`——**不需要**改 `router.ts`（只有新开 `/api/` 顶层前缀才需要在 `router.ts` 挂路由和 `checkAuth`）。
   - **开关语义**：建议接口照常落盘，由前端 `notificationDelivery` 按 `enabled` / `toastEnabled` / DND 决定是否弹出（这样用户即使在 DND 中也能在通知中心看到历史）。若你的业务要求「`enabled=false` 时完全不落盘」，在路由里显式检查 `getNotificationPolicy().enabled` 并写明响应约定。
2. **`web/apps/notifications/api.ts`**：新增导出函数 `createNotificationApi(body)`，调用 `ntfRequest<{ item: NotificationRecord }>('./api/notifications', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })`。
3. **测试**：在 `test/test-notifications-api.js` 补用例（未登录 401、跨站 Origin 403、非 JSON 415、非法 `level`/`title` 400 + `field`、合法 201 且 SSE 收到 `upsert`、带 `basePath` 时 201），然后运行：
   ```powershell
   node --no-warnings test/test-notifications-api.js
   ```

### 6.2 让你的应用支持「点击通知打开」（扩展跳转白名单）

当前白名单（`NOTIFICATION_ACTION_APP_IDS`）只有：
`srv-monitor.app`、`srv-certs.app`、`srv-printer.app`、`srv-notifications.app`、`srv-finder.app`、`stickies.app`。

假设你的应用 `ClassicyApp` 的 `id` 是 `my-app.app`：

1. 把 `'my-app.app'` 加进以下两处数组（顺序保持一致）：
   - `server/lib/notificationTypes.ts` 的 `NOTIFICATION_ACTION_APP_IDS`
   - `web/apps/notifications/types.ts` 的 `NOTIFICATION_ACTION_APP_IDS`
2. 确认你的应用 `ClassicyApp` 在桌面壳里**常驻挂载**（挂在 `Desktop.tsx` 的组件树里且进入桌面即挂载，不随窗口关闭而卸载）。因为前端 `openTargetApp()`（`web/apps/notifications/lib.ts`）会检查 `useAppManager.getState().System.Manager.Applications.apps[action.appId]`，**只有 `ClassicyApp` 已挂载注册在 store 里才找得到**；找不到就返回 `false`（Toast/通知列表提示 `Target app is not available in this window`，铃铛菜单则回退打开通知中心）。另外确认它符合 `Desktop.tsx` 的 `resetRestoredDesktopApps()` 约定（进桌面不自动打开窗口，点击通知时才打开）。
3. **若传 `windowId`**：前端会 dispatch `ClassicyWindowOpen` + `ClassicyWindowFocus`，这要求该窗口记录已在 store 中存在。对于**次窗条件渲染**（`{open && <ClassicyWindow … />}`，AGENTS.md 硬约束）的应用，光传 `windowId` 不会触发 React 挂载条件！**正确做法**是在你的应用组件里监听一个打开事件（参考 `web/apps/notifications/index.tsx` 监听 `OPEN_NOTIFICATION_CENTER_EVENT` 后 `setMainOpen(true)`），由事件把内部 `open` state 置 `true`；通知的 `action` 传 `appId`（不带 `windowId` 时 `openTargetApp` 会 dispatch `ClassicyAppOpen`，若你的 app 已像通知中心一样处理外部 Open/自定义事件即可稳定打开主窗口）。
4. 跑 `pnpm typecheck` 并验证 `web/apps/notifications/lib.ts` 的 `openTargetApp`。

### 6.3 在 `Notification Center` 设置页增加你的独立来源开关

目标：在 `config.yaml` 出现 `apps.notifications.sources.<key>.enabled`（及可选参数），并在设置窗 `Notification Center` 页三列 Grid 里多一行开关。

必须同步修改以下 **8 处**（不要漏）：

1. **`server/config.ts`**：
   - `NotificationsConfig` 接口的 `sources` 增加 `<key>: { enabled: boolean; ... }`，同步默认配置工厂（`defaultRawConfig` 或对应默认对象）里的 `sources` 默认值。
   - `normalizeRawConfig` 的 `apps.notifications` 分支（约 1036–1063 行）：
     - `warnUnknown(src, ['monitor', 'certs', 'reminders', '<key>'], 'apps.notifications.sources.')` 白名单加 `'<key>'`（**不加会在每次加载/保存时打 `[warn]` 并被忽略**）；
     - 仿照 `src.reminders` 写 `if (isPlainObject(src.<key>)) { warnUnknown(src.<key>, ['enabled', ...], ...); ... asBool / asInt 校验 ... }`；
     - 运行时配置组装处（约 1278–1284 行的 `sources: { monitor: {...}, certs: {...}, reminders: {...} }`）把 `<key>` 拷进去。
2. **`config.example.yaml`**：在 `apps.notifications.sources` 下新增 `<key>` 段与中文注释（AGENTS.md 要求 `config.example.yaml` 是配置字段唯一模板，新增字段必须同步）。
3. **`server/api/config.ts`**：顶部字段校验 schema 表（约 172 行的 `notifications:` 定义）里 `sources` 对象中加上 `<key>` 的子字段规则（例如 `<key>: { enabled: { kind: 'bool' } }`），否则 `PUT /api/config/apps/notifications` 会返回 `400 field=sources.<key>`。
4. **`web/api/index.ts`**：`NotificationsAppConfig` 接口（约 2631 行）的 `sources` 加上 `<key>` 类型定义。
5. **`web/apps/notifications/components/NotificationSettingsWindow.tsx`**：
   - `NotificationDraft` 增加 `<key>Enabled: boolean`（如有参数再加对应字符串字段）；
   - `DEFAULTS`、`toDraft()`、`handleSubmit()` 本地校验与 `payload.sources` 同步加上；
   - `Notification Center` 页签（仅应用通知来源配置）的 `renderNcRow({...})` 列表加一行（`switchId` 用唯一值 `ntf-nc-<key>-toggle` 作为开关列容器 id，开关由 `renderNcRow` 内的 `ClassicyButtonBar` 统一渲染为 `Off` / `On` 单选按钮组，输入框 `id` 用 `ntf-nc-*`，不要与其他页签的 `ntf-set-*` 重名）；全局投递行为放 `General` / `Do Not Disturb` 页，不要塞进 `Notification Center` 页。
6. **`web/apps/notifications/settingsTabs.ts`**：把新规范字段名加进 `TAB_FIELDS.notificationCenter` 集合，如有 `sources.<key>.*` dotted 写法同步加到 `CANONICAL_FIELD`，保证保存报错时 `tabShowsField` 就地提示不跳错页。
7. **生产方读取开关**：在你发通知前检查 `getNotificationPolicy().sources.<key>.enabled`，规则引擎里同步处理关闭时清理基线/冷却状态。
8. **测试与文档同步**：
   - `test/test-notification-settings-tabs.mjs` 的 `tabShowsField` 断言补新 key；
   - `test/test-app-config-api.js` 补新字段 `PUT` 200 / 非法值 400 用例，并跑 `test/test-yaml-config.mjs`、`test/test-setup-api.js` 确认配置归一与 Setup 引导不受影响；
   - `docs/notifications.md` 的「通知开关集中位置」段落同步更新。

### 6.4 新增 `NotificationSource` 枚举值与专属来源标签

默认 `source: 'system'` 在 Toast 上显示 `System`。如果希望 `source` 直接是你的应用名（例如 `'printer'`）：

1. `server/lib/notificationTypes.ts` 与 `web/apps/notifications/types.ts`：`NotificationSource` 联合类型加 `'<key>'`（两处保持一致）。
2. `server/lib/notificationStore.ts`：顶部 `const SOURCES: readonly NotificationSource[] = [...]` 数组加 `'<key>'`（**不加会被 `isSource()` 静默改写成 `'system'`**）。
3. `web/apps/notifications/lib.ts`：`SOURCE_LABEL`（`Record<NotificationSource, string>`，TS 会强制要求补全 key）加 `'<key>': '<Label>'`。
4. `web/desktop/NotificationHost.tsx`：Toast 底部来源标签目前写的是嵌套三元表达式（`item.source === 'monitor' ? 'System Monitor' : ... : 'System'`），**不读 `SOURCE_LABEL`**！需要在这里加分支，或顺手重构成复用 `SOURCE_LABEL[item.source]`（注意 `test` 在 `SOURCE_LABEL` 是 `'Test'`，在 Toast 当前是 `'Test Reminder'`，统一文案时同步检查测试）。
5. `web/apps/notifications/components/NotificationsCenterWindow.tsx`：检查通知列表里的来源筛选/标签是否硬编码了来源列表，如有则补 `<key>`。

---

## 7. 提交前自测清单

接入或扩展通知后，至少执行：

```powershell
# 1. 类型检查（前后端）
pnpm typecheck

# 2. 若改了设置页样式或 JSX/CSS
pnpm check:style

# 3. 纯函数 / 映射 / 投递规则测试（无需起服务）
node --no-warnings test/test-notification-settings-tabs.mjs
node --no-warnings test/test-notification-menu-model.mjs
node --no-warnings test/test-notification-delivery.mjs
node --import tsx --no-warnings test/test-gmail-email.mjs
node --import tsx --no-warnings test/test-schedule-notify.mjs

# 4. 调度、规则、存储与 API 集成测试（内部用 tsx / 自起临时服务）
node --import tsx --no-warnings test/test-notification-rules.mjs
node --import tsx --no-warnings test/test-notification-store.mjs
node --no-warnings test/test-notifications-api.js

# 5. 若改了 apps.notifications 配置结构或开关校验
node --no-warnings test/test-yaml-config.mjs
node --no-warnings test/test-setup-api.js
node --no-warnings test/test-app-config-api.js
```

**手工走查建议：**

1. 打开桌面（不要打开通知中心主窗口），触发一条新通知：应出现右上角 Toast 和提示音（若开启），顶部菜单栏铃铛和底部 Control Strip 铃铛同时出现未读标记/数量，点击下拉能看到该通知（未读带 ◆）。
2. 点击该条通知：未读变已读，且按预期打开目标应用或跳转到提醒。
3. 打开 DND 开关再触发一条普通级别通知：不应响铃、不应立即弹 Toast，但未读数增加；关闭 DND 后合并补呈汇总卡。
4. 手动开启全局 `enabled` 或对应 `sources.<key>.enabled = false`，验证你的生产方确实按预期停止/恢复产生通知（提醒调度器在重新开启后按宽限期规则处理）。
