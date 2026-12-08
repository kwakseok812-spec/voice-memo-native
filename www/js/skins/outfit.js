/* O-1096 겉모습 「오늘의 옷」(E) — 그날 입은 옷이 앱의 색이 된다. 공통 틀은 js/skin-core.js, 모양은 css/skins/outfit.css.
 *  · 색: assets/skin/outfit-palette.json(번들 13벌을 눈으로 확인한 표). 표에 없는 옷은 전신 사진에서 옷 색을 뽑아 글자 대비 4.5 이상이 되게 자동으로 맞춘다(derive).
 *  · 홈: 진짜 홈은 그대로 두고(숨김) 그 위에 겉모습 홈(#skinHome)을 올린다. 인사·상태 줄·진행 중 메모·오늘 한눈에 카드·녹음 단추는 진짜 노드를 옮겨 놓고, 도구 단추는 읽어서 대신 눌러 준다.
 *    끄면 옮긴 노드를 원래 자리로 돌려놓는다(skin-core 의 ctx 가 기록). PC 화면(폭 1024 이상 + 마우스)은 홈 배치를 안 바꾸고 색·글꼴만 따라온다.
 *  스위치: E_DARK 'off' = 어두운 화면 설정이어도 이 겉모습은 밝게(저장된 낮밤 값은 건드리지 않는다). */
(function (w) {
  'use strict';
  var E_DARK = 'on';
  var doc = document, root = doc.documentElement;
  var PAL = null, palP = null, FALLBACK = '#7a2a46', AUTO = {};     // AUTO: 표에 없는 옷의 뽑은 색(이 실행 동안만 — 기기에 아무것도 적지 않는다)
  var FABS = ['wool', 'floral', 'satin', 'velvet', 'basic'];

  function $(id) { return doc.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function U() { return w.Skin.util; }

  /* ---------- 색 계산(표에 없는 옷의 자동 보정 · 표를 만들 때도 같은 함수) ---------- */
  function h2r(h) { h = h.replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
  function r2h(c) { return '#' + c.map(function (v) { v = Math.max(0, Math.min(255, Math.round(v))); return (v < 16 ? '0' : '') + v.toString(16); }).join(''); }
  function lin(v) { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }
  function lum(c) { return .2126 * lin(c[0]) + .7152 * lin(c[1]) + .0722 * lin(c[2]); }
  function ratio(a, b) { var x = lum(a), y = lum(b), hi = Math.max(x, y), lo = Math.min(x, y); return (hi + .05) / (lo + .05); }
  function toHsl(c) {
    var r = c[0] / 255, g = c[1] / 255, b = c[2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, h = 0, s = 0, d = mx - mn;
    if (d) { s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) : mx === g ? ((b - r) / d + 2) : ((r - g) / d + 4); h *= 60; }
    return [h, s, l];
  }
  function hsl(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360; s = Math.max(0, Math.min(1, s)); l = Math.max(0, Math.min(1, l));
    function f(p, q, t) { if (t < 0) t += 1; if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < .5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; }
    if (!s) return [l * 255, l * 255, l * 255];
    var q = l < .5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    return [f(p, q, h + 1 / 3) * 255, f(p, q, h) * 255, f(p, q, h - 1 / 3) * 255];
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  // 글자색 fg 가 바탕들 bgs 모두에서 target 대비가 되게 명도를 조금씩 옮긴다(밝은 쪽은 어둡게, 어두운 쪽은 밝게)
  function fit(h, s, l, bgs, target, dir) {
    for (var i = 0; i < 60; i++) {
      var c = hsl(h, s, l), ok = bgs.every(function (b) { return ratio(c, b) >= target; });
      if (ok) return c; l += dir * .01; if (l < 0 || l > 1) break;
    }
    return hsl(h, s, clamp(l, 0, 1));
  }
  function derive(base) {
    var hh = toHsl(h2r(base)), h = hh[0], s = hh[1], l = hh[2], out = {};
    var sl = clamp(s, .12, .6);
    // 밝은 화면
    var bg = hsl(h, sl * .5, .935), surf = hsl(h, sl * .45, .975), surf2 = hsl(h, sl * .55, .905), soft = hsl(h, sl * .6, .86);
    var ink = hsl(h, clamp(s, .2, .5) * .8, .11);
    var sub = fit(h, clamp(s, .15, .4) * .7, .34, [surf2, soft, bg], 4.6, -1);
    var acc = fit(h, clamp(s, .3, .75), clamp(l, .28, .42), [surf, bg, soft, surf2], 4.6, -1);
    var on = ratio([255, 255, 255], acc) >= 4.5 ? [255, 255, 255] : ink;
    out.light = { bg: r2h(bg), surf: r2h(surf), surf2: r2h(surf2), ink: r2h(ink), sub: r2h(sub), acc: r2h(acc), on: r2h(on), soft: r2h(soft), line: 'rgba(' + acc.map(Math.round).join(',') + ',.24)', glow: 'rgba(255,255,255,.65)' };
    // 어두운 화면
    var dbg = hsl(h, clamp(s, .2, .55) * .6, .13), dsurf = hsl(h, clamp(s, .2, .55) * .55, .18), dsurf2 = hsl(h, clamp(s, .2, .55) * .55, .225), dsoft = hsl(h, clamp(s, .2, .55) * .55, .27);
    var dink = hsl(h, .4, .95), dsub = fit(h, .3, .76, [dsurf2, dsoft, dbg], 4.6, 1);
    var dacc = fit(h, clamp(s, .45, .85), .72, [dsurf, dbg, dsoft, dsurf2], 4.6, 1);
    var don = fit(h, .55, .13, [dacc], 4.6, -1);
    out.dark = { bg: r2h(dbg), surf: r2h(dsurf), surf2: r2h(dsurf2), ink: r2h(dink), sub: r2h(dsub), acc: r2h(dacc), on: r2h(don), soft: r2h(dsoft), line: 'rgba(' + dacc.map(Math.round).join(',') + ',.28)', glow: 'rgba(255,200,170,.45)' };
    return out;
  }
  function pairs(p) {         // 글자 대비 점검 쌍(시험 도구가 쓴다)
    var R = function (a, b) { return ratio(h2r(a), h2r(b)); };
    return { 'ink/bg': R(p.ink, p.bg), 'ink/surf': R(p.ink, p.surf), 'ink/soft': R(p.ink, p.soft), 'sub/bg': R(p.sub, p.bg), 'sub/surf': R(p.sub, p.surf), 'sub/surf2': R(p.sub, p.surf2), 'sub/soft': R(p.sub, p.soft), 'acc/bg': R(p.acc, p.bg), 'acc/surf': R(p.acc, p.surf), 'acc/soft': R(p.acc, p.soft), 'acc/surf2': R(p.acc, p.surf2), 'on/acc': R(p.on, p.acc) };
  }

  /* ---------- 표 읽기 · 자동 보정 ---------- */
  function loadPal() {
    if (palP) return palP;
    palP = fetch('assets/skin/outfit-palette.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { PAL = (j && j.outfits) || {}; return PAL; }).catch(function () { PAL = {}; return PAL; });
    return palP;
  }
  // 전신 사진에서 옷 색을 뽑는다(가슴~허리 가운데 조각에서 살색·배경색을 빼고 중앙값). 실패하면 null → 기본색
  function pickBase(url) {
    return new Promise(function (ok) {
      if (!url) return ok(null);
      var im = new Image(); im.crossOrigin = 'anonymous';
      im.onload = function () {
        try {
          var W = 72, H = 128, c = doc.createElement('canvas'); c.width = W; c.height = H; var g = c.getContext('2d'); g.drawImage(im, 0, 0, W, H);
          var bgc = g.getImageData(2, 2, 1, 1).data, px = g.getImageData(Math.round(W * .36), Math.round(H * .30), Math.round(W * .28), Math.round(H * .26)).data, A = [];
          for (var i = 0; i < px.length; i += 4) {
            var r = px[i], gg = px[i + 1], b = px[i + 2];
            var skin = r > 150 && r > gg && gg > b && (r - b) > 38 && (r - b) < 120 && gg > 95;
            var bgd = Math.abs(r - bgc[0]) + Math.abs(gg - bgc[1]) + Math.abs(b - bgc[2]) < 54;
            if (!skin && !bgd) A.push([r, gg, b]);
          }
          if (A.length < px.length / 4 * .12) return ok(null);
          var m = [0, 1, 2].map(function (k) { var v = A.map(function (a) { return a[k]; }).sort(function (x, y) { return x - y; }); return v[v.length >> 1]; });
          ok(r2h(m));
        } catch (e) { ok(null); }
      };
      im.onerror = function () { ok(null); };
      im.src = url;
    });
  }

  /* ---------- 마운트 ---------- */
  var M = null;
  var chgOn = false;      // KChar.onChange 는 걷어낼 길이 없어 한 번만 걸어 두고, 겉모습이 꺼져 있으면(M 없음) 아무것도 안 한다

  function curOutfit() { try { return (w.KChar && KChar.outfit) ? KChar.outfit() : null; } catch (e) { return null; } }
  function paletteFor(o) {
    var id = o && o.id || '', e = PAL && PAL[id];
    if (e) return { fab: e.fab || 'basic', light: e.light, dark: e.dark, known: true };
    var a = AUTO[id], d = derive(a || FALLBACK);
    return { fab: 'basic', light: d.light, dark: d.dark, known: false, auto: !!a };
  }
  function rgbOf(c) { var m = /#?([0-9a-f]{6})/i.exec(c || ''); return m ? h2r(m[1]).join(',') : '0,0,0'; }
  function paint() {                         // 지금 입은 옷의 색을 html 변수로(밝음·어두움 둘 다 적어 두면 낮밤 단추는 CSS 가 알아서 고른다)
    if (!M) return;
    var o = curOutfit(), p = paletteFor(o), keys = M.keys;
    ['light', 'dark'].forEach(function (mode) {
      var c = p[mode], k = mode === 'light' ? 'l' : 'd';
      ['bg', 'surf', 'surf2', 'ink', 'sub', 'acc', 'on', 'soft', 'line', 'glow'].forEach(function (n) { root.style.setProperty('--sk-' + k + '-' + n, c[n]); keys[('--sk-' + k + '-' + n)] = 1; });
      // 위험·끊김 빨강(--rec)은 이 겉모습의 바탕·판·덩어리 색 위에서 글자로 읽히게(4.5 이상) 명도를 맞춘다
      try { var bgs = [c.bg, c.surf, c.surf2, c.soft].map(h2r), rc = fit(352, .72, mode === 'light' ? .38 : .72, bgs, 4.6, mode === 'light' ? -1 : 1); root.style.setProperty('--sk-' + k + '-rec', r2h(rc)); keys['--sk-' + k + '-rec'] = 1; } catch (e) {}
      root.style.setProperty('--sk-' + k + '-acc-rgb', rgbOf(c.acc)); root.style.setProperty('--sk-' + k + '-surf-rgb', rgbOf(c.surf)); keys['--sk-' + k + '-acc-rgb'] = 1; keys['--sk-' + k + '-surf-rgb'] = 1;
    });
    root.setAttribute('data-skinfab', FABS.indexOf(p.fab) >= 0 ? p.fab : 'basic');
    var url = ''; try { url = (w.KChar && KChar.fullbodyUrl && o) ? KChar.fullbodyUrl(o) : ''; } catch (e) {}
    themeColor();
    if (o && !p.known && !p.auto && M.autoFor !== o.id) {          // 표에 없는 옷 → 한 번 뽑아 본다
      M.autoFor = o.id; var id = o.id;
      pickBase(url).then(function (b) { if (!M || !b) return; AUTO[id] = b; var c2 = curOutfit(); if (c2 && c2.id === id) paint(); });
    }
    if (M.home) paintHome();
  }
  function themeColor() {                     // 상태바 색: 겉모습 바탕색으로(끌 때 원래 값으로)
    var mt = doc.querySelector('meta[name="theme-color"]'); if (!mt || !M) return;
    var l = root.getAttribute('data-style') === 'light', v = getComputedStyle(root).getPropertyValue(l ? '--sk-l-bg' : '--sk-d-bg').trim();
    if (v) mt.setAttribute('content', v);
  }
  function lightLock() {                      // E_DARK 'off' — 어두운 화면 설정이어도 밝게(저장된 smart_theme 는 그대로)
    if (E_DARK !== 'off' || !M) return;
    if (root.getAttribute('data-style') !== 'light') root.setAttribute('data-style', 'light');
  }

  function mount(ctx) {
    M = { ctx: ctx, keys: {}, home: null, hctx: null, all: false, pose: '', poseAt: 0, born: Date.now(), autoFor: '', alive: true, wx: null, fig: '' };
    var mt = doc.querySelector('meta[name="theme-color"]'), mtOld = mt ? mt.getAttribute('content') : null, styleOld = root.getAttribute('data-style');
    ctx.done(function () {
      var m = M; M = null; if (!m) return;
      m.alive = false; Object.keys(m.keys).forEach(function (k) { root.style.removeProperty(k); });
      root.removeAttribute('data-skinfab');
      try { var dd = doc.querySelectorAll('#todayCard .sk-dup'); for (var di = 0; di < dd.length; di++) dd[di].classList.remove('sk-dup'); } catch (e) {}
      if (mt) { var l = (function () { try { return localStorage.getItem('smart_theme') === 'light'; } catch (e) { return false; } })(); mt.setAttribute('content', l ? '#F7F9FF' : '#070B1D'); }
      if (E_DARK === 'off') { var sv = null; try { sv = localStorage.getItem('smart_theme'); } catch (e) {} root.setAttribute('data-style', sv === 'light' ? 'light' : (sv === 'dark' ? 'dark' : (styleOld || 'dark'))); }
    });
    lightLock();
    ctx.observe(root, { attributes: true, attributeFilter: ['data-style'] }, function () { lightLock(); themeColor(); if (M && M.pvTheme !== root.getAttribute('data-style')) { M.pvTheme = root.getAttribute('data-style'); } });
    if (!chgOn) { chgOn = true; try { if (w.KChar && KChar.onChange) KChar.onChange(function () { if (M) paint(); }); } catch (e) {} }
    paint();
    loadPal().then(function () { if (M && M.alive) paint(); });
    try { if (w.KChar && KChar.ready) KChar.ready.then(function () { if (M) paint(); }); } catch (e) {}
    // 홈 배치는 폭이 바뀌면(폴드 접고 펴기 · PC 창) 다시 판단한다
    var mq = null; try { mq = w.matchMedia('(min-width:1024px) and (hover:hover) and (pointer:fine)'); } catch (e) {}
    var onMq = function () { homeSync(ctx); };
    if (mq) { if (mq.addEventListener) { mq.addEventListener('change', onMq); ctx.done(function () { mq.removeEventListener('change', onMq); }); } }
    homeSync(ctx);
  }
  function homeSync(ctx) {
    if (!M) return;
    var want = !U().pcLayout();
    if (want && !M.home) buildHome(ctx);
    else if (!want && M.home) { M.hctx.end(); M.home = null; M.hctx = null; root.removeAttribute('data-skinhome'); }
  }

  /* ---------- 겉모습 홈 ---------- */
  var IC = {
    home: '<path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-6h4v6"/>',
    note: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
    chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
    grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
    chev: '<path d="M6 9l6 6 6-6"/>'
  };
  function svg(k, cls) { return '<svg class="' + (cls || 'sk-ic') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + IC[k] + '</svg>'; }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  var WD = ['일', '월', '화', '수', '목', '금', '토'];

  function buildHome(ctx) {
    var host = $('homeView'), tc = $('todayCard'), prog = $('homeProgress'), say = $('homeSay'), rec = $('btnRecord');
    if (!host || !rec) return;
    var h = ctx.sub(); M.hctx = h;
    h.attr(root, 'data-skinhome', 'on');
    var el = doc.createElement('div'); el.id = 'skinHome'; el.className = 'sk-home'; el.setAttribute('data-pose', 'guide'); el.setAttribute('role', 'region'); el.setAttribute('aria-label', '오늘의 옷 홈');
    el.innerHTML =
      '<div class="sk-glow" aria-hidden="true"></div>' +
      '<div class="sk-stage">' +
        '<div class="sk-left">' +
          '<div class="sk-greet"><div class="sk-date"></div><h1 class="sk-h1"></h1></div>' +
          '<button type="button" class="sk-oc" aria-label="오늘의 옷 — 눌러서 옷 바꾸기"><span class="sk-lab">오늘의 옷</span><span class="sk-sw" aria-hidden="true"></span><b class="sk-on"></b><span class="sk-why"></span></button>' +
          '<button type="button" class="sk-bub" hidden></button>' +
          '<button type="button" class="sk-wx" hidden aria-label="오늘 날씨 자세히 보기"><span class="sk-t"></span><span class="sk-c"></span><span class="sk-s"></span></button>' +
        '</div>' +
        '<button type="button" class="sk-kay" aria-label="케이 — 눌러서 대화하기"><img class="sk-fig" alt="" draggable="false"></button>' +
      '</div>' +
      '<div class="sk-alerts"><div class="sk-say"></div><div class="sk-prog"></div></div>' +
      '<section class="sk-panel" aria-label="오늘 일정">' +
        '<div class="sk-ph"><h2>오늘 일정 <small></small></h2><button type="button" class="sk-rf" aria-label="오늘 일정 새로 고침">' + svg('refresh') + '</button></div>' +
        '<div class="sk-list"></div>' +
        '<div class="sk-quick"></div>' +
        '<div class="sk-foot"><button type="button" class="sk-sum" aria-expanded="false"><span class="sk-sumtx"></span>' + svg('chev', 'sk-ic sk-chev') + '</button><button type="button" class="sk-voice">말로 일정 잡기 <span aria-hidden="true">›</span></button></div>' +
        '<div class="sk-more"></div>' +
      '</section>' +
      '<nav class="sk-dock" aria-label="아래 줄">' +
        '<button type="button" class="sk-dk on" data-dk="home">' + svg('home') + '<span>홈</span></button>' +
        '<button type="button" class="sk-dk" data-dk="meetings">' + svg('note') + '<span>회의록</span></button>' +
        '<div class="sk-recw"></div>' +
        '<button type="button" class="sk-dk" data-dk="chat">' + svg('chat') + '<span>케이</span></button>' +
        '<button type="button" class="sk-dk" data-dk="all">' + svg('grid') + '<span>모두</span></button>' +
      '</nav>' +
      '<section class="sk-all" aria-label="모두 보기"><div class="sk-ah"><div><h1>모두 보기</h1><p class="sk-acount"></p></div><img class="sk-fig2" alt="" draggable="false"></div><div class="sk-ascroll"></div></section>';
    h.add(el, host);
    // 진짜 노드를 겉모습 틀로 옮긴다(끄면 원래 자리로)
    var q = function (s) { return el.querySelector(s); };
    if (say) h.move(say, q('.sk-say'));
    if (prog) h.move(prog, q('.sk-prog'));
    if (tc) h.move(tc, q('.sk-more'));
    h.move(rec, q('.sk-recw'));
    var H = M.home = { el: el, q: q, h: h, ctx: ctx, last: {} };
    // 누르기
    h.on(el, 'click', function (ev) {
      var t = ev.target, b;
      if ((b = t.closest('.sk-dk'))) { var k = b.getAttribute('data-dk'); if (k === 'home') setAll(false); else if (k === 'all') setAll(!M.all); else if (k === 'meetings') U().press($('btnMeetings')); else if (k === 'chat') U().press($('btnVoiceChat')); return; }
      if (t.closest('.sk-oc')) { U().press($('kSetBtn')); return; }
      if (t.closest('.sk-kay')) { U().press($('btnVoiceChat')); return; }
      if (t.closest('.sk-bub')) { var kb = $('kBubble'); if (M.bubKind === 'unread' && kb) U().press(kb); else U().press($('btnMeetings')); return; }
      if (t.closest('.sk-wx')) { U().td('wx'); return; }
      if (t.closest('.sk-rf')) { U().td('refresh'); return; }
      if (t.closest('.sk-voice')) { U().td('voice'); return; }
      if ((b = t.closest('.sk-sum'))) { var o = !el.classList.contains('more'); el.classList.toggle('more', o); b.setAttribute('aria-expanded', o ? 'true' : 'false'); fitHome(); return; }
      if ((b = t.closest('[data-ev]'))) { U().td('ev', b.getAttribute('data-ev')); return; }
      if (t.closest('[data-evmore]')) { U().td('evmore'); return; }
      if ((b = t.closest('[data-tool]'))) { var id = b.getAttribute('data-tool'), node = $(id); if (id) { if (M.all) setAll(false); U().press(node); } return; }
    });
    // 지켜보기: 카드가 다시 그려질 때 · 도구 단추가 켜지고 꺼질 때 · 인사·상태가 바뀔 때 · 홈이 닫힐 때
    if (tc) h.observe(tc, { childList: true, subtree: true }, function () { tagCard(); paintHome(); });
    var tools = $('homeTools'); if (tools) h.observe(tools, { attributes: true, subtree: true, attributeFilter: ['style', 'class', 'hidden'] }, function () { paintTools(); });
    var cb = $('btnCodek'); if (cb) h.observe(cb, { attributes: true, attributeFilter: ['style', 'class', 'hidden'] }, function () { paintTools(); });
    var hg = $('homeGreet'); if (hg) h.observe(hg, { childList: true, subtree: true, characterData: true }, function () { paintHome(); });
    if (say) h.observe(say, { attributes: true, attributeFilter: ['class'], childList: true, characterData: true, subtree: true }, function () { paintHome(); });
    var kbw = $('kBubbleWrap'); if (kbw) h.observe(kbw, { attributes: true, childList: true, characterData: true, subtree: true }, function () { paintHome(); });
    h.observe(host, { attributes: true, attributeFilter: ['style'] }, function () { if (host.style.display === 'none' && M.all) setAll(false, true); else fitHome(); });
    h.observe(root, { attributes: true, attributeFilter: ['class', 'data-fs'] }, function () { fitHome(); });
    h.on(w, 'resize', fitHome); h.on(w, 'orientationchange', fitHome);
    try { if (w.ResizeObserver) { var ro = new ResizeObserver(function () { fitHome(); }); [doc.querySelector('.topbar'), $('banner'), $('syncGate'), doc.body].forEach(function (n) { if (n) ro.observe(n); }); h.done(function () { ro.disconnect(); }); } } catch (e) {}
    h.after(fitHome, 300); h.after(fitHome, 1200);
    // 열린 뒤에 진행 중 메모·PC 끊김 줄이 생기거나 사라져도(녹음을 끝낸 직후 등) 다시 맞춘다
    try { var al = M.home && M.home.q('.sk-alerts'); if (al && w.ResizeObserver) { var ro2 = new ResizeObserver(function () { fitHome(); }); ro2.observe(al); h.done(function () { ro2.disconnect(); }); } } catch (e) {}
    h.every(function () { if (el.offsetParent) paintHome(); }, 20000);
    h.on(doc, 'visibilitychange', function () { if (!doc.hidden) paintHome(); });
    tagCard(); paintHome(); paintTools(); fitHome();
    if (!U().calm()) { el.classList.add('in'); h.after(function () { el.classList.remove('in'); }, 600); }
  }

  function setAll(on, silent) {
    var H = M && M.home; if (!H) return;
    M.all = !!on; H.el.classList.toggle('all', M.all);
    var dk = H.el.querySelectorAll('.sk-dk'); for (var i = 0; i < dk.length; i++) { var k = dk[i].getAttribute('data-dk'); dk[i].classList.toggle('on', (k === 'all') === M.all && (k === 'all' || k === 'home')); }
    if (M.all) paintAll();
    fitHome();
    try { w.scrollTo(0, 0); } catch (e) {}
  }

  // 카드 안에서 겉모습 홈이 따로 그리는 부분(일정 줄·날씨·머리줄)은 가린다 — 답할 메일·챙길 일·예약 알림 줄만 남는다
  function tagCard() {
    var tc = $('todayCard'); if (!tc) return;
    var hd = tc.querySelector('.td-head'); if (hd) hd.classList.add('sk-dup');
    var wx = tc.querySelector('.td-wx'); if (wx) wx.classList.add('sk-dup');
    var ss = tc.querySelectorAll('.td-sec');
    for (var i = 0; i < ss.length; i++) { var u = ss[i].querySelector('.td-sh use'); if (u && /#i-flag$/.test(u.getAttribute('href') || '')) ss[i].classList.add('sk-dup'); }
  }
  function cardCount(icon) {
    var tc = $('todayCard'); if (!tc) return -1;
    var ss = tc.querySelectorAll('.td-sec');
    for (var i = 0; i < ss.length; i++) { var u = ss[i].querySelector('.td-sh use'); if (u && (u.getAttribute('href') || '') === '#' + icon) { var em = ss[i].querySelector('.td-sh em'); return em ? (parseInt(em.textContent, 10) || 0) : 0; } }
    return -1;
  }
  function readWx() {
    var tc = $('todayCard'), b = tc && tc.querySelector('.td-wx'); if (!b) return M.wx;
    var bb = b.querySelector('b'), txt = bb ? bb.textContent : '', m = /(-?\d+)\s*°/.exec(txt), cond = b.querySelector('.wx-cond'), fl = bb && bb.querySelector('i'), tip = b.querySelector('.wx-tip');
    if (!m) return M.wx;
    M.wx = { t: m[1], c: cond ? cond.textContent.trim() : '', f: fl ? fl.textContent.trim() : '', tip: tip ? tip.textContent.trim() : '' };
    return M.wx;
  }

  var POSE_GAP = 20000;
  function figUrl(name) {
    var u = '', ph = false;
    try { u = KChar.poseUrl(name); } catch (e) { u = ''; }
    // PC 응답 없음(sorry 자세): 이 옷에 그 자세 그림이 없으면 걱정 표정 사진으로(시안 4-2). 그것도 없으면 아래 기본 순서
    if (!u && name === 'sorry') { try { u = KChar.exprUrl('concern', null, false, true); if (u) ph = true; } catch (e) { u = ''; } }
    if (!u && name !== 'guide') { try { u = KChar.poseUrl('guide'); } catch (e) { u = ''; } }
    if (!u) { try { u = KChar.exprUrl('smile', null, false, true); ph = true; } catch (e) { u = ''; } }
    return { u: u, ph: ph };
  }

  function paintHome() {
    var H = M && M.home; if (!H) return; var el = H.el, q = H.q, L = H.last;
    var f = null; try { f = (w.KDoor && KDoor.facts) ? KDoor.facts() : null; } catch (e) { f = null; }
    var set = function (key, node, val, html) { if (L[key] === val) return; L[key] = val; if (html) node.innerHTML = val; else node.textContent = val; };
    // 인사 · 날짜
    var d = new Date(), dl = (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + WD[d.getDay()] + '요일 · ' + two(d.getHours()) + ':' + two(d.getMinutes());
    set('date', q('.sk-date'), dl);
    set('greet', q('.sk-h1'), f ? f.greet : ($('homeGreet') ? $('homeGreet').innerHTML : '안녕하세요, <em>대표님</em>'), true);
    // 오늘의 옷
    var o = f && f.outfit; var oc = q('.sk-oc');
    oc.hidden = !o; if (o) { set('oname', q('.sk-on'), o.name); set('why', q('.sk-why'), f.why || ''); q('.sk-why').hidden = !f.why; }
    // 자세(20초에 한 번 이하 · 켠 직후 8초는 바로)
    var pose = f ? f.pose : 'guide', now = Date.now();
    if (pose !== M.pose && (!M.pose || now - M.poseAt >= POSE_GAP || now - M.born < 8000)) { M.pose = pose; M.poseAt = now; }
    var want = M.pose || 'guide', fg = figUrl(want), img = q('.sk-fig'), key = fg.u + '|' + (fg.ph ? 'p' : 'f');
    if (fg.u && L.fig !== key) { L.fig = key; img.src = fg.u; img.classList.toggle('ph', fg.ph); var i2 = q('.sk-fig2'); if (i2) { i2.src = fg.u; i2.classList.toggle('ph', fg.ph); } }
    if (el.getAttribute('data-pose') !== want) el.setAttribute('data-pose', want);
    // 말풍선: 안 읽은 말(보고 자세) 또는 90분 안 일정(수첩 자세)
    var bub = q('.sk-bub'), btxt = '', kind = '';
    var kt = $('kBubbleTitle'), unread = f && f.st && f.st.unseen > 0 && kt && kt.textContent.trim();
    if (want === 'report' && unread) { btxt = '<b>' + esc(kt.textContent.trim()) + '</b>' + (($('kBubblePrev') && $('kBubblePrev').textContent.trim()) ? '<small>' + esc($('kBubblePrev').textContent.trim()) + '</small>' : ''); kind = 'unread'; }
    else if (f && f.bubble && want === 'note') { var mm = f.ev ? f.ev.mins : 0; btxt = esc(f.bubble).replace(/(\d{2}:\d{2})/, '<b>$1</b>') + '<small>' + (mm > 0 ? mm + '분 뒤' : '지금') + '</small>'; kind = 'event'; }
    M.bubKind = kind; bub.hidden = !btxt; if (L.bub !== btxt) { L.bub = btxt; bub.innerHTML = btxt; }
    // 날씨(진짜 카드의 날씨 줄을 읽어 그대로 보여 준다)
    var wx = readWx(), wb = q('.sk-wx'); wb.hidden = !wx;
    if (wx) { set('wxt', q('.sk-t'), wx.t + '°'); set('wxc', q('.sk-c'), wx.c); set('wxs', q('.sk-s'), (wx.f ? '<span class="sk-sf">' + esc(wx.f) + '</span>' : '') + (wx.f && wx.tip ? '<span class="sk-sd"> · </span>' : '') + (wx.tip ? '<span class="sk-stp">' + esc(wx.tip) + '</span>' : ''), true); }
    // 일정 판
    var lst = (w.TodayCard && TodayCard.list) ? TodayCard.list() : null, lh = '', hd = '';
    if (!lst) { hd = '일정을 아직 못 불러왔어요'; lh = '<div class="sk-none">PC가 일정을 올리면 여기에 보여 드려요</div>'; }
    else {
      hd = lst.total + '건' + (lst.at ? ' · ' + lst.at + ' 기준' : '');
      var its = lst.items.slice(0, 3);
      if (!lst.total) lh = '<div class="sk-none">오늘 등록된 일정이 없어요</div>';
      else if (!its.length) lh = '<div class="sk-none">남은 일정이 없어요</div>';
      else lh = its.map(function (e) {
        return '<button type="button" class="sk-ev ' + esc(e.state) + '" data-ev="' + e.i + '"><span class="sk-et">' + (e.allDay ? '종일' : esc(e.start)) + '</span><span class="sk-en"><b>' + esc(e.title) + '</b>' + (e.place ? '<small>' + esc(e.place) + '</small>' : '') + '</span>' + (e.state === 'next' ? '<span class="sk-tag">다음</span>' : (e.state === 'now' ? '<span class="sk-tag">지금</span>' : '')) + '</button>';
      }).join('') + ((lst.items.length > 3 || lst.past) ? '<button type="button" class="sk-evm" data-evmore>' + [lst.items.length > 3 ? '외 ' + (lst.items.length - 3) + '건' : '', lst.past ? '지난 일정 ' + lst.past + '건' : ''].filter(Boolean).join(' · ') + ' — 전체 보기</button>' : '');
    }
    set('ph', q('.sk-ph small'), hd); set('list', q('.sk-list'), lh, true);
    // 아래 줄 요약(답할 메일 · 챙길 일 · 예약 알림)
    var mail = cardCount('i-mail'), task = cardCount('i-tasks'), parts = [];
    if (mail >= 0) parts.push(mail ? '답할 메일 ' + mail : '답할 메일 없음');
    if (task > 0) parts.push('챙길 일 ' + task);
    var rem = (function () { var tc = $('todayCard'), r = tc && tc.querySelector('.td-rem,[data-td="rems"]'); return r ? 1 : 0; })();
    if (rem) parts.push('예약 알림');
    set('sum', q('.sk-sumtx'), parts.length ? parts.join(' · ') : '더 보기');
    var vb = q('.sk-voice'); vb.hidden = !(lst || $('todayCard') && $('todayCard').style.display !== 'none');
    // 진행 중 메모가 있으면 판 바로 위에(실패한 메모는 빨강)
    var pr = $('homeProgress'), pon = !!(pr && pr.style.display !== 'none' && pr.offsetHeight >= 0 && pr.style.display !== 'none');
    el.classList.toggle('has-prog', pon);
    var sy = $('homeSay'), son = !!(sy && sy.classList.contains('ksay-on'));
    el.classList.toggle('has-say', son); el.classList.toggle('say-down', !!(sy && sy.classList.contains('ksay-down')));
    var sig = [L.greet, L.oname, L.why, L.bub, L.wxt, L.wxs, L.fig, want, pon ? 'P' : '', son ? 'S' : ''].join('|'); if (L.sig !== sig) { L.sig = sig; fitHome(); }
    paintTools();
    if (M.all) paintAll();
  }

  function paintTools() {
    var H = M && M.home; if (!H) return;
    var tools = U().tools(), byId = {}; tools.forEach(function (t) { byId[t.id] = t; });
    // 바로가기(아래 판): 건강 · 문서 · PC 상태 — 그 겉모습에서 1번에 닿아야 하는 것
    var chips = ['btnHealth', 'btnDocs', 'btnPcStatus'].filter(function (id) { return byId[id]; }), html = chips.map(function (id) {
      var t = byId[id]; return '<button type="button" class="sk-qc" data-tool="' + id + '"><svg class="sk-ic" viewBox="0 0 24 24" aria-hidden="true"><use href="' + esc(t.icon) + '"/></svg><span>' + esc(t.name) + '</span></button>';
    }).join('');
    if (H.last.quick !== html) { H.last.quick = html; H.q('.sk-quick').innerHTML = html; }
    H.q('.sk-quick').hidden = !chips.length;
    if (M.all) paintAll();
  }
  function paintAll() {
    var H = M && M.home; if (!H) return;
    var tools = U().tools(), prim = U().primary, byId = {}; tools.forEach(function (t) { byId[t.id] = t; });
    var tile = function (id, name, icon) { return '<button type="button" class="sk-tile" data-tool="' + esc(id) + '"><svg class="sk-ic" viewBox="0 0 24 24" aria-hidden="true"><use href="' + esc(icon) + '"/></svg><span>' + esc(name) + '</span></button>'; };
    var first = [], n = 0;
    prim.forEach(function (id) {
      if (id === 'btnVoiceChat') first.push(tile(id, '케이 대화', '#i-chat'));
      else if (id === 'btnRecord') first.push(tile(id, '회의 녹음', '#i-mic'));
      else if (byId[id]) first.push(tile(id, byId[id].name, byId[id].icon));
    });
    var rest = tools.filter(function (t) { return prim.indexOf(t.id) < 0; }), r1 = rest.filter(function (t) { return !t.wide; }), r2 = rest.filter(function (t) { return t.wide; });
    n = first.length + rest.length;
    var html = '<div class="sk-asec">자주 쓰는 것</div><div class="sk-agrid">' + first.join('') + '</div>' +
      (r1.length ? '<div class="sk-asec">도구</div><div class="sk-agrid">' + r1.map(function (t) { return tile(t.id, t.name, t.icon); }).join('') + '</div>' : '') +
      (r2.length ? '<div class="sk-asec">PC · 안경 연결</div><div class="sk-agrid">' + r2.map(function (t) { return tile(t.id, t.name, t.icon); }).join('') + '</div>' : '');
    if (H.last.all !== html) { H.last.all = html; H.q('.sk-ascroll').innerHTML = html; }
    H.q('.sk-acount').textContent = '기능 ' + n + '개';
  }

  // 화면 높이에 맞춰 겉모습 홈의 높이를 정하고, 모자라면 아래 순서대로 한 가지씩 줄인다.
  //   날씨 체감·우산 → 바로가기 칩 → 천 조각 작게 → 옷 이유 → 일정 2건만 → 말풍선 → 날씨 → 일정 1건만 → 날짜 줄
  //   녹음 단추 · 문제 알림 줄(#homeSay) · 못 올린 녹음/진행 중 메모(#homeProgress)는 어떤 단계에서도 줄이지 않는다(가리지 않는다)
  var TIGHT = ['tt-quick', 'tt-ev2', 'tt-ev1', 'tt-sub', 'tt-sw', 'tt-tip', 'tt-why', 'tt-bub', 'tt-wx', 'tt-date'];   // 앞 셋은 아래 일정 판을 줄여 무대를 넓히고, 뒤 여섯은 왼쪽 글을 줄인다(체감 줄 → 견본 → 우산 한 줄 → 옷 이유 → 말풍선 → 날씨 → 날짜 순)
  function fitHome() {
    var H = M && M.home; if (!H) return; var el = H.el;
    var top = el.getBoundingClientRect().top + (w.pageYOffset || 0), vh = w.innerHeight || doc.documentElement.clientHeight || 800;
    var h = Math.max(420, Math.round(vh - top));
    if (el.style.height !== h + 'px') el.style.height = h + 'px';
    var st = H.q('.sk-stage'), lf = H.q('.sk-left'), wide = (w.innerWidth || 390) >= 700, t = 0;
    var on = {}; var apply = function () { TIGHT.forEach(function (c) { el.classList.toggle(c, !!on[c]); }); };
    if (!wide) {
      apply();
      var i = 0;
      while (i < 3 && st.clientHeight < MIN_STAGE) { on[TIGHT[i]] = 1; i++; apply(); t++; }        // 무대가 낮으면 일정 판부터 줄인다(칩 → 일정 2건 → 일정 1건)
      for (var j = 3; j < TIGHT.length && lf.scrollHeight > st.clientHeight - 4; j++) { on[TIGHT[j]] = 1; apply(); t++; }   // 왼쪽 글이 넘치면 한 가지씩 줄인다
    } else {                                   // 펼친 폭: 왼쪽 글이 그 아래 알림 줄·일정 판과 겹치면 한 가지씩 줄인다(일정 판 → 글 순서, 기본 폭과 같은 순서)
      apply();
      var pn = H.q('.sk-panel'), al = H.q('.sk-alerts');
      var avail = function () { var lim = (al && al.offsetHeight > 0 ? al : pn).getBoundingClientRect().top; return lim - st.getBoundingClientRect().top; };
      for (var k = 0; k < TIGHT.length && lf.scrollHeight > avail() - 4; k++) { on[TIGHT[k]] = 1; apply(); t++; }
    }
    if (el.getAttribute('data-tight') !== String(t)) el.setAttribute('data-tight', String(t));
  }
  var MIN_STAGE = 300;                        // 케이가 이보다 작아지지 않게 — 무대가 이보다 낮으면 줄일 수 있는 것을 먼저 줄인다

  function ok() {         // skin-core 확인: 겉모습 홈이 있고 녹음 단추가 거기에 있으며(눈에 보이면 크기도) 문제가 없다
    if (!M) return false;
    if (!M.home) return true;                                  // PC 화면(홈 배치 없음)은 색만
    var el = M.home.el, rec = $('btnRecord');
    if (!rec || rec.closest('#skinHome') !== el) return false;
    var hv = $('homeView'), shown = hv && hv.style.display !== 'none' && getComputedStyle(hv).display !== 'none';
    if (shown) { var r = rec.getBoundingClientRect(); if (r.width < 30 || r.height < 30) return false; }
    return true;
  }

  w.Skin.register('outfit', {
    mount: mount, ok: ok,
    back: function () { if (M && M.all && M.home) { var hv = $('homeView'); if (hv && hv.style.display !== 'none') { setAll(false); return true; } } return false; },
    momentHost: function () { var H = M && M.home; if (!H || M.all) return null; var k = H.q('.sk-kay'); return k && k.offsetParent ? k : null; },
    derive: derive, pairs: pairs
  });
  w.SkinOutfit = { repaint: function () { if (M && M.home) paintHome(); }, state: function () { return M ? { all: M.all, pose: M.pose, home: !!M.home, keys: Object.keys(M.keys).length } : null; }, derive: derive, pairs: pairs, toHsl: toHsl, hsl: hsl, r2h: r2h, h2r: h2r };
})(window);
