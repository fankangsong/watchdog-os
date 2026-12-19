# AGENTS.md — watchdog-os 项目指南

本文件为 AI 编码代理（以及新加入的开发者）提供本项目的关键上下文。修改代码前请先阅读本文件。

## 项目概述

**watchdog-os** 是一个系统探针监控应用（Classicy 桌面版），用于采集并展示服务器的 CPU / 内存 / 交换分区 / 硬件温度 / 磁盘使用率 / 进程列表等指标；桌面另含文件管理器、文本编辑器、打印机、财务账本、HEIC 转换器与 AI 聊天代理。

- 版本：2.0.0，许可证：MIT
- 前端：React 19 + TypeScript + Vite，桌面 UI 基于 Classicy（规范见下节）
- 后端：`server/index.ts` —— **零依赖** Node.js 原生 HTTP 服务（无 Express 等框架）
- 部署：支持 basePath 子路径（如 `/tkp/`），可置于 Nginx 反向代理之后；Linux 下通过 systemd（`run.sh` 管理 `watchdog-os` 服务）

## Classicy 组件与 API 参考

**官方 API 参考索引（本地存档）**：[`docs/classicy-agent-reference/AGENT-REFERENCE.md`](docs/classicy-agent-reference/AGENT-REFERENCE.md) 是 Classicy 上游 `docs/AGENT-REFERENCE.md` 的本地副本，连同它链接的全部 42 份子文档（`reference/` 35 份 + `upgrading/` 5 份 + `BUILDING-APPS.md` / `HOSTING.md` / `UPGRADING.md`）一起保存，相对链接可直接打开。它是**索引页**：按 § 章节号检索组件、事件、图标注册、主题、文件系统适配等官方公开 API（如「§4.5 菜单」「§7 文件系统」「§14 规则与坑」）。定位为**查询入口，不是事实来源**——它面向通用 consumer 应用，不能替代本项目的视觉规范；视觉事实以 [docs/platinum-ui/platinum.md](docs/platinum-ui/platinum.md) 为准，精确 API / props 以本地 `node_modules/@classicy/classicy/dist/**/*.d.ts` 实测为准。禁止凭记忆写 `Classicy*` 组件，也禁止为对齐像素覆盖 `.classicy*` 内部视觉。上游随 `@classicy/*` 升级可能变化，需要时重新同步该目录。执行顺序见 `docs/ui-design-workflow.md`。

## 文本排版规范

全站 UI 文本（按钮、表单、菜单、标题、正文、等宽、数字）与项目文档文本的字体、字号、颜色、像素倍率与明暗主题，**唯一事实来源是 [docs/platinum-ui/platinum.md](docs/platinum-ui/platinum.md)**（Platinum / Mac OS 8 HIG 与像素实测；含 `Palette and type`、`Pixels at every scale`、`Appearance: day and night`、各控件的像素数值）。本文件不再复述这些数值与表格：写 / 评审任何文本排版前先读该文档。要点仍适用：默认值仅作参照，**规则以主题 token 为准**，禁止写死颜色 / 字号 / 字体；中文回落沿用 `web/utils/fontStacks.ts` 的 `CJK_MONO_FALLBACK`，勿另造回落栈。字体 / 字号 / 颜色的主题槽与合法范围可按 `node_modules/@classicy/classicy/dist/**/*.d.ts` 与 `classicy.css` 实测核对。

## UI 开发执行顺序

- 先按 [`docs/ui-design-workflow.md`](docs/ui-design-workflow.md) 的阶段闸门写设计规格，再用本节 API 参考索引与 `.d.ts` 查 Classicy 组件和 props；两阶段都完成才算做完。
- 需要按 Platinum 像素规范还原界面时，使用 [`skills/platinum-ui/`](skills/platinum-ui/SKILL.md)；该 skill 自带适用范围、边界约定与规格模板。

## 常用命令

```bash
pnpm dev          # 同时起后端（tsx 直跑 server/index.ts，3000）与 Vite（5173，/api 代理到后端）
pnpm run build    # 前端编译到 dist/client，后端编译到 dist/server
pnpm preview      # 预览前端构建产物
pnpm start        # 运行构建产物 node dist/server/index.js（需先 build；需配好 PASSWORD 与 JWT_SECRET）
npm run secret:rotate                 # 生成新 JWT_SECRET 并写回 .env（-- --dry-run 只生成不写；轮换后所有会话失效，需重启服务）
node scripts/check-commit-env.mjs     # 提交前检查 .env 中的值 / 硬编码密钥（.githooks/pre-commit 自动调用）
node test/test-fs-api.js            # 文件管理 API 冒烟测试（自起自停 server 子进程）
node test/test-mounts-api.js        # 网络挂载 API 冒烟测试（SMB/WebDAV 连接 CRUD、鉴权、密码隔离、输入校验；不执行真实 mount）
node test/test-archive-api.js        # 压缩/解压 API 冒烟测试（NDJSON 进度流、Zip Slip、并发单槽、abort 清理、压缩↔解压往返）
node test/test-audit-log-api.js      # 登录审计埋点冒烟测试（临时 LOGIN_LOG_DIR：埋点/脱敏/401 去重/保留期清理）
node test/test-chat-api.js          # Hermes 聊天代理 API 冒烟测试（自起 mock 上游）
node test/test-chat-sessions-api.js # Hermes 会话 API 冒烟测试
node test/test-terminal-ws.js [port]# 终端链路验证（直连 ttyd 端口：/token、WS 握手、ttyd 帧协议、输入回显；零依赖，默认 7681）
node test/test-shortcuts-api.js  # 快捷指令 API 冒烟测试（临时 SHORTCUTS_DIR + 脚本目录：CRUD/白名单/前台/后台/日志/删除）
node test/test-favorites-store.mjs   # 收藏夹 store 竞态回归（esbuild 转译 TS + mock fetch；esbuild 缺失时 SKIP）
node test/test-finder-prefs-store.mjs # Files 偏好 store 回归（侧栏显隐 + 隐藏文件显示：默认值/切换落盘去重/加载竞态；同上转译方式）
node test/test-shared-poll.mjs       # 页面级共享轮询回归（同上；覆盖零订阅者续轮/暂停/401 重启/慢接口防叠加）
node test/test-session-store.mjs      # 退出登录收尾回归（本地会话存储清理 / 单次导航 / 401 同路径 / 存储被禁仍收尾）
python tools/pixel-icon.py --ledger  # 单独重生成 Ledger 钱币图标 + 三案设计稿（不动其它已验收图标；不带参数则全量重生成所有图标）
# 以下两个连接「已在运行的服务」，需带 PASSWORD 环境变量
$env:PASSWORD='<访问密码>'; node test/test-smoke.js       # 端到端冒烟（默认 BASE_HOST=http://localhost:3000）
$env:PASSWORD='<访问密码>'; node test/test-basepath.js    # basePath 子路径冒烟（默认 BASE_HOST=http://localhost:3001）
./run.sh start|restart|stop|status   # Linux 服务器上的 systemd 服务管理
# 像素画（CodeBuddy 技能 pixelart）：用自然语言触发，如「用 pixelart 技能画 32x32 的终端图标」；/pixelart 是 Claude Code 的斜杠命令写法，本 IDE 不支持
```

> ⚠️ 测试脚本统一放在 `test/`，运维/同步类脚本放在 `scripts/`。自起服务的脚本会自行注入测试用 `JWT_SECRET`，连接既有服务的脚本需自行提供 `PASSWORD`。

注意：项目同时存在 `package-lock.json` 和 `pnpm-lock.yaml`，优先使用 **npm**。

## 后端配置

**配置的唯一来源是项目根目录的 `.env`**（由 `server/config.ts` 的 `loadEnv()` 读入 `process.env`，同名真实环境变量优先）。解析规则：**未设置与空串一律视为「未设置」并回退默认值**，非法值打 `[warn]` 后回落。（历史文档提到的 `config.example.json` 目前并不在仓库中，字段总览以 `.env.example` 为准。）

配置项分组（完整清单见 `.env.example`）：

| 分组     | 变量                                                                                                                           | 默认值                                                                           |
| -------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| **必配** | `PASSWORD`（访问密码）、`JWT_SECRET`（HS256 密钥，≥32 字节）                                                                   | 无（缺失即拒绝启动）                                                             |
| 服务     | `PORT` / `HOST` / `BASE_PATH`                                                                                                  | `3000` / `0.0.0.0` / `/`                                                         |
| 采样     | `DISK_MOUNTS`(JSON 数组) / `COLLECT_INTERVAL` / `DOCKER_INTERVAL` / `PROCESS_INTERVAL` / `PROCESS_TOP_N`                       | `[]` / `2000` / `5000` / `10000` / `50`                                          |
| 会话     | `JWT_EXPIRES_IN`（收敛到 `300~2592000`）/ `REMEMBER_EXPIRES_IN`（同上范围，勾选记住密码时生效）/ `COOKIE_SECURE`（`auto`/`always`/`never`）/ `PUBLIC_ORIGIN`（逗号分隔，留空=仅同源） | `86400` / `604800`（7 天）/ `auto` / 空                  |
| 登录名   | `LOGIN_USERNAME`（可选；**代码无内置默认用户名**，留空 = 不启用用户名校验、只凭密码登录；配置后登录名必须精确匹配）                                                                  | 空（纯密码模式）                                                                |
| 登录审计 | `LOGIN_LOG_ENABLED` / `LOGIN_LOG_DIR` / `LOGIN_LOG_RETENTION_DAYS` / `LOGIN_LOG_MAX_ENTRIES` / `LOGIN_LOG_BRUTE_THRESHOLD` / `LOGIN_LOG_BRUTE_WINDOW_MIN` / `LOGIN_LOG_401_DEDUPE_SEC` | `true` / 空（= `~/.watchdog-os/login-log`）/ `30` / `20000` / `5` / `10` / `60` |
| 草稿     | `DRAFT_DIR` / `DRAFT_MAX_ENTRIES`（收敛到 1~500）/ `DRAFT_RETENTION_DAYS`（收敛到 1~3650）                                      | 空（= `~/.watchdog-os/drafts`）/ `50` / `30`                                     |
| 文件管理 | `FS_ROOTS`（`path.delimiter` 分隔；**与 `DISK_MOUNTS` 语义不同**：前者是文件管理器权限白名单，后者是监控采样目标）             | 按平台默认                                                                       |
| 网络挂载 | `MOUNTS_DIR`（留空 = `~/.watchdog-os/mounts`，自动并入 `FS_ROOTS`）/ `MOUNTS_AUTO_MOUNT` / `MOUNTS_TIMEOUT_MS`（仅 Linux；需 cifs-utils + davfs2 + sudoers，见 `docs/NETWORK_MOUNTS.md`） | 空 / `true` / `30000`                                                            |
| 归档     | `ARCHIVE_TAR_PATH` / `ARCHIVE_UNZIP_PATH` / `ARCHIVE_ZIP_PATH`（留空 = 自动探测；非空 = 只用指定路径，不回落）                 | 空                                                                               |
| 终端     | `TERMINAL_ENABLED` / `TTYD_BACKEND`(`auto`/`ttyd`/`native`) / `TTYD_PATH` / `TTYD_PORT` / `TTYD_ARGS`(JSON 数组) / `TTYD_CWD`（留空 = `~`）/ `TTYD_WSL` | `false` / `auto` / `ttyd` / `7681` / Windows `["powershell.exe","-NoLogo"]`、Linux `["bash","-l"]` / 空 / `false` |
| 快捷指令 | `SHORTCUTS_ENABLED` / `SHORTCUTS_ROOTS`（`path.delimiter` 分隔，启用时必配）/ `SHORTCUTS_DIR` / `SHORTCUTS_HISTORY_LIMIT` / `SHORTCUTS_LOG_MAX_BYTES` / `SHORTCUTS_MAX_ACTIVE` / `SHORTCUTS_STOP_GRACE_MS` | `false` / 空（启用但无根目录时仍视为禁用）/ 空（= `~/.watchdog-os/shortcuts`）/ `20` / `1048576` / `8` / `2000` |
| 打印机   | `PRINTER_ENABLED` / `PRINTER_INTERVAL` / `PRINTER_HISTORY_LIMIT`                                                               | `true` / `10000` / `200`                                                         |
| Hermes   | `HERMES_ENABLED` / `HERMES_BASE_URL` / `HERMES_API_KEY` / `HERMES_API_SERVER_KEY` / `HERMES_MODEL` / `HERMES_TIMEOUT_MS`       | `false` / `http://127.0.0.1:8642` / `''` / `''` / `hermes-agent` / `300000` |
| 用量     | `USAGE_ENABLED` / `DEEPSEEK_API_KEY` / `DEEPSEEK_BASE_URL` / `ZAI_API_KEY` / `ZAI_BASE_URL` / `USAGE_ENV_FILE` / `USAGE_TIMEOUT_MS`  | `false` / `''`（留空读本机 hermes 配置）/ `''`（hermes 配置值优先，默认官方）/ `''` / `https://open.bigmodel.cn` / `/root/.hermes/.env` / `15000` |

> `JWT_SECRET` 可用 `openssl rand -hex 32` 生成。**密钥与密码是两个独立秘密**：不要用密码派生密钥（旧实现下任意一个泄露的 token 都能离线反推密码），也不要复用同一字符串。换密钥等价于让所有人重新登录；改密码则不会影响已签发的 token（记住密码会话的 `pwd` 字段仅为因子声明，不参与 `checkAuth` 校验）。
>
> 登录名用 `LOGIN_USERNAME`（**无内置默认值**，与 `PASSWORD` 一样完全由部署者决定）：系统是**单用户**模型，不建多用户体系。留空 = 纯密码模式（不校验用户名，兼容只传 `password` 的老客户端）；配置后则要求提交的用户名精确匹配，缺用户名会 401。代码里绝不写死 `admin` 之类的账号名当作凭据的一部分。

> **生产部署**：配置只认 `.env`，systemd 建议加 `EnvironmentFile=/root/watchdog-os/.env`；`.env` 不在版本控制内，需手工维护。

> **新增配置项的规矩**：在 `server/config.ts` 里用 `envStr` / `envInt` / `envBool` / `envJsonArray` / `envClampedInt` 声明（不要裸写 `process.env.X`，否则空串与非法值会静默污染配置），并同步更新 `.env.example`（当前仓库无 `config.example.json`，不必新建）。



登录审计日志：`server/api/audit.ts` 把登录成功/失败、登出、受保护接口 401 按**本地日期**分文件写 `~/.watchdog-os/login-log/YYYY-MM-DD.jsonl`，保留 `LOGIN_LOG_RETENTION_DAYS` 天（启动时 + 跨天首次写入时清理）。三条硬约束：① 只记请求元信息，**绝不记录密码 / 哈希 / Cookie / Authorization**；② 写入 fire-and-forget，落盘失败只 `[warn]`，不得影响登录结果；③ 同 IP + 同路径 401 在 `LOGIN_LOG_401_DEDUPE_SEC` 窗口内合并为一条（登录失败不合并），否则前端页面级轮询在会话失效后会把日志刷爆并淹没真实撞墙信号。前端审计查看应用已移除；审计写入与清理仍在，读取接口 `/api/audit/*` 已移除。完整字段、统计口径与异常判定见 `docs/login-audit-log.md`。


## 会话鉴权安全约定

- **无默认口令**：`PASSWORD` 未配置时进程直接退出（内置默认口令会让「以为改了配置」的部署直接暴露在局域网）。
- **只认 Cookie**：`checkAuth` 仅从 HttpOnly 会话 Cookie 取令牌，**不接受** `Authorization: Bearer` / `x-auth-token`（令牌不应脱离浏览器使用）。脚本化调用请从 `/api/login` 的 `Set-Cookie` 取 `name=value` 段放到 `Cookie` 头。
- **会话探测走专用公开接口 `/api/auth/check`**（`server/router.ts` 公开段 + `web/api/index.ts` 的 `probeAuth`）：恒 `200 { authenticated: boolean }`，不产生 401、不写审计、不返回主机名（匿名面不扩大——它只回答「你自己带来的 Cookie 是否有效」）。**不要**再拿 `/api/metrics` 之类受保护接口当探测：登录页访客每次打开都会落一条 `unauthorized` 审计（把「自己刷新页面」混进撞库信号），且已登录时白拉整份 metrics 响应体（含 history / processes / printer）。探测在响应异常 / 网络异常时按「已登录」处理，交由后续接口自然报错。
- **令牌不回传**：`/api/login` 响应体只有 `{ ok, expiresIn }`，token 仅存在于 `Set-Cookie`；Cookie 属性为 `Path=BASE; HttpOnly; SameSite=Lax` + 按策略追加的 `Secure`。
- **记住密码 = 长期 token + 设备绑定**：勾选后签发 `REMEMBER_EXPIRES_IN`（默认 7 天）的 token，payload 含 `sub`（用户名）、`dfp`（设备指纹摘要）、`pwd`（密码因子摘要）、`rmb:true`；**绝不写入明文密码**（JWT 只是 base64url 编码，拿到 token 即可解码）。设备 ID 由前端 `web/utils/device.ts` 生成并写入 JS 可读 Cookie `sp_did`（localStorage `wd-device-id` 为权威源，跨登出保留），`deviceDigest(req)`（`server/lib/auth.ts`）从 `sp_did` 经 `HMAC-SHA256(JWT_SECRET)` 派生摘要——**登录签发与 `checkAuth` 必须共用此函数**，否则字节级不一致会导致 7 天免登失效。仅当 token 带 `dfp` 时 `checkAuth` 才校验设备，故普通 token 与只传 `{password}` 的老客户端完全兼容。无 `sp_did` 却勾选记住密码 → 400 + 审计 `missing-device`。设备绑定防的是「token 被单独拷到另一台机器」；`sp_did` 是 JS 可读的，会话不可吊销的取舍依旧成立。前端 `ensureDeviceCookie()` 必须在 `main.tsx` 首屏渲染前**同步**调用（不能放 useEffect），否则持有 remember token 的用户首次 `probeAuth()` 会被误判未登录。
- **WS 来源校验**：终端 WS 升级在鉴权之后额外校验 `Origin`（缺 `Origin` 放行以兼容 curl / 脚本；跨站来源一律拒绝）。反向代理或跨协议访问时显式配置 `PUBLIC_ORIGIN`（逗号分隔多域名）。**升级被拒时返回明确 HTTP 状态（401/403/503）而非静默断开**——静默 destroy 会被反代翻成 502 Bad Gateway，把「Origin 不匹配」掩盖成“连接失败”，是排障第一手线索；浏览器 Network 面板可直接看到被拒的状态码
- **签名校验固定 HS256**：`verifyJwt` 不读取 `header.alg`（`alg:none` 与 RS256→HS256 混淆攻击因此不成立），签名用 `timingSafeEqual` 常数时间比较，`exp` 必须为有限数字。
- **会话不可吊销**（已知取舍）：`/api/logout` 只清 Cookie，服务端无会话表，泄露的 token 在 `JWT_EXPIRES_IN` 内始终有效。缩短有效期是当前唯一的缓解手段。
- **登录审计不成为新的泄露面**：审计记录只含时间 / 事件类型 / 结果 / IP / UA / 路径 / 状态码 / 耗时，**永不写入密码、密码哈希、JWT、Cookie 值**（`test/test-audit-log-api.js` 有对应断言）；审计写入在服务端完成；历史读取接口与 CSV 导出已随前端审计应用一并移除。
- **登出必须幂等**：`/api/logout` 刻意**不要求有效会话**，恒返回 `200` 并清 `Set-Cookie`（`Max-Age=0`）。若像普通接口那样先鉴权，过期 Cookie 就永远清不掉——浏览器每次轮询都 401，用户被卡在「桌面 ↔ 401」之间。仅在会话有效时写审计（避免未授权登出伪造日志）。
- **退出登录必须两端同时收口**（`web/common/session.ts`）：① 服务端清 Cookie；② 前端删除与会话相关的 localStorage（`classicyDesktopState` / `classicyStorage` / `classicyStorage:seq` / `srv-editor-recent` / `watchdog-chat-*`，纯外观偏好保留），再置一次性 `wd-signed-out` 标记并 `location.replace` 整页重载（只有重载才能清掉模块级单例里的上一会话数据）。**任一接口 401 走同一条路径**（`api.ts` 的 `unauthorized()` 统一通知，App 启动探测 `probeAuth()` 例外——它走 `/api/auth/check` 恒 200，本就产生不了 401；这个豁免必须保留，否则「未登录」会被当成「会话失效」形成 401↔重载死循环）。
- **401 绝不再发 `/api/logout`**：会话失效时应用只调 `onLogout()`（= `endSession`）。曾经的写法（MonitorApp / FinderApp / FinderBrowser / EditorApp / ConverterApp 各自 `await logout()` 再登出）会让一次 401 主动清掉仍在有效期内的 Cookie，把「一个过期请求」放大成「整轮接口 401 雪崩」，并在审计里写入并非用户主动的 logout 记录。只有苹果菜单 Sign Out 才 POST `/api/logout`（浏览器实测可断言：清掉 Cookie 让 `metrics` 变 401 后，网络面板里**没有** logout 请求，而点 Sign Out 恰好一次）。
- **轮询 store 的新订阅会清掉上一会话的 401**（`sharedPoll.ts`）：`monitorPoll` / `printerPoll` 是模块级单例，`error` 会跨登录切换残留；若不清，组件挂载即读到旧的 `Unauthorized` 并立刻触发登出（表现为「刚登录就被踢出 / 登录后自动调用一次 logout」）。
- ⚠️ **桌面持久化菜单项没有处理函数**：桌面状态会把菜单序列化进 localStorage，而函数无法序列化——刷新后残留的 `Sign Out` 项只有 `{ id, title }`，点击无反应。因此 `Desktop.tsx` 的 `AppleMenuLogoutItem` **每次挂载都先剔除同 id 旧项再用新的 `onClickFunc` 重建**，不能写成「已存在就跳过」。（持久化机制见 [API 参考索引](docs/classicy-agent-reference/AGENT-REFERENCE.md) §2 / §3）
- ✅ **终端端口的网络隔离（已评估，当前接受）**：ttyd 以 `-i 127.0.0.1` 启动，只监听回环地址（实测确认，不绑 `0.0.0.0`），且对外只暴露面板端口、经反向代理 /端口转发访问。**走面板的 WS 路径必须先过 JWT 校验**（实测：无 Cookie / 伪造 `Authorization` / 伪造 `x-auth-token` 一律被拒，正确 Cookie 才升级），因此互联网与局域网攻击者都无法触达终端。
- ⚠️ **已知风险（已评估为可接受，暂缓修复）**：ttyd 未配置 `-c` 凭据时，**直连 `127.0.0.1:<ttydPort>/ws` 连 token 都不需要**即可握手成功（ttyd 1.7.7 实测：无凭据 `GET /token` 返回 `{"token":""}`，`/ws` 直接 `101 Switching Protocols`）——即本机进程可绕过面板口令取得终端 shell。当前部署为**单机单用户**，无本机恶意进程、面板自身也不存在可利用的 SSRF（`/api/fs/*` 有允许根白名单、`/api/chat/*` 目标地址写死在服务端配置），故判定为可接受。
  - **结论失效的条件（出现任一即需修复）**：① 机器上运行其他不可信/多用户服务；② 出现可对 `127.0.0.1` 发请求的 SSRF 面；③ ttyd 改为监听非回环地址或被反向代理直接暴露 `/ws`；④ 部署从单机变为多用户或容器共享 host 网络。
  - 修法（两处）：`startTtyd()` 在 `-p` 后加 `-c <user:pass>`；`proxyTerminalToken()` 注入 `Authorization: Basic base64(user:pass)` 代换token（凭据仅存服务端配置，不下发浏览器）。注意 WSL 模式下 `-c` 会随 `"$@"` 展开进 `exec ttyd`，勿破坏位置参数。
  - 注：`101 Switching Protocols` 只是 WebSocket 协议升级成功信号，**不是认证结果**；认证发生在返回 101 之前。

## 目录结构与关键约定

```

```

server/ # 零依赖后端（CommonJS，只用 Node 内置模块）
index.js # 入口：组装各模块与生命周期（采集定时器、退出时清理 ttyd/runner）
config.js # 配置加载（.env，唯一来源）+ basePath 规范化
router.js # API 路由分发与 WS 升级处理
static.js # 静态资源服务（只服务 dist/：serveIndex 返回 SPA 入口，dist 缺失时 503 提示构建）
lib/ # http.js 基础工具 / auth.js JWT 鉴权 / userdata.js 用户数据文件（~/.watchdog-os/data.json）读写 / drafts.js 草稿文件存储（~/.watchdog-os/drafts）
api/ # metrics / printer / terminal / chat / fs / archive（压缩/解压）/ drafts（编辑器草稿缓存）/ audit（登录审计：JSONL 落盘）
web/ # React 前端源码（按职责分层，见下方「前端目录与命名约定」）
main.tsx # Vite 入口：初始化视口 / 设备 Cookie，挂载 App，注册 PWA
framework/ # 框架：App（鉴权路由）、BootScreen、LoginApp、PreAuthShell
desktop/ # 桌面：Desktop（ClassicyDesktop 根 + Apple 菜单接线 + 各应用挂载）
apps/ # 应用：各 *App.tsx 桌面窗口（Monitor / Finder(Files) / Editor / Printer / Chat / Converter / Ledger）与 FinderBrowser
components/ # 组件：应用专属业务组件（Ledger*Tab / LedgerCharts、Monitor 各 Panel 等）
ui/ # 公共组件：跨应用复用 UI（CodeEditor、MarkdownPreview、DocxPreview、PrintDialog、ArchiveDialog、Gauge、HistoryChart）
common/ # 公共代码：hooks/（useAppOpen）、stores/（偏好与草稿）、bridges/（跨应用联动）、session.ts、polls.ts、sharedPoll.ts
api/ # API 调用：index.ts 封装后端接口（/api/fs/*、/api/prefs/*、/api/drafts/* 等）
utils/ # 函数和工具库：format、fontStacks、clipboard、imageLoader、device、pwa、quitMenuItem、responsive（断点层）
assets/ # 静态资源：fonts/、icons/
styles.css # 自绘控件样式（已由 main.tsx 引入）
vite.config.ts # Vite 配置（见下方注意事项）
dist/ # 构建产物（勿手动修改）
test/ # 零依赖冒烟测试脚本（自起 server 子进程或连接既有服务）
pwa/ # PWA 静态资源：manifest + Service Worker 模板 + 像素图标（构建时由 vite 插件拷入 dist/，见下方 PWA 章节）
docs/ # design/ 交互设计参考图（外部范本）；design-spec.md 全套交互与设计规范；icon-pipeline.md 图标制作标准流程（32×32 规格、tools/pixel-icon.py 生成器、踩坑记录）
tools/ # 开发辅助工具；pixel-icon.py 图标生成器 + 自检（零依赖 Python，运行后自建 preview/ 预览目录）
skills/ # 项目级 CodeBuddy 技能；pixelart/ 为像素画技能（入口 SKILL.md，references/ 存 GUIDE 与引擎源码），经 .codebuddy/skills/pixelart 目录联接加载（.codebuddy/ 已入 .gitignore，联接不入库）
run.sh # Linux systemd 服务管理入口（保持项目根，不在 scripts/ 内）

```

### 前端目录与命名约定

`web/` 按职责分八类，新增文件 MUST 放到对应目录，不要在 `web/` 根继续平铺：

| 目录 | 职责 | 文件命名 |
|---|---|---|
| `framework/` | 框架：启动引导、登录、根应用路由 | `PascalCase.tsx` |
| `desktop/` | 桌面：窗口根与系统菜单接线 | `PascalCase.tsx` |
| `apps/` | 应用：每个桌面应用一个 `*App.tsx` | `PascalCase.tsx` |
| `components/` | 组件：应用专属业务组件 | `PascalCase.tsx` |
| `ui/` | 公共组件：跨应用复用的通用 UI | `PascalCase.tsx` |
| `common/` | 公共代码：hooks / stores / bridges / 会话 / 轮询 | Hook 为 `useXxx.ts`，其余 `camelCase.ts` |
| `api/` | API 调用：统一入口 `index.ts` | `index.ts` |
| `utils/` | 函数和工具库：无 React 依赖的纯逻辑 | `camelCase.ts` |

目录名一律小写；组件文件 PascalCase，非组件模块 camelCase；静态资源留在 `assets/`。

### 响应式断点（web/utils/responsive.ts）

- **三档断点**：`layoutForWidth` 是纯函数：`<768px` → `mobile`、`768~1024px` → `tablet`、`>1024px` → `desktop`。结果写入 `<html data-wd-layout>`，`main.tsx` 在 `createRoot` 前调 `initViewport()` 保证首帧档位正确；`useViewport()` 是 `matchMedia` 单例订阅，只在跨断点时重渲染。**不要在组件里各自监听 resize**。
- 目前只有 `EditorApp`（窄屏分栏方向）与 `FinderBrowser`（触屏打开条目）读 `useViewport().layout === 'mobile'`；旧的 `web/mobile/` 移动外壳已删除，不再有首页网格 / 返回首页悬浮键。
- ⚠️ **不要走 CSS `!important` 覆盖窗口几何**：这会污染桌面布局；改用组件层控制（见 [API 参考索引](docs/classicy-agent-reference/AGENT-REFERENCE.md) §1 级联层与 §14 规则）。

### 重要注意事项

1. **前端静态资源只有 `dist/client/` 一个来源**（旧版零依赖前端 `public/` 已删除）：`server/config.ts` 的 `PUBLIC_DIR` 恒等于 `dist/client`（后端产物在 `dist/server`，不会被静态服务暴露），`router.ts` 只放行 `/assets/*`，其余路径 404；`dist/client/` 缺失时 `static.ts` 的 `serveIndex` 返回 503 + 「先 `pnpm build`」提示页（不静默降级）。新增静态资源走根 `index.html` 引用让 Vite 打进 `assets/`，并保持 `vite.config.ts` 的 `publicDir: false`。
2. **`base: './'`**：构建产物使用相对路径，SPA 可在任意 basePath 子路径下直接运行。改动 `vite.config.ts` 时保持此行为。
3. **`server/index.ts` 零运行时依赖**：只使用 Node.js 内置模块，不要引入第三方 npm 运行时依赖（TypeScript / tsx / @types/node 仅开发依赖）。
4. **鉴权**：会话校验（`checkAuth`，只认 HttpOnly Cookie）贯穿 REST API 与 WS 升级；静态页面无鉴权（SPA 入口对所有人返回同一份 `index.html`，登录态由前端 `probeAuth()` 调公开的 `/api/auth/check` 判定后切换）。新增需要鉴权的接口时用 `checkAuth` 而非自建校验。
5. **basePath**：后端与前端均需支持子路径部署，新增 API 路由时注意挂载在 `BASE` 前缀之下。
6. **Node 版本**：`engines` 要求 `>=18.15`。
7. **不新增鉴权旁路**：不要引入 `Authorization` / `x-auth-token` 之类的头鉴权、CORS 头或第三方 auth 中间件；会话只经 Cookie 传递（详见「会话鉴权安全约定」）。
8. ⚠️ **次窗口显隐遵循 Classicy 窗口注册语义**（见 [API 参考索引](docs/classicy-agent-reference/AGENT-REFERENCE.md) §3 / §4.1）：`ClassicyWindow` 挂载即自发 dispatch `ClassicyWindowOpen`，且 app 被打开时会把该 app 所有 store 窗口的 `closed` 置 false。需要隐藏次窗时一律用条件渲染（`{open && <ClassicyWindow … onCloseFunc={() => setOpen(false)}>`}），不要依赖 Open/Focus 双发。

## 菜单规范

> 菜单的组件用法（菜单栏结构、`appMenu`、`ClassicyMenuItem`、`useClassicyAboutMenu` / `useClassicyHelpMenu` / `useClassicyEditMenu` 等 Hook、右键解析顺序）统一以 [API 参考索引](docs/classicy-agent-reference/AGENT-REFERENCE.md) §4.5 / §4.7 为准。菜单栏由桌面自动渲染，**应用只提供 `appMenu`，不自行拼装整条菜单栏**。界面文案统一使用英文（代码注释仍用中文）。

### 项目级铁律

- **Sign Out** 统一由 `web/desktop/Desktop.tsx` 在 Apple 菜单注入，各 app 不得自建 System / Sign Out 菜单。
- **Help 菜单**由系统渲染；帮助项经 `useClassicyHelpMenu(appId, items)` 注册（`items` 必须用 `useMemo` 保持稳定引用），不在 `appMenu` 里自建。
- **菜单项 id**：`<app前缀>-m-<命令>`（如 `fm-m-newdir`、`ed-m-save`），全局唯一；分隔线固定 `{ id: 'spacer' }`，不出现在组首 / 组尾 / 连续位置。
- **文案**：英文 Title Case、动词开头；直接执行的命令不加标点（`Save`、`Refresh`），会再弹出对话框的以 `…` 结尾（`New Folder…`、`Open…`、`Preferences…`）；破坏性命令（`Delete…`）加 `…` 且执行前必须确认弹窗。
- **切换项**用 `checked` 字段表达状态，禁止手动拼 `✓ ` 前缀；同一菜单内只要有一项用 `checked`，所有项都必须显式声明（非切换项写 `checked: false`），否则标题左起点不齐。
- **快捷键**用符号字形 `⌘S` / `⇧⌘Z` / `⌥H`（⌘ Cmd、⇧ Shift、⌥ Option、⌃ Control），禁止 `Cmd+S` 写法；浏览器已占用的组合不要绑定。
- **可用性**：暂不可执行的命令保留菜单项并置 `disabled`，不按状态隐藏菜单项。
- **性能**：`appMenu` 一律 `useMemo` 记忆化（Help 注册与菜单渲染依赖稳定引用）。

反例（禁止）：在 `appMenu` 里自建 `System > Sign Out`；手动 `✓ ` 前缀；`Cmd+S` 写法；中文菜单文案；把具体功能命令塞进应用名菜单。

### 新增应用菜单脚手架

```tsx
const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(APP_ID, APP_NAME, ICON);

const appMenu: ClassicyMenuItem[] = useMemo(
  () => [
    {
      id: "x-menu",
      title: APP_NAME,
      menuChildren: [aboutMenuItem, { id: "spacer" }, quitMenuItem(APP_ID, APP_NAME, ICON)],
    },
    { id: "x-file", title: "File", menuChildren: [ /* … */ ] },
    // Edit（有文本输入则用 useClassicyEditMenu）/ View / 应用特有菜单：按需
  ],
  [ /* 依赖 */ ],
);

// 组件树内渲染 {aboutWindow}；帮助项经 useClassicyHelpMenu 注册
```

### PWA（离线资源 + Chrome 独立窗口安装）

- 定位：`pwa/` 存放 manifest、Service Worker 模板与像素图标；`vite.config.ts` 的 `pwaPlugin` 在 `closeBundle` 阶段把 `pwa/` 拷入 `dist/` 根、给 `sw.js` 注入预缓存清单（替换 `__PRECACHE__` / `__BUILD_ID__` 占位符）、并给 `dist/index.html` 的 `<!--pwa-->` 占位注入 `<link rel="manifest">` 等标签。图标由 `tools/gen-pwa-icons.py` 生成（零依赖 stdlib PNG 编码，32 档像素「看门狗徽章」，配色沿用 favicon 蓝家族），改设计后重跑该脚本并重新构建
- **manifest / sw.js 必须位于 basePath 根**（生产为 `https://nas.imcolin.fan:4433/tkp/manifest.webmanifest`）：Service Worker 的 scope 取其脚本所在目录，放进 `assets/`（被加内容 hash）scope 就只覆盖子目录。因此二者固定路径拷贝、不走 Vite assets 管线，且文件内部一律用相对 URL（`./`）——同一份产物在 `/` 与 `/tkp/` 等任意子路径下都无需改动
- 后端放行：`router.js` 在 BASE 剥离后显式路由 `/manifest.webmanifest`、`/sw.js`、`/icons/*.png`（与 `/assets/` 同级，**零鉴权公开**——SW 注册与 manifest 拉取不过登录态）；`static.js` 的 `servePwaFile` 用白名单 + 正则防目录穿越，并按类型给缓存头：manifest / sw.js `no-cache`（否则浏览器拿旧清单/旧 SW，出现「更新了不生效」），图标 `public, max-age=31536000, immutable`
- **Chrome 独立窗口安装条件**（缺一不可）：安全上下文（HTTPS / localhost）+ 带 fetch 处理的 SW + manifest（`display: "standalone"`）+ ≥192px 图标（本项目 192/512 + maskable 512）。安装后由 start_url 以独立窗口启动，无浏览器 UI；已安装应用断网可开（见下）
- 离线策略（`pwa/sw.js`）：install 预缓存外壳（`./` + 全部构建产物 + manifest + 图标，按构建号分缓存目录，skipWaiting）；activate 清理旧构建号缓存并 clients.claim；导航请求网络优先、失败回退缓存外壳（成功则顺手更新外壳）；同源静态资源 stale-while-revalidate；`/api/` 与跨域一律不干预（鉴权数据不缓存，离线时由界面自然报错）
- 前端 `web/utils/pwa.ts` 仅在生产构建注册（`import.meta.env.PROD`，dev 下避免 SW 干扰 HMR）；用 `document.baseURI` 推导 sw.js 地址，适配 `/tkp/`、`/tkp/login`、`/tkp/index.html` 等入口（服务端会把无斜杠的 `/tkp` 302 到 `/tkp/`）；注册失败只 console.warn，不影响面板使用
- 排查「装不上 / 不更新」：① DevTools Application 面板看 manifest 解析错误与 SW 状态；② `curl -I https://<域名>/<BASE>/sw.js` 确认 200 + no-cache；③ 换图标/改 manifest 后必须重新 `npm run build`（dist/ 是唯一产物源）；④ 已安装实例更新需重开窗口（新 SW activate 后旧页面仍跑旧资源）

## 编码风格

- 前端使用 TypeScript + React 函数组件 + Hooks；类型定义尽量内联在文件中。
- UI 遵循 [`docs/ui-design-workflow.md`](docs/ui-design-workflow.md)：原生风格、不覆盖组件库视觉；Classicy 组件与 props 查 [API 参考索引](docs/classicy-agent-reference/AGENT-REFERENCE.md)。文本的颜色 / 字号 / 字体按上文「文本排版规范」执行，一律走主题 token，禁止硬编码。
- 后端 `server/index.ts` 用 ESM 风格 `import/export`，由 `tsc` 编译为 CommonJS 产物（`dist/server/*.js`），保持模块化、零运行时依赖风格，注释使用中文。
- 提交信息与代码注释均使用中文。

## 验证

改动后请至少验证：

- 前端：`npm run build` 确认无 TS / 构建错误（可用 `npx tsc --noEmit` 做全量类型检查）。
- 后端：`npm start` 后用密码登录，确认指标接口正常返回（未配 `PASSWORD` / `JWT_SECRET` 时进程应拒绝启动并打印 `[fatal]`）。
- PWA：`node test/test-pwa.js`（自起 server，`BASE_PATH=/tkp`；未先 build 时 SKIP）。
- 会话鉴权：`$env:PASSWORD='<密码>'; node test/test-smoke.js` 验证 Cookie 鉴权与启动失败行为。
- 按改动范围运行 `test/` 下的对应冒烟脚本；脚本清单见「常用命令」。
