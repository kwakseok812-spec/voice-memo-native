/* ============================================================================
 * room-fit.js — 채팅 방(자비스·크레딧) 좁은 폰 화면 보완 (O-1322 후속, v10.76)
 * ----------------------------------------------------------------------------
 * 폴드8 접은 화면(폭 360~380)에서 위쪽 띠(상태·모델 고르기·안내)가 화면을 많이 차지해 대화가 좁게 보이던 것을 고친다.
 *   1) autoHide  : 대화를 아래로 내려 읽으면 위쪽 띠를 접고, 위로 올리면 다시 편다(맨 위에서는 늘 보임)
 *   2) kb gap    : 키보드가 화면 위에 겹쳐 올라오는 기기(visualViewport 만 줄고 화면 폭은 그대로)에서 입력 줄을 키보드 위로 올린다.
 *                  화면 자체가 줄어드는 기기는 값이 0 이라 아무것도 바뀌지 않는다
 *   3) niOpen    : 폰 네이티브 입력 바(native-input.js)가 열려 있는 동안 — 입력 바와 키보드가 대화 맨 아래를 덮으므로
 *                  그만큼 아래 여백을 주고 맨 아래로 내려 가장 최근 대화가 보이게 한다(덮는 높이는 알 수 없어 화면 높이로 어림)
 * 스위치: app.js 의 ROOM_FIT. 'off' 면 on() 을 부르지 않아 html.room-fit 클래스가 없고, css/room-fit.css 의 모든 규칙은 걸리지 않는다(v10.72 와 같다).
 * 새 권한 0 · 서버 0 · PC 0. 시험: RoomFitPure(순수 함수).
 * ==========================================================================*/
(function (global) {
  'use strict';

  /* ---- 순수 함수 ---- */
  // 키보드가 가린 높이. inner = 창 높이, vvH/vvTop = visualViewport 높이·위쪽 떨어짐. 80px 미만은 주소창·반올림으로 보고 0
  function kbGap(inner, vvH, vvTop) {
    inner = Number(inner) || 0; vvH = Number(vvH) || 0; vvTop = Number(vvTop) || 0;
    if (!inner || !vvH) return 0;
    var g = Math.round(inner - vvH - vvTop);
    return g >= 80 ? g : 0;
  }
  // 위쪽 띠를 접을지. y = 지금 스크롤 위치, dy = 지난 기준점에서 움직인 양(+는 아래로)
  function nextAway(prev, y, dy, scrollable) {
    if (!scrollable || y < 80) return false;       // 맨 위 근처·한 화면에 다 들어오는 대화는 늘 보임
    if (dy > 14) return true;                      // 아래로 내려 읽는 중
    if (dy < -14) return false;                    // 위로 올리는 중
    return !!prev;
  }
  // 네이티브 입력 바가 열렸을 때 아래에 줄 여백(어림): 화면 높이의 56%, 최대 460px, 최소 220px
  function niPad(inner) {
    inner = Number(inner) || 0;
    return Math.max(220, Math.min(460, Math.round(inner * 0.56)));
  }
  var Pure = { kbGap: kbGap, nextAway: nextAway, niPad: niPad };
  global.RoomFitPure = Pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = Pure;
  if (!global.document) return;

  var html = document.documentElement;
  var isOn = false, hooks = [];

  function visible(el) { return !!el && el.offsetParent !== null && getComputedStyle(el).display !== 'none'; }
  function doc() { return document.documentElement; }
  function scrollable() { return (doc().scrollHeight - global.innerHeight) > 120; }

  function updKb() {
    var vv = global.visualViewport, g = vv ? kbGap(global.innerHeight, vv.height, vv.offsetTop) : 0;
    html.style.setProperty('--kb-gap', g + 'px');
    if (g > 0) for (var i = 0; i < hooks.length; i++) { try { if (visible(hooks[i].root) && hooks[i].onKb) hooks[i].onKb(g); } catch (e) {} }
  }

  var lastY = 0, ticking = false, lastUser = 0, dragged = false;
  var USER_MS = 1200;           // 손가락으로 끌었거나 휠을 돌린 뒤 이 시간 안의 스크롤만 「읽으려고 내리는 것」으로 본다(앱이 맨 아래로 내리는 것은 띠를 접지 않는다)
  function userTouch(ev) {
    var t = ev && ev.type;
    if (t === 'touchstart') dragged = false;
    else if (t === 'touchmove') { dragged = true; lastUser = Date.now(); }
    else if (t === 'touchend' || t === 'touchcancel') { if (dragged) lastUser = Date.now(); }
    else lastUser = Date.now();                                   // wheel · 키보드
  }
  function onScroll() {
    if (ticking) return; ticking = true;
    (global.requestAnimationFrame || setTimeout)(function () {
      ticking = false;
      var y = global.pageYOffset || doc().scrollTop || 0, dy = y - lastY;
      if (Date.now() - lastUser > USER_MS) { lastY = y; return; }
      for (var i = 0; i < hooks.length; i++) {
        var h = hooks[i];
        if (!h.top || !visible(h.root)) continue;
        var next = nextAway(h.away, y, dy, scrollable());
        if (next !== h.away) { h.away = next; h.top.classList.toggle('rf-away', next); }
      }
      if (Math.abs(dy) > 14 || y < 80) lastY = y;          // 작은 흔들림은 기준점을 옮기지 않는다(조금씩 모여도 접히게)
    });
  }

  function on() {
    if (isOn) return true;
    isOn = true;
    html.classList.add('room-fit');
    lastY = global.pageYOffset || 0;
    global.addEventListener('scroll', onScroll, { passive: true });
    ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'wheel'].forEach(function (n) { global.addEventListener(n, userTouch, { passive: true }); });
    global.addEventListener('keydown', function (ev) { if (/^(Page|Arrow|Home|End| )/.test(ev.key || '')) userTouch(ev); }, true);
    if (global.visualViewport) {
      global.visualViewport.addEventListener('resize', updKb);
      global.visualViewport.addEventListener('scroll', updKb);
    }
    global.addEventListener('resize', updKb);
    updKb();
    // 네이티브 입력 바가 열리고 닫힘(native-input.js 가 알림)
    global.addEventListener('smart-ni', function (ev) {
      var d = (ev && ev.detail) || {};
      if (d.on) html.style.setProperty('--ni-pad', niPad(global.innerHeight) + 'px');
      for (var i = 0; i < hooks.length; i++) { try { if (hooks[i].onNi && visible(hooks[i].root)) hooks[i].onNi(!!d.on); } catch (e) {} }
    });
    return true;
  }
  function isActive() { return isOn; }

  // 방 하나 등록: root = 방 화면, top = 접을 위쪽 띠(여러 개면 감싸는 요소 하나), onKb/onNi = 방이 할 일(맨 아래로 내리기 등)
  function attach(o) {
    if (!isOn || !o || !o.root) return false;
    hooks.push({ root: o.root, top: o.top || null, onKb: o.onKb || null, onNi: o.onNi || null, away: false });
    return true;
  }
  // 위쪽 띠를 다시 편다(상태가 바뀌어 눈에 띄어야 할 때)
  function reveal(root) {
    for (var i = 0; i < hooks.length; i++) if (hooks[i].root === root && hooks[i].top) { hooks[i].away = false; hooks[i].top.classList.remove('rf-away'); }
  }
  function toBottom() { try { global.scrollTo(0, doc().scrollHeight); } catch (e) {} }

  global.RoomFit = { on: on, isActive: isActive, attach: attach, reveal: reveal, toBottom: toBottom, Pure: Pure };
})(window);
