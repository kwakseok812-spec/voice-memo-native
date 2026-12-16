// 가짜 화면·가짜 서버·가짜 보관함 (test/o1367 의 것과 같은 꼴)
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
export const byId = (id) => { if (!els.has(id)) els.set(id, el()); return els.get(id); };
globalThis.window = globalThis;
globalThis.document = { getElementById: byId, createElement: el, addEventListener() {}, body: el(), documentElement: el(), hidden: false };
globalThis.scrollTo = () => {}; globalThis.innerHeight = 800; globalThis.requestAnimationFrame = () => 0;
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.getComputedStyle = () => ({ display: 'none' });       // 방은 닫힌 것으로(상태 조회 시계를 돌리지 않는다)
globalThis.addEventListener = () => {};
globalThis.setInterval = () => 0;
// 방이 걸어 두는 다시 묻기 시계는 시험이 끝나면 프로세스를 붙잡지 않게(강제 종료 옵션 없이 끝나도록)
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (...a) => { const h = realTimeout(...a); h.unref(); return h; };

export const made = [], sent = [], toasts = [], puts = [], dels = [], views = [], replies = new Map(), store = new Map();
globalThis.document.createElement = () => { const e = el(); made.push(e); return e; };
globalThis.URL.createObjectURL = () => 'blob:fake'; globalThis.URL.revokeObjectURL = () => {};
globalThis.OfficeBridge = {
  sendJarvis(o) { sent.push(o); return Promise.resolve({}); },
  poll(id) { return Promise.resolve(replies.get(id) || { status: 'processing' }); },
  uploadJarvis(rid, i, blob, name) { return Promise.resolve({ key: rid + '/f' + i + '.txt', name, ext: 'txt', size: blob.size }); },
};
globalThis.JarvisFiles = {
  put(k, blob, name) { puts.push(k); store.set(k, { blob, name }); return Promise.resolve(true); },
  get(k) { return Promise.resolve(store.get(k) || null); },
  delTurns(ids) { dels.push(...ids); return Promise.resolve(); },
};
globalThis.MediaView = {
  kindOf: (n) => (/\.(png|jpe?g)$/i.test(n) ? 'image' : /\.mp4$/i.test(n) ? 'video' : 'file'),
  open(items, i) { views.push({ items, i }); }, config() {}, save() { return Promise.resolve(true); }, share() {},
};
export function start(extra) {
  createRequire(import.meta.url)('../../www/js/jarvis-chat.js');
  const C = globalThis.JarvisChat;
  C.init({ gen: 'on', queue: 'on', attach: 'on', upfmt: 'on', share: 'on', getPass: () => 'x', openScreen() {}, toast: (m) => toasts.push(m), ...extra });
  C._st().link = { state: 'on', feat: ['talk', 'rec'] };
  return C;
}
export const wait = (ms) => new Promise((r) => realTimeout(r, ms));
const target = (sel, attrs) => ({ closest: (q) => (q === sel ? { getAttribute: (n) => attrs[n] ?? null } : null) });
export const click = (act, id, i, s) => byId('jvLog').fire('click', { preventDefault() {}, target: target('[data-act]', { 'data-act': act, 'data-id': id, 'data-i': i, 'data-s': s }) });
export const sheet = (sh) => made.filter((e) => e.className === 'jv-sheet').at(-1).fire('click', { target: target('[data-sh]', { 'data-sh': sh }) });
export const sheetHtml = () => made.filter((e) => e.className === 'jv-sheet').at(-1).innerHTML;
