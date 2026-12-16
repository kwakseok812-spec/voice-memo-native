/* jarvis-files.js — O-1370: 자비스 방에서 보낸 파일·받은 결과를 이 기기(IndexedDB)에 보관한다.
 * 왜: 보낸 파일은 PC 가 받자마자 서버 사본을 지우고, 만든 결과도 24시간~7일 뒤(또는 저장 뒤) 서버에서 지워져 다시 열 수 없었다.
 * 키 = 턴 id|me(내가 보낸 것) 또는 out(자비스가 만든 것)|번호. 모두 합쳐 MAX_TOTAL 을 넘으면 오래 안 연 것부터 지운다. 서버로 나가는 것은 없다. */
(function (global) {
  'use strict';
  var DB = 'smart_jv_files', STORE = 'f';
  var MAX_ONE = 220 * 1048576, MAX_TOTAL = 600 * 1048576;

  function key(id, side, i) { return id + '|' + side + '|' + i; }
  /* 지울 키 고르기: list=[{k,size,ts}] — 최근에 쓴 것부터 남긴다. keep 은 방금 넣은 것 */
  function pickEvict(list, max, keep) {
    var sorted = list.slice().sort(function (a, b) { return (a.k === keep ? -1 : b.k === keep ? 1 : (b.ts || 0) - (a.ts || 0)); });
    var sum = 0, out = [];
    sorted.forEach(function (r) { sum += r.size || 0; if (sum > max && r.k !== keep) out.push(r.k); });
    return out;
  }

  var dbP = null;
  function open() {
    if (dbP) return dbP;
    dbP = new Promise(function (ok, no) {
      if (!global.indexedDB) { no(new Error('no idb')); return; }
      var q = global.indexedDB.open(DB, 1);
      q.onupgradeneeded = function () {
        var db = q.result;
        db.createObjectStore(STORE, { keyPath: 'k' });
        db.createObjectStore('i', { keyPath: 'k' });          // 크기·날짜 목록(지울 것 고를 때 파일 본문을 읽지 않게)
      };
      q.onsuccess = function () { ok(q.result); };
      q.onerror = function () { no(q.error); };
    });
    dbP.catch(function () { dbP = null; });
    return dbP;
  }
  function run(mode, fn) {
    return open().then(function (db) {
      return new Promise(function (ok, no) {
        var tx = db.transaction([STORE, 'i'], mode), out = { v: null };
        fn(tx.objectStore(STORE), tx.objectStore('i'), out);
        tx.oncomplete = function () { ok(out.v); };
        tx.onerror = tx.onabort = function () { no(tx.error); };
      });
    });
  }
  function put(k, blob, name) {
    if (!blob || !blob.size || blob.size > MAX_ONE) return Promise.resolve(false);
    var ts = Date.now();
    return run('readwrite', function (f, i) {
      f.put({ k: k, blob: blob, name: String(name || ''), type: blob.type || '' });
      i.put({ k: k, size: blob.size, ts: ts });
    }).then(function () { prune(k); return true; }, function () { return false; });
  }
  function get(k) {
    return run('readonly', function (f, i, out) { var q = f.get(k); q.onsuccess = function () { out.v = q.result || null; }; })
      .then(function (r) { return r && r.blob ? r : null; }, function () { return null; });
  }
  function drop(keys) {
    if (!keys.length) return Promise.resolve();
    return run('readwrite', function (f, i) { keys.forEach(function (k) { f.delete(k); i.delete(k); }); }).catch(function () {});
  }
  function index() {
    return run('readonly', function (f, i, out) { var q = i.getAll(); q.onsuccess = function () { out.v = q.result || []; }; }).catch(function () { return []; });
  }
  function prune(keep) { return index().then(function (l) { return drop(pickEvict(l || [], MAX_TOTAL, keep)); }); }
  /* 지운 대화의 파일도 함께 지운다 */
  function delTurns(ids) {
    var set = {}; (ids || []).forEach(function (x) { set[x] = 1; });
    return index().then(function (l) { return drop((l || []).map(function (r) { return r.k; }).filter(function (k) { return set[k.split('|')[0]]; })); });
  }

  var api = { key: key, put: put, get: get, delTurns: delTurns, pickEvict: pickEvict, MAX_ONE: MAX_ONE, MAX_TOTAL: MAX_TOTAL };
  global.JarvisFiles = api;
})(window);
