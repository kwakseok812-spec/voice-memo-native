/* O-1087 순간 연출 — 케이가 손 하트 영상을 1.8초 보여 주는 작은 도장(영상은 옷마다 이미 있는 인사 영상의 손 하트 장면 — 새 영상 0).
 *  띄우는 순간 두 가지(1판): 「작업 완료」(채팅이 닫혀 있을 때 케이의 새 소식이 done 판정) · 「건강 9칸 다 채움」(health.js 가 부른다 · 하루 한 번은 그쪽 규칙 그대로).
 *  제한: 하루 3번 · 같은 순간은 20분 간격 · 녹음 중·음성 통화·시작 인사·채팅 열림·화면 숨김일 때는 띄우지 않고 대기열도 두지 않는다(지나가면 버린다).
 *  영상이 없는 옷(아직 못 받음)·움직임 끔이면 정지 사진(웃는 얼굴) + 같은 말. 끄는 자리: 이 파일 맨 위 스위치 · 꾸미기 설정의 「케이 순간 연출」.
 *  스위치: MOMENT_FX(전체) · MOMENT_DONE · MOMENT_HEALTH — 'off' 로 바꿔 새 번호로 낸다. 서버 변경 0. */
(function (w) {
  'use strict';
  var MOMENT_FX = 'on', MOMENT_DONE = 'on', MOMENT_HEALTH = 'on';
  var DAY_MAX = 3, GAP_MS = 20 * 60000, SHOW_S = 1.8, LS = 'smart_k_moment_v1', LS_PREF = 'smart_k_moment_off';
  var doc = document, cur = null, closeT = 0;
  var CAP = { done: '다 됐어요!', health: '9칸 완료!' };

  function kstDay() { return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10); }
  function load() { var o = null; try { o = JSON.parse(localStorage.getItem(LS) || 'null'); } catch (e) {} if (!o || o.d !== kstDay()) o = { d: kstDay(), n: 0, t: {} }; return o; }
  function save(o) { try { localStorage.setItem(LS, JSON.stringify(o)); } catch (e) {} }
  function pref() { try { return localStorage.getItem(LS_PREF) !== '1'; } catch (e) { return true; } }
  function setPref(on) { try { if (on) localStorage.removeItem(LS_PREF); else localStorage.setItem(LS_PREF, '1'); } catch (e) {} }
  function sw(kind) { return MOMENT_FX !== 'off' && (kind === 'done' ? MOMENT_DONE : MOMENT_HEALTH) !== 'off' && pref(); }
  function state() { try { return w.SmartDoorState ? w.SmartDoorState() : {}; } catch (e) { return {}; } }
  function calm() { try { return !(w.KChar && KChar.motionOn && KChar.motionOn()); } catch (e) { return true; } }

  function blocked(kind) {
    if (!sw(kind)) return 'off';
    if (doc.hidden) return 'hidden';
    try { if (w.KDoor && KDoor.isPlain && KDoor.isPlain()) return 'plain'; } catch (e) {}   // O-1181 「기본 · 케이 없음」에서는 뜨지 않는다
    var s = state();
    if (s.busy) return 'busy';                                   // 녹음 중 · 음성 통화 · 시작 인사 · 꾸미기 전신 인사
    if (kind === 'done' && s.chatOpen) return 'chat';
    return '';
  }
  function plan() {
    var o = null; try { o = KChar.outfit(); } catch (e) {}
    var p = null; try { p = o ? KChar.greet.plan(o.id) : null; } catch (e) {}
    var c = p && p.clips && p.clips[0];
    if (c && c.video) { var s0 = (typeof c.s === 'number' ? c.s : 0.4) + 0.7; return { video: c.video, under: c.under || p.still, t0: s0, t1: s0 + SHOW_S }; }
    var ph = ''; try { ph = KChar.exprUrl('cheer', null, true); } catch (e) {}
    return { video: '', under: ph, t0: 0, t1: 0 };
  }
  function home() {                                              // 홈에서 대문이 화면에 보이면 대문 안에 넣는다
    try { var sk = w.Skin && Skin.momentHost && Skin.momentHost(); if (sk) return sk; } catch (e) {}   // O-1096 겉모습 홈이 있으면 거기 케이 위에(겉모습을 안 쓰면 늘 null)
    var d = w.KDoor && KDoor.el && KDoor.el();
    if (!d || !d.offsetParent) return null;
    var r = d.getBoundingClientRect();
    return (r.bottom > 80 && r.top < (w.innerHeight || 800) - 80) ? d : null;
  }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }
  function close(now) {
    clearTimeout(closeT); var m = cur; cur = null; if (!m) return;
    if (now) { if (m.parentNode) m.parentNode.removeChild(m); return; }
    m.classList.add('out'); setTimeout(function () { if (m.parentNode) m.parentNode.removeChild(m); }, 240);
  }
  function show(kind, force) {
    var why = force ? '' : blocked(kind); if (why) return why;
    var st = load(), now = Date.now();
    if (!force) {
      if (st.n >= DAY_MAX) return 'daymax';
      if (st.t[kind] && now - st.t[kind] < GAP_MS) return 'gap';
    }
    var pl = plan(); if (!pl.video && !pl.under) return 'noasset';
    st.n++; st.t[kind] = now; save(st);
    close(true);
    var indoor = home(), c = calm();
    var m = doc.createElement('div'); m.className = 'kmom ' + (indoor ? 'indoor' : 'top') + (c ? ' calm' : ''); m.setAttribute('role', 'status');
    var media = (pl.video && !c)
      ? '<video muted playsinline preload="auto" poster="' + esc(pl.under) + '" src="' + esc(pl.video) + '"></video>'
      : '<img alt="" src="' + esc(pl.under) + '">';
    m.innerHTML = '<div class="km-cap">' + esc(CAP[kind] || '') + '</div><div class="km-vid">' + media + '</div>';
    (indoor || doc.body).appendChild(m); cur = m;
    var v = m.querySelector('video');
    if (v) {
      var go = function () { try { v.currentTime = pl.t0; } catch (e) {} var pr = v.play(); if (pr && pr.catch) pr.catch(function () {}); };
      if (v.readyState >= 1) go(); else v.addEventListener('loadedmetadata', go);
      v.addEventListener('timeupdate', function () { if (v.currentTime >= pl.t1) v.pause(); });
    }
    closeT = setTimeout(function () { close(false); }, Math.round(SHOW_S * 1000) + 500);
    return 'shown';
  }
  function initPref() {
    var cb = doc.getElementById('kwMoment'); if (!cb || cb._km) return; cb._km = 1;
    cb.checked = pref();
    cb.addEventListener('change', function () { setPref(cb.checked); });
  }
  w.KMoment = { fire: function (kind) { try { return show(kind, false); } catch (e) { return 'error'; } }, _force: function (kind) { return show(kind, true); }, close: close, pref: pref, setPref: setPref, state: load, caps: CAP };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', initPref); else initPref();
})(window);
