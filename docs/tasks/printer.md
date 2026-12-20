# Printer 应用改为远程 CUPS/IPP 客户端 — 开发方案

## Context

当前 Printer 应用只能监控**本机 CUPS**：`server/api/printer.ts:180` 固定 `ipp://localhost/`，采集用 `ipptool`，提交用 `lp`/`cancel`/`cupsenable` 等本机命令，且依赖 `/sys/bus/usb/devices` 读 USB 链路。用户希望 watchdog-os 运行在任意电脑上时，能通过 CUPS 的 HTTP/IPP 协议连接**指定的 CUPS 服务器**，把服务器上的打印机、活动队列、历史任务显示出来，并支持打印、测试页与作业操作。

已确认的范围与决策：

- **全面改为 IPP**：删除本机 CLI 路径，只保留一条 IPP over HTTP 数据路径；本机 CUPS 用默认 `http://127.0.0.1:631` 访问，部署时用 `.env` 指向远程 CUPS（当前目标 `http://192.168.100.10:631`）。
- **CUPS 地址/用户名写入 `.env`**（`PRINTER_CUPS_URL` / `PRINTER_CUPS_USER`），**密码只在连接次窗输入并保存在服务进程内存**，登出或重启失效；不写 `.env`、不落盘、不进日志。
- **第一版只支持 HTTP Basic**；遇到 Digest challenge 返回明确错误，不静默失败。
- **不包含**在 CUPS 上添加/删除打印机队列；只展示 CUPS 已配置的打印机。
- 自有 API 继续只用 HttpOnly Cookie 鉴权；Basic 头仅用于**出站**到 CUPS，挂在 `BASE` 下的自有接口不引入 Header 鉴权。

目标 CUPS 环境（2026-12-19 实测）：

- 服务地址：`http://192.168.100.10:631`（`ssh tkp`，主机 `fankangsong-ThinkPad-X201`；`192.168.100.1` 是 iStoreOS 路由，631 未监听）。本机 `curl http://192.168.100.10:631/` 返回 200，`cupsd` 监听 `0.0.0.0:631`。
- 已配置队列：`L130`（EPSON L130 Series，USB 直连，Gutenprint 驱动，默认打印机）。
- 鉴权配置：`/etc/cups/cupsd.conf` 为 `DefaultAuthType Basic`、`DefaultEncryption Never`，`<Location />` `Allow @LOCAL`（局域网匿名可读，写/管理操作需 Basic 认证）；`/etc/cups/cups-files.conf` 为 `SystemGroup lpadmin root`，`lpadmin` 组含 `fankangsong`。与“仅 Basic”方案兼容。
- 部署 `.env` 目标值：`PRINTER_CUPS_URL=http://192.168.100.10:631`、`PRINTER_CUPS_USER=fankangsong`（`lpadmin` 成员，可执行管理操作；`root` 同样在 `SystemGroup` 中）。
- CUPS 密码即该 Linux 账号的登录密码（可用 `ssh tkp` 核对服务器账号）：**不写入文档、`.env`、代码或日志**，仍由连接次窗运行时输入并仅存进程内存。

目标结果：前端现有 Printer 面板与 Files 打印对话框基本保持原样，后端数据全部来自远程 CUPS；未配置密码时只读功能可用，写操作由 CUPS 策略决定是否要求密码。

## 总体架构

- `server/api/ipp.ts`（新增）：零第三方依赖的 IPP 客户端。
- 纯函数：`encodeIppRequest(op, uri, attrs, document?)`、`decodeIppResponse(buf)`、`buildPrinterUri()`、`buildJobUri()`、`mapPrinterState()`、`mapJobState()`、`sniffDocumentFormat()`；全部导出供单测。
- 出站请求：用 `http`/`https.request`（模板参考 `server/api/chat.ts:82-117`），支持 Basic 头、`AbortSignal`/超时、`PRINTER_CUPS_INSECURE_TLS` 控制自签证书。
- 错误归一化：上游 401/403 → `{ error: 'CUPS authentication failed' }`（路由映射 502，**绝不映射成 401**，避免前端误登出）；连接失败/5xx/坏包 → `CUPS unavailable`（503）；其它 IPP 错误 → `IPP error`（502）。
- `server/api/cupsSession.ts`（新增）：模块级内存单例 `cupsPassword`，提供 `setCupsPassword()` / `clearCupsPassword()` / `hasCupsPassword()`；只保存密码，不保存地址与用户名。
- `server/api/printer.ts`：保留现有导出函数名与返回形状，内部改为调用 IPP 客户端；删除 `run()`、`runCmd('ipptool')`、`checkPrinter()`、`buildPrintArgs()`、`buildJobCommand()`、sysfs/lpinfo 链路探测。保留 `PRINTER_NAME_RE`、`PRINT_PAPER_SIZES`、`PRINT_COLOR_MODES`、`PRINT_PAGE_RANGE_RE`、`PRINT_MAX_SIZE`、`isPrintableFile()`、`buildTestPagePs()` 等校验与生成逻辑。
- `server/router.ts` / `server/config.ts` / `.env.example`：新增连接状态接口与配置项。
- 前端：`web/api/index.ts` 增加连接 API；`web/apps/printer/index.tsx` 增加“连接 CUPS”次窗；`web/ui/PrintDialog.tsx` 基本不动。

## 实施步骤

### 1. 配置、凭据与路由骨架

- `server/config.ts`
- `PrinterConfig`（`:43-51`）移除 `probe` / `usbIds`，新增 `cupsUrl`（默认 `http://127.0.0.1:631`）、`cupsUser`（默认空）、`cupsTimeoutMs`（默认 15000）、`cupsInsecureTls`（默认 false）。
- 解析放在 `cfg.printer`（`:257-269`），使用 `envStr` / `envInt` / `envBool`，禁止裸写 `process.env.X`。
- `.env.example`（`:104-107`）：补齐 `PRINTER_HISTORY_INTERVAL`、`PRINTER_CUPS_URL`、`PRINTER_CUPS_USER`、`PRINTER_CUPS_TIMEOUT_MS`、`PRINTER_CUPS_INSECURE_TLS`；删除已废弃的 `PRINTER_PROBE` / `PRINTER_USB_IDS`（代码已移除）。示例值按目标环境填 `PRINTER_CUPS_URL=http://192.168.100.10:631`、`PRINTER_CUPS_USER=fankangsong`（部署 `.env` 覆盖为实际值）。
- `server/router.ts`
- `PRINTER_PATHS`（`:98-105`）新增 `/api/printer/connection`、`/api/printer/password`。
- GET `/api/printer/connection` 返回 `{ url, user, hasPassword }`（**永不返回密码**）。
- POST `/api/printer/password` body `{ password }`：空串清空，非空存内存；返回 `{ ok, hasPassword }`。
- `/api/logout`（`:236-240`）无条件调用 `clearCupsPassword()`（登出幂等，单用户模型下清空即可）。
- `PRINTER_ERROR_STATUS`（`:79-95`）新增 `CUPS authentication failed: 502`、`IPP error: 502`、`Bad CUPS response: 502`；`CUPS unavailable: 503` 沿用。
- 新增函数 import 放在 `:20` 那条 import 行。

### 2. IPP 客户端实现

- `server/api/ipp.ts` 按 IPP/2.1 二进制格式实现：
- 请求头：version、operation-id、request-id；operation group 必带 `attributes-charset=utf-8`、`attributes-natural-language=en`、`printer-uri`、`requesting-user-name`（取 `cfg.printer.cupsUser`）。
- 属性编码覆盖 boolean / integer / enum / name / text / keyword / uri / mimeMediaType / charset / naturalLanguage / rangeOfInteger；`Print-Job` 请求体在属性之后追加文档字节。
- 响应解码：`statusCode` + 按 group 分行；提供 `getAttr(group, name)` 帮助函数。
- URI 规则：`Get-Printer-Attributes` / `Get-Jobs` 指向 `${base}/printers/<name>`；作业操作指向 `${base}/jobs/<id>`；管理操作指向 `${base}/admin/`。
- Basic 头：`Authorization: Basic ${Buffer.from(user + ':' + password).toString('base64')}`；密码为空时不发该头（允许匿名只读）。
- 自签证书：用 `https.request(..., { rejectUnauthorized: !cfg.printer.cupsInsecureTls })`。

### 3. 读路径改造（`readPrinter` / `readJobs` / `getPrinterHistory`）

- `readPrinter`：`CUPS-Get-Printers` 请求 `requested-attributes` 包含 `printer-name,printer-state,printer-state-reasons,printer-state-message,printer-is-accepting-jobs,printer-make-and-model,device-uri,queued-job-count,printer-uri-supported`。
- 删除 sysfs/lpinfo 探测；`link` 由 `device-uri` 的 scheme 推导（`ipp:` / `ipps:` / `usb:` / `lpd:` / `socket:` / other），`transport` 同规则；`ready` 由 `printer-state` + `printer-state-reasons` 推导。
- `probe` 保留形状但方法记为 `ipp`，`durationMs` 记录请求耗时，`degraded=false`。
- `readJobs`：`Get-Jobs` 到 `printer-uri`，`which-jobs=not-completed` / `completed`，`requesting-user-name=cupsUser`，`requested-attributes` 沿用现有 8 个字段。
- `job-state` 数字映射到现有字符串；`time-at-creation` / `time-at-completed` 乘 1000；`historyLimit` 与 60s 缓存逻辑保留。

### 4. 写路径改造

- `printTestPage`：`Print-Job` 发送 `buildTestPagePs(name)` 的字节，`document-format=application/postscript`，`job-name=watchdog-os Test Page - ${ISO}`；响应取 `job-id` / `job-uri`。保留前端“Queue 隐藏测试页、History 保留”的过滤（`web/apps/printer/lib.ts:63-64`）。
- `printFile`：保留 `fsResolveRaw`（修正现有 `fsResolve` 对 `%` 解码的问题）、`fsAllowed`、stat、大小限制、类型嗅探；把 `isPrintableFile` 扩展为 `sniffDocumentFormat()` 返回 MIME（`application/pdf` / `application/postscript` / `image/png` / `image/jpeg` / `image/gif` / `image/bmp` / `image/tiff` / `text/plain`）。`Print-Job` 属性：`job-name=basename`、`media`、`print-color-mode`、`ColorModel`（PPD 兼容）、`page-ranges`（仅非空时）；响应取 `job-id` / `job-uri`。
- `resumePrinter`：`Resume-Printer` + `Enable-Printer`（`CUPS-Accept-Jobs` 已弃用，不新增使用）；两者都成功才返回成功。
- `controlPrinterJob`：`hold→Hold-Job`、`resume→Release-Job`、`cancel→Cancel-Job`、`delete→Cancel-Job` 且带操作属性 `purge-job=true`（CUPS 1.4+ 会移除历史与文档文件，对应现有 `cancel -x` 语义）。
- 所有写操作前仍做 `PRINTER_NAME_RE` / `JOB_ID_RE` / 动作白名单校验，校验失败不触达 CUPS。

### 5. 前端连接次窗与状态联动

- `web/api/index.ts`（Printer 段 `:794-823`）：新增 `PrinterConnection` 类型与 `fetchPrinterConnection()`、`setPrinterPassword(password)`、`clearPrinterPassword()`；分别复用 `request` 与 `printerPost`，保持相对路径 `./api/...` 与 401 → `unauthorized()` 链路。
- `web/apps/printer/index.tsx`
- 新增 `connectOpen` state、`connection` state；启动时 `fetchPrinterConnection()`（401 仍走 `onLogout`）。
- `appMenu`（`:132-153`）新增 `printer-m-connect…`（`Connect to CUPS…`，`checked: connection.hasPassword`）和 `printer-m-disconnect`（`Disconnect From CUPS`，需确认，未设置密码时 `disabled`）；同菜单所有项显式声明 `checked`。
- 条件渲染 `{connectOpen && <CupsPasswordDialog ... />}`，不依赖 Open/Focus 双发。
- 连接/断开成功后调用现有 `refresh()`（`:55-58`），并清空 `selectedJobId`、`testResult`、`feedback`；选中项清理沿用 `:121-130` 的 effect。
- `web/apps/printer/components/CupsPasswordDialog.tsx`（新增）
- 参照 `web/apps/shortcuts/components/ShortcutFormDialog.tsx`：本地草稿 state、`validate()`、Escape 关闭、`ClassicyForm` + `ClassicyFormButtonRow`。
- 只读展示 `connection.url` / `connection.user`；密码输入用 `ClassicyInput type="password" analyticsPrivate`（`ClassicyInput.d.ts:25-26,36-37` 确认支持）。
- 草稿不立即生效，Connect 才提交；关闭丢弃。
- `web/apps/printer/styles.css`：新增 `pt-*` 命名空间样式；沿用现有 token 映射（`:7-36`）、1px 独立 border、无 hover、`:focus-visible`、`prefers-reduced-motion`；不写 `.classicy*` 选择器。
- `web/apps/printer/components/PrinterList.tsx`：左栏去掉 USB sysfs 详情，Link 行显示 `device-uri` scheme，Ready 行显示 CUPS 上报的 `printer-state` / reasons，Device 行显示 `device-uri`；其余卡片网格与右下按钮布局保留。

### 6. Files 打印兼容

- `web/ui/PrintDialog.tsx` 的表单结构、纸张/颜色/页码校验、`printFile()` 请求与错误展示全部保留；`/api/printer` 返回形状不变，打印机列表仍来自 `fetchPrinter()`。
- 仅微调空列表提示：未连接 CUPS 时显示“Connect to CUPS in Printer first”一类文案；无需改请求契约。
- 后端 `printFile` 内部改为流式上传文件字节；`PrintFileOptions` / `PrintFileResult` 不变。

### 7. 测试与文档

- 新增 `server/api/ipp.ts` 纯函数单测，以及 `test/test-printer-ipp-api.js`：
- 假 CUPS 用 `http.createServer`（模板 `test/test-chat-api.js:66-116`），不引入新依赖。
- 断言：请求 operation、URI、Basic 头、操作属性；响应解析（printer/job 状态、reasons、时间戳×1000）；`Print-Job` 的 `job-name`/`media`/`print-color-mode`/`page-ranges`/`document-format`/文件字节；Hold/Release/Cancel/Cancel+purge；Resume+Enable；上游 401→502、断连→503、坏包→502。
- 改造现有三个测试：
- `test/test-printer-actions-api.js:85-134` 的 `withMockCups()` PATH 假命令替换为假 CUPS HTTP 服务。
- `test/test-printer-print-api.js` 的 `buildPrintArgs()` 断言改为 `buildJobAttributes()` / `sniffDocumentFormat()`；保留校验矩阵与 401/403/404/503 路由断言。
- `test/test-printer-testpage-api.js` 的 404/503 语义改为由假 CUPS 响应驱动。
- 验证命令（需在有 Node ≥22.5 与 pnpm 的环境执行；当前机器无 Node，无法在本地跑）：

```
pnpm typecheck
pnpm build
node test/test-printer-ipp-api.js
node test/test-printer-print-api.js
node test/test-printer-actions-api.js
node test/test-printer-testpage-api.js
node test/test-smoke.js
node test/test-pwa.js
node scripts/check-commit-env.mjs
```

`test-smoke.js` 需先启动服务并设置 `$env:PASSWORD='<密码>'`。

- 联调前检查目标 CUPS：`curl -sS -o /dev/null -w '%{http_code}\n' http://192.168.100.10:631/`（应 200）；`ssh tkp` 可查看 `lpstat -v`、`/etc/cups/cupsd.conf`、`/etc/cups/printers.conf` 与 `lpadmin` 组确认队列与鉴权配置。

- 文档同步：`.env.example` 必改；README 可选补一段 CUPS 连接说明（不新建文档文件）。

## 关键文件清单

- 新增：`server/api/ipp.ts`、`server/api/cupsSession.ts`、`web/apps/printer/components/CupsPasswordDialog.tsx`、`test/test-printer-ipp-api.js`
- 后端改造：`server/api/printer.ts`、`server/router.ts`、`server/config.ts`、`.env.example`
- 前端改造：`web/api/index.ts`、`web/apps/printer/index.tsx`、`web/apps/printer/components/PrinterList.tsx`、`web/apps/printer/styles.css`、`web/ui/PrintDialog.tsx`（仅空态文案）
- 测试改造：`test/test-printer-print-api.js`、`test/test-printer-actions-api.js`、`test/test-printer-testpage-api.js`

## 风险与边界

- 只支持 Basic；CUPS 若配置 Digest，返回明确 `CUPS authentication failed` 提示，不静默失败。
- 密码仅内存：服务重启或登出后需重新输入；这是已确认取舍。
- 删掉 sysfs 链路探测后，左栏不再显示 USB 物理链路细节，只显示 CUPS 上报状态；UI 文案需同步。
- 上游 401/403 映射为 502，避免触发前端 401→登出死循环（遵循 `AGENTS.md` 会话安全约束）。
- 50MB 打印上限沿用；第一版把文件读入 Buffer 一次性发送，后续可改流式。
- 不做 CUPS 队列增删；打印机列表完全来自远端 CUPS 已配置队列。