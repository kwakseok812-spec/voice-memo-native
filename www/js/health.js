/* ============================================================================
 * health.js — 건강 탭 (당뇨 관리 자가기록)  [덜 귀찮게가 최우선]
 * ----------------------------------------------------------------------------
 * - 오늘 기록: 공복혈당·체중·수면(스텝퍼+숫자) / 당뇨약(아침·저녁)·영양제(원탭 토글) /
 *              식단(프리셋 칩+직접입력)·간식(선택). 한 항목 바꿀 때마다 자동 저장.
 * - 기록 보기: 날짜별 리스트 + 공복혈당·체중 추세 그래프(순수 SVG, 외부 라이브러리 X).
 *              날짜 줄을 누르면 같은 입력 화면이 「그날 것」으로 열려 고칠 수 있다(최근 30일).
 * - 저장: Supabase public.health_logs 에 날짜(log_date) 기준 upsert.
 *         v7.5(O-0130 건강기록 잠그기): 표 직접 접근(anon 정책)을 없애고 연동 암호 게이트 RPC 로만 읽고 쓴다
 *         — health_list(p_from,p_to,p_pass) / health_upsert(p_row,p_pass). 암호가 없거나 틀리면 연동 암호 창을 띄운다.
 *         공개(publishable) 키만으로는 더 이상 건강기록을 읽거나 고칠 수 없다.
 * - 옛 텔레그램 건강 문진(건강일지.md)과는 완전히 별개 경로. 서로 건드리지 않는다.
 *
 * v9.4(O-0344) 에서 바뀐 것
 *   ① ＋/− 시작값 = 그 칸의 가장 최근 기록값(없으면 예전 고정값). 단추를 누르기 전에는 아무것도 기록하지 않는다.
 *   ② 지난 날짜 고치기(기록 보기의 날짜 줄 → 같은 입력 화면, 맨 위에 「○월 ○일 기록을 고치는 중」).
 *   ③ 순서: 숫자 → 약·영양제 → 식단. 이미 적은 끼니는 한 줄로 접는다(누르면 펼쳐 고침).
 *   ④ 저장 실패 처리: 「이 기기에서 고쳤는데 아직 서버에 안 올라간 칸」을 칸 단위로 폰에 표시해 두고(_dirty),
 *      연결이 돌아오면(online·앱 복귀·짧은 간격 재시도) 자동으로 다시 올린다.
 *      서버 함수 health_upsert 는 그날 행을 「통째로」 덮어쓴다 → 올리기 직전에 서버의 그날 행을 다시 읽어
 *      「내가 고친 칸만 내 값, 나머지 칸은 서버 값」으로 합쳐서 올린다(다른 기기가 고친 칸을 옛 값으로 덮지 않게).
 *      같은 칸을 두 기기가 다르게 고쳤으면 더 나중에 고친 쪽이 남는다(내 칸의 고친 시각 vs 서버 행의 updated_at).
 *   ⑤ 진행 표시는 간식을 뺀 9칸 기준(건강 알림 health_reminder.py · 케이의 「안 적은 칸」과 같은 9칸). 간식은 「선택」.
 *
 * v9.5.1(O-0386) 끼니 「안 먹음」
 *   아침·점심·저녁 칸의 칩 줄 맨 앞에 「안 먹음」이 있다. 누르면 그 끼니 글 칸에 「안 먹음」 글자가 그대로 저장된다(서버 표는 그대로 — 새 칸 없음).
 *   「안 먹음」은 「적은 칸」이다: 9칸 세기 · 적은 끼니 접기 · 9칸 완성 반응 · 건강 알림(PC) 모두 적은 것으로 본다. 다시 누르면 풀린다(누르기 전 모습으로 — 비어 있던 끼니는 빈 칸, 같은 화면에서 식단을 「안 먹음」으로 바꿨던 끼니는 그 식단).
 *   음식을 고르거나 적으면 「안 먹음」은 저절로 풀린다(한 칸에 둘이 같이 남지 않는다). 간식은 예전 그대로(「없음」 칩).
 *   판정(isSkip): 칸 전체가(띄어쓰기 무시) SKIP_WORDS 중 하나일 때만 — PC 쪽 health_read.py 의 SKIP_WORDS 와 같은 목록(한쪽만 고치지 말 것).
 *
 * v9.38(O-0617) 공복혈당·체중 「측정 안 함」
 *   두 칸 아래에 점선 칩 「측정 안 함」(끼니 「안 먹음」·운동 「안 함」과 같은 모양). 누르면 그날 그 칸은 「일부러 측정하지 않음」 = 적은 칸이다(9칸 세기 · 체크 · 케이 한 줄 · 건강 알림(PC) 모두).
 *   숫자 칸은 숫자 컬럼이라 글자를 못 넣는다 → 서버에 새 글 칸 skips(예: 'fasting_glucose,weight') 하나만 둔다(health_upsert 도 같은 칸을 올림, 옛 앱이 이 키를 안 보내면 서버 값 유지).
 *   숫자와 「측정 안 함」은 한 칸에 같이 남지 않는다: 안 함을 켜면 숫자는 비워지고(다시 누르면 같은 화면에서는 그 숫자로 돌아감), 숫자를 넣거나 ＋/− 를 누르면 안 함은 풀린다.
 *   기록 보기 그래프는 숫자가 있는 날만 점을 찍는다(안 잰 날을 0 으로 그리지 않음). 날짜 줄에는 「혈당 측정 안 함」으로 보인다.
 *   스위치: MEASURE_SKIP_ON(false 면 칩만 숨김 · 이미 저장된 값의 읽기 규칙은 그대로). PC: health_reminder.py · health_read.py · chat_responder.py 가 같은 규칙(skips)으로 읽는다.
 *
 * v9.39(O-0623) 공복혈당 「채혈 / 리브레2」 방식 표시
 *   공복혈당 칸 제목 줄에 칩 두 개(채혈 · 리브레2). 서버 표는 그대로 — 기존 skips 글 칸에 이름표 glu:cgm / glu:blood 를 덧붙여 저장한다(SQL 없음).
 *   skips 글은 하나의 읽기·쓰기 도우미(skipParts / skipJoin)로만 만진다 — 체중 「측정 안 함」을 눌러도 glu: 이름표는 지워지지 않고, 혈당 「측정 안 함」을 켜면 glu: 가 지워진다.
 *   glu: 만 남은 skips 는 「일부러 안 잰」 뜻이 아니다(skipMark 는 칸 이름만 본다). 옛 기록(이름표 없음)은 구분 없이 둔다.
 *   기본값: 오늘 숫자를 처음 넣을 때 칩이 안 켜져 있으면 [가장 가까운 지난 기록의 방식 → 폰이 기억한 마지막 선택 → 리브레2] 로 자동 저장(지난 날짜 고치기는 자동 없음).
 *   스위치: GLUCOSE_SRC_ON(false 면 칩만 숨김 · 저장된 이름표는 그대로 두고 읽지 않음). PC: voice-memo-collector\glucose_src.OFF
 *
 * v9.64(O-0693) 「🎤 말로 기록」 — 입력 방법이 하나 더 생겼을 뿐, 저장 길은 이 파일의 setField → 저장 → 서버 한 길 그대로다.
 *   화면·말 해석은 health-voice.js. 이 파일에는 작은 「문」(HealthTab.voice: ctx · peek · apply · say · lastWeight)만 열었다.
 *   · peek(날짜): 그날 서버 행을 먼저 읽어 카드가 「이미 같음 / 다른 값 있음」을 가리게 한다(못 읽으면 오늘 것은 폰 기록과 견주고 이유를 밝힘, 지난 날짜는 막음).
 *   · apply(ops): 체크된 칸만 setNumber/setField/setMeasSkip 으로 적는다(숫자는 기존 규칙 그대로 — 처음 넣으면 혈당 방식 기본값 · 측정 안 함 풀림). 식단은 덧붙임이 기본.
 *     적기 전 값을 기억해 두어 8초 되돌리기를 준다. 새 음식은 foodBump 로 칩에 배운다(손으로 적을 때와 같음).
 *   스위치는 health-voice.js 맨 위 VOICE_ENTRY_ON — false 면 이 문을 아무도 부르지 않아 v9.63 과 똑같이 동작한다.
 *
 * app.js 연결: window 이벤트/버튼으로 화면을 열면 HealthTab.open() 이 렌더한다.
 *   HealthTab.init({toast}) 로 토스트만 주입받는다(결합 최소화). HealthTab.flush() = 밀린 칸 다시 올리기.
 * ==========================================================================*/
(function (global) {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  function cfg() { return (global.OfficeBridge && OfficeBridge.CONFIG) || null; }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  var _toast = function () {};

  /* ---------- 날짜 — 「오늘」은 한국 시간(KST, UTC+9) 기준 ----------
   * v9.3 까지는 기기 시간대의 날짜였다(한국에서는 같은 값). 건강 알림·케이(PC, 한국 시간)와 같은 날짜가 되도록
   * 기기 시간대가 달라도 한국 날짜로 센다. DAY_TZ_MIN 을 null 로 두면 예전처럼 기기 시간대를 따른다. */
  var DAY_TZ_MIN = 540;
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function tzMs(ms) { return (DAY_TZ_MIN === null ? -new Date(ms).getTimezoneOffset() : DAY_TZ_MIN) * 60000; }
  function dstrMs(ms) {                          // 그 순간의 날짜 'YYYY-MM-DD'
    var d = new Date(ms + tzMs(ms));
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }
  function todayStr() { return dstrMs(Date.now()); }
  function daysAgoStr(n) { return dstrMs(Date.now() - n * 86400000); }
  function msToMidnight() { var now = Date.now(); return 86400000 - ((now + tzMs(now)) % 86400000); }   // 다음 자정까지
  function dayNum(s) { var p = (s || '').split('-'); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000); }
  function fmtDayLabel(s) {
    // 'YYYY-MM-DD' → 'M월 D일 (요일)' + 오늘/어제 표시
    var p = (s || '').split('-'); if (p.length !== 3) return s;
    var wd = ['일', '월', '화', '수', '목', '금', '토'][new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay()];
    var diff = dayNum(todayStr()) - dayNum(s);
    var rel = diff === 0 ? ' · 오늘' : diff === 1 ? ' · 어제' : diff === 2 ? ' · 그제' : '';
    return (+p[1]) + '월 ' + (+p[2]) + '일 (' + wd + ')' + rel;
  }
  function fmtDayShort(s) { return fmtDayLabel(s).replace(/ · .*/, ''); }                 // 'M월 D일 (요일)'
  function fmtMD(s) { var p = (s || '').split('-'); return p.length === 3 ? (+p[1]) + '월 ' + (+p[2]) + '일' : s; }

  /* ---------- 상태 ---------- */
  var FIELDS = ['fasting_glucose', 'weight', 'sleep_hours', 'breakfast', 'lunch', 'dinner', 'snack', 'med_morning', 'med_evening', 'supplement', 'exercise', 'skips'];
  // 「N / 9 기록됨」에 세는 9칸 — 간식은 선택이라 세지 않는다.
  //   PC 쪽과 같은 9칸: health_reminder.py SLOTS(아침 4 + 저녁 3 + 밤 2) · chat_responder.py _HEALTH_MISS_SKIP=("snack",)
  var REQUIRED = FIELDS.filter(function (k) { return k !== 'snack' && k !== 'exercise' && k !== 'skips'; });   // v9.25: 운동도 선택 칸 — 9칸에 넣지 않는다
  var SHORT = { fasting_glucose: '혈당', weight: '체중', sleep_hours: '수면', breakfast: '아침', lunch: '점심', dinner: '저녁', snack: '간식',
                med_morning: '아침약', med_evening: '저녁약', supplement: '영양제', exercise: '운동', skips: '측정 안 함' };
  // v9.38(O-0617) 공복혈당·체중 「측정 안 함」 — 서버 칸 skips(글, 쉼표로 이은 칸 이름). 서버 SQL(skips_step1.sql) 적용 뒤에 배포한다.
  var MEASURE_SKIP_ON = true;
  var MEASURE_SKIP = '측정 안 함';
  var MEASURE_PH = '측정 안 함';           // 숫자 칸 안내 글(칩 이름과 같게)
  var SKIPPABLE = { fasting_glucose: 1, weight: 1 };
  // v9.39(O-0623) skips 글은 이 파서 하나로만 읽고 쓴다. 칸 이름(fasting_glucose·weight) · 혈당 방식 이름표(glu:cgm · glu:blood) · 그 밖의 이름표(그대로 보존)
  var GLUCOSE_SRC_ON = true;
  var GLU_SRC = { cgm: '리브레2', blood: '채혈' };
  var GLU_ORDER = ['blood', 'cgm'];            // 칩 순서
  var GLU_LAST_KEY = 'smart_health_glu_src';   // 폰이 기억하는 마지막 선택
  function skipParts(v) {
    var o = { skip: [], src: null, other: [] };
    (typeof v === 'string' ? v.split(',') : []).forEach(function (x) {
      x = x.trim(); if (!x) return;
      if (SKIPPABLE[x] === 1) { if (o.skip.indexOf(x) < 0) o.skip.push(x); }
      else if (x.indexOf('glu:') === 0 && GLU_SRC[x.slice(4)]) o.src = x.slice(4);
      else if (o.other.indexOf(x) < 0) o.other.push(x);
    });
    return o;
  }
  function skipJoin(o) { var a = o.skip.slice(); if (o.src) a.push('glu:' + o.src); a = a.concat(o.other); a.sort(); return a.join(',') || null; }
  function skipList(v) { return skipParts(v).skip; }
  function skipMark(r, k) { return !!r && SKIPPABLE[k] === 1 && skipList(r.skips).indexOf(k) >= 0; }
  function srcOf(r) { return (GLUCOSE_SRC_ON && r) ? skipParts(r.skips).src : null; }       // 'cgm' | 'blood' | null(구분 없음)
  function setSrc(r, v) { var p = skipParts(r.skips); p.src = v || null; return setField(r, 'skips', skipJoin(p)); }
  // v9.25(O-0588) 운동 섹션 스위치 — 사람이 켜고 끄는 값. 서버 SQL(exercise_tab_step1.sql) 적용 전에는 앱을 배포하지 않는다. false 면 섹션만 숨김(v9.24 모양).
  var EXERCISE_TAB_ON = true;
  var EXERCISE_BASE = ['런닝머신 30분', '런닝머신 1시간', '슬로우러닝', '가슴운동', '등운동', '어깨운동', '하체운동'];
  var EXERCISE_NONE = '안 함';
  // v9.5.1(O-0386) 끼니 「안 먹음」: 끼니 글 칸에 이 글자를 그대로 넣는다. 손으로 「안먹음」·「결식」처럼 적으신 것도 같은 뜻으로 읽는다.
  var SKIP = '안 먹음';
  var SKIP_WORDS = { '안먹음': 1, '안먹었음': 1, '안드심': 1, '결식': 1, '굶음': 1, '거름': 1 };
  var SKIP_MEALS = { breakfast: 1, lunch: 1, dinner: 1 };       // 간식은 해당 없음(선택 칸 — 「없음」 칩이 따로 있다)
  function isSkip(v) { return typeof v === 'string' && SKIP_WORDS[v.replace(/\s+/g, '')] === 1; }
  function skipOn(k, v) { return SKIP_MEALS[k] === 1 && isSkip(v); }
  var HIST_DAYS = 30;         // 「기록 보기」가 불러오는 범위 = 고칠 수 있는 범위(오늘 포함 30일)
  var GAP_DAYS = 7;           // 기록 보기에서 「통째로 빠진 날」도 줄로 보여 주는 범위(최근 7일). 0 이면 끔.
  /* v9.27 (기록 보기 간소화·전체 보기): 스위치 HIST_COMPACT. false 면 예전 화면(최근 30일 날짜 줄 전부, 그래프 30일 고정)으로 돌아간다.
   *  - 날짜 줄은 최근 RECENT_OPEN_DAYS 일만 펼치고, 그 앞은 달별로 접는다(달 머리줄에 체중 평균·범위·기록일수). 달을 눌러야 날짜가 펼쳐진다.
   *  - 30일보다 오래된 기록은 화면 표시용으로만 서버에서 받는다(읽기만 - 원본은 지우거나 합치지 않는다). 고칠 수 있는 범위는 그대로 30일.
   *  - 그래프 기간 칩(30일·3개월·1년·전체). 점이 많으면 주간(→월간) 평균으로 줄여 그린다. */
  var HIST_COMPACT = true;
  /* 2026-10-26 (건강 탭 케이 고정 칸) 스위치 HEALTH_K_TOP. 'off' 면 예전 머리줄(날짜 줄 오른쪽의 작은 케이)로 돌아간다.
   *  - 케이를 「오늘 기록 · 기록 보기」 탭 바로 아래 고정 칸에 크게(칸 높이는 CSS 만으로 잡혀 그림·영상이 늦어도 아래 칸이 밀리지 않는다).
   *    그림(정지 이미지)은 영상 유무와 관계없이 항상 그 칸에 있고, 영상은 같은 칸 위에 얹혔다가 걷힌다.
   *  - 그 칸은 화면을 다시 그려도(서버 값 맞춤 등) 다시 만들지 않는다 — 날짜·저장 표시·한 줄만 바뀐다. */
  var HEALTH_K_TOP = 'on';
  var RECENT_OPEN_DAYS = 14;
  var CHART_SPANS = [{ k: 30, t: '30일' }, { k: 90, t: '3개월' }, { k: 365, t: '1년' }, { k: 0, t: '전체' }];
  var chartSpan = 30;         // 이번에 연 화면의 그래프 기간(0=전체)
  var monthOpen = {};         // 펼친 달 {'2026-09': 1}
  var archRows = [], archAt = 0, archBusy = false, archFail = false;   // 30일보다 오래된 행(화면 표시용, 최신순)
  var rec = null;             // 지금 입력 화면에 떠 있는 날짜의 기록(오늘 또는 고치는 중인 지난 날짜)
  var mode = 'today';         // 'today' | 'past'
  var openMeals = {};         // 이번에 연 화면에서 펼쳐 둔 끼니(다시 그려도 접히지 않게)

  /* ---------- v9.98(O-0854 1번) 건강 화면 줄이기 ----------
   * HEALTH_FOLD = 'on' : 오늘 기록 화면에서 「지금 시간대의 아직 안 적은 끼니」만 펼치고 나머지는 한 줄로 접는다(눌러서 펼침 · 「모두 펼치기」).
   *                      'off' = 예전 모양(안 적은 끼니는 전부 펼침). 지난 날짜를 고치는 중에는 이 스위치와 관계없이 예전처럼 전부 펼친다.
   * HEALTH_YDAY_COPY = 'on' : 접힌·펼친 끼니에 [어제와 같게]. 'off' = 이 단추만 끔. (HEALTH_FOLD 가 'off' 면 이 단추도 함께 나오지 않는다 — 의도한 동작)
   * 시간대(한국 시각, 자정을 넘기지 않는다 — 앱의 「오늘」이 자정에 바뀌므로): 00~11시 아침 · 11~16시 점심 · 16~21시 저녁 · 21~24시 밤(간식)
   * [어제와 같게] 규칙(바꾸지 말 것):
   *   복사하는 것 = 그 끼니의 음식 글 칸 하나뿐(아침·점심·저녁·간식 중 눌린 끼니만).
   *   복사하지 않는 것 = 공복혈당·체중·수면 · 혈당 방식 · 「측정 안 함」 · 복약·영양제 · 운동 · 「안 먹음」 · 「없음」(그날 사실을 대신 적는 셈이라 단추를 숨긴다).
   *   이미 적힌 끼니에는 단추가 없다(덮어쓰기 없음). 어제 기록을 못 구하면(서버 못 불러옴 + 폰에도 없음) 단추를 숨긴다 — 없는 기록을 빈 기록처럼 보이지 않게.
   *   복사된 글도 평소와 같은 저장 길(setField → scheduleSave)을 탄다. 음식 빈도 학습(foodBump)은 올리지 않는다. */
  var HEALTH_FOLD = 'on';
  var HEALTH_YDAY_COPY = 'on';
  var SLOT_START_H = [0, 11, 16, 21];
  var SLOT_OF = { breakfast: 0, lunch: 1, dinner: 2, snack: 3 };
  var SLOT_FROM = ['', '11시부터', '16시부터', '21시부터'];
  var YDAY_UNDO_MS = 6000;
  var ydayNote = null;        // {k, date, v, until} — 방금 [어제와 같게]로 적은 끼니(되돌리기 표시용)
  var ydayNoteT = null;
  var foldAnim = {};          // 방금 접거나 펼친 끼니 — 그 한 번만 살짝 움직인다(다시 그릴 때마다 움직이지 않게)
  function animCls(k) { if (!foldAnim[k]) return ''; delete foldAnim[k]; return calmNow() ? '' : ' hfold-in'; }
  function kstHour() { var n = Date.now(); return Math.floor(((n + tzMs(n)) % 86400000) / 3600000); }
  function slotNow() {        // 지금 시간대 번호 0..3
    var h = kstHour(), i = 0;
    for (var j = 0; j < SLOT_START_H.length; j++) if (h >= SLOT_START_H[j]) i = j;
    return i;
  }
  function foldMode() { return HEALTH_FOLD === 'on' && mode === 'today'; }
  // 접어 둘 끼니인가(안 적었고, 지금 시간대가 아니고, 사용자가 펼치지 않았음). 운동은 선택 칸이라 안 적었으면 늘 한 줄.
  function mealFolded(k) {
    if (!foldMode() || !rec || isSet(rec[k]) || openMeals[k]) return false;
    if (k === 'exercise') return true;
    return SLOT_OF[k] !== slotNow();
  }
  var YDAY_LABEL = { breakfast: '아침', lunch: '점심', dinner: '저녁', snack: '간식' };
  // 어제 그 끼니의 음식 글(복사할 수 있는 것만). 없으면 ''.
  function ydayFood(k) {
    if (HEALTH_YDAY_COPY !== 'on' || !foldMode() || !rec || !(k in SLOT_OF)) return '';
    if (isSet(rec[k]) || SLOT_OF[k] > slotNow()) return '';          // 이미 적었거나 아직 오지 않은 시간대
    var y = daysAgoStr(1), row = findRow(y) || loadLocal(y, false);
    var v = row ? row[k] : null;
    if (typeof v !== 'string') return '';
    v = v.trim();
    if (!v || isSkip(v) || v === noneOf(k)) return '';              // 「안 먹음」·「없음」은 복사하지 않는다
    return v;
  }
  var skipPrev = {};          // v9.5.1: 이번에 연 화면에서 「안 먹음」을 누르기 직전의 식단 글(잘못 눌렀을 때 다시 누르면 그대로 돌아오게)
  var rangeRows = [];         // 서버에서 받은 최근 30일 행(최신순) — 기록 보기 · ＋/− 시작값 · 지난 날짜 열기에 함께 쓴다
  var saveTimer = null, saveTimerDate = null;
  var inited = false;

  function blankRecord(dateStr) {
    var r = { log_date: dateStr, _v: 2, _dirty: {} };
    FIELDS.forEach(function (k) { r[k] = null; });
    return r;
  }
  function isSet(v) { return !(v === null || v === undefined || v === ''); }
  function norm(v) { return isSet(v) ? v : null; }
  // 「측정 안 함」: 숫자가 없을 때만 인정(둘이 같이 남은 옛 값은 숫자가 이긴다). 「적은 칸」 = 값이 있거나 일부러 안 잰 칸.
  function isMeasSkipped(r, k) { return skipMark(r, k) && !isSet(r[k]); }
  function isDone(r, k) { return isSet(r[k]) || isMeasSkipped(r, k); }
  // 같은 값인가 — 숫자는 서버가 문자열/소수로 돌려줘도 같게 본다(71.3 vs "71.30").
  function eq(a, b) {
    a = norm(a); b = norm(b);
    if (a === null || b === null) return a === b;
    if (typeof a === 'boolean' || typeof b === 'boolean') return a === b;
    var na = +a, nb = +b;
    if (typeof a === 'number' || typeof b === 'number') return !isNaN(na) && !isNaN(nb) && Math.abs(na - nb) < 1e-6;
    return String(a) === String(b);
  }
  function recordedCount() {
    var n = 0; REQUIRED.forEach(function (k) { if (isDone(rec, k)) n++; }); return n;
  }
  function dirtyKeys(r, all) {                    // 아직 서버에 안 올라간 칸. all=false 면 화면에 보여 줄 것만(옛 캐시 확인용은 제외)
    var d = (r && r._dirty) || {};
    return FIELDS.filter(function (k) { return d[k] && (all || !d[k].q); });
  }

  /* ---------- localStorage: 날짜별 기록(+안 올라간 칸 표시) · 밀린 날짜 목록 · 음식 프리셋 학습 ---------- */
  function cacheKey(dateStr) { return 'smart_health_day_' + dateStr; }
  // 저장된 그날 기록을 읽는다. v9.3 이하가 쓴 옛 모양(_v 없음)은 「오늘」일 때만 넘겨받는다:
  //   적혀 있는 칸을 '확인 필요'(q)로 표시해 두면 서버와 맞춰 볼 때 — 서버에 없으면 올리고, 서버에 다른 값이 있으면 서버 값을 따른다.
  function loadLocal(dateStr, allowLegacy) {
    var o = null;
    try { var s = localStorage.getItem(cacheKey(dateStr)); o = s ? JSON.parse(s) : null; } catch (e) { o = null; }
    if (!o || o.log_date !== dateStr) return null;
    if (o._v !== 2) {
      if (!allowLegacy) return null;
      o._v = 2; o._dirty = {};
      FIELDS.forEach(function (k) { if (isSet(o[k])) o._dirty[k] = { t: 0, base: null, q: 1 }; });
    }
    if (!o._dirty || typeof o._dirty !== 'object') o._dirty = {};
    FIELDS.forEach(function (k) { if (!(k in o)) o[k] = null; });
    return o;
  }
  var PEND_KEY = 'smart_health_pending';
  function pendList() { try { var a = JSON.parse(localStorage.getItem(PEND_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function pendSet(dateStr, on) {
    var a = pendList(), i = a.indexOf(dateStr);
    if (on && i < 0) a.push(dateStr); else if (!on && i >= 0) a.splice(i, 1); else return;
    try { localStorage.setItem(PEND_KEY, JSON.stringify(a)); } catch (e) {}
  }
  // 기록을 폰에 적어 둔다. 안 올라간 칸이 있으면 「밀린 날짜」 목록에 올리고, 없으면 내린다.
  //   지난 날짜는 다 올라간 뒤엔 폰 사본을 지운다(서버가 기준 — 옛 사본이 남아 다음에 잘못 쓰이지 않게). 오늘 것은 빨리 그리려고 남긴다.
  function persist(r) {
    if (!r) return;
    var dirty = dirtyKeys(r, true).length > 0;
    try {
      if (!dirty && r.log_date !== todayStr()) localStorage.removeItem(cacheKey(r.log_date));
      else localStorage.setItem(cacheKey(r.log_date), JSON.stringify(r));
    } catch (e) {}
    pendSet(r.log_date, dirty);
  }

  // 칩 묶음 설정표(식단·운동이 같은 코드를 쓴다): 기본 칩 · 폰에 적어 두는 학습 저장 키
  var BASE_FOODS = ['양배추', '현미밥', '계란', '두부', '닭가슴살', '김치', '나물', '생선', '샐러드', '사과', '견과류', '우유', '블랙커피'];
  var FOODS_KEY = 'smart_health_foods';
  var CHIPSETS = {
    meal: { base: BASE_FOODS, key: FOODS_KEY },
    exercise: { base: EXERCISE_BASE, key: 'smart_health_exercises' }
  };
  function setOf(k) { return k === 'exercise' ? CHIPSETS.exercise : CHIPSETS.meal; }
  // 한 칸에서 「이 칸 전체를 대신하는」 배타 칩: 간식 「없음」, 운동 「안 함」
  function noneOf(k) { return k === 'snack' ? '없음' : k === 'exercise' ? EXERCISE_NONE : null; }
  function foodsGet(k) { try { return JSON.parse(localStorage.getItem(setOf(k).key) || '{}') || {}; } catch (e) { return {}; } }
  function foodsPut(k, m) { try { localStorage.setItem(setOf(k).key, JSON.stringify(m)); } catch (e) {} }
  function foodBump(k, name) {
    name = (name || '').trim(); if (!name) return;
    var m = foodsGet(k); m[name] = (m[name] || 0) + 1; foodsPut(k, m);
  }
  // 표시용 프리셋: 기본 + 학습분 합쳐 빈도순(자주 고른 게 위). 상한 24개.
  function presetFoods(k) {
    var counts = foodsGet(k), order = {}, base = setOf(k).base;
    base.forEach(function (f, i) { order[f] = i; if (!(f in counts)) counts[f] = 0; });
    var arr = Object.keys(counts).filter(function (f) { return !isSkip(f); });   // 「안 먹음」은 음식이 아니다(옛 버전에서 직접 입력으로 배웠어도 칩으로 내놓지 않는다)
    arr.sort(function (a, b) {
      if ((counts[b] || 0) !== (counts[a] || 0)) return (counts[b] || 0) - (counts[a] || 0);
      var oa = (a in order) ? order[a] : 999, ob = (b in order) ? order[b] : 999;
      if (oa !== ob) return oa - ob;
      return a < b ? -1 : 1;
    });
    return arr.slice(0, 24);
  }
  function mealTokens(v) {
    return (v || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  }

  /* ---------- ＋/− 시작값: 그 칸의 가장 최근 기록값(편집 중인 날짜보다 앞선 날) ---------- */
  // 서버에서 받은 최근 30일 행에서 찾고, 아직 못 받았으면(끊김·막 열었을 때) 지난번에 적어 둔 값을 쓴다. 없으면 null → 예전 고정값.
  var LAST_KEY = 'smart_health_last';
  function lastGet() { try { return JSON.parse(localStorage.getItem(LAST_KEY) || '{}') || {}; } catch (e) { return {}; } }
  function lastBefore(k, dateStr) {
    for (var i = 0; i < rangeRows.length; i++) {
      var r = rangeRows[i];
      if (r && r.log_date < dateStr && isSet(r[k]) && !isNaN(+r[k])) return { v: +r[k], d: r.log_date, s: k === 'fasting_glucose' ? srcOf(r) : null };
    }
    var m = lastGet()[k];
    if (m && m.d && m.d < dateStr && isSet(m.v) && !isNaN(+m.v)) return { v: +m.v, d: m.d };
    return null;
  }
  function lastRemember() {                       // 오늘 기준 「지난 기록」을 폰에 적어 둔다(다음에 끊긴 채 열어도 시작값이 맞게)
    var t = todayStr(), m = {};
    ['fasting_glucose', 'weight'].forEach(function (k) {
      for (var i = 0; i < rangeRows.length; i++) {
        var r = rangeRows[i];
        if (r && r.log_date < t && isSet(r[k]) && !isNaN(+r[k])) { m[k] = { v: +r[k], d: r.log_date }; break; }
      }
    });
    if (m.fasting_glucose || m.weight) { try { localStorage.setItem(LAST_KEY, JSON.stringify(m)); } catch (e) {} }
  }
  function defaultFor(k) {                        // 지난 기록이 하나도 없을 때의 시작점(예전 그대로)
    if (k === 'fasting_glucose') return 100;
    if (k === 'weight') return 70;
    return 0;
  }
  function startFor(k, dateStr) { var l = lastBefore(k, dateStr || rec.log_date); return l ? l.v : defaultFor(k); }
  function lastHint(k) {
    var l = lastBefore(k, rec.log_date); if (!l) return '';
    return '지난 기록 ' + (k === 'fasting_glucose' ? Math.round(l.v) + (l.s ? ' · ' + GLU_SRC[l.s] : '') : Math.round(l.v * 10) / 10);
  }

  /* ---------- 수면시간: 소수(시간) ↔ 시/분 변환 ---------- */
  // 저장 컬럼(sleep_hours)은 그대로 소수 시간. 7시간30분 → 7.5, 7시간20분 → 7.333.
  // 과거에 소수로 저장된 값도 그대로 시/분으로 풀어서 보여준다(하위호환, 데이터 안 건드림).
  function hoursToHM(v) {
    if (v === null || v === undefined || v === '' || isNaN(+v)) return null;
    var h = Math.floor(+v + 1e-9);
    var m = Math.round((+v - h) * 60);
    if (m >= 60) { h += 1; m -= 60; }
    if (h < 0) h = 0;
    return { h: h, m: m };
  }
  function hmToHours(h, m) {
    h = parseInt(h, 10) || 0; m = parseInt(m, 10) || 0;
    return Math.round((h + m / 60) * 1000) / 1000;   // 소수 3자리 반올림(부동소수 잡음 제거)
  }
  function fmtSleep(v) {
    var hm = hoursToHM(v); if (!hm) return '';
    if (hm.h === 0 && hm.m === 0) return '0분';
    if (hm.m === 0) return hm.h + '시간';
    if (hm.h === 0) return hm.m + '분';
    return hm.h + '시간 ' + hm.m + '분';
  }

  /* ---------- 네트워크(Supabase, 연동 암호 게이트 RPC — v7.5 O-0130) ---------- */
  function syncPass() { try { return localStorage.getItem('smart_sync_pass') || ''; } catch (e) { return ''; } }
  function healthShown() { var v = $('healthView'); return !!(v && v.style.display !== 'none' && v.offsetParent !== null); }
  var gateShownAt = 0;
  function needPass(msg, force) {                // 암호 없음/틀림 → 앱의 연동 암호 창(너무 자주 띄우지 않게 20초 간격)
    if (!force && Date.now() - gateShownAt < 20000) return;
    gateShownAt = Date.now();
    try { if (global.SmartHome && SmartHome.needPass) SmartHome.needPass(msg); } catch (e) {}
  }
  /* 폰 시계 ↔ 서버 시계 차이(skewMs = 서버 − 폰). 「같은 칸을 두 기기가 고쳤을 때 더 나중 쪽」을 가릴 때
   *   내 고친 시각(폰 시계)을 서버 시계로 옮겨 비교한다 → 폰 시계가 몇 분 틀려도 판정이 어긋나지 않는다.
   *   ① 건강 조회·저장 응답의 Date 머리글(올 때마다 새로 잼) ② 그 머리글을 못 읽는 환경이면 읽음 기준 조회(get_chat_read)의 server_now 로 한 번.
   *   둘 다 안 되면 0(= 예전처럼 폰 시계 그대로). */
  var skewMs = 0, skewKnown = false, skewTried = false;
  function noteServerClock(resp, t0) {
    try {
      var h = resp && resp.headers && resp.headers.get('Date'); if (!h) return;
      var s = Date.parse(h); if (isNaN(s)) return;
      skewMs = (s + 500) - (t0 + Date.now()) / 2;   // Date 머리글은 초 단위(버림)라 0.5초를 더하고, 보낸 때와 받은 때의 가운데와 비교
      skewKnown = true;
    } catch (e) {}
  }
  function clockReady() {
    if (skewKnown || skewTried) return Promise.resolve();
    var OB = global.OfficeBridge, pass = syncPass();
    if (!(OB && OB.getChatRead) || !pass) return Promise.resolve();
    skewTried = true;
    var t0 = Date.now();
    return OB.getChatRead(pass).then(function (d) {
      var s = d && d.server_now ? Date.parse(d.server_now) : NaN;
      if (!isNaN(s)) { skewMs = s - (t0 + Date.now()) / 2; skewKnown = true; }
    }, function (e) { if (!(e && (e.notready || e.badpass))) skewTried = false; });   // 끊김이면 다음에 다시 해 본다
  }
  // quiet=true: 건강 화면 밖에서 밀린 칸을 조용히 다시 올릴 때 — 암호 창을 띄우지 않는다(다른 일 하시는 중에 끼어들지 않게).
  function rpc(name, body, quiet) {
    var c = cfg(); if (!c) return Promise.reject(new Error('NO_CONFIG'));
    var pass = syncPass();
    if (!pass) {
      if (!quiet) needPass('건강 기록을 저장·조회하려면 PC 연동 암호를 입력해 주십시오.');
      var e0 = new Error('NO_PASS'); e0.badpass = true; return Promise.reject(e0);
    }
    body.p_pass = pass;
    var t0 = Date.now();
    return fetch(c.url + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: { 'apikey': c.key, 'Authorization': 'Bearer ' + c.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) {
      noteServerClock(r, t0);
      if (r.status === 400 || r.status === 401 || r.status === 403) {
        if (!quiet) needPass('연동 암호가 맞지 않아 건강 기록을 저장·조회하지 못했습니다. 다시 입력해 주십시오.');
        var e = new Error('BAD_PASSCODE'); e.badpass = true; throw e;
      }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }
  // 조회: 실패하면 거절(reject)한다 — 「못 불러옴」과 「기록 없음」을 구분해야 덮어쓰기 사고가 없다.
  function listRange(fromStr, toStr, quiet) {
    return rpc('health_list', { p_from: fromStr, p_to: toStr }, quiet)
      .then(function (rows) { if (!Array.isArray(rows)) throw new Error('BAD_SHAPE'); return rows; })
      .then(function (rows) { return clockReady().then(function () { return rows; }); });   // 서버 값과 맞추기 전에 시계 차이를 알아 둔다
  }
  function listOne(dateStr, quiet) {
    return listRange(dateStr, dateStr, quiet).then(function (rows) { return rows[0] || null; });
  }
  function findRow(dateStr) {
    for (var i = 0; i < rangeRows.length; i++) if (rangeRows[i] && rangeRows[i].log_date === dateStr) return rangeRows[i];
    return null;
  }
  function putRow(row) {                          // 받은 한 날 행을 최근 30일 사본에 끼워 넣는다
    if (!row || !row.log_date) return;
    for (var i = 0; i < rangeRows.length; i++) if (rangeRows[i].log_date === row.log_date) { rangeRows[i] = row; return; }
    rangeRows.push(row);
    rangeRows.sort(function (a, b) { return a.log_date < b.log_date ? 1 : -1; });
  }

  /* ---------- 서버 값과 맞추기(칸 단위) ----------
   * r 의 각 칸을 서버의 그날 행(row, 없으면 null)과 맞춘다.
   *  · 내가 고치지 않은 칸        → 서버 값을 그대로 따른다(다른 기기가 고친 것이 보이고, 내 옛 값으로 덮지 않는다).
   *  · 내가 고친 칸(_dirty)       → ① 서버에 이미 같은 값이면 끝 ② 서버 값이 「내가 고치기 전에 알던 값(base)」 그대로면 내 값을 올린다
   *                                  ③ 서버 값이 그 사이 바뀌었으면(다른 기기가 고침) 더 나중 쪽: 내 고친 시각(t, 서버 시계로 옮긴 값) > 서버 행 updated_at 이면 내 값,
   *                                     아니면 서버 값을 따르고 내 값은 내려놓는다(lost 로 돌려줘 화면에 알린다).
   * 반환 {changed: 화면 값이 바뀜, push: 올릴 칸들, lost: [{k, mine, theirs}]} */
  function applyServer(r, row) {
    var srvT = row && row.updated_at ? Date.parse(row.updated_at) : 0;
    if (isNaN(srvT)) srvT = 0;
    var d = r._dirty || (r._dirty = {}), out = { changed: false, push: [], lost: [] };
    FIELDS.forEach(function (k) {
      if (k === 'skips' && row && !('skips' in row)) return;       // 서버에 skips 칸이 아직 없다(SQL 적용 전) — 폰에 있는 값을 서버의 「없음」으로 덮지 않는다
      var sv = row ? norm(row[k]) : null, e = d[k];
      if (!e) { if (!eq(r[k], sv)) { r[k] = sv; out.changed = true; } return; }
      if (eq(r[k], sv)) { delete d[k]; return; }
      if (eq(e.base, sv) || !(srvT > e.t + (e.q ? 0 : skewMs))) { out.push.push(k); return; }
      if (!e.q) out.lost.push({ k: k, mine: r[k], theirs: sv });
      r[k] = sv; delete d[k]; out.changed = true;
    });
    return out;
  }
  function fmtVal(k, v) {
    if (k === 'skips') {
      var p = skipParts(v), bits = [];
      if (p.skip.length) bits.push(p.skip.map(function (x) { return SHORT[x]; }).join('·') + ' 측정 안 함');
      if (p.src) bits.push('혈당 ' + GLU_SRC[p.src]);
      return bits.length ? bits.join(' · ') : '비움';
    }
    if (!isSet(v)) return '비움';
    if (k === 'sleep_hours') return fmtSleep(+v);
    if (typeof v === 'boolean') return v ? '복용함' : '미복용';
    return String(v);
  }
  function tellLost(lost, dateStr) {
    if (!lost || !lost.length) return;
    var s = lost.map(function (x) { return (x.k === 'skips' ? '' : SHORT[x.k] + ' ') + fmtVal(x.k, x.theirs); }).join(' · ');
    _toast('다른 기기에서 더 나중에 고친 값으로 맞췄습니다 (' + (dateStr === todayStr() ? '' : fmtMD(dateStr) + ' ') + s + ')');
  }

  /* ---------- 올리기(읽고 → 합치고 → 통째로 올림). 한 번에 한 날짜씩 차례로 ---------- */
  var chain = Promise.resolve(), queued = {}, busyDate = null;
  var retryTimer = null, retryMs = 0, lastFail = '';   // lastFail: '' | 'net' | 'pass'
  // v9.4: 마지막 실패가 「연결 끊김」이었나(요청이 아예 나가지 못함). 서버가 오류로 답한 경우는 false — 케이가 「연결이 끊겨」라고 말해도 되는지 가리는 데만 쓴다(다시 올리는 규칙과 무관).
  var lastCut = false;
  function isCut(e) { return !(e && (e.badpass || /^(HTTP \d|UPSERT_FALSE|NO_CONFIG)/.test(String(e.message || '')))); }
  function failKind(e) { var bp = !!(e && e.badpass); lastCut = !bp && isCut(e); return bp ? 'pass' : 'net'; }
  function syncDate(dateStr) {
    if (queued[dateStr]) return queued[dateStr];
    var p = chain.then(function () { delete queued[dateStr]; return doSync(dateStr); });
    queued[dateStr] = p;
    chain = p.then(function () {}, function () {});
    return p;
  }
  // 결과: 'ok'(다 올라감) | 'pending'(아직 남음 — 끊김 등) | 'nopass'(연동 암호 필요)
  function doSync(dateStr) {
    var loaded = null;
    // 그 날짜의 「살아 있는」 기록: 화면에 떠 있으면 그것, 아니면 폰에 적어 둔 것(올리는 사이 화면이 그 날짜로 바뀌어도 한 벌만 고친다)
    function pick() {
      if (rec && rec.log_date === dateStr) return rec;
      return loaded || (loaded = loadLocal(dateStr, dateStr === todayStr()));
    }
    var r = pick();
    if (!r) { pendSet(dateStr, false); return Promise.resolve('ok'); }
    if (!dirtyKeys(r, true).length) { persist(r); return Promise.resolve('ok'); }
    var quiet = !(r === rec && healthShown());
    busyDate = dateStr; if (r === rec) paintState();
    return listOne(dateStr, quiet).then(function (row) {
      putRow(row);
      r = pick();
      var res = applyServer(r, row), snap = {};
      res.push.forEach(function (k) { snap[k] = r._dirty[k].t; });
      persist(r);
      if (res.changed && rec === r) softRender();
      tellLost(res.lost, dateStr);
      if (!res.push.length) return 'ok';
      var body = { log_date: dateStr };            // 그날의 10칸을 전부 싣는다(통째 덮어쓰기라 빠뜨린 칸은 비워진다)
      FIELDS.forEach(function (k) { body[k] = isSet(r[k]) ? r[k] : null; });
      return rpc('health_upsert', { p_row: body }, quiet).then(function (ok) {
        if (ok !== true) throw new Error('UPSERT_FALSE');
        r = pick();
        res.push.forEach(function (k) {
          var e = r._dirty && r._dirty[k]; if (!e) return;
          if (e.t === snap[k]) delete r._dirty[k];      // 올리는 사이에 또 고치지 않았으면 끝
          else e.base = body[k];                         // 또 고쳤으면 그 칸은 다음 회차에 다시 올린다
        });
        var up = { log_date: dateStr, updated_at: new Date(Date.now() + skewMs).toISOString() };   // 서버가 방금 매긴 시각(어림)
        FIELDS.forEach(function (k) { up[k] = body[k]; });
        putRow(up);
        persist(r);
        return dirtyKeys(r, true).length ? 'pending' : 'ok';
      });
    }).then(function (st) {
      busyDate = null; if (st === 'ok') lastFail = '';
      if (rec && rec.log_date === dateStr) paintState();
      return st;
    }, function (e) {
      busyDate = null; lastFail = failKind(e);
      if (rec && rec.log_date === dateStr) paintState();
      return (e && e.badpass) ? 'nopass' : 'pending';
    });
  }
  // 밀린 날짜 전부 다시 올리기. 남은 것이 있으면 짧은 간격(5초 → 15초 → 45초 → 60초)으로 다시 해 본다(화면이 보일 때만).
  var flushing = null;
  function flush() {
    if (flushing) return flushing;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    var dates = pendList();
    if (!dates.length) { retryMs = 0; return Promise.resolve(); }
    flushing = Promise.all(dates.map(syncDate)).then(function (sts) {
      flushing = null;
      var left = sts.some(function (s) { return s === 'pending'; });
      if (!left) { retryMs = 0; return; }
      retryMs = retryMs ? Math.min(retryMs * 3, 60000) : 5000;
      if (retryTimer) clearTimeout(retryTimer);
      if (!document.hidden) retryTimer = setTimeout(flush, retryMs);
    }, function () { flushing = null; });
    return flushing;
  }
  function wake() { retryMs = 0; flush(); }      // 연결이 돌아왔거나 앱으로 돌아옴 → 곧바로 다시

  function flushSaveTimer() {                     // 기다리던 저장(0.5초)을 지금 보낸다 — 날짜를 바꾸기 직전 등
    if (!saveTimer) return;
    clearTimeout(saveTimer); saveTimer = null;
    var d = saveTimerDate; saveTimerDate = null;
    if (d) syncDate(d).then(function (st) { if (st === 'pending') flush(); });
  }
  // r = 값이 바뀐 기록(그 날짜로 저장된다). 화면에 떠 있는 기록이 아닐 수도 있다(화면을 넘기는 순간 확정된 값 — bindToday 참고).
  function scheduleSave(r) {
    persist(r);
    if (r === rec) paintState('saving');
    if (saveTimer && saveTimerDate && saveTimerDate !== r.log_date) flushSaveTimer();
    if (saveTimer) clearTimeout(saveTimer);
    saveTimerDate = r.log_date;
    saveTimer = setTimeout(function () {
      var d = saveTimerDate; saveTimer = null; saveTimerDate = null;
      syncDate(d).then(function (st) { if (st === 'pending') flush(); });
    }, 500);
  }
  // 기록 r 의 한 칸을 바꾼다 = 「이 기기에서 고친 칸」으로 표시(고친 시각 + 고치기 전에 알던 서버 값). 원래 값으로 되돌리면 표시를 뗀다.
  function setField(r, k, v) {
    v = norm(v);
    if (eq(r[k], v)) return false;
    var d = r._dirty || (r._dirty = {}), e = d[k];
    if (e && !e.q && eq(e.base, v)) delete d[k];
    else d[k] = { t: Date.now(), base: (e && !e.q) ? e.base : norm(r[k]) };
    r[k] = v;
    return true;
  }
  // v9.38 「측정 안 함」 켜고 끄기(skips 칸만 바꾼다 · 숫자 칸은 부르는 쪽이 정리)
  function setMeasSkip(r, k, on) {
    var p = skipParts(r.skips);                     // 하나의 파서 — 다른 이름표(혈당 방식 등)는 그대로 둔다
    p.skip = p.skip.filter(function (x) { return x !== k; });
    if (on) { p.skip.push(k); if (k === 'fasting_glucose') p.src = null; }      // 혈당을 안 쟀다면 재는 방식도 없다
    return setField(r, 'skips', skipJoin(p));
  }
  // v9.39 오늘 숫자를 처음 넣을 때 쓸 방식: 가장 가까운 지난 기록의 방식 → 폰이 기억한 마지막 선택 → 리브레2
  function defaultSrc(dateStr) {
    for (var i = 0; i < rangeRows.length; i++) {
      var r = rangeRows[i], s = r && r.log_date < dateStr ? skipParts(r.skips).src : null;
      if (s) return s;
    }
    var m = ''; try { m = localStorage.getItem(GLU_LAST_KEY) || ''; } catch (e) {}
    return GLU_SRC[m] ? m : 'cgm';
  }
  function rememberSrc(s) { try { if (s) localStorage.setItem(GLU_LAST_KEY, s); } catch (e) {} }
  var srcNote = null;                              // 방식이 저장된 뒤 한 번 보이는 「저장됨 · 리브레2」 {d, s, until}
  // 숫자를 넣는 모든 길(직접 입력 · ＋/−)이 지나는 곳: 숫자가 들어가면 그 칸의 「측정 안 함」은 저절로 풀린다.
  function setNumber(r, k, nv) {
    var prev = r[k], ch = setField(r, k, nv);
    if (isSet(r[k]) && skipMark(r, k)) { setMeasSkip(r, k, false); ch = true; }
    if (k === 'fasting_glucose' && GLUCOSE_SRC_ON) {
      var had = skipParts(r.skips).src;
      if (!isSet(r[k]) && isSet(prev) && had) { setSrc(r, null); ch = true; }                 // 숫자를 지우면 방식도 같이 비운다
      else if (isSet(r[k]) && !isSet(prev) && !had && r.log_date === todayStr()) {              // 오늘 숫자를 처음 넣는 순간에만 기본 방식을 저장한다
        var s = defaultSrc(r.log_date); setSrc(r, s); srcNote = { d: r.log_date, s: s, until: 0 }; ch = true;
      }
    }
    return ch;
  }

  /* ---------- v9.4 케이 한마디(머리줄) + 9칸을 다 채운 순간의 반응 ----------
   * 머리줄의 케이는 늘 작게 접힌 모습(머리 + 한 줄)이다 — 화면 길이·약 칸 위치는 예전(「N / 9 기록됨」 줄)과 같다.
   * 한 줄은 이 화면이 가진 값(9칸 중 채워진 수 · 비어 있는 칸 이름)으로만 만든다. 수치의 높고 낮음은 말하지 않는다.
   * 「오늘 기록」에서 대표님이 방금 누른 것으로 9칸이 다 찼을 때만(서버에서 받아 온 값으로 찬 것은 아님) 웃는 케이가 크게 한마디 한다 — 하루 한 번, 4초.
   *   화면 아래쪽에 떠 있기만 한다(누르는 곳 아님 · 뒤 화면 누르기를 막지 않음 · 화면을 밀어내지 않음 — 누르던 칸이 움직이지 않게). */
  var SAY_ORDER = ['fasting_glucose', 'weight', 'sleep_hours', 'med_morning', 'med_evening', 'supplement', 'breakfast', 'lunch', 'dinner'];   // 화면에 놓인 순서
  var CHEER_KEY = 'smart_health_cheer', CHEER_MS = 4000;
  var lastCount = -1, cheerT = null, cheerOn = false;
  function sayText() {
    var N = REQUIRED.length;
    var miss = SAY_ORDER.filter(function (k) { return REQUIRED.indexOf(k) >= 0 && !isDone(rec, k); }).map(function (k) { return SHORT[k]; });
    var n = N - miss.length;
    if (mode === 'past') return miss.length ? N + '칸 중 ' + n + '칸 적혀 있습니다' : N + '칸 다 적혀 있습니다';
    if (!miss.length) return '오늘 ' + N + '칸 다 적혀 있습니다';
    return N + '칸 중 ' + n + '칸 · ' + (miss.length === 1 ? miss[0] + '만 남았습니다' : miss[0] + ' 등 ' + miss.length + '칸 남았습니다');
  }
  // user=true: 대표님이 방금 누른 변화(→ 9칸이 막 찼으면 반응). false: 화면을 그리거나 서버 값을 받아 온 것.
  function paintSay(user) {
    var sc = $('kscHealth'); if (!sc || !rec) return;
    var n = recordedCount(), t = sayText();
    if (global.KScene) global.KScene.set(sc, cheerOn ? 'idle' : 'clip', t, { quiet: true });      // 빨리 쓰는 화면 — 등장·글자 찍힘 없이 바로
    else { var pp = $('hSay'); if (pp) pp.textContent = t; }
    sc.setAttribute('data-n', String(n));
    // v9.6(O-0387 3번): 대표님이 방금 누른 변화로 칸 수가 바뀌었을 때만 숫자가 굴러 바뀐다(서버 값을 받아 맞출 때는 그대로)
    try { if (user && lastCount >= 0 && n !== lastCount && global.KMotion) global.KMotion.rollNumber(sc.querySelector('.ksp p'), n, n > lastCount); } catch (e) {}
    if (user && mode === 'today' && rec.log_date === todayStr() && n === REQUIRED.length && lastCount >= 0 && lastCount < REQUIRED.length) cheer(rec.log_date);
    lastCount = n;
  }
  function cheer(ds) {
    var done = ''; try { done = localStorage.getItem(CHEER_KEY) || ''; } catch (e) {}
    if (done === ds) return;                                   // 오늘 이미 한 번 했다
    var view = $('healthView'); if (!view || !global.KScene) return;   // 띄울 수 없으면 「했다」고 적지 않는다(다음 기회에 뜨게)
    try { if (global.KMoment) global.KMoment.fire('health'); } catch (e) {}   // O-1087 순간 연출(손 하트 도장 · 제한은 k-moment.js)
    var top = HEALTH_K_TOP === 'on' ? $('kscHealth') : null;
    if (top && top.classList.contains('hk-top')) {           // 고정 칸의 케이가 그 자리에서 웃는다(다른 케이가 갑자기 아래에 뜨지 않게)
      cheerOn = true; paintSay(false);
      try { localStorage.setItem(CHEER_KEY, ds); } catch (e) {}
      top.classList.add('hk-cheer');
      try { if (global.KMotion && !(global.KScene && global.KScene.off && global.KScene.off())) global.KMotion.cheer(top.querySelector('.kfigw') || top); } catch (e) {}
      clearTimeout(cheerT);
      cheerT = setTimeout(function () { cheerOn = false; var t2 = $('kscHealth'); if (t2) t2.classList.remove('hk-cheer'); paintSay(false); }, CHEER_MS);
      return;
    }
    var old = $('kscHCheer'); if (old && old.parentNode) old.parentNode.removeChild(old);
    var el = document.createElement('div');
    el.id = 'kscHCheer'; el.className = 'ksc hcheer'; el.setAttribute('role', 'status');
    el.innerHTML = '<div class="ksc-l"><div class="ksp"><b>케이</b><p></p></div></div><span class="kfigw"><img class="kfig" alt="케이" draggable="false"></span>';
    view.appendChild(el);
    try { global.KScene.set(el, 'idle', '오늘 기록 다 적으셨습니다.'); }
    catch (e) { if (el.parentNode) el.parentNode.removeChild(el); return; }
    try { localStorage.setItem(CHEER_KEY, ds); } catch (e) {}  // 장면을 실제로 띄운 뒤에 적는다(하루 한 번)
    setTimeout(function () { el.classList.add('on'); try { if (global.KMotion) global.KMotion.cheer(el); } catch (e) {} }, 30);   // v9.6(O-0387 3번): 작은 축하(색종이) — 하루 한 번은 위에서 이미 지킨다
    clearTimeout(cheerT);
    cheerT = setTimeout(function () {
      el.classList.remove('on');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 400);
    }, CHEER_MS);
  }

  /* ---------- 저장 상태 표시 ---------- */
  function isNative() { try { var C = global.Capacitor; return !!(C && C.isNativePlatform && C.isNativePlatform()); } catch (e) { return false; } }
  function hereWord() { return isNative() ? '폰에만' : '이 기기에만'; }
  function dirtyName(k) {                          // 「폰에만」 줄에 보이는 칸 이름 — skips 는 무엇이 바뀌었는지에 따라 말을 가른다
    if (k !== 'skips') return SHORT[k];
    var e = rec && rec._dirty && rec._dirty.skips, a = skipParts(e && e.base), b = skipParts(rec && rec.skips);
    var s = a.skip.join() !== b.skip.join(), g = a.src !== b.src;
    return s && g ? '측정 안 함 · 혈당 방식' : g ? '혈당 방식' : '측정 안 함';
  }
  // 방식이 저장된 직후 한 번만 「저장됨 · 리브레2」를 저장 표시 자리에 보인다(저장이 끝난 뒤 4.5초) — 채혈한 날 칩을 못 보고 잘못 기록되는 것을 막는다
  function srcNoteText() {
    if (!srcNote || !rec || srcNote.d !== rec.log_date) return '';
    if (srcOf(rec) !== srcNote.s) { srcNote = null; return ''; }
    var now = Date.now();
    if (!srcNote.until) { srcNote.until = now + 4500; setTimeout(function () { paintState(); }, 4600); }
    if (now > srcNote.until) { srcNote = null; return ''; }
    return '저장됨 · ' + GLU_SRC[srcNote.s];
  }
  function paintState(force) {
    var el = $('hSaveState'), box = $('hLocal'), host = $('hToday');
    if (!rec || !host) return;
    var dk = dirtyKeys(rec, false);
    // 칸마다 「폰에만」 표시
    Array.prototype.forEach.call(host.querySelectorAll('[data-k]'), function (it) {
      if (!it.classList.contains('hitem') && !it.classList.contains('htcell')) return;
      it.classList.toggle('pend', dk.indexOf(it.getAttribute('data-k')) >= 0);
    });
    var saving = force === 'saving' || busyDate === rec.log_date || !!(saveTimer && saveTimerDate === rec.log_date);
    if (el) {
      var wasWork = el.className.indexOf('work') >= 0;
      if (saving) { el.textContent = '적고 있습니다…'; el.className = 'hsave work'; }
      else if (dk.length) { el.textContent = hereWord() + ' 적어 둠'; el.className = 'hsave pend'; }
      else {
        var nt = srcNoteText();
        // v9.96(O-0854 B-3): 적힌 칸이 하나도 없는데 「적어 두었습니다」(초록)가 뜨지 않게 — 적은 것이 없으면 비워 둔다(혈당 방식 저장 안내는 그대로)
        var anyDone = FIELDS.some(function (k) { return k !== 'skips' && isDone(rec, k); });
        if (nt || anyDone) { el.textContent = nt || '적어 두었습니다'; el.className = 'hsave ok'; }
        else { el.textContent = ''; el.className = 'hsave'; }
      }
      // v9.6(O-0387 3번): 「적고 있습니다…」에서 「적어 두었습니다」로 바뀌는 순간에만 살짝 떠오른다
      try { if (wasWork && el.className === 'hsave ok' && global.KMotion) global.KMotion.saved(el); } catch (e) {}
    }
    if (box) {
      if (dk.length && !saving) {
        var nopass = !syncPass() || lastFail === 'pass';
        // v9.4 케이 말투. 「연결이 끊겨」는 마지막 실패가 실제로 끊김이었을 때만 말한다(lastCut).
        var why = nopass ? '연동 암호가 없어 ' : (lastFail === 'net' && lastCut) ? '연결이 끊겨 ' : '';
        box.innerHTML = '<b>' + esc(why + hereWord()) + ' 적어 두었습니다.</b> ' +
          (nopass ? '암호를 넣어 주시면 올려 두겠습니다.' : '연결되면 제가 올려 두겠습니다.') +
          '<span class="hlocal-k">' + esc(dk.map(dirtyName).join(' · ')) + '</span>';
        box.className = 'hlocal' + (nopass ? ' tap' : '');
        box.style.display = '';
      } else if (!dk.length) { box.style.display = 'none'; box.innerHTML = ''; }
    }
  }

  /* ============================ 입력 화면 렌더(오늘 또는 고치는 중인 지난 날짜) ============================ */
  function pendTag() { return '<em class="hpend">' + esc(hereWord()) + '</em>'; }
  function numRow(k, label, unit, step) {
    var v = isSet(rec[k]) ? rec[k] : '';
    var hint = lastHint(k);
    var sk = isMeasSkipped(rec, k);
    return '<div class="hitem hnum' + (k === 'fasting_glucose' && GLUCOSE_SRC_ON ? ' hasrc' : '') + (sk ? ' mskipped' : '') + '" data-k="' + k + '" data-step="' + step + '">' +
      '<div class="hitem-top"><span class="hlab">' + label + ' <small>' + unit + '</small>' + pendTag() + '</span>' +
      (k === 'fasting_glucose' && GLUCOSE_SRC_ON ? srcChips(sk) : '') +
      '<span class="hitem-r"><span class="hlast">' + esc(hint) + '</span>' + chk(k) + '</span></div>' +
      '<div class="hstep">' +
      '<button type="button" class="hstepbtn" data-d="-1" aria-label="줄이기">−</button>' +
      '<input class="hval" inputmode="decimal" value="' + esc(v) + '" placeholder="' + (sk ? MEASURE_PH : '—') + '" aria-label="' + label + '">' +
      '<button type="button" class="hstepbtn" data-d="1" aria-label="늘리기">＋</button>' +
      // v9.38: 「측정 안 함」 칩은 ＋ 오른쪽 같은 줄에 둔다(칸을 한 줄 더 만들지 않아 첫 화면에 약 줄까지 그대로 보인다)
      (MEASURE_SKIP_ON ? '<button type="button" class="chip hchip hskip hmskip' + (sk ? ' on' : '') + '" data-k="' + k + '" aria-pressed="' + (sk ? 'true' : 'false') +
        '" aria-label="' + label + ' ' + MEASURE_SKIP + '">' + MEASURE_SKIP + '</button>' : '') +
      '</div></div>';
  }
  // v9.39 공복혈당 칸 제목 줄의 방식 칩 한 쌍 [채혈][리브레2] — 켜진 쪽에 파란 바탕이 150ms 동안 미끄러져 온다
  function srcView() {                              // 지금 화면에 보일 칩 상태: {s: 'cgm'|'blood'|null, pre: 저장 전 기본값(연하게)}
    if (!rec) return { s: null, pre: false };
    var s = srcOf(rec);
    if (s) return { s: s, pre: false };
    if (!isMeasSkipped(rec, 'fasting_glucose') && !isSet(rec.fasting_glucose) && rec.log_date === todayStr() && mode === 'today') return { s: defaultSrc(rec.log_date), pre: true };
    return { s: null, pre: false };
  }
  function calmNow() { try { return !!(global.KMotion && KMotion.calm && KMotion.calm()); } catch (e) { return false; } }    // 움직임 줄이기 · 케이 얼굴 움직이기 끔
  function srcChips(sk) {
    var v = srcView();
    return '<span class="hsrc' + (v.s ? ' s-' + v.s : '') + (v.pre ? ' pre' : '') + (sk ? ' off' : '') + (calmNow() ? ' calm' : '') + '" role="group" aria-label="공복혈당 잰 방식"><i class="hsrc-th"></i>' +
      GLU_ORDER.map(function (x) {
        var on = v.s === x && !v.pre;
        return '<button type="button" class="hsrcb' + (v.s === x ? ' on' : '') + '" data-src="' + x + '" aria-pressed="' + (on ? 'true' : 'false') + '"' + (sk ? ' disabled' : '') + '>' + GLU_SRC[x] + '</button>';
      }).join('') + '</span>';
  }
  function paintSrc() {                             // 입력 화면의 칩 모양을 지금 기록에 맞춘다(화면을 다시 그리지 않아 미끄러짐이 보인다)
    var host = $('hToday'); if (!host || !rec || !GLUCOSE_SRC_ON) return;
    var box = host.querySelector('.hsrc'); if (!box) return;
    var v = srcView(), sk = isMeasSkipped(rec, 'fasting_glucose');
    box.className = 'hsrc' + (v.s ? ' s-' + v.s : '') + (v.pre ? ' pre' : '') + (sk ? ' off' : '') + (calmNow() ? ' calm' : '');
    Array.prototype.forEach.call(box.querySelectorAll('.hsrcb'), function (b) {
      var x = b.getAttribute('data-src'), on = v.s === x && !v.pre;
      b.classList.toggle('on', v.s === x); b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.disabled = sk;
    });
    var hl = host.querySelector('.hnum[data-k="fasting_glucose"] .hlast'); if (hl) hl.textContent = lastHint('fasting_glucose');
    placeThumb(box);
  }
  // 켜진 칩 자리로 파란 바탕을 옮긴다. 처음 놓을 때는 미끄러지지 않게 transition 을 잠시 끈다.
  function placeThumb(box, instant) {
    var th = box && box.querySelector('.hsrc-th'), on = box && box.querySelector('.hsrcb.on');
    if (!th) return;
    if (!on) return;                                                             // 꺼지면 바탕은 사라질 뿐(opacity) 자리는 그대로
    var first = instant || !th.getAttribute('data-p');
    if (first) box.classList.add('thumb-init');
    th.style.width = on.offsetWidth + 'px';
    th.style.transform = 'translateX(' + on.offsetLeft + 'px)';
    th.setAttribute('data-p', '1');
    if (first) { void th.offsetWidth; box.classList.remove('thumb-init'); }
  }
  function chk(k) {
    return '<i class="hchk' + (isDone(rec, k) ? ' on' : '') + '"><svg><use href="#i-check"/></svg></i>';
  }
  // 수면시간: 「시간」 + 「분」 두 드롭다운. 내부 저장은 소수 시간(sleep_hours)으로 그대로.
  function sleepRow() {
    var v = isSet(rec.sleep_hours) ? +rec.sleep_hours : null;
    var hm = hoursToHM(v);
    var curH = hm ? hm.h : '';
    var curM = hm ? hm.m : 0;
    var hopts = '<option value=""' + (curH === '' ? ' selected' : '') + '>—</option>';
    for (var i = 0; i <= 14; i++) {
      hopts += '<option value="' + i + '"' + (curH === i ? ' selected' : '') + '>' + i + '</option>';
    }
    var mins = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];
    if (hm && mins.indexOf(curM) < 0) { mins.push(curM); mins.sort(function (a, b) { return a - b; }); }  // 과거값이 5분 배수가 아니어도 표시
    var mopts = mins.map(function (m) {
      return '<option value="' + m + '"' + (curM === m ? ' selected' : '') + '>' + m + '</option>';
    }).join('');
    return '<div class="hitem hsleep" data-k="sleep_hours">' +
      '<div class="hitem-top"><span class="hlab">수면시간' + pendTag() + '</span>' + chk('sleep_hours') + '</div>' +
      '<div class="hsleep-row">' +
      '<select class="hsel hsel-h" aria-label="수면 시간">' + hopts + '</select><span class="hsel-u">시간</span>' +
      '<select class="hsel hsel-m" aria-label="수면 분">' + mopts + '</select><span class="hsel-u">분</span>' +
      '</div></div>';
  }
  // 끼니: 이미 적은 끼니는 한 줄(누르면 펼침). 아직 안 적은 끼니·이번에 펼친 끼니는 칩이 보인다.
  //   v9.5.1: 아침·점심·저녁은 칩 줄 맨 앞에 「안 먹음」(점선 칩). 누르면 그 끼니는 「안 먹음」으로 적히고 한 줄로 접힌다.
  function mealBlock(k, label, withNone) {
    var lab = label + (k === 'snack' || k === 'exercise' ? ' <small>선택</small>' : '') + pendTag();
    var skip = skipOn(k, rec[k]);
    if (mealFolded(k)) {                       // v9.98: 안 적은 끼니를 한 줄로 접은 모양
      var fs = SLOT_OF[k], cur = slotNow(), late = (fs !== undefined && fs < cur), yv = ydayFood(k);
      var st = k === 'exercise' ? '눌러서 적기' : late ? '아직 안 적음' : SLOT_FROM[fs];
      return '<div class="hitem hmeal efold' + (late ? ' miss' : '') + animCls(k) + '" data-k="' + k + '">' +
        '<div class="efold-row"><button type="button" class="efold-main" aria-expanded="false" aria-label="' + label + ' ' + st + ' · 펼치기">' +
        '<span class="hlab">' + lab + '</span><span class="efold-st">' + st + '</span></button>' +
        '<span class="efold-btns">' + (yv ? '<button type="button" class="hyday" data-k="' + k + '" aria-label="' + label + ' 어제와 같게">어제와 같게</button>' : '') +
        '<button type="button" class="efold-open" aria-label="' + label + ' 적기">적기</button></span></div></div>';
    }
    if (isSet(rec[k]) && !openMeals[k]) {
      return '<div class="hitem hmeal fold' + (skip ? ' skip' : '') + '" data-k="' + k + '">' +
        '<button type="button" class="hmeal-sum" aria-expanded="false" aria-label="' + label + ' 고치기">' +
        '<span class="hlab">' + lab + '</span><span class="hmeal-val">' + esc(rec[k]) + '</span>' + chk(k) +
        '<svg class="hmeal-chev"><use href="#i-chev-r"/></svg></button></div>';
    }
    var sel = skip ? [] : mealTokens(rec[k]);      // 「안 먹음」은 음식 낱말이 아니다(직접 입력 칸에도 내놓지 않는다)
    var selSet = {}; sel.forEach(function (t) { selSet[t] = 1; });
    var presets = presetFoods(k), none = noneOf(k);
    if (withNone && none) presets = [none].concat(presets.filter(function (f) { return f !== none; }));
    var chips = presets.map(function (f) {
      return '<button type="button" class="chip hchip' + (selSet[f] ? ' on' : '') + '" data-food="' + esc(f) + '">' + esc(f) + '</button>';
    }).join('');
    if (SKIP_MEALS[k]) {
      chips = '<button type="button" class="chip hchip hskip' + (skip ? ' on' : '') + '" data-food="' + esc(SKIP) + '" aria-pressed="' + (skip ? 'true' : 'false') +
        '" aria-label="' + label + ' ' + esc(SKIP) + '">' + esc(SKIP) + '</button>' + chips;
    }
    // 직접입력: 프리셋에 없는 선택 토큰만 표시
    var presetSet = {}; presets.forEach(function (f) { presetSet[f] = 1; });
    var custom = sel.filter(function (t) { return !presetSet[t]; }).join(', ');
    var yv2 = ydayFood(k);
    var canClose = isSet(rec[k]) || (foldMode() && (k === 'exercise' || SLOT_OF[k] !== slotNow()));     // v9.98: 사용자가 펼친 접힘 끼니는 다시 접을 수 있다
    return '<div class="hitem hmeal' + animCls(k) + '" data-k="' + k + '">' +
      '<div class="hitem-top"><span class="hlab">' + lab + '</span>' +
      '<span class="hitem-r">' + (canClose ? '<button type="button" class="hmeal-close">접기</button>' : '') + chk(k) + '</span></div>' +
      (yv2 ? '<div class="hyday-line"><span class="hyday-tx">어제 ' + YDAY_LABEL[k] + ': ' + esc(yv2) + '</span>' +
        '<button type="button" class="hyday" data-k="' + k + '" aria-label="' + label + ' 어제와 같게">어제와 같게</button></div>' : '') +
      '<div class="chips hchips">' + chips + '</div>' +
      '<div class="input filled hcustom"><input class="hcustomin" value="' + esc(custom) + '" placeholder="직접 입력 (쉼표로 여러 개)" aria-label="' + label + ' 직접 입력"></div>' +
      '</div>';
  }
  // 약·영양제: 숫자 칸 바로 아래 한 줄(세 칸 나란히) — 아침에 스크롤 없이 닿게.
  function togCell(k, label) {
    return '<div class="htcell" data-k="' + k + '">' +
      '<span class="htlab">' + label + '</span>' +
      '<button type="button" class="htogbtn ' + togCls(rec[k]) + '" data-k="' + k + '" aria-label="' + label + '">' + togTxt(rec[k]) + '</button>' +
      pendTag() +                                   // 「폰에만」 표시는 단추 아래(칸이 좁아 이름 옆에는 자리가 없다)
      '</div>';
  }
  function togCls(v) { return v === true ? 'on' : v === false ? 'off' : ''; }
  function togTxt(v) { return v === true ? '복용함 ✓' : v === false ? '미복용' : '눌러서 기록'; }

  // [어제와 같게]를 누른 뒤 약 6초 동안 보이는 안내 + [되돌리기]. 그 끼니 글이 그 사이 다른 값으로 바뀌었으면 보이지 않는다.
  function ydayNoteHtml() {
    var n = ydayNote;
    if (!n || !rec || n.date !== rec.log_date || Date.now() > n.until || rec[n.k] !== n.v) return '';
    return '<div class="hyday-note" id="hYdayNote" role="status"><span>어제 ' + YDAY_LABEL[n.k] + ' 식단을 그대로 적었습니다. 줄을 누르면 고칠 수 있습니다.</span>' +
      '<button type="button" class="hyday-undo">되돌리기</button></div>';
  }
  function ydayNoteClear() {
    ydayNote = null; clearTimeout(ydayNoteT); ydayNoteT = null;
    var el = $('hYdayNote'); if (el && el.parentNode) el.parentNode.removeChild(el);
  }
  function renderToday() {
    var host = $('hToday'); if (!host || !rec) return;
    var past = mode === 'past';
    var md = esc(fmtMD(rec.log_date)), full = esc(fmtDayShort(rec.log_date));
    host.className = past ? 'hpastmode' : '';
    var KT = HEALTH_K_TOP === 'on';
    var pastBar = past
      ? '<div class="hpast" role="status"><span class="hpast-tx"><b>' + full + '</b> 기록을 고치는 중</span>' +
        '<button type="button" class="hpast-btn" data-act="today">오늘로 돌아가기</button></div>'
      : '';
    // v9.4: 머리줄 = 날짜·저장 상태 + 케이 한 줄. (2026-10-26) HEALTH_K_TOP: 케이 그림 칸이 맨 위(탭 바로 아래), 날짜·저장 표시·한 줄은 그 아래.
    var headHtml = '<div class="ksc health' + (KT ? ' hk-top' : '') + '" id="kscHealth" role="status">' +
        (KT ? '<span class="kfigw"><img class="kfig" alt="케이" draggable="false"></span>' : '') +
        '<div class="ksc-l"><div class="hhead"><div class="hdate">' + esc(fmtDayLabel(rec.log_date)) + '</div>' +
        '<span id="hSaveState" class="hsave"></span></div>' +
        '<div class="ksp"><b>케이</b><p id="hSay"></p></div></div>' +
        (KT ? '' : '<span class="kfigw"><img class="kfig" alt="케이" draggable="false"></span>') +
      '</div>';
    var bodyHtml =
      '<div id="hLocal" class="hlocal" style="display:none" role="status"></div>' +

      '<div class="hgroup">' +
      numRow('fasting_glucose', '공복혈당', 'mg/dL', 1) +
      numRow('weight', '체중', 'kg', 0.1) +
      sleepRow() +
      '</div>' +

      '<div class="hsec">복약 · 영양제</div>' +
      '<div class="hgroup htogs">' +
      togCell('med_morning', '당뇨약(아침)') +
      togCell('med_evening', '당뇨약(저녁)') +
      togCell('supplement', '영양제') +
      '</div>' +

      '<div class="hsec hsec-r"><span>식단</span>' + (['breakfast', 'lunch', 'dinner', 'snack'].some(mealFolded) ? '<button type="button" class="hfold-all">모두 펼치기</button>' : '') + '</div>' +
      ydayNoteHtml() +
      '<div class="hgroup">' +
      mealBlock('breakfast', '아침', false) +
      mealBlock('lunch', '점심', false) +
      mealBlock('dinner', '저녁', false) +
      mealBlock('snack', '간식', true) +
      '</div>' +
      (EXERCISE_TAB_ON ? '<div class="hsec">운동</div><div class="hgroup" id="hExercise">' + mealBlock('exercise', '운동', true) + '</div>' : '') +
      (past
        ? '<button type="button" class="hpast-foot" data-act="today"><span>' + md + ' 기록을 고치는 중</span><b>오늘로 돌아가기</b></button>'
        : '');
    if (!KT) {
      host.innerHTML = pastBar + headHtml + bodyHtml;
    } else {
      // 케이 칸(#kscHealth)은 한 번 만들면 다시 만들지 않는다 — 서버 값을 받아 다시 그려도 그림이 깜박이거나 영상이 끊기지 않는다.
      var keep = host.querySelector('#kscHealth'), bd = host.querySelector('#hBody');
      if (!keep || !bd || !keep.classList.contains('hk-top') || keep.parentNode !== host) {
        host.innerHTML = headHtml + '<div id="hBody"></div>';
        bd = host.querySelector('#hBody');
      } else {
        var hd = keep.querySelector('.hdate'); if (hd) hd.textContent = fmtDayLabel(rec.log_date);
      }
      bd.innerHTML = pastBar + bodyHtml;
    }

    paintedDay = todayStr();
    lastCount = -1;                                  // 새로 그린 화면 — 「방금 다 채움」 판정은 여기서부터 다시
    paintSay(false);
    bindToday();
    paintState();
    paintSrc();                                      // v9.39: 칩 바탕 자리 잡기
    setTimeout(function () { var b = $('hToday') && $('hToday').querySelector('.hsrc'); if (b) placeThumb(b, true); }, 400);   // 글꼴이 다 불러와진 뒤 한 번 더(미끄러지지 않게)
  }
  // 서버 값이 들어와 다시 그릴 때: 글자를 치는 중이면 건드리지 않는다(값은 rec 에 이미 반영 — 다음에 그릴 때 보인다).
  function softRender() {
    var host = $('hToday'), a = document.activeElement;
    if (host && a && host.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) {
      refreshAllChk(); paintState(); paintMeas('fasting_glucose'); paintMeas('weight');
      Array.prototype.forEach.call(host.querySelectorAll('.hnum'), function (row) {       // 「지난 기록」 안내만 새로
        var h = row.querySelector('.hlast'); if (h) h.textContent = lastHint(row.getAttribute('data-k'));
      });
      return;
    }
    renderToday();
  }

  // quiet=true: 서버 값을 받아 다시 맞추는 중(대표님이 누른 것이 아님 → 「다 채움」 반응 없음)
  function refreshChk(k, quiet) {
    var host = $('hToday'); if (!host) return;
    var item = host.querySelector('.hitem[data-k="' + k + '"]');
    if (item) {
      var c = item.querySelector('.hchk');
      if (c) {
        var wasOn = c.className.indexOf(' on') >= 0, nowOn = isDone(rec, k);
        c.className = 'hchk' + (nowOn ? ' on' : '');
        // v9.6(O-0387 3번): 대표님이 방금 눌러 칸이 「처음 채워진」 순간에만 체크를 그린다(＋/− 를 연달아 눌러 값만 바뀔 때·서버 값을 받아 맞출 때는 그대로)
        try { if (quiet !== true && nowOn && !wasOn && global.KMotion) global.KMotion.checkDraw(c); } catch (e) {}
      }
    }
    paintSay(quiet !== true);
  }
  function refreshAllChk() { FIELDS.forEach(function (k) { refreshChk(k, true); }); }

  function bindToday() {
    var host = $('hToday'); if (!host) return;
    // 이 화면이 그려진 기록(날짜)과 모드를 붙들어 둔다 — 화면이 다른 날짜로 넘어가는 순간 확정된 값이 엉뚱한 날짜에 들어가지 않게.
    var R = rec, M = mode;
    // 이 화면의 조작이 들어갈 기록: 같은 날짜가 아직 떠 있으면 그 기록, 화면이 다른 날짜로 넘어갔으면 붙들어 둔 그 날짜의 기록.
    function T() { return (rec && rec.log_date === R.log_date) ? rec : R; }
    // 「오늘 기록」으로 그린 화면인데 자정이 지나 그 날짜가 더는 오늘이 아니면(화면을 켜 둔 채 날짜가 넘어감):
    //   어제 기록에는 손대지 않고, 오늘 화면을 새로 열어 같은 조작을 거기에 한 번 넣는다(replay). 「지난 날짜 고치는 중」 화면은 해당 없음.
    function moved(replay) {
      if (M !== 'today' || R.log_date === todayStr()) return false;
      if (!healthShown() || host.style.display === 'none') return true;       // 보이지 않는 옛 화면의 조작 — 아무 데도 적지 않는다
      if (!(mode === 'today' && rec && rec.log_date === todayStr())) {
        open(); wake();
        _toast('날짜가 바뀌어 오늘(' + fmtMD(todayStr()) + ') 기록으로 새로 열었습니다.');
      }
      try { if (replay) replay($('hToday')); } catch (e) {}
      return true;
    }
    function fire(el, type) { if (el) el.dispatchEvent(new Event(type, { bubbles: true })); }

    // 지난 날짜 고치는 중: [오늘로 돌아가기](위·아래)
    Array.prototype.forEach.call(host.querySelectorAll('[data-act="today"]'), function (b) {
      b.addEventListener('click', function () { open(); try { global.scrollTo(0, 0); } catch (e) {} });
    });
    // v9.98: 식단 제목 줄 「모두 펼치기」 · [어제와 같게] 뒤 [되돌리기]
    var fall = host.querySelector('.hfold-all');
    if (fall) fall.addEventListener('click', function () {
      if (moved()) return;
      ['breakfast', 'lunch', 'dinner', 'snack'].forEach(function (k) { if (mealFolded(k)) { openMeals[k] = 1; foldAnim[k] = 1; } });
      renderToday();
    });
    var und = host.querySelector('.hyday-undo');
    if (und) und.addEventListener('click', function () {
      if (moved()) return;
      var n = ydayNote, t = T();
      if (!n || t.log_date !== n.date || t !== rec) { ydayNoteClear(); return; }
      if (t[n.k] === n.v) {                           // 복사한 그대로일 때만 비운다(그 사이 직접 고쳤으면 고친 것을 지우지 않는다)
        setField(t, n.k, null);
        delete openMeals[n.k]; foldAnim[n.k] = 1;
        ydayNoteClear(); renderToday(); scheduleSave(t);
      } else ydayNoteClear();
    });
    // 「폰에만 저장됨」 줄: 연동 암호가 없어서 못 올린 경우 누르면 암호 창
    var box = $('hLocal');
    if (box) box.addEventListener('click', function () {
      if (!box.classList.contains('tap')) { wake(); return; }
      needPass('건강 기록을 올리려면 PC 연동 암호를 입력해 주십시오.', true);
    });

    // 숫자 스텝퍼 + 직접 입력
    Array.prototype.forEach.call(host.querySelectorAll('.hnum'), function (row) {
      var k = row.getAttribute('data-k');
      var step = parseFloat(row.getAttribute('data-step')) || 1;
      var input = row.querySelector('.hval');
      function fix(num) { return (k === 'fasting_glucose') ? Math.round(num) : Math.round(num * 10) / 10; }
      function commit() {
        var raw = (input.value || '').trim(), nv = null;
        if (raw !== '') { var num = parseFloat(raw); nv = isNaN(num) ? null : fix(num); }
        var typed = !eq(nv, R[k]);                  // 이 화면에서 실제로 고쳐 친 값인가(그대로 둔 옛 값은 옮기지 않는다)
        if (moved(function (h) {
          var i = h.querySelector('.hitem[data-k="' + k + '"] .hval');
          if (i && typed) { i.value = raw; fire(i, 'change'); }
        })) return;
        var t = T(), ch = setNumber(t, k, nv);
        input.value = isSet(t[k]) ? t[k] : '';
        if (t === rec) { paintMeas(k); refreshChk(k); }
        if (ch) scheduleSave(t);
      }
      Array.prototype.forEach.call(row.querySelectorAll('.hstepbtn'), function (b) {
        b.addEventListener('click', function () {
          var d = parseFloat(b.getAttribute('data-d')) || 1;
          if (moved(function (h) { var nb = h.querySelector('.hitem[data-k="' + k + '"] .hstepbtn[data-d="' + b.getAttribute('data-d') + '"]'); if (nb) nb.click(); })) return;
          var t = T();
          // 비어 있으면 「그 칸의 가장 최근 기록값」에서 한 칸 움직인다(없으면 예전 고정값). 누르기 전에는 아무것도 기록되지 않는다.
          var cur = isSet(t[k]) ? parseFloat(t[k]) : startFor(k, t.log_date);
          var nv = cur + d * step;
          if (nv < 0) nv = 0;
          var ch = setNumber(t, k, fix(nv));
          input.value = t[k];
          if (t === rec) { paintMeas(k); refreshChk(k); }
          if (ch) scheduleSave(t);
        });
      });
      input.addEventListener('change', commit);
      input.addEventListener('blur', commit);
    });

    // v9.38 공복혈당·체중 「측정 안 함」 칩: 켜면 그 칸은 일부러 안 잰 것으로 적고 숫자는 비운다 · 다시 누르면 푼다(같은 화면에서는 누르기 전 숫자로)
    Array.prototype.forEach.call(host.querySelectorAll('.hmskip'), function (btn) {
      var k = btn.getAttribute('data-k');
      btn.addEventListener('click', function () {
        if (moved(function (h) { var nb = h.querySelector('.hmskip[data-k="' + k + '"]'); if (nb) nb.click(); })) return;
        toggleMeasSkip(k, T());
      });
    });

    // v9.39 공복혈당 방식 칩: 누르면 그 방식으로 켜짐 · 켜진 칩을 다시 누르면 꺼짐(구분 없음)
    Array.prototype.forEach.call(host.querySelectorAll('.hsrcb'), function (btn) {
      var x = btn.getAttribute('data-src');
      btn.addEventListener('click', function () {
        if (moved(function (h) { var nb = h.querySelector('.hsrcb[data-src="' + x + '"]'); if (nb) nb.click(); })) return;
        var t = T();
        if (isMeasSkipped(t, 'fasting_glucose')) return;
        var cur = skipParts(t.skips).src, nv = (cur === x) ? null : x;
        var ch = setSrc(t, nv);
        if (nv) { rememberSrc(nv); srcNote = { d: t.log_date, s: nv, until: 0 }; } else srcNote = null;
        if (t === rec) paintSrc();
        if (ch) scheduleSave(t);
      });
    });

    // 수면시간: 시/분 드롭다운 → 소수 시간으로 저장
    var sleepBlock = host.querySelector('.hsleep');
    if (sleepBlock) {
      var selH = sleepBlock.querySelector('.hsel-h');
      var selM = sleepBlock.querySelector('.hsel-m');
      var commitSleep = function () {
        if (moved(function (h) {
          var nh = h.querySelector('.hsleep .hsel-h'), nm = h.querySelector('.hsleep .hsel-m');
          if (nh && nm) { nh.value = selH.value; nm.value = selM.value; fire(nh, 'change'); }
        })) return;
        var nv = null;
        if (selH.value !== '') { var total = hmToHours(selH.value, selM.value); nv = total > 0 ? total : null; }
        var t = T(), ch = setField(t, 'sleep_hours', nv);
        if (t === rec) refreshChk('sleep_hours');
        if (ch) scheduleSave(t);
      };
      selH.addEventListener('change', commitSleep);
      selM.addEventListener('change', commitSleep);
    }

    // 식단: 접힌 한 줄 → 펼치기 / [접기] / 칩 + 직접입력
    Array.prototype.forEach.call(host.querySelectorAll('.hmeal'), function (block) {
      var k = block.getAttribute('data-k');
      function newBlock(h) { return h.querySelector('.hmeal[data-k="' + k + '"]'); }
      // v9.98(O-0854 1번): [어제와 같게] — 그 끼니의 음식 글만 어제 것으로 적는다(규칙은 위 「HEALTH_YDAY_COPY」 주석). 접힌 줄·펼친 칸 어느 쪽에서든 같다.
      var yb = block.querySelector('.hyday');
      if (yb) yb.addEventListener('click', function () {
        if (moved(function (h) { var nb = h.querySelector('.hyday[data-k="' + k + '"]'); if (nb) nb.click(); })) return;
        var t = T(); if (t !== rec || mode !== 'today') return;
        var v = ydayFood(k); if (!v) return;
        var before = recordedCount();
        setField(t, k, v);
        delete openMeals[k]; foldAnim[k] = 1;
        ydayNote = { k: k, date: t.log_date, v: t[k], until: Date.now() + YDAY_UNDO_MS };
        clearTimeout(ydayNoteT); ydayNoteT = setTimeout(ydayNoteClear, YDAY_UNDO_MS);
        renderToday();
        try { if (global.KMotion) { var hh = $('hToday'), cc = hh && hh.querySelector('.hmeal[data-k="' + k + '"] .hchk'); if (cc) global.KMotion.checkDraw(cc); } } catch (e) {}
        lastCount = before; paintSay(true);
        scheduleSave(t);
      });
      // v9.98: 접힌 줄을 누르면(줄 전체 또는 [적기]) 그 끼니만 펼친다
      var efr = block.querySelector('.efold-row');
      if (efr) {
        Array.prototype.forEach.call(efr.querySelectorAll('.efold-main,.efold-open'), function (b) {
          b.addEventListener('click', function () { if (moved()) return; openMeals[k] = 1; foldAnim[k] = 1; renderToday(); });
        });
        return;
      }
      var sum = block.querySelector('.hmeal-sum');
      if (sum) { sum.addEventListener('click', function () { if (moved() || rec !== T()) return; openMeals[k] = 1; renderToday(); }); return; }
      var cl = block.querySelector('.hmeal-close');
      if (cl) cl.addEventListener('click', function () { if (moved() || rec !== T()) return; delete openMeals[k]; if (!isSet(rec[k])) foldAnim[k] = 1; renderToday(); });
      Array.prototype.forEach.call(block.querySelectorAll('.hchip'), function (chip) {
        chip.addEventListener('click', function () {
          var food = chip.getAttribute('data-food');
          if (moved(function (h) {
            var nb = newBlock(h);
            Array.prototype.forEach.call(nb ? nb.querySelectorAll('.hchip') : [], function (c) { if (c.getAttribute('data-food') === food) c.click(); });
          })) return;
          if (chip.classList.contains('hskip')) { toggleSkip(k, T()); return; }     // v9.5.1 「안 먹음」: 켜면 그 끼니를 「안 먹음」으로 적고 접는다 · 다시 누르면 푼다
          var skipChip = block.querySelector('.hskip');                             // 음식을 고르면 「안 먹음」은 풀린다
          if (skipChip) { skipChip.classList.remove('on'); skipChip.setAttribute('aria-pressed', 'false'); }
          if (noneOf(k) && food === noneOf(k)) {
            // '없음'은 배타 선택
            var turningOn = !chip.classList.contains('on');
            Array.prototype.forEach.call(block.querySelectorAll('.hchip'), function (c) { c.classList.remove('on'); });
            if (turningOn) chip.classList.add('on');
          } else {
            var noneChip = noneOf(k) && block.querySelector('.hchip[data-food="' + noneOf(k) + '"]');
            if (noneChip) noneChip.classList.remove('on');
            chip.classList.toggle('on');
            if (chip.classList.contains('on')) foodBump(k, food);
          }
          recombineMeal(block, k, T());
        });
      });
      var ci = block.querySelector('.hcustomin');
      if (ci) {
        var commitCustom = function (learn) {
          if (moved(function (h) {
            var nb = newBlock(h), ni = nb && nb.querySelector('.hcustomin');
            if (ni && ci.value !== ci.defaultValue) { ni.value = ci.value; fire(ni, 'change'); }   // 이 화면에서 새로 친 글만 옮긴다
          })) return;
          if (learn) mealTokens(ci.value).forEach(function (x) { if (!isSkip(x) && x !== noneOf(k)) foodBump(k, x); });
          recombineMeal(block, k, T());
        };
        ci.addEventListener('change', function () { commitCustom(true); });
        ci.addEventListener('blur', function () { commitCustom(false); });
      }
    });

    // 복약·영양제 원탭 토글 (null → 복용 → 미복용 → 복용 …)
    Array.prototype.forEach.call(host.querySelectorAll('.htogbtn'), function (btn) {
      var k = btn.getAttribute('data-k');
      btn.addEventListener('click', function () {
        if (moved(function (h) { var nb = h.querySelector('.htogbtn[data-k="' + k + '"]'); if (nb) nb.click(); })) return;
        var t = T(), v = t[k];
        setField(t, k, (v === null || v === undefined) ? true : (v === true ? false : true));
        btn.className = 'htogbtn ' + togCls(t[k]);
        btn.textContent = togTxt(t[k]);
        if (t === rec) refreshChk(k);
        scheduleSave(t);
      });
    });
  }
  function recombineMeal(block, k, t) {
    var chips = block.querySelectorAll('.hchip.on:not(.hskip)');
    var sel = [];
    Array.prototype.forEach.call(chips, function (c) { sel.push(c.getAttribute('data-food')); });
    var ci = block.querySelector('.hcustomin');
    if (ci) mealTokens(ci.value).forEach(function (x) { if (sel.indexOf(x) < 0) sel.push(x); });
    // v9.5.1: 「안 먹음」이 켜진 끼니 — 음식을 고르거나 적었으면 「안 먹음」을 풀고, 아무것도 없으면 「안 먹음」을 그대로 둔다(빈 입력 칸에서 손을 뗀 것만으로 지워지지 않게).
    var sk = block.querySelector('.hskip');
    if (sk && sk.classList.contains('on')) {
      if (sel.length) { sk.classList.remove('on'); sk.setAttribute('aria-pressed', 'false'); }
      else sel = [(t && skipOn(k, t[k])) ? t[k] : SKIP];
    }
    if (t === rec) openMeals[k] = 1;                // 고르는 중인 끼니는 다시 그려도 접지 않는다
    var ch = setField(t, k, sel.join(', ') || null);
    if (t === rec) refreshChk(k);
    if (ch) scheduleSave(t);
  }
  // v9.5.1(O-0386) 「안 먹음」 켜고 끄기. 켜면: 그 끼니 칸 = 「안 먹음」(적혀 있던 식단은 「안 먹음」으로 바뀐다) → 적은 칸으로 세고 한 줄로 접는다.
  //   끄면: 누르기 전 모습으로 돌아간다 — 비어 있던 끼니는 빈 칸, 식단이 적혀 있던 끼니는 그 식단(같은 화면에서 잘못 눌렀을 때 한 번 더 누르면 되돌아오게).
  //         칩이 펼쳐진 채 남아 바로 식단을 고를 수 있다. 9칸이 이 누름으로 막 찼으면 평소처럼 케이가 한마디 한다.
  function paintMeas(k) {                          // 한 칸의 「측정 안 함」 모양(칩 · 칸 흐림 · 안내 글 · 숫자)을 지금 기록에 맞춘다
    var host = $('hToday'); if (!host || !rec) return;
    var row = host.querySelector('.hnum[data-k="' + k + '"]'); if (!row) return;
    var sk = isMeasSkipped(rec, k), b = row.querySelector('.hmskip'), inp = row.querySelector('.hval');
    row.classList.toggle('mskipped', sk);
    if (b) { b.classList.toggle('on', sk); b.setAttribute('aria-pressed', sk ? 'true' : 'false'); }
    if (inp) { inp.placeholder = sk ? MEASURE_PH : '—'; if (document.activeElement !== inp) inp.value = isSet(rec[k]) ? rec[k] : ''; }
    if (k === 'fasting_glucose') paintSrc();
  }
  function toggleMeasSkip(k, t) {
    var on = !isMeasSkipped(t, k), pk = 'm|' + t.log_date + '|' + k, sp = 's' + pk;
    var before = (t === rec) ? recordedCount() : -1, ch = false;
    if (on) {
      if (isSet(t[k])) skipPrev[pk] = t[k]; else delete skipPrev[pk];
      if (k === 'fasting_glucose' && skipParts(t.skips).src) skipPrev[sp] = skipParts(t.skips).src; else delete skipPrev[sp];     // 잘못 눌렀다 풀면 방식도 돌아오게
      ch = setField(t, k, null) | setMeasSkip(t, k, true);
    } else {
      var back = isSet(skipPrev[pk]) ? skipPrev[pk] : null; delete skipPrev[pk];
      ch = setMeasSkip(t, k, false) | setField(t, k, back);
      if (back !== null && skipPrev[sp] && !skipParts(t.skips).src) { setSrc(t, skipPrev[sp]); ch = true; }
      delete skipPrev[sp];
    }
    if (t === rec) {
      paintMeas(k);
      refreshChk(k);
    }
    if (ch) scheduleSave(t);
  }
  function toggleSkip(k, t) {
    var on = !skipOn(k, t[k]), pk = t.log_date + '|' + k, nv = null;
    var before = (t === rec) ? recordedCount() : -1;
    if (on) { if (isSet(t[k])) skipPrev[pk] = t[k]; else delete skipPrev[pk]; nv = SKIP; }
    else { nv = isSet(skipPrev[pk]) ? skipPrev[pk] : null; delete skipPrev[pk]; }
    var ch = setField(t, k, nv);
    if (t === rec) {
      if (on) delete openMeals[k]; else openMeals[k] = 1;
      renderToday();
      // v9.6(O-0387 3번): 「안 먹음」을 켜 그 끼니가 한 줄로 접힌 순간 — 다른 칸과 같이 체크를 그린다(화면을 새로 그린 뒤라 접힌 줄의 체크를 찾아서)
      try { if (on && global.KMotion) { var hh = $('hToday'), ci = hh && hh.querySelector('.hmeal[data-k="' + k + '"] .hchk'); if (ci) global.KMotion.checkDraw(ci); } } catch (e) {}
      lastCount = before; paintSay(true);
    }
    if (ch) scheduleSave(t);
  }

  /* ============================ 기록 보기 ============================ */
  // 폰에만 있는(아직 안 올라간) 값을 서버 행 위에 얹어 보여 준다. 반환: {rows: 최신순, pend: {날짜: 1}}
  function overlayLocal(rows) {
    var by = {}, pend = {};
    rows.forEach(function (r) { by[r.log_date] = r; });
    pendList().forEach(function (d) {
      var l = (rec && rec.log_date === d) ? rec : loadLocal(d, d === todayStr());
      var dk = l ? dirtyKeys(l, false) : [];
      if (!dk.length) return;
      var o = {}, src = by[d] || { log_date: d }, k2;
      for (k2 in src) o[k2] = src[k2];
      dk.forEach(function (k) { o[k] = l[k]; });
      by[d] = o; pend[d] = 1;
    });
    var out = Object.keys(by).map(function (d) { return by[d]; });
    out.sort(function (a, b) { return a.log_date < b.log_date ? 1 : -1; });
    return { rows: out, pend: pend };
  }
  function renderHistory() {
    var host = $('hHistory'); if (!host) return;
    host.innerHTML = '<div class="empty-note">기록을 가져오고 있습니다…</div>';
    var to = todayStr(), from = daysAgoStr(HIST_DAYS - 1);
    listRange(from, to, false).then(function (rows) {
      rangeRows = rows.slice().sort(function (a, b) { return a.log_date < b.log_date ? 1 : -1; });
      lastRemember();
      drawHistory(false);
      loadArchive();
    }, function (e) { drawHistory(true, isCut(e)); });
  }
  // 30일보다 오래된 기록: 400일 단위로 거슬러 올라가며 받는다(서버 한도 400일). 연속 2번 비면 멈춘다. 10분 안에 받았으면 다시 받지 않는다.
  function loadArchive() {
    if (!HIST_COMPACT || archBusy || (archAt && Date.now() - archAt < 600000)) return;
    archBusy = true; archFail = false;
    var acc = [], empties = 0, hop = 0;
    function step(toOff) {
      var from = daysAgoStr(toOff + 399), to = daysAgoStr(toOff);
      return listRange(from, to, true).then(function (rows) {
        acc = acc.concat(rows);
        empties = rows.length ? 0 : empties + 1;
        hop++;
        if (empties >= 2 || hop >= 6) return;
        return step(toOff + 400);
      });
    }
    step(HIST_DAYS).then(function () {
      archRows = acc.sort(function (a, b) { return a.log_date < b.log_date ? 1 : -1; }); archAt = Date.now();
    }, function () { archFail = true; }).then(function () {
      archBusy = false;
      var v = $('hHistory'); if (v && v.querySelector('.hsec')) drawHistory(false);
    });
  }
  // failed=true 면 서버에서 못 읽은 것. cut=true 는 그 까닭이 연결 끊김(요청이 못 나감)일 때만.
  function kEmpty(pose, text) { return global.KScene ? global.KScene.emptyHtml(pose, text) : '<div class="empty-note">' + esc(text) + '</div>'; }
  function drawHistory(failed, cut) {
    var host = $('hHistory'); if (!host) return;
    var ov = overlayLocal(failed ? [] : rangeRows), rows = ov.rows;
    var html = '';
    // v9.4: 못 불러왔을 때는 케이가 사과하고, 빈 화면은 케이가 안내한다. 폰에 적어 둔 것이 있으면(아래 목록이 있으면) 짧은 한 줄만.
    var sorry = '죄송합니다, ' + (cut ? '연결이 끊겨 ' : '') + '기록을 불러오지 못했습니다.';
    if (!rows.length) {
      host.innerHTML = failed ? kEmpty('sorry', sorry + ' 「기록 보기」를 다시 눌러 주십시오.')
        : kEmpty('guide', '아직 적으신 기록이 없습니다. 「오늘 기록」에서 몇 가지만 눌러 보십시오.');
      return;
    }
    if (failed) html += '<div class="empty-note">' + esc(sorry + ' ' + (isNative() ? '폰' : '이 기기') + '에 적어 둔 것만 보여 드립니다.') + '</div>';
    // rows: 최신순. 그래프는 과거→현재(오름차순)로.
    var all = (HIST_COMPACT && !failed) ? rows.concat(archRows) : rows;     // 오래된 달까지 합친 표시용 목록
    var asc = all.slice().sort(function (a, b) { return a.log_date < b.log_date ? -1 : 1; });
    var cutD = (HIST_COMPACT && chartSpan) ? daysAgoStr(chartSpan - 1) : '';
    var inSpan = function (r) { return !cutD || r.log_date >= cutD; };
    var gluc = asc.filter(function (r) { return inSpan(r) && isSet(r.fasting_glucose); }).map(function (r) { return { d: r.log_date, v: +r.fasting_glucose, s: srcOf(r) }; });
    var wt = asc.filter(function (r) { return inSpan(r) && isSet(r.weight); }).map(function (r) { return { d: r.log_date, v: +r.weight }; });
    if (!failed) {
      if (HIST_COMPACT) html += spanChips();
      html += chartCard('공복혈당', 'mg/dL', gluc, '#22D3EE', [70, 140]);
      html += chartCard('체중', 'kg', wt, '#8B5CF6', null, 4);   // 최소 y축 폭 4kg: 미세 변동이 절벽처럼 과장되지 않게
    }
    html += '<div class="hsec">날짜별 기록 <small>' + (HIST_COMPACT ? '최근 30일 안의 날짜는 눌러서 고칠 수 있습니다' : '날짜를 누르면 그날 기록을 고칠 수 있습니다') + '</small></div><div class="list hlist">';
    // 최근 GAP_DAYS 일 안에서 통째로 빠진 날도 줄로 보여 준다(눌러서 적기) — 오늘은 「오늘 기록」 탭이 있으니 제외
    var have = {}, list = rows.slice(), t = todayStr();
    rows.forEach(function (r) { have[r.log_date] = 1; });
    if (!failed) {
      for (var i = 1; i <= GAP_DAYS; i++) { var gd = daysAgoStr(i); if (!have[gd]) list.push({ log_date: gd, _gap: 1 }); }
      list.sort(function (a, b) { return a.log_date < b.log_date ? 1 : -1; });
    }
    if (!HIST_COMPACT || failed) {
      list.forEach(function (r) { html += r._gap ? gapRow(r.log_date) : dayRow(r, !!ov.pend[r.log_date], r.log_date === t); });
    } else {
      var openFrom = daysAgoStr(RECENT_OPEN_DAYS - 1), months = [], mi = {};
      var addM = function (r) {
        var mk = r.log_date.slice(0, 7);
        if (!(mk in mi)) { mi[mk] = months.length; months.push({ k: mk, rows: [] }); }
        months[mi[mk]].rows.push(r);
      };
      list.forEach(function (r) {
        if (r.log_date >= openFrom) { html += r._gap ? gapRow(r.log_date) : dayRow(r, !!ov.pend[r.log_date], r.log_date === t); return; }
        if (!r._gap) addM(r);
      });
      archRows.forEach(addM);
      months.forEach(function (m) {
        var on = !!monthOpen[m.k];
        html += monthHead(m, on, m.k === openFrom.slice(0, 7));
        if (on) m.rows.forEach(function (r) { html += dayRow(r, !!ov.pend[r.log_date], r.log_date === t); });
      });
      if (archBusy && !archAt) html += '<div class="empty-note">이전 달 기록을 가져오고 있습니다…</div>';
      else if (archFail) html += '<div class="empty-note">이전 달 기록은 불러오지 못했습니다. 「기록 보기」를 다시 눌러 주십시오.</div>';
    }
    html += '</div>';
    host.innerHTML = html;
    Array.prototype.forEach.call(host.querySelectorAll('.hday[data-date]'), function (b) {
      b.addEventListener('click', function () { openDate(b.getAttribute('data-date')); });
    });
    Array.prototype.forEach.call(host.querySelectorAll('.hmonth[data-month]'), function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-month'); monthOpen[k] = monthOpen[k] ? 0 : 1; drawHistory(false);
      });
    });
    Array.prototype.forEach.call(host.querySelectorAll('.hspan[data-span]'), function (b) {
      b.addEventListener('click', function () { chartSpan = +b.getAttribute('data-span'); drawHistory(false); });
    });
  }
  function spanChips() {
    return '<div class="hspans" role="group" aria-label="그래프 기간">' + CHART_SPANS.map(function (c) {
      return '<button type="button" class="hspan' + (c.k === chartSpan ? ' on' : '') + '" data-span="' + c.k + '" aria-pressed="' + (c.k === chartSpan) + '">' + c.t + '</button>';
    }).join('') + '</div>';
  }
  // 달 머리줄: 「체중 평균 70.3 (68.9~71.2) · 기록 12일」 - 달을 누르면 그 달의 날짜 줄이 펼쳐진다
  function monthHead(m, on, partial) {
    var ws = m.rows.filter(function (r) { return isSet(r.weight); }).map(function (r) { return +r.weight; });
    var p = m.k.split('-');
    var sum = '기록 ' + m.rows.length + '일';
    if (ws.length) {
      var av = ws.reduce(function (a, b) { return a + b; }, 0) / ws.length;
      sum = '체중 평균 ' + av.toFixed(1) + ' (' + Math.min.apply(null, ws).toFixed(1) + '~' + Math.max.apply(null, ws).toFixed(1) + ') · ' + sum;
    }
    return '<button type="button" class="card hday hmonth' + (on ? ' on' : '') + '" data-month="' + m.k + '" aria-expanded="' + on + '">' +
      '<div class="hday-top"><b>' + p[0] + '년 ' + (+p[1]) + '월' + (partial ? ' · ' + RECENT_OPEN_DAYS + '일 이전' : '') + '</b>' +
      '<span class="hday-r"><svg class="hday-chev hmonth-chev"><use href="#i-chev-r"/></svg></span></div>' +
      '<div class="hday-meal">' + esc(sum) + '</div></button>';
  }
  // 점이 많으면 주(월요일 시작)→월 평균으로 줄인다. 반환 {pts, unit} (unit: '' | '주간' | '월간')
  function condense(pts) {
    if (pts.length <= 45) return { pts: pts, unit: '' };
    function bucket(keyOf) {
      var o = [], idx = {};
      pts.forEach(function (q) {
        var k = keyOf(q.d);
        if (!(k in idx)) { idx[k] = o.length; o.push({ d: q.d, s: 0, n: 0 }); }
        var b = o[idx[k]]; b.s += q.v; b.n++;
      });
      return o.map(function (b) { return { d: b.d, v: Math.round(b.s / b.n * 10) / 10 }; });
    }
    var wk = bucket(function (d) { return Math.floor((dayNum(d) + 3) / 7); });
    if (wk.length <= 120) return { pts: wk, unit: '주간' };
    return { pts: bucket(function (d) { return d.slice(0, 7); }), unit: '월간' };
  }
  function dayRow(r, pend, isToday) {
    var bits = [];
    if (isSet(r.fasting_glucose)) bits.push('<span class="hb glu">혈당 ' + esc(r.fasting_glucose) + (srcOf(r) ? ' <small class="hbsrc">· ' + GLU_SRC[srcOf(r)] + '</small>' : '') + '</span>');
    else if (isMeasSkipped(r, 'fasting_glucose')) bits.push('<span class="hb">혈당 ' + MEASURE_SKIP + '</span>');
    if (isSet(r.weight)) bits.push('<span class="hb wt">체중 ' + esc(r.weight) + '</span>');
    else if (isMeasSkipped(r, 'weight')) bits.push('<span class="hb">체중 ' + MEASURE_SKIP + '</span>');
    if (isSet(r.sleep_hours)) bits.push('<span class="hb">수면 ' + esc(fmtSleep(+r.sleep_hours)) + '</span>');
    var med = [];
    if (r.med_morning === true) med.push('아침'); if (r.med_evening === true) med.push('저녁');
    if (med.length) bits.push('<span class="hb ok">약 ' + med.join('·') + '</span>');
    if (r.supplement === true) bits.push('<span class="hb ok">영양제</span>');
    // v9.5.1: 「안 먹음」 끼니는 어느 끼니인지 붙여 적는다(「아침 안 먹음」) — 음식 이름 사이에서 뜻이 헷갈리지 않게
    var meals = [];
    ['breakfast', 'lunch', 'dinner', 'snack'].forEach(function (mk) {
      var m = r[mk]; if (!isSet(m)) return;
      meals.push(skipOn(mk, m) ? SHORT[mk] + ' ' + String(m).replace(/^\s+|\s+$/g, '') : m);
    });
    if (EXERCISE_TAB_ON && isSet(r.exercise)) meals.push('운동 ' + r.exercise);
    var mealLine = meals.length ? '<div class="hday-meal">' + esc(meals.join(' / ')) + '</div>' : '';
    var ro = HIST_COMPACT && r.log_date < daysAgoStr(HIST_DAYS - 1);     // 30일 넘은 옛 기록: 고칠 수 없으니 누르는 줄·화살표 없이 보기만
    return '<' + (ro ? 'div' : 'button type="button"') + ' class="card hday' + (ro ? ' hro' : '') + '"' + (ro ? '' : ' data-date="' + esc(r.log_date) + '" aria-label="' + esc(fmtDayShort(r.log_date)) + ' 기록 ' + (isToday ? '열기' : '고치기') + '"') + '>' +
      '<div class="hday-top"><b>' + esc(fmtDayLabel(r.log_date)) + '</b>' +
      '<span class="hday-r">' + (pend ? '<em class="hpend on">' + esc(hereWord()) + '</em>' : '') + (ro ? '' : '<svg class="hday-chev"><use href="#i-chev-r"/></svg>') + '</span></div>' +
      (bits.length ? '<div class="hbadges">' + bits.join('') + '</div>' : '<div class="hday-meal" style="color:var(--dim)">기록 일부만</div>') +
      mealLine + '</' + (ro ? 'div' : 'button') + '>';
  }
  function gapRow(dateStr) {
    return '<button type="button" class="card hday hgap" data-date="' + esc(dateStr) + '" aria-label="' + esc(fmtDayShort(dateStr)) + ' 기록 적기">' +
      '<div class="hday-top"><b>' + esc(fmtDayLabel(dateStr)) + '</b>' +
      '<span class="hday-r"><span class="hgap-tx">기록 없음 · 눌러서 적기</span><svg class="hday-chev"><use href="#i-chev-r"/></svg></span></div></button>';
  }
  // 순수 SVG 라인 차트(외부 라이브러리 없음). pts: [{d,v}], fixRange: [min,max] 또는 null(자동).
  // 그래프 아래 기간 글: 기간 칩이 3개월 이상이면(30일이 아니면) 연도를 붙인다
  function footDay(d) { return (HIST_COMPACT && chartSpan !== 30 ? d.slice(0, 4) + '년 ' : '') + fmtDayLabel(d).replace(/ · .*/, ''); }
  function chartCard(title, unit, pts, color, fixRange, minSpan) {
    var head = '<div class="hchart-h"><span>' + title + ' <small>' + unit + '</small></span>';
    if (!pts.length) return '<div class="card hchart">' + head + '</div><div class="hchart-empty">아직 ' + title + ' 기록이 없습니다.</div></div>';
    var rawN = pts.length, cd = HIST_COMPACT ? condense(pts) : { pts: pts, unit: '' };
    var last = pts[pts.length - 1];
    pts = cd.pts;
    head += '<b class="hchart-last">' + last.v + '<small> ' + unit + '</small></b></div>';
    var W = 320, H = 120, PADL = 34, PADR = 8, PADT = 12, PADB = 20;
    var vals = pts.map(function (p) { return p.v; });
    var mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
    if (fixRange) { mn = Math.min(mn, fixRange[0]); mx = Math.max(mx, fixRange[1]); }
    if (mn === mx) { mn -= 1; mx += 1; }
    // 최소 y축 폭 확보: 데이터 변동이 아주 작아도 절벽처럼 과장돼 보이지 않게(2026-09-20)
    if (minSpan && (mx - mn) < minSpan) { var mid = (mn + mx) / 2; mn = mid - minSpan / 2; mx = mid + minSpan / 2; }
    var pad = (mx - mn) * 0.12; mn -= pad; mx += pad;
    var n = pts.length;
    function X(i) { return PADL + (n === 1 ? (W - PADL - PADR) / 2 : (i * (W - PADL - PADR) / (n - 1))); }
    function Y(v) { return PADT + (mx - v) / (mx - mn) * (H - PADT - PADB); }
    var d = '', dots = '';
    // v9.39: 채혈과 리브레2 값이 한 그래프에 섞여 있을 때만(평균으로 줄이지 않은 경우) 점 모양으로 가른다 — 리브레2 = 채운 점, 채혈 = 속 빈 점
    var hasC = false, hasB = false;
    if (GLUCOSE_SRC_ON && !cd.unit) pts.forEach(function (p) { if (p.s === 'cgm') hasC = true; else if (p.s === 'blood') hasB = true; });
    var mixed = hasC && hasB;
    pts.forEach(function (p, i) {
      d += (i === 0 ? 'M' : 'L') + X(i).toFixed(1) + ' ' + Y(p.v).toFixed(1) + ' ';
      if (n <= 60) {
        if (mixed && p.s === 'blood') dots += '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(p.v).toFixed(1) + '" r="3.4" fill="' + color + '" fill-opacity=".14" stroke="' + color + '" stroke-width="2"/>';
        else dots += '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(p.v).toFixed(1) + '" r="2.6" fill="' + color + '"/>';
      }
    });
    // y축 눈금 2개(최소/최대 근사)
    var yTop = Math.round(mx), yBot = Math.round(mn);
    var grid =
      '<line x1="' + PADL + '" y1="' + PADT + '" x2="' + (W - PADR) + '" y2="' + PADT + '" class="hgrid"/>' +
      '<line x1="' + PADL + '" y1="' + (H - PADB) + '" x2="' + (W - PADR) + '" y2="' + (H - PADB) + '" class="hgrid"/>' +
      '<text x="4" y="' + (PADT + 4) + '" class="hax">' + yTop + '</text>' +
      '<text x="4" y="' + (H - PADB + 4) + '" class="hax">' + yBot + '</text>';
    var area = 'M' + X(0).toFixed(1) + ' ' + (H - PADB) + ' ' +
      pts.map(function (p, i) { return 'L' + X(i).toFixed(1) + ' ' + Y(p.v).toFixed(1); }).join(' ') +
      ' L' + X(n - 1).toFixed(1) + ' ' + (H - PADB) + ' Z';
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="hsvg" preserveAspectRatio="none">' +
      grid +
      '<path d="' + area + '" fill="' + color + '" opacity="0.10"/>' +
      '<path d="' + d.trim() + '" fill="none" stroke="' + color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' +
      dots + '</svg>';
    return '<div class="card hchart">' + head + svg +
      '<div class="hchart-foot">' + (cd.unit ? '기록 ' + rawN + '일 · ' + cd.unit + ' 평균 · ' : '최근 ' + n + '일 · ') + footDay(pts[0].d) + ' → ' + footDay(last.d) + '</div>' +
      (mixed ? '<div class="hchart-key"><span style="color:' + color + '">●</span> 리브레2 <span style="color:' + color + '">○</span> 채혈 · 방식이 달라 견주기 어렵습니다</div>' : '') + '</div>';
  }

  /* ============================ 탭 전환 / 진입 ============================ */
  // which: 'today'(오늘 입력) | 'history'(기록 보기 목록) | 'past'(지난 날짜 고치는 중 — 입력 화면이지만 「기록 보기」 쪽 불을 켠다)
  function switchTab(which) {
    var tT = $('hTabToday'), tH = $('hTabHistory'), pT = $('hToday'), pH = $('hHistory');
    var histOn = which !== 'today', listOn = which === 'history';
    if (tH) tH.classList.toggle('on', histOn);
    if (tT) tT.classList.toggle('on', !histOn);
    if (pT) pT.style.display = listOn ? 'none' : '';
    if (pH) pH.style.display = listOn ? '' : 'none';
    if (listOn) renderHistory();
    try { if (global.HealthVoice && global.HealthVoice.onTab) global.HealthVoice.onTab(which); } catch (e) {}      // v9.64: 「말로 기록」 알약은 입력 화면에서만
  }

  function init(opts) {
    if (opts && opts.toast) _toast = opts.toast;
    if (inited) return;
    inited = true;
    if ($('hTabToday')) $('hTabToday').addEventListener('click', function () { open(); });
    if ($('hTabHistory')) $('hTabHistory').addEventListener('click', function () { flushSaveTimer(); switchTab('history'); });
    // 밀린 칸 자동으로 다시 올리기: 연결이 돌아왔을 때 · 앱으로 돌아왔을 때 · 앱을 켰을 때(조금 뒤)
    //   앱으로 돌아올 때마다 날짜가 넘어갔는지부터 본다(밤새 뒤에 있다가 아침에 다시 연 경우 — 어제 날짜에 오늘 것을 적지 않게).
    global.addEventListener('online', wake);
    var onBack = function () { if (document.hidden) return; dayCheck(); wake(); };
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; } return; }
      onBack();
    });
    global.addEventListener('focus', onBack);
    global.addEventListener('pageshow', onBack);
    document.addEventListener('resume', onBack);                                   // 폰 앱(Capacitor)이 앞으로 돌아올 때
    try {
      var CA = global.Capacitor && Capacitor.Plugins && Capacitor.Plugins.App;
      if (CA && CA.addListener) CA.addListener('appStateChange', function (st) { if (st && st.isActive) onBack(); });
    } catch (e) {}
    armMidnight();
    setTimeout(function () { if (pendList().length) flush(); }, 4000);
  }

  /* ---------- 날짜 넘어감 ----------
   * 화면 맨 위 날짜와 실제 저장 날짜는 늘 같은 값(rec.log_date)이다. 문제는 「오늘 기록」을 켜 둔 채 자정이 지나는 경우 —
   * 그 화면은 어제 날짜의 기록인데 「오늘」처럼 보인다. 그래서 ① 자정에 맞춘 타이머 ② 앱으로 돌아올 때 ③ 건강 탭을 다시 열 때(open)
   * ④ 값을 넣기 직전(bindToday 의 moved)에 확인해, 「오늘 기록」이었으면 안 올라간 것을 먼저 보내고 오늘 날짜로 새로 연다.
   * 「지난 날짜 고치는 중」은 일부러 고른 날짜라 그대로 둔다(「어제·그제」 꼬리표만 새로 그린다). */
  var paintedDay = '', midTimer = null;
  function dayCheck() {
    var t = todayStr();
    if (!rec || paintedDay === t) return false;
    if (!healthShown()) return false;               // 건강 화면 밖 — 다음에 열 때 open() 이 오늘로 연다
    var pT = $('hToday'), listOn = !!(pT && pT.style.display === 'none');
    if (listOn) { paintedDay = t; switchTab('history'); return true; }        // 기록 보기 목록: 「오늘·어제」 꼬리표를 새로
    if (mode === 'today' && rec.log_date !== t) { open(); return true; }      // open() 이 기다리던 저장을 먼저 보내고 오늘로 연다
    softRender();                                                             // 지난 날짜 고치는 중 — 날짜는 그대로
    return false;
  }
  function armMidnight() {
    if (midTimer) clearTimeout(midTimer);
    midTimer = setTimeout(function () { try { dayCheck(); wake(); } catch (e) {} armMidnight(); }, msToMidnight() + 1500);
  }

  // 서버의 최근 30일을 한 번 받아: 지금 날짜의 값 맞추기 + ＋/− 시작값 + 기록 보기 사본
  function refreshFromServer() {
    var r = rec, ds = rec.log_date;
    return listRange(daysAgoStr(HIST_DAYS - 1), todayStr(), false).then(function (rows) {
      rangeRows = rows.slice().sort(function (a, b) { return a.log_date < b.log_date ? 1 : -1; });
      lastRemember();
      if (rec !== r) return;
      var res = applyServer(r, findRow(ds));
      persist(r);
      tellLost(res.lost, ds);
      softRender();                                 // 값이 안 바뀌었어도 「지난 기록」 안내는 새로 그린다
      if (res.push.length) syncDate(ds).then(function (st) { if (st === 'pending') flush(); });
    }, function (e) {
      lastFail = failKind(e);
      if (rec === r) paintState();
      if (pendList().length && lastFail === 'net') flush();
    });
  }

  // 화면이 열릴 때 호출: 폰에 적어 둔 값으로 즉시 렌더 → 서버 값과 맞춤
  function open() {
    flushSaveTimer();
    var ds = todayStr();
    rec = loadLocal(ds, true) || blankRecord(ds);
    mode = 'today'; openMeals = {}; skipPrev = {}; foldAnim = {}; ydayNoteClear();
    switchTab('today');
    renderToday();
    var fresh = refreshFromServer();
    // O-0616: 건강을 열 때 케이 맞이 영상 한 번(2편 이상 받아 둔 기기 · 10분 안에 또 나오지 않음 · 끝나면 지금 그림).
    //   서버 값을 받아 화면을 다시 그린 「뒤」에 튼다(그리는 중에 틀면 머리줄이 새로 그려지며 영상이 사라진다) — 서버가 느리면 1.2초만 기다린다.
    try {
      if (global.KClips) {
        var go = function () { try { if (mode === 'today') global.KClips.play('health', $('kscHealth'), { delay: 350, key: 'open', find: function () { return $('kscHealth'); } }); } catch (e) {} };
        Promise.race([Promise.resolve(fresh).catch(function () {}), new Promise(function (r) { setTimeout(r, 1200); })]).then(go);
      }
    } catch (e) {}
  }
  // 지난 날짜 고치기: 「기록 보기」의 날짜 줄에서 연다. 최근 30일 안 · 미래 불가. 오늘 날짜면 그냥 「오늘 기록」.
  function openDate(ds) {
    var t = todayStr();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ds || '')) return;
    if (ds === t) { open(); return; }
    if (ds > t) { _toast('아직 오지 않은 날짜는 적을 수 없습니다.'); return; }
    if (ds < daysAgoStr(HIST_DAYS - 1)) { _toast('최근 30일 안의 날짜만 고칠 수 있습니다.'); return; }
    flushSaveTimer();
    var r = loadLocal(ds, false) || blankRecord(ds);
    var row = findRow(ds);
    if (row) applyServer(r, row);                   // 방금 본 목록의 값으로 먼저 그리고
    rec = r; mode = 'past'; openMeals = {}; skipPrev = {}; foldAnim = {}; ydayNoteClear();
    switchTab('past');
    renderToday();
    try { global.scrollTo(0, 0); } catch (e) {}
    listOne(ds, false).then(function (fresh) {      // 그날 행을 한 번 더 읽어 맞춘다(다른 기기에서 그 사이 고쳤을 수 있다)
      putRow(fresh);
      if (rec !== r) return;
      var res = applyServer(r, fresh);
      persist(r);
      tellLost(res.lost, ds);
      if (res.changed) softRender(); else paintState();
      if (res.push.length) syncDate(ds).then(function (st) { if (st === 'pending') flush(); });
    }, function (e) { lastFail = failKind(e); if (rec === r) paintState(); });
  }

  // 연동 암호를 막 넣었을 때(app.js): 지난 날짜를 고치던 중이면 그 화면에 머문 채 다시 올리고, 아니면 오늘 기록을 다시 불러온다.
  function resume() {
    if (mode === 'past' && rec) { lastFail = ''; paintState(); wake(); return; }
    open();
  }
  // [뒤로](화면 단추·폰 뒤로가기): 지난 날짜를 고치던 중이면 「기록 보기」 목록으로 한 단계만 돌아간다(true). 그 밖에는 app.js 가 홈으로 보낸다(false).
  function back() {
    try { if (global.HealthVoice && global.HealthVoice.back && global.HealthVoice.back()) return true; } catch (e) {}      // v9.64: 「말로 기록」 시트가 열려 있으면 그것부터 닫는다
    var pT = $('hToday');
    if (mode === 'past' && rec && pT && pT.style.display !== 'none') {
      flushSaveTimer(); switchTab('history');
      return true;
    }
    return false;
  }

  /* ============================ v9.64(O-0693) 말로 기록 — health-voice.js 가 쓰는 작은 문 ============================ */
  var voicePeeked = {};                           // 날짜 → {row}: 방금 서버에서 읽은 그날 행(못 읽은 날짜는 없다)
  function kstHour() { var n = Date.now(); return new Date(n + tzMs(n)).getUTCHours(); }
  function voiceCtx() {
    if (!rec) return null;
    var learned = Object.keys(foodsGet('meal')).filter(function (f) { return !isSkip(f); });
    return { screen: rec.log_date, mode: mode, today: todayStr(), hour: kstHour(), chips: BASE_FOODS.slice(), learned: learned };
  }
  function withTimeout(p, ms) {
    return new Promise(function (res, rej) {
      var t = setTimeout(function () { rej(new Error('TIMEOUT')); }, ms);
      p.then(function (v) { clearTimeout(t); res(v); }, function (e) { clearTimeout(t); rej(e); });
    });
  }
  // 그날 기록을 읽어 카드가 견줄 값을 만든다: {ok, vals:{칸:값}, meas:{혈당·체중 「측정 안 함」 여부}, note}
  //   서버 값 + 아직 안 올라간(폰에만 있는) 칸은 폰 값이 이긴다. 서버를 못 읽으면: 오늘 것은 폰 기록과 견주고 이유를 밝히며, 그 밖의 날짜는 ok:false(저장을 막는다).
  function voicePeek(ds) {
    var l = (rec && rec.log_date === ds) ? rec : loadLocal(ds, ds === todayStr());
    function mk(vals, note) {
      var ms = {};
      Object.keys(SKIPPABLE).forEach(function (k) { ms[k] = isMeasSkipped({ skips: vals.skips, fasting_glucose: vals.fasting_glucose, weight: vals.weight }, k); });
      return { ok: true, vals: vals, meas: ms, note: note || '' };
    }
    return withTimeout(listOne(ds, true), 9000).then(function (row) {
      voicePeeked[ds] = { row: row || null };
      if (row) putRow(row);
      var vals = {};
      FIELDS.forEach(function (k) { vals[k] = row ? norm(row[k]) : null; });
      if (l) dirtyKeys(l, true).forEach(function (k) { vals[k] = norm(l[k]); });
      return mk(vals, '');
    }, function (e) {
      delete voicePeeked[ds];
      if (ds !== todayStr()) return { ok: false };
      var vals = {};
      FIELDS.forEach(function (k) { vals[k] = l ? norm(l[k]) : null; });
      return mk(vals, (e && e.badpass ? '연동 암호가 없어 ' : '') + '서버 값은 확인하지 못했습니다. 이 폰의 기록과 견주었습니다');
    });
  }
  function voiceLastWeight(ds) { var l = lastBefore('weight', ds); return l ? l.v : null; }
  function voiceSay(text) {
    var sc = $('kscHealth'); if (!sc) return;
    if (global.KScene) global.KScene.set(sc, 'idle', text, { quiet: true });
    else { var p = $('hSay'); if (p) p.textContent = text; }
  }
  function voiceUnsay() { if (rec) paintSay(false); }
  // 적을 기록 객체: 화면에 떠 있는 날짜면 그것, 아니면 폰에 적어 둔 것(없으면 빈 기록). 방금 읽은 서버 행과 칸 단위로 맞춘 뒤 쓴다.
  function voiceTarget(ds) {
    var r = (rec && rec.log_date === ds) ? rec : (loadLocal(ds, ds === todayStr()) || blankRecord(ds));
    var pk = voicePeeked[ds];
    if (pk) { var res = applyServer(r, pk.row); tellLost(res.lost, ds); }
    return r;
  }
  function voiceNone(k) { return k === 'snack' ? '없음' : k === 'exercise' ? EXERCISE_NONE : SKIP; }
  function voiceIsNone(k, v) { return k === 'snack' ? (typeof v === 'string' && v.replace(/\s+/g, '') === '없음') : k === 'exercise' ? (typeof v === 'string' && v.replace(/\s+/g, '') === '안함') : skipOn(k, v); }
  function voiceOne(r, o, learned) {
    var k = o.k;
    if (k === 'exercise' && !EXERCISE_TAB_ON) return;
    if (o.skip) {                                 // 「측정 안 함」 — 칩을 누른 것과 같다(숫자는 비우고 이름표만)
      if (!SKIPPABLE[k]) return;
      if (isSet(r[k])) skipPrev['m|' + r.log_date + '|' + k] = r[k];
      setField(r, k, null); setMeasSkip(r, k, true);
    } else if (o.type === 'num') {
      var nv = (k === 'fasting_glucose') ? Math.round(o.v) : Math.round(o.v * 10) / 10;
      setNumber(r, k, nv);                        // 숫자를 넣는 기존 길: 「측정 안 함」 풀림 · 오늘 처음이면 혈당 방식 기본값 저장
      if (k === 'fasting_glucose' && o.glu && GLUCOSE_SRC_ON && GLU_SRC[o.glu]) { setSrc(r, o.glu); rememberSrc(o.glu); srcNote = { d: r.log_date, s: o.glu, until: 0 }; }
    } else if (o.type === 'sleep') {
      setField(r, 'sleep_hours', o.v);
    } else if (o.type === 'bool') {
      setField(r, k, o.v === true);
    } else if (o.type === 'meal') {
      var cur = r[k], nw;
      if (o.none) nw = voiceNone(k);
      else {
        var tk = (o.tokens || []).slice();
        if (o.mode === 'append' && isSet(cur) && !voiceIsNone(k, cur)) {          // 덧붙이기: 이미 적힌 낱말 뒤에 새 낱말만
          var ct = mealTokens(cur);
          tk.forEach(function (x) { if (ct.indexOf(x) < 0) ct.push(x); });
          tk = ct;
        }
        nw = tk.join(', ') || null;
        (o.learn || []).forEach(function (x) { foodBump('meal', x); learned.push(x); });      // 새 음식은 저장하면 칩으로 배운다(손으로 적을 때와 같음)
      }
      setField(r, k, nw);
    }
  }
  // ops = [{date, k, type, v | skip | none/tokens/mode/learn, glu}] → {n, saved: Promise('ok'|'pending'|'nopass'), left(), undo()}
  function voiceApply(ops) {
    var by = {}, order = [], before = rec ? recordedCount() : -1, jobs = [], learned = [];
    ops.forEach(function (o) { if (!by[o.date]) { by[o.date] = []; order.push(o.date); } by[o.date].push(o); });
    order.forEach(function (ds) {
      var r = voiceTarget(ds), prev = {};
      FIELDS.forEach(function (k) { prev[k] = r[k]; });
      by[ds].forEach(function (o) { voiceOne(r, o, learned); });
      var chg = [], after = {};
      FIELDS.forEach(function (k) { after[k] = r[k]; if (!eq(prev[k], r[k])) chg.push(k); });
      jobs.push({ ds: ds, r: r, prev: prev, after: after, chg: chg });
    });
    var onScreen = jobs.some(function (j) { return j.r === rec; });
    jobs.forEach(function (j) { persist(j.r); });
    if (onScreen) { openMeals = {}; renderToday(); lastCount = before; paintSay(true); }      // 9칸이 이 저장으로 막 찼으면 평소처럼 케이가 한마디(기존 반응 그대로)
    function worst(sts) { return sts.indexOf('nopass') >= 0 ? 'nopass' : sts.indexOf('pending') >= 0 ? 'pending' : 'ok'; }
    var saved = Promise.all(jobs.map(function (j) { return syncDate(j.ds); })).then(function (sts) {
      var w = worst(sts); if (w === 'pending') flush(); return w;
    });
    var undone = false;
    return {
      n: ops.length,
      saved: saved,
      left: function () { return (rec && jobs.some(function (j) { return j.ds === rec.log_date; })) ? REQUIRED.length - recordedCount() : -1; },      // 화면에 떠 있는 날짜에 적었을 때만(그 날의 남은 9칸 수) · 아니면 -1
      undo: function () {
        if (undone) return Promise.resolve('ok');
        undone = true;
        var ps = [];
        jobs.forEach(function (j) {
          var r = (rec && rec.log_date === j.ds) ? rec : (loadLocal(j.ds, j.ds === todayStr()) || j.r);
          j.chg.forEach(function (k) { if (eq(r[k], j.after[k])) setField(r, k, j.prev[k]); });      // 그 사이 또 고친 칸은 건드리지 않는다
          persist(r);
          ps.push(syncDate(j.ds));
        });
        learned.forEach(function (x) { var m = foodsGet('meal'); if (m[x] > 1) m[x]--; else delete m[x]; foodsPut('meal', m); });
        if (rec && jobs.some(function (j) { return j.ds === rec.log_date; })) renderToday();
        return Promise.all(ps).then(function (sts) { var w = worst(sts); if (w === 'pending') flush(); return w; });
      }
    };
  }

  global.HealthTab = { init: init, open: open, openDate: openDate, flush: wake, resume: resume, back: back,
                       voice: { ctx: voiceCtx, peek: voicePeek, apply: voiceApply, say: voiceSay, unsay: voiceUnsay, lastWeight: voiceLastWeight } };
})(window);
