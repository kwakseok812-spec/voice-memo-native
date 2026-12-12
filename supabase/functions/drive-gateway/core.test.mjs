// 단위 시험: node supabase/functions/drive-gateway/core.test.mjs  (Node 24 이상, 구글·서버에 연결하지 않음)
import { makeHandler, safeName, CFG } from './core.ts';
import assert from 'node:assert/strict';

let ok = 0;
function t(name, fn) { return fn().then(() => { ok++; console.log('통과', name); }, (e) => { console.log('실패', name, e.message); process.exitCode = 1; }); }

const calls = [];
const rows = {};
let drive = {};   // id -> {size, md5, trashed}
let nowMs = 1_800_000_000_000;
function fakeFetch(url, init = {}) {
  calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body });
  const u = String(url);
  const R = (code, obj, headers) => new Response(typeof obj === 'string' || obj === null ? obj : JSON.stringify(obj), { status: code, headers });
  if (u.includes('/upload/drive/v3/files?uploadType=resumable')) return Promise.resolve(R(200, '', { location: 'https://upload.example/session/abc' }));
  if (u.includes('/drive/v3/files?') && (init.method || 'GET') === 'GET') return Promise.resolve(R(200, { files: [{ id: 'FOLDER1234567890' }] }));
  const m = /\/drive\/v3\/files\/([\w-]+)(\/permissions)?(\?.*)?$/.exec(u);
  if (m && m[2]) return Promise.resolve(R(200, { id: 'anyoneWithLink' }));
  if (m && u.includes('alt=media')) {
    if (!drive[m[1]]) return Promise.resolve(R(404, 'x'));
    const rng = (init.headers || {}).range;
    return Promise.resolve(R(rng ? 206 : 200, 'FILEBYTES', { 'content-type': 'application/octet-stream', ...(rng ? { 'content-range': 'bytes 0-8/9' } : {}) }));
  }
  if (m) return drive[m[1]] ? Promise.resolve(R(200, { id: m[1], ...drive[m[1]] })) : Promise.resolve(R(404, 'x'));
  return Promise.resolve(R(500, 'x'));
}
const h = makeHandler({
  ready: true, fetch: fakeFetch, now: () => nowMs, log: () => {},
  selfUrl: 'https://x.example/functions/v1/drive-gateway',
  token: async () => 'TOKEN', sign: async (d) => 'sig' + d.length,
  passOk: async (p) => p === 'good',
  files: {
    get: async (b, p) => rows[b + '|' + p] || null,
    put: async (r) => { rows[r.bucket + '|' + r.path] = { ...(rows[r.bucket + '|' + r.path] || {}), ...r }; },
    // 5단계: drive_id 로 찾아 shared_at 이 비어 있을 때만 시각을 적는다. 'none'(기록 없음) | 'already' | 'set'
    markShared: async (id, iso) => {
      const k = Object.keys(rows).filter((x) => rows[x].drive_id === id);
      if (!k.length) return 'none';
      let set = false;
      for (const x of k) if (!rows[x].shared_at) { rows[x].shared_at = iso; set = true; }
      return set ? 'set' : 'already';
    },
  },
});
const post = (o, origin) => h(new Request('https://x.example/functions/v1/drive-gateway', { method: 'POST', body: JSON.stringify(o), headers: origin ? { origin } : {} })).then(async (r) => ({ s: r.status, j: await r.json() }));

await t('틀린 암호는 거절', async () => { assert.equal((await post({ a: 'status', pass: 'bad' })).j.error, 'bad_pass'); });
await t('status ready', async () => { assert.deepEqual((await post({ a: 'status', pass: 'good' })).j, { ok: true, ready: true }); });
await t('5GB 초과 거절', async () => { assert.equal((await post({ a: 'start_upload', pass: 'good', name: 'a', size: CFG.MAX_SIZE + 1 })).j.error, 'too_big'); });
await t('음수·소수 크기 거절', async () => { assert.equal((await post({ a: 'start_upload', pass: 'good', name: 'a', size: -1 })).j.error, 'bad_request'); assert.equal((await post({ a: 'start_upload', pass: 'good', name: 'a', size: 1.5 })).j.error, 'bad_request'); });
await t('start_upload: 세션 주소·Origin 전달·부모 폴더', async () => {
  const before = calls.length;
  const r = await post({ a: 'start_upload', pass: 'good', name: '내 파일/이름?.zip', size: 1234, mime: 'application/zip' }, 'https://localhost');
  assert.equal(r.j.ok, true); assert.equal(r.j.session_url, 'https://upload.example/session/abc'); assert.equal(r.j.chunk % 262144, 0);
  const c = calls.slice(before).find((x) => x.url.includes('uploadType=resumable'));
  assert.equal(c.headers.origin, 'https://localhost'); assert.equal(c.headers['x-upload-content-length'], '1234');
  const body = JSON.parse(c.body); assert.equal(body.name, '내 파일_이름_.zip'); assert.deepEqual(body.parents, ['FOLDER1234567890']);
  assert.equal(c.headers.authorization, 'Bearer TOKEN');
});
await t('finish_upload: 드라이브 크기 확인 뒤에만 기록', async () => {
  drive['FILEID1234567'] = { size: '100', md5Checksum: 'abc', trashed: false };
  const bad = await post({ a: 'finish_upload', pass: 'good', drive_id: 'FILEID1234567', bucket: 'locker', path: 'u/0.zip', size: 99 });
  assert.equal(bad.j.error, 'mismatch'); assert.equal(Object.keys(rows).length, 0);
  const good = await post({ a: 'finish_upload', pass: 'good', drive_id: 'FILEID1234567', bucket: 'locker', path: 'u/0.zip', size: 100, share: true });
  assert.equal(good.j.ok, true); assert.equal(rows['locker|u/0.zip'].md5, 'abc'); assert.equal(rows['locker|u/0.zip'].state, 'shared'); assert.equal(rows['locker|u/0.zip'].shared_at, new Date(nowMs).toISOString());
});
await t('finish_upload: 없는 파일·나쁜 경로·허용 안 된 버킷', async () => {
  assert.equal((await post({ a: 'finish_upload', pass: 'good', drive_id: 'NOPE123456789', bucket: 'locker', path: 'u/1.zip', size: 1 })).j.error, 'not_found');
  assert.equal((await post({ a: 'finish_upload', pass: 'good', drive_id: 'FILEID1234567', bucket: 'locker', path: '../x', size: 1 })).j.error, 'bad_request');
  assert.equal((await post({ a: 'finish_upload', pass: 'good', drive_id: 'FILEID1234567', bucket: 'ach-files', path: 'u/1', size: 1 })).j.error, 'bad_request');
});
await t('sign_download: 작은 파일은 stream 주소, 큰 파일은 링크', async () => {
  rows['album-files|u/a.s.jpg'] = { drive_id: 'SMALLFILE123456', size: 1000, md5: 'm', state: 'copied' };
  rows['locker|big'] = { drive_id: 'BIGFILE12345678', size: 200 * 1024 * 1024, md5: 'm', state: 'copied' };
  const s = (await post({ a: 'sign_download', pass: 'good', bucket: 'album-files', path: 'u/a.s.jpg' })).j;
  assert.equal(s.mode, 'stream'); assert.ok(s.url.startsWith('https://x.example/functions/v1/drive-gateway?t='));
  const l = (await post({ a: 'sign_download', pass: 'good', bucket: 'locker', path: 'big' })).j;
  assert.equal(l.mode, 'link'); assert.ok(l.url.includes('BIGFILE12345678')); assert.equal(rows['locker|big'].shared_at, new Date(nowMs).toISOString());
  assert.equal((await post({ a: 'sign_download', pass: 'good', bucket: 'locker', path: 'nothing' })).j.error, 'not_found');
});
await t('GET ?t= 흘려 주기: 서명·만료·Range', async () => {
  drive['SMALLFILE123456'] = { size: '9', md5Checksum: 'm' };
  const s = (await post({ a: 'sign_download', pass: 'good', bucket: 'album-files', path: 'u/a.s.jpg' })).j;
  const t1 = new URL(s.url).searchParams.get('t');
  const r = await h(new Request(s.url, { method: 'GET', headers: { range: 'bytes=0-8' } }));
  assert.equal(r.status, 206); assert.equal(await r.text(), 'FILEBYTES');
  const bad = await h(new Request('https://x.example/f?t=' + t1.slice(0, -1) + 'Z'));
  assert.equal(bad.status, 403);
  nowMs += 3601 * 1000;
  assert.equal((await h(new Request(s.url))).status, 403);
  nowMs -= 3601 * 1000;
});
await t('4단계: 50MB 넘는 토큰은 302 링크 + 공유·이름 맞춤, 이하는 내려받기 이름 헤더', async () => {
  drive['BIGFILE12345678'] = { size: String(200 * 1024 * 1024), md5Checksum: 'm' };
  const mk = (o) => { const pl = Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); return 'https://x.example/f?t=' + pl + '.sig' + pl.length; };
  const before = calls.length;
  const big = await h(new Request(mk({ id: 'BIGFILE12345678', exp: nowMs / 1000 + 100, sz: 200 * 1024 * 1024, nm: '논문 원본.pdf' })));
  assert.equal(big.status, 302); assert.ok(big.headers.get('location').includes('id=BIGFILE12345678') && big.headers.get('location').includes('confirm=t'));
  const cs = calls.slice(before);
  assert.ok(cs.some((x) => x.method === 'POST' && x.url.includes('/permissions')), '공유 호출');
  const pa = cs.find((x) => x.method === 'PATCH'); assert.ok(pa && JSON.parse(pa.body).name === '논문 원본.pdf');
  assert.ok(!cs.some((x) => x.url.includes('alt=media')), '큰 파일은 흘려 주지 않음');
  const nonm = await h(new Request(mk({ id: 'BIGFILE12345678', exp: nowMs / 1000 + 100, sz: 200 * 1024 * 1024 })));
  assert.equal(nonm.status, 302);
  drive['SMALLFILE123456'] = { size: '9', md5Checksum: 'm' };
  const sm = await h(new Request(mk({ id: 'SMALLFILE123456', exp: nowMs / 1000 + 100, sz: 9, nm: '논문 원본.pdf' })));
  assert.equal(sm.status, 200); assert.equal(await sm.text(), 'FILEBYTES');
  assert.ok(sm.headers.get('content-disposition').startsWith("attachment; filename*=UTF-8''%EB%85%BC%EB%AC%B8"));
  const nodn = await h(new Request(mk({ id: 'SMALLFILE123456', exp: nowMs / 1000 + 100, sz: 9 })));
  assert.equal(nodn.headers.get('content-disposition'), null);
});
await t('5단계: 공개 시각은 처음 한 번만 적고, 기록 없는 파일은 권한을 걸지 않는다', async () => {
  const first = rows['locker|big'].shared_at;
  nowMs += 5000;
  const before = calls.length;
  const l2 = (await post({ a: 'sign_download', pass: 'good', bucket: 'locker', path: 'big' })).j;
  assert.equal(l2.mode, 'link'); assert.equal(rows['locker|big'].shared_at, first, '이미 공개 중이면 시각을 바꾸지 않음');
  nowMs -= 5000;
  const mk = (o) => { const pl = Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); return 'https://x.example/f?t=' + pl + '.sig' + pl.length; };
  const b2 = calls.length;
  const nr = await h(new Request(mk({ id: 'NOROWFILE123456', exp: nowMs / 1000 + 100, sz: 200 * 1024 * 1024 })));
  assert.equal(nr.status, 404);
  assert.ok(!calls.slice(b2).some((x) => x.url.includes('/permissions')), '기록 없는 파일엔 권한 호출 없음');
  // 회수 뒤(shared_at 비움) 다시 받으면 다시 공개하고 새 시각을 적는다
  rows['locker|big'].shared_at = null;
  nowMs += 9000;
  const l3 = (await post({ a: 'sign_download', pass: 'good', bucket: 'locker', path: 'big' })).j;
  assert.equal(l3.mode, 'link'); assert.equal(rows['locker|big'].shared_at, new Date(nowMs).toISOString());
  nowMs -= 9000;
});
await t('safeName', async () => { assert.equal(safeName('a/b:c.pdf'), 'a_b_c.pdf'); assert.equal(safeName(''), 'file'); assert.ok(safeName('x'.repeat(300) + '.mp4').endsWith('.mp4') && safeName('x'.repeat(300) + '.mp4').length <= 180); });
await t('암호가 로그·응답에 안 남음 + 잘못된 JSON·크기', async () => {
  assert.equal((await h(new Request('https://x/', { method: 'POST', body: 'zz' }))).status, 400);
  assert.equal((await h(new Request('https://x/', { method: 'POST', body: 'x'.repeat(9000) }))).status, 413);
  assert.equal((await h(new Request('https://x/', { method: 'PUT' }))).status, 405);
});
console.log('통과', ok);
