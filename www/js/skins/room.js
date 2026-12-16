/* O-1096 겉모습 「케이의 방」(A) — 밝은 쪽 고정(어두운 화면 설정이어도 밝게 · 저장된 낮밤 값은 skin-core 가 건드리지 않는다).
 *  · 방 그림(assets/skin/room_light.webp) 위에 케이가 서고, 카운터가 허리 아래를 가린다. 높이는 케이 그림의 투명 영역(알파)을 재서 맞춘다(SkinKit.alphaOf) — 자세마다 그림 크기가 달라도 카운터에 맞는다.
 *  · 인사·자세·말풍선·일정·날씨·알림 줄은 공용 도구(_kit.js model/click/watch)가 앱이 이미 아는 것(KDoor.facts · TodayCard.list · 진짜 홈 노드)을 읽어 준다 — 이 파일에 판단 코드는 없다.
 *  · 진짜 노드(#homeSay · #homeProgress · #todayCard · #btnRecord)는 옮겨 놓고 끄면 원래 자리로 돌려놓는다(skin-core ctx). PC 화면(폭 1024 이상 + 마우스)은 홈 배치를 안 바꾸고 색만. */
(function (w) {
  'use strict';
  var doc = document, root = doc.documentElement, K = w.SkinKit, esc = K.esc;
  function $(id) { return doc.getElementById(id); }
  function U() { return w.Skin.util; }
  var M = null, chgOn = false;
  var TIGHT = ['tt-why', 'tt-tip', 'tt-wx', 'tt-frame', 'tt-greet'];   // 자리가 모자라면 덜 중요한 것부터 접는다: 옷 이유 → 우산·체감 → 날씨 → 옷 액자 → 인사(다음 일정 말풍선은 끝까지 둔다)

  function curOutfit() { try { return (w.KChar && KChar.outfit) ? KChar.outfit() : null; } catch (e) { return null; } }
  function paint() {
    if (!M) return;
    var o = curOutfit(), p = K.paintLight(M.keys, o);
    if (o && !p.known && !p.auto && M.autoFor !== o.id) {
      M.autoFor = o.id; var id = o.id, url = K.fullbody();
      K.pickBase(url).then(function (b) { if (!M || !b) return; K.AUTO[id] = b; var c2 = curOutfit(); if (c2 && c2.id === id) paint(); });
    }
    if (M.home) paintHome();
  }

  function mount(ctx) {
    M = { ctx: ctx, keys: {}, home: null, hctx: null, all: false, pose: '', poseAt: 0, born: Date.now(), autoFor: '', alive: true, wx: null, bubKind: '' };
    ctx.done(function () {
      var m = M; M = null; if (!m) return; m.alive = false;
      Object.keys(m.keys).forEach(function (k) { root.style.removeProperty(k); });
      K.untagCard();
    });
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
    var el = doc.createElement('div'); el.id = 'skinHome'; el.className = 'rm-home'; el.setAttribute('data-lt', 'day'); el.setAttribute('role', 'region'); el.setAttribute('aria-label', '케이의 방 홈');
    el.innerHTML =
      '<div class="rm-room">' +
        '<div class="rm-tint" aria-hidden="true"></div><div class="rm-vig" aria-hidden="true"></div>' +
        '<button type="button" class="rm-kay" data-act="kay" aria-label="케이 — 눌러서 대화하기"><img class="rm-fig" alt="" draggable="false"></button>' +
        '<div class="rm-left">' +
          '<div class="rm-greet"><div class="rm-dt"></div><h1 class="rm-h1"></h1></div>' +
          '<button type="button" class="rm-frame" data-act="oc" hidden aria-label="오늘의 옷 — 눌러서 옷 바꾸기"><small>오늘의 옷</small><b><i class="rm-sw" aria-hidden="true"></i><span class="rm-on"></span></b><span class="rm-fw"></span></button>' +
          '<button type="button" class="rm-bub" data-act="bub" hidden></button>' +
          '<button type="button" class="rm-wx" data-act="wx" hidden aria-label="오늘 날씨 자세히 보기"><span class="rm-t"></span><span class="rm-c"></span><span class="rm-s"></span></button>' +
        '</div>' +
      '</div>' +
      '<div class="rm-ctop" aria-hidden="true"></div>' +
      '<div class="rm-cbody">' +
        '<div class="rm-acts"><button type="button" class="rm-talk" data-act="chat">' + K.svg('chat', 'rm-ic') + '<span><span class="t1">K</span></span></button><button type="button" class="rm-talk rm-jv jv-ent" data-act="jarvis" aria-label="자비스">' + K.svg('chat', 'rm-ic') + '<span><span class="t1">자비스</span></span><i class="jv-bdg" aria-hidden="true"></i></button><button type="button" class="rm-talk cx-ent" data-act="codex" aria-label="Codex">' + K.svg('chat', 'rm-ic') + '<span><span class="t1">Codex</span></span></button><div class="rm-recw"></div></div>' +
        '<div class="rm-alerts"><div class="rm-say"></div><div class="rm-prog"></div></div>' +
        '<section class="rm-board" aria-label="오늘 일정">' +
          '<div class="rm-bh"><b>오늘 일정 <small></small></b><button type="button" class="rm-rf" data-act="rf" aria-label="오늘 일정 새로 고침">' + K.svg('refresh', 'rm-ic') + '</button></div>' +
          '<div class="rm-list"></div>' +
          '<div class="rm-foot"><button type="button" class="rm-sum" aria-expanded="false"><span class="rm-sumtx"></span>' + K.svg('chev', 'rm-ic rm-chev') + '</button><button type="button" class="rm-voice" data-act="voice">말로 일정 잡기 ›</button></div>' +
          '<div class="rm-more"></div>' +
        '</section>' +
        '<div class="rm-shelf"></div>' +
        '<section class="rm-all" aria-label="모두 보기"><h2>모두 보기</h2><p class="rm-acount"></p><div class="rm-ascroll"></div></section>' +
      '</div>';
    h.add(el, host);
    var q = function (s) { return el.querySelector(s); };
    if (say) h.move(say, q('.rm-say'));
    if (prog) h.move(prog, q('.rm-prog'));
    if (tc) h.move(tc, q('.rm-more'));
    h.move(rec, q('.rm-recw'));
    var H = M.home = { el: el, q: q, h: h, ctx: ctx, last: {} };
    var opt = { toggleAll: function () { setAll(!M.all); }, closeAll: function () { if (M.all) setAll(false); } };
    h.on(el, 'click', function (ev) {
      var t = ev.target, b;
      if ((b = t.closest('.rm-sum'))) { var o = !el.classList.contains('more'); el.classList.toggle('more', o); b.setAttribute('aria-expanded', o ? 'true' : 'false'); return; }
      K.click(ev, M, opt);
    });
    K.watch(h, host, {
      paint: function (tools) { if (tools === true) { paintShelf(); } else { paintHome(); } },
      fit: fitHome, visible: function () { return !!el.offsetParent; },
      host: function () { if (host.style.display === 'none' && M.all) setAll(false, true); else fitHome(); }
    });
    K.tagCard(); paintHome(); fitHome();
    if (!U().calm()) { el.classList.add('in'); h.after(function () { el.classList.remove('in'); }, 600); }
  }

  function setAll(on) {
    var H = M && M.home; if (!H) return;
    M.all = !!on; H.el.classList.toggle('all', M.all);
    if (M.all) paintAll();
    try { w.scrollTo(0, 0); } catch (e) {}
  }

  function phaseOf() { var hr = new Date().getHours(); return hr >= 5 && hr < 10 ? 'morning' : (hr >= 10 && hr < 17 ? 'day' : (hr >= 17 && hr < 20 ? 'evening' : 'night')); }

  function paintHome() {
    var H = M && M.home; if (!H) return; var el = H.el, q = H.q, L = H.last, m = K.model(M);
    var set = function (key, node, val, html) { if (L[key] === val) return; L[key] = val; if (html) node.innerHTML = val; else node.textContent = val; };
    var lt = phaseOf(); if (el.getAttribute('data-lt') !== lt) el.setAttribute('data-lt', lt);
    set('date', q('.rm-dt'), '<span>' + m.mon + '월 ' + m.day + '일 ' + m.wd + '요일</span> <span class="nb"><span class="dot">·</span> ' + m.time + '</span>', true); set('greet', q('.rm-h1'), m.greet, true);
    var fr = q('.rm-frame'); fr.hidden = !m.outfit;
    if (m.outfit) { set('oname', q('.rm-on'), m.outfit.name); set('why', q('.rm-fw'), m.why); q('.rm-fw').hidden = !m.why; }
    // 케이 그림(자세) — 그림 크기가 자세마다 달라서 투명 영역을 재서 자리를 잡는다
    var img = q('.rm-fig'), key = m.fig.u + '|' + (m.fig.ph ? 'p' : 'f');
    if (m.fig.u && L.fig !== key) { L.fig = key; M.figUrl = m.fig.u; M.figPh = m.fig.ph; img.classList.toggle('ph', m.fig.ph); img.style.opacity = '0'; img.src = m.fig.u; K.alphaOf(m.fig.u).then(function (a) { if (!M || M.figUrl !== m.fig.u) return; M.alpha = a; fitHome(); img.style.opacity = ''; }); }
    var bub = q('.rm-bub'); M.bubKind = m.bubKind; bub.hidden = !m.bub; set('bub', bub, m.bub, true);
    var wx = m.wx, wb = q('.rm-wx'); wb.hidden = !wx;
    if (wx) { set('wxt', q('.rm-t'), wx.t + '°'); set('wxc', q('.rm-c'), wx.c); set('wxs', q('.rm-s'), (wx.f ? '<span class="rm-sf">' + esc(wx.f) + '</span>' : '') + (wx.f && wx.tip ? ' · ' : '') + (wx.tip ? '<span class="rm-stp">' + esc(wx.tip) + '</span>' : ''), true); }
    var lst = m.lst, hd = !lst ? '일정을 아직 못 불러왔어요' : lst.total + '건' + (lst.at ? ' · ' + lst.at + ' 기준' : '');
    set('ph', q('.rm-bh small'), hd);
    set('list', q('.rm-list'), K.evRows(lst, { cls: 'rm', max: 3 }), true);
    set('sum', q('.rm-sumtx'), m.sum); q('.rm-voice').hidden = !m.voiceOk;
    el.classList.toggle('has-prog', m.progOn); el.classList.toggle('has-say', m.sayOn);
    var sig = [L.greet, L.oname, L.why, L.bub, L.wxt, L.wxs, L.fig, m.sayOn ? 'S' : '', m.progOn ? 'P' : ''].join('|'); if (L.sig !== sig) { L.sig = sig; fitHome(); }
    paintShelf();
    if (M.all) paintAll();
  }

  // 자주 쓰는 바로가기: 회의록 · 건강 · 문서 · 모두 (보이는 것만 — 지금 홈의 단추가 꺼져 있으면 빠진다)
  function paintShelf() {
    var H = M && M.home; if (!H) return;
    var d = K.drawer(), by = d.byId, tile = function (id, name, icon) { return '<button type="button" class="rm-tl" data-tool="' + esc(id) + '"><svg class="rm-ic" viewBox="0 0 24 24" aria-hidden="true"><use href="' + esc(icon) + '"/></svg><span>' + esc(name) + '</span></button>'; };
    var ids = ['btnMeetings', 'btnHealth', 'btnDocs'], html = ids.filter(function (id) { return by[id]; }).map(function (id) { return tile(id, by[id].name, by[id].icon); }).join('') +
      '<button type="button" class="rm-tl" data-act="all">' + K.svg('grid', 'rm-ic') + '<span>모두</span></button>';
    if (H.last.shelf !== html) { H.last.shelf = html; H.q('.rm-shelf').innerHTML = html; }
    if (M.all) paintAll();
  }
  function paintAll() {
    var H = M && M.home; if (!H) return; var d = K.drawer();
    var tile = function (t) { return '<button type="button" class="rm-tl" data-tool="' + esc(t.id) + '"><svg class="rm-ic" viewBox="0 0 24 24" aria-hidden="true"><use href="' + esc(t.icon) + '"/></svg><span>' + esc(t.name) + '</span></button>'; };
    var html = '<div class="rm-asec">자주 쓰는 것</div><div class="rm-agrid">' + d.first.map(tile).join('') + '</div>' +
      (d.tools.length ? '<div class="rm-asec">도구</div><div class="rm-agrid">' + d.tools.map(tile).join('') + '</div>' : '') +
      (d.pc.length ? '<div class="rm-asec">PC · 안경 연결</div><div class="rm-agrid">' + d.pc.map(tile).join('') + '</div>' : '') +
      '<div class="rm-asec"></div><div class="rm-agrid"><button type="button" class="rm-tl" data-act="home">' + K.svg('home', 'rm-ic') + '<span>방으로</span></button></div>';
    if (H.last.all !== html) { H.last.all = html; H.q('.rm-ascroll').innerHTML = html; }
    H.q('.rm-acount').textContent = '기능 ' + d.n + '개';
  }

  /* 케이 그림 자리. 그림은 늘이지 않고 같은 비율로만 키운다.
     · 서 있는 자세(guide·note·report·clip·sorry): 그림 크기가 자세마다 달라서 「머리 가로 폭」(알파로 잰 것)을 방 높이의 24.9%로 맞춘다 — 자세가 바뀌어도 머리 크기가 같다(±10% 안). 아래는 카운터 뒤로 들어간다.
     · 책상·가까이(desk·idle)와 얼굴 사진: 그림 자체가 달라서 예전처럼 보이는 키를 방 높이의 비율로.
     · 알파를 못 쟀으면 그림의 원래 가로세로 비율(naturalWidth/Height)을 그대로 쓴다 — 3:4로 박지 않는다. */
  var STAND = { guide: 1, note: 1, report: 1, clip: 1, sorry: 1 }, HEAD_K = .249, SHOULDER = 1.0;
  function placeFig() {
    var H = M && M.home; if (!H) return;
    var room = H.q('.rm-room'), img = H.q('.rm-fig'), a = M.alpha, W = room.clientWidth, R = room.clientHeight; if (!W || !R) return;
    var wide = W >= 700, ph = !!M.figPh;
    if (!a) { var nw = img.naturalWidth || 0, nh = img.naturalHeight || 0; a = { w: nw > 0 ? nw : 3, h: nh > 0 ? nh : 4, y0: 0, y1: 1, cx: .5, cut: true }; }   // 알파를 못 쟀어도 그림 원래 가로세로 비율 그대로(늘어나지 않게)
    var ar = a.w / a.h, oh = (a.y1 - a.y0), norm = !ph && !!a.hw && !!STAND[M.pose], hpx, wpx;
    if (norm) {
      wpx = R * HEAD_K / a.hw; hpx = wpx / ar;
      var headTop = R + 2 - oh * hpx, minTop = R * .07;                              // 머리 위 여백이 모자라면 같은 비율로 줄인다(자세가 바뀌어도 머리는 방 안)
      if (headTop < minTop) { hpx = (R + 2 - minTop) / oh; wpx = hpx * ar; }
      var pw = (a.x1 - a.x0) * wpx; if (pw > W * 1.0) { wpx = wpx * W / pw; hpx = wpx / ar; }
    } else {
      var tgt = R * (ph ? .62 : (a.cut ? .82 : .78)), maxW = W * (wide ? .52 : .66); hpx = tgt / oh; wpx = hpx * ar;
      if (wpx > maxW) { wpx = maxW; hpx = wpx / ar; }
    }
    var bottom = R + 2, top = bottom - a.y1 * hpx, headX = W * (wide ? .72 : .68), left = headX - a.cx * wpx;
    if (norm) { left = Math.min(left, W * 1.04 - a.x1 * wpx); left = Math.max(left, -a.x0 * wpx); }
    else { left = Math.min(left, W * 1.04 - wpx); left = Math.max(left, W * .3 - wpx * .1); }
    img.style.width = Math.round(wpx) + 'px'; img.style.height = Math.round(hpx) + 'px'; img.style.left = Math.round(left) + 'px'; img.style.top = Math.round(top) + 'px';
    // 왼쪽 카드 줄은 케이 몸통(머리 가운데 ± 머리 폭)을 넘지 않게 — 팔·손이 카드 뒤로 들어가는 것은 괜찮다
    var lw = Math.round(W * .46);
    if (!ph && a.hw) { var tl = left + a.cx * wpx - SHOULDER * a.hw * wpx; lw = Math.round(Math.max(120, Math.min(W * .46, tl - 20 - 6))); }
    var lf = H.q('.rm-left'); if (lf && lf.style.width !== (lw + 8) + 'px') lf.style.width = (lw + 8) + 'px';   // 안쪽 여백 4px씩(카드 테두리 그림자가 잘리지 않게)
    M.placed = { left: left, top: top, w: wpx, h: hpx, y0px: top + a.y0 * hpx, R: R, W: W, lw: lw, headpx: a.hw ? a.hw * wpx : 0 };
  }

  // 왼쪽 칸: 카드(옷 액자·말풍선·날씨)는 케이 몸 앞(lw)까지만, 맨 위 인사는 케이와 멀어서 더 넓게 쓴다(그림 윤곽 sl 로 잰 만큼, 8px 띄움)
  function fitCol(H) {
    var P = M.placed, A = M.alpha, lf = H.q('.rm-left'), g = H.q('.rm-greet'), kids = lf.children, lw = P ? P.lw : 0; if (!P || !lw) return;
    for (var i = 0; i < kids.length; i++) if (kids[i] !== g) kids[i].style.maxWidth = lw + 'px';
    g.style.width = 'max-content'; g.style.maxWidth = '';
    var gw = Math.ceil(g.getBoundingClientRect().width), room = H.q('.rm-room').getBoundingClientRect(), lr = lf.getBoundingClientRect();
    if (A && A.sl && gw > lw) {
      var gr = g.getBoundingClientRect(), rows = A.sl.length, r0 = Math.max(0, Math.floor((gr.top - room.top - 2 - P.top) / P.h * rows)), r1 = Math.min(rows - 1, Math.ceil((gr.bottom - room.top + 2 - P.top) / P.h * rows)), e = 1e9;
      for (var r = r0; r <= r1; r++) if (A.sl[r] < 1) e = Math.min(e, P.left + A.sl[r] * P.w);
      var lim = e < 1e8 ? Math.round(e - 8 - (lr.left - room.left) - 4) : gw;
      gw = Math.max(lw, Math.min(gw, lim));
    } else gw = Math.min(gw, lw);
    g.style.maxWidth = gw + 'px'; g.style.width = ''; if (gw > lw) lf.style.width = (gw + 8) + 'px';
  }

  // 화면 높이에 맞춰 방 높이를 정하고, 왼쪽 글이 넘치면 한 가지씩 줄인다(옷 이유 → 우산·체감 → 말풍선 → 날씨).
  // 녹음 단추 · 문제 알림 줄 · 진행 중 메모는 어떤 단계에서도 줄이지 않는다
  // 날짜 줄이 두 줄로 넘어가면 둘째 줄 맨 앞의 가운뎃점(·)을 뺀다(한 줄일 때는 「… 수요일 · 08:12」 그대로)
  function fixDate(H) {
    var d = H.q('.rm-dt'); if (!d) return; d.classList.remove('wrap');
    var a = d.children[0], b = d.children[1]; if (!a || !b) return;
    var ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(); if (ra.height < 1 || rb.height < 1) return;
    if (rb.top >= ra.bottom - 2) d.classList.add('wrap');
  }
  function fitHome() {
    var H = M && M.home; if (!H) return; var el = H.el, W = el.clientWidth || w.innerWidth || 390, vh = w.innerHeight || 800, wide = W >= 700;
    var Rh = wide ? Math.min(560, Math.max(440, Math.round(vh * .5))) : Math.min(470, Math.max(390, Math.round(vh * .5)));
    if (el.style.getPropertyValue('--rm-r') !== Rh + 'px') el.style.setProperty('--rm-r', Rh + 'px');   // 방 높이는 알림이 있어도 그대로 — 알림은 방 밖(말하기 줄 아래)에 쌓인다
    placeFig(); fitCol(H); fixDate(H);
    var lf = H.q('.rm-left'), t = 0, on = {}, apply = function () { TIGHT.forEach(function (c) { el.classList.toggle(c, !!on[c]); }); };
    apply();
    for (var i = 0; i < TIGHT.length && lf.scrollHeight > lf.clientHeight + 2; i++) { on[TIGHT[i]] = 1; apply(); t++; }
    if (el.getAttribute('data-tight') !== String(t)) el.setAttribute('data-tight', String(t));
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

  w.Skin.register('room', {
    mount: mount, ok: ok,
    back: function () { if (M && M.all && M.home) { var hv = $('homeView'); if (hv && hv.style.display !== 'none') { setAll(false); return true; } } return false; },
    momentHost: function () { var H = M && M.home; if (!H || M.all) return null; var k = H.q('.rm-kay'); return k && k.offsetParent ? k : null; }
  });
  w.SkinRoom = { repaint: function () { if (M && M.home) paintHome(); }, state: function () { return M ? { all: M.all, pose: M.pose, home: !!M.home, keys: Object.keys(M.keys).length, placed: M.placed || null, alpha: M.alpha || null } : null; } };
})(window);
