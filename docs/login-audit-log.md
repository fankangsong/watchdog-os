# 登录审计日志（Audit Log）需求与实现说明

> 状态：已实现。本文档描述记录范围、字段契约、存储与保留策略及安全约定，供后续维护与排障参考。前端审计查看应用与读取接口已移除，当前仅保留服务端写入与清理。

## 1. 背景与目标

面板只有「访问密码 + 会话 Cookie」一道门，但**谁在什么时候、从哪个 IP、用对还是用错口令**这些事实此前完全没有留痕：

- 撞库 / 暴力破解无法事后确认（只靠 600ms 防爆破延迟是被动防御）；
- 会话过期后前端轮询持续 401，也无从判断是「自己人刷新页面」还是「有人在扫接口」；
- 出问题时没有可回溯的证据链。

目标：把与登录相关的操作**落盘保留**，供事后直接查看 JSONL 排障与外部留存。

## 2. 记录范围

| 事件 | 触发点 | 说明 |
| --- | --- | --- |
| `login`（成功） | `POST /api/login` 用户名与口令均正确 | `reason=ok`，`status=200`，`durationMs` 记录签发耗时 |
| `login`（失败） | 同上，口令错误 | `reason=bad-password`，`status=401`；**逐条记录，不做任何合并** |
| `login`（失败） | 已配置 `LOGIN_USERNAME` 时用户名不匹配（含未提交用户名） | `reason=bad-username`，`status=401`；与口令错误同样 600ms 延迟，避免区分。未配置 `LOGIN_USERNAME` 时不校验用户名，不会产生此 reason |
| `login`（失败） | 用户名含非法字符（非 `^[A-Za-z0-9_.-]{1,64}$`） | `reason=bad-username`，`status=400` |
| `login`（失败） | 请求体不是合法 JSON | `reason=bad-body`，`status=400` |
| `login`（失败） | 勾选记住密码但请求未携带设备 ID Cookie（`sp_did`） | `reason=missing-device`，`status=400`；不签发 token |
| `logout` | `POST /api/logout`（且已通过鉴权） | **只记用户主动退出**。接口本身幂等（无效会话也 200 + 清 Cookie），只有会话有效时才记审计——未授权的登出可能只是撞库噪声。前端保证「401 → 本地收尾」不触发该接口（否则审计会把过期事件误记成主动退出，见 AGENTS.md 安全约定） |
| `unauthorized` | 任一受保护接口鉴权失败 401 | 覆盖 metrics / printer / processes / terminal / fs / prefs / chat / usage / ledger / shortcuts 等 |
| `unauthorized` | 终端 WS 升级鉴权失败（401） | 与 HTTP 路径同一套埋点 |

未记录（刻意）：`/api/health` 与会话探测接口 `/api/auth/check`（恒 200 + `{ authenticated }`，不会走 `unauthorized()`，见下）、静态资源（`/assets/*`、PWA 文件）、SSE 代理内部请求。

> 登录页最初用受保护接口 `/api/metrics` 探测鉴权态（401 即「未登录」），副作用是**访客每次打开登录页都落一条 `unauthorized`**，把「自己人刷新页面」混进撞库信号。现改为专用公开探测接口 `/api/auth/check`：只回一个布尔值，不写审计、不返回主机名，也顺带省掉了已登录时白拉整份 metrics 的开销。

> 600ms 防爆破延迟计入失败记录的 `durationMs`（正常应 ≥ 600ms）。这是刻意保留的人工耗时：值异常小说明该分支被绕过，值稳定在 600ms 附近则是脚本化撞库的典型指纹。

## 3. 字段契约（JSONL 每行一条）

```json
{
  "t": 1761700000000,
  "type": "login",
  "ok": false,
  "reason": "bad-password",
  "ip": "203.0.113.9",
  "remoteIp": "10.0.0.2",
  "xff": "203.0.113.9, 10.0.0.2",
  "ua": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) …",
  "path": "/api/login",
  "status": 401,
  "durationMs": 612,
  "count": 1,
  "lastSeen": 1761700000000
}
```

| 字段 | 说明 |
| --- | --- |
| `t` | 事件时间（ms，本地时区写入日文件） |
| `type` | `login` / `logout` / `unauthorized` |
| `ok` | 成功与否（`logout` 恒 true） |
| `reason` | `ok` / `bad-password` / `bad-username` / `bad-body` / `missing-device` / `logout` / `unauthorized` |
| `ip` | 客户端 IP：`X-Forwarded-For` 首段优先，否则直连地址（IPv4-mapped 前缀已剥离） |
| `remoteIp` | 直连 socket 地址（反代部署时与 `ip` 不同，排障用） |
| `xff` | 原始 `X-Forwarded-For`（截断 200 字符） |
| `ua` | User-Agent（截断 256 字符） |
| `path` | 请求路径（去掉 query，截断 200） |
| `status` | 对应 HTTP 状态码 |
| `durationMs` | 登录事件才有；含 600ms 防爆破延迟 |
| `count` | 401 合并窗口内的累计次数（登录事件恒 1） |
| `lastSeen` | 合并窗口内最后一次出现时间 |

**脱敏**：不记录密码、密码哈希、Cookie（含设备 ID Cookie `sp_did`）、JWT、`Authorization`、请求体、用户名，也不记录 remember token 中的 `dfp` / `pwd` 摘要。字段在写入前剥掉全部控制字符（否则换行会把一条记录劈成两行、破坏 JSONL），再按上限截断。

> 记住密码特性补记：`/api/login` 的 JWT 中 `pwd` 字段是「密码参与签发」的 HMAC 摘要声明，**不是**可被服务端再次校验的密码凭据；设备绑定由 `dfp`（源自 `sp_did`）与 JWT 签名共同提供。测试断言见 `test/test-remember-login-api.js`。

## 4. 存储与保留

- 目录：`~/.watchdog-os/login-log/`（可用 `LOGIN_LOG_DIR` 覆盖，支持 `~` 前缀与绝对路径），与 `data.json` 同级，重部署 / 同步脚本不会丢。
- 文件：`YYYY-MM-DD.jsonl`（**本地日期**，用户按本地日期看日志）。
- 权限：`mkdir 0o700` + `appendFile 0o600`（POSIX 生效，Windows 忽略）。
- 保留：`LOGIN_LOG_RETENTION_DAYS`（默认 30 天）。清理时机为**启动时**与**跨天后的首次写入**（每天最多一次），不做每次 append 都 `readdir`。
- 写入：串行队列 + 异步 `appendFile`（不 fsync）；失败只 `console.warn` 一次，**绝不影响登录结果**。

## 5. 配置项

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `LOGIN_LOG_ENABLED` | `true` | 总开关；关闭后不记录 |
| `LOGIN_LOG_DIR` | 空 | 留空 = `~/.watchdog-os/login-log` |
| `LOGIN_LOG_RETENTION_DAYS` | `30` | 收敛到 1~3650 |
| `LOGIN_LOG_401_DEDUPE_SEC` | `60` | 同 IP + 同路径 401 合并窗口，收敛到 0~3600（0 = 关闭去重） |

## 6. 401 去重（为什么必须做）

登录后前端有页面级共享轮询（`monitorPoll` / `printerPoll`，5s 一轮）。会话失效后这些轮询会持续 401，若逐条落盘：

- 磁盘被无意义记录打爆（一天可产生数十万行）；
- 真实的撞库 / 扫描信号被自己的轮询噪声淹没。

实现：同 `ip + path` 在 `LOGIN_LOG_401_DEDUPE_SEC`（默认 60s）窗口内**只落一条**，重复次数累加在内存里，窗口结束时（或进程退出前）以 `count / lastSeen` 一次性写出。

- 代价：进程被强杀（`SIGKILL`）时，最多丢掉「当前窗口内尚未 flush 的合并记录」。正常 `SIGTERM` / `SIGINT` 退出会在 `process.on('exit')` 里同步 flush。
- 登录失败**不参与去重**——每次尝试都必须是一条独立事实。
- 设 `LOGIN_LOG_401_DEDUPE_SEC=0` 可关闭去重，回到逐条记录（仅建议在单用户、无页面轮询的环境使用）。

## 7. 验证

```bash
node test/test-audit-log-api.js
```

覆盖：登录失败 / 坏 body / 成功 / 登出的落盘、日志不含任何凭据、401 去重合并（3 次 → 1 条 `count=3`）、会话探测接口不写审计、登出幂等（无会话也 200 + 清 Cookie 且不写审计）、保留期清理（启动时删除过期日文件）、服务重启后日志仍可读。

前端退出收尾另有独立回归：

```bash
node test/test-session-store.mjs   # 11 项：存储清理范围 / 单次导航 / 一次性标记 / 401 同路径 / 存储被禁仍收尾
```

## 8. 已知取舍

- **不做会话吊销**：`/api/logout` 只清 Cookie，服务端无会话表；审计日志记录的是「谁点了退出」，而不是令牌失效（见 AGENTS.md「会话不可吊销」）。
- **不记录请求体与密码**：即使记录可帮助识别撞库字典，凭据旁路风险远大于收益，一律不记。
- **IP 可信度**：`ip` 取 `X-Forwarded-For` 首段，反代未清洗时该值可被伪造。审计以「直连 + 转发」双字段并存的方式提供线索，不做真实性断言。
- **保留期内的日志不做压缩/归档**：单机单用户量级下（每天几百行）没有必要，需要长期留存请自行复制日志文件。
