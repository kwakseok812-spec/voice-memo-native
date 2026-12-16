/* O-1096 겉모습 고르기 — 공통 틀(배포 1). 꾸미기 「겉모습」 탭에서 「기본」·「기본 · 케이 없음」과 겉모습을 번갈아 고른다.
 *  · 기본 = 겉모습 없는 지금 홈. 겉모습을 고르지 않으면(localStorage smart_skin 없음) 겉모습 파일은 읽지도 않고 이 파일은 탭만 그린다.
 *  · 겉모습 하나 = css/skins/<id>.css + js/skins/<id>.js(register 로 mount 를 내놓는다) + assets/skin/ 의 미리보기 그림.
 *  · 색: 겉모습 CSS 가 html[data-skin="<id>"] 아래에서 이미 있는 색 변수(--bg0 --text --p1 …)를 덮어쓴다. styles.css 는 색을 바꾸지 않는다.
 *  · 안전장치: ① 시작할 때 index.html 머리의 작은 스크립트가 감시표(smart_skin_try)를 적고, 겉모습 홈이 제대로 그려진 것을 본 뒤 여기서 지운다 —
 *      지워지지 않은 채 다시 시작되면(그리다 멈춤) 기본 디자인으로 돌아오고 알려 준다. ② 겉모습 파일에서 난 오류는 바로 잡아 기본 디자인으로 되돌린다(그 겉모습은 이 판에서 「준비 중」).
 *      ③ 겉모습을 끌 때는 옮긴 노드·붙인 요소·속성·타이머·관찰자를 한꺼번에 되돌린다(ctx 가 만들 때 전부 기록).
 *  스위치(이 파일 맨 위): SKIN_UI 'off' = 고르는 탭도 겉모습도 없다(저장된 값이 있어도 기본 디자인) · SKIN_E 'off' = 오늘의 옷만 끔.
 *  서버·SQL·권한 변경 0. 저장은 이 기기에만(폰과 PC가 따로). */
(function (w) {
  'use strict';
  var SKIN_UI = 'on';
  var SKIN_E = 'on';
  var SKIN_A = 'on';       // 케이의 방(배포 2)
  var SKIN_C = 'on';       // 화보(배포 2)
  var SKIN_P = 'on';       // O-1181 「기본 · 케이 없음」(저장 값 plain) — 'off' 로 바꿔 새 번호로 내면 고르기 카드가 없고, 저장된 값이 plain 이어도 「기본」으로 시작한다(오류·안내 없음)
  var SKIN_K = 'on';       // 케이와 함께(O-1130 시험판) — 'off' 로 바꿔 새 번호로 내면 고르기 카드도 첫 자동 전환도 없고, 저장된 값이 kay 여도 기본 디자인으로 시작한다
  var SKIN_PRIMARY = ['btnMeetings', 'btnHealth', 'btnVoiceChat', 'btnJarvisChat', 'btnCodex', 'btnRecord', 'btnDocs', 'btnPcStatus'];   // 겉모습 홈의 「자주 쓰는 것」으로 올릴 홈 단추 id(나머지는 자동으로 「모두」에 모인다)
  var LS = 'smart_skin', LS_TRY = 'smart_skin_try', LS_FELL = 'smart_skin_fell', LS_BAD = 'smart_skin_bad', LS_SEEN = 'smart_skin_seen', LS_KAYAUTO = 'smart_skin_kay_auto';
  var doc = document, root = doc.documentElement;
  var DEFS = [
    // O-1181 겉모습 파일이 없는 선택지: 홈의 케이 대문만 걷는다(js/k-door.js KDoor.mode). 카드는 「기본」 바로 다음 칸
    { id: 'plain', name: '기본 · 케이 없음', sub: '원래 홈 · 인사 글만', plain: true, on: function () { return SKIN_P !== 'off'; } },
    { id: 'outfit', name: '오늘의 옷', deps: ['_kit'], on: function () { return SKIN_E !== 'off'; } },
    // light = 「밝은 쪽 고정」: 어두운 화면 설정이어도 밝게 보이고(저장된 smart_theme 는 건드리지 않음) 상태바 색(theme-color)도 bar 로 바꿨다가 돌아올 때 되돌린다. deps = 같이 읽는 공용 파일(js/skins/<이름>.js)
    { id: 'room', name: '케이의 방', light: true, bar: '#e6d9c8', deps: ['_kit'], on: function () { return SKIN_A !== 'off'; } },
    { id: 'cover', name: '화보', light: true, bar: '#f0e8e9', deps: ['_kit'], on: function () { return SKIN_C !== 'off'; } },
    // O-1130 케이와 함께: 공용 모듈 _alive.js(건드림 반응)를 같이 읽는다. PC 화면(폭 1024 이상 + 마우스)에서는 이 겉모습이 없다(고르기 카드도 자동 전환도 없음)
    { id: 'kay', name: '케이와 함께', light: true, bar: '#dccdd1', deps: ['_kit', '_alive'], on: function () { return SKIN_K !== 'off' && !U.pcLayout(); } }
  ];
  var lockObs = null, lockId = '';
  var cur = null, loading = null, regs = {}, undoT = 0, barEl = null, mqPc = null;

  function $(id) { return doc.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }
  // 앱 번호는 화면 위쪽 「v10.54」 표시(앱의 APP_VERSION 그대로)에서 읽는다 — 배포 때 번호를 올리면 이것도 따라간다. 못 읽으면 머리 스크립트가 기억해 둔 값
  function build() { var t = doc.getElementById('appVerTop'), v = t ? String(t.textContent || '').trim().replace(/^v/i, '') : ''; return v || String(w.__skinB || 'x'); }
  function curId() { return cur ? cur.id : ((lsGet(LS) === 'plain' && usable('plain')) ? 'plain' : ''); }       // 지금 쓰는 모습('' = 기본)
  function doorSync() { try { if (w.KDoor && KDoor.mode) KDoor.mode(curId() === 'plain' ? 'off' : 'on'); } catch (e) {} }   // 케이 대문을 plain 일 때만 걷는다
  function def(id) { for (var i = 0; i < DEFS.length; i++) if (DEFS[i].id === id) return DEFS[i]; return null; }
  function usable(id) { var d = def(id); return !!d && SKIN_UI !== 'off' && d.on() && !isBad(id); }
  function badList() { var o = null; try { o = JSON.parse(lsGet(LS_BAD) || 'null'); } catch (e) {} return (o && o.b === build() && o.ids) ? o.ids : []; }
  function isBad(id) { return badList().indexOf(id) >= 0; }
  function markBad(id) { var l = badList(); if (l.indexOf(id) < 0) l.push(id); lsSet(LS_BAD, JSON.stringify({ b: build(), ids: l })); }
  function themeMode() { return root.getAttribute('data-style') === 'light' ? 'light' : 'dark'; }
  function calm() { try { return !(w.KChar && KChar.motionOn && KChar.motionOn()) || (w.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return true; } }

  /* ---------- 아래에 잠깐 뜨는 한 줄(알림 · 5초 되돌리기) ---------- */
  function bar(msg, btnLabel, onBtn, ms, above) {
    clearTimeout(undoT);
    if (!barEl) { barEl = doc.createElement('div'); barEl.id = 'skBar'; barEl.className = 'sk-bar'; barEl.setAttribute('role', 'status'); doc.body.appendChild(barEl); }
    barEl.innerHTML = '<span class="sk-bar-tx">' + esc(msg) + '</span>' + (btnLabel ? '<button type="button" class="sk-bar-btn">' + esc(btnLabel) + '</button>' : '');
    var b = barEl.querySelector('.sk-bar-btn');
    if (b) b.addEventListener('click', function () { barClose(); try { onBtn && onBtn(); } catch (e) {} });
    barEl.classList.add('on');
    if (above) {      // 단추 판(케이에게 말하기·회의 녹음) 바로 위에 띄운다 — 그 단추를 가리지 않게
      try { var dk = doc.querySelector('.ky-deck'), r = dk && dk.getBoundingClientRect(); if (r && r.height > 0 && r.top > 70 && r.top < (w.innerHeight || 800)) barEl.style.bottom = Math.round((w.innerHeight || 800) - r.top + 10) + 'px'; } catch (e) {}
    }
    undoT = setTimeout(barClose, ms || 5000);
  }
  function barClose() { clearTimeout(undoT); if (barEl) { var e = barEl; barEl = null; e.parentNode && e.parentNode.removeChild(e); } }

  /* ---------- 불러오기 ---------- */
  function loadCss(d) {
    return new Promise(function (ok) {
      var l = doc.querySelector('link[data-skin-css="' + d.id + '"]');
      if (!l) { l = doc.createElement('link'); l.rel = 'stylesheet'; l.href = 'css/skins/' + d.id + '.css'; l.setAttribute('data-skin-css', d.id); var pc = doc.querySelector('link[href$="pc-layout.css"]'); if (pc && pc.parentNode) pc.parentNode.insertBefore(l, pc); else doc.head.appendChild(l); }   // pc-layout.css 는 「반드시 마지막」이라 그 앞에 붙인다
      if (l.sheet) return ok(true);
      var t = setTimeout(function () { ok(!!l.sheet); }, 5000);
      l.addEventListener('load', function () { clearTimeout(t); ok(true); }); l.addEventListener('error', function () { clearTimeout(t); ok(false); });
    });
  }
  function loadScript(name) {
    return new Promise(function (ok) {
      var cur0 = doc.querySelector('script[data-skin-js="' + name + '"]'); if (cur0 && cur0.getAttribute('data-ok') === '1') return ok(true);
      var s = cur0 || doc.createElement('script'); if (!cur0) { s.src = 'js/skins/' + name + '.js'; s.setAttribute('data-skin-js', name); }
      var t = setTimeout(function () { ok(false); }, 5000);
      s.addEventListener('load', function () { clearTimeout(t); s.setAttribute('data-ok', '1'); ok(true); }); s.addEventListener('error', function () { clearTimeout(t); ok(false); });
      if (!cur0) doc.head.appendChild(s);
    });
  }
  function loadJs(d) {
    if (regs[d.id]) return Promise.resolve(true);
    var chain = Promise.resolve(true);
    (d.deps || []).forEach(function (n) { chain = chain.then(function (ok) { return ok ? loadScript(n) : false; }); });
    return chain.then(function (ok) { return ok ? loadScript(d.id).then(function (o) { return o && !!regs[d.id]; }) : false; });
  }

  /* ---------- 겉모습이 쓰는 도구(ctx) — 만든 것을 전부 기록해 두었다가 끌 때 한꺼번에 되돌린다 ---------- */
  function makeCtx(id) {
    var undo = [], moved = [];
    var c = {
      id: id, root: root, doc: doc, undo: undo, moved: moved,
      on: function (t, ev, fn, o) { t.addEventListener(ev, fn, o); undo.push(function () { t.removeEventListener(ev, fn, o); }); },
      every: function (fn, ms) { var h = setInterval(fn, ms); undo.push(function () { clearInterval(h); }); return h; },
      after: function (fn, ms) { var h = setTimeout(fn, ms); undo.push(function () { clearTimeout(h); }); return h; },
      observe: function (target, opts, fn) { var mo = new MutationObserver(fn); mo.observe(target, opts); undo.push(function () { mo.disconnect(); }); return mo; },
      add: function (el, parent, before) { parent.insertBefore(el, before || null); undo.push(function () { if (el.parentNode) el.parentNode.removeChild(el); }); return el; },
      move: function (node, parent, before) { moved.push({ node: node, parent: node.parentNode, next: node.nextSibling }); parent.insertBefore(node, before || null); },
      attr: function (el, k, v) { var had = el.hasAttribute(k), old = el.getAttribute(k); el.setAttribute(k, v); undo.push(function () { if (had) el.setAttribute(k, old); else el.removeAttribute(k); }); },
      cls: function (el, k) { var had = el.classList.contains(k); el.classList.add(k); undo.push(function () { if (!had) el.classList.remove(k); }); },
      css: function (el, k, v) { var old = el.style.getPropertyValue(k), pr = el.style.getPropertyPriority(k); el.style.setProperty(k, v); undo.push(function () { if (old) el.style.setProperty(k, old, pr); else el.style.removeProperty(k); }); },
      done: function (fn) { undo.push(fn); },
      // 따로 걷을 수 있는 작은 묶음(예: 겉모습 홈만 — 화면 폭이 바뀌면 다시 만든다). 부모를 걷을 때 함께 걷힌다.
      sub: function () {
        var k = makeCtx(id), ended = false;
        k.end = function () {
          if (ended) return; ended = true;
          while (k.undo.length) { try { k.undo.pop()(); } catch (e) {} }
          while (k.moved.length) { var x = k.moved.pop(); try { x.parent.insertBefore(x.node, (x.next && x.next.parentNode === x.parent) ? x.next : null); } catch (e) {} }
        };
        undo.push(k.end);
        return k;
      }
    };
    return c;
  }
  function teardown() {
    var m = cur; if (!m) return; cur = null;
    try { m.api.unmount && m.api.unmount(m.ctx); } catch (e) {}
    var u = m.ctx.undo; while (u.length) { try { u.pop()(); } catch (e) {} }
    var mv = m.ctx.moved; while (mv.length) { var x = mv.pop(); try { x.parent.insertBefore(x.node, (x.next && x.next.parentNode === x.parent) ? x.next : null); } catch (e) {} }
    lockOff();
    root.removeAttribute('data-skin'); root.removeAttribute('data-skinhome');
    var l = doc.querySelectorAll('link[data-skin-css],script[data-skin-js]'); for (var i = 0; i < l.length; i++) l[i].parentNode && l[i].parentNode.removeChild(l[i]);
  }

  /* ---------- 밝은 쪽 고정(케이의 방·화보) — smart_theme 저장값은 건드리지 않는다 ---------- */
  function savedStyle() { var v = lsGet('smart_theme'); if (v === 'light' || v === 'dark') return v; try { return (w.matchMedia && matchMedia('(prefers-color-scheme: light)').matches) ? 'light' : 'dark'; } catch (e) { return 'dark'; } }
  function setBar(hex) { var mt = doc.querySelector('meta[name="theme-color"]'); if (mt && hex) mt.setAttribute('content', hex); }
  function lockOn(d) {
    lockOff(); lockId = d.id;
    root.setAttribute('data-style', 'light'); setBar(d.bar);
    try { lockObs = new MutationObserver(function () { if (lockId && root.getAttribute('data-style') !== 'light') root.setAttribute('data-style', 'light'); }); lockObs.observe(root, { attributes: true, attributeFilter: ['data-style'] }); } catch (e) {}
  }
  function lockOff() {
    if (!lockId) return; lockId = '';
    if (lockObs) { try { lockObs.disconnect(); } catch (e) {} lockObs = null; }
    var m = savedStyle(); root.setAttribute('data-style', m); setBar(m === 'light' ? '#F7F9FF' : '#070B1D');
  }

  /* ---------- 고르기 ---------- */
  function fell(id, why, quiet) {     // 겉모습을 못 쓰게 됐다 → 기본 디자인으로 돌아오고 한 번 알린다
    try { markBad(id); } catch (e) {}
    teardown(); lsDel(LS); lsDel(LS_TRY); doorSync();
    if (!quiet) bar('겉모습을 불러오지 못해서 기본 디자인으로 돌아왔어요', '', null, 6000);
    paneDraw();
  }
  function confirm(m) {               // 겉모습 홈이 제대로 그려졌는지 보고 감시표를 지운다
    var n = 0;
    (function tick() {
      if (cur !== m) return;
      var ok = true; try { ok = !m.api.ok || !!m.api.ok(m.ctx); } catch (e) { ok = false; }
      if (!ok && n++ < 8) return setTimeout(tick, 250);
      if (!ok) return fell(m.id, 'check');
      lsDel(LS_TRY);
    })();
  }
  function set(id, o) {
    o = o || {};
    var prev = curId();
    if (!id || id === 'now') { teardown(); lsDel(LS); lsDel(LS_TRY); doorSync(); paneDraw(); if (!o.quiet && prev) undoBar('now', '기본', prev); return Promise.resolve(true); }
    if (id === 'plain') {                                          // 겉모습 파일 없이 대문만 걷는 선택지
      if (!usable('plain')) return Promise.resolve(false);
      if (prev === 'plain') return Promise.resolve(true);
      teardown(); lsSet(LS, 'plain'); lsDel(LS_TRY); doorSync(); paneDraw(); seen();
      if (!o.quiet) undoBar('plain', def('plain').name, prev);
      return Promise.resolve(true);
    }
    if (!usable(id)) return Promise.resolve(false);
    if (cur && cur.id === id) return Promise.resolve(true);
    var d = def(id); teardown();
    lsSet(LS, id); doorSync(); if (!o.boot) lsSet(LS_TRY, JSON.stringify({ id: id, n: 1, b: build() }));   // 시작할 때(boot)는 머리 스크립트가 센 횟수를 그대로 둔다
    root.setAttribute('data-skin', id);
    if (d.light) lockOn(d);
    var seq = loading = {};
    return Promise.all([loadCss(d), loadJs(d)]).then(function (r) {
      if (loading !== seq) return false;
      if (!r[0] || !r[1]) { fell(id, 'load'); return false; }
      var ctx = makeCtx(id), api = regs[id], m = { id: id, api: api, ctx: ctx };
      cur = m;
      try { api.mount(ctx); } catch (e) { fell(id, 'mount'); return false; }
      if (cur !== m) return false;
      confirm(m); paneDraw(); seen();
      if (!o.quiet) undoBar(id, d.name, prev);
      return true;
    });
  }
  function undoBar(id, name, prev) {
    var c = String(name).charCodeAt(String(name).length - 1), jong = (c >= 0xAC00 && c <= 0xD7A3) ? (c - 0xAC00) % 28 : 1;    // 끝 글자 받침: 없음·ㄹ 이면 「로」, 그 밖은 「으로」(화보로 · 케이와 함께로 · 기본으로)
    bar('「' + name + '」' + ((jong === 0 || jong === 8) ? '로' : '으로') + ' 바꿨어요', '되돌리기', function () { set(prev || 'now', { quiet: true }); }, 5000);
  }

  /* ---------- 꾸미기 「겉모습」 탭 ---------- */
  function previewUrl(id) { var d = def(id); return 'assets/skin/preview_' + id + '_' + ((d && d.light) ? 'light' : themeMode()) + '.jpg'; }
  function paneDraw() {
    var pane = $('kwSkinPane'); if (!pane || SKIN_UI === 'off') return;
    var now = curId();
    var cards = [{ id: 'now', name: '기본', sub: '홈에 케이가 서 있어요', bad: false }].concat(DEFS.filter(function (d) { return d.on(); }).map(function (d) { return { id: d.id, name: d.name, sub: d.sub || '', bad: isBad(d.id), light: !!d.light }; }));
    pane.innerHTML = '<div class="kw-sec"><b>겉모습</b><small>누르면 바로 바뀝니다</small></div><div class="sk-cards" role="radiogroup" aria-label="겉모습">' +
      cards.map(function (c) {
        var on = (c.id === 'now' && !now) || c.id === now;
        return '<button type="button" class="sk-card' + (on ? ' on' : '') + (c.bad ? ' bad' : '') + '" role="radio" aria-checked="' + (on ? 'true' : 'false') + '" data-skin-pick="' + c.id + '"' + (c.bad ? ' disabled' : '') + '>' +
          '<span class="sk-pv"><img alt="" loading="lazy" draggable="false" src="' + esc(previewUrl(c.id)) + '"></span>' +
          '<span class="sk-nm"><b>' + esc(c.name) + '</b><small>' + (c.bad ? '준비 중' : [on ? '<span class="sk-nb">지금 쓰는 중</span>' : '', c.light ? '<span class="sk-nb">밝은 화면만</span>' : '', c.sub ? '<span class="sk-nb">' + esc(c.sub) + '</span>' : ''].filter(Boolean).join('<span class="sk-sep"> · </span>')) + '</small></span></button>';
      }).join('') + '</div>' +
      '<button type="button" class="btn ghost sk-gohome" data-skin-home>홈에서 보기</button>';
    sepFix(pane);
  }
  // 부제가 두 줄로 꺾이면 줄 끝에 가운뎃점이 남지 않게: 점을 감추고 둘째 말을 아래 줄로 둔다(한 줄이면 「지금 쓰는 중 · 밝은 화면만」 그대로) — 카드 5장 공통
  function sepFix(pane) {
    var run = function () {
      var l = pane.querySelectorAll('.sk-nm small');
      for (var i = 0; i < l.length; i++) {
        var sm = l[i], sp = sm.querySelector('.sk-sep'); if (!sp) continue; sm.classList.remove('sk-wrap');
        var n = sm.querySelectorAll('.sk-nb'); if (n.length < 2 || !n[0].offsetParent) continue;
        if (n[1].getBoundingClientRect().top > n[0].getBoundingClientRect().bottom - 2) sm.classList.add('sk-wrap');
      }
    };
    try { w.requestAnimationFrame(run); } catch (e) { run(); }
    if (!pane.__skSep) { pane.__skSep = 1; try { if (w.ResizeObserver) new ResizeObserver(function () { run(); }).observe(pane); else w.addEventListener('resize', run); } catch (e) {} }
  }
  function paneOpen() { paneDraw(); seen(); }
  function paneClick(ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest('[data-skin-pick],[data-skin-home]') : null; if (!b) return;
    if (b.hasAttribute('data-skin-home')) { try { w.SmartHome.showHome(); } catch (e) {} return; }
    var id = b.getAttribute('data-skin-pick'); if (id === (curId() || 'now')) return;
    set(id);
  }

  /* ---------- 처음 보였다는 작은 점(설명 글 없음) ---------- */
  function dots() {
    if (SKIN_UI === 'off' || lsGet(LS_SEEN) === '1') return;
    if (lsGet(LS)) { lsSet(LS_SEEN, '1'); return; }                  // 이미 겉모습을 쓰는 사람에게는 처음 점이 필요 없다
    [$('kSetBtn'), $('kwTabSkin')].forEach(function (b) { if (b && !b.querySelector('.sk-dot')) { var i = doc.createElement('i'); i.className = 'sk-dot'; i.setAttribute('aria-hidden', 'true'); b.appendChild(i); } });
  }
  function seen() { lsSet(LS_SEEN, '1'); var d = doc.querySelectorAll('.sk-dot'); for (var i = 0; i < d.length; i++) d[i].parentNode && d[i].parentNode.removeChild(d[i]); }

  /* ---------- 겉모습 홈이 쓰는 공통 도구 ---------- */
  var U = {
    esc: esc,
    pcLayout: function () { try { return !!(w.matchMedia && matchMedia('(min-width:1024px) and (hover:hover) and (pointer:fine)').matches) && root.getAttribute('data-pc') !== 'off'; } catch (e) { return false; } },
    // 홈 도구 단추를 읽는다(이름·작은 글·그림 · 보이는지). 앱이 숨긴 기능(스위치 꺼짐)은 겉모습에서도 안 보인다.
    tools: function () {
      var out = [], list = doc.querySelectorAll('#homeTools .tool, #btnCodek');
      for (var i = 0; i < list.length; i++) {
        var b = list[i], cs = getComputedStyle(b); if (cs.display === 'none' || b.hidden) continue;
        var nm = b.querySelector('b'), sm = b.querySelector('small'), use = b.querySelector('.ic use');
        out.push({ id: b.id, el: b, name: nm ? nm.textContent.trim() : '', sub: sm ? sm.textContent.trim() : '', icon: use ? (use.getAttribute('href') || '') : '', wide: b.classList.contains('wide') });
      }
      return out;
    },
    // 대신 눌러 주기 — 진짜 단추의 click() (숨겨진 단추도 눌린다)
    press: function (el) { try { el && el.click(); } catch (e) {} },
    // 오늘 한눈에 카드의 누름 길(data-td)을 그대로 부른다(카드가 접혀 있어도 된다)
    td: function (kind, i) {
      var card = $('todayCard'); if (!card) return;
      var b = doc.createElement('button'); b.type = 'button'; b.setAttribute('data-td', kind); if (i != null) b.setAttribute('data-i', String(i)); b.style.display = 'none';
      card.appendChild(b); try { b.click(); } catch (e) {} if (b.parentNode) b.parentNode.removeChild(b);
    },
    primary: SKIN_PRIMARY, themeMode: themeMode, calm: calm, lsGet: lsGet
  };

  w.Skin = {
    register: function (id, api) { regs[id] = api; },
    set: set, current: function () { return cur ? cur.id : ''; }, paneOpen: paneOpen, util: U,
    switches: function () { return { SKIN_UI: SKIN_UI, SKIN_E: SKIN_E, SKIN_A: SKIN_A, SKIN_C: SKIN_C, SKIN_K: SKIN_K }; },
    // 밝은 쪽 고정 중인지 · 낮밤 단추를 눌렀을 때(app.js applyTheme 앞 훅)
    locked: function () { return !!lockId; },
    lockedTap: function () { bar('이 겉모습은 낮 분위기라 밝은 화면만 있어요', '', null, 3000); },
    setBar: setBar,
    // 겉모습 홈의 「모두」가 열려 있으면 뒤로 가기가 그것만 닫는다(app.js goBack)
    back: function () { try { return !!(cur && cur.api.back && cur.api.back()); } catch (e) { return false; } },
    // 순간 연출(손 하트)이 들어갈 자리 — 겉모습 홈에서 케이가 보이면 그 상자(k-moment.js)
    momentHost: function () { try { return cur && cur.api.momentHost ? cur.api.momentHost() : null; } catch (e) { return null; } }
  };

  /* ---------- 시작 ---------- */
  function init() {
    // 겉모습 파일 안에서 난 오류는 바로 기본 디자인으로
    w.addEventListener('error', function (e) {
      var f = String((e && e.filename) || ''); if (!cur) return;
      if (f.indexOf('/skins/') >= 0 || f.indexOf('skin-core') >= 0) fell(cur.id, 'error');
    });
    // 먹통 감시표·머리 스크립트가 같은 판 번호를 쓰게 맞춰 둔다(앱 번호가 바뀐 첫 시작에도 감시 횟수가 어긋나지 않게)
    var bd = build(); if (lsGet('smart_skin_build') !== bd) lsSet('smart_skin_build', bd);
    try { var tr = JSON.parse(lsGet(LS_TRY) || 'null'); if (tr && tr.b !== bd) { tr.b = bd; lsSet(LS_TRY, JSON.stringify(tr)); } } catch (e) {}
    w.__skinB = bd;
    var tab = $('kwTabSkin'), pane = $('kwSkinPane');
    var on = SKIN_UI !== 'off' && DEFS.some(function (d) { return d.on(); });
    if (tab) { tab.hidden = !on; var seg = tab.parentNode; if (seg && seg.classList) seg.classList.toggle('sk-seg3', on); }
    if (pane) pane.addEventListener('click', paneClick);
    if (on) dots();
    var fe = lsGet(LS_FELL);
    if (fe) { lsDel(LS_FELL); markBad(fe); bar('겉모습을 불러오지 못해서 기본 디자인으로 돌아왔어요', '', null, 6000); }
    var id = lsGet(LS), a = root.getAttribute('data-skin');
    if (id === 'plain' && usable('plain')) { doorSync(); return; }   // 겉모습 파일 없이 홈만 바꾼 것 — 지우지 않는다
    if (id === 'plain') { doorSync(); return; }                      // SKIN_P 를 끈 판: 저장 값은 그대로 두고 「기본」으로 시작(오류·안내 없음)
    if (!id || !usable(id)) {                                    // 저장된 값이 없거나 스위치가 꺼졌거나 이 판에서 못 쓰는 겉모습 → 기본 디자인(머리 스크립트가 붙였던 것도 걷는다)
      if (a) { root.removeAttribute('data-skin'); var l = doc.querySelectorAll('link[data-skin-css]'); for (var i = 0; i < l.length; i++) l[i].parentNode && l[i].parentNode.removeChild(l[i]); }
      if (id && !usable(id)) { lsDel(LS); lsDel(LS_TRY); }
      return;
    }
    set(id, { quiet: true, boot: true });
  }
  /* O-1130 시험판: 이 기기에서 평생 한 번만, 「케이와 함께」가 자동으로 뜨고 「돌아가기」 줄을 10초 보여 준다(꺼진 채로 드리지 않기 위해). 앱 번호와 무관한 저장 값이라 다음 판에서도 다시 바꾸지 않는다. 그 뒤로는 고르기에서 왔다 갔다. */
  function autoKay() {
    try {
      if (!usable('kay') || U.pcLayout()) return;
      if (lsGet(LS_KAYAUTO)) return;
      var prev = curId() || (lsGet(LS) || ''); lsSet(LS_KAYAUTO, '1'); if (prev === 'kay' || prev === 'plain') return;
      set('kay', { quiet: true }).then(function (ok) {
        if (ok) bar('새 모습이에요', prev ? '이전 모습으로 돌아가기' : '기본 디자인으로 돌아가기', function () { set(prev || 'now', { quiet: true }); }, 10000, true);
      });
    } catch (e) {}
  }
  init();
  setTimeout(autoKay, 1400);
})(window);
