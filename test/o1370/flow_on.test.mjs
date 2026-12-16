// O-1370 흐름(켬): 붙인 파일 보관·다시 열기 · ⋯ 메뉴(답장·삭제) · 답장이 서버에 실리는 꼴
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, byId, sent, puts, dels, views, replies, wait, click, sheet, sheetHtml } from './harness.mjs';

const C = start({ basics: 'on' }), S = C._s();
const html = () => byId('jvLog').innerHTML;
const done = () => ({ status: 'done', content_md: '답이에요 https://a.example/', summary_json: {} });

test('보낸 파일은 이 기기에 보관하고, 말풍선에서 눌러 연다', async () => {
  assert.equal(C.shareIn('', [new File(['abc'], 'memo.txt', { type: 'text/plain' })]), '');
  await wait(30);
  assert.equal(C._send('이거 봐줘', { useAtt: true }), true);
  await wait(30);
  const t = S.turns.at(-1);
  assert.deepEqual(puts, [t.id + '|me|0']);
  C._s();
  replies.set(sent.at(-1).id, done());
  await wait(900);
  click('view', t.id, '0', 'me');
  assert.equal(views.length, 1);
  assert.equal(views[0].items[0].name, 'memo.txt');
  assert.ok((await views[0].items[0].load()).blob);
});

test('⋯ 메뉴: 답장 → 질문 뒤에 붙어 가고 화면의 내 말은 그대로', async () => {
  S.work = null; S.turns.length = 0;
  C._send('첫 질문');
  await wait(10);
  replies.set(sent.at(-1).id, done());
  await wait(900);
  const first = S.turns[0];
  click('menu', first.id, null, 'a');
  assert.ok(sheetHtml().includes('m:reply:a:' + first.id));
  sheet('m:reply:a:' + first.id);
  assert.equal(C.quote().label, '답장');
  C._send('더 말해줘', { useAtt: true });
  await wait(10);
  const t = S.turns.at(-1);
  assert.equal(t.q, '더 말해줘');
  assert.equal(t.rq.id, first.id);
  assert.match(JSON.parse(sent.at(-1).note).text, /^더 말해줘\n\n\(앞에서 네가 한 다음 말에 대한 거야: "답이에요/);
  assert.equal(C.quote(), null);
  replies.set(sent.at(-1).id, done());
  await wait(900);
});

test('⋯ 메뉴: 삭제는 한 번 더 묻고, 보관 파일도 지운다', () => {
  const id = S.turns[0].id, n = S.turns.length;
  click('menu', id, null, 'q');
  sheet('m:del:q:' + id);
  assert.equal(S.turns.length, n);
  sheet('m:delok:q:' + id);
  assert.equal(S.turns.length, n - 1);
  assert.ok(dels.includes(id));
});
