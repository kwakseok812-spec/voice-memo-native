// O-1370 흐름(끔): 스위치가 없으면 v10.97 그대로 — 보관하지 않고 ⋯ 단추·링크가 없다
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, sent, puts, replies, wait, made } from './harness.mjs';

const C = start({}), S = C._s();

test('끄면 보관·답장 값이 생기지 않는다', async () => {
  C.shareIn('', [new File(['abc'], 'memo.txt', { type: 'text/plain' })]);
  await wait(30);
  C._send('이거', { useAtt: true });
  await wait(30);
  assert.equal(puts.length, 0);
  assert.equal(S.turns.at(-1).rq, undefined);
  assert.equal(C.quote(), null);
  assert.ok(!made.some((e) => e.className === 'jv-reply' || e.className === 'jv-find'));
});
