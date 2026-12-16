// O-1370 순수 함수: 링크·찾기 표시 · 답장 붙이기 · 보관함 비우기 · 파일 종류
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
globalThis.window = globalThis;
const require = createRequire(import.meta.url);
const P = require('../../www/js/jarvis-chat.js');
require('../../www/js/jarvis-files.js');
require('../../www/js/media-view.js');
const F = globalThis.JarvisFiles, M = globalThis.MediaView;

test('링크: 꺼져 있으면 걸지 않고, 켜면 http/https 만, 끝 문장부호는 뺀다', () => {
  assert.ok(!P.fmt('https://a.example/x').includes('<a'));
  P._setLinks(true);
  assert.equal(P.fmt('보세요 https://a.example/x?a=1&b=2.'), '보세요 <a class="chatlink" data-link="https://a.example/x?a=1&amp;b=2">https://a.example/x?a=1&amp;b=2</a>.');
  assert.ok(!P.fmt('javascript:alert(1) <img src=x onerror=1>').includes('<a'));
  assert.ok(!P.fmt('<b>x</b>').includes('<b>x'));
  const q = P.fmt('https://a.example/"><script>');
  assert.ok(!q.includes('<script'), q);
  assert.equal(P.fmt('**굵게**\n줄'), '<b>굵게</b><br>줄');
  P._setLinks(false);
});

test('찾는 말 표시: 글자 그대로(정규식 아님)', () => {
  P._setMark('a.b');
  assert.equal(P.fmt('xx a.b aXb'), 'xx <mark>a.b</mark> aXb');
  P._setMark('');
});

test('답장은 질문 뒤에 붙고 이어지는 대화 기록에도 남는다', () => {
  const t = { id: '1', st: 'done', q: '왜 그래?', a: '그래서요', rq: { id: '0', s: 'a', t: '앞의 답' } };
  assert.match(P.askText(t), /^왜 그래\?\n\n\(앞에서 네가 한 다음 말에 대한 거야: "앞의 답"\)$/);
  assert.equal(P.askText({ q: 'x' }), 'x');
  assert.equal(P.buildHistory([t], null, 4000).msgs[0].content, P.askText(t));
});

test('보관함: 합계를 넘으면 오래된 것부터, 방금 넣은 것은 남긴다', () => {
  const l = [{ k: 'a', size: 5, ts: 1 }, { k: 'b', size: 5, ts: 3 }, { k: 'c', size: 5, ts: 2 }];
  assert.deepEqual(F.pickEvict(l, 10, 'a'), ['c']);
  assert.deepEqual(F.pickEvict(l, 100, 'a'), []);
  assert.equal(F.key('t', 'me', 0), 't|me|0');
});

test('파일 종류와 이름', () => {
  assert.equal(M.kindOf('A.JPG'), 'image');
  assert.equal(M.kindOf('v.mp4'), 'video');
  assert.equal(M.kindOf('p.heic'), 'file');
  assert.equal(M.kindOf('d.docx'), 'file');
  assert.equal(M.safeName('a/b:c?.png'), 'a_b_c_.png');
  assert.equal(M.safeName(''), 'download');
  const long = M.safeName('가'.repeat(200) + '.docx');
  assert.ok(Buffer.byteLength(long) <= 240 && long.endsWith('가.docx'), long);
  assert.ok(Buffer.byteLength(M.safeName('😀'.repeat(100))) <= 240);
});

test('저장: 보관본이 없고 주소만 있으면 본문을 받지 않고 기존 저장 길(download)로 넘긴다', async () => {
  const got = [];
  M.config({ download: (u, n) => got.push([u, n]), toast() {} });
  assert.equal(await M.save({ name: 'big.mp4', load: () => Promise.resolve({ url: 'https://x.example/v' }) }), true);
  assert.deepEqual(got, [['https://x.example/v', 'big.mp4']]);
});
