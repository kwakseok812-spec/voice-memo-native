import { makeDriveFallback } from './drive_fallback.ts';
import assert from 'node:assert/strict';
const seen = [];
const fb = makeDriveFallback({ url: 'https://p.example', key: 'K', secret: 'S', selfUrl: 'https://p.example/functions/v1/drive-gateway', now: () => 1_800_000_000_000, sign: async (d) => 'SIG',
  fetchImpl: async (u, init) => { seen.push([String(u), init.headers.apikey]); return new Response(JSON.stringify([{ path: 'a/b.s.jpg', drive_id: 'DRIVEID12345', size: 5 }])); } });
const r = await fb.urlsFor('album-files', ['a/b.s.jpg', 'a/missing.jpg'], 3600);
assert.deepEqual(Object.keys(r), ['a/b.s.jpg']);
assert.ok(r['a/b.s.jpg'].startsWith('https://p.example/functions/v1/drive-gateway?t=') && r['a/b.s.jpg'].endsWith('.SIG'));
const tok = new URL(r['a/b.s.jpg']).searchParams.get('t').split('.')[0];
const p = JSON.parse(Buffer.from(tok.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
assert.equal(p.id, 'DRIVEID12345'); assert.equal(p.exp, 1_800_003_600);
const off = makeDriveFallback({ url: '', key: '', secret: '', selfUrl: 'x' });
assert.deepEqual(await off.urlsFor('b', ['p'], 1), {});
const broken = makeDriveFallback({ url: 'https://p', key: 'K', secret: 'S', selfUrl: 'x', fetchImpl: async () => { throw new Error('net'); } });
assert.deepEqual(await broken.urlsFor('b', ['p'], 1), {});
console.log('통과 drive_fallback 4건');
