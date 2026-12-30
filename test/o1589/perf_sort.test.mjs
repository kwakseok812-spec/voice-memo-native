// O-1589 「성과」 목록 순서(최신이 위) — node --test test/o1589/perf_sort.test.mjs  (모든 자료는 지어낸 것)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const g = { console }; g.window = g; vm.createContext(g);
for (const f of ['promotion-calc', 'achievements', 'promotion']) vm.runInContext(fs.readFileSync(new URL(`../../www/js/${f}.js`, import.meta.url), 'utf8'), g);
const { sortItems } = g.AchPure;
const { sortKey, newestFirst } = g.PromoTab;
const ids = (l) => Array.from(l, (x) => x.id);
const row = (id, code, v, extra = {}) => ({ id, code, v, ay: null, it: {}, ...extra });

test('승진: 논문은 발행 연·월, 월 모르면 같은 해 뒤, 날짜 없으면 맨 아래', () => {
  const l = [row('a', '4-2', {}), row('b', '4-2', { pubYear: 2024, pubMonth: 12 }), row('c', '4-2', { pubYear: 2025 }), row('d', '4-2', { pubYear: 2025, pubMonth: 3 }), row('e', '4-2', { pubYear: '2025', pubMonth: '11' })];
  assert.deepEqual(ids(l.sort(newestFirst)), ['e', 'd', 'c', 'b', 'a']);
});
test('승진: 기간형은 시작일, 같으면 id 순', () => {
  const l = [row('z', '3-2', { startYear: 2025, startMonth: 3, startDay: 2 }), row('b', '3-2', { startYear: 2024, startMonth: 9, endYear: 2026 }), row('y', '3-2', { startYear: 2025, startMonth: 3, startDay: 10 }), row('a', '3-2', { startYear: 2025, startMonth: 3, startDay: 2 }), row('n', '3-2', {})];
  assert.deepEqual(ids(l.sort(newestFirst)), ['y', 'a', 'z', 'b', 'n']);
});
test('승진: 완성일 · 학년도+학기 · 학기 글자 · 연결한 실적 연도', () => {
  assert.equal(sortKey(row('a', '3-3', { startYear: 2023, completionYear: 2025, completionMonth: 2 })), 20250200);
  assert.equal(sortKey(row('a', '1-1', { semester: '2' }, { ay: '2025' })), 20250900);
  assert.equal(sortKey(row('a', '1-1', { semester: '1' }, { ay: '2026' })), 20260300);
  assert.equal(sortKey(row('a', '1-6', {}, { ay: '2026-2학기' })), 20260900);
  assert.equal(sortKey(row('a', '2-1', {}, { ay: '2025' })), 20250000);
  assert.equal(sortKey(row('a', '5-1', {}, { it: { _link: { ach: { year: 2022 } } } })), 20220000);
  assert.equal(sortKey(row('a', '5-1', {})), 0);
});
test('승진: 점수 계산은 정렬과 무관(계산 뒤 정렬해도 결과·입력 순서 불변)', () => {
  const l = [row('a', '4-2', { pubYear: 2020 }), row('b', '4-2', { pubYear: 2025 })];
  const copy = l.filter(() => true).sort(newestFirst);
  assert.deepEqual(ids(l), ['a', 'b']); assert.deepEqual(ids(copy), ['b', 'a']);
});

const A = (id, year, extra = {}) => ({ id, year, data: {}, updated_at: '2026-01-01', ...extra });
test('실적 최신순: 연도 → 월 → 모름은 뒤(최근 변경순)', () => {
  const l = [A('u', 2025, { updated_at: '2026-09-09', data: { volume: '99', issue: '12' } }), A('m3', 2025, { data: { pub_ym: '2025-03' } }), A('d11', 2025, { item_date: '2025-11-02' }),
    A('old', 2024, { item_date: '2024-12-31' }), A('new', 2026), A('u2', 2025, { updated_at: '2026-01-01' }), A('none', null)];
  assert.deepEqual(ids(sortItems(l, 'new')), ['new', 'd11', 'm3', 'u', 'u2', 'old', 'none']);
});
test('실적: 다른 해의 날짜는 쓰지 않는다 · 학회/학위/특허 날짜', () => {
  const l = [A('x', 2025, { data: { pub_ym: '2026-12' } }), A('soc', 2025, { data: { start_ym: '2025-04' } }), A('grad', 2025, { data: { grad_ym: '2025-02' } }),
    A('pat', 2025, { data: { filings: [{ status: '등록', reg_date: '2025-08-01', app_date: '2023-12-01' }] } }), A('app', 2025, { data: { filings: [{ status: '출원', app_date: '2025-06-01' }] } })];
  assert.deepEqual(ids(sortItems(l, 'new')), ['pat', 'app', 'soc', 'grad', 'x']);
});
test('실적: 「오래된순」「최근 변경순」은 그대로', () => {
  const l = [A('a', 2025, { item_date: '2025-12-01', updated_at: '2026-01-01' }), A('b', 2025, { item_date: '2025-01-01', updated_at: '2026-02-01' }), A('c', 2020, { updated_at: '2026-03-01' })];
  assert.deepEqual(ids(sortItems(l, 'old')), ['c', 'b', 'a']);
  assert.deepEqual(ids(sortItems(l, 'upd')), ['c', 'b', 'a']);
});
