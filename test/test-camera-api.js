#!/usr/bin/env node
/* Camera API 冒烟测试（/api/camera/* 与 /api/config/apps/camera）：零依赖。
   通用部分（Windows 也执行）：鉴权 401 / status 形态 / 非 Linux 503 UNSUPPORTED / 禁用 503 /
   配置校验 / 相册列表 / 文件读取与 Range / 路径穿越/非法名 / 删除。
   POSIX 平台额外用假的 ffmpeg 脚本验证：预览 MJPEG 流、即时拍照、录像开始/停止落盘、
   录像中拍照 409、设备忙 409 BUSY、高清拍照、空闲自动释放；Windows 该部分打印 SKIP。 */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createTestConfig, serverEnv, DEFAULT_PASSWORD } = require('./helpers/test-config');

const PORT = 3221;
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = DEFAULT_PASSWORD;
const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-camera-test-'));
const PHOTOS = path.join(TMP, 'photos');
const VIDEOS = path.join(TMP, 'videos');
const ALT_PHOTOS = path.join(TMP, 'photos-alt');
const FAKE_DIR = path.join(TMP, 'bin');
const BUSY_FLAG = path.join(TMP, 'busy.flag');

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
    } catch {
      /* 未就绪 */
    }
    await sleep(200);
  }
  return false;
}

function makeFakeFfmpeg() {
  fs.mkdirSync(FAKE_DIR, { recursive: true });
  const script = path.join(FAKE_DIR, 'ffmpeg');
  const lines = [
    '#!/bin/sh',
    'if [ "$1" = "-version" ]; then echo "ffmpeg version fake-1.0"; exit 0; fi',
    'if [ -n "$BUSY_FLAG" ] && [ -f "$BUSY_FLAG" ]; then echo "Device or resource busy" >&2; exit 1; fi',
    'out=""',
    'mpjpeg=0',
    'snap=0',
    'for a in "$@"; do',
    '  case "$a" in',
    '    *.mp4) out="$a" ;;',
    '    mpjpeg) mpjpeg=1 ;;',
    '    image2pipe) snap=1 ;;',
    '  esac',
    'done',
    'if [ "$snap" = "1" ]; then',
    "  printf '\\377\\330\\377\\331'",
    '  exit 0',
    'fi',
    'if [ -n "$out" ]; then',
    "  printf 'FAKEMP4DATA' > \"$out\"",
    '  exec 3<&0',
    '  (',
    '    IFS= read -r line <&3 || true',
    '    if [ "$line" = "q" ]; then kill -TERM $$ 2>/dev/null; fi',
    '  ) &',
    'fi',
    'if [ "$mpjpeg" = "1" ]; then',
    '  while true; do',
    "    printf '%s\\r\\n' '--ffmpeg'",
    "    printf '%s\\r\\n' 'Content-Type: image/jpeg'",
    "    printf 'Content-Length: 4\\r\\n\\r\\n'",
    "    printf '\\377\\330\\377\\331\\r\\n'",
    '    sleep 0.1',
    '  done',
    'fi',
    'exit 0',
    '',
  ];
  fs.writeFileSync(script, lines.join('\n'), { mode: 0o755 });
  return script;
}

(async () => {
  fs.mkdirSync(PHOTOS, { recursive: true });
  fs.mkdirSync(VIDEOS, { recursive: true });
  fs.mkdirSync(ALT_PHOTOS, { recursive: true });

  const canFake = process.platform !== 'win32';
  const fakeFfmpeg = canFake ? makeFakeFfmpeg() : path.join(TMP, 'missing-ffmpeg');
  const tc = createTestConfig({
    system: {
      server: { port: PORT, host: '127.0.0.1', basePath: '/' },
      auth: { password: PASSWORD, username: '', jwtSecret: 'test-only-jwt-secret-0123456789abcdef0123456789' },
    },
    apps: {
      camera: {
        photoDir: PHOTOS,
        videoDir: VIDEOS,
        ffmpegPath: fakeFfmpeg,
        streamIdleMs: 1000,
        recordMaxSeconds: 30,
      },
    },
  });

  const child = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server', 'index.ts')], {
    cwd: ROOT,
    env: serverEnv(tc, { BUSY_FLAG }),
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
      fetch(BASE + url, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const putJson = (url, body, headers = H) =>
      fetch(BASE + url, { method: 'PUT', headers, body: JSON.stringify(body) });

    /* ---------- 鉴权 ---------- */
    ok('status requires auth', (await get('/api/camera/status', {})).status === 401);
    ok('stream requires auth', (await get('/api/camera/stream', {})).status === 401);
    ok('photo requires auth', (await fetch(`${BASE}/api/camera/photo`, { method: 'POST' })).status === 401);
    ok('record start requires auth', (await fetch(`${BASE}/api/camera/record/start`, { method: 'POST' })).status === 401);
    ok('album requires auth', (await get('/api/camera/album', {})).status === 401);
    ok('file requires auth', (await get('/api/camera/files/photo/IMG_20260101_120000.jpg', {})).status === 401);

    /* ---------- status 形态 ---------- */
    let r = await get('/api/camera/status?refresh=1');
    let st = await r.json();
    ok('status 200', r.status === 200);
    ok(
      'status shape',
      typeof st.enabled === 'boolean' &&
        typeof st.supported === 'boolean' &&
        typeof st.ffmpeg === 'object' &&
        Array.isArray(st.devices) &&
        typeof st.device === 'string' &&
        ['idle', 'streaming', 'recording'].includes(st.state) &&
        st.dirs.photos === PHOTOS &&
        st.dirs.videos === VIDEOS,
      JSON.stringify({ state: st.state, dirs: st.dirs })
    );
    if (process.platform === 'win32') {
      ok('windows unsupported', st.supported === false && st.devices.length === 0);
      r = await get('/api/camera/stream');
      let j = await r.json();
      ok('windows stream 503 UNSUPPORTED', r.status === 503 && j.code === 'UNSUPPORTED', JSON.stringify(j));
      r = await post('/api/camera/photo');
      j = await r.json();
      ok('windows photo 503 UNSUPPORTED', r.status === 503 && j.code === 'UNSUPPORTED');
      r = await post('/api/camera/record/start');
      j = await r.json();
      ok('windows record 503 UNSUPPORTED', r.status === 503 && j.code === 'UNSUPPORTED');
    } else {
      ok('linux supported', st.supported === true);
      ok('posix fake ffmpeg detected', st.ffmpeg.available === true && /fake/.test(st.ffmpeg.version), st.ffmpeg.version);
    }

    /* ---------- 配置 API ---------- */
    r = await get('/api/config/apps/camera');
    let cfgRes = await r.json();
    ok('camera config GET', r.status === 200 && cfgRes.config.photoDir === PHOTOS && cfgRes.config.recordMaxSeconds === 30);

    r = await putJson('/api/config/apps/camera', { quality: 1 });
    let j = await r.json();
    ok('camera config bad quality', r.status === 400 && j.field === 'quality', JSON.stringify(j));

    r = await putJson('/api/config/apps/camera', { nope: true });
    j = await r.json();
    ok('camera config unknown field', r.status === 400 && /Unknown field/.test(j.error || ''));

    r = await putJson('/api/config/apps/camera', { photoDir: ALT_PHOTOS });
    j = await r.json();
    ok('camera config update photoDir', r.status === 200 && j.config.photoDir === ALT_PHOTOS);
    st = await (await get('/api/camera/status')).json();
    ok('status reflects new photoDir', st.dirs.photos === ALT_PHOTOS, st.dirs.photos);
    r = await putJson('/api/config/apps/camera', { photoDir: PHOTOS });
    ok('camera config restore photoDir', r.status === 200);

    /* ---------- 禁用开关 ---------- */
    r = await putJson('/api/config/apps/camera', { enabled: false });
    ok('camera disable', r.status === 200);
    st = await (await get('/api/camera/status')).json();
    ok('status enabled=false still 200', st.enabled === false);
    r = await get('/api/camera/stream');
    j = await r.json();
    ok('disabled stream 503 DISABLED', r.status === 503 && j.code === 'DISABLED', JSON.stringify(j));
    r = await post('/api/camera/photo');
    j = await r.json();
    ok('disabled photo 503 DISABLED', r.status === 503 && j.code === 'DISABLED');
    r = await get('/api/camera/album');
    ok('disabled album 503', r.status === 503);
    r = await putJson('/api/config/apps/camera', { enabled: true });
    ok('camera re-enable', r.status === 200);

    /* ---------- 相册 / 文件 / Range / 删除 ---------- */
    const photoFixture = Buffer.from([0xff, 0xd8, 0xff, 0xd9, 1, 2, 3, 4, 5, 6]);
    const videoFixture = Buffer.from('0123456789abcdef');
    const photoName = 'IMG_20260101_120000.jpg';
    const videoName = 'VID_20260101_120000.mp4';
    const photoPath = path.join(PHOTOS, photoName);
    const videoPath = path.join(VIDEOS, videoName);
    fs.writeFileSync(photoPath, photoFixture);
    fs.writeFileSync(videoPath, videoFixture);
    fs.utimesSync(photoPath, new Date(1700000000000), new Date(1700000000000));
    fs.utimesSync(videoPath, new Date(1700000100000), new Date(1700000100000));
    // 非媒体文件与隐藏临时文件不应出现在相册
    fs.writeFileSync(path.join(PHOTOS, 'note.txt'), 'ignored');
    fs.writeFileSync(path.join(VIDEOS, `.${videoName}.tmp.mp4`), 'tmp');

    r = await get('/api/camera/album');
    let album = await r.json();
    ok(
      'album lists photo + video sorted desc',
      r.status === 200 &&
        album.items.length === 2 &&
        album.items[0].kind === 'video' &&
        album.items[0].name === videoName &&
        album.items[1].kind === 'photo' &&
        album.items[1].name === photoName,
      JSON.stringify(album.items.map((i) => `${i.kind}:${i.name}`))
    );
    r = await get('/api/camera/album?kind=photo');
    album = await r.json();
    ok('album kind filter', album.items.length === 1 && album.items[0].kind === 'photo');
    r = await get('/api/camera/album?kind=bogus');
    ok('album invalid kind 400', r.status === 400);

    r = await get(`/api/camera/files/photo/${photoName}`);
    const photoBody = Buffer.from(await r.arrayBuffer());
    ok(
      'photo file full GET',
      r.status === 200 && r.headers.get('content-type') === 'image/jpeg' && photoBody.equals(photoFixture),
      r.headers.get('content-type') || ''
    );

    r = await get(`/api/camera/files/video/${videoName}`, { ...H, range: 'bytes=0-1' });
    const rangeBody = Buffer.from(await r.arrayBuffer());
    ok(
      'video Range 0-1 -> 206',
      r.status === 206 &&
        r.headers.get('content-range') === `bytes 0-1/${videoFixture.length}` &&
        r.headers.get('accept-ranges') === 'bytes' &&
        rangeBody.toString() === '01',
      `${r.status} ${r.headers.get('content-range')} ${rangeBody.toString()}`
    );
    r = await get(`/api/camera/files/video/${videoName}`, { ...H, range: 'bytes=10-999' });
    ok('video open Range -> 206 to EOF', r.status === 206 && (await r.arrayBuffer()).byteLength === videoFixture.length - 10);
    r = await get(`/api/camera/files/video/${videoName}`, { ...H, range: 'bytes=bad' });
    ok('video bad Range -> 416', r.status === 416 && r.headers.get('content-range') === `bytes */${videoFixture.length}`);
    r = await get(`/api/camera/files/video/${videoName}`);
    const fullVideo = Buffer.from(await r.arrayBuffer());
    ok(
      'video full GET',
      r.status === 200 && r.headers.get('content-type') === 'video/mp4' && fullVideo.equals(videoFixture)
    );

    r = await get('/api/camera/files/photo/IMG_bad.jpg');
    ok('invalid media name 400', r.status === 400);
    r = await get('/api/camera/files/photo/..%2FIMG_20260101_120000.jpg');
    ok('path traversal rejected', r.status === 400 || r.status === 404, String(r.status));
    r = await get('/api/camera/files/other/IMG_20260101_120000.jpg');
    ok('unknown media kind 404', r.status === 404);
    r = await get('/api/camera/files/photo/IMG_20990101_000000.jpg');
    ok('missing media file 404', r.status === 404);

    r = await fetch(`${BASE}/api/camera/files/photo/${photoName}`, { method: 'DELETE', headers: H });
    ok('delete photo 200', r.status === 200);
    r = await get(`/api/camera/files/photo/${photoName}`);
    ok('deleted photo 404', r.status === 404);
    album = await (await get('/api/camera/album?kind=photo')).json();
    ok('deleted photo gone from album', album.items.length === 0);
    r = await fetch(`${BASE}/api/camera/files/photo/${photoName}`, { method: 'DELETE', headers: H });
    ok('delete missing 404', r.status === 404);

    /* ---------- POSIX：假 ffmpeg 驱动的采集管线 ---------- */
    if (canFake) {
      // 1) 预览流：收到 multipart 头与 --wdosframe 帧
      const ac = new AbortController();
      const streamRes = await fetch(`${BASE}/api/camera/stream`, { headers: H, signal: ac.signal });
      const ct = streamRes.headers.get('content-type') || '';
      const reader = streamRes.body.getReader();
      let firstChunk = Buffer.alloc(0);
      for (let i = 0; i < 5 && firstChunk.length < 32; i++) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) firstChunk = Buffer.concat([firstChunk, Buffer.from(value)]);
      }
      ok(
        'stream multipart headers',
        streamRes.status === 200 && /^multipart\/x-mixed-replace;\s*boundary=wdosframe/.test(ct),
        ct
      );
      ok(
        'stream receives MJPEG frame',
        firstChunk.includes(Buffer.from('--wdosframe', 'latin1')) &&
          firstChunk.includes(Buffer.from([0xff, 0xd8, 0xff, 0xd9])),
        `bytes=${firstChunk.length}`
      );
      st = await (await get('/api/camera/status')).json();
      ok('status streaming with viewer', st.state === 'streaming' && st.viewers >= 1, `${st.state}/${st.viewers}`);
      ac.abort();
      await sleep(100);

      // 2) 空闲自动释放：无观看者后约 1s 回到 idle
      let becameIdle = false;
      for (let i = 0; i < 24; i++) {
        await sleep(150);
        const s = await (await get('/api/camera/status')).json();
        if (s.state === 'idle') {
          becameIdle = true;
          break;
        }
      }
      ok('idle release after last viewer closed', becameIdle);

      // 3) 即时拍照：从预览帧落盘 IMG_*.jpg
      r = await post('/api/camera/photo');
      j = await r.json();
      ok(
        'instant photo saved',
        r.status === 200 && j.ok === true && /^IMG_\d{8}_\d{6}(_\d+)?\.jpg$/.test(j.item?.name || '') && j.item.size === 4,
        JSON.stringify(j)
      );
      const savedPhoto = path.join(PHOTOS, j.item.name);
      const savedBuf = fs.readFileSync(savedPhoto);
      ok('instant photo bytes are JPEG SOI', savedBuf[0] === 0xff && savedBuf[1] === 0xd8);

      // 4) 高清拍照：PUT highQualityPhoto=true 后短暂停预览抓单帧
      r = await putJson('/api/config/apps/camera', { highQualityPhoto: true });
      ok('enable highQualityPhoto', r.status === 200);
      r = await post('/api/camera/photo');
      const hq = await r.json();
      ok(
        'high quality photo saved',
        r.status === 200 && /^IMG_/.test(hq.item?.name || '') && fs.existsSync(path.join(PHOTOS, hq.item.name)),
        JSON.stringify(hq)
      );
      await putJson('/api/config/apps/camera', { highQualityPhoto: false });

      // 5) 录像开始/录像中拍照 409/停止落盘
      r = await post('/api/camera/record/start');
      const recStart = await r.json();
      ok(
        'record start',
        r.status === 200 && recStart.ok === true && /^VID_\d{8}_\d{6}(_\d+)?\.mp4$/.test(recStart.name || ''),
        JSON.stringify(recStart)
      );
      st = await (await get('/api/camera/status')).json();
      ok(
        'status recording',
        st.state === 'recording' && st.recording && st.recording.name === recStart.name && st.recording.maxSeconds === 30
      );
      r = await post('/api/camera/photo');
      j = await r.json();
      ok('photo while recording 409 RECORDING', r.status === 409 && j.code === 'RECORDING', JSON.stringify(j));
      r = await post('/api/camera/record/start');
      j = await r.json();
      ok('duplicate record start 409 RECORDING', r.status === 409 && j.code === 'RECORDING');

      r = await post('/api/camera/record/stop');
      const recStop = await r.json();
      ok(
        'record stop saved mp4',
        r.status === 200 &&
          recStop.ok === true &&
          recStop.item?.kind === 'video' &&
          recStop.item.name === recStart.name &&
          fs.existsSync(path.join(VIDEOS, recStart.name)) &&
          fs.readFileSync(path.join(VIDEOS, recStart.name)).toString() === 'FAKEMP4DATA',
        JSON.stringify(recStop)
      );
      ok('record durationMs >= 0', typeof recStop.durationMs === 'number' && recStop.durationMs >= 0);
      st = await (await get('/api/camera/status')).json();
      ok('status not recording after stop', st.recording === null && st.state !== 'recording', st.state);

      // 6) 录像文件出现在相册并可播放（Range）
      r = await get('/api/camera/album?kind=video');
      album = await r.json();
      ok('stopped recording listed in album', album.items.some((it) => it.name === recStart.name));
      r = await get(`/api/camera/files/video/${encodeURIComponent(recStart.name)}`, { ...H, range: 'bytes=0-3' });
      ok(
        'recorded video Range playback',
        r.status === 206 && Buffer.from(await r.arrayBuffer()).toString() === 'FAKE'
      );

      // 7) 设备忙：409 BUSY（stream / photo / record start）
      await putJson('/api/config/apps/camera', { streamIdleMs: 1000 });
      // 等预览管线空闲释放，确保下一次启动真正触发 busy
      for (let i = 0; i < 24; i++) {
        const s = await (await get('/api/camera/status')).json();
        if (s.state === 'idle') break;
        await sleep(150);
      }
      fs.writeFileSync(BUSY_FLAG, '1');
      r = await get('/api/camera/stream');
      j = await r.json();
      ok('busy stream 409 BUSY', r.status === 409 && j.code === 'BUSY', JSON.stringify(j));
      r = await post('/api/camera/photo');
      j = await r.json();
      ok('busy photo 409 BUSY', r.status === 409 && j.code === 'BUSY', JSON.stringify(j));
      r = await post('/api/camera/record/start');
      j = await r.json();
      ok('busy record start 409 BUSY', r.status === 409 && j.code === 'BUSY', JSON.stringify(j));
      fs.unlinkSync(BUSY_FLAG);
      st = await (await get('/api/camera/status')).json();
      ok('status carries busy error', /busy/i.test(st.error || ''), st.error || '');
      // 解除占用后恢复可用
      r = await post('/api/camera/photo');
      j = await r.json();
      ok('photo recovers after busy cleared', r.status === 200 && j.ok === true, JSON.stringify(j));
    } else {
      console.log('SKIP posix fake ffmpeg pipeline tests (not supported on Windows)');
    }
  } finally {
    try {
      child.kill('SIGTERM');
    } catch {
      /* ignore */
    }
    await sleep(300);
    try {
      fs.rmSync(TMP, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    tc.cleanup();
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
})();
