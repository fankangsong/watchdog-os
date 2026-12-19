# AGENTS.md — 给 AI 的项目约束

watchdog-os 2.0.0（MIT）：系统监控面板 + Classicy 桌面（Monitor / Files / Editor / Printer / Ledger / Converter / Chat）。前端 React 19 + TS + Vite；后端 `server/index.ts` 只用 Node 内置模块，`tsc` 编成 `dist/server/*.js`。支持 `basePath`（如 `/tkp/`）与 PWA。Node ≥ 22.5，命令用 pnpm（package.json 脚本内部也调用 pnpm）。

## 事实来源

- Classicy API：`docs/classicy-agent-reference/AGENT-REFERENCE.md` 索引 + 42 份分册，按 § 检索；精确 props / 类型以 `node_modules/@classicy/classicy/dist/**/*.d.ts` 为准。禁止凭记忆写 `Classicy*`，禁止为对齐像素覆盖 `.classicy*` 内部视觉。
- 视觉（颜色 / 排版 / 控件 / 夜间 / 倍率）唯一事实来源：`docs/platinum-ui/platinum.md`，按 `## ` 标题检索，不要整篇读入。
- UI 开发方法：`skills/platinum-ui/SKILL.md`——先写规格，再选组件、移植、接线、主题/倍率、验收台账。`demo/platinum-ui/` 仅是实现参考，不要把它共享的 `platinum/*.css` 全局引入 `web/`。
- 配置字段总览：`.env.example`（仓库无 `config.example.json`）。

## 架构硬约束

- 后端零第三方运行时依赖（TypeScript / tsx / @types 仅开发依赖）；`server/index.ts` 用 ESM 源码编译为 CommonJS。
- 静态资源唯一来源 `dist/client`；缺失时 `serveIndex` 返回 503。新资源走根 `index.html` 让 Vite 打进 `assets/`；保持 `vite.config.ts` 的 `publicDir: false` 与 `base: './'`。
- 鉴权只认 HttpOnly Cookie（`checkAuth`）：禁止新增 `Authorization` / `x-auth-token` 头鉴权、CORS 头或第三方 auth 中间件。静态入口不鉴权，登录态由前端 `probeAuth()` 调公开 `/api/auth/check` 判定；新增受保护接口用 `checkAuth`。所有新 API 挂在 `BASE` 前缀下。
- `web/` 按职责分目录，不在根平铺：`framework/` `desktop/` `apps/` `components/` `ui/` `common/` `api/` `utils/`；目录小写，组件 PascalCase，其他 camelCase，资源放 `assets/`。
- 次窗显隐一律条件渲染（`{open && <ClassicyWindow … />}`）：`ClassicyWindow` 挂载即 dispatch Open，打开 app 会把该 app 的 store 窗口 `closed` 置 false，不要依赖 Open/Focus 双发。
- 响应式集中在 `web/utils/responsive.ts`（<768 mobile / 768–1024 tablet / >1024 desktop）；组件不各自监听 resize，不用 CSS `!important` 改窗口几何。

## 会话安全（改动前必读）

- `PASSWORD` 未配置即退出，无默认口令；单用户模型。`LOGIN_USERNAME` 留空 = 纯密码模式，代码里不写死 `admin` 等账号名。
- 签名固定 HS256：`verifyJwt` 不读 `header.alg`，`timingSafeEqual` 比较，`exp` 必须为有限数字。
- 会话探测只用 `/api/auth/check`（恒 200 `{ authenticated }`）；不要拿 `/api/metrics` 等受保护接口探测（401 会被当会话失效触发登出）。探测异常按「已登录」处理，交给后续接口自然报错。
- `/api/login` 响应只有 `{ ok, expiresIn }`；token 只在 `Set-Cookie`（`Path=BASE; HttpOnly; SameSite=Lax` + 策略性 Secure）。
- 记住密码 = 长期 token + 设备绑定：`web/utils/device.ts` 写 JS 可读 Cookie `sp_did`，`deviceDigest(req)` 派生 `dfp`；签发与 `checkAuth` 必须共用此函数。payload 含 `sub`/`dfp`/`pwd`/`rmb`，绝不放明文密码。`ensureDeviceCookie()` 必须在 `main.tsx` 首屏渲染前同步调用。
- `/api/logout` 幂等、不要求会话、恒 200 清 Cookie。前端 `web/common/session.ts` 清会话相关 localStorage 并 `location.replace` 整页重载。**401 绝不再发 `/api/logout`**，只走 `endSession()`；只有 Sign Out 菜单才 POST。启动探测 `probeAuth()` 的 401 豁免必须保留，否则形成 401↔重载死循环。
- `sharedPoll.ts` 新订阅要清掉上一会话残留的 `error`（`monitorPoll`/`printerPoll` 是模块单例），否则刚登录就被踢。
- `Desktop.tsx` 的 `AppleMenuLogoutItem` 每次挂载先删同 id 旧项再重建：持久化菜单里函数会丢失，残留项点击无反应。
- 终端 WS 鉴权后校验 `Origin`（缺 Origin 放行，跨站拒绝；反代/跨协议配 `PUBLIC_ORIGIN`），拒绝时返回明确 401/403/503，不要静默 destroy。ttyd 只监听 `127.0.0.1`，面板 WS 必须过 JWT。直连 ttyd `/ws` 无需凭据是可接受风险（单机单用户）；一旦出现多用户/本机不可信进程/SSRF/非回环监听，须给 `startTtyd()` 加 `-c` 并让 `proxyTerminalToken()` 注入 Basic 头。

## 配置

`.env` 唯一来源（同名环境变量优先）：未设置与空串视为未设置，非法值打 `[warn]` 回落。新增项用 `server/config.ts` 的 `envStr` / `envInt` / `envBool` / `envJsonArray` / `envClampedInt`，不要裸写 `process.env.X`，并同步 `.env.example`。`FS_ROOTS`（文件白名单）≠ `DISK_MOUNTS`（采样目标）。生产 systemd 加 `EnvironmentFile=/root/watchdog-os/.env`。

## UI 规则

- 外壳（桌面 / 菜单栏 / 窗口框 / 滚动条 / 对话框壳 / 主题 token）由 Classicy 原生负责；内容区用自有命名空间（现有 `wd-*`，新代码 `pt-*`），只读 Classicy 主题变量。字面量只在主题层，不写死颜色 / 字号 / 字体到 JSX；中文回落用 `web/utils/fontStacks.ts` 的 `CJK_MONO_FALLBACK`。
- 1px 线必须是独立 box 的 border；canvas 按整设备像素绘制，禁止拉伸；验收 1 / 1.25 / 1.5 / 2 倍，遵守 `prefers-reduced-motion`。没有 hover 态，只有按下 `:active`（菜单行等明确例外除外）。
- 菜单：应用只提供 `appMenu` 且用 `useMemo`，系统渲染菜单栏。Sign Out 仅由 `Desktop.tsx` 注入；Help 经 `useClassicyHelpMenu` 注册。菜单项 id 为 `<app前缀>-m-<命令>`，分隔线 `{ id: 'spacer' }`；英文 Title Case、动词开头，弹对话框的命令加 `…`、破坏性命令先确认；切换态用 `checked`（同菜单所有项显式声明）；快捷键用 `⌘`/`⇧`/`⌥`/`⌃` 字形；不可用项置 `disabled` 而非隐藏。
- PWA：`pwa/` 的 manifest 与 `sw.js` 必须在 basePath 根且内部用相对 URL `./`；后端零鉴权放行，manifest / sw.js 设 `no-cache`；`web/utils/pwa.ts` 仅生产注册。改图标或 manifest 后必须重新 build。

## 验证

改动后跑 `pnpm typecheck` 与 `pnpm build`；按改动范围运行 `test/` 下的冒烟脚本（自起服务类无需准备；连接既有服务类需 `$env:PASSWORD='<密码>'`）。PWA 用 `node test/test-pwa.js`（未 build 时 SKIP）；会话用 `node test/test-smoke.js`。提交前 `node scripts/check-commit-env.mjs`。测试放 `test/`，运维/同步脚本放 `scripts/`；注释与提交信息用中文。
