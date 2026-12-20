#!/usr/bin/env node
/* Editor 导出 API 冒烟测试（/api/editor/export*）：零依赖。
   覆盖：鉴权 / pandoc 不可用时的状态与 503 / 参数校验 / 配置 API 的 apps.editor.export 热更新。
   POSIX 平台额外用假的 pandoc + weasyprint 脚本验证 docx / html / pdf 的参数拼装、
   输出落盘、同名覆盖（409）、越界路径（403）与失败清理；Windows 无法直接执行脚本，
   该部分打印 SKIP，仍可覆盖不可用与校验路径。 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createTestConfig, serverEnv, DEFAULT_PASSWORD } = require('./helpers/test-config');

const PORT = 3219;
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = DEFAULT_PASSWORD;
const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-editor-export-test-'));
const WORK = path.join(TMP, 'work');
const FAKE_DIR = path.join(TMP, 'bin');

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

async function waitHealth() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return true;
    } catch { /* 未就绪 */ }
    await sleep(200);
  }
  return false;
}

function makeFakeScripts() {
  fs.mkdirSync(FAKE_DIR, { recursive: true });
  const pandoc = path.join(FAKE_DIR, 'pandoc');
  fs.writeFileSync(
    pandoc,
    [
      '#!/bin/sh',
      'if [ "$1" = "--version" ]; then echo "pandoc 3.1.11"; exit 0; fi',
      'out=""; prev=""',
      'for a in "$@"; do if [ "$prev" = "-o" ]; then out="$a"; fi; prev="$a"; done',
      'input="$1"',
      'if grep -q FAILME "$input"; then echo "pandoc: simulated failure" >&2; exit 3; fi',
      '{ echo FAKE; echo "ARGS:$*"; cat "$input"; } > "$out"',
      '',
    ].join('\n'),
    { mode: 0o755 }
  );
  const weasy = path.join(FAKE_DIR, 'weasyprint');
  fs.writeFileSync(weasy, '#!/bin/sh\necho "WeasyPrint 60.0"\n', { mode: 0o755 });
  return pandoc;
}

(async () => {
  fs.mkdirSync(WORK, { recursive: true });
  const canFake = process.platform !== 'win32';
  const fakePandoc = canFake ? makeFakeScripts() : path.join(TMP, 'missing-pandoc');
  const tc = createTestConfig({
    system: {
      server: { port: PORT, host: '127.0.0.1', basePath: '/' },
      auth: { password: PASSWORD, username: '', jwtSecret: 'test-only-jwt-secret-0123456789abcdef0123456789' },
    },
    apps: {
      files: { fsRoots: [TMP] },
      editor: { export: { pandocPath: fakePandoc, timeoutMs: 30000 } },
    },
  });
  const child = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server', 'index.ts')], {
    cwd: ROOT,
    env: serverEnv(tc, {
      PATH: (canFake ? FAKE_DIR + path.delimiter : '') + (process.env.PATH || ''),
    }),
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  try {
    ok('server ready', await waitHealth());

    const lr = await fetch(`${BASE}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: PASSWORD, remember: false }),
    });
    ok('login', lr.ok);
    const cookie = (lr.headers.get('set-cookie') || '').split(';')[0];
    const H = { cookie, 'content-type': 'application/json' };
    const get = (url, headers = H) => fetch(BASE + url, { headers });
    const post = (url, body, headers = H) =>
      fetch(BASE + url, { method: 'POST', headers, body: JSON.stringify(body) });

    ok('status requires auth', (await get('/api/editor/export/status', {})).status === 401);
    ok(
      'export requires auth',
      (await fetch(`${BASE}/api/editor/export`, { method: 'POST', body: '{}' })).status === 401
    );

    if (canFake) {
      const st = await (await get('/api/editor/export/status?refresh=1')).json();
      ok('pandoc detected', st.available === true && /pandoc/.test(st.version), st.version || st.error);
      ok('pdf engine detected', st.pdfEngine === 'weasyprint', st.pdfEngine);
      ok(
        'all formats available',
        ['pdf', 'docx', 'html', 'epub', 'odt', 'rtf'].every((id) =>
          st.formats.some((f) => f.id === id && f.available)
        )
      );
      ok('themes listed', st.themes.length >= 4);

      const src = path.join(WORK, 'note.md');
      fs.writeFileSync(src, '# Source', 'utf8');
      const outDocx = path.join(WORK, 'note.docx');
      let r = await post('/api/editor/export', {
        content: '# Hello', sourcePath: src, format: 'docx', theme: 'github', outputPath: outDocx,
        overwrite: false,
      });
      let j = await r.json();
      ok('docx export', r.status === 200 && j.ok === true, JSON.stringify(j));
      const docxText = fs.readFileSync(outDocx, 'utf8');
      ok(
        'docx args',
        docxText.includes('# Hello') &&
          docxText.includes('--highlight-style pygments') &&
          docxText.includes(`--resource-path ${path.dirname(src)}`)
      );

      const outHtml = path.join(WORK, 'note.html');
      r = await post('/api/editor/export', {
        content: '# Hi', format: 'html', theme: 'dark', outputPath: outHtml,
      });
      j = await r.json();
      ok('html export', r.status === 200 && j.theme === 'dark', JSON.stringify(j));
      ok(
        'html args',
        fs.readFileSync(outHtml, 'utf8').includes('--embed-resources') &&
          fs.readFileSync(outHtml, 'utf8').includes('--highlight-style breezedark')
      );

      const outPdf = path.join(WORK, 'note.pdf');
      r = await post('/api/editor/export', {
        content: '# PDF', format: 'pdf', theme: 'academic', outputPath: outPdf,
      });
      j = await r.json();
      ok('pdf export', r.status === 200 && j.format === 'pdf', JSON.stringify(j));
      ok(
        'pdf args',
        fs.readFileSync(outPdf, 'utf8').includes('--pdf-engine weasyprint') &&
          fs.readFileSync(outPdf, 'utf8').includes('--highlight-style tango')
      );

      r = await post('/api/editor/export', {
        content: '# Again', format: 'docx', theme: 'default', outputPath: outDocx, overwrite: false,
      });
      ok('existing file 409', r.status === 409);
      r = await post('/api/editor/export', {
        content: '# Again', format: 'docx', theme: 'default', outputPath: outDocx, overwrite: true,
      });
      ok('overwrite 200', r.status === 200 && fs.readFileSync(outDocx, 'utf8').includes('# Again'));

      r = await post('/api/editor/export', {
        content: 'FAILME', format: 'docx', theme: 'default',
        outputPath: path.join(WORK, 'fail.docx'), overwrite: true,
      });
      j = await r.json();
      ok('pandoc failure 500', r.status === 500 && /simulated failure/.test(j.error || ''), j.error);
      ok(
        'temp output cleaned',
        fs.readdirSync(WORK).every((n) => !n.startsWith('.watchdog-export-'))
      );
    } else {
      console.log('SKIP pandoc export flow (POSIX-only fake scripts)');
    }

    // 参数校验（不依赖 pandoc）
    let r = await post('/api/editor/export', {
      content: '', format: 'docx', theme: 'default', outputPath: path.join(WORK, 'a.docx'),
    });
    ok('empty content 400', r.status === 400);
    r = await post('/api/editor/export', {
      content: 'x', format: 'exe', theme: 'default', outputPath: path.join(WORK, 'a.docx'),
    });
    ok('unknown format 400', r.status === 400);
    r = await post('/api/editor/export', {
      content: 'x', format: 'docx', theme: 'nope', outputPath: path.join(WORK, 'a.docx'),
    });
    ok('unknown theme 400', r.status === 400);
    r = await post('/api/editor/export', {
      content: 'x', format: 'docx', theme: 'default', outputPath: path.join(WORK, 'a.pdf'),
    });
    ok('extension mismatch 400', r.status === 400);
    r = await post('/api/editor/export', {
      content: 'x', format: 'docx', theme: 'default', outputPath: '/outside-wd-export/x.docx',
    });
    ok('outside roots 403', r.status === 403);

    // 配置 API：apps.editor.export 可读写且热更新探测结果
    r = await get('/api/config/apps/editor');
    let j = await r.json();
    ok('config GET export', j.config.export && j.config.export.pandocPath === fakePandoc);
    const missing = path.join(TMP, 'missing-pandoc');
    r = await fetch(BASE + '/api/config/apps/editor', {
      method: 'PUT',
      headers: H,
      body: JSON.stringify({ export: { pandocPath: missing } }),
    });
    j = await r.json();
    ok(
      'config PUT export live',
      r.status === 200 && j.restartRequired === false && j.config.export.pandocPath === missing
    );
    const st2 = await (await get('/api/editor/export/status?refresh=1')).json();
    ok('status unavailable after bad path', st2.available === false && !!st2.error, st2.error);
    r = await post('/api/editor/export', {
      content: 'x', format: 'docx', theme: 'default', outputPath: path.join(WORK, 'b.docx'),
    });
    ok('export 503 when pandoc unavailable', r.status === 503);
  } finally {
    child.kill('SIGTERM');
    await sleep(400);
    tc.cleanup();
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
