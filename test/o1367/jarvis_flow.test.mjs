// O-1367 흐름 시험: 가짜 화면·가짜 서버로 jarvis-chat.js 를 실제로 돌린다(만드는 중에 보내기 · 녹음 조각 올리기 취소)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const els = new Map();
function el() {
  const attrs = {}, on = {}, kids = new Map();
  return {
    value: '', innerHTML: '', textContent: '', className: '', style: {}, hidden: false, scrollTop: 0, scrollHeight: 0, clientHeight: 0,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute(k, v) { attrs[k] = String(v); }, getAttribute: (k) => (k in attrs ? attrs[k] : null), removeAttribute(k) { delete attrs[k]; },
    addEventListener(k, f) { (on[k] = on[k] || []).push(f); }, fire(k, ev) { (on[k] || []).forEach((f) => f(ev)); },
    appendChild(c) { return c; }, insertBefore(c) { return c; }, removeChild() {}, focus() {}, click() {}, contains: () => false,
    querySelector(q) { if (!kids.has(q)) kids.set(q, el()); return kids.get(q); }, querySelectorAll: () => [el(), el()],
    get parentNode() { return this._p || (this._p = el()); }, get firstChild() { return null; },
  };
}
const byId = (id) => { if (!els.has(id)) els.set(id, el()); return els.get(id); };
globalThis.window = globalThis;
globalThis.document = { getElementById: byId, createElement: el, addEventListener() {}, body: el(), documentElement: el(), hidden: false };
globalThis.scrollTo = () => {}; globalThis.innerHeight = 800; globalThis.requestAnimationFrame = () => 0;
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.getComputedStyle = () => ({ display: 'none' });       // 방은 닫힌 것으로(상태 조회 시계를 돌리지 않는다)
globalThis.addEventListener = () => {};
globalThis.setInterval = () => 0;

const sent = [], uploads = [], toasts = [], replies = new Map();
let gate = null;                                                   // 조각 올리기를 붙잡아 두는 문
globalThis.OfficeBridge = {
  sendJarvis(o) { sent.push(o); return Promise.resolve({}); },
  poll(id) { return Promise.resolve(replies.get(id) || { status: 'processing' }); },
  uploadJarvis(rid, i, blob, name, part) {
    uploads.push(part);
    const out = { key: rid + '/f' + i + '_p' + part + '.m4a', name, ext: 'm4a', size: blob.size };
    return gate ? gate.then(() => out) : Promise.resolve(out);
  },
};
createRequire(import.meta.url)('../../www/js/jarvis-chat.js');
const C = globalThis.JarvisChat;
assert.ok(C.init({ gen: 'on', queue: 'on', attach: 'on', upfmt: 'on', getPass: () => 'x', toast: (m) => toasts.push(m) }));
const S = C._s(), ST = C._st(), input = byId('jvInput'), sendBtn = byId('jvSend');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const asks = () => sent.filter((o) => o.op === 'chat');
const MAKING = { status: 'done', error: 'making', summary_json: { code: 'making' } };
const click = (act, id) => byId('jvLog').fire('click', { target: { closest: () => ({ getAttribute: (n) => ({ 'data-act': act, 'data-id': id }[n] ?? null) }) } });
function reset(state) {
  S.turns.length = 0; S.held = null; S.qhold = ''; S.mode = ''; input.value = '';
  sent.length = 0; uploads.length = 0; toasts.length = 0; replies.clear(); gate = null;
  ST.link = { state, feat: ['talk', 'rec'] }; globalThis.JarvisPure._setRec(true);      // 실제로는 상태 답의 feat 'rec' 가 켠다
}
const gen = () => ({ id: 'g1', tok: 'gt', kind: 'gen', q: '만들기 주문', a: '', ts: Date.now(), st: 'wait', prog: '', model: '12b' });

test('다른 기기가 만드는 중: making 응답이면 글이 입력칸에 남고 안내', async () => {
  reset('making');
  assert.equal(C._send('안녕'), true);
  await wait(10);
  replies.set(asks()[0].id, MAKING);
  await wait(500);
  assert.equal(input.value, '안녕');
  assert.equal(S.held, null);
  assert.equal(S.turns.length, 0);
  assert.ok(toasts.some((m) => m.includes('입력칸')));
});

test('이 창의 주문이 도는 중: making 응답이면 맡아 뒀다가 보낸다', async () => {
  reset('making'); S.turns.push(gen());
  assert.equal(C._send('나중에 답해'), true);
  await wait(10);
  replies.set(asks()[0].id, MAKING);
  await wait(500);
  assert.equal(S.held, '나중에 답해');
  assert.equal(input.value, '');
  assert.deepEqual(S.turns.map((t) => t.kind), ['gen']);
});

for (const [name, withGen] of [['이 창의 주문', true], ['다른 기기의 작업', false]]) {
  test('side 답을 기다리는 사이 한 말 더(' + name + '): 바로 보내고 줄에 세우지 않는다', async () => {
    reset('making'); if (withGen) S.turns.push(gen());
    C._send('첫 말');
    assert.equal(sendBtn.getAttribute('aria-disabled'), 'false');
    assert.equal(C._send('둘째 말'), true);
    await wait(10);
    assert.equal(asks().length, 2);
    assert.equal(S.turns.filter((t) => t.st === 'queue').length, 0);
    S.turns.length = 0;
  });
}

async function startRec() {
  reset('ready');
  const MB = 1048576;
  globalThis.SmartAttach.jarvis([{ name: 'a.m4a', size: 70 * MB, type: 'audio/mp4', slice: (a, b) => ({ size: Math.min(b, 70 * MB) - a }) }]);
  await wait(20);
}

test('녹음 조각: 끝까지 올리고 parts 를 싣는다', async () => {
  await startRec();
  C._send('', { useAtt: true });
  await wait(20);
  assert.deepEqual(uploads, [0, 1, 2]);
  assert.equal(asks()[0].files[0].parts.length, 2);
  S.turns.length = 0;
});

for (const how of ['cancel', 'fail']) {
  test('녹음 조각: 올리는 중 ' + (how === 'cancel' ? '[취소]' : '실패') + '하면 남은 조각을 올리지 않는다', async () => {
    await startRec();
    let open; gate = new Promise((r) => { open = r; });
    C._send('', { useAtt: true });
    await wait(10);
    assert.deepEqual(uploads, [0]);
    if (how === 'cancel') click('cancel', S.turns[0].id); else S.turns[0].st = 'err';
    open();
    await wait(30);
    assert.deepEqual(uploads, [0]);
    assert.equal(asks().length, 0);
    assert.equal(S.turns[0].st, 'err');
    S.turns.length = 0;
  });
}

test('답을 이어 보내지 못하면 이어서 버튼을 유지한다', () => {
  reset('off');
  const t = { id: 'old', q: '질문', a: '잘린 답', st: 'done', trunc: true, ts: Date.now() };
  S.turns.push(t); click('more', t.id);
  assert.equal(t.trunc, true);
  assert.equal(asks().length, 0);
});

test('이전 답변은 다른 최근 답변의 맥락으로 잘못 이어 보내지 않는다', () => {
  reset('ready');
  const t = { id: 'old', q: '첫 질문', a: '잘린 답', st: 'done', trunc: true, ts: Date.now() };
  S.turns.push(t, { id: 'later', q: '다른 질문', a: '다른 답', st: 'done', ts: Date.now() });
  click('more', t.id);
  assert.equal(t.trunc, true);
  assert.equal(asks().length, 0);
  assert.ok(toasts.some((m) => m.includes('이전 답')));
});

test('최근 답변을 이어 보내면 버튼을 정리하고 요청한다', async () => {
  reset('ready');
  const t = { id: 'last', q: '질문', a: '잘린 답', st: 'done', trunc: true, ts: Date.now() };
  S.turns.push(t); click('more', t.id);
  await wait(10);
  assert.equal(t.trunc, false);
  assert.equal(asks().length, 1);
  S.turns.length = 0;
});

test('작성 중 경과 시간이 표시된다', () => {
  assert.match(globalThis.JarvisPure.progressText('writing', '35b', 168), /168초/);
});
