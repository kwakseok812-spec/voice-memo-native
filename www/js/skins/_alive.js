/* O-1130 「건드리면 반응하는 케이」 공용 모듈 — 겉모습 「케이와 함께」(kay)가 쓴다. 장면(그림 + 같은 자리의 영상)을 건드리면 영상으로 반응한다.
 *  · 반응 목록은 파일 하나(assets/k/<옷>/alive/alive.json): 영상 이름·돌아오는 프레임·자리 보정값·부위 연결. 한 줄을 지우면 그 영상이 빠진다(코드 변경 없음). 영상이 하나도 없으면 말풍선 글만 바뀐다.
 *  · 부위는 머리 / 몸(한 덩어리) / 모은 손 셋뿐. 서버·권한·저장 0(반응 횟수·시각은 메모리에만).
 *  · 안전: 녹음 중·음성 통화·시작 인사·채팅 열림이면 반응 없음 / 화면이 안 보이면 영상 정지 / 움직임 줄이기·절전·배터리 15% 이하면 영상 대신 글만.
 *  스위치(이 파일 맨 위): ALIVE_TAP 'off' = 건드림 반응 전체 없음 · ALIVE_FX 'off' = 영상 없이 글만 · ALIVE_BREATH 'off' = 숨쉬기 효과 없음 · ALIVE_IDLE 'off' = 한가할 때 스스로 움직임 없음. 'off' 로 바꿔 새 번호로 낸다. */
(function (w) {
  'use strict';
  var ALIVE_TAP = 'on', ALIVE_FX = 'on', ALIVE_BREATH = 'on', ALIVE_IDLE = 'on';
  var doc = document;
  var REST_MS = 800,          // 반응과 반응 사이 쉼
      THIRD_MS = 30000,       // 「30초 안에 세 번째」
      RAPID_N = 5, RAPID_MS = 4000,   // 빠른 연타
      IDLE_AFTER = 120000, IDLE_GAP = 600000, IDLE_TICK = 15000,   // 한가할 때 스스로 움직임: 2분 넘게 아무 일 없고, 10분에 한 번 이하
      FADE_MS = 400, START_WAIT = 1600, MOVE_PX = 10, TAP_MS = 700;
  var HIS = [];               // 시험용 기록(메모리에만, 서버 0)

  function now() { try { return w.performance.now(); } catch (e) { return Date.now(); } }   // 단조 시계(기기 시각이 바뀌어도 쉬는 시간·30초 판정이 흔들리지 않게)
  function hour() { return new Date().getHours(); }
  function part() { var h = hour(); return (h >= 22 || h < 5) ? 'night' : (h < 10 ? 'am' : (h >= 12 && h < 18 ? 'pm' : 'day')); }
  function calmNow() { try { return !(w.KChar && KChar.motionOn && KChar.motionOn()) || (w.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return true; } }

  /* ---------- 반응 목록 읽기 ---------- */
  function load(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.clips) return null;
      var base = new URL(url, doc.baseURI), fps = j.fps || 24;
      var c = { raw: j, outfit: j.outfit || '', fps: fps, w: (j.ratio && j.ratio[0]) || 720, h: (j.ratio && j.ratio[1]) || 1280, still: j.still ? new URL(j.still, base).href : '', geo: j.geometry || {}, says: j.says || {}, clips: [] };
      (j.clips || []).forEach(function (k) {
        if (!k || !k.id || !k.file) return;
        c.clips.push({ id: k.id, url: new URL(k.file, base).href, frames: k.frames || 0, back: k.back || k.frames || 0, dx: +k.dx || 0, dy: +k.dy || 0, zone: [].concat(k.zone || 'body'), idle: !!k.idle, say: k.say || '' });
      });
      return c;
    }).catch(function () { return null; });
  }

  /* ---------- 하나 만들기 ----------
     o = { ctx, stage, media, still, vid, cfg, blocked():'' 또는 이유, zoneAt(x,y):'head'|'body'|'hands'|'', k():그림 배율(화면 px / 원본 px), say(text,ms), pulse(), scroll(), visible():장면이 보이는가 } */
  function create(o) {
    var cfg = o.cfg, v = o.vid, media = o.media, stage = o.stage, ctx = o.ctx;
    var S = { playing: null, taps: [], lastEnd: -1e9, lastTap: now(), lastIdle: -1e9,   /* lastTap: 만든 때부터 2분을 센다(처음부터 한가한 것으로 치지 않는다) */ bodyIx: 0, idleIx: 0, bad: {}, vis: true, destroyed: false, pend: null, srcId: '' };
    var timers = [], undo = [];
    function lon(t, ev, fn) { t.addEventListener(ev, fn); undo.push(function () { t.removeEventListener(ev, fn); }); }
    var ctx0 = ctx; ctx = { on: function (t, ev, fn) { lon(t, ev, fn); }, done: function (fn) { undo.push(fn); } };
    function after(fn, ms) { var h = setTimeout(function () { if (!S.destroyed) fn(); }, ms); timers.push(h); return h; }
    function sw(name) { return { TAP: ALIVE_TAP, FX: ALIVE_FX, BREATH: ALIVE_BREATH, IDLE: ALIVE_IDLE }[name] !== 'off'; }

    var clips = (cfg && cfg.clips) || [];
    function byId(id) { for (var i = 0; i < clips.length; i++) if (clips[i].id === id) return clips[i]; return null; }
    function ok(c) { return c && !S.bad[c.id]; }
    function ofZone(z) { return clips.filter(function (c) { return c.zone.indexOf(z) >= 0 && ok(c); }); }
    function fallback() { return ofZone('head')[0] || ofZone('third')[0] || null; }       // 몸 반응 영상이 하나도 안 남으면 손 흔들기

    function say(zoneKey, text) { try { o.say(text, 3600); } catch (e) {} HIS.push({ t: now(), say: zoneKey }); }
    function sayText(key) {
      var s = (cfg && cfg.says && cfg.says[key]) || {}, p = part();
      return s[p] || s.day || s.all || '';
    }

    /* ----- 영상 틀어 보기 ----- */
    function setSrc(c) {
      if (S.srcId === c.id) return;
      S.srcId = c.id; v.removeAttribute('src'); v.src = c.url; v.preload = 'auto';
      try { v.load(); } catch (e) {}
    }
    function place(c) {   // 그림과 겹치게 자리 보정(원본 영상 px 를 지금 화면 배율로)
      var k = o.k ? o.k() : 1;
      v.style.transform = (c.dx || c.dy) ? 'translate(' + (c.dx * k).toFixed(2) + 'px,' + (c.dy * k).toFixed(2) + 'px)' : '';
    }
    function finish(why) {
      var c = S.playing; if (!c) return; S.playing = null;
      var wasOn = v.classList.contains('on'); v.classList.remove('on'); media.classList.remove('rx');
      var done = function () { try { v.pause(); v.currentTime = 0; } catch (e) {} S.lastEnd = now(); };
      if (wasOn && why === 'end') after(done, FADE_MS + 40); else done();
      if (S.watch) { clearInterval(S.watch); S.watch = 0; }
      HIS.push({ t: now(), end: c.id, why: why });
    }
    function abort(why) { if (S.pend) { clearTimeout(S.pend); S.pend = null; } if (S.playing) { v.classList.remove('on'); finish(why || 'abort'); } }
    function backAt(c) { var f = cfg.fps || 24; return Math.max(0.3, (c.back || c.frames || 0) / f); }

    function play(c, kind) {
      if (S.playing || S.destroyed) return false;
      S.playing = c; var t0 = now(); HIS.push({ t: t0, play: c.id, kind: kind || '' });
      setSrc(c); place(c); try { v.currentTime = 0; } catch (e) {}
      var started = false, begin = function () {
        if (started || S.playing !== c) return; started = true;
        if (S.pend) { clearTimeout(S.pend); S.pend = null; }
        v.classList.add('on'); media.classList.add('rx');
        var tick = function () { if (S.playing !== c) return; if (v.currentTime >= backAt(c) || v.ended) finish('end'); };
        S.watch = setInterval(tick, 40);
      };
      var go = function () {
        var p; try { p = v.play(); } catch (e) { p = null; }
        var showFrame = function () {
          if (S.playing !== c) return;
          if (v.requestVideoFrameCallback) { try { v.requestVideoFrameCallback(function () { begin(); }); } catch (e) { begin(); } after(function () { if (v.readyState >= 2 && v.currentTime > 0) begin(); }, 400); }
          else begin();
        };
        if (p && p.then) p.then(showFrame, function () { S.bad[c.id] = 1; abort('playfail'); }); else showFrame();
      };
      S.pend = setTimeout(function () { S.pend = null; if (!started && S.playing === c) { S.bad[c.id] = 1; abort('timeout'); } }, START_WAIT);
      if (v.readyState >= 2) go(); else { var once = function () { v.removeEventListener('canplay', once); go(); }; v.addEventListener('canplay', once); ctx.done(function () { v.removeEventListener('canplay', once); }); }
      return true;
    }

    /* ----- 건드림 ----- */
    function recent(ms, zones) { var t = now() - ms; return S.taps.filter(function (x) { return x.t >= t && (!zones || zones.indexOf(x.z) >= 0); }); }
    function tap(zone) {
      var t = now(); S.lastTap = t;
      if (!zone || !sw('TAP')) return 'none';
      S.taps.push({ t: t, z: zone }); S.taps = S.taps.filter(function (x) { return t - x.t <= THIRD_MS; });
      var blk = o.blocked ? o.blocked() : ''; if (blk) { HIS.push({ t: t, zone: zone, blocked: blk }); return 'blocked'; }
      // 빠른 연타 5번 이상: 말하기 단추가 두 번 맥박(영상은 겹쳐 틀지 않는다)
      if (recent(RAPID_MS).length >= RAPID_N) {
        S.taps = S.taps.filter(function (x) { return t - x.t > RAPID_MS; });
        if (!S.rapidAt || t - S.rapidAt > 6000) { S.rapidAt = t; try { o.pulse(); } catch (e) {} say('ask', sayText('ask')); HIS.push({ t: t, zone: zone, kind: 'ask' }); return 'ask'; }
        return 'rapid';
      }
      if (zone === 'hands') {            // 모은 손: 쪽을 오늘 카드로 내림(말이 먼저, 0.5초 뒤 이동)
        say('hands', sayText('hands')); HIS.push({ t: t, zone: zone, kind: 'hands' });
        after(function () { try { o.scroll(); } catch (e) {} }, calmNow() ? 120 : 500);
        return 'hands';
      }
      if (S.playing) { HIS.push({ t: t, zone: zone, kind: 'counted' }); return 'counted'; }     // 영상 도는 중: 횟수만 센다
      if (t - S.lastEnd < REST_MS) { HIS.push({ t: t, zone: zone, kind: 'rest' }); return 'rest'; }
      var third = recent(THIRD_MS, ['head', 'body']).length >= 3, c = null, kind = zone;
      if (third) { c = ofZone('third')[0]; kind = 'third'; }
      else if (zone === 'head') c = ofZone('head')[0];
      else { var L = ofZone('body'); if (L.length) { c = L[S.bodyIx % L.length]; S.bodyIx++; } }
      if (!c && kind !== 'third') c = fallback();
      var key = kind === 'third' ? 'third' : zone;
      say(key, sayText(key));
      if (third) S.taps = S.taps.filter(function (x) { return x.z === 'hands'; });
      var fx = sw('FX') && !calmNow() && c && ok(c) && o.visible();
      if (fx) play(c, kind); else HIS.push({ t: t, zone: zone, kind: kind, textonly: 1 });
      return kind;
    }

    /* ----- 한가할 때 스스로 움직임 ----- */
    function idleTick() {
      if (!sw('IDLE') || !sw('FX') || calmNow() || S.playing || doc.hidden || !o.visible()) return;
      var t = now(); if (t - S.lastTap < IDLE_AFTER || t - S.lastIdle < IDLE_GAP) return;
      if (o.blocked && o.blocked()) return;
      var L = clips.filter(function (c) { return c.idle && ok(c); }); if (!L.length) return;
      var c = L[S.idleIx % L.length]; S.idleIx++; S.lastIdle = t; play(c, 'idle');
    }
    var tickH = setInterval(idleTick, IDLE_TICK); ctx.done(function () { clearInterval(tickH); });

    /* ----- 화면이 안 보이면 멈춤 ----- */
    var vis = function () { if (doc.hidden) { abort('hidden'); } syncBreath(); };
    ctx.on(doc, 'visibilitychange', vis);
    var io = null;
    try { if (w.IntersectionObserver) { io = new IntersectionObserver(function (es) { var e = es[es.length - 1]; S.vis = !!(e && e.isIntersecting); if (!S.vis) abort('offscreen'); syncBreath(); }, { threshold: 0.05 }); io.observe(stage); ctx.done(function () { io.disconnect(); }); } } catch (e) {}
    function syncBreath() {
      var on = sw('BREATH') && !calmNow() && !doc.hidden && S.vis;
      media.classList.toggle('breath', !!on);
    }
    syncBreath();
    var br = w.setInterval(syncBreath, 5000); ctx.done(function () { clearInterval(br); });
    v.addEventListener('error', function () { if (S.playing) { S.bad[S.playing.id] = 1; abort('error'); } });

    /* ----- 손가락: 누름과 쓸기 구분(10px) · 길게 누르기 메뉴·끌기·글자 선택 막기 ----- */
    var P = null;
    function pdown(ev) { if (ev.pointerType === 'mouse' && ev.button !== 0) return; P = { x: ev.clientX, y: ev.clientY, t: now(), id: ev.pointerId, moved: false }; stage.classList.add('dn'); }
    function pmove(ev) { if (P && !P.moved && Math.hypot(ev.clientX - P.x, ev.clientY - P.y) > MOVE_PX) { P.moved = true; stage.classList.remove('dn'); } }
    function pup(ev) {
      var p = P; P = null; stage.classList.remove('dn'); if (!p || p.moved) return;
      if (Math.hypot(ev.clientX - p.x, ev.clientY - p.y) > MOVE_PX) return;
      if (now() - p.t > TAP_MS * 6) return;                     // 아주 오래 누른 것은 누름이 아니다(길게 누르기 반응은 1판에 없다)
      tap(o.zoneAt(ev.clientX, ev.clientY));
    }
    function pcancel() { P = null; stage.classList.remove('dn'); }
    ctx.on(stage, 'pointerdown', pdown); ctx.on(stage, 'pointermove', pmove); ctx.on(stage, 'pointerup', pup); ctx.on(stage, 'pointercancel', pcancel);
    ctx.on(stage, 'contextmenu', function (e) { e.preventDefault(); });
    ctx.on(stage, 'dragstart', function (e) { e.preventDefault(); });
    ctx.on(stage, 'selectstart', function (e) { e.preventDefault(); });
    ctx.on(stage, 'keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tap('body'); } });

    // 첫 영상은 미리 준비(머리 누름이 가장 흔하다) — 소리 없음·화면에는 안 보임
    var first = ofZone('head')[0]; if (first && sw('FX')) after(function () { setSrc(first); }, 600);
    // 나머지 영상도 홈이 뜬 뒤 미리 받아 둠(숨은 video, 화면에 안 보임)
    var warm = [];
    if (sw('FX')) after(function () { clips.forEach(function (c) { if (first && c.id === first.id) return; try { var x = document.createElement('video'); x.muted = true; x.preload = 'auto'; x.setAttribute('playsinline', ''); x.src = c.url; x.load(); warm.push(x); } catch (e) {} }); }, 2500);
    undo.push(function () { warm.forEach(function (x) { try { x.removeAttribute('src'); x.load(); } catch (e) {} }); warm = []; });

    var api = {
      tap: tap, abort: abort, idleNow: idleTick, sync: syncBreath, force: function (id) { var c = byId(id); return c ? play(c, 'test') : false; }, playing: function () { return S.playing ? S.playing.id : ''; }, state: function () { return { playing: S.playing ? S.playing.id : '', bad: Object.keys(S.bad), taps: S.taps.length, vis: S.vis, src: S.srcId, clips: clips.map(function (c) { return c.id; }) }; },
      destroy: function () {
        S.destroyed = true; undo.forEach(function (f) { try { f(); } catch (e) {} }); undo = []; timers.forEach(clearTimeout); if (S.watch) clearInterval(S.watch); if (S.pend) clearTimeout(S.pend);
        try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {} v.classList.remove('on'); media.classList.remove('rx', 'breath'); stage.classList.remove('dn');
      }
    };
    return api;
  }

  w.SkinAlive = {
    load: load, create: create, history: function () { return HIS; }, part: part, calm: calmNow,
    switches: function () { return { ALIVE_TAP: ALIVE_TAP, ALIVE_FX: ALIVE_FX, ALIVE_BREATH: ALIVE_BREATH, ALIVE_IDLE: ALIVE_IDLE }; }
  };
})(window);
