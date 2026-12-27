/* 「Codex」 방 (O-1368 v10.93 · 파일 O-1369 v10.95) — 앱에서 시킨 일을 1호관 PC의 Codex 가 처리해 답한다.
 * 서버: smart_codex_list / smart_codex_submit (인증 = 연동 암호) · PC: voice-memo-collector\codex_responder.py
 * 대화는 서버에 있는 최근 50건을 그대로 보여 준다(폰·PC 공통). 폰에는 저장하지 않는다.
 * app.js 연결: CodexChat.init({toast, getPass, askPass, openScreen}) · open() */
(function (global) {
  'use strict';
  var ctx = null, root, log, input, sendBtn, stat, timer = 0, jobs = null, busy = false, sending = false, pending = null, seq = 0, sig = '', badPass = null;
  var CHAT_TOOLS = true; // O-1552 말풍선 도구·단축키
  var fileSeq = 0, resetting = false, inFlight = [], follow = false, draftRevision = 0;
  var WAIT = { queued: 'PC가 받기를 기다리는 중', running: 'Codex가 일하는 중' };
  var att = [], preparing = 0, chips, fileIn, camIn, MAX_MB = 2048, TOTAL_MB = 2048;   // APK 는 받고, 다른 실행 파일은 그대로 막는다
  var PART = 30 * 1048576;                 // 큰 파일은 이 크기로 나눠 한 조각씩만 읽어 올린다(PC codex_files.PART_BYTES)
  var BIG_WEB = 200 * 1048576;             // PC판: 이보다 큰 결과는 메모리에 담지 않고 브라우저가 바로 받는다
  var OPT_KEY = 'smart_codex_opts', opt = { model: '', effort: '' }, cat = null, catAt = 0, modelSel, effortSel;
  var EFFORT = { low: '낮음', medium: '보통', high: '높음', xhigh: '아주 높음', max: '최대', ultra: '울트라(나눠 맡김)' };
  var SECRET = { pfx: 1, p12: 1, pem: 1, key: 1, der: 1, crt: 1 };

  function $(id) { return document.getElementById(id); }
  function visible() { return !!root && root.style.display !== 'none' && !document.hidden; }
  function pass() { return (ctx && ctx.getPass && ctx.getPass()) || ''; }
  function setStat(text, state) { stat.textContent = text; stat.setAttribute('data-s', state || ''); }

  function node(tag, cls, text) {
    var e = document.createElement(tag); e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function action(label, fn) {
    var b = node('button', 'cx-action', label);
    b.type = 'button'; b.addEventListener('click', fn); return b;
  }
  function reuse(j) {
    if (resetting || sending) { ctx.toast('전송이 끝나면 질문을 불러올 수 있어요.'); return; }
    if (input.value.trim() && input.value !== j.prompt &&
        !global.confirm('입력 중인 글을 이 질문으로 바꿀까요?')) return;
    input.value = j.prompt; draftRevision++; fit();
    if ((j.files || []).length || att.length) ctx.toast('글만 불러왔어요. 보낼 첨부파일을 확인해 주세요.', 3500);
    if (input.readOnly && global.SmartNativeInput) global.SmartNativeInput.open('codex');
    else { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  }
  function tools(j) {
    var bar = node('div', 'cx-tools');
    var dt = new Date(j.created_at);
    if (!isNaN(dt.getTime())) {
      var t = node('time', '', (dt.getMonth() + 1) + '/' + dt.getDate() + ' ' +
        ('0' + dt.getHours()).slice(-2) + ':' + ('0' + dt.getMinutes()).slice(-2));
      t.dateTime = dt.toISOString(); t.title = '질문을 보낸 시각'; bar.appendChild(t);
    }
    if (j.reply && ctx.copy) bar.appendChild(action('답변 복사', function () { ctx.copy(j.reply); }));
    if (j.prompt) bar.appendChild(action(j.state === 'failed' ? '수정 후 재시도' : '질문 불러오기', function () { reuse(j); }));
    return bar;
  }
  function render() {
    var s = JSON.stringify(jobs);
    if (s === sig) return;
    var stick = follow || !sig || document.documentElement.scrollHeight - window.scrollY - window.innerHeight < 120;
    sig = s; follow = false; log.textContent = '';
    if (!jobs) { log.appendChild(node('div', 'cx-empty', '대화를 불러오는 중이에요')); return; }
    if (!jobs.length) log.appendChild(node('div', 'cx-empty', 'PC에서 시킬 일을 적어 주세요.\n＋로 사진·문서·코드 파일도 함께 보낼 수 있어요.'));
    jobs.forEach(function (j) {
      var me = node('div', 'cx-msg me', j.prompt);
      (j.files || []).forEach(function (f) { me.appendChild(node('span', 'cx-file', '📎 ' + f.name)); });
      log.appendChild(me);
      var a;
      if (WAIT[j.state]) {
        a = node('div', 'cx-msg cx wait', WAIT[j.state]);
        var d = node('span', 'cx-dots'); d.innerHTML = '<i></i><i></i><i></i>'; a.appendChild(d);
      } else {
        a = node('div', 'cx-msg cx' + (j.state === 'failed' ? ' fail' : ''), j.reply || '답이 비어 있어요.');
        (j.atts || []).forEach(function (f) { a.appendChild(dlButton(f, j.created_at)); });
        if (j.used && j.used.model) a.appendChild(node('small', 'cx-used', ((modelInfo(j.used.model) || {}).name || j.used.model) + ' · ' + (EFFORT[j.used.effort] || '모델 기본')));
      }
      log.appendChild(a);
      if (CHAT_TOOLS && !WAIT[j.state]) log.appendChild(tools(j));
    });
    if (stick) requestAnimationFrame(function () { if (visible()) window.scrollTo(0, document.documentElement.scrollHeight); });
  }
  function paintBusy() {
    busy = !!(jobs && jobs.some(function (j) { return WAIT[j.state]; }));
    sendBtn.setAttribute('aria-disabled', resetting || preparing || busy || sending ? 'true' : 'false');
  }

  /* ---- 모델·노력 고르기: 목록은 1호관 PC 가 올린 것만(이 계정에서 되는 것). '' = 기본(PC Codex 앱 설정) ---- */
  function modelInfo(id) { return cat && cat.models.filter(function (m) { return m.id === id; })[0]; }
  function saveOpt() { try { localStorage.setItem(OPT_KEY, JSON.stringify(opt)); } catch (e) {} }
  function option(sel, value, text, off) { var o = node('option', '', text); o.value = value; o.disabled = !!off; sel.appendChild(o); }
  function paintOpts() {
    if (!cat) return;
    var lost = '';
    if (opt.model && !modelInfo(opt.model)) { lost = '고르셨던 모델이 목록에서 빠져 「기본」으로 바꿨어요.'; opt.model = ''; }
    var info = modelInfo(opt.model || cat.default_model), can = info ? info.efforts : null;
    if (opt.effort && can && can.indexOf(opt.effort) < 0) { lost = info.name + ' 모델은 노력 「' + EFFORT[opt.effort] + '」를 지원하지 않아 「기본」으로 바꿨어요.'; opt.effort = ''; }
    var d = modelInfo(cat.default_model);
    modelSel.textContent = '';
    option(modelSel, '', '기본' + (d ? ' (' + d.name + ')' : ''));
    cat.models.forEach(function (m) { option(modelSel, m.id, m.name); });
    modelSel.value = opt.model;
    effortSel.textContent = '';
    option(effortSel, '', '기본' + (EFFORT[cat.default_effort] ? ' (' + EFFORT[cat.default_effort] + ')' : ''));
    Object.keys(EFFORT).forEach(function (k) {
      var no = !!can && can.indexOf(k) < 0;
      option(effortSel, k, EFFORT[k] + (no ? ' — 이 모델은 안 됨' : ''), no);
    });
    effortSel.value = opt.effort;
    saveOpt();
    if (lost) ctx.toast(lost, 4000);
  }
  function loadModels() {
    var p = pass();
    if (!p || p === badPass || (cat && Date.now() - catAt < 600000)) return;
    catAt = Date.now();
    global.OfficeBridge.codexModels(p).then(function (c) {
      if (c && c.models && c.models.length) { cat = c; paintOpts(); } else catAt = 0;
    }).catch(function () { catAt = 0; });
  }

  function schedule(ms) { clearTimeout(timer); timer = setTimeout(refresh, ms); }
  function refresh() {
    clearTimeout(timer);
    if (!visible() || resetting) return;
    var p = pass(), my = ++seq;
    if (!p || p === badPass) { setStat('연동 암호 필요', 'off'); schedule(3000); return; }   // 암호를 넣으면 알아서 이어진다
    loadModels();
    global.OfficeBridge.listCodex(p).then(function (list) {
      if (my !== seq || !visible()) return;
      var read = sig !== JSON.stringify(list) || readOnOpen;
      jobs = list; render(); paintBusy();
      if (read && ctx.onRead) { readOnOpen = false; ctx.onRead(); }
      if (!sending) setStat(busy ? '작업 중' : '연결됨', busy ? 'busy' : 'ok');   // 올리는 동안에는 진행 % 를 덮지 않는다
      schedule(busy ? 3000 : 20000);
    }).catch(function (e) {
      if (my !== seq || !visible()) return;
      if (!sending) setStat('재연결 중', 'off');
      if (!jobs) { log.textContent = ''; sig = ''; log.appendChild(node('div', 'cx-empty', e.message || '대화를 못 불러왔어요.')); }
      if (e.badpass) { badPass = p; ctx.askPass('연동 암호를 다시 넣어 주십시오.'); schedule(3000); return; }
      schedule(10000);
    });
  }

  /* ---- 파일 (O-1369): 검사·사진 손질은 자비스 방 것(JarvisPure)을 그대로 쓴다 ---- */
  function dlButton(f, at) {
    var b = node('button', 'cx-dl'); b.type = 'button';
    b.appendChild(node('b', '', f.name));
    var old = Date.now() - Date.parse(at) > 7 * 86400000;
    b.appendChild(node('small', '', old ? '받는 기간(7일)이 지났어요' : global.JarvisPure.fmtSize(f.size) + ' · 눌러서 받기'));
    b.addEventListener('click', function () {
      if (old) { ctx.toast('받는 기간이 지났어요. PC 작업 폴더의 outbox 에 남아 있어요.', 3500); return; }
      var C = global.Capacitor, phone = !!(C && C.isNativePlatform && C.isNativePlatform());
      if (ctx.download && (phone || f.size <= BIG_WEB)) ctx.download(f.url, f.name, f.mime); else global.open(f.url, '_blank');
    });
    return b;
  }
  function paintChips() {
    paintBusy();
    chips.hidden = !att.length && !preparing;
    chips.textContent = '';
    att.forEach(function (f, i) {
      var c = node('span', 'cx-chip');
      c.appendChild(node('b', '', f.name));
      c.appendChild(node('small', '', global.JarvisPure.fmtSize(f.size)));
      var x = node('button', '', '×'); x.type = 'button'; x.setAttribute('aria-label', f.name + ' 빼기');
      x.disabled = inFlight.indexOf(f) >= 0;
      x.addEventListener('click', function () {
        if (inFlight.indexOf(f) >= 0) return;
        att.splice(i, 1); discard(f); paintChips();
      });
      c.appendChild(x); chips.appendChild(c);
    });
    if (preparing) chips.appendChild(node('span', 'cx-chip', '사진을 준비하는 중'));
  }
  function discard(f) {
    try { if (f.drop) Promise.resolve(f.drop()).catch(function () {}); } catch (e) {}
  }
  function whyNot(f) {
    var P = global.JarvisPure, ext = P.extOf(f.name);
    if (SECRET[ext]) return f.name + ': 인증서·키 파일은 올리지 않아요.';
    if (att.some(function (a) { return a.oname === f.name && a.osize === f.size; })) return f.name + ': 이미 붙였어요.';
    var why = ext !== 'apk' ? P.attachProblem(f, [], MAX_MB, true)        // 자비스 방 검사는 APK 를 막으므로 APK 는 크기만 본다
      : !(f.size > 0) ? f.name + ': 빈 파일이에요.' : '';
    if (f.size > MAX_MB * 1048576) return f.name + ': 파일이 너무 커요. 2GB까지 올릴 수 있어요.';
    if (why) return why;
    if (att.length + preparing >= P.attachMax()) return '한 번에 ' + P.attachMax() + '개까지만 붙일 수 있어요.';
    if (att.reduce(function (s, a) { return s + a.size; }, 0) + f.size > TOTAL_MB * 1048576) return f.name + ': 한 번에 올리는 크기가 2GB 를 넘어요.';
    return '';
  }
  function addFiles(list) {
    var bad = [];
    Array.prototype.slice.call(list || []).forEach(function (f) {
      var why = whyNot(f);
      if (why) { bad.push(why); discard(f); return; }
      var order = ++fileSeq;
      var P = global.JarvisPure, push = function (x) {
        att.push({ order: order, blob: x.blob, name: P.shortName(x.name), size: x.size, oname: f.name, osize: f.size, drop: f.drop });
        att.sort(function (a, b) { return a.order - b.order; });
        paintChips();
      };
      if (!P.isImage(f.name) || f.lazySlice) { push({ blob: f, name: f.name, size: f.size }); return; }
      preparing++; paintChips();
      P.prepImage(f).then(function (x) {
        preparing--;
        if (x.thumb) { try { URL.revokeObjectURL(x.thumb); } catch (e) {} }
        push(x);
      }, function () { preparing--; push({ blob: f, name: f.name, size: f.size }); });
    });
    paintChips();
    var added = Array.prototype.slice.call(list || []).length - bad.length;
    if (added > 0 && !bad.length) ctx.toast(added + '개를 붙였어요.', 1800);          // 폰 입력 바가 열려 있으면 칩이 가려질 수 있어 알려 준다
    if (bad.length) ctx.toast(bad.filter(function (x, i) { return bad.indexOf(x) === i; }).slice(0, 3).join(' / '), 5000);
  }
  /* 조각 올리기(케이 채팅·자비스 녹음과 같은 방식): 한 조각(30MB)만 메모리로 읽어 올리고 다음으로.
   * 끊겨서 다시 보내면 이미 올라간 조각(pending.done)은 건너뛴다. 큰 파일의 서버 표시는 {key, parts} */
  function piece(blob, from, to) {
    if (blob.lazySlice) return blob.lazySlice(from, to);                        // 폰 입력 바로 고른 큰 파일
    return blob.slice(from, to).arrayBuffer().then(function (b) { return new Blob([b]); });
  }
  function upload(id, files, done) {
    var out = [], B = global.OfficeBridge, sent = 0, all = files.reduce(function (s, f) { return s + f.size; }, 0);
    function note() { setStat('파일 올리는 중 ' + Math.floor(sent / all * 100) + '% (앱을 켜 두세요)', 'busy'); }
    return files.reduce(function (p, f, i) {
      return p.then(function () {
        if (f.size <= PART && !f.blob.lazySlice) return B.uploadJarvis(id, i, f.blob, f.name).then(function (m) { out.push(m); sent += f.size; note(); });
        var count = Math.ceil(f.size / PART), ext = global.JarvisPure.extOf(f.name) || 'bin';
        function step(n) {
          if (n >= count) { out.push({ key: id + '/f' + i + '.' + ext, ext: ext, name: f.name, size: f.size, mime: f.blob.type || '', parts: count }); return null; }
          var len = Math.min(PART, f.size - n * PART), mark = i + ':' + n;
          if (done[mark]) { sent += len; note(); return step(n + 1); }
          return piece(f.blob, n * PART, n * PART + len)
            .then(function (c) { if (c.size !== len) throw new Error('파일을 끝까지 읽지 못했어요. 빼고 다시 골라 주세요.'); return B.uploadJarvis(id, i, c, f.name, n); })
            .then(function () { done[mark] = 1; sent += len; note(); return step(n + 1); });
        }
        return step(0);
      });
    }, Promise.resolve()).then(function () { return out; });
  }

  function send() {
    var raw = input.value, text = raw.trim(), revision = draftRevision;
    if (resetting) return;
    if (raw.length > 12000) { ctx.toast("한 번에 12,000자까지 보낼 수 있어요."); return; }
    if (att.reduce(function (total, f) { return total + f.size; }, 0) > TOTAL_MB * 1048576) {
      ctx.toast('한 번에 올릴 수 있는 합계는 2GB예요. 파일을 나누어 보내 주세요.'); return;
    }
    if (preparing) { ctx.toast('사진을 준비하는 중이에요. 잠시만요.'); return; }
    var files = att.slice();
    if (!text && !files.length) return;
    if (!text) text = '첨부한 파일을 확인해 주세요.';
    if (!pass()) { ctx.askPass('연동 암호를 넣어 주십시오.'); return; }
    if (sending || busy) { ctx.toast('입력한 글은 남아 있어요. 앞 작업이 끝나면 보내 주세요.'); return; }
    var choice = { model: opt.model, effort: opt.effort };
    var key = JSON.stringify([text, choice.model, choice.effort, files.map(function (f) { return f.order; })]);
    if (!pending || pending.key !== key) pending = { id: global.OfficeBridge.uuid(), key: key, done: {} };   // 다시 눌러도 같은 번호 = 두 번 실행 안 됨
    var id = pending.id, p = pass();
    sending = true; inFlight = files; paintChips(); setStat('전송 중', 'busy');
    var lock = null, released = false;
    if (files.length) {
      setStat('파일 올리는 중', 'busy');
      try { navigator.wakeLock.request('screen').then(function (l) { if (released) l.release(); else lock = l; }, function () {}); } catch (e) {}   // 큰 파일: 화면이 꺼지지 않게(되는 기기만)
    }
    function unlock() { released = true; if (lock) { try { lock.release(); } catch (e) {} lock = null; } }
    (files.length ? upload(id, files, pending.done) : Promise.resolve([])).then(function (metas) {
      return global.OfficeBridge.sendCodex(p, id, text, metas, choice);
    }).then(function () {
      pending = null; unlock();
      if (revision === draftRevision && input.value === raw) { input.value = ''; fit(); }
      files.forEach(discard);
      att = att.filter(function (f) { return files.indexOf(f) < 0; });
      sending = false; inFlight = []; paintChips(); follow = true;
      setStat('조회 중', 'busy');
      seq++; refresh();
    }).catch(function (e) {
      sending = false; inFlight = []; unlock(); paintChips(); setStat('전송 실패', 'off');
      if (raw && !input.value) { input.value = raw; fit(); }
      if (raw && input.value !== raw) {
        var restore = action('전송 실패한 글 불러오기', function () {
          reuse({ prompt: raw, files: files });
          if (input.value === raw) restore.remove();
        });
        restore.classList.add('cx-recover'); chips.parentNode.insertBefore(restore, chips);
      }
      ctx.toast(e.message || '보내지 못했어요. 붙인 파일은 그대로 있어요.', 3500);
      if (e.badpass) ctx.askPass('연동 암호를 다시 넣어 주십시오.');
    });
  }
  function newTalk() {
    var p = pass();
    if (!p) { ctx.askPass('연동 암호를 넣어 주십시오.'); return; }
    if (resetting || busy || sending) { ctx.toast('일하는 중에는 새 대화를 시작할 수 없어요.'); return; }
    if (!global.confirm('새 대화를 시작할까요?\n지금 대화는 화면에서 비워지고, Codex도 이어받지 않아요.')) return;
    resetting = true; seq++; paintBusy();
    global.OfficeBridge.newCodex(p).then(function () {
      resetting = false;
      seq++; jobs = null; sig = ''; pending = null; render(); refresh();
      ctx.toast('새 대화를 시작했어요.');
    }).catch(function (e) { resetting = false; paintBusy(); refresh(); ctx.toast(e.message || '새 대화를 시작하지 못했어요.', 3500); });
  }
  function fit() { input.style.height = 'auto'; if (input.value) input.style.height = Math.min(input.scrollHeight, 120) + 'px'; else input.style.height = ''; }

  var readOnOpen = false;
  function open() {
    if (!ctx) return;
    ctx.openScreen();
    render(); window.scrollTo(0, document.documentElement.scrollHeight);
    readOnOpen = true;
    if (!pass()) ctx.askPass('Codex를 쓰려면 연동 암호가 필요해요');
    refresh();
  }
  function init(c) {
    ctx = c; root = $('codexView'); if (!root) return false;
    log = $('cxLog'); input = $('cxInput'); sendBtn = $('cxSend'); stat = $('cxStat');
    sendBtn.addEventListener('click', send);
    chips = $('cxChips'); fileIn = $('cxFile'); camIn = $('cxCam');
    modelSel = $('cxModel'); effortSel = $('cxEffort');
    try { var o = JSON.parse(localStorage.getItem(OPT_KEY) || 'null'); if (o) { opt.model = String(o.model || ''); opt.effort = EFFORT[o.effort] ? o.effort : ''; } } catch (e) {}
    modelSel.addEventListener('change', function () { opt.model = modelSel.value; paintOpts(); saveOpt(); });
    effortSel.addEventListener('change', function () { opt.effort = effortSel.value; saveOpt(); });
    $('cxAttach').addEventListener('click', function () { fileIn.click(); });
    [fileIn, camIn].forEach(function (el) { el.addEventListener('change', function () { addFiles(el.files); el.value = ''; }); });
    if (global.SmartAttach) global.SmartAttach.codex = addFiles;          // 폰 네이티브 입력 바의 [＋]·카메라
    root.addEventListener('dragover', function (ev) { ev.preventDefault(); });
    root.addEventListener('drop', function (ev) { ev.preventDefault(); addFiles(ev.dataTransfer.files); });
    $('cxNew').addEventListener('click', newTalk);
    if (CHAT_TOOLS) input.addEventListener('paste', function (ev) {
      var clip = ev.clipboardData;
      if (!clip || !clip.files || !clip.files.length) return;
      ev.preventDefault();
      addFiles(clip.files);
    });
    input.addEventListener('input', function () { draftRevision++; fit(); });
    if (CHAT_TOOLS) sendBtn.title = '보내기 (Ctrl 또는 ⌘ + Enter)';
    if (CHAT_TOOLS) input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey) && !ev.isComposing && !ev.repeat) {
        ev.preventDefault(); send();
      }
    });
    document.addEventListener('visibilitychange', function () {
      if (visible()) { readOnOpen = true; refresh(); } else { seq++; clearTimeout(timer); }
    });
    global.addEventListener('online', function () { if (visible()) refresh(); });
    new MutationObserver(function () { if (visible()) refresh(); else clearTimeout(timer); }).observe(root, { attributes: true, attributeFilter: ['style'] });
    return true;
  }
  global.CodexChat = { init: init, open: open };
})(window);
