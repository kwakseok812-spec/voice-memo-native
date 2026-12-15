/* k-gallery.js — (O-0987) 케이 옷 사진 보기.
 *
 * 왜: 꾸미기에서는 옷마다 얼굴 한 장 + 전신 한 장만 보였다. 옷 한 벌이 가진 그림(표정 5 · 전신 · 자세 7)과 영상(인사 · 평소 · 말하기 · 패션쇼)을
 *     입지 않고도 한눈에 보고, 한 장을 화면 가득 크게(좌우 넘기기 · 두 손가락 확대 · 두 번 눌러 확대) 본다.
 * 나눠 맡는 일:
 *   · app.js(「O-0987」 블록) — 옷 목록 · 지금 옷 · 「이 옷 입기」(옷장 칸을 누를 때와 같은 함수 kwWear)를 넘겨준다. 들어가는 단추 둘(옷장 칸 「사진」 · 「지금 모습」의 「사진 보기」)도 거기 있다.
 *   · k-character.js(KChar.gallery · KChar.assets.progress) — 무슨 그림이 있나(목록) · 받기 · 선명한 사진(hq) · 받는 진행(막대 + 퍼센트 · 멈춤 · 실패).
 *   · 이 파일 — 화면만 그린다. 옷을 바꾸지 않는다(「이 옷 입기」만 app.js 의 함수를 부른다).
 * 화면: 꾸미기 위에 덮는 한 장(z-index 850 — 패션쇼와 같은 층). 폰 폭(700 미만)은 「격자 → 한 장 크게 보기」, 폭 700 이상(폴드 펼침 · PC)은 왼쪽 격자 + 오른쪽 큰 사진.
 *   접고 펼칠 때 · 이전/다음 옷으로 넘길 때 보던 사진 종류(같은 이름표)를 유지한다. 폰 뒤로 가기 = 확대 풀기 → 줄 다시 보이기 → 격자로 → 닫기(app.js goBack).
 *   꾸미기 화면이 닫히면(녹음 띠 · 바로가기 · 알림으로 다른 화면에 갈 때) 스스로 닫힌다.
 * 크게 보기: 한 번 누름 = 줄 숨김/보임(두 번째 누름을 280ms 기다린다) · 두 번 누름 = 2.5배 확대 · 두 손가락 = 최대 5배 · 확대 중 끌기 = 옮기기(넘기기는 잠긴다) — 사진첩(album.js)과 같은 규칙(그 파일은 고치지 않았다).
 *   선명한 사진(files.hq)이 있는 사진은 보통 사진을 먼저 보이고, 한 장을 받아 디코딩이 끝난 뒤 바꿔 보인다(받는 동안 작은 「선명하게」 표시).
 * 영상: 눌렀을 때만 받는다(소리 없음 · 반복 없음 · 끝나면 첫 장면 그림). 격자의 영상 칸을 누르면 받고 곧 튼다 · 넘기다 만난 영상은 ▶ 를 눌러야 받는다.
 * 움직임: 열기 250ms · 넘기기 180ms · 확대 180ms. 움직임 줄이기(KChar.motionOn 꺼짐 · 폰 설정)면 전부 0.12초 서서히 나타남으로 대신한다.
 * 스위치(app.js): KW_GALLERY 'off' 면 init 이 불리지 않는다 = 단추도 화면도 없다.
 */
(function () {
  'use strict';
  var api = null, root = null, el = {}, built = false, mo = null;
  var S = { open: false, id: '', items: [], idx: 0, mode: 'grid', imm: false, wide: false, wearing: false, ensureFor: '', hqFor: '', vidFor: '', playing: false };
  var MAX_ZOOM = 5, DBL_ZOOM = 2.5, TAP_MS = 320, IMM_WAIT = 280;
  var Z = { s: 1, x: 0, y: 0 }, pts = {}, pinch = null, pan = null, swipe = null, lastTap = { t: 0, x: 0, y: 0 }, tapT = 0, tickT = 0, hqTok = 0, vidTok = 0, shown = '';

  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function calm() {                                    // 움직임 줄이기: 케이 얼굴 움직이기 끔 · 절전 · 폰 「움직임 줄이기」(KMotion · KFShow 와 같은 기준)
    try {
      if (window.KChar && KChar.motionOn && !KChar.motionOn()) return true;
      return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) { return true; }
  }
  function an(n, kf, o) { if (!n || !n.animate) return null; try { return n.animate(kf, o); } catch (e) { return null; } }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function K() { return window.KChar; }
  function G() { return K().gallery; }
  function A() { return K().assets; }
  var GL = {
    back: '<path d="M15 5l-7 7 7 7" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
    x: '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" fill="none"/>',
    prev: '<path d="M14 6l-6 6 6 6" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
    next: '<path d="M10 6l6 6-6 6" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
    play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor"/>',
    redo: '<path d="M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" fill="none"/>'
  };
  function glyph(n, cls) { return '<svg viewBox="0 0 24 24" aria-hidden="true"' + (cls ? ' class="' + cls + '"' : '') + '>' + GL[n] + '</svg>'; }

  /* ---------------- 확대 계산(사진첩 album.js 와 같은 식 — 이미지 중심 기준 좌표. 점 (cx,cy)가 제자리에 있도록) ---------------- */
  function panLimit(s, w, h) { return { x: Math.max(0, (s - 1) * w / 2), y: Math.max(0, (s - 1) * h / 2) }; }
  function zoomAt(z, ns, cx, cy, w, h) {
    ns = clamp(ns, 1, MAX_ZOOM);
    var k = ns / z.s, x = cx - (cx - z.x) * k, y = cy - (cy - z.y) * k;
    if (ns <= 1.001) return { s: 1, x: 0, y: 0 };
    var lim = panLimit(ns, w, h);
    return { s: ns, x: clamp(x, -lim.x, lim.x), y: clamp(y, -lim.y, lim.y) };
  }
  function panTo(z, x, y, w, h) { var lim = panLimit(z.s, w, h); return { s: z.s, x: clamp(x, -lim.x, lim.x), y: clamp(y, -lim.y, lim.y) }; }
  function toggleZoom(z, cx, cy, w, h) { return z.s > 1.02 ? { s: 1, x: 0, y: 0 } : zoomAt(z, DBL_ZOOM, cx, cy, w, h); }
  // 이웃 옷으로 넘길 때 보던 사진 종류를 찾는다: 같은 이름표(key) → 같은 묶음의 첫 장 → 처음
  function pickKeep(items, key, group) {
    var i; for (i = 0; i < items.length; i++) if (items[i].key === key) return i;
    for (i = 0; i < items.length; i++) if (items[i].group === group) return i;
    return 0;
  }

  /* ---------------- 화면 틀(처음 열 때 한 번) ---------------- */
  function build() {
    if (built) return true;
    if (!document.body) return false;
    root = document.createElement('section');
    root.id = 'kGallery'; root.className = 'kgx'; root.tabIndex = -1;
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', '케이 옷 사진 보기');
    function wearBtn(cls) { return '<button type="button" class="kgx-wear ' + cls + '" data-g="wear" data-st="idle"><span class="kgx-wf"></span><span class="kgx-wl">이 옷 입기</span></button>'; }
    function oBtn(d, label) { return '<button type="button" class="kgx-ob" data-g="' + d + '"><span>' + (d === 'po' ? glyph('prev') + label : label + glyph('next')) + '</span></button>'; }
    root.innerHTML =
      '<div class="kgx-top">' +
        '<button type="button" class="kgx-ib kgx-back" data-g="back" aria-label="뒤로"><span class="kgx-bk">' + glyph('back') + '</span><span class="kgx-xx">' + glyph('x') + '</span></button>' +
        '<div class="kgx-title"><b class="kgx-name"></b><small class="kgx-sub"></small></div>' +
        '<div class="kgx-wctl">' + oBtn('po', '이전 옷') + oBtn('no', '다음 옷') + wearBtn('kgx-w-top') + '</div>' +
      '</div>' +
      '<div class="kgx-prog" hidden role="status" aria-live="polite"><span class="kgx-pt"></span><b class="kgx-pn"></b><span class="kgx-bar"><i></i></span><button type="button" class="kgx-pr" data-g="retry">' + glyph('redo') + '다시 받기</button></div>' +
      '<div class="kgx-body">' +
        '<div class="kgx-list"><div class="kgx-grid-wrap"></div></div>' +
        '<div class="kgx-stage">' +
          '<div class="kgx-vp photo"><div class="kgx-zoom"><img class="kgx-img" alt="" decoding="async" draggable="false"></div><video class="kgx-vid" muted playsinline webkit-playsinline preload="auto" disablepictureinpicture></video>' +
            '<button type="button" class="kgx-play" data-g="play" aria-label="영상 보기">' + glyph('play') + '</button>' +
            '<div class="kgx-st" hidden role="status"><span class="kgx-sp"></span><span class="kgx-stt"></span><b class="kgx-stn"></b><button type="button" class="kgx-str" data-g="retry1">' + glyph('redo') + '다시 받기</button></div>' +
            '<span class="kgx-hq" hidden><span class="kgx-sp"></span>선명하게</span></div>' +
          '<button type="button" class="kgx-arr kgx-ap" data-g="pp" aria-label="앞 사진">' + glyph('prev') + '</button>' +
          '<button type="button" class="kgx-arr kgx-an" data-g="pn" aria-label="다음 사진">' + glyph('next') + '</button>' +
          '<div class="kgx-cap"><b></b><small></small></div>' +
        '</div>' +
      '</div>' +
      '<div class="kgx-bot">' + oBtn('po', '이전 옷') + wearBtn('kgx-w-bot') + oBtn('no', '다음 옷') + '</div>';
    document.body.appendChild(root);
    el.top = root.querySelector('.kgx-top'); el.name = root.querySelector('.kgx-name'); el.sub = root.querySelector('.kgx-sub');
    el.prog = root.querySelector('.kgx-prog'); el.pt = root.querySelector('.kgx-pt'); el.pn = root.querySelector('.kgx-pn'); el.pbar = root.querySelector('.kgx-prog .kgx-bar i'); el.pr = root.querySelector('.kgx-pr');
    el.list = root.querySelector('.kgx-list'); el.grid = root.querySelector('.kgx-grid-wrap'); el.stage = root.querySelector('.kgx-stage');
    el.vp = root.querySelector('.kgx-vp'); el.zoom = root.querySelector('.kgx-zoom'); el.img = root.querySelector('.kgx-img'); el.vid = root.querySelector('.kgx-vid');
    el.play = root.querySelector('.kgx-play'); el.st = root.querySelector('.kgx-st'); el.stt = root.querySelector('.kgx-stt'); el.stn = root.querySelector('.kgx-stn'); el.str = root.querySelector('.kgx-str'); el.hq = root.querySelector('.kgx-hq');
    el.cap = root.querySelector('.kgx-cap'); el.wears = Array.prototype.slice.call(root.querySelectorAll('.kgx-wear'));
    el.img.addEventListener('load', layoutImg);
    el.vid.addEventListener('ended', function () { stopVideo(true); });
    el.vid.addEventListener('error', function () { stopVideo(true); toast('영상을 틀지 못했습니다'); });
    root.addEventListener('click', onClick);
    root.addEventListener('keydown', onKey);
    wireStage();
    try {
      var mq = window.matchMedia('(min-width:700px)'); S.wide = !!mq.matches;
      var chg = function () { S.wide = !!mq.matches; if (S.open) { applyLayout(); layoutImg(); } };
      if (mq.addEventListener) mq.addEventListener('change', chg); else if (mq.addListener) mq.addListener(chg);
    } catch (e) {}
    window.addEventListener('resize', function () { if (S.open) layoutImg(); });
    try {                                                  // 꾸미기 화면이 닫히면(다른 길로 화면을 떠날 때) 이 화면도 스스로 닫는다
      var wv = document.getElementById('kWardrobeView');
      if (wv && window.MutationObserver) {
        mo = new MutationObserver(function () { if (S.open && wv.style.display === 'none') close(true); });
        mo.observe(wv, { attributes: true, attributeFilter: ['style'] });
      }
    } catch (e) {}
    built = true;
    return true;
  }
  function toast(msg) { try { if (api && api.toast) api.toast(msg); } catch (e) {} }

  /* ---------------- 열기 · 닫기 ---------------- */
  function init(a) {
    api = a || null;
    if (!api) return;
    try { K().onChange(function () { if (S.open) paintLight(); }); } catch (e) {}
  }
  function open(id, opt) {
    if (!api || !window.KChar || !build()) return;
    opt = opt || {};
    var was = S.open;
    S.open = true; S.mode = 'grid'; S.imm = false; S.wearing = false;
    root.classList.add('open'); applyLayout();
    setOutfit(id, false);
    if (!was) {
      var r = opt.from && opt.from.getBoundingClientRect ? opt.from.getBoundingClientRect() : null;
      if (calm()) an(root, [{ opacity: 0 }, { opacity: 1 }], { duration: 120 });
      else {
        if (r) root.style.transformOrigin = Math.round(r.left + r.width / 2) + 'px ' + Math.round(r.top + r.height / 2) + 'px';
        an(root, [{ opacity: 0, transform: 'scale(.9)' }, { opacity: 1, transform: 'none' }], { duration: 250, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
      tickT = setInterval(tick, 500);
    }
    try { root.focus({ preventScroll: true }); } catch (e) {}
  }
  function close(now) {
    if (!S.open) return;
    S.open = false; stopVideo(false); hqTok++; vidTok++; clearTimeout(tapT);
    if (tickT) { clearInterval(tickT); tickT = 0; }
    var done = function () { if (!S.open) { root.classList.remove('open'); root.classList.remove('big'); root.classList.remove('imm'); } };
    if (now || !root.animate) { done(); return; }
    var a = an(root, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: calm() ? 'none' : 'scale(.96)' }], { duration: calm() ? 120 : 180, easing: 'ease-in' });
    if (a) a.onfinish = done; else done();
  }
  function isOpen() { return !!S.open; }
  // 폰 뒤로 가기: 확대 풀기 → (줄이 숨어 있으면) 다시 보이기 → 폰 폭에서 크게 보기면 격자로 → 닫기
  function back() {
    if (!S.open) return false;
    if (Z.s > 1.02) { setZoom({ s: 1, x: 0, y: 0 }, true); return true; }
    if (S.imm) { setImm(false); return true; }
    if (!S.wide && S.mode === 'big') { toGrid(); return true; }
    close(); return true;
  }

  /* ---------------- 옷 · 사진 고르기 ---------------- */
  function curItem() { return S.items[S.idx] || null; }
  function curKey() { var it = curItem(); return it ? it.key : ''; }
  // keep = 이전/다음 옷으로 넘길 때 보던 사진 종류를 유지
  function setOutfit(id, keep) {
    var key = keep ? curKey() : '', grp = keep && curItem() ? curItem().group : '';
    stopVideo(false); hqTok++; vidTok++;
    S.id = id; S.items = G().items(id);
    S.idx = keep ? pickKeep(S.items, key, grp) : 0;
    S.wearing = false;
    resetZoom(false);
    startEnsure(false);                                    // 먼저 받기를 시작해 둔다(큰 자리가 「받지 못했습니다」를 잘못 그리지 않게)
    buildGrid(); paintHead(); showItem(false); paintLight();
    prepare16(id);
  }
  // O-1298 추가 자세 16장의 목록(드라이브)은 늦게 올 수 있다: 오면 칸 16개를 맨 아래에 더하고(위 칸은 밀리지 않는다) 받기를 이어 한다. 못 받으면 아무 일도 없다.
  function prepare16(id) {
    if (!G().prepare) return;
    G().prepare(id).then(function (changed) {
      if (!changed || !S.open || S.id !== id) return;
      var key = curKey(), grp = curItem() ? curItem().group : '';
      S.items = G().items(id); S.idx = pickKeep(S.items, key, grp);
      buildGrid(); showItemSoft(); paintCap(); startEnsure(false);      // paintCap: 큰 사진 아래 「n/전체」 숫자도 새 개수로
    }, function () {});
  }
  function outfitName() { var o = outfitById(S.id); return o ? o.name : ''; }
  function outfitById(id) { var l = K().outfits(), i; for (i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; }
  function neighbor(d) {
    var l = api.list(), i; for (i = 0; i < l.length; i++) if (l[i].id === S.id) break;
    if (!l.length) return '';
    return l[(i + d + l.length) % l.length].id;
  }
  function changeOutfit(d) {
    var id = neighbor(d); if (!id || id === S.id) return;
    setOutfit(id, true);
    if (!calm() && el.stage.animate) an(el.stage, [{ opacity: .35 }, { opacity: 1 }], { duration: 180 });
  }
  function startEnsure(force) {
    var id = S.id;
    S.ensureFor = id;
    G().ensure(id, function () { if (S.open && S.id === id) { updateTiles(); showItemSoft(); } }).then(function () {
      if (S.open && S.id === id) { updateTiles(); showItemSoft(); paintLight(); }
    });
    paintLight();
  }

  /* ---------------- 격자 ---------------- */
  var GROUPS = [['expr', '표정'], ['body', '전신·자세'], ['vid', '영상'], ['p16', '']];      // O-1298: 추가 자세 16장은 영상 칸 뒤에 이어 붙는다(제목 글자·구분선 없음)
  function groupOf(it) { return (it.group === 'pose' || it.group === 'body') ? 'body' : it.group; }
  function buildGrid() {
    var h = '', gi, i, items = S.items;
    for (gi = 0; gi < GROUPS.length; gi++) {
      var part = '';
      for (i = 0; i < items.length; i++) if (groupOf(items[i]) === GROUPS[gi][0]) {
        var it = items[i];
        part += '<button type="button" class="kgx-t ' + it.group + '" data-gi="' + i + '" aria-label="' + esc(it.label) + (it.kind === 'vid' ? ' 영상' : '') + '"><img alt="" decoding="async" draggable="false">' +
          (it.kind === 'vid' ? '<span class="kgx-tp">' + glyph('play') + '</span>' : '') + '<span class="kgx-tf">' + glyph('redo') + '</span><span class="kgx-tl">' + esc(it.label) + '</span></button>';
      }
      if (part) h += (GROUPS[gi][1] ? '<div class="kgx-gh">' + GROUPS[gi][1] + '</div>' : '') + '<div class="kgx-grid g-' + GROUPS[gi][0] + '">' + part + '</div>';
    }
    el.grid.innerHTML = h || '<div class="kgx-empty">사진이 없습니다</div>';
    el.tiles = el.grid.querySelectorAll('.kgx-t');
    updateTiles();
  }
  function firstPhotoUrl() {
    for (var i = 0; i < S.items.length; i++) if (S.items[i].kind === 'img') { var u = G().url(S.id, S.items[i].ref); if (u) return u; }
    return '';
  }
  function updateTiles() {
    if (!el.tiles) return;
    var gj = A().progress ? A().progress('gal:' + S.id) : { state: 'none' }, fail = gj.state === 'fail';
    Array.prototype.forEach.call(el.tiles, function (t) {
      var i = +t.getAttribute('data-gi'), it = S.items[i]; if (!it) return;
      var u = it.kind === 'vid' ? (G().url(S.id, it.poster) || firstPhotoUrl()) : G().url(S.id, it.ref);
      var im = t.firstChild;
      if (u) { if (im.getAttribute('src') !== u) { if (it.p16) { t.style.background = ''; im.onload = function () { tint16(t, im); }; } im.setAttribute('src', u); } t.classList.remove('wait'); t.classList.remove('fail'); }
      else { if (im.hasAttribute('src')) im.removeAttribute('src'); if (it.p16) t.style.background = ''; t.classList.toggle('fail', fail); t.classList.toggle('wait', !fail && it.kind === 'img'); }
      t.classList.toggle('sel', i === S.idx);
    });
  }

  // O-1298: 추가 자세 작은 판은 세로로 길어 네모 칸 양옆이 빈다. 그 빈 곳을 그림마다 왼쪽 · 오른쪽 가장자리의 실제 배경색(위→아래)으로 칠해 세로 띠가 안 보이게 한다.
  //   아래 20% 는 팔 · 옷이 가장자리에 닿을 수 있어 80% 높이의 색을 그대로 잇는다. 못 읽으면 CSS 기본색.
  function tint16(t, im) {
    try {
      var w = im.naturalWidth, h = im.naturalHeight, N = 10; if (!w || !h) return;
      var c = document.createElement('canvas'); c.width = 2; c.height = N;
      var x = c.getContext('2d');
      x.drawImage(im, 0, 0, 2, h * .8, 0, 0, 1, N); x.drawImage(im, w - 2, 0, 2, h * .8, 1, 0, 1, N);
      var d = x.getImageData(0, 0, 2, N).data;
      function grad(col) {
        var st = [], i, k;
        for (i = 0; i < N; i++) { k = (i * 2 + col) * 4; st.push('rgb(' + d[k] + ',' + d[k + 1] + ',' + d[k + 2] + ') ' + (((i + .5) / N) * 80).toFixed(1) + '%'); }
        return 'linear-gradient(180deg,' + st.join(',') + ')';
      }
      t.style.background = grad(0) + ' left top / 51% 100% no-repeat, ' + grad(1) + ' right top / 51% 100% no-repeat';
    } catch (e) {}
  }

  /* ---------------- 큰 사진 ---------------- */
  function posterUrl(it) { return (it.kind === 'vid') ? (G().url(S.id, it.poster) || firstPhotoUrl()) : ''; }
  function layoutImg() {
    var im = el.img, vp = el.vp; if (!im || !vp || !im.naturalWidth) return;
    var cw = vp.clientWidth, ch = vp.clientHeight; if (!cw || !ch) return;
    var f = Math.min(cw / im.naturalWidth, ch / im.naturalHeight), w = Math.round(im.naturalWidth * f), h = Math.round(im.naturalHeight * f);
    el.zoom.style.width = w + 'px'; el.zoom.style.height = h + 'px';
  }
  function setImgSrc(src) {
    if (el.img.getAttribute('src') === src) { layoutImg(); return; }
    el.img.setAttribute('src', src);
    if (el.img.complete && el.img.naturalWidth) layoutImg();
  }
  function showItemSoft() { var it = curItem(); if (!it) return; var key = it.key + '|' + ((it.kind === 'img' ? G().url(S.id, it.ref) : posterUrl(it)) ? 1 : 0); if (key !== shown && !S.playing) showItem(false); }
  // 지금 고른 사진 · 영상을 큰 자리에 그린다. 눌러서 온 영상은 곧 틀 수 있게(autoPlay)
  function showItem(autoPlay) {
    var it = curItem(); hqTok++;
    el.vp.classList.remove('photo'); el.vp.classList.remove('pose'); el.vp.classList.remove('vid');
    if (!it) { shown = ''; el.vp.classList.add('photo'); el.img.removeAttribute('src'); paintCap(); paintStage(); return; }
    el.vp.classList.add(it.kind === 'vid' ? 'vid' : (it.group === 'pose' ? 'pose' : 'photo'));
    resetZoom(false);
    if (it.kind === 'img') {
      var u = G().url(S.id, it.ref), hu = it.hq ? G().hqUrl(it) : '';
      shown = it.key + '|' + (u ? 1 : 0);
      el.hq.hidden = true;
      if (hu) { setImgSrc(hu); if (bigNow()) prefetchHq(); }
      else if (u) { setImgSrc(u); if (it.hq && bigNow()) startHq(it); }      // O-0987 수정: 선명한 사진은 크게 볼 때(폰 큰 사진 · 펼친 폭의 오른쪽 한 장)만 받는다 — 격자만 열어 둔 동안은 받지 않는다
      else { el.img.removeAttribute('src'); if (el.stage) layoutImg(); }
    } else {
      var pu = posterUrl(it);
      shown = it.key + '|' + (pu ? 1 : 0);
      el.hq.hidden = true;
      if (pu) setImgSrc(pu); else el.img.removeAttribute('src');
      if (autoPlay) playVideo();
    }
    paintCap(); paintStage(); updateTiles();
  }
  // 선명한 사진: 받아서 디코딩이 끝난 뒤에 바꾼다(받는 동안 작은 「선명하게」 표시). 못 받으면 보통 사진 그대로 — 조용히.
  function bigNow() { return S.wide || S.mode === 'big'; }
  function startHq(it) {
    var tok = hqTok; el.hq.hidden = false;
    G().fetch(it, 'hq').then(function (ok) {
      if (tok !== hqTok || !S.open) return;
      var hu = ok ? G().hqUrl(it) : '';
      if (!hu) { el.hq.hidden = true; return; }
      var im = new Image(); im.src = hu;
      var go = function () { if (tok !== hqTok || !S.open) return; setImgSrc(hu); el.hq.hidden = true; prefetchHq(); };
      if (im.decode) im.decode().then(go, go); else im.onload = go;
    });
  }
  function prefetchHq() {                                      // 이웃 한 장씩만 미리(선명한 사진) — 받는 일이 겹치지 않게 한 장 끝나면 다음
    var tok = hqTok, n = [S.idx + 1, S.idx - 1];
    n.reduce(function (pr, i) {
      return pr.then(function () {
        var it = S.items[i]; if (tok !== hqTok || !it || !it.hq || G().hqUrl(it)) return;
        return G().fetch(it, 'hq');
      });
    }, Promise.resolve());
  }
  function paintCap() {
    var it = curItem(), n = S.items.length, t = it ? (it.label + ' · ' + (S.idx + 1) + '/' + n) : '';
    el.cap.firstChild.textContent = it ? it.label : ''; el.cap.lastChild.textContent = it ? (S.idx + 1) + '/' + n : '';
    el.sub.textContent = (S.mode === 'big' && !S.wide) ? t : (outfitById(S.id) && outfitById(S.id).category || '');
    el.stage.classList.toggle('first', S.idx <= 0); el.stage.classList.toggle('last', S.idx >= n - 1);
  }
  function pick(i, fromGrid) {
    if (i < 0 || i >= S.items.length) return;
    var it = S.items[i], wasBig = S.mode === 'big';
    S.idx = i; stopVideo(false);
    if (fromGrid && !S.wide) { S.mode = 'big'; applyLayout(); if (!wasBig) an(el.stage, calm() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'scale(.94)' }, { opacity: 1, transform: 'none' }], { duration: calm() ? 120 : 200, easing: 'cubic-bezier(.2,.8,.2,1)' }); }
    else if (fromGrid) S.mode = 'big';
    showItem(fromGrid && it.kind === 'vid');
    paintHead();
  }
  function toGrid() { S.mode = 'grid'; setImm(false); stopVideo(false); resetZoom(false); applyLayout(); paintHead(); if (!calm()) an(el.list, [{ opacity: .3 }, { opacity: 1 }], { duration: 160 }); }
  // 옆 사진으로(d = ±1). 끝이면 살짝 되튄다. 확대 중에는 넘기지 않는다
  function go(d, dx) {
    var n = S.idx + d;
    if (Z.s > 1.02) return;
    if (n < 0 || n >= S.items.length) { if (!calm()) an(el.zoom, [{ transform: 'translateX(' + (dx || 0) + 'px)' }, { transform: 'translateX(' + (-d * 14) + 'px)' }, { transform: 'translateX(0)' }], { duration: 180 }); return; }
    var w = el.zoom, W = el.vp.clientWidth || 300;
    var swap = function () { if (!S.open) return; S.idx = n; stopVideo(false); showItem(false); paintHead(); an(w, calm() ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'translateX(' + (d * W * .25) + 'px)', opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }], { duration: calm() ? 120 : 100, easing: 'ease-out' }); };
    if (calm()) { swap(); return; }
    var a = an(w, [{ transform: 'translateX(' + (dx || 0) + 'px)', opacity: 1 }, { transform: 'translateX(' + (-d * W * .25) + 'px)', opacity: 0 }], { duration: 80, easing: 'ease-in' });
    if (a) a.onfinish = swap; else swap();
  }

  /* ---------------- 영상 ---------------- */
  function playVideo() {
    var it = curItem(); if (!it || it.kind !== 'vid') return;
    var tok = ++vidTok, u = G().url(S.id, it.ref);
    if (!u) {                                              // 눌렀을 때 받는다(영상 + 첫 장면)
      S.vidFor = it.key; paintStage();
      G().fetch(it, 'main').then(function (ok) {
        if (tok !== vidTok || !S.open || curKey() !== it.key) return;
        if (ok) { showItem(false); playVideo(); } else paintStage();
      });
      paintStage(); return;
    }
    var v = el.vid; S.playing = true; S.vidFor = '';
    el.vp.classList.add('playing');
    v.muted = true; v.loop = false;
    if (v.getAttribute('src') !== u) { v.setAttribute('src', u); try { v.load(); } catch (e) {} }
    try { v.currentTime = 0; } catch (e) {}
    var p; try { p = v.play(); } catch (e) { stopVideo(true); return; }
    if (p && p.catch) p.catch(function () { stopVideo(true); });
    paintStage();
  }
  function stopVideo(toPoster) {
    var v = el.vid; if (!v) return;
    S.playing = false; if (el.vp) el.vp.classList.remove('playing');
    try { v.pause(); } catch (e) {}
    if (toPoster) { try { v.currentTime = 0; } catch (e) {} }
    if (el.play) paintStage();
  }

  /* ---------------- 머리줄 · 상태 · 진행 ---------------- */
  function applyLayout() {
    root.classList.toggle('wide', !!S.wide);
    root.classList.toggle('big', !S.wide && S.mode === 'big');
    root.classList.toggle('imm', !!S.imm);
  }
  function setImm(on) { S.imm = !!on; root.classList.toggle('imm', S.imm); if (S.open) setTimeout(layoutImg, 40); }
  function paintHead() {
    el.name.textContent = outfitName();
    paintCap();
    root.classList.toggle('big', !S.wide && S.mode === 'big');
    var bk = root.querySelector('.kgx-back'); if (bk) bk.setAttribute('aria-label', (!S.wide && S.mode === 'big') ? '사진 닫기' : '뒤로');
  }
  function wearState() {
    var cur = api.cur();
    if (cur === S.id) return { st: 'on' };
    var w = A().progress ? A().progress('wear:' + S.id) : { state: 'none' };
    if (w.state === 'fail') return { st: 'fail', w: w };
    if (w.state === 'run' || (w.state === 'ok' && S.wearing)) return { st: 'run', w: w };
    return { st: 'idle' };
  }
  function doWear() {
    var ws = wearState(); if (ws.st === 'on' || ws.st === 'run') return;
    S.wearing = true;
    var r = false; try { r = api.wear(S.id); } catch (e) { r = false; }
    if (r !== 'pending') S.wearing = false;
    paintLight();
  }
  // 가장 알릴 일 하나를 머리 밑 줄에: 입히려고 받는 중 · 못 받음 → 사진 받는 중 · 못 받음
  function mainJob() {
    var P = A().progress; if (!P) return null;
    var ws = wearState();
    if (ws.st === 'run' || ws.st === 'fail') return { kind: 'wear', p: ws.w, fail: ws.st === 'fail' };
    var g = P('gal:' + S.id);
    if (g.state === 'run' || g.state === 'fail') return { kind: 'gal', p: g, fail: g.state === 'fail' };
    return null;
  }
  function failMsg() { var why = G().failText ? G().failText() : ''; return '받지 못했습니다' + (why ? ' · ' + why : ''); }
  function paintProg() {
    var j = mainJob();
    if (!j) { if (!el.prog.hidden) { el.prog.hidden = true; } return; }
    el.prog.hidden = false;
    el.prog.classList.toggle('fail', j.fail); el.prog.classList.toggle('slow', !j.fail && j.p.slow);
    el.pt.textContent = j.fail ? failMsg() : (j.p.slow ? '연결이 느립니다. 계속 받고 있습니다' : (j.kind === 'wear' ? '옷 받는 중' : '사진 받는 중'));
    el.pn.textContent = j.fail ? '' : j.p.pct + '%';
    el.pbar.style.width = (j.fail ? 0 : j.p.pct) + '%';
    el.pbar.parentNode.style.display = j.fail ? 'none' : '';
    el.pr.hidden = !j.fail;
    el.pr.setAttribute('data-g', j.kind === 'wear' ? 'retryw' : 'retry');
  }
  function paintWear() {
    var ws = wearState(), lab = '이 옷 입기', st = ws.st, pct = 0;
    if (st === 'on') lab = '입는 중';
    else if (st === 'run') { pct = ws.w.pct; lab = ws.w.slow ? '느립니다 · ' + pct + '%' : '받는 중 ' + pct + '%'; }
    else if (st === 'fail') lab = '받지 못함 · 다시 받기';
    el.wears.forEach(function (b) {
      b.setAttribute('data-st', st); b.querySelector('.kgx-wl').textContent = lab; b.querySelector('.kgx-wf').style.width = (st === 'run' ? pct : 0) + '%';
      b.disabled = (st === 'on' || st === 'run'); b.setAttribute('aria-busy', st === 'run' ? 'true' : 'false');
    });
  }
  // 큰 자리의 상태(영상 ▶ · 받는 중 · 못 받음)
  function paintStage() {
    var it = curItem(), P = A().progress, st = el.st, ready, j = null, fail = false, msg = '', pct = 0;
    el.play.hidden = true; st.hidden = true;
    if (!it) return;
    if (it.kind === 'vid') {
      ready = !!G().url(S.id, it.ref);
      if (S.playing) return;
      var key = G().oneKey(it, 'main'), p1 = (key && P) ? P(key) : { state: 'none' };
      if (p1.state === 'run') { j = p1; msg = p1.slow ? '연결이 느립니다. 계속 받고 있습니다' : '영상 받는 중'; pct = p1.pct; }
      else if (p1.state === 'fail' && !ready) { fail = true; msg = failMsg(); }
      else el.play.hidden = false;
    } else {
      ready = !!G().url(S.id, it.ref);
      if (ready) return;
      var g = P ? P('gal:' + S.id) : { state: 'none' }, key2 = G().oneKey(it, 'main'), p2 = (key2 && P) ? P(key2) : { state: 'none' };
      if (p2.state === 'run') { j = p2; } else if (g.state === 'run') { j = g; }
      if (j) { msg = j.slow ? '연결이 느립니다. 계속 받고 있습니다' : '사진 받는 중'; pct = j.pct; }
      else if (g.state === 'fail' || p2.state === 'fail') { fail = true; msg = failMsg(); }
    }
    if (!j && !fail) return;
    st.hidden = false; st.classList.toggle('fail', fail);
    el.stt.textContent = msg; el.stn.textContent = fail ? '' : pct + '%'; el.str.hidden = !fail;
  }
  function paintLight() { if (!S.open) return; paintWear(); paintProg(); updateTiles(); paintStage(); showItemSoft(); }
  function tick() { if (!S.open) return; paintLight(); }

  /* ---------------- 입력 ---------------- */
  function onClick(ev) {
    var t = ev.target; if (!t.closest) return;
    var b = t.closest('[data-g],[data-gi]'); if (!b || !root.contains(b)) return;
    if (b.hasAttribute('data-gi')) { pick(+b.getAttribute('data-gi'), true); return; }
    var g = b.getAttribute('data-g');
    if (g === 'back') { if (!S.wide && S.mode === 'big') toGrid(); else close(); }
    else if (g === 'po') changeOutfit(-1);
    else if (g === 'no') changeOutfit(1);
    else if (g === 'pp') go(-1, 0);
    else if (g === 'pn') go(1, 0);
    else if (g === 'wear') doWear();
    else if (g === 'retryw') { S.wearing = true; try { api.wear(S.id); } catch (e) {} paintLight(); }
    else if (g === 'retry') { startEnsure(true); }
    else if (g === 'retry1') { var it = curItem(); if (!it) return; if (it.kind === 'vid') playVideo(); else { G().fetch(it, 'main').then(function () { if (S.open) { showItem(false); paintLight(); } }); paintStage(); } }
    else if (g === 'play') { playVideo(); }
  }
  function onKey(ev) {
    if (!S.open) return;
    var k = ev.key;
    if (k === 'Escape') { ev.preventDefault(); back(); }
    else if (k === 'ArrowLeft') { ev.preventDefault(); go(-1, 0); }
    else if (k === 'ArrowRight') { ev.preventDefault(); go(1, 0); }
  }
  function isImg() { var it = curItem(); return !!it && it.kind === 'img'; }
  function sz() { return { w: el.zoom.offsetWidth || 1, h: el.zoom.offsetHeight || 1 }; }
  function applyZoom(anim) {
    el.zoom.style.transition = (anim && !calm()) ? 'transform .18s ease-out' : 'none';
    el.zoom.style.transform = 'translate(' + Z.x + 'px,' + Z.y + 'px) scale(' + Z.s + ')';
    root.classList.toggle('zoomed', Z.s > 1.02);
  }
  function resetZoom(anim) { Z = { s: 1, x: 0, y: 0 }; applyZoom(anim); }
  function setZoom(z, anim) { Z = z; applyZoom(anim); }
  function relPoint(e) { var r = el.vp.getBoundingClientRect(); return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 }; }
  function ptCount() { return Object.keys(pts).length; }
  function ptDist() { var k = Object.keys(pts); if (k.length < 2) return 0; var a = pts[k[0]], b = pts[k[1]]; return Math.hypot(a.x - b.x, a.y - b.y); }
  function ptMid() { var k = Object.keys(pts), a = pts[k[0]], b = pts[k[1]]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  // 한 번 누름 = 줄 숨김/보임(두 번째 누름이 오는지 IMM_WAIT 동안 기다린다 — 두 번이면 확대가 이긴다) · 두 번 누름 = 확대/원래대로
  function tapEnd(e) {
    var p = relPoint(e), now = Date.now();
    if (isImg() && now - lastTap.t < TAP_MS && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 40) {
      clearTimeout(tapT); lastTap.t = 0; var s = sz(); setZoom(toggleZoom(Z, p.x, p.y, s.w, s.h), true);
    } else {
      lastTap = { t: now, x: p.x, y: p.y };
      clearTimeout(tapT); tapT = setTimeout(function () { if (S.open) setImm(!S.imm); }, IMM_WAIT);
    }
  }
  function wireStage() {
    var st = el.vp;
    st.addEventListener('pointerdown', function (e) {
      if (e.target.closest && e.target.closest('button')) return;
      try { st.setPointerCapture(e.pointerId); } catch (x) {}
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      var n = ptCount();
      if (n === 2) { pinch = isImg() ? { d: ptDist(), s: Z.s } : null; swipe = null; pan = null; applyZoom(false); }
      else if (n === 1) { if (Z.s > 1.02) pan = { x: e.clientX, y: e.clientY, ox: Z.x, oy: Z.y }; else swipe = { x: e.clientX, dx: 0 }; }
    });
    st.addEventListener('pointermove', function (e) {
      if (!pts[e.pointerId]) return; pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      var s = sz();
      if (ptCount() >= 2 && pinch && pinch.d) {
        var m = ptMid(), r = st.getBoundingClientRect();
        setZoom(zoomAt({ s: Z.s, x: Z.x, y: Z.y }, pinch.s * ptDist() / pinch.d, m.x - r.left - r.width / 2, m.y - r.top - r.height / 2, s.w, s.h), false);
      } else if (pan) { setZoom(panTo(Z, pan.ox + (e.clientX - pan.x), pan.oy + (e.clientY - pan.y), s.w, s.h), false); }
      else if (swipe && ptCount() === 1) {                // 넘기는 중: 사진이 손가락을 따라온다(조금 저항)
        swipe.dx = e.clientX - swipe.x;
        if (Math.abs(swipe.dx) > 8) { el.zoom.style.transition = 'none'; el.zoom.style.transform = 'translateX(' + Math.round(swipe.dx * .85) + 'px)'; }
      }
    });
    function end(e) {
      if (!pts[e.pointerId]) return; delete pts[e.pointerId];
      var n = ptCount(); if (n < 2) pinch = null;
      if (n === 0) {
        var sw = swipe, pn = pan; swipe = null; pan = null;
        if (sw) {
          var dx = e.clientX - sw.x;
          if (Math.abs(dx) > 60 && Z.s <= 1.02) go(dx < 0 ? 1 : -1, Math.round(dx * .85));
          else { if (Math.abs(dx) < 8) tapEnd(e); applyZoom(true); }                  // 놓았다 — 모자라면 제자리로 스프링 복귀 · 거의 안 움직였으면 누름
        } else if (pn && Math.abs(e.clientX - pn.x) < 8 && Math.abs(e.clientY - pn.y) < 8) tapEnd(e);
        if (Z.s <= 1.02 && (Z.x || Z.y)) resetZoom(true);
      }
    }
    st.addEventListener('pointerup', end); st.addEventListener('pointercancel', end);
    st.addEventListener('wheel', function (e) {
      e.preventDefault(); if (!isImg()) return;
      var p = relPoint(e), s = sz(); setZoom(zoomAt(Z, Z.s * (e.deltaY < 0 ? 1.2 : 1 / 1.2), p.x, p.y, s.w, s.h), false);
    }, { passive: false });
  }

  window.KGallery = {
    init: init, open: open, close: function () { close(); }, back: back, isOpen: isOpen,
    // 시험 · 확인용(계산만 — 화면을 바꾸지 않는다)
    math: { zoomAt: zoomAt, panTo: panTo, toggleZoom: toggleZoom, pickKeep: pickKeep, MAX_ZOOM: MAX_ZOOM, DBL_ZOOM: DBL_ZOOM },
    state: function () { return { id: S.id, idx: S.idx, mode: S.mode, imm: S.imm, wide: S.wide, z: { s: Z.s, x: Z.x, y: Z.y }, n: S.items.length, key: curKey() }; }
  };
})();
