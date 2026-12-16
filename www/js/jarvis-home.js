/* O-1292(v10.66) 홈의 「자비스 채팅」 입구 — 안 읽은 답 숫자 배지.
 *  · 폰 안에서만 센다(서버·알림 권한 없음). 자비스 방(JarvisChat)이 이미 폰에 저장해 둔 대화(smart_jarvis_v1)의 「끝난 답」 가운데
 *    방에서 아직 못 본 것의 수 = 배지 숫자. 방이 열려 있거나 방을 나가는 순간에 있던 답은 모두 읽은 것으로 친다.
 *  · 처음 켜진 때 이미 있던 답은 읽은 것으로 시작한다(첫날 큰 숫자가 뜨지 않게).
 *  · 결과는 <html data-jvn="N"> 와 --jvn-txt 로만 내보낸다 — 홈·겉모습의 배지(.jv-bdg)는 CSS 가 그린다(styles.css v10.66 묶음).
 *  · 앱이 완전히 꺼져 있을 때 오는 답은 알 수 없다(알림 없음) — 앱을 열어 둔 채 다른 화면에 있을 때만 뜬다.
 *  · app.js 가 HOME_JARVIS_ENTRY 가 켜졌을 때만 JarvisHome.start() 를 부른다. 스위치가 꺼져 있으면 이 파일은 아무것도 하지 않는다. */
(function (w) {
  'use strict';
  var KEY = 'smart_jv_home_seen', doc = document, root = doc.documentElement;
  var seen = null, last = -1, timer = 0, started = false, obs = null;

  function load() { try { var d = JSON.parse(localStorage.getItem(KEY) || 'null'); if (d && Array.isArray(d.ids)) return d.ids; } catch (e) {} return null; }
  function save() { try { localStorage.setItem(KEY, JSON.stringify({ ids: seen.slice(-300) })); } catch (e) {} }
  function turns() { try { var s = w.JarvisChat && JarvisChat._s && JarvisChat._s(); return (s && s.turns) || []; } catch (e) { return []; } }
  function done() { return turns().filter(function (t) { return t && t.id && t.st === 'done' && !(t.remote && Date.now() - (t.ts || 0) > 1800000); }); }     // O-1353: 다른 기기에서 옮겨 온 지난 답은 「안 읽은 답」으로 세지 않는다
  function isOpen() { try { return !!(w.JarvisChat && JarvisChat.isOpen && JarvisChat.isOpen()); } catch (e) { return false; } }
  function calm() { try { return !!(w.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return true; } }

  function markAll() {
    var ch = false; done().forEach(function (t) { if (seen.indexOf(t.id) < 0) { seen.push(t.id); ch = true; } });
    if (ch) save();
  }
  function count() { var n = 0; done().forEach(function (t) { if (seen.indexOf(t.id) < 0) n++; }); return n; }

  function paint(n) {
    if (n === last) return;
    var from = last; last = n;
    if (n > 0) {
      root.setAttribute('data-jvn', String(Math.min(n, 99)));
      root.style.setProperty('--jvn-txt', '"' + (n > 99 ? '99+' : n) + '"');
      if (from <= 0 && !calm()) { root.classList.add('jv-pop'); setTimeout(function () { root.classList.remove('jv-pop'); }, 260); }
    } else { root.removeAttribute('data-jvn'); root.style.removeProperty('--jvn-txt'); }
    var b = doc.getElementById('btnJarvisChat');
    if (b) b.setAttribute('aria-label', n > 0 ? '자비스와 대화 · 안 읽은 답 ' + (n > 99 ? '99개 이상' : n + '개') : '자비스와 대화');
    var jb = doc.querySelectorAll('[data-act="jarvis"]');     // 겉모습 속 자비스 입구도 같은 글을 읽어 준다
    for (var i = 0; i < jb.length; i++) jb[i].setAttribute('aria-label', n > 0 ? '자비스 · 안 읽은 답 ' + (n > 99 ? '99개 이상' : n + '개') : '자비스');
  }
  function tick() {
    if (!started || !seen) return;
    if (isOpen()) markAll();
    paint(count());
  }
  function start() {
    if (started) return; started = true;
    seen = load();
    if (!seen) { seen = []; markAll(); }                      // 처음 켠 날: 이미 있는 답은 읽은 것으로
    var jv = doc.getElementById('jarvisView');
    if (jv && w.MutationObserver) {                            // 방을 나가는 순간 = 그때까지 보인 답은 읽음
      var was = isOpen();
      obs = new MutationObserver(function () { var now = isOpen(); if (was && !now) { markAll(); paint(count()); } was = now; });
      obs.observe(jv, { attributes: true, attributeFilter: ['style', 'class'] });
    }
    timer = setInterval(function () { if (!doc.hidden) tick(); }, 1000);
    doc.addEventListener('visibilitychange', function () { if (!doc.hidden) tick(); });
    tick();
  }
  w.JarvisHome = { start: start, tick: tick, count: function () { return seen ? count() : 0; }, _seen: function () { return seen ? seen.slice() : null; } };
})(window);
