#!/usr/bin/env node
/* 图片加载调度回归测试（web/utils/imageLoader.ts）：零依赖（esbuild 仅作 TS 转译，缺失时 SKIP）。
   守护「预览图片请求挤占同源连接、关窗后无法取消」的修复：
     1. 并发闸门：同时在飞请求数 <= 3，其余排队；
     2. cancelScope：abort 在飞请求 + reject 排队请求 + revoke objectURL；
     3. 取消后队列清空、槽位归还，后续请求可继续；
     4. 已完成请求的 scope 取消时其 blob URL 被 revoke（无泄漏）；
     5. 401 幂等：批量 401 只触发一次登出通知；
     6. cancelByPrefix / cancelAll 批量取消。 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'web', 'utils', 'imageLoader.ts');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-image-loader-'));

let passed = 0;
let failed = 0;
function ok(name, cond, extra = '') {
  if (cond) {
    passed++;
    console.log(`PASS ${name}${extra ? ' — ' + extra : ''}`);
  } else {
    failed++;
    console.log(`FAIL ${name}${extra ? ' — ' + extra : ''}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function loadEsbuild() {
  try {
    return await import('esbuild');
  } catch {
    const pnpmDir = path.join(ROOT, 'node_modules', '.pnpm');
    if (fs.existsSync(pnpmDir)) {
      for (const name of fs.readdirSync(pnpmDir)) {
        if (!name.startsWith('esbuild@')) continue;
        const entry = path.join(pnpmDir, name, 'node_modules', 'esbuild', 'lib', 'main.js');
        if (fs.existsSync(entry)) return import(pathToFileURL(entry).href);
      }
    }
    throw new Error('esbuild not found (npm/pnpm 布局均未命中)');
  }
}

/* 把 imageLoader.ts 打包为 Node ESM：
   - session 用桩替代（记录通知次数，避免真实登出 / localStorage）
   - 不注入 window：模块不会注册 pagehide（测试自行调 cancelAll） */
async function bundleLoader() {
  const stub = path.join(TMP, 'stub-session.mjs');
  fs.writeFileSync(
    stub,
    `export function notifyUnauthorized() { globalThis.__unauthCalls = (globalThis.__unauthCalls || 0) + 1; }
export function __reset() { globalThis.__unauthCalls = 0; }
`
  );
  const out = path.join(TMP, 'imageLoader.mjs');
  const esbuild = await loadEsbuild();
  // alias 不接受相对路径，用 onResolve 把 session 模块重定向到桩（目录重组后为 ../common/session）
  const sessionStub = {
    name: 'session-stub',
    setup(build) {
      build.onResolve({ filter: /^(?:\.\.?\/)+(?:common\/)?session$/ }, () => ({ path: stub }));
    },
  };
  await esbuild.build({
    entryPoints: [SRC],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: out,
    plugins: [sessionStub],
    logLevel: 'silent',
  });
  return out;
}

/* ---- 浏览器环境桩：可控延迟的 fetch + objectURL 记账 ---- */
function makeEnv({ statuses = {}, delays = {} } = {}) {
  const state = {
    inFlight: 0,
    peak: 0,
    created: [],
    revoked: [],
    aborted: 0,
    calls: [],
  };
  globalThis.fetch = async (url, init = {}) => {
    const key = String(url).replace(/^.*path=([^&]*).*$/, '$1');
    state.inFlight++;
    state.peak = Math.max(state.peak, state.inFlight);
    state.calls.push(key);
    const delay = delays[key] ?? 20;
    await new Promise((resolve, reject) => {
      const t = setTimeout(resolve, delay);
      if (init.signal) {
        init.signal.addEventListener('abort', () => {
          clearTimeout(t);
          state.aborted++;
          reject(new DOMException('Aborted', 'AbortError'));
        });
      }
    }).finally(() => {
      state.inFlight--;
    });
    const status = statuses[key] ?? 200;
    return {
      status,
      ok: status >= 200 && status < 300,
      blob: async () => ({ size: 1, key }),
    };
  };
  let id = 0;
  globalThis.URL.createObjectURL = (blob) => {
    const u = `blob:mock/${blob.key}-${++id}`;
    state.created.push(u);
    return u;
  };
  globalThis.URL.revokeObjectURL = (u) => {
    state.revoked.push(u);
  };
  return state;
}

let bundle;
try {
  bundle = await bundleLoader();
} catch (e) {
  console.log(`SKIP 图片加载调度测试（esbuild 不可用：${(e && e.message) || e}）`);
  process.exit(0);
}
let caseNo = 0;
async function freshLoader() {
  return import(`${pathToFileURL(bundle).href}?case=${++caseNo}`);
}
const session = {
  __reset: () => { globalThis.__unauthCalls = 0; },
  get unauthorizedCalls() { return globalThis.__unauthCalls || 0; },
};

(async () => {
  /* 场景 1：并发闸门 —— 10 张图同时在飞，峰值 <= 3 */
  {
    const env = makeEnv({ delays: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`img${i}`, 60])) });
    const m = await freshLoader();
    const ps = Array.from({ length: 10 }, (_, i) => m.loadImage(`/api/fs/raw?path=img${i}`, 'finder:w1').catch(() => null));
    await sleep(10);
    const early = m.__stats();
    ok('场景1 并发峰值<=3', env.peak <= 3, `peak=${env.peak}`);
    ok('场景1 其余排队', early.queued > 0, `queued=${early.queued}`);
    await Promise.all(ps);
    ok('场景1 全部完成', env.created.length === 10, `created=${env.created.length}`);
  }

  /* 场景 2：cancelScope —— abort 在飞 + reject 排队 + revoke URL */
  {
    const env = makeEnv({ delays: Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`s${i}`, 200])) });
    const m = await freshLoader();
    const settled = [];
    const ps = Array.from({ length: 6 }, (_, i) =>
      m.loadImage(`/api/fs/raw?path=s${i}`, 'finder:w2')
        .then((u) => { settled.push(`ok:${u}`); })
        .catch((e) => { settled.push(`err:${e?.name || 'x'}`); })
    );
    await sleep(15);
    m.cancelScope('finder:w2');
    await Promise.all(ps);
    await sleep(20);
    ok('场景2 在飞的被abort', env.aborted > 0, `aborted=${env.aborted}`);
    ok('场景2 排队的未补发', env.calls.length <= 3, `calls=${env.calls.length}`);
    ok('场景2 全部以AbortError结算', settled.every((s) => s.startsWith('err:AbortError')), settled.join(','));
    ok('场景2 scope已清空', m.__stats().scopes === 0);
  }

  /* 场景 3：取消后槽位归还，新 scope 请求可继续 */
  {
    const env = makeEnv({ delays: { a: 300, b: 5 } });
    const m = await freshLoader();
    const p1 = m.loadImage('/api/fs/raw?path=a', 'finder:w3').catch(() => null);
    await sleep(10);
    m.cancelScope('finder:w3');
    await p1;
    const url = await m.loadImage('/api/fs/raw?path=b', 'finder:w4');
    ok('场景3 取消后新请求成功', typeof url === 'string' && url.startsWith('blob:'), url);
  }

  /* 场景 4：已完成请求的 URL 在 scope 取消时被 revoke */
  {
    const env = makeEnv({ delays: { done: 5 } });
    const m = await freshLoader();
    await m.loadImage('/api/fs/raw?path=done', 'finder:w5');
    ok('场景4 URL已创建', env.created.length === 1);
    ok('场景4 取消前未revoke', env.revoked.length === 0);
    m.cancelScope('finder:w5');
    ok('场景4 取消时revoke', env.revoked.length === 1, JSON.stringify(env.revoked));
  }

  /* 场景 5：401 幂等 —— 3 张图同时 401 只触发一次登出 */
  {
    session.__reset();
    const env = makeEnv({ statuses: { e1: 401, e2: 401, e3: 401 } });
    const m = await freshLoader();
    const ps = Array.from({ length: 3 }, (_, i) => m.loadImage(`/api/fs/raw?path=e${i}`, 'finder:w6').catch(() => null));
    await Promise.all(ps);
    ok('场景5 401只通知一次', session.unauthorizedCalls === 1, `calls=${session.unauthorizedCalls}`);
  }

  /* 场景 6：cancelByPrefix / cancelAll */
  {
    const env = makeEnv({ delays: { p1: 200, p2: 200, p3: 200 } });
    const m = await freshLoader();
    const ps = [
      m.loadImage('/api/fs/raw?path=p1', 'finder:a').catch(() => null),
      m.loadImage('/api/fs/raw?path=p2', 'editor:b').catch(() => null),
      m.loadImage('/api/fs/raw?path=p3', 'finder:c').catch(() => null),
    ];
    await sleep(10);
    m.cancelByPrefix('finder:');
    // cancel 后立即检查：finder 的两个 scope 已清，editor:b 仍在飞
    const afterPrefix = m.__stats();
    ok('场景6 前缀取消后仅剩editor', afterPrefix.scopes === 1, JSON.stringify(afterPrefix));
    m.cancelAll();
    ok('场景6 cancelAll清空', m.__stats().scopes === 0 && m.__stats().queued === 0);
    await Promise.all(ps);
  }

  try {
    fs.rmSync(TMP, { recursive: true, force: true });
  } catch { /* 临时目录清理失败忽略 */ }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('测试执行异常:', e);
  process.exit(1);
});
