/* ============================================================================
 * credit-pc.js — 리저브의 「PC·홈페이지」 판과 홈페이지 확인 카드 (O-1351 v10.86)
 * PC 응답기의 op = panel(상태 읽기) · act(화면 단추) 를 쓴다. 올려·버리기·되돌리기·멈춤·끄기는 여기 단추로만.
 * 올릴 수 있는지는 PC 프로그램이 다시 검사한다(이 화면은 단추를 보여 줄 뿐).
 * ==========================================================================*/
(function (global) {
  'use strict';
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function list(a) { return '<ul>' + (a || []).map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>'; }
  function btn(label, act, aid, cls, sure) {
    return '<button type="button" class="cr-pbtn' + (cls ? ' ' + cls : '') + '" data-pc="' + esc(act) + '" data-aid="' + esc(aid || '') + '"' + (sure ? ' data-sure="' + esc(sure) + '"' : '') + '>' + esc(label) + '</button>';
  }
  function https(u) { return /^https:\/\//.test(String(u || '')) ? String(u) : ''; }
  // 확인 카드
  function cardHtml(p) {
    if (!p) return '';
    var h = '<div class="cr-hpc"><b>홈페이지 올리기 전 확인</b>';
    if (p.tainted) h += '<div class="bad">바깥 자료(웹·첨부)를 본 대화에서 고쳤어요. 내용을 한 번 더 살펴 주세요.</div>';
    if (p.invisible) h += '<div class="big">' + esc(p.invisible) + '</div>';
    h += list(p.items);
    if (p.texts && p.texts.length) h += '<div class="sub">새로 들어가는 글</div>' + list(p.texts) + '<div class="bad">사람 이름이 있는지 확인해 주세요.</div>';
    if (p.unseen && p.unseen.length) h += '<div class="sub">그림에 안 나오는 글: ' + esc(p.unseen.join(' / ')) + '</div>';
    (p.shots || []).forEach(function (x) {
      var b = https(x.before), a = https(x.after);
      if (!a || !b) return;
      h += '<div class="sub">' + esc(x.screen) + (x.same ? ' — 겉모습은 같아요' : '') + '</div><div class="pair"><figure><figcaption>지금</figcaption><img src="' + esc(b) + '" alt="지금"></figure><figure><figcaption>바꾼 뒤</figcaption><img src="' + esc(a) + '" alt="바꾼 뒤"></figure></div>';
    });
    if (p.problems && p.problems.length) h += '<div class="bad">올릴 수 없어요</div>' + list(p.problems);
    h += '<div class="btns">' + (p.can_deploy ? btn('올려', 'hp_deploy', p.id, 'go') : '') + btn('버리기', 'hp_discard', p.id, '', '한 번 더 누르면 버려요') + '</div></div>';
    return h;
  }
  // 상태 판
  function panelHtml(d) {
    var l = (d && d.lab) || {}, j = (d && d.jarvis) || {}, hp = (d && d.hp) || {}, h = '<b>PC·홈페이지</b>';
    h += '<h3>1랩</h3>';
    if (!l.on) h += '<div class="sub">꺼져 있어요</div>';
    else {
      h += '<div>' + esc(l.line) + '</div>';
      (l.mine || []).forEach(function (m) { h += '<div>' + esc(m.kind + ' ' + m.state) + ' ' + btn('내 주문 멈춤', 'lab_cancel', m.id, '', '한 번 더 누르면 멈춰요') + '</div>'; });
      h += '<div class="sub">' + esc(l.note) + '</div>';
    }
    h += '<h3>자비스</h3>';
    if (!j.on) h += '<div class="sub">꺼져 있어요(조작 안 함)</div>';
    else {
      h += '<div>' + esc(j.line) + '</div><div class="btns">' + (j.can_on ? btn('자비스 켜기', 'jarvis_on', '') : '') + (j.can_off ? btn('자비스 끄기', 'jarvis_off', '', '', '한 번 더 누르면 꺼요') : '') + '</div><div class="sub">' + esc(j.note) + '</div>';
    }
    h += '<h3>홈페이지</h3>';
    if (!hp.on) h += '<div class="sub">꺼져 있어요</div>';
    else {
      h += '<div>' + esc(hp.line) + '</div>';
      if (!hp.pending && hp.changed) h += '<div class="btns">' + btn('바뀐 것 다시 보기', 'hp_preview', '') + btn('버리기', 'hp_discard', '', '', '한 번 더 누르면 버려요') + '</div>';
      if (hp.undo) h += '<div class="sub">마지막으로 올린 것: ' + esc(hp.undo.what) + '</div><div class="btns">' + btn('되돌리기', 'hp_undo', hp.undo.commit, '', '한 번 더 누르면 되돌려요') + '</div>';
    }
    h += '<div class="btns">' + btn('새로 보기', 'refresh', '') + btn('닫기', 'close', '') + '</div>';
    return h;
  }

  var env = null, box = null, busy = false, armed = null;
  function wrap(inner) { return '<div class="cr-row re"><span class="cr-av" aria-hidden="true"></span><div class="cr-b k cr-pc">' + inner + '</div></div>'; }
  function say(tx, bad) { if (box) box.innerHTML = wrap('<div class="' + (bad ? 'bad' : 'sub') + '">' + esc(tx) + '</div><div class="btns">' + btn('새로 보기', 'refresh', '') + btn('닫기', 'close', '') + '</div>'); }
  function place() {
    if (box && box.parentNode) box.remove();
    box = document.createElement('div'); box.className = 'cr-turn cr-pcbox';
    env.log.appendChild(box);
    box.addEventListener('click', onClick);
  }
  // showPanel: 카드가 있으면 카드 먼저, 그 아래 상태 판
  function open() {
    if (!env || busy) return;
    if (!env.ready()) return;
    place(); busy = true;
    box.innerHTML = wrap('<span class="cr-dots"><i></i><i></i><i></i></span> <span>PC 상태를 읽는 중…</span>');
    env.bottom();
    env.rpc('panel', 90000).then(function (r) {
      busy = false;
      var d = r && r.sj && r.sj.pc;
      if (!d) return say((r && r.msg) || 'PC에서 읽지 못했어요. PC가 켜져 있는지 확인해 주세요.', true);   // 빈 화면이 아니라 「못 읽음」
      var p = d.hp && d.hp.pending;
      box.innerHTML = wrap((p ? cardHtml(p) : '') + panelHtml(d));
      env.bottom();
    });
  }
  function onClick(e) {
    var b = e.target.closest && e.target.closest('[data-pc]');
    if (!b || b.disabled) return;
    var act = b.getAttribute('data-pc'), aid = b.getAttribute('data-aid'), sure = b.getAttribute('data-sure');
    if (act === 'close') { box.remove(); box = null; return; }
    if (act === 'refresh') return open();
    if (sure && armed !== b) {                                           // 두 번 눌러야 하는 단추
      armed = b; var was = b.textContent; b.textContent = sure;
      setTimeout(function () { if (armed === b) { armed = null; b.textContent = was; } }, 4000);
      return;
    }
    armed = null; if (busy) return; busy = true;
    var all = box.querySelectorAll('[data-pc]'); for (var i = 0; i < all.length; i++) all[i].disabled = true;
    var was = b.textContent;
    var back = function (tx) {                                           // 못 했으면 카드는 그대로 두고 까닭만 붙인다
      for (var i = 0; i < all.length; i++) all[i].disabled = false;
      b.textContent = was; note(tx);
    };
    b.textContent = act === 'hp_deploy' ? '올리는 중…' : act === 'hp_undo' ? '되돌리는 중…' : '처리 중…';
    env.rpc('act', 600000, { act: act, aid: aid, conv: env.conv() }).then(function (r) {
      busy = false;
      if (!r) return back('PC 응답을 못 받았어요. 처리됐는지 「새로 보기」로 확인해 주세요.');
      var msg = r.text || (r.sj && r.sj.human) || r.msg || '처리하지 못했어요.';
      if (r.code) return back(msg);
      if (act === 'hp_deploy' || act === 'hp_undo') { env.keep(act === 'hp_deploy' ? '(올려 단추)' : '(되돌리기 단추)', msg, r.rid); box = null; return; }
      say(msg, false);
      if ((act === 'hp_preview' || act === 'jarvis_on' || act === 'jarvis_off')) setTimeout(open, 1200);
    });
  }
  function note(tx) {
    if (!box) return;
    var host = box.querySelector('.cr-pc'); if (!host) return say(tx, true);
    var n = host.querySelector('.cr-note');
    if (!n) { n = document.createElement('div'); n.className = 'cr-note bad'; host.appendChild(n); }
    n.textContent = tx;
  }
  global.CreditPc = { init: function (e) { env = e; }, open: open, Pure: { cardHtml: cardHtml, panelHtml: panelHtml } };
})(typeof window !== 'undefined' ? window : globalThis);
