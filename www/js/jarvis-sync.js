/* O-1353 자비스 대화 함께 보기 — 1호관 컴퓨터에 보관한 기록을 폰·컴퓨터 앱이 같이 본다.
 * 서버는 우편함(kind='jarvis', op='history')만 지나간다. PC 가 꺼져 있거나 옛 판이면 조용히 이 기기 대화만 쓴다.
 * 이 기기에 있던 옛 대화는 지우지 않고 PC 에 한 번 올린다(같은 말은 번호로 하나가 된다). 스위치 JARVIS_SYNC(app.js). */
(function (global) {
  'use strict';

  var CANCEL = { cancel: 1, gen_canceled: 1, canceled: 1 };
  var STRIP = { win: 1, hist: 1, tok: 1, heard: 1, fixes: 1, filler: 1, sy: 1, remote: 1, saved: 1, acked: 1, sentAt: 1, live: 1, link: 1, net: 1, miss: 1, seen: 1, prog: 1, gen: 1, rev: 1 };
  var TEXTS = { q: 1, a: 1 };
  var PERIOD_MS = 60000;          // 방을 열어 두었을 때 다시 확인하는 간격(화면으로 돌아오거나 창을 누르면 바로)
  var ARCH_MAX = 12, ARCH_CHARS = 400000;
  var BATCH_CHARS = 90000;

  function rank(t) {
    if (t.st === 'err' && CANCEL[t.code]) return 3;
    if (t.st === 'done') return 2;
    if (t.st === 'err') return 1;
    return 0;
  }
  function sig(t) { return t.st + '|' + (t.code || '') + '|' + (t.went ? 1 : 0); }
  function newConvId() { return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  /* 기기에 있는 줄에 컴퓨터(또는 다른 창)가 준 줄을 합친다. 바뀌면 true.
   * keepLive: 이 기기가 보낸 「답하는 중」 줄은 받기 확인(poll)에 맡긴다. */
  function mergeTurn(list, x, keepLive) {
    var i, l = null;
    for (i = 0; i < list.length; i++) if (list[i].id === x.id) { l = list[i]; break; }
    if (!l) {
      var n = {}, k;
      for (k in x) n[k] = x[k];
      if (keepLive) {                               // 컴퓨터에서 처음 받는 줄
        n.remote = 1; n.sy = sig(n); delete n.rev;
        if (n.st === 'done') n._shown = (n.a || '').length;
      }
      list.push(n);
      return true;
    }
    if (keepLive && !l.remote && (l.st === 'send' || l.st === 'wait' || l.st === 'queue')) return false;
    var rl = rank(l), rx = rank(x), changed = false;
    if (rl > rx) { if (keepLive) l.sy = ''; return false; }          // 이 기기가 더 안다(취소 등) → 나중에 올린다
    if (rl === rx && x.st !== 'wait' && !keepLive) return false;
    var before = JSON.stringify(l), key;
    for (key in x) if (key !== 'rev' && key !== 'tok' && key !== 'remote' && key !== 'sy' && key.charAt(0) !== '_') {
      if ((x[key] === '' || x[key] == null) && l[key] && !(key === 'code' && x.st === 'done')) continue;
      l[key] = x[key];
    }
    if (x.st === 'done') { l.code = null; l.msg = ''; if (l._shown == null) l._shown = (l.a || '').length; }
    if (keepLive) l.sy = sig(l);
    changed = before !== JSON.stringify(l);
    return changed;
  }
  function byTime(list) {
    list.sort(function (a, b) {
      var qa = a.st === 'queue' ? 1 : 0, qb = b.st === 'queue' ? 1 : 0;
      return qa !== qb ? qa - qb : (a.ts || 0) - (b.ts || 0);
    });
    return list;
  }
  function wire(t, conv) {
    var o = {}, k;
    for (k in t) if (!STRIP[k] && k.charAt(0) !== '_') o[k] = t[k];
    o.conv = t.conv || conv;
    return o;
  }

  var Pure = { rank: rank, sig: sig, mergeTurn: mergeTurn, byTime: byTime, wire: wire, newConvId: newConvId };
  global.JarvisSyncPure = Pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = Pure;
  if (!global.document) return;

  var A = null, S = null, on = false, running = false, again = false, timer = 0, lastAt = 0, retryAt = 0;
  var head = null;          // {sid, rev, cur} 마지막으로 본 컴퓨터 상태
  /* 창 구분: 이 기기의 다른 창이 보내는 중인 말은 여기서 다시 보내지 않는다. 그 창이 닫히면(잠금이 풀리면) 이 창이 이어받는다. */
  var WIN = 'w' + Math.random().toString(36).slice(2, 9);
  var LOCK = 'jv-win-', locks = !!(global.navigator && global.navigator.locks && global.navigator.locks.query);
  var live = null;          // 지금 열려 있는 창 번호들(null = 아직 확인 전)
  function foreign(t) { return !!(on && locks && t && t.win && t.win !== WIN && (!live || live[t.win])); }
  function refreshWins() {
    if (!locks) return Promise.resolve();
    return global.navigator.locks.query().then(function (q) {
      var m = {}; (q.held || []).forEach(function (l) { if (String(l.name).indexOf(LOCK) === 0) m[String(l.name).slice(LOCK.length)] = 1; });
      live = m; A.wins();
    }).catch(function () {});
  }
  function holdWin() {
    if (!locks) return;
    global.navigator.locks.request(LOCK + WIN, function () { return new Promise(function () {}); });
    refreshWins(); setInterval(refreshWins, 4000);
    global.addEventListener('focus', refreshWins);
  }
  var state = 'unknown';    // unknown | ok | away | unsupported

  function init(api) {
    A = api; S = api.S; on = true;
    if (!S.conv) S.conv = newConvId();
    if (!S.arch) S.arch = {};
    if (!S.gone) S.gone = [];
    if (!S.dels) S.dels = [];
    if (!S.dropped) S.dropped = [];
    if (!S.workSkip) S.workSkip = [];
    if (!S.sy) S.sy = { sid: '', rev: 0, convs: [] };
    if (!S.dev) S.dev = Math.random().toString(36).slice(2, 8);
    S.turns.forEach(function (t) { if (!t.conv) t.conv = S.conv; });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) soon(); });
    global.addEventListener('focus', soon);
    global.addEventListener('online', function () { retryAt = 0; soon(); });
    timer = setInterval(function () { if (A.isOpen() && !document.hidden && Date.now() - lastAt >= PERIOD_MS) sync(); }, 5000);
    setTimeout(holdWin, 0);
    return true;
  }
  function soon() { if (A && A.isOpen() && Date.now() - lastAt > 3000) sync(); }

  /* 우편함 한 번 왕복 → 컴퓨터가 준 JSON */
  function call(o) {
    var b = A.bridge(), id = A.uuid(), tok = A.uuid(), t0 = Date.now();
    o.id = id; o.token = tok; o.op = 'history'; o.dev = S.dev;
    if (o.note == null) o.note = '';
    return b.sendJarvis(o).then(function () {
      return new Promise(function (ok, no) {
        (function look() {
          b.poll(id, tok).then(function (res) {
            var r = A.parseRes(res);
            if (r && (r.status === 'done' || r.status === 'rejected')) {
              if (r.code) return no({ code: r.code });
              var j = null; try { j = JSON.parse(r.text); } catch (e) {}
              if (!j) return no({ code: 'empty' });
              if ((j.turns && j.turns.length) || (j.convs && j.convs.length)) A.ack(id);      // 글이 실린 줄은 바로 지운다(빈 줄은 PC 가 2분 뒤 치움)
              return ok(j);
            }
            if (Date.now() - t0 > 20000) return no({ code: 'timeout' });
            setTimeout(look, 700);
          }, function () { if (Date.now() - t0 > 20000) return no({ code: 'offline' }); setTimeout(look, 1500); });
        })();
      });
    });
  }

  function goneHas(id) { return S.gone.indexOf(id) >= 0 || S.dropped.indexOf(id) >= 0; }
  /* 이 기기에서 지운 말 — 다른 창의 사본에서 되살아나지 않게 번호를 남겨 둔다(컴퓨터에 알린 뒤에도 지우지 않음) */
  function drop(id) { if (on && id && S.dropped.indexOf(id) < 0) { S.dropped.push(id); if (S.dropped.length > 300) S.dropped = S.dropped.slice(-300); } }
  function apply(turns) {
    var changed = false;
    (turns || []).forEach(function (x) {
      if (!x || !x.id || goneHas(x.id)) return;
      var conv = x.conv || S.conv;
      if (conv === S.conv) { if (mergeTurn(S.turns, x, true)) changed = true; return; }
      var i = -1; S.turns.forEach(function (t, k) { if (t.id === x.id) i = k; });
      if (i >= 0) { mergeTurn(S.turns, x, true); return; }
      var c = S.arch[conv] || (S.arch[conv] = { ts: 0, turns: [] });
      mergeTurn(c.turns, x, true); byTime(c.turns); c.ts = Math.max(c.ts || 0, x.ts || 0);
    });
    if (changed) byTime(S.turns);
    return changed;
  }
  function applyGone(ids) {
    var set = {}, changed = false;
    (ids || []).forEach(function (i) { set[i] = 1; });
    var keep = function (t) { return !set[t.id]; };
    var n = S.turns.length; S.turns = S.turns.filter(keep); changed = n !== S.turns.length;
    Object.keys(S.arch).forEach(function (c) { S.arch[c].turns = S.arch[c].turns.filter(keep); if (!S.arch[c].turns.length) delete S.arch[c]; });
    return changed;
  }
  function pullPages(conv) {
    var since = conv ? 0 : (S.sy.rev || 0), sid = S.sy.sid, changed = false, pages = 0;
    function one() {
      return call({ act: 'pull', since: since, sid: sid, conv: conv || '' }).then(function (j) {
        if (j.sid !== sid && sid) { S.turns.forEach(function (t) { if (!t.remote) t.sy = ''; }); Object.keys(S.arch).forEach(function (c) { S.arch[c].turns.forEach(function (t) { t.sy = ''; }); }); }      // 컴퓨터 기록이 새로 만들어짐 → 다시 올린다
        sid = j.sid;
        if (apply(j.turns)) changed = true;
        if (applyGone(j.gone)) changed = true;
        head = { sid: j.sid, rev: j.rev, cur: j.cur };
        if (!conv) { S.sy.sid = j.sid; S.sy.rev = j.more ? j.upto : j.rev; S.sy.convs = j.convs || []; }
        var moved = j.upto > since;
        since = j.upto;
        if (j.more && moved && ++pages < 30) return one();
        return changed;
      });
    }
    return one();
  }
  function unsynced() {
    var out = [];
    function take(t, conv) {
      if ((t.st === 'done' || t.st === 'err') && t.sy !== sig(t)) out.push({ t: t, w: wire(t, conv), s: sig(t) });
    }
    Object.keys(S.arch).forEach(function (c) { S.arch[c].turns.forEach(function (t) { take(t, c); }); });
    S.turns.forEach(function (t) { take(t, S.conv); });
    return out;
  }
  function pushAll() {
    var list = unsynced(), gone = S.gone.slice(0, 400), sent = 0;
    function next() {
      if (!list.length && !gone.length) return Promise.resolve(sent);
      var part = [], n = 0, g = gone.splice(0, 400);
      while (list.length) {
        var c = JSON.stringify(list[0].w).length;
        if (part.length && n + c > BATCH_CHARS) break;
        n += c; part.push(list.shift());
      }
      return call({ act: 'push', note: JSON.stringify({ turns: part.map(function (p) { return p.w; }), gone: g }) }).then(function (j) {
        var ok = {}; (j.saved || []).forEach(function (i) { ok[i] = 1; });
        part.forEach(function (p) { if (ok[p.w.id]) { p.t.sy = p.s; sent++; } });             // 컴퓨터가 받았다고 한 것만 「옮김」
        S.gone = S.gone.filter(function (i) { return !(ok[i] && g.indexOf(i) >= 0); });
        head = { sid: j.sid, rev: j.rev, cur: j.cur };
        return next();
      });
    }
    return next();
  }
  function pushChoices() {
    var p = Promise.resolve();
    S.dels.slice().forEach(function (conv) {
      p = p.then(function () { return call({ act: 'del', conv: conv }).then(function (j) { S.dels = S.dels.filter(function (c) { return c !== conv; }); head = { sid: j.sid, rev: j.rev, cur: j.cur }; }); });
    });
    return p.then(function () {
      if (!S.pendCur) return;
      var conv = S.conv;
      return call({ act: 'switch', conv: conv }).then(function (j) { if (S.conv === conv) S.pendCur = false; head = { sid: j.sid, rev: j.rev, cur: j.cur }; });
    });
  }

  function title(turns) { for (var i = 0; i < turns.length; i++) if (turns[i].q) return String(turns[i].q).slice(0, 40); return ''; }
  function stash() {
    var keep = S.turns.filter(function (t) { return t.st !== 'queue'; });
    if (keep.length) S.arch[S.conv] = { ts: keep[keep.length - 1].ts || Date.now(), turns: keep, cutId: S.cutId || null, work: S.work || null };
    else delete S.arch[S.conv];
  }
  function show(conv) {
    var c = S.arch[conv];
    S.turns = c ? c.turns : []; S.cutId = c ? (c.cutId || null) : null; S.work = c ? (c.work || null) : null; S.ended = null; S.conv = conv; S.convAt = Date.now();
    delete S.arch[conv];
    A.changed(true);
  }
  function trimArch() {
    var keys = Object.keys(S.arch).sort(function (a, b) { return (S.arch[b].ts || 0) - (S.arch[a].ts || 0); }), chars = 0;
    keys.forEach(function (k, i) {
      var c = S.arch[k];
      c.turns.forEach(function (t) { chars += (t.q || '').length + (t.a || '').length; });
      var allUp = c.turns.every(function (t) { return t.remote || t.sy === sig(t); });
      if ((i >= ARCH_MAX || chars > ARCH_CHARS) && allUp) delete S.arch[k];             // 컴퓨터에 있는 것만 이 기기에서 덜어 낸다
    });
  }
  function followCur() {
    if (!head || !head.cur || S.pendCur || head.cur === S.conv) return Promise.resolve();
    if (A.busy() || S.dels.indexOf(head.cur) >= 0) return Promise.resolve();
    var had = S.turns.length;
    stash(); show(head.cur);
    if (had) A.toast('다른 기기에서 이어 가는 대화를 보여 드려요. 앞 대화는 메뉴의 「지난 대화」에 있어요.', 4000);
    return S.turns.length ? Promise.resolve() : pullPages(head.cur).then(function () { A.changed(true); });
  }

  function sync() {
    if (!on || !A.ready()) return Promise.resolve(false);
    if (Date.now() < retryAt) return Promise.resolve(false);
    if (running) { again = true; return Promise.resolve(false); }
    running = true; lastAt = Date.now();
    var changed = false;
    return pullPages('').then(function (c) { changed = c; return pushChoices(); })
      .then(pushAll)
      .then(function (n) { return (n || (head && head.rev > S.sy.rev)) ? pullPages('').then(function (c) { changed = c || changed; }) : null; })
      .then(followCur)
      .then(function () {
        state = 'ok'; trimArch(); running = false;
        A.changed(changed);
        if (again) { again = false; return sync(); }
        return true;
      })
      .catch(function (e) {
        running = false; again = false;
        var code = e && e.code;
        state = code === 'unsupported_op' ? 'unsupported' : 'away';
        retryAt = Date.now() + (code === 'unsupported_op' ? 600000 : 20000);
        A.changed(changed);
        return false;
      });
  }

  /* 상태 확인 답에 실린 기록 번호가 달라졌으면 받아 온다 */
  function onHead(h) {
    if (!on || !h) return;
    if (state === 'unsupported') { retryAt = 0; state = 'unknown'; }
    head = h;
    if (h.sid !== S.sy.sid || h.rev !== S.sy.rev || S.pendCur || S.dels.length || S.gone.length || unsynced().length) sync();
  }

  function newConv() {
    S.turns.forEach(function (t) { if (t.st === 'queue') drop(t.id); });
    stash();
    S.conv = newConvId(); S.convAt = Date.now(); S.turns = []; S.cutId = null; S.work = null; S.ended = null; S.pendCur = true;
    A.changed(true);
    retryAt = 0; sync();
  }
  function open(conv) {
    if (!conv || conv === S.conv || A.busy()) return false;
    stash(); show(conv); S.pendCur = true;
    retryAt = 0;
    pullPages(conv).then(function () { A.changed(true); return sync(); }).catch(function () { A.changed(true); });
    return true;
  }
  function remove(conv) {
    if (!conv || conv === S.conv) return;
    var c = S.arch[conv];
    if (c) c.turns.forEach(function (t) { S.gone.push(t.id); });
    delete S.arch[conv];
    S.dels.push(conv);
    S.sy.convs = (S.sy.convs || []).filter(function (x) { return x.id !== conv; });
    A.changed(false);
    retryAt = 0; sync();
  }
  function list() {
    var m = {};
    (S.sy.convs || []).forEach(function (c) { m[c.id] = { id: c.id, title: c.title, ts: c.ts, n: c.n }; });
    Object.keys(S.arch).forEach(function (k) {
      var c = S.arch[k], o = m[k] || (m[k] = { id: k, title: '', ts: 0, n: 0 });
      if (!o.title) o.title = title(c.turns);
      o.ts = Math.max(o.ts || 0, c.ts || 0); o.n = Math.max(o.n || 0, c.turns.length);
    });
    delete m[S.conv];
    S.dels.forEach(function (d) { delete m[d]; });
    return Object.keys(m).map(function (k) { return m[k]; }).sort(function (a, b) { return b.ts - a.ts; });
  }
  /* 이 기기에서만 아는 일(취소·실패·거둔 말)이 생기면 곧 컴퓨터에도 알린다 */
  var dirtyT = 0;
  function dirty() { if (!on || dirtyT) return; dirtyT = setTimeout(function () { dirtyT = 0; retryAt = 0; sync(); }, 600); }
  function removed(t) {
    if (!on || !t) return;
    if ((t.sy || t.sentAt || t.remote) && S.gone.indexOf(t.id) < 0) { S.gone.push(t.id); dirty(); }
    drop(t.id);
  }

  /* 같은 기기의 다른 창(스마트비서 창·자비스 창)이 저장한 것을 덮어쓰지 않게 합친다 */
  function absorb(d) {
    if (!on || !d || !Array.isArray(d.turns)) return false;
    var changed = false, gone = Array.isArray(d.gone) ? d.gone : [];
    gone.forEach(function (i) { if (S.gone.indexOf(i) < 0) S.gone.push(i); });
    (Array.isArray(d.dropped) ? d.dropped : []).forEach(drop);
    if (applyGone(gone.concat(S.dropped))) changed = true;
    (Array.isArray(d.workSkip) ? d.workSkip : []).forEach(function (i) { if (S.workSkip.indexOf(i) < 0) S.workSkip.push(i); });
    if ((d.workEndAt || 0) > (S.workEndAt || 0)) {                  // 다른 창에서 문서 작업을 [그만] 했다
      S.workEndAt = d.workEndAt;
      if (S.work && (S.work.ts || 0) <= d.workEndAt && (d.conv || S.conv) === S.conv) { S.work = null; S.ended = d.ended || null; changed = true; }
    }
    var theirs = d.conv || S.conv;
    if (theirs !== S.conv && (d.convAt || 0) > (S.convAt || 0) && !A.busy()) { stash(); var c = S.arch[theirs]; S.conv = theirs; S.turns = c ? c.turns : []; delete S.arch[theirs]; S.cutId = d.cutId || null; S.work = d.work || null; S.ended = d.ended || null; S.convAt = d.convAt; changed = true; }
    function put(t, conv) {
      if (goneHas(t.id)) return;
      if (conv === S.conv) {
        var l = null, i; for (i = 0; i < S.turns.length; i++) if (S.turns[i].id === t.id) { l = S.turns[i]; break; }
        if (l && !l.remote && rank(l) === 0 && rank(t) === 0) {          // 둘 다 진행 중: 말을 맡은 창의 상태를 따른다
          if (t.win && t.win !== WIN && (!live || live[t.win])) { for (var k in t) if (k.charAt(0) !== '_') l[k] = t[k]; changed = true; }
          return;
        }
        if (mergeTurn(S.turns, t, false)) changed = true; return;
      }
      var c = S.arch[conv] || (S.arch[conv] = { ts: 0, turns: [] });
      mergeTurn(c.turns, t, false); byTime(c.turns); c.ts = Math.max(c.ts || 0, t.ts || 0);
    }
    d.turns.forEach(function (t) { if (t && t.id) put(t, t.conv || theirs); });
    Object.keys(d.arch || {}).forEach(function (k) { ((d.arch[k] || {}).turns || []).forEach(function (t) { if (t && t.id) put(t, k); }); });
    if (d.sy && d.sy.sid === S.sy.sid && d.sy.rev > S.sy.rev) S.sy = d.sy;
    if (changed) byTime(S.turns);
    return changed;
  }

  global.JarvisSync = {
    init: init, sync: sync, soon: soon, onHead: onHead, newConv: newConv, open: open, remove: remove, list: list,
    removed: removed, drop: drop, dirty: dirty, absorb: absorb, state: function () { return state; }, win: WIN, foreign: foreign
  };
})(typeof window !== 'undefined' ? window : this);
