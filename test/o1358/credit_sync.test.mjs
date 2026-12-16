// O-1358 리저브 대화 함께 보기: 마지막 말 번호 · 저장 공간이 모자랄 때
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const P = createRequire(import.meta.url)('../../www/js/credit-sync.js');

test('마지막 말 번호: 컴퓨터가 아는 실패는 세고, 이 기기에서만 난 실패는 세지 않는다', () => {
  const t = [{ id: 'a', st: 'done' }, { id: 'b', st: 'err', sy: 1 }, { id: 'n', st: 'done', kind: 'notice' }];
  assert.equal(P.lastDoneId(t), 'b');
  assert.equal(P.lastDoneId(t, 'b'), 'a');
  assert.equal(P.lastDoneId([{ id: 'a', st: 'done' }, { id: 'c', st: 'err' }]), 'a');
  assert.equal(P.lastDoneId([{ id: 'a', st: 'done' }, { id: 'r', st: 'err', remote: 1 }, { id: 'w', st: 'wait' }]), 'r');
});

test('저장 공간: 컴퓨터에 있는 것만 덜고, 아직 안 올린 지난 대화는 남긴다', () => {
  const S = {
    arch: {
      old: { ts: 1, turns: [{ st: 'done', sy: 1 }] },
      mine: { ts: 2, turns: [{ st: 'done', sy: 1 }, { st: 'done' }] },
      newer: { ts: 3, turns: [{ st: 'done', remote: 1 }] },
    },
    turns: Array.from({ length: 12 }, (_, i) => ({ id: 't' + i, st: 'done', sy: i === 0 ? 0 : 1 })),
  };
  let n = 0; while (P.shed(S) && n < 100) n++;
  assert.deepEqual(Object.keys(S.arch), ['mine']);
  assert.equal(S.turns[0].id, 't0');                 // 안 올린 말은 남는다
  assert.ok(S.turns.length >= 10);
});
