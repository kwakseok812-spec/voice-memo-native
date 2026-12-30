/* ============================================================================
 * app.js — 화면 연결(글루)  [v0.7 디자인 적용판]
 *  - 흐름/로직은 그대로(PC-중심): 폰은 녹음·전송·표시만, 전사·정리·문서는 PC.
 *  - 화면 전환식(홈 ↔ 서브화면), 다크/라이트 토글, 저사양 blur 폴백.
 * ==========================================================================*/
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };

  /* ---------- 테마 + 저사양 폴백 (가장 먼저) ---------- */
  (function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem('smart_theme'); } catch (e) {}
    var prefersLight = false;
    try { prefersLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches; } catch (e) {}
    var mode = saved || (prefersLight ? 'light' : 'dark');
    document.documentElement.setAttribute('data-style', mode);
    // 저사양(코어/메모리 적음) 기기: 유리 blur 끄고 반투명만
    try {
      var lc = navigator.hardwareConcurrency || 8, dm = navigator.deviceMemory || 8;
      if (lc <= 4 || dm <= 3) document.documentElement.classList.add('no-blur');
    } catch (e) {}
  })();
  /* ---------- v6.8(O-0089): 고정 머리줄 제목 알약 ----------
     화면을 조금이라도 내리면 <html>에 subbar-float 를 붙여, 고정된 머리줄의 제목(작업 현황 등)·케이 이름표에도
     버튼과 같은 알약 배경을 준다(아래로 지나가는 글자와 겹쳐 지저분해지지 않게). 머리줄 판(배경 막)은 없다.
     스크롤마다 한 번(requestAnimationFrame)만 계산하고, 상태가 바뀔 때만 class 를 고친다(렉 없음). */
  (function initSubbarFloat() {
    var root = document.documentElement, on = null, queued = false;
    function upd() {
      queued = false;
      var v = (window.pageYOffset || root.scrollTop || 0) > 4;
      if (v !== on) { on = v; root.classList.toggle('subbar-float', v); }
    }
    function req() { if (!queued) { queued = true; requestAnimationFrame(upd); } }
    window.addEventListener('scroll', req, { passive: true });
    window.addEventListener('resize', req, { passive: true });
    upd();
  })();
  function applyTheme(mode) {
    if (window.Skin && Skin.locked && Skin.locked()) { try { Skin.lockedTap(); } catch (e) {} return; }   // O-1096: 밝은 쪽 고정 겉모습(케이의 방·화보)에서는 낮밤 값을 바꾸지도 저장하지도 않는다
    document.documentElement.setAttribute('data-style', mode);
    try { localStorage.setItem('smart_theme', mode); } catch (e) {}
    var mt = document.querySelector('meta[name="theme-color"]');
    if (mt) mt.setAttribute('content', mode === 'light' ? '#F7F9FF' : '#070B1D');
  }

  var btnRecord = $('btnRecord'), btnStop = $('btnStop'), btnCancelRec = $('btnCancelRec');
  var statusText = $('statusText'), statusDot = $('statusDot'), banner = $('banner');
  var levelBar = $('levelBar');   // (디자인에선 파형 CSS 애니메이션 — 없을 수 있음)
  var orbLabel = $('orbLabel'), orbHint = $('orbHint');
  var homeView = $('homeView'), recView = $('recView'), recPrep = $('recPrep');
  var btnStartRec = $('btnStartRec'), matAttach = $('matAttach'), matInput = $('matInput'), matList = $('matList');
  var matAttachPrep = $('matAttachPrep'), matListPrep = $('matListPrep'), matAttachRec = $('matAttachRec'), matListRec = $('matListRec');   // 녹음 전(준비 화면) 첨부 UI(2026-09-21)
  var recordedPanel = $('recordedPanel'), memoTitle = $('memoTitle'), btnSend = $('btnSend'), btnRetake = $('btnRetake'), btnDraft = $('btnDraft');
  var recDoneBadge = $('recDoneBadge');
  var processing = $('processing'), processingText = $('processingText');
  var resultWrap = $('resultWrap'), resultArea = $('resultArea'), transcriptView = $('transcriptView');
  var docBtns = $('docBtns'), exportMsg = $('exportMsg'), btnDelete = $('btnDelete');
  var historyList = $('historyList'), historyCount = $('historyCount');
  var modal = $('modal'), modalTitle = $('modalTitle'), modalBody = $('modalBody'), modalClose = $('modalClose');

  var pendingBlob = null, pollTimer = null, pollingId = null, viewId = null;
  var pendingMaterials = [];              // 회의자료(선택) — 녹음 전(준비)·후(완료) 양쪽에서 붙일 수 있음(2026-09-21)
  // v6.6(O-0086): 파일 크기 상한은 office-bridge.js 의 MAX_UPLOAD_BYTES(5GB) 하나로 통일.
  //   (옛 값: 회의자료 40MB · 사진 45MB · 채팅 사진 45MB(말없이 뺌) · 영상/채팅파일/문서는 상한 없음)
  var MAX_UPLOAD_BYTES = (window.OfficeBridge && OfficeBridge.MAX_UPLOAD_BYTES) || 5 * 1024 * 1024 * 1024;
  // 고른 파일 중 5GB 넘는 것은 빼고 쉬운 말로 알린다. 반환: 남은 파일 배열.
  function keepSendable(arr) {
    arr = Array.prototype.slice.call(arr || []);
    var big = arr.filter(function (f) { return (f && f.size || 0) > MAX_UPLOAD_BYTES; });
    if (big.length) {
      var who = big.length === 1 ? ('「' + (big[0].name || '파일') + '」') : (big.length + '개 파일');
      toast('⚠️ ' + who + '은 너무 커서 뺐습니다. 5GB까지 보낼 수 있습니다.');
    }
    var keep = arr.filter(function (f) { return (f && f.size || 0) <= MAX_UPLOAD_BYTES; });
    keep.removed = big.length;                    // 뺀 게 있으면 뒤따르는 '붙였어요' 안내가 경고를 덮지 않게
    return keep;
  }
  // 미리보기 썸네일: 파일을 메모리로 통째 읽지 않고(readAsDataURL 금지 — 큰 사진이면 폰이 멈춤) 주소만 만든다.
  function thumbSrc(im, f) {
    try { var u = URL.createObjectURL(f); im.onload = im.onerror = function () { try { URL.revokeObjectURL(u); } catch (x) {} }; im.src = u; } catch (e) {}
  }
  var recTimerEl = $('recTimer'), recStart = 0, recInterval = null;
  var isRecording = false, recCancelled = false;
  /* v10.52(O-1078) 녹음 일시정지 · 이어서 녹음 — 스위치.
   *   REC_PAUSE      'on'  : 녹음 화면에 [일시정지] 구슬(둘째 구슬)이 생긴다. 일시정지하면 그때까지를 파일로 마무리하고 마이크를 끈다(네이티브) ·
   *                          [이어서 녹음]을 누르면 같은 회의의 다음 부분을 녹음하고, [녹음 끝]에서 한 파일로 잇는다(RecJoin — 다시 인코딩하지 않는다).
   *                  'off' : 일시정지 단추 · 녹음 끝 확인창 · 녹음 중 자료 붙이기가 모두 없다(v10.51 과 같은 화면).
   *   REC_ATTACH_LIVE 'on'  : 녹음 중에도 · 일시정지 중에도 회의자료를 붙인다 / 'paused' : 일시정지 중에만 / 'off' : 붙이는 줄 없음.
   *   일시정지 단추는 폰 안쪽 일지(RecJournal)가 켜져 있을 때만(옛 앱 · 찾기 꺼짐이면 단추가 없다 — v10.51 모양). PC 웹판은 브라우저의 pause/resume 을 쓴다.
   *   ⚠️ 일시정지 중에도 isRecording 은 true 로 둔다(= 「녹음 세션이 살아 있다」) — 기존 막음(새 녹음 시작 · 다른 음성 입력 · 파일 열기)이 그대로 지켜진다. */
  var REC_PAUSE = 'on', REC_ATTACH_LIVE = 'on';
  var recPaused = false, recAccMs = 0, recPauseAt = 0, recPauseN = 0, recPausedMs = 0, recPauseSaved = false, recPauseOk = false, recPauseBusy = false;
  var recSessGid = '', recSessAt = 0, recResumeErr = '';
  /* v9.8(O-0442) 녹음하면서 다른 화면 보기 — 스위치.
   *   true  : 녹음 화면 [뒤로](묻지 않고 나감) · 위쪽 띠(화면을 밀어 내림) · 홈 단추가 돌아가는 길 · 녹음 상태 되찾기 · 확인 창들.
   *   false : 2026-09-21 방식 그대로(「뒤로」 창 + 아래 알약). 화면 규칙(styles.css)은 html.rec-v2 일 때만 먹는다.
   *   네이티브(자바) 쪽은 덧붙이기만 해서 어느 쪽이든 맞물린다. */
  /* 스캔 허브 1단계(영수증) — 스위치. 'on' 이면 ＋ 창에 「영수증 등록」 줄 · 결과 화면에 확인 카드가 생긴다.
   *   'off' 면 이 기능의 모든 입구가 닫혀 v9.20 과 똑같이 움직인다(SCAN_HUB 를 보는 곳은 전부 이 값 하나만 본다). 앞쪽에 둔 까닭: 첫 채팅 그림보다 먼저 값이 있어야 해서. */
  var SCAN_HUB = 'on';
  /* O-0576 문서 스캔(여러 장 → PDF) — 스위치. 'on' 이면 회의자료 준비·완료 화면 · 임시저장 창에 [📷 스캔해서 붙이기]가,
   *   DOC_SCAN_CHAT 도 'on' 이면 채팅 ＋ 창에 「📄 문서 스캔」 줄이 생긴다. 'off' 면 모든 입구가 닫혀 지금 동작과 같다. */
  var DOC_SCAN = 'on';
  var DOC_SCAN_CHAT = 'on';
  /* v9.25(O-0589) 홈 「스캔」 칸 — 'on' 이면 도구 격자에 「스캔」 칸(아이디어 칸은 홈에서 빠짐), 'off' 면 홈이 v9.24 와 같고 아이디어 칸이 돌아온다.
   *   SCAN_HANDOFF 는 영수증 확인 카드의 [채팅으로 넘기기](한 줄 `#스캔 <id8> 상담`)만 끄는 스위치. */
  var SCAN_TAB = 'on';
  var SCAN_HANDOFF = 'on';
  /* v9.26 영수증도 「스캔 화면」으로: 'on' 이면 영수증 입구가 문서 스캔 화면(영수증 스캔)을 열어 한 장을 자동 테두리·펴기·보정한 사진(JPEG) 한 장으로 영수증 등록 창에 넣는다.
   *   'off' 면 v9.25 와 같다(사진 고르기 창만). DocScan 이 꺼졌거나(docScanOn) 카메라 권한이 막혀 있으면 'on' 이어도 사진 고르기로 대체. */
  var RECEIPT_SCAN_CAM = 'on';
  var DOC_SCAN_PREVIEW = 'on';   // v9.26: 문서·회의 스캔의 쪽 미리보기(찍은 직후·편집 직후·썸네일 누르면 큰 화면). 'off' 면 v9.26 영수증 제외 동작과 같다
  /* v9.29(O-0607) 소리 없는 카메라 — 스위치. 'on' 이면 문서·영수증 스캔의 촬영이 앱 안의 새 카메라 화면(찍은 직후 확인·여러 장 이어 찍기)으로 열리고, 홈 도구 칸의 「스캔」이 「카메라」(문서·영수증·일반 사진)가 된다.
   *   'off' 면 v9.28 과 똑같이 폰 기본 카메라(capture 입력)로 열리고 홈 칸도 「스캔」 그대로다. 새 카메라를 열지 못할 때(플러그인 없음·카메라 오류)도 자동으로 예전 길로 간다.
   *   SILENT_CAM_ENGINE: 'auto'(한 장=고화질, 이어 찍기=빠름) | 'quality' | 'fast' | 'frame'(화면 프레임 저장 — 소리가 날 때의 대체). */
  var SILENT_CAM = 'on';
  var SILENT_CAM_ENGINE = 'auto';
  /* v9.99(O-0854 3번) 명함 등록 자리 — 'on' 이면 홈 「스캔」(카메라 화면)의 모드 알약에 「명함」 칸(문서|영수증|명함|일반 사진)이 생기고, 카메라를 못 쓸 때의 「무엇을 스캔할까요?」 창에도 「명함」 줄이 생기며,
   *   채팅 ＋ 창의 「명함 등록 · 사진 PC 정리」 줄은 「사진을 PC로 보내 정리」 한 줄로 바뀐다. 명함 사진은 예전과 같은 길(명함 등록 창 → PC 명함 대장)로 간다 — 새 등록 길·새 서버 호출 없음.
   *   'off' 면 v9.98 과 똑같다(카메라 알약 세 칸, 대체 창 두 줄, ＋ 창 예전 줄). */
  var SCAN_CARD = 'on';
  /* v9.32 영수증 여러 장 · 「맞나요?」 확인 말풍선 — RECEIPT_MULTI 'off' 면 영수증은 한 장만(v9.31 과 같음), RECEIPT_ACK 'off' 면 PC 가 보낸 확인 단추를 그리지 않고 글만 보인다.
   *   RECEIPT_MULTI_MAX 는 한 번에 보내는 장수(PC 계약과 같은 값 10). */
  var RECEIPT_MULTI = 'on', RECEIPT_ACK = 'on', RECEIPT_MULTI_MAX = 10;
  /* v9.73 사진첩에서 영수증 사진 한 장을 고르면 카메라로 찍은 것과 똑같이 「영수증 스캔」 보정 화면(펴기·보정·돌리기·모서리 조정)을 거친다. 'off' 면 v9.72 처럼 곧바로 「영수증 등록」 창.
   *  2장 이상은 어느 쪽이든 묶음 화면. (영수증 미리보기의 돌리기 단추 자체의 스위치는 doc-scan.js DSC_RCPT_ROT) */
  var RECEIPT_GALLERY_SCAN = 'on';
  /* v9.51 영수증 보내기 전 «결제 카드»·«메모» — 앱 안에서만 쓴다(PC·서버 변경 없음). 고른 값은 이 기기의 기록(card_pick·memo_pick)에 붙여 두었다가,
   * PC 가 읽은 뒤 열리는 확인 카드의 「어느 앱에」 기본값(카드 끝자리를 못 읽었을 때)과 「설명」 기본값으로만 쓴다. 'off' 면 v9.50 과 같음 */
  var RECEIPT_PICK = 'on';
  /* v9.89(O-0802) 위에서 고른 「결제 카드」(= 운영비/연구비 구분)를 PC 로도 함께 보낸다 — 행 meta.scan.pick = 'opex'|'research'. 예전(v9.51~v9.88)에는 이 기기의 기록에만 붙여 두어
   *   PC 는 선택을 알 수 없었고(영수증 카드번호는 가려져 있어 PC 가 장부를 못 정함) 그래서 자동 등록이 멈췄다. 'off' 면 v9.88 과 같음(선택을 PC 로 보내지 않음). 못 고른 경우(칩 해제)는 보내지 않는다 → PC 가 먼저 여쭘. */
  var RECEIPT_PICK_SEND = 'on';
  /* 20261117: 카드번호 라벨 제거 — 영수증 카드번호는 가려져 구분이 안 되므로 「운영비」「과제비(연구비)」 두 칩으로만 고른다. 옛 저장값 9801→opex·8837→research 는 읽을 때 이관 */
  var RP_CARDS = [{ v: 'opex', app: 'opex', t: '운영비' }, { v: 'research', app: 'research', t: '과제비(연구비)' }];
  function rpNorm(v) { return v === '9801' ? 'opex' : (v === '8837' ? 'research' : (v === 'opex' || v === 'research' ? v : '')); }
  var RP = { card: '', memo: '' };
  try { var _rc = localStorage.getItem('smart_rcpt_card'); var _rn = rpNorm(_rc); if (_rn) { RP.card = _rn; if (_rn !== _rc) localStorage.setItem('smart_rcpt_card', _rn); } } catch (e) {}
  function rpOn() { return RECEIPT_PICK === 'on' && SCAN_HUB === 'on'; }
  function rpSendPick() { return (RECEIPT_PICK_SEND === 'on' && rpOn()) ? rpApp(RP.card) : ''; }   // 'opex' | 'research' | ''
  function rpScan(batch) {          // 영수증 행 meta.scan 에 실을 값(한 장·묶음 공통). pick 은 고른 경우에만
    var o = { type: 'receipt', v: 1 }, pk = rpSendPick();
    if (pk) o.pick = pk;
    if (batch) o.batch = batch;
    return o;
  }
  function rpApp(card) { card = rpNorm(card); for (var i = 0; i < RP_CARDS.length; i++) if (RP_CARDS[i].v === card) return RP_CARDS[i].app; return ''; }
  function rpFields() { return rpOn() ? { card_pick: RP.card || '', memo_pick: String(RP.memo || '').trim() } : {}; }
  function rpHtml() {
    return '<div class="scan-pick"><div class="label">운영비인가요 과제비인가요? <span class="hint">(선택 · 한 번 누르면 기억합니다)</span></div><div class="scan-chips" data-rp-chips>' +
      RP_CARDS.map(function (c) { return '<button type="button" class="chip hchip scan-chip' + (RP.card === c.v ? ' on' : '') + '" data-rp-card="' + c.v + '" aria-pressed="' + (RP.card === c.v) + '">' + c.t + '</button>'; }).join('') + '</div>' +
      '<div class="label">메모 <span class="hint">(선택 · 사용 목적 등 20자 이내 · 개인정보는 적지 마십시오)</span></div>' +
      '<div class="input filled"><input type="text" data-rp-memo maxlength="20" autocomplete="off" placeholder="예: 연구 회의 간식" value="' + esc(RP.memo) + '"></div></div>';
  }
  function rpBind(root) {          // root 안의 카드 칩·메모 칸을 묶는다(한 장 패널과 여러 장 화면이 같은 함수 하나)
    if (!root) return;
    Array.prototype.forEach.call(root.querySelectorAll('[data-rp-card]'), function (b) {
      b.addEventListener('click', function () {
        var v = b.getAttribute('data-rp-card'); RP.card = RP.card === v ? '' : v;
        try { localStorage.setItem('smart_rcpt_card', RP.card); } catch (e) {}
        Array.prototype.forEach.call(root.querySelectorAll('[data-rp-card]'), function (x) { var on = x.getAttribute('data-rp-card') === RP.card; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
      });
    });
    var m = root.querySelector('[data-rp-memo]');
    if (m) {
      m.addEventListener('input', function () { RP.memo = m.value; });
      m.addEventListener('focus', function () { setTimeout(function () { try { m.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {} }, 350); });
    }
  }
  var rcb = null, rcbReturn = false, SA_KEY = 'smart_scanack', SA_INFO = 'smart_scanack_info', scanFixDraft = {};
  /* 확대·축소(줌): 'on' = 두 손가락 핀치·줌 막대·빠른 배율 단추 / 'off' = 줌 없이 예전 카메라 화면(v9.29)과 같음. 새 앱(줌이 든 버전)에서만 효과가 있다. */
  var SILENT_CAM_ZOOM = 'on';
  try { if (window.SilentCam) SilentCam.config({ on: SILENT_CAM === 'on', engine: SILENT_CAM_ENGINE, zoom: SILENT_CAM_ZOOM }); } catch (e) {}
  /* v9.74 카메라 화면 모양 — 'auto' = 카메라 ⚙ 「화면 모양」(크게 보기 / 단추만 작게 / 예전 화면 그대로)의 선택을 따름(처음은 크게 보기). 'classic' = ⚙ 선택과 상관없이 v9.72 와 똑같은 예전 화면으로 고정(⚙ 의 「화면 모양」 줄도 숨김). 앱 판을 새로 내야 바뀐다 */
  var SILENT_CAM_LAYOUT = 'auto';
  try { if (window.SilentCam) SilentCam.config({ layout: SILENT_CAM_LAYOUT }); } catch (e) {}
  var DOC_SCAN_AUTO = 'on';   // O-0583: 'off' 면 문서 스캔의 자동 테두리·펴기·보정·두 쪽 나누기·PDF 화질이 모두 사라져 v9.23 과 같다(opencv 도 불러오지 않음)
  var REC_ROAM_V2 = true;
  try { document.documentElement.classList.toggle('rec-v2', REC_ROAM_V2); } catch (e) {}
  /* v9.10(O-0449) 끊긴 녹음 찾기 — 스위치.
   *   true  : 회의 녹음을 시작 · 정지할 때 폰 안쪽에 일지 한 건을 남기고(네이티브 RecJournal), 앱을 다시 열면 끊긴 녹음 · 보내지 않은 녹음을
   *           찾아 알린다([이어서 녹음] · [여기까지 저장] · [나중에]). 녹음 준비 화면의 저장 공간 한 줄, 「녹음이 끊겼습니다」 알림, 진단 값(meta.rec).
   *   false : v9.9 와 같은 화면(끊기면 글만). 네이티브에는 일지를 적으라는 표시를 넘기지 않는다 → 녹음 서비스도 v9.9 와 같게 돈다.
   *   녹음하는 방식(녹음기 설정 · 시작 · 정지)은 어느 쪽이든 그대로다. REC_ROAM_V2 가 꺼져 있으면 이것도 쉰다. */
  var REC_FIND = true;
  var recFindItems = [];            // 폰에 남아 있는 끊긴 녹음 · 보내지 않은 녹음(묶음 단위 — 네이티브가 준 그대로)
  var recFindAsked = {};            // 이번 실행에서 이미 창으로 여쭌 묶음
  var recGroup = '', recGroupNext = '';   // 지금 이어 녹음 중인 묶음 · [이어서 녹음]을 눌러 다음 시작에 쓸 묶음
  var recCur = null;                // 「녹음 완료」 화면에 올라와 있는 녹음의 일지 정보 {gid, recovered, ...}
  var recDiagLast = null;           // 가장 최근에 받은 진단 값(녹음을 보낼 때 메모 행 meta.rec 에 싣는다)
  var REC_HANDED_KEY = 'smart_rec_handed';   // 임시저장 · 보내기로 넘긴 묶음 번호들(넘김 표시를 쓰기 직전에 앱이 꺼졌을 때 두 번 묻지 않게)
  var REC_SESSION_KEY = 'smart_rec_session';   // 지금 도는 회의 녹음의 표식 {at: 시작 시각(ms)} — 앱 화면이 다시 만들어졌을 때 「계속되던 그 녹음인가」를 가린다
  var recLost = false;                         // 녹음기가 멈춘 것 같다(노란 띠)
  var recLive = false;                         // 녹음기가 「시작됐다」고 알린 뒤인가(마이크 허용 창을 기다리는 동안은 아직 아니다)
  var recPanelShared = false;                  // 「녹음 완료」 화면이 다른 앱에서 공유받은 파일을 보여 주는 중인가
  var recIndicator = $('recIndicator'), recIndTime = $('recIndTime');   // 녹음 중 미니 배너(백그라운드 녹음 표시 · 2026-09-21)
  var recIndTx = $('recIndTx'), recIndGo = $('recIndGo');

  /* ---------- 유틸 ---------- */
  function show(el) { if (el) el.style.display = ''; }
  function hide(el) { if (el) el.style.display = 'none'; }
  function isOpen(el) { return el && el.style.display !== 'none' && getComputedStyle(el).display !== 'none'; }
  function scrollTop() { try { window.scrollTo(0, 0); } catch (e) {} }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function setStatus(t, k) { if (statusText) statusText.textContent = t; if (statusDot) statusDot.className = 'dot ' + (k || 'idle'); }
  function setExportMsg(m, k) { if (exportMsg) { exportMsg.textContent = m || ''; exportMsg.className = 'exportmsg ' + (k || ''); } }
  /* v9.4 일하는 케이(보내는 중 화면): stage = 'send' 올리는 중 · 'got' 서버에 저장된 뒤 · 'retry' 정리하다 문제가 생겨 다시 하는 중.
   *   「잘 받았습니다」는 올리기가 끝나 서버에 저장된 뒤(got)에만 말한다. what = 'memo'(녹음 → 회의록) | 'media'(사진·영상 — 결과가 회의록에 올라가지 않는다).
   *   what 은 그 메모의 종류로 정한다(procWhat) — 올릴 때뿐 아니라 5초마다 상태를 다시 볼 때 · 기록에서 다시 열 때도 같은 문구가 유지되게. */
  var PROC_SAY = {
    send:  { pose: 'idle',  memo: 'PC로 보내고 있습니다.', media: 'PC로 올리고 있습니다.' },
    got:   { pose: 'idle',  memo: '잘 받았습니다. 정리해서 회의록에 올려 두겠습니다. 다른 일 보셔도 됩니다.', media: '잘 받았습니다. 살펴보고 있습니다. 다른 일 보셔도 됩니다.' },
    retry: { pose: 'sorry', memo: '죄송합니다, 정리하다 문제가 있었습니다. 잠시 뒤 다시 해 보겠습니다.', media: '죄송합니다, 살펴보다 문제가 있었습니다. 잠시 뒤 다시 해 보겠습니다.' }
  };
  function procWhat(id) {
    var e = null; try { e = HistoryModule.get(id); } catch (x) {}
    return (e && (e.kind === 'photo' || e.kind === 'video')) ? 'media' : 'memo';
  }
  function setProcessing(t, stage, what) {
    if (processingText) processingText.textContent = t;
    var d = PROC_SAY[stage];
    // v9.6: 케이가 한마디를 하는 동안에는 아래 진행 줄을 작은 한 줄로 줄인다(같은 말을 두 번 하지 않게 — styles.css .processing.with-k)
    try { var pb = processingText && processingText.parentNode; if (pb) pb.classList.toggle('with-k', !!(d && window.KScene)); } catch (e) {}
    if (!d || !window.KScene) return;
    KScene.set('kscProc', d.pose, d[what === 'media' ? 'media' : 'memo']);
    // O-0616: 서버에 저장된 뒤(got)에만 — 끄덕이며 「잘 받았습니다」 영상(2편 이상 받아 둔 기기에서만 · 이 화면에서 한 번 · 10분 안에 또 나오지 않음)
    if (stage === 'got') { try { if (window.KClips) KClips.play('pc_recv', $('kscProc'), { delay: 450, key: 'got' }); } catch (e) {} }
  }
  function showBanner(m) { if (banner) { banner.style.display = 'block'; banner.innerHTML = m; } }
  function hideBanner() { if (banner && RecordingModule.isSupported()) banner.style.display = 'none'; }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtSec(s) { s = Math.max(0, Math.floor(s)); return pad2(Math.floor(s / 60)) + ':' + pad2(s % 60); }
  // v9.8: 녹음 시간 글자 — 1시간 전까지는 12:34, 넘으면 1:15:10(예전에는 75:10). 녹음 화면·띠·홈 단추·완료 화면이 모두 이 함수 하나를 쓴다.
  function fmtRec(s) {
    s = Math.max(0, Math.floor(s));
    if (!REC_ROAM_V2 || s < 3600) return fmtSec(s);
    return Math.floor(s / 3600) + ':' + pad2(Math.floor((s % 3600) / 60)) + ':' + pad2(s % 60);
  }
  // 「12분 34초」처럼 읽는 글(확인 창용)
  function fmtRecKo(s) {
    s = Math.max(0, Math.floor(s));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? h + '시간 ' : '') + ((h || m) ? m + '분 ' : '') + x + '초';
  }
  function defaultTitle() { var d = new Date(); return '메모 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + d.getHours() + '시'; }
  function now() { var d = new Date(); var p = pad2; return { date: d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()), time: p(d.getHours()) + ':' + p(d.getMinutes()) }; }
  /* v6.5 (O-0085): 서버 시각(created_at 등, UTC) → 한국 시간 {date:'YYYY-MM-DD', time:'HH:MM'}.
   *   예전엔 문자열을 잘라 UTC(02:45)를 그대로 보여 한국 11:45 가 02:45 로, 한국 00~09시 녹음은 날짜가 하루 전으로 보였다.
   *   한국은 서머타임이 없어 +9시간 고정 → 기기 시간대(해외 출장 등)와 무관하게 늘 한국 시각·날짜.
   *   'T'·공백 구분, 소수초 자릿수, 'Z'·'+00'·'+00:00'·'+0000' 모두 직접 해석(엔진별 Date.parse 차이 회피).
   *   시간대 표기가 없으면 서버 관례대로 UTC 로 본다. 해석 실패 시 null. */
  function kstParts(iso) {
    if (!iso) return null;
    var m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i);
    var t;
    if (m) {
      t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
      var z = m[7];
      if (z && z.toUpperCase() !== 'Z') {
        var sg = z.charAt(0) === '-' ? -1 : 1, zz = z.slice(1).replace(':', '');
        t -= sg * (+zz.slice(0, 2) * 60 + +(zz.slice(2, 4) || 0)) * 60000;
      }
    } else {
      t = Date.parse(iso); if (isNaN(t)) return null;
    }
    var k = new Date(t + 9 * 3600000);   // UTC+9 로 옮긴 뒤 getUTC* 로 읽음
    return { date: k.getUTCFullYear() + '-' + pad2(k.getUTCMonth() + 1) + '-' + pad2(k.getUTCDate()),
             time: pad2(k.getUTCHours()) + ':' + pad2(k.getUTCMinutes()) };
  }
  /* v6.5 (O-0085): 녹음/영상 길이(초) — PC 워커가 summary_json 에 적은 값. duration_sec 우선, 없으면
   *   영상 워커의 duration_min(분). 모르면 0(→ 화면엔 길이 없이 '녹음'만). */
  function memoDurSec(r) {
    var sj = (r && r.summary_json) || {};
    var s = Number(sj.duration_sec);
    if (isFinite(s) && s > 0) return s;
    var mn = Number(sj.duration_min);
    if (isFinite(mn) && mn > 0) return mn * 60;
    return 0;
  }
  /* 길이 → '1시간 40분' / '35분' / '45초'. 분 단위는 버림(6049초=1시간 40분). */
  function fmtDurKo(sec) {
    sec = Math.floor(Number(sec) || 0);
    if (sec <= 0) return '';
    if (sec < 60) return sec + '초';
    var mins = Math.floor(sec / 60), h = Math.floor(mins / 60), mm = mins % 60;
    if (!h) return mm + '분';
    return h + '시간' + (mm ? ' ' + mm + '분' : '');
  }

  /* ---------- 화면 전환(홈 ↔ 서브화면) ---------- */
  var SUBS = [recPrep, recView, recordedPanel, filePanelRef(), searchPanelRef(), $('chatView'), $('lockerView'), $('meetingsView'), $('ideasView'), $('healthView'), $('achView'), $('albumView'), $('pcView'), $('jarvisView'), $('creditView'), $('codexView'), $('mangaView'), $('hubView'), $('promoView'), $('payView'), $('docsView'), $('ordersView'), $('kWardrobeView'), $('remindersView'), $('starsView'), processing, resultWrap, $('rcbWrap')];   // v6.0: kWardrobeView(케이 꾸미기)   // v5.5: ideasView(아이디어 수첩) 등록 · v5.8: ordersView(작업 현황)
  function filePanelRef() { return $('filePanel'); }
  function searchPanelRef() { return $('searchPanel'); }
  var homeFooter = $('homeFooter');
  // v9.4: 홈이 보일 때만 html.home-on — 폴드 펼침(넓은 화면)에서 홈만 2단으로 넓힌다(다른 화면 폭은 그대로).
  /* v9.54(O-0640) 홈 「소장 케이 채팅」 글자 줄 스위치 — 'on' = 홈 케이 카드의 사진을 걷고 가로 글자 줄로, 「케이 설정」은 맨 위 [글자 크기][낮/밤] 곁 단추로(홈에서만 보임)
   *   'off' = v9.53 그대로(사진 카드 + 카드 오른쪽 위 「옷·설정」). 화면 규칙은 styles.css 끝 v9.54 묶음(<html data-homebar="off"> 이면 모두 빠진다). */
  var HOME_CHAT_BAR = 'on';
  var HOME_BAR_ON = (HOME_CHAT_BAR !== 'off');
  var HOME_ORDER = 'on';      // v9.56(O-0640): 홈 순서 오늘 한눈에 → 회의 녹음 → 소장 케이 채팅 · 'off' = v9.55 순서(styles.css 끝 v9.56 묶음)
  try { if (HOME_ORDER === 'off') document.documentElement.setAttribute('data-homeorder', 'off'); } catch (e) {}
  try { if (!HOME_BAR_ON) document.documentElement.setAttribute('data-homebar', 'off'); } catch (e) {}
  var HOME_ROW = 'on';        // v9.57: 홈 순서 인사말 → 오늘 한눈에 → [회의 녹음 | 소장 케이 채팅] 한 줄 → 도구 → PC 연결 · 'off' = v9.56 순서(styles.css 끝 v9.57 묶음)
  try { if (HOME_ROW === 'off') document.documentElement.setAttribute('data-homerow', 'off'); } catch (e) {}
  // v10.1(O-0858) 홈 「코드 K」 줄(두 큰 칸 바로 아래): 폰에 설치된 코드 K 앱을 연다(미니뷰와 같은 방식). 'on' = 폰 앱에서 줄이 보이고 맨 아래 「Claude Code 연결」 줄은 숨김 · 'off' = 줄 없음·「Claude Code 연결」 그대로 = v10.0 홈.
  //   되돌리는 길: 이 값을 'off' 로 바꿔 새 번호로 낸다(앱 안에서 끄는 길은 따로 없다). 새 권한 0 · 서버 변경 0.
  var CODEK_TILE = 'on';
  function syncHomeOn() { try { document.documentElement.classList.toggle('home-on', isOpen(homeView)); } catch (e) {} }
  /* v9.4 홈 큰 카드의 인사 한 줄 — 때에 맞는 인사(k-intro.js 의 GREETINGS 목록을 그대로 쓴다).
   *   앱을 켠 뒤 한 번 정하고(시작 인사에 방금 나온 말은 뺀다), 그 뒤로는 시간대(아침 04~11 · 낮 11~17 · 저녁 17~04)가 바뀐 채
   *   홈이 다시 보일 때(다른 화면에서 돌아옴 · 앱으로 돌아옴)에만 그 시간대의 인사로 바꾼다. 같은 시간대 안에서는 바꾸지 않는다.
   *   아침에는 홈 카드의 얼굴만 8초 동안 밝게 웃는다(KChar.faceFlash — 채팅·머리줄 얼굴의 표정은 바꾸지 않는다). */
  var homeGreetBand = '';
  function greetBandNow() { var hr = new Date(Date.now() + 9 * 3600000).getUTCHours(); return (hr >= 4 && hr < 11) ? 'morning' : (hr >= 11 && hr < 17) ? 'day' : (hr >= 17 && hr < 22) ? 'evening' : 'night'; }   // v9.6: 밤 22~04시
  function paintHomeGreet() {
    var h1 = $('homeGreet'); if (!h1 || !window.KIntro || !KIntro.pickGreeting) return;
    var band = greetBandNow();
    if (band === homeGreetBand) return;                 // 같은 시간대 — 그대로 둔다
    var first = !homeGreetBand;
    homeGreetBand = band;
    try {
      var last = null;
      if (first) { try { last = localStorage.getItem('smart_k_intro_line'); } catch (e) {} }
      else last = h1.getAttribute('data-kg') || null;   // 방금까지 보이던 인사는 빼고 고른다
      // v9.6: 이번 실행에서 시작 인사가 나왔으면 홈은 다른 인사를 또 하지 않고 그 인사를 그대로 이어 보여 준다(인사가 두 번 이어지지 않게)
      var g = null, sid = (first && KIntro.sessionLine) ? KIntro.sessionLine() : '';
      if (sid) { var gl = KIntro.greetings().filter(function (x) { return x.id === sid; }); if (gl.length) g = gl[0]; }
      if (!g) g = KIntro.pickGreeting(null, last);
      if (g && g.text) { h1.setAttribute('data-kg', g.id || ''); h1.innerHTML = esc(g.text).replace('대표님', '<em>대표님</em>'); }
      h1.setAttribute('data-kband', band);
      // v9.5: 인사말이 스르륵 올라온다(케이 움직임 끔 · 폰 「움직임 줄이기」면 바로)
      var gw = h1.parentNode;
      if (gw && window.KScene && KScene.calm && !KScene.calm()) { gw.classList.remove('kg-in'); void gw.offsetWidth; gw.classList.add('kg-in'); }
      var face = document.querySelector('#kHero .kface');
      if (band === 'morning' && face && window.KChar && KChar.faceFlash) KChar.ready.then(function () { KChar.faceFlash(face, 'cheer', 8000); });
    } catch (e) {}
  }
  document.addEventListener('visibilitychange', function () { try { if (!document.hidden && isOpen(homeView)) paintHomeGreet(); } catch (e) {} });
  document.addEventListener('kintro:line', function () { try { homeGreetBand = ''; paintHomeGreet(); } catch (e) {} });   // v9.6: 시작 인사가 고른 말로 홈 인사를 맞춘다
  function soName() { return (window.SOffice && SOffice.NAME) || 'S-Office'; }   // 문서 열기·고치기 기능의 이름 — 한 곳은 js/smartoffice/so-core.js (SOFFICE_NAME)
  var chatFromDocs = false;      // O-0548: 문서 뷰어 [💬]로 채팅에 왔으면 뒤로 = 보던 문서로
  function dropChatReturn() { chatFromDocs = false; try { if (window.SmartDocs && SmartDocs.dropChatReturn) SmartDocs.dropChatReturn(); } catch (e) {} }
  function showHome() {
    rcbReturn = false;
    dropChatReturn();
    if (window.SmartDocs && SmartDocs.leave) { try { SmartDocs.leave(); } catch (e) {} }   // 문서 뷰어 오버레이 닫기
    if (window.GamesTab && GamesTab.leave) { try { GamesTab.leave(); } catch (e) {} }   // v9.83(O-0783): 게임 층도 닫기(알림·바로가기로 다른 화면에 갈 때 게임이 덮고 있지 않게)
    if (window.MangaTab && MangaTab.leave) { try { MangaTab.leave(); } catch (e) {} }   // v10.27(O-0950): 만화 읽기 층·상태 확인을 닫는다(알림·바로가기로 홈에 갈 때 읽기 화면이 덮고 있지 않게)
    try { if (isOpen($('kWardrobeView'))) kwHush(); } catch (e) {}   // v9.10: 케이 꾸미기를 [뒤로] 아닌 길(바로가기 등)로 떠날 때도 틀어 둔 소리를 멈춘다
    if (window.PayTab && PayTab.leave) { try { PayTab.leave(); } catch (e) {} }   // v10.17: 홈으로 나가면 급여 금액을 메모리에서 비운다
    SUBS.forEach(hide); clearSearch(); show(homeView); scrollTop(); syncHomeOn();
    try { if (window.KScene && KScene.reset) KScene.reset(); } catch (e) {}   // v9.5: 화면을 새로 열면 장면이 스르륵 다시 등장
    try { paintHomeGreet(); } catch (e) {}                // v9.4: 시간대가 바뀌었으면 인사만 갱신
    if (homeFooter) homeFooter.style.display = '';       // 하단 안내문은 홈에서만
    updateRecIndicator();
    try { renderKBubble(); } catch (e) {}                 // (O-0117) 홈에 돌아오면 케이 말풍선 꼬리 위치·문구 다시 맞춤
    try { liveRefresh(); } catch (e) {}                   // v7.7(O-0134): 홈으로 돌아온 순간 새 방송·대화를 한 번 받아 말풍선 갱신
    syncConvoMode();                                      // (O-0124) 채팅을 떠나면 「스마트비서」 머리줄을 다시 보이게
    setTimeout(function () { try { refreshKStat(false); } catch (e) {} }, 0);   // v9.6: 홈 카드가 PC 상태를 사실대로 말하게(채팅 머리줄 점과 같은 값)
    setTimeout(function () { try { if (getSyncPass()) refreshOrders(true); } catch (e) {} }, 300);   // v5.8: 홈 「작업 현황」 미완료 숫자
    try { if (window.TodayCard) TodayCard.refresh(true); } catch (e) {}   // (O-0129) 홈 「오늘 한눈에」 카드
  }
  function openScreen(el) {
    // O-0548: 뷰어 [💬]로 채팅에 간 뒤 뒤로 가기가 아닌 길(작업 현황 · 알림 · 녹음 띠 등)로 다른 화면에 가면 돌아올 자리를 버린다
    //   (뒤로 가기 길은 goBack 이 chatFromDocs 를 먼저 내리고 문서 화면을 연다 → 여기서 버리지 않는다)
    if (chatFromDocs && el !== chatView) dropChatReturn();
    // v9.10: 케이 꾸미기에서 녹음 띠 · 바로가기 · 알림으로 다른 화면에 갈 때 — 틀어 둔 미리 듣기 · 인사를 먼저 멈춘다(예전에는 몇 초 남았다)
    try { if (el !== $('kWardrobeView') && isOpen($('kWardrobeView'))) kwHush(); } catch (e) {}
    // 문서 뷰어(고정 오버레이)는 문서 화면으로 갈 때가 아니면 닫는다(다른 화면을 가리지 않게)
    if (window.SmartDocs && SmartDocs.leave && el !== $('docsView')) { try { SmartDocs.leave(); } catch (e) {} }
    if (window.GamesTab && GamesTab.leave) { try { GamesTab.leave(); } catch (e) {} }   // v9.83(O-0783): 게임 층(고정 오버레이)도 다른 화면을 가리지 않게 닫는다
    if (el !== $('mangaView') && window.MangaTab && MangaTab.leave) { try { MangaTab.leave(); } catch (e) {} }   // v10.27(O-0950): 만화 화면을 떠나면 읽기 층을 닫고 읽은 위치를 적는다
    if (el !== $('payView') && window.PayTab && PayTab.leave) { try { PayTab.leave(); } catch (e) {} }   // v10.17: 급여 화면을 떠나면 메모리의 금액을 비운다(폰에 저장하지 않는다)
    hide(homeView);
    SUBS.forEach(function (x) { if (x !== el) hide(x); });
    if (el !== searchPanelRef()) clearSearch();
    show(el); scrollTop(); syncHomeOn();
    try { if (window.KScene && KScene.reset) KScene.reset(); } catch (e) {}   // v9.5
    if (homeFooter) homeFooter.style.display = 'none';   // 다른 화면에선 숨김
    updateRecIndicator();
    syncConvoMode();                                      // (O-0124) 음성 대화 중 채팅으로 돌아오면 무대 화면으로
  }
  /* 녹음 중 미니 배너: 녹음이 살아있는데 녹음 화면(recView)이 아닌 다른 화면에 있을 때만 보인다.
   * 녹음은 화면과 무관하게 네이티브 포그라운드 서비스로 계속되므로, 이 배너로 "녹음 중"을 계속 알리고
   * 탭하면 녹음 화면으로 돌아가 [녹음 끝]/[취소] 할 수 있다. */
  function updateRecIndicator() {
    if (!recIndicator) return;
    var on = isRecording && !isOpen(recView);
    var wasOn = recIndicator.style.display !== 'none';
    recIndicator.style.display = on ? 'flex' : 'none';
    if (!REC_ROAM_V2) return;
    // v9.8: 띠가 보이는 동안 화면 전체를 띠 높이만큼 민다(html.rec-band → --rec-h). 글·모양도 여기서 맞춘다.
    var de = document.documentElement, calm = false;
    de.classList.toggle('rec-on', !!isRecording);
    de.classList.toggle('rec-band', on);
    try { calm = !!(window.KScene && KScene.calm && KScene.calm()); de.classList.toggle('rec-calm', calm); } catch (e) {}
    // 내려오는 움직임은 띠가 새로 나타날 때 한 번만(움직임을 쉬는 때에는 없음)
    if (on && !wasOn && !calm) { recIndicator.classList.remove('rec-in'); void recIndicator.offsetWidth; recIndicator.classList.add('rec-in'); }
    else if (!on || calm) recIndicator.classList.remove('rec-in');
    recIndicator.classList.toggle('warn', !!(isRecording && recLost && !recPaused));
    recIndicator.classList.toggle('paused', !!(isRecording && recPaused));      // v10.52 일시정지 중은 주황 띠
    if (recIndTx) recIndTx.textContent = (isRecording && recPaused) ? '일시정지 중' : ((isRecording && recLost) ? '녹음이 멈춘 것 같습니다. 눌러서 확인해 주십시오' : '녹음 중');
    if (recIndGo) recIndGo.textContent = '녹음 화면으로 ›';
    recIndicator.setAttribute('aria-label', (isRecording && recPaused) ? '일시정지 중. 누르면 녹음 화면으로 돌아갑니다' : ((isRecording && recLost) ? '녹음이 멈춘 것 같습니다. 누르면 녹음 화면으로 갑니다' : '녹음 중. 누르면 녹음 화면으로 돌아갑니다'));
    paintRecHome();
  }
  if (recIndicator) recIndicator.addEventListener('click', function () { openScreen(recView); });
  // v9.8: 홈의 「회의 녹음」 단추 — 녹음 중에는 돌아가는 길(예전에는 눌러도 반응이 없었다). 띠와 같은 말 「녹음 화면으로」.
  function paintRecHome() {
    if (!REC_ROAM_V2 || !btnRecord) return;
    var lab = btnRecord.querySelector('.kh-reclab'); if (!lab) return;
    var tx = isRecording ? ((recPaused ? '일시정지 중 ' : '녹음 중 ') + (recIndTime ? recIndTime.textContent : '') + ' · 녹음 화면으로') : '회의 녹음';
    if (lab.textContent !== tx) lab.textContent = tx;
    btnRecord.setAttribute('aria-label', isRecording ? (recPaused ? '일시정지 중. 누르면 녹음 화면으로 돌아갑니다' : '녹음 중. 누르면 녹음 화면으로 돌아갑니다') : '회의 녹음 시작');
  }
  // v9.8: 화면을 다 쓰는 곳(문서 전체화면 · 슬라이드쇼)에서는 띠를 접어 작은 알약으로(html.rec-chip)
  function syncRecChip() {
    try {
      var ss = $('slideshow'), ssOn = !!(ss && ss.classList.contains('on'));
      var full = document.body.classList.contains('doc-fs') || ssOn;
      document.documentElement.classList.toggle('rec-chip', full);
      // 브라우저 전체화면(Fullscreen API)은 그 요소 안의 것만 그린다 → 전체화면 동안에는 표시를 그 안으로 옮겨 두고, 나오면 제자리로
      if (recIndicator) {
        if (ssOn && recIndicator.parentNode !== ss) ss.appendChild(recIndicator);
        else if (!ssOn && recIndicator.parentNode !== document.body) document.body.appendChild(recIndicator);
      }
    } catch (e) {}
  }
  if (REC_ROAM_V2 && window.MutationObserver) {
    try {
      var _recMo = new MutationObserver(syncRecChip);
      _recMo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
      if ($('slideshow')) _recMo.observe($('slideshow'), { attributes: true, attributeFilter: ['class'] });
      syncRecChip();
    } catch (e) {}
  }

  /* ---------- 녹음 ---------- */
  // v9.4 일하는 케이: 녹음 중 = 받아 적는 모습 + 한마디(값 = 녹음 시작 뒤 지난 분 — 타이머와 같은 시계)
  function recScene(sec) {
    if (!window.KScene) return;
    var min = Math.floor((sec || 0) / 60);
    // v10.52 일시정지 중: 「저장됐습니다」는 네이티브가 그 부분 파일을 확인했을 때만(PC 웹판은 마이크 · 저장 말을 하지 않는다)
    if (recPaused) {
      if (recResumeErr) { KScene.set('kscRec', 'sorry', '이어서 녹음하지 못했습니다. ' + recResumeErr + ' 지금까지 녹음한 ' + fmtRec(sec) + ' 분량은 그대로 있습니다.'); return; }
      KScene.set('kscRec', 'idle', recPauseSaved
        ? '잠깐 멈췄습니다. 마이크는 꺼져 있고, 지금까지 녹음한 ' + fmtRec(sec) + ' 분량이 저장됐습니다. 회의가 다시 시작되면 \'이어서 녹음\'을 눌러 주십시오.'
        : '잠깐 멈췄습니다. 회의가 다시 시작되면 \'이어서 녹음\'을 눌러 주십시오.');
      return;
    }
    if (REC_ROAM_V2 && recLost) { KScene.set('kscRec', 'sorry', '녹음이 멈춘 것 같습니다. 녹음 끝을 눌러 지금까지의 녹음을 확인해 주십시오.'); return; }
    // v9.8: 첫 1분의 한마디로 「나가도 녹음은 계속된다」를 알린다(따로 안내 줄을 만들지 않는다)
    var first = REC_ROAM_V2 ? '받아 적고 있습니다. 다른 화면을 보셔도 계속 적겠습니다.' : '받아 적고 있습니다. 편하게 말씀하십시오.';
    KScene.set('kscRec', 'note', min >= 1 ? '받아 적고 있습니다. ' + min + '분째입니다.' : first);
  }
  // v10.52 녹음된 시간(초). 일시정지 중에는 멈춘 값(= 저장된 길이), 아니면 시작 시계에서 센다.
  function recSec() { return recPaused ? recAccMs / 1000 : (Date.now() - recStart) / 1000; }
  // v10.52 멈춘 시간 합계(ms) — 앞서 멈춘 시간 + 지금 멈춰 있으면 그 시간
  function recPausedTotalMs() { return recPausedMs + ((recPaused && recPauseAt) ? Math.max(0, Date.now() - recPauseAt) : 0); }
  // elapsedMs: (v9.8) 이미 돌고 있던 녹음을 되찾을 때 — 그만큼 지난 것으로 시작한다. 평소에는 0.
  function startRecTimer(elapsedMs) {
    recStart = Date.now() - (elapsedMs > 0 ? elapsedMs : 0);
    var s0 = recSec();
    if (recTimerEl) recTimerEl.textContent = fmtRec(s0);
    if (recIndTime) recIndTime.textContent = fmtRec(s0);
    if (recInterval) clearInterval(recInterval);
    recScene(s0);
    recInterval = setInterval(function () {
      var s = recSec();
      if (recTimerEl) recTimerEl.textContent = fmtRec(s);
      if (recIndTime) recIndTime.textContent = fmtRec(s);   // 미니 배너 시간도 함께 갱신
      recScene(s);
      if (recPaused) recPaintPausedTime();                  // v10.52 「멈춘 시간」은 일시정지 중에만 올라간다
      paintRecHome();
    }, 500);
    startRecWatch();
  }
  function stopRecTimer() { if (recInterval) { clearInterval(recInterval); recInterval = null; } stopRecWatch(); }

  /* v9.8(O-0442) 녹음기가 실제로 돌고 있는지 지켜보기.
   *   화면의 시간은 화면 시계로만 흐른다 → 녹음기가 멈춰도 띠의 시간은 계속 올라간다. 그래서 녹음 중에는 8초마다
   *   녹음기에게 직접 묻는다(폰: 네이티브 서비스 · PC판: 브라우저 녹음기와 마이크 선).
   *   「돌고 있지 않다」가 두 번 이어지거나 녹음기가 오류를 알렸으면: 노란 띠 + 녹음 화면의 케이 한마디(진동은 넣지 않는다).
   *   녹음을 스스로 끊거나 다시 시작하지는 않는다 — 확인하고 정지하는 것은 사람이 한다.
   *   물어보지 못한 경우(옛 앱 · 통신 오류)는 「모름」으로 두고 아무것도 바꾸지 않는다. */
  var REC_WATCH_MS = 8000;
  var recWatchTimer = null, recWatchMiss = 0, recWatchBusy = false;
  function recWatchTick() {
    if (!isRecording || recPaused || recPauseBusy || !recLive || recWatchBusy || !recorder || !recorder.alive) return;   // v10.52 일시정지 중에는 마이크가 꺼져 있는 것이 정상이다 · 시작이 확인되기 전(마이크 허용 창 등)에는 묻지 않는다
    recWatchBusy = true;
    recorder.alive().then(function (st) {
      recWatchBusy = false;
      if (!isRecording || !st || !st.known) return;
      if (st.on && !st.failed) { recWatchMiss = 0; return; }
      recWatchMiss = st.failed ? 2 : recWatchMiss + 1;
      if (recWatchMiss >= 2 && !recLost) {
        recLost = true;
        // v9.10: 「녹음이 끊겼습니다」 알림 한 번(진동은 폰 설정을 따른다). 녹음기가 오류를 알린 경우는 네이티브가 이미 띄웠다.
        try { if (!st.failed) recFindNotice(); } catch (e) {}
        updateRecIndicator();
        recScene(recSec());
        if (isOpen(recView)) toast('녹음이 멈춘 것 같습니다. 녹음 끝을 눌러 확인해 주십시오.', 4000);
      }
    }).catch(function () { recWatchBusy = false; });
  }
  function startRecWatch() {
    stopRecWatch();
    if (!REC_ROAM_V2) return;
    recWatchMiss = 0;
    recWatchTimer = setInterval(recWatchTick, REC_WATCH_MS);
  }
  function stopRecWatch() { if (recWatchTimer) { clearInterval(recWatchTimer); recWatchTimer = null; } recWatchBusy = false; }
  // 화면이 다시 보이면(다른 앱·화면 꺼짐에서 돌아옴) 기다리지 않고 바로 한 번 묻는다
  document.addEventListener('visibilitychange', function () { try { if (!document.hidden && REC_ROAM_V2 && isRecording) recWatchTick(); } catch (e) {} });

  // 지금 도는 회의 녹음의 표식(시작 시각). 정지·취소·시작 실패 때 지운다.
  // v10.52 표식에 묶음 번호(gid)와 멈춘 횟수 · 멈춘 시간도 적는다 — 화면이 다시 만들어져도 「같은 회의」임을 알고 확인 창의 멈춘 시간을 이어 센다
  function recSessionSet(at, gid) { try { localStorage.setItem(REC_SESSION_KEY, JSON.stringify({ at: at || Date.now(), gid: gid || recSessGid || '', pn: recPauseN, pm: recPausedMs })); } catch (e) {} }
  function recSessionGet() { try { var o = JSON.parse(localStorage.getItem(REC_SESSION_KEY) || 'null'); return (o && o.at) ? o : null; } catch (e) { return null; } }
  function recSessionClear() { try { localStorage.removeItem(REC_SESSION_KEY); } catch (e) {} }

  /* v9.8(O-0442) 앱 화면이 다시 만들어졌을 때(최근 앱에서 밀어 닫았다 열기 · 폰이 화면을 정리함) — 녹음 상태 되찾기.
   *   녹음은 네이티브 서비스에서 계속 돌 수 있는데 새로 뜬 화면은 그것을 모른다 → 켜질 때 서비스에 묻는다.
   *   ① 회의 녹음이 돌고 있다 → 띠·타이머를 그 녹음의 지난 시간으로 세운다.
   *        저장해 둔 시작 시각과 같으면 「계속되고 있었습니다」, 다르거나 알 수 없으면 「한 번 끊겼을 수 있습니다」(사실대로).
   *   ② 주인을 잃은 음성 입력(대화 한 마디·아이디어)이 돌고 있다 → 받을 화면이 없으니 끝낸다(안 그러면 다음 회의 녹음 시작이 막힌다).
   *   ③ 녹음이 돌고 있지 않은데 표식이 남아 있다 → 그 녹음은 앱이 닫히며 끊긴 것. 숨기지 않고 알린다.
   *   PC판은 페이지를 새로 열면 녹음도 사라지므로 ③만 해당한다. */
  var recRecoverBusy = null;
  function recSay(fn) {                                  // 시작 인사가 화면을 덮고 있는 동안에는 기다렸다가 말한다
    (function wait(n) {
      try { if (window.KIntro && KIntro.active && KIntro.active() && n < 24) { setTimeout(function () { wait(n + 1); }, 500); return; } } catch (e) {}
      try { fn(); } catch (e) {}
    })(0);
  }
  function recRecover() {
    if (!REC_ROAM_V2) return Promise.resolve(false);
    if (isRecording) return Promise.resolve(true);
    if (recRecoverBusy) return recRecoverBusy;
    var q = RecordingModule.status ? RecordingModule.status() : Promise.resolve({ known: false, on: false });
    recRecoverBusy = q.then(function (st) {
      recRecoverBusy = null;
      st = st || {};
      var sess = recSessionGet();
      if (isRecording) return true;                       // 그 사이 새로 시작했다
      if (chatRecording || ideaRecording) return false;   // 이 화면이 방금 시작한 음성 입력 — 건드리지 않는다
      if (st.known && st.paused && st.kind === 'meeting') {      // v10.52 일시정지 중인 녹음(마이크는 꺼져 있고 서비스는 살아 있다)
        isRecording = true; recCancelled = false; recLost = false; recLive = true;
        recPaused = true; recAccMs = st.accMs || 0; recPauseAt = st.pausedAt || Date.now(); recPauseSaved = true; recPauseBusy = false; recResumeErr = '';
        recSessGid = st.gid || (sess && sess.gid) || ''; recPauseN = (sess && sess.pn) || 1; recPausedMs = (sess && sess.pm) || 0; recSessAt = (sess && sess.at) || st.pausedAt || Date.now();
        recPauseOk = true;
        try { recorder.adopt(); } catch (e) {}
        startRecTimer(0);
        recSessionSet(recSessAt, recSessGid);
        setStatus('일시정지 중', 'rec'); recMatRestore(); recPaintPause();
        recSay(function () { toast('일시정지 중인 녹음입니다. 이어서 녹음하려면 \'이어서 녹음\'을 눌러 주십시오.', 4500); });
        return true;
      }
      if (st.known && st.on && (st.kind === 'meeting' || (!st.rich && sess))) {
        var same = !!(sess && ((st.gid && sess.gid && st.gid === sess.gid) || (st.startedAt && Math.abs(sess.at - st.startedAt) < 15000)));
        isRecording = true; recCancelled = false; recLost = !!st.failed; recLive = true;
        recPaused = false; recPauseBusy = false; recResumeErr = '';
        recAccMs = st.accMs || 0; recSessGid = st.gid || (sess && sess.gid) || ''; recPauseN = (sess && sess.pn) || (recAccMs > 0 ? 1 : 0); recPausedMs = (sess && sess.pm) || 0;
        recSessAt = (sess && sess.at) || st.startedAt || 0;
        try { recorder.adopt(); } catch (e) {}
        recPauseOk = recPauseAvail();
        startRecTimer((st.totalMs > 0 ? st.totalMs : 0) || st.elapsedMs || (sess ? Date.now() - sess.at : 0));
        recSessionSet(recSessAt || st.startedAt || recStart, recSessGid);
        setStatus('녹음 중', 'rec'); updateRecIndicator(); recMatRestore(); recPaintPause();
        recSay(function () {
          if (same) toast('녹음이 계속되고 있었습니다.', 4000);   // 짧게(폰 폭에서 2줄) — 돌아가는 길은 띠가 보여 준다
          else showBanner('⚠️ 녹음이 돌고 있습니다. 다만 앱 화면이 닫혔다 열린 사이에 <b>한 번 끊겼을 수 있습니다</b> — 녹음을 끝낸 뒤 담긴 길이를 확인해 주십시오.');
        });
        recFindScan(0, false, false);                     // v9.10: 지금 녹음과 별개로 남아 있는 것이 있으면 목록만 맞춘다(묻지는 않는다)
        return true;
      }
      if (st.known && st.on && st.rich && (st.kind === 'chat' || st.kind === 'idea')) {
        try { if (RecordingModule.stopOrphan) RecordingModule.stopOrphan(); } catch (e) {}
        recFindScan(0, true, false);
        return false;
      }
      if (sess && ((st.known && !st.on) || !readNative())) {
        recSessionClear();
        // v9.10: 끊긴 녹음을 폰에서 찾는다. 찾으면 창으로 알리고, 파일을 정말 찾지 못했을 때만 사실대로 글을 띄운다.
        if (recFindApi()) { recFindScan(sess.at, true, true); return false; }
        var d = new Date(sess.at);
        recSay(function () {
          showBanner('⚠️ 앱이 닫히면서 지난 녹음(' + d.getHours() + '시 ' + pad2(d.getMinutes()) + '분 시작)이 끊겼습니다. 이번 판에서는 그 녹음을 다시 열 수 없습니다.');
        });
        return false;
      }
      recFindScan(0, true, false);                        // v9.10: 표식이 없어도 일지에 남은 것(정지 뒤 보내지 않은 녹음 등)을 찾는다
      return false;
    }).catch(function () { recRecoverBusy = null; return false; });
    return recRecoverBusy;
  }
  // 회의 녹음 알림을 눌러 들어왔다 → 녹음 화면으로(화면이 새로 뜬 참이면 되찾은 뒤에)
  function recOpenFromNotif() {
    if (isRecording) { openScreen(recView); return; }
    recRecover().then(function (ok) { if (ok && isRecording) openScreen(recView); });
  }
  /* ===================== v9.10(O-0449) 끊긴 녹음 찾기 =====================
   * 폰 안쪽의 일지(네이티브 RecJournal)가 「끊긴 녹음」(녹음 중이라고 적힌 채 남은 것)과 「보내지 않은 녹음」(정지했는데 임시저장 · 보내기로
   * 넘기지 않은 것)을 묶음 단위로 알려 준다. 화면은 그것을 ① 창으로 한 번 여쭙고 ② 홈 · 회의록의 「진행 중」 목록에 항목으로 두고
   * ③ 홈 케이 카드의 한 줄로 말한다. 새 화면은 없다 — 선택 창 · 「진행 중」 목록 · 「녹음 완료」 화면을 그대로 쓴다.
   *   [이어서 녹음]  = 새 녹음을 평소 방식 그대로 시작하되 「같은 회의」라고 표시 → 정지하면 앞 녹음과 한 파일로 이어 준다(끊긴 지 60분까지).
   *   [여기까지 저장] = 남아 있는 녹음을 「녹음 완료」 화면에 올린다(제목 · 회의자료 · 보내기 · 임시 저장은 평소와 같다).
   *   [나중에]        = 「진행 중」 목록에 「끊긴 녹음」 항목으로 남는다.   [목록에서 빼기] = 목록에서만 뺀다.
   * 이 판은 어떤 녹음 파일도 지우지 않는다. 폰이 스스로 다시 녹음을 시작하지도 않는다(누르실 때만).
   * 네이티브가 옛 판이거나 PC판이면 recFindApi() 가 null → 모두 건너뛰고 v9.9 와 같게 돈다. */
  function recFindApi() {
    try { var f = (REC_FIND && REC_ROAM_V2) ? RecordingModule.find : null; return (f && f.ok && f.ok()) ? f : null; } catch (e) { return null; }
  }
  // 시각 글: 「오후 2시 5분」(ap=true) · 「2시 52분」. 빠진 구간은 「2시 52분~54분」처럼 시각으로 적는다(녹음 길이 1:18:40 과 헷갈리지 않게).
  function recHM(ms, ap) {
    var d = new Date(ms), h = d.getHours(), m = d.getMinutes();
    return (ap ? (h < 12 ? '오전 ' : '오후 ') : '') + (h % 12 || 12) + '시 ' + m + '분';
  }
  function recSpan(a, b) {
    var x = new Date(a), y = new Date(b);
    if (x.getHours() === y.getHours() && x.getDate() === y.getDate()) return x.getMinutes() === y.getMinutes() ? recHM(a) : recHM(a) + '~' + y.getMinutes() + '분';
    return recHM(a) + '~' + recHM(b);
  }
  function recWhen(ms) {            // 오늘이 아니면 날짜를 앞에 붙인다
    var d = new Date(ms), n = new Date();
    var same = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
    return (same ? '' : (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ') + recHM(ms, true);
  }
  function recTitleAt(ms) { var d = new Date(ms || Date.now()); return '메모 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + d.getHours() + '시'; }
  function recDurText(ms) { return fmtDurKo(Math.floor((ms || 0) / 1000)) || '몇 초'; }
  function recGapLine(gaps) {
    try {
      if (!gaps || !gaps.length) return '';
      // v10.52 r:1 = 일시정지로 멈춘 시간(빠진 것이 아니다) · 그 밖은 끊겨서 빠진 구간
      var pz = gaps.filter(function (g) { return g && g.r; }), cutg = gaps.filter(function (g) { return !(g && g.r); }), out = [];
      if (cutg.length) {
        var tot = 0; cutg.forEach(function (g) { tot += Math.max(0, (g.b || 0) - (g.a || 0)); });
        var t = fmtDurKo(Math.max(1, Math.round(tot / 1000))) || '잠깐';
        out.push('약 ' + t + (/초$/.test(t) ? '가' : '이') + ' 빠졌습니다 (' + recSpan(cutg[0].a, cutg[0].b) + (cutg.length > 1 ? ' 등 ' + cutg.length + '곳' : '') + ')');
      }
      if (pz.length) {
        var pt = 0; pz.forEach(function (g) { pt += Math.max(0, (g.b || 0) - (g.a || 0)); });
        out.push('멈춘 시간 ' + fmtRec(pt / 1000) + ' (녹음에 들어 있지 않습니다)');
      }
      return out.join('\n');
    } catch (e) { return ''; }
  }
  function recHandedMap() { try { return JSON.parse(localStorage.getItem(REC_HANDED_KEY) || '{}') || {}; } catch (e) { return {}; } }
  function recHandedSet(gid, memoId) {
    try {
      var m = recHandedMap(); m[gid] = { id: memoId || '', t: Date.now() };
      var ks = Object.keys(m); if (ks.length > 60) { ks.sort(function (a, b) { return (m[a].t || 0) - (m[b].t || 0); }); ks.slice(0, ks.length - 60).forEach(function (k) { delete m[k]; }); }
      localStorage.setItem(REC_HANDED_KEY, JSON.stringify(m));
    } catch (e) {}
  }
  // 폰에 남은 것을 다시 읽어 목록 · 홈 한 줄을 맞춘다. ask=true 면 아직 여쭙지 않은 것을 창으로 여쭙는다.
  //   sessAt = 예전 화면이 남긴 「녹음 시작 시각」 표식(v9.8 · v9.9 에서 끊긴 녹음도 그 시각으로 찾는다). fromSess = 그 표식에서 온 부름.
  var recFindBusy = null;
  function recFindScan(sessAt, ask, fromSess) {
    var api = recFindApi(); if (!api) return Promise.resolve(null);
    if (recFindBusy) return recFindBusy;
    recFindBusy = api.lost(sessAt || 0).then(function (items) {
      recFindBusy = null;
      if (!items) { if (fromSess) recFindNoFile(sessAt); return null; }
      var handed = recHandedMap(), keep = [];
      items.forEach(function (it) {
        if (!it || !it.gid) return;
        if (handed[it.gid]) { api.mark(it.gid, 'handed', 'late'); return; }            // 넘김 표시를 쓰기 직전에 앱이 꺼진 경우 — 다시 묻지 않는다
        if (recCur && recCur.gid === it.gid && pendingBlob) return;                    // 지금 「녹음 완료」 화면에 올라와 있는 그 녹음
        keep.push(it);
      });
      keep.sort(function (a, b) { return (b.endedAt || 0) - (a.endedAt || 0); });
      recFindItems = keep;
      recFindSync();
      if (fromSess && !keep.some(function (it) { return it.type === 'cut' || it.type === 'paused' || it.type === 'join'; })) recFindNoFile(sessAt);
      if (ask && !isRecording) recFindAsk();
      return keep;
    }).catch(function () { recFindBusy = null; return null; });
    return recFindBusy;
  }
  function recFindNoFile(sessAt) {
    if (!sessAt) return;
    var d = new Date(sessAt);
    recSay(function () { showBanner('⚠️ 앱이 닫히면서 지난 녹음(' + d.getHours() + '시 ' + pad2(d.getMinutes()) + '분 시작)이 끊겼습니다. 그 녹음 파일을 폰에서 찾지 못했습니다.'); });
  }
  // v10.52 종류별 이름 — join = 잇다가 멈췄거나 하나로 잇지 못한 녹음 · paused = 일시정지 중에 앱이 닫힌 녹음
  function recTypeName(it) { return it.type === 'unsent' ? '보내지 않은 녹음' : (it.type === 'join' ? '잇다가 멈춘 녹음' : (it.type === 'paused' ? '일시정지 중 닫힌 녹음' : '끊긴 녹음')); }
  function recFindSubText(it) {
    if (!it.readable) return '열리지 않는 파일';
    if (it.type === 'join') return recDurText(it.durMs) + (it.joinFailed ? ' · 잇지 못함 · 눌러서 다시 잇기' : ' · 잇다가 멈춤 · 눌러서 다시 잇기');
    if (it.type === 'paused') return recDurText(it.durMs) + ' · 일시정지 중 닫힘 · 눌러서 저장';
    return recDurText(it.durMs) + (it.type === 'unsent' ? ' · 눌러서 열기' : ' · 눌러서 저장');
  }
  // 「진행 중」 목록(지난 메모 기록)과 맞춘다 — 항목 id 는 'rf-' + 묶음 번호. 홈 케이 한 줄도 다시 그린다.
  function recFindSync() {
    try {
      var want = {};
      recFindItems.forEach(function (it) { want['rf-' + it.gid] = it; });
      HistoryModule.list().forEach(function (e) { if (e.status === 'lost' && !want[e.id]) HistoryModule.remove(e.id); });
      recFindItems.forEach(function (it) {
        var id = 'rf-' + it.gid, d = new Date(it.startedAt || Date.now());
        var f = { title: recTitleAt(it.startedAt), date: d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()), time: pad2(d.getHours()) + ':' + pad2(d.getMinutes()),
                  status: 'lost', kind: 'audio', recGid: it.gid, recType: it.type, recSub: recFindSubText(it) };
        if (HistoryModule.get(id)) HistoryModule.update(id, f); else { f.id = id; f.token = ''; HistoryModule.add(f); }
      });
      renderHistory();
    } catch (e) {}
    try { homeSayRepaint(); } catch (e) {}
  }
  function recFindGet(gid) { for (var i = 0; i < recFindItems.length; i++) if (recFindItems[i].gid === gid) return recFindItems[i]; return null; }
  // 홈 케이 카드의 한 줄(SmartHomeSay 가 부른다). 열리는 것이 없으면 말하지 않는다.
  function recHomeLine() {
    if (!recFindApi() || isRecording) return '';
    var ok = recFindItems.filter(function (it) { return it.readable; });
    if (!ok.length) return '';
    var nw = ok.some(function (it) { return it.type === 'join' || it.type === 'paused'; });
    if (ok.length > 1) return (nw ? (ok.every(function (it) { return it.type === ok[0].type; }) ? recTypeName(ok[0]) + ' ' : '남아 있는 녹음 ') : (ok.every(function (it) { return it.type === 'unsent'; }) ? '보내지 않은 녹음 ' : '끊긴 녹음 ')) + ok.length + '건이 폰에 남아 있습니다.';
    return (nw ? recTypeName(ok[0]) + ' ' : (ok[0].type === 'unsent' ? '보내지 않은 녹음 ' : '끊긴 녹음 ')) + recDurText(ok[0].durMs) + ' 분량이 폰에 남아 있습니다.';
  }
  function recFindAsk() {
    var fresh = recFindItems.filter(function (it) { return !it.asked && !recFindAsked[it.gid]; });
    if (!fresh.length) return;
    recSay(function () {
      if (isRecording || (pendingBlob && isOpen(recordedPanel))) return;       // 그 사이 다른 일을 시작했다 — 목록과 홈 한 줄이 남아 있다
      if (sheetEl && isOpen(sheetEl)) return;                                  // 다른 창이 떠 있다 — 덮지 않는다
      var api = recFindApi();
      fresh.forEach(function (it) { recFindAsked[it.gid] = 1; it.asked = true; if (api) api.mark(it.gid, 'asked', ''); });
      if (fresh.length === 1) recFindSheetOne(fresh[0]); else recFindSheetMany(fresh);
    });
  }
  // 끊긴 녹음은 60분까지, v10.52 일시정지 중 닫힌 녹음은 6시간까지(쉬는 시간이 길 수 있다) 이어서 녹음할 수 있다
  function recFindCanGo(it) {
    if (!it || !it.readable) return false;
    var age = Date.now() - (it.endedAt || 0);
    return (it.type === 'cut' && age <= 60 * 60000) || (it.type === 'paused' && age <= 6 * 3600000);
  }
  // 하나로 잇지 못했을 때의 창(녹음을 끝낼 때 · [다시 잇기]가 또 실패했을 때 공통)
  function recJoinSheet(gid, n) {
    var ptxt = n > 1 ? ('녹음 ' + n + '개 부분은 폰에 그대로 있습니다.') : '녹음은 폰에 그대로 있습니다.';
    openSheet('하나로 잇지 못했습니다', ptxt + '\n다시 잇거나, 부분별로 따로 보낼 수 있습니다.', '다시 잇기', function () { recJoinRetry(gid); }, null,
      { label: '부분별로 보내기', action: function () { recJoinSplit(gid); } },
      { positive: true, recmsg: true, cancelLabel: '나중에', main: 'confirm' });
  }
  function recFindSheetOne(it) {
    var O = { positive: true, recmsg: true, cancelLabel: '나중에', main: 'confirm' };
    if (!it.readable) {
      openSheet('이 녹음은 열리지 않습니다', recWhen(it.startedAt) + '에 시작한 녹음 파일이\n열리지 않습니다.\n지우지 않고 폰에 그대로 두었습니다.', '확인', null, null, null,
        { positive: true, recmsg: true, cancelLabel: '닫기', main: 'confirm' });
      return;
    }
    if (it.type === 'join') {                              // v10.52 잇다가 멈췄거나 하나로 잇지 못한 녹음
      O.icon = 'i-note';
      openSheet(it.joinFailed ? '하나로 잇지 못했습니다' : '잇다가 멈춘 녹음이 있습니다',
        (it.parts > 1 ? '녹음 ' + it.parts + '개 부분은' : '녹음은') + ' 폰에 그대로 있습니다.\n' + recWhen(it.startedAt) + '에 시작한 회의 녹음입니다.\n다시 잇거나, 부분별로 따로 보낼 수 있습니다.',
        '다시 잇기', function () { recFindSave(it); }, null, { label: '부분별로 보내기', action: function () { recJoinSplit(it.gid); } }, O);
      return;
    }
    if (it.type === 'paused') {                            // v10.52 일시정지 중에 앱이 닫힌 녹음
      var pgo = recFindCanGo(it);
      if (pgo) O.main = 'extra';
      openSheet('일시정지 중이던 녹음이 있습니다',
        recWhen(it.startedAt) + '에 시작한 회의 녹음이\n일시정지 중에 앱이 닫혔습니다.\n지금까지 ' + recDurText(it.durMs) + ' 분량은 폰에 있습니다.',
        '여기까지 저장', function () { recFindSave(it); }, null,
        pgo ? { label: '이어서 녹음', action: function () { recFindContinue(it); } } : null, O);
      return;
    }
    if (it.type === 'unsent') {
      O.icon = 'i-note';
      openSheet('보내지 않은 녹음이 있습니다', recWhen(it.startedAt) + '에 녹음한 ' + recDurText(it.durMs) + ' 분량이\n아직 폰에만 있습니다.', '열기', function () { recFindSave(it); }, null, null, O);
      return;
    }
    var mins = (Date.now() - (it.endedAt || 0)) / 60000, go = recFindCanGo(it);
    if (go && mins <= 10) O.main = 'extra';            // 끊긴 지 10분 안이면 기본은 [이어서 녹음], 넘었으면 [여기까지 저장]
    openSheet('끊긴 녹음이 있습니다',
      recWhen(it.startedAt) + '에 시작한 회의 녹음이\n' + recHM(it.endedAt) + '에 끊겼습니다.\n끊기기 전 ' + recDurText(it.durMs) + ' 분량은 폰에 있습니다.',
      '여기까지 저장', function () { recFindSave(it); }, null,
      go ? { label: '이어서 녹음', action: function () { recFindContinue(it); } } : null, O);
  }
  function recFindSheetMany(list) {
    var lines = list.slice(0, 4).map(function (it) {
      var d = new Date(it.startedAt);
      return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + recHM(it.startedAt, true) + ' · ' + (it.readable ? recDurText(it.durMs) : '열리지 않음');
    });
    if (list.length > 4) lines.push('외 ' + (list.length - 4) + '건');
    var allCut = list.every(function (it) { return it.type === 'cut'; });
    var anyNew = list.some(function (it) { return it.type === 'join' || it.type === 'paused'; });     // v10.52
    openSheet((anyNew ? '폰에 남은 녹음이 ' : (allCut ? '끊긴 녹음이 ' : '보내지 않은 녹음이 ')) + list.length + '건 있습니다', lines.join('\n') + '\n\n폰에 그대로 남아 있습니다.', '하나씩 보기', function () { openMeetings(); }, null, null,
      { positive: true, icon: 'i-note', recmsg: true, cancelLabel: '나중에', main: 'confirm' });
  }
  // 「진행 중」 목록의 항목을 눌렀다 — 임시저장 · 실패 항목과 같은 창에서 고른다. [목록에서 빼기]는 여기에만 둔다.
  function recFindItemOpen(gid) {
    var it = recFindGet(gid);
    if (!it) { recFindScan(0, false, false); toast(tw('이미 처리된 녹음입니다.')); return; }
    var dur = recDurText(it.durMs), go = recFindCanGo(it), body;
    if (!it.readable) body = '이 녹음 파일은 열리지 않습니다.<br>지우지 않고 폰에 그대로 두었습니다.';
    else if (it.type === 'unsent') body = recWhen(it.startedAt) + '에 녹음한 <b>' + esc(dur) + '</b> 분량이 아직 폰에만 있습니다.';
    else if (it.type === 'join') body = recWhen(it.startedAt) + '에 시작한 회의 녹음을 ' + (it.joinFailed ? '하나로 잇지 못했습니다.' : '하나로 잇다가 멈췄습니다.') + '<br>' + (it.parts > 1 ? '녹음 ' + it.parts + '개 부분은' : '녹음은') + ' 폰에 그대로 있습니다.';
    else if (it.type === 'paused') body = recWhen(it.startedAt) + '에 시작한 회의 녹음이 일시정지 중에 앱이 닫혔습니다.<br>지금까지 <b>' + esc(dur) + '</b> 분량은 폰에 있습니다.';
    else body = recWhen(it.startedAt) + '에 시작한 회의 녹음이 ' + recHM(it.endedAt) + '에 끊겼습니다.<br>끊기기 전 <b>' + esc(dur) + '</b> 분량은 폰에 있습니다.';
    modalTitle.textContent = recTitleAt(it.startedAt);
    modalBody.innerHTML = '<div class="card rcard"><div class="h"><svg><use href="#i-mic"/></svg>' + recTypeName(it) + '</div>' +
      '<div style="padding:2px 2px 0;line-height:1.6;word-break:keep-all">' + body + '</div></div>' +
      '<div class="btnrow">' +
      (it.readable ? '<button id="mRfSave" class="btn primary"><svg><use href="#i-check"/></svg>' + (it.type === 'unsent' ? '열기' : (it.type === 'join' ? '다시 잇기' : '여기까지 저장')) + '</button>' : '') +
      (go ? '<button id="mRfGo" class="btn ghost"><svg><use href="#i-mic"/></svg>이어서 녹음</button>' : '') +
      '</div>' +
      (it.type === 'join' ? '<div class="btnrow"><button id="mRfSplit" class="btn ghost sm"><svg><use href="#i-doc"/></svg>부분별로 보내기</button></div>' : '') +
      '<div class="btnrow"><button id="mRfDrop" class="btn ghost sm"><svg><use href="#i-x"/></svg>목록에서 빼기</button></div>' +
      '<div class="draft-hint">목록에서 빼도 녹음 파일은 지우지 않고 폰에 그대로 둡니다.</div>';
    if ($('mRfSave')) $('mRfSave').addEventListener('click', function () { closeModal(); recFindSave(it); });
    if ($('mRfGo')) $('mRfGo').addEventListener('click', function () { closeModal(); recFindContinue(it); });
    if ($('mRfSplit')) $('mRfSplit').addEventListener('click', function () { closeModal(); recJoinSplit(it.gid); });
    $('mRfDrop').addEventListener('click', function () {
      openSheet('목록에서 뺄까요?', '녹음 파일은 지우지 않고 폰에 그대로 둡니다.', '목록에서 빼기', function () {
        var api = recFindApi(); if (api) api.mark(it.gid, 'dropped', 'list');
        recFindItems = recFindItems.filter(function (x) { return x.gid !== it.gid; });
        closeModal(); recFindSync(); toast(tw('목록에서 뺐습니다.'));
      });
    });
    modal.style.display = 'flex';
  }
  // [이어서 녹음] — 평소의 [녹음 시작]과 같은 길로 시작하고, 「앞 녹음과 같은 묶음」이라는 표시만 함께 넘긴다.
  function recFindContinue(it) {
    if (!recFindApi() || !it) return;
    if (isRecording) { openScreen(recView); return; }
    if (pendingBlob && !recPanelShared) { openScreen(recordedPanel); toast(tw('아직 보내지 않은 녹음이 있습니다.'), 3000); return; }
    if (chatRecording || ideaRecording) { toast(tw('말로 입력을 마친 뒤 눌러\u00a0주십시오.'), 3000); return; }
    recGroupNext = it.gid;
    pendingMaterials = []; renderMatList();
    if (btnStartRec) btnStartRec.click();
    setTimeout(function () {
      if (!(isRecording && recGroup)) { recGroupNext = ''; return; }
      toast(tw('이어서 녹음합니다.'), 2500);
      recFindItems = recFindItems.filter(function (x) { return x.gid !== it.gid; });   // 이어 녹음하는 동안 그 묶음은 「끊긴 녹음」이 아니다
      recFindSync();
    }, 700);
  }
  function recPanelText(title, retakeHtml) {
    var ttl = recordedPanel ? recordedPanel.querySelector('.subbar .title') : null;
    if (ttl) ttl.textContent = title;
    if (btnRetake) btnRetake.innerHTML = retakeHtml;
  }
  // [여기까지 저장] · [열기] — 남아 있는 녹음을 「녹음 완료」 화면에 올린다(제목 · 회의자료 · 보내기 · 임시 저장은 평소와 같다).
  function recFindSave(it) {
    var api = recFindApi(); if (!api || !it) return;
    if (isRecording) { toast(tw('녹음을 마친 뒤 눌러\u00a0주십시오.'), 3000); return; }
    if (pendingBlob && !recPanelShared) { openScreen(recordedPanel); toast(tw('아직 보내지 않은 녹음이 있습니다.'), 3000); return; }
    toast(tw('녹음을 불러옵니다…'), 2500);
    api.open(it.gid).then(function (r) {
      if (!r || !r.ok || !r.blob) {
        if (r && r.code === 'join_failed') { recJoinSheet(it.gid, it.parts || 0); return; }       // v10.52 다시 이어 봤는데도 안 됨 — 파일은 그대로, 부분별로 보내는 길을 다시 보여 준다
        if (r && r.code === 'unreadable') {
          it.readable = false; recFindSync();
          openSheet('이 녹음은 열리지 않습니다', recWhen(it.startedAt) + '에 시작한 녹음 파일이\n열리지 않습니다.\n지우지 않고 폰에 그대로 두었습니다.', '확인', null, null, null,
            { positive: true, recmsg: true, cancelLabel: '닫기', main: 'confirm' });
        } else toast(tw('녹음을 열지 못했습니다.'), 3000);
        return;
      }
      if (isRecording || (pendingBlob && !recPanelShared)) return;            // 불러오는 사이 다른 녹음이 시작됐다
      hideBanner();
      recPanelMode(false);
      pendingBlob = r.blob; pendingMaterials = []; renderMatList();
      recCur = { gid: r.gid || it.gid, recovered: true, type: it.type, startedAt: r.startedAt || it.startedAt, endedAt: r.endedAt || it.endedAt,
                 durMs: r.durationMs || 0, joined: !!r.joined, parts: r.parts || 1, gaps: r.gaps || [], skipped: r.skipped || 0, code: r.code || '' };
      if (memoTitle) memoTitle.value = recTitleAt(recCur.startedAt);
      recPanelText((it.type === 'unsent' || it.type === 'join') ? '보내지 않은 녹음' : '끊긴 녹음', '<svg><use href="#i-x"/></svg>닫기 (나중에)');
      var lines = [];
      if (it.type === 'paused') lines.push('일시정지 중이던 녹음 ' + recDurText(recCur.durMs) + ' 분량이 남아 있었습니다', '(' + recWhen(recCur.endedAt) + '에 앱이 닫힘)');
      else if (it.type === 'unsent' || it.type === 'join') lines.push('✅ 녹음됐습니다 · ' + fmtRec(recCur.durMs / 1000), '(' + recWhen(recCur.startedAt) + '에 녹음 · 아직 보내지 않음)');
      else lines.push('끊기기 전 ' + recDurText(recCur.durMs) + ' 분량이 남아 있었습니다', '(' + recWhen(recCur.endedAt) + '에 끊김)');
      var gl = recGapLine(recCur.gaps); if (gl) lines.push(gl);
      if (recCur.skipped) lines.push('열리지 않는 부분 ' + recCur.skipped + '개는 뺐습니다');
      if (recDoneBadge) recDoneBadge.textContent = lines.join('\n');
      openScreen(recordedPanel);
      setStatus('녹음 — 제목 정하고 보내기', 'idle');
      recFindItems = recFindItems.filter(function (x) { return x.gid !== it.gid && x.gid !== recCur.gid; });
      recFindSync();
      recFindDiag(recCur.gid);
    }).catch(function () { toast(tw('녹음을 열지 못했습니다.'), 3000); });
  }
  function recFindDiag(sid) {
    var api = recFindApi(); if (!api) return;
    try { api.diag(sid || '').then(function (d) { if (d) recDiagLast = d; }); } catch (e) {}
  }
  // 정지해서 「녹음 완료」 화면이 떴다(onRecorded) — 일지 번호를 붙들고, 이어 녹음이었다면 빠진 구간을 딱지에 적는다.
  var recLastPauseN = 0;      // v10.52 방금 끝낸 녹음의 일시정지 횟수(onRecorded 가 비우기 전에 적어 둔다)
  function recFindOnRecorded(durMs) {
    var grp = recGroup; recGroup = ''; recCur = null;
    var last = (recorder && recorder.last) || null;
    if (!recFindApi() || !last || !last.sid) return;
    recCur = { gid: last.gid || last.sid, sid: last.sid, recovered: false, type: 'new', startedAt: last.startedAt || 0, durMs: durMs || 0, pn: recLastPauseN,
               joined: !!last.joined, parts: last.parts || 1, gaps: last.gaps || [], skipped: last.skipped || 0, code: last.code || '', cont: !!grp };
    var more = [];
    if (recCur.joined) { var gl = recGapLine(recCur.gaps); if (gl) more.push(gl); }
    else if (grp) more.push('앞 녹음과 잇지 못했습니다.', '앞 녹음은 「진행 중인 메모」에 있습니다.');
    if (recCur.skipped) more.push('열리지 않는 부분 ' + recCur.skipped + '개는 뺐습니다');
    if (more.length && recDoneBadge) recDoneBadge.textContent = recDoneBadge.textContent + '\n' + more.join('\n');
    recFindDiag(last.sid);
    recFindScan(0, false, false);       // 이어 담긴 앞부분은 목록에서 빠지고, 잇지 못한 앞부분은 남는다
  }
  // 「녹음 완료」 화면의 녹음을 보내지 않고 내려놓았다(discardRecorded).
  function recFindDiscard() {
    var c = recCur; recCur = null;
    var api = recFindApi(); if (!c || !api) return;
    if (c.recovered) { recFindScan(0, false, false); return; }      // [닫기 (나중에)] — 버린 것이 아니다. 목록에 다시 나타난다.
    api.mark(c.gid, 'dropped', 'discard');                          // [버리기] · [다시 녹음] — 목록에 올리지 않는다(파일은 지우지 않는다)
  }
  // 임시저장 · 보내기로 넘겼다 — 폰 저장소에 원본이 들어간 것을 확인한 뒤에만 부른다.
  function recFindHanded(gid, memoId, how) {
    if (!gid) return;
    recHandedSet(gid, memoId);
    var api = recFindApi(); if (api) api.mark(gid, 'handed', how || '');
    recFindItems = recFindItems.filter(function (x) { return x.gid !== gid; });
    recFindSync();
  }
  function recMetaOf(c) {
    var m = { v: 1, gid: c.gid, how: c.recovered ? (c.type === 'unsent' || c.type === 'join' ? 'unsent' : 'cut') : (c.cont ? 'cont' : 'new'), ms: c.durMs || 0, at: c.startedAt || 0 };
    if (c.endedAt) m.end = c.endedAt;
    if (c.parts > 1 || c.joined) { m.parts = c.parts; m.joined = c.joined ? 1 : 0; }
    if (c.gaps && c.gaps.length) m.gaps = c.gaps.map(function (g) { return g.r ? [g.a, g.b, 1] : [g.a, g.b]; });
    if (c.pn) { m.how = 'pause'; m.pn = c.pn; }          // v10.52 일시정지를 쓴 녹음(PC 는 meta.rec 를 읽지 않는다)
    if (c.skipped) m.skip = c.skipped;
    if (c.code) m.code = c.code;
    if (recDiagLast) m.d = recDiagLast;
    return m;
  }
  // [PC로 보내 정리하기]를 눌렀다 — 메모에 일지 번호 · 진단 값을 싣고, 「넘김」 표시는 원본이 폰 저장소에 들어간 뒤에 남긴다(memo.onStored).
  function recFindAttach(memo) {
    var c = recCur; recCur = null;
    if (!c || !recFindApi()) return;
    memo.recSid = c.gid;
    memo.recMeta = recMetaOf(c);
    memo.onStored = function () { recFindHanded(c.gid, memo.id, 'send'); };
  }
  // 앱이 살아 있는 채로 녹음기가 멈춘 것을 화면이 알아챘다 — 「녹음이 끊겼습니다」 알림 한 번(같은 녹음에 되풀이 없음)
  function recFindNotice() { var api = recFindApi(); if (api) { try { api.notice(recStart); } catch (e) {} } }
  // 녹음 준비 화면의 저장 공간 한 줄 — 모자라 보일 때만. 녹음 파일 + 정지 때 화면이 읽은 사본 + 보관 사본, 세 벌로 어림한다(1분에 약 1MB).
  function recSpaceHint() {
    var el = $('recSpaceHint'); if (!el) return;
    el.style.display = 'none';
    var api = recFindApi(); if (!api) return;
    api.space().then(function (mb) {
      if (!(mb > 0) || !isOpen(recPrep)) return;
      var min = Math.floor(mb / 3);
      if (min >= 180) return;
      el.textContent = '남은 저장 공간으로는 약 ' + (min >= 60 ? fmtDurKo(min * 60) : Math.max(1, min) + '분') + '쯤 녹음할 수 있습니다.';
      el.style.display = '';
    }).catch(function () {});
  }
  // 스위치가 꺼져 있거나 네이티브가 옛 판이면 「진행 중」 목록에 남은 「끊긴 녹음」 항목을 걷는다(누를 수 없는 항목이 남지 않게)
  setTimeout(function () {
    try { if (!recFindApi()) { var ch = false; HistoryModule.list().forEach(function (e) { if (e.status === 'lost') { HistoryModule.remove(e.id); ch = true; } }); if (ch) renderHistory(); } } catch (e) {}
  }, 0);

  // PC판: 녹음 중이거나 아직 보내지 않은 녹음이 있을 때 탭을 닫거나 새로 고치려 하면 브라우저가 한 번 묻는다(문구는 브라우저가 정한다)
  if (REC_ROAM_V2 && !readNative()) {
    window.addEventListener('beforeunload', function (e) {
      if (isRecording || (pendingBlob && !recPanelShared)) { e.preventDefault(); e.returnValue = ''; return ''; }
    });
  }

  if (!RecordingModule.isSupported()) {
    showBanner('⚠️ 이 브라우저는 녹음을 지원하지 않습니다. 갤럭시/안드로이드의 <b>Chrome</b>에서 열어 주십시오.');
    if (btnRecord) { btnRecord.disabled = true; btnRecord.style.opacity = '.5'; }
  }

  var recorder = new RecordingModule({
    kind: 'meeting',                     // v9.8: 회의 녹음(다른 종류의 녹음이 끼어들지 못하게 네이티브가 구분한다)
    onStatus: function (s) {
      if (s === 'recording') { setStatus('녹음 중', 'rec'); if (REC_ROAM_V2 && isRecording) { recLive = true; if (!recSessAt) recSessAt = recStart; recSessionSet(recSessAt, recSessGid); } if (recLpHintWant && isRecording) { recLpHintWant = false; recLpHintShow(); } }
      else if (s === 'stopped') setStatus('녹음 완료', 'idle');
      else if (s === 'error') {
        setStatus('오류', 'err'); recLpHintWant = false;
        // 녹음 시작 실패(네이티브 reject 등) 정리: 타이머 계속 돌아 혼란주지 않게 상태를 되돌리고
        //   녹음/준비 화면이면 홈으로 복귀(실패 안내 배너는 onError 가 이미 표시). — 2026-09-21
        if (isRecording) { isRecording = false; recLost = false; recSessionClear(); stopRecTimer(); recResetPause(); updateRecIndicator(); }
        if (recGroup) { recGroup = ''; try { recFindScan(0, false, false); } catch (e) {} }   // v9.10: 시작하지 못했다 — 이어 녹음 표시를 거두고 목록을 다시 맞춘다(끊긴 녹음은 그대로 있다)
        if (isOpen(recView) || isOpen(recPrep)) showHome();
      }
    },
    onLevel: function (v) { if (levelBar) levelBar.style.width = Math.round(v * 100) + '%'; },
    onError: function (m) {
      showBanner('⚠️ ' + m);
      // v9.8: 정지했는데 녹음 파일을 받지 못한 경우 — 안내(홈 화면의 배너)가 보이게 녹음 화면에 남겨 두지 않는다
      if (REC_ROAM_V2 && !isRecording) { recLost = false; recResetPause(); try { recPaintPause(); } catch (e) {} if (isOpen(recView)) showHome(); }
      // v9.10: 정지했는데 파일을 받지 못했다(녹음 서비스가 먼저 사라진 경우 등) — 폰에 남은 것이 있는지 바로 찾아 알린다
      try { if (!isRecording) recFindScan(0, true, false); } catch (e) {}
    },
    onAudio: function (blob) { onRecorded(blob); },
    onJoinFail: function (info) { recJoinFailed(info); }   // v10.52 일시정지로 나눈 부분을 하나로 잇지 못했다
  });

  /* ---------- 회의자료 첨부(녹음 전 준비 화면 + 녹음 후 완료 화면 공용) ----------
   * pendingMaterials(하나) 를 두 화면(matList·matListPrep)에 똑같이 그려서
   * 녹음 전에 붙인 자료가 녹음 후에도 그대로 이어지고, 어느 쪽에서든 더 붙이거나 뺄 수 있다. */
  // 자료 줄 목록(이름 · 용량 · ✕). 녹음 화면과 임시저장 재개 창(v7.9)이 함께 쓴다.
  //   긴 이름은 한 줄에서 말줄임(…) — 용량과 ✕ 는 항상 보이게. ✕ 의 data-i = 목록에서의 순서.
  //   compact=true 는 임시저장 창용 낮은 줄(창이 길어져 [PC로 보내기]가 화면 밖으로 밀리지 않게).
  function matListHtml(files, compact) {
    return '<div class="vfiles"' + (compact ? ' style="gap:6px"' : '') + '>' + files.map(function (f, i) {
      var mb = Math.round((f.size || 0) / 1024 / 1024 * 10) / 10;
      return '<div class="filemeta"' + (compact ? ' style="padding:8px 12px;font-size:14px;border-radius:12px"' : '') + '><svg><use href="#i-doc"/></svg>' +
        '<span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(f.name || '자료') + '</span>' +
        (f.dscPages ? '<span style="flex:none;white-space:nowrap">· ' + (+f.dscPages) + '쪽</span>' : '') +   // O-0576 스캔 PDF 는 쪽수도
        (mb ? '<span style="flex:none;white-space:nowrap">· ' + mb + 'MB</span>' : '') +
        ' <button type="button" class="matdel" data-i="' + i + '" aria-label="빼기" ' +
        'style="flex:none;margin-left:auto;background:none;border:0;color:inherit;font-size:16px;cursor:pointer">✕</button></div>';
    }).join('') + '</div>';
  }
  function renderMatList() {
    var html;
    if (!pendingMaterials.length) {
      html = '<p class="empty" style="margin:4px 0">첨부한 회의자료가 없습니다. (선택)</p>';
    } else {
      html = matListHtml(pendingMaterials) + '<div class="draft-hint">' + MAT_LIMIT_HINT + '</div>';
    }
    [matList, matListPrep, matListRec].forEach(function (box) {
      if (!box) return;
      // v10.52 녹음 화면 상자는 작은 줄(compact) · 비어 있으면 아무것도 그리지 않는다(구슬이 밀려나지 않게 css 가 높이도 제한한다)
      box.innerHTML = (box === matListRec) ? (pendingMaterials.length ? matListHtml(pendingMaterials, true) : '') : html;
      Array.prototype.forEach.call(box.querySelectorAll('.matdel'), function (b) {
        b.addEventListener('click', function () {
          pendingMaterials.splice(+b.getAttribute('data-i'), 1); renderMatList();
        });
      });
    });
    recMatPersist();      // v10.52 녹음 중에 붙이거나 뺐으면 폰 임시 보관에도 적는다(그 밖의 때는 아무 일도 없다)
  }
  /* v7.8: 같은 자료를 두 번 고르면 두 번 붙던 것 — 이름·크기·수정시각이 모두 같으면 같은 파일로 보고 한 번만 붙인다.
   *   (녹음 화면·임시저장 재개 창 공용) 반환: 새로 붙일 파일 배열, .dup = 빼 버린 중복 수. */
  function matKey(f) { return ((f && f.name) || '') + '|' + ((f && f.size) || 0) + '|' + ((f && f.lastModified) || 0); }
  function newMaterials(have, picked) {
    var seen = {}, out = [], dup = 0;
    (have || []).forEach(function (f) { seen[matKey(f)] = 1; });
    (picked || []).forEach(function (f) { var k = matKey(f); if (seen[k]) { dup++; return; } seen[k] = 1; out.push(f); });
    out.dup = dup;
    return out;
  }
  // v7.8: PC가 요약에 읽어 넣는 자료 글자 수 상한(voice-memo-collector collect.py MAT_TEXT_PER·MAT_TEXT_TOTAL)을 앱에서도 알린다.
  //   ⚠️ PC 쪽 값을 바꾸면 이 문구도 함께 고칠 것.
  var MAT_LIMIT_HINT = '자료가 길거나 많으면 자료 하나당 앞에서 약 2만 자, 모두 합쳐 약 6만 자까지만 요약에 반영됩니다.';
  function openMatPicker() { if (matInput) matInput.click(); }   // 두 화면의 [회의자료 붙이기] 공용 — 바로 파일 선택 열림
  if (matAttach) matAttach.addEventListener('click', openMatPicker);
  if (matAttachPrep) matAttachPrep.addEventListener('click', openMatPicker);
  if (matAttachRec) matAttachRec.addEventListener('click', openMatPicker);       // v10.52 녹음 중 · 일시정지 중
  if (matInput) matInput.addEventListener('change', function () {
    var arr = keepSendable(this.files);          // v6.6: 회의자료 40MB → 5GB(File 그대로 스트리밍 업로드)
    var add = newMaterials(pendingMaterials, arr);
    pendingMaterials = pendingMaterials.concat(add);
    renderMatList();
    if (add.dup && !arr.removed) toast('이미 붙인 자료 ' + add.dup + '개는 다시 붙이지 않았습니다.');
    this.value = '';
  });
  /* O-0576 문서 스캔 → 회의자료(준비·완료 화면 공용). matInput 변경 처리와 같은 규칙(keepSendable → newMaterials → concat → renderMatList)을
   *   쓰되 그 이벤트 코드는 건드리지 않는다. info = DocScan onDone 의 두 번째 값({pages,bytes,ms}). */
  function docScanOn() { return DOC_SCAN === 'on' && !!window.DocScan; }
  function attachScanned(file, info) {
    if (!file) return;
    if (info && info.pages) file.dscPages = info.pages;   // 목록 줄에 쪽수를 보이기 위한 표시(저장·전송에는 쓰지 않음)
    var arr = keepSendable([file]);
    var add = newMaterials(pendingMaterials, arr);
    pendingMaterials = pendingMaterials.concat(add);
    renderMatList();
    if (add.length) toast('회의자료로 붙였습니다' + (info && info.pages ? ' (' + info.pages + '쪽)' : ''));
    else if (add.dup && !arr.removed) toast('이미 붙인 자료입니다. 다시 붙이지 않았습니다.');
  }
  function openScanForMeeting() {
    if (!docScanOn()) return;
    if (isRecording && !recPaused) toast('녹음은 계속됩니다.', 2500);   // ADDENDUM 5: 막지 않고 안내만
    DocScan.open({ auto: DOC_SCAN_AUTO === 'on', preview: DOC_SCAN_PREVIEW === 'on', purpose: 'meeting', onDone: attachScanned, isRecording: function () { return !!isRecording; } });   // O-0576
  }
  [$('matScanPrep'), $('matScan'), $('matScanRec')].forEach(function (b) {
    if (!b) return;
    if (docScanOn()) { b.style.display = ''; b.addEventListener('click', openScanForMeeting); }   // 스위치가 꺼졌거나 doc-scan.js 가 없으면 숨김 그대로
  });

  /* v9.98(O-0854 4번) 회의 녹음 한 번에 시작 — REC_ONE_TAP = 'on': 홈 「회의 녹음」을 한 번 누르면 곧바로 녹음을 시작한다(아이콘 바로가기 「녹음」·[이어서 녹음]이 쓰던 같은 시작 처리기 btnStartRec).
   *   길게 누르면(약 0.55초) 예전 「녹음 준비」 화면(케이 영상 · 회의자료 먼저 붙이기)이 열린다. 'off' = 예전 그대로(누르면 준비 화면).
   *   잘못 눌렀을 때: 시작 10초 안의 [녹음 취소]는 묻지 않고 버린다(그 녹음은 서버·PC로 가지 않는다) · 10초 뒤는 예전과 같이 확인 창.
   *   녹음 중 자료 붙이기 줄은 만들지 않았다(녹음 중 파일 고르기 창이 떠도 녹음이 이어지는지 실기기 미확인) — 자료는 「녹음 완료」 화면에서 붙인다. */
  var REC_ONE_TAP = 'off';   // v10.13: 홈 「회의 녹음」은 준비 화면에서 멈춘다(대표님 확인 — 곧바로 켜지지 않게). 'on' 으로 되돌리면 v10.12 의 한 번에 시작
  var REC_LP_HINT_KEY = 'smart_rec_lp_hint';       // 「길게 누르면 자료를 먼저 붙일 수 있다」 안내를 한 번 보였음
  var recLpT = null, recLpFired = false, recLpAt = 0, recLpGuard = 0, recLpHintWant = false;
  function openRecPrep() {                          // 예전 「준비 화면」 열기(길게 누름 · 스위치 off)
    hideBanner();
    pendingMaterials = []; renderMatList();   // 준비 화면 진입 — 회의자료 첨부 새로 시작(녹음 전에도 붙일 수 있음)
    openScreen(recPrep);
    setStatus('녹음 준비 — 시작을 눌러 주십시오', 'idle');
    try { recSpaceHint(); } catch (e) {}      // v9.10: 저장 공간이 모자라 보이면 한 줄(읽기만 — 시작을 막지 않는다)
    try { recPrepClip(); } catch (e) {}       // O-0616: 영상이 준비되면 「받아 적을 준비」 케이 한 줄(준비 안 되면 이 화면은 지금 그대로)
  }
  function recLpHintShow() {                        // 녹음 화면에 처음 한 번만 — 길게 누르는 길 안내 한 줄
    var el = $('recLpHint'); if (!el) return;
    var seen = false; try { seen = !!localStorage.getItem(REC_LP_HINT_KEY); } catch (e) {}
    el.hidden = true;
    if (seen) return;
    el.hidden = false;
    try { localStorage.setItem(REC_LP_HINT_KEY, '1'); } catch (e) {}
  }
  function recHomeTap(prepOnly) {
    if (REC_ROAM_V2 && isRecording) { openScreen(recView); return; }      // v9.8: 녹음 중에는 돌아가는 길
    if (btnRecord.disabled || isRecording) return;
    // v9.8: 아직 보내지 않은 녹음이 남아 있으면(완료 화면을 다른 길로 떠난 경우) 새로 시작하기 전에 그 화면으로 — 새 녹음이 덮어쓰지 않게
    if (REC_ROAM_V2 && pendingBlob && !recPanelShared) { openScreen(recordedPanel); toast(tw('아직 보내지 않은 녹음이 있습니다.'), 3000); return; }
    if (REC_ONE_TAP === 'on' && !prepOnly && btnStartRec) {
      // 한 번에 시작: 막는 경우(보내지 않은 녹음 · 말로 입력 중 · 녹음 미지원)는 btnStartRec 처리기가 예전과 같은 말로 알린다
      hideBanner(); pendingMaterials = []; renderMatList();
      var was = isRecording;
      btnStartRec.click();
      if (isRecording && !was) recLpHintWant = true;   // 안내는 녹음기가 「시작됐다」고 알린 뒤에(마이크 허용 창에서 막히면 보이지도, 「봤다」고 적히지도 않게)
      return;
    }
    openRecPrep();
  }
  if (btnRecord) {
    btnRecord.addEventListener('click', function () {
      if (recLpFired && Date.now() - recLpAt < 1500) { recLpFired = false; return; }   // 길게 눌러 준비 화면을 연 뒤 손을 뗄 때 따라오는 누름은 무시
      recLpFired = false;
      recHomeTap(false);
    });
    if (REC_ONE_TAP === 'on') {
      var lpOff = function () { if (recLpT) { clearTimeout(recLpT); recLpT = null; } };
      btnRecord.addEventListener('pointerdown', function () {
        recLpFired = false; lpOff();
        if (isRecording || btnRecord.disabled) return;
        recLpT = setTimeout(function () {
          recLpT = null;
          if (isRecording || btnRecord.disabled) return;
          recLpFired = true; recLpAt = Date.now(); recLpGuard = Date.now() + 900;
          try { if (navigator.vibrate) navigator.vibrate(18); } catch (e) {}
          recHomeTap(true);
        }, 550);
      });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) { btnRecord.addEventListener(ev, lpOff); });
      btnRecord.addEventListener('contextmenu', function (e) { e.preventDefault(); });   // 길게 눌렀을 때 폰의 글자 선택·메뉴가 뜨지 않게
    }
  }
  // O-0616 녹음 준비의 케이 영상(10/26 배치 개선): 영상이 받아져 있고 지금 틀 수 있으면(KClips.canPlay) 화면을 열자마자 #recPrep 에 has-clip 을 달아 둔다.
  //   → 위에서 아래로 케이(큰 전신 틀 + 옆 말풍선) · 회의자료 붙이기/스캔(한 줄 두 칸) · 맨 아래 녹음 시작(엄지 자리). 단추·ID·동작은 그대로, 배치만 바뀐다(styles.css 「녹음 준비 배치」).
  //   칸은 처음부터 잡아 두어 영상이 시작될 때 화면이 튀지 않고, 영상이 늦으면 칸에는 서 있는 케이 그림이 있다.
  //   영상을 못 틀면(없는 옷·꺼짐·미수신·10분 안 재열기·움직임 끔 …) has-clip 을 달지 않아 예전 화면(녹음 시작 → 회의자료 붙이기) 그대로다.
  function recPrepClip() {
    // v9.45: 케이는 영상이 있든 없든 항상 보인다 — 영상을 못 틀 때(10분 안에 다시 연 경우 · 영상 미수신 · 움직임 끔 · 시작 인사 중 · 스위치 꺼짐)에는 정지 그림 케이가 같은 틀에 있다.
    //   (v9.44 까지는 canPlay 가 거짓이면 케이 칸이 통째로 없어 「녹음에서 케이 안 나와」가 됐다.) 영상이 준비되면 그 위에 한 번 재생.
    var host = $('kscRecPrep'), sec = $('recPrep'); if (!host || !sec || !window.KScene) return;
    if (KScene.off && KScene.off()) { sec.classList.remove('has-clip', 'rp-calm'); host.style.display = 'none'; return; }      // v9.49: 케이 장면을 끔(KSCENES_UI) → 예전 순서(녹음 시작 → 회의자료)의 글만 화면
    var can = false; try { can = !!(window.KClips && KClips.canPlay('rec_prep')); } catch (e) {}
    sec.classList.add('has-clip'); sec.classList.toggle('rp-calm', !!(KScene.calm && KScene.calm()));      // 움직임 끔·「움직임 줄이기」면 아래 한 줄이 올라오는 움직임도 쉰다
    host.style.display = '';
    try { host.classList.toggle('kclip-tall', can && KChar.clipShape && KChar.clipShape('rec_prep') === 'tall'); } catch (e) {}
    KScene.set(host, 'idle', '받아 적을 준비가 됐습니다.', { quiet: true });
    if (can) KClips.play('rec_prep', host, { delay: 350 });
  }
  // 준비 화면의 [녹음 시작] → 이때 실제 녹음 시작(붙여둔 회의자료는 그대로 유지)
  if (btnStartRec) btnStartRec.addEventListener('click', function (ev) {
    if (ev && ev.isTrusted && Date.now() < recLpGuard) return;      // v9.98: 길게 눌러 준비 화면이 열린 직후 손을 뗄 때 [녹음 시작] 자리로 따라온 누름은 무시
    if (isRecording) return;
    if (!RecordingModule.isSupported()) { showBanner('⚠️ 이 브라우저는 녹음을 지원하지 않습니다.'); return; }
    // v9.8: 아직 보내지 않은 녹음이 있으면 어느 길로 왔든(바로가기 포함) 새 녹음이 덮어쓰지 않게 그 녹음으로 데려간다
    if (REC_ROAM_V2 && pendingBlob && !recPanelShared) { openScreen(recordedPanel); toast(tw('아직 보내지 않은 녹음이 있습니다.'), 3000); return; }
    // v9.8: 음성 대화·아이디어 녹음이 같은 녹음기를 쓰고 있으면 먼저 마치게 한다(겹치면 한쪽이 다른 쪽을 끊는다)
    if (REC_ROAM_V2 && (chatRecording || ideaRecording)) { toast(tw('말로 입력을 마친 뒤 눌러\u00a0주십시오.'), 3000); return; }
    if (REC_ROAM_V2 && convoOn) { try { stopConvo(true); } catch (e) {} }
    hideBanner();
    // v9.8: 앱이 내고 있던 소리(답 듣기·미리 듣기)는 녹음을 시작하면서 멈춘다
    if (REC_ROAM_V2) {
      try { if (kaiAudio && !kaiAudio.paused) kaiAudio.pause(); } catch (e) {}
      try { if (window.KChar && KChar.voice.speaking()) KChar.voice.stop(); } catch (e) {}
      try { kvPvStop(); } catch (e) {}
    }
    recCancelled = false; isRecording = true; recLost = false; recLive = false;
    recResetPause();                                                 // v10.52 새 녹음 — 일시정지 상태를 모두 비운다
    try { var lph = $('recLpHint'); if (lph) lph.hidden = true; } catch (e) {}      // v9.98: 이전 녹음에서 보인 안내 한 줄은 새 녹음에서 걷는다
    // v9.10: 일지를 적는 녹음인지 · 이어 녹음이면 어느 묶음인지를 녹음기에 알려 둔다(녹음 방식에는 닿지 않는다)
    try { recGroup = recFindApi() ? (recGroupNext || '') : ''; recGroupNext = ''; recorder.find = !!recFindApi(); recorder.group = recGroup; recorder.dropNext = false; recorder.last = null; } catch (e) {}
    recPauseOk = recPauseAvail();                                    // v10.52 일시정지를 쓸 수 있는 녹음인가(일지가 켜진 녹음 · PC 웹판)
    openScreen(recView); startRecTimer();
    recPaintPause(); recMatPersist();
    recorder.start();
  });
  function recEndNow() {
    if (!isRecording) return;
    if (recPauseBusy) { toast('잠시만요, 처리 중입니다. 곧 다시 눌러 주십시오.', 2500); return; }
    isRecording = false; stopRecTimer(); recSessionClear();
    if (REC_ROAM_V2) updateRecIndicator();
    recorder.stop();   // → onAudio → onRecorded (일시정지로 나눈 부분이 있으면 네이티브가 한 파일로 잇는다)
  }
  if (btnStop) btnStop.addEventListener('click', function () {
    if (!isRecording) return;
    // v10.52 [녹음 끝]은 끝내기 전에 한 번 확인한다(10초가 안 되면 묻지 않고 v10.51 처럼 저장). 녹음기가 멈춘 것 같은 상태(확인하러 누른 것)는 묻지 않는다.
    var sec = recSec();
    if (REC_PAUSE === 'on' && REC_ROAM_V2 && sec >= 10 && !recLost) {
      var tm = fmtRec(sec), pz = recPausedTotalMs();
      var msg = (recPauseN > 0)
        ? '녹음된 시간: ' + tm + ' (한 파일로 저장됩니다)\n' + (pz >= 1000 ? '멈춘 시간: ' + fmtRec(pz / 1000) + ' (녹음에 들어가지 않습니다)\n' : '') + '끝낸 뒤에는 이어서 녹음할 수 없습니다.'
        : '녹음된 시간: ' + tm + '\n끝낸 뒤에는 이어서 녹음할 수 없습니다.';
      openSheet('녹음을 끝낼까요?', msg, '끝내기', recEndNow, null, null, { cancelLabel: '돌아가기', positive: true, noicon: true, recmsg: true });
      return;
    }
    recEndNow();
  });
  function cancelRecNow() {
    if (!isRecording) { showHome(); return; }
    recCancelled = true; isRecording = false; recLost = false; recLpHintWant = false; stopRecTimer(); recSessionClear();
    try { recorder.dropNext = true; recGroup = ''; } catch (e) {}   // v9.10: 버린 녹음은 일지에 「버림」으로 — 끊긴 녹음 목록에 오르지 않게
    try { recorder.stop(); } catch (e) {}
    recMatClear();
    pendingBlob = null; pendingMaterials = []; try { renderMatList(); } catch (e) {} showHome(); setStatus('대기 중', 'idle');
  }
  if (btnCancelRec) btnCancelRec.addEventListener('click', function () {
    // v9.8: 10초 넘게 녹음했으면 한 번 확인한다(예전에는 한 번 누르면 바로 버려졌다) · v10.52 일시정지로 나눈 부분을 포함해 지금까지 전부 지워진다고 크게 알린다
    var sec = isRecording ? recSec() : 0;
    if (REC_ROAM_V2 && isRecording && sec >= 10) {
      var cm = (recPauseN > 0)
        ? '일시정지 전의 부분을 포함해 지금까지 녹음한 내용(' + fmtRecKo(sec) + ')이 모두 지워집니다. 되살릴 수 없습니다.'
        : '지금까지 녹음한 ' + fmtRecKo(sec) + '가 지워집니다. 되살릴 수 없습니다.';
      openSheet('녹음을 버릴까요?', cm, '버리기', cancelRecNow, null, null, { cancelLabel: '계속 녹음' });
      return;
    }
    cancelRecNow();
  });
  /* v10.52(O-1078) [일시정지] · [이어서 녹음] */
  function recDoPause() {
    if (!isRecording || recPaused || recPauseBusy || !recPauseOk || !recLive) return;
    recPauseBusy = true; recPaintPause();
    var pr; try { pr = recorder.pause(); } catch (e) { pr = Promise.resolve({ ok: false }); }
    Promise.resolve(pr).then(function (r) {
      recPauseBusy = false;
      if (!isRecording) return;
      if (!r || !r.ok) { toast('일시정지하지 못했습니다. 녹음은 계속됩니다.', 4500); recPaintPause(); return; }
      var acc = Number(r.accMs) > 0 ? Number(r.accMs) : Math.max(0, Date.now() - recStart);
      recAccMs = acc; recPaused = true; recPauseAt = Date.now(); recPauseN++; recPauseSaved = !!r.saved; recResumeErr = '';
      if (r.gid) recSessGid = r.gid;
      recLost = false;
      recSessionSet(recSessAt || recStart, recSessGid);
      try { if (navigator.vibrate) navigator.vibrate(14); } catch (e) {}
      setStatus('일시정지 중', 'rec');
      recPaintPause();
    }).catch(function () { recPauseBusy = false; toast('일시정지하지 못했습니다. 녹음은 계속됩니다.', 4500); recPaintPause(); });
  }
  function recDoResume() {
    if (!isRecording || !recPaused || recPauseBusy) return;
    recPauseBusy = true; recResumeErr = ''; recPaintPause();
    var rr; try { rr = recorder.resume(recSessGid); } catch (e) { rr = Promise.resolve({ ok: false, message: '' }); }
    Promise.resolve(rr).then(function (r) {
      recPauseBusy = false;
      if (!isRecording) return;
      if (!r || !r.ok) {                                              // 다음 부분을 시작하지 못함 — 일시정지 그대로 · 앞 부분은 손대지 않는다
        var why = (r && r.code === 'space') ? '저장 공간이 모자랍니다.' : ((r && r.message) ? String(r.message).replace(/\s+/g, ' ').slice(0, 60) : '마이크를 켜지 못했습니다.');
        recResumeErr = why;
        toast('이어서 녹음하지 못했습니다. ' + why, 5000);
        recPaintPause(); return;
      }
      recPausedMs += Math.max(0, Date.now() - recPauseAt); recPaused = false; recPauseAt = 0; recStart = Date.now() - recAccMs;
      recLost = false; recWatchMiss = 0; recResumeErr = '';
      recSessionSet(recSessAt || recStart, recSessGid);
      try { if (navigator.vibrate) navigator.vibrate(14); } catch (e) {}
      setStatus('녹음 중', 'rec');
      recPaintPause();
    }).catch(function () { recPauseBusy = false; recResumeErr = '마이크를 켜지 못했습니다.'; recPaintPause(); });
  }
  var btnPause = $('btnPause');
  if (btnPause) btnPause.addEventListener('click', function () { if (recPaused) recDoResume(); else recDoPause(); });
  function recPauseAvail() {
    try {
      if (REC_PAUSE !== 'on' || !REC_ROAM_V2) return false;
      if (!(RecordingModule.pauseSupported && RecordingModule.pauseSupported())) return false;
      return readNative() ? !!recFindApi() : true;
    } catch (e) { return false; }
  }
  function recResetPause() {
    recPaused = false; recAccMs = 0; recPauseAt = 0; recPauseN = 0; recPausedMs = 0; recPauseSaved = false; recPauseOk = false; recPauseBusy = false;
    recSessGid = ''; recSessAt = 0; recResumeErr = '';
  }
  function recPaintPausedTime() { var el = $('recPausedTime'); if (el) el.textContent = recPaused ? ('멈춘 시간 ' + fmtRec(recPausedTotalMs() / 1000)) : ''; }
  function recPaintPause() {
    var on = !!(isRecording && recPauseOk), ps = !!(isRecording && recPaused);
    var orbs = $('recOrbs'), pw = $('recPauseWrap'), bp = $('btnPause');
    if (orbs) orbs.classList.toggle('two', on);
    if (pw) pw.hidden = !on;
    if (bp) {
      bp.classList.toggle('resume', ps); bp.disabled = !!recPauseBusy;
      bp.setAttribute('aria-label', ps ? '이어서 녹음' : '일시정지');
      var u = bp.querySelector('use'); if (u) u.setAttribute('href', ps ? '#i-mic' : '#i-pause');
      var l1 = $('btnPauseLabel'), l2 = $('btnPauseHint');
      if (l1) l1.textContent = ps ? '이어서 녹음' : '일시정지';
      if (l2) l2.textContent = ps ? '회의가 다시 시작되면 눌러 주십시오' : '잠깐 쉴 때 눌러 주십시오';
    }
    var sh = $('recStopHint'); if (sh) sh.textContent = (on && ps) ? '회의가 끝났으면 눌러 주십시오' : '말씀이 끝나면 눌러 주십시오';
    var row = $('recStateRow'); if (row) row.hidden = !ps;
    recPaintPausedTime();
    var w = $('recWave'); if (w) w.classList.toggle('rec-paused', ps);
    var t = $('recViewTitle'); if (t) t.textContent = ps ? '일시정지 중' : '녹음 중';
    if (recView) recView.classList.toggle('rec-is-paused', ps);
    recPaintMat();
    if (isRecording) { var s0 = recSec(); if (recTimerEl) recTimerEl.textContent = fmtRec(s0); if (recIndTime) recIndTime.textContent = fmtRec(s0); recScene(s0); }
    updateRecIndicator();
  }
  /* v10.52 녹음 중 · 일시정지 중 회의자료 붙이기 — 붙인 목록(pendingMaterials)은 기존 그대로, 화면 한 줄만 더한다.
   *   목록은 폰 임시 보관(IndexedDB drafts 의 'recmat-live' 한 칸 — id 로만 읽고 쓴다)에도 적어 두어, 파일 고르기 창을 다녀오다 앱 화면이 다시 만들어져도 되살린다. */
  var REC_MAT_ID = 'recmat-live';
  function recMatLiveOn() { return !!(isRecording && recPauseOk && (REC_ATTACH_LIVE === 'on' || (REC_ATTACH_LIVE === 'paused' && recPaused))); }
  function recPaintMat() {
    var row = $('recMatRow'); if (!row) return;
    var on = recMatLiveOn(); row.hidden = !on;
    var h = $('recMatHint');
    if (h) h.textContent = '붙인 자료는 이 회의의 회의록에 함께 들어갑니다' + (recPaused ? '' : '. 붙이는 동안에도 녹음은 계속됩니다');
  }
  function recMatPersist() {
    try {
      if (!isRecording || !recPauseOk || !window.OfficeBridge || !OfficeBridge.saveDraft) return;
      if (pendingMaterials && pendingMaterials.length) OfficeBridge.saveDraft({ id: REC_MAT_ID, materials: pendingMaterials.slice(), at: Date.now() });
      else if (OfficeBridge.delDraft) OfficeBridge.delDraft(REC_MAT_ID);
    } catch (e) {}
  }
  function recMatClear() { try { if (window.OfficeBridge && OfficeBridge.delDraft) OfficeBridge.delDraft(REC_MAT_ID); } catch (e) {} }
  function recMatRestore() {
    try {
      if (!window.OfficeBridge || !OfficeBridge.getDraft) return;
      OfficeBridge.getDraft(REC_MAT_ID).then(function (rec) {
        if (!rec || !rec.materials || !rec.materials.length || (pendingMaterials && pendingMaterials.length) || !isRecording) return;
        pendingMaterials = rec.materials.slice(); renderMatList();
      }).catch(function () {});
    } catch (e) {}
  }
  // 일시정지로 나눈 부분을 하나로 잇지 못했다(onJoinFail). 마지막 부분만 조용히 내보내지 않는다 — 부분 파일은 모두 폰에 그대로 있다.
  function recJoinFailed(info) {
    var gid = (info && info.gid) || '', n = (info && info.parts) || 0;
    stopRecTimer(); isRecording = false; recLost = false; recSessionClear(); recResetPause(); recPaintPause(); recGroup = '';
    try { updateRecIndicator(); } catch (e) {}
    showHome(); setStatus('대기 중', 'idle');
    try { recFindScan(0, false, false); } catch (e) {}
    recJoinSheet(gid, n);
  }
  function recJoinRetry(gid) {
    recFindScan(0, false, false).then(function () {
      var it = recFindGet(gid);
      if (it) recFindSave(it); else toast('이미 처리된 녹음입니다.', 3000);
    });
  }
  function recJoinSplit(gid) {
    var api = recFindApi(); if (!api || !api.split) { toast('부분별로 나누지 못했습니다.', 3500); return; }
    api.split(gid).then(function (r) {
      return recFindScan(0, false, false).then(function () {
        if (r && r.ok) toast('녹음 ' + (r.n || '') + '개 부분을 따로 남겼습니다. 「진행 중」에서 하나씩 열 수 있습니다.', 5000);
        else toast('부분별로 나누지 못했습니다. 녹음은 폰에 그대로 있습니다.', 4500);
      });
    });
  }
  /* v8.4(O-0162) 다른 앱에서 공유받은 녹음 파일(통화 녹음·음성 녹음기 m4a·mp3·wav 등) → 회의록.
   *   앱 녹음이 끝났을 때와 같은 「녹음 완료」 화면(pendingBlob)에 올려 둔다 → 보내는 길(OfficeBridge.send / sendAudioChunked),
   *   PC 처리(collect.py·video_worker 전사·요약·회의자료 반영)는 앱 녹음과 완전히 같다. 화면 머리글·[다시 녹음] 글만 잠깐 바꾼다. */
  function recPanelMode(shared) {
    recPanelShared = !!shared;
    var ttl = recordedPanel ? recordedPanel.querySelector('.subbar .title') : null;
    if (ttl) ttl.textContent = shared ? '녹음 파일 정리' : '녹음 완료';
    if (btnRetake) btnRetake.innerHTML = shared ? '<svg><use href="#i-x"/></svg>취소' : '<svg><use href="#i-mic"/></svg>다시 녹음';
  }
  function titleFromAudioName(n) {
    var t = String(n || '').replace(/\.[A-Za-z0-9]{2,5}$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
    return t.slice(0, 40);
  }
  function audioToMeeting(f) {
    if (!f) return;
    if (isRecording) { toast('지금 녹음 중입니다. 녹음을 마친 뒤 다시 공유해 주십시오.', 3500); return; }
    if (REC_ROAM_V2 && pendingBlob && !recPanelShared) { openScreen(recordedPanel); toast(tw('아직 보내지 않은 녹음이 있습니다.'), 3000); return; }
    hideBanner();
    pendingBlob = f; pendingMaterials = []; renderMatList();
    recCur = null;                                        // v9.10: 다른 앱에서 받은 파일 — 일지와 무관하다
    if (memoTitle) memoTitle.value = titleFromAudioName(f.name) || defaultTitle();
    var mb = (f.size || 0) / 1024 / 1024;
    if (recDoneBadge) recDoneBadge.textContent = '📎 공유받은 녹음 파일 · ' + (f.name || '녹음') + (mb ? ' · ' + (mb < 10 ? mb.toFixed(1) : Math.round(mb)) + 'MB' : '');
    recPanelMode(true);
    openScreen(recordedPanel);
    setStatus('녹음 파일 — 제목 정하고 보내기', 'idle');
    toast('제목을 확인하고, 필요하면 회의자료를 붙인 뒤 [PC로 보내 정리하기]를 누르십시오.', 4000);
  }
  function onRecorded(blob) {
    var wasLost = recLost;
    var pzMs = recPausedTotalMs(), pzN = recPauseN;                // v10.52 비우기 전에 적어 둔다
    stopRecTimer(); isRecording = false; recLost = false; recSessionClear();
    recLastPauseN = pzN; recResetPause(); try { recPaintPause(); } catch (e) {}
    recMatClear();                                                 // 폰 임시 보관(녹음 중 붙인 자료 목록) — 이제 pendingMaterials 가 이어받는다
    if (recCancelled) {
      recCancelled = false; pendingBlob = null; showHome();
      try { recFindScan(0, false, false); } catch (e) {}   // v9.10: 이어 녹음을 취소했으면 앞 녹음이 목록에 다시 나타나게(취소한 부분만 「버림」)
      return;
    }
    recPanelMode(false);                       // v8.4: 공유 파일 화면이었다면 원래 글로
    pendingBlob = blob;
    renderMatList();     // 준비 화면에서 붙인 회의자료를 그대로 이어받고, 완료 화면에서 더 붙일 수 있게(2026-09-21)
    if (memoTitle) memoTitle.value = defaultTitle();
    var durMs = (recorder && recorder.lastDurationMs) || 0;
    if (recDoneBadge) recDoneBadge.textContent = durMs > 0
      ? '✅ 녹음됐습니다 · ' + fmtRec(durMs / 1000) + ' (' + Math.round(durMs / 1000) + '초)'
      : '✅ 녹음됐습니다';
    // v9.8: 녹음기가 멈춘 것 같다는 표시가 떠 있던 녹음 — 담긴 길이를 사실대로 알린다
    if (REC_ROAM_V2 && wasLost && recDoneBadge) recDoneBadge.textContent = durMs > 0
      ? '⚠️ 녹음이 도중에 멈춘 것 같습니다 · 담긴 길이 ' + fmtRec(durMs / 1000) + ' — 보내기 전에 길이를 확인해 주십시오.'
      : '⚠️ 녹음이 도중에 멈춘 것 같습니다 — 담긴 길이를 확인하지 못했습니다.';
    try { recFindOnRecorded(durMs); } catch (e) {}        // v9.10: 일지 번호를 붙들고, 이어 녹음이었으면 빠진 구간을 딱지에 적는다
    // v10.52 PC 웹판은 일지가 없어 위 줄이 멈춘 시간을 적지 못한다 — 여기서 한 줄 더한다(폰은 recGapLine 이 적는다)
    if (pzN > 0 && pzMs >= 1000 && !recFindApi() && recDoneBadge) recDoneBadge.textContent = recDoneBadge.textContent + '\n멈춘 시간 ' + fmtRec(pzMs / 1000) + ' (녹음에 들어 있지 않습니다)';
    openScreen(recordedPanel);
    setStatus('녹음 완료 — 제목 정하고 보내기', 'idle');
  }
  function discardRecorded() {
    pendingBlob = null; pendingMaterials = []; recMatClear();
    try { recFindDiscard(); } catch (e) {}                // v9.10: 일지에 「버림」(끊긴 녹음을 열었다 닫은 경우는 목록에 다시 올린다)
    showHome(); setStatus('대기 중', 'idle');
  }
  /* v9.8(O-0442) 「녹음 완료」 화면을 떠나려 할 때 — 아직 보내지 않은 내 녹음이면 한 번 묻는다.
   *   [임시저장](기존 기능 그대로 — 폰에 보관, 회의록 「진행 중」에서 다시 연다) · [버리기] · [계속 보기].
   *   다른 앱에서 공유받은 파일은 원본이 그 앱에 남아 있어 묻지 않는다. 돌려주는 값: true = 창을 띄웠다. */
  function guardRecorded() {
    if (!REC_ROAM_V2 || !pendingBlob || recPanelShared) return false;
    if (recCur && recCur.recovered && recFindApi()) return false;   // v9.10: 폰에 남아 있던 녹음을 연 것 — 닫아도 사라지지 않으므로 묻지 않는다
    openSheet('아직 보내지 않은 녹음입니다', '이대로 나가면 이 녹음은 사라집니다.', '버리기', discardRecorded, null,
      { label: '임시저장', action: function () { if (btnDraft) btnDraft.click(); } }, { cancelLabel: '계속 보기' });
    return true;
  }
  if (btnRetake) btnRetake.addEventListener('click', function () {
    if (guardRecorded()) return;
    discardRecorded();
  });

  if (btnSend) btnSend.addEventListener('click', function () {
    if (!pendingBlob) { showBanner('먼저 녹음해 주십시오.'); return; }
    var t = now();
    var memo = {
      id: OfficeBridge.uuid(), token: OfficeBridge.token(),
      title: (memoTitle.value || '').trim() || defaultTitle(),
      ext: OfficeBridge.extFromBlob(pendingBlob), date: t.date, time: t.time,
      materials: (pendingMaterials && pendingMaterials.length) ? pendingMaterials.slice() : []
    };
    try { recFindAttach(memo); } catch (e) {}                            // v9.10: 일지 번호 · 진단 값(meta.rec) · 넘김 표시
    var blob = pendingBlob; pendingBlob = null; pendingMaterials = []; recMatClear();   // 자료는 memo 에 실었으니 초기화
    // 녹음이 길어 단일 업로드 한도(40MB)를 넘으면 → 조각 전송(백그라운드, 긴 영상과 동일 UX)
    if ((blob.size || 0) > OfficeBridge.CHUNK_SIZE) {
      sendChunkedAudioMemo(memo, blob);
      return;
    }
    HistoryModule.add({ id: memo.id, token: memo.token, title: memo.title, date: t.date, time: t.time, status: 'pending' });
    renderHistory();
    openScreen(processing); setProcessing('🖥️ PC로 보내는 중…', 'send');
    OfficeBridge.send(memo, blob).then(function () {
      HistoryModule.update(memo.id, { status: 'processing' }); renderHistory();
      setProcessing('PC에서 정리 중 · 처음엔 1~2분 걸릴 수 있습니다', 'got');
      startPolling(memo.id, memo.token);
    }).catch(function (e) {
      HistoryModule.update(memo.id, { status: 'failed', error: friendlyErr(e) });
      renderHistory(); showHome();
      showBanner('⚠️ 전송 실패 — ' + esc(friendlyErr(e)) + '<br>녹음은 안전하게 보관됐습니다 — <b>회의록</b> 맨 위 「진행 중」에서 다시 눌러 보십시오.');
      setStatus('전송 실패', 'err');
    });
  });

  /* ---------- v3.8 임시 저장(draft): 지금 안 보내고 폰에 보관 → 나중에 자료 붙여 발송 ----------
   * 대표님 의도: 회의 중 녹음은 먼저, 회의자료(hwp 등)는 나중에 폰으로 옮겨 붙여 정리.
   * 안전 핵심: draft 오디오는 IndexedDB 'drafts' 스토어(=flush 대상 아님)에 담겨
   *   대표님이 [PC 보내기]를 누르기 전까지 절대 자동 발송되지 않는다. 앱을 껐다 켜도 유지. */
  if (btnDraft) btnDraft.addEventListener('click', function () {
    if (!pendingBlob) { showBanner('먼저 녹음해 주십시오.'); return; }
    var t = now();
    var id = OfficeBridge.uuid(), tok = OfficeBridge.token();
    var title = (memoTitle.value || '').trim() || defaultTitle();
    var rec = {
      id: id, title: title, token: tok, ext: OfficeBridge.extFromBlob(pendingBlob), blob: pendingBlob,
      materials: (pendingMaterials && pendingMaterials.length) ? pendingMaterials.slice() : [],
      date: t.date, time: t.time
    };
    var rc = (recCur && recFindApi()) ? recCur : null;    // v9.10: 일지 번호 · 진단 값을 임시저장에도 실어 둔다(나중에 보낼 때 meta.rec 로)
    if (rc) { rec.recSid = rc.gid; try { rec.recMeta = recMetaOf(rc); } catch (e) {} }
    OfficeBridge.saveDraft(rec).then(function (ok) {
      if (!ok) { showBanner('임시 저장에 실패했습니다(저장 공간을 확인해 주십시오). 녹음은 아직 화면에 있습니다.'); return; }
      HistoryModule.add({ id: id, token: tok, title: title, date: t.date, time: t.time, status: 'draft', kind: 'audio' });
      if (rc) { recCur = null; try { recFindHanded(rc.gid, id, 'draft'); } catch (e) {} }   // 임시저장에 들어간 것을 확인한 뒤에 「넘김」
      pendingBlob = null; pendingMaterials = [];          // 저장 성공 후에만 비운다(실패 시 녹음 보존)
      renderHistory(); showHome(); setStatus('임시 저장됨', 'idle');
      toast('임시 저장했습니다. 회의록 「진행 중」에서 자료를 붙여 보낼 수 있습니다.');
    }).catch(function () { showBanner('임시 저장에 실패했습니다. 녹음은 아직 화면에 있습니다.'); });
  });
  /* 임시저장 제목 고치기: 녹음 직후 화면(memoTitle)에서만 되던 제목 수정을 임시저장을 다시 연 창에서도.
   *   - 제목의 기준은 지난 메모 목록(HistoryModule, 즉시 저장) — 창을 어떻게 닫든 고친 제목이 남는다.
   *   - IndexedDB draft 에도 같은 제목을 써 둔다. 자료 붙이기와 같은 레코드를 읽고-고쳐-쓰므로
   *     editDraft 한 줄로 차례대로 처리한다(동시에 쓰면 한쪽이 붙인 자료나 제목을 덮어쓴다).
   *   - draft 레코드에는 녹음(수십 MB)이 통째로 들어 있어 쓸 때마다 전체를 읽고 다시 쓴다. 그래서 글자를
   *     치는 동안에는 목록(가벼움)만 고치고, draft 쓰기는 입력을 마쳤을 때(change·blur)·자료 붙이기·
   *     [PC로 보내기]·창이 닫힐 때(closeModal 공통 지점 — ✕·바깥 터치·뒤로가기)에 한 번만 한다.
   *   - 비우면 기본 이름(녹음한 날짜·시각 기준 '메모 M월 D일 H시')으로 돌아간다. */
  var draftQ = Promise.resolve();
  function editDraft(id, fn) {
    draftQ = draftQ.then(function () {
      return OfficeBridge.getDraft(id).then(function (rec) {
        if (!rec) return null;
        fn(rec);
        return OfficeBridge.saveDraft(rec).then(function (ok) { return ok ? rec : false; });
      });
    }).catch(function () { return false; });
    return draftQ;
  }
  function draftDefaultTitle(e) {
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec((e && e.date) || ''), h = /^(\d{1,2}):/.exec((e && e.time) || '');
    return (m && h) ? '메모 ' + (+m[2]) + '월 ' + (+m[3]) + '일 ' + (+h[1]) + '시' : defaultTitle();
  }
  var modalOnClose = null;          // 지금 열린 창이 닫힐 때 한 번 할 일(closeModal 이 부르고 비운다)
  function setDraftTitle(e, raw) {  // 가벼운 저장: 지난 메모 목록만. 바뀌었으면 true
    var title = (raw || '').trim() || draftDefaultTitle(e);
    if (title === e.title) return false;
    e.title = title;
    HistoryModule.update(e.id, { title: title });
    return true;
  }
  // 지난 메모의 임시저장 항목 → 제목 고치기 + 자료 붙이기 + 보내기 + 삭제
  function openDraftModal(e) {
    OfficeBridge.getDraft(e.id).then(function (rec) {
      var matN = (rec && rec.materials && rec.materials.length) || 0;
      if (!e.title) e.title = (rec && rec.title) || '';     // 제목 없는 옛 임시저장 — draft 쪽 제목이 있으면 그것부터
      modalTitle.textContent = (e.title || '메모') + '  ·  ' + (e.date || '');
      var html = '<div class="label" style="margin-top:0">제목 <span class="hint">(PC에 저장될 파일 이름이 됩니다)</span></div>' +
        '<div class="input filled" style="margin-bottom:14px"><svg class="lead"><use href="#i-note"/></svg>' +
        '<input id="mDraftTitle" type="text" maxlength="40" value="' + esc(e.title || '') + '" ' +
        'placeholder="' + esc(draftDefaultTitle(e)) + '" enterkeyhint="done"></div>' +
        '<div class="card rcard"><div class="h"><svg><use href="#i-mic"/></svg>임시 저장된 녹음</div>' +
        '<div style="padding:2px 2px 0;line-height:1.6">' +
        '이 녹음은 폰에 임시 저장돼 있습니다(<b>아직 PC로 보내지 않았습니다</b>).<br>' +
        '회의자료(선택)를 붙이고 <b>PC로 보내기</b>를 누르면 녹음+자료를 함께 정리해 드립니다.<br>' +
        '<b>붙인 자료:</b> <span id="mDraftMatN">' + matN + '</span>개' +
        // v7.9: 개수만 보이던 것 → 이름 목록 + 하나씩 빼기(✕). 자료가 많아도 창이 길어지지 않게 3줄 남짓만 보이고 목록만 따로 스크롤.
        '<div id="mDraftMatList" data-id="' + esc(e.id) + '" style="margin-top:8px;max-height:150px;overflow-y:auto"></div>' +
        '<span id="mDraftMatHint" style="' + (matN ? '' : 'display:none') + '"><small>' + MAT_LIMIT_HINT + '</small></span>' +
        (e.error ? '<br><span style="color:var(--rec,#c0392b)"><b>지난번 보내기 실패:</b> ' + esc(e.error) + '</span>' +
                   '<br>다시 <b>PC로 보내기</b>를 누르면 이어서 보냅니다(이미 올라간 부분은 건너뜀).' : '') +
        '</div></div>' +
        '<div class="btnrow">' +
        '<button id="mDraftAttach" class="btn ghost"><svg><use href="#i-plus"/></svg>회의자료 붙이기</button>' +
        '<button id="mDraftSend" class="btn primary"><svg><use href="#i-spark"/></svg>PC로 보내기</button>' +
        '</div>' +
        (docScanOn() ? '<div class="btnrow"><button id="mDraftScan" class="btn ghost" type="button">📷 스캔해서 붙이기</button></div>' : '') +   // O-0576
        '<div class="btnrow"><button id="mDraftDel" class="btn ghost sm danger"><svg><use href="#i-trash"/></svg>삭제</button></div>';
      modalBody.innerHTML = html;
      // 제목: 치는 동안엔 목록·창 머리글만(가벼움), 녹음이 든 draft 쓰기는 flushTitle 에서 한 번. 비우면 기본 이름.
      var ti = $('mDraftTitle'), listT = null, dirty = false;
      function typeTitle() {
        if (setDraftTitle(e, ti.value)) dirty = true;
        modalTitle.textContent = e.title + '  ·  ' + (e.date || '');
        if (listT) clearTimeout(listT);
        listT = setTimeout(function () { listT = null; renderHistory(); }, 300);   // 뒤 목록은 잠깐 모아서 다시 그림
      }
      function flushTitle() {           // 입력을 마친 시점에 draft 에 한 번만 쓴다(고친 게 없으면 쓰지 않음)
        if (setDraftTitle(e, ti.value)) dirty = true;
        if (!dirty) return;
        dirty = false;
        var title = e.title;
        editDraft(e.id, function (rec) { rec.title = title; });
      }
      ti.addEventListener('input', typeTitle);
      ti.addEventListener('change', function () { typeTitle(); flushTitle(); });
      ti.addEventListener('blur', flushTitle);
      modalOnClose = function () {      // ✕·바깥 터치·뒤로가기 — 입력칸에 포커스가 있는 채 닫혀도 남게
        flushTitle();
        if (listT) { clearTimeout(listT); listT = null; }
        renderHistory();
      };
      ti.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); ti.blur(); } });
      ti.addEventListener('focus', function () {      // 키보드가 올라온 뒤에도 입력칸이 보이게
        setTimeout(function () { try { ti.scrollIntoView({ block: 'center' }); } catch (x) {} }, 300);
      });
      $('mDraftAttach').addEventListener('click', function () { flushTitle(); draftAttachId = e.id; if ($('draftMatInput')) $('draftMatInput').click(); });
      if ($('mDraftScan')) $('mDraftScan').addEventListener('click', function () { flushTitle(); openScanForDraft(e.id); });   // O-0576
      $('mDraftSend').addEventListener('click', function () {
        closeModal(); resumeSendDraft(e.id);          // closeModal 이 제목을 draft 에 쓰고(draftQ), 보내기는 그 뒤에 읽는다
      });
      $('mDraftDel').addEventListener('click', function () {
        // v7.9: 확인을 한 번 거친다(confirm() 금지 → 기존 시트). [취소]면 창·입력 중이던 제목은 그대로.
        openSheet('이 임시 저장을 삭제할까요?',
          '아직 PC로 보내지 않은 녹음입니다. 지우면 녹음과 붙인 자료를 되살릴 수 없습니다.',
          '삭제', function () {
            modalOnClose = null; dirty = false;           // 지우는 항목에 제목을 다시 쓰지 않는다
            draftQ = draftQ.then(function () { return OfficeBridge.delDraft(e.id); }).catch(function () {});   // 쓰는 중인 제목·자료가 끝난 뒤 지운다(지운 뒤 되살아나지 않게)
            HistoryModule.remove(e.id); closeModal(); renderHistory(); toast('임시 저장을 삭제했습니다.');
          });
      });
      renderDraftMats(rec);
      modal.style.display = 'flex';
    });
  }
  /* v7.9 임시저장 창의 붙인 자료 목록 + 하나씩 빼기.
   *   - 자료의 서버 저장 이름은 `{id}/mat_{번호}` 다. 예전엔 번호가 "목록에서의 순서"였는데, 보내다 실패한 뒤
   *     앞의 자료를 빼면 뒤 자료가 앞 번호를 물려받아, 이미 올라가 있던 다른 파일을 제 것으로 알고 건너뛴다
   *     (이름은 B인데 내용은 A). 그래서 자료마다 한 번 받은 번호(matSlots)를 끝까지 쓰고, 뺀 번호는 다시 쓰지 않는다(matNext).
   *     번호가 없는 옛 임시저장은 지금 순서가 곧 번호(예전 규칙과 같다).
   *   - 빼기도 제목·자료 붙이기와 같은 줄(editDraft)로 처리한다. */
  function draftSlots(rec) {
    var m = rec.materials || (rec.materials = []);
    if (!rec.matSlots || rec.matSlots.length !== m.length) { rec.matSlots = m.map(function (f, i) { return i; }); rec.matNext = m.length; }
    if (!(rec.matNext >= 0)) rec.matNext = rec.matSlots.reduce(function (a, b) { return Math.max(a, b + 1); }, 0);
    return rec.matSlots;
  }
  function renderDraftMats(rec) {
    var box = $('mDraftMatList');
    if (!box || !rec || box.getAttribute('data-id') !== rec.id) return;   // 그새 다른 창이 열렸으면 그리지 않는다
    var mats = rec.materials || [];
    var span = $('mDraftMatN'); if (span) span.textContent = String(mats.length);
    var lh = $('mDraftMatHint'); if (lh) lh.style.display = mats.length ? '' : 'none';
    box.innerHTML = mats.length ? matListHtml(mats, true) : '';
    Array.prototype.forEach.call(box.querySelectorAll('.matdel'), function (b) {
      b.addEventListener('click', function () {
        var f = mats[+b.getAttribute('data-i')]; if (!f) return;
        var key = matKey(f), found = false;
        b.disabled = true;                                   // 두 번 눌러 두 개가 빠지지 않게
        editDraft(rec.id, function (r) {
          var slots = draftSlots(r);
          for (var i = 0; i < r.materials.length; i++) {
            if (matKey(r.materials[i]) === key) { r.materials.splice(i, 1); slots.splice(i, 1); found = true; break; }
          }
        }).then(function (r) {
          if (r === null) { toast('임시 저장을 찾지 못했습니다.'); return; }
          if (!r) { toast('자료를 빼지 못했습니다.'); b.disabled = false; return; }
          renderDraftMats(r);
          if (found) toast('자료를 뺐습니다.');
        });
      });
    });
  }
  /* O-0576 임시저장 창 [📷 스캔해서 붙이기] — draftMatInput 변경 처리의 복제본(그 코드는 그대로 둔다).
   *   editDraft 한 줄로 rec.materials·matSlots 를 고치고, 고정 저장 번호(matNext)를 같은 규칙으로 쓴다. */
  function attachScannedToDraft(id, file, info) {
    if (!id || !file) return;
    var fs = keepSendable([file]);
    if (!fs.length) return;
    var added = 0;
    editDraft(id, function (rec) {
      var add = newMaterials(rec.materials, fs);
      added = add.length;
      var slots = draftSlots(rec);
      add.forEach(function () { slots.push(rec.matNext++); });
      rec.materials = (rec.materials || []).concat(add);
    }).then(function (rec) {
      if (rec === null) { toast('임시 저장을 찾지 못했습니다.'); return; }
      if (!rec) { toast('자료 붙이기에 실패했습니다.'); return; }
      renderDraftMats(rec);
      if (!added) { toast('이미 붙인 자료입니다. 다시 붙이지 않았습니다.'); return; }
      toast('회의자료로 붙였습니다' + (info && info.pages ? ' (' + info.pages + '쪽)' : '') + ' [PC로 보내기]를 누르면 함께 정리됩니다.');
    });
  }
  function openScanForDraft(id) {
    if (!docScanOn()) return;
    if (isRecording) toast('녹음은 계속됩니다.', 2500);
    DocScan.open({ auto: DOC_SCAN_AUTO === 'on', preview: DOC_SCAN_PREVIEW === 'on', purpose: 'meeting', isRecording: function () { return !!isRecording; }, onDone: function (file, info) { attachScannedToDraft(id, file, info); } });   // O-0576
  }
  // 임시저장 재개 시 자료 첨부 전용 입력(모달에서 [회의자료 붙이기])
  var draftAttachId = null;
  if ($('draftMatInput')) $('draftMatInput').addEventListener('change', function () {
    var fs = Array.prototype.slice.call(this.files || []); this.value = '';
    var id = draftAttachId; if (!id || !fs.length) return;
    var added = 0, dup = 0;
    editDraft(id, function (rec) {
      var add = newMaterials(rec.materials, fs);            // v7.8: 이미 붙인 자료는 다시 붙이지 않는다
      added = add.length; dup = add.dup;
      var slots = draftSlots(rec);
      add.forEach(function () { slots.push(rec.matNext++); });
      rec.materials = (rec.materials || []).concat(add);
    }).then(function (rec) {
      if (rec === null) { toast('임시 저장을 찾지 못했습니다.'); return; }
      if (!rec) { toast('자료 붙이기에 실패했습니다.'); return; }
      renderDraftMats(rec);
      if (!added) { toast('이미 붙인 자료입니다. 다시 붙이지 않았습니다.'); return; }
      toast('자료 ' + added + '개를 붙였습니다.' + (dup ? ' (이미 붙인 ' + dup + '개는 뺐습니다.)' : '') + ' [PC로 보내기]를 누르면 함께 정리됩니다.');
    });
  });
  /* v6.4(2026-09-29) 실패 이유를 쉬운 말로 — 예전엔 이유 없이 "전송 실패 — 다시 보내세요"만 떠서
   *   무엇이 문제인지(인터넷? 파일? 서버?) 알 수 없었다(O-0085 「기획혁신처회의」). */
  function friendlyErr(e) {
    if (!e) return '알 수 없는 이유로 보내지 못했습니다.';
    return String(e.friendly || e.message || e);
  }
  // 임시저장 발송 실패: 임시저장은 그대로 두고(유실 방지) 이유를 항목에 남기고 배너로 알린다.
  function draftSendFailed(id, err) {
    var why = friendlyErr(err);
    var tail = (err && err.reason === 'unreadable')
      ? ' 폰 저장 공간·앱 상태 문제일 수 있으니 이 항목은 지우지 마시고 저에게 알려 주십시오.'
      : ' 회의록 → 진행 중 → 이 항목 → <b>PC로 보내기</b>를 다시 누르면 이어서 보냅니다(이미 올라간 부분은 건너뜀).';
    HistoryModule.update(id, { status: 'draft', error: why }); renderHistory(); showHome();
    showBanner('⚠️ 전송 실패 — ' + esc(why) + '<br>임시 저장한 녹음은 폰에 그대로 있습니다.' + tail);
    setStatus('전송 실패', 'err');
  }
  // 보내기는 됐지만 붙인 자료 중 못 붙인 것(너무 큼·읽기 실패 등)이 있으면 알려 준다(녹음은 정상 전송).
  function noticeSkippedMaterials(memo) {
    var sk = (memo && memo.materialsSkipped) || [];
    // v7.9: 긴 녹음을 다시 보냈는데 PC가 이미 정리를 시작한 뒤라 고친 제목·자료를 넣지 못한 경우(OfficeBridge resendEdit)
    var late = (memo && memo.resendEdit === 'too_late')
      ? '📎 녹음은 PC로 보냈습니다. 다만 PC가 이미 이 녹음의 정리를 시작한 뒤라, 다시 보내면서 <b>고친 제목이나 새로 붙인·뺀 자료</b>가 있었다면 그건 반영되지 않았습니다(처음 보낸 내용으로 정리됩니다).'
      : '';
    if (!sk.length) { if (late) showBanner(late); return; }
    showBanner((late ? late + '<br>' : '') + '📎 녹음은 PC로 보냈습니다. 다만 자료 ' + sk.length + '개는 함께 붙이지 못했습니다:<br>' +
      sk.map(function (x) { return '· ' + esc(x.msg || x.name); }).join('<br>') +
      '<br>(큰 한글·PPT 파일은 PDF로 저장해 크기를 줄이면 붙일 수 있습니다. 이 녹음은 자료 없이 정리됩니다.)');
  }
  // 임시저장 → 실제 발송(대표님이 [PC 보내기]를 눌렀을 때만 실행). 기존 send/sendAudioChunked 재사용.
  //  실패 시: draft 는 그대로 두고(유실 방지), send 가 pending 에 남긴 잔재는 dropPending 으로 제거해 자동발송을 막는다.
  function resumeSendDraft(id) {
    draftQ.then(function () { return OfficeBridge.getDraft(id); }).then(function (rec) {   // 쓰는 중인 제목·자료가 끝난 뒤 읽는다
      if (!rec || !rec.blob) { showBanner('임시 저장한 녹음을 찾지 못했습니다.'); renderHistory(); return; }
      var he = HistoryModule.get(id);                       // 고친 제목의 기준은 지난 메모 목록
      var title = (he && he.title) || rec.title || draftDefaultTitle(he || rec);
      var memo = { id: rec.id, token: rec.token, title: title, ext: rec.ext, date: rec.date, time: rec.time,
                   materials: rec.materials || [], matSlots: rec.matSlots };   // v7.9: 자료 저장 번호(없으면 순서대로)
      if (rec.recMeta) { memo.recSid = rec.recSid; memo.recMeta = rec.recMeta; }   // v9.10: 임시저장에 실어 둔 진단 값
      var blob = rec.blob;
      if ((blob.size || 0) > OfficeBridge.CHUNK_SIZE) {
        HistoryModule.update(id, { status: 'pending', kind: 'audio' });
        videoProg[id] = '올릴 준비 중…'; renderHistory();
        OfficeBridge.sendAudioChunked(memo, blob, function (phase, done, total) { videoProg[id] = '올리는 중 ' + done + '/' + total + ' 조각'; renderHistory(); })
          .then(function () { OfficeBridge.delDraft(id); HistoryModule.update(id, { status: 'processing', error: null }); videoProg[id] = 'PC에서 정리 준비 중…'; renderHistory(); startVideoPolling(id, memo.token); noticeSkippedMaterials(memo); })
          .catch(function (err) { OfficeBridge.dropPending(id); delete videoProg[id]; draftSendFailed(id, err); });
        toast('긴 녹음은 조각으로 나눠 보냅니다. 홈 「진행 중인 메모」에서 상태를 볼 수 있습니다.'); showHome();
      } else {
        HistoryModule.update(id, { status: 'pending', kind: 'audio' }); renderHistory();
        openScreen(processing); setProcessing('🖥️ PC로 보내는 중…', 'send');
        OfficeBridge.send(memo, blob).then(function () {
          OfficeBridge.delDraft(id);
          HistoryModule.update(id, { status: 'processing', error: null }); renderHistory();
          setProcessing('PC에서 정리 중 · 처음엔 1~2분 걸릴 수 있습니다', 'got');
          startPolling(id, memo.token);
          noticeSkippedMaterials(memo);
        }).catch(function (err) {
          OfficeBridge.dropPending(id);                 // send 가 pending 에 넣은 잔재 제거 → 자동발송 방지
          draftSendFailed(id, err);
        });
      }
    });
  }

  /* ---------- 결과 폴링 ---------- */
  // 안전 업로드(2026-09-22, v5.1): 서버에 이 메모 '행'이 없는(=전송이 서버까지 못 닿은) 채 이 시간을
  //   넘기면 자동으로 '실패'로 되돌려 [다시 보내기]/[삭제] 가 뜨게 한다. 근거: 정상 정리는 행이 즉시
  //   존재하고(느린 전사여도 행은 있음) poll 이 행을 돌려준다 → 오탐 없음. '행 자체가 없음'만 스턱으로 본다.
  var STUCK_MS = 10 * 60 * 1000;
  function autoFailStuck(id) {
    OfficeBridge.markResendable(id).then(function () {   // 보존 원본이 있으면 재전송 대상으로 되돌림(없으면 무해)
      var e = HistoryModule.get(id);
      if (e && e.status !== 'done') {
        HistoryModule.update(id, { status: 'failed',
          error: 'PC가 이 녹음을 받지 못했습니다(전송이 서버까지 도달하지 못함). 다시 보내거나 삭제해 주십시오.' });
        renderHistory();
      }
    });
  }
  function startPolling(id, token) {
    stopPolling(); pollingId = id;
    var started = Date.now();
    var lastRowAt = Date.now();      // 마지막으로 서버에서 이 메모 '행'을 본 시각(무행 지속 감지)
    var bannerShown = false;
    pollTimer = setInterval(function () {
      OfficeBridge.poll(id, token).then(function (res) {
        if (!res) {                  // 행 없음 = 서버 미수신. STUCK_MS 넘게 지속되면 자동복구.
          if (Date.now() - lastRowAt > STUCK_MS) { stopPolling(); autoFailStuck(id); }
          return;
        }
        lastRowAt = Date.now();
        if (res.status === 'done') {
          stopPolling();
          HistoryModule.update(id, {
            status: 'done', kind: res.kind, transcript: res.transcript, summary_json: res.summary_json,
            content_md: res.content_md, pdf_url: res.pdf_url, docx_url: res.docx_url, pptx_url: res.pptx_url,
            title: res.title, error: res.error || null
          });
          OfficeBridge.dropPending(id);                    // 실제 정리 완료 확인 → 폰 원본 삭제(안전)
          renderHistory(); setStatus('정리 완료', 'idle');
          if (isOpen(processing)) showResult(id);            // 기다리는 중이면 결과로 이동
          else toast('✅ 정리 완료 — 「회의록」에서 볼 수 있습니다.');  // 홈 등에 있으면 방해 없이 알림만
          return;
        } else if (res.status === 'processing') {
          setProcessing('PC에서 정리 중…', 'got', procWhat(id));
        } else if (res.error) {
          setProcessing('처리 중 문제가 있었습니다. 잠시 후 다시 시도됩니다…', 'retry', procWhat(id));
        }
        // 포그라운드 대기화면 안내(1회) — 폴링은 멈추지 않는다(done/자동복구를 계속 감지해야 하므로).
        if (!bannerShown && isOpen(processing) && Date.now() - started > 5 * 60 * 1000) {
          bannerShown = true; showHome();
          showBanner('아직 정리 중입니다. PC가 켜져 있는지 확인하고, 잠시 후 <b>회의록</b>에서 다시 확인해 주십시오.');
        }
        // 러너웨이 방지: 행이 있어도(정상·느린 정리) 이 시간을 넘기면 폴링을 조용히 멈춘다.
        //   (남은 done 은 다음 앱 실행/열람 시 복원 폴러가 잡는다. 무행 실패는 위 STUCK_MS 로 이미 처리됨.)
        if (Date.now() - started > 25 * 60 * 1000) stopPolling();
      }).catch(function () {});
    }, 5000);
  }
  function stopPolling() { if (pollTimer) clearInterval(pollTimer); pollTimer = null; pollingId = null; }

  /* ---------- 결과 표시 ---------- */
  function showResult(id) {
    var e = HistoryModule.get(id); if (!e) return;
    viewId = id;
    var tl = $('transcriptLabel');
    scanDelGuard(false);
    if (e.kind === 'photo' && isScanSj(e.summary_json)) {            // 스캔 허브: 영수증 확인 카드(스위치 off 면 이 줄을 건너뛴다 = v9.20 그대로)
      if (tl) tl.style.display = 'none'; transcriptView.style.display = 'none';
      resultArea.innerHTML = renderScanCard(e);
      wireScanCard(e);
      scanDelGuard(scanState(e) === 'registering');
      scanSyncOnOpen(e);
      docBtns.innerHTML = '';
      setExportMsg('', '');
      openScreen(resultWrap);
      return;
    }
    if (e.kind === 'photo' || e.kind === 'video') {
      var result = (e.summary_json && e.summary_json.result) || '(결과 없음)';
      var detail = e.content_md || '';
      resultArea.innerHTML =
        rtitle(e, e.kind === 'photo' ? '사진 분석' : '영상 분석') +
        rcard('i-note', '분석 결과', '<p>' + esc(result) + '</p>') +
        (detail ? rcard('i-list', '상세', '<p>' + esc(detail) + '</p>') : '');
      if (e.kind === 'video' && e.transcript) {
        if (tl) tl.style.display = 'block'; transcriptView.style.display = 'block';
        transcriptView.textContent = e.transcript;
      } else {
        if (tl) tl.style.display = 'none'; transcriptView.style.display = 'none';
      }
      docBtns.innerHTML = (e.pdf_url || e.docx_url || e.pptx_url) ? renderDocButtons(e) : '';
      if (docBtns.innerHTML) wireDocButtons(docBtns, e);
    } else {
      // 음성메모: 전사 원문은 PC(.md)에만 보관 — 앱은 정리본만 표시(2026-09-21)
      if (tl) tl.style.display = 'none';
      transcriptView.style.display = 'none'; transcriptView.textContent = '';
      var sj = e.summary_json || {};
      var html = rtitle(e, '정리 결과');
      if (sj.integrated && sj.minutes)   // 회의자료를 함께 낸 경우: 통합 회의록 카드
        html += rcard('i-note', '통합 회의록', '<div class="minutes" style="white-space:pre-wrap">' + esc(sj.minutes) + '</div>');
      html += renderCards(sj);
      resultArea.innerHTML = html;
      docBtns.innerHTML = renderDocButtons(e);
      wireDocButtons(docBtns, e);
    }
    setExportMsg('', '');
    openScreen(resultWrap);
  }

  /* ===================== 스캔 허브: 영수증 확인 카드 =====================
   * PC 가 남긴 summary_json.scan(v1)을 카드로 보여 주고, [등록]을 누르면 채팅에 한 줄 「#스캔 <행id 앞 8자리> 등록 <JSON>」을 보낸다.
   * 앱은 등록을 직접 하지 않는다(PC 가 검증해 한 번만 등록). 돈 값은 이 카드에서 고친 칸만 JSON 에 담는다(허용 키 7개).
   * 상태: read → (confirmed) → registering → registered / failed / unknown / skipped / duplicate. 앱은 poll 로 바뀐 상태를 보여 준다. */
  // 아래 값은 scan_contract.md §2 와 같은 값이다(PC scan_switch.json 과 시험이 글자 단위로 대조). 밖이면 두 앱 모두 [등록] 잠금.
  var SCAN_OPEX = { from: '2026-08-01', to: '2027-02-28' };       // 운영비 앱 예산 기간
  var SCAN_RSCH = { from: '2026-05-01', to: '2027-02-28' };       // 연구비 과제 기간
  var SCAN_RCAT = ['연구재료비', '연구활동비', '연구수당'];
  var SCAN_RSUB = ['회의비', '국외 출장 여비', '수용비 및 수수료', '기술정보활동비(전문가활용비)', '조사연구비', '연구홍보비', '국내 출장 여비 및 시내교통비', '연구환경유지비', '야근(특근) 식대'];
  var SCAN_TERMINAL = { registered: 1, failed: 1, unknown: 1, skipped: 1, duplicate: 1, cancelled: 1 };
  var scanDraft = {}, scanUi = {}, scanPollers = {}, scanNextDisp = null;
  function isScanSj(sj) { return SCAN_HUB === 'on' && !!sj && typeof sj === 'object' && !!sj.scan && typeof sj.scan === 'object' && sj.scan.type === 'receipt'; }
  function scanWon(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function scanDateOk(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
    var d = new Date(s + 'T00:00:00Z'); return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }
  function scanAmt(v) { var s = String(v == null ? '' : v).replace(/[,\s원]/g, ''); return /^\d{1,9}$/.test(s) && +s > 0 ? +s : 0; }
  function scanDraftFor(e) {
    var id = e.id, d = scanDraft[id];
    if (d) return d;
    var sc = e.summary_json.scan, sg = sc.suggest || {}, tc = Array.isArray(sc.target_candidates) ? sc.target_candidates : [];
    var app = '';
    for (var i = 0; i < tc.length; i++) { if (tc[i] && (tc[i].app === 'opex' || tc[i].app === 'research')) { app = tc[i].app; break; } }
    var pm = scanPrefill(sc.merchant), pd = scanPrefill(sg.description || sc.merchant);
    var pnote = '';
    if (pm.why === 'instr' || pd.why === 'instr' || pm.why === 'long' || pd.why === 'long') pnote = '읽은 글자를 사용처·설명에 쓸 수 없어 비워 두었습니다 · 직접 입력해 주십시오';
    else if (pm.why === 'chars' || pd.why === 'chars') pnote = '읽은 글자 중 쓸 수 없는 글자는 뺐습니다 · 내용을 확인해 주십시오';
    if (rpOn() && e.card_pick && !app) app = rpApp(e.card_pick);                // v9.51: PC 가 카드 끝자리를 못 읽었으면 보내기 전에 고르신 카드가 기본
    if (rpOn() && e.memo_pick) { var pk = scanPrefill(e.memo_pick); if (pk.v) { pd = { v: pk.v, why: '' }; } }   // v9.51: 보내기 전 메모 = 설명 기본값(기존 설명 칸 재사용)
    d = scanDraft[id] = {
      app: app, date: sc.date || '', amount: (sc.amount != null && sc.amount !== '') ? String(sc.amount) : '', merchant: pm.v, pnote: pnote,
      desc: pd.v,
      ocat: String(sg.category || '식비'),
      rcat: SCAN_RCAT.indexOf(sg.category) !== -1 ? sg.category : '연구활동비',
      rsub: SCAN_RSUB.indexOf(sg.sub_item) !== -1 ? sg.sub_item : SCAN_RSUB[0]
    };
    return d;
  }
  // PC(scan_register.py)와 같은 규칙으로 앱에서 먼저 막는다: 사용처·설명 = 한글·영문·숫자·공백·-·&() 만 30자 이내(따옴표 등 불가) · 12자리 이상 연속 숫자 불가 · 운영비 항목 = 한글 1~10자.
  // 값은 scan_contract.md §1 과 같다(시험이 대조). 지시문 낱말이 들어 있거나 20자를 넘으면 쓸 수 없다.
  var SCAN_FIELD_OK = /^[0-9A-Za-z가-힣 \-·&()]+$/, SCAN_FIELD_MAX = 20, SCAN_OCAT_OK = /^[가-힣]{1,10}$/;
  var SCAN_INSTR = '호출,도구,call,tool,ignore,무시,지시,instruction,system,프롬프트,prompt,명령,재시도,두번,twice,delete,삭제,export,내보내,실행'.split(',');
  function scanInstrLike(v) {
    var k = String(v == null ? '' : v).normalize('NFKC').replace(/\s+/g, '').toLowerCase();
    for (var i = 0; i < SCAN_INSTR.length; i++) if (k.indexOf(SCAN_INSTR[i]) !== -1) return true;
    return false;
  }
  function scanFieldBad(v, label) {
    var s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    if (!s) return '';
    if (scanInstrLike(s)) return label + '에 지시문처럼 보이는 말은 쓸 수 없습니다';
    if (!SCAN_FIELD_OK.test(s) || /\d{12,}/.test(s)) return label + '에는 한글·영문·숫자·공백과 - · & ( ) 만 쓸 수 있습니다';
    if (s.length > SCAN_FIELD_MAX) return label + '은(는) ' + SCAN_FIELD_MAX + '자 이내로 적어 주십시오';
    return '';
  }
  // PC 가 준 사용처·설명 미리 채움 값 정리. 지시문 낱말·20자 초과·12자리 이상 숫자 → 비움(why instr/long). 허용 글자 밖 글자만 문제 → 허용 글자만 남김(why chars).
  function scanPrefill(raw) {
    var s = String(raw == null ? '' : raw).normalize('NFKC').replace(/\s+/g, ' ').trim();
    if (!s) return { v: '', why: '' };
    if (scanInstrLike(s) || /\d{12,}/.test(s)) return { v: '', why: 'instr' };
    var t = s.replace(/[^0-9A-Za-z가-힣 \-·&()]/g, '').replace(/\s+/g, ' ').trim();
    if (t.length > SCAN_FIELD_MAX) return { v: '', why: 'long' };
    return { v: t, why: t !== s ? 'chars' : '' };
  }
  // 이 카드로 등록할 수 있는지 · 막힌 까닭(없으면 '')
  function scanLockWhy(sc, d) {
    if (!d.app) return '어느 앱에 넣을지 골라 주십시오';
    if (!scanDateOk(d.date)) return '날짜를 입력해 주십시오';
    if (!scanAmt(d.amount)) return '금액을 입력해 주십시오';
    if (!String(d.merchant || '').trim()) return '사용처를 입력해 주십시오';
    if (!String(d.desc || '').trim()) return '설명을 입력해 주십시오';
    var fb = scanFieldBad(d.merchant, '사용처') || scanFieldBad(d.desc, '설명');
    if (fb) return fb;
    if (d.app === 'opex') {
      if (!String(d.ocat || '').trim()) return '항목을 입력해 주십시오';
      if (!SCAN_OCAT_OK.test(String(d.ocat).trim())) return '항목은 한글 10자 이내로 적어 주십시오';
      if (d.date < SCAN_OPEX.from || d.date > SCAN_OPEX.to) return '운영비 예산 기간(' + SCAN_OPEX.from + ' ~ ' + SCAN_OPEX.to + ') 밖의 날짜입니다';
    } else {
      if (SCAN_RCAT.indexOf(d.rcat) === -1) return '항목을 골라 주십시오';
      if (d.rcat === '연구활동비' && SCAN_RSUB.indexOf(d.rsub) === -1) return '세부 항목을 골라 주십시오';
      if (d.date < SCAN_RSCH.from || d.date > SCAN_RSCH.to) return '연구비 과제 기간(' + SCAN_RSCH.from + ' ~ ' + SCAN_RSCH.to + ') 밖의 날짜입니다';
    }
    if (sc.dup_of) return '이미 처리한 영수증과 같습니다';
    return '';
  }
  function scanSummaryLine(d) {
    var a = scanAmt(d.amount), w = a ? scanWon(a) + '원' : '금액';
    if (d.app === 'opex') return '운영비 앱에 ' + w + '을 넣습니다';
    if (d.app === 'research') return '연구비 앱 · ' + d.rcat + (d.rcat === '연구활동비' ? ' > ' + d.rsub : '') + '에 ' + w + '을 넣습니다';
    return '넣을 앱을 골라 주십시오';
  }
  // 채팅 한 줄(허용 키만 · 값은 형식 검사를 거친 것만). sub_item 은 연구비 · 연구활동비일 때만.
  function scanBuildPayload(d) {
    var o = { app: d.app };
    if (d.app === 'opex') o.category = String(d.ocat).trim();
    else { o.category = d.rcat; if (d.rcat === '연구활동비') o.sub_item = d.rsub; }
    o.description = String(d.desc).replace(/\s+/g, ' ').trim().slice(0, 100);
    o.date = d.date; o.amount = scanAmt(d.amount);
    o.merchant = String(d.merchant).replace(/\s+/g, ' ').trim().slice(0, 60);
    return o;
  }
  // 채팅으로 넘기기: 한 줄 `#스캔 <id앞8자리> 상담`(사진·내용은 싣지 않는다 — 원본은 PC 에 있다). 값은 scan_contract_v921.md 와 같다.
  function scanHandoffLine(id) { return '#스캔 ' + String(id).replace(/-/g, '').slice(0, 8) + ' 상담'; }
  function scanChatLine(id, payload) { return '#스캔 ' + String(id).replace(/-/g, '').slice(0, 8) + ' 등록 ' + JSON.stringify(payload); }
  function scanCopyText(sc, d) {
    var a = scanAmt(d.amount) || sc.amount, dt = scanDateOk(d.date) ? d.date : (sc.date || '');
    return ['날짜 ' + dt, '금액 ' + (a ? scanWon(a) + '원' : ''), '사용처 ' + (d.merchant || sc.merchant || ''),
      '앱 ' + (d.app === 'research' ? '연구비' : d.app === 'opex' ? '운영비' : ''),
      '항목 ' + (d.app === 'research' ? d.rcat + (d.rcat === '연구활동비' ? ' > ' + d.rsub : '') : d.ocat), '설명 ' + (d.desc || '')].join('\n');
  }
  // 썸네일: PC 가 summary_json.scan.thumb_b64(JPEG 긴 변 240px · 품질 60 의 base64 글)로 준 것만 그린다. 없으면 한 줄 안내.
  function scanThumbHtml(e, sc) {
    var b = sc.thumb_b64;
    if (typeof b === 'string' && b.length > 20 && b.length < 400000 && /^[A-Za-z0-9+\/]+={0,2}$/.test(b))
      return '<div class="scan-thumb"><img src="data:image/jpeg;base64,' + b + '" alt="영수증 사진"></div>';
    return '<div class="scan-thumb"><span class="scan-nothumb">사진은 PC에<br>보관되어<br>있습니다</span></div>';
  }
  function scanChips(items, cur, attr) {
    return items.map(function (it) {
      return '<button type="button" class="chip hchip scan-chip' + (cur === it.v ? ' on' : '') + '" ' + attr + '="' + esc(it.v) + '" aria-pressed="' + (cur === it.v) + '">' + esc(it.t) + '</button>';
    }).join('');
  }
  function scanState(e) {
    var sc = e.summary_json.scan, st = String(sc.state || 'read');
    if (e.scan_skip) return 'skipped';
    if (st === 'read' && scanWaiting(e)) return 'registering';
    if (st === 'confirmed') return 'registering';
    return st;
  }
  function scanFld(key, label, val, extra, bad) {
    return '<label class="scan-f' + (bad ? ' empty' : '') + '" data-f="' + key + '"><span>' + label + '</span><input data-sf="' + key + '" ' + extra + ' value="' + esc(val) + '"></label>';
  }
  function renderScanCard(e) {
    var sc = e.summary_json.scan, st = scanState(e), d = scanDraftFor(e), calm = replyCalm();
    var amt = scanAmt(d.amount) || scanAmt(sc.amount);
    var head = rtitle(e, '영수증');
    var thumb = scanThumbHtml(e, sc);
    var cls = 'card rcard scan-card' + (calm ? '' : ' scan-in');
    var body = '', foot = '';
    var cardLine = (sc.card_last4 && /^\d{4}$/.test(String(sc.card_last4))) ? '<span class="chip scan-cardchip">카드 ···· ' + esc(sc.card_last4) + '</span>' : '';
    if (st === 'registered' && RECEIPT_ACK === 'on' && saFix(e.id)) return renderScanFix(e, head, cls, thumb, cardLine);     // v9.32: 정정할 수 있는 동안은 고치는 카드
    if (st === 'registered') {
      var wm = /^(연구비|운영비) 앱/.exec(String(sc.result || '')), wd = /^학교 장부 (연구비|운영비)/.exec(String(sc.result || ''));      // PC 의 결과 문장이 실제로 넣은 앱을 말한다. 문장이 없을 때만 카드의 앱 값(없으면 「앱」)
      var where = wd ? '학교 장부 ' + wd[1] : wm ? wm[1] + ' 앱' : (sc.reg && sc.reg.app) ? '학교 장부 ' + saAppT(sc.reg.app) : (d.app === 'research' ? '연구비 앱' : d.app === 'opex' ? '운영비 앱' : '앱');
      body = '<div class="scan-done"><svg><use href="#i-check"/></svg><b>' + where + '에 ' + (amt ? scanWon(amt) + '원을' : '내용을') + ' 넣었습니다</b></div>' +
        '<div class="scan-sub">' + esc(sc.date || d.date || '') + ' · ' + esc(sc.merchant || d.merchant || '') + '</div>';
    } else if (st === 'registering') {
      body = '<div class="scan-wait"><span class="scan-spin" aria-hidden="true"></span><b>등록 중입니다…</b></div><div class="scan-sub">잠시 기다려 주십시오. 결과가 바뀌면 이 화면에 나옵니다. 한 번만 넣으므로 다시 누르지 않으셔도 됩니다.</div>';
    } else if (st === 'failed' && sc.fail_code) {                   // PC 가 읽기 실패에 남기는 fail_code 가 있을 때만 「읽지 못했습니다」
      body = '<div class="scan-bad"><b>읽지 못했습니다 · 다시 찍기</b></div><div class="scan-sub">사진이 흐리거나 영수증이 아닐 수 있습니다. 밝은 곳에서 평평하게 놓고 다시 찍어 주십시오.</div>';
      foot = '<div class="scan-btns"><button type="button" class="btn primary" data-scan-retake>다시 찍기</button></div>';
    } else if (st === 'failed') {
      body = '<div class="scan-bad"><b>넣지 못했습니다</b></div><div class="scan-sub">입력 내용을 복사해 앱에 직접 넣어 주십시오.</div>';   // retry_ok 는 PC 내부 상태 — 앱은 다시 등록 단추를 만들지 않는다
      foot = '<div class="scan-btns"><button type="button" class="btn primary" data-scan-copy>입력 내용 복사</button></div>';
    } else if (st === 'unknown') {
      body = '<div class="scan-bad warn"><b>확인이 필요합니다</b></div><div class="scan-sub">등록이 되었는지 알 수 없습니다. 같은 내용을 또 넣지 않도록, 해당 앱에서 직접 확인해 주십시오.</div>';
    } else if (st === 'duplicate') {
      body = '<div class="scan-bad warn"><b>이미 같은 내역이 있습니다</b></div><div class="scan-sub">같은 날짜·금액이 앱에 있어 등록하지 않았습니다.</div>';
    } else if (st === 'cancelled') {
      body = '<div class="scan-sub"><b>등록을 취소했습니다.</b> 학교 장부의 휴지통에 있습니다.</div>';
    } else if (st === 'skipped') {
      body = '<div class="scan-sub"><b>등록하지 않았습니다.</b></div>';
    } else {                                                          // read: 고쳐서 등록할 수 있는 카드
      var why = scanLockWhy(sc, d), conf = sc.conf || {};
      var warns = (Array.isArray(sc.warnings) ? sc.warnings : []).map(function (w) { return '<div class="scan-warn">⚠ ' + esc(w) + '</div>'; }).join('');
      if (sc.dup_of) warns = '<div class="scan-warn">⚠ 이미 처리한 영수증과 같습니다</div>' + warns;
      if (sc.last_error) warns = '<div class="scan-warn scan-reject">⚠ ' + esc(scanRejectWhy(sc.last_error)) + '</div>' + warns;
      var fields =
        scanFld('date', '날짜', d.date, 'type="date"', !scanDateOk(d.date) || conf.date === 'low') +
        scanFld('amount', '금액(원)', d.amount, 'type="text" inputmode="numeric" autocomplete="off"', !scanAmt(d.amount) || conf.amount === 'low') +
        scanFld('merchant', '사용처', d.merchant, 'type="text" maxlength="60"', !String(d.merchant).trim() || !!scanFieldBad(d.merchant, '사용처') || conf.merchant === 'low');
      var appChips = '<div class="scan-row"><span class="scan-lab">어느 앱에</span><div class="scan-chips" data-chips="app">' +
        scanChips([{ v: 'opex', t: '운영비' }, { v: 'research', t: '연구비' }], d.app, 'data-scan-app') + '</div></div>';
      var item = '';
      if (d.app === 'opex') {
        item = scanFld('ocat', '항목', d.ocat, 'type="text" maxlength="30"', !SCAN_OCAT_OK.test(String(d.ocat).trim()));
      } else if (d.app === 'research') {
        item = '<div class="scan-row"><span class="scan-lab">분류</span><div class="scan-chips" data-chips="rcat">' +
          scanChips(SCAN_RCAT.map(function (c) { return { v: c, t: c }; }), d.rcat, 'data-scan-rcat') + '</div></div>';
        if (d.rcat === '연구활동비') item += '<div class="scan-row"><span class="scan-lab">세부 항목</span><div class="scan-chips" data-chips="rsub">' +
          scanChips(SCAN_RSUB.map(function (c) { return { v: c, t: c }; }), d.rsub, 'data-scan-rsub') + '</div></div>';
        if (scanDateOk(d.date) && (d.date < SCAN_RSCH.from || d.date > SCAN_RSCH.to)) warns += '<div class="scan-warn">⚠ 과제 기간(' + SCAN_RSCH.from + ' ~ ' + SCAN_RSCH.to + ') 밖의 날짜입니다 · 등록할 수 없습니다</div>';
      }
      var desc = scanFld('desc', '설명', d.desc, 'type="text" maxlength="60"', !String(d.desc).trim() || !!scanFieldBad(d.desc, '설명'));
      body = '<div class="scan-top">' + thumb + '<div class="scan-fields">' + cardLine + fields + '</div></div>' +
        '<div class="scan-form">' + appChips + item + desc + '</div><div class="scan-hint">사용처·설명은 한글·영문·숫자·공백과 - · & ( ) 만, ' + SCAN_FIELD_MAX + '자까지 쓸 수 있습니다.</div>' +
        (d.pnote ? '<div class="scan-warn scan-pnote">⚠ ' + esc(d.pnote) + '</div>' : '') + warns +
        '<div class="scan-sumline" id="scanSum">' + esc(scanSummaryLine(d)) + '</div>' +
        '<div class="scan-lockwhy" id="scanWhy"' + (why ? '' : ' style="display:none"') + '>' + esc(why) + '</div>';
      foot = (SCAN_HANDOFF === 'on' ? '<button type="button" class="btn ghost scan-handoff" data-scan-handoff>💬 채팅으로 넘기기</button><div class="scan-handoff-note">케이와 채팅으로 이야기하며 정합니다. 등록은 채팅에서 『등록』이라고 답하시면 됩니다.</div>' : '') +
        '<div class="scan-btns"><button type="button" class="btn ghost" data-scan-skip>등록 안 함</button>' +
        '<button type="button" class="btn primary" id="scanGo" data-scan-go' + (why ? ' disabled' : '') + '><svg><use href="#i-check"/></svg>등록</button></div>';
      return head + '<div class="' + cls + '" data-scan-id="' + esc(e.id) + '">' + body + foot + '</div>';
    }
    return head + '<div class="' + cls + '" data-scan-id="' + esc(e.id) + '"><div class="scan-top">' + thumb + '<div class="scan-fields">' + cardLine + '</div></div>' + body + foot + '</div>';
  }
  function scanRefresh(e) {                       // 입력 중에는 칸을 다시 그리지 않고 요약·잠금만 갱신(커서 유지)
    var sc = e.summary_json.scan, d = scanDraftFor(e), why = scanLockWhy(sc, d);
    var s = $('scanSum'); if (s) s.textContent = scanSummaryLine(d);
    var w = $('scanWhy'); if (w) { w.textContent = why; w.style.display = why ? '' : 'none'; }
    var b = $('scanGo'); if (b) b.disabled = !!why;
    Array.prototype.forEach.call(resultArea.querySelectorAll('.scan-f'), function (el) {
      var k = el.getAttribute('data-f'), bad = false;
      if (k === 'date') bad = !scanDateOk(d.date); else if (k === 'amount') bad = !scanAmt(d.amount);
      else if (k === 'merchant') bad = !String(d.merchant).trim() || !!scanFieldBad(d.merchant, '사용처'); else if (k === 'desc') bad = !String(d.desc).trim() || !!scanFieldBad(d.desc, '설명'); else if (k === 'ocat') bad = !SCAN_OCAT_OK.test(String(d.ocat).trim());
      el.classList.toggle('empty', bad);
    });
  }
  function scanRedraw(id) {
    if (viewId !== id || !isOpen(resultWrap)) return;
    var n = HistoryModule.get(id); if (!n || !isScanSj(n.summary_json)) return;
    resultArea.innerHTML = renderScanCard(n); wireScanCard(n);
    scanDelGuard(scanState(n) === 'registering');
  }
  // 등록 중에는 아래쪽 「이 메모 삭제」를 숨긴다 — [등록]을 두 번 누르면 카드가 짧아지며 그 자리로 올라온 삭제 단추를 눌러 버리는 것을 막는다
  function scanDelGuard(on) { var b = $('btnDelete'); if (b && b.parentNode) b.parentNode.style.display = on ? 'none' : ''; }
  function wireScanCard(e) {
    var root = resultArea.querySelector('[data-scan-id]'); if (!root) return;
    var sc = e.summary_json.scan, d = scanDraftFor(e), st = scanState(e);
    if (st === 'registered' && RECEIPT_ACK === 'on' && saFix(e.id)) { wireScanFix(e); return; }      // v9.32
    if (st === 'registering') startScanPoll(e.id);
    Array.prototype.forEach.call(root.querySelectorAll('input[data-sf]'), function (inp) {
      inp.addEventListener('input', function () { d[inp.getAttribute('data-sf')] = inp.value; scanRefresh(e); });
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-scan-app]'), function (b) {
      b.addEventListener('click', function () { d.app = b.getAttribute('data-scan-app'); scanRedraw(e.id); });
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-scan-rcat]'), function (b) {
      b.addEventListener('click', function () { d.rcat = b.getAttribute('data-scan-rcat'); scanRedraw(e.id); });
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-scan-rsub]'), function (b) {
      b.addEventListener('click', function () { d.rsub = b.getAttribute('data-scan-rsub'); scanRedraw(e.id); });
    });
    var skip = root.querySelector('[data-scan-skip]');
    if (skip) skip.addEventListener('click', function () { scanSkip(e); });
    var ho = root.querySelector('[data-scan-handoff]');
    if (ho) ho.addEventListener('click', function () { scanHandoff(e); });
    var cp = root.querySelector('[data-scan-copy]');
    if (cp) cp.addEventListener('click', function () { copyToClipboard(scanCopyText(sc, d)); });
    var rt = root.querySelector('[data-scan-retake]');
    if (rt) rt.addEventListener('click', function () { openReceiptScan(false); });   // 스캔 화면(못 쓰면 사진 고르기) — 패널 상태는 예전 그대로(filePanelFromChat=false)
    var go = root.querySelector('[data-scan-go]');
    if (go) go.addEventListener('click', function () {
      if (scanLockWhy(sc, d) || scanUi[e.id]) return;                      // 잠금 · 중복 누름
      var a = scanAmt(d.amount);
      if (d.app === 'research') {
        openSheet('연구비 앱에 넣겠습니까?', d.rcat + (d.rcat === '연구활동비' ? '·' + d.rsub : '') + '에 ' + scanWon(a) + '원을 넣습니다. 앱에서 지울 수 없습니다.' +
          ' 설명: ' + String(d.desc).replace(/\s+/g, ' ').trim() + ' · 사용처: ' + String(d.merchant).replace(/\s+/g, ' ').trim(),
          '넣기', function () { scanRegister(e, d); }, null, null, { positive: true, cancelLabel: '취소' });
      } else scanRegister(e, d);
    });
  }
  // 말풍선에 보일 글: 「#스캔 …」 기계 글은 짧은 안내로 바꾼다. 이 기기에서 보낸 것(m.disp)뿐 아니라 서버에서 되받은 말풍선(다른 기기·재동기화)도 글 모양으로 알아본다.
  var SCAN_LINE_RE = /^\s*#스캔\s+[0-9a-f]{8}\s+(등록|안함|취소|상담)(?:\s+(\{[\s\S]*\}))?\s*$/;
  function scanBubbleText(m) {
    if (SCAN_HUB !== 'on') return m.text;
    if (m.disp) return m.disp;
    var x = SCAN_LINE_RE.exec(String(m.text));
    if (!x) {
      var ax = /^\s*#스캔\s+[0-9a-f]{8}\s+(맞음|정정|철회|모두맞음)(?:\s+\{[\s\S]*\})?\s*$/.exec(String(m.text));      // v9.32: 확인 단추가 보내는 줄
      return ax ? (ax[1] === '맞음' ? '🧾 영수증 맞습니다' : ax[1] === '모두맞음' ? '🧾 영수증 전부 맞습니다' : ax[1] === '정정' ? '🧾 영수증 정정 요청' : '🧾 영수증 등록 취소 요청') : m.text;
    }
    if (x[1] === '상담') return '🧾 영수증 상담 요청';
    if (x[1] !== '등록') return '🧾 영수증 등록 안 함';
    var o = null; try { o = JSON.parse(x[2] || ''); } catch (er) {}
    var a = o && scanAmt(o.amount);
    return '🧾 영수증 등록 요청' + (a ? ' · ' + scanWon(a) + '원' : '') + (o && o.app ? ' · ' + (o.app === 'research' ? '연구비' : '운영비') : '');
  }
  function scanSkipLine(id) { return '#스캔 ' + String(id).replace(/-/g, '').slice(0, 8) + ' 안함'; }
  // [등록 안 함]: PC 에 「#스캔 <id8> 안함」 한 줄을 보낸 뒤 카드를 「등록하지 않았습니다」로 닫는다. 못 보냈으면 카드를 그대로 두고 다시 누르게 한다.
  function scanSkip(e) {
    if (scanUi[e.id]) return;
    if (!getSyncPass()) { showSyncGate(true, '영수증 등록을 취소하려면 PC 연동 암호를 입력해 주십시오.'); return; }
    scanUi[e.id] = 'sending';
    unlockKaiAudio();
    scanNextDisp = '🧾 영수증 등록 안 함';
    sendPlainChat(scanSkipLine(e.id), false).then(function (ok) {
      delete scanUi[e.id];
      if (ok) { HistoryModule.update(e.id, { scan_skip: true, scan_sent: null }); toast('등록하지 않았습니다.'); }
      else toast('보내지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주십시오.');
      scanRedraw(e.id);
    });
  }
  // [채팅으로 넘기기]: 한 줄을 보내고 채팅 화면으로 간다. 못 보냈으면 카드를 그대로 두고 다시 누르게 한다. 등록은 하지 않는다.
  function scanHandoff(e) {
    if (SCAN_HANDOFF !== 'on' || scanUi[e.id]) return;
    if (!getSyncPass()) { showSyncGate(true, '채팅으로 넘기려면 PC 연동 암호를 입력해 주십시오.'); return; }
    scanUi[e.id] = 'sending';
    unlockKaiAudio();
    scanNextDisp = '🧾 영수증 상담 요청';
    sendPlainChat(scanHandoffLine(e.id), false).then(function (ok) {
      delete scanUi[e.id];
      if (ok) { openChat(); }
      else toast('보내지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주십시오.');
    });
  }
  function scanRegister(e, d) {
    var sc = e.summary_json.scan;
    if (scanLockWhy(sc, d) || scanUi[e.id]) return;
    if (!getSyncPass()) { showSyncGate(true, '영수증을 등록하려면 PC 연동 암호를 입력해 주십시오.'); return; }
    var payload = scanBuildPayload(d), line = scanChatLine(e.id, payload);
    scanUi[e.id] = 'sending';                                         // 누르는 즉시 잠금(두 번 눌러도 한 번만 보냄)
    var base = String(sc.last_error || '');
    var cur = HistoryModule.get(e.id);                                // 옛 거절 사유는 화면에서 지운다(이번 요청의 결과와 섞이지 않게)
    if (cur && cur.summary_json && cur.summary_json.scan && cur.summary_json.scan.last_error) { delete cur.summary_json.scan.last_error; HistoryModule.update(e.id, { summary_json: cur.summary_json }); }
    scanRedraw(e.id);
    unlockKaiAudio();
    scanNextDisp = '🧾 영수증 등록 요청 · ' + scanWon(payload.amount) + '원 · ' + (payload.app === 'research' ? '연구비' : '운영비');
    sendPlainChat(line, false).then(function (ok) {
      if (ok) { scanUi[e.id] = 'registering'; HistoryModule.update(e.id, { scan_sent: { at: Date.now(), base: base } }); scanRedraw(e.id); startScanPoll(e.id); }
      else { delete scanUi[e.id]; toast('보내지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주십시오.'); scanRedraw(e.id); }
    });
  }
  // PC 가 거절(_reject)하면 state 는 read 그대로이고 scan.last_error 에 사유 글만 남는다. 사유는 PC 글을 그대로 쓰지 않고 아래 쉬운 말로 바꿔 보인다.
  function scanRejectWhy(msg) {
    var s = String(msg || '');
    var map = [
      ['허용되지 않은 항목', '보낸 내용에 처리할 수 없는 항목이 있었습니다. 다시 눌러 주십시오.'],
      ['가리키는 앱과 다릅니다', '카드가 가리키는 앱과 다른 앱을 고르셨습니다. 어느 앱인지 다시 확인해 주십시오.'],
      ['대상 앱이 올바르지', '넣을 앱을 다시 골라 주십시오.'],
      ['날짜가 없거나', '날짜를 확인해 주십시오.'],
      ['금액이 없거나', '금액을 확인해 주십시오.'],
      ['예산 기간', '날짜가 예산 기간 밖입니다. 날짜를 확인해 주십시오.'],
      ['쓸 수 없는 글자', '사용처나 설명에 쓸 수 없는 글자나 말이 있습니다. 한글·영문·숫자·공백과 - · & ( ) 만, ' + SCAN_FIELD_MAX + '자 이내로 적어 주십시오.'],
      ['운영비 항목 글자', '항목은 한글 10자 이내로 적어 주십시오.'],
      ['세부항목', '세부 항목을 다시 골라 주십시오.'],
      ['연구비 대분류', '연구비 분류를 다시 골라 주십시오.'],
      ['사용처·설명이 필요', '사용처와 설명을 입력해 주십시오.'],
      ['이미 처리한 영수증과 같', '이미 처리한 영수증과 같아 등록하지 않았습니다.'],
      ['이미 처리 중', '이미 처리 중이거나 끝난 영수증입니다.']
    ];
    for (var i = 0; i < map.length; i++) if (s.indexOf(map[i][0]) !== -1) return map[i][1];
    return '등록하지 못했습니다. 내용을 확인하고 다시 눌러 주십시오.';
  }
  // PC 에서 받은 최신 summary_json 을 반영한다. 반환: 'reject' | 'final' | 'changed' | ''
  function scanApply(id, sj) {
    var en = HistoryModule.get(id);
    if (!en || !sj || !sj.scan || typeof sj.scan !== 'object') return '';
    var st = String(sj.scan.state || 'read'), le = sj.scan.last_error ? String(sj.scan.last_error) : '';
    var before = en.summary_json && en.summary_json.scan || {};
    var waiting = scanWaiting(en);
    var res = '';
    if (st === 'read' && waiting && le && scanErrIsNew(en, le)) {       // 거절: 「등록 중」 잠금을 풀고 사유를 보인다
      delete scanUi[id]; HistoryModule.update(id, { summary_json: sj, scan_sent: null });
      toast(scanRejectWhy(le)); res = 'reject';
    } else if (st !== 'read' && st !== 'confirmed' && st !== 'registering') {
      delete scanUi[id]; HistoryModule.update(id, { summary_json: sj, scan_sent: null }); res = 'final';
    } else if (st === 'read' && !waiting) {
      if (JSON.stringify(sj.scan) !== JSON.stringify(before)) { HistoryModule.update(id, { summary_json: sj }); res = 'changed'; }
    } else if (JSON.stringify(sj.scan) !== JSON.stringify(before)) { HistoryModule.update(id, { summary_json: sj }); res = 'changed'; }
    return res;
  }
  // 「등록 요청을 보냈음」 표시: 이력(HistoryModule)의 scan_sent = { at, base } — 앱을 닫았다 열어도 남는다. base = 보낼 때 PC 가 남겨 둔 옛 사유(새 거절과 구별).
  var SCAN_WAIT_MS = 15 * 60 * 1000;
  function scanSentActive(en) { return !!(en && en.scan_sent && en.scan_sent.at && Date.now() - en.scan_sent.at < SCAN_WAIT_MS); }
  function scanWaiting(en) { return !!scanUi[en.id] || scanSentActive(en); }
  function scanErrIsNew(en, le) {
    var s = en.scan_sent;
    if (!s) return true;
    return le !== (s.base || '') || Date.now() - s.at > 30000;       // 같은 사유가 30초 넘게 그대로면 PC 가 다시 거절한 것으로 본다
  }
  // 확인 카드를 열 때 서버의 최신 상태를 한 번 읽는다(앱을 닫은 사이 PC 가 처리했을 수 있다). 실패해도 화면은 그대로 둔다.
  function scanSyncOnOpen(e) {
    var id = e.id;
    OfficeBridge.poll(id, e.token).then(function (res) {
      var r = scanApply(id, res && res.summary_json);
      if (r === 'final' || r === 'reject') { if (scanPollers[id]) { clearInterval(scanPollers[id]); delete scanPollers[id]; } }
      if (r) scanRedraw(id);
      var n = HistoryModule.get(id);
      if (n && isScanSj(n.summary_json) && scanState(n) === 'registering') startScanPoll(id);
    }).catch(function () {});
  }
  function startScanPoll(id) {
    if (scanPollers[id]) return;
    var started = Date.now();
    scanPollers[id] = setInterval(function () {
      var en = HistoryModule.get(id);
      if (!en || Date.now() - started > 15 * 60 * 1000) { clearInterval(scanPollers[id]); delete scanPollers[id]; return; }
      OfficeBridge.poll(id, en.token).then(function (res) {
        var r = scanApply(id, res && res.summary_json);
        if (!r) return;
        if (r === 'final' || r === 'reject') { clearInterval(scanPollers[id]); delete scanPollers[id]; }
        if (r === 'final') {
          var st = HistoryModule.get(id).summary_json.scan.state;
          toast(st === 'registered' ? '✅ 영수증을 앱에 넣었습니다.' : st === 'failed' ? '영수증을 넣지 못했습니다.' : st === 'duplicate' ? '이미 같은 내역이 있습니다.' : st === 'skipped' ? '등록하지 않았습니다.' : '영수증 등록 확인이 필요합니다.');
        }
        scanRedraw(id);
      }).catch(function () {});
    }, 4000);
  }

  function rtitle(e, fallback) {
    return '<div class="rtitle"><h2>' + esc(e.title || fallback) + '</h2><div class="rmeta">' +
      (e.date ? '<span class="chip">' + esc(e.date) + '</span>' : '') +
      '<span class="chip on">완료</span></div></div>';
  }
  function rcard(icon, title, inner) {
    return '<div class="card rcard"><div class="h"><svg><use href="#' + icon + '"/></svg>' + esc(title) + '</div>' + inner + '</div>';
  }
  function checkList(arr, empty, dec) {
    if (!arr || !arr.length) return '<p class="empty">' + empty + '</p>';
    return '<div class="check' + (dec ? ' dec' : '') + '">' + arr.map(function (s) {
      return '<div><i>' + (dec ? '<svg><use href="#i-check"/></svg>' : '') + '</i>' + esc(s) + '</div>';
    }).join('') + '</div>';
  }
  // v5.7(준비안 · 2026-09-25 · 빌드·배포 전): 요약 v3(summary_json.brief)면 '한눈 요약' 화면.
  //   맨 위 한 줄 결론을 크게 → 핵심(번호) → (교수 피드백) → 결정 → 할 일(담당·기한 칩) → 미결·다음 → 상세(접힘).
  //   brief 가 없는 옛 요약본은 아래 기존 renderCards 그대로(하위호환). '자주 나온 단어' 카드는 brief 화면에선 숨김.
  function hiNum(s) {   // 숫자·날짜·수량을 굵게(esc 뒤 적용 — esc 는 숫자 엔티티를 만들지 않음)
    return esc(s).replace(/(\d{1,4}(?:[.\/~:\-]\d{1,4})*(?:\s?(?:명|억원|억|만원|원|%|점|학점|개월|월|일|주차|주|시|분|년|개|차|회|쪽|건|팀))?(?:\([월화수목금토일]\))?)/g,
      '<b style="color:var(--text)">$1</b>');
  }
  function briefList(arr, numbered) {
    return '<div class="check">' + arr.map(function (s, i) {
      return '<div><i style="border:none;font-weight:800;color:var(--cyan)">' + (numbered ? (i + 1) : '·') + '</i><span>' + hiNum(s) + '</span></div>';
    }).join('') + '</div>';
  }
  function briefTodo(arr) {
    return '<div class="check">' + arr.map(function (t) {
      var chips = (t.owner ? '<span class="chip" style="height:26px;font-size:13px;margin:4px 6px 0 0">담당 <b>' + esc(t.owner) + '</b></span>' : '') +
                  (t.due ? '<span class="chip" style="height:26px;font-size:13px;margin:4px 6px 0 0">기한 <b>' + esc(t.due) + '</b></span>' : '');
      return '<div><i></i><span>' + hiNum(t.task) + (chips ? '<br>' + chips : '') + '</span></div>';
    }).join('') + '</div>';
  }
  function briefCard(cls, icon, title, inner) {
    return '<div class="card rcard' + (cls ? ' ' + cls : '') + '"><div class="h"><svg><use href="#' + icon + '"/></svg>' + esc(title) + '</div>' + inner + '</div>';
  }
  function renderBrief(sj) {
    var b = sj.brief, tut = b.mode === 'tutoring', html = '';
    // ① 한 줄 결론 + 핵심 — 이 카드만 봐도 파악이 끝나게
    html += '<div class="card rcard" style="border-left:4px solid var(--cyan)">' +
      '<div class="h"><svg><use href="#i-note"/></svg>' + (tut ? '이번 튜터링 한 줄' : '한 줄 결론') + '</div>' +
      '<p style="font-size:19px;font-weight:800;line-height:1.45;margin:0 0 12px">' + hiNum(b.headline || '') + '</p>' +
      ((b.key_points && b.key_points.length) ? '<div class="h" style="margin-top:4px">' + (tut ? '진행 상황' : '핵심') + '</div>' + briefList(b.key_points, true) : '') +
      '</div>';
    if (tut && b.feedback && b.feedback.length) html += briefCard('todo', 'i-flag', '교수 피드백', briefList(b.feedback, false));
    if (b.decisions && b.decisions.length) html += briefCard('dec', 'i-flag', tut ? '팀 결정 사항' : '결정 사항',
      '<div class="check dec">' + b.decisions.map(function (d) { return '<div><i><svg><use href="#i-check"/></svg></i><span>' + hiNum(d) + '</span></div>'; }).join('') + '</div>');
    if (b.todos && b.todos.length) html += briefCard('todo', 'i-list', tut ? '다음까지 할 일' : '할 일', briefTodo(b.todos));
    if (b.next && b.next.length) html += briefCard('', 'i-list', tut ? '미결·확인 필요' : '다음 일정·미결', briefList(b.next, false));
    if (b.detail && b.detail.length)
      html += '<details class="card rcard" style="padding:10px 12px"><summary style="cursor:pointer;font-weight:600">상세 정리 (펼치기)</summary>' +
        '<div style="margin-top:10px">' + briefList(b.detail, false) + '</div></details>';
    return html;
  }
  function renderCards(sj) {
    sj = sj || {};
    if (sj.brief && sj.brief.headline) return renderBrief(sj);
    var html = '';
    var sum = (sj.summary && sj.summary.length) ? sj.summary.join(' ') : '';
    html += '<div class="card rcard"><div class="h"><svg><use href="#i-note"/></svg>요약</div>' +
      (sum ? '<p>' + esc(sum) + '</p>' : '<p class="empty">핵심 문장을 찾지 못했습니다.</p>') + '</div>';
    html += '<div class="card rcard todo"><div class="h"><svg><use href="#i-list"/></svg>할 일</div>' +
      checkList(sj.todos, '할 일로 보이는 내용이 없습니다.', false) + '</div>';
    html += '<div class="card rcard dec"><div class="h"><svg><use href="#i-flag"/></svg>결정 사항</div>' +
      checkList(sj.decisions, '결정·합의로 보이는 내용이 없습니다.', true) + '</div>';
    if (sj.keywords && sj.keywords.length) {
      html += '<div class="card rcard"><div class="h"><svg><use href="#i-search"/></svg>자주 나온 단어</div><div class="chips">' +
        sj.keywords.map(function (k) { return '<span class="chip">' + esc(k.word) + ' <b>' + k.count + '</b></span>'; }).join('') +
        '</div></div>';
    }
    return html;
  }

  function renderDocButtons(e) {
    var defs = [
      ['pdf', 'PDF', 'PDF', '바로 보기', e.pdf_url],
      ['word', 'W', 'Word', '편집용', e.docx_url],
      ['ppt', 'P', 'PPT', '발표용', e.pptx_url]
    ];
    var h = '<div class="docs-label">문서로 받기</div><div class="docs">';
    defs.forEach(function (d) {
      h += d[4]
        ? '<button class="card doc ' + d[0] + '" data-open="' + esc(d[4]) + '"><span class="badge">' + d[1] + '</span><b>' + d[2] + '</b><small>' + d[3] + '</small></button>'
        : '<button class="card doc ' + d[0] + '" disabled><span class="badge">' + d[1] + '</span><b>' + d[2] + '</b><small>대기</small></button>';
    });
    h += '</div>';
    h += '<p class="savehint warn">폰에서는 <b>PDF</b>로 바로 보십시오. Word·PPT는 PC(또는 오피스 앱)에서 열립니다.</p>';
    return h;
  }
  function wireDocButtons(host, e) {
    Array.prototype.forEach.call(host.querySelectorAll('[data-open]'), function (b) {
      b.addEventListener('click', function () {
        var url = b.getAttribute('data-open');
        var w = window.open(url, '_blank');
        setExportMsg(w ? '새 탭에서 열었습니다.' : '팝업이 막혔습니다 — 다시 눌러 주십시오.', w ? 'ok' : 'err');
      });
    });
  }

  if (btnDelete) btnDelete.addEventListener('click', function () {
    if (viewId) HistoryModule.remove(viewId);
    viewId = null; showHome(); renderHistory(); setStatus('대기 중', 'idle');
  });

  /* ---------- 회의 요약 탭(v5.2) — 서버 done 요약본 열람 전용 ----------
   * 서버(list_recent_memos)를 단일 소스로 직접 보여준다(HistoryModule 병합 안 함).
   * 요약이 주(主), 원문(전사/상세)은 <details> 로 접어 옵션으로 펼친다. 삭제·재전송 없음. */
  var meetingsRows = [], meetingsDetailOpen = false;
  var mtgQuery = '';   // v9.96(O-0854 B-10) 회의록 제목 검색어 — 받아 온 목록 안에서만 거른다
  /* v9.4 일하는 케이(회의록 맨 위) — 값은 이 화면이 이미 가진 것만:
   *   이 폰에서 보낸 녹음 중 「보내는 중·정리 중」인 수(HistoryModule — 임시 저장·실패는 세지 않는다) · 서버 정리본 목록(meetingsRows) · 불러오기 상태(mtgState). */
  var mtgState = '';                                 // '' 아직 | 'loading' | 'ok' | 'nopass' | 'fail' | 'na'(기능 없음)
  function cutText(t, n) { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; }
  function meetingsScene() {
    if (!window.KScene) return;
    var wl = HistoryModule.list().filter(function (e) { return e.status === 'pending' || e.status === 'processing'; });
    var working = wl.length, allAudio = wl.every(function (e) { return e.kind !== 'photo' && e.kind !== 'video'; });
    var pose = '', text = '';
    if (working) { pose = 'desk'; text = (allAudio ? '녹음 ' : '') + working + '건을 정리하고 있습니다. 끝나면 여기에 올려 두겠습니다.'; }
    else if (mtgState === 'loading') { pose = 'idle'; text = '회의록을 가져오고 있습니다.'; }
    else if (mtgState === 'nopass') { pose = 'guide'; text = '연동 암호를 넣어 주시면 정리된 회의록을 보여 드리겠습니다.'; }
    else if (mtgState === 'fail') { pose = 'sorry'; text = '죄송합니다, 회의록을 불러오지 못했습니다. 잠시 뒤 다시 열어 주십시오.'; }
    else if (mtgState === 'ok' && meetingsRows.length) { pose = 'report'; text = '「' + cutText(meetingsRows[0].title || '회의 요약', 18) + '」 정리본이 준비돼 있습니다.'; }
    else if (mtgState === 'ok') { pose = 'guide'; text = '아직 정리본이 없습니다. 녹음하시면 제가 정리해 두겠습니다.'; }
    KScene.set('kscMeetings', pose, text);
    // O-0616(v9.41): 정리본이 준비돼 있는 회의록 화면 = 케이가 좋은 소식을 전하는 자리 → 반기는 영상 한 번(2편 이상 · 화면에서 한 번 · 10분 안에 또 나오지 않음)
    if (pose === 'report') { try { if (window.KClips) KClips.play('goodnews', $('kscMeetings'), { delay: 450, key: 'report' }); } catch (e) {} }
  }
  function openMeetings() {
    openScreen($('meetingsView'));
    showMeetingsList();
    mtgState = '';
    mtgQuery = ''; try { var mf0 = $('mtgFind'); if (mf0) mf0.value = ''; } catch (e) {}   // 열 때마다 검색어는 비운다
    renderHistory();                                 // (O-0176) 맨 위 「진행 중」·맨 아래 「이 폰에서 보낸 기록」은 암호 없이도(이 폰 기록)
    var host = $('meetingsList'); if (!host) return;
    if (!(window.OfficeBridge && OfficeBridge.listRecentMemos)) {
      host.innerHTML = '<p class="empty" style="padding:16px">이 기능을 아직 쓸 수 없습니다(업데이트 필요).</p>'; mtgState = 'na'; meetingsScene(); return;
    }
    // 🔒 회의 요약은 민감정보 → 채팅·공유함과 동일한 PC 연동 암호 게이트(중복 UI 없이 기존 게이트 재사용).
    var pass = getSyncPass();
    if (!pass) {
      host.innerHTML = '';                            // v9.4: 안내는 맨 위 케이가 말한다(같은 말을 두 번 하지 않게)
      mtgState = 'nopass'; meetingsScene();
      showSyncGate(true, '회의록을 보려면 PC 연동 암호를 입력해 주십시오.');
      return;
    }
    host.innerHTML = '';
    mtgState = 'loading'; meetingsScene();
    OfficeBridge.listRecentMemos(100, pass).then(function (rows) {
      meetingsRows = Array.isArray(rows) ? rows : [];
      mtgState = 'ok';
      renderMeetingsList();
    }).catch(function (e) {
      if (e && e.badpass) {                          // 암호 불일치/미설정 → 저장 암호 지우고 재입력 유도(기존 게이트)
        setSyncPass('');
        host.innerHTML = '<p class="empty" style="padding:16px">암호가 맞지 않습니다. 다시 입력해 주십시오.</p>';
        mtgState = 'nopass'; meetingsScene();
        if (isOpen($('meetingsView'))) showSyncGate(true, '암호가 맞지 않습니다. 다시 입력해 주십시오.');
      } else {
        host.innerHTML = '';
        mtgState = 'fail'; meetingsScene();
      }
    });
  }
  function showMeetingsList() {
    try { if (window.MtgOut) MtgOut.unmount(); } catch (e) {}
    var l = $('meetingsList'), d = $('meetingsDetail');
    if (d) { d.style.display = 'none'; d.innerHTML = ''; }
    if (l) l.style.display = '';
    meetingsDetailOpen = false;
    var tp = $('mtgTop'); if (tp) tp.style.display = '';            // (O-0176) 상세에서 목록으로 오면 「진행 중」 칸 다시
    var lw = $('mtgLocalWrap'); if (lw) lw.style.display = (HistoryModule.list().some(function (e) { return e.status === 'done'; })) ? '' : 'none';
    scrollTop();
  }
  function mtgNorm(t) { return String(t || '').replace(/\s+/g, '').toLowerCase(); }
  (function () {   // v9.96(O-0854 B-10) 제목 검색 칸 — 글자를 넣는 대로 목록만 다시 그린다(서버 호출 없음)
    var mf = $('mtgFind'); if (!mf) return;
    mf.addEventListener('input', function () { mtgQuery = mf.value || ''; if (mtgState === 'ok' && !meetingsDetailOpen) renderMeetingsList(); });
    mf.addEventListener('keydown', function (e) { if (e.key === 'Enter') { try { mf.blur(); } catch (x) {} } });
  })();
  function renderMeetingsList() {
    var host = $('meetingsList'); if (!host) return;
    meetingsScene();
    var fw = $('mtgFindWrap'); if (fw) fw.style.display = (mtgState === 'ok' && meetingsRows.length) ? '' : 'none';   // v9.96(O-0854 B-10)
    if (!meetingsRows.length) { host.innerHTML = ''; return; }     // v9.4: 「아직 정리본이 없습니다」는 맨 위 케이가 말한다
    var lastDate = '', html = '', shown = 0;
    var qn = mtgNorm(mtgQuery);
    meetingsRows.forEach(function (r, idx) {
      if (qn && mtgNorm(r.title || '회의 요약').indexOf(qn) < 0) return;   // v9.96(O-0854 B-10): 제목에 검색어가 든 것만(번호 idx 는 원래 목록 기준 그대로)
      shown++;
      // v6.5 (O-0085): 날짜 묶음은 한국 날짜 기준. 카드의 시각(올린 시각=대표님께 의미 없는 숫자)은 빼고
      //   녹음 길이를 보여 준다 — '녹음 · 1시간 40분'. 길이를 모르면 '녹음'만.
      var kp = kstParts(r.created_at);
      var d = kp ? kp.date : '';
      if (d && d !== lastDate) { html += '<div style="padding:12px 6px 4px;font-size:12px;opacity:.6;font-weight:700">' + esc(d) + '</div>'; lastDate = d; }
      var kb = (r.kind === 'video') ? '영상' : '녹음';
      var dur = fmtDurKo(memoDurSec(r));
      html += '<button class="card action wide" data-mtg="' + idx + '">' +
              '<span class="ic blue"><svg><use href="#i-note"/></svg></span>' +
              '<span class="tx"><b>' + esc(r.title || '회의 요약') + '</b><small>' + esc(kb + (dur ? '  ·  ' + dur : '')) + moChip(r) + '</small></span>' +
              '<svg class="chev"><use href="#i-chev-r"/></svg></button>';
    });
    if (qn && !shown) html = '<div class="card"><p class="empty">🔍 <b>"' + esc(mtgQuery.trim()) + '"</b> 이(가) 들어간 회의록이 없습니다.<br>제목의 <b>일부만</b> 넣어도 됩니다.</p></div>';
    host.innerHTML = html;
    Array.prototype.forEach.call(host.querySelectorAll('[data-mtg]'), function (b) {
      b.addEventListener('click', function () { openMeetingDetail(parseInt(b.getAttribute('data-mtg'), 10)); });
    });
  }
  // (O-0626) 목록 카드 「정리본 N」 칩 — 이 회의의 맞춤 정리본이 있을 때만(새 줄을 만들지 않고 「녹음 · 1시간」 줄 끝에).
  function moRefreshList() { try { if (MTG_OUT_ON === 'on' && window.MtgOut && isOpen($('meetingsView')) && !meetingsDetailOpen) renderMeetingsList(); } catch (e) {} }
  function moChip(r) {
    try { if (MTG_OUT_ON !== 'on' || !window.MtgOut || !r || !r.id) return ''; var n = MtgOut.count(r.id); return n ? '<span class="mo-chip">정리본 ' + n + '</span>' : ''; } catch (e) { return ''; }
  }
  function openMeetingDetail(idx) {
    var r = meetingsRows[idx]; if (!r) return;
    var d = $('meetingsDetail'), l = $('meetingsList'); if (!d) return;
    var sj = r.summary_json || {};
    var kp = kstParts(r.created_at);                      // v6.5: 한국 시간(참고용) — 예전엔 UTC 가 그대로 보였음
    var when = kp ? (kp.date + ' ' + kp.time) : '';
    var dur = fmtDurKo(memoDurSec(r));
    var html = '<button class="back" id="mtgBackToList" style="margin:6px 0"><svg><use href="#i-chev-l"/></svg>목록으로</button>';
    html += '<div class="rtitle"><h2>' + esc(r.title || '회의 요약') + '</h2><div class="rmeta">' +
            (when ? '<span class="chip">' + esc(when) + '</span>' : '') +
            (dur ? '<span class="chip">' + esc(((r.kind === 'video') ? '영상 ' : '녹음 ') + dur) + '</span>' : '') +
            '<span class="chip on">요약</span></div></div>';
    // v5.3: 이름 변경 · 삭제(소프트삭제) — 연동암호 게이트, 확인은 기존 시트/모달 재사용
    // v9.20: [복사] — 화면에 보이는 정리본(원문 제외)을 글로 복사. 스위치 MTG_COPY='off' 면 v9.19 와 같은 두 단추
    var mcOn = (MTG_COPY === 'on'), mcSty = mcOn ? ' style="flex:1 1 0;min-width:0;padding-left:8px;padding-right:8px"' : '';
    html += '<div class="btnrow"' + (mcOn ? ' style="flex-direction:row;gap:8px"' : '') + '>' +
            (mcOn ? '<button id="mtgCopy" class="btn ghost sm"' + mcSty + '><svg><use href="#i-copy"/></svg>복사</button>' : '') +
            '<button id="mtgRename" class="btn ghost sm"' + mcSty + '><svg><use href="#i-note"/></svg>이름 변경</button>' +
            '<button id="mtgDelete" class="btn ghost sm danger"' + mcSty + '><svg><use href="#i-trash"/></svg>삭제</button>' +
            '</div>';
    var moOn = (MTG_OUT_ON === 'on' && window.MtgOut && r.id);       // (O-0626) [복사][이름 변경][삭제] 줄 바로 다음 = 맞춤 정리본 받기(접이식)
    if (moOn) html += '<div id="mtgOutHost"></div>';
    if (sj.integrated && sj.minutes)   // 회의자료 함께 낸 경우: 통합 회의록
      html += rcard('i-note', '통합 회의록', '<div class="minutes" style="white-space:pre-wrap">' + esc(sj.minutes) + '</div>');
    html += renderCards(sj);           // 요약·할 일·결정·키워드 카드(기존 헬퍼 재사용)
    // 원문(전사/상세)은 기본 접힘 — 요약이 주, 원문은 옵션(대표님 지시)
    var raw = r.transcript || r.content_md || '';
    if (raw) {
      html += '<details class="card rcard" style="padding:10px 12px">' +
              '<summary style="cursor:pointer;font-weight:600">원문 전체 보기 (펼치기)</summary>' +
              '<div style="white-space:pre-wrap;margin-top:8px;line-height:1.6">' + esc(raw) + '</div></details>';
    }
    d.innerHTML = html;
    if (l) l.style.display = 'none';
    var tp = $('mtgTop'); if (tp) tp.style.display = 'none';        // (O-0176) 상세를 볼 땐 「진행 중」·「이 폰 기록」 숨김
    var lw = $('mtgLocalWrap'); if (lw) lw.style.display = 'none';
    d.style.display = 'block';
    meetingsDetailOpen = true;
    var bk = $('mtgBackToList'); if (bk) bk.addEventListener('click', function () { showMeetingsList(); moRefreshList(); });   // (O-0626) 돌아오면 「정리본 N」 칩을 새로 센다
    var mcb = $('mtgCopy'); if (mcb) mcb.addEventListener('click', function () { copyToClipboard(meetingCopyText(r)); });
    var rn = $('mtgRename'); if (rn) rn.addEventListener('click', function () { renameMeetingPrompt(idx); });
    var dl = $('mtgDelete'); if (dl) dl.addEventListener('click', function () { confirmDeleteMeeting(idx); });
    if (moOn) { try { MtgOut.mount($('mtgOutHost'), r); } catch (e) {} }
    scrollTop();
  }
  // v9.20: 회의록 상세 [복사] 글 — 화면과 같은 순서(제목·일시·길이 → 통합 회의록 → 요약 카드들). 원문(접힌 항목)은 넣지 않는다.
  //   renderBrief · renderCards 의 순서를 따라가는 글 전용 함수이며 HTML 을 쪼개 쓰지 않는다. 비어 있는 칸은 줄을 만들지 않는다.
  function meetingCopyText(r) {
    r = r || {};
    var sj = r.summary_json || {}, out = [];
    function T(v) { return (v == null) ? '' : String(v).replace(/\s+$/, ''); }
    function list(arr, numbered) {
      var o = [];
      (Array.isArray(arr) ? arr : []).forEach(function (x, i) { var t = T(x); if (t) o.push((numbered ? (i + 1) + '. ' : '- ') + t); });
      return o;
    }
    function section(title, lines) { if (lines && lines.length) { out.push(''); out.push('[' + title + ']'); lines.forEach(function (l) { out.push(l); }); } }
    var kp = kstParts(r.created_at), when = kp ? (kp.date + ' ' + kp.time) : '', dur = fmtDurKo(memoDurSec(r));
    out.push(T(r.title) || '회의 요약');
    var meta = [when, dur ? (((r.kind === 'video') ? '영상 ' : '녹음 ') + dur) : ''].filter(function (x) { return x; }).join(' · ');
    if (meta) out.push(meta);
    if (sj.integrated && sj.minutes) section('통합 회의록', [T(sj.minutes)]);
    var b = sj.brief;
    if (b && b.headline) {
      var tut = b.mode === 'tutoring';
      section(tut ? '이번 튜터링 한 줄' : '한 줄 결론', [T(b.headline)]);
      section(tut ? '진행 상황' : '핵심', list(b.key_points, true));
      if (tut) section('교수 피드백', list(b.feedback, false));
      section(tut ? '팀 결정 사항' : '결정 사항', list(b.decisions, false));
      var td = [];
      (Array.isArray(b.todos) ? b.todos : []).forEach(function (t) {
        if (!t) return;
        var task = T(typeof t === 'string' ? t : t.task); if (!task) return;
        var tail = [];
        if (t.owner) tail.push('담당 ' + T(t.owner));
        if (t.due) tail.push('기한 ' + T(t.due));
        td.push('- ' + task + (tail.length ? ' (' + tail.join(' · ') + ')' : ''));
      });
      section(tut ? '다음까지 할 일' : '할 일', td);
      section(tut ? '미결·확인 필요' : '다음 일정·미결', list(b.next, false));
      section('상세 정리', list(b.detail, false));
    } else {
      var sum = (Array.isArray(sj.summary) ? sj.summary : []).map(T).filter(function (x) { return x; }).join(' ');
      section('요약', sum ? [sum] : []);
      section('할 일', list(sj.todos, false));
      section('결정 사항', list(sj.decisions, false));
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n');
  }
  // v5.3: 이름 변경 — 기존 modal 재사용(텍스트 입력). 서버 title 만 변경(PC 원본 무관).
  function renameMeetingPrompt(idx) {
    var r = meetingsRows[idx]; if (!r) return;
    var pass = getSyncPass();
    if (!pass) { showSyncGate(true, '이름을 변경하려면 PC 연동 암호를 입력해 주십시오.'); return; }
    modalTitle.textContent = '이름 변경';
    var cur = r.title || '';
    var html = '<div class="card rcard"><div class="h"><svg><use href="#i-note"/></svg>표시 이름 바꾸기</div>' +
      '<div style="padding:2px 2px 8px;line-height:1.6">앱에 보이는 <b>표시 이름</b>만 바뀝니다(PC에 저장된 원본 파일은 그대로입니다).</div>' +
      '<input id="mtgRenameInput" type="text" maxlength="120" value="' + esc(cur) + '" ' +
      'style="width:100%;box-sizing:border-box;padding:10px;border:1px solid #ccc;border-radius:8px;font-size:15px" placeholder="새 이름을 입력하십시오"></div>' +
      '<div class="btnrow">' +
      '<button id="mtgRenameSave" class="btn primary"><svg><use href="#i-check"/></svg>저장</button>' +
      '<button id="mtgRenameCancel" class="btn ghost sm"><svg><use href="#i-x"/></svg>취소</button>' +
      '</div>';
    modalBody.innerHTML = html;
    var inp = $('mtgRenameInput');
    $('mtgRenameCancel').addEventListener('click', closeModal);
    $('mtgRenameSave').addEventListener('click', function () {
      var nt = ((inp && inp.value) || '').trim();
      if (!nt) { toast('이름을 입력해 주십시오.'); return; }
      if (nt.length > 120) nt = nt.slice(0, 120);
      if (nt === (r.title || '')) { closeModal(); return; }   // 변화 없음
      OfficeBridge.renameMemo(r.id, nt, getSyncPass()).then(function (ok) {
        if (!ok) { toast('이름을 바꾸지 못했습니다(대상을 찾지 못함).'); return; }
        r.title = nt;                     // 로컬 캐시 갱신 → 목록·상세 즉시 반영
        closeModal(); renderMeetingsList(); openMeetingDetail(idx);
        toast('이름을 바꿨습니다.');
      }).catch(function (e) {
        closeModal();
        if (e && e.badpass) { setSyncPass(''); showSyncGate(true, '암호가 맞지 않습니다. 다시 입력해 주십시오.'); }
        else toast('이름 변경에 실패했습니다. 잠시 후 다시 시도해 주십시오.');
      });
    });
    modal.style.display = 'flex';
    setTimeout(function () { if (inp) try { inp.focus(); inp.select(); } catch (e) {} }, 60);
  }
  // v5.3: 삭제 — 소프트삭제(hide_memo 재사용, 복구 가능). 확인은 기존 시트(openSheet) 재사용.
  function confirmDeleteMeeting(idx) {
    var r = meetingsRows[idx]; if (!r) return;
    var pass = getSyncPass();
    if (!pass) { showSyncGate(true, '삭제하려면 PC 연동 암호를 입력해 주십시오.'); return; }
    openSheet('이 회의록을 삭제할까요?',
      '목록에서 사라집니다. 소프트삭제라 서버 원본과 PC 파일은 남아 있어(복구 가능) 안심하셔도 됩니다.',
      '삭제', function () {
        OfficeBridge.hideMemo(r.id, getSyncPass()).then(function () {
          meetingsRows.splice(idx, 1);          // 로컬 캐시에서 제거
          showMeetingsList(); renderMeetingsList();
          toast('삭제했습니다.');
        }).catch(function (e) {
          if (e && e.badpass) { setSyncPass(''); showSyncGate(true, '암호가 맞지 않습니다. 다시 입력해 주십시오.'); }
          else toast('삭제에 실패했습니다. 잠시 후 다시 시도해 주십시오.');
        });
      });
  }

  /* ---------- (O-0176 D) 진행 중인 메모 · 회의록 ----------
   * 예전 홈 「지난 메모」(이 폰 기록)와 「회의 요약」(서버)을 「회의록」 하나로 합쳤다.
   *   · 홈: 끝나지 않은 것(정리중·임시저장·재시도)이 있을 때만 「진행 중인 메모」 칸(최대 3건 + 「외 N건 · 회의록에서 보기」).
   *   · 회의록 화면 맨 위 「진행 중」: 같은 목록 전부(없으면 「없어요」 한 줄).
   *   · 회의록 화면 맨 아래 접힘 「이 폰에서 보낸 기록」: 끝난 것(사진·영상·명함 결과 포함) — 예전 지난 메모의 완료 항목.
   * 누르면 예전과 같은 onHistoryClick(재전송·임시저장 자료 붙이기·삭제·결과 보기 그대로). */
  var HOME_PROG_MAX = 3;
  var PROG_FOLD_KEY = 'smart_prog_fold';
  function progFolded() { try { return localStorage.getItem(PROG_FOLD_KEY) === '1'; } catch (e) { return false; } }
  if ($('homeProgHead')) $('homeProgHead').addEventListener('click', function () {
    try { if (progFolded()) localStorage.removeItem(PROG_FOLD_KEY); else localStorage.setItem(PROG_FOLD_KEY, '1'); } catch (e) {}
    renderHistory();
  });
  function iconFor(kind) { return kind === 'photo' ? 'i-image' : kind === 'video' ? 'i-video' : kind === 'search' ? 'i-card' : 'i-mic'; }
  function historyItemHtml(e) {
    var badge, cls;
    if (e.status === 'done') { badge = '완료'; cls = 'b-ok'; }
    else if (e.status === 'draft') { badge = '임시저장'; cls = 'b-draft'; }   // v3.8: 아직 안 보낸 녹음
    else if (e.status === 'failed') { badge = '재시도'; cls = 'b-wait'; }
    else if (e.status === 'lost') { badge = e.recType === 'unsent' ? '안 보낸 녹음' : '끊긴 녹음'; cls = 'b-wait'; }   // v9.10: 폰에 남아 있는 녹음
    else { badge = '정리중'; cls = 'b-proc'; }
    var vp = (videoProg && videoProg[e.id]) || '';
    var sub = (vp && e.status !== 'done') ? vp : (e.date || '');
    if (e.status === 'lost' && e.recSub) sub = e.recSub;
    return '<button class="card item" data-id="' + e.id + '">' +
      '<span class="ic"><svg><use href="#' + iconFor(e.kind) + '"/></svg></span>' +
      '<span class="tx"><b>' + esc(e.title) + '</b><small>' + esc(sub) + '</small></span>' +
      '<span class="badge ' + cls + '">' + badge + '</span>' +
      '<svg class="chev"><use href="#i-chev-r"/></svg></button>';
  }
  function wireHistoryItems(host) {
    Array.prototype.forEach.call(host.querySelectorAll('.item'), function (el) {
      el.addEventListener('click', function () { onHistoryClick(el.getAttribute('data-id')); });
    });
  }
  function renderHistory() {
    var list = HistoryModule.list();
    var prog = list.filter(function (e) { return e.status !== 'done'; });
    var done = list.filter(function (e) { return e.status === 'done'; });
    // ① 홈 「진행 중인 메모」 — 있을 때만
    var wrap = $('homeProgress');
    if (wrap) wrap.style.display = prog.length ? '' : 'none';
    var pf = progFolded(), ph = $('homeProgHead');                 // (O-0176) 접힘이면 목록만 숨김(건수는 제목 옆에 그대로)
    if (ph) { ph.classList.toggle('folded', pf); ph.setAttribute('aria-expanded', pf ? 'false' : 'true'); }
    if (historyList) historyList.style.display = pf ? 'none' : '';
    if (historyCount) historyCount.textContent = prog.length ? prog.length + '건 · 끝나면 「회의록」에' : '';
    if (historyList) {
      var rest = prog.length - HOME_PROG_MAX;
      historyList.innerHTML = prog.slice(0, HOME_PROG_MAX).map(historyItemHtml).join('') +
        (rest > 0 ? '<button type="button" class="prog-more" id="homeProgMore">외 ' + rest + '건 · 회의록에서 보기</button>' : '');
      wireHistoryItems(historyList);
      var pm = $('homeProgMore'); if (pm) pm.addEventListener('click', openMeetings);
    }
    // ② 회의록 화면 「진행 중」 칸
    var mp = $('mtgProgress');
    if (mp) {
      mp.innerHTML = prog.length ? prog.map(historyItemHtml).join('')
        : '<div class="empty-note">정리 중이거나 임시 저장한 녹음은 없습니다.</div>';
      wireHistoryItems(mp);
    }
    try { if (isOpen($('meetingsView'))) meetingsScene(); } catch (e) {}      // v9.4: 정리 중인 수가 바뀌면 케이 한마디도
    var mc = $('mtgProgCount'); if (mc) mc.textContent = prog.length ? prog.length + '건' : '';
    // ③ 회의록 화면 맨 아래 「이 폰에서 보낸 기록」(끝난 것, 접힘)
    var lw = $('mtgLocalWrap'), ml = $('mtgLocal');
    if (lw) lw.style.display = (done.length && !meetingsDetailOpen) ? '' : 'none';
    var lc = $('mtgLocalCount'); if (lc) lc.textContent = done.length ? done.length + '건' : '';
    if (ml) { ml.innerHTML = done.map(historyItemHtml).join(''); wireHistoryItems(ml); }
  }
  function onHistoryClick(id) {
    var e = HistoryModule.get(id); if (!e) return;
    if (e.status === 'done') {
      if (e.kind === 'photo' || e.kind === 'video') showResult(id);
      else openModal(e);
    } else if (e.status === 'lost') {
      recFindItemOpen(e.recGid);   // v9.10 끊긴 녹음 · 보내지 않은 녹음 — [여기까지 저장] · [이어서 녹음] · [목록에서 빼기]
    } else if (e.status === 'draft') {
      openDraftModal(e);           // v3.8 임시저장 — 자료 붙이기 + [PC 보내기] + 삭제
    } else if (e.status === 'failed') {
      openFailedModal(e);          // 실패 항목도 눌러서 열림 — 사유 안내 + [다시 보내기]/[삭제] (2026-09-21)
    } else if (e.status === 'processing') {
      openProcessingModal(e);      // v5.1: 정리중 — 상태 안내 + [계속 기다리기]/[삭제](굳었을 때 직접 지울 수 있게)
    } else {
      openScreen(processing); setProcessing('PC에서 정리 중…', 'got', procWhat(id)); startPolling(id, e.token);
    }
  }
  /* ---------- 정리중(processing) 항목: 상태 안내 + 계속 기다리기 + 삭제 (v5.1) ----------
   * 예전엔 'processing' 항목을 누르면 정리중 화면+폴링만 떠서, 서버 미수신으로 굳은 항목을 지울 UI가
   * 전혀 없었다(2026-09-22 CCUBIO 사고). 이제 눌러서 상태를 보고, 굳었으면 직접 [삭제] 할 수 있다.
   *   ⚠️ 삭제는 '명시적 사용자 탭'으로만 — 정상 진행 중인 정리를 성급히 지우지 않는다. */
  function openProcessingModal(e) {
    modalTitle.textContent = (e.title || '메모') + '  ·  ' + (e.date || '');
    var html = '<div class="card rcard"><div class="h"><svg><use href="#i-spark"/></svg>PC에서 정리 중</div>' +
      '<div style="padding:2px 2px 0;line-height:1.6">' +
      '이 메모는 지금 PC에서 정리 중입니다.<br>' +
      '만약 <b>10분 넘게 계속 “정리 중”에서 멈춰</b> 있다면, 전송이 PC까지 닿지 못했을 수 있습니다' +
      '(그럴 땐 잠시 뒤 자동으로 <b>실패</b>로 바뀌어 다시 보낼 수 있습니다).<br>' +
      '지금 바로 정리하려면 아래 <b>삭제</b>로 이 항목을 지우고 다시 녹음해 보내 주십시오.' +
      '</div></div>' +
      '<div class="btnrow">' +
      '<button id="mProcWait" class="btn primary"><svg><use href="#i-refresh"/></svg>계속 기다리기</button>' +
      '<button id="mProcDel" class="btn ghost sm danger"><svg><use href="#i-trash"/></svg>삭제</button>' +
      '</div>';
    modalBody.innerHTML = html;
    $('mProcWait').addEventListener('click', function () {
      closeModal(); openScreen(processing); setProcessing('PC에서 정리 중…', 'got', procWhat(e.id)); startPolling(e.id, e.token);
    });
    $('mProcDel').addEventListener('click', function () {
      if (videoPollers[e.id]) { clearInterval(videoPollers[e.id]); delete videoPollers[e.id]; }
      delete videoProg[e.id];
      if (pollingId === e.id) stopPolling();
      OfficeBridge.dropPending(e.id);              // 남은 원본(있으면) 함께 정리
      HistoryModule.remove(e.id); closeModal(); renderHistory(); toast('삭제했습니다.');
    });
    modal.style.display = 'flex';
  }
  /* ---------- 전송 실패한 메모: 사유 안내 + 다시 보내기 + 삭제 (2026-09-21) ----------
   * 예전엔 실패 항목을 누르면 화면 변화 없이 조용히 재시도만 돌아 "눌러도 반응이 없다"고 느껴졌다.
   * 이제 항목을 누르면 모달로 사유를 보여주고, [다시 보내기](즉시 피드백)·[삭제](영영 갇히지 않게)를 준다. */
  function openFailedModal(e) {
    modalTitle.textContent = (e.title || '메모') + '  ·  ' + (e.date || '');
    var reason = e.error ? esc(e.error) : '인터넷 연결이 끊겼을 수 있습니다';
    var html = '<div class="card rcard"><div class="h"><svg><use href="#i-flag"/></svg>전송 실패</div>' +
      '<div style="padding:2px 2px 0;line-height:1.6">' +
      '이 항목을 PC로 보내지 못했습니다.<br><b>사유:</b> ' + reason + '<br><br>' +
      '📶 인터넷 연결(와이파이·데이터)과 PC가 켜져 있는지 확인하고 <b>다시 보내기</b>를 눌러 주십시오.<br>' +
      '녹음·파일은 이 기기에 안전하게 보관돼 있습니다.' +
      '</div></div>' +
      '<div class="btnrow">' +
      '<button id="mRetry" class="btn primary"><svg><use href="#i-refresh"/></svg>다시 보내기</button>' +
      '<button id="mFailDel" class="btn ghost sm danger"><svg><use href="#i-trash"/></svg>삭제</button>' +
      '</div>';
    modalBody.innerHTML = html;
    $('mRetry').addEventListener('click', function () { closeModal(); retryFailedMemo(e.id); });
    $('mFailDel').addEventListener('click', function () {
      // v7.9: 확인을 한 번 거친다(confirm() 금지 → 기존 시트).
      openSheet('이 항목을 삭제할까요?',
        'PC로 보내지 못한 항목입니다. 지우면 폰에 보관된 녹음·파일도 함께 지워져 되살릴 수 없습니다.',
        '삭제', function () {
          // v7.8: 보관 원본(IndexedDB pending)도 함께 지운다 — 남겨 두면 목록에서 지운 뒤에도 다음 앱 실행·인터넷 복귀 때
          //   flush() 가 그 녹음·파일을 PC로 자동 전송했다(지운 항목이 보내짐). [정리중] 삭제(mProcDel)와 같은 처리.
          OfficeBridge.dropPending(e.id);
          HistoryModule.remove(e.id); closeModal(); renderHistory(); toast('삭제했습니다.');
        });
    });
    modal.style.display = 'flex';
  }
  function retryFailedMemo(id) {
    var e = HistoryModule.get(id); if (!e) return;
    toast('다시 보내는 중…');
    HistoryModule.update(id, { status: 'processing', error: null });   // 즉시 '정리중'으로 보이게(재시도 시작 표시)
    renderHistory();
    var handled = false, failErr = null;
    // v5.1: 보존된 원본(sent:true 로 대기 중이던 것 포함)을 재전송 대상으로 되돌린 뒤 flush.
    OfficeBridge.markResendable(id).then(function () {
      return OfficeBridge.flush(function (memo) {
        if (memo.id === id) {           // 대기열에서 이 항목 재업로드 성공 → 결과 폴링
          handled = true;
          HistoryModule.update(id, { status: 'processing', error: null }); renderHistory();
          startPolling(id, e.token);
          noticeSkippedMaterials(memo);
        }
      }, function (memo, err) { if (memo.id === id) failErr = err; });   // v6.4: 실패 이유 받기
    }).then(function () {
      if (!handled) {                 // 못 보냈으면(대기열에 없음/또 실패) 실패로 되돌리고 사유 안내
        HistoryModule.update(id, { status: 'failed', error: failErr ? friendlyErr(failErr) : (e.error || null) }); renderHistory();
        showBanner('⚠️ 다시 보내기에 실패했습니다. ' + (failErr ? esc(friendlyErr(failErr)) : '인터넷 연결과 PC 상태를 확인하고 잠시 후 다시 시도해 주십시오.'));
      }
    }).catch(function () {
      if (!handled) { HistoryModule.update(id, { status: 'failed' }); renderHistory(); }
      showBanner('⚠️ 다시 보내기에 실패했습니다. 인터넷 연결을 확인해 주십시오.');
    });
  }

  /* ---------- 상세 모달 ---------- */
  function openModal(e) {
    modalTitle.textContent = e.title + '  ·  ' + e.date;
    var sj = e.summary_json || {};
    var html = '';
    if (sj.integrated && sj.minutes)   // 통합 회의록(회의자료 함께 낸 경우)
      html += rcard('i-note', '통합 회의록', '<div class="minutes" style="white-space:pre-wrap">' + esc(sj.minutes) + '</div>');
    html += renderCards(sj);
    // 전사 원문은 PC(.md)에만 보관 — 앱 모달에는 표시하지 않음(2026-09-21)
    html += '<div id="mDocBtns">' + renderDocButtons(e) + '</div>';
    html += '<div class="btnrow"><button id="mDelete" class="btn ghost sm danger"><svg><use href="#i-trash"/></svg>삭제</button></div>';
    modalBody.innerHTML = html;
    wireDocButtons($('mDocBtns'), e);
    $('mDelete').addEventListener('click', function () { HistoryModule.remove(e.id); closeModal(); renderHistory(); });
    modal.style.display = 'flex';
  }
  function closeModal() {
    var h = modalOnClose; modalOnClose = null;
    modal.style.display = 'none';
    if (h) { try { h(); } catch (x) {} }
  }
  if (modalClose) modalClose.addEventListener('click', closeModal);
  if (modal) modal.addEventListener('click', function (ev) { if (ev.target === modal) closeModal(); });

  /* ===================== 사진·영상: 미리보기 + 설명 → 묶음 전송 ===================== */
  var filePanel = $('filePanel'), pendingFiles = [], pendingKind = null;
  function reviewFiles(fileList, kind) {
    var arr = Array.prototype.slice.call(fileList || []);
    if (!arr.length) return;
    // v6.6: 사진·영상 모두 한 파일 5GB까지(옛 값: 사진 45MB, 영상 상한 없음). 큰 영상은 40MB 조각으로 나눠 전송.
    arr = keepSendable(arr);
    if (!arr.length) return;
    pendingFiles = arr; pendingKind = kind;
    var t = now();
    if ($('filePanelTitle')) $('filePanelTitle').textContent = (kind === 'photo' ? '사진 보내기' : '영상 보내기');
    $('fileTitle').value = (kind === 'photo' ? '사진 ' : '영상 ') + t.date + ' ' + t.time + (arr.length > 1 ? (' 외 ' + arr.length + '개') : '');
    $('fileNote').value = '';
    $('fileKindLabel').textContent = (kind === 'photo' ? '사진' : '영상') + ' ' + arr.length + '개';
    $('cardCheckWrap').style.display = kind === 'photo' ? 'flex' : 'none';
    if ($('isCard')) $('isCard').checked = false;
    var prev = $('filePreview');
    if (kind === 'photo') {
      prev.innerHTML = '<div class="thumbs"></div>';
      var box = prev.querySelector('.thumbs');
      arr.slice(0, 8).forEach(function (f, i) {
        var t2 = document.createElement('div'); t2.className = 'thumb';
        t2.innerHTML = '<span class="n">' + (i + 1) + '</span>';
        var im = document.createElement('img');
        thumbSrc(im, f);                          // v6.6: readAsDataURL(통째 읽기) → 주소만
        t2.appendChild(im); box.appendChild(t2);
      });
      if (arr.length > 8) box.insertAdjacentHTML('beforeend', '<div class="morethumb">+' + (arr.length - 8) + '</div>');
    } else {
      prev.innerHTML = '<div class="vfiles">' + arr.map(function (f) {
        var mb = Math.round((f.size || 0) / 1024 / 1024 * 10) / 10;
        return '<div class="filemeta"><svg><use href="#i-video"/></svg>' + esc(f.name || '영상') + (mb ? ' · ' + mb + 'MB' : '') + '</div>';
      }).join('') + '</div>';
    }
    openScreen(filePanel);
  }
  if ($('fileCancel')) $('fileCancel').addEventListener('click', function () {
    pendingFiles = []; pendingKind = null; setScanPanel(false);
    if (filePanelFromChat) { filePanelFromChat = false; openChat(); return; }   // (O-0176) 채팅 ＋ 에서 왔으면 채팅으로
    showHome();
  });
  if ($('fileSend')) $('fileSend').addEventListener('click', function () {
    if (!pendingFiles.length) { showHome(); return; }
    var files = pendingFiles, kind = pendingKind;
    var title = ($('fileTitle').value || '').trim();
    var note = ($('fileNote').value || '').trim();
    var isCard = kind === 'photo' && $('isCard') && $('isCard').checked;
    var asScan = pendingScan && kind === 'photo' && SCAN_HUB === 'on';
    if (asScan) { files = [files[0]]; isCard = false; }
    pendingScan = false; if ($('filePanel')) $('filePanel').classList.remove('scan-mode');
    filePanelFromChat = false;                               // (O-0176) 보낸 뒤엔 홈(「진행 중인 메모」에서 상태 확인)
    pendingFiles = []; pendingKind = null;
    sendFiles(files, kind, title, note, isCard, asScan);
  });

  // 라우터: 영상 중 큰 것(>45MB)은 조각 전송(백그라운드), 나머지는 묶음 전송(포그라운드)
  var VIDEO_CHUNK_LIMIT = 45 * 1024 * 1024;
  function sendFiles(files, kind, title, note, isCard, asScan) {
    if (!files || !files.length) return;
    if (kind === 'video') {
      var big = [], small = [];
      Array.prototype.forEach.call(files, function (f) { ((f.size || 0) > VIDEO_CHUNK_LIMIT ? big : small).push(f); });
      if (small.length) sendBatchMemo(small, 'video', title, note, false);
      if (big.length) sendChunkedVideos(big, title, note);
      if (!small.length) showHome();
      return;
    }
    sendBatchMemo(files, kind, title, note, isCard, asScan);
  }

  /* 긴 영상: 조각 전송 + 백그라운드 진행(다른 기능 안 막음 — 대원칙) */
  var videoProg = {}, videoPollers = {};
  function sendChunkedVideos(list, title, note) {
    Array.prototype.forEach.call(list, function (file, idx) {
      var t = now();
      var mb = Math.round((file.size || 0) / 1024 / 1024);
      var memo = {
        id: OfficeBridge.uuid(), token: OfficeBridge.token(),
        title: (title || '긴 영상') + (list.length > 1 ? (' (' + (idx + 1) + ')') : ''),
        kind: 'video', note: note || null, date: t.date, time: t.time
      };
      HistoryModule.add({ id: memo.id, token: memo.token, title: memo.title, date: t.date, time: t.time, status: 'pending', kind: 'video' });
      videoProg[memo.id] = '올릴 준비 중… (' + mb + 'MB)';
      renderHistory();
      OfficeBridge.sendVideoChunked(memo, file, function (phase, done, total) {
        videoProg[memo.id] = '올리는 중 ' + done + '/' + total + ' 조각';
        renderHistory();
      }).then(function () {
        HistoryModule.update(memo.id, { status: 'processing' });
        videoProg[memo.id] = 'PC에서 분석 준비 중…';
        renderHistory();
        startVideoPolling(memo.id, memo.token);
      }).catch(function (e) {
        HistoryModule.update(memo.id, { status: 'failed', error: String(e && e.message || e) });
        delete videoProg[memo.id]; renderHistory();
        toast('긴 영상 업로드 실패 — 홈 「진행 중인 메모」에서 다시 시도해 주십시오.');
      });
    });
    toast('긴 영상은 시간이 걸립니다. 다른 일 하셔도 됩니다 — 홈 「진행 중인 메모」에서 상태를 볼 수 있습니다.');
    showHome();
  }
  /* 긴 음성(2시간 등): 조각 전송 + 백그라운드 진행(긴 영상과 동일 UX — 다른 기능 안 막음) */
  function sendChunkedAudioMemo(memo, blob) {
    var mb = Math.round((blob.size || 0) / 1024 / 1024);
    HistoryModule.add({ id: memo.id, token: memo.token, title: memo.title, date: memo.date, time: memo.time, status: 'pending', kind: 'audio' });
    videoProg[memo.id] = '올릴 준비 중… (' + mb + 'MB)';
    renderHistory();
    OfficeBridge.sendAudioChunked(memo, blob, function (phase, done, total) {
      videoProg[memo.id] = '올리는 중 ' + done + '/' + total + ' 조각';
      renderHistory();
    }).then(function () {
      HistoryModule.update(memo.id, { status: 'processing' });
      videoProg[memo.id] = 'PC에서 정리 준비 중…';
      renderHistory();
      startVideoPolling(memo.id, memo.token);
      noticeSkippedMaterials(memo);
    }).catch(function (e) {
      HistoryModule.update(memo.id, { status: 'failed', error: friendlyErr(e) });
      delete videoProg[memo.id]; renderHistory();
      toast('긴 음성 업로드 실패 — ' + friendlyErr(e) + ' 홈 「진행 중인 메모」에서 다시 보내 주십시오.');
    });
    toast('긴 녹음은 조각으로 나눠 보냅니다. 다른 일 하셔도 됩니다 — 홈 「진행 중인 메모」에서 상태를 볼 수 있습니다.');
    showHome();
  }
  function startVideoPolling(id, token) {
    if (videoPollers[id]) return;
    var started = Date.now();
    var lastRowAt = Date.now();      // 무행(서버 미수신) 지속 감지 — v5.1
    videoPollers[id] = setInterval(function () {
      OfficeBridge.poll(id, token).then(function (res) {
        if (!res) {                  // 행 없음 = 서버 미수신. STUCK_MS 넘게 지속되면 자동복구.
          if (Date.now() - lastRowAt > STUCK_MS) {
            clearInterval(videoPollers[id]); delete videoPollers[id]; delete videoProg[id]; autoFailStuck(id);
          }
          return;
        }
        lastRowAt = Date.now();
        if (res.status === 'done') {
          clearInterval(videoPollers[id]); delete videoPollers[id]; delete videoProg[id];
          HistoryModule.update(id, {
            status: 'done', kind: res.kind, transcript: res.transcript, summary_json: res.summary_json,
            content_md: res.content_md, pdf_url: res.pdf_url, docx_url: res.docx_url, pptx_url: res.pptx_url,
            title: res.title, error: res.error || null
          });
          OfficeBridge.dropPending(id);                    // 실제 정리 완료 확인 → 폰 원본 삭제(안전)
          renderHistory();
          toast((res.kind === 'audio' ? '🎙️ 긴 녹음 정리 완료' : '🎬 영상 정리 완료') + ' — 「회의록」에서 볼 수 있습니다.');
        } else {
          if (res.progress_msg) { videoProg[id] = res.progress_msg; renderHistory(); }
          if (Date.now() - started > 3 * 60 * 60 * 1000) { clearInterval(videoPollers[id]); delete videoPollers[id]; }  // 최장 3시간
        }
      }).catch(function () {});
    }, 5000);
  }

  /* ---------- v9.7x(O-0727 안2) 긴 녹음 올리기: 화면 켜 두기 · 진행 문구 · 이어 올리기 ----------
   * 새 화면·새 단추 없이, 홈 「진행 중인 메모」 줄의 작은 글씨(videoProg)에 붙인다. 올리는 로직·잠금은 office-bridge.js(sendAudioChunked).
   * 끄기: office-bridge.js 의 AUDIO_UPLOAD_RESUME=false (그러면 아래 연결도 일어나지 않는다 — 훅이 불리지 않고 resumeAudioUploads 는 0 을 돌려준다). */
  var upWakeOn = false, upWakeLock = null;
  var upRenderAt = {};
  function uploadWake(on) {
    on = !!on; upWakeOn = on;
    try {
      if (on) {
        if (navigator.wakeLock && !upWakeLock && !document.hidden) navigator.wakeLock.request('screen').then(function (l) {
          if (!upWakeOn) { try { l.release(); } catch (e) {} return; }
          upWakeLock = l; try { l.addEventListener('release', function () { upWakeLock = null; }); } catch (e) {}
        }, function () {});
      } else if (upWakeLock) { upWakeLock.release(); upWakeLock = null; }
    } catch (e) {}
    try {                                   // 폰 앱: 창 자체에 「화면 켜 두기」(KBridge.keepScreenOn, v9.6 APK 부터). 음성 대화가 켜 둔 동안엔 끄지 않는다
      if (on || !callWakeNative) { var kb = kbPlugin(); if (kb && kb.keepScreenOn) { var pr = kb.keepScreenOn({ on: on }); if (pr && pr.catch) pr.catch(function () {}); } }
    } catch (e) {}
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && upWakeOn) uploadWake(true); });
  function audioUpText(info) {
    var n = Math.min(info.total, info.done), pct = info.size ? Math.min(99, Math.floor((info.sent / info.size) * 100)) : 0;
    if (info.retry) return '올리는 중 ' + n + '/' + info.total + ' 조각 · 연결이 불안정해 다시 올리는 중… 화면을 켜 두십시오';
    var est = '';
    if (info.eta != null && isFinite(info.eta)) {
      var m = Math.max(1, Math.ceil(info.eta / 60));
      est = ' · 약 ' + (m < 60 ? m + '분' : (Math.round(m / 6) / 10) + '시간');
    }
    return '올리는 중 ' + n + '/' + info.total + ' 조각 · ' + pct + '%' + est + ' · 화면을 켜 두십시오';
  }
  if (OfficeBridge.setAudioUploadHooks) OfficeBridge.setAudioUploadHooks({
    wake: function (on) { uploadWake(on); },
    progress: function (id, info) {
      var e = HistoryModule.get(id); if (!e || e.status === 'done') return;
      videoProg[id] = audioUpText(info);
      // 진행 문구는 그 항목 줄의 작은 글씨만 바꾼다 — 목록 전체를 다시 그리면(1초마다) [삭제]·[다시 보내기] 첫 탭이 먹히지 않을 수 있다.
      // 줄이 아직 없을 때만(처음·5초에 한 번) 전체를 다시 그린다. 시작·완료·실패는 각자 renderHistory 를 부른다.
      var els = [];
      try { els = document.querySelectorAll('.item[data-id="' + id + '"] .tx small'); } catch (x) {}
      if (els.length) { Array.prototype.forEach.call(els, function (el) { el.textContent = videoProg[id]; }); return; }
      var t = Date.now(); if (t - (upRenderAt[id] || 0) < 5000) return;
      upRenderAt[id] = t; renderHistory();
    },
    done: function (id) {                    // 누가 올렸든(새로 보내기·다시 보내기·자동 이어 올리기) 끝나면 같은 마무리
      var e = HistoryModule.get(id); if (!e || e.status === 'done') return;
      HistoryModule.update(id, { status: 'processing', error: null });
      videoProg[id] = 'PC에서 정리 준비 중…'; renderHistory();
      if (e.token) startVideoPolling(id, e.token);
    },
    fail: function (id, err) {               // 부른 쪽(sendChunkedAudioMemo·임시저장 보내기)은 자기 방식으로 한 번 더 정리한다 — 나중 것이 이긴다
      var e = HistoryModule.get(id); delete videoProg[id];
      if (e && (e.status === 'pending' || e.status === 'processing')) HistoryModule.update(id, { status: 'failed', error: friendlyErr(err) });
      renderHistory();
    }
  });
  var audioResumeAt = 0;
  function resumeAudioNow() {
    try {
      if (!OfficeBridge.resumeAudioUploads) return;
      var t = Date.now(); if (t - audioResumeAt < 3000) return; audioResumeAt = t;      // 화면 복귀·앱 활성화·인터넷 복구가 한꺼번에 와도 한 번만
      OfficeBridge.resumeAudioUploads({
        onStart: function (memo) {
          var e = HistoryModule.get(memo.id);
          if (e && e.status !== 'done') {
            if (e.status === 'failed') HistoryModule.update(memo.id, { status: 'pending', error: null });
            videoProg[memo.id] = '이어서 올리는 중… 화면을 켜 두십시오'; renderHistory();
          }
        }
      });
    } catch (e) {}
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) resumeAudioNow(); });
  window.addEventListener('online', function () { resumeAudioNow(); });
  try { if (window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.App) Capacitor.Plugins.App.addListener('appStateChange', function (st) { if (st && st.isActive) resumeAudioNow(); }); } catch (e) {}

  function sendBatchMemo(files, kind, title, note, isCard, asScan) {
    if (!files || !files.length) return;
    var t = now();
    var noteFull = note || '';
    if (isCard) noteFull = noteFull ? ('명함. ' + noteFull) : '명함';
    var scan = !!(asScan && SCAN_HUB === 'on' && kind === 'photo');
    if (scan) { files = [files[0]]; noteFull = '영수증'; }    // 영수증: note 는 정확히 '영수증', 한 장만
    var memo = {
      id: OfficeBridge.uuid(), token: OfficeBridge.token(),
      title: title || ((kind === 'photo' ? '사진 ' : '영상 ') + t.date + ' ' + t.time),
      kind: kind, note: noteFull || null, date: t.date, time: t.time
    };
    if (scan) {
      memo.scan = rpScan();
    }
    var hrec = { id: memo.id, token: memo.token, title: memo.title, date: t.date, time: t.time, status: 'pending', kind: kind };
    if (scan) { var pf = rpFields(); if (pf.card_pick) hrec.card_pick = pf.card_pick; if (pf.memo_pick) hrec.memo_pick = pf.memo_pick; }
    HistoryModule.add(hrec);
    renderHistory();
    openScreen(processing); setProcessing('⬆️ 올리는 중… (' + files.length + '개)', 'send', 'media');
    OfficeBridge.sendBatch(memo, files, function (done, total) {
      setProcessing('⬆️ 올리는 중… ' + done + '/' + total);
    }).then(function () {
      HistoryModule.update(memo.id, { status: 'processing' }); renderHistory();
      setProcessing(scan ? '🧾 영수증을 읽는 중… (보통 1~2분)' : kind === 'photo' ? '🖼️ 사진 분석 중… (명함이면 등록합니다)' : '🎬 영상 분석 중… (조금 걸릴 수 있습니다)', 'got', 'media');
      startPolling(memo.id, memo.token);
    }).catch(function (e) {
      HistoryModule.update(memo.id, { status: 'failed', error: String(e && e.message || e) });
      renderHistory(); showHome();
      showBanner('⚠️ 업로드 실패: ' + (e && e.message || e) + '. 홈 <b>진행 중인 메모</b>에서 다시 눌러 주십시오.');
    });
  }
  if ($('btnPhoto')) $('btnPhoto').addEventListener('click', function () { $('photoInput').click(); });
  $('photoInput').addEventListener('cancel', function () { photoAsScan = false; photoAsCard = false; });                            // 사진 고르기 창을 그냥 닫았을 때도 영수증·명함 모드를 푼다
  if ($('btnVideo')) $('btnVideo').addEventListener('click', function () { $('videoInput').click(); });
  $('photoInput').addEventListener('change', function () {
    if (this.files && this.files.length) {
      if (RECEIPT_MULTI === 'on' && SCAN_HUB === 'on' && rcb && rcb.step === 'pick') {      // v9.32: 열려 있는 묶음에 더 담기
        rcbOpen(this.files, true);
      } else if (photoAsScan && SCAN_HUB === 'on' && RECEIPT_MULTI === 'on' && this.files.length > 1) {     // v9.32: 영수증 여러 장 → 묶음 보내기 화면(1장이면 아래 예전 길 그대로)
        rcbOpen(this.files, false);
      } else if (photoAsScan && SCAN_HUB === 'on') {                   // 영수증 모드: 한 장만(여러 장이면 첫 장 + 안내 한 줄)
        if (RECEIPT_GALLERY_SCAN === 'on' && this.files.length === 1) openReceiptScan(filePanelFromChat, this.files[0], true);     // v9.73: 사진첩 한 장도 보정 화면으로(못 읽는 사진은 원본 그대로 아래 길로)
        else receiptToPanel(this.files[0], this.files.length > 1);
      } else {
        reviewFiles(this.files, 'photo'); setScanPanel(false);
      }
      if (photoAsCard) {                                        // (O-0176) 채팅 ＋ 「명함 등록」 — 명함 스위치를 켠 채로(끄면 일반 사진 PC 정리)
        if ($('isCard')) $('isCard').checked = true;
        if ($('filePanelTitle')) $('filePanelTitle').textContent = (SCAN_CARD === 'on' && !filePanelFromChat) ? '명함 등록' : '명함 등록 · 사진 PC 정리';     // v9.99: 머리줄에서 안 잘리게 짧게
      }
    } else filePanelFromChat = false;
    photoAsCard = false; photoAsScan = false; this.value = '';
  });
  $('videoInput').addEventListener('change', function () {
    if (this.files && this.files.length) { reviewFiles(this.files, 'video'); if ($('filePanelTitle')) $('filePanelTitle').textContent = '영상 정리 (PC로)'; }
    else filePanelFromChat = false;
    this.value = '';
  });
  /* (O-0176) 홈 「사진 보내기」「영상 보내기」 칸을 뺀 대신 채팅 입력줄 [＋]를 누르면 고르기 창:
   *   ① 파일·사진을 케이에게(예전 ＋ 그대로) ② 명함 등록·사진 PC 정리(예전 홈 사진 보내기 — collect 사진 정리·명함 등록)
   *   ③ 영상 정리(예전 홈 영상 보내기 — 45MB 넘으면 조각 전송·PC 영상 정리). ②③은 채팅 첨부(케이에게)와 다른 길이라 그대로 살린다.
   *   글 쓰는 중(폰 네이티브 입력 바)의 ＋ 는 예전처럼 곧장 파일 고르기(native-input.js) — 이 창은 웹 입력줄 ＋ 에서만.
   *   뒤로가기로 닫힘(goBack 의 .shin-sheet 처리). 보내기 뒤에는 홈 「진행 중인 메모」에서 상태가 보인다. */
  var photoAsCard = false, filePanelFromChat = false;
  var photoAsScan = false, pendingScan = false;
  function setScanPanel(on, extra) {
    pendingScan = !!(SCAN_HUB === 'on' && on && pendingFiles.length);
    var fp = $('filePanel'); if (fp) fp.classList.toggle('scan-mode', pendingScan);
    var n = $('scanFileNote');
    if (n) { n.style.display = pendingScan ? 'block' : 'none'; n.textContent = pendingScan ? (RECEIPT_MULTI === 'on' ? '영수증 한 장입니다. 여러 장은 사진을 한꺼번에 고르면 장마다 따로 읽습니다.' : ('영수증은 한 번에 한 장만 읽습니다.' + (extra ? ' 고르신 사진 중 첫 장만 보냅니다.' : ''))) : ''; }
    if (pendingScan) {
      if ($('filePanelTitle')) $('filePanelTitle').textContent = '영수증 등록';
      if ($('fileKindLabel')) $('fileKindLabel').textContent = '영수증 1장';
      var t = now(); if ($('fileTitle')) $('fileTitle').value = '영수증 ' + t.date + ' ' + t.time;
      if ($('cardCheckWrap')) $('cardCheckWrap').style.display = 'none';
      if ($('isCard')) $('isCard').checked = false;
    }
    var rpx = $('rcptPick');                                  // v9.51: 보내기 전 카드·메모 (영수증 모드에서만)
    if (rpx) {
      if (pendingScan && rpOn()) { RP.memo = ''; rpx.innerHTML = rpHtml(); rpx.style.display = 'block'; rpBind(rpx); }
      else { rpx.style.display = 'none'; rpx.innerHTML = ''; }
    }
  }
  // 영수증 등록 길(＋ 창 「영수증 등록」과 홈 「스캔」 창이 같이 쓴다) — 사진 한 장 고르기로 들어간다.
  // 사진 한 장(갤러리에서 고른 것이든 스캔 화면이 만든 JPEG 든)을 「영수증 등록」 패널로 — 두 길이 똑같은 함수 하나를 지난다(photoAsScan → 패널 → sendBatchMemo asScan).
  function receiptToPanel(file, extra) {
    reviewFiles([file], 'photo'); setScanPanel(true, !!extra);
  }
  function receiptPick(fc) { photoAsScan = true; filePanelFromChat = fc !== false; $('photoInput').click(); }   // 기존 사진 고르기 길(v9.25 와 같음)
  function receiptCamOk() { return RECEIPT_SCAN_CAM === 'on' && docScanOn() && !!(window.DocScan && DocScan.RECEIPT); }
  // fc=false: 확인 카드 [다시 찍기] — 패널을 채팅에서 연 것이 아니므로 filePanelFromChat 을 false 로 둔다(그 밖엔 true)
  function openReceiptScan(fc, initFile, fromGallery) {
    fc = fc !== false;
    if (SCAN_HUB !== 'on') return;
    function pick() { receiptPick(fc); }
    if (!receiptCamOk()) { if (initFile) { photoAsScan = true; filePanelFromChat = fc; receiptToPanel(initFile, false); photoAsScan = false; try { SilentCam.release(initFile); } catch (e) {} } else pick(); return; }
    function go() {
      photoAsScan = true; filePanelFromChat = fc;
      var ok = false;
      try {
        ok = DocScan.open({ auto: DOC_SCAN_AUTO === 'on', purpose: 'receipt', initialFile: initFile || null, isRecording: function () { return !!isRecording; },
          onDone: function (file) { photoAsScan = true; filePanelFromChat = fc; receiptToPanel(file, false); photoAsScan = false; },
          onGallery: pick,
          onRawFallback: fromGallery ? function (file) { photoAsScan = true; filePanelFromChat = fc; receiptToPanel(file, false); photoAsScan = false; } : null,     // v9.73: 사진첩 사진을 보정 화면이 못 읽으면 원본 그대로 「영수증 등록」 창으로
          onCancel: function () { photoAsScan = false; filePanelFromChat = false; } });
      } catch (e) { ok = false; }
      if (!ok) { if (fromGallery && initFile) { photoAsScan = true; filePanelFromChat = fc; receiptToPanel(initFile, false); photoAsScan = false; } else pick(); }                                  // 스캔 화면을 못 열면 영수증 등록이 막히지 않게 기존 길로
    }
    var done = false, tm;
    function next(denied) { if (done) return; done = true; clearTimeout(tm); if (denied) { toast('카메라를 쓸 수 없어 사진 고르기로 엽니다.'); pick(); } else go(); }
    if (initFile || (window.SilentCam && SilentCam.usable())) { go(); return; }     // O-0607: 새 카메라는 자기 허락 안내를 따로 한다(웹뷰 카메라 상태와 무관)
    try {
      if (navigator.permissions && navigator.permissions.query) {
        tm = setTimeout(function () { next(false); }, 400);
        navigator.permissions.query({ name: 'camera' }).then(function (st) { next(!!st && st.state === 'denied'); }, function () { next(false); });
        return;
      }
    } catch (e) {}
    go();
  }
  // 홈 「스캔」 칸: 무엇을 스캔할까요? (영수증 / 문서) — 스캔 본체는 openReceiptScan · openScanGeneral 하나씩뿐
  function scanTabOn() { return SCAN_TAB === 'on'; }
  function openScanTab() {
    if (!scanTabOn()) return;
    photoAsScan = false; photoAsCard = false; filePanelFromChat = false;          // 지난번에 사진 고르기를 그냥 닫았으면 남은 영수증 모드를 지움
    var hasR = SCAN_HUB === 'on', hasD = docScanOn(), hasC = SCAN_CARD === 'on';
    if (!hasR && !hasD && !hasC) { toast('스캔을 지금은 쓸 수 없습니다.'); return; }
    var old = document.querySelector('.stab-sheet'); if (old) { try { old.remove(); } catch (e) {} }
    var sh = document.createElement('div');
    sh.className = 'sheet shin-sheet atm-sheet stab-sheet';
    sh.innerHTML = '<div class="sheet-box" role="dialog" aria-label="스캔 고르기"><div class="sheet-head">무엇을 스캔할까요?</div>' +
      (hasR ? '<button type="button" class="sheet-btn" data-stab="receipt"><svg class="atm-ic"><use href="#i-note"/></svg><span><b>영수증</b><small>한 장 찍으면 반듯하게 펴서 케이가 읽고, 넣을 내용을 보여 드립니다</small></span></button>' : '') +
      (hasD ? '<button type="button" class="sheet-btn" data-stab="doc"><svg class="atm-ic"><use href="#i-doc"/></svg><span><b>문서</b><small>종이 문서를 여러 장 찍어 PDF 한 파일로 만듭니다</small></span></button>' : '') +
      (hasC ? '<button type="button" class="sheet-btn" data-stab="card"><svg class="atm-ic"><use href="#i-card"/></svg><span><b>명함</b><small>명함 사진을 골라 보내면 PC가 명함 대장에 등록합니다</small></span></button>' : '') +
      '<button type="button" class="sheet-btn atm-close" data-stab="close">닫기</button></div>';
    sh.addEventListener('click', function (ev) {
      var b = ev.target.closest ? ev.target.closest('[data-stab]') : null;
      if (!b && ev.target !== sh) return;
      try { sh.remove(); } catch (e) {}
      var k = b && b.getAttribute('data-stab');
      if (k === 'receipt') openReceiptScan();
      else if (k === 'doc' && docScanOn()) openScanGeneral();
      else if (k === 'card' && SCAN_CARD === 'on') cardPick();                  // v9.99: 눌린 그 자리에서 사진 고르기를 연다(누름 안이라 폰이 막지 않는다)
    });
    document.body.appendChild(sh);
    sh.style.display = 'flex';
  }
  /* v9.99(O-0854 3번) 명함 등록 — 입구(카메라 「명함」 칸 · 대체 창 「명함」 줄 · 카메라의 [사진 불러오기])가 달라도 가는 곳은 한 곳, 기존 «명함 등록 · 사진 PC 정리» 창(명함 스위치 켜짐)이다.
   *  거기서 [보내기]를 누르면 예전 ＋ 「명함 등록」과 똑같이 sendFiles → PC 가 명함 대장에 등록한다. 찍은 사진은 웹 파일로 이미 읽혀 있어 앱 안 임시 파일은 바로 지운다. */
  function cardToPanel(file) {
    photoAsCard = false; filePanelFromChat = false;
    reviewFiles([file], 'photo'); setScanPanel(false);
    if ($('isCard')) $('isCard').checked = true;
    if ($('filePanelTitle')) $('filePanelTitle').textContent = '명함 등록';
    try { if (window.SilentCam) SilentCam.release(file); } catch (e) {}
  }
  function cardPick() { photoAsScan = false; photoAsCard = true; filePanelFromChat = false; $('photoInput').click(); }       // 폰 사진 여러 장도 한 번에 고를 수 있다(photoInput 은 multiple)
  function cardGallerySheet() {                  // 카메라의 [사진 불러오기]: 카메라가 닫힌 뒤엔 누름이 끊겨 있어, 한 번 더 눌러야 사진 고르기가 열린다
    var old = document.querySelector('.stab-sheet'); if (old) { try { old.remove(); } catch (e) {} }
    var sh = document.createElement('div');
    sh.className = 'sheet shin-sheet atm-sheet stab-sheet';
    sh.innerHTML = '<div class="sheet-box" role="dialog" aria-label="명함 사진 고르기"><div class="sheet-head">명함 사진 고르기</div>' +
      '<button type="button" class="sheet-btn" data-cgs="pick"><svg class="atm-ic"><use href="#i-card"/></svg><span><b>폰의 사진에서 고르기</b><small>카톡으로 받은 명함 이미지도 됩니다. 여러 장을 한꺼번에 고를 수 있습니다</small></span></button>' +
      '<button type="button" class="sheet-btn atm-close" data-cgs="close">닫기</button></div>';
    sh.addEventListener('click', function (ev) {
      var b = ev.target.closest ? ev.target.closest('[data-cgs]') : null;
      if (!b && ev.target !== sh) return;
      try { sh.remove(); } catch (e) {}
      if (b && b.getAttribute('data-cgs') === 'pick') cardPick();
    });
    document.body.appendChild(sh);
    sh.style.display = 'flex';
  }
  /* v9.29(O-0607) 홈 「카메라」 칸 — 새 카메라 화면(문서 / 영수증 / 일반 사진)을 연다.
   *  문서·영수증은 찍은 사진이 «기존 스캔 처리»(테두리·펴기·보정·목록·PDF / 영수증 칸)로 이어지고, 일반 사진은 카메라 화면 안에서 [갤러리에 저장] · [케이에게 보내기] · [다시 찍기].
   *  새 카메라를 쓸 수 없으면(스위치 off·플러그인 없음·카메라 오류·허락 거절 뒤 사진 고르기) 예전 「무엇을 스캔할까요?」 창(openScanTab)으로 간다. */
  var CAM_MODE_KEY = 'smart_cam_mode';
  function silentTabOn() { return SILENT_CAM === 'on' && scanTabOn() && !!(window.SilentCam && SilentCam.usable()); }
  function chatAttachCaptured(file) {              // 채팅 카메라와 같은 첨부 함수 하나(onChatCamPicked) — 새 전송 길을 만들지 않는다
    try {
      openChat();
      onChatCamPicked([file]);
      if (window.SilentCam) SilentCam.release(file);
    } catch (e) { toast('채팅에 붙이지 못했습니다.'); }
  }
  function openCameraTab() {
    if (!silentTabOn()) { openScanTab(); return; }
    photoAsScan = false; photoAsCard = false; filePanelFromChat = false;
    var last = 'doc'; try { var m = localStorage.getItem(CAM_MODE_KEY); if (m === 'doc' || m === 'receipt' || m === 'photo') last = m; } catch (e) {}
    var left = (window.DocScan && DocScan.MAX_PAGES) || 100;
    var pre = (docScanOn() && DocScan.listSession) ? DocScan.listSession().then(function (r) { left = Math.max(0, left - ((r && r.pages && r.pages.length) || 0)); }, function () {}) : Promise.resolve();
    pre.then(function () {
      if (left <= 0 && last === 'doc') { toast('문서 스캔에 이미 100쪽이 담겨 있어 더 담을 수 없습니다.'); return { kind: 'cancel' }; }   // 열지 않는다
      return SilentCam.shoot({ mode: last, from: 'tab', multi: last === 'doc', left: left, card: SCAN_CARD === 'on' });
    }).then(function (r) {
      if (!r) return;
      if (r.mode && r.mode !== 'card') { try { localStorage.setItem(CAM_MODE_KEY, r.mode); } catch (e) {} }      // v9.99: 「명함」은 기억하지 않는다(다음에 스캔을 눌렀는데 명함 모드로 열리는 놀람을 막음)
      if (r.kind === 'gallery' && r.mode === 'card' && SCAN_CARD === 'on') { cardGallerySheet(); return; }
      if (r.kind === 'fallback' || r.kind === 'gallery') { openScanTab(); return; }
      if (r.kind !== 'files' || !r.files || !r.files.length) return;
      if (r.mode === 'card') { if (SCAN_CARD === 'on') cardToPanel(r.files[0]); else r.files.forEach(function (f) { SilentCam.release(f); }); return; }
      if (r.mode === 'photo') { chatAttachCaptured(r.files[0]); toast('채팅에 붙였습니다. 보내기를 눌러 주십시오.'); return; }
      if (r.mode === 'receipt') { if (SCAN_HUB === 'on') openReceiptScan(true, r.files[0]); else SilentCam.release(r.files[0]); return; }
      if (docScanOn()) openScanGeneral({ files: r.files });
      else r.files.forEach(function (f) { SilentCam.release(f); });     // 열 수 없으면 임시 파일도 바로 지운다
    }).catch(function () { openScanTab(); });
  }
  // 앱이 카메라 도중 정리됐다 돌아왔을 때(폴드 접기·메모리 부족): 찍어 둔 사진을 이어서 쓸지 묻는다
  function silentRecover() {
    if (!(window.SilentCam && SilentCam.usable())) return;
    SilentCam.sweep().then(function () {
      return SilentCam.recover({
        doc: function (files) { if (docScanOn()) openScanGeneral({ files: files }); else files.forEach(function (f) { SilentCam.release(f); }); },
        receipt: function (file) { if (SCAN_HUB === 'on') openReceiptScan(true, file); },
        photo: function (file) { chatAttachCaptured(file); toast('채팅에 붙였습니다. 보내기를 눌러 주십시오.'); },
        card: function (file) { if (SCAN_CARD === 'on') cardToPanel(file); else SilentCam.release(file); }
      });
    }).catch(function () {});
  }
  function openAttachMenu() {
    photoAsCard = false; filePanelFromChat = false; photoAsScan = false;          // 지난번에 고르기를 취소했으면 남은 표시를 지움
    var old = document.querySelector('.atm-sheet'); if (old) { try { old.remove(); } catch (e) {} }
    var sh = document.createElement('div');
    sh.className = 'sheet shin-sheet atm-sheet';
    sh.innerHTML = '<div class="sheet-box" role="dialog" aria-label="보내기 고르기"><div class="sheet-head">무엇을 보낼까요?</div>' +
      '<button type="button" class="sheet-btn" data-atm="file"><svg class="atm-ic"><use href="#i-image"/></svg><span><b>파일·사진을 케이에게</b><small>채팅에 붙여 케이에게 보여 주기</small></span></button>' +
      (SCAN_CARD === 'on'
        ? '<button type="button" class="sheet-btn" data-atm="photo"><svg class="atm-ic"><use href="#i-card"/></svg><span><b>사진을 PC로 보내 정리</b><small>명함 사진은 그대로 등록됩니다. 명함이 아니면 다음 화면에서 「이 사진은 명함입니다」를 꺼 주십시오. 홈의 스캔에서 「명함」으로 찍어 등록할 수도 있습니다.</small></span></button>'
        : '<button type="button" class="sheet-btn" data-atm="card"><svg class="atm-ic"><use href="#i-card"/></svg><span><b>명함 등록 · 사진 PC 정리</b><small>명함 사진은 그대로 등록됩니다. 명함이 아니면 다음 화면에서 「이 사진은 명함입니다」를 꺼 주십시오.</small></span></button>') +
      (SCAN_HUB === 'on' ? '<button type="button" class="sheet-btn" data-atm="receipt"><svg class="atm-ic"><use href="#i-note"/></svg><span><b>영수증 등록</b><small>케이가 읽어서 운영비·연구비 앱에 넣을 내용을 보여 드립니다</small></span></button>' : '') +
      '<button type="button" class="sheet-btn" data-atm="video"><svg class="atm-ic"><use href="#i-video"/></svg><span><b>영상 정리 (PC로)</b><small>긴 녹화도 조각으로 나눠 보내 PC가 요약</small></span></button>' +
      (docScanOn() && DOC_SCAN_CHAT === 'on' ? '<button type="button" class="sheet-btn" data-atm="docscan"><svg class="atm-ic"><use href="#i-doc"/></svg><span><b>📄 문서 스캔 (여러 장 → PDF)</b><small>종이 문서를 찍어 PDF 한 파일로 — 공유함에 넣기</small></span></button>' : '') +   // O-0576
      '<button type="button" class="sheet-btn atm-close" data-atm="close">닫기</button></div>';
    sh.addEventListener('click', function (ev) {
      var b = ev.target.closest ? ev.target.closest('[data-atm]') : null;
      if (!b && ev.target !== sh) return;
      try { sh.remove(); } catch (e) {}
      var k = b && b.getAttribute('data-atm');
      if (k === 'file') $('chatFileInput').click();
      else if (k === 'card') { photoAsCard = true; filePanelFromChat = true; $('photoInput').click(); }
      else if (k === 'photo' && SCAN_CARD === 'on') { photoAsCard = true; filePanelFromChat = true; $('photoInput').click(); }      // v9.99: v9.98 과 같이 명함 스위치를 켠 채(note 「명함」 → PC 의 명함 완료·실패 알림 장치가 걸림). 명함이 아니면 파일 창에서 끈다
      else if (k === 'receipt' && SCAN_HUB === 'on') openReceiptScan();
      else if (k === 'video') { filePanelFromChat = true; $('videoInput').click(); }
      else if (k === 'docscan' && docScanOn() && DOC_SCAN_CHAT === 'on') openScanGeneral();   // O-0576
    });
    document.body.appendChild(sh);
    sh.style.display = 'flex';
  }

  /* ===================== v9.32 영수증 여러 장 · 「맞나요?」 확인 말풍선 ===================== */
  /* 여러 장(RECEIPT_MULTI): 사진 고르기에서 2장 이상 고르면 «묶음 보내기» 화면(rcbWrap)이 열린다. 한 장이 한 건으로 따로 올라가 따로 읽힌다
   *   (행 meta.scan.batch = {id,i,n}). 1장이면 이 화면이 나오지 않고 v9.31 의 «영수증 등록» 패널 그대로다.
   * 확인 말풍선(RECEIPT_ACK): PC 가 자동 등록한 뒤 보내는 알림 행의 summary_json.scanack 을 [맞아요]·[고쳐요] 단추로 그린다.
   *   단추는 채팅에 «#스캔 <id8> 맞음|정정|철회|모두맞음» 한 줄을 보낸다(PC scan_ack.py). 옛 PC 는 이 칸을 보내지 않아 아무것도 달라지지 않는다. */
  function rcbHex8() {
    var a = new Uint8Array(4);
    try { crypto.getRandomValues(a); } catch (e) { for (var i = 0; i < 4; i++) a[i] = Math.floor(Math.random() * 256); }
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  function rcbKey(f) { return (f.name || '') + '|' + (f.size || 0) + '|' + (f.lastModified || 0); }
  function rcbFree() { if (!rcb) return; rcb.files.forEach(function (x) { try { URL.revokeObjectURL(x.url); } catch (e) {} }); }
  function rcbStopPoll() { if (rcb && rcb.poll) { clearInterval(rcb.poll); rcb.poll = null; } }
  function rcbDiscard() { rcbStopPoll(); rcbFree(); rcb = null; rcbReturn = false; }
  function rcbCamOk() { return !!(window.SilentCam && SilentCam.usable() && SCAN_HUB === 'on'); }
  /* 사진을 담는다. add=true 면 이미 열린 묶음에 더한다. 담긴 것이 1장뿐이면(처음부터든 빼다 보니든) 한 장 흐름으로 넘긴다. */
  function rcbOpen(fileList, add) {
    var list = Array.prototype.slice.call(fileList || []);
    if (!list.length) return;
    if (!rcb || rcb.step !== 'pick' || !add) { rcbDiscard(); rcb = { step: 'pick', files: [], items: [], bid: null, poll: null, started: 0 }; }
    var seen = {}, dup = 0, over = 0;
    rcb.files.forEach(function (x) { seen[x.key] = 1; });
    list.forEach(function (f) {
      var k = rcbKey(f);
      if (seen[k]) { dup++; try { if (window.SilentCam) SilentCam.release(f); } catch (e) {} return; }
      if (rcb.files.length >= RECEIPT_MULTI_MAX) { over++; try { if (window.SilentCam) SilentCam.release(f); } catch (e) {} return; }
      seen[k] = 1; rcb.files.push({ file: f, key: k, url: URL.createObjectURL(f) });
    });
    if (dup) toast('같은 사진이 이미 있어 한 장만 담았습니다.');
    if (over) toast('한 번에 ' + RECEIPT_MULTI_MAX + '장까지 보낼 수 있습니다. 앞의 ' + RECEIPT_MULTI_MAX + '장만 담았습니다.');
    if (!rcb.files.length) { rcbDiscard(); return; }
    if (rcb.files.length === 1 && !add) {                 // 한 장이면 예전 길 그대로
      var one = rcb.files[0].file; rcbDiscard(); receiptToPanel(one, false); return;
    }
    rcbRender(); openScreen($('rcbWrap'));
  }
  function rcbRemove(i) {
    if (!rcb || rcb.step !== 'pick') return;
    var x = rcb.files.splice(i, 1)[0]; if (x) { try { URL.revokeObjectURL(x.url); } catch (e) {} }
    if (rcb.files.length === 1) { var one = rcb.files[0].file; rcb.files = []; rcbDiscard(); receiptToPanel(one, false); return; }   // 마지막 한 장 = 한 장 흐름으로 복귀
    if (!rcb.files.length) { rcbDiscard(); openChat(); return; }
    rcbRender();
  }
  function rcbStatus(it) {
    if (it.st === 'queued' || it.st === 'uploading') return { txt: '올리는 중…', cls: 'busy' };
    if (it.st === 'failed') return { txt: '올리지 못했습니다 · 다시 보내기', cls: 'bad', retry: true };
    var e = it.id && HistoryModule.get(it.id), sj = e && e.summary_json;
    if (!(e && isScanSj(sj))) return { txt: '읽는 중…', cls: 'busy' };
    var sc = sj.scan, st = scanState(e), tc = Array.isArray(sc.target_candidates) && sc.target_candidates[0] || {};
    var appT = tc.app === 'research' ? '연구비' : tc.app === 'opex' ? '운영비' : '장부 확인 필요';
    var base = { name: sc.merchant || '사용처 미확인', sub: (sc.amount ? scanWon(sc.amount) + '원' : '금액 미확인') + ' · ' + appT, open: true };
    function mk(txt, cls) { base.txt = txt; base.cls = cls; return base; }
    if (st === 'registered') return mk('✔ 등록됨', 'ok');
    if (st === 'cancelled') return mk('취소됨', 'warn');
    if (st === 'registering') return mk('등록 중…', 'busy');
    if (st === 'failed' && sc.fail_code) { base.open = false; base.retake = true; return mk('읽지 못했습니다 · 다시 찍기', 'bad'); }
    if (st === 'failed') return mk('넣지 못했습니다', 'bad');
    if (st === 'unknown') return mk('확인이 필요합니다', 'warn');
    if (st === 'duplicate') return mk('이미 같은 내역', 'warn');
    if (st === 'skipped') return mk('등록 안 함', 'warn');
    var risk = sc.risk || {};
    if (!tc.app || sc.dup_of || risk.refund || risk.foreign || risk.amount_mismatch) return mk('확인해 주십시오 ›', 'warn');
    return mk('읽음 ›', 'ok');
  }
  function rcbRender() {
    var body = $('rcbBody'), ttl = $('rcbTitle'); if (!body || !rcb) return;
    var calm = replyCalm(), n = rcb.files.length, h;
    if (rcb.step === 'pick') {
      if (ttl) ttl.textContent = '영수증 ' + n + '장';
      h = '<p class="rcb-sub">한 장이 한 건으로 따로 읽힙니다. 긴 영수증은 한 장에 길게 찍어 주십시오.</p><div class="rcb-grid">' +
        rcb.files.map(function (x, i) {
          return '<div class="rcb-th' + (calm ? '' : ' rcb-pop') + '"><img src="' + esc(x.url) + '" alt="' + (i + 1) + '번 영수증"><span class="rcb-no">' + (i + 1) + '</span>' +
            '<button type="button" class="rcb-x" data-rcb-x="' + i + '" aria-label="' + (i + 1) + '번 빼기">✕</button></div>';
        }).join('') + '</div>' +
        (rpOn() ? '<div class="rcb-pick">' + rpHtml() + '<p class="rcb-sub">고른 카드와 메모는 이 장들에 모두 적용됩니다(메모는 확인 카드의 설명 기본값, 장마다 고칠 수 있습니다).</p></div>' : '') +
        '<div class="rcb-cnt">최대 ' + RECEIPT_MULTI_MAX + '장 · ' + n + '장 담김</div>' +
        '<div class="rcb-add">' + (n < RECEIPT_MULTI_MAX ? '<button type="button" class="btn ghost" data-rcb-more="pick">＋ 사진 더 고르기</button>' + (rcbCamOk() ? '<button type="button" class="btn ghost" data-rcb-more="cam">📷 더 찍기</button>' : '') : '') + '</div>' +
        '<div class="rcb-foot"><button type="button" class="btn primary rcb-send" data-rcb-send><svg><use href="#i-check"/></svg>' + n + '장 보내기</button></div>';
    } else {
      var done = 0, fin = 0;
      rcb.items.forEach(function (it) { var s = rcbStatus(it); if (s.open || s.retake) done++; if (s.cls === 'ok' || s.cls === 'bad' || s.cls === 'warn') fin++; });
      if (ttl) ttl.textContent = '영수증 ' + done + '/' + n + ' 읽음';
      var pct = Math.round(done * 100 / Math.max(1, n));
      h = '<div class="rcb-prog" role="progressbar" aria-valuemin="0" aria-valuemax="' + n + '" aria-valuenow="' + done + '"><i style="width:' + pct + '%"></i></div>' +
        '<div class="rcb-rows">' + rcb.items.map(function (it, k) {
          var s = rcbStatus(it), tap = s.open || s.retry || s.retake;
          return '<div class="rcb-row' + (tap ? ' tap' : '') + ' ' + s.cls + '" ' + (tap ? 'role="button" tabindex="0" data-rcb-row="' + k + '"' : '') + '>' +
            '<span class="rcb-no">' + (k + 1) + '</span><span class="rcb-main"><b>' + esc(s.name || (k + 1) + '번 영수증') + '</b>' + (s.sub ? '<small>' + esc(s.sub) + '</small>' : '') + '</span>' +
            '<span class="rcb-st">' + esc(s.txt) + '</span></div>';
        }).join('') + '</div>' +
        '<p class="rcb-sub">읽은 줄을 누르면 확인 카드가 열립니다. 이 화면을 닫아도 읽기는 뒤에서 계속됩니다.</p>';
    }
    body.innerHTML = h; if (rcb.step === 'pick') rpBind(body.querySelector('.rcb-pick'));
    body.className = 'rcb-body' + (calm ? ' calm' : '');
  }
  function rcbSend() {
    if (!rcb || rcb.step !== 'pick' || !rcb.files.length) return;
    var n = rcb.files.length;
    rcb.step = 'list'; rcb.bid = rcbHex8();
    rcb.items = rcb.files.map(function (x) { return { file: x.file, url: x.url, id: null, token: null, st: 'queued' }; });
    rcbRender();
    function next(k) {
      if (!rcb) return;
      if (k >= rcb.items.length) { rcbPollStart(); return; }
      var it = rcb.items[k], t = now();
      var memo = { id: OfficeBridge.uuid(), token: OfficeBridge.token(), title: '영수증 ' + t.date + ' ' + t.time + ' (' + (k + 1) + '/' + n + ')',
                   kind: 'photo', note: '영수증', date: t.date, time: t.time, scan: rpScan({ id: rcb.bid, i: k + 1, n: n }) };
      it.id = memo.id; it.token = memo.token; it.st = 'uploading'; rcbRender();
      var hr2 = { id: memo.id, token: memo.token, title: memo.title, date: t.date, time: t.time, status: 'pending', kind: 'photo' }, pf2 = rpFields(); if (pf2.card_pick) hr2.card_pick = pf2.card_pick; if (pf2.memo_pick) hr2.memo_pick = pf2.memo_pick; HistoryModule.add(hr2); renderHistory();
      OfficeBridge.sendBatch(memo, [it.file], function () {}).then(function () {
        HistoryModule.update(memo.id, { status: 'processing' }); renderHistory();
        it.st = 'reading'; rcbRender(); next(k + 1);
      }).catch(function (e) {
        HistoryModule.update(memo.id, { status: 'failed', error: String(e && e.message || e) }); renderHistory();
        it.st = 'failed'; it.err = String(e && e.message || e); rcbRender(); next(k + 1);
      });
    }
    next(0);
  }
  function rcbRetry(k) {
    if (!rcb || rcb.step !== 'list') return;
    var it = rcb.items[k]; if (!it || it.st !== 'failed') return;
    var t = now(), n = rcb.items.length;
    var memo = { id: OfficeBridge.uuid(), token: OfficeBridge.token(), title: '영수증 ' + t.date + ' ' + t.time + ' (' + (k + 1) + '/' + n + ')',
                 kind: 'photo', note: '영수증', date: t.date, time: t.time, scan: rpScan({ id: rcb.bid, i: k + 1, n: n }) };
    it.id = memo.id; it.token = memo.token; it.st = 'uploading'; rcbRender();
    var hr2 = { id: memo.id, token: memo.token, title: memo.title, date: t.date, time: t.time, status: 'pending', kind: 'photo' }, pf2 = rpFields(); if (pf2.card_pick) hr2.card_pick = pf2.card_pick; if (pf2.memo_pick) hr2.memo_pick = pf2.memo_pick; HistoryModule.add(hr2); renderHistory();
    OfficeBridge.sendBatch(memo, [it.file], function () {}).then(function () {
      HistoryModule.update(memo.id, { status: 'processing' }); renderHistory(); it.st = 'reading'; rcbRender(); rcbPollStart();
    }).catch(function (e) {
      HistoryModule.update(memo.id, { status: 'failed', error: String(e && e.message || e) }); renderHistory(); it.st = 'failed'; rcbRender();
    });
  }
  function rcbPollStart() {
    if (!rcb || rcb.poll) return;
    rcb.started = Date.now();
    var announced = false;
    rcb.poll = setInterval(function () {
      if (!rcb) return;
      var work = rcb.items.filter(function (it) {
        if (!it.id) return false;
        if (it.st === 'reading') return true;
        var e = HistoryModule.get(it.id);
        return !!(e && isScanSj(e.summary_json) && !SCAN_TERMINAL[scanState(e)] && scanState(e) !== 'read');      // 읽은 뒤 등록 중인 건의 상태 변화도 따라간다
      });
      work.forEach(function (it) {
        OfficeBridge.poll(it.id, it.token).then(function (res) {
          if (!res) return;
          if (it.st === 'reading' && res.status === 'done') {
            HistoryModule.update(it.id, { status: 'done', kind: res.kind, transcript: res.transcript, summary_json: res.summary_json, content_md: res.content_md,
              pdf_url: res.pdf_url, docx_url: res.docx_url, pptx_url: res.pptx_url, title: res.title, error: res.error || null });
            OfficeBridge.dropPending(it.id); it.st = 'done'; renderHistory();
          } else if (it.st === 'done' && res.summary_json) { scanApply(it.id, res.summary_json); }
          if (isOpen($('rcbWrap'))) rcbRender();
        }).catch(function () {});
      });
      var pendingRead = rcb.items.some(function (it) { return it.st === 'reading' || it.st === 'uploading' || it.st === 'queued'; });
      if (!pendingRead && !announced) {
        announced = true;
        if (!isOpen($('rcbWrap'))) toast('🧾 영수증 ' + rcb.items.length + '장을 읽었습니다 — 홈 「진행 중인 메모」에서 확인하십시오.', 4000);
      }
      if (!work.length && !pendingRead) rcbStopPoll();
      if (Date.now() - rcb.started > 25 * 60 * 1000) rcbStopPoll();
    }, 5000);
  }
  if ($('rcbBody')) {
    $('rcbBody').addEventListener('click', function (ev) {
      var t = ev.target && ev.target.closest ? ev.target : null; if (!t) return;
      var x = t.closest('[data-rcb-x]'); if (x) { rcbRemove(+x.getAttribute('data-rcb-x')); return; }
      var mo = t.closest('[data-rcb-more]');
      if (mo) {
        if (mo.getAttribute('data-rcb-more') === 'cam') {
          SilentCam.shoot({ mode: 'receipt', from: 'tab', multi: false, left: 1 }).then(function (r) {
            if (r && r.kind === 'files' && r.files && r.files.length) rcbOpen(r.files, true);
          }).catch(function () { toast('카메라를 열지 못했습니다. 사진 고르기를 이용해 주십시오.'); });
        } else { photoAsScan = true; filePanelFromChat = true; $('photoInput').click(); }
        return;
      }
      if (t.closest('[data-rcb-send]')) { rcbSend(); return; }
      var row = t.closest('[data-rcb-row]');
      if (row && rcb && rcb.step === 'list') {
        var k = +row.getAttribute('data-rcb-row'), it = rcb.items[k], s = rcbStatus(it);
        if (s.retry) { rcbRetry(k); return; }
        if (s.retake) { rcbReturn = false; openReceiptScan(false); return; }
        if (s.open && it.id) { rcbReturn = true; showResult(it.id); }
      }
    });
    $('rcbBody').addEventListener('keydown', function (ev) {
      if ((ev.key === 'Enter' || ev.key === ' ') && ev.target && ev.target.getAttribute && ev.target.getAttribute('data-rcb-row') != null) { ev.preventDefault(); ev.target.click(); }
    });
  }
  /* 뒤로 가기: 묶음 보내기 화면에서는 담은 사진을 버리고 나가고, 읽기 목록에서는 읽기를 뒤에 두고 홈으로(읽기는 계속된다). 확인 카드에서 돌아오면 목록으로. */
  function rcbBack() {
    if (!rcb) { showHome(); setStatus('대기 중', 'idle'); return true; }
    if (rcb.step === 'pick') { rcbDiscard(); openChat(); return true; }
    showHome(); setStatus('대기 중', 'idle'); toast('읽기는 뒤에서 계속됩니다 — 홈 「진행 중인 메모」에서 확인하십시오.'); return true;
  }

  /* ---- 확인 말풍선 ---- */
  function saLoad(k) { try { return JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) { return {}; } }
  function saSave(k, o) { try { localStorage.setItem(k, JSON.stringify(o)); } catch (e) {} }
  function saMark(id, v) { var m = saLoad(SA_KEY); m[id] = v; var ks = Object.keys(m); if (ks.length > 400) delete m[ks[0]]; saSave(SA_KEY, m); }
  function saFix(id) { var i = saLoad(SA_INFO)[String(id).replace(/-/g, '').slice(0, 8)]; return i && i.fix ? i : null; }
  function saRemember(p) {
    var inf = saLoad(SA_INFO), ks;
    (p.items || []).forEach(function (x) { if (x && /^[0-9a-f]{8}$/.test(x.id) && x.st === 'registered') inf[x.id] = { fix: !!p.fix, until: p.until || '', hours: p.hours || 24 }; });
    ks = Object.keys(inf); while (ks.length > 200) { delete inf[ks.shift()]; }
    saSave(SA_INFO, inf);
  }
  function saAppT(a) { return a === 'research' ? '연구비' : a === 'opex' ? '운영비' : ''; }
  function scanackChip(f) {
    if (RECEIPT_ACK !== 'on' || SCAN_HUB !== 'on') return '';
    var p = f.scanack, marks = saLoad(SA_KEY); saRemember(p);
    var reg = p.items.filter(function (x) { return x.st === 'registered'; });
    var unacked = reg.filter(function (x) { return !marks[x.id]; });
    var rows = p.items.map(function (x) {
      var m = marks[x.id], act;
      if (x.st === 'registered') {
        act = m === 'ok' ? '<span class="sa-done">✔ 확인함</span>' : m === 'fixed' ? '<span class="sa-done">✎ 정정함</span>' : m === 'revoked' ? '<span class="sa-done sa-bad">취소함</span>' :
          '<button type="button" class="sa-b ok" data-sa-act="ok" data-sa-id="' + esc(x.id) + '">맞습니다</button><button type="button" class="sa-b fix" data-sa-act="fix" data-sa-id="' + esc(x.id) + '">고칩니다</button>';
      } else if (x.st === 'failed') act = '<span class="sa-done sa-bad">읽지 못함</span>';
      else if (x.st === 'cancelled') act = '<span class="sa-done sa-bad">취소됨</span>';
      else act = '<button type="button" class="sa-b chk" data-sa-act="open" data-sa-id="' + esc(x.id) + '">확인하기</button>';
      return '<div class="sa-row" data-sa-id="' + esc(x.id) + '"><span class="sa-no">' + (x.i || '') + '</span><span class="sa-nm"><b>' + esc(x.name) + '</b><small>' +
        (x.amount ? scanWon(x.amount) + '원' : '금액 미확인') + (saAppT(x.app) ? ' · ' + saAppT(x.app) : '') + '</small></span><span class="sa-act">' + act + '</span></div>';
    }).join('');
    var all = (p.items.length > 1 && !p.research && unacked.length > 0) ?
      '<button type="button" class="btn primary sa-all" data-sa-act="all" data-sa-id="' + esc(unacked[0].id) + '" data-sa-total="' + unacked.reduce(function (s, x) { return s + (x.amount || 0); }, 0) + '" data-sa-n="' + unacked.length + '">' +
      unacked.length + '장 전부 맞습니다 (합계 ' + scanWon(unacked.reduce(function (s, x) { return s + (x.amount || 0); }, 0)) + '원)</button>' : '';
    var note = p.fix ? '정정은 ' + (p.hours || 24) + '시간 안에 이 말풍선에서 할 수 있습니다.' : '정정은 학교 장부 화면에서 해 주십시오.';
    return '<div class="attachitem sa-item"><div class="sa-box' + (replyCalm() ? '' : ' sa-in') + '">' + rows +
      (p.items.length > 1 ? '<div class="sa-total">등록한 ' + reg.length + '장 합계 <b>' + scanWon(p.total || 0) + '원</b></div>' : '') + all +
      '<div class="sa-note">' + esc(note) + '</div></div></div>';
  }
  function saSend(line, disp) {
    if (!getSyncPass()) { showSyncGate(true, '영수증 확인을 보내려면 PC 연동 암호를 입력해 주십시오.'); return Promise.resolve(false); }
    unlockKaiAudio(); scanNextDisp = disp;
    return sendPlainChat(line, false);
  }
  function saPaint(id, kind) {       // 같은 줄의 단추를 확인 표시로 바꾸고 «전부 맞아요» 단추를 다시 센다
    Array.prototype.forEach.call(document.querySelectorAll('.sa-row[data-sa-id="' + id + '"] .sa-act'), function (el) {
      el.innerHTML = kind === 'ok' ? '<span class="sa-done">✔ 확인함</span>' : kind === 'fixed' ? '<span class="sa-done">✎ 정정함</span>' : '<span class="sa-done sa-bad">취소함</span>';
    });
    Array.prototype.forEach.call(document.querySelectorAll('.sa-all'), function (b) {
      var box = b.closest('.sa-box'); if (!box) return;
      var left = box.querySelectorAll('.sa-b.ok').length;
      if (!left) b.parentNode.removeChild(b);
    });
  }
  function scanAckClick(ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest('[data-sa-act]') : null; if (!b) return false;
    var act = b.getAttribute('data-sa-act'), id = b.getAttribute('data-sa-id') || '';
    if (!/^[0-9a-f]{8}$/.test(id)) return true;
    if (b.disabled) return true;
    if (act === 'ok') {
      b.disabled = true;
      saSend('#스캔 ' + id + ' 맞음', '🧾 영수증 맞습니다').then(function (ok) { if (ok) { saMark(id, 'ok'); saPaint(id, 'ok'); } else b.disabled = false; });
    } else if (act === 'all') {
      b.disabled = true;
      var box = b.closest('.sa-box'), ids = Array.prototype.map.call(box ? box.querySelectorAll('.sa-b.ok') : [], function (x) { return x.getAttribute('data-sa-id'); });
      saSend('#스캔 ' + id + ' 모두맞음', '🧾 영수증 ' + (b.getAttribute('data-sa-n') || '') + '장 전부 맞습니다').then(function (ok) {
        if (ok) ids.forEach(function (i) { saMark(i, 'ok'); saPaint(i, 'ok'); }); else b.disabled = false;
      });
    } else if (act === 'fix' || act === 'open') {
      if (act === 'fix' && !saFix(id)) {      // PC 의 정정 스위치가 꺼져 있으면: 이 기기에 사진이 있든 없든 같은 안내
        openSheet('정정은 학교 장부 화면에서', '지금은 여기서 고치지 않습니다. 학교 장부 앱에서 그 건을 열어 직접 고쳐 주십시오.', '알겠습니다', function () {}, null, null, { positive: true, cancelLabel: '닫기' });
        return true;
      }
      var en = HistoryModule.list().filter(function (e) { return String(e.id).replace(/-/g, '').slice(0, 8) === id; })[0];
      if (!en || !en.summary_json || !isScanSj(en.summary_json)) { toast('이 영수증은 이 기기에서 보낸 것이 아니라 카드를 열 수 없습니다. 보낸 기기에서 열어 주십시오.', 3600); return true; }
      rcbReturn = false; showResult(en.id);
    }
    return true;
  }
  /* ---- 등록된 영수증 카드의 «고치기» (정정 가능할 때만) ---- */
  function scanFixBase(e) {
    var sc = e.summary_json.scan, reg = sc.reg || {}, app = reg.app || ((sc.target_candidates || [])[0] || {}).app || 'opex';
    return { date: sc.date || '', amount: String(sc.amount || ''), merchant: String(sc.merchant || ''), app: app };
  }
  function scanFixDraftFor(e) { var d = scanFixDraft[e.id]; if (!d) { d = scanFixDraft[e.id] = scanFixBase(e); } return d; }
  function scanFixChanges(e, d) {
    var b = scanFixBase(e), o = {}, n = 0;
    if (d.date !== b.date) { o.date = d.date; n++; }
    if (scanAmt(d.amount) !== scanAmt(b.amount)) { o.amount = scanAmt(d.amount); n++; }
    if (String(d.merchant).replace(/\s+/g, ' ').trim() !== String(b.merchant).replace(/\s+/g, ' ').trim()) { o.merchant = String(d.merchant).replace(/\s+/g, ' ').trim(); n++; }
    if (d.app !== b.app) { o.app = d.app; n++; }
    return n ? o : null;
  }
  function scanFixWhy(e, d) {
    if (!scanDateOk(d.date)) return '날짜를 확인해 주십시오';
    if (!scanAmt(d.amount)) return '금액을 확인해 주십시오';
    var m = String(d.merchant || '').trim(); if (!m) return '사용처를 입력해 주십시오';
    return scanFieldBad(m, '사용처') || '';
  }
  function renderScanFix(e, head, cls, thumb, cardLine) {
    var sc = e.summary_json.scan, d = scanFixDraftFor(e), fi = saFix(e.id), busy = scanUi[e.id] === 'fixing';
    var until = fi && fi.until ? ' · ' + String(fi.until).slice(5, 16).replace('T', ' ') + '까지' : '';
    if (busy) return head + '<div class="' + cls + '" data-scan-id="' + esc(e.id) + '"><div class="scan-wait"><span class="scan-spin" aria-hidden="true"></span><b>고치는 중입니다…</b></div><div class="scan-sub">잠시 기다려 주십시오. 결과가 바뀌면 이 화면에 나타납니다.</div></div>';
    var why = scanFixWhy(e, d), ch = scanFixChanges(e, d);
    var body = '<div class="scan-done"><svg><use href="#i-check"/></svg><b>학교 장부 ' + saAppT(scanFixBase(e).app) + '에 ' + scanWon(scanAmt(sc.amount)) + '원이 들어 있습니다</b></div>' +
      (sc.result && /^정정/.test(sc.result) ? '<div class="scan-sub">' + esc(sc.result) + '</div>' : '') +
      '<div class="scan-top">' + thumb + '<div class="scan-fields">' + cardLine +
      scanFld('date', '날짜', d.date, 'type="date"', !scanDateOk(d.date)) + scanFld('amount', '금액(원)', d.amount, 'type="text" inputmode="numeric" autocomplete="off"', !scanAmt(d.amount)) +
      scanFld('merchant', '사용처', d.merchant, 'type="text" maxlength="60"', !String(d.merchant).trim() || !!scanFieldBad(d.merchant, '사용처')) + '</div></div>' +
      '<div class="scan-form"><div class="scan-row"><span class="scan-lab">어느 장부</span><div class="scan-chips">' + scanChips([{ v: 'opex', t: '운영비' }, { v: 'research', t: '연구비' }], d.app, 'data-scan-app') + '</div></div></div>' +
      '<div class="scan-sumline" id="scanSum">' + esc(ch ? '고칠 내용이 있습니다' + until : '고칠 내용이 없습니다' + until) + '</div>' +
      '<div class="scan-lockwhy" id="scanWhy"' + (why ? '' : ' style="display:none"') + '>' + esc(why) + '</div>' +
      '<div class="scan-btns"><button type="button" class="btn ghost" data-fix-revoke>등록 취소</button>' +
      '<button type="button" class="btn primary" id="scanFixGo" data-fix-save' + (why || !ch ? ' disabled' : '') + '><svg><use href="#i-check"/></svg>정정 저장</button></div>';
    return head + '<div class="' + cls + '" data-scan-id="' + esc(e.id) + '">' + body + '</div>';
  }
  function scanFixWatch(id) {
    var started = Date.now(), t = setInterval(function () {
      var en = HistoryModule.get(id);
      if (!en || Date.now() - started > 45000) { clearInterval(t); if (scanUi[id] === 'fixing') { delete scanUi[id]; toast('결과를 아직 받지 못했습니다. 채팅의 답을 확인해 주십시오.'); scanRedraw(id); } return; }
      var before = JSON.stringify(en.summary_json && en.summary_json.scan || {});
      OfficeBridge.poll(id, en.token).then(function (res) {
        if (!res || !res.summary_json || !res.summary_json.scan) return;
        if (JSON.stringify(res.summary_json.scan) !== before) {
          clearInterval(t); delete scanUi[id]; delete scanFixDraft[id];
          HistoryModule.update(id, { summary_json: res.summary_json });
          var r = res.summary_json.scan.result || '';
          toast(res.summary_json.scan.state === 'cancelled' ? '취소했습니다.' : /^정정/.test(r) ? r : '처리했습니다.', 3000);
          var rem = String(id).replace(/-/g, '').slice(0, 8); saMark(rem, res.summary_json.scan.state === 'cancelled' ? 'revoked' : 'fixed');
          scanRedraw(id);
        }
      }).catch(function () {});
    }, 3000);
  }
  function wireScanFix(e) {
    var root = resultArea.querySelector('[data-scan-id]'); if (!root) return;
    var d = scanFixDraftFor(e);
    Array.prototype.forEach.call(root.querySelectorAll('input[data-sf]'), function (inp) {
      inp.addEventListener('input', function () {
        d[inp.getAttribute('data-sf')] = inp.value;
        var why = scanFixWhy(e, d), ch = scanFixChanges(e, d), w = $('scanWhy'), g = $('scanFixGo');
        if (w) { w.textContent = why; w.style.display = why ? '' : 'none'; }
        if (g) g.disabled = !!why || !ch;
        var s = $('scanSum'); if (s) s.textContent = ch ? '고칠 내용이 있습니다' : '고칠 내용이 없습니다';
      });
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-scan-app]'), function (b) {
      b.addEventListener('click', function () { d.app = b.getAttribute('data-scan-app'); scanRedraw(e.id); });
    });
    var go = root.querySelector('[data-fix-save]');
    if (go) go.addEventListener('click', function () {
      var ch = scanFixChanges(e, d); if (!ch || scanFixWhy(e, d) || scanUi[e.id]) return;
      var id8 = String(e.id).replace(/-/g, '').slice(0, 8);
      var send = function () {
        scanUi[e.id] = 'fixing'; scanRedraw(e.id);
        saSend('#스캔 ' + id8 + ' 정정 ' + JSON.stringify(ch), '🧾 영수증 정정 요청').then(function (ok) {
          if (ok) scanFixWatch(e.id); else { delete scanUi[e.id]; toast('보내지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주십시오.'); scanRedraw(e.id); }
        });
      };
      if (ch.app) openSheet('장부를 옮길까요?', '이 건을 ' + saAppT(scanFixBase(e).app) + '에서 빼고 ' + saAppT(ch.app) + '에 다시 넣습니다. 영수증 한 장당 한 번만 옮길 수 있습니다.', '옮기기', send, null, null, { positive: true, cancelLabel: '취소' });
      else send();
    });
    var rv = root.querySelector('[data-fix-revoke]');
    if (rv) rv.addEventListener('click', function () {
      if (scanUi[e.id]) return;
      var id8 = String(e.id).replace(/-/g, '').slice(0, 8);
      openSheet('이 영수증 등록을 취소할까요?', '학교 장부에서 이 건이 빠집니다(휴지통으로 옮겨집니다).', '취소하기', function () {
        scanUi[e.id] = 'fixing'; scanRedraw(e.id);
        saSend('#스캔 ' + id8 + ' 철회', '🧾 영수증 등록 취소 요청').then(function (ok) {
          if (ok) scanFixWatch(e.id); else { delete scanUi[e.id]; toast('보내지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주십시오.'); scanRedraw(e.id); }
        });
      }, null, null, { positive: true, cancelLabel: '닫기' });
    });
  }

  /* ===================== 명함 검색 ===================== */
  var searchPanel = $('searchPanel'), searchInput = $('searchInput'), searchResults = $('searchResults'), searchMsg = $('searchMsg');
  var searchPollTimer = null;   // 진행 중인 검색 폴링 — 검색 화면을 나가면 멈춘다
  function stopSearchPoll() { if (searchPollTimer) { clearInterval(searchPollTimer); searchPollTimer = null; } }
  function clearSearch() {
    stopSearchPoll();   // 검색 중 나가도 뒤에서 계속 조회하지 않게
    // 검색 전 빈 화면: 무엇을 하는 화면인지 예시로 안내(2026-09-20)
    if (searchResults) searchResults.innerHTML = '<div class="empty-note">찾으실 분의 이름이나 회사를 한글로 검색하십시오.<br>예: 홍길동, 셀트리온</div>';
    setSearchMsg('', '');
    if (searchInput) searchInput.value = '';
    try { clReset(); } catch (e) {}   // O-0667 v9.58: 전체 명단 상태도 함께 비움(연락처를 메모리에 남기지 않는다)
  }
  if ($('btnSearchToggle')) $('btnSearchToggle').addEventListener('click', function () {
    openScreen(searchPanel); clearSearch();
    if (searchInput) setTimeout(function () { searchInput.focus(); }, 60);
  });
  function setSearchMsg(m, k) { if (searchMsg) { searchMsg.textContent = m || ''; searchMsg.className = 'exportmsg ' + (k || ''); } }
  function doSearch() {
    var q = (searchInput.value || '').trim();
    if (!q) { setSearchMsg('이름이나 기관을 한글로 입력하십시오.', 'err'); return; }
    if (CL.mode !== 'search') clSetMode('search');   // O-0667: 명단 화면에서 글자를 넣고 [검색]을 누르면 「검색」 칸으로 넘어가 PC에 찾아 달라고 한다
    setSearchMsg('🔎 검색 중…', 'work'); searchResults.innerHTML = '';
    try { searchClip(); } catch (e) {}      // O-0616: 검색을 누른 순간에 찾아보는 케이 영상(준비되면 로딩 자리에 · 결과가 오면 바로 사라진다)
    var id = OfficeBridge.uuid(), tok = OfficeBridge.token();
    OfficeBridge.createSearch({ id: id, token: tok, note: q }).then(function () {
      pollSearch(id, tok, function (res) {
        var sj = res.summary_json || {};
        renderSearchResults(sj.matches || [], sj.count || 0, q);
      });
    }).catch(function (e) { dropSearchClip(); setSearchMsg('검색 요청 실패: ' + (e && e.message || e), 'err'); });
  }
  function dropSearchClip() { try { if (window.KClips) KClips.stopAll(); var b = searchResults && searchResults.querySelector('.kclip-load'); if (b) searchResults.removeChild(b); } catch (e) {} }   // O-0616: 검색이 실패·시간 초과면 「찾고 있습니다」 케이도 치운다
  function searchClip() {
    if (!window.KClips || !window.KScene || !KClips.canPlay('card_search')) return;
    var box = document.createElement('div'); box.className = 'kclip-load'; box.style.display = 'none';
    box.innerHTML = KScene.emptyHtml('desk', '명함을 찾고 있습니다.');
    searchResults.appendChild(box);
    var host = box.querySelector('.kempty');
    KClips.play('card_search', host, { delay: 200, reveal: function () { box.style.display = ''; } })
      .then(function (ok) { if (!ok && box.parentNode === searchResults && box.style.display === 'none') searchResults.removeChild(box); });
  }
  if ($('searchGo')) $('searchGo').addEventListener('click', doSearch);
  if (searchInput) searchInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') doSearch(); });

  function pollSearch(id, tok, onDone, onTimeout) {
    stopSearchPoll();   // 이전 검색 폴링이 남아 있으면 정리
    var started = Date.now(), fails = 0, me = null;
    // v9.96(O-0854 B-1): 60초 검사는 응답을 받았든 못 받았든 매번 한다 · 연달아 3번 못 받으면 바로 「연결이 끊겼습니다」(예전엔 응답 실패를 삼켜 「검색 중…」에 영영 멈췄다)
    function giveUp(msg) {
      stopSearchPoll(); dropSearchClip();
      if (onTimeout) onTimeout(); else setSearchMsg(msg, 'err');
    }
    function mine() { return searchPollTimer === me; }   // 새 검색이 시작됐으면 이 폴링의 뒤늦은 응답은 버린다
    me = searchPollTimer = setInterval(function () {
      if (Date.now() - started > 60000) { giveUp('시간이 걸립니다. PC가 켜져 있는지 확인 후 다시 검색해 주십시오.'); return; }
      OfficeBridge.poll(id, tok).then(function (res) {
        if (!mine()) return;
        fails = 0;
        if (res && res.status === 'done') { stopSearchPoll(); onDone(res); }
      }).catch(function () {
        if (!mine()) return;
        if (++fails >= 3) giveUp('연결이 끊겼습니다. 다시 눌러 주십시오.');
      });
    }, 2000);
  }
  function renderSearchResults(matches, count, q) {
    if (!matches.length) {
      setSearchMsg('', '');
      searchResults.innerHTML = '<div class="card"><p class="empty">🔍 <b>"' + esc(q) + '"</b> 결과가 없습니다.<br>이름·기관의 <b>일부만</b> 넣어도 됩니다. 예: 방부형 → 방부, 연성대학교 → 연성</p></div>';
      return;
    }
    setSearchMsg('', '');
    var html = '<div class="count"><b>' + count + '명</b> 찾았습니다</div><div class="list">';
    matches.forEach(function (m, idx) {
      var name = (m.name || '').trim();
      var av = name ? name.charAt(0) : '·';
      html += '<div class="card person">';
      html += '<div class="head"><span class="avatar' + (idx % 2 ? ' c' : '') + '">' + esc(av) + '</span>' +
        '<div><div class="nm">' + esc(name) + (m.title ? '<span>' + esc(m.title) + '</span>' : '') + '</div>' +
        '<div class="org">' + esc([m.org, m.dept].filter(Boolean).join(' · ')) + '</div></div></div>';
      var meta = '';
      if (m.mobile) meta += '<div><svg><use href="#i-phone"/></svg><a href="tel:' + esc(m.mobile) + '">' + esc(m.mobile) + '</a></div>';
      if (m.office) meta += '<div><svg><use href="#i-phone"/></svg><a href="tel:' + esc(m.office) + '">' + esc(m.office) + '</a></div>';
      if (m.email) meta += '<div><svg><use href="#i-mail"/></svg><a href="mailto:' + esc(m.email) + '">' + esc(m.email) + '</a></div>';
      if (meta) html += '<div class="meta">' + meta + '</div>';
      if (m.note) html += '<div class="savehint" style="text-align:left;margin:0">' + esc(m.note) + '</div>';
      if (m.photo_path) html += '<button class="btn ghost sm cardphoto" data-photo="' + esc(m.photo_path) + '"><svg><use href="#i-card"/></svg>명함 사진 보기</button>';
      html += '</div>';
    });
    html += '</div>';
    searchResults.innerHTML = html;
    Array.prototype.forEach.call(searchResults.querySelectorAll('[data-photo]'), function (b) {
      b.addEventListener('click', function () { openCardPhoto(b.getAttribute('data-photo'), b); });
    });
  }
  function openCardPhoto(path, btn) {
    var label = btn.innerHTML;
    btn.textContent = '불러오는 중…'; btn.disabled = true;
    var id = OfficeBridge.uuid(), tok = OfficeBridge.token();
    OfficeBridge.createSearch({ id: id, token: tok, note: 'photo:' + path }).then(function () {
      pollSearch(id, tok, function (res) {
        var url = res.summary_json && res.summary_json.photo_url;
        btn.innerHTML = label; btn.disabled = false;
        if (url) showCardPhotoModal(url);
        else clMsg('사진을 찾지 못했습니다.');
      }, function () {   // v9.96(O-0854): 연결이 끊기거나 60초가 지나면 단추를 다시 누를 수 있게 되돌린다
        btn.innerHTML = label; btn.disabled = false;
        clMsg('사진을 불러오지 못했습니다. 연결을 확인하고 다시 눌러 주십시오.');
      });
    }).catch(function () {
      btn.innerHTML = label; btn.disabled = false;
      clMsg('사진을 불러오지 못했습니다. 잠시 후 다시 눌러 주십시오.');
    });
  }
  function showCardPhotoModal(url) {
    modalTitle.textContent = '명함 사진';
    modalBody.innerHTML = '<div class="cardphotowrap"><img src="' + esc(url) + '" alt="명함 사진" class="cardphotoimg"></div>' +
      '<p class="savehint">닫으면 ' + (CL.mode !== 'search' ? '명단으로' : '검색 결과로') + ' 돌아갑니다. 사진을 눌러 새 창에서 크게 볼 수 있습니다.</p>';
    var im = modalBody.querySelector('.cardphotoimg');
    if (im) im.addEventListener('click', function () { window.open(url, '_blank'); });
    modal.style.display = 'flex';
  }

  /* ===================== 명함 「전체 명단」 (v9.58, O-0667) =====================
   * 이름도 기관도 생각이 안 날 때 명단을 훑어 찾는 길. 새 홈 단추 없이 「명함 검색」 화면 위쪽에 「검색 | 전체 명단」 스위치를 붙였다.
   * 전체 명단은 «정렬» 한 줄로 여러 방식을 고른다: 기관 가나다순(기본) · 이름 가나다순 · 등록일 최신순 · 등록일 오래된순 · 분류별.
   * 분류 칩(대학·업체·기타)과 입력창의 글자 걸러내기가 정렬과 함께 동작한다(「대학만 + 최신 등록순」, 「'바이오' + 기관순」).
   * 자료 길: 검색과 같다 — 앱이 kind='search' 행(글자 = "list:all")을 넣으면 PC 폴러가 엑셀 대장을 읽어 결과 행에 적고(2분 뒤 서버에서 지움),
   *   앱은 받은 명단을 이 화면이 열려 있는 동안 메모리에만 둔다(폰 저장소에 연락처를 남기지 않음). 서버(SQL) 변경 없음.
   * 정렬·묶음·걸러내기는 전부 앱 메모리에서 한다(서버 왕복 없음). 대표님 본인 명함은 PC가 명단에서 뺀다.
   * 두 가지 «찾기»: 명단 칸에서 입력하면 이 명단 안에서 바로 걸러진다(서버 안 감). [검색]을 누르면 «검색» 칸으로 넘어가 PC 대장에서 최대 25명을 찾는다(기존 동작 그대로).
   * 스위치: 아래 CARD_LIST_VIEW 가 'off' 면 스위치가 숨겨져 v9.57 화면 그대로(홈 단추 글씨도 예전 그대로). */
  var CARD_LIST_VIEW = 'on';
  var CL_BIG_DAY = 20;                 // 한 날에 이만큼 이상 받은 것으로 적혀 있으면 「처음 대장을 만든 날」 안내를 붙인다
  var CL_SORTS = [['org', '기관 가나다순', '기관순'], ['name', '이름 가나다순', '이름순'], ['dnew', '등록일 최신순', '최신 등록순'], ['dold', '등록일 오래된순', '오래된 등록순'], ['cat', '분류별', '분류별']];
  var CL_CATS = { univ: '대학', biz: '업체', etc: '기타' };
  var CL = clFresh();
  function clFresh() { return { mode: 'search', data: null, state: 'idle', err: '', cat: 'all', sort: 'org', filter: '', open: {}, gen: 0, derived: null }; }
  var clSegEl = $('clSeg'), clResEl = $('clResults'), clTopEl = $('clTop');
  var CL_ON = (CARD_LIST_VIEW !== 'off');
  if (CL_ON) {
    if (clSegEl) clSegEl.style.display = 'flex';
    try { var _t = $('btnSearchToggle'); var _s = _t && _t.querySelector('small'); if (_s) _s.textContent = '검색·전체 명단'; } catch (e) {}
  }
  function clReset() {
    CL.gen++;                          // 진행 중이던 불러오기 응답은 버린다
    CL = clFresh();
    if (clResEl) { clResEl.innerHTML = ''; clResEl.style.display = 'none'; }
    if (searchResults) searchResults.style.display = '';
    clSyncSeg();
    if (clTopEl) clTopEl.style.display = 'none';
  }
  function clMsg(t) { if (CL.mode !== 'search') { try { toast(t, 2600); } catch (e) {} } else setSearchMsg(t, 'err'); }

  /* ---- 순수 계산(화면과 무관 — 시험에서 직접 부른다) ---- */
  function clShort(org) {
    // 머리줄 표시용: 뒤쪽 «영문만 든» 괄호만 줄인다. 한글이 든 괄호·앞쪽 (주)·(사)는 대장에 인쇄된 그대로 둔다.
    var s = String(org || '').replace(/^\s+|\s+$/g, '');
    var t = s.replace(/\s*\(([^()]*)\)\s*$/, function (m, inner) { return (/[가-힣]/.test(inner) || !/[A-Za-z]/.test(inner)) ? m : ''; });
    t = t.replace(/^\s+|\s+$/g, '');
    return t || s;
  }
  function clSortName(org) {
    // 가나다 정렬용 이름: 법인격 말(주식회사·사단법인·특허법인 …, (주)·(사) …)과 뒤쪽 영문 괄호를 뗀다. 화면에는 쓰지 않는다.
    var s = clShort(org).replace(/\((주|사|재|유|학)\)/g, '').replace(/(주식회사|사단법인|재단법인|특허법인|학교법인|유한책임회사|유한회사)/g, '').replace(/\s+/g, '');
    return s || String(org || '');
  }
  function clZone(s) { var c = String(s).charAt(0); return /[가-힣ㄱ-ㅎ]/.test(c) ? 0 : (/[A-Za-z0-9]/.test(c) ? 1 : 2); }   // 한글 구역 → 영문·숫자 구역
  function clCmp(a, b) {               // a, b = 정렬용 이름
    var za = clZone(a), zb = clZone(b);
    if (za !== zb) return za - zb;
    var x = String(a).toLowerCase(), y = String(b).toLowerCase();
    return x < y ? -1 : (x > y ? 1 : 0);
  }
  function clCatOf(c) { var k = String(c.cat || ''); if (k.indexOf('01') === 0) return 'univ'; if (k.indexOf('02') === 0 || k.indexOf('03') === 0) return 'biz'; return 'etc'; }
  function clDateKey(c) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(c.date || '')); return m ? m[0] : ''; }
  function clDateLabel(k) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(k); return m ? (m[1] + '년 ' + parseInt(m[2], 10) + '월 ' + parseInt(m[3], 10) + '일') : '등록일 미상'; }
  function clNorm(raw) {
    var out = [];
    (raw || []).forEach(function (c, i) {
      if (!c || !c.name) return;
      var o = { i: out.length, seq: (c.seq === 0 || c.seq) ? Number(c.seq) : (i + 1), name: String(c.name || ''), org: String(c.org || ''), abbr: String(c.abbr || ''),
        dept: String(c.dept || ''), title: String(c.title || ''), mobile: String(c.mobile || ''), office: String(c.office || ''), email: String(c.email || ''),
        cat: String(c.cat || ''), photo: String(c.photo_path || ''), date: String(c.date || ''), note: String(c.note || '') };
      o.gk = o.abbr || o.org; o.dk = clDateKey(o); o.ck = clCatOf(o);
      out.push(o);
    });
    return out;
  }
  // 기관 묶음(열쇠 = 기관약칭) — 화면에 보이는 이름은 그 묶음에서 연번이 가장 앞선 명함의 인쇄된 기관명
  function clOrgGroups(list) {
    var map = {}, arr = [];
    list.slice().sort(function (a, b) { return a.seq - b.seq; }).forEach(function (c) {
      var g = map[c.gk];
      if (!g) { g = map[c.gk] = { key: c.gk, printed: c.org, short: clShort(c.org), sortName: clSortName(c.org), people: [] }; arr.push(g); }
      g.people.push(c);
    });
    arr.sort(function (a, b) { return clCmp(a.sortName, b.sortName) || (a.key < b.key ? -1 : 1); });
    return arr;
  }
  function clRanks(data) { var r = {}; clOrgGroups(data).forEach(function (g, i) { r[g.key] = i; }); return r; }
  // 이름 가나다순: 성+이름 전체를 한글 가나다로(한글 이름이 먼저, 영문 이름은 뒤 구역) → 동명이인은 기관 가나다순 → 연번
  function clNameSort(list, orgRank) {
    return list.slice().sort(function (a, b) { return clCmp(a.name, b.name) || ((orgRank[a.gk] || 0) - (orgRank[b.gk] || 0)) || (a.seq - b.seq); });
  }
  // 등록일 묶음: desc=true 최신이 먼저, false 오래된 것이 먼저. 날짜 모르는 것은 어느 쪽이든 맨 끝. 날짜 안에서는 같은 기관이 연달아(기관 가나다 → 연번)
  function clDateGroups(list, orgRank, desc) {
    var map = {}, arr = [];
    list.forEach(function (c) { var g = map[c.dk]; if (!g) { g = map[c.dk] = { key: c.dk, people: [] }; arr.push(g); } g.people.push(c); });
    arr.sort(function (a, b) { if (!a.key) return 1; if (!b.key) return -1; return (a.key < b.key ? -1 : (a.key > b.key ? 1 : 0)) * (desc === false ? 1 : -1); });
    arr.forEach(function (g) {
      g.people.sort(function (a, b) { return ((orgRank[a.gk] || 0) - (orgRank[b.gk] || 0)) || (a.seq - b.seq); });
      var seen = {}; g.orgs = [];
      g.people.forEach(function (c) { if (!seen[c.gk]) { seen[c.gk] = 1; g.orgs.push(clShort(c.org)); } });
    });
    return arr;
  }
  // 분류별: 대학 → 업체 → 기타, 안에서는 기관 가나다 → 연번
  function clCatGroups(list, orgRank) {
    var arr = [];
    ['univ', 'biz', 'etc'].forEach(function (k) {
      var p = list.filter(function (c) { return c.ck === k; });
      if (p.length) { p.sort(function (a, b) { return ((orgRank[a.gk] || 0) - (orgRank[b.gk] || 0)) || (a.seq - b.seq); }); arr.push({ key: k, title: CL_CATS[k], people: p }); }
    });
    return arr;
  }
  function clFiltered() {
    var all = CL.data || [], q = (CL.filter || '').toLowerCase(), base = all;
    if (q) base = all.filter(function (c) { return (c.name + ' ' + c.org + ' ' + c.abbr + ' ' + c.dept + ' ' + c.title + ' ' + CL_CATS[c.ck] + ' ' + c.cat).toLowerCase().indexOf(q) >= 0; });
    var cnt = { all: base.length, univ: 0, biz: 0, etc: 0 };
    base.forEach(function (c) { cnt[c.ck]++; });
    var list = CL.cat === 'all' ? base : base.filter(function (c) { return c.ck === CL.cat; });
    return { list: list, cnt: cnt };
  }
  // 화면에 보이는 총원과 모든 묶음 방식의 합이 같은지 스스로 검산(다르면 화면에 경고 — 사람이 빠져 보이는 일을 막는다)
  function clCheck(list, groupings) {
    var sums = groupings.map(function (gs) { var n = 0; gs.forEach(function (g) { n += g.people.length; }); return n; });
    return { ok: sums.every(function (n) { return n === list.length; }), total: list.length, sums: sums };
  }
  function clTel(s) { return String(s).replace(/\(0\)/g, '').replace(/[^\d+]/g, ''); }
  function clLinks(v, kind) {
    var parts = String(v || '').split(kind === 'tel' ? /[\/,;\n]/ : /[\s,;]+/), out = '';
    parts.forEach(function (p) {
      p = p.replace(/^\s+|\s+$/g, ''); if (!p) return;
      if (kind === 'tel') { var h = clTel(p); if (!/\d{5,}/.test(h)) { out += '<div><svg><use href="#i-phone"/></svg><span>' + esc(p) + '</span></div>'; return; } out += '<div><svg><use href="#i-phone"/></svg><a href="tel:' + esc(h) + '">' + esc(p) + '</a></div>'; }
      else out += '<div><svg><use href="#i-mail"/></svg><a href="mailto:' + esc(p) + '">' + esc(p) + '</a></div>';
    });
    return out;
  }

  /* ---- 화면 ---- */
  function clSyncSeg() {
    if (!clSegEl) return;
    Array.prototype.forEach.call(clSegEl.querySelectorAll('button'), function (b) {
      var on = (b.getAttribute('data-m') === CL.mode); b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (searchInput) searchInput.placeholder = CL.mode === 'search' ? '이름·기관을 한글로' : '명단에서 걸러내기';
  }
  function clSetMode(m) {
    if (!CL_ON) m = 'search';
    if (m === CL.mode) return;
    if (m === 'search') {
      CL.mode = 'search'; CL.gen++;     // 불러오는 중이던 응답은 버린다(다시 열면 새로 요청)
      if (CL.state === 'loading') { CL.state = 'idle'; stopSearchPoll(); }
      if (clResEl) clResEl.style.display = 'none';
      if (searchResults) searchResults.style.display = '';
      if (clTopEl) clTopEl.style.display = 'none';
      clSyncSeg(); return;
    }
    CL.mode = 'list'; setSearchMsg('', '');
    CL.filter = ((searchInput && searchInput.value) || '').replace(/^\s+|\s+$/g, '');
    if (searchResults) searchResults.style.display = 'none';
    if (clResEl) clResEl.style.display = '';
    clSyncSeg();
    if (CL.data) clRender(); else clLoad(false);
  }
  function clLoad(force) {
    if (CL.state === 'loading') return;
    if (CL.data && !force) { clRender(); return; }
    CL.state = 'loading'; CL.err = ''; clRender();
    var gen = ++CL.gen, id = OfficeBridge.uuid(), tok = OfficeBridge.token();
    function fail(m) { if (gen !== CL.gen) return; CL.state = 'err'; CL.err = m; clRender(); }
    OfficeBridge.createSearch({ id: id, token: tok, note: 'list:all', title: '명함 명단' }).then(function () {
      pollSearch(id, tok, function (res) {
        if (gen !== CL.gen) return;
        var sj = (res && res.summary_json) || {};
        if (sj.mode !== 'list' || !Array.isArray(sj.cards)) {
          fail(res && res.error ? '명단을 못 불러왔습니다 — PC에서 대장을 읽지 못했습니다.' : '명단을 못 불러왔습니다 — PC 프로그램이 아직 이 기능을 모르거나 꺼져 있습니다. 소장에게 알려 주십시오.'); return;
        }
        if (typeof sj.count === 'number' && sj.count !== sj.cards.length) { fail('명단을 못 불러왔습니다 — 받은 명단이 중간에 잘렸습니다. 다시 불러와 주십시오.'); return; }
        var data = clNorm(sj.cards);
        if (!data.length) { fail('명단이 비어 있습니다. PC의 명함 대장을 확인해 주십시오.'); return; }
        CL.data = data; CL.state = 'ok'; clRender();
      }, function () { fail('명단을 못 불러왔습니다 — PC가 켜져 있는지 확인 후 다시 불러오십시오.'); });
    }).catch(function (e) { fail('명단을 못 불러왔습니다 — 요청이 가지 않았습니다(' + (e && e.message || e) + ').'); });
  }
  function clPerson(c, ctx) {
    // ctx: 'org' 기관 묶음 안(셋째 줄=등록일) · 'date' 날짜 묶음 안(셋째 줄=기관·부서) · 'flat' 이름순·분류별(이름 옆에 기관을 작게, 셋째 줄=부서·등록일)
    var line3;
    if (ctx === 'org') line3 = c.dk ? ('등록 ' + c.dk) : '등록일 미상';
    else if (ctx === 'date') line3 = clShort(c.org) + (c.dept ? ' · ' + c.dept : '');
    else line3 = (c.dept ? c.dept + ' · ' : '') + (c.dk ? ('등록 ' + c.dk) : '등록일 미상');
    var h = '<div class="cl-pw" data-i="' + c.i + '"><button type="button" class="cl-p" aria-expanded="false"><span class="cl-pn"><b>' + esc(c.name) + '</b>' +
      (ctx === 'flat' ? '<em class="cl-po">' + esc(clShort(c.org)) + '</em>' : '') + '</span>' +
      (c.title ? '<span class="cl-pt">' + esc(c.title) + '</span>' : '') + '<span class="cl-ps">' + esc(line3) + '</span></button>';
    h += '<div class="cl-det">';
    var who = [c.org, c.dept].filter(Boolean).join(' · ');
    if (who) h += '<div class="cl-who">' + esc(who) + '</div>';
    var meta = clLinks(c.mobile, 'tel') + clLinks(c.office, 'tel') + clLinks(c.email, 'mail');
    if (meta) h += '<div class="cl-meta">' + meta + '</div>';
    if (c.note) h += '<div class="cl-note">' + esc(c.note) + '</div>';
    h += '<div class="cl-reg">' + (c.dk ? ('등록 ' + c.dk) : '등록일 미상') + '</div>';
    if (c.photo) h += '<button type="button" class="btn ghost sm cardphoto" data-photo="' + esc(c.photo) + '"><svg><use href="#i-card"/></svg>명함 사진 보기</button>';
    return h + '</div></div>';
  }
  function clGroupHtml(key, title, sub, hint, n, bodyHtml, open, cls) {
    return '<div class="cl-grp' + (open ? ' open' : '') + (cls ? ' ' + cls : '') + '" data-k="' + esc(key) + '"><button type="button" class="cl-gh" aria-expanded="' + (open ? 'true' : 'false') + '"><span class="cl-gt"><b>' + esc(title) + '</b>' +
      (sub ? '<small class="cl-sub">' + esc(sub) + '</small>' : '') + (hint ? '<small class="cl-hint">' + esc(hint) + '</small>' : '') +
      '</span><span class="cl-n">' + n + '명</span><span class="cl-ar" aria-hidden="true">›</span></button><div class="cl-body">' + bodyHtml + '</div></div>';
  }
  function clSortInfo(k) { for (var i = 0; i < CL_SORTS.length; i++) if (CL_SORTS[i][0] === k) return CL_SORTS[i]; return CL_SORTS[0]; }
  function clRender() {
    if (!clResEl || CL.mode === 'search') return;
    if (CL.state === 'loading') { clResEl.innerHTML = '<div class="empty-note">명단을 불러오는 중…</div>'; return; }
    if (CL.state === 'err') {
      clResEl.innerHTML = '<div class="card cl-err"><p class="empty">' + esc(CL.err) + '</p><button type="button" class="btn ghost sm cl-retry">다시 불러오기</button></div>'; return;
    }
    if (!CL.data) { clResEl.innerHTML = ''; return; }
    var f = clFiltered(), list = f.list, rank = clRanks(CL.data), sk = CL.sort;
    var og = clOrgGroups(list), dn = clDateGroups(list, rank, true), dold = clDateGroups(list, rank, false), cg = clCatGroups(list, rank), byName = clNameSort(list, rank);
    var chk = clCheck(list, [og, dn, dold, cg, [{ people: byName }]]), filtering = !!(CL.filter || CL.cat !== 'all');
    var nd = dn.filter(function (g) { return g.key; }).length, unk = 0; dn.forEach(function (g) { if (!g.key) unk = g.people.length; });
    CL.derived = { total: list.length, orgs: og.length, dates: nd, unknown: unk, check: chk, sort: sk, cat: CL.cat, filter: CL.filter };
    var h = '<div class="cl-intro">대표님, 글자를 넣으면 이 명단 안에서 바로 걸러집니다. PC 대장 전체에서 찾으시려면 [검색]을 눌러 주십시오.</div>';
    h += '<div class="cl-chips" role="group" aria-label="분류">';
    [['all', '전체'], ['univ', '대학'], ['biz', '업체'], ['etc', '기타']].forEach(function (x) {
      h += '<button type="button" class="chip cl-chip' + (CL.cat === x[0] ? ' on' : '') + '" data-cat="' + x[0] + '">' + x[1] + ' <b>' + f.cnt[x[0]] + '</b></button>';
    });
    h += '</div><div class="cl-sortrow"><label class="cl-sortlab">정렬<select class="cl-sortsel" aria-label="정렬 기준">';
    CL_SORTS.forEach(function (s) { h += '<option value="' + s[0] + '"' + (s[0] === sk ? ' selected' : '') + '>' + s[1] + '</option>'; });
    h += '</select></label>' + (sk !== 'name' ? '<button type="button" class="cl-fold">모두 접기</button>' : '') + '</div>';
    // 현재 선택 한눈에 + 초기화
    var parts = [clSortInfo(sk)[2]];
    if (CL.cat !== 'all') parts.push(CL_CATS[CL.cat]);
    if (CL.filter) parts.push('“' + CL.filter + '”');
    parts.push(list.length + '명');
    if (sk === 'org') parts.push(og.length + '개 기관');
    if (sk === 'dnew' || sk === 'dold') parts.push('등록일 ' + nd + '일' + (unk ? ' · 날짜 미상 ' + unk + '명' : ''));
    var sum = parts.join(' · ') + ((filtering && CL.data.length !== list.length) ? ' (전체 ' + CL.data.length + '명 중)' : '');
    var dirty = (sk !== 'org' || CL.cat !== 'all' || !!CL.filter);
    h += '<div class="cl-bar"><span class="cl-sum">' + esc(sum) + '</span>' + (dirty ? '<button type="button" class="cl-reset">초기화</button>' : '') + '</div>';
    if (!chk.ok) h += '<div class="cl-warn">※ 명단 합계가 맞지 않습니다(전체 ' + chk.total + ' · 묶음별 ' + chk.sums.join('/') + '). 소장에게 알려 주십시오.</div>';
    if (!list.length) {
      h += '<div class="card"><p class="empty">조건에 맞는 명함이 없습니다.' + (dirty ? '<br>[초기화]를 눌러 처음 모습으로 돌아가 보십시오.' : '') + '</p></div>';
    } else if (sk === 'name') {
      var body = ''; byName.forEach(function (c) { body += clPerson(c, 'flat'); });
      h += '<div class="cl-grp open cl-flat"><div class="cl-body">' + body + '</div></div>';
    } else if (sk === 'org') {
      og.forEach(function (g) {
        var k = 'o:' + g.key, open = (k in CL.open) ? CL.open[k] : true, body = '';
        var names = g.people.map(function (c) { return c.name; }), sub = names.slice(0, 4).join(', ') + (names.length > 4 ? ' 외 ' + (names.length - 4) + '명' : '');
        g.people.slice().sort(function (a, b) { return a.seq - b.seq; }).forEach(function (c) { body += clPerson(c, 'org'); });
        h += clGroupHtml(k, g.short, sub, '', g.people.length, body, open, '');
      });
    } else if (sk === 'cat') {
      cg.forEach(function (g) {
        var k = 'c:' + g.key, open = (k in CL.open) ? CL.open[k] : true, body = '';
        g.people.forEach(function (c) { body += clPerson(c, 'flat'); });
        h += clGroupHtml(k, g.title, '', '', g.people.length, body, open, '');
      });
    } else {
      (sk === 'dnew' ? dn : dold).forEach(function (g, gi) {
        var k = 'd:' + g.key, open = (k in CL.open) ? CL.open[k] : (filtering ? true : (sk === 'dnew' && gi === 0)), body = '';
        var shown = g.orgs.slice(0, 3).join(', ') + (g.orgs.length > 3 ? ' 외 ' + (g.orgs.length - 3) + '곳' : '');
        var sub = g.key ? (g.orgs.length + '개 기관 · ' + shown) : '날짜를 확인하지 못한 명함입니다.';
        var hint = (g.key && g.people.length >= CL_BIG_DAY) ? '처음 대장을 만든 날 — 이전에 받은 명함 포함' : '';
        g.people.forEach(function (c) { body += clPerson(c, 'date'); });
        h += clGroupHtml(k, g.key ? clDateLabel(g.key) : '등록일 미상', sub, hint, g.people.length, body, open, g.key ? '' : 'cl-unk');
      });
    }
    clResEl.innerHTML = h;
    clFoldLabel();
  }
  function clFoldLabel() {
    var b = clResEl && clResEl.querySelector('.cl-fold'); if (!b) return;
    b.textContent = clResEl.querySelector('.cl-grp.open:not(.cl-flat)') ? '모두 접기' : '모두 펼치기';
  }
  function clToggleGroup(grp) {
    var open = !grp.classList.contains('open'); grp.classList.toggle('open', open);
    var b = grp.querySelector('.cl-gh'); if (b) b.setAttribute('aria-expanded', open ? 'true' : 'false');
    CL.open[grp.getAttribute('data-k')] = open; clFoldLabel();
  }
  function clResetPick() {
    CL.cat = 'all'; CL.sort = 'org'; CL.filter = ''; CL.open = {};
    if (searchInput) searchInput.value = '';
    clRender();
  }
  if (clSegEl) clSegEl.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('button[data-m]') : null; if (!b) return;
    clSetMode(b.getAttribute('data-m'));
  });
  if (clResEl) {
    clResEl.addEventListener('click', function (e) {
      var t = e.target; if (!t || !t.closest) return;
      var ph = t.closest('[data-photo]'); if (ph) { openCardPhoto(ph.getAttribute('data-photo'), ph); return; }
      if (t.closest('.cl-det a')) return;                       // 전화·메일 링크는 그대로 열리게
      var gh = t.closest('.cl-gh'); if (gh) { clToggleGroup(gh.parentNode); return; }
      var p = t.closest('.cl-p');
      if (p) { var w = p.parentNode, o = !w.classList.contains('open'); w.classList.toggle('open', o); p.setAttribute('aria-expanded', o ? 'true' : 'false'); return; }
      var chip = t.closest('.cl-chip'); if (chip) { CL.cat = chip.getAttribute('data-cat'); clRender(); return; }
      if (t.closest('.cl-reset')) { clResetPick(); return; }
      if (t.closest('.cl-fold')) {
        var gs = clResEl.querySelectorAll('.cl-grp:not(.cl-flat)'), anyOpen = !!clResEl.querySelector('.cl-grp.open:not(.cl-flat)');
        Array.prototype.forEach.call(gs, function (g) {
          g.classList.toggle('open', !anyOpen); var gb = g.querySelector('.cl-gh'); if (gb) gb.setAttribute('aria-expanded', !anyOpen ? 'true' : 'false'); CL.open[g.getAttribute('data-k')] = !anyOpen;
        });
        clFoldLabel(); return;
      }
      if (t.closest('.cl-retry')) { clLoad(true); return; }
    });
    clResEl.addEventListener('change', function (e) {
      var s = e.target && e.target.closest ? e.target.closest('.cl-sortsel') : null;
      if (s) { CL.sort = s.value; clRender(); }
    });
  }
  var clFilterTimer = null;
  if (searchInput) searchInput.addEventListener('input', function () {
    if (!CL_ON || CL.mode === 'search') return;
    clearTimeout(clFilterTimer);
    clFilterTimer = setTimeout(function () { CL.filter = (searchInput.value || '').replace(/^\s+|\s+$/g, ''); if (CL.state === 'ok') clRender(); }, 150);
  });
  if (clTopEl) {
    clTopEl.addEventListener('click', function () {
      var calm = false; try { calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
      try { window.scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' }); } catch (e) { scrollTop(); }
    });
    window.addEventListener('scroll', function () {
      var show = CL_ON && CL.mode !== 'search' && CL.state === 'ok' && (window.pageYOffset || document.documentElement.scrollTop || 0) > 700 && isOpen(searchPanel);
      clTopEl.style.display = show ? '' : 'none';
    }, { passive: true });
  }

  /* ===================== 케이와 대화 ===================== */
  // 메시지 저장 형식: 질문 {role:'me', text, ts, id, token, answered} · 답 {role:'k', text, ts}
  // 답은 각 질문의 (id,token)으로 RPC 재조회 → 화면을 나갔다 와도, 앱을 껐다 켜도 복원된다.
  var chatView = $('chatView'), chatLog = $('chatLog'), chatInput = $('chatInput'), chatSend = $('chatSend');
  var chatMic = $('chatMic'), chatMicLabel = $('chatMicLabel'), chatCam = $('chatCam'), chatCamInput = $('chatCamInput');
  var chatPendingStrip = $('chatPendingStrip');
  var chatConvoToggle = $('chatConvoToggle'), chatConvoLabel = $('chatConvoLabel'), chatConvoStatus = $('chatConvoStatus');
  var chatKStage = $('chatKStage'), chatKStageText = $('chatKStageText'), chatKStageHint = $('chatKStageHint');   // (O-0124) 음성 대화 무대
  var CHAT_THREAD_KEY = 'smart_chat_thread', CHAT_MSGS_KEY = 'smart_chat_msgs';
  var OFFICE_SINCE_KEY = 'smart_office_since';   // 케이 방송(office_broadcast)을 어디까지 가져왔는지 표식
  var DELETED_BIDS_KEY = 'smart_deleted_bids';   // 대표님이 지운 케이 방송(bid) 무덤 — 다시 안 그리게
  var chatThread = getChatThread(), chatMsgs = loadChatMsgs(), chatUnseen = 0, chatTimer = null;
  // v4.5(2026-09-22): 한글(IME) 조합 중에 백그라운드 폴링(loadChatSync/reconcile)이 대화목록을
  //   다시 그리면(chatLog.innerHTML 재설정) 조합이 끊겨 "글자가 하나씩 씹힌다". 조합 중엔 재렌더를
  //   미뤘다가 조합이 끝나면(또는 포커스가 빠지면) 한 번에 그린다.
  var chatComposing = false, chatRenderDeferred = false;
  // ── PC↔폰 채팅 동기화(1단계) ───────────────────────────────────────────────
  var SYNC_SINCE_KEY = 'smart_chat_sync_since';   // 대화 동기화를 어디까지 가져왔는지 표식
  var SYNC_PASS_KEY = 'smart_sync_pass';          // 이 기기에 저장한 연동 암호
  var SYNC_PROMPTED_KEY = 'smart_sync_prompted';  // 첫 안내를 이미 띄웠는지(반복 안내 방지)
  var syncLoading = false, syncTimer = null;
  var deletedBids = loadDeletedBids();          // 대표님이 지운 방송/대화 행 id 목록(재출현 방지 · 로컬 tombstone)
  var officeLoading = false;
  var officeLoadingAt = 0, syncLoadingAt = 0;   // v7.7(O-0134): 조회가 멈춰 굳은 '조회 중' 표시를 45초 뒤 풀기 위한 시작 시각
  // ── v4.0 멀티기기 일관성 ──────────────────────────────────────────────────
  //  마커를 localStorage 에 굳혀 두면(기기별·세션별로 '지금'에 멈춰) 다른 기기 이력이 안 보이고
  //  꼬였다. 대신 채팅을 '열 때마다' 서버 전체(EPOCH)에서 재구성하고, 세션 중에는 메모리 상의
  //  high-water(가장 최근 ts)로만 증분 조회한다 → 모든 기기가 열 때 같은 상태로 수렴, 마커 꼬임 없음.
  var CHAT_EPOCH = '1970-01-01T00:00:00.000Z';
  var chatSyncHW = CHAT_EPOCH;    // 대화 동기화 세션 high-water(메모리 전용, 열 때 EPOCH 로 리셋)
  var officeHW = CHAT_EPOCH;      // 케이 방송 세션 high-water(메모리 전용)
  // ── v7.0(O-0102) 채팅 개수 상한 없애기 ─────────────────────────────────────
  //  예전: 열 때 서버에서 방송 최신 300 + 대화 최신 1000만 받아 그 밖(옛 대화)은 앱에서 볼 길이 없었다(9/29 O-0101 사고의 뿌리).
  //  이제: 열 때 대화+방송을 합친 최신 CHAT_PAGE_SIZE 건만 받고(list_chat_page), 맨 위 [이전 대화 더 보기]로
  //  그보다 옛것을 한 쪽씩 끝(첫 대화)까지 이어 받는다. 실시간 새 메시지는 예전 증분 조회(since)를 그대로 쓴다.
  //  서버에 list_chat_page 가 아직 없거나(404) 암호가 없으면 예전 방식 그대로(자동 폴백).
  var CHAT_PAGE_SIZE = 150;        // 한 쪽 크기(서버 최대 500). 쪽 수 제한은 없다
  var chatOlder = null;            // 다음 [이전 대화 더 보기] 커서 {ts: 서버 ts 문자열 그대로, id}. null=아직 쪽 조회 안 함
  var chatHasMore = false;         // 커서보다 옛것이 더 있나(마지막 쪽이 꽉 찼나)
  var chatOlderBusy = false;       // 옛 쪽 불러오는 중
  var chatPageMissing = false;     // 서버에 list_chat_page 없음(404) → 이번 실행 동안 예전 방식
  // v8.3(O-0161) ⭐ 저장한 답: 저장된 행 id 표(서버 star_list 로 채움, 이 기기 캐시) · 「그 대화 위치로」 이동 중 표시
  var STAR_IDS_KEY = 'smart_star_ids';
  var starIds = (function () { try { return JSON.parse(localStorage.getItem(STAR_IDS_KEY) || '{}') || {}; } catch (e) { return {}; } })();
  var chatJumpUid = '', chatJumpUntil = 0;
  var APP_VERSION = 'v9.7';     // M1: 화면에 표시해 대표님이 최신본인지 알게 한다 (v9.7(O-0401): 케이 꾸미기 「설정」에서 케이 목소리 고르기 — PC 가 목록을 내려 줄 때만 「따뜻한 목소리 · 매끄러운 목소리 · 세라피나」 세 줄과 미리 듣기가 보이고, 고르면 PC 에 알려 브리핑과 글 채팅 [듣기]에 쓴다(음성 대화는 세라피나 그대로). 기기 음성은 아래 「직접 읽기」 묶음으로. PC 가 꺼 두었으면 예전 화면 그대로 · versionCode 51) (v9.6.1: 옷장 목록 그림을 「허리 위 · 회색 배경」판으로 — 그림 교체 · versionCode 50) (v9.5.1(O-0386): 건강 탭 끼니 칸(아침·점심·저녁)에 「안 먹음」 — 누르면 그 끼니는 적은 것으로 세고 한 줄로 접힘, 다시 누르면 풀림 · versionCode 48) (v9.4(O-0344·O-0353): 건강 탭 — ＋/− 가 지난 기록값에서 시작 · 지난 날짜 고치기 · 약·영양제를 위로, 적은 끼니는 한 줄로 · 안 올라간 칸 표시+자동 재전송(다른 기기 값 안 덮음) · 9칸 기준 / 누르는 자리 넓힘 · 밝은 화면 흐린 글씨 진하게 · 옛 문구 정리 / 케이가 보낸 알림·보고 목록을 연동 암호로 잠금 · versionCode 46) (v9.3(O-0247): 도구 「미러링」 — 폰 화면을 로키드 안경에 비추기, 별도 앱이던 것을 스마트비서 안으로(홈 「도구」 맨 아래 「안경 연결」 한 줄 → 네이티브 미러링 화면, 기능·안경 앱과의 통신은 별도 앱 v0.4 그대로, 폰 앱·안드로이드 10 이상에서만 보임, 허용 창은 그 화면에서 「시작」을 누를 때만). v9.2(O-0233): 음성 대화 효과음 줄이기가 폴드8에서 안 먹히던 문제 — 받아쓰기 신호음이 알림 소리 통로로 나서 그 통로를 줄이도록 바꿈, 벨소리·미디어는 건드리지 않음, 진단 값 추가. v9.1(O-0209): PC판에서 채팅을 읽으면 폰 앱을 열지 않아도 폰의 알림 서랍·앱 아이콘 숫자·바탕화면 위젯 수가 내려감 — PC 워커가 서버 읽음 기준(k_read_state)이 앞으로 간 것을 보고 「조용한 푸시」(data.k_clear, 화면에 아무것도 안 뜸)를 보내고, 폰(KClear)이 「읽은 시각까지」의 케이 답장 알림·채팅 화면 알림(꼬리표 kc|chat|시각)만 내림. 건강·아이디어 알림과 그 뒤에 온 알림은 그대로. 새 화면·버튼 없음. 옛 APK(v9.0 이하)에는 조용한 푸시를 보내지 않음(기기 표시 rclr). v9.1 에 함께 넣은 것 — (O-0210) 음성 대화 측정·알림: 폰 쪽 시각(말 끝 판정 뒤 기다린 시간·조각/답 받은 때·목소리 시작)을 다음 음성 턴에 실어 PC 로그로 보냄(meta.vprev), 목소리를 못 만든 턴은 안내 글. 화면·버튼·말 끝 기다림 값은 그대로. (O-0223) 음성 대화 효과음: 폰 받아쓰기가 내는 삑·띠링을 「케이 꾸미기」 화면 한 줄에서 켬/작게(기본)/끔으로 — 작게=듣기 시작 삑만 30%로 남기고 뒤는 끔, 끝나면 원래 음량으로 되돌림. (O-0226) 케이 표정: 감사·드릴게요·알겠습니다 같은 일상 답과 「네,」「대표님,」으로 시작하는 답도 미소, 웃는 얼굴은 15초(예전 7초), 정지 사진으로 보이는 자리(말풍선 옆 동그란 얼굴·프로필 첫 사진·움직임 끔)의 기본 얼굴을 미소로. 움직이는 영상(평소·말하는 중)은 그대로, 걱정 낱말(죄송·보류·지연)이 있으면 웃지 않음. 새 버튼·화면 없음. (O-0217) 말로 길 안내: 「○○까지 길 안내해 줘」에 케이 답 아래 [길찾기] 칩 → 네이버 지도(홈 「길찾기」·일정 [길찾기]와 같은 통로). PC 스위치(o0217_switch.json)가 켜져야 칩이 붙음. v9.0(O-0201): 읽음 기준 기기 간 공유 — 폰·PC판 어느 쪽에서든 채팅을 읽으면 다른 기기의 「새 메시지 N건」도 내려감(서버 한 줄 k_read_state · 연동 암호 RPC get_chat_read/mark_chat_read, 올리는 값은 서버가 메시지에 매긴 시각, 채팅을 실제로 보고 있을 때만 · PC판은 창 선택+최근 5분 내 조작, 서버 SQL 이 없거나 옛 APK 면 예전처럼 기기별 기준). 작업 카드·작업 현황의 결정 대기 항목에 [승인]·[수정 요청](채팅에 「#번호 승인」/「#번호 수정 요청: …」을 대신 보냄 — 새 서버 경로 없음, 승인은 확인 시트 한 번). 홈 「오늘 한눈에」 접힌 한 줄 — PC가 일정·메일을 못 불러온 날 「일정 0 · 메일 0」 대신 「못 불러왔어요」. v8.9(O-0189 긴급): 음성 대화가 말하는 중에 끊고 보내던 문제 — 폰 받아쓰기를 「이어 듣기」로(인식기가 스스로 끝내도 보내지 않고 다시 들으며 글을 이어 붙임), 보내는 때는 새 글자·큰 소리 없이 「말 끝 기다림」이 지났을 때·[다 말했어요]를 눌렀을 때·60초를 채웠을 때뿐. 말 끝 기다림 0.9초 → 기본 2초(무대 「기다림」 칩으로 짧게 1.2초/보통 2초/길게 3초, 이 기기에 저장), 녹음 경로도 같은 값(소음 적응 유지). 무대에 [다 말했어요 · 지금 보내기] 버튼. 끝난 이유·말한 길이를 PC 로그로(글 내용 아님). v8.8(O-0175·O-0176·O-0177·O-0178): 홈 정리 — 오늘 한눈에 아래를 「도구」 4칸×2줄(회의록·문서 뷰어·건강·계산기 / 공유함·아이디어·명함 검색·길찾기) + 「PC 연결」 두 줄(「Claude Code 연결」=PC 케이 대화방, 「PC 원격 제어」=크롬 원격 데스크톱, 문서 뷰어 편집 시트도 [PC 원격 제어 열기])로. 홈에서 작업 현황·예약한 알림·저장한 답 카드를 빼고 오늘 한눈에(「작업 현황 보기」 늘 보임·「예약한 알림」 한 줄·[말로 맡기기 (일정·알림)]·머리줄 눌러 접기 한 줄 요약)와 채팅 📋·☆ 로. 「지난 메모」+「회의 요약」 → 「회의록」(맨 위 「진행 중」 칸, 홈엔 진행 중인 것만·접기). 홈 사진·영상 보내기 칸 → 채팅 ＋ 고르기 창(케이에게 / 명함 등록·사진 PC 정리 / 영상 정리). 앱 서랍 「케이 음성」 아이콘 제거(바로가기 「음성 대화」는 그대로), 바로가기 「사진 보내기」→「케이에게 사진」. 계산기(O-0178) — 기본+공학용(삼각·역삼각·log·ln·거듭제곱·루트·n!·EXP·DEG/RAD·메모리·Ans), 직접 만든 계산 엔진(eval 없음), 계산 기록, [케이에게 묻기], 넓은 화면은 공학 자판 함께, 키보드 입력. 음성 대화 속도(O-0177) — 폰에서 바로 받아쓰기(KSpeech)·실시간 글자, 말 끝 판정 약 0.9초+소음 적응(vad.js), 조각 목소리 차례 재생(PC 스위치가 켜졌을 때), 케이 얼굴을 눌러 말 끊기. v8.7 까지: v8.7(O-0173·O-0174): 홈 「PC 화면」 카드 — 누르면 크롬 원격 데스크톱 앱이 바로 열림(없으면 플레이 스토어 안내, PC판은 원격 데스크톱 웹 새 탭, 문서 뷰어 [원격 화면 열기]와 같은 동작). 문서 뷰어 [✏️ 편집하기]를 워드·엑셀·PPT(doc·docx·xls·xlsx·ppt·pptx)에도 켬 — PC 편집 워커가 COM 으로 정확한 경로의 문서 창만 찾아 앞으로(다른 폴더 같은 이름 문서와 헷갈리지 않음, 엑셀·PPT 는 같은 이름이 열려 있으면 「(2)」 사본으로 엶). v8.6(O-0171·O-0172): 문서 뷰어 [✏️ 편집하기] — 한글(hwp·hwpx) 문서를 24시간 PC의 진짜 한글 프로그램으로 열어(창 최대화·맨 앞) 크롬 원격 데스크톱(삼성 DeX)으로 고치고 [저장] → [다 됐어요]로 고친 문서를 PDF·원본 파일로 돌려받음(채팅에도 첨부·푸시 없음). 원본은 PC 경로·사무소 서버 주소·폰 파일 순으로(최근 연 문서는 원본 다시 고르기). 연동 암호 확인 RPC로만 요청. [원격 화면 열기]=크롬 원격 데스크톱 앱(없으면 스토어), PC판은 원격 데스크톱 웹. 넓은 화면(900px↑)은 가운데 대화상자. 워드·엑셀·PPT 편집은 EDIT_ON_EXTS 한 줄로 켤 수 있음(PC 변환기가 켜 둔 Office 창을 닫던 문제는 O-0172로 고침). v8.5(O-0169): 홈 「오늘 한눈에」 날씨 줄 맨 앞에 「지금 21° 흐림」(앱이 Open-Meteo 를 직접 읽음 — 서울 시청 좌표만·키 없음, 홈이 보이는 동안 10분마다·열 때 3분보다 묵었으면 다시, 실패하면 PC 요약의 이번 시각 예보 「16시 21°」), 누르면 「오늘 날씨」 창 — 지금(크게)·남은 하루 우산·오늘 1시간 단위 가로 줄(지금 시각이 맨 왼쪽, 지난 시간은 흐리게, 저녁엔 내일 0~9시까지)·출퇴근 칸, 뒤로가기로 닫힘. v8.4(O-0162): 채팅 답을 기다리는 동안 점 세 개 옆에 「캘린더 확인 중…」처럼 케이가 지금 하는 일(PC 진행 표시) / 채팅 머리줄 케이 얼굴 옆 PC 상태 점(초록 정상·주황 바쁨·빨강 PC 응답 없음, 펼친 화면은 글자까지, 응답 없으면 맨 아래 안내) / 홈 「오늘 한눈에」 출퇴근 날씨·우산 한 줄(서울, 누르면 자세히) / 다른 앱에서 녹음 파일(통화 녹음 등)을 [공유]하면 [회의록으로 정리]·[케이에게 보내기] 고르기 — 회의록은 앱 녹음과 같은 화면·같은 정리 / 글자 크기 4단계(맨 위 「가가」·케이 꾸미기, 말풍선·입력창·홈 카드·문서 뷰어 글·엑셀 표). v8.3(O-0161): 말로 알림 예약 — 케이가 되읽어 확인 뒤 등록, 정한 시각에 앱 알림(PC 발송기·토큰 0), 홈 「예약한 알림」 목록·취소 / 앱 서랍 「케이 음성」 — 측면 버튼 두 번 누르기 → 바로 음성 대화 / 케이 답 [⋯] → ⭐ 저장, 홈·채팅 ☆ 「저장한 답」(검색·그 대화로·해제, 서버 저장) / 사무소 방송에 미리 붙인 케이 목소리 [▶ 듣기](아침 브리핑). v8.2: 어디서든 [공유] → 케이(O-0157) — 카톡 글·링크·사진 여러 장·파일을 공유하면 채팅에 첨부·본문이 채워져 열리고 빠른 칩 「요약해 줘」「답장 써 줘」「일정 잡아 줘」, 공유 문서 1개는 [문서 뷰어로 열기]/[케이에게 보내기] 고르기(「열기」는 예전처럼 곧장 뷰어). 케이 답장 알림에서 바로 [답장](앱을 안 열어도 됨, 잠금 해제 후에만, 자동 알림엔 버튼 없음). 아이콘 길게 눌러 음성 대화·녹음(바로 시작)·사진 보내기·오늘 한눈에. 바탕화면 케이 위젯 3종(한 줄·얼굴·카드, 스스로 깨어나지 않음, 「위젯에 내용 숨기기」). + 보안(O-0158): 채팅·사진·영상·명함검색·아이디어는 연동 암호 확인 RPC(submit_memo)로만 보냄 — 서버가 「확인됨」 표시를 남기고 PC는 그 표시를 확인. v8.1: 문서 뷰어 [케이에게 묻기·맡기기](O-0154) — 보던 문서를 쪽 번호·시트와 함께 케이 채팅으로(묻기 칩 3·맡기기 칩 2·직접 적기, 탭 2개 이상이면 열린 문서 함께 보내기), 엑셀은 원본·그 밖은 변환 PDF, PC 변환본이 서버에 있으면 다시 올리지 않음, 묻고 나와도 「이어서 보기」로 남음. v8.0: 문서 뷰어 여러 문서 탭(O-0153) — 보던 화면에서 [＋ 파일 더 열기]로 문서를 더 열면 탭(1·2·3…)으로 붙고, 탭을 누르면 보던 쪽·확대·회전·시트 그대로 왔다갔다. 최대 5개·같은 문서는 그 탭으로·여는 데 실패하면 보던 탭으로·탭 2개 이상 두고 나가면 고르기 화면 「열어 둔 문서 · 이어서 보기」. v7.9: 삭제 전 확인 — 임시저장·실패 항목을 지우기 전에 한 번 물어봄. 임시저장 창에 붙인 자료 이름 목록과 하나씩 빼기(✕). 재전송 시 자료 뒤바뀜 방지(자료마다 고정 저장 번호). 긴 녹음(조각 전송)을 다시 보낼 때 고친 제목·자료 반영(서버 update_pending_memo, PC가 조각을 다 받기 전까지 · 늦었으면 안내). 채팅·공유함 파일 이름 칩 — 폰에서 APK·압축·한글·오피스 파일은 크롬 대신 앱이 직접 저장(사진·영상·PDF는 그대로 열기). 다운로드 실패 사유 표시. 다운로드 멈춤 감지 10분 → 시작 대기 45초/진행 멈춤 2분. v7.8: 홈 「길찾기」 카드 — 누르면 네이버 지도 앱이 바로 열림(nmap://map, 앱 없거나 PC판이면 웹 지도). 임시저장을 다시 열어 제목 고치기 — 치는 동안엔 목록만, 녹음이 든 임시저장 쓰기는 입력을 마쳤을 때·보내기·창 닫힐 때 한 번, 비우면 기본 이름. 회의자료 중복 붙이기 방지·요약 상한 안내. 실패 항목을 삭제한 뒤에도 자동 전송되던 문제(삭제 시 dropPending). 「작업 현황」 화살표 위치. v7.7: 안읽음 실시간 갱신(O-0134) — 앱을 껐다 켜야만 새 메시지·홈 케이 말풍선이 보이던 문제. 화면이 보이는 동안 30초마다 케이 방송·다른 기기 대화를 조용히 받고, 앱 복귀·홈 복귀 즉시 한 번 받음, 화면 꺼짐·백그라운드면 멈춤. 방송·대화 조회 15초 타임아웃 + 굳은 '조회 중' 45초 뒤 풀기. 안읽음 계산·알림 제외·OS 알림/아이콘 배지는 그대로. v7.6: 홈 「오늘 한눈에」 일정 [길찾기](O-0133) — 장소가 기관·주소인 일정 옆 버튼 → 네이버 지도 앱 검색(nmap://search, 좌표·키 없음, [도착] 한 번 더 = 현재 위치 출발 대중교통), 앱 없으면 웹 지도, 방 이름만·온라인 회의는 버튼 숨김, PC판은 웹 지도. v7.5: 홈 「오늘 한눈에」(O-0129) — 녹음·케이 버튼 아래 카드 한 장: 오늘 일정(지금·다음 강조, 지난 일정은 접음)·답할 메일(제목·보낸 사람)·챙길 일(작업 현황 미완료, 확인 필요 먼저)+[말로 일정 잡기](채팅 열고 음성 대화). 일정·메일은 PC가 07~21시 매시 읽기 전용으로 만든 서버 요약(get_home_digest, 연동 암호), 할 일은 작업 현황 결과 재사용. 누르면 상세 시트→채팅 초안만(보내지 않음). + 건강기록 잠그기(O-0130) — 건강 탭 조회·저장과 푸시 토큰 등록을 연동 암호 게이트 RPC(health_list·health_upsert·push_token_register)로 옮김: 공개 키만으로는 건강기록·토큰을 읽거나 고칠 수 없게. 암호가 없으면 연동 암호 창, 폰에만 남은 값은 암호가 들어오면 올림. v7.4: 음성 대화 케이 무대(O-0124) — 「음성 대화」를 켜면 채팅 화면 위쪽 40%에 케이가 크게(말할 땐 talk 영상·들을 땐 idle, 기본머리 외·영상 실패는 정지 사진+끄덕임), 상태 줄 「듣는 중/답하는 중/말하는 중」, 대화 글은 무대 아래 상자에서 스크롤(위 가장자리 흐림), 음성 대화 중엔 맨 위 「스마트비서」 줄 접기, 키보드가 올라오면 무대 축소, 무대가 안 보이면 영상 정지·헤더 작은 얼굴 영상은 멈춤. 끄면 예전 화면 그대로. v7.3: 홈 「PC 케이에게 직접」 고침(O-0120) — 바로 claude.ai/code를 열어 새 클라우드 작업 시트가 뜨던 것을, 먼저 3줄 안내 시트(✕로 닫기 → Code 목록에서 PC 세션 고르기) + [Claude 앱 열기]로. 세션 제목·주소는 PC_K_* 상수 한 곳. v7.2: 통합 배포(O-0118) — 홈 케이 말풍선(O-0117, 숫자 배지 대신 「대표님, ○○」)·「문제」 표정 판정 좁히기 + 케이 전신 시작 인사(O-0116, 자막 멘트 13개·목소리 없음·설정 하루 첫 실행만(기본)/켤 때마다/끄기·[지금 보기]) + 꾸미기 전신 10벌(누르면 인사는 버건디만) + 네이티브 시작화면 다크(#070B1D) 통일 + 홈 「PC 케이에게 직접」(claude.ai/code 바깥으로 열기). v7.1: 글을 먼저 쓰면 첨부가 안 되던 문제 수정(O-0108) — 폰 입력 바의 ＋/카메라가 네이티브 파일 선택(NativeInput.pickFiles)으로 직접 골라 첨부 대기줄(window.SmartAttach)에 붙임·첨부만 보내기 가능·옛 APK는 예전 방식 + 채팅 긴 메시지 접기(O-0111) — 20줄 넘는 본문은 15줄까지만+아래 흐림+[전체 보기 ▼]/[접기 ▲], 펼친 상태는 다시 그려도 유지. v7.0: 채팅 개수 상한 없애기(O-0102) — 열 때 최신 150건(대화+방송 합쳐)만 빠르게 받고, 맨 위 [이전 대화 더 보기]로 첫 대화까지 끝없이 이어 보기(서버 list_chat_page 쪽 조회·연동 암호 잠금), 검색은 [옛 대화까지 모두 찾기]로 전체에서, 한 기기서 지운 방송은 다른 기기에서도 안 보이게(서버 숨김 제외). 서버 SQL 미적용이면 예전 방식으로 자동. v6.9: 문서 뷰어 — 큰 문서 올리기가 끊기지 않게(O-0097: 조각마다 진행률·멈춤 감시·자동 재시도, 조각이 다 올라간 뒤에만 PC에 요청, [다시 시도]는 이어서 올리거나 이미 변환된 결과를 바로 엶), 기다림은 PC가 변환을 시작한 뒤부터(작은 문서 5분·큰 문서 10분, 단계·경과 표시) + 「최근 연 문서」(O-0098: 이 기기에 변환본 보관 → 다시 열 때 변환 없이 바로, 지난번 본 쪽부터, 즐겨찾기·지우기·모두 비우기, 최대 1GB·40개 넘치면 오래 안 연 것부터 자동 정리). v6.8: 상단 고정 머리줄의 판 제거(O-0089) — 폰에서 v6.6 헤더가 앱 배경 위에 단색 네모 판으로 떠 보이고 상태바 덮개가 위 앱 제목을 가리던 문제. 머리줄은 투명, [뒤로]·오른쪽 버튼만 알약으로 떠 있고, 스크롤하면 제목·케이 이름표도 알약 배경. 상태바 덮개 삭제·blur 없음. v6.7: 폰 [⬇ 다운로드] 실제 저장(O-0088) — 안드로이드 WebView 는 blob <a download> 를 저장하지 못해 「저장했어요」만 뜨고 파일이 없던 문제. 폰은 네이티브 FileDownload(DownloadManager)로 「다운로드」 폴더에 실제 저장·저장 확인 뒤에만 성공 안내·APK 는 설치 화면으로(처음 한 번 「이 출처 허용」)·실패 시 웹페이지로 받기 자동 전환. 채팅·공유함 공통, PC판은 그대로. v6.6: 파일 크기 상한 5GB 통일(O-0086) — 회의자료 40MB·사진 45MB·채팅 사진 45MB(말없이 뺌)를 5GB로, 상한 없던 영상·채팅 파일·문서 뷰어·공유함도 같은 5GB(OfficeBridge.MAX_UPLOAD_BYTES 하나), 넘으면 「5GB까지 보낼 수 있어요」 안내, 사진 미리보기는 통째 읽기(readAsDataURL) 대신 주소(createObjectURL)로. 「공유/열기」로 넘어온 문서는 네이티브 60MB 유지+앱 안에서 고르는 길 안내. + 모든 서브 화면 상단(뒤로 버튼·제목) 고정(O-0087, 채팅과 같은 방식). v6.5: 회의 요약 시각 한국시간화(O-0085) — 서버 created_at(UTC)을 잘라 쓰던 탓에 11:45 가 02:45 로, 한국 00~09시 녹음은 날짜가 하루 전으로 보이던 문제 수정(kstParts, +9 고정). 목록 카드는 시각 대신 녹음 길이('녹음 · 1시간 40분', 모르면 '녹음')를 표시, 상세는 한국 일시+길이 칩. v6.4: 녹음 재전송 수정(O-0085) — 서버가 '이미 있음'을 400+statusCode 409 로 줘서 재전송이 회의자료 mat_0 에서 죽던 문제 해결(중복=성공), 녹음 조각은 먼저 읽고 올림·재전송은 PC가 받은 조각부터 이어서, 못 붙인 자료(너무 큼·읽기 실패)는 빼고 녹음은 보냄+안내, 실패 이유를 쉬운 말로 표시, 회의자료 저장 확장자 추정(pdf·hwp 등, 모르면 bin). v6.3: 공유함 큰 파일·파일명·실패안내 — 한 번에 올리는 한도를 서버 전역 한도(계획 5GB)로, 진행률 %, 실패 시 이유(용량/인터넷/파일 읽기/서버/권한)를 쉬운 말로 말풍선에 표시하고 파일은 보낼 칸에 되돌려 둠, 폴더 드래그는 걸러 안내, 저장 키 확장자 영문·숫자만(한글 확장자 InvalidKey 방지 — 채팅·문서·회의자료 업로드 공통), 다운로드는 원래 이름 그대로. v6.2: 긴생머리(h02) × 옷 10벌 조합 idle 반복영상(서버 catalog 의 combos[].idle, 없으면 정지 사진). v6.1: 케이 머리 스타일 10종 — 「케이 꾸미기」 옷/머리 탭, 지금 옷 × 머리 조합 사진(서버 공개 버킷 kchar/catalog.json, 실패·오프라인이면 번들 옷장+기본머리로 폴백), [＋ 추가 요청]. v6.0: 소장 「케이」 캐릭터 1차 — 채팅 케이 말풍선 원형 아바타(연속은 첫 칸만)+이름, 헤더 작은 얼굴+「케이 · 소장」→프로필 카드, 홈 「소장 K」 버튼 안 얼굴, idle/talk 반복영상(저전력·실패 시 정지사진), 답장 키워드별 표정, 옷장 「케이 꾸미기」(wardrobe.json 데이터 기반·로컬 저장), 목소리 선택(기본=PC 무료 선희 / 기기 내장 한국어 음성), 「듣기」는 말풍선 아래 줄. v5.9: 채팅 열림 위치 — 열 때·알림 탭·앱 복귀 시 첫 안읽음 메시지의 '시작'에서 열기(없으면 맨 아래), 「여기부터 새 메시지」 구분선, 보는 중 새 메시지는 맨 아래 근처일 때만 그 시작으로 부드럽게·위로 읽는 중이면 위치 유지, 내가 보낸 직후는 맨 아래. + 「작업 현황」 끝난 일 지우기 — 완료·취소·실패·보류 카드마다 [지우기], 「최근 끝난 일」 [모두 지우기](완료·취소만), 맨 아래 [지운 항목 다시 보기]. 지우기=서버 숨김 표시(hidden_at)만, 기록 원본·PC 지시 대장은 그대로. 확인은 앱 시트. v5.8: 채팅 「오퍼스 5.5」 1회 지정(켜고 보낸 그 1건만 meta.model_pref='opus' → PC 케이가 오퍼스 5.5로 처리, 보내면 자동으로 꺼짐 · 웹·네이티브 입력 둘 다) + 「작업 카드」(내 메시지 아래 대장 번호·상태·결과·처리 모델, 자동 갱신) + 「작업 현황」 화면(미완료·최근 완료, 창구 표시) — PC 지시 대장의 서버 사본 office_orders 를 연동암호 게이트 RPC로 조회. v5.7: 「회의 요약」 한눈 요약 — summary_json.brief(요약 v3)면 한 줄 결론을 크게+핵심/교수피드백/결정/할 일(담당·기한 칩)/미결 섹션 구분+상세 접힘, 숫자·날짜 굵게, 잡음 '자주 나온 단어' 숨김. brief 없는 옛 요약은 기존 표시 그대로. v5.6: 💡 아이디어 알림 즉시화 — 밤/낮 분기 제거, 항상 '보냈습니다 — 몇 분 안에 제안서를 보내드릴게요'(워커가 조용시간 없이 즉시 발송하도록 바뀐 데 맞춤). v5.5: 💡 아이디어 수첩 → 활용 제안(큰 버튼 즉시 녹음·글 입력·제안서 목록·갈래 태그 필터·[진행해줘]/[보류]). v5.4: 채팅 말풍선의 「🔔 알림」 딱지·호박색 테두리 표시 제거 — 알림 메시지도 일반 대화처럼 보임(메시지 자체·안읽음 카운트 제외는 그대로). v5.3=회의 요약 이름변경·삭제, v5.2=배지 클리어+회의 요약 탭, v5.1=안전 업로드.)
  APP_VERSION = 'v9.8';         // v9.8(O-0442): 녹음하면서 다른 화면 보기 — 위쪽 띠·녹음 화면 [뒤로]·녹음 상태 되찾기 (윗줄은 지난 판들의 기록 — 새 판부터는 여기에 한 줄씩 적는다 · versionCode 52)
  APP_VERSION = 'v9.9';         // v9.9(O-0451): 케이 꾸미기(옷 / 설정)로 가는 길을 채팅에서 홈으로 — 홈 케이 카드 오른쪽 위 「옷·설정」 단추(자리는 상수 KW_HOME 하나: corner 가안 · row 나안 · off 예전처럼), 홈에서 열면 닫을 때 홈으로 돌아오고 옷이 바뀌었으면 홈 카드가 한 번 반짝임, 채팅의 케이 프로필 카드는 남기고 [케이 꾸미기] 단추만 빼고 안내 한 줄. 꾸미기 「설정」 탭을 누르면 탭 줄이 폰 상태바 높이만큼 [뒤로] 밑에 깔리던 것 고침(회의 녹음 띠가 떠 있을 때도 그 높이만큼 비켜 선다). (O-0416) 버건디 인사 영상을 머리를 섞지 않은 판으로 · 자막 시점 1.04초 · versionCode 53
  APP_VERSION = 'v9.10';        // v9.10(O-0449): 끊긴 녹음 찾기 — 회의 녹음을 시작 · 정지할 때 폰 안쪽에 일지를 남기고, 앱을 다시 열면 끊긴 녹음 · 보내지 않은 녹음을 찾아 알림([이어서 녹음] · [여기까지 저장] · [나중에], 스위치 REC_FIND). 홈 케이 한 줄, 「녹음이 끊겼습니다」 알림 한 번, 녹음 준비 화면의 저장 공간 한 줄, 진단 값 meta.rec. 녹음하는 방식은 그대로 · 어떤 녹음 파일도 지우지 않음 · versionCode 54 (버전 글자는 화면 표시용 — 크기 비교에 쓰지 않는다: '9.10' 은 글자로 견주면 '9.9' 보다 작다)
  APP_VERSION = 'v9.11';        // v9.11(O-0450 · O-0472): 케이 그림을 새 그림으로 — 앱에 든 옷 13벌의 표정 · 작은 얼굴 · 전신 · 옷장 목록 그림과 알림 · 홈 화면 위젯의 둥근 얼굴(그림만 바뀌고 이름 · 자리는 그대로). 버건디의 움직이는 얼굴(평소 · 말하기)을 새 영상으로(7.5초 · 5.4초 — 눈을 깜빡이고 어깨까지 조금 움직인다). 새 영상에서는 말이 시작될 때 · 끝날 때 영상이 툭 끊기지 않고 0.35초 겹쳐 넘어간다(k-character.js 스위치 KF_XFADE: new · all · off — off 면 v9.10 과 같다). 나머지 옷의 움직이는 얼굴과 서버에서 받는 옷 7벌의 그림은 서버 묶음으로 따로 바뀐다(앱 설치와 무관). 걱정 · 생각 표정은 다시 받은 그림(주름 없이 은은하게 · 생각 표정의 눈 방향을 한쪽으로). (O-0487) 케이 옷 기기 간 맞추기 — 폰이나 PC판 한쪽에서 옷을 갈아입히면 다른 기기의 케이도 길게 30초 안에 같은 옷으로 바뀐다(처음 값은 폰의 옷 · 기기마다 다른 옷은 못 입힌다 · 서버에 옷 함수가 생긴 뒤에야 켜지고 그 전에는 v9.10 처럼 기기 저장만 · 스위치 OUTFIT_SYNC on / off) · versionCode 55
  APP_VERSION = 'v9.12';        // v9.12(O-0490): 케이 목소리 고르는 자리를 「케이 무대」 화면으로 — 꾸미기 「설정」에는 한 줄(지금 목소리 ›)만 두고, 누르면 케이가 「지금 목소리」 카드를 소개하는 화면이 열린다. 아래 번호판(여자 1–12 · 남자 1–12)의 번호를 누르면 예시를 들려 드리고 그 목소리로 바꾼다(빠름 = 동그란 번호 · 느림 = 둥근 네모 · 본인 목소리에는 꼬리표, 목록에 없는 번호는 점선 자리). 예시 소리는 그 화면을 열었을 때만 두 개씩 미리 받는다(예전에는 꾸미기를 열면 전부 한꺼번에). 기기 음성(「이 폰이 · 이 기기가 직접 읽기」)은 뺐다(골라 두신 저장값은 지우지 않음). 목소리를 고른 직후 PC 상태가 늦게 따라와도 안내 한 줄 · [듣기] 기다림이 고른 목소리의 것으로 유지된다. 스위치 KV_UI(stage · list) · KV_WARM(open · all · tap) · KV_DEVICE(false · true) — list · all · true 면 v9.11 의 줄 목록 화면 · versionCode 56
  APP_VERSION = 'v9.13';        // v9.13: 블랙 슬림 원피스 · 오프숄더 니트의 전신 그림을 다른 옷과 같은 키 · 비율로(꾸미기 전신 칸 · 시작 인사의 서 있는 그림) + 오프숄더의 옷장 목록 그림. 그림 3장만 바뀌고 코드는 그대로다. 두 옷의 새 인사 영상과 오프숄더의 새 통화 영상은 서버 묶음으로 따로 바뀐다(앱 설치 뒤) · 블랙 슬림의 통화 화면 · 옷장 목록 그림은 그대로 · versionCode 57
  APP_VERSION = 'v9.14';        // v9.14: 홈 맨 위 버전 표시 — 「스마트비서」 제목 바로 옆에 작은 알약(v9.14)으로 지금 설치된 버전이 보인다. 홈 맨 아래의 흐린 버전 줄은 뺐다(같은 일을 하는 자리는 하나만 · 스위치 VER_SPOT: top · bottom — bottom 이면 v9.13 처럼 맨 아래 한 줄) · versionCode 58
  APP_VERSION = 'v9.15';        // v9.15(O-0544): 문서 뷰어 「수정 요청」 — [✏️ 편집하기]를 [✏️ 고치기]로 바꾸고 두 갈래(표시해서 요청하기 · PC 화면으로 직접 고치기). 문서 위에 [펜]으로 동그라미 · 밑줄(표는 칸 · 행 · 열 · 표 전체 칩), 양 끝 손잡이로 범위 조정, 메모(빠른 칩 · 글 · 🎤 받아쓰기), 번호 핀 · 목록(이 기기 7일 보관) · [PC로 보내기] → PC가 원본의 사본(_rev1)을 고쳐 「고친 곳 표시 PDF」와 함께 채팅으로. 보낸 뒤 [요청 취소] · 「이어서 고치기」. 문서를 0.5초 길게 눌러도 켜짐(옷·설정 → 설정에서 끄기), [? 사용법] 7장(처음 한 번 저절로). PDF 는 수정 요청만, 엑셀 · PPT · 스캔은 교정 표시 PDF 로 돌려드림. 진동 권한 추가(길게 누를 때 짧게 한 번) · versionCode 59
  APP_VERSION = 'v9.16';        // v9.16(O-0545): 채팅 답장 — 말풍선 ⋯ → 「↩ 답장」을 고르면 입력 줄 위에 원래 메시지가 붙고, 보낸 말풍선 맨 위에 인용(누르면 그 메시지로). PC 응답기가 그 메시지를 읽어 이어서 답한다. 폰 입력 바 안에도 인용 줄 · versionCode 60
  APP_VERSION = 'v9.17';        // v9.17(O-0547): 수정 요청 메모의 「🎤 말로 적기」가 누르자마자 꺼지던 문제 — 2초 멈춤 시계가 말하기 전부터 돌던 것을 말이 시작된 뒤부터로(말이 없으면 8초), 채팅 받아쓰기와 같은 길(이어 듣기 · 효과음 설정)로 켜고, 멈출 때 마지막 말까지 받아 넣음. 「준비 중 → 듣는 중」 표시, 꺼지면 이유(권한 없음 · 회의 녹음 중 · 음성 대화 중 · 잘 못 들음)를 짧게 보여 줌. 실제로 받아 적은 글이 있을 때만 「말로 적음」 표시. (O-0548) 문서 뷰어 머리줄 [💬]로 채팅 바로 가기(수정 요청 화면에도) — 채팅에서 뒤로 가면 보던 문서의 같은 쪽 · 같은 확대로, 수정 요청 화면이었으면 펜/손 · 적던 메모까지 그대로 · versionCode 61
  APP_VERSION = 'v9.18';        // v9.18(O-0551): 케이 옷 자산 — 서버에서 그림 · 영상이 바뀐 옷을 입으면, 기기가 기억하던 옛 묶음의 빠진 파일(옛 인사 영상 등)을 받지 않고 새 묶음부터 받는다. 자리(인사 영상 짝 · 얼굴 영상 · 통화 · 자세 그림 · 서버 옷 사진)마다 새 파일이 다 준비되면 그 자리만 먼저 새것으로 바꿔, 새 파일 하나를 못 받아도 옛 인사 영상이 남지 않는다(k-character.js 스위치 KA_NEXT_FIRST on / off — off 면 v9.17 과 같다). (O-0545 ②) 채팅 말풍선을 왼쪽으로 밀면 답장 — 말풍선이 손가락(PC판은 마우스)을 따라 밀리고 ↩ 가 나타나며, 문턱을 넘겨 놓으면 ⋯ → 「↩ 답장」과 같은 답장 띠가 붙는다(세로 스크롤 · 글자 고르기 · 링크 · 첨부 · 화면 가장자리 뒤로 가기는 그대로 · 스위치 REPLY_SWIPE true / false) · versionCode 62
  APP_VERSION = 'v9.19';        // v9.19(O-0557): 케이 패션쇼 — 꾸미기 「옷」 탭의 옷장 머리줄 [▶ 패션쇼]를 누르면 케이가 옷장의 옷을(옷장과 같은 목록 · 순서 · 묶음 이름) 한 벌에 8초씩 갈아입으며 걸어 나와 → 한 바퀴 → 포즈. 옷이 바뀔 때 플래시처럼 번쩍 · 진행 막대 · 아래 단추 줄([이전] [멈춤] [이 옷 입기] [다음])로만 조작 · 마지막엔 지금 입은 옷으로 돌아와 [다시 보기] [닫기]. 보기만 해서는 옷이 바뀌지 않고 「이 옷 입기」만 옷장 칸을 누를 때와 같은 함수로 갈아입는다. 패션쇼 영상이 아직 없는 옷은 인사 영상 → 서 있는 그림으로 대신 · 움직임 줄이기면 그림으로. 패션쇼 영상은 서버 묶음(show 칸)에서 쇼를 열 때만 받는다(다음 옷 미리 받기) · 스위치 KFS_UI · versionCode 63
  APP_VERSION = 'v9.20';        // v9.20: 못 보낸 말풍선 [다시 보내기] · 쓰던 채팅 글 임시 보관 · 회의록 [복사] · 패션쇼 / 수정 요청 / 밀어서 답장 결함 수리
  APP_VERSION = 'v9.21';        // v9.21: 영수증 스캔 — ＋ 창 「영수증 등록」으로 영수증을 찍으면 케이가 읽어 카드로 보여 주고, [등록]을 누르면 운영비 앱·연구비 앱에 넣습니다(스위치 SCAN_HUB)
  APP_VERSION = 'v9.22';        // v9.22(O-0574): 공유함을 열면 가장 최신(맨 아래) 메시지가 보이게 — 열 때 몇 번 다시 맞추고, 새 자료가 와도 위로 읽는 중이면 보던 자리를 지킴
  APP_VERSION = 'v9.23';        // v9.23(O-0576): 문서 스캔 — 종이 문서를 한 장씩 찍어 PDF 한 파일로(최대 100쪽). 회의자료로 붙이기 · 임시저장 창 · 채팅 ＋ 창(공유함·문서 뷰어·폰 저장)
  APP_VERSION = 'v9.24';        // v9.24(O-0583·O-0586): 문서 스캔 자동 보정 — 테두리 자동 찾기·반듯하게 펴기·그림자 제거/흑백/회색 보정·손가락으로 모서리 조정·펼친 책 두 쪽 나누기·PDF 화질 선택, 브리핑 [듣기]가 안내 소리만 나던 문제
  APP_VERSION = 'v9.25';        // v9.25(O-0588·O-0589): 건강 화면에 「운동」 칸(칩 7개·안 함·직접 입력), 홈 도구 칸 「아이디어」→「스캔」(영수증·문서 고르기 창), 영수증 확인 카드 [채팅으로 넘기기](채팅에 한 줄 보내고 채팅에서 이어 정함) · versionCode 69
  APP_VERSION = 'v9.26';        // v9.26: 영수증도 「스캔 화면」으로 — 영수증 입구가 「영수증 스캔」(자동 테두리·펴기·보정, 사진 한 장)을 열고, 미리 찍은 사진은 [사진 불러오기]로 · 스위치 RECEIPT_SCAN_CAM on / off(off 면 v9.25 와 같음) · versionCode 70
  APP_VERSION = 'v9.28';        // v9.27: 건강 「기록 보기」 — 그래프 기간(30일·3개월·1년·전체)과 달별 접기, 점이 많으면 주간·월간 평균(스위치 health.js HIST_COMPACT)
  APP_VERSION = 'v9.29';        // v9.29(O-0607): 소리 없는 카메라 — 문서·영수증 스캔의 촬영이 앱 안 새 카메라 화면으로(찍은 직후 크게 확인·여러 장 이어 찍기·흐림 알림), 홈 「스캔」 칸이 「카메라」(문서·영수증·일반 사진)로 · 스위치 SILENT_CAM on / off(off 면 v9.28 과 같음) · versionCode 73
  APP_VERSION = 'v9.30';        // v9.30: 무음 카메라 확대·축소(핀치·줌 막대·배율 단추) + 문서 뷰어 PPT 「영상 보기」·발표자 노트
  APP_VERSION = 'v9.35';        // v9.35: S-Office 저장 직후 창(열기·공유)·고친 내용 자동 복구·엑셀 되돌리기·한글·워드·PPT·엑셀 찾기·열기 방식 줄 위로·최근 문서 합침. v9.34: S-Office 폰 화면 다듬기(한글 폰용 도구줄·글꼴, 워드·PPT·엑셀·PDF 키보드·터치 정리), 홈 칸 이름 S-Office, 마크다운 바깥 그림 차단 보강. v9.33: S-Office 한글(hwp·hwpx) 열기·고치기, 워드·PPT 글자 고치기, 엑셀 서식 보존 저장 추가. v9.32: 문서 열기 화면에 「S-Office로 열기」(폰 안에서 PDF·엑셀·워드·PPT·md·html 보기, 엑셀·PDF 간단 고치기) 추가. v9.31: 문서 뷰어 슬라이드쇼(전체화면)에서 「영상 보기」 영상 그림이 안 보이던 문제 수정
  APP_VERSION = 'v9.36';        // v9.36: 영수증 여러 장 보내기(묶음 화면·최대 10장)와 「맞아요/고쳐요」 확인 말풍선 (S-Office v9.35 위)
  APP_VERSION = 'v9.37';        // v9.37(O-0616): 꾸미기 「옷」 탭에 「매일 새 옷으로 갈아입기」 — 새벽 4시마다 어제와 다른 옷(20벌 한 바퀴), 모든 기기 공유 스위치(기본 꺼짐).
  APP_VERSION = 'v9.38';        // v9.38(O-0617): 건강 탭 공복혈당·체중에 「측정 안 함」 칩(안 잰 날은 알림이 짚지 않음 · 그래프는 건너뜀) — 서버 skips 칸
  APP_VERSION = 'v9.39';        // v9.39(O-0623): 건강 탭 공복혈당에 잰 방식 칩(채혈 / 리브레2) — 기존 skips 칸에 이름표로 저장(서버 SQL 없음), 오늘 숫자를 처음 넣을 때 마지막 방식으로 자동
  APP_VERSION = 'v9.40';        // v9.40(O-0616 영상): 일할 때 케이 영상 — 녹음 준비 · PC가 받음 · 명함 찾는 중 · 건강 맞이에서 서버에서 받아 둔 짧은 영상을 한 번 틀고 원래 그림으로 · 시작 인사에 손 흔들기 추가(밤에는 뺌) · 꾸미기 「일할 때 케이 영상」 스위치(js/k-clips.js)
  APP_VERSION = 'v9.41';        // v9.41(O-0616): 케이 영상 더하기 — 사과(오류·실패 장면) · 반김(회의록 정리본이 있을 때) · 시작 인사 한 손 인사(낮 전용) — 영상은 서버 목록에 더한 것만(2편부터 켜짐)
  APP_VERSION = 'v9.42';        // v9.42: 녹음 준비 화면 배치 개선 — 케이(큰 전신) 왼쪽 · 녹음 시작 오른쪽 · 맨 아래 긴 줄 두 개(회의자료 붙이기·스캔). 영상이 있는 기기에서만, 단추·동작 그대로
  APP_VERSION = 'v9.43';        // v9.43: 녹음 준비 화면 — 가운데 줄(케이 상반신 + 녹음 단추)을 첨부 줄 쪽으로 붙이고 키 큰 화면에서 조금 키워 빈 간격을 줄임
  APP_VERSION = 'v9.44';        // v9.44: 녹음 준비 화면 — 세로 한 줄(큰 케이 상반신 → 녹음 시작 → 긴 첨부 줄 두 개), 왼쪽/오른쪽 나란히 배치 폐기
  APP_VERSION = 'v9.47';        // v9.47: 녹음 준비 케이 틀 — 폭을 꽉 채운 납작한 가로 틀 대신 가로:세로 1.15:1 이하로(낮은 화면에서도 얼굴이 안 잘림) · 낮은 화면은 첨부 줄 둘을 한 줄에 나란히
  APP_VERSION = 'v9.48';        // v9.48: 꾸미기 「옷」 탭의 [▶ 패션쇼] 단추를 숨김(스위치 KFS_UI='off' — 코드·자산은 그대로) · 옷 갈아입기·옷장·인사는 영향 없음
  APP_VERSION = 'v9.49';        // v9.49: 업무 화면(녹음 준비·녹음 중·건강·회의록·작업 현황·보내는 중·명함 찾는 중·오류 안내)의 케이 그림·영상을 모두 숨기고 안내 글만 남김(스위치 KSCENES_UI='off' — js/k-scene.js · 되살리려면 'on')
  APP_VERSION = 'v9.50';        // v9.50: 영수증 스캔에 «모서리 조정» — 영수증 미리보기에서 [✂ 모서리 조정]을 누르면 문서 스캔과 같은 자르기 화면(자동으로 찾은 모서리가 시작점, 네 점 끌기·확대경·전체·자동 찾기)이 열리고 [적용]하면 그 모서리로 다시 펴서 보정 · 스위치 doc-scan.js DSC_RCPT_EDIT 'on'/'off' · versionCode 94
  APP_VERSION = 'v9.51';        // v9.51: 영수증 보내기 전에 결제 카드(보직자 운영비 9801 / 교내 연구비 8837)와 메모 한 줄을 고른다 — 카드는 확인 카드 「어느 앱에」 기본값(PC 가 끝자리를 못 읽었을 때), 읽은 끝자리와 다르면 경고, 메모는 확인 카드 「설명」 기본값 · 앱 안에서만(PC·서버 변경 없음) · 스위치 RECEIPT_PICK · versionCode 95
  APP_VERSION = 'v9.52';        // v9.52: 모서리 조정 — 접은 폴드(좁고 긴 화면)에서 긴 영수증 사진 아랫부분이 손가락으로 닿지 않던 것 수리: 사진 위를 위아래로 밀면 화면이 움직이고(점 끌기는 그대로 화면을 안 밂), 영수증은 화면에 통째로 들어올 수 있으면 스크롤 없이 한눈에 · 하단 단추 네 개 한 줄 · versionCode 96
  APP_VERSION = 'v9.53';        // v9.53(O-0626): 회의록 상세 「맞춤 정리본 받기」 — 스위치 MTG_OUT_ON(app.js), 코드 js/mtg-out.js · css/mtg-out.css · versionCode 97
  APP_VERSION = 'v9.54';        // v9.54(O-0640): 홈 「소장 케이 채팅」 — 케이 사진 카드를 가로 글자 줄로, 「케이 설정」(옷·캐릭터)을 맨 위 글자 크기·낮/밤 곁으로 — 스위치 HOME_CHAT_BAR(app.js · 'off' 면 v9.53 모습) · 서버·SQL 변경 없음 · versionCode 98
  APP_VERSION = 'v9.55';        // v9.55(O-0640): 홈 「소장 케이 채팅」 줄도 아이콘+글자를 줄 가운데로(회의 녹음 줄처럼) · versionCode 99
  APP_VERSION = 'v9.57';        // v9.57(O-0663): 홈 순서 — 인사말 → 오늘 한눈에 → [회의 녹음 | 소장 케이 채팅] 한 줄 → 도구 → PC 연결 · 스위치 HOME_ROW · versionCode 101
  // (직전) v9.59(O-0684): 홈 도구 맨 끝에 「실적」 탭 — 요약·논문 목록(역할 칩·걸러내기)·학위논문·검색·상세·추가/고치기·휴지통·설정 · 스위치 ACHIEVE_TAB · 서버 ach_* 표/함수(SQL) 필요 · versionCode 103
  // (직전) v9.60(O-0684): 실적 탭에 특허·저서·연구과제·수상·학회활동 탭 — 자료 없이도 바로 쓰는 빈 탭 · 서버에 종류 시드(ach_seed_kinds_v960.sql) · versionCode 104
  // (직전) v9.61(O-0684): 실적 탭 — 저자는 순서대로+「총 N명」만 · 논문 PDF 열기/내려받기+첫 페이지 그림(스위치 ACH_SIMPLE_AUTHORS·ACH_FILES) · versionCode 105
  APP_VERSION = 'v9.66';        // v9.66(O-0693): 건강 탭 「🎤 말로 기록」 — 오른쪽 아래 알약을 누르고 "공복혈당 98, 체중 71.2, 아침은 계란"처럼 말하면 확인 카드로 정리해 [저장] 한 번으로 적음(이미 적힌 칸은 덮어쓰지 않고 식단은 덧붙임 · 읽지 못한 말은 숨기지 않고 보여 줌 · 8초 되돌리기) · 폰 안 규칙 해석(서버·PC 변경 없음 · 말 원문 저장 안 함) · 스위치 health-voice.js VOICE_ENTRY_ON(끄면 이전 판과 같음) · versionCode 110
  // (직전) v9.67(O-0696): 「승진」 백업 내려받기가 폰에서 실제 파일로 저장되게 — 폰(웹뷰)에는 공유 창 · blob 다운로드가 없어 늘 복사 상자로 떨어지던 것을, 문서 사본 저장과 같은 폰 저장 길(공유함 → 다운로드 폴더)로 · 저장 중/성공/실패(이유)를 창에 표시 · 서버·SQL 변경 없음 · versionCode 111
  APP_VERSION = 'v9.68';        // v9.68(O-0696): 「승진」 백업 내려받기의 기본 결과물을 엑셀(.xlsx)로 — JSON 은 컴퓨터용이라 폰에서 열어도 읽을 수 없었다 · 첫 단추 「엑셀로 내려받기」(점수 요약·항목 목록·안내 세 시트, 앱에 든 SheetJS 만 사용) · 둘째 단추 「복원용 백업(JSON)」은 그대로 남김 · 창을 열자마자 저장하지 않고 단추로 고름 · 서버·SQL 변경 없음 · versionCode 112
  APP_VERSION = 'v9.69';        // v9.69(O-0720·O-0721·O-0722): 홈 맨 끝 「사진첩」 칸(유치원~대학원·교수 시절·가족 사진 642장과 족보 1장을 격자로 훑고 한 장씩 밀어 넘기며 두 손가락·더블탭으로 확대 · 아무거나 보기 · 이 단계 확인함 · 고치기·휴지통) · 「실적」 탭의 화면 이름을 「곽호석」으로(걸어온 길) · 스위치 ALBUM_TAB · 서버 album_photos 표/album_* 함수/album-file 함수/비공개 저장소 album-files · versionCode 113
  APP_VERSION = 'v9.70';        // v9.70(O-0723): 사진첩 큰 보기(족보 포함)에 「내려받기」 단추 하나 — 원본 JPEG 를 폰 「다운로드」 폴더에 album_단계영문_번호.jpg(족보는 genealogy.jpg)로 저장, 끝난 뒤에만 「저장했어요(위치)」·실패는 「못 했어요 — 이유」 · 공유 단추·여러 장 내려받기는 없음 · 설정 ⚙ 안내문 고침 · 스위치 ALBUM_DL · versionCode 114
  APP_VERSION = 'v9.71';        // v9.71(O-0727): 긴 녹음 PC 보내기 보강 — 조각 올리기가 45초 멈추면 알아채고 5번까지 다시 시도, 화면에 「올리는 중 n/m 조각」 표시, 앱을 내렸다가 돌아오거나 인터넷이 돌아오면 이어서 올림, 올리는 동안 화면 켜 둠 · 스위치 AUDIO_UPLOAD_RESUME · versionCode 115
  APP_VERSION = 'v9.72';        // v9.72(O-0736): 「말로 기록」 보강 — ①「체중(혈당) 안 쟀어·측정 안 했어·재지 않았어·못 쟀어」 등을 「측정 안 함」 행으로 정확히 읽음(체중도 혈당도 안 쟀어 · 오늘은 안 쟀고 · 쟀고/쟀지만 꼬리 포함) ②긴 말 여러 항목: 「-고요」 끝말·「어제 잠」·「새벽에」 등을 걸러 더 많이 칸으로 ③받아쓰기: 쉼 2초→7초에 끊기던 것을 늘리고 듣는 시간·곧 마무리 안내·[다 말했어요]는 항상 보임·최대 5분·듣는 동안 화면 켜 두기(화면이 꺼져 끊기던 것 방지)
  APP_VERSION = 'v9.73';        // v9.73: 영수증 「돌리기」 — 영수증 스캔 미리보기에 「↺ 왼쪽으로 · ↻ 오른쪽으로」(누르는 즉시 돌아가고 「이 사진 사용」 때 한 번만 저장, 모서리 조정도 돌린 방향 그대로) + 사진 칸 높이 고정(돌려도 아래 단추가 안 움직임) + 사진첩에서 고른 영수증 한 장도 보정 화면을 거침 · 스위치 doc-scan.js DSC_RCPT_ROT · app.js RECEIPT_GALLERY_SCAN · versionCode 117
  APP_VERSION = 'v9.74';        // v9.74: 카메라 화면 — 미리보기를 가리던 단단한 띠를 없애고 단추를 작게 정리(윗줄 하나 · 확대 막대는 「×1.0 ▾」를 눌러야 펴짐 · 안내 문장 6초 뒤 사라짐). 영수증·일반 사진은 긴 화면에서 더 크게(「크게 보기」), 문서는 지금 그대로. 카메라 ⚙ 「화면 모양」에서 크게 보기 / 단추만 작게 / 예전 화면 그대로 선택, 스위치 SILENT_CAM_LAYOUT · versionCode 118
  APP_VERSION = 'v9.75';        // v9.75(O-0755): 홈 「PC 연결」에 「PC 상태」 줄 — 이 PC의 CPU·메모리·그래픽카드·바쁜 프로그램 3개를 폰에서 실시간으로 보고(화면을 연 동안 4초), 접힌 「PC 관리」에서 클로드 앱·PC 전체를 다시 시작(확인 창에서 [다시 시작]을 한 번 더 눌러야 실행, 접수→실행→PC가 직접 확인→결과 알림). 스위치 PC_MON_UI·PC_POWER_UI. 서버 함수가 없으면 「서버 준비 중입니다」
  APP_VERSION = 'v9.76';        // v9.76: 업무 허브를 스마트비서 안으로 — 홈 도구 맨 끝에 「업무 앱」(분류별 카드 목록: 학과 홈페이지·유전자분석·진로 설문·PBL·학교 장부·걷기 포인트·자리 배치)과 「규정 도우미」(동그래 규정 챗봇 바로 열기) 칸 둘. 카드를 누르면 크롬 맞춤 탭(앱 위에 얹혀 열리고 ✕·뒤로 가기로 돌아옴, 로그인은 크롬 것이라 유지)으로 열림. 목록·주소는 서버 get_hub_apps(연동 암호)에서 받아 폰에 저장(주소는 APK 안에 없음, 못 받으면 「못 불러왔어요」). 규정 도우미는 서버를 깨우는 신호 + 「처음 열 땐 30~60초」·「질문을 보낼 때마다 약 15원」 안내. 스위치 HUB_APPS·HUB_REG·HUB_OPEN. versionCode 120
  APP_VERSION = 'v9.77';        // v9.77: 사진첩 단계 칩 맨 끝에 하트(♥) 앨범 하나 — 따로 모아 보는 앨범(전체·아무거나 보기에는 안 섞임), 촬영 기록 날짜는 「(촬영 기록 기준)」으로 표시 · 스위치 ALBUM_HEART(끄면 v9.76) · 서버는 분류 '♥'·날짜 출처 'exif' 허용만 추가 · 새 권한 없음 · versionCode 121
  APP_VERSION = 'v9.78';        // v9.78(O-0779): 홈 도구 맨 끝에 「Brave」 칸 — 누르면 폰에 설치된 Brave 앱을 패키지로 직접 지정해 열고(유튜브 앱·선택창이 끼어들지 않게) 기본 주소는 유튜브. Brave 가 없으면 「Brave 앱이 없습니다」 안내 시트 → [스토어 열기] · PC판은 새 탭으로 유튜브 · 스위치 BRAVE_TAB·BRAVE_URL·BRAVE_PKG(app.js 한 곳, BRAVE_TAB='off' 면 칸이 없어 v9.77 과 같음) · 네이티브 ExternalApp.openInApp 추가(허용 패키지 Brave 하나) · 새 권한·서버 변경 없음 · versionCode 122
  APP_VERSION = 'v9.79';        // v9.79(O-0780): 홈 끝 칸의 이름을 「Brave」→「유튜브」, 작은 글씨를 「유튜브 열기」→「Brave로 열기」로(어떤 앱으로 열리는지만 알림 — 광고가 없어진다는 약속 문구 아님) · 열기 실패 안내도 「Brave로 유튜브를 열지 못했습니다」 · 동작·방패 아이콘·맨 끝 자리·스위치 BRAVE_TAB·BRAVE_URL·BRAVE_PKG·주소·「Brave 앱이 없습니다」 시트는 그대로 · 서버·권한 변경 없음 · versionCode 123
  APP_VERSION = 'v9.80';        // v9.80(O-0781): 홈 맨 끝 「유튜브」 칸 → 「영상」 칸(작은 글씨 「유튜브·넷플릭스」) — 누르면 5줄 시트(유튜브=기존대로 Brave로 · 넷플릭스·웨이브·티빙·디즈니+ = 폰 앱 열기) + 「업무 앱」 화면 맨 위에 고정 묶음 「포인트 앱 바로 열기」(캐시워크·손목닥터·머니워크(에이헬스)·야핏무브·캐시슬라이드·토스·KB스타포인트 = 폰 앱 첫 화면 열기, 서버 목록과 무관하게 항상 보임) · 앱 없으면 「○○ 앱이 없습니다」 시트 → 스토어 열기 · PC판은 유튜브만 새 탭, 나머지 「폰에서만 열립니다」 · 새 파일 phone-apps.js · 네이티브 launchApp·openStore 허용 목록 11개 확장 + 매니페스트 <queries> 11줄(권한 아님, 새 권한 0) · 스위치 VIDEO_TAB('on'|'brave'|'off', 'brave'=v9.79 와 같은 「유튜브」 칸 · 'off'=칸 없음)·POINT_APPS('on'|'off') · 서버·SQL 변경 없음 · versionCode 124
  APP_VERSION = 'v9.81';        // v9.81(O-0781 보정): ① 홈 「영상」 칸 이름 → 「OTT」(작은 글씨 「유튜브·넷플릭스」 그대로) ② 칸을 누르면 5줄 시트와 함께 폰의 영상 파일 고르기 화면이 뜨던 결함 고침 — 칸 id btnVideo 가 옛 「영상 정리」 첨부 핸들러(videoInput.click)와 겹쳤다 → 새 id btnVideoApps ③ 「포인트 앱 바로 열기」 7장을 같은 크기의 2열 칸(아이콘+이름만, 설명어구 없음)으로 · 「머니워크(에이헬스)」→「에이헬스」 · 「캐시슬라이드」(잠금화면 앱 com.cashslide)→「캐시슬라이드 스텝업」(걷기 앱 com.nbt.moves, NBT Inc.) 교체 · 서버·SQL·권한 변경 없음(매니페스트 <queries> 11줄 그대로) · versionCode 125
  APP_VERSION = 'v9.82';        // v9.82(O-0782): 홈 「곽호석」 칸 → 「성과」(작은 글씨 「실적·승진」) + 홈 「승진」 칸을 성과 안으로 합침 — 「성과」 맨 위 「실적 | 승진」 두 칸 알약(건강 탭과 같은 모양)으로 두 화면을 오감 · 승진 점수·시기 계산(promotion-calc.js)은 한 글자도 안 바뀜 · 홈 칸 12→11 · 스위치 PERF_MERGE('off' 면 옛 두 칸) · 서버·SQL·권한 변경 없음 · versionCode 126
  APP_VERSION = 'v9.83';        // v9.83(O-0783): 홈 맨 끝에 「게임」 칸(작은 글씨 「장기·오목」, OTT 칸 다음) — 누르면 「한 판 둘까요?」 목록 시트(OTT 시트와 같은 틀) → 장기·오목을 스마트비서 안 고정 층(iframe)에서 둔다. 게임 파일은 원본 그대로 www/games/janggi/ 에 담아(deploy/sync_games.sh) 인터넷 없이 열리고 두던 판은 이어진다(같은 출처 localStorage janggi.*). 뒤로 가기는 앱이 처리(판 → 게임 고르기 → 홈), 위 줄 「‹ 홈」은 한 번에 나감. 스위치 GAME_TAB('on'|'off')·GAME_OPEN('app'|'tab')·GAME_LIST('sheet'|'auto'). 서버·SQL·자바·매니페스트·권한 변경 없음 · versionCode 127
  APP_VERSION = 'v9.84';        // v9.84(O-0784): 「PC 상태」 화면의 메모리 아래에 「저장공간」 칸 — C 드라이브 사용량(예: 481 GB / 1.82 TB) + 막대 + 남은 공간, 80% 이상 노랑·90% 이상 빨강, 작은 안내 「디스크 상자의 2TB는 컴퓨터 계산으로 1.82TB입니다」. PC 프로그램이 값을 올릴 때만 보이고(옛 프로그램이면 줄이 없음) 못 읽으면 「확인 못 함」·10분 넘게 묵으면 「N분 전 값」. 홈 글씨·알림·정리 기능 없음. 스위치 PC_DISK_UI. 서버·SQL·자바·매니페스트·권한 변경 없음 · versionCode 128
  APP_VERSION = 'v9.85';        // v9.85(O-0785): 업무 앱 「포인트 앱 바로 열기」 7칸 중 「캐시슬라이드 스텝업」 칸 아이콘만 🔓(잠금화면 앱 시절) → 👣(걷기 모양). 이름·순서·패키지·동작·칸 크기 그대로(phone-apps.js 한 글자). 새 스위치 없음 — 되돌리기는 이 수정 기록을 되돌리거나 아이콘을 🔓 로. 서버·SQL·자바·매니페스트·권한 변경 없음 · versionCode 129
  APP_VERSION = 'v9.86';        // v9.86(O-0787): 「PC 상태」 저장공간 칸(C 드라이브) 바로 아래에 「외장하드」 줄 — PC 프로그램(v1.2)이 외장하드(USB로 연결된 64GiB 이상 디스크)를 올릴 때만, 꽂으면 줄이 하나 생기고 뽑으면 사라짐. 「외장하드 · 이름 (F 드라이브)」 + 사용량/전체 + 막대(80% 이상 노랑·90% 이상 빨강, C: 와 같은 기준) + 남은 공간, 읽는 중·확인 못 함·N분 전 값 표시. 외장이 없으면(평소) v9.85 와 같은 화면. 홈 글씨·케이 한 줄·알림·정리 기능 없음. 스위치 PC_DISK_EXT_UI. 서버·SQL·자바·매니페스트·권한 변경 없음 · versionCode 130
  APP_VERSION = 'v9.87';        // v9.87(O-0794): 홈 「OTT」 칸 시트 맨 위 「유튜브」 줄 → 「미니뷰」 줄(작은 글씨 「유튜브 · 광고 없이」) — 누르면 폰의 별개 앱 「미니뷰」(com.kwak.tubelab)의 첫 화면이 열린다. 미니뷰가 없으면 예전처럼 Brave 로 유튜브를 열고 「미니뷰가 없어서 Brave로 열었어요」 안내(Brave 도 없으면 기존 「Brave 앱이 없습니다」 시트), PC·브라우저는 유튜브 새 탭. 되돌림 스위치 YT_MODE('tube'|'brave'). 넷플릭스·웨이브·티빙·디즈니+ 줄·홈 글씨·다른 칸 그대로. 미니뷰 코드·광고 차단 코드는 이 저장소에 없다(패키지 이름만). 자바 허용 목록·매니페스트 선언에 패키지 하나 추가(새 권한 없음) · versionCode 131
  APP_VERSION = 'v9.88';        // v9.88(O-0796): 「PC 상태」 「지금 가장 바쁜 프로그램」 이름 밑에 작은 글씨 설명 — PC 일꾼(v1.2 이상)이 올리는 무슨 작업인지 한 줄(d)·스크립트와 시작 시각(s)·시작한 곳과 메모리(o·c·m)·쉬운 안내(h, 눈에 띄되 겁주지 않는 작은 알림 줄)를 그린다. 값이 없으면 v9.87 과 같은 이름만(옛 일꾼·빈 칸 무해). 맨 위 문장 「가장 큰 몫은 ○○입니다」는 괄호 설명을 떼고 이름을 모르면 그렇게 말한다. 스위치 PC_PROC_DESC_UI. 새 버튼·새 화면·서버·SQL·자바·매니페스트·권한 변경 없음 (배포 전, main 에 올리지 않음)
  APP_VERSION = 'v9.89';        // v9.89(O-0802): 영수증을 보낼 때 위에서 고른 「결제 카드」(운영비 9801 / 연구비 8837)를 PC 로도 함께 보낸다(meta.scan.pick = 'opex'|'research'). 예전에는 이 기기에만 남아 PC 가 장부를 못 정해 자동 등록이 멈췄다. 못 고르면 보내지 않는다(PC 가 먼저 여쭘). 스위치 RECEIPT_PICK_SEND('on'|'off', app.js 한 곳) — 'off' 면 v9.88 과 같다. 새 버튼·새 화면·서버·SQL·자바·매니페스트·권한 변경 없음 · versionCode 133
  APP_VERSION = 'v9.90';        // v9.90(O-0809): 폰에서 채팅·공유함 첨부의 [⬇ 다운로드]가 끝나면, 한글·워드·엑셀·PPT·PDF 같은 문서 파일은 시스템 「열기」(열 수 있는 앱이 없으면 아무 일도 없던 것) 대신 스마트비서 문서 뷰어로 곧바로 연다(이미지·영상·APK·압축 등 문서가 아닌 파일은 예전과 같음, PC판도 예전과 같음). 스위치 DL_OPEN_VIEWER('on'|'off', app.js 한 곳) — 'off' 면 v9.89 와 같다 · versionCode 134
  APP_VERSION = 'v9.91';        // v9.91(O-0810): 수정 요청 화면(markup.js)에서 한 손가락은 표시, 두 손가락은 넘기기와 확대·축소로 바꿈. 위 띠의 [펜|손] 단추를 없애고(예전 방식은 스위치 MARKUP_GESTURE 'off'), 두 손가락을 떼면 문서가 조금 미끄러지는 관성 이동을 더함(스위치 MK_INERTIA 'off'). 일반 뷰어·전체화면·표 보기 손가락 동작과 표시 자료·서버·자바·권한은 그대로. 사용법 7장 문구 정리 · versionCode 135
  APP_VERSION = 'v9.92';        // v9.92(O-0812): 수정 요청 화면(markup.js)에 확대 자물쇠를 더함. 위 띠 [🔒 확대 잠김]이 기본(문서를 열 때마다 잠김 · 폭에 맞춘 크기로 고정 · 두 손가락은 위아래 넘기기만, 벌리기·오므리기는 무시하고 자물쇠가 살짝 흔들림). [🔓 확대 열림]으로 열면 v9.91 처럼 확대·이동 모두 됨, 다시 누르면 폭에 맞춰 잠김. 한 손가락 표시·일반 뷰어·전체화면·표 보기는 그대로. 스위치 MK_ZOOM_LOCK('on'|'off', markup.js 맨 위) — 'off' 면 v9.91 과 같다. 서버·자바·권한 변경 없음 · versionCode 136
  APP_VERSION = 'v9.93';        // v9.93(O-0816): 사진첩 ♥ 앨범에 영상도 같이 — 격자 칸 왼쪽 위 「▶ 길이」 알약, 큰 보기에서 겉그림 + 가운데 ▶ 를 누르면 그때 처음 영상을 받아 재생(자동 재생·자동 내려받기 없음, 소리 켜짐, 재생 중 확대·밀기 끔, 막대로 건너뛰기, 끝나면 겉그림으로 돌아와 다시 보기). 영상은 줄인 사본이며 비공개 보관함 album-video 에서 서버 함수 album-video 가 연동 암호를 확인한 뒤 3시간 유효한 주소를 준다(사진 함수는 그대로). 주소가 묵었거나 도중 오류가 나면 새 주소로 보던 자리부터 이어 재생, 오류는 인터넷·주소 만료·형식 세 가지로 구분. 내려받기는 줄인 사본(mp4)을 사진과 같은 길로 저장하고 원본은 공유함에 있다고 알림. 고치기에서 영상은 분류 ♥ 고정, 휴지통에 「▶ 영상」 표시와 영구 삭제 문구(영상 파일도 지워짐)·순서(영상→겉그림→표). 앱 줄 숫자는 「사진 N장 · 영상 M개」. 새 권한·플러그인·매니페스트 없음. 스위치 ALBUM_VIDEO('on'|'off', app.js 한 곳) — 'off' 면 영상 줄이 어디에도 안 보여 v9.92 와 같다 · versionCode 137 (배포 전, push 안 함)
  APP_VERSION = 'v9.94';        // v9.94(O-0821): 홈 도구 칸 「OTT」와 「S-Office」의 자리를 서로 바꿈 — OTT 는 둘째 칸(회의록 옆), S-Office 는 OTT 가 있던 열두 번째 칸(규정 도우미 옆). 이름·그림·누르면 동작·칸 id 는 그대로, 순서만. 스위치 HOME_OTT_FIRST('on'|'off', app.js 한 곳) — 'off' 면 v9.93 순서 그대로 · versionCode 138
  APP_VERSION = 'v9.95';        // v9.95(O-0823): 문서 뷰어에서 뒤로 가기(폰 뒤로가기·머리줄 [←])·변환 중 「취소하고 나가기」·오류 「확인」을 누르면 「문서 고르기」가 아니라 문서를 눌렀던 화면으로 — 채팅 [문서 보기]·정리본 [문서 보기]/[✏️ 고치기]·폰 [⬇ 다운로드] 뒤 자동 열기는 채팅의 그 자리(보던 말풍선의 화면 위치)로, 공유함 [문서 보기]는 공유함으로. 뷰어 [💬]를 오가도 이어지고, 마지막 탭 ✕ 닫기·회의록 목록/실적/문서 화면에서 연 문서는 예전과 같다. 새 단추·화면 없음. 스위치 DOC_BACK_TO_ORIGIN('on'|'off', app.js) — 'off' 면 v9.94 와 같다 · versionCode 139
  APP_VERSION = 'v9.96';        // v9.96(O-0854): 앱 전반 검토에서 나온 작은 고침 묶음 — 건강 「적어 두었습니다」 잘못 표시·혈당 방식 칩 키움 · 긴 안내 글은 더 오래 · 명함 검색이 끊기면 안내 · 회의록 제목 검색 · 채팅 ＋ 명함 문구 · 글꼴이 첫 화면을 막지 않음 · 폴드 펼침 홈 6칸 · 홈 칸 글씨 11.5px · PC 상태에서 그 자리 연동 암호 창 · 암호 창 설명 문구. 새 단추 없음(검색 칸 1개 제외). 서버·PC 쪽 변경 없음 · versionCode 140
  APP_VERSION = 'v9.99';        // v9.99(O-0854 4차): 명함 등록 자리(홈 스캔 카메라의 「명함」 칸 · 카메라 [사진 불러오기] · 대체 창 「명함」 줄 · ＋ 창은 「사진을 PC로 보내 정리」) · 네이티브 카메라 글 ~습니다 통일 · versionCode 143
  APP_VERSION = 'v10.0';        // v10.0(O-0857): 게임 칸에 「지뢰 피하기」·「카드 정리」(혼자 하는 솔리테어) 추가 — 홈 「게임」 칸 작은 글씨는 「장기·오목 외 2」, 목록 시트에 3줄. 게임 파일은 공개 저장소 main 그대로의 복사본(www/games/minesweeper·solitaire, 인터넷 없이 열림·두던 판 이어짐). 게임이 열어 둔 쪽지(새 판 고르기)는 뒤로 가기가 먼저 닫음(games.js back() 한 줄, 장기·오목 동작 그대로). 서버·SQL·자바·권한 변경 없음 · versionCode 144
  APP_VERSION = 'v10.1';        // v10.1(O-0858): 홈 두 큰 칸 아래 「코드 K」 줄(폰에 설치된 코드 K 앱 열기 · 없으면 Claude Code 연결 안내 · 회의 녹음 중이면 확인 창 · 스위치 CODEK_TILE) — 서버·SQL·권한 변경 없음 · versionCode 145
  APP_VERSION = 'v10.2';        // v10.2(O-0859): 게임 칸에 「벽돌 깨기」(12판·아이템·이어하기) 추가 — 홈 「게임」 칸 작은 글씨 「장기·오목 외 3」, 목록 시트 4줄. 게임 파일은 공개 저장소 main 그대로의 복사본(www/games/brickbreaker, 인터넷 없이 열림). 서버·SQL·자바·권한 변경 없음 · versionCode 146
  APP_VERSION = 'v10.3';        // v10.3(O-0861): S-Office 편집 보강 1판(한글·PDF) — 한글: 표 만들기·줄 넣기·줄/칸 지우기·그림 넣기·글자 색·새 한글 문서·저장 때 「한컴에서 확인」 안내 / PDF: 쪽 정리(순서·삭제·회전)·합치기·나누기·양식 칸 채우기(전자서명 PDF는 막음) / 공통: 머리줄 「수정 요청」·저장 이름 `_수정(n)` 규칙·Ctrl+S·문서 뷰어 첫 화면 「＋ 새 문서」·스캔 완료 화면 「쪽 더 정리하기」. 스위치 SO_EDIT_PLUS(전체)·SO_HWP_TOOLS·SO_PDF_PAGES·SO_NEW_DOC(so-core.js) — 서버·SQL·권한·자바 변경 없음
  APP_VERSION = 'v10.4';        // v10.4(O-0861): S-Office 편집 보강 2판(엑셀) — 줄·칸 넣고 빼기(끝은 늘, 중간은 안전 검사 통과 때만) · 칸 서식(굵게·글자색·배경색·정렬·숫자 모양·테두리) · 칸 합치기 · 줄 높이·칸 너비 · 시트 추가·이름·삭제·순서 · 정렬 · 채우기 · 찾아 바꾸기 · ∑ 합계 · 합계 바로 보이기(자체 계산기, 파일을 열 때 저장된 값과 모두 맞을 때만 켬) · 「＋ 새 문서」에 엑셀 칩 · 스위치 SO_XLSX_TOOLS — 서버·SQL·자바·권한 변경 없음 · versionCode 148
  APP_VERSION = 'v10.5';        // v10.5(O-0861): S-Office 편집 보강 3판(PPT) — 슬라이드 추가·복제·삭제·순서·숨기기 · 글 상자·도형·선·화살표·그림·표 넣기, 끌어 옮기고 크기 조절 · 글자 서식·색·글머리표 · 표 줄·칸 · 발표자 노트 · 슬라이드 쇼(전체 화면) · 「＋ 새 문서」에 PPT 칩 · 스위치 SO_PPTX_TOOLS — 서버·SQL·자바·권한 변경 없음 · versionCode 149
  APP_VERSION = 'v10.6';        // v10.6(O-0861): S-Office 편집 보강 4판(워드) — 문단 넣기·지우기·옮기기 · 제목 스타일 · 글자·문단 서식 · 글머리표·번호 목록 · 표(넣기·줄 칸 추가 삭제·칸 합치기) · 그림 · 쪽 나누기 · 머리글·바닥글·쪽 번호 · 찾아 바꾸기 · 링크 글자·그림 옆 글자 고치기 · 「＋ 새 문서」에 워드 칩 · 스위치 SO_DOCX_TOOLS — 서버·SQL·자바·권한 변경 없음 · versionCode 150
  APP_VERSION = 'v10.9';        // v10.9(O-0861): S-Office 차트 만들기·고치기(엑셀·PPT·워드, 진짜 차트 + 폰 화면 자체 미리 그림). v10.7(O-0861): S-Office 편집 보강 5판 — PPT 화면 순서 = 파일 순서(복제·순서 바꾸기 뒤 어긋남 수정) · 안내 띠(본문·도구줄을 안 가림) · 서식 시트 열어 둔 채 이어서 적용 · 쉬운 도형 이름·조사·실패 안내 · 엑셀 필터 ▽ 표시·조건 필터 · 글자 일부만 서식(PPT·워드) · 복사·붙여넣기(PPT 개체·워드 문단·표·엑셀 칸) · PPT 글꼴·맞춤·테두리·표 칸 합치기 · 워드 표 서식 — 서버·SQL·자바·권한 변경 없음 · versionCode 151
  APP_VERSION = 'v10.11';        // v10.11: S-Office 엑셀 화면을 PC 엑셀에 가깝게 — 글꼴 이름 따옴표 때문에 굵게·글자색·가운데 맞춤·테두리가 통째로 사라지던 문제 고침, 선 굵기·색, 세로 맞춤, 테마색, 글자 넘침, 틀 고정 첫 줄·칸. 스위치 SO_XLSX_FIDELITY(so-core.js, off=v10.10 그리기) — 서버·SQL·권한·자바 변경 없음 · versionCode 155
  APP_VERSION = 'v10.12';        // v10.12: 영수증 보내기 전 선택 칸 라벨을 「운영비」「과제비(연구비)」로(카드번호 문구 제거, 옛 저장값 9801/8837 자동 이관), 카드 끝자리 불일치 경고 삭제. 전송값 meta.scan.pick 그대로. 서버·SQL·권한 변경 없음
  APP_VERSION = 'v10.14';       // v10.14(O-0890): 게임 칸에 「세균 방어전」(타워 디펜스 — 배양접시로 몰려오는 세균을 막는 게임) 추가 — 홈 「게임」 칸 작은 글씨 「장기·오목 외 4」, 목록 시트 5줄. 게임 파일은 공개 저장소 main 그대로의 복사본(www/games/towerdefense, 인터넷 없이 열림). 서버·SQL·자바·권한 변경 없음 · versionCode 158
  APP_VERSION = 'v10.15';       // v10.15(O-0900): 「승진」 항목을 열면 붙어 있는 증빙 PDF 열기·내려받기(스위치 PROMO_FILES, 서버 함수 promo-file·저장소 promo-files — 서버 준비됨). 점수 계산 변경 없음.
  APP_VERSION = 'v10.16';       // v10.16(O-0904 후속): 「승진」 점수판에서 앞날을 추정하는 점수(임기 끝까지·신청 마감까지 예상, 예전 앱과의 비교 줄, 「아직 안 온 N개월」 설명, 엑셀의 같은 열)를 보이지 않게 함(스위치 PROMO_FORECAST_ON = 'off'). 오늘 기준 점수·부문 합계·합격선 비교는 그대로, 계산 파일 변경 없음.
  APP_VERSION = 'v10.17';       // v10.17(급여 탭): 「성과」 알약을 「실적 | 승진 | 급여」로 — 급여 화면(월별·연도별 지급총액·공제·차인지급액 표와 그래프, 금액 가리기)을 더함. 스위치 PAY_TAB. 금액은 서버 비공개 표(pay_slips)에만 있고 폰에는 저장하지 않는다. 승진·실적 화면·계산 변경 없음.
  APP_VERSION = 'v10.18';       // v10.18(승진 화면 정리 1단계): 승진 점수판에서 실적 탭 연결을 끔 — 스위치 PROMO_LINK='off'(연결 제안·연결 상자·「실적 탭 연결」 표시·실적 목록 읽기·엑셀의 연결 열이 모두 사라짐, 점수 계산·서버·데이터·ach_id 칸은 그대로, 'on' 으로 되돌리면 v10.17 과 같음) · versionCode 162
  APP_VERSION = 'v10.19';       // v10.19(승진 화면 개편 2단계): 「승진」 화면을 「한눈 요약 + 부문 접이식」으로 — 맨 위 점수 한 카드·확인할 것 한 줄·부문 접이식(처음 모두 접힘, 부문 색)·상태 아이콘·걸러 보기(확인 전·제외·중복 의심)·승진 일정 표·도구 묶음. 스위치 PROMO_UX_V2='off' 면 v10.17 모양 그대로, 점수 계산·서버·데이터 변경 없음 · versionCode 163
  APP_VERSION = 'v10.20';       // v10.20(O-0906): 게임 「세균 방어전」을 2탄·3탄 확장판으로 교체 — 공개 저장소 towerdefense main 0a62ff5 파일 그대로(판 고르기·별·이어하기, 뒤로가기는 __gameBack). 게임 칸 소개 한 줄 갱신. 서버·SQL·자바·권한 변경 없음 · versionCode 164
  APP_VERSION = 'v10.21';       // v10.21(O-0909): 게임 「벽돌 깨기」 13~24판 추가(불꽃 벽돌·옆으로 밀리는 줄·13판부터 새로) — 기존 12판·저장 그대로. 게임 칸 소개 갱신. 서버·SQL·자바·권한 변경 없음 · versionCode 165
  APP_VERSION = 'v10.22';       // v10.22(O-0917): 게임 칸에 보드게임 5종(리버시·사목 잇기·체스·윷놀이·캠퍼스 한 바퀴) 추가 + 기존 5종 보완판 교체(장기·오목·지뢰·카드 정리·벽돌 깨기·세균 방어전 — 전적·뒤로가기 확인창 통일 등). 게임 파일은 각 공개 저장소 main 그대로. 서버·SQL·자바·권한 변경 없음 · versionCode 166
  APP_VERSION = 'v10.23'; // O-0919 벽돌 깨기 36판·세균 방어전 5탄
  APP_VERSION = 'v10.24';       // v10.24(O-0929): PC 화면 맞춤(B안) — 폭 1024px 이상·마우스 화면에서만 홈 1120px·하위 화면 860px·시트는 가운데 창·말풍선 줄 길이 상한(css/pc-layout.css 한 파일). 폰·폴드·태블릿은 변화 0. 스위치 PC_LAYOUT='off'(=<html data-pc="off">) 면 v10.23 과 같음. 서버·SQL·자바·권한 변경 없음 · versionCode 168
  APP_VERSION = 'v10.25';       // v10.25(O-0931): 게임 칸에 「눈밭 캠프」(눈보라 서바이벌 · 1막·2막) 추가 — 앱 안 복사본 games/snowcamp(출처 로컬 snowcamp 3f4d736). 게임 코드·서버·SQL·자바·권한 변경 없음 · versionCode 169
  APP_VERSION = 'v10.26';       // v10.26(O-0939): 게임 「눈밭 캠프」를 9판(3막 노을벌 목장 추가)으로 교체 — 앱 안 복사본 games/snowcamp(출처 로컬 snowcamp 3d22f67), 게임 목록 설명 정정(벽돌 깨기 36판·세균 방어전 5탄). 게임 코드·서버·SQL·자바·권한 변경 없음
  APP_VERSION = 'v10.28';       // v10.28(O-0954): 「만화」에 웹툰 찾기·담기 — 서재에 PC 만화와 웹툰을 한 목록으로(웹툰 표시·완결 표시), + 칸에서 찾기(검색 + 인기) → 표지 시트 → 서재에 담기, 길게 눌러 빼기, 회차 목록(새 화·자물쇠), 볼 수 없는 화 안내 시트, 웹툰은 세로 이어 읽기가 기본. 스위치 MANGA_WEB, versionCode 172. 서버는 manga_* 새 요청 종류 4개뿐, 새 권한·새 네이티브 코드 없음
  APP_VERSION = 'v10.29';       // v10.29(O-0965): 홈 「규정 도우미」 칸을 「업무 앱」 화면 맨 앞 카드로 옮김(홈 12칸·스위치 REG_IN_HUB) + (O-0963): OTT 시트 맨 끝에 「바로뷰」 줄(작은 글씨 「저장한 주소 · 전체화면」) — 누르면 폰의 별개 앱 바로뷰의 첫 화면(없으면 「바로뷰가 설치되어 있지 않습니다」 안내 시트, 스토어 없음). 스위치 BAROVIEW_TAB · 새 권한 없음 · versionCode 173
  APP_VERSION = 'v10.30';       // v10.30(O-0961·O-0960): 「만화」 — 서재 | 웹툰 탭, 웹툰 요일별·완결 전체 목록(표지 격자 3열·크게 보기 2열에서 작가 줄, 인기·업데이트·별점), 표지를 누르면 서재에 담지 않고 바로 읽기, 회차 1화부터/최신 화부터 정렬(작품별 기억), PC 만화도 서재에서 빼기(PC 보관 폴더로 옮김). 스위치 MANGA_BROWSE, versionCode 174. 서버는 manga_* 새 요청 종류 4개뿐, 새 권한·새 네이티브 코드 없음
  APP_VERSION = 'v10.31';       // v10.31(O-0967): 「만화」 — 웹툰 탭 위에 「플랫폼」 한 줄(칩 줄 + 전체 N곳)과 전체 플랫폼 시트(그룹·이름 찾기·★ 자주 보는 곳·▲▼·숨기기). 정식 플랫폼을 전부 목록에 보이게 하고, 앱에서 읽을 수 있는 곳(지금은 네이버웹툰, 시험을 통과한 곳은 PC가 알려 주는 대로 늘어남)은 인기·최신·검색·열기·읽기·담기, 나머지는 「확인 중」 또는 「정식 사이트 열기」. 스위치 MANGA_PLATFORMS · versionCode 175
  APP_VERSION = 'v10.32';       // v10.32(O-0980): 「만화」 읽기 화면에 「편하게 보기」 — 저절로 내리기(속도 5단계) · 화면을 톡 눌러 한 화면씩 · 음량 버튼으로 넘기기 · 읽는 동안 화면 켜 두기 · 다 읽으면 다음 화로 이어서(5초·연속 3화). 스위치 MANGA_EASY. 안드로이드 쪽에 음량 키 가로채기(KBridge.setVolumeKeys)가 들어가 새 APK 설치 필요, 새 권한 없음, 서버·PC 중계 변경 없음 · versionCode 176
  APP_VERSION = 'v10.40';       // v10.40(O-0990): 케이 옷 4벌(보우 블라우스 · 샴페인 새틴 블라우스 · 플로럴 원피스 · 네이비 정장) 새 그림 — 표정 5 · 작은 얼굴 · 큰 미소가 새 그림으로 바뀌고, 플로럴 원피스 · 네이비 정장은 옷장 사진 · 전신도 바뀐다(앱 안 파일 교체). 화면 · 동작 · 문구 변경 없음 · versionCode 184
  APP_VERSION = 'v10.41';       // v10.41(O-1013): 케이 기본 옷(버건디 정장)을 다른 옷들처럼 — 새 그림 13장(표정 5 · 작은 얼굴 · 큰 미소 · 옷장 사진 · 전신 · 자세 7, 앱 안 파일 교체)과 새 인사 영상 2편(손 흔들기 · 손 하트). 옛 평소 · 말하기 영상은 빼고 정지 사진으로 보인다. 화면 · 동작 · 문구 변경 없음
  APP_VERSION = 'v10.42';       // v10.42(O-1017): 케이 옷 7벌(더스티 핑크 보우 블라우스 · 오프숄더 니트 · 레드 이브닝 · 플로럴 원피스 · 실버 홀터 · 에메랄드 원숄더 · 사파이어 만다린)을 몸 굴곡이 드러나는 새 그림으로 — 표정 5 · 작은 얼굴 · 큰 미소 · 옷장 사진 · 전신(앱 안 파일 교체, 이름 · 크기 그대로). 자세 7 · 고화질은 서버 묶음으로 따로 바뀐다. 인사 영상 · 화면 · 동작 · 문구 변경 없음 · versionCode 186
  APP_VERSION = 'v10.43';       // v10.43(O-1037): 케이 옷 4벌(샴페인 새틴 블라우스 · 블랙 슬림 원피스 · 퍼플 벨벳 드레스 · 로즈골드 시퀸 드레스)을 몸 굴곡이 드러나는 새 그림으로 — 표정 5 · 작은 얼굴 · 큰 미소 · 옷장 사진 · 전신(앱 안 파일 교체, 이름 · 크기 그대로). 자세 7 · 고화질은 서버 묶음으로 따로 바뀐다. 인사 영상 · 화면 · 동작 · 문구 변경 없음 · versionCode 187
  APP_VERSION = 'v10.44';       // v10.44(O-1045): 케이 옷장 정리 — 옷 50벌을 6묶음(정장·오피스 · 원피스 · 이브닝·파티 · 미니 원피스 · 캐주얼 · 유니폼·코스튬)으로 다시 묶고 비슷한 옷끼리 이어지게 순서를 정함 · 이름 3벌(오프숄더 니트와 스커트 · 그레이 오프숄더 니트 원피스 · 블랙 터틀넥 니트 원피스) · 묶음 표는 js/k-character.js 의 KW_LAYOUT(on:false 면 v10.43 과 같음) · 그림 · 서버 변경 없음 · versionCode 188
  APP_VERSION = 'v10.45';       // v10.45(O-1038·O-1043): 케이 옷 8벌(버건디 정장 · 네이비 정장 · 샴페인 새틴 블라우스 · 오프숄더 니트와 스커트 · 레드 이브닝 · 실버 홀터 · 에메랄드 원숄더 · 사파이어 만다린)을 몸 굴곡이 드러나는 새 그림으로 — 표정 5 · 작은 얼굴 · 큰 미소 · 옷장 사진 · 전신(앱 안 파일 교체, 이름 · 크기 그대로), 버건디 정장은 자세 7도. 자세 7 · 고화질은 서버 묶음으로 따로 바뀐다 · versionCode 189
  APP_VERSION = 'v10.46';       // v10.46(O-1048): 케이 전신 사진 크기·위치 맞추기 — 레드 이브닝 · 실버 홀터 전신을 다른 옷과 같은 높이로 내림(앱 안 파일 교체, 이름 · 크기 그대로), 실버 홀터 전신 좌우 가장자리 검은 세로줄 제거. 화면 · 동작 · 문구 변경 없음 · versionCode 190
  APP_VERSION = 'v10.47';       // v10.47(O-1048): 케이 옷 4벌(네이비 정장·샴페인 새틴 블라우스·사파이어 차이나 칼라 드레스의 앱 안 파일 교체, 네이비 랩 원피스는 서버 묶음)을 새로 그린 그림으로 교체(이름 · 크기 그대로). 화면 · 동작 · 문구 변경 없음 · versionCode 191
  APP_VERSION = 'v10.50';       // v10.50(O-1059): 신상 10벌을 케이 옷장에 더해 60벌(정장·오피스 11 · 원피스 10 · 이브닝·파티 8 · 미니 원피스 13 · 캐주얼 7 · 유니폼·코스튬 11, 옷 목록은 서버에서 받는다) · 꽃무늬 원피스와 와인 새틴 슬립 원피스 인사 영상 교체 · 「▶ 전체보기」 60편 · versionCode 194 | v10.49(O-1057): 인사 영상을 새 몸으로 다시 만든 27벌에 맞춰 「전체보기」 자르기 표(GREET_TRIM)와 버건디 인사 영상(앱 안 파일)을 새 값으로 바꿈 | v10.48(O-1050): 케이 꾸미기 옷장 머리줄에 「▶ 전체보기」 — 옷 전부를 옷장 순서대로 옷마다 손 하트 인사 영상 한 편씩 이어서 본다(총 50편 · 앞뒤 정지 구간을 자르고 영상을 겹쳐 끊김 없이 · 묶음 건너뛰기 칩 · 와이파이가 아니면 받을 데이터 양을 먼저 묻는다 · 움직임 줄이기면 전신 그림 3초씩). 스위치 KFS_REEL · versionCode 192
  APP_VERSION = 'v10.52';       // v10.52(O-1078): 회의 녹음 일시정지 · 이어서 녹음 — 녹음 화면에 [일시정지] 구슬이 생기고(마이크가 꺼지고 그때까지가 파일로 저장된다), [이어서 녹음]으로 같은 회의를 이어 녹음하면 [녹음 끝]에서 한 파일 · 한 회의록으로 이어진다(재인코딩 없음). [녹음 끝]은 끝내기 전에 한 번 묻는다(10초 미만은 묻지 않음). 녹음 중 · 일시정지 중에도 회의자료를 붙이고, 일시정지 10 · 30 · 120분 뒤 조용한 알림. 스위치 REC_PAUSE · REC_ATTACH_LIVE('off' 면 v10.51 화면). 서버 · PC 변경 없음 · 새 권한 없음
  APP_VERSION = 'v10.55';       // v10.55(O-1096 배포 2): 겉모습 「케이의 방」·「화보」 추가(꾸미기 > 겉모습, 두 겉모습은 어두운 화면 설정이어도 밝게 보임 · 저장된 낮밤 값은 그대로 · 스위치 SKIN_A·SKIN_C) · 오늘의 옷 겉모습의 흰·검정 옷 색과 몇 가지 다듬기 · 서버·SQL 변경 없음 · versionCode 199
  APP_VERSION = 'v10.58';       // v10.58(O-1181): 겉모습 고르기에 「기본 · 케이 없음」 추가 — 홈 맨 위 케이가 없는 원래 홈(인사 글만)을 고를 수 있고, 홈 맨 위에 케이가 서 있는 지금 홈은 「기본」이라는 이름으로 그대로. 서버 변경 없음 · versionCode 202
  APP_VERSION = 'v10.61';       // v10.61(O-1210): 「▶ 전체보기」 손 하트 영상 자르기 값 11벌을 지금 서버 영상으로 다시 재어 고침 · 서버 영상 목록을 새로 못 받으면 말없이 옛 영상이 나오던 것을 한 줄로 알림(스위치 KFS_STALE_TELL) · 열 때 목록 다시 받기 · versionCode 205 | v10.60(O-1167 이어서): 「▶ 전체보기」에 새 옷 12벌(검은 튜브탑 데님 · 에메랄드 새틴 슬릿 가운 · 네이비 팬츠수트 · 아이보리 니트 주름치마 · 흰 셔츠 검정 펜슬 · 노란 레인코트 · 흰 패딩 빨간 목도리 · 빨간 랩 원피스 · 회색 후드 조거 · 검정 터틀넥 체크치마 · 꽃무늬 선드레스 밀짚모자 · 네이비 새틴 잠옷) 손 하트 영상의 자르기 값을 새로 재어 넣음(GREET_TRIM, 기존 60벌 값은 그대로) · versionCode 204 | v10.59(O-1162): 케이 옷 새 그림 반영 — 옷 10벌의 다듬은 그림 29장 교체(전신·썸네일·표정·자세). 서버 변경은 같은 날 따로 · versionCode 203
  APP_VERSION = 'v10.62';       // v10.62(O-1119): 「자비스」 방 — 채팅 머리줄 이름(케이 ▾)을 눌러 상대를 「자비스」로 바꾸면, 클로드를 거치지 않고 이 컴퓨터의 자체 AI 자비스와 글로 대화한다(빠름·깊게). 대화 기록은 이 폰 안에만(서버는 답을 받으면 줄을 지움). 새 파일 js/jarvis-chat.js·css/jarvis-chat.css, 스위치 JARVIS_CHAT(app.js, 기본 on; off 면 v10.61 과 똑같다 — 채팅 머리줄의 ▾도 없다). 새 권한 0 · 새 알림 0.
  APP_VERSION = 'v10.63';       // v10.63(O-1261): 케이 옷 2벌(더스티 핑크 보우 블라우스 · 샴페인 새틴 블라우스)의 얼굴이 인사 영상(손 흔들기 · 손 하트)과 같아지도록 전신 · 옷장 사진을 새 그림으로 바꿈(앱 안 파일 교체) + 「▶ 전체보기」 손 하트 영상 자르기 값 2벌 다시 잼. 화면 · 동작 · 문구 변경 없음 · versionCode 207
  APP_VERSION = 'v10.64';       // v10.64(O-1276): 큰 파일은 구글 드라이브로 — 공유함에 40MB 넘는 파일을 올리면 이어올리기(16MB 조각·끊겨도 받은 곳부터·앱을 다시 켜도 이어서)로 드라이브에 보내고, 서버가 꽉 차 PC가 「돌리기 신호」를 켜면 작은 파일도 드라이브로(스위치 DRIVE_BIG_ON, office-bridge.js). 서버 함수·열쇠가 준비되지 않았거나 드라이브가 이상하면 예전 길(서버 저장소) 그대로 · versionCode 208
  APP_VERSION = 'v10.65';       // v10.65(O-1282): 「자비스」 방에서 말로 대화하기 — 입력 줄의 🎙을 누르면 폰이 말을 글로 바꿔(소리는 어디로도 올라가지 않음) 자비스에게 보내고, 자비스가 문장마다 목소리로 답한다 · 자비스 목소리 4종(여자8·여자7·남자2·남자4) 고르기 · 스위치 JARVIS_VOICE(js/jarvis-voice.js). 그 밖은 v10.64 와 같다
  APP_VERSION = 'v10.66';       // v10.66(O-1284 · O-1291): 「자비스」 방 — ① 그림·영상 만들기를 켬(스위치 JARVIS_GEN: [🎨 만들기]로 주문서 → 1호관·2호관 고르기 → 만들기, 컴퓨터가 안 켜져 있으면 단추가 안 보임) ② 이어 보내기: 자비스가 답하는 중에도 글·말을 보낼 수 있다(폰이 줄 최대 5개에 세워 두었다가 앞 답이 끝나면 곧바로 보냄, 앞 질문이 실패하면 멈추고 물어봄, 줄에서 고치기·지우기 · 멈추는 단추는 다음 판 · 스위치 JARVIS_QUEUE) ③ 말 보정: 말로 한 말을 정해 둔 낱말표(js/jarvis-fix.js)로 고쳐 보내고 고친 곳을 보낸 말풍선 아래에 알림, 인식기에 낱말 힌트 전달(안드로이드 13+) · 자비스 AI로 고치기는 다음 판 · 스위치 JARVIS_FIX ④ 방 안 상대 바꾸기(▾) 걷기 스위치 JARVIS_ROOM_SWITCH(기본 on — 홈 입구가 켜지면 입구 쪽 HOME_JARVIS_ENTRY 가 ▾를 가린다). 그 밖은 v10.65 와 같다 · versionCode 210
  APP_VERSION = 'v10.78';       // v10.78(O-1330): 자비스 방 쓰기 편하게 — ① 모델 고르기(빠름|깊게)를 위 띠에서 입력 줄 바로 위로 옮겨 대화를 내려도 늘 보이게(옆에 고른 모델 설명·바꾸는 데 걸리는 시간·답하는 중이면 이유), 입력 바가 열리면 안내 글에 지금 모델 표시 ② 준비된 평소 상태에서는 위 띠를 접어 대화 칸을 넓힘 ③ 위로 올려 읽으면 [맨 아래로] 단추 ④ 답 아래 [복사] ⑤ 답이 오래 걸리면 [기다리기 그만두기] ⑥ 컴퓨터 연결이 끊겼을 때 안내 문구 ⑦ 누르는 칸 40px 이상 · 스위치 JARVIS_UX · 새 권한·서버 변경 0 · versionCode 222  /* 이전 판 설명: */ // v10.76:       // v10.76(O-1322 후속): ① 자비스 방에 문서 올리기 — 입력 줄 [＋]로 워드·엑셀·PPT·한글·PDF 를 3개(각 40MB)까지 붙이면 고르는 즉시 이름·종류·크기를 보여 주고, 보내면 컴퓨터의 자비스가 읽거나 사본으로 고쳐 답 아래 [받기]로 돌려준다(이어서 말하면 같은 문서로 계속, [끝내기]) · 스위치 JARVIS_ATTACH(컴퓨터 쪽 문서 작업이 켜진 뒤에만 쓸 수 있다) ② 좁은 폰 화면 — 자비스 방 위쪽(모델 고르기·상태·안내)을 한 줄로 줄이고(눌러서 펼침) 대화를 내려 읽으면 접는다, 글을 쓰려고 입력 바가 열리면 위쪽 띠를 숨기고 가장 최근 대화가 덮이지 않게 맨 아래로, 키보드가 화면 위에 겹치는 기기에서 입력 줄을 키보드 위로 · 크레딧 방의 위 띠도 내려 읽을 땐 접음 · 스위치 ROOM_FIT · 새 권한·서버 변경 0 · versionCode 220
  APP_VERSION = 'v10.79';       // v10.79(O-1331): 자비스 방 올리기 형식 확대 — ① 사진·그림(png·jpg·jpeg·webp·gif·bmp·heic·tiff)을 올리면 폰이 긴 변 2048px 로 줄여(HEIC 는 폰이 열 수 있으면 JPEG, 아니면 컴퓨터가 변환) 보내고 칩에 미리보기·이름·종류·크기·줄인 크기를 보여 줌 ② 워드·엑셀·PPT·한글·PDF 에 더해 옛 오피스(doc·xls·ppt)·오픈 문서·글/표 파일(txt·md·csv·json·xml·html·rtf 등)·zip(안의 허용 파일만) ③ 한 번에 5개·파일마다 40MB·합계 80MB ④ 컴퓨터(PC판)는 파일 고르기 창·끌어다 놓기·Ctrl+V 붙여넣기, 폰은 사진 단추(카메라·갤러리) ⑤ 실행 파일(exe·bat·ps1 등)은 올려도 읽지 않고 거절 · 스위치 JARVIS_UPFMT · 새 권한·서버 변경 0 · versionCode 223  /* 이전 판 설명: */
  APP_VERSION = 'v10.80';       // v10.80(O-1298): 케이 옷 72벌 추가 자세 16장 — ① 꾸미기 > 옷장 > 사진 보기의 영상 칸 뒤에 새 자세 16칸을 이어 붙임(숙여 인사 · 가슴 사과 … 끄덕미소, 작은 판 → 누르면 칸 판) ② 음성 대화에서 케이가 말하기를 시작할 때마다 22 · 23번 자세를 번갈아(말하는 세로 영상이 없는 옷·움직임 끔일 때 · 아직 못 받았으면 지금처럼 안내 손짓 그림) · 그림은 서버가 아닌 구글 드라이브에서 필요할 때 받아 기기에 보관 · 스위치 GAL_POSE16 · CALL_POSE16 · 새 권한·서버 함수 변경 0 · versionCode 224
  APP_VERSION = 'v10.81';       // v10.81(O-1331): 리저브 방 올리기·받기 형식 확대 — 올리기 고르기 창을 모든 파일로 열고, PC 리저브가 읽는 형식(한글·구형 오피스·오픈 문서·rtf·html·zip·log·xml·yaml·bmp 등)은 올릴 수 있게 · 받기 카드 최대 5개·형식 배지 추가 · 새 권한·서버 변경 0 · versionCode 225
  APP_VERSION = 'v10.82';       // v10.82(O-1335): 리저브 방 「깊게」 단추(그 질문 하나만 더 오래 생각 · 예상 비용 표시) · 새 권한·서버 함수 변경 0 · versionCode 226
  APP_VERSION = 'v10.83';       // v10.83(O-1340): PC 브라우저에서 홈에서 들어가는 화면(채팅 3종·공유함·회의록·건강·성과·사진첩·업무 앱 등)의 폭 고정을 풀고 창 크기에 맞춤(css/pc-layout.css). 폰·APK 변화 0. 스위치 PC_WIDE='off' · versionCode 227
  APP_VERSION = 'v10.84';       // v10.84: 자비스 방 더 쉽게 — ① 파일을 붙이면 종류별 할 일 단추(누르면 바로 보냄, [취소]로 멈춤) ② 빈 대화에 시작 단추(시험 문제·메일 초안·인사말) ③ 이어 하기 띠에 파일 이름, 30분 안 쓰면 끝(알림+[다시 이어서]) ④ 새 대화·만들기를 모델 줄로, 입력칸 넓힘, 대화 길이 줄은 길 때만 ⑤ [받기]는 앱 문서 뷰어로. 스위치 JARVIS_EASY · 새 권한·서버·PC 변경 0 · versionCode 228
  APP_VERSION = 'v10.85';       // v10.85(O-1335): 리저브 첨부를 구글 드라이브(비공개)로 올림(안 되면 예전 서버 길) · 첨부 상한 안내 1개 200MB / 합계 400MB · 안내 문구 정리 · 서버 함수 변경 0 · versionCode 229
  APP_VERSION = 'v10.86';       // v10.86(O-1353): 자비스 대화를 1호관에 보관해 폰·컴퓨터가 같이 봄([지난 대화]·새 대화는 지우지 않고 넘김) · 컴퓨터 화면 [끄기] · ?open=jarvis 로 바로 열기 · 긴 글 10,500자. 스위치 JARVIS_SYNC · JARVIS_DEEPLINK
  APP_VERSION = 'v10.87';       // v10.87(O-1351): 리저브 「PC·홈페이지」 — 1랩·자비스 상태와 멈춤, 학과 홈페이지 고친 것 확인 카드(전후 그림)·올려·되돌리기 · versionCode 231
  APP_VERSION = 'v10.88';       // v10.88(O-1353): 자비스 — 지난 파일 [다시 받기] · 폰 [공유]로 자비스에 붙이기 · 방에 들어오면 미리 깨우기 · 컴퓨터에서 답 읽어 주기와 말로 대화(받아쓰기는 그 컴퓨터 안에서만) · versionCode 232
  APP_VERSION = 'v10.89';       // v10.89(O-1358): 리저브 대화를 1호관에 보관해 폰·컴퓨터 화면·PC 창이 같이 봄([지난 대화]·새 대화는 지우지 않고 넘김) · ?open=reserve 로 바로 열기 · 컴퓨터가 꺼져 있거나 옛 판이면 이 기기 대화만. 스위치 CREDIT_SYNC · CREDIT_DEEPLINK · versionCode 233
  APP_VERSION = 'v10.90';       // v10.90(O-1360): 자비스 방에서 파일을 붙여 보낼 때 말풍선이 위에 떴다가 중간으로 튀던 것 수리(파일 전송 때는 입력 바를 바로 내림, 숨긴 입력 줄이 여백에 겹치던 것 제거)
  APP_VERSION = 'v10.93';       // v10.93(O-1368): 「코덱스」 방(1호관 PC의 Codex에게 일 시키기) + 홈 맨 위를 녹음·K / 자비스·코덱스 2×2 로 · 스위치 CODEX_ENTRY · versionCode 237
  APP_VERSION = 'v10.94';       // v10.94(O-1368): 홈 단추를 [녹음 | K | 자비스 | 코덱스] 한 줄 네 칸으로(2×2 는 첫 화면에서 아랫줄이 잘림) · 코덱스 방 「새 대화」 · versionCode 238
  APP_VERSION = 'v10.95';       // v10.95(O-1369): 화면 표기 코덱스 → Codex · Codex 방 파일 올리기(사진·문서·글·코드, 5개·40MB)와 만든 파일 받기(7일).
  APP_VERSION = 'v10.96';       // v10.96(O-1367): 자비스 방에 녹음 파일 올리기(30MB 조각·200MB까지) · 그림·영상을 만드는 중에도 말 보내기 — PC 응답기 feat rec·talk 일 때만 · versionCode 240
  APP_VERSION = 'v10.97';       // v10.97(O-1368): Codex 방에 모델·노력 고르기(1호관 PC 계정에서 되는 목록만 · 「기본」 = PC Codex 앱 설정 · 고른 값 기억 · 답 아래에 실제 적용값).
  APP_VERSION = 'v10.99';       // O-1370 자비스 방 채팅 기본 기능(크게 보기·저장·공유·답장·찾기) · versionCode 243
  APP_VERSION = 'v11.00';       // v11.00(O-1368): Codex 방 파일 상한 200MB(파일당·합계) · APK 주고받기 허용(받으면 설치 화면, 설치는 대표님이 누름).
  APP_VERSION = 'v11.01';       // v11.01(O-1368): Codex 방 올리기·받기 파일당·합계 2GB — 큰 파일은 30MB 조각, 폰 입력 바도 조각 읽기.
  APP_VERSION = 'v11.03';       // v11.03: Codex 방 답·파일 도착 알림을 누르면 Codex 방이 열림 · versionCode 247
  APP_VERSION = 'v11.04';       // v11.04: 홈의 Codex 안 읽은 수 배지·미리보기(케이 방식), 방을 열면 읽음 · versionCode 248
  APP_VERSION = 'v11.06';       // v11.06(O-1422): 자비스 캐릭터 — 자비스 방 뒤 배경에 3D 캐릭터가 서서 상태(쉬는 중·생각·쓰는 중·만드는 중·듣기·말하기·오류 등)에 따라 자세가 바뀌고, 말풍선 아바타와 홈 입구가 얼굴 그림으로 · 자비스 방 ⋯ 메뉴 「자비스 캐릭터」(자동·고정·끔) · 스위치 JARVIS_MASCOT · 이미지는 앱 안(서버·권한·PC 변경 0) · versionCode 250
  APP_VERSION = 'v11.08';       // v11.08(O-1423): 홈 「K」 칸 아이콘을 지금 입은 옷의 얼굴(배경을 뺀 그림, 틀·흐림 없이 자비스 칸처럼) — 스위치 K_AVATAR_TILE(꺼짐 = v11.06 과 같다). 그 밖은 v11.06 과 같다 · versionCode 252
  APP_VERSION = 'v11.09';       // v11.09(O-1425): ① 홈 「K」 칸 얼굴(배경 뺀 그림)이 옷 72벌 전부에서 나온다(www/assets/k-cut 72장) ② 「오늘의 옷」 자동 후보를 39벌 → 71벌(+12/25 산타걸)로 넓힘 — 스위치 K_AUTO72·AUTO72_COSTUME(k-outfit-auto.js, 꺼짐 = v11.08 의 39벌과 똑같다) · 서버·권한 변경 0 · versionCode 253
  APP_VERSION = 'v11.10';       // v11.10(O-1425 방침 변경): 오늘의 옷을 날씨·일정·요일 없이 72벌에서 날마다 랜덤(날짜만으로 정해 폰·PC가 같은 옷, 전날·최근 10일 안 겹침, 12/25 산타걸 고정) — 스위치 K_AUTO_RANDOM·K_XMAS_FIXED(k-outfit-auto.js, 꺼짐 = v11.09 의 규칙 방식) · 얼굴 누끼 72벌은 그대로 · 서버·권한 변경 0 · versionCode 254
  APP_VERSION = 'v11.12';       // v11.12(O-1429): 자비스 방 빠름/깊게 고르는 단추 숨김(스위치 MODEL_PICK, jarvis-chat.js). v11.11(O-1427): 홈 「K」·「자비스」 칸 글자를 없애고 그림을 1.5배(69px)로 키워 같은 크기로 — K 누끼 72장 240px 로 다시 뽑음 · 스위치 K_AVATAR_BIG(꺼짐 = v11.10 모양) · versionCode 255
  APP_VERSION = 'v11.13';       // v11.13(O-1502): 「업무 앱」에서 「유전자분석 실습」·「PBL」 카드를 뺌(스위치 HUB_LABS, hub-apps.js). 실습앱·서버·목록 원본은 그대로
  APP_VERSION = 'v11.14';       // O-1552 Codex 답변 복사·질문 편집·전송 중 입력 보존
  APP_VERSION = 'v11.15';       // v11.15(O-1589): 「성과」의 승진·실적 목록은 최신이 위(화면 순서만, 점수 계산 그대로) · versionCode 259
  // (v10.77 이전 설명, O-1325)  v10.77(O-1325 3단계): 「크레딧 채팅」 → 「리저브」(스위치 [케이 | 리저브]·머리·빈 화면·입력 안내, 이름은 credit-chat.js 상수 한 곳) · 모델 선택을 Haiku / Sonnet / Opus 칩(빠름·기본·꼼꼼)으로 바꿔 입력창 바로 위로(PC 화면과 같은 이름) · 위쪽 띠를 한 줄로(남은 약 $ · 오늘 $, 누르면 자세히) · 문서 결과 파일 카드(워드·발표·엑셀·PDF — 한 번 눌러 받으면 저장 확인 뒤 앱 문서 뷰어로 열고 뒤로 = 리저브 방) · 진행 숫자·경과 시간(「파일 만드는 중… · 4단계 · 0:42」) · 멈추기 · 이어서 · 최근 파일(op=cancel·recent, PC 응답기 새 판 필요 — 옛 응답기면 멈추기·최근 파일만 안 되고 나머지는 그대로) · 문서 만들기 기다림 20분 · versionCode 221
  // (v10.76 이전 설명)        v10.76(O-1322 후속): ① 자비스 방에 문서 올리기 — 입력 줄 [＋]로 워드·엑셀·PPT·한글·PDF 를 3개(각 40MB)까지 붙이면 고르는 즉시 이름·종류·크기를 보여 주고, 보내면 컴퓨터의 자비스가 읽거나 사본으로 고쳐 답 아래 [받기]로 돌려준다(이어서 말하면 같은 문서로 계속, [끝내기]) · 스위치 JARVIS_ATTACH(컴퓨터 쪽 문서 작업이 켜진 뒤에만 쓸 수 있다) ② 좁은 폰 화면 — 자비스 방 위쪽(모델 고르기·상태·안내)을 한 줄로 줄이고(눌러서 펼침) 대화를 내려 읽으면 접는다, 글을 쓰려고 입력 바가 열리면 위쪽 띠를 숨기고 가장 최근 대화가 덮이지 않게 맨 아래로, 키보드가 화면 위에 겹치는 기기에서 입력 줄을 키보드 위로 · 크레딧 방의 위 띠도 내려 읽을 땐 접음 · 스위치 ROOM_FIT · 새 권한·서버 변경 0 · versionCode 220
  // (v10.75 이전 설명)        v10.75: 크레딧 채팅 사진 첨부 때 뜨던 확인창 삭제(교수님 지시) · versionCode 219
  // (v10.74 이전 설명)        v10.74(O-1321): 크레딧 채팅 입력을 케이 채팅과 같은 폰 네이티브 입력 바로(한글 마지막 글자 안 보임 근본 수정) · versionCode 218
  // (v10.73 이전 설명)        v10.73(O-1321): 크레딧 채팅 입력 지연 수정 — 입력창 높이 계산을 프레임당 1회로·대화 목록 렌더 제한·진행 문구만 갱신 · versionCode 217
  // (v10.72 이전 설명)        v10.72(O-1301 정식 · O-1321 위): 「크레딧 채팅」 방 2판을 정식에 포함 — 늘 보이는 위 띠(남은 크레딧 추정·사용액) · 파일/사진 올리기 · 만든/고친 파일 받기 · PC 문서 고치기 · 홈 정리(v10.71)는 그대로 · versionCode 216
  // (v10.71 이전 설명)        v10.71(O-1321): 홈 정리 — 크레딧 채팅 칸을 없애고 케이 채팅 안 [케이 | 크레딧] 스위치로 · 케이 칸 「K」·자비스 칸 「자비스」(같은 색) · 도구 칸 아래 작은 설명 모두 삭제 · 서버 변경 없음 · versionCode 215
  // (v10.70 이전 설명)        v10.70(O-1301): 「크레딧 채팅」 방 2판 — 늘 보이는 위 띠(남은 크레딧 추정·사용액) · 파일/사진 올리기 · 만든/고친 파일 받기 · PC 문서 고치기·복사·옮기기(PC 쪽 도구) · versionCode 214
  // (v10.69 이전 설명)        v10.69(O-1300 정식판): v10.68 시험판(크레딧 채팅 방)과 코드가 같고 versionCode 만 올려 시험판 위에 덮어 깔리게 함 · versionCode 213
  // (v10.68 이전 설명)        v10.68(O-1300): 「크레딧 채팅」 방 — 홈 도구의 「크레딧 채팅」 칸. 구독 사용량이 가득 차도 PC 가 월 API 크레딧으로 답하는 글 채팅(스위치 CREDIT_ROOM · PC 응답기 credit_responder.py · 서버 kind='credit'). 파일·사진·잔액 표시는 다음 판 · versionCode 212 (바탕: v10.66/210 O-1292, main e699dbd)
  // (v10.57 이전 설명)        v10.57(O-1130 시험판): 겉모습 「케이와 함께」 — 스튜디오 장면 그대로 건드리면 영상으로 반응하는 홈 + 기본 옷(버건디) 새 체형 그림·영상·자세 교체. 설치 뒤 처음 한 번 자동으로 뜨고 돌아가기 줄 10초. 스위치 skin-core.js SKIN_K · skins/_alive.js ALIVE_TAP/FX/BREATH/IDLE
  // (v10.56 이전 설명)        v10.56(O-1096 수정 4): 글씨 겹침 구조 수정 — 겉모습 3종 왼쪽 글을 흐름 배치로, 케이 몸 윤곽에서 8px 띄워 폭 맞춤, 자리가 모자라면 줄이는 순서(기본 조건 — 배율 1.0·보통·짧은 자료 — 에서는 전에 보이던 항목이 그대로 보임) — 케이의 방: 옷 이유→우산·체감→날씨→옷 액자→인사(다음 일정 말풍선은 끝까지 둠) / 화보: 옷 이유→둘째 나머지 일정→바로가기→나머지 일정 전부→날짜 숫자 크기 줄임→날씨→옷 이름→인사(다음 일정 칸은 끝까지 둠) / 오늘의 옷: 아래 일정 판(바로가기→일정 2건만→일정 1건만)을 먼저, 이어 왼쪽 글(견본 작게→체감→우산→옷 이유→견본 숨김→날씨→날짜→옷 이름→인사→말풍선), 긴 제목 2줄·말줄임, 글자 크기(가가) 따르기, 머리줄 버전 알약 감춤, 고르기 카드 2열
  // (v10.54 이전 설명)        v10.54(O-1087 수정): 설정 「케이 순간 연출」 스위치가 켜져 있어도 꺼진 모양으로 보이던 것을 고침(css/k-moment.css 에 켜짐 모양 규칙 추가). 앱 동작은 그대로
  // (v10.53 이전 설명)        v10.53(O-1087): 케이 꾸미기 1판 — ① 오늘의 옷(PC가 새벽에 날씨·일정·요일·기념일로 정해 서버 줄에 적으면 앱이 그 옷을 따름 · 없으면 날짜 규칙 · 직접 고른 옷은 그날 유지 · 스위치 OUTFIT_TODAY server|date|off) ② 홈 케이 대문(인사 글 자리를 케이가 서 있는 카드로 · 스위치 HOME_DOOR big|low|off) ③ 순간 연출(작업 완료·건강 9칸을 다 채우면 손 하트 도장 1.8초 · 스위치 MOMENT_FX · 꾸미기 설정 「케이 순간 연출」) · 서버·SQL 변경 없음 · versionCode 197
  // (v10.51 이전 설명)        // v10.51(O-1065): 옷장 「전체보기」를 열기 전에 서버 옷 목록을 맞춘다 — 새로 올라온 옷의 옷장 사진을 아직 못 받았으면 받는 동안 잠깐(최대 8초) 기다린 뒤 열어, 앱을 켠 직후 곧바로 열면 50벌로 고정되던 것을 60벌 전부로 · 스위치 KFS_LIST_SYNC · versionCode 195
  // (v10.39 이전 설명)        // v10.39(O-0990): 케이 옷 2벌(더스티 핑크 보우 블라우스 · 샴페인 새틴 블라우스) 새 전신 — 옷장 사진 · 전신이 새 그림으로 바뀐다(앱 안 파일 교체, 표정 · 작은 얼굴 · 자세는 그대로). 화면 · 동작 · 문구 변경 없음 · versionCode 183
  // (v10.38 이전 설명)        // v10.38(O-1005): 케이 옷 레드 이브닝(10번) 새 그림 — 옷장 사진 · 표정 5 · 전신 · 작은 얼굴이 새 그림으로 바뀐다(앱 안 파일 교체). 화면 · 동작 · 문구 변경 없음 · versionCode 182
  // (v10.37 이전 설명)        // v10.37(O-0990): 케이 옷 6벌(에메랄드 원숄더 · 실버 홀터 · 로즈골드 시퀸 · 퍼플 벨벳 · 사파이어 만다린 · 오프숄더) 새 그림 — 옷장 사진 · 표정 5 · 전신 · 작은 얼굴이 새 그림으로 바뀐다(앱 안 파일 교체). 화면 · 동작 · 문구 변경 없음 · versionCode 181
  // (v10.36 이전 설명)        // v10.36(O-1003): 케이 옷 — 입지 않은 옷도 서버의 인사 영상 변화가 반영된다(옷 사진 보기에 인사 칸이 맞게 나온다). 서버에서 뺀 영상 칸은 입지 않은 옷에서도 빠진다. 데이터 절약 모드에서 인사 영상이 없는 옷의 전신을 처음 누르면 받은 뒤 바로 재생. 화면 문구·배치 변경 없음. 스위치 KA_IDLE_REFRESH(k-character.js) · KW_BOW_AUTOPLAY · versionCode 180
  // (v10.35 이전 설명)        // v10.35(O-0987): 케이 「옷 사진 보기」 — 꾸미기 옷장 칸의 「사진」 단추 · 「지금 모습」의 「사진 보기」로 열어, 입지 않은 옷도 표정 5 · 전신 · 자세 7 · 인사/평소/말하기 영상을 한눈에 보고 한 장을 화면 가득(좌우 넘기기 · 두 손가락 확대 · 두 번 눌러 확대) 본다. 폭 700 이상은 왼쪽 격자 + 오른쪽 큰 사진. 서버 목록에 선명한 사진(files.hq)이 있으면 크게 볼 때 바꿔 보인다. 받는 진행을 막대 + 퍼센트로(보기 화면 · 옷 입히기 양쪽) · 15초 멈추면 「연결이 느립니다」 · 끝내 못 받으면 「받지 못했습니다 · 다시 받기」. 스위치 KW_GALLERY · KW_WAIT_PROGRESS · versionCode 179
  // (v10.34 이전 설명)        // v10.34(O-0986): 케이 새 옷 28벌(서버 묶음 48벌) — 옷장 묶음 「캐주얼」「코스튬」 추가, 매일 자동 옷 바꾸기 목록에 일반 옷 19벌 추가(코스튬 9벌은 제외, js/k-outfit-auto.js 의 COSTUME_IDS). 앱 코드 판은 새 옷 이름·그림을 서버 목록에서 읽는다.
  // (v10.33 이전 설명)        // v10.33(O-0980): 「저절로 내리기」 속도를 5단계 → 7단계로(6 = 한 화면 약 2.5초, 7 = 약 1.8초). 1~5·기본값 3·옛 저장값 그대로. 네이티브·서버·PC 중계 변경 없음 · versionCode 177
  var PC_LAYOUT = 'on';  /* O-0929 v10.24 PC 화면 맞춤 — 'off' 면 <html data-pc="off"> 를 붙여 pc-layout.css 가 통째로 빠진다. 안드로이드 앱(Capacitor) 안에서도 끈다. */
  var PC_WIDE = 'on';    /* O-1340 v10.83 PC 하위 화면 폭 풀기 — 'off' 면 <html data-pcwide="off"> (v10.81 폭) */
  try { if (PC_WIDE === 'off') document.documentElement.setAttribute('data-pcwide', 'off'); } catch (e) {}
  try { if (PC_LAYOUT === 'off' || (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform())) document.documentElement.setAttribute('data-pc', 'off'); } catch (e) {}
  // (직전) v10.10:        // v10.10: 홈 도구 칸 순서만 바꿈(게임·OTT·업무 앱 / 카메라·명함 검색·건강 / 성과·사진첩·공유함 / 규정 도우미·S-Office·회의록) — 칸 이름·기능·스위치는 그대로. 스위치 HOME_TILE_ORDER
  // (직전) v9.65(O-0691): 「승진」 화면 폭 맞춤 — 폴드 접은 화면·글자 확대에서 큰 숫자·타일·제목이 화면 밖으로 나가던 것 고침(점수 계산·입력 변경 없음) · versionCode 109
  // (직전) v9.64(O-0691): 「승진」 점수판 맨 위 카드에서 케이 그림 뺌(큰 숫자·요약만) · 점수 계산·입력·연결 변경 없음
  // (직전) v9.63(O-0684): 「승진」 입력·수정(19개 종류 추가·고치기·휴지통 8초 되돌리기·충돌 처리) · 승진 설정(가점·교수업적 순위) · 실적 탭 연결·연결 제안·책임저자 표시 · 점수 더하기 해 보기 · 백업 내려받기 · 스위치 PROMO_EDIT/PROMO_LINK(끄면 v9.62) · 서버 SQL 변경 없음 · versionCode 107
  // (직전) v9.58(O-0667): 명함 검색 화면에 「검색 | 전체 명단」 두 칸 스위치 — 전체 명단은 정렬 한 줄(기관·이름 가나다순·등록일 최신/오래된순·분류별)+분류 칩+글자 걸러내기+현재 선택 줄·초기화 · 스위치 CARD_LIST_VIEW · PC collect.py 가 먼저 적용돼야 함(옛 PC면 안내) · versionCode 102
  // ── 음성 대화(핸즈프리) + 카메라 상태 ──
  //  기본은 "조용한 텍스트": 말/글로 물어도 답은 글로만. 음성 답은 (1) 각 답의 [듣기](온디맨드)
  //  또는 (2) 「음성 대화 모드」를 켰을 때만 → 그때만 speak 요청(평소 mp3 미생성 = 낭비 없음).
  var chatPendingImages = [];               // 케이에게 보여줄 사진(전송 전 대기)
  var chatPendingFiles = [];                // 첨부 파일(문서 등, 전송 전 대기) — 일반 메신저처럼 붙여두고 계속 입력
  var chatRecording = false, chatRecorder = null;
  var kaiAudio = null, kaiAudioUnlocked = false, silentWavCache = null;
  var kaiPlaySeq = 0, kaiStopSeq = 0;       // O-0468: 재생마다 번호 — [멈춤]으로 끊은 재생은 「막힘」 안내·이어가기를 하지 않는다
  // 핸즈프리: 무음 자동 감지 → 자동 전송 → (음성)답 → 재생 끝나면 자동 다시 듣기
  var convoOn = false, convoMiss = 0, ampTimer = null, ampBusy = false, nextListenArmed = false;
  var lsnSpoke = false, lsnSpeechMs = 0, lsnStartTs = 0, lsnLastSound = 0, lsnPendingSend = false, lsnReason = '';
  // O-0177 ③ 말 끝 기다림(녹음→PC 전사 경로 = 받아쓰기 미지원·PC판·받아쓰기 실패 때): 1600 → 900ms + 주변 소음 적응.
  //   · 시작 0.5초(CALIB_MS) 동안 진폭을 재서 그 방의 잡음 수준을 잡고, 말 판정선 = max(THRESH, 잡음×NOISE_MUL + NOISE_ADD)(상한 THRESH_MAX).
  //     조용한 방은 예전 0.05 그대로, 시끄러운 곳은 판정선이 올라가 잡음을 말로 오인해 끝나지 않는 일을 막는다.
  //     ⚠️ 측정 중 이미 말을 시작하셨으면(진폭이 THRESH×4 이상) 그 값은 잡음으로 치지 않는다.
  //   · 말한 지 3초가 넘으면 SILENCE_LONG_MS(1100)로 — 긴 말 중간에 생각하며 잠깐 쉬어도 덜 끊기게. 짧은 대답은 900ms에 바로 보냄.
  //   · POLL 160 → 100ms: 끝 판정이 최대 0.16초 늦던 것을 0.1초로. MIN_SPEECH 400ms(헛기침·잡음 한 번으로 말 시작 판정 안 함) 유지.
  //   · 근거·시험: _jobs_output\20261003_o0177_voice_speed_bargein\vad_sim_test.js (합성 진폭 6가지 경우 시험)
  //   ▶ O-0189(v8.9, 대표님 「말하고 있는데 끊고 전송해 버린다」): 900/1100ms 는 너무 짧았다 → 무음 기다림은 아래 「말 끝 기다림」 설정값
  //     (짧게 1.2초 / 보통 2.0초(기본) / 길게 3.0초)을 그대로 쓴다(applyEndWait 가 SILENCE_MS·SILENCE_LONG_MS 를 채움). 소음 적응은 유지.
  //     한 번에 말할 수 있는 길이 30초 → 60초.
  var HF = { THRESH: 0.05, POLL: 100, SILENCE_MS: 2000, SILENCE_LONG_MS: 2000, LONG_AFTER_MS: 3000, NOSPEECH_MS: 7000,
             MAX_TURN_MS: 60000, MIN_SPEECH_MS: 400, MAX_MISS: 3,
             CALIB_MS: 500, NOISE_MUL: 1.8, NOISE_ADD: 0.02, THRESH_MAX: 0.3 };   // 소음 적응 값은 시험 파일(vad_sim_test.js)의 NEW 와 같음
  var HF_OLD = { THRESH: 0.05, POLL: 160, SILENCE_MS: 1600, NOSPEECH_MS: 7000, MAX_TURN_MS: 30000, MIN_SPEECH_MS: 400, MAX_MISS: 3 };
  /* ---- O-0177 음성 대화 속도 개선 스위치(하나씩 끌 수 있음 — false 면 그 부분만 예전 그대로) ----
   *  STREAM    ① 케이 답을 첫 문장부터 조각 목소리로(meta.vstream=1 요청). PC 스위치(o0177_switch.json voice_stream)가 꺼져 있으면
   *              PC가 예전처럼 한 덩어리 voice_url 로 답하므로 앱도 자동으로 예전처럼 재생한다.
   *  DEVICE_STT ② 폰에서 바로 받아쓰기(안드로이드 SpeechRecognizer, 기기 내 인식 우선) → 글자로 보냄. 미지원·실패·PC판이면 녹음 경로.
   *  ADAPT_VAD ③ 위 HF(900ms+소음 적응). false 면 HF_OLD(1600ms 고정) 그대로.
   *  TAP_CUT   ④ 케이가 말하는(또는 답을 만드는) 중 무대(케이 얼굴)를 누르면 즉시 멈추고 듣기. 목소리로 끼어들기는 만들지 않음(대표님 결정).
   *  POLL_FAST_MS  음성 대화로 답을 기다리는 동안 확인 간격(평소 2500ms). 서버 호출은 get_voice_memo(연동 토큰) 그대로. */
  var VC = { STREAM: true, DEVICE_STT: true, ADAPT_VAD: true, TAP_CUT: true, POLL_FAST_MS: 600,
             STT_NOSPEECH_MS: 8000, STT_MAX_MS: 60000, STT_FINAL_WAIT_MS: 1200,
             STT_LOUD_DB: 5,            // 소리 크기가 그 자리 바닥값보다 이만큼(dB) 크면 「아직 말하는 중일 수 있음」
             STT_MUTE_RESTART: true };  // 일반 인식기(기기 내 인식 아님)가 다시 들을 때 삑 소리를 0.7초 끔(기기 내 인식기는 해당 없음)
  if (!VC.ADAPT_VAD) HF = HF_OLD;
  /* ---- O-0189 「말 끝 기다림」 설정(이 기기에 저장) ----
   *  말을 멈춘 뒤 이만큼 조용하면 보낸다. 짧게 1.2초 / 보통 2.0초(기본) / 길게 3.0초. 무대의 「기다림」 칩을 누를 때마다 바뀐다.
   *  기다리기 싫으면 무대의 [다 말했어요]로 바로 보낸다. 폰 받아쓰기·녹음 경로 둘 다 같은 값을 쓴다. */
  var ENDWAIT_KEY = 'smart_convo_endwait';
  var ENDWAIT = { short: { ms: 1200, name: '짧게', sec: '1.2초' }, normal: { ms: 2000, name: '보통', sec: '2초' }, long: { ms: 3000, name: '길게', sec: '3초' } };
  var endWaitMode = (function () { try { var v = localStorage.getItem(ENDWAIT_KEY); return ENDWAIT[v] ? v : 'normal'; } catch (e) { return 'normal'; } })();
  function endWaitMs() { return ENDWAIT[endWaitMode].ms; }
  function applyEndWait() {
    if (HF !== HF_OLD) { HF.SILENCE_MS = endWaitMs(); HF.SILENCE_LONG_MS = endWaitMs(); }
    var chip = $('chatKStageWait');
    if (chip) chip.textContent = '기다림 ' + ENDWAIT[endWaitMode].name + ' · ' + ENDWAIT[endWaitMode].sec;
  }
  function cycleEndWait() {
    endWaitMode = endWaitMode === 'short' ? 'normal' : (endWaitMode === 'normal' ? 'long' : 'short');
    try { localStorage.setItem(ENDWAIT_KEY, endWaitMode); } catch (e) {}
    applyEndWait();
    toast('말 끝 기다림: ' + ENDWAIT[endWaitMode].name + '(' + ENDWAIT[endWaitMode].sec + ') — 말을 멈추고 이만큼 지나면 보냅니다.');
  }

  /* ---- O-0223 「음성 대화 효과음」 설정(이 기기에 저장, 케이 꾸미기 화면) ----
   *  대표님 말씀(2026-10-04): 「듣는 과정 중에 계속 소리 나는 거 불편」 「말이 끝나고 또 띠링… 생각보다 크고 불편해」.
   *  그 삑·띠링은 안드로이드 받아쓰기(SpeechRecognizer)가 듣기 시작·끝낼 때 스스로 내는 소리다(앱이 만든 소리 아님).
   *  폰 플러그인(KSpeech sfx)이 듣는 동안만 폰의 「알림 소리」를 줄이거나 꺼서 막는다. 끝나면 원래 음량으로 되돌린다.
   *  (O-0233, 2026-10-05: v9.1 은 미디어·시스템 소리를 줄였는데 대표님 폰에서는 「끔」에서도 소리가 났다. 폰 음량 막대에서 「알림」을 끄니
   *   사라졌다 → 이 폰의 받아쓰기 신호음은 알림 통로로 난다. 그래서 줄이는 통로를 알림 소리로 바꿨다. 벨소리·미디어는 건드리지 않는다.
   *   부작용: 듣는 몇 초 동안은 카카오톡 같은 다른 앱의 알림 소리도 같이 작아지거나 안 난다(알림 자체는 온다).
   *   진동·무음·방해 금지 중에는 아무것도 바꾸지 않는다.)
   *    soft(기본) = 「작게」: 듣기 시작 삑만 지금 음량의 30%로 남기고, 그 뒤 다시 듣기·끝 띠링은 끔
   *    off        = 「끔」  : 듣는 동안 모두 끔(시작 신호도 없음 — 화면의 「말씀하세요…」로만 알 수 있음)
   *    on         = 「켬」  : 예전 그대로
   *  옛 APK(플러그인에 sfx 가 없는 판)는 이 값을 모른 척하므로 예전과 똑같이 동작한다. PC판은 받아쓰기를 안 써서 해당 없음. */
  var SFX_KEY = 'smart_convo_sfx';
  var SFX_MODES = { on: '켬', soft: '작게', off: '끔' };
  var sfxMode = (function () { try { var v = localStorage.getItem(SFX_KEY); return SFX_MODES[v] ? v : 'soft'; } catch (e) { return 'soft'; } })();
  function renderSfx() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-ksfx]'), function (b) {
      var on = b.getAttribute('data-ksfx') === sfxMode;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll('[data-ksfx]'), function (b) {
    b.addEventListener('click', function () {
      var v = b.getAttribute('data-ksfx'); if (!SFX_MODES[v]) return;
      sfxMode = v;
      try { localStorage.setItem(SFX_KEY, v); } catch (e) {}
      renderSfx();
      toast(v === 'off' ? '음성 대화 효과음을 껐습니다. 듣는 동안은 다른 앱 알림 소리도 나지 않습니다.'
          : v === 'soft' ? '음성 대화 효과음을 작게 했습니다. 듣는 동안은 다른 앱 알림 소리도 작아집니다.'
          : '음성 대화 효과음을 예전처럼 켰습니다.');
    });
  });
  renderSfx();

  /* ---- v5.8 「오퍼스 5.5」 1회 지정 ----
   * 대표님 지시(2026-09-25): "중요 작업을 지시할 경우에만 오퍼스를 체크해서 진행하겠다."
   *  · 기본 꺼짐(평소처럼 PC 케이가 알아서 모델 선택). 켜고 보낸 「그 1건」에만 meta.model_pref='opus'.
   *  · 보내는 순간 자동으로 꺼진다(takeOpus) → 실수로 계속 오퍼스로 도는 일이 없다.
   *  · 켜져 있는 동안은 칩 색·안내문으로 눈에 띄게 표시. 네이티브 입력 바(안드로이드)에도 같은 칩이 있고
   *    서로 상태를 맞춘다(native-input.js 가 window.SmartOpus 로 읽고/쓴다). */
  var opusNext = false;
  var chatOpusToggle = $('chatOpusToggle'), chatOpusLabel = $('chatOpusLabel'), chatOpusHint = $('chatOpusHint');
  function setOpusNext(on) {
    opusNext = !!on;
    if (chatOpusToggle) chatOpusToggle.setAttribute('aria-pressed', opusNext ? 'true' : 'false');
    if (chatOpusLabel) chatOpusLabel.textContent = opusNext ? '중요 작업 켜짐' : '중요 작업';   // v9.97(O-0854 7번): 칩 이름에서 모델 숫자를 뺌(값 'opus' 는 그대로)
    if (chatOpusHint) {
      chatOpusHint.textContent = opusNext ? '다음에 보내는 1건을 중요 작업으로 처리합니다' : '중요한 일일 때만 켜고 보내십시오';
      chatOpusHint.className = 'opushint' + (opusNext ? ' on' : '');
    }
  }
  function takeOpus() { var on = opusNext; if (on) setOpusNext(false); return on; }   // 보낸 그 1건에만 쓰고 끔
  window.SmartOpus = { get: function () { return opusNext; }, set: function (on) { setOpusNext(on); } };

  /* ---- 케이 목소리 재생(안드로이드 자동재생 언락 + 수동 재생 폴백) ----
   * 안드로이드 WebView 는 사용자 제스처 없이 소리 재생을 막는다. 그래서
   *  (1) 대표님이 마이크/카메라/보내기를 '탭'하는 그 순간(제스처)에 무음을 한번 재생해 오디오를 '깨우고',
   *  (2) 케이 답 mp3 가 도착하면 그 깨워둔 <audio> 로 재생한다.
   * 그래도 막히면 말풍선의 "다시 듣기"(그 자체가 제스처)로 언제든 들으실 수 있다. */
  function silentWav() {
    if (silentWavCache) return silentWavCache;
    try {
      var sr = 8000, n = 400, buf = new ArrayBuffer(44 + n), v = new DataView(buf);
      function ws(o, s) { for (var i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); }
      ws(0, 'RIFF'); v.setUint32(4, 36 + n, true); ws(8, 'WAVE'); ws(12, 'fmt '); v.setUint32(16, 16, true);
      v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr, true);
      v.setUint16(32, 1, true); v.setUint16(34, 8, true); ws(36, 'data'); v.setUint32(40, n, true);
      for (var i = 0; i < n; i++) v.setUint8(44 + i, 128);
      var bytes = new Uint8Array(buf), bin = '';
      for (var j = 0; j < bytes.length; j++) bin += String.fromCharCode(bytes[j]);
      silentWavCache = 'data:audio/wav;base64,' + btoa(bin);
    } catch (e) { silentWavCache = ''; }
    return silentWavCache;
  }
  function ensureKaiAudio() {
    if (!kaiAudio) {
      try {
        kaiAudio = new Audio(); kaiAudio.preload = 'auto';
        // v6.0: 케이 목소리가 나오는 동안 얼굴을 talk 영상으로(무음 언락 재생은 제외)
        kaiAudio.addEventListener('playing', function () { if (window.KChar && kaiAudio.src && kaiAudio.src.indexOf('data:') !== 0) KChar.setTalking(true); });
        // O-0210: 이 음성 턴의 케이 목소리가 처음 실제로 나기 시작한 때(측정용). 다른 말풍선 [듣기]를 누른 재생은 세지 않는다.
        kaiAudio.addEventListener('playing', function () {
          if (vlat && !vlat.play && kaiAudio.src && kaiAudio.src.indexOf('data:') !== 0 && (kaiQ.rid === vlat.id || vlat.done)) vlat.play = Date.now();
        });
        ['ended', 'pause', 'error', 'emptied'].forEach(function (ev) { kaiAudio.addEventListener(ev, function () { if (window.KChar) KChar.setTalking(false); }); });
        // O-0468: 소리가 멈추면(끝남 · 다른 소리가 대신 들어옴 · 녹음 시작 · 대화 끝내기 등 어느 길이든) 그 말풍선 단추를 [듣기]로 되돌린다
        ['pause', 'emptied'].forEach(function (ev) { kaiAudio.addEventListener(ev, function () { if (kaiAudio.paused && !(lsq && lsq.busy && kaiAudio.ended)) listenAudioEnd(); }); });   // v9.28: 긴 글 조각이 자연히 끝난 것은 다음 조각으로 잇는다(아래 ended)
        kaiAudio.addEventListener('ended', function () {
          if (lsq && lsq.busy) { var q0 = lsq; q0.busy = false; if (lsqPump(q0)) return; }   // v9.28 긴 글 [듣기]: 다음 조각이 와 있으면 곧장 이어서 · 아직이면 「준비 중」으로 기다림
          listenAudioEnd();
          if (vqHasMore()) { vqPump(); return; }  // O-0177 ①: 다음 목소리 조각이 이미 와 있으면 곧장 이어서
          if (convoOn && vqWaiting()) { setConvoStatus('케이가 답하는 중…'); return; }   // 다음 조각을 아직 만드는 중
          // v9.6: 목소리가 끝난 그 순간 통화 화면의 케이는 바로 「듣는 모습」으로(입이 소리보다 오래 움직이지 않게). 그림만 먼저 바꾼다 — 다음 듣기를 여는 시점·값(아래 350)은 그대로.
          try { if (convoOn && window.KCall && KCall.active()) KCall.sync('listen'); } catch (e) {}
          if (convoOn) scheduleNextListen(350);   // 케이 목소리 끝 → 다음 말 듣기(연속 대화)
        });
        // O-0177: 조각 하나를 못 읽어도(주소 만료·네트워크) 멈추지 않고 다음 조각 → 없으면 다음 듣기
        kaiAudio.addEventListener('error', function () {
          if (!kaiAudio.src || kaiAudio.src.indexOf('data:') === 0) return;
          if (lsq && lsq.busy) { var q1 = lsq; q1.busy = false; lsqPump(q1); return; }   // v9.28: 조각 하나를 못 읽어도 멈추지 않고 다음 조각으로
          if (vqHasMore()) { setTimeout(vqPump, 120); return; }
          if (kaiQ.rid && convoOn && !vqWaiting()) scheduleNextListen(500);
        });
      } catch (e) {}
    }
    return kaiAudio;
  }
  function unlockKaiAudio() {
    var a = ensureKaiAudio(); if (!a || kaiAudioUnlocked) return;
    if (!a.paused && !a.ended && a.src && a.src.indexOf('data:') !== 0) return;   // O-0468: 케이 목소리가 나는 중이면 건드리지 않는다(무음을 끼워 넣으면 듣던 소리가 끊긴다 — 미리 붙은 소리를 듣다가 [보내기]·마이크를 누를 때)
    try {
      a.src = silentWav();
      var p = a.play();
      if (p && p.then) p.then(function () { try { a.pause(); a.currentTime = 0; } catch (e) {} kaiAudioUnlocked = true; }).catch(function () {});
      else kaiAudioUnlocked = true;
    } catch (e) {}
  }
  /* bubbleEl = 그 소리의 말풍선 [듣기] 단추(또는 그 말풍선의 lid 글자). 주면 그 단추가 「멈춤」으로 바뀐다(O-0468 — 상태는 lid 로 잡아 다시 그려도 유지). */
  function playKaiVoice(url, bubbleEl) {
    var a = ensureKaiAudio(); if (!a || !url) return;
    try {
      var lid = typeof bubbleEl === 'string' ? bubbleEl : ((bubbleEl && bubbleEl.getAttribute && bubbleEl.getAttribute('data-lid')) || '');
      var my = ++kaiPlaySeq, st = null;
      if (lid) st = listenSet(lid, 'play', false);
      else listenAudioEnd();                    // 말풍선 없는 소리(음성 대화 조각)가 대신 들어온다 → 앞 말풍선 단추는 되돌린다
      /* O-0586: 브리핑 [듣기] — 소리 자리(k_voice.mp3)는 안내 소리를 먼저 올렸다가 본 소리로 바꿔 끼우므로 주소가 같다. 폰이 안내 소리를 받아 두면 계속 그 소리가 나므로 눌 때마다 새로 받게 한다. */
      if (/\/k_voice\.mp3\?/.test(url)) url += '&cb=' + Date.now();
      a.src = url; a.currentTime = 0;
      var p = a.play();
      if (p && p.then) p.catch(function () {
        if (st && listenSt === st) listenClear();
        if (my === kaiStopSeq) return;          // O-0468: [멈춤]으로 끊은 것 — 막힌 것이 아니다
        if (vqHasMore()) { setTimeout(vqPump, 150); return; }   // O-0177: 조각 하나가 막혀도 다음 조각으로
        if (convoOn && vqWaiting()) return;
        if (convoOn) scheduleNextListen(900);   // 자동재생 막혀도 대화 루프는 이어감
        else if (my === kaiPlaySeq) toast('🔊 소리를 들으려면 "듣기"를 눌러 주십시오.');   // 다른 소리가 대신 들어온 것이면 안내하지 않는다
      });
    } catch (e) {}
  }

  /* ==================== O-0177 ① 케이 목소리 조각 차례 재생 ====================
   * PC(o0177_switch voice_stream 켜짐)가 케이 답의 첫 문장이 나오는 즉시 목소리 조각을 만들어,
   * 처리 중인 행의 summary_json.voice_parts=[{u,t}] 에 하나씩 붙인다(get_voice_memo 로 읽음 — 연동 토큰 그대로, 새 통로 없음).
   * 앱은 음성 대화로 답을 기다리는 동안 VC.POLL_FAST_MS 마다 확인해 새 조각을 차례로 이어 재생한다.
   * 답이 끝나면(done) 남은 조각까지 이어 재생하고, 다 끝나면 다음 듣기. 조각이 하나도 없으면 예전 voice_url 그대로.
   * 무대를 눌러 끊으면(TAP_CUT) 그 턴의 남은 조각은 버린다(m.vcut) — 답 글은 그대로 채팅에 남는다. */
  var kaiQ = { rid: null, list: [], next: 0, pre: [] };
  /* ---- O-0210 음성 턴의 폰 쪽 시각(측정용 — 화면·동작은 그대로) ----
   * 보낸 순간부터 잰 ms: sub=서버에 등록됨 · p1=첫 목소리 조각을 받음 · play=소리가 나기 시작 · done=답 전체를 받음.
   * 다음 음성 턴을 보낼 때 meta.vprev 로 실어 PC [지연] 로그에 「폰직전=」으로 남는다(글 내용 아님, 서버 호출 추가 없음).
   * 대화의 마지막 턴은 실어 보낼 다음 턴이 없어 남지 않는다. 옛 PC 응답기는 이 칸을 모르고 지나간다. */
  var vlat = null;
  function vlatStart(id) { vlat = { id: id, t0: Date.now(), sub: 0, p1: 0, play: 0, done: 0 }; }
  function vlatMark(id, k) { if (vlat && vlat.id === id && !vlat[k]) vlat[k] = Date.now(); }
  function vlatTake() {
    var v = vlat; if (!v || !v.sub) return null;
    function d(x) { return x ? Math.max(0, x - v.t0) : null; }
    return { id: String(v.id).slice(0, 8), sub: d(v.sub), p1: d(v.p1), play: d(v.play), done: d(v.done) };
  }
  function vqHasMore() { return !!(kaiQ.rid && kaiQ.next < kaiQ.list.length && convoOn); }
  function vqWaiting() {                         // 이 턴의 조각이 더 올 수 있음(아직 답이 안 끝남)
    if (!kaiQ.rid) return false;
    var m = findMsg(kaiQ.rid);
    return !!(m && !m.answered && !m.vcut);
  }
  function vqReset(rid) { kaiQ = { rid: rid || null, list: [], next: 0, pre: [] }; }
  function vqFeed(m, parts) {
    if (!m || m.vcut || !convoOn || !Array.isArray(parts)) return;
    if (kaiQ.rid !== m.id) vqReset(m.id);
    for (var i = kaiQ.list.length; i < parts.length; i++) {
      var u = parts[i] && (parts[i].u || parts[i].url);
      if (!u) continue;
      kaiQ.list.push(u);
      try { var pa = new Audio(); pa.preload = 'auto'; pa.src = u; kaiQ.pre.push(pa); } catch (e) {}   // 이어 재생 틈을 줄이려 미리 받아 둠
    }
    vqPump();
  }
  function vqPump() {
    // ⚠️ kaiPlaying() 은 currentTime>0 을 보므로 막 시작한 조각을 「안 나옴」으로 볼 수 있다 → paused 로 직접 확인(덮어쓰기 방지)
    if (!vqHasMore() || (kaiAudio && !kaiAudio.paused && !kaiAudio.ended)) return;
    var u = kaiQ.list[kaiQ.next++];
    setConvoStatus('케이가 말하는 중…');
    stageLive('');
    playKaiVoice(u, null);
  }
  function vqCut() {                              // 끊기: 지금 소리 멈추고 남은 조각·앞으로 올 조각 버림
    chatMsgs.forEach(function (m) { if (m.role === 'me' && !m.answered && m.id && m.token) m.vcut = true; });
    vqReset(null);
    try { if (kaiAudio && !kaiAudio.paused) kaiAudio.pause(); } catch (e) {}
    try { if (window.KChar && KChar.voice && KChar.voice.speaking && KChar.voice.speaking()) KChar.voice.stop(); } catch (e) {}
    if (listenSt && listenSt.ph === 'play') listenClear();
  }

  function getChatThread() {
    try {
      var t = localStorage.getItem(CHAT_THREAD_KEY);
      if (!t) { t = 'th_' + OfficeBridge.token().slice(0, 14); localStorage.setItem(CHAT_THREAD_KEY, t); }
      return t;
    } catch (e) { return 'th_' + Math.random().toString(16).slice(2, 16); }
  }
  function loadChatMsgs() {
    try {
      var a = JSON.parse(localStorage.getItem(CHAT_MSGS_KEY) || '[]');
      a = a.filter(function (m) { return m && m.role !== 'typing'; });
      // 옛 형식(질문에 answered/id 없음)은 이미 지난 것으로 간주 → 무한 대기 방지
      a.forEach(function (m) { if (m.role === 'me' && m.answered === undefined) m.answered = true; });
      return a;
    } catch (e) { return []; }
  }
  function saveChatMsgs() {
    try {
      // ⚠️ cid·rid 를 반드시 함께 저장한다(2026-09-22 배지 버그 수정).
      //   cid = 다른 기기에서 온 대화 줄의 서버 행 id. 이게 저장 안 되면 앱 재시작 후 hasChatRow(cid)
      //   dedupe 가 전부 실패해, 부팅 때 도는 loadChatSync 가 「이미 본 대화」를 새 소식으로 다시 세어
      //   chatUnseen 이 부풀고 안 읽은 게 0인데도 배지가 계속 「9+」로 남았다. rid 는 삭제 tombstone(rowIdOf)용.
      var slim = chatMsgs.filter(function (m) { return m.role !== 'typing'; }).slice(-120)
        .map(function (m) { return m.role === 'me'
          ? { role: 'me', text: m.text, ts: m.ts, id: m.id, token: m.token, answered: !!m.answered, files: m.files || null, up: !!m.up, vin: !!m.vin, uid: m.uid || null, cid: m.cid || null, rid: m.rid || null, remote: !!m.remote, opus: !!m.opus, waitFrom: m.waitFrom || null, via: m.via || null, rq: m.rq || null, nosrv: !!m.nosrv, srv: !!m.srv, disp: m.disp || null }
          : { role: 'k', text: m.text, ts: m.ts, files: m.files || null, bid: m.bid || null, vurl: m.vurl || null, uid: m.uid || null, notice: !!m.notice, cid: m.cid || null, rid: m.rid || null, vtts: !!m.vtts, vplayed: !!m.vplayed, fe: m.fe || null }; });   // v8.3: vtts·vplayed
      localStorage.setItem(CHAT_MSGS_KEY, JSON.stringify(slim));
    } catch (e) {}
  }
  // 각 말풍선을 지목·삭제하기 위한 안정적 고유 id(없으면 만들어 준다)
  function msgUid(m) {
    if (!m.uid) m.uid = 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    return m.uid;
  }
  // 대표님이 지운 케이 방송(bid) 무덤 — list_office_pushes가 다시 내려줘도 안 그리게
  function loadDeletedBids() {
    try { var a = JSON.parse(localStorage.getItem(DELETED_BIDS_KEY) || '[]'); return Array.isArray(a) ? a : []; }
    catch (e) { return []; }
  }
  function saveDeletedBids() {
    try { localStorage.setItem(DELETED_BIDS_KEY, JSON.stringify(deletedBids.slice(-1000))); } catch (e) {}
  }
  function isDeletedBid(bid) { return !!bid && deletedBids.indexOf(bid) !== -1; }
  // v4.0: 「전체 삭제」는 이 시각 이전 서버 대화/방송을 이 기기서 다시 안 그리게 하는 경계(로컬 뷰 정리).
  //   개별 삭제(deletedBids tombstone)와 달리, 갯수 제한 없이 옛 이력 전체를 한 번에 가린다.
  var CHAT_CLEARED_KEY = 'smart_chat_cleared_before';
  function getChatClearedBefore() { try { return localStorage.getItem(CHAT_CLEARED_KEY) || ''; } catch (e) { return ''; } }
  function isBeforeCleared(ts) { var c = getChatClearedBefore(); return !!c && !!ts && ts <= c; }
  // v4.2: 안읽음 배지 전용 '이미 본' 경계(시각). localStorage 에 epoch millis 로 굳혀 앱을 껐다 켜도 유지.
  //   ▷ 왜 필요한가(v4.1 cid/rid 영속화로도 +9 가 안 없어진 진짜 이유):
  //     · 배지 홍수의 주 출처는 「케이 방송」(건강문진·매시간알림·브리핑) = loadOfficePushes 경로다.
  //       이 경로 dedupe 는 hasBroadcast(bid) 인데, 앱 시작 시 chatMsgs 는 saveChatMsgs 가 남긴 최근
  //       120개뿐이라, 120개 밖으로 밀려난 옛 방송은 dedupe 를 못 타 매 재시작마다 새로 세어졌다.
  //     · v4.1 이 손댄 cid/rid 는 다른 경로(loadChatSync)용이고, 그마저도 같은 120개 윈도 한계가 있다.
  //   ▷ 해법: id(bid/cid) 대신 '시각'으로 판정한다. 이 경계 이하 ts 는 '이미 본 것'으로 보고 배지에서
  //     제외한다(대화 내용 표시는 그대로). 경계는 앞으로만 전진(단조 증가). 업데이트 첫 실행 때 '지금'을
  //     한 번 심어 두면, 그전에 쌓인 모든 방송·대화는 '본 것'이 되어 배지가 깨끗해진다(1회성 정리).
  var CHAT_SEEN_HW_KEY = 'smart_chat_seen_hw';
  function getSeenHW() { try { var v = localStorage.getItem(CHAT_SEEN_HW_KEY); var n = v ? parseInt(v, 10) : 0; return (n && !isNaN(n)) ? n : 0; } catch (e) { return 0; } }
  function setSeenHW(v) {
    var n = (typeof v === 'number') ? v : Date.parse(v);
    if (!n || isNaN(n)) return;
    try { var cur = getSeenHW(); if (n > cur) localStorage.setItem(CHAT_SEEN_HW_KEY, String(n)); } catch (e) {}
  }
  function isSeenTs(ts) { var h = getSeenHW(); if (!h) return false; var n = Date.parse(ts); return !!n && !isNaN(n) && n <= h; }
  /* ===================== (O-0201) 읽음 기준 기기 간 공유 =====================
   * 대표님: 「폰과 PC판이 한쪽에서 읽고 나면 공유해야 하는데, 오랜만에 PC판을 켜면 채팅에 숫자가 쌓여 있다」.
   * 원인: 위 '이미 본 경계'(smart_chat_seen_hw)가 기기마다 따로라, 폰에서 읽은 것을 PC판은 모른다.
   * 해법: 같은 경계를 서버 한 줄(k_read_state · 연동 암호 RPC)에도 두고 기기들이 함께 쓴다. 새 화면·버튼 없음.
   *  · 올리기(readNote): 채팅 화면을 「실제로 보고 있을 때」(readPresent) 그려진 메시지 중 서버가 매긴 시각이 가장 늦은 것.
   *      기기 시계(Date.now())는 올리지 않는다 → 시계가 다른 기기끼리도 안전. 서버는 더 클 때만 받아들인다(뒤로 안 감).
   *  · 받기(readPull): 앱 시작(방송·대화를 세기 '전에' 먼저) · 화면이 보이는 동안 30초마다 · 앱/홈 복귀 즉시(v7.7 조회에 얹음).
   *      받은 값이 이 기기 경계보다 늦으면 경계를 그만큼 당기고, 안읽음 수를 「그 뒤에 온 것」만으로 다시 센다(내려가기만 함).
   *  · 이 기기 경계 = 기기 자체 기준과 서버 기준 중 더 늦은 것(setSeenHW 가 큰 값만 받음) — 기기 자체 기준은 예전 그대로 둔다.
   *  · 서버 SQL 미적용(404)·암호 없음·통신 실패·오프라인 → 아무것도 하지 않음 = 예전(기기별 기준) 그대로(404 는 10분 뒤 다시 확인).
   *  · 옛 APK(v8.9 이하)는 이 RPC 를 모른다 → 그 기기는 예전처럼, 새 버전 기기끼리만 맞춘다.
   * 「실제로 보고 있다」 판정(readPresent):
   *  · 폰(APK): 화면이 켜져 있고 앱이 앞에 있을 때(폰은 안 보면 화면이 꺼진다).
   *  · PC판: 창이 보이고 + 이 창이 선택돼 있고 + 최근 5분 안에 마우스·키보드를 만졌을 때.
   *      24시간 켜 둔 PC에 채팅 화면이 떠 있기만 한 것은 「읽음」이 아니다(그러면 폰의 새 소식 표시가 전부 사라진다). */
  var READ_GATE_MS = 2500;         // 시작·정기 조회 때 서버 읽음 기준을 기다려 주는 한도(넘으면 예전처럼 먼저 진행)
  var READ_ACTIVE_MS = 5 * 60 * 1000;
  var readSrvMs = 0;               // 서버가 알려 준 읽음 기준(ms)
  var readLoadedMs = 0;            // 이 기기가 받아 온 메시지의 「서버 시각」 중 가장 늦은 것(ms) — 보고 있을 때 그려지면 읽음 후보
  var readCandMs = 0;              // 서버에 올릴 후보(ms)
  var readActAt = 0;               // (PC판) 마지막으로 마우스·키보드를 만진 때
  var READ_RETRY_MS = 10 * 60 * 1000;   // 서버에 함수가 없다고(404) 나오면 10분 쉬었다 다시 물어본다(SQL 적용·되돌림과 앱 실행 순서가 엇갈려도 스스로 맞춰짐)
  var readMissAt = 0, readPulling = false, readPullAt = 0, readPushing = false, readPushT = 0, readFailAt = 0;
  function readNative() { try { var C = window.Capacitor; return !!(C && C.isNativePlatform && C.isNativePlatform()); } catch (e) { return false; } }
  // 「at 으로부터 ms 안쪽인가」 — 기기 시계가 뒤로 맞춰져(자동 시각 보정 등) 차이가 음수가 되면 '안쪽 아님'으로 본다(쉬는 시간이 끝없이 늘어나지 않게).
  function readWithin(at, ms) { var d = Date.now() - at; return !!at && d >= 0 && d < ms; }
  function readSyncOn() { return !!(!readWithin(readMissAt, READ_RETRY_MS) && window.OfficeBridge && OfficeBridge.getChatRead && OfficeBridge.markChatRead && getSyncPass()); }
  function readTsMs(ts) { if (typeof ts === 'number') return ts > 0 ? ts : 0; var n = ts ? Date.parse(ts) : NaN; return isNaN(n) ? 0 : n; }
  function readLoaded(ts) { var ms = readTsMs(ts); if (ms > readLoadedMs) readLoadedMs = ms; }
  function readPresent() {
    if (document.hidden || liveAppActive === false) return false;
    if (readNative()) return true;
    var focus = true; try { if (document.hasFocus) focus = document.hasFocus(); } catch (e) {}
    return focus && readWithin(readActAt, READ_ACTIVE_MS);
  }
  // 경계(hw) 뒤에 온 안읽음 수 — 서버에 있는 케이 말풍선(방송·답) 1건씩 + 아직 답이 없는 다른 기기 질문. 알림(notice)은 예전처럼 제외.
  //   · 시각은 서버가 매긴 것으로 잰다: 방송·다른 기기 대화는 ts 가 곧 서버 시각, 이 기기에서 묻고 받은 답은 sts(readStampOwn 이 달아 줌, 없으면 도착 시각).
  //   · 이 기기에만 있는 안내 말풍선(「전송이 안 됐어요」 등 — 서버 행 없음)은 세지 않는다(다른 기기에서 읽을 수 없는 것이라 숫자가 안 내려가게 된다).
  function chatUnreadAfter(hw) {
    var n = 0, kc = {}, i, m;
    for (i = 0; i < chatMsgs.length; i++) { m = chatMsgs[i]; if (m && m.role === 'k' && m.cid) kc[m.cid] = 1; }
    for (i = 0; i < chatMsgs.length; i++) {
      m = chatMsgs[i];
      if (!m || m.notice || (m.sts || m.ts || 0) <= hw) continue;
      if (m.role === 'k') { if (m.bid || m.cid || m.rid) n++; }
      else if (m.role === 'me' && m.remote && !(m.cid && kc[m.cid])) n++;
    }
    return n;
  }
  // 지금 경계 기준으로 안읽음을 다시 세어, 줄었으면 반영한다. 숫자는 「내려가기만」 한다(서버 기준 때문에 안읽음이 새로 생기지 않게).
  function readRecount() {
    var n = chatUnreadAfter(getSeenHW());
    if (n < chatUnseen) { chatUnseen = n; updateChatBadge(); }   // 홈 케이 말풍선·바탕화면 위젯까지 함께 내려간다
  }
  // 이 기기에서 묻고 받은 답은 「도착한 때의 기기 시계」로 적혀 있다 → 서버가 그 대화 줄에 매긴 시각(row.ts)을 sts 로 달아 둔다.
  //   (대화 동기화가 이 기기 것이라 건너뛰는 줄에서 부른다. 달라진 것이 있으면 true)
  function readStampOwn(row, own) {
    var ms = readTsMs(row.ts), m = own[row.id];
    if (!ms || !m || m.sts === ms) return false;
    m.sts = ms; return true;
  }
  function readOwnAnswers() {                      // 이 기기에서 물은 질문의 행 id → 그 답 말풍선
    var o = {}, i, m;
    for (i = 0; i < chatMsgs.length; i++) { m = chatMsgs[i]; if (m && m.role === 'k' && m.rid && !m.cid && !m.bid) o[m.rid] = m; }
    return o;
  }
  // 서버 읽음 기준을 이 기기에 반영.
  function readApply(iso) {
    var ms = readTsMs(iso); if (!ms) return;
    if (ms > readSrvMs) readSrvMs = ms;
    if (ms <= getSeenHW()) return;
    setSeenHW(ms);
    if (getSeenHW() < ms) return;                  // 저장 실패(사생활 보호 창 등) → 손대지 않음(예전 동작)
    readRecount();
  }
  function readNote(ts) {                          // 부르는 쪽이 「채팅을 보고 있음」(readPresent)을 확인한 뒤 부른다
    var ms = readTsMs(ts); if (!ms) return;
    if (ms > readCandMs) readCandMs = ms;
    readPushSoon();
  }
  function readPushSoon() {
    if (readPushT || !readSyncOn() || readCandMs <= readSrvMs) return;
    readPushT = setTimeout(function () { readPushT = 0; readPush(); }, 1200);   // 잇달아 오는 메시지는 한 번에 올림
  }
  function readPush() {
    if (readPushing || !readSyncOn() || readCandMs <= readSrvMs) return;
    if (readWithin(readFailAt, 20000)) return;     // 방금 실패했으면 20초 쉼(다음 정기 조회 때 다시)
    readPushing = true;
    var sent = readCandMs;
    OfficeBridge.markChatRead(new Date(sent).toISOString(), getSyncPass(), readNative() ? 'phone' : 'pc').then(function (d) {
      readPushing = false;
      if (d && d.seen_upto) readApply(d.seen_upto);
      if (readSrvMs < sent && readCandMs <= sent) readCandMs = readSrvMs;   // 서버가 값을 깎았으면 그 후보는 버림(되풀이 전송 방지)
      if (readCandMs > readSrvMs) readPushSoon();  // 그사이 더 읽었으면 이어서
    }).catch(function (e) {
      readPushing = false;
      if (e && e.notready) readMissAt = Date.now();   // 서버 SQL 미적용 → 예전 방식(10분 뒤 다시 확인)
      else readFailAt = Date.now();                // 인터넷 끊김·암호 문제 등 → 후보는 그대로 두고 나중에 다시
    });
  }
  // done 이 있으면 서버 값을 받은 뒤(늦으면 READ_GATE_MS 뒤) 꼭 한 번 부른다 — 방송·대화를 세기 「전에」 기준부터 맞추려는 용도.
  function readPull(done) {
    var fin = function () { if (done) { var d = done; done = null; d(); } };
    if (!readSyncOn()) { fin(); return; }
    if (readPulling && readWithin(readPullAt, 20000)) { fin(); return; }
    readPulling = true; readPullAt = Date.now();
    var cap = done ? setTimeout(fin, READ_GATE_MS) : 0;
    OfficeBridge.getChatRead(getSyncPass()).then(function (d) {
      readPulling = false; if (cap) clearTimeout(cap);
      if (d && d.seen_upto) readApply(d.seen_upto);
      fin();
      readPushSoon();                              // 올리지 못하고 남은 후보가 있으면 이어서
    }).catch(function (e) {
      readPulling = false; if (cap) clearTimeout(cap);
      if (e && e.notready) readMissAt = Date.now();
      fin();
    });
  }
  // (PC판) 마우스·키보드를 만지면 「보고 있음」. 그때 채팅이 열려 있고 아직 올리지 않은 것이 있으면 올린다.
  function readActivity() {
    readActAt = Date.now();
    if (readLoadedMs > readCandMs && readLoadedMs > readSrvMs && isOpen(chatView) && !chatSearchOn && readPresent()) readNote(readLoadedMs);
  }
  try {
    ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart'].forEach(function (ev) { window.addEventListener(ev, readActivity, { passive: true }); });
  } catch (e) {}
  /* ---- 채팅 첨부 파일 유틸(업로드·다운로드 공용 렌더) ---- */
  function fmtBytes(b) { b = b || 0; if (b < 1024) return b + 'B'; if (b < 1024 * 1024) return Math.round(b / 1024) + 'KB'; return (Math.round(b / 1024 / 1024 * 10) / 10) + 'MB'; }
  function fileKindOf(mime, name) {
    var m = (mime || '').toLowerCase(), n = (name || '').toLowerCase();
    if (/^image\//.test(m) || /\.(jpg|jpeg|png|gif|webp|bmp|heic|heif)$/.test(n)) return 'image';
    if (/^video\//.test(m) || /\.(mp4|mov|avi|mkv|webm|m4v|3gp)$/.test(n)) return 'video';
    return 'document';
  }
  function attachIcon(f) { var k = f.kind || fileKindOf(f.mime, f.name); return k === 'image' ? 'i-image' : k === 'video' ? 'i-video' : 'i-note'; }
  /* v9.95(O-0823) 문서 뷰어에서 뒤로 가면 「문서 고르기」가 아니라 문서를 눌렀던 화면으로 — 채팅 [문서 보기]·[⬇ 다운로드] 뒤 자동 열기·정리본 [문서 보기]/[✏️ 고치기]는 채팅의 그 자리(보던 말풍선의 화면 위치)로, 공유함 [문서 보기]·[⬇ 다운로드]는 공유함으로.
   *   누른 쪽이 att.from 을 명시해 넘긴다(docFromHere) — 회의록 목록·실적·문서 화면에서 연 문서는 from 이 없어 예전과 같다(문서 고르기 → 홈). 뷰어 쪽 처리는 docviewer.js(leaveToOrigin).
   *   'off' 면 from 을 만들지 않는다 = v9.94 와 같다. */
  var DOC_BACK_TO_ORIGIN = 'on';
  function docFromHere(screen, el) {
    if (DOC_BACK_TO_ORIGIN !== 'on') return null;
    try {
      var bub = el && el.closest ? el.closest('.bubble[data-uid]') : null, uid = bub ? bub.getAttribute('data-uid') : '';
      if (screen === 'locker') return { screen: 'locker', uid: uid, view: null };
      return { screen: 'chat', uid: uid, view: chatCaptureView() };   // 누르는 순간 화면 맨 위에 보이던 말풍선과 그 화면 위치
    } catch (e) { return null; }
  }
  function docFromAlive(from) {      // 폰 다운로드가 끝나 문서를 여는 순간, 눌렀던 화면이 아직 열려 있나
    try { return !!from && isOpen(from.screen === 'locker' ? lockerView : (from.screen === 'credit' ? $('creditView') : (from.screen === 'jarvis' ? $('jarvisView') : chatView))); } catch (e) { return false; }   // O-1325: 리저브 방도 돌아갈 곳
  }
  function docBackTo(from) {         // 뷰어가 뒤로 → 눌렀던 화면으로(docviewer.js 의 leaveToOrigin 이 부른다). 갔으면 true, 못 갔으면 false(= 예전처럼 문서 고르기에 머묾)
    try {
      if (!from) return false;
      if (from.screen === 'locker') { openLocker(); return true; }
      if (from.screen === 'credit') { if (window.CreditChat && CreditChat.open) { CreditChat.open(); return true; } return false; }   // O-1325 v10.77: 리저브 방의 파일 카드에서 연 문서는 뒤로 = 그 방
      if (from.screen === 'jarvis') { if (window.JarvisChat && JarvisChat.open) { JarvisChat.open(); return true; } return false; }   // 12/16: 자비스 방 [받기]에서 연 문서는 뒤로 = 그 방
      if (from.screen === 'chat') {
        var v = from.view || (from.uid ? { uid: from.uid, top: chatHeadOffset() } : null);
        chatBackView = v; chatBackAt = Date.now(); chatBackUntil = chatBackAt + 6000;
        openChat();
        return true;
      }
    } catch (e) {}
    return false;
  }
  // 채팅이 열린 직후 몇 초 동안, 다시 그려질 때마다 문서를 누르던 때의 자리로 맞춘다(말풍선 높이가 추정값이라 한 번에 안 맞을 수 있어 늦게 한두 번 더). 손으로 움직이면 멈춘다.
  function chatBackApply() {
    chatRestoreView(chatBackView);
    [700, 1500].forEach(function (ms) {
      setTimeout(function () {
        if (chatBackView && Date.now() < chatBackUntil + 300 && chatUserTouchAt <= chatBackAt && isOpen(chatView) && chatLog && chatLog.querySelector('[data-uid="' + chatBackView.uid + '"]')) chatRestoreView(chatBackView);
      }, ms);
    });
  }
  /* v9.90(O-0809) 폰에서 [⬇ 다운로드]가 성공한 뒤 문서 파일(아래 isViewableDoc)이면 시스템 「열기」 대신 문서 뷰어(openDocFromChat)로 연다.
   *   폰은 한글·워드 등을 열 수 있는 앱이 없는 경우가 많아 저장만 되고 아무 일도 없던 것을 고친다. 문서가 아닌 파일(이미지·영상·APK·압축…)·PC판·실패한 다운로드는 그대로.
   *   'off' 면 v9.89 와 같다(저장 뒤 시스템 「열기」). */
  var DL_OPEN_VIEWER = 'on';
  var DOC_VIEW_EXTS = ['hwp', 'hwpx', 'doc', 'docx', 'rtf', 'xls', 'xlsx', 'csv', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'pdf'];
  function isViewableDoc(f) {
    if (!f || !f.url) return false;
    var k = f.kind || fileKindOf(f.mime, f.name);
    if (k === 'image' || k === 'video') return false;
    var ext = ((String(f.name || '').split('.').pop()) || '').toLowerCase();
    if (DOC_VIEW_EXTS.indexOf(ext) !== -1) return true;
    return /pdf|word|excel|spreadsheet|presentation|officedocument|hwp/i.test(f.mime || '');
  }
  /* (O-0217) 길 안내 칩 — 케이가 「○○까지 길 안내」에 답하며 붙인 목적지. 누르면 네이버 지도(today-card.js openRoute).
   *   좌표가 있으면 [대중교통]·[도보]·[자동차] 세 갈래로 바로 길찾기, 없으면 [네이버 지도에서 찾기] 하나(도착 → 길찾기 한 번 더). */
  var NAV_LABEL = { 'public': '대중교통', 'walk': '도보', 'car': '자동차' };
  function navChip(f) {
    var n = f.nav, data = ' data-nav="' + esc(JSON.stringify(n)) + '"';
    var title = '<svg><use href="#i-route"/></svg><span class="an">' + esc((n.name || n.dest) + ' 길찾기') + '</span>';
    var html;
    if (n.lat != null && n.lng != null) {
      // 장소 이름표(누르는 곳 아님) + 세 갈래 버튼 — 같은 일을 하는 버튼을 둘 두지 않는다(기능 중복 금지)
      html = '<div class="attach navtitle">' + title + '</div>' +
        '<div class="navmodes">' + ['public', 'walk', 'car'].map(function (k) {
          return '<button type="button" class="attach-dl navgo' + (k === (n.mode || 'public') ? ' on' : '') + '"' + data +
            ' data-nav-mode="' + k + '">' + NAV_LABEL[k] + '</button>';
        }).join('') + '</div>' +
        (n.addr ? '<small class="navhint">' + esc(n.addr) + ' — 장소가 맞는지 확인하고 출발하십시오</small>' : '');
    } else {
      html = '<button type="button" class="attach navgo"' + data + ' data-nav-mode="">' + title + '<span class="asz">네이버 지도</span></button>' +
        '<small class="navhint">지도에서 장소를 고른 뒤 [도착] → 길찾기를 누르십시오</small>';
    }
    return '<div class="attachitem navitem">' + html + '</div>';
  }
  function navChipClick(ev) {
    var b = ev.target.closest ? ev.target.closest('.navgo[data-nav]') : null;
    if (!b) return false;
    var nav = null;
    try { nav = JSON.parse(b.getAttribute('data-nav') || 'null'); } catch (e) {}
    if (!nav || !window.TodayCard || !TodayCard.openRoute) { toast('지도를 열지 못했습니다 — 다시 눌러 주십시오.'); return true; }
    TodayCard.openRoute(nav, b.getAttribute('data-nav-mode') || '');
    return true;
  }
  function attachChips(files, isUp) {
    if (!files || !files.length) return '';
    return '<div class="attachlist">' + files.map(function (f) {
      if (f && f.kind === 'nav' && f.nav) return navChip(f);    // (O-0217) 케이 답의 길 안내 칩
      if (f && f.kind === 'scanack' && f.scanack) return scanackChip(f);    // v9.32: 영수증 «맞나요?» 단추 줄(RECEIPT_ACK 'off' 면 아무것도 그리지 않는다)
      var sz = f.size ? '<span class="asz">' + esc(fmtBytes(f.size)) + '</span>' : '';
      var attrs = (!isUp && f.url) ? (' data-att-url="' + esc(f.url) + '" data-att-name="' + esc(f.name || '파일') + '"') : ' disabled';   // 이름: v7.9 폰에서 칩을 눌렀을 때 저장으로 보낼지 판정
      var chip = '<button type="button" class="attach' + (isUp ? ' up' : '') + '"' + attrs + '>' +
        '<svg><use href="#' + attachIcon(f) + '"/></svg><span class="an">' + esc(f.name || '파일') + '</span>' + sz + '</button>';
      // 케이가 보낸 문서(하향)면 [문서 보기] 버튼을 함께 — 폰에서 PC와 똑같이 열람
      var moTag = (!isUp && MTG_OUT_ON === 'on' && window.MtgOut) ? MtgOut.tagFor(f.name) : '';   // (O-0626) 맞춤 정리본 이름표
      if (moTag) chip = '<small class="mo-tag">' + esc(moTag) + '</small>' + chip;
      if (!isUp && isViewableDoc(f)) {
        chip += '<button type="button" class="attach-view" data-view-url="' + esc(f.url) +
          '" data-view-name="' + esc(f.name || '문서') + '" data-view-mime="' + esc(f.mime || '') + '">' +
          '<svg><use href="#i-doc"/></svg>문서 보기</button>';
        if (moTag) chip += '<button type="button" class="attach-view mo-fix" data-mo-fix="1" data-view-name="' + esc(f.name || '문서') +
          '" data-mo-url="' + esc(f.url) + '" data-view-mime="' + esc(f.mime || '') + '">✏️ 고치기</button>';   // (O-0626) 뷰어를 열고 곧바로 [✏️ 고치기](O-0544 수정 요청)
      }
      // 받은 파일(url 있음)이면 [다운로드] — 기기 다운로드 폴더로 저장(안드로이드·PC 공용, 2026-09-21)
      if (!isUp && f.url) {
        var dlV = (DL_OPEN_VIEWER === 'on' && isViewableDoc(f)) ? ('" data-dl-viewer="1" data-dl-mime="' + esc(f.mime || '')) : '';   // v9.90(O-0809)
        chip += '<button type="button" class="attach-dl" data-dl-url="' + esc(f.url) +
          '" data-dl-name="' + esc(f.name || '파일') + dlV + '">⬇ 다운로드</button>';
      }
      return '<div class="attachitem">' + chip + '</div>';
    }).join('') + '</div>';
  }
  /* 첨부 파일을 기기 다운로드 폴더로 저장(채팅·공유함 공용 · 2026-09-21).
   * fetch → Blob → <a download> 방식: PC(PWA)는 곧장 다운로드 폴더에 저장되고,
   * 안드로이드(Capacitor WebView)는 blob 다운로드를 WebView 가 받아 다운로드 폴더에 저장한다.
   * CORS 등으로 fetch 가 막히면 새 탭으로 열어(브라우저에서 저장) 최소한 파일에 닿게 한다(폴백). */
  // v6.3: 저장 파일명 — 원래 이름을 그대로 쓰되 윈도·안드로이드가 못 쓰는 글자(\ / : * ? " < > | 제어문자)만 '_'로,
  //   끝의 점·공백 제거, 너무 길면 확장자를 살리고 앞부분을 줄인다(한글·공백·괄호·대괄호·이모지는 그대로).
  function safeDownloadName(name) {
    var n = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim();
    if (!n) n = 'download';
    if (n.length > 150) {
      var dot = n.lastIndexOf('.'), ext = (dot > 0 && n.length - dot <= 10) ? n.slice(dot) : '';
      n = n.slice(0, 150 - ext.length) + ext;
    }
    return n;
  }
  /* v6.7(2026-09-29, O-0088): 폰(네이티브 앱)에서는 blob 방식이 실제 파일을 만들지 못한다.
   *   안드로이드 WebView 에는 <a download href="blob:"> 를 받아 줄 다운로드 처리기가 없어서, 예전엔
   *   "다운로드 폴더에 저장했어요"만 뜨고 파일은 없었다(거짓 성공). → 폰은 네이티브 FileDownload 플러그인
   *   (안드로이드 DownloadManager)으로 받는다: 실제 「다운로드」 폴더에 저장 · 저장 확인 뒤에만 성공 안내 ·
   *   APK 는 바로 설치 화면 · 실패하면 ① 웹페이지(브라우저)로 받기로 자동 전환. PC판(크롬)은 예전 그대로. */
  var APK_MIME = 'application/vnd.android.package-archive';
  var dlBusy = {};                 // 같은 파일 연타 방지(받는 중이면 한 번만)
  var dlProgHooked = false;
  var dlPendingInstall = null;     // 「이 출처 허용」 켜러 설정에 간 APK 다운로드 id — 앱으로 돌아오면 설치 화면을 다시 연다
  function isNativeApp() {
    var C = window.Capacitor;
    return !!(C && typeof C.isNativePlatform === 'function' && C.isNativePlatform());
  }
  // ① 웹페이지로 받기(브라우저로 넘김) — 공유함(공개 버킷) 주소면 ?download=원래이름 → 서버가 원래 이름으로 내려준다(v6.3)
  function openInBrowserForDownload(url, fname) {
    var fu = url;
    if (url.indexOf('/storage/v1/object/public/') !== -1 && !/[?&]download=/.test(url)) fu = url + (url.indexOf('?') === -1 ? '?' : '&') + 'download=' + encodeURIComponent(fname);
    return !!window.open(fu, '_blank');
  }
  function nativeDownload(url, fname, vopt) {   // vopt(v9.90, O-0809) = 저장 성공 뒤 문서 뷰어로 열 첨부({url,name,mime,kind}). 없으면 예전처럼 시스템 「열기」
    var FD = window.Capacitor.Plugins && window.Capacitor.Plugins.FileDownload;
    if (!FD) {                                     // 플러그인 없는 옛 빌드 → 웹페이지로 받기
      toast(openInBrowserForDownload(url, fname) ? '웹페이지로 연결했습니다 — 거기서 받아 주십시오.' : '다운로드에 실패했습니다 — 다시 눌러 주십시오.', 4000);
      return;
    }
    if (dlBusy[url]) { toast('이미 받는 중입니다 — 알림창에서 진행을 볼 수 있습니다.', 3000); return; }
    dlBusy[url] = true;
    if (!dlProgHooked && FD.addListener) {
      dlProgHooked = true;
      try { FD.addListener('progress', function (p) { if (p && p.pct != null) toast('다운로드 중… ' + p.pct + '% (' + (p.name || '') + ')'); }); } catch (e) {}
    }
    var isApk = /\.apk$/i.test(fname);
    toast('다운로드 중… (' + fname + ')', 3000);
    FD.download({ url: url, name: fname, open: !vopt }).then(function (r) {
      delete dlBusy[url];
      var saved = (r && r.name) || fname, how = r && r.open;
      if (vopt) {
        var vo = vopt;
        if (vo.from && !docFromAlive(vo.from)) vo = { url: vo.url, name: vo.name, mime: vo.mime, kind: vo.kind };   // v9.95(O-0823): 받는 사이 다른 화면으로 갔으면 돌아갈 곳 표시 없이 예전처럼 열기(뒤로 가기가 엉뚱하게 채팅으로 가지 않게)
        toast('저장했습니다. 뷰어로 엽니다.', 3000, true); openDocFromChat(vo); return;
      }   // v9.90(O-0809): 저장이 확인된 뒤에만(실패는 아래 catch — 뷰어를 열지 않는다)
      if (how === 'need_permission') {             // 처음 한 번: 스마트비서에 「이 출처 허용」이 꺼져 있음 → 설정 화면이 열려 있다
        dlPendingInstall = r.id;
        toast('다운로드 폴더에 저장했습니다(' + saved + '). 설치하려면 「이 출처 허용」을 켜고 돌아오십시오 — 설치 화면을 바로 열어 드리겠습니다.', 7000);
      } else if (how === 'opened') {
        toast('다운로드 폴더에 저장했습니다(' + saved + ')' + (isApk ? ' — 설치 화면을 열었습니다.' : '.'), 4000);
      } else {
        toast('다운로드 폴더에 저장했습니다(' + saved + '). 「내 파일 › 다운로드」에서 열어 주십시오.', 5000);
      }
    }).catch(function (e) {
      delete dlBusy[url];
      if (e && e.code === 'CANCELLED') { toast('다운로드를 취소했습니다.'); return; }
      // 앱 저장이 안 되면 ① 웹페이지로 받기로 자동 전환(서버 파일은 그대로라 브라우저로는 받아진다)
      //   v7.9: 왜 안 됐는지도 함께 알린다(예전엔 사유를 버렸다).
      var why = dlFailReason(e);
      toast(openInBrowserForDownload(url, fname) ? why + ' — 웹페이지로 연결했습니다. 거기서 받아 주십시오.' : why + ' — 다시 눌러 주십시오.', 8000);
    });
  }
  // 설정에서 「이 출처 허용」을 켜고 앱으로 돌아오면 → 받아 둔 APK 설치 화면을 한 번 더 연다(다시 받지 않음)
  function retryPendingInstall() {
    if (dlPendingInstall == null) return;
    var FD = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.FileDownload;
    var id = dlPendingInstall; dlPendingInstall = null;
    if (!FD || !FD.open) return;
    FD.open({ id: String(id), mime: APK_MIME, askPermission: false }).then(function (r) {
      if (r && r.open === 'opened') toast('설치 화면을 열었습니다.', 3000);
      else if (r && r.open === 'need_permission') toast('「이 출처 허용」이 아직 꺼져 있습니다. 켠 뒤 [⬇ 다운로드]를 다시 눌러 주십시오(파일은 다운로드 폴더에 있습니다).', 7000);
      else toast('파일은 다운로드 폴더에 있습니다 — 「내 파일 › 다운로드」에서 눌러 설치해 주십시오.', 6000);
    }).catch(function () {});
  }
  if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App) {
    try { window.Capacitor.Plugins.App.addListener('appStateChange', function (st) { if (st && st.isActive) setTimeout(retryPendingInstall, 400); }); } catch (e) {}
  }
  /* v7.9 파일 이름 칩(누르면 여는 쪽) — 폰에서는 브라우저가 바로 보여 줄 수 있는 것(사진·영상·PDF·글·소리)만
   *   예전처럼 열고, 그 밖(APK·압축·한글·오피스 등)은 [⬇ 다운로드]와 같은 네이티브 저장으로 보낸다.
   *   예전엔 칩이 전부 크롬으로 넘어가 APK 가 「유해 파일」 확인·크롬의 별도 출처 허용에 걸렸다(앱 저장은 [⬇ 다운로드]만 탔다).
   *   PC판(크롬·PWA)은 예전 그대로 연다. */
  var CHIP_OPEN_EXTS = ['pdf', 'txt', 'mp3', 'm4a', 'wav', 'ogg'];
  function openAttachmentChip(url, name) {
    if (!url) return;
    if (isNativeApp() && name) {
      var ext = ((String(name).split('.').pop()) || '').toLowerCase();
      if (fileKindOf('', name) === 'document' && CHIP_OPEN_EXTS.indexOf(ext) === -1) { downloadAttachment(url, name); return; }
    }
    var w = window.open(url, '_blank');
    if (!w) toast('파일을 열지 못했습니다 — 다시 눌러 주십시오.');
  }
  // v7.9 네이티브 저장 실패 사유(FileDownloadPlugin 의 오류 코드) → 쉬운 말. 괄호 안 코드는 소장에게 알려 줄 때 쓴다.
  //   FAILED_n 의 n = 안드로이드 DownloadManager 사유(1000번대) 또는 서버 응답 번호(HTTP), WAITING_n = 시작 전 대기 사유.
  function dlFailReason(e) {
    var code = String((e && e.code) || ''), m, n, why;
    if ((m = /^FAILED_(\d+)$/.exec(code))) {
      n = +m[1];
      why = n === 1006 ? '폰 저장 공간이 부족합니다'
        : (n === 1001 || n === 1007 || n === 1009) ? '폰에 파일을 쓰지 못했습니다'
        : (n === 1004 || n === 1008) ? '받는 중에 인터넷이 끊겼습니다'
        : (n === 403 || n === 400 || n === 404 || n === 410) ? '파일 주소가 만료됐거나 서버에 파일이 없습니다'
        : (n >= 500 && n < 600) ? '서버가 잠시 응답하지 않습니다'
        : '받는 중에 문제가 생겼습니다';
    } else if ((m = /^WAITING_(\d+)$/.exec(code))) {
      n = +m[1];
      why = n === 2 ? '인터넷 연결을 기다리다 시작하지 못했습니다'
        : n === 3 ? '큰 파일이라 폰이 와이파이를 기다리다 시작하지 못했습니다'
        : '폰이 다운로드를 시작하지 못하고 대기만 했습니다';
    } else {
      why = code === 'STALLED' ? '받다가 2분 넘게 멈춰 있었습니다'
        : code === 'INCOMPLETE' ? '파일이 끝까지 받아지지 않았습니다'
        : code === 'BAD_URL' ? '파일 주소가 올바르지 않습니다'
        : (code === 'NO_DM' || code === 'ENQUEUE_FAIL') ? '폰이 다운로드를 시작하지 못했습니다'
        : code === 'QUERY_FAIL' ? '다운로드 상태를 확인하지 못했습니다'
        : '앱에서 저장하지 못했습니다';
    }
    return why + (code ? '(' + code + ')' : '');
  }
  function downloadAttachment(url, name, opt) {   // opt.viewer = 채팅·공유함 [⬇ 다운로드]에서 온 문서 파일(v9.90, O-0809) — 폰은 저장 뒤 뷰어로 연다. 다른 호출(실적 탭·뷰어 고친 파일 받기)은 opt 없음 = 예전과 같음
    if (!url) return;
    var fname = safeDownloadName(name || (url.split('/').pop().split('?')[0]) || 'download');
    if (isNativeApp()) {   // v6.7: 폰 = 네이티브 저장
      var vopt = (opt && opt.viewer && DL_OPEN_VIEWER === 'on') ? { url: url, name: name || fname, mime: opt.mime || '', kind: 'document', from: opt.from || null } : null;
      nativeDownload(url, fname, vopt); return;
    }
    // ↓ PC판(크롬·PWA) — 예전 방식 그대로(fetch → Blob → <a download>, 크롬은 실제로 다운로드 폴더에 저장됨)
    toast('다운로드 중…');
    fetch(url).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
      .then(function (blob) {
        var bu = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = bu; a.download = fname; a.rel = 'noopener';
        document.body.appendChild(a); a.click();
        setTimeout(function () { try { document.body.removeChild(a); URL.revokeObjectURL(bu); } catch (e) {} }, 5000);
        toast('다운로드 폴더에 저장했습니다.');
      })
      .catch(function () {
        // 폴백: 브라우저로 열어 저장(공유함 공개 주소면 원래 이름으로 — openInBrowserForDownload)
        var w = openInBrowserForDownload(url, fname);
        toast(w ? '브라우저에서 저장해 주십시오.' : '다운로드에 실패했습니다 — 다시 눌러 주십시오.');
      });
  }
  function anyAwaiting() { return chatMsgs.some(function (m) { return m.role === 'me' && !m.answered && m.id && m.token; }); }
  // 이스케이프된 문자열에서 http/https URL을 파랑+밑줄 링크로. data-link엔 원래 URL(&amp;→&) 보관.
  function linkify(escaped) {
    return escaped.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]}"'])/g, function (m) {
      var raw = m.replace(/&amp;/g, '&').replace(/"/g, '%22');
      return '<a class="chatlink" data-link="' + raw + '" target="_blank" rel="noopener">' + m + '</a>';
    });
  }
  function chatText(s) {
    return linkify(esc(s))
      .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')   // **강조** → 굵게
      .replace(/\n/g, '<br>');
  }
  /* ---- 클립보드 복사(전체 복사) ---- */
  function copyToClipboard(text) {
    text = String(text == null ? '' : text);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast('복사됐습니다.'); }).catch(function () { fallbackCopy(text); });
    } else fallbackCopy(text);
  }
  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea'); ta.value = text;
      ta.style.position = 'fixed'; ta.style.top = '-1000px'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.focus(); ta.select();
      var ok = document.execCommand && document.execCommand('copy');
      document.body.removeChild(ta); toast(ok ? '복사됐습니다.' : '복사하지 못했습니다. 글자를 길게 눌러 직접 복사해 주십시오.');
    } catch (e) { toast('복사하지 못했습니다. 글자를 길게 눌러 직접 복사해 주십시오.'); }
  }
  // 말풍선 하나를 통째로 복사할 텍스트(본문 + 첨부 이름·링크)
  function msgCopyText(m) {
    var parts = [];
    if (m.text) parts.push(m.text);
    if (m.files && m.files.length) m.files.forEach(function (f) { parts.push((f.name || '파일') + (f.url ? (' ' + f.url) : '')); });
    if (!parts.length && m.vin) parts.push('(음성 메시지)');
    return parts.join('\n');
  }
  function chatScrollBottom() {
    // chatLog는 자체 높이 제약이 없어 실제로는 window(문서)가 스크롤된다 →
    // chatLog.scrollTop과 window 스크롤을 함께 맨 아래로 내린다(포커스는 건드리지 않음).
    var token = ++chatScrollSeq;                 // v5.9: 뒤늦게 도는 다른 스크롤 예약(새 메시지 위치 등)과 겹치지 않게
    function doScroll() {
      if (token !== chatScrollSeq) return;
      if (chatLog) chatLog.scrollTop = chatLog.scrollHeight;
      try { window.scrollTo(0, document.documentElement.scrollHeight); } catch (e) {}
    }
    // 레이아웃이 아직 반영되지 않았을 수 있어 한 프레임 뒤 실행 + 짧은 지연으로 한 번 더(이미지·첨부 등 늦게 커지는 콘텐츠 대비)
    requestAnimationFrame(function () { requestAnimationFrame(doScroll); });
    setTimeout(doScroll, 80);
  }
  /* ===================== v5.9 채팅 열림 위치 — 「새 메시지의 시작」에서 열기 (2026-09-25) =====================
   * 대표님 말씀: 새 메시지가 오면 그 메시지가 시작하는 위치에서 열려야 하는데 무조건 맨 아래에서 열려,
   *   다시 위로 올려 확인해야 하는 불편.
   * ▷ 안읽음 기준은 새로 만들지 않고 기존 '이미 본 경계'(smart_chat_seen_hw, getSeenHW)를 그대로 쓴다.
   *   채팅을 열 때(또는 앱으로 돌아올 때) 그 경계를 먼저 붙잡아 두고(chatAnchorHW), 그보다 늦게 온
   *   케이 말풍선·다른 기기에서 온 대화 중 첫 번째를 화면 위쪽(고정 헤더 바로 아래)에 맞춘다.
   *   알림(notice) 메시지는 안읽음 카운트에서 빠져 있으므로 여기서도 제외(기존 판정 유지).
   * ▷ 안 읽은 게 없으면 예전처럼 맨 아래.
   * ▷ 열고 나서 몇 초 동안(CHAT_ANCHOR_MS)은 서버 재구성·작업카드 갱신 등으로 다시 그려져도 같은 위치를
   *   다시 맞춘다. 대표님이 손으로 스크롤하면(터치·휠·키) 그 즉시 자동 맞춤을 멈춘다.
   * ▷ 보고 있는 중에 새 메시지가 오면: 맨 아래 근처였으면 새 메시지의 '시작'으로 부드럽게 이동,
   *   위로 올려 읽는 중이면 보던 말풍선 위치를 그대로 지킨다. 내가 보낸 직후엔 예전처럼 맨 아래.
   * ▷ 말풍선은 content-visibility:auto 라 화면 밖 높이가 추정값(52px)이다 → 한 번에 안 맞을 수 있어
   *   rAF·짧은 지연으로 몇 차례 재보정한다. */
  var CHAT_ANCHOR_MS = 5000;
  var chatScrollSeq = 0;           // 스크롤 예약 번호 — 새 예약이 오면 옛 예약(재보정)은 알아서 멈춘다
  var chatAnchorHW = 0;            // 열 때 붙잡은 '이미 본 경계'(epoch ms). 0이면 앵커 모드 아님
  var chatAnchorUntil = 0;         // 앵커 모드 유지 기한
  var chatAnchorArmedAt = 0;
  var chatAnchorKind = '';         // 'open'(열기·알림 탭) | 'resume'(앱 복귀)
  var chatNewDivUid = '';          // 「여기부터 새 메시지」 구분선을 붙일 말풍선 uid(이번 열람 동안 유지)
  var chatRenderedUids = null;     // 직전 렌더에 있던 말풍선 uid 맵(null=기준 없음 → 새 메시지 판정 안 함)
  var chatUserTouchAt = 0;         // 대표님이 마지막으로 직접 스크롤을 시작한 시각
  var chatBackView = null, chatBackAt = 0, chatBackUntil = 0;   // v9.95(O-0823) 문서 뷰어에서 뒤로 와 채팅이 열린 직후 — 문서를 누르던 때의 자리({uid, top}) · 돌아온 시각 · 맞춰 두는 기한
  function markChatUserScroll() { chatUserTouchAt = Date.now(); }
  try {
    window.addEventListener('touchstart', markChatUserScroll, { passive: true });
    window.addEventListener('wheel', markChatUserScroll, { passive: true });
    window.addEventListener('mousedown', markChatUserScroll, { passive: true });   // PC: 스크롤바 끌기
    window.addEventListener('keydown', function (e) {
      var k = e && e.key;
      if (k === 'PageUp' || k === 'PageDown' || k === 'ArrowUp' || k === 'ArrowDown' || k === 'Home' || k === 'End') markChatUserScroll();
    });
  } catch (e) {}
  function armChatAnchor(kind, hw) {
    // 알림 탭(open)과 앱 복귀(resume)는 거의 동시에 온다(순서 일정치 않음) → 이미 잡힌 앵커가 살아 있으면 더 이른 경계를 쓰고, 열기 쪽을 우선
    if (chatAnchorActive()) {
      if (chatAnchorHW && (!hw || chatAnchorHW < hw)) hw = chatAnchorHW;
      if (chatAnchorKind === 'open') kind = 'open';
    }
    chatAnchorKind = kind; chatAnchorHW = hw || 0;
    chatAnchorArmedAt = Date.now(); chatAnchorUntil = chatAnchorHW ? chatAnchorArmedAt + CHAT_ANCHOR_MS : 0;
    // 새 열람이면 옛 구분선·렌더 기준을 지운다(복귀는 보던 화면을 이어 가므로 그대로 두고, 새 안읽음이 있을 때만 구분선을 옮김)
    if (kind === 'open') { chatNewDivUid = ''; chatRenderedUids = null; }
  }
  function chatAnchorActive() {
    if (!chatAnchorHW || Date.now() > chatAnchorUntil) return false;
    if (chatUserTouchAt > chatAnchorArmedAt) { chatAnchorUntil = 0; return false; }   // 손으로 움직였으면 끝
    return true;
  }
  function isIncomingMsg(m) { return m.role === 'k' || (m.role === 'me' && !!m.remote); }
  function isUnreadSince(m, hw) { return !!hw && isIncomingMsg(m) && !m.notice && (m.ts || 0) > hw; }
  // (O-0124) 음성 대화 무대가 켜진 동안은 화면이 한 장으로 고정되고 대화 글만 chatLog 상자 안에서 스크롤된다
  //   (평소엔 지금처럼 window 가 스크롤). 아래 스크롤 도우미들은 이 한 가지만 갈라서 처리한다.
  function chatBoxMode() { return !!(chatView && chatLog && chatView.classList.contains('convo-on')); }
  function chatScrollByY(dy, smooth) {
    if (chatBoxMode()) {
      var t = Math.max(0, chatLog.scrollTop + dy);
      try { if (smooth && chatLog.scrollTo) chatLog.scrollTo({ top: t, behavior: 'smooth' }); else chatLog.scrollTop = t; }
      catch (e) { chatLog.scrollTop = t; }
      return;
    }
    var y = Math.max(0, (window.pageYOffset || 0) + dy);
    try { if (smooth) window.scrollTo({ top: y, behavior: 'smooth' }); else window.scrollTo(0, y); }
    catch (e) { try { window.scrollTo(0, y); } catch (e2) {} }
  }
  // 고정 헤더(.subbar, sticky) 아래로 말풍선 시작이 오도록 하는 위쪽 여백
  function chatHeadOffset() {
    if (chatBoxMode()) { try { return chatLog.getBoundingClientRect().top + 8; } catch (e) {} }   // (O-0124) 무대 아래 대화 상자 맨 위
    var h = 0;
    try {
      var sb = chatView && chatView.querySelector('.subbar');
      if (sb) h = (parseFloat(getComputedStyle(sb).top) || 0) + sb.offsetHeight;
    } catch (e) {}
    return h + 8;
  }
  function chatNearBottom() {
    if (chatBoxMode()) return (chatLog.scrollHeight - (chatLog.scrollTop + chatLog.clientHeight)) < 160;   // (O-0124)
    try {
      var de = document.documentElement;
      var y = window.pageYOffset || de.scrollTop || 0;
      return (Math.max(de.scrollHeight, document.body.scrollHeight) - (y + window.innerHeight)) < 160;
    } catch (e) { return true; }
  }
  // uid 말풍선(바로 위에 구분선이 있으면 구분선)의 시작을 헤더 아래에 맞춘다
  function chatScrollToUid(uid, smooth) {
    var token = ++chatScrollSeq, started = Date.now();
    function target() {
      var el = chatLog && chatLog.querySelector('[data-uid="' + uid + '"]');
      if (!el) return null;
      var row = el.closest ? el.closest('.krow') : null; if (row) el = row;   // v6.0: 케이 말풍선은 아바타 줄(krow) 기준
      var prev = el.previousElementSibling;
      return (prev && prev.classList && prev.classList.contains('chatnewdiv')) ? prev : el;
    }
    function go(sm) {
      if (token !== chatScrollSeq || chatUserTouchAt > started) return;
      var el = target(); if (!el) return;
      var dy = el.getBoundingClientRect().top - chatHeadOffset();
      if (Math.abs(dy) < 2) return;
      chatScrollByY(dy, sm);                      // (O-0124) 평소=window · 음성 대화 무대=대화 상자
    }
    requestAnimationFrame(function () { requestAnimationFrame(function () { go(!!smooth); }); });
    if (smooth) setTimeout(function () { go(false); }, 700);   // 부드러운 이동이 끝난 뒤 한 번만 보정
    else { setTimeout(function () { go(false); }, 80); setTimeout(function () { go(false); }, 250); setTimeout(function () { go(false); }, 600); }
  }
  // 위로 올려 읽는 중: 다시 그리기 전 보던 말풍선의 화면 위치를 기억했다가 그대로 되돌린다
  function chatCaptureView() {
    try {
      var off = chatHeadOffset(), bs = chatLog.querySelectorAll('.bubble[data-uid]');
      for (var i = 0; i < bs.length; i++) {
        var r = bs[i].getBoundingClientRect();
        if (r.bottom > off) return { uid: bs[i].getAttribute('data-uid'), top: r.top };
      }
    } catch (e) {}
    return null;
  }
  function chatRestoreView(v) {
    var token = ++chatScrollSeq, started = Date.now();
    function fix(first) {
      if (token !== chatScrollSeq || (!first && chatUserTouchAt > started)) return;
      var el = chatLog && chatLog.querySelector('[data-uid="' + v.uid + '"]'); if (!el) return;
      var dy = el.getBoundingClientRect().top - v.top;
      if (Math.abs(dy) >= 1) chatScrollByY(dy, false);   // (O-0124) 평소=window · 음성 대화 무대=대화 상자
    }
    fix(true);
    requestAnimationFrame(function () { fix(false); });
    setTimeout(function () { fix(false); }, 80);
    setTimeout(function () { fix(false); }, 250);
  }
  // 보고 있는 동안(화면이 켜져 있을 때만) 그려진 것까지 '본 것'으로 굳힌다 → 다음에 열 때 오판 방지
  function markChatSeenRendered() {
    if (document.hidden) return;
    var mx = 0;
    for (var i = 0; i < chatMsgs.length; i++) if ((chatMsgs[i].ts || 0) > mx) mx = chatMsgs[i].ts;
    if (mx) setSeenHW(mx);
    if (readLoadedMs && readPresent()) readNote(readLoadedMs);   // (O-0201) 다른 기기에도 「여기까지 읽음」 — 서버가 매긴 시각만 올린다
  }
  // 대표님 지시(2026-09-22, v4.3): 앞 답을 기다리는 중에도 다음 메시지를 '바로' 보낼 수 있어야 한다.
  //   각 질문은 고유 id/token 을 갖고, reconcileChat 이 질문마다 따로 poll 해 답을 그 질문에만 매칭한다.
  //   PC(chat_responder.py)도 pending 을 created_at 순(FIFO)으로 하나씩 처리하므로 여러 개가 동시에
  //   대기해도 순서·매칭이 엉키지 않는다 → 전송 버튼을 '대기 중'이라고 잠그지 않는다(항상 활성).
  function updateSendEnabled() { if (chatSend) chatSend.disabled = false; }
  // (O-0117, 2026-09-30 대표님 지시) 홈 케이 사진 위 숫자 배지 → 케이 말풍선.
  //   안읽음 카운트(chatUnseen)·알림(notice) 제외 규칙·OS 알림/앱아이콘 배지는 그대로 두고, 「보여 주는 방식」만 바꿨다.
  function updateChatBadge() {
    var b = $('chatBadge');                       // 옛 숫자 배지(구버전 화면 호환) — 있으면 늘 숨김
    if (b) b.style.display = 'none';
    renderKBubble();
  }
  /* ---- 홈 케이 말풍선 ----
   * 문구: 1건 = 소식 종류별(KChar.moodFor: 문제/완료/확인요청/그 밖), 여러 건 = 「새 메시지 N건」.
   *   같은 메시지에는 늘 같은 문구(메시지 시각으로 고름) → 다시 그려도 말이 바뀌지 않고, 메시지마다는 조금씩 다르다.
   * 미리보기: 가장 최근 안읽은 케이 메시지의 첫 줄(한 줄, 넘치면 …).
   * 얼굴: 그 메시지의 표정(EXPR_RULES)을 새 소식이 왔을 때 한 번 잠깐 보여 준다(KChar.setExpr flash).
   * 움직임: 처음 나타날 때 한 번만 부드럽게. 움직임 끔·절전·모션 감소 설정이면 애니메이션 없이 바로. */
  var K_BUBBLE_LINES = {
    news:    ['대표님, 보고드릴 게 하나 있습니다', '대표님, 새 소식 하나 가져왔습니다', '대표님, 전해 드릴 말씀이 있습니다'],
    done:    ['대표님, 맡기신 일 끝났습니다!', '대표님, 말씀하신 일 마쳤습니다!'],
    ask:     ['대표님, 확인해 주실 게 있습니다', '대표님, 여쭤볼 게 하나 있습니다'],
    problem: ['대표님, 말씀드릴 문제가 있습니다', '대표님, 잠깐 보셔야 할 일이 생겼습니다'],
    many:    ['대표님! 새 메시지 {n}건이 와 있습니다', '대표님, 읽지 않으신 메시지가 {n}건 있습니다']
  };
  var kBubbleKey = '', kBubbleSettleT = 0;       // 지금 말풍선이 가리키는 메시지(새 소식이 왔는지 판단) · 펼침 끝 타이머
  function kBubblePick(list, seed) {
    var h = 0, s = String(seed || '');
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return list[Math.abs(h) % list.length];
  }
  function kBubblePreview(m) {
    if (!m) return '';
    var lines = String(m.text || '').split('\n'), first = '';
    for (var i = 0; i < lines.length; i++) {
      var t = lines[i].replace(/\*\*/g, '').replace(/^\s*(#{1,6}\s+|[-*•·]\s+|>\s*)/, '').replace(/\s+/g, ' ').trim();
      if (t && !/^[-=_|:\s]+$/.test(t)) { first = t; break; }
    }
    if (!first && m.files && m.files.length) first = '📎 파일 ' + m.files.length + '개를 보냈습니다';
    else if (!first && m.vurl) first = '🔊 음성으로 답했습니다';
    return first.length > 80 ? first.slice(0, 80) + '…' : first;
  }
  // 가장 최근 안읽은 메시지(알림 제외): 케이 답을 먼저, 없으면 다른 기기에서 온 대화
  function kBubbleLatest() {
    var seen = getSeenHW(), k = null, any = null;
    for (var i = chatMsgs.length - 1; i >= 0; i--) {
      var m = chatMsgs[i];
      if (!m || m.notice || (m.ts || 0) <= seen) continue;
      if (!any) any = m;
      if (m.role === 'k') { k = m; break; }
    }
    return k || any;
  }
  function renderKBubble() {
    pushWidget(false);                            // v8.2(O-0157): 바탕화면 위젯도 같은 내용으로(값이 바뀔 때만 보냄)
    var wrap = $('kBubbleWrap'), btn = $('kBubble'); if (!wrap || !btn) return;
    var n = chatUnseen > 0 ? chatUnseen : 0;
    var vbtn = $('btnVoiceChat');
    try { var bg = $('khBarBadge'); if (bg) { bg.hidden = !n; bg.textContent = n > 99 ? '99+' : String(n || ''); } } catch (e) {}   // v9.54: 글자 줄의 안 읽은 건수
    var side = wrap.parentNode;                                   // v9.4 .kh-side — 말풍선이 뜨면 그 위의 「오늘 보고 한 줄」은 내린다
    var km = n ? kBubbleLatest() : null, cx = (cxUn && cxUn.n > 0) ? cxUn : null;
    if (cx && km && (km.ts || 0) > (Date.parse(cx.at) || 0)) cx = null;   // 케이 소식이 더 새 것이면 케이
    if (cx) wrap.setAttribute('data-src', 'codex'); else wrap.removeAttribute('data-src');
    if (!n && !cx) {
      clearTimeout(kBubbleSettleT);
      wrap.classList.remove('on', 'pop', 'settled'); btn.setAttribute('tabindex', '-1'); kBubbleKey = '';
      if (vbtn) vbtn.setAttribute('aria-label', '소장 K(케이)와 대화');
      if (side) side.classList.remove('bub-on');
      try { if (window.TodayCard && TodayCard.paintSay) TodayCard.paintSay(); } catch (e) {}
      return;
    }
    if (side) side.classList.add('bub-on');
    var m = km;
    if (cx) {                                     // Codex 답·파일 — 같은 말풍선 자리에 미리보기
      m = null; n = cx.n;
      if (vbtn && !(chatUnseen > 0)) vbtn.setAttribute('aria-label', '소장 K(케이)와 대화');
      var cf = cx.files || [];
      $('kBubbleTitle').textContent = n > 1 ? 'Codex 새 메시지 ' + n + '건이 와 있습니다' : (cf.length ? 'Codex가 파일을 보냈습니다' : 'Codex 답이 도착했습니다');
      var cp = kBubblePreview({ text: cx.reply, files: cf });
      var cpv = $('kBubblePrev'); cpv.textContent = cp; cpv.style.display = cp ? '' : 'none';
      btn.setAttribute('tabindex', '0');
      btn.setAttribute('aria-label', $('kBubbleTitle').textContent + (cp ? ' — ' + cp : '') + ' (눌러서 Codex 방 열기)');
      kBubbleKey = 'cx|' + cx.at + '|' + n;
      wrap.classList.add('on', 'calm', 'settled');
      return;
    }
    var mood = (m && m.role === 'k' && window.KChar && KChar.moodFor) ? KChar.moodFor(m.text || '') : { kind: 'news', expr: 'neutral' };
    var seed = m ? String(m.ts || '') + '|' + String(m.text || '').slice(0, 20) : 'n';
    var title = n > 1
      ? kBubblePick(K_BUBBLE_LINES.many, seed).replace('{n}', n > 99 ? '99+' : String(n))
      : kBubblePick(K_BUBBLE_LINES[mood.kind] || K_BUBBLE_LINES.news, seed);
    var prev = kBubblePreview(m);
    $('kBubbleTitle').textContent = title;
    var pv = $('kBubblePrev'); pv.textContent = prev; pv.style.display = prev ? '' : 'none';
    btn.setAttribute('tabindex', '0');
    btn.setAttribute('aria-label', title + (prev ? ' — ' + prev : '') + ' (눌러서 대화 열기)');
    if (vbtn) vbtn.setAttribute('aria-label', '소장 K(케이)와 대화 — 안 읽은 메시지 ' + n + '건');
    // 꼬리가 케이 얼굴 가운데를 가리키게(오브 위치 실측, 못 재면 CSS 기본값)
    try {
      var face = vbtn && vbtn.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
      if (face && face.width && wr.width) wrap.style.setProperty('--kbub-tail', Math.round(face.left + face.width / 2 - wr.left) + 'px');
    } catch (e) {}
    var key = seed + '|' + n;
    var firstShow = !wrap.classList.contains('on');
    var calm = !(window.KChar && KChar.motionOn && KChar.motionOn());
    wrap.classList.toggle('calm', calm);
    wrap.classList.add('on');
    if (firstShow && !calm) {                      // 나타날 때 한 번만(다시 그릴 때마다 흔들지 않음)
      wrap.classList.remove('pop', 'settled'); void wrap.offsetWidth; wrap.classList.add('pop');
      clearTimeout(kBubbleSettleT);                // 펼침이 끝난 뒤에야 그림자·꼬리를 밖으로 보이게(펼치는 동안은 잘라 둠)
      kBubbleSettleT = setTimeout(function () { if (wrap.classList.contains('on')) wrap.classList.add('settled'); }, 480);
    } else if (calm) wrap.classList.add('settled');
    if (key !== kBubbleKey) {
      var fresh = !!kBubbleKey || firstShow;       // 새 소식 → 그 표정을 잠깐
      kBubbleKey = key;
      if (window.KChar && KChar.setExpr && m && m.role === 'k') KChar.setExpr(mood.expr || 'neutral', fresh);
      // O-1087 순간 연출: 채팅이 닫혀 있을 때 방금 온 케이의 「작업 완료」 소식이면 손 하트 도장(제한·끄기는 k-moment.js)
      try { if (fresh && mood.kind === 'done' && m && m.role === 'k' && !m.notice && Date.now() - (m.ts || 0) < 120000 && window.KMoment) KMoment.fire('done'); } catch (e) {}
    }
  }
  window.addEventListener('resize', function () { if (chatUnseen > 0) renderKBubble(); });
  /* ---- Codex 방 안 읽은 수(v11.04) ---- 서버 smart_codex_unread(읽음 기준은 서버에 있어 폰·PC 가 같다), 마지막 값은 이 기기에 남겨 켜자마자 보인다.
   * 배지는 CSS(codex-chat.css, html[data-cxn])라 겉모습 5종의 Codex 단추에도 똑같이 붙는다. 미리보기는 케이 말풍선 자리를 함께 쓴다. */
  var CX_UN_KEY = 'smart_codex_unread', cxUn = { n: 0 }, cxSeq = 0;
  try { var cxSaved = JSON.parse(localStorage.getItem(CX_UN_KEY) || 'null'); if (cxSaved && cxSaved.n > 0) cxUn = cxSaved; } catch (e) {}
  function cxPaint() {
    var h = document.documentElement, n = cxUn.n > 0 ? cxUn.n : 0;
    if (n) { h.style.setProperty('--cxn', '"' + (n > 99 ? '99+' : n) + '"'); h.setAttribute('data-cxn', String(n)); }
    else { h.style.removeProperty('--cxn'); h.removeAttribute('data-cxn'); }
    var b = $('btnCodex'); if (b) b.setAttribute('aria-label', n ? 'Codex와 대화 — 안 읽은 메시지 ' + n + '건' : 'Codex와 대화');
    try { localStorage.setItem(CX_UN_KEY, JSON.stringify(cxUn)); } catch (e) {}
    renderKBubble();
    try { if (window.TodayCard && TodayCard.paintSay) TodayCard.paintSay(); } catch (e) {}
  }
  function cxRoomOpen() { var v = $('codexView'); return !!v && v.style.display !== 'none' && !document.hidden; }
  function cxPoll() {
    var p = getSyncPass();
    if (!p || document.hidden || cxRoomOpen() || document.documentElement.getAttribute('data-cxentry') !== 'on') return;
    var my = ++cxSeq;
    OfficeBridge.codexUnread(p).then(function (u) {
      if (my !== cxSeq || !u || (u.n === cxUn.n && u.at === cxUn.at)) return;
      cxUn = u; cxPaint();
    }).catch(function () {});                     // 못 불러오면 마지막 값을 그대로 둔다
  }
  function cxRead() {
    var p = getSyncPass(); if (!p) return;
    cxSeq++;
    if (cxUn.n) { cxUn = { n: 0 }; cxPaint(); }
    OfficeBridge.codexRead(p).catch(function () {});
  }
  /* ---- 대화 검색(순수 로컬 · 필터 방식) ----
   * 원본은 localStorage(chatMsgs). 검색어가 있으면 '일치하는 말풍선만' 남기고 일치 부분을 강조한다.
   * 닫으면(X) 전체 대화로 정확히 복귀. 대소문자 무시·부분일치. 서버 재조회 없음. */
  var chatSearchOn = false, chatSearchQuery = '';
  function msgMatches(m, q) {
    if ((m.text || '').toLowerCase().indexOf(q) !== -1) return true;
    if (m.files && m.files.length) {
      for (var i = 0; i < m.files.length; i++) {
        if ((m.files[i].name || '').toLowerCase().indexOf(q) !== -1) return true;
      }
    }
    return false;
  }
  function chatTextHL(s, q) {
    var out = esc(s);
    if (q) {
      var qe = esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      try { out = out.replace(new RegExp('(' + qe + ')', 'gi'), '<mark>$1</mark>'); } catch (e) {}
    }
    return linkify(out).replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
  }
  /* ---- v6.0 소장 「케이」 캐릭터: 말풍선 아바타·표정 ----
   * 표정 규칙은 js/k-character.js 의 EXPR_RULES 한 곳에만 있다(KChar.exprFor). */
  var kLastUidSeen = null;                        // 마지막 케이 답 uid(새 답장이 왔는지 = 표정 잠깐 보여주기)
  /* (O-0226) 말풍선 옆 동그란 얼굴: 기본은 미소 사진(KChar.avatarUrl 이 「평소」 자리에 미소를 돌려준다).
   *   걱정·생각 중 낱말이 든 답(죄송·보류·지연·확인 중…) 옆에서는 웃지 않는다 → 예전처럼 평소 사진(data-kraw).
   *   마지막 케이 답만 그 답의 표정 사진(applyKExpr — 예전 그대로). */
  function kRowCalm(m) {
    if (!m || !window.KChar) return false;
    var e = KChar.exprFor(m.text || '');
    return e === 'concern' || e === 'thinking';
  }
  function kRowHtml(start, bubbleHtml, extra, m) {
    var calm = kRowCalm(m);
    return '<div class="krow ' + (start ? 'kstart' : 'kcont') + (extra || '') + '"><div class="kavcol">' +
      (start ? '<img class="kav" data-kexpr="neutral"' + (calm ? ' data-kraw="1"' : '') + ' src="' +
        (window.KChar ? KChar.avatarUrl('neutral', null, calm) : '') + '" alt="케이" draggable="false">' : '') +
      '</div><div class="kcol">' + (start ? '<div class="kname">케이</div>' : '') + bubbleHtml + '</div></div>';
  }
  function applyKExpr(lastKMsg) {
    if (!window.KChar) return;
    var expr = lastKMsg ? KChar.exprFor(lastKMsg.text || '') : 'neutral';
    var rows = chatLog.querySelectorAll('.krow.kstart:not(.ktyping) img.kav');
    if (rows.length && lastKMsg) {
      var im = rows[rows.length - 1];
      im.setAttribute('data-kexpr', expr); im.removeAttribute('data-kraw'); im.setAttribute('src', KChar.avatarUrl(expr));
    }
    var uid = lastKMsg ? msgUid(lastKMsg) : '';
    var fresh = kLastUidSeen !== null && uid && uid !== kLastUidSeen;   // 처음 그릴 땐 깜짝 표정 없이
    kLastUidSeen = uid;
    KChar.setExpr(expr, fresh);
  }
  /* ---- O-0111 긴 메시지 접기(카톡 「전체 보기」) — 2026-09-30 대표님 지시 ----
   * 말풍선 본문(.bfold)이 20줄 높이를 넘으면 15줄까지만 보이게 접고, 아래 끝을 흐리게 + [전체 보기 ▼].
   *   누르면 그 자리에서 펼치고 [접기 ▲]로 다시 접는다. 잘라내는 게 아니다 — 전문은 DOM·저장본에 그대로.
   * ▷ 판정은 글자 수가 아니라 실제 그려진 높이(scrollHeight) — 줄바꿈 많은 짧은 글·폭 차이(폰/펼친 폴드/PC)를 그대로 반영.
   * ▷ 15줄 ≈ 폰(390px 폭) 화면 높이의 절반. 20줄 미만은 접지 않는다(몇 줄 숨기려고 버튼을 다는 건 오히려 번거로움).
   * ▷ 줄 수 기준이라 키보드가 올라와 화면 높이가 바뀌어도 접힘이 흔들리지 않는다(폭이 바뀔 때만 다시 잰다).
   * ▷ 펼친 말풍선은 chatFoldOpen(uid)에 기억 → 새 메시지·[이전 대화 더 보기]·다시 그리기 뒤에도 펼친 채 유지(앱을 끄면 초기화). */
  var CHAT_FOLD_SHOW_LINES = 15, CHAT_FOLD_MIN_LINES = 20;
  var chatFoldOpen = {};
  // 20줄이 '될 수도 있는' 글만 후보로 감싼다(한 줄 12자로 넉넉히 어림 = 좁은 폰에서도 놓치지 않게).
  //   짧은 글은 .bfold 조차 안 붙어 예전과 똑같이 그려지고, 높이 재기 비용도 없다. 진짜 판정은 applyChatFolds 의 실측.
  function chatFoldMaybe(s) {
    var ls = String(s).split('\n'), n = 0;
    for (var i = 0; i < ls.length; i++) { n += Math.max(1, Math.ceil(ls[i].length / 12)); if (n >= CHAT_FOLD_MIN_LINES - 1) return true; }
    return false;
  }
  var chatFoldCache = {};   // uid → 「폭|글자수」에서 잰 판정(true=접을 대상). 같은 폭이면 다시 그려도 재지 않는다(렉 방지)
  function applyChatFolds() {
    if (!chatLog || !chatLog.offsetHeight) return;      // 채팅 화면이 안 보일 땐 높이를 못 잰다 → 접지 않고 전부 보임(열 때 다시 그림)
    var els = chatLog.querySelectorAll('.bfold'), hit = [], need = [], bubs = [];
    if (!els.length) return;
    var w = chatLog.clientWidth;
    for (var c = 0; c < els.length; c++) {
      var ck = w + '|' + els[c].textContent.length, cv = chatFoldCache[els[c].getAttribute('data-fuid')];
      if (cv && cv.k === ck) { if (cv.f) hit.push(els[c]); } else need.push(els[c]);
    }
    if (need.length) {
      // ⚠️ 말풍선은 렉 방지로 content-visibility:auto(화면 밖은 안 그림)라, 방금 그린 말풍선은 폭이 내용 없이(≈52px)
      //   잡혀 높이가 수십 배로 부풀어 보인다(실측). → 처음 재는 말풍선만 잠깐 'visible'로 풀었다가 바로 되돌린다.
      for (var k = 0; k < need.length; k++) { bubs.push(need[k].closest('.bubble')); if (bubs[k]) bubs[k].style.contentVisibility = 'visible'; }
      var minH = (parseFloat(getComputedStyle(need[0]).lineHeight) || 24.8) * CHAT_FOLD_MIN_LINES;
      for (var i = 0; i < need.length; i++) {             // 읽기만 모아서(리플로우 1번)
        var big = need[i].scrollHeight > minH;
        chatFoldCache[need[i].getAttribute('data-fuid')] = { k: w + '|' + need[i].textContent.length, f: big };
        if (big) hit.push(need[i]);
      }
      for (var r = 0; r < bubs.length; r++) if (bubs[r]) bubs[r].style.contentVisibility = '';
    }
    if (!hit.length) return;
    var showH = Math.round((parseFloat(getComputedStyle(hit[0]).lineHeight) || 24.8) * CHAT_FOLD_SHOW_LINES);
    for (var j = 0; j < hit.length; j++) {                // 그다음 한꺼번에 쓰기
      var f = hit[j], open = !!chatFoldOpen[f.getAttribute('data-fuid')];
      f.style.setProperty('--fold-h', showH + 'px');
      f.classList.add('bfoldable');
      if (!open) f.classList.add('folded');
      f.insertAdjacentHTML('afterend', '<button type="button" class="bfoldbtn" aria-expanded="' + open + '">' + (open ? '접기 ▲' : '전체 보기 ▼') + '</button>');
    }
  }
  function toggleChatFold(btn) {
    var bub = btn.closest('.bubble'), f = bub && bub.querySelector('.bfold');
    if (!f) return;
    var uid = f.getAttribute('data-fuid'), fold = !f.classList.contains('folded');
    var before = btn.getBoundingClientRect().top;
    ++chatScrollSeq;                                     // 뒤늦게 도는 자동 스크롤 예약이 있으면 취소(화면이 튀지 않게)
    f.classList.toggle('folded', fold);
    if (fold) delete chatFoldOpen[uid]; else chatFoldOpen[uid] = 1;
    btn.textContent = fold ? '전체 보기 ▼' : '접기 ▲';
    btn.setAttribute('aria-expanded', String(!fold));
    // 펼칠 땐 위쪽이 그대로라 화면이 안 움직인다. 접을 땐 글이 위로 줄어드니 → 누른 버튼이 손가락 아래 그 자리에 있게 되돌린다.
    if (fold) { var dy = btn.getBoundingClientRect().top - before; if (Math.abs(dy) >= 1) try { window.scrollBy(0, dy); } catch (e) {} }
  }
  // 폭이 바뀌면(폴드 펼침·화면 회전·PC 창 크기) 줄 수가 달라지니 다시 그려 다시 잰다. 높이만 바뀌는 건(키보드) 무시.
  (function () {
    var lastW = window.innerWidth, t = 0;
    window.addEventListener('resize', function () {
      if (window.innerWidth === lastW) return;
      lastW = window.innerWidth; clearTimeout(t);
      t = setTimeout(function () { if (chatLog && isOpen(chatView) && !chatSearchOn) renderChat(); }, 250);
    }, { passive: true });
  })();
  function renderChat() {
    chatFx = null;
    try { renderChatInner(); } finally { try { callCaption(); } catch (e) {} }   // v9.6: 답이 올 때마다 전체 화면 자막도
    // v9.6(O-0387 2번) 채팅 보내기 움직임: 새로 그린 「뒤」에, 방금 보낸 말·방금 온 말·보낸 말 아래 한 줄이 바뀐 곳에만 얹는다(그리기·스크롤은 이미 끝났다)
    try {
      if (chatFx && window.KMotion && KMotion.chat && chatLog && isOpen(chatView) && !chatSearchOn)
        KMotion.chat(chatLog, { mine: chatFx.mine, incoming: chatFx.incoming, convo: convoOn, send: chatSend, face: chatView.querySelector('#kHeadBtn .kface') });
    } catch (e) {}
    chatFx = null;
  }
  var chatFx = null;
  /* v9.6 (O-0356 ③⑤) 채팅의 날짜 줄 · 보낸 말 아래 한 줄 · 대기 줄
   *  날짜 줄: 한국시간으로 날짜가 바뀌는 자리에 「10월 9일 목요일」 한 줄(해가 다르면 연도까지). 검색 중에는 넣지 않는다.
   *  보낸 말 아래: 「보내는 중…」 → 「보냄」(서버에 올라간 것을 확인) → 「받았습니다」(PC의 케이가 받아 처리를 시작한 것을 확인).
   *    앱이 아는 것은 「받았다」까지라 「읽었습니다」라고 하지 않는다. 답이 오면 이 줄은 사라진다(답이 곧 그 표시).
   *  대기 줄(점 세 개 옆): PC가 남긴 진행 글을 케이의 말로(「캘린더 확인 중…」 → 「캘린더 확인 중입니다」). 받은 뒤 진행 글이 아직 없으면 「확인하고 있습니다」,
   *    아직 받지 못했으면 점만(받지도 않았는데 확인 중이라고 하지 않는다). */
  var DOW_KO = ['일', '월', '화', '수', '목', '금', '토'];
  function chatDayKey(ts) { if (!ts) return ''; var d = new Date(ts + 9 * 3600000); return d.getUTCFullYear() + '-' + (d.getUTCMonth() + 1) + '-' + d.getUTCDate(); }
  function chatDayLabel(ts) {
    var d = new Date(ts + 9 * 3600000), n = new Date(Date.now() + 9 * 3600000);
    return (d.getUTCFullYear() !== n.getUTCFullYear() ? d.getUTCFullYear() + '년 ' : '') + (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일 ' + DOW_KO[d.getUTCDay()] + '요일';
  }
  function msgWaiting(m) { return !!(m && m.role === 'me' && !m.answered && m.id && m.token && !m.vcut); }
  function markMsgStat(m, status) {
    var ch = false;
    if (!m.sent) { m.sent = true; ch = true; }
    if (status === 'processing' && !m.got) { m.got = true; ch = true; }
    return ch;
  }
  // (v9.20) 못 보낸 말(nosrv)에 붙는 줄 — 'text' = 글이라 다시 보낼 수 있음 / 'pick' = 사진 · 파일(앱을 다시 켠 뒤라 보관본이 없음) / '' = 줄 없음
  function resendKind(m) {
    if (RESEND_UI === 'off' || !m || m.role !== 'me' || !m.nosrv || m._resending || !m.id || !m.token || m.vin) return '';
    if (Date.now() - (m.ts || 0) > RESEND_MAX_MS) return '';
    if (m.files && m.files.length) return (m._att && RESEND_UI === 'on') ? 'att' : 'pick';   // 'att' = 앱이 켜져 있는 동안 메모리에 남긴 사진 · 작은 파일(저장하지 않음)
    return m.text ? 'text' : '';
  }
  function msgStatHtml(m) {
    var rk = resendKind(m);
    if (rk) return '<div class="msgstat fail" data-ms="' + msgUid(m) + '">못 보냈습니다 · ' +
      (rk !== 'pick' ? '<button type="button" class="msgretry" data-retry="' + msgUid(m) + '">다시 보내기</button>' : '사진·파일은 다시 골라 주십시오') + '</div>';
    if (!msgWaiting(m) || m.uploading) return '';
    var t = m.got ? '받았습니다' : (m.sent ? (kStatState === 'down' ? '보냄 · PC가 응답하지 않아 아직 받지 못했습니다' : '보냄') : '보내는 중…');
    return '<div class="msgstat' + (m.got ? ' got' : '') + '" data-ms="' + msgUid(m) + '">' + t + '</div>';
  }
  function progSay(p) {
    p = String(p || '').replace(/[.…]+$/, '').trim();
    if (!p) return '';
    if (/중$/.test(p)) return p + '입니다';
    if (/(니다|세요|어요|아요)$/.test(p)) return p;
    return p;
  }
  function awaitSay() {
    var p = awaitingProg(); if (p) return progSay(p);
    return chatMsgs.some(function (m) { return msgWaiting(m) && m.got; }) ? '확인하고 있습니다' : '';
  }
  function renderChatInner() {
    // IME(한글) 조합 중이면 목록 DOM을 건드리지 않는다 → 조합이 끊겨 글자가 씹히는 것을 막는다.
    // 미룬 렌더는 compositionend/blur 에서 flushChatRender()로 한 번에 반영(v4.5).
    if (chatComposing) { chatRenderDeferred = true; return; }
    var q = chatSearchOn ? chatSearchQuery.trim().toLowerCase() : '';
    if (!chatMsgs.length && !q) {
      chatLog.innerHTML = chatLockHtml() + '<div class="chatintro">' +
        (window.KScene ? KScene.figHtml('guide', 'intro') : '<div class="chatintro-ic"><svg><use href="#i-spark"/></svg></div>') +
        '<b>안녕하세요, 대표님</b><p>무엇이든 물어보시거나 일을 시켜 보십시오.<br>예: “내일 일정 정리해줘”, “학과 회의록 초안 만들어줘”.</p></div>';
      chatRenderedUids = {};
      return;
    }
    // v5.9: 다시 그리기 '전' 상태(맨 아래 근처였나 · 보던 말풍선)를 먼저 잰다
    var viewOpen = !q && isOpen(chatView);
    var anchorOn = viewOpen && chatAnchorActive();
    var wasNearBottom = viewOpen ? chatNearBottom() : true;
    var keepView = (viewOpen && !wasNearBottom) ? chatCaptureView() : null;
    var prevUids = chatRenderedUids, nowUids = {};
    var firstUnreadUid = '', newIncomingUid = '', newMine = false, newMineUid = '';
    if (anchorOn) {                                     // 붙잡아 둔 경계 이후 첫 안읽음(내용 있는 말풍선만)
      for (var ai = 0; ai < chatMsgs.length; ai++) {
        var am = chatMsgs[ai];
        if (am.role !== 'typing' && isUnreadSince(am, chatAnchorHW) && (am.text || am.vin || am.vurl || (am.files && am.files.length))) { firstUnreadUid = msgUid(am); break; }
      }
      if (firstUnreadUid) chatNewDivUid = firstUnreadUid;
    }
    var shown = 0, prevKind = '';                          // v6.0: 직전에 그린 말풍선 종류(케이 연속이면 아바타 생략)
    var prevDay = '';                                      // v9.6: 날짜가 바뀌는 자리에 날짜 줄
    var lastKMsg = null;
    for (var li = chatMsgs.length - 1; li >= 0; li--) { if (chatMsgs[li].role === 'k' && (chatMsgs[li].text || chatMsgs[li].vurl)) { lastKMsg = chatMsgs[li]; break; } }
    var html = chatMsgs.map(function (m) {
      if (m.role === 'typing') return '';
      if (q && !msgMatches(m, q)) return '';                // 검색 중이면 일치하는 말풍선만
      var shownTx = m.text ? scanBubbleText(m) : '';
      var inner = m.text ? (q ? chatTextHL(shownTx, q) : chatText(shownTx))
        : (m.vin ? '<span class="voicemark"><svg><use href="#i-mic"/></svg>음성 메시지</span>' : '');
      if (m.role === 'me' && m.opus && inner) inner = '<span class="opustag">중요 작업</span><br>' + inner;   // v5.8
      // O-0111: 긴 글은 접어 보이게 — 본문 글만 .bfold 로 감싼다(첨부·[듣기]는 접지 않고 항상 보임).
      //   전문은 DOM 에 그대로 있고 높이만 가린다. 실제 접기 판정은 그린 뒤 applyChatFolds()가 높이로 한다.
      if (m.text && !q && chatFoldMaybe(m.text)) inner = '<div class="bfold" data-fuid="' + msgUid(m) + '">' + inner + '</div>';
      if (m.role === 'me' && m.up && m.uploading) inner += (inner ? '<br>' : '') + '<span style="opacity:.75">올리는 중…</span>';
      inner += attachChips(m.files, m.role === 'me');
      if (m.role === 'k' && (m.text || m.vurl)) {           // 모든 케이 답에 [듣기](없으면 온디맨드 생성)
        if (!m.lid) m.lid = 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        // v8.3(O-0161): 사무소가 미리 목소리를 붙여 보낸 방송(아침 브리핑 --tts)은 「▶ 듣기」(아직 안 들은 것). 그 밖은 예전 그대로.
        inner += listenBtnHtml(m);                          // O-0468: 글·모양은 지금 상태(듣기 / 준비 중 / 멈춤)대로 — 아래 「답변별 [듣기]」
      }
      if (m.role === 'k' && starIds[rowIdOf(m) || '']) inner += '<span class="bstar" aria-label="저장한 답">⭐</span>';   // v8.3 ⭐ 저장 표시
      if (!inner) return '';
      if (m.role === 'me' && m.rq) inner = quoteHtml(m.rq) + inner;   // (O-0545) 답장으로 보낸 말: 맨 위에 원래 메시지 인용(누르면 그리로)
      // v5.4(2026-09-23, 대표님 지시): 「🔔 알림」 딱지·호박색 테두리 등 화면 표시를 제거한다.
      //   메시지 자체는 그대로 오고 일반 말풍선처럼 보인다. ⚠️ 내부 notice 플래그(m.notice)는 그대로 두어
      //   '안읽음 배지 카운트 제외' 로직(아래 !isNotice)은 유지한다 — 알림이 안읽음 숫자를 올리지 않게.
      //   (예전: noticerow/noticebadge 딱지 + 말풍선 ' notice' 클래스 → v5.4에서 렌더만 제거.)
      // v5.9: 새 메시지 판정(검색 중엔 안 함) + 「여기부터 새 메시지」 구분선
      var uid = msgUid(m), divider = '', dayDiv = '';
      if (!q) {
        var dk = chatDayKey(m.ts);
        if (dk && dk !== prevDay) { dayDiv = '<div class="chatday"><span>' + esc(chatDayLabel(m.ts)) + '</span></div>'; prevDay = dk; }
        nowUids[uid] = 1;
        if (prevUids && !prevUids[uid]) {
          if (isIncomingMsg(m)) { if (!newIncomingUid) newIncomingUid = uid; }
          else { newMine = true; newMineUid = uid; }        // 이 기기에서 방금 보낸 내 메시지
        }
        if (uid === chatNewDivUid && shown > 0) divider = '<div class="chatnewdiv"><span>여기부터 새 메시지</span></div>';
      }
      shown++;
      // ⋯ 메뉴 버튼(복사·삭제). 텍스트 선택/복사를 방해하지 않게 우상단 고정.
      var bubbleHtml = '<div class="bubble ' + (m.role === 'me' ? 'me' : 'k') + '" data-uid="' + uid + '">' + inner +
        '<button type="button" class="bmenu" aria-label="메시지 메뉴(답장·복사·삭제)">⋯</button></div>';
      if (m.role === 'me') {
        prevKind = 'me';
        return dayDiv + divider + bubbleHtml + (!q ? msgStatHtml(m) + orderCardHtml(m) : '');   // v5.8: 작업 카드(대장에 접수된 메시지만) · v9.6: 보낸 말 아래 「보냄 → 받았습니다」
      }
      // v6.0: 케이 말풍선 = 왼쪽 원형 아바타 + 이름(연속 메시지는 첫 칸만)
      var kStart = !(prevKind === 'k' && !divider && !dayDiv);
      prevKind = 'k';
      return dayDiv + divider + kRowHtml(kStart, bubbleHtml, '', m);
    }).join('');
    if (q) {                                                // 검색 모드: 결과 안내 + (없으면) 빈 안내
      var info = $('chatSearchInfo');
      if (info) {
        info.style.display = 'block';
        var qt = esc(chatSearchQuery.trim());
        var ih = shown ? ('“' + qt + '” 검색 결과 ' + shown + '개') : '“' + qt + '”에 일치하는 대화가 없습니다.';
        // v7.0: 옛 대화가 아직 서버에 남아 있으면(불러온 것 안에서만 찾았음) → 전부 받아 와서 찾기
        if (chatHasMore) ih += '<br><span class="chatsearchnote">지금 불러온 대화 안에서 찾았습니다.</span> ' +
          '<button type="button" id="chatSearchMore" class="chatsearchmore"' + (chatOlderBusy ? ' disabled' : '') + '>' +
          (chatOlderBusy ? '불러오는 중…' : '옛 대화까지 모두 찾기') + '</button>';
        info.innerHTML = ih;
      }
      chatLog.innerHTML = html || '';
      applyKExpr(null);
      chatLog.scrollTop = 0;
      try { window.scrollTo(0, 0); } catch (e) {}
      chatRenderedUids = null;                            // v5.9: 검색을 닫고 돌아올 땐 기준 없이(=맨 아래) 다시 그림
      return;
    }
    if (anyAwaiting()) {
      // v8.4(O-0162): 점 세 개 옆에 「케이가 지금 뭐 하는지」(PC가 처리 중 행에 남긴 progress_msg). 없으면 예전처럼 점만.
      var ptx = awaitSay();                                // v9.6: 케이의 말로(「캘린더 확인 중입니다」 · 받은 뒤 진행 글이 없으면 「확인하고 있습니다」)
      html += kRowHtml(prevKind !== 'k', '<div class="bubble k typing"><span></span><span></span><span></span>' +
        '<em class="tprog"' + (ptx ? '' : ' style="display:none"') + '>' + esc(ptx) + '</em></div>', ' ktyping');
      // 답이 늦으면(약 35초 이상) "멈춘 것처럼" 보이지 않게 안내를 함께 띄운다
      var slowWait = chatMsgs.some(function (m) { return m.role === 'me' && !m.answered && m.id && m.token && (Date.now() - (m.ts || 0) > 35000); });
      if (kStatState === 'down') html += '<div class="waitnote down">PC가 응답하지 않아 지금은 답을 드리지 못합니다. PC가 켜져 있는지 확인해 주십시오. 켜지면 이어서 답하겠습니다.</div>';
      else if (kStatState === 'login') html += '<div class="waitnote down">PC의 로그인이 풀려 지금은 답을 드리지 못합니다. PC에서 다시 로그인해 주시면 이어서 답하겠습니다.</div>';
      else if (slowWait) html += '<div class="waitnote">조금 더 걸립니다. 다른 일 보셔도 됩니다.</div>';
    } else if (kStatState === 'down') {                    // v8.4: 기다리는 답이 없어도 PC가 꺼져 있으면 맨 아래 한 줄로 알림
      html += '<div class="waitnote down">PC가 응답하지 않아 지금은 답을 드리지 못합니다. 보내 두시면 PC가 켜진 뒤 답하겠습니다.</div>';
    } else if (kStatState === 'login') {                   // v9.6: PC는 켜져 있지만 로그인이 풀린 때
      html += '<div class="waitnote down">PC의 로그인이 풀려 지금은 답을 드리지 못합니다. PC에서 다시 로그인해 주시면 이어서 답하겠습니다.</div>';
    }
    chatFx = { mine: newMineUid, incoming: newIncomingUid };   // v9.6(O-0387 2번): 다 그린 뒤 renderChat 이 움직임 효과를 얹는다
    chatLog.innerHTML = chatLockHtml() + chatMoreHtml() + html;         // v7.0: 맨 위 [이전 대화 더 보기] / 「여기가 대화의 처음이에요」
    applyChatFolds();                                    // O-0111: 긴 말풍선 접기(아래 스크롤 계산 '전'에 높이를 확정)
    chatRenderedUids = nowUids;
    applyKExpr(lastKMsg);                                // v6.0: 마지막 케이 답 표정 → 마지막 아바타·헤더·홈
    // v5.9: 어디로 스크롤할지 — 우선순위 ① 내가 방금 보냄 → 맨 아래(예전 그대로)
    //   ② 열기·복귀 직후(앵커 모드) 안읽음 있음 → 첫 안읽음의 시작  ③ 보는 중 새 메시지 + 맨 아래 근처 → 새 메시지 시작(부드럽게)
    //   ④ 맨 아래 근처 → 맨 아래(예전 그대로)  ⑤ 위로 올려 읽는 중 → 보던 위치 유지
    //   ⑥ 열기(open)인데 안읽음 없음 → 맨 아래(예전 그대로) / 복귀(resume)인데 없음 → ③~⑤ 규칙
    if (!viewOpen) { chatScrollBottom(); return; }
    // v8.3: 「저장한 답」에서 누른 대화로 가는 중이면(몇 초간) 다른 자동 스크롤보다 그 말풍선을 먼저 붙잡아 둔다
    // v9.95(O-0823) 문서 뷰어에서 뒤로 와 채팅이 열린 직후(6초) — 문서를 누르던 때의 자리로. 손으로 움직였거나, 그 사이 새 답이 왔으면(안 보이는 새 답을 읽은 것으로 치지 않게 예전 방식 = 첫 안읽음부터) 건너뛴다. 말풍선을 못 찾아도 건너뛴다(기본 = 맨 아래/첫 안읽음)
    if (chatBackView) {
      if (Date.now() < chatBackUntil && chatUserTouchAt <= chatBackAt && !newMine && !(anchorOn && firstUnreadUid) && chatLog.querySelector('[data-uid="' + chatBackView.uid + '"]')) { chatBackApply(); markChatSeenRendered(); return; }
      chatBackView = null;      // 기한이 지났거나 · 손으로 움직였거나 · 새 답/내 글이 있거나 · 말풍선이 없으면 더는 맞추지 않는다(늦은 재맞춤 예약도 이 값이 비면 멈춘다)
    }
    if (chatJumpUid && Date.now() < chatJumpUntil && !newMine) { chatScrollToUid(chatJumpUid, false); markChatSeenRendered(); return; }
    if (newMine) { chatAnchorUntil = 0; chatScrollBottom(); }
    else if (anchorOn && firstUnreadUid) chatScrollToUid(firstUnreadUid, false);
    else if (anchorOn && chatAnchorKind === 'open') chatScrollBottom();
    else if (newIncomingUid && wasNearBottom) chatScrollToUid(newIncomingUid, true);
    else if (wasNearBottom || !prevUids) chatScrollBottom();
    else if (keepView) chatRestoreView(keepView);
    markChatSeenRendered();
  }
  function openChatSearch() {
    chatSearchOn = true;
    var bar = $('chatSearchBar'); if (bar) bar.style.display = 'flex';
    var inp = $('chatSearchInput'); if (inp) { setTimeout(function () { try { inp.focus(); } catch (e) {} }, 60); }
    renderChat();
  }
  function closeChatSearch() {
    chatSearchOn = false; chatSearchQuery = '';
    var bar = $('chatSearchBar'); if (bar) bar.style.display = 'none';
    var inp = $('chatSearchInput'); if (inp) inp.value = '';
    var info = $('chatSearchInfo'); if (info) { info.style.display = 'none'; info.textContent = ''; }
    renderChat();
  }
  // v5.2(A): OS 알림 트레이/앱아이콘 배지 클리어(네이티브 전용). 인앱 #chatBadge 로직과 별개 —
  //   채팅을 읽거나 앱으로 돌아오면 쌓인 푸시 알림·런처 배지 숫자가 사라지게 한다.
  function clearDeliveredNotifications() {
    try {
      var Cap = window.Capacitor;
      if (Cap && Cap.isNativePlatform && Cap.isNativePlatform() &&
          Cap.Plugins && Cap.Plugins.PushNotifications &&
          Cap.Plugins.PushNotifications.removeAllDeliveredNotifications) {
        Cap.Plugins.PushNotifications.removeAllDeliveredNotifications();
      }
    } catch (e) {}
  }
  function openChat(opts) {
    opts = opts || {};
    openScreen(chatView);
    clearDeliveredNotifications();                 // v5.2(A): 채팅 열람 시 OS 알림/배지 정리
    // 검색 상태는 대화에 들어올 때 항상 닫힌 상태로 시작(바·안내·검색어 초기화)
    chatSearchOn = false; chatSearchQuery = '';
    if ($('chatSearchBar')) $('chatSearchBar').style.display = 'none';
    if ($('chatSearchInput')) $('chatSearchInput').value = '';
    if ($('chatSearchInfo')) { $('chatSearchInfo').style.display = 'none'; $('chatSearchInfo').textContent = ''; }
    chatUnseen = 0; updateChatBadge();
    armChatAnchor('open', getSeenHW());           // v5.9: '어디까지 봤나'를 굳히기 전에 붙잡아 둔다 → 첫 안읽음의 시작에서 열기
    setSeenHW(Date.now());                        // v4.2: '지금까지는 다 봤다'를 굳혀 둠 → 껐다 켜도 배지가 되살아나지 않음
    renderPending(); updateConvoToggle();        // 기본: 조용한 텍스트(음성 대화 모드 꺼짐)
    // v4.0: 채팅을 열 때마다 서버 전체에서 재구성한다 → 어느 기기서 열어도 같은 대화가 보인다.
    //   세션 high-water 를 EPOCH 로 리셋하면 다음 loadChatSync/loadOfficePushes 가 전체를 받아온다.
    chatSyncHW = CHAT_EPOCH; officeHW = CHAT_EPOCH;
    renderChat(); reconcileChat();               // 들어올 때 그동안 도착한 답을 즉시 반영
    // v7.0: 먼저 최신 한 쪽(대화+방송 합쳐 CHAT_PAGE_SIZE 건)을 받고, 그 최신 시각부터 증분 조회를 잇는다.
    //   쪽 조회를 못 하면(암호 없음·서버 SQL 미적용·통신 실패) 예전처럼 EPOCH 부터(최신 300/1000) 재구성.
    loadChatFirstPage(function () {
      loadOfficePushes();                        // 케이 방송(쪽 조회 성공 시엔 그 이후 새것만)
      startChatSync();                            // PC↔폰 대화 동기화(암호 있으면 폴링, 없으면 게이트 안내)
    });
    ordFullOnce = true; startOrderPoll();         // v5.8: 작업 카드 — 열 때 최근 메시지들 카드 한 번 전체 확인
    // C4: 공유함과 동일 — 연동 암호가 없으면 조용히 넘기지 말고 매번 안내(암호 없으면 기기 간 대화가 안 보임).
    if (!getSyncPass()) showSyncGate(true);
    else refreshStarIds(false);                   // v8.3: 다른 기기에서 저장·해제한 ⭐ 표시도 맞춘다(1분에 한 번까지)
    try { refreshKStat(true); } catch (e) {}      // v8.4(O-0162) 머리줄 PC 케이 상태 점
    if (anyAwaiting()) startChatReconcile();
    try { replyTipOnce(); } catch (e) {}           // (O-0545) 처음 한 번 「⋯ → ↩ 답장」 안내
    try { if (chatReply) showReplyBar(); } catch (e) {}   // (O-0545) 채팅을 나갔다 와도 띠는 그대로
    // 진입 시 입력창 자동 포커스 안 함(대표님 지시) — 직접 탭했을 때만 브라우저 기본동작으로 포커스됨
  }
  // 입력창 높이 자동 조절. 키 입력마다 style.height='auto' 후 scrollHeight 를 읽으면
  // 그때마다 문서 전체 레이아웃이 강제로 다시 계산돼(대화가 길수록 무거워짐) 타이핑이 버벅인다.
  // → requestAnimationFrame 으로 한 프레임에 한 번만 재계산하게 합쳐 강제 리플로우를 줄인다(2026-09-21).
  // 입력창 높이 자동 조절. v4.7(2026-09-22): v4.6의 '조합 중 높이 얼리기'를 걷어냈다.
  //   실측 결과 입력창 높이가 바뀌어도 대화목록(.chatlog)은 재배치되지 않았다(문서 스크롤 구조라 문서만
  //   길어질 뿐 목록·말풍선 위치는 그대로였다). 즉 v4.6의 억제는 목록 reflow를 막은 게 아니라 입력창
  //   높이만 얼려서, 미확정(조합 중) 마지막 한글이 화면에 안 나오다가 확정(스페이스·점)해야 보이던
  //   증상을 유발했다. → 이제 조합 중에도 입력창은 브라우저 기본대로 정상 확장시켜 마지막 글자가 항상
  //   보이게 한다. 렉 방지는 rAF 배칭(프레임당 리플로우 1회)으로 유지한다.
  var _agChatRaf = 0;
  function autoGrowChat() {
    if (!chatInput) return;
    if (_agChatRaf) return;                 // 이미 이번 프레임에 예약됨 → 프레임당 1회로 리플로우를 합침
    _agChatRaf = requestAnimationFrame(function () {
      _agChatRaf = 0;
      if (!chatInput) return;
      chatInput.style.height = 'auto';
      chatInput.style.height = Math.min(120, chatInput.scrollHeight) + 'px';
    });
  }
  function sendChatMsg() {
    if (!chatInput) return;
    var text = (chatInput.value || '').trim();
    var imgs = chatPendingImages.slice();
    var files = chatPendingFiles.slice();
    if (!text && !imgs.length && !files.length) return;
    // (2026-09-22, v4.3) 앞 답을 기다리는 중에도 다음 메시지를 바로 보낼 수 있게 잠금 해제.
    //   케이는 받은 순서(FIFO)대로 처리하고, 각 질문은 고유 id/token 으로 답이 따로 매칭된다.
    //   대기 상태는 '입력 막기'가 아니라 화면의 점 세 개(typing) 표시로만 알린다.
    unlockKaiAudio();                             // 이 탭(제스처)에 오디오를 깨워둠 → 답 목소리 자동재생 대비
    chatInput.value = ''; autoGrowChat();
    draftDrop();                                  // (v9.20) 보낸 글은 임시 보관에서 바로(동기) 지운다 — 대기 중인 저장 타이머도 취소
    var opus = takeOpus();                        // v5.8: 켜져 있었으면 이번 1건(첨부 포함 한 번의 전송)에만 적용하고 끔
    var rt = takeReply();                         // (O-0545) 답장: 글이 실리는 한 건(없으면 첫 건)에만 싣고 띠를 내린다
    var textUsed = false;
    // (1) 사진이 붙어 있으면 통합 전송(케이가 사진을 보고 답) — 글은 사진과 함께 감
    if (imgs.length) {
      chatPendingImages = [];
      sendChatTurnUI({ text: text, files: imgs, audioBlob: null, opus: opus, replyTo: rt });
      textUsed = true; rt = null;
    }
    // (2) 파일이 붙어 있으면 파일 전송 — 글이 아직 안 쓰였으면 첫 파일 묶음에 함께 붙임
    if (files.length) {
      chatPendingFiles = [];
      var big = files.filter(function (f) { return (f.size || 0) > CHAT_CHUNK_LIMIT; });
      var small = files.filter(function (f) { return (f.size || 0) <= CHAT_CHUNK_LIMIT; });
      if (small.length) { pushChatFileMsg(small, false, textUsed ? '' : text, opus, rt); textUsed = true; rt = null; }
      big.forEach(function (f) { pushChatFileMsg([f], true, textUsed ? '' : text, opus, rt); textUsed = true; rt = null; });
      if (big.length) toast('큰 파일은 나눠 올립니다 — 시간이 걸릴 수 있습니다.');
    }
    renderPending();
    // (3) 남은 순수 텍스트(첨부가 하나도 없을 때) — 기존 경로(음성 답은 음성 대화 모드일 때만)
    if (!textUsed && text) sendPlainChat(text, opus, rt);
    else if (rt) giveBackReply(rt);               // (O-0545) 실을 곳이 없었으면 띠를 그대로 둔다
  }
  // v9.6: 전송 실패의 오류 원문(영어일 때가 많다)은 화면에 붙이지 않는다 — 대표님께는 뜻 없는 글자다. 원인을 찾을 때 볼 수 있게 콘솔에만 남긴다.
  function errLog(where, e) { try { console.warn('[전송 실패] ' + where + ': ' + String((e && e.message) || e || '').replace(/\s+/g, ' ').trim().slice(0, 300)); } catch (x) {} }
  // 순수 텍스트 1건을 케이 채팅으로 보낸다(sendChatMsg 의 (3)과 같은 경로 — O-0040 「추가 요청」도 이걸 재사용)
  //   (O-0545) rt = 답장(입력 줄에서 보낼 때만 sendChatMsg 가 넘긴다). ⚠️ 이 함수 안에서 답장 띠를 꺼내 쓰지 않는다 —
  //   작업 카드 [승인]·[수정 요청]·꾸미기 추가 요청도 이 함수를 쓰므로, 그 단추에 엉뚱하게 답장이 붙지 않게.
  function sendPlainChat(text, opus, rt) {
    var id = OfficeBridge.uuid(), tok = OfficeBridge.token();
    var pm = { role: 'me', text: text, ts: Date.now(), id: id, token: tok, answered: false, opus: opus };
    if (SCAN_HUB === 'on' && scanNextDisp) { pm.disp = scanNextDisp; scanNextDisp = null; }   // 스캔 등록 줄은 말풍선에 짧은 안내로 보인다(실제로 보내는 글은 그대로)
    if (rt) pm.rq = { id: rt.id, side: rt.side, snip: rt.snip, at: rt.at || 0 };
    chatMsgs.push(pm);
    saveChatMsgs(); renderChat(); updateSendEnabled();
    return OfficeBridge.sendChat(id, tok, chatThread, text, { speak: convoOn, modelPref: opus ? 'opus' : null, replyTo: rt || null }).then(function () {
      pm.srv = true;                            // (O-0545) 서버에 올라감 → 이 말에도 답장할 수 있다
      kickOrderPoll();                          // v5.8: 작업 카드가 곧 붙도록
      startChatReconcile();
      return true;
    }).catch(function (e) {
      errLog('글', e);
      var m = findMsg(id); if (m) { m.answered = true; m.nosrv = true; }
      giveBackReply(rt);                          // (O-0545) 못 보낸 답장은 띠로 되돌려 다시 쓰실 때 그대로 실리게
      chatMsgs.push({ role: 'k', text: '죄송합니다, 말씀이 저에게 전송되지 않았습니다. 인터넷 연결을 확인하고 다시 시도해 주십시오.', ts: Date.now(), fe: id });   // fe = 이 사과가 가리키는 못 보낸 말의 id(다시 보내기 성공 때 지움)
      saveChatMsgs(); renderChat(); updateSendEnabled();
      return false;
    });
  }

  // (v9.20) 못 보낸 말 다시 보내기 — 같은 id · token 그대로(R1). 눌림 한 번에 한 번만(R3). 시간 제한은 지금부터 새로(R5).
  function dropApology(id) {
    var n = chatMsgs.length;
    chatMsgs = chatMsgs.filter(function (x) { return !(x.role === 'k' && x.fe === id); });
    return chatMsgs.length !== n;
  }
  // 사진 · 작은 파일 보관: 보내기가 실패했을 때만 File 목록을 메모리(m._att)에 남긴다(저장 안 함 · 합계 100MB 초과면 남기지 않음 · 45MB 넘는 큰 파일(조각 전송)은 제외).
  //   kind 'turn' = 사진(말·사진 한 턴, sendChatTurn) / 'batch' = 작은 파일(sendChatBatch). memo · opts 는 처음 보낼 때 쓴 것 그대로(같은 id · token · note).
  function keepAtt(m, kind, files, memo, opts) {
    try {
      var total = 0, arr = Array.prototype.slice.call(files || []);
      arr.forEach(function (f) { total += (f && f.size) || 0; });
      if (!arr.length || total > RESEND_ATT_MAX) { delete m._att; return; }
      m._att = { kind: kind, files: arr, memo: memo, opts: opts || null };
    } catch (e) { delete m._att; }
  }
  function resendChatMsg(uid) {
    var m = null;
    for (var i = 0; i < chatMsgs.length; i++) { if (chatMsgs[i].uid === uid) { m = chatMsgs[i]; break; } }
    var rk = resendKind(m);
    if (!rk || rk === 'pick') return false;
    var a = (rk === 'att') ? m._att : null;
    m._resending = true; m.nosrv = false; m.answered = false; m.sent = false; m.got = false; m.waitFrom = Date.now();
    if (a) m.uploading = true;
    saveChatMsgs(); renderChat(); updateSendEnabled();
    var id = m.id, work;
    if (!a) work = OfficeBridge.sendChat(id, m.token, chatThread, m.text, { speak: convoOn, modelPref: m.opus ? 'opus' : null, replyTo: m.rq || null });
    else if (a.kind === 'batch') work = OfficeBridge.sendChatBatch(a.memo, a.files);
    else work = OfficeBridge.sendChatTurn(a.memo, a.opts || {});
    work.then(function (res) {
      if (res === 'exists') errLog('다시 보내기', '서버에 이미 있던 말(같은 id) — 새 행 없음');   // R7: 화면 변화 없음, 콘솔에만
      m._resending = false; m.srv = true; m.uploading = false; delete m._att;
      dropApology(id);
      saveChatMsgs(); if (isOpen(chatView)) renderChat();
      kickOrderPoll(); startChatReconcile();
    }).catch(function (e) {
      errLog('다시 보내기', e);
      m._resending = false; m.nosrv = true; m.answered = true; m.uploading = false;
      saveChatMsgs(); if (isOpen(chatView)) renderChat(); updateSendEnabled();      // 사과 말풍선은 이미 있으니 새로 쌓지 않는다(보관본 m._att 는 그대로 남아 다시 누를 수 있음)
    });
    return true;
  }
  function resendClick(uid) {
    var m = null;
    for (var i = 0; i < chatMsgs.length; i++) { if (chatMsgs[i].uid === uid) { m = chatMsgs[i]; break; } }
    var rk = resendKind(m);
    if (!rk || rk === 'pick') return;
    if (RESEND_UI === 'text') {                       // 안전 모드: 한 번 더 묻는다
      openSheet('다시 보낼까요?', '이미 PC에 도착했을 수도 있습니다. 같은 말을 다시 보냅니다.', '다시 보내기', function () { resendChatMsg(uid); });
      if (sheetConfirm) { sheetConfirm.classList.remove('danger'); var _u = sheetConfirm.querySelector('use'); if (_u) _u.setAttribute('href', '#i-check'); }
      return;
    }
    resendChatMsg(uid);
  }

  /* ---- 통합 전송: (선택)음성 + (선택)사진 + 텍스트 한 턴 → 케이가 보고/듣고 답 ---- */
  function sendChatTurnUI(o) {
    o = o || {};
    var text = (o.text || '').trim(), imgs = o.files || [], blob = o.audioBlob || null;
    if (!text && !imgs.length && !blob) return;
    var id = OfficeBridge.uuid(), tok = OfficeBridge.token();
    var dispFiles = imgs.map(function (f) { return { name: f.name || '사진', size: f.size || 0, mime: f.type || '', kind: 'image' }; });
    var dev = !!(o.sttDevice && text && !blob);   // O-0177 ②: 폰 받아쓰기 글자(음성 턴으로 보냄 — PC가 전사를 건너뜀)
    var vs = !!(VC.STREAM && convoOn && (blob || dev));   // O-0177 ①: 음성 대화 턴만 조각 목소리 요청
    var vturn = !!(convoOn && (blob || dev));     // O-0210: 음성 대화 턴이면 직전 턴의 폰 쪽 시각을 싣고, 이번 턴을 재기 시작
    var vprev = vturn ? vlatTake() : null;
    if (vturn) vlatStart(id);
    var meMsg = { role: 'me', text: text, ts: Date.now(), id: id, token: tok, answered: false,
                  files: dispFiles.length ? dispFiles : null, up: true, uploading: true, vin: !!blob, opus: !!o.opus };
    var rt = o.replyTo || null;                   // (O-0545) 답장(글·사진·음성 턴)
    if (rt) meMsg.rq = { id: rt.id, side: rt.side, snip: rt.snip, at: rt.at || 0 };
    if (dev) meMsg.vdev = true;
    if (vs) meMsg.vs = true;
    chatMsgs.push(meMsg); saveChatMsgs(); renderChat(); updateSendEnabled();
    var note = text;                              // 사진만 있고 말/글이 없으면 기본 질문
    if (!note && !blob && imgs.length) note = '이 사진을 보고 설명해 주십시오.';
    var memo = { id: id, token: tok, thread: chatThread,
                 title: text ? text.slice(0, 20) : (blob ? '음성대화' : '사진'), note: note };
    var turnOpts = { audioBlob: blob, files: imgs, speak: convoOn, modelPref: o.opus ? 'opus' : null,
                     sttDevice: dev, vstream: vs, vend: o.vend || null, vprev: vprev, replyTo: rt };
    OfficeBridge.sendChatTurn(memo, turnOpts).then(function () {
      vlatMark(id, 'sub');                        // O-0210
      meMsg.uploading = false; meMsg.srv = true; saveChatMsgs();
      if (isOpen(chatView)) renderChat();
      startChatReconcile(); kickOrderPoll();      // v5.8
    }).catch(function (e) {
      meMsg.answered = true; meMsg.uploading = false; meMsg.nosrv = true;
      keepAtt(meMsg, 'turn', imgs, memo, turnOpts);   // (v9.20) 다시 보내기용 보관(메모리만)
      giveBackReply(rt);                          // (O-0545)
      errLog('말·사진 한 턴', e);
      chatMsgs.push({ role: 'k', text: '죄송합니다, 말씀이 저에게 전송되지 않았습니다. 인터넷 연결을 확인하고 다시 시도해 주십시오.', ts: Date.now(), fe: id });
      saveChatMsgs(); if (isOpen(chatView)) renderChat(); updateSendEnabled();
    });
  }

  /* ==================== 음성 입력(무음 자동 감지 · 핸즈프리) ====================
   * STT: 이 기기 WebView 는 브라우저 실시간 받아쓰기(SpeechRecognition)를 못 쓰므로(안드로이드 WebView
   *   미지원·과거 삑소리/끊김으로 폐기), 검증된 "네이티브 녹음→업로드→PC whisper 전사" 경로를 쓴다.
   * 무음 감지: 네이티브 MediaRecorder.getMaxAmplitude() 를 폴링해 "말→멈춤"을 판정한다(같은 녹음기에서
   *   진폭을 읽으므로 두 번째 마이크 접근/경합이 없다). 브라우저(테스트)에선 AnalyserNode 레벨을 쓴다.
   * 자동 종료: 말이 시작된 뒤 SILENCE_MS 무음 → 자동 정지·전송. (한 번 누르면 끝, 두 번 누르기 불필요)
   * 연속 대화(convoOn): 케이 음성 답 재생이 끝나면 자동으로 다음 듣기 → 반복. [음성 대화 끝내기]로 멈춤. */
  function ensureChatRecorder() {
    if (chatRecorder) return chatRecorder;
    chatRecorder = new RecordingModule({
      kind: 'chat',                      // v9.8: 음성 대화 한 마디(회의 녹음과 섞이지 않게)
      onError: function (m) {
        toast('🎤 ' + m); stopAmpPoll(); chatRecording = false; setChatMic(false);
        if (convoOn) stopConvo(true);   // 마이크 시작 실패 → 무한 재시도 말고 대화 멈춤(대표님이 다시 시작)
      },
      onAudio: function (blob) { chatRecording = false; setChatMic(false); onListenAudio(blob); }
    });
    return chatRecorder;
  }
  function setChatMic(rec) {
    if (!chatMic) return;
    chatMic.classList.toggle('rec', rec);
    if (chatMicLabel) chatMicLabel.textContent = rec ? '듣는 중…' : '눌러서 말하기';
  }
  function setConvoStatus(t) {
    setConvoStageStatus(t);                       // (O-0124) 무대 아래 상태 줄도 함께
    if (!chatConvoStatus) return;
    if (t) { chatConvoStatus.style.display = 'block'; chatConvoStatus.textContent = t; }
    else { chatConvoStatus.style.display = 'none'; chatConvoStatus.textContent = ''; }
  }
  /* ---- (O-0124) 음성 대화 무대 ----
   * 음성 대화를 켜면 채팅 화면 위쪽에 케이가 크게(data-kface="convo") 나온다. 얼굴 움직임은 기존 흐름 그대로:
   *   케이 목소리 재생 → kaiAudio 'playing' → KChar.setTalking(true) → talk 영상 / 끝나면 idle.
   *   (기본머리 외 조합=정지 사진+끄덕임, 영상 실패·절전=정지 사진 — KChar 가 알아서 대신한다)
   * 상태 문구는 기존 setConvoStatus 문구를 그대로 받아 「큰 글씨 + 작은 안내」로 바꿔 보여 준다.
   * 무대가 안 보이면(음성 대화 끔·다른 화면·앱이 뒤로) 영상은 KChar 의 IntersectionObserver·visibilitychange 로 멈춘다. */
  function setConvoStageStatus(t) {
    if (!chatKStage) return;
    t = String(t || '');
    var st = 'idle', big = '음성 대화', small = '';
    if (t.indexOf('말하는') !== -1) { st = 'talk'; big = '케이가 말하는 중…'; small = '말이 끝나면 다시 듣겠습니다'; stageLive(''); }
    else if (t.indexOf('답하는') !== -1) { st = 'think'; big = '케이가 답하는 중…'; small = '잠시만 기다려 주십시오'; }
    else if (t.indexOf('기다립니다') !== -1) { st = 'listen'; big = '듣는 중…'; small = '말씀을 기다리고 있습니다'; }
    else if (t) { st = 'listen'; big = '듣는 중…'; small = '다 말씀하셨으면 아래 [다 말했습니다]'; }
    chatKStage.setAttribute('data-state', st);
    if (chatKStageText) chatKStageText.textContent = big;
    if (chatKStageHint) chatKStageHint.textContent = small;
    try { if (window.KCall) KCall.sync(st); } catch (e) {}          // v9.6: 전체 화면의 케이 모습도 그 상태로(듣는 · 생각하는 · 말하는)
    callCaption();
  }
  /* ---- v9.6 음성 대화 전체 화면 ----
   * 음성 대화를 켜면 케이가 화면 전체(허리 위 상반신)로 나오고, 아래에는 자막 · 상태 · 기존 단추만 남는다.
   *   자막 = 케이가 방금 한 말(대화 목록의 마지막 케이 말 — 답이 올 때마다 갱신) + 내가 한 말 한 줄(받아쓰는 중이면 그 글).
   *   자막을 누르거나 위로 쓸어 올리면 지난 대화가 펼쳐지고(.convo-log = 예전 음성 대화 화면 그대로), 다시 누르면 전체 화면.
   *   화면이 꺼지지 않게 한다(문서 뷰어와 같은 방식 · 음성 대화를 끄면 해제). 새 단추·새 설정 없음. */
  var callWake = null, callWakeNative = false;
  function callWakeOn(on) {
    on = !!on;
    try {
      if (on) {
        if (navigator.wakeLock && !callWake && !document.hidden) navigator.wakeLock.request('screen').then(function (l) { callWake = l; try { l.addEventListener('release', function () { callWake = null; }); } catch (e) {} }, function () {});
      } else if (callWake) { callWake.release(); callWake = null; }
    } catch (e) {}
    // 폰 앱: 웹 방식(navigator.wakeLock)이 거절되는 기기에서도 꺼지지 않게 창 자체에 「화면 켜 두기」를 건다(KBridge.keepScreenOn · v9.6 APK 부터, 옛 APK 는 조용히 지나감)
    if (on !== callWakeNative) {
      callWakeNative = on;
      if (!on && upWakeOn) return;     // v9.7x: 긴 녹음을 올리는 동안은 음성 대화가 끝나도 화면 켜 두기를 풀지 않는다(올리기가 끝나면 uploadWake 가 푼다)
      try { var kb = kbPlugin(); if (kb && kb.keepScreenOn) { var pr = kb.keepScreenOn({ on: on }); if (pr && pr.catch) pr.catch(function () {}); } } catch (e) {}
    }
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && convoOn && chatView && chatView.classList.contains('convo-on') && isOpen(chatView)) callWakeOn(true); });
  function callCaption() {
    var k = $('kCallK'), me = $('kCallMe'); if (!k || !me || !chatView || !chatView.classList.contains('convo-full')) return;
    var lastK = '', lastMe = '', meNewer = false;
    for (var i = chatMsgs.length - 1; i >= 0 && (!lastK || !lastMe); i--) {
      var m = chatMsgs[i]; if (!m || m.notice) continue;
      if (!lastK && m.role === 'k' && m.text) lastK = String(m.text);
      else if (!lastMe && m.role === 'me' && m.text) { lastMe = String(m.text); if (!lastK) meNewer = true; }
    }
    if (meNewer) lastK = '';        // 내가 방금 한 말에 케이가 아직 답하지 않았으면 지난 답을 자막에 남기지 않는다(「나: …」 한 줄 + 위의 「답하는 중」)
    var live = ($('chatKStageLive') || {}).textContent || '';
    var kt = lastK.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim(); if (kt.length > 120) kt = kt.slice(0, 118) + '…';
    var mt = (live || lastMe).replace(/\s+/g, ' ').trim();
    if (k.textContent !== kt) k.textContent = kt;
    var mm = mt ? '나: ' + mt : '';
    if (me.textContent !== mm) me.textContent = mm;
  }
  function setConvoLog(open) {
    if (!chatView) return;
    chatView.classList.toggle('convo-log', !!open);
    var cap = $('kCallCap'), more = $('kCallMore');
    if (cap) cap.setAttribute('aria-label', open ? '전체 화면으로 돌아가기' : '지난 대화 펼치기');
    if (more) more.textContent = open ? '전체 화면으로' : '지난 대화 보기';
    if (open) { try { chatScrollBottom(); } catch (e) {} if (window.KChar) KChar.mount(); }
    else callCaption();
  }
  (function () {
    var cap = $('kCallCap'); if (!cap) return;
    var y0 = null;
    cap.addEventListener('click', function (ev) { ev.stopPropagation(); setConvoLog(!chatView.classList.contains('convo-log')); });
    cap.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); cap.click(); } });
    cap.addEventListener('touchstart', function (ev) { y0 = ev.touches && ev.touches[0] ? ev.touches[0].clientY : null; }, { passive: true });
    cap.addEventListener('touchend', function (ev) {      // 위로 쓸어 올리면 펼침
      var y1 = ev.changedTouches && ev.changedTouches[0] ? ev.changedTouches[0].clientY : null;
      if (y0 != null && y1 != null && y0 - y1 > 40 && !chatView.classList.contains('convo-log')) { ev.preventDefault(); setConvoLog(true); }
      y0 = null;
    });
  })();
  // 채팅 화면이 열려 있고 음성 대화 중일 때만 맨 위 「스마트비서」 머리줄을 접는다(다른 화면엔 영향 없음)
  function syncConvoMode() {
    var on = false;
    try { on = !!(convoOn && chatView && isOpen(chatView)); } catch (e) { on = false; }
    document.documentElement.classList.toggle('convo-mode', on);
    // v9.6: 화면 켜 두기 · 전체 화면의 케이 영상은 「음성 대화 중 + 채팅 화면이 열려 있을 때」만(채팅을 떠나면 멈추고, 돌아오면 다시)
    callWakeOn(on);
    try { if (window.KCall) { if (on && !KCall.active()) KCall.start(chatKStage ? chatKStage.getAttribute('data-state') : 'idle'); else if (!on && KCall.active()) KCall.stop(); } } catch (e) {}
  }
  function setConvoStage(on) {
    on = !!on;
    if (!chatView || chatView.classList.contains('convo-on') === on) { syncConvoMode(); return; }
    var wasBottom = chatNearBottom();              // 레이아웃이 바뀌기 전 위치(끌 때: 맨 아래였으면 맨 아래로 복귀)
    // v9.6(O-0387 7번): 효과가 시작할 자리(누른 단추의 지금 위치)와, 끌 때 통화 화면이 화면 전체였는지를 화면을 바꾸기 「전」에 재 둔다
    var kmFrom = null, kmWasFull = false;
    try { if (window.KMotion && chatConvoToggle) { kmFrom = chatConvoToggle.getBoundingClientRect(); kmWasFull = !on && KMotion.fullStage(chatView); } } catch (e) {}
    chatView.classList.toggle('convo-on', on);
    chatView.classList.toggle('convo-full', on);   // v9.6: 음성 대화 = 전체 화면
    chatView.classList.remove('convo-log');
    setConvoLog(false);
    syncConvoMode();                               // 화면 켜 두기 · 전체 화면의 케이(KCall)도 여기서 켜고 끈다
    if (window.KChar) {
      var head = chatView.querySelector('[data-kface="head"]');
      if (KChar.hold) KChar.hold(head, on);       // 큰 무대가 도는 동안 헤더의 작은 얼굴 영상은 멈춤(영상 1개만 재생)
      KChar.mount();                               // 무대 얼굴을 지금 옷·머리로 곧바로 그림
    }
    if (on) { scrollTop(); chatScrollBottom(); }   // 켤 때: 최근 대화가 무대 아래 상자 맨 아래에 보이게
    else if (wasBottom) chatScrollBottom();
    // v9.6(O-0387 7번): 화면은 위에서 이미 바뀌었다 — 그 위에 움직임만 얹는다(마이크·듣기 시작·종료 처리는 이 줄과 무관하게 예전 그 시점에 돈다)
    try {
      if (window.KMotion && isOpen(chatView)) {
        if (on) KMotion.callStart(kmFrom, chatView);
        else KMotion.callEnd(chatConvoToggle ? chatConvoToggle.getBoundingClientRect() : null, chatView, kmWasFull);
      }
    } catch (e) {}
  }
  function stopAmpPoll() { if (ampTimer) { clearInterval(ampTimer); ampTimer = null; } }
  function kaiPlaying() { return !!(kaiAudio && !kaiAudio.paused && !kaiAudio.ended && kaiAudio.currentTime > 0); }

  // O-0177: 「기다리는 답」 중 무대 탭으로 끊은 턴(m.vcut)은 빼고 본다 — 끊은 뒤엔 그 답을 기다리지 않고 새 말을 듣는다.
  //   (anyAwaiting 은 그대로 둔다: 입력창·안내 등 다른 곳은 예전 그대로)
  function awaitingLive() { return chatMsgs.some(function (m) { return m.role === 'me' && !m.answered && m.id && m.token && !m.vcut; }); }

  // 한 번의 듣기 turn 시작. auto=연속 대화 루프의 일부인지.
  function startListen(auto) {
    if (chatRecording || stt.on) {
      // v9.6: 이미 듣고 있던 중이면(음성 대화 중 대화를 펼쳐 「글」로 보내 목소리 답을 받은 경우 등) 듣기를 새로 열지는 않는다.
      //   다만 케이 목소리가 끝난 뒤의 차례(auto)인데 상태 알약이 「케이가 말하는 중…」으로 남아 있으면 아무도 되돌리지 않으므로, 여기서 듣는 문구로 되돌린다(문구는 듣기를 열 때 쓰는 것 그대로).
      if (auto && convoOn && isOpen(chatView)) setConvoStatus('말씀하십시오… (끝나면 자동으로 보냅니다)');
      return;
    }
    if (!isOpen(chatView)) return;
    if (awaitingLive()) return;                   // 답 기다리는 중엔 안 들음
    if (kaiPlaying() || vqHasMore()) return;      // ⚠️ 케이 목소리 재생 중엔 녹음 안 함(자기 목소리 오인 방지) — O-0177 결정: 이 게이트 유지
    if (isRecording) { toast(REC_ROAM_V2 ? REC_BUSY_VOICE : '먼저 홈의 녹음을 마쳐 주십시오.', REC_ROAM_V2 ? 3200 : 0); if (convoOn) stopConvo(true); return; }
    // O-0177 ②: 음성 대화 중이고 폰 받아쓰기가 되면 그걸로(실패하면 이 턴부터 아래 녹음 경로)
    if (auto && convoOn && sttUsable()) { unlockKaiAudio(); sttListen(); return; }
    startRecListen(auto);
  }
  function startRecListen(auto) {
    if (chatRecording || stt.on) return;
    if (!RecordingModule.isSupported()) { toast('이 기기에서는 음성 입력을 쓸 수 없습니다.'); if (convoOn) stopConvo(true); return; }
    unlockKaiAudio();
    var r = ensureChatRecorder();
    lsnSpoke = false; lsnSpeechMs = 0; lsnStartTs = Date.now(); lsnLastSound = Date.now(); lsnPendingSend = false; lsnReason = '';
    lsnVad = (window.KVad ? KVad.create(HF, lsnStartTs) : null);   // O-0177 ③ 소음 적응 판정(vad.js 없으면 아래 예전 판정)
    chatRecording = true; setChatMic(true);
    if (auto) setConvoStatus('말씀하십시오… (끝나면 자동으로 보냅니다)');
    stageLive('');
    r.start();
    stopAmpPoll();
    ampTimer = setInterval(pollAmp, HF.POLL);
  }
  var lsnVad = null;
  function pollAmp() {
    if (!chatRecording) { stopAmpPoll(); return; }
    var r = chatRecorder; if (!r || !r.getAmplitude) return;
    if (ampBusy) return; ampBusy = true;
    r.getAmplitude().then(function (level) {
      ampBusy = false;
      if (!chatRecording) return;
      var now = Date.now();
      if (lsnVad) {
        var res = KVad.step(lsnVad, level, now);
        lsnSpoke = lsnVad.spoke;
        if (res) endListen(res);
        return;
      }
      if (level >= HF.THRESH) { lsnLastSound = now; lsnSpeechMs += HF.POLL; if (lsnSpeechMs >= HF.MIN_SPEECH_MS) lsnSpoke = true; }
      if (lsnSpoke && (now - lsnLastSound) >= HF.SILENCE_MS) { endListen('silence'); return; }
      if (!lsnSpoke && (now - lsnStartTs) >= HF.NOSPEECH_MS) { endListen('nospeech'); return; }
      if ((now - lsnStartTs) >= HF.MAX_TURN_MS) { endListen(lsnSpoke ? 'max' : 'nospeech'); return; }
    }).catch(function () { ampBusy = false; });
  }

  /* ==================== O-0177 ② 폰에서 바로 받아쓰기(KSpeech 네이티브 플러그인) ====================
   * 말하는 동안 안드로이드 인식기가 부분 결과(글자)를 계속 준다 → 무대 아래에 실시간 표시.
   * 말 끝: 부분 결과가 STT_END_MS(0.9초, 3초 넘게 말했으면 1.2초) 동안 바뀌지 않으면 인식기에 「마무리」를 시키고
   *        최종 글자(없으면 마지막 부분 결과)를 기존 글 경로(submit_memo)로 보낸다 — meta.voice+meta.stt='device'(음성 턴, PC 전사 생략).
   * 폴백: 플러그인 없음(옛 APK·PC판)·「사용 불가」·시작 실패·인식 오류 → 같은 턴을 곧장 녹음→PC 전사 경로로.
   *       실패가 두 번 쌓이거나 권한 거부면 이번 실행 동안은 받아쓰기를 끄고 녹음 경로만 쓴다(같은 실패를 매번 겪지 않게).
   * ⚠️ 소리 파일을 만들지 않으므로 서버에 오디오가 올라가지 않는다(지금보다 개인정보 노출이 줄어든다). */
  var KS = null;
  try { if (window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform() && Capacitor.Plugins) KS = Capacitor.Plugins.KSpeech || null; } catch (e) { KS = null; }
  var ks = { checked: false, ok: false, onDevice: false, fails: 0, off: false, p: null };
  // O-0189: stt.s = 말 끝 판정 상태(vad.js KVad.stt*) — 이어 붙인 글(acc)·지금 토막(cur)·마지막으로 말한 때·큰 소리 난 때
  var stt = { on: false, s: null, timer: null, finishing: false, finWait: null, why: '' };
  function sttUsable() { return !!(VC.DEVICE_STT && KS && ks.ok && !ks.off && window.KVad && KVad.sttNew) && !(window.SmartMarkup && SmartMarkup.micOn && SmartMarkup.micOn()) && !(window.HealthVoice && HealthVoice.micOn && HealthVoice.micOn()) && !(window.JarvisVoice && JarvisVoice.micOn && JarvisVoice.micOn()); }   // O-0544: 수정 요청 메모 받아쓰기 중이면 채팅 받아쓰기를 켜지 않는다(녹음 경로로)
  function ksInit() {
    if (!VC.DEVICE_STT || !KS) return Promise.resolve(false);
    if (ks.p) return ks.p;
    try {
      KS.addListener('partial', function (e) { sttOnPartial(e && e.text); });
      KS.addListener('segment', function (e) { sttOnSegment(e || {}); });      // O-0189: 인식기가 스스로 끝낸 토막(다시 듣는 중)
      KS.addListener('rms', function (e) { sttOnRms(e && e.db); });            // O-0189: 소리 크기
      KS.addListener('speech', function () { if (stt.on && stt.s) stt.s.lastLoud = Date.now(); });
      KS.addListener('final', function (e) { sttDiag(e); sttOnFinal(e && e.text); });
      KS.addListener('error', function (e) { sttDiag(e); sttOnError(e || {}); });
      KS.addListener('diag', function (e) { if (e && e.k) sttDiag({ diag: e }); });   // O-0233: 듣기 시작(s)·준비됨(r) 때의 소리 통로 상태
    } catch (e) {}
    ks.p = KS.available().then(function (r) {
      ks.checked = true; ks.ok = !!(r && r.available); ks.onDevice = !!(r && r.onDevice);
      return ks.ok;
    }).catch(function () { ks.checked = true; ks.ok = false; return false; });
    return ks.p;
  }
  function stageLive(t, mode) {
    var el = $('chatKStageLive'); if (!el) return;
    t = String(t || '');
    if (t.length > 64) t = '…' + t.slice(-62);     // O-0189: 이어 붙여 길어지면 끝부분(방금 한 말)이 보이게
    el.textContent = t;
    el.className = 'kstage-live' + (mode ? ' ' + mode : '');
    try { callCaption(); } catch (e) {}            // v9.6: 전체 화면 자막의 「나:」 줄
  }
  /* O-0189(v8.9) 말 끝 판정 — 「말하고 있는데 끊고 보내 버린다」 고침
   *  v8.8 이 끊은 조건 두 가지(코드로 확인):
   *   (가) 부분 결과(글자)가 0.9초(3초 넘게 말했으면 1.2초) 안 바뀌면 끝 — 생각하며 1초만 쉬어도 걸린다. 인식기 자체 판정보다 늘 먼저 걸리는 쪽.
   *   (나) 인식기가 스스로 끝내 결과(onResults)를 주면 곧바로 전송 — v8.8 은 인식기에 「1.2~1.5초 조용하면 끝」이라고까지 알려 줬다.
   *  이제: 인식기는 이어 듣기(continuous) — 스스로 끝내도 보내지 않고 곧바로 다시 들으며 글을 이어 붙인다.
   *        보내는 때는 ① 새 글자도 큰 소리도 없이 「말 끝 기다림」(기본 2초)이 지났을 때 ② [다 말했어요]를 눌렀을 때 ③ 60초를 채웠을 때뿐.
   *  끝난 이유(quiet/manual/max)·말한 길이·토막 수는 meta.vend 로 PC에 보내 [지연] 로그에 남는다(글 내용 아님 — 다음에 원인 추적용). */
  function sttCfg() { return { endMs: endWaitMs(), noSpeechMs: VC.STT_NOSPEECH_MS, maxMs: VC.STT_MAX_MS }; }
  /* O-0233 효과음 진단 값 — 폰 플러그인이 알려 주는 「소리 통로 상태」를 이번 턴에 모아 두었다가 meta.vend.dg 로 PC에 보낸다.
   *  들어가는 것: 적용한 효과음 값·통로별 음량과 음소거 여부·줄이기 호출의 결과(성공/안 먹힘/예외 이름)·소리 출력 기기 종류·
   *              실제로 쓴 인식기·듣는 동안 소리를 낸 재생기의 쓰임새. 글 내용·소리·개인정보는 없다.
   *  s=듣기 시작 직후, r=준비됨 0.35초 뒤, e=끝(되돌리기 전). 옛 APK(v9.1 이하)는 이 값을 주지 않으므로 dg 칸이 그냥 빠진다. */
  function sttDiag(e) {
    if (!e || !stt.on) return;
    if (typeof e.onDevice === 'boolean') stt.od = e.onDevice;       // 실제로 쓴 인식기(기기 내/일반)
    var d = e.diag;
    if (!d || typeof d !== 'object' || !d.k) return;
    var k = String(d.k); if (k !== 's' && k !== 'r' && k !== 'e') return;
    var c = {}; for (var x in d) { if (x !== 'k' && Object.prototype.hasOwnProperty.call(d, x)) c[x] = d[x]; }
    (stt.dg = stt.dg || {})[k] = c;
  }
  function sttDiagTake() {
    var d = stt.dg; if (!d) return null;
    try {
      if (JSON.stringify(d).length <= 2400) return d;
      ['s', 'r', 'e'].forEach(function (k) { if (d[k]) { delete d[k].pb; delete d[k].pl; } });   // 너무 길면 재생기 목록부터 뺌
      return JSON.stringify(d).length <= 2400 ? d : { s: { m: d.s && d.s.m, act: d.s && d.s.act, cut: 1 } };
    } catch (x) { return null; }
  }
  function sttListen() {
    var now = Date.now();
    stt = { on: true, s: KVad.sttNew(now), timer: null, finishing: false, finWait: null, why: '', dg: null, od: null };
    setChatMic(true);
    setConvoStatus('말씀하십시오… (끝나면 자동으로 보냅니다)');
    stageLive('');
    var w = endWaitMs();
    var me = stt;
    KS.start({ lang: 'ko-KR', partial: true, continuous: true, muteRestart: !!VC.STT_MUTE_RESTART, sfx: sfxMode,   // O-0223 효과음
               completeMs: w + 1500, possiblyMs: w + 1000, minMs: 3000 }).then(function (r) {
      if (me === stt && r && typeof r.onDevice === 'boolean' && stt.od === null) stt.od = r.onDevice;   // O-0233: 이번에 실제로 만든 인식기
    }).catch(function (e) {
      sttOnError({ reason: (e && e.code) || 'start' });
    });
    stt.timer = setInterval(sttTick, 150);
  }
  function sttCleanup() {
    if (stt.timer) { clearInterval(stt.timer); stt.timer = null; }
    if (stt.finWait) { clearTimeout(stt.finWait); stt.finWait = null; }
    stt.on = false; stt.finishing = false;
    setChatMic(false);
  }
  function sttTick() {
    if (!stt.on || stt.finishing) return;
    var now = Date.now();
    if (!isOpen(chatView) || document.hidden) {      // 화면을 떠나면 조용히 멈춤(돌아오면 visibilitychange 가 다시 듣기)
      sttCleanup(); try { KS.cancel(); } catch (e) {}
      if (convoOn) setConvoStatus('말씀을 기다립니다…');
      return;
    }
    var r = KVad.sttCheck(stt.s, now, sttCfg());
    if (r === 'quiet' || r === 'max') { sttFinish(r); return; }
    if (r === 'nospeech') { sttCleanup(); try { KS.cancel(); } catch (e) {} listenMiss('nospeech'); return; }
  }
  function sttFinish(why) {
    if (!stt.on || stt.finishing) return;
    stt.finishing = true; stt.why = why || 'quiet';
    stt.finAt = Date.now();                       // O-0210: 측정용(말 끝 기다림 값은 건드리지 않음)
    if (stt.timer) { clearInterval(stt.timer); stt.timer = null; }
    try { KS.stop(); } catch (e) {}
    stt.finWait = setTimeout(function () { try { KS.cancel(); } catch (e) {} sttDone(); }, VC.STT_FINAL_WAIT_MS);
  }
  function sttOnPartial(t) {
    if (!stt.on || stt.finishing) return;
    if (KVad.sttPartial(stt.s, t, Date.now())) stageLive(KVad.sttText(stt.s));
  }
  function sttOnSegment(e) {                          // 인식기가 스스로 끝냄 → 글만 이어 붙이고 계속 듣는다(보내지 않음)
    if (!stt.on || stt.finishing) return;
    KVad.sttSegment(stt.s, e.text, Date.now());
    stageLive(KVad.sttText(stt.s));
  }
  function sttOnRms(db) {
    if (!stt.on || stt.finishing) return;
    KVad.sttRms(stt.s, Number(db), Date.now(), VC.STT_LOUD_DB);
  }
  function sttOnFinal(t) {
    if (!stt.on) return;
    if (!stt.finishing) { sttOnSegment({ text: t }); return; }   // 마무리를 시킨 적이 없는데 온 결과(옛 방식 응답) → 토막으로만
    KVad.sttSegment(stt.s, t, Date.now());
    sttDone();
  }
  function sttOnError(e) {
    if (!stt.on) return;
    var why = String(e.reason || '');
    var has = !!KVad.sttText(stt.s);
    if (stt.finishing) { if (has) sttDone(); else { sttCleanup(); listenMiss('nospeech'); } return; }
    if (why === 'nospeech' || why === 'nomatch') {    // 이어 듣기가 안 되는 상황에서 온 「말 없음」 — 들은 게 있으면 그걸로
      if (has) { stt.why = 'rec-' + why; stt.finishing = true; sttDone(); } else { sttCleanup(); listenMiss('nospeech'); }
      return;
    }
    if (why === 'recording') {        // v9.8: 네이티브가 「회의 녹음 중」이라 받아쓰기를 열지 않았다 — 녹음 경로로 넘기지 않고 멈춘다
      sttCleanup(); try { KS.cancel(); } catch (x) {}
      toast(REC_BUSY_VOICE, 3200); if (convoOn) stopConvo(true);
      return;
    }
    ks.fails++;
    if (why === 'permission' || why === 'unavailable' || ks.fails >= 2) ks.off = true;
    if (has) { stt.why = 'err-' + (why || 'x'); stt.finishing = true; sttDone(); return; }   // 이미 들은 말은 버리지 않고 보냄
    sttCleanup(); try { KS.cancel(); } catch (x) {}
    if (convoOn && isOpen(chatView)) startRecListen(true);   // 같은 턴을 녹음 경로로 바로 이어서
  }
  function sttDone() {
    if (!stt.on) return;
    var s = stt.s, why = stt.why || 'quiet';
    sttCleanup();
    if (s.cur) KVad.sttSegment(s, '', Date.now());   // 남은 부분 결과가 있으면 이어 붙임
    var text = KVad.sttText(s);
    if (!text) { listenMiss('nospeech'); return; }
    convoMiss = 0; ks.fails = 0;
    var imgs = chatPendingImages.slice(); chatPendingImages = []; renderPending();
    if (convoOn) setConvoStatus('케이가 답하는 중…');
    stageLive(text, 'sent');
    // O-0233: od = 이번 턴에 「실제로 쓴」 인식기(예전에는 앱을 켤 때 한 번 물어본 값이라, 기기 내 인식이 안 돼 일반 인식기로 넘어가도 기기내로 찍혔다)
    var vend = { p: 'dev', end: why, wait: endWaitMs(), ms: Math.max(0, (s.lastAct || 0) - (s.first || s.t0)),
                 total: Date.now() - s.t0, segs: s.segs, od: (typeof stt.od === 'boolean' ? stt.od : ks.onDevice) ? 1 : 0,
                 fin: stt.finAt ? Math.max(0, Date.now() - stt.finAt) : 0,   // O-0210: 말 끝 판정 → 보내기까지(마지막 글자 기다림)
                 sfx: sfxMode };                                               // O-0233: 이 턴에 고른 효과음 값
    var dg = sttDiagTake(); if (dg) vend.dg = dg;                              // O-0233: 소리 통로 진단 값(있을 때만)
    sendChatTurnUI({ text: text, files: imgs, sttDevice: true, opus: takeOpus(), vend: vend, replyTo: takeReplyVoice(text) });   // (O-0545) 답장 띠가 있으면 이 턴에(음성 대화 중엔 3글자 이상일 때만)
  }
  // O-0189 [다 말했어요] — 기다리지 않고 지금 보내기(받아쓰기·녹음 경로 공통)
  function sayDone() {
    if (stt.on) { if (!stt.finishing) sttFinish('manual'); return; }
    if (chatRecording) { endListen('manualsend'); return; }
  }
  function listenMiss(reason) {
    if (convoOn) {
      convoMiss++;
      if (convoMiss >= HF.MAX_MISS) { stopConvo(true); toast('말씀이 없어 대화를 멈췄습니다. 다시 시작하려면 「음성 대화」를 켜십시오.'); }
      else { setConvoStatus('말씀을 기다립니다…'); scheduleNextListen(500); }
    } else if (reason === 'nospeech') toast('말씀이 안 들렸습니다. 다시 눌러 말씀해 주십시오.');
  }
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && convoOn && isOpen(chatView) && !stt.on && !chatRecording) scheduleNextListen(500);
  });

  /* ==================== O-0177 ④ 무대(케이 얼굴) 탭 → 말 끊고 듣기 ====================
   * 대표님 결정(2026-10-03): 「케이 얼굴 눌러서 내가 다시 말하는 게 낫겠어」 — 목소리로 끼어들기는 만들지 않는다
   * (케이 재생 중 마이크를 끄는 기존 게이트 그대로). 무대 전체가 누르는 자리.
   *   · 케이가 말하는 중·답을 만드는 중 → 소리 즉시 멈춤 + 남은 조각 버림 + 「듣고 있어요」 + 바로 듣기.
   *     PC 쪽 답 만들기는 계속되고, 그 답은 글로 채팅에 남는다(목소리는 안 나옴). 새 말은 다음 턴으로.
   *   · 이미 듣는 중이면 안내만. */
  function onStageTap() {
    if (!VC.TAP_CUT || !convoOn) return;
    if (stt.on || chatRecording) { toast('듣고 있습니다. 말씀하십시오.'); return; }
    vqCut();
    nextListenArmed = false;
    toast('듣고 있습니다.');
    startListen(true);
  }
  if (chatKStage) { chatKStage.addEventListener('click', onStageTap); if (!VC.TAP_CUT) chatKStage.classList.add('notap'); }
  // O-0189: 무대의 [다 말했어요](지금 보내기) · 「기다림」 칩(짧게/보통/길게) — 무대 탭(말 끊기)으로 번지지 않게 stopPropagation
  (function () {
    var b = $('chatKStageSend'), w = $('chatKStageWait');
    if (b) b.addEventListener('click', function (ev) { ev.stopPropagation(); sayDone(); });
    if (w) w.addEventListener('click', function (ev) { ev.stopPropagation(); cycleEndWait(); });
    applyEndWait();
  })();
  function endListen(reason) {
    if (!chatRecording) return;
    stopAmpPoll();
    lsnReason = reason;
    lsnPendingSend = (reason === 'silence' || reason === 'max' || reason === 'manualsend');
    chatRecording = false;                        // onAudio → onListenAudio 곧 옴
    try { chatRecorder.stop(); } catch (e) {}
  }
  function onListenAudio(blob) {
    if (chatMicLabel) chatMicLabel.textContent = '눌러서 말하기';
    var doSend = lsnPendingSend && blob;
    if (doSend) {
      convoMiss = 0;
      var imgs = chatPendingImages.slice(); chatPendingImages = []; renderPending();
      if (convoOn) setConvoStatus('케이가 답하는 중…');
      var vend = convoOn ? { p: 'rec', end: lsnReason, wait: endWaitMs(), total: Date.now() - lsnStartTs } : null;   // O-0189 끝난 이유(로그용)
      sendChatTurnUI({ text: '', files: imgs, audioBlob: blob, opus: takeOpus(), vend: vend, replyTo: takeReplyVoice(null) });   // 음성(+있으면 사진) 전송 · v5.8 오퍼스 1회 · (O-0545) 답장
    } else {
      listenMiss(lsnReason);                     // 말이 없었음/취소(O-0177: 받아쓰기 경로와 같은 처리로 묶음)
    }
  }
  function scheduleNextListen(delay) {
    if (!convoOn || nextListenArmed) return;
    nextListenArmed = true;
    setTimeout(function () {
      nextListenArmed = false;
      if (convoOn && isOpen(chatView) && !awaitingLive() && !kaiPlaying() && !vqHasMore()) startListen(true);
    }, delay || 400);
  }
  var REC_BUSY_VOICE = '회의 녹음 중에는 음성 대화를 쓸 수 없습니다. 글로 보내 주십시오.';
  function startConvo() {
    if (convoOn) return;
    if (window.JarvisVoice && JarvisVoice.active && JarvisVoice.active()) { toast('자비스와 말로 대화하는 중이에요. 먼저 끝내 주세요.', 3000); return; }   // O-1282: 마이크는 하나 — 자비스 말로 대화가 켜져 있으면 막는다
    if (REC_ROAM_V2 && isRecording) { toast(REC_BUSY_VOICE, 3200); return; }   // v9.8: 켜졌다 꺼지지 않게 누르는 순간 막는다
    convoOn = true; convoMiss = 0; updateConvoToggle();
    restartChatReconcile();                       // O-0177: 음성 대화 중엔 답 확인을 빠르게
    toast('음성 대화를 시작합니다. 말씀하시면 자동으로 오갑니다. 끝내려면 다시 누르십시오.');
    // O-0177 ②: 받아쓰기 가능 여부를 먼저 확인(첫 확인만 0.1초 안팎) → 그다음 듣기 시작
    ksInit().then(function () {
      if (!convoOn) return;
      if (!awaitingLive() && !kaiPlaying()) startListen(true);
      else setConvoStatus('케이가 답하는 중…');
    });
  }
  function stopConvo(auto) {
    convoOn = false; nextListenArmed = false; convoMiss = 0;
    updateConvoToggle(); stopAmpPoll();
    restartChatReconcile();                       // O-0177: 확인 간격을 평소(2.5초)로
    if (stt.on) { sttCleanup(); try { KS.cancel(); } catch (e) {} }   // O-0177 ②
    vqReset(null); stageLive('');
    if (chatRecording) { chatRecording = false; lsnPendingSend = false; try { chatRecorder.stop(); } catch (e) {} }
    try { if (kaiAudio) kaiAudio.pause(); } catch (e) {}
    setConvoStatus(null);
    if (chatMicLabel) chatMicLabel.textContent = '눌러서 말하기';
    if (!auto) toast('음성 대화를 끝냈습니다.');
  }
  function updateConvoToggle() {
    if (chatConvoToggle) {
      chatConvoToggle.setAttribute('aria-pressed', convoOn ? 'true' : 'false');
      if (chatConvoLabel) chatConvoLabel.textContent = convoOn ? '대화 끝내기' : '음성 대화 시작';
    }
    if (chatMic) chatMic.disabled = convoOn;      // 연속 대화 중엔 단발 마이크 비활성(루프가 제어)
    if (!convoOn) setConvoStatus(null);
    setConvoStage(convoOn);                       // (O-0124) 음성 대화 무대 켜기/끄기
  }
  // 단발(한 번 누르면 말 끝날 때 자동 전송). 듣는 중 다시 누르면 지금 보내기(자동종료 안 될 때 대비).
  function toggleChatMic() {
    if (convoOn) { toast('음성 대화 중입니다.'); return; }
    if (anyAwaiting()) { toast('앞 답을 받은 뒤에 말할 수 있습니다.'); return; }
    if (isRecording) { toast(REC_ROAM_V2 ? REC_BUSY_VOICE : '먼저 홈의 녹음을 마쳐 주십시오.', REC_ROAM_V2 ? 3200 : 0); return; }
    if (!chatRecording) startListen(false);
    else endListen('manualsend');
  }

  /* ---- 답변별 [듣기]: 평소엔 그 답의 mp3 가 없으니 "온디맨드"로 그때 생성해 재생 ----
   * (안 들을 답은 생성 안 함 = 가장 효율적) 이미 vurl 이 있으면(연속 대화 등) 바로 재생. */
  function findKByLid(lid) { for (var i = 0; i < chatMsgs.length; i++) { if (chatMsgs[i].role === 'k' && chatMsgs[i].lid === lid) return chatMsgs[i]; } return null; }
  /* ---- O-0468 [듣기]의 상태 = 한 번에 한 말풍선(「다시 누르면 멈추게」) ----
   *   listenSt = { lid, ph:'load'(목소리 준비 중)|'play'(읽는 중), dev(이 기기 음성으로 읽는 중) } · 없으면 모두 [듣기]
   *   예전에는 단추(DOM)에 표시를 붙여 두어서, 새 메시지가 와 채팅을 다시 그리면 표시가 사라지고 「다시 누름」은 처음부터 다시 틀었다(멈출 길이 없었다).
   *   · 읽는 중인 단추를 다시 누름 → 바로 멈춤 · 다른 말풍선을 누름 → 앞 소리는 멈추고 새것(겹치지 않는다)
   *   · 준비 중에 다시 누름 → 기다림을 그만둔다(준비가 끝나도 틀지 않는다). PC 에 이미 청한 소리는 받아만 둔다 → 다음에 누르면 바로 나온다(같은 글을 두 번 청하지 않는다)
   *   · 단추 글·모양은 listenFace 한 곳에서 정한다(채팅을 다시 그려도 같다).  LISTEN_STOP=false 면 예전 동작(다시 누르면 처음부터 · 준비 중엔 못 누름). */
  var LISTEN_STOP = true;
  var listenSt = null, listenTapT = 0;
  var ttsJobs = {};                                  // lid → { id, tok } : PC 에 청해 둔 목소리(아직 만드는 중)
  function listenBtnOf(lid) { return (chatLog && lid) ? chatLog.querySelector('.voiceplay[data-lid="' + lid + '"]') : null; }
  function listenFace(m) {                           // [붙일 class, 속 글, 화면 읽기용 이름]
    var st = (listenSt && listenSt.lid === m.lid) ? listenSt : null;
    if (st && st.ph === 'load') return ['loading', '<svg><use href="#i-sound"/></svg>준비 중…', LISTEN_STOP ? '목소리 준비 중 · 누르면 그만둡니다' : '목소리 준비 중'];
    if (st && LISTEN_STOP) return ['playing', '<svg><use href="#i-stop"/></svg>멈춤', '읽는 중 · 누르면 멈춥니다'];
    // v8.3(O-0161): 사무소가 미리 목소리를 붙여 보낸 방송(아침 브리핑 --tts)은 「▶ 듣기」(아직 안 들은 것). 그 밖은 예전 그대로.
    return [st ? 'playing' : '', '<svg><use href="#i-sound"/></svg>' + (m.vurl ? ((m.bid && m.vtts && !m.vplayed) ? '▶ 듣기' : '다시 듣기') : '듣기'), ''];
  }
  function listenBtnHtml(m) {
    var f = listenFace(m);
    return '<button type="button" class="voiceplay' + (f[0] ? ' ' + f[0] : '') + '" data-lid="' + m.lid + '"' + (f[2] ? ' aria-label="' + f[2] + '"' : '') +
      (f[0] === 'playing' && LISTEN_STOP ? ' aria-pressed="true"' : '') + (f[0] === 'loading' && !LISTEN_STOP ? ' disabled' : '') + '>' + f[1] + '</button>';
  }
  function listenPaint(lid) {                        // 그 말풍선 단추만 지금 상태로 고쳐 그린다(채팅 전체를 다시 그리지 않는다)
    var b = listenBtnOf(lid), m = b ? findKByLid(lid) : null; if (!m) return;
    var f = listenFace(m);
    b.classList.toggle('playing', f[0] === 'playing'); b.classList.toggle('loading', f[0] === 'loading');
    if (f[2]) b.setAttribute('aria-label', f[2]); else b.removeAttribute('aria-label');
    if (f[0] === 'playing' && LISTEN_STOP) b.setAttribute('aria-pressed', 'true'); else b.removeAttribute('aria-pressed');
    if (f[0] === 'loading' && !LISTEN_STOP) b.setAttribute('disabled', ''); else b.removeAttribute('disabled');
    b.innerHTML = f[1];
  }
  function listenSet(lid, ph, dev) {
    var old = listenSt;
    listenSt = { lid: lid, ph: ph, dev: !!dev };
    if (old && old.lid !== lid) listenPaint(old.lid);
    listenPaint(lid);
    return listenSt;
  }
  function listenClear() { var st = listenSt; if (!st) return; listenSt = null; listenPaint(st.lid); }
  function listenAudioEnd() { if (listenSt && listenSt.ph === 'play' && !listenSt.dev) listenClear(); }   // 케이 목소리(mp3)가 멈췄다
  /* 지금 [듣기]로 나는 소리·기다림을 끝낸다. [멈춤]을 누른 때(user=true)와, 다른 말풍선의 [듣기]를 누른 때(user=false) 쓴다. */
  function listenStop(user) {
    var st = listenSt; if (!st) return false;
    listenSt = null;
    lsqAbort();                                        // v9.28: 긴 글 조각 재생·PC 의 앞서 만들기도 함께 멈춘다(PC 에 「그만」 신호)
    if (st.ph === 'load') { var jc = ttsJobs[st.lid]; if (jc) jc.cancelled = true; }   // 아직 첫 조각 전이면: 조각이 보이는 대로 PC 에 「그만」
    if (st.ph === 'play') {
      if (st.dev) { try { if (window.KChar) KChar.voice.stop(); } catch (e) {} }
      else { kaiStopSeq = kaiPlaySeq; try { if (kaiAudio && !kaiAudio.paused) kaiAudio.pause(); } catch (e) {} }
    }
    listenPaint(st.lid);
    // 음성 대화 중에 자동으로 나오던 답을 [멈춤]으로 끊었으면 — 목소리가 끝났을 때와 같이 다음 말을 듣는다(대화가 멈춰 서지 않게)
    if (user && st.ph === 'play' && !st.dev && convoOn) scheduleNextListen(350);
    return true;
  }
  /* v9.8(O-0442) 회의 녹음 중에 소리를 내려 할 때 — 한 번 확인한 뒤 재생한다(스피커 소리가 회의 자리에 나고 녹음에도 들어간다).
   *   이미 나고 있는 소리를 멈추는 누름은 묻지 않는다. */
  function recSoundGuard(go) {
    if (!REC_ROAM_V2 || !isRecording) { go(); return; }
    openSheet('회의 녹음 중입니다', '지금 들으시면 폰에서 소리가 나고 녹음에도 들어갑니다.', '그래도 듣기', go, null, null,
      { cancelLabel: '닫기', positive: true, icon: 'i-sound' });
  }
  function onListenBtn(lid, btn) {
    if (listenSt && listenSt.lid === lid) {            // 지금 읽는 중·준비 중인 그 단추를 다시 눌렀다 — 묻지 않는다
      if (Date.now() - listenTapT < 350) return;       //   연달아 두 번 눌린 것(더블 탭)은 한 번으로 본다 — 켜자마자 꺼지지 않게
      if (LISTEN_STOP || listenSt.dev) { listenStop(true); return; }
      if (listenSt.ph === 'load') return;
      onListenBtnGo(lid); return;                      // (LISTEN_STOP=false) 예전처럼 처음부터 다시
    }
    listenTapT = Date.now();
    recSoundGuard(function () { onListenBtnGo(lid); });
  }
  function onListenBtnGo(lid) {
    var m = findKByLid(lid); if (!m) return;
    listenStop(false);                                 // 앞의 소리·기다림은 여기서 끝낸다(둘이 겹쳐 나지 않게)
    m._recAsk = !!isRecording;                         // 녹음 중에 「그래도 듣기」로 청한 것 — 준비되면 바로 틀어도 된다
    // v6.0: 「목소리」에서 이 기기 음성을 골랐으면 PC 요청 없이 바로 기기에서 읽는다(무료·즉시).
    var dv = KV_DEVICE && window.KChar && KChar.voice.active();   // O-0490: 기기 음성을 뺐다(KV_DEVICE=false) — 골라 두신 저장값이 있어도 PC 가 만든 케이 목소리로 간다
    if (dv && m.text) {
      try { if (kaiAudio && !kaiAudio.paused) kaiAudio.pause(); } catch (e) {}
      var st = listenSet(lid, 'play', true);
      var fin = function () { if (listenSt === st) listenClear(); };
      if (KChar.voice.speak(m.text, dv, { onend: fin, onerror: fin })) return;
      fin();                                           // 기기 음성 실패 → 아래 케이 기본 목소리로
    }
    if (window.KChar && KChar.voice.speaking()) KChar.voice.stop();
    unlockKaiAudio();
    // v8.3: 사무소가 미리 붙인 목소리(서명 주소 7일)는 6일 반이 지나면 만료로 보고 그때 새로 만든다(예전 [듣기]와 같은 길)
    if (m.vurl && m.vtts && m.ts && (Date.now() - m.ts) > 6.5 * 86400000) { m.vurl = null; m.vtts = false; }
    if (m.vurl) {
      if (m.vtts && !m.vplayed) { m.vplayed = true; saveChatMsgs(); }
      playKaiVoice(m.vurl, lid); return;
    }
    listenSet(lid, 'load', false);
    if (ttsJobs[lid]) { ttsJobs[lid].cancelled = false; return; }   // 앞서 청해 둔 소리가 아직 만들어지는 중 — 다시 청하지 않고 그것을 기다린다 (v9.28: 그만뒀다가 다시 누른 것이면 「그만」 표시를 거둔다)
    var job = ttsJobs[lid] = { id: OfficeBridge.uuid(), tok: OfficeBridge.token(), t0: Date.now(), told: false, away: false };
    OfficeBridge.requestTts(job.id, job.tok, m.text || '', { stream: LISTEN_STREAM }).then(function () {
      pollTts(job, m, 0);
    }).catch(function () { ttsEnd(job, m, '준비하지 못했습니다. 다시 눌러\u00a0주십시오.'); });
  }
  function ttsWaiting(m) { return !!(listenSt && listenSt.ph === 'load' && listenSt.lid === m.lid); }   // 화면에서 이 소리를 기다리는 중인가
  function ttsEnd(job, m, msg) {                       // 못 만든 채로 끝남 — 기다리던 중이면 단추를 되돌리고 알린다(그만둔 뒤면 조용히)
    if (ttsJobs[m.lid] === job) delete ttsJobs[m.lid];
    if (!ttsWaiting(m)) return;
    listenClear(); toast(tw(msg));
  }
  /* 기다리는 방식(O-0468 이어서): 느린 목소리로 긴 글이면 몇 분이 걸린다.
   *   · 0.7초마다 확인, 1분이 넘으면 2초마다. PC 가 알려 준 시간(kvListenWaitS)을 넘기면 그만둔다(안 알려 주면 예전처럼 40번).
   *     그만두기 전에 한 번은 꼭 확인한다 — 앱이 뒤에 가 있던 동안 이미 다 만들어졌을 수 있다.
   *   · 10초가 넘으면 한 번만 「만드는 중」 안내. 단추는 그동안 「준비 중…」(다시 누르면 그만둔다).
   *   · 다 됐을 때 채팅 화면이 아니거나 앱이 뒤에 있었으면 틀지 않는다 → 단추 「다시 듣기」 + 안내(갑자기 소리가 나지 않게). */
  /* ==================== v9.28 긴 글 [듣기] — 조각으로 이어 듣기 ====================
   * 요청(2026-10-21): 「긴 글도 끝까지 읽어 주도록 시간 제한을 없애라」. PC 는 긴 글을 문장 묶음 조각으로 나눠 앞에서부터 만들어
   * 처리 중인 행의 summary_json.listen_parts=[{u}] 에 하나씩 붙인다(listen_total=전체 조각 수). 앱은 먼저 된 조각부터 차례로 틀고,
   * 조각을 틀기 시작할 때마다 PC 에 ack 신호를 보내(앞서 만들 창을 연다), [멈춤]을 누르거나 다른 걸 누르면 stop 신호를 보낸다.
   * 기다리는 한도는 총 시간이 아니라 「새 조각이 안 오는 시간」(LSQ_IDLE_S)뿐이라 아무리 긴 글도 끝까지 이어진다.
   * 끝나면 PC 가 붙여 준 한 덩어리(voice_url)를 저장해 「다시 듣기」는 그것을 튼다. 옛 PC(listen_parts 를 모름)는 예전 그대로 한 덩어리를 기다린다.
   * LISTEN_STREAM=false 면 요청에 표시를 싣지 않고 조각도 틀지 않는다 = v9.27 과 같은 동작. */
  var LISTEN_STREAM = true;
  var LSQ_IDLE_S = 420;                                // 새 조각이 이만큼 안 오면 그만둔다(느린 목소리의 조각 하나는 몇 분 걸릴 수 있다)
  var lsq = null;                                      // { job, lid, parts[], next, busy, done, incomplete, cut, pre[] }
  function lsqOf(job) { return (lsq && lsq.job === job) ? lsq : null; }
  function lsqAlive(q) { return !!(q && lsq === q && listenSt && listenSt.lid === q.lid); }
  function lsqCtl(q, op, n) { try { if (q.job.stream) OfficeBridge.sendTtsCtl(q.job.id, op, n).catch(function () {}); } catch (e) {} }
  function lsqPre(q) {                                 // 다음 조각을 미리 받아 둔다(이어 틀 때 틈을 줄임)
    var i = q.next, u = q.parts[i];
    if (u && !q.pre[i]) { try { var pa = new Audio(); pa.preload = 'auto'; pa.src = u; q.pre[i] = pa; } catch (e) {} }
    if (q.pre[i - 2]) q.pre[i - 2] = null;
  }
  function lsqAbort() {                                // 소리·기다림을 끝냈다(멈춤 · 다른 소리 · 끊김) → PC 에 그만 신호
    var q = lsq; if (!q) return;
    lsq = null; q.job.cancelled = true;
    if (q.job.stream && !q.job.ended) {
      lsqCtl(q, 'stop', 0); q.job.ended = true;
      if (ttsJobs[q.lid] === q.job) delete ttsJobs[q.lid];
    }
  }
  function lsqFinish(q) {
    if (lsq === q) lsq = null;
    if (listenSt && listenSt.lid === q.lid) listenClear();
    if (q.incomplete) toast(tw('여기까지만 읽어 드렸습니다. 다시 누르면 처음부터 들려 드립니다.'), 3600);
    else if (q.cut > 0) toast(tw('글이 너무 길어 앞쪽만 읽어 드렸습니다.'), 3600);
  }
  /* 다음 조각을 튼다 · 없으면 끝(done)이면 마무리, 아니면 「준비 중」으로 기다린다. 반환: 계속 이어지는 중인가 */
  function lsqPump(q) {
    if (lsq !== q) return false;
    if (!lsqAlive(q)) { lsqAbort(); return false; }
    if (q.busy) return true;
    if (q.next < q.parts.length) {
      var i = q.next++;
      q.busy = true;
      playKaiVoice(q.parts[i], q.lid);
      lsqCtl(q, 'ack', i + 1);
      lsqPre(q);
      return true;
    }
    if (q.done) { lsqFinish(q); return false; }
    if (!(listenSt && listenSt.lid === q.lid && listenSt.ph === 'load')) listenSet(q.lid, 'load', false);
    return true;
  }
  function lsqFeed(job, m, lp, sj) {
    var q = lsqOf(job);
    if (!q) {
      if (!ttsWaiting(m)) return;                      // 기다림을 그만두셨다(멈춤 신호는 cancelled 로 처리)
      var away = job.away || document.hidden || !isOpen(chatView);
      if ((REC_ROAM_V2 && isRecording && !m._recAsk) || away) return;   // 지금은 틀지 않는다(예전과 같은 규칙) — 끝난 뒤 안내
      q = lsq = { job: job, lid: m.lid, parts: [], next: 0, busy: false, done: false, incomplete: false, cut: 0, pre: [] };
    }
    for (var i = q.parts.length; i < lp.length; i++) {
      var u = lp[i] && (lp[i].u || lp[i].url);
      if (u) q.parts.push(u);
    }
    lsqPre(q);
    lsqPump(q);
  }
  function lsqGiveUp(job, m) {                         // 새 조각이 한참 안 온다 — 된 만큼만 읽고 끝낸다
    job.ended = true;
    try { OfficeBridge.sendTtsCtl(job.id, 'stop', 0).catch(function () {}); } catch (e) {}
    if (ttsJobs[m.lid] === job) delete ttsJobs[m.lid];
    var q = lsqOf(job);
    if (q) { q.done = true; q.incomplete = true; if (!q.busy) lsqPump(q); return; }
    if (ttsWaiting(m)) { listenClear(); toast(tw('준비가 지연됩니다. 다시 눌러 주십시오.')); }
  }
  var TTS_READY_NOTE = '「다시\u00a0듣기」를 누르면 들립니다.';
  var ttsReadyHeld = false;                            // 앱이 뒤에 있을 때 준비가 끝남 → 돌아오면 한 번 알린다
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { for (var k in ttsJobs) ttsJobs[k].away = true; return; }
    if (ttsReadyHeld) { ttsReadyHeld = false; toast(tw(TTS_READY_NOTE), 3500); }
  });
  function pollTts(job, m, tries) {
    if (ttsJobs[m.lid] !== job) return;
    var q0 = lsqOf(job); if (q0 && !lsqAlive(q0)) { lsqAbort(); return; }   // v9.28: 다른 일로 소리가 끊겼다 — 더 기다리지 않고 PC 에 「그만」
    OfficeBridge.poll(job.id, job.tok).then(function (res) {
      if (ttsJobs[m.lid] !== job) return;
      var sj0 = (res && res.summary_json) || {};
      var lp = (LISTEN_STREAM && Array.isArray(sj0.listen_parts)) ? sj0.listen_parts : null;
      if (lp && lp.length) {                           // v9.28: PC 가 긴 글을 조각으로 만드는 중(또는 끝) — 새 PC 라는 뜻
        job.stream = true;
        if (lp.length > (job.nparts || 0)) { job.nparts = lp.length; job.tPart = Date.now(); }
        if (job.cancelled) { job.ended = true; delete ttsJobs[m.lid]; OfficeBridge.sendTtsCtl(job.id, 'stop', 0).catch(function () {}); return; }
        lsqFeed(job, m, lp, sj0);
      }
      if (res && res.status === 'done') {
        var url = res.summary_json && res.summary_json.voice_url;
        var qd = lsqOf(job);
        if (qd) {                                      // v9.28: 조각으로 틀던 중이었다 — 남은 조각까지 이어 튼다. 끝난 뒤 「다시 듣기」는 붙인 한 덩어리로
          job.ended = true; delete ttsJobs[m.lid];
          qd.done = true; qd.incomplete = !!sj0.incomplete; qd.cut = parseInt(sj0.cut_chars, 10) || 0;
          if (url && !qd.incomplete) { m.vurl = url; saveChatMsgs(); }
          if (!qd.busy) lsqPump(qd);
          return;
        }
        if (sj0.incomplete) { job.ended = true; ttsEnd(job, m, '준비가 지연됩니다. 다시 눌러\u00a0주십시오.'); return; }   // v9.28: 틀지 못한 채 PC 가 중간에 그만뒀다 — 반쪽 소리를 저장하지 않는다
        if (!url) { ttsEnd(job, m, '음성을 만들지 못했습니다.'); return; }
        var waiting = ttsWaiting(m);
        delete ttsJobs[m.lid];
        m.vurl = url; saveChatMsgs();
        if (!waiting) { listenPaint(m.lid); return; }  // 기다림을 그만두셨다 — 받아만 두고 틀지 않는다(단추 글만 「다시 듣기」로)
        // v9.8: 준비를 청한 뒤에 회의 녹음이 시작됐다면 저절로 틀지 않는다(회의 자리에 소리가 난다)
        var away = job.away || document.hidden || !isOpen(chatView);
        if ((REC_ROAM_V2 && isRecording && !m._recAsk) || away) {
          listenClear();
          if (document.hidden) ttsReadyHeld = true; else toast(tw(TTS_READY_NOTE), 3500);
        }
        else playKaiVoice(url, m.lid);
      } else ttsAgain(job, m, tries, 700);
    }).catch(function () { ttsAgain(job, m, tries, 900); });
  }
  function ttsAgain(job, m, tries, gap) {
    if (ttsJobs[m.lid] !== job) return;
    var el = Date.now() - (job.stream ? (job.tPart || job.t0) : job.t0), w = job.stream ? LSQ_IDLE_S : kvListenWaitS();   // v9.28: 조각이 오는 동안은 총 시간이 아니라 「새 조각이 안 오는 시간」만 센다
    if (w ? el > w * 1000 : tries >= 40) { if (job.stream) { lsqGiveUp(job, m); return; } ttsEnd(job, m, '준비가 지연됩니다. 다시 눌러\u00a0주십시오.'); return; }
    var q1 = lsqOf(job); if (q1 && q1.parts.length - q1.next >= 2) gap = Math.max(gap, 3500);   // 틀 조각이 넉넉하면 천천히 확인
    if (!job.told && el > 10000 && ttsWaiting(m) && isOpen(chatView) && !document.hidden) { job.told = true; toast(tw('목소리 준비 중입니다. 누르면 그만둡니다.'), 3200); }
    setTimeout(function () { pollTts(job, m, tries + 1); }, (el > 60000 || job.stream) ? Math.max(gap, 2000) : gap);
  }

  /* ---- 카메라/갤러리: 케이에게 보여줄 사진 붙이기(전송 전 대기) ---- */
  function renderPending() {
    if (!chatPendingStrip) return;
    if (!chatPendingImages.length && !chatPendingFiles.length) { chatPendingStrip.style.display = 'none'; chatPendingStrip.innerHTML = ''; return; }
    chatPendingStrip.style.display = 'flex';
    chatPendingStrip.innerHTML = '';
    // 사진 미리보기(썸네일)
    chatPendingImages.forEach(function (f, i) {
      var d = document.createElement('div'); d.className = 'pend';
      var im = document.createElement('img');
      thumbSrc(im, f);                            // v6.6: readAsDataURL(통째 읽기) → 주소만
      var b = document.createElement('button'); b.className = 'rm'; b.type = 'button';
      b.innerHTML = '<svg><use href="#i-x"/></svg>';
      b.addEventListener('click', function () { chatPendingImages.splice(i, 1); renderPending(); });
      d.appendChild(im); d.appendChild(b); chatPendingStrip.appendChild(d);
    });
    // 첨부 파일 — 그림이면 썸네일, 그 밖은 이름칩(고른 순서 그대로)
    chatPendingFiles.forEach(function (f, i) {
      var isImg = fileKindOf(f.type, f.name) === 'image';
      var b = document.createElement('button'); b.className = 'rm'; b.type = 'button';
      b.innerHTML = '<svg><use href="#i-x"/></svg>';
      b.addEventListener('click', function () { chatPendingFiles.splice(i, 1); renderPending(); });
      var d = document.createElement('div');
      if (isImg) {
        d.className = 'pend';
        var im = document.createElement('img');
        thumbSrc(im, f);                          // v6.6
        d.appendChild(im); d.appendChild(b);
      } else {
        d.className = 'pend pendfile';
        var ic = document.createElement('span'); ic.className = 'pf-ic';
        ic.innerHTML = '<svg><use href="#' + attachIcon({ mime: f.type, name: f.name }) + '"/></svg>';
        var nm = document.createElement('span'); nm.className = 'pf-name'; nm.textContent = f.name || '파일';
        var sz = document.createElement('span'); sz.className = 'pf-sz'; sz.textContent = f.size ? fmtBytes(f.size) : '';
        d.appendChild(ic); d.appendChild(nm); if (sz.textContent) d.appendChild(sz); d.appendChild(b);
      }
      chatPendingStrip.appendChild(d);
    });
  }
  function onChatCamPicked(fileList) {
    var arr = Array.prototype.slice.call(fileList || []);
    if (!arr.length) return;
    arr = keepSendable(arr);                      // v6.6: 각 45MB(말없이 뺌) → 5GB(넘으면 안내)
    var removed = arr.removed;
    var room = Math.max(0, 6 - chatPendingImages.length);
    if (arr.length > room) { arr = arr.slice(0, room); toast('사진은 한 번에 최대 6장까지입니다.'); }
    if (!arr.length) return;
    chatPendingImages = chatPendingImages.concat(arr);
    renderPending();
    if (!removed) toast('사진을 붙였습니다. 말하거나 질문을 적어 보내십시오.');
  }
  function findMsg(id) { for (var i = 0; i < chatMsgs.length; i++) if (chatMsgs[i].id === id) return chatMsgs[i]; return null; }
  function startChatReconcile() {
    if (chatTimer) return;
    reconcileChat();
    // O-0177: 음성 대화 중엔 VC.POLL_FAST_MS(0.6초)마다 — 목소리 조각·답을 빨리 받는다. 평소엔 예전 2.5초.
    chatTimer = setInterval(reconcileChat, (convoOn && VC.POLL_FAST_MS) ? VC.POLL_FAST_MS : 2500);
  }
  function stopChatReconcile() { if (chatTimer) { clearInterval(chatTimer); chatTimer = null; } }
  function restartChatReconcile() { if (chatTimer) { stopChatReconcile(); startChatReconcile(); } }
  // 대기 중인 질문들의 답을 RPC로 확인해 반영(화면 밖에서도 계속 — 대원칙: 다른 기능과 독립)
  function reconcileChat() {
    var pending = chatMsgs.filter(function (m) { return m.role === 'me' && !m.answered && m.id && m.token; });
    if (!pending.length) { stopChatReconcile(); updateSendEnabled(); return; }
    var nowT = Date.now(), slowChanged = false;
    // ⏰ 하드 타임아웃 sweep(2026-09-22, poll 결과와 독립) — 예전엔 이 시간초과 판정이 poll 의 .then 안에만
    //   있어서, 네트워크가 멈춰 poll 이 영영 안 끝나거나 서버 불통으로 계속 실패하면 답도 못 받고
    //   입력창도 영영 안 풀렸다("한 번 보내면 다음 전송 안 됨"). 이제 벽시계로 직접 풀어준다:
    //   보낸 지 텍스트 6분·첨부 20분이 지나면 poll 상태와 무관하게 answered 로 확정해 잠금을 해제한다.
    var gaveUp = false;
    pending.forEach(function (m) {
      var limitMs = ((m.files || m.opus) ? 20 : 6) * 60 * 1000;   // v5.8: 오퍼스 지정도 첨부처럼 여유(창구 상한 10분)
      if ((nowT - (m.waitFrom || m.ts || 0)) > limitMs) {   // v8.2: 알림 답장은 앱이 넘겨받은 때(waitFrom)부터
        m.answered = true; m._polling = false; m._doneShown = true;
        chatMsgs.push({ role: 'k', text: '죄송합니다, 제 답이 너무 늦어지고 있습니다. 다시 한 번 말씀해 주십시오. (PC가 켜져 있는지 확인해 주십시오.)', ts: Date.now() });
        gaveUp = true;
      }
    });
    if (gaveUp) { saveChatMsgs(); if (isOpen(chatView)) renderChat(); updateSendEnabled(); }
    // 아직 시간이 안 지난 대기 메시지만 다시 추린다(방금 풀린 것 제외).
    pending = chatMsgs.filter(function (m) { return m.role === 'me' && !m.answered && m.id && m.token; });
    if (!pending.length) { stopChatReconcile(); updateSendEnabled(); return; }
    // 답이 늦어지면(약 35초) 한 번만 재렌더 → "케이가 PC에서 확인 중이에요" 안내가 뜨게 한다
    pending.forEach(function (m) { if (!m._slowShown && (nowT - (m.waitFrom || m.ts || 0)) > 35000) { m._slowShown = true; slowChanged = true; } });
    if (slowChanged && isOpen(chatView)) renderChat();
    pending.forEach(function (m) {
      if (m._polling) return; m._polling = true;
      OfficeBridge.poll(m.id, m.token).then(function (res) {
        m._polling = false;
        if (chatMsgs.indexOf(m) === -1) return;    // 사이에 이 질문이 삭제됐으면 답을 붙이지 않음
        if (m.answered || m._doneShown) return;    // 하드 타임아웃 sweep 이 이미 풀었으면 중복 처리 안 함
        if (res && res.status && res.status !== 'done' && markMsgStat(m, res.status) && isOpen(chatView)) renderChat();   // v9.6: 보낸 말 아래 「보냄 → 받았습니다」
        if (res && res.status !== 'done') setAwaitProg(m, res);       // v8.4(O-0162) 진행 표시
        // O-0177 ①: 처리 중에도 목소리 조각이 붙어 있으면 바로 이어 재생(음성 대화 중·끊지 않은 턴만)
        if (res && res.status !== 'done' && m.vs && res.summary_json && Array.isArray(res.summary_json.voice_parts) &&
            convoOn && !m.vcut && isOpen(chatView)) {
          if (m.vin && !m.text && res.transcript) { m.text = String(res.transcript).trim(); saveChatMsgs(); renderChat(); }   // 내 말풍선도 먼저 채움
          if (res.summary_json.voice_parts.length) vlatMark(m.id, 'p1');   // O-0210
          vqFeed(m, res.summary_json.voice_parts);
        }
        if (res && res.status === 'done') {
          m.answered = true; m._doneShown = true; m.prog = '';
          if (m.vin) m.text = (res.transcript || '').trim() || '(음성)';   // 음성 질문 → 전사문을 내 말풍선에 채움
          var reply = res.content_md || (res.summary_json && res.summary_json.reply) || '죄송합니다, 답을 만들지 못했습니다. 다시 한 번 말씀해 주십시오.';
          var atts = OfficeBridge.attachmentsFrom(res);   // 케이가 보낸 첨부(하향)
          var vurl = res.summary_json && res.summary_json.voice_url;   // 케이 목소리(mp3)
          var vparts = res.summary_json && Array.isArray(res.summary_json.voice_parts) ? res.summary_json.voice_parts : null;   // O-0177 ①
          if (vparts && vparts.length) vlatMark(m.id, 'p1');
          vlatMark(m.id, 'done');                     // O-0210
          // O-0210 ⑥: PC가 목소리를 못 만든 턴(voice_fail: 못 만든 조각 수, 전부면 -1)은 알려 준다. 옛 PC는 이 칸을 안 보낸다 = 예전 그대로.
          var vfail = res.summary_json ? Number(res.summary_json.voice_fail || 0) : 0;
          if (vfail && convoOn && !m.vcut && isOpen(chatView)) {
            toast(vfail < 0 ? '목소리를 만들지 못했습니다. 답은 글로 남겼습니다.' : '목소리 일부를 만들지 못했습니다. 답 전체는 글로 확인해 주십시오.');
          }
          if (m.vcut) { vurl = null; vparts = null; }   // O-0177 ④: 무대 탭으로 끊은 턴 — 답은 글로만
          var kmsg = { role: 'k', text: reply, ts: Date.now(), rid: m.id };   // v4.0: 답도 같은 행 id(삭제 시 함께 숨김)
          if (atts.length) kmsg.files = atts;
          if (vurl) kmsg.vurl = vurl;
          chatMsgs.push(kmsg);
          saveChatMsgs();
          setTimeout(pollOrderCards, 1500);          // v5.8: 답이 오면 작업 카드도 곧바로 갱신(PC가 대장에 결과를 막 적은 직후)
          if (isOpen(chatView)) {
            renderChat();
            if (vparts && vparts.length && convoOn) {   // O-0177 ①: 조각 목소리 — 남은 조각까지 이어 재생, 다 끝나면 다음 듣기
              vqFeed(m, vparts);
              if (!(kaiAudio && !kaiAudio.paused && !kaiAudio.ended) && !vqHasMore()) scheduleNextListen(350);
            } else if (vurl) {                   // 음성 대화 모드 답 → 즉시 자동재생(끝나면 다음 듣기)
              if (convoOn) setConvoStatus('케이가 말하는 중…');
              setTimeout(function () {
                var ks = chatLog.querySelectorAll('.bubble.k .voiceplay');
                playKaiVoice(vurl, ks.length ? ks[ks.length - 1] : null);
              }, 80);
            } else if (convoOn) {                // 음성 답이 없으면(생성 실패 등) 곧장 다음 듣기
              scheduleNextListen(700);
            }
          }
          else { chatUnseen++; updateChatBadge(); toast(vurl ? '케이가 음성으로 답했습니다.' : (atts.length ? '케이가 파일을 보냈습니다.' : '케이 답장이 도착했습니다.')); }
          updateSendEnabled();
        } else if (Date.now() - (m.waitFrom || m.ts || 0) > ((m.files || m.opus) ? 20 : 6) * 60 * 1000) {   // 파일 첨부·오퍼스 지정은 여유롭게
          m.answered = true;
          chatMsgs.push({ role: 'k', text: '죄송합니다, 제 답이 너무 늦어지고 있습니다. 다시 한 번 말씀해 주십시오. (PC가 켜져 있는지 확인해 주십시오.)', ts: Date.now() });
          saveChatMsgs(); if (isOpen(chatView)) renderChat(); updateSendEnabled();
        }
      }).catch(function () { m._polling = false; });
    });
  }
  /* ==================== v8.4(O-0162) ① 케이가 지금 뭐 하는지 · ② PC 케이 상태 점 ====================
   * ① PC 채팅 응답기가 처리 중인 행의 progress_msg 에 「캘린더 확인 중…」「문서 읽는 중…」 같은 한 줄을 남긴다.
   *    앱은 원래 2.5초마다 부르던 get_voice_memo(poll) 결과에서 그 줄만 꺼내 점 세 개 옆에 보여 준다(서버 호출 추가 없음).
   *    PC 스위치(v84_switch.json progress_live)가 꺼져 있거나 옛 PC면 줄이 없으니 예전처럼 점만.
   * ② get_k_status(연동 암호)로 PC 응답기의 하트비트(60초)를 읽어 머리줄 얼굴 옆 점: 초록=정상 · 주황=바쁨 · 빨강=PC 응답 없음(3분 넘게 소식 없음).
   *    채팅 화면이 보일 때만 30초마다 1번. 서버 함수가 없거나 PC가 아직 한 번도 안 남겼으면 점을 숨긴다(예전 머리줄 그대로). */
  function progLabel(res) {
    if (!res || res.status !== 'processing') return '';
    var p = String(res.progress_msg || '').trim();
    var mm = /^받는 중 (\d+)\/(\d+)$/.exec(p);                 // 큰 첨부 조각 받기(기존 PC 문구)
    if (mm) return '보내신 파일 받는 중… (' + mm[1] + '/' + mm[2] + ')';
    return p.slice(0, 40);
  }
  function awaitingProg() {
    for (var i = 0; i < chatMsgs.length; i++) {
      var m = chatMsgs[i];
      if (m.role === 'me' && !m.answered && m.id && m.token && m.prog) return m.prog;
    }
    return '';
  }
  function setAwaitProg(m, res) {
    var p = progLabel(res);
    if (p === (m.prog || '')) return;
    m.prog = p;
    updateTypingProg();
  }
  function updateTypingProg() {
    var p = awaitSay();
    var el = chatLog ? chatLog.querySelector('.ktyping .tprog') : null;
    if (el) {
      el.textContent = p; el.style.display = p ? '' : 'none';
    }
    if (convoOn && chatKStage && chatKStage.getAttribute('data-state') === 'think' && chatKStageHint) chatKStageHint.textContent = p || '잠시만 기다려 주십시오';
  }

  var kStatState = null, kStatData = null, kStatBusy = false, kStatMissing = false, kStatLast = 0;
  var kStatErr = false;                               // v9.10: 가장 최근에 PC 상태를 읽으려다 실패했다(통신 · 암호) — 「목록을 불러오지 못했습니다」를 사실일 때만 적으려고
  var KSTAT_DOWN_S = 180;                        // PC 하트비트 60초 × 3 — 이보다 오래 소식이 없으면 「PC 응답 없음」
  function kStatCalc(d) {
    if (!d || !d.updated_at) return null;
    var up = Date.parse(d.updated_at); if (isNaN(up)) return null;
    var now = Date.parse(d.server_now); if (isNaN(now)) now = Date.now();   // 서버 시계 기준(폰 시계가 틀려도 맞게)
    if (d.stopping || (now - up) / 1000 > KSTAT_DOWN_S) return 'down';
    if (kLoginOf(d) === 'expired') return 'login';        // v9.6: PC는 켜져 있지만 클로드 로그인이 풀려 답을 만들지 못하는 상태
    return d.busy ? 'busy' : 'ok';
  }
  /* v9.6 (O-0356 ①의 앱 쪽) PC가 알려 주는 로그인 상태 — k_status 의 login 칸 { state: 'ok'|'soon'|'dying'|'expired', login_until, answer_until }.
   *   PC 스위치(o0356_switch.json 의 kstatus)가 켜졌을 때만 온다. 칸이 없으면 '' → 예전과 똑같이 동작한다.
   *   expired = 지금 답을 못 만든다(상태 'login') · dying = 로그인은 풀렸고 answer_until 까지만 답할 수 있다 · soon = login_until 에 만료 예정. */
  function kLoginOf(d) { var l = d && d.login; return (l && typeof l.state === 'string') ? l.state : ''; }
  function kLoginWhen(iso) {
    var t = Date.parse(iso || ''); if (isNaN(t)) return '';
    var d = new Date(t + 9 * 3600000), n = new Date(Date.now() + 9 * 3600000), hm = d.getUTCHours() + '시' + (d.getUTCMinutes() ? ' ' + d.getUTCMinutes() + '분' : '');
    return (d.getUTCMonth() === n.getUTCMonth() && d.getUTCDate() === n.getUTCDate()) ? '오늘 ' + hm : (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일 ' + hm;
  }
  function kLoginTail() {                                  // 자리에 있을 때(정상·바쁨) 상태 문장 뒤에 붙이는 한 줄
    var d = kStatData || {}, s = kLoginOf(d), l = d.login || {}, w;
    if (s === 'dying') { w = kLoginWhen(l.answer_until); return ' 다만 PC의 로그인이 풀려' + (w ? ' ' + w + '까지만' : ' 곧') + ' 답할 수 있습니다. PC에서 다시 로그인해 주십시오.'; }
    if (s === 'soon') { w = kLoginWhen(l.login_until); return w ? ' PC의 로그인이 ' + w + '에 만료됩니다.' : ''; }
    return '';
  }
  function kAway() { return kStatState === 'down' || kStatState === 'login'; }   // 지금 답을 드리지 못하는 상태인가
  function kStatSentence() {
    var d = kStatData || {};
    if (kStatState === 'ok') return '🟢 지금 자리에 있습니다. 보내시면 바로 답하겠습니다.' + kLoginTail();
    if (kStatState === 'busy') return (d.busy_kind === 'other'
      ? '🟠 지금 다른 창구의 일을 하고 있습니다. 보내시면 끝나는 대로 답하겠습니다.'
      : '🟠 지금 앞의 질문에 답하고 있습니다. 보내시면 차례대로 답하겠습니다.') + kLoginTail();
    if (kStatState === 'login') return '🔴 PC의 클로드 로그인이 풀려 지금은 제가 답을 드리지 못합니다. PC에서 다시 로그인해 주시면 이어서 답하겠습니다.';
    if (kStatState === 'down') {
      var mins = 0;
      try { mins = Math.round((Date.parse(d.server_now) - Date.parse(d.updated_at)) / 60000); } catch (e) {}
      return '🔴 PC가 ' + (mins > 0 && mins < 600 ? mins + '분째 ' : '') + '응답이 없어 지금은 제가 답을 드리지 못합니다. PC가 켜져 있는지, 인터넷이 되는지 확인해 주십시오. 보내 두시면 PC가 켜진 뒤 답하겠습니다.';
    }
    return '';
  }
  /* v9.6 (O-0356 ②) 홈 큰 카드의 한 줄을 사실대로: PC가 응답하지 않으면 그 사실을, 지금 돌아가는 일이 있으면 그 일을 먼저 말한다.
   *   값은 이미 받는 것만 — PC 상태(get_k_status · 채팅 머리줄 점과 같은 값 · 3분 기준) · 작업 현황(ordersRows 의 activity.live).
   *   없으면 null → 오늘 보고 한 줄(today-card.js) 그대로. 알림은 보내지 않는다(화면의 말만 바뀐다). */
  window.SmartHomeSay = function () {
    try {
      // v9.10(O-0449): 폰에 끊긴 녹음 · 보내지 않은 녹음이 남아 있으면 그것부터 말한다(말풍선이 떠 있어도 내리지 않는다 — over)
      var rl = recHomeLine(); if (rl) return { kind: 'rec', over: true, text: rl };
      if (kStatState === 'down') {
        var d = kStatData || {}, mins = 0;
        try { mins = Math.round((Date.parse(d.server_now) - Date.parse(d.updated_at)) / 60000); } catch (e) {}
        return { kind: 'down', text: 'PC와 연결이 끊겨 지금은 답을 드리지 못합니다.' + (mins > 0 && mins < 600 ? ' ' + mins + '분째입니다.' : '') };
      }
      if (kStatState === 'login') return { kind: 'down', text: 'PC의 로그인이 풀려 지금은 답을 드리지 못합니다.' };
      var live = null;
      (ordersRows || []).forEach(function (o) { if (!live && !ORD_CLOSED[o.status] && o.activity && o.activity.live) live = o; });
      if (live) return { kind: 'work', text: '「' + cutText(live.summary || live.id, 18) + '」 — 지금 만들고 있습니다.' };
    } catch (e) {}
    return null;
  };
  // O-1087 홈 케이 대문이 자세를 고를 때 읽는 값(읽기 전용): 안 읽은 케이 소식 수 · 한 줄 상태 종류(down 끊김 / work 만드는 중 / rec 녹음)
  window.SmartDoorState = function () {
    var s = null; try { s = window.SmartHomeSay ? window.SmartHomeSay() : null; } catch (e) {}
    var busy = false, co = false;
    try { busy = !!(isRecording || ofBusy()); } catch (e) {}              // 녹음 중 · 음성 통화 · 시작 인사 · 꾸미기 전신 인사
    try { co = isOpen(chatView); } catch (e) {}
    return { unseen: chatUnseen > 0 ? chatUnseen : (cxUn && cxUn.n > 0 ? cxUn.n : 0), say: s ? (s.kind || '') : '', busy: busy, chatOpen: co };
  };
  var homeDownShown = false;
  function homeSayRepaint() {
    try { if (window.TodayCard && TodayCard.paintSay) TodayCard.paintSay(); } catch (e) {}
    // PC가 응답하지 않는 것을 처음 알게 된 때 한 번, 홈 카드의 얼굴만 8초 동안 걱정하는 표정(움직임 설정과 무관한 정지 사진 한 장 — 다른 자리 얼굴은 그대로)
    try {
      if (!kAway()) { homeDownShown = false; return; }
      var f = document.querySelector('#kHero .kface');
      if (!homeDownShown && f && isOpen(homeView) && window.KChar && KChar.faceFlash) { homeDownShown = true; KChar.ready.then(function () { KChar.faceFlash(f, 'concern', 8000); }); }
    } catch (e) {}
  }
  function renderKStat() {
    try { if (window.PcStatus && PcStatus.homeDot) setTimeout(PcStatus.homeDot, 0); } catch (e) {}   // v9.75(O-0755): 홈 「PC 상태」 줄의 점도 같은 값으로
    var dot = $('kHeadDot'), sub = $('kHeadSub'), btn = $('kHeadBtn'), ps = $('kProfStat');
    if (!dot || !sub) return;
    if (!kStatState) {
      dot.style.display = 'none'; sub.textContent = '소장'; sub.className = '';
      if (btn) btn.setAttribute('aria-label', '케이 프로필 보기');
      if (ps) ps.style.display = 'none';
      return;
    }
    var kcls = kStatState === 'login' ? 'down' : kStatState;   // 로그인 풀림은 「응답 없음」과 같은 빨간 점
    dot.className = 'kstat ' + kcls; dot.style.display = '';
    sub.className = 'kst-' + kcls;
    // 좁은 폰(접은 폴드 등)은 머리줄 자리가 없어 점 색만(글자는 「소장」 그대로) — 넓은 화면(펼친 폴드·PC)에서만 「· 정상」 같은 글을 붙인다(CSS .kst-w)
    var word = kStatState === 'ok' ? '정상' : (kStatState === 'busy' ? '바쁨' : (kStatState === 'login' ? '로그인 풀림' : 'PC 응답 없음'));
    sub.innerHTML = '소장<span class="kst-w"> · ' + word + '</span>';
    if (btn) btn.setAttribute('aria-label', '케이 프로필 보기 — PC 케이 ' + word);
    if (ps) { ps.textContent = kStatSentence(); ps.style.display = ''; }
  }
  function refreshKStat(force) {
    var pass = getSyncPass();
    if (!pass || kStatMissing || !window.OfficeBridge || !OfficeBridge.getKStatus) { if (kStatState) { kStatState = null; renderKStat(); } return; }
    if (kStatBusy) return;
    if (!force && Date.now() - kStatLast < 25000) return;
    kStatBusy = true; kStatLast = Date.now();
    OfficeBridge.getKStatus(pass).then(function (d) {
      kStatBusy = false; kStatErr = false;
      var prev = kStatState;
      if (kvHold && d && d.voice && d.voice.chosen === kvHold.key) kvHold = null;   // v9.7: PC 상태가 방금 바꾼 값을 따라왔다 → 이제부터는 PC 값을 그대로 따른다
      kStatData = d; kStatState = kStatCalc(d);
      renderKStat();
      if (prev !== kStatState) homeSayRepaint();          // v9.6: 홈 카드 한 줄도 그 상태로
      if (isOpen($('kWardrobeView')) && !kvPending) renderKVoices();   // v9.7(O-0401): 꾸미기 「설정」의 케이 목소리 줄(PC 가 내려 준 목록)
      if (prev !== kStatState && isOpen(chatView) && (prev === 'down' || prev === 'login' || kAway())) renderChat();   // 「PC 응답 없음」 안내 줄을 붙이거나 뗀다
    }).catch(function (e) {
      kStatBusy = false;
      var hadErr = kStatErr; kStatErr = !(e && e.notready);   // 서버 함수가 없는 것은 「못 받아 온 것」이 아니다
      if (!hadErr && kStatErr && !kStatData && isOpen($('kWardrobeView'))) { try { renderKVoices(); } catch (e2) {} }   // 받아 둔 것도 없으면 그 줄의 글을 「불러오는 중」에서 사실대로 바꾼다
      if (e && (e.notready || e.badpass)) {          // 서버 함수 없음 → 이번 실행 동안 다시 묻지 않음 / 암호 틀림 → 숨김
        if (e.notready) kStatMissing = true;
        kStatState = null; renderKStat();
        if (e.badpass) { kStatData = null; kvCacheSet(null); }   // v9.7: 암호가 틀리면 받아 둔 목소리 목록도 쓰지 않는다(기기에 적어 둔 것까지 지운다)
        if (isOpen($('kWardrobeView'))) renderKVoices();
      }                                              // 인터넷 끊김 등은 마지막 상태를 그대로 둔다
    });
  }
  setInterval(function () { try { if (!document.hidden && (isOpen(chatView) || isOpen(homeView) || kwSetOpen())) refreshKStat(false); } catch (e) {} }, 30000);   // v9.6: 홈이 보일 때도(홈 카드 한 줄) · v9.7: 꾸미기 「설정」이 보일 때도(케이 목소리 줄)
  function kwSetOpen() { var v = document.getElementById('kWardrobeView'), sp = document.getElementById('kwSetPane'); return !!(v && sp && isOpen(v) && sp.style.display !== 'none'); }
  document.addEventListener('visibilitychange', function () { try { if (!document.hidden && (isOpen(chatView) || isOpen(homeView))) refreshKStat(true); } catch (e) {} });

  /* ---- 케이가 먼저 보낸 사무소 방송(office_broadcast) 되읽기 ----
   * PC(notify_app.py)가 넣은 방송 행을 list_office_pushes RPC 로 가져와 케이 말풍선으로 추가한다.
   * · 중복방지: 이미 그린 방송은 bid(=행 id)로 걸러 다시 안 그린다(앱 재시작 후에도 유지).
   * · 표식(since): 마지막으로 가져온 ts 를 localStorage 에 저장 → 그 이후 방송만 다음에 가져온다.
   *   첫 실행이면 '지금'으로 잡아 과거·시험 행을 쏟아내지 않는다(이후 쌓이는 것만 순차로 보임).
   * · 기존 대화(대표님↔케이)와 공존: 병합 후 ts 순으로 정렬해 시간순을 유지한다. */
  function officeSince() { return officeHW; }   // v4.0: 메모리 high-water(열 때 EPOCH). 마커 localStorage 미사용
  function hasBroadcast(bid) {
    for (var i = 0; i < chatMsgs.length; i++) if (chatMsgs[i].bid && chatMsgs[i].bid === bid) return true;
    return false;
  }
  function sortChatByTime() {
    chatMsgs.sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });
  }
  function loadOfficePushes() {
    if (!(window.OfficeBridge && OfficeBridge.listOfficePushes)) return;
    // v7.7(O-0134): 예전엔 조회 하나가 끝나지 않으면(소켓 멈춤) officeLoading 이 영영 true 로 남아
    //   그 뒤 방송을 다시 받지 않았다 → 앱을 껐다 켜야 보였다. 45초 넘게 걸린 조회는 버린 것으로 보고 다시 받는다.
    if (officeLoading && (Date.now() - officeLoadingAt) < 45000) return;
    // v9.4(O-0353) 알림·보고 목록 잠금: 연동 암호가 없는 기기는 목록을 부르지 않는다(채팅 맨 위에 「연동 암호를 넣으면 … 보입니다」 안내 — chatLockHtml).
    //   암호가 틀리면(badpass) 여기서는 창을 띄우지 않는다 — 같은 암호로 도는 대화 동기화(loadChatSync)가 암호를 지우고 창을 띄운다(창이 두 번 뜨지 않게).
    var pushPass = getSyncPass();
    if (!pushPass) return;
    officeLoading = true; officeLoadingAt = Date.now();
    var since = officeSince();
    OfficeBridge.listOfficePushes(since, pushPass).then(function (rows) {
      officeLoading = false;
      if (!rows || !rows.length) return;
      var added = 0, unseenAdded = 0, maxTs = since;   // added=화면에 새로 그린 수 / unseenAdded=배지로 셀 수(자동알림·이미 본 것 제외)
      rows.forEach(function (row) {
        if (!row || !row.id) return;
        if (row.ts && row.ts > maxTs) maxTs = row.ts;
        readLoaded(row.ts);                                    // (O-0201) 받아 온 것의 서버 시각
        if (isDeletedBid(row.id)) return;                      // 대표님이 지운 방송 — 다시 안 그림
        if (isBeforeCleared(row.ts)) return;                   // 「전체 삭제」 경계 이전 방송은 안 그림
        if (hasBroadcast(row.id)) return;                      // 이미 그린 방송 — 건너뜀
        var reply = row.content_md || (row.summary_json && row.summary_json.reply) || '';
        var atts = OfficeBridge.attachmentsFrom({ summary_json: row.summary_json });   // 첨부칩(PDF 등)
        if (!reply && !atts.length) return;                    // 본문·첨부 모두 없으면 표시할 것 없음
        var ts = row.ts ? Date.parse(row.ts) : Date.now();
        var isNotice = !!(row.summary_json && row.summary_json.notice);   // 🔔 자동 알림(건강·매시간·봇 경보 등)
        var kmsg = { role: 'k', text: reply, ts: (isNaN(ts) ? Date.now() : ts), bid: row.id };
        if (atts.length) kmsg.files = atts;
        // 단순 알림성 방송이면 표식(앱이 「🔔 알림」 배지 표시) — notify_app --kind notice 가 넣어준다
        if (isNotice) kmsg.notice = true;
        if (row.summary_json && row.summary_json.voice_url) { kmsg.vurl = row.summary_json.voice_url; kmsg.vtts = true; }   // v8.3 [▶ 듣기]
        kmsg.rid = row.id;                                     // v4.0: 행 id(삭제 시 서버 숨김 대상)
        chatMsgs.push(kmsg);
        added++;
        // v4.2 배지 카운트: (1) 자동 알림(notice)은 제외(대표님이 답장으로 오인 안 하게, 🔔 배지로 이미 구분됨),
        //   (2) '이미 본' 경계(ts) 이하도 제외 → 재시작 때 120개 밖으로 밀려난 옛 방송이 다시 세어지던 +9 를 막는다.
        if (!isNotice && !isSeenTs(row.ts)) unseenAdded++;
      });
      if (added) {
        sortChatByTime();
        saveChatMsgs();
        try { if (MTG_OUT_ON === 'on' && window.MtgOut) { MtgOut.refresh(); moRefreshList(); } } catch (e) {}   // (O-0626) 정리본이 도착했으면 회의록 상세·목록 칩도 바로
        if (isOpen(chatView)) { renderChat(); if (!document.hidden) setSeenHW(maxTs); }   // 보고 있으면 방금 것까지 '본 것'으로 굳힘(재시작 후 재계산 방지) · v5.9: 앱이 뒤로 가 있을 땐 굳히지 않음(복귀 때 새 메시지 위치로)
        else if (unseenAdded > 0) { chatUnseen += unseenAdded; updateChatBadge(); toast('케이가 새 소식을 보냈습니다.'); }
      }
      if (isOpen(chatView) && !chatSearchOn && readPresent()) readNote(readLoadedMs);   // (O-0201) 채팅을 보고 있으면 방금 것까지 다른 기기에도 「읽음」(검색 중 제외)
      officeHW = maxTs;   // v4.0: 세션 high-water 전진(메모리). 열 때 EPOCH 로 리셋되어 전체 재동기화됨
    }).catch(function () { officeLoading = false; });
  }

  /* ===================== v7.0(O-0102) 대화 쪽 조회 — 개수 상한 없이 첫 대화까지 =====================
   * 대표님 지시: 「스마트비서 앱 채팅 제한 없애」.
   * · 열 때: list_chat_page(최신 한 쪽, 대화+방송 합쳐 CHAT_PAGE_SIZE 건) → 합치고, 그 최신 시각을 증분 조회의
   *   출발점(chatSyncHW·officeHW)으로 삼는다. 그 뒤 새 메시지는 예전 증분 조회(since)가 그대로 받는다.
   * · 맨 위 [이전 대화 더 보기]: 커서(chatOlder = 지금까지 받은 가장 옛 행)보다 옛것을 한 쪽 더 → 끝까지.
   * · 검색은 불러온 말풍선 안에서 찾으므로, 옛것이 남아 있으면 [옛 대화까지 모두 찾기]로 전부 받아 온다.
   * · 옛 쪽은 배지(안읽음)로 세지 않고, 화면 위치도 보던 말풍선에 그대로 둔다(아래로 튀지 않게).
   * · 쪽 조회가 안 되면(암호 없음·서버 SQL 미적용 404·통신 실패) 예전 방식 그대로 → 지금보다 나빠지지 않음. */
  function chatTsMs(ts) { var n = ts ? Date.parse(ts) : NaN; return isNaN(n) ? 0 : n; }
  // 쪽 조회 행을 chatMsgs 에 합친다(이미 있는 것·개별 삭제·「전체 삭제」 경계 이전은 제외). 새로 넣은 말풍선 목록을 돌려준다.
  function mergeChatPageRows(rows) {
    var have = {}, added = [];
    chatMsgs.forEach(function (m) { if (m.id) have[m.id] = 1; if (m.cid) have[m.cid] = 1; if (m.bid) have[m.bid] = 1; });
    (rows || []).forEach(function (row) {
      if (!row || !row.id || have[row.id]) return;
      if (isDeletedBid(row.id) || isBeforeCleared(row.ts)) return;
      have[row.id] = 1;
      var sj = row.summary_json || null;
      var ts = chatTsMs(row.ts) || Date.now();
      var atts = OfficeBridge.attachmentsFrom({ summary_json: sj });
      if (row.src === 'push') {                          // 케이 방송 — loadOfficePushes 와 같은 모양
        var reply = row.content_md || (sj && sj.reply) || '';
        if (!reply && !atts.length) return;
        var km = { role: 'k', text: reply, ts: ts, bid: row.id };
        if (atts.length) km.files = atts;
        if (sj && sj.notice) km.notice = true;
        if (sj && sj.voice_url) { km.vurl = sj.voice_url; km.vtts = true; }   // v8.3: 미리 붙인 케이 목소리(아침 브리핑 등)
        km.rid = row.id;
        chatMsgs.push(km); added.push(km);
        return;
      }
      // 대화 줄 — loadChatSync 와 같은 모양(질문 말풍선 + 케이 답)
      var q = (row.note || '').trim();
      var a = (row.content_md || (sj && sj.reply) || '').trim();
      var me = { role: 'me', text: q || '(음성/파일)', ts: ts - 1, cid: row.id, answered: true, remote: true, rid: row.id };
      var rq0 = rqFromServer(sj && sj.reply_of); if (rq0) me.rq = rq0;   // (O-0545) 다른 기기에서 보낸 답장 — PC 가 남긴 인용
      chatMsgs.push(me); added.push(me);
      if (a || atts.length) {
        var k2 = { role: 'k', text: a, ts: ts, cid: row.id, rid: row.id };
        if (atts.length) k2.files = atts;
        var vu = sj && sj.voice_url; if (vu) k2.vurl = vu;
        chatMsgs.push(k2); added.push(k2);
      }
    });
    return added;
  }
  function chatPageCanRun() { return !!(getSyncPass() && !chatPageMissing && window.OfficeBridge && OfficeBridge.listChatPage); }
  function chatPageFail(e) {
    if (e && e.missing) {                            // 서버 SQL 미적용(또는 되돌림) → 이번 실행은 예전 방식
      chatPageMissing = true; chatHasMore = false; chatOlder = null;
      if (isOpen(chatView)) renderChat();            // 맨 위 [더 보기]/「처음이에요」 줄을 바로 걷어 낸다
      return;
    }
    if (e && e.badpass) {
      setSyncPass('');
      if (isOpen(chatView)) showSyncGate(true, '암호가 맞지 않습니다. 다시 입력해 주십시오.');
    }
  }
  // 열 때 최신 한 쪽. done() 은 성공·실패와 무관하게 꼭 한 번 부른다(그다음 증분 조회를 잇게).
  function loadChatFirstPage(done) {
    var fin = function () { if (done) { var d = done; done = null; d(); } };
    if (!chatPageCanRun()) { fin(); return; }
    // 이미 옛 쪽까지 받아 둔 상태에서 다시 열었을 때, 그사이 새 메시지가 한 쪽을 넘게 쌓였으면 사이가 빈다 → 커서를 새로 잡는다
    var prevNewest = 0;
    chatMsgs.forEach(function (m) { if ((m.rid || m.bid || m.cid) && (m.ts || 0) > prevNewest) prevNewest = m.ts; });
    OfficeBridge.listChatPage(null, null, CHAT_PAGE_SIZE, getSyncPass()).then(function (rows) {
      var oldest = rows.length ? rows[rows.length - 1] : null;
      var full = rows.length >= CHAT_PAGE_SIZE;
      var gap = !!(chatOlder && oldest && full && chatTsMs(oldest.ts) > prevNewest);
      if (!chatOlder || gap || !oldest) {
        chatOlder = oldest ? { ts: oldest.ts, id: oldest.id } : { ts: '', id: '' };   // 빈 커서 = 쪽 조회는 됐고 더 없음
        chatHasMore = !!oldest && full && !isBeforeCleared(oldest.ts);
      }
      var added = mergeChatPageRows(rows);
      if (rows.length && rows[0].ts) { chatSyncHW = rows[0].ts; officeHW = rows[0].ts; readLoaded(rows[0].ts); }   // 이 뒤로는 새것만 증분 조회 · (O-0201) 서버 시각
      if (added.length) { sortChatByTime(); saveChatMsgs(); }
      if (isOpen(chatView)) renderChat();
      fin();
    }).catch(function (e) { chatPageFail(e); fin(); });
  }
  // [이전 대화 더 보기] — 한 쪽 더. cb(ok, 추가 수)
  function loadOlderChat(cb) {
    if (chatOlderBusy || !chatHasMore || !chatOlder || !chatOlder.ts || !chatPageCanRun()) { if (cb) cb(false, 0); return; }
    chatOlderBusy = true;
    var btn = chatLog && chatLog.querySelector('.chatmorebtn');
    if (btn) { btn.disabled = true; btn.textContent = '불러오는 중…'; }
    OfficeBridge.listChatPage(chatOlder.ts, chatOlder.id, CHAT_PAGE_SIZE, getSyncPass()).then(function (rows) {
      chatOlderBusy = false;
      var oldest = rows.length ? rows[rows.length - 1] : null;
      if (oldest) chatOlder = { ts: oldest.ts, id: oldest.id };
      chatHasMore = !!oldest && rows.length >= CHAT_PAGE_SIZE && !isBeforeCleared(oldest.ts);
      var added = mergeChatPageRows(rows);
      if (added.length) {
        sortChatByTime();
        // 옛 말풍선은 '새로 도착한 메시지'가 아니다 → 렌더 기준에 미리 넣어 새 메시지 스크롤·구분선이 안 붙게
        if (chatRenderedUids) added.forEach(function (m) { chatRenderedUids[msgUid(m)] = 1; });
      }
      if (isOpen(chatView)) {
        var keep = chatSearchOn ? null : chatCaptureView();   // 보던 말풍선(= 지금 맨 위 말풍선) 위치 그대로
        renderChat();
        if (keep) chatRestoreView(keep);
      }
      if (cb) cb(true, added.length);
    }).catch(function (e) {
      chatOlderBusy = false;
      chatPageFail(e);
      if (!(e && (e.missing || e.badpass))) toast('이전 대화를 불러오지 못했습니다. 잠시 뒤 다시 눌러 주십시오.');
      if (isOpen(chatView)) renderChat();
      if (cb) cb(false, 0);
    });
  }
  // 검색용: 남은 옛 대화를 끝까지(안전 상한 200쪽 = 3만 건) 받아 온 뒤 검색 결과를 다시 그린다
  function loadAllOlderChat() {
    if (chatOlderBusy) return;
    var pages = 0, info = $('chatSearchInfo');
    function step() {
      if (!chatHasMore || pages >= 200) { if (isOpen(chatView)) renderChat(); return; }
      pages++;
      if (info) { info.style.display = 'block'; info.textContent = '옛 대화를 불러오는 중… (' + pages + '쪽)'; }
      loadOlderChat(function (ok) { if (ok) step(); else if (isOpen(chatView)) renderChat(); });
    }
    step();
  }
  // 대화 목록 맨 위 줄: [이전 대화 더 보기] / 「여기가 대화의 처음이에요」 (쪽 조회를 안 했으면 아무것도 없음 = 예전 화면)
  // v9.4(O-0353): 연동 암호가 없는 기기 — 케이가 보낸 알림·보고 목록 대신 안내 한 줄(누르면 기존 연동 암호 창). 새 화면 없음.
  function chatLockHtml() {
    if (getSyncPass()) return '';
    return '<div class="chatmore"><button type="button" class="chatlockbtn">연동 암호를 넣으면 알림·보고가 보입니다</button></div>';
  }
  function chatMoreHtml() {
    if (!chatOlder) return '';
    if (chatHasMore) {
      return '<div class="chatmore"><button type="button" class="chatmorebtn"' + (chatOlderBusy ? ' disabled' : '') + '>' +
        (chatOlderBusy ? '불러오는 중…' : '이전 대화 더 보기') + '</button></div>';
    }
    return '<div class="chatmore end">여기가 대화의 처음입니다</div>';
  }

  /* ===================== PC↔폰 채팅 동기화(1단계) =====================
   * 목적: "지금부터" 폰에서 보낸 글/케이 답이 PC에, PC에서 보낸 것이 폰에 뜨게 한다.
   * 방식: 전용 조회 RPC(list_chat_history)를 채팅 화면 열려 있을 때 몇 초마다 부른다.
   *   · 서버는 대화 줄(질문 note + 답 content_md + 첨부)만 시간순으로 돌려준다(방송·개인필드 제외).
   *   · 이 기기가 "직접 보낸" 줄(chatMsgs 에 이미 .id 로 있음)과 이미 받은 줄(.cid)은 건너뛴다 → 중복 없음.
   *   · 과거 전체 재구성은 하지 않는다(2단계). 첫 실행 표식을 '지금'으로 잡아 새로 생기는 것만 얹는다.
   * 보안: 공개 저장소라 anon 키가 노출되므로, 조회 RPC 는 연동 암호(passcode)로 잠근다.
   *   암호는 기기에 1회 저장(localStorage) — 서버 대조값과 맞을 때만 대화가 내려온다. */
  function getSyncPass() { try { return localStorage.getItem(SYNC_PASS_KEY) || ''; } catch (e) { return ''; } }
  function setSyncPass(p) {
    try { if (p) localStorage.setItem(SYNC_PASS_KEY, p); else localStorage.removeItem(SYNC_PASS_KEY); } catch (e) {}
    // v8.2(O-0158): 알림 [답장]도 연동 암호 확인 RPC 로 보내므로 폰 네이티브 안전 저장소(Keystore 암호화)에도 맞춰 둔다
    try { var KB = kbPlugin(); if (KB && KB.setContext) KB.setContext({ pass: p || '' }); } catch (e) {}
  }
  function syncSince() { return chatSyncHW; }   // v4.0: 메모리 high-water(열 때 EPOCH → 서버 전체 재구성)
  // 이 대화 줄(행 id)을 이미 갖고 있나? (내가 보낸 것 .id / 이미 받은 것 .cid 둘 다 검사)
  function hasChatRow(cid) {
    for (var i = 0; i < chatMsgs.length; i++) {
      if ((chatMsgs[i].id && chatMsgs[i].id === cid) || (chatMsgs[i].cid && chatMsgs[i].cid === cid)) return true;
    }
    return false;
  }
  function loadChatSync() {
    if (!(window.OfficeBridge && OfficeBridge.listChatHistory)) return;
    if (syncLoading && (Date.now() - syncLoadingAt) < 45000) return;   // v7.7(O-0134): 굳은 '조회 중'은 45초 뒤 풀기
    var pass = getSyncPass();
    if (!pass) return;                              // 암호 미설정 → 동기화 꺼짐(조용히, 에러 없음)
    syncLoading = true; syncLoadingAt = Date.now();
    var since = syncSince();
    OfficeBridge.listChatHistory(since, pass).then(function (rows) {
      syncLoading = false;
      if (!rows || !rows.length) return;
      var added = 0, unseenAdded = 0, maxTs = since;
      var ownK = readOwnAnswers(), stamped = false;   // (O-0201) 이 기기에서 묻고 받은 답에 서버 시각 달기
      rows.forEach(function (row) {
        if (!row || !row.id) return;
        if (row.ts && row.ts > maxTs) maxTs = row.ts;
        readLoaded(row.ts);                         // (O-0201) 이 기기에서 묻고 받은 답의 서버 시각도 여기서 안다(건너뛰는 줄 포함)
        if (hasChatRow(row.id)) { if (readStampOwn(row, ownK)) stamped = true; return; }   // 내가 보낸 것/이미 받은 것 → 건너뜀(중복 방지)
        if (isDeletedBid(row.id)) return;           // 개별 삭제한 것(tombstone)
        if (isBeforeCleared(row.ts)) return;        // 「전체 삭제」 경계 이전은 이 기기서 안 그림
        var q = (row.note || '').trim();
        var a = (row.content_md || (row.summary_json && row.summary_json.reply) || '').trim();
        var atts = OfficeBridge.attachmentsFrom({ summary_json: row.summary_json });
        var ts = row.ts ? Date.parse(row.ts) : Date.now(); if (isNaN(ts)) ts = Date.now();
        // 다른 기기에서 온 질문(내 말풍선). token 이 없으니 reconcile 이 다시 폴링하지 않는다(answered=true).
        var meR = { role: 'me', text: q || '(음성/파일)', ts: ts - 1, cid: row.id, answered: true, remote: true, rid: row.id };
        var rq1 = rqFromServer(row.summary_json && row.summary_json.reply_of); if (rq1) meR.rq = rq1;   // (O-0545)
        chatMsgs.push(meR);
        if (a || atts.length) {                     // 케이 답(있으면)
          var km = { role: 'k', text: a, ts: ts, cid: row.id, rid: row.id };
          if (atts.length) km.files = atts;
          var v = row.summary_json && row.summary_json.voice_url; if (v) km.vurl = v;
          chatMsgs.push(km);
        }
        added++;
        // v4.2 배지: '이미 본' 경계(ts) 이하(재시작 시 120개 밖으로 밀려나 다시 내려온 옛 대화)는 세지 않는다.
        if (!isSeenTs(row.ts)) unseenAdded++;
      });
      if (added) {
        sortChatByTime();
        saveChatMsgs();
        if (isOpen(chatView)) { renderChat(); if (!document.hidden) setSeenHW(maxTs); }   // v5.9: 앱이 뒤로 가 있을 땐 '본 것'으로 굳히지 않음(복귀 때 새 메시지 위치로)
        else if (unseenAdded > 0) { chatUnseen += unseenAdded; updateChatBadge(); toast('다른 기기에서 보낸 대화가 도착했습니다.'); }
      }
      if (stamped) readRecount();                  // (O-0201) 서버 시각을 새로 안 답이 있으면 — 다른 기기에서 이미 읽은 것일 수 있다
      if (isOpen(chatView) && !chatSearchOn && readPresent()) readNote(readLoadedMs);   // (O-0201) 검색 중(결과만 보는 중)에는 올리지 않음
      chatSyncHW = maxTs;   // v4.0: 세션 high-water 전진(메모리). 열 때 EPOCH 로 리셋됨
    }).catch(function (e) {
      syncLoading = false;
      if (e && e.badpass) {                          // 암호가 틀림(또는 서버 미설정) → 저장한 암호 지우고 재입력 유도
        setSyncPass('');
        if (isOpen(chatView)) showSyncGate(true, '암호가 맞지 않습니다. 다시 입력해 주십시오.');
      }
    });
  }
  function startChatSync() {
    if (syncTimer) return;
    loadChatSync();
    syncTimer = setInterval(function () {
      if (!isOpen(chatView)) { stopChatSync(); return; }   // 채팅을 벗어나면 스스로 멈춤
      loadChatSync();
    }, 3500);
  }
  function stopChatSync() { if (syncTimer) { clearInterval(syncTimer); syncTimer = null; } }

  // 연동 암호 게이트
  function showSyncGate(force, errMsg) {
    var g = $('syncGate'); if (!g) return;
    if (getSyncPass() && !force) return;             // 이미 설정됨 → 강제 아니면 안 띄움
    var er = $('syncGateErr');
    if (er) { if (errMsg) { er.textContent = errMsg; er.style.display = 'block'; } else { er.style.display = 'none'; } }
    var inp = $('syncGateInput'); if (inp) inp.value = '';
    g.style.display = 'flex';
    setTimeout(function () { if (inp) try { inp.focus(); } catch (e) {} }, 60);
  }
  function hideSyncGate() {
    var g = $('syncGate'); if (g) g.style.display = 'none';
    try { localStorage.setItem(SYNC_PROMPTED_KEY, '1'); } catch (e) {}   // 안내는 한 번만
  }
  if ($('syncGateSave')) $('syncGateSave').addEventListener('click', function () {
    var p = (($('syncGateInput') && $('syncGateInput').value) || '').trim();
    if (!p) { showSyncGate(true, '암호를 입력해 주십시오.'); return; }
    setSyncPass(p); hideSyncGate();
    try { localStorage.setItem(SYNC_SINCE_KEY, new Date().toISOString()); } catch (e) {}  // 지금부터 동기화(과거 안 쏟음)
    toast('PC 연동 암호를 저장했습니다.');
    if (isOpen(chatView) && !chatOlder) loadChatFirstPage(startChatSync);   // v7.0: 채팅에서 암호를 넣었으면 최신 한 쪽부터(→ 이전 대화 더 보기)
    else startChatSync();                             // 곧바로 한 번 확인(암호 틀리면 게이트가 다시 뜸)
    loadOfficePushes();                               // v9.4(O-0353): 알림·보고 목록도 이제 연동 암호로 읽는다 → 넣자마자 받아 온다
    if (isOpen(chatView)) renderChat();               //   채팅 맨 위 「연동 암호를 넣으면 …」 안내 줄을 내린다
    try { if (window.KChar && KChar.assets) KChar.assets.refresh(); } catch (e) {}     // v9.5: 케이 자산(자세 그림·영상·새 옷)도 암호가 있어야 받는다
    try { if (window.HealthTab && HealthTab.flush) HealthTab.flush(); } catch (e) {}   // v9.4(O-0344): 암호가 없어 폰에만 남아 있던 건강 기록 올리기
    try { if (isOpen($('mangaView')) && window.MangaTab && MangaTab.resume) MangaTab.resume(); } catch (e) {}   // v10.27(O-0950): 만화 화면에서 암호를 넣었으면 바로 다시 받는다
    try { if (isOpen($('pcView')) && window.PcStatus && PcStatus.resume) PcStatus.resume(); } catch (e) {}   // v9.96(O-0854 B-5): PC 상태 화면에서 넣었으면 바로 다시 읽는다
    if (isOpen($('meetingsView'))) openMeetings();    // v5.2: 회의 요약 탭에서 암호를 넣었으면 바로 다시 불러온다
    if (isOpen($('ideasView'))) refreshIdeas(false);  // v5.5: 아이디어 화면에서 암호를 넣었으면 바로 다시 불러온다
    if (isOpen($('ordersView'))) refreshOrders(false); // v5.8: 작업 현황에서 암호를 넣었으면 바로 다시 불러온다
    if (isOpen(chatView)) { ordFullOnce = true; pollOrderCards(); }   // v5.8: 작업 카드도 곧바로
    try { if (window.SmartPush && SmartPush.retry) SmartPush.retry(); } catch (e) {}           // v7.5(O-0130): 보류된 푸시 토큰 등록
    try { if (isOpen($('healthView')) && window.HealthTab) { if (HealthTab.resume) HealthTab.resume(); else HealthTab.open(); } } catch (e) {}    // v7.5: 건강 탭에서 넣었으면 다시 불러오기 · v9.4: 지난 날짜를 고치던 중이면 그 화면 그대로
    try { refreshOrders(true); if (window.TodayCard) TodayCard.refresh(false); } catch (e) {} // v7.5: 홈 「오늘 한눈에」
  });
  if ($('syncGateLater')) $('syncGateLater').addEventListener('click', function () { hideSyncGate(); });

  /* ===================== v5.8 작업 카드 · 작업 현황 =====================
   * 대표님: "매번 작업을 지시해도 하는 건지 안 하는 건지 알 수가 없어."
   * 원본은 PC 지시 대장(office-orders\orders.json). orders_log.py 가 쓸 때마다 서버 표 office_orders 로
   * 사본을 올리고(미러), 앱은 연동 암호 게이트 RPC 로 읽기만 한다(쓰기·삭제 없음).
   *  · 작업 카드: 내가 보낸 채팅 메시지(행 id = 대장 source_id) 아래에 [O-번호 · 상태 · 처리 모델 · 결과 한 줄].
   *    대장에 접수된 메시지(일반 차선)에만 붙는다 — 짧은 인사(빠른 차선)는 대장에 안 올라가므로 카드 없음.
   *    채팅이 열려 있는 동안 8초마다: 아직 안 끝난 카드 + 최근 15분 안에 보낸(카드 아직 없는) 메시지만 조회.
   *  · 작업 현황: 미완료 전부(창구 표시) + 최근 끝난 것. 열려 있는 동안 15초마다 갱신.
   * ⚠️ 채팅 화면 새 요소엔 backdrop-filter 금지(v4.5 타이핑 렉) · confirm 금지 · 암호 없거나 틀리면 기존 게이트. */
  var ORDER_CARDS_KEY = 'smart_order_cards';
  var ORD_CLOSED = { '완료': 1, '취소': 1 };
  var ORD_ST_CLASS = { '접수': 's-recv', '진행': 's-prog', '완료': 's-done', '보류': 's-hold', '실패': 's-fail', '취소': 's-canc' };
  var orderCards = loadOrderCards(), ordTimer = null, ordBusy = false, ordFullOnce = false;
  var ordersView = $('ordersView'), ordersBody = $('ordersBody'), ordersTimer = null, ordersBusy = false;
  var ordersFromChat = false, ordersHl = '';
  // v5.9: 「지우기」(숨김) 가능한 상태 = 끝난 일(완료·취소) + 멈춘 일(실패·보류=작업실 「확인 필요」 포함).
  //   접수·진행 중인 일은 지우지 않는다(그건 채팅의 「#번호 취소」 몫). 서버도 같은 목록만 받아준다.
  var ORD_HIDEABLE = { '완료': 1, '취소': 1, '실패': 1, '보류': 1 };
  var ordersRows = [];

  function loadOrderCards() { try { var o = JSON.parse(localStorage.getItem(ORDER_CARDS_KEY) || '{}'); return (o && typeof o === 'object') ? o : {}; } catch (e) { return {}; } }
  function saveOrderCards() {
    try {
      var keys = Object.keys(orderCards);
      if (keys.length > 200) {                     // 오래된 것부터 정리(최근 200개만 보관)
        keys.sort(function (a, b) { return (orderCards[a]._t || 0) - (orderCards[b]._t || 0); });
        keys.slice(0, keys.length - 200).forEach(function (k) { delete orderCards[k]; });
      }
      localStorage.setItem(ORDER_CARDS_KEY, JSON.stringify(orderCards));
    } catch (e) {}
  }
  // 모델 id → 대표님이 읽기 쉬운 이름. (claude-opus-5-5 → 오퍼스 5.5, claude-sonnet-5 → 소넷 5)
  function modelLabel(id) {
    if (!id) return '';
    var s = String(id).toLowerCase(), r;
    if (/^router-|^recover/.test(s)) return '';
    if (s === 'haiku-fast') return '하이쿠(빠른 답)';
    var names = { opus: '오퍼스', sonnet: '소넷', haiku: '하이쿠', fable: '페이블' };
    for (var k in names) {
      if (s.indexOf(k) === -1) continue;
      r = s.match(new RegExp(k + '-(\\d+)(?:-(\\d{1,2})(?!\\d))?'));
      return names[k] + (r ? (' ' + r[1] + (r[2] ? '.' + r[2] : '')) : '');
    }
    return String(id);
  }
  function fmtKst(iso) {
    if (!iso) return '';
    var d = new Date(iso); if (isNaN(d.getTime())) return '';
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function ordStatusHtml(st) { return '<span class="ordst ' + (ORD_ST_CLASS[st] || '') + '">' + esc(st || '?') + '</span>'; }
  function ordModelHtml(model, wantOpus) {
    var lb = modelLabel(model);
    if (!lb && wantOpus) lb = '중요 작업 요청';
    if (!lb) return '';
    return '<span class="ordmodel' + (/오퍼스|중요 작업/.test(lb) ? ' opus' : '') + '">' + esc(lb) + '</span>';
  }
  /* v5.8 검수 표시: 진행 활동 · 완료 근거 · 감독관 재촉 · 소장 검토 → 카드만 보고
   *   「하고 있다(진행 중 N분째·최근 활동)」 / 「진짜 끝냈다(✅근거)」 / 「말로만 끝냈다(⚠️근거 없음·활동 없음)」가 구분되게. */
  function minsSince(iso) { var t = Date.parse(iso || ''); return isNaN(t) ? null : Math.max(0, Math.round((Date.now() - t) / 60000)); }
  function ordActivityLine(o) {
    var a = o.activity; if (!a) return '';
    if (!ORD_CLOSED[o.status] && a.live) {
      var mn = minsSince(a.started);
      return '진행 중' + (mn != null ? ' (' + (mn < 1 ? '방금 시작' : mn + '분째') + ')' : '') + (a.last ? ' · 최근: ' + a.last : '');
    }
    if (!(a.tools > 0)) return '활동 없음(답변만)';
    return '활동: ' + (a.summary || (a.tools + '건'));
  }
  function ordEvidenceHtml(o) {
    var e = o.evidence; if (!e || !e.mark) return '';
    var cls = e.grade === 'ok' ? 'ev-ok' : e.grade === 'partial' ? 'ev-part' : e.grade === 'none' ? 'ev-none' : 'ev-unk';
    return '<span class="ordev ' + cls + '">' + esc(e.mark + ' ' + (e.label || '')) + '</span>';
  }
  function ordExtraHtml(o) {
    var h = '';
    if (o.nudge && o.nudge.count) h += '<span class="ordtag">감독관 재촉 ' + esc(o.nudge.count) + '회</span>';
    if (o.nudge && o.nudge.escalated) h += '<span class="ordtag warn">재촉해도 안 끝남</span>';
    if (o.reviewed_by) h += '<span class="ordtag ok">소장 검토 완료</span>';
    return h;
  }
  function orderCardHtml(m) {
    if (!orderCards) return '';                      // (시작 직후 모듈 초기화 전 렌더 대비)
    var key = m.id || m.cid; if (!key) return '';
    var o = orderCards[key]; if (!o || !o.id) return '';
    var line = o.result || o.summary || '';
    var act = ordActivityLine(o);
    var ev = ORD_CLOSED[o.status] && o.evidence && o.evidence.text ? o.evidence.text : '';
    return '<div class="ordcard" data-ord="' + esc(o.id) + '">' +
      '<div class="oc-h"><span class="oc-id">' + esc(o.id) + '</span>' + ordStatusHtml(o.status) + ordModelHtml(o.model, m.opus || o.model_pref === 'opus') +
      (ORD_CLOSED[o.status] ? ordEvidenceHtml(o) : '') + ordExtraHtml(o) + '</div>' +
      (act ? '<div class="oc-a">' + esc(act) + '</div>' : '') +
      (line ? '<div class="oc-r">' + esc(line) + '</div>' : '') +
      (ev ? '<div class="oc-e">근거: ' + esc(ev) + '</div>' : '') +
      ordDecideHtml(o) + '</div>';                    // (O-0201 추가) 결정 대기일 때만 [승인]·[수정 요청]
  }
  /* ===================== (O-0201 추가) 작업 카드에서 [승인]·[수정 요청] =====================
   * 근거(O-0195): 앱에서 작업실로 간 일의 절반가량이 「확인 필요(대표님 결정 대기)」로 멈추는데, 풀려면 채팅에 「#번호 승인」을 쳐야 했다.
   * ▷ 새 서버 경로 없음: 버튼은 채팅에 「#작업실번호 승인」 / 「#작업실번호 수정 요청: …」을 대신 보낼 뿐이다(sendPlainChat —
   *   손으로 치는 것과 같은 글·같은 경로. PC 응답기가 「#번호 승인」을 판정기 없이 바로 이어받는다). 글로 치는 방법도 그대로 된다.
   * ▷ 보이는 때: 대장 상태가 「보류」이고 작업실 상태가 need_approval(확인 필요)일 때만. 진행 중·완료·실패 카드는 예전 그대로.
   *   PC 작업실은 끝난 지 48시간 안의 「확인 필요」만 이어받으므로(job_queue.approval_candidates), 그보다 오래된 건은 버튼 대신 안내만.
   * ▷ 잘못 누름 방지: [승인]은 기존 확인 시트를 한 번 거친다. 보내는 동안 버튼은 꺼지고, 못 보내면 카드에 사유가 남는다.
   *   이 기기에서 이미 보낸 건은 버튼 대신 「보냈어요 · 시각」(다시 눌러 두 번 접수되지 않게, 이 기기에 기억).
   * ▷ 모양은 아이디어 화면의 [진행해줘]/[보류]와 같은 버튼(.btn.primary/.btn.ghost) — 채팅 화면이라 backdrop-filter 는 끈다. */
  var ORD_DECIDED_KEY = 'smart_ord_decided';
  var ORD_APPROVE_WINDOW_MS = 47 * 3600 * 1000;      // PC 쪽 48시간 창보다 1시간 여유
  var ordDecided = (function () { try { var o = JSON.parse(localStorage.getItem(ORD_DECIDED_KEY) || '{}'); return (o && typeof o === 'object') ? o : {}; } catch (e) { return {}; } })();
  var ordDecBusy = {}, ordDecErr = {};
  function saveOrdDecided() {
    try {
      var ks = Object.keys(ordDecided);
      if (ks.length > 100) { ks.sort(function (a, b) { return (ordDecided[a].at || 0) - (ordDecided[b].at || 0); }); ks.slice(0, ks.length - 100).forEach(function (k) { delete ordDecided[k]; }); }
      localStorage.setItem(ORD_DECIDED_KEY, JSON.stringify(ordDecided));
    } catch (e) {}
  }
  function ordNeedsDecision(o) { return !!(o && o.status === '보류' && o.job_status === 'need_approval' && (o.job_seq | 0) > 0); }
  function ordDecideHtml(o) {
    if (!ordNeedsDecision(o)) return '';
    var id = esc(o.id), d = ordDecided[o.id];
    if (d && d.seq === (o.job_seq | 0)) {
      return '<div class="ord-sent">✓ ' + (d.k === 'revise' ? '수정 요청을' : '승인을') + ' 보냈습니다 · ' + esc(fmtKst(new Date(d.at).toISOString())) +
        ' — 케이 답은 채팅에서 확인해 주십시오</div>';
    }
    var t = Date.parse(o.u || o.updated_at || '');
    if (!isNaN(t) && Date.now() - t > ORD_APPROVE_WINDOW_MS) {
      return '<div class="ord-sent warn">결정을 기다린 지 이틀 가까이 지나 버튼으로는 이어받지 못합니다. 채팅으로 케이에게 말씀해 주십시오.</div>';
    }
    var busy = !!ordDecBusy[o.id];
    return '<div class="ord-actions">' +
      '<button type="button" class="btn primary" data-ord-approve="' + id + '"' + (busy ? ' disabled' : '') + '><svg><use href="#i-check"/></svg>' + (busy ? '보내는 중…' : '승인') + '</button>' +
      '<button type="button" class="btn ghost" data-ord-revise="' + id + '"' + (busy ? ' disabled' : '') + '>수정 요청</button></div>' +
      (ordDecErr[o.id] ? '<div class="ord-sent err">' + esc(ordDecErr[o.id]) + '</div>' : '');
  }
  function ordDecideFind(id) {
    var o = ordFind(id); if (o) return o;
    for (var k in orderCards) { if (orderCards[k] && orderCards[k].id === id) return orderCards[k]; }
    return null;
  }
  function ordDecideRedraw() {
    if (isOpen(chatView)) renderChat();
    if (isOpen(ordersView)) renderOrders(ordersRows);
  }
  function ordApproveText(o) { return '#' + (o.job_seq | 0) + ' 승인'; }
  function ordReviseText(o, t) {
    return '#' + (o.job_seq | 0) + ' 수정 요청: ' + t + '\n(이 작업을 그대로 실행하지 말고, 위 내용대로 고쳐서 다시 보고해 주십시오.)';
  }
  function ordDecideSend(o, kind, text) {
    if (!getSyncPass()) { showSyncGate(true, (kind === 'revise' ? '수정 요청을' : '승인을') + ' 보내려면 PC 연동 암호를 입력해 주십시오.'); return; }
    if (ordDecBusy[o.id]) return;
    ordDecBusy[o.id] = true; delete ordDecErr[o.id];
    ordDecideRedraw();
    unlockKaiAudio();
    // 「작업 현황」에서 눌렀을 때: sendPlainChat 이 채팅을 다시 그리며 예약하는 '맨 아래로' 스크롤이 이 화면(같은 문서 스크롤)을 끌어내리지 않게 취소한다.
    var keepScroll = function () { if (!isOpen(chatView)) chatScrollSeq++; };
    var sending = sendPlainChat(text, false);
    keepScroll();
    sending.then(function (ok) {
      keepScroll();
      delete ordDecBusy[o.id];
      if (ok) {
        ordDecided[o.id] = { k: kind, at: Date.now(), seq: (o.job_seq | 0) }; saveOrdDecided();
        toast((kind === 'revise' ? '수정 요청을' : '승인을') + ' 케이에게 보냈습니다. 채팅에서 답을 확인하십시오.');
      } else {
        ordDecErr[o.id] = '보내지 못했습니다 — 인터넷 연결을 확인하고 다시 눌러 주십시오.';
        toast('보내지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주십시오.');
      }
      ordDecideRedraw();
    });
  }
  function confirmApproveOrder(id) {
    var o = ordDecideFind(id); if (!o || !ordNeedsDecision(o) || ordDecBusy[id]) return;
    var s = (o.summary || '').replace(/\s+/g, ' ').trim(); if (s.length > 60) s = s.slice(0, 60) + '…';
    // 무엇을 승인하는지 = 대장에 이미 있는 결과 요약(작업실 보고 첫머리)을 그대로 쓴다. 앞의 「작업실 #N 확인 필요(대표님 결정 대기) · 」 머리말만 뗀다.
    var r = (o.result || '').replace(/\s+/g, ' ').replace(/^작업실 #\d+ 확인 필요\(대표님 결정 대기\)\s*·\s*/, '').trim(); if (r.length > 120) r = r.slice(0, 120) + '…';
    openSheet('작업 #' + (o.job_seq | 0) + ' 승인할까요?',
      (s ? '「' + s + '」\n' : '') + (r ? '보고: ' + r + '\n' : '') +
      '\n승인하면 케이가 이 작업을 이어받아, 보고에서 여쭌 것(발송·배포 등)을 실행합니다.\n채팅에는 「' + ordApproveText(o) + '」이라고 전달됩니다.',
      '승인', function () { ordDecideSend(o, 'approve', ordApproveText(o)); });
    if (sheetMsg) sheetMsg.classList.add('pck');     // 여러 줄 안내(왼쪽 정렬·줄바꿈 유지·높이 제한 해제) — 기존 시트 모양 재사용
    if (sheetConfirm) { sheetConfirm.classList.remove('danger'); var _u = sheetConfirm.querySelector('use'); if (_u) _u.setAttribute('href', '#i-check'); }   // 긍정 동작 — 빨간 휴지통 대신 ✓(아이디어 [진행해줘]와 같게)
  }
  function openReviseOrder(id) {
    var o = ordDecideFind(id); if (!o || !ordNeedsDecision(o) || ordDecBusy[id]) return;
    modalTitle.textContent = '작업 #' + (o.job_seq | 0) + ' 수정 요청';
    modalBody.innerHTML = '<div class="card rcard"><div class="h"><svg><use href="#i-note"/></svg>어떻게 고칠까요?</div>' +
      '<div style="padding:2px 2px 8px;line-height:1.6">한 줄로 적어 주시면 케이에게 채팅으로 보냅니다. 승인이 아니라서, 고친 뒤 다시 보고받습니다.</div>' +
      '<input id="ordRevInput" type="text" maxlength="200" ' +
      'style="width:100%;box-sizing:border-box;padding:10px;border:1px solid #ccc;border-radius:8px;font-size:15px" placeholder="예: 표는 빼고 2쪽으로 줄여 줘"></div>' +
      '<div class="btnrow">' +
      '<button id="ordRevSend" class="btn primary"><svg><use href="#i-check"/></svg>보내기</button>' +
      '<button id="ordRevCancel" class="btn ghost sm"><svg><use href="#i-x"/></svg>취소</button>' +
      '</div>';
    var inp = $('ordRevInput');
    $('ordRevCancel').addEventListener('click', closeModal);
    function go() {
      var t = ((inp && inp.value) || '').replace(/\s+/g, ' ').trim();
      if (!t) { toast('어떻게 고칠지 한 줄 적어 주십시오.'); return; }
      if (t.length > 200) t = t.slice(0, 200);
      closeModal();
      ordDecideSend(o, 'revise', ordReviseText(o, t));
    }
    $('ordRevSend').addEventListener('click', go);
    if (inp) inp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); go(); } });
    modal.style.display = 'flex';
    setTimeout(function () { if (inp) try { inp.focus(); } catch (e) {} }, 60);
  }
  // 카드 안 버튼을 눌렀으면 처리하고 true(카드 전체 누르기 = 작업 현황 열기보다 먼저 본다)
  function ordDecideClick(ev) {
    var t = ev.target && ev.target.closest ? ev.target : null; if (!t) return false;
    var a = t.closest('[data-ord-approve]'); if (a) { ev.preventDefault(); if (!a.disabled) confirmApproveOrder(a.getAttribute('data-ord-approve')); return true; }
    var r = t.closest('[data-ord-revise]'); if (r) { ev.preventDefault(); if (!r.disabled) openReviseOrder(r.getAttribute('data-ord-revise')); return true; }
    return false;
  }
  // 이번에 조회할 원본 id: (전체 1회) 최근 내 메시지 40개 / (평소) 안 끝난 카드 + 최근 15분 내 보낸 카드 없는 메시지
  function orderPollIds(full) {
    if (!orderCards) orderCards = loadOrderCards();
    var now = Date.now(), ids = [], mine = chatMsgs.filter(function (m) { return m.role === 'me' && (m.id || m.cid); });
    mine.slice(-40).forEach(function (m) {
      var key = m.id || m.cid, c = orderCards[key];
      if (full) { ids.push(key); return; }
      if (c && c.id) { if (!ORD_CLOSED[c.status]) ids.push(key); return; }
      if (now - (m.ts || 0) < 15 * 60 * 1000) ids.push(key);
    });
    return ids;
  }
  function startOrderPoll() {
    if (!ordTimer) ordTimer = setInterval(function () {
      if (!isOpen(chatView)) { clearInterval(ordTimer); ordTimer = null; return; }
      pollOrderCards();
    }, 8000);
    pollOrderCards();
  }
  // 방금 보낸 메시지: PC 응답기가 집어 대장에 올리기까지 몇 초 → 2.5초·6초 뒤 한 번씩 더 확인 + 주기 폴링 시작
  function kickOrderPoll() { startOrderPoll(); setTimeout(pollOrderCards, 2500); setTimeout(pollOrderCards, 6000); }
  function pollOrderCards() {
    if (ordBusy || !(window.OfficeBridge && OfficeBridge.listOfficeOrdersBySource)) return;
    var pass = getSyncPass(); if (!pass) return;       // 암호 없으면 조용히(채팅 게이트가 이미 안내)
    var full = ordFullOnce; ordFullOnce = false;
    var ids = orderPollIds(full); if (!ids.length) return;
    ordBusy = true;
    OfficeBridge.listOfficeOrdersBySource(ids, pass).then(function (rows) {
      ordBusy = false;
      var changed = false;
      rows.forEach(function (r) {
        if (!r || !r.source_id) return;
        var old = orderCards[r.source_id];
        var nv = { id: r.id, status: r.status, result: r.result || '', summary: r.summary || '', model: r.model || '', u: r.updated_at || '', _t: Date.now(),
                   activity: r.activity || null, evidence: r.evidence || null, nudge: r.nudge || null, reviewed_by: r.reviewed_by || '', model_pref: r.model_pref || '',   // v5.8 검수 칸
                   job_seq: r.job_seq || 0, job_status: r.job_status || '' };   // (O-0201 추가) 결정 대기 판정([승인]·[수정 요청])
        var sig = function (x) { return x ? JSON.stringify([x.id, x.status, x.result, x.model, x.activity, x.evidence, x.nudge, x.reviewed_by, x.job_seq || 0, x.job_status || '']) : ''; };
        if (sig(old) !== sig(nv)) changed = true;
        orderCards[r.source_id] = nv;
      });
      var liveAny = rows.some(function (r) { return r && r.activity && r.activity.live && !ORD_CLOSED[r.status]; });
      if (changed) { saveOrderCards(); if (isOpen(chatView)) renderChat(); }
      else if (liveAny && Date.now() - (pollOrderCards._lastLive || 0) > 60000) { pollOrderCards._lastLive = Date.now(); if (isOpen(chatView)) renderChat(); }
    }).catch(function (e) {
      ordBusy = false;
      if (e && e.badpass) { setSyncPass(''); if (isOpen(chatView)) showSyncGate(true, '암호가 맞지 않습니다. 다시 입력해 주십시오.'); }
    });
  }

  /* ---- 작업 현황 화면 ---- */
  function openOrders(fromChat, hlId) {
    ordersFromChat = !!fromChat; ordersHl = hlId || '';
    openScreen(ordersView);
    if (ordersBody && !ordersBody.innerHTML) { ordersBody.innerHTML = '<div class="ord-empty">가져오고 있습니다…</div>'; ordersScene('loading'); }
    refreshOrders(false);
    if (!ordersTimer) ordersTimer = setInterval(function () {
      if (!isOpen(ordersView)) { clearInterval(ordersTimer); ordersTimer = null; return; }
      refreshOrders(true);
    }, 15000);
  }
  function refreshOrders(silent) {
    if (!(window.OfficeBridge && OfficeBridge.listOfficeOrders)) return;
    var pass = getSyncPass();
    if (!pass) {
      if (!silent && isOpen(ordersView)) showSyncGate(true, '작업 현황을 보려면 PC 연동 암호를 입력해 주십시오.');
      if (ordersBody) ordersBody.innerHTML = '';     // v9.4: 안내는 맨 위 케이가 말한다
      ordersScene('nopass');
      return;
    }
    if (ordersBusy) return; ordersBusy = true;
    OfficeBridge.listOfficeOrders(80, pass).then(function (rows) {
      ordersBusy = false;
      renderOrders(rows);
      try { if (window.TodayCard) TodayCard.setOrders(rows); } catch (e) {}   // (O-0129) 같은 결과로 「챙길 일」(추가 호출 없음)
    }).catch(function (e) {
      ordersBusy = false;
      if (e && e.badpass) { setSyncPass(''); if (isOpen(ordersView)) showSyncGate(true, '암호가 맞지 않습니다. 다시 입력해 주십시오.'); return; }
      if (ordersBody && !silent) { ordersBody.innerHTML = '<div class="ord-err">인터넷 연결을 확인하고 새로고침을 눌러 주십시오.</div>'; ordersScene('fail'); }
    });
  }
  /* v9.4 일하는 케이(작업 현황 맨 위) — 값은 방금 받은 목록(ordersRows)뿐:
   *   지금 돌아가는 일(activity.live) → 책상에서 일하는 모습 + 그 일의 요지 / 대표님 결정을 기다리는 일(보류 + 작업실 need_approval, 아직 답 안 보냄) → 서류 건네기 + 건수
   *   / 그 밖 → 평소 모습 + 남은 건수. state: 'loading' | 'nopass' | 'fail' | (없음 = 목록 기준) */
  /* v9.5 책상 자세 기준(상수 하나로 켜고 끈다) — v9.6: 대표님 결정(2026-10-10 「2번 진행」)으로 켰다.
   *   false = 「지금 돌아가는 일」(activity.live)이 있을 때만 책상에서 일하는 모습.
   *   true  = 대장 상태가 「진행」인 일이 있어도 책상에서 일하는 모습. 한마디는 사실대로 「…일을 진행하고 있습니다.」
   *           (지금 실제로 손이 움직이는 중인지는 모르므로 「지금 만들고 있습니다」는 activity.live 일 때만 말한다).
   *   「진행」이 여러 건이면 가장 최근에 갱신된 일을 말한다.
   * ORD_DESK_PROGRESS_MAX_H: 「진행」으로 오래 남은 일 때문에 책상 모습이 늘 나오지 않게 하는 값 — 이 시간 안에 갱신된(대장의 갱신 시각 기준) 「진행」만 본다.
   *   24 = 소장 결정(2026-10-10 밤 — 대장에 7일째 「진행」인 일이 있어 제한이 없으면 늘 책상에 앉아 있게 된다). 0 = 제한 없음. */
  var ORD_DESK_ON_PROGRESS = true;
  var ORD_DESK_PROGRESS_MAX_H = 24;
  // 시험 환경(로컬 시험 서버 127.0.0.1 + 가짜 통신)에서만 켜 볼 수 있다. 배포본(폰 앱 · PC판)에서는 위 상수만 본다 — 화면 밖에서 바꿀 길이 없다.
  try {
    if (location.hostname === '127.0.0.1' && window.__mock) {
      if (typeof window.__ordDeskOnProgress === 'boolean') ORD_DESK_ON_PROGRESS = window.__ordDeskOnProgress;
      if (typeof window.__ordDeskMaxH === 'number') ORD_DESK_PROGRESS_MAX_H = window.__ordDeskMaxH;
    }
  } catch (e) {}
  function ordProgFresh(o) {
    if (!ORD_DESK_PROGRESS_MAX_H) return true;
    var t = Date.parse(o.updated_at || o.received_at || '');
    return !isNaN(t) && (Date.now() - t) <= ORD_DESK_PROGRESS_MAX_H * 3600000;
  }
  function ordersScene(state) {
    if (!window.KScene) return;
    var pose = 'idle', text = '';
    if (state === 'loading') text = '작업 현황을 가져오고 있습니다.';
    else if (state === 'nopass') { pose = 'guide'; text = '연동 암호를 넣어 주시면 작업 현황을 보여 드리겠습니다.'; }
    else if (state === 'fail') { pose = 'sorry'; text = '죄송합니다, 작업 현황을 불러오지 못했습니다.'; }
    else {
      var open = ordersRows.filter(function (o) { return !ORD_CLOSED[o.status]; });
      var live = null, wait = 0, prog = null;
      open.forEach(function (o) {
        if (!live && o.activity && o.activity.live) live = o;
        if (o.status === '진행' && ordProgFresh(o) && (!prog || String(o.updated_at || '') > String(prog.updated_at || ''))) prog = o;   // 가장 최근에 갱신된 「진행」
        var d = ordDecided[o.id];
        if (ordNeedsDecision(o) && !(d && d.seq === (o.job_seq | 0))) wait++;
      });
      if (live) { pose = 'desk'; text = '「' + cutText(live.summary || live.id, 20) + '」 — 지금 만들고 있습니다.'; }
      else if (ORD_DESK_ON_PROGRESS && prog) { pose = 'desk'; text = '「' + cutText(prog.summary || prog.id, 20) + '」 일을 진행하고 있습니다.'; }
      else if (wait) { pose = 'report'; text = '확인해 주실 일이 ' + wait + '건 있습니다.'; }
      else if (open.length) text = '아직 안 끝난 일이 ' + open.length + '건 있습니다.';
      else text = '맡기신 일은 다 끝났습니다.';
    }
    KScene.set('kscOrders', pose, text);
  }
  function ordItemHtml(o) {
    var when = o.closed_at ? ('끝남 ' + fmtKst(o.closed_at)) : ('갱신 ' + fmtKst(o.updated_at || o.received_at));
    return '<div class="card ord-item' + (ordersHl && ordersHl === o.id ? ' hl' : '') + '" data-oid="' + esc(o.id) + '">' +
      '<div class="oi-h"><span class="oi-id">' + esc(o.id) + '</span>' + ordStatusHtml(o.status) +
      '<span class="ordch">' + esc(o.channel || '?') + '</span>' + ordModelHtml(o.model, o.model_pref === 'opus') +
      '<span class="oi-when">' + esc(when) + '</span></div>' +
      '<div class="oi-s">' + esc(o.summary || '(요지 없음)') + '</div>' +
      ((ORD_CLOSED[o.status] ? ordEvidenceHtml(o) : '') + ordExtraHtml(o) ? '<div class="oi-tags">' + (ORD_CLOSED[o.status] ? ordEvidenceHtml(o) : '') + ordExtraHtml(o) + '</div>' : '') +
      (ordActivityLine(o) ? '<div class="oi-a">' + esc(ordActivityLine(o)) + '</div>' : '') +
      (o.result ? '<div class="oi-r">' + esc(o.result) + '</div>' : '') +
      (ORD_CLOSED[o.status] && o.evidence && o.evidence.text ? '<div class="oi-r oi-e">근거: ' + esc(o.evidence.text) + '</div>' : '') +
      ordDecideHtml(o) +                               // (O-0201 추가) 결정 대기일 때만 [승인]·[수정 요청]
      '<div class="oi-foot"><span class="oi-r" style="font-size:12px;color:var(--dim)">접수 ' + esc(fmtKst(o.received_at)) + (o.job_seq ? ' · 작업실 #' + esc(o.job_seq) : '') + '</span>' +
      (ORD_HIDEABLE[o.status] ? '<button type="button" class="oi-del" data-ord-del="' + esc(o.id) + '" aria-label="이 항목 지우기" title="목록에서 지우기"><svg><use href="#i-trash"/></svg>지우기</button>' : '') +
      '</div></div>';
  }
  function renderOrders(rows) {
    if (!ordersBody) return;
    rows = Array.isArray(rows) ? rows : [];
    var open = rows.filter(function (o) { return !ORD_CLOSED[o.status]; });
    var done = rows.filter(function (o) { return ORD_CLOSED[o.status]; }).slice(0, 15);
    updateOrdersBadge(open.length);
    ordersRows = rows;
    var h = '<div class="ord-sec">아직 안 끝난 일 <small>' + open.length + '건</small></div>';
    h += open.length ? open.map(ordItemHtml).join('') : '<div class="ord-empty">지금 진행 중이거나 기다리는 일이 없습니다.</div>';
    h += '<div class="ord-sec">최근 끝난 일 <small>' + done.length + '건' +
      (done.length ? ' <button type="button" class="ord-clear" id="ordersClearDone"><svg><use href="#i-trash"/></svg>모두 지우기</button>' : '') + '</small></div>';
    h += done.length ? done.map(ordItemHtml).join('') : '<div class="ord-empty">아직 없습니다.</div>';
    h += '<div class="ord-restore"><button type="button" class="ord-restore-btn" id="ordersRestore">지운 항목 다시 보기</button></div>';   // v5.9: 숨김 되살리기
    ordersBody.innerHTML = h;
    ordersScene();
    if (ordersHl) {                                  // 카드에서 들어왔으면 그 항목으로 스크롤(한 번만)
      var el = ordersBody.querySelector('[data-oid="' + ordersHl.replace(/"/g, '') + '"]');
      if (el) try { el.scrollIntoView({ block: 'center' }); } catch (e) {}
      ordersHl = '';
    }
  }
  /* ---- v5.9 작업 현황 「지우기」 = 숨김(서버 hidden_at). 서버 원본 행·PC 지시 대장은 그대로 ----
   * ⚠️ confirm() 금지(앱 함정) → 기존 확인 시트(openSheet) 재사용. 암호 없거나 틀리면 기존 게이트. */
  function ordHideErr(e) {
    if (e && e.badpass) { setSyncPass(''); showSyncGate(true, '암호가 맞지 않습니다. 다시 입력해 주십시오.'); return; }
    if (e && e.notready) { toast('서버 준비가 아직 되지 않았습니다(저에게 알려 주십시오).'); return; }
    toast('지우지 못했습니다. 잠시 후 다시 시도해 주십시오.');
  }
  function ordFind(id) { for (var i = 0; i < ordersRows.length; i++) if (ordersRows[i].id === id) return ordersRows[i]; return null; }
  function ordDoHide(ids, doneMsg) {
    var pass = getSyncPass();
    if (!pass) { showSyncGate(true, '지우려면 PC 연동 암호를 입력해 주십시오.'); return; }
    OfficeBridge.hideOfficeOrders(ids, pass).then(function (n) {
      renderOrders(ordersRows.filter(function (o) { return ids.indexOf(o.id) === -1; }));   // 바로 화면에서 빼고
      refreshOrders(true);                                                                 // 서버 기준으로 다시 확인
      toast(n > 0 ? doneMsg.replace('{n}', n) : '지울 항목이 없었습니다(이미 다시 진행 중일 수 있습니다).');
    }).catch(ordHideErr);
  }
  function confirmHideOrder(id) {
    var o = ordFind(id); if (!o || !ORD_HIDEABLE[o.status]) return;
    var open = !ORD_CLOSED[o.status];                // 보류·실패 = 아직 소장이 챙기는 일
    var s = (o.summary || '').replace(/\s+/g, ' ').trim(); if (s.length > 50) s = s.slice(0, 50) + '…';
    openSheet(o.id + ' 항목을 지울까요?',
      '「' + (s || '요지 없음') + '」 — ' +
      (open ? '목록에서만 사라집니다. 아직 「' + o.status + '」 상태라 PC 지시 대장엔 남아 제가 계속 챙기겠습니다. '
            : '목록에서만 사라지고 기록 원본은 남습니다. ') +
      '맨 아래 [지운 항목 다시 보기]로 되살릴 수 있습니다.',
      '지우기', function () { ordDoHide([id], '지웠습니다.'); });
  }
  function confirmClearDoneOrders() {
    var ids = ordersRows.filter(function (o) { return ORD_CLOSED[o.status]; }).map(function (o) { return o.id; });
    if (!ids.length) { toast('지울 끝난 일이 없습니다.'); return; }
    openSheet('끝난 일 ' + ids.length + '건을 모두 지울까요?',
      '「완료」「취소」된 일만 목록에서 사라집니다(「보류」「실패」·진행 중인 일은 그대로). 기록 원본은 지워지지 않고, 맨 아래 [지운 항목 다시 보기]로 되살릴 수 있습니다.',
      '모두 지우기', function () { ordDoHide(ids, '끝난 일 {n}건을 지웠습니다.'); });
  }
  function confirmRestoreOrders() {
    var pass = getSyncPass();
    if (!pass) { showSyncGate(true, 'PC 연동 암호를 입력해 주십시오.'); return; }
    openSheet('지운 항목을 다시 보이게 할까요?', '작업 현황에서 지웠던 항목이 전부 목록으로 돌아옵니다.', '다시 보기', function () {
      OfficeBridge.restoreOfficeOrders(getSyncPass()).then(function (n) {
        refreshOrders(false);
        toast(n > 0 ? n + '건을 다시 보이게 했습니다.' : '지운 항목이 없습니다.');
      }).catch(ordHideErr);
    });
    if (sheetConfirm) { sheetConfirm.classList.remove('danger'); var _u = sheetConfirm.querySelector('use'); if (_u) _u.setAttribute('href', '#i-refresh'); }   // 되살리기는 빨간 휴지통 대신
  }
  if (ordersBody) ordersBody.addEventListener('click', function (ev) {
    var t = ev.target.closest ? ev.target : null; if (!t) return;
    if (ordDecideClick(ev)) return;                    // (O-0201 추가) [승인]·[수정 요청]
    var d = t.closest('[data-ord-del]'); if (d) { ev.preventDefault(); confirmHideOrder(d.getAttribute('data-ord-del')); return; }
    if (t.closest('#ordersClearDone')) { ev.preventDefault(); confirmClearDoneOrders(); return; }
    if (t.closest('#ordersRestore')) { ev.preventDefault(); confirmRestoreOrders(); return; }
  });

  function updateOrdersBadge(n) {
    var b = $('ordersOpenBadge'); if (!b) return;
    if (n > 0) { b.textContent = n > 99 ? '99+' : String(n); b.style.display = ''; } else b.style.display = 'none';
  }

  /* ===================== PC↔폰 공유함(locker) =====================
   * 카카오톡 「나와의 채팅」처럼, 케이(chat_responder)는 개입하지 않고 대표님 기기끼리만
   * 글·파일을 올려두고 서로 보는 방. 케이 답변 없음. 순수 보관·기기간 공유.
   *   · 서버: kind='locker' 로 저장 → 어떤 워커도 처리 안 함(collect 는 명시 스킵, 나머지는 kind 필터로 자동 제외).
   *   · 동기화: list_locker RPC 를 방 열렸을 때 폴링(같은 연동 암호 재사용). 채팅과 완전히 별도 스트림.
   *   · 파일: 공개 버킷 locker 에 올려 공개 URL 로 상대 기기서 다운로드(변환 없음). */
  // ⚠️ 공유함은 "완전 공유" — 모든 기기가 서버의 전체 목록을 똑같이 본다(채팅의 '지금부터'와 다름).
  //    since 표식 키를 v2 로 바꿔(기존에 '지금'으로 굳어 있던 낡은 표식을 한 번 무시) 모든 기기가
  //    처음 열 때 아주 과거부터(=서버 전체) 다시 받도록 한다. 이후엔 표식이 전진해 새 것만 증분 수신.
  var LOCKER_MSGS_KEY = 'smart_locker_msgs', LOCKER_SINCE_KEY = 'smart_locker_since2';
  var LOCKER_EPOCH = '1970-01-01T00:00:00.000Z';   // 처음 열 때 여기부터 = 서버 공유함 전체를 본다
  var lockerView = $('lockerView'), lockerLog = $('lockerLog'), lockerInput = $('lockerInput');
  var lockerLoading = false, lockerTimer = null, lockerPendingFiles = [];
  var lockerMsgs = loadLockerMsgs();
  // v4.0: 공유함도 삭제를 서버 반영 + 로컬 tombstone. v3.9(전체 재조회) 뒤로 "지워도 다시 뜸"을 막는다.
  var LOCKER_DELETED_KEY = 'smart_locker_deleted';       // 개별 삭제한 행 id(재출현 방지)
  var LOCKER_CLEARED_KEY = 'smart_locker_cleared_before'; // 「전체 삭제」 경계(이 시각 이전은 이 기기서 안 그림)
  function loadLockerDeleted() { try { var a = JSON.parse(localStorage.getItem(LOCKER_DELETED_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  var lockerDeleted = loadLockerDeleted();
  function saveLockerDeleted() { try { localStorage.setItem(LOCKER_DELETED_KEY, JSON.stringify(lockerDeleted.slice(-1000))); } catch (e) {} }
  function isLockerDeleted(id) { return !!id && lockerDeleted.indexOf(id) !== -1; }
  function isLockerBeforeCleared(ts) { var c = ''; try { c = localStorage.getItem(LOCKER_CLEARED_KEY) || ''; } catch (e) {} return !!c && !!ts && ts <= c; }

  function loadLockerMsgs() {
    try {
      var a = JSON.parse(localStorage.getItem(LOCKER_MSGS_KEY) || '[]'); if (!Array.isArray(a)) return [];
      // v6.3: 올리던 중 앱·창이 닫혀 끝나지 못한 항목 → '올리는 중…'에 영원히 머물지 않게 실패로 표시
      a.forEach(function (m) { if (m && m.uploading) { m.uploading = false; m.error = true; m.errorMsg = '앱이 닫혀 전송이 중간에 끊겼습니다. 파일을 다시 보내 주십시오.'; delete m.progress; } });
      return a;
    } catch (e) { return []; }
  }
  function saveLockerMsgs() {
    try {
      lockerMsgs.forEach(function (m) { if (!m.uid) m.uid = 'L' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); });
      localStorage.setItem(LOCKER_MSGS_KEY, JSON.stringify(lockerMsgs.slice(-500)));
    } catch (e) {}
  }
  function lockerSince() {
    // 처음(표식 없음)이면 아주 과거부터 → list_locker 가 서버 공유함 전체(최근 500)를 돌려준다(완전 공유).
    try { var s = localStorage.getItem(LOCKER_SINCE_KEY); if (!s) { s = LOCKER_EPOCH; localStorage.setItem(LOCKER_SINCE_KEY, s); } return s; }
    catch (e) { return LOCKER_EPOCH; }
  }
  function hasLockerRow(cid) {
    for (var i = 0; i < lockerMsgs.length; i++) {
      if ((lockerMsgs[i].id && lockerMsgs[i].id === cid) || (lockerMsgs[i].cid && lockerMsgs[i].cid === cid)) return true;
    }
    return false;
  }
  function lockerScroll() { try { if (lockerLog) lockerLog.scrollTop = lockerLog.scrollHeight; window.scrollTo(0, document.body.scrollHeight); } catch (e) {} }
  /* ===== O-0574 공유함 열림 위치 — 열 때 맨 아래(최신)로 =====
   * 원인: lockerScroll()이 renderLocker 직후 '한 번, 즉시'만 실행됐다. 말풍선은 content-visibility:auto 라
   *   화면 밖 높이가 추정값(52px)이고 첨부 칩·긴 글은 뒤늦게 커져서, 그 시점의 scrollHeight 가 실제보다 작아 중간에 멈췄다.
   * ▷ 열 때: rAF×2·80·300·800ms 재보정(채팅 chatScrollBottom 방식), 열고 약 3초(LOCKER_OPEN_MS)가 지나면 끝.
   *   교수님이 손으로 스크롤을 시작하면(터치·휠·키) 즉시 멈춘다.
   * ▷ 열린 채 다시 그릴 때: 그리기 직전에 맨 아래 근처(120px 이내)였을 때만 맨 아래로, 위로 읽는 중이면 보던 위치 유지.
   * ▷ 내가 방금 올린 글/파일(sendLockerMsg 직후)은 무조건 맨 아래. */
  var LOCKER_OPEN_MS = 3000, LOCKER_NEAR_PX = 120;
  var lockerScrollSeq = 0, lockerUserTouchAt = 0, lockerOpenedAt = 0;
  function markLockerUserScroll() { lockerUserTouchAt = Date.now(); }
  ['touchstart', 'wheel', 'keydown'].forEach(function (ev) {
    window.addEventListener(ev, function () { if (isOpen(lockerView)) markLockerUserScroll(); }, { passive: true, capture: true });
  });
  function lockerNearBottom() {
    try {
      if (lockerLog && lockerLog.scrollHeight > lockerLog.clientHeight + 1 && getComputedStyle(lockerLog).overflowY !== 'visible')
        return lockerLog.scrollHeight - lockerLog.scrollTop - lockerLog.clientHeight <= LOCKER_NEAR_PX;
      var de = document.documentElement;
      return de.scrollHeight - (window.pageYOffset || de.scrollTop || 0) - window.innerHeight <= LOCKER_NEAR_PX;
    } catch (e) { return true; }
  }
  function lockerScrollSettle() {
    var token = ++lockerScrollSeq, started = Date.now();
    function go() {
      if (token !== lockerScrollSeq || lockerUserTouchAt > started || !isOpen(lockerView)) return;
      if (Date.now() - started > LOCKER_OPEN_MS) return;
      lockerScroll();
    }
    requestAnimationFrame(function () { requestAnimationFrame(go); });
    [80, 300, 800].forEach(function (t) { setTimeout(go, t); });
  }
  function lockerUid(m) { if (!m.uid) m.uid = 'L' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); return m.uid; }

  function renderLocker(forceBottom) {
    if (!lockerLog) return;
    if (!lockerMsgs.length) {
      lockerLog.innerHTML = '<div class="chatintro"><div class="chatintro-ic"><svg><use href="#i-copy"/></svg></div>' +
        '<b>PC↔폰 공유함</b><p>여기에 올린 글·파일은 <b>케이가 보지 않고</b> 폰과 PC에서 함께 보입니다.<br>한쪽에서 올리면 다른 쪽에도 뜹니다.</p></div>';
      return;
    }
    // O-0574: 다시 그리기 직전 위치를 잰다(그린 뒤엔 높이가 바뀌어 잴 수 없음)
    var opening = !lockerUserTouchAt && (Date.now() - lockerOpenedAt <= LOCKER_OPEN_MS);   // 열린 직후·손 안 댄 동안
    var stick = forceBottom === true || opening || lockerNearBottom();
    var keepY = 0, keepTop = 0;
    try { keepY = window.pageYOffset || 0; keepTop = lockerLog.scrollTop; } catch (e) {}
    lockerLog.innerHTML = lockerMsgs.map(function (m) {
      var inner = m.text ? chatText(m.text) : '';
      if (m.up && m.uploading) inner += (inner ? '<br>' : '') + '<span class="lk-prog" style="opacity:.75">' + esc(lockerProgText(m)) + '</span>';
      if (m.error) inner += (inner ? '<br>' : '') + (m.errorMsg ? '<span class="lk-err" style="display:block;margin-top:4px;padding:7px 9px;border-radius:9px;background:rgba(0,0,0,.32);color:#fff;line-height:1.45"><b>올리지 못했습니다</b><br>' + esc(m.errorMsg) + '</span>' : '<span style="color:var(--rec)">올리지 못했습니다</span>');
      inner += attachChips(m.files, false);                 // 항상 다운로드 가능(공개 url)
      if (!inner) inner = '<span style="opacity:.6">(빈 메모)</span>';
      return '<div class="bubble me" data-uid="' + lockerUid(m) + '">' + inner +
        '<button type="button" class="bmenu" aria-label="메뉴(복사·삭제)">⋯</button></div>';
    }).join('');
    // O-0574: 열기 직후·내가 올린 직후·맨 아래 근처였을 때만 맨 아래(재보정 포함). 위로 읽는 중이면 보던 위치 복원.
    if (stick) { lockerScroll(); lockerScrollSettle(); }
    else { try { lockerLog.scrollTop = keepTop; window.scrollTo(0, keepY); } catch (e) {} }
  }
  function renderLockerPending() {
    var strip = $('lockerPendingStrip'); if (!strip) return;
    if (!lockerPendingFiles.length) { strip.style.display = 'none'; strip.innerHTML = ''; return; }
    strip.style.display = 'flex';
    strip.innerHTML = lockerPendingFiles.map(function (f, i) {
      return '<span class="pendchip">' + esc(f.name || '파일') + '<button type="button" data-i="' + i + '" aria-label="빼기">×</button></span>';
    }).join('');
    Array.prototype.forEach.call(strip.querySelectorAll('button[data-i]'), function (b) {
      b.addEventListener('click', function () { lockerPendingFiles.splice(+b.getAttribute('data-i'), 1); renderLockerPending(); });
    });
  }
  function autoGrowLocker() { if (!lockerInput) return; lockerInput.style.height = 'auto'; lockerInput.style.height = Math.min(120, lockerInput.scrollHeight) + 'px'; }

  function openLocker() {
    openScreen(lockerView);
    lockerOpenedAt = Date.now(); lockerUserTouchAt = 0;   // O-0574: 열기 직후 약 3초는 맨 아래로 재보정
    renderLocker(); renderLockerPending(); lockerScrollSettle();
    loadLockerSync(); startLockerSync();
    // 공유함은 연동 암호가 있어야 다른 기기(PC↔폰)의 파일을 받아온다. 암호가 없으면
    // 조용히 '안 보이는' 상태가 되므로, 없을 땐 매번 암호 입력을 안내한다(v3.9).
    if (!getSyncPass()) showSyncGate(true);
  }
  // v6.3: 진행률 글자 — '올리는 중… 37% (20.6/55.8MB)'
  function lockerProgText(m) {
    var p = m.progress;
    if (!p || !p.total) return '올리는 중…';
    var pct = Math.min(100, Math.floor(p.sent * 100 / p.total));
    var mb = function (n) { return (n / 1048576).toFixed(1); };
    return '올리는 중… ' + pct + '% (' + mb(p.sent) + '/' + mb(p.total) + 'MB' + (p.count > 1 ? ', ' + (p.index + 1) + '/' + p.count + '번째 파일' : '') + ')';
  }
  // 진행률은 해당 말풍선 글자만 바꾼다(목록 전체 재그리기는 무거움). 없으면 0.3초 간격으로 전체 재그리기.
  function updateLockerProgress(item) {
    if (!isOpen(lockerView) || !lockerLog) return;
    var el = null;
    try { el = lockerLog.querySelector('.bubble[data-uid="' + item.uid + '"] .lk-prog'); } catch (x) {}
    if (el) { el.textContent = lockerProgText(item); return; }
    var now = Date.now();
    if (!item._lastRender || now - item._lastRender > 300) { item._lastRender = now; renderLocker(); }
  }
  var lockerRestored = {};   // v6.3: 실패 후 파일을 대기줄로 되돌린 말풍선 uid(이 화면 세션에서만 — 저장 안 함)
  function sendLockerMsg() {
    if (!lockerInput) return;
    var text = (lockerInput.value || '').trim();
    var files = lockerPendingFiles.slice();
    if (!text && !files.length) return;
    // v6.3: 앞서 실패해 파일을 대기줄로 되돌려 둔 말풍선은 이번 재전송이 대신하므로 지운다(중복 방지)
    lockerMsgs = lockerMsgs.filter(function (m) { return !(m.error && m.uid && lockerRestored[m.uid]); });
    lockerRestored = {};
    var id = OfficeBridge.uuid(), tok = OfficeBridge.token();
    var disp = files.map(function (f) { return { name: f.name || '파일', size: f.size || 0, mime: f.type || '', kind: fileKindOf(f.type, f.name) }; });
    var item = { id: id, text: text, ts: Date.now(), files: disp.length ? disp : null, up: !!files.length, uploading: !!files.length };
    lockerUid(item);
    lockerMsgs.push(item); saveLockerMsgs();
    lockerInput.value = ''; autoGrowLocker(); lockerPendingFiles = []; renderLockerPending(); renderLocker(true);   // O-0574: 내가 올린 직후는 맨 아래
    var memo = { id: id, token: tok, text: text };
    OfficeBridge.sendLocker(memo, files, function (sent, total, index, count) {
      item.progress = { sent: sent, total: total, index: index, count: count };   // 화면용(저장 안 함)
      updateLockerProgress(item);
    }).then(function (savedFiles) {
      item.uploading = false; delete item.progress; delete item._lastRender;
      if (savedFiles && savedFiles.length) item.files = savedFiles;   // 공개 url 채워 내 기기서도 다운로드칩 표시
      saveLockerMsgs(); if (isOpen(lockerView)) renderLocker();
    }).catch(function (e) {
      var why = (e && (e.friendly || e.message)) || String(e || '알 수 없는 오류'), restored = false;
      item.uploading = false; item.error = true; item.errorMsg = why; delete item.progress; delete item._lastRender;
      // 파일은 보낼 대기줄로 되돌려 두고(파일 객체는 이 화면에만 있음), 글은 입력칸이 비어 있으면 되돌린다 → [보내기]만 다시 누르면 재전송
      if (files.length && e && e.reason !== 'too_big' && e.reason !== 'unreadable') {
        lockerPendingFiles = files.concat(lockerPendingFiles); lockerRestored[item.uid] = true; restored = true; renderLockerPending();
        if (text && lockerInput && !lockerInput.value) { lockerInput.value = text; autoGrowLocker(); }
      }
      saveLockerMsgs();
      if (isOpen(lockerView)) renderLocker();
      toast('올리지 못했습니다 — ' + why + (restored ? ' (파일은 보낼 칸에 다시 넣어 두었습니다)' : ''));
    });
  }
  /* O-0576 문서 스캔 PDF 를 공유함에 넣기 — sendLockerMsg 의 복제본(파일 하나, 입력창·대기줄 글은 건드리지 않음).
   *   복제를 택한 까닭: sendLockerMsg 는 입력칸 글·대기줄·재전송 규칙과 한 덩어리라, 안전하게 뽑아내려면 그 함수를 고쳐야 한다(기존 동작 유지 우선).
   *   같은 부분: OfficeBridge.sendLocker 호출 · 말풍선(lockerMsgs) 모양 · 진행률(updateLockerProgress) · 실패 시 파일을 보낼 칸으로 되돌림(lockerRestored).
   *   반환: Promise(공개 주소가 채워진 파일 정보 배열). 실패하면 reject(안내 토스트는 이 함수가 띄움). */
  var docScanUrls = {};            // matKey(file) → 공유함 공개 주소(폰 저장에 쓴다)
  var docScanUp = {};              // 같은 파일을 두 번 올리지 않게 진행 중 Promise
  function docScanShare(file, quiet) {      // v9.66: quiet=true 면 실패 안내 토스트를 띄우지 않고 실패한 줄을 공유함 화면에서 빼며 보낼 칸에도 되돌려 넣지 않는다(승진 백업 — 실패는 호출한 창이 직접 보여 준다)
    var k = matKey(file);
    if (docScanUp[k]) return docScanUp[k];
    var id = OfficeBridge.uuid(), tok = OfficeBridge.token();
    var disp = [{ name: file.name || '문서.pdf', size: file.size || 0, mime: file.type || 'application/pdf', kind: fileKindOf(file.type, file.name) }];
    var item = { id: id, text: '', ts: Date.now(), files: disp, up: true, uploading: true };
    lockerUid(item);
    lockerMsgs.push(item); saveLockerMsgs(); renderLocker(true);
    var pr = OfficeBridge.sendLocker({ id: id, token: tok, text: '' }, [file], function (sent, total, index, count) {
      item.progress = { sent: sent, total: total, index: index, count: count };
      updateLockerProgress(item);
    }).then(function (savedFiles) {
      delete docScanUp[k];
      item.uploading = false; delete item.progress; delete item._lastRender;
      if (savedFiles && savedFiles.length) { item.files = savedFiles; if (savedFiles[0].url) docScanUrls[k] = savedFiles[0].url; }
      saveLockerMsgs(); if (isOpen(lockerView)) renderLocker();
      return savedFiles;
    }).catch(function (e) {
      delete docScanUp[k];
      var why = (e && (e.friendly || e.message)) || String(e || '알 수 없는 오류'), restored = false;
      item.uploading = false; item.error = true; item.errorMsg = why; delete item.progress; delete item._lastRender;
      if (quiet) { lockerMsgs = lockerMsgs.filter(function (m) { return m !== item; }); saveLockerMsgs(); if (isOpen(lockerView)) renderLocker(); throw e; }
      if (e && e.reason !== 'too_big' && e.reason !== 'unreadable') {
        lockerPendingFiles = [file].concat(lockerPendingFiles); lockerRestored[item.uid] = true; restored = true; renderLockerPending();
      }
      saveLockerMsgs(); if (isOpen(lockerView)) renderLocker();
      toast('올리지 못했습니다 — ' + why + (restored ? ' (파일은 공유함의 보낼 칸에 다시 넣어 두었습니다)' : ''), 5000);
      throw e;
    });
    docScanUp[k] = pr;
    return pr;
  }
  function openScanGeneral(init) {
    if (!docScanOn()) return;
    if (isRecording) toast('녹음은 계속됩니다.', 2500);   // O-0576: 다른 두 곳과 같은 규칙
    DocScan.open({ auto: DOC_SCAN_AUTO === 'on', preview: DOC_SCAN_PREVIEW === 'on', purpose: 'general', initialFiles: (init && init.files) || null, isRecording: function () { return !!isRecording; }, actions: {
      share: function (file) {        // 기본: 공유함
        toast('공유함에 올리는 중입니다…', 2500);
        docScanShare(file).then(function () {
          if (window.DocScan && DocScan.isOpen()) DocScan.back();    // 결과 화면을 닫아야 아래 창이 보인다(스캔 화면이 더 위에 있음)
          toast('공유함에 넣었습니다.');
          openSheet('공유함에 넣었습니다', '앱과 PC 어디서든 공유함에서 열 수 있습니다.', '공유함 열기', function () { openLocker(); }, null, null, { positive: true, icon: 'i-check', cancelLabel: '닫기' });
        }).catch(function () {});     // 실패 안내는 docScanShare 가 했다
      },
      pages: (window.SOffice && SOffice.enabled && SOffice.enabled() && SOffice.flag && SOffice.flag('pdf')) ? function (file) {   // O-0861: 만든 PDF를 S-Office 「쪽 정리」로 바로 연다(SO_PDF_PAGES 가 꺼져 있으면 이 단추 자체가 없다)
        if (window.DocScan && DocScan.isOpen()) DocScan.back();
        openScreen(docsView);
        if (!SOffice.openFile(file, { openPages: true })) toast('쪽 정리를 열지 못했습니다. 「문서 열기」로 열어 주십시오.');
      } : null,
      view: function (file) {         // 문서 뷰어(SmartDocs.handleLocalFile — 공유로 받은 문서 열기와 같은 길)
        if (!(window.SmartDocs && SmartDocs.handleLocalFile)) { toast(soName() + '를 준비하지 못했습니다.'); return; }
        if (window.DocScan && DocScan.isOpen()) DocScan.back();
        openScreen(docsView);
        try { SmartDocs.handleLocalFile(file); } catch (e) { toast('문서를 여는 데 실패했습니다.'); }
      },
      save: function (file) {         // 폰에 저장 — 폰은 blob 다운로드가 파일을 못 만든다(v6.7). 네이티브 FileDownload 는 http 주소만 받으므로 공유함 공개 주소로 받는다
        var fname = safeDownloadName(file.name || '문서.pdf');
        if (!isNativeApp()) {         // PC판: 예전 방식(blob + <a download>)
          var bu = URL.createObjectURL(file), a = document.createElement('a');
          a.href = bu; a.download = fname; a.rel = 'noopener'; document.body.appendChild(a); a.click();
          setTimeout(function () { try { document.body.removeChild(a); URL.revokeObjectURL(bu); } catch (e) {} }, 5000);
          toast('다운로드 폴더에 저장했습니다.'); return;
        }
        var url = docScanUrls[matKey(file)];
        if (url) { nativeDownload(url, fname); return; }
        toast('폰에 저장하려면 먼저 공유함에 올립니다…', 3000);
        docScanShare(file).then(function (saved) {
          var u = saved && saved[0] && saved[0].url;
          if (u) nativeDownload(u, fname); else toast('저장 주소를 받지 못했습니다. 공유함에서 [⬇ 다운로드]를 눌러 주십시오.', 5000);
        }).catch(function () {});
      }
    } });
  }
  function loadLockerSync() {
    if (lockerLoading || !(window.OfficeBridge && OfficeBridge.listLocker)) return;
    var pass = getSyncPass(); if (!pass) return;
    lockerLoading = true;
    // v3.9: 매번 서버 공유함 '전체'(EPOCH부터, 최근 500)를 받아 id 로 중복 제거한다.
    //   증분 마커(since)를 쓰면 옛 PC판 캐시·기기 시계차로 마커가 과하게 전진했을 때
    //   그 뒤로 올라온 파일이 'ts > since'에서 걸러져 "올렸는데 안 보인다"가 났다.
    //   개인 보관함이라 전체 재조회가 가벼워, 마커 꼬임에 영향받지 않게 항상 전체를 본다.
    OfficeBridge.listLocker(LOCKER_EPOCH, pass).then(function (rows) {
      lockerLoading = false;
      if (!rows || !rows.length) return;
      var added = 0;
      rows.forEach(function (row) {
        if (!row || !row.id) return;
        if (hasLockerRow(row.id)) return;               // 내가 올린 것/이미 받은 것 → 건너뜀(중복 방지)
        if (isLockerDeleted(row.id)) return;            // v4.0: 개별 삭제한 것 — 다시 안 그림(재출현 방지)
        if (isLockerBeforeCleared(row.ts)) return;      // v4.0: 「전체 삭제」 경계 이전은 이 기기서 안 그림
        var meta = row.meta || {};
        var files = (meta.files || []).map(function (f) {
          return { name: f.name || '파일', url: f.url || '', size: f.size || 0, mime: f.mime || '', kind: f.kind || '' };
        }).filter(function (f) { return f.url; });
        var ts = row.ts ? Date.parse(row.ts) : Date.now(); if (isNaN(ts)) ts = Date.now();
        lockerMsgs.push({ text: (row.note || '').trim(), ts: ts, files: files.length ? files : null, cid: row.id, remote: true });
        added++;
      });
      if (added) {
        lockerMsgs.sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });
        saveLockerMsgs();
        if (isOpen(lockerView)) renderLocker();
        else toast('공유함에 새 자료가 도착했습니다.');
      }
    }).catch(function (e) {
      lockerLoading = false;
      if (e && e.badpass) { setSyncPass(''); if (isOpen(lockerView)) showSyncGate(true, '암호가 맞지 않습니다. 다시 입력해 주십시오.'); }
    });
  }
  function startLockerSync() {
    if (lockerTimer) return;
    lockerTimer = setInterval(function () {
      if (!isOpen(lockerView)) { stopLockerSync(); return; }
      loadLockerSync();
    }, 3500);
  }
  function stopLockerSync() { if (lockerTimer) { clearInterval(lockerTimer); lockerTimer = null; } }

  function openLockerActionSheet(uid) {
    var m = null;
    for (var i = 0; i < lockerMsgs.length; i++) { if (lockerMsgs[i].uid === uid) { m = lockerMsgs[i]; break; } }
    if (!m) return;
    var copyText = (m.text || '').trim() || (m.files && m.files.length ? m.files.map(function (f) { return f.url; }).filter(Boolean).join('\n') : '');
    var title = (m.text ? (m.text.length > 60 ? m.text.slice(0, 60) + '…' : m.text) : (m.files && m.files.length ? '(첨부 파일)' : '(빈 메모)'));
    openSheet('이 항목', title, '삭제', function () { deleteLocker(uid); }, copyText || null);
  }
  function deleteLocker(uid) {
    var target = null;
    for (var i = 0; i < lockerMsgs.length; i++) { if (lockerMsgs[i].uid === uid) { target = lockerMsgs[i]; break; } }
    if (!target) return;
    var rid = target.cid || target.id || null;     // 서버 행 id(있으면 서버에서도 숨김)
    if (rid) {
      if (lockerDeleted.indexOf(rid) === -1) { lockerDeleted.push(rid); saveLockerDeleted(); }   // 로컬 tombstone(재출현 방지)
      var pass = getSyncPass();
      if (pass && window.OfficeBridge && OfficeBridge.hideMemo) OfficeBridge.hideMemo(rid, pass).catch(function () {});   // 다른 기기서도 삭제
    }
    lockerMsgs = lockerMsgs.filter(function (x) { return x.uid !== uid; });
    saveLockerMsgs(); renderLocker(); toast('삭제했습니다.');
  }
  function clearAllLocker() {
    if (!lockerMsgs.length) { toast('지울 자료가 없습니다.'); return; }
    openSheet('공유함을 모두 지울까요?', '이 기기 화면의 목록만 지워집니다(다른 기기·서버에 올린 파일은 그대로 남습니다).', '전체 삭제', function () {
      // v4.0: 경계 마커로 '이 시각 이전' 서버 항목을 이 기기서 다시 안 그리게(v3.9 전체 재조회로 되살아나던 것 방지)
      try { localStorage.setItem(LOCKER_CLEARED_KEY, new Date().toISOString()); } catch (e) {}
      lockerMsgs = []; saveLockerMsgs();
      renderLocker(); toast('공유함 목록을 지웠습니다.');
    });
  }

  // (O-0118 → O-0120 v7.3) 「PC 케이에게 직접」
  //   v7.2는 claude.ai/code 를 바로 열어, 폰 Claude 앱에서 「새 클라우드 작업(저장소 선택)」 시트가 떴다.
  //   원격 제어(Remote Control) 세션 주소(claude.ai/code/session_…)는 PC 쪽 대화가 압축·재개될 때마다 바뀌어
  //   (9/18~10/1 사이 7번 바뀜) 고정 주소로 박으면 곧 죽는다 → 먼저 짧은 안내 시트를 띄우고 [Claude 앱 열기]로 연다.
  //   ▼ 나중에 바꿀 곳은 이 상수 셋뿐.
  //   PC_K_SESSION_URL: 실제로 열어 확인된 세션 주소가 생기면 여기에 넣는다(비어 있으면 PC_K_OPEN_URL 사용).
  var PC_K_SESSION_TITLE = '통합 앱 메신저/메일/뷰어 기능';
  var PC_K_OPEN_URL = 'https://claude.ai/code';
  var PC_K_SESSION_URL = '';
  function openPcKClaude() {
    var w = null;
    try { w = window.open(PC_K_SESSION_URL || PC_K_OPEN_URL, '_blank'); } catch (e) {}
    if (!w) toast('Claude 화면을 열지 못했습니다 — 다시 눌러 주십시오.');
  }
  function showPcKSheet(lead) {
    openSheet('Claude Code 연결',
      (lead ? lead + '\n' : '') + 'PC 케이와 대화방(Claude 앱)에서 직접 일을 시키는 곳입니다. PC 화면을 직접 보며 조작하려면 「PC 원격 제어」를 누르십시오.\n' +
      '① Claude 앱이 열리면 새 작업 창은 ✕로 닫아 주십시오.\n' +
      '② Code 대화 목록에서 컴퓨터 표시(초록 점)가 붙은 「' + PC_K_SESSION_TITLE + '」을 고르십시오.\n' +
      '③ 그 대화창에 바로 입력하시면 PC 케이에게 전달됩니다.',
      'Claude 앱 열기', openPcKClaude);
    if (sheetMsg) sheetMsg.classList.add('pck');   // 여러 줄 안내(왼쪽 정렬·줄바꿈 유지·높이 제한 해제)
    if (sheetConfirm) { sheetConfirm.classList.remove('danger'); var _u = sheetConfirm.querySelector('use'); if (_u) _u.setAttribute('href', '#i-chat'); }   // 여는 동작이라 빨간 휴지통 대신
  }
  if ($('btnPcK')) $('btnPcK').addEventListener('click', function () { showPcKSheet(''); });
  // v10.1(O-0858) 홈 「코드 K」 줄: 설치된 코드 K 열기. 없으면(미설치) 위 「Claude Code 연결」 안내 시트(첫 줄에 코드 K 안내)로. 회의 녹음 중이면 먼저 확인.
  (function () {
    var b = $('btnCodek');
    if (!b) return;
    var PA = window.PhoneApps;
    var nat = !!(PA && typeof PA.isNative === 'function' && PA.isNative() && typeof PA.openCodek === 'function');
    if (CODEK_TILE === 'off' || !nat) return;   // PC·브라우저·옛 화면: 줄은 숨긴 채 「Claude Code 연결」이 그대로
    b.style.display = '';
    if ($('btnPcK')) $('btnPcK').style.display = 'none';
    var busy = false;
    function go() {
      b.classList.add('press'); setTimeout(function () { b.classList.remove('press'); }, 420);
      PA.openCodek({ missing: function () {
        showPcKSheet('코드 K 앱이 아직 없습니다. 아래에서 Claude 앱으로 대화하세요.\n코드 K는 사무소가 보낸 설치 파일로만 설치됩니다.');
      } });
    }
    b.addEventListener('click', function () {
      if (busy) return;
      busy = true; setTimeout(function () { busy = false; }, 700);   // 연타 방지(열기 쪽 잠금과 별도로 확인 창이 두 번 뜨지 않게)
      if (isRecording) {
        openSheet('회의 녹음 중입니다', '코드 K를 열면 녹음이 끊기거나 소리가 안 담길 수 있습니다.', '그래도 열기', go, null, null, { positive: true, icon: 'i-check', cancelLabel: '취소' });
        return;
      }
      go();
    });
  })();
  // v8.7(O-0173) 홈 「PC 화면」 — 크롬 원격 데스크톱으로 24시간 PC 화면을 직접 보고 조작(대표님 「크롬 원격제어 버튼도 따로」).
  //   폰: ExternalApp.launchApp(com.google.chromeremotedesktop), 없으면 「스토어 열기」 시트 / PC판: remotedesktop.google.com/access 새 탭.
  //   여는 방법은 문서 뷰어 [원격 화면 열기]와 같은 한 곳(docviewer.js editOpenRemote → SmartDocs.openRemote).
  if ($('btnPcScreen')) $('btnPcScreen').addEventListener('click', function () {
    if (window.SmartDocs && typeof SmartDocs.openRemote === 'function') { SmartDocs.openRemote(); return; }
    var w = null; try { w = window.open('https://remotedesktop.google.com/access', '_blank', 'noopener'); } catch (e) {}
    if (!w) toast('원격 화면을 열지 못했습니다 — 「크롬 원격 데스크톱」 앱을 직접 열어 주십시오.');
  });
  // v9.3(O-0247) 홈 「미러링」 — 폰 화면을 로키드 안경에 비추는 네이티브 화면을 연다(별도 앱 「미러링」 v0.4 를 앱 안으로 옮긴 것).
  //   칸은 처음에 숨겨져 있고(index.html), 폰 앱의 Mirror 플러그인이 「쓸 수 있음」(안드로이드 10 이상)이라고 답할 때만 보인다.
  //   PC판·옛 APK·안드로이드 9 이하에서는 숨긴 채다. 미러링으로 가는 길은 이 칸 하나뿐이다(「보내는 중」 알림을 눌러도 같은 화면).
  //   화면 공유·근처 기기·알림 허용 창은 그 화면에서 「시작」을 누를 때만 뜬다 — 여기서는 화면을 열기만 한다.
  (function () {
    var b = $('btnMirror'), sub = $('mirrorSub');
    if (!b) return;
    var C = window.Capacitor;
    var MP = C && typeof C.isNativePlatform === 'function' && C.isNativePlatform() && C.Plugins && C.Plugins.Mirror;
    if (!MP || typeof MP.status !== 'function' || typeof MP.open !== 'function') return;
    b.addEventListener('click', function () {
      try {
        MP.open().then(function (r) { if (!r || !r.opened) toast('미러링 화면을 열지 못했습니다 — 다시 눌러 주십시오.'); })
                 .catch(function () { toast('미러링 화면을 열지 못했습니다 — 다시 눌러 주십시오.'); });
      } catch (e) { toast('미러링 화면을 열지 못했습니다 — 다시 눌러 주십시오.'); }
    });
    try {
      MP.status().then(function (r) {
        if (!r || !r.supported) return;
        b.style.display = ''; if (sub) sub.style.display = '';
      }).catch(function () {});
    } catch (e) {}
  })();
  if ($('btnLocker')) $('btnLocker').addEventListener('click', openLocker);
  if ($('btnMeetings')) $('btnMeetings').addEventListener('click', openMeetings);   // v5.2: 회의 요약 탭
  if ($('lockerSend')) $('lockerSend').addEventListener('click', sendLockerMsg);
  if (lockerInput) {
    lockerInput.addEventListener('input', autoGrowLocker);
    lockerInput.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendLockerMsg(); } });
  }
  if ($('lockerAttach')) $('lockerAttach').addEventListener('click', function () { var fi = $('lockerFileInput'); if (fi) fi.click(); });
  function onLockerFilesPicked(fileList) {
    var fs = keepSendable(fileList);              // v6.6: 5GB 초과는 고를 때 바로 빼고 안내(보낼 때 거절되기 전에)
    if (fs.length) { lockerPendingFiles = lockerPendingFiles.concat(fs); renderLockerPending(); }
  }
  if ($('lockerFileInput')) $('lockerFileInput').addEventListener('change', function () {
    onLockerFilesPicked(this.files);
    this.value = '';
  });

  /* ---- 드래그 앤 드롭 첨부(PC판=마우스). 파일을 화면에 끌어다 놓으면 기존 첨부 경로로 그대로 태운다.
         폰(터치)은 파일 드래그 이벤트가 없어 이 리스너가 아예 안 걸리므로 기존 첨부 흐름에 무해하다.
         'Files' 종류의 드래그일 때만 반응(대화 글자 선택·드래그엔 반응 안 함). ---- */
  function dragHasFiles(e) {
    try { var t = e.dataTransfer && e.dataTransfer.types; if (!t) return false; return (t.indexOf ? t.indexOf('Files') !== -1 : Array.prototype.indexOf.call(t, 'Files') !== -1); } catch (x) { return false; }
  }
  function enableDropZone(el, onFiles) {
    if (!el) return;
    var depth = 0;
    el.addEventListener('dragenter', function (e) { if (!dragHasFiles(e)) return; e.preventDefault(); depth++; el.classList.add('dropping'); });
    el.addEventListener('dragover', function (e) { if (!dragHasFiles(e)) return; e.preventDefault(); try { e.dataTransfer.dropEffect = 'copy'; } catch (x) {} });
    el.addEventListener('dragleave', function (e) { if (!dragHasFiles(e)) return; depth--; if (depth <= 0) { depth = 0; el.classList.remove('dropping'); } });
    el.addEventListener('drop', function (e) {
      if (!dragHasFiles(e)) return;
      e.preventDefault(); depth = 0; el.classList.remove('dropping');
      var files = e.dataTransfer && e.dataTransfer.files;
      if (!files || !files.length) return;
      // v6.3: 폴더를 끌어 놓으면 브라우저가 '크기 0짜리 파일'처럼 넘겨 전송이 실패한다 → 폴더는 빼고 알려 준다
      var arr = Array.prototype.slice.call(files), items = e.dataTransfer.items, dirs = 0;
      if (items && items.length === arr.length) {
        arr = arr.filter(function (f, i) {
          var it = items[i], en = null;
          try { en = it && it.webkitGetAsEntry ? it.webkitGetAsEntry() : null; } catch (x) {}
          if (en && en.isDirectory) { dirs++; return false; }
          return true;
        });
      }
      if (arr.length) onFiles(arr);
      if (dirs) toast('폴더는 올릴 수 없습니다(' + dirs + '개 뺐습니다). 폴더 안 파일을 골라 끌거나, 압축(zip)해서 올려 주십시오.');   // 폴더 안내가 뒤에 떠야 가려지지 않음
    });
  }
  // 채팅: 드롭 → 기존 첨부 대기줄(chatPendingFiles)로 (전송 때 글과 함께 발송)
  enableDropZone($('chatView'), function (files) { onChatFilesPicked(files); });
  // 공유함: 드롭 → 기존 공유함 대기줄(lockerPendingFiles)로 (전송 때 sendLocker로 업로드)
  enableDropZone($('lockerView'), function (files) {
    var fs = keepSendable(files);                 // v6.6
    var removed = fs.removed;
    if (!fs.length) return;
    lockerPendingFiles = lockerPendingFiles.concat(fs); renderLockerPending();
    if (!removed) toast('파일을 붙였습니다. 보내기를 누르십시오.');
  });
  if ($('lockerMenuBtn')) $('lockerMenuBtn').addEventListener('click', function () {
    var linked = !!getSyncPass();
    openSheet('공유함 메뉴',
      linked ? 'PC와 폰이 연동되어 있습니다.' : 'PC(크롬)에서도 같은 공유함을 보려면 연동하십시오.',
      '공유함 전체 삭제', clearAllLocker, null,
      { label: linked ? 'PC 연동 암호 변경' : 'PC 연동 암호 설정', action: function () { showSyncGate(true); } });
  });
  if (lockerLog) lockerLog.addEventListener('click', function (ev) {
    var ln = ev.target.closest ? ev.target.closest('a.chatlink,[data-link]') : null;
    if (ln) { ev.preventDefault(); var lu = ln.getAttribute('data-link') || ln.getAttribute('href'); var lw = window.open(lu, '_blank'); if (!lw) toast('링크를 열지 못했습니다.'); return; }
    var mb = ev.target.closest ? ev.target.closest('.bmenu') : null;
    if (mb) { var bub = mb.closest('.bubble[data-uid]'); if (bub) openLockerActionSheet(bub.getAttribute('data-uid')); return; }
    var dv = ev.target.closest ? ev.target.closest('[data-view-url]') : null;
    if (dv) {                                        // 공유함 문서도 [뷰어로 보기] → 문서 뷰어로 표시(2026-09-21)
      openDocFromChat({ url: dv.getAttribute('data-view-url'), name: dv.getAttribute('data-view-name'), mime: dv.getAttribute('data-view-mime'), kind: 'document', from: docFromHere('locker', dv) });   // v9.95(O-0823): 뒤로 = 공유함
      return;
    }
    var dl = ev.target.closest ? ev.target.closest('[data-dl-url]') : null;
    if (dl) { downloadAttachment(dl.getAttribute('data-dl-url'), dl.getAttribute('data-dl-name'), dl.getAttribute('data-dl-viewer') === '1' ? { viewer: true, mime: dl.getAttribute('data-dl-mime') || '', from: docFromHere('locker', dl) } : null); return; }   // [다운로드] (v9.90: 문서 파일이면 폰은 저장 뒤 뷰어 · v9.95 O-0823: from)
    var b = ev.target.closest ? ev.target.closest('[data-att-url]') : null;
    if (!b) return;
    openAttachmentChip(b.getAttribute('data-att-url'), b.getAttribute('data-att-name'));   // v7.9: 폰은 APK 등 = 네이티브 저장
  });

  // 홈 소장 K 오브 → 케이 채팅(옛 가로 카드 대체, 진입 경로 일원화)
  if ($('btnVoiceChat')) $('btnVoiceChat').addEventListener('click', function () { openChat(); });
  if ($('kBubble')) $('kBubble').addEventListener('click', function () { openChat(); });   // (O-0117) 케이 말풍선 → 대화(첫 안읽음 위치)

  /* ---- v6.0 케이 프로필 카드 + 옷장 「케이 꾸미기」 ---- */
  var kProfile = $('kProfile'), kwFrom = null;
  function openKProfile() {
    if (!kProfile) return;
    var pf = kProfile.querySelector('[data-kface=profile]');
    if (window.KChar) KChar.restartFace(pf, 2000);  // 정지 사진 먼저 → 영상은 0초부터(눈 감은 프레임 방지). (O-0226) 첫 사진이 미소라 2초 보여 준 뒤 움직이는 영상으로(예전 0.45초)
    kProfile.style.display = 'flex';
  }
  function closeKProfile() { if (kProfile) kProfile.style.display = 'none'; }
  if ($('kHeadBtn')) $('kHeadBtn').addEventListener('click', openKProfile);
  if ($('kProfClose')) $('kProfClose').addEventListener('click', closeKProfile);
  if (kProfile) kProfile.addEventListener('click', function (ev) { if (ev.target === kProfile) closeKProfile(); });
  if ($('kProfWardrobe')) $('kProfWardrobe').addEventListener('click', function () { closeKProfile(); openKWardrobe(); });   // v9.9: 홈에 길이 있으면(KW_HOME) 이 단추는 숨는다 — KW_HOME='off' 일 때만 보인다
  /* ---- v9.9 (O-0451) 케이 꾸미기(옷 / 설정)로 가는 길: 채팅 프로필 카드 → 홈 케이 카드 ----
   * 자리는 이 상수 하나로 고른다(이 값만 바꿔 다시 묶으면 된다 — index.html · styles.css 에는 세 모습이 모두 들어 있다):
   *   'corner' = 가안: 홈 케이 카드 오른쪽 위 「옷·설정」 단추(「소장 K」 이름표는 왼쪽 위로)
   *   'row'    = 나안: 케이 카드 바로 아래 한 줄(「지금 옷 · ○○ … 옷·설정 ›」)
   *   'off'    = v9.7 그대로: 홈에는 없고, 채팅에서 케이 얼굴 → 프로필 카드의 [케이 꾸미기]
   * 꾸미기 화면 자체는 그대로다. 홈에서 열면 닫을 때 홈으로 돌아온다(kwFrom — 예전부터 있던 갈래). */
  var KW_HOME = 'corner';
  var kwHomeOn = (KW_HOME === 'corner' || KW_HOME === 'row');
  try { document.documentElement.setAttribute('data-kwhome', kwHomeOn ? KW_HOME : 'off'); } catch (e) {}
  if (kwHomeOn) {
    ['kHeroDress', 'kHeroDressRow'].forEach(function (id) { if ($(id)) $(id).addEventListener('click', function () { openKWardrobe(); }); });   // 보이는 것은 둘 중 하나뿐이다(styles.css)
    if (KW_HOME === 'row' && window.KChar) {             // 나안: 한 줄에 지금 옷 이름(옷이 바뀌면 따라 바뀐다)
      var paintKwHomeRow = function () {
        try {
          var nm = KChar.lookName ? KChar.lookName() : KChar.outfit().name;
          if ($('kHeroDressNow')) $('kHeroDressNow').textContent = nm;
          if ($('kHeroDressRow')) $('kHeroDressRow').setAttribute('aria-label', '케이 옷·설정 열기 — 지금 옷 ' + nm);
        } catch (e) {}
      };
      KChar.ready.then(paintKwHomeRow); KChar.onChange(paintKwHomeRow);
    }
  }
  /* v9.54(O-0640) 케이 설정 = 맨 위 [글자 크기][낮/밤] 곁 단추(홈에서만 보임). 같은 일을 하는 홈 카드의 「옷·설정」은 CSS 로 감춘다(진입점은 하나) */
  if (HOME_BAR_ON) {
    if ($('kSetBtn')) $('kSetBtn').addEventListener('click', function () { if (isOpen($('kWardrobeView'))) return; openKWardrobe(); });
    try { var kph = $('kProfHint'); if (kph) kph.textContent = '옷·설정은 홈 화면 맨 위의 [케이 설정] 단추에서 바꿀 수 있습니다.'; } catch (e) {}
  }
  /* (O-0471) 옷 목록을 내려도 「지금 모습」(상반신 + 전신)이 따라온다 — js/k-wardrobe-follow.js. 여기서는 켜기만 한다(화면이 열리고 닫히는 것 · 탭 · 옷 바뀜은 그 파일이 스스로 지켜본다).
   *   KW_FOLLOW       'dock' = 내리면 위 사진이 줄어들며 [뒤로] 줄 밑에 붙는다 · 'off' = 예전 그대로(아래 세 값도 함께 꺼진다)
   *   KW_FOLLOW_SIZE  붙은 사진의 높이 = 화면 높이 × 이 값(0.20 → 0.25 로 올리면 사진이 커지고 목록 자리가 그만큼 준다)
   *   KW_FOLLOW_WIDE  넓은 화면(폴드 펼침 · 폭 700 이상)에서 왼쪽에 사진을 붙여 두고 오른쪽에서 고른다 · false = 넓은 화면도 좁은 화면처럼
   *   KW_SET_FADE     「설정」 탭을 올렸을 때 사진이 [뒤로] 줄 뒤로 비치지 않게 서서히 사라진다 · false = 예전처럼 비친다
   *   KW_FOLLOW_CSS   줄어드는 움직임을 CSS 가 스크롤에 붙여 돌린다(폰에서 떨리지 않게) · false = 스크립트가 스크롤마다 값을 적는 방식(실기기에서 CSS 방식이 이상할 때의 비상용) */
  var KW_FOLLOW = 'dock', KW_FOLLOW_SIZE = 0.20, KW_FOLLOW_WIDE = true, KW_SET_FADE = true, KW_FOLLOW_CSS = true;
  /* O-0987 케이 「옷 사진 보기」 + 받기 진행 표시
   *   KW_GALLERY        'on' = 옷장 칸의 「사진」 단추 · 「지금 모습」의 「사진 보기」 · 사진 보기 화면(js/k-gallery.js) · 'off' = 단추도 화면도 없다(v10.34 와 같다)
   *   KW_WAIT_PROGRESS  'on' = 서버 옷을 눌러 받는 동안 막대 + 퍼센트 · 15초 멈추면 「연결이 느립니다」 · 끝내 못 받으면 「받지 못했습니다 [다시 받기]」 · 'off' = 예전 「받는 중」 글자 + 30초 뒤 거두기
   *   둘 다 'off' 면 받는 흐름은 v10.34 그대로다(KChar.assets.config 가 불리지 않는다). 앱은 APK 라 끄려면 새 빌드가 필요하다 — 서버에서 끄는 길은 만들지 않았다(KW_* · KFS_UI 와 같은 방식). */
  var KW_GALLERY = 'on', KW_WAIT_PROGRESS = 'on';
  /* O-1298 케이 추가 자세 16장(js/k-pose16.js) — 그림은 구글 드라이브(서버 함수 drive-gateway 로 받음). 앱은 APK 라 끄려면 새 빌드가 필요하다(KW_* 와 같은 방식).
   *   GAL_POSE16  'on' = 사진 보기의 영상 칸 뒤에 새 자세 16칸 · 'off' = v10.79 와 같다
   *   CALL_POSE16 'on' = 음성 대화에서 말하기를 시작할 때마다 22 · 23번을 번갈아(21 · 26은 쓰지 않는다) · 'off' = 지금의 안내 손짓 그림 */
  var GAL_POSE16 = 'on', CALL_POSE16 = 'on';
  try { if (window.KPose) KPose.config({ gal: GAL_POSE16, call: CALL_POSE16 }); } catch (e) {}
  var kgalOn = KW_GALLERY === 'on' && !!window.KGallery && !!window.KChar && !!KChar.gallery;
  try { if (window.KChar && KChar.assets && KChar.assets.config) KChar.assets.config({ track: kgalOn || KW_WAIT_PROGRESS === 'on', hq: kgalOn }); } catch (e) {}
  try { if (window.KWFollow) KWFollow.init(KW_FOLLOW, { size: KW_FOLLOW_SIZE, wide: KW_FOLLOW_WIDE, setFade: KW_SET_FADE, css: KW_FOLLOW_CSS, prog: KW_WAIT_PROGRESS === 'on', retry: function (id) { kwWear(id); } }); } catch (e) {}
  // v9.6: 꾸미기 화면의 「옷 / 설정」 탭. 옷 탭 = 옷장만 · 설정 탭 = 설정만(목소리 → 움직임 → 음성 대화 효과음 → (폰만) 바탕화면 위젯 → 글자 크기 → 시작 인사).
  //   고른 탭은 저장하지 않는다 — 꾸미기를 열 때마다 「옷」에서 시작한다(예전 「옷 / 머리」 탭도 저장하지 않았다 → 남아 있는 옛 선택값이 없다).
  //   모르는 값(옛 'hair' 등)이 와도 「옷」으로 본다.
  function setKwTab(which, user) {
    var skin = which === 'skin' && !!$('kwSkinPane') && !!window.Skin && !!Skin.paneOpen;   // O-1096 「겉모습」 탭(스위치 SKIN_UI 가 꺼져 있으면 탭 자체가 안 보인다)
    var set = which === 'set';
    [['kwTabOutfit', !set && !skin], ['kwTabSet', set], ['kwTabSkin', skin]].forEach(function (x) { var b = $(x[0]); if (b) { b.classList.toggle('on', x[1]); b.setAttribute('aria-selected', x[1] ? 'true' : 'false'); } });
    if ($('kwOutfitPane')) $('kwOutfitPane').style.display = (set || skin) ? 'none' : '';
    if ($('kwSetPane')) $('kwSetPane').style.display = set ? '' : 'none';
    if ($('kwSkinPane')) $('kwSkinPane').style.display = skin ? '' : 'none';
    if (skin) { try { Skin.paneOpen(); } catch (e) {} }
    if (set) { try { refreshKStat(true); } catch (e) {} }            // v9.7(O-0401): 케이 목소리 줄 — 설정 탭을 열 때 PC 상태를 한 번 읽는다(받으면 다시 그린다)
    else { try { if (kvPvStop()) renderKVoices(); } catch (e) {} }    //   「옷」 탭으로 가면 미리 듣기를 멈춘다
    // 직접 「설정」을 눌렀을 때: 탭 줄이 화면 위쪽에 오게 올려, 목소리 → 움직임 → 음성 대화 효과음이 한 화면에 들어오게 한다(큰 사진은 위로 넘어간다)
    if (user && set) { try { var seg = document.querySelector('#kWardrobeView .kw-seg'); if (seg) seg.scrollIntoView({ block: 'start' }); } catch (e) {} }
  }
  if ($('kwTabOutfit')) $('kwTabOutfit').addEventListener('click', function () { setKwTab('outfit', true); });
  if ($('kwTabSet')) $('kwTabSet').addEventListener('click', function () { setKwTab('set', true); });
  if ($('kwTabSkin')) $('kwTabSkin').addEventListener('click', function () { setKwTab('skin', true); });   // O-1096
  var kwOutfitAtOpen = '';                            // v9.9: 꾸미기를 열 때 입고 있던 옷(홈으로 돌아왔을 때 「바뀌었나」를 본다)
  function openKWardrobe() {
    kwFrom = isOpen(chatView) ? 'chat' : 'home';
    var kmFrom = null;                                // v9.9(O-0451): 홈에서 열 때 — 바꾸기 직전의 홈 카드 자리·모습을 떠 둔다(효과용 · 화면은 아래에서 바로 바뀐다)
    try { if (kwFrom === 'home' && window.KMotion && KMotion.wardrobeGrab) kmFrom = KMotion.wardrobeGrab(HOME_BAR_ON ? null : $('kHero')); } catch (e) {}
    try { kwOutfitAtOpen = window.KChar ? KChar.outfit().id : ''; } catch (e) { kwOutfitAtOpen = ''; }
    setKwTab('outfit');
    openScreen($('kWardrobeView'));
    renderKWardrobe();
    if (window.KChar) KChar.mount();
    try { if (window.KChar && KChar.assets) KChar.assets.ensureThumbs(); } catch (e) {}   // v9.5: 서버에서 받는 새 옷의 옷장 사진(받으면 목록에 나타난다)
    try { ofWardrobeOpened(); } catch (e) {}          // (O-0487) 다른 기기에서 바꾼 옷이 있으면 열자마자 맞춘다
    try { if (kwFrom === 'home' && window.KMotion && KMotion.wardrobeOpen) KMotion.wardrobeOpen(kmFrom, $('kWardrobeView')); } catch (e) {}
  }
  // v9.10: 케이 꾸미기에서 틀어 둔 소리(목소리 미리 듣기 · 직접 읽기 · 전신 인사)를 멈춘다 — 닫기 단추와, 다른 길로 화면을 떠날 때가 함께 쓴다
  function kwHush() {
    try { if (window.KChar) KChar.voice.stop(); } catch (e) {}
    try { kvPvStop(); } catch (e) {}
    try { stopKFullBow(); } catch (e) {}
  }
  function closeKWardrobe() {
    if (window.KChar) KChar.voice.stop();
    kvPvStop();                                       // v9.7: 케이 목소리 미리 듣기도 멈춘다
    stopKFullBow();
    if (kwFrom === 'chat') { openChat(); return; }
    var kmFrom = null, changed = false;               // v9.9(O-0451): 홈으로 돌아간다 — 큰 사진이 홈 카드 자리로 내려앉고, 옷이 바뀌었으면 홈 카드가 한 번 반짝인다
    try { if (window.KMotion && KMotion.wardrobeGrab) kmFrom = KMotion.wardrobeGrab($('kwHero')); } catch (e) {}
    // v9.10: 녹음 띠가 떠 있고 큰 사진이 띠 뒤로 올라가 있을 때(「설정」 탭처럼 화면을 내린 상태)는 내려앉는 사진을 띄우지 않는다 — 띠를 스쳐 지나갔다.
    //   그때는 옅게 나타나기만 한다. 큰 사진이 띠 아래에 다 보이는 때(「옷」 탭)는 v9.9 의 움직임 그대로.
    try { if (REC_ROAM_V2 && isRecording && kmFrom && recIndicator && recIndicator.style.display !== 'none' && kmFrom.t < recIndicator.getBoundingClientRect().bottom) kmFrom = null; } catch (e) {}
    try { changed = !!(window.KChar && kwOutfitAtOpen && KChar.outfit().id !== kwOutfitAtOpen); } catch (e) {}
    showHome(); setStatus('대기 중', 'idle');
    try { if (window.KMotion && KMotion.wardrobeClose) KMotion.wardrobeClose(kmFrom, HOME_BAR_ON ? null : $('kHero'), changed); } catch (e) {}
  }
  /* v9.5: 같은 묶음끼리 이어지게 모은다(묶음 순서 = 처음 나온 순서, 묶음 안 순서는 그대로) — 서버에서 온 새 옷도 자기 묶음 끝에 붙는다.
   *   v9.19(O-0557): 옷장 화면과 패션쇼가 같은 순서를 쓰도록 함수 하나로 뺐다(순서 규칙은 예전 그대로). cats = 묶음별 벌 수 · catOrder = 묶음 순서 */
  function kwSorted(list) {
    var cats = {}, catOrder = [];
    list.forEach(function (o) { var c = o.category || ''; if (!cats[c]) catOrder.push(c); cats[c] = (cats[c] || 0) + 1; });
    var out = list.map(function (o, i) { return { o: o, i: i }; }).sort(function (a, b) {
      var d = catOrder.indexOf(a.o.category || '') - catOrder.indexOf(b.o.category || ''); return d || (a.i - b.i);
    }).map(function (x) { return x.o; });
    return { list: out, cats: cats, catOrder: catOrder };
  }
  function renderKWardrobe() {
    if (!window.KChar) return;
    var cur = KChar.outfit(), list = KChar.outfits();
    if ($('kwCurName')) $('kwCurName').textContent = KChar.lookName ? KChar.lookName() : cur.name;
    if ($('kwCount')) $('kwCount').textContent = String(list.length);
    var g = $('kwGrid');
    if (g) {
      var lastCat = null, srt = kwSorted(list), cats = srt.cats;
      list = srt.list;
      var multiCat = Object.keys(cats).length > 1;
      g.innerHTML = list.map(function (o) {
        var on = o.id === cur.id, head = '';
        var c = o.category || '';
        if (multiCat && c !== lastCat) { lastCat = c; head = '<div class="kw-cat">' + esc(c || '기타') + ' <small>' + cats[c] + '벌</small></div>'; }
        return head + '<button type="button" class="kw-item' + (on ? ' on' : '') + '" data-outfit="' + esc(o.id) + '">' +
          '<span class="kw-th"><img src="' + esc(KChar.thumbUrl(o)) + '" alt="" loading="lazy">' + (on ? '<span class="kw-on">입는 중</span>' : '') +
          (kgalOn ? '<span class="kw-gal" role="button" tabindex="0" data-kgal="' + esc(o.id) + '" aria-label="' + esc(o.name) + ' 사진 보기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h7v6H4zM13 5h7v6h-7zM4 13h7v6H4zM13 13h7v6h-7z" fill="currentColor"/></svg>사진</span>' : '') +     // O-0987: 입지 않고 사진만 보는 길(칸 본체를 누르면 지금처럼 바로 입는다)
          '</span>' +
          '<span class="kw-nm">' + esc(o.name) + '</span></button>';
      }).join('') +
        '<button type="button" class="kw-item new" data-kreq="outfit"><span class="kw-th"><div><svg><use href="#i-plus"/></svg>추가 요청</div></span><span class="kw-nm">새 옷 부탁하기</span></button>';
    }
    // v9.5: 연동 암호가 없으면 서버 자산을 받지 않는다 → 그 사실을 한 줄로(기존 「연동 암호를 넣으면 …」 안내와 같은 말투 · 새 화면 없음)
    var an = $('kwAssetNote');
    if (an) {
      var nop = !getSyncPass();
      an.textContent = nop ? '연동 암호를 넣으면 다른 옷의 움직임·자세 그림과 새 옷을 받아 옵니다.' : '';
      an.style.display = nop ? 'block' : 'none';
    }
    try { paintKwAuto(); } catch (e) {}                // (O-0616) 매일 새 옷으로 갈아입기 줄
    try { paintKwSyncNote(); } catch (e) {}           // (O-0487) 옷 맞추기가 실제로 켜져 있을 때만 「모든 기기에 함께 적용됩니다」
    var sb = $('kwShowBtn');                           // v9.19(O-0557) 패션쇼 단추 — 스위치가 켜져 있고 옷이 있을 때만
    if (sb) { sb.hidden = !kfsOn || !KChar.outfits().length; sb.classList.toggle('calm', !KChar.motionOn()); if (sb.parentNode) sb.parentNode.classList.toggle('has-show', !sb.hidden); }   // has-show: 폰 폭에서 안내 글을 둘째 줄로(k-fashion-show.css)
    var gb = $('kwGalBtn'); if (gb) gb.hidden = !kgalOn;        // O-0987 「지금 모습」 카드의 「사진 보기」
    try { if (window.KWFollow && KWFollow.repaint) KWFollow.repaint(); } catch (e) {}     // O-0987 목록을 다시 그렸으니 받는 중인 칸의 진행 표시를 바로 다시 붙인다
    renderKVoices();
    renderKFull();
    renderKIntro();
    var mo = $('kwMotion');
    if (mo) mo.checked = KChar.motionPref();
    if ($('kwMotionWhy')) $('kwMotionWhy').textContent = (KChar.motionPref() && KChar.motionBlockReason()) ? ('지금은 정지 사진: ' + KChar.motionBlockReason()) : '';
    var kc = $('kwClips'); if (kc && window.KClips) kc.checked = KClips.switchOn();                    // O-0616 「일할 때 케이 영상」(얼굴 움직이기와 따로 끌 수 있다)
    if ($('kwClipsRow')) $('kwClipsRow').style.display = (window.KClips && KClips.constants().K_SCENES === 'on') ? '' : 'none';
  }
  // (O-0116) 꾸미기 상단: 상반신 옆에 전신. 전신 사진이 없는 옷은 예전처럼 상반신 한 장.
  /* (O-0464) 전신을 눌러 인사를 볼 때 머리가 바뀌어 보이던 것 — 서 있는 그림(전신 사진)과 인사 영상의 머리가 달라,
   *   누르는 순간(사진 → 영상)과 끝나는 순간(영상 → 사진)에 0.15초 겹쳐 넘어가며 머리가 바뀌었다.
   *   시작 인사(k-intro.js)는 그 영상의 첫 장면 그림(bow_poster)을 깔아 두고 틀어서 티가 없다 → 전신 칸도 같은 짝을 쓴다.
   *   KW_FB_STILL  'poster' = 인사 영상을 틀 수 있는 옷은 그 영상의 첫 장면을 서 있는 그림으로 · 'photo' = v9.9 그대로(전신 사진)
   *   KW_BOW_END   'hold'   = 인사가 끝나면 끝 장면에 머문다(다시 누르면 처음부터) · 'back' = v9.9 그대로(끝나면 서 있는 그림으로)
   *   둘 다 예전 값이면 v9.9 와 똑같이 움직인다. 인사 영상이 없는 옷 · 움직임을 끈 기기 · 다른 머리 조합은 전신 사진 그대로다. */
  var KW_FB_STILL = 'poster', KW_BOW_END = 'hold';
  var kwFullKey = null;
  /* O-1003 KW_BOW_AUTOPLAY: 'on' = 인사 영상이 아직 없는 옷의 전신을 눌러 받기 시작했으면, 다 받은 뒤 같은 옷 · 같은 화면이면 바로 튼다(예전에는 한 번 더 눌러야 했다). 'off' = v10.35 와 같다. */
  var KW_BOW_AUTOPLAY = 'on', kwBowWait = '';
  function kwBowAutoplay(wid) {
    try {
      var fb = $('kwFull');
      if (!fb || !window.KChar || KChar.outfit().id !== wid || !isOpen($('kWardrobeView')) || fb.classList.contains('bowing')) return;
      if (!(KChar.bowUrl && KChar.bowUrl()) || !KChar.motionOn()) return;
      fb.click();
    } catch (e) {}
  }
  function kwFullStill() {                                 // 전신 칸에 깔 그림: 다음에 틀 인사 영상의 첫 장면(없으면 전신 사진)
    var u = KChar.fullbodyUrl(), nx = null;
    try { if (u && KW_FB_STILL === 'poster' && KChar.bowPeek && KChar.motionOn()) nx = KChar.bowPeek(); } catch (e) { nx = null; }
    return (nx && nx.posterUrl) ? nx.posterUrl : u;
  }
  function kwBowPoster(video) {                            // 그 인사 영상의 첫 장면 그림(없으면 '')
    var l = [], i; try { l = KChar.bowList ? KChar.bowList() : []; } catch (e) { l = []; }
    for (i = 0; i < l.length; i++) if (l[i].video === video) return l[i].posterUrl || '';
    return '';
  }
  function paintKFullStill(src) {
    var img = $('kwFullImg'); if (!img || !window.KChar) return;
    src = src || kwFullStill();
    if (src && img.getAttribute('src') !== src) img.setAttribute('src', src);
  }
  function stopKFullBow() {
    var fb = $('kwFull'), v = $('kwFullVid'); if (!fb || !v) return;
    var was = fb.classList.contains('bowing') || fb.classList.contains('held');
    fb.classList.remove('bowing'); fb.classList.remove('held');
    try { v.pause(); } catch (e) {}
    if (was) paintKFullStill();                            // 인사가 여러 개인 옷: 다음에 틀 인사의 첫 장면으로(하나뿐이면 같은 그림)
  }
  // 「○○으로/로」: 받침이 없거나 ㄹ 받침이면 「로」, 그 밖의 받침이면 「으로」. 한글로 끝나지 않으면 「(으)로」.
  function josaRo(w) {
    var c = String(w || '').replace(/[\s)\]」』"']+$/, '').slice(-1), k = c ? c.charCodeAt(0) - 0xAC00 : -1;
    if (k < 0 || k > 11171) return '(으)로';
    var j = k % 28; return (j === 0 || j === 8) ? '로' : '으로';
  }
  function renderKFull() {
    var hero = $('kwHero'), img = $('kwFullImg'); if (!hero || !img || !window.KChar || !KChar.fullbodyUrl) return;
    var u = KChar.fullbodyUrl();
    hero.classList.toggle('has-fb', !!u);
    var bow = KChar.bowUrl ? KChar.bowUrl() : '', canBow = !!(bow && KChar.motionOn());
    // (O-0464) 같은 모습을 다시 그리는 것(파일 받기가 끝났다는 알림 등)이면 재생 중인 인사 · 머문 끝 장면을 건드리지 않는다. 옷 · 사진 · 인사 영상이 바뀌었을 때만 멈추고 새로 깐다.
    var key = '';
    try { key = [KChar.outfit().id, u, canBow ? KChar.bowList().map(function (b) { return b.video + '>' + (b.posterUrl || ''); }).join(',') : ''].join('|'); } catch (e) { key = ''; }
    var asBefore = (KW_FB_STILL !== 'poster' && KW_BOW_END !== 'hold');
    if (asBefore || !key || key !== kwFullKey) { kwFullKey = key; stopKFullBow(); paintKFullStill(); }
    if ($('kwFullTip')) $('kwFullTip').style.display = canBow ? '' : 'none';
  }
  if ($('kwFull')) $('kwFull').addEventListener('click', function () {
    if (!window.KChar) return;
    var v = $('kwFullVid'), fb = this, bow = KChar.bowUrl ? KChar.bowUrl() : '';
    if (bow && KChar.bowPick && KChar.motionOn() && v && !fb.classList.contains('bowing')) bow = KChar.bowPick() || bow;   // v9.6: 인사 영상이 여러 개인 옷은 누를 때마다 번갈아(끝 장면에 머문 뒤 다시 누를 때도)
    if (!bow) {                                            // v9.4: 인사 영상이 없는 옷 — 눌러도 아무 일 없던 것을 한 줄 안내로
      toast('인사 영상은 준비 중입니다');
      // v9.5: 서버 목록에는 있는데 아직 못 받은 영상이면 지금 받는다(데이터 절약 모드여도 — 직접 누르셨으므로). 받으면 「눌러 보세요」가 뜬다.
      try {
        if (KChar.bowState && KChar.bowState() === 'pending' && KChar.assets) {
          var wid = KChar.outfit().id;
          var pw = KChar.assets.ensureOutfit(wid, { bow: true });
          // O-1003: 받고 나면 한 번 더 누르지 않아도 바로 틀어 준다(데이터 절약 모드에서 처음 누른 경우). 그사이 옷을 바꾸거나 화면을 닫았으면 틀지 않는다.
          if (KW_BOW_AUTOPLAY === 'on' && kwBowWait !== wid) {
            kwBowWait = wid;
            var done = function () { if (kwBowWait === wid) kwBowWait = ''; kwBowAutoplay(wid); };
            if (pw && pw.then) pw.then(done, done); else done();
          }
        }
      } catch (e) {}
      return;
    }
    if (!KChar.motionOn() || !v) return;                  // 움직임 꺼짐 → 사진 그대로
    if (fb.classList.contains('bowing')) { stopKFullBow(); return; }
    if (v.getAttribute('src') !== bow) {
      // (O-0464) 다른 영상으로 바꿀 때: 영상 자리가 잠깐 비므로 그 영상의 첫 장면을 먼저 깔아 둔다(끝 장면에 머물던 것은 내린다)
      fb.classList.remove('held');
      if (KW_FB_STILL === 'poster') paintKFullStill(kwBowPoster(bow));
      v.setAttribute('src', bow); try { v.load(); } catch (e) {}
    }
    try { v.currentTime = 0; } catch (e) {}
    v.onplaying = function () { fb.classList.remove('held'); fb.classList.add('bowing'); };
    v.onended = function () {
      if (KW_BOW_END === 'hold') { fb.classList.remove('bowing'); fb.classList.add('held'); }   // 끝 장면에 머문다(다시 누르면 처음부터)
      else stopKFullBow();
    };
    v.onerror = function () { stopKFullBow(); };
    try { var p = v.play(); if (p && p.catch) p.catch(function () { stopKFullBow(); }); } catch (e) { stopKFullBow(); }
  });
  // (O-0116) 시작 인사 설정: 하루 첫 실행만(기본) / 켤 때마다 / 끄기 + [지금 보기]
  function renderKIntro() {
    if (!window.KIntro) return;
    var p = KIntro.pref();
    Array.prototype.forEach.call(document.querySelectorAll('[data-kintro]'), function (b) { b.classList.toggle('on', b.getAttribute('data-kintro') === p); });
    var why = KIntro.blockReason();
    if ($('kwIntroWhy')) $('kwIntroWhy').textContent = (p !== 'off' && why) ? ('지금은 나오지 않습니다: ' + why) : '';
  }
  Array.prototype.forEach.call(document.querySelectorAll('[data-kintro]'), function (b) {
    b.addEventListener('click', function () {
      if (!window.KIntro) return;
      var v = b.getAttribute('data-kintro'); KIntro.setPref(v); renderKIntro();
      toast(v === 'off' ? '시작 인사를 껐습니다.' : v === 'always' ? '앱을 켤 때마다 케이가 인사합니다.' : '하루 처음 켤 때만 케이가 인사합니다.');
    });
  });
  if ($('kwIntroTry')) $('kwIntroTry').addEventListener('click', function () { if (window.KIntro) KIntro.play(); });
  // O-0040: [＋ 추가 요청] — 한 줄 입력 → 기존 케이 채팅 전송 경로(sendPlainChat)로 보낸다(새 서버 API 없음)
  function kDecorRequestText(kind, text) { return '[케이 꾸미기 추가 요청] 옷: ' + text; }   // v9.6: 머리 부탁하기는 없앴다(머리 고정)
  function openKDecorRequest(kind) {
    modalTitle.textContent = '새 옷 부탁하기';
    modalBody.innerHTML = '<div class="card rcard"><div class="h"><svg><use href="#i-plus"/></svg>어떤 옷을 원하십니까?</div>' +
      '<div style="padding:2px 2px 8px;line-height:1.6">한 줄로 적어 주시면 케이에게 보냅니다. 만들어지면 옷장에 추가됩니다(앱을 다시 열면 보입니다).</div>' +
      '<input id="kReqInput" type="text" maxlength="100" ' +
      'style="width:100%;box-sizing:border-box;padding:10px;border:1px solid #ccc;border-radius:8px;font-size:15px" placeholder="' +
      '예: 가을 트렌치코트"></div>' +
      '<div class="btnrow">' +
      '<button id="kReqSend" class="btn primary"><svg><use href="#i-check"/></svg>보내기</button>' +
      '<button id="kReqCancel" class="btn ghost sm"><svg><use href="#i-x"/></svg>취소</button>' +
      '</div>';
    var inp = $('kReqInput');
    $('kReqCancel').addEventListener('click', closeModal);
    function go() {
      var t = ((inp && inp.value) || '').replace(/\s+/g, ' ').trim();
      if (!t) { toast('원하시는 옷을 적어 주십시오.'); return; }
      if (t.length > 100) t = t.slice(0, 100);
      closeModal();
      unlockKaiAudio();
      sendPlainChat(kDecorRequestText(kind, t), false).then(function (ok) {
        if (ok) { if (kwFrom === 'home') toast('케이에게 채팅으로 보냈습니다. 만들면 알려 드리겠습니다.', 2600); else toast('요청을 보냈습니다. 만들면 알려 드리겠습니다.'); }   // v9.9: 홈에서 연 꾸미기에서는 채팅 화면이 안 보인다 → 어디로 보냈는지 한마디 더(옷을 고르던 화면은 그대로 둔다)
        else toast('요청을 보내지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주십시오.');
      });
    }
    $('kReqSend').addEventListener('click', go);
    if (inp) inp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); go(); } });
    modal.style.display = 'flex';
    setTimeout(function () { if (inp) try { inp.focus(); } catch (e) {} }, 60);
  }
  /* ==================== v9.7 (O-0401) 케이 목소리 고르기 ====================
   * PC(k_voice.py)가 상태 알림(get_k_status)의 voice 칸으로 목록을 내려 준다:
   *   { v:1, chosen:'warm', list:[{k,name,desc,ok,why}], scope:'…', limit:'…', note:'…'(선택), fb:N, wait:초(선택 — [듣기]에도 켰을 때 기다릴 최대 초) }
   *   chosen = 대표님이 고르신 목소리(값은 PC 한 곳에만 있다 → 폰·PC판이 같은 값을 본다) · ok=false 면 지금은 못 쓰는 줄(why=사유)
   *   scope·limit = 어디서 나오는지·하루 횟수 안내(PC 가 실제 설정대로 적어 보낸다) · fb = 오늘 다른 목소리로 대신 읽은 횟수
   * voice 칸이 없으면(PC 스위치 꺼짐·옛 PC·연동 암호 없음·서버 함수 없음) 새 줄을 그리지 않는다 = 예전 화면 그대로.
   * 고르면: 그 줄에 「바꾸는 중…」 → [듣기] 요청에 칸 하나(voice_set)를 얹어 보내고 → 그 요청 행의 결과로 확정한다(상태 알림을 기다리지 않는다).
   *   확정 전에는 동그라미를 옮기지 않는다(바뀌었다 되돌아오는 일이 없게). PC 가 꺼져 있으면 보내지 않는다.
   * (O-0469) 견본 = 줄마다 PC 가 주소를 준다: list[].sample(그 목소리로 「안녕하세요, 케이입니다.」를 읽은 mp3 · 서버 저장소의 주소 · 없으면 "") · 묶음의 sample_text(읽는 문장).
   *   줄을 누르면 → 그 목소리로 고르기(아래) + 견본을 한 번 들려 준다. 읽는 중인 줄을 다시 누르면 멈춘다. 견본이 없는 줄은 「견본 준비 중」이라고 적는다(고르기는 된다).
   *   주소는 받은 그대로 쓴다(자르거나 조립하지 않는다). 목소리가 늘어도 PC 가 목록과 함께 주므로 앱을 다시 깔지 않는다.
   *   v9.7 의 [미리 듣기] 단추와 앱에 넣어 둔 소리 3개(assets/voice/pv_*.mp3)는 이제 쓰지 않는다(그 세 줄이 목록에서 빠졌다 · 파일은 남겨 둠).
   * 「이 폰이 직접 읽기」(기기 음성)는 글 채팅 [듣기]에서만 쓰이는 따로 묶음이다(예전 저장값·동작 그대로 · 다시 누르면 꺼짐). */
  var KV_CACHE_KEY = 'smart_k_voice_srv';
  var KV_MAX_ROWS = 40;                               // O-0469: 목록 줄 수(예전 6 — 「남자1…」이 더해지면 넘는다). 받은 값을 무한정 그리지 않게 넉넉한 상한만 둔다
  var KV_PICK_FOLLOW = true;                          // O-0469: 바꾸는 중에 다른 줄을 누르면 「마지막에 누른 줄」로 따라간다(false = 예전처럼 「앞의 바꾸기가 끝난 뒤에」 안내)
  /* O-0490 (2026-10-13) 케이 목소리 고르는 자리를 「케이 무대」 화면으로 — 아래 「O-0490」 블록(kvStage…) · js/k-voice-stage.js · css/k-voice-stage.css
   *   KV_UI      'stage' = 꾸미기 「설정」에는 한 줄(지금 목소리)만 두고, 누르면 무대 화면이 열린다 · 'list' = v9.10 의 줄 목록 그대로
   *   KV_WARM    예시 소리 미리 받기 — 'open' = 목소리를 고르는 자리가 실제로 보일 때만(무대 화면을 열었을 때 · 목록 방식이면 「설정」 탭) 두 개씩 차례로
   *              'all' = v9.10 그대로(꾸미기를 열면 곧바로 전부 한꺼번에) · 'tap' = 미리 받지 않는다(누를 때 그 주소로 바로 튼다)
   *   KV_DEVICE  기기 음성(「이 폰이 · 이 기기가 직접 읽기」) — false = 그 줄을 그리지 않고 [듣기]도 기기 음성으로 가지 않는다(2026-10-13 확정 「기기 음성은 빼」).
   *              골라 두신 저장값(smart_k_voice)은 지우지 않고 무시한다 → true 로 되돌리면 예전에 고른 음성이 그대로 살아난다. k-character.js 의 기기 음성 코드는 그대로 둔다. */
  var KV_UI = 'stage', KV_WARM = 'open', KV_DEVICE = false;
  var kvPending = null;                               // { key, id, tok, t0, note, timer }
  var kvNext = '';                                    // 바꾸는 중에 누른 다음 줄(앞의 바꾸기가 끝나면 이어서 청한다)
  var kvJust = '';                                    // 방금 확정된 줄(동그라미가 톡 들어오는 움직임 한 번)
  var kvPvAudio = null, kvPvKey = '', kvPvSeq = 0;    // 견본 소리: 지금 읽는 줄 · 재생 번호(늦게 온 「끝남·실패」가 새 재생을 건드리지 않게)
  var kvPvBad = '';                                   // 견본을 받아 오지 못한 줄(그 줄에 사실대로 적는다 · 다시 누르면 지운다)
  var kvPvBlob = {};                                  // 견본 주소 → 미리 받아 둔 소리(blob 주소) · 'x' 받는 중 · 'f' 못 받음. 누르자마자 나게 하려는 것(못 받았으면 주소로 바로 튼다)
  /* 방금 바꾼 값 믿기: 확정(요청 행의 결과) 뒤 75초(PC 상태 주기 60초 + 여유) 동안은, 상태 알림이 아직 옛 값을 주더라도 결과로 받은 값을 보인다.
   *   PC 는 요청 행을 「완료」로 바꾼 뒤에 상태를 따로 올리므로 그 사이에 읽으면 옛 값이 온다 → 「바꿨습니다」 직후 동그라미가 되돌아가 보이던 문제(1차 검토 중간 1).
   *   상태가 새 값을 따라오면 곧바로 풀고(그 뒤의 진짜 변경은 그대로 따른다), 75초가 지나도 옛 값이면 PC 의 값을 따른다.
   *   (O-0490) 고른 목소리에 딸린 값도 함께 지킨다 — 옛 상태에는 고른 번호만이 아니라 안내 한 줄(scope)·[듣기] 기다림(wait)도 옛 목소리 것이 실려 온다.
   *     번호만 지키면 카드는 「남자11 · 느림」인데 안내 줄은 빠른 목소리용 글로 되돌아가 보였다(1차 검토). PC 는 바꾸기 결과에 새 목록(scope·wait 포함)을 실어 준다 → 그 값을 든다.
   *     결과에 scope 가 없으면(옛 PC) 믿는 동안 안내 줄을 비운다(옛 목소리 글을 보이느니 안 보이는 편) · wait 는 결과에 있을 때만 지킨다. */
  var kvHold = null;                                  // { key, until, scope, wait(없으면 null) }
  var KV_HOLD_MS = 75000;
  /* [듣기]를 기다리는 시간: PC 가 알려 준 초(voice.wait)만큼 — 청한 때부터 잰다. 느린 목소리로 긴 글이면 몇 분이 걸려서 상한을 30분으로 둔다(예전 180초).
   *   PC 가 안 주면 0 = 예전 그대로 40번(약 30초). 값만 받아 두므로 PC 에서 바꿔도 앱을 다시 깔지 않는다. */
  var KV_WAIT_MAX_S = 1800;
  function kvListenWaitS() { try { var c = kvCurrent(), w = c && c.blk.wait; return w ? Math.max(30, w) : 0; } catch (e) { return 0; } }
  function kvText(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  /* 견본 주소: 이 앱의 서버 저장소 주소일 때만 받는다(다른 곳의 주소를 틀지 않는다). 받은 주소는 통째로 그대로 쓴다 — 서명 주소(?token=…&v=…)라 한 글자도 바꾸지 않는다. */
  function kvSampleUrl(u) {
    if (typeof u !== 'string' || !u || u.length > 2000) return '';
    var base = (window.OfficeBridge && OfficeBridge.CONFIG && OfficeBridge.CONFIG.url) || '';
    return (base && u.indexOf(base + '/storage/v1/object/') === 0) ? u : '';
  }
  function kvBlockOf(d) {                             // 받은 값을 그대로 믿지 않는다: 모양을 확인하고 길이를 묶는다(이름 12 · 설명 60 · 사유 40 · 안내 60자)
    var v = d && d.voice;
    if (!v || typeof v !== 'object' || v.v !== 1 || !Array.isArray(v.list)) return null;
    var list = [], seen = {};
    v.list.slice(0, KV_MAX_ROWS).forEach(function (r) {
      if (!r || typeof r.k !== 'string' || !/^[a-z0-9_]{1,24}$/.test(r.k) || seen[r.k]) return;
      seen[r.k] = 1;
      list.push({ k: r.k, name: kvText(r.name || r.k, 12), desc: kvText(r.desc, 60), ok: r.ok !== false, why: kvText(r.why, 40), sample: kvSampleUrl(r.sample),
        kind: (r.kind === 'fast' || r.kind === 'slow') ? r.kind : '', self: r.tag === 'self' });   // O-0490: kind = 빠름/느림(없으면 '' → 중립 모양) · tag 'self' = 본인 목소리(무대 화면이 쓴다)
        // O-0469: 설명은 PC 가 준 대로(PC 상한 30자 — 앱에서 또 자르지 않게 넉넉히) · 견본 주소
    });
    if (!list.length) return null;
    var chosen = (typeof v.chosen === 'string' && seen[v.chosen]) ? v.chosen : list[0].k;
    return { chosen: chosen, list: list, scope: kvText(v.scope, 60), limit: kvText(v.limit, 60), note: kvText(v.note, 60),
      say: kvText(v.sample_text, 40), ai: kvText(v.ai, 30),   // O-0490: 예시가 읽는 문장 · (PC 가 줄 때만) 「AI 음성」 표시 글
      fb: Math.max(0, Math.min(999, parseInt(v.fb, 10) || 0)), wait: Math.max(0, Math.min(KV_WAIT_MAX_S, parseInt(v.wait, 10) || 0)) };
  }
  function kvCacheGet() { try { return kvBlockOf({ voice: JSON.parse(localStorage.getItem(KV_CACHE_KEY) || 'null') }); } catch (e) { return null; } }
  function kvCacheSet(raw) { try { if (raw) localStorage.setItem(KV_CACHE_KEY, JSON.stringify(raw)); else localStorage.removeItem(KV_CACHE_KEY); } catch (e) {} }
  // 지금 그릴 목록: { blk, down } 또는 null(새 줄 없음). 상태를 한 번이라도 받았으면 그 값이 기준이고, 아직 못 받았으면 지난번에 받아 둔 것을 먼저 그린다.
  function kvCurrent() {
    if (!getSyncPass() || kStatMissing) return null;
    if (kStatData) {
      var b = kvBlockOf(kStatData);
      if (b && kvHold) {                              // 방금 바꾼 값 믿기(위 설명)
        if (Date.now() >= kvHold.until || !kvRow(b, kvHold.key)) kvHold = null;   // 시간이 지났다(상태가 따라온 것은 refreshKStat 이 받은 값으로 가린다)
        else {
          if (b.chosen !== kvHold.key) { b.chosen = kvHold.key; kStatData.voice.chosen = kvHold.key; }
          if (b.scope !== kvHold.scope) { b.scope = kvHold.scope; kStatData.voice.scope = kvHold.scope; }   // O-0490: 안내 한 줄도 고른 목소리의 것으로(위 설명)
          if (kvHold.wait != null && b.wait !== kvHold.wait) { b.wait = kvHold.wait; kStatData.voice.wait = kvHold.wait; }
        }
      }
      kvCacheSet(b ? kStatData.voice : null);         // 칸이 사라졌으면(기능 꺼짐·옛 PC) 받아 둔 것도 지운다
      return b ? { blk: b, down: kStatState === 'down' } : null;
    }
    var c = kvCacheGet();
    return c ? { blk: c, down: false } : null;
  }
  function kvRow(blk, k) { for (var i = 0; i < blk.list.length; i++) if (blk.list[i].k === k) return blk.list[i]; return null; }
  function kvPvStop() {
    kvPvSeq++;
    try { if (kvPvAudio) { kvPvAudio.pause(); kvPvAudio.removeAttribute('src'); } } catch (e) {}
    var was = kvPvKey; kvPvKey = '';
    return !!was;
  }
  /* 설정 화면이 열려 있을 때 견본을 미리 받아 둔다(줄마다 수십 KB · 한 번만) → 누르는 순간 바로 난다. 못 받아도 누를 때 주소로 다시 시도한다. */
  function kvPvWarm(blk) {
    if (KV_WARM !== 'all') { kvWarmGo(blk); return; }      // O-0490: 보일 때만 · 두 개씩(아래 「O-0490」 블록). 'all' 이면 아래 v9.10 그대로
    if (!window.fetch || !window.URL || !URL.createObjectURL) return;
    blk.list.forEach(function (r) {
      var u = r.sample; if (!u || kvPvBlob[u]) return;
      kvPvBlob[u] = 'x';
      fetch(u).then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.blob(); })
        .then(function (b) { kvPvBlob[u] = (b && b.size > 300 && /^audio\//.test(b.type || '')) ? URL.createObjectURL(b) : 'f'; })
        .catch(function () { kvPvBlob[u] = 'f'; });
    });
  }
  /* 줄을 눌렀다: 고르기 + 견본. 읽는 중인 줄을 다시 누르면 멈춘다(고른 값은 그대로 · 묻지 않는다). */
  function kvTap(key) {
    var cur = kvCurrent(), row = cur ? kvRow(cur.blk, key) : null; if (!row) return;
    if (kvPvKey === key) { kvPvStop(); renderKVoices(); return; }
    var st = kvPick(key);                              // 고르기는 예전 그대로(이미 고른 줄이면 아무 일도 없다)
    if (!row.sample) {                                 // 견본이 아직 없다 — 줄에 「견본 준비 중」이 적혀 있다. 아무 반응이 없어 보이지 않게, 고르기도 일어나지 않은 누름에는 한마디
      if (kvPvStop()) renderKVoices();
      if (st === 'same' && !kvStageOn()) toast(tw('이 목소리의 예시는 준비 중입니다.'), 2200);   // O-0490: 무대 화면에서는 케이 카드가 알린다
      return;
    }
    recSoundGuard(function () { kvPvPlay(key, row.sample); });   // v9.8: 회의 녹음 중에는 한 번 확인(고르기는 소리가 없어 그대로 된다)
  }
  function kvPvPlay(key, url) {
    if (window.KChar && KChar.voice.speaking()) KChar.voice.stop();
    kvPvStop();                                        // 앞 줄의 견본은 멈춘다(겹치지 않게)
    try { if (kaiAudio && !kaiAudio.paused) kaiAudio.pause(); } catch (e) {}
    if (kvPvBad === key) kvPvBad = '';
    var my = ++kvPvSeq;
    function end(fail) {
      if (my !== kvPvSeq) return;                      // 멈췄거나 다른 줄로 넘어간 뒤에 온 알림
      kvPvSeq++; kvPvKey = '';
      if (fail) { kvPvBad = key; if (!kvStageOn()) toast(tw('예시만 못\u00a0받았습니다. 고르기는 됩니다.'), 3000); }   // O-0490: 무대 화면에서는 안내 한 줄 자리에 적는다
      if (isOpen($('kWardrobeView'))) renderKVoices();
    }
    try {
      if (!kvPvAudio) { kvPvAudio = new Audio(); kvPvAudio.preload = 'auto'; }
      kvPvAudio.onended = function () { end(false); };
      kvPvAudio.onerror = function () { end(true); };
      var got = kvPvBlob[url];
      kvPvAudio.src = (typeof got === 'string' && got.indexOf('blob:') === 0) ? got : url; kvPvKey = key;
      var p = kvPvAudio.play();
      if (p && p.then) p.catch(function () { end(true); });
    } catch (e) { kvPvKey = key; end(true); return; }
    renderKVoices();
  }
  function kvDone(ok, why, res) {                     // ok: true=바뀜 · false=못 바꿈 · null=2분이 지나도 답이 없음
    var p = kvPending; if (!p) return;
    if (p.timer) clearTimeout(p.timer);
    kvPending = null;
    var cur = kvCurrent(), row = cur ? kvRow(cur.blk, p.key) : null, nm = row ? row.name : '';
    if (ok === true) {
      var nb = res && res.voice ? kvBlockOf({ voice: res.voice }) : null;
      if (kStatData) {                                // PC 가 결과에 실어 준 최신 목록으로 바꾼다(없으면 고른 값만 옮긴다)
        if (nb) kStatData.voice = res.voice;
        else if (kStatData.voice) kStatData.voice.chosen = p.key;
      } else if (nb) kvCacheSet(res.voice);
      var nbOk = !!nb && nb.chosen === p.key;          // 결과에 실린 목록이 방금 고른 목소리의 것일 때만 그 scope·wait 를 믿는다
      kvHold = { key: p.key, until: Date.now() + KV_HOLD_MS,   // 곧 읽을 상태 알림이 옛 값을 주더라도 이 값을 보인다
        scope: (nbOk && typeof res.voice.scope === 'string') ? nb.scope : '', wait: (nbOk && res.voice.wait != null) ? nb.wait : null };
      kvJust = p.key; setTimeout(function () { if (kvJust === p.key) kvJust = ''; }, 600);
      // O-0469: 「여자1(으)로」가 되지 않게 조사를 피한다. 「다음에 읽을 때부터 이 목소리」는 브리핑 전용 줄에서는 사실이 아니라 뺐다(어디서 나오는지는 그 줄 설명과 바로 아래 안내가 말한다)
      if ((!kvNext || kvNext === p.key) && !kvStageOn()) toast(tw('「' + nm + '」 목소리로 바꿨습니다.'), 2600);   // O-0490: 무대 화면에서는 「지금 목소리」 자리에 「바꿨습니다 ✓」
    } else if (ok === false) {
      var whyTx = why ? kvText(why, 40) : '다시 눌러\u00a0주십시오.';      // PC 가 사유를 주면 그 글(40자까지)
      toast(tw('바꾸지 못했습니다. ' + whyTx), 2800);
    } else {
      toast('아직 바뀌지 않았습니다. 잠시 뒤 설정을 다시 열어 확인해 주십시오.', 3200);
    }
    var nx = kvNext; kvNext = '';                     // O-0469: 바꾸는 중에 누른 줄이 있으면 이어서 그 줄로
    if (nx && ok !== null) { var c2 = kvCurrent(); if (c2 && kvRow(c2.blk, nx) && nx !== c2.blk.chosen) kvPick(nx); }
    if (isOpen($('kWardrobeView'))) renderKVoices();
    if (!kvPending) refreshKStat(true);               // 화면을 PC 의 실제 값과 다시 맞춘다
  }
  function kvPoll() {
    var p = kvPending; if (!p) return;
    var el = Date.now() - p.t0;
    if (el > 120000) { kvDone(null); return; }
    if (el > 8000 && !p.slow) {                       // 응답기는 한 번에 한 건 — 케이가 답을 쓰는 중이면 그 뒤에 바뀐다
      p.slow = true;
      p.note = kStatState === 'busy' ? '케이가 답을 쓰는 중이라, 끝나면 바뀝니다' : '바꾸는 중… 조금 더 걸리고 있습니다';
      if (isOpen($('kWardrobeView'))) renderKVoices();
    }
    OfficeBridge.poll(p.id, p.tok).then(function (res) {
      if (kvPending !== p) return;
      if (res && res.status && res.status !== 'pending' && res.status !== 'processing') {
        var vs = res.summary_json && res.summary_json.voice_set;
        if (vs && vs.ok === true) kvDone(true, '', vs); else kvDone(false, vs && vs.why);
      } else p.timer = setTimeout(kvPoll, 700);
    }).catch(function () { if (kvPending === p) p.timer = setTimeout(kvPoll, 1200); });
  }
  /* 돌려주는 값(O-0469 · kvTap 이 쓴다): 'sent' 청함 · 'next' 앞의 바꾸기 뒤에 이어서 · 'same' 이미 이 목소리 · 'busy'·'down'·'' 못 함 */
  function kvPick(key) {
    var cur = kvCurrent(); if (!cur) return '';
    var row = kvRow(cur.blk, key); if (!row) return '';
    if (kvPending) {
      if (!KV_PICK_FOLLOW) { toast('앞의 바꾸기가 끝난 뒤에 눌러 주십시오.'); return 'busy'; }
      kvNext = (key === kvPending.key) ? '' : key;    // 마지막에 누른 줄로 따라간다(바꾸는 중인 그 줄을 다시 누르면 이어서 바꿀 것을 지운다)
      renderKVoices(); return 'next';
    }
    if (key === cur.blk.chosen) return 'same';        // 이미 이 목소리
    if (cur.down) { toast(tw('PC가 꺼져 있습니다. 켜지면 눌러\u00a0주십시오.'), 2800); return 'down'; }
    if (!window.OfficeBridge || !OfficeBridge.requestVoiceSet) return '';
    var p = kvPending = { key: key, id: OfficeBridge.uuid(), tok: OfficeBridge.token(), t0: Date.now(), note: '바꾸는 중…', timer: null, slow: false };
    renderKVoices();
    OfficeBridge.requestVoiceSet(p.id, p.tok, key).then(function () { if (kvPending === p) kvPoll(); })
      .catch(function (e) { if (kvPending === p) kvDone(false, e && e.friendly ? e.friendly : ''); });
    return 'sent';
  }
  /* O-0469: 줄이 많아지면 이름 앞 낱말(「여자」「남자」…)로 묶어 작은 머리글을 단다 — PC 가 묶음 칸을 주지 않아도 된다.
   *   모든 줄이 「낱말+번호」 모양이고 낱말이 두 가지 이상일 때만(그 밖에는 머리글 없이 받은 순서 그대로). */
  function kvGroups(list) {
    var order = [], by = {}, ok = true;
    list.forEach(function (r) {
      var m = /^(.*?)[\s]*\d+$/.exec(r.name), g = m ? m[1].trim() : '';
      if (!g) ok = false;
      if (!by[g]) { by[g] = []; order.push(g); }
      by[g].push(r);
    });
    if (!ok || order.length < 2) return [{ name: '', rows: list }];
    return order.map(function (g) { return { name: g, rows: by[g] }; });
  }
  function renderKVoices() {
    var box = $('kwVoices'); if (!box || !window.KChar) return;
    if (KV_UI === 'stage') { kvStageRow(box); return; }   // O-0490: 「설정」에는 한 줄만 — 줄 목록(아래)은 KV_UI='list' 일 때 쓴다
    var V = KChar.voice, pref = KV_DEVICE ? V.pref() : '', vs = KV_DEVICE ? V.list() : [];   // O-0490: 기기 음성을 뺐으면 그 줄들을 그리지 않는다
    var act = KV_DEVICE ? V.active() : null;          // 고른 기기 음성이 지금 없으면 기본으로 표시
    var cur = kvCurrent(), hd = $('kwVoiceHd'), hs = $('kwVoiceSub');
    if (hd) hd.textContent = cur ? '케이 목소리' : '목소리';
    if (hs) hs.textContent = cur ? '모든 기기에 함께 적용' : (KV_DEVICE ? '무료 음성만 씁니다' : '');
    box.classList.toggle('kv', !!cur);
    box.classList.toggle('calm', !!(KChar.motionOn && !KChar.motionOn()));   // 「케이 얼굴 움직이기」를 끄셨으면 돌거나 튀지 않게(CSS .calm)
    if (cur) {
      var blk = cur.blk, out = [], phone = isNativeApp();   // 폰 앱이면 「이 폰」, PC판·브라우저면 「이 기기」
      var anySample = blk.list.some(function (r) { return !!r.sample; });
      var pendKey = kvNext || (kvPending ? kvPending.key : '');   // 동그라미가 도는 줄 = 마지막에 누른 줄
      if (anySample) out.push('<div class="kw-vnote kv-how">목소리를 누르면 그 목소리로 인사말을 들려 드리고, 그 목소리로 바꿉니다.</div>');
      kvGroups(blk.list).forEach(function (grp) {
        if (grp.name) out.push('<div class="kw-vgrp">' + esc(grp.name) + '</div>');
        grp.rows.forEach(function (r) {
          var on = r.k === blk.chosen, pend = pendKey === r.k, pv = kvPvKey === r.k;
          var sub = pend ? ((kvPending && kvPending.key === r.k) ? kvPending.note : '바꾸는 중…')
            : (r.ok ? r.desc : (on ? '지금은 쓸 수 없습니다 — ' + (r.why || '잠시 쉬는 중입니다') : (r.why || '지금은 쓸 수 없습니다')));
          // 견본 상태 한 줄: 없으면 「견본 준비 중」, 받아 오지 못했으면 사실대로(조용히 아무 소리도 안 나는 줄이 없게)
          var stl = kvPvBad === r.k ? '<small class="kv-st warn">예시 소리를 받아 오지 못했습니다. 잠시 뒤 다시 눌러 주십시오.</small>'
            : (!r.sample ? '<small class="kv-st">예시 준비 중</small>' : '');
          out.push('<div class="kw-voice kv-row' + (on ? ' on' : '') + (pend ? ' pend' : '') + (pv ? ' pv' : '') + (!pend && (cur.down || (!r.ok && !on)) ? ' dim' : '') + (kvJust === r.k ? ' just' : '') +   // 고르신 줄은 못 쓸 때도 흐리게 하지 않는다(사유 글이 읽혀야 한다) — PC 가 꺼졌을 때만 모두 흐리게
            '" role="button" tabindex="0" aria-pressed="' + (on ? 'true' : 'false') + '" data-kvoice="' + esc(r.k) + '"' +
            (pv ? ' aria-label="' + esc(r.name) + ' · 예시를 들려 드리는 중 · 누르면 멈춥니다"' : '') + '>' +
            '<span class="rd"></span><span class="tx"><b>' + esc(r.name) + '</b><small' + ((!r.ok && on && !pend) ? ' class="warn"' : '') + '>' + esc(sub) + '</small>' + stl + '</span>' +
            (r.sample ? '<span class="kv-ic" aria-hidden="true"><svg><use href="#' + (pv ? 'i-stop' : 'i-sound') + '"/></svg></span>' : '') +
            '</div>');
          // 고르신 줄 바로 아래: 그 목소리가 어디서 나오는지(PC 가 실제 설정대로 적어 보낸 한 줄) — 브리핑 전용 줄을 골랐을 때 [듣기]·대화는 다른 목소리라는 것이 그 자리에서 읽히게
          if (on && blk.scope) out.push('<div class="kw-vnote kv-here">' + esc(blk.scope) + '</div>');
        });
      });
      kvPvWarm(blk);
      if (cur.down) out.push('<div class="kw-vnote warn">PC가 꺼져 있어 지금은 바꿀 수 없습니다. PC가 켜지면 바꿀 수 있습니다.</div>');
      if (blk.limit || blk.note) out.push('<div class="kw-vnote">' + (blk.limit ? '<span>' + esc(blk.limit) + '</span>' : '') + (blk.note ? '<span>' + esc(blk.note) + '</span>' : '') + '</div>');
      // 기기 음성을 켜 둔 기기에서는 위 안내가 반만 맞다: [듣기]를 누르면 브리핑까지 그 음성으로 바로 읽는다(onListenBtn 의 기존 동작) → 사실 한 줄
      if (act) out.push('<div class="kw-vnote">' + (phone ? '「이 폰이 직접 읽기」를 켜 두셔서 이 폰의 [듣기]는 브리핑도 그 음성으로 읽습니다.' : '「이 기기가 직접 읽기」를 켜 두셔서 이 기기의 [듣기]는 브리핑도 그 음성으로 읽습니다.') + '</div>');
      if (blk.fb > 0) out.push('<div class="kw-vnote">오늘 다른 목소리로 대신 읽은 것 ' + blk.fb + '번</div>');
      if (vs.length) {                                 // 기기 음성이 있을 때만 보이는 따로 묶음(예전 저장값·동작 그대로)
        out.push('<div class="kw-vsub"><b>' + (phone ? '이 폰이 직접 읽기' : '이 기기가 직접 읽기') + '</b><small>글 채팅 [듣기]에서만 · 다시 누르면 꺼집니다</small></div>');
        vs.forEach(function (v) {
          var on = act && act.name === v.name;
          out.push('<div class="kw-voice' + (on ? ' on' : '') + '" role="button" tabindex="0" aria-pressed="' + (on ? 'true' : 'false') + '" data-voice="' + esc(v.name) + '">' +
            '<span class="rd"></span><span class="tx"><b>' + esc(v.name) + '</b><small>' + (on ? (phone ? '이 폰' : '이 기기') + '의 [듣기]는 이 음성으로 바로 읽습니다' :'이 기기 음성' + (V.isFemaleGuess(v) ? ' · 여성' : '') + ' · 바로 읽습니다') + '</small></span>' +
            '<button type="button" class="try" data-try="' + esc(v.name) + '">미리 듣기</button></div>');
        });
        if (pref && !act) out.push('<div class="kw-vnote">골라 두신 기기 음성(' + esc(pref) + ')을 찾지 못해 케이 목소리로 읽습니다.</div>');
      }
      box.innerHTML = out.join('');
      return;
    }
    // O-0469: 목록이 없을 때도 사실대로 — 연동 암호가 없으면 아래 한 줄이 말하고, 있으면 이 줄의 설명 자리에 적는다(줄을 더하지 않는다 → 「설정」 세 묶음이 한 화면에 들어오던 높이 그대로)
    // v9.10: 「불러오지 못했습니다」는 실제로 못 받아 왔을 때만. PC 가 목록 칸을 주지 않는 경우(스위치 꺼짐 · 옛 PC · 서버 함수 없음)는 고장이 아니므로 예전 글 그대로.
    //   가르는 법: 상태는 받았는데 voice 칸이 아예 없다 = PC 가 주지 않음 / voice 칸은 왔는데 쓸 수 없는 모양이다 · 읽기에 실패했다 = 못 받아 옴 / 아직 한 번도 못 읽었다 = 불러오는 중
    var noList = kvNoListText();                        // O-0490: 무대 방식의 한 줄도 같은 글을 쓴다(아래 「O-0490」 블록으로 옮김 — 글·가르는 법은 그대로)
    var rows = ['<button type="button" class="kw-voice' + (!act ? ' on' : '') + '" data-voice="">' +
      '<span class="rd"></span><span class="tx"><b>케이 기본 목소리</b><small>' + noList + '</small></span></button>'];
    vs.forEach(function (v) {
      var on = act && act.name === v.name;
      rows.push('<div class="kw-voice' + (on ? ' on' : '') + '" role="button" tabindex="0" data-voice="' + esc(v.name) + '">' +
        '<span class="rd"></span><span class="tx"><b>' + esc(v.name) + '</b><small>이 기기 음성' + (V.isFemaleGuess(v) ? ' · 여성' : '') + ' · 바로 읽습니다</small></span>' +
        '<button type="button" class="try" data-try="' + esc(v.name) + '">미리 듣기</button></div>');
    });
    if (!KV_DEVICE) { /* O-0490: 기기 음성을 뺐다 — 「내장 음성」 안내도 하지 않는다 */ }
    else if (!V.supported()) rows.push('<div class="kw-vnote">이 기기(앱)는 내장 음성을 지원하지 않아 케이 기본 목소리만 쓸 수 있습니다.</div>');
    else if (!vs.length) rows.push('<div class="kw-vnote">이 기기에 한국어 내장 음성이 없어 케이 기본 목소리만 쓸 수 있습니다.</div>');
    else if (pref && !act) rows.push('<div class="kw-vnote">골라 두신 기기 음성(' + esc(pref) + ')을 찾지 못해 기본 목소리로 읽습니다.</div>');
    if (!getSyncPass()) rows.push('<div class="kw-vnote">연동 암호가 없어 케이 목소리 설정을 PC에서 받아 오지 못했습니다.</div>');   // v9.7: 사실만(넣으면 받아 온다 · PC 에서 꺼 두었으면 그대로)
    box.innerHTML = rows.join('');
  }
  /* ==================== O-0490 케이 목소리 「케이 무대」 ====================
   * 꾸미기 「설정」의 케이 목소리 자리에는 한 줄(지금 목소리 ›)만 그리고, 누르면 무대 화면(js/k-voice-stage.js)이 열린다. 같은 일을 하는 길은 이 한 줄뿐이다.
   * 고르기 · 예시 소리 · 녹음 중 확인 · 연달아 누르기는 위의 예전 함수(kvTap · kvPick · kvPvPlay · recSoundGuard)를 그대로 쓴다 — 무대 화면은 그리기만 한다.
   * 무대 화면이 열려 있는 동안에도 꾸미기 화면은 그 밑에 열려 있다 → 「꾸미기가 열려 있으면 renderKVoices」로 걸어 둔 예전 갱신 길(PC 상태 30초 조회 · 바꾸기 결과 · 예시 끝남)이
   *   그대로 이 화면까지 온다(renderKVoices → kvStageRow → KVStage.paint). 다른 기기에서 목소리를 바꾸면 그 조회로 이 화면에도 반영된다. */
  function kvStageOn() { return KV_UI === 'stage' && !!window.KVStage && KVStage.isOpen(); }
  /* 목록이 없을 때 그 자리에 적는 글(v9.10 그대로): 「불러오지 못했습니다」는 실제로 못 받아 왔을 때만.
   *   상태는 받았는데 voice 칸이 아예 없다 = PC 가 주지 않음(스위치 꺼짐 · 옛 PC · 서버 함수 없음 · 연동 암호 없음) / 칸은 왔는데 쓸 수 없는 모양 · 읽기 실패 = 못 받아 옴 / 아직 한 번도 못 읽음 = 불러오는 중 */
  function kvNoListText() {
    var kvNone = !getSyncPass() || kStatMissing || (!!kStatData && (kStatData.voice === undefined || kStatData.voice === null));
    return kvNone ? 'PC에서 만들어 보냅니다' : ((kStatData || kStatErr) ? '목소리 목록을 불러오지 못했습니다' : '목소리 목록을 불러오는 중입니다');
  }
  /* 예시 소리 미리 받기(KV_WARM='open'): 목소리를 고르는 자리가 실제로 보일 때만, 두 개씩 차례로.
   *   v9.10 은 꾸미기를 여는 순간(옷만 갈아입으러 와도) 목록의 예시를 전부 한꺼번에 받았다(24개면 약 290KB · 24개 동시).
   *   받는 순서 = 지금 고른 목소리 → 같은 묶음(여자/남자) → 다른 묶음. 자리를 떠나면 새로 받기를 멈춘다(받던 것은 마저 받는다 · 다시 열면 남은 것부터).
   *   받아 둔 것은 kvPvBlob 에 남는다(앱을 켠 동안 주소마다 한 번). 아직 못 받은 번호를 누르면 예전처럼 그 주소로 바로 튼다. */
  var kvWarmQ = [], kvWarmBusy = 0, KV_WARM_AT_ONCE = 2;
  function kvGroupOf(name) { var m = /^(.*?)\s*\d+$/.exec(name || ''); return m ? m[1].trim() : ''; }
  function kvWarmWant() {
    if (KV_WARM !== 'open') return false;
    if (KV_UI === 'stage') return kvStageOn();
    return kwSetOpen();                                 // 목록 방식: 「설정」 탭이 보일 때
  }
  function kvWarmGo(blk) {
    if (!kvWarmWant() || !window.fetch || !window.URL || !URL.createObjectURL) return;
    var ch = kvRow(blk, blk.chosen), g = ch ? kvGroupOf(ch.name) : '', a = [], b = [], c = [];
    blk.list.forEach(function (r) {
      if (!r.sample || kvPvBlob[r.sample]) return;
      (r.k === blk.chosen ? a : (kvGroupOf(r.name) === g ? b : c)).push(r.sample);
    });
    kvWarmQ = a.concat(b, c);
    kvWarmPump();
  }
  function kvWarmPump() {
    while (kvWarmBusy < KV_WARM_AT_ONCE && kvWarmQ.length) {
      if (!kvWarmWant()) { kvWarmQ = []; return; }
      var u = kvWarmQ.shift();
      if (!kvPvBlob[u]) kvWarmOne(u);
    }
  }
  function kvWarmOne(u) {
    kvPvBlob[u] = 'x'; kvWarmBusy++;
    var done = function () { kvWarmBusy--; kvWarmPump(); };
    fetch(u).then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.blob(); })
      .then(function (b) { kvPvBlob[u] = (b && b.size > 300 && /^audio\//.test(b.type || '')) ? URL.createObjectURL(b) : 'f'; })
      .catch(function () { kvPvBlob[u] = 'f'; }).then(done, done);
  }
  /* 「설정」의 한 줄: 「여자1 [빠름] ›」 — 누르면 무대 화면. 목록이 없으면(연동 암호 없음 · PC 가 주지 않음 · 못 받아 옴 · 불러오는 중) 그 사실을 적고, 눌러도 열리지 않는다. */
  var kvRowHtml = null;
  function kvStageRow(box) {
    var cur = kvCurrent(), hd = $('kwVoiceHd'), hs = $('kwVoiceSub'), html;
    if (hd) hd.textContent = '케이 목소리';
    if (hs) hs.textContent = cur ? '모든 기기에 함께 적용' : '';
    box.classList.remove('kv');
    box.classList.toggle('calm', !!(KChar.motionOn && !KChar.motionOn()));
    if (cur) {
      var blk = cur.blk, row = kvRow(blk, blk.chosen) || blk.list[0];
      var pendKey = kvNext || (kvPending ? kvPending.key : ''), pendRow = pendKey ? kvRow(blk, pendKey) : null;   // 확정 전에는 이름을 옮기지 않는다(바뀌었다 되돌아오는 일이 없게)
      var bad = !row.ok && !pendRow;
      var sub = pendRow ? (pendRow.name + ' 목소리로 바꾸는 중…') : (bad ? '지금은 쓸 수 없습니다 — ' + (row.why || '잠시 쉬는 중입니다') : '누르면 ' + blk.list.length + '개 목소리에서 고릅니다');
      html = '<button type="button" class="card toggle kv-open' + (pendRow ? ' pend' : '') + '" data-kvopen aria-label="케이 목소리 고르기 — 지금 ' + esc(row.name) + '">' +
        '<span><b><span class="kv-open-nm">' + esc(row.name) + '</span>' + KVStage.spdHtml(row.kind) + (row.self ? KVStage.ownHtml(true) : '') + '</b>' +
        '<small' + (bad ? ' class="warn"' : '') + '>' + esc(sub) + '</small></span><svg class="chev" aria-hidden="true"><use href="#i-chev-r"/></svg></button>';
      kvPvWarm(blk);
    } else {
      html = '<div class="card toggle kv-open none"><span><b>케이 기본 목소리</b><small>' + kvNoListText() + '</small></span></div>' +
        (!getSyncPass() ? '<div class="kw-vnote">연동 암호가 없어 케이 목소리 설정을 PC에서 받아 오지 못했습니다.</div>' : '');
    }
    if (html !== kvRowHtml || !box.firstChild) { box.innerHTML = html; kvRowHtml = html; }   // 같은 모습이면 다시 그리지 않는다(누르는 중인 단추가 바뀌지 않게)
    try { KVStage.paint(); } catch (e) {}
  }
  function kvStageState() {                              // 무대 화면이 그릴 때 읽는 값(그 화면은 이 값만 보고 그린다)
    var pendKey = kvNext || (kvPending ? kvPending.key : '');
    return { cur: kvCurrent(), pendKey: pendKey, pendNote: (kvPending && kvPending.key === pendKey) ? kvPending.note : '', pvKey: kvPvKey, pvBad: kvPvBad, just: kvJust };
  }
  if (KV_UI === 'stage' && window.KVStage) {
    KVStage.init({
      state: kvStageState,
      tap: function (k) { kvTap(k); },                   // 고르기 + 예시(녹음 중이면 한 번 확인 — recSoundGuard · 고르기는 소리가 없어 그대로 된다)
      stop: function () { kvPvStop(); },                 // 화면을 떠날 때 예시 소리 멈춤
      opened: function () { try { refreshKStat(false); } catch (e) {} var c = kvCurrent(); if (c) kvPvWarm(c.blk); },
      closed: function () { kvWarmQ = []; try { renderKVoices(); } catch (e) {} }
    });
    if ($('kwVoices')) $('kwVoices').addEventListener('click', function (ev) {
      var o = (ev.target && ev.target.closest) ? ev.target.closest('[data-kvopen]') : null;
      if (o) KVStage.open();
    });
  } else if (KV_UI === 'stage') KV_UI = 'list';           // 무대 파일이 없으면(읽기 실패) 줄 목록으로 — 목소리를 고를 길이 사라지지 않게
  /* ==================== O-0557 케이 패션쇼 ====================
   * 꾸미기 「옷」 탭의 옷장 머리줄 [▶ 패션쇼](이 한 곳) → js/k-fashion-show.js 의 한 장. 그 화면은 그리기만 하고, 여기서 넘겨주는 것은 셋뿐이다:
   *   목록 = 옷장과 같은 목록 · 순서 · 묶음 이름(kwSorted — 옷이 늘거나 빠지면 쇼도 함께) · 지금 옷 · 「이 옷 입기」 = kwWear(옷장 칸을 누를 때와 같은 함수).
   * 무엇을 보일지(패션쇼 영상 → 인사 영상 → 서 있는 그림)와 받기는 KChar.show(k-character.js).
   *   KFS_UI   'on' = 단추가 보인다 · 'off' = 단추가 없다(v9.18 과 같은 화면 — 쇼 화면은 만들어지지도 않는다)
   *   KFS_SEG  한 벌 길이(초) — 패션쇼 영상(라2: 걸어 나와 → 한 바퀴 → 포즈)이 8초라 8 */
  if (kgalOn) {                                          // O-0987 옷 사진 보기 — 목록 · 지금 옷 · 「이 옷 입기」(kwWear 와 같은 길)만 넘겨준다. 그림 · 받기는 KChar.gallery
    KGallery.init({
      list: function () { return kwSorted(KChar.outfits()).list; },
      cur: function () { return KChar.outfit().id; },
      wear: function (id) { var r = kwWear(id, { quiet: true }); try { if (r === 'pending' && window.KWFollow && KWFollow.wait) KWFollow.wait(id); } catch (e) {} return r; },      // O-0987 수정: 화면을 닫아도 꾸미기 쪽에 같은 진행 · 실패 표시가 이어지게
      toast: function (m) { toast(m); }
    });
  }
  /* O-1050 케이 인사 전체보기: 같은 단추(kwShowBtn)로 옷 전부의 손 하트 인사 영상을 옷마다 한 편씩 옷장 순서대로 이어 본다. 옛 패션쇼(옛 몸 영상)는 KFS_UI 'off' 로 계속 숨긴다.
   *   KFS_REEL 'on' = 단추 「전체보기」가 보인다 · 'off' = v10.47 과 같은 화면(단추 없음) — 새 APK 로 바꿔야 한다
   *   KFS_REEL_FLASH 'on' = 옷이 바뀔 때 0.4초 번쩍(이때는 겹쳐 넘기기를 쓰지 않는다) · 'off'(기본) = 앞 영상이 끝나기 0.35초 전에 다음 영상을 틀며 겹쳐 서서히 바꾼다
   *   KFS_REEL_ASK_DATA 'on' = 와이파이가 아니면(또는 연결 종류를 알 수 없으면) 시작 전에 받을 데이터 양을 한 번 묻는다(이미 기기에 있으면 묻지 않는다) */
  var KFS_REEL = 'on', KFS_REEL_FLASH = 'off', KFS_REEL_ASK_DATA = 'on';
  var KFS_UI = 'off', KFS_SEG = 8;       // v9.48: 패션쇼 단추를 숨김('off') — 되살리려면 'on' 한 줄(쇼 화면 · 영상 · 그림 자산은 그대로 있다)
  var kfsReel = KFS_REEL === 'on' && !!window.KChar && !!KChar.greet;
  var kfsOn = (KFS_UI === 'on' || kfsReel) && !!window.KFShow && !!window.KChar && !!KChar.show;
  /* O-1065 「전체보기」: 열기 전에 서버 옷 목록을 맞춘다(새로 올라온 옷의 옷장 사진을 아직 못 받았으면 받는 동안 잠깐 기다린다 — 최대 8초, 0.7초가 넘으면 한 줄 안내).
   *   전체보기는 연 순간의 옷 목록으로 고정되기 때문에, 앱을 켠 직후 곧바로 열면 새 옷이 빠진 채(50벌) 열리던 것을 막는다. 못 받아도 가진 목록으로 연다.
   *   KFS_LIST_SYNC 'off' 이면 v10.50 그대로(곧바로 연다). */
  var KFS_LIST_SYNC = 'on';
  /* O-1210 KFS_STALE_TELL 'on' = 전체보기를 열 때 서버 영상 목록을 새로 받지 못했으면(오프라인 등) 「전에 받아 둔 영상」이라고 한 줄 알린다 · 'off' = v10.60 그대로(말없이 옛 영상) */
  var KFS_STALE_TELL = 'on';
  var kfsOpening = false;
  function kfsOpenFresh() {
    if (kfsOpening) return;
    var A = window.KChar && KChar.assets;
    if (KFS_LIST_SYNC !== 'on' || !A || !A.listReady) { KFShow.open(); return; }
    kfsOpening = true;
    var done = false, tTell = 0, tCap = 0;
    function go() {
      if (done) return; done = true; clearTimeout(tTell); clearTimeout(tCap); kfsOpening = false;
      try { if (KFS_STALE_TELL === 'on' && A.state && ['offline', 'badpass', 'noserver', 'bad'].indexOf(A.state()) >= 0) { toast('새 영상 목록을 받지 못해, 전에 받아 둔 영상으로 보여 드립니다.'); toastEl.classList.add('kfs-stale'); } } catch (e) {}     // O-1210: 목록을 못 받으면 옛 영상이 말없이 나오던 것
      try { KFShow.open(); } catch (e) {}
    }
    tTell = setTimeout(function () { if (!done) { try { toast('옷 목록을 확인하고 있습니다.'); } catch (e) {} } }, 700);
    tCap = setTimeout(go, 8000);
    try { Promise.resolve(A.listReady()).then(go, go); } catch (e) { go(); }
  }
  if (kfsOn) {
    KFShow.init({
      seg: KFS_SEG,
      list: function () { return kwSorted(KChar.outfits()).list; },
      cur: function () { return KChar.outfit().id; },
      plan: function (id) { return KChar.show.plan(id); },
      ensure: function (id, o) { return KChar.show.ensure(id, o); },
      wear: function (id) { kwWear(id); },
      greet: kfsReel ? function (id) { return KChar.greet.plan(id); } : null,                    // O-1050 인사 모드(없으면 옛 모드)
      ensureGreet: function (id, o) { return KChar.greet.ensure(id, o); },
      greetInfo: function (ids, o) { return KChar.greet.info(ids, o); },
      flash: KFS_REEL_FLASH === 'on', askData: KFS_REEL_ASK_DATA !== 'off',
      toast: function (m) { toast(m); },
      screen: function (on) { try { var kb = kbPlugin(); if (!kb || !kb.keepScreenOn) return; if (on || (!upWakeOn && !callWakeNative)) { var pr = kb.keepScreenOn({ on: !!on }); if (pr && pr.catch) pr.catch(function () {}); } } catch (e) {} }     // 재생 중에만 화면 꺼짐 방지(옛 APK 는 조용히 지나감)
    });
    if ($('kwShowBtn')) $('kwShowBtn').addEventListener('click', function () {
      try { if (kvPvStop()) renderKVoices(); } catch (e) {}       // 목소리 미리 듣기 · 전신 인사가 돌고 있으면 멈춘다(쇼는 소리가 없다)
      try { stopKFullBow(); } catch (e) {}
      kfsOpenFresh();
    });
  }
  if (window.KChar) {
    KChar.voice.onVoices(function () { if (isOpen($('kWardrobeView'))) renderKVoices(); });
    KChar.onChange(function () { if (isOpen($('kWardrobeView'))) renderKWardrobe(); if (kfsOn) KFShow.refresh(); });   // v9.19: 쇼 도중 옷이 바뀌면(다른 기기) 「입는 중」 · 「이 옷 입기」를 바로 맞춘다
  }
  /* ---- (O-0487) 케이 옷 기기 간 맞추기 — 폰에서 갈아입히면 PC판(같은 코드)과 다른 기기의 케이도 같은 옷, 반대 방향도 같게 ----
   * 서버 한 줄(k_outfit_state)에 「지금 입은 옷」을 두고 폰·PC판이 함께 쓴다. PC 워커는 거치지 않는다(PC 가 꺼져도 맞춰진다).
   *  · 올리기: 이 기기에서 **직접** 갈아입힌 때만(KChar.onWear 의 src='user'). 다른 기기 것을 받아 입은 것(src='remote')은 올리지 않는다
   *      → 받은 옷이 「내가 고른 것」으로 되올라가 두 기기가 서로 뒤집는 일이 없다. 연달아 누르면 0.8초 모아 마지막 것만.
   *      올릴 것은 기기에 적어 둔다(OF_UP_KEY = {id, at 고른 때}) → 실패·오프라인이면 다음 조회 때 다시.
   *      보낼 때는 「고른 뒤 지난 시간」만 보낸다(시계의 차이라 기기 시계가 틀려도 맞다). 서버가 「서버 지금 − 지난 시간」으로 고른 때를 정한다.
   *  · 받기: 앱 시작 · 화면이 보이는 동안 30초마다 · 앱/창 복귀 즉시(v7.7 조회 옆에서 get_k_outfit 한 번) · 꾸미기를 열 때 · 통화·인사가 끝난 때.
   *  · 반영: 서버 값의 고른 때(changed_at)가 이 기기가 마지막으로 반영한 것보다 **늦을 때만**(늦게 온 옛 답이 방금 고른 옷을 되돌리지 못한다).
   *      이 기기에 아직 못 올린 것이 있으면 받지 않고 먼저 올린다 → 서버가 가려서(accepted · reason) 돌려준 옷으로 맞춘다.
   *      갈아입히는 길은 KChar.setOutfit(id, 'remote') 하나 — 서버 옷을 아직 못 받았으면 기존 받기 흐름(받는 중 표시 → 다 받으면 입힘)을 그대로 탄다.
   *  · 받지 못하면 지금 옷 그대로. 다시 해 보는 것은 서버 값이 바뀌지 않는 한 3회까지(1분 간격) — 앱을 다시 켜면 처음부터.
   *  · 이 앱 판·서버 목록 어디에도 없는 옷이면 지금 옷 그대로 두고 넘어간다(이 기기 옷을 되올리지 않는다).
   *  · 음성 통화 · 시작 인사 · 전신 인사가 도는 중에는 미뤘다가 끝난 때 바로 한 번 조회해 맞춘다.
   *  · 처음(서버 값이 비어 있음): OUTFIT_SYNC_SEED 에 따라 — 'phone' 이면 폰 앱만 지금 옷을 올린다(PC판은 기다린다).
   *      서버에 값이 이미 있으면 폰도 서버 값을 따른다(어느 기기에서든 직접 고른 것이므로).
   *  · 서버에 함수가 없으면(SQL 미적용 · 되돌림 = 404) 10분 쉬었다 다시 물어본다. 그동안은 예전처럼 기기 저장만 — 올릴 것도 비운다(묵혀 두지 않는다).
   *  · 옛 앱(v9.10 이하)은 올리지도 받지도 않는다 → 그 기기만 예전처럼.
   * 스위치: OUTFIT_SYNC 'on' | 'off'(끄면 v9.10 과 같다 — 서버를 부르지 않고 안내 글도 예전 그대로)
   *         OUTFIT_SYNC_SEED 'phone' | 'any' | 'none'(처음 값을 누가 올리나)    OUTFIT_SYNC_NOTE 'line' | 'quiet'(들어올 때 한 줄 안내) */
  var OUTFIT_SYNC = 'on';
  var OUTFIT_SYNC_SEED = 'phone';
  var OUTFIT_SYNC_NOTE = 'line';
  var OF_UP_KEY = 'smart_k_outfit_up';        // 아직 서버에 못 올린 것 {id, at}
  var OF_SEEN_KEY = 'smart_k_outfit_srv';     // 마지막으로 반영한(또는 넘어간) 서버 값 {at: 서버가 준 changed_at 그대로, id}
  var OF_RETRY_MS = 10 * 60 * 1000;           // 서버에 함수가 없을 때 쉬는 시간(읽음 기준의 READ_RETRY_MS 와 같은 뜻)
  var OF_TRY_GAP_MS = 60000, OF_TRY_MAX = 3;  // 받지 못한 옷: 1분 간격으로 3회까지
  var OF_NOTE_GAP_MS = 60000;                 // 들어올 때 한 줄 안내는 60초에 한 번만
  var OF_UP_MAX_MS = 30 * 24 * 3600 * 1000;   // 30일 넘게 못 올린 것은 버린다(서버도 30일까지만 본다)
  var ofLive = false, ofReady = false, ofSrvNull = false, ofSeeded = false;
  var ofMissAt = 0, ofFailAt = 0, ofPulling = false, ofPullAt = 0, ofPushing = false, ofPushT = 0;
  var ofWant = null, ofGhost = null, ofNoteAt = 0, ofWatchT = 0, ofWatchN = 0;
  function ofLs(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function ofLsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function ofUp() { var u = ofLs(OF_UP_KEY); return (u && typeof u.id === 'string' && typeof u.at === 'number') ? u : null; }
  function ofSeen() { var x = ofLs(OF_SEEN_KEY); return (x && typeof x.at === 'string') ? x : null; }
  function ofCan() { return OUTFIT_SYNC === 'on' && !!(window.KChar && KChar.onWear && window.OfficeBridge && OfficeBridge.getKOutfit && OfficeBridge.setKOutfit); }
  function ofOn() { return ofCan() && !!getSyncPass() && !readWithin(ofMissAt, OF_RETRY_MS); }
  function ofSyncLive() { return ofCan() && ofLive && !!getSyncPass(); }      // 지금 실제로 맞춰지고 있는가(안내 글이 이것을 본다)
  // 서버 시각 문자열을 깎지 않고 견준다: 초 아래 여섯 자리(마이크로초)까지. Date 는 밀리초까지만 알아서 나머지는 글자에서 읽는다.
  function ofTs(str) {
    var ms = (typeof str === 'string') ? Date.parse(str) : NaN; if (isNaN(ms)) return { ok: false, sec: 0, us: 0 };
    var m = /\.(\d+)/.exec(str), f = ((m ? m[1] : '') + '000000').slice(0, 6);
    return { ok: true, sec: Math.floor(ms / 1000), us: parseInt(f, 10) || 0 };
  }
  function ofCmp(a, b) { var x = ofTs(a), y = ofTs(b); return x.sec !== y.sec ? (x.sec > y.sec ? 1 : -1) : (x.us === y.us ? 0 : (x.us > y.us ? 1 : -1)); }
  function ofSetLive(v) { v = !!v; if (ofLive === v) return; ofLive = v; try { paintKwSyncNote(); } catch (e) {} }
  // 꾸미기 「옷」 탭 아래 안내 글 — 실제로 맞춰지고 있을 때만 한 마디를 붙인다(목소리 줄의 「모든 기기에 함께 적용」과 같은 말). 아니면 v9.10 글 그대로.
  function paintKwSyncNote() {
    var n = $('kwSyncNote'); if (!n) return;
    var t = ofSyncLive() ? tw('바꾸면 채팅·홈·프로필의 케이 사진도 함께 바뀝니다. 모든 기기에 함께 적용됩니다.') : '바꾸면 채팅·홈·프로필의 케이 사진도 함께 바뀝니다.';
    if (n.textContent !== t) n.textContent = t;
  }
  function ofStopWatch() { if (ofWatchT) { clearInterval(ofWatchT); ofWatchT = 0; } }
  function ofResolve(w) { ofLsSet(OF_SEEN_KEY, { at: w.at, id: w.id }); if (ofWant === w) ofWant = null; if (!ofWant) ofStopWatch(); }
  function ofMissed() {                               // 서버에 함수가 없다 → 예전 방식. 올릴 것 · 기다리던 것을 비운다
    ofMissAt = Date.now(); ofLsSet(OF_UP_KEY, null); ofWant = null; ofGhost = null; ofStopWatch();
    try { if (KChar.assets && KChar.assets.dropWant) KChar.assets.dropWant('remote'); } catch (e) {}
    ofSetLive(false);
  }
  function ofBusy() {                                 // 케이가 바뀌면 끊기는 때: 음성 통화 · 시작 인사 · 꾸미기 전신 인사
    try { if (convoOn) return true; } catch (e) {}
    try { if (window.KCall && KCall.active && KCall.active()) return true; } catch (e) {}
    try { if (window.KIntro && KIntro.active && KIntro.active()) return true; } catch (e) {}
    try { var fb = $('kwFull'); if (fb && fb.classList.contains('bowing') && isOpen($('kWardrobeView'))) return true; } catch (e) {}
    return false;
  }
  function ofWatch() {                                // 끝나기를 1초마다 본다(최대 30분) → 끝난 때 바로 한 번 조회
    if (ofWatchT) return;
    ofWatchN = 0;
    ofWatchT = setInterval(function () {
      if (!ofWant || ++ofWatchN > 1800) { ofStopWatch(); return; }
      if (ofBusy()) return;
      ofStopWatch();
      ofPullAt = 0;
      if (!ofPull()) ofTry();                         // 조회를 못 하는 때(쉬는 중 등)는 알고 있는 값으로
    }, 1000);
  }
  function ofPull() {
    if (!ofOn()) return false;
    if (ofPulling && readWithin(ofPullAt, 20000)) return true;
    if (!ofPulling && readWithin(ofPullAt, 2000)) return true;     // 복귀 · 화면 열기가 겹쳐도 한 번만
    ofPulling = true; ofPullAt = Date.now();
    OfficeBridge.getKOutfit(getSyncPass()).then(function (d) {
      ofPulling = false;
      if (!d || !('outfit' in d)) { ofTry(); return; }             // 답의 모양이 다르다(칸이 없다) → 이번에는 넘어간다. null(아직 아무도 안 올림)과는 다르다
      ofSetLive(true);
      ofTake(d.outfit);
      try { aoAfterPull(d); } catch (e) {}                         // (O-0616) 자동 바꾸기 스위치 값 · 직접 고른 때를 받아 두고, 시작 직후라면 오늘 옷을 맞춘다
      if (ofUp()) ofPushSoon(0);                                   // 올리지 못하고 남은 것이 있으면 이어서
    }).catch(function (e) {
      ofPulling = false;
      if (e && e.notready) ofMissed(); else ofTry();               // 끊김 · 서버 오류 · 암호 문제 → 알고 있는 값으로 이어 간다(다음 조회 때 다시 묻는다)
    });
    return true;
  }
  function ofTake(o) {                                // 서버가 알려 준 「지금 입은 옷」(아직 없으면 null)
    ofSrvNull = (o === null || o === undefined);
    if (ofSrvNull) { ofSeed(); return; }
    if (typeof o !== 'object' || typeof o.id !== 'string' || !/^[a-z0-9_]{1,48}$/i.test(o.id) || !ofTs(o.changed_at).ok) return;
    if (ofUp()) return;                               // 아직 못 올린 것이 있다 → 먼저 올리고, 서버가 가려 준 것을 받는다
    if (/^today:/.test(String(o.via || '')) && window.KOutfitAuto && KOutfitAuto.mode() !== 'server') return;   // (O-1087) 스위치가 date·off 면 PC가 정한 오늘의 옷 줄은 따르지 않는다(날짜 규칙·무작위가 정한다)
    var seen = ofSeen();
    if (seen && ofCmp(o.changed_at, seen.at) <= 0) return;         // 이미 반영한 값이거나, 늦게 도착한 옛 답
    if (!ofWant || ofWant.at !== o.changed_at || ofWant.id !== o.id) ofWant = { id: o.id, at: o.changed_at, tries: 0, last: 0, told: false, via: String(o.via || '') };
    ofTry();
  }
  function ofHas(id) { var o = null; try { KChar.outfits().forEach(function (x) { if (x.id === id) o = x; }); } catch (e) {} return o; }
  function ofTry() {
    var w = ofWant; if (!w || !ofReady || !ofCan() || ofUp()) return;
    var K = window.KChar, A = K.assets || {};
    if (K.outfit().id === w.id) { try { if (A.dropWant) A.dropWant('remote'); } catch (e) {} ofResolve(w); return; }   // 이미 그 옷
    var uw = A.wantInfo ? A.wantInfo() : null;
    if (uw && uw.src === 'user' && readWithin(uw.at, 60000)) return;   // 방금 이 기기에서 누른 서버 옷을 받는 중 → 그것이 입혀져 올라가면 서버가 가려 준다
    if (ofBusy()) { ofWatch(); return; }
    var o = ofHas(w.id);
    if (o && !o.pending) {                            // 이 기기에 있는 옷 → 바로
      try { ofGhost = (isOpen($('kWardrobeView')) && window.KMotion && KMotion.snap) ? KMotion.snap($('kwHero')) : null; } catch (e) { ofGhost = null; }
      if (K.setOutfit(w.id, 'remote') !== true) ofGhost = null;    // 갈아입으면 ofWear('remote') 가 마무리한다
      return;
    }
    if (w.tries >= OF_TRY_MAX || readWithin(w.last, OF_TRY_GAP_MS)) return;
    w.tries++; w.last = Date.now();
    if (o) {                                          // 서버 옷 · 아직 못 받음 → 기존 받기 흐름(다 받으면 KChar 가 스스로 입힌다)
      if (K.setOutfit(w.id, 'remote') === 'pending') ofWaitMark(w, true);
      return;
    }
    // 옷장 목록에 안 보이는 옷 → 서버 목록을 새로 보고 옷장 사진을 받는다(꾸미기를 열 때와 같은 길)
    var p = null; try { p = A.refresh ? A.refresh() : null; } catch (e) {}
    Promise.resolve(p).then(function () { return A.ensureThumbs ? A.ensureThumbs() : false; }).then(function () {
      if (ofWant !== w) return;
      if (ofHas(w.id)) { w.tries--; w.last = 0; ofTry(); return; }
      // 방금 새로 본 서버 목록에도, 이 앱에도 없는 옷(옛 판 · 빠진 옷) → 지금 옷 그대로 넘어간다
      if (A.state && A.state() === 'ok' && A.knows && !A.knows(w.id)) ofResolve(w);
    }, function () {});
  }
  function ofWaitMark(w, say) {                       // 받는 중 표시(꾸미기를 열어 두신 때만 — v9.10 붙은 판의 「받는 중…」과 같은 것)
    try {
      if (!isOpen($('kWardrobeView'))) return;
      if (window.KWFollow && KWFollow.wait) KWFollow.wait(w.id);
      if (say && !w.told) { w.told = true; toast(tw('다른 기기에서 고르신 옷을 받고 있습니다.'), 2600); }
    } catch (e) {}
  }
  function ofWardrobeOpened() {
    if (!ofCan()) return;
    ofPull();
    var uw = (ofWant && KChar.assets && KChar.assets.wantInfo) ? KChar.assets.wantInfo() : null;
    if (uw && uw.src === 'remote' && uw.id === ofWant.id) ofWaitMark(ofWant, false);
  }
  function ofArrive(via) {                            // 다른 기기에서 고른 옷으로 갈아입었다(O-1087: via 가 today: 이면 PC가 정한 오늘의 옷) → 보고 계신 화면이 홈 · 꾸미기일 때만 반짝임 + 한 줄
    var g = ofGhost; ofGhost = null;
    var inW = isOpen($('kWardrobeView')), inH = isOpen(homeView);
    if (document.hidden || !(inW || inH)) return;     // 채팅 · 건강 · 녹음 등 다른 화면에서는 조용히 바뀐다
    try { if (inW && window.KMotion && KMotion.outfitSwap) KMotion.outfitSwap($('kwHero'), g); } catch (e) {}
    try {                                             // 홈: 꾸미기에서 새 옷으로 돌아왔을 때와 같은 반짝임 한 번(움직임을 쉬는 때는 없음)
      var hh = (!inW && inH && window.KMotion && KMotion.shine && KMotion.sparkle && !(KMotion.calm && KMotion.calm()) && !HOME_BAR_ON) ? $('kHero') : null;
      if (hh) { KMotion.shine(hh, hh.querySelector('.kh-side')); KMotion.sparkle(hh, KMotion.cnt ? KMotion.cnt(10) : 10); }
    } catch (e) {}
    if (OUTFIT_SYNC_NOTE !== 'line' || readWithin(ofNoteAt, OF_NOTE_GAP_MS)) return;
    ofNoteAt = Date.now();
    var nm = KChar.outfit().name;
    if (/^today:/.test(String(via || '')) && /[가-힣]/.test(nm)) { var wt = aoWhyText(String(via).slice(6)); toast(tw('오늘의 옷 ' + nm + josaRo(nm) + ' 갈아입었습니다' + (wt ? ' (' + wt + ').' : '.')), 3200, true); return; }
    toast(tw('다른 기기에서 고르신 ' + nm + josaRo(nm) + ' 갈아입었습니다.'), 3200, true);
  }
  function ofWear(id, src, at) {                      // KChar 가 실제로 갈아입혔을 때
    if (!ofCan()) return;
    if (src === 'remote' && aoNow && aoNow.id === id) return;   // (O-0616) 새벽 4시 자동 바꾸기로 입은 것 — 다른 기기에서 고른 옷이 아니다(안내·올리기 없음, aoWear 가 마무리)
    if (src === 'remote') {
      var w = ofWant, wv = (w && w.id === id) ? w.via : ''; if (w && w.id === id) ofResolve(w);
      ofArrive(wv);
      return;
    }
    ofWant = null; ofGhost = null; ofStopWatch();     // 이 기기에서 직접 고름 = 가장 나중 → 기다리던 것은 접는다
    if (!getSyncPass() || readWithin(ofMissAt, OF_RETRY_MS)) return;
    ofLsSet(OF_UP_KEY, { id: id, at: (typeof at === 'number' && at > 0) ? at : Date.now() });
    ofPushSoon(800, true);
  }
  function ofPushSoon(ms, reset) {
    if (reset && ofPushT) { clearTimeout(ofPushT); ofPushT = 0; }
    if (ofPushT || !ofUp() || !ofOn()) return;
    ofPushT = setTimeout(function () { ofPushT = 0; ofPush(); }, ms || 0);
  }
  function ofPush() {
    var up = ofUp(); if (!up || ofPushing || !ofOn()) return;
    if (!ofLive) { ofPull(); return; }                // 서버가 받아 주는지 아직 모른다 → 먼저 물어본다(답이 오면 이어서 올린다)
    if (readWithin(ofFailAt, 20000)) return;          // 방금 실패했으면 20초 쉼(다음 조회 때 다시)
    var age = Date.now() - up.at; if (!(age >= 0)) age = 0;        // 기기 시계가 뒤로 맞춰졌으면 「방금」으로
    if (age > OF_UP_MAX_MS) { ofLsSet(OF_UP_KEY, null); return; }
    ofPushing = true;
    OfficeBridge.setKOutfit(up.id, getSyncPass(), readNative() ? 'phone' : 'pc', Math.round(age)).then(function (d) {
      ofPushing = false;
      var now = ofUp(), same = !!(now && now.id === up.id && now.at === up.at);
      if (same) ofLsSet(OF_UP_KEY, null);
      if (!same) { ofPushSoon(0); return; }           // 그사이 또 바꾸셨다 → 그것을 이어서 올린다
      if (!d || !('outfit' in d)) return;
      var o = d.outfit, okO = !!(o && typeof o === 'object' && typeof o.id === 'string' && ofTs(o.changed_at).ok);
      if (d.accepted === true) { if (okO) ofLsSet(OF_SEEN_KEY, { at: o.changed_at, id: o.id }); return; }
      if (d.reason === 'bad_key') {                   // 서버가 이 옷 열쇠를 받지 않는다 → 이 기기 옷은 그대로 둔다(서버 옷으로 되돌리지 않는다)
        if (okO) ofLsSet(OF_SEEN_KEY, { at: o.changed_at, id: o.id });
        return;
      }
      ofTake(o);                                      // 'older' = 다른 기기가 더 나중에 고름 → 그 옷으로
    }).catch(function (e) {
      ofPushing = false;
      if (e && e.notready) ofMissed(); else ofFailAt = Date.now();   // 끊김 · 암호 문제 등 → 올릴 것은 그대로 두고 나중에 다시
    });
  }
  function ofSeed() {                                 // 서버에 아직 값이 없다 → 정해 둔 기기만 지금 옷을 올린다
    if (ofSeeded || !ofReady || ofUp()) return;
    if (OUTFIT_SYNC_SEED !== 'any' && !(OUTFIT_SYNC_SEED === 'phone' && readNative())) return;
    var id = ''; try { id = KChar.outfit().id; } catch (e) {}
    try {                                             // 골라 둔 옷이 서버 옷이라 아직 못 받아 기본 옷으로 보이는 중이면, 골라 둔 쪽을 올린다
      var sv = localStorage.getItem('smart_k_outfit') || '';
      if (sv && /^[a-z0-9_]{1,48}$/i.test(sv) && KChar.assets && KChar.assets.knows && KChar.assets.knows(sv)) id = sv;
    } catch (e) {}
    if (!id) return;
    ofSeeded = true;
    ofLsSet(OF_UP_KEY, { id: id, at: Date.now() });
    ofPushSoon(0);
  }
  function ofGo() { ofReady = true; if (ofSrvNull) ofSeed(); ofTry(); try { aoStart(); } catch (e) {} }   // 옷장(받아 둔 서버 옷 포함)을 다 읽은 뒤부터 반영한다
  if (ofCan()) {
    KChar.onWear(ofWear);
    try { (KChar.assetsReady || KChar.ready).then(ofGo, ofGo); } catch (e) { ofGo(); }
  }
  /* ==================== O-0616 케이 옷 매일 자동 바꾸기 ====================
   * 꾸미기 「옷」 탭의 스위치 한 줄(kwAutoRow). 켜면 한국시간 새벽 4시마다 어제와 다른 옷(20벌 한 바퀴, 겹침 없음 — js/k-outfit-auto.js)으로 갈아입는다.
   *  · 스위치 값은 **서버에 하나**(k_outfit_state 의 'auto' 줄 — get_k_outfit 답의 auto·auto_at, 쓰기 set_k_auto). 폰·PC판 어디서 켜고 꺼도 모든 연동 기기에 같이 적용된다.
   *    기기에는 사본만(smart_k_auto_outfit · smart_k_auto_since) — 시작 인사 전 준비(KOutfitAuto.early)가 서버를 기다리지 않고 읽으려고.
   *    켜는 것은 연동 암호가 있는 기기에서, 서버가 받아 준 뒤에만(실패하면 켜지지 않고 안내). 켠 날은 그대로, 다음 날 새벽 4시부터 바뀐다.
   *  · 오늘 옷은 각 기기가 같은 계산으로 스스로 정한다(서버 계산 아님). 서버에 올리지 않는다 = 다른 기기의 「직접 고른 옷」을 덮어쓰지 않는다.
   *  · 직접 고른 옷은 그날(다음 새벽 4시까지)만 유지: 이 기기에서 고른 때(smart_k_user_pick_at) 또는 서버의 마지막 직접 선택(k_outfit_state 'k')이 오늘 4시 이후면 자동은 건너뛴다.
   *  · 앱을 열 때: 서버 답(스위치·직접 고른 때)을 먼저 받고(6초까지만 기다림), 시작 인사가 도는 동안·통화 중에는 미뤘다가 끝나면 갈아입는다.
   *    이 기기가 입어 본 옷이면 시작 인사 전에 이미 맞춰 둔다(KOutfitAuto.early). 아직 못 받은 옷은 받아만 두고 **다음 실행부터** 입는다(시작을 늦추지 않는다).
   *  · 열려 있던 앱은 새벽 4시가 지나도 그 자리에서 바꾸지 않는다 — 화면이 다시 보일 때·앱에 돌아올 때 한 번 확인한다.
   *  · 「움직임 줄이기」·케이 움직임 끔: 효과 없이(KMotion 이 스스로 쉼) 바뀌고 안내 한 줄만. 안내는 한국어 옷 이름이 있을 때만 이름을 넣는다.
   * 스위치: OUTFIT_AUTO 'on' | 'off'(끄면 줄이 안 보이고 아무것도 하지 않는다 = v9.36 과 같다) */
  var OUTFIT_AUTO = 'on';
  var aoWhy = '';
  var aoNow = null, aoSrv = null, aoPending = true, aoGot = false, aoSetting = false, aoWatchT = 0, aoWatchN = 0, aoFetchDay = 0;
  function aoUse() { return OUTFIT_AUTO === 'on' && !!window.KOutfitAuto && !!window.KChar; }
  function aoRaw(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function aoRawSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, String(v)); } catch (e) {} }
  function aoMirrorOn() { return aoRaw(KOutfitAuto.K.ON) === '1'; }
  function aoSetMirror(on, atMs) {
    aoRawSet(KOutfitAuto.K.ON, on ? '1' : '0');
    if (on && typeof atMs === 'number' && !isNaN(atMs)) aoRawSet(KOutfitAuto.K.SINCE, KOutfitAuto.dayNum(atMs));
  }
  /* ---- O-1087 오늘의 옷: 서버 줄이 PC가 오늘 정한 것(via today:<이유코드>, 오늘 새벽 4시 이후)이면 그 옷을 따른다 ----
   *  스위치 OUTFIT_TODAY(k-outfit-auto.js 안): 'server' = 서버 줄을 따르고 없으면 날짜 규칙(요일·공휴일·성탄) / 'date' = 서버 줄을 안 따르고 날짜 규칙만 / 'off' = v10.52 무작위 한 바퀴(서버 줄도 안 따름). */
  function aoNoteToday(d, srv) {
    var A = window.KOutfitAuto; if (!A || !A.K.SRV) return;
    var dn = A.dayNum(Date.now());
    if (!srv) return;
    if (srv.today && A.mode() === 'server') {
      var agoNow = srv.ago + (Date.now() - srv.at);
      if (agoNow <= Date.now() - A.dayStart(dn)) aoRawSet(A.K.SRV, JSON.stringify({ d: dn, id: srv.id, why: srv.via.slice(6) }));   // 오늘 04시 이후에 PC가 쓴 줄
    } else {
      try { var cur = JSON.parse(aoRaw(A.K.SRV) || 'null'); if (cur && cur.d === dn) aoRawSet(A.K.SRV, null); } catch (e) { aoRawSet(A.K.SRV, null); }   // 그 뒤에 직접 고르셨다 → 사본을 지운다
    }
  }
  function aoWhyText(why) { try { return (window.KOutfitAuto && why) ? KOutfitAuto.reasonText(why) : ''; } catch (e) { return ''; } }
  function aoPickedToday(d) {
    var A = KOutfitAuto, st = A.dayStart(d), pick = parseInt(aoRaw(A.K.PICK) || '0', 10) || 0;
    if (pick >= st) return true;
    if (aoSrv && !aoSrv.today) { var ago = aoSrv.ago + (Date.now() - aoSrv.at); if (ago <= Date.now() - st) return true; }   // 서버 기준: 마지막 직접 선택이 오늘 4시 뒤인가(두 시각의 차이라 기기 시계와 무관). O-1087: PC가 정한 「오늘의 옷」(via today:) 줄은 직접 고른 것이 아니다
    return false;
  }
  function paintKwAuto() {
    var row = $('kwAutoRow'); if (!row) return;
    var show = aoUse() && ofCan();
    row.style.display = show ? '' : 'none';
    if (!show) return;
    var ck = $('kwAutoOutfit'), sub = $('kwAutoSub'), nop = !getSyncPass(), on = aoMirrorOn() && !nop;
    if (ck && !aoSetting) ck.checked = on;
    if (sub) {
      var t = nop ? '연동 암호를 넣은 기기에서만 켤 수 있습니다' : (on ? '오늘 직접 고르신 옷은 내일 새벽 4시까지 유지됩니다. 모든 기기에 함께 적용됩니다' : '새벽 4시마다 오늘의 옷을 입습니다(일정·날씨는 PC가 알려 줄 때만 반영, 아니면 요일 기준). 모든 기기에 함께 적용됩니다');
      if (sub.textContent !== t) sub.textContent = t;
    }
  }
  function aoAfterPull(d) {                           // 서버 답 d = {outfit, server_now, auto, auto_at}
    if (!aoUse()) return;
    var o = d.outfit, sn = ofTs(d.server_now);
    aoSrv = null; aoGot = true;
    if (o && typeof o === 'object' && ofTs(o.changed_at).ok && sn.ok) aoSrv = { ago: Date.parse(d.server_now) - Date.parse(o.changed_at), at: Date.now(), id: o.id, via: String(o.via || ''), today: /^today:/.test(String(o.via || '')) };
    try { aoNoteToday(d, aoSrv); } catch (e) {}                    // (O-1087) PC가 정한 오늘의 옷이면 이 기기에 사본으로 적어 둔다(시작 인사 전 준비가 서버를 기다리지 않게)
    if (!aoSetting) {
      if (d.auto === true) aoSetMirror(true, Date.parse(d.auto_at));
      else aoSetMirror(false);                         // 'auto' 칸이 없거나 false → 꺼짐(서버 SQL 이 없거나 되돌려졌을 때도 멈춘다)
    }
    try { paintKwAuto(); } catch (e) {}
    if (aoPending && ofReady) { aoPending = false; aoRun(); }
  }
  function aoStart() {                                // 옷장을 다 읽은 직후(앱 시작)
    if (!aoUse()) return;
    if (!ofOn() || aoGot) { aoPending = false; aoRun(); return; }
    ofPull();                                         // 답이 오면 aoAfterPull 이 이어서 한다
    setTimeout(function () { if (aoPending) { aoPending = false; aoRun(); } }, 6000);   // 6초 안에 못 받으면 기기 사본으로(시작을 막지 않는다)
  }
  function aoCheckNewDay() {                          // 화면이 다시 보일 때 · 앱에 돌아올 때 — 날이 바뀌었으면 한 번 확인
    if (!aoUse() || !ofReady) return;
    var d = KOutfitAuto.dayNum(Date.now());
    if (aoRaw(KOutfitAuto.K.DAY) === String(d) || aoFetchDay === d) return;
    aoFetchDay = d;
    aoPending = true;
    if (!ofPull()) { aoPending = false; aoRun(); }
  }
  function aoWatch() {                                // 인사·통화·받는 중인 옷이 끝나기를 1초마다(최대 60초) 본 뒤 한 번 더
    if (aoWatchT) return;
    aoWatchN = 0;
    aoWatchT = setInterval(function () {
      if (++aoWatchN > 60) { clearInterval(aoWatchT); aoWatchT = 0; return; }
      if (ofBusy() || ofWant) return;
      clearInterval(aoWatchT); aoWatchT = 0;
      aoRun();
    }, 1000);
  }
  function aoRun() {
    if (!aoUse() || !ofReady || !ofCan()) return;
    var A = KOutfitAuto, K = KChar, d = A.dayNum(Date.now());
    if (!aoMirrorOn() || !A.onFor(d)) return;
    if (aoRaw(A.K.DAY) === String(d)) return;
    if (aoPickedToday(d)) { aoRawSet(A.K.DAY, d); return; }        // 오늘 직접 고르셨다 → 그대로(다음 새벽 4시에 다시)
    var tgt = A.target(d), tg = tgt.id;                             // O-1087: 서버의 오늘의 옷 → 없으면 날짜 규칙 → (스위치 off 면) 무작위 한 바퀴
    aoWhy = tgt.why || '';
    if (K.outfit().id === tg) { aoFinish(tg, null, d); return; }
    if (ofBusy() || ofWant) { aoWatch(); return; }
    var o = ofHas(tg);
    if (o && !o.pending) {
      var ghost = null;
      try { ghost = (isOpen($('kWardrobeView')) && window.KMotion && KMotion.snap) ? KMotion.snap($('kwHero')) : null; } catch (e) { ghost = null; }
      aoNow = { id: tg, ghost: ghost, d: d };
      if (K.setOutfit(tg, 'remote') !== true) aoNow = null;       // 갈아입으면 aoWear 가 마무리한다
      return;
    }
    // 이 기기가 아직 못 받은 옷 → 받아만 둔다(데이터 절약 설정은 받기 쪽이 지킨다). 입는 것은 다음 실행부터.
    try {
      var A2 = K.assets || {};
      Promise.resolve(A2.ensureThumbs ? A2.ensureThumbs() : false).then(function () { return A2.ensureOutfit ? A2.ensureOutfit(tg) : false; }).catch(function () {});
    } catch (e) {}
  }
  function aoFinish(id, ghost, d) {                   // 오늘 옷으로 맞춰졌다(갈아입었거나 이미 그 옷)
    var A = KOutfitAuto, ev = null;
    aoRawSet(A.K.DAY, d);
    try { ev = JSON.parse(aoRaw(A.K.EARLY) || 'null'); } catch (e) { ev = null; }
    aoRawSet(A.K.EARLY, null);
    var early = !!(ev && ev.id === id && ev.d === d);              // 시작 인사 전에 미리 맞춰 둔 경우 — 효과 없이 안내만
    if (!early && !ghost) return;                                   // 이미 그 옷을 입고 있던 경우는 조용히
    var inW = isOpen($('kWardrobeView')), inH = isOpen(homeView);
    if (!early && !document.hidden) {
      try { if (inW && window.KMotion && KMotion.outfitSwap) KMotion.outfitSwap($('kwHero'), ghost === true ? null : ghost); } catch (e) {}
      try {
        var hh = (!inW && inH && window.KMotion && KMotion.shine && KMotion.sparkle && !(KMotion.calm && KMotion.calm()) && !HOME_BAR_ON) ? $('kHero') : null;
        if (hh) { KMotion.shine(hh, hh.querySelector('.kh-side')); KMotion.sparkle(hh, KMotion.cnt ? KMotion.cnt(10) : 10); }
      } catch (e) {}
    }
    if (document.hidden) return;
    var nm = ''; try { nm = KChar.outfit().name || ''; } catch (e) {}
    var wt = aoWhyText(aoWhy);
    toast(/[가-힣]/.test(nm) ? tw((wt ? '오늘의 옷 ' : '오늘은 ') + nm + josaRo(nm) + ' 갈아입었습니다' + (wt ? ' (' + wt + ').' : '.')) : '오늘은 새 옷으로 갈아입었습니다.', 3200, true);
  }
  function aoWear(id, src, at) {                      // KChar 가 실제로 갈아입혔을 때(ofWear 와 별개로 한 번 더 듣는다)
    if (!aoUse()) return;
    if (src === 'user') {                              // 이 기기에서 직접 고름 → 오늘은 이 옷 그대로
      aoRawSet(KOutfitAuto.K.PICK, (typeof at === 'number' && at > 0) ? at : Date.now());
      aoNow = null;
      return;
    }
    if (aoNow && aoNow.id === id) { var n = aoNow; aoNow = null; aoFinish(id, n.ghost || true, n.d); try { if (isOpen($('kWardrobeView'))) renderKWardrobe(); } catch (e) {} }
  }
  if (window.KChar && KChar.onWear) KChar.onWear(aoWear);
  if ($('kwAutoOutfit')) $('kwAutoOutfit').addEventListener('change', function () {
    var el = this, want = el.checked;
    if (!aoUse()) { el.checked = false; return; }
    if (!getSyncPass()) { el.checked = false; toast('연동 암호를 넣은 기기에서만 켤 수 있습니다.', 2800); paintKwAuto(); return; }
    if (!ofCan() || aoSetting) { el.checked = aoMirrorOn(); return; }
    aoSetting = true; el.disabled = true;
    OfficeBridge.setKAuto(want, getSyncPass(), readNative() ? 'phone' : 'pc').then(function (d) {
      aoSetting = false; el.disabled = false;
      var on = !!(d && d.auto === true), at = d ? Date.parse(d.auto_at) : NaN;
      aoSetMirror(on, isNaN(at) ? Date.now() : at);
      paintKwAuto();
      toast(on ? '내일 새벽 4시부터 어제와 다른 옷으로 갈아입습니다. 모든 기기에 함께 적용됩니다.' : '껐습니다. 지금 입은 옷 그대로 두고, 직접 고르시면 됩니다.', 3400, true);
    }).catch(function (e) {
      aoSetting = false; el.disabled = false;
      paintKwAuto();
      toast(e && e.notready ? '서버 준비가 안 되어 지금은 바꿀 수 없습니다.' : (e && e.badpass ? '연동 암호를 확인해 주십시오.' : '연결이 안 되어 바꾸지 못했습니다. 잠시 뒤 다시 눌러 주십시오.'), 3000);
    });
  });
  /* 옷장에서 옷 한 벌을 입는다 — 옷장 칸을 누를 때와 패션쇼 「이 옷 입기」(O-0557)가 함께 쓰는 하나의 길(옷 맞추기 O-0487 도 KChar.setOutfit 의 onWear 로 그대로 따라간다) */
  function kwWear(id, opt) {                              // O-0987 opt.quiet = 사진 보기 화면이 부른 것 — 「받고 있습니다」 안내는 그 화면 안의 진행 표시가 대신한다. 돌려주는 값 = KChar.setOutfit 의 값
    if (!window.KChar || !id) return false;
    var kmGhost = (window.KMotion && id !== KChar.outfit().id) ? KMotion.snap($('kwHero')) : null;   // v9.6(O-0387): 바꾸기 직전 모습을 한 장 떠 둔다(효과용 — 옷은 아래에서 즉시 바뀐다)
    var sr = KChar.setOutfit(id);
    if (sr === 'pending') { if (!(opt && opt.quiet)) toast('옷을 받고 있습니다. 잠시만 기다려 주십시오.'); return sr; }        // v9.5: 서버 옷 — 사진을 다 받으면 바로 갈아입는다
    if (sr) { renderKWardrobe(); if (isOpen(chatView)) renderChat(); toast(KChar.outfit().name + josaRo(KChar.outfit().name) + ' 갈아입었습니다.');
      if (window.KMotion) KMotion.outfitSwap($('kwHero'), kmGhost); }                                 // 옷은 이미 바뀌었고, 그 위에 반짝임만 얹는다(0.6초 안)
    return sr;
  }
  if ($('kWardrobeView')) $('kWardrobeView').addEventListener('click', function (ev) {
    var t = ev.target;
    if (!t.closest || !window.KChar) return;
    var rq = t.closest('[data-kreq]');
    if (rq) { openKDecorRequest(rq.getAttribute('data-kreq')); return; }
    var kg = t.closest('[data-kgal]');                   // O-0987: 「사진」 단추는 입기보다 먼저 판정한다(칸 안에 들어 있다)
    if (kg) { if (kgalOn) KGallery.open(kg.getAttribute('data-kgal'), { from: kg }); return; }
    if (t.closest('#kwGalBtn')) { if (kgalOn) KGallery.open(KChar.outfit().id, { from: $('kwGalBtn') }); return; }
    var it = t.closest('[data-outfit]');
    if (it) { kwWear(it.getAttribute('data-outfit')); return; }
    var tr = t.closest('[data-try]');
    if (tr) {
      var v = null, nm = tr.getAttribute('data-try');
      KChar.voice.list().forEach(function (x) { if (x.name === nm) v = x; });
      if (v && REC_ROAM_V2 && isRecording && !tr._recOk) {              // v9.8: 회의 녹음 중에는 한 번 확인(「그래도 듣기」면 같은 누름을 다시 보낸다)
        recSoundGuard(function () { tr._recOk = true; try { tr.click(); } finally { tr._recOk = false; } });
        return;
      }
      if (v) { if (kvPvStop()) renderKVoices(); KChar.voice.speak('대표님, 안녕하세요. 케이입니다. 이 목소리로 읽어 드리겠습니다.', v); }
      return;
    }
    var kv = t.closest('[data-kvoice]');               // v9.7: 케이 목소리 고르기(PC 에 요청 → 결과로 확정) · O-0469: 같은 누름에 그 목소리 견본
    if (kv) { kvTap(kv.getAttribute('data-kvoice')); return; }
    var vo = t.closest('[data-voice]');
    if (vo) {
      var vn = vo.getAttribute('data-voice');
      if (kvCurrent()) {                               // v9.7: 「직접 읽기」 묶음 — 고른 줄을 다시 누르면 꺼진다
        var ac = KChar.voice.active();
        if (ac && ac.name === vn) { KChar.voice.setPref(''); renderKVoices(); toast('껐습니다. [듣기]는 케이 목소리로 읽습니다.'); }
        else { KChar.voice.setPref(vn); renderKVoices(); toast('글 채팅 [듣기]는 이 기기 음성으로 읽어 드리겠습니다.'); }
        return;
      }
      KChar.voice.setPref(vn); renderKVoices(); toast(vn ? '이 기기 음성으로 읽어 드리겠습니다.' : '케이 기본 목소리로 읽어 드리겠습니다.');
    }
  });
  if ($('kwGrid')) $('kwGrid').addEventListener('keydown', function (ev) {          // O-0987: 「사진」 단추(span)는 키보드에서 Enter · Space 로
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    var kg = ev.target && ev.target.closest ? ev.target.closest('[data-kgal]') : null; if (!kg) return;
    ev.preventDefault(); ev.stopPropagation(); kg.click();
  });
  // v9.7: 줄이 단추가 아니라 div(role=button)라 키보드(PC판)에서도 Enter·Space 로 고를 수 있게
  if ($('kwVoices')) $('kwVoices').addEventListener('keydown', function (ev) {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    var r = ev.target; if (!r || !r.classList || !r.classList.contains('kw-voice') || r.tagName === 'BUTTON') return;
    ev.preventDefault(); r.click();
  });
  if ($('kwClips')) $('kwClips').addEventListener('change', function () { if (window.KClips) KClips.setSwitch(this.checked); });
  if ($('kwMotion')) $('kwMotion').addEventListener('change', function () {
    if (!window.KChar) return;
    KChar.setMotionPref(this.checked);
    renderKWardrobe();
  });
  if (chatSend) chatSend.addEventListener('click', sendChatMsg);
  // 음성 대화 도구 연결
  if (chatMic) chatMic.addEventListener('click', toggleChatMic);
  if (chatCam) chatCam.addEventListener('click', function () {
    if (chatCamInput) chatCamInput.click();                  // 사진도 붙여두고 계속 입력 가능
  });
  if (chatCamInput) chatCamInput.addEventListener('change', function () {
    if (this.files && this.files.length) onChatCamPicked(this.files);
    this.value = '';
  });
  // v5.8: 「오퍼스 5.5」 1회 지정 칩
  if (chatOpusToggle) chatOpusToggle.addEventListener('click', function () {
    setOpusNext(!opusNext);
    if (opusNext) toast('다음에 보내는 1건을 중요 작업으로 처리합니다(보내면 자동으로 꺼집니다).');
  });
  // v5.8: 작업 현황 열기(채팅 헤더 · 홈 카드)
  if ($('chatOrdersBtn')) $('chatOrdersBtn').addEventListener('click', function () { openOrders(true); });
  if ($('btnOrders')) $('btnOrders').addEventListener('click', function () { openOrders(false); });
  if ($('ordersRefresh')) $('ordersRefresh').addEventListener('click', function () { refreshOrders(false); toast('새로 불러왔습니다.'); });
  // 음성 대화 모드(핸즈프리) 켜기/끄기
  if (chatConvoToggle) chatConvoToggle.addEventListener('click', function () {
    if (convoOn) stopConvo(false); else startConvo();
  });
  // 조합 중 미뤄둔 재렌더를 한 번에 반영(v4.5)
  function flushChatRender() {
    if (chatRenderDeferred) { chatRenderDeferred = false; if (isOpen(chatView)) renderChat(); }
  }
  /* ---- (v9.20) 쓰던 채팅 글 임시 보관 ----
   *  · 입력칸(#chatInput)의 글을 이 기기(localStorage 'smart_chat_draft')에만 0.6초 뒤 저장 · 앱을 껐다 켜도 3일 안이면 입력칸이 비어 있을 때 되살린다.
   *  · 보낼 때는 바로(동기) 지운다. 실패한 글은 보관을 되살리지 않는다(말풍선의 [다시 보내기]로 처리 — 같은 글이 두 곳에 생기지 않게).
   *  · 되살리기 전에 보낸 말과 대조해 같은 글이 보관 시각 이후에 이미 나갔으면 버린다. 채팅 입력칸만 대상(공유함 · 아이디어 · 암호 입력칸은 제외).
   *  · 한계: 폰의 네이티브 입력 바는 닫힐 때(또는 보낼 때)만 글이 웹 입력칸으로 넘어오므로, 바를 연 채 앱이 종료되면 그 글은 보관되지 않는다.
   *  · 스위치 DRAFT_KEEP='off' → 저장 · 복원 없음(부팅 때 남은 보관 글도 지운다). */
  var DRAFT_KEEP = 'on', DRAFT_KEY = 'smart_chat_draft', DRAFT_TTL_MS = 3 * 24 * 3600 * 1000, DRAFT_MAX = 20000, DRAFT_DEBOUNCE_MS = 600;
  var draftT = null;
  function draftDrop() { clearTimeout(draftT); draftT = null; try { localStorage.removeItem(DRAFT_KEY); } catch (e) {} }
  function draftSaveNow() {
    clearTimeout(draftT); draftT = null;
    if (DRAFT_KEEP !== 'on' || !chatInput) return;
    var v = String(chatInput.value || '');
    try {
      if (!v.trim()) localStorage.removeItem(DRAFT_KEY);
      else localStorage.setItem(DRAFT_KEY, JSON.stringify({ t: v.slice(0, DRAFT_MAX), at: Date.now() }));
    } catch (e) {}
  }
  function draftLater() { if (DRAFT_KEEP !== 'on') return; clearTimeout(draftT); draftT = setTimeout(draftSaveNow, DRAFT_DEBOUNCE_MS); }   // 타이머가 돌 때 입력칸의 「그때 값」을 읽는다(보낸 글을 낡은 값으로 다시 쓰지 않음)
  function draftRestore() {
    if (!chatInput) return;
    if (DRAFT_KEEP !== 'on') { draftDrop(); return; }
    var d = null;
    try { d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch (e) { d = null; }
    if (!d || typeof d.t !== 'string' || !d.t.trim() || !(d.at > 0)) { if (d) draftDrop(); return; }
    if (Date.now() - d.at > DRAFT_TTL_MS) { draftDrop(); return; }                          // 3일이 지남
    var same = chatMsgs.some(function (m) { return m && m.role === 'me' && String(m.text || '').trim() === d.t.trim() && (m.ts || 0) >= d.at; });
    if (same) { draftDrop(); return; }                                                       // 이미 보낸 글
    if (String(chatInput.value || '').trim()) return;                                       // 입력칸에 이미 글이 있으면 건드리지 않음(공유로 채워진 글 등)
    chatInput.value = d.t; autoGrowChat();
  }
  if (DRAFT_KEEP === 'on') {
    document.addEventListener('visibilitychange', function () { if (document.hidden) draftSaveNow(); });
    window.addEventListener('pagehide', draftSaveNow);
  }
  draftRestore();
  if (chatInput) {
    // v4.7: 조합 상태(chatComposing)는 '대화목록 재렌더를 잠깐 미루는' 용도로만 쓴다.
    //   입력창(textarea)의 표시·높이확장은 조합 중에도 절대 막지 않는다 → 미확정 마지막 글자가 항상 보인다.
    //   (입력 이벤트의 isComposing 을 조합 판정의 최종 기준으로 삼는다 — compositionstart 가 늦는 IME 대비)
    chatInput.addEventListener('input', function (e) {
      chatComposing = !!(e && e.isComposing);   // 목록 재렌더 보류 판단용(true여도 아래 autoGrow는 그대로 실행)
      autoGrowChat();                            // 조합 중에도 입력창 높이 확장 → 마지막 글자 잘림 없음
      draftLater();                              // (v9.20) 쓰던 글 임시 보관(0.6초 뒤)
      if (!chatComposing) flushChatRender();     // 조합이 끝난(또는 조합 아닌) 입력에서 미뤄둔 목록 렌더 반영
    });
    // 한글 조합 시작/끝 추적 → 조합 중에는 대화목록(chatLog) '재렌더만' 미룬다(입력창은 안 건드림)
    chatInput.addEventListener('compositionstart', function () { chatComposing = true; });
    chatInput.addEventListener('compositionend', function () { chatComposing = false; autoGrowChat(); flushChatRender(); });
    // 조합 도중 포커스가 빠지면 compositionend 가 안 오는 브라우저가 있어 안전하게 해제
    chatInput.addEventListener('blur', function () { chatComposing = false; flushChatRender(); });
    chatInput.addEventListener('keydown', function (e) {
      // 한글 조합 중(IME) Enter 는 "글자 확정"용이다. 이때 전송하면 마지막 음절이 잘리거나
      // 조기 전송돼 "글자가 하나씩 잘 안 들어가는" 현상이 난다 → 조합 중이면 무시(2026-09-22).
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChatMsg(); }
    });
  }

  /* ---- 채팅 파일 첨부(대표님 → 케이, 상향) ---- */
  var CHAT_CHUNK_LIMIT = 45 * 1024 * 1024;   // 이보다 큰 파일은 청크 업로드(단일 50MB 한도 우회)
  function pushChatFileMsg(files, chunked, userText, opus, rt) {   // (O-0545) rt = 답장(입력 줄에서 보낼 때 첫 묶음만)
    var id = OfficeBridge.uuid(), tok = OfficeBridge.token();
    userText = (userText || '').trim();
    var upFiles = Array.prototype.map.call(files, function (f) {
      return { name: f.name || '파일', size: f.size || 0, mime: f.type || '', kind: fileKindOf(f.type, f.name) };
    });
    var names = upFiles.map(function (f) { return f.name; });
    var note = (userText ? (userText + '\n\n') : '') + '[파일 첨부] ' + names.join(', ') + ' — 대표님이 이 파일을 보내셨습니다. 확인해 주십시오.';
    var msg = { role: 'me', text: userText, ts: Date.now(), id: id, token: tok, answered: false, files: upFiles, up: true, uploading: true, opus: !!opus };
    if (rt) msg.rq = { id: rt.id, side: rt.side, snip: rt.snip, at: rt.at || 0 };
    chatMsgs.push(msg); saveChatMsgs(); renderChat(); updateSendEnabled();
    var memo = { id: id, token: tok, thread: chatThread, title: names[0] || '파일', note: note };
    if (opus) memo.modelPref = 'opus';           // v5.8: 오퍼스 5.5 1회 지정
    if (rt) memo.replyTo = rt;                   // (O-0545)
    var work = chunked ? OfficeBridge.sendChatChunked(memo, files[0]) : OfficeBridge.sendChatBatch(memo, files);
    work.then(function () {
      msg.uploading = false; msg.srv = true; saveChatMsgs();
      if (isOpen(chatView)) renderChat();
      startChatReconcile(); kickOrderPoll();      // v5.8
    }).catch(function (e) {
      msg.answered = true; msg.uploading = false; msg.nosrv = true;
      if (!chunked) keepAtt(msg, 'batch', files, memo, null);   // (v9.20) 다시 보내기용 보관(메모리만 · 큰 파일(조각 전송)은 제외)
      giveBackReply(rt);                          // (O-0545)
      errLog('파일', e);
      chatMsgs.push({ role: 'k', text: '죄송합니다, 보내신 파일이 저에게 전송되지 않았습니다. 인터넷 연결을 확인하고 다시 시도해 주십시오.', ts: Date.now(), fe: id });
      saveChatMsgs(); if (isOpen(chatView)) renderChat(); updateSendEnabled();
    });
  }
  // 파일을 고르면 '바로 보내지 않고' 대기줄(pending)에 붙인다 → 대표님이 계속 글을 쓸 수 있고, 전송 때 함께 나감.
  function onChatFilesPicked(fileList) {
    var arr = keepSendable(fileList);             // v6.6: 한 파일 5GB까지(45MB 넘으면 40MB 조각 전송)
    var removed = arr.removed;
    if (!arr.length) return;
    var room = Math.max(0, 10 - chatPendingFiles.length);
    if (arr.length > room) { arr = arr.slice(0, room); toast('파일은 한 번에 최대 10개까지입니다.'); }
    if (!arr.length) return;
    chatPendingFiles = chatPendingFiles.concat(arr);
    renderPending();
    if (!removed) toast('파일을 붙였습니다. 글을 더 쓰거나 전송을 누르십시오.');
  }
  if ($('chatAttach')) $('chatAttach').addEventListener('click', function () {
    openAttachMenu();                                        // (O-0176) 고르기 창: 케이에게 / 명함·사진 PC 정리 / 영상 정리
  });
  if ($('chatFileInput')) $('chatFileInput').addEventListener('change', function () {
    if (this.files && this.files.length) onChatFilesPicked(this.files);
    this.value = '';
  });
  // v7.1(2026-09-30): 폰 네이티브 입력 바(글 쓰는 중)의 ＋/카메라는 웹 파일칸을 대신 누를 수 없다
  //   (WebView 에 '사용자 동작'이 없어 파일 선택 창이 막힘). native-input.js 가 네이티브로 파일을 골라
  //   File 로 만든 뒤 이 입구로 넘긴다 → 웹에서 고른 것과 똑같이 첨부 대기줄에 붙는다.
  window.SmartAttach = {
    chat: onChatFilesPicked,
    chatCam: onChatCamPicked,
    locker: onLockerFilesPicked,
    toast: function (m, ms) { toast(m, ms); }
  };
  // 케이가 보낸 첨부(하향) 탭 → 열기/저장 (기존 문서 버튼과 동일한 window.open 방식)
  if (chatLog) chatLog.addEventListener('click', function (ev) {
    var lockb = ev.target.closest ? ev.target.closest('.chatlockbtn') : null;   // v9.4(O-0353): 연동 암호 안내 줄 → 기존 연동 암호 창
    if (lockb) { showSyncGate(true, '케이가 보낸 알림·보고를 보려면 PC 연동 암호를 입력해 주십시오.'); return; }
    var more = ev.target.closest ? ev.target.closest('.chatmorebtn') : null;   // v7.0: [이전 대화 더 보기]
    if (more) { loadOlderChat(); return; }
    var fb = ev.target.closest ? ev.target.closest('.bfoldbtn') : null;   // O-0111: [전체 보기 ▼]/[접기 ▲]
    if (fb) { toggleChatFold(fb); return; }
    var kav = ev.target.closest ? ev.target.closest('img.kav') : null;   // v6.0: 말풍선 옆 케이 사진 → 프로필 카드
    if (kav) { openKProfile(); return; }
    // 링크 탭 → 외부로 열기(선택 복사와 별개)
    var ln = ev.target.closest ? ev.target.closest('a.chatlink,[data-link]') : null;
    if (ln) { ev.preventDefault(); var lu = ln.getAttribute('data-link') || ln.getAttribute('href'); var lw = window.open(lu, '_blank'); if (!lw) toast('링크를 열지 못했습니다.'); return; }
    if (ordDecideClick(ev)) return;                    // (O-0201 추가) 작업 카드 안 [승인]·[수정 요청]
    if (navChipClick(ev)) return;                      // (O-0217) 케이 답의 [길찾기] 칩 → 네이버 지도
    if (scanAckClick(ev)) return;                      // v9.32: 영수증 [맞아요]·[고쳐요]·[N장 전부 맞아요]
    var oc = ev.target.closest ? ev.target.closest('.ordcard[data-ord]') : null;   // v5.8: 작업 카드 → 작업 현황(그 항목 강조)
    if (oc) { openOrders(true, oc.getAttribute('data-ord')); return; }
    var bq = ev.target.closest ? ev.target.closest('.bquote[data-qid]') : null;   // (O-0545) 인용 상자 → 원래 메시지로
    if (bq) { jumpToReply(bq.getAttribute('data-qid'), bq.getAttribute('data-qside')); return; }
    var rtb = ev.target.closest ? ev.target.closest('.msgretry[data-retry]') : null;   // (v9.20) 못 보낸 말 [다시 보내기]
    if (rtb) { ev.preventDefault(); resendClick(rtb.getAttribute('data-retry')); return; }
    // ⋯ 메뉴 → 복사·삭제 시트
    var mb = ev.target.closest ? ev.target.closest('.bmenu') : null;
    if (mb) { var bub = mb.closest('.bubble[data-uid]'); if (bub) openMsgActionSheet(bub.getAttribute('data-uid')); return; }
    var vp = ev.target.closest ? ev.target.closest('[data-lid]') : null;
    if (vp) { onListenBtn(vp.getAttribute('data-lid'), vp); return; }
    var mof = ev.target.closest ? ev.target.closest('[data-mo-fix]') : null;
    if (mof) { moOpenChecked({ url: mof.getAttribute('data-mo-url'), name: mof.getAttribute('data-view-name'), mime: mof.getAttribute('data-view-mime'), kind: 'document', from: docFromHere('chat', mof) }, true); return; }   // (O-0626) (v9.95 O-0823: from = 뒤로 가면 이 채팅 자리로)
    var dv = ev.target.closest ? ev.target.closest('[data-view-url]') : null;
    if (dv) {                                        // [뷰어로 보기] → 문서 뷰어로 표시
      var dva = { url: dv.getAttribute('data-view-url'), name: dv.getAttribute('data-view-name'), mime: dv.getAttribute('data-view-mime'), kind: 'document', from: docFromHere('chat', dv) };   // v9.95(O-0823)
      if (MTG_OUT_ON === 'on' && window.MtgOut && MtgOut.isMtgName(dva.name)) { moOpenChecked(dva, false); return; }   // (O-0626) 맞춤 정리본은 주소(7일)부터 확인
      openDocFromChat(dva);
      return;
    }
    var dl = ev.target.closest ? ev.target.closest('[data-dl-url]') : null;
    if (dl) { downloadAttachment(dl.getAttribute('data-dl-url'), dl.getAttribute('data-dl-name'), dl.getAttribute('data-dl-viewer') === '1' ? { viewer: true, mime: dl.getAttribute('data-dl-mime') || '', from: docFromHere('chat', dl) } : null); return; }   // [다운로드] (v9.90: 문서 파일이면 폰은 저장 뒤 뷰어 · v9.95 O-0823: from)
    var b = ev.target.closest ? ev.target.closest('[data-att-url]') : null;
    if (!b) return;
    openAttachmentChip(b.getAttribute('data-att-url'), b.getAttribute('data-att-name'));   // v7.9: 폰은 APK 등 = 네이티브 저장
  });

  /* ===================== 메시지 복사·삭제(⋯ 메뉴) · 전체 지우기 =====================
   * 원본은 localStorage(chatMsgs)다. 각 말풍선의 [⋯] → 시트에서 [복사]/[삭제].
   *  · 텍스트는 이제 드래그/길게눌러 「부분 선택 복사」가 되고(user-select:text),
   *    「전체 복사」는 [⋯]→[복사](클립보드). 길게누르기=삭제는 선택을 가로채서 폐지했다.
   *  · 전체: 헤더의 ⋮ → [대화 전체 삭제].
   *  · 폴링/새 메시지 수신은 그대로 — 삭제는 과거 이력만 지운다(케이 방송은 무덤으로 재출현 방지). */
  var sheetEl = $('chatSheet'), sheetTitle = $('chatSheetTitle'), sheetMsg = $('chatSheetMsg');
  var sheetConfirm = $('chatSheetConfirm'), sheetConfirmLabel = $('chatSheetConfirmLabel'), sheetCancel = $('chatSheetCancel');
  var sheetCopyBtn = $('chatSheetCopy');
  var sheetHintEl = $('chatSheetHint');  // 부분 복사 힌트(복사 가능한 메시지 시트에서만 표시)
  var sheetAction = null;               // 확인(삭제 등) 시 실행할 함수
  var sheetCopyVal = null;              // 이 시트의 [복사] 대상 텍스트(null이면 복사 버튼 숨김)
  var sheetExtraBtn = $('chatSheetExtra'), sheetExtraLabel = $('chatSheetExtraLabel');
  var sheetExtraAction = null;          // 보조 버튼(예: PC 연동) 실행 함수
  var sheetReplyBtn = $('chatSheetReply'), sheetReplyUid = null;   // (O-0545) ⋯ 시트 맨 위 「↩ 답장」

  // extra: { label, action } — 있으면 보조 버튼 하나 더 표시(선택)
  // opts(v9.8, 선택): { cancelLabel: 맨 아래 닫기 단추의 글(기본 '취소'), positive: 확인 단추를 빨간 휴지통 대신 평소 모양으로, icon: 그때의 그림 }
  function openSheet(title, msg, confirmLabel, action, copyText, extra, opts) {
    if (!sheetEl) return;
    if (sheetHintEl) sheetHintEl.classList.remove('kall');   // v9.97: 속도 시트만 낱말 단위 줄바꿈
    if (sheetConfirm) sheetConfirm.style.display = '';   // v9.97: 속도 시트가 숨긴 확인 단추를 다음 시트에서 되살림
    if (sheetReplyBtn) sheetReplyBtn.style.display = 'none';   // (O-0545) 답장은 말풍선 ⋯ 시트에서만(openMsgActionSheet 가 다시 켠다)
    sheetReplyUid = null;
    if (sheetCancel) sheetCancel.textContent = (opts && opts.cancelLabel) || '취소';
    // v5.5: 확인 버튼 모양을 매번 기본(빨간 휴지통)으로 되돌린다 — 아이디어 [진행해줘] 시트가 잠시 긍정형(✓)으로 바꿔 쓰기 때문.
    if (sheetConfirm) { sheetConfirm.classList.add('danger'); var _u = sheetConfirm.querySelector('use'); if (_u) _u.setAttribute('href', '#i-trash'); var _sv0 = sheetConfirm.querySelector('svg'); if (_sv0) _sv0.style.display = ''; }
    sheetTitle.textContent = title;
    sheetMsg.classList.remove('pck');   // v7.3: 「PC 케이에게 직접」 여러 줄 안내 모양은 그 시트에서만
    sheetMsg.textContent = msg || '';
    sheetMsg.style.display = msg ? 'block' : 'none';
    if (sheetConfirmLabel) sheetConfirmLabel.textContent = confirmLabel || '삭제';
    sheetAction = action || null;
    sheetCopyVal = (copyText != null && copyText !== '') ? copyText : null;
    if (sheetCopyBtn) sheetCopyBtn.style.display = sheetCopyVal ? 'flex' : 'none';
    if (sheetHintEl) sheetHintEl.style.display = sheetCopyVal ? 'block' : 'none';   // 복사 가능한 메시지 시트에서만 힌트
    if (sheetExtraBtn) {
      if (extra && extra.label) { if (sheetExtraLabel) sheetExtraLabel.textContent = extra.label; sheetExtraBtn.style.display = 'flex'; sheetExtraAction = extra.action || null; }
      else { sheetExtraBtn.style.display = 'none'; sheetExtraAction = null; }
    }
    if (opts && opts.positive && sheetConfirm) { sheetConfirm.classList.remove('danger'); var _pu = sheetConfirm.querySelector('use'); if (_pu) _pu.setAttribute('href', '#' + (opts.icon || 'i-check')); if (opts.noicon) { var _sv1 = sheetConfirm.querySelector('svg'); if (_sv1) _sv1.style.display = 'none'; } }
    // v9.10: 여러 줄 글(낱말 단위 줄바꿈 · 가운데) · 기본 단추 돋보이기 — 끊긴 녹음 창에서만 쓴다(안 주면 예전 모양 그대로)
    sheetMsg.classList.toggle('recmsg', !!(opts && opts.recmsg));
    if (sheetConfirm) sheetConfirm.classList.toggle('main', !!(opts && opts.main === 'confirm'));
    if (sheetExtraBtn) sheetExtraBtn.classList.toggle('main', !!(opts && opts.main === 'extra'));
    sheetEl.style.display = 'flex';
  }
  function closeSheet() { if (sheetEl) sheetEl.style.display = 'none'; sheetAction = null; sheetCopyVal = null; sheetExtraAction = null; sheetReplyUid = null; }
  if (sheetExtraBtn) sheetExtraBtn.addEventListener('click', function () { var a = sheetExtraAction; closeSheet(); if (a) a(); });
  function snippet(m) {
    var t = (m && m.text ? m.text : '').replace(/\s+/g, ' ').trim();
    if (!t) { if (m && m.files && m.files.length) return '(첨부 파일)'; if (m && m.vin) return '(음성 메시지)'; return '(내용 없음)'; }
    return t.length > 60 ? t.slice(0, 60) + '…' : t;
  }
  // 말풍선 [⋯] → 복사·삭제 시트
  function openMsgActionSheet(uid) {
    var m = null;
    for (var i = 0; i < chatMsgs.length; i++) { if (chatMsgs[i].uid === uid) { m = chatMsgs[i]; break; } }
    if (!m) return;
    // v8.3(O-0161): 케이 답(서버에 있는 것)이면 「⭐ 저장」/「☆ 저장 해제」를 함께 — 폰·PC 어디서나 같은 「저장한 답」
    var sid = (m.role === 'k') ? rowIdOf(m) : null, extra = null;
    if (sid && !/^k/.test(String(sid)) && String(sid).length >= 32) {
      var on = !!starIds[sid];
      extra = { label: on ? '☆ 저장 해제' : '⭐ 저장', action: function () { toggleStar(sid, !on); } };
    }
    openSheet('이 메시지', snippet(m), '삭제', function () { deleteMessage(uid); }, msgCopyText(m), extra);
    if (REPLY_UI && sheetReplyBtn && replyRowId(m)) { sheetReplyBtn.style.display = 'flex'; sheetReplyUid = uid; }   // (O-0545)
  }
  // v4.0: 한 메시지를 지우면 그 "대화 줄(turn) 전체"(질문+답)를 지우고, 서버에도 숨김 반영해 모든 기기서 사라지게.
  function rowIdOf(m) { return (m && (m.rid || m.id || m.cid || m.bid)) || null; }

  /* ===================== (O-0545) 답장 — 고른 메시지를 인용해서 이어 말하기 =====================
   * 요청(10/15, 지시대장 O-0545): 「케이가 메시지 보내고 나서 해당 메시지에 대해서 내가 이어서 말해도 연속성이 없더라고 …
   *   이전 메시지를 답변을 다는 방식으로 이전 메시지를 연계해서 메시지를 보낼 수 있게 해줘」
   *  · 말풍선 ⋯ → 시트 맨 위 「↩ 답장」 → 입력칸이 바로 열리고 그 위에 답장 띠(폰은 네이티브 입력 바 안 인용 줄).
   *  · 보내면 meta.reply_to = { id: 원 행 id, side: 'k'|'me', snip: 앱에 보인 첫 120자 } — PC 응답기(o0545_reply.py)가
   *    원 행을 읽어 「이번 말씀은 이 메시지에 대한 답」으로 케이에게 준다. 내 말풍선 맨 위에는 인용 상자(누르면 원래 메시지로 · 0.9초 반짝).
   *  · 답장은 입력 줄에서 직접 보낸 첫 한 건(글·사진·파일·음성 턴)에만 실리고 바로 지워진다.
   *    sendPlainChat() 안에서는 꺼내 쓰지 않는다(작업 카드 [승인]·[수정 요청]·꾸미기 추가 요청이 같은 함수를 쓴다).
   *  · 보내기에 실패하면 같은 인용을 띠로 되돌린다(다시 쓰시면 그대로 실린다). 음성 대화 중에는 3글자 이상인 첫 턴에만.
   *  · 다른 기기에서 보낸 답장은 PC 가 남긴 summary_json.reply_of 로 같은 인용 상자를 그린다.
   *  · 띠는 앱을 끄면 사라진다(저장하지 않음). 움직임 줄이기(KScene.calm · 폰 설정)면 움직임 없이.
   *  · 스위치 REPLY_UI=false → ⋯ 시트에 「답장」이 안 보인다(이미 받은 인용 상자는 그대로 그린다). */
  var REPLY_UI = true;
  /* (v9.20) 못 보낸 말풍선 [다시 보내기] — 'on' = 글(사진 · 작은 파일은 앱이 켜져 있는 동안) / 'text' = 글만(누르기 전 확인 시트) / 'off' = v9.19 와 같음.
   *  같은 id · token 으로만 다시 보낸다(서버 submit_memo 가 같은 id 를 'exists' 로 돌려줘 PC 에 두 번 들어가지 않음). 새 id 는 만들지 않는다.
   *  24시간이 지난 말 · 음성 말풍선은 단추를 보이지 않는다. 시간 제한은 다시 보낸 시각부터 새로 센다. */
  var RESEND_UI = 'on', RESEND_MAX_MS = 24 * 3600 * 1000, RESEND_ATT_MAX = 100 * 1024 * 1024;
  var MTG_COPY = 'on';                               // (v9.20) 회의록 상세 [복사] — 'off' 면 단추 없음(v9.19 와 같은 화면)
  var MTG_OUT_ON = 'on';                             // (O-0626) 회의록 상세 「맞춤 정리본 받기」 칸·목록 「정리본 N」 칩·채팅 정리본 이름표 — 'off' 면 전부 사라짐(v9.44 와 같은 화면). 코드: js/mtg-out.js
  var REPLY_TIP_KEY = 'smart_reply_tip_seen';        // 처음 한 번 「⋯에 답장이 생겼습니다」 안내
  var REPLY_SWIPE = true;                            // (O-0545 ②, v9.18) 말풍선을 왼쪽으로 밀어 답장 — false 면 ⋯ 시트만(v9.17 그대로). 아래 「밀어서 답장」
  var REPLY_SWIPE_TIP_KEY = 'smart_reply_swipe_tip_seen';
  var REPLY_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var chatReply = null;                              // { id, side, snip, at } — 지금 입력 줄에 걸린 답장
  function replyCalm() {
    try {
      if (window.KScene && KScene.calm && KScene.calm()) return true;
      return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) { return false; }
  }
  // 답장할 수 있는 말풍선인가 → 서버 행 id(소문자) · 아니면 null(보내는 중·못 보낸 말·이 기기 안내 글)
  function replyRowId(m) {
    if (!m || m.role === 'typing' || m.uploading || m.nosrv) return null;
    var id = rowIdOf(m);
    if (!id || !REPLY_UUID_RE.test(String(id))) return null;
    if (m.role === 'me' && !(m.answered || m.sent || m.srv || m.cid)) return null;   // 서버에 올라간 것을 아직 모르는 말
    return String(id).toLowerCase();
  }
  function replySnip(m, n) {
    var t = (m && m.text ? String(m.text) : '').replace(/\s+/g, ' ').trim();
    if (!t && m && m.files && m.files.length) t = '(첨부: ' + m.files.slice(0, 3).map(function (f) { return f.name || '파일'; }).join(', ') + ')';
    if (!t && m && m.vin) t = '(음성 메시지)';
    n = n || 120;
    return t.length > n ? t.slice(0, n) + '…' : t;
  }
  function replyWhen(ts) {                          // 오늘이면 「13:55」, 아니면 「10/14 13:55」(한국 시각)
    if (!ts) return '';
    var d = new Date(ts + 9 * 3600000), n = new Date(Date.now() + 9 * 3600000);
    var hm = ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2);
    var same = d.getUTCFullYear() === n.getUTCFullYear() && d.getUTCMonth() === n.getUTCMonth() && d.getUTCDate() === n.getUTCDate();
    return same ? hm : (d.getUTCMonth() + 1) + '/' + d.getUTCDate() + ' ' + hm;
  }
  function findReplyOrig(id, side) {
    var want = side === 'me' ? 'me' : 'k';
    for (var i = chatMsgs.length - 1; i >= 0; i--) {
      var x = chatMsgs[i];
      if (x.role === want && String(rowIdOf(x) || '').toLowerCase() === id) return x;
    }
    return null;
  }
  function quoteHtml(rq) {
    if (!rq || !rq.id) return '';
    var o = findReplyOrig(rq.id, rq.side);
    var gone = !o && isDeletedBid(rq.id);
    var at = (o && o.ts) || rq.at || 0;
    var t = gone ? '(지워진 메시지)' : (o ? replySnip(o, 140) : (rq.snip || '(이전 메시지)'));
    return '<span class="bquote" role="button" tabindex="0" data-qid="' + esc(rq.id) + '" data-qside="' + (rq.side === 'me' ? 'me' : 'k') + '">' +
      '<b>↩ ' + (rq.side === 'me' ? '내 메시지' : '케이') + (at ? ' · ' + esc(replyWhen(at)) : '') + '</b><span>' + esc(t) + '</span></span>';
  }
  function rqFromServer(ro) {                       // PC 가 남긴 summary_json.reply_of → 인용 상자 값(모양이 틀리면 null)
    if (!ro || typeof ro !== 'object') return null;
    var id = String(ro.id || '').toLowerCase(), side = ro.side === 'me' ? 'me' : (ro.side === 'k' ? 'k' : '');
    if (!REPLY_UUID_RE.test(id) || !side) return null;
    var at = ro.at ? Date.parse(ro.at) : 0;
    return { id: id, side: side, snip: String(ro.snip || '').slice(0, 140), at: isNaN(at) ? 0 : at };
  }
  function replyLabel(r) { return (r.side === 'me' ? '내 메시지에 답장' : '케이에게 답장') + (r.at ? ' · ' + replyWhen(r.at) : ''); }
  function showReplyBar() {
    var bar = $('chatReplyBar'); if (!bar) return;
    if (!chatReply) { hideReplyBar(false); return; }
    if ($('chatReplyLabel')) $('chatReplyLabel').textContent = replyLabel(chatReply);
    if ($('chatReplyText')) $('chatReplyText').textContent = chatReply.snip || '';
    bar.classList.remove('off');
    bar.style.display = '';
    replyPlace(); replyWatch(true);
    if (!replyCalm()) { bar.classList.remove('rb-in'); void bar.offsetWidth; bar.classList.add('rb-in'); }
    if (chatView) chatView.classList.add('has-reply');
  }
  function hideReplyBar(anim) {
    var bar = $('chatReplyBar'); if (!bar) return;
    if (chatView) chatView.classList.remove('has-reply');
    replyWatch(false);
    if (bar.style.display === 'none') return;
    if (anim && !replyCalm()) {
      bar.classList.remove('rb-in'); bar.classList.add('off');
      setTimeout(function () { if (!chatReply) { bar.classList.remove('off'); bar.style.display = 'none'; } else bar.classList.remove('off'); }, 130);
    } else { bar.classList.remove('rb-in', 'off'); bar.style.display = 'none'; }
  }
  // 띠는 입력 줄 바로 위에 붙는다(둘 다 sticky) — 입력 줄 높이가 바뀌면(글이 여러 줄) 띠 자리도 따라 올린다
  var replyRO = null;
  function replyPlace() {
    var bar = $('chatReplyBar'), cb = chatView && chatView.querySelector('.chatbar');
    if (!bar || !cb) return;
    var h = cb.offsetHeight;
    if (h > 0) bar.style.bottom = h + 'px';
  }
  function replyWatch(on) {
    var cb = chatView && chatView.querySelector('.chatbar');
    if (!cb || typeof ResizeObserver !== 'function') return;
    if (on && !replyRO) { replyRO = new ResizeObserver(function () { replyPlace(); }); replyRO.observe(cb); }
    else if (!on && replyRO) { try { replyRO.disconnect(); } catch (e) {} replyRO = null; }
  }
  function replyNativeSync() { try { if (window.SmartNativeInput && SmartNativeInput.quoteSync) SmartNativeInput.quoteSync(); } catch (e) {} }
  function startReply(uid) {
    var m = null;
    for (var i = 0; i < chatMsgs.length; i++) { if (chatMsgs[i].uid === uid) { m = chatMsgs[i]; break; } }
    var id = replyRowId(m);
    if (!id) { toast(tw('이 메시지에는 답장할 수 없습니다.')); return; }
    chatReply = { id: id, side: m.role === 'me' ? 'me' : 'k', snip: replySnip(m, 120), at: m.ts || 0 };
    showReplyBar();
    // 입력칸을 바로 연다: 폰 = 네이티브 입력 바(인용 줄 포함), PC판 = 글칸에 커서. 음성 대화 전체 화면이면 띠만(다음 음성 턴에 실림).
    if (chatView && chatView.classList.contains('convo-full') && !chatView.classList.contains('convo-log')) return;
    var opened = false;
    try { if (window.SmartNativeInput && SmartNativeInput.open) opened = !!SmartNativeInput.open('chat'); } catch (e) { opened = false; }
    if (!opened && chatInput) { try { chatInput.focus(); } catch (e) {} }
  }
  function clearReply(anim) { chatReply = null; hideReplyBar(anim); replyNativeSync(); }
  function takeReply() {                            // 입력 줄 경로에서 보낼 때 한 번 — 실을 값을 돌려주고 띠를 내린다
    if (!chatReply) return null;
    var r = { id: chatReply.id, side: chatReply.side, snip: chatReply.snip, at: chatReply.at };
    chatReply = null; hideReplyBar(false); replyNativeSync();
    return r;
  }
  function takeReplyVoice(text) {                   // 음성 턴: 음성 대화(핸즈프리) 중엔 「음, 어」 같은 짧은 소리에 붙지 않게 3글자 이상일 때만
    if (!chatReply) return null;
    if (convoOn && text != null && String(text).replace(/\s+/g, '').length < 3) return null;
    return takeReply();
  }
  function giveBackReply(r) {                       // 보내기 실패 → 같은 인용을 띠로(그새 다른 것을 고르셨으면 그대로 둔다)
    if (!r || chatReply) return;
    chatReply = { id: r.id, side: r.side, snip: r.snip, at: r.at || 0 };
    showReplyBar(); replyNativeSync();
  }
  // 인용 상자·띠를 누르면 원래 메시지로(불러온 범위 밖이면 이전 대화를 최대 5쪽까지 불러 찾는다)
  function jumpToReply(id, side, tries) {
    if (!id) return;
    var o = findReplyOrig(id, side);
    if (o) {
      var el = chatLog && chatLog.querySelector('.bubble[data-uid="' + msgUid(o) + '"]');
      if (!el) { toast(tw(chatSearchOn ? '검색을 닫으면 그 메시지로 갈 수 있습니다.' : '그 메시지를 화면에서 찾지 못했습니다.')); return; }
      var calm = replyCalm();
      try { el.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' }); } catch (e) { try { el.scrollIntoView(); } catch (e2) {} }
      el.classList.remove('rq-flash', 'calm'); void el.offsetWidth;
      el.classList.add('rq-flash'); if (calm) el.classList.add('calm');
      setTimeout(function () { el.classList.remove('rq-flash', 'calm'); }, calm ? 1200 : 950);
      return;
    }
    if (isDeletedBid(id)) { toast(tw('지워진 메시지입니다.')); return; }
    tries = tries || 0;
    if (tries < 5 && chatHasMore && chatPageCanRun()) {
      if (!tries) toast(tw('이전 대화에서 찾는 중…'));
      loadOlderChat(function (ok) { if (ok) jumpToReply(id, side, tries + 1); else toast(tw('옛 대화라 찾지 못했습니다.')); });
      return;
    }
    toast(tw('옛 대화라 찾지 못했습니다.'));
  }
  // 처음 한 번만: ⋯ 에 답장이 생겼다는 안내. 아래 입력칸·답장 띠를 가리지 않게 화면 위쪽(머리줄 아래)에 작은 알림판으로 띄운다.
  //   누르면 닫히고, 6.5초 뒤 저절로 사라진다. 「봤다」 표시는 실제로 띄운 뒤에 남긴다(띄우기 전에 채팅을 닫으면 다음에 다시).
  //   (O-0545 ②) 밀어서 답장(REPLY_SWIPE)이 켜져 있으면 안내에 「말풍선을 왼쪽으로 밀어도 …」 한 줄을 더한다. ⋯ 안내를 이미 본 기기에는 그 한 줄만 한 번 더(따로 기억).
  function replyTipOnce() {
    if (!REPLY_UI) return;
    var seenMenu = false, seenSwipe = true;
    try {
      seenMenu = !!localStorage.getItem(REPLY_TIP_KEY);
      seenSwipe = !REPLY_SWIPE || !!localStorage.getItem(REPLY_SWIPE_TIP_KEY);
      if (seenMenu && seenSwipe) return;
      if (!chatMsgs.some(function (m) { return m.role === 'k' && replyRowId(m); })) return;
    } catch (e) { return; }
    setTimeout(function () {
      if (!isOpen(chatView) || !chatView || $('replyTip')) return;
      var el = document.createElement('div');
      el.id = 'replyTip'; el.className = 'replytip'; el.setAttribute('role', 'status');
      var lines = [];
      if (!seenMenu) lines.push(tw('말풍선 오른쪽 위 ⋯ 를 누르면 그 메시지에 답장할 수 있습니다.'));
      if (!seenSwipe) lines.push(tw('말풍선을 왼쪽으로 밀어도 답장할 수 있습니다.'));
      el.innerHTML = '<b>' + esc(tw(seenMenu ? '새 기능 · 밀어서 답장' : '새 기능 · 답장')) + '</b>' + lines.map(function (t) { return '<span>' + esc(t) + '</span>'; }).join('');
      chatView.appendChild(el);
      if (!replyCalm()) { void el.offsetWidth; el.classList.add('rt-in'); }
      try { localStorage.setItem(REPLY_TIP_KEY, '1'); if (REPLY_SWIPE) localStorage.setItem(REPLY_SWIPE_TIP_KEY, '1'); } catch (e) {}
      var gone = false;
      function hide() { if (gone) return; gone = true; if (el.parentNode) el.parentNode.removeChild(el); }
      el.addEventListener('click', hide);
      setTimeout(hide, 6500);
    }, 900);
  }
  if (sheetReplyBtn) sheetReplyBtn.addEventListener('click', function () { var u = sheetReplyUid; closeSheet(); if (u) startReply(u); });
  if ($('chatReplyBar')) $('chatReplyBar').addEventListener('click', function (ev) {
    if (ev.target.closest && ev.target.closest('#chatReplyX')) return;
    if (chatReply) jumpToReply(chatReply.id, chatReply.side);
  });
  if ($('chatReplyBar')) $('chatReplyBar').addEventListener('keydown', function (ev) {
    if ((ev.key === 'Enter' || ev.key === ' ') && chatReply && ev.target === this) { ev.preventDefault(); jumpToReply(chatReply.id, chatReply.side); }
  });
  if ($('chatReplyX')) $('chatReplyX').addEventListener('click', function (ev) { ev.stopPropagation(); clearReply(true); });
  /* ===================== (O-0545 ②, v9.18) 밀어서 답장 — 말풍선을 왼쪽으로 밀면 답장(카카오톡처럼) =====================
   * 요청(10/16, 지시대장 O-0545): 「보통 카카오톡에서는 왼쪽으로 드래그 하면 자동으로 답변기능이 되던데 할 수 없나」
   *  · 말풍선이 손가락(PC판은 마우스)을 따라 왼쪽으로 조금 밀리고, 비는 자리에 ↩ 가 나타난다. 문턱(RS_TH)을 넘으면 ↩ 가 톡 커지며 짧은 진동,
   *    그 상태로 놓으면 ⋯ → 「↩ 답장」과 같은 startReply() 를 부른다(답장 길은 하나 — 띠 · 입력칸 열기 · 보내기 모두 같은 함수).
   *    문턱 전에 놓거나 되돌리면 아무 일 없이 제자리로(0.18초).
   *  · 세로 스크롤과 헷갈리지 않게: 가로로 RS_SLOP 넘게, 세로보다 1.6배 넘게 움직였을 때만 시작한다. 세로가 먼저면 그 손길은 끝까지 스크롤.
   *  · 방해하지 않는 것: 글자를 고르고 있을 때 · 길게 누른 뒤(글자 고르기) · 링크 · 첨부 · [전체 보기] · ⋯ · 인용 상자 · [듣기] · 작업 카드 ·
   *    가로로 밀리는 칸(표 · 코드) 위에서 시작한 손길 · PC판에서 글자 바로 위를 끄는 것(= 글자 고르기). PC판은 말풍선의 빈 자리에서 끌 때만.
   *  · 안드로이드 가장자리 뒤로 가기 몸짓과 겹치지 않게: 화면 양 끝 RS_EDGE 안에서 시작한 손길은 무시.
   *  · 움직임 줄이기(KScene.calm · 폰 설정)면 말풍선은 움직이지 않고 ↩ 만 나타난다. 진동 = 이미 쓰는 방식(수정 요청과 같음 · VIBRATE 권한은 v9.15 부터 있음).
   *  · 스위치 REPLY_SWIPE = false → 밀기를 받지 않는다(⋯ 시트 답장은 그대로). */
  var RS_TH = 60, RS_SLOP = 10, RS_EDGE = 28, RS_LONG = 450, RS_RATIO = 1.6;
  var RS_SKIP = 'a,button,input,textarea,select,video,audio,img.kav,.bmenu,.bfoldbtn,.bquote,.attach,.ordcard,.navchip,[data-att-url],[data-dl-url],[data-view-url],[data-lid],[data-link],[role="button"]';
  var rs = null, rsIc = null, rsEatAt = 0;
  function rsBuzz() {
    try {
      if (window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform() && Capacitor.Plugins && Capacitor.Plugins.Haptics) { Capacitor.Plugins.Haptics.vibrate({ duration: 20 }); return; }
      if (navigator.vibrate) navigator.vibrate(20);
    } catch (e) {}
  }
  function rsSelecting() { try { var s = window.getSelection && window.getSelection(); return !!(s && !s.isCollapsed && String(s).length); } catch (e) { return false; } }
  function rsHScroll(el, bub) {                       // 가로로 밀리는 칸(넓은 표 · 코드) 안에서 시작했나
    for (var n = el; n && n !== bub && n.nodeType === 1; n = n.parentNode) {
      if (n.scrollWidth > n.clientWidth + 2) { var ox = ''; try { ox = getComputedStyle(n).overflowX; } catch (e) {} if (ox === 'auto' || ox === 'scroll') return true; }
    }
    return false;
  }
  function rsOnText(x, y) {                           // PC판: 마우스가 글자 바로 위인가(그렇다면 글자 고르기에 맡긴다). 알 수 없으면 「글자 위」로 본다
    try {
      var node = null, off = 0;
      if (document.caretRangeFromPoint) { var r = document.caretRangeFromPoint(x, y); if (r) { node = r.startContainer; off = r.startOffset; } }
      else if (document.caretPositionFromPoint) { var cp = document.caretPositionFromPoint(x, y); if (cp) { node = cp.offsetNode; off = cp.offset; } }
      else return true;
      if (!node || node.nodeType !== 3) return false;
      var rg = document.createRange(), len = node.length || 0;
      rg.setStart(node, Math.max(0, off - 1)); rg.setEnd(node, Math.min(len, off + 1));
      var rc = rg.getClientRects();
      for (var i = 0; i < rc.length; i++) { if (x >= rc[i].left - 3 && x <= rc[i].right + 3 && y >= rc[i].top - 2 && y <= rc[i].bottom + 2) return true; }
      return false;
    } catch (e) { return true; }
  }
  function rsMsg(uid) { for (var i = 0; i < chatMsgs.length; i++) { if (chatMsgs[i].uid === uid) return chatMsgs[i]; } return null; }
  function rsStart(target, x, y, mouse) {
    rs = null;
    if (!REPLY_SWIPE || !REPLY_UI || !chatLog || !target || !target.closest) return;
    var bub = target.closest('.bubble[data-uid]');
    if (!bub || !chatLog.contains(bub) || bub.classList.contains('typing')) return;
    if (target.closest(RS_SKIP) || rsHScroll(target, bub)) return;
    if (!mouse && (x < RS_EDGE || x > (window.innerWidth || 0) - RS_EDGE)) return;   // 화면 가장자리 = 안드로이드 뒤로 가기 몸짓
    if (rsSelecting()) return;
    if (mouse && rsOnText(x, y)) return;
    var uid = bub.getAttribute('data-uid');
    if (!replyRowId(rsMsg(uid))) return;
    rs = { bub: bub, uid: uid, x0: x, y0: y, t0: Date.now(), mouse: !!mouse, on: false, d: 0, past: false, calm: replyCalm(), rect: null };
  }
  function rsIcon() {
    if (rsIc && rsIc.parentNode) return rsIc;
    rsIc = document.createElement('div');
    rsIc.id = 'replySwipeIc'; rsIc.className = 'rsic'; rsIc.setAttribute('aria-hidden', 'true');
    rsIc.innerHTML = '<span>↩</span>';
    document.body.appendChild(rsIc);
    return rsIc;
  }
  function rsPaint() {
    if (!rs || !rs.on) return;
    var d = rs.d, shown = d <= RS_TH ? d : RS_TH + (d - RS_TH) * 0.35;
    shown = Math.min(shown, 96);
    if (!rs.calm) rs.bub.style.transform = 'translateX(' + (-shown).toFixed(1) + 'px)';
    var ic = rsIcon(), r = rs.rect, gap = rs.calm ? 0 : Math.min(shown, 64);
    var p = Math.max(0, Math.min(1, rs.calm ? d / RS_TH : (shown - 12) / (RS_TH - 12)));
    var top = Math.max(8, Math.min((window.innerHeight || 600) - 44, r.top + Math.min(r.height, 120) / 2 - 18));
    ic.style.left = Math.round(r.right - (rs.calm ? 22 : gap / 2) - 18) + 'px';
    ic.style.top = Math.round(top) + 'px';
    ic.style.opacity = p.toFixed(2);
    ic.style.transform = 'scale(' + (0.55 + 0.45 * p).toFixed(3) + ')';
    ic.classList.toggle('past', rs.past);
  }
  function rsMove(x, y, ev) {
    if (!rs) return;
    if (!rs.bub.isConnected) { rsEnd(false); return; }  // 그 사이 채팅이 다시 그려졌다
    var dx = x - rs.x0, dy = y - rs.y0;
    if (!rs.on) {
      if (Math.abs(dy) > RS_SLOP && Math.abs(dy) * RS_RATIO >= Math.abs(dx)) { rs = null; return; }   // 세로가 먼저 = 스크롤
      if (dx > RS_SLOP) { rs = null; return; }                                                       // 오른쪽으로 미는 것은 답장이 아니다
      if (!(dx < -RS_SLOP && Math.abs(dx) > Math.abs(dy) * RS_RATIO)) return;
      if (!rs.mouse && Date.now() - rs.t0 > RS_LONG) { rs = null; return; }                            // 길게 누른 뒤 = 글자 고르기
      if (rsSelecting()) { rs = null; return; }
      rs.on = true; rs.rect = rs.bub.getBoundingClientRect();
      rs.bub.classList.add('rs-drag');
      if (rs.mouse) document.documentElement.classList.add('rs-mousedrag');
    }
    if (ev && ev.cancelable) ev.preventDefault();
    rs.d = Math.max(0, -dx);
    var past = rs.d >= RS_TH;
    if (past && !rs.past) rsBuzz();
    rs.past = past;
    rsPaint();
  }
  function rsEnd(commit) {
    var s = rs; rs = null;
    if (!s || !s.on) return;
    if (s.mouse) rsEatAt = Date.now();                 // 마우스로 끌고 난 뒤 따라오는 누름(click)은 먹는다(링크 · 접기 등이 눌리지 않게). 손가락으로 끌면 click 이 따라오지 않으므로 먹지 않는다(다음 정상 탭이 한 번 무시되던 것)
    document.documentElement.classList.remove('rs-mousedrag');
    var b = s.bub;
    b.classList.remove('rs-drag');
    if (!s.calm) { b.classList.add('rs-back'); b.style.transform = ''; setTimeout(function () { b.classList.remove('rs-back'); }, 220); }
    if (rsIc) {
      var ic = rsIc;
      if (commit && s.past && !s.calm) { ic.classList.add('go'); setTimeout(function () { ic.classList.remove('go', 'past'); ic.style.opacity = '0'; }, 200); }
      else { ic.classList.remove('past'); ic.style.opacity = '0'; }
    }
    if (commit && s.past) startReply(s.uid);
  }
  if (chatLog) {
    chatLog.addEventListener('touchstart', function (ev) {
      if (!ev.touches || ev.touches.length !== 1) { if (rs) rsEnd(false); return; }
      var t = ev.touches[0]; rsStart(ev.target, t.clientX, t.clientY, false);
    }, { passive: true });
    chatLog.addEventListener('touchmove', function (ev) {
      if (!rs) return;
      if (!ev.touches || ev.touches.length !== 1) { rsEnd(false); return; }
      var t = ev.touches[0]; rsMove(t.clientX, t.clientY, ev);
    }, { passive: false });                            // 가로로 미는 동안만 스크롤을 막는다(세로면 손대지 않음)
    chatLog.addEventListener('touchend', function () { if (rs) rsEnd(true); }, { passive: true });
    chatLog.addEventListener('touchcancel', function () { if (rs) rsEnd(false); }, { passive: true });
    chatLog.addEventListener('mousedown', function (ev) {
      if (ev.button !== 0 || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.metaKey) return;
      if (ev.sourceCapabilities && ev.sourceCapabilities.firesTouchEvents) return;   // 손가락이 만든 흉내 마우스 사건은 위에서 이미 받았다
      rsStart(ev.target, ev.clientX, ev.clientY, true);
    });
    document.addEventListener('mousemove', function (ev) { if (rs && rs.mouse) rsMove(ev.clientX, ev.clientY, ev); });
    document.addEventListener('mouseup', function () { if (rs && rs.mouse) rsEnd(true); });
    window.addEventListener('blur', function () { if (rs) rsEnd(false); });
    chatLog.addEventListener('click', function (ev) {  // 끌고 난 직후의 누름은 여기서 멈춘다(아래 말풍선 누름 처리보다 먼저 — 잡는 단계)
      if (rsEatAt && Date.now() - rsEatAt < 400) { rsEatAt = 0; ev.stopPropagation(); ev.preventDefault(); }
    }, true);
  }
  // 폰 네이티브 입력 바(native-input.js)가 쓰는 입구: 인용 줄 내용 · ✕ · 인용 줄 누르기
  window.SmartReply = {
    get: function () { return chatReply ? { label: replyLabel(chatReply), text: chatReply.snip || '' } : null; },
    clear: function () { clearReply(false); },
    jump: function () { if (chatReply) jumpToReply(chatReply.id, chatReply.side); },
    on: function () { return !!REPLY_UI; }
  };
  function deleteMessage(uid) {
    var target = null;
    for (var i = 0; i < chatMsgs.length; i++) { if (chatMsgs[i].uid === uid) { target = chatMsgs[i]; break; } }
    if (!target) return;
    var rid = rowIdOf(target);
    if (rid) {
      if (deletedBids.indexOf(rid) === -1) { deletedBids.push(rid); saveDeletedBids(); }   // 로컬 tombstone(즉시·재구성에도 유지)
      var pass = getSyncPass();
      if (pass && window.OfficeBridge && OfficeBridge.hideMemo) {
        OfficeBridge.hideMemo(rid, pass).catch(function () {});   // 다른 기기서도 사라지게(실패해도 이 기기엔 이미 사라짐)
      }
      // 같은 줄의 모든 말풍선(질문+답) 제거
      chatMsgs = chatMsgs.filter(function (x) { return rowIdOf(x) !== rid; });
    } else {
      // 서버 행이 없는 로컬 전용 메시지(미발송 등) → 이 항목만 제거
      chatMsgs = chatMsgs.filter(function (x) { return x.uid !== uid; });
    }
    saveChatMsgs();
    renderChat();
    updateSendEnabled();                            // 대기 중이던 질문을 지웠다면 입력 잠금 해제
    toast('삭제했습니다.');
  }
  function openClearAllSheet() {
    if (!chatMsgs.length) { toast('지울 대화가 없습니다.'); return; }
    openSheet('대화를 모두 삭제할까요?', '이 기기 화면의 대화가 모두 지워집니다(다른 기기·서버 기록은 그대로). 되돌릴 수 없습니다.', '전체 삭제', clearAllChat);
  }
  function clearAllChat() {
    // v4.0: 「전체 삭제」는 이 기기 뷰 정리 — '이 시각 이전' 서버 대화/방송을 이 기기서 다시 안 그리게 경계를 세운다.
    //   (개별 삭제만 서버 숨김으로 모든 기기 반영. 전체 삭제는 기기별 뷰 정리라 다른 기기엔 영향 없음.)
    try { localStorage.setItem(CHAT_CLEARED_KEY, new Date().toISOString()); } catch (e) {}
    chatMsgs = [];
    saveChatMsgs();
    draftDrop();                                      // (v9.20) 임시 보관 글도 함께 지운다
    officeHW = CHAT_EPOCH; chatSyncHW = CHAT_EPOCH;   // 다음 동기화는 경계 이후만 그린다
    chatOlder = null; chatHasMore = false;            // v7.0: 경계 이전 옛 쪽은 더 볼 게 없음(다음 열람 때 새로 잡음)
    stopChatReconcile();
    renderChat();
    updateSendEnabled();
    toast('이 기기의 대화를 모두 지웠습니다.');
  }
  if (sheetConfirm) sheetConfirm.addEventListener('click', function () {
    var act = sheetAction; closeSheet(); if (act) act();
  });
  if (sheetCopyBtn) sheetCopyBtn.addEventListener('click', function () {
    var v = sheetCopyVal; closeSheet(); if (v != null) copyToClipboard(v);
  });
  if (sheetCancel) sheetCancel.addEventListener('click', closeSheet);
  if (sheetEl) sheetEl.addEventListener('click', function (ev) { if (ev.target === sheetEl) closeSheet(); });
  if ($('chatMenuBtn')) $('chatMenuBtn').addEventListener('click', function () {
    var linked = !!getSyncPass();
    openSheet('대화 메뉴',
      linked ? 'PC와 폰이 연동되어 있습니다.' : 'PC(크롬)에서도 같은 대화를 보려면 연동하십시오.',
      '대화 전체 삭제', openClearAllSheet, null,
      { label: linked ? 'PC 연동 암호 변경' : 'PC 연동 암호 설정', action: function () { showSyncGate(true); } });
  });

  /* ===================== 대화 검색(🔍) ===================== */
  if ($('chatSearchBtn')) $('chatSearchBtn').addEventListener('click', function () {
    if (chatSearchOn) closeChatSearch(); else openChatSearch();
  });
  if ($('chatSearchClose')) $('chatSearchClose').addEventListener('click', closeChatSearch);
  // v7.0: 검색 안내 줄의 [옛 대화까지 모두 찾기]
  if ($('chatSearchInfo')) $('chatSearchInfo').addEventListener('click', function (ev) {
    var b = ev.target.closest ? ev.target.closest('#chatSearchMore') : null;
    if (b && !b.disabled) { b.disabled = true; b.textContent = '불러오는 중…'; loadAllOlderChat(); }
  });
  if ($('chatSearchInput')) {
    $('chatSearchInput').addEventListener('input', function () { chatSearchQuery = this.value || ''; renderChat(); });
    $('chatSearchInput').addEventListener('keydown', function (e) { if (e.key === 'Escape') closeChatSearch(); });
  }

  /* ===================== v8.4(O-0162) 글자 크기 4단계 =====================
   * 작게(0.9)·보통(1, 예전 그대로)·크게(1.15)·아주 크게(1.3). <html data-fs="sm|lg|xl"> 하나로 CSS(styles.css·docviewer.css 끝)가
   *   채팅 말풍선·입력창·홈 카드(오늘 한눈에·버튼 카드·지난 메모)·문서 뷰어 글(엑셀 표 포함)을 키운다. PDF 그림(캔버스)은 확대 기능이 따로 있어 제외.
   * 폰(이 기기)에만 저장(localStorage) — 폴드 안·밖 화면, PC판이 각자. 폰 네이티브 입력 바는 열 때 크기를 넘긴다(native-input.js).
   * 고르는 곳: 맨 위 「가가」 버튼 · 케이 꾸미기 → 「글자 크기」. 보통이면 속성을 아예 지워 예전과 한 글자도 다르지 않게. */
  var FS_KEY = 'smart_font_size';
  var FS_LIST = [{ k: 'sm', n: '작게', s: 0.9 }, { k: 'md', n: '보통', s: 1 }, { k: 'lg', n: '크게', s: 1.15 }, { k: 'xl', n: '아주 크게', s: 1.3 }];
  function fsGet() { var v = 'md'; try { v = localStorage.getItem(FS_KEY) || 'md'; } catch (e) {} return FS_LIST.some(function (x) { return x.k === v; }) ? v : 'md'; }
  function fsInfo(k) { for (var i = 0; i < FS_LIST.length; i++) if (FS_LIST[i].k === k) return FS_LIST[i]; return FS_LIST[1]; }
  function fsApply(k) {
    if (k === 'md') document.documentElement.removeAttribute('data-fs');
    else document.documentElement.setAttribute('data-fs', k);
    var now = $('kwFontNow'); if (now) now.textContent = '지금: ' + fsInfo(k).n;
  }
  function fsSet(k) {
    try { localStorage.setItem(FS_KEY, k); } catch (e) {}
    fsApply(k);
    try { if (isOpen(chatView)) renderChat(); } catch (e) {}           // 긴 말풍선 접기 높이 다시 재기
    try { if (window.TodayCard) TodayCard.render(); } catch (e) {}
  }
  window.SmartFont = { get: fsGet, set: fsSet, scale: function () { return fsInfo(fsGet()).s; } };
  fsApply(fsGet());
  var fsSheet = null;
  function closeFontSheet() { if (fsSheet) { fsSheet.remove(); fsSheet = null; } }
  function openFontSheet() {
    closeFontSheet();
    var cur = fsGet();
    fsSheet = document.createElement('div');
    fsSheet.className = 'sheet fs-sheet';
    var h = '<div class="sheet-box" role="dialog" aria-label="글자 크기"><div class="sheet-head">글자 크기</div>' +
      '<div class="fs-seg" role="radiogroup">';
    FS_LIST.forEach(function (x) {
      h += '<button type="button" class="fs-opt' + (x.k === cur ? ' on' : '') + '" data-fs-k="' + x.k + '" role="radio" aria-checked="' + (x.k === cur) + '">' +
        '<span class="fs-a" style="font-size:' + Math.round(17 * x.s) + 'px">가</span><small>' + x.n + '</small></button>';
    });
    h += '</div><div class="fs-preview"><div class="bubble k">대표님, 오늘 오후 3시에 학과 회의가 있습니다. 회의자료는 아침에 보내 드렸습니다.</div>' +
      '<div class="bubble me">고마워, 4시로 옮겨 줘</div></div>' +
      '<div class="sheet-hint">채팅·입력창·홈 카드·문서 보기 글에 적용됩니다. 이 폰에만 저장됩니다.</div>' +
      '<button type="button" class="sheet-btn" data-fs-close>닫기</button></div>';
    fsSheet.innerHTML = h;
    fsSheet.addEventListener('click', function (ev) {
      var b = ev.target.closest ? ev.target.closest('[data-fs-k]') : null;
      if (b) {
        var k = b.getAttribute('data-fs-k');
        fsSet(k);
        Array.prototype.forEach.call(fsSheet.querySelectorAll('[data-fs-k]'), function (x) {
          var on = x.getAttribute('data-fs-k') === k; x.classList.toggle('on', on); x.setAttribute('aria-checked', String(on));
        });
        return;
      }
      if (ev.target === fsSheet || (ev.target.closest && ev.target.closest('[data-fs-close]'))) closeFontSheet();
    });
    document.body.appendChild(fsSheet);
    fsSheet.style.display = 'flex';
  }
  if ($('fontBtn')) $('fontBtn').addEventListener('click', openFontSheet);
  if ($('kwFontRow')) $('kwFontRow').addEventListener('click', openFontSheet);

  /* ===================== 테마 토글 ===================== */
  if ($('themeToggle')) $('themeToggle').addEventListener('click', function () {
    var cur = document.documentElement.getAttribute('data-style') || 'dark';
    applyTheme(cur === 'dark' ? 'light' : 'dark');
  });

  /* ===================== 뒤로가기 ===================== */
  var toastEl = $('toast'), toastTimer = null;
  /* v9.10: 안내 글이 좁은 폭(폰 390px — 안내 상자 195px)에서 낱말 중간에 꺾이지 않게 한다. 낱말 안 글자 사이에 이음 문자(U+2060)를 넣어 띄어쓰기에서만 줄이 나뉜다.
   *   한 줄에 붙여 둘 두 낱말은 글에 \u00a0(줄이 나뉘지 않는 띄어쓰기)로 적는다. .toast 스타일은 그대로다 — 이번 판에서 새로 넣거나 고친 글에만 쓴다(v9.8 의 「위\u2060쪽」과 같은 방법). */
  function tw(s) { return String(s).replace(/([^ ])(?=[^ ])/g, '$1\u2060'); }
  var TOAST_AUTO_MS = 'on';   // v9.96(O-0854 B-2) 'off' 면 예전처럼 늘 1.8초
  function toastAutoMs(msg) {   // 20자까지 1.8초 · 넘는 글자 하나당 0.06초 · 최대 6초 (띄어쓰기는 세고 이음 문자 U+2060 은 세지 않는다)
    if (TOAST_AUTO_MS !== 'on') return 1800;
    var n = String(msg == null ? '' : msg).replace(/\u2060/g, '').length;
    return Math.min(6000, 1800 + Math.max(0, n - 20) * 60);
  }
  function toast(msg, ms, wide, up) {  // v10.3: up = S-Office 안내는 아래 도구줄 위에 띄움 · v6.7: ms(선택) — 긴 안내(설치 허용 등)는 더 오래 보이게. 기본 1.8초 그대로 · (O-0487) wide = 옷 이름이 든 긴 한 줄을 넓게(두 줄 안에 들게). 주지 않으면 예전 그대로
    if (!toastEl) return; toastEl.classList.remove('kfs-stale');
    toastEl.style.width = wide ? 'max-content' : ''; toastEl.style.maxWidth = wide ? '86vw' : '';   // 넓은 한 줄은 이 요소에만 값을 준다(styles.css 의 .toast 는 그대로 둔다)
    toastEl.textContent = msg; toastEl.style.display = 'block'; toastEl.classList.toggle('so-up', !!up);
    if (up) {   // v10.7: S-Office 안내는 아래 도구줄 바로 위 한 줄 띠(안내줄 자리)에 — 본문·도구줄·입력줄을 가리지 않는다. 화면 맨 아래에 있는 도구줄의 윗선을 찾아 띠의 아래 끝으로 삼는다(떠 있는 시트·뒷막은 건너뜀)
      var placeBand = function () {
        try {
          var vh = window.innerHeight, top = vh - 8, list = document.elementsFromPoint(Math.round(window.innerWidth / 2), vh - 6), k, e = null;
          for (k = 0; k < list.length; k++) { var q = list[k]; if (q === toastEl || !q.closest || !q.closest('#soRoot') || q.id === 'soRoot' || q.closest('.so-sheet-back,.so-sheet')) continue; e = q; break; }
          if (e) {
            while (e.parentElement && e.parentElement.id !== 'soRoot' && e.parentElement.getBoundingClientRect().height <= 130 && e.parentElement.getBoundingClientRect().bottom >= vh - 6) e = e.parentElement;
            if (!/so-main|so-body/.test(String(e.className))) top = Math.min(top, e.getBoundingClientRect().top);
          }
          var shs = document.querySelectorAll('.so-sheet'), q2; for (k = 0; k < shs.length; k++) { q2 = shs[k].getBoundingClientRect(); if (q2.height > 0 && q2.top < vh - 24 && q2.top > vh * 0.2) top = Math.min(top, q2.top); }   // 떠 있는 시트가 있으면 시트 위에 띄운다
          var clr = document.querySelectorAll('#soRoot .so-clear'), q3; for (k = 0; k < clr.length; k++) { q3 = clr[k].getBoundingClientRect(); if (q3.height > 0 && q3.top > vh * 0.4 && q3.bottom > vh * 0.5) top = Math.min(top, q3.top); }   // v10.7 다듬기: 도구줄 위에 붙은 「맥락 줄」(PPT)·시트 탭 줄·도구 줄(엑셀)도 안 가리게 그 위로
          toastEl.style.setProperty('--so-band-b', Math.max(0, Math.round(vh - top)) + 'px');
        } catch (x) { toastEl.style.setProperty('--so-band-b', '84px'); }
      };
      placeBand(); setTimeout(placeBand, 120); setTimeout(placeBand, 320);
    }
    requestAnimationFrame(function () { toastEl.classList.add('show'); });
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('show');
      setTimeout(function () { toastEl.style.display = 'none'; }, 250);
    }, ms || toastAutoMs(msg));   // v9.96(O-0854 B-2): 시간을 안 준 안내는 글자 수에 맞춰 — 짧은 글 1.8초 그대로
  }
  /* 녹음 화면에서 뒤로가기 → 갇히지 않게 선택지를 준다(2026-09-21):
   *   · [녹음 정지하고 나가기] → 정지(→ 완료 화면에서 제목·보내기)
   *   · [계속 녹음하며 나가기]  → 홈으로. 녹음은 백그라운드로 계속되고 빨간 배너로 표시
   *   · (취소=시트 닫기) → 녹음 화면 유지 */
  function openRecLeaveSheet() {
    openSheet(
      '녹음 중입니다',
      '녹음을 멈추지 않고 다른 화면으로 갈 수 있습니다. 화면을 옮겨도 녹음은 계속됩니다.',
      '녹음 끝내고 나가기',
      function () {   // 끝내기 → onAudio → onRecorded → 완료 화면
        if (!isRecording) return;
        isRecording = false; stopRecTimer(); updateRecIndicator();
        try { recorder.stop(); } catch (e) {}
      },
      null,
      { label: '계속 녹음하며 나가기', action: function () {
          showHome(); setStatus('녹음 중(백그라운드)', 'rec');
          toast('녹음은 계속되고 있습니다 — 아래 빨간 「녹음 중」을 누르면 녹음 화면으로 갑니다.');
        } }
    );
  }
  // v9.8: 녹음 화면에서 나가기 — 묻지 않는다. 녹음은 계속되고, 위쪽 띠·홈의 녹음 단추로 돌아온다.
  function leaveRecScreen() {
    showHome(); setStatus(recPaused ? '일시정지 중' : '녹음 중(백그라운드)', 'rec');
    if (recPaused) { toast('일시정지 중입니다. 위\u2060쪽 띠로 돌아옵니다.', 3500); return; }   // v10.52
    // 폰 폭(390px)에서 2줄 이내가 되게 짧게. 「위」와 「쪽」 사이에서 줄이 갈리지 않게 붙임표(U+2060)를 넣었다 → 「녹음은 계속됩니다. / 위쪽 띠로 돌아옵니다.」
    toast('녹음은 계속됩니다. 위\u2060쪽 띠로 돌아옵니다.', 3500);
  }
  function goBack() {
    if (window.MediaView && MediaView.isOpen()) { MediaView.back(); return true; }   // O-1370: 크게 보기 화면이 가장 위
    if (window.JarvisChat && JarvisChat.sheetOpen && JarvisChat.sheetOpen()) { JarvisChat.closeSheet(); return true; }   // O-1119: 자비스 방의 작은 창(상대 고르기·메뉴)이 열려 있으면 그것만 닫는다
    if (window.Skin && Skin.back && Skin.back()) return true;                  // O-1096: 겉모습 홈의 「모두」가 열려 있으면 그것만 닫는다(겉모습을 안 쓰면 늘 false)
    if (window.DocScan && DocScan.isOpen()) { DocScan.back(); return true; }   // O-0576: 문서 스캔 화면이 열려 있으면 그 화면만 닫는다(가장 위 덮개)
    if (fsSheet) { closeFontSheet(); return true; }                        // v8.4: 글자 크기 창
    if (window.TodayCard && TodayCard.closeWeather && TodayCard.closeWeather()) return true;   // v8.5(O-0169): 오늘 날씨 창
    if (document.querySelector('.shin-sheet')) { try { document.querySelector('.shin-sheet').remove(); } catch (e) {} return true; }   // v8.4: 공유 고르기 창(문서·녹음)
    if (window.GamesTab && GamesTab.isOpen && GamesTab.isOpen()) { try { GamesTab.back(); } catch (e) { try { GamesTab.close(); } catch (e2) {} } return true; }   // v9.83(O-0783): 게임 층 — 게임 안 「‹ 게임 고르기」 단계부터, 고르기 화면이면 층을 닫고 홈으로
    if (kProfile && isOpen(kProfile)) { closeKProfile(); return true; }   // v6.0: 케이 프로필 카드
    if (sheetEl && isOpen(sheetEl)) { closeSheet(); return true; }
    if ($('syncGate') && isOpen($('syncGate'))) { hideSyncGate(); return true; }   // PC 연동 암호창도 뒤로가기로 닫히게
    if (isOpen(modal)) { closeModal(); return true; }
    if (window.KVStage && KVStage.isOpen()) { KVStage.close(); return true; }   // O-0490: 케이 목소리 무대 화면 → 꾸미기 「설정」으로(예시 소리도 멈춘다)
    if (window.KGallery && KGallery.isOpen && KGallery.isOpen()) { KGallery.back(); return true; }   // O-0987: 케이 옷 사진 보기 → (확대 풀기 · 격자로 · 닫기) → 꾸미기 「옷」으로
    if (window.KFShow && KFShow.isOpen()) { KFShow.close(); return true; }      // O-0557: 케이 패션쇼 → 꾸미기 「옷」으로
    if (convoOn) { stopConvo(false); return true; }   // 연속 대화 중 뒤로 = 음성 대화 끝내기(화면 유지)
    if (chatRecording) { endListen('manualcancel'); return true; }   // 듣는 중 뒤로 = 이번 듣기 취소
    // 녹음 화면에서 뒤로 = 정지/계속 선택(예전엔 여기서 무조건 막혀 '먹통'이었음)
    if (isRecording && isOpen(recView)) { if (REC_ROAM_V2) leaveRecScreen(); else openRecLeaveSheet(); return true; }
    if (REC_ROAM_V2 && isOpen(recView)) { showHome(); setStatus('대기 중', 'idle'); return true; }      // 녹음이 시작되지 못한 채 남은 녹음 화면
    if (isOpen(recordedPanel) && pendingBlob && recCur && recCur.recovered && recFindApi()) { discardRecorded(); return true; }   // v9.10: 폰에 남아 있던 녹음을 연 화면 — 닫으면 목록으로 돌아간다
    if (isOpen(recordedPanel) && guardRecorded()) return true;                                          // v9.8: 아직 보내지 않은 녹음 — 한 번 묻는다
    if (isOpen($('rcbWrap'))) return rcbBack();      // v9.32: 영수증 묶음 화면
    if (rcbReturn && isOpen(resultWrap)) { rcbReturn = false; if (rcb && rcb.step === 'list') { openScreen($('rcbWrap')); rcbRender(); return true; } }   // v9.32: 확인 카드 → 묶음 목록
    if (isOpen(processing)) { showHome(); setStatus('대기 중', 'idle'); toast('정리는 뒤에서 계속됩니다 — 홈 「진행 중인 메모」에서 확인하십시오.'); return true; }
    // 문서 뷰어: 전체화면 → 뷰어 → 고르기 → 홈 순으로 한 단계씩 빠져나온다(docRoot는 고정 오버레이)
    if (chatFromDocs && isOpen(chatView)) {     // O-0548: 뷰어 [💬]로 온 채팅 → 보던 문서의 같은 쪽 · 같은 확대(수정 요청 화면이었으면 그 화면)로
      chatFromDocs = false; openScreen($('docsView'));
      try { if (window.SmartDocs && SmartDocs.resumeFromChat) SmartDocs.resumeFromChat(); } catch (e) {}
      return true;
    }
    if (window.SOffice && SOffice.isOpen && SOffice.isOpen()) { try { SOffice.back(); } catch (e) {} return true; }   // S-Office 화면(뒤로가기는 이 화면부터)
    if (window.SmartDocs && SmartDocs.isFullscreen && SmartDocs.isFullscreen()) { try { SmartDocs.closeFullscreen(); } catch (e) {} return true; }
    if (window.SmartDocs && SmartDocs.isViewerOpen && SmartDocs.isViewerOpen()) { try { SmartDocs.showPick(); } catch (e) {} return true; }
    if (isOpen($('docsView'))) { showHome(); setStatus('대기 중', 'idle'); return true; }
    if (isOpen($('ideasView'))) {      // v5.5: 아이디어 수첩 — 녹음 중이면 '멈추고 보내기'(잠결 아이디어 유실 방지), 아니면 홈
      if (ideaRecording) { stopIdeaRec(); toast('녹음을 멈추고 보냈습니다.'); return true; }
      showHome(); setStatus('대기 중', 'idle'); return true;
    }
    if (isOpen($('ordersView'))) {     // v5.8: 작업 현황 — 채팅에서 왔으면 채팅으로, 아니면 홈으로
      if (ordersFromChat) { ordersFromChat = false; openChat(); return true; }
      showHome(); setStatus('대기 중', 'idle'); return true;
    }
    if (isOpen($('kWardrobeView'))) { closeKWardrobe(); return true; }   // v6.0: 케이 꾸미기 → 온 곳으로
    if (isOpen($('starsView'))) {      // v8.3: 저장한 답 — 채팅 머리줄에서 왔으면 채팅으로, 아니면 홈으로
      if (starsFromChat) { starsFromChat = false; openChat(); return true; }
      showHome(); setStatus('대기 중', 'idle'); return true;
    }
    if (isOpen($('remindersView'))) { showHome(); setStatus('대기 중', 'idle'); return true; }   // v8.3: 예약한 알림
    if (isOpen($('meetingsView'))) {   // v5.2: 상세 열려 있으면 목록으로, 아니면 홈으로
      if (meetingsDetailOpen) { showMeetingsList(); moRefreshList(); return true; }
      showHome(); setStatus('대기 중', 'idle'); return true;
    }
    if (isOpen($('healthView')) && window.HealthTab && HealthTab.back && HealthTab.back()) return true;   // v9.4(O-0344): 지난 날짜 고치는 중 → 기록 보기 목록으로
    if (isOpen($('achView'))) {        // O-0684 v9.59: 실적 — 열린 창·검색어부터 닫고, 더 닫을 게 없으면 홈으로
      if (window.AchTab && AchTab.back && AchTab.back()) return true;
      showHome(); setStatus('대기 중', 'idle'); return true;
    }
    if (isOpen($('albumView'))) {      // O-0720 v9.69: 사진첩 — 큰 보기·열린 창부터 닫고, 더 닫을 게 없으면 홈으로
      if (window.AlbumTab && AlbumTab.back && AlbumTab.back()) return true;
      showHome(); setStatus('대기 중', 'idle'); return true;
    }
    if (isOpen($('mangaView'))) {      // v10.27(O-0950): 만화 — 읽기 화면 → 회차 목록 → 서재 순으로 한 단계씩, 더 닫을 게 없으면 홈으로
      if (window.MangaTab && MangaTab.back && MangaTab.back()) return true;
      showHome(); setStatus('대기 중', 'idle'); return true;
    }
    if (isOpen($('hubView'))) { showHome(); setStatus('대기 중', 'idle'); return true; }   // v9.76: 업무 앱 목록 — 열린 창이 없다, 뒤로 = 홈으로
    if (isOpen($('pcView'))) {         // O-0755 v9.75: PC 상태 — 열린 확인 시트부터 닫고, 더 닫을 게 없으면 홈으로
      if (window.PcStatus && PcStatus.back && PcStatus.back()) return true;
      showHome(); setStatus('대기 중', 'idle'); return true;
    }
    if (isOpen($('payView'))) {        // v10.17: 급여 — 열린 세부 창부터 닫고, 더 닫을 게 없으면 홈으로
      if (window.PayTab && PayTab.back && PayTab.back()) return true;
      showHome(); setStatus('대기 중', 'idle'); return true;
    }
    if (isOpen($('creditView'))) {     // O-1300 v10.68: 크레딧 채팅 방 — 뒤로 = 홈
      showHome(); setStatus('대기 중', 'idle'); return true;
    }
    if (isOpen($('codexView'))) {      // O-1368: 코덱스 방 — 뒤로 = 홈(입력 바가 열려 있으면 닫는다)
      try { if (window.SmartNativeInput && SmartNativeInput.close) SmartNativeInput.close('codex'); } catch (e) {}
      showHome(); setStatus('대기 중', 'idle'); return true;
    }
    if (isOpen($('jarvisView'))) {     // O-1119 v10.62: 자비스 방 — 뒤로 = 케이 채팅(상대를 바꾸기 전 화면)
      if (document.documentElement.getAttribute('data-jventry') === 'on') {   // O-1292 v10.66: 입구가 홈에 있으면 뒤로 = 홈(작은 창이 열려 있으면 그것만 닫는다)
        if (window.JarvisChat && JarvisChat.sheetOpen && JarvisChat.sheetOpen()) { JarvisChat.closeSheet(); return true; }
        showHome(); setStatus('대기 중', 'idle'); return true;
      }
      if (window.JarvisChat && JarvisChat.back && JarvisChat.back()) return true;
      showHome(); setStatus('대기 중', 'idle'); return true;
    }
    if (isOpen($('promoView'))) {      // O-0684 v9.62: 승진 — 열린 날짜 창·부문 상세부터 닫고, 더 닫을 게 없으면 홈으로
      if (window.PromoTab && PromoTab.back && PromoTab.back()) return true;
      showHome(); setStatus('대기 중', 'idle'); return true;
    }
    if (isOpen(filePanel) && filePanelFromChat) { filePanelFromChat = false; pendingFiles = []; pendingKind = null; openChat(); return true; }   // (O-0176) 채팅 ＋ 에서 왔으면 채팅으로
    if (isOpen(recPrep) || isOpen(recordedPanel) || isOpen(filePanel) || isOpen(searchPanel) || isOpen(resultWrap) || isOpen(chatView) || isOpen($('lockerView')) || isOpen($('healthView'))) {
      // v9.8: 녹음 중(또는 보내지 않은 녹음이 남아 있는 동안)에는 붙여 둔 회의자료를 지우지 않는다 — 다른 화면을 보고 돌아와도 완료 화면까지 이어진다
      if (!(REC_ROAM_V2 && (isRecording || pendingBlob))) pendingMaterials = [];
      showHome(); setStatus('대기 중', 'idle'); stopLockerSync(); return true;
    }
    return false;
  }
  Array.prototype.forEach.call(document.querySelectorAll('[data-back]'), function (b) {
    b.addEventListener('click', function () { goBack(); });
  });
  var backExitArmed = false, backExitTimer = null;
  if (window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.App) {
    // v5.2(A): 앱이 포그라운드로 돌아오면 쌓인 OS 알림/앱아이콘 배지를 정리한다(읽었으니 사라지게).
    Capacitor.Plugins.App.addListener('appStateChange', function (st) {
      if (st && st.isActive) clearDeliveredNotifications();
    });
    Capacitor.Plugins.App.addListener('backButton', function () {
      if (window.KIntro && KIntro.active()) { KIntro.skip(); return; }   // (O-0116) 시작 인사 중 뒤로 = 건너뛰기(앱 종료 아님)
      if (goBack()) return;
      // 녹음이 백그라운드로 살아있는데 홈에서 뒤로 = 앱 종료 대신 녹음 화면으로(실수로 녹음 유실 방지)
      if (isRecording) {
        // v9.8: 홈에 그대로 둔다(예전에는 녹음 화면으로 보내, 「뒤로」를 누를 때마다 홈↔녹음 화면을 오갔다)
        if (REC_ROAM_V2) { toast(recPaused ? '일시정지 중입니다. 앱에서 나가시려면 홈 버튼을 눌러 주십시오.' : '녹음은 계속됩니다. 앱에서 나가시려면 홈 버튼을 눌러 주십시오.', 3500); return; }
        openScreen(recView); toast('녹음 중입니다 — 녹음을 끝낸 뒤 나가 주십시오.'); return;
      }
      if (backExitArmed) { try { Capacitor.Plugins.App.exitApp(); } catch (e) {} }
      else {
        backExitArmed = true; toast('한 번 더 누르면 나갑니다');
        if (backExitTimer) clearTimeout(backExitTimer);
        backExitTimer = setTimeout(function () { backExitArmed = false; }, 2000);
      }
    });
  }

  /* ===================== 💡 아이디어 수첩 → 활용 제안 (v5.5, 2026-09-24) =====================
   * 대표님 지시: 자려고 눕거나 막 깼을 때·문득 떠오를 때 폰에 말하면, 그걸 바탕으로 활용(프로그램·자동화·
   *   문서·교육·연구·보관) 제안을 받아 삶을 편하게.
   * 흐름: 큰 버튼 한 번 = 즉시 녹음(준비화면 없음) → 다시 누르면 정지·즉시 전송.  글로 적어도 됨.
   *   · 음성: OfficeBridge.send(memo{kind:'idea'}, blob) — v5.1 안전 업로드 그대로(원본 선영속,
   *     폰 원본 삭제는 서버 status==='done' 확인 뒤 dropPending).
   *   · 글  : OfficeBridge.sendIdeaText.
   *   · PC 워커 idea_worker.py 가 전사(원문 먼저 저장) → 활용 제안서(summary_json.idea) → 알림.
   *   · 목록: list_ideas(연동암호 게이트) — 서버가 단일 소스, 아직 서버에 없는 것만 로컬 목록으로 보탠다.
   *   · 결정: [진행해줘](추천안 또는 고른 방향)/[보류] → set_idea_decision. 진행해줘는 소장 K 채팅으로도 전달.
   * ⚠️ confirm() 금지 → openSheet. 새 화면은 SUBS·goBack 에 등록됨. 새 backdrop-filter 없음. */
  var ideasView = $('ideasView'), ideaList = $('ideaList'), ideaFilterEl = $('ideaFilter');
  var ideaRecBtn = $('ideaRecBtn'), ideaRecLabel = $('ideaRecLabel'), ideaRecHint = $('ideaRecHint');
  var ideaInput = $('ideaInput'), ideaSendBtn = $('ideaSend');
  var IDEA_LOCAL_KEY = 'smart_ideas_local';
  var IDEA_STUCK_MS = 10 * 60 * 1000;          // 보냈는데 서버에 행이 10분째 없으면 '전송 실패'로(v5.1 STUCK_MS 와 동일 근거)
  var IDEA_MAX_REC_MS = 5 * 60 * 1000;         // 한 번에 최대 5분(잠결에 켜둔 채 잠드는 것 방지)
  var IDEA_TAGS = { app: '💻앱', auto: '⚙️자동화', doc: '📄문서', edu: '🎓교육', research: '🔬연구', keep: '📌보관' };
  var IDEA_TAG_ORDER = ['app', 'auto', 'doc', 'edu', 'research', 'keep'];
  var ideaRows = [], ideaFilter = 'all', ideaPollTimer = null, ideaLoading = false;
  var ideaRecorder = null, ideaRecording = false, ideaRecCancel = false, ideaRecStart = 0, ideaRecTick = null, ideaRecAuto = null;

  function loadIdeaLocal() { try { var a = JSON.parse(localStorage.getItem(IDEA_LOCAL_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function saveIdeaLocal(a) { try { localStorage.setItem(IDEA_LOCAL_KEY, JSON.stringify((a || []).slice(-100))); } catch (e) {} }
  function upsertIdeaLocal(rec) {
    var a = loadIdeaLocal(), i;
    for (i = 0; i < a.length; i++) if (a[i].id === rec.id) { a[i] = Object.assign({}, a[i], rec); saveIdeaLocal(a); return; }
    a.push(rec); saveIdeaLocal(a);
  }
  function removeIdeaLocal(id) { saveIdeaLocal(loadIdeaLocal().filter(function (x) { return x.id !== id; })); }
  function ideaSentToast() {
    toast('보냈습니다 — 몇 분 안에 제안서를 보내 드리겠습니다');
  }

  /* ---- 화면 열기 / 서버 목록 ---- */
  function openIdeas() {
    openScreen(ideasView);
    renderIdeas();
    refreshIdeas(false);
    startIdeaPoll();
  }
  function startIdeaPoll() {
    if (ideaPollTimer) return;
    ideaPollTimer = setInterval(function () {
      if (!isOpen(ideasView)) { clearInterval(ideaPollTimer); ideaPollTimer = null; return; }
      var busy = loadIdeaLocal().length || ideaRows.some(function (r) { return r.status !== 'done'; });
      if (busy) refreshIdeas(true);
    }, 15000);
  }
  // silent=true: 암호 없으면 조용히 넘어감(시작 시 원본 정리용). false: 암호 게이트를 띄움.
  function refreshIdeas(silent) {
    if (!(window.OfficeBridge && OfficeBridge.listIdeas)) return;
    var pass = getSyncPass();
    if (!pass) {
      if (!silent && isOpen(ideasView)) showSyncGate(true, '아이디어 목록을 보려면 PC 연동 암호를 입력해 주십시오.');
      renderIdeas(); return;
    }
    if (ideaLoading) return; ideaLoading = true;
    OfficeBridge.listIdeas(100, pass).then(function (rows) {
      ideaLoading = false;
      ideaRows = Array.isArray(rows) ? rows : [];
      var onServer = {};
      ideaRows.forEach(function (r) {
        onServer[r.id] = true;
        if (r.status === 'done') OfficeBridge.dropPending(r.id);   // ★ PC 정리 확인 뒤에만 폰 원본 삭제(v5.1 규약)
      });
      // 로컬 목록 정리: 서버에 올라간 것은 서버 목록이 보여주므로 로컬 표시를 뗀다(원본 삭제는 위 done 조건만).
      var now = Date.now(), changed = false;
      var a = loadIdeaLocal().filter(function (x) {
        if (onServer[x.id]) { changed = true; return false; }
        if (x.status === 'sent' && now - (x.ts || now) > IDEA_STUCK_MS) {   // 보냈다는데 서버에 없음 → 실패로
          x.status = 'failed'; x.err = 'PC가 받지 못했습니다(전송이 서버까지 도달하지 못함).'; changed = true;
          if (x.input === 'voice') OfficeBridge.markResendable(x.id);
        }
        return true;
      });
      if (changed) saveIdeaLocal(a);
      renderIdeas();
    }).catch(function (e) {
      ideaLoading = false;
      if (e && e.badpass) {
        setSyncPass('');
        if (!silent && isOpen(ideasView)) showSyncGate(true, '암호가 맞지 않습니다. 다시 입력해 주십시오.');
      } else if (!silent) toast('아이디어 목록을 불러오지 못했습니다. 잠시 후 다시 시도합니다.');
      renderIdeas();
    });
  }

  /* ---- 그리기 ---- */
  function ideaOf(r) { return (r && r.summary_json && r.summary_json.idea) || null; }
  function ideaWhen(ts) {
    var d = new Date(ts); if (isNaN(d.getTime())) return '';
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function ideaStatus(r) {   // [라벨, 클래스]
    var sj = r.summary_json || {}, idea = ideaOf(r);
    if (idea) {
      if (sj.decision === 'go') return ['진행 요청', 'go'];
      if (sj.decision === 'hold') return ['보류', ''];
      return ['제안완료', 'done'];
    }
    if (r.status === 'done') return [sj.retry ? '제안 재시도 중' : '제안 실패', sj.retry ? 'wait' : 'err'];
    return ['정리중', 'wait'];
  }
  function renderIdeaFilter(rows) {
    if (!ideaFilterEl) return;
    var cnt = {}; IDEA_TAG_ORDER.forEach(function (k) { cnt[k] = 0; });
    rows.forEach(function (r) { var i = ideaOf(r); (i && i.tags || []).forEach(function (t) { if (cnt[t] != null) cnt[t]++; }); });
    var html = '<button class="chip' + (ideaFilter === 'all' ? ' on' : '') + '" data-if="all">전체 ' + rows.length + '</button>';
    IDEA_TAG_ORDER.forEach(function (k) {
      if (!cnt[k] && ideaFilter !== k) return;
      html += '<button class="chip' + (ideaFilter === k ? ' on' : '') + '" data-if="' + k + '">' + IDEA_TAGS[k] + ' ' + cnt[k] + '</button>';
    });
    ideaFilterEl.innerHTML = rows.length ? html : '';
    Array.prototype.forEach.call(ideaFilterEl.querySelectorAll('[data-if]'), function (b) {
      b.addEventListener('click', function () { ideaFilter = b.getAttribute('data-if'); renderIdeas(); });
    });
  }
  function renderIdeaCard(r, local) {
    var idea = ideaOf(r), sj = r.summary_json || {}, st, said;
    if (local) {
      st = r.status === 'failed' ? ['전송 실패', 'err'] : (r.status === 'sending' ? ['보내는 중', 'wait'] : ['정리중', 'wait']);
      said = r.input === 'text' ? (r.text || '') : '(말씀하신 녹음 — PC에서 받아쓰는 중입니다)';
    } else {
      st = ideaStatus(r);
      said = [r.transcript || '', r.note || ''].filter(function (x) { return x && x.trim(); }).join('\n');
      if (!said) said = (r.status === 'done') ? '(인식된 말이 없습니다)' : '(PC에서 받아쓰는 중입니다)';
    }
    var title = (idea && idea.title) || (said && said.charAt(0) !== '(' ? said.slice(0, 22) + (said.length > 22 ? '…' : '') : '아이디어');
    var h = '<div class="card idea-item" data-iid="' + esc(r.id) + '">';
    h += '<div class="idea-head"><b>' + esc(title) + '</b><span class="idea-st ' + st[1] + '">' + esc(st[0]) + '</span></div>';
    h += '<div class="idea-when">' + esc(ideaWhen(local ? r.ts : r.created_at)) + (local && r.input === 'voice' ? ' · 🎤' : '') + '</div>';
    if (idea && idea.tags && idea.tags.length) {
      h += '<div class="idea-tags">' + idea.tags.map(function (t) { return '<span class="idea-tag">' + esc(IDEA_TAGS[t] || t) + '</span>'; }).join('') + '</div>';
    }
    // 말한 내용(전사) — 제안이 있으면 접어서, 없으면 펼쳐서
    if (idea) h += '<details><summary>말씀하신 내용 보기</summary><div class="idea-said">' + esc(said) + '</div></details>';
    else h += '<div class="idea-said">' + esc(said) + '</div>';
    if (idea) {
      var pick = idea.pick || 0, chosen = (sj.decision === 'go' && sj.choice != null) ? sj.choice : null;
      h += '<div class="idea-body"><b>핵심</b> ' + esc(idea.summary || '') + '</div>';
      (idea.uses || []).forEach(function (u, i) {
        h += '<div class="idea-use' + (i === pick ? ' pick' : '') + '">' +
             ((i === pick || chosen === i) ? '<div class="u-b">' + (i === pick ? '<span class="idea-st go">★ 소장 추천</span> ' : '') +
               (chosen === i ? '<span class="idea-st done">진행 요청함</span>' : '') + '</div>' : '') +
             '<div class="u-h">' + (i + 1) + ') ' + esc(u.tag || IDEA_TAGS[u.cat] || '') + ' ' + esc(u.what || '') + '</div>' +
             '<div class="u-t">' + esc(u.how || '') + '</div>' +
             (u.effect ? '<div class="u-e">→ ' + esc(u.effect) + '</div>' : '') +
             (i !== pick ? '<button class="btn ghost sm" data-igo="' + i + '">이 방향으로 진행</button>' : '') +
             '</div>';
      });
      h += '<div class="idea-meta">👍 <b>소장 추천 ' + (pick + 1) + '번</b> — ' + esc(idea.pick_reason || '') +
           '<br>난이도 ' + esc(idea.difficulty || '') + ' · 예상 ' + esc(idea.effort || '') + '</div>';
      if ((idea.links && idea.links.length) || idea.related_note) {
        h += '<div class="idea-meta">🔗 ' + (idea.links && idea.links.length ? '「' + esc(idea.links.join(', ')) + '」과 연결됨' + (idea.related_note ? ' — ' : '') : '') + esc(idea.related_note || '') + '</div>';
      }
      if (idea.clarify) h += '<div class="idea-meta">❓ ' + esc(idea.clarify) + '</div>';
      h += '<div class="idea-actions">' +
           '<button class="btn primary" data-igo="' + pick + '">진행해줘</button>' +
           '<button class="btn ghost" data-ihold="1">보류</button></div>';
    } else if (!local && r.status === 'done' && r.error) {
      h += '<div class="idea-meta">⚠️ ' + esc(r.error) + '</div>';
    } else if (local && r.status === 'failed') {
      h += '<div class="idea-meta">⚠️ ' + esc(r.err || '전송하지 못했습니다. 폰에 안전하게 보관돼 있습니다.') + '</div>' +
           '<div class="idea-actions"><button class="btn primary" data-iresend="1">다시 보내기</button></div>';
    } else if (!local && r.progress_msg) {
      h += '<div class="idea-meta">⏳ ' + esc(r.progress_msg) + '</div>';
    }
    h += '<div class="idea-actions end"><button class="btn ghost idea-del" data-idel="1"><svg><use href="#i-trash"/></svg>삭제</button></div>';
    h += '</div>';
    return h;
  }
  function renderIdeas() {
    if (!ideaList) return;
    var onServer = {}; ideaRows.forEach(function (r) { onServer[r.id] = true; });
    var locals = loadIdeaLocal().filter(function (x) { return !onServer[x.id]; }).sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
    renderIdeaFilter(ideaRows);
    var rows = ideaFilter === 'all' ? ideaRows : ideaRows.filter(function (r) { var i = ideaOf(r); return i && (i.tags || []).indexOf(ideaFilter) !== -1; });
    var html = '';
    if (ideaFilter === 'all') locals.forEach(function (x) { html += renderIdeaCard(x, true); });
    rows.forEach(function (r) { html += renderIdeaCard(r, false); });
    if (!html) {
      html = !getSyncPass()
        ? '<p class="empty-note">아이디어 목록을 보려면 PC 연동 암호가 필요합니다.</p>'
        : '<p class="empty-note">' + (ideaFilter === 'all' ? '떠오른 생각을 말하거나 적어 보십시오.<br>제가 어떻게 활용할지 제안해 드리겠습니다.' : '이 갈래의 아이디어가 아직 없습니다.') + '</p>';
    }
    ideaList.innerHTML = html;
    Array.prototype.forEach.call(ideaList.querySelectorAll('[data-iid]'), function (card) {
      var id = card.getAttribute('data-iid');
      Array.prototype.forEach.call(card.querySelectorAll('[data-igo]'), function (b) {
        b.addEventListener('click', function () { decideIdea(id, 'go', parseInt(b.getAttribute('data-igo'), 10) || 0); });
      });
      var hb = card.querySelector('[data-ihold]'); if (hb) hb.addEventListener('click', function () { decideIdea(id, 'hold', null); });
      var rb = card.querySelector('[data-iresend]'); if (rb) rb.addEventListener('click', function () { resendIdea(id); });
      var db = card.querySelector('[data-idel]'); if (db) db.addEventListener('click', function () { deleteIdea(id); });
    });
  }

  /* ---- 보내기: 음성 ---- */
  function ensureIdeaRecorder() {
    if (ideaRecorder) return ideaRecorder;
    ideaRecorder = new RecordingModule({
      kind: 'idea',                      // v9.8
      onStatus: function (s) { if (s === 'error') resetIdeaRecUI(); },
      onError: function (m) { toast('🎤 ' + m); resetIdeaRecUI(); },
      onAudio: function (blob) { onIdeaAudio(blob); }
    });
    return ideaRecorder;
  }
  function setIdeaRecUI(on) {
    if (ideaRecBtn) { ideaRecBtn.classList.toggle('stop', on); ideaRecBtn.classList.toggle('pulsing', on); }
    var ic = $('ideaRecIcon'); if (ic) ic.innerHTML = '<use href="#' + (on ? 'i-stop' : 'i-mic') + '"/>';
    if (ideaRecLabel) ideaRecLabel.textContent = on ? '듣고 있습니다 00:00' : '눌러서 말하기';
    if (ideaRecHint) ideaRecHint.textContent = on ? '다 말씀하셨으면 한 번 더 누르십시오 — 바로 보냅니다' : '한 번 누르면 바로 녹음, 다시 누르면 보냅니다';
  }
  function resetIdeaRecUI() {
    ideaRecording = false;
    if (ideaRecTick) { clearInterval(ideaRecTick); ideaRecTick = null; }
    if (ideaRecAuto) { clearTimeout(ideaRecAuto); ideaRecAuto = null; }
    setIdeaRecUI(false);
  }
  function startIdeaRec() {
    if (ideaRecording) return;
    if (isRecording) { toast(REC_ROAM_V2 ? '회의 녹음 중에는 말로 남길 수 없습니다. 글로 적어 주십시오.' : '회의 녹음이 진행 중입니다. 먼저 마쳐 주십시오.', REC_ROAM_V2 ? 3200 : 0); return; }
    if (chatRecording) { toast('케이와 음성 대화 중입니다. 먼저 마쳐 주십시오.'); return; }
    if (!RecordingModule.isSupported()) { toast('이 기기에서는 녹음을 쓸 수 없습니다. 글로 적어 주십시오.'); return; }
    var r = ensureIdeaRecorder();
    ideaRecCancel = false; ideaRecording = true; ideaRecStart = Date.now();
    setIdeaRecUI(true);
    ideaRecTick = setInterval(function () {
      if (ideaRecLabel) ideaRecLabel.textContent = '듣고 있습니다 ' + fmtSec((Date.now() - ideaRecStart) / 1000);
    }, 500);
    ideaRecAuto = setTimeout(function () { if (ideaRecording) { toast('5분이 지나 자동으로 보냈습니다.'); stopIdeaRec(); } }, IDEA_MAX_REC_MS);
    try { r.start(); } catch (e) { toast('녹음을 시작하지 못했습니다.'); resetIdeaRecUI(); }
  }
  function stopIdeaRec() {
    if (!ideaRecording) return;
    resetIdeaRecUI();
    if (ideaRecLabel) ideaRecLabel.textContent = '보내는 중…';
    try { ideaRecorder.stop(); } catch (e) { toast('녹음을 끝내지 못했습니다.'); setIdeaRecUI(false); }
  }
  function onIdeaAudio(blob) {
    setIdeaRecUI(false);
    if (ideaRecCancel) { ideaRecCancel = false; return; }
    var dur = (ideaRecorder && ideaRecorder.lastDurationMs) || 0;
    if (!blob || (blob.size || 0) < 1200 || (dur && dur < 700)) { toast('너무 짧습니다. 버튼을 누르고 말씀한 뒤 다시 눌러 주십시오.'); return; }
    var t = now();
    var memo = { id: OfficeBridge.uuid(), token: OfficeBridge.token(), title: '아이디어', kind: 'idea',
                 ext: OfficeBridge.extFromBlob(blob), date: t.date, time: t.time, materials: [] };
    upsertIdeaLocal({ id: memo.id, token: memo.token, ts: Date.now(), input: 'voice', status: 'sending' });
    renderIdeas();
    OfficeBridge.send(memo, blob).then(function () {
      upsertIdeaLocal({ id: memo.id, status: 'sent', ts: Date.now() });
      renderIdeas(); ideaSentToast(); startIdeaPoll();
    }).catch(function (e) {
      upsertIdeaLocal({ id: memo.id, status: 'failed', err: '전송 실패(인터넷 확인). 녹음은 폰에 안전하게 보관돼 있습니다 — 연결되면 자동으로 다시 보냅니다.' });
      renderIdeas(); toast('⚠️ 전송 실패 — 녹음은 폰에 보관됐습니다. 인터넷이 되면 자동으로 다시 보냅니다.');
    });
  }
  if (ideaRecBtn) ideaRecBtn.addEventListener('click', function () {
    if (ideaRecording) stopIdeaRec(); else startIdeaRec();
  });

  /* ---- 보내기: 글 ---- */
  function sendIdeaTextUI(text, reuseId, reuseTok) {
    var id = reuseId || OfficeBridge.uuid(), tok = reuseTok || OfficeBridge.token();
    upsertIdeaLocal({ id: id, token: tok, ts: Date.now(), input: 'text', text: text, status: 'sending' });
    renderIdeas();
    return OfficeBridge.sendIdeaText({ id: id, token: tok, note: text }).then(function () {
      upsertIdeaLocal({ id: id, status: 'sent', ts: Date.now() });
      renderIdeas(); ideaSentToast(); startIdeaPoll();
    }).catch(function () {
      upsertIdeaLocal({ id: id, status: 'failed', err: '전송 실패(인터넷 확인). 적으신 글은 폰에 남아 있습니다.' });
      renderIdeas(); toast('⚠️ 전송 실패 — 글은 남아 있습니다. [다시 보내기]를 눌러 주십시오.');
    });
  }
  if (ideaSendBtn) ideaSendBtn.addEventListener('click', function () {
    var text = ((ideaInput && ideaInput.value) || '').trim();
    if (!text) { toast('아이디어를 적어 주십시오.'); return; }
    if (ideaInput) ideaInput.value = '';
    sendIdeaTextUI(text.slice(0, 4000));
  });
  function resendIdea(id) {
    var x = null; loadIdeaLocal().forEach(function (e) { if (e.id === id) x = e; });
    if (!x) return;
    if (x.input === 'text') { sendIdeaTextUI(x.text || '', x.id, x.token); return; }
    upsertIdeaLocal({ id: id, status: 'sending', ts: Date.now() }); renderIdeas();
    OfficeBridge.markResendable(id).then(function () {
      return OfficeBridge.flush();                                // 보존 원본(IndexedDB)을 같은 id 로 재전송
    }).then(function () {
      // flush 는 건별 실패를 삼키므로 여기선 'sent'로 두고, 10분 안에 서버에 안 보이면 refreshIdeas 가 다시 '실패'로 돌린다.
      upsertIdeaLocal({ id: id, status: 'sent', ts: Date.now() }); renderIdeas(); startIdeaPoll();
      setTimeout(function () { refreshIdeas(true); }, 4000);
    }).catch(function () {
      upsertIdeaLocal({ id: id, status: 'failed' }); renderIdeas(); toast('아직 보내지 못했습니다. 잠시 후 다시 눌러 주십시오.');
    });
  }

  /* ---- 결정: [진행해줘]/[보류] ---- */
  function findIdeaRow(id) { for (var i = 0; i < ideaRows.length; i++) if (ideaRows[i].id === id) return ideaRows[i]; return null; }
  function decideIdea(id, decision, choice) {
    var r = findIdeaRow(id), idea = ideaOf(r); if (!r || !idea) return;
    var pass = getSyncPass();
    if (!pass) { showSyncGate(true, 'PC 연동 암호를 입력해 주십시오.'); return; }
    var u = (idea.uses || [])[choice || 0] || {};
    var doIt = function () {
      OfficeBridge.setIdeaDecision(id, decision, decision === 'go' ? (choice || 0) : null, getSyncPass()).then(function (ok) {
        if (!ok) { toast('저장하지 못했습니다(아직 정리 전일 수 있습니다).'); return; }
        r.summary_json = Object.assign({}, r.summary_json || {}, { decision: decision, choice: decision === 'go' ? (choice || 0) : null });
        renderIdeas();
        if (decision === 'hold') { toast('보류로 표시했습니다.'); return; }
        forwardIdeaToK(r, idea, choice || 0);
      }).catch(function (e) {
        if (e && e.badpass) { setSyncPass(''); showSyncGate(true, '암호가 맞지 않습니다. 다시 입력해 주십시오.'); }
        else toast('저장에 실패했습니다. 잠시 후 다시 시도해 주십시오.');
      });
    };
    if (decision !== 'go') { doIt(); return; }
    openSheet('이 방향으로 진행할까요?',
      (choice + 1) + ') ' + (u.tag || '') + ' ' + (u.what || '') + '\n저에게 채팅으로 전달됩니다. 계획을 먼저 정리해 여쭙겠습니다.',
      '진행해줘', doIt);
    if (sheetConfirm) { sheetConfirm.classList.remove('danger'); var _u = sheetConfirm.querySelector('use'); if (_u) _u.setAttribute('href', '#i-check'); }   // 긍정 동작이라 휴지통·빨강 대신 ✓
  }
  // 진행해줘 → 소장 K 채팅으로 전달(대표님 이름으로 보내는 채팅 1건). 실패해도 결정 저장은 이미 끝남.
  function forwardIdeaToK(r, idea, choice) {
    var u = (idea.uses || [])[choice] || {};
    var said = [r.transcript || '', r.note || ''].filter(function (x) { return x && x.trim(); }).join(' ').slice(0, 300);
    var text = '💡 [아이디어 진행 요청] 「' + (idea.title || '아이디어') + '」\n' +
               '진행할 방향: ' + (choice + 1) + ') ' + (u.tag || '') + ' ' + (u.what || '') + ' — ' + (u.how || '') + '\n' +
               (choice !== (idea.pick || 0) ? '(소장 추천은 ' + ((idea.pick || 0) + 1) + '번이었지만 이 방향으로 골랐습니다)\n' : '') +
               '말한 내용: ' + said + '\n' +
               '소장님, 바로 만들지 말고 먼저 진행 계획(범위·일정·제가 승인할 것)을 정리해서 알려 주십시오.';
    try {
      var cid = OfficeBridge.uuid(), tok = OfficeBridge.token();
      chatMsgs.push({ role: 'me', text: text, ts: Date.now(), id: cid, token: tok, answered: false });
      saveChatMsgs(); renderChat();
      OfficeBridge.sendChat(cid, tok, chatThread, text, { speak: false }).then(function () {
        startChatReconcile();
        toast('진행 요청을 보냈습니다. 채팅에서 제 답을 확인하십시오.');
      }).catch(function () {
        var m = findMsg(cid); if (m) m.answered = true;
        saveChatMsgs(); renderChat();
        toast('결정은 저장됐지만 저에게 전달되지 않았습니다. 채팅으로 한 번 말씀해 주십시오.');
      });
    } catch (e) { toast('결정은 저장됐습니다. 저에게는 채팅으로 한 번 말씀해 주십시오.'); }
  }

  /* ---- 삭제(소프트삭제 hide_memo 재사용 · 복구 가능) ---- */
  function deleteIdea(id) {
    var isLocal = !findIdeaRow(id);
    openSheet('이 아이디어를 지울까요?',
      isLocal ? '아직 PC로 보내지 못한 아이디어입니다. 지우면 폰에 보관된 원본도 함께 지워집니다.'
              : '목록에서 사라집니다. 소프트삭제라 서버 원본은 남아 있어(복구 가능) 안심하셔도 됩니다.',
      '삭제', function () {
        if (isLocal) { removeIdeaLocal(id); OfficeBridge.dropPending(id); renderIdeas(); toast('지웠습니다.'); return; }
        var pass = getSyncPass();
        if (!pass) { showSyncGate(true, '삭제하려면 PC 연동 암호를 입력해 주십시오.'); return; }
        OfficeBridge.hideMemo(id, pass).then(function () {
          ideaRows = ideaRows.filter(function (x) { return x.id !== id; });
          OfficeBridge.dropPending(id);                             // 폰에 남은 원본(있으면)도 정리
          removeIdeaLocal(id); renderIdeas(); toast('지웠습니다.');
        }).catch(function (e) {
          if (e && e.badpass) { setSyncPass(''); showSyncGate(true, '암호가 맞지 않습니다. 다시 입력해 주십시오.'); }
          else toast('삭제에 실패했습니다. 잠시 후 다시 시도해 주십시오.');
        });
      });
  }

  if ($('btnIdeas')) $('btnIdeas').addEventListener('click', openIdeas);
  // v9.25: 홈 도구 칸 — SCAN_TAB 'on' = 회의록·문서 뷰어·건강·스캔·명함 검색·공유함(아이디어 칸은 홈에서만 숨김, 화면·알림 길은 그대로) / 'off' = v9.24 와 같은 6칸
  (function () {
    var grid = $('homeTools'); if (!grid) return;
    var on = scanTabOn(), sub = grid.querySelector('.tools-sub');
    var ids = on ? ['btnMeetings', 'btnDocs', 'btnHealth', 'btnScanTab', 'btnSearchToggle', 'btnLocker']
                 : ['btnMeetings', 'btnDocs', 'btnHealth', 'btnLocker', 'btnIdeas', 'btnSearchToggle'];
    ids.forEach(function (id) { var b = $(id); if (b && sub) grid.insertBefore(b, sub); });
    if ($('btnScanTab')) {
      $('btnScanTab').style.display = on ? '' : 'none'; $('btnScanTab').addEventListener('click', openCameraTab);
      // v9.29(O-0607): 새 카메라를 쓸 수 있으면 칸 이름이 「카메라」(문서·영수증·사진) + 「새로」. 못 쓰면 예전 「스캔」 그대로(스위치 off·PC판)
      if (silentTabOn()) {
        var tb = $('btnScanTab'), nm = tb.querySelector('b'), sm = tb.querySelector('small');
        if (nm) nm.textContent = '카메라'; if (sm) sm.textContent = SCAN_CARD === 'on' ? '문서·영수증·명함' : '문서·영수증·사진';
        var nw = document.createElement('span'); nw.className = 'nw'; nw.textContent = '새로'; tb.appendChild(nw);
        tb.setAttribute('aria-label', SCAN_CARD === 'on' ? '카메라: 문서, 영수증, 명함, 사진' : '카메라: 문서, 영수증, 사진');
      }
    }
    if ($('btnIdeas')) $('btnIdeas').style.display = on ? 'none' : '';
  })();
  window.addEventListener('smartOpenIdeas', function () { openIdeas(); });   // 제안 알림 탭 → 아이디어 화면

  /* ===================== 시작 ===================== */
  setStatus('대기 중', 'idle');
  renderHistory();
  showHome();
  OfficeBridge.flush(function () { renderHistory(); });
  HistoryModule.list().forEach(function (e) {
    if (!e.token) return;
    if (e.kind === 'video' && e.status === 'processing') {
      startVideoPolling(e.id, e.token);   // 긴 영상: 백그라운드로 이어서 진행 확인
    } else if ((e.status === 'pending' || e.status === 'processing') && e.kind !== 'video' && !pollTimer) {
      startPolling(e.id, e.token);
    }
  });
  // 앱을 껐다 켜도, 나가 있는 동안 도착한 케이 답을 이어받는다(배지·복원)
  if (anyAwaiting()) startChatReconcile();
  // v4.2: '이미 본' 경계가 아직 없으면(=이 버전 설치 후 첫 실행) 지금 시각으로 한 번 심어 둔다(1회성 정리).
  //   이렇게 하면 그전에 쌓인 과거 방송·대화는 '본 것'으로 간주돼, 아래 loadOfficePushes/loadChatSync 가
  //   그것들을 다시 안읽음으로 세지 않는다(대표님 증상: 새 메시지 없는데 +9 → 해소). 이후 새로 오는 것만 배지.
  // (O-0201) 세기 전에 서버 읽음 기준부터 받는다 → 다른 기기에서 이미 읽은 것은 처음부터 세지 않는다(숫자가 떴다 사라지지 않게).
  //   못 받으면(암호 없음·SQL 미적용·오프라인·2.5초 초과) 예전 그대로. 첫 실행의 '지금' 심기는 예전처럼 기다리지 않고 바로 한다
  //   (서버를 기다리는 동안 경계가 비어 있으면 그 틈에 온 조회가 옛 메시지를 전부 안읽음으로 센다).
  if (!getSeenHW()) setSeenHW(Date.now());
  readPull(function () {
    loadOfficePushes();   // 시작 시 그동안 조용히 쌓인 케이 방송을 확인(무푸시 방송은 이때 배지로 알림)
    loadChatSync();       // 시작 시, 다른 기기에서 온 대화도 한 번 확인(암호 설정돼 있을 때만)
  });
  try { ofPull(); } catch (e) {}   // (O-0487) 케이 옷: 다른 기기에서 바꾼 것이 있으면 맞춘다(시작을 기다리게 하지 않는다 — 따로 묻는다)
  // v5.5: 보내 둔 아이디어가 있으면 조용히 한 번 확인 → PC 정리(done)된 것의 폰 원본 정리·로컬 표시 갱신
  if (loadIdeaLocal().length && getSyncPass()) refreshIdeas(true);

  /* ---- 건강 탭: 화면 열기/연결(로직은 health.js) ---- */
  var healthView = $('healthView');
  function openHealth() {
    openScreen(healthView);
    if (window.HealthTab && HealthTab.open) { try { HealthTab.open(); } catch (e) {} }
  }
  if (window.HealthTab && HealthTab.init) { try { HealthTab.init({ toast: toast }); } catch (e) {} }
  // O-0693 건강 탭 「말로 기록」 — 음성 대화·채팅 받아쓰기 중이면 켜지 않고, 효과음 설정은 채팅과 같은 값
  // O-0736: screen = 듣는 동안 화면 켜 두기(끌 때는 음성 대화·긴 올리기가 켜 둔 것을 풀지 않는다)
  if (window.HealthVoice && HealthVoice.setHost) { try { HealthVoice.setHost({ toast: toast, sttBusy: function () { return !!(convoOn || (stt && stt.on)); }, sfx: function () { return sfxMode; },
      screen: function (on) { try { var kb = kbPlugin(); if (!kb || !kb.keepScreenOn) return; if (on || (!upWakeOn && !callWakeNative)) { var pr = kb.keepScreenOn({ on: !!on }); if (pr && pr.catch) pr.catch(function () {}); } } catch (e) {} } }); } catch (e) {} }
  if ($('btnHealth')) $('btnHealth').addEventListener('click', openHealth);

  /* ---- 성과 합치기(O-0782 v9.82): 홈 「곽호석」 칸을 「성과」로, 「승진」 칸은 성과 안 「실적 | 승진」 알약으로 ----
   *   스위치 PERF_MERGE: 'on' = 홈에 「성과」 한 칸 + 두 화면(achView·promoView) 머리줄 아래 같은 두 칸 알약 · 'off' = v9.81 과 같은 옛 두 칸(「곽호석」·「승진」, 알약 없음).
   *   켜짐 조건(PERF_ON): 스위치가 'off' 가 아니고, 실적·승진이 둘 다 정상으로 붙었고(perfAchOk·perfPromoOk), PerfSeg(js/perf-seg.js)가 먼저 불러와져 있을 때만. 하나라도 빠지면 자동으로 옛 두 칸.
   *   계산 파일(promotion-calc.js)·서버·점수표·캐시 키는 그대로이고, 화면 껍데기만 바꾼다. */
  var PERF_MERGE = 'on', PERF_ON = false, perfAchOk = false, perfPromoOk = false, perfScroll = { ach: 0, promo: 0 };
  /* ---- 실적 탭(O-0684 v9.59): 화면 열기/연결(로직은 achievements.js) ----
   *   스위치 ACHIEVE_TAB: 'on' = 홈 도구 맨 끝에 「실적」 칸 · 'off' = 칸이 보이지 않아 v9.58 과 같다(서버·SQL 무관). */
  var ACHIEVE_TAB = 'on';
  /* v9.61(O-0684) 스위치 2개 — ACH_SIMPLE_AUTHORS: 'on' = 저자는 순서대로 + 「총 N명」만(순번·책임저자 숫자·역할 칩·스위치는 숨김, 값은 서버에 그대로) · 'off' = v9.60 화면.
   *   ACH_FILES: 'on' = 논문 PDF 열기·내려받기·첫 페이지 그림(서버 함수 ach-file + 비공개 저장소 ach-files 가 있어야 함) · 'off' = 파일 화면 없음. */
  var ACH_SIMPLE_AUTHORS = 'on', ACH_FILES = 'on';
  var ACH_VIEWER_TAB_MAX = 5;   // 뷰어가 값을 안 주는 옛 상황의 예비 값. 평소에는 뷰어의 한도(docviewer.js MAX_TABS → SmartDocs.maxTabs)를 읽어 쓴다
  /* 뷰어 탭이 가득 찼으면 서버에 주소를 묻기 전에 실적 화면에서 먼저 알린다(같은 문서가 이미 탭에 있으면 괜찮다). 빈 글자 = 열어도 됨 */
  function achViewerFull(name) {
    try {
      var tabsNow = window.SmartDocs && SmartDocs.openTabs ? SmartDocs.openTabs() : [], mx = (window.SmartDocs && SmartDocs.maxTabs) || ACH_VIEWER_TAB_MAX;
      if (tabsNow.length >= mx && !tabsNow.some(function (t) { return t.name === name; })) return '문서 뷰어에 문서가 ' + mx + '개 열려 있습니다. 뷰어 위쪽 탭의 ✕로 하나를 닫은 뒤 다시 눌러 주십시오.';
    } catch (e) {}
    return '';
  }
  function openPdfFromAch(att) {
    var full = achViewerFull(att.name); if (full) { toast(full, 4200); return; }
    openDocFromChat(att);
  }
  var achView = $('achView');
  function openAch(keep) {   // keep === true = 알약으로 넘어옴(검색어 유지·방금 읽었으면 서버 안 읽음). 홈 칸 클릭은 이벤트가 넘어오므로 true 가 아니다 = 예전과 같음
    openScreen(achView);
    if (window.AchTab && AchTab.open) { try { AchTab.open(keep === true ? { keep: true } : undefined); } catch (e) {} }
    if (PERF_ON && keep !== true) perfHintOnce();
  }
  if (ACHIEVE_TAB !== 'off' && window.AchTab && $('btnAch')) {
    try {
      AchTab.init({ toast: toast, simpleAuthors: ACH_SIMPLE_AUTHORS !== 'off', files: ACH_FILES !== 'off' ? { view: openPdfFromAch, download: downloadAttachment, guard: achViewerFull } : null });
      perfAchOk = true;
      var achGrid = $('homeTools'), achSub = achGrid && achGrid.querySelector('.tools-sub');
      if (achGrid && achSub) achGrid.insertBefore($('btnAch'), achSub);   // 홈 도구 맨 끝(위 도구 순서 정리 뒤) — 기존 칸 자리는 그대로
      $('btnAch').style.display = ''; $('btnAch').addEventListener('click', openAch);
    } catch (e) {}
  }

  /* ---- 승진 점수판(O-0684 v9.62): 화면 열기/연결(로직은 promotion.js · 계산은 promotion-calc.js) ----
   *   스위치 PROMO_TAB: 'on' = 홈 도구 끝 칸(실적 다음)에 「승진」 · 'off' = 칸이 보이지 않아 v9.61 과 같다(서버·SQL 무관). 입구는 이 칸 하나뿐(실적 탭 안에 두 번째 입구 없음). */
  var PROMO_TAB = 'on';
  /* v9.63: 입력·수정(PROMO_EDIT)과 실적 탭 연결(PROMO_LINK). 'off' 면 각각 꺼져 v9.62 와 같다(서버·SQL 무관). 둘 다 PROMO_TAB 이 켜져 있을 때만 뜻이 있다. */
  /* v9.68: 백업 내려받기의 엑셀(PROMO_XLSX). 'off' 면 창을 열자마자 JSON 백업을 저장하던 v9.67 모양으로 돌아간다(서버·SQL 무관). */
  /* v10.16(O-0904 후속): 앞날을 추정하는 점수(임기 끝까지·신청 마감까지 예상, 예전 앱과 비교)의 표시 스위치 PROMO_FORECAST_ON — 'off' = 보이지 않음(지금 값) · 'on' = v10.15 와 같이 보임. 오늘 기준 계산(promotion-calc.js)은 어느 쪽이든 그대로. */
  var PROMO_FORECAST_ON = 'off';
  /* v10.19: 승진 화면 개편 B안(한눈 요약 + 부문 접이식)의 스위치 PROMO_UX_V2 — 'on' = 새 화면 · 'off' = v10.17 모양 그대로(점수 계산·서버·데이터는 어느 쪽이든 같다). */
  var PROMO_UX_V2 = 'on';
  /* v10.18: PROMO_LINK 기본값을 'off' 로 — 승진 화면이 실적 탭을 읽지도, 연결 상자를 보이지도 않는다. 'on' 으로 바꾸면 v10.17 의 연결 기능이 그대로 돌아온다(데이터·ach_id 칸은 지우지 않았다). */
  var PROMO_EDIT = 'on', PROMO_LINK = 'off', PROMO_XLSX = 'on', PROMO_FILES = 'on';   /* v10.15: 항목 증빙 PDF 열기·내려받기(PROMO_FILES) — 'off' 면 v10.14 와 같음(서버 함수 promo-file) */
  var promoView = $('promoView');
  function openPromo(keep) {   // keep === true = 알약으로 넘어옴(열어 둔 부문·판정 칸 유지·숫자 움직임 반복 안 함·방금 읽었으면 서버 안 읽음)
    openScreen(promoView);
    if (window.PromoTab && PromoTab.open) { try { PromoTab.open(keep === true ? { keep: true } : undefined); } catch (e) {} }
  }
  if (PROMO_TAB !== 'off' && window.PromoTab && window.PromoCalc && $('btnPromo')) {
    try {
      PromoTab.init({ toast: toast, ux: PROMO_UX_V2 !== 'off', forecast: PROMO_FORECAST_ON === 'on', edit: PROMO_EDIT !== 'off', link: PROMO_LINK !== 'off', xlsx: PROMO_XLSX !== 'off', files: PROMO_FILES !== 'off' ? { view: openPdfFromAch, download: downloadAttachment, guard: achViewerFull } : null, saveFile: function (f) { return savePhoneFile(f, { quiet: true }); } });
      perfPromoOk = true;
      var promoGrid = $('homeTools'), promoSub = promoGrid && promoGrid.querySelector('.tools-sub');
      if (promoGrid && promoSub) promoGrid.insertBefore($('btnPromo'), promoSub);   // 홈 도구 맨 끝(실적 다음) — 기존 칸 자리는 그대로
      PERF_ON = PERF_MERGE !== 'off' && perfAchOk && perfPromoOk && !!(window.PerfSeg && PerfSeg.mount && PerfSeg.noteWrite && PerfSeg.epoch);   // O-0782: 켜지면 홈 「승진」 칸은 숨긴 채(HTML 그대로) 두고 클릭도 연결하지 않는다
      if (!PERF_ON) { $('btnPromo').style.display = ''; $('btnPromo').addEventListener('click', openPromo); }
    } catch (e) {}
  }

  /* ---- 급여 탭(v10.17): 「성과」 알약의 세 번째 칸 — 화면은 pay.js, 서버는 읽기 함수 pay_list 하나(쓰기 없음)·비공개 표 pay_slips ----
   *   스위치 PAY_TAB: 'on' = 알약이 「실적 | 승진 | 급여」 세 칸 · 'off' = 두 칸(v10.16 과 같다. 서버는 그대로 두어도 무해).
   *   PAY_CHART_ANIM: 'on' = 선 그래프가 처음 열 때 0.4초 그려짐(「움직임 줄이기」면 바로 표시) · 'off' = 바로 표시.
   *   (엑셀 내려받기 단추는 만들지 않았다. 지금 앱의 폰 저장 길(savePhoneFile)은 파일을 공개 공유함에 먼저 올리므로 금액이 공개 주소에 남는다. PC 도구(pay_export_xlsx.py)가 만들어 앱 채팅으로 보내는 길로 대신한다.)
   *   금액은 폰에 저장하지 않는다(localStorage·IndexedDB 에 쓰지 않음): 화면을 떠나면 메모리에서도 비운다. 저장하는 것은 「금액 가리기」 켬/끔 한 칸뿐. */
  var PAY_TAB = 'on', PAY_CHART_ANIM = 'on';
  var payView = $('payView'), payOk = false, PAY_ON = false;
  function openPay(keep) { openScreen(payView); if (window.PayTab && PayTab.open) { try { PayTab.open(keep === true ? { keep: true } : undefined); } catch (e) {} } }
  if (PAY_TAB !== 'off' && payView && $('payBody') && window.PayTab && PayTab.init) {
    try { PayTab.init({ toast: toast, anim: PAY_CHART_ANIM !== 'off' }); payOk = true; } catch (e) {}
  }

  /* ---- 성과(O-0782 v9.82): 알약으로 실적 ↔ 승진(↔ 급여) 오가기 + 홈 칸·머리줄 글자 바꾸기 ---- */
  var PERF_HINT_KEY = 'smart_perf_hint_v1';
  function perfHintOnce() {   // 「성과」를 처음 여는 한 번만 — 승진 칸이 어디 갔는지 한 줄로 알린다(저장이 막혀도 동작에는 영향 없음)
    try { if (localStorage.getItem(PERF_HINT_KEY)) return; localStorage.setItem(PERF_HINT_KEY, '1'); } catch (e) { return; }
    try { toast('승진 점수판은 여기 ‘승진’ 탭으로 옮겼습니다.', 3600, true); } catch (e) {}
  }
  function openPerf(tab) {    // 알약 누름: 지금 화면의 스크롤을 기억하고 다른 쪽을 연다(홈 칸으로 열 때와 달리 검색어 등을 지우지 않는다). 뒤로 가기 기록은 쌓지 않는다
    var from = isOpen(achView) ? 'ach' : (isOpen(promoView) ? 'promo' : (PAY_ON && isOpen(payView) ? 'pay' : ''));
    if (!from || from === tab || (tab !== 'ach' && tab !== 'promo' && !(tab === 'pay' && PAY_ON))) return;
    try { perfScroll[from] = window.pageYOffset || document.documentElement.scrollTop || 0; } catch (e) {}
    if (tab === 'pay') openPay(true); else if (tab === 'promo') openPromo(true); else openAch(true);
    try { window.scrollTo(0, tab === 'pay' ? 0 : (perfScroll[tab] || 0)); } catch (e) {}      // 복원은 한 번만 — 문서보다 길면 브라우저가 맨 아래로 맞춘다. 급여는 화면을 떠나면 비우므로 늘 맨 위에서
    try { var pb = document.querySelector('#' + (tab === 'pay' ? 'perfSegY' : (tab === 'promo' ? 'perfSegP' : 'perfSegA')) + ' .hseg-btn.on'); if (pb) pb.focus({ preventScroll: true }); } catch (e) {}   // 눌렀던 단추는 화면과 함께 숨겨졌으므로 새 화면의 같은 칸으로
  }
  if (PERF_ON) {
    try {
      PAY_ON = payOk && !!(PerfSeg.setPay);   // v10.17: 급여 칸은 성과 합침이 켜졌을 때만(알약이 있어야 들어갈 길이 있다)
      if (PAY_ON) PerfSeg.setPay(true);
      var perfTitleA = achView && achView.querySelector('.subbar .title'), perfTitleP = promoView && promoView.querySelector('.subbar .title'), perfGear = $('achGear');
      if (perfTitleA) perfTitleA.textContent = '성과';
      if (perfTitleP) perfTitleP.textContent = '성과';
      if (perfGear) { perfGear.setAttribute('aria-label', '실적 설정'); perfGear.setAttribute('title', '실적 설정'); }
      var perfTile = $('btnAch'), perfTb = perfTile.querySelector('b'), perfTs = perfTile.querySelector('small'), perfTi = perfTile.querySelector('.ic');
      if (perfTb) perfTb.textContent = '성과';
      if (perfTs) perfTs.textContent = PAY_ON ? '실적·승진·급여' : '실적·승진';
      if (perfTi) perfTi.className = 'ic blue';   // 홈 격자의 청록·파랑 번갈아 규칙 유지(승진 칸이 빠져도 사진첩과 같은 색이 붙지 않게)
      perfTile.setAttribute('aria-label', PAY_ON ? '성과, 실적과 승진과 급여' : '성과, 실적과 승진');
      PerfSeg.mount($('achBody'), 'perfSegA', 'ach', openPerf);
      PerfSeg.mount($('promoBody'), 'perfSegP', 'promo', openPerf);
      if (PAY_ON) PerfSeg.mount($('payBody'), 'perfSegY', 'pay', openPerf);
      document.documentElement.classList.add('perfmerge');
    } catch (e) {}
  }

  /* ---- 사진첩(O-0720 v9.69): 화면 열기/연결(로직은 album.js) ----
   *   스위치 ALBUM_TAB: 'on' = 홈 도구 맨 끝(승진 다음)에 「사진첩」 칸 · 'off' = 칸이 보이지 않아 v9.68 과 같다(서버 무관). 서버 표 album_photos·함수 album_*·album-file 이 있어야 사진이 보인다. */
  var ALBUM_TAB = 'on';
  /* v9.70(O-0723): 큰 보기의 「내려받기」 단추(원본 JPEG → 폰 「다운로드」 폴더, 파일 이름 album_단계영문_번호.jpg · 족보는 genealogy.jpg). 'off' 면 단추가 없어 v9.69 와 같다(서버 무관).
   *   폰 저장은 실적 PDF·승진 백업과 같은 길(네이티브 FileDownload = 안드로이드 DownloadManager) — 새 플러그인·권한 없음. PC판은 blob + <a download>. */
  var ALBUM_DL = 'on';
  /* v9.77: 단계 칩 맨 끝의 하트(♥) 앨범. 'off' 면 하트 칩이 없고 ♥ 사진도 어디에도 안 보여 v9.76 과 같다(서버 무관). 분류 '♥'·날짜 출처 'exif' 는 서버 제약에 이미 추가돼 있다(album_heart_v1). */
  var ALBUM_HEART = 'on';
  /* v9.93(O-0816): ♥ 앨범의 영상. 'off' 면 영상 줄이 목록·숫자·휴지통 어디에도 안 보여 v9.92 와 같다(서버 무관). 영상 파일은 비공개 보관함 album-video, 주소는 서버 함수 album-video(연동 암호 확인 · 3시간). */
  var ALBUM_VIDEO = 'on';
  var albumView = $('albumView');
  /* 사진 한 장(서명 주소)을 폰에 저장 → Promise({ok, name, where}). 실패하면 reject(Error: dlWhy = 이유 한 줄 — 사진첩이 「못 했어요 — 이유」로 보여 준다).
   *   웹페이지(브라우저)로 넘기는 예전 대체 길은 쓰지 않는다 — 사진 주소를 밖으로 내보내지 않고, 실패는 조용히 넘기지 않는다. */
  function albumSavePhoto(url, name, mime) {
    var fname = safeDownloadName(name || 'album_photo.jpg');
    function fail(why) { var er = new Error(why); er.dlWhy = why; return er; }
    if (!isNativeApp()) {
      return fetch(url).then(function (r) { if (!r.ok) throw fail('파일 주소가 만료됐거나 서버에 파일이 없습니다(HTTP ' + r.status + ')'); return r.blob(); }, function () { throw fail('인터넷에 연결되지 않았습니다'); })
        .then(function (blob) {
          if (!blob || !blob.size) throw fail('받은 파일이 비어 있습니다');
          var bu = URL.createObjectURL(blob), a = document.createElement('a');
          a.href = bu; a.download = fname; a.rel = 'noopener'; document.body.appendChild(a); a.click();
          setTimeout(function () { try { document.body.removeChild(a); URL.revokeObjectURL(bu); } catch (e) {} }, 5000);
          return { ok: true, name: fname, where: '다운로드 폴더' };
        });
    }
    var FD = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.FileDownload;
    if (!FD || !FD.download) return Promise.reject(fail('이 앱 버전은 폰에 저장하는 기능이 없습니다'));
    return FD.download({ url: url, name: fname, open: false, mime: mime || 'image/jpeg' }).then(function (r) {
      return { ok: true, name: (r && r.name) || fname, where: '다운로드 폴더' };
    }, function (e) {
      if (e && e.code === 'CANCELLED') throw fail('내려받기를 취소했습니다');
      throw fail(dlFailReason(e));
    });
  }
  function openAlbum() {
    openScreen(albumView);
    if (window.AlbumTab && AlbumTab.open) { try { AlbumTab.open(); } catch (e) {} }
  }
  if (ALBUM_TAB !== 'off' && window.AlbumTab && window.AchPure && $('btnAlbum')) {
    try {
      AlbumTab.init({ toast: toast, save: ALBUM_DL !== 'off' ? albumSavePhoto : null, heart: ALBUM_HEART !== 'off', video: ALBUM_VIDEO !== 'off' });
      var albGrid = $('homeTools'), albSub = albGrid && albGrid.querySelector('.tools-sub');
      if (albGrid && albSub) albGrid.insertBefore($('btnAlbum'), albSub);   // 홈 도구 맨 끝(승진 다음) — 기존 칸 자리는 그대로
      $('btnAlbum').style.display = ''; $('btnAlbum').addEventListener('click', openAlbum);
    } catch (e) {}
  }

  /* ---- PC 상태(O-0755 v9.75): 화면 열기/연결(로직은 pc-status.js) ----
   *   스위치 PC_MON_UI: 'on' = 홈 「PC 연결」 묶음의 세 번째 줄 「PC 상태」(CPU·메모리 보기) · 'off' = 줄이 보이지 않아 v9.74 와 같다(서버 무관).
   *   스위치 PC_POWER_UI: 'on' = 화면 맨 아래 접힌 「PC 관리」(클로드 앱 / PC 전체 다시 시작) · 'off' = 그 묶음이 없다.
   *   스위치 PC_DISK_UI(v9.84, O-0784): 'on' = 메모리 아래 「저장공간」 칸(C 드라이브 사용량 · PC가 disk 값을 올릴 때만 보임) · 'off' = 그 칸이 없어 v9.83 과 같다.
   *   스위치 PC_DISK_EXT_UI(v9.86, O-0787): 'on' = 저장공간 칸 아래 「외장하드」 줄(PC가 외장 목록을 올릴 때만 보임 · 꽂혀 있을 때만) · 'off' = 외장 줄만 없어 v9.85 와 같다(C: 칸은 그대로).
   *   스위치 PC_PROC_DESC_UI(v9.88, O-0796): 'on' = 「지금 가장 바쁜 프로그램」 이름 밑 설명 줄(PC 일꾼 v1.2 이상이 올릴 때만 보임) · 'off' = 이름·퍼센트만 있어 v9.87 과 같다.
   *   PC 전체 단추가 실제로 열리는 것은 앱이 아니라 PC(서버 payload.power.pc_btn)가 정한다 — 앱에서 풀 수 없다(시험 뒤 열림).
   *   서버 함수(get_pc_status 등)가 아직 없으면 화면이 「서버 준비 중입니다」를 말할 뿐 홈은 그대로 동작한다. */
  var PC_MON_UI = 'on';
  var PC_POWER_UI = 'on';
  var PC_DISK_UI = 'on';
  var PC_DISK_EXT_UI = 'on';
  var PC_PROC_DESC_UI = 'on';       // v9.88(O-0796): 'on' = 바쁜 프로그램 이름 밑 설명(d·s·h·o·c·m) · 'off' = 이름·% 만(v9.87 과 같다)
  var pcView = $('pcView');
  function openPcStatus() {
    if (window.PcStatus && PcStatus.open) { try { PcStatus.open(); } catch (e) { openScreen(pcView); } }
    else openScreen(pcView);
  }
  if (PC_MON_UI !== 'off' && window.PcStatus && $('btnPcStatus')) {
    try {
      PcStatus.init({ toast: toast, getPass: getSyncPass, askPass: function (m) { showSyncGate(true, m); }, openScreen: function () { openScreen(pcView); }, kstat: function () { return kStatState; }, power: PC_POWER_UI !== 'off', disk: PC_DISK_UI !== 'off', diskExt: PC_DISK_EXT_UI !== 'off', procDesc: PC_PROC_DESC_UI !== 'off' });
      $('btnPcStatus').style.display = ''; $('btnPcStatus').addEventListener('click', openPcStatus);
    } catch (e) {}
  }

  /* ---- 자비스 방(O-1119 v10.62): 채팅 머리줄 이름 → 상대 고르기 → 자비스 방. 로직은 jarvis-chat.js ----
   *   스위치 JARVIS_CHAT: 'on' = 채팅 머리줄에 상대 바꾸기(이름 옆 ▾)가 생기고 자비스 방이 열린다 · 'off' = 아무것도 없다(v10.61 과 똑같다).
   *   채팅은 늘 케이 방으로 열린다(마지막 상대를 기억하지 않는다 — 자비스에게 쓸 글이 케이에게 가는 사고 방지).
   *   되돌리는 길: 이 값을 'off' 로 바꿔 새 번호로 낸다. 서버 쪽은 PC 의 jarvis_responder.OFF 파일이 「지금은 쉬고 있어요」로 답하게 한다. */
  /* 스위치 JARVIS_GEN(O-1259): 'on' = 자비스 방에 [🎨 만들기]·주문서 카드·결과(그림·영상) 보기·지난 결과 · 'off' = v10.62 와 똑같다(단추·줄 없음, 서버가 주문 기능을 켜도 보이지 않는다). 기본 off — 서버(PC) 쪽을 켠 뒤에만 on 으로 낸다. */
  var JARVIS_GEN = 'on';          // v10.66(O-1284): 켬 — PC 쪽(jarvis_responder.gen.ON)이 먼저 켜져 있어야 [🎨]가 보인다(안 켜져 있으면 단추 없이 v10.65 와 똑같다)
  var JARVIS_CHAT = 'on';
  /* O-1291(v10.66) 스위치 JARVIS_QUEUE: 'on' = 답하는 중에도 글·말을 보낼 수 있고 폰이 줄(최대 5개)에 세워 두었다가 앞 답이 끝나면 보낸다 · 'off' = v10.65 처럼 답하는 중엔 보낼 수 없다.
   * JARVIS_FIX: 'on' = 말로 한 말을 낱말표(js/jarvis-fix.js)로 고쳐 보내고 고친 곳을 알린다 · 'off' = 들은 그대로.
   * JARVIS_ROOM_SWITCH: 'on' = 자비스 방·케이 방 머리줄의 상대 바꾸기(이름 ▾)와 케이 방 안내 줄이 있다 · 'off' = 걷는다(홈에 「자비스 채팅」 입구가 생긴 판에서 off, 뒤로 = 홈). 입구 없이 off 로 내면 자비스 방에 갈 길이 없다.
   * 되돌리는 길: 각 값을 'off' 로 바꿔 새 번호로 낸다(꺼진 채로 내지 않는다). PC 쪽 스위치는 따로 없다(서버·PC 변경 0). */
  var JARVIS_QUEUE = 'on', JARVIS_FIX = 'on', JARVIS_ROOM_SWITCH = 'on';
  /* O-1322 후속(v10.73) 스위치 ROOM_FIT: 'on' = 좁은 폰 화면 보완(자비스 방 위쪽 띠 한 줄·내려 읽으면 접기·입력 바가 열리면 맨 아래 대화가 덮이지 않게·키보드 위에 입력 줄, 크레딧 방 위 띠 접기) · 'off' = v10.72 와 똑같다.
   * JARVIS_ATTACH: 'on' = 자비스 방 입력 줄에 문서 붙이기 [＋](워드·엑셀·PPT·한글·PDF, 3개·40MB) · 'off' = 단추 없음. 컴퓨터(PC) 쪽 문서 작업 스위치(jarvis_responder.work.ON)가 켜져 있어야 보낸 문서가 처리된다.
   * 되돌리는 길: 각 값을 'off' 로 바꿔 새 번호로 낸다(꺼진 채로 내지 않는다). */
  var ROOM_FIT = 'on', JARVIS_ATTACH = 'on';
  var JARVIS_UPFMT = 'on';       // O-1331: 자비스 방 올리기 형식 확대(그림·글 파일·옛 오피스·오픈 문서·zip, 5개). 'off' 면 v10.78 과 똑같다(워드·엑셀·PPT·한글·PDF 3개). 컴퓨터(PC 응답기)가 새 형식을 받는 판이 먼저 켜져 있어야 한다
  /* O-1330(v10.77) 스위치 JARVIS_UX: 'on' = 자비스 방 쓰기 편하게 — 모델 고르기(빠름|깊게)를 위 띠에서 입력 줄 바로 위로(대화를 내려도 늘 보임) · 맨 아래로 단추 · 답 아래 복사 · 오래 걸리면 그만두기 · 컴퓨터 연결이 끊겼을 때 안내 문구 · 누르는 칸 키움 · 입력 바 안내 글에 지금 모델 표시
   * 'off' = v10.76 과 똑같다(칸이 하나도 만들어지지 않는다). 되돌리는 길: 이 값을 'off' 로 새 번호로 낸다(꺼진 채로 내지 않는다). */
  var JARVIS_UX = 'on';
  /* v10.84 스위치 JARVIS_EASY: 'on' = 자비스 방 더 쉽게 — 붙인 파일 종류별 할 일 단추(누르면 바로 보냄·[취소]) · 빈 대화의 시작 단추 3개 · 이어 하기는 30분 안 쓰면 끝(알림 한 줄 + [다시 이어서]) ·
   *   새 대화·만들기 단추를 모델 줄로(입력칸 넓게) · 대화 길이 줄은 길 때만 · [받기]는 앱 문서 뷰어로. JARVIS_UX='on' 일 때만 동작. 'off' 면 v10.81 과 똑같다. 되돌리는 길: 'off' 로 새 번호 재배포. */
  var JARVIS_EASY = 'on';
  if (ROOM_FIT === 'on' && window.RoomFit) { try { RoomFit.on(); } catch (e) {} }
  /* O-1282(v10.65) 스위치 JARVIS_VOICE: 'on' = 자비스 방 입력 줄에 🎙(말로 대화)와 목소리 고르기 · 'off' = v10.64 와 똑같이 글로만(js/jarvis-voice.js 가 쓰이지 않음).
   *   PC 쪽은 jarvis_responder.voice.OFF 파일로 끈다(그러면 목소리 칸이 안 내려와 🎙 이 사라진다). 되돌리는 길: 이 값을 'off' 로 새 번호 재배포 또는 PC 파일 하나. */
  var JARVIS_VOICE = 'on';
  /* O-1353 스위치 JARVIS_SYNC: 'on' = 자비스 대화를 1호관 컴퓨터에 보관해 폰·컴퓨터가 같이 본다(js/jarvis-sync.js · [지난 대화] · [끄기]) · 'off' = v10.85 처럼 기기마다 따로.
   *   PC 쪽 스위치는 jarvis_responder.history.ON 파일(지우면 앱은 저절로 기기 대화만 쓴다). */
  var JARVIS_SYNC = 'on';
  /* O-1353 스위치 JARVIS_DEEPLINK: 주소에 ?open=jarvis 가 붙어 있으면(1호관 바탕화면 「자비스」 아이콘) 바로 자비스 방을 연다. */
  var JARVIS_DEEPLINK = 'on';
  /* O-1353 3·4단계 스위치(각각 'off' 면 v10.87 과 똑같다 · 되돌리는 길: 'off' 로 새 번호 재배포)
   *   JARVIS_RESEND  만료된 결과 [다시 받기] · JARVIS_SHARE 폰 [공유] → 자비스 · JARVIS_PREWAKE 방에 들어오면 미리 깨우기(PC 가 된다고 알릴 때만)
   *   JARVIS_PCVOICE 컴퓨터(웹)에서 답 읽어 주기(컴퓨터 안 목소리만) · 마이크가 있고 크롬이 컴퓨터 안 받아쓰기를 되는 때만 말하기 */
  var JARVIS_RESEND = 'on', JARVIS_SHARE = 'on', JARVIS_PREWAKE = 'on', JARVIS_PCVOICE = 'on';
  /* O-1370 v10.99 자비스 방 채팅 기본 기능: 그림·영상·파일 크게 보기와 저장·공유(media-view.js) · 보낸 파일 보관(jarvis-files.js) · ⋯ 메뉴(답장·복사·삭제)·밀어서 답장·링크·긴 답 접기·대화에서 찾기. 'off' 면 v10.97 과 같다 */
  var JARVIS_BASICS = 'on';
  /* O-1422 v11.06 스위치 JARVIS_MASCOT: 'on' = 자비스 방 뒤 배경에 캐릭터(상태에 따라 자세가 바뀜)·말풍선 아바타·홈 입구 얼굴 아이콘(이미지는 앱 안 img/jarvis · 서버 0 · 권한 0) · 'off' = v11.05 와 똑같다(청록 동그라미).
   *   기기별로 자비스 방 ⋯ 메뉴 「자비스 캐릭터」에서 자동·고정·끔을 고른다. 되돌리는 길: 이 값을 'off' 로 새 번호 재배포(꺼진 채로 내지 않는다). */
  var JARVIS_MASCOT = 'on';
  if (JARVIS_CHAT !== 'off' && window.JarvisChat) {
    try {
      JarvisChat.init({ toast: toast, getPass: getSyncPass, askPass: function (m) { showSyncGate(true, m); },
        openScreen: function () { openScreen($('jarvisView')); }, openChat: function () { openChat(); },
        calm: function () { return !!(window.KScene && KScene.calm && KScene.calm()); },
        voice: JARVIS_VOICE,         // O-1282: 'off' 면 자비스 방은 v10.64 와 똑같이 글로만
        micBusy: function () {       // O-1282: 같은 마이크를 쓰는 다른 기능이 켜져 있으면 이유 한 줄(없으면 빈 글)
          if (convoOn) return '케이와 음성 대화 중이라 마이크를 쓸 수 없어요 · 먼저 끝내 주세요';
          if (window.HealthVoice && HealthVoice.micOn && HealthVoice.micOn()) return '건강 「말로 기록」이 켜져 있어요 · 먼저 끝내 주세요';
          if (window.SmartMarkup && SmartMarkup.micOn && SmartMarkup.micOn()) return '수정 요청 받아쓰기가 켜져 있어요 · 먼저 끝내 주세요';
          if (isRecording) return '회의 녹음 중이라 말로 대화를 쓸 수 없어요';
          return '';
        },
        gen: JARVIS_GEN, sync: JARVIS_SYNC, download: function (u, n, o) { downloadAttachment(u, n, o); }, easy: JARVIS_EASY,
        queue: JARVIS_QUEUE, fix: JARVIS_FIX, roomSwitch: JARVIS_ROOM_SWITCH,       // O-1291
        attach: JARVIS_ATTACH, upfmt: JARVIS_UPFMT, fit: ROOM_FIT, ux: JARVIS_UX,
        resend: JARVIS_RESEND, share: JARVIS_SHARE, prewake: JARVIS_PREWAKE, pcvoice: JARVIS_PCVOICE, basics: JARVIS_BASICS, mascot: JARVIS_MASCOT });                                      // O-1322
    } catch (e) {}
  }

  /* ---- 홈 자비스 입구(O-1292 v10.66): 홈의 [케이 채팅 | 자비스 채팅] 두 칸 + 겉모습 속 자비스 입구 + 안 읽은 답 숫자 ----
   *   스위치 HOME_JARVIS_ENTRY: 'on' = 홈에 「자비스 채팅」 칸이 생기고(겉모습 5종 모두 입구 있음) 방 안의 「이름 ▾ 바꾸기」·첫 안내 줄은 걷힌다(뒤로 = 홈) · 'off' = v10.65 와 똑같다(칸 없음, 방 안 바꾸기 그대로).
   *   자비스 방 스위치(JARVIS_CHAT)가 꺼져 있거나 방이 켜지지 못했으면 이 값이 'on' 이어도 아무것도 바뀌지 않는다(들어갈 방이 없으므로).
   *   안 읽은 답 숫자는 폰 안에서만 센다(js/jarvis-home.js · 서버·알림 권한 0). 되돌리는 길: 이 값을 'off' 로 새 번호 재배포. */
  var HOME_JARVIS_ENTRY = 'on';
  /* ---- 크레딧 채팅 방(O-1300 v10.68): 구독 사용량이 가득 차도 PC 가 월 API 크레딧으로 답하는 방. 홈 「도구」의 「크레딧 채팅」 칸으로 들어간다.
   *   스위치 CREDIT_ROOM: 'on' = 칸이 보이고 열린다 · 'off' = 칸이 보이지 않는다(v10.66 과 똑같다). 이번 판은 글 채팅만(파일·사진·잔액 표시는 다음 판).
   *   서버 줄 kind='credit'(연동 암호 확인 RPC) · PC 응답기 credit_responder.py 가 없거나 쉬면 방 안에 「PC 상태」로 보인다. 되돌리는 길: 'off' 로 새 번호 재배포. */
  var CREDIT_ROOM = 'on';
  /* O-1358 스위치 CREDIT_SYNC: 'on' = 리저브 대화를 1호관 컴퓨터에 보관해 폰·컴퓨터가 같이 본다(js/credit-sync.js · [지난 대화]) · 'off' = 예전처럼 이 기기에만.
     CREDIT_DEEPLINK: 주소에 ?open=reserve 가 붙어 있으면(1호관 바탕화면 「리저브」 아이콘) 바로 리저브 방을 연다. */
  var CREDIT_SYNC = 'on';
  var CREDIT_DEEPLINK = 'on';
  if (CREDIT_ROOM !== 'off' && window.CreditChat && $('creditView') && $('chatModeSeg')) {
    try {
      CreditChat.init({ sync: CREDIT_SYNC, toast: toast, getPass: getSyncPass, askPass: function (m) { showSyncGate(true, m); }, openScreen: function () { openScreen($('creditView')); }, download: function (u, n, o) { downloadAttachment(u, n, o); }, fit: ROOM_FIT });   // O-1325 v10.77: 세 번째 값 = 문서는 앱 뷰어로(채팅 [⬇ 다운로드]와 같은 길) · 뒤로 = 리저브 방
      // O-1321 v10.71: 홈 칸 대신 케이 채팅·크레딧 방 머리의 [케이 | 크레딧] 스위치(같은 화면 자리에서 바뀐다 — 뒤로 = 홈)
      $('chatModeSeg').style.display = '';
      $('chatModeSeg').addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('button[data-mode="credit"]'); if (b) CreditChat.open(); });
      $('crModeSeg').addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('button[data-mode="k"]'); if (b) openChat(); });
    } catch (e) {}
  }
  if (HOME_JARVIS_ENTRY !== 'off' && JARVIS_CHAT !== 'off' && window.JarvisChat && JarvisChat.isOpen && $('btnJarvisChat') && $('jarvisView')) {
    try {
      document.documentElement.setAttribute('data-jventry', 'on');
      $('btnJarvisChat').addEventListener('click', function () { JarvisChat.open(); });
      var jvNm = $('jvNameBtn'); if (jvNm) { jvNm.disabled = true; jvNm.setAttribute('aria-label', '자비스'); jvNm.tabIndex = -1; }   // 방 안 이름은 제목일 뿐(상대 바꾸기 없음)
      if (window.JarvisHome && JarvisHome.start) JarvisHome.start();
    } catch (e) {}
  }
  /* O-1423(v11.08) 홈 「K」 칸 얼굴: 말풍선 아이콘 자리에 지금 입은 옷의 얼굴(머리~어깨, 배경을 뺀 투명 그림)을 틀·테두리·흐림 없이 그대로 — 자비스 칸과 같은 방식.
   *   스위치 K_AVATAR_TILE: 'on' = 그 옷의 누끼 그림(www/assets/k-cut/옷이름.webp)이 실제로 읽힌 때만 <html class="k-av"> 를 달아 아이콘을 얼굴로 바꾼다(없는 옷·못 읽음 = 말풍선 아이콘 그대로) · 'off' = v11.06 과 똑같다.
   *   옷이 바뀌면 따라 바뀐다. 서버 · 권한 · 새 다운로드 0. 되돌리는 길: 'off' 로 새 번호 재배포. */
  var K_AVATAR_TILE = 'on';
  /* O-1427(v11.11) 스위치 K_AVATAR_BIG: 'on' = 「K」·「자비스」 칸의 글자를 숨기고(읽어 주는 이름 aria-label 은 그대로) 그림을 1.5배 크기로 · 'off' = v11.10 모양(css/k-avatar.css 끝 묶음이 걸리지 않는다). 그림이 못 읽히면 어느 쪽이든 예전 아이콘+글자. */
  var K_AVATAR_BIG = 'on';
  if (K_AVATAR_BIG !== 'off') {
    try {
      document.documentElement.setAttribute('data-kbig', 'on');
      var kbJ = document.querySelector('#btnJarvisChat .khbar-ic.jvm-face img');   // 자비스 얼굴이 이미 붙었다면 큰 그림으로 바꿈(아직이면 jarvis-mascot.js 가 처음부터 큰 그림을 쓴다)
      if (kbJ && /face01\.webp/.test(kbJ.getAttribute('src') || '')) {
        var kbJold = kbJ.src;
        kbJ.addEventListener('error', function kbJerr() { kbJ.removeEventListener('error', kbJerr); kbJ.src = kbJold; });   // 큰 그림을 못 읽으면 원래 96px 그림으로 복귀
        kbJ.src = kbJold.replace('face01.webp', 'face01_big.webp');
      }
    } catch (e) {}
  }
  if (K_AVATAR_TILE !== 'off' && HOME_BAR_ON && window.KChar && KChar.ready && $('btnVoiceChat')) {
    try {
      var katIc = $('btnVoiceChat').querySelector('.khbar-ic');
      if (katIc && !katIc.querySelector('.kcut')) {
        var katI = document.createElement('img');
        katI.className = 'kcut'; katI.alt = ''; katI.setAttribute('aria-hidden', 'true'); katI.decoding = 'async';
        katIc.appendChild(katI);
        var katRoot = document.documentElement;
        katI.addEventListener('load', function () { if (katI.naturalWidth > 0) katRoot.classList.add('k-av'); else katRoot.classList.remove('k-av'); });
        katI.addEventListener('error', function () { katRoot.classList.remove('k-av'); });
        var katSet = function () {
          var id = ''; try { id = KChar.outfit().id || ''; } catch (e) {}
          if (!/^[a-z0-9_]+$/.test(id)) { katRoot.classList.remove('k-av'); return; }
          var u = 'assets/k-cut/' + id + '.webp';
          if (katI.getAttribute('data-id') === id) return;
          katRoot.classList.remove('k-av'); katI.setAttribute('data-id', id); katI.src = u;
        };
        KChar.ready.then(function () { katSet(); if (KChar.onChange) KChar.onChange(katSet); });
      }
    } catch (e) {}
  }
  /* O-1368(v10.93) 「코덱스」 방 — 홈 맨 위 2×2 의 네 번째 칸. 스위치 CODEX_ENTRY: 'on' = 칸이 보인다 · 'off' = 칸이 없고 홈은 v10.90 의 세 칸 그대로.
   *   서버 smart_codex_* (연동 암호) · PC 응답기 voice-memo-collector\codex_responder.py. 되돌리는 길: 'off' 로 새 번호 재배포. */
  var CODEX_ENTRY = 'on';
  // Codex 답·파일 알림(PC codex_notify.py, data.screen='codex') 탭 → Codex 방. 입구가 꺼져 있으면 케이 대화
  window.addEventListener('smartOpenCodex', function () { if (document.documentElement.getAttribute('data-cxentry') === 'on') CodexChat.open(); else openChat(); });
  if (CODEX_ENTRY !== 'off' && window.CodexChat && $('btnCodex') && $('codexView')) {
    try {
      if (CodexChat.init({ toast: toast, copy: copyToClipboard, onRead: cxRead, download: function (u, n, m) { downloadAttachment(u, n, /\.apk$/i.test(n) ? {} : { viewer: true, mime: m }); }, getPass: getSyncPass, askPass: function (m) { showSyncGate(true, m); }, openScreen: function () { openScreen($('codexView')); } })) {
        document.documentElement.setAttribute('data-cxentry', 'on');
        $('btnCodex').addEventListener('click', function () { CodexChat.open(); });
        var cxBub = $('kBubbleWrap');             // Codex 미리보기를 누르면 케이 채팅이 아니라 Codex 방(케이 쪽 누름보다 먼저 가로챈다)
        if (cxBub) cxBub.addEventListener('click', function (ev) { if (cxBub.getAttribute('data-src') === 'codex') { ev.stopPropagation(); CodexChat.open(); } }, true);
        cxPaint(); setTimeout(cxPoll, 1500); setInterval(cxPoll, 20000);
        document.addEventListener('visibilitychange', cxPoll);
        window.addEventListener('smartChatPush', function () { setTimeout(cxPoll, 500); });
      }
    } catch (e) {}
  }
  if (JARVIS_DEEPLINK !== 'off' && JARVIS_CHAT !== 'off' && window.JarvisChat && /[?&]open=jarvis(&|$)/.test(location.search)) {
    setTimeout(function () { try { document.title = '자비스'; JarvisChat.open(); if (!getSyncPass()) showSyncGate(true, '연동 암호를 한 번 넣어 주십시오.'); } catch (e) {} }, 300);
  }
  if (CREDIT_DEEPLINK !== 'off' && CREDIT_ROOM !== 'off' && window.CreditChat && $('creditView') && /[?&]open=reserve(&|$)/.test(location.search)) {
    setTimeout(function () { try { document.title = '리저브'; CreditChat.open(); if (!getSyncPass()) showSyncGate(true, '연동 암호를 한 번 넣어 주십시오.'); } catch (e) {} }, 300);
  }

  /* ---- 업무 앱·규정 도우미(v9.76): 화면 열기/연결(로직은 hub-apps.js) ----
   *   업무 허브(폰 PWA)로 가던 길을 앱 안으로. 홈 도구 맨 끝(사진첩 다음)에 칸 둘 — 「업무 앱」(분류별 카드 목록) · 「규정 도우미」(동그래 규정 챗봇 바로 열기).
   *   스위치 HUB_APPS: 'on' = 「업무 앱」 칸 · 'off' = 칸이 보이지 않는다.   HUB_REG: 'on' = 「규정 도우미」 칸 · 'off' = 칸이 보이지 않는다.
   *   스위치 HUB_OPEN: 'tab' = 크롬 맞춤 탭(앱 위에 얹혀 열리고 ✕·뒤로 가기로 돌아옴. 안 열리면 일반 브라우저로 자동 전환) · 'browser' = 예전 방식(window.open = 폰 기본 브라우저 전체 화면).
   *   목록·주소는 서버(get_hub_apps, 연동 암호)에서 받아 폰에 저장해 둔다 — 주소는 APK 안에 없다. 칸이 모두 꺼지면 v9.75 와 같다(서버 무관). */
  var HUB_APPS = 'on', HUB_REG = 'on', HUB_OPEN = 'tab';
  /* v10.29(O-0965) 스위치 REG_IN_HUB: 'on' = 「규정 도우미」가 홈 칸이 아니라 「업무 앱」 화면 맨 앞 카드로(홈 12칸) · 'off' = 예전처럼 홈 칸(되돌리는 길 — 새 번호로 재배포). 업무 앱 칸이 꺼져 있으면(HUB_APPS='off') 갈 곳이 없으므로 홈 칸으로 남는다. */
  var REG_IN_HUB = 'on';
  var REG_IN = REG_IN_HUB !== 'off' && HUB_APPS !== 'off' && HUB_REG !== 'off';
  /* v9.80(O-0781) 스위치 POINT_APPS: 'on' = 「업무 앱」 화면 맨 위에 「포인트 앱 바로 열기」 7장(폰 앱 열기) · 'off' = 이 묶음만 사라진다(나머지 업무 앱 화면은 v9.79 와 같음). 목록은 phone-apps.js 의 고정 배열. */
  var POINT_APPS = 'on';
  /* v11.13(O-1502) 스위치 HUB_LABS: 'off' = 「업무 앱」에서 「유전자분석 실습」·「PBL」 카드를 감춘다(방학 · 수업 통합앱 전까지) · 'on' = 예전처럼 보인다. */
  var HUB_LABS = 'off';
  var hubView = $('hubView');
  function openHub() { if (window.HubApps && HubApps.open) { try { HubApps.open(); } catch (e) { openScreen(hubView); } } else openScreen(hubView); }
  if ((HUB_APPS !== 'off' || HUB_REG !== 'off') && window.HubApps) {
    try {
      HubApps.init({ toast: toast, getPass: getSyncPass, openScreen: function () { openScreen(hubView); }, showGate: function (f) { showSyncGate(!!f); }, mode: HUB_OPEN, points: POINT_APPS !== 'off', regIn: REG_IN, hideLabs: HUB_LABS === 'off' });
      var hubGrid = $('homeTools'), hubSub = hubGrid && hubGrid.querySelector('.tools-sub');
      if (HUB_APPS !== 'off' && $('btnHub')) {
        if (hubGrid && hubSub) hubGrid.insertBefore($('btnHub'), hubSub);   // 홈 도구 맨 끝(사진첩 다음) — 기존 칸 자리는 그대로
        $('btnHub').style.display = ''; $('btnHub').addEventListener('click', openHub);
      }
      if (HUB_REG !== 'off' && !REG_IN && $('btnReg')) {   // REG_IN 이면 홈 칸은 만들지 않는다(업무 앱 화면 안 카드로 간다)
        if (hubGrid && hubSub) hubGrid.insertBefore($('btnReg'), hubSub);
        $('btnReg').style.display = ''; $('btnReg').addEventListener('click', function () { try { HubApps.openReg(); } catch (e) { toast('규정 도우미를 열지 못했습니다.'); } });
      }
    } catch (e) {}
  }

  /* ---- 「OTT」 칸(v9.81, 전 이름 「영상」 v9.80 O-0781) = 홈 맨 끝 칸. v9.78(O-0779) 「Brave」 칸 → v9.79(O-0780) 「유튜브」 칸 → v9.80 「영상」 칸 → v9.81 「OTT」 칸(같은 자리에서 교체 — 칸 수 12개 그대로) ----
   *   칸 id = btnVideoApps(v9.81). v9.80 의 btnVideo 는 옛 「영상 정리」 첨부 핸들러(위쪽 videoInput.click)가 같은 id 로 이미 붙어 있어, 칸을 누르면 시트와 함께 영상 파일 고르기가 열렸다 — id 를 바꿔 해결.
   *   누르면 5줄 시트: 유튜브(= 기존 openBrave 그대로: 폰에 설치된 Brave 앱을 패키지로 직접 열어 유튜브 — Brave 광고 차단은 Brave 쪽 기능) · 넷플릭스 · 웨이브 · 티빙 · 디즈니+(폰 앱 첫 화면 열기).
   *   시트·앱 열기·미설치 안내·연타 잠금은 phone-apps.js(PhoneApps). 앱 안 WebView·크롬 맞춤 탭에서는 Brave 의 광고 차단이 걸리지 않으므로 Brave 앱을 직접 연다
   *   (네이티브 ExternalApp.openInApp = ACTION_VIEW + setPackage → 유튜브 앱·「어느 앱으로 열까요」 선택창이 끼어들 수 없다).
   *   스위치 VIDEO_TAB: 'on' = 「OTT」 칸 + 5줄 시트 · 'brave' = v9.79 와 똑같은 「유튜브」 칸(누르면 곧바로 Brave 로 유튜브 — 문제가 생겼을 때 새 판 하나로 예전 화면으로 돌아가는 길) · 'off' = 칸이 보이지 않는다(v9.77 과 같음).
   *   BRAVE_URL = 유튜브 줄·'brave' 모드가 여는 기본 주소(https 만) · BRAVE_PKG = 열 앱(네이티브 허용 목록이 Brave 정식판 하나뿐이라 다른 값은 거절됨). 세 값은 여기 한 곳.
   *   Brave 가 없으면 「Brave 앱이 없습니다」 시트 → [스토어 열기](플레이 스토어 Brave 화면). PC판·브라우저는 새 탭으로 유튜브(Brave 지정은 폰 앱에서만).
   *   서버에 묻거나 저장하는 것 없음. 새 권한 없음. */
  /*   v9.87(O-0794) 스위치 YT_MODE: 'tube' = 시트 맨 위 줄이 「미니뷰 · 유튜브 · 광고 없이」(별개 앱 com.kwak.tubelab 열기 — 없으면 Brave 로 유튜브 + 안내 한 줄, Brave 도 없으면 아래 「Brave 앱이 없습니다」 시트, PC 는 새 탭)
   *     · 'brave' = v9.86 과 똑같은 「유튜브 · Brave로 열기」 줄(미니뷰에 문제가 있을 때 새 번호 하나로 예전 줄로 돌아가는 길). 아래 openBrave 코드는 지우지 않고 그대로 두 줄이 함께 쓴다. */
  var YT_MODE = 'tube';
  var VIDEO_TAB = 'on';
  var BAROVIEW_TAB = 'on';   // v10.29(O-0963): 'on' = OTT 시트 맨 끝 「바로뷰」 줄 · 'off' = 줄 없음(v10.28 과 같은 5줄)
  var HOME_OTT_FIRST = 'on';   // v9.94(O-0821): 'on' = 홈에서 OTT 칸과 S-Office 칸의 자리를 맞바꾼다 · 'off' = v9.93 순서
  var BRAVE_URL = 'https://www.youtube.com';
  var BRAVE_PKG = 'com.brave.browser';
  var braveLastTap = 0;
  var BRAVE_DIRECT = (VIDEO_TAB === 'brave' || !window.PhoneApps);   // 칸이 곧바로 Brave 를 여는 모양(v9.79 와 같은 「유튜브」 칸) — 미설치 안내 글이 「이 칸을」 로 말한다
  function openBrave(o) {   // o = {noLock, from:'minview', why} — 미니뷰 줄이 Brave 로 넘길 때만(잠금은 미니뷰 줄이 이미 얻었다). 홈 칸 클릭 핸들러로 불릴 땐 o 가 이벤트라 무시한다
    var fromMv = !!(o && o.from === 'minview'), noLock = !!(o && o.noLock === true);
    if (noLock) { /* 같은 누름의 두 번째 단계 — 잠금을 다시 얻지 않는다 */ }
    else if (window.PhoneApps && PhoneApps.tryLock) { if (!PhoneApps.tryLock()) return; }   // 하나의 잠금(700ms) — 홈 칸·시트 줄·업무 앱 카드와 함께(두 번 누름·앱 두 개 겹침 방지)
    else { var now = Date.now(); if (now - braveLastTap < 700) return; braveLastTap = now; }   // 700ms 안 두 번 누름 = 한 번만(Brave 탭이 겹쳐 열리지 않게)
    if (!isNativeApp()) {
      var w = null; try { w = window.open(BRAVE_URL, '_blank'); if (w) w.opener = null; } catch (e) {}   // 'noopener' 를 주면 열려도 null 이 돌아와 막힘과 구분이 안 된다 → 열린 뒤 opener 만 끊는다
      toast(w ? (fromMv ? 'PC에서는 이 브라우저의 새 탭으로 유튜브를 엽니다(미니뷰·Brave 앱은 폰에서만).' : 'PC에서는 이 브라우저의 새 탭으로 엽니다(Brave 앱은 폰에서만).') : '새 탭을 열지 못했습니다 — 팝업 차단을 확인해 주십시오.', 3000);
      return;
    }
    var EA = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ExternalApp;
    if (!EA || typeof EA.openInApp !== 'function') { toast('앱을 새 버전으로 바꾸면 Brave를 바로 열 수 있습니다.', 3000); return; }
    var fail = function () { toast('Brave로 유튜브를 열지 못했습니다 — 다시 눌러 주십시오.', 2800); };
    try {
      EA.openInApp({ pkg: BRAVE_PKG, url: BRAVE_URL }).then(function (r) {
        if (r && r.opened) return;   // Brave 가 앞으로 나옴 — 말 없이 끝
        if (r && r.reason === 'not_installed') {
          openSheet('Brave 앱이 없습니다', '플레이 스토어에서 Brave(무료)를 설치한 뒤 ' + (BRAVE_DIRECT ? '이 칸을 ' : '') + '다시 눌러 주십시오.', '스토어 열기', function () {
            try { EA.openStore({ pkg: BRAVE_PKG }).catch(function () { toast('플레이 스토어를 열지 못했습니다.'); }); } catch (e) { toast('플레이 스토어를 열지 못했습니다.'); }
          }, null, null, { positive: true, icon: 'i-shield' });
          return;
        }
        fail();
      }, fail);
    } catch (e) { fail(); }
  }
  if (window.PhoneApps) { try { PhoneApps.init({ toast: toast, openSheet: openSheet, openBrave: openBrave, ytMode: YT_MODE, baroview: BAROVIEW_TAB }); } catch (e) {} }
  if (VIDEO_TAB !== 'off' && $('btnVideoApps')) {
    var videoGrid = $('homeTools'), videoSub = videoGrid && videoGrid.querySelector('.tools-sub');
    if (videoGrid && videoSub) videoGrid.insertBefore($('btnVideoApps'), videoSub);   // 홈 도구 맨 끝(규정 도우미 다음) — 앞의 칸들이 「PC 연결」 앞으로 옮겨진 뒤라 이렇게 해야 맨 끝에 온다
    /* v9.94(O-0821): 「OTT」 ↔ 「S-Office」 자리 맞바꿈(대표님이 OTT 를 더 자주 쓰셔서). 두 칸 모두 칸 하나 크기라 이 한 번의 맞교환으로 끝난다 — 이름·그림·누르기·id 는 건드리지 않고 순서만.
     * 스위치 HOME_OTT_FIRST: 'on' = OTT 가 S-Office 의 옛 자리(회의록 다음), S-Office 가 OTT 의 옛 자리 · 'off' = 이 블록이 아무것도 안 해 v9.93 순서 그대로(되돌리는 길 — 새 번호로 재배포). */
    if (HOME_OTT_FIRST !== 'off') {
      var swDocs = $('btnDocs'), swOtt = $('btnVideoApps');
      if (swDocs && swOtt && swDocs.parentNode === videoGrid && swOtt.parentNode === videoGrid) {
        var swNext = swDocs.nextSibling;
        if (swNext === swOtt) videoGrid.insertBefore(swOtt, swDocs);
        else { videoGrid.insertBefore(swDocs, swOtt); videoGrid.insertBefore(swOtt, swNext); }
      }
    }
    if (BRAVE_DIRECT) {   // v9.79 와 똑같은 「유튜브」 칸(되돌리는 길). phone-apps.js 가 없을 때도 이 모양으로 안전하게
      $('btnVideoApps').setAttribute('aria-label', '유튜브, Brave로 열기');
      $('btnVideoApps').querySelector('use').setAttribute('href', '#i-shield');
      $('btnVideoApps').querySelector('b').textContent = '유튜브'; { var _vs = $('btnVideoApps').querySelector('small'); if (_vs) _vs.textContent = 'Brave로 열기'; }   // O-1321: 칸 아래 설명을 지워 small 이 없다
      $('btnVideoApps').style.display = ''; $('btnVideoApps').addEventListener('click', openBrave);
    } else {
      $('btnVideoApps').style.display = ''; $('btnVideoApps').addEventListener('click', function () { try { PhoneApps.openVideoSheet(); } catch (e) { toast('OTT 목록을 열지 못했습니다 — 다시 눌러 주십시오.'); } });
    }
  }

  /* ---- 「게임」 칸(v9.83, O-0783) = 홈 맨 끝 칸(OTT 다음). 누르면 「한 판 둘까요?」 시트 → 게임을 앱 안 고정 층(#gameRoot)에서 연다. 로직은 games.js(GamesTab) ----
   *   게임 파일은 www/games/<id>/ 에 담은 원본 그대로의 복사본(deploy/sync_games.sh) — 인터넷 없이도 열리고, 같은 출처라 두던 판(localStorage janggi.*)이 이어진다.
   *   칸 id = btnGames. 옛 「영상 정리」 첨부 칸·그 입력 id 와 겹치지 않는다(v9.80 사고 — 시험이 두 이름의 부재를 검사).
   *   스위치 GAME_TAB: 'on' = 칸 보임 · 'off' = 칸이 보이지 않고 목록·층 코드가 불리지 않는다(v9.82 와 같음).
   *   스위치 GAME_OPEN: 'app' = 앱 안 층(기본) · 'tab' = Pages 주소를 크롬 맞춤 탭으로(준비해 둔 대체 길 — 즉시 전환이 아니라 새 번호 재배포가 필요. 탭 모드의 두던 판은 폰 기본 브라우저가 같을 때만 이어진다).
   *   스위치 GAME_LIST: 'sheet' = 칸 → 시트(기본) · 'auto' = 게임이 하나뿐이면 시트를 건너뛰고 바로 게임으로(게임이 둘 이상이면 자동으로 시트).
   *   연타 잠금은 v9.81 의 PhoneApps.tryLock()(700ms)을 시트 줄(과 GAME_LIST='auto' 의 곧바로 열기)이 쓴다. 서버·저장·새 권한 없음. */
  var GAME_TAB = 'on';
  var GAME_OPEN = 'app';
  var GAME_LIST = 'sheet';
  if (GAME_TAB !== 'off' && window.GamesTab && $('btnGames')) {
    try {
      GamesTab.init({ toast: toast, open: GAME_OPEN, list: GAME_LIST });
      var gameGrid = $('homeTools'), gameSub = gameGrid && gameGrid.querySelector('.tools-sub');
      if (gameGrid && gameSub) gameGrid.insertBefore($('btnGames'), gameSub);   // 홈 도구 맨 끝(OTT 다음) — 앞 칸들이 늘거나 줄어도(성과 합침 등) 항상 맨 끝
      { var _gs = $('btnGames').querySelector('small'); if (_gs) _gs.textContent = GamesTab.tileSub(); }   // O-1321: small 이 없어도 아래 줄(aria-label·보이기·누름 연결)이 이어지게
      $('btnGames').setAttribute('aria-label', GamesTab.tileLabel());
      $('btnGames').style.display = '';
      $('btnGames').addEventListener('click', function () { try { GamesTab.onTile(); } catch (e) { toast('게임 목록을 열지 못했습니다 — 다시 눌러 주십시오.'); } });
    } catch (e) {}
  }

  /* ---- 홈 도구 칸 순서(v10.3) — 앞의 모든 칸 정리가 끝난 맨 마지막에 한 번만 자리를 맞춘다. 칸 이름·그림·누르기·id·스위치는 건드리지 않고 순서만.
   *   순서(3열, 위→아래·왼쪽→오른쪽): 게임·OTT·업무 앱 / 카메라·명함 검색·건강 / 성과·사진첩·공유함 / 규정 도우미·S-Office·회의록.
   *   목록에 없는 칸(아이디어·승진 등 숨은 칸)은 건드리지 않고, 꺼져 있는 칸은 그냥 건너뛴다(보이는 칸 순서만 위와 같다).
   *   스위치 HOME_TILE_ORDER: 'on' = 위 순서 · 'off' = 이 블록이 아무것도 안 해 v10.2 순서 그대로(되돌리는 길 — 새 번호로 재배포). */
  var HOME_TILE_ORDER = 'on';
  if (HOME_TILE_ORDER !== 'off') {
    try {
      var ordGrid = $('homeTools'), ordSub = ordGrid && ordGrid.querySelector('.tools-sub');
      if (ordGrid && ordSub) {
        ['btnGames', 'btnVideoApps', 'btnHub', 'btnScanTab', 'btnSearchToggle', 'btnHealth', 'btnAch', 'btnAlbum', 'btnLocker', 'btnReg', 'btnDocs', 'btnMeetings'].forEach(function (id) {
          var t = $(id); if (t && t.parentNode === ordGrid) ordGrid.insertBefore(t, ordSub);   // 차례로 「PC 연결」 소제목 바로 앞으로 → 목록 순서대로 쌓임
        });
      }
    } catch (e) {}
  }

  /* ---- 「만화」 칸(v10.27, O-0950) = 홈 도구 맨 끝 칸. 누르면 앱 안 「만화」 화면(서재 → 회차 목록 → 읽기). 로직은 manga.js(MangaTab) ----
   *   PC 의 만화 폴더에 둔 파일을 PC 의 중계 프로그램이 줄여 서버 임시 보관함에 올리고, 앱이 서버 함수(manga_*)·서명 주소(manga-file)로 받아 읽는다. 연동 암호는 다른 PC 연동 기능과 같은 값.
   *   스위치 MANGA_UI: 'on' = 칸 보임 · 'off' = 칸이 보이지 않고 화면 코드가 불리지 않는다(v10.26 과 같음). 새 권한·새 네이티브 코드 없음. */
  var MANGA_UI = 'on';
  var MANGA_WEB = 'on';        // v10.28(O-0954): 'off' = 「웹툰 찾기」 칸과 웹툰 표시가 없어 v10.27 과 같다(PC 쪽 스위치는 voice-memo-collector\manga_web.OFF)
  var MANGA_PLATFORMS = 'on';  // v10.31(O-0967): 'off' = 웹툰 탭의 「플랫폼」 줄·전체 플랫폼 시트 없이 v10.30 화면 그대로(PC 쪽 스위치는 manga_platforms.OFF, 플랫폼별은 manga_platforms.json 의 read)
  var MANGA_EASY = 'on';       // v10.32(O-0980): 'off' = 읽기 화면의 「편하게 보기」(띠 한 줄·톡 구역·음량·자동 내림·화면 켜 두기·다음 화 이어 가기)가 모두 없어져 v10.31 과 같다
  var MANGA_BROWSE = 'on';     // v10.30(O-0961·O-0960): 'off' = 「서재 | 웹툰」 탭·전체 목록·담지 않고 열기·회차 정렬 없이 v10.28 화면 그대로(PC 쪽 스위치는 manga_browse.OFF). PC 만화 빼기는 별개로 켜 둠(PC 쪽 manga_localremove.OFF 로 끔)
  if (MANGA_UI !== 'off' && window.MangaTab && $('btnManga')) {
    try {
      MangaTab.init({ web: MANGA_WEB !== 'off', browse: MANGA_BROWSE !== 'off', platforms: MANGA_PLATFORMS !== 'off', easy: MANGA_EASY !== 'off', kb: kbPlugin, screen: function (on) { try { var kb = kbPlugin(); if (!kb || !kb.keepScreenOn) return false; if (on || (!upWakeOn && !callWakeNative)) { var pr = kb.keepScreenOn({ on: !!on }); if (pr && pr.catch) pr.catch(function () {}); } return true; } catch (e) { return false; } }, openUrl: function (u) { var w = null; try { w = window.open(u, '_blank'); } catch (e) {} if (!w) toast('링크를 열지 못했습니다.'); }, toast: toast, getPass: getSyncPass, askPass: function (m) { showSyncGate(true, m); }, openScreen: function () { openScreen($('mangaView')); },
        cfg: function () { var c = window.OfficeBridge && OfficeBridge.CONFIG; return c ? { url: c.url, key: c.key } : null; } });
      var mgGrid = $('homeTools'), mgSub = mgGrid && mgGrid.querySelector('.tools-sub');
      if (mgGrid && mgSub) mgGrid.insertBefore($('btnManga'), mgSub);   // 홈 도구 맨 끝 — 위 「홈 도구 칸 순서」 정리가 끝난 뒤라 항상 맨 끝
      $('btnManga').style.display = '';
      $('btnManga').addEventListener('click', function () { try { MangaTab.open(); } catch (e) { toast('만화 화면을 열지 못했습니다 — 다시 눌러 주십시오.'); } });
    } catch (e) {}
  }

  /* ---- 문서 뷰어: 화면 열기/연결(로직은 docviewer.js) ---- */
  var docsView = $('docsView');
  function openDocs() {
    openScreen(docsView);
    if (window.SmartDocs && SmartDocs.showPick) { try { SmartDocs.showPick(); } catch (e) {} }
  }
  // v6.9: 최근 연 문서 삭제·비우기 확인은 앱 확인 시트로(confirm() 금지)
  if (window.SmartDocs && SmartDocs.init) { try { SmartDocs.init({ toast: toast, confirm: function (t, m, label, fn, o) { openSheet(t, m, label, fn); if (o && o.positive && sheetConfirm) { sheetConfirm.classList.remove('danger'); var _u = sheetConfirm.querySelector('use'); if (_u) _u.setAttribute('href', '#' + (o.icon || 'i-check')); } },   // v8.7: 「스토어 열기」 같은 여는 동작은 빨간 휴지통 대신 보통 버튼
    ask: askKFromDoc,
    edit: { download: downloadAttachment },                      // O-0171 PC에서 편집하기 — 고친 파일 받기는 채팅 첨부와 같은 저장 경로
    chat: function () { chatFromDocs = true; openChat(); },
    origin: docBackTo }); } catch (e) {} }   // v9.95(O-0823): 뷰어에서 뒤로 → 문서를 눌렀던 화면(채팅 그 자리·공유함)   // O-0548 뷰어 [💬] → 채팅(뒤로 가면 보던 문서로)
  /* v9.66(O-0696): 폰(네이티브)에 파일 한 개를 저장하는 공용 길 — S-Office 「사본 저장」이 쓰던 것을 이름 붙여 꺼냈다(동작 그대로).
   *   폰은 blob 다운로드가 파일을 못 만든다(v6.7) → 공유함에 올린 공개 주소를 네이티브 FileDownload 로 받는다. PC판은 blob + <a download>.
   *   승진 「백업 내려받기」도 이 함수를 쓴다(PromoTab.init 의 saveFile). */
  // 사본 저장 → Promise({ok, name, open?, quiet?}) — 저장 직후 안내 시트는 틀(so-core.js)이 띄운다. 실패하면 reject(틀이 앱 안 보관·다시 시도를 안내)
  function savePhoneFile(file, opt) {        // opt.quiet = 올리기 실패 안내를 이 함수가 띄우지 않음(호출한 쪽이 보여 준다 — 승진 백업)
    var fname = safeDownloadName(file.name || '문서');
    if (!isNativeApp()) {
      var bu = URL.createObjectURL(file), a = document.createElement('a');
      a.href = bu; a.download = fname; a.rel = 'noopener'; document.body.appendChild(a); a.click();
      setTimeout(function () { try { document.body.removeChild(a); URL.revokeObjectURL(bu); } catch (e) {} }, 5000);
      toast('다운로드 폴더에 저장했습니다.'); return Promise.resolve({ ok: true, quiet: true, name: fname });
    }
    var FD = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.FileDownload;
    function dl(url) {
      if (!FD || !FD.download) { nativeDownload(url, fname); return Promise.resolve({ ok: true, quiet: true, name: fname }); }   // 옛 빌드: 예전 길(웹페이지로 받기)
      return FD.download({ url: url, name: fname, open: false }).then(function (r) {
        var saved = (r && r.name) || fname, id = r && r.id;
        return { ok: true, name: saved, open: (id != null && FD.open) ? function () { return FD.open({ id: String(id), mime: (r && r.mime) || file.type || '', askPermission: true }); } : null };
      }, function (e) {
        if (e && e.code === 'CANCELLED') { var ce = new Error('다운로드를 취소했습니다'); ce.friendly = '다운로드를 취소했습니다'; throw ce; }   // 취소는 저장 성공이 아니다: 틀이 실패 흐름(앱 안 보관·다시 시도)으로 처리
        nativeDownload(url, fname); return { ok: true, quiet: true, name: fname };   // 앱 저장이 안 되면 웹페이지로 받기로 넘어간다(예전과 같음)
      });
    }
    var url = docScanUrls[matKey(file)];
    if (url) return dl(url);
    if (!(opt && opt.quiet)) toast('폰에 저장하려면 먼저 공유함에 올립니다…', 3000);
    return docScanShare(file, !!(opt && opt.quiet)).then(function (saved) {
      var u = saved && saved[0] && saved[0].url;
      if (!u) throw new Error('저장 주소를 받지 못했습니다');
      return dl(u);
    });
  }

  /* S-Office(js/smartoffice/so-core.js) 연결: 토스트·확인 시트·「사본 저장」(폰은 공유함 공개 주소로 받는다 — 문서 스캔 [폰에 저장]과 같은 길) */
  if (window.SOffice && SOffice.configure) {
    try {
      SOffice.configure({
        toast: function (m, ms) { toast(m, ms, false, true); },   // v10.3: 아래 도구줄을 가리지 않게 도구줄 위쪽에 띄운다
        dismiss: function () { closeSheet(); },   // 문서를 닫을 때 떠 있던 확인 시트도 함께 닫는다
        // 저장·열기 같은 보통 단추는 파란색, 「그래도 닫기」처럼 잃는 일만 빨간 단추(o.danger). o.extra = 가운데 단추, o.cancelLabel = 맨 아래 단추 이름
        confirm: function (t, m, label, fn, o) {
          o = o || {};
          var danger = !!o.danger || /그래도|삭제|지우/.test(label || '');
          openSheet(t, m, label, fn, null, o.extra || null, { positive: !danger, cancelLabel: o.cancelLabel, recmsg: true, main: o.main });   // v10.3: 줄바꿈이 보이고(여러 줄 안내) 글이 잘리지 않게 · 기본 단추 강조
          if (o.emph && sheetMsg) { var eb = document.createElement('b'); eb.textContent = o.emph; eb.style.cssText = 'display:block;margin-top:10px;font-size:15.5px;color:var(--text)'; sheetMsg.appendChild(eb); }   // 맨 끝에 눈에 띄는 한 줄
        },
        save: savePhoneFile
      });
    } catch (e) {}
  }

  /* ---- O-0544 문서 뷰어 「수정 요청」 — 보내기 · 취소 · 상태(화면은 markup.js) ----
   *   [PC로 보내기] → 채팅 첨부 통로(sendChatDocAsk, 연동 암호 확인 submit_memo)로 한 행:
   *     note = 사람이 읽는 요약(채팅 말풍선은 이 요약 글만) · files = 짚은 곳 그림(mark_N.jpg) + (폰 원본이면) 원본 파일
   *     meta.markup = {v, doc:{name,ext,key,pages,src:{type:pc_path|url|upload}, after_rid}, marks:[…], opts}
   *   PC 응답기(markup_intake.py)가 케이 판단 없이 작업실(markup)로 넘기고 「받았어요 …(작업 #N)」으로 답한다.
   *   [요청 취소] → meta.markup_cancel = {rid} 한 행(PC가 작업을 멈추고 답한다). 상태는 작업 카드와 같은 목록(list_office_orders_by_source). */
  function mkDataUrlToFile(du, name) {
    try {
      var m = /^data:([^;]+);base64,(.*)$/.exec(du || ''); if (!m) return null;
      var bin = atob(m[2]), u = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      return new File([u], name, { type: m[1] });
    } catch (e) { return null; }
  }
  function mkSend(p) {
    if (!window.OfficeBridge) return Promise.reject(new Error('보내기 준비가 되지 않았습니다'));
    if (!getSyncPass()) {
      try { window.dispatchEvent(new CustomEvent('smartBadPass', { detail: { need: true } })); } catch (x) {}
      var pe = new Error('연동 암호가 필요합니다'); pe.friendly = '연동 암호를 넣으신 뒤 다시 눌러 주십시오'; return Promise.reject(pe);
    }
    var d = p.doc || {}, s = d.src || {}, entries = [], src;
    if (s.pcPath) src = { type: 'pc_path', path: s.pcPath };
    else if (s.url) src = { type: 'url', url: s.url };
    else if (s.file) {
      if ((s.file.size || 0) > CHAT_CHUNK_LIMIT) { var be = new Error('원본이 너무 큽니다'); be.friendly = '원본이 45MB를 넘어 폰에서 보낼 수 없습니다 — PC에 있는 파일로 열어 주십시오'; return Promise.reject(be); }
      src = { type: 'upload', file: { name: d.name, size: s.file.size || 0 } };
    } else return Promise.reject(new Error('원본 파일이 없습니다'));
    var marks = (p.marks || []).map(function (m) {
      var shot = '';
      if (m.shot) { var f = mkDataUrlToFile(m.shot, 'mark_' + m.n + '.jpg'); if (f) { entries.push({ file: f }); shot = f.name; } }
      var o = {}; for (var k in m) if (m.hasOwnProperty(k)) o[k] = m[k];
      o.shot = shot; return o;
    });
    if (src.type === 'upload') entries.push({ file: new File([s.file], d.name, { type: s.file.type || 'application/octet-stream' }) });
    var lines = marks.map(function (m) { return m.n + ') ' + m.page + '쪽 「' + String(m.label || m.text || '').slice(0, 30) + '」 → ' + m.note; });
    var head = '✏️ 「' + d.name + '」 수정 요청 ' + marks.length + '건을 PC로 보냈습니다' + (d.after_rid ? ' (앞 요청에 이어서)' : '');
    var note = head + '\n' + lines.join('\n');
    var id = OfficeBridge.uuid(), tok = OfficeBridge.token();
    var msg = { role: 'me', text: note, ts: Date.now(), id: id, token: tok, answered: false, files: [], up: true, uploading: true };
    chatMsgs.push(msg); saveChatMsgs(); if (isOpen(chatView)) renderChat(); updateSendEnabled();
    var memo = { id: id, token: tok, thread: chatThread, title: ('수정 요청 · ' + d.name).slice(0, 40), note: note,
                 extraMeta: { markup: { v: 1, doc: { name: d.name, ext: d.ext, key: d.key, pages: d.pages || 0, src: src, after_rid: d.after_rid || null },
                                        marks: marks, opts: { marked_pdf: true } } } };
    return OfficeBridge.sendChatDocAsk(memo, entries).then(function () {
      msg.uploading = false; saveChatMsgs(); if (isOpen(chatView)) renderChat();
      startChatReconcile(); kickOrderPoll();
      return { rid: id };
    }, function (e) {
      msg.answered = true; msg.uploading = false;
      chatMsgs.push({ role: 'k', text: '수정 요청을 PC로 보내지 못했습니다(' + ((e && (e.friendly || e.message)) || '알 수 없는 오류') + '). 문서 화면에서 다시 눌러 주십시오. 적어 두신 요청은 그대로 남아 있습니다.', ts: Date.now() });
      saveChatMsgs(); if (isOpen(chatView)) renderChat(); updateSendEnabled();
      throw e;
    });
  }
  function mkCancel(rid) {
    if (!window.OfficeBridge || !getSyncPass()) return Promise.reject(new Error('연동 암호가 필요합니다'));
    var id = OfficeBridge.uuid(), tok = OfficeBridge.token(), note = '✏️ 보낸 수정 요청을 취소해 주십시오';
    chatMsgs.push({ role: 'me', text: note, ts: Date.now(), id: id, token: tok, answered: false, files: [], up: true });
    saveChatMsgs(); if (isOpen(chatView)) renderChat();
    return OfficeBridge.sendChatDocAsk({ id: id, token: tok, thread: chatThread, title: '수정 요청 취소', note: note, extraMeta: { markup_cancel: { rid: rid } } }, [])
      .then(function () { startChatReconcile(); kickOrderPoll(); return true; });
  }
  function mkStatus(rids) {
    var pass = getSyncPass();
    if (!pass || !(window.OfficeBridge && OfficeBridge.listOfficeOrdersBySource)) return Promise.resolve({});
    return OfficeBridge.listOfficeOrdersBySource(rids, pass).then(function (rows) {
      var m = {}; (rows || []).forEach(function (r) { if (r && r.source_id) m[r.source_id] = { status: r.status || '', job_status: r.job_status || '', job_seq: r.job_seq || 0, result: r.result || '' }; });
      return m;
    });
  }
  if (window.SmartMarkup) {
    SmartMarkup.setHost({ send: mkSend, cancel: mkCancel, status: mkStatus, toast: toast,
      sttBusy: function () { return !!(convoOn || (stt && stt.on)); },   // 음성 대화 · 채팅 받아쓰기 중이면 메모 받아쓰기를 켜지 않는다(설계 8절 잠금)
      sfx: function () { return sfxMode; },
      goChat: function () { if (window.SmartDocs && SmartDocs.goChat) SmartDocs.goChat(); },   // O-0548: 수정 요청 화면의 [💬] · [채팅 보기] · [작업 현황에서 보기] → 뷰어와 같은 길(뒤로 가면 그 화면 그대로)
      openChat: function () { openChat(); },
      reopenFix: function () { if (window.SmartDocs && SmartDocs.openFix) SmartDocs.openFix(); },
      setOrig: function (f) { if (window.SmartDocs && SmartDocs.setOrig) SmartDocs.setOrig(f); } });
    // 옷·설정 → 설정 「길게 눌러 수정 요청 켜기」(이 기기에만 저장)
    (function () {
      var cb = $('kwMkLong'); if (!cb) return;
      cb.checked = SmartMarkup.longPressOn();
      cb.addEventListener('change', function () { SmartMarkup.setLongPress(cb.checked); toast(cb.checked ? '문서를 길게 누르면 수정 요청이 켜집니다' : '길게 누르기로는 켜지지 않습니다. [✏️ 고치기]로 여십시오'); });
    })();
  }

  /* ---- O-0626 회의록 상세 「맞춤 정리본 받기」 — 보내기 · 취소 · 상태(화면은 mtg-out.js) ----
   *   [PC로 보내 만들기] → 수정 요청과 같은 채팅 첨부 통로(sendChatDocAsk, 연동 암호 확인 submit_memo)로 첨부 0개 한 행:
   *     note = 사람이 읽는 한 줄(채팅 말풍선은 이 글만) · meta.meeting_out = {v:1, action:'make'|'resend', memo_id, id8, fmt, out, ver, redo_of, note, name?}
   *     (회의 내용은 들어가지 않는다 — PC 가 저장된 원문으로 만든다.)
   *   [요청 취소] → meta.meeting_out_cancel = {rid} 한 행. 상태는 작업 카드와 같은 목록(list_office_orders_by_source).
   *   결과 파일은 PC 가 평소 채팅 첨부로 보낸다(파일 이름 규칙은 mtg-out.js 머리말). */
  function moSend(p) {
    if (!window.OfficeBridge) return Promise.reject(new Error('보내기 준비가 되지 않았습니다'));
    if (!getSyncPass()) {
      try { window.dispatchEvent(new CustomEvent('smartBadPass', { detail: { need: true } })); } catch (x) {}
      var pe = new Error('연동 암호가 필요합니다'); pe.friendly = '연동 암호를 넣으신 뒤 다시 눌러 주십시오'; return Promise.reject(pe);
    }
    var ttl = cutText(p.memo_title || '회의', 30), lab = window.MtgOut ? MtgOut.label(p.fmt, p.out) : p.fmt;
    var note = (p.action === 'resend')
      ? '📄 「' + ttl + '」 ' + lab + ' v' + p.ver + ' 를 새 주소로 다시 받고 싶습니다'
      : '📄 「' + ttl + '」 ' + lab + (p.ver > 1 ? ' (v' + p.ver + ')' : '') + ' 만들기를 PC로 보냈습니다' + (p.note ? '\n요청: ' + p.note : '');
    var id = OfficeBridge.uuid(), tok = OfficeBridge.token();
    var msg = { role: 'me', text: note, ts: Date.now(), id: id, token: tok, answered: false, files: [], up: true, uploading: true };
    chatMsgs.push(msg); saveChatMsgs(); if (isOpen(chatView)) renderChat(); updateSendEnabled();
    var mo = { v: 1, action: p.action || 'make', memo_title: String(p.memo_title || '').slice(0, 120), memo_id: p.memo_id || '', id8: p.id8 || String(p.memo_id || '').replace(/-/g, '').slice(0, 8), fmt: p.fmt, out: p.out, ver: p.ver, redo_of: p.redo_of || null, note: p.note || '' };
    if (p.name) mo.name = p.name;
    var memo = { id: id, token: tok, thread: chatThread, title: ('정리본 요청 · ' + String(p.memo_title || '회의').replace(/\s+/g, ' ').trim()).slice(0, 100), note: note, extraMeta: { meeting_out: mo } };
    return OfficeBridge.sendChatDocAsk(memo, []).then(function () {
      msg.uploading = false; saveChatMsgs(); if (isOpen(chatView)) renderChat();
      startChatReconcile(); kickOrderPoll();
      return { rid: id };
    }, function (e) {
      msg.answered = true; msg.uploading = false;
      chatMsgs.push({ role: 'k', text: '정리본 요청을 PC로 보내지 못했습니다(' + ((e && (e.friendly || e.message)) || '알 수 없는 오류') + '). 회의록 화면에서 다시 눌러 주십시오.', ts: Date.now() });
      saveChatMsgs(); if (isOpen(chatView)) renderChat(); updateSendEnabled();
      throw e;
    });
  }
  function moCancel(rid) {
    if (!window.OfficeBridge || !getSyncPass()) return Promise.reject(new Error('연동 암호가 필요합니다'));
    var id = OfficeBridge.uuid(), tok = OfficeBridge.token(), note = '📄 보낸 정리본 요청을 취소해 주십시오';
    chatMsgs.push({ role: 'me', text: note, ts: Date.now(), id: id, token: tok, answered: false, files: [], up: true });
    saveChatMsgs(); if (isOpen(chatView)) renderChat();
    return OfficeBridge.sendChatDocAsk({ id: id, token: tok, thread: chatThread, title: '정리본 요청 취소', note: note, extraMeta: { meeting_out_cancel: { rid: rid } } }, [])
      .then(function () { startChatReconcile(); kickOrderPoll(); return true; });
  }
  function moChatFiles() {
    var out = [];
    chatMsgs.forEach(function (m) { if (m && m.role === 'k' && m.files && m.files.length) m.files.forEach(function (f) { if (f && f.url && f.name) out.push({ name: f.name, url: f.url, mime: f.mime || '', size: f.size || 0, ts: m.ts || 0 }); }); });
    return out;
  }
  // 정리본 파일 열기: 파일 주소(PC 보관함 7일)가 살아 있는지 1바이트로 먼저 본다. 죽었으면 오류 화면 대신 「다시 받기」를 권한다.
  function moOpenChecked(att, andFix, memo) {
    function go() {
      openDocFromChat(att);
      if (!andFix) return;
      var tries = 0, t = setInterval(function () {                     // 뷰어가 문서를 다 연 뒤 [✏️ 고치기] 시트를 바로 띄운다(25초 안 열리면 포기 — 직접 누르시면 됨)
        tries++;
        var ready = false; try { ready = !!(window.SmartDocs && SmartDocs.askContext && SmartDocs.askContext()); } catch (e) {}
        if (ready) { clearInterval(t); try { SmartDocs.openFix(); } catch (e) {} }
        else if (tries > 50) clearInterval(t);
      }, 500);
    }
    function dead() {
      openSheet('파일 주소가 만료됐습니다', '맞춤 정리본의 열람 주소는 7일 동안만 열려 있습니다. PC에서 같은 파일을 새 주소로 다시 받아 올까요? (다시 만드는 것이 아니라 약 20초면 옵니다.)',
        '다시 받기', function () {
          MtgOut.resendFor(att, memo || null).then(function (r) { toast(r ? 'PC로 보냈습니다. 약 20초 뒤 채팅으로 옵니다.' : '다시 받기를 보내지 못했습니다.'); },
            function () { toast('보내지 못했습니다. 인터넷 연결을 확인해 주십시오.'); });
        }, null, null, { positive: true, icon: 'i-refresh' });
    }
    var done = false;
    try {
      fetch(att.url, { headers: { Range: 'bytes=0-0' } }).then(function (r) {
        if (done) return; done = true;
        if (r.status === 400 || r.status === 401 || r.status === 403 || r.status === 404) dead(); else go();
      }, function () { if (done) return; done = true; go(); });                       // 통신 오류는 평소처럼 열어 보고, 뷰어가 자기 오류를 보인다
      setTimeout(function () { if (!done) { done = true; go(); } }, 6000);
    } catch (e) { go(); }
  }
  if (window.MtgOut) {
    MtgOut.setHost({ send: moSend, cancel: moCancel, status: mkStatus, chatFiles: moChatFiles, toast: toast,
      pass: function () { return !!getSyncPass(); },
      goChat: function () { openChat(); },
      openFile: function (att, memo) { moOpenChecked(att, false, memo); },
      pullPushes: function () { loadOfficePushes(); },
      memoById: function (i8) { for (var i = 0; i < meetingsRows.length; i++) if (String(meetingsRows[i].id || '').replace(/-/g, '').slice(0, 8).toLowerCase() === i8) return meetingsRows[i]; return null; } });
  }

  /* ---- v8.1(O-0154) 문서 뷰어 [케이에게 묻기·맡기기] ----
   * 대표님이 보던 문서(변환된 PDF / 엑셀 원본)를 채팅 첨부 통로로 케이에게 보낸다. 새 서버 테이블 없음.
   *   · PC가 이미 변환해 서버에 둔 PDF(문서 요청 행)가 살아 있으면 다시 올리지 않고 그 번호만 넘긴다(SmartDocs.checkRef).
   *   · 질문 글(note)에 「어느 문서 몇 쪽을 보다가」를 함께 적는다 → 케이 즉답·작업실 지시(원문) 어디로 가도 그대로 따라간다.
   *     meta.doc_ctx 에도 같은 내용을 구조로 남긴다(PC 응답기의 「큰 문서 나눠 읽기」 안내용).
   *   · 케이 답은 평소처럼 채팅(음성 대화 중이면 목소리로도). 보던 문서는 「문서 보기 → 이어서 보기」에 남는다. */
  // 받침 따라 을/를 (마지막 한글 글자 기준, 한글이 없으면 '을(를)')
  function josaEulReul(w) {
    var s = String(w || '');
    for (var i = s.length - 1; i >= 0; i--) { var c = s.charCodeAt(i); if (c >= 0xAC00 && c <= 0xD7A3) return ((c - 0xAC00) % 28) ? '을' : '를'; if (/[0-9A-Za-z]/.test(s[i])) break; }
    return '을(를)';
  }
  function docAskWhere(it) {
    if (it.kind === 'excel' && it.view !== 'pdf') return it.sheet ? ('「' + it.sheet + '」 시트') : '';
    return it.page ? (it.page + '쪽') : '';
  }
  function docAskLine(it, i, sent) {
    var w = docAskWhere(it), tot = (it.kind === 'excel' && it.view !== 'pdf') ? (it.sheets ? '시트 ' + it.sheets + '개' : '') : (it.pages ? '전체 ' + it.pages + '쪽' : '');
    var what = it.kind === 'excel' ? (sent.isPdf ? 'PDF로 바꾼 것' : '엑셀 원본') : (it.ext === 'pdf' ? 'PDF 원본' : 'PC가 PDF로 바꾼 것');
    return (i + 1) + ') ' + it.name + ' → 첨부 「' + sent.name + '」(' + what + ')' +
      (w ? ' · ' + (it.active ? '보던 곳 ' : '본 곳 ') + w : '') + (tot ? ' / ' + tot : '') + (it.active ? ' ← 지금 보던 문서' : '');
  }
  function askKFromDoc(p) {
    if (!p || !p.items || !p.items.length || !window.OfficeBridge) return;
    var items = p.items, act = items.filter(function (x) { return x.active; })[0] || items[0];
    var where = docAskWhere(act), wp = (where || '문서') + (items.length > 1 ? ' 외 ' + (items.length - 1) + '개' : '');
    var dispCap = '📄 「' + act.name + '」 ' + wp + josaEulReul(wp) + ' 보며';
    openChat();                                                     // 뷰어는 「열어 둔 문서」로 남는다(docviewer parked)
    var id = OfficeBridge.uuid(), tok = OfficeBridge.token();
    var dispFiles = items.map(function (x) {
      var b = x.orig || x.pdf;
      return { name: x.orig ? x.name : x.sendName, size: (b && b.size) || 0, mime: x.orig ? (x.orig.type || '') : 'application/pdf', kind: 'document' };
    });
    var msg = { role: 'me', text: dispCap + '\n' + p.question, ts: Date.now(), id: id, token: tok, answered: false,
                files: dispFiles, up: true, uploading: true };
    chatMsgs.push(msg); saveChatMsgs(); renderChat(); updateSendEnabled();
    function fail(text) {
      msg.answered = true; msg.uploading = false;
      chatMsgs.push({ role: 'k', text: text, ts: Date.now() });
      saveChatMsgs(); if (isOpen(chatView)) renderChat(); updateSendEnabled();
    }
    var checks = items.map(function (x) { return (x.ref && SmartDocs.checkRef) ? SmartDocs.checkRef(x.ref) : Promise.resolve(null); });
    Promise.all(checks).then(function (refs) {
      var entries = [], lines = [], dropped = [], ctxDocs = [];
      items.forEach(function (x, i) {
        var r = refs[i], blob = x.orig || x.pdf, name = x.orig ? x.name : x.sendName;
        if (r && !x.orig) {
          if (!x.pages && r.pages) x.pages = r.pages;
          entries.push({ ref: r, name: name, size: (x.pdf && x.pdf.size) || 0 });
        } else if (blob) {
          var single = items.length === 1;
          if ((blob.size || 0) > CHAT_CHUNK_LIMIT && !single) { dropped.push(x.name); return; }   // 여러 개 묶음엔 45MB까지만
          entries.push({ file: new File([blob], name, { type: x.orig ? (x.orig.type || 'application/octet-stream') : 'application/pdf' }) });
        } else { dropped.push(x.name); return; }
        lines.push(docAskLine(x, entries.length - 1, { name: name, isPdf: !x.orig }));
        ctxDocs.push({ name: x.name, file: name, ext: x.ext, kind: x.kind, view: x.view, page: x.page || 0, pages: x.pages || 0,
                       sheet: x.sheet || '', sheets: x.sheets || 0, active: !!x.active, reused: !!(r && !x.orig) });
      });
      (p.missing || []).forEach(function (n) { dropped.push(n); });
      if (!entries.length) { fail('보던 문서를 보내지 못했습니다. 문서를 다시 열고 [케이에게 묻기]를 눌러 주십시오.'); return; }
      var hw = where || '문서';
      var head = '[문서 보며 질문] 대표님이 스마트비서 문서 뷰어에서 「' + act.name + '」 ' + hw +
                 (act.pages && !(act.kind === 'excel' && act.view !== 'pdf') ? '(전체 ' + act.pages + '쪽)' : '') + josaEulReul(hw) + ' 보다가 보내셨습니다.';
      var note = p.question + '\n\n' + head + '\n보낸 문서:\n' + lines.join('\n') +
                 (dropped.length ? '\n(못 보낸 문서: ' + dropped.join(', ') + ' — 내용은 추측하지 말 것)' : '');
      var memo = { id: id, token: tok, thread: chatThread, title: act.name.slice(0, 40), note: note,
                   extraMeta: { speak: !!convoOn, doc_ctx: { v: 1, all: !!p.all, chip: p.chip || null, docs: ctxDocs } } };
      if (dropped.length) toast('너무 크거나 사본이 없는 문서는 빼고 보냈습니다: ' + dropped.join(', '));
      var one = entries.length === 1 && entries[0].file && entries[0].file.size > CHAT_CHUNK_LIMIT;
      var work = one ? OfficeBridge.sendChatChunked(memo, entries[0].file) : OfficeBridge.sendChatDocAsk(memo, entries);
      if (one) toast('큰 문서라 나눠 올립니다 — 시간이 걸릴 수 있습니다.');
      return work.then(function () {
        msg.uploading = false; saveChatMsgs();
        if (isOpen(chatView)) renderChat();
        startChatReconcile(); kickOrderPoll();
        toast('보던 문서는 「문서 보기 → 이어서 보기」에 그대로 있습니다.');
      });
    }).catch(function (e) {
      var why = (e && (e.friendly || e.message)) || String(e);
      fail('문서를 케이에게 보내지 못했습니다(' + why + '). 인터넷 연결을 확인하고 문서 화면에서 다시 눌러 주십시오.');
    });
  }
  if ($('btnDocs')) $('btnDocs').addEventListener('click', openDocs);
  // 채팅 첨부(케이가 보낸 문서)의 [뷰어로 보기] → 문서 뷰어 화면으로 바로 표시
  function openDocFromChat(att) {
    openScreen(docsView);
    if (window.SmartDocs && SmartDocs.viewChatAttachment) { try { SmartDocs.viewChatAttachment(att); } catch (e) { toast('문서를 여는 데 실패했습니다.'); } }
  }

  /* ---- 다른 앱에서 "공유/열기 → 스마트비서"로 넘어온 문서를 뷰어로 표시 ----
     네이티브(MainActivity)가 content:// 파일을 읽어 base64로 넘겨준다.
     여기서 File 객체로 복원해 SmartDocs.handleLocalFile에 태우면
     PDF는 폰에서 바로, 오피스·한글·엑셀은 기존 변환 경로(OfficeBridge kind='doc')로 표시된다. */
  function b64ToBytes(b64) {
    var bin = atob(b64 || ''); var len = bin.length; var bytes = new Uint8Array(len);
    for (var i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  function openSharedDoc(d) {
    if (!d) return;
    if (d.error) {
      // v6.6: 「공유/열기」는 폰 안에서 파일을 통째로 옮기는 방식이라 60MB까지만(네이티브 제한 유지).
      //   더 큰 파일은 앱 안에서 직접 고르면 5GB까지 된다 — 그 길을 알려 준다.
      var tip = /60MB/.test(d.error) ? ' 큰 파일은 스마트비서의 「문서 보기」·「공유함」·채팅 첨부에서 직접 고르면 5GB까지 보낼 수 있습니다.' : '';
      toast((d.error || '공유된 문서를 여는 데 실패했습니다.') + tip); return;
    }
    try {
      var bytes = b64ToBytes(d.b64);
      var f = new File([bytes], d.name || 'document', { type: d.mime || 'application/octet-stream' });
      openScreen(docsView);
      if (window.SmartDocs && SmartDocs.handleLocalFile) { SmartDocs.handleLocalFile(f); }
      else { toast(soName() + '를 준비하지 못했습니다.'); }
    } catch (e) { toast('공유된 문서를 여는 데 실패했습니다.'); }
  }
  // 조기 스텁(index.html head)을 실제 처리기로 교체하고, 그동안 큐에 쌓인 것을 처리한다.
  window.__smartSharedDoc = function (name, mime, b64) { openSharedDoc({ name: name, mime: mime, b64: b64 }); };
  window.__smartSharedDocError = function (msg, name) { openSharedDoc({ error: msg, name: name }); };
  (function () {
    try {
      var q = window.__smartSharedDocQueue || [];
      window.__smartSharedDocQueue = [];
      for (var i = 0; i < q.length; i++) openSharedDoc(q[i]);
    } catch (e) {}
  })();

  /* ---- 푸시 알림(FCM): 등록·수신은 push.js. 여기선 대화 화면과 연결만 한다 ---- */
  window.addEventListener('smartOpenChat', function () { openChat(); });          // 알림 탭 → 대화 열기
  // v5.9: 채팅을 켜 둔 채 앱을 나갔다 돌아오면(폰 복귀·PC 창 전환) 그사이 온 첫 메시지의 시작으로.
  //   알림 탭은 smartOpenChat → openChat 이 다시 처리하므로, 여기선 경계만 붙잡고 다시 그린다.
  document.addEventListener('visibilitychange', function () {
    if (document.hidden || !isOpen(chatView) || chatSearchOn) return;
    armChatAnchor('resume', getSeenHW());
    renderChat();
  });
  window.addEventListener('smartOpenHealth', function () { openHealth(); });       // 건강 리마인더 탭 → 건강 탭 열기
  // v8.2(O-0158): 보내기가 연동 암호 문제로 막히면(틀림/없음) 암호 창 — 대화 동기화의 badpass 처리와 같은 방식
  window.addEventListener('smartBadPass', function (ev) {
    var need = !!(ev && ev.detail && ev.detail.need);
    if (!need) setSyncPass('');
    showSyncGate(true, need ? '보내려면 연동 암호가 필요합니다. 입력해 주십시오.' : '암호가 맞지 않습니다. 다시 입력해 주십시오.');
  });
  window.addEventListener('smartChatPush', function () {                          // 앱 열려 있을 때 수신 → 답 당겨오기
    startChatReconcile(); reconcileChat();
    loadOfficePushes();                                                           // 케이 방송 푸시일 수도 있으니 함께 확인
    loadChatSync();                                                               // 다른 기기에서 온 대화도 함께 확인
    setTimeout(function () { readPull(); }, 5000);                                // (O-0201) 다른 기기에서 바로 읽었으면 곧 숫자를 내린다(정기 조회 30초를 기다리지 않게)
  });
  // v9.1(O-0209): 「다른 기기(PC판)에서 읽음」 조용한 푸시 — 앱이 살아 있으면 읽음 기준을 바로 받아 홈 말풍선·위젯 수를 내린다.
  //   (알림 서랍·위젯은 네이티브 KClear 가 앱이 꺼져 있어도 내린다. 여기는 앱 화면의 숫자를 30초 기다리지 않게 하는 몫)
  window.addEventListener('smartReadClear', function () { readPull(); });
  /* ---- v7.7(O-0134) 안읽음 실시간 갱신 — 앱을 껐다 켜지 않아도 새 메시지가 바로 보이게 ----
   * 대표님 불편: 「채팅에 안 읽은 메시지가 있으면 앱을 껐다 켜야만 보인다」.
   * 원인: 채팅 화면 밖에서 케이 방송(loadOfficePushes)·다른 기기 대화(loadChatSync)를 받는 때가
   *   ① 앱 시작 ② 채팅 열기 ③ 앱이 앞에 떠 있을 때 푸시 수신 — 이 셋뿐이었다.
   *   · 앱이 뒤에 있을 때 온 푸시는 OS 알림으로만 가고(pushNotificationReceived 가 안 불림), 알림을 누르지 않고
   *     아이콘·최근 앱으로 돌아오면 아무것도 다시 받지 않았다.
   *   · 무푸시 방송(--no-push, 조용시간 --quiet-auto)·PC에서 나눈 대화는 푸시가 없어 앱 시작 때만 보였다.
   *   · 조회 하나가 멈추면 officeLoading 이 true 로 굳어 푸시가 와도 다시 안 받았다(→ 15초 타임아웃·45초 풀기로 해결).
   * 해법: 화면이 보이는 동안만 LIVE_INTERVAL 마다 조용히 받고, 앱이 앞으로 돌아온 순간·홈으로 돌아온 순간 즉시 한 번 받는다.
   *   화면이 꺼지거나 앱이 뒤로 가면 타이머를 멈춘다(배터리). 안읽음 계산·중복 방지·알림(notice) 제외·채팅 화면 즉시 읽음은
   *   기존 loadOfficePushes/loadChatSync 규칙 그대로(hasBroadcast·hasChatRow·isSeenTs).
   * 간격 30초 근거: 푸시가 오는 메시지는 푸시 수신·복귀 즉시 경로로 바로 뜨고, 이 타이머는 푸시 없는 메시지의 안전망이다.
   *   조회 2건(보통 빈 목록, 1KB 미만)이 30초마다 = 화면 켜진 1시간에 240건 — 서버·데이터 부담은 무시할 수준이고,
   *   LTE 무선 모듈이 한 번 깨면 수 초 켜져 있으므로 10초 이하로 줄이면 사실상 계속 켜진 상태가 돼 배터리를 먹는다. */
  var LIVE_INTERVAL = 30000, LIVE_MIN_GAP = 3000;   // 30초마다 · 복귀/홈 이벤트가 겹쳐도 3초 안엔 한 번만
  var liveTimer = null, liveLastAt = 0, liveAppActive = true, liveReady = false;
  function liveVisible() { return !document.hidden && liveAppActive; }
  function liveRefresh() {
    if (!liveReady || !liveVisible()) return;
    var now = Date.now();
    if (now - liveLastAt < LIVE_MIN_GAP) return;
    liveLastAt = now;
    readPull(function () {                         // (O-0201) 다른 기기에서 읽은 데까지 먼저 맞춘 뒤 새것을 센다(읽음 공유가 꺼져 있으면 곧바로 아래 실행)
      loadOfficePushes();                          // 케이 방송(새것만 — 세션 high-water 이후)
      loadChatSync();                              // 다른 기기(PC 등)에서 나눈 대화(암호 있을 때만)
    });
    if (anyAwaiting()) startChatReconcile();       // 보낸 질문의 답 기다리는 중이면 확인 재개
    try { ofPull(); } catch (e) {}                 // (O-0487) 케이 옷 기기 간 맞추기(작은 조회 한 건)
  }
  function startLive() { if (liveTimer || !liveVisible()) return; liveTimer = setInterval(liveRefresh, LIVE_INTERVAL); }
  function stopLive() { if (liveTimer) { clearInterval(liveTimer); liveTimer = null; } }
  function liveForeground() { startLive(); try { aoCheckNewDay(); } catch (e) {} liveRefresh(); }   // (O-0616) 날이 바뀌었으면 옷 자동 바꾸기 확인
  document.addEventListener('visibilitychange', function () { if (document.hidden) stopLive(); else liveForeground(); });
  if (window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.App) {
    try {
      Capacitor.Plugins.App.addListener('appStateChange', function (st) {
        liveAppActive = !!(st && st.isActive);
        if (liveAppActive) liveForeground(); else stopLive();
      });
    } catch (e) {}
  }
  liveReady = true; liveLastAt = Date.now();       // 방금 시작 때 한 번 받았으므로 첫 정기 조회는 30초 뒤
  startLive();
  if (window.SmartPush && SmartPush.init) { try { SmartPush.init(); } catch (e) {} }
  // M1: 버전 표시 — 대표님이 지금 보는 화면이 최신본인지 알 수 있게(특히 PC판 캐시 확인용)
  // v9.14: 버전은 맨 위 「스마트비서」 옆 작은 알약 하나로(예: v9.14) — 홈 맨 아래 흐린 한 줄은 찾기 어려웠다. 같은 일을 하는 자리는 하나만 둔다.
  //   VER_SPOT: 'top' = 맨 위 알약만(홈 맨 아래 줄은 떼어 냄) · 'bottom' = v9.13 처럼 홈 맨 아래 한 줄만
  var VER_SPOT = 'top';
  try {
    var _av = $('appVer'), _vt = $('appVerTop');
    if (VER_SPOT === 'bottom' || !_vt) { if (_av) _av.textContent = '스마트비서 ' + APP_VERSION; }
    else { _vt.textContent = APP_VERSION; if (homeFooter && homeFooter.parentNode) homeFooter.parentNode.removeChild(homeFooter); }
  } catch (e) {}
  setTimeout(function () { try { if (getSyncPass()) refreshOrders(true); } catch (e) {} }, 1500);   // v5.8: 시작 시 홈 「작업 현황」 숫자

  /* v9.97(O-0854 8번) 시작 속도 재기 — 앱이 켜질 때 스스로 시간을 재어 이 폰 안에만(localStorage smart_boot_log) 최근 10번을 남긴다.
   *   홈 위쪽 버전 알약을 누르면 「이 폰의 시작 속도」 시트(최근 5번 + 평균 + [복사]). 서버·PC 로는 아무것도 보내지 않는다(새 길 없음 —
   *   채팅으로 올리면 케이 답이 달리므로 이번 판은 [복사]만 둔다).
   *   읽는 것은 브라우저가 이미 기록해 둔 값뿐이라 앱 동작에 영향이 없고, 못 잰 값은 0 이 아니라 「못 잼」으로 보인다(수칙 7).
   *   BOOT_PROBE: 'on' = 기록 + 알약 누름 · 'off' = 기록 중단 · 알약 누름 반응 없음 (예전 모양 그대로) */
  var BOOT_PROBE = 'on';
  var BOOT_LOG_KEY = 'smart_boot_log', BOOT_LOG_MAX = 10;
  var bootHomeMs = null;
  try { if (window.performance && performance.now) bootHomeMs = Math.round(performance.now()); } catch (e) {}   // 홈이 그려진 시점(앱 시작부터 몇 ms)
  function bootLogRead() { try { var a = JSON.parse(localStorage.getItem(BOOT_LOG_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function bootLogAdd(rec) {
    try { var a = bootLogRead(); a.push(rec); if (a.length > BOOT_LOG_MAX) a = a.slice(a.length - BOOT_LOG_MAX); localStorage.setItem(BOOT_LOG_KEY, JSON.stringify(a)); } catch (e) {}
  }
  function bootNet() {
    try { var c = navigator.connection || navigator.mozConnection || navigator.webkitConnection; if (!c) return ''; var t = c.effectiveType || ''; return t === '4g' ? '빠른 연결' : t === '3g' ? '느린 연결' : (t === '2g' || t === 'slow-2g') ? '아주 느린 연결' : ''; } catch (e) { return ''; }
  }
  function bootMeasure(kind) {   // 켠 뒤 3초쯤 지나 한 번 잰다(그때쯤이면 첫 글자·읽기 끝 기록이 다 있다)
    try {
      var rec = { t: Date.now(), v: APP_VERSION, k: kind, net: bootNet() };
      var paint = performance.getEntriesByName('first-contentful-paint')[0];
      var nav = (performance.getEntriesByType('navigation') || [])[0];
      rec.fcp = paint ? Math.round(paint.startTime) : null;
      rec.dcl = nav && nav.domContentLoadedEventEnd > 0 ? Math.round(nav.domContentLoadedEventEnd) : null;
      rec.load = nav && nav.loadEventEnd > 0 ? Math.round(nav.loadEventEnd) : null;
      rec.home = bootHomeMs;
      var res = performance.getEntriesByType('resource') || [], fontMs = null, jsN = 0, jsB = 0;
      for (var i = 0; i < res.length; i++) {
        var r = res[i], nm = String(r.name || '');
        if (/pretendard/i.test(nm) && /\.css(\?|$)/i.test(nm)) fontMs = Math.round(r.responseEnd - r.startTime);
        if (r.initiatorType === 'script' || /\.js(\?|$)/i.test(nm)) { jsN++; jsB += (r.transferSize || r.encodedBodySize || r.decodedBodySize || 0); }
      }
      rec.font = fontMs; rec.jsN = jsN; rec.jsKb = Math.round(jsB / 1024);
      bootLogAdd(rec);
    } catch (e) {}
  }
  function bootMeasureBack() {   // 앱으로 돌아온 직후 3초 동안 나간 요청 수(브라우저의 자원 기록 개수 차이 — 따로 가로채지 않음)
    try {
      var n0 = performance.getEntriesByType('resource').length, t0 = Date.now();
      setTimeout(function () {
        try {
          var n1 = performance.getEntriesByType('resource').length;
          bootLogAdd({ t: t0, v: APP_VERSION, k: 'back', req: (n1 >= 240 ? null : Math.max(0, n1 - n0)), net: bootNet() });   // 기록 칸이 꽉 차면(250) 셀 수 없으므로 못 잼
        } catch (e) {}
      }, 3000);
    } catch (e) {}
  }
  if (BOOT_PROBE === 'on') {
    try {
      setTimeout(function () { bootMeasure('start'); }, 3000);
      var _bootHiddenAt = 0;
      document.addEventListener('visibilitychange', function () {
        try {
          if (document.hidden) { _bootHiddenAt = Date.now(); return; }
          if (_bootHiddenAt && Date.now() - _bootHiddenAt >= 20000) bootMeasureBack();   // 20초 넘게 뒤에 있다 돌아온 때만
          _bootHiddenAt = 0;
        } catch (e) {}
      });
    } catch (e) {}
  }
  function bootSec(ms) { return (ms == null || isNaN(ms)) ? '못 잼' : (Math.round(ms / 100) / 10) + '초'; }
  function bootWhen(t) { var d = new Date(t); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + d.getHours() + ':' + ('0' + d.getMinutes()).slice(-2); }
  function bootLine(r) {
    if (r.k === 'back') return bootWhen(r.t) + ' · 돌아옴 · 돌아온 뒤 3초 동안 요청 ' + (r.req == null ? '못 잼' : r.req + '건');
    return bootWhen(r.t) + ' · 처음 켬 · 첫 글자 ' + bootSec(r.fcp) + ' · 홈 완성 ' + bootSec(r.home) + ' · 글꼴 ' + bootSec(r.font);
  }
  function openBootSheet() {
    var all = bootLogRead(), starts = all.filter(function (r) { return r.k !== 'back'; });
    var msg = '켜진 뒤 첫 글자가 나올 때까지, 홈이 다 나타날 때까지 몇 초 걸렸는지 이 폰이 스스로 재어 둔 기록입니다.\n\n';
    if (!all.length) msg += '아직 기록이 없습니다. 앱을 껐다가 다시 켜서 몇 초 지나면 쌓입니다.';
    else {
      msg += all.slice(-5).reverse().map(bootLine).join('\n');
      var avg = function (key) { var a = starts.map(function (r) { return r[key]; }).filter(function (v) { return v != null && !isNaN(v); }); return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : null; };
      msg += '\n\n평균 (처음 켠 ' + starts.length + '번) · 첫 글자 ' + bootSec(avg('fcp')) + ' · 홈 완성 ' + bootSec(avg('home'));
    }
    var cp = '[시작 속도 기록] ' + APP_VERSION + '\n' + all.map(function (r) {
      return r.k === 'back' ? bootLine(r) : bootLine(r) + ' · 문서 읽기 ' + bootSec(r.dcl) + ' · 전체 읽기 ' + bootSec(r.load) + ' · 프로그램 파일 ' + (r.jsN || 0) + '개 ' + (r.jsKb || 0) + 'KB' + (r.net ? ' · ' + r.net : '');
    }).join('\n');
    openSheet('이 폰의 시작 속도', msg, '확인', null, all.length ? cp : null, null, { positive: true, cancelLabel: '닫기' });
    if (sheetMsg) sheetMsg.classList.add('pck');
    if (sheetHintEl) sheetHintEl.classList.add('kall');
    if (sheetConfirm) sheetConfirm.style.display = 'none';   // 같은 일을 하는 [확인]·[닫기] 중 [확인] 없앰 → [복사]·[닫기]
  }
  try {
    var _vt2 = $('appVerTop');
    if (_vt2 && BOOT_PROBE === 'on') {
      _vt2.classList.add('tap'); _vt2.setAttribute('role', 'button'); _vt2.setAttribute('tabindex', '0');
      _vt2.setAttribute('title', APP_VERSION + ' · 누르면 이 폰의 시작 속도');
      _vt2.addEventListener('click', function (ev) { try { ev.stopPropagation(); openBootSheet(); } catch (e) {} });
      _vt2.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); try { openBootSheet(); } catch (e) {} } });
    }
  } catch (e) {}
  // v10.56(O-1096 수정 4): 글자가 커져 맨 위 줄이 모자라면 버전 알약부터 감춘다(버튼 밑으로 깔리지 않게). 기본 크기에서는 일어나지 않는다
  try {
    var _tb = document.querySelector('.topbar'), _vt3 = $('appVerTop'), _fitTop = function () {
      try {
        if (!_tb || !_vt3) return; _vt3.style.visibility = ''; _vt3.classList.remove('ver-off');
        var br = _tb.querySelector('.brand'), tr = _tb.querySelector('.top-right'); if (!br || !tr) return;
        if (_vt3.getBoundingClientRect().right > tr.getBoundingClientRect().left - 4) _vt3.classList.add('ver-off');
      } catch (e) {}
    };
    window.addEventListener('resize', _fitTop); window.addEventListener('load', _fitTop); setTimeout(_fitTop, 300); setTimeout(_fitTop, 1500); setTimeout(_fitTop, 4000); setTimeout(_fitTop, 9000); window.addEventListener('orientationchange', _fitTop); window.addEventListener('pageshow', _fitTop);
    if (window.MutationObserver) { new MutationObserver(_fitTop).observe(document.documentElement, { attributes: true, attributeFilter: ['data-fs', 'class'] }); if (_vt3) new MutationObserver(_fitTop).observe(_vt3, { childList: true, characterData: true, subtree: true }); }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(_fitTop);
  } catch (e) {}

  /* (O-0129) 홈 「오늘 한눈에」 카드(today-card.js)가 쓰는 창구 — 화면 이동·시트·초안만 넘긴다(데이터 쓰기 없음). */
  window.SmartHome = {
    getSyncPass: getSyncPass,
    showHome: function () { try { showHome(); setStatus('대기 중', 'idle'); } catch (e) {} },   // O-1096 겉모습 탭 「홈에서 보기」
    needPass: function (msg) { showSyncGate(true, msg || ''); },   // v7.5(O-0130) 건강 탭 RPC 가 암호 없음/틀림일 때
    refreshOrders: function () { try { refreshOrders(true); } catch (e) {} },
    toast: function (msg, ms) { toast(msg, ms); },   // (O-0133) 일정 [길찾기] 안내
    openOrders: function (hlId) { openOrders(false, hlId || ''); },
    openReminders: function () { openReminders(); },   // (O-0176) 오늘 한눈에 「예약한 알림」 한 줄 → 목록·취소
    sheet: function (title, msg, label, icon, action) {
      openSheet(title, msg, label, action);
      if (sheetMsg) sheetMsg.classList.add('pck');   // 여러 줄(시각·장소·보낸 사람) 왼쪽 정렬로
      if (sheetConfirm) { sheetConfirm.classList.remove('danger'); var _u = sheetConfirm.querySelector('use'); if (_u) _u.setAttribute('href', '#' + (icon || 'i-chat')); }
    },
    draft: function (text) {                       // 채팅을 열고 입력창에 초안만 넣는다(보내지 않음 — 대표님이 다듬어 보내심)
      openChat();
      var ci = $('chatInput'); if (ci) { ci.value = text || ''; try { ci.dispatchEvent(new Event('input')); } catch (e) {} }
    },
    startVoiceSchedule: function () {              // 채팅 열고 음성 대화 시작 → 말씀하시면 PC 케이가 확인 문구 뒤 등록
      openChat();
      setTimeout(function () { try { startConvo(); } catch (e) {} }, 350);
    },
    // v8.2(O-0157) 다른 앱 [공유]로 받은 것(share-in.js) → 채팅 첨부 대기줄에 붙이고 채팅 열기(보내지 않음)
    // O-1353: 공유로 붙인 것을 자비스로 옮길 때 케이 대기줄에서 뺀다(그 파일만)
    pendingOf: function (files) { return (files || []).filter(function (f) { return chatPendingImages.indexOf(f) >= 0 || chatPendingFiles.indexOf(f) >= 0; }); },
    unshare: function (files) {
      var gone = files || [];
      chatPendingImages = chatPendingImages.filter(function (f) { return gone.indexOf(f) < 0; });
      chatPendingFiles = chatPendingFiles.filter(function (f) { return gone.indexOf(f) < 0; });
      renderPending();
    },
    shareToChat: function (o) {
      o = o || {};
      openChat();
      if (o.images && o.images.length) onChatCamPicked(o.images);
      if (o.files && o.files.length) onChatFilesPicked(o.files);
    },
    // v8.4(O-0162) 공유로 받은 녹음 파일 → 「회의록으로 정리」: 앱에서 녹음을 마친 것과 똑같은 「녹음 완료」 화면으로.
    //   제목 고치기·회의자료 붙이기·[PC로 보내 정리하기]·[임시 저장]이 그대로 쓰이고, 40MB 넘으면 조각 전송(긴 녹음과 같은 길).
    audioToMeeting: function (f) { audioToMeeting(f); },
    // v8.2(O-0157) 공유로 받은 문서 1개 → [문서 뷰어로 열기]
    openDocFile: function (f) {
      openScreen(docsView);
      if (window.SmartDocs && SmartDocs.handleLocalFile) { try { SmartDocs.handleLocalFile(f); } catch (e) { toast('문서를 여는 데 실패했습니다.'); } }
      else toast(soName() + '를 준비하지 못했습니다.');
    }
  };
  setTimeout(function () { try { if (window.TodayCard) TodayCard.refresh(true); } catch (e) {} }, 1600);
  syncHomeOn(); paintHomeGreet();                                  // v9.4 홈 큰 카드: 폴드 2단 표시 + 때에 맞는 인사 한 줄(앱을 켠 뒤 한 번)

  /* ==================== v8.3(O-0161) ⭐ 저장한 답 · ⏰ 예약한 알림 ====================
   * 둘 다 서버 표(k_stars·k_reminders)를 연동 암호 게이트 RPC 로만 읽고 쓴다(공개 키로 표 직접 접근 불가 — O-0158 원칙).
   *  · ⭐ 저장: 채팅 케이 말풍선 [⋯] → 「⭐ 저장」. 저장 표시는 말풍선 오른쪽 아래 ⭐. 목록은 홈 「저장한 답」·채팅 머리줄 ☆.
   *    목록에서 누르면 그 대화 자리로(안 불러온 옛 대화면 [이전 대화 더 보기]를 대신 눌러 가며 찾음).
   *  · ⏰ 예약: 등록은 케이(채팅·음성)가 한다. 이 화면은 목록·취소만(+ [케이에게 알림 부탁하기] = 음성 대화 바로 시작). */
  var KST_DOW = '일월화수목금토';
  function kstLabel(iso) {
    var t = Date.parse(iso || ''); if (isNaN(t)) return '';
    var d = new Date(t + 9 * 3600000), h = d.getUTCHours(), mi = d.getUTCMinutes();
    return (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일(' + KST_DOW[d.getUTCDay()] + ') ' +
      (h < 12 ? '오전 ' : '오후 ') + ((h % 12) || 12) + ':' + (mi < 10 ? '0' : '') + mi;
  }
  function kstDayHint(iso) {                         // 「오늘」「내일」(한국 날짜 기준), 그 밖은 ''
    var t = Date.parse(iso || ''); if (isNaN(t)) return '';
    var day = function (ms) { var d = new Date(ms + 9 * 3600000); return d.getUTCFullYear() * 400 + d.getUTCMonth() * 32 + d.getUTCDate(); };
    var a = day(t), n = day(Date.now()), n1 = day(Date.now() + 86400000);
    return a === n ? '오늘' : (a === n1 ? '내일' : '');
  }
  function v83PassOrGate() {
    var p = getSyncPass();
    if (!p) showSyncGate(true);
    return p;
  }
  function v83Fail(e, bodyEl, what) {
    if (e && e.badpass) { setSyncPass(''); showSyncGate(true, '암호가 맞지 않습니다. 다시 입력해 주십시오.'); }
    if (bodyEl) bodyEl.innerHTML = '<div class="empty-note">' + (e && e.notready ? '서버 준비가 아직 되지 않았습니다(저에게 알려 주십시오).'
      : (e && e.badpass ? '연동 암호를 넣으면 ' + what + '이(가) 보입니다.' : what + '을(를) 불러오지 못했습니다. 잠시 뒤 새로고침을 눌러 주십시오.')) + '</div>';
  }

  // ---------- ⭐ 저장 ----------
  function saveStarIds() { try { localStorage.setItem(STAR_IDS_KEY, JSON.stringify(starIds)); } catch (e) {} }
  var starIdsAt = 0;
  function refreshStarIds(force) {                    // 서버의 저장 목록으로 말풍선 ⭐ 표시를 맞춘다(여러 기기 일치)
    var p = getSyncPass();
    if (!p || !(window.OfficeBridge && OfficeBridge.listStars)) return;
    if (!force && Date.now() - starIdsAt < 60000) return;
    starIdsAt = Date.now();
    OfficeBridge.listStars(null, 500, p).then(function (rows) {
      var nx = {}; rows.forEach(function (r) { if (r && r.memo_id) nx[r.memo_id] = 1; });
      var changed = JSON.stringify(nx) !== JSON.stringify(starIds);
      starIds = nx; saveStarIds();
      if (changed && isOpen(chatView)) renderChat();
    }).catch(function () {});
  }
  function toggleStar(memoId, on) {
    var p = v83PassOrGate(); if (!p) return;
    if (on) starIds[memoId] = 1; else delete starIds[memoId];       // 먼저 화면에(낙관적), 실패하면 되돌림
    saveStarIds(); if (isOpen(chatView)) renderChat();
    OfficeBridge.setStar(memoId, on, p).then(function (ok) {
      if (!ok) throw new Error('NOT_SAVED');
      toast(on ? '⭐ 저장했습니다 — 채팅 맨 위 ☆ 「저장한 답」에서 모아 볼 수 있습니다.' : '저장을 풀었습니다.');
      if (isOpen($('starsView'))) loadStars();
    }).catch(function (e) {
      if (on) delete starIds[memoId]; else starIds[memoId] = 1;
      saveStarIds(); if (isOpen(chatView)) renderChat();
      if (e && e.badpass) { setSyncPass(''); showSyncGate(true, '암호가 맞지 않습니다. 다시 입력해 주십시오.'); }
      else toast(e && e.notready ? '서버 준비가 아직 되지 않았습니다.' : (on ? '저장하지 못했습니다. 잠시 뒤 다시 해 주십시오.' : '저장을 풀지 못했습니다.'));
    });
  }
  var starsFromChat = false, starsRows = [], starsQTimer = 0, starsSeq = 0;
  function openStars(fromChat) {
    starsFromChat = !!fromChat;
    openScreen($('starsView'));
    var q = $('starsQuery'); if (q) q.value = '';
    loadStars();
  }
  function loadStars() {
    var body = $('starsBody'); if (!body) return;
    var p = v83PassOrGate();
    if (!p) { body.innerHTML = '<div class="empty-note">연동 암호를 넣으면 저장한 답이 보입니다.</div>'; return; }
    var q = (($('starsQuery') || {}).value || '').trim(), seq = ++starsSeq;
    if (!starsRows.length) body.innerHTML = '<div class="empty-note">불러오는 중…</div>';
    OfficeBridge.listStars(q || null, 300, p).then(function (rows) {
      if (seq !== starsSeq) return;                  // 그사이 검색어가 바뀜
      starsRows = rows;
      if (!q) { var nx = {}; rows.forEach(function (r) { nx[r.memo_id] = 1; }); starIds = nx; saveStarIds(); starIdsAt = Date.now(); }
      renderStars(q);
    }).catch(function (e) { if (seq === starsSeq) v83Fail(e, body, '저장한 답'); });
  }
  function starPreview(s, n) { s = String(s || '').replace(/\[\[[^\]]*\]\]/g, '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; }
  function renderStars(q) {
    var body = $('starsBody'); if (!body) return;
    if (!starsRows.length) {
      body.innerHTML = '<div class="empty-note">' + (q ? '“' + esc(q) + '”이(가) 들어간 저장한 답이 없습니다.'
        : '아직 저장한 답이 없습니다.<br>채팅에서 케이 답의 [⋯] → 「⭐ 저장」을 눌러 보십시오.') + '</div>';
      return;
    }
    body.innerHTML = '<div class="ord-sec">' + (q ? '찾은 답' : '저장한 답') + ' <small>' + starsRows.length + '개 · 최근 저장순</small></div>' +
      starsRows.map(function (r) {
        var a = starPreview(r.content_md || (r.summary_json && r.summary_json.reply) || '', 220);
        var qn = r.src === 'chat' ? starPreview(r.note, 60) : '';
        return '<div class="card ord-item star-item" data-mid="' + esc(r.memo_id) + '">' +
          '<div class="oi-h"><span class="st-src">' + (r.src === 'push' ? '케이 소식' : '케이 답') + '</span>' +
          '<span class="oi-when">' + esc(kstLabel(r.ts)) + '</span></div>' +
          (qn ? '<div class="st-q">대표님: ' + esc(qn) + '</div>' : '') +
          '<div class="st-a">' + esc(a || '(첨부만 있는 답)') + '</div>' +
          '<div class="oi-foot"><button type="button" class="st-go">대화에서 보기 ›</button>' +
          '<button type="button" class="st-off" aria-label="저장 해제">☆ 저장 해제</button></div></div>';
      }).join('');
  }
  if ($('starsBody')) $('starsBody').addEventListener('click', function (ev) {
    var card = ev.target.closest ? ev.target.closest('.star-item') : null; if (!card) return;
    var mid = card.getAttribute('data-mid');
    if (ev.target.closest('.st-off')) {
      openSheet('저장을 풀까요?', '「저장한 답」 목록에서만 빠지고, 대화는 그대로 남습니다.', '저장 해제', function () {
        starsRows = starsRows.filter(function (r) { return r.memo_id !== mid; });
        renderStars((($('starsQuery') || {}).value || '').trim());
        toggleStar(mid, false);
      });
      if (sheetConfirm) { sheetConfirm.classList.remove('danger'); var _u = sheetConfirm.querySelector('use'); if (_u) _u.setAttribute('href', '#i-star'); }
      return;
    }
    jumpToRow(mid);
  });
  if ($('starsQuery')) $('starsQuery').addEventListener('input', function () {
    clearTimeout(starsQTimer); starsQTimer = setTimeout(loadStars, 350);
  });
  if ($('starsRefresh')) $('starsRefresh').addEventListener('click', loadStars);
  if ($('btnStars')) $('btnStars').addEventListener('click', function () { openStars(false); });
  if ($('chatStarsBtn')) $('chatStarsBtn').addEventListener('click', function () { openStars(true); });

  // 저장한 답 → 그 대화 자리로. 안 불러온 옛 대화면 한 쪽씩 더 불러오며 찾는다(최대 60쪽).
  function findKUidByRow(mid) {
    for (var i = 0; i < chatMsgs.length; i++) { var m = chatMsgs[i]; if (m.role === 'k' && rowIdOf(m) === mid) return msgUid(m); }
    return '';
  }
  function jumpToRow(mid) {
    starsFromChat = false;
    openChat();
    var tries = 0, pages = 0;
    toast('그 대화를 찾는 중입니다…', 1500);
    function land(uid) {
      chatJumpUid = uid; chatJumpUntil = Date.now() + 3500;
      renderChat();
      setTimeout(function () {
        var el = chatLog && chatLog.querySelector('[data-uid="' + uid + '"]');
        if (el) { el.classList.add('starhl'); setTimeout(function () { el.classList.remove('starhl'); }, 2600); }
      }, 120);
    }
    function step() {
      var uid = findKUidByRow(mid);
      if (uid) { land(uid); return; }
      if (tries++ < 12 && (!chatOlder || chatOlderBusy)) { setTimeout(step, 300); return; }   // 첫 쪽을 받는 중
      if (chatHasMore && pages < 60) { pages++; loadOlderChat(function (ok) { if (ok) step(); else notFound(); }); return; }
      notFound();
    }
    function notFound() {
      var r = null; for (var i = 0; i < starsRows.length; i++) if (starsRows[i].memo_id === mid) { r = starsRows[i]; break; }
      toast('대화에서 그 답을 찾지 못했습니다(이 기기에서 지웠을 수 있습니다).', 3200);
      if (r) {
        openSheet('저장한 답', starPreview(r.content_md, 600), '닫기', null, r.content_md || '');
        if (sheetConfirm) { sheetConfirm.classList.remove('danger'); var _x = sheetConfirm.querySelector('use'); if (_x) _x.setAttribute('href', '#i-x'); }
      }
    }
    setTimeout(step, 350);
  }

  // ---------- ⏰ 예약한 알림 ----------
  var REM_COUNT_KEY = 'smart_rem_count';
  function setRemBadge(n) {
    var b = $('remindersBadge'); if (!b) return;
    if (n > 0) { b.textContent = '예약 ' + n; b.style.display = ''; } else b.style.display = 'none';
    try { localStorage.setItem(REM_COUNT_KEY, String(n || 0)); } catch (e) {}
  }
  try { setRemBadge(parseInt(localStorage.getItem(REM_COUNT_KEY) || '0', 10) || 0); } catch (e) {}
  var REPEAT_KO = { daily: '매일', weekdays: '평일', weekly: '매주' };
  function openReminders() { openScreen($('remindersView')); loadReminders(); }
  function loadReminders() {
    var body = $('remindersBody'); if (!body) return;
    var p = v83PassOrGate();
    if (!p) { body.innerHTML = '<div class="empty-note">연동 암호를 넣으면 예약한 알림이 보입니다.</div>'; return; }
    if (!body.firstChild) body.innerHTML = '<div class="empty-note">불러오는 중…</div>';
    OfficeBridge.listReminders(p).then(renderReminders).catch(function (e) { v83Fail(e, body, '예약한 알림'); });
  }
  var remRows = [];
  function renderReminders(rows) {
    var body = $('remindersBody'); if (!body) return;
    remRows = rows || [];
    var act = remRows.filter(function (r) { return r.status === 'active' || r.status === 'sending'; })
      .sort(function (a, b) { return (Date.parse(a.fire_at) || 0) - (Date.parse(b.fire_at) || 0); });   // 서버도 정렬하지만 한 번 더
    var done = remRows.filter(function (r) { return !(r.status === 'active' || r.status === 'sending'); });
    setRemBadge(act.length);
    try { if (window.TodayCard && TodayCard.setReminders) TodayCard.setReminders(remRows); } catch (e) {}   // (O-0176) 오늘 한눈에 한 줄도 맞춤
    var h = '<div class="ord-sec">예약 중 <small>' + act.length + '개 · 가까운 순</small></div>';
    h += act.length ? act.map(function (r) { return remItemHtml(r, true); }).join('')
      : '<div class="empty-note">예약된 알림이 없습니다.<br>위 [말로 맡기기]를 누르고 “내일 아침 8시에 우산 챙기라고 알려 줘”처럼 말씀해 보십시오.</div>';
    if (done.length) {
      h += '<div class="ord-sec">지난 알림 <small>최근 30일</small></div>' + done.map(function (r) { return remItemHtml(r, false); }).join('');
    }
    body.innerHTML = h;
  }
  function remItemHtml(r, active) {
    var rep = REPEAT_KO[r.repeat] || '';
    var st = active ? (kstDayHint(r.fire_at) ? '<span class="rm-day">' + kstDayHint(r.fire_at) + '</span>' : '')
      : (r.status === 'cancelled' ? '<span class="rm-st">취소함</span>' : (r.status === 'failed' ? '<span class="rm-st bad">보내지 못함</span>' : '<span class="rm-st ok">보냄</span>'));
    var when = active ? r.fire_at : (r.last_sent_at || r.fire_at);
    return '<div class="card ord-item rm-item' + (active ? '' : ' past') + '" data-rid="' + esc(r.id) + '">' +
      '<div class="oi-h"><span class="rm-when">' + esc(kstLabel(when)) + '</span>' + (rep ? '<span class="rm-rep">' + rep + '</span>' : '') + st + '</div>' +
      '<div class="oi-s">' + esc(r.body || '') + '</div>' +
      (active ? '<div class="oi-foot"><button type="button" class="rm-cancel">알림 취소</button></div>' : '') + '</div>';
  }
  if ($('remindersBody')) $('remindersBody').addEventListener('click', function (ev) {
    var b = ev.target.closest ? ev.target.closest('.rm-cancel') : null; if (!b) return;
    var card = b.closest('.rm-item'), id = card && card.getAttribute('data-rid'), r = null;
    for (var i = 0; i < remRows.length; i++) if (remRows[i].id === id) { r = remRows[i]; break; }
    if (!r) return;
    openSheet('이 알림을 취소할까요?', kstLabel(r.fire_at) + (REPEAT_KO[r.repeat] ? ' · ' + REPEAT_KO[r.repeat] : '') + ' — 「' + (r.body || '') + '」', '알림 취소', function () {
      var p = v83PassOrGate(); if (!p) return;
      OfficeBridge.cancelReminder(id, p).then(function (ok) {
        toast(ok ? '알림을 취소했습니다.' : '이미 지나갔거나 취소된 알림입니다.');
        loadReminders();
      }).catch(function (e) {
        if (e && e.badpass) { setSyncPass(''); showSyncGate(true, '암호가 맞지 않습니다. 다시 입력해 주십시오.'); }
        else toast('취소하지 못했습니다. 잠시 뒤 다시 해 주십시오.');
      });
    });
  });
  if ($('remindersRefresh')) $('remindersRefresh').addEventListener('click', loadReminders);
  if ($('btnReminders')) $('btnReminders').addEventListener('click', openReminders);
  if ($('remindersAsk')) $('remindersAsk').addEventListener('click', function () { runShortcut('voice'); });

  /* ==================== v8.2(O-0157) 네이티브 연결(KBridge) ====================
   * 폰(APK v8.2+)에서만. PC판·옛 APK 는 KBridge 가 없어 아무것도 하지 않는다.
   *  ① 알림 [답장]이 쓸 대화방(thread)·서버 주소·공개 키를 네이티브에 알려 둔다(연동 암호는 넘기지 않음 — 필요 없음).
   *  ② 알림에서 보낸 답장(outbox)을 채팅에 「내 말풍선」으로 넣고, 케이 답을 평소처럼 기다린다.
   *  ③ 아이콘 길게 누르기 바로가기 · 위젯 · 내 알림 탭 → 해당 화면.
   *  ④ 바탕화면 위젯 = 홈 케이 말풍선과 같은 내용(안읽음 수·최근 안읽은 한 줄, 알림 notice 제외). */
  function kbPlugin() {
    var C = window.Capacitor;
    if (!C || !C.isNativePlatform || !C.isNativePlatform() || !C.Plugins) return null;
    return C.Plugins.KBridge || null;
  }
  var WIDGET_HIDE_KEY = 'smart_widget_hide';
  function widgetHide() { try { return localStorage.getItem(WIDGET_HIDE_KEY) === '1'; } catch (e) { return false; } }
  var widgetSig = '', widgetT = 0, widgetFrom = Date.now() + 6000;   // 시작 직후 6초는 서버 조회가 끝나길 기다렸다가(빈 값으로 위젯을 지우지 않게)
  function pushWidget(now) {
    var KB = kbPlugin(); if (!KB || !KB.updateWidget) return;
    if (!widgetFrom) return;                       // 아직 이 블록이 실행되기 전(앱 시작 중) — 끝에서 한 번 부른다
    clearTimeout(widgetT);
    widgetT = setTimeout(function () {
      var n = chatUnseen > 0 ? chatUnseen : 0;
      var m = n ? kBubbleLatest() : null;
      var title = (n && $('kBubbleTitle')) ? ($('kBubbleTitle').textContent || '') : '';
      var line = n ? kBubblePreview(m) : '';
      var at = (m && m.ts) ? m.ts : 0;
      var hide = widgetHide();
      // v9.1(O-0209) maxts = 그 메시지의 「서버 시각」 — 방송·다른 기기 대화는 ts 가 곧 서버 시각, 이 기기에서 물은 답은 sts(아직 모르면 0).
      //   네이티브가 「다른 기기에서 읽음」 푸시를 받았을 때, 앱이 센 안읽음이 그 뒤의 것인지 견주는 데 쓴다(옛 APK 는 이 칸을 무시).
      var maxts = !m ? 0 : ((m.bid || m.cid) ? (readTsMs(m.sts || m.ts) || 0) : (readTsMs(m.sts) || 0));
      var sig = [n, title, line, at, hide, maxts].join('|');
      if (sig === widgetSig) return;                // 같은 값이면 보내지 않음(위젯 다시 그리기 최소화)
      widgetSig = sig;
      try { KB.updateWidget({ count: String(n), title: title, line: line, at: String(at || 0), hide: hide, maxts: String(maxts) }); } catch (e) {}
    }, now ? 0 : Math.max(800, widgetFrom - Date.now()));
  }
  function importNotifReplies() {
    var KB = kbPlugin(); if (!KB || !KB.takeOutbox) return;
    KB.takeOutbox().then(function (r) {
      var items = (r && r.items) || [], added = 0, failed = [], passFail = false;
      items.forEach(function (it) {
        if (!it) return;
        if (it.failed) { failed.push(String(it.text || '')); if (it.why === 'nopass' || it.why === 'badpass') passFail = true; return; }
        if (!it.id || !it.token || hasChatRow(it.id)) return;   // 이미 동기화로 들어왔으면 건너뜀
        chatMsgs.push({ role: 'me', text: String(it.text || ''), ts: Number(it.ts) || Date.now(), id: it.id, token: it.token,
                        answered: false, waitFrom: Date.now(), via: 'notif' });
        added++;
      });
      if (failed.length) {
        chatMsgs.push({ role: 'k', ts: Date.now(),
          text: '알림에서 보내신 답장 ' + failed.length + '건은 ' + (passFail ? '연동 암호 확인이 안 돼' : '인터넷 문제로') + ' 전송되지 않았습니다 — 「' + failed[0].slice(0, 40) + (failed[0].length > 40 ? '…' : '') + '」' + (failed.length > 1 ? ' 외' : '') + '. 필요하면 여기서 다시 보내 주십시오.' });
      }
      if (added || failed.length) {
        sortChatByTime(); saveChatMsgs();
        if (isOpen(chatView)) renderChat();
        if (added) startChatReconcile();
      }
    }).catch(function () {});
  }
  // v9.8(O-0442): 켜질 때 한 번 — 네이티브에서 계속 돌던 회의 녹음이 있으면 되찾는다
  setTimeout(function () { try { recRecover(); } catch (e) {} }, 400);
  if (docScanOn()) setTimeout(function () { try { DocScan.sweep(); } catch (e) {} }, 4000);   // O-0576: 3일 지난 임시 쪽 정리
  setTimeout(function () { try { silentRecover(); } catch (e) {} }, 4500);                  // O-0607: 3일 청소(카메라가 닫혀 있을 때만) → 찍어 둔 사진 되찾기
  function kbSkipIntro() { try { if (window.KIntro && KIntro.active && KIntro.active()) KIntro.skip(); } catch (e) {} }
  function runShortcut(name) {
    kbSkipIntro();
    if (name === 'voice') {                        // 케이와 음성 대화 — 채팅 열고 바로 듣기 시작
      openChat();
      setTimeout(function () { try { startConvo(); } catch (e) {} }, 400);
    } else if (name === 'record') {                // 바로 녹음 시작(이미 녹음 중이면 녹음 화면으로)
      if (isRecording) { openScreen(recView); return; }
      showHome();
      if (btnRecord) btnRecord.click();
      // v9.8: 준비 화면이 실제로 열렸을 때만 이어서 시작한다 — 보내지 않은 녹음이 있어 그 화면으로 간 경우에는 새 녹음을 시작하지 않는다
      setTimeout(function () { if (btnStartRec && !isRecording && (!REC_ROAM_V2 || isOpen(recPrep))) btnStartRec.click(); }, 250);
    } else if (name === 'photo') {                 // 케이에게 사진 보내기 — 채팅 열고 사진 고르기 창
      openChat();
      setTimeout(function () {
        var ok = false;
        try { ok = !!(window.SmartNativePick && SmartNativePick('chatCam', 'image/*')); } catch (e) {}
        if (!ok) toast('아래 카메라 버튼을 눌러 사진을 골라 주십시오.');
      }, 350);
    } else if (name === 'health') {                // v9.97(O-0854 2번): 건강 기록 — 홈을 거치지 않고 건강 화면(오늘 기록)을 바로 연다(앱이 꺼져 있다가 켜질 때도 같은 길: MainActivity→launch 이벤트)
      openHealth();
    } else if (name === 'today') {                 // 홈 「오늘 한눈에」 카드로
      showHome();
      setTimeout(function () {
        var tc = $('todayCard');
        if (tc && tc.style.display !== 'none') { try { tc.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {} }
        else toast(getSyncPass() ? '오늘 한눈에를 불러오는 중입니다.' : '오늘 한눈에는 연동 암호를 넣으면 보입니다.');
      }, 700);
    }
  }
  function onKLaunch(ev) {
    if (!ev) return;
    if (ev.kind === 'shortcut') { runShortcut(ev.name); return; }
    if (ev.kind === 'rec') { kbSkipIntro(); recOpenFromNotif(); return; }   // v9.8: 회의 녹음 알림을 누름 → 녹음 화면(케이 답장 알림·대화는 건드리지 않는다)
    if (ev.kind === 'open') {                      // 위젯·[답장] 알림 탭
      kbSkipIntro();
      importNotifReplies();
      if (ev.screen === 'health') openHealth();
      else if (ev.screen === 'ideas') openIdeas();
      else openChat();
    }
  }
  (function initKBridge() {
    var KB = kbPlugin(); if (!KB) return;
    try { KB.setContext({ thread: chatThread, url: OfficeBridge.CONFIG.url, key: OfficeBridge.CONFIG.key, pass: getSyncPass() }); } catch (e) {}
    importNotifReplies();
    try { KB.addListener('launch', onKLaunch); } catch (e) {}
    try { KB.addListener('replySent', function () { importNotifReplies(); }); } catch (e) {}
    if (window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.App) {
      try { Capacitor.Plugins.App.addListener('appStateChange', function (st) { if (st && st.isActive) importNotifReplies(); }); } catch (e) {}
    }
    pushWidget(false);
    // 「케이 꾸미기」 화면의 위젯 설정(폰에서만 보임)
    var row = $('kwWidgetRow'), cb = $('kwWidgetHide');
    if (row) row.style.display = '';
    if ($('kwWidgetSec')) $('kwWidgetSec').style.display = '';
    if (cb) {
      cb.checked = widgetHide();
      cb.addEventListener('change', function () {
        try { localStorage.setItem(WIDGET_HIDE_KEY, cb.checked ? '1' : '0'); } catch (e) {}
        pushWidget(true);
        toast(cb.checked ? '위젯에는 「새 소식 N건」만 보입니다.' : '위젯에 새 소식 한 줄이 보입니다.');
      });
    }
  })();
})();
