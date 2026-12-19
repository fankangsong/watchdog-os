# watchdog-os

系统探针监控面板（Classicy / Mac OS 9 桌面风格）：CPU、内存、温度、磁盘、进程、打印机；另有文件管理器、编辑器、财务账本、HEIC 转换器与 AI 聊天。

前端 React 19 + TypeScript + Vite，后端是零第三方运行时依赖的 Node.js HTTP 服务。

## 快速开始

需要 Node.js ≥ 22.5 与 pnpm。

```bash
pnpm install
pnpm dev                    # 后端 :3000 + 前端 :5173
```

首次启动会自动进入强制 Setup Assistant（登录前引导）：打开页面，按 Start / Account / Security / Review 完成系统配置（访问密码、JWT 密钥、会话策略等），写入 `~/.watchdog-os/config.yaml` 后直接热切换登录（无需重启）。监听地址 / 端口 / basePath 属于启动期配置，通过环境变量或项目根 `.env` 的 `HOST` / `PORT` / `BASE_PATH` 指定（模板见 `.env.example`）。

生产模式：`pnpm build && pnpm start`，访问 <http://localhost:3000>。Linux 下用 `./run.sh start|restart|stop|status` 管理服务。

## 配置

唯一配置来源是 `~/.watchdog-os/config.yaml`（默认权限 `0600`；`WATCHDOG_HOME` 仅用于测试或隔离环境时覆盖配置目录）。完整字段与默认值见 [`config.example.yaml`](./config.example.yaml)。

- `system`：会话安全（访问密码、用户名、jwtSecret、会话有效期、cookieSecure、publicOrigin；由 Setup Assistant 录入）与服务监听回退（port / host / basePath）。监听参数优先级：环境变量 > 项目根 `.env` > `config.yaml` 的 `system.server` > 默认值，仅启动时读取；修改监听参数请改 `.env` / 环境变量并重启进程。
- `apps`：各应用配置。完成系统引导时会自动写入默认值，之后可在各应用的 Settings 菜单中个性化修改。
- JWT 密钥轮换：`node scripts/rotate-jwt-secret.mjs`（会让所有已签发会话失效，重启后生效）。
- `.env` 仅承载启动期监听参数 `HOST` / `PORT` / `BASE_PATH`；其余业务配置只来自 `~/.watchdog-os/config.yaml`，不读取环境变量（`.env` 中出现其他键会 `[warn]` 忽略）。

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 开发，前后端一起启动 |
| `pnpm typecheck` | 前后端类型检查 |
| `pnpm build` / `pnpm start` | 构建 / 运行生产版 |
| `node test/test-fs-api.js` | 文件管理 API 冒烟（自起服务） |
| `$env:PASSWORD='…'; node test/test-smoke.js` | 端到端冒烟（连接已运行且已完成引导的服务；`PASSWORD` 仅为测试客户端输入的登录密码） |

配置与首次引导回归：`node test/test-yaml-config.mjs`、`node test/test-setup-api.js`、`node test/test-app-config-api.js`。更多脚本在 `test/` 与 `scripts/`。

## 详细资料

- 开发约定、安全约束、验证清单：[`AGENTS.md`](./AGENTS.md)
- Platinum 视觉规范：[`docs/platinum-ui/platinum.md`](./docs/platinum-ui/platinum.md)
- UI 设计与编码流程：[`AGENTS.md`](./AGENTS.md)、[`skills/platinum-ui/`](./skills/platinum-ui/SKILL.md)
