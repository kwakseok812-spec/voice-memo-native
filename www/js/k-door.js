/* O-1087 홈 「케이 대문」 — 홈의 인사 글 자리를 케이가 서 있는 카드 한 장으로(규칙·그림 규격은 설계안 4절).
 *  · 글자: 인사 2줄(#homeGreet 를 그대로 따라가 두 줄로) + 오늘의 옷 알약(옷 이름 + 이유). 일정 건수 줄은 없다(10/29 지움).
 *  · 자세: 안 읽은 소식 report / 지금 만드는 일 desk / 90분 안 일정 note(+말풍선 한 줄) / 그 밖 guide / PC 끊김 sorry. 20초에 한 번 이하로만 바뀐다.
 *  · 배경은 CSS 그라데이션(새벽·낮·저녁·밤) — 새 그림·영상 0. 움직임은 KChar.motionOn()(움직임 끔·저전력·배터리)·「움직임 줄이기」를 따른다.
 *  · 실제 상태 한 줄(#homeSay.ksay-on — PC 끊김·끊긴 녹음·만드는 중)은 숨기지 않고 대문 아래에 그대로 둔다.
 *  O-1181: 겉모습 고르기의 「기본 · 케이 없음」을 고르면(smart_skin='plain') 대문을 만들지 않는다/걷는다(KDoor.mode). 상수 HOME_DOOR 는 그대로 기본값.
 *  스위치(이 파일 맨 위 상수). 되돌리는 길 = HOME_DOOR 를 'off' 로 바꿔 새 번호로 낸다 → v10.52 홈(인사 글) 그대로. 서버·SQL 변경 0. */
(function (w) {
  'use strict';
  var HOME_DOOR = 'big';      // 'big'(300px) | 'low'(230px) | 'off'(대문 없음 = v10.52 홈)
  var DOOR_LIGHT = 'on';      // 'off' = 그림자·빛줄기·역광을 걷는다(실기기에서 무거우면)
  var DOOR_BREATH = 'on';     // 'off' = 숨쉬기·빛줄기 움직임 없음
  var DOOR_POSE = 'on';       // 'off' = 자세 그림은 guide 한 가지만
  var NEAR_MIN = 90, POSE_GAP = 20000;
  var doc = document, root = doc.documentElement;
  var started = false, inited = false, plain = false, pendingPlain = null;
  var el = null, figEl, hEl, chipB, chipS, chipEl, bubEl, lastPose = '', lastPoseAt = 0, bornAt = 0, entered = false, busy = false;

  function $(id) { return doc.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
  function cut(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function kstHour() { return new Date(Date.now() + 9 * 3600000).getUTCHours(); }
  function phaseNow() { var h = kstHour(); return (h >= 4 && h < 7) ? 'dawn' : (h >= 7 && h < 17) ? 'day' : (h >= 17 && h < 20) ? 'dusk' : 'night'; }
  function calmNow() {
    if (DOOR_BREATH === 'off') return true;
    try { return !(w.KChar && KChar.motionOn && KChar.motionOn()); } catch (e) { return true; }
  }
  function unsettled() {                                   // 자동 바꾸기가 켜져 있고 오늘 아직 맞추지 않았다 = 서버 답 기다리는 중
    try { var A = w.KOutfitAuto, d = A.dayNum(Date.now()); return A.onFor(d) && localStorage.getItem(A.K.DAY) !== String(d) && !((parseInt(localStorage.getItem(A.K.PICK) || '0', 10) || 0) >= A.dayStart(d)); } catch (e) { return false; }
  }
  function todayTarget() {
    try { var A = w.KOutfitAuto; return A ? A.target(A.dayNum(Date.now())) : null; } catch (e) { return null; }
  }
  function curOutfit() { try { return (w.KChar && KChar.outfit) ? KChar.outfit() : null; } catch (e) { return null; } }

  function build() {
    var left = doc.querySelector('#homeView .kh-left'), hero = $('kHero');
    if (!left || !hero) return false;
    el = doc.createElement('section'); el.className = 'kdoor'; el.id = 'kDoor';
    el.setAttribute('role', 'group'); el.setAttribute('aria-label', '케이 — 오늘의 인사');
    el.innerHTML =
      '<div class="kd-sky"></div><div class="kd-stars"></div><div class="kd-shaft"></div><div class="kd-glow"></div>' +
      '<div class="kd-stage"><img class="kd-fig" alt="" draggable="false"></div>' +
      '<div class="kd-scrim"></div>' +
      '<div class="kd-text"><h1></h1></div>' +
      '<div class="kd-foot"><div class="kd-bub" hidden></div><span class="kd-chip" hidden><svg aria-hidden="true"><use href="#i-hanger"/></svg><span><small>오늘의 옷</small><b></b><small class="kd-why"></small></span></span></div>';
    left.insertBefore(el, hero);
    figEl = el.querySelector('.kd-fig'); hEl = el.querySelector('h1'); bubEl = el.querySelector('.kd-bub');
    chipEl = el.querySelector('.kd-chip'); chipB = chipEl.querySelector('b'); chipS = chipEl.querySelector('.kd-why');
    return true;
  }

  function greetHtml() {
    var g = $('homeGreet'); var h = g ? g.innerHTML : '안녕하세요, <em>대표님</em>';
    var i = h.search(/,\s/);                                       // 첫 쉼표 뒤에서 두 줄로(「좋은 아침입니다,」 / 「대표님.」)
    return i > 0 ? h.slice(0, i + 1) + '<br>' + h.slice(i + 1).replace(/^\s+/, '') : h;
  }

  function pickPose(st, near) {
    if (DOOR_POSE === 'off') return 'guide';
    if (st.say === 'down') return 'sorry';
    if (st.unseen > 0) return 'report';
    if (st.say === 'work') return 'desk';
    if (near) return 'note';
    return 'guide';
  }
  function setFig(name) {
    var o = curOutfit(), u = '', ph = false;
    try { u = KChar.poseUrl(name); if (!u && name !== 'guide') u = KChar.poseUrl('guide'); } catch (e) { u = ''; }
    if (!u) { try { u = KChar.exprUrl('smile', null, false, true); ph = true; } catch (e) { u = ''; } }
    if (!u) return;
    var key = u + '|' + (ph ? 'p' : 'f');
    if (figEl.getAttribute('data-k') === key) return;
    var swap = function () { figEl.setAttribute('data-k', key); figEl.src = u; figEl.classList.toggle('ph', ph); figEl.classList.remove('sw'); };
    if (calmNow() || !figEl.getAttribute('data-k')) swap();
    else { figEl.classList.add('sw'); setTimeout(swap, 140); }
  }
  function nearEvent() {
    try { return (w.TodayCard && TodayCard.soon) ? TodayCard.soon(NEAR_MIN) : null; } catch (e) { return null; }
  }
  function bubbleText(ev) {
    var t = cut(ev.title, 9), c = t.charCodeAt(t.length - 1), ga;
    if (ev.mins <= 0) return t + ' 시작했어요';
    ga = (c >= 0xAC00 && c <= 0xD7A3) ? (((c - 0xAC00) % 28) ? '이' : '가') : '';
    return '곧 ' + ev.start + ' ' + t + (ga ? ga + ' 있어요' : ' 일정이 있어요');   // 설계안 문구: 「곧 09:30 학과 회의가 있어요」
  }

  // O-1096 겉모습(오늘의 옷 등)이 같은 판단을 쓰도록 계산만 내준다(읽기 전용 · 아무것도 바꾸지 않는다). refresh() 도 같은 facts() 를 쓴다(판단은 한 곳).
  //   {st:{unseen,say,busy,chatOpen}, ev:90분 안 일정|null, pose:지금 맞는 자세, bubble:note 자세일 때 말풍선 글, greet:두 줄로 나눈 인사(HTML), outfit:{id,name}|null, why:옷 이유, phase:'dawn|day|dusk|night'}
  function facts() {
    var st = { unseen: 0, say: '', busy: false, chatOpen: false };
    try { if (w.SmartDoorState) st = w.SmartDoorState(); } catch (e) {}
    var ev = nearEvent(), pose = pickPose(st, !!ev), o = curOutfit(), tg = todayTarget(), why = '';
    if (o && o.name) {
      if (tg && tg.id === o.id) { try { why = KOutfitAuto.reasonText(tg.why); } catch (e) {} } else why = unsettled() ? '' : '직접 고르신 옷';
    }
    return { st: st, ev: ev, pose: pose, bubble: (ev && pose === 'note') ? bubbleText(ev) : '', greet: greetHtml(), outfit: (o && o.name) ? { id: o.id, name: o.name } : null, why: why, phase: phaseNow(), poseGap: POSE_GAP };
  }
  function refresh() {
    if (!el || busy || plain) return; busy = true;
    try {
      var F = facts(), st = F.st;                                   // 판단은 facts() 한 곳에서만(겉모습과 같은 값)
      // 글자
      var gh = F.greet; if (hEl.getAttribute('data-g') !== gh) { hEl.setAttribute('data-g', gh); hEl.innerHTML = gh; }
      // 시간대·날씨
      var ph = F.phase; if (el.getAttribute('data-phase') !== ph) el.setAttribute('data-phase', ph);
      var tg = todayTarget(), wx = (tg && tg.why === 'rain') ? 'rain' : 'clear';
      if (el.getAttribute('data-wx') !== wx) el.setAttribute('data-wx', wx);
      el.classList.toggle('flat', DOOR_LIGHT === 'off');
      el.classList.toggle('calm', calmNow());
      if (!entered && !calmNow()) { entered = true; el.classList.add('in'); }
      // 알약
      var o = F.outfit;
      if (o && o.name) {
        var why = F.why;
        chipB.textContent = o.name; chipS.textContent = why; chipS.hidden = !why; chipEl.hidden = false;
      } else chipEl.hidden = true;
      // 자세 + 말풍선(20초에 한 번 이하로만 자세를 바꾼다)
      // 켠 직후 8초는 자료가 들어오는 중이라 20초 규칙 없이 바로 맞춘다
      var ev = F.ev, want = F.pose, now = Date.now();
      if (want !== lastPose && (!lastPose || now - lastPoseAt >= POSE_GAP || now - bornAt < 8000)) { lastPose = want; lastPoseAt = now; setFig(want); }
      else if (lastPose) setFig(lastPose);                        // 옷이 바뀌었을 때 같은 자세로 다시 그린다
      if (el.getAttribute('data-pose') !== (lastPose || '')) el.setAttribute('data-pose', lastPose || '');   // 자세마다 머리 위치가 달라 인사 글 폭을 자세별로 정한다(CSS)
      var showBub = ev && lastPose === 'note';
      if (showBub) { var bt = F.bubble || bubbleText(ev); if (bubEl.textContent !== bt) bubEl.textContent = bt; }
      bubEl.hidden = !showBub;
      // 실제 상태 한 줄이 있으면 인사 글 자리를 그 한 줄로만 되살린다
      var say = $('homeSay'), on = !!(say && say.classList.contains('ksay-on'));
      if (on) root.setAttribute('data-doorsay', '1'); else root.removeAttribute('data-doorsay');
    } catch (e) {} finally { busy = false; }
  }

  function start() {                                                // 대문을 만들고 켠다(처음 한 번만 만들고, 그 뒤로는 속성만 켜고 끈다)
    if (started) return; if (!build()) return; started = true;
    bornAt = Date.now();
    root.setAttribute('data-door', HOME_DOOR === 'low' ? 'low' : 'big');
    refresh();
    try { if (w.KChar && KChar.ready) KChar.ready.then(refresh); if (w.KChar && KChar.onChange) KChar.onChange(refresh); } catch (e) {}
    try {
      var mo = new MutationObserver(function () { refresh(); });
      var g = $('homeGreet'), s = $('homeSay'), b = $('khBarBadge'), t = $('todayCard');
      if (g) mo.observe(g, { childList: true, subtree: true, characterData: true });
      if (s) mo.observe(s, { attributes: true, attributeFilter: ['class'], childList: true, characterData: true, subtree: true });
      if (b) mo.observe(b, { attributes: true, childList: true, characterData: true, subtree: true });
      if (t) mo.observe(t, { childList: true, subtree: true });
      mo.observe(root, { attributes: true, attributeFilter: ['class'] });   // 홈이 다시 보일 때(html.home-on)·움직임 설정에서 돌아왔을 때
    } catch (e) {}
    setInterval(function () { if (!doc.hidden && el && el.offsetParent) refresh(); }, 20000);
    doc.addEventListener('visibilitychange', function () { if (!doc.hidden) refresh(); });
  }
  // O-1181 「기본 · 케이 없음」: 고른 기기에서는 대문을 만들지 않거나(시작할 때) 속성만 걷는다(실행 중). 값은 겉모습 고르기(js/skin-core.js)가 정한다.
  function mode(m) {
    if (m === undefined) return plain ? 'off' : (started ? 'on' : 'pending');
    if (!inited) { pendingPlain = (m === 'off'); return; }          // 아직 시작 전이면 시작 때 반영
    if (HOME_DOOR === 'off' || root.getAttribute('data-homebar') === 'off' || root.getAttribute('data-homerow') === 'off') return;
    if (m === 'off') { plain = true; root.removeAttribute('data-door'); root.removeAttribute('data-doorsay'); }
    else { plain = false; if (!started) start(); else { root.setAttribute('data-door', HOME_DOOR === 'low' ? 'low' : 'big'); refresh(); } }
  }
  function init() {
    inited = true;
    if (HOME_DOOR === 'off') return;
    if (root.getAttribute('data-homebar') === 'off' || root.getAttribute('data-homerow') === 'off') return;   // 옛 사진 카드·옛 순서 모습에서는 만들지 않는다
    if (pendingPlain === null) { try { plain = localStorage.getItem('smart_skin') === 'plain'; } catch (e) { plain = false; } } else plain = pendingPlain;
    if (plain) return;                                              // 「기본 · 케이 없음」: 대문 요소를 아예 만들지 않는다(첫 화면 깜빡임 없음)
    start();
  }
  w.KDoor = { mode: mode, isPlain: function () { return plain; }, refresh: refresh, facts: facts, el: function () { return el; }, sw: function () { return { HOME_DOOR: HOME_DOOR, DOOR_LIGHT: DOOR_LIGHT, DOOR_BREATH: DOOR_BREATH, DOOR_POSE: DOOR_POSE }; } };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', function () { setTimeout(init, 0); }); else setTimeout(init, 0);
})(window);
