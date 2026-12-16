/* O-1358 리저브 대화 함께 보기 — 1호관 컴퓨터에 보관한 기록을 폰·컴퓨터 앱·PC 창이 같이 본다.
 * 서버는 우편함(kind='credit', op='history')만 지나간다. PC 가 꺼져 있거나 옛 판이면 조용히 이 기기 대화만 쓴다.
 * 이 기기에 있던 대화는 지우지 않고 PC 에 한 번 올린다. 자비스(jarvis-sync.js)와 같은 방식·같은 말. 스위치 CREDIT_SYNC(app.js). */
(function (global) {
  'use strict';
  var PERIOD_MS = 60000, FAST_MS = 3000, ARCH_MAX = 12, ARCH_CHARS = 400000, BATCH_CHARS = 90000;

  function newConvId() { return ('c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 9)).slice(0, 16); }
  function pending(t) { return t.st === 'send' || t.st === 'wait'; }

  /* 컴퓨터가 준 파일 목록(전부, 있는 폴더 포함)에 이 기기가 받은 주소를 옮겨 붙인다 */
  function mergeOuts(local, server) {
    if (!server || !server.length) return local || [];
    var have = {}; (local || []).forEach(function (o) { if (o.url) have[o.name] = o; });
    return server.map(function (o) {
      var n = {}, k; for (k in o) n[k] = o[k];
      var h = have[o.name]; if (h) { n.url = h.url; if (h.at) n.at = h.at; }
      return n;
    });
  }
  /* 기기 목록에 컴퓨터가 준 말 하나를 합친다. 바뀌면 true. mine(t): 이 창이 보내서 받기 확인 중인 말인가 */
  function mergeTurn(list, x, mine) {
    var i, l = null;
    for (i = 0; i < list.length; i++) if (list[i].id === x.id) { l = list[i]; break; }
    if (!l) {
      var n = {}, k; for (k in x) if (k !== 'rev') n[k] = x[k];
      n.q = n.q || ''; n.a = n.a || n.msg || ''; n.remote = 1; n.sy = 1;
      list.push(n);
      return true;
    }
    l.sy = 1;
    if (pending(l) && mine && mine(l)) return false;                 // 받기 확인(poll)에 맡긴다
    if (l.st === 'done' && x.st !== 'done') return false;
    var before = JSON.stringify(l);
    l.st = x.st; l.code = x.code || null;
    ['q', 'model', 'dev', 'ts', 'cost', 'searches', 'files', 'steps', 'canceled', 'late', 'deep', 'kind', 'label', 'atts'].forEach(function (k) {
      if (x[k] !== undefined && x[k] !== null && x[k] !== '' && (l[k] === undefined || l[k] === null || l[k] === '' || k === 'canceled')) l[k] = x[k];
    });
    if (x.a) l.a = x.a; else if (x.msg && x.st === 'err') l.a = l.a || x.msg;
    if (x.outs) l.outs = mergeOuts(l.outs, x.outs);
    l.stopping = x.st === 'wait' ? !!(x.stopping || l.stopping) : false;
    return before !== JSON.stringify(l);
  }
  function byTime(list) { list.sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); }); return list; }
  function wire(t, conv) {
    var o = { id: t.id, conv: conv, q: t.q || '', a: t.a || '', st: t.st, ts: t.ts || 0 };
    ['model', 'cost', 'searches', 'files', 'steps', 'dev'].forEach(function (k) { if (t[k] !== undefined && t[k] !== null) o[k] = t[k]; });
    if (t.atts) o.atts = t.atts.map(function (a) { return { name: a.name }; });
    if (t.outs) o.outs = t.outs.map(function (a) { return { name: a.name, size: a.size }; });
    return o;
  }
  /* 컴퓨터가 준 쪽 하나를 기기 상태 S 에 반영 */
  function applyPage(S, j, mine) {
    var changed = false, goneSet = {};
    (S.gone || []).concat(j.gone || []).forEach(function (i) { goneSet[i] = 1; });
    (j.turns || []).forEach(function (x) {
      if (!x || !x.id || goneSet[x.id] || (S.dels || []).indexOf(x.conv) >= 0) return;
      if (x.conv === S.conv) { if (mergeTurn(S.turns, x, mine)) changed = true; return; }
      var c = S.arch[x.conv] || (S.arch[x.conv] = { ts: 0, turns: [] });
      mergeTurn(c.turns, x, mine); byTime(c.turns); c.ts = Math.max(c.ts || 0, x.ts || 0);
    });
    var keep = function (t) { return !goneSet[t.id] || (pending(t) && mine && mine(t)); };
    var n = S.turns.length; S.turns = S.turns.filter(keep); if (n !== S.turns.length) changed = true;
    Object.keys(S.arch).forEach(function (c) { S.arch[c].turns = S.arch[c].turns.filter(keep); if (!S.arch[c].turns.length) delete S.arch[c]; });
    if (changed) byTime(S.turns);
    return changed;
  }
  function unsynced(S) {
    var out = [];
    function take(t, conv) { if (t.st === 'done' && !t.sy && !t.remote) out.push({ t: t, w: wire(t, conv) }); }
    Object.keys(S.arch || {}).forEach(function (c) { S.arch[c].turns.forEach(function (t) { take(t, c); }); });
    S.turns.forEach(function (t) { take(t, S.conv); });
    return out;
  }
  /* 화면에 보이는 마지막 끝난 말의 번호(알림 말 빼고) — 「응」이 최신 화면에서 온 것인지 PC 가 가른다.
     실패로 끝난 말은 컴퓨터 기록에 있는 것만 센다(이 기기에서만 실패한 말은 컴퓨터가 모른다). */
  function lastDoneId(turns, except) {
    for (var i = turns.length - 1; i >= 0; i--) { var t = turns[i]; if ((t.st === 'done' || (t.st === 'err' && (t.sy || t.remote))) && !t.kind && t.id !== except) return t.id; }
    return '';
  }

  function onPc(t) { return !!(t.remote || t.sy || t.st === 'err'); }
  /* 저장 공간이 모자랄 때 한 단계씩 덜어 낸다. 아직 컴퓨터에 안 올린 말은 건드리지 않는다. 더 덜 것이 없으면 false */
  function shed(S) {
    var keys = Object.keys(S.arch || {}).filter(function (k) { return S.arch[k].turns.every(onPc); });
    if (keys.length) { keys.sort(function (a, b) { return (S.arch[a].ts || 0) - (S.arch[b].ts || 0); }); delete S.arch[keys[0]]; return true; }
    for (var i = 0; i < S.turns.length - 10; i++) if (onPc(S.turns[i])) { S.turns.splice(i, 1); return true; }
    return false;
  }

  var Pure = { shed: shed, mergeTurn: mergeTurn, mergeOuts: mergeOuts, applyPage: applyPage, unsynced: unsynced, lastDoneId: lastDoneId, wire: wire, byTime: byTime, newConvId: newConvId };
  global.CreditSyncPure = Pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = Pure;
  if (!global.document) return;

  var A = null, on = false, running = false, again = false, lastAt = 0, retryAt = 0, head = null, state = 'unknown', dirtyT = 0;
  var WIN = 'w' + Math.random().toString(36).slice(2, 9), LOCK = 'cr-win-', live = null;
  var locks = !!(global.navigator && global.navigator.locks && global.navigator.locks.query);
  function S() { return A.S(); }
  function foreign(t) { return !!(on && locks && t && t.win && t.win !== WIN && (!live || live[t.win])); }
  function mine(t) { return !t.remote && !foreign(t); }
  function refreshWins() {
    if (!locks) return;
    global.navigator.locks.query().then(function (q) {
      var m = {}, first = !live; (q.held || []).forEach(function (l) { if (String(l.name).indexOf(LOCK) === 0) m[String(l.name).slice(LOCK.length)] = 1; });
      live = m; if (first) A.changed(false);
    }).catch(function () {});
  }
  function init(api) {
    A = api; on = true;
    var s = S();
    if (!s.arch) s.arch = {};
    if (!s.gone) s.gone = [];
    if (!s.dels) s.dels = [];
    if (!s.sy) s.sy = { sid: '', rev: 0, convs: [] };
    if (locks) {
      global.navigator.locks.request(LOCK + WIN, function () { return new Promise(function () {}); });
      setTimeout(refreshWins, 0); setInterval(refreshWins, 4000);
    }
    document.addEventListener('visibilitychange', function () { if (!document.hidden) soon(); });
    global.addEventListener('focus', soon);
    global.addEventListener('online', function () { retryAt = 0; soon(); });
    setInterval(function () {
      if (!A.isOpen() || document.hidden) return;
      var waiting = S().turns.some(function (t) { return pending(t) && !mine(t); });
      if (Date.now() - lastAt >= (waiting ? FAST_MS : PERIOD_MS)) sync();
    }, 1000);
    return true;
  }
  function soon() { if (A && A.isOpen() && Date.now() - lastAt > 3000) sync(); }

  /* 우편함 한 번 왕복 → 컴퓨터가 준 JSON */
  function call(o) {
    var b = A.bridge(), id = A.uuid(), tok = A.uuid(), t0 = Date.now();
    o.id = id; o.token = tok; o.op = 'history'; o.watch = true;
    if (o.note == null) o.note = '';
    return b.sendCredit(o).then(function () {
      return new Promise(function (ok, no) {
        (function look() {
          b.poll(id, tok).then(function (res) {
            var r = A.parseRes(res);
            if (r && (r.status === 'done' || r.status === 'rejected')) {
              if (r.code) return no({ code: r.code });
              var j = null; try { j = JSON.parse(r.text); } catch (e) {}
              if (!j) return no({ code: 'empty' });
              if ((j.turns && j.turns.length) || (j.convs && j.convs.length)) A.ack(id);      // 글이 실린 줄은 바로 지운다
              return ok(j);
            }
            if (Date.now() - t0 > 20000) return no({ code: 'timeout' });
            setTimeout(look, 700);
          }, function () { if (Date.now() - t0 > 20000) return no({ code: 'offline' }); setTimeout(look, 1500); });
        })();
      });
    });
  }
  function pullPages(conv) {
    var since = conv ? 0 : (S().sy.rev || 0), sid = S().sy.sid, changed = false, pages = 0;
    function one() {
      return call({ act: 'pull', since: since, sid: sid, conv: conv || '' }).then(function (j) {
        var s = S();
        if (sid && j.sid !== sid) {                              // 컴퓨터 기록이 새로 만들어짐 → 이 기기 것을 다시 올린다
          s.turns.forEach(function (t) { if (!t.remote) t.sy = 0; });
          Object.keys(s.arch).forEach(function (c) { s.arch[c].turns.forEach(function (t) { if (!t.remote) t.sy = 0; }); });
        }
        sid = j.sid;
        if (applyPage(s, j, mine)) changed = true;
        head = { sid: j.sid, rev: j.rev, cur: j.cur };
        if (!conv) { s.sy.sid = j.sid; s.sy.rev = j.more ? j.upto : j.rev; s.sy.convs = j.convs || []; }
        var moved = j.upto > since; since = j.upto;
        if (j.more && moved && ++pages < 30) return one();
        return changed;
      });
    }
    return one();
  }
  function seen(j) { head = { sid: j.sid, rev: j.rev, cur: j.cur }; }
  function pushAll() {
    var list = unsynced(S()), gone = S().gone.slice(0, 400), sent = 0;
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
        part.forEach(function (p) {
          if (!ok[p.w.id]) return;                               // 컴퓨터가 받았다고 한 것만 「옮김」
          p.t.sy = 1; sent++;
          if (j.alias && j.alias[p.t.id]) p.t.id = j.alias[p.t.id];
        });
        S().gone = S().gone.filter(function (i) { return !(ok[i] && g.indexOf(i) >= 0); });
        seen(j);
        return next();
      });
    }
    return next();
  }
  function pushChoices() {
    var p = Promise.resolve();
    S().dels.slice().forEach(function (conv) {
      p = p.then(function () { return call({ act: 'del', conv: conv }).then(function (j) { S().dels = S().dels.filter(function (c) { return c !== conv; }); seen(j); }); });
    });
    return p.then(function () {
      if (!S().pendCur) return;
      var conv = S().conv;
      return call({ act: 'switch', conv: conv }).then(function (j) { if (S().conv === conv) S().pendCur = false; seen(j); });
    });
  }
  function title(turns) { for (var i = 0; i < turns.length; i++) if (turns[i].q) return String(turns[i].q).replace(/\s+/g, ' ').slice(0, 40); return ''; }
  function stash() {
    var s = S();
    if (s.turns.length) s.arch[s.conv] = { ts: s.turns[s.turns.length - 1].ts || Date.now(), turns: s.turns };
    else delete s.arch[s.conv];
  }
  function show(conv) {
    var s = S(), c = s.arch[conv];
    s.turns = c ? c.turns : []; s.conv = conv; delete s.arch[conv];
    A.changed(true);
  }
  function trimArch() {
    var s = S(), chars = 0;
    Object.keys(s.arch).sort(function (a, b) { return (s.arch[b].ts || 0) - (s.arch[a].ts || 0); }).forEach(function (k, i) {
      var c = s.arch[k];
      c.turns.forEach(function (t) { chars += (t.q || '').length + (t.a || '').length; });
      if ((i >= ARCH_MAX || chars > ARCH_CHARS) && c.turns.every(function (t) { return t.remote || t.sy || t.st === 'err'; })) delete s.arch[k];   // 컴퓨터에 있는 것만 덜어 낸다
    });
  }
  function followCur() {
    var s = S();
    if (!head || !head.cur || s.pendCur || head.cur === s.conv || s.dels.indexOf(head.cur) >= 0) return Promise.resolve();
    if (A.holding()) return Promise.resolve();                   // 답을 받는 중·쓰던 글·붙인 파일이 있으면 화면을 바꾸지 않는다
    var had = s.turns.length;
    stash(); show(head.cur);
    if (had) A.toast('다른 기기에서 이어 가는 대화를 보여 드려요. 앞 대화는 「지난 대화」에 있어요.', 4000);
    return S().turns.length ? Promise.resolve() : pullPages(head.cur).then(function () { A.changed(true); });
  }
  function sync() {
    if (!on || !A.ready()) return Promise.resolve(false);
    if (Date.now() < retryAt) return Promise.resolve(false);
    if (running) { again = true; return Promise.resolve(false); }
    running = true; lastAt = Date.now();
    var changed = false;
    return pullPages('').then(function (c) { changed = c; return pushChoices(); })
      .then(pushAll)
      .then(function (n) { return (n || (head && head.rev > S().sy.rev)) ? pullPages('').then(function (c) { changed = c || changed; }) : null; })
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
  /* 상태 확인 답에 실린 기록 번호가 달라졌으면 받아 온다. h 가 없으면 PC 쪽 통합이 꺼진 것 */
  function onHead(h) {
    if (!on) return;
    if (!h) { state = 'unsupported'; retryAt = Date.now() + 60000; return; }
    if (state === 'unsupported') { retryAt = 0; state = 'unknown'; }
    head = h;
    var s = S();
    if (h.sid !== s.sy.sid || h.rev !== s.sy.rev || s.pendCur || s.dels.length || s.gone.length || unsynced(s).length) sync();
  }
  function newConv() {
    stash();
    var s = S(); s.conv = newConvId(); s.turns = []; s.pendCur = true;
    A.changed(true);
    retryAt = 0; sync();
  }
  function open(conv) {
    if (!conv || conv === S().conv || A.busy()) return false;
    stash(); show(conv); S().pendCur = true;
    retryAt = 0;
    pullPages(conv).then(function () { A.changed(true); return sync(); }).catch(function () { A.changed(true); });
    return true;
  }
  function remove(conv) {
    var s = S();
    if (!conv || conv === s.conv) return;
    var c = s.arch[conv];
    if (c) c.turns.forEach(function (t) { s.gone.push(t.id); });
    delete s.arch[conv];
    s.dels.push(conv);
    s.sy.convs = (s.sy.convs || []).filter(function (x) { return x.id !== conv; });
    A.changed(false);
    retryAt = 0; sync();
  }
  function list() {
    var s = S(), m = {};
    (s.sy.convs || []).forEach(function (c) { m[c.id] = { id: c.id, title: c.title, ts: c.ts, n: c.n }; });
    Object.keys(s.arch).forEach(function (k) {
      var c = s.arch[k], o = m[k] || (m[k] = { id: k, title: '', ts: 0, n: 0 });
      if (!o.title) o.title = title(c.turns);
      o.ts = Math.max(o.ts || 0, c.ts || 0); o.n = Math.max(o.n || 0, c.turns.length);
    });
    delete m[s.conv];
    s.dels.forEach(function (d) { delete m[d]; });
    return Object.keys(m).map(function (k) { return m[k]; }).sort(function (a, b) { return b.ts - a.ts; });
  }
  function removed(id) { if (!on || !id) return; if (S().gone.indexOf(id) < 0) S().gone.push(id); }
  function later() { if (!on || dirtyT) return; dirtyT = setTimeout(function () { dirtyT = 0; retryAt = 0; sync(); }, 800); }

  /* ---- 「지난 대화」 ---- */
  var sheet = null;
  function esc(x) { return String(x == null ? '' : x).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function closeSheet() { if (sheet) { sheet.remove(); sheet = null; } }
  function openSheet(html) {
    closeSheet();
    sheet = document.createElement('div'); sheet.className = 'cr-sheet';
    sheet.innerHTML = '<div class="cr-sh-bg" data-sh="close"></div><div class="cr-sh-box" role="dialog" aria-modal="true">' + html + '</div>';
    sheet.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-sh]'); if (!b) return;
      var v = b.getAttribute('data-sh'), i = v.indexOf(':'), k = i < 0 ? v : v.slice(0, i), id = i < 0 ? '' : v.slice(i + 1);
      if (k === 'close') return closeSheet();
      if (k === 'back') return showList();
      if (k === 'conv') { closeSheet(); if (A.busy()) A.toast('답하는 중에는 다른 대화로 갈 수 없어요', 3000); else open(id); return; }
      if (k === 'cdel') return openSheet('<div class="cr-sh-t">이 대화를 지울까요?</div><div class="cr-sh-d">폰과 컴퓨터의 「지난 대화」에서 없어져요.</div><div class="cr-sh-a"><button type="button" class="cr-sh-btn main" data-sh="cdelok:' + esc(id) + '">지우기</button><button type="button" class="cr-sh-btn" data-sh="back">그만두기</button></div>');
      if (k === 'cdelok') { remove(id); return showList(); }
    });
    document.body.appendChild(sheet);
  }
  function when(ts) { if (!ts) return ''; var d = new Date(ts); return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function showList() {
    var l = list(), h = '<div class="cr-sh-t">지난 대화</div><div class="cr-sh-d">' + esc(state === 'ok' || state === 'unknown' ? '1호관 컴퓨터에 보관해 폰과 컴퓨터에서 같이 봐요.' : '1호관 컴퓨터에 닿지 않아 이 기기에 있는 것만 보여요.') + '</div>';
    if (!l.length) h += '<div class="cr-sh-d">아직 지난 대화가 없어요.</div>';
    h += '<div class="cr-sh-list">' + l.map(function (c) {
      return '<div class="cr-sh-row"><button type="button" class="cr-sh-conv" data-sh="conv:' + esc(c.id) + '"><b>' + esc(c.title || '(제목 없음)') + '</b><span>' + esc(when(c.ts)) + (c.n ? ' · 말 ' + c.n + '개' : '') + '</span></button><button type="button" class="cr-sh-x" data-sh="cdel:' + esc(c.id) + '" aria-label="지우기">×</button></div>';
    }).join('') + '</div><div class="cr-sh-a"><button type="button" class="cr-sh-btn" data-sh="close">닫기</button></div>';
    openSheet(h);
  }

  global.CreditSync = {
    init: init, sync: sync, soon: soon, later: later, onHead: onHead, newConv: newConv, open: open, remove: remove, list: list, showList: function () { retryAt = 0; showList(); sync().then(function () { if (sheet && sheet.querySelector('.cr-sh-list')) showList(); }); },
    closeSheet: closeSheet, removed: removed, foreign: foreign, win: WIN, state: function () { return state; }
  };
})(typeof window !== 'undefined' ? window : this);
