// 앱 쪽 드라이브 올리기 흐름 시험(가짜 서버·가짜 XHR): node test/o1276/drive_upload.test.mjs  — 구글에 연결하지 않음
import fs from 'node:fs'; import vm from 'node:vm'; import assert from 'node:assert/strict';
const src = fs.readFileSync(new URL('../../www/js/office-bridge.js', import.meta.url), 'utf-8');
const CH = 16 * 1024 * 1024, GRAN = 262144;
let ok = 0;
async function scenario(name, opt, fn) {
  const store = {}; const calls = []; const sess = { data: 0, done: null, drops: opt.drops || 0, id: 'DRIVEFILEID123456' };
  const win = { addEventListener() {}, crypto: globalThis.crypto, console };
  win.window = win; win.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  win.localStorage.setItem('smart_sync_pass', 'PASS');
  const rows = [];
  win.fetch = async (url, init = {}) => {
    const u = String(url); const body = init.body ? JSON.parse(init.body) : null; calls.push([u, body && body.a]);
    const R = (c, o) => new Response(JSON.stringify(o), { status: c });
    if (u.includes('/functions/v1/drive-gateway')) {
      if (opt.notDeployed) return R(404, {});
      if (body.a === 'status') return R(200, { ok: true, ready: opt.ready !== false });
      if (body.a === 'start_upload') { sess.size = body.size; return R(200, { ok: true, session_url: 'https://up.example/s1', chunk: CH }); }
      if (body.a === 'finish_upload') { if (opt.mismatch) return R(200, { ok: false, error: 'mismatch' }); return R(200, { ok: true, md5: 'MD5', size: body.size }); }
    }
    if (u.includes('/kchar/_state/storage_signal.json')) { calls.push(['SIGNAL']); if (opt.signalThrow) throw new Error('net'); if (opt.signalHang) return new Promise(() => {}); return opt.signal ? R(200, opt.signal) : R(404, {}); }
    if (u.includes('/rest/v1/voice_memos')) { rows.push(body); return new Response('', { status: 201 }); }
    if (u.includes('/storage/v1/object/locker')) { calls.push(['SERVER_UPLOAD']); }
    return R(500, {});
  };
  class XHR {
    constructor() { this.upload = {}; this.h = {}; }
    open(m, u) { this.m = m; this.u = u; } setRequestHeader(k, v) { this.h[k] = v; }
    getResponseHeader(k) { return this.rng && k === 'Range' ? this.rng : null; }
    send(blob) {
      setTimeout(() => {
        if (this.u.includes('/storage/v1/object/locker')) { calls.push(['SERVER_UPLOAD']); this.status = 200; return this.onload(); }
        const cr = this.h['Content-Range'];
        if (cr.startsWith('bytes */')) {      // 진행 조회
          if (sess.done) { this.status = 200; this.responseText = JSON.stringify(sess.done); } else { this.status = 308; this.rng = sess.data ? 'bytes=0-' + (sess.data - 1) : null; }
          return this.onload();
        }
        if (sess.drops > 0 && sess.data >= CH) { sess.drops--; return this.onerror(); }   // 두 번째 조각에서 끊김
        const m = /bytes (\d+)-(\d+)\/(\d+)/.exec(cr); const st = +m[1], en = +m[2], tot = +m[3];
        assert.equal(st, sess.data, '순서'); assert.equal(blob.size, en - st + 1);
        if (en + 1 !== tot) assert.equal(blob.size % GRAN, 0, '조각은 256KiB 배수');
        sess.data = en + 1; if (this.upload.onprogress) this.upload.onprogress({ loaded: blob.size });
        if (sess.data >= tot) { sess.done = { id: sess.id }; this.status = 200; this.responseText = JSON.stringify(sess.done); } else { this.status = 308; this.rng = 'bytes=0-' + (sess.data - 1); }
        this.onload();
      }, 0);
    }
  }
  win.XMLHttpRequest = XHR; win.FileReader = class { readAsArrayBuffer() { setTimeout(() => this.onload(), 0); } };
  win.AbortController = AbortController; win.setTimeout = setTimeout; win.clearTimeout = clearTimeout; win.setInterval = setInterval; win.clearInterval = clearInterval; win.Date = Date; win.JSON = JSON;
  win.indexedDB = {}; win.navigator = {}; win.document = { addEventListener() {} };
  vm.createContext(win); vm.runInContext(src, win, { filename: 'office-bridge.js' });
  await fn(win.OfficeBridge, { calls, sess, rows, store });
  ok++; console.log('통과', name);
}
const bigFile = (n, name = 'movie.mp4') => { const b = new Blob([new Uint8Array(1)]); const f = { name, size: n, type: 'video/mp4', lastModified: 1, slice(a, b2) { return { size: Math.min(n, b2) - a }; } }; return f; };
const MB = 1048576;

await scenario('큰 파일은 드라이브: 조각·진행률·완료 기록', {}, async (OB, E) => {
  const seen = [];
  const files = await OB.sendLocker({ id: 'u-1', token: 't', text: '' }, [bigFile(100 * MB + 12345)], (s, t) => seen.push(s));
  assert.equal(files[0].store, 'drive'); assert.ok(files[0].url.includes('DRIVEFILEID123456')); assert.equal(files[0].md5, 'MD5');
  assert.equal(E.sess.data, 100 * MB + 12345); assert.equal(seen[seen.length - 1], 100 * MB + 12345);
  assert.deepEqual(seen, [...seen].sort((a, b) => a - b), '진행률 단조');
  assert.ok(!E.calls.some((c) => c[0] === 'SERVER_UPLOAD'), '서버 올리기 없음');
  assert.equal(E.rows.length, 1); assert.equal(E.rows[0].meta.files[0].store, 'drive');
  assert.equal(Object.keys(E.store).filter((k) => k.startsWith('drive_up_')).length, 0, '이어올리기 기록 정리');
});
await scenario('중간에 끊겨도 받은 곳부터 이어서', { drops: 2 }, async (OB, E) => {
  const files = await OB.sendLocker({ id: 'u-2', token: 't', text: '' }, [bigFile(50 * MB)], () => {});
  assert.equal(E.sess.data, 50 * MB); assert.equal(files[0].store, 'drive'); assert.equal(E.sess.drops, 0);
});
await scenario('작은 파일은 예전처럼 서버로(드라이브 호출 없음)', {}, async (OB, E) => {
  await OB.sendLocker({ id: 'u-3', token: 't', text: '' }, [bigFile(5 * MB, 'a.pdf')], () => {});
  assert.ok(E.calls.some((c) => c[0] === 'SERVER_UPLOAD')); assert.ok(!E.calls.some((c) => c[1] === 'status'));
});
await scenario('함수가 아직 없으면(404) 예전 길로', { notDeployed: true }, async (OB, E) => {
  await OB.sendLocker({ id: 'u-4', token: 't', text: '' }, [bigFile(60 * MB)], () => {});
  assert.ok(E.calls.some((c) => c[0] === 'SERVER_UPLOAD'));
});
await scenario('구글 열쇠가 준비되지 않았으면 예전 길로', { ready: false }, async (OB, E) => {
  await OB.sendLocker({ id: 'u-5', token: 't', text: '' }, [bigFile(60 * MB)], () => {});
  assert.ok(E.calls.some((c) => c[0] === 'SERVER_UPLOAD'));
});
await scenario('드라이브가 크기 불일치라고 하면 완료로 표시하지 않고 예전 길(서버)로', { mismatch: true }, async (OB, E) => {
  const files = await OB.sendLocker({ id: 'u-6', token: 't', text: '' }, [bigFile(60 * MB)], () => {});
  assert.ok(E.calls.some((c) => c[0] === 'SERVER_UPLOAD')); assert.equal(files[0].store, undefined); assert.equal(E.rows.length, 1); assert.equal(E.rows[0].meta.files[0].store, undefined);
});
// ---- 4단계: 돌리기 신호
const nowIso = () => new Date().toISOString();
await scenario('신호 켜짐: 작은 파일도 드라이브로', { signal: { divert: true, used_mb: 980, at: nowIso() } }, async (OB, E) => {
  const files = await OB.sendLocker({ id: 'u-7', token: 't', text: '' }, [bigFile(5 * MB, 'a.pdf')], () => {});
  assert.equal(files[0].store, 'drive'); assert.ok(!E.calls.some((c) => c[0] === 'SERVER_UPLOAD'));
});
await scenario('신호 꺼짐(false): 작은 파일은 서버로, 드라이브 호출 없음', { signal: { divert: false, used_mb: 500, at: nowIso() } }, async (OB, E) => {
  await OB.sendLocker({ id: 'u-8', token: 't', text: '' }, [bigFile(5 * MB, 'a.pdf')], () => {});
  assert.ok(E.calls.some((c) => c[0] === 'SERVER_UPLOAD')); assert.ok(!E.calls.some((c) => c[1] === 'status'));
});
await scenario('신호 파일 없음(404)·읽기 실패·무응답: 예전과 같음(작은 파일은 서버, 늦지 않음)', {}, async (OB, E) => {
  await OB.sendLocker({ id: 'u-9', token: 't', text: '' }, [bigFile(5 * MB, 'a.pdf')], () => {});
  assert.ok(E.calls.some((c) => c[0] === 'SERVER_UPLOAD'));
});
await scenario('신호 읽기 예외도 예전 길', { signalThrow: true }, async (OB, E) => {
  await OB.sendLocker({ id: 'u-10', token: 't', text: '' }, [bigFile(5 * MB, 'a.pdf')], () => {});
  assert.ok(E.calls.some((c) => c[0] === 'SERVER_UPLOAD'));
});
await scenario('신호 읽기가 4초 넘게 안 오면 기다리지 않고 예전 길', { signalHang: true }, async (OB, E) => {
  const t0 = Date.now(); await OB.sendLocker({ id: 'u-11', token: 't', text: '' }, [bigFile(5 * MB, 'a.pdf')], () => {});
  assert.ok(Date.now() - t0 < 6000); assert.ok(E.calls.some((c) => c[0] === 'SERVER_UPLOAD'));
});
await scenario('신호가 켜져도 드라이브 열쇠 미준비면 예전 길', { signal: { divert: true, at: nowIso() }, ready: false }, async (OB, E) => {
  await OB.sendLocker({ id: 'u-12', token: 't', text: '' }, [bigFile(5 * MB, 'a.pdf')], () => {});
  assert.ok(E.calls.some((c) => c[0] === 'SERVER_UPLOAD'));
});
await scenario('신호 판정: 이틀 넘은 켜짐은 무시, 5분 기억', {}, async (OB) => {
  const now = Date.now();
  assert.equal(OB.driveDivertParse({ divert: true, at: new Date(now - 3 * 86400000).toISOString() }, now), false);
  assert.equal(OB.driveDivertParse({ divert: true, at: new Date(now - 3600000).toISOString() }, now), true);
  assert.equal(OB.driveDivertParse({ divert: 'true' }, now), false); assert.equal(OB.driveDivertParse(null, now), false);
});
await scenario('신호 켜짐 + 드라이브 이상(서버 오류)이면 서버로 돌아감, 끊김은 그대로 오류', { signal: { divert: true, at: nowIso() }, mismatch: true }, async (OB, E) => {
  const files = await OB.sendLocker({ id: 'u-13', token: 't', text: '' }, [bigFile(5 * MB, 'a.pdf')], () => {});
  assert.ok(E.calls.some((c) => c[0] === 'SERVER_UPLOAD')); assert.equal(files[0].store, undefined);
});
console.log('통과', ok);
process.exit(0);
