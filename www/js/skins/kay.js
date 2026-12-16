/* O-1130 겉모습 「케이와 함께」(kay) — 밝은 쪽 고정. 케이가 서 있는 스튜디오 장면이 곧 홈의 배경이고, 건드리면 그 자리에서 영상으로 반응한다(움직임·반응은 공용 모듈 _alive.js).
 *  · 세로 한 줄 흐름: 머리글 → 옷·날씨 알약 → 케이의 말풍선(다음 일정 하나) → 케이 장면(남은 높이 전부) → 녹음·말하기 단추 판 → 알림 줄 → 「오늘 더 보기」. 아래로 쓸면 기본 디자인의 카드·도구가 그대로 이어진다.
 *  · 글은 전부 흐름 배치다(좌표에 얹지 않는다). 장면 칸만 남은 높이를 받고, 모자라면 알약·글을 한 가지씩 접고, 그래도 모자라면 쪽이 길어진다 — 글과 글, 글과 케이가 같은 칸을 쓰지 않는다.
 *  · 평상 그림은 새 전신(선명한 큰 판) 한 장, 건드리면 같은 자리·크기의 영상으로 0.2~0.3초 겹쳐 넘어갔다 돌아온다. 홈 바탕색은 그 그림의 스튜디오 배경에서 뽑고 장면 가장자리는 서서히 사라진다.
 *  · 진짜 노드(#homeSay · #homeProgress · #todayCard · #btnRecord)는 옮겨 놓고 끄면 원래 자리로 돌려놓는다(skin-core ctx). PC 화면(폭 1024 이상 + 마우스)은 이 겉모습을 쓰지 않는다.
 *  스위치: skin-core.js 의 SKIN_K · _alive.js 의 ALIVE_TAP/FX/BREATH/IDLE. 서버·권한 변경 0. */
(function (w) {
  'use strict';
  var doc = document, root = doc.documentElement, K = w.SkinKit, esc = K.esc;
  var ALIVE_URL = 'assets/k/burgundy_suit/alive/alive.json';
  function $(id) { return doc.getElementById(id); }
  function U() { return w.Skin.util; }
  var M = null, chgOn = false, CFG = null, CFG_P = null;
  var TIGHT = ['tt-why', 'tt-date', 'tt-wx', 'tt-look', 'tt-bsm'];   // 장면이 모자라면 한 가지씩 접는다: 옷 이유 → 날짜 줄 → 날씨 알약 → 옷 알약 → 말풍선의 작은 글(말풍선 본문·녹음·말하기 단추·알림 줄은 끝까지 둔다)
  var SCENE_PREF = 300;      // 접은 화면에서 장면이 이만큼은 되게 접는다(px)

  function curOutfit() { try { return (w.KChar && KChar.outfit) ? KChar.outfit() : null; } catch (e) { return null; } }
  function loadCfg() { if (!CFG_P) CFG_P = (w.SkinAlive ? SkinAlive.load(ALIVE_URL) : Promise.resolve(null)).then(function (c) { CFG = c; return c; }); return CFG_P; }
  // 영상·장면 그림은 반응 목록이 말하는 옷(버건디)일 때만 쓴다. 다른 옷이면 그 옷의 전신 사진(없으면 상반신 그림) + 글만 바뀌는 반응.
  function sceneFor() {
    var o = curOutfit(), id = o && o.id || '';
    if (CFG && CFG.outfit && id === CFG.outfit && CFG.still) return { url: CFG.still, cfg: CFG, full: true, id: id };
    var u = K.fullbody(), full = !!u; if (!u) u = K.figUrl('guide').u;
    return { url: u, cfg: null, full: full, id: id };
  }

  function paint() {
    if (!M) return;
    var o = curOutfit(), p = K.paintLight(M.keys, o);
    if (o && !p.known && !p.auto && M.autoFor !== o.id) {
      M.autoFor = o.id; var id = o.id, url = K.fullbody();
      K.pickBase(url).then(function (b) { if (!M || !b) return; K.AUTO[id] = b; var c2 = curOutfit(); if (c2 && c2.id === id) paint(); });
    }
    if (M.home) { paintHome(); sceneSync(); }
  }

  function mount(ctx) {
    M = { ctx: ctx, keys: {}, home: null, hctx: null, born: Date.now(), autoFor: '', alive: true, wx: null, bubKind: '', pose: '', poseAt: 0, over: null, sceneKey: '', bgFor: '' };
    ctx.done(function () { var m = M; M = null; if (!m) return; m.alive = false; Object.keys(m.keys).forEach(function (k) { root.style.removeProperty(k); }); K.untagCard(); });
    if (!chgOn) { chgOn = true; try { if (w.KChar && KChar.onChange) KChar.onChange(function () { if (M) paint(); }); } catch (e) {} }
    paint();
    K.loadPal().then(function () { if (M && M.alive) paint(); });
    loadCfg().then(function () { if (M && M.alive) { M.sceneKey = ''; sceneSync(); } });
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
    else if (!want && M.home) { teardownHome(); }
  }
  function teardownHome() { try { M.alv && M.alv.destroy(); } catch (e) {} M.alv = null; M.hctx.end(); M.home = null; M.hctx = null; root.removeAttribute('data-skinhome'); }

  function buildHome(ctx) {
    var host = $('homeView'), tc = $('todayCard'), prog = $('homeProgress'), say = $('homeSay'), rec = $('btnRecord');
    if (!host || !rec) return;
    var h = ctx.sub(); M.hctx = h;
    h.attr(root, 'data-skinhome', 'on');
    var el = doc.createElement('div'); el.id = 'skinHome'; el.className = 'ky-home'; el.setAttribute('role', 'region'); el.setAttribute('aria-label', '케이와 함께 홈');
    el.innerHTML =
      '<div class="ky-first">' +
        '<header class="ky-hd"><div class="ky-dt"></div><h1 class="ky-h1"></h1></header>' +
        '<div class="ky-pills"><button type="button" class="ky-pill ky-look" data-act="oc" hidden aria-label="오늘의 옷 — 눌러서 옷 바꾸기"><i class="ky-sw" aria-hidden="true"></i><span class="ky-on"></span><small class="ky-why"></small></button>' +
          '<button type="button" class="ky-pill ky-wx" data-act="wx" hidden aria-label="오늘 날씨 자세히 보기"><b></b><span><em class="ky-wc"></em><em class="ky-wf"></em></span></button></div>' +
        '<button type="button" class="ky-bub" data-act="bub" aria-live="polite"><span class="ky-bt"></span><small class="ky-bs"></small></button>' +
        '<section class="ky-scene" aria-label="케이 장면">' +
          '<div class="ky-stage" tabindex="0" role="button" aria-label="케이 — 머리나 몸을 눌러 보세요"><div class="ky-st2"><div class="ky-media"><div class="ky-mh"><div class="ky-mv"><img class="ky-still" alt="" draggable="false"><video class="ky-vid" muted playsinline webkit-playsinline preload="auto" disablepictureinpicture aria-hidden="true"></video></div></div></div></div></div>' +
        '</section>' +
        '<div class="ky-deck"><div class="ky-recw"></div><button type="button" class="ky-talk" data-act="chat">' + K.svg('chat', 'ky-ic') + '<span><span class="t1">K</span></span></button><button type="button" class="ky-talk ky-jv jv-ent" data-act="jarvis" aria-label="자비스">' + K.svg('chat', 'ky-ic') + '<span><span class="t1">자비스</span></span><i class="jv-bdg" aria-hidden="true"></i></button><button type="button" class="ky-talk cx-ent" data-act="codex" aria-label="Codex">' + K.svg('chat', 'ky-ic') + '<span><span class="t1">Codex</span></span></button></div>' +
        '<div class="ky-alerts"><div class="ky-say"></div><div class="ky-prog"></div></div>' +
        '<button type="button" class="ky-morebar" data-act="more" aria-label="오늘 더 보기">' + '<span class="ky-mtx"></span>' + K.svg('chev', 'ky-ic ky-chev') + '</button>' +
      '</div>' +
      '<div class="ky-rest"><div class="ky-more"></div><section class="ky-all" aria-label="모두 보기"><div class="ky-asc"></div></section></div>';
    h.add(el, host);
    var q = function (s) { return el.querySelector(s); };
    if (say) h.move(say, q('.ky-say'));
    if (prog) h.move(prog, q('.ky-prog'));
    if (tc) h.move(tc, q('.ky-more'));
    h.move(rec, q('.ky-recw'));
    var H = M.home = { el: el, q: q, h: h, ctx: ctx, last: {}, stage: q('.ky-stage'), media: q('.ky-media'), still: q('.ky-still'), vid: q('.ky-vid') };
    var opt = {};
    h.on(el, 'click', function (ev) {
      var t = ev.target, b;
      if (t.closest && (b = t.closest('[data-act="more"]'))) { scrollToCards(); return; }
      if (t.closest && t.closest('.ky-stage')) { return; }          // 장면은 _alive.js 가 손가락 이벤트로 처리한다(누름·쓸기 구분)
      if (t.closest && t.closest('[data-act="bub"]')) {             // 말풍선: 안 읽은 소식이면 채팅의 그 위치, 일정이면 그 일정 상세(기존 길)
        var I = M.info || {};
        if (I.kind === 'unread') U().press($('kBubble')); else if (I.ev) U().td('ev', I.ev.i);
        return;
      }
      K.click(ev, M, opt);
    });
    K.watch(h, host, {
      paint: function (tools) { if (tools === true) paintAll(); else paintHome(); },
      fit: fitHome, visible: function () { return !!el.offsetParent; },
      host: function () { fitHome(); }
    });
    paintHome(); sceneSync(); fitHome();
    if (!U().calm()) { el.classList.add('in'); h.after(function () { el.classList.remove('in'); }, 600); }
  }

  /* ---------- 장면(그림·영상) ---------- */
  function sceneSync() {
    var H = M && M.home; if (!H) return; var sc = sceneFor(), key = sc.url + '|' + (sc.cfg ? 'a' : 'n');
    if (M.sceneKey === key) return; M.sceneKey = key;
    if (M.alv) { try { M.alv.destroy(); } catch (e) {} M.alv = null; }
    M.scene = sc; var im = H.still; im.style.opacity = '0';
    im.onload = function () { if (!M || M.scene !== sc) return; M.nat = { w: im.naturalWidth, h: im.naturalHeight }; bgFrom(im, sc); layoutMedia(); im.style.opacity = ''; };
    im.src = sc.url;
    H.el.classList.toggle('ky-bust', !sc.full);
    if (sc.cfg && w.SkinAlive) {
      M.alv = SkinAlive.create({
        ctx: H.h, stage: H.stage, media: H.media, still: H.still, vid: H.vid, cfg: sc.cfg,
        blocked: blocked, zoneAt: zoneAt, k: function () { return (M && M.geom) ? M.geom.Dw / sc.cfg.w : 1; },
        say: say, pulse: pulse, scroll: scrollToCards, visible: sceneVisible
      });
    } else if (w.SkinAlive) {                       // 영상이 없는 옷: 글과 누름 반응(아주 작게 튕김)만 — 목록 없이 같은 모듈이 글만 바꾼다
      M.alv = SkinAlive.create({ ctx: H.h, stage: H.stage, media: H.media, still: H.still, vid: H.vid, cfg: { fps: 24, w: 720, h: 1280, clips: [], says: (CFG && CFG.says) || {} }, blocked: blocked, zoneAt: zoneAt, k: function () { return 1; }, say: say, pulse: pulse, scroll: scrollToCards, visible: sceneVisible });
    }
  }
  function sceneVisible() { var H = M && M.home; if (!H || doc.hidden) return false; var r = H.stage.getBoundingClientRect(); return r.bottom > 40 && r.top < (w.innerHeight || 800) - 40 && !!H.el.offsetParent; }
  function blocked() {
    var s = {}; try { s = w.SmartDoorState ? w.SmartDoorState() : {}; } catch (e) {}
    if (doc.hidden) return 'hidden'; if (s.busy) return 'busy'; if (s.chatOpen) return 'chat';
    var hv = $('homeView'); if (hv && (hv.style.display === 'none' || getComputedStyle(hv).display === 'none')) return 'home';
    return '';
  }
  // 그림 위 어느 부위를 눌렀나(원본 그림 비율로 환산)
  function zoneAt(x, y) {
    var H = M && M.home; if (!H || !M.geom) return '';
    var r = H.media.getBoundingClientRect(); if (!r.width) return '';
    var fx = (x - r.left) / r.width, fy = (y - r.top) / r.height, Z = (CFG && CFG.geo && CFG.geo.zones) || { head: [.34, .02, .66, .215], hands: [.37, .415, .64, .525], body: [.26, .215, .74, .965] };
    if (!M.scene || !M.scene.cfg) Z = { head: [.28, .0, .72, .26], hands: [.3, .5, .7, .62], body: [.1, .26, .9, 1] };   // 전신 사진이 아닌 대체 그림(영상 없음)은 넓게
    var inb = function (b) { return fx >= b[0] && fx <= b[2] && fy >= b[1] && fy <= b[3]; };
    if (inb(Z.hands)) return 'hands'; if (inb(Z.head)) return 'head'; if (inb(Z.body)) return 'body'; return '';
  }
  function say(text, ms) {
    if (!M) return; if (M.sayT) clearTimeout(M.sayT);
    M.over = { text: text, until: Date.now() + (ms || 3600) }; paintBubble();
    M.sayT = setTimeout(function () { if (M) { M.over = null; paintBubble(); } }, (ms || 3600) + 20);
  }
  function pulse() {
    var H = M && M.home; if (!H) return; var b = H.q('.ky-talk'); b.classList.remove('pulse'); void b.offsetWidth; if (!U().calm()) b.classList.add('pulse');
    M.pulseT = setTimeout(function () { b.classList.remove('pulse'); }, 1500);
  }
  function scrollToCards() {
    var H = M && M.home; if (!H) return; var t = H.q('.ky-rest'), tb = doc.querySelector('.topbar'), off = (tb ? tb.getBoundingClientRect().height : 0) + 8;
    var y = t.getBoundingClientRect().top + (w.pageYOffset || 0) - off;
    try { w.scrollTo({ top: Math.max(0, y), behavior: U().calm() ? 'auto' : 'smooth' }); } catch (e) { w.scrollTo(0, Math.max(0, y)); }
  }

  /* ---------- 배경색: 그림의 스튜디오 배경(양옆 가장자리 열)에서 뽑는다 ---------- */
  function bgFrom(im, sc) {
    var key = sc.url; if (M.bgFor === key) return; M.bgFor = key; var hex = (sc.cfg && sc.cfg.raw && sc.cfg.raw.bg) || '#dccdd1';
    try {
      var W = 48, Hh = 86, c = doc.createElement('canvas'); c.width = W; c.height = Hh; var g = c.getContext('2d'); g.drawImage(im, 0, 0, W, Hh);
      var acc = [0, 0, 0], n = 0, y0 = Math.round(Hh * .06), y1 = Math.round(Hh * (sc.cfg ? .56 : .9));
      [[0, 2], [W - 2, 2]].forEach(function (cx) { var d = g.getImageData(cx[0], y0, cx[1], y1 - y0).data; for (var i = 0; i < d.length; i += 4) { acc[0] += d[i]; acc[1] += d[i + 1]; acc[2] += d[i + 2]; n++; } });
      if (n) hex = K.r2h([acc[0] / n, acc[1] / n, acc[2] / n]);
    } catch (e) {}
    root.style.setProperty('--ky-bg', hex); M.keys['--ky-bg'] = 1; M.bg = hex;
    try {
      var bg = K.h2r(hex), hh = K.toHsl(bg), ink = K.hsl(hh[0], .32, .12), plate = K.h2r('#faf4f1'), white = [255, 255, 255];
      var mut = K.fit(hh[0], .22, .30, [bg, plate, white], 4.8, -1);
      var acv = getComputedStyle(root).getPropertyValue('--sk-l-acc').trim() || '#8e2f54', a = K.toHsl(K.h2r(acv)), ac = K.fit(a[0], Math.max(.3, a[1]), Math.min(a[2], .38), [bg, plate, white], 4.8, -1);
      root.style.setProperty('--ky-ink', K.r2h(ink)); root.style.setProperty('--ky-mut', K.r2h(mut)); root.style.setProperty('--ky-acc', K.r2h(ac));
      M.keys['--ky-ink'] = 1; M.keys['--ky-mut'] = 1; M.keys['--ky-acc'] = 1;
      var on = K.ratio(white, ac) >= 4.5 ? '#ffffff' : K.r2h(ink); root.style.setProperty('--ky-on', on); M.keys['--ky-on'] = 1;
    } catch (e) {}
    try { w.Skin.setBar(hex); } catch (e) {}
  }

  /* ---------- 글자 ---------- */
  function minsTo(hm) { var m = /^(\d{1,2}):(\d{2})/.exec(hm || ''); if (!m) return null; var n = new Date(); return (+m[1]) * 60 + (+m[2]) - (n.getHours() * 60 + n.getMinutes()); }
  // 이에요/예요: 마지막 글자에 받침이 있으면 「이에요」, 없으면 「예요」
  function ieyo(t) { var c = String(t || '').trim().replace(/[^가-힣0-9A-Za-z]+$/, '').slice(-1), k = c.charCodeAt(0); if (k >= 0xAC00 && k <= 0xD7A3) return ((k - 0xAC00) % 28) ? '이에요' : '예요'; return /[0-9]/.test(c) ? ('013678'.indexOf(c) >= 0 ? '이에요' : '예요') : '예요'; }
  function untilTxt(mn) { if (mn == null) return ''; if (mn <= 0) return '지금'; if (mn < 60) return mn + '분 뒤'; var hh = Math.floor(mn / 60), mm = mn % 60; return hh + '시간' + (mm ? ' ' + mm + '분' : '') + ' 뒤'; }
  // 말풍선은 한 번에 하나만 — 위에서부터 걸리는 첫 번째(설계안 9절): 안 읽은 소식 > 지금·다음 일정 > 남은 일정 없음 > 못 불러옴 > 인사
  function info(m) {
    var f = m.f, kt = $('kBubbleTitle'), unread = f && f.st && f.st.unseen > 0 && kt && kt.textContent.trim();
    if (unread) { var pv = $('kBubblePrev'); return { kind: 'unread', t: kt.textContent.trim(), s: (pv && pv.textContent.trim()) || '' }; }
    var lst = m.lst;
    if (lst) {
      var cur = null, nx = null; lst.items.forEach(function (e) { if (e.state === 'now' && !cur) cur = e; else if (e.state === 'next' && !nx) nx = e; });
      if (cur) return { kind: 'event', t: '지금 ' + (cur.allDay ? '' : cur.start + ' ') + cur.title + (cur.allDay ? '' : ' 시간이에요'), s: cur.place || '', ev: cur };
      if (nx) { var mn = nx.allDay ? null : minsTo(nx.start); return { kind: 'event', t: nx.allDay ? '오늘은 ' + nx.title + ieyo(nx.title) : '다음은 ' + nx.start + ' ' + nx.title + ieyo(nx.title), s: [mn != null && mn > 0 ? untilTxt(mn) : '', nx.place].filter(Boolean).join(' · '), ev: nx }; }
      var wx = m.wx; return { kind: 'none', t: '오늘 남은 일정은 없어요', s: wx ? '밖은 ' + wx.t + '°' + (wx.c ? ' ' + wx.c : '') : '' };
    }
    return { kind: 'fail', t: '일정을 아직 못 불러왔어요', s: '' };
  }
  function paintBubble() {
    var H = M && M.home; if (!H) return; var b = H.q('.ky-bub'), L = H.last, I = M.info || { kind: 'none', t: '', s: '' };
    var o = (M.over && M.over.until > Date.now()) ? M.over : null, t = o ? o.text : I.t, s = o ? '' : I.s, kind = o ? 'say' : I.kind, key = kind + '|' + t + '|' + s;
    M.bubKind = I.kind;
    if (L.bubk === key) return; L.bubk = key;
    // 반응 글로 바뀌어도 말풍선 높이는 그대로(글은 세로 가운데) — 높이가 줄면 장면이 위로 밀려 올라가고 커져 보인다
    if (o && !M.lockH) { M.lockH = parseFloat(getComputedStyle(b).height) || b.offsetHeight; b.style.minHeight = M.lockH + 'px'; }
    var bt = H.q('.ky-bt'), bs = H.q('.ky-bs'); bt.textContent = t; bs.textContent = s; bs.hidden = !s;
    if (!o && M.lockH) { M.lockH = 0; b.style.minHeight = ''; }
    if (!o) L.infok = kind + '|' + t + '|' + s;
    b.classList.toggle('over', !!o); b.setAttribute('data-kind', kind);
    if (o && !U().calm()) { b.classList.remove('swap'); void b.offsetWidth; b.classList.add('swap'); }
  }

  function paintHome() {
    var H = M && M.home; if (!H) return; var el = H.el, q = H.q, L = H.last, m = K.model(M);
    var set = function (key, node, val, html) { if (L[key] === val) return; L[key] = val; if (html) node.innerHTML = val; else node.textContent = val; };
    set('dt', q('.ky-dt'), '<span>' + m.mon + '월 ' + m.day + '일 ' + m.wd + '요일</span> <span class="nb"><span class="dot">·</span> ' + m.time + '</span>', true);
    set('greet', q('.ky-h1'), m.greet, true);
    var lk = q('.ky-look'); lk.hidden = !m.outfit; if (m.outfit) { set('oname', q('.ky-on'), m.outfit.name); set('why', q('.ky-why'), m.why); q('.ky-why').hidden = !m.why; }
    var wx = m.wx, wb = q('.ky-wx'); wb.hidden = !wx; if (wx) { set('wxb', wb.querySelector('b'), wx.t + '°'); set('wxs', wb.querySelector('.ky-wc'), wx.c); set('wxf', wb.querySelector('.ky-wf'), wx.f ? ' · ' + wx.f : ''); }
    q('.ky-pills').hidden = !m.outfit && !wx;
    M.info = info(m); paintBubble();
    var mail = m.mail, task = m.task, lst = m.lst, parts = [lst ? '오늘 일정 ' + lst.total + '건' : '오늘 일정'];
    if (mail > 0) parts.push('답할 메일 ' + mail); if (task > 0) parts.push('챙길 일 ' + task);
    set('more', q('.ky-mtx'), parts.join(' · '));
    el.classList.toggle('has-prog', m.progOn); el.classList.toggle('has-say', m.sayOn);
    paintAll();
    var sig = [L.dt, L.greet, L.oname, L.why, L.wxb, L.wxs, L.infok, m.sayOn ? 'S' : '', m.progOn ? 'P' : '', L.more].join('|'); if (L.sig !== sig) { L.sig = sig; fitHome(); }
  }
  // 아래쪽 모두 보기(지금 홈의 보이는 단추를 자동으로 모은다)
  function paintAll() {
    var H = M && M.home; if (!H) return; var d = K.drawer();
    var tile = function (t) { return '<button type="button" class="ky-tl" data-tool="' + esc(t.id) + '"><svg class="ky-ic" viewBox="0 0 24 24" aria-hidden="true"><use href="' + esc(t.icon) + '"/></svg><span>' + esc(t.name) + '</span></button>'; };
    var html = '<div class="ky-asec">자주 쓰는 것</div><div class="ky-agrid">' + d.first.map(tile).join('') + '</div>' + (d.tools.length ? '<div class="ky-asec">도구</div><div class="ky-agrid">' + d.tools.map(tile).join('') + '</div>' : '') + (d.pc.length ? '<div class="ky-asec">PC · 안경 연결</div><div class="ky-agrid">' + d.pc.map(tile).join('') + '</div>' : '');
    if (H.last.all !== html) { H.last.all = html; H.q('.ky-asc').innerHTML = html; }
  }

  /* ---------- 자리 잡기 ---------- */
  function layoutMedia() {
    var H = M && M.home; if (!H || !M.nat) return; var st = H.stage, Ws = st.clientWidth, Hs = st.clientHeight; if (!Ws || !Hs) return;
    var sc = M.scene || {}, g = (sc.cfg && sc.cfg.geo) || {}, ar = M.nat.w / M.nat.h, cx = g.cx || .5, wide = H.el.classList.contains('wide'), Dw, Dh, left, top;
    if (!sc.full) {                                // 전신 사진이 없는 옷(대체 상반신 그림): 아래 가운데에 붙여 키운다
      Dh = Math.min(Hs * 1.0, Ws / ar * 1.0); Dw = Dh * ar; left = (Ws - Dw) / 2; top = Hs - Dh;
    } else if (wide) {                             // 펼친 화면: 왼쪽 칸에 전신(발끝·바닥 그림자까지)
      Dh = Hs; Dw = Dh * ar; if (Dw > Ws) { Dw = Ws; Dh = Dw / ar; }
      left = Ws / 2 - cx * Dw; top = (Hs - Dh) / 2;
    } else {                                       // 접은 화면: 머리부터 모은 손 아래까지(상반신)
      var ty = g.narrowTop || 0, by = g.narrowBottom || .535;
      Dh = Hs / (by - ty); Dw = Dh * ar; if (Dw < Ws * .5) { Dw = Ws * .5; Dh = Dw / ar; }
      left = Ws / 2 - cx * Dw; top = -ty * Dh;
    }
    var s = H.media.style; s.width = Math.round(Dw) + 'px'; s.height = Math.round(Dh) + 'px'; s.left = Math.round(left) + 'px'; s.top = Math.round(top) + 'px';
    M.geom = { left: left, top: top, Dw: Dw, Dh: Dh, Ws: Ws, Hs: Hs, wide: wide };
    // 말풍선 꼬리: 접은 화면에서는 머리 가로 위치를 가리킨다(장식 — 틀려도 글을 가리지 않는다)
    var b = H.q('.ky-bub'), br = b.getBoundingClientRect(), sr = st.getBoundingClientRect();
    if (!wide && br.width) { var hx = sr.left + left + cx * Dw - br.left; hx = Math.max(26, Math.min(br.width - 26, hx)); b.style.setProperty('--ky-tail', Math.round(hx) + 'px'); }
    try { edgeGrad(H); } catch (e) {}
    if (w.SkinAlive && M.alv && M.alv.sync) M.alv.sync();
  }
  // 장면 칸 바탕: 그림 좌우 가장자리(칸의 왼쪽·오른쪽 끝이 닿는 자리)의 색을 세로로 뽑아 그라데이션으로 깐다 — 스튜디오 벽·바닥이 칸 끝(그림 위·아래 빈 곳 포함)까지 이어져 네모 판으로 안 보이게
  function edgeGrad(H) {
    var g = M.geom, im = H.still; if (!g || !im.naturalWidth) return;
    var CW = 120, CH = 64, c = M.cv || (M.cv = doc.createElement('canvas')); c.width = CW; c.height = CH; var x = c.getContext('2d'); x.drawImage(im, 0, 0, CW, CH);
    var cl = function (v) { return Math.max(0, Math.min(CW - 2, Math.round(v * CW))); };
    var xl = cl((6 - g.left) / g.Dw), xr = cl((g.Ws - 6 - g.left) / g.Dw), st = [];
    for (var i = 0; i < CH; i += 4) {
      var a = [0, 0, 0], n = 0;
      [xl, xr].forEach(function (cx) { var d = x.getImageData(cx, i, 2, 4).data; for (var k = 0; k < d.length; k += 4) { a[0] += d[k]; a[1] += d[k + 1]; a[2] += d[k + 2]; n++; } });
      st.push(K.r2h([a[0] / n, a[1] / n, a[2] / n]));
    }
    var N = st.length, parts = [st[0] + ' 0'];
    st.forEach(function (hx, j) { parts.push(hx + ' ' + (g.top + (j + .5) / N * g.Dh).toFixed(1) + 'px'); });
    parts.push(st[N - 1] + ' 100%');
    H.stage.style.setProperty('--ky-grad', 'linear-gradient(to bottom,' + parts.join(',') + ')');
  }

  // 알약 줄: 모자라면 ① 옷 이유 통째로 숨김 → ② 날씨 덧붙임(체감) 통째로 숨김 → ③ 두 줄로 내림 → ④ 그래도 한 알약이 넘으면 날씨 알약 숨김 → ⑤ 옷 이름만 말줄임. 반쯤 잘린 덧붙임은 없다.
  // 글이 칸보다 길어 말줄임(…)이 붙었는가 — 글 자체의 폭을 재서 칸 폭과 견준다(scrollWidth 는 정수로 반올림되어 1px 짧은 경우를 놓친다)
  function clipped(e) {
    try { var r = doc.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().width > e.getBoundingClientRect().width + 0.3; } catch (x) { return e.scrollWidth > e.clientWidth; }
  }
  function fitPills(H) {
    var el = H.el, pl = H.q('.ky-pills'); ['pw-why', 'pw-feel', 'pw-wrap', 'pw-wx'].forEach(function (c) { el.classList.remove(c); });
    if (pl.hidden) return;
    var over = function () {
      if (pl.scrollWidth > pl.clientWidth + 1) return true;
      var l = pl.querySelectorAll('.ky-on,.ky-why,.ky-wc,.ky-wf'); for (var i = 0; i < l.length; i++) { var e = l[i]; if (e.offsetParent && clipped(e)) return true; }
      return false;
    };
    if (!over()) return;
    el.classList.add('pw-why'); if (!over()) return;
    el.classList.add('pw-feel'); if (!over()) return;
    el.classList.add('pw-wrap');
    var cw = pl.clientWidth - 44, wb = H.q('.ky-wx');
    if (!wb.hidden && wb.getBoundingClientRect().width > cw) el.classList.add('pw-wx');
  }
  // 날짜 줄이 두 줄로 넘어가면 둘째 줄 맨 앞의 가운뎃점(·)을 뺀다(한 줄일 때는 「… 수요일 · 08:12」 그대로) — 케이의 방·오늘의 옷과 같은 규칙
  function fixDate(H) {
    var d = H.q('.ky-dt'); if (!d) return; d.classList.remove('wrap');
    var a = d.children[0], b = d.children[1]; if (!a || !b) return;
    var ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(); if (ra.height < 1 || rb.height < 1) return;
    if (rb.top >= ra.bottom - 2) d.classList.add('wrap');
  }
  function fitHome() {
    var H = M && M.home; if (!H) return; var el = H.el, W = el.clientWidth || w.innerWidth || 390, vh = w.innerHeight || 800, wide = W >= 700;
    el.classList.toggle('wide', wide);
    var top = el.getBoundingClientRect().top + (w.pageYOffset || 0), h = Math.max(520, Math.round(vh - top));
    if (el.style.getPropertyValue('--ky-h') !== h + 'px') el.style.setProperty('--ky-h', h + 'px');
    fixDate(H); fitPills(H);
    var on = {}, t = 0, apply = function () { TIGHT.forEach(function (c) { el.classList.toggle(c, !!on[c]); }); };
    apply();
    if (!wide) { var sc = H.q('.ky-scene'); for (var i = 0; i < TIGHT.length && sc.clientHeight < SCENE_PREF; i++) { on[TIGHT[i]] = 1; apply(); t++; } }
    if (el.getAttribute('data-tight') !== String(t)) el.setAttribute('data-tight', String(t));
    layoutMedia();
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

  w.Skin.register('kay', {
    mount: mount, ok: ok,
    back: function () { return false; },
    momentHost: function () { return null; }          // 이 겉모습은 건드림 반응이 손 하트 영상을 직접 맡는다(순간 연출 상자는 쓰지 않는다)
  });
  w.SkinKay = {
    repaint: function () { if (M && M.home) paintHome(); },
    state: function () { return M ? { home: !!M.home, geom: M.geom || null, bg: M.bg || '', bubKind: M.bubKind, info: M.info || null, alive: M.alv ? M.alv.state() : null, scene: M.scene ? { url: M.scene.url, full: M.scene.full, cfg: !!M.scene.cfg } : null, tight: M.home ? M.home.el.getAttribute('data-tight') : '' } : null; },
    force: function (id) { return M && M.alv && M.alv.force ? M.alv.force(id) : false; },   // 시험 전용
    tap: function (zone) { return M && M.alv ? M.alv.tap(zone) : 'none'; },
    idle: function () { return M && M.alv && M.alv.idleNow ? M.alv.idleNow() : null; }      // 시험 전용
  };
})(window);
