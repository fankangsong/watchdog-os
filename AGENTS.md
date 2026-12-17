# AGENTS.md — watchdog-os 项目指南

本文件为 AI 编码代理（以及新加入的开发者）提供本项目的关键上下文。修改代码前请先阅读本文件。

## 项目概述

**watchdog-os** 是一个系统探针监控应用（Classicy 桌面版），用于采集并展示服务器的 CPU / 内存 / 交换分区 / 硬件温度 / 磁盘使用率 / Docker 容器 / 进程列表等指标。

- 版本：2.0.0，许可证：MIT
- 前端：React 19 + TypeScript + Vite，UI 组件库为 `@classicy/classicy` 4.7.4 + `@classicy/appearance-platinum` 4.7.4（Platinum / Mac OS 9 桌面风格；保持原生样式，见「Classicy 组件库与原生样式」）
- 后端：`server/index.js` —— **零依赖** Node.js 原生 HTTP 服务（无 Express 等框架）
- 部署：支持 basePath 子路径（如 `/tkp/`），可置于 Nginx 反向代理之后；Linux 下通过 systemd（`run.sh` 管理 `watchdog-os` 服务）

## Classicy 组件库与原生样式

- **版本固定**：`@classicy/classicy` 与 `@classicy/appearance-platinum` 必须同版本（当前均为 4.7.4，release "Vanguard"）。核心包从 3.0.0 起改为作用域包 `@classicy/classicy`，旧包 `classicy` 停在 2.1.8；一律用 `@classicy/classicy` 前缀导入，不要靠更新旧包追版本。
- **入口 import 固定**（`src/main.tsx`，顺序不可省）：`classicy.css` → `classicy-platinum.css` → `classicy-platinum.fonts.css` → `import '@classicy/appearance-platinum'`（注册外观包副作用）→ 本项目 `styles.css`。漏掉外观包注册会退回核心默认外观，与官方 demo 不一致。
- **Vite**：`vite.config.ts` 的 `optimizeDeps.exclude` 必须排除 `@classicy/classicy` 与 `@classicy/appearance-platinum`，否则 dev 预打包会破坏外观包入口与字体资源。
- **原生样式优先**：所有 Classicy 组件（按钮面色 / 按下态 / 禁用态、字体栈、表格、桌面图标、菜单、PopUpMenu、Alert、窗口内容区等）一律使用 Classicy + appearance-platinum 的原生表现。`styles.css` **不含任何 `.classicy*` / `#classicy` 选择器**；历史上为 0.79 写的覆盖补丁、以及窗口内容高度链、表格高度、标签页布局、移动端窗口全屏等布局脚手架均已删除（第二档清理，2026-12-17）。
- **`styles.css` 只保留**：`sp-` 前缀的自绘控件样式、纯 `sp-` 元素的滚动/布局定位、`@font-face` / CSS 变量，以及为无 Desktop 页面（LoginApp）补齐的 Platinum CSS 变量。自绘样式一律 `sp-` 前缀，**禁止写 classicy 内部类选择器**。
- ⚠️ **第二档清理的后果**：Classicy 窗口内容区恢复原生 `display:block + height:100%`，自研 App 的内容高度链（Monitor / Finder / Converter / Audit / Ledger 的表格撑满与内部滚动、工具栏带不随内容滚动）不再生效——这些 App 在窗口内可能出现内容溢出 / 双滚动条 / 工具栏随内容滚动；需要在组件层用原生支持的插槽或 `sp-` 自绘容器重构，不要再用 CSS 覆盖 Classicy 内部类。移动端 / 平板档的窗口全屏化、桌面图标隐藏、菜单栏精简等规则一并删除，`src/mobile/` 的外壳与真实窗口布局需重新设计；`docs/mobile-adaptation.md` 描述的是清理前的历史方案，不代表当前状态。
- **破坏性变更（升级时踩过的坑）**：`apps[id].windows` 由数组改为按 window id 组织的 record（用 `listAppWindows` / `getAppWindow` helper）；`ClassicyInput.isDefault` 已移除；`ClassicyIcons.system.desktop.trashEmpty` 不再是核心导出。升级前须逐份读 2.1→3.0 / 3.x→4.0 release notes；4.0 移除了 `@classicy/classicy/fonts` 与 `dist/fonts.css`。

## 常用命令

```bash
npm run dev       # 启动 Vite 开发服务器（端口 5173，/api 代理到 127.0.0.1:3000）
npm run build     # 构建产物到 dist/
npm run preview   # 预览构建产物
npm start         # 启动生产后端（node server/index.js，默认端口 3000；需先配好 PASSWORD 与 JWT_SECRET）
npm run secret:rotate                 # 生成新 JWT_SECRET 并写回 .env（-- --dry-run 只生成不写；轮换后所有会话失效，需重启服务）
node scripts/check-commit-env.mjs     # 提交前检查 .env 中的值 / 硬编码密钥（.githooks/pre-commit 自动调用）
node test/test-fs-api.js            # 文件管理 API 冒烟测试（自起自停 server 子进程）
node test/test-mounts-api.js        # 网络挂载 API 冒烟测试（SMB/WebDAV 连接 CRUD、鉴权、密码隔离、输入校验；不执行真实 mount）
node test/test-runner-api.js        # Runner API 冒烟测试（自起自停 server 子进程，无 bash 时跳过）
node test/test-archive-api.js        # 压缩/解压 API 冒烟测试（NDJSON 进度流、Zip Slip、并发单槽、abort 清理、压缩↔解压往返）
node test/test-audit-log-api.js      # 登录审计 API 冒烟测试（临时 LOGIN_LOG_DIR：埋点/脱敏/401 去重/统计/CSV/保留期清理）
node test/test-chat-api.js          # Hermes 聊天代理 API 冒烟测试（自起 mock 上游）
node test/test-chat-sessions-api.js # Hermes 会话 API 冒烟测试
node test/test-terminal-ws.js [port]# 终端链路验证（直连 ttyd 端口：/token、WS 握手、ttyd 帧协议、输入回显；零依赖，默认 7681）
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

### Windows 本地联调终端功能（mock ttyd）

服务器上需真实安装 ttyd；Windows 本地可用 `tools/` 下的 mock 模拟 ttyd（HTTP /token + WebSocket 帧回显）：

```powershell
# 1. 编译（一次即可；源码 tools/mock-ttyd.cs，使用系统自带 C# 编译器）
C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /out:tools\ttyd.exe tools\mock-ttyd.cs

# 2. 启动服务（server/index.js 会自动把 tools\ttyd.exe 当作 ttyd 拉起，监听 127.0.0.1:7681）
$env:PASSWORD='test123'; $env:JWT_SECRET='dev-only-secret-0123456789abcdef0123456789'; $env:TERMINAL_ENABLED='true'
$env:TTYD_PATH='d:\fankangsong\watchdog-os\tools\ttyd.exe'
node server/index.js
```

然后访问 Dashboard 打开 Terminal 窗口，输入字符会被 mock 回显（`mock-ttyd shell ready` 横幅）。

> mock 遵守传入的 `-i` / `-p`（按实际端口注册 HttpListener 前缀），端口冲突等启动失败会写 stderr 并以退出码 1 结束——后端把 stderr 以 `[ttyd]` 前缀透传到日志，是排查「终端不可用」的第一手线索。旧版 mock 硬编码 7681 且吞掉异常，会抢占其他实例的端口并静默退出。

### Windows 本地联调终端功能（WSL 运行真实 ttyd）

比 mock 更接近生产：WSL 发行版（如 Ubuntu）内安装真实 ttyd，由 server/index.js 经 `wsl.exe` 拉起（`TTYD_WSL=1` / `terminal.wsl`，仅 Windows 生效，此时忽略 `TTYD_PATH`）。WSL2 会把 WSL 内监听的端口自动转发到 Windows 的 `127.0.0.1`，后端代理无需任何改动：

```powershell
# 1. WSL 内安装 ttyd（apt 或免 sudo 的静态二进制二选一）
wsl -e bash -lc 'sudo apt-get install -y ttyd'
# 或：
wsl -e bash -lc 'mkdir -p ~/.local/bin && curl -fsSL -o ~/.local/bin/ttyd https://github.com/tsl0922/ttyd/releases/download/1.7.7/ttyd.x86_64 && chmod +x ~/.local/bin/ttyd'

# 2. 启动服务（.env 加 TTYD_WSL=true，或临时设环境变量）
$env:PASSWORD='test123'; $env:JWT_SECRET='dev-only-secret-0123456789abcdef0123456789'; $env:TERMINAL_ENABLED='true'; $env:TTYD_WSL='true'
node server/index.js
```

- 实际启动命令为 `bash -lc 'pkill -x ttyd 2>/dev/null; exec ttyd -W "$@"' -i 127.0.0.1 -p <port> <ttydArgs...>`：先清理 WSL 内残留的 ttyd（server 被强杀后会遗留占用端口，下次启动自愈），再以登录环境拉起（`~/.profile` 的 PATH 生效，`~/.local/bin/ttyd` 可见）；`-W` 必需（ttyd 1.7.x 起默认只读，不加则键盘输入无效），要求 WSL 内 ttyd ≥ 1.7.x
- 终端 shell 由 `ttydArgs` 决定（默认 `["bash"]`），工作目录为项目目录（wsl.exe 继承 Windows cwd）；建议 `["bash", "-l"]` 对齐 ssh 登录环境
- ⚠️ `pkill` 不分端口：同机同时运行多个「负责拉起 ttyd 的 server/index.js 实例」（含 WSL 内原生运行的）会互相清理对方 ttyd 形成乒乓重启，请只跑一个实例

注意：项目同时存在 `package-lock.json` 和 `pnpm-lock.yaml`，优先使用 **npm**。

## 后端配置

**配置的唯一来源是项目根目录的 `.env`**（由 `server/config.js` 的 `loadEnv()` 读入 `process.env`，同名真实环境变量优先）。解析规则：**未设置与空串一律视为「未设置」并回退默认值**，非法值打 `[warn]` 后回落。（历史文档提到的 `config.example.json` 目前并不在仓库中，字段总览以 `.env.example` 为准。）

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
| 终端     | `TERMINAL_ENABLED` / `TTYD_PATH` / `TTYD_PORT` / `TTYD_ARGS`(JSON 数组) / `TTYD_CWD`（留空 = `~`）/ `TTYD_WSL`                     | `false` / `ttyd` / `7681` / `["bash"]` / 空 / `false`                           |
| Runner   | `RUNNER_ENABLED` / `RUNNER_SCRIPT`（必配绝对路径）/ `RUNNER_SHELL` / `RUNNER_MAX_LOG_BYTES`                                    | `false` / `''` / `bash` / `5242880`                                              |
| 打印机   | `PRINTER_ENABLED` / `PRINTER_INTERVAL` / `PRINTER_HISTORY_LIMIT`                                                               | `true` / `10000` / `200`                                                         |
| Hermes   | `HERMES_ENABLED` / `HERMES_BASE_URL` / `HERMES_API_KEY` / `HERMES_API_SERVER_KEY` / `HERMES_MODEL` / `HERMES_TIMEOUT_MS`       | `false` / `http://127.0.0.1:8642` / `''` / `''` / `hermes-agent` / `300000` |
| 用量     | `USAGE_ENABLED` / `DEEPSEEK_API_KEY` / `DEEPSEEK_BASE_URL` / `ZAI_API_KEY` / `ZAI_BASE_URL` / `USAGE_ENV_FILE` / `USAGE_TIMEOUT_MS`  | `false` / `''`（留空读本机 hermes 配置）/ `''`（hermes 配置值优先，默认官方）/ `''` / `https://open.bigmodel.cn` / `/root/.hermes/.env` / `15000` |

> `JWT_SECRET` 可用 `openssl rand -hex 32` 生成。**密钥与密码是两个独立秘密**：不要用密码派生密钥（旧实现下任意一个泄露的 token 都能离线反推密码），也不要复用同一字符串。换密钥等价于让所有人重新登录；改密码则不会影响已签发的 token（记住密码会话的 `pwd` 字段仅为因子声明，不参与 `checkAuth` 校验）。
>
> 登录名用 `LOGIN_USERNAME`（**无内置默认值**，与 `PASSWORD` 一样完全由部署者决定）：系统是**单用户**模型，不建多用户体系。留空 = 纯密码模式（不校验用户名，兼容只传 `password` 的老客户端）；配置后则要求提交的用户名精确匹配，缺用户名会 401。代码里绝不写死 `admin` 之类的账号名当作凭据的一部分。

> **生产部署**：配置只认 `.env`，systemd 建议加 `EnvironmentFile=/root/watchdog-os/.env`；`.env` 不在版本控制内，需手工维护。

> **新增配置项的规矩**：在 `server/config.js` 里用 `envStr` / `envInt` / `envBool` / `envJsonArray` / `envClampedInt` 声明（不要裸写 `process.env.X`，否则空串与非法值会静默污染配置），并同步更新 `.env.example`（当前仓库无 `config.example.json`，不必新建）。

Runner（脚本任务构建）：由 `RUNNER_ENABLED` / `RUNNER_SCRIPT` / `RUNNER_SHELL` / `RUNNER_MAX_LOG_BYTES` 控制，`RUNNER_SCRIPT` 为必配的脚本绝对路径且只接受服务端配置（客户端不可传路径）；日志写 `data/runner.log`（超过 `RUNNER_MAX_LOG_BYTES` 归档为 `.old`）。

登录审计日志：`server/api/audit.js` 把登录成功/失败、登出、受保护接口 401 按**本地日期**分文件写 `~/.watchdog-os/login-log/YYYY-MM-DD.jsonl`，保留 `LOGIN_LOG_RETENTION_DAYS` 天（启动时 + 跨天首次写入时清理）。三条硬约束：① 只记请求元信息，**绝不记录密码 / 哈希 / Cookie / Authorization**；② 写入 fire-and-forget，落盘失败只 `[warn]`，不得影响登录结果；③ 同 IP + 同路径 401 在 `LOGIN_LOG_401_DEDUPE_SEC` 窗口内合并为一条（登录失败不合并），否则前端页面级轮询在会话失效后会把日志刷爆并淹没真实撞墙信号。审查入口是桌面应用 `Audit Log`（`src/apps/AuditApp.tsx`，数据源 `GET /api/audit/login-log`，导出 `GET /api/audit/login-log.csv`）。完整字段、统计口径与异常判定见 `docs/login-audit-log.md`。

编辑器草稿（`server/api/drafts.js` + `server/lib/drafts.js`）：编辑中的未保存内容自动缓存到 `~/.watchdog-os/drafts/`（`DRAFT_DIR` 可覆盖），**不写 data.json**——正文最大 2MB，而 `saveUserData` 每次整体重读 + 重写 + 全量常驻内存，打字期每 2s 一次的写入会把偏好文件反复刷盘，且没有按条淘汰 / 过期的能力。每个草稿是一个自描述文件：`WDDRAFT/1\n{JSON 头}\n正文原文`，**不维护独立索引**——单文件让元数据与正文同生共死，配合「临时文件 + rename」原子写，崩溃最多残留 `.tmp`（启动清理）；列表只短读前 16KB 头部，正文一个字节都不读。API（全部先过 `checkAuth`）：`GET /api/drafts`（列表 + 源文件 `disk` 状态，不含正文）/ `GET /api/drafts/:id`（含正文）/ `PUT /api/drafts?path=&baseMtime=`（body 为 UTF-8 原文，>2MB 413）/ `DELETE ?path=`（幂等）/ `DELETE /:id` / `DELETE`（全部丢弃）。写 / 删走全局串行链（保证「保存成功后删」不会被在途写覆盖），读不进链。路径只作 sha1 键（win32 小写归一），**从不拼进文件名**，故无穿越面；**不校验 `FS_ROOTS`**（该 API 不读写目标路径，限制它只会让收窄根目录后的历史草稿删不掉）。容量：单份 2MB、`DRAFT_MAX_ENTRIES` 条、`DRAFT_RETENTION_DAYS` 天，启动时强制清理 + 每次写后节流 10 分钟清理。前端调度在 `src/editorDraft.ts`（2s 防抖 / 15s 不饿死 / 单飞合并 / 同内容去重 / 先写后删 / 失败暂停不刷请求），恢复**只由用户显式选择**（窗口首次打开提醒一次 + File > Restore Draft…），不自动载入。

## 会话鉴权安全约定

- **无默认口令**：`PASSWORD` 未配置时进程直接退出（内置默认口令会让「以为改了配置」的部署直接暴露在局域网）。
- **只认 Cookie**：`checkAuth` 仅从 HttpOnly 会话 Cookie 取令牌，**不接受** `Authorization: Bearer` / `x-auth-token`（令牌不应脱离浏览器使用）。脚本化调用请从 `/api/login` 的 `Set-Cookie` 取 `name=value` 段放到 `Cookie` 头。
- **会话探测走专用公开接口 `/api/auth/check`**（`server/router.js` 公开段 + `src/api.ts` 的 `probeAuth`）：恒 `200 { authenticated: boolean }`，不产生 401、不写审计、不返回主机名（匿名面不扩大——它只回答「你自己带来的 Cookie 是否有效」）。**不要**再拿 `/api/metrics` 之类受保护接口当探测：登录页访客每次打开都会落一条 `unauthorized` 审计（把「自己刷新页面」混进撞库信号），且已登录时白拉整份 metrics 响应体（含 history / processes / docker / printer）。探测在响应异常 / 网络异常时按「已登录」处理，交由后续接口自然报错。
- **令牌不回传**：`/api/login` 响应体只有 `{ ok, expiresIn }`，token 仅存在于 `Set-Cookie`；Cookie 属性为 `Path=BASE; HttpOnly; SameSite=Lax` + 按策略追加的 `Secure`。
- **记住密码 = 长期 token + 设备绑定**：勾选后签发 `REMEMBER_EXPIRES_IN`（默认 7 天）的 token，payload 含 `sub`（用户名）、`dfp`（设备指纹摘要）、`pwd`（密码因子摘要）、`rmb:true`；**绝不写入明文密码**（JWT 只是 base64url 编码，拿到 token 即可解码）。设备 ID 由前端 `src/device.ts` 生成并写入 JS 可读 Cookie `sp_did`（localStorage `wd-device-id` 为权威源，跨登出保留），`deviceDigest(req)`（`server/lib/auth.js`）从 `sp_did` 经 `HMAC-SHA256(JWT_SECRET)` 派生摘要——**登录签发与 `checkAuth` 必须共用此函数**，否则字节级不一致会导致 7 天免登失效。仅当 token 带 `dfp` 时 `checkAuth` 才校验设备，故普通 token 与只传 `{password}` 的老客户端完全兼容。无 `sp_did` 却勾选记住密码 → 400 + 审计 `missing-device`。设备绑定防的是「token 被单独拷到另一台机器」；`sp_did` 是 JS 可读的，会话不可吊销的取舍依旧成立。前端 `ensureDeviceCookie()` 必须在 `main.tsx` 首屏渲染前**同步**调用（不能放 useEffect），否则持有 remember token 的用户首次 `probeAuth()` 会被误判未登录。
- **WS 来源校验**：终端 WS 升级在鉴权之后额外校验 `Origin`（缺 `Origin` 放行以兼容 curl / 脚本；跨站来源一律拒绝）。反向代理或跨协议访问时显式配置 `PUBLIC_ORIGIN`（逗号分隔多域名）。**升级被拒时返回明确 HTTP 状态（401/403/503）而非静默断开**——静默 destroy 会被反代翻成 502 Bad Gateway，把「Origin 不匹配」掩盖成“连接失败”，是排障第一手线索；浏览器 Network 面板可直接看到被拒的状态码
- **签名校验固定 HS256**：`verifyJwt` 不读取 `header.alg`（`alg:none` 与 RS256→HS256 混淆攻击因此不成立），签名用 `timingSafeEqual` 常数时间比较，`exp` 必须为有限数字。
- **会话不可吊销**（已知取舍）：`/api/logout` 只清 Cookie，服务端无会话表，泄露的 token 在 `JWT_EXPIRES_IN` 内始终有效。缩短有效期是当前唯一的缓解手段。
- **登录审计不成为新的泄露面**：审计记录只含时间 / 事件类型 / 结果 / IP / UA / 路径 / 状态码 / 耗时，**永不写入密码、密码哈希、JWT、Cookie 值**（`test/test-audit-log-api.js` 有对应断言）；`/api/audit/*` 与其它接口一样先过 `checkAuth`（只认 Cookie），客户端不能传路径参数；CSV 导出对 `= + - @` 开头的值加 `'` 前缀防公式注入。
- **登出必须幂等**：`/api/logout` 刻意**不要求有效会话**，恒返回 `200` 并清 `Set-Cookie`（`Max-Age=0`）。若像普通接口那样先鉴权，过期 Cookie 就永远清不掉——浏览器每次轮询都 401，用户被卡在「桌面 ↔ 401」之间。仅在会话有效时写审计（避免未授权登出伪造日志）。
- **退出登录必须两端同时收口**（`src/session.ts`）：① 服务端清 Cookie；② 前端删除与会话相关的 localStorage（`classicyDesktopState` / `classicyStorage` / `classicyStorage:seq` / `srv-editor-recent` / `watchdog-chat-*`，纯外观偏好保留），再置一次性 `wd-signed-out` 标记并 `location.replace` 整页重载（只有重载才能清掉模块级单例里的上一会话数据）。**任一接口 401 走同一条路径**（`api.ts` 的 `unauthorized()` 统一通知，App 启动探测 `probeAuth()` 例外——它走 `/api/auth/check` 恒 200，本就产生不了 401；这个豁免必须保留，否则「未登录」会被当成「会话失效」形成 401↔重载死循环）。
- **401 绝不再发 `/api/logout`**：会话失效时应用只调 `onLogout()`（= `endSession`）。曾经的写法（MonitorApp / FinderApp / FinderBrowser / EditorApp / ConverterApp 各自 `await logout()` 再登出）会让一次 401 主动清掉仍在有效期内的 Cookie，把「一个过期请求」放大成「整轮接口 401 雪崩」，并在审计里写入并非用户主动的 logout 记录。只有苹果菜单 Sign Out 才 POST `/api/logout`（浏览器实测可断言：清掉 Cookie 让 `metrics` 变 401 后，网络面板里**没有** logout 请求，而点 Sign Out 恰好一次）。
- **轮询 store 的新订阅会清掉上一会话的 401**（`sharedPoll.ts`）：`monitorPoll` / `dockerPoll` / `printerPoll` 是模块级单例，`error` 会跨登录切换残留；若不清，组件挂载即读到旧的 `Unauthorized` 并立刻触发登出（表现为「刚登录就被踢出 / 登录后自动调用一次 logout」）。
- ⚠️ **classicy 持久化菜单项没有处理函数**：`classicyDesktopState` 会把 `systemMenu` / `appMenu` 序列化进 localStorage，而函数无法序列化——刷新后残留的 `Sign Out` 项只有 `{ id, title }`，点击毫无反应（历史 BUG）。因此 `Desktop.tsx` 的 `AppleMenuLogoutItem` **每次挂载都先剔除同 id 旧项再用新的 `onClickFunc` 重建**，不能写成「已存在就跳过」。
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
api/ # metrics / printer / terminal / runner / chat / fs / archive（压缩/解压）/ drafts（编辑器草稿缓存）/ audit（登录审计：JSONL 落盘 + 统计 + CSV）
src/ # React 前端源码
apps/ # 桌面应用窗口：MonitorApp（监控）、DockerApp（容器）、ImcolinApp、TerminalApp（终端）、FinderApp（Files，文件管理器）、EditorApp（文本编辑器）、RunnerApp（脚本任务构建）、PrinterApp（打印机）、ChatApp（聊天）、ConverterApp（HEIC 转 JPEG）、AuditApp（登录审计日志）
components/ # 展示组件：Gauge、HistoryChart、DockerTable、CodeEditor（CodeMirror 6 封装）、MarkdownPreview、各信息面板、AuditPanels / AuditTrendChart（审计表格与趋势图）
hooks/ # usePolling —— 数据轮询 Hook
mobile/ # 移动外壳（仅 <768px 挂载）：shellModel.ts 纯逻辑 / MobileShell 组合 / MobileHome 首页网格 / MobileHomeBar 返回首页（见下节「移动端 / 小屏适配」）
responsive.ts # 断点层：layoutForWidth 纯函数 + useViewport（matchMedia 单例）+ 写 html[data-wd-layout]
api.ts # 后端 API 封装（含 getTerminalToken、/api/fs/* 文件管理、/api/prefs/* 用户偏好、/api/drafts/* 编辑器草稿、/api/audit/* 登录审计）
editorDraft.ts # 自动草稿写入调度器（防抖 / 不饿死 / 单飞合并 / 先写后删，纯 TS 无 React 依赖）
finderPrefs.ts # Files 偏好外部 store（侧栏显隐 + 隐藏文件显示，经 /api/prefs/finder 落盘 ~/.watchdog-os）
editorBridge.ts # Finder → 文本编辑器 跨应用打开文件的联动桥
hostFsAdapter.ts # 已停用的 classicy FS Adapter（源码保留备查，接线已断开；见下节）
session.ts # 会话收尾：退出登录 / 任一接口 401 → 清本地会话存储 + 整页重载回登录页
Desktop.tsx # 桌面布局
LoginApp.tsx # 登录（标题固定 WatchDog OS：未登录不展示主机名；登录后由 MonitorApp 把文档标题同步为「WatchDog OS · 主机名」）
format.ts # 格式化工具
vite.config.ts # Vite 配置（见下方注意事项）
dist/ # 构建产物（勿手动修改）
test/ # 零依赖冒烟测试脚本（自起 server 子进程或连接既有服务）
pwa/ # PWA 静态资源：manifest + Service Worker 模板 + 像素图标（构建时由 vite 插件拷入 dist/，见下方 PWA 章节）
docs/ # design/ 交互设计参考图（外部范本）；design-spec.md 全套交互与设计规范；icon-pipeline.md 图标制作标准流程（32×32 规格、tools/pixel-icon.py 生成器、踩坑记录）
tools/ # 开发辅助工具；pixel-icon.py 图标生成器 + 自检（零依赖 Python，运行后自建 preview/ 预览目录）
skills/ # 项目级 CodeBuddy 技能；pixelart/ 为像素画技能（入口 SKILL.md，references/ 存 GUIDE 与引擎源码），经 .codebuddy/skills/pixelart 目录联接加载（.codebuddy/ 已入 .gitignore，联接不入库）
run.sh # Linux systemd 服务管理入口（保持项目根，不在 scripts/ 内）

```

### 内置 Finder / hostFsAdapter（已停用，2026-11-07）

- **不再读取宿主机文件系统**。`src/hostFsAdapter.ts` 与 `tools/cdp-fs-adapter-probe.mjs` 保留源码备查，但全部接线已断开：`main.tsx` 不再 `import './hostFsAdapter'`（模块级 `registerHostFsAdapter()` 不执行，启动时不再 reconcile 调 `/api/fs/list` 整树替换内存 FS）、`Desktop.tsx` 不再挂载 `HostFsLazyLoader`、`EditorApp` 移除 `classicyToHost` / `handlesFileTypes` / `openFiles` 联动、`GlobalShortcuts` 不再兜底聚焦 `Finder.app`
- 桌面与手机首页的 Macintosh HD 图标由 `Desktop.tsx` 的 `RemoveClassicySampleFinderIcon`（订阅式移除 `Finder.app` 桌面图标）与 `mobile/shellModel.ts` 的 `isHomeIcon` drive 过滤移除；文件管理统一走自研 Files（`srv-finder.app` / `FinderBrowser`）
- 后端 `/api/fs/*` **继续保留**：自研 Files、Converter 选文件、Editor 打开/保存、drafts 等都依赖它，勿删
- 如需恢复：接回 `main.tsx` 的 `import './hostFsAdapter'`、`<HostFsLazyLoader />` 与 EditorApp 的联动，参考引入提交 `b1c7ab2`

### 终端模块（TerminalApp + ttyd）

- `server/index.js` 启动时按 `terminal` 配置节 spawn ttyd 子进程（仅监听 127.0.0.1），收到 SIGTERM/SIGINT 时先 SIGTERM 清理子进程；ttyd 启动失败（未安装 / 端口被占用等）不会禁用终端，而是透传其 stderr 诊断信息并按 5s→60s 退避自动重试（主服务不受影响）
- **ttyd 启动与主服务硬解耦**（曾出现「ttyd 起不来，其他接口全 500」的误判）：`server.listen()` 先于一切后台模块，`terminal.startTerminal()` 延后一个 tick 并包 try/catch；另有进程级兜底——`uncaughtException` / `unhandledRejection` 打印堆栈后保持服务（60s 内连续崩溃 ≥10 次才退出交 systemd 重启），`server.on('error')` 对 EADDRINUSE 给出可操作的报错（含清理命令）而非裸堆栈。结论：ttyd 不可用时只有 `/api/terminal/*` 返回 503，其余接口必须照常 200
- ⚠️ **WSL 模式排障**：`wsl.exe -e bash -lc ...` 退出码 `4294967295`（0xFFFFFFFF）= WSL 侧根本没起来（未安装任何发行版等），并非 ttyd 自身问题；本机可 `wsl -l -v` 确认。修法：安装发行版 + WSL 内装 ttyd，或本地联调改用 mock（`TTYD_WSL=false` + `TTYD_PATH=tools\ttyd.exe`）
- ⚠️ **dev 模式「接口全 500」的另一常见源**：`vite.config.ts` 的 /api 代理目标跟随 `.env` 的 `PORT`（默认 3000）；后端实际端口与代理不一致时 Vite 会对所有 /api 返回 500，而后端其实健康
- 配置：`terminal.enabled`（默认 false，可用 `TERMINAL_ENABLED` 环境变量开启）、`ttydPath`、`ttydPort`（默认 7681）、`ttydArgs`、`wsl`（Windows 下经 WSL 运行 Linux 版 ttyd，见上文 Windows 联调章节）。⚠️ 端口不可与其他 ttyd 实例（如发行版自带的 `ttyd.service`）冲突，否则终端不可用
- `terminal.cwd`（`TTYD_CWD`）：ttyd 子进程的工作目录（终端启动后的默认路径）。留空 = 用户主目录；支持 `~` / `~/xxx`，相对路径按服务进程 cwd 解析。目录不存在或不是目录时 `[warn]` 并回退主目录（否则 spawn ENOENT 会进入无限退避重试）。WSL 模式下目录在 WSL 内解析：留空或 `~` 用 `$HOME`，配置值 `cd` 失败同样回退 `$HOME`
- `terminal.ttydArgs`：传给 ttyd 的要运行 shell 及参数，默认 `["bash"]`。⚠️ **坑**：ttyd 继承的是 systemd 的最小 PATH 且 `bash` 非登录 shell 不加载用户 profile，导致用户自行安装的命令（如 mise 管理的 `pi`、`~/.local/bin` 等）在 Dashboard 终端里「command not found」。服务器（tkp）上已改为 `TTYD_ARGS=["zsh","-l"]`（在远端 `.env` 配置，同步脚本不上传 `.env`，不会回退），使终端与 ssh 登录环境一致（交互式登录 zsh 会加载 `~/.zshrc`，含 `eval "$(mise activate zsh)"`）
- 鉴权：`/api/terminal/token`（HTTP 转发 ttyd /token）与 `/api/terminal/ws`（upgrade 裸 TCP 管道转发到 ttyd /ws）均先走 `checkAuth` JWT 校验（只认 Cookie），再判启用状态（401 优先于 503）；WS 升级在鉴权之后额外校验 `Origin`（见「会话鉴权安全约定」）。`503 Terminal disabled` 表示配置未启用，`503 Terminal unavailable` 表示 ttyd 进程未就绪（前端会显示浮层并每 5s 自动重连）
- 前端 `src/apps/TerminalApp.tsx`：xterm.js（@xterm/xterm + @xterm/addon-fit）直连代理后的 WebSocket，实现 ttyd 二进制帧协议（服务端首字节 `0` 输出 / `1` 标题；客户端 `0` 输入 / `1` resize + 首条 JSON 认证消息）。握手必须声明子协议 `tty`（`new WebSocket(url, 'tty')`），1.6.x / 1.7.x 均要求，否则连接会被立即关闭（黑屏无输出）
- **多窗口（File > New Window，⌘N）**：`TerminalApp` 为外壳（窗口注册表 `extraWins` + 应用级偏好/About/Help/Settings + File/Font 菜单），`TerminalWindow` 为每窗口组件（独立 xterm 实例 + ttyd WS 连接 + 会话，互不干扰；ttyd 每条 WS 各拉起一个 shell）。⚠️ 次窗一律**条件渲染**（classicy 0.79 挂载自发 `ClassicyWindowOpen`，app 重开时会把全部 store 窗口 `closed` 置 false，常驻次窗会跟着弹出抢焦点——勿改回「常驻渲染树 + Open/Focus」模式）；窗口 id `terminal-win-N` 单调递增不复用，避免与 store 残留记录相撞。⌘N 与 Copy/Paste 同模式：菜单项标 `nativeShortcut`（仅 macOS 展示字形），由各窗终端的 `attachCustomKeyEventHandler` 拦截（Windows/Linux 的 Ctrl+N 是 readline「下一行」，不绑定）。应用级注册只能在外壳做一次：`useClassicyHelpMenu` 卸载即删整个 app 的帮助项，每窗口重复注册会互相删。偏好（字号/字体/复制粘贴开关）为应用级，改 Font 菜单/Settings 会同步更新所有已开窗口的 xterm 选项（不重建终端、不断连）
- **WS 握手失败必须可见**：`ws.onerror` / `onclose`（未经 open 的关闭）与 `connect()` 的其余异常都会 `setError` 弹出浮层并接入 5s 自动重连——历史上只打 console，界面停在「只闪光标、无法输入、无任何反馈」；被替换/清理的连接（设置变更重建终端）不误报。ttyd 1.6.x 无凭据时 `/token` 返回 `{"token":""}`，URL 带空 token 不影响 1.6.x 握手（1.7.x 同样放行）
- WS 代理为裸 TCP 管道（`net.connect` 改写请求行后双向 pipe），不实现 WS 帧编解码；修改升级逻辑时保持 Cookie / `Authorization` / `x-auth-token` 均不外传给 ttyd、对端 socket 对称销毁

### Runner（脚本任务构建，RunnerApp + `/api/runner/*`）

- 后端 `server/index.js` 以 `spawn(shell, [脚本名])`（cwd 为脚本所在目录；用相对名 + cwd 而非绝对路径，兼容 Windows Git Bash 的 POSIX 路径限制）执行服务端配置的脚本（生产为 running_page 的 `build.sh`），stdout/stderr 合并落盘 `data/runner.log`，构建开始写分隔头、结束写 `[exit code N]`；同时只允许一个任务（内存单槽锁，重复触发 409），`SIGINT/SIGTERM/exit` 时对运行中任务 SIGTERM
- API（统一 `checkAuth`，401 优先）：`POST /api/runner/start`（立即返回不阻塞；未启用 503 `Runner disabled`、重复 409、脚本不存在 400）、`GET /api/runner/status?lines=N`（信息性接口，未启用也 200 返回 `enabled:false`；含 running/job/last 摘要与日志尾部，lines 上限 2000）、`POST /api/runner/stop`（SIGTERM 中断，空闲 409）
- 安全约定：脚本路径只来自服务端配置（`.env` 的 `RUNNER_SCRIPT`），客户端不可传路径；能触发 = 能登录（与终端/文件管理同级鉴权）
- 前端 `RunnerApp`：状态区（Idle/Running/上次结果）+ Build/Stop 按钮 + 等宽日志区；轮询间隔运行中 2s、空闲 10s，新日志自动滚底
- ⚠️ `build.sh` 含 `git push` 与 COS 上传等真实发布动作，Windows 本机验证 UI 时不要点击 Build

### 轮询架构（页面级共享轮询：src/sharedPoll.ts + src/polls.ts）

- **背景（docs/tasks.md 已修复的问题）**：`/api/metrics`、`/api/processes`、`/api/docker`、`/api/printer` 的轮询原挂在各 App 组件内（`usePolling`），生命周期受 classicy 窗口 / 应用开关影响（「APP 退出就不再轮询」）；且 MonitorApp / DockerApp 的源码注释对「窗口关闭后是否续轮」各说不一，属于未验证的臆断。现收敛为**模块级单例 store**，与 `favoritesStore` 同一模式（模块状态 + `useSyncExternalStore` 订阅），生命周期等同页面
- `createSharedPoll(fetcher, { intervalMs })`（sharedPoll.ts）：订阅即启动并立即首拉；**最后一个订阅者退出不停止**（退出 App / 关闭窗口 / 组件卸载均不中断，重开即有最新数据）；`setPaused` 暂停（停定时器、保留数据，Resume 恢复并立即拉一次）；`setIntervalMs` 改间隔（重启定时器并立即拉一次）；`reload()` 立即刷新（暂停中 no-op）；慢接口保护（上一次未返回则跳过本轮，不叠加请求）；快照对象无变更时引用稳定（`useSyncExternalStore` 契约）
- **401 自愈**：轮询抓到 `Unauthorized` 即停止（避免 401 风暴）并记入 `error`（各 App 的 401 → 登出逻辑不变）；重新登录后桌面重建、新订阅进来自动重置并重启
- `src/polls.ts` 单例：`monitorPoll`（metrics + processes 合并为一次轮询内的顺序两个请求，同一节奏）、`dockerPoll`、`printerPoll`；RunnerApp 的构建状态轮询保持组件级 `usePolling`（手动触发型界面，退出即停无妨）
- 回归测试 `node test/test-shared-poll.mjs`（零订阅者续轮 / 立即首拉 / 暂停恢复 / 改间隔 / 401 停止与重启 / 慢接口防叠加 / 快照稳定性 / reload 语义 / 端点接线）
- ⚠️ classicy 0.79 实测（读 dist 源码）：`ClassicyDesktop` 无条件渲染全部 App 子组件，`ClassicyApp` 仅在 `open` 时渲染其窗口子树——即「关窗口 / 退应用」本就不卸载 App 组件本身；共享 store 化之后该行为不再是轮询连续性的依赖项，后续换 classicy 版本或改桌面装配都不会 reintroduce 该问题

### Files（文件管理器，原 Macintosh HD）/ 文本编辑器（FinderApp / EditorApp + `/api/fs/*`)

- 后端 `server/api/fs.js` 的 `/api/fs/*` 全部零依赖实现且统一走 `checkAuth`：`list`（列目录，不传 path 返回允许根列表）、`read`（文本读取，2MB 上限 + NUL 字节二进制嗅探）、`raw`（原始流：仅图片内联供 `<img>` 预览，其余一律 `attachment` 下载防内联 XSS）、`write`（PUT 文本保存；`?create=1` 为新建语义，已存在返回 409）、`upload`（POST raw body 流式上传，50MB 上限，`?overwrite=1` 覆盖）、`mkdir` / `delete`（递归）/ `rename`、`copy`（POST `{ path, dir }` 递归复制文件/目录：同名**不覆盖**，按 Finder 惯例自动追加 ` copy` / ` copy 2` 后缀——扩展名前插入；目标目录位于源目录内部（含自身）时 400 防递归；根目录禁止复制；符号链接按链接本身复制，Windows 无权限时回退复制目标内容；失败清理半截副本）、`favorites`（GET/PUT，持久化到用户目录 `~/.watchdog-os/data.json`——与项目目录解耦，同步脚本/重部署不丢收藏；经 `server/lib/userdata.js` 合并写：保留文件内其它键，临时文件 + rename 原子写）
- 安全约定：所有路径经 `path.resolve` 规范化并校验在允许根内（`FS_ROOTS` 环境变量可覆盖，默认 Windows 为项目盘符 + C 盘、POSIX 为 `/`）；根目录禁止删除/重命名/复制；文件名清洗只取 basename
- ⚠️ **Windows ReFS/Dev Drive 坑**：刚写入文件的 `stat.size` 可能是预分配值（元数据延迟），`raw` 接口因此**不设 Content-Length**（chunked 读到 EOF）；`list` 的大小列在 Dev Drive 上刚写入时也可能短暂虚高，生产 Linux 无此问题
- **压缩 / 解压**（`server/api/archive.js` + `src/components/ArchiveDialog.tsx`）：右键菜单与 File 菜单的 `Extract…`（单个 `.zip` / `.tar.gz` / `.tgz`）与 `Compress…`（任意选中条目，格式 zip / tar.gz）
  - **协议：单请求 NDJSON 流**（`POST /api/fs/archive/extract|compress`，`Content-Type: application/x-ndjson`）。前端 `fsExtract` / `fsCompress` 返回 `{ promise, abort }`（与 `fsUpload` 同形），`await` 到 `done` 帧即完成，进度由 `progress` 帧实时回调——**没有 job id、没有轮询、没有 `/job` 接口**。取消 = `AbortController.abort()`，服务端 `res.on('close')` 杀进程并清理 `.wdpart-*`
  - **工具能力按探测分派，不按 OS 硬编码**：Windows 必须用 `%SystemRoot%\System32\tar.exe`（bsdtar，zip/tar.gz 通吃）；PATH 上的 `tar` 常是 Git 的 **GNU tar（不支持 zip）**，所以先跑 `--version` 判 `bsdtar`/`libarchive` 再决定；macOS 的 `/usr/bin/tar` 就是 bsdtar；Linux 用 tar + unzip / zip，busybox 的 `unzip` 不支持 `-Z1`，列表走「`-Z1` → `unzip -l` 解析 → total 未知」三级降级。能力不足时菜单项置灰，`GET /api/fs/archive/caps` 的 `hint` 给出对应安装命令
  - **进度**：先列条目拿 `total`，再按工具 verbose 输出逐行计数（`processed` 封顶 `total`，`percent` 封顶 99，完成才 100）。stdout 与 stderr **都**喂计数器（busybox tar 的 `-v` 走 stderr），取两者 max 而非求和，避免两路重复输出时翻倍
  - **安全**：解压前做 Zip Slip 校验——`\` → `/` 归一后拒绝绝对路径 / 盘符 / 任一段 `..` / NUL / 超长名字，命中即**整包拒绝**（不跳过单条）；路径复用 `FS_ROOTS` 白名单，JSON body 走 `fsResolveRaw`（**不做 URL 解码**，`50% off.zip` 里的 `%` 是字面量）
  - **落盘语义**：默认解到同目录同名子文件夹（` 2` / ` 3` 去重），先解到 `.wdpart-<jobId>` 再 `rename`，用户看不到半成品；自动目标在归档只有一个顶层目录时上提一层（避免 `sample/sample/`），显式目标保留归档原始结构。压缩重名自动 ` 2.zip`，绝不覆盖
  - **错误通道**：格式、越权、Zip Slip、缺工具、目标非空、并发单槽等**前置**失败返回普通 JSON 4xx/5xx（`{ code, error, hint?, detail?, dest? }`）；只有真正开始执行后才写流，执行期错误走 `{"t":"error"}` 帧。前端因此能区分「确认覆盖」与「执行失败」
  - ⚠️ **工具路径必须与参数成对**：`pickTool(caps, via)` 把 `via` 映射成实际二进制（`bsdtar`/`gnutar` → tar、`unzip` → unzip、`zip` → zip），`extractCommand`/`compressCommand` 再按**同一个 `via`** 拼参数。2026-11-18 线上事故：`pickTool` 漏了 `zip` 分支，Linux（有 Info-ZIP、`via='zip'`）拿到 `/usr/bin/tar` 的路径却传了 zip 的 `-r`，tar 报 `Options '-Aru' are incompatible with '-f -'`（该文案是 GNU tar 固定串，不代表真实参数）。现取不到路径直接 503，并有用例锁 `pickTool → cmd` 的映射
  - **locale / 文件名编码**：所有归档子进程统一 `LC_ALL=LANG=C.UTF-8`（探测 `/usr/lib/locale/C.utf8` 取名）并**清空 `LANGUAGE`**：① `C` locale 下 Info-ZIP 会把非 ASCII 名转义成 `#U9ad8…`（压缩带 UTF-8 标志、解压却按 ASCII 转换，往返必乱码）；② `LANGUAGE` 是 gettext 的优先变量（Ubuntu 中文环境常见 `LANGUAGE=zh_CN:zh`），不清空则即使 `LC_ALL=C` 也输出中文消息，`no space left` 之类关键字映射失效。`C.UTF-8` 的 `LC_MESSAGES` 无翻译（消息仍英文）+ 字符集 UTF-8，两个诉求同时满足
  - **Windows 风格 zip**：FAT host 的归档即使带 UTF-8 标志，Debian 的 Info-ZIP 仍可能按 OEM 解码成 `ф╕нцЦЗ`。列表阶段若条目名能干净按 UTF-8 解出（无 U+FFFD）且 `unzip -h` 表明支持 `-O`，解压时追加 `-O UTF-8`；GBK 名会含 U+FFFD → 不加，保持原样（要正确解 GBK 仍需人工 `-O CP936`）
  - **可观测**：每条归档命令 spawn 前打 `[archive] spawn <cmd> <args>`，失败另打 `[archive] <extract|compress> (<via>) failed: exit=… <stderr 尾部>`，`journalctl -u watchdog-os` 可直接复现
  - ⚠️ 并发为单槽（第二个请求 409 `BUSY`）；反代需 `X-Accel-Buffering: no`（已下发）+ 2s 心跳，否则进度会攒到最后一次性出现；zip 内非 UTF-8 文件名在 Linux 下可能乱码（依赖发行版 unzip 是否支持 `-O`，不做自动转码）；页面刷新/断网会丢失进行中的任务（单请求模型固有代价，服务端会杀进程并清 staging）
- **网络挂载 SMB / WebDAV**（`server/api/mounts.js` + `src/mountsStore.ts` + `src/components/NetworkDialog.tsx` + `scripts/mount-helper.sh`，详见 `docs/NETWORK_MOUNTS.md`）：Files 侧栏 Network 分区把远程共享挂到本机 `<MOUNTS_DIR>/<id>` 后即普通本地目录，Files 全部 `node:fs` 操作天然可用（前端零感知）。后端 `/api/mounts`（list/create/update/delete/mount/unmount + `/caps`）统一 `checkAuth`；连接配置存 `~/.watchdog-os/data.json` 的 `mounts` 键（**不含密码**），密码单独存 `~/.watchdog-os/mount-creds/<id>.cred`（600），任何响应都不回传密码。挂载经 `sudo -n mount-helper.sh` 提权，sudoers 只白名单该脚本、脚本内二次校验（挂载点必须是 MOUNTS_DIR 直接子目录且 id 为 slug，UNC/URL 协议/host 白名单，禁 URL 内嵌凭据）——**参数一律 execFile 数组传递，无 shell 拼接**。`<MOUNTS_DIR>` 在 `fs.js` 里并入 `FS_ROOTS`（Windows 下跳过，原生挂载仅 Linux），根列表把已挂载连接显示为网络磁盘条目。caps 只读探测区分「平台不支持/工具缺/cifs-davfs 缺/sudoers 未配」，状态读 `/proc/mounts` 无需 sudo；前端 store 8s 轮询发现掉线。启动恢复仅针对 autoMount 连接（内部 try/catch，无 sudoers 时只 warn 不阻断启动）。
  - ⚠️ **测试隔离坑**：`os.homedir()` 在 Windows 读 `USERPROFILE`、POSIX 读 `HOME`，自起服务做 userdata 隔离必须**两个都设**为临时目录，否则测试数据写进真实 `~/.watchdog-os/data.json`（`test/test-mounts-api.js` 已同时设置并在前后清理）
- 前端 `FinderApp`：默认图标视图（大图标 + 下方名称）/ 列表视图（ClassicyTable 多选：名称/大小/修改时间/权限，目录行内联展开），View 菜单切换并持久化。文件操作三路等价——**菜单栏**、**右键菜单**、**快捷键**：
  - **Edit 菜单自建并内联实现**（操作对象是文件选择而非文本框，不用 `useClassicyEditMenu`）：Cut ⌘X / Copy ⌘C / Paste ⌘V / Select All ⌘A / Delete… ⌘⌫（Delete 键同效），置灰规则按选中态/剪贴板/当前目录
  - 右键菜单：条目菜单（Open / Open with Editor / Download / Print… / Extract… / Compress… / Cut / Copy / Get Info… / Rename… / Delete…）绑定到**菜单作用对象**（右键时即时改选后的条目组）；空白处菜单（New Folder… / New Text File… / Upload File… / Paste / Refresh / Open Parent Folder）
  - 剪贴板为应用内 state（条目快照 + copy/cut 模式）：Paste 走 `/api/fs/copy` 服务端递归复制；**Cut = 先复制后删源**（复制失败不删源），粘贴后清空剪贴板；同名由服务端自动追加 ` copy` 后缀，无破坏性覆盖；剪切条目置灰（`sp-fm-icon-cut` / `sp-fm-row-cut`）直至粘贴或重新剪切
  - 快捷键经 window keydown 真实绑定（classicy 的 `keyboardShortcut` 仅作展示）：焦点在输入框/编辑器时放行，不劫持对话框内打字
  - 图标视图**拖拽框选**（rubber band，`handleIconsMouseDown`）：画布任意位置左键拖动超过 4px 即框选与矩形相交（含边缘相触）的条目；修饰键语义与单击一致——plain 整体替换、⇧ 在按下时的选中上**追加**、⌘/Ctrl 以按下时的选中为基座**取反**；Esc 取消并还原，窗口失焦收尾（保留结果）；选框 `.sp-fm-band` 绝对定位于画布内容坐标（含滚动偏移），命中测试取条目 `data-fm-item` 的客户区矩形，每帧结果与上次相同则跳过 setState；拖拽结束后尾随的那次画布 click 由 `bandDidDragRef` 吞掉，避免清空刚框出的选中（list 视图多选走 ClassicyTable 自身，无框选）。⚠️ 修饰键分支曾把 ⇧ 误实现为取反（与 ⌘ 同分支），表现是 shift 加选反而只留框选交集——用真实浏览器（Playwright 合成鼠标事件 + 页面侧 capture 埋点）定位
  - 上传用 XHR 出进度条，预览为独立 ClassicyWindow（图片内联 / Markdown 渲染可切源码 / 文本只读高亮）
  - 收藏夹：`src/favoritesStore.ts` 外部 store（`useSyncExternalStore` 订阅，经 `/api/fs/favorites` 持久化到 `~/.watchdog-os/data.json`，多窗口共享）。添加入口三处：右键文件夹条目（Add / Remove from Favorites）、右键空白处（当前目录）、工具栏 Favorites 按钮；菜单栏 Go 之后有 Favorites 菜单组（Open Favorites + 收藏路径列表 + Add/Remove Current Folder）。⚠️ 曾出现「添加 B 覆盖了刚添加的 A」（docs/tasks.md）：服务端 favorites 是**全量替换**语义，而旧 store 的变更既不与首次加载互等、提交也不串行、过期 GET 响应还会后落地覆盖新状态。现所有变更先进串行队列、队列内 `await ensureLoaded()` 后基于最新状态计算 next（加载失败则原样报错，不盲写），加载响应带世代号防过期覆盖；回归测试 `node test/test-favorites-store.mjs`。**收藏夹侧栏默认展开**（首次打开 Files 即「盘符根列表 + Favorites 目录」双栏）：显隐状态在 `src/finderPrefs.ts` 外部 store，经 `GET/PUT /api/prefs/finder` 持久化到 `~/.watchdog-os/data.json` 的 `finder` 键（键缺失 = 展开），工具栏最左侧 Sidebar 图标按钮与 Favorites 菜单的 Show/Hide 项共用同一状态；侧栏仍只在主窗口渲染（次窗口菜单项置灰）。View 菜单的 Show Hidden Files 也走同一 store，落 `finder.showHiddenFiles`（缺省 false），回归测试 `node test/test-finder-prefs-store.mjs`。浏览主体抽为 `src/apps/FinderBrowser.tsx`（按 `winId` + `initialPath` 多实例）：`FinderApp` 持主窗口（`fm-main`）、收藏夹列表窗口（`fm-favorites`，ClassicyTable，双击/Open 新开文件夹窗口）与收藏目标文件夹窗口注册表（`folderWinId(path)` 按路径生成 id，同路径复用仅聚焦）
- 前端 `EditorApp`：CodeMirror 6（`@codemirror/lang-*` 按扩展名动态 import，社区主题 `@uiw/codemirror-theme-*`：Dracula / GitHub Dark / GitHub Light / VSCode Dark），保存（Ctrl/Cmd+S）/撤销/重做/查找（Mod-F），Markdown 分栏预览（marked + DOMPurify）。**全部偏好**（主题/字号/字体/Word Wrap/Show Preview）经 `GET/PUT /api/prefs/editor` 持久化到服务端（挂载拉取 + 去重推送；本地已变更时本地胜出；服务端缺该键时只有非默认值才推送，老用户 localStorage 值一次性迁移），localStorage 只作首屏兜底。⚠️ **脏标记由 `content !== baseline` 派生**，不再用布尔：CodeEditor 的外部 value 同步会触发一次 `onChange`，布尔标记会被「打开文件」本身误置为脏（并生成空草稿）。整篇替换（打开 / 恢复 / 丢草稿）`docSeq+1` 重建 `EditorState`，且外部同步标 `Transaction.addToHistory.of(false)`——否则撤销栈跨文档串味、打开文件后一次 Ctrl+Z 会退回空串。未保存关闭有 `onBeforeClose` veto 确认（选「不保存」会先 flush 草稿再关窗）。编辑中的未保存内容自动缓存为草稿（见「编辑器草稿」节），窗口首次打开提醒一次 + File > Restore Draft… 手动入口；恢复后内容区顶部提示条给「保存到文件 / 丢弃草稿」，磁盘已变更 / 源文件不可读时明确警示。
- 用户偏好 API（`server/api/prefs.js` 的 `GET/PUT /api/prefs/:scope`，统一 `checkAuth` 401 优先）：各应用偏好落盘 `~/.watchdog-os/data.json` 的同名顶层键（经 `lib/userdata.js` 合并写，与 favorites 键互不覆盖）。作用域为 `PREF_SCHEMAS` **字段表**（早期只有布尔数组，现为「键 → 类型 + 长度/范围」）：`editor`（`wordWrap`/`showPreview` 布尔、`theme` ≤32 字符串、`fontFamily` ≤64 字符串、`fontSize` 10~24 整数）、`finder`（`showFavoritesSidebar` / `showHiddenFiles` 布尔），未列出的路径一律 404。**服务端不校验枚举值**（合法主题 / 字体栈来自前端 `EDITOR_THEMES` / `EDITOR_FONTS`，复制到服务端必然漂移），前端读取时按枚举回退；`fontFamily` 会进入 CodeMirror 主题 CSS，前端必须白名单校验。GET 仅返回白名单内且类型合法的键（未设置的不出现）**并回传 `file`（真实落盘路径）供设置面板展示**；PUT 为**部分合并**语义（区别于 favorites 的全量替换）：请求体 `{ <scope>: { … } }` 经字段表清洗后与磁盘现有值合并，未传字段不丢（老客户端只推布尔不会清掉类型化字段）；非法/超大 body（>64KB）400，未知路径/方法 404。
- 编辑器偏好同步（`src/editorPrefs.ts` 纯逻辑 + `EditorApp` 接线）：**必须按字段合并**——`mutated` 记录用户本会话亲自改过的字段（这些字段 hydration 不覆盖），其余字段照常采用服务端值；早期实现用一个全局布尔「本地已变更」直接跳过整轮 hydration，导致「GET 还没回来就点了 Word Wrap」时后续所有字段都不再同步、改动也永远不推送。`hydrated` 必须是 **state 并进入推送 effect 依赖**（放 ref 里不会触发重跑）。GET 失败重试一次后仍要放开 hydrated，让后续变更能推送；PUT 失败重试一次。设置面板底部展示 `偏好已保存到 <file>`（来自 GET 的 `file`），可直接确认落盘位置。
- 跨应用联动：`src/editorBridge.ts` 的 `openInEditor(path)` —— 记录 pendingPath + dispatch `ClassicyAppOpen`/`ClassicyWindowOpen` + DOM 事件双通道（挂载消费 pending、已挂载走事件），避免竞态

### Chat（ChatApp + `/api/chat/*`：聊天代理 + hermes Sessions 转发）

- 后端 `server/api/chat.js` 两个转发函数，路由在 `server/router.js` 的 chat 块（先 watchdog JWT `checkAuth` 401，再 `hermes.enabled` 503）：
  - `proxyHermesChat`：`POST /api/chat/completions` → 上游 `POST {baseUrl}/v1/chat/completions`（流式 SSE 逐块 pipe 透传，非流式收集回传）。**双向透传 `X-Hermes-Session-Id` 头**：客户端请求头（白名单正则校验后）转发上游，让 hermes 把多轮记入同一 transcript；上游 2xx 响应头回显给前端（前端据此把新会话关联到服务端 transcript）
  - `proxyHermesSessions`：`/api/chat/sessions`（列表，转发 query）· `/api/chat/sessions/{id}`（元数据 / DELETE）· `/api/chat/sessions/{id}/messages`（历史，带 `inline_images=false`）→ 上游 `/api/sessions*`。超时 15s（快操作，区别于 chat 的 300s）
  - **上游 401/403 必须映射 502**：前端 `request()` 把 watchdog 自身 401 当登出信号（Unauthorized），而 Sessions API 的 401 表示服务端 `hermes.apiServerKey` 配错，透传会导致误登出
- 鉴权：上游 Bearer 优先 `hermes.apiServerKey`（API_SERVER_KEY），为空回退 `hermes.apiKey`；两者均仅服务端持有，不回传任何响应
- 前端 `ChatApp.tsx`（混合模式）：**发送**走 completions（无状态协议，全量重传 messages，`streamChat` 带 `sessionId` 请求头 / `onSessionId` 消费响应头——首次发送后关联 `currentId`）；**会话列表/历史**以服务端为准（`fetchChatSessions` / `fetchChatSessionMessages` + 容错适配器，hermes 响应字段官方未详述，按候选键宽松提取，仅保留 user/assistant 消息）。`currentId=null` 表示未关联的新会话；切换会话每次都重新拉取服务端历史（`loadSeqRef` 序号防乱序）；本地**不做持久化**（挂载时一次性清理旧版 `watchdog-chat-history` / `watchdog-chat-sessions` / `watchdog-chat-session:*` key）
- 会话列表窗口 `chat-sessions`：常驻渲染树 + dispatch Open/Focus 显隐；四态（Loading / error+Retry / empty / ClassicyTable）；Refresh / Delete… 工具栏（删除走 ClassicyAlert caution 确认，删除当前会话回空会话）；单击行切换、双击/Enter 切换并关窗
- ⚠️ 带会话请求头理论上可能造成 hermes 上下文重复（transcript 注入 + 全量重传）：若实测发现重复，回退方式为前端 `streamChat` 不传 `sessionId`（代理双向透传保留，无需改后端）
- **聊天内容支持选中复制**：classicy 桌面容器全局 `user-select:none`（`.classicyDesktop`），`styles.css` 在 `.sp-chat-list, .sp-chat-list *` 显式放开消息区文本选择（折叠区 summary 自身 `user-select:none` 特异性更高，保留防误选；选区高亮沿用 classicy 全局 `::selection` theme-02）。复制三路等价——**键盘 ⌘C**（`nativeShortcut`，浏览器原生处理选区，无需拦截）、**Edit 菜单 Copy**（经 `ChatApp.tsx` 的 `editMenu` 包装）、**右键 Copy**（`onListContextMenu` + `useClassicyContextualMenu` 自建单项菜单；classicy 窗口 `onContextMenu` 会 `preventDefault` 吞掉原生右键菜单且本窗口未传 `contextMenu`，故右键原本无任何反馈；无选区不弹菜单，对齐 Finder 收藏夹模式）。后两路共用 `chatSelectionText()`——消息区内有选区时直接复制，**不抢焦点**（classicy 默认实现会先把焦点移回最后操作的文本框，破坏消息区选区）；Edit 菜单 Copy 无选区时回落默认行为（聚焦输入框复制）

### HEIC 转换器（ConverterApp：浏览器端 HEIC → JPEG）

- 定位：把 `.heic` / `.heif` 图片转成 JPEG，**保存到原文件所在目录**（与 Finder 相同的 `/api/fs/*` 数据源与鉴权，**零后端改动**）
- 解码在浏览器端完成：`heic-to`（libheif 编译为 WASM，**动态 `import('heic-to')`** 单独成 chunk、首次转换时才加载，避免拖慢首屏）；读取原文件字节走 `fetch(fsRawUrl(path))`（同源 + HttpOnly Cookie 天然鉴权），写出走既有 `fsUpload(原目录, File, overwrite)`
- ⚠️ **heic-to 不应用 EXIF orientation**（2026-10-16 无头 Chromium 实测反证：600×800 存储 + Orientation=6 的样本，最终输出 800×600——若 heic-to 自行应用方向，前端再补偿就会二次旋转成 600×800 而断言失败）：竖拍 iPhone 照片（存储横向、EXIF 标记旋转）不补偿会整体旋转 90°。补偿方式：`exifr.parse(src, ['Orientation'])` 读方向（exifr 支持 HEIF 容器），2-8 经 `createImageBitmap` + canvas `transform` 矩阵旋转/翻转后重新编码；1 或无 EXIF 块直接输出。注：heic-to 的 WASM 解码跑在 **blob URL Worker** 里（`new Worker(URL.createObjectURL(...))`，代码内联在 chunk 中，Vite 无需产出单独 worker 文件），Node 无 Worker 环境跑不了，验证必须走真实浏览器
- 前端 `ConverterApp.tsx`：窗口内文件浏览（ClassicyTable 多选，目录双击进入、HEIC 双击即转换）→ Convert…（⌘E）→ 目标已存在时 caution alert 确认覆盖（默认按钮 Cancel）→ 顺序转换（WASM 解码内存峰值高，不并发）→ 进度条 + 可取消 → 状态栏汇总。质量档 High/Medium/Low（0.92/0.8/0.6）经 `ClassicyPopUpMenu` 选择，偏好持久化 localStorage `srv-converter-prefs`
- 图标为自绘 `src/assets/icons/converter.svg`（双照片 + 箭头，`?no-inline` 引入）；样式 `sp-conv-` 前缀在 `styles.css`（主窗口高度链等 Classicy 覆盖已随第二档清理删除）
- 注：HEIC 可含多图（连拍/实况深度图），只转换主图；上传受 `/api/fs/upload` 50MB 上限约束（iPhone 照片一般 2-5MB，无虞）

### 时间（ClockApp + `/api/time`：NTP 校时表盘）

- 解决「每次手动同步时间、时区不对」：服务端 `server/api/time.js` 用 Node 内置 `dgram` 做轻量 NTP 客户端（RFC5905，首字节 `0x1B`，t1~t4 算 offset/delay），启动即异步首校、成功每 5 分钟重校、失败 1 分钟重试并保留上次偏差（从未成功则回退系统时间，source=`system`）。配置 `TIME_ZONE`（默认 Asia/Shanghai）/ `NTP_HOST`（默认 pool.ntp.org）/ `NTP_ENABLED`（默认 true，测试可关网络）
- `GET /api/time` 为**公开接口**（非敏感，不写审计）：返回 `{ nowMs: Date.now()+offset, timeZone, source, offsetMs, delayMs, stratum, syncedAt }`；`index.js` 在 listen 后调 `startTimeSync()`，失败只 warn，不影响其他接口
- 前端 `ClockApp.tsx`：用「请求前 `sentAt` / 响应后 `receivedAt` / `rtt`」算 `offset = nowMs + rtt/2 - receivedAt`（NTP 式单边估算），之后 `Date.now()+offset` 驱动 200ms 走时——**秒针按秒跳动**（不做毫秒插值，与数字秒数同步跳变），分/时针随秒缓动；每 60s 自动重同步，失败沿用上次 offset 不跳回本地时间。数字与日期用 `Intl.DateTimeFormat` **显式 timeZone** 渲染，不受浏览器时区影响；应用内可切常见 IANA 时区（默认取服务器时区）。样式 `sp-clock-` 前缀，图标 `clock.svg`（`tools/pixel-icon.py` 的 `build_clock()` 生成）
- 回归测试 `node test/test-time-api.js`（NTP_ENABLED=false 关网络，断言公开可取 / 字段 / 时间前进 / 时区合法），11 项

### 移动端 / 小屏适配（src/responsive.ts + src/mobile/）

- **三档断点**（`src/responsive.ts` 的 `layoutForWidth`）：`<768px` → `mobile`（手机 + iPad 1/3 分屏）、`768~1024px` → `tablet`、`>1024px` → `desktop` 与改造前完全一致。判定写在 `<html data-wd-layout>` 上，`main.tsx` 在 `createRoot` 前 `initViewport()` 保证首帧即正确档位；`useViewport()` 是 `matchMedia` 单例订阅，只在跨断点时重渲染。**不要在组件里各自监听 resize**。
- **mobile 档是「移动外壳」**（`src/mobile/`）：由 `MobileHome` 读桌面 store（`System.Manager.Desktop.icons`）排成 3 列网格；点开 app 经 `MobileHomeBar` 回首页。首页只收自研 app（`appId` 以 `srv-` 开头）与磁盘卷（`kind==='drive'`），classicy 内置 app / 废纸篓 / `hidden` 一律不出现；同名项按显示名去重且 app 优先。⚠️ 第二档清理删除了 `.classicyDesktopIcon { display:none }`、窗口 CSS 全屏化、菜单栏精简等全部规则——首页与移动窗口现在是 Classicy 原生外观（桌面图标、多窗口、原生菜单栏都会出现在手机上），外壳的视图切换与布局需在组件层重新设计。
- ⚠️ **不要再走 CSS `!important` 覆盖窗口几何**：第二档清理已移除此类规则；历史方案是把窗口几何写进 store 会污染桌面布局，重构时改用组件层控制。
- ⚠️ **`ClassicyAppOpen` 会把该 app 所有已注册窗口一起打开并逐个聚焦**（srv-finder 的收藏夹窗口是常驻树，会盖住主窗口），因此首页打开 app 后必须补一次 `ClassicyWindowFocus` 到 `primaryWindowId()`。
- ⚠️ **首页可见性只看「是否有未关闭窗口」**，不看 `focusedAppId`（返回首页后 classicy 不清它，用它判定会永远回不到首页）。
- **样式现状（2026-12-17 第三档清理）**：`styles.css` 中所有 `html[data-wd-layout="mobile"]` / `"tablet"]` 响应式兼容规则已删除（触屏字号 ≥16px、逐 app 窄屏重排、安全区内边距、登录/对话框收口、touch-action 等）——这类是为在窄屏上兼容桌面组件而写的 hack 样式，与「原生纯净」目标冲突。`html[data-wd-layout]` 属性仍由 `responsive.ts` 写入，JS 外壳（断点判定 / 首页 store / 返回首页）照常工作；但手机 / 平板现在没有窄屏样式适配，各 App 在窄屏下按桌面布局渲染，可能溢出。仅 `.sp-m-*` 首页外壳组件的自身样式保留，其两个令牌 `--wd-m-menu-h` / `--wd-m-touch` 已上移到 `:root`。
- **已知降级**（手机端不提供）：窗口拖拽/缩放/折叠、多窗口并排、桌面图标框选与右键菜单。逐 app 的窄屏处理与验收步骤见 [docs/mobile-adaptation.md](docs/mobile-adaptation.md)——该文档描述清理前的历史方案，当前样式已不实现其中大部分。

### 重要注意事项

1. **静态资源只有 `dist/` 一个来源**（旧版零依赖前端 `public/` 已删除）：`server/config.js` 的 `PUBLIC_DIR` 恒等于 `dist/`，`router.js` 只放行 `/assets/*`，其余路径 404；`dist/` 缺失时 `static.js` 的 `serveIndex` 返回 503 + 「先 `npm run build`」提示页（不静默降级）。新增静态资源走根 `index.html` 引用让 Vite 打进 `assets/`，并保持 `vite.config.ts` 的 `publicDir: false`。
2. **`base: './'`**：构建产物使用相对路径，SPA 可在任意 basePath 子路径下直接运行。改动 `vite.config.ts` 时保持此行为。
3. **`server/index.js` 零依赖**：只使用 Node.js 内置模块，不要引入第三方 npm 依赖。
4. **鉴权**：会话校验（`checkAuth`，只认 HttpOnly Cookie）贯穿 REST API 与 WS 升级；静态页面无鉴权（SPA 入口对所有人返回同一份 `index.html`，登录态由前端 `probeAuth()` 调公开的 `/api/auth/check` 判定后切换）。新增需要鉴权的接口时用 `checkAuth` 而非自建校验。
5. **basePath**：后端与前端均需支持子路径部署，新增 API 路由时注意挂载在 `BASE` 前缀之下。
6. **Node 版本**：`engines` 要求 `>=18.15`。
7. **不新增鉴权旁路**：不要引入 `Authorization` / `x-auth-token` 之类的头鉴权、CORS 头或第三方 auth 中间件；会话只经 Cookie 传递（详见「会话鉴权安全约定」）。
8. **排查「终端不可用」（503 `Terminal unavailable`）**：`ttydReady()` 为 false，即 ttyd 子进程未存活。按序检查：
   - 后端日志有无 `[warn] ttyd 进程退出（…）` 与 `[ttyd] …` stderr —— 后者直接给出失败原因（端口冲突 / 未安装）；
   - Windows 上 `Get-NetTCPConnection -State Listen -LocalPort <ttydPort>` 看端口被谁占；注意 **`wslrelay.exe`（WSL2 端口转发）也会占它**，说明 WSL 内有 ttyd 或其它服务在监听同端口 —— `wsl -e bash -lc 'ss -tlnp | grep <port>'` 可定位，`pkill -x ttyd` 清理；
   - `netsh http show servicestate | Select-String <port>` 查 HTTP.sys 注册（HttpListener 程序，如 mock ttyd 会走这里，socket 属 PID 4）；
   - WSL 模式下残留的 ttyd 不会被 Windows 侧进程自动回收（Windows 杀 `wsl.exe` 不保证 Linux 侧退出），需显式 `pkill -x ttyd`。
9. **排查「终端经反向代理 502 / 浏览器 WebSocket connection failed」**：ttyd 与 watchdog 直连均正常、仅经外代失败时，按序检查：
   - 外代是否放行 WS 升级（Nginx/openresty 需 `proxy_http_version 1.1` + `proxy_set_header Upgrade $http_upgrade` + `proxy_set_header Connection "upgrade"`）；
   - 外代多会改写 `Host` 头，watchdog 的 `originAllowed()` 按 Host 推导同源白名单，匹配不上浏览器 `Origin` → 升级被拒（返回 403）。**修复：`.env` 的 `PUBLIC_ORIGIN` 显式加入外部访问域名（逗号分隔多域名）后 `./run.sh restart`**；
   - 判别技巧：不带 `Origin` 头的脚本请求走外代能 101、带则失败，即可锁定是 Origin 校验而非代理本身。
10. **桌面上的 `Finder.app` 图标要手动移除**：classicy 启动时会自行往桌面塞一个虚拟磁盘图标（`appId: 'Finder.app'` / 名称 `Macintosh HD` / DOM id `#Finder.app.shortcut`），与本项目的文件管理器图标同名并排出现（后者已改名 Files，两者不再同名；清缓存、刷新、重登都会复现该内置图标）。⚠️ classicy 当前版本**不把桌面状态持久化到 localStorage**（实测无 `classicyDesktopState` 键），所以这不是脏数据、无法靠清缓存解决，只能运行时 dispatch `ClassicyDesktopIconRemove`。`src/Desktop.tsx` 的 `RemoveClassicySampleFinderIcon` 用 **store 订阅**（`useAppManager(selector)` + `useEffect`）实现，**不要改成固定 setTimeout** —— 子组件 effect 先于父组件执行，与 classicy 内部的添加时机有竞态。排查桌面图标问题时，先用 `document.querySelectorAll('.classicyDesktopIcon')` 读 DOM 上的 `id`（即 appId）确认归属。
11. ⚠️ **classicy 0.79 的次窗口显隐机制（2026-10-16 实测，读 dist 源码 + 无头浏览器实证）**：`ClassicyWindow` **挂载即自发 dispatch `ClassicyWindowOpen`**（reducer 把窗口推入 app 的 store `windows` 且 `closed:false`），且 app 被打开（`ClassicyAppOpen`）时会把该 app **所有 store 窗口的 `closed` 置 false**。因此「常驻渲染树 + dispatch Open/Focus 控制显隐」的模式（Finder 收藏夹窗 `fm-favorites`、Chat 会话窗 `chat-sessions` 现用此法）在**每次打开 app 时次窗都会一并可见并抢焦点**（ConverterApp 开发时实测复现：帮助窗盖住主窗拦截点击）。**新应用需要隐藏次窗时一律用条件渲染**（`{open && <ClassicyWindow … onCloseFunc={() => setOpen(false)}>`，TerminalApp 快捷键窗模式）——挂载自注册会自动入 store 并聚焦，无需手动 Open/Focus 双发。既有的 Finder/Chat 两个常驻次窗受同一机制影响（代码级证据确凿），修复前先确认产品侧是否可接受。

## 菜单设计规范（macOS / classicy）

> 参照 classicy 内置 Finder（Macintosh HD）示例应用的菜单与 macOS HIG 制定。所有应用（新增或改造）的菜单栏必须遵循本节规范；界面文案统一使用英文（代码注释仍用中文）。

### 菜单栏结构

菜单栏由 `ClassicyDesktop` 自动渲染，**应用只负责提供 `appMenu`**，不要自己拼装整条菜单栏。最终结构（从左到右）：

```

[Apple 菜单] [应用名菜单] [File] [Edit] [View] [应用特有菜单…] [Help] [应用切换器] [小组件]

````

- **Apple 菜单**：系统渲染。`About {AppName}` 自动从 appMenu 中 id 以 `_about` 结尾（或 title 为 `About`）的项提升而来；其后是 `systemMenu` 注入项。本项目已在 `src/Desktop.tsx` 统一注入 `Sign Out`——**各 app 不得再自建 System/Sign Out 菜单**。
- **Help 菜单**：系统渲染（含 About Balloon Help… / Show|Hide Balloons ⌥H）。应用需要增加帮助项时，用 `useClassicyHelpMenu(appId, items)` 注册（`items` 必须用 `useMemo` 保持引用稳定），**不要在 appMenu 里自建 Help 菜单**。
- **应用名菜单**：appMenu 的第一组，title 为应用名，只放应用级命令，不放具体功能。

### 各菜单组的标准内容（新功能按类别归位）

| 菜单组               | 应放入                                                                                                                                                                                                                  | 参考示例（Finder）                                              |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 应用名菜单（第一组） | `About X`（`useClassicyAboutMenu` 的 `aboutMenuItem`，自动提升进 Apple 菜单）、spacer、`Preferences…`、spacer、`Quit`（`quitMenuItem`）                                                                                 | About Finder / Quit                                             |
| File                 | 文档与对象生命周期：New / Open… / Save / Close / Rename… / 上传下载等                                                                                                                                                   | Close Window、Close All Windows                                 |
| Edit                 | 文本与选择：Undo / Redo / Cut / Copy / Paste / Select All / Find。**有文本输入的 app 直接用 `useClassicyEditMenu(idPrefix)`**（作用于最后聚焦的文本框）；仅当操作对象不是文本框（如 Finder 的文件选择）才自建并内联实现 | Select All ⌘A（仅列表视图可用时 enabled）、spacer、Preferences… |
| View                 | 显示方式：视图切换（View as Icons / View as List）、显示/隐藏元素（Show Hidden Files）、排序、Refresh、缩放。视图切换组内互斥项用 `checked` 标记当前项                                                                  | View as Icons / View as List                                    |
| 应用特有菜单         | 仅当上述分组都不合适（如 Terminal 的 Font Size / Font Family、Chat 的会话管理），放在 View 之后、Help 之前                                                                                                              | —                                                               |
| Help（系统渲染）     | 经 `useClassicyHelpMenu` 注册：帮助文档、快捷键说明等                                                                                                                                                                   | Show/Hide Balloon Help                                          |

- 关键 Hook / 工具（均从 `@classicy/classicy` 导入）：`useClassicyAboutMenu`（返回 `{ aboutMenuItem, aboutWindow }`，`aboutWindow` 需渲染进组件树）、`useClassicyEditMenu`、`useClassicyHelpMenu`、`useClassicyWindowClose`；项目封装 `src/quitMenuItem.ts`（Quit 项，走 `ClassicyAppClose`）。菜单关闭窗口用 `closeWindowMenuItemHelper` / `closeAllWindowsMenuItemHelper`。

### 菜单项书写规则

1. **数据结构** `ClassicyMenuItem`：`id`（必填）、`title`、`disabled`、`checked`、`keyboardShortcut`、`event`+`eventData`（声明式派发 store action）或 `onClickFunc`（本地处理）、`menuChildren`（子菜单）、`balloon`。
2. **id 命名**：`<app前缀>-m-<命令>`（如 `fm-m-newdir`、`ed-m-save`），全局唯一；分隔线固定 `{ id: 'spacer' }`，不要出现在组首/组尾/连续（渲染器会清理，但源数据也要干净）。
3. **文案**：英文 Title Case，动词开头；直接执行的命令不加标点（`Save`、`Refresh`），**会再弹出对话框的命令以 `…` 结尾**（`New Folder…`、`Open…`、`Preferences…`）；破坏性命令（`Delete…`）同样加 `…` 且执行前必须确认弹窗。
4. **切换项**：二选一——要么固定标题 + `checked` 表达状态（`Show Hidden Files` checked），要么双态标题（`Show Balloon Help` / `Hide Balloon Help`）。**禁止手动拼 `✓ ` 前缀**，一律用 `checked` 字段。⚠️ classicy 仅对 `checked !== undefined` 的项渲染勾选列：**同一菜单内只要有一项用 `checked`，所有项都必须显式声明**（非切换项写 `checked: false`），否则标题左起点不齐；完整渲染注意事项（勾选列/快捷键真实绑定）见 docs/design-spec.md §2。菜单项的折行 / 前缀样式沿用 classicy 原生表现，不做覆盖。
5. **快捷键**：符号字形风格 `⌘S`、`⇧⌘Z`、`⌥H`（⌘ Cmd、⇧ Shift、⌥ Option、⌃ Control），**禁止 `Cmd+S` 写法**；浏览器已占用的组合不要绑定。
6. **可用性**：命令暂不可执行时保留菜单项并置 `disabled`（如 Finder 的 Select All 在图标视图置灰），不要按状态隐藏菜单项。
7. **性能**：`appMenu` 一律 `useMemo` 记忆化（classicy 的 Help 注册与菜单渲染依赖引用稳定）。

### 新增应用菜单的最小模板

```tsx
const { aboutMenuItem, aboutWindow } = useClassicyAboutMenu(
  APP_ID,
  APP_NAME,
  ICON,
);

const appMenu: ClassicyMenuItem[] = useMemo(
  () => [
    {
      id: "x-menu", // 1. 应用名菜单
      title: APP_NAME,
      menuChildren: [
        aboutMenuItem, // 自动提升进 Apple 菜单
        { id: "spacer" },
        quitMenuItem(APP_ID, APP_NAME, ICON),
      ],
    },
    {
      id: "x-file", // 2. File：按需
      title: "File",
      menuChildren: [
        /* … */
      ],
    },
    // 3. Edit（有文本输入则用 hook）：useClassicyEditMenu('x') 返回的项
    // 4. View / 应用特有菜单：按需
  ],
  [
    /* 依赖 */
  ],
);

// 组件树内渲染 {aboutWindow}；帮助项经 useClassicyHelpMenu 注册
````

反例（禁止）：在 appMenu 里自建 `System > Sign Out`（Apple 菜单已有）；手动 `✓ ` 前缀；`Cmd+S` 快捷键写法；中文菜单文案；把具体功能命令塞进应用名菜单。

### 交互与设计规范（全套）

除菜单外，窗口、控件、布局、列表、反馈、视觉、文案、快捷键、数据交互的全套标准见 **[docs/design-spec.md](docs/design-spec.md)**（设计北极星为 `docs/design/` 参考图）。**设计、改造任何应用前必须通读该规范并逐项通过其「新应用创建清单」**；规范与既有实现冲突时，以规范为准修正实现。

### PWA（离线资源 + Chrome 独立窗口安装）

- 定位：`pwa/` 存放 manifest、Service Worker 模板与像素图标；`vite.config.ts` 的 `pwaPlugin` 在 `closeBundle` 阶段把 `pwa/` 拷入 `dist/` 根、给 `sw.js` 注入预缓存清单（替换 `__PRECACHE__` / `__BUILD_ID__` 占位符）、并给 `dist/index.html` 的 `<!--pwa-->` 占位注入 `<link rel="manifest">` 等标签。图标由 `tools/gen-pwa-icons.py` 生成（零依赖 stdlib PNG 编码，32 档像素「看门狗徽章」，配色沿用 favicon 蓝家族），改设计后重跑该脚本并重新构建
- **manifest / sw.js 必须位于 basePath 根**（生产为 `https://nas.imcolin.fan:4433/tkp/manifest.webmanifest`）：Service Worker 的 scope 取其脚本所在目录，放进 `assets/`（被加内容 hash）scope 就只覆盖子目录。因此二者固定路径拷贝、不走 Vite assets 管线，且文件内部一律用相对 URL（`./`）——同一份产物在 `/` 与 `/tkp/` 等任意子路径下都无需改动
- 后端放行：`router.js` 在 BASE 剥离后显式路由 `/manifest.webmanifest`、`/sw.js`、`/icons/*.png`（与 `/assets/` 同级，**零鉴权公开**——SW 注册与 manifest 拉取不过登录态）；`static.js` 的 `servePwaFile` 用白名单 + 正则防目录穿越，并按类型给缓存头：manifest / sw.js `no-cache`（否则浏览器拿旧清单/旧 SW，出现「更新了不生效」），图标 `public, max-age=31536000, immutable`
- **Chrome 独立窗口安装条件**（缺一不可）：安全上下文（HTTPS / localhost）+ 带 fetch 处理的 SW + manifest（`display: "standalone"`）+ ≥192px 图标（本项目 192/512 + maskable 512）。安装后由 start_url 以独立窗口启动，无浏览器 UI；已安装应用断网可开（见下）
- 离线策略（`pwa/sw.js`）：install 预缓存外壳（`./` + 全部构建产物 + manifest + 图标，按构建号分缓存目录，skipWaiting）；activate 清理旧构建号缓存并 clients.claim；导航请求网络优先、失败回退缓存外壳（成功则顺手更新外壳）；同源静态资源 stale-while-revalidate；`/api/` 与跨域一律不干预（鉴权数据不缓存，离线时由界面自然报错）
- 前端 `src/pwa.ts` 仅在生产构建注册（`import.meta.env.PROD`，dev 下避免 SW 干扰 HMR）；用 `document.baseURI` 推导 sw.js 地址，适配 `/tkp/`、`/tkp/login`、`/tkp/index.html` 等入口（服务端会把无斜杠的 `/tkp` 302 到 `/tkp/`）；注册失败只 console.warn，不影响面板使用
- 排查「装不上 / 不更新」：① DevTools Application 面板看 manifest 解析错误与 SW 状态；② `curl -I https://<域名>/<BASE>/sw.js` 确认 200 + no-cache；③ 换图标/改 manifest 后必须重新 `npm run build`（dist/ 是唯一产物源）；④ 已安装实例更新需重开窗口（新 SW activate 后旧页面仍跑旧资源）

## 编码风格

- 前端使用 TypeScript + React 函数组件 + Hooks；类型定义尽量内联在文件中。
- UI 遵循 `@classicy/classicy` + `@classicy/appearance-platinum` 的原生风格（复古桌面隐喻），不覆盖组件库的原生视觉。
- 后端 `server/index.js` 为 CommonJS（`require`），保持模块化、零依赖风格，注释使用中文。
- 提交信息与代码注释均使用中文。

## 验证

改动后请至少验证：

- 前端：`npm run build` 确认无 TS / 构建错误（可用 `npx tsc --noEmit` 做全量类型检查）。
- 后端：`npm start` 后用密码登录，确认指标接口正常返回（未配 `PASSWORD` / `JWT_SECRET` 时进程应拒绝启动并打印 `[fatal]`）。
- 网络挂载 API：`node test/test-mounts-api.js` 全部 PASS（22 项：401/caps 形状/空列表/SMB 与 WebDAV 新建/密码不回传/id 为 slug/四类输入校验 400/更新保留 id 与密码/列表 mounted=false/FS_ROOTS 并入挂载父目录（平台感知）/未知 id 404/删除；全程临时 HOME + USERPROFILE 隔离，不触碰真实 data.json，不执行真实 mount）
- 压缩 / 解压 API：`node test/test-archive-api.js` 全部 PASS（79 项：鉴权/能力探测与 503 降级/NDJSON 帧合法与百分比单调/默认同名子目录与 ` 2` 去重/顶层目录上提/tar.gz/空归档/目标非空 409 与 overwrite/Zip Slip 四种形态/并发 409 BUSY/abort 取消后无 `.wdpart-*` 残留且槽已释放/压缩↔解压往返内容一致/非法 body；`pickTool` 四种 via→二进制映射与缺工具返回 null、zip 命令以 `-r` 开头、`unzip -O` 按能力开关、spawnOpts 的 UTF-8 locale/LANGUAGE 清空（Windows 上该两条 SKIP）、压缩→解压中文名不变形、Windows 风格（FAT host）zip 中文名不变形、空归档不再被 unzip 的退出码 1 判失败；工具缺失的用例打印 SKIP 属正常）
- 文件管理 API：`node test/test-fs-api.js` 全部 PASS（鉴权/列表/读写/新建文件/上传/复制/收藏（含 `~/.watchdog-os/data.json` 落盘位置断言）/越权防护等 30 项）。
- PWA：`node test/test-pwa.js` 全部 PASS（自起 server，`BASE_PATH=/tkp`，覆盖 manifest 字段/相对 scope/SW 占位符替换/图标尺寸/缓存头/穿越防护；未先 `npm run build` 时 SKIP）
- Runner API：`node test/test-runner-api.js` 全部 PASS（成功/失败/stop/409/401/400/503 等 22 项；无 bash 环境显示 SKIP 属正常）。
- 用户偏好 API：`node test/test-prefs-api.js` 全部 PASS（41 项：401/默认读取/单字段 PUT/合并语义/布尔与类型化字段白名单/字号范围/400/GET 回传真实落盘路径/落盘 `~/.watchdog-os/data.json`/editor 与 finder 作用域互不破坏、均不被 favorites 写覆盖；测试前后快照恢复真实 data.json，零残留）。
- 编辑器草稿 API：`node test/test-drafts-api.js` 全部 PASS（51 项：401/空列表/写入与 id=sha1(路径)/列表不含正文/正文逐字节往返/大小写与 `./` 归一/含 `%` 的路径只解码一次/非法路径 400/2MB 413/幂等删除/坏文件跳过/`disk` 状态/并发原子性/落盘格式/重启清理保留期 + 条数 + 残留 `.tmp`；全程 `DRAFT_DIR` 指向临时目录，不触碰真实 `~/.watchdog-os`）。
- 自动草稿调度器：`node test/test-editor-draft.mjs` 全部 PASS（18 项：防抖合并 / maxWait 不饿死 / 单飞 + 尾随 / 同内容去重 / 切文件先写旧 / flush 排空 / 失败上报一次且不刷请求 / 恢复清错误态 / 先写后删 / 异常原样上抛 / dispose 停请求；优先 esbuild，缺失时退回 Node 22+ 类型擦除）。
- 编辑器偏好逻辑：`node test/test-editor-prefs.mjs` 全部 PASS（18 项：首屏兜底解析含损坏/非法枚举回退 / 服务端值合并（缺键保留本地、用户刚改过的字段不被 hydration 弹回、其余字段仍正常 hydration）/ 推送判定（服务端有值比差异、缺键仅非默认值才推）；零依赖，Node 22+ 类型擦除直跑）。
- 收藏夹 store 竞态：`node test/test-favorites-store.mjs` 全部 PASS（8 项：加载响应晚于提交 / 未加载即变更 / 并发添加乱序 / 加载失败不破坏性盲写 / 正常增删切换回归；经 esbuild 转译真实 TS store + mock fetch 驱动，esbuild 缺失时 SKIP——pnpm 布局会自动到 `node_modules/.pnpm` 下兜底查找）。
- Files 偏好 store：`node test/test-finder-prefs-store.mjs` 全部 PASS（26 项：侧栏默认展开 + 隐藏文件默认关闭且未设置不写盘 / 服务端值生效 / 切换落盘且同值去重 / 加载在途本地胜出并补推 / GET 失败保持默认 / PUT 失败不回滚 UI 且下次重试成功 / showHiddenFiles 落盘与侧栏偏好互不覆盖）。
- 页面级共享轮询：`node test/test-shared-poll.mjs` 全部 PASS（16 项：零订阅者续轮 / 订阅即首拉 / 暂停恢复 / 改间隔 / 401 停止与重登重启 / 慢接口防叠加 / 快照引用稳定 / reload 语义 / polls.ts 端点接线）。
- 退出登录收尾：`node test/test-session-store.mjs` 全部 PASS（11 项：会话相关 storage 清理且保留纯外观偏好 / 并发 401 只导航一次 / `wd-signed-out` 一次性标记 / 401 与主动退出同路径 / storage 被禁仍完成收尾；优先直接 import `.ts`，旧 Node 回退 esbuild）。
- 登录审计：`node test/test-audit-log-api.js` 全部 PASS（28 项：登录成功/失败/坏 body/登出落盘、日志不含凭据、401 去重合并、审计接口 401、统计与筛选、CSV 的 BOM/表头/不受 limit 限制、疑似暴力破解命中、保留期清理、重启后可读；临时 `LOGIN_LOG_DIR`，零残留）。
- 用量 Dashboard：`node test/test-usage-api.js` 全部 PASS（13 项：401 / 503 未启用 / key 未配置 503 / 200 转发透传 / 上游 401→502 / key 留空时经 USAGE_ENV_FILE 读取 hermes 配置并作为上游 key / BigModel 账户报告 200 且国内站用原始 API Key 认证 / `/api/usage/zai` 已下线 404；自起 mock 上游）。
- 移动外壳：`node test/test-mobile-shell.mjs` 全部 PASS（36 项：三档断点边界含 iPad 分屏 320/507 / 首页图标过滤（classicy 内置 app、废纸篓、hidden、inApplications:false）/ 同名项去重且 app 优先 / 打开动作 event 优先 / 首页可见性只看未关闭窗口 / 返回首页窗口枚举 / 主窗口选择；优先直接 import `.ts`，旧 Node 回退 esbuild）。
- 会话鉴权：`$env:PASSWORD='<密码>'; node test/test-smoke.js` 全部 PASS（31 项，含 Cookie 属性、`Secure` 的 auto 策略、响应体不含 token、请求头不通鉴权、畸形 Cookie 返回 401）。
- 桌面图标：改桌面应用（新增/改名/换图标）或触碰 `Desktop.tsx` 的图标清理逻辑后，用浏览器实测 `document.querySelectorAll('.classicyDesktopIcon')` 的数量与 `id`（`id` 即 appId），确认没有多余图标（如 classicy 示例的 `Finder.app.shortcut`）。
- Terminal 多窗口：改 `TerminalApp.tsx` 后用真实浏览器实测「File > New Window 开多窗 → 各窗独立输入互不串扰（对比各窗 `.xterm-rows` 回显）→ 关窗释放」。零依赖 CDP 探针要点：桌面图标 DOM id 为 `<appId>.shortcut`（如 `srv-terminal.app.shortcut`）；窗口 DOM id 为 `<appId>_<windowId>`；headless Chrome 需 `--single-process --no-zygote --no-sandbox --disable-dev-shm-usage` 且用 `Page.navigate`（初始 URL 参数不生效）；⌘N 分支仅 macOS 生效，Linux 无头验证需先 `Emulation.setUserAgentOverride`（platform=MacIntel）再合成 metaKey+N keydown。
- HEIC 转换器（Converter）：heic-to 的 WASM 解码依赖 blob Worker，**Node 冒烟测不了，必须真实浏览器**。一次性验证法（Playwright，用完 `npm uninstall -D playwright`，勿入库）：`npm i -D playwright && npx playwright install chromium`，起服务（`PASSWORD/JWT_SECRET/PORT/FS_ROOTS=<样本目录>`，注意项目 `.env` 的 `BASE_PATH` 会生效，基址要带子路径），无头 Chromium 走「登录 → 双击桌面图标开 Converter → 双击根目录行进样本目录 → Shift 连选 HEIC 行 → Convert… → 等状态栏 Converted N」，然后断言磁盘产物（解析 JPEG SOF 帧宽高；含 EXIF 方向用例）。样本可用 pillow-heif 生成（`venv + pip install pillow-heif`，`register_heif_opener()` 后才能 `save('.heic')`）。
