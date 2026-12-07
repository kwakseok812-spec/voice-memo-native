/* k-fashion-show.js — (O-0557) 케이 패션쇼.
 *
 * 왜: 옷마다 있는 움직임이 인사(숙이기)뿐이었다. 꾸미기 「옷」 탭의 옷장 머리줄 [▶ 패션쇼]를 누르면 케이가 옷장의 옷을 한 벌에 8초씩
 *     갈아입으며 걸어 나와 → 한 바퀴 → 포즈를 보여 준다(동작 「라2」 · 2026-10-16 확정).
 * 나눠 맡는 일:
 *   · app.js(「O-0557」 블록) — 쇼 목록(옷장과 같은 목록 · 순서 · 묶음 이름) · 지금 옷 · 「이 옷 입기」(옷장 칸을 누를 때와 같은 함수 kwWear)를 넘겨준다.
 *   · k-character.js(KChar.show) — 옷마다 무엇을 보일지(패션쇼 영상 → 인사 영상 → 서 있는 그림)와 파일 받기.
 *   · 이 파일 — 화면만 그린다. 옷을 바꾸지 않는다(「이 옷 입기」만 app.js 의 함수를 부른다).
 * 화면 짜임: 꾸미기 화면 위에 덮는 한 장(문서 맨 바깥 · z-index 850 — 「케이 무대」와 같은 층, 녹음 띠(900)·확인 창보다 아래).
 *   꾸미기 화면이 닫히면(녹음 띠 · 바로가기 · 알림으로 다른 화면에 갈 때) 스스로 닫힌다. 폰 뒤로 가기 = 닫기(app.js goBack).
 * 조작은 아래 단추 줄만: [이전] [멈춤/재생] [이 옷 입기] [다음] + 위 [닫기]. 화면을 눌러 넘기는 자리는 없다(스치기만 해도 넘어가지 않게).
 * 옷이 바뀔 때 효과 = 「플래시처럼 번쩍」 하나(0.4초 · 따뜻한 흰빛 + 반짝이). 움직임 줄이기(케이 얼굴 움직이기 끔 · 폰 설정)면 영상 대신 그림, 0.12초 서서히.
 * 마무리: 마지막 옷이 끝나면 지금 입은 옷으로 돌아와 멈춘다 — [다시 보기] [닫기].
 * 받기: 열 때 첫째 · 둘째 옷을 받고, 보는 동안 다음 두 벌을 차례로 미리 받는다(한 번에 하나). 늦으면 그 옷은 그림으로 보이고 쇼는 멈추지 않는다.
 *   첫 옷은 패션쇼 영상이 올 때까지 최대 2.5초 기다렸다 시작한다(그동안 첫 장면 그림 · 진행 막대는 멈춰 있음).
 *   그림으로 시작한 옷도 1.5초 안에 영상이 준비되면 그때 영상으로 처음부터 튼다(이미 인사 영상이 돌고 있으면 바꾸지 않는다 — 도중에 툭 끊겨 보이지 않게).
 * (O-1050) 인사 모드(app.js 가 greet 함수를 넘겼을 때 = KFS_REEL 'on'): 같은 화면 틀로 옷장의 옷 전부를 옷마다 손 하트 인사 영상 한 편씩 옷장 순서대로 이어 본다.
 *   여는 글 없음 · 영상별로 앞뒤 정지 구간을 자르고 앞 영상이 끝나기 0.35초 전에 다음 영상을 틀며 겹쳐 서서히 바꾼다(KFS_REEL_FLASH 'on' 이면 겹치지 않고 번쩍) · 묶음 건너뛰기 칩 · 움직임 줄이기면 영상 대신 전신 그림 3초씩 · 와이파이가 아니면 시작 전에 데이터 양을 한 번 묻는다(KFS_REEL_ASK_DATA).
 * 스위치(app.js): KFS_UI 'off' 면 init 이 불리지 않는다 = 단추가 없고 이 파일이 없는 것과 같다. KFS_SEG = 한 벌 길이(초).
 */
(function () {
  'use strict';
  var tokN = 0, api = null, G = false, root = null, el = {}, slots = [], front = 0, show = null, closing = 0, qChain = null, qSeen = {};
  var STILL_MS = 2500, CALM_MS = 3000, SAFE_MS = 800, DEF_LEN = 4.5, SWAP_MS = 120, XF_MS = 350, FLASH_ON = false, ASK_DATA = true;
  var SEG = 8, INTRO_MS = 1100, LATE_MS = 1500, PROBE_MS = 250, FX_MS = 400, FIRST_WAIT_MS = 2500;
  var RANK = { still: 0, bow: 1, show: 2 };

  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function calm() {                                    // 움직임 줄이기: 케이 얼굴 움직이기 끔 · 절전 · 폰 「움직임 줄이기」(KMotion · KScene 과 같은 기준)
    try {
      if (window.KChar && KChar.motionOn && !KChar.motionOn()) return true;
      return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) { return true; }
  }
  function an(n, kf, o) { if (!n || !n.animate) return null; try { return n.animate(kf, o); } catch (e) { return null; } }
  var GL = {
    x: '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" fill="none"/>',
    play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor"/>',
    pause: '<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/>',
    next: '<path d="M5 5.5v13l9-6.5zM16 5h3v14h-3z" fill="currentColor"/>',
    prev: '<path d="M19 5.5v13l-9-6.5zM5 5h3v14H5z" fill="currentColor"/>'
  };
  function glyph(n) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + GL[n] + '</svg>'; }
  function slotHtml(id) {
    return '<div class="kfs-slot" id="' + id + '"><div class="kfs-media"><img alt="" decoding="async" draggable="false">' +
      '<video muted playsinline webkit-playsinline preload="auto" disablepictureinpicture></video></div></div>';
  }

  /* ---- 화면 틀(처음 열 때 한 번) ---- */
  function build() {
    if (root) return true;
    if (!document.body) return false;
    root = document.createElement('section');
    root.id = 'kFashionShow'; root.className = 'kfs'; root.tabIndex = -1;
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', G ? '케이 인사 전체보기' : '케이 옷 보기');
    root.innerHTML = slotHtml('kfsSlotA') + slotHtml('kfsSlotB') +
      '<div class="kfs-floor"></div><div class="kfs-shade-t"></div><div class="kfs-shade-b"></div>' +
      '<div class="kfs-flash"></div><div class="kfs-fx"></div>' +
      '<div class="kfs-top"><div class="kfs-bars"></div>' +
        '<div class="kfs-head"><span class="kfs-title">' + (G ? '전체보기' : '케이 옷 보기') + '<small class="kfs-cnt"></small></span><span class="kfs-sp"></span>' +
        '<button type="button" class="kfs-x" data-kfs="close" aria-label="' + (G ? '전체보기 닫기' : '옷 보기 닫기') + '">' + glyph('x') + '</button></div></div>' +
      '<div class="kfs-bot"><div class="kfs-bot-in">' +
        '<div class="kfs-tag" aria-live="polite"><span class="kfs-nm"></span></div>' +
        (G ? '<div class="kfs-chips" role="group" aria-label="묶음 건너뛰기"></div>' : '') +
        '<div class="kfs-ctl kfs-ctl-show">' +
          '<button type="button" class="kfs-ic" data-kfs="prev" aria-label="이전 옷">' + glyph('prev') + '</button>' +
          '<button type="button" class="kfs-ic kfs-play" data-kfs="play" aria-label="멈춤">' + glyph('pause') + '</button>' +
          '<button type="button" class="kfs-wear" data-kfs="wear">이 옷 입기</button>' +
          '<button type="button" class="kfs-ic" data-kfs="next" aria-label="다음 옷">' + glyph('next') + '</button>' +
        '</div>' +
        '<div class="kfs-ctl kfs-ctl-end" hidden>' +
          '<button type="button" class="kfs-ghost" data-kfs="again">다시 보기</button>' +
          '<button type="button" class="kfs-wear" data-kfs="close">닫기</button>' +
        '</div>' +
      '</div></div>' +
      (G ? '<div class="kfs-ask" hidden role="alertdialog" aria-live="assertive"><div class="kfs-ask-card"><p class="kfs-ask-msg"></p><div class="kfs-ask-btns">' +
        '<button type="button" class="kfs-ghost" data-kfs="askno">그만두기</button><button type="button" class="kfs-wear" data-kfs="askyes">계속</button></div></div></div>'
        : '<button type="button" class="kfs-intro" data-kfs="skip" aria-label="여는 글 건너뛰기"><b>케이 옷 보기</b><small></small></button>');
    document.body.appendChild(root);
    slots = [root.querySelector('#kfsSlotA'), root.querySelector('#kfsSlotB')];
    ['bars', 'cnt', 'tag', 'nm', 'flash', 'fx', 'intro', 'play', 'wear', 'chips', 'ask'].forEach(function (k) { el[k] = root.querySelector('.kfs-' + k); });
    el.introSub = el.intro ? el.intro.querySelector('small') : null;
    el.askMsg = el.ask ? el.ask.querySelector('.kfs-ask-msg') : null;
    if (G) root.classList.add('reel');
    el.ctlShow = root.querySelector('.kfs-ctl-show'); el.ctlEnd = root.querySelector('.kfs-ctl-end');
    slots.forEach(function (s) {
      var v = s.querySelector('video');
      v.muted = true; v.defaultMuted = true; v.loop = false;
      v.addEventListener('playing', function () { s.classList.add('vid-on'); });
      v.addEventListener('error', function () { if (v.getAttribute('src')) { s.classList.remove('vid-on'); s._kind = 'still'; } });   // 못 읽은 영상 → 밑에 깔린 그림 그대로
      v.addEventListener('ended', function () {                                                       // 인사 모드: 영상이 끝나는 그 순간 다음 편으로(그림 그리는 주기를 기다리지 않는다 — 편 사이 끊김을 줄인다)
        s._ended = true;
        if (G && show && show.started && !show.paused && !show.end && !show.hold && !show.ask && slots[front] === s && s._kind !== 'still') gAdvance();
      });
      // 영상이 끝나면(8초보다 짧은 영상 · 인사 영상) 끝 장면에 머문다 — 따로 할 일 없음(loop 아님)
    });
    root.addEventListener('click', onClick);
    root.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && show) { ev.preventDefault(); close(); } });
    if (G) document.addEventListener('keydown', function (ev) {          // PC 키보드: 좌우 = 이전 · 다음 옷, 스페이스 = 멈춤 · 재생(단추에 초점이 있으면 스페이스는 그 단추가 받는다)
      if (!show || show.ask) return;
      var k = ev.key;
      if (k === 'ArrowRight') { ev.preventDefault(); if (!show.started) gStart(); gNextOutfit(); }
      else if (k === 'ArrowLeft') { ev.preventDefault(); if (!show.started) gStart(); gGoOutfit(Math.max(0, show.i - 1)); }
      else if ((k === ' ' || k === 'Spacebar') && !(ev.target && ev.target.tagName === 'BUTTON')) { ev.preventDefault(); if (!show.started) gStart(); else pause(!show.paused); }
    });
    // 꾸미기 화면이 다른 길로 닫히면(녹음 띠 · 바로가기 · 알림) 이 화면도 닫는다
    var view = document.getElementById('kWardrobeView');
    if (view && window.MutationObserver) {
      try { new MutationObserver(function () { if (show && view.style.display === 'none') close(true); }).observe(view, { attributes: true, attributeFilter: ['style'] }); } catch (e) {}
    }
    document.addEventListener('visibilitychange', function () { if (document.hidden && show) pause(true); });   // 앱이 화면 밖으로 나가면 멈춤(돌아와서 재생을 누르면 이어서)
    return true;
  }

  /* ---- 받기(한 번에 하나 · 보는 옷과 다음 두 벌) ---- */
  function want(i) {
    if (!show || !api) return null;
    var o = show.list[i]; if (!o) return null;
    var still = calm(), key = o.id + (still ? '|s' : '|v');
    if (qSeen[key]) return qSeen[key];
    var run = function () { if (!show) return null; return G ? api.ensureGreet(o.id, { still: still }) : api.ensure(o.id, { still: still }); };
    qChain = (qChain || Promise.resolve()).then(run, run).then(null, function () {});
    qSeen[key] = qChain;
    return qChain;
  }

  /* ---- 한 칸에 옷 하나 걸기 ---- */
  function planOf(o) { try { return api.plan(o.id) || { kind: 'still', still: '' }; } catch (e) { return { kind: 'still', still: '' }; } }
  function slotLoad(s, o, end) {
    var im = s.querySelector('img'), v = s.querySelector('video'), p = planOf(o);
    var still = end || calm() || p.kind === 'still';
    s.classList.remove('vid-on', 'kb');
    s._id = o.id;
    if (still) {
      s._kind = 'still';
      if (im.getAttribute('src') !== (p.still || '')) im.setAttribute('src', p.still || '');
      if (v.getAttribute('src')) { try { v.pause(); } catch (e) {} v.removeAttribute('src'); v.removeAttribute('poster'); try { v.load(); } catch (e) {} }
      if (!end && !calm()) { void s.offsetWidth; s.classList.add('kb'); }   // 그림 장면: 한 벌 동안 천천히 다가가기
      return p;
    }
    s._kind = p.kind;
    if (im.getAttribute('src') !== (p.under || '')) im.setAttribute('src', p.under || '');
    if (p.under) v.setAttribute('poster', p.under); else v.removeAttribute('poster');
    if (v.getAttribute('src') !== p.video) { v.setAttribute('src', p.video); try { v.load(); } catch (e) {} }
    try { v.currentTime = 0; } catch (e) {}
    return p;
  }
  function playSlot(s) {
    var v = s.querySelector('video');
    if (s._kind === 'still' || !v.getAttribute('src')) return;
    var pr; try { pr = v.play(); } catch (e) { return; }
    if (pr && pr.catch) pr.catch(function () {});      // 재생을 못 하면 밑의 그림이 그대로 보인다
  }
  function stopSlot(s) { var v = s.querySelector('video'); try { v.pause(); } catch (e) {} }

  /* ---- 옷 바꾸기(다음 장면을 뒤 칸에 걸어 두고 앞뒤를 바꾼다 · 효과는 0.4초 · 다음 영상 재생은 효과를 기다리지 않는다) ---- */
  function swapTo(o, end) {
    var A = slots[front], B = slots[1 - front];
    slotLoad(B, o, end);
    if (!end) playSlot(B);
    B.style.zIndex = 2; A.style.zIndex = 1;
    B.style.opacity = 1;
    var done = function (late) { if (late === true && slots[front] === A) return; A.style.opacity = 0; stopSlot(A); };   // 그사이 한 번 더 바꿔 A 가 다시 앞 칸이면 숨기지 않는다(움직임 줄이기 연타)
    if (calm()) {
      var a0 = an(B, [{ opacity: 0 }, { opacity: 1 }], { duration: 120 });
      if (a0) a0.onfinish = function () { done(true); }; else done();
    } else {
      done();
      an(el.flash, [{ opacity: 0 }, { opacity: .75, offset: .2 }, { opacity: 0 }], { duration: FX_MS, easing: 'ease-out' });
      an(B.querySelector('.kfs-media'), [{ transform: 'scale(1.035)', filter: 'brightness(1.2)' }, { transform: 'none', filter: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
      try { if (window.KMotion && KMotion.sparkle) KMotion.sparkle(el.fx, KMotion.cnt ? KMotion.cnt(10) : 5); } catch (e) {}
    }
    front = 1 - front;
  }

  /* ---- 이름표 · 번호 · 진행 막대 ---- */
  function catOf(o) { return o.category || '기타'; }
  function tag(o, i, anim) {
    var cur = api.cur(), on = o.id === cur;
    el.nm.innerHTML = esc(o.name) + (on ? '<span class="kfs-badge">입는 중</span>' : '') + '<small>' + esc(catOf(o)) + '</small>';
    el.cnt.textContent = (i + 1) + ' / ' + show.list.length;
    if (anim) { el.tag.classList.remove('in'); if (!calm()) { void el.tag.offsetWidth; el.tag.classList.add('in'); } }
    el.wear.disabled = on;
    el.wear.textContent = on ? '지금 입은 옷' : '이 옷 입기';
    if (G) chipOn(i);
  }
  function bars() { el.bars.innerHTML = show.list.map(function () { return '<i><b></b></i>'; }).join(''); }
  function paintBars(p) {
    var bs = el.bars.children;
    for (var i = 0; i < bs.length; i++) bs[i].firstChild.style.width = (show.end || i < show.i ? 100 : (i > show.i ? 0 : Math.max(0, Math.min(100, p * 100)))) + '%';
  }
  function setPlayIcon() {
    el.play.innerHTML = glyph(show.paused ? 'play' : 'pause');
    el.play.setAttribute('aria-label', show.paused ? '다시 재생' : '멈춤');
  }

  /* ---- 흐름 ---- */
  function goTo(i) {
    if (!show) return;
    show.end = false; show.hold = 0; el.ctlShow.hidden = false; el.ctlEnd.hidden = true;
    var o = show.list[i];
    swapTo(o, false);
    show.i = i; show.t0 = performance.now(); show.acc = 0; show.paused = false; show.probe = 0;
    tag(o, i, true); setPlayIcon(); paintBars(0);
    want(i); want(i + 1); want(i + 2);
  }
  function curOutfit() {                               // 마무리 장에 보일 「지금 입은 옷」(쇼 목록에서 — 없으면 KChar 의 지금 옷)
    var id = api.cur();
    for (var i = 0; i < show.list.length; i++) if (show.list[i].id === id) return show.list[i];
    try { return KChar.outfit(); } catch (e) { return show.list[0]; }
  }
  function finish() {
    var cur = curOutfit();
    show.end = true; show.paused = true; paintBars(1);
    swapTo(cur, true);
    el.nm.innerHTML = esc(cur.name) + '<span class="kfs-badge">입는 중</span><small>지금 옷으로 돌아왔습니다</small>';
    el.cnt.textContent = show.list.length + '벌 끝';
    el.tag.classList.remove('in'); if (!calm()) { void el.tag.offsetWidth; el.tag.classList.add('in'); }
    el.ctlShow.hidden = true; el.ctlEnd.hidden = false;
    try { el.ctlEnd.querySelector('[data-kfs="again"]').focus({ preventScroll: true }); } catch (e) {}
  }
  function probeLate(now) {                            // 그림으로 시작한 옷: 1.5초 안에 영상이 준비되면 그때 처음부터 튼다
    var s = slots[front];
    if (s._kind !== 'still' || show.end || now - show.t0 > LATE_MS || now - (show.probe || 0) < PROBE_MS) return;
    show.probe = now;
    var o = show.list[show.i], p = planOf(o);
    if (calm() || p.kind === 'still') {                // 그림 자리: 첫 장면 그림이 새로 받아졌으면 그것으로만 바꾼다
      var im = s.querySelector('img');
      if (p.still && im.getAttribute('src') !== p.still) im.setAttribute('src', p.still);
      return;
    }
    slotLoad(s, o, false); playSlot(s);
    show.t0 = now; show.acc = 0;
  }
  function holdFirst(now) {                            // 첫 옷: 패션쇼 영상이 올 때까지(최대 2.5초) 시계를 세우지 않는다. 다 됐으면 true
    if (!show.hold) return true;
    var o = show.list[show.i], p = planOf(o);
    if (p.kind !== 'show' && now < show.hold) return false;
    show.hold = 0;
    var s = slots[front];
    if (RANK[p.kind] > RANK[s._kind || 'still'] && !calm()) slotLoad(s, o, false);
    playSlot(s);
    show.t0 = now; show.acc = 0; show.probe = 0;
    return true;
  }
  function loop(now) {
    if (!show) return;
    if (G) { gTick(now); show.raf = requestAnimationFrame(loop); return; }
    if (show.started && !show.paused && !show.end && holdFirst(now)) {
      probeLate(now);
      var p = (show.acc + (now - show.t0) / 1000) / SEG;
      paintBars(p);
      if (p >= 1) { if (show.i + 1 < show.list.length) goTo(show.i + 1); else finish(); }
    }
    show.raf = requestAnimationFrame(loop);
  }
  function pause(on) {
    if (!show || show.end || !show.started || on === show.paused) return;
    if (show.hold) { show.hold = 0; show.t0 = performance.now(); show.acc = 0; }   // 첫 옷을 기다리는 중에 멈춤 → 기다림은 끝내고 그 자리에서 멈춘다
    var s = slots[front];
    if (on) { show.acc += (performance.now() - show.t0) / 1000; show.paused = true; stopSlot(s); if (G) gScreen(false); }
    else { show.t0 = performance.now(); show.paused = false; playSlot(s); if (G) { gScreen(true); gProbe(performance.now(), true); } }
    setPlayIcon();
  }
  function start() {
    if (!show || show.started) return;
    show.started = true; show.paused = !!document.hidden;   // 여는 글 동안 화면이 숨겨졌으면 멈춘 채 시작합니다
    el.intro.classList.remove('go');
    show.t0 = performance.now(); show.acc = 0; show.probe = 0;
    var p0 = planOf(show.list[show.i]), s0 = slots[front];
    if (!calm() && p0.hasShow && p0.kind !== 'show') show.hold = show.t0 + FIRST_WAIT_MS;   // 첫 옷의 패션쇼 영상을 받는 중 → 조금 기다린다
    else {
      if (!calm() && RANK[p0.kind] > RANK[s0._kind || 'still']) slotLoad(s0, show.list[show.i], false);   // 여는 글 동안 더 나은 영상이 받아졌으면 그것으로
      if (!show.paused) playSlot(s0);
    }
    setPlayIcon();
  }


  /* ---- 인사 모드 (O-1050) : 옷 하나 = 영상 두 편(손 흔들기 → 손 하트) · 영상이 끝나는 대로 다음 편 ---- */
  function chips() {                                   // 묶음 건너뛰기 칩 — 옷장 순서에서 묶음 이름이 바뀌는 자리마다 하나
    if (!el.chips) return;
    var gs = [], last = null;
    show.list.forEach(function (o, i) { var c = catOf(o); if (c !== last) { gs.push({ c: c, i: i }); last = c; } });
    show.groups = gs;
    el.chips.innerHTML = gs.map(function (g) { return '<button type="button" class="kfs-chip" data-kfs="grp" data-i="' + g.i + '">' + esc(g.c) + '</button>'; }).join('');
    el.chips.scrollLeft = 0;
  }
  function chipOn(i) {
    if (!el.chips || !show || !show.groups) return;
    var k = 0, g; for (g = 0; g < show.groups.length; g++) if (show.groups[g].i <= i) k = g;
    var bs = el.chips.children, b = null;
    for (g = 0; g < bs.length; g++) { var on = g === k; bs[g].classList.toggle('on', on); if (on) { bs[g].setAttribute('aria-current', 'true'); b = bs[g]; } else bs[g].removeAttribute('aria-current'); }
    if (b) {
      var l = Math.max(0, b.offsetLeft - (el.chips.clientWidth - b.offsetWidth) / 2);
      try { if (el.chips.scrollTo) el.chips.scrollTo({ left: l, behavior: calm() ? 'auto' : 'smooth' }); else el.chips.scrollLeft = l; } catch (e) { el.chips.scrollLeft = l; }
    }
  }
  function gPlan(o) { try { return api.greet(o.id) || null; } catch (e) { return null; } }
  function gCount(i) { if (calm()) return 1; var p = gPlan(show.list[i]); return Math.max(1, p && p.clips ? p.clips.length : 1); }
  function gNext(i, c) {
    if (c + 1 < gCount(i)) return { i: i, c: c + 1 };
    return i + 1 < show.list.length ? { i: i + 1, c: 0 } : null;
  }
  function gScreen(on) { try { if (api && api.screen) api.screen(!!on); } catch (e) {} }   // 화면 꺼짐 방지는 재생 중에만(옛 APK 는 app.js 쪽에서 조용히 넘어간다)
  function gLoad(s, i, c) {                            // 한 칸에 「옷 i 의 c 번째 편」을 건다(영상이 아직 없으면 그림 — 같은 영상이면 다시 받지 않는다)
    var o = show.list[i], p = gPlan(o) || { still: '', clips: [] }, cl = calm() ? null : p.clips[c];
    var im = s.querySelector('img'), v = s.querySelector('video'), under = cl ? (cl.under || p.still) : p.still;
    s.classList.remove('vid-on', 'kb'); s._id = o.id; s._gi = i; s._gc = c; s._ended = false; s._len = cl ? cl.len : null; s._s = cl && typeof cl.s === 'number' ? cl.s : 0; s._e = cl && typeof cl.e === 'number' ? cl.e : null;
    if (im.getAttribute('src') !== (under || '')) im.setAttribute('src', under || '');
    if (cl && cl.video) {
      s._kind = 'bow';
      if (under) v.setAttribute('poster', under); else v.removeAttribute('poster');
      if (v.getAttribute('src') !== cl.video) { v.setAttribute('src', cl.video); try { v.load(); } catch (e) {} }
      try { v.currentTime = s._s; } catch (e) {}
    } else {
      s._kind = 'still';
      if (v.getAttribute('src')) { try { v.pause(); } catch (e) {} v.removeAttribute('src'); v.removeAttribute('poster'); try { v.load(); } catch (e) {} }
    }
  }
  function gSwap(i, c, flash, ms) {                        // 다음 편을 뒤 칸에 걸고 앞뒤를 바꾼다. 옷이 바뀔 때만 번쩍 · 같은 옷 안(또는 번쩍 끔)은 0.12초 맞바꿈
    var A = slots[front], B = slots[1 - front];
    gLoad(B, i, c); playSlot(B);
    B.style.zIndex = 2; A.style.zIndex = 1; B.style.opacity = 1;
    var done = function (late) { if (late === true && slots[front] === A) return; A.style.opacity = 0; stopSlot(A); };
    if (calm() || !(flash && FLASH_ON)) {
      var a0 = ms === 0 ? null : an(B, [{ opacity: 0 }, { opacity: 1 }], { duration: calm() ? 120 : (ms || SWAP_MS), easing: 'linear' });
      show.xfAnim = a0;
      if (a0) a0.onfinish = function () { done(true); }; else done();
    } else {
      done();
      an(el.flash, [{ opacity: 0 }, { opacity: .75, offset: .2 }, { opacity: 0 }], { duration: FX_MS, easing: 'ease-out' });
      an(B.querySelector('.kfs-media'), [{ transform: 'scale(1.035)', filter: 'brightness(1.2)' }, { transform: 'none', filter: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
      try { if (window.KMotion && KMotion.sparkle) KMotion.sparkle(el.fx, KMotion.cnt ? KMotion.cnt(10) : 5); } catch (e) {}
    }
    front = 1 - front;
  }
  function gPrep() {                                   // 지금 편이 시작되면 다음 편을 뒤 칸에 미리 걸어 첫 장면까지 읽어 둔다(바꿀 때는 재생만)
    clearTimeout(show.prepT);
    var tk = show.tok, tries = 0;
    var go = function () {
      if (!show || show.tok !== tk || show.end) return;
      var bk = slots[1 - front];
      if (bk.style.opacity !== '0' && tries++ < 15) { show.prepT = setTimeout(go, 120); return; }   // 앞뒤를 바꾸는 중(뒤 칸이 아직 보이는 동안)에는 뒤 칸을 건드리지 않는다
      var n = gNext(show.i, show.c); if (n) gLoad(bk, n.i, n.c);
    };
    show.prepT = setTimeout(go, 220);
  }
  function gGo(i, c, force, ms) {                          // 옷 i 의 c 번째 편으로. 옷이 바뀌거나 force 면 번쩍
    show.end = false; show.hold = 0; el.ctlShow.hidden = false; el.ctlEnd.hidden = true;
    var chg = i !== show.i || !!force;
    gSwap(i, c, chg, ms);
    show.i = i; show.c = c; show.t0 = performance.now(); show.acc = 0; show.paused = false; show.probe = 0;
    if (chg) { tag(show.list[i], i, true); want(i); want(i + 1); want(i + 2); }
    gHoldCheck(show.t0);
    setPlayIcon(); paintBars(0); gScreen(true); gPrep();
  }
  function gHoldCheck(now) {                           // 이 편의 영상이 아직 기기에 없으면 그림으로 조금(최대 2.5초) 기다린다 — 오면 바로 튼다
    var p = gPlan(show.list[show.i]), cl = p && p.clips[show.c];
    if (!calm() && cl && !cl.video) { show.hold = now + FIRST_WAIT_MS; return true; }
    return false;
  }
  function gGoOutfit(i) { gGo(i, 0, true); }
  function gNextOutfit() { if (show.i + 1 < show.list.length) gGo(show.i + 1, 0, true); else gFinish(); }
  function gAdvance(xf) {                              // 다음 옷으로 — xf 면 앞 영상이 끝나기 조금 전에 다음 영상을 틀며 겹쳐 서서히 바꾼다(끊김 · 멈춤 없이 이어지게)
    var n = gNext(show.i, show.c);
    if (!n) { gFinish(); return; }
    var B = slots[1 - front], A = slots[front], vA = A.querySelector('video'), vB = B.querySelector('video');
    if (xf) show.xfDrop = (function () { try { var q = vB.getVideoPlaybackQuality && vB.getVideoPlaybackQuality(); return q ? q.droppedVideoFrames : 0; } catch (e) { return 0; } })();
    gGo(n.i, n.c, false, xf ? XF_MS : 0);
    if (xf) {                                          // 저사양 폰 안전장치: 겹치는 동안 다음 영상이 안 움직이거나 프레임이 많이 빠지면 바로 맞바꿈으로 물러나고, 이번 보기에서는 겹치기를 쓰지 않는다
      var tk = show.tok, sB = B._s || 0, pre = show.xfDrop;
      setTimeout(function () {
        if (!show || show.tok !== tk) return;
        var drop = 0; try { var q = vB.getVideoPlaybackQuality && vB.getVideoPlaybackQuality(); drop = q ? q.droppedVideoFrames - pre : 0; } catch (e) {}
        var stuck = !vB.paused && vB.currentTime < sB + 0.03;
        if (stuck || drop > 8) { show.noXf = true; try { if (show.xfAnim) show.xfAnim.finish(); } catch (e) {} }
      }, 170);
    }
  }
  function gFinish() {
    show.end = true; show.paused = true; paintBars(1);
    stopSlot(slots[front]); gScreen(false); clearTimeout(show.prepT);
    var o = show.list[show.i];
    el.nm.innerHTML = esc(o.name) + (o.id === api.cur() ? '<span class="kfs-badge">입는 중</span>' : '') + '<small>마지막 옷입니다</small>';
    el.cnt.textContent = show.list.length + '벌 끝';
    el.tag.classList.remove('in'); if (!calm()) { void el.tag.offsetWidth; el.tag.classList.add('in'); }
    el.ctlShow.hidden = true; el.ctlEnd.hidden = false;
    try { el.ctlEnd.querySelector('[data-kfs="again"]').focus({ preventScroll: true }); } catch (e) {}
  }
  function gPlayFront(now) {                           // 앞 칸의 이 편을 처음부터 튼다
    var s = slots[front];
    gLoad(s, show.i, show.c);
    if (!show.paused) playSlot(s);
    show.t0 = now; show.acc = 0; show.probe = 0;
  }
  function gProbe(now, force) {                        // 그림으로 시작한 편: 처음 1.2초 안에 영상이 받아지면 그때 처음부터 튼다
    var s = slots[front];
    if (calm() || s._kind !== 'still' || show.end || now - (show.probe || 0) < PROBE_MS) return;
    if (!force && show.acc + (now - show.t0) / 1000 > 1.2) return;
    show.probe = now;
    var p = gPlan(show.list[show.i]), cl = p && p.clips[show.c];
    if (cl && cl.video) { gPlayFront(now); }
  }
  function gEnd(s, v) { return typeof s._e === 'number' ? s._e : ((v.duration > 0 && isFinite(v.duration)) ? v.duration - 0.5 : (s._s + (s._len || DEF_LEN) - 0.5)); }   // 이 영상을 어디까지 보일지(초)
  function gFrac(now) {                                // 지금 옷의 진행(두 편 합쳐 0~1)
    var s = slots[front], n = gCount(show.i), el_ = show.acc + (now - show.t0) / 1000, f;
    if (s._kind === 'still') f = el_ * 1000 / (calm() ? CALM_MS : STILL_MS);
    else {
      var v = s.querySelector('video'), e = gEnd(s, v);
      f = s._ended ? 1 : (v.currentTime - s._s) / Math.max(0.5, e - s._s);
    }
    return (show.c + Math.max(0, Math.min(1, f))) / n;
  }
  function gTick(now) {
    if (!show.started || show.paused || show.end || show.ask) return;
    if (show.hold) {
      var hp = gPlan(show.list[show.i]), hc = hp && hp.clips[show.c];
      if (!(hc && hc.video) && now < show.hold) return;   // 영상이 올 때까지(최대 2.5초) 시계를 세우지 않는다
      show.hold = 0; gPlayFront(now);
    }
    gProbe(now, false);
    var s = slots[front], el_ = show.acc + (now - show.t0) / 1000, done;
    if (s._kind === 'still') done = el_ * 1000 >= (calm() ? CALM_MS : STILL_MS);
    else {
      var v = s.querySelector('video'), e = gEnd(s, v), ct = v.currentTime || 0, nx = gNext(show.i, show.c), B = slots[1 - front], vb = B.querySelector('video');
      done = s._ended || ct >= e || el_ > (e - s._s) + SAFE_MS / 1000 + 0.4;
      if (nx && B._kind === 'still' && B.style.opacity === '0' && now - (show.reprep || 0) > 300) {        // 다음 편이 그림으로 걸려 있었는데 그 사이 영상이 받아졌으면 다시 건다
        show.reprep = now; var pn = gPlan(show.list[nx.i]); if (pn && pn.clips[nx.c] && pn.clips[nx.c].video) gLoad(B, nx.i, nx.c);
      }
      if (!done && nx && !show.noXf && !FLASH_ON && ct >= e - XF_MS / 1000 && ct > s._s + 0.3 && !B._noXf && B._kind === 'bow' && vb.readyState >= 2) { paintBars(1); gAdvance(true); return; }   // 겹쳐 넘기기(다음 영상이 첫 장면까지 읽혀 있을 때만)
    }
    paintBars(gFrac(now));
    if (done) gAdvance();
  }
  function gStart() {                                  // 처음 재생 시작(받기를 먼저 걸어 두고, 첫 옷이 준비 안 됐으면 그림으로 조금 기다린다)
    if (!show || show.started) return;
    show.started = true; show.paused = !!document.hidden;
    var now = performance.now(); show.t0 = now; show.acc = 0; show.probe = 0;
    if (!gHoldCheck(now)) gPlayFront(now);
    setPlayIcon(); if (!show.paused) gScreen(true);
  }
  function gGoLive() {                                 // 물음이 끝났거나 필요 없을 때: 받기를 걸고 시작
    if (!show) return;
    show.ask = false; if (el.ask) el.ask.hidden = true;
    want(0); want(1); want(2);
    gStart(); gPrep();
  }
  function freeNet() { try { var c = navigator.connection || navigator.mozConnection || navigator.webkitConnection, t = c && c.type; return t === 'wifi' || t === 'ethernet'; } catch (e) { return false; } }

  /* ---- 누름 ---- */
  function onClick(ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest('[data-kfs]') : null;
    if (!b || !show) return;
    var k = b.getAttribute('data-kfs');
    if (k === 'close') { close(); return; }
    if (G) {
      if (k === 'askyes') { gGoLive(); return; }
      if (k === 'askno') { close(); return; }
      if (show.ask) return;
      if (!show.started) gGoLive();
      if (k === 'play') { pause(!show.paused); return; }
      if (k === 'prev') { gGoOutfit(Math.max(0, show.i - 1)); return; }
      if (k === 'next') { gNextOutfit(); return; }
      if (k === 'again') { gGoOutfit(0); return; }
      if (k === 'grp') { var gi = parseInt(b.getAttribute('data-i'), 10); if (gi >= 0 && gi < show.list.length) gGoOutfit(gi); return; }
    }
    if (k === 'skip') { start(); return; }
    if (!show.started) start();
    if (k === 'play') { pause(!show.paused); return; }
    if (k === 'prev') { goTo(Math.max(0, show.i - 1)); return; }
    if (k === 'next') { if (show.i + 1 < show.list.length) goTo(show.i + 1); else finish(); return; }
    if (k === 'again') { goTo(0); return; }
    if (k === 'wear') {
      var o = show.list[show.i]; if (!o || o.id === api.cur()) return;
      close(false, function () { try { api.wear(o.id); } catch (e) {} });   // 쇼를 닫고(0.22초) 꾸미기에서 갈아입는다 — 옷장 칸을 누를 때와 같은 함수
    }
  }

  /* ---- 열고 닫기 ---- */
  function under(on) {                                 // 뒤에 깔린 화면은 읽어 주는 프로그램 · 키보드가 지나치게(inert) — 「케이 무대」와 같은 방식
    try { var a = document.querySelector('.app'); if (a) { if (on) a.setAttribute('inert', ''); else a.removeAttribute('inert'); } } catch (e) {}
  }
  function open() {
    if (!api || !build()) return false;
    if (show) return true;
    var list = []; try { list = api.list() || []; } catch (e) { list = []; }
    if (!list.length) return false;
    var askMsg = '';
    if (G && api.greetInfo) {                          // 열기 전: 받을 영상이 있는데 받을 길이 없으면 쉬운 말로 알리고 열지 않는다 · 와이파이가 아니면 받을 양을 한 번 묻는다
      var inf = null; try { inf = api.greetInfo(list.map(function (o) { return o.id; }), { still: calm() }); } catch (e) { inf = null; }
      if (inf && inf.n > 0) {
        if (!inf.manifest || navigator.onLine === false) { try { api.toast('옷 영상을 받을 수 없습니다. 인터넷 연결을 확인해 주세요'); } catch (e) {} return false; }
        if (ASK_DATA && !freeNet() && (inf.bytes === 0 || inf.bytes >= 1048576)) {          // 1 MB 도 안 되는 양은 묻지 않는다
          var mb = Math.round(inf.bytes / 1048576);
          askMsg = '처음 볼 때 영상 ' + (mb >= 1 ? '약 ' + mb + ' MB를 ' : '을 ') + '데이터로 받습니다. 계속할까요?';
        }
      }
    }
    clearTimeout(closing);
    show = { list: list, i: 0, c: 0, t0: 0, acc: 0, paused: true, end: false, started: false, probe: 0, raf: 0, tok: ++tokN, hold: 0, ask: false, groups: null };
    qSeen = {};
    root.classList.toggle('calm', calm());
    root.classList.remove('leave'); root.classList.add('open');
    if (!calm()) { root.classList.remove('enter'); void root.offsetWidth; root.classList.add('enter'); setTimeout(function () { if (root) root.classList.remove('enter'); }, 340); }
    bars(); if (G) chips(); paintBars(0);
    slots[0].style.opacity = 1; slots[1].style.opacity = 0; slots[0].style.zIndex = 2; slots[1].style.zIndex = 1; front = 0;
    if (G) gLoad(slots[0], 0, 0); else slotLoad(slots[0], list[0], false);
    tag(list[0], 0, false); setPlayIcon();
    el.ctlShow.hidden = false; el.ctlEnd.hidden = true;
    if (el.introSub) el.introSub.textContent = '옷 ' + list.length + '벌';
    if (G) {                                           // 인사 모드: 여는 글 없이 바로(물음이 있으면 대답을 받고)
      if (el.ask) el.ask.hidden = true;
      under(true);
      try { root.focus({ preventScroll: true }); } catch (e) {}
      show.raf = requestAnimationFrame(loop);
      if (askMsg) { show.ask = true; el.askMsg.textContent = askMsg; el.ask.hidden = false; try { el.ask.querySelector('[data-kfs="askyes"]').focus({ preventScroll: true }); } catch (e) {} }
      else gGoLive();
      return true;
    }
    want(0); want(1); want(2);
    under(true);
    try { root.focus({ preventScroll: true }); } catch (e) {}
    if (calm()) start();
    else { el.intro.classList.remove('go'); void el.intro.offsetWidth; el.intro.classList.add('go'); show.introT = setTimeout(start, INTRO_MS); }   // 여는 글은 누르면 바로 넘어간다
    show.raf = requestAnimationFrame(loop);
    return true;
  }
  function close(now, after) {
    if (!show) return;
    cancelAnimationFrame(show.raf); clearTimeout(show.introT); clearTimeout(show.prepT);
    if (G) { gScreen(false); if (el.ask) el.ask.hidden = true; }
    show = null;
    slots.forEach(function (s) { stopSlot(s); });
    if (el.intro) el.intro.classList.remove('go');
    under(false);
    var fin = function () {
      if (!root) return;
      root.classList.remove('open', 'leave', 'enter');
      slots.forEach(function (s) { var v = s.querySelector('video'); if (v.getAttribute('src')) { v.removeAttribute('src'); try { v.load(); } catch (e) {} } s.classList.remove('vid-on', 'kb'); s._ended = false; });
      if (after) after();
    };
    clearTimeout(closing);
    if (now || calm()) { fin(); return; }
    root.classList.add('leave');
    closing = setTimeout(fin, 220);
    try { var o = document.getElementById('kwShowBtn'); if (o && !after) o.focus({ preventScroll: true }); } catch (e) {}   // 키보드(PC판)로 쓰던 자리로
  }
  // 지금 옷이 바뀌었을 때(다른 기기에서 맞춰 옴 등) 「입는 중」 딱지와 「이 옷 입기」 단추를 바로 맞춘다(움직임 없이)
  function refresh() {
    if (!show) return;
    if (G) { if (show.end) { var lo = show.list[show.i]; el.nm.innerHTML = esc(lo.name) + (lo.id === api.cur() ? '<span class="kfs-badge">입는 중</span>' : '') + '<small>마지막 옷입니다</small>'; } else tag(show.list[show.i], show.i, false); return; }
    if (show.end) { var cur = curOutfit(); el.nm.innerHTML = esc(cur.name) + '<span class="kfs-badge">입는 중</span><small>지금 옷으로 돌아왔습니다</small>'; return; }
    tag(show.list[show.i], show.i, false);
  }

  window.KFShow = {
    init: function (a) {
      api = a || null; if (a && typeof a.seg === 'number' && a.seg >= 2 && a.seg <= 30) SEG = a.seg;
      G = !!(a && a.greet && a.ensureGreet);                   // 인사 모드(KFS_REEL 'on')
      FLASH_ON = !!(a && a.flash); ASK_DATA = !(a && a.askData === false);
    },
    open: open, close: close, refresh: refresh,
    isOpen: function () { return !!show; },
    state: function () {                               // 시험·확인용(읽기만)
      if (!show) return null;
      var s = slots[front], v = s ? s.querySelector('video') : null, im = s ? s.querySelector('img') : null;
      return { c: show.c, ask: !!show.ask, greet: G, hold: !!show.hold, i: show.i, n: show.list.length, ids: show.list.map(function (o) { return o.id; }), end: show.end, paused: show.paused, started: show.started, seg: SEG,
        kind: s ? s._kind : '', shown: s ? s._id : '', vidOn: !!(s && s.classList.contains('vid-on')), vt: v ? v.currentTime : 0, vPaused: v ? v.paused : true,
        vSrc: v ? (v.getAttribute('src') || '') : '', img: im ? (im.getAttribute('src') || '') : '' };
    }
  };
})();
