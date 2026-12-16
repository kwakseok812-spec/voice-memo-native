// O-1351 「PC·홈페이지」 화면 시험: node test/o1351/credit_pc.test.mjs
import fs from 'node:fs';
import assert from 'node:assert';
const src = fs.readFileSync(new URL('../../www/js/credit-pc.js', import.meta.url), 'utf8');
const g = {};
new Function('window', src)(g);
const { cardHtml, panelHtml } = g.CreditPc.Pure;
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };
const base = { id: 'abc', items: ['「가」 → 「나」'], texts: ['나'], problems: [], shots: [{ screen: '첫 화면', before: 'https://x/a', after: 'https://x/b', same: false }], invisible: '', unseen: [], tainted: false, can_deploy: true };
t('올려 단추·새 글·이름 확인', () => { const h = cardHtml(base); assert(h.includes('data-pc="hp_deploy"') && h.includes('사람 이름이 있는지') && h.includes('https://x/b')); });
t('점검 걸리면 올려 없음', () => { const h = cardHtml({ ...base, can_deploy: false, problems: ['바깥 주소'] }); assert(!h.includes('hp_deploy') && h.includes('올릴 수 없어요') && h.includes('hp_discard')); });
t('그림에 안 나오면 크게', () => { assert(cardHtml({ ...base, shots: [], invisible: '이 변경은 그림에 안 나옵니다' }).includes('class="big">이 변경은 그림에 안 나옵니다')); });
t('글은 태그로 들어가지 않는다', () => { const h = cardHtml({ ...base, items: ['<img src=x onerror=1>'], texts: [], shots: [{ screen: 's', before: 'javascript:1', after: 'https://x/"><script>', same: false }] }); assert(!h.includes('<img src=x') && !h.includes('javascript:1') && !h.includes('"><script>')); });
t('판: 켜기·끄기·되돌리기·멈춤은 두 번', () => {
  const h = panelHtml({ lab: { on: true, line: '비어 있음', mine: [{ id: 'o1', kind: '그림', state: '대기 중' }], note: '자비스 방 주문은 못 멈춰요' }, jarvis: { on: true, line: '꺼짐', can_on: true, note: '15분' }, hp: { on: true, line: '고쳐 둔 것 없음', undo: { commit: 'c1', what: '글' } } });
  assert(h.includes('data-pc="lab_cancel"') && h.includes('data-pc="jarvis_on"') && !h.includes('jarvis_off') && h.includes('data-pc="hp_undo"') && h.includes('data-sure='));
});
t('꺼진 상태 표시', () => { assert((panelHtml({}).match(/꺼져 있어요/g) || []).length === 3); });
console.log('합계', n);
