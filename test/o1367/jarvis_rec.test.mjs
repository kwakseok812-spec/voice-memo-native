// O-1367 자비스 녹음 올리기: 녹음 검사 · Codex 방은 녹음을 받지 않음 · PC 와 맞춘 확장자
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
globalThis.window = globalThis;                        // 화면 없이 순수 함수만 부른다
const P = createRequire(import.meta.url)('../../www/js/jarvis-chat.js');
const f = (name, mb) => ({ name, size: Math.round(mb * 1048576) });
P._setUpfmt('on');

test('PC 가 rec 를 주지 않으면 녹음은 거절', () => {
  P._setRec(false);
  assert.notEqual(P.attachProblem(f('a.m4a', 1), [], 40), '');
});

test('rec 켜짐: 200MB 까지, 문서와 섞지 않음', () => {
  P._setRec(true);
  assert.equal(P.attachProblem(f('a.m4a', 150), [], 40), '');
  assert.notEqual(P.attachProblem(f('a.m4a', 201), [], 40), '');
  assert.notEqual(P.attachProblem(f('b.pdf', 1), [f('a.m4a', 1)], 40), '');
  assert.notEqual(P.attachProblem(f('a.m4a', 1), [f('b.pdf', 1)], 40), '');
});

test('Codex 방(noRec)은 rec 가 켜져 있어도 녹음을 받지 않음', () => {
  P._setRec(true);
  assert.notEqual(P.attachProblem(f('a.m4a', 1), [], 40, true), '');
  assert.equal(P.attachProblem(f('b.pdf', 1), [], 40, true), '');
});
