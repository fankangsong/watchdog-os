#!/usr/bin/env node
/*
 * 全量鉴权健全性审计（连接已运行的服务）
 *
 * 目的：逐一验证后端的每个接口是否都做了用户身份验证，是否存在鉴权漏洞。
 * 覆盖：
 *   1. 公开白名单（health / auth-check / login / logout / SPA / PWA）行为符合契约，不被误鉴权；
 *   2. 受保护路由全量遍历——每条路由在无 Cookie / 伪造 Bearer / x-auth-token / 畸形 Cookie /
 *      伪造 token 五种情形下都必须返回统一 401（含 WWW-Authenticate: Bearer）；
 *   3. 记住密码会话的设备绑定（签发三因子、换设备失效、缺设备失效）；
 *   4. 终端 WebSocket 升级的鉴权与 Origin 校验。
 *
 * 路由清单来源：server/router.ts 的 route()/handleUpgrade() 分支 + server/api/*.ts 子路由。
 * 后端新增受保护接口时，请同步更新下方 PROTECTED 数组。
 *
 * 用法（PowerShell，服务需先启动）：
 *   $env:PASSWORD='<访问密码>'; node test/test-auth-audit.js
 * 可选：
 *   $env:BASE_HOST='http://localhost:3000'   # 默认 http://localhost:3000
 *   $env:BASE_PATH='/tkp'                    # 服务 basePath，默认 /
 *   $env:LOGIN_USERNAME='ops'                # 服务配置 system.auth.username 时需提供
 *
 * 说明：JWT 签名算法混淆（alg:none）、exp 类型攻击等需持有 JWT_SECRET 的构造性测试，
 *       由自起型 test-remember-login-api.js 覆盖，本脚本不重复。
 */
'use strict';
const http = require('http');
const https = require('https');

/** 被测服务地址 */
const BASE_HOST = process.env.BASE_HOST || 'http://localhost:3000';
/** 访问密码（填入服务配置中的访问密码） */
const PASSWORD = process.env.PASSWORD;
/** 服务 basePath，规范化为 '' 或 '/xxx' */
const BASE_PATH = (process.env.BASE_PATH || '/').replace(/\/+$/, '') || '/';
/** 服务配置中的用户名（未配置 system.auth.username 时留空，只传 password） */
const LOGIN_USERNAME = process.env.LOGIN_USERNAME || '';

const PREFIX = BASE_PATH === '/' ? '' : BASE_PATH;
const url = (path) => `${BASE_HOST}${PREFIX}${path}`;

/** 分组统计 */
const GROUP_LABEL = {
  public: '公开白名单',
  protected: '受保护接口遍历',
  remember: '记住密码 / 设备绑定',
  ws: '终端 WS 鉴权',
};
const stats = {};
for (const k of Object.keys(GROUP_LABEL)) stats[k] = { pass: 0, fail: 0, skip: 0, failures: [] };

function check(group, name, cond, detail) {
  const g = stats[group];
  if (cond) {
    g.pass++;
    console.log(`  ✅ ${name}`);
  } else {
    g.fail++;
    g.failures.push(`${name}${detail ? '  ' + detail : ''}`);
    console.log(`  ❌ ${name}  ${detail || ''}`);
  }
}
function skip(group, name, reason) {
  stats[group].skip++;
  console.log(`  ⏭  ${name} — SKIP: ${reason}`);
}

/** 通用请求封装：手动带 Cookie 头、禁止跟随重定向，返回状态码 / 文本 / Set-Cookie / 鉴权头 */
async function req(path, opts = {}, cookies = '') {
  const headers = Object.assign({}, opts.headers || {});
  if (cookies) headers['Cookie'] = cookies;
  const r = await fetch(url(path), Object.assign({}, opts, { headers, redirect: 'manual' }));
  return {
    status: r.status,
    body: await r.text(),
    setCookie: r.headers.get('set-cookie') || '',
    wwwAuthenticate: r.headers.get('www-authenticate') || '',
  };
}

/** 按路由定义的方法发请求；写方法带空 JSON body（鉴权在 readBody 之前，body 不影响结果） */
async function sendRoute(route, headers = {}, cookies = '') {
  const opts = { method: route.method, headers: Object.assign({}, headers) };
  if (route.method === 'POST' || route.method === 'PUT' || route.method === 'PATCH') {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = '{}';
  }
  return req(route.path, opts, cookies);
}

/** 统一 401 契约校验：状态码 + 响应体 error + WWW-Authenticate: Bearer */
function assertUnauthorized(group, name, r) {
  let body = null;
  try { body = JSON.parse(r.body); } catch { /* 非 JSON 按失败处理 */ }
  const ok =
    r.status === 401 &&
    !!body && body.error === 'Unauthorized' &&
    /^Bearer$/i.test(r.wwwAuthenticate);
  check(group, name, ok, `status=${r.status} body=${r.body.slice(0, 80)} www-auth=${r.wwwAuthenticate}`);
}

/** 解 JWT payload（仅测试断言用，不验签） */
function payload(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
}
/** 从 Set-Cookie 取 sp_token 值 */
function tokenOf(setCookie) {
  return (setCookie.split(';')[0].match(/^sp_token=(.+)$/) || [])[1] || '';
}

/** 原始 WS 升级握手：rejectUpgrade 会回 HTTP 文本响应（触发 response），成功则触发 upgrade */
function wsProbe(path, headers = {}) {
  return new Promise((resolve) => {
    const target = new URL(url(path));
    const lib = target.protocol === 'https:' ? https : http;
    const reqObj = lib.request({
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: target.pathname + target.search,
      method: 'GET',
      headers: Object.assign({
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version': '13',
      }, headers),
    });
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      reqObj.destroy();
      finish({ status: 0, error: 'timeout' });
    }, 5000);
    reqObj.on('response', (res) => finish({ status: res.statusCode || 0 }));
    reqObj.on('upgrade', (res, socket) => {
      socket.destroy(); // 不真正建立终端会话
      finish({ status: res.statusCode || 101 });
    });
    reqObj.on('error', () => finish({ status: 0, error: 'network' }));
    reqObj.end();
  });
}

/** 受保护接口清单（路径 + 定义方法）；鉴权在方法/参数校验之前，方法仅用于贴近真实请求 */
const R = (label, path, method = 'GET') => ({ label, path, method });
const PROTECTED = [
  // Printer API
  R('printer 状态', '/api/printer'),
  R('printer 历史', '/api/printer/history'),
  R('printer 测试页', '/api/printer/test-page', 'POST'),
  R('printer 打印', '/api/printer/print', 'POST'),
  R('printer 恢复', '/api/printer/resume', 'POST'),
  R('printer 任务控制', '/api/printer/job', 'POST'),
  // 系统指标
  R('metrics', '/api/metrics'),
  R('processes', '/api/processes'),
  R('结束进程', '/api/processes/end', 'POST'),
  // 终端
  R('终端状态', '/api/terminal/status'),
  R('终端 token 代理', '/api/terminal/token'),
  R('终端 WS 路径(HTTP)', '/api/terminal/ws'),
  // 文件 / 归档
  R('归档能力', '/api/fs/archive/caps'),
  R('归档解压', '/api/fs/archive/extract', 'POST'),
  R('归档压缩', '/api/fs/archive/compress', 'POST'),
  R('文件列表', '/api/fs/list'),
  R('文件读取', '/api/fs/read'),
  R('文件原始读取', '/api/fs/raw'),
  R('文件写入', '/api/fs/write', 'PUT'),
  R('文件上传', '/api/fs/upload', 'POST'),
  R('新建目录', '/api/fs/mkdir', 'POST'),
  R('删除文件', '/api/fs/delete', 'POST'),
  R('重命名', '/api/fs/rename', 'POST'),
  R('复制', '/api/fs/copy', 'POST'),
  R('收藏夹', '/api/fs/favorites'),
  // 偏好
  R('偏好 editor', '/api/prefs/editor'),
  R('偏好 finder', '/api/prefs/finder'),
  R('偏好 terminal', '/api/prefs/terminal'),
  // 草稿
  R('草稿集合', '/api/drafts'),
  R('草稿单条', '/api/drafts/session-audit-0001'),
  // 聊天代理
  R('聊天状态', '/api/chat/status'),
  R('聊天技能', '/api/chat/skills'),
  R('聊天模型选项', '/api/chat/model-options'),
  R('聊天补全', '/api/chat/completions', 'POST'),
  R('会话列表', '/api/chat/sessions'),
  R('会话详情', '/api/chat/sessions/sess-audit-0001'),
  R('会话消息', '/api/chat/sessions/sess-audit-0001/messages'),
  // 大模型用量
  R('DeepSeek 用量', '/api/usage/deepseek'),
  R('BigModel 用量', '/api/usage/bigmodel'),
  // 财务账本
  R('账本入口', '/api/ledger'),
  R('账本状态', '/api/ledger/status'),
  R('账本元数据', '/api/ledger/meta'),
  R('交易查询', '/api/ledger/transactions'),
  R('交易导出', '/api/ledger/transactions.csv'),
  R('分类规则', '/api/ledger/classification'),
  R('报表', '/api/ledger/report'),
  R('报表导出', '/api/ledger/report.csv'),
  R('导入预览', '/api/ledger/import/preview', 'POST'),
  R('导入提交', '/api/ledger/import/commit', 'POST'),
  R('导入批次', '/api/ledger/import/batches'),
  R('数据库信息', '/api/ledger/db/info'),
  R('备份列表', '/api/ledger/db/backups'),
  R('创建备份', '/api/ledger/db/backup', 'POST'),
  R('下载当前库', '/api/ledger/db/current.db'),
  R('恢复数据库', '/api/ledger/db/restore', 'POST'),
  // 快捷指令
  R('快捷指令列表', '/api/shortcuts'),
  R('快捷指令文件浏览', '/api/shortcuts/files'),
  R('快捷指令单条', '/api/shortcuts/sh-audit-0001', 'PUT'),
  R('运行快捷指令', '/api/shortcuts/sh-audit-0001/run', 'POST'),
  R('停止快捷指令', '/api/shortcuts/sh-audit-0001/stop', 'POST'),
  R('运行记录', '/api/shortcuts/sh-audit-0001/runs'),
  R('运行日志', '/api/shortcuts/runs/run-audit-0001/log'),
];

(async () => {
  if (!PASSWORD) {
    console.error('缺少 PASSWORD 环境变量（请填入服务配置中的访问密码）：');
    console.error(`  PowerShell: $env:PASSWORD="<访问密码>"; node test/test-auth-audit.js`);
    process.exit(1);
  }

  const cred = { password: PASSWORD };
  if (LOGIN_USERNAME) cred.username = LOGIN_USERNAME;
  const loginOpts = (extra = {}) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.assign({}, cred, extra)),
  });

  // 预检：服务配置了 system.auth.username 而脚本未提供时，登录会以 400 Invalid username 失败，
  // 导致依赖会话的专项全部跳过。提前识别并给出明确指引，避免误报一堆失败。
  const preflight = await req('/api/login', loginOpts());
  if (!LOGIN_USERNAME && preflight.status === 400 &&
      JSON.parse(preflight.body || '{}').error === 'Invalid username') {
    console.error('服务配置了 system.auth.username，请通过环境变量 LOGIN_USERNAME 提供后再运行：');
    console.error('  PowerShell: $env:LOGIN_USERNAME="<用户名>"; node test/test-auth-audit.js');
    process.exit(1);
  }

  console.log(`目标服务: ${url('')}  basePath=${BASE_PATH}`);
  console.log('\n=== 公开白名单（不应要求鉴权）===');

  let r = await req('/api/health');
  let health = {};
  try { health = JSON.parse(r.body); } catch { /* 忽略 */ }
  check('public', 'health 公开 200 且不泄露 hostname',
    r.status === 200 && health.ok === true && !health.hostname,
    `status=${r.status} body=${r.body.slice(0, 80)}`);

  r = await req('/api/auth/check');
  let probe = {};
  try { probe = JSON.parse(r.body); } catch { /* 忽略 */ }
  check('public', 'auth/check 未登录 → 200 + authenticated=false',
    r.status === 200 && probe.authenticated === false,
    `status=${r.status} body=${r.body.slice(0, 80)}`);
  check('public', 'auth/check 响应体仅含 authenticated',
    Object.keys(probe).join() === 'authenticated', r.body.slice(0, 80));

  r = await req('/api/login', loginOpts({ password: '__definitely_wrong_password__' }));
  check('public', 'login 错误密码 401', r.status === 401, `status=${r.status}`);

  r = await req('/api/logout', { method: 'POST' });
  check('public', 'logout 无会话仍 200 + 清 Cookie',
    r.status === 200 && /Max-Age=0/i.test(r.setCookie),
    `status=${r.status} set-cookie=${r.setCookie.slice(0, 120)}`);

  // SPA / PWA 静态资源：验证「不要求鉴权」（返回 401 才是问题；503 表示未 build，跳过）
  for (const p of ['/', '/index.html', '/login', '/manifest.webmanifest', '/sw.js']) {
    r = await req(p);
    if (r.status === 503) skip('public', `${p} 静态资源`, '服务未构建 dist/client');
    else check('public', `${p} 公开可达（非 401）`, r.status !== 401, `status=${r.status}`);
  }

  console.log(`\n=== 受保护接口全量遍历（${PROTECTED.length} 条 × 5 种鉴权情形）===`);
  const matrix = [
    { name: '无 Cookie', headers: {}, cookies: '' },
    { name: '伪造 Bearer 头', headers: { Authorization: 'Bearer forged-token-should-be-rejected' }, cookies: '' },
    { name: '伪造 x-auth-token 头', headers: { 'x-auth-token': 'forged-token-should-be-rejected' }, cookies: '' },
    { name: '畸形 Cookie', headers: {}, cookies: 'sp_token=%' },
    { name: '伪造 token', headers: {}, cookies: 'sp_token=forged-token-should-be-rejected' },
  ];
  for (const route of PROTECTED) {
    for (const m of matrix) {
      const r = await sendRoute(route, m.headers, m.cookies);
      assertUnauthorized('protected', `${route.label} ${route.method} ${route.path} — ${m.name}`, r);
    }
  }

  // 登录拿普通 token，供 auth/check 正向探测、remember 与 WS 专项使用
  r = await req('/api/login', loginOpts());
  let normalCookie = '';
  if (r.status === 200) {
    normalCookie = r.setCookie.split(';')[0];
    check('public', '普通登录 200 并下发 sp_token Cookie', /^sp_token=/.test(normalCookie), r.setCookie.slice(0, 120));
    check('public', '登录响应体不回传 token', !JSON.parse(r.body || '{}').token, r.body.slice(0, 80));

    r = await req('/api/auth/check', {}, normalCookie);
    check('public', 'auth/check 有效 Cookie → true',
      r.status === 200 && JSON.parse(r.body || '{}').authenticated === true, `status=${r.status}`);
  } else {
    check('public', '普通登录 200 并下发 sp_token Cookie', false, `status=${r.status} body=${r.body.slice(0, 80)}`);
  }

  console.log('\n=== 记住密码 / 设备绑定 ===');
  const DEVICE_ID = 'auth-audit-device-0001';
  const OTHER_DEVICE_ID = 'auth-audit-device-0002';
  if (!normalCookie) {
    skip('remember', '记住密码专项', '普通登录失败，请检查 PASSWORD / LOGIN_USERNAME');
  } else {
    r = await req('/api/login', loginOpts({ remember: true }), '');
    check('remember', 'remember:true 无设备 Cookie → 400',
      r.status === 400 && JSON.parse(r.body || '{}').error === 'Device identifier required',
      `status=${r.status} body=${r.body.slice(0, 80)}`);

    r = await req('/api/login', loginOpts({ remember: true }), `sp_did=${DEVICE_ID}`);
    check('remember', 'remember:true 带设备 Cookie → 200', r.status === 200, `status=${r.status}`);
    if (r.status === 200) {
      const loginBody = JSON.parse(r.body || '{}');
      const rememberToken = tokenOf(r.setCookie);
      const pl = payload(rememberToken);
      check('remember', 'remember 有效期 604800 秒',
        loginBody.expiresIn === 604800 && /;\s*Max-Age=604800(?:;|$)/i.test(r.setCookie),
        `expiresIn=${loginBody.expiresIn} set-cookie=${r.setCookie.slice(0, 120)}`);
      check('remember', 'payload 含 rmb:true', pl.rmb === true, JSON.stringify(Object.keys(pl)));
      check('remember', 'payload.dfp 为 64 位 hex', /^[0-9a-f]{64}$/.test(pl.dfp || ''), String(pl.dfp));
      check('remember', 'payload.pwd 为 64 位 hex（无明文密码）',
        /^[0-9a-f]{64}$/.test(pl.pwd || '') && !JSON.stringify(pl).includes(PASSWORD),
        String(pl.pwd));
      check('remember', '响应体不回传 token/dfp/pwd',
        !('token' in loginBody) && !('dfp' in loginBody) && !('pwd' in loginBody), r.body.slice(0, 120));
      check('remember', 'Cookie 仍为 HttpOnly + SameSite=Lax',
        /;\s*HttpOnly/i.test(r.setCookie) && /;\s*SameSite=Lax/i.test(r.setCookie), r.setCookie.slice(0, 120));

      const rememberCookie = `sp_token=${rememberToken}`;
      r = await req('/api/metrics', {}, `${rememberCookie}; sp_did=${DEVICE_ID}`);
      check('remember', '记住会话 + 匹配设备 → metrics 200', r.status === 200, `status=${r.status}`);
      r = await req('/api/metrics', {}, `${rememberCookie}; sp_did=${OTHER_DEVICE_ID}`);
      check('remember', '记住会话 + 不匹配设备 → 401', r.status === 401, `status=${r.status}`);
      r = await req('/api/metrics', {}, rememberCookie);
      check('remember', '记住会话 + 缺设备 Cookie → 401', r.status === 401, `status=${r.status}`);
      r = await req('/api/auth/check', {}, `${rememberCookie}; sp_did=${OTHER_DEVICE_ID}`);
      check('remember', '记住会话设备不匹配 → auth/check 200 + false',
        r.status === 200 && JSON.parse(r.body || '{}').authenticated === false,
        `status=${r.status} body=${r.body.slice(0, 80)}`);
    }
  }

  console.log('\n=== 终端 WS 鉴权 ===');
  // 无 Cookie → 401：鉴权在 handleUpgrade 最前，不依赖终端是否启用
  let w = await wsProbe('/api/terminal/ws');
  check('ws', 'WS 升级无 Cookie → 401', w.status === 401, `status=${w.status} ${w.error || ''}`);
  // 伪造 Bearer 头同样不通鉴权
  w = await wsProbe('/api/terminal/ws', { Authorization: 'Bearer forged-token-should-be-rejected' });
  check('ws', 'WS 升级伪造 Bearer 头 → 401', w.status === 401, `status=${w.status} ${w.error || ''}`);

  if (!normalCookie) {
    skip('ws', '带有效会话的 WS 用例', '普通登录失败');
  } else {
    // 跨站 Origin：终端启用且就绪时应 403；503 表示终端未启用/未就绪，跳过
    w = await wsProbe('/api/terminal/ws', { Cookie: normalCookie, Origin: 'https://evil.example' });
    if (w.status === 503) skip('ws', 'WS 跨站 Origin → 403', '终端未启用或 ttyd 未就绪（503）');
    else check('ws', 'WS 跨站 Origin → 403', w.status === 403, `status=${w.status}`);

    // 缺失 Origin 放行（AGENTS.md 约定）：不得因缺 Origin 被拒
    w = await wsProbe('/api/terminal/ws', { Cookie: normalCookie });
    if (w.status === 503) skip('ws', 'WS 缺 Origin 不被拒', '终端未启用或 ttyd 未就绪（503）');
    else check('ws', 'WS 有效 Cookie + 缺 Origin 不被拒',
      w.status !== 401 && w.status !== 403, `status=${w.status}`);
  }

  console.log('\n=== 审计结果 ===');
  let fail = 0;
  for (const k of Object.keys(stats)) {
    const s = stats[k];
    fail += s.fail;
    console.log(`${GROUP_LABEL[k]}: ${s.pass} 通过 / ${s.fail} 失败 / ${s.skip} 跳过`);
    s.failures.forEach((f) => console.log('  FAIL ' + f));
  }
  console.log(fail ? `\n发现 ${fail} 项鉴权问题，审计未通过` : '\n全部通过：所有受保护接口均要求用户身份验证，未发现鉴权漏洞');
  process.exit(fail ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
