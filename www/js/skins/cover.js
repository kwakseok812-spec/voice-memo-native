/* O-1096 겉모습 「화보」(C) — 밝은 쪽 고정. 케이 전신 사진이 표지를 채우고 날짜가 제호가 된다. 아래 줄(목차 · 녹음 · 케이)은 이 홈 안에서만 보인다.
 *  · 사진 왼쪽 빈 곳과 위는 사진 가장자리 색(SkinKit.edgeOf)으로 채워 벽이 이어지게 한다 — 사진을 늘리거나 색을 바꾸지 않는다. 전신 사진이 없는 옷은 상반신 그림으로 대신한다.
 *  · 인사·자세·일정·날씨·알림 줄은 공용 도구(_kit.js)가 앱이 이미 아는 것을 읽어 준다. 진짜 노드(#homeSay · #homeProgress · #todayCard · #btnRecord)는 옮겼다가 끄면 되돌린다. PC 화면은 색만. */
(function (w) {
  'use strict';
  var doc = document, root = doc.documentElement, K = w.SkinKit, esc = K.esc;
  function $(id) { return doc.getElementById(id); }
  function U() { return w.Skin.util; }
  var M = null, chgOn = false;
  var TIGHT = ['tt-why', 'tt-ev3', 'tt-rows', 'tt-wx', 'tt-ev2'];

  function curOutfit() { try { return (w.KChar && KChar.outfit) ? KChar.outfit() : null; } catch (e) { return null; } }
  function paint() {
    if (!M) return;
    var o = curOutfit(), p = K.paintLight(M.keys, o);
    if (o && !p.known && !p.auto && M.autoFor !== o.id) {
      M.autoFor = o.id; var id = o.id, url = K.fullbody();
      K.pickBase(url).then(function (b) { if (!M || !b) return; K.AUTO[id] = b; var c2 = curOutfit(); if (c2 && c2.id === id) paint(); });
    }
    wall();
    if (M.home) paintHome();
  }
  // 사진 벽색(가장자리)과 그 위에서도 4.5 이상인 포인트색
  function wall() {
    var url = K.fullbody(); if (!url || M.wallFor === url) return; M.wallFor = url;
    K.edgeOf(url).then(function (e) {
      if (!M || !e) return;
      var c = K.r2h(e.left), t = K.r2h(e.top); root.style.setProperty('--cv-wall', c); root.style.setProperty('--cv-top', t); M.keys['--cv-wall'] = 1; M.keys['--cv-top'] = 1;
      try { var a = K.toHsl(K.h2r(getComputedStyle(root).getPropertyValue('--sk-l-acc').trim() || '#8e2f54')), ac = K.fit(a[0], a[1], Math.min(a[2], .42), [e.left, e.top, K.h2r('#f0e8e9')], 4.6, -1); root.style.setProperty('--cv-acc-w', K.r2h(ac)); M.keys['--cv-acc-w'] = 1; } catch (er) {}
      M.edge = e; placePhoto();
    });
  }

  function mount(ctx) {
    M = { ctx: ctx, keys: {}, home: null, hctx: null, toc: false, pose: '', poseAt: 0, born: Date.now(), autoFor: '', alive: true, wx: null, bubKind: '', wallFor: '' };
    ctx.done(function () { var m = M; M = null; if (!m) return; m.alive = false; Object.keys(m.keys).forEach(function (k) { root.style.removeProperty(k); }); K.untagCard(); });
    if (!chgOn) { chgOn = true; try { if (w.KChar && KChar.onChange) KChar.onChange(function () { if (M) paint(); }); } catch (e) {} }
    paint();
    K.loadPal().then(function () { if (M && M.alive) paint(); });
    try { if (w.KChar && KChar.ready) KChar.ready.then(function () { if (M) paint(); }); } catch (e) {}
    var mq = null; try { mq = w.matchMedia('(min-width:1024px) and (hover:hover) and (pointer:fine)'); } catch (e) {}
    var onMq = function () { homeSync(ctx); };
    if (mq && mq.addEventListener) { mq.addEventListener('change', onMq); ctx.done(function () { mq.removeEventListener('change', onMq); }); }
    homeSync(ctx);
  }
  function homeSync(ctx) {
    if (!M) return;
    var want = !U().pcLayout();
    if (want && !M.home) buildHome(ctx);
    else if (!want && M.home) { M.hctx.end(); M.home = null; M.hctx = null; root.removeAttribute('data-skinhome'); }
  }

  function buildHome(ctx) {
    var host = $('homeView'), tc = $('todayCard'), prog = $('homeProgress'), say = $('homeSay'), rec = $('btnRecord');
    if (!host || !rec) return;
    var h = ctx.sub(); M.hctx = h;
    h.attr(root, 'data-skinhome', 'on');
    var el = doc.createElement('div'); el.id = 'skinHome'; el.className = 'cv-home'; el.setAttribute('role', 'region'); el.setAttribute('aria-label', '화보 홈');
    el.innerHTML =
      '<div class="cv-scr">' +
        '<section class="cv-cover">' +
          '<div class="cv-pic"><div class="cv-ext"></div><img class="cv-photo" alt="" draggable="false"></div>' +
          '<button type="button" class="cv-kay" data-act="kay" aria-label="케이 — 눌러서 대화하기"></button>' +
          '<div class="cv-wd"></div><div class="cv-num"></div><div class="cv-mo"></div>' +
          '<div class="cv-left">' +
            '<h1 class="cv-greet"></h1>' +
            '<button type="button" class="cv-soon" data-act="bub" hidden></button>' +
            '<div class="cv-evs"></div>' +
            '<button type="button" class="cv-wx" data-act="wx" hidden aria-label="오늘 날씨 자세히 보기"><b></b><span></span></button>' +
            '<div class="cv-rows"></div>' +
            '<button type="button" class="cv-look" data-act="oc" hidden aria-label="오늘의 옷 — 눌러서 옷 바꾸기"><small>오늘의 옷</small><b></b><span class="cv-why"></span></button>' +
          '</div>' +
          '<div class="cv-alerts"><div class="cv-say"></div><div class="cv-prog"></div></div>' +
        '</section>' +
        '<section class="cv-inside"><div class="cv-kick">TODAY</div><h2 class="cv-big">오늘 일정 <small></small><button type="button" class="cv-rf" data-act="rf" aria-label="오늘 일정 새로 고침">' + K.svg('refresh', 'cv-ic') + '</button></h2>' +
          '<div class="cv-list"></div>' +
          '<div class="cv-foot"><button type="button" class="cv-sum" aria-expanded="false"><span class="cv-sumtx"></span>' + K.svg('chev', 'cv-ic cv-chev') + '</button><button type="button" class="cv-voice" data-act="voice">말로 일정 잡기 ›</button></div>' +
          '<div class="cv-more"></div></section>' +
      '</div>' +
      '<section class="cv-toc" aria-label="목차"><div class="cv-tochd"><div class="cv-kick">CONTENTS</div><h2>목차</h2><p class="cv-acount"></p></div><div class="cv-tocs"></div></section>' +
      '<nav class="cv-dock" aria-label="아래 줄"><button type="button" class="cv-dk" data-act="all">' + K.svg('list', 'cv-ic') + '<span>목차</span></button><div class="cv-recw"></div><button type="button" class="cv-dk" data-act="chat">' + K.svg('chat', 'cv-ic') + '<span>케이</span></button></nav>';
    h.add(el, host);
    var q = function (s) { return el.querySelector(s); };
    if (say) h.move(say, q('.cv-say'));
    if (prog) h.move(prog, q('.cv-prog'));
    if (tc) h.move(tc, q('.cv-more'));
    h.move(rec, q('.cv-recw'));
    var H = M.home = { el: el, q: q, h: h, ctx: ctx, last: {} };
    // 진행 중인 메모 판: 화보에서는 접힌 채로 시작. 머리줄을 누르면 여기서만 펼침·접힘(앱의 저장값은 안 건드림 — 앱 쪽 누름 처리로 안 넘긴다)
    var pfSet = function (f) { el.classList.toggle('cv-pf', f); var ph = $('homeProgHead'); if (ph) ph.setAttribute('aria-expanded', f ? 'false' : 'true'); fitHome(); };
    el.classList.add('cv-pf');
    h.on(el, 'click', function (ev) { var t = ev.target; if (t && t.closest && t.closest('#homeProgHead')) { ev.stopPropagation(); ev.preventDefault(); pfSet(!el.classList.contains('cv-pf')); } }, true);
    var phd = $('homeProgHead'); if (phd) h.observe(phd, { attributes: true, attributeFilter: ['aria-expanded'] }, function () { var want = el.classList.contains('cv-pf') ? 'false' : 'true'; if (phd.getAttribute('aria-expanded') !== want) phd.setAttribute('aria-expanded', want); });
    if (phd) phd.setAttribute('aria-expanded', 'false');
    if (phd) h.done(function () { var pf = false; try { pf = localStorage.getItem('smart_prog_fold') === '1'; } catch (e) {} phd.setAttribute('aria-expanded', pf ? 'false' : 'true'); });   // 끌 때 머리줄 표시를 앱의 저장값대로 되돌림
    var opt = { toggleAll: function () { setToc(!M.toc); }, closeAll: function () { if (M.toc) setToc(false); } };
    h.on(el, 'click', function (ev) {
      var t = ev.target, b;
      if ((b = t.closest('.cv-sum'))) { var o = !el.classList.contains('more'); el.classList.toggle('more', o); b.setAttribute('aria-expanded', o ? 'true' : 'false'); return; }
      if (t.closest('.cv-photo,.cv-pic') && !t.closest('[data-act]')) { return; }
      K.click(ev, M, opt);
    });
    K.watch(h, host, {
      paint: function (tools) { if (tools === true) { paintRows(); if (M.toc) paintToc(); } else paintHome(); },
      fit: fitHome, visible: function () { return !!el.offsetParent; },
      host: function () { if (host.style.display === 'none' && M.toc) setToc(false); else fitHome(); }
    });
    K.tagCard(); paintHome(); fitHome();
    if (!U().calm()) { el.classList.add('in'); h.after(function () { el.classList.remove('in'); }, 600); }
  }

  function setToc(on) {
    var H = M && M.home; if (!H) return;
    M.toc = !!on; H.el.classList.toggle('toc', M.toc);
    var b = H.q('.cv-dk[data-act="all"] span'); if (b) b.textContent = M.toc ? '표지' : '목차';
    if (M.toc) paintToc();
    try { w.scrollTo(0, 0); } catch (e) {}
  }

  function paintHome() {
    var H = M && M.home; if (!H) return; var el = H.el, q = H.q, L = H.last, m = K.model(M);
    var set = function (key, node, val, html) { if (L[key] === val) return; L[key] = val; if (html) node.innerHTML = val; else node.textContent = val; };
    set('wd', q('.cv-wd'), ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'][new Date().getDay()]);
    set('num', q('.cv-num'), String(m.day)); set('mo', q('.cv-mo'), m.mon + '월 · ' + m.wd + '요일 · ' + m.time);
    set('greet', q('.cv-greet'), m.greet, true);
    // 표지 사진: 전신 사진(없으면 상반신 그림)
    var url = K.fullbody(), full = !!url; if (!url) url = m.fig.u; var key = url + '|' + (full ? 'f' : 'b');
    if (url && L.photo !== key) { L.photo = key; M.photoFull = full; var im = q('.cv-photo'); im.style.opacity = '0'; im.onload = function () { if (!M) return; M.nat = { w: im.naturalWidth, h: im.naturalHeight }; placePhoto(); im.style.opacity = ''; }; im.src = url; K.alphaOf(url).then(function (a) { if (M) { M.alpha = a; placePhoto(); } }); }
    // 곧 N분 뒤(90분 안 일정이 있을 때) — 안 읽은 말이 있으면 그 말
    var soon = q('.cv-soon'), ev = m.ev, shtml = '';
    if (m.bubKind === 'unread') shtml = '<small>케이의 말</small>' + m.bub;
    else if (ev && ev.mins >= 0 && ev.mins <= 90) shtml = '<small>곧 · ' + (ev.mins > 0 ? ev.mins + '분 뒤' : '지금') + '</small><b>' + esc(ev.start || '') + '</b><span>' + esc(ev.title || '') + '</span>' + (ev.place ? '<u>' + esc(ev.place) + '</u>' : '');
    soon.hidden = !shtml; set('soon', soon, shtml, true); M.bubKind = m.bubKind;
    // 이어지는 일정 2건(곧 줄에 나온 것 다음)
    var lst = m.lst, evs = '';
    if (lst && lst.items && lst.items.length) { var its = lst.items.filter(function (e) { return !(ev && e.title === ev.title && e.start === ev.start); }).slice(0, 2); evs = its.map(function (e) { return '<button type="button" class="cv-e" data-ev="' + e.i + '"><b>' + (e.allDay ? '종일' : esc(e.start)) + '</b><span>' + esc(e.title) + '</span></button>'; }).join(''); }
    else if (lst && !lst.total) evs = '<div class="cv-none">오늘 등록된 일정이 없어요</div>';
    else if (!lst) evs = '<div class="cv-none">일정을 아직 못 불러왔어요</div>';
    set('evs', q('.cv-evs'), evs, true);
    var wx = m.wx, wb = q('.cv-wx'); wb.hidden = !wx;
    if (wx) { set('wxb', wb.querySelector('b'), wx.t + '°'); set('wxs', wb.querySelector('span'), esc(wx.c) + (wx.f ? '<br>' + esc(wx.f) : ''), true); }
    var lk = q('.cv-look'); lk.hidden = !m.outfit; if (m.outfit) { set('oname', lk.querySelector('b'), m.outfit.name); set('why', q('.cv-why'), m.why); }
    paintRows();
    // 안쪽 지면
    set('ph', q('.cv-big small'), !lst ? '' : lst.total + '건' + (lst.at ? ' · ' + lst.at + ' 기준' : ''));
    set('list', q('.cv-list'), K.evRows(lst, { cls: 'cv', max: 5, end: true }), true);
    set('sum', q('.cv-sumtx'), m.sum); q('.cv-voice').hidden = !m.voiceOk;
    el.classList.toggle('has-prog', m.progOn); el.classList.toggle('has-say', m.sayOn);
    var sig = [L.greet, L.oname, L.why, L.soon, L.evs, L.wxb, L.photo, m.sayOn ? 'S' : '', m.progOn ? 'P' : ''].join('|'); if (L.sig !== sig) { L.sig = sig; fitHome(); }
    if (M.toc) paintToc();
  }
  // 표지의 회의록·건강 바로가기 두 줄(숫자는 챙길 일)
  function paintRows() {
    var H = M && M.home; if (!H) return; var d = K.drawer(), by = d.byId, task = 0;
    try { var m2 = K.model(M); task = m2.task; } catch (e) {}
    var rows = [['btnMeetings', '회의록'], ['btnHealth', '건강']].filter(function (r) { return by[r[0]]; }).map(function (r) { return '<button type="button" class="cv-r" data-tool="' + r[0] + '"><span>' + r[1] + '</span><i>›</i></button>'; }).join('') +
      (task > 0 ? '<button type="button" class="cv-r" data-act="all"><span>챙길 일</span><i>' + task + '</i></button>' : '');
    if (H.last.rows !== rows) { H.last.rows = rows; H.q('.cv-rows').innerHTML = rows; }
  }
  function paintToc() {
    var H = M && M.home; if (!H) return; var d = K.drawer(), n = 0;
    var item = function (t) { n++; return '<button type="button" class="cv-ti" data-tool="' + esc(t.id) + '"><i>' + (n < 10 ? '0' : '') + n + '</i><span>' + esc(t.name) + '</span></button>'; };
    var html = '<div class="cv-tg"><h3>기록 · 자주 쓰는 것</h3>' + d.first.map(item).join('') + '</div>' + (d.tools.length ? '<div class="cv-tg"><h3>도구</h3>' + d.tools.map(item).join('') + '</div>' : '') + (d.pc.length ? '<div class="cv-tg"><h3>PC · 안경 연결</h3>' + d.pc.map(item).join('') + '</div>' : '');
    if (H.last.toc !== html) { H.last.toc = html; H.q('.cv-tocs').innerHTML = html; }
    H.q('.cv-acount').textContent = d.n + ' 가지';
  }

  // 표지 사진 자리: 사진 높이를 표지의 1.25배로 키워 얼굴이 가로 62% 쯤에 오게. 왼쪽·위의 빈 곳은 벽색(CSS 변수)이 채운다. 늘리거나 색을 바꾸지 않는다(가로세로 비율 그대로).
  function placePhoto() {
    var H = M && M.home; if (!H || !M.nat) return;
    var cov = H.q('.cv-cover'), im = H.q('.cv-photo'), W = cov.clientWidth, C = cov.clientHeight; if (!W || !C) return;
    var wide = W >= 700, ar = M.nat.w / M.nat.h, full = M.photoFull, ph = C * (full ? (wide ? 1.0 : 1.12) : .8), pw = ph * ar;
    var cx = (M.alpha && full) ? M.alpha.cx : .5, left = W * (wide ? .62 : .67) - cx * pw, top = full ? (C * .06 - ph * .04) : C - ph;
    if (!full) left = W - pw + W * .04;
    im.style.width = Math.round(pw) + 'px'; im.style.height = Math.round(ph) + 'px'; im.style.left = Math.round(left) + 'px'; im.style.top = Math.round(top) + 'px';
    H.q('.cv-pic').classList.toggle('bust', !full);
    M.placed = { left: left, top: top, w: pw, h: ph, W: W, C: C };
  }

  function fitHome() {
    var H = M && M.home; if (!H) return; var el = H.el, vh = w.innerHeight || 800;
    var top = el.getBoundingClientRect().top + (w.pageYOffset || 0), h = Math.max(480, Math.round(vh - top));
    if (el.style.height !== h + 'px') el.style.height = h + 'px';
    var cov = H.q('.cv-cover'), dock = H.q('.cv-dock'), ch = Math.max(360, h - dock.offsetHeight);
    var alE = H.q('.cv-alerts'), ah = alE ? Math.round(alE.offsetHeight) : 0; el.style.setProperty('--cv-ah', ah + 'px');
    if (cov.style.height !== ch + 'px') cov.style.height = ch + 'px';
    var lf = H.q('.cv-left'), on = {}, t = 0, apply = function () { TIGHT.forEach(function (c) { el.classList.toggle(c, !!on[c]); }); }; apply();
    for (var i = 0; i < TIGHT.length && lf.scrollHeight > lf.clientHeight + 2; i++) { on[TIGHT[i]] = 1; apply(); t++; }
    if (el.getAttribute('data-tight') !== String(t)) el.setAttribute('data-tight', String(t));
    placePhoto();
  }

  function ok() {
    if (!M) return false;
    if (!M.home) return true;
    var el = M.home.el, rec = $('btnRecord');
    if (!rec || rec.closest('#skinHome') !== el) return false;
    var hv = $('homeView'), shown = hv && hv.style.display !== 'none' && getComputedStyle(hv).display !== 'none';
    if (shown) { var r = rec.getBoundingClientRect(); if (r.width < 30 || r.height < 30) return false; }
    return true;
  }

  w.Skin.register('cover', {
    mount: mount, ok: ok,
    back: function () { if (M && M.toc && M.home) { var hv = $('homeView'); if (hv && hv.style.display !== 'none') { setToc(false); return true; } } return false; },
    momentHost: function () { var H = M && M.home; if (!H || M.toc) return null; var k = H.q('.cv-kay'); return k && k.offsetParent ? k : null; }
  });
  w.SkinCover = { repaint: function () { if (M && M.home) paintHome(); }, state: function () { return M ? { toc: M.toc, pose: M.pose, home: !!M.home, keys: Object.keys(M.keys).length, placed: M.placed || null, full: M.photoFull } : null; } };
})(window);
