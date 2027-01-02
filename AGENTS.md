# AGENTS.md — 给 AI 的项目约束

watchdog-os 2.0.0（MIT）：系统监控面板 + Classicy 桌面（Monitor / Files / Editor / Printer / Ledger / Converter / Chat）。前端 React 19 + TS + Vite；后端 `server/index.ts` 只用 Node 内置模块，`tsc` 编成 `dist/server/*.js`。支持 `basePath`（如 `/tkp/`）与 PWA。Node ≥ 22.5，命令用 pnpm（package.json 脚本内部也调用 pnpm）。

## 事实来源

- Classicy API：`docs/classicy-agent-reference/AGENT-REFERENCE.md` 索引 + 42 份分册，按 § 检索；精确 props / 类型以 `node_modules/@classicy/classicy/dist/**/*.d.ts` 为准。禁止凭记忆写 `Classicy*`，禁止为对齐像素覆盖 `.classicy*` 内部视觉。
- 配置字段总览：`config.example.yaml`（唯一配置模板；运行时文件为 `~/.watchdog-os/config.yaml`）。

## 架构硬约束

- 后端零第三方运行时依赖（TypeScript / tsx / @types 仅开发依赖）；`server/index.ts` 用 ESM 源码编译为 CommonJS。
- 静态资源唯一来源 `dist/client`；缺失时 `serveIndex` 返回 503。新资源走根 `index.html` 让 Vite 打进 `assets/`；保持 `vite.config.ts` 的 `publicDir: false` 与 `base: './'`。
- 鉴权只认 HttpOnly Cookie（`checkAuth`）：禁止新增 `Authorization` / `x-auth-token` 头鉴权、CORS 头或第三方 auth 中间件。静态入口不鉴权，登录态由前端 `probeAuth()` 调公开 `/api/auth/check` 判定；新增受保护接口用 `checkAuth`。所有新 API 挂在 `BASE` 前缀下。
- `web/` 按职责分目录，不在根平铺：`framework/` `desktop/` `apps/` `components/` `ui/` `common/` `api/` `utils/`；目录小写，组件 PascalCase，其他 camelCase，资源放 `assets/`。
- 次窗显隐一律条件渲染（`{open && <ClassicyWindow … />}`）：`ClassicyWindow` 挂载即 dispatch Open，打开 app 会把该 app 的 store 窗口 `closed` 置 false，不要依赖 Open/Focus 双发。
- 响应式集中在 `web/utils/responsive.ts`（<768 mobile / 768–1024 tablet / >1024 desktop）；组件不各自监听 resize，不用 CSS `!important` 改窗口几何。

## 会话安全（改动前必读）

- 访问密码与 JWT 密钥来自 `~/.watchdog-os/config.yaml`（`system.auth.password` / `system.auth.jwtSecret`），无默认口令；单用户模型。`system.auth.username` 留空 = 纯密码模式，代码里不写死 `admin` 等账号名。
- 首次运行 Setup Mode：`~/.watchdog-os/config.yaml` 不存在时服务进入引导模式，前端登录前强制 Setup Assistant。公开接口仅 `/api/health`、`/api/auth/check`、`/api/setup/*`、`/api/logout` 与静态/PWA 资源；登录与其余受保护 API（含 WS）一律 503。引导提交写入配置，监听参数未变时热切换，变更需重启（restartRequired 期间同样 503）。配置文件存在但 YAML 损坏、缺少访问密码或 jwtSecret 不足 32 字节时启动即 fail-fast 退出，不回落 Setup Mode。
- 配置运行时读取：`server/config.ts` 导出 `cfg` 与 `getJwtSecret` / `getJwtExpires` / `getRememberExpires` / `getCookieSecureMode` / `getOriginAllowList` / `getFsRoots` 等 getter，鉴权与路由必须经 getter 读取以支持配置热更新，不要缓存启动期值。
- 签名固定 HS256：`verifyJwt` 不读 `header.alg`，`timingSafeEqual` 比较，`exp` 必须为有限数字。
- 会话探测只用 `/api/auth/check`（恒 200 `{ authenticated }`）；不要拿 `/api/metrics` 等受保护接口探测（401 会被当会话失效触发登出）。探测异常按「已登录」处理，交给后续接口自然报错。
- `/api/login` 响应只有 `{ ok, expiresIn }`；token 只在 `Set-Cookie`（`Path=BASE; HttpOnly; SameSite=Lax` + 策略性 Secure）。
- 记住密码 = 长期 token + 设备绑定：`web/utils/device.ts` 写 JS 可读 Cookie `sp_did`，`deviceDigest(req)` 派生 `dfp`；签发与 `checkAuth` 必须共用此函数。payload 含 `sub`/`dfp`/`pwd`/`rmb`，绝不放明文密码。`ensureDeviceCookie()` 必须在 `main.tsx` 首屏渲染前同步调用。
- `/api/logout` 幂等、不要求会话、恒 200 清 Cookie。前端 `web/common/session.ts` 清会话相关 localStorage 并 `location.replace` 整页重载。**401 绝不再发 `/api/logout`**，只走 `endSession()`；只有 Sign Out 菜单才 POST。启动探测 `probeAuth()` 的 401 豁免必须保留，否则形成 401↔重载死循环。
- `sharedPoll.ts` 新订阅要清掉上一会话残留的 `error`（`monitorPoll`/`printerPoll` 是模块单例），否则刚登录就被踢。
- `Desktop.tsx` 的 `AppleMenuLogoutItem` 每次挂载先删同 id 旧项再重建：持久化菜单里函数会丢失，残留项点击无反应。
- 终端 WS 鉴权后校验 `Origin`（缺 Origin 放行，跨站拒绝；反代/跨协议配 `system.auth.publicOrigin`），拒绝时返回明确 401/403/503，不要静默 destroy。ttyd 只监听 `127.0.0.1`，面板 WS 必须过 JWT。直连 ttyd `/ws` 无需凭据是可接受风险（单机单用户）；一旦出现多用户/本机不可信进程/SSRF/非回环监听，须给 `startTtyd()` 加 `-c` 并让 `proxyTerminalToken()` 注入 Basic 头。

## 配置

运行时业务配置唯一来源是 `~/.watchdog-os/config.yaml`（默认目录 `~/.watchdog-os`，原子写入并保持文件 `0600` / 目录 `0700`）。`WATCHDOG_HOME` 仅作为测试/隔离时覆盖配置目录的接缝，不是业务配置项。
监听参数 `HOST` / `PORT` / `BASE_PATH` 属于启动期配置：读取同名环境变量与项目根 `.env`（模板见 `.env.example`；`WATCHDOG_ENV_FILE` 仅作测试路径覆盖），优先级为 环境变量 > `.env` > `config.yaml` 的 `system.server`（兼容回退）> 默认值；其余业务配置不读取环境变量。`.env` 只读取这三个键，出现其他键仅 `[warn]` 忽略。Setup 不接收、不修改监听参数，提交后直接热切换到登录页，不存在「等待重启」状态（修改 `.env` 后仍需重启进程生效）。

- 结构分 `system` 与 `apps` 两级，字段总览以 `config.example.yaml` 为准；新增或调整字段必须同步该模板。
- `system`：`schemaVersion`（内部结构版本，当前 2；旧配置无版本号加载时一次性迁移 `apps.terminal.enabled=true`，后续用户显式关闭会以 v2 保留）、`server`（port / host / basePath，运行时为启动期 env/.env 解析结果，Setup 写入时回填当前生效值作回退）与 `auth`（password / username / jwtSecret / jwtExpiresIn / rememberExpiresIn / cookieSecure / publicOrigin）。首次由 Setup Assistant 写入 auth（与当前监听参数、apps 默认值）；监听参数修改请改 `.env` 或环境变量后重启进程。
- `apps`：monitor / files / editor / converter / camera / printer / ledger / terminal / shortcuts / chat / notifications。Camera 仅支持 Linux 服务器（V4L2 + 系统 ffmpeg，单管理器独占摄像头），照片存 `~/Pictures`、视频存 `~/Videos`；Windows 返回 `supported:false`。完成系统引导时自动初始化为默认值并落盘（Terminal 默认开启）；各应用首次打开不要求已有配置（缺失字段由 `server/config.ts` 的 `normalizeRawConfig` 回退默认值）。进入桌面不自动启动任何应用（`web/desktop/Desktop.tsx` 的 `resetRestoredDesktopApps()` 在挂载前关闭 classicy 持久化恢复的打开应用），只有用户主动打开应用时才检查配置/弹引导。**显式例外**：Stickies（`web/apps/stickies`，`stickies.app`）便签存于 `<WATCHDOG_HOME>/notes.json`（`/api/notes`，JWT 鉴权），进入桌面时只自动恢复 `pinned=true` 的便签浮动小窗，绝不自动打开管理主窗口；Pin 便签点关闭盒只取消 Pin 不删除数据，数据删除只在管理器确认后执行。通知宿主 `NotificationHost`（`web/desktop/NotificationHost.tsx`，`extension` 后台 `ClassicyApp` `notify-host.app`，不进 Applications）进入桌面即常驻：只负责菜单栏铃铛角标、非模态 Toast、到点提醒串行 `ClassicyAlert` 与 SSE（`/api/notifications/stream`）订阅，绝不自动打开通知中心主窗口；通知中心（`web/apps/notifications`，`srv-notifications.app`）仅在用户点铃铛/Toast/提醒或主动打开时出现。`apps.notifications` 只存策略（总开关、提示音、`toastDurationMs`、免打扰 `dndEnabled`/`dndStart`/`dndEnd`、`missedGraceMinutes`、保留策略与 `sources.{monitor,certs,reminders}`），热更新生效；通知历史、提醒列表与 `seq` 持久化在 `<WATCHDOG_HOME>/notifications.json`（原子写、0600，损坏备份），服务端调度器与规则引擎在关闭浏览器后仍照常触发落盘；不做 Web Push / `Notification.requestPermission`；首拉绝不重播历史 Toast/声音（仅宽限期内 `missed` 未读提醒合并补一张汇总卡），详细约定见 `docs/notifications.md` 与 `docs/design-guide.md` §17。**后续给任何应用接入通知/提醒前必须先读 `docs/notification-integration.md`**：通知统一由后端 `createNotification()` 落盘 + SSE 推送或经服务端提醒调度器触发，禁止前端自建 Toast 或用 `setTimeout` 模拟定时提醒；扩展跳转白名单 / 来源开关 / `NotificationSource` 时按该文档 §6 清单同步前后端与配置校验。Chat 启动时检查 Hermes Proxy 必填项（Base URL / API Key / Model；API Key 仅接受可见 ASCII）并强制引导，缺失时显示可关闭的 Chat Setup（关闭即退出 Chat 应用，下次打开重新引导）；Printer 首次打开且 `cupsUrl` 为空（未添加 CUPS 服务器）时自动显示 Add CUPS Server 引导（仅 CUPS URL 必填，用户名/密码可选；保存后 `/api/printer/refresh` 立即探活，同时把 `apps.printer.printers` 重置为 `null` 管理全部打印机）。`apps.printer.printers` 为 `null` 时管理 CUPS 全部打印机，为数组时仅管理列出的打印机；每张打印机卡片的 `Delete…` 只从 `config.yaml` 的该列表移除这台打印机（不调用 CUPS 删除接口，CUPS 中的打印机保留）。个性化在各应用的 Settings 菜单完成。
- 校验与归一：`server/config.ts` 的 `normalizeRawConfig` 对缺失字段补默认、类型/范围非法打 `[warn]` 后回落或收敛、未知字段告警忽略；启动时 YAML 解析失败、缺少 `password` 或 `jwtSecret` 不足 32 字节直接 fail-fast 退出。
- 应用配置 API：`GET/PUT /api/config/apps/:app`（`checkAuth` 鉴权，`server/api/config.ts`）——局部合并、严格校验（400 + `field`）、敏感字段脱敏（返回 `secrets` 布尔标记，不回传明文）、返回 `restartFields` / `restartRequired`；仅写 `apps` 段并保持 `system` 不变。`apps.files.fsRoots`（文件白名单）≠ `apps.monitor.diskMounts`（采样目标）。
- 敏感字段：printer 的 `cupsPassword` 持久化在 `config.yaml`（0600，仅服务端读取，API 脱敏，不写日志），通过 `PUT /api/config/apps/printer` 设置/清空；修改 `cupsUrl` / `cupsUser` 或登出都不清空密码（移除内存 `cupsSession` 与 `/api/printer/password`）。`apps.chat` 的 hermes API Key / Sessions API Key 仅服务端持有并在响应中脱敏。JWT 密钥轮换用 `node scripts/rotate-jwt-secret.mjs`（重启后生效）。
- 生产 systemd 可继续用 `EnvironmentFile` 注入 `HOST` / `PORT` / `BASE_PATH`，服务也会自动读取项目根 `.env`；认证与业务配置始终由 `~/.watchdog-os/config.yaml` 提供。

## UI 规则

- UI 改动按 `docs/ui-design-process.md` 五阶段流程执行（定型 → 对齐 → 生成 → 自检 → 验收）：B/C 类改动先写「UI 变更说明」再写码，Classicy 用法先查 AGENT-REFERENCE §4 分册与 d.ts，完成后跑 `pnpm check:style` 并过走查表。
- 外壳（桌面 / 菜单栏 / 窗口框 / 滚动条 / 对话框壳 / 主题 token）由 Classicy 原生负责；内容区用自有命名空间（现有 `wd-*`，新代码 `pt-*`），只读 Classicy 主题变量。字面量只在主题层，不写死颜色 / 字号 / 字体到 JSX；中文回落用 `web/utils/fontStacks.ts` 的 `CJK_MONO_FALLBACK`。
- 1px 线必须是独立 box 的 border；canvas 按整设备像素绘制，禁止拉伸；验收 1 / 1.25 / 1.5 / 2 倍，遵守 `prefers-reduced-motion`。没有 hover 态，只有按下 `:active`（菜单行等明确例外除外）。
- 菜单：应用只提供 `appMenu` 且用 `useMemo`，系统渲染菜单栏。Sign Out 仅由 `Desktop.tsx` 注入；Help 经 `useClassicyHelpMenu` 注册。菜单项 id 为 `<app前缀>-m-<命令>`，分隔线 `{ id: 'spacer' }`；英文 Title Case、动词开头，弹对话框的命令加 `…`、破坏性命令先确认；切换态用 `checked`（同菜单所有项显式声明）；快捷键用 `⌘`/`⇧`/`⌥`/`⌃` 字形；不可用项置 `disabled` 而非隐藏。
- PWA：`pwa/` 的 manifest 与 `sw.js` 必须在 basePath 根且内部用相对 URL `./`；后端零鉴权放行，manifest / sw.js 设 `no-cache`；`web/utils/pwa.ts` 仅生产注册。改图标或 manifest 后必须重新 build。
- 图标：通用自绘图标在 `web/ui/icons/`（`registry.ts` + `glyphs.tsx` + `assets/`）；Pixelarticons 从 `pixelarticons/react` 具名导入（禁止从包根导入，包根依赖 Node fs），用 `web/ui/icons/pixelart.tsx` 的 `PixelArtIcon` 统一默认 24×24 与 `crispEdges`，尺寸优先取 24 的整数倍（24 / 48 / 96），20px 状态栏等小槽位可用 12px（24 网格偶像素图标仍落在整像素上），颜色随 `currentColor`。Icons 应用内 Pixelarticons 全量数据由 `pixelartData.ts` 动态懒加载，不进入首屏。

## 验证

改动后跑 `pnpm typecheck`（增量：client 走 `tsc -b` 未变更时整项目跳过，server 走 tsc 增量只重查变更文件；缓存 tsbuildinfo 在 node_modules/.cache，不入库）；UI 样式改动另跑 `pnpm check:style`（Classicy 规范机检，`scripts/lint-style.mjs`，默认只检查 git 新增/改动的 CSS，全量扫描加 `--all`，违规须清零或确认为脚本头白名单例外）。按改动范围运行 `test/` 下的冒烟脚本：自起服务类通过 `test/helpers/test-config.js` 在临时目录生成 `config.yaml` 并用 `WATCHDOG_HOME` 隔离，无需准备；连接既有服务类仍需 `$env:PASSWORD='<访问密码>'` 作为测试客户端输入（填入已配置服务的登录密码）。PWA 用 `node test/test-pwa.js`（未 build 时 SKIP）；会话用 `node test/test-smoke.js`；配置/引导用 `node test/test-yaml-config.mjs`、`node test/test-setup-api.js`、`node test/test-app-config-api.js`。提交前 `node scripts/check-commit-env.mjs`。测试放 `test/`，运维/同步脚本放 `scripts/`；注释与提交信息用中文。
