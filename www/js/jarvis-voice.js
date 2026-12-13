/* ============================================================================
 * jarvis-voice.js — 「자비스」 방에서 말로 대화하기 + 자비스 목소리 고르기 (O-1282, v10.65)
 *
 * 하는 일
 *   · 입력 줄의 🎙 을 누르면 「말로 대화」가 켜진다: 폰 안 받아쓰기(KSpeech)로 말을 글로 바꿔(소리 파일은 어디로도 올라가지 않는다)
 *     자비스에게 보내고(meta.speak=1), 자비스 PC 가 문장마다 만들어 올린 목소리 조각(summary_json.voice_parts)을 차례로 틀고, 끝나면 다시 듣는다.
 *   · 목소리 후보(여자8·여자7·남자2·남자4)는 PC 가 status 답에 실어 보낸다(summary_json.voice). 이 칸이 없으면(옛 PC·꺼 둠) 🎙·목소리 칩·줄은 그려지지 않는다.
 *   · 고른 목소리는 PC 한 곳(jarvis_voice_choice.json)에 둔다 — 이 앱은 번호(vid)만 보낸다.
 * 구조: jarvis-chat.js 가 init 끝에서 attach(api) 를 부른다. 이 파일이 없거나 오류가 나면 자비스 방은 v10.64 와 똑같이 글로만 쓴다.
 * 끄는 법: app.js 의 스위치 JARVIS_VOICE='off'(이 파일이 불리지 않음) · PC 의 jarvis_responder.voice.OFF(칸이 안 내려와 🎙 이 사라짐).
 * 마이크: 케이 음성 대화·건강 「말로 기록」·수정 요청 받아쓰기와 동시에 켜지지 않는다(양쪽 모두 막고 한 줄 안내).
 * v10.66(O-1291): 들은 말은 jarvis-fix.js 의 낱말표로 고쳐 보낸다(고친 곳은 보낸 말풍선 아래에 알림). 답하는 중에도 🎙을 눌러 말할 수 있고,
 *   그 말은 줄에 서서 앞 답이 끝나면 간다. 소리가 나오는 동안 마이크가 꺼져 있는 것은 그대로다(스피커 소리를 자기 말로 알아듣지 않게 — 「건너뛰기」를 누르면 바로 듣는다).
 * ==========================================================================*/
(function (global) {
  'use strict';

  var KEY = 'smart_jarvis_voice_v1';
  var ENDWAIT_KEY = 'smart_convo_endwait';
  var ENDWAIT = { short: 1200, normal: 2000, long: 3000 };      // 앱 공통 「말 끝 기다림」(케이 음성 대화와 같은 값 · 이 줄에는 따로 칩을 두지 않는다)
  var NOSPEECH_MS = 8000, MAX_MS = 60000, FINAL_WAIT_MS = 1200, LOUD_DB = 5;
  var MAX_MISS = 2, MAX_ERR = 3;

  function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
  function now() { return Date.now(); }
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  var A = null;                       // jarvis-chat.js 가 내려 주는 도구 모음
  var KS = null, KV = null;
  var V = {
    rows: null, sel: 0, say: '',       // PC 가 내려 준 후보
    on: false, mode: 'idle',           // idle | listen | think | speak | note
    turn: null, errs: 0, miss: 0, note: '', noteT: 0,
    skip: false, onDevice: null, listenersOn: false, cap: null,
    watchT: 0, sheet: false, rendering: false, pick: 0, sample: null,
    q: [], cur: null, finalSeen: false, playedAny: false, playFailNote: false
  };
  var L = null;                       // 지금 듣는 중인 받아쓰기 상태
  var seen = false;
  var el = {};

  /* ---- 저장(폰 안에만): 목소리 고르는 창을 처음 한 번 열었는지 ---- */
  function load() { try { var d = JSON.parse(localStorage.getItem(KEY) || 'null'); if (isObj(d)) seen = !!d.seen; } catch (e) {} }
  function save() { try { localStorage.setItem(KEY, JSON.stringify({ v: 1, seen: seen })); } catch (e) {} }

  function endMs() { var m = 'normal'; try { m = localStorage.getItem(ENDWAIT_KEY) || 'normal'; } catch (e) {} return ENDWAIT[m] || ENDWAIT.normal; }
  function calm() { try { return !!(A && A.calm && A.calm()); } catch (e) { return false; } }
  function available() { return !!(V.rows && V.rows.length); }
  function rowOf(id) { for (var i = 0; V.rows && i < V.rows.length; i++) if (V.rows[i].i === id) return V.rows[i]; return null; }
  function selRow() { return rowOf(V.sel) || (V.rows && V.rows[0]) || null; }

  /* =====================================================================
   * 1. PC 가 내려 준 칸 받기(status 답) → 🎙 · 칩 그리기
   * ===================================================================*/
  function onStatus(v) {
    var had = available();
    if (isObj(v) && v.on && Array.isArray(v.rows) && v.rows.length) {
      var rows = [];
      v.rows.forEach(function (r) {
        if (isObj(r) && isFinite(Number(r.i)) && r.n) rows.push({ i: Number(r.i), n: String(r.n), s: String(r.s || ''), k: !!r.k, g: r.g === 'm' ? 'm' : 'f' });
      });
      V.rows = rows.length ? rows : null;
      V.sel = Number(v.sel) || (rows[0] && rows[0].i) || 0; V.say = String(v.say || '');
    } else {
      V.rows = null;
      if (V.on) endVoice('gone', '지금은 말로 대화를 쓸 수 없어요 · 글로 이야기해 주세요');
    }
    if (V.sheet && !V.rendering) { /* 고르는 중이면 표시만 갱신 */ }
    paint();
    if (had !== available() && A && A.refreshIntro) A.refreshIntro();
  }
  function fixOn() { return !!(A && A.fixOn && A.fixOn() && global.JarvisFix); }
  function noteLine() {        // 「알아 두세요」 에 들어갈 마이크 안내(칸이 없으면 글만 말로 적는다는 안내만)
    if (available()) return '🎙을 누르면 자비스와 말로 주고받아요. 키보드의 마이크는 글만 말로 적어 줘요. 말하는 목소리는 자비스 AI 음성이에요.' + (fixOn() ? ' 말씀하신 것은 정해 둔 낱말표로 고쳐서 보내요(자비스 AI로 고치기는 다음 판).' : '');
    return '키보드의 마이크를 누르면 글을 말로 적을 수 있어요.';
  }

  /* =====================================================================
   * 2. 화면: 🎙 단추 · 목소리 칩 · 줄
   * ===================================================================*/
  var ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  function mount() {
    var bar = A.root.querySelector('.jv-bar-in'), top = A.root.querySelector('.jv-top');
    if (!bar || !top || el.mic) return;
    el.mic = document.createElement('button'); el.mic.type = 'button'; el.mic.id = 'jvMic'; el.mic.className = 'jv-mic'; el.mic.hidden = true;
    el.mic.setAttribute('aria-label', '자비스와 말로 대화하기'); el.mic.setAttribute('aria-pressed', 'false'); el.mic.innerHTML = ICON;
    el.mic.addEventListener('click', onMic);
    var send = $('jvSend'); bar.insertBefore(el.mic, send);
    el.strip = document.createElement('div'); el.strip.id = 'jvVoice'; el.strip.className = 'jv-vstrip'; el.strip.hidden = true; el.strip.setAttribute('role', 'status'); el.strip.setAttribute('aria-live', 'polite');
    el.strip.addEventListener('click', function (ev) {
      var b = ev.target.closest ? ev.target.closest('[data-v]') : null; if (!b) return;
      var a = b.getAttribute('data-v');
      if (a === 'end') endVoice('manual'); else if (a === 'skip') skip(); else if (a === 'voice') openSheet(false);
    });
    bar.insertBefore(el.strip, bar.firstChild);
    el.chip = document.createElement('button'); el.chip.type = 'button'; el.chip.id = 'jvVoiceChip'; el.chip.className = 'jv-vchip'; el.chip.hidden = true;
    el.chip.addEventListener('click', function () { openSheet(false); });
    top.appendChild(el.chip);
  }
  function stripHtml() {
    var m = V.mode, h = '';
    var t = V.turn, wave = '<span class="jv-wv" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
    if (m === 'listen') {
      var tx = L && L.s && global.KVad ? KVad.sttText(L.s) : '';
      if (tx.length > 44) tx = '…' + tx.slice(-42);
      h = wave + '<span class="jv-vt"><b>듣고 있어요</b><small>' + esc(tx || '말씀하세요 · 말이 끝나면 자동으로 보내요') + '</small>' +
          (V.onDevice === false && !tx ? '<small class="pv">이 폰은 말을 글로 바꿀 때 인터넷 인식 서비스를 써요</small>' : '') + '</span>';
    } else if (m === 'think') {
      var p = '자비스가 생각하고 있어요';
      if (t && t.prog === 'loading' && A.progressText) p = A.progressText('loading', '12b', (now() - (t.sentAt || t.ts)) / 1000);
      else if (t && t.prog === 'switching' && A.progressText) p = A.progressText('switching', '12b', (now() - (t.sentAt || t.ts)) / 1000);
      h = '<span class="jv-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="jv-vt"><b>' + esc(p) + '</b>' + (hint35() ? '<small>' + hint35() + '</small>' : '') + '</span>';
    } else if (m === 'speak') {
      h = wave + '<span class="jv-vt"><b>말하고 있어요</b><small>자비스 AI 음성' + (hint35() ? ' · ' + hint35() : '') + '</small></span><button type="button" class="jv-vb" data-v="skip">건너뛰기</button>';
    } else if (m === 'note') {
      h = '<span class="jv-vt"><b>' + esc(V.note) + '</b></span>';
    }
    if (m !== 'idle' && m !== 'note') h += '<button type="button" class="jv-vb end" data-v="end">끝내기</button>';
    return h;
  }
  function hint35() { return (A && A.model && A.model() === '35b') ? '말로 할 땐 빠르게 답해요' : ''; }
  function paint() {
    if (!el.mic) return;
    var ok = available();
    el.mic.hidden = !ok;
    el.mic.setAttribute('aria-pressed', V.on ? 'true' : 'false');
    el.mic.classList.toggle('on', V.on);
    el.strip.hidden = !(ok && V.mode !== 'idle');
    el.strip.setAttribute('data-m', V.mode);
    if (!el.strip.hidden) el.strip.innerHTML = stripHtml();
    el.chip.hidden = !ok;
    if (ok) { var r = selRow(); el.chip.textContent = '🔊 ' + (r ? r.n : '목소리'); el.chip.setAttribute('aria-label', '자비스 목소리 고르기 — 지금 ' + (r ? r.n : '')); }
  }
  function setMode(m, note) {
    V.mode = m;
    if (m === 'note') { V.note = note || ''; }
    paint();
  }
  function flash(text, ms) {            // 줄에 한 줄 안내(말로 대화가 꺼진 상태에서도 잠깐 보인다)
    V.on = false;
    setMode('note', text); paint();
    if (V.noteT) clearTimeout(V.noteT);
    V.noteT = setTimeout(function () { V.noteT = 0; if (!V.on) setMode('idle'); }, ms || 4500);
  }

  /* =====================================================================
   * 3. 받아쓰기(폰 안) — 케이 음성 대화와 같은 플러그인·같은 판정 함수
   * ===================================================================*/
  function plugin() {
    if (KS) return KS;
    try { if (global.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform() && Capacitor.Plugins) KS = Capacitor.Plugins.KSpeech || null; } catch (e) { KS = null; }
    return KS;
  }
  function ensureListeners() {
    if (V.listenersOn) return; V.listenersOn = true;
    try {
      KS.addListener('partial', function (e) { if (!L || !L.on || L.finishing) return; if (KVad.sttPartial(L.s, e && e.text, now())) paint(); });
      KS.addListener('segment', function (e) { if (!L || !L.on || L.finishing) return; KVad.sttSegment(L.s, (e && e.text) || '', now()); paint(); });
      KS.addListener('rms', function (e) { if (!L || !L.on || L.finishing) return; KVad.sttRms(L.s, Number(e && e.db), now(), LOUD_DB); });
      KS.addListener('speech', function () { if (L && L.on && L.s) L.s.lastLoud = now(); });
      KS.addListener('final', function (e) {
        if (!L || !L.on) return;
        if (!L.finishing) { KVad.sttSegment(L.s, (e && e.text) || '', now()); paint(); return; }
        KVad.sttSegment(L.s, (e && e.text) || '', now()); done();
      });
      KS.addListener('error', function (e) { if (L && L.on) onErr(e || {}); });
    } catch (e) {}
  }
  function micConflict() {            // 같은 마이크를 쓰는 다른 기능이 켜져 있나 — 있으면 이유 글을 돌려준다
    try { return (A.micBusy && A.micBusy()) || ''; } catch (e) { return ''; }
  }
  function hearing() { return !!(L && L.on); }
  function relisten(ms) { setTimeout(function () { if (V.on && !hearing()) listen(); }, ms); }
  function listen() {
    if (!V.on || hearing()) return;
    if (document.hidden || !A.isOpen()) { endVoice('leave'); return; }
    var c = micConflict();
    if (c) { endVoice('busy', c); return; }
    if (!plugin()) { endVoice('nokey', '이 폰에서는 말로 대화를 쓸 수 없어요'); return; }
    ensureListeners();
    var go = function () {
      if (!V.on) return;
      var w = endMs();
      L = { on: true, s: KVad.sttNew(now()), timer: null, finishing: false, finWait: null, why: '' };
      V.skip = false; setMode('listen');
      var me = L;
      var so = { lang: 'ko-KR', partial: true, continuous: true, muteRestart: false, sfx: 'soft', completeMs: w + 1500, possiblyMs: w + 1000, minMs: 3000 };
      if (fixOn()) { try { so.hints = JarvisFix.hints(); } catch (e) {} }       // 낱말표의 바른말을 인식기에 미리 알려 준다(안드로이드 13+ 인식기가 받아 줄 때만 효과)
      KS.start(so)
        .then(function (r) { if (me === L && r && typeof r.onDevice === 'boolean') { V.onDevice = r.onDevice; paint(); } })
        .catch(function (e) { if (me === L) onErr({ reason: (e && e.code) || 'start' }); });
      L.timer = setInterval(tick, 150);
    };
    if (V.cap === null) {
      KS.available().then(function (r) { V.cap = !!(r && r.available); V.onDevice = !!(r && r.onDevice); if (!V.cap) endVoice('nokey', '이 폰에서는 말로 대화를 쓸 수 없어요'); else go(); })
        .catch(function () { V.cap = false; endVoice('nokey', '이 폰에서는 말로 대화를 쓸 수 없어요'); });
    } else if (V.cap) go(); else endVoice('nokey', '이 폰에서는 말로 대화를 쓸 수 없어요');
  }
  function cleanupL() { if (L) { if (L.timer) clearInterval(L.timer); if (L.finWait) clearTimeout(L.finWait); L.on = false; L.finishing = false; L.timer = L.finWait = null; } }
  function cancelL() { cleanupL(); try { KS && KS.cancel(); } catch (e) {} }
  function tick() {
    if (!L || !L.on || L.finishing) return;
    if (document.hidden || !A.isOpen()) { cancelL(); endVoice('leave'); return; }
    var r = KVad.sttCheck(L.s, now(), { endMs: endMs(), noSpeechMs: NOSPEECH_MS, maxMs: MAX_MS });
    if (r === 'quiet' || r === 'max') finishL(r);
    else if (r === 'nospeech') { cancelL(); missed(); }
  }
  function finishL(why) {
    if (!L || !L.on || L.finishing) return;
    L.finishing = true; L.why = why;
    if (L.timer) { clearInterval(L.timer); L.timer = null; }
    try { KS.stop(); } catch (e) {}
    L.finWait = setTimeout(function () { try { KS.cancel(); } catch (e) {} done(); }, FINAL_WAIT_MS);
  }
  function onErr(e) {
    var why = String(e.reason || ''), has = !!(L && KVad.sttText(L.s));
    if (L && L.finishing) { if (has) done(); else { cancelL(); missed(); } return; }
    if (why === 'nospeech' || why === 'nomatch') { if (has) { L.finishing = true; done(); } else { cancelL(); missed(); } return; }
    if (why === 'recording') { cancelL(); endVoice('busy', '회의 녹음 중이라 말로 대화를 쓸 수 없어요'); return; }
    if (has) { L.finishing = true; done(); return; }
    cancelL();
    if (why === 'permission') { endVoice('perm', '마이크를 쓸 수 없어요 · 폰 설정에서 마이크 권한을 확인해 주세요'); return; }
    V.errs++;
    if (V.errs >= MAX_ERR) endVoice('err', '잘 안 들려서 말로 대화를 멈췄어요 · 다시 눌러 주세요'); else setTimeout(listen, 700);
  }
  function missed() {
    if (!V.on) return;
    V.miss++;
    if (V.miss >= MAX_MISS) { endVoice('quiet', '말씀이 없어 말로 대화를 멈췄어요 · 다시 눌러 주세요'); return; }
    setTimeout(listen, 400);
  }
  function done() {
    if (!L || !L.on) return;
    var s = L.s; cleanupL();
    if (s.cur) KVad.sttSegment(s, '', now());
    var text = KVad.sttText(s);
    if (!text) { missed(); return; }
    V.miss = 0; V.errs = 0;
    sendTurn(text);
  }

  /* =====================================================================
   * 4. 보내고 · 받고 · 틀기
   * ===================================================================*/
  function sendTurn(text) {
    var inp = A.el && A.el.input, keep = inp ? inp.value : '';
    var so = { speak: true, heard: text };
    if (fixOn()) { try { var fx = JarvisFix.fix(text); if (fx && fx.text) { text = fx.text; so.fixes = fx.changes; so.filler = fx.filler; } } catch (e) {} }
    var ok = A.send(text, so);
    if (inp) { inp.value = keep; try { inp.dispatchEvent(new Event('input')); } catch (e) {} }
    if (!ok) { endVoice('sendfail'); return; }
    V.turn = A.lastTurn(); V.finalSeen = false; V.playedAny = false; V.playFailNote = false;
    stopSound(); setMode('think');
  }
  function onTurn(t, r, final) {
    if (!V.on || t !== V.turn) return;
    if (V.skip) { if (final) onSkippedFinal(t); return; }
    var sj = r && r.sj || {}, parts = Array.isArray(sj.voice_parts) ? sj.voice_parts : [];
    var n = t._vn || 0, i;
    for (i = n; i < parts.length; i++) {
      var p = parts[i]; if (!isObj(p) || typeof p.u !== 'string' || !/^https:\/\//.test(p.u)) continue;
      var a = new Audio(); a.preload = 'auto'; a.src = p.u;
      V.q.push({ a: a, i: i });
    }
    t._vn = parts.length;
    if (final) {
      V.finalSeen = true;
      var f = Number(sj.voice_fail);
      if (!parts.length) {
        if (f === -2) flashKeep('지금은 말하기가 꺼져 있어요 · 글로만 답해요');
        else if (f !== 0 && f === f) flashKeep('목소리를 만들지 못했어요 · 글로만 답해요');
      }
    }
    pump();
    afterEnd();
  }
  function flashKeep(text) { V.note = text; V.mode = 'note'; paint(); }
  function onDrop(t) {            // 줄에 서 있던 내 말이 지워지거나 입력칸으로 돌아갔다 — 기다리던 입 띠를 풀고 다시 듣는다
    if (!V.on || t !== V.turn) return;
    V.turn = null; V.finalSeen = false; relisten(300);
  }
  function onFail(t) {
    if (!V.on || t !== V.turn) return;
    V.errs++; V.finalSeen = true; stopSound();
    if (V.errs >= MAX_ERR) { endVoice('err', '답을 못 받아서 말로 대화를 멈췄어요 · 다시 눌러 주세요'); return; }
    flashKeep('답을 받지 못했어요 · 다시 말씀해 주세요');
    relisten(2600);
  }
  function pump() {
    if (V.cur || !V.q.length || !V.on) return;
    var it = V.q.shift(); V.cur = it;
    var a = it.a, ended = false;
    function next() {
      if (ended) return; ended = true; if (V.cur === it) V.cur = null; pump();
      if (V.on && !V.cur && !V.q.length && !V.finalSeen && V.mode === 'speak') setMode('think');     // 다음 문장을 기다리는 동안은 「생각하고 있어요」
      afterEnd();
    }
    a.onended = next;
    a.onerror = function () { V.playFailNote = true; next(); };
    var pr; try { pr = a.play(); } catch (e) { pr = Promise.reject(e); }
    if (pr && pr.then) pr.then(function () { if (V.on && V.cur === it) { V.playedAny = true; setMode('speak'); } }, function () {
      if (!V.playFailNote) { V.playFailNote = true; A.toast('소리를 틀지 못했어요 · 글로 보여 드려요', 3200); }
      next();
    });
  }
  function afterEnd() {      // 답이 다 끝나고 소리도 다 틀었으면 다시 듣는다
    if (!V.on || !V.finalSeen || V.cur || V.q.length) return;
    if (hearing()) return;
    V.turn = null;
    relisten(V.mode === 'note' ? 2600 : 350);
  }
  function stopSound() {
    try { if (V.cur && V.cur.a) { V.cur.a.onended = V.cur.a.onerror = null; V.cur.a.pause(); } } catch (e) {}
    V.cur = null;
    V.q.forEach(function (it) { try { it.a.onended = it.a.onerror = null; it.a.removeAttribute('src'); it.a.load(); } catch (e) {} });
    V.q = [];
  }
  function skip() {
    if (!V.on) return;
    V.skip = true; stopSound();
    if (V.turn) { var f = V.finalSeen; if (f) { V.turn = null; relisten(200); } else setMode('think'); }
    else relisten(200);
    A.toast('건너뛰었어요 · 답은 글로 남아 있어요', 2200);
  }
  /* 건너뛴 턴의 답이 끝나면 다시 듣는다 */
  function onSkippedFinal(t) { if (V.on && t === V.turn && V.skip) { V.turn = null; V.skip = false; relisten(300); } }

  /* =====================================================================
   * 5. 켜기 · 끄기
   * ===================================================================*/
  function onMic() {
    if (V.on) { endVoice('manual'); return; }
    if (!available()) return;
    if (A.activeTurn() && !(A.queueOn && A.queueOn())) { A.toast('앞 질문에 답하는 중이에요. 끝나면 말로 할 수 있어요.', 2600); return; }
    var c = micConflict();
    if (c) { A.toast(c, 3000); return; }
    if (!plugin()) { A.toast('이 폰에서는 말로 대화를 쓸 수 없어요', 3000); return; }
    if (!(A.ctx && A.ctx.getPass && A.ctx.getPass())) { try { A.ctx.askPass('연동 암호를 넣어 주십시오.'); } catch (e) {} return; }
    if (!seen) { openSheet(true); return; }
    start();
  }
  function start() {
    V.on = true; V.miss = 0; V.errs = 0; V.turn = null; V.skip = false; V.finalSeen = false;
    if (V.noteT) { clearTimeout(V.noteT); V.noteT = 0; }
    paint();
    if (!V.watchT) V.watchT = setInterval(function () { if (V.on && (!A.isOpen() || document.hidden)) { cancelL(); endVoice('leave'); } }, 700);   // 방을 나가거나 앱이 뒤로 가면 끝
    try { A.bridge().sendJarvis({ id: A.uuid(), token: A.uuid(), op: 'wake', model: '12b', speak: true, note: '' }).catch(function () {}); } catch (e) {}   // 자비스와 목소리 일꾼을 미리 깨운다
    listen();
  }
  function endVoice(why, text) {
    V.on = false; cancelL(); stopSound(); V.finalSeen = false;
    if (V.watchT) { clearInterval(V.watchT); V.watchT = 0; }       // 진행 중이던 답은 그대로 글로 도착한다
    if (V.noteT) { clearTimeout(V.noteT); V.noteT = 0; }
    if (text) flash(text, 5200); else setMode('idle');
    paint();
  }

  /* =====================================================================
   * 6. 목소리 고르는 창
   * ===================================================================*/
  function sheetHtml(first) {
    var h = '<div class="jv-sh-t">자비스 목소리</div><div class="jv-sh-d">' + (first ? '말로 대화하기 전에 목소리를 골라 주세요. 듣기를 눌러 들어 볼 수 있어요.' + (fixOn() ? ' 말씀하신 것은 정해 둔 낱말표로 고쳐서 보내고, 고친 곳은 보낸 말 아래에 알려 드려요.' : '') : '듣기를 눌러 들어 보고 골라 주세요. 고른 목소리로 자비스가 말해요.') + '</div>';
    [['f', '여자 목소리'], ['m', '남자 목소리']].forEach(function (g) {
      var rs = (V.rows || []).filter(function (r) { return r.g === g[0]; }); if (!rs.length) return;
      h += '<div class="jv-vg">' + g[1] + '</div>';
      rs.forEach(function (r) {
        h += '<div class="jv-vrow' + (r.i === V.pick ? ' cur' : '') + '" data-id="' + r.i + '"><button type="button" class="jv-vname" data-sh="v:pick:' + r.i + '" aria-pressed="' + (r.i === V.pick ? 'true' : 'false') + '"><b>' + esc(r.n) + '</b>' +
             (r.k ? '<em>케이가 쓰는 목소리</em>' : '') + '<span class="jv-vck" aria-hidden="true">✓</span></button>' +
             (r.s ? '<button type="button" class="jv-vplay" data-sh="v:play:' + r.i + '" aria-label="' + esc(r.n) + ' 들어 보기">▶ 듣기</button>' : '') + '</div>';
      });
    });
    h += '<div class="jv-vsame" id="jvVSame"></div>';
    h += '<div class="jv-sh-a"><button type="button" class="jv-act main" data-sh="v:ok">' + (first ? '이 목소리로 시작' : '이 목소리로 하기') + '</button><button type="button" class="jv-act" data-sh="v:close">닫기</button></div>';
    return h;
  }
  function sameNote() {
    var n = document.getElementById('jvVSame'); if (!n) return;
    var r = rowOf(V.pick); n.textContent = (r && r.k) ? '케이가 지금 쓰는 목소리와 같아요. 그래도 고를 수 있어요.' : '';
  }
  function openSheet(first) {
    if (!available()) return;
    V.pick = V.sel; V.sheet = first ? 'first' : 'chip';
    V.rendering = true; try { A.openSheet(sheetHtml(first)); } finally { V.rendering = false; }
    sameNote();
  }
  function stopSample() { try { if (V.sample) { V.sample.pause(); V.sample = null; } } catch (e) {} }
  function onSheet(a) {            // jarvis-chat.js 의 작은 창 누름 중 「v:」 로 시작하는 것
    var p = a.split(':'), act = p[1], id = Number(p[2]);
    if (act === 'pick') {
      V.pick = id;
      var rows = document.querySelectorAll('.jv-sheet .jv-vrow');
      Array.prototype.forEach.call(rows, function (r) { var on = Number(r.getAttribute('data-id')) === id; r.classList.toggle('cur', on); var b = r.querySelector('.jv-vname'); if (b) b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
      sameNote(); return;
    }
    if (act === 'play') {
      var r = rowOf(id); if (!r || !r.s) return;
      stopSample(); try { V.sample = new Audio(r.s); V.sample.play().catch(function () { A.toast('예시를 틀지 못했어요', 2200); }); } catch (e) {}
      return;
    }
    var first = V.sheet === 'first';
    stopSample();
    if (act === 'ok') { choose(V.pick, first); }
    A.closeSheet();                          // 닫기·확인 모두 창을 닫는다(onSheetClosed 가 이어서 처리)
  }
  function onSheetClosed() {
    if (V.rendering) return;
    stopSample();
    var first = V.sheet === 'first';
    V.sheet = false;
    if (first) { seen = true; save(); if (!V.on && available()) start(); }       // 처음에는 닫아도 지금 값(여자8)으로 바로 시작한다
  }
  function choose(id, first) {
    if (id && id !== V.sel) {
      var prev = V.sel, r = rowOf(id); V.sel = id; paint();
      sendVid(id).then(function (v) {
        if (v && v.sel === id) { onStatus(v); }
        else { V.sel = prev; paint(); A.toast('목소리를 바꾸지 못했어요 · 연결을 확인해 주세요', 3200); }
      });
    }
  }
  function sendVid(id) {                 // 고른 번호를 PC 에 알리고 PC 가 확정한 칸을 받아 온다(PC 가 후보 밖 번호는 거절)
    return new Promise(function (resolve) {
      var rid = A.uuid(), tok = A.uuid(), t0 = now();
      var b = A.bridge(); if (!b || !b.sendJarvis) return resolve(null);
      function look() {
        b.poll(rid, tok).then(function (res) {
          var r = A.parseRes(res);
          if (r && r.status === 'done') { var v = r.sj && r.sj.voice; if (r.sj && r.sj.voice_err) return resolve(null); return resolve(isObj(v) ? v : null); }
          if (now() - t0 > 25000) return resolve(null);
          setTimeout(look, 900);
        }, function () { if (now() - t0 > 25000) return resolve(null); setTimeout(look, 1500); });
      }
      b.sendJarvis({ id: rid, token: tok, op: 'status', model: '12b', note: '', vid: id }).then(look).catch(function () { resolve(null); });
    });
  }

  /* =====================================================================
   * 7. 자비스 방과의 연결
   * ===================================================================*/
  function attach(api) {
    A = api; load();
    mount();
    document.addEventListener('visibilitychange', function () { if (document.hidden && V.on) { cancelL(); endVoice('bg'); } });
    return true;
  }
  function micOn() { return !!(V.on && (L && L.on)); }      // app.js 의 받아쓰기 가능 판정이 보는 값
  function stop() { if (V.on) endVoice('x'); }

  global.JarvisVoice = {
    attach: attach, onStatus: onStatus, onTurn: onTurn, onFail: onFail, onDrop: onDrop, onSheet: onSheet, onSheetClosed: onSheetClosed, onSkippedFinal: onSkippedFinal,
    noteLine: noteLine, paint: paint, micOn: micOn, active: function () { return V.on; }, stop: stop,
    _v: function () { return V; }, _l: function () { return L; }
  };
})(window);
