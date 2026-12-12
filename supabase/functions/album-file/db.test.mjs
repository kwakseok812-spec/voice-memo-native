import { restDb as albumDb } from './db.ts';
import { restDb as achDb } from '../ach-file/db.ts';
import { makeDriveFallback } from './drive_fallback.ts';
import assert from 'node:assert/strict';
const R = (c, o) => new Response(JSON.stringify(o), { status: c });
function mk(storageSign, rows) {
  return async (u, init) => {
    u = String(u);
    if (u.includes('/storage/v1/object/sign/')) return storageSign(u);
    if (u.includes('/rest/v1/drive_files')) return R(200, rows);
    return R(500, {});
  };
}
const fbOf = (fetchImpl) => makeDriveFallback({ url: 'https://p.example', key: 'K', secret: 'S', selfUrl: 'https://p.example/fn', fetchImpl, sign: async () => 'SIG' });
// album: 서버에 있는 것은 서버 주소, 없는 것은 드라이브 주소
let f = mk(() => R(200, [{ path: 'a/1.s.jpg', signedURL: '/object/sign/album-files/a/1.s.jpg?token=T' }, { path: 'a/2.s.jpg', error: 'Object not found' }]), [{ path: 'a/2.s.jpg', drive_id: 'DRIVEID12345', size: 3 }]);
let db = albumDb('https://p.example', 'K', f, fbOf(f));
let out = await db.signMany(['a/1.s.jpg', 'a/2.s.jpg'], 3600);
assert.ok(out['a/1.s.jpg'].includes('/storage/v1/object/sign/')); assert.ok(out['a/2.s.jpg'].startsWith('https://p.example/fn?t='));
// fb 없으면 예전과 같이 빠짐
db = albumDb('https://p.example', 'K', f); out = await db.signMany(['a/1.s.jpg', 'a/2.s.jpg'], 3600);
assert.deepEqual(Object.keys(out), ['a/1.s.jpg']);
// ach: 400 이면 드라이브, 500 이면 그대로 오류
f = mk(() => R(400, { error: 'Object not found' }), [{ path: 'i/x.pdf', drive_id: 'DRIVEID12345', size: 3 }]);
let a = achDb('https://p.example', 'K', f, fbOf(f));
assert.ok((await a.sign('i/x.pdf', 600)).startsWith('https://p.example/fn?t='));
f = mk(() => R(500, {}), []); a = achDb('https://p.example', 'K', f, fbOf(f));
await assert.rejects(a.sign('i/x.pdf', 600));
f = mk(() => R(400, {}), []); a = achDb('https://p.example', 'K', f, fbOf(f));
await assert.rejects(a.sign('i/x.pdf', 600), /sign failed/);
console.log('통과 db 5건');
