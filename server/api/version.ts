/**
 * 版本信息接口（零依赖，只读一次后缓存）：
 * GET /api/version → { version, commit, node, uptime }
 *  - version：package.json 的 version（部署目录缺文件时回退空串）
 *  - commit：服务端源码对应仓库的最后一次 commit 短 id（非 git 环境为空串）
 *  - node / uptime：当前进程的运行时信息
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/* ESM 源码编译为 CommonJS（dist/server/api/*.js）：__dirname = dist/server/api，
   上溯三级到项目根（package.json 与 .git 所在目录） */
const PROJECT_ROOT = join(__dirname, '..', '..', '..');

interface VersionInfo {
  version: string;
  commit: string;
  node: string;
  uptime: number;
}

let cachedVersion = '';
let cachedCommit = '';
let resolved = false;

/** 懒解析并缓存版本与 commit：commit 起子进程跑一次 git rev-parse，失败静默回退 */
function resolveStatic(): { version: string; commit: string } {
  if (resolved) return { version: cachedVersion, commit: cachedCommit };
  resolved = true;
  try {
    const pkg = JSON.parse(readFileSync(join(PROJECT_ROOT, 'package.json'), 'utf8')) as { version?: string };
    cachedVersion = typeof pkg.version === 'string' ? pkg.version : '';
  } catch {
    // 产物单独部署且不带 package.json：版本留空
  }
  try {
    cachedCommit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: PROJECT_ROOT,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    // 非 git 环境（产物部署）：commit 留空
  }
  return { version: cachedVersion, commit: cachedCommit };
}

export function getVersionInfo(): VersionInfo {
  const { version, commit } = resolveStatic();
  return { version, commit, node: process.version, uptime: Math.floor(process.uptime()) };
}
