/* ============================================================================
 * jarvis-fix.js — 「자비스」 방 말로 대화: 들은 말 보정 (O-1291, 스마트비서 v10.66)
 * ----------------------------------------------------------------------------
 * 폰 받아쓰기가 자주 틀리는 낱말을 「정해 둔 낱말표」로 바로잡는다. AI 가 아니라 표대로만 바꾼다(0초, 인터넷·자비스 서버 안 씀).
 *   · 틀린말=바른말 한 줄씩. 긴 틀린말부터 바꾼다(짧은 것이 긴 것의 일부를 먼저 망가뜨리지 않게). 코드 K 의 HeardFix 와 같은 방식.
 *   · 바른말은 폰 인식기에 미리 알려 주는 힌트 낱말로도 쓴다(안드로이드 13+ 인식기가 받아 줄 때만 효과 — KSpeech 플러그인이 넘긴다).
 *   · 낱말표에 없는 말·숫자·영문·이름은 바꾸지 않는다. 앞머리 「음·어」 와 끝 문장부호만 정리한다.
 *   · 값은 이 파일 한 곳에만 둔다(PC 쪽에는 두지 않는다). 자비스 AI 로 고치기는 다음 판(2판)이다.
 * 켜고 끄기: app.js 의 스위치 JARVIS_FIX → JarvisChat.init({fix}) → JarvisFix.setOn(). off 면 들은 그대로(공백 정리도 안 함).
 * 시험: module.exports 로 순수 함수를 내놓는다(node 로도 돈다).
 * ==========================================================================*/
(function (global) {
  'use strict';

  /* [추측] 첫 낱말표 — 코드 K 기본 사전 + 사무소 낱말. 실제로 자주 틀리는 말은 써 보며 채운다(들은 그대로는 turn.heard 에 폰 안에만 남는다). */
  var DICT_TEXT = [
    '# 한 줄에 하나씩. 「틀린말=바른말」은 바꿔 주고, 낱말만 적으면 인식기에 미리 알려 줘요.',
    '끌로드코드=클로드 코드',
    '클로드코드=클로드 코드',
    '끌로드=클로드',
    '크로드=클로드',
    '깃 허브=깃허브',
    '스마트 비서=스마트비서',
    '삐엔안=B안',
    '삐엔=B안',
    '자 비스=자비스',
    '자비 스=자비스',
    '차비스=자비스',
    '제이실장=제이 실장',
    '엘실장=엘 실장',
    '엑스실장=엑스 실장',
    '바이오 기초 설계=바이오기초설계',
    '바이오기초 설계=바이오기초설계',
    '바이오 기초설계=바이오기초설계',
    '일호관=1호관',
    '이호관=2호관',
    '자비스', '케이', '제이 실장', '엘 실장', '엑스 실장', '스마트비서', '클로드', '깃허브', '바이오기초설계', '원엑스', '로키드',
    '커밋', '푸시', '브랜치', '빌드', '배포'
  ].join('\n');

  var MAX_LINES = 200, MAX_WORD = 40;
  var ON = true;

  function norm(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }

  /* 낱말표 글 → {rules:[[틀린말,바른말]…](긴 것부터), terms:[…]} */
  function parse(text) {
    var rules = [], terms = [];
    function addTerm(t) { if (t && t.length <= MAX_WORD && terms.indexOf(t) < 0) terms.push(t); }
    var lines = String(text || '').split(/\r?\n/), n = Math.min(lines.length, MAX_LINES), i, line, eq, w, r;
    for (i = 0; i < n; i++) {
      line = norm(lines[i]);
      if (!line || line.charAt(0) === '#') continue;
      eq = line.indexOf('=');
      if (eq < 0) { addTerm(line); continue; }
      w = norm(line.slice(0, eq)); r = norm(line.slice(eq + 1));
      if (!w || !r || w.length > MAX_WORD || r.length > MAX_WORD) continue;
      if (w === r) { addTerm(r); continue; }
      rules.push([w, r]); addTerm(r);
    }
    rules.sort(function (a, b) { return a[0].length !== b[0].length ? b[0].length - a[0].length : (a[0] < b[0] ? -1 : 1); });
    return { rules: rules, terms: terms };
  }
  var D = parse(DICT_TEXT);

  var RE_FILLER = /^(음+|으음+|어+|으+)[\s,.…~]+(?=\S)/;     // 말머리 군소리(「음 …」「어 …」) — 뜻이 있는 「그」「저기」는 건드리지 않는다
  var RE_ASK = /(까요|나요|까|인가요|은가요|는가요|한가요|된가요)$/;
  var RE_END = /[.?!…。？！]$/;

  /* 들은 말 → {text, heard, changes:[[틀린말,바른말]…], filler:bool}. 꺼져 있거나 바꿀 것이 없으면 text === heard */
  function fix(heard) {
    var raw = String(heard == null ? '' : heard);
    var out = { text: raw, heard: raw, changes: [], filler: false };
    if (!ON) return out;
    var s = norm(raw);
    if (!s) return out;
    var i, r, f;
    for (i = 0; i < D.rules.length; i++) {
      r = D.rules[i];
      if (s.indexOf(r[0]) >= 0) { s = s.split(r[0]).join(r[1]); out.changes.push([r[0], r[1]]); }
    }
    if (/^[KkＫ]\s/.test(s)) { s = '케이' + s.slice(1); out.changes.push(['K', '케이']); }       // 문장 맨 앞 한 글자 「K」만(「KTX」 같은 말은 건드리지 않는다)
    for (i = 0; i < 2; i++) {
      f = s.replace(RE_FILLER, '');
      if (f === s) break;
      s = f; out.filler = true;
    }
    s = norm(s).replace(/([.?!])\1+/g, '$1').replace(/\s+([.?!,])/g, '$1');
    if (s && !RE_END.test(s) && /[가-힣]$/.test(s)) s += RE_ASK.test(s) ? '?' : '.';
    if (!s) return { text: raw, heard: raw, changes: [], filler: false };
    out.text = s;
    return out;
  }

  /* 말풍선 아래 한 줄: 「끌로드→클로드 · 깃 허브→깃허브」(3개까지, 넘으면 「 외 N곳」). 고친 곳이 없으면 '' */
  function note(changes, filler) {
    var c = changes || [], parts = [], i;
    for (i = 0; i < c.length && i < 3; i++) parts.push(c[i][0] + '→' + c[i][1]);
    var s = parts.join(' · ');
    if (c.length > 3) s += ' 외 ' + (c.length - 3) + '곳';
    if (filler) s += (s ? ' · ' : '') + '말머리 「음」 뺌';
    return s;
  }

  var Fix = {
    fix: fix, note: note, parse: parse, hints: function () { return D.terms.slice(0, 100); },
    setOn: function (on) { ON = !!on; }, isOn: function () { return ON; }, DICT_TEXT: DICT_TEXT
  };
  global.JarvisFix = Fix;
  if (typeof module !== 'undefined' && module.exports) module.exports = Fix;
})(typeof window !== 'undefined' ? window : globalThis);
