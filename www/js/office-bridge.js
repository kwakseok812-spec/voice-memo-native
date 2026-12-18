/* ============================================================================
 * office-bridge.js  —  PC 우편함 클라이언트 (OfficeBridge)  [PC-중심 개편판]
 * ----------------------------------------------------------------------------
 * 폰의 역할: 오디오를 우편함(Supabase Storage)에 올리고, 결과를 되읽는다.
 *   - send(memo, blob) : 오디오 업로드 + 메모 row 생성(status=pending)
 *   - poll(id, token)  : PC가 처리한 결과(RPC) 조회 (status/transcript/문서URL)
 *   - 오프라인 안전망: 업로드 실패 시 오디오를 IndexedDB에 보관 → 나중에 재시도.
 *
 * 여기 들어가는 키는 **공개(publishable) 키뿐**. anon 은 "오디오 업로드"와
 * "pending row 생성"만 가능하고, 남의 것을 읽거나 결과를 조작할 수 없다(RLS).
 * ⛔ service_role(비밀) 키는 절대 앱에 넣지 않는다(PC 도우미만).
 * ==========================================================================*/

(function (global) {
  'use strict';

  var CONFIG = {
    url: 'https://nasizwclypmaojvwfxnn.supabase.co',
    key: 'sb_publishable_H92J8-9eQB-bE4DQEUnHvw_jku33h7S',
    table: 'voice_memos',
    bucket: 'voice-audio'
  };

  /* v6.6(2026-09-29, O-0086) 파일 크기 상한 5GB 통일 — 대표님 "용량 제한이 너무 작아" · "5기가로 다 올려".
   *   서버: 전역 업로드 한도 500GB, 버킷 voice-audio·voice-docs·locker 5GB(소장 설정 완료).
   *   앱의 모든 '사용자 파일 보내기'(녹음 회의자료·사진·영상·채팅 첨부·문서 뷰어·공유함)는 이 상수 하나로 막는다.
   *   ▶ 폰 메모리: 큰 파일은 전부 Blob 그대로 스트리밍(fetch/XHR body) 또는 40MB 조각(slice)으로 보낸다
   *     — 파일 전체를 메모리로 읽는 경로는 40MB 이하(녹음 단일·녹음 조각)에서만 쓴다. */
  var MAX_UPLOAD_BYTES = 5 * 1024 * 1024 * 1024;   // 5GB (= 버킷 한도)
  var MAX_UPLOAD_LABEL = '5GB';
  function tooBigErr(file, maker) {
    return (maker || voiceErr)('too_big', { name: (file && file.name) || '', size: (file && file.size) || 0 });
  }
  // files 중 5GB 초과가 있으면 그 파일로 만든 오류, 없으면 null.
  function firstTooBig(files, maker) {
    for (var i = 0; i < (files || []).length; i++) {
      if (((files[i] && files[i].size) || 0) > MAX_UPLOAD_BYTES) return tooBigErr(files[i], maker);
    }
    return null;
  }

  function uuid() {
    if (global.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }
  function token() {
    var a = new Uint8Array(16);
    (global.crypto || {}).getRandomValues ? crypto.getRandomValues(a) : a.forEach(function (_, i) { a[i] = Math.random() * 256 | 0; });
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  // v8.4(O-0162): 다른 앱에서 [공유]로 받은 녹음 파일(File)은 이름의 확장자를 먼저 쓴다(mp3·m4a·amr 등을
  //   예전처럼 'webm' 으로 붙이지 않게). 앱 안 녹음(이름 없는 Blob)은 예전과 똑같다.
  var AUDIO_EXT_OK = /^(m4a|mp3|wav|aac|amr|3gp|3ga|ogg|oga|opus|flac|webm|mp4|wma)$/;
  function extFromBlob(blob) {
    var nm = (blob && blob.name) || '', mx = /\.([A-Za-z0-9]{2,5})$/.exec(nm);
    if (mx && AUDIO_EXT_OK.test(mx[1].toLowerCase())) return mx[1].toLowerCase();
    var t = (blob && blob.type) || '';
    if (/webm/.test(t)) return 'webm';
    if (/mp4|m4a|aac/.test(t)) return 'mp4';
    if (/ogg/.test(t)) return 'ogg';
    if (/wav/.test(t)) return 'wav';
    return 'webm';
  }

  /* ---------- IndexedDB: 업로드 못한 오디오 임시 보관 ---------- */
  var DB_NAME = 'voice_memo_audio', STORE = 'pending', DRAFT_STORE = 'drafts';
  function _db() {
    return new Promise(function (resolve, reject) {
      try {
        // v3.8: 버전 2로 올려 'drafts'(임시 저장) 스토어를 추가한다.
        //  ⚠️ 'drafts'는 flush()가 훑는 'pending'과 분리돼 있어 절대 자동 발송되지 않는다
        //     (대표님이 [PC 보내기]를 누를 때만 발송). 기존 pending 데이터는 그대로 보존.
        var rq = indexedDB.open(DB_NAME, 2);
        rq.onupgradeneeded = function () {
          var db = rq.result;
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
          if (!db.objectStoreNames.contains(DRAFT_STORE)) db.createObjectStore(DRAFT_STORE, { keyPath: 'id' });
        };
        rq.onsuccess = function () { resolve(rq.result); };
        rq.onerror = function () { reject(rq.error); };
      } catch (e) { reject(e); }
    });
  }
  // ---- 임시 저장(draft) 전용 스토어 헬퍼 (pending 과 물리적으로 분리 → flush 대상 아님) ----
  function draftPut(rec) {
    return _db().then(function (db) {
      return new Promise(function (res, rej) {
        var tx = db.transaction(DRAFT_STORE, 'readwrite'); tx.objectStore(DRAFT_STORE).put(rec);
        tx.oncomplete = function () { res(true); }; tx.onerror = function () { rej(tx.error); };
      });
    }).catch(function () { return false; });
  }
  function draftGet(id) {
    return _db().then(function (db) {
      return new Promise(function (res) {
        var tx = db.transaction(DRAFT_STORE, 'readonly'); var rq = tx.objectStore(DRAFT_STORE).get(id);
        rq.onsuccess = function () { res(rq.result || null); }; rq.onerror = function () { res(null); };
      });
    }).catch(function () { return null; });
  }
  function draftDel(id) {
    return _db().then(function (db) {
      return new Promise(function (res) {
        var tx = db.transaction(DRAFT_STORE, 'readwrite'); tx.objectStore(DRAFT_STORE).delete(id);
        tx.oncomplete = function () { res(true); }; tx.onerror = function () { res(false); };
      });
    }).catch(function () { return false; });
  }
  function idbPut(rec) {
    return _db().then(function (db) {
      return new Promise(function (res, rej) {
        var tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(rec);
        tx.oncomplete = function () { res(true); }; tx.onerror = function () { rej(tx.error); };
      });
    }).catch(function () { return false; });
  }
  function idbAll() {
    return _db().then(function (db) {
      return new Promise(function (res) {
        var out = [], tx = db.transaction(STORE, 'readonly'), cur = tx.objectStore(STORE).openCursor();
        cur.onsuccess = function () { var c = cur.result; if (c) { out.push(c.value); c.continue(); } else res(out); };
        cur.onerror = function () { res(out); };
      });
    }).catch(function () { return []; });
  }
  function idbDel(id) {
    return _db().then(function (db) {
      return new Promise(function (res) {
        var tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).delete(id);
        tx.oncomplete = function () { res(true); }; tx.onerror = function () { res(false); };
      });
    }).catch(function () { return false; });
  }
  // 안전 업로드(2026-09-22, v5.1): pending 원본의 'sent' 표시를 내려 flush 가 다시 보내게 한다.
  //   (원본 blob 은 그대로 보존 — 자동복구/[다시 보내기] 시 재전송 대상으로 되돌리는 용도)
  function markResendable(id) {
    try { delete _resumeFail[id]; } catch (e) {}   // v9.7x: 대표님이 직접 다시 보내면 자동 이어 올리기 실패 횟수도 처음부터
    return _db().then(function (db) {
      return new Promise(function (res) {
        var tx = db.transaction(STORE, 'readwrite'); var st = tx.objectStore(STORE); var rq = st.get(id);
        rq.onsuccess = function () { var r = rq.result; if (r) { r.sent = false; st.put(r); } res(!!r); };
        rq.onerror = function () { res(false); };
      });
    }).catch(function () { return false; });
  }

  /* ---------- 네트워크 ---------- */
  /* v6.4(2026-09-29) 녹음·회의자료 업로드 공통 — 「임시저장 → 자료 붙여 PC 보내기」 오류(O-0085) 수정.
   *  ▶ 원인(서버 로그 실측): Supabase Storage 는 "이미 있음(중복)"을 HTTP 409 가 아니라
   *    **HTTP 400 + 본문 {"statusCode":"409","code":"KeyAlreadyExists","error":"Duplicate",...}** 로 준다
   *    (9/29 12:25·12:49 재전송 응답 106바이트 = 이 본문 길이와 정확히 일치). 그래서 v5.1~v6.3 의
   *    `r.status === 409` 통과 규칙은 한 번도 작동하지 않았고, 재전송은 이미 올라간 mat_0 에서 400 으로 죽었다.
   *  ▶ 고침: 본문까지 읽어 중복이면 "이미 올라감=성공". 그 밖의 실패는 이유(용량/인터넷/파일 읽기/서버)를
   *    쉬운 말(err.friendly)로 돌려준다. ⚠️ 안 올라간 객체는 서버가 200 을 주므로 중복 통과가 유실을 감추지 않는다. */
  function isDuplicateStorage(status, bodyText) {
    if (status === 409) return true;
    var j = null; try { j = JSON.parse(bodyText || ''); } catch (x) {}
    var sc = String((j && j.statusCode) || ''), code = String((j && j.code) || ''), er = String((j && j.error) || '');
    return sc === '409' || code === 'KeyAlreadyExists' || code === 'ResourceAlreadyExists' ||
           er === 'Duplicate' || /already exists/i.test(bodyText || '');
  }
  // 녹음·자료 업로드 실패 → 대표님이 읽을 쉬운 문장(err.friendly) + 분류(err.reason).
  //   reason: too_big_server | network | unreadable | bad_key | auth | server | unknown
  function voiceErr(reason, info) {
    info = info || {};
    var nm = info.name ? '「' + info.name + '」 ' : '';
    var table = {
      too_big: nm + '파일이 너무 큽니다(' + fmtSize(info.size) + '). ' + MAX_UPLOAD_LABEL + '까지 보낼 수 있습니다.',
      too_big_server: nm + '파일이 서버가 한 번에 받는 크기를 넘었습니다(' + fmtSize(info.size) + '). ' + MAX_UPLOAD_LABEL + '까지 보낼 수 있습니다.',
      network: '인터넷 연결이 끊겨 보내지 못했습니다. 와이파이·데이터를 확인하고 다시 보내 주십시오.',
      unreadable: nm + '폰에 저장된 파일을 읽지 못했습니다.',
      bad_key: nm + '서버가 저장 경로를 거절했습니다(파일 이름 문제). 저에게 알려 주십시오.',
      auth: '서버가 권한 문제로 거절했습니다(HTTP ' + (info.status || '?') + '). 저에게 알려 주십시오.',
      server: '서버가 잠시 응답하지 않습니다(HTTP ' + (info.status || '?') + '). 잠시 뒤 다시 보내 주십시오.',
      // v6.9 문서 뷰어 업로드(sendDoc)용
      stalled: nm + '올리는 중에 전송이 멈췄습니다(인터넷이 느리거나 끊김, 또는 앱이 잠시 화면 뒤로 감). 여러 번 다시 올려 봤지만 되지 않았습니다.',
      parts_missing: nm + '일부 조각이 서버에 올라갔는지 확인되지 않아 PC에 넘기지 않았습니다. 다시 시도해 주십시오.',
      cancelled: '올리기를 취소했습니다.',
      row_net: '문서는 올라갔지만 인터넷이 끊겨 PC에 변환 요청을 넣지 못했습니다.',
      row_server: '문서는 올라갔지만 서버가 잠시 응답하지 않아 PC에 변환 요청을 넣지 못했습니다(HTTP ' + (info.status || '?') + ').',
      row_fail: '문서는 올라갔지만 서버가 변환 요청을 거절했습니다(HTTP ' + (info.status || '?') + '). 저에게 알려 주십시오.',
      unknown: nm + '올리지 못했습니다' + (info.status ? '(HTTP ' + info.status + ')' : '') + '. 다시 보내 주십시오.'
    };
    var msg = table[reason] || table.unknown;
    var e = new Error(msg);
    e.reason = reason; e.friendly = msg; e.status = info.status || 0; e.serverCode = info.code || '';
    return e;
  }
  // Storage 에 한 객체 POST. body 는 Blob 또는 ArrayBuffer. 성공·중복=key, 실패=voiceErr.
  //   ※ x-upsert 안 씀: 경로가 UUID라 고유 → 순수 INSERT(anon 업로드 정책과 일치). upsert 는 UPDATE 정책이 필요해 RLS 로 막힌다.
  function _storagePost(key, body, contentType, info) {
    info = info || {};
    var ac = (info.timeoutMs && typeof AbortController !== 'undefined') ? new AbortController() : null;   // v9.28: 한 번에 올리는 길만 시간 제한(info.timeoutMs)
    var to = ac ? setTimeout(function () { try { ac.abort(); } catch (e) {} }, info.timeoutMs) : null;
    return fetch(CONFIG.url + '/storage/v1/object/' + CONFIG.bucket + '/' + key, {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key,
                 'Content-Type': contentType || 'application/octet-stream' },
      body: body,
      signal: ac ? ac.signal : undefined
    }).then(function (r) {
      if (to) clearTimeout(to);
      if (r.ok) return key;
      return r.text().catch(function () { return ''; }).then(function (txt) {
        if (isDuplicateStorage(r.status, txt)) return key;          // 이전 시도에 이미 올라감 = 성공
        var c = classifyStorageFail(r.status, txt);
        throw voiceErr(c.reason, { name: info.name, size: info.size, status: r.status, code: c.code });
      });
    }, function () {
      if (to) clearTimeout(to);
      // 요청이 서버에 닿지 못함(status 0): 인터넷 끊김 또는 폰 파일을 못 읽음 — 파일을 직접 읽어 구분.
      if (!(body && typeof body.slice === 'function' && typeof Blob !== 'undefined' && body instanceof Blob)) {
        throw voiceErr('network', info);
      }
      return probeReadable(body).then(function (ok) { throw voiceErr(ok ? 'network' : 'unreadable', info); });
    });
  }
  // Blob 전체를 메모리로 읽는다(ArrayBuffer). 폰에 저장된(IndexedDB) 녹음을 올리기 '전에' 먼저 읽어 두면
  //   ① 업로드 도중 저장 파일 읽기 실패가 '인터넷 끊김'처럼 보이는 일을 막고(원인이 바로 드러남),
  //   ② 파일 기반 Blob 을 그대로 스트리밍하다 끊기는 WebView 문제를 비껴간다(조각 40MB 이하라 메모리 부담 작음).
  function readAllBytes(blob, info) {
    return new Promise(function (resolve, reject) {
      try {
        if (blob && typeof blob.arrayBuffer === 'function') {
          blob.arrayBuffer().then(resolve, function () { reject(voiceErr('unreadable', info)); });
          return;
        }
        var fr = new FileReader();
        fr.onload = function () { resolve(fr.result); };
        fr.onerror = function () { reject(voiceErr('unreadable', info)); };
        fr.readAsArrayBuffer(blob);
      } catch (x) { reject(voiceErr('unreadable', info)); }
    });
  }
  /* v9.28 한 번에 올리는 길(녹음 40MB 이하 · 회의자료 · 메모 등록)의 순간 끊김 보호.
   *   와이파이↔LTE 전환·화면 꺼짐 같은 한 번의 끊김에 바로 실패하던 것을, 간격을 늘려(3·8·15초) 최대 3번 다시 시도한다(총 4번).
   *   요청에는 시간 제한(최저 50KB/초 속도 기준, 최대 20분)을 걸어 멈춰 버린 연결에 매달리지 않는다.
   *   같은 경로는 「이미 올라감=성공」(서버가 중복을 400+KeyAlreadyExists 로 줌 — isDuplicateStorage), 행 등록은 같은 id 라 서버 기본키가 중복을 막고(409=exists) 같은 token 을 그대로 쓴다.
   *   다시 해도 같은 실패(용량·경로·권한·읽기 불가)는 바로 던진다. 끄려면 UPLOAD_RETRY=false (v9.27 과 같은 한 번 시도). 조각 전송의 기존 재시도는 그대로다. */
  var UPLOAD_RETRY = true;
  var UPLOAD_GAPS = [3000, 8000, 15000];
  function _uploadTimeoutMs(size) { return Math.min(20 * 60000, 60000 + Math.ceil((size || 0) / 50)); }
  function _retriableUpload(e) { return !!(e && (e.reason === 'network' || e.reason === 'server' || e.reason === 'unknown')); }
  function _retriableRow(e) { return !!(e && !e.badpass && !/HTTP 4\d\d/.test(String(e.message || ''))); }   // 연동 암호·4xx 거절은 다시 해도 같다
  function _withRetry(fn, can) {
    if (!UPLOAD_RETRY) return fn();
    function go(n) {
      return fn().catch(function (e) {
        if (n >= UPLOAD_GAPS.length || !can(e)) throw e;
        return new Promise(function (res) { setTimeout(res, UPLOAD_GAPS[n]); }).then(function () { return go(n + 1); });
      });
    }
    return go(0);
  }
  function uploadAudio(id, ext, blob) {
    var path = id + '.' + ext;
    // 같은 경로가 이미 있으면(이전 시도에 올라감) 중복=성공으로 통과 — _storagePost 참고.
    return readAllBytes(blob, { name: '녹음' }).then(function (buf) {
      return _withRetry(function () {
        return _storagePost(path, buf, (blob && blob.type) || 'audio/webm',
          { name: '녹음', size: blob && blob.size, timeoutMs: UPLOAD_RETRY ? _uploadTimeoutMs(blob && blob.size) : 0 });
      }, _retriableUpload);
    });
  }
  /* ---------- v8.2(O-0158) 발신자 확인 ----------
   * 케이·claude 지시로 이어지는 행(채팅·사진·영상·명함검색·아이디어)은 공개 키 직접 INSERT 대신
   * 연동 암호 확인 RPC submit_memo 로 만든다 → 서버가 「확인됨」 표시(sender_verified_at)를 남기고,
   * PC 워커는 그 표시가 있는 행만 처리한다(전환기간엔 표시 없는 행도 처리·로그만).
   *  · 이 기기에 연동 암호가 없으면 예전 길(직접 INSERT) — 전환기간 동안만 통한다(마지막 단계 후엔 막혀 암호 창 안내).
   *  · 서버에 RPC 가 없으면(404) 예전 길로 자동 폴백.
   *  · 암호가 틀리면 'smartBadPass' 이벤트 → app.js 가 연동 암호 창을 띄운다.
   *  · audio·doc·locker 는 그대로(케이 지시 경로 아님). 반환 규약은 예전과 같다: true | 'exists' | 오류 던짐. */
  var PROTECTED_KINDS = { chat: 1, photo: 1, video: 1, search: 1, idea: 1, edit: 1, jarvis: 1, credit: 1 };   // O-1119: jarvis(자비스 방)도 연동 암호 확인 RPC로만   // O-0171: edit(PC 편집 열기)도 연동 암호 확인 RPC로만
  function _syncPass() { try { return localStorage.getItem('smart_sync_pass') || ''; } catch (e) { return ''; } }
  function _passErr(msg, need) {
    var e = new Error(msg); e.badpass = true; e.friendly = msg;
    try { global.dispatchEvent(new CustomEvent('smartBadPass', { detail: { need: !!need } })); } catch (x) {}
    return e;
  }
  function _submitMemo(body, pass) {
    return fetch(CONFIG.url + '/rest/v1/rpc/submit_memo', {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_row: body, p_pass: pass })
    }).then(function (r) {
      if (r.ok) return r.json().then(function (v) { return v === 'exists' ? 'exists' : true; }, function () { return true; });
      if (r.status === 404) return null;                 // RPC 없음 → 예전 길
      return r.text().then(function (t) {
        if (r.status === 401 || r.status === 403 || /BAD_PASSCODE/.test(t || '')) {
          throw _passErr('연동 암호가 맞지 않습니다 — 연동 암호를 다시 넣어 주십시오.', false);
        }
        var ex = new Error('메모 등록 실패(HTTP ' + r.status + ')');
        if (/BAD_KIND/.test(t || '')) ex.notready = true;   // O-0171: 서버가 아직 이 종류(edit)를 받지 않음(SQL 미적용)
        throw ex;
      });
    });
  }
  function _insertRow(body) {
    var pass = (body && PROTECTED_KINDS[body.kind]) ? _syncPass() : '';
    if (pass) return _submitMemo(body, pass).then(function (res) { return res === null ? _insertRowDirect(body) : res; });
    return _insertRowDirect(body);
  }
  function _insertRowDirect(body) {
    return fetch(CONFIG.url + '/rest/v1/' + CONFIG.table, {
      method: 'POST',
      headers: {
        'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key,
        'Content-Type': 'application/json', 'Prefer': 'return=minimal'
      },
      body: JSON.stringify(body)
    }).then(function (r) {
      // 409 = 같은 기본키(id) 행이 이미 있음(이전 시도에 등록됨). 재시도가 여기서 죽으면 조각(part) 공급
      //   단계로 못 넘어가 긴 녹음 복구가 막힌다 → 중복 키는 "이미 등록됨=성공"으로 취급(멱등).
      //   ⚠️ id 는 client 생성 UUID라 409는 오직 "같은 메모 재시도"에서만 발생 → 유실을 감추지 않는다.
      //   v7.9: 409 는 'exists'(참 값)로 돌려 "새로 만든 것"과 구분한다 — 긴 녹음 재전송이 제목·자료를 고쳐 넣을 때 쓴다.
      if (r.ok) return true;
      if (r.status === 409) return 'exists';
      // v8.2(O-0158): 마지막 단계(공개 키 직접 등록 막힘) 뒤 암호 없는 기기 → 연동 암호 창 안내
      if ((r.status === 401 || r.status === 403) && body && PROTECTED_KINDS[body.kind]) {
        throw _passErr('보내려면 연동 암호가 필요합니다 — 연동 암호를 넣어 주십시오.', true);
      }
      throw new Error('메모 등록 실패(HTTP ' + r.status + ')');
    });
  }
  function createMemo(memo, audioPath) {
    var meta = { app: 'voice-memo-test', ext: memo.ext };
    if (memo.materialsMeta && memo.materialsMeta.length) meta.materials = memo.materialsMeta;   // 회의자료(2026-09-21)
    if (memo.materialsSkipped && memo.materialsSkipped.length) meta.materials_skipped = memo.materialsSkipped;   // v6.4: 못 붙인 자료(이름·이유)
    if (memo.recMeta) meta.rec = memo.recMeta;   // v9.10(O-0449): 녹음 진단 값(길이 · 폰 상태 · 끊긴 사유 등 — 소리 내용 · 제목 없음). PC 는 읽지 않고 지나친다
    return _insertRow({
      id: memo.id, title: memo.title, status: 'pending',
      kind: memo.kind || 'audio', note: memo.note || null,
      audio_path: audioPath, client_token: memo.token,
      meta: meta
    });
  }

  /* ---------- 회의자료 첨부(녹음과 함께) — 2026-09-21 ----------
   * 녹음(음성메모)에 회의자료(PPT/워드/PDF/한글 등)를 함께 보낸다. 자료는 voice-audio 버킷
   * `{id}/mat_{i}.{ext}` 로 올리고, meta.materials=[{key,ext,name,size,mime}] 로 행에 싣는다.
   * PC(collect.py) 가 이 목록을 내려받아 텍스트를 추출하고, 전사문과 함께 통합 회의록으로 정리한다.
   * 반환: 업로드된 자료 메타 배열(없으면 []). */
  //   v6.4: 자료 하나가 「너무 큼 / 폰에서 못 읽음 / 이름 거절」처럼 다시 보내도 똑같이 실패할 이유로 막히면,
  //   그 자료만 빼고(out.skipped 에 기록) 녹음은 계속 보낸다 — 녹음이 자료 때문에 못 가는 일이 없게.
  //   인터넷·서버 문제(다시 보내면 될 수 있는 것)는 지금처럼 전체 실패로 돌려 원본을 보존한다.
  //   재전송 때 이미 올라간 mat_i 는 중복=성공으로 통과한다(_storagePost).
  var MAT_SKIP_REASONS = { too_big: 1, too_big_server: 1, unreadable: 1, bad_key: 1 };
  //   v7.9: slots(선택) = 자료마다 고정된 저장 번호. 임시저장에서 자료를 빼면 뒤 자료의 '순서'가 당겨지는데,
  //   번호까지 당겨지면 이미 올라간 다른 파일(mat_0)을 제 것으로 알고 건너뛴다 → 번호는 붙일 때 받은 것을 끝까지 쓴다.
  //   slots 가 없으면 예전처럼 순서가 번호. PC(collect.py)는 meta.materials 의 key 만 보므로 번호가 건너뛰어도 된다.
  function uploadMaterials(id, materials, onProgress, slots) {
    materials = materials || [];
    var out = [], skipped = [], i = 0;
    out.skipped = skipped;
    function step() {
      if (i >= materials.length) return Promise.resolve(out);
      var f = materials[i];
      var ext = extForMaterial(f);
      var key = id + '/mat_' + ((slots && slots[i] != null) ? slots[i] : i) + '.' + ext;
      var nm = f.name || ('mat' + i + '.' + ext);
      // v6.6: 5GB 초과 자료는 올리지 않고 건너뜀(녹음은 계속). 5GB 이하는 File(Blob) 그대로 스트리밍 — 메모리로 읽지 않음.
      var up = ((f.size || 0) > MAX_UPLOAD_BYTES)
        ? Promise.reject(voiceErr('too_big', { name: nm, size: f.size || 0 }))
        : _withRetry(function () { return _storagePost(key, f, f.type || 'application/octet-stream', { name: nm, size: f.size || 0, timeoutMs: UPLOAD_RETRY ? _uploadTimeoutMs(f.size) : 0 }); }, _retriableUpload);
      return up.then(function () {
        out.push({ key: key, ext: ext, name: nm, size: f.size || 0, mime: f.type || '' });
      }, function (e) {
        if (!(e && MAT_SKIP_REASONS[e.reason])) throw e;
        skipped.push({ name: nm, size: f.size || 0, reason: e.reason, msg: e.friendly || String(e.message || e) });
      }).then(function () {
        i++; onProgress && onProgress(i, materials.length);
        return step();
      });
    }
    return step();
  }
  // 회의자료 저장 키 확장자: 이름의 확장자가 영문·숫자면 그대로, 아니면 파일 종류(mime)로 추정, 그래도 모르면 'bin'.
  //   (예전 기본값 'jpg' 는 문서를 사진으로 오인시킬 수 있었다. PC collect.py 는 모르는 확장자도 PDF 변환 경로로 처리.)
  var MAT_MIME_EXT = {
    'application/pdf': 'pdf', 'application/x-hwp': 'hwp', 'application/haansofthwp': 'hwp', 'application/vnd.hancom.hwp': 'hwp',
    'application/hwp+zip': 'hwpx', 'application/vnd.hancom.hwpx': 'hwpx', 'application/haansofthwpx': 'hwpx',
    'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.ms-powerpoint': 'ppt', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
    'application/vnd.ms-excel': 'xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'text/plain': 'txt', 'text/csv': 'csv', 'text/markdown': 'md', 'image/jpeg': 'jpg', 'image/png': 'png'
  };
  function extForMaterial(f) {
    var e = (((f && f.name) || '').split('.').pop() || '').toLowerCase();
    if (/^[a-z0-9_-]{1,5}$/.test(e) && ((f && f.name) || '').indexOf('.') > 0) return e;
    return MAT_MIME_EXT[((f && f.type) || '').toLowerCase()] || 'bin';
  }
  // 파일 없이 등록하는 메모(명함 검색 / 사진 온디맨드). kind='search'.
  function createSearch(memo) {
    return _insertRow({
      id: memo.id, title: memo.title || '검색', status: 'pending',
      kind: 'search', note: memo.note || '', client_token: memo.token,
      meta: { app: 'voice-memo-test' }
    });
  }

  // 회의자료(있으면) + 오디오 업로드 + 메모 등록. 실패하면 IndexedDB에 오디오·자료를 넣고 throw.
  function send(memo, blob) {
    // 안전 업로드(2026-09-22, v5.1): 전송 '전에' 원본을 먼저 영속(idbPut)하고, 업로드가 끝나도
    //   지우지 않는다(sent:true 표시만). 실제 원본 삭제는 PC 정리(done) 확인 뒤에만(app.js dropPending).
    //   ⚠️ 예전엔 r.ok/409(HTTP 성공)만 보고 idbDel 했다 — 서버에 실제로 안 남았는데도 원본을 지워
    //      녹음이 유실될 수 있었다(2026-09-22 CCUBIO 사고). 그 결합을 끊는다.
    var rec = { id: memo.id, title: memo.title, token: memo.token, ext: memo.ext, blob: blob,
                materials: memo.materials || [], matSlots: memo.matSlots, date: memo.date, time: memo.time, kind: memo.kind || 'audio', sent: false };
    if (memo.recSid) { rec.recSid = memo.recSid; rec.recMeta = memo.recMeta; }   // v9.10: 다시 보낼 때도 같은 진단 값이 가게
    return idbPut(rec)                                            // (1) 전송 전 원본 영속 — 인메모리만 믿지 않음
      .then(function () { try { if (memo.onStored) memo.onStored(); } catch (e) {} })   // v9.10: 원본이 폰 저장소에 들어간 뒤에 알린다(끊긴 녹음 찾기의 「넘김」 표시)
      .then(function () { return uploadMaterials(memo.id, memo.materials || [], null, memo.matSlots); })
      .then(function (matMeta) { memo.materialsMeta = matMeta; memo.materialsSkipped = (matMeta && matMeta.skipped) || []; return uploadAudio(memo.id, memo.ext, blob); })
      .then(function (path) { return _withRetry(function () { return createMemo(memo, path); }, _retriableRow); })   // v9.28: 같은 id·token 으로 다시 — 이미 등록됐으면 서버가 409(exists)로 받아 중복 행이 생기지 않는다
      .then(function () { rec.sent = true; return idbPut(rec); }) // (2) 업로드 완료 표시(원본은 done 확인까지 보존)
      .catch(function (e) {
        rec.sent = false;
        return idbPut(rec).then(function () { throw e; });        // 실패: 원본 보존(재전송 가능)
      });
  }

  // 저장 키용 확장자. ⚠️ 저장 키(Storage 경로)에는 원래 파일명을 절대 넣지 않는다 — 키는 `{uuid}/{번호}.{ext}`.
  //   원래 이름(한글·공백·대괄호·괄호·이모지·아주 긴 이름)은 meta.files[].name 에만 두고 화면·다운로드에 쓴다.
  //   v6.3(2026-09-27): 확장자 자체가 한글/특수문자이거나(예: '보고서'처럼 점 없는 한글 이름 → 이름 전체가 ext 로
  //   잡힘, '파일.최종') 영문·숫자가 아니면 Supabase 가 'InvalidKey'(400)로 거절했다 → 영문 소문자·숫자·_- 1~5자만 통과,
  //   아니면 기본값으로. 기존에 통과하던 보통 확장자(영문·숫자 ≤5자)는 결과가 그대로라 워커 규약은 바뀌지 않는다.
  function extForFile(file, kind) {
    var e = ((file.name || '').split('.').pop() || '').toLowerCase();
    if (!/^[a-z0-9_-]{1,5}$/.test(e)) e = (kind === 'video' ? 'mp4' : (kind === 'locker' ? 'bin' : 'jpg'));
    return e;
  }
  function uploadObject(key, blob) {
    // 이 키(자료 mat_i / 조각 part_k / 사진 등)가 이미 서버에 있으면(이전 시도에 업로드 성공) "이미 올라감=성공".
    //   (교무위 9/21·기획혁신처 9/29 사고 근본원인: 서버는 중복을 409 가 아니라 400+본문 statusCode "409" 로 준다
    //    → v6.3 까지는 재전송이 mat_0 에서 죽었다. v6.4: 본문까지 보고 판정 — _storagePost 참고.)
    //   실패 메시지는 예전처럼 '(HTTP 400)' 등 상태코드가 들어가고, err.friendly 에 쉬운 설명이 붙는다.
    return _storagePost(key, blob, (blob && blob.type) || 'application/octet-stream', { size: blob && blob.size });
  }
  function _insertBatchRow(memo, filesMeta) {
    return _insertRow({
      id: memo.id, title: memo.title, status: 'pending', kind: memo.kind, note: memo.note || null,
      client_token: memo.token, meta: _batchMeta(memo, filesMeta)
    });
  }
  // (스캔 허브) 영수증 전송이면 meta.scan 한 칸만 더한다 — memo.scan 이 없으면 예전 meta 와 똑같다
  function _batchMeta(memo, filesMeta) {
    var m = { app: 'voice-memo-test', files: filesMeta };
    if (memo && memo.scan && memo.scan.type === 'receipt') {
      m.scan = { type: 'receipt', v: 1 };
      if (memo.scan.pick === 'opex' || memo.scan.pick === 'research') m.scan.pick = memo.scan.pick;   // v9.89(O-0802): 앱에서 고른 장부 구분(운영비·연구비)만 — 그 밖의 값은 싣지 않는다
      var bt = memo.scan.batch;      // v9.32: 여러 장 묶음 소속(PC 가 알림을 모아 한 번 보낸다). 형식이 틀리면 싣지 않는다 → 한 장과 같다
      if (bt && /^[0-9a-f]{8}$/.test(String(bt.id)) && bt.i >= 1 && bt.n >= bt.i && bt.n <= 10) m.scan.batch = { id: String(bt.id), i: bt.i | 0, n: bt.n | 0 };
    }
    return m;
  }
  // memo.kind photo/video, files: [File] (1장 이상). onProgress(done,total) 선택.
  function sendBatch(memo, files, onProgress) {
    var big = firstTooBig(files);                     // v6.6: 5GB 초과는 올리기 전에 거절(보관·재시도 안 함)
    if (big) return Promise.reject(big);
    var filesMeta = [], idx = 0;
    function step() {
      if (idx >= files.length) {
        return _insertBatchRow(memo, filesMeta).then(function () { return idbDel(memo.id); });
      }
      var file = files[idx];
      var ext = extForFile(file, memo.kind);
      var key = memo.id + '/' + idx + '.' + ext;
      return uploadObject(key, file).then(function () {
        filesMeta.push({ key: key, ext: ext });
        idx++; onProgress && onProgress(idx, files.length);
        return step();
      });
    }
    return step().catch(function (e) {
      return idbPut({ id: memo.id, kind: memo.kind, note: memo.note, title: memo.title,
                      token: memo.token, files: files, date: memo.date, time: memo.time, scan: memo.scan || undefined })
        .then(function () { throw e; });
    });
  }

  /* ---------- 긴 영상: 조각 업로드 + 핸드셰이크(무료 50MB/1GB 한도 우회) ---------- */
  var CHUNK_SIZE = 40 * 1024 * 1024;   // 40MB 조각(단일 50MB 한도 안전선)
  var MAX_INFLIGHT = 2;                // PC가 소비하기 전 최대 2조각만 앞서 올림 → 저장소 최고점 ~80MB

  function _insertChunkedVideoRow(memo, total, ext) {
    return _insertRow({
      id: memo.id, title: memo.title, status: 'pending', kind: 'video', note: memo.note || null,
      client_token: memo.token,
      meta: { app: 'voice-memo-test', chunked: true, ext: ext, total: total }
    });
  }
  function uploadPart(id, k, ext, blob) {
    return uploadObject(id + '/part_' + k + '.' + ext, blob);
  }
  function uploadPartWithRetry(id, k, ext, blob, tries) {
    return uploadPart(id, k, ext, blob).catch(function (e) {
      if (tries <= 1) throw e;
      return new Promise(function (res) { setTimeout(res, 3000); }).then(function () {
        return uploadPartWithRetry(id, k, ext, blob, tries - 1);
      });
    });
  }
  // v6.4: 녹음 조각 전용 — 폰에 저장된(IndexedDB) 녹음 조각을 '먼저 메모리로 읽고' 올린다(readAllBytes 참고).
  //   읽기 실패(unreadable)는 다시 해도 같으므로 즉시 실패, 인터넷·서버 실패만 3초 간격으로 재시도.
  //   이미 올라간 조각은 중복=성공(_storagePost).
  function uploadAudioPartWithRetry(id, k, total, ext, part, tries) {
    var info = { name: '녹음 조각 ' + (k + 1) + '/' + total, size: part.size };
    return readAllBytes(part, info).then(function (buf) {
      function attempt(n) {
        return _storagePost(id + '/part_' + k + '.' + ext, buf, 'application/octet-stream', info).catch(function (e) {
          if (n <= 1 || (e && e.reason === 'too_big_server') || (e && e.reason === 'bad_key')) throw e;
          return new Promise(function (res) { setTimeout(res, 3000); }).then(function () { return attempt(n - 1); });
        });
      }
      return attempt(tries || 3);
    });
  }
  // progress(=PC가 소비한 조각 수) >= need 될 때까지 대기(최대 30분).
  function waitConsumed(id, tok, need) {
    var start = Date.now();
    return new Promise(function (resolve, reject) {
      (function loop() {
        poll(id, tok).then(function (r) {
          var consumed = (r && r.progress) || 0;
          if (consumed >= need) return resolve();
          if (Date.now() - start > 30 * 60 * 1000) return reject(new Error('PC가 조각을 받지 못했습니다(PC가 꺼져 있습니까?).'));
          setTimeout(loop, 2500);
        }).catch(function () { setTimeout(loop, 3000); });
      })();
    });
  }
  // 큰 영상 1개를 조각으로 나눠 페이싱하며 업로드. onProgress('upload', done, total).
  function sendVideoChunked(memo, file, onProgress) {
    if (((file && file.size) || 0) > MAX_UPLOAD_BYTES) return Promise.reject(tooBigErr(file));   // v6.6
    var ext = extForFile(file, 'video');
    var total = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
    return _insertChunkedVideoRow(memo, total, ext).then(function () {
      var k = 0;
      function step() {
        if (k >= total) return Promise.resolve();
        var pacing = (k >= MAX_INFLIGHT)
          ? waitConsumed(memo.id, memo.token, k - MAX_INFLIGHT + 1)
          : Promise.resolve();
        return pacing.then(function () {
          var blob = file.slice(k * CHUNK_SIZE, Math.min(file.size, (k + 1) * CHUNK_SIZE));
          return uploadPartWithRetry(memo.id, k, ext, blob, 3);
        }).then(function () {
          k++; onProgress && onProgress('upload', k, total);
          return step();
        });
      }
      return step();
    });
  }

  /* ---------- 긴 음성(2시간 등): 조각 업로드(영상과 동일 규약) ----------
   * 녹음이 길어 blob 이 단일 업로드 한도(50MB)를 넘으면 이 경로로 보낸다.
   *   - kind='audio', meta.chunked=true, meta.ext, meta.total (audio_path 는 넣지 않음).
   *   - 조각 경로/페이싱/재시도는 영상 청크(sendVideoChunked)와 완전히 동일한 인프라 재사용.
   *   - PC: video_worker.py 가 조각을 이어붙여 collect.py 의 전사·요약·문서 로직으로 처리.
   * ▶ 행 INSERT 는 영상 청크(_insertChunkedVideoRow)와 동일하게 순수 INSERT.
   *   (anon 키는 테이블 UPDATE 정책이 없어 upsert 를 못 쓴다 — uploadAudio 주석 참고.
   *    흔한 오프라인 실패는 애초에 이 INSERT 전에 나므로 flush() 재시도가 새 행으로 정상 동작한다.) */
  function _insertChunkedAudioRow(memo, total, ext) {
    var meta = { app: 'voice-memo-test', chunked: true, ext: ext, total: total };
    if (memo.materialsMeta && memo.materialsMeta.length) meta.materials = memo.materialsMeta;   // 회의자료(2026-09-21)
    if (memo.materialsSkipped && memo.materialsSkipped.length) meta.materials_skipped = memo.materialsSkipped;   // v6.4
    if (memo.recMeta) meta.rec = memo.recMeta;   // v9.10(O-0449): 녹음 진단 값
    return _insertRow({
      id: memo.id, title: memo.title, status: 'pending', kind: 'audio', note: memo.note || null,
      client_token: memo.token,
      meta: meta
    });
  }
  /* v7.9 긴 녹음 재전송 시 제목·회의자료 반영.
   *   조각 전송은 행을 '먼저' 만들기 때문에, 다시 보낼 때는 행이 이미 있어(409) 고친 제목·새로 붙인(뺀) 자료가
   *   서버에 들어가지 않았다. 공개 키로는 행을 고칠 수 없으므로 서버 함수 update_pending_memo 로 고친다
   *   (이 메모를 만든 기기의 token 대조, PC가 조각을 다 받기 전에만 고쳐진다 — PC는 조각을 다 받은 뒤 행을 다시 읽는다).
   *   반환: 'updated' | 'too_late'(이미 PC가 정리를 시작/완료 → 반영 안 됨) | null(호출 실패 — 인터넷·옛 서버 등).
   *   ⚠️ 어떤 경우에도 reject 하지 않는다 — 이 호출 때문에 녹음 전송이 멈추면 안 된다. 15초 시간 제한(poll 과 같은 이유). */
  function updatePendingMemo(id, tok, title, materialsMeta) {
    var ac = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var to = ac ? setTimeout(function () { try { ac.abort(); } catch (e) {} }, 15000) : null;
    function done(v) { if (to) clearTimeout(to); return v; }
    try {
      return fetch(CONFIG.url + '/rest/v1/rpc/update_pending_memo', {
        method: 'POST',
        headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_id: id, p_token: tok, p_title: title || '', p_materials: materialsMeta || [] }),
        signal: ac ? ac.signal : undefined
      }).then(function (r) { return r.ok ? r.json() : null; })
        .then(function (v) { return done((v === 'updated' || v === 'too_late') ? v : null); },
              function () { return done(null); });
    } catch (e) { return Promise.resolve(done(null)); }
  }
  /* ---------- v9.7x(O-0727 안2) 긴 녹음 조각 올리기 보강 ----------
   * ▶ 사고: 긴 녹음 조각(fetch)이 시간 제한·멈춤 감지가 없어, 앱이 화면 뒤로 가거나 망이 바뀌면 약속이 영영 끝나지 않았고
   *   화면에 돌아와도·인터넷이 돌아와도 이어 올리지 않았다(조각이 서버에 닿았는데 폰이 모르는 경우도 있었다).
   * ▶ 고침(문서 뷰어에서 이미 검증된 길을 그대로 재사용 — _uploadDocPart/_docXhrPost):
   *   1) 조각마다 XHR(진행 바이트) + 45초 무전송 멈춤 감지 + 최대 5번 재시도(인터넷 끊김이면 복귀까지 최대 1분 대기).
   *   2) 조각 사이·재시도 직전에 서버의 progress(=PC가 받아 간 조각 수)를 읽어, 이미 받았으면 그 조각은 다시 올리지 않는다
   *      (이미 붙여 지운 조각을 또 올리면 서버에 쓰레기 조각이 남는다). 이미 올라간 조각이 또 오면 서버가 400+중복으로 답하고 그것은 성공으로 통과(기존 그대로).
   *   3) 같은 녹음(id)은 한 번에 하나만 올린다(잠금) — 자동 이어 올리기·[다시 보내기]·인터넷 복귀가 겹쳐도 조각이 두 번 가지 않는다.
   *      겹쳐 부르면 이미 도는 올리기에 합류해 같은 결과를 받는다.
   *   4) 앱이 화면 복귀·앱 활성화·인터넷 복구 때 resumeAudioUploads() 를 불러 미완료 녹음을 이어 올린다(app.js).
   *   5) 올리는 동안 화면 켜 두기·진행 문구는 앱이 setAudioUploadHooks 로 받아 기존 「진행 중인 메모」 줄에 붙인다(새 화면·버튼 없음).
   * ⚠️ 끄려면 AUDIO_UPLOAD_RESUME=false → v9.70 과 같은 동작(fetch·조각당 3번·잠금/이어 올리기 없음). 서버·PC 쪽은 건드리지 않는다. */
  var AUDIO_UPLOAD_RESUME = true;
  var AUDIO_AUTO_MAX_FAIL = 3;                       // 자동 이어 올리기가 연달아 실패하면 더는 혼자 시도하지 않는다(재시도 단추·앱 재시작이 다시 연다)
  var _audioBusy = {}, _audioBusyN = 0, _resumeFail = {}, _resumeQ = {};
  var _upHooks = { wake: null, progress: null, done: null, fail: null };
  function setAudioUploadHooks(h) {
    h = h || {};
    ['wake', 'progress', 'done', 'fail'].forEach(function (k) { if (typeof h[k] === 'function') _upHooks[k] = h[k]; });
  }
  function _callHook(name, a, b) { try { if (_upHooks[name]) _upHooks[name](a, b); } catch (e) {} }
  var _emitAt = {};
  function _emitAudio(id, info, force) {
    var t = Date.now();
    if (!force && _emitAt[id] && t - _emitAt[id] < 900) return;      // 진행 줄을 초당 한 번쯤만 다시 그린다
    _emitAt[id] = t; _callHook('progress', id, info);
  }
  // 서버가 이미 받아 간 조각 수(PC 정리가 끝났으면 total). 읽지 못하면 0(=모름 → 평소처럼 올린다).
  function _consumedCount(memo, total) {
    return poll(memo.id, memo.token).then(function (r) {
      if (!r) return 0;
      if (r.status === 'done') return total;
      return Math.min(total, r.progress | 0);
    }, function () { return 0; });
  }
  // 큰 오디오 blob 1개를 조각으로 나눠 페이싱하며 업로드. onProgress('upload', done, total).
  // 실패하면 blob 을 IndexedDB 에 넣고 throw → flush() 가 나중에 다시 시도.
  //   v9.7x: 같은 id 는 한 번에 하나만(잠금). 이미 도는 중이면 그 올리기에 합류한다.
  function sendAudioChunked(memo, blob, onProgress) {
    if (!AUDIO_UPLOAD_RESUME) return _sendAudioChunkedCore(memo, blob, onProgress, null);
    var cur = _audioBusy[memo.id];
    if (cur) { if (onProgress) cur.subs.push(onProgress); return cur.p; }
    var job = { subs: onProgress ? [onProgress] : [], ctl: { cancelled: false, xhr: null }, p: null };
    _audioBusy[memo.id] = job; _audioBusyN++;
    if (_audioBusyN === 1) _callHook('wake', true);
    function fin() {
      if (_audioBusy[memo.id] === job) { delete _audioBusy[memo.id]; _audioBusyN = Math.max(0, _audioBusyN - 1); delete _emitAt[memo.id]; }
      if (_audioBusyN === 0) _callHook('wake', false);
    }
    job.p = _sendAudioChunkedCore(memo, blob, function (ph, d, t) {
      job.subs.forEach(function (fn) { try { fn(ph, d, t); } catch (e) {} });
    }, job).then(function (v) { fin(); delete _resumeFail[memo.id]; _callHook('done', memo.id); return v; },
                 function (e) { fin(); _callHook('fail', memo.id, e); throw e; });
    return job.p;
  }
  function _sendAudioChunkedCore(memo, blob, onProgress, job) {
    var resume = AUDIO_UPLOAD_RESUME && !!job;
    var ctl = job ? job.ctl : { cancelled: false };
    var ext = memo.ext || extFromBlob(blob);
    var total = Math.max(1, Math.ceil(blob.size / CHUNK_SIZE));
    // 안전 업로드(2026-09-22, v5.1): 전송 '전에' 원본을 먼저 영속하고, 전 청크 업로드가 끝나도
    //   지우지 않는다(sent:true 표시만). 실제 삭제는 PC 정리(done) 확인 뒤에만(app.js dropPending).
    var rec = { id: memo.id, title: memo.title, token: memo.token, ext: ext, blob: blob,
                materials: memo.materials || [], matSlots: memo.matSlots, date: memo.date, time: memo.time, kind: 'audio', sent: false };
    if (memo.recSid) { rec.recSid = memo.recSid; rec.recMeta = memo.recMeta; }   // v9.10
    return idbPut(rec)                                       // (1) 전송 전 원본 영속
      .then(function () { try { if (memo.onStored) memo.onStored(); } catch (e) {} })   // v9.10: 원본이 폰 저장소에 들어간 뒤에 알린다
      .then(function () { return uploadMaterials(memo.id, memo.materials || [], null, memo.matSlots); })   // 회의자료 먼저(있으면) — 2026-09-21
      .then(function (matMeta) { memo.materialsMeta = matMeta; memo.materialsSkipped = (matMeta && matMeta.skipped) || []; return _insertChunkedAudioRow(memo, total, ext); })
      // v7.9: 행이 이미 있으면(재전송) 지금 제목·실제로 올라간 자료 목록으로 고친다. 결과는 memo.resendEdit 에 남겨
      //   앱이 'too_late' 를 안내한다(app.js noticeSkippedMaterials). 실패(null)해도 전송은 그대로 이어 간다.
      .then(function (made) {
        if (made !== 'exists') return;
        return updatePendingMemo(memo.id, memo.token, memo.title, (memo.materialsMeta || []).slice())
          .then(function (res) { memo.resendEdit = res; });
      })
      // v6.4 재전송 이어받기: 행이 이미 있으면(409=등록됨) PC가 이미 받아 간 조각 수(progress)부터 올린다.
      //   (이미 붙여 지운 조각을 또 올리면 서버에 쓰레기 조각이 남는다.) 이미 끝난(done) 메모면 조각을 건너뛴다.
      .then(function () { return poll(memo.id, memo.token).catch(function () { return null; }); })
      .then(function (row) {
      var k = 0;
      if (row && row.status === 'done') k = total;
      else if (row && row.progress > 0) k = Math.min(total, row.progress | 0);
      var t0 = 0, b0 = 0, first = true;                    // 올리기 속도(남은 시간 안내용)
      function etaOf(sentAll) {
        var el = (Date.now() - t0) / 1000, got = sentAll - b0;
        if (!t0 || el < 4 || got <= 0) return null;
        return Math.max(0, (blob.size - sentAll) / (got / el));
      }
      function advance(kk) {
        k = kk + 1; onProgress && onProgress('upload', k, total);
        if (resume) {
          var all = Math.min(blob.size, k * CHUNK_SIZE);
          _emitAudio(memo.id, { done: k, total: total, sent: all, size: blob.size, eta: etaOf(all) }, true);
        }
        return step();
      }
      function step() {
        if (ctl.cancelled) return Promise.reject(voiceErr('cancelled', {}));
        if (k >= total) return Promise.resolve();
        var pacing = (k >= MAX_INFLIGHT)
          ? waitConsumed(memo.id, memo.token, k - MAX_INFLIGHT + 1)
          : Promise.resolve();
        return pacing.then(function () {
          if (!resume || first) { first = false; return 0; }
          return _consumedCount(memo, total);                // 조각 사이 확인: 서버(PC)가 이미 받아 간 조각은 다시 올리지 않는다
        }).then(function (n) {
          if (n > k) { k = n; onProgress && onProgress('upload', k, total); return step(); }
          var kk = k, start = kk * CHUNK_SIZE, part = blob.slice(start, Math.min(blob.size, (kk + 1) * CHUNK_SIZE));
          if (!resume) return uploadAudioPartWithRetry(memo.id, kk, total, ext, part, 3).then(function () { return advance(kk); });
          var info = { name: '녹음 조각 ' + (kk + 1) + '/' + total, size: part.size };
          if (!t0) { t0 = Date.now(); b0 = start; }
          return _uploadDocPart(memo.id + '/part_' + kk + '.' + ext, part, info, function (sent) {
            var all = start + sent;
            _emitAudio(memo.id, { done: kk, total: total, sent: all, size: blob.size, eta: etaOf(all) });
          }, ctl, function (n2) {
            _emitAudio(memo.id, { done: kk, total: total, sent: start, size: blob.size, retry: n2 }, true);   // 「다시 연결하는 중」 안내
          }, function () {
            return _consumedCount(memo, total).then(function (c) { return c > kk; });                          // 재시도 직전: 서버에 이미 도착했으면 건너뜀
          }).then(function () { return advance(kk); });
        });
      }
      return step();
    }).then(function () { rec.sent = true; return ctl.cancelled ? null : idbPut(rec); })   // (2) 전 청크 업로드 완료 표시(원본 보존) — 올리는 중 항목을 지웠으면 되살리지 않는다
      .catch(function (e) {
        rec.sent = false;
        if (ctl.cancelled) throw e;
        return idbPut(rec).then(function () { throw e; });          // 실패: 원본 보존(재전송 가능)
      });
  }
  // v9.7x 화면 복귀·앱 활성화·인터넷 복구 때 앱이 부른다 — 보내지 못한 긴 녹음이 있고 그 녹음을 올리는 중이 아니면 이어서 올린다.
  //   flush() 와 달리 긴 녹음(조각 업로드)만 다룬다(작은 파일은 건드리지 않아 중복 전송이 없다).
  //   opts: { onStart(memo), onEach(memo), onFail(memo, err) }. 연달아 AUDIO_AUTO_MAX_FAIL 번 실패한 녹음은 자동으로는 더 시도하지 않는다.
  //   반환: 이어 올리기를 시작한 개수(Promise).
  function resumeAudioUploads(opts) {
    opts = opts || {};
    if (!AUDIO_UPLOAD_RESUME) return Promise.resolve(0);
    return idbAll().then(function (list) {
      var todo = (list || []).filter(function (r) {
        return r && !r.sent && !r.files && r.blob && r.blob.size > CHUNK_SIZE && !_audioBusy[r.id] && !_resumeQ[r.id] &&
               (_resumeFail[r.id] || 0) < AUDIO_AUTO_MAX_FAIL;
      });
      todo.forEach(function (r) { _resumeQ[r.id] = 1; });        // 같은 틱 안에 표시 → 동시에 훑어도 한 녹음을 두 번 줄 세우지 않는다
      var i = 0;
      function next() {
        if (i >= todo.length) return Promise.resolve();
        var rec = todo[i++];
        if (!_resumeQ[rec.id]) return next();                      // 줄 서 있는 동안 지워진 녹음(dropPending)은 올리지 않는다 — 오래된 blob 으로 원본을 되살리지 않게
        if (_audioBusy[rec.id]) { delete _resumeQ[rec.id]; return next(); }
        var memo = { id: rec.id, kind: rec.kind, note: rec.note, title: rec.title, token: rec.token, ext: rec.ext,
                     materials: rec.materials || [], matSlots: rec.matSlots, date: rec.date, time: rec.time, scan: rec.scan };
        try { opts.onStart && opts.onStart(memo); } catch (x) {}
        return sendAudioChunked(memo, rec.blob)
          .then(function () { delete _resumeQ[rec.id]; try { opts.onEach && opts.onEach(memo); } catch (x) {} },
                function (e) { delete _resumeQ[rec.id]; _resumeFail[rec.id] = (_resumeFail[rec.id] || 0) + 1; try { opts.onFail && opts.onFail(memo, e); } catch (x) {} })
          .then(next);
      }
      next();                                                      // 올리는 동안 기다리지 않는다(순서대로 하나씩)
      return todo.length;
    }, function () { return 0; });
  }
  // 올리는 중인 녹음을 지울 때(dropPending) 함께 멈춘다 — 안 그러면 끝난 뒤 원본이 되살아나 자동으로 다시 올라간다.
  function dropPendingAudio(id) {
    var j = _audioBusy[id];
    if (j) { j.ctl.cancelled = true; try { if (j.ctl.xhr) j.ctl.xhr.abort(); } catch (e) {} }
    delete _resumeFail[id];
    delete _resumeQ[id];                                          // 이어 올리기 줄에서도 뺀다
    return idbDel(id);
  }

  // 케이와 대화: 채팅 메시지 1건 등록(kind='chat'). 응답은 poll()의 content_md 로 온다.
  //   opts.speak=true 면 케이 답을 목소리(mp3)로도 만들게 요청(meta.speak).
  //   v5.8: opts.modelPref='opus' 면 meta.model_pref='opus' → PC 케이가 이 1건을 오퍼스 5.5로 처리.
  // (O-0545) 답장: 고른 메시지 { id: 원 행 id, side: 'k'|'me', snip: 앱에 보인 첫 줄 } → meta.reply_to.
  //   모양이 틀리면 싣지 않는다(PC 도 다시 검사한다). 없으면 예전과 똑같은 행.
  function _replyMeta(rt) {
    if (!rt || typeof rt !== 'object') return null;
    var id = String(rt.id || '').toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) return null;
    var side = rt.side === 'me' ? 'me' : (rt.side === 'k' ? 'k' : '');
    if (!side) return null;
    return { id: id, side: side, snip: String(rt.snip || '').replace(/\s+/g, ' ').trim().slice(0, 120) };
  }
  function sendChat(id, token, thread, text, opts) {
    opts = opts || {};
    var meta = { app: 'voice-memo-test', thread: thread, speak: !!opts.speak };
    if (opts.modelPref) meta.model_pref = opts.modelPref;
    var rt = _replyMeta(opts.replyTo); if (rt) meta.reply_to = rt;   // (O-0545)
    return _insertRow({
      id: id, title: '채팅', status: 'pending', kind: 'chat',
      note: text, client_token: token,
      meta: meta
    });
  }

  /* ---------- O-1119 자비스 방 ----------
   * 우편함 줄 하나(kind='jarvis'). op = chat | status | wake | ack. 질문·답 글자는 note(JSON {text, history})에만 — title·meta 에는 고정 문구만.
   * (서버가 title 을 200자까지 저장하므로 글자를 넣으면 「폰에만」이 깨진다. PC 응답기는 집는 즉시 note 를 비운다.) 반환 규약은 _insertRow 와 같다. */
  function sendJarvis(o) {
    o = o || {};
    var meta = { app: 'voice-memo-test', op: o.op || 'chat', thread: 'jarvis' };
    if (o.model) meta.model = o.model;
    if (o.speak) meta.speak = 1;                                   // O-1282 말로 한 질문(PC 가 문장마다 목소리 조각을 만든다)
    if (o.vid != null && isFinite(Number(o.vid))) meta.vid = Number(o.vid);   // O-1282 자비스 목소리 고르기(번호만 — 글자 없음)
    if (o.watch) meta.watch = true;
    if (typeof o.on === 'boolean') meta.on = o.on;                 // O-1396: 방 스위치(op='power')
    if (o.targetId) meta.target_id = o.targetId;
    if (o.conv) meta.conv = o.conv;                                // O-1353 대화 번호(글 아님)
    if (o.dev) meta.dev = o.dev;
    if (o.act) meta.act = o.act;                                   // O-1353 op='history'
    if (o.since) meta.since = o.since;
    if (o.sid) meta.sid = o.sid;
    if (o.files && o.files.length) meta.files = o.files;           // O-1322 문서 올리기: [{key,ext,name,size,mime}] — 먼저 uploadJarvis 로 올린 것(op='work')
    return _insertRow({ id: o.id, title: '자비스', status: 'pending', kind: 'jarvis', note: o.note == null ? '' : o.note, client_token: o.token, meta: meta });
  }
  // O-1322 자비스 문서 올리기: voice-audio 버킷 `{줄 id}/f{i}.{ext}` (케이 채팅 사진 `{id}/img_{i}.{ext}` 와 같은 저장 방식).
  //   PC 응답기가 받아 검사한 뒤 서버 원본을 바로 지운다. 표시 이름은 meta.files[].name 에만(저장 키는 영문·숫자).
  function uploadJarvis(rid, i, blob, name, part) {
    var m = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || ''));
    var ext = m ? m[1].toLowerCase() : 'bin';
    var key = rid + '/f' + i + (part == null ? '' : '_p' + part) + '.' + ext;     // O-1367: 긴 녹음은 조각 번호를 붙인다
    var size = (blob && blob.size) || 0;
    return _withRetry(function () { return _storagePost(key, blob, 'application/octet-stream', { name: name, size: size, timeoutMs: _uploadTimeoutMs(size) }); }, _retriableUpload)
      .then(function () { return { key: key, ext: ext, name: String(name || ('file' + i + '.' + ext)), size: size, mime: (blob && blob.type) || '' }; });
  }

  /* ---------- O-1300 크레딧 채팅 방 ----------
   * 우편함 줄 하나(kind='credit'). op = ask | status | ack. 질문 글자는 note 에만 — title·meta 에는 고정 문구만(서버가 title 을 저장하므로).
   * PC 응답기(credit_responder.py)가 집는 즉시 note 를 비운다. 반환 규약은 _insertRow 와 같다. */
  // O-1301 리저브 첨부. O-1335(12/16): 저장은 구글 드라이브(비공개) — 서버 함수 drive-gateway 로 이어 올리고 표에 `chat` / `credit/{줄 id}/up_{i}.{ext}` 로 기록.
  //   PC 응답기가 받아 검사한 뒤 드라이브 사본을 바로 지운다. 「링크 공개」는 하지 않는다(share: false).
  //   드라이브가 준비되지 않았거나 드라이브 쪽 문제면 예전 길(voice-audio `{줄 id}/up_{i}.{ext}`, 서버 한 파일 상한 안에서만). 끄기 = CREDIT_DRIVE 'off'.
  var CREDIT_DRIVE = 'on';
  var CREDIT_SERVER_MAX = 50 * 1024 * 1024;
  function uploadCredit(rid, i, blob, name) {
    var m = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || ''));
    var tail = '/up_' + i + '.' + (m ? m[1].toLowerCase() : 'bin');
    var size = (blob && blob.size) || 0;
    function server() {
      var key = rid + tail;
      return _withRetry(function () { return _storagePost(key, blob, 'application/octet-stream', { name: name, size: size, timeoutMs: _uploadTimeoutMs(size) }); }, _retriableUpload);
    }
    if (CREDIT_DRIVE !== 'on' || !size) return server();
    return driveReady().then(function (ready) {
      if (!ready) return server();
      var key = 'credit/' + rid + tail;
      var src = blob;                                   // 이어 올리기 열쇠(이름+크기+시각)가 다른 파일과 겹치지 않게 줄 id 를 이름에
      try { if (blob instanceof Blob) src = new File([blob], rid + '_' + i, { type: blob.type || 'application/octet-stream', lastModified: 0 }); } catch (x) {}
      return uploadToDrive(src, null, String(name || 'file')).then(function (up) {
        return driveCall({ a: 'finish_upload', pass: _syncPass(), drive_id: up.drive_id, bucket: 'chat', path: key, name: String(name || 'file'), size: size, share: false }).then(function (j) {
          if (!j || !j.ok) throw lockerErr(j && j.error === 'network' ? 'network' : 'server', { name: name, size: size });
          return key;
        });
      }).catch(function (e) {
        var rs = e && e.reason;
        if (rs === 'network' || rs === 'stalled' || rs === 'unreadable' || size > CREDIT_SERVER_MAX) throw e;
        return server();
      });
    });
  }
  function sendCredit(o) {
    o = o || {};
    var meta = { app: 'voice-memo-test', op: o.op || 'ask', thread: 'credit' };
    if (o.model) meta.model = o.model;
    if (o.deep) meta.deep = true;                                  // O-1335: 「깊게」 — 그 질문 하나만
    if (o.conv) meta.conv = String(o.conv).slice(0, 40);
    if (o.watch) meta.watch = true;
    if (o.targetId) meta.target_id = o.targetId;
    if (o.files && o.files.length) meta.files = o.files;          // O-1301: [{key,name}] — 먼저 uploadCredit 으로 올린 것
    if (o.act) { meta.act = String(o.act).slice(0, 20); meta.aid = String(o.aid || '').slice(0, 64); }     // O-1351: 화면 단추(op='act')
    // O-1358: 폰·PC 대화 함께 보기
    if (o.after != null) meta.after = String(o.after).slice(0, 64);
    if (o.dev) meta.dev = String(o.dev).slice(0, 8);
    if (o.since != null) meta.since = o.since | 0;
    if (o.sid) meta.sid = String(o.sid).slice(0, 40);
    if (o.idx != null) meta.idx = o.idx | 0;
    return _insertRow({ id: o.id, title: '크레딧', status: 'pending', kind: 'credit', note: o.note == null ? '' : o.note, client_token: o.token, meta: meta });
  }

  /* ---------- 온디맨드 TTS 요청(답변별 [듣기]) ----------
   * 특정 답의 텍스트만 케이 목소리 mp3 로 만들어 달라는 요청. chat_responder 가 meta.tts_only 를 보면
   * 케이(LLM)를 호출하지 않고 곧장 목소리만 생성 → summary_json.voice_url 회신(빠름·낭비 없음). 목소리는 PC 가 정한다(v9.7: 고르신 케이 목소리, 안 되면 세라피나).
   * ⚠️ meta.thread 를 넣지 않는다 → 대화 기억(load_history)에 이 행이 섞이지 않게(맥락 오염 방지). */
  function requestTts(id, token, text, opts) {
    var meta = { app: 'voice-memo-test', tts_only: true };
    if (opts && opts.stream) meta.tts_stream = 1;       // v9.28: 이 앱은 긴 글을 조각으로 받아 이어 튼다 — PC 가 조각으로 만들고 신호(ack/stop)를 기다려도 된다
    return _insertRow({
      id: id, title: '읽기', status: 'pending', kind: 'chat',
      note: text, client_token: token,
      meta: meta
    });
  }
  /* v9.28 [듣기] 신호: 조각을 틀기 시작했다(ack, n=지금까지 튼 조각 수) / 그만둔다(stop). PC 가 앞서 만드는 양을 조절하고 낭비를 멈춘다.
   * 새 요청 종류를 만들지 않고 [듣기] 요청(tts_only)에 칸 하나(meta.tts_ctl)를 얹는다. 실패해도 소리에는 영향이 없다(PC 는 신호가 끊기면 스스로 멈춘다). */
  function sendTtsCtl(forId, op, n) {
    return _insertRow({
      id: uuid(), title: '읽기', status: 'pending', kind: 'chat',
      note: '읽기 신호', client_token: token(),
      meta: { app: 'voice-memo-test', tts_only: true, tts_ctl: { for: String(forId || ''), op: String(op || ''), n: n | 0 } }
    });
  }
  /* ---------- v9.7(O-0401) 케이 목소리 바꾸기 요청 ----------
   * 꾸미기 「설정」에서 고른 목소리 열쇠(예: 'warm')를 PC 에 알린다. 새 요청 종류를 만들지 않고 [듣기] 요청(tts_only)에
   * 칸 하나(meta.voice_set)를 얹는다 → 채팅 목록·읽음 기준·위젯·지시 대장에 섞이지 않고, PC 는 케이(LLM)를 부르지 않는다.
   * PC(chat_responder + k_voice.py)는 연동 암호로 확인된 요청만, 미리 정한 목록에 있는 열쇠만 받아
   * 결과를 이 행의 summary_json.voice_set = { ok, why, chosen, voice } 로 돌려준다(poll 로 읽는다).
   * 옛 PC(이 칸을 모르는 응답기)는 평범한 [듣기] 요청으로 끝낸다 — 결과에 voice_set 이 없어 앱은 「바꾸지 못했습니다」로 안다.
   * 연동 암호가 없으면 보내지 않는다(확인 표시 없는 요청은 PC 가 받지 않는다). */
  function requestVoiceSet(id, token, key) {
    if (!_syncPass()) { var ne = new Error('NO_PASS'); ne.badpass = true; ne.friendly = '연동 암호가 없어 바꾸지 못했습니다.'; return Promise.reject(ne); }
    return _insertRow({
      id: id, title: '목소리', status: 'pending', kind: 'chat',
      note: '목소리 바꾸기', client_token: token,
      meta: { app: 'voice-memo-test', tts_only: true, voice_set: String(key || '').slice(0, 24) }
    });
  }

  /* ---------- 음성/사진 대화 한 턴(통합) ----------
   * (선택) 음성 오디오 + (선택) 사진 여러 장 + 텍스트를 **한 chat 행**으로 보낸다.
   * chat_responder.py 가:
   *   - meta.voice 면 오디오를 whisper 로 전사해 질문으로 삼고(transcript 회신),
   *   - meta.files(사진)면 로컬로 내려받아 케이가 이미지를 직접 보고 답하며(기존 채팅 첨부 통로 재사용),
   *   - meta.speak 면 답을 케이 목소리(음성 대화는 세라피나) mp3 로 만들어 summary_json.voice_url 에 첨부.
   * ▶ 규약(상향):
   *   - 음성: voice-audio 버킷 `{id}/voice.{ext}`, meta.audio={key,ext}, meta.voice=true.
   *   - 사진: voice-audio 버킷 `{id}/img_{i}.{ext}`, meta.files=[{key,ext,name,size,mime,kind:'image'}].
   *   - 사진/음성 워커·명함 등록(collect.py)과는 kind='chat' 로 완전히 분리 — 충돌 없음. */
  function sendChatTurn(memo, opts) {
    opts = opts || {};
    var files = opts.files || [];
    var audioBlob = opts.audioBlob || null;
    var big = firstTooBig(files);                     // v6.6: 채팅 사진 5GB 초과 거절
    if (big) return Promise.reject(big);
    var meta = { app: 'voice-memo-test', thread: memo.thread, from: 'phone', speak: !!opts.speak };
    if (opts.modelPref) meta.model_pref = opts.modelPref;   // v5.8: 오퍼스 5.5 1회 지정
    // O-0177 ② 폰 받아쓰기: 글자(note)를 음성 턴으로 — meta.voice + meta.stt='device'(오디오 없음). PC는 전사를 건너뛰고 note 를 받아쓰기로 쓴다.
    if (opts.sttDevice && !audioBlob) { meta.voice = true; meta.stt = 'device'; }
    // O-0177 ① 조각 목소리 요청(PC 스위치가 꺼져 있으면 무시되고 예전처럼 voice_url 한 덩어리)
    if (opts.vstream) meta.vstream = 1;
    // O-0189: 음성 턴이 왜 끝났는지(조용함/직접 보냄/최대 길이)·말한 길이 — 글 내용 아님, PC [지연] 로그용
    if (opts.vend && typeof opts.vend === 'object') meta.vend = opts.vend;
    // O-0210: 직전 음성 턴의 폰 쪽 시각(등록·첫 조각 받음·소리 남·답 받음, ms) — 글 내용 아님, PC [지연] 로그용
    if (opts.vprev && typeof opts.vprev === 'object') meta.vprev = opts.vprev;
    var rtT = _replyMeta(opts.replyTo); if (rtT) meta.reply_to = rtT;   // (O-0545) 답장(글·사진·음성 턴)
    var imgMeta = [];
    function uploadImages(i) {
      if (i >= files.length) return Promise.resolve();
      var f = files[i];
      var ext = extForFile(f, 'photo');
      var key = memo.id + '/img_' + i + '.' + ext;
      return uploadObject(key, f).then(function () {
        imgMeta.push({ key: key, ext: ext, name: f.name || ('img' + i + '.' + ext),
                       size: f.size || 0, mime: f.type || '', kind: 'image' });
        opts.onProgress && opts.onProgress(i + 1, files.length);
        return uploadImages(i + 1);
      });
    }
    function uploadVoice() {
      if (!audioBlob) return Promise.resolve();
      var ext = extFromBlob(audioBlob);
      var key = memo.id + '/voice.' + ext;
      return uploadObject(key, audioBlob).then(function () {
        meta.voice = true; meta.audio = { key: key, ext: ext };
      });
    }
    return uploadImages(0).then(uploadVoice).then(function () {
      if (imgMeta.length) meta.files = imgMeta;
      return _insertRow({
        id: memo.id, title: memo.title || '음성대화', status: 'pending', kind: 'chat',
        note: memo.note || null, client_token: memo.token, meta: meta
      });
    });
  }

  /* ---------- 채팅 파일 첨부(대표님 → 케이, 상향) ----------
   * 사진/영상 파이프라인과 같은 방식으로 파일을 voice-audio 버킷에 올리고,
   * kind='chat' 행을 만들어 chat_responder.py 가 채팅 맥락(thread)과 함께 집어가게 한다.
   *
   * ▶ 앱→워커 규약(상향):
   *   - 파일 실체: 버킷 voice-audio, 경로 `{id}/{idx}.{ext}`(묶음) 또는 `{id}/part_{k}.{ext}`(청크).
   *   - 행: kind='chat', note=케이에게 보일 안내문(파일 목록 포함), client_token, status='pending'.
   *   - meta: { app, thread, from:'phone', files:[{key,ext,name,size,mime}], (청크면 chunked:true,total,ext) }.
   *   - chat_responder.py 는 note 로 오늘도 케이에게 전달되므로 텍스트 답은 즉시 동작하고,
   *     meta.files 를 내려받아 케이가 실제로 파일을 쓰게 하려면 워커에 다운로드 단계 추가 필요(보고 참조).
   */
  function _insertChatFileRow(memo, filesMeta, extra) {
    var meta = { app: 'voice-memo-test', thread: memo.thread, from: 'phone', files: filesMeta };
    if (memo.modelPref) meta.model_pref = memo.modelPref;   // v5.8: 오퍼스 5.5 1회 지정
    var rtF = _replyMeta(memo.replyTo); if (rtF) meta.reply_to = rtF;   // (O-0545) 답장(파일 행)
    if (extra) for (var k in extra) if (extra.hasOwnProperty(k)) meta[k] = extra[k];
    if (memo.extraMeta) for (var k2 in memo.extraMeta) if (memo.extraMeta.hasOwnProperty(k2)) meta[k2] = memo.extraMeta[k2];   // v8.1 doc_ctx·speak
    return _insertRow({
      id: memo.id, title: memo.title || '파일', status: 'pending', kind: 'chat',
      note: memo.note || null, client_token: memo.token, meta: meta
    });
  }
  // 여러 파일(각 ≤ 단일 업로드 한도)을 한 채팅 행으로. onProgress(done,total).
  function sendChatBatch(memo, files, onProgress) {
    var big = firstTooBig(files);                     // v6.6
    if (big) return Promise.reject(big);
    var filesMeta = [], idx = 0;
    function step() {
      if (idx >= files.length) { return _insertChatFileRow(memo, filesMeta); }
      var file = files[idx];
      var ext = extForFile(file, 'file');
      var key = memo.id + '/' + idx + '.' + ext;
      return uploadObject(key, file).then(function () {
        filesMeta.push({ key: key, ext: ext, name: file.name || ('file' + idx + '.' + ext),
                         size: file.size || 0, mime: file.type || '' });
        idx++; onProgress && onProgress(idx, files.length);
        return step();
      });
    }
    return step();
  }
  // 큰 파일 1개: 청크로 나눠 페이싱 업로드(영상 청크와 동일 규약). onProgress('upload',done,total).
  function sendChatChunked(memo, file, onProgress) {
    if (((file && file.size) || 0) > MAX_UPLOAD_BYTES) return Promise.reject(tooBigErr(file));   // v6.6
    var ext = extForFile(file, 'file');
    var total = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
    var fileMeta = { name: file.name || ('file.' + ext), size: file.size || 0, mime: file.type || '', ext: ext };
    return _insertChatFileRow(memo, [fileMeta], { chunked: true, ext: ext, total: total }).then(function () {
      var k = 0;
      function step() {
        if (k >= total) return Promise.resolve();
        var pacing = (k >= MAX_INFLIGHT)
          ? waitConsumed(memo.id, memo.token, k - MAX_INFLIGHT + 1)
          : Promise.resolve();
        return pacing.then(function () {
          var blob = file.slice(k * CHUNK_SIZE, Math.min(file.size, (k + 1) * CHUNK_SIZE));
          return uploadPartWithRetry(memo.id, k, ext, blob, 3);
        }).then(function () {
          k++; onProgress && onProgress('upload', k, total);
          return step();
        });
      }
      return step();
    });
  }

  /* ---------- v8.1(O-0154) 문서 뷰어 [케이에게 묻기·맡기기] ----------
   * 채팅 파일 첨부 통로(sendChatBatch 와 같은 행·같은 버킷)를 그대로 쓴다. 다른 점 두 가지:
   *   (1) entries 에 「이미 서버에 있는 PC 변환본」이 섞일 수 있다 → 올리지 않고
   *       meta.files[i] = {ref:'doc', doc_id, doc_token, name, ext:'pdf', size} 만 적는다.
   *       chat_responder 가 그 문서 요청 행(kind=doc)의 client_token 을 대조한 뒤 voice-docs `{doc_id}/view.pdf` 를 받는다(지우지 않음).
   *   (2) memo.extraMeta(doc_ctx·speak)가 meta 에 함께 들어간다.
   * entries: [{file:File} | {ref:{id,tok}, name, size}] — 순서 = 케이에게 보이는 순서. 파일은 각 45MB 이하만(큰 1개는 app.js 가 청크로). */
  function sendChatDocAsk(memo, entries, onProgress) {
    var files = entries.filter(function (e) { return e.file; }).map(function (e) { return e.file; });
    var big = firstTooBig(files);
    if (big) return Promise.reject(big);
    var filesMeta = [], idx = 0;
    function step() {
      if (idx >= entries.length) return _insertChatFileRow(memo, filesMeta);
      var e = entries[idx], i = idx;
      if (e.ref) {
        filesMeta.push({ ref: 'doc', doc_id: e.ref.id, doc_token: e.ref.tok, name: e.name || ('doc' + i + '.pdf'),
                         ext: 'pdf', size: e.size || 0, mime: 'application/pdf' });
        idx++; onProgress && onProgress(idx, entries.length);
        return step();
      }
      var file = e.file, ext = extForFile(file, 'file'), key = memo.id + '/' + i + '.' + ext;
      return uploadObject(key, file).then(function () {
        filesMeta.push({ key: key, ext: ext, name: file.name || ('file' + i + '.' + ext), size: file.size || 0, mime: file.type || '' });
        idx++; onProgress && onProgress(idx, entries.length);
        return step();
      });
    }
    return step();
  }

  /* ---------- 문서 뷰어: 폰 문서 → PC 변환(PDF) → 폰 표시 ----------
   * 사진/영상/채팅파일과 완전히 분리된 kind='doc' 통로. 전용 상주 워커(doc_worker.py)가 처리한다.
   * ▶ 앱→워커 규약(상향):
   *   (A) 폰에서 고른 파일: voice-audio 버킷 `{id}/src.{ext}`(작은 파일) 또는
   *       `{id}/part_{k}.{ext}`(큰 파일, 청크·페이싱). row.kind='doc',
   *       meta={app,from:'phone', file:{key?,ext,name,size,mime}, (청크면 chunked:true,ext,total)}.
   *   (B) 이미 케이가 보낸 문서(채팅 첨부)를 뷰어로: 업로드 없이 그 서명URL만 넘긴다.
   *       meta={app,from:'phone', source_url:<voice-docs 서명URL>, name, ext}.
   * ▶ 워커→앱 규약(하향): 결과 PDF 를 voice-docs `{id}/view.pdf` 로 올리고 7일 서명URL(inline) 을
   *   summary_json.doc={pdf_url,name,pages?} 에 기록. 실패 시 summary_json.doc={error:"..."}.
   *   앱은 poll() → docResultFrom() 로 읽어 PDF.js 로 표시. (PDF 원본이면 변환 없이 그대로 전달.) */
  // v6.9 검토 반영: 문서 요청 행 등록에도 시간 제한(30초)과 재시도(3번)를 둔다 — 조각 전송과 같은 이유
  //   (fetch 는 시간 제한이 없어 망이 멈추면 영영 안 끝남). 같은 id 재등록은 409=이미 등록=성공이라 안전하다.
  //   ⚠️ 다른 종류(채팅 등)의 _insertRow 는 그대로 둔다(시간 초과 뒤 실제로는 등록된 경우 새 id 로 다시 보내 중복될 수 있어서).
  var DOC_ROW_TIMEOUT_MS = 30000, DOC_ROW_TRIES = 3;
  function _insertRowTimed(body) {
    var ac = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var to = ac ? setTimeout(function () { try { ac.abort(); } catch (e) {} }, DOC_ROW_TIMEOUT_MS) : null;
    return fetch(CONFIG.url + '/rest/v1/' + CONFIG.table, {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key,
                 'Content-Type': 'application/json', 'Prefer': 'return=minimal' },
      body: JSON.stringify(body),
      signal: ac ? ac.signal : undefined
    }).then(function (r) {
      if (to) clearTimeout(to);
      if (r.ok || r.status === 409) return true;
      var e = voiceErr(r.status >= 500 ? 'row_server' : 'row_fail', { status: r.status }); e.retry = r.status >= 500; throw e;
    }, function () {
      if (to) clearTimeout(to);
      var e = voiceErr('row_net', {}); e.retry = true; throw e;
    });
  }
  function _insertDocRow(memo, meta) {
    var m = { app: 'voice-memo-test', from: 'phone' };
    for (var k in meta) if (meta.hasOwnProperty(k)) m[k] = meta[k];
    var body = { id: memo.id, title: memo.title || '문서', status: 'pending', kind: 'doc',
                 note: memo.note || null, client_token: memo.token, meta: m };
    function attempt(n) {
      return _insertRowTimed(body).catch(function (e) {
        if (!e.retry || n >= DOC_ROW_TRIES) throw e;
        return new Promise(function (res) { setTimeout(res, n * 2000); })
          .then(function () { return _waitOnline(60000); })
          .then(function () { return attempt(n + 1); });
      });
    }
    return attempt(1);
  }
  /* ---------- v6.9(2026-09-29, O-0097) 문서 뷰어 업로드 — 조각이 빠지지 않게 ----------
   * ▶ 사고(9/29 19:08): 56MB 한글을 두 조각(40MB+15.7MB)으로 올리는데 둘째 조각이 폰에서 끝내 안 올라갔다.
   *   옛 방식은 ① 행(kind='doc')을 '먼저' 만들고 조각을 뒤에 올렸고 ② 조각 전송이 fetch(시간 제한 없음)라
   *   앱이 화면 뒤로 가거나 망이 바뀌어 소켓이 멈추면 약속(promise)이 영영 끝나지 않았다(재시도도 안 돎).
   *   PC 워커는 이미 생긴 행의 둘째 조각을 최대 10분 기다리느라 뒤 요청까지 막혔다.
   * ▶ 고침:
   *   1) 조각을 '전부' 올리고 서버가 조각마다 받았다고 답한(2xx 또는 "이미 있음") 것을 확인한 '뒤에만' 행을 만든다.
   *      → PC 워커는 행을 보는 순간 조각이 다 있으므로 조각을 기다리며 막히는 일이 없다.
   *      (앱의 공개 키는 voice-audio 에 '올리기'만 허용되고 목록 보기는 막혀 있어, 서버 목록 대조 대신
   *       조각별 서버 응답을 장부(opts.done)에 적고 마지막에 빠진 번호가 없는지 확인한다.)
   *   2) 조각마다 XHR(진행률 %) + 멈춤 감시(45초 동안 한 바이트도 안 가면 끊고 다시) + 최대 5번 재시도
   *      (2·4·8·15초 쉬고, 인터넷이 끊겨 있으면 다시 연결될 때까지 최대 1분 기다렸다가).
   *   3) 조각은 먼저 메모리로 읽고 올린다(녹음 조각과 같은 방식 — 폰 파일 읽기 실패가 '인터넷 끊김'으로 둔갑하지 않게).
   *   4) 이어 올리기: 이미 올라간 조각 번호(opts.done)는 건너뛴다 → [다시 시도] 때 처음부터 다시 올리지 않는다.
   *   ⚠️ 워커 규약은 그대로(작은 파일 `{id}/src.{ext}`, 큰 파일 `{id}/part_{k}.{ext}` + meta.chunked/total) — PC 수정 불필요.
   *   ⚠️ 페이싱(PC가 받아 간 만큼만 앞서 올리기)은 문서 뷰어에서 뺐다: 행이 없으면 PC가 받아 가지 않으므로.
   *      서버에는 한때 파일 크기만큼 조각이 쌓인다(5GB 한도·Pro 요금제 안). */
  var DOC_STALL_MS = 45000;                          // 45초 동안 한 바이트도 안 올라가면 끊긴 것으로 보고 다시 올림
  var DOC_PART_TRIES = 5;                            // 조각 하나당 최대 시도 횟수
  var DOC_RETRY_WAIT = [2000, 4000, 8000, 15000];    // 재시도 사이 쉬는 시간
  var DOC_NO_RETRY = { too_big: 1, too_big_server: 1, bad_key: 1, auth: 1, unreadable: 1, cancelled: 1 };

  // 한 조각 POST(XHR). 성공·중복=key. ctl.cancelled 면 즉시 중단. onBytes(보낸 바이트).
  function _docXhrPost(key, body, onBytes, ctl, info) {
    var size = (body && (body.byteLength || body.size)) || 0;
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest(), lastTick = Date.now(), done = false, stalled = false, timer = null;
      function onVis() { if (!document.hidden) lastTick = Date.now(); }   // 화면 복귀 직후 오판 방지(유예)
      function finish(err) {
        if (done) return; done = true;
        if (timer) clearInterval(timer);
        try { document.removeEventListener('visibilitychange', onVis); } catch (x) {}
        if (ctl && ctl.xhr === xhr) ctl.xhr = null;
        if (err) reject(err); else resolve(key);
      }
      if (ctl) ctl.xhr = xhr;
      try { document.addEventListener('visibilitychange', onVis); } catch (x) {}
      xhr.open('POST', CONFIG.url + '/storage/v1/object/' + CONFIG.bucket + '/' + key, true);
      xhr.setRequestHeader('apikey', CONFIG.key);
      xhr.setRequestHeader('Authorization', 'Bearer ' + CONFIG.key);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      if (xhr.upload) xhr.upload.onprogress = function (ev) { lastTick = Date.now(); if (onBytes) onBytes(ev.loaded || 0); };
      xhr.onload = function () {
        if ((xhr.status >= 200 && xhr.status < 300) || isDuplicateStorage(xhr.status, xhr.responseText)) {
          if (onBytes) onBytes(size); return finish(null);
        }
        var c = classifyStorageFail(xhr.status, xhr.responseText);
        finish(voiceErr(c.reason, { name: info.name, size: info.size, status: xhr.status, code: c.code }));
      };
      xhr.onerror = function () { finish(voiceErr('network', info)); };
      xhr.onabort = function () { finish(voiceErr((ctl && ctl.cancelled) ? 'cancelled' : (stalled ? 'stalled' : 'network'), info)); };
      timer = setInterval(function () {
        if (ctl && ctl.cancelled) { try { xhr.abort(); } catch (x) {} return; }
        if (Date.now() - lastTick > DOC_STALL_MS) { stalled = true; try { xhr.abort(); } catch (x) {} }
      }, 2000);
      try { xhr.send(body); } catch (x) { finish(voiceErr('unreadable', info)); }
    });
  }
  function _waitOnline(maxMs) {
    if (typeof navigator === 'undefined' || navigator.onLine !== false) return Promise.resolve();
    return new Promise(function (res) {
      var t = setTimeout(done, maxMs);
      function done() { clearTimeout(t); global.removeEventListener('online', done); res(); }
      global.addEventListener('online', done);
    });
  }
  // 조각 하나: 메모리로 읽기 → 올리기(재시도). onRetry(시도번호, 오류) 선택.
  //   shouldSkip(선택, v9.7x 녹음 조각용): 다시 올리기 직전에 부르는 함수. true 로 풀리면 「서버가 이미 받았음」으로 보고 다시 올리지 않는다.
  //     (문서 뷰어·편집 열기는 넘기지 않으므로 예전과 똑같이 움직인다.) 확인 자체가 실패하면 평소처럼 다시 올린다.
  function _uploadDocPart(key, blob, info, onBytes, ctl, onRetry, shouldSkip) {
    return readAllBytes(blob, info).then(function (buf) {
      function attempt(n) {
        if (ctl && ctl.cancelled) return Promise.reject(voiceErr('cancelled', info));
        return _docXhrPost(key, buf, onBytes, ctl, info).catch(function (e) {
          if ((e && DOC_NO_RETRY[e.reason]) || n >= DOC_PART_TRIES) throw e;
          if (onRetry) { try { onRetry(n, e); } catch (x) {} }
          if (onBytes) onBytes(0);
          var wait = DOC_RETRY_WAIT[Math.min(n - 1, DOC_RETRY_WAIT.length - 1)];
          return new Promise(function (res) { setTimeout(res, wait); })
            .then(function () { return _waitOnline(60000); })
            .then(function () {
              if (!shouldSkip) return attempt(n + 1);
              return Promise.resolve().then(shouldSkip).then(function (skip) { return skip ? key : attempt(n + 1); },
                                                              function () { return attempt(n + 1); });
            });
        });
      }
      return attempt(1);
    });
  }
  // (A) 폰에서 고른 문서 1개 업로드 + kind='doc' 행.
  //   onProgress('upload', 끝난조각수, 전체조각수) — 옛 호출 호환.
  //   opts(선택, v6.9):
  //     done      : { k: true } 이미 서버가 받았다고 답한 조각 번호(이어 올리기 장부) — 건너뜀
  //     onPartOk  : function(k, total) 조각 k 확인됨(장부 저장용)
  //     onBytes   : function(보낸바이트, 전체바이트) 진행률
  //     onRetry   : function(k, 시도번호, 오류) 다시 올리는 중 안내
  //     onRowSent : function() 행 등록까지 끝남
  //     ctl       : { cancelled:false } 밖에서 cancelled=true 로 바꾸면 올리던 것을 멈춤
  //   반환: { total, chunked }
  function sendDoc(memo, file, onProgress, opts) {
    opts = opts || {};
    if (((file && file.size) || 0) > MAX_UPLOAD_BYTES) return Promise.reject(tooBigErr(file));   // v6.6
    var ext = extForFile(file, 'file');
    var size = file.size || 0;
    var fileMeta = { ext: ext, name: file.name || ('doc.' + ext), size: size, mime: file.type || '' };
    var chunked = size > CHUNK_SIZE;
    var total = chunked ? Math.max(1, Math.ceil(size / CHUNK_SIZE)) : 1;
    var done = opts.done || {};
    var ctl = opts.ctl || { cancelled: false };
    function keyOf(k) { return chunked ? (memo.id + '/part_' + k + '.' + ext) : (memo.id + '/src.' + ext); }
    function bytesDone() {
      var s = 0;
      for (var i = 0; i < total; i++) if (done[i]) s += Math.min(size, (i + 1) * CHUNK_SIZE) - i * CHUNK_SIZE;
      return s;
    }
    var k = 0;
    function step() {
      if (ctl.cancelled) return Promise.reject(voiceErr('cancelled', {}));
      if (k >= total) return Promise.resolve();
      if (done[k]) { k++; return step(); }                                    // 이미 올라간 조각은 건너뜀
      var start = k * CHUNK_SIZE, end = Math.min(size, (k + 1) * CHUNK_SIZE);
      var base = bytesDone();
      var info = { name: fileMeta.name + (chunked ? ' (조각 ' + (k + 1) + '/' + total + ')' : ''), size: end - start };
      var kk = k;
      return _uploadDocPart(keyOf(kk), file.slice(start, end), info, function (sent) {
        if (opts.onBytes) opts.onBytes(Math.min(size, base + sent), size);
      }, ctl, function (n, e) { if (opts.onRetry) opts.onRetry(kk, n, e); }).then(function () {
        done[kk] = true;
        if (opts.onPartOk) { try { opts.onPartOk(kk, total); } catch (x) {} }
        if (onProgress) onProgress('upload', kk + 1, total);
        k++;
        return step();
      });
    }
    return step().then(function () {
      // 마지막 확인: 모든 조각을 서버가 받았다고 답했는지(장부에 빠진 번호 없음) — 하나라도 없으면 행을 만들지 않는다.
      for (var i = 0; i < total; i++) if (!done[i]) throw voiceErr('parts_missing', { name: fileMeta.name });
      if (ctl.cancelled) throw voiceErr('cancelled', {});
      if (!chunked) fileMeta.key = keyOf(0);
      var meta = chunked ? { file: fileMeta, chunked: true, ext: ext, total: total } : { file: fileMeta };
      return _insertDocRow(memo, meta);                                      // 409(이미 등록)=성공
    }).then(function () {
      if (opts.onRowSent) { try { opts.onRowSent(); } catch (x) {} }
      return { total: total, chunked: chunked };
    });
  }
  // (B) 이미 우편함(voice-docs)에 있는 문서(케이가 보낸 첨부)를 업로드 없이 변환 요청.
  function convertDoc(memo, sourceUrl, name, ext) {
    return _insertDocRow(memo, { source_url: sourceUrl, name: name || '문서', ext: (ext || '').toLowerCase() });
  }
  // poll() 결과에서 문서 변환 결과를 정규화. {pdf_url, name, pages, error} 또는 null.
  function docResultFrom(res) {
    var d = res && res.summary_json && res.summary_json.doc;
    if (!d) return null;
    return { pdf_url: d.pdf_url || null, name: d.name || '', pages: d.pages || 0, error: d.error || null, media: d.media || null };   // v9.30 media = PPT 영상·발표자 노트(PC 변환기가 영상·노트가 있을 때만 적음)
  }

  /* ---------- 케이 답장의 첨부(케이 → 대표님, 하향) ----------
   * ▶ 워커→앱 규약(하향): 케이(chat_responder/워커)가 산출물을 voice-docs 버킷에 올리고
   *   7일 서명URL 을 만든 뒤, 채팅 답장 행에 아래 중 하나로 기록하면 앱이 첨부로 렌더링한다.
   *     (1) summary_json.attachments = [{ name, url, mime, size, kind }]   ← 권장(여러 개·임의 형식)
   *     (2) 기존 top-level 필드 pdf_url / docx_url / pptx_url               ← 기존 문서 생성기 그대로 호환
   *   앱은 poll() 결과에서 이 둘을 모두 읽어 말풍선 아래 파일 칩으로 보여주고,
   *   탭하면 서명URL 을 연다(문서는 다운로드, PDF/이미지는 열람). 물리적 한계: 서명URL 7일 만료.
   * 아래 헬퍼는 poll() 결과 한 건에서 첨부 목록을 정규화한다. */
  function attachmentsFrom(res) {
    var out = [];
    var sj = res && res.summary_json;
    if (sj && sj.attachments && sj.attachments.length) {
      sj.attachments.forEach(function (a) {
        if (a && a.url) out.push({ name: a.name || '파일', url: a.url, mime: a.mime || '', size: a.size || 0, kind: a.kind || '',
                                   pc_path: a.pc_path || null });   // O-0171: PC에서 온 파일이면 그 경로(편집 때 PC 원본을 바로 연다)
      });
    }
    // 기존 문서 생성 필드도 첨부로 흡수(있을 때만)
    [['pdf_url', 'PDF', 'application/pdf'], ['docx_url', 'Word 문서', ''], ['pptx_url', 'PPT', '']].forEach(function (d) {
      var u = res && res[d[0]];
      if (u && !out.some(function (x) { return x.url === u; })) out.push({ name: d[1], url: u, mime: d[2], size: 0, kind: 'document' });
    });
    // v9.32: 영수증 «맞나요?» 확인 말풍선 — PC 가 summary_json.scanack 에 남긴 값(v=1, items 10개 이하)을 «scanack» 칩으로 넘긴다. 앱이 그리는 방법은 app.js scanackChip.
    var sa = sj && sj.scanack;
    if (sa && typeof sa === 'object' && sa.v === 1 && Array.isArray(sa.items) && sa.items.length && sa.items.length <= 10)
      out.push({ name: '영수증 확인', url: '', mime: '', size: 0, kind: 'scanack', scanack: sa });
    // (O-0217) 케이 답의 길 안내 — PC 응답기가 [[NAV: 목적지 | 수단]] 표식을 summary_json.nav 로 바꿔 둔다.
    //   첨부 칩 줄에 「길찾기」 칩으로 붙인다(새 카드·새 화면 없이 기존 첨부 자리 재사용). url 이 없으므로 다운로드·뷰어 대상이 아니다.
    var nv = sj && sj.nav;
    (Array.isArray(nv) ? nv : (nv ? [nv] : [])).slice(0, 3).forEach(function (n) {
      var dest = n && String(n.dest || '').trim();
      if (!dest) return;
      var lat = +n.lat, lng = +n.lng;
      var hasXY = isFinite(lat) && isFinite(lng) && lat > 31 && lat < 45 && lng > 122 && lng < 133;   // 국내 범위만(엉뚱한 좌표 차단)
      out.push({ name: (n.name || dest) + ' 길찾기', url: '', mime: '', size: 0, kind: 'nav',
                 nav: { dest: dest.slice(0, 60), mode: /^(walk|car|public)$/.test(n.mode || '') ? n.mode : 'public',
                        name: String(n.name || dest).slice(0, 60), addr: String(n.addr || '').slice(0, 80),
                        lat: hasXY ? lat : null, lng: hasXY ? lng : null } });
    });
    return out;
  }

  /* ---------- 사무소 정보발송(케이가 먼저 보낸 방송) 되읽기 ----------
   * 케이(PC)가 notify_app.py 로 넣은 kind='chat', meta.thread='office_broadcast' 행들을
   * 전용 RPC(list_office_pushes)로 되읽는다. 이 RPC 는 broadcast 행의 필요한 필드만
   * (id, content_md, summary_json, ts) 시간순으로 돌려준다 — voice_memos 전체를 열지 않으므로
   * 다른 채팅·음성·건강 데이터는 새지 않는다. (v9.3 까지는 암호 없이 읽혔다 → v9.4(O-0353)부터 연동 암호 필요 — 아래 listOfficePushes)
   *   since : ISO 문자열(그 시각 '이후'에 처리된 방송만). 반환: [{id, content_md, summary_json, ts}] */
  // v7.7(O-0134): 되읽기 조회 하드 타임아웃 — 폰이 뒤로 가 있는 사이(화면 꺼짐·WiFi↔LTE 전환) 소켓이 멈추면
  //   fetch 가 영영 끝나지 않아 앱의 officeLoading/syncLoading 이 true 로 굳고, 그 뒤로는 방송·대화를
  //   다시 받지 않았다(「앱을 껐다 켜야만 보인다」의 한 원인). poll() 과 같은 방식으로 15초에 강제 종료.
  function fetchT(url, opt, ms) {
    var ac = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var to = ac ? setTimeout(function () { try { ac.abort(); } catch (e) {} }, ms || 15000) : null;
    if (ac) opt.signal = ac.signal;
    return fetch(url, opt).then(function (r) { if (to) clearTimeout(to); return r; },
                                function (e) { if (to) clearTimeout(to); throw e; });
  }
  /* v9.4(O-0353) 알림·보고 목록 잠금 — 연동 암호를 아는 기기만 읽는다.
   *   새 경로 list_office_pushes_v2(p_since, p_pass): 다른 조회(list_chat_history·get_chat_read·health_list)와 같은 암호 확인
   *     (_sync_pass_ok) · 같은 실패 동작(BAD_PASSCODE → err.badpass).
   *   · 연동 암호가 없는 기기는 서버를 부르지 않는다(err.nopass) — 앱이 「연동 암호를 넣으면 보입니다」 안내를 보인다.
   *   · 새 경로가 서버에 아직 없으면(404 = 1단계 SQL 적용 전) 옛 경로 list_office_pushes(p_since)로 물러난다 → 앱이 먼저 나가도 안 깨진다.
   *     없다고 안 뒤 10분 동안은 옛 경로로 바로 가고(되풀이해 묻지 않음), 옛 경로가 막혀 있으면(2단계 뒤 401·403·404) 다음엔 새 경로부터 다시 본다.
   *   반환: [{id, content_md, summary_json, ts}] (옛 경로와 같은 모양) */
  var _pushV2MissingAt = 0;
  function _pushRpc(name, body) {
    return fetchT(CONFIG.url + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  }
  function listOfficePushes(since, pass) {
    if (!pass) { var n = new Error('NO_PASS'); n.nopass = true; return Promise.reject(n); }
    function oldWay() {
      return _pushRpc('list_office_pushes', { p_since: since || null }).then(function (r) {
        if (r.status === 401 || r.status === 403 || r.status === 404) _pushV2MissingAt = 0;
        if (!r.ok) throw new Error('방송 조회 실패(HTTP ' + r.status + ')');
        return r.json();
      });
    }
    var p = (_pushV2MissingAt && Date.now() - _pushV2MissingAt < 600000) ? oldWay()
      : _pushRpc('list_office_pushes_v2', { p_since: since || null, p_pass: pass }).then(function (r) {
          if (r.status === 404) { _pushV2MissingAt = Date.now(); return oldWay(); }   // 서버 SQL(1단계) 적용 전
          _pushV2MissingAt = 0;
          if (r.status === 400 || r.status === 401 || r.status === 403) {
            var e = new Error('BAD_PASSCODE'); e.badpass = true; throw e;             // 암호 불일치(또는 미설정)
          }
          if (!r.ok) throw new Error('방송 조회 실패(HTTP ' + r.status + ')');
          return r.json();
        });
    return p.then(function (arr) { return Array.isArray(arr) ? arr : []; });
  }

  /* ---------- PC↔폰 채팅 동기화(1단계) 되읽기 ----------
   * 이 사용자의 채팅 대화 줄(kind='chat')을 시간순으로 되읽는다. 전용 RPC(list_chat_history)가
   * 필요한 칸만(id, note=질문, content_md=답, summary_json=첨부, ts) 돌려준다 —
   * transcript/client_token 등 개인·보안 필드는 서버에서 제외한다.
   *   since : ISO 문자열(그 시각 '이후'에 처리된 대화만).  pass : 연동 암호(서버 대조).
   *   반환: [{id, note, content_md, summary_json, ts}]
   * 암호가 틀리면 서버가 예외(BAD_PASSCODE)→여기서 err.badpass=true 로 표시해 앱이 재입력하게 한다. */
  function listChatHistory(since, pass) {
    return fetchT(CONFIG.url + '/rest/v1/rpc/list_chat_history', {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_since: since || null, p_pass: pass || '' })
    }).then(function (r) {
      if (r.status === 400 || r.status === 401 || r.status === 403) {
        var e = new Error('BAD_PASSCODE'); e.badpass = true; throw e;   // 암호 불일치(또는 미설정)
      }
      if (!r.ok) throw new Error('대화 동기화 조회 실패(HTTP ' + r.status + ')');
      return r.json();
    }).then(function (arr) { return Array.isArray(arr) ? arr : []; });
  }

  /* ---------- v7.0(O-0102) 채팅 「개수 상한 없애기」: 대화+방송 한 쪽씩 되읽기 ----------
   * 전용 RPC(list_chat_page)가 대화 줄(src='chat')과 케이 방송(src='push')을 한 시간표로 합쳐
   *   최신부터 limit 건씩 돌려준다(숨김 행 제외). 커서(beforeTs + beforeId)보다 옛것만 → 끝까지 넘길 수 있다.
   *   ⚠️ beforeTs 는 서버가 준 ts 문자열을 그대로 넘긴다(Date 로 바꾸면 마이크로초가 잘려 경계 행이 샌다).
   * 🔒 연동 암호 게이트(list_chat_history 와 동일): 불일치면 err.badpass.
   *   RPC 가 아직 서버에 없으면(404) err.missing=true → 앱이 예전 방식(최신 300/1000)으로 자동 폴백.
   *   반환: [{src, id, note, content_md, summary_json, ts}] (최신→옛 순) */
  function listChatPage(beforeTs, beforeId, limit, pass) {
    return fetch(CONFIG.url + '/rest/v1/rpc/list_chat_page', {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_before_ts: beforeTs || null, p_before_id: beforeId || null, p_limit: limit || 150, p_pass: pass || '' })
    }).then(function (r) {
      if (r.status === 404) { var m = new Error('PAGE_RPC_MISSING'); m.missing = true; throw m; }   // 서버 SQL 미적용
      if (r.status === 400 || r.status === 401 || r.status === 403) {
        var e = new Error('BAD_PASSCODE'); e.badpass = true; throw e;   // 암호 불일치(또는 미설정)
      }
      if (!r.ok) throw new Error('이전 대화 조회 실패(HTTP ' + r.status + ')');
      return r.json();
    }).then(function (arr) { return Array.isArray(arr) ? arr : []; });
  }

  /* ---------- 회의 요약 탭(v5.2): 서버의 done 녹음/영상 요약본 목록 ----------
   * 전용 RPC(list_recent_memos)가 done 인 audio/video 행만, 요약 열람에 필요한 칸
   *   (id, kind, title, created_at, summary_json, content_md, transcript)만 최근순으로 돌려준다.
   *   client_token·audio_path 등 보안 필드와 타 kind(채팅·사진·공유함 등 개인정보)는 서버에서 제외.
   * 재설치로 로컬 히스토리가 비어도 이 탭은 서버를 직접 보여주므로 항상 최신. 읽기 전용.
   * 🔒 연동 암호 게이트(채팅·공유함과 동일): pass 를 함께 넘긴다. 암호 불일치/미설정이면 서버가
   *   BAD_PASSCODE → 여기서 err.badpass=true 로 표시해 앱이 암호 입력창을 띄우게 한다(민감정보 보호).
   *   반환: [{id, kind, title, created_at, summary_json, content_md, transcript}]. */
  function listRecentMemos(limit, pass) {
    return fetch(CONFIG.url + '/rest/v1/rpc/list_recent_memos', {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_limit: limit || 100, p_pass: pass || '' })
    }).then(function (r) {
      if (r.status === 400 || r.status === 401 || r.status === 403) {
        var e = new Error('BAD_PASSCODE'); e.badpass = true; throw e;   // 암호 불일치(또는 미설정)
      }
      if (!r.ok) throw new Error('회의록 목록 조회 실패(HTTP ' + r.status + ')');
      return r.json();
    }).then(function (arr) { return Array.isArray(arr) ? arr : []; });
  }

  /* ---------- 작업 현황(v5.8): PC 지시 대장의 서버 사본(office_orders) ----------
   * 원본은 PC 파일(office-orders\orders.json)이고, orders_log.py 가 쓸 때마다 서버 표로 사본을 올린다.
   * 조회는 연동 암호 게이트 RPC 2개(채팅·회의 요약과 동일 패턴 — 불일치면 err.badpass):
   *   listOfficeOrders(limit, pass)         → 「작업 현황」 화면(미완료 먼저, 그다음 최근 끝난 것)
   *   listOfficeOrdersBySource(ids, pass)   → 채팅 말풍선 아래 「작업 카드」(내 메시지 행 id → 대장 항목)
   * 반환 행: {id(O-0012), seq, channel, summary, source_id, status, result, model, job_seq, job_status,
   *           received_at, updated_at, closed_at} */
  function _ordersRpc(name, body, what) {
    return fetch(CONFIG.url + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) {
      if (r.status === 400 || r.status === 401 || r.status === 403) { var e = new Error('BAD_PASSCODE'); e.badpass = true; throw e; }
      if (!r.ok) throw new Error(what + ' 조회 실패(HTTP ' + r.status + ')');
      return r.json();
    }).then(function (arr) { return Array.isArray(arr) ? arr : []; });
  }
  /* (O-0129) 홈 「오늘 한눈에」: PC 가 만든 오늘 요약(home_digest) 한 줄 — 연동 암호 게이트 RPC get_home_digest.
   *   반환 {date:'YYYY-MM-DD', generated_at, cal_ok, mail_ok, events:[{start,end,all_day,title,place}], mails:[{from,subject,why,received_at}]}
   *   서버에 RPC 가 아직 없으면(SQL 미적용) err.notready=true → 카드는 일정·메일 칸을 숨기고 「챙길 일」만 보인다. */
  function getHomeDigest(pass) {
    return fetch(CONFIG.url + '/rest/v1/rpc/get_home_digest', {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_pass: pass || '' })
    }).then(function (r) {
      if (r.status === 404) { var n = new Error('NOT_READY'); n.notready = true; throw n; }
      if (r.status === 400 || r.status === 401 || r.status === 403) { var e = new Error('BAD_PASSCODE'); e.badpass = true; throw e; }
      if (!r.ok) throw new Error('오늘 요약 조회 실패(HTTP ' + r.status + ')');
      return r.json();
    }).then(function (d) { return (d && typeof d === 'object' && !Array.isArray(d)) ? d : null; });
  }
  /* v8.4(O-0162) 채팅 머리줄 「PC 케이 상태 점」 — PC 채팅 응답기가 60초마다 남기는 하트비트(k_status)를
   *   연동 암호 게이트 RPC 로 읽는다(공개 키로 표 직접 접근 불가). 서버 함수가 없으면(404) notready → 점을 숨긴다.
   *   15초 시간 제한(poll 과 같은 이유 — 굳은 요청이 다음 확인을 막지 않게). */
  function getKStatus(pass) {
    var ac = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var to = ac ? setTimeout(function () { try { ac.abort(); } catch (e) {} }, 15000) : null;
    return fetch(CONFIG.url + '/rest/v1/rpc/get_k_status', {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_pass: pass || '' }),
      signal: ac ? ac.signal : undefined
    }).then(function (r) {
      if (to) clearTimeout(to);
      if (r.status === 404) { var n = new Error('NOT_READY'); n.notready = true; throw n; }
      if (r.status === 400 || r.status === 401 || r.status === 403) { var e = new Error('BAD_PASSCODE'); e.badpass = true; throw e; }
      if (!r.ok) throw new Error('PC 상태 조회 실패(HTTP ' + r.status + ')');
      return r.json();
    }, function (e) { if (to) clearTimeout(to); throw e; })
      .then(function (d) { return (d && typeof d === 'object' && !Array.isArray(d)) ? d : null; });
  }
  /* O-0755(v9.75) 「PC 상태」 — 이 PC의 CPU·메모리·바쁜 프로그램과 「다시 시작」 요청(클로드 앱 / PC 전체).
   *   getPcStatus(pass, watch)                       → {server_now, seen_at, updated_at, payload, cmd}  (watch=true 면 서버가 「보는 중」 30초를 갱신)
   *   pcPowerRequest(pass, kind, force, client)      → {ok:true,id,expires_at} | {ok:false,code,retry_s}   (code: BUSY|TOO_SOON|LIMIT|DISABLED|BAD_KIND — 재시작 암호는 없다)
   *   pcPowerCancel(pass, id)                        → {ok:true} | {ok:false,code}
   *   🔒 연동 암호 게이트(틀리면 err.badpass). 서버 SQL 미적용(404)이면 err.notready → 화면은 「서버 준비 중입니다」.
   *   읽기 15초·요청 20초 시간 제한 — 굳은 요청이 다음 확인을 막지 않게(같은 이유로 getKStatus 와 같은 방식). 재시작 요청은 자동으로 다시 보내지 않는다(한 번 눌렀으면 한 번만). */
  function _pcRpc(name, body, timeoutMs, label) {
    var ac = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var to = ac ? setTimeout(function () { try { ac.abort(); } catch (e) {} }, timeoutMs) : null;
    return fetch(CONFIG.url + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ac ? ac.signal : undefined
    }).then(function (r) {
      if (to) clearTimeout(to);
      if (r.status === 404) { var n = new Error('NOT_READY'); n.notready = true; throw n; }
      if (r.status === 400 || r.status === 401 || r.status === 403) { var e = new Error('BAD_PASSCODE'); e.badpass = true; throw e; }
      if (!r.ok) throw new Error(label + ' 실패(HTTP ' + r.status + ')');
      return r.json();
    }, function (e) { if (to) clearTimeout(to); throw e; })
      .then(function (d) { return (d && typeof d === 'object' && !Array.isArray(d)) ? d : null; });
  }
  /* v9.76 「업무 앱」 목록 — 서버 한 줄(분류·카드·규정 도우미 칸). 🔒 연동 암호 게이트(틀리면 err.badpass), 서버 칸이 없으면 err.notready, 아직 올라온 목록이 없으면 null. 8초 시간 제한. */
  function getHubApps(pass) { return _pcRpc('get_hub_apps', { p_pass: pass || '' }, 8000, '업무 앱 목록'); }
  function getPcStatus(pass, watch) { return _pcRpc('get_pc_status', { p_pass: pass || '', p_watch: !!watch }, 15000, 'PC 상태 조회'); }
  function pcPowerRequest(pass, kind, force, client) {
    return _pcRpc('pc_power_request', { p_pass: pass || '', p_kind: String(kind || ''), p_force: !!force, p_client: String(client || 'app') }, 20000, 'PC 다시 시작 요청');
  }
  function pcPowerCancel(pass, id) { return _pcRpc('pc_power_cancel', { p_pass: pass || '', p_id: String(id || '') }, 15000, 'PC 다시 시작 취소'); }
  /* (O-0201) 읽음 기준 기기 간 공유 — 「어디까지 읽었나」를 서버 한 줄(k_read_state)에 두고 폰·PC가 함께 쓴다.
   *   getChatRead(pass)            → {seen_upto, updated_at, via, server_now}   (아직 아무도 안 올렸으면 seen_upto = null)
   *   markChatRead(upto, pass, via) → 같은 모양(서버가 받아들인 뒤의 값). upto = 서버가 메시지에 매긴 시각(ISO).
   *     서버가 「지금 값보다 클 때만」 바꾸고 「서버 지금」을 넘지 못하게 깎는다 → 뒤로 가지 않고, 기기 시계와 무관.
   *   🔒 연동 암호 게이트(틀리면 err.badpass). 서버 SQL 미적용(404)이면 err.notready → 앱은 예전처럼 기기별 기준으로 동작.
   *   8초 시간 제한 — 굳은 요청이 다음 확인을 막지 않게(fetchT). */
  function _readRpc(name, body) {
    return fetchT(CONFIG.url + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }, 8000).then(function (r) {
      if (r.status === 404) { var n = new Error('NOT_READY'); n.notready = true; throw n; }
      if (r.status === 400 || r.status === 401 || r.status === 403) { var e = new Error('BAD_PASSCODE'); e.badpass = true; throw e; }
      if (!r.ok) throw new Error('읽음 기준 동기화 실패(HTTP ' + r.status + ')');
      return r.json();
    }).then(function (d) { return (d && typeof d === 'object' && !Array.isArray(d)) ? d : null; });
  }
  function getChatRead(pass) { return _readRpc('get_chat_read', { p_pass: pass || '' }); }
  function markChatRead(upto, pass, via) { return _readRpc('mark_chat_read', { p_upto: upto || null, p_pass: pass || '', p_via: via || '' }); }
  /* (O-0487) 케이 옷 기기 간 맞추기 — 「지금 입은 옷」을 서버 한 줄(k_outfit_state)에 두고 폰·PC판이 함께 쓴다.
   *   getKOutfit(pass)                → {outfit: {id, changed_at, via} | null, server_now}   (아직 아무도 안 올렸으면 outfit = null)
   *   setKOutfit(id, pass, via, ageMs) → {outfit, accepted, reason, server_now}. ageMs = 고른 뒤 지난 시간(정수 ms).
   *     서버가 「서버 지금 − ageMs」를 고른 때로 삼아, 지금 값보다 늦을 때만 바꾼다 → 나중 것이 이기고, 기기 시계와 무관.
   *   🔒 연동 암호 게이트. 답을 번역하는 법(읽음 기준 쪽과 달리 오류 본문을 본다 — 400 을 「암호 틀림」으로 뭉뚱그리지 않는다):
   *     · 404 또는 PGRST202(그 함수가 서버에 없음 = SQL 미적용 · 되돌림) → err.notready → 앱은 예전처럼 기기 저장만
   *     · 28000 / BAD_PASSCODE → err.badpass      · 그 밖(400 · 5xx · 끊김) → 그냥 실패(다음에 다시)
   *   8초 시간 제한(fetchT). */
  function _outfitRpc(name, body) {
    return fetchT(CONFIG.url + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }, 8000).then(function (r) {
      if (r.ok) return r.json();
      return r.json().then(function (j) { return j; }, function () { return null; }).then(function (j) {
        var code = (j && j.code) ? String(j.code) : '', msg = (j && j.message) ? String(j.message) : '', e;
        if (code === '28000' || /BAD_PASSCODE/.test(msg)) { e = new Error('BAD_PASSCODE'); e.badpass = true; }
        else if (r.status === 404 || code === 'PGRST202') { e = new Error('NOT_READY'); e.notready = true; }
        else e = new Error('옷 맞추기 실패(HTTP ' + r.status + ')');
        throw e;
      });
    }).then(function (d) { return (d && typeof d === 'object' && !Array.isArray(d)) ? d : null; });
  }
  function getKOutfit(pass) { return _outfitRpc('get_k_outfit', { p_pass: pass || '' }); }
  function setKOutfit(id, pass, via, ageMs) {
    var age = Math.round(Number(ageMs) || 0); if (!(age > 0)) age = 0;
    return _outfitRpc('set_k_outfit', { p_outfit: String(id || ''), p_pass: pass || '', p_via: via || '', p_age_ms: age });
  }
  /* (O-0616) 케이 옷 매일 자동 바꾸기 스위치(모든 기기 공유) — setKAuto(on, pass, via) → {auto, auto_at, server_now}. 읽기는 getKOutfit 답의 auto·auto_at.
   *   서버에 함수가 없으면(SQL 미적용) err.notready, 암호가 틀리면 err.badpass (_outfitRpc 와 같은 번역). */
  function setKAuto(on, pass, via) { return _outfitRpc('set_k_auto', { p_on: !!on, p_pass: pass || '', p_via: via || '' }); }
  function listOfficeOrders(limit, pass) {
    return _ordersRpc('list_office_orders', { p_limit: limit || 60, p_pass: pass || '' }, '작업 현황');
  }
  function listOfficeOrdersBySource(ids, pass) {
    ids = (ids || []).filter(function (x) { return !!x; }).slice(0, 100);
    if (!ids.length) return Promise.resolve([]);
    return _ordersRpc('list_office_orders_by_source', { p_ids: ids, p_pass: pass || '' }, '작업 카드');
  }
  /* v5.9 작업 현황 「지우기」 = 숨김(서버 hidden_at 표시만, 행·PC 대장 원본은 그대로 → 되살리기 가능).
   *   hideOfficeOrders(ids, pass)  → 숨긴 건수. 서버가 끝난 상태(완료·취소·실패·보류)만 받아준다.
   *   restoreOfficeOrders(pass)    → 숨긴 것 전부 되살린 건수.
   *   서버에 RPC 가 아직 없으면(SQL 미적용) err.notready=true. 암호 불일치면 err.badpass=true. */
  function _ordersWriteRpc(body) {
    return fetch(CONFIG.url + '/rest/v1/rpc/hide_office_orders', {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) {
      if (r.status === 404) { var n = new Error('NOT_READY'); n.notready = true; throw n; }   // 함수 없음(SQL 미적용)
      if (r.status === 400 || r.status === 401 || r.status === 403) { var e = new Error('BAD_PASSCODE'); e.badpass = true; throw e; }
      if (!r.ok) throw new Error('작업 현황 정리 실패(HTTP ' + r.status + ')');
      return r.json();
    }).then(function (n) { return (typeof n === 'number') ? n : (parseInt(n, 10) || 0); });
  }
  function hideOfficeOrders(ids, pass) {
    ids = (ids || []).filter(function (x) { return !!x; }).slice(0, 200);
    if (!ids.length) return Promise.resolve(0);
    return _ordersWriteRpc({ p_ids: ids, p_pass: pass || '', p_hide: true });
  }
  function restoreOfficeOrders(pass) {
    return _ordersWriteRpc({ p_ids: null, p_pass: pass || '', p_hide: false });
  }

  /* 회의 요약 항목 이름 변경(v5.3): 서버 title 만 바꾼다(PC 원본 .md·collect.py 무관).
   *   연동 암호 게이트(불일치/미설정이면 badpass). 반환: true(수정 1건) / false(대상 없음).
   *   ⚠️ 삭제는 별도 함수가 아니라 기존 hideMemo(소프트삭제) 재사용 — list_recent_memos 가 숨김 제외. */
  function renameMemo(id, title, pass) {
    if (!id) return Promise.resolve(false);
    return fetch(CONFIG.url + '/rest/v1/rpc/rename_memo', {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_id: id, p_title: title || '', p_pass: pass || '' })
    }).then(function (r) {
      if (r.status === 400 || r.status === 401 || r.status === 403) { var e = new Error('BAD_PASSCODE'); e.badpass = true; throw e; }
      if (!r.ok) throw new Error('이름 변경 실패(HTTP ' + r.status + ')');
      return r.json();
    }).then(function (n) { return (typeof n === 'number') ? n > 0 : !!n; });   // 수정 행 수>0 → true
  }

  /* ---------- 💡 아이디어 수첩(v5.5, 2026-09-24) ----------
   * 음성 아이디어: 기존 안전 업로드 send(memo, blob) 를 그대로 쓰되 memo.kind='idea' 로 보낸다
   *   (원본 idbPut 선영속 → 업로드 → 행 INSERT, 폰 원본 삭제는 PC 정리(done) 확인 뒤 — v5.1 규약 동일).
   * 글 아이디어: 파일 없이 kind='idea' 행만(note=글). 서버 PC 워커(idea_worker.py)가 활용 제안서를 만든다.
   * 조회·결정은 연동 암호 게이트 RPC(list_ideas / set_idea_decision). 삭제는 기존 hideMemo 재사용. */
  function sendIdeaText(memo) {
    return _insertRow({
      id: memo.id, title: '아이디어', status: 'pending', kind: 'idea',
      note: memo.note || '', client_token: memo.token,
      meta: { app: 'voice-memo-test', from: 'phone', input: 'text' }
    });
  }
  function listIdeas(limit, pass) {
    return fetch(CONFIG.url + '/rest/v1/rpc/list_ideas', {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_limit: limit || 100, p_pass: pass || '' })
    }).then(function (r) {
      if (r.status === 400 || r.status === 401 || r.status === 403) { var e = new Error('BAD_PASSCODE'); e.badpass = true; throw e; }
      if (!r.ok) throw new Error('아이디어 목록 조회 실패(HTTP ' + r.status + ')');
      return r.json();
    }).then(function (arr) { return Array.isArray(arr) ? arr : []; });
  }
  // decision: 'go' | 'hold' | 'none', choice: 진행할 활용 방향 번호(0부터, go 일 때만 의미). 반환 true=저장됨
  function setIdeaDecision(id, decision, choice, pass) {
    if (!id) return Promise.resolve(false);
    return fetch(CONFIG.url + '/rest/v1/rpc/set_idea_decision', {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_id: id, p_decision: decision || 'none', p_choice: (choice == null ? null : choice), p_pass: pass || '' })
    }).then(function (r) {
      if (r.status === 400 || r.status === 401 || r.status === 403) { var e = new Error('BAD_PASSCODE'); e.badpass = true; throw e; }
      if (!r.ok) throw new Error('결정 저장 실패(HTTP ' + r.status + ')');
      return r.json();
    }).then(function (n) { return (typeof n === 'number') ? n > 0 : !!n; });
  }

  /* v4.0: 멀티기기 삭제 — 서버에 "숨김(소프트삭제)" 표시. 조회 RPC들이 숨김 행을 제외한다.
   *   물리 삭제가 아니라 hidden_memos 에 id 만 넣는 것(원본 유지·복구 가능). 연동 암호로 잠금.
   *   반환: true(숨김 처리/이미 숨김) — 실패해도 로컬 tombstone 이 있어 이 기기엔 즉시 사라진다. */
  function hideMemo(id, pass) {
    if (!id) return Promise.resolve(false);
    return fetch(CONFIG.url + '/rest/v1/rpc/hide_memo', {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_id: id, p_pass: pass || '' })
    }).then(function (r) {
      if (r.status === 400 || r.status === 401 || r.status === 403) { var e = new Error('BAD_PASSCODE'); e.badpass = true; throw e; }
      if (!r.ok) throw new Error('삭제 반영 실패(HTTP ' + r.status + ')');
      return true;
    });
  }

  /* ---------- PC↔폰 공유함(locker): 케이 없이 두 기기끼리 글·파일 보관 ----------
   * 케이(chat_responder)·어떤 워커도 이 종류(kind='locker')를 처리하지 않는다(순수 보관).
   * 파일은 "공개 버킷 locker"에 올려 공개 URL 로 상대 기기에서 다운로드한다(service_role 서명 불필요).
   *   - 경로가 무작위 UUID 라 링크를 모르면 접근 불가(개인 보관함 수준). 만료 없음(보관함 성격에 맞음).
   *   - 조회는 list_locker(since, pass) — list_chat_history 와 같은 암호 잠금 패턴. */
  var LOCKER_BUCKET = 'locker';
  /* v6.3(2026-09-27) 공유함 용량·파일명·실패안내 개선 (대표님 "용량제한 없애" · "파일명도 거절하지 않게").
   *   ▶ 원인(확정): 55.8MB hwp → Supabase 가 400 {"statusCode":"413","code":"EntityTooLarge"} 로 거절.
   *     locker 버킷 한도는 비어 있어(null) 프로젝트 「전역 업로드 한도」(50MB)가 그대로 적용됐다.
   *     파일명은 원인 아님 — 저장 키는 원래부터 `{uuid}/{번호}.{ext}`(원래 이름은 meta 에만).
   *   ▶ 해결: 서버 전역 한도를 올리고(요금제 Pro, 대시보드 설정) 버킷별 한도를 명시(SQL 별도 파일).
   *     앱은 조각 없이 한 번에 올리되(받는 쪽·뷰어·다운로드·옛 파일 전부 그대로 = 폰 APK 재설치 없이 호환),
   *       · XHR 로 올려 진행률(%)을 보여 주고,
   *       · 실패하면 이유(용량/인터넷/파일 읽기/서버/권한)를 쉬운 말로 돌려준다(err.reason, err.friendly).
   *   ⚠️ LOCKER_MAX_BYTES 는 서버 전역 한도와 같게 맞춘다(서버가 더 낮으면 서버 413 → 'too_big_server' 안내). */
  var LOCKER_MAX_BYTES = MAX_UPLOAD_BYTES;           // v6.6: 공용 상한(5GB = locker 버킷 한도)과 하나로
  var LOCKER_STALL_MS = 120000;                      // 2분 동안 한 바이트도 안 올라가면 끊긴 것으로 보고 중단
  function lockerPublicUrl(key) { return CONFIG.url + '/storage/v1/object/public/' + LOCKER_BUCKET + '/' + key; }
  function fmtSize(n) {
    n = n || 0;
    if (n >= 1073741824) return (n / 1073741824).toFixed(1) + 'GB';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + 'MB';
    if (n >= 1024) return Math.round(n / 1024) + 'KB';
    return n + 'B';
  }
  // 실패 이유 → 대표님이 읽을 쉬운 문장.
  //   reason: too_big | too_big_server | network | stalled | unreadable | bad_key | auth | server | row | unknown
  function lockerErr(reason, info) {
    info = info || {};
    var nm = info.name ? '「' + info.name + '」 ' : '';
    var table = {
      too_big: nm + '파일이 너무 큽니다(' + fmtSize(info.size) + '). ' + MAX_UPLOAD_LABEL + '까지 보낼 수 있습니다.',
      too_big_server: nm + '파일이 서버가 받는 최대 크기를 넘었습니다(' + fmtSize(info.size) + '). ' + MAX_UPLOAD_LABEL + '까지 보낼 수 있습니다. 5GB 이하인데도 이렇게 나오면 저에게 알려 주십시오.',
      network: '인터넷 연결이 끊겨 ' + nm + '전송하지 못했습니다. 연결을 확인하고 다시 보내 주십시오.',
      stalled: '전송이 2분 넘게 멈춰 ' + nm + '중단했습니다(인터넷이 느리거나 끊김). 다시 보내 주십시오.',
      unreadable: nm + '파일을 읽지 못했습니다. 폴더이거나, 옮겨졌거나 지워진 파일일 수 있습니다. 파일을 다시 골라 주십시오.',
      bad_key: nm + '서버가 저장 경로를 거절했습니다(파일 이름 문제). 저에게 알려 주십시오.',
      auth: '서버가 권한 문제로 거절했습니다(HTTP ' + (info.status || '?') + '). 저에게 알려 주십시오.',
      server: '서버가 잠시 응답하지 않습니다(HTTP ' + (info.status || '?') + '). 잠시 뒤 다시 보내 주십시오.',
      row: '파일은 올라갔지만 공유함 목록에 등록하지 못했습니다(HTTP ' + (info.status || '?') + '). 다시 보내 주십시오.',
      unknown: nm + '올리지 못했습니다' + (info.status ? '(HTTP ' + info.status + ')' : '') + '. 다시 보내 주십시오.'
    };
    var msg = table[reason] || '올리지 못했습니다. 다시 보내 주십시오.';
    var e = new Error(msg);
    e.reason = reason; e.friendly = msg; e.status = info.status || 0; e.serverCode = info.code || '';
    return e;
  }
  // 서버 응답(JSON) → 이유 분류. Supabase Storage 는 용량 초과도 HTTP 400 + body.statusCode "413" 로 준다(2026-09-27 실측).
  function classifyStorageFail(status, bodyText) {
    var j = null; try { j = JSON.parse(bodyText || ''); } catch (x) {}
    var code = (j && (j.code || j.error)) || '', sc = String((j && j.statusCode) || '');
    if (status === 413 || sc === '413' || code === 'EntityTooLarge' || /too large|maximum allowed size/i.test(bodyText || '')) return { reason: 'too_big_server', code: code };
    if (code === 'InvalidKey' || /invalid key/i.test(bodyText || '')) return { reason: 'bad_key', code: code };
    if (status === 401 || status === 403 || sc === '403' || sc === '401') return { reason: 'auth', code: code };
    if (status >= 500) return { reason: 'server', code: code };
    return { reason: 'unknown', code: code };
  }
  // 파일 앞부분 1바이트를 실제로 읽어 본다(폴더·사라진 파일이면 실패). true=읽힘.
  function probeReadable(blob) {
    return new Promise(function (resolve) {
      try {
        var fr = new FileReader();
        fr.onload = function () { resolve(true); };
        fr.onerror = function () { resolve(false); };
        fr.readAsArrayBuffer(blob.slice(0, 1));
      } catch (x) { resolve(false); }
    });
  }
  // 한 파일 업로드(XHR — fetch 는 업로드 진행률을 못 준다). onProgress(loadedBytes).
  function uploadLockerObject(key, blob, onProgress, name) {
    var size = (blob && blob.size) || 0;
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest(), lastTick = Date.now(), done = false, stallTimer = null, stalled = false;
      function finish(err) {
        if (done) return; done = true;
        if (stallTimer) clearInterval(stallTimer);
        if (err) reject(err); else resolve(key);
      }
      xhr.open('POST', CONFIG.url + '/storage/v1/object/' + LOCKER_BUCKET + '/' + key, true);
      xhr.setRequestHeader('apikey', CONFIG.key);
      xhr.setRequestHeader('Authorization', 'Bearer ' + CONFIG.key);
      xhr.setRequestHeader('Content-Type', (blob && blob.type) || 'application/octet-stream');
      if (xhr.upload) xhr.upload.onprogress = function (ev) { lastTick = Date.now(); if (onProgress) onProgress(ev.loaded || 0); };
      xhr.onload = function () {
        if (xhr.status >= 200 && xhr.status < 300) { if (onProgress) onProgress(size); return finish(null); }
        var c = classifyStorageFail(xhr.status, xhr.responseText);
        finish(lockerErr(c.reason, { name: name, size: size, status: xhr.status, code: c.code }));
      };
      // status 0 = 요청 자체가 못 나감: 인터넷 끊김 또는 로컬 파일을 못 읽음(폴더·지워진 파일). 파일을 직접 읽어 구분한다.
      xhr.onerror = function () {
        probeReadable(blob).then(function (ok) {
          finish(lockerErr(ok ? 'network' : 'unreadable', { name: name, size: size }));
        });
      };
      xhr.onabort = function () { finish(lockerErr(stalled ? 'stalled' : 'network', { name: name, size: size })); };
      stallTimer = setInterval(function () {
        if (Date.now() - lastTick > LOCKER_STALL_MS) { stalled = true; try { xhr.abort(); } catch (x) {} }
      }, 5000);
      try { xhr.send(blob); } catch (x) { finish(lockerErr('unreadable', { name: name, size: size })); }
    });
  }

  /* ---------- O-1276 큰 파일은 구글 드라이브로 (공유함) ----------
   * 서버가 Free(저장 1GB·파일 1개 50MB)로 내려가도 1GB 넘는 파일을 주고받기 위한 길. 폰에는 구글 로그인도 열쇠도 없다:
   *   ① 서버 함수 drive-gateway 가 연동 암호를 확인하고 「이어올리기 세션 주소」를 만들어 준다(열쇠는 함수 비밀 설정에만 있음)
   *   ② 폰이 그 주소로 16MiB 조각을 직접 올린다(진행률 표시, 끊기면 진행 조회 뒤 이어서, 앱을 다시 켜도 이어서)
   *   ③ 「올림 완료」를 함수에 알리면 함수가 드라이브에서 크기·md5 를 직접 확인한 뒤에만 기록한다(저장 성공 확인 뒤 완료 표시)
   * 스위치 DRIVE_BIG_ON('on'|'off') — 'off' 면 v10.63 과 똑같다. 함수·열쇠가 준비되지 않았으면(status 가 ready 아님) 자동으로 예전 길.
   * DRIVE_MIN_BYTES 이하 파일은 예전처럼 서버에 올린다(작은 파일은 서버가 더 빠르고 단순). */
  var DRIVE_BIG_ON = 'on';
  var DRIVE_MIN_BYTES = 40 * 1024 * 1024;
  var DRIVE_FN = '/functions/v1/drive-gateway';
  var _driveReadyAt = 0, _driveReadyVal = false;
  function driveCall(body) {
    return fetch(CONFIG.url + DRIVE_FN, {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) {
      if (r.status === 404) return { ok: false, error: 'not_deployed' };
      if (!r.ok) return { ok: false, error: 'server' };
      return r.json();
    }).catch(function () { return { ok: false, error: 'network' }; });
  }
  // 드라이브 길을 쓸 수 있는가(함수가 배포돼 있고 구글 열쇠가 설정됨). 5분 동안 기억.
  function driveReady() {
    if (DRIVE_BIG_ON !== 'on') return Promise.resolve(false);
    if (Date.now() - _driveReadyAt < 300000) return Promise.resolve(_driveReadyVal);
    var pass = _syncPass();
    if (!pass) return Promise.resolve(false);
    return driveCall({ a: 'status', pass: pass }).then(function (j) {
      _driveReadyAt = Date.now(); _driveReadyVal = !!(j && j.ok && j.ready);
      return _driveReadyVal;
    });
  }
  /* 4단계 「돌리기 신호」: PC 가 서버 저장 공간을 재다가 960MB 를 넘으면 공개 파일 kchar/_state/storage_signal.json 에 divert:true 를 쓴다.
   * 앱은 공유함에 올리기 직전에 이 파일을 읽고(5분 기억·4초 안에 못 읽으면 「아님」), true 면 크기와 상관없이 드라이브로 보낸다(드라이브가 준비되지 않았으면 예전 길).
   * 파일이 없거나 이틀 넘게 갱신이 없으면 「아님」. 비밀값 없음(켜짐/꺼짐과 사용량 숫자만 든 공개 파일). */
  var DRIVE_DIVERT_PATH = '/storage/v1/object/public/kchar/_state/storage_signal.json';
  var DRIVE_DIVERT_STALE_MS = 2 * 86400000;
  var _divAt = 0, _divVal = false;
  function driveDivertParse(j, nowMs) {
    if (!j || j.divert !== true) return false;
    var at = j.at ? Date.parse(j.at) : NaN;
    return !(isFinite(at) && nowMs - at > DRIVE_DIVERT_STALE_MS);
  }
  function driveDivert() {
    if (DRIVE_BIG_ON !== 'on') return Promise.resolve(false);
    if (Date.now() - _divAt < 300000) return Promise.resolve(_divVal);
    var done = function (v) { _divAt = Date.now(); _divVal = v; return v; };
    var get = fetch(CONFIG.url + DRIVE_DIVERT_PATH + '?m=' + Math.floor(Date.now() / 60000), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return done(driveDivertParse(j, Date.now())); }, function () { return done(false); });
    var timeout = new Promise(function (ok) { setTimeout(function () { ok(false); }, 4000); });
    return Promise.race([get, timeout]);
  }
  function driveUseFor(file, divert) { var n = (file && file.size) || 0; return DRIVE_BIG_ON === 'on' && n > 0 && (n > DRIVE_MIN_BYTES || divert === true); }
  function driveResumeKey(file) { return 'drive_up_' + (file.name || '') + '_' + (file.size || 0) + '_' + (file.lastModified || 0); }
  // 조각 하나 PUT. 반환 Promise<{status, range, text}>. status 0 = 연결 실패. 진행률 onLoaded(조각 안 바이트).
  function drivePutChunk(sessionUrl, blob, start, total, onLoaded) {
    return new Promise(function (resolve) {
      var xhr = new XMLHttpRequest(), end = start + (blob ? blob.size : 0) - 1;
      xhr.open('PUT', sessionUrl, true);
      xhr.setRequestHeader('Content-Range', 'bytes ' + (blob && blob.size ? start + '-' + end : '*') + '/' + total);
      if (xhr.upload) xhr.upload.onprogress = function (ev) { if (onLoaded) onLoaded(ev.loaded || 0); };
      xhr.onload = function () {
        var rg = null; try { rg = xhr.getResponseHeader('Range'); } catch (x) {}
        resolve({ status: xhr.status, range: rg, text: xhr.responseText });
      };
      xhr.onerror = function () { resolve({ status: 0 }); };
      xhr.ontimeout = function () { resolve({ status: 0 }); };
      xhr.timeout = 600000;
      try { xhr.send(blob); } catch (x) { resolve({ status: 0 }); }
    });
  }
  function driveParseRange(rg) { var m = /bytes=0-(\d+)/.exec(rg || ''); return m ? (+m[1] + 1) : null; }
  // 어디까지 받았는지 드라이브에 묻는다. 반환 Promise<{done:true,text}|{pos}|null(모름)>
  function driveQuery(sessionUrl, total) {
    return drivePutChunk(sessionUrl, null, 0, total).then(function (r) {
      if (r.status === 308) { var n = driveParseRange(r.range); return { pos: n == null ? 0 : n }; }
      if (r.status === 200 || r.status === 201) return { done: true, text: r.text };
      return null;
    });
  }
  // 파일 1개를 드라이브로. 반환 Promise<{drive_id}>. 실패하면 lockerErr 형태 오류.
  function uploadToDrive(file, onBytes, name) {
    var size = file.size || 0, pass = _syncPass(), rk = driveResumeKey(file), lastTick = Date.now(), stalled = false;
    var stallTimer = setInterval(function () { if (Date.now() - lastTick > LOCKER_STALL_MS) stalled = true; }, 5000);
    function done(v) { clearInterval(stallTimer); return v; }
    function fail(e) { clearInterval(stallTimer); throw e; }
    function startSession() {
      return driveCall({ a: 'start_upload', pass: pass, name: name, size: size, mime: file.type || 'application/octet-stream' }).then(function (j) {
        if (!j || !j.ok || !j.session_url) throw lockerErr(j && j.error === 'network' ? 'network' : 'server', { name: name, size: size });
        try { localStorage.setItem(rk, JSON.stringify({ s: j.session_url, c: j.chunk || 16777216, t: Date.now() })); } catch (x) {}
        return { s: j.session_url, c: j.chunk || 16777216, pos: 0 };
      });
    }
    function resumeOrStart() {
      var saved = null; try { saved = JSON.parse(localStorage.getItem(rk) || 'null'); } catch (x) {}
      if (saved && saved.s && Date.now() - (saved.t || 0) < 6 * 86400000) {      // 세션은 1주 유효 — 6일 안이면 이어서
        return driveQuery(saved.s, size).then(function (q) {
          if (q && q.done) return { s: saved.s, c: saved.c, pos: size, result: q.text };
          if (!q) { try { localStorage.removeItem(rk); } catch (x) {} return startSession(); }
          return { s: saved.s, c: saved.c, pos: q.pos };
        });
      }
      return startSession();
    }
    function loop(sess, retries) {
      if (sess.pos >= size && size > 0) return Promise.resolve(sess);
      if (stalled) throw lockerErr('stalled', { name: name, size: size });
      var end = Math.min(size, sess.pos + sess.c);
      return drivePutChunk(sess.s, file.slice(sess.pos, end), sess.pos, size, function (l) { lastTick = Date.now(); if (onBytes) onBytes(sess.pos + l); }).then(function (r) {
        lastTick = Date.now();
        if (r.status === 200 || r.status === 201) { if (onBytes) onBytes(size); sess.pos = size; sess.result = r.text; return sess; }
        if (r.status === 308) { var n = driveParseRange(r.range); sess.pos = (n == null) ? end : n; if (onBytes) onBytes(sess.pos); return loop(sess, 3); }
        if (retries <= 0) throw lockerErr(r.status === 0 ? 'network' : (r.status >= 500 ? 'server' : 'unknown'), { name: name, size: size, status: r.status });
        return driveQuery(sess.s, size).then(function (q) {         // 끊겼거나 오류 → 받은 곳을 물어 거기서 이어서
          if (q && q.done) { sess.pos = size; sess.result = q.text; return sess; }
          if (q) sess.pos = q.pos;
          return new Promise(function (ok) { setTimeout(ok, 1500); }).then(function () { return loop(sess, retries - 1); });
        });
      });
    }
    return resumeOrStart().then(function (sess) { return (sess.result !== undefined) ? sess : loop(sess, 3); })
      .then(function (sess) { return done(sess); }, fail)
      .then(function (sess) {
        try { localStorage.removeItem(rk); } catch (x) {}
        var id = null; try { id = JSON.parse(sess.result || '{}').id; } catch (x) {}
        if (!id) throw lockerErr('server', { name: name, size: size });
        return { drive_id: id };
      });
  }
  // 올림 확정: 함수가 드라이브에서 크기·md5 를 직접 확인한 뒤에만 기록한다. 반환 Promise<{url, drive_id, md5}>
  function driveFinish(driveId, key, name, size) {
    return driveCall({ a: 'finish_upload', pass: _syncPass(), drive_id: driveId, bucket: 'locker', path: key, name: name, size: size, share: true }).then(function (j) {
      if (!j || !j.ok) throw lockerErr(j && j.error === 'mismatch' ? 'unknown' : (j && j.error === 'network' ? 'network' : 'server'), { name: name, size: size });
      return { drive_id: driveId, md5: j.md5, url: 'https://drive.usercontent.google.com/download?id=' + encodeURIComponent(driveId) + '&export=download&confirm=t' };
    });
  }

  // memo:{id,token,text}, files:[File]. 파일을 공개 버킷에 올리고 kind='locker' 행을 만든다.
  // onProgress(sentBytes, totalBytes, fileIndex, fileCount) — 선택.
  // 반환: files 메타(공개 url 포함) — 앱이 내 기기 화면에도 다운로드칩을 표시하게.
  // 실패: Error{reason, friendly, status} (lockerErr 참고).
  // 표시명(meta.files[].name)은 원래 이름 그대로(한글·공백·괄호·이모지·긴 이름 OK), 저장 키는 `{uuid}/{번호}.{ext}`(영문·숫자).
  function sendLocker(memo, files, onProgress) {
    files = files || [];
    var filesMeta = [], idx = 0;
    var totalBytes = files.reduce(function (a, f) { return a + ((f && f.size) || 0); }, 0), doneBytes = 0;
    for (var i = 0; i < files.length; i++) {             // 보내기 전에 한도 확인(다 올린 뒤 거절당하지 않게)
      if ((files[i].size || 0) > LOCKER_MAX_BYTES) return Promise.reject(lockerErr('too_big', { name: files[i].name, size: files[i].size }));
    }
    function step() {
      if (idx >= files.length) {
        return _insertRow({
          id: memo.id, title: '공유함', status: 'pending', kind: 'locker',
          note: memo.text || null, client_token: memo.token,
          meta: { app: 'voice-memo-test', from: 'device', files: filesMeta }
        }).then(function () { return filesMeta; }, function (e) {
          var m = /HTTP (\d+)/.exec((e && e.message) || '');
          throw (m ? lockerErr('row', { status: +m[1] }) : lockerErr('network', {}));
        });
      }
      var f = files[idx];
      var ext = extForFile(f, 'locker');
      var key = memo.id + '/' + idx + '.' + ext;
      var nm = f.name || ('file' + idx + '.' + ext);
      if (useDrive && driveUseFor(f, divert)) {          // O-1276: 큰 파일(또는 서버가 꽉 차 돌리기 신호가 켜졌을 때 모든 파일)은 구글 드라이브로(저장 성공을 확인한 뒤에만 다음으로)
        var startDone = doneBytes;
        return uploadToDrive(f, function (loaded) {
          if (onProgress) onProgress(Math.min(totalBytes, doneBytes + loaded), totalBytes, idx, files.length);
        }, nm).then(function (up) { return driveFinish(up.drive_id, key, nm, f.size || 0); }).then(function (fin) {
          doneBytes += (f.size || 0);
          filesMeta.push({ key: key, ext: ext, name: nm, size: f.size || 0, mime: f.type || '', url: fin.url, store: 'drive', drive_id: fin.drive_id, md5: fin.md5 });
          idx++;
          return step();
        }, function (e) {
          // 드라이브 쪽 문제(서버·구글 응답 이상)로 실패하면 예전 길(서버 저장소)로 한 번 돌아간다. 인터넷 끊김·멈춤은 서버로 가도 같으니 그대로 알린다.
          var rs = e && e.reason;
          if (rs === 'network' || rs === 'stalled' || rs === 'unreadable') throw e;
          doneBytes = startDone; useDrive = false;
          return step();
        });
      }
      return uploadLockerObject(key, f, function (loaded) {
        if (onProgress) onProgress(Math.min(totalBytes, doneBytes + loaded), totalBytes, idx, files.length);
      }, nm).then(function () {
        doneBytes += (f.size || 0);
        filesMeta.push({ key: key, ext: ext, name: nm,
                         size: f.size || 0, mime: f.type || '', url: lockerPublicUrl(key) });
        idx++;
        return step();
      });
    }
    var useDrive = false, divert = false;
    var anyBig = files.some(function (f) { return driveUseFor(f, false); });
    return driveDivert().then(function (d) {
      divert = d;
      if (!anyBig && !divert) return step();
      return driveReady().then(function (r) { useDrive = r; return step(); });      // 함수·열쇠가 준비되지 않았으면 예전 길
    });
  }
  function listLocker(since, pass) {
    return fetch(CONFIG.url + '/rest/v1/rpc/list_locker', {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_since: since || null, p_pass: pass || '' })
    }).then(function (r) {
      if (r.status === 400 || r.status === 401 || r.status === 403) { var e = new Error('BAD_PASSCODE'); e.badpass = true; throw e; }
      if (!r.ok) throw new Error('공유함 조회 실패(HTTP ' + r.status + ')');
      return r.json();
    }).then(function (arr) { return Array.isArray(arr) ? arr : []; });
  }

  // 결과 조회(RPC). 결과 객체 또는 null. (progress/progress_total/progress_msg 포함)
  // ⏱️ 하드 타임아웃(2026-09-22): 폰이 네트워크 전환(WiFi↔LTE)·정체로 소켓이 멈추면 fetch 가 영영
  //   끝나지 않을 수 있다. 그러면 reconcileChat 의 per-메시지 _polling 플래그가 true 로 굳어 더는
  //   폴링도 안 되고, .then 안에 있던 6분 안전망도 돌지 않아 입력창이 영구 잠긴다("한 번 보내면
  //   다음 전송 안 됨"). AbortController 로 15초 안에 강제로 reject 시켜 _polling 이 반드시 풀리게 한다.
  function poll(id, tok) {
    var ac = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var to = ac ? setTimeout(function () { try { ac.abort(); } catch (e) {} }, 15000) : null;
    function _clr(v) { if (to) clearTimeout(to); return v; }
    function _clrThrow(e) { if (to) clearTimeout(to); throw e; }
    return fetch(CONFIG.url + '/rest/v1/rpc/get_voice_memo', {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_id: id, p_token: tok }),
      signal: ac ? ac.signal : undefined
    }).then(function (r) { if (!r.ok) throw new Error('결과 조회 실패(HTTP ' + r.status + ')'); return r.json(); })
      .then(function (arr) { return (arr && arr[0]) || null; })
      .then(_clr, _clrThrow);
  }

  // 오프라인으로 밀렸던 오디오 재업로드. onEach(memo) 성공 콜백. onFail(memo, err) 실패 콜백(v6.4, 선택 — 이유 안내용).
  function flush(onEach, onFail) {
    return idbAll().then(function (list) {
      var i = 0;
      function next() {
        if (i >= list.length) return Promise.resolve();
        var rec = list[i++];
        // 안전 업로드(2026-09-22, v5.1): 이미 서버로 전송을 마친(=PC 정리 대기 중) 원본은 재전송하지 않는다.
        //   (중복 업로드 방지 — done 확인 후 삭제는 폴링이 담당. 원본은 그대로 보존.)
        //   자동복구/[다시 보내기]가 markResendable 로 sent 를 내리면 그때 이 흐름을 다시 탄다.
        if (rec.sent) { return next(); }
        var memo = { id: rec.id, kind: rec.kind, note: rec.note, title: rec.title, token: rec.token, ext: rec.ext,
                     materials: rec.materials || [], matSlots: rec.matSlots, date: rec.date, time: rec.time, scan: rec.scan };   // 회의자료도 함께 재시도
        var p;
        if (rec.files) {
          p = sendBatch(memo, rec.files);              // 사진/영상 묶음 재업로드
        } else if (rec.blob && rec.blob.size > CHUNK_SIZE) {
          p = sendAudioChunked(memo, rec.blob);        // 큰 음성(2시간 등): 조각으로 재업로드(성공해도 done 확인까지 원본 보존)
        } else {
          p = send(memo, rec.blob);                    // 일반 음성 + 회의자료 재업로드(성공해도 done 확인까지 원본 보존)
        }
        return p
          .then(function () { onEach && onEach(memo); })
          .catch(function (e) { try { onFail && onFail(memo, e); } catch (x) {} /* 다음 기회 */ })
          .then(next);
      }
      return next();
    });
  }
  function pendingCount() { return idbAll().then(function (l) { return l.filter(function (r) { return !r.sent; }).length; }); }

  /* ---------- v8.3(O-0161) ⏰ 예약한 알림 · ⭐ 저장한 답 ----------
   * 서버 표(k_reminders·k_stars)는 공개 키로 직접 열 수 없다(RLS + 권한 회수). 아래 연동 암호 게이트 RPC 로만:
   *   listReminders(pass)            → [{id, fire_at, body, repeat, status, created_at, last_sent_at, sent_count, created_via}]
   *   cancelReminder(id, pass)       → true(취소됨) / false(이미 끝났거나 없음)
   *   setStar(memoId, on, pass)      → true(반영) / false(대상 없음)
   *   listStars(q, limit, pass)      → [{memo_id, src('chat'|'push'), note, content_md, summary_json, ts, starred_at}]
   * 공통: 암호 불일치 → err.badpass · 서버 SQL 미적용(404) → err.notready */
  function _v83Rpc(name, body, what) {
    return fetchT(CONFIG.url + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: { 'apikey': CONFIG.key, 'Authorization': 'Bearer ' + CONFIG.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) {
      if (r.status === 404) { var n = new Error('NOT_READY'); n.notready = true; throw n; }
      if (r.status === 400 || r.status === 401 || r.status === 403) { var e = new Error('BAD_PASSCODE'); e.badpass = true; throw e; }
      if (!r.ok) throw new Error(what + ' 실패(HTTP ' + r.status + ')');
      return r.json();
    });
  }
  function listReminders(pass) {
    return _v83Rpc('reminder_list', { p_pass: pass || '', p_limit: 200 }, '예약한 알림 조회')
      .then(function (a) { return Array.isArray(a) ? a : []; });
  }
  function cancelReminder(id, pass) {
    if (!id) return Promise.resolve(false);
    return _v83Rpc('reminder_cancel', { p_id: id, p_pass: pass || '' }, '알림 취소')
      .then(function (n) { return (typeof n === 'number') ? n > 0 : !!n; });
  }
  function setStar(memoId, on, pass) {
    if (!memoId) return Promise.resolve(false);
    return _v83Rpc('star_set', { p_id: memoId, p_on: !!on, p_pass: pass || '' }, '저장')
      .then(function (v) { return v === true; });
  }
  function listStars(q, limit, pass) {
    return _v83Rpc('star_list', { p_q: q || null, p_limit: limit || 200, p_pass: pass || '' }, '저장한 답 조회')
      .then(function (a) { return Array.isArray(a) ? a : []; });
  }

  /* ---------- O-0171 ✏️ PC에서 편집하기 (kind='edit') ----------
   * 문서 뷰어 [편집하기] → PC가 그 파일을 진짜 프로그램(한글·워드·엑셀·PPT)으로 열고 창을 최대화·맨 앞으로.
   * 대표님은 크롬 원격 데스크톱으로 그 화면을 보며 고치고 [저장] → 앱 [다 됐어요] → PC가 저장본을 돌려준다.
   * ▶ 행은 반드시 연동 암호 확인 RPC(submit_memo)로만 만든다(PROTECTED_KINDS.edit) — PC 워커(edit_worker.py)는
   *   서버의 「확인됨」 표시(sender_verified_at)가 없는 행을 거절한다. 공개 키로 직접 넣는 길은 서버가 막는다.
   * ▶ 원본 고르기(src): {pcPath,name,ext}  PC 파일(케이 첨부에 pc_path 가 있을 때) — 올리기 없음
   *                     {url,name,ext}     사무소 서버 파일(케이 첨부 서명주소·공유함 공개주소) — 올리기 없음
   *                     {file,name,ext}    폰에 있는 원본 — 문서 뷰어와 같은 조각 업로드(voice-audio {id}/src.ext | part_k)
   * ▶ 결과(poll → summary_json.edit): open  {state:'opened'|'opened_locked'|'failed', program, name, window:'front'|'flash'|'locked'}
   *                                    finish {state:'returned'|'not_saved'|'failed'|'no_session', file:{name,url,size}, msg}
   *                                    + summary_json.doc(문서 뷰어용 PDF — docResultFrom 그대로) */
  function _insertEditRow(memo, meta) {
    return _insertRow({ id: memo.id, title: memo.title || '편집', status: 'pending', kind: 'edit', note: null,
                        client_token: memo.token, meta: meta });
  }
  function sendEditOpen(memo, src, opts) {
    opts = opts || {}; src = src || {};
    var base = { app: 'voice-memo-test', from: 'phone', action: 'open' };
    if (src.pcPath) { base.source = { type: 'pc_path', path: src.pcPath, name: src.name || '', ext: src.ext || '' }; return _insertEditRow(memo, base); }
    if (src.url) { base.source = { type: 'url', url: src.url, name: src.name || '', ext: src.ext || '' }; return _insertEditRow(memo, base); }
    var file = src.file;
    if (!file) return Promise.reject(new Error('보낼 원본 파일이 없습니다.'));
    if ((file.size || 0) > MAX_UPLOAD_BYTES) return Promise.reject(tooBigErr(file));
    var ext = (src.ext || extForFile(file, 'file')).toLowerCase();
    var size = file.size || 0, chunked = size > CHUNK_SIZE, total = chunked ? Math.max(1, Math.ceil(size / CHUNK_SIZE)) : 1;
    var name = src.name || file.name || ('문서.' + ext);
    var ctl = opts.ctl || { cancelled: false }, k = 0, sentBase = 0;
    function keyOf(i) { return chunked ? (memo.id + '/part_' + i + '.' + ext) : (memo.id + '/src.' + ext); }
    function step() {
      if (ctl.cancelled) return Promise.reject(voiceErr('cancelled', {}));
      if (k >= total) return Promise.resolve();
      var start = k * CHUNK_SIZE, end = Math.min(size, (k + 1) * CHUNK_SIZE);
      var info = { name: name + (chunked ? ' (조각 ' + (k + 1) + '/' + total + ')' : ''), size: end - start };
      return _uploadDocPart(keyOf(k), file.slice(start, end), info, function (sent) {
        if (opts.onBytes) opts.onBytes(Math.min(size, sentBase + sent), size);
      }, ctl, null).then(function () { sentBase = end; k++; return step(); });
    }
    return step().then(function () {
      var f = { ext: ext, name: name, size: size, mime: file.type || '' };
      if (!chunked) f.key = keyOf(0);
      base.source = chunked ? { type: 'upload', file: f, chunked: true, total: total, ext: ext } : { type: 'upload', file: f };
      return _insertEditRow(memo, base);
    });
  }
  // [다 됐어요] — token 은 열기 때와 같은 것(PC가 같은 기기인지 대조)
  function sendEditFinish(memo, editId) {
    return _insertEditRow(memo, { app: 'voice-memo-test', from: 'phone', action: 'finish', edit_id: editId });
  }
  function editResultFrom(res) {
    var e = res && res.summary_json && res.summary_json.edit;
    return e || null;
  }

  /* O-1368 「Codex」 방 — 인증은 연동 암호(p_key). 1호관 codex_responder.py 가 처리한다. */
  function codexRpc(name, body) {
    return _pushRpc(name, body).then(function (r) {
      if (r.ok) return r.json();
      return r.json().catch(function () { return {}; }).then(function (p) {
        var m = (p && p.message) || '';
        var e = new Error(m === 'CODEX_BUSY' ? '앞 작업이 끝난 뒤 다시 보내 주세요.'
          : m === 'CODEX_BAD_KEY' ? '연동 암호가 맞지 않습니다.' : m === 'CODEX_BAD_OPTION' ? '고르신 모델·노력 조합을 쓸 수 없어요. 다시 골라 주세요.' : 'Codex 서버 요청이 실패했어요(HTTP ' + r.status + ').');
        if (m === 'CODEX_BAD_KEY') e.badpass = true;
        throw e;
      });
    });
  }

  global.OfficeBridge = {
    listCodex: function (pass) { return codexRpc('smart_codex_list', { p_key: pass }); },
    newCodex: function (pass) { return codexRpc('smart_codex_new', { p_key: pass }); },   // 기록은 서버에 남고 화면·이어받기만 새로 시작
    codexUnread: function (pass) { return codexRpc('smart_codex_unread', { p_key: pass }); },
    codexRead: function (pass) { return codexRpc('smart_codex_read', { p_key: pass }); },
    codexModels: function (pass) { return codexRpc('smart_codex_models', { p_key: pass }); },   // 1호관 PC 가 올린 이 계정의 모델 목록
    sendCodex: function (pass, id, prompt, files, opt) {   // opt = {model, effort} — 「기본」이면 비움   // O-1369: 올린 파일(uploadJarvis 로 먼저 올린 것)이 있으면 함께
      if (opt && (opt.model || opt.effort)) return codexRpc('smart_codex_submit_opts', { p_key: pass, p_id: id, p_prompt: prompt, p_files: files || [], p_model: opt.model || null, p_effort: opt.effort || null });
      return files && files.length ? codexRpc('smart_codex_submit_files', { p_key: pass, p_id: id, p_prompt: prompt, p_files: files })
        : codexRpc('smart_codex_submit', { p_key: pass, p_id: id, p_prompt: prompt });
    },
    CONFIG: CONFIG, uuid: uuid, token: token, extFromBlob: extFromBlob,
    send: send, sendBatch: sendBatch, sendVideoChunked: sendVideoChunked, sendAudioChunked: sendAudioChunked,
    resumeAudioUploads: resumeAudioUploads, setAudioUploadHooks: setAudioUploadHooks,   // v9.7x(O-0727 안2) 긴 녹음 이어 올리기·화면 켜기/진행 문구 연결
    createSearch: createSearch, sendChat: sendChat, sendJarvis: sendJarvis, uploadJarvis: uploadJarvis, sendCredit: sendCredit, uploadCredit: uploadCredit, sendChatTurn: sendChatTurn, requestTts: requestTts, sendTtsCtl: sendTtsCtl, requestVoiceSet: requestVoiceSet, poll: poll, flush: flush, pendingCount: pendingCount,
    sendChatBatch: sendChatBatch, sendChatChunked: sendChatChunked, attachmentsFrom: attachmentsFrom,
    sendChatDocAsk: sendChatDocAsk,     // v8.1(O-0154) 문서 뷰어 [케이에게 묻기·맡기기]
    sendDoc: sendDoc, convertDoc: convertDoc, docResultFrom: docResultFrom,
    sendEditOpen: sendEditOpen, sendEditFinish: sendEditFinish, editResultFrom: editResultFrom,   // O-0171 PC에서 편집하기
    fmtSize: fmtSize,                   // v6.9: 문서 뷰어 진행 안내(○MB / ○MB)
    listOfficePushes: listOfficePushes, listChatHistory: listChatHistory, hideMemo: hideMemo,
    listChatPage: listChatPage,         // v7.0: 대화+방송 한 쪽씩(개수 상한 없음, 이전 대화 더 보기)
    listRecentMemos: listRecentMemos,   // v5.2: 회의 요약 탭 — 서버 done 요약본 목록
    renameMemo: renameMemo,             // v5.3: 회의 요약 항목 이름 변경(title만)
    sendIdeaText: sendIdeaText, listIdeas: listIdeas, setIdeaDecision: setIdeaDecision,   // v5.5: 💡 아이디어 수첩
    getHomeDigest: getHomeDigest,   // (O-0129) 홈 「오늘 한눈에」
    getKStatus: getKStatus,         // v8.4(O-0162) 채팅 머리줄 PC 케이 상태 점
    getHubApps: getHubApps,         // v9.76 「업무 앱」 목록(hub-apps.js)
    getPcStatus: getPcStatus, pcPowerRequest: pcPowerRequest, pcPowerCancel: pcPowerCancel,   // v9.75(O-0755) 「PC 상태」 화면(pc-status.js)
    getChatRead: getChatRead, markChatRead: markChatRead,   // (O-0201) 읽음 기준 기기 간 공유
    getKOutfit: getKOutfit, setKOutfit: setKOutfit,         // (O-0487) 케이 옷 기기 간 맞추기
    setKAuto: setKAuto,                                     // (O-0616) 옷 매일 자동 바꾸기 스위치
    listOfficeOrders: listOfficeOrders, listOfficeOrdersBySource: listOfficeOrdersBySource,   // v5.8: 작업 현황·작업 카드
    hideOfficeOrders: hideOfficeOrders, restoreOfficeOrders: restoreOfficeOrders,             // v5.9: 작업 현황 끝난 일 지우기(숨김)·되살리기
    listReminders: listReminders, cancelReminder: cancelReminder,                             // v8.3: ⏰ 예약한 알림
    setStar: setStar, listStars: listStars,                                                   // v8.3: ⭐ 저장한 답

    sendLocker: sendLocker, listLocker: listLocker, lockerPublicUrl: lockerPublicUrl,
    driveReady: driveReady, driveDivert: driveDivert, driveDivertParse: driveDivertParse, DRIVE_MIN_BYTES: DRIVE_MIN_BYTES,   // O-1276 큰 파일은 드라이브로(스위치 DRIVE_BIG_ON)
    LOCKER_MAX_BYTES: LOCKER_MAX_BYTES,   // v6.3: 공유함 한 파일 최대(서버 전역 한도와 같게)
    MAX_UPLOAD_BYTES: MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL: MAX_UPLOAD_LABEL,   // v6.6: 모든 파일 보내기 공용 상한(5GB)
    // v3.8 임시 저장: draft 스토어 저장/조회/삭제 + 발송 실패 시 pending 잔재 제거(dropPending)
    saveDraft: draftPut, getDraft: draftGet, delDraft: draftDel, dropPending: dropPendingAudio,
    markResendable: markResendable,   // v5.1: 보존 원본을 재전송 대상으로(자동복구/[다시 보내기])
    CHUNK_SIZE: CHUNK_SIZE
  };
  global.addEventListener('online', function () { flush(); });
})(window);
