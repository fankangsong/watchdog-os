# watchdog-os

系统探针监控面板（Classicy / Mac OS 9 桌面风格）：CPU、内存、温度、磁盘、进程、打印机；另有文件管理器、编辑器、财务账本、HEIC 转换器与 AI 聊天。

前端 React 19 + TypeScript + Vite，后端是零第三方运行时依赖的 Node.js HTTP 服务。

## 快速开始

需要 Node.js ≥ 22.5 与 pnpm。

```bash
cp .env.example .env        # Windows: Copy-Item .env.example .env
# 填写 PASSWORD；JWT_SECRET 用 openssl rand -hex 32 生成
pnpm install
pnpm dev                    # 后端 :3000 + 前端 :5173
```

生产模式：`pnpm build && pnpm start`，访问 <http://localhost:3000>。Linux 下用 `./run.sh start|restart|stop|status` 管理服务。

## 配置

配置只认项目根目录 `.env`（同名环境变量优先），完整字段与默认值见 [`.env.example`](./.env.example)。只有 `PASSWORD` 和 `JWT_SECRET` 必配；两者是独立秘密，更换 `JWT_SECRET` 会让所有会话失效。

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 开发，前后端一起启动 |
| `pnpm typecheck` | 前后端类型检查 |
| `pnpm build` / `pnpm start` | 构建 / 运行生产版 |
| `node test/test-fs-api.js` | 文件管理 API 冒烟（自起服务） |
| `$env:PASSWORD='…'; node test/test-smoke.js` | 端到端冒烟（需服务已运行） |

更多脚本在 `test/` 与 `scripts/`。

## 详细资料

- 开发约定、安全约束、验证清单：[`AGENTS.md`](./AGENTS.md)
- Platinum 视觉规范：[`docs/platinum-ui/platinum.md`](./docs/platinum-ui/platinum.md)
- UI 设计与编码流程：[`AGENTS.md`](./AGENTS.md)、[`skills/platinum-ui/`](./skills/platinum-ui/SKILL.md)
