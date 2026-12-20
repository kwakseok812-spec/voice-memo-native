/* ============================================================================
 * jarvis-mascot.js — 자비스 캐릭터 (O-1422, v11.06)
 * 자비스 방 뒤 배경 층에 캐릭터를 녹여 넣고, 자비스의 상태에 맞는 자세로 바꾼다. 말풍선 옆 아바타·홈 입구 아이콘은 얼굴 컷.
 *  · 이미지는 앱 번들 img/jarvis/ (서버·Supabase 사용 0 · 새 권한 0). 불러오기에 실패하면 이 모듈은 아무것도 켜지 않고 예전 청록 동그라미 그대로.
 *  · 스위치 JARVIS_MASCOT(app.js): 'off' 면 이 모듈은 init 만 받고 아무 일도 하지 않는다(v11.05 와 같은 화면).
 *  · 기기별 설정(자비스 방 ⋯ 메뉴 「자비스 캐릭터」 한 칸): 자동(상태 따라 자세 바뀜) → 고정(서 있는 자세만) → 끔.
 *  · 연결: jarvis-chat.js 가 init / state / onOpen / shot 을 부른다. 이 파일은 jarvis-chat.js 안을 읽지 않는다.
 * ==========================================================================*/
(function (global) {
  'use strict';
  var BASE = 'img/jarvis/';
  var KEY = 'jv_mascot', KEY_DAY = 'jv_mascot_hello';
  var ONE = { 2: 3000, 9: 2600, 10: 2800, 13: 2400, 16: 2600, 22: 2200, 12: 4000, 23: 4000 };   // 1회성 자세 → 보이는 시간(ms)
  var HOLD = { 2: 1, 9: 1, 10: 1, 13: 1, 22: 1 };                                               // 최소 1.5초는 보이게 지키는 자세
  var MIN_HOLD = 1500, BURST = 1200;
  var BLOCK = { bad_sender: 1, too_long: 1, unsupported_op: 1, work_off: 1, work_unavailable: 1, upload_lost: 1, notready: 1 };   // 「고칠 일」 막힘 → 경고 표지판(23). 나머지 오류 = 곤란(12)

  var sw = 'off', root = null, layer = null, imgA = null, imgB = null, flip = 0, ok = false, inited = false, opened = false;
  var base = 1, cur = 0, shownAt = 0, lastReq = 0, pend = 0, pendT = 0, backT = 0, voiceT = 0;
  var prev = null, firstSync = true, helloDone = false, lastInfo = null, preloaded = {};

  function lsGet(k) { try { return global.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { global.localStorage.setItem(k, v); } catch (e) {} }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function src(p) { return BASE + 'p' + pad(p) + '.webp'; }
  function mode() { var m = lsGet(KEY); return m === 'fixed' || m === 'off' ? m : 'auto'; }
  function active() { return sw === 'on' && ok && mode() !== 'off'; }
  function reduced() {
    try { if (global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches) return true; } catch (e) {}
    return !!(root && root.getAttribute('data-calm') === '1');
  }
  function visible() { return !!(root && layer && root.offsetParent !== null && !global.document.hidden); }

  /* ---- 자리: 입력 바·시작 단추 줄 위에 서고, 발은 그 뒤로 숨는다(바 높이는 화면마다 달라 매번 잰다) ---- */
  var placeQ = 0;
  function place() {
    placeQ = 0;
    if (!layer || layer.hidden || !visible()) return;
    var vh = global.innerHeight, top = vh, i, e, q = ['.jv-bar-in', '#jvTasks', '#jvChips'];
    for (i = 0; i < q.length; i++) { e = root.querySelector(q[i]); if (e && e.offsetHeight > 0) top = Math.min(top, e.getBoundingClientRect().top); }
    if (top >= vh) return;
    var talk = layer.classList.contains('talk');
    var st = layer.style; st.width = st.height = st.marginLeft = '';           // 먼저 원래 크기로 재고
    var H = layer.offsetHeight || 300, hb = 120, hd = root.querySelector('.jv-top');
    if (hd && hd.offsetHeight) hb = hd.getBoundingClientRect().bottom;
    if (!talk) {                                                                // 빈 방: 안내 말풍선 아래 남은 자리에 얼굴이 다 보이게 크기를 맞춘다
      var lg = root.querySelector('#jvLog'), cb = hb, k = lg ? lg.children : [], n;
      for (n = k.length - 1; n >= 0; n--) { if (k[n].offsetHeight > 0) { cb = Math.max(cb, k[n].getBoundingClientRect().bottom); break; } }
      var fit = Math.floor((top - cb - 6) / 0.72);
      if (fit < H) { H = Math.max(0, fit); st.width = st.height = H + 'px'; st.marginLeft = (-H / 2) + 'px'; }
    }
    var feet = top + Math.round(H * (talk ? 0.18 : 0.28));                      // 발끝은 입력 바 뒤로 들어간다(빈 방 28%·대화 18%, 아래 끝은 서서히 사라지는 부분)
    layer.style.bottom = Math.max(0, vh - feet) + 'px';
    layer.classList.toggle('tight', H < 130 || (talk && (feet - H) < hb - H * 0.45));   // 서 있을 자리가 모자라면(키보드가 올라온 때 등) 잠시 숨는다
  }
  function schedulePlace() { if (!placeQ) placeQ = global.requestAnimationFrame ? global.requestAnimationFrame(place) : setTimeout(place, 16); }

  /* ---- 자세 바꾸기 ---- */
  function preload(p) {
    if (preloaded[p]) return; preloaded[p] = 1;
    var im = new global.Image(); im.decoding = 'async'; im.src = src(p);
  }
  function paintPose(p) {
    if (!layer) return;
    var t = flip ? imgA : imgB, o = flip ? imgB : imgA; flip ^= 1;
    t.onerror = function () { t.classList.remove('show'); };
    t.src = src(p); t.classList.add('show'); o.classList.remove('show');
    layer.setAttribute('data-p', pad(p));
    layer.classList.remove('pop'); if (ONE[p] && !reduced()) { void layer.offsetWidth; layer.classList.add('pop'); }
    layer.classList.toggle('float', (p === 1 || p === 11 || p === 21) && !reduced());
  }
  function apply(p) {
    clearTimeout(pendT); pend = 0; clearTimeout(backT);
    cur = p; shownAt = Date.now();
    if (!active()) return;
    paintPose(p);
    if (ONE[p]) backT = setTimeout(function () { backT = 0; if (cur === p) { cur = 0; req(base); } }, ONE[p]);
  }
  /* 첫 변경은 바로, 1.2초 안에 연달아 오면 마지막 것만, 1회성(09·10·22…)은 1.5초 보인 뒤 교체, 오류(12·23)는 즉시 끼어든다 */
  function req(p, shot) {
    if (!active()) { cur = p; return; }
    var now = Date.now(), urgent = (p === 12 || p === 23);
    if (urgent) { lastReq = now; apply(p); return; }
    if (p === cur && !shot) { clearTimeout(pendT); pend = 0; return; }       // 이미 그 자세 — 기다리던 교체가 있으면 취소
    if (pend === p && !shot) return;                                          // 같은 교체가 이미 기다리는 중
    var holding = !!(HOLD[cur] && now - shownAt < MIN_HOLD);
    var burst = !shot && now - lastReq < BURST;
    lastReq = now;
    if (holding) { pend = p; clearTimeout(pendT); pendT = setTimeout(function () { if (pend) apply(pend); }, MIN_HOLD - (now - shownAt) + 20); return; }
    if (burst) { pend = p; clearTimeout(pendT); pendT = setTimeout(function () { if (pend) apply(pend); }, 700); return; }
    apply(p);
  }
  function setBase(p) { base = p; req(p); }

  /* ---- 상태 → 자세 ---- */
  function poseOf(i) {
    if (mode() === 'fixed') return 1;
    var v = voice(); if (v) return v;
    var pr = i.prog;
    if (pr !== null && pr !== undefined) {                               // 지금 답하는 중인 말이 있다
      switch (pr) {
        case 'received': case 'queued': case '': return i.kind === 'gen' ? 15 : 3;
        case 'writing': return 8;
        case 'planning': return 4;
        case 'finding': return 19;
        case 'reading': return /\.(xlsx?|xlsm|csv)$/i.test(i.fname || '') ? 7 : 18;
        case 'editing': return /\.(xlsx?|xlsm|csv)$/i.test(i.fname || '') ? 7 : 8;
        case 'checking': case 'gen_upscaling': return 14;
        case 'sending': return 17;
        case 'gen_starting': case 'gen_making': case 'gen_finishing': return 15;
        case 'loading': case 'switching': case 'waiting_stt': case 'pc_busy': case 'ram_low':
        case 'gen_waiting': case 'gen_queued': case 'gen_queued_ram': case 'gen_paused_stt': return 21;
        default: return 21;
      }
    }
    switch (i.jv) {
      case 'sleeping': case 'off': return 11;
      case 'loading': case 'pc_busy': case 'waiting_stt': return 21;
      case 'writing': return 8;
      case 'making': return 15;
      case 'broken': return 12;
      default: return 1;
    }
  }
  function voice() {                                                       // 말하는 중(05) · 듣는 중(06): 폰 말로 대화·컴퓨터 읽어 주기
    try {
      var jv = global.JarvisVoice, pv = global.JarvisPcVoice;
      if (jv && jv.active && jv.active() && jv._v) { var m = jv._v().mode; if (m === 'speak') return 5; if (m === 'listen') return 6; }
      if (pv && pv._v) { var V = pv._v(); if (V.cur) return 5; if (V.listening) return 6; }
    } catch (e) {}
    return 0;
  }
  function pollVoice() {
    clearTimeout(voiceT);
    if (!active() || !opened) return;
    if (visible() && lastInfo && mode() === 'auto') { var p = poseOf(lastInfo); if (p !== base) setBase(p); }
    voiceT = setTimeout(pollVoice, 700);
  }

  /* ---- jarvis-chat.js 가 부르는 곳 ---- */
  function state(i) {
    if (sw !== 'on') return;
    lastInfo = i; schedulePlace();
    try { layer && layer.classList.toggle('talk', (i.turns || 0) > 0); } catch (e) {}
    var last = i.last || null, pv = prev;
    var sig = last ? last.id + '|' + last.st + '|' + (last.code || '') : '';
    var shot = 0;
    if (!firstSync && pv) {
      if (sig && sig !== pv.sig && last) {                                    // 막 끝난(또는 막 실패한) 말이 생겼다
        if (last.st === 'err' && last.code !== 'cancel') shot = BLOCK[last.code] ? 23 : 12;
        else if (last.st === 'done' && last.kind === 'gen') shot = 10;
        else if (last.st === 'done' && last.atts > 0 && !last.remote) shot = 9;
      }
      if (!shot && pv.prog === 'sending' && i.prog !== 'sending' && !(last && last.st === 'err')) shot = 22;
      if (!shot && pv.jv === 'loading' && i.jv === 'ready' && !i.busy) shot = 13;
    }
    prev = { sig: sig, prog: i.prog, jv: i.jv };
    firstSync = false;
    var p = poseOf(i);
    base = p;
    if (shot) { if (shot === 12 || shot === 23) req(shot, true); else req(shot, true); }
    else setBase(p);
  }
  function shot(name) {                                                     // 바깥에서 한 번 보여 줄 자세(안내 16 등)
    if (!active() || mode() !== 'auto') return;
    var map = { note: 16, hello: 2 };
    if (map[name]) req(map[name], true);
  }
  function today() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function onOpen(turns) {
    opened = true; firstSync = true; prev = null; schedulePlace(); setTimeout(place, 250);
    if (!active()) return;
    [1, 3, 8, 11, 12, 21, 15].forEach(preload);                             // 자주 쓰는 자세만 미리(나머지는 필요할 때)
    var first = lsGet(KEY_DAY) !== today();
    if (mode() === 'auto' && (first || (!turns && !helloDone))) { helloDone = true; lsSet(KEY_DAY, today()); apply(2); }
    else apply(base || 1);
    pollVoice();
  }

  /* ---- 설정(자비스 방 ⋯ 메뉴 한 칸): 자동 → 고정 → 끔 ---- */
  var LAB = { auto: '자동', fixed: '고정', off: '끔' };
  function label() { return '자비스 캐릭터 · ' + LAB[mode()]; }
  function cycle() {
    var m = mode(), n = m === 'auto' ? 'fixed' : (m === 'fixed' ? 'off' : 'auto');
    lsSet(KEY, n); refresh(); return LAB[n];
  }
  function refresh() {
    var on = active();
    var h = global.document.documentElement;
    h.classList.toggle('jv-mas', on);
    h.classList.toggle('jv-mas-layer', on);
    if (layer) layer.hidden = !on;
    if (!on) { clearTimeout(pendT); clearTimeout(backT); clearTimeout(voiceT); cur = 0; return; }
    if (opened) { cur = 0; if (lastInfo) base = poseOf(lastInfo); apply(base || 1); pollVoice(); }
  }

  /* ---- 시작 ---- */
  function homeIcon() {                                                    // 홈 「자비스」 입구: 채팅 아이콘 → 얼굴(배지·누름 반응·동작은 그대로)
    var b = global.document.getElementById('btnJarvisChat'); if (!b) return;
    var ic = b.querySelector('.khbar-ic'); if (!ic || ic.querySelector('img')) return;
    ic.classList.add('jvm-face');
    var im = global.document.createElement('img'); im.src = BASE + (global.document.documentElement.getAttribute('data-kbig') === 'on' ? 'face01_big.webp' : 'face01.webp'); im.alt = ''; im.setAttribute('aria-hidden', 'true'); im.draggable = false;
    im.onerror = function () { im.onerror = null; if (/face01_big/.test(im.src)) im.src = BASE + 'face01.webp'; };   // 큰 그림이 없으면 예전 96px 그림으로
    ic.appendChild(im);
  }
  function init(c) {
    if (inited) return; inited = true;
    c = c || {};
    sw = c.on === 'on' ? 'on' : 'off';
    if (sw !== 'on') return;
    root = global.document.getElementById('jarvisView'); if (!root) { sw = 'off'; return; }
    var probe = new global.Image();                                         // 이미지가 앱 안에 없거나 못 읽으면 이 모듈은 켜지지 않는다(동그라미 그대로)
    probe.onload = function () {
      layer = global.document.createElement('div');
      layer.id = 'jvMas'; layer.className = 'jvm'; layer.setAttribute('aria-hidden', 'true'); layer.hidden = true;
      layer.innerHTML = '<div class="jvm-glow"></div><img alt="" draggable="false"><img alt="" draggable="false">';
      var im = layer.querySelectorAll('img'); imgA = im[0]; imgB = im[1];
      root.insertBefore(layer, root.firstChild);
      ok = true; refresh(); if (active()) homeIcon();
      global.addEventListener('resize', schedulePlace); global.addEventListener('scroll', schedulePlace, { passive: true });
      try { if (global.visualViewport) global.visualViewport.addEventListener('resize', schedulePlace); } catch (e) {}
      root.addEventListener('focusin', function () { setTimeout(schedulePlace, 120); setTimeout(schedulePlace, 450); });
      root.addEventListener('focusout', function () { setTimeout(schedulePlace, 120); setTimeout(schedulePlace, 450); });
      global.document.addEventListener('visibilitychange', function () {
        if (!layer) return;
        if (global.document.hidden) layer.classList.remove('float');
        else { layer.classList.toggle('float', (cur === 1 || cur === 11 || cur === 21) && !reduced()); pollVoice(); }
      });
    };
    probe.onerror = function () { ok = false; };
    probe.src = BASE + 'face01.webp';
  }

  global.JarvisMascot = {
    init: init, state: state, onOpen: onOpen, shot: shot, cycle: cycle, label: label, mode: mode,
    available: function () { return sw === 'on' && ok; },
    _s: function () { return { cur: cur, base: base, sw: sw, ok: ok, mode: mode() }; }
  };
})(window);
