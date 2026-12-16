/* media-view.js — O-1370: 그림·영상·파일 전체화면 보기 + 저장·공유·열기
 *   open(items, index, o) · back() · isOpen() · save(item) · share(item)
 *   item = { kind:'image'|'video'|'file', name, size?, url?, blob?, load?() -> Promise<{blob?, url?}|null> }
 *   그림: 두 손가락 확대·축소·끌기, 두 번 눌러 확대, 좌우로 넘기기, 컴퓨터는 휠. 확대 계산은 album.js(AlbumPure)를 그대로 쓴다.
 *   폰 저장·공유·열기: FileDownload 플러그인(주소는 download, 폰에 있는 파일은 cacheWrite → cacheSave/cacheShare/cacheOpen). 새 권한 없음. */
(function (global) {
  'use strict';
  var CHUNK = 768 * 1024, FETCH_MAX = 220 * 1048576;
  var root = null, st = null, o = {}, items = [], idx = 0, tok = 0, urls = [];
  var Z = { s: 1, x: 0, y: 0 }, pts = {}, pinch = null, pan = null, swipe = null, lastTap = { t: 0, x: 0, y: 0 }, pushed = false, busy = false;

  function toast(m, ms) { if (o.toast) o.toast(m, ms); }
  function native() { var C = global.Capacitor; return !!(C && C.isNativePlatform && C.isNativePlatform()); }
  function plugin() { var C = global.Capacitor; return C && C.Plugins && C.Plugins.FileDownload; }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  var NAME_MAX = 240;                                                  // 같은 이름이 있으면 폰이 붙이는 " (1)" 자리를 남긴다
  function bytes(s) { return new TextEncoder().encode(s).length; }
  function safeName(n) {
    n = String(n || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim() || 'download';
    if (bytes(n) > NAME_MAX) {                                        // 안드로이드 파일 이름은 UTF-8 255바이트까지(한글 1자=3바이트)
      var d = n.lastIndexOf('.'), e = d > 0 && n.length - d <= 10 ? n.slice(d) : '', room = NAME_MAX - bytes(e), head = '';
      Array.from(n.slice(0, n.length - e.length)).some(function (c) { room -= bytes(c); if (room < 0) return true; head += c; return false; });
      n = head.replace(/[. ]+$/, '') + e;
    }
    return n;
  }
  var MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', heic: 'image/heic', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', pdf: 'application/pdf', txt: 'text/plain', md: 'text/plain', csv: 'text/csv', json: 'application/json', zip: 'application/zip',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', hwp: 'application/x-hwp', hwpx: 'application/hwp+zip' };
  function extOf(n) { var m = /\.([A-Za-z0-9]{1,8})$/.exec(String(n || '')); return m ? m[1].toLowerCase() : ''; }
  function mimeOf(name, type) { return MIME[extOf(name)] || (type && type !== 'application/octet-stream' ? type : 'application/octet-stream'); }
  function kindOf(name) { var m = mimeOf(name); return /^image\/(png|jpeg|webp|gif|bmp)$/.test(m) ? 'image' : /^video\//.test(m) ? 'video' : 'file'; }
  function isTextName(n) { return /^(txt|md|csv|tsv|json|log|xml|yaml|yml|ini|srt|py|js|html?|css|sql)$/.test(extOf(n)); }

  /* ---- 저장·공유·열기 ---- */
  function b64(blob) {
    return new Promise(function (ok, no) {
      var r = new FileReader();
      r.onload = function () { var s = String(r.result || ''); ok(s.slice(s.indexOf(',') + 1)); };
      r.onerror = function () { no(r.error || new Error('read')); };
      r.readAsDataURL(blob);
    });
  }
  /* 폰: 파일 본문을 조각으로 앱 임시 칸에 적는다 → {token, name, mime} */
  function writeNative(blob, name) {
    var P = plugin();
    if (!P || !P.cacheWrite) return Promise.reject(new Error('NO_PLUGIN'));
    var t = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), nm = safeName(name), at = 0;
    function next() {
      var part = blob.slice(at, at + CHUNK);
      return b64(part).then(function (data) {
        return P.cacheWrite({ token: t, name: nm, data: data, first: at === 0 });
      }).then(function () { at += CHUNK; return at < blob.size ? next() : { token: t, name: nm, mime: mimeOf(nm, blob.type) }; });
    }
    return next();
  }
  /* 본문(Blob)을 확보한다. 주소만 있으면 받아 온다 */
  function blobOf(item) {
    if (item.blob) return Promise.resolve(item.blob);
    var p = item.load ? item.load() : Promise.resolve(item.url ? { url: item.url } : null);
    return p.then(function (r) {
      if (r && r.blob) return r.blob;
      var u = r && r.url;
      if (!u) throw new Error('GONE');
      return fetch(u).then(function (res) {
        if (!res.ok) throw new Error('GONE');
        var len = Number(res.headers && res.headers.get && res.headers.get('content-length')) || 0;
        if (len > FETCH_MAX) throw new Error('BIG');
        return res.blob();
      });
    });
  }
  function why(e) {
    var m = String((e && (e.code || e.message)) || e || '');
    if (m === 'GONE') return '원본이 이 기기에 없고 서버에서도 지워졌어요.';
    if (m === 'BIG') return '파일이 너무 커서 여기서는 할 수 없어요. 말풍선의 [저장](또는 [받기]) 단추로 받아 주세요.';
    if (/NO_PLUGIN|not implemented|UNIMPLEMENTED/i.test(m)) return '이 기능은 새 앱을 설치해야 써요.';
    if (/NO_APP/.test(m)) return '이 파일을 열 수 있는 앱이 폰에 없어요. [공유]나 [저장]을 써 주세요.';
    return '하지 못했어요. 다시 눌러 주세요.';
  }
  function anchor(href, name) {
    var a = document.createElement('a'); a.href = href; a.download = name; a.rel = 'noopener';
    document.body.appendChild(a); a.click();
    setTimeout(function () { try { document.body.removeChild(a); } catch (e) {} }, 4000);
  }
  function webUrl(blob) { var u = URL.createObjectURL(blob); setTimeout(function () { URL.revokeObjectURL(u); }, 120000); return u; }
  function once(fn) {
    if (busy) { toast('앞에 하던 일이 끝나면 눌러 주세요.'); return Promise.resolve(false); }
    busy = true;
    return fn().then(function (v) { busy = false; return v; }, function (e) { busy = false; toast(why(e), 3500); return false; });
  }
  function save(item) {
    var name = safeName(item.name);
    var byUrl = function (u) { o.download(u, name); return true; };                                 // 서버 주소는 기존 저장 길(폰 DownloadManager) — 큰 영상도 된다
    if (!item.blob && !item.load && item.url && o.download) return Promise.resolve(byUrl(item.url));
    return once(function () {
      var got = item.blob || !item.load ? Promise.resolve(item) : item.load();
      return got.then(function (r) {
        if (r && !r.blob && r.url && o.download) return byUrl(r.url);
        return blobOf(r && r.blob ? { blob: r.blob } : item).then(function (blob) {
        if (!native()) { anchor(webUrl(blob), name); toast('다운로드 폴더에 저장했어요.'); return true; }
        return writeNative(blob, name).then(function (f) { return plugin().cacheSave(f); }).then(function (r) {
          toast(r && r.where === 'app' ? '앱 저장 칸에 저장했어요.' : '폰 「다운로드」 폴더에 저장했어요.', 3000); return true;
        });
        });
      });
    });
  }
  function share(item) {
    var name = safeName(item.name);
    return once(function () {
      toast('공유를 준비하는 중이에요…');
      return blobOf(item).then(function (blob) {
        if (native()) return writeNative(blob, name).then(function (f) { return plugin().cacheShare(f); }).then(function () { return true; });
        var f = new File([blob], name, { type: mimeOf(name, blob.type) });
        if (navigator.canShare && navigator.canShare({ files: [f] })) return navigator.share({ files: [f] }).then(function () { return true; }, function (e) { if (e && e.name === 'AbortError') return false; throw e; });
        anchor(webUrl(blob), name); toast('이 화면에서는 바로 공유할 수 없어 내려받았어요.', 3000); return true;
      });
    });
  }
  function openWith(item) {
    var name = safeName(item.name);
    return once(function () {
      return blobOf(item).then(function (blob) {
        if (!native()) { var m = mimeOf(name, blob.type), u = webUrl(new Blob([blob], { type: m })); if (/^(application\/pdf|image\/|video\/|audio\/)/.test(m)) global.open(u, '_blank'); else anchor(u, name); return true; }
        return writeNative(blob, name).then(function (f) { return plugin().cacheOpen(f); }).then(function (r) { if (r && r.open === 'no_app') throw new Error('NO_APP'); return true; });
      });
    });
  }

  /* ---- 화면 ---- */
  function A() { return global.AlbumPure; }
  function sz() { var im = st && st.querySelector('img'); return im ? { w: im.offsetWidth || 1, h: im.offsetHeight || 1 } : { w: 1, h: 1 }; }
  function apply(anim) {
    var im = st && st.querySelector('img'); if (!im) return;
    im.style.transition = anim && !(o.calm && o.calm()) ? 'transform .18s ease-out' : 'none';
    im.style.transform = 'translate(' + Z.x + 'px,' + Z.y + 'px) scale(' + Z.s + ')';
  }
  function setZoom(z, anim) { Z = z; apply(anim); }
  function zoomBy(f) { var s = sz(); setZoom(A().zoomAt(Z, Z.s * f, 0, 0, s.w, s.h), true); }
  function rel(e) { var r = st.getBoundingClientRect(); return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 }; }
  function ids() { return Object.keys(pts); }
  function two() { var k = ids(); return [pts[k[0]], pts[k[1]]]; }
  function dist() { var p = two(); return Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y); }
  function isImg() { return !!st.querySelector('img'); }
  function gestures() {
    st.addEventListener('pointerdown', function (e) {
      if (!isImg()) return;                                    // 영상·글은 자기 조작을 그대로 쓴다
      try { st.setPointerCapture(e.pointerId); } catch (x) {}
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      var n = ids().length;
      if (n === 2) { pinch = { d: dist(), s: Z.s }; swipe = null; pan = null; }
      else if (n === 1) { if (Z.s > 1.02) pan = { x: e.clientX, y: e.clientY, ox: Z.x, oy: Z.y }; else swipe = { x: e.clientX, y: e.clientY }; }
    });
    st.addEventListener('pointermove', function (e) {
      if (!pts[e.pointerId]) return;
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      var s = sz();
      if (ids().length >= 2 && pinch && pinch.d) {
        var p = two(), m = rel({ clientX: (p[0].x + p[1].x) / 2, clientY: (p[0].y + p[1].y) / 2 });
        setZoom(A().zoomAt(Z, pinch.s * dist() / pinch.d, m.x, m.y, s.w, s.h), false);
      } else if (pan) setZoom(A().panTo(Z, pan.ox + (e.clientX - pan.x), pan.oy + (e.clientY - pan.y), s.w, s.h), false);
    });
    function tap(e) {
      var t = Date.now();
      if (t - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
        var p = rel(e), s = sz(); setZoom(A().toggleZoom(Z, p.x, p.y, s.w, s.h), true); lastTap.t = 0;
      } else lastTap = { t: t, x: e.clientX, y: e.clientY };
    }
    function end(e) {
      if (!pts[e.pointerId]) return;
      delete pts[e.pointerId];
      var n = ids().length;
      if (n < 2) pinch = null;
      if (n === 1) { var k = pts[ids()[0]]; pan = { x: k.x, y: k.y, ox: Z.x, oy: Z.y }; swipe = null; return; }   // 두 손가락에서 하나를 떼면 이어서 끌기
      if (n) return;
      if (e.type === 'pointerup') {
        if (swipe) {
          var dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
          if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) && Z.s <= 1.02) go(dx < 0 ? 1 : -1);
          else if (Math.abs(dx) < 8 && Math.abs(dy) < 8) tap(e);
        } else if (pan && Math.hypot(e.clientX - pan.x, e.clientY - pan.y) < 8) tap(e);
      }
      swipe = null; pan = null;
      if (Z.s <= 1.02) setZoom({ s: 1, x: 0, y: 0 }, true);
    }
    st.addEventListener('pointerup', end); st.addEventListener('pointercancel', end);
    st.addEventListener('wheel', function (e) { if (!isImg()) return; e.preventDefault(); var p = rel(e), s = sz(); setZoom(A().zoomAt(Z, Z.s * (e.deltaY < 0 ? 1.2 : 1 / 1.2), p.x, p.y, s.w, s.h), false); }, { passive: false });
  }
  function freeUrls() { urls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) {} }); urls = []; }
  function stopVideo() { var v = st && st.querySelector('video'); if (v) { try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {} } }
  function show() {
    var it = items[idx], mine = ++tok;
    stopVideo(); freeUrls(); Z = { s: 1, x: 0, y: 0 }; pts = {}; pinch = pan = swipe = null; lastTap.t = 0;
    root.querySelector('.mv-name').textContent = it.name || '파일';
    root.querySelector('.mv-count').textContent = items.length > 1 ? (idx + 1) + ' / ' + items.length : '';
    root.setAttribute('data-kind', it.kind);
    root.classList.toggle('many', items.length > 1);
    st.innerHTML = '<div class="mv-msg">불러오는 중…</div>';
    var p = it.blob ? Promise.resolve({ blob: it.blob }) : (it.load ? it.load() : Promise.resolve(it.url ? { url: it.url } : null));
    p.then(function (r) {
      if (mine !== tok || !root) return;
      if (!r || (!r.blob && !r.url)) { st.innerHTML = '<div class="mv-msg">원본이 이 기기에 없어요.<br>보낸(받은) 기기에만 남아 있거나, 서버에서 지워졌어요.</div>'; return; }
      if (r.blob) it.blob = r.blob;
      if (it.kind === 'file') {
        st.innerHTML = '<div class="mv-file"><svg><use href="#i-doc"/></svg><b>' + esc(it.name) + '</b><button type="button" data-mv="open">열기</button></div>';
        if (r.blob && isTextName(it.name) && r.blob.size <= 300 * 1024) r.blob.text().then(function (s) {
          if (mine !== tok || !root) return;
          st.innerHTML = '<pre class="mv-text"></pre>'; st.firstChild.textContent = s;
        }, function () {});
        return;
      }
      var u = r.url;
      if (r.blob) { u = URL.createObjectURL(r.blob.type ? r.blob : new Blob([r.blob], { type: mimeOf(it.name) })); urls.push(u); }
      var m = document.createElement(it.kind === 'video' ? 'video' : 'img');
      if (it.kind === 'video') { m.controls = true; m.autoplay = true; m.setAttribute('playsinline', ''); } else { m.alt = it.name || '그림'; m.draggable = false; }
      m.onerror = function () { if (mine === tok && root) st.innerHTML = '<div class="mv-msg">열지 못했어요. 서버에서 지워졌을 수 있어요.</div>'; };
      m.src = u; st.innerHTML = ''; st.appendChild(m);
    }, function () { if (mine === tok && root) st.innerHTML = '<div class="mv-msg">불러오지 못했어요. 인터넷을 확인해 주세요.</div>'; });
  }
  function go(d) { var n = idx + d; if (n < 0 || n >= items.length) return; idx = n; show(); }
  function onKey(e) { if (!root) return; if (e.key === 'Escape') back(); else if (e.key === 'ArrowLeft') go(-1); else if (e.key === 'ArrowRight') go(1); }
  function onPop() { if (root) { pushed = false; close(); } }
  function close() {
    if (!root) return;
    tok++; stopVideo(); freeUrls();
    document.removeEventListener('keydown', onKey); global.removeEventListener('popstate', onPop);
    root.parentNode.removeChild(root); root = st = null; items = [];
    if (pushed) { pushed = false; try { history.back(); } catch (e) {} }
  }
  function back() { if (!root) return false; close(); return true; }
  function open(list, i, opts) {
    if (!list || !list.length) return;
    close();
    o = opts || {}; items = list; idx = Math.max(0, Math.min(list.length - 1, i || 0));
    root = document.createElement('div'); root.className = 'mv'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', '크게 보기');
    root.innerHTML = '<div class="mv-top"><button type="button" data-mv="close" aria-label="닫기">✕</button><span class="mv-name"></span><span class="mv-count"></span></div><div class="mv-stage"></div>' +
      '<div class="mv-bar"><button type="button" data-mv="prev" class="mv-nav" aria-label="이전">‹</button><button type="button" data-mv="zout" class="mv-z" aria-label="축소">－</button><button type="button" data-mv="save">저장</button><button type="button" data-mv="share">공유</button><button type="button" data-mv="zin" class="mv-z" aria-label="확대">＋</button><button type="button" data-mv="next" class="mv-nav" aria-label="다음">›</button></div>';
    root.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-mv]') : null; if (!b) return;
      var a = b.getAttribute('data-mv');
      if (a === 'close') back(); else if (a === 'prev') go(-1); else if (a === 'next') go(1); else if (a === 'zin') zoomBy(1.5); else if (a === 'zout') zoomBy(1 / 1.5);
      else if (a === 'save') save(items[idx]); else if (a === 'share') share(items[idx]); else if (a === 'open') openWith(items[idx]);
    });
    document.body.appendChild(root);
    st = root.querySelector('.mv-stage'); gestures();
    document.addEventListener('keydown', onKey);
    if (!native()) { try { history.pushState({ mv: 1 }, ''); pushed = true; global.addEventListener('popstate', onPop); } catch (e) {} }
    show();
  }
  function config(c) { o = c || o; }

  global.MediaView = { open: open, back: back, isOpen: function () { return !!root; }, save: save, share: share, openWith: openWith, config: config,
    kindOf: kindOf, mimeOf: mimeOf, safeName: safeName };
})(window);
