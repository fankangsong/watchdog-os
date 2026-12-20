import { defineConfig, type Plugin, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
/* Node 内建模块类型来自 devDependency @types/node（仅编译期，不进运行时产物）。
 * 后端零第三方运行时依赖的约定不变。 */
import { cpSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { parseYaml } from './server/lib/yaml';
import { loadDotEnvFile, resolveListenerSettings } from './server/lib/bootstrapEnv';

/* ---- PWA（manifest / Service Worker / 图标）：构建末期落进 dist/client/ ----
 * 为什么不用 vite-plugin-pwa：项目前后端都保持零依赖风格，且安装/离线所需的
 * 文件很少（一个 manifest、一个 sw、四张 PNG），手写插件更直观可控。
 *
 * manifest 与 sw.js 必须放在 basePath 根（如 /tkp/manifest.webmanifest）：
 * sw.js 的 scope 取其所在目录，放错位置（如 assets/ 下）scope 就只覆盖子目录。
 * 因此不走 Vite 的 assets 管线（会被加内容 hash），而是在 closeBundle 原样拷贝，
 * 并用相对 URL（'./'）书写，使同一份产物适配任意 basePath。 */
const PWA_DIR = resolve(__dirname, 'pwa');

/** 递归收集 dist/client/ 下文件，返回以 dist/client/ 为根的 './' 相对 URL（供 SW 预缓存） */
function collectDistFiles(dist: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const fp = join(dir, name);
      if (statSync(fp).isDirectory()) walk(fp);
      else out.push('./' + relative(dist, fp).split(sep).join('/'));
    }
  };
  walk(dist);
  return out;
}

function pwaPlugin(): Plugin {
  return {
    name: 'watchdog-os-pwa',
    apply: 'build',
    closeBundle() {
      const dist = resolve(__dirname, 'dist', 'client');
      if (!existsSync(PWA_DIR)) return;
      // 1) manifest / 图标 / sw.js 模板原样拷贝到 dist/client 根（固定路径，无内容 hash）
      cpSync(PWA_DIR, dist, { recursive: true });
      // 2) 由模板生成 dist/sw.js：注入预缓存清单与构建号。
      //    .map 不预缓存（开发排障用，运行时不会请求）；sw.js 自身与 index.html 单独处理
      const precache = collectDistFiles(dist).filter(
        (u) => !u.endsWith('.map') && u !== './sw.js' && u !== './index.html'
      );
      // ⚠️ 必须 replaceAll：文件头注释里也出现占位符字样，单次 replace 会误替换注释、
      // 把代码里的占位符原样漏进产物（SW 一注册就 ReferenceError）
      const sw = readFileSync(join(PWA_DIR, 'sw.js'), 'utf8')
        .replaceAll('__BUILD_ID__', String(Date.now()))
        .replaceAll('__PRECACHE__', JSON.stringify(precache, null, 2));
      writeFileSync(join(dist, 'sw.js'), sw);
      // 3) 给 dist/client/index.html 注入 PWA 标签：放在源码 <!--pwa--> 占位处（缺失则兜底 </head> 前）。
      //    在最终产物上做字符串替换而非走 transformIndexHtml，避免 Vite 把这些相对 URL
      //    当资产解析、改写进带 hash 的 assets/（那会破坏 manifest/sw 的固定路径）
      const tags = [
        '<link rel="manifest" href="./manifest.webmanifest" />',
        '<meta name="theme-color" content="#7D9EEC" />',
        '<link rel="apple-touch-icon" href="./icons/apple-touch-icon.png" />',
        '<meta name="apple-mobile-web-app-capable" content="yes" />',
        '<meta name="apple-mobile-web-app-title" content="WatchDog OS" />',
        '<meta name="mobile-web-app-capable" content="yes" />',
      ].join('\n    ');
      const idxPath = join(dist, 'index.html');
      let html = readFileSync(idxPath, 'utf8');
      html = html.includes('<!--pwa-->')
        ? html.replace('<!--pwa-->', tags)
        : html.replace('</head>', '    ' + tags + '\n  </head>');
      writeFileSync(idxPath, html);
    },
  };
}

// 前端 tsconfig 的 types 仅含 vite/client（不暴露 Node 全局），按需声明最小 process 形状
declare const process: { cwd(): string; env: Record<string, string | undefined> };

/** 开发代理目标：读取 ~/.watchdog-os/config.yaml 的 system.server（缺失/损坏回退 3000 / /）。 */
function devBackend(): { port: number; basePath: string } {
  const home = process.env.WATCHDOG_HOME || join(homedir(), '.watchdog-os');
  let configServer: { host: string; port: number; basePath: string } = {
    host: '0.0.0.0',
    port: 3000,
    basePath: '/',
  };
  try {
    const parsed = parseYaml(readFileSync(join(home, 'config.yaml'), 'utf8')) as {
      system?: { server?: { host?: unknown; port?: unknown; basePath?: unknown } };
    };
    const port = Number(parsed?.system?.server?.port);
    let base = String(parsed?.system?.server?.basePath ?? '/').trim() || '/';
    if (!base.startsWith('/')) base = '/' + base;
    if (base.length > 1) base = base.replace(/\/+$/, '') || '/';
    configServer = {
      host: String(parsed?.system?.server?.host ?? '0.0.0.0') || '0.0.0.0',
      port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 3000,
      basePath: base,
    };
  } catch {
    /* config.yaml 尚不存在（Setup Mode）：回退默认值，仍可被 env / .env 覆盖 */
  }
  const envFile = process.env.WATCHDOG_ENV_FILE ? resolve(process.env.WATCHDOG_ENV_FILE) : resolve(__dirname, '.env');
  const listener = resolveListenerSettings({
    config: configServer,
    envFile: loadDotEnvFile(envFile),
    env: process.env,
  });
  return { port: listener.port, basePath: listener.basePath };
}

type ProxyServerLike = Parameters<NonNullable<ProxyOptions['configure']>>[0];

/** 开发代理以根路径暴露页面，但后端 Cookie Path 带有 basePath：把 Set-Cookie 的 Path 改回 /。 */
function installCookiePathRewrite(proxy: ProxyServerLike, prefix: string): void {
  if (!prefix) return;
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(;\\s*Path=)${escaped}(?=;|$)`, 'i');
  proxy.on('proxyRes', (proxyRes) => {
    const raw = proxyRes.headers['set-cookie'];
    if (!raw) return;
    proxyRes.headers['set-cookie'] = (Array.isArray(raw) ? raw : [raw]).map((c) => c.replace(re, '$1/'));
  });
}

/**
 * dev-only 页面：/{base_path}/ui-guide/{,controls/,window/,editor/} 由 Vite 中间件
 * 统一提供 web/ui-guide/index.html，由前端按 location.pathname 选择示例。
 * apply:'serve' 保证插件不参与生产构建；构建入口仍只有根 index.html，
 * ui-guide 目录不在依赖图内，也不会被拷进 dist/client。
 */
function uiGuideDevPlugin(prefix: string): Plugin {
  // 同时接受带 basePath 的规范地址与 dev 友好的根地址：
  // Vite dev 的页面本身挂在 '/'，平时访问主应用也是 '/'，只按 basePath 拦截会落回主应用。
  const routes = Array.from(new Set([`${prefix}/ui-guide`, '/ui-guide']));
  const pages = new Set(['', 'controls', 'window', 'editor']);
  return {
    name: 'watchdog-os-ui-guide-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = (req.url || '').split('?')[0];
        for (const route of routes) {
          if (path !== route && !path.startsWith(`${route}/`)) continue;
          const rest = path === route ? '' : path.slice(route.length).replace(/^\/+|\/+$/g, '');
          if (!pages.has(rest)) return next();
          if (!path.endsWith('/')) {
            res.statusCode = 302;
            res.setHeader('Location', `${path}/`);
            res.end();
            return;
          }
          try {
            const file = resolve(__dirname, 'web', 'ui-guide', 'index.html');
            const html = await server.transformIndexHtml(path, readFileSync(file, 'utf8'));
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(html);
          } catch (error) {
            next(error);
          }
          return;
        }
        next();
      });
    },
  };
}

// base: './' 让构建产物使用相对路径引用资源，
// 使 SPA 能在任意 basePath 子路径（如 /tkp/）下直接可用。
export default defineConfig(() => {
  // 代理目标跟随启动期监听配置（HOST / PORT / BASE_PATH，env / .env 优先，config.yaml 回退）。
  const { port: backendPort, basePath } = devBackend();
  const backend = `http://127.0.0.1:${backendPort}`;
  const prefix = basePath === '/' ? '' : basePath;
  const toBackend = (p: string): string => (prefix ? `${prefix}${p}` : p);
  return {
    base: './',
    // Classicy 3.x+ 的资源用 new URL(..., import.meta.url) 引用，Vite 预打包会破坏路径
    optimizeDeps: {
      exclude: ['@classicy/classicy', '@classicy/appearance-platinum'],
    },
    // 不启用 Vite 的 publicDir：静态资源统一由根 index.html 引用并打包进 assets/
    // （旧版零依赖前端 public/ 已移除，这里保持关闭以防误建目录导致产物混入无关文件）
    publicDir: false,
    plugins: [react(), uiGuideDevPlugin(prefix), pwaPlugin()],
    build: {
      // 前端产物落 dist/client，后端 tsc 产物落 dist/server；两者互不清理。
      outDir: 'dist/client',
      emptyOutDir: true,
      minify: 'terser',
      // 桌面框架（Classicy 核心 + Platinum 外观）体积固有且几乎不随业务迭代变化，
      // 单独成块可让应用代码更新时浏览器直接复用框架缓存。真正的首屏瘦身靠按需 import
      // （CodeMirror / xterm / marked 等均已拆成懒加载 chunk）。
      // 注意：Classicy 内部动态 import 的 pdf / pdf worker / fflate / theme codec 必须保持
      // 独立懒加载 chunk，排除在外，否则会被并进首屏 vendor 反而增大初始加载。
      // 拆分后最大的块是 classicy 框架核心（约 4.2 MB，首屏必需、无法再按需），
      // 阈值设在其略上方：既消除已知大块的噪声，又能在将来新增超大包时照常告警。
      chunkSizeWarningLimit: 4300,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (/pdf-|PdfWorker|fflate|ThemeLinkCodec/.test(id)) return undefined;
            if (id.includes('@classicy')) return 'classicy';
            return undefined;
          },
        },
      },
    },
    server: {
      port: 5173,
      // 开发时直接代理后端 API（端口来自 ~/.watchdog-os/config.yaml，默认 3000）
      // 注意：终端代理含 WebSocket 升级，需 ws: true 且置于更宽泛的 /api 之前
      proxy: {
        // 终端 WS 必须保留浏览器原始 Host：后端按 Host 做 Origin 同源校验，
        // changeOrigin:true 会把 Host 改成后端端口，导致 5173 页面的升级被 403。
        // 后端配置了 basePath 时（如 /tkp），开发代理必须补回前缀，否则后端按 404 拒绝。
        '/api/terminal': {
          target: backend,
          changeOrigin: false,
          ws: true,
          rewrite: toBackend,
          configure: (proxy) => installCookiePathRewrite(proxy, prefix),
        },
        '/api': {
          target: backend,
          changeOrigin: true,
          rewrite: toBackend,
          configure: (proxy) => installCookiePathRewrite(proxy, prefix),
        },
      },
    },
  };
});
