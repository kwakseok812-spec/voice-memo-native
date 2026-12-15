/* ============================================================================
 * k-pose16.js — 케이 옷 72벌 추가 자세 16장 (O-1298, v10.80)
 * ----------------------------------------------------------------------------
 * 무엇: 옷마다 추가 자세 그림 16장(작은 판 s · 칸 판 m · 음성 대화용 c)을 구글 드라이브에서 받아 기기(KStore)에 보관하고
 *       ① 꾸미기 > 옷장 > 사진 보기에 기존 칸 뒤로 이어 붙이고(k-character.js galItems · k-gallery.js)
 *       ② 음성 대화에서 케이가 말하기를 시작할 때마다 22 · 23번을 번갈아 보인다(k-call.js — 21 · 26은 쓰지 않는다).
 * 길: 서버 함수 drive-gateway 의 sign_download(bucket 'kpose') → 1시간짜리 받기 주소 → 그림. 새 서버 함수·표·권한 0. 서버(kassets)에는 이 그림이 한 장도 없다.
 *     목록 = 드라이브 파일 m/index.json(하루 한 번) + 옷별 m/<번호_키>.json(그 옷을 열 때, 개정값이 바뀌면 다시).
 * 조용한 규칙: 못 읽으면(암호 없음 · 함수 응답 없음 · 목록에 없는 옷) 새 자세만 안 보이고 기존 화면은 지금과 똑같다. 새 안내 문구 없음.
 * 스위치(app.js 가 config 로 넣는다): GAL_POSE16 · CALL_POSE16 — 'off' 면 v10.79 와 같다.
 * 저장 이름: 'kp~' + 경로('/' → '~'). 기기 정리(k-character.js kaGc)는 이 이름들을 건드리지 않고 이 파일의 gc()가 따로 정리한다.
 * ==========================================================================*/
(function () {
  'use strict';
  var BUCKET = 'kpose', FN = '/functions/v1/drive-gateway', PFX = 'kp~';
  var IDX_KEY = 'kpose_idx', OUT_KEY = 'kpose_o_', IDX_MS = 24 * 3600 * 1000;
  var sw = { gal: 'on', call: 'on' };
  var idx = null, mem = {}, prep = {}, busy = {}, queue = [], running = 0, MAXPAR = 3;
  var lastTalkNo = '23';                                  // 앱을 새로 열면 22 부터 나오게(다음 것 = 22)

  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function cfg() { try { return window.OfficeBridge && OfficeBridge.CONFIG; } catch (e) { return null; } }
  function pass() { return ls('smart_sync_pass') || ''; }
  function nm(path) { return PFX + String(path).replace(/\//g, '~'); }
  function pathOf(name) { return String(name).slice(PFX.length).replace(/~/g, '/'); }
  function owns(n) { return typeof n === 'string' && n.slice(0, PFX.length) === PFX; }
  function usable() { var c = cfg(); return !!(c && c.url && c.key && pass() && window.KStore); }

  function timed(url, opt, ms) {
    var ac = (typeof AbortController !== 'undefined') ? new AbortController() : null, done = false;
    opt = opt || {}; if (ac) opt.signal = ac.signal;
    return new Promise(function (res, rej) {
      var t = setTimeout(function () { if (done) return; done = true; try { if (ac) ac.abort(); } catch (e) {} rej(new Error('시간 초과')); }, ms);
      fetch(url, opt).then(function (r) { if (done) return; done = true; clearTimeout(t); res(r); }, function (e) { if (done) return; done = true; clearTimeout(t); rej(e); });
    });
  }
  // 드라이브 파일 한 개를 받아 Blob 으로(서명 → 받기). 실패는 null.
  function getBlob(path) {
    var c = cfg(); if (!usable()) return Promise.resolve(null);
    return timed(c.url + FN, { method: 'POST', headers: { 'apikey': c.key, 'Authorization': 'Bearer ' + c.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ a: 'sign_download', pass: pass(), bucket: BUCKET, path: path }) }, 15000)
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (!j || !j.ok || j.mode !== 'stream' || !j.url) return null; return timed(j.url, {}, 45000).then(function (r) { return r.ok ? r.blob() : null; }); })
      .then(function (b) { return (b && b.size) ? b : null; }, function () { return null; });
  }
  function getJson(path) {
    return getBlob(path).then(function (b) {
      if (!b) return null;
      return new Promise(function (res) {
        try { var fr = new FileReader(); fr.onload = function () { try { res(JSON.parse(fr.result)); } catch (e) { res(null); } }; fr.onerror = function () { res(null); }; fr.readAsText(b); } catch (e) { res(null); }
      });
    });
  }
  function looksWebp(b) {
    return new Promise(function (res) {
      try {
        var fr = new FileReader(); fr.onerror = function () { res(false); };
        fr.onload = function () { var a = new Uint8Array(fr.result), s = function (i, t) { for (var k = 0; k < t.length; k++) if (a[i + k] !== t.charCodeAt(k)) return false; return true; }; res(s(0, 'RIFF') && s(8, 'WEBP')); };
        fr.readAsArrayBuffer(b.slice(0, 16));
      } catch (e) { res(false); }
    });
  }

  /* ---------- 목록 ---------- */
  function loadIdx() {
    if (idx) return Promise.resolve(idx);
    var st = null; try { st = JSON.parse(ls(IDX_KEY) || 'null'); } catch (e) {}
    if (st && st.body && Date.now() - (st.at || 0) < IDX_MS) { idx = st.body; return Promise.resolve(idx); }
    return getJson('m/index.json').then(function (j) {
      if (j && j.v === 1 && j.outfits) { idx = j; lsSet(IDX_KEY, JSON.stringify({ at: Date.now(), body: j })); return idx; }
      if (st && st.body) { idx = st.body; return idx; }       // 못 읽었으면 옛 것으로(이번 실행 동안)
      return null;
    });
  }
  function namesOf(body) {
    var out = [];
    Object.keys((body && body.poses) || {}).forEach(function (no) { var p = body.poses[no]; ['s', 'm', 'c'].forEach(function (f) { if (p[f]) out.push(nm(p[f])); }); });
    return out;
  }
  // 그 옷의 목록을 메모리에 올린다. 돌려주는 값: 이번에 새로 올렸으면 true(화면이 칸을 다시 만들어야 함)
  function prepare(id) {
    if (sw.gal !== 'on' && sw.call !== 'on') return Promise.resolve(false);
    if (mem[id]) return Promise.resolve(false);
    if (prep[id]) return prep[id];
    prep[id] = (usable() ? loadIdx() : Promise.resolve(null)).then(function (ix) {
      var e = ix && ix.outfits && ix.outfits[id]; if (!e) return false;
      var st = null; try { st = JSON.parse(ls(OUT_KEY + id) || 'null'); } catch (x) {}
      if (st && st.rev === e.rev && st.body) return st.body;
      return getJson(e.file).then(function (j) { if (j && j.poses) { lsSet(OUT_KEY + id, JSON.stringify({ rev: e.rev, body: j })); return j; } return (st && st.body) || null; });
    }).then(function (body) {
      if (!body) return false;
      mem[id] = body;
      var have = namesOf(body).filter(function (n) { return KStore.has(n); });
      return KStore.load(have).then(function () { gc(); return true; });
    }, function () { return false; }).then(function (r) { delete prep[id]; return r; });
    return prep[id];
  }
  // 기기 정리: 기억한 목록(localStorage kpose_o_*)에 없는 이름은 지운다
  function gc() {
    try {
      var keep = {};
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(OUT_KEY) === 0) { try { namesOf(JSON.parse(localStorage.getItem(k)).body).forEach(function (n) { keep[n] = 1; }); } catch (e) {} }
      }
      var drop = KStore.names().filter(function (n) { return owns(n) && !keep[n]; });
      if (drop.length) KStore.del(drop);
    } catch (e) {}
  }

  /* ---------- 사진 보기 칸 ---------- */
  function items(id) {
    var body = mem[id], ix = idx; if (sw.gal !== 'on' || !body || !ix) return [];
    var out = [];
    Object.keys(body.poses).sort().forEach(function (no) {
      var p = body.poses[no], meta = (ix.pose_meta || {})[no] || {}; if (!p.s || !p.m) return;
      out.push({ key: 'q:' + no, kind: 'img', group: 'p16', label: meta.label || no, ref: 'ks:' + nm(p.s), hq: 'ks:' + nm(p.m), p16: true });
    });
    return out;
  }

  /* ---------- 받기(한 번에 3개까지) ---------- */
  function pump() {
    while (running < MAXPAR && queue.length) {
      (function (job) {
        running++;
        getBlob(pathOf(job.name)).then(function (b) { return b ? looksWebp(b).then(function (ok) { return ok ? KStore.put(job.name, b) : false; }) : false; })
          .then(function (ok) { running--; delete busy[job.name]; job.res(!!ok); pump(); }, function () { running--; delete busy[job.name]; job.res(false); pump(); });
      })(queue.shift());
    }
  }
  function fetchFile(name) {
    if (!owns(name) || !window.KStore) return Promise.resolve(false);
    if (KStore.has(name)) return KStore.load([name]).then(function (r) { return r.length > 0; });
    if (busy[name]) return busy[name];
    busy[name] = new Promise(function (res) { queue.push({ name: name, res: res }); pump(); });
    return busy[name];
  }
  function warm(names) { (names || []).forEach(function (n) { if (owns(n)) fetchFile(n); }); }

  /* ---------- 음성 대화 ---------- */
  var curOutfit = function () { try { var o = window.KChar && KChar.outfit && KChar.outfit(); return o && o.id; } catch (e) { return ''; } };
  function callNames(id) {
    var body = mem[id]; if (sw.call !== 'on' || !body) return null;
    var a = body.poses && body.poses['22'], b = body.poses && body.poses['23'];
    if (!a || !a.c || !b || !b.m) return null;
    return { '22': nm(a.c), '23': nm(b.m) };
  }
  // 옷을 입을 때 · 앱을 켤 때: 그 옷의 22(c) · 23(m)을 뒤에서 받아 둔다(약 50KB). 못 받으면 통화는 지금처럼 guide 그림
  function prefetchCall(id) {
    if (sw.call !== 'on' || !id) return;
    prepare(id).then(function () { var n = callNames(id); if (n) warm([n['22'], n['23']]); });
  }
  // 통화를 시작할 때 한 번 묻는다: 22 · 23 두 장이 모두 기기에서 바로 쓸 수 있는가(아니면 그 통화는 끝까지 지금 그림 — 설계 5절)
  function callReady(id) { var n = callNames(id); return !!(n && window.KStore && KStore.url(n['22']) && KStore.url(n['23'])); }
  // 말하기를 시작할 때 한 번 부른다: 다음에 보일 그림 주소(22 → 23 → 22 …). 아직 못 받았으면 '' (이번 통화는 guide, 순서는 그대로)
  function nextTalkUrl() {
    var id = curOutfit(), n = id && callNames(id); if (!n) return '';
    var next = lastTalkNo === '22' ? '23' : '22', u = (window.KStore && KStore.url(n[next])) || '';
    if (!u) return '';
    lastTalkNo = next; return u;
  }

  window.KPose = {
    config: function (o) { o = o || {}; if (o.gal) sw.gal = o.gal; if (o.call) sw.call = o.call; },
    on: function () { return sw.gal === 'on' || sw.call === 'on'; },
    owns: owns, prepare: prepare, items: items, fetchFile: fetchFile, warm: warm,
    prefetchCall: prefetchCall, callReady: callReady, nextTalkUrl: nextTalkUrl, sizeGuess: 10000,
    info: function () { return { idx: !!idx, outfits: Object.keys(mem), last: lastTalkNo }; }
  };
})();
