/* ============================================================================
 * jarvis-pcvoice.js — 컴퓨터(웹) 「자비스」 방의 읽어 주기 · 말하기 (O-1353 4단계)
 *
 *   · 읽어 주기: 컴퓨터에 깔린 한국어 목소리(localService)만 쓴다 — 읽는 글이 밖으로 나가지 않는다. 그런 목소리가 없으면 단추가 없다.
 *       위의 「🔊 답 읽어 주기」를 켜면 새 답을 읽고, 답마다 [듣기]/[멈추기] 가 있다. 방을 나가면 멈춘다.
 *   · 말하기(🎙): 마이크가 있고, 크롬이 「컴퓨터 안에서만 받아쓰기」(processLocally)를 할 수 있을 때만 단추가 보인다.
 *       소리를 인터넷 인식 서비스로 보내는 방식은 쓰지 않는다. 처음 한 번 크롬이 한국어 받아쓰기 묶음을 내려받는다(설정 없음).
 *       말이 끝나면 보내고, 답을 읽어 준 뒤 다시 듣는다. 🎙을 다시 누르면 끝.
 * 구조: jarvis-chat.js 가 컴퓨터에서만 attach(api) 를 부른다. 이 파일이 없거나 오류면 글로만 쓴다.
 * 끄는 법: app.js JARVIS_PCVOICE='off'.
 * ==========================================================================*/
(function (global) {
  'use strict';

  var KEY = 'smart_jarvis_pcvoice_v1';
  var LANG = 'ko-KR', OPT = { langs: [LANG], processLocally: true };
  var SR = global.SpeechRecognition || global.webkitSpeechRecognition || null;
  var synth = global.speechSynthesis || null;
  var A = null, el = {};
  var V = { auto: false, voice: null, cur: null, q: [], mic: false, sr: '', rec: null, listening: false, wait: false, note: '' };

  function load() { try { var d = JSON.parse(localStorage.getItem(KEY) || 'null'); V.auto = !!(d && d.auto); } catch (e) {} }
  function save() { try { localStorage.setItem(KEY, JSON.stringify({ v: 1, auto: V.auto })); } catch (e) {} }

  function pickVoice() {
    var vs = []; try { vs = synth ? synth.getVoices() : []; } catch (e) {}
    var had = !!V.voice; V.voice = null;
    for (var i = 0; i < vs.length; i++) if (/^ko([-_]|$)/i.test(vs[i].lang) && vs[i].localService) { V.voice = vs[i]; break; }
    paint();
    if (had !== !!V.voice && A) A.refresh();
  }
  function canRead() { return !!(A && synth && V.voice); }
  function speaking(id) { return V.cur === id; }

  /* 읽을 글 다듬기: 주소·표시 기호·근거 번호는 빼고 문장 단위로 끊는다 */
  function chunks(text) {
    var s = String(text || '').replace(/https?:\/\/\S+/g, ' 주소 ').replace(/\[\d+\]/g, '').replace(/[*#`>|_~]+/g, ' ').replace(/^\s*[-•]\s*/gm, '').replace(/[ \t]+/g, ' ');
    var parts = s.match(/[^.?!。\n]+[.?!。]*/g) || [], out = [], buf = '';
    parts.forEach(function (p) {
      p = p.trim(); if (!p) return;
      while (p.length > 180) { out.push(p.slice(0, 180)); p = p.slice(180); }
      if ((buf + ' ' + p).length > 180) { if (buf) out.push(buf); buf = p; } else buf = buf ? buf + ' ' + p : p;
    });
    if (buf) out.push(buf);
    return out;
  }
  function stopSound() {
    var was = V.cur; V.cur = null; V.q = [];
    try { if (synth) synth.cancel(); } catch (e) {}
    if (was && A) A.repaint(was);
  }
  function say(id, text) {
    if (!canRead()) return false;
    stopSound(); stopListen();
    var list = chunks(text); if (!list.length) return false;
    V.cur = id;
    list.forEach(function (c, i) {
      var u = new SpeechSynthesisUtterance(c); u.voice = V.voice; u.lang = V.voice.lang; u.rate = 1.05;
      var end = function () { if (V.cur !== id) return; if (i === list.length - 1) { V.cur = null; A.repaint(id); paint(); if (V.mic) listen(); } };
      u.onend = end; u.onerror = end;
      V.q.push(u);                         // 참조를 잡아 두지 않으면 크롬이 onend 를 빠뜨릴 수 있다
      synth.speak(u);
    });
    A.repaint(id); paint();
    return true;
  }
  function toggle(id, text) { if (V.cur === id) { stopSound(); paint(); if (V.mic) listen(); } else say(id, text); }
  function onDone(id, text) {
    var mine = V.wait; V.wait = false;
    if (!A.isOpen() || document.hidden) return;
    if ((V.auto || mine) && say(id, text)) return;
    if (mine && V.mic) listen();
  }
  function onFail() { if (V.wait) { V.wait = false; endMic('답을 받지 못해 말하기를 멈췄어요'); } }
  function onOpen() { paint(); checkMic(); }

  /* ---- 말하기: 컴퓨터 안 받아쓰기만 ---- */
  function checkMic() {
    V.sr = '';
    if (!SR || typeof SR.available !== 'function' || !navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) { paint(); return; }
    navigator.mediaDevices.enumerateDevices().then(function (ds) {
      if (!ds.some(function (d) { return d.kind === 'audioinput'; })) { paint(); return null; }
      return SR.available(OPT).then(function (a) { V.sr = (a === 'available' || a === 'downloadable' || a === 'downloading') ? a : ''; paint(); });
    }).catch(function () { paint(); });
  }
  function note(t) { V.note = t || ''; paint(); }
  function stopListen() { var r = V.rec; V.rec = null; V.listening = false; if (r) { try { r.onresult = r.onend = r.onerror = null; r.abort(); } catch (e) {} } paint(); }
  function endMic(why) { V.mic = false; V.wait = false; stopListen(); note(''); if (why) A.toast(why, 4000); }
  function ready() {
    if (V.sr === 'available') return Promise.resolve(true);
    if (typeof SR.install !== 'function') return Promise.resolve(false);
    note('처음 한 번 한국어 받아쓰기를 내려받고 있어요…');
    return SR.install(OPT).then(function (ok) { if (ok) V.sr = 'available'; return !!ok; }, function () { return false; });
  }
  function listen() {
    if (!V.mic || V.listening || V.cur) return;
    if (!A.isOpen() || document.hidden) { endMic(''); return; }
    var busy = A.micBusy(); if (busy) { endMic(busy); return; }
    var r, base = A.el.input.value.trim(), text = '';
    try {
      r = new SR();
      if (!('processLocally' in r)) { endMic('이 크롬은 컴퓨터 안 받아쓰기를 못 해요'); return; }    // 밖으로 보내는 방식으로는 켜지 않는다
      r.processLocally = true; r.lang = LANG; r.interimResults = true; r.continuous = false;
    } catch (e) { endMic('말하기를 켜지 못했어요'); return; }
    r.onresult = function (ev) {
      var t = ''; for (var i = 0; i < ev.results.length; i++) t += ev.results[i][0].transcript;
      text = t.trim();
      A.el.input.value = base ? base + ' ' + text : text; try { A.el.input.dispatchEvent(new Event('input')); } catch (e) {}
    };
    r.onerror = function (ev) {
      if (V.rec !== r) return;
      var c = ev && ev.error;
      endMic(c === 'not-allowed' || c === 'service-not-allowed' ? '마이크 사용을 허용해야 말할 수 있어요' : (c === 'no-speech' ? '말씀이 없어 말하기를 마쳤어요' : '말을 알아듣지 못해 마쳤어요'));
    };
    r.onend = function () {
      if (V.rec !== r) return;
      V.rec = null; V.listening = false;
      if (!text) { endMic('말씀이 없어 말하기를 마쳤어요'); return; }
      V.wait = true;
      if (!A.send(A.el.input.value)) { V.wait = false; endMic(''); return; }      // 못 보낸 이유는 send 가 알린다 · 들은 글은 입력칸에 남는다
      paint();
    };
    V.rec = r; V.listening = true; paint();
    try { r.start(); } catch (e) { endMic('말하기를 켜지 못했어요'); }
  }
  function onMic() {
    if (V.mic) { endMic(''); return; }
    stopSound();
    ready().then(function (ok) {
      note('');
      if (!ok) { A.toast('한국어 받아쓰기를 준비하지 못했어요. 글로 적어 주세요.', 4000); V.sr = ''; paint(); return; }
      V.mic = true; listen();
    });
  }

  /* ---- 화면 ---- */
  var ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  function paint() {
    if (!el.chip) return;
    el.chip.hidden = !canRead();
    var mrow = document.getElementById('jvMrow');                                     // 아래 줄(빠름|깊게 옆)에 둔다: 위 띠는 접힌 채로
    var narrow = global.innerWidth < 600, bar = el.mic.parentNode, home = narrow ? bar : mrow;   // 좁은 화면은 입력 줄(🎙 자리 옆) — 아래 줄이 두 줄로 밀리지 않게
    if (home && el.chip.parentNode !== home) home.insertBefore(el.chip, narrow ? el.mic : mrow.querySelector('.jv-new'));
    el.chip.innerHTML = (V.auto ? '🔊' : '🔇') + '<span class="jv-rl"> ' + (V.auto ? '읽어 주기 켬' : '읽어 주기 끔') + '</span><span class="jv-rs">읽기</span>';
    el.chip.setAttribute('aria-label', V.auto ? '답 읽어 주기 켜짐' : '답 읽어 주기 꺼짐'); el.chip.title = '새 답을 소리로 읽어 주기';
    el.chip.setAttribute('aria-pressed', V.auto ? 'true' : 'false');
    el.mic.hidden = !V.sr;
    el.mic.classList.toggle('on', V.mic);
    el.mic.setAttribute('aria-pressed', V.mic ? 'true' : 'false');
    var t = V.note || (V.listening ? '듣고 있어요 · 말이 끝나면 보내요' : (V.mic && V.cur ? '읽는 중이에요 · 다 읽으면 다시 들어요' : ''));
    el.strip.hidden = !t;
    el.strip.textContent = t;
  }
  function mount() {
    var bar = A.root.querySelector('.jv-bar-in'), top = A.root.querySelector('.jv-top'), send = A.el.send;
    if (!bar || !top || el.chip) return;
    el.chip = document.createElement('button'); el.chip.type = 'button'; el.chip.id = 'jvReadChip'; el.chip.className = 'jv-vchip'; el.chip.hidden = true;
    el.chip.addEventListener('click', function () { V.auto = !V.auto; save(); if (!V.auto) stopSound(); paint(); A.toast(V.auto ? '새 답을 읽어 드릴게요.' : '읽어 주기를 껐어요.', 2200); });
    top.appendChild(el.chip);
    el.mic = document.createElement('button'); el.mic.type = 'button'; el.mic.id = 'jvPcMic'; el.mic.className = 'jv-mic'; el.mic.hidden = true;
    el.mic.setAttribute('aria-label', '자비스와 말로 대화하기'); el.mic.innerHTML = ICON; el.mic.addEventListener('click', onMic);
    bar.insertBefore(el.mic, send);
    el.strip = document.createElement('div'); el.strip.id = 'jvPcVoice'; el.strip.className = 'jv-vstrip'; el.strip.hidden = true; el.strip.setAttribute('role', 'status'); el.strip.setAttribute('aria-live', 'polite');
    bar.insertBefore(el.strip, bar.firstChild);
  }
  function noteLine() {
    if (V.sr) return '🎙을 누르면 자비스와 말로 주고받아요. 받아쓰기는 이 컴퓨터 안에서만 해요.';
    return canRead() ? '답은 [듣기]로 들을 수 있어요. 글은 입력칸에 적어 주세요.' : '글은 입력칸에 적어 주세요.';
  }
  function attach(api) {
    A = api; load(); mount();
    if (synth) { pickVoice(); try { synth.addEventListener('voiceschanged', pickVoice); } catch (e) {} }
    try { navigator.mediaDevices.addEventListener('devicechange', checkMic); } catch (e) {}
    setInterval(function () { if ((V.cur || V.mic) && (!A.isOpen() || document.hidden)) { stopSound(); if (V.mic) endMic(''); } }, 700);
    global.addEventListener('pagehide', function () { stopSound(); });
    global.addEventListener('resize', function () { paint(); });
    checkMic();
    return true;
  }

  global.JarvisPcVoice = { attach: attach, canRead: canRead, speaking: speaking, toggle: toggle, stop: function () { stopSound(); if (V.mic) endMic(''); else paint(); }, onDone: onDone, onFail: onFail, onOpen: onOpen, noteLine: noteLine, _v: function () { return V; }, _chunks: chunks };
})(window);
