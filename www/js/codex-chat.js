/* 「코덱스」 방 (O-1368 v10.93) — 앱에서 시킨 일을 1호관 PC의 Codex 가 처리해 답한다.
 * 서버: smart_codex_list / smart_codex_submit (인증 = 연동 암호) · PC: voice-memo-collector\codex_responder.py
 * 대화는 서버에 있는 최근 50건을 그대로 보여 준다(폰·PC 공통). 폰에는 저장하지 않는다.
 * app.js 연결: CodexChat.init({toast, getPass, askPass, openScreen}) · open() */
(function (global) {
  'use strict';
  var ctx = null, root, log, input, sendBtn, stat, timer = 0, jobs = null, busy = false, sending = false, pending = null, seq = 0, sig = '', badPass = null;
  var WAIT = { queued: 'PC가 받기를 기다리는 중', running: '코덱스가 일하는 중' };

  function $(id) { return document.getElementById(id); }
  function visible() { return !!root && root.style.display !== 'none' && !document.hidden; }
  function pass() { return (ctx && ctx.getPass && ctx.getPass()) || ''; }
  function setStat(text, state) { stat.textContent = text; stat.setAttribute('data-s', state || ''); }

  function node(tag, cls, text) {
    var e = document.createElement(tag); e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function render() {
    var s = JSON.stringify(jobs);
    if (s === sig) return;
    var stick = !sig || document.documentElement.scrollHeight - window.scrollY - window.innerHeight < 120;
    sig = s; log.textContent = '';
    if (!jobs) { log.appendChild(node('div', 'cx-empty', '대화를 불러오는 중이에요')); return; }
    if (!jobs.length) log.appendChild(node('div', 'cx-empty', 'PC에서 시킬 일을 적어 주세요.\n코덱스가 작업 폴더 안에서 처리하고 답해요.'));
    jobs.forEach(function (j) {
      log.appendChild(node('div', 'cx-msg me', j.prompt));
      var a;
      if (WAIT[j.state]) {
        a = node('div', 'cx-msg cx wait', WAIT[j.state]);
        var d = node('span', 'cx-dots'); d.innerHTML = '<i></i><i></i><i></i>'; a.appendChild(d);
      } else a = node('div', 'cx-msg cx' + (j.state === 'failed' ? ' fail' : ''), j.reply || '답이 비어 있어요.');
      log.appendChild(a);
    });
    if (stick) requestAnimationFrame(function () { window.scrollTo(0, document.documentElement.scrollHeight); });
  }
  function paintBusy() {
    busy = !!(jobs && jobs.some(function (j) { return WAIT[j.state]; }));
    sendBtn.setAttribute('aria-disabled', busy || sending ? 'true' : 'false');
  }

  function schedule(ms) { clearTimeout(timer); timer = setTimeout(refresh, ms); }
  function refresh() {
    clearTimeout(timer);
    if (!visible()) return;                    // 방을 떠나면 조회를 멈춘다(open 이 다시 시작)
    var p = pass(), my = ++seq;
    if (!p || p === badPass) { setStat('연동 암호 필요', 'off'); schedule(3000); return; }   // 암호를 넣으면 알아서 이어진다
    global.OfficeBridge.listCodex(p).then(function (list) {
      if (my !== seq) return;
      jobs = list; render(); paintBusy();
      setStat(busy ? '작업 중' : '연결됨', busy ? 'busy' : 'ok');
      schedule(busy ? 3000 : 20000);
    }).catch(function (e) {
      if (my !== seq) return;
      setStat('못 불러옴', 'off');
      if (!jobs) { log.textContent = ''; sig = ''; log.appendChild(node('div', 'cx-empty', e.message || '대화를 못 불러왔어요.')); }
      if (e.badpass) { badPass = p; ctx.askPass('연동 암호를 다시 넣어 주십시오.'); schedule(3000); return; }
      schedule(10000);
    });
  }

  function send() {
    var text = input.value.trim();
    if (!text) return;
    if (!pass()) { ctx.askPass('연동 암호를 넣어 주십시오.'); return; }
    if (sending || busy) { ctx.toast('앞 작업이 끝난 뒤 보내 주세요.'); return; }
    if (!pending || pending.text !== text) pending = { id: global.OfficeBridge.uuid(), text: text };   // 다시 눌러도 같은 번호 = 두 번 실행 안 됨
    sending = true; paintBusy();
    global.OfficeBridge.sendCodex(pass(), pending.id, text).then(function () {
      pending = null; input.value = ''; fit();
      sending = false; seq++; refresh();
    }).catch(function (e) {
      sending = false; paintBusy();
      ctx.toast(e.message || '보내지 못했어요.', 3500);
      if (e.badpass) ctx.askPass('연동 암호를 다시 넣어 주십시오.');
    });
  }
  function newTalk() {
    var p = pass();
    if (!p) { ctx.askPass('연동 암호를 넣어 주십시오.'); return; }
    if (busy || sending) { ctx.toast('일하는 중에는 새 대화를 시작할 수 없어요.'); return; }
    if (!global.confirm('새 대화를 시작할까요?\n지금 대화는 화면에서 비워지고, 코덱스도 이어받지 않아요.')) return;
    global.OfficeBridge.newCodex(p).then(function () {
      seq++; jobs = null; sig = ''; pending = null; render(); refresh();
      ctx.toast('새 대화를 시작했어요.');
    }).catch(function (e) { ctx.toast(e.message || '새 대화를 시작하지 못했어요.', 3500); });
  }
  function fit() { input.style.height = 'auto'; if (input.value) input.style.height = Math.min(input.scrollHeight, 120) + 'px'; else input.style.height = ''; }

  function open() {
    if (!ctx) return;
    ctx.openScreen();
    render(); window.scrollTo(0, document.documentElement.scrollHeight);
    if (!pass()) ctx.askPass('코덱스를 쓰려면 연동 암호가 필요해요');
    refresh();
  }
  function init(c) {
    ctx = c; root = $('codexView'); if (!root) return false;
    log = $('cxLog'); input = $('cxInput'); sendBtn = $('cxSend'); stat = $('cxStat');
    sendBtn.addEventListener('click', send);
    $('cxNew').addEventListener('click', newTalk);
    input.addEventListener('input', fit);
    document.addEventListener('visibilitychange', function () { if (visible()) refresh(); });
    new MutationObserver(function () { if (visible()) refresh(); else clearTimeout(timer); }).observe(root, { attributes: true, attributeFilter: ['style'] });
    return true;
  }
  global.CodexChat = { init: init, open: open };
})(window);
