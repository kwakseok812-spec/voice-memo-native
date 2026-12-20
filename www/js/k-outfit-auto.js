/* ============================================================================
 * k-outfit-auto.js — 케이 옷 매일 자동 바꾸기 (O-0616 건 1) · 날짜 계산 + 시작 전 준비
 * ----------------------------------------------------------------------------
 * 이 파일은 두 가지만 한다.
 *  ① 순수 계산(화면·통신 없음 — 노드에서도 그대로 시험): 오늘이 며칠째인지(한국시간 새벽 4시 기준), 그날 입을 옷.
 *     · 모든 기기가 같은 코드·같은 목록(IDS)·같은 씨앗이라 폰과 PC판이 같은 옷을 낸다.
 *     · 39벌이 한 바퀴(v10.34 전에는 20벌). 한 바퀴 안에서는 매일 다른 옷(섞어 놓은 순서대로), 바퀴가 바뀌는 날에도 어제 옷은 안 나온다.
 *  ② 시작 전 준비(early): k-intro.js(시작 인사)보다 먼저 불려, 「오늘 옷」을 이 기기가 이미 입어 본 적이 있으면(인사 계획이 저장돼 있으면)
 *     저장된 옷·인사 계획을 오늘 옷으로 미리 바꿔 둔다 → 시작 인사가 처음부터 오늘 옷으로 나온다. 못 하면 아무것도 건드리지 않는다
 *     (그때는 app.js 가 시작 인사가 끝난 뒤 갈아입힌다 — 시작을 늦추지 않는다).
 * 스위치(이 파일 안): AUTO_EARLY true|false — false 면 ② 를 건너뛴다(① 은 그대로).
 *   OUTFIT_TODAY 'server'|'date'|'off' (O-1087 오늘의 옷) — 'server' = PC가 정한 오늘의 옷(서버 줄)을 따르고 없으면 날짜 규칙 / 'date' = 서버 값을 안 읽고 날짜 규칙(요일·공휴일·성탄)만 / 'off' = v10.52 무작위 한 바퀴.
 * ③ 오늘의 옷 규칙(O-1087): 아래 LIST 가 후보 39벌·묶음·꼬리표의 **유일한 목록**이다(IDS 는 여기서 만든다). 「넣어」 하시면 LIST 에 한 줄만 더하고 LIST_VER 를 올린다.
 *    PC 쪽 규칙 파일(k_today_rules.json)은 voice-memo-collector\k_rules_sync.py 가 이 파일을 읽어 만든다(목록·공휴일·키워드를 두 곳에 적지 않는다).
 * 서버에 두는 「스위치 값」은 app.js 가 다룬다(동기화). 이 파일은 그 값의 기기 사본(KEY_ON·KEY_SINCE)만 읽는다.
 * ==========================================================================*/
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KOutfitAuto = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // O-1425(v11.09) 스위치 K_AUTO72: 'on' = 후보를 39벌 → 71벌(72벌 중 크리스마스 하루 전용 산타걸 제외)로 넓힌다 · 'off' = v11.08 과 똑같은 39벌. PC 규칙 파일(k_rules_sync.py)도 이 파일을 읽으므로 같은 스위치를 따른다.
  //   AUTO72_COSTUME: 'on' = 코스튬 10벌(산타걸 제외)이 쉬는 날 후보에 든다 · 'off' = 코스튬은 후보가 아니다(12/25 산타걸만).
  // O-1425(방침 변경 12/20): 스위치 K_AUTO_RANDOM — 'on' = 날씨·일정·요일을 보지 않고 72벌(산타걸 제외·12/25 고정) 전체에서 날마다 랜덤(날짜만으로 정해 모든 기기·PC가 같은 옷, 어제 옷 안 나옴, 최근 10일 안 겹침) · 'off' = 아래 규칙 방식(K_AUTO72 이하)으로 되돌린다.
  //   K_XMAS_FIXED: 'on' = 12/25 는 산타걸 고정(랜덤 후보에서는 뺀다) · 'off' = 산타걸도 랜덤 후보.
  var K_AUTO_RANDOM = 'on';
  var K_XMAS_FIXED = 'on';
  var K_AUTO72 = 'on';
  var AUTO72_COSTUME = 'on';
  var LIST_VER = K_AUTO72 === 'off' ? 2 : 3;                 // 옷 목록이 늘거나 빠질 때 올린다(그날부터 새 바퀴 순서). v2(O-0986): 일반 옷 19벌 추가 = 39벌 한 바퀴. 옷 목록(서버 묶음)과 같은 순서로 적는다.
  // O-1087: 후보 목록 하나. [옷 열쇠, 묶음, 꼬리표(공백으로 구분)] — 묶음 suit 정장·오피스 / dress 원피스 / evening 이브닝·파티 / mini 미니 원피스 / casual 캐주얼.
  //   꼬리표: calm 차분한 원피스 · cold 추운 날 · rain 눈비 오는 날 · heat 더운 날 · neat 평일 낮 기념일에 어울리는 단정한 옷(calm 포함).
  //   ⚠️ 순서를 바꾸지 않는다(OUTFIT_TODAY='off' 의 한 바퀴 순서가 이 순서와 LIST_VER 로 정해진다). 새 옷은 맨 끝에 한 줄.
  var LIST39 = [
    ['burgundy_suit', 'suit', ''], ['navy_suit', 'suit', 'cold rain'], ['bow_blouse', 'suit', ''], ['champagne_satin_blouse', 'suit', 'neat'],
    ['floral_dress', 'dress', 'calm heat'], ['black_dress', 'dress', 'calm rain'], ['offshoulder', 'casual', ''],
    ['red_evening', 'evening', ''], ['silver_halter', 'evening', ''], ['emerald_one_shoulder', 'dress', 'calm'], ['purple_velvet', 'dress', 'calm cold'],
    ['rosegold_sequin', 'evening', ''], ['sapphire_mandarin', 'dress', 'calm rain'],
    ['white_bodycon', 'dress', 'heat'], ['navy_wrap', 'dress', 'calm rain'], ['camel_knit_bodycon', 'dress', 'calm cold'], ['black_mini', 'mini', ''],
    ['cobalt_tube', 'dress', 'heat'], ['champagne_slit_gown', 'evening', ''], ['white_vneck_gown', 'evening', ''],
    // v2(O-0986): 새 일반 옷 19벌(정장·블라우스 2 · 원피스·드레스 12 · 캐주얼 5)
    ['winter_coat', 'casual', 'cold'], ['white_shirt_pencil', 'suit', ''],
    ['black_backless_gown', 'evening', ''], ['wine_satin_slip', 'dress', ''], ['red_velvet_mini', 'mini', ''], ['red_offshoulder_bodycon', 'mini', ''], ['black_leather_mini_dress', 'mini', ''], ['gold_sequin_halter', 'evening', ''],
    ['black_cutout_bodycon', 'mini', ''], ['black_blazer_dress', 'suit', 'cold rain neat'], ['red_silk_qipao', 'mini', ''], ['pink_satin_bustier', 'mini', ''], ['lavender_satin_slip', 'mini', ''], ['white_halter_leather_skirt', 'casual', 'heat'],
    ['crop_tee_denim', 'casual', ''], ['crop_top_leggings', 'casual', ''], ['grey_offshoulder_knit', 'mini', 'cold'], ['black_turtleneck_knit', 'mini', 'cold'], ['black_leather_jacket', 'casual', '']
  ];
  // O-1425(v11.09) 새로 넣는 32벌 — 분류표는 _jobs_output\20261220_k_avatar\phase2\CLASSIFY_72.md. 묶음 costume = 쉬는 날에만(AUTO72_COSTUME 이 켜졌을 때), casual = 쉬는 날에만(K_AUTO72 가 켜졌을 때).
  //   평일 낮·회의 후보(suit·dress·mini)에는 단정한 옷만 넣고, 많이 드러나는 옷은 evening(쉬는 날·저녁 기념일)으로 보냈다(제이 검토 뒤 케이가 25·10·13·24·42·45번을 evening 으로 옮김).
  var NEW_AUTO = [
    ['navy_pantsuit', 'suit', 'neat'], ['white_shirt_black_pencil_skirt', 'evening', ''],
    ['sleeveless_deepv_blazer_mini', 'evening', ''], ['red_wrap_dress', 'evening', ''],
    ['floral_sundress_straw_hat', 'evening', ''], ['ivory_knit_pleated_skirt', 'dress', 'calm cold'], ['black_turtleneck_check_skirt', 'dress', 'calm cold neat'],
    ['offshoulder_knit_mini_kneeboots', 'evening', 'cold'], ['wine_deepv_knit_wrap_mini', 'evening', 'cold'],
    ['sheer_black_blouse_slit_pencil', 'evening', ''], ['red_satin_shirt_leather_pencil', 'evening', ''], ['offshoulder_corset_slacks', 'evening', ''],
    ['crop_blazer_lace_bralette_mini', 'evening', ''], ['black_halter_deepv_jumpsuit', 'evening', ''], ['emerald_satin_slit_gown', 'evening', ''],
    ['white_shirtdress_corset_stockings', 'evening', ''], ['lace_blouse_leather_corset_skirt', 'evening', ''],
    ['black_tubetop_denim_shorts', 'casual', 'heat'], ['yellow_raincoat', 'casual', 'rain'], ['white_puffer_red_scarf', 'casual', 'cold'],
    ['gray_hoodie_joggers', 'casual', ''], ['navy_satin_pajama', 'casual', '']
  ];
  var NEW_COSTUME = [
    ['flight_attendant', 'costume', ''], ['police_costume', 'costume', ''], ['nurse_costume', 'costume', ''], ['maid_costume', 'costume', ''], ['cheerleader', 'costume', ''],
    ['racing_model', 'costume', ''], ['bunny_girl', 'costume', ''], ['catsuit_cat_ears', 'costume', ''], ['devil_costume', 'costume', ''], ['angel_costume', 'costume', '']
  ];
  var LIST = K_AUTO72 === 'off' ? LIST39 : LIST39.concat(NEW_AUTO, AUTO72_COSTUME === 'on' ? NEW_COSTUME : [], [['santa_girl', 'xmas', '']]);   // 산타걸(xmas)은 규칙 방식의 어느 후보 묶음에도 들지 않는다(12/25 전용)
  var IDS = LIST.map(function (x) { return x[0]; });
  // 코스튬 9벌은 자동 바꾸기에 넣지 않는다(회의·학교에서 화면이 보일 때 저절로 뜨지 않게 — 대표님 답 대기). 넣기로 정해지면 아래 목록을 위 IDS 끝에 이어 붙이고 LIST_VER 를 올린다.
  var COSTUME_IDS = ['bunny_girl', 'santa_girl', 'maid_costume', 'flight_attendant', 'catsuit_cat_ears', 'cheerleader', 'racing_model', 'police_costume', 'devil_costume', 'angel_costume'].concat(K_AUTO72 === 'off' ? [] : ['nurse_costume']);
  var DAY = 86400000;
  var SHIFT = 5 * 3600000;          // 한국시간(+9시간)에서 새벽 4시를 하루의 시작으로(−4시간) = 세계시 기준 +5시간. 기기 시차 설정과 무관
  var AUTO_EARLY = true;
  var KEY_ON = 'smart_k_auto_outfit';     // '1' = 켜짐 (서버 값의 기기 사본)
  var KEY_SINCE = 'smart_k_auto_since';   // 스위치를 켠 날의 날짜 번호 — 그 날 다음 날부터 자동(켠 날은 그대로)
  var KEY_DAY = 'smart_k_auto_day';       // 이미 오늘 옷으로 맞춘 날짜 번호
  var KEY_PICK = 'smart_k_user_pick_at';  // 이 기기에서 마지막으로 직접 옷을 고른 때(ms)
  var KEY_OUTFIT = 'smart_k_outfit', KEY_PLAN = 'smart_k_intro_plan', KEY_PLANS = 'smart_k_intro_plans', KEY_EARLY = 'smart_k_auto_early';
  var DEFAULT_OUTFIT = 'burgundy_suit';

  function dayNum(ms) { return Math.floor((ms + SHIFT) / DAY); }
  function dayStart(d) { return d * DAY - SHIFT; }          // 그 날짜 번호가 시작되는 때(ms) = 한국시간 새벽 4시
  function hash(n) {                                          // 정수 하나를 잘 섞인 32비트로
    var x = (n ^ 0x9e3779b9) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
    return (x ^ (x >>> 16)) >>> 0;
  }
  function rng(seed) {                                        // mulberry32
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function rawPerm(c) {                                       // 바퀴 c 의 섞은 순서(바퀴 경계 보정 전)
    var p = IDS.slice(), r = rng(hash(c * 1000 + LIST_VER));
    for (var i = p.length - 1; i > 0; i--) {
      var j = Math.floor(r() * (i + 1)), t = p[i]; p[i] = p[j]; p[j] = t;
    }
    return p;
  }
  function perm(c) {                                          // 앞 바퀴의 마지막 옷이 이번 바퀴 첫 옷이면 첫째·둘째 칸을 바꿔 「어제와 같은 옷」을 막는다
    var p = rawPerm(c), prevLast = rawPerm(c - 1)[IDS.length - 1];
    if (p[0] === prevLast) { var t = p[0]; p[0] = p[1]; p[1] = t; }
    return p;
  }
  function outfitFor(d) {
    var n = IDS.length, c = Math.floor(d / n), i = d - c * n;
    return perm(c)[i];
  }


  // ---- ③ 오늘의 옷 규칙 (O-1087) — 순수 계산. 같은 입력이면 어느 기기·PC에서든 같은 옷(해시는 FNV-1a 32비트, 풀은 열쇠 순서로 정렬) ----
  var OUTFIT_TODAY = 'server';           // 'server' | 'date' | 'off' — 위 머리말 참고
  var KEY_SRV = 'smart_k_today_srv';     // 서버가 정한 오늘의 옷 사본 {d, id, why} — app.js 가 서버 답을 받을 때 적는다(시작 인사 전 준비가 서버를 기다리지 않고 읽으려고)
  var WEEKDAY_RANGE = 'B';               // 평일 낮 범위: A 단정하게(정장·오피스+차분한 원피스) / B 멋 내기(+몸에 붙는 원피스·미니) / C 과감하게(+이브닝). 서버 값이 없는 날의 날짜 규칙이 쓴다. PC는 규칙 파일의 weekday_range 를 쓴다.
  var XMAS = 'santa_girl';               // 12/25 하루만 코스튬 중 이 한 벌(다른 코스튬은 후보가 아니다)
  var MEET_WORDS = ['회의', '발표', '심사', '평가', '면담', '위원회', '세미나', '강의', '출장'];
  var PARTY_WORDS = ['생일', '기념일', '시상', '만찬'];
  var WHY = { xmas: '크리스마스인 날', party: '기념일이 있는 날', mtg: '회의가 있는 날', eve: '저녁 약속이 있는 날', rain: '눈·비 오는 날', cold: '추운 날', heat: '더운 날', wkend: '쉬는 날', base: '평범한 날' };
  // 쉬는 날(주말은 따로 셈) — 한국 공휴일·대체공휴일. ⚠️ 2027년 음력 명절·대체공휴일은 달력 계산값이라 해마다 확인해 늘린다(없는 날은 평일로 처리된다).
  var KR_HOLIDAYS = ['2026-12-25',
    '2027-01-01', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09', '2027-03-01', '2027-05-05', '2027-05-13', '2027-06-06', '2027-08-15', '2027-08-16',
    '2027-09-14', '2027-09-15', '2027-09-16', '2027-10-03', '2027-10-04', '2027-10-09', '2027-10-11', '2027-12-25', '2027-12-27'];
  function dateStr(d) { return new Date(d * DAY).toISOString().slice(0, 10); }   // 날짜 번호 d → 'YYYY-MM-DD'(그날의 달력 날짜. d 는 한국시간 04시 기준 날짜 번호)
  function monDow(d) { return (((d + 3) % 7) + 7) % 7; }                          // 월=0 … 일=6 (1970-01-01 은 목요일)
  function isRest(d) { return monDow(d) >= 5 || KR_HOLIDAYS.indexOf(dateStr(d)) >= 0; }
  function ofCats(cats, tag) {
    return LIST.filter(function (x) { return cats.indexOf(x[1]) >= 0 && (!tag || (' ' + x[2] + ' ').indexOf(' ' + tag + ' ') >= 0); }).map(function (x) { return x[0]; });
  }
  function restCats() { return K_AUTO72 === 'off' ? ['dress', 'mini', 'evening'] : ['dress', 'mini', 'evening', 'casual'].concat(AUTO72_COSTUME === 'on' ? ['costume'] : []); }   // 쉬는 날 후보 묶음
  function ofTag(tag) { return LIST.filter(function (x) { return (' ' + x[2] + ' ').indexOf(' ' + tag + ' ') >= 0; }).map(function (x) { return x[0]; }); }
  function hash32(s) {
    var h = 0x811c9dc5; s = String(s);
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i) & 0xff; h = Math.imul(h, 0x01000193) >>> 0; }
    return h >>> 0;
  }
  function hasWord(titles, words) { return (titles || []).some(function (t) { return words.some(function (w) { return String(t).indexOf(w) >= 0; }); }); }
  // ---- 랜덤 방식(O-1425 방침 변경): 날짜 번호만으로 정한다 — 후보를 한 바퀴(바퀴마다 새로 섞음) 돌고, 바퀴가 바뀔 때 앞 바퀴 마지막 10일의 옷이 새 바퀴 첫 10일에 오지 않게 자리를 바꾼다.
  var RND_SALT = 777, RND_GAP = 10;
  function rndPool() { return IDS.filter(function (id) { return !(K_XMAS_FIXED !== 'off' && id === XMAS); }); }
  var rndMemo = [];
  function rndPerm(c) {
    var P = rndPool();
    if (rndMemo.length && rndMemo[0].n !== P.length) rndMemo = [];
    while (rndMemo.length <= c) {
      var k = rndMemo.length, p = P.slice(), r = rng(hash(k * 1000 + RND_SALT)), i, j, t;
      for (i = p.length - 1; i > 0; i--) { j = Math.floor(r() * (i + 1)); t = p[i]; p[i] = p[j]; p[j] = t; }
      if (k > 0) {
        var prev = rndMemo[k - 1].p, tail = prev.slice(prev.length - RND_GAP);
        for (i = 0; i < RND_GAP; i++) {
          if (tail.indexOf(p[i]) < 0) continue;
          for (j = RND_GAP; j < p.length; j++) if (tail.indexOf(p[j]) < 0) { t = p[i]; p[i] = p[j]; p[j] = t; break; }
        }
      }
      var o = { n: P.length, p: p }; rndMemo.push(o);
    }
    return rndMemo[c].p;
  }
  function randomFor(d) { var n = rndPool().length, c = Math.floor(d / n); return rndPerm(c)[d - c * n]; }
  // 하루의 옷 하나. ctx = { titles:[일정 제목], late:18시 이후 일정 있음, count:일정 수, feelsMin, tmax, prob, snow, range:'A'|'B'|'C', history:[어제, 그제, …] }
  // 반환 { outfit, why(이유 코드), relax(실제로 뺀 최근 일수 — 7/3/1/0) }. 우선순위: 기념일 > 일정 > 날씨 > 요일. 날씨는 범위 안에서 고르는 옷만 좁힌다.
  function decide(d, ctx) {
    ctx = ctx || {};
    var range = ctx.range || WEEKDAY_RANGE, hist = ctx.history || [], ds = dateStr(d), off = isRest(d);
    if (ds.slice(5) === '12-25' && (K_XMAS_FIXED !== 'off' || K_AUTO_RANDOM === 'off')) return { outfit: XMAS, why: 'xmas', relax: 0 };
    if (K_AUTO_RANDOM !== 'off') return { outfit: randomFor(d), why: 'base', relax: 0 };   // O-1425: 날씨·일정·요일을 보지 않는다(이유 코드 base 는 서버 줄 형식을 그대로 쓰려고)
    var rng, why = off ? 'wkend' : 'base';
    if (off) rng = ofCats(restCats());
    else if (range === 'A') rng = ofCats(['suit']).concat(ofCats(['dress'], 'calm'));
    else if (range === 'C') rng = ofCats(['suit', 'dress', 'mini', 'evening']);
    else rng = ofCats(['suit', 'dress', 'mini']);
    var titles = ctx.titles || [], late = !!ctx.late, count = (ctx.count != null) ? ctx.count : titles.length;
    if (hasWord(titles, PARTY_WORDS)) {
      why = 'party';
      if (late && (off || range === 'C')) rng = ofCats(['evening']);                                   // 저녁 기념일은 이브닝 — 평일은 C 범위일 때만
      else if (off && K_AUTO72 !== 'off') rng = ofCats(['dress', 'mini', 'evening']);                 // 쉬는 날 낮 기념일에는 캐주얼·코스튬이 후보가 아니다(O-1425)
      else if (!off) { var neat = ofTag('calm').concat(ofTag('neat')); rng = rng.filter(function (o) { return neat.indexOf(o) >= 0; }); }   // 평일 낮 기념일은 정장·차분한 원피스 안에서 단정하게
    } else if (!off && (hasWord(titles, MEET_WORDS) || count >= 3)) { why = 'mtg'; rng = ofCats(['suit']); }
    else if (off && K_AUTO72 !== 'off' && (hasWord(titles, MEET_WORDS) || count >= 3)) { why = 'mtg'; rng = ofCats(['suit']); }   // 쉬는 날이라도 회의·발표 일정이 있으면 정장·오피스만(O-1425)
    else if (!off && late) { why = 'eve'; rng = ofTag('calm'); }
    if (off && why === 'wkend' && K_AUTO72 !== 'off' && (late)) rng = ofCats(['dress', 'mini', 'evening']);   // 쉬는 날 저녁 일정이 있으면 캐주얼·코스튬은 후보가 아니다(O-1425)
    var tag = null, wy = '';
    if ((ctx.prob || 0) >= 60 || ctx.snow) { tag = 'rain'; wy = 'rain'; }
    else if (typeof ctx.feelsMin === 'number' && ctx.feelsMin <= 0) { tag = 'cold'; wy = 'cold'; }
    else if (typeof ctx.tmax === 'number' && ctx.tmax >= 30) { tag = 'heat'; wy = 'heat'; }
    if (tag === 'cold' && off && K_AUTO72 === 'off') rng = rng.concat(['winter_coat']);                                   // 쉬는 날 추위에만 캐주얼 겉옷 1벌 허용
    var pool = [], n = 0, ns = [7, 3, 1], k;
    for (k = 0; k < ns.length; k++) {                                                              // 후보가 바닥나면 최근 7일 → 3일 → 어제만 제외
      pool = rng.filter(function (o) { return hist.slice(0, ns[k]).indexOf(o) < 0; });
      if (pool.length) { n = ns[k]; break; }
    }
    if (!pool.length) { pool = rng.filter(function (o) { return o !== hist[0]; }); if (!pool.length) pool = rng.slice(); n = 0; }
    if (tag) {
      var tp = ofTag(tag), np = pool.filter(function (o) { return tp.indexOf(o) >= 0; });
      if (np.length) { pool = np; if (why === 'base' || why === 'wkend') why = wy; }
    }
    pool = pool.slice().sort();
    return { outfit: pool[hash32(ds + ':' + why) % pool.length], why: why, relax: n };
  }
  // 서버 값·일정·날씨 없이 날짜만으로 정하는 옷(폰이 PC 값을 못 받은 날). 「최근 7일 제외」가 어느 기기에서나 같도록, 기준일(CHAIN0)부터 하루씩 이어서 계산한 사슬을 쓴다.
  var CHAIN0 = Math.floor(Date.parse('2026-12-09T00:00:00Z') / DAY);        // 오늘의 옷 첫날(날짜 번호)
  var chain = [];                                                            // chain[i] = CHAIN0+i 일의 날짜 규칙 옷
  function chainAt(d) {
    var i = d - CHAIN0, j, k, h;
    while (chain.length <= i) {
      k = CHAIN0 + chain.length; h = [];
      for (j = 1; j <= 7 && chain.length - j >= 0; j++) h.push(chain[chain.length - j]);
      chain.push(decide(k, { history: h }).outfit);
    }
    return chain[i];
  }
  function autoHistory(d) {                                                  // 어제·그제·… (최대 7일)
    var h = [], j, k;
    if (d <= CHAIN0 || d - CHAIN0 > 4000) return h;                          // 기준일 이전이거나 기기 시계가 터무니없으면 제외 없이
    for (j = 1; j <= 7; j++) { k = d - j; if (k < CHAIN0) break; h.push(chainAt(k)); }
    return h;
  }
  function todayFor(d, ctx) {
    ctx = ctx || {};
    if (!ctx.history) { ctx = Object.assign({}, ctx); ctx.history = autoHistory(d); }
    return decide(d, ctx);
  }
  function mode() { return OUTFIT_TODAY === 'date' || OUTFIT_TODAY === 'off' ? OUTFIT_TODAY : 'server'; }
  function readSrv(d) {
    try {
      var s = JSON.parse(ls(KEY_SRV) || 'null');
      return (s && s.d === d && typeof s.id === 'string' && /^[a-z0-9_]{1,48}$/i.test(s.id)) ? s : null;
    } catch (e) { return null; }
  }
  // 오늘 입을 옷 = { id, why, src:'server'|'date'|'wheel' }
  function target(d) {
    var m = mode();
    if (m === 'off') return { id: outfitFor(d), why: '', src: 'wheel' };
    if (m === 'server') { var s = readSrv(d); if (s) return { id: s.id, why: String(s.why || ''), src: 'server' }; }
    var r = todayFor(d);
    return { id: r.outfit, why: r.why, src: 'date' };
  }
  function reasonText(code) { return WHY[code] || ''; }
  function rulesExport() {                              // PC 쪽 규칙 파일(k_rules_sync.py)이 읽는다 — 목록·키워드·공휴일을 두 곳에 적지 않으려고
    return { list_ver: LIST_VER, list: LIST, costume_ids: COSTUME_IDS, xmas: XMAS, meet_words: MEET_WORDS, party_words: PARTY_WORDS, why: WHY, holidays: KR_HOLIDAYS, weekday_range: WEEKDAY_RANGE, auto72: K_AUTO72 !== 'off', rest_cats: restCats(), cold_coat: K_AUTO72 === 'off', rest_party_cats: K_AUTO72 === 'off' ? null : ['dress', 'mini', 'evening'], rest_meet_suit: K_AUTO72 !== 'off', random_on: K_AUTO_RANDOM !== 'off', xmas_fixed: K_XMAS_FIXED !== 'off', rnd_salt: RND_SALT, rnd_gap: RND_GAP };
  }

  // ---- ② 시작 전 준비 ----
  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function onFor(d) {                                         // 기기 사본 기준: 스위치가 켜져 있고 켠 날 다음 날부터인가
    if (ls(KEY_ON) !== '1') return false;
    var s = parseInt(ls(KEY_SINCE) || '', 10);
    return !isNaN(s) && d > s;
  }
  function early(nowMs) {
    if (!AUTO_EARLY) return null;
    try {
      var now = nowMs == null ? Date.now() : nowMs, d = dayNum(now);
      if (!onFor(d)) return null;
      if (ls(KEY_DAY) === String(d)) return null;                           // 오늘은 이미 맞췄다
      var pick = parseInt(ls(KEY_PICK) || '0', 10) || 0;
      if (pick >= dayStart(d)) return null;                                 // 오늘 직접 고르셨다 → 그대로
      if (mode() === 'server' && !readSrv(d)) return null;                  // 오늘 PC 값을 아직 못 받았다 → 날짜 규칙 옷으로 먼저 갈아입지 않는다(두 번 바뀜 방지). 인사 뒤 app.js 가 서버 답(또는 6초 뒤 날짜 규칙)으로 한 번만 맞춘다
      var tg = target(d).id, cur = ls(KEY_OUTFIT) || DEFAULT_OUTFIT;
      if (cur === tg) return null;
      var plans = null; try { plans = JSON.parse(ls(KEY_PLANS) || 'null'); } catch (e) { plans = null; }
      var p = plans && plans[tg];
      if (!p || p.outfit !== tg) return null;                               // 이 기기가 입어 본 적 없는 옷 → app.js 가 인사 뒤에 갈아입힌다
      lsSet(KEY_OUTFIT, tg);
      lsSet(KEY_PLAN, JSON.stringify(p));
      lsSet(KEY_EARLY, JSON.stringify({ id: tg, d: d }));
      return tg;
    } catch (e) { return null; }
  }

  var api = {
    LIST_VER: LIST_VER, IDS: IDS.slice(), COSTUME_IDS: COSTUME_IDS.slice(), DAY: DAY, SHIFT: SHIFT,
    dayNum: dayNum, dayStart: dayStart, outfitFor: outfitFor, perm: perm,
    LIST: LIST.map(function (x) { return x.slice(); }), WHY: WHY, KR_HOLIDAYS: KR_HOLIDAYS.slice(), WEEKDAY_RANGE: WEEKDAY_RANGE,   // O-1087
    decide: decide, todayFor: todayFor, target: target, autoHistory: autoHistory, isRest: isRest, dateStr: dateStr, hash32: hash32, reasonText: reasonText, mode: mode, rulesExport: rulesExport,
    early: early, onFor: onFor,
    K: { ON: KEY_ON, SINCE: KEY_SINCE, DAY: KEY_DAY, PICK: KEY_PICK, EARLY: KEY_EARLY, PLANS: KEY_PLANS, SRV: KEY_SRV }
  };
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') { try { api.earlyResult = early(); } catch (e) {} }
  return api;
});
