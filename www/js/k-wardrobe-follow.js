/* k-wardrobe-follow.js — (O-0471) 케이 꾸미기: 옷 목록을 아래로 내려도 「지금 모습」(상반신 + 전신)이 따라온다.
 *
 * 왜: 옷이 20벌로 늘어 목록이 길다. 입힐 때마다 맨 위로 올려 확인하지 않아도, 누른 자리에서 바뀐 모습이 보이게 한다.
 * 어떻게(시안 세 가지 가운데 확정한 「가안」):
 *   「옷」 탭에서 화면을 내리면 위 사진(#kwHero)이 줄어들며 [뒤로] 줄 밑에 붙는다. 맨 위로 올리면 원래 크기로 돌아온다.
 *   새 사진 칸을 만들지 않고 그 사진 그 자체를 붙인다 → 갈아입는 효과(KMotion.outfitSwap) · 전신 인사(O-0464)가 붙은 자리에서 그대로 돈다.
 *   넓은 화면(폭 700 이상 = 홈이 2단이 되는 폭과 같다)은 왼쪽에 사진을 붙여 두고 오른쪽에서 고른다(opt.wide — 따로 끌 수 있다).
 *   「설정」 탭은 예전 짜임 그대로. 다만 올렸을 때 사진이 [뒤로] 줄 뒤로 비치던 것은 서서히 사라지게 한다(opt.setFade).
 *
 * 줄어드는 움직임은 누가 돌리나 — 폰에서 떨리지 않게:
 *   스크롤은 폰이 따로(화면 합성 쪽에서) 돌리고 스크립트는 그 뒤를 한 박자 늦게 따라간다. 스크롤마다 스크립트가 크기를 고치면 빠르게 튕겨 내릴 때 사진 아래 끝이 떨릴 수 있다.
 *   그래서 줄어듦 · 옅어짐은 CSS 「스크롤에 붙여 도는 움직임」(animation-timeline: scroll())에 맡긴다 — 스크롤과 같은 곳에서 돌아 늦지 않는다.
 *   스크립트는 「어디서부터 어디까지 줄어드는지」(--kwf-a · --kwf-b)와 크기 값만 적어 두고, 스크롤 중에는 문턱을 넘을 때 표시(html.kwf-docked) 하나만 붙였다 뗀다.
 *   그 CSS 가 없는 옛 웹뷰 · 폰 「움직임 줄이기」(앱이 CSS 움직임을 모두 끈다)에서만 예전처럼 스크립트가 스크롤마다 한 번(requestAnimationFrame) 값을 적는다.
 *   안전망: CSS 가 「된다」고 했는데 실제로는 돌지 않는 웹뷰가 있을 수 있다(그러면 사진이 큰 채로 붙어 목록을 덮는다). 그래서 사진이 줄어들기 시작한 뒤
 *     실제 높이를 한 번 재서(자리가 바뀔 때마다 한 번 — 스크롤마다 재지 않는다) 기대한 높이가 아니면 그 자리에서 스크립트 방식으로 넘어간다.
 *
 * app.js 가 부르는 곳은 init 한 번뿐이다 — 화면이 열리고 닫히는 것 · 탭 · 옷 바뀜 · 녹음 띠 · 글자 크기는 여기서 지켜본다(MutationObserver).
 *   다만 지켜보는 것은 한 박자 늦다(그 일을 한 스크립트가 끝난 뒤에 알려 온다). 꾸미기를 여닫을 때의 「옮겨 가는 한 장」(KMotion.wardrobeOpen · wardrobeClose)은
 *   그 전에 도착 자리를 재므로, 그 두 함수가 불릴 때만은 먼저 배치를 맞춰 놓는다(넓은 화면에서 한 장이 옛 한 단 자리로 내려앉았다가 옮겨 가지 않게).
 * 스위치(app.js): KW_FOLLOW 'off' 면 init 이 아무것도 만들지 않는다 = 이 파일이 없는 것과 같다.
 * (O-0987) KW_WAIT_PROGRESS 'on'(opt.prog): 서버 옷을 눌러 받는 동안 「받는 중」 글자만 보이다가 30초 뒤 말없이 사라지던 것을 고친다 —
 *   누른 칸에 막대 + 퍼센트, 화면 아래 알림(#kwWaitPill)에 같은 진행 · 15초 멈추면 「연결이 느립니다. 계속 받고 있습니다」 · 끝내 못 받으면 「받지 못했습니다 [다시 받기]」.
 *   진행은 KChar.assets.progress('wear:옷id') 를 읽는다(받는 함수는 그대로). 꺼 두면(opt.prog 없음) 예전 「받는 중」 글자 + 30초 뒤 거두기 그대로다.
 */
(function () {
  'use strict';
  var de = document.documentElement;
  var mode = 'off', opt = {}, state = '', built = false, queued = false, wideMQ = null, calmMQ = null, cssOk = false;
  var view, hero, seg, paneOutfit, grid, dock, card, lab, labName, labTip;
  var geoKey = '', aPx = 0, bPx = 1, lastP = -1, lastFade = -1, labKey = '', waitId = '', waitTimer = null;
  var cssSeen = '', cssMiss = 0;                        // CSS 방식이 실제로 도는지 본 자리(geoKey) · 잇달아 어긋난 횟수
  var TIP = '전신 · 눌러 보십시오';
  var prog = false, retryFn = null, pill = null, failId = '', pollT = 0, pillKey = '', progMarked = false;     // O-0987 받기 진행 표시(progMarked = 칸에 진행 · 실패 표시를 붙여 둔 적이 있다)

  function $(id) { return document.getElementById(id); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function shown(el) { return !!el && el.style.display !== 'none'; }
  function calm() { try { return !!(window.KMotion && KMotion.calm && KMotion.calm()); } catch (e) { return false; } }
  function mq(m) { return !!(m && m.matches); }
  function listen(m) { if (m) try { (m.addEventListener ? m.addEventListener('change', req) : m.addListener(req)); } catch (e) {} }

  function build() {
    view = $('kWardrobeView'); hero = $('kwHero');
    if (!view || !hero) return false;
    seg = view.querySelector('.kw-seg'); paneOutfit = $('kwOutfitPane'); grid = $('kwGrid');
    // 줄어든 사진 뒤에 까는 판 + 옷 이름(사진 안의 작은 글자는 줄어들면 읽히지 않으므로 제 크기 글자로 한 번 더). 읽어 주는 프로그램에는 숨긴다(사진 쪽에 같은 이름이 있다)
    dock = document.createElement('div'); dock.className = 'kwf-dock'; dock.setAttribute('aria-hidden', 'true');
    dock.innerHTML = '<div class="kwf-card"><div class="kwf-lab"><small>지금 모습</small><b></b><span class="kwf-tip"></span></div></div>';
    hero.parentNode.insertBefore(dock, hero);
    card = dock.firstChild; lab = card.firstChild; labName = lab.querySelector('b'); labTip = lab.querySelector('.kwf-tip');
    try { wideMQ = window.matchMedia('(min-width:700px)'); calmMQ = window.matchMedia('(prefers-reduced-motion: reduce)'); } catch (e) {}
    listen(wideMQ); listen(calmMQ);
    try { cssOk = !!(window.CSS && CSS.supports && CSS.supports('animation-timeline: scroll()')); } catch (e) { cssOk = false; }
    window.addEventListener('scroll', req, { passive: true });
    window.addEventListener('resize', req, { passive: true });
    if (window.MutationObserver) {
      var mo = new MutationObserver(req);
      mo.observe(view, { attributes: true, attributeFilter: ['style'] });                         // 화면이 열리고 닫힘
      if (paneOutfit) mo.observe(paneOutfit, { attributes: true, attributeFilter: ['style'] });   // 「옷 / 설정」 탭
      mo.observe(hero, { attributes: true, attributeFilter: ['class'] });                         // 전신이 있는 옷 / 없는 옷
      if ($('kwCurName')) mo.observe($('kwCurName'), { childList: true, characterData: true, subtree: true });   // 옷이 바뀜
      if ($('kwFullTip')) mo.observe($('kwFullTip'), { attributes: true, attributeFilter: ['style'] });           // 인사를 틀 수 있는 옷인가
      mo.observe(de, { attributes: true, attributeFilter: ['class', 'data-fs'] });                // 녹음 띠(html.rec-band) · 글자 크기
    }
    // 서버에서 받는 옷을 처음 눌렀을 때: 다 받을 때까지는 입고 있던 옷이 그대로 보인다 → 누른 칸과 판에 「받는 중」을 적어 둔다(app.js 의 누름 처리가 끝난 뒤에 본다)
    if (grid) grid.addEventListener('click', function (ev) {
      if (ev.target && ev.target.closest && ev.target.closest('[data-kgal]')) return;       // O-0987 「사진」 단추는 입는 누름이 아니다(받는 중 표시를 켜지 않는다)
      var it = ev.target && ev.target.closest ? ev.target.closest('[data-outfit]') : null; if (!it) return;
      var id = it.getAttribute('data-outfit'), before = '';
      try { before = window.KChar ? KChar.outfit().id : ''; } catch (e) {}
      setTimeout(function () { try { markWait(id, before); } catch (e) {} }, 0);
    });
    if (prog) {                                              // O-0987 화면 아래 진행 알림(꾸미기 화면 안 — 화면이 닫히면 함께 숨는다)
      pill = document.createElement('div'); pill.id = 'kwWaitPill'; pill.className = 'kwp'; pill.hidden = true;
      pill.setAttribute('role', 'status'); pill.setAttribute('aria-live', 'polite');
      pill.innerHTML = '<div class="kwp-t"><span class="kwp-m"></span><b class="kwp-n"></b></div><span class="kwp-bar"><i></i></span><button type="button" class="kwp-btn" data-kwp="retry" hidden>다시 받기</button>';
      view.appendChild(pill);
      pill.addEventListener('click', function (ev) {
        var b = ev.target && ev.target.closest ? ev.target.closest('[data-kwp="retry"]') : null; if (!b || !failId || !retryFn) return;
        var id = failId, before = '';
        try { before = window.KChar ? KChar.outfit().id : ''; } catch (e) {}
        failId = '';
        try { retryFn(id); } catch (e) {}
        setTimeout(function () { try { markWait(id, before); } catch (e) {} }, 0);
      });
    }
    // 여닫는 효과가 도착 자리를 재기 전에 배치를 먼저 맞춘다(위 설명). 효과 자체는 건드리지 않는다 — 부르기 직전에 sync 한 번만 끼운다
    try {
      ['wardrobeOpen', 'wardrobeClose'].forEach(function (k) {
        var fn = window.KMotion && KMotion[k]; if (typeof fn !== 'function') return;
        KMotion[k] = function () { try { sync(); } catch (e) {} return fn.apply(this, arguments); };
      });
    } catch (e) {}
    built = true;
    return true;
  }
  function req() { if (!queued) { queued = true; requestAnimationFrame(sync); } }

  /* ---------- 서버 옷 「받는 중」 ---------- */
  function outfitById(id) { var l = (window.KChar && KChar.outfits) ? KChar.outfits() : []; for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; }
  function markWait(id, before) {
    if (mode === 'off' || !window.KChar) return;
    var o = outfitById(id), cur = KChar.outfit().id;
    if (!o || !o.pending || cur === id) {                  // 받는 옷이 아니다: 이 누름으로 다른 옷을 입었으면(받던 옷은 접힌다) 표시를 거둔다
      if (waitId && cur !== before) clearWait();
      return;
    }
    waitId = id; failId = '';
    if (waitTimer) clearTimeout(waitTimer);
    if (prog) startPoll();                               // O-0987 진행 표시 켜짐: 30초 뒤 말없이 거두지 않는다 — 다 받아 입히거나, 끝내 못 받으면 「받지 못했습니다」가 뜬다
    else waitTimer = setTimeout(clearWait, 30000);       // 끝내 못 받으면(연결 끊김) 표시를 거둔다 — 옷은 그대로다
    paintWait(); req();
  }
  function clearWait() { waitId = ''; if (waitTimer) { clearTimeout(waitTimer); waitTimer = null; } stopPoll(); paintWait(); req(); }
  function startPoll() { if (!pollT) pollT = setInterval(function () { try { paintWait(); } catch (e) {} }, 600); }
  function stopPoll() { if (pollT) { clearInterval(pollT); pollT = 0; } }
  function paintWait() {
    if (!grid) return;
    Array.prototype.forEach.call(grid.querySelectorAll('.kw-item.kwf-wait'), function (e) { if (e.getAttribute('data-outfit') !== waitId) e.classList.remove('kwf-wait'); });
    if (waitId) { var it = grid.querySelector('[data-outfit="' + waitId.replace(/"/g, '') + '"]'); if (it && !it.classList.contains('kwf-wait')) it.classList.add('kwf-wait'); }
    if (prog) paintProg();
  }
  // O-0987 막대 + 퍼센트 · 멈춤 · 실패. 칸(.kw-item)과 화면 아래 알림(#kwWaitPill)을 같은 값으로 그린다.
  function paintProg() {
    if (!grid || !window.KChar || !KChar.assets || !KChar.assets.progress) return;
    var id = waitId || failId, p = id ? KChar.assets.progress('wear:' + id) : null;
    if (!id && !progMarked && (!pill || pill.hidden)) return;       // 받는 것이 없으면 스크롤마다 아무것도 하지 않는다
    if (waitId && p && p.state === 'fail') { failId = waitId; waitId = ''; if (waitTimer) { clearTimeout(waitTimer); waitTimer = null; } stopPoll(); }   // 끝내 다 못 받았다 → 「받지 못했습니다」
    else if (waitId && p && p.state === 'none') p = null;
    id = waitId || failId;
    var it = id ? grid.querySelector('[data-outfit="' + id.replace(/"/g, '') + '"]') : null;
    Array.prototype.forEach.call(grid.querySelectorAll('.kw-th[data-prog],.kw-item.kwf-fail'), function (e) {      // data-prog 는 칸 안의 사진 틀(.kw-th)에 적는다 — 그 틀의 ::after 가 attr() 로 읽는다
      var own = it && (e === it || e.parentNode === it);
      if (e.classList.contains('kw-th') && (!own || !waitId)) { e.removeAttribute('data-prog'); e.style.removeProperty('--kwp'); }
      if (e.classList.contains('kw-item') && (e !== it || !failId)) e.classList.remove('kwf-fail');
    });
    if (!it) progMarked = false;
    if (!id || !p || (p.state !== 'run' && p.state !== 'fail' && !(p.state === 'ok' && waitId))) { hidePill(); return; }   // 다 받았고 입혀지기만 기다리는 순간(ok)도 100% 로 보인다
    var o = outfitById(id), nm = o ? o.name : '', fail = (p.state === 'fail');
    if (it) {
      var th = it.querySelector('.kw-th'); progMarked = true;
      if (fail) it.classList.add('kwf-fail');
      else if (th) { th.setAttribute('data-prog', String(p.pct)); th.style.setProperty('--kwp', p.pct + '%'); }
    }
    if (!pill) return;
    var why = (fail && KChar.gallery && KChar.gallery.failText) ? KChar.gallery.failText() : '';
    var msg = fail ? ('받지 못했습니다' + (why ? ' · ' + why : '')) : (p.slow ? '연결이 느립니다. 계속 받고 있습니다' : '「' + nm + '」 받는 중');
    var key = [fail ? 'f' : 'r', p.slow ? 's' : '', p.pct, msg].join('|');
    if (key === pillKey && !pill.hidden) return;
    pillKey = key;
    pill.hidden = false; pill.classList.toggle('slow', !!p.slow); pill.classList.toggle('fail', fail);
    pill.querySelector('.kwp-m').textContent = msg;
    pill.querySelector('.kwp-n').textContent = fail ? '' : p.pct + '%';
    pill.querySelector('.kwp-bar').style.display = fail ? 'none' : '';
    pill.querySelector('.kwp-bar i').style.width = p.pct + '%';
    pill.querySelector('.kwp-btn').hidden = !fail;
  }
  function hidePill() { if (pill && !pill.hidden) { pill.hidden = true; pillKey = ''; } }

  function clearInline() {
    ['--kwf-a', '--kwf-b', '--kwf-smin', '--kwf-h', '--kwf-w', '--kwf-s', '--kwf-p', '--kwf-l'].forEach(function (k) { view.style.removeProperty(k); });
    hero.style.opacity = '';
    if (de.classList.contains('kwf-docked')) de.classList.remove('kwf-docked');
    geoKey = ''; lastP = -1; lastFade = -1; labKey = '';
  }
  function apply(st) {
    state = st;
    clearInline();
    de.classList.toggle('kwf-on', !!st);
    de.classList.toggle('kwfm-dock', st === 'dock');
    de.classList.toggle('kwf-wide', st === 'wide');
    if (!st && de.classList.contains('kwf-css')) de.classList.remove('kwf-css');   // 닫히면 표시를 모두 거둔다
    if (st) { setTimeout(req, 400); setTimeout(req, 900); }   // 여는 효과(탭 줄 · 목록이 잠깐 밀려 들어온다)가 끝난 뒤 자리를 한 번 더 잰다
  }
  function sync() {
    queued = false;
    if (!built) return;
    var isOpen = shown(view) && mode !== 'off';
    var tab = (paneOutfit && !shown(paneOutfit)) ? 'set' : 'outfit', ih = window.innerHeight;
    // 넓은 화면 = 왼쪽에 붙여 두기 · 그 밖의 「옷」 탭 = 줄어들며 붙기 · 「설정」 탭 = 예전 짜임(+ 사진 옅어짐) · 화면이 아주 낮으면(가로로 눕힌 폰) 예전 그대로(plain)
    var st = !isOpen ? '' : (opt.wide !== false && mq(wideMQ) && ih >= 420) ? 'wide' : tab === 'set' ? 'set' : ih >= 560 ? 'dock' : 'plain';
    if (st !== state) apply(st);
    if (!st) { if (waitId) clearWait(); return; }
    // CSS 가 돌릴 수 있으면 CSS 에 맡긴다(폰 「움직임 줄이기」에서는 앱이 CSS 움직임을 모두 끄므로 스크립트가 맡는다)
    var useCss = cssOk && opt.css !== false && !mq(calmMQ);
    if (de.classList.contains('kwf-css') !== useCss) { de.classList.toggle('kwf-css', useCss); lastP = -1; }
    paint();
    measure();
  }

  // 옷 이름 · 안내를 판에 옮겨 적는다(값은 app.js 가 그린 것을 그대로 읽는다 — 따로 정하지 않는다)
  function paint() {
    var nm = $('kwCurName') ? $('kwCurName').textContent : '';
    if (waitId && window.KChar && KChar.outfit().id === waitId) { waitId = ''; if (waitTimer) { clearTimeout(waitTimer); waitTimer = null; } }   // 다 받아 입혔다
    paintWait();
    if (labName.textContent !== nm) {
      var first = !labName.textContent; labName.textContent = nm;
      if (!first && state === 'dock' && lastP > .5 && !calm() && labName.animate) {
        try { labName.animate([{ transform: 'translateY(6px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' }); } catch (e) {}
      }
    }
    var tip = $('kwFullTip'), w = waitId ? outfitById(waitId) : null;
    var wp = null; try { wp = (prog && w && KChar.assets && KChar.assets.progress) ? KChar.assets.progress('wear:' + waitId) : null; } catch (e) { wp = null; }      // O-0987 붙은 사진 밑 글자에도 같은 퍼센트
    var tx = w ? ('「' + w.name + '」 받는 중' + ((wp && wp.state !== 'none') ? ' ' + wp.pct + '%' : '…')) : ((hero.classList.contains('has-fb') && tip && tip.style.display !== 'none') ? TIP : '');
    if (labTip.textContent !== tx) labTip.textContent = tx;
    lab.classList.toggle('wait', !!w);
  }
  // 판의 글자가 넘치면(글자 크기 「아주 크게」 · 낮은 화면 · 긴 옷 이름) 덜 중요한 줄부터 접는다: 「지금 모습」 → 안내. 옷 이름은 끝까지 남긴다
  function fitLab() {
    var key = labName.textContent + '|' + labTip.textContent + '|' + (de.getAttribute('data-fs') || '') + '|' + geoKey;
    if (key === labKey) return;
    labKey = key;
    lab.classList.remove('t1'); lab.classList.remove('t2');
    if (lab.scrollHeight > lab.clientHeight + 1) { lab.classList.add('t1'); if (lab.scrollHeight > lab.clientHeight + 1) lab.classList.add('t2'); }
  }

  function headBottom() {                                // 붙어 있는 [뒤로] 줄의 아래 끝(상태바 + 녹음 띠 + 줄 높이)
    var sb = view.querySelector('.subbar'), t = sb ? parseFloat(getComputedStyle(sb).top) : 0;
    return (isNaN(t) ? 0 : t) + (sb ? sb.offsetHeight : 56);
  }
  function measure() {
    var r, hb, sy = window.pageYOffset || de.scrollTop || 0;
    if (state === 'dock') {
      var H = hero.offsetHeight, W = hero.offsetWidth; if (!H || !seg) return;
      var T = parseFloat(getComputedStyle(hero).top); if (isNaN(T)) T = headBottom() + 4;
      var size = +opt.size > 0 ? +opt.size : .2;          // 붙은 사진의 높이 = 화면 높이 × size (app.js KW_FOLLOW_SIZE)
      var hmin = Math.round(Math.min(clamp(window.innerHeight * size, 132, 260), H * .9));
      // 붙지 않았다면 사진이 있을 자리(문서 기준) — 바로 아래 탭 줄에서 거꾸로 잰다(사진은 붙어 있어도 탭 줄은 제자리에서 흐른다)
      var natTop = seg.getBoundingClientRect().top + sy - (parseFloat(getComputedStyle(seg).marginTop) || 0) - H;
      var a = Math.round(natTop - T), b = a + (H - hmin);
      var key = [H, W, hmin, a, b].join('/');
      if (key !== geoKey) {                               // 자리가 바뀔 때만 적는다(화면이 열림 · 돌림 · 녹음 띠 · 전신 없는 옷) — 스크롤 중에는 적지 않는다
        geoKey = key; aPx = a; bPx = Math.max(b, a + 1); lastP = -1;
        view.style.setProperty('--kwf-a', a + 'px'); view.style.setProperty('--kwf-b', bPx + 'px');
        view.style.setProperty('--kwf-smin', (hmin / H).toFixed(4));
        view.style.setProperty('--kwf-h', hmin + 'px'); view.style.setProperty('--kwf-w', Math.round(W * hmin / H) + 'px');
      }
      fitLab();
      var p = clamp((sy - aPx) / (bPx - aPx), 0, 1);
      if (Math.abs(p - lastP) < .002 && lastP >= 0) return;
      var was = lastP; lastP = p;
      if ((p > .02) !== (was > .02) || was < 0) de.classList.toggle('kwf-docked', p > .02);     // [뒤로] 줄 뒤 덮개(문턱에서 한 번)
      if (de.classList.contains('kwf-css')) {             // 줄어듦 · 옅어짐은 CSS 가 스크롤에 붙여 돌린다
        if (cssSeen === geoKey || p < .15) return;        //   이 자리에서는 이미 확인했다 · 아직 거의 안 줄었다(잴 것이 없다)
        var want = H * (1 - p * (1 - hmin / H)), got = hero.getBoundingClientRect().height;
        if (Math.abs(got - want) <= Math.max(6, H * .03)) { cssSeen = geoKey; cssMiss = 0; return; }   // 기대한 만큼 줄어 있다 → CSS 가 돈다
        if (++cssMiss < 2) { lastP = -1; setTimeout(req, 120); return; }   //   한 번 어긋난 것으로는 넘기지 않는다(곧 한 번 더 본다)
        cssOk = false; cssMiss = 0; de.classList.remove('kwf-css');   // 두 장면 잇달아 어긋났다 → CSS 가 실제로는 돌지 않는다. 이 실행 동안은 스크립트 방식(아래에서 바로 값을 적는다)
      }
      view.style.setProperty('--kwf-s', (1 - p * (1 - hmin / H)).toFixed(4));
      view.style.setProperty('--kwf-p', p.toFixed(3));
      view.style.setProperty('--kwf-l', clamp((p - .78) / .22, 0, 1).toFixed(3));
    } else if (state === 'set' && opt.setFade !== false) {
      r = hero.getBoundingClientRect(); hb = headBottom();
      var o = clamp((r.bottom - hb + 6) / 70, 0, 1);      // 사진 아래 끝이 [뒤로] 줄에 닿기 70px 전부터 옅어져, 줄 뒤로는 비치지 않는다(자리는 움직이지 않는다)
      if (Math.abs(o - lastFade) < .01) return;
      lastFade = o; hero.style.opacity = o >= 1 ? '' : o.toFixed(2);
    }
  }

  window.KWFollow = {
    // opt: { size: 붙은 사진 높이(화면 높이의 몇 배 · 기본 0.2), wide: 넓은 화면 배치(기본 켬), setFade: 「설정」 탭 사진 옅어짐(기본 켬), css: false 면 CSS 방식을 쓰지 않고 스크립트가 값을 적는다(app.js KW_FOLLOW_CSS) }
    init: function (m, o) {
      mode = m === 'dock' ? 'dock' : 'off'; opt = o || {};
      prog = !!opt.prog; retryFn = typeof opt.retry === 'function' ? opt.retry : null;     // O-0987
      if (!built && mode === 'off') return;                // 꺼 두면 요소도 만들지 않는다 = v9.9 그대로
      if (!built && !build()) return;
      sync();
    },
    mode: function () { return mode; },
    state: function () { return state; },
    sync: sync,
    // (O-0487) 다른 기기에서 고른 서버 옷을 받는 동안에도 같은 「받는 중」 표시를 쓴다(누름이 없으므로 밖에서 켠다)
    wait: function (id) { try { if (built) markWait(id, window.KChar ? KChar.outfit().id : ''); } catch (e) {} },
    repaint: function () { try { if (built && prog) paintWait(); } catch (e) {} }      // O-0987 옷장 목록을 다시 그린 직후 — 칸의 진행 표시를 바로 다시 붙인다(한 장면 비지 않게)
  };
})();
