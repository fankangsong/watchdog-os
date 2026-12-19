# 功能对照与接口

本表用于在 `web/` 现有 Classicy 应用里按应用推进内容区像素还原。外壳与窗口管理已由 Classicy 完成，不需要重建；接口以 `web/api/index.ts` 与 `server/router.ts` 当前实现为准。

| 应用内容区 | demo 页面 | 当前状态 | 后端接口 |
| --- | --- | --- | --- |
| Chat | `chat.html` | 首个样板，按本 skill 校准中 | `/api/chat/*` |
| Files（srv-finder.app） | `files.html` | 待校准 | `/api/fs/*`、`/api/archive/*` |
| Editor | `code-editor.html` | 待校准 | `/api/drafts`、`/api/fs/*` |
| Terminal | `terminal.html` | 待校准 | `/api/terminal/*`（WS，代理需保留 Host） |
| System Monitor | `monitor.html` | 待校准 | `GET /api/metrics`、`/api/processes` |
| Printer | — | 待校准 | `/api/metrics`（printer 字段） |
| HEIC Converter | — | 待校准 | 服务端 `ffmpeg`（`POST /api/converter/convert`） |
| Ledger | — | 待校准 | `/api/prefs/*` 与本地数据 |
| 登录/启动 | `login.html`、`boot.html` | 由现有实现负责 | `/api/auth/check`、`/api/login`、`/api/logout` |
| 主题/夜间 | `monitor.html` 的 Night 开关 | Classicy 主题 + 内容区补充 | localStorage |

## 迁移注意

- Cookie 是唯一凭据；不要从 localStorage 读 token。
- 401 统一走登出收口，不要另发 `/api/logout`。
- 内容区样式只放在 `wd-*`/`pt-*`；不改 `classicy.css` 或外观包内部规则。
- 每个应用交付时附规格→组件映射表与差异台账；外壳差异记录后不再 patch。
