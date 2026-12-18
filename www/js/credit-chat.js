/* ============================================================================
 * credit-chat.js — 「리저브」 방(옛 이름 「크레딧 채팅」) (O-1300 v10.68 · O-1301 v10.70 · O-1325 v10.77)
 * v10.77(O-1325): 이름 「리저브」(아래 NAME 한 곳) · 모델 칩 Haiku/Sonnet/Opus 를 입력창 바로 위로 · 위 띠 한 줄 · 문서 결과 파일 카드(한 번 눌러 받기→앱 뷰어) · 진행 숫자·경과 시간 · 멈추기 · 이어서 · 최근 파일.
 * 구독 사용량이 가득 차도 쓸 수 있는 방. PC 의 응답기(credit_responder.py)가 월 API 크레딧으로 답한다.
 * v10.70: 늘 보이는 위 띠(남은 크레딧 추정·사용액) · 파일/사진 올리기 · 만든/고친 파일 받기 · PC 문서 고치기. 대화 기록은 이 폰 안에 사본으로 두고, 질문·답 글자는 서버 줄의 note·content_md 에만(곧 비워짐).
 * 서버 줄: kind='credit', op = ask | status | ack. 연동 암호 확인 RPC(submit_memo)로만 보낸다.
 * 스위치 CREDIT_ROOM(app.js): 'off' 면 홈 칸이 보이지 않는다. 알림·접근성·문자 권한을 쓰지 않는다.
 * ==========================================================================*/
(function (global) {
  'use strict';
  var NAME = '리저브';                              // O-1325: 방 이름은 여기 한 곳(PC 가 상태에 이름을 실어 주면 그것을 따른다)
  var KEY = 'smart_credit_v1', MAXT = 60, WAIT_MS = 600000, WAIT_DOC_MS = 1200000, NOPICK_MS = 90000, OUT_KEEP_MS = 6.5 * 86400000;
  var ctx = null, root = null, el = null, inited = false, pollT = 0, statT = 0;
  var PEND = {}, ATT = [];                        // 첨부 원본은 메모리에만(폰 저장소에 안 남김)
  var UP_DEF = { max_mb: 200, max_files: 5, total_mb: 400, images: true, img_edge: 1568, img_n: 4 };
  var OK_EXT = /\.(txt|md|csv|tsv|json|html?|rtf|docx?|xlsx?|pptx?|od[tsp]|hwpx?|pdf|zip|log|xml|ya?ml|png|jpe?g|webp|gif|bmp)$/i, IMG_EXT = /\.(png|jpe?g|webp|gif|bmp)$/i;   // O-1331: PC 가 읽는 형식 모두
  var S = { conv: '', model: 'sonnet', turns: [], acks: [] };
  var ST = { room: null, at: 0, err: false, busy: false };
  var DEEP = false;   // O-1335 「깊게」: 다음 질문 하나만. 보내면 꺼지고 저장하지 않는다
  var MODELS = [{ k: 'haiku', label: 'Haiku', hint: '빠름' }, { k: 'sonnet', label: 'Sonnet', hint: '기본' }, { k: 'opus', label: 'Opus', hint: '꼼꼼' }];   // PC 화면과 같은 이름(서버 MODELS 가 다른 값을 주면 그것을 따른다)
  var FKIND = { docx: ['DOC', '워드'], pptx: ['PPT', '발표'], xlsx: ['XLS', '엑셀'], pdf: ['PDF', 'PDF'], md: ['MD', '글'], txt: ['TXT', '글'], csv: ['CSV', '표'], png: ['IMG', '그림'], jpg: ['IMG', '그림'], jpeg: ['IMG', '그림'], gif: ['IMG', '그림'], webp: ['IMG', '그림'], hwp: ['HWP', '한글'], hwpx: ['HWP', '한글'], doc: ['DOC', '워드'], xls: ['XLS', '엑셀'], ppt: ['PPT', '발표'], rtf: ['RTF', '글'], json: ['JSON', '자료'], html: ['HTML', '웹'], tsv: ['TSV', '표'], zip: ['ZIP', '묶음'], bmp: ['IMG', '그림'], odt: ['ODT', '문서'], ods: ['ODS', '표'], odp: ['ODP', '발표'], log: ['LOG', '기록'], xml: ['XML', '자료'], yaml: ['YAML', '자료'], yml: ['YAML', '자료'] };
  var VIEW_EXT = /\.(docx?|pptx?|xlsx?|pdf|hwpx?)$/i;   // 앱 문서 뷰어로 여는 형식(채팅 첨부 [⬇ 다운로드]와 같은 길)

  function $(i) { return document.getElementById(i); }
  function now() { return Date.now(); }
  function uuid() { return (global.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmt(s) { return esc(s).replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>'); }
  function isObj(x) { return x && typeof x === 'object'; }
  function bridge() { return global.OfficeBridge; }
  function money(v) { v = Number(v) || 0; return '$' + (v < 1 ? v.toFixed(2) : v.toFixed(v < 10 ? 2 : 0)); }

  /* ---- 저장 ---- */
  function load() { try { var d = JSON.parse(localStorage.getItem(KEY) || 'null'); if (isObj(d) && Array.isArray(d.turns)) { S = d; S.acks = S.acks || []; S.model = S.model || 'sonnet'; } } catch (e) {} if (!S.conv) S.conv = uuid().replace(/-/g, '').slice(0, 16); }
  function save() {
    S.turns = S.turns.slice(-MAXT);
    for (var n = 0; n < 200; n++) {
      try { localStorage.setItem(KEY, JSON.stringify(S)); return; }
      catch (e) { if (!(global.CreditSyncPure && global.CreditSyncPure.shed(S))) return; }   // O-1358: 컴퓨터에 있는 것만 덜고, 안 올린 말은 버리지 않는다
    }
  }
  /* ---- O-1358 폰·PC 대화 함께 보기 ---- */
  var SY = null;                                   // global.CreditSync(스위치 CREDIT_SYNC 가 켜져 있을 때)
  function syOn() { return !!(SY && SY.state() !== 'unsupported'); }
  function myDev() {
    var c = global.Capacitor, native_ = !!(c && c.isNativePlatform && c.isNativePlatform());
    return (!native_ && !/Android|iPhone|iPad|Mobile/i.test((global.navigator && navigator.userAgent) || '')) ? 'pc' : 'phone';
  }
  function mine(t) { return !t.remote && !(SY && SY.foreign(t)); }

  /* ---- 순수 부분(시험용) ---- */
  function parseRes(res) {
    if (!isObj(res)) return null;
    var sj = isObj(res.summary_json) ? res.summary_json : {};
    var code = sj.code || res.error || null;
    var status = String(res.status || '');
    if (status === 'rejected' && !code) code = 'bad_sender';
    var pm = String(res.progress_msg || ''), late = /\+late$/.test(pm);             // 응답기가 「단계이름+late」로 시간 상한이 가까움을 알린다
    return { status: status, code: code, text: (typeof res.content_md === 'string' && res.content_md) ? res.content_md : (typeof sj.kept === 'string' ? sj.kept : ''), prog: pm.replace(/\+late$/, ''), late: late, n: Number(res.progress) || 0, msg: sj.msg || '', sj: sj };
  }
  function errMap() { return {
    busy: '앞 질문에 답하는 중이에요. 잠시 뒤에 다시 보내 주세요.',
    off: NAME + '가 꺼져 있어요. 위의 「켜기」를 눌러 주세요.', room_off: NAME + '가 지금 꺼져 있어요. 위의 「켜기」 단추를 누르세요.',
    timeout: '오래 기다려서 취소했어요. 다시 보내 보세요.', restarted: '연결이 잠깐 끊겼어요. 다시 보내 보세요.',
    bad_sender: '연동 암호가 맞지 않아요. 설정에서 다시 넣어 주세요.', offline: '인터넷이 끊겨서 보내지 못했어요. 연결을 확인하고 다시 보내 주세요.',
    notready: '연동 암호를 먼저 넣어 주세요.', nopc: 'PC가 응답하지 않아요. PC가 켜져 있는지 확인해 주세요.', internal: '처리 중 문제가 생겼어요. 다시 보내 보세요.',
    upload_lost: '첨부가 남아 있지 않아요. 파일을 다시 골라 보내 주세요.', upload_fail: '파일을 올리지 못했어요. 연결을 확인하고 다시 보내 주세요.',
    daycap: '오늘 크레딧 한도에 닿았어요.', cyclecap: '이번 달 크레딧 한도에 닿았어요.', sensitive: '키·암호 같은 막아 둔 정보가 보여 ' + NAME + '는 답하지 않아요.'
  }; }
  function errText(code, r) { return (r && r.text) || (r && r.msg) || errMap()[code] || '답을 받지 못했어요. 다시 보내 보세요.'; }
  function stateText(room) {
    if (!room) return { cls: 'unk', tx: 'PC 상태를 확인하는 중이에요' };
    var st = String(room.state || '');
    if (st === 'ready') return { cls: 'ok', tx: NAME + '가 답할 준비가 됐어요' };
    if (st === 'busy') return { cls: 'busy', tx: '앞 질문에 답하는 중이에요' };
    if (st === 'off') return { cls: 'off', tx: NAME + '가 꺼져 있어요' };
    return { cls: 'off', tx: room.human || NAME + '가 꺼져 있어요' };
  }
  function fsize(n) { n = Number(n) || 0; return n >= 1048576 ? (n / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB'; }
  function usd(v) { return '$' + (Number(v) || 0).toFixed(2); }
  // 위 띠 두 줄. u = { month_used, day_used, balance:{total, asof, asof_text, stale, needs_refresh, main} }
  function bandLines(u, t) {
    var b = u && u.balance, l1;
    if (!u) l1 = '남은 크레딧(추정) · PC에서 확인하는 중';
    else if (!b) l1 = '남은 크레딧: Console에서 확인';
    else if (b.total == null) l1 = b.needs_refresh ? '남은 크레딧: 새 기준을 읽어야 해요' : '남은 크레딧: 어림하지 못했어요';
    else {
      var old = b.stale || (b.asof && (t || now()) - Date.parse(b.asof) > 7 * 86400000);
      l1 = '남은 크레딧(추정) 약 ' + usd(b.total) + (old ? ' · 오래됨(' + String(b.asof_text || '').split(' ')[0] + ')' : ' · 기준 ' + (b.asof_text || ''));
    }
    return [l1, u ? '이번 달 사용 ' + usd(u.month_used) + ' · 오늘 ' + usd(u.day_used) : ''];
  }
  // 위 띠 한 줄: 「남은 약 $12.30 · 오늘 $0.41」 (자세한 줄은 눌러서)
  function bandShort(u, t) {
    if (!u) return 'PC에서 확인하는 중';
    var b = u.balance, rest;
    if (!b) rest = '남은 금액: Console 확인';
    else if (b.total == null) rest = b.needs_refresh ? '새 기준이 필요해요' : '남은 금액 어림 불가';
    else {
      var old = b.stale || (b.asof && (t || now()) - Date.parse(b.asof) > 7 * 86400000);
      rest = '남은 약 ' + usd(b.total) + (old ? '(오래됨)' : '');
    }
    return rest + ' · 오늘 ' + usd(u.day_used);
  }
  function extOf(n) { var m = /\.([A-Za-z0-9]{1,5})$/.exec(String(n || '')); return m ? m[1].toLowerCase() : ''; }
  function fileInfo(o) { var e = extOf(o && o.name), k = FKIND[e] || [e ? e.toUpperCase().slice(0, 4) : '파일', '파일']; return { ext: e, badge: k[0], kind: k[1], viewer: VIEW_EXT.test(String(o && o.name || '')) }; }
  function mmss(ms) { var s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); }
  // 기다리는 중 글: 「파일 만드는 중… · 4단계 · 0:42」 (경과는 8초부터, 단계는 2부터)
  function waitLine(t, t1) {
    var base = t.net ? '연결을 다시 잡는 중…' : (t.prog ? progText(t.prog) : (t.live && (t1 || now()) - t.sentAt > NOPICK_MS ? 'PC가 아직 못 받았어요 · 조금만 기다려 주세요' : NAME + '가 생각하는 중…'));
    if (t.stopping) base = '멈추는 중이에요 · 지금 단계가 끝나면 멈춰요';
    var bits = [base];
    if (t.prog && t.n >= 2) bits.push(t.n + '단계');
    var el_ = (t1 || now()) - (t.sentAt || t.ts);
    if (t.prog && el_ >= 8000) bits.push(mmss(el_));
    return bits.join(' · ');
  }
  // 이어서 단추를 띄울 답인가: 멈췄거나 시간이 다 돼 끊겼을 때(PC 화면과 같은 규칙)
  function wantsContinue(t) { return !!(t && (t.canceled || t.late || /이어서/.test(String(t.a || '').slice(-160)))); }
  // 올리기 전 검사: 문제 없으면 '' , 있으면 안내 글
  function fileProblem(f, have, up) {
    up = up || UP_DEF;
    var nm = String(f && f.name || '');
    if (!OK_EXT.test(nm)) return nm + ': 이 형식은 올릴 수 없어요(문서·한글·PDF·그림·zip 만).';
    if (have.length >= up.max_files) return '한 번에 ' + up.max_files + '개까지만 붙일 수 있어요.';
    var img = IMG_EXT.test(nm);
    if (img && up.images === false) return '지금은 사진 올리기가 꺼져 있어요.';
    if (img && have.filter(function (x) { return IMG_EXT.test(x.name); }).length >= up.img_n) return '그림은 한 번에 ' + up.img_n + '장까지예요.';
    if (!img && f.size > up.max_mb * 1048576) return nm + ': 파일이 너무 커요(최대 ' + up.max_mb + 'MB).';
    var sum = have.reduce(function (a, x) { return a + (x.size || 0); }, 0);
    if (!img && sum + f.size > (up.total_mb || 40) * 1048576) return '첨부 합계가 너무 커요(최대 ' + (up.total_mb || 40) + 'MB).';
    return '';
  }
  global.CreditPure = { parseRes: parseRes, errText: errText, stateText: stateText, fmt: fmt, esc: esc, money: money, bandLines: bandLines, bandShort: bandShort, fileProblem: fileProblem,
    fileInfo: fileInfo, waitLine: waitLine, wantsContinue: wantsContinue, mmss: mmss, name: function () { return NAME; } };

  /* ---- 화면 ---- */
  function turnById(id) { for (var i = 0; i < S.turns.length; i++) if (S.turns[i].id === id) return S.turns[i]; return null; }
  function active() { for (var i = S.turns.length - 1; i >= 0; i--) if ((S.turns[i].st === 'send' || S.turns[i].st === 'wait') && mine(S.turns[i])) return S.turns[i]; return null; }
  function fileCard(o, t, i) {
    var f = fileInfo(o), old = t && t.ts && now() - (o.at || t.ts) > OUT_KEEP_MS && !(o.f && syOn()), atPc = !o.url && !(o.f && syOn());
    return '<button type="button" class="cr-file' + (old ? ' old' : '') + '" data-dl="' + esc(t.id) + '" data-i="' + i + '" aria-label="' + esc((old ? '기간이 지났어요 · ' : '받기 · ') + o.name) + '">' +
      '<span class="cr-fi cr-fi-' + esc(f.ext || 'x') + '" aria-hidden="true">' + esc(f.badge) + '</span>' +
      '<span class="cr-fn"><b>' + esc(o.name) + '</b><small>' + esc(f.kind) + ' · ' + esc(fsize(o.size)) + (f.viewer && /\.(docx|pptx|xlsx)$/i.test(o.name) ? ' · ' + esc(NAME) + ' 초안' : '') + (atPc && o.where ? ' · PC의 ' + esc(o.where) + ' 폴더' : '') + '</small></span>' +
      '<span class="cr-fgo">' + (old ? '기간 지남' : (atPc ? 'PC에 있음' : '받기')) + '</span></button>';
  }
  function bubble(t) {
    var an = (t.atts || []).map(function (a) { return '<span class="cr-att">' + esc(a.name) + '</span>'; }).join('');
    var dv = (syOn() && (t.dev === 'phone' || t.dev === 'pc')) ? '<small class="cr-dev">' + (t.dev === 'pc' ? 'PC' : '폰') + '</small>' : '';
    var h = t.kind === 'notice' ? '' : '<div class="cr-row me">' + dv + '<div class="cr-b me">' + (an ? '<div class="cr-atts">' + an + '</div>' : '') + fmt(t.q) + '</div></div>';
    if ((t.st === 'send' || t.st === 'wait') && !mine(t)) {
      h += '<div class="cr-row"><span class="cr-av" aria-hidden="true"></span><div class="cr-b k wait" data-sig="r' + (t.stopping ? 1 : 0) + '"><span class="cr-dots"><i></i><i></i><i></i></span> <span class="cr-wt">' + (t.stopping ? '멈추는 중이에요 · 지금 단계가 끝나면 멈춰요' : '다른 기기에서 보낸 말이에요 · 답하는 중이에요') + '</span><div class="cr-act"><button type="button" class="cr-stop" data-stop="' + esc(t.id) + '"' + (t.stopping ? ' disabled' : '') + '>' + (t.stopping ? '멈추는 중…' : '멈추기') + '</button></div></div></div>';
    } else if (t.st === 'send' || t.st === 'wait') {
      var w = t.st === 'send' ? (t.atts && t.atts.length ? '파일을 올리고 보내는 중…' : '보내는 중…') : waitLine(t);
      var late = (t.st === 'wait' && t.late) ? '<div class="cr-late">시간이 거의 다 됐어요. 곧 만든 데까지 저장하고 「이어서」로 이어 갈 수 있게 해요.</div>' : '';
      var stop = (t.st === 'wait' && t.prog) ? '<div class="cr-act"><button type="button" class="cr-stop" data-stop="' + esc(t.id) + '"' + (t.stopping ? ' disabled' : '') + '>' + (t.stopping ? '멈추는 중…' : '멈추기') + '</button></div>' : '';
      h += '<div class="cr-row"><span class="cr-av" aria-hidden="true"></span><div class="cr-b k wait" data-sig="' + sigOf(t) + '"><span class="cr-dots"><i></i><i></i><i></i></span> <span class="cr-wt">' + esc(w) + '</span>' + late + stop + '</div></div>';
    } else if (t.st === 'err') {
      var cont = (t.code === 'restarted' || t.code === 'timeout' || t.code === 'nopc') && docsOn() ? '<button type="button" class="cr-retry" data-cont="1">이어서</button> ' : '';
      h += '<div class="cr-row"><span class="cr-av" aria-hidden="true"></span><div class="cr-b k err">' + fmt(t.a || errText(t.code)) + '<div class="cr-act">' + cont + '<button type="button" class="cr-retry" data-retry="' + esc(t.id) + '">다시 보내기</button></div></div></div>';
    } else {
      var meta = t.cost != null ? '<div class="cr-meta">이번 답 ' + esc(money(t.cost)) + (t.deep ? ' · 깊게' : '') + (t.searches ? ' · 검색 ' + t.searches + '번' : '') + (t.files ? ' · 파일 ' + t.files + '개 읽음' : '') + (t.steps >= 2 ? ' · ' + t.steps + '단계' : '') + '</div>' : '';
      var outs = (t.outs || []).map(function (o, i) { return fileCard(o, t, i); }).join('');
      if (outs) outs = '<div class="cr-outs">' + outs + '</div>';
      var cont2 = (wantsContinue(t) && t === lastDone() && docsOn()) ? '<div class="cr-act"><button type="button" class="cr-retry" data-cont="1">이어서</button></div>' : '';
      h += '<div class="cr-row"><span class="cr-av" aria-hidden="true"></span><div class="cr-b k">' + fmt(t.a) + outs + cont2 + meta + '</div></div>';
    }
    return h;
  }
  function sigOf(t) { return (t.late ? 1 : 0) + '' + (t.stopping ? 1 : 0) + (t.prog ? 1 : 0); }
  function lastDone() { for (var i = S.turns.length - 1; i >= 0; i--) if (S.turns[i].st === 'done' && !S.turns[i].kind) return S.turns[i]; return null; }
  function docsOn() { return ST.room ? !!ST.room.docs : !!S.docs; }   // PC 상태를 아직 못 받았으면 지난번에 알던 값
  function progText(p) { return ({ hpfind: '홈페이지에서 찾는 중…', hpedit: '홈페이지 고치는 중… (아직 안 올림)', hpcard: '확인 카드 만드는 중… (1분쯤)', pc: '1랩·자비스 확인하는 중…', received: '받았어요 · 생각하는 중…', queued: '순서를 기다리는 중…', read: '파일 읽는 중…', find: '파일 찾는 중…', search: '웹에서 찾는 중…', write: '파일 만드는 중…', send: '앱으로 보내는 중…', retry: '잠시 뒤 다시 시도하는 중…', summarizing: '정리하는 중…', thinking: '생각하는 중…', gen: '그림 주문 넣는 중…', edit: '파일 고치는 중…', move: '파일 옮기는 중…', offer: '받을 파일 준비하는 중…', attach: '첨부 읽는 중…', late: '마무리하는 중…' })[p] || '생각하는 중…'; }
  function renderLog() {
    if (!S.turns.length) { el.log.innerHTML = '<div class="cr-empty"><span class="cr-orb" aria-hidden="true"></span><b>' + esc(NAME) + '</b><span>글·워드·발표·엑셀을 만들거나 파일을 읽어 드려요. 구독 사용량은 쓰지 않아요.</span></div>'; return; }
    el.log.innerHTML = S.turns.map(function (t) { return '<div class="cr-turn" data-t="' + esc(t.id) + '">' + bubble(t) + '</div>'; }).join('');
  }
  function paintTurn(t) {
    var n = el.log.querySelector('[data-t="' + t.id + '"]');
    if (!n) { renderLog(); return; }
    // O-1321: 답 기다리는 중 진행 문구만 바뀔 때는 글자만 바꾼다(말풍선을 다시 그리면 crIn 효과가 또 재생됨). 안내·멈추기 단추 모양이 바뀌면 그때만 다시 그림
    if (t.st === 'wait' && mine(t)) {
      var wb = n.querySelector('.cr-b.wait'), sig = sigOf(t);
      if (wb && wb.getAttribute('data-sig') === sig) {
        var sp = wb.querySelector('.cr-wt'), nt = waitLine(t);
        if (sp) { if (sp.textContent !== nt) sp.textContent = nt; return; }
      }
    }
    n.innerHTML = bubble(t);
    var rows = n.querySelectorAll('.cr-row'); for (var i = 0; i < rows.length; i++) rows[i].classList.add('re');   // 다시 그린 줄은 들어오는 효과 없이
  }
  function toBottom() { try { var s = document.scrollingElement || document.documentElement; s.scrollTop = s.scrollHeight; } catch (e) {} }
  // PC 가 상태에 실어 준 이름·모델 이름이 있으면 그것을 따른다(없으면 위 NAME·MODELS 그대로)
  function applyRoom() {
    var r = ST.room; if (!r) return;
    if (r.name && String(r.name) !== NAME) { NAME = String(r.name).slice(0, 12); applyName(); }
    if (isObj(r.models)) MODELS.forEach(function (m) { if (r.models[m.k]) m.label = String(r.models[m.k]).slice(0, 10); if (isObj(r.model_hints) && r.model_hints[m.k]) m.hint = String(r.model_hints[m.k]).slice(0, 6); });
  }
  function applyName() {
    try {
      var bs = document.querySelectorAll('#chatModeSeg [data-mode="credit"], #crModeSeg [data-mode="credit"]');
      for (var i = 0; i < bs.length; i++) bs[i].textContent = NAME;
      if (el && el.input) el.input.setAttribute('placeholder', NAME + '에게 물어보기');
    } catch (e) {}
  }
  function paintChipsModel() {
    var btns = el.seg.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) {
      var m = MODELS.filter(function (x) { return x.k === btns[i].getAttribute('data-m'); })[0];
      if (m && (btns[i].firstChild.textContent !== m.label || btns[i].lastChild.textContent !== m.hint)) { btns[i].firstChild.textContent = m.label; btns[i].lastChild.textContent = m.hint; }
      btns[i].setAttribute('aria-pressed', btns[i].getAttribute('data-m') === S.model ? 'true' : 'false');
    }
  }
  function paintDeep() {
    var d = (ST.room && isObj(ST.room.deep)) ? ST.room.deep : null, on = !!(d && d.on);
    if (!on) DEEP = false;
    el.deep.style.display = on ? '' : 'none';
    el.deep.setAttribute('aria-pressed', DEEP ? 'true' : 'false');
    var tx = on ? String((d.est || {})[S.model] || '').slice(0, 20) : '';
    if (el.deep.lastChild.textContent !== tx) el.deep.lastChild.textContent = tx;
  }
  function paintTop() {
    applyRoom();
    paintDeep();
    var s = stateText(ST.err ? null : ST.room);
    if (ST.err) s = { cls: 'unk', tx: 'PC와 연결이 멈춰 있어요' };
    el.dot.className = 'cr-dot ' + s.cls; el.stx.textContent = s.tx;
    var u = (ST.room && ST.room.usage) || S.usage || null;
    var bl = bandLines(u);
    el.b1.textContent = (s.cls === 'ok' || s.cls === 'busy' || (s.cls === 'unk' && u)) ? bandShort(u) : s.tx;     // 한 줄: 평소엔 남은 금액·오늘 사용, 쉬는 중·끊김이면 그 안내
    el.b2.textContent = (bl[0] ? bl[0] : '') + (bl[1] ? ' · ' + bl[1] : '');
    var more = [];
    if (u && u.balance && u.balance.sub) more = more.concat(u.balance.sub);
    if (u) more.push('이 방 한도: 오늘 ' + usd(u.day_cap) + ' · 이번 달 ' + usd(u.month_cap) + ' · 한 번 ' + usd(u.per_ask_cap));
    more.push('남은 금액은 어림이에요. 정확한 값은 Console(platform.claude.com)에서 확인하세요.');
    el.moreTx.innerHTML = more.map(esc).join('<br>');
    paintChipsModel();
    var en = !(ST.room && ST.room.enabled === false);           // O-1396: 대표님 스위치. 못 받았거나 옛 PC 프로그램이면 켜진 것으로 본다
    el.off.style.display = en ? 'none' : ''; el.pwr.style.display = en ? '' : 'none';
    var busy = !!active();
    el.send.setAttribute('aria-disabled', busy ? 'true' : 'false');
    el.recent.disabled = !!busy;
    el.hint.textContent = (ST.room && ST.room.notice) ? ST.room.notice : '';
    el.hint.style.display = el.hint.textContent ? '' : 'none';
  }

  /* ---- 보내기·받기 ---- */
  function uploadAll(t) {
    var files = PEND[t.id] || [], out = [];
    return files.reduce(function (p, f, i) {
      return p.then(function () { return bridge().uploadCredit(t.id, i, f.blob, f.name).then(function (key) { out.push({ key: key, name: f.name }); }); });
    }, Promise.resolve()).then(function () { return out; });
  }
  function submit(t) {
    t.st = 'send'; save(); paintTurn(t);
    if (t.atts && t.atts.length && !PEND[t.id]) { t.st = 'err'; t.code = 'upload_lost'; t.a = ''; save(); paintTurn(t); paintTop(); return; }
    var stage = 'upload';
    uploadAll(t).then(function (keys) {
      stage = 'send';
      var o = { id: t.id, token: t.tok, op: 'ask', model: t.model, deep: !!t.deep, conv: t.conv || S.conv, note: t.q, files: keys, dev: myDev() };
      if (SY) o.after = t.after || global.CreditSyncPure.lastDoneId(S.turns, t.id);     // O-1358: 옛 화면의 「응」이 승인이 되지 않게 PC 가 가른다
      delete t.after;
      return bridge().sendCredit(o);
    }).then(function () {
      t.st = 'wait'; t.sentAt = now(); t.live = true; t.prog = ''; save(); paintTurn(t); paintTop(); schedulePoll(400);
    }).catch(function (e) {
      t.st = 'err'; t.code = (e && e.badpass) ? 'bad_sender' : ((e && e.notready) ? 'notready' : (stage === 'upload' ? 'upload_fail' : 'offline')); t.a = ''; save(); paintTurn(t); paintTop();
    });
  }
  function ask(text, fromBtn) {
    text = String(text || '').trim();
    if ((!text && !ATT.length) || active()) return;
    if (!(ctx && ctx.getPass && ctx.getPass())) { try { ctx.askPass && ctx.askPass(NAME + '를 쓰려면 연동 암호가 필요해요'); } catch (e) {} return; }
    var t = { id: uuid(), tok: uuid(), q: text || '(첨부만 보냄)', a: '', st: 'send', ts: now(), model: S.model, dev: myDev(), conv: S.conv };
    if (SY) t.win = SY.win;
    if (DEEP) { t.deep = true; DEEP = false; }
    if (ATT.length) { t.atts = ATT.map(function (f) { return { name: f.name }; }); PEND[t.id] = ATT; ATT = []; paintChips(); }
    S.turns.push(t); save(); renderLog(); paintTop(); toBottom();
    if (!fromBtn) { el.input.value = ''; grow(); }
    var oldRecent = el.log.querySelector('.cr-recentbox'); if (oldRecent) oldRecent.remove();
    submit(t);
  }
  /* ---- 첨부 ---- */
  function upRules() { return (ST.room && ST.room.up) || UP_DEF; }
  function say(m) { if (ctx.toast) ctx.toast(m, 4000); }
  function paintChips() {
    el.chips.innerHTML = ATT.map(function (f, i) { return '<span class="cr-chip"><span>' + esc(f.name) + '</span><button type="button" data-rm="' + i + '" aria-label="빼기">×</button></span>'; }).join('');
    el.chips.style.display = ATT.length ? '' : 'none';
  }
  // 큰 사진은 폰에서 긴 변 img_edge 로 줄여 보낸다(올리는 시간·PC 상한). 줄이지 못하면 원본 그대로.
  function shrink(file, edge) {
    return new Promise(function (resolve) {
      var keep = { blob: file, name: file.name, size: file.size };
      if (!/\.(png|jpe?g|webp|bmp)$/i.test(file.name)) return resolve(keep);
      var url = URL.createObjectURL(file), img = new Image();
      function done(v) { URL.revokeObjectURL(url); resolve(v); }
      img.onerror = function () { done(keep); };
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight, r = Math.min(1, edge / Math.max(w, h));
        if (r >= 1 && file.size <= 3 * 1048576) return done(keep);
        try {
          var cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(w * r)); cv.height = Math.max(1, Math.round(h * r));
          var g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height);
          cv.toBlob(function (b) { done(b ? { blob: b, name: file.name.replace(/\.[^.]+$/, '') + '.jpg', size: b.size } : keep); }, 'image/jpeg', 0.85);
        } catch (e) { done(keep); }
      };
      img.src = url;
    });
  }
  function addFiles(list) {
    var arr = Array.prototype.slice.call(list || []);
    if (!arr.length) return;
    var up = upRules();
    arr.reduce(function (p, f) {
      return p.then(function () {
        var bad = fileProblem(f, ATT, up);
        if (bad) { say(bad); return; }
        return shrink(f, up.img_edge || 1568).then(function (x) { if (ATT.length < up.max_files) { ATT.push(x); paintChips(); } });
      });
    }, Promise.resolve());
  }
  function fail(t, code, r) { t.st = 'err'; t.code = code; t.a = errText(code, r); save(); paintTurn(t); paintTop(); if (code !== 'offline' && code !== 'notready') queueAck(t.id); if (SY && code === 'stale') SY.later(); }
  function waitMs() { return docsOn() ? WAIT_DOC_MS : WAIT_MS; }   // 문서 만들기는 10~15분 걸릴 수 있어 20분까지 기다린다
  function succeed(t, r) {
    t.st = 'done'; t.a = r.text; t.prog = ''; t.stopping = false; t.canceled = !!(r.sj && r.sj.canceled); t.steps = Number((r.sj && r.sj.steps) || t.n) || 0; if (r.late) t.late = true;
    var sj = r.sj || {}; t.cost = sj.cost != null ? sj.cost : null; t.searches = sj.searches || 0; t.files = sj.files || 0;
    t.outs = Array.isArray(sj.outs) ? sj.outs.slice(0, 5) : []; delete PEND[t.id];
    if (isObj(sj.usage)) { S.usage = sj.usage; if (ST.room) ST.room.usage = sj.usage; }
    save(); paintTurn(t); paintTop(); toBottom(); queueAck(t.id);
    if (SY) SY.later();                                                     // O-1358: 파일이 있는 곳까지 컴퓨터 기록으로 채운다
    if (sj.panel && global.CreditPc) global.CreditPc.open();      // O-1351: 확인 카드·단추가 있는 답
  }
  function applyRes(t, res) {
    var r = parseRes(res);
    if (!r) { if (now() - t.ts > waitMs()) fail(t, 'timeout'); return; }
    t.net = false;
    if (r.status === 'done') {
      if (r.code && r.code !== 'canceled') return fail(t, r.code, r);
      return succeed(t, r);
    }
    if (r.status === 'rejected') return fail(t, r.code || 'bad_sender', r);
    if (r.status === 'processing') {
      var chg = (r.prog && r.prog !== t.prog) || (r.n && r.n !== t.n) || (r.late && !t.late);
      if (r.prog) t.prog = r.prog;
      if (r.n) t.n = r.n;
      if (r.late) t.late = true;
      if (chg) { save(); paintTurn(t); }
    }
    if (r.status === 'processing') t.live = false;
    if (now() - t.ts > waitMs()) return fail(t, 'nopc');
    if (r.status === 'pending' && now() - t.sentAt > NOPICK_MS * 2) return fail(t, 'nopc');
  }
  function schedulePoll(ms) { if (pollT) return; pollT = setTimeout(pollTick, ms == null ? 1500 : ms); }
  function pollTick() {
    pollT = 0;
    var t = active(); if (!t || t.st !== 'wait') return;
    bridge().poll(t.id, t.tok).then(function (res) { applyRes(t, res); }, function () { if (!t.net) { t.net = true; paintTurn(t); } })
      .then(function () { if (active()) schedulePoll(); });
  }
  var ackBusy = false;
  function queueAck(id) { if (S.acks.indexOf(id) < 0) S.acks.push(id); save(); flushAcks(); }
  function flushAcks() {
    if (ackBusy || !S.acks.length || !bridge() || !(ctx && ctx.getPass && ctx.getPass())) return;
    var id = S.acks[0]; ackBusy = true;
    bridge().sendCredit({ id: uuid(), token: uuid(), op: 'ack', targetId: id, note: '' }).then(function () { S.acks = S.acks.filter(function (x) { return x !== id; }); save(); ackBusy = false; if (S.acks.length) flushAcks(); }).catch(function () { ackBusy = false; });
  }

  /* ---- 상태 보기(status) — 방이 열려 있는 동안만 ---- */
  function statusTick() {
    statT = 0;
    if (!isOpen() || document.hidden || ST.busy) return arm(30000);
    if (!(ctx && ctx.getPass && ctx.getPass()) || !bridge() || !bridge().sendCredit) return;
    ST.busy = true;
    var id = uuid(), tok = uuid(), t0 = now();
    function done(room, err) { ST.busy = false; if (room && SY) SY.onHead(room.hist); if (room) { var dchg = !!room.docs !== !!S.docs; ST.room = room; ST.err = false; ST.at = now(); S.docs = !!room.docs; if (isObj(room.usage)) S.usage = room.usage; save(); if (dchg && !active()) renderLog(); } else if (err) ST.err = true; paintTop(); arm(err ? 45000 : 60000); }
    function look() {
      if (!isOpen()) { ST.busy = false; return; }
      bridge().poll(id, tok).then(function (res) {
        var r = parseRes(res);
        if (r && r.status === 'done') { if (r.sj && r.sj.room) return done(r.sj.room); return done(null, true); }
        if (now() - t0 > 40000) return done(null, true);
        setTimeout(look, 1200);
      }, function () { if (now() - t0 > 20000) return done(null, true); setTimeout(look, 2000); });
    }
    bridge().sendCredit({ id: id, token: tok, op: 'status', watch: true, note: '' }).then(look).catch(function () { done(null, true); });
  }
  function arm(ms) { if (statT) clearTimeout(statT); if (isOpen()) statT = setTimeout(statusTick, ms); }
  function isOpen() { return !!(root && root.style.display !== 'none' && root.offsetParent !== null); }

  /* ---- 받기 · 멈추기 · 최근 파일 ---- */
  // 한 번 누르면 받고 곧바로 연다. 워드·발표·엑셀·PDF·한글은 채팅 첨부 [⬇ 다운로드]와 같은 길(저장 확인 뒤 앱 문서 뷰어 — 폰에 오피스 앱이 없어도 열림, 뒤로 = 이 방), 그 밖은 저장 뒤 시스템 열기
  var fetching = false;
  function getFile(o, turn, i) {
    if (!ctx.download) return;
    var old = turn && turn.ts && now() - (o.at || turn.ts) > OUT_KEEP_MS;
    function go() { ctx.download(o.url, o.name, { viewer: fileInfo(o).viewer, mime: '', from: { screen: 'credit' } }); }
    if (o.url && !old) return go();
    if (o.f && syOn() && turn && turn.id !== 'rc') {                        // O-1358: 다른 기기의 답·기간 지난 파일은 컴퓨터에서 다시 올려 받는다
      if (fetching) return;
      fetching = true; say('컴퓨터에서 파일을 가져오는 중이에요…');
      rpc('file', 180000, { targetId: turn.id, idx: i }).then(function (r) {
        fetching = false;
        var u = r && r.sj && Array.isArray(r.sj.outs) && r.sj.outs[0];
        if (!u || r.code) { say((r && (r.text || r.msg)) || '파일을 가져오지 못했어요. PC가 켜져 있는지 확인해 주세요.'); return; }
        o.url = u.url; o.at = now(); save(); renderLog(); go();
      });
      return;
    }
    if (old) { say('받을 수 있는 기간(7일)이 지났어요. 「최근 파일」에서 다시 받거나 다시 만들어 달라고 해 보세요.'); return; }
    say(o.where ? 'PC의 ' + o.where + ' 폴더에 있어요.' : '이 파일은 여기서 받을 수 없어요. 「최근 파일」에서 찾아 주세요.');
  }
  function stop(t) {
    if (!t || t.st !== 'wait' || t.stopping) return;
    t.stopping = true; save(); paintTurn(t);
    bridge().sendCredit({ id: uuid(), token: uuid(), op: 'cancel', targetId: t.id, note: '' }).catch(function () { t.stopping = false; paintTurn(t); say('멈추기 신호를 보내지 못했어요. 연결을 확인해 주세요.'); });
  }
  var RC = [];     // 「최근 파일」 목록(화면에만 잠깐, 저장하지 않음)
  function rpc(op, tmo, extra) {
    return new Promise(function (resolve) {
      var id = uuid(), tok = uuid(), t0 = now();
      function look() {
        bridge().poll(id, tok).then(function (res) {
          var r = parseRes(res);
          if (r && r.status === 'done') { r.rid = id; return resolve(r); }
          if (now() - t0 > tmo) return resolve(null);
          setTimeout(look, 1200);
        }, function () { if (now() - t0 > tmo) return resolve(null); setTimeout(look, 2000); });
      }
      var o = { id: id, token: tok, op: op, watch: true, note: '' };
      for (var k in (extra || {})) o[k] = extra[k];                     // O-1351: act·aid·conv
      bridge().sendCredit(o).then(look).catch(function () { resolve(null); });
    });
  }
  function showRecent() {
    if (!(ctx && ctx.getPass && ctx.getPass())) { try { ctx.askPass && ctx.askPass(NAME + '를 쓰려면 연동 암호가 필요해요'); } catch (e) {} return; }
    var old = el.log.querySelector('.cr-recentbox'); if (old) old.remove();
    if (!S.turns.length) el.log.innerHTML = '';
    var box = document.createElement('div'); box.className = 'cr-turn cr-recentbox';
    box.innerHTML = '<div class="cr-row re"><span class="cr-av" aria-hidden="true"></span><div class="cr-b k"><span class="cr-dots"><i></i><i></i><i></i></span> <span>최근 만든 파일을 찾는 중…</span></div></div>';
    el.log.appendChild(box); toBottom(); el.recent.disabled = true;
    rpc('recent', 45000).then(function (r) {
      el.recent.disabled = !!active();
      var outs = r && r.sj && Array.isArray(r.sj.outs) ? r.sj.outs.slice(0, 5) : null;
      if (!box.parentNode) return;
      if (!outs) { box.innerHTML = '<div class="cr-row re"><span class="cr-av" aria-hidden="true"></span><div class="cr-b k err">최근 파일을 불러오지 못했어요. PC가 켜져 있는지 확인하고 다시 눌러 주세요.</div></div>'; return; }   // 「0개」가 아니라 「못 불러옴」
      RC = outs;
      box.innerHTML = '<div class="cr-row re"><span class="cr-av" aria-hidden="true"></span><div class="cr-b k">' + (outs.length ? '<b>최근에 만든 파일</b> · 누르면 받아서 열어요<div class="cr-outs">' + outs.map(function (o, i) { return fileCard(o, { id: 'rc', ts: now() }, i); }).join('') + '</div>' : '아직 만든 파일이 없어요.') + '</div></div>';
      toBottom();
    });
  }

  /* ---- 입력 ---- */
  var growRaf = 0;   // O-1321: 케이 채팅 autoGrowChat 과 같은 방식 — 프레임당 1회로 합쳐 글자마다 레이아웃이 도는 것을 막는다
  function grow() {
    if (growRaf) return;
    growRaf = requestAnimationFrame(function () {
      growRaf = 0;
      try { el.input.style.height = 'auto'; el.input.style.height = Math.min(el.input.scrollHeight, 140) + 'px'; } catch (e) {}
    });
  }
  function newChat() {
    if (active()) { ctx.toast && ctx.toast('답하는 중에는 새 대화를 시작할 수 없어요'); return; }
    if (SY) { if (!S.turns.length) return; ATT = []; PEND = {}; DEEP = false; paintChips(); SY.newConv(); return; }   // O-1358: 지난 대화는 남긴다
    S.conv = uuid().replace(/-/g, '').slice(0, 16); S.turns = []; ATT = []; PEND = {}; DEEP = false; paintChips(); save(); renderLog(); paintTop();
  }
  function open() { if (!inited) return; ctx.openScreen(); renderLog(); paintTop(); setTimeout(toBottom, 30); ST.err = false; statusTick(); var t = active(); if (t) { if (t.st === 'send') submit(t); else schedulePoll(0); } flushAcks(); if (SY) SY.soon(); }
  function back() { return false; }
  function init(c) {
    if (inited) return true;
    ctx = c || {}; root = $('creditView'); if (!root) return false;
    el = { log: $('crLog'), input: $('crInput'), send: $('crSend'), dot: $('crDot'), stx: $('crStatusTx'), seg: $('crSeg'), hint: $('crHint'), newBtn: $('crNew'),
      band: $('crBand'), bandBtn: $('crBandBtn'), b1: $('crB1'), b2: $('crB2'), more: $('crMore'), moreTx: $('crMoreTx'), add: $('crAdd'), file: $('crFile'), chips: $('crChips'), recent: $('crRecent'), deep: $('crDeep'), off: $('crOff'), on: $('crOn'), pwr: $('crPwr') };
    for (var k in el) if (!el[k]) return false;
    load();
    S.turns.forEach(function (t) { if (t.st === 'send' && now() - t.ts > 300000) { t.st = 'err'; t.code = 'offline'; } });
    inited = true;
    if (c.sync === 'on' && global.CreditSync) {
      SY = global.CreditSync;
      SY.init({
        S: function () { return S; }, bridge: bridge, uuid: uuid, parseRes: parseRes, ack: queueAck, isOpen: isOpen, toast: function (m, ms) { if (ctx.toast) ctx.toast(m, ms); },
        ready: function () { return !!(ctx.getPass && ctx.getPass() && bridge() && bridge().sendCredit); },
        busy: function () { return !!active(); },
        holding: function () { return !!(active() || ATT.length || String(el.input.value || '').trim()); },
        changed: function (redraw) {
          save(); if (redraw) { var keepBox = el.log.querySelector('.cr-pcbox'); renderLog(); if (keepBox) el.log.appendChild(keepBox); if (isOpen()) toBottom(); }
          paintTop(); var a = active(); if (a && a.st === 'wait') schedulePoll(0);
        }
      });
      var hb = $('crPast');
      if (hb) { hb.style.display = ''; hb.addEventListener('click', function () { SY.showList(); }); el.band.classList.add('sy'); }
    }
    applyName();
    var pcb = $('crPc');                                             // O-1351: 「PC·홈페이지」
    if (global.CreditPc && pcb) {
      global.CreditPc.init({ log: el.log, rpc: rpc, bottom: toBottom, conv: function () { return S.conv; },
        ready: function () { if (ctx && ctx.getPass && ctx.getPass()) { if (!S.turns.length) el.log.innerHTML = ''; return true; } try { ctx.askPass && ctx.askPass(NAME + '를 쓰려면 연동 암호가 필요해요'); } catch (e) {} return false; },
        keep: function (q, a, rid) {
          var t = { id: rid || uuid(), tok: uuid(), q: q, a: a, st: 'done', ts: now(), model: S.model };
          if (syOn()) { t.kind = 'notice'; t.label = q; t.q = ''; t.sy = 1; }     // 컴퓨터가 같은 번호로 적어 둔다(두 번 안 생기게)
          S.turns.push(t); save(); renderLog(); toBottom(); } });
      pcb.addEventListener('click', function () { if (!active()) global.CreditPc.open(); });
    } else if (pcb) pcb.style.display = 'none';
    if (c && c.fit === 'on' && global.RoomFit && global.RoomFit.isActive && global.RoomFit.isActive()) {          // O-1322(v10.76): 좁은 폰 화면 — 위에 붙어 다니는 크레딧 띠를 내려 읽을 땐 접는다
      global.RoomFit.attach({ root: root, onKb: function () { setTimeout(global.RoomFit.toBottom, 60); }, onNi: function (on) { if (on) { setTimeout(global.RoomFit.toBottom, 90); setTimeout(global.RoomFit.toBottom, 380); } } });
    }
    function power(on, b) {                                           // O-1396: PC 의 방 스위치(켜기·끄기). 연동 암호 확인된 줄만 PC 가 받는다
      if (!(ctx && ctx.getPass && ctx.getPass())) { try { ctx.askPass && ctx.askPass(NAME + ' 스위치를 쓰려면 연동 암호가 필요해요'); } catch (e) {} return; }
      if (b.disabled) return;
      if (!on && !global.confirm(NAME + ' 방을 끌까요? 끄면 답하지 않고, 위쪽 「켜기」로 다시 켤 수 있어요.')) return;
      b.disabled = true;
      rpc('power', 60000, { on: on }).then(function (r) {
        b.disabled = false;
        if (!r || r.code) { say((r && r.text) || 'PC 응답을 못 받았어요. 스위치가 바뀌지 않았어요. 연결을 확인해 주세요.'); return; }
        if (ST.room) ST.room.enabled = !!(r.sj && r.sj.enabled !== undefined ? r.sj.enabled : on);
        paintTop(); arm(500);
      });
    }
    el.on.addEventListener('click', function () { power(true, el.on); });
    el.pwr.addEventListener('click', function () { power(false, el.pwr); });
    el.send.addEventListener('click', function () { ask(el.input.value); });
    el.input.addEventListener('input', grow);
    // O-1321 v10.74: 폰 네이티브 입력 바(native-input.js)의 ＋ 는 웹 파일칸을 대신 누를 수 없어 이 입구로 파일을 넘긴다(케이 채팅 SmartAttach.chat 과 같은 방식)
    if (global.SmartAttach) global.SmartAttach.credit = function (files) { if (!active()) addFiles(files); };
    el.add.addEventListener('click', function () { if (!active()) el.file.click(); });
    el.file.addEventListener('change', function () { addFiles(el.file.files); el.file.value = ''; });
    el.chips.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('button[data-rm]'); if (!b) return; ATT.splice(Number(b.getAttribute('data-rm')), 1); paintChips(); });
    el.bandBtn.addEventListener('click', function () { var o = el.bandBtn.getAttribute('aria-expanded') !== 'true'; el.bandBtn.setAttribute('aria-expanded', o ? 'true' : 'false'); el.more.style.display = o ? '' : 'none'; });
    el.recent.addEventListener('click', function () { if (!active()) showRecent(); });
    setInterval(function () { var t = active(); if (t && t.st === 'wait' && isOpen() && !document.hidden) paintTurn(t); }, 1000);     // 경과 시간(0:42)만 글자로 갱신
    root.addEventListener('dragover', function (e) { e.preventDefault(); });
    root.addEventListener('drop', function (e) { e.preventDefault(); if (!active() && e.dataTransfer) addFiles(e.dataTransfer.files); });
    el.input.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && global.innerWidth > 700) { e.preventDefault(); ask(el.input.value); } });
    el.newBtn.addEventListener('click', newChat);
    el.deep.addEventListener('click', function () { if (active()) return; DEEP = !DEEP; paintDeep(); });
    el.seg.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('button[data-m]'); if (!b || active()) return; S.model = b.getAttribute('data-m'); save(); paintTop(); });
    el.log.addEventListener('click', function (e) {
      var d = e.target.closest && e.target.closest('[data-dl]');
      if (d) { var id0 = d.getAttribute('data-dl'), x = id0 === 'rc' ? { id: 'rc', outs: RC, ts: now() } : turnById(id0), n0 = Number(d.getAttribute('data-i')), o = x && x.outs && x.outs[n0]; if (o) getFile(o, x, n0); return; }
      var sb = e.target.closest && e.target.closest('[data-stop]'); if (sb) { stop(turnById(sb.getAttribute('data-stop'))); return; }
      var cb = e.target.closest && e.target.closest('[data-cont]'); if (cb) { if (!active()) ask('이어서 해 주세요', true); return; }
      var b = e.target.closest && e.target.closest('[data-retry]'); if (!b) return;
      var t = turnById(b.getAttribute('data-retry'));
      if (t && !active()) {
        var seen = SY ? global.CreditSyncPure.lastDoneId(S.turns) : '';
        // 컴퓨터가 아직 처리 중일 수 있는 말(응답 없음·시간 넘김)은 그대로 두고 새 말로 다시 보낸다 — 늦게 온 답이 그 자리에 남는다
        if (SY && t.sentAt && (t.code === 'nopc' || t.code === 'timeout')) { var keepOld = t; t = JSON.parse(JSON.stringify(keepOld)); delete t.sentAt; S.turns.push(t); var wasKept = true; }
        var old = t.id; if (SY && !wasKept && (t.sentAt || t.remote)) SY.removed(old); t.id = uuid(); if (SY && seen) t.after = seen; if (PEND[old]) { PEND[t.id] = PEND[old]; delete PEND[old]; } t.tok = uuid(); t.ts = now(); t.a = ''; t.code = null; t.remote = 0; t.sy = 0; t.outs = []; t.dev = myDev(); t.conv = S.conv; if (SY) t.win = SY.win; submit(t); }
    });
    document.addEventListener('visibilitychange', function () { if (!document.hidden && isOpen()) { statusTick(); if (active()) schedulePoll(0); flushAcks(); } });
    return true;
  }
  global.CreditChat = { get NAME() { return NAME; }, init: init, open: open, back: back, isOpen: isOpen, Pure: global.CreditPure };
})(window);
