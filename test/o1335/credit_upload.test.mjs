// 리저브 첨부(O-1335) 드라이브 올리기 시험(가짜 서버·가짜 XHR): node test/o1335/credit_upload.test.mjs  — 구글에 연결하지 않음
import fs from 'node:fs'; import vm from 'node:vm'; import assert from 'node:assert/strict';
const src = fs.readFileSync(new URL('../../www/js/office-bridge.js', import.meta.url), 'utf-8');
const CH = 16 * 1024 * 1024, GRAN = 262144;
let ok = 0;
async function scenario(name, opt, fn) {
  const store = {}; const calls = []; const sess = { data: 0, done: null, drops: opt.drops || 0, id: 'DRIVEFILEID123456' };
  const win = { addEventListener() {}, crypto: globalThis.crypto, console };
  win.window = win; win.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  win.localStorage.setItem('smart_sync_pass', 'PASS');
  const rows = []; const E_finish = [];
  win.fetch = async (url, init = {}) => {
    const u = String(url); const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;   // 서버 저장소 올리기는 본문이 Blob calls.push([u, body && body.a]);
    const R = (c, o) => new Response(JSON.stringify(o), { status: c });
    if (u.includes('/functions/v1/drive-gateway')) {
      if (opt.notDeployed) return R(404, {});
      if (body.a === 'status') return R(200, { ok: true, ready: opt.ready !== false });
      if (body.a === 'start_upload') { sess.size = body.size; return R(200, { ok: true, session_url: 'https://up.example/s1', chunk: CH }); }
      if (body.a === 'finish_upload') { E_finish.push(body); if (opt.mismatch) return R(200, { ok: false, error: 'mismatch' }); return R(200, { ok: true, md5: 'MD5', size: body.size }); }
    }
    if (u.includes('/kchar/_state/storage_signal.json')) { calls.push(['SIGNAL']); if (opt.signalThrow) throw new Error('net'); if (opt.signalHang) return new Promise(() => {}); return opt.signal ? R(200, opt.signal) : R(404, {}); }
    if (u.includes('/rest/v1/voice_memos')) { rows.push(body); return new Response('', { status: 201 }); }
    if (u.includes('/storage/v1/object/')) { calls.push(['SERVER_UPLOAD', u]); return R(200, {}); }
    return R(500, {});
  };
  class XHR {
    constructor() { this.upload = {}; this.h = {}; }
    open(m, u) { this.m = m; this.u = u; } setRequestHeader(k, v) { this.h[k] = v; }
    getResponseHeader(k) { return this.rng && k === 'Range' ? this.rng : null; }
    send(blob) {
      setTimeout(() => {
        if (this.u.includes('/storage/v1/object/')) { calls.push(['SERVER_UPLOAD', this.u]); this.status = 200; return this.onload(); }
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
  win.File = File; win.Blob = Blob;
  await fn(win.OfficeBridge, { calls, sess, rows, store, finish: E_finish });
  ok++; console.log('통과', name);
}
const bigFile = (n, name = 'movie.mp4') => { const b = new Blob([new Uint8Array(1)]); const f = { name, size: n, type: 'video/mp4', lastModified: 1, slice(a, b2) { return { size: Math.min(n, b2) - a }; } }; return f; };
const MB = 1048576;

const RID = '11111111-2222-3333-4444-555555555555';
const srv = (E) => E.calls.filter((c) => c[0] === 'SERVER_UPLOAD');
await scenario('드라이브: 비공개(share:false)·chat·credit/ 경로, 서버 저장소 안 씀', {}, async (OB, E) => {
  const k = await OB.uploadCredit(RID, 0, bigFile(120 * MB, 'a.PDF'), 'a.PDF');
  assert.equal(k, 'credit/' + RID + '/up_0.pdf');
  assert.equal(E.finish.length, 1); assert.equal(E.finish[0].share, false); assert.equal(E.finish[0].bucket, 'chat'); assert.equal(E.finish[0].path, k);
  assert.equal(srv(E).length, 0); assert.equal(E.sess.data, 120 * MB);
});
await scenario('드라이브 미준비면 예전 길(키에 credit/ 없음)', { ready: false }, async (OB, E) => {
  const k = await OB.uploadCredit(RID, 1, new Blob(['abc']), 'b.txt');
  assert.equal(k, RID + '/up_1.txt'); assert.equal(srv(E).length, 1);
});
await scenario('드라이브 기록 실패 + 작은 파일이면 서버로', { mismatch: true }, async (OB, E) => {
  const k = await OB.uploadCredit(RID, 0, new File(['abc'], 'c.txt'), 'c.txt');
  assert.equal(k, RID + '/up_0.txt'); assert.equal(srv(E).length, 1);
});
await scenario('드라이브 기록 실패 + 50MB 초과면 오류(성공으로 표시하지 않음)', { mismatch: true }, async (OB, E) => {
  await assert.rejects(() => OB.uploadCredit(RID, 0, bigFile(60 * MB, 'd.pdf'), 'd.pdf'));
  assert.equal(srv(E).length, 0);
});
console.log('통과', ok);
process.exit(0);
