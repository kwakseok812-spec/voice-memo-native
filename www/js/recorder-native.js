/* ============================================================================
 * recorder-native.js  —  네이티브(안드로이드) 백그라운드 녹음
 * ----------------------------------------------------------------------------
 * 녹음은 커스텀 네이티브 플러그인 "NativeRecorder" 가 한다.
 *   - NativeRecorder 는 포그라운드 서비스(type=microphone) 안에서 MediaRecorder 로
 *     파일에 녹음한다 → 화면이 꺼지거나 다른 앱을 써도 녹음이 계속된다.
 *   - WebView(JS)는 시작/정지만 호출하고, 정지 시 네이티브가 만든 오디오 파일을
 *     받아 기존 업로드(office-bridge)로 넘긴다.
 *
 * recorder.js 와 같은 인터페이스(start/stop/isRecording + onStatus/onLevel/onAudio/onError).
 * 네이티브가 아니면(=일반 브라우저) 손대지 않는다.
 * ==========================================================================*/
(function (global) {
  'use strict';
  var Cap = global.Capacitor;
  if (!Cap || typeof Cap.isNativePlatform !== 'function' || !Cap.isNativePlatform()) return;

  var NR = Cap.Plugins.NativeRecorder;

  function NativeRecorder(options) {
    options = options || {};
    var noop = function () {};
    this.onStatus = options.onStatus || noop;
    this.onLevel = options.onLevel || noop;
    this.onAudio = options.onAudio || noop;
    this.onError = options.onError || noop;
    this.onJoinFail = options.onJoinFail || noop;   // v10.52
    this._active = false;
    this.lastDurationMs = 0;   // 정지 시 "실제 녹음된 길이"(진단용)
    this.kind = options.kind || '';   // v9.8: 녹음의 종류(meeting·chat·idea) — 서비스가 하나라, 다른 종류가 도는 중이면 네이티브가 시작을 거절한다
  }
  NativeRecorder.isSupported = function () { return !!NR; };
  NativeRecorder.prototype.isRecording = function () { return this._active; };

  /* v9.8(O-0442) 네이티브 녹음 서비스의 지금 상태.
   *   {known, on, elapsedMs, startedAt, kind, failed} — known=false 면 물어보지 못한 것(옛 앱·오류)이라 on 을 믿지 않는다.
   *   옛 앱(v9.7 이하)은 value 만 준다 → elapsedMs 등은 0·''. */
  NativeRecorder.status = function () {
    if (!NR || !NR.isRecording) return Promise.resolve({ known: false, on: false });
    return NR.isRecording().then(function (r) {
      r = r || {};
      return { known: true, on: !!r.value, elapsedMs: Number(r.elapsedMs) || 0, startedAt: Number(r.startedAt) || 0,
               kind: String(r.kind || ''), failed: !!r.failed, bytes: Number(r.bytes) || 0, rich: typeof r.startedAt !== 'undefined',
               // v10.52(O-1078) 일시정지 중이면 on 은 false(마이크가 꺼져 있다) · paused=true · accMs=지금까지 저장된 길이 · gid=이어 붙일 묶음
               paused: !!r.paused, accMs: Number(r.accMs) || 0, pausedAt: Number(r.pausedAt) || 0, gid: String(r.gid || ''), totalMs: Number(r.totalMs) || 0 };
    }).catch(function () { return { known: false, on: false }; });
  };
  NativeRecorder.prototype.alive = function () { return NativeRecorder.status(); };
  // v10.52(O-1078) 일시정지·이어서 녹음 — 네이티브가 새 부름(pause)과 일지(find)를 둘 다 가졌을 때만 쓴다. 아니면 화면이 버튼을 숨긴다(v10.51 모양).
  NativeRecorder.pauseSupported = function () { return has('pause') && has('recLost') && has('recOpen') && has('recMark'); };
  // 지금까지 녹음을 파일로 마무리하고 마이크를 끈다 → { ok, code(state|nojournal|short|error), saved, durMs, accMs, gid }
  NativeRecorder.prototype.pause = function () {
    var self = this;
    return call('pause').then(function (r) {
      r = r || { ok: false, code: 'error' };
      if (r.ok) { self._active = true; self.onLevel(0); }
      return r;
    });
  };
  // 같은 묶음으로 다음 부분을 녹음한다. 실패해도 onStatus('error') 를 부르지 않는다(화면은 일시정지 그대로 · 이유만 보여 준다).
  NativeRecorder.prototype.resume = function (gid) {
    var self = this;
    if (!NR) return Promise.resolve({ ok: false, message: '녹음 플러그인을 찾지 못했습니다.' });
    return NR.start({ kind: self.kind || 'meeting', find: true, group: gid || self.group || '' }).then(function () {
      self._active = true; self.onStatus('recording'); return { ok: true };
    }).catch(function (e) {
      return { ok: false, code: (e && e.code) || '', message: (e && e.message) ? e.message : '다시 녹음을 시작하지 못했습니다.' };
    });
  };
  // 화면이 닫히며 주인을 잃은 녹음을 끝낸다(파일은 폰에 남는다). 돌고 있는 것이 없으면 아무 일도 없다.
  NativeRecorder.stopOrphan = function () { try { return NR.stop().catch(function () {}); } catch (e) { return Promise.resolve(); } };
  // 화면이 다시 만들어진 뒤, 네이티브에서 계속 돌고 있던 녹음을 이 녹음기의 것으로 삼는다(정지는 평소와 같은 길).
  NativeRecorder.prototype.adopt = function () { this._active = true; };

  /* v9.10(O-0449) 끊긴 녹음 찾기 — 네이티브의 일지(RecJournal)를 읽고 쓰는 부름들.
   *   네이티브가 옛 판이면(부름이 없거나 실패하면) null · false 를 돌려, 화면이 v9.9 방식으로 물러나게 한다.
   *   어느 부름도 녹음 파일을 지우지 않는다. */
  function has(n) { return !!(NR && typeof NR[n] === 'function'); }
  function call(n, arg) {
    try { return has(n) ? NR[n](arg || {}).catch(function () { return null; }) : Promise.resolve(null); } catch (e) { return Promise.resolve(null); }
  }
  NativeRecorder.find = {
    ok: function () { return has('recLost') && has('recOpen') && has('recMark'); },
    // 끊긴 녹음 · 보내지 않은 녹음(묶음 단위). 못 읽으면 null.
    lost: function (sessAt) { return call('recLost', { sessAt: Number(sessAt) || 0 }).then(function (r) { return (r && Array.isArray(r.items)) ? r.items : null; }); },
    // 묶음의 녹음을 연다 → { ok, blob, durationMs, startedAt, endedAt, joined, parts, gaps, skipped, gid, code }
    open: function (gid) {
      return call('recOpen', { gid: gid }).then(function (r) {
        if (!r || !r.ok || !r.uri) return { ok: false, code: (r && r.code) || 'error' };
        return fetch(Cap.convertFileSrc(r.uri)).then(function (x) { return x.blob(); }).then(function (blob) {
          if (!blob.type) { try { blob = new Blob([blob], { type: 'audio/mp4' }); } catch (e) {} }
          r.blob = blob; return r;
        }).catch(function () { return { ok: false, code: 'read' }; });
      });
    },
    mark: function (gid, state, how) { return call('recMark', { gid: gid, state: state, how: how || '' }); },
    space: function () { return call('recSpace').then(function (r) { return (r && typeof r.freeMb === 'number') ? r.freeMb : -1; }); },
    diag: function (sid) { return call('recDiag', { sid: sid || '' }); },
    // v10.52 잇지 못한 묶음을 부분별 녹음으로 갈라 각각 따로 찾게 한다 → { ok, n }
    split: function (gid) { return call('recSplit', { gid: gid }); },
    notice: function (startedAt) { return call('recNotice', { startedAt: Number(startedAt) || 0 }).then(function (r) { return !!(r && r.posted); }); }
  };

  // 현재 녹음의 최대 진폭을 0~1 로 정규화해 반환(무음 자동 감지용). 실패/미지원 시 0.
  NativeRecorder.prototype.getAmplitude = function () {
    if (!NR || !NR.getAmplitude) return Promise.resolve(0);
    return NR.getAmplitude().then(function (r) {
      var v = (r && typeof r.value === 'number') ? r.value : 0;
      return Math.max(0, Math.min(1, v / 32767));
    }).catch(function () { return 0; });
  };

  NativeRecorder.prototype.start = function () {
    var self = this;
    (async function () {
      try {
        if (!NR) { self.onError('녹음 플러그인을 찾지 못했습니다.'); self.onStatus('error'); return; }
        // v9.10: 끊긴 녹음 찾기가 켜진 회의 녹음이면 「일지를 적는다」 · 이어 녹음의 묶음 번호를 함께 넘긴다. 아니면 v9.8 과 글자까지 같은 부름.
        var so = { kind: self.kind };
        if (self.find) { so.find = true; so.group = self.group || ''; }
        await NR.start(so);   // 권한 요청 + 포그라운드 서비스 시작 + 네이티브 녹음 시작(v9.8: 종류를 함께 넘긴다)
        self._active = true;
        self.onStatus('recording');
      } catch (e) {
        self.onError((e && e.message) ? e.message : '녹음 시작 실패');
        self.onStatus('error');
      }
    })();
  };

  NativeRecorder.prototype.stop = function () {
    var self = this;
    self._active = false;
    self.onLevel(0);
    (async function () {
      try {
        var drop = !!self.dropNext; self.dropNext = false;
        var res = await (drop ? NR.stop({ drop: true }) : NR.stop());      // { uri, durationMs } · v9.10: + sid · gid · joined · gaps(이어 녹음이었으면)
        self.onStatus('stopped');
        self.lastDurationMs = (res && res.durationMs) || 0;
        // v9.10: 방금 정지한 녹음의 일지 번호 등(없으면 null — 옛 네이티브 · 찾기 꺼짐)
        self.last = (res && res.sid) ? { sid: res.sid, gid: res.gid || res.sid, startedAt: Number(res.startedAt) || 0, joined: !!res.joined,
                                         parts: Number(res.parts) || 1, gaps: res.gaps || [], skipped: Number(res.skipped) || 0, code: res.code || '' } : null;
        // v10.52(O-1078) 일시정지로 나눠 둔 부분을 하나로 잇지 못함 — 마지막 부분만 조용히 보내지 않는다. 부분 파일은 폰에 그대로 있다.
        if (res && res.joinFailed) { self.joinFailed = { gid: res.gid || '', parts: Number(res.parts) || 0 }; self.onJoinFail(self.joinFailed); return; }
        if (!res || !res.uri) { self.onError('녹음 파일을 만들지 못했습니다.'); return; }
        var url = Cap.convertFileSrc(res.uri);
        var blob = await fetch(url).then(function (r) { return r.blob(); });
        // m4a/aac(MPEG-4) 형식. 서버(ffmpeg+faster-whisper)가 처리함.
        if (!blob.type) { try { blob = new Blob([blob], { type: 'audio/mp4' }); } catch (e) {} }
        self.onAudio(blob);
      } catch (e) {
        self.onStatus('stopped');
        self.onError((e && e.message) ? e.message : '녹음 끝내기 실패');
      }
    })();
  };

  global.RecordingModule = NativeRecorder;
  if (global.console) console.log('[recorder-native] 네이티브 포그라운드-서비스 녹음 활성화');
})(window);
