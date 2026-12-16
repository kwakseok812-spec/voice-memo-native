/* O-1096 겉모습 공용 도구(케이의 방·화보가 함께 쓴다 — 고를 때만 읽는다). 홈 판단은 앱이 이미 하는 것(KDoor.facts · TodayCard.list · 진짜 홈 노드)을 그대로 읽기만 한다.
 *  겉모습마다 판단 코드를 따로 두지 않는다: 자세·인사·말풍선·일정·날씨·알림 줄 상태를 model() 한 곳에서 계산하고, 겉모습은 그 값을 자기 모양에 그린다.
 *  누르기(click)도 같은 길: 진짜 단추의 click() 을 대신 눌러 준다. */
(function (w) {
  'use strict';
  var doc = document, root = doc.documentElement;
  function $(id) { return doc.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  var WD = ['일', '월', '화', '수', '목', '금', '토'];
  var POSE_GAP = 20000;
  function U() { return w.Skin.util; }

  var IC = {
    home: '<path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-6h4v6"/>',
    note: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
    chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
    grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
    chev: '<path d="M6 9l6 6 6-6"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>'
  };
  function svg(k, cls) { return '<svg class="' + (cls || 'sk-ic') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (IC[k] || '') + '</svg>'; }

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
  // 흰·검정·회색처럼 색이 거의 없는 옷은 색상 값이 뜻이 없다(흰 옷의 연한 그림자 #ece1ee 에서 색상 290°가 뽑혀 연보라가 됐다 — 12/9 확인). 이때는 케이의 머리색·피부와 어울리는 따뜻한 중립(색상 22°)으로 잡고 채도도 낮게 둔다.
  function derive(base) {
    var hh = toHsl(h2r(base)), h = hh[0], s = hh[1], l = hh[2], out = {};
    var rgb = h2r(base), ch = (Math.max(rgb[0], rgb[1], rgb[2]) - Math.min(rgb[0], rgb[1], rgb[2])) / 255;   // 색의 진하기(채도는 아주 밝거나 어두운 색에서 부풀려지므로 이것으로 본다)
    if (ch < .10 || ((l > .86 || l < .14) && ch < .17)) { h = 22; s = .24; }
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


  var PAL = null, palP = null, FALLBACK = '#7a2a46', AUTO = {};
  function loadPal() {
    if (palP) return palP;
    palP = fetch('assets/skin/outfit-palette.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { PAL = (j && j.outfits) || {}; return PAL; }).catch(function () { PAL = {}; return PAL; });
    return palP;
  }
  function palette(o) {
    var id = o && o.id || '', e = PAL && PAL[id];
    if (e) return { fab: e.fab || 'basic', light: e.light, dark: e.dark, known: true };
    var a = AUTO[id], d = derive(a || FALLBACK);
    return { fab: 'basic', light: d.light, dark: d.dark, known: false, auto: !!a };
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


  /* ---------- 케이 그림 고르기(대문과 같은 순서: 그 자세 → 안내 자세 → 웃는 상반신 사진) ---------- */
  function figUrl(name) {
    var u = '', ph = false;
    try { u = KChar.poseUrl(name); } catch (e) { u = ''; }
    if (!u && name === 'sorry') { try { u = KChar.exprUrl('concern', null, false, true); if (u) ph = true; } catch (e) { u = ''; } }
    if (!u && name !== 'guide') { try { u = KChar.poseUrl('guide'); } catch (e) { u = ''; } }
    if (!u) { try { u = KChar.exprUrl('smile', null, false, true); ph = true; } catch (e) { u = ''; } }
    return { u: u, ph: ph };
  }
  function fullbody() { var u = ''; try { var o = KChar.outfit(); u = (KChar.fullbodyUrl && o) ? KChar.fullbodyUrl(o) : ''; } catch (e) { u = ''; } return u; }

  /* ---------- 오늘 한눈에 카드에서 읽는 것 ---------- */
  function tagCard() {                      // 겉모습이 따로 그리는 부분(일정 줄·날씨·머리줄)은 진짜 카드에서 가린다 — 답할 메일·챙길 일·예약 알림 줄만 남는다
    var tc = $('todayCard'); if (!tc) return;
    var hd = tc.querySelector('.td-head'); if (hd) hd.classList.add('sk-dup');
    var wx = tc.querySelector('.td-wx'); if (wx) wx.classList.add('sk-dup');
    var ss = tc.querySelectorAll('.td-sec');
    for (var i = 0; i < ss.length; i++) { var u = ss[i].querySelector('.td-sh use'); if (u && /#i-flag$/.test(u.getAttribute('href') || '')) ss[i].classList.add('sk-dup'); }
  }
  function untagCard() { try { var dd = doc.querySelectorAll('#todayCard .sk-dup'); for (var i = 0; i < dd.length; i++) dd[i].classList.remove('sk-dup'); } catch (e) {} }
  function cardCount(icon) {
    var tc = $('todayCard'); if (!tc) return -1;
    var ss = tc.querySelectorAll('.td-sec');
    for (var i = 0; i < ss.length; i++) { var u = ss[i].querySelector('.td-sh use'); if (u && (u.getAttribute('href') || '') === '#' + icon) { var em = ss[i].querySelector('.td-sh em'); return em ? (parseInt(em.textContent, 10) || 0) : 0; } }
    return -1;
  }
  function readWx(S) {
    var tc = $('todayCard'), b = tc && tc.querySelector('.td-wx'); if (!b) return S.wx || null;
    var bb = b.querySelector('b'), txt = bb ? bb.textContent : '', m = /(-?\d+)\s*°/.exec(txt), cond = b.querySelector('.wx-cond'), fl = bb && bb.querySelector('i'), tip = b.querySelector('.wx-tip');
    if (!m) return S.wx || null;
    S.wx = { t: m[1], c: cond ? cond.textContent.trim() : '', f: fl ? fl.textContent.trim() : '', tip: tip ? tip.textContent.trim() : '' };
    return S.wx;
  }

  /* ---------- 홈 한 번 그릴 값(여기서만 계산한다) ---------- */
  function model(S) {
    var f = null; try { f = (w.KDoor && KDoor.facts) ? KDoor.facts() : null; } catch (e) { f = null; }
    var d = new Date(), m = { f: f };
    m.day = d.getDate(); m.mon = d.getMonth() + 1; m.wd = WD[d.getDay()]; m.time = two(d.getHours()) + ':' + two(d.getMinutes());
    m.dateLine = m.mon + '월 ' + m.day + '일 ' + m.wd + '요일 · ' + m.time;
    m.greet = f ? f.greet : ($('homeGreet') ? $('homeGreet').innerHTML : '안녕하세요, <em>대표님</em>');
    m.outfit = f && f.outfit ? f.outfit : null; m.why = (f && f.why) || '';
    m.phase = (f && f.phase) || 'day';
    // 자세(20초에 한 번 이하 · 켠 직후 8초는 바로)
    var pose = f ? f.pose : 'guide', now = Date.now();
    if (pose !== S.pose && (!S.pose || now - S.poseAt >= POSE_GAP || now - S.born < 8000)) { S.pose = pose; S.poseAt = now; }
    m.pose = S.pose || 'guide'; m.fig = figUrl(m.pose);
    // 말풍선: 안 읽은 말(보고 자세) 또는 90분 안 일정(수첩 자세)
    var btxt = '', kind = '', kt = $('kBubbleTitle'), unread = f && f.st && f.st.unseen > 0 && kt && kt.textContent.trim();
    if (m.pose === 'report' && unread) { var pv = $('kBubblePrev'); btxt = '<b>' + esc(kt.textContent.trim()) + '</b>' + ((pv && pv.textContent.trim()) ? '<small>' + esc(pv.textContent.trim()) + '</small>' : ''); kind = 'unread'; }
    else if (f && f.bubble && m.pose === 'note') { var mm = f.ev ? f.ev.mins : 0; btxt = esc(f.bubble).replace(/(\d{2}:\d{2})/, '<b>$1</b>') + '<small>' + (mm > 0 ? mm + '분 뒤' : '지금') + '</small>'; kind = 'event'; }
    m.bub = btxt; m.bubKind = kind; S.bubKind = kind; m.ev = f && f.ev ? f.ev : null;
    m.wx = readWx(S);
    // 일정(진짜 카드가 쓰는 같은 자료 · 읽기만)
    var lst = (w.TodayCard && TodayCard.list) ? TodayCard.list() : null; m.lst = lst;
    // 아래 줄 요약
    var mail = cardCount('i-mail'), task = cardCount('i-tasks'), parts = [];
    if (mail >= 0) parts.push(mail ? '답할 메일 ' + mail : '답할 메일 없음');
    if (task > 0) parts.push('챙길 일 ' + task);
    var tc = $('todayCard'), rem = !!(tc && tc.querySelector('.td-rem,[data-td="rems"]'));
    if (rem) parts.push('예약 알림');
    m.sum = parts.length ? parts.join(' · ') : '더 보기'; m.task = Math.max(task, 0); m.mail = Math.max(mail, 0);
    m.voiceOk = !!(lst || (tc && tc.style.display !== 'none'));
    var pr = $('homeProgress'); m.progOn = !!(pr && pr.style.display !== 'none');
    var sy = $('homeSay'); m.sayOn = !!(sy && sy.classList.contains('ksay-on')); m.sayDown = !!(sy && sy.classList.contains('ksay-down'));
    return m;
  }

  /* 일정 줄 HTML(겉모습마다 클래스 이름만 다르다) */
  function evRows(lst, o) {
    o = o || {}; var cls = o.cls || 'sk', max = o.max || 3;
    if (!lst) return '<div class="' + cls + '-none">PC가 일정을 올리면 여기에 보여 드려요</div>';
    var its = lst.items.slice(0, max);
    if (!lst.total) return '<div class="' + cls + '-none">오늘 등록된 일정이 없어요</div>';
    if (!its.length) return '<div class="' + cls + '-none">남은 일정이 없어요</div>';
    return its.map(function (e) {
      return '<button type="button" class="' + cls + '-ev ' + esc(e.state) + '" data-ev="' + e.i + '"><span class="' + cls + '-et">' + (e.allDay ? '종일' : esc(e.start)) + (o.end && !e.allDay && e.end ? '<small>~' + esc(e.end) + '</small>' : '') + '</span><span class="' + cls + '-en"><b>' + esc(e.title) + '</b>' + (e.place ? '<small>' + esc(e.place) + '</small>' : '') + '</span>' + (e.state === 'next' ? '<span class="' + cls + '-tag">다음</span>' : (e.state === 'now' ? '<span class="' + cls + '-tag">지금</span>' : '')) + '</button>';
    }).join('') + ((lst.items.length > max || lst.past) ? '<button type="button" class="' + cls + '-evm" data-evmore>' + [lst.items.length > max ? '외 ' + (lst.items.length - max) + '건' : '', lst.past ? '지난 일정 ' + lst.past + '건' : ''].filter(Boolean).join(' · ') + ' — 전체 보기</button>' : '');
  }

  /* 「모두」 서랍/목차에 쓸 목록(지금 홈의 보이는 단추를 자동으로 모은다) */
  function drawer() {
    var tools = U().tools(), prim = U().primary, byId = {}; tools.forEach(function (t) { byId[t.id] = t; });
    var first = [];
    prim.forEach(function (id) {
      if (id === 'btnVoiceChat') first.push({ id: id, name: '케이 대화', icon: '#i-chat' });
      else if (id === 'btnJarvisChat') { if (root.getAttribute('data-jventry') === 'on') first.push({ id: id, name: '자비스 대화', icon: '#i-chat' }); }   // O-1292
      else if (id === 'btnCodex') { if (root.getAttribute('data-cxentry') === 'on') first.push({ id: id, name: 'Codex 대화', icon: '#i-chat' }); }   // O-1368
      else if (id === 'btnRecord') first.push({ id: id, name: '회의 녹음', icon: '#i-mic' });
      else if (byId[id]) first.push({ id: id, name: byId[id].name, icon: byId[id].icon });
    });
    var rest = tools.filter(function (t) { return prim.indexOf(t.id) < 0; });
    return { first: first, tools: rest.filter(function (t) { return !t.wide; }), pc: rest.filter(function (t) { return t.wide; }), n: first.length + rest.length, byId: byId };
  }

  /* ---------- 누르기: 진짜 단추를 대신 눌러 준다 ---------- */
  function click(ev, S, o) {
    var t = ev.target, b; o = o || {};
    if (!t || !t.closest) return false;
    if ((b = t.closest('[data-act]'))) {
      var a = b.getAttribute('data-act');
      if (a === 'oc') U().press($('kSetBtn'));
      else if (a === 'kay' || a === 'chat') U().press($('btnVoiceChat'));
      else if (a === 'jarvis') U().press($('btnJarvisChat'));   // O-1292 겉모습 속 자비스 입구
      else if (a === 'codex') U().press($('btnCodex'));   // O-1368
      else if (a === 'meetings') U().press($('btnMeetings'));
      else if (a === 'bub') { var kb = $('kBubble'); if (S.bubKind === 'unread' && kb) U().press(kb); else U().press($('btnMeetings')); }
      else if (a === 'wx') U().td('wx');
      else if (a === 'rf') U().td('refresh');
      else if (a === 'voice') U().td('voice');
      else if (a === 'all' && o.toggleAll) o.toggleAll();
      else if (a === 'home' && o.closeAll) o.closeAll();
      else return false;
      return true;
    }
    if ((b = t.closest('[data-ev]'))) { U().td('ev', b.getAttribute('data-ev')); return true; }
    if (t.closest('[data-evmore]')) { U().td('evmore'); return true; }
    if ((b = t.closest('[data-tool]'))) { var id = b.getAttribute('data-tool'), node = $(id); if (id) { if (o.closeAll) o.closeAll(); U().press(node); } return true; }
    return false;
  }

  /* ---------- 지켜보기: 진짜 홈이 바뀌면 겉모습 홈도 다시 그린다(h = ctx.sub()) ---------- */
  function watch(h, host, o) {
    var tc = $('todayCard'), say = $('homeSay'), tools = $('homeTools'), cb = $('btnCodek'), hg = $('homeGreet'), kbw = $('kBubbleWrap');
    if (tc) h.observe(tc, { childList: true, subtree: true }, function () { tagCard(); o.paint(); });
    if (tools) h.observe(tools, { attributes: true, subtree: true, attributeFilter: ['style', 'class', 'hidden'] }, function () { o.paint(true); });
    if (cb) h.observe(cb, { attributes: true, attributeFilter: ['style', 'class', 'hidden'] }, function () { o.paint(true); });
    if (hg) h.observe(hg, { childList: true, subtree: true, characterData: true }, function () { o.paint(); });
    if (say) h.observe(say, { attributes: true, attributeFilter: ['class'], childList: true, characterData: true, subtree: true }, function () { o.paint(); });
    if (kbw) h.observe(kbw, { attributes: true, childList: true, characterData: true, subtree: true }, function () { o.paint(); });
    h.observe(host, { attributes: true, attributeFilter: ['style'] }, function () { if (o.host) o.host(); });
    h.observe(root, { attributes: true, attributeFilter: ['class', 'data-fs'] }, function () { o.fit(); });
    h.on(w, 'resize', o.fit); h.on(w, 'orientationchange', o.fit);
    try { if (w.ResizeObserver) { var ro = new ResizeObserver(function () { o.fit(); }); [doc.querySelector('.topbar'), $('banner'), $('syncGate'), doc.body].forEach(function (n) { if (n) ro.observe(n); }); h.done(function () { ro.disconnect(); }); } } catch (e) {}
    h.after(o.fit, 300); h.after(o.fit, 1200);
    h.every(function () { if (o.visible()) o.paint(); }, 20000);
    h.on(doc, 'visibilitychange', function () { if (!doc.hidden) o.paint(); });
  }

  /* ---------- 케이 그림의 투명 영역 재기(알파) — 카운터·책상 높이·머리 자리를 이 값으로 맞춘다. 같은 그림은 한 번만 잰다 ----------
     {w,h: 그림 크기 · y0,y1: 불투명 위·아래 줄 · cx: 머리(위쪽 18%) 가운데 가로 위치 · cut: 아래가 잘린 그림(아래 줄이 불투명) } 못 재면 null */
  var ALPHA = {};
  function alphaOf(url) {
    if (!url) return Promise.resolve(null);
    if (ALPHA[url]) return ALPHA[url];
    ALPHA[url] = new Promise(function (ok) {
      var im = new Image();
      im.onload = function () {
        try {
          var W = im.naturalWidth, H = im.naturalHeight, k = Math.min(1, 160 / Math.max(W, H)), cw = Math.max(8, Math.round(W * k)), ch = Math.max(8, Math.round(H * k));
          var c = doc.createElement('canvas'); c.width = cw; c.height = ch; var g = c.getContext('2d'); g.drawImage(im, 0, 0, cw, ch);
          var px = g.getImageData(0, 0, cw, ch).data, y0 = -1, y1 = -1, row = [];
          for (var y = 0; y < ch; y++) { var n = 0; for (var x = 0; x < cw; x++) if (px[(y * cw + x) * 4 + 3] > 40) n++; row.push(n); if (n > 0) { if (y0 < 0) y0 = y; y1 = y; } }
          if (y0 < 0) return ok(null);
          var hb = y0 + Math.max(2, Math.round((y1 - y0) * .18)), sx = 0, sn = 0;
          for (var y2 = y0; y2 <= hb; y2++) for (var x2 = 0; x2 < cw; x2++) if (px[(y2 * cw + x2) * 4 + 3] > 40) { sx += x2; sn++; }
          // 머리 가로 폭(그림 가로 대비)과 사람 가로 범위 — 서 있는 자세끼리 머리 크기를 맞추고, 왼쪽 카드가 몸통을 안 가리게 하는 데 쓴다
          var ex0 = [], ex1 = [], xa = cw, xb = -1;
          for (var y3 = 0; y3 < ch; y3++) { var l3 = -1, r3 = -1; for (var x3 = 0; x3 < cw; x3++) if (px[(y3 * cw + x3) * 4 + 3] > 40) { if (l3 < 0) l3 = x3; r3 = x3; } ex0.push(l3); ex1.push(r3); if (l3 >= 0) { if (l3 < xa) xa = l3; if (r3 > xb) xb = r3; } }
          var ew = function (yy) { return ex0[yy] < 0 ? 0 : ex1[yy] - ex0[yy] + 1; }, sm = function (yy) { return (ew(Math.max(0, yy - 1)) + ew(yy) + ew(Math.min(ch - 1, yy + 1))) / 3; };
          var mx = 0, hwp = 0, lim = y0 + Math.round((y1 - y0) * .42);
          for (var y4 = y0; y4 <= lim; y4++) { var v = sm(y4); if (v > mx) mx = v; else if (y4 > y0 + 3 && mx > 0 && v < mx * .82) break; }
          hwp = mx;
          // 줄마다 케이 윤곽의 왼쪽·오른쪽 끝(그림 가로 대비 0~1). 투명 그림은 알파로, 사진(불투명)은 양옆 벽색과 다른 곳으로(수정 4: 왼쪽 글 칸을 몸 가장자리에 맞춘다)
          var sl = [], sr = [], tn = 0; for (var i5 = 3; i5 < px.length; i5 += 4) if (px[i5] < 40) tn++;
          var alphaMode = tn / (cw * ch) > .05;
          for (var y5 = 0; y5 < ch; y5++) {
            var mk = new Uint8Array(cw);
            if (alphaMode) { for (var x5 = 0; x5 < cw; x5++) mk[x5] = px[(y5 * cw + x5) * 4 + 3] > 40 ? 1 : 0; }
            else { var wa = [0, 0, 0], wb = [0, 0, 0]; for (var q = 0; q < 3; q++) for (var c5 = 0; c5 < 3; c5++) { wa[c5] += px[(y5 * cw + q) * 4 + c5] / 3; wb[c5] += px[(y5 * cw + cw - 1 - q) * 4 + c5] / 3; }
              for (var x6 = 0; x6 < cw; x6++) { var tt = x6 / (cw - 1), ss = 0; for (var c6 = 0; c6 < 3; c6++) { var ee = wa[c6] + (wb[c6] - wa[c6]) * tt, df = px[(y5 * cw + x6) * 4 + c6] - ee; ss += df * df; } mk[x6] = Math.sqrt(ss) > 46 ? 1 : 0; } }
            var l5 = -1, r5 = -1; for (var x7 = 1; x7 < cw - 1; x7++) if (mk[x7] && mk[x7 - 1] && mk[x7 + 1]) { if (l5 < 0) l5 = x7 - 1; r5 = x7 + 1; }
            sl.push(l5 < 0 ? 1 : l5 / cw); sr.push(r5 < 0 ? 0 : (r5 + 1) / cw);
          }
          ok({ w: W, h: H, y0: y0 / ch, y1: (y1 + 1) / ch, cx: sn ? (sx / sn) / cw : .5, cut: row[ch - 1] > cw * .2, hw: hwp / cw, x0: xa / cw, x1: (xb + 1) / cw, sl: sl, sr: sr });
        } catch (e) { ok(null); }
      };
      im.onerror = function () { ok(null); };
      im.src = url;
    });
    return ALPHA[url];
  }
  // 그림 가장자리 색(위·아래·왼쪽 가운데) — 화보 지면 색이 사진 벽과 이어지게. 못 재면 null
  var EDGE = {};
  function edgeOf(url) {
    if (!url) return Promise.resolve(null);
    if (EDGE[url]) return EDGE[url];
    EDGE[url] = new Promise(function (ok) {
      var im = new Image();
      im.onload = function () {
        try {
          var cw = 48, ch = 86, c = doc.createElement('canvas'); c.width = cw; c.height = ch; var g = c.getContext('2d'); g.drawImage(im, 0, 0, cw, ch);
          function avg(x, y, ww, hh) { var d = g.getImageData(x, y, ww, hh).data, r = 0, gg = 0, b = 0, n = d.length / 4; for (var i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; } return [Math.round(r / n), Math.round(gg / n), Math.round(b / n)]; }
          ok({ top: avg(0, 0, cw, 3), bottom: avg(0, ch - 3, cw, 3), left: avg(0, 20, 3, 40), right: avg(cw - 3, 20, 3, 40), w: im.naturalWidth, h: im.naturalHeight });
        } catch (e) { ok(null); }
      };
      im.onerror = function () { ok(null); };
      im.src = url;
    });
    return EDGE[url];
  }


  /* ---------- 지금 입은 옷의 밝은 쪽 색을 html 변수로(케이의 방·화보: 밝은 쪽 고정이라 밝은 값만). keys 에 적어 두면 끌 때 되돌린다 ---------- */
  function paintLight(keys, o) {
    var p = palette(o), c = p.light, rgbOf = function (v) { var m = /#?([0-9a-f]{6})/i.exec(v || ''); return m ? h2r(m[1]).join(',') : '0,0,0'; };
    ['bg', 'surf', 'surf2', 'ink', 'sub', 'acc', 'on', 'soft', 'line', 'glow'].forEach(function (n) { root.style.setProperty('--sk-l-' + n, c[n]); keys['--sk-l-' + n] = 1; });
    try { var bgs = [c.bg, c.surf, c.surf2, c.soft].map(h2r), rc = fit(352, .72, .38, bgs, 4.6, -1); root.style.setProperty('--sk-l-rec', r2h(rc)); keys['--sk-l-rec'] = 1; } catch (e) {}
    root.style.setProperty('--sk-l-acc-rgb', rgbOf(c.acc)); root.style.setProperty('--sk-l-surf-rgb', rgbOf(c.surf)); keys['--sk-l-acc-rgb'] = 1; keys['--sk-l-surf-rgb'] = 1;
    // 유리판(크림색 반투명) 위에서도 포인트색 글자가 4.5 이상이 되게 따로 맞춘다
    try { var a = toHsl(h2r(c.acc)), g = [h2r('#fffaf3'), h2r('#f6ede4'), h2r(c.soft)], ac = fit(a[0], a[1], Math.min(a[2], .42), g, 4.6, -1); root.style.setProperty('--sk-l-acc-g', r2h(ac)); keys['--sk-l-acc-g'] = 1; } catch (e) {}
    return p;
  }

  w.SkinKit = { paintLight: paintLight, h2r: h2r, r2h: r2h, lum: lum, ratio: ratio, toHsl: toHsl, hsl: hsl, clamp: clamp, fit: fit, derive: derive, pairs: pairs, pickBase: pickBase, loadPal: loadPal, palette: palette, AUTO: AUTO, FALLBACK: FALLBACK, esc: esc, two: two, WD: WD, svg: svg, IC: IC, figUrl: figUrl, fullbody: fullbody, tagCard: tagCard, untagCard: untagCard, cardCount: cardCount, readWx: readWx, model: model, evRows: evRows, drawer: drawer, click: click, watch: watch, alphaOf: alphaOf, edgeOf: edgeOf, POSE_GAP: POSE_GAP };
})(window);
