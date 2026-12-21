/* ============================================================================
 * jarvis-chat.js — 「자비스」 방 (O-1119 2단계, 스마트비서 v10.62)
 * ----------------------------------------------------------------------------
 * 폰에서 1호관 PC 의 자체 AI 「자비스」와 글로 대화한다. 클로드를 거치지 않는다(토큰 0).
 *   폰 → 앱 우편함(Supabase voice_memos, kind='jarvis', 연동 암호 확인 submit_memo) → PC 응답기(jarvis_responder.py) → 자비스(그 컴퓨터 안)
 *   답은 같은 줄의 content_md 가 이어서 늘어나는 것을 1초마다 get_voice_memo 로 읽는다.
 * 규칙(설계 DESIGN_o1119_v2.md · 응답기 코드가 기준)
 *   · 대화 기록은 이 폰 안에만 둔다(localStorage smart_jarvis_v1, 안드로이드 앱 백업 꺼짐). 서버는 답을 다 받으면 ack 로 줄을 지운다.
 *   · title·meta 에는 질문·답 글자를 넣지 않는다(고정 문구만). 글은 note(JSON {text, history}) 에만.
 *   · 재전송: 서버가 아직 못 받은 것(보내기 실패)만 같은 id·token. 이미 받은 줄은 새 id 로 다시 보낸다(옛 줄은 ack 로 지움).
 *   · 이 파일은 독립 모듈이다. 채팅(app.js)과는 init(ctx) 한 군데로만 이어진다. 스위치는 app.js 의 JARVIS_CHAT.
 *   · 새 권한 0. 새 알림 0. 「PC 밖으로 나가지 않는다」는 말은 쓰지 않는다(글이 서버 우편함을 잠깐 지난다).
 * app.js 연결: JarvisChat.init({toast, getPass, askPass, openScreen, openChat, calm}) · open() · back() · isOpen() · sheetOpen() · closeSheet()
 * 시험: JarvisPure(순수 함수)를 밖으로 내놓았다.
 * v10.66(O-1291): 이어 보내기 — 답하는 중에도 글·말을 보낼 수 있다. 폰이 줄(최대 5개)에 세워 두었다가 앞 답이 끝나면 곧바로 보낸다
 *   (자비스는 지난 대화를 폰이 매번 싣는 구조라서, 앞 답이 끝난 뒤에 보내야 앞 답을 알고 이어 답한다 — 서버·PC 변경 0). 스위치 JARVIS_QUEUE.
 *   말 보정 — 말로 한 말은 jarvis-fix.js 의 낱말표로 고쳐 보내고, 고친 곳을 보낸 말풍선 아래 한 줄로 알린다. 스위치 JARVIS_FIX.
 *   방 안 상대 바꾸기(▾)는 스위치 JARVIS_ROOM_SWITCH='off' 면 걷는다(홈에 입구가 생긴 판에서). 안 읽은 답 숫자는 홈 쪽(jarvis-home.js)이 센다.
 * v10.76(O-1322 후속): ① 문서 올리기 — 입력 줄 [＋]로 워드·엑셀·PPT·한글·PDF 를 3개(각 40MB)까지 붙여 보내면 PC 의 자비스가 읽고 사본으로 고친다(op='work', 스위치 JARVIS_ATTACH).
 *   고친 파일은 답 아래 [받기]로. 이어서 말하면 같은 문서로 계속 작업(맨 위 줄 [끝내기]). ② 좁은 폰 화면 — 위쪽 띠를 한 줄로 접고 내려 읽으면 숨김(room-fit.js, 스위치 ROOM_FIT).
 * ==========================================================================*/
(function (global) {
  'use strict';

  /* =====================================================================
   * 1. 순수 함수 (화면·저장 없이 시험할 수 있다)
   * ===================================================================*/
  var BUDGET_TOK = 6300;          // 한 번에 보낼 수 있는 대화 몫(8192 − 답 1,500 − 여유 256 − 시스템 문구) 추정
  var MAX_Q_CHARS = 10500;        // 새 질문 한 개의 한도(한국어 1글자≈0.52토큰 → 약 5,500토큰. PC 가 진짜 토큰 수로 다시 본다) · O-1353: 9,000 에서 늘림
  var SY = null;                  // O-1353 대화 함께 보기(js/jarvis-sync.js). app.js 의 JARVIS_SYNC — 없거나 'off' 면 v10.85 처럼 이 기기에만 남는다
  var HIST_MAX_MSGS = 24;         // 폰이 매번 싣는 지난 대화 최대 줄 수(PC 가 토큰으로 다시 자른다)
  var HIST_MAX_CHARS = 16000;
  /* 첫 인사·안내 문구(고치기 쉽게 상수로) */
  var INTRO_FILES_LINE = '컴퓨터의 파일을 열거나 지우지는 못해요.';                        // 지금 쓰는 줄
  var INTRO_WORK_LINE = '워드 문서를 찾아 읽고, 사본으로 고쳐 드릴 수 있어요. 지우지는 않아요.';   // 문서 작업(op=\'work\') 연결 때 위 줄 대신 쓴다 — 지금은 쓰지 않음
  var INTRO_USE_WORK = false;                                                          // 문서 작업을 켜는 조각에서 true 로
  var MEMORY_NOTE_ON = true;                                                           // 기억 장치를 켜면 false (「기억해 두는 기능은 준비 중이에요」 줄이 빠진다)
  var MEMORY_NOTE = '기억해 두는 기능은 준비 중이에요.';

  var MODEL_PICK = 'off';         // O-1429: 빠름/깊게 고르는 단추. 'off' = 숨김(자비스가 작업에 맞춰 알아서 고른다 · 항상 빠름으로 보낸다) · 'on' = v11.11 처럼 단추를 보여 준다. 이 한 줄만 바꾸면 복원
  var QUEUE = 'off';              // O-1291: 이어 보내기(줄 서기). app.js 의 JARVIS_QUEUE 가 init 때 넘겨 준다('off' 면 v10.65 처럼 답하는 중엔 못 보낸다)
  var FIX = 'off';                // O-1291: 말 보정(jarvis-fix.js). app.js 의 JARVIS_FIX
  var ROOM_SWITCH = 'on';         // O-1291: 방 안 상대 바꾸기(▾·안내 줄). app.js 의 JARVIS_ROOM_SWITCH — 'off' 면 걷고 뒤로 = 홈
  var QUEUE_MAX = 5;              // 줄에 세울 수 있는 말 수
  var QUEUE_STALE_MS = 10 * 60000;   // 줄에서 이만큼 오래 기다린 말은 저절로 보내지 않고 물어본다(PC 도 5분 지난 글은 버린다)
  var GEN = 'off';                // O-1259: 그림·영상 주문. app.js 의 JARVIS_GEN 스위치가 init 때 넘겨 준다('off' 면 v10.62 와 똑같다)
  var GEN_KEEP_LINE = '24시간 안에 받아 두세요. 그 뒤에는 서버에서 지워져요.';
  var GEN_DISCLAIMER = '사무소 검토 없이 자비스가 만든 그대로예요';
  var GEN_STT_LINE = '회의 녹음을 먼저 옮겨 적느라 영상을 멈췄어요. 끝나면 처음부터 다시 만들어요';
  var ATTACH = 'off';             // O-1322: 문서 올리기. app.js 의 JARVIS_ATTACH 가 init 때 넘겨 준다('off' 면 v10.72 와 똑같다)
  var FIT = 'off';                // O-1322: 좁은 화면 보완(위쪽 띠 접기). app.js 의 ROOM_FIT
  var UX = 'off';                 // O-1330: 쓰기 편하게(모델 고르기를 입력 줄 위로 · 맨 아래로 단추 · 복사 · 오래 걸릴 때 그만두기 · 연결 끊김 안내). app.js 의 JARVIS_UX — 'off' 면 v10.76 과 똑같다
  var UX_SLOW_S = 90, UX_SLOW_DEEP_S = 180;   // O-1330: 이만큼 기다려도 안 끝나면 [기다리기 그만두기]를 보여 준다(빠름 / 깊게)
  var EASY = 'off';               // 12/16 편하게: 붙인 파일 종류별 할 일 단추 · 시작 단추 · 이어 하기 30분 자동 끝 · 아래 줄 정리 · 받으면 앱 뷰어. app.js 의 JARVIS_EASY — 'off' 면 v10.81 과 똑같다
  var EASY_IDLE_MS = 30 * 60000;  // 이어 하기(문서·사진)를 이만큼 안 쓰면 끝낸다(한 줄 알림 + [다시 이어서])
  var LINK_DOWN_TX = '1호관 컴퓨터와 연결이 끊겼어요. 컴퓨터가 꺼져 있거나 인터넷이 불안정할 수 있어요';
  var UPFMT = 'off';              // O-1331: 올리기 형식 확대(그림·글 파일·옛 오피스·오픈 문서·zip). app.js 의 JARVIS_UPFMT — 'off' 면 v10.78 과 똑같다(6형식·3개)
  var ATTACH_EXT = { docx: '워드 문서', xlsx: '엑셀 문서', pptx: '파워포인트', hwpx: '한글 문서', hwp: '한글 문서', pdf: 'PDF' };      // 예전 6형식(UPFMT='off')
  /* 새 형식표 — PC 쪽 jarvis_hands\upload_kinds.py 와 같은 목록이어야 한다(앱이 먼저 거르고 PC 가 한 번 더 검사한다) */
  var ATTACH_KINDS = {
    png: 'PNG 그림', jpg: 'JPG 사진', jpeg: 'JPG 사진', webp: 'WEBP 그림', gif: 'GIF 그림', bmp: 'BMP 그림', heic: 'HEIC 사진', heif: 'HEIC 사진', tif: 'TIFF 그림', tiff: 'TIFF 그림',
    docx: '워드 문서', xlsx: '엑셀 문서', pptx: '파워포인트', hwpx: '한글 문서', hwp: '한글 문서', pdf: 'PDF', doc: '워드 문서(옛 형식)', xls: '엑셀 문서(옛 형식)', ppt: '파워포인트(옛 형식)',
    odt: '오픈 문서(글)', ods: '오픈 문서(표)', odp: '오픈 문서(발표)',
    txt: '글 파일', md: '마크다운', csv: '표(CSV)', tsv: '표(TSV)', json: 'JSON', xml: 'XML', html: '웹 문서', htm: '웹 문서', rtf: '서식 있는 글(RTF)', log: '기록 파일',
    yaml: 'YAML', yml: 'YAML', ini: '설정 글', srt: '자막', tex: 'TeX', bib: '문헌 목록', zip: '묶음(ZIP)',
    css: '스타일 시트', sql: 'SQL 글', py: '파이썬 코드', js: '자바스크립트 코드', ts: '타입스크립트 코드', jsx: '코드', tsx: '코드', java: '자바 코드', c: 'C 코드', h: 'C 머리글', cpp: 'C++ 코드', hpp: 'C++ 머리글', cs: 'C# 코드', go: 'Go 코드', rs: 'Rust 코드',
    sh: '셸 스크립트', bat: '배치 파일(글로만 읽음)', cmd: '배치 파일(글로만 읽음)', ps1: '파워셸(글로만 읽음)', vbs: '스크립트(글로만 읽음)', reg: '레지스트리 글(글로만 읽음)', php: 'PHP 코드', rb: '루비 코드', kt: '코틀린 코드', swift: '스위프트 코드', lua: 'Lua 코드', r: 'R 코드', pl: '펄 코드', dart: 'Dart 코드', vue: '코드', svelte: '코드', scss: '스타일 시트', less: '스타일 시트',
    markdown: '마크다운', jsonl: 'JSON 줄', cfg: '설정 글', conf: '설정 글', toml: 'TOML', properties: '설정 글', env: '설정 글', sub: '자막', ass: '자막', vtt: '자막', lrc: '가사', nfo: '글 파일', text: '글 파일', tab: '표', rst: '문서 글', adoc: '문서 글', ipynb: '주피터 노트'
  };
  var UNREADABLE_EXT = { mp4: 1, mov: 1, avi: 1, mkv: 1, webm: 1, wmv: 1, m4v: 1, mp3: 1, wav: 1, m4a: 1, aac: 1, flac: 1, ogg: 1, '7z': 1, rar: 1, tar: 1, gz: 1, tgz: 1, bz2: 1, xz: 1 };   // 영상·음악·다른 압축: 읽을 수 없어 올리기 전에 알려 준다(PC 도 거절)
  var IMG_EXT = { png: 1, jpg: 1, jpeg: 1, webp: 1, gif: 1, bmp: 1, heic: 1, heif: 1, tif: 1, tiff: 1 };
  var BLOCKED_EXT = { exe: 1, dll: 1, msi: 1, scr: 1, com: 1, pif: 1, lnk: 1, jar: 1, apk: 1, msp: 1, cpl: 1, sys: 1, drv: 1, app: 1, dmg: 1, iso: 1, vhd: 1, wsf: 1, hta: 1 };   // 프로그램(실행 파일)만 거절(PC 를 지키는 최소선). 코드·설정·스크립트 글은 글로만 읽으니 올릴 수 있다
  var IMG_EDGE = 2048;            // 그림은 긴 변을 이만큼으로 줄여 올린다(올리는 시간·PC 읽기 속도)
  var IMG_KEEP_BYTES = 5 * 1048576;   // 이보다 작고 긴 변도 IMG_EDGE 이하인 PNG·JPG 는 원본 그대로
  var ATTACH_TOTAL_MB = 80;       // 한 번에 올리는 전체 크기 상한
  var ATTACH_MAX = 3;             // 예전 한도(UPFMT='off'). 새 한도는 attachMax() — PC 응답기 upload_max_files 와 같다
  var ATTACH_MAX_MB = 40;         // PC 는 60MB 까지 받지만, 서버(무료 판) 한 파일 50MB 한도와 큰 파일 드라이브 경로(40MB 초과)를 피해 앱은 40MB 로 거른다
  var WORK_TTL_MS = 12 * 3600000; // 문서 작업 이어가기 유지 시간
  var DEFAULT_WORK_TEXT = '올린 파일을 읽고 무엇이 들어 있는지 알려 주세요.';
  /* O-1367 녹음 파일: PC 응답기가 status 의 feat 에 'rec' 를 줄 때만. 30MB 조각으로 올려 PC 가 이어 붙인다(서버 한 파일 50MB 아래) */
  var REC = false, REC_MAX_MB = 200, REC_PART = 30 * 1048576;
  var REC_EXT = { m4a: 1, mp3: 1, wav: 1, aac: 1, ogg: 1, flac: 1, amr: 1, '3gp': 1 };
  var DEFAULT_REC_TEXT = '이 녹음을 받아써서 정리해 주세요.';
  function isAudio(name) { return REC && !!REC_EXT[extOf(name)]; }
  var INTRO_ATTACH_LINE = '[＋]로 올린 문서(워드·엑셀·PPT·한글·PDF)를 읽고, 사본으로 고쳐 드릴 수 있어요. 지우지는 않아요.';
  var INTRO_UPFMT_LINE = '[＋]로 사진·그림, 워드·엑셀·PPT·한글·PDF, 메모장·글·표·코드 파일, zip 을 올리면 읽어 드려요. 그림은 안의 글자를 읽어요(틀릴 수 있어요). 문서는 사본으로 고쳐 드려요. 지우지는 않아요.';

  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function isObj(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function uuid() {
    if (global.crypto && global.crypto.randomUUID) { try { return global.crypto.randomUUID(); } catch (e) {} }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
  }

  /* 글자 수 → 토큰 추정. 측정값: 한국어 1글자≈0.52토큰(PC 12B 2,250자=1,172토큰). 보수적으로 0.55, 영어·숫자는 0.3 */
  function estTokens(s) {
    s = String(s || ''); var n = 0, i, c;
    for (i = 0; i < s.length; i++) { c = s.charCodeAt(i); n += c < 128 ? 0.3 : 0.55; }
    return Math.ceil(n) + 1;
  }

  /* O-1370 답장: 고른 말을 질문 뒤에 붙여 보낸다(서버·PC 변경 없음). 화면에는 t.q 와 인용 줄을 따로 보인다 */
  function askText(t) {
    if (!t || !t.rq || !t.rq.t) return (t && t.q) || '';
    return t.q + '\n\n(' + (t.rq.s === 'q' ? '앞에서 내가 한' : '앞에서 네가 한') + ' 다음 말에 대한 거야: "' + t.rq.t + '")';
  }

  /* 지난 대화(끝난 턴) → PC 에 싣는 history. cutId 가 있으면 그 턴부터(앞은 기억하지 못함). 반환 {msgs, ids} */
  function buildHistory(turns, cutId) {
    var list = [], started = !cutId, i, t;
    for (i = 0; i < turns.length; i++) {
      t = turns[i];
      if (!started) { if (t.id === cutId) started = true; else continue; }
      if (t.st !== 'done' || !t.a) continue;
      list.push(t);
    }
    var msgs = [], ids = [], chars = 0;
    for (i = list.length - 1; i >= 0; i--) {          // 최근 것부터 담고 한도를 넘으면 오래된 것을 버린다
      t = list[i];
      var c = (t.q || '').length + (t.a || '').length;
      if ((msgs.length + 2 > HIST_MAX_MSGS) || (chars + c > HIST_MAX_CHARS)) break;
      chars += c;
      msgs.unshift({ role: 'user', content: askText(t) }, { role: 'assistant', content: t.a });
      ids.unshift(t.id);
    }
    return { msgs: msgs, ids: ids };
  }

  /* 대화 길이 0~1(막대). 지난 대화(끝난 턴) + 쓰는 중인 글 */
  function usage(turns, cutId, draft) {
    var h = buildHistory(turns, cutId), tok = 0, i;
    for (i = 0; i < h.msgs.length; i++) tok += estTokens(h.msgs[i].content) + 8;
    tok += estTokens(draft || '');
    return Math.max(0, Math.min(1, tok / BUDGET_TOK));
  }

  /* 응답기 진행 코드(progress_msg 8종) → 쉬운 말. elapsed = 보낸 뒤 흐른 초 */
  function progressText(code, model, elapsed) {
    var sec = elapsed > 4 ? ' (' + Math.round(elapsed) + '초)' : '';
    switch (code) {
      case 'received': return '받았어요. 곧 시작할게요';
      case 'queued': return '앞 질문에 답하는 중이에요';
      case 'loading': return (model === '35b' ? '자비스를 깨우는 중이에요 · 깊게는 1~2분 걸려요' : '깨어나는 중이에요 · 약 10초') + sec;
      case 'switching': return '모델을 바꾸는 중이에요. 빠름→깊게는 30~40초, 깊게→빠름은 15초쯤 걸려요' + sec;
      case 'waiting_stt': return '회의 받아쓰기를 하는 중이라 잠시 쉬어요. 최대 20분까지 기다렸다 이어서 답할게요';
      case 'pc_busy': return '컴퓨터의 자비스 창이 답하는 중이라 잠시 기다려요';
      case 'ram_low': return '컴퓨터가 지금 바빠서 켜는 데 시간이 걸려요';
      case 'writing': return '답변을 작성하는 중이에요' + sec;
      case 'planning': return '문서 작업을 준비하는 중이에요…';
      case 'finding': return '문서를 찾는 중이에요…';
      case 'reading': return '문서를 읽는 중이에요…';
      case 'editing': return '고치는 중이에요…';
      case 'checking': return '고친 곳을 확인하는 중이에요…';
      case 'sending': return '파일을 올리는 중이에요…';
      case 'gen_starting': return '주문을 받았어요. 곧 시작해요';
      case 'gen_waiting': return '앞 주문이 끝나기를 기다리는 중이에요';
      case 'gen_queued': return '컴퓨터가 다른 일을 마치기를 기다리는 중이에요';
      case 'gen_queued_ram': return '컴퓨터 메모리가 모자라요(다른 프로그램) · 여유가 생기면 시작해요';
      case 'gen_making': return '만드는 중이에요';
      case 'gen_upscaling': return '화질을 올리는 중이에요';
      case 'gen_finishing': return '마무리 손질 중이에요';
      case 'gen_paused_stt': return GEN_STT_LINE;
      default: return '기다리는 중이에요';
    }
  }

  /* 자비스 상태(status 답의 state 8종) → {dot, text}. dot: ok | wait | off | warn */
  function stateInfo(st, model) {
    var s = (st && st.state) || '';
    switch (s) {
      case 'ready': return { dot: 'ok', text: '준비됐어요' };
      case 'sleeping': return { dot: 'off', text: '쉬는 중이에요 · 말을 걸면 깨어나요(약 10~30초)' };
      case 'loading': return { dot: 'wait', text: '깨어나는 중이에요' + (model === '35b' ? ' · 깊게는 1~2분 걸려요' : ' · 약 10초') };
      case 'writing': return { dot: 'wait', text: '쓰는 중이에요' };
      case 'pc_busy': return { dot: 'wait', text: '컴퓨터의 자비스 창이 답하는 중이라 잠시 기다려요' };
      case 'waiting_stt': return { dot: 'wait', text: '회의 받아쓰기를 하는 중이라 잠시 쉬어요' };
      case 'off': return { dot: 'off', text: '지금은 쉬고 있어요' };
      case 'making': return { dot: 'wait', text: (st && st.paused ? '회의 녹음을 먼저 옮겨 적는 중이에요 · 끝나면 다시 만들어요' : '그림·영상을 만드는 중이에요' + (st && st.eta_min ? ' · 약 ' + Math.max(1, Math.round(st.eta_min)) + '분' : '')) + ' · 끝나면 대화할 수 있어요' };
      case 'broken': return { dot: 'warn', text: '자비스를 불러오지 못했어요. 잠시 뒤 다시 해 보세요' };
      default: return { dot: 'off', text: '상태를 확인하는 중이에요' };
    }
  }

  /* 오류 코드 14종 + 폰 안 코드 → {text, acts:[...]}. acts: resend(같은 글 다시 보내기) · requery(다시 물어보기) · fast(빠름으로 답하기) · edit(글 고치기) · pass(암호 넣기) */
  function errInfo(code, o) {
    o = o || {};
    var A = function (a) { return a; };
    if (String(code || '').indexOf('gen_') === 0) return { text: (o.msg ? String(o.msg).slice(0, 140) : '만들지 못했어요. 다시 주문해 주세요.'), acts: A([]) };
    if (code === 'making') return { text: '지금 만드는 중이에요. 끝나면 다시 보내 주세요.', acts: A(['resend']) };
    switch (code) {
      case 'off': return { text: '지금은 쉬고 있어요.', acts: A([]) };
      case 'timeout': return { text: '오래 기다려서 취소했어요. 잠시 뒤 다시 보내 보세요.', acts: A(['resend']) };
      case 'unsupported_op': return o.work ? { text: '컴퓨터가 아직 문서 올리기를 받을 준비가 안 됐어요. 알려 주세요.', acts: A([]) } : { text: '이 기능은 아직 지원하지 않아요.', acts: A([]) };
      case 'work_off': return { text: '문서 작업이 꺼져 있어요. 알려 주세요.', acts: A([]) };
      case 'work_unavailable': return { text: '문서 도구를 쓸 수 없어요. 알려 주세요.', acts: A([]) };
      case 'upload_fail': return { text: '파일을 올리지 못했어요. 인터넷 연결을 확인하고 다시 보내 주세요.', acts: A(['resend']) };
      case 'upload_lost': return { text: '올린 파일이 이 폰에 남아 있지 않아요(앱이 다시 켜졌어요). 파일을 다시 골라 주세요.', acts: A(['edit']) };
      case 'ram_low':
        return (o.modelWanted === '35b' && MODEL_PICK === 'on')
          ? { text: '컴퓨터가 지금 바빠서 깊게는 못 켜요. 빠름으로 답할까요?', acts: A(['fast', 'resend']) }
          : { text: '컴퓨터가 지금 바빠서 켜지 못했어요. 잠시 뒤 다시 보내 보세요.', acts: A(['resend']) };
      case 'pc_busy': return { text: '컴퓨터에서 쓰는 중이에요. 잠시 뒤 다시 보내 보세요.', acts: A(['resend']) };
      case 'waiting_too_long': return { text: '받아쓰기가 길어져 못 답했어요. 끝난 뒤 다시 보내 주세요.', acts: A(['resend']) };
      case 'too_long': return { text: '글이 너무 길어요. 나눠서 보내 주세요.', acts: A(['edit']) };
      case 'load_failed': return { text: '자비스가 켜지지 못했어요. 잠시 뒤 다시 보내 보세요. 계속 안 되면 알려 주세요.', acts: A(['resend']) };
      case 'model_missing': return { text: '자비스 모델 파일을 찾지 못했어요. 알려 주세요.', acts: A(['resend']) };
      case 'stopped': return { text: '답이 중간에 멈췄어요.', acts: A(['resend']) };
      case 'empty': return { text: '답을 만들지 못했어요. 다시 물어봐 주세요.', acts: A(['requery']) };
      case 'restarted': return { text: '연결이 잠깐 끊겼어요. 다시 보내 보세요.', acts: A(['resend']) };
      case 'bad_sender': return { text: '연동 암호가 맞지 않아요. 암호를 다시 넣어 주세요.', acts: A(['pass']) };
      case 'internal': return { text: '답을 만들지 못했어요. 잠시 뒤 다시 보내 보세요. 계속 안 되면 알려 주세요.', acts: A(['resend']) };
      // 폰 안에서 정하는 것
      case 'offline': return { text: '인터넷 연결을 확인해 주세요.', acts: A(['retry']) };
      case 'stalled': return { text: '연결이 멈춘 것 같아요. 잠시 뒤 다시 보내 보세요. 계속 안 되면 알려 주세요.', acts: A(['resend']) };
      case 'gone': return { text: '답이 지워졌어요(답은 1시간 뒤에 지워져요). 질문은 그대로 있으니 다시 물어볼 수 있어요.', acts: A(['requery']) };
      case 'cancel': return { text: '취소했어요.', acts: A(['resend']) };
      case 'notready': return { text: '자비스 연결이 아직 준비되지 않았어요. 알려 주세요.', acts: A(['retry']) };
      default: return { text: (o.msg ? String(o.msg).slice(0, 120) : '답을 받지 못했어요.') + ' 잠시 뒤 다시 보내 보세요. 계속 안 되면 알려 주세요.', acts: A(['resend']) };
    }
  }

  /* 앞에서 잘려 나간 턴 수(질문+답 한 쌍 = 1). 응답기가 단위를 분명히 한 칸 dropped_turns 로 준다.
   * 옛 응답기(그 칸이 없음)는 dropped = 메시지 줄 수 → 2로 나눈다. 숫자가 아니거나 음수면 0 */
  function droppedTurns(sj) {
    var v = sj && sj.dropped_turns;
    if (v !== undefined && v !== null) { v = Number(v); return v > 0 && isFinite(v) ? Math.floor(v) : 0; }
    v = Number(sj && sj.dropped);
    return v > 0 && isFinite(v) ? Math.floor(v / 2) : 0;
  }

  /* get_voice_memo 한 줄 → 화면이 쓰는 값 */
  function parseRes(res) {
    if (!isObj(res)) return null;
    var sj = isObj(res.summary_json) ? res.summary_json : {};
    var code = sj.code || res.error || null;
    var status = String(res.status || '');
    if (status === 'rejected' && !code) code = 'bad_sender';
    return {
      status: status, code: code, text: typeof res.content_md === 'string' ? res.content_md : '',
      prog: res.progress_msg || '', n: Number(res.progress) || 0,
      model: sj.model || null, modelWanted: sj.model_wanted || null, trunc: !!sj.truncated, dropped: droppedTurns(sj),
      msg: sj.msg || '', command: !!sj.command,
      state: sj.state || null, label: sj.label || '', window: !!sj.window, sj: sj
    };
  }

  /* 글 → 화면 글(굵게·줄바꿈. O-1370: 링크는 http/https 만, 찾는 말은 표시) */
  var LINKS = false, MARK = '';
  var URL_PAT = 'https?:\\/\\/[A-Za-z0-9\\-._~:\\/?#\\[\\]@!$&\'()+,;=%]+';
  function marked(s) {
    if (!MARK) return esc(s);
    var re = new RegExp('(' + MARK.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'i');
    return String(s).split(re).map(function (x, i) { return i % 2 ? '<mark>' + esc(x) + '</mark>' : esc(x); }).join('');
  }
  function plain(s) { return marked(s).replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>'); }
  function fmt(s) {
    s = String(s == null ? '' : s);
    if (!LINKS) return plain(s);
    var parts = s.split(new RegExp('(' + URL_PAT + ')')), out = '', tail = '';
    for (var i = 0; i < parts.length; i++) {
      if (i % 2 === 0) { out += plain(tail + parts[i]); tail = ''; continue; }
      var m = /[.,;:!?)\]']+$/.exec(parts[i]), url = m ? parts[i].slice(0, m.index) : parts[i];
      tail = m ? m[0] : '';
      out += '<a class="chatlink" data-link="' + esc(url) + '">' + marked(url) + '</a>';
    }
    return out;
  }

  /* ---- O-1322 문서 올리기: 순수 함수 ---- */
  function fmtSize(n) { n = Number(n) || 0; return n >= 1048576 ? (n / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB'; }
  function extOf(name) { var m = /\.([A-Za-z0-9]{1,8})$/.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; }
  function attachTable() { return UPFMT === 'on' ? ATTACH_KINDS : ATTACH_EXT; }
  function attachMax() { return UPFMT === 'on' ? 5 : ATTACH_MAX; }
  function isImage(name) { return UPFMT === 'on' && !!IMG_EXT[extOf(name)]; }
  function attachLabel(name) { if (isAudio(name)) return '녹음'; return attachTable()[extOf(name)] || (UPFMT === 'on' ? '글 파일(내용 확인)' : '파일'); }
  /* 붙이기 전 검사: 문제 없으면 '' , 있으면 안내 글. have = 이미 붙인 것 [{name,size}] */
  function attachProblem(f, have, maxMb, noRec) {     // noRec: 녹음을 받지 않는 방(Codex)
    var nm = String((f && f.name) || '파일'), ext = extOf(nm), mb = maxMb || ATTACH_MAX_MB, size = Number(f && f.size) || 0;
    var au = !noRec && isAudio(nm);
    if (have.length && au !== have.some(function (x) { return isAudio(x.name); })) return nm + ': 녹음 파일은 문서·사진과 따로 보내 주세요.';
    if (au) mb = REC_MAX_MB;
    else if (!attachTable()[ext] && !(UPFMT === 'on' && !BLOCKED_EXT[ext])) {      // 새 형식: 모르는 확장자·확장자 없음은 PC 가 내용을 보고 글이면 읽는다
      if (UPFMT === 'on' && BLOCKED_EXT[ext]) return nm + ': 실행 파일 종류는 올릴 수 없어요(컴퓨터를 지키려고 막아 둔 거예요).';
      return nm + ': ' + (UPFMT === 'on' ? '읽을 수 없는 종류예요. 사진·워드·엑셀·파워포인트·한글·PDF·글 파일·zip 을 올릴 수 있어요.' : '워드·엑셀·파워포인트·한글·PDF 파일만 올릴 수 있어요.');
    }
    if (!au && UPFMT === 'on' && UNREADABLE_EXT[ext]) return nm + ': 읽을 수 없는 종류예요. 사진·워드·엑셀·파워포인트·한글·PDF·글 파일·zip 을 올릴 수 있어요.';
    if (have.some(function (x) { return x.name === nm && x.size === size; })) return nm + ': 이미 붙였어요.';
    if (have.length >= attachMax()) return '한 번에 ' + attachMax() + '개까지만 붙일 수 있어요.';
    if (size <= 0) return nm + ': 빈 파일이에요.';
    if (size > mb * 1048576) return nm + ': 파일이 너무 커요(' + fmtSize(size) + '). ' + mb + 'MB까지 올릴 수 있어요.';
    return '';
  }
  /* 이름이 길면(PC 가 80자에서 자르며 확장자가 사라져 거절함) 확장자를 지키고 앞부분만 줄인다 */
  var NAME_MAX = 80;
  function shortName(name) {
    name = String(name || '');
    if (name.length <= NAME_MAX) return name;
    var ext = extOf(name), tail = ext ? '.' + ext : '';
    return name.slice(0, NAME_MAX - tail.length - 1) + '…' + tail;     // 「…」 포함 80자 이하
  }
  /* 응답기가 돌려준 summary_json.work → 이어서 작업할 때 되돌려 보낼 틀 {candidates:[file#N], last_file}. 쓸 것이 없으면 null */
  function workCtxFrom(w) {
    if (!isObj(w) || w.state === 'canceled') return null;
    var re = /^file#\d{1,6}$/, c = [], i, x;
    var cs = Array.isArray(w.candidates) ? w.candidates : [];
    for (i = 0; i < cs.length && c.length < 8; i++) { x = isObj(cs[i]) ? cs[i].no : cs[i]; if (typeof x === 'string' && re.test(x)) c.push(x); }
    var last = [w.out_file, w.src_file].filter(function (v) { return typeof v === 'string' && re.test(v); })[0] || null;
    if (!c.length && !last) return null;
    return { candidates: c, last_file: last };
  }
  /* 서버 줄 note: 문서 작업이면 {text, work:{...}}(PC parse_work_note 규격) */
  function workNote(text, wctx) {
    var o = { text: text };
    if (isObj(wctx)) { o.work = { request: String(text).slice(0, 600) }; if (wctx.candidates && wctx.candidates.length) o.work.candidates = wctx.candidates.slice(0, 8); if (wctx.last_file) o.work.last_file = wctx.last_file; }
    return JSON.stringify(o);
  }

  /* ---- 12/16 붙인 파일 종류별 할 일(단추 이름, 실제 보내는 말). 말은 PC 의 「답하기 / 파일 만들기」 가르기(jarvis_hands\intent.py)에 맞춰 둔다 — 바꾸면 그쪽으로 다시 시험 ---- */
  var TASK_SUM = ['요약', '이 문서를 요약해서 알려 주세요'];
  var TASK_MIN = ['회의 정리', '이 회의 내용을 정리해서 회의록 워드 파일로 만들어 주세요'];
  var TASK_FIX = ['고칠 곳 찾기', '고칠 점을 찾아 알려 주세요. 파일은 고치지 마세요'];
  var TASK_QUIZ = ['퀴즈', '이 자료로 퀴즈 5문제를 내 주세요'];
  var TASK_SUM_SLIDE = ['요약', '이 발표 자료를 요약해서 알려 주세요'];
  var TASK_SUM_TABLE = ['요약', '이 표의 내용을 요약해서 알려 주세요'];
  var TASK_SUM_MANY = ['요약', '올린 파일들을 요약해서 알려 주세요'];
  var TASK_IMG = [['글자 옮기기', '사진 속 글자를 그대로 적어서 알려 주세요'], ['설명', '사진에 무엇이 있는지 설명해 주세요'], ['영수증 읽기', '영수증의 날짜, 가게 이름, 금액을 알려 주세요']];
  var STARTERS = [['시험 문제', '시험 문제를 만들어 주세요. 과목과 범위: '], ['메일 초안', '메일 초안을 써 주세요. 받는 분과 용건: '], ['인사말', '인사말을 써 주세요. 어떤 자리: ']];
  function taskGroup(name) {
    var e = extOf(name);
    if (IMG_EXT[e]) return 'img';
    if (/^(xlsx|xls|csv|tsv|ods)$/.test(e)) return 'table';
    if (/^(pptx|ppt|odp)$/.test(e)) return 'slide';
    if (/^(docx|doc|hwp|hwpx|pdf|odt|rtf|txt|md)$/.test(e)) return 'doc';
    return 'other';
  }
  function tasksFor(names) {
    if (!names || !names.length) return [];
    var g = names.map(taskGroup), same = g.every(function (x) { return x === g[0]; });
    if (same && g[0] === 'img') return TASK_IMG.slice();
    if (names.length > 1) return [TASK_SUM_MANY];
    if (g[0] === 'doc') return [TASK_SUM, TASK_MIN, TASK_FIX, TASK_QUIZ];
    if (g[0] === 'slide') return [TASK_SUM_SLIDE, TASK_QUIZ];
    if (g[0] === 'table') return [TASK_SUM_TABLE];
    return [['요약', TASK_SUM[1]]];
  }
  /* 이어 하기 띠에 적을 이름: 사진만이면 「사진」, 아니면 첫 파일 이름(여럿이면 「외 n개」) */
  function workName(files) {
    if (!files || !files.length) return '';
    var allImg = files.every(function (f) { return !!IMG_EXT[extOf(f.name)]; });
    if (allImg) return files.length > 1 ? '사진 ' + files.length + '장' : '사진';
    return String(files[0].name) + (files.length > 1 ? ' 외 ' + (files.length - 1) + '개' : '');
  }
  var LINK_SHORT = 'PC 연결 끊김 · 전원·인터넷 확인';
  function shortState(st) {
    var s = (st && st.state) || '';
    if (s === 'sleeping') return { dot: 'off', text: '쉬는 중 · 말하면 깨어나요' };
    if (s === 'off') return { dot: 'off', text: '쉬는 중' };
    if (s === 'loading') return { dot: 'wait', text: '깨어나는 중' };
    if (s === 'writing') return { dot: 'wait', text: '쓰는 중' };
    if (s === 'pc_busy') return { dot: 'wait', text: '컴퓨터에서 쓰는 중' };
    if (s === 'waiting_stt') return { dot: 'wait', text: '회의 받아쓰기 중이라 대기' };
    if (s === 'making') return { dot: 'wait', text: (st.paused ? '회의 녹음 옮기는 중' : '그림·영상 만드는 중' + (st.eta_min ? ' · 약 ' + Math.max(1, Math.round(st.eta_min)) + '분' : '')) };
    if (s === 'ready') return { dot: 'ok', text: '준비됐어요' };
    return null;
  }

  var Pure = { askText: askText, _setLinks: function (v) { LINKS = !!v; }, _setMark: function (v) { MARK = String(v || ''); }, _setUpfmt: function (v) { UPFMT = v === 'on' ? 'on' : 'off'; }, _setRec: function (v) { REC = !!v; }, attachMax: attachMax, isImage: isImage, fmtSize: fmtSize, extOf: extOf, attachProblem: attachProblem, prepImage: prepImage, shortName: shortName, attachLabel: attachLabel, workCtxFrom: workCtxFrom, workNote: workNote,
               esc: esc, uuid: uuid, estTokens: estTokens, buildHistory: buildHistory, usage: usage, progressText: progressText, stateInfo: stateInfo,
               errInfo: errInfo, parseRes: parseRes, fmt: fmt, BUDGET_TOK: BUDGET_TOK, MAX_Q_CHARS: MAX_Q_CHARS,
               tasksFor: tasksFor, taskGroup: taskGroup, workName: workName, shortState: shortState, STARTERS: STARTERS };
  global.JarvisPure = Pure;
  if (typeof module !== 'undefined' && module.exports) module.exports = Pure;
  if (!global.document) return;

  /* =====================================================================
   * 2. 저장(폰 안에만)
   * ===================================================================*/
  var KEY = 'smart_jarvis_v1';
  var S = { v: 1, model: '12b', turns: [], cutId: null, introSeen: false, tipSeen: false, acks: [], genHist: [], held: null, mode: '', qhold: '', work: null, ended: null };
  var FLY = {};                   // 지금 보내는 중인 턴 id(같은 말을 겹쳐 보내지 않게)
  var ATT = [], PEND = {};        // O-1322: 붙인 파일 원본은 메모리에만. PEND = 보내는 중인 턴 id → 파일 목록(O-1370: 다시 열 사본은 jarvis-files.js 가 따로 보관)
  var BASICS = 'off';             // O-1370: 채팅 기본 기능(크게 보기·저장·공유·⋯ 메뉴·답장·찾기·링크·접기). app.js 의 JARVIS_BASICS — 'off' 면 v10.97 과 똑같다
  var RQ = null;                  // O-1370: 지금 걸어 둔 답장 {id, s:'q'|'a', t:짧은 글}
  var SQ = null;                  // O-1370: 대화에서 찾기(null = 닫힘)
  var URLS = {};                  // O-1370: 보관해 둔 그림의 화면 주소(키 → blob:)
  function load() {
    try {
      var d = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (isObj(d) && Array.isArray(d.turns)) {
        S.model = (MODEL_PICK === 'on' && d.model === '35b') ? '35b' : '12b';      // O-1429: 고르는 단추가 숨겨져 있으면 옛날에 눌러 둔 깊게는 쓰지 않는다
        S.turns = d.turns.filter(function (t) { return isObj(t) && t.id; });
        S.cutId = d.cutId || null; S.introSeen = !!d.introSeen; S.tipSeen = !!d.tipSeen; S.acks = Array.isArray(d.acks) ? d.acks.slice(0, 50) : [];
        S.genHist = Array.isArray(d.genHist) ? d.genHist.slice(0, 30) : []; S.held = typeof d.held === 'string' ? d.held : null;
        S.qhold = (d.qhold === 'err' || d.qhold === 'stale') ? d.qhold : '';
        S.work = (isObj(d.work) && isObj(d.work.ctx) && Date.now() - (d.work.ts || 0) < WORK_TTL_MS) ? d.work : null;
        S.ended = (isObj(d.ended) && isObj(d.ended.work) && isObj(d.ended.work.ctx) && Date.now() - (d.ended.work.ts || 0) < WORK_TTL_MS) ? d.ended : null;
        takeSync(d); lastW = d.w || '';
      }
    } catch (e) {}
  }
  var saveT = 0, lastW = '';
  function takeSync(d) {                                       // O-1353 함께 보기 값(스위치가 꺼져 있어도 지우지 않고 그대로 들고 다닌다)
    if (d.conv) S.conv = String(d.conv);
    S.convAt = Number(d.convAt) || 0; S.pendCur = !!d.pendCur; S.dev = d.dev || S.dev;
    if (isObj(d.arch)) S.arch = d.arch;
    if (Array.isArray(d.gone)) S.gone = d.gone.slice(-500);
    if (Array.isArray(d.dels)) S.dels = d.dels;
    if (Array.isArray(d.dropped)) S.dropped = d.dropped.slice(-300);
    if (Array.isArray(d.workSkip)) S.workSkip = d.workSkip.slice(-60);
    S.workEndAt = Number(d.workEndAt) || 0;
    if (isObj(d.sy)) S.sy = d.sy;
  }
  function save(now) {
    if (!now) { if (saveT) return; saveT = setTimeout(function () { saveT = 0; save(true); }, 1500); return; }
    if (saveT) { clearTimeout(saveT); saveT = 0; }
    if (SY) { try { var other = JSON.parse(localStorage.getItem(KEY) || 'null'); if (other && other.w && other.w !== lastW && SY.absorb(other) && el.log) setTimeout(function () { renderLog(); paintAll(); }, 0); } catch (e) {} }     // 다른 창이 저장한 말을 덮어쓰지 않는다
    var turns = S.turns.slice(-200), chars = 0, i;
    for (i = turns.length - 1; i >= 0; i--) { chars += (turns[i].q || '').length + (turns[i].a || '').length; if (chars > 400000) { turns = turns.slice(i + 1); break; } }
    S.turns = turns;
    if (SY) S.turns.forEach(function (t) { if (!t.win && !t.remote && (t.st === 'queue' || t.st === 'send' || t.st === 'wait')) t.win = SY.win; });
    var w = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    var data = { v: 1, model: S.model, turns: turns.map(function (t) {
        var o = {}; for (var k in t) if (k.charAt(0) !== '_') o[k] = t[k]; return o; }), cutId: S.cutId, introSeen: S.introSeen, tipSeen: S.tipSeen, acks: S.acks, genHist: S.genHist, held: S.held, qhold: S.qhold, work: S.work, ended: S.ended,
        w: w, conv: S.conv, convAt: S.convAt, pendCur: S.pendCur, dev: S.dev, arch: S.arch, gone: S.gone && S.gone.slice(-500), dels: S.dels, sy: S.sy, dropped: S.dropped && S.dropped.slice(-300), workSkip: S.workSkip && S.workSkip.slice(-60), workEndAt: S.workEndAt };
    try { localStorage.setItem(KEY, JSON.stringify(data)); lastW = w; }
    catch (e) { try { delete data.arch; localStorage.setItem(KEY, JSON.stringify(data)); lastW = w; } catch (e2) {} }      // 저장 칸이 모자라면 지난 대화 사본만 덜어 낸다(컴퓨터에 있다)
  }

  /* =====================================================================
   * 3. 화면
   * ===================================================================*/
  var ctx = null, root = null, el = {};
  var fineFile = null;                                                     // 컴퓨터(마우스) 화면의 파일 고르기 칸
  function paintAccept() {                                                 // 녹음 확장자는 PC 가 rec 를 줄 때만
    if (!fineFile) return;
    fineFile.setAttribute('accept', 'image/*,' + Object.keys(ATTACH_KINDS).concat(REC ? Object.keys(REC_EXT) : []).map(function (k) { return '.' + k; }).join(','));
  }
  var X = null;                                                            // O-1282 말로 대화(jarvis-voice.js) — 없거나 오류면 글로만 쓴다
  var PCV = null;                                                          // O-1353 4단계 컴퓨터(웹)의 읽어 주기·말하기(jarvis-pcvoice.js)
  var RESEND = 'off', SHARE = 'off', PREWAKE = 'off', lastPre = 0;          // O-1353 3단계 스위치(app.js JARVIS_RESEND · JARVIS_SHARE · JARVIS_PREWAKE)
  function feat(n) { return !!(ST.link && ST.link.feat && ST.link.feat.indexOf(n) >= 0); }   // PC 응답기가 되는 것만 켠다
  var ST = { link: null, at: 0, busy: false, tries: 0, err: false };      // 자비스 상태(status 답)
  var pollT = 0, statusT = 0, revealT = 0, tickT = 0, sheetEl = null, inited = false;
  function $(id) { return document.getElementById(id); }
  function isOpen() { return !!root && root.style.display !== 'none' && getComputedStyle(root).display !== 'none'; }
  function now() { return Date.now(); }
  function bridge() { return global.OfficeBridge; }
  function toast(m, ms) { try { ctx && ctx.toast && ctx.toast(m, ms); } catch (e) {} }
  function calm() { try { return !!(ctx && ctx.calm && ctx.calm()); } catch (e) { return false; } }
  function foreign(t) { return !!(SY && SY.foreign(t)); }                 // 이 기기의 다른 창이 맡은 말
  function activeTurn() { for (var i = S.turns.length - 1; i >= 0; i--) { var t = S.turns[i]; if ((t.st === 'send' || t.st === 'wait') && !t.remote && !foreign(t)) return t; } return null; }     // remote = 다른 기기가 보낸 말(여기서는 기다리기만 보여 준다)
  /* O-1367 이 창이 맡은 그림·영상 주문이 도는 중인가(끝나면 sendHeld 가 맡아 둔 글을 보낸다) */
  function localGen() { return S.turns.some(function (t) { return t.kind === 'gen' && (t.st === 'send' || t.st === 'wait') && !t.remote && !foreign(t); }); }
  /* O-1367 만드는 중에 바로 보내 보는 말인가. act = 이 창의 지금 턴. 앞의 바로 보낸 말(act.side)을 기다리는 중에도 만드는 중이면 그대로 */
  function isSide(act, hasFiles) {
    return GEN === 'on' && feat('talk') && !hasFiles && S.mode !== 'order' && (!act || act.kind === 'gen' || !!act.side) && (localGen() || (!!ST.link && ST.link.state === 'making'));
  }
  function queued() { return S.turns.filter(function (t) { return t.st === 'queue' && !foreign(t); }); }
  /* 다른 창이 닫혀 주인이 없어진 말을 이 창이 이어받는다 */
  function claimTurns() {
    var got = [];
    S.turns.forEach(function (t) { if (t.win && t.win !== SY.win && !t.remote && !foreign(t) && (t.st === 'queue' || t.st === 'send' || t.st === 'wait')) { t.win = SY.win; got.push(t); } });
    var sig = S.turns.map(function (t) { return foreign(t) ? 1 : 0; }).join('');
    if (!got.length && sig === claimTurns.sig) return;
    claimTurns.sig = sig;
    if (got.length) {
      got.forEach(function (t) {
        if (t.st === 'send') { if (now() - t.ts < 300000) submit(t); else { t.st = 'err'; t.code = 'offline'; } }
        else if (t.st === 'wait') { t.net = false; t.live = now(); t._shown = null; }
      });
      save(true);
    }
    if (el.log) { renderLog(); paintAll(); }
    if (activeTurn()) schedulePoll(0); else pumpQueue();
  }
  function turnById(id) { for (var i = 0; i < S.turns.length; i++) if (S.turns[i].id === id) return S.turns[i]; return null; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function hhmm(ts) { var d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function dayKey(ts) { var d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function dayLabel(ts) { var d = new Date(ts); return (d.getMonth() + 1) + '월 ' + d.getDate() + '일'; }

  function atBottom() { var de = document.documentElement; return (de.scrollHeight - (window.pageYOffset || de.scrollTop) - window.innerHeight) < 160; }
  function toBottom() { try { window.scrollTo(0, document.documentElement.scrollHeight); } catch (e) {} }

  function dots() { return '<span class="jv-dots" aria-hidden="true"><i></i><i></i><i></i></span>'; }

  /* ---- 말풍선 하나(턴) ---- */
  function turnHtml(t, prevTs) {
    var h = '';
    if (!prevTs || dayKey(prevTs) !== dayKey(t.ts)) h += '<div class="jv-day">' + esc(dayLabel(t.ts)) + '</div>';
    if (S.cutId === t.id) h += '<div class="jv-cut" role="note">여기 앞부분은 기억하지 못해요</div>';
    var rq = BASICS === 'on' && t.rq ? '<span class="jv-quote">' + esc(t.rq.t) + '</span>' : '';
    h += '<div class="jv-row me" data-t="' + esc(t.id) + '-q"><div class="jv-b me' + (t.st === 'queue' ? ' q' : '') + '">' + rq + filesHtml(t) + (t.kind === 'order' ? '🎨 ' : '') + fmt(t.q) + moreBtn(t, 'q') + '</div></div>';
    var fx = (t.fixes && t.fixes.length) || t.filler ? (global.JarvisFix ? JarvisFix.note(t.fixes, t.filler) : '') : '';
    if (fx) h += '<div class="jv-row me jv-fxrow"><span class="jv-fixed">고쳐 들었어요 · ' + esc(fx) + '</span></div>';
    h += '<div class="jv-row j' + (t.st === 'queue' ? ' jv-qrow' : '') + '" data-t="' + esc(t.id) + '-a">' + answerHtml(t) + '</div>';
    return h;
  }
  /* O-1322 내가 올린 문서 이름(말풍선 위 칩) · 고쳐서 돌려받은 파일 [받기] */
  function filesHtml(t) {
    if (!t.files || !t.files.length) return '';
    if (files0()) return '<div class="jv-atts">' + t.files.map(function (f, i) {
      var img = global.MediaView.kindOf(f.name) === 'image', k = fkey(t, 'me', i);
      return (img ? '<img class="jv-mine" alt="' + esc(f.name) + '" data-fk="' + esc(k) + '"' + (URLS[k] ? ' src="' + esc(URLS[k]) + '"' : ' hidden') + viewAttr(t, 'me', i) + '>' : '') +
        '<button type="button" class="jv-att"' + viewAttr(t, 'me', i) + '><b>' + esc(f.name) + '</b><small>' + esc(attachLabel(f.name) + ' · ' + fmtSize(f.size) + ' · 눌러서 열기') + '</small></button>';
    }).join('') + '</div>';
    return '<div class="jv-atts">' + t.files.map(function (f) { return '<span class="jv-att"><b>' + esc(f.name) + '</b><small>' + esc(attachLabel(f.name) + ' · ' + fmtSize(f.size)) + '</small></span>'; }).join('') + '</div>';
  }
  function outsHtml(t) {
    var old = now() - (t.attsAt || t.ts) > 6.5 * 86400000;     // 받을 수 있는 주소는 7일
    var h = '<div class="jv-outs">';
    var again = old && RESEND === 'on' && feat('resend');                    // O-1353: 지났으면 컴퓨터에 남은 것을 다시 올려 받는다
    var B = !!files0();
    if (again) h += '<button type="button" class="jv-act main" data-act="wres" data-id="' + esc(t.id) + '">다시 받기</button>';
    (t.atts || []).forEach(function (x, k) {
      var label = esc(x.name || '파일') + (x.size ? ' <small>' + esc(fmtSize(x.size)) + '</small>' : '');
      var btn = '<button type="button" class="jv-act ' + (old ? '' : 'main') + ' jv-dl" data-act="' + (B && old ? 'view' : 'dl') + '" data-s="out" data-id="' + esc(t.id) + '" data-i="' + k + '"' + (old && !B ? ' disabled' : '') + '>' + (old ? (B ? '보관본 열기 · ' : '기간이 지났어요 · ') : '받기 · ') + label + '</button>';
      if (!B) { h += btn; return; }
      var media = global.MediaView.kindOf(x.name) !== 'file';
      h += '<div class="jv-outrow">' + btn + (media && !old ? '<button type="button" class="jv-act"' + viewAttr(t, 'out', k) + '>보기</button>' : '') + '<button type="button" class="jv-act" data-act="share" data-id="' + esc(t.id) + '" data-i="' + k + '">공유</button></div>';
    });
    return h + '</div>' + (old ? (again ? '<div class="jv-gen-note">받을 수 있는 기간이 지났어요. [다시 받기]를 누르면 컴퓨터에 있는 것을 다시 올려요.</div>' : '') : '<div class="jv-gen-note">7일 안에 받아 주세요. 컴퓨터에도 남아 있어요.</div>');
  }
  /* 「그려 줘」「영상 만들어 줘」 같은 말이면 답 아래에 [🎨 만들기] 를 붙인다(누르면 같은 글로 주문서를 쓴다) */
  function looksDraw(q) { return /(그려|그림|영상|사진|이미지)/.test(String(q || '')) && /(줘|주세요|달라|만들|그려)/.test(String(q || '')); }
  function genBox(t) {
    var h = '', a = t.atts || [], i, g = t.genInfo || {};
    var imgs = a.filter(function (x) { return x.kind === 'image'; });
    h += '<div class="jv-gen-done"><b>' + esc(g.target_label ? g.target_label + '에서 다 만들었어요' : '다 만들었어요') + '</b>' + (g.minutes ? '<span> · ' + esc(g.minutes) + '분 걸렸어요</span>' : '') + '</div>';
    h += '<div class="jv-media' + (imgs.length > 1 ? ' grid' : '') + '">';
    var B = !!files0();
    a.forEach(function (x, k) {
      var fk = fkey(t, 'out', k), fa = B ? ' data-fk="' + esc(fk) + '"' : '';
      if (x.kind === 'image') h += '<img class="jv-img" src="' + esc((B && URLS[fk]) || x.url) + '" alt="만든 그림 ' + (k + 1) + '" loading="lazy"' + fa + (B ? viewAttr(t, 'out', k) : '') + '>';
      else if (x.kind === 'video') h += '<video class="jv-vid" src="' + esc((B && URLS[fk]) || x.url) + '" controls playsinline preload="metadata"' + fa + '></video>';
      else if (B) h += '<button type="button" class="jv-act"' + viewAttr(t, 'out', k) + '>' + esc(x.name || '파일') + '</button>';
      else h += '<a class="jv-doc" href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.name || '파일') + '</a>';
    });
    h += '</div><div class="jv-acts">';
    if (B) a.forEach(function (x, k) {
      var no = a.length > 1 ? (k + 1) + '번 ' : '';
      if (x.kind === 'video') h += '<button type="button" class="jv-act"' + viewAttr(t, 'out', k) + '>' + no + '크게 보기</button>';
      h += '<button type="button" class="jv-act" data-act="share" data-id="' + esc(t.id) + '" data-i="' + k + '">' + no + '공유</button>';
    });
    a.forEach(function (x, k) { h += '<button type="button" class="jv-act' + (t.saved && t.saved[k] ? '' : ' main') + '" data-act="save" data-id="' + esc(t.id) + '" data-i="' + k + '">' + (t.saved && t.saved[k] ? '저장했어요' : (a.length > 1 ? (k + 1) + '번 저장' : '저장')) + '</button>'; });
    var keep = Number(t.genKeepH); if (!isFinite(keep) || keep < 1 || keep > 168) keep = 24;
    if (RESEND === 'on' && g.id && now() - (t.attsAt || t.ts) > (keep - 0.5) * 3600000) h += '<button type="button" class="jv-act main" data-act="gagain" data-id="' + esc(t.id) + '">다시 받기 (보관 기간이 지났어요)</button>';
    var keepLine = keep === 24 ? GEN_KEEP_LINE : (keep % 24 === 0 ? (keep / 24) + '일' : keep + '시간') + ' 안에 받아 두세요. 그 뒤에는 서버에서 지워져요.';
    h += '</div><div class="jv-gen-note">' + esc(keepLine) + '<br>' + esc(GEN_DISCLAIMER) + ((t.gen && t.gen.note) ? '<br>' + esc(t.gen.note) : '') + '</div>';
    return h + moreBtn(t, 'a');
  }
  function cardHtml(t) {
    var c = t.card || {}, o = t.order || {}, h = '<div class="jv-card" role="group" aria-label="만들기 주문서"><div class="jv-card-t">만들기 주문서</div>';
    var rows = [['어디서', c.target_label], ['무엇을', (c.recipe_label || '') + (c.motion_label ? ' · ' + c.motion_label : '') + (c.outfit_label ? ' · ' + c.outfit_label : '')],
                ['장수', c.kind === 'video' ? '영상 1개' : (c.count || 1) + '장'], ['걸리는 시간', c.eta_min ? '약 ' + c.eta_min + '분' : ''], ['설명', o.prompt_en ? '' : '']];
    rows.pop();
    rows.forEach(function (r) { if (r[1]) h += '<div class="jv-card-r"><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b></div>'; });
    if (o.prompt_en) h += '<div class="jv-card-p">' + esc(o.prompt_en) + '</div>';
    if (c.target_note) h += '<div class="jv-card-s jv-card-note">' + esc(c.target_note) + '</div>';                // O-1284: 2호관이 어려워 1호관으로 정했을 때 이유 한 줄
    if (!t.went && c.alts && c.alts.length > 1) {                                                                   // O-1284: 그림은 만들 컴퓨터를 바꿀 수 있어요(영상은 1호관뿐이라 칸이 없음)
      h += '<div class="jv-tg" role="group" aria-label="어디서 만들까요">';
      c.alts.forEach(function (x, k) {
        h += '<button type="button" class="jv-tgb' + (x.chosen ? ' on' : '') + (x.ok ? '' : ' off') + '" data-act="retarget" data-id="' + esc(t.id) + '" data-i="' + k + '" aria-pressed="' + (x.chosen ? 'true' : 'false') + '">' + esc(x.label || x.target) + '</button>';
      });
      h += '</div>';
      c.alts.forEach(function (x) { if (!x.ok && x.why) h += '<div class="jv-card-s jv-tgw">' + esc(x.label || x.target) + ' · ' + esc(x.why) + (x.chosen ? '' : ' (눌러도 줄을 서서 기다려요)') + '</div>'; });
    }
    if (c.daily_left != null) h += '<div class="jv-card-s">오늘 남은 횟수 ' + esc(c.daily_left) + '번</div>';
    if (c.note) h += '<div class="jv-card-s jv-card-note">' + esc(c.note) + '</div>';
    if (c.kind === 'video') h += '<div class="jv-card-s">영상은 기준 그림 1장에 정해진 움직임을 입혀요. 글만으로는 만들 수 없어요.</div>';
    if (!t.went) h += '<div class="jv-acts"><button type="button" class="jv-act main" data-act="go" data-id="' + esc(t.id) + '">만들기</button><button type="button" class="jv-act" data-act="discard" data-id="' + esc(t.id) + '">취소</button></div>';
    else h += '<div class="jv-card-s">주문했어요</div>';
    return h + '</div>';
  }
  function genProgHtml(t) {
    var g = t.gen || {}, code = t.prog || 'gen_starting';
    var txt = code === 'gen_making' && g.eta_min ? '만드는 중이에요 · 약 ' + Math.max(1, Math.round(g.eta_min)) + '분 남았어요' : progressText(code, t.model, 0);
    if (g.state === 'paused_stt' || code === 'gen_paused_stt') txt = GEN_STT_LINE;
    var h = '<div class="jv-prog">' + dots() + '<span>' + esc(txt) + '</span></div><div class="jv-gen-note">만드는 동안에는 자비스와 대화할 수 없어요.</div>';
    if (S.held) h += '<div class="jv-held">보낼 글: ' + esc(S.held.slice(0, 60)) + '</div>';
    h += '<div class="jv-acts"><button type="button" class="jv-act" data-act="gcancel" data-id="' + esc(t.id) + '">' + (S.held ? '취소하고 답 받기' : '주문 취소') + '</button></div>';
    return h;
  }
  function answerHtml(t) {
    if ((t.remote || foreign(t)) && (t.st === 'wait' || t.st === 'send')) return '<span class="jv-av" aria-hidden="true"></span><div class="jv-b j"><div class="jv-prog">' + dots() + '<span>' + (t.remote ? '다른 기기' : '다른 창') + '에서 보낸 말이에요 · 답하는 중이에요</span></div></div>';
    if (t.st === 'queue') return '<div class="jv-qinfo"><span>순서 기다리는 중 · 앞 답이 끝나면 보내져요</span><button type="button" class="jv-qb" data-act="qedit" data-id="' + esc(t.id) + '">고치기</button><button type="button" class="jv-qb" data-act="qdel" data-id="' + esc(t.id) + '">지우기</button></div>';
    if (t.kind === 'order' && t.st === 'done' && t.card) return '<span class="jv-av" aria-hidden="true"></span><div class="jv-b j">' + (t.a ? '<div class="jv-tx">' + fmt(t.a) + '</div>' : '') + cardHtml(t) + moreBtn(t, 'a') + '</div>';
    if (t.kind === 'gen' && t.st === 'wait') return '<span class="jv-av" aria-hidden="true"></span><div class="jv-b j">' + genProgHtml(t) + '</div>';
    if (t.kind === 'gen' && t.st === 'done') return '<span class="jv-av" aria-hidden="true"></span><div class="jv-b j">' + genBox(t) + '</div>';
    var h = '<span class="jv-av" aria-hidden="true"></span><div class="jv-b j' + (t.st === 'err' ? ' err' : '') + '">';
    var shown = t._shown == null ? (t.a || '').length : t._shown;
    var text = (t.a || '').slice(0, shown);
    var long = BASICS === 'on' && t.st === 'done' && SQ === null && S.turns[S.turns.length - 1] !== t && (text.length > 1200 || text.split('\n').length > 24);   // 긴 답은 접어 보인다(맨 마지막 답은 펼친 채)
    if (text) h += '<div class="jv-tx' + (long && !t._open ? ' jv-fold' : '') + '">' + fmt(text) + (t.st === 'wait' || shown < (t.a || '').length ? '<span class="jv-caret" aria-hidden="true"></span>' : '') + '</div>';
    if (long) h += '<button type="button" class="jv-foldbtn" data-act="fold" data-id="' + esc(t.id) + '">' + (t._open ? '접기 ▲' : '전체 보기 ▼') + '</button>';
    var quickCancel = EASY === 'on' && t.quick ? '<div class="jv-slow"><button type="button" class="jv-act" data-act="cancel" data-id="' + esc(t.id) + '">취소</button></div>' : '';
    if (t.st === 'send') h += '<div class="jv-prog">' + dots() + '<span>' + (t.files && t.files.length ? '파일을 올리고 보내는 중이에요' : '보내는 중이에요') + '</span></div>' + quickCancel;
    else if (t.st === 'wait') {
      if (t.link === 'down') h += '<div class="jv-prog warn"><span>' + (UX === 'on' ? esc(LINK_DOWN_TX + '. 기다리는 중이에요…') : '1호관 연결이 멈춰 있어요. 기다리는 중이에요…') + '</span><button type="button" class="jv-act" data-act="cancel" data-id="' + esc(t.id) + '">취소</button></div>';
      else if (t.net) h += '<div class="jv-prog warn"><span>인터넷 연결을 확인하고 있어요…</span></div>';
      else if (!text || t.prog !== 'writing') {
        h += '<div class="jv-prog">' + dots() + '<span>' + esc(progressText(t.prog || 'received', t.model, (now() - (t.sentAt || t.ts)) / 1000)) + '</span></div>';
        if (quickCancel) h += quickCancel;
        else if (UX === 'on' && !t.kind && slowFor(t)) h += '<div class="jv-slow"><span>' + esc(t.model === '35b' ? '깊게는 오래 걸릴 수 있어요.' : '평소보다 오래 걸려요.') + '</span><button type="button" class="jv-act" data-act="cancel" data-id="' + esc(t.id) + '">기다리기 그만두기</button></div>';
      } else {
        h += '<div class="jv-prog"><span>' + esc(progressText('writing', t.model, (now() - (t.sentAt || t.ts)) / 1000)) + '</span></div>';
        if (quickCancel) h += quickCancel;
      }
    } else if (t.st === 'err') {
      var e = errInfo(t.code, { modelWanted: t.wanted, msg: t.msg, work: t.op === 'work' });
      h += '<div class="jv-errtx" role="alert">' + esc(e.text) + '</div>';
      if (e.acts.length) {
        h += '<div class="jv-acts">';
        e.acts.forEach(function (a) { h += '<button type="button" class="jv-act' + (a === 'fast' ? ' main' : '') + '" data-act="' + a + '" data-id="' + esc(t.id) + '">' + ACT_LABEL[a] + '</button>'; });
        h += '</div>';
      }
    } else if (t.st === 'done' && GEN === 'on' && !t.kind && looksDraw(t.q) && ST.link && ST.link.gen && ST.link.gen.on) {
      h += '<div class="jv-acts"><button type="button" class="jv-act main" data-act="mk" data-id="' + esc(t.id) + '">🎨 만들기</button></div>';
      if (t.trunc) h += '<div class="jv-errtx">답이 완성되기 전에 멈췄어요.</div><div class="jv-acts"><button type="button" class="jv-act" data-act="more" data-id="' + esc(t.id) + '">이어서</button></div>';
    } else if (t.st === 'done' && t.trunc) {
      h += '<div class="jv-errtx">답이 완성되기 전에 멈췄어요.</div><div class="jv-acts"><button type="button" class="jv-act" data-act="more" data-id="' + esc(t.id) + '">이어서</button></div>';
    }
    if (UX === 'on' && t.st === 'done' && !t.kind && text && shown >= (t.a || '').length) h += '<div class="jv-tools">' + (PCV && PCV.canRead() ? '<button type="button" class="jv-tool jv-say" data-act="say" data-id="' + esc(t.id) + '" aria-pressed="' + (PCV.speaking(t.id) ? 'true' : 'false') + '">' + (PCV.speaking(t.id) ? '멈추기' : '듣기') + '</button>' : '') + '<button type="button" class="jv-tool" data-act="copy" data-id="' + esc(t.id) + '" aria-label="이 답 복사">복사</button></div>';
    if (t.st === 'done' && t.atts && t.atts.length && (!t.kind || t.kind === 'wres')) h += outsHtml(t);          // O-1322 고친 파일 받기
    if (t.st === 'done' || t.st === 'err') h += moreBtn(t, 'a');
    h += '</div>';
    return h;
  }
  var VIEW_EXT = /\.(docx?|pptx?|xlsx?|pdf|hwpx?)$/i;   // 받으면 앱 문서 뷰어로 여는 형식(리저브 방과 같다)
  var ACT_LABEL = { dl: '받기', resend: '다시 보내기', requery: '다시 물어보기', fast: '빠름으로 답하기', edit: '글 고치기', pass: '암호 넣기', retry: '다시 보내기', more: '이어서' };

  function renderLog() {
    var h = '', prev = 0;
    if (SQ) {                                                    // O-1370 대화에서 찾기: 맞는 말만
      var q = SQ.toLowerCase(), hit = S.turns.filter(function (t) { return turnMatches(t, q); });
      hit.forEach(function (t) { h += turnHtml(t, prev); prev = t.ts; });
      el.log.innerHTML = h || '<div class="jv-day">찾는 말이 없어요</div>';
      el.find.querySelector('small').textContent = hit.length + '개';
      hydrate(el.log); return;
    }
    if (el.find && SQ === '') el.find.querySelector('small').textContent = '';
    h += introHtml();
    var endAt = EASY === 'on' && S.ended ? S.ended.after : null, shownEnd = false;
    S.turns.forEach(function (t) { h += turnHtml(t, prev); prev = t.ts; if (endAt && t.id === endAt) { h += endedHtml(); shownEnd = true; } });
    if (EASY === 'on' && S.ended && !shownEnd) h += endedHtml();
    el.log.innerHTML = h;
    hydrate(el.log);
  }
  function endedHtml() {
    var n = (S.ended && S.ended.work && S.ended.work.name) || '붙인 파일';
    return '<div class="jv-ended" role="status"><span>' + esc(n) + ' 이어 하기를 끝냈어요</span><button type="button" data-act="wagain">다시 이어서</button></div>';
  }
  function introHtml() {
    var h = '<div class="jv-row j"><span class="jv-av" aria-hidden="true"></span><div class="jv-b j">안녕하세요, 대표님. 무엇이든 말씀하세요.<br>요약·번역·초안·아이디어 정리를 잘해요.<br>' + esc(ATTACH === 'on' ? (UPFMT === 'on' ? INTRO_UPFMT_LINE : INTRO_ATTACH_LINE) : (INTRO_USE_WORK ? INTRO_WORK_LINE : INTRO_FILES_LINE)) + '</div></div>';
    if (!S.introSeen) {
      h += '<div class="jv-note" id="jvNote"><b>알아 두세요</b>이 대화는 클로드를 거치지 않고 자비스가 직접 답해요. 글은 스마트비서 서버(우체통)를 잠깐 지나가고, 바로 지우도록 되어 있어요. ' + (SY ? '대화 기록은 1호관 컴퓨터에 보관해 폰과 컴퓨터에서 같이 봐요. ' : '') + '걸러 주지 않는 AI라서 답은 직접 확인해 주세요.<br>' + esc(X && X.noteLine ? X.noteLine() : (PCV ? PCV.noteLine() : '키보드의 마이크를 누르면 글을 말로 적을 수 있어요.')) + (ATTACH === 'on' ? '<br>' + esc('올린 문서는 컴퓨터가 받으면 서버 사본을 바로 지워요. 올리다가 취소하면 서버에 남을 수 있어요.') : '') + (MEMORY_NOTE_ON ? '<br>' + esc(MEMORY_NOTE) : '') + '<button type="button" class="jv-act main" data-act="seen">알겠어요</button></div>';
    }
    return h;
  }
  function paintTurn(t, keep) {
    var a = el.log.querySelector('[data-t="' + t.id + '-a"]');
    if (!a) { if (!SQ) renderLog(); return; }
    var stick = atBottom() && isOpen();
    a.innerHTML = answerHtml(t);
    hydrate(a);
    if (stick && !keep) toBottom();
  }

  /* ---- 위쪽: 빠름/깊게 + 상태 ---- */
  function curInfo() {
    var inf = curInfo0(), qn = queued().length;
    if (qn && inf.dot !== 'off') inf = { dot: inf.dot, text: inf.text + ' · 기다리는 말 ' + qn + '개' };
    return inf;
  }
  function curInfo0() {
    var a = activeTurn();
    if (a && a.kind === 'gen' && a.st === 'wait') {
      var gg = a.gen || {};
      if (a.link === 'down' && EASY === 'on') return { dot: 'warn', text: LINK_SHORT };
      if (a.link === 'down') return { dot: 'warn', text: UX === 'on' ? '1호관 컴퓨터와 연결이 끊겼어요 · 꺼져 있을 수 있어요' : '1호관 연결이 멈춰 있어요' };
      return { dot: 'wait', text: (gg.state === 'paused_stt' || a.prog === 'gen_paused_stt') ? '회의 녹음을 먼저 옮기는 중이에요' : progressText(a.prog || 'gen_starting', a.model, 0) };
    }
    if (a && a.st === 'wait') {
      if (a.link === 'down' && EASY === 'on') return { dot: 'warn', text: LINK_SHORT };
      if (a.link === 'down') return { dot: 'warn', text: UX === 'on' ? '1호관 컴퓨터와 연결이 끊겼어요 · 꺼져 있을 수 있어요' : '1호관 연결이 멈춰 있어요' };
      var code = a.prog || 'received';
      return { dot: 'wait', text: progressText(code, a.model, (now() - (a.sentAt || a.ts)) / 1000) };
    }
    if (a) return { dot: 'wait', text: '보내는 중이에요' };
    if (ST.err && EASY === 'on') return { dot: 'warn', text: LINK_SHORT };
    if (ST.err) return { dot: 'warn', text: UX === 'on' ? '1호관 컴퓨터와 연결이 끊겼어요 · 꺼져 있거나 인터넷이 불안정할 수 있어요. 잠시 뒤 다시 보내 보세요' : '1호관 연결이 멈춰 있어요. 잠시 뒤 다시 보내 보세요' };
    if (!ST.link) return { dot: 'off', text: '상태를 확인하는 중이에요' };
    return (EASY === 'on' && shortState(ST.link)) || stateInfo(ST.link, S.model);
  }
  /* O-1422 자비스 캐릭터: 지금 상태를 한 묶음으로 넘길 뿐, 자세는 jarvis-mascot.js 가 정한다 */
  function mascotSync(act) {
    var M = global.JarvisMascot; if (!M) return;
    try {
      var last = S.turns[S.turns.length - 1];
      M.state({ jv: root.getAttribute('data-jv'), prog: act ? (act.prog || '') : null, kind: act ? (act.kind || '') : '', busy: !!act, turns: S.turns.length,
        fname: (act && act.atts && act.atts[0] && act.atts[0].name) || (S.work && S.work.name) || '',
        last: last ? { id: last.id, st: last.st, code: last.code, kind: last.kind, atts: (last.atts && last.atts.length) || 0, remote: !!(last.remote || foreign(last)) } : null });
    } catch (e) {}
  }
  function paintTop() {
    if (!root) return;
    var busy = !!activeTurn();
    var info = curInfo();
    el.dot.className = 'jv-dot ' + info.dot;
    el.stx.textContent = info.text;
    root.setAttribute('data-jv', (ST.link && ST.link.state) || (ST.err ? 'broken' : 'sleeping'));
    var act = activeTurn();
    if (act && act.prog === 'writing') root.setAttribute('data-jv', 'writing');
    else if (act && (act.prog === 'loading' || act.prog === 'switching')) root.setAttribute('data-jv', 'loading');
    root.setAttribute('data-calm', calm() ? '1' : '');
    mascotSync(act);                                                       // O-1422: 캐릭터 자세(스위치 JARVIS_MASCOT 이 꺼지면 아무 일도 안 한다)
    var f = el.seg.querySelectorAll('button');
    if (MODEL_PICK !== 'on') S.model = '12b';
    f[0].setAttribute('aria-pressed', S.model === '12b' ? 'true' : 'false'); f[1].setAttribute('aria-pressed', S.model === '35b' ? 'true' : 'false');
    var qn = queued().length, qon = QUEUE === 'on';
    f[0].disabled = f[1].disabled = busy || qn > 0;
    var hint = '';
    if (S.model === '35b') hint = '조금 더 꼼꼼해요. 켜는 데 1~2분 걸려요.';
    else hint = '빠르게 답해요.';
    if (MODEL_PICK !== 'on') hint = '';                                    // O-1429: 모델을 고르지 않으니 모델 안내 글도 없다
    var run = ST.link && ST.link.model;
    if (MODEL_PICK === 'on' && !busy && run && ST.link.state !== 'sleeping' && ST.link.state !== 'off' && run !== S.model)
      hint = '지금은 ‘' + (run === '35b' ? '깊게’가' : '빠름’이') + ' 켜져 있어요. 바꾸는 데 ' + (S.model === '35b' ? '30~40초' : '15초') + ' 걸려요.';   // 조사: ‘빠름’이 / ‘깊게’가
    if (MODEL_PICK === 'on' && ST.link && ST.link.window && run && run !== S.model && !busy)
      hint += ' 컴퓨터의 자비스 창이 열려 있어요. 모델을 바꾸면 그 창은 다음 글에서 잠깐 다시 불러와요.';
    if (UX === 'on') {                                                     // O-1330: 모델 설명은 고르는 단추 바로 옆(입력 줄 위)에, 위 띠에는 따로 알릴 것만
      var nt = '';
      if (busy) nt = '답이 끝나면 바꿀 수 있어요';
      else if (qn > 0) nt = '기다리는 말이 끝나면 바꿀 수 있어요';
      else if (run && ST.link.state !== 'sleeping' && ST.link.state !== 'off' && run !== S.model) nt = '바꾸는 데 ' + (S.model === '35b' ? '30~40초' : '15초') + ' 걸려요';
      else if (S.model === '35b') nt = run === '35b' && ST.link && ST.link.state !== 'sleeping' ? '꼼꼼하게 답해요' : '꼼꼼하게 답해요 · 켜는 데 1~2분';
      else nt = '빠르게 답해요';
      if (EASY === 'on') {                                                 // 모델 줄에는 걸리는 시간만(나머지는 말풍선·띠에 있다)
        if (busy || qn > 0 || nt === '빠르게 답해요' || nt === '꼼꼼하게 답해요') nt = '';
        else if (nt === '꼼꼼하게 답해요 · 켜는 데 1~2분') nt = '켜는 데 1~2분';
      }
      if (MODEL_PICK !== 'on') nt = (EASY !== 'on' && info.dot === 'ok') ? '준비됐어요' : '';      // O-1429: 모델 안내 대신 준비 상태만
      else if (EASY !== 'on' && info.dot === 'ok' && (nt === '빠르게 답해요' || nt === '꼼꼼하게 답해요')) nt = '준비됐어요 · ' + nt;        // 준비된 평소 상태는 위 띠를 접고 여기에 한 줄로(위 띠는 할 말이 있을 때만 보인다)
      if (el.mnote) el.mnote.textContent = nt;
      hint = (MODEL_PICK === 'on' && ST.link && ST.link.window && run && run !== S.model && !busy) ? '컴퓨터의 자비스 창이 열려 있어요. 모델을 바꾸면 그 창은 다음 글에서 잠깐 다시 불러와요.' : '';
      if (el.seg) el.seg.setAttribute('title', nt);
      root.classList.toggle('jv-hint-on', !!hint);                             // 좁은 화면에서 접어 두던 안내 칸을 이 경우엔 펼쳐 둔다
      var inBubble = EASY === 'on' && !!act && !ST.err && act.link !== 'down';   // 진행 글이 말풍선에 이미 있으면 위 띠에 또 쓰지 않는다
      root.classList.toggle('jv-top-ok', (info.dot === 'ok' || inBubble) && !hint);          // 위 띠에 알릴 글(자비스 창 안내)이 있으면 띠를 접지 않는다
    }
    el.hint.textContent = hint;
    var off = ST.link && ST.link.state === 'off';
    var mk = GEN === 'on' && ST.link && ST.link.state === 'making';
    var genAct = GEN === 'on' && act && act.kind === 'gen';
    var sdim = qon ? (!!off || (mk && !genAct)) : ((busy && !genAct) || !!off || (mk && !genAct));       // 이어 보내기가 켜져 있으면 답하는 중에도 보내기 단추는 켜져 있다
    if (sdim && !off && isSide(act, ATT.length > 0)) sdim = false;              // O-1367: 만드는 중에도 바로 보낼 수 있으면 켜 둔다
    el.send.setAttribute('aria-disabled', sdim ? 'true' : 'false');
    el.send.classList.toggle('dim', sdim);
    var ez = EASY === 'on';
    el.input.placeholder = off ? '지금은 쉬고 있어요' : (ATT.length ? (ez ? '할 일 적기' : '붙인 문서로 할 일을 적어 주세요') : genAct || mk ? (ez ? '끝난 뒤 보내요' : '만드는 중이에요 · 쓴 글은 끝난 뒤 보내요') : (S.mode === 'order' ? (ez ? '만들 그림·영상' : '만들 그림·영상을 말해 주세요') : (qon && busy ? (ez ? '이어서 쓰기' : '이어서 써도 돼요 · 앞 답이 끝나면 보내요') : '자비스에게 말하기')));
    paintTasks(); paintOff();
    if (el.gen) { var gi = ST.link && ST.link.gen; var ok = !!(gi && gi.on && gi.targets && gi.targets.length); el.gen.style.display = GEN === 'on' && ok ? '' : 'none'; el.gen.setAttribute('aria-pressed', S.mode === 'order' ? 'true' : 'false'); el.gen.classList.toggle('on', S.mode === 'order'); }
  }
  /* O-1353 [끄기] — 컴퓨터 화면에서 자비스(모델)를 내려 메모리를 비운다 */
  function canOff() { var s = ST.link; return !!(SY && s && s.can_off && !ST.err && s.state !== 'sleeping' && s.state !== 'off' && s.state !== 'making' && !activeTurn() && !queued().length); }
  function paintOff() { if (el.off) el.off.hidden = !canOff(); }
  function llmOff() {
    if (!canOff()) { toast('지금은 끌 수 없어요.'); return; }
    var id = uuid(), tok = uuid(), t0 = now();
    if (el.off) el.off.disabled = true;
    var done = function (msg) { if (el.off) el.off.disabled = false; toast(msg, 3000); wakeStatus(true); };
    bridge().sendJarvis({ id: id, token: tok, op: 'llm_off', note: '' }).then(function look() {
      return bridge().poll(id, tok).then(function (res) {
        var r = parseRes(res);
        if (r && r.status === 'done') { if (r.code) { done(r.msg || '끄지 못했어요.'); return; } ST.link = { state: 'sleeping', can_off: true }; paintTop(); done('자비스를 껐어요. 말을 걸면 다시 켜져요.'); return; }
        if (now() - t0 > 30000) { done('1호관 컴퓨터가 답이 없어 껐는지 확인하지 못했어요.'); return; }
        setTimeout(look, 900);
      });
    }).catch(function () { done('1호관 컴퓨터에 닿지 않아 끄지 못했어요.'); });
  }
  function paintFoot() {
    var u = usage(S.turns, S.cutId, el.input.value);
    var n = Math.min(5, Math.ceil(u * 5 - 0.0001));
    if (u > 0 && n < 1) n = 1;
    var i, h = '';
    for (i = 0; i < 5; i++) h += '<i class="' + (i < n ? 'on' + (u >= 0.8 ? ' hot' : '') : '') + '"></i>';
    el.bar.innerHTML = h;
    el.bar.setAttribute('aria-label', '대화 길이 ' + Math.round(u * 100) + '퍼센트');
    var long = u >= 0.8;
    el.longmsg.style.display = long ? '' : 'none';
    el.newBtn.classList.toggle('hot', long);
    if (EASY === 'on' && el.foot) el.foot.hidden = !long;       // 대화 길이 줄은 길어졌을 때만(새 대화 단추는 모델 줄로 옮겼다)
  }
  /* ---- 12/16 할 일 단추 한 줄: 파일을 붙였으면 종류별 할 일(누르면 바로 보냄), 대화가 없으면 시작 단추(입력칸에 채움). 쓴 글이 있으면 숨긴다 ---- */
  function paintTasks() {
    if (!el.tasks) return;
    var items = [], kind = '';
    var empty = !el.input.value.trim(), off = ST.link && ST.link.state === 'off';
    if (empty && !off && S.mode !== 'order' && !activeTurn() && !queued().length) {
      if (ATT.length) { items = tasksFor(ATT.map(function (f) { return f.name; })); kind = 'file'; }
      else if (!S.turns.length) { items = STARTERS; kind = 'start'; }
    }
    var key = kind + ':' + items.map(function (x) { return x[0] + '|' + x[1]; }).join(',');
    el.tasks.hidden = !items.length;
    if (el.tasks.getAttribute('data-key') === key) return;                 // 같은 단추를 다시 그리지 않는다(누름이 씹히지 않게)
    el.tasks.setAttribute('data-key', key);
    el.tasks.innerHTML = items.map(function (x, i) { return '<button type="button" data-task="' + i + '" data-kind="' + kind + '">' + esc(x[0]) + '</button>'; }).join('');
  }
  function onTask(i, kind) {
    var items = kind === 'file' ? tasksFor(ATT.map(function (f) { return f.name; })) : STARTERS, it = items[i];
    if (!it || el.input.value.trim()) return;
    if (kind === 'file') { send(it[1], { useAtt: true, quick: true }); paintTasks(); return; }
    el.input.value = it[1]; grow(); paintFoot(); paintTasks();
    if (el.input.readOnly) el.input.click();                                 // 폰 네이티브 입력 바는 눌러서 연다
    else { try { el.input.focus(); el.input.setSelectionRange(it[1].length, it[1].length); } catch (e) {} }
  }
  /* ---- 12/16 이어 하기: 30분 안 쓰면 끝내고 한 줄 남긴다 ---- */
  function workTtl() { return EASY === 'on' ? EASY_IDLE_MS : WORK_TTL_MS; }
  function expireWork() {
    if (EASY !== 'on' || !S.work || activeTurn() || queued().length) return false;
    if (now() - (S.work.ts || 0) < EASY_IDLE_MS) return false;
    var last = S.turns[S.turns.length - 1];
    S.ended = { work: S.work, after: last ? last.id : null }; S.work = null; skipWork(); save(true);
    paintWork(); if (el.log) renderLog();
    return true;
  }
  function paintAll() { expireWork(); paintTasks(); paintTop(); paintFoot(); paintQ(); if (X) { try { X.paint(); } catch (e) {} } if (UX === 'on') updDown(); }
  /* 줄이 멈춰 있을 때(앞 질문이 끝나지 않았거나 오래 기다린 말) 입력 줄 위에 한 줄 + 단추 */
  function paintQ() {
    if (!el.q) return;
    var n = queued().length;
    if (S.qhold && !n) { S.qhold = ''; }
    if (!n || !S.qhold) { el.q.hidden = true; el.q.innerHTML = ''; return; }
    var stale = S.qhold === 'stale';
    el.q.hidden = false;
    el.q.innerHTML = '<div class="jv-qs-t">' + esc(stale ? '오래 기다린 말이 ' + n + '개 있어요' : '앞 질문이 끝나지 않았어요 · 기다리는 말 ' + n + '개') + '</div>' +
      '<div class="jv-acts"><button type="button" class="jv-act main" data-act="qgo">' + (stale ? '보내기' : '이어 보내기') + '</button><button type="button" class="jv-act" data-act="qclear">' + (stale ? '지우기' : '줄 지우기') + '</button></div>';
  }

  /* ---- 글자가 이어서 늘어나는 표시 ---- */
  function reveal() {
    revealT = 0;
    var more = false;
    S.turns.forEach(function (t) {
      if (t._shown == null) return;
      var len = (t.a || '').length;
      if (t._shown >= len) { if (t.st !== 'wait') t._shown = null; return; }
      var gap = len - t._shown;
      t._shown = calm() ? len : Math.min(len, t._shown + Math.max(2, Math.ceil(gap / 8)));
      more = true; paintTurn(t);
    });
    if (more) revealT = setTimeout(reveal, 45);
  }
  function startReveal() { if (!revealT) revealT = setTimeout(reveal, 45); }

  /* ---- O-1330 쓰기 편하게(스위치 JARVIS_UX) ---- */
  function slowFor(t) { var e = (now() - (t.sentAt || t.ts)) / 1000; return e > (t.model === '35b' ? UX_SLOW_DEEP_S : UX_SLOW_S); }
  function updDown() {                                                       // 대화를 한참 올려 읽는 중이면 [↓ 맨 아래로]
    if (!el || !el.down) return;
    var de = document.documentElement;
    el.down.hidden = !(isOpen() && (de.scrollHeight - (window.pageYOffset || de.scrollTop || 0) - window.innerHeight) > 360);
  }
  function liveProg(a) {                                                     // 1초마다 새로 그리지 않고 진행 글만 바꾼다(누르는 단추가 다시 그려져 눌림이 씹히는 것을 막는다)
    var node = el.log.querySelector('[data-t="' + a.id + '-a"] .jv-prog > span:not(.jv-dots)');
    if (node && a.st === 'wait') node.textContent = progressText(a.prog || 'received', a.model, (now() - (a.sentAt || a.ts)) / 1000);
    if (!a._slow && slowFor(a)) { a._slow = 1; paintTurn(a); }       // 맨 아래를 보고 있었다면 늘어난 만큼 따라 내려간다
  }
  function copyText(s, done) {
    function fb() { try { var ta = document.createElement('textarea'); ta.value = s; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'; document.body.appendChild(ta); ta.select(); var ok = document.execCommand('copy'); document.body.removeChild(ta); done(!!ok); } catch (e) { done(false); } }
    try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(s).then(function () { done(true); }, fb); return; } } catch (e) {}
    fb();
  }
  function initUx() {
    var bar = root.querySelector('.jv-bar-in'); if (!bar || !el.seg) return false;
    root.classList.add('jv-ux');
    var row = document.createElement('div'); row.id = 'jvMrow'; row.className = 'jv-mrow';
    var note = document.createElement('span'); note.id = 'jvMNote'; note.className = 'jv-mnote'; note.setAttribute('aria-live', 'polite');
    row.appendChild(el.seg); row.appendChild(note);              // 위 띠에 있던 빠름/깊게를 입력 줄 바로 위로(눌러 바꾸는 방식·글자는 그대로)
    bar.insertBefore(row, bar.firstChild);
    el.mnote = note;
    var dn = document.createElement('button'); dn.type = 'button'; dn.id = 'jvDown'; dn.className = 'jv-down'; dn.hidden = true;
    dn.setAttribute('aria-label', '맨 아래로'); dn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    dn.addEventListener('click', function () { try { window.scrollTo({ top: document.documentElement.scrollHeight, behavior: calm() ? 'auto' : 'smooth' }); } catch (e) { toBottom(); } });
    bar.appendChild(dn); el.down = dn;
    var tk = 0;
    window.addEventListener('scroll', function () { if (tk) return; tk = 1; (window.requestAnimationFrame || setTimeout)(function () { tk = 0; updDown(); }); }, { passive: true });
    window.addEventListener('resize', updDown);
    return true;
  }

  /* 12/16 편하게: 새 대화를 모델 줄로, 만들기 단추도 모델 줄로(입력칸을 넓게), 할 일 단추 줄 */
  function initEasy() {
    root.classList.add('jv-easy');
    var row = $('jvMrow'), foot = root.querySelector('.jv-foot'), bar = root.querySelector('.jv-bar-in');
    if (row) { if (el.gen) row.insertBefore(el.gen, $('jvMNote')); row.appendChild(el.newBtn); }
    el.foot = foot;
    var tk = document.createElement('div'); tk.id = 'jvTasks'; tk.className = 'jv-tasks'; tk.hidden = true; tk.setAttribute('role', 'group'); tk.setAttribute('aria-label', '할 일 고르기');
    var at = el.chips ? el.chips.nextSibling : foot;
    (at || bar).parentNode.insertBefore(tk, at || bar);
    el.tasks = tk;
    tk.addEventListener('click', function (ev) { var b = ev.target.closest ? ev.target.closest('button[data-task]') : null; if (b) onTask(Number(b.getAttribute('data-task')), b.getAttribute('data-kind')); });
  }

  /* ---- O-1322 문서 붙이기(붙인 것 칩 · 문서 작업 중 띠) ---- */
  function paintChips() {
    if (!el.chips) return;
    el.chips.hidden = !ATT.length;
    el.chips.innerHTML = ATT.map(function (f, i) {
      var th = f.thumb ? '<img class="jv-thumb" alt="" src="' + esc(f.thumb) + '">' : '';
      return '<span class="jv-chip' + (th ? ' has-thumb' : '') + '">' + th + '<span class="jv-chip-t"><b>' + esc(f.name) + '</b><small>' + esc(attachLabel(f.name) + ' · ' + fmtSize(f.size) + (f.note ? ' · ' + f.note : '')) + '</small></span><button type="button" data-rm="' + i + '" aria-label="빼기">×</button></span>';
    }).join('');
    if (EASY === 'on') paintWork();
    if (el.input && root) paintTop();
  }
  function paintWork() {
    if (!el.work) return;
    var on = ATTACH === 'on' && !!S.work && !(EASY === 'on' && ATT.length);   // 새 파일을 붙인 동안은 앞 파일 띠를 접는다(보내면 새 파일 일이 된다)
    el.work.hidden = !on;
    el.work.innerHTML = !on ? '' : (EASY === 'on'
      ? '<span class="jv-wn"><b>' + esc(S.work.name || '붙인 파일') + '</b> 이어 하는 중</span><button type="button" data-wend="1">그만</button>'
      : '<span>문서 작업 중 · 이어서 말하면 같은 문서로 해요</span><button type="button" data-wend="1">끝내기</button>');
  }
  /* O-1331 그림 손질: 폰 사진은 긴 변 2048px 로 줄여 JPEG 로 올린다(작은 PNG·JPG 는 원본 그대로, HEIC 는 폰이 열 수 있으면 JPEG 로, 못 열면 원본을 PC 가 바꾼다).
   * 반환 Promise<{blob, name, size, thumb, note, converted}> — 실패해도 원본을 그대로 돌려준다. */
  function prepImage(file) {
    var keep = { blob: file, name: file.name, size: file.size, thumb: '', note: '', converted: false };
    return new Promise(function (resolve) {
      var url, img = new Image(), done = function (v) { try { URL.revokeObjectURL(url); } catch (e) {} resolve(v); };
      try { url = URL.createObjectURL(file); } catch (e) { resolve(keep); return; }
      img.onerror = function () { keep.note = extOf(file.name) === 'heic' || extOf(file.name) === 'heif' ? '컴퓨터가 변환해요' : ''; done(keep); };
      img.onload = function () {
        var w = img.naturalWidth || 0, h = img.naturalHeight || 0, long = Math.max(w, h), ext = extOf(file.name);
        if (!w || !h) return done(keep);
        var plainKeep = (ext === 'png' || ext === 'jpg' || ext === 'jpeg') && long <= IMG_EDGE && file.size <= IMG_KEEP_BYTES;
        var tinyOther = (ext === 'gif' || ext === 'webp' || ext === 'bmp') && long <= IMG_EDGE && file.size <= IMG_KEEP_BYTES;
        var th = function (blob) { try { return URL.createObjectURL(blob); } catch (e) { return ''; } };
        if (plainKeep || tinyOther) { keep.thumb = th(file); return done(keep); }
        try {
          var r = Math.min(1, IMG_EDGE / long), cw = Math.max(1, Math.round(w * r)), ch = Math.max(1, Math.round(h * r));
          var cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
          var g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cw, ch); g.drawImage(img, 0, 0, cw, ch);
          cv.toBlob(function (b) {
            if (!b) { keep.thumb = th(file); return done(keep); }
            var nm = file.name.replace(/\.[^.]+$/, '') + '.jpg';
            done({ blob: b, name: nm, size: b.size, thumb: th(b), note: (r < 1 ? w + '×' + h + ' → ' + cw + '×' + ch : '') , converted: true });
          }, 'image/jpeg', 0.88);
        } catch (e) { done(keep); }
      };
      img.src = url;
    });
  }
  var PROC = 0;                   // 그림을 손보는 중인 개수(끝나기 전에는 보내지 않는다)
  function dropThumb(f) { try { if (f && f.thumb) URL.revokeObjectURL(f.thumb); } catch (e) {} }
  function addFiles(list) {
    var arr = Array.prototype.slice.call(list || []);
    if (!arr.length || ATTACH !== 'on') return;
    var okLines = [], bad = [], cutNames = [];
    var finish = function () {
      paintChips();
      var uniq = bad.filter(function (x, i) { return bad.indexOf(x) === i; });
      var msg = (okLines.length > 2 ? [okLines.length + '개를 붙였어요'] : okLines).concat(uniq).slice(0, 4).join(' / ');                              // 고른 즉시 유형·크기(못 붙인 것은 이유)
      if (msg && (EASY !== 'on' || bad.length)) toast((okLines.length && okLines.length <= 2 ? '붙였어요 · ' : '') + msg, bad.length ? 5000 : 3500);   // 12/16: 잘 붙었으면 칩이 보이므로 알림 창 없음
      else if (EASY === 'on' && cutNames.length) toast('이름이 길어 줄였어요: ' + cutNames.join(' / '), 3500);
      if (okLines.length && isOpen()) setTimeout(toBottom, 60);
    };
    var one = function (f) {
      var have = ATT.map(function (x) { return { name: x.oname || x.name, size: x.osize || x.size }; });
      var why = attachProblem(f, have, ATTACH_MAX_MB);
      if (!why && UPFMT === 'on' && !isAudio(f.name)) {
        var tot = ATT.reduce(function (a, x) { return a + (x.size || 0); }, 0) + (f.size || 0);
        if (tot > ATTACH_TOTAL_MB * 1048576) why = (f.name || '파일') + ': 한 번에 올리는 크기가 ' + ATTACH_TOTAL_MB + 'MB 를 넘어요. 나눠서 올려 주세요.';
      }
      if (why) { bad.push(why); return Promise.resolve(); }
      var nm = shortName(f.name);
      var fin = function (x) {
        if (ATT.length >= attachMax()) { bad.push('한 번에 ' + attachMax() + '개까지만 붙일 수 있어요.'); dropThumb(x); return; }
        ATT.push({ blob: x.blob, name: x.converted ? shortName(x.name) : nm, size: x.size, oname: f.name, osize: f.size, thumb: x.thumb || '', note: x.note || '' });
        if (!x.converted && nm !== f.name) cutNames.push(nm);
        okLines.push((nm !== f.name ? '이름이 길어 줄였어요: ' : '') + (x.converted ? shortName(x.name) : nm) + ' · ' + attachLabel(f.name) + ' · ' + fmtSize(x.size) + (x.note ? ' (' + x.note + ')' : ''));
      };
      if (isImage(f.name)) { PROC++; return prepImage(f).then(function (x) { PROC--; fin(x); }, function () { PROC--; fin({ blob: f, name: f.name, size: f.size }); }); }
      fin({ blob: f, name: f.name, size: f.size });
      return Promise.resolve();
    };
    if (!arr.some(function (f) { return isImage(f.name); })) { arr.forEach(function (f) { one(f); }); finish(); return; }     // 그림이 없으면 예전처럼 한 번에(바로 칩이 생긴다)
    arr.reduce(function (p, f) { return p.then(function () { return one(f); }); }, Promise.resolve()).then(finish, finish);
  }

  /* =====================================================================
   * 3-2. O-1370 채팅 기본 기능(스위치 JARVIS_BASICS)
   * ===================================================================*/
  function files0() { return BASICS === 'on' ? global.JarvisFiles : null; }
  function fkey(t, s, i) { return t.id + '|' + s + '|' + i; }
  function viewAttr(t, s, i) { return ' data-act="view" data-id="' + esc(t.id) + '" data-s="' + s + '" data-i="' + i + '"'; }
  function moreBtn(t, s) { return BASICS === 'on' ? '<button type="button" class="jv-more" data-act="menu" data-id="' + esc(t.id) + '" data-s="' + s + '" aria-label="메시지 메뉴(답장·복사·삭제)">⋯</button>' : ''; }
  function keepSent(t, files) {                                    // 서버 사본은 PC 가 받으면 지워진다 → 다시 열 사본을 이 기기에 보관
    var F = files0(); if (!F) return;
    files.forEach(function (f, i) {
      var k = fkey(t, 'me', i);
      if (global.MediaView.kindOf(f.name) === 'image' && f.blob) { try { URLS[k] = URL.createObjectURL(f.blob); } catch (e) {} }
      F.put(k, f.blob, f.name);
    });
  }
  /* 그림·영상·파일 한 개를 크게 보기 화면이 쓰는 꼴로. 폰에 보관해 둔 것이 먼저, 없으면 서버 주소 */
  function mediaItem(t, s, i) {
    var x = s === 'me' ? (t.files && t.files[i]) : (t.atts && t.atts[i]);
    if (!x) return null;
    var k = fkey(t, s, i), F = files0(), kind = global.MediaView.kindOf(x.name);
    if (kind === 'file' && (x.kind === 'image' || x.kind === 'video')) kind = x.kind;
    var url = s === 'me' ? '' : x.url;
    return { kind: kind, name: x.name || '파일', size: x.size || 0, load: function () {
      return F.get(k).then(function (rec) {
        if (rec) return { blob: rec.blob };
        if (!url) return null;
        if (kind === 'video') { keepOut(k, x); return { url: url }; }                  // 영상은 주소로 바로 틀고 뒤에서 보관
        return fetch(url).then(function (r) { if (!r.ok) throw new Error('HTTP'); return r.blob(); })
          .then(function (b) { F.put(k, b, x.name); return { blob: b }; }, function () { return { url: url }; });
      });
    } };
  }
  var KEEP_URL_MAX = 60 * 1048576;                                                    // 받은 결과를 저절로 보관하는 크기 상한
  function keepOut(k, x) {
    var F = files0();
    if (!F || !x || !x.url || (x.size || 0) > KEEP_URL_MAX) return;
    F.get(k).then(function (rec) {
      if (rec) return;
      return fetch(x.url).then(function (r) { return r.ok ? r.blob() : null; }).then(function (b) { if (b) return F.put(k, b, x.name); });
    }).catch(function () {});
  }
  function keepOuts(t) { if (!t.remote) (t.atts || []).forEach(function (x, i) { keepOut(fkey(t, 'out', i), x); }); }
  /* 그린 뒤: 보관해 둔 그림이 있으면 그것으로(서버에서 지워져도 보인다) */
  function hydrate(scope) {
    var F = files0(); if (!F || !scope || !scope.querySelectorAll) return;
    Array.prototype.forEach.call(scope.querySelectorAll('[data-fk]'), function (n) {
      var k = n.getAttribute && n.getAttribute('data-fk'); if (!k) return;
      var put = function () { if (n.getAttribute('src') !== URLS[k]) n.setAttribute('src', URLS[k]); n.hidden = false; };
      if (URLS[k]) { put(); return; }
      F.get(k).then(function (rec) {
        if (!rec) return;
        if (!URLS[k]) URLS[k] = URL.createObjectURL(rec.blob);
        var st = atBottom() && isOpen(); put(); if (st) setTimeout(toBottom, 60);
      });
    });
  }
  function viewOpts() { return { toast: toast, download: ctx.download, calm: calm }; }
  function openMedia(t, s, i) {
    var list = (s === 'me' ? t.files : t.atts) || []; if (!files0() || !list[i]) return;
    if (global.SmartNativeInput && SmartNativeInput.close) { try { SmartNativeInput.close('jarvis'); } catch (e) {} }
    global.MediaView.open(list.map(function (_, k) { return mediaItem(t, s, k); }), i, viewOpts());
  }
  function shareMedia(t, s, i) { var it = files0() && mediaItem(t, s, i); if (!it) return; global.MediaView.config(viewOpts()); global.MediaView.share(it); }
  function snip(t, s) {
    var x = String((s === 'q' ? t.q : t.a) || '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
    if (!x) x = ((s === 'q' ? t.files : t.atts) || []).map(function (f) { return f.name; }).slice(0, 3).join(', ');
    return x.length > 160 ? x.slice(0, 160) + '…' : x;
  }
  /* 문서를 이어 하는 중·파일을 붙인 때·그림 주문 때는 답장을 걸지 않는다(그 말은 문서 도구·주문서로 가서 인용이 쓰이지 않는다) */
  function replyBlocked() { return ATT.length ? '파일을 붙인 동안에는 답장할 수 없어요.' : ((S.work && ATTACH === 'on') ? '문서를 이어 하는 중이에요. 답장 대신 그냥 말씀해 주세요.' : (S.mode === 'order' ? '그림 주문 중에는 답장할 수 없어요.' : '')); }
  function setReply(t, s) {
    var why = replyBlocked(); if (why) { toast(why, 3000); return; }
    var x = snip(t, s); if (!x) { toast('답장할 글이 없어요.'); return; }
    RQ = { id: t.id, s: s, t: x };
    paintReply();
    if (el.input.readOnly && global.SmartNativeInput) { try { SmartNativeInput.open('jarvis'); } catch (e) {} }
    else { try { el.input.focus(); } catch (e) {} }
  }
  function paintReply() {
    if (!el.reply) return;
    el.reply.hidden = !RQ;
    el.reply.innerHTML = RQ ? '<span>답장 · ' + esc(RQ.t) + '</span><button type="button" data-rq="x" aria-label="답장 취소">✕</button>' : '';
    if (global.SmartNativeInput && SmartNativeInput.quoteSync) { try { SmartNativeInput.quoteSync(); } catch (e) {} }
  }
  function jumpTo(id, s) {
    var n = el.log.querySelector('[data-t="' + id + '-' + (s === 'q' ? 'q' : 'a') + '"]'); if (!n || !n.scrollIntoView) return;
    n.scrollIntoView({ block: 'center' }); n.classList.add('jv-flash'); setTimeout(function () { n.classList.remove('jv-flash'); }, 900);
  }
  function msgText(t, s) {
    var out = [String((s === 'q' ? t.q : t.a) || '').replace(/\*\*(.+?)\*\*/g, '$1')];
    ((s === 'q' ? t.files : t.atts) || []).forEach(function (f) { out.push(f.name); });
    return out.filter(Boolean).join('\n');
  }
  function msgSheet(t, s) {
    openSheet('<div class="jv-sh-t">이 메시지</div><div class="jv-sh-d">' + esc(snip(t, s).slice(0, 80)) + '<br>글 일부만 고르려면 말풍선을 길게 누르세요.</div><div class="jv-sh-a col">' +
      (replyBlocked() || !snip(t, s) ? '' : '<button type="button" class="jv-act main" data-sh="m:reply:' + s + ':' + esc(t.id) + '">답장</button>') +
      '<button type="button" class="jv-act" data-sh="m:copy:' + s + ':' + esc(t.id) + '">전체 복사</button>' +
      '<button type="button" class="jv-act" data-sh="m:del:' + s + ':' + esc(t.id) + '">삭제</button>' +
      '<button type="button" class="jv-act" data-sh="close">닫기</button></div>');
  }
  function msgAct(a) {
    var p = a.split(':'), what = p[1], s = p[2], t = turnById(p[3]); if (!t) return;
    if (what === 'reply') setReply(t, s);
    else if (what === 'copy') copyText(msgText(t, s), function (ok) { toast(ok ? '복사했어요.' : '복사하지 못했어요. 글을 길게 눌러 고르세요.'); });
    else if (what === 'del') openSheet('<div class="jv-sh-t">이 대화 한 쌍을 지울까요?</div><div class="jv-sh-d">내 말과 답, 함께 보관한 파일이 지워져요. 되돌릴 수 없어요.' + (SY ? '<br>함께 보는 다른 기기에서도 지워져요.' : '') + '</div><div class="jv-sh-a"><button type="button" class="jv-act main" data-sh="m:delok:' + s + ':' + esc(t.id) + '">지우기</button><button type="button" class="jv-act" data-sh="close">그대로 두기</button></div>');
    else if (what === 'delok') deleteTurn(t);
  }
  function deleteTurn(t) {
    if (t.st === 'queue') dropQ(t);
    else {
      if ((t.st === 'send' || t.st === 'wait') && !t.remote) { toast('답이 끝난 뒤에 지울 수 있어요.'); return; }
      var i = S.turns.indexOf(t); if (i < 0) return;
      S.turns.splice(i, 1);
      if (SY) SY.removed(t);
      if ((t.seen || t.sentAt) && !t.remote) queueAck(t.id);
    }
    delete PEND[t.id];
    if (files0()) files0().delTurns([t.id]);
    if (S.cutId === t.id) S.cutId = null;
    if (S.ended && S.ended.after === t.id) S.ended.after = S.turns.length ? S.turns[S.turns.length - 1].id : null;
    if (RQ && RQ.id === t.id) { RQ = null; paintReply(); }
    if (!queued().length) S.qhold = '';
    save(true); renderLog(); paintAll(); toast('지웠어요.');
  }
  function turnMatches(t, q) {
    var x = [t.q, t.a].concat((t.files || []).map(function (f) { return f.name; }), (t.atts || []).map(function (f) { return f.name; }));
    return x.join('\n').toLowerCase().indexOf(q) >= 0;
  }
  function openSearch() {
    if (!el.find) return;
    SQ = ''; MARK = ''; el.find.hidden = false;
    var inp = el.find.querySelector('input'); inp.value = ''; el.find.querySelector('small').textContent = '';
    try { inp.focus(); } catch (e) {}
  }
  function closeSearch() {
    if (SQ === null) return;
    SQ = null; MARK = ''; if (el.find) el.find.hidden = true;
    renderLog(); paintAll(); toBottom();
  }
  /* 말풍선을 왼쪽으로 밀어 답장(케이 방과 같은 손짓) */
  function initSwipe() {
    var row = null, x = 0, y = 0, dx = 0, on = false;
    function reset() { if (row) row.style.transform = ''; row = null; on = false; dx = 0; }
    el.log.addEventListener('touchstart', function (ev) {
      reset();
      if (ev.touches.length !== 1 || !ev.target.closest || ev.target.closest('button,a,img,video,input')) return;
      row = ev.target.closest('.jv-row[data-t]'); x = ev.touches[0].clientX; y = ev.touches[0].clientY;
    }, { passive: true });
    el.log.addEventListener('touchmove', function (ev) {
      if (!row) return;
      var mx = ev.touches[0].clientX - x, my = ev.touches[0].clientY - y;
      if (!on) { if (Math.abs(my) > 12 || mx > 12 || String(global.getSelection ? global.getSelection() : '')) { reset(); return; } if (mx > -14) return; on = true; }
      dx = Math.max(-80, Math.min(0, mx));
      if (!calm()) row.style.transform = 'translateX(' + dx + 'px)';
    }, { passive: true });
    el.log.addEventListener('touchend', function () {
      var r = row, d = dx, was = on; reset();
      if (!was || d > -56) return;
      var m = /^(.*)-([qa])$/.exec(r.getAttribute('data-t') || ''), t = m && turnById(m[1]);
      if (t) setReply(t, m[2]);
    });
    el.log.addEventListener('touchcancel', reset);
  }
  function initBasics() {
    LINKS = true; root.classList.add('jv-basics');
    var at = el.chips || root.querySelector('.jv-foot');
    var rp = document.createElement('div'); rp.id = 'jvReply'; rp.className = 'jv-reply'; rp.hidden = true;
    if (at && at.parentNode) at.parentNode.insertBefore(rp, at);
    el.reply = rp;
    rp.addEventListener('click', function (ev) {
      if (ev.target.closest && ev.target.closest('[data-rq]')) { RQ = null; paintReply(); return; }
      if (RQ) jumpTo(RQ.id, RQ.s);
    });
    var fd = document.createElement('div'); fd.id = 'jvFind'; fd.className = 'jv-find'; fd.hidden = true;
    fd.innerHTML = '<input type="search" placeholder="이 대화에서 찾기" aria-label="이 대화에서 찾기" enterkeyhint="search"><small aria-live="polite"></small><button type="button" aria-label="찾기 닫기">✕</button>';
    var top = root.querySelector('.jv-top');                            // 붙어 있는 머리줄 안에 둬야 스크롤해도 가려지지 않는다
    if (top) top.appendChild(fd); else if (el.log.parentNode) el.log.parentNode.insertBefore(fd, el.log);
    el.find = fd;
    fd.querySelector('input').addEventListener('input', function (ev) { SQ = String(ev.target.value || '').trim(); MARK = SQ; renderLog(); });
    fd.querySelector('button').addEventListener('click', closeSearch);
    initSwipe();
  }

  /* =====================================================================
   * 4. 보내기·받기
   * ===================================================================*/
  function send(text, o) {
    o = o || {};
    text = String(text || '').trim();
    if (PROC > 0 && o.useAtt) { toast('사진을 손보는 중이에요. 잠깐만 기다려 주세요.'); return false; }     // O-1331
    var files = (ATTACH === 'on' && o.useAtt && ATT.length) ? ATT.slice() : [];     // O-1322: 붙인 문서(보내기 단추로 보낼 때만)
    if (!text && !files.length) return false;
    var recSend = files.length > 0 && files.every(function (f) { return isAudio(f.name); });
    if (!text) text = recSend ? DEFAULT_REC_TEXT : DEFAULT_WORK_TEXT;
    if (!bridge() || !bridge().sendJarvis) { toast('자비스를 쓸 수 없는 화면이에요.'); return false; }
    expireWork();
    if (ST.link && ST.link.state === 'off') { toast('지금은 쉬고 있어요.'); return false; }
    var act0 = activeTurn();
    if (files.length && (act0 || queued().length)) { toast('앞 답이 끝나면 문서를 보낼 수 있어요.'); return false; }
    if (files.length && S.mode === 'order') { toast('그림·영상 주문에는 문서를 붙일 수 없어요. 🎨를 먼저 꺼 주세요.'); return false; }
    var side = isSide(act0, files.length > 0);
    if (side) { act0 = null; }
    if (GEN === 'on' && act0 && act0.kind === 'gen') { S.held = text; save(true); el.input.value = ''; grow(); paintTurn(act0, true); toast('만드는 중이라 끝나면 보낼게요.'); return false; }
    var qn0 = queued().length;
    var wantQ = !side && QUEUE === 'on' && !o.direct && (!!act0 || qn0 > 0);       // 답하는 중이거나 줄이 있으면 줄 뒤에 선다(순서를 지킨다)
    if (act0 && !wantQ) { toast('앞 질문에 답하는 중이에요. 끝나면 보낼 수 있어요.'); return false; }
    if (!side && !wantQ && GEN === 'on' && ST.link && ST.link.state === 'making') { toast('지금 만드는 중이라 끝나면 보낼 수 있어요.'); return false; }
    if (text.length > MAX_Q_CHARS) { toast('글이 너무 길어요. 나눠서 보내 주세요.'); return false; }
    if (!(ctx && ctx.getPass && ctx.getPass())) { try { ctx.askPass('연동 암호를 넣어 주십시오.'); } catch (e) {} return false; }
    var rq = o.rq || ((o.useAtt && !files.length && S.mode !== 'order') ? RQ : null);      // O-1370 답장: 입력 줄에서 직접 보낸 한 건에만 싣는다
    if (SQ !== null) closeSearch();
    if (wantQ) {
      if (S.mode === 'order') { toast('앞 일이 끝나면 만들 수 있어요.'); return false; }
      if (qn0 >= QUEUE_MAX) { toast('기다리는 말이 많아요. 앞 답이 끝나면 보낼 수 있어요.'); return false; }
      var qt = { id: uuid(), tok: uuid(), q: text, a: '', ts: now(), model: o.speak ? '12b' : S.model, st: 'queue', prog: '' };
      if (o.speak) qt.speak = 1;
      if (o.heard != null) qt.heard = String(o.heard).slice(0, 2000);
      if (o.fixes && o.fixes.length) qt.fixes = o.fixes;
      if (o.filler) qt.filler = 1;
      if (o.autoFast) qt.autoFast = 1;
      if (rq) { qt.rq = rq; RQ = null; paintReply(); }
      S.turns.push(qt); save(true);
      el.input.value = ''; grow();
      renderLog(); paintAll(); toBottom();
      return true;
    }
    if (o.model) { S.model = o.model; }
    var t = { id: uuid(), tok: uuid(), q: text, a: '', ts: now(), model: o.speak ? '12b' : S.model, st: 'send', prog: '' };   // 말로 한 질문은 늘 빠름(깊게 토글은 그대로 둔다)
    if (o.speak) t.speak = 1;
    if (o.quick) t.quick = 1;
    if (files.length) { t.files = files.map(function (f) { return { name: f.name, size: f.size }; }); PEND[t.id] = files; files.forEach(function (f) { dropThumb(f); f.thumb = ''; }); ATT = []; paintChips(); keepSent(t, files); }
    if (rq) { t.rq = rq; RQ = null; paintReply(); }
    applyWork(t);
    if (o.heard != null) t.heard = String(o.heard).slice(0, 2000);          // O-1291: 말로 들은 그대로(폰 안에만 · 낱말표에 채울 틀린 말을 모으려고)
    if (o.fixes && o.fixes.length) t.fixes = o.fixes;
    if (o.filler) t.filler = 1;
    if (o.autoFast) t.autoFast = 1;
    if (GEN === 'on' && S.mode === 'order') { t.kind = 'order'; S.mode = ''; paintFoot(); }
    if (o.fromHeld != null) t.fromHeld = o.fromHeld;
    if (side) t.side = 1;
    var h = buildHistory(S.turns, S.cutId); t.hist = h.ids;
    S.turns.push(t); save(true);
    el.input.value = ''; grow();
    if (files.length && global.SmartNativeInput && SmartNativeInput.close) { try { SmartNativeInput.close('jarvis'); } catch (e) {} }   // O-1360: 파일을 보내면 입력 바·키보드를 내린다(화면이 두 번 바뀌며 말풍선이 튀던 것)
    renderLog(); paintAll(); toBottom();
    submit(t);
    return true;
  }
  /* ---- 줄(O-1291): 앞 답이 끝나면 맨 앞의 말을 보낸다. 앞 질문이 실패로 끝났으면 멈추고 물어본다 ---- */
  function pumpQueue() {
    if (QUEUE !== 'on' || S.qhold || activeTurn()) return;
    var q = queued()[0]; if (!q) return;
    if (now() - q.ts > QUEUE_STALE_MS) { S.qhold = 'stale'; save(true); paintQ(); return; }
    var h = buildHistory(S.turns, S.cutId); q.hist = h.ids;                // 이 시점의 끝난 턴 = 앞 답까지 들어 있다
    applyWork(q);                                                          // O-1322: 문서 작업 중이면 줄에서 나갈 때 그 시점의 문서 틀을 싣는다
    q.st = 'send'; q.ts = now(); q.prog = '';
    save(true); renderLog(); paintAll(); toBottom();
    submit(q);
  }
  function dropQ(t) {                                                      // 줄의 말 하나를 뺀다(서버에 간 적이 없어 ack 가 필요 없다)
    var i = S.turns.indexOf(t); if (i >= 0) S.turns.splice(i, 1);
    if (SY) SY.drop(t.id);
    if (X && t.speak && X.onDrop) { try { X.onDrop(t); } catch (e) {} }
  }
  /* O-1322 문서 작업: 올린 파일이 있거나 문서 작업을 이어 가는 중이면 이 턴은 op='work'(대화 기억 없이 문서 도구로 처리) */
  function applyWork(t) {
    if (ATTACH !== 'on' || t.kind || t.speak) return;
    if (t.files && t.files.length) { if (!t.files.every(function (f) { return isAudio(f.name); })) t.op = 'work'; return; }
    if (S.work && S.work.ctx && now() - (S.work.ts || 0) < workTtl()) { t.op = 'work'; t.wctx = S.work.ctx; delete t.rq; if (EASY === 'on') S.work.ts = now(); }
  }
  function opOf(t) { return t.kind === 'order' ? 'order' : (t.kind === 'gen' ? (t.resend ? 'gen_resend' : 'gen_go') : (t.kind === 'wres' ? 'work_resend' : (t.op === 'work' ? 'work' : 'chat'))); }
  function noteOf(t) {
    if (t.kind === 'order') return JSON.stringify({ text: t.q });
    if (t.kind === 'gen') return JSON.stringify(t.resend ? { id: t.oid } : { order: t.order });
    if (t.kind === 'wres') return JSON.stringify({ id: t.oid });
    if (t.op === 'work') {
      var wn = JSON.parse(workNote(t.q, t.wctx || null));                    // O-1353: 문서와 무관한 말은 PC 가 대화로 돌린다 → 그때 쓸 앞 대화를 함께 싣는다
      if (t.wctx && !(t.files && t.files.length)) wn.history = buildHistory(S.turns.slice(0, Math.max(0, S.turns.indexOf(t))), S.cutId).msgs;
      return JSON.stringify(wn);
    }
    var h = buildHistory(S.turns.slice(0, Math.max(0, S.turns.indexOf(t))), S.cutId).msgs;
    return JSON.stringify({ text: askText(t), history: h });
  }
  function uploadFor(t) {                                                  // O-1322: 붙인 문서를 서버 보관함에 올린다(케이 채팅 사진과 같은 방식)
    var files = PEND[t.id] || [], out = [];
    var alive = function () { var c = turnById(t.id); return !!c && c.st === 'send'; };   // O-1367: [취소]·실패 뒤에는 남은 파일·조각을 올리지 않는다
    var stop = function () { return Promise.reject(new Error('stopped')); };
    return files.reduce(function (p, f, i) {
      if (!isAudio(f.name) || f.blob.size <= REC_PART) return p.then(function () { return !alive() ? stop() : bridge().uploadJarvis(t.id, i, f.blob, f.name).then(function (m) { out.push(m); }); });
      var head = null, rest = [];
      var step = function (n) {
        if (n * REC_PART >= f.blob.size) { head.parts = rest; head.size = f.blob.size; out.push(head); return null; }
        if (!alive()) return stop();
        return bridge().uploadJarvis(t.id, i, f.blob.slice(n * REC_PART, (n + 1) * REC_PART), f.name, n).then(function (m) { if (!head) head = m; else rest.push(m.key); return step(n + 1); });
      };
      return p.then(function () { return step(0); });
    }, Promise.resolve()).then(function () { return out; });
  }
  function submit(t) {
    t.st = 'send'; if (SY) t.win = SY.win;
    if (FLY[t.id]) return;
    var nf = !!(t.files && t.files.length), stage = 'upload';
    if (nf && !PEND[t.id]) { t.st = 'err'; t.code = 'upload_lost'; save(true); paintTurn(t); paintAll(); return; }     // 앱이 다시 켜져 파일이 폰 메모리에 없다
    if (EASY === 'on' && nf && (S.work || S.ended)) {                      // 새 파일을 보내면 앞 파일 이어 하기는 여기서 끝(취소·실패해도 앞 파일로 가지 않게). 성공하면 succeedWork 가 새 것을 채운다
      var hadEnd = !!S.ended; skipWork(); S.work = null; S.ended = null; save(true); paintWork(); if (hadEnd) renderLog();
    }
    FLY[t.id] = 1;
    var land = function () { delete FLY[t.id]; };
    (nf ? uploadFor(t) : Promise.resolve([])).then(function (keys) {
      if (t.st !== 'send') return null;                            // 올리는 중에 [취소] 를 눌렀으면 보내지 않는다
      stage = 'send';
      return bridge().sendJarvis({ id: t.id, token: t.tok, op: opOf(t), conv: SY ? (t.conv = t.conv || S.conv) : '', dev: SY ? S.dev : '', model: t.model, speak: !!t.speak, note: noteOf(t), files: keys });
    }).then(function () {
      if (t.st !== 'send') { stopWork(t); if (stage === 'send') queueAck(t.id); return; }    // 보내는 사이에 취소: PC 를 멈추고 줄을 지운다
      t.st = 'wait'; t.sentAt = now(); t.live = now(); t.prog = ''; save(true); paintTurn(t); paintTop(); schedulePoll(300);
    }).then(land, function (e) { land(); throw e; }).catch(function (e) {
      if (t.st !== 'send') return;
      t.st = 'err'; t.code = (e && e.badpass) ? 'bad_sender' : ((e && e.notready) ? 'notready' : ((nf && stage === 'upload') ? 'upload_fail' : 'offline')); save(true); paintTurn(t); paintAll();
      if (QUEUE === 'on' && queued().length) { S.qhold = S.qhold || 'err'; save(true); paintQ(); paintTop(); }     // 줄에서 보내다 끊겨도 뒤에 선 말이 조용히 기다리지 않게 멈추고 물어본다
    });
  }
  /* 문서 작업은 PC 도 멈춘다(응답기 op='cancel' · work 줄만). 옛 응답기·다른 일에는 아무 일도 없다 */
  function stopWork(t) {
    if (EASY !== 'on' || t.op !== 'work' || !bridge()) return;
    try { bridge().sendJarvis({ id: uuid(), token: uuid(), op: 'cancel', targetId: t.id, note: '' }).catch(function () {}); } catch (e) {}
  }
  function fail(t, code, extra) {
    if (t.st === 'err' || t.st === 'done') return;
    if (MODEL_PICK !== 'on' && code === 'ram_low' && extra && extra.wanted === '35b' && !t.kind && !(t.files && t.files.length) && !t.autoFast) {   // O-1429: 깊게가 안 켜지면 묻지 않고 조용히 빠름으로 다시 보낸다
      resend(t, { model: '12b', autoFast: 1 }); return;      // 새 턴에 표시를 넘겨 같은 질문은 한 번만 자동 재전송
    }
    if (code === 'making' && t.fromHeld != null && GEN === 'on') {          // 보류했던 글이 아직 「만드는 중」에 걸림 → 글을 되살려 잠시 뒤 다시
      var i0 = S.turns.indexOf(t); if (i0 >= 0) S.turns.splice(i0, 1); if (SY) SY.removed(t);
      queueAck(t.id); S.held = t.q; save(true); renderLog(); paintAll();
      if (t.fromHeld >= 8) { S.held = null; el.input.value = t.q; grow(); paintFoot(); save(true); toast('아직 만드는 중이라 글을 입력칸에 돌려놓았어요. 끝나면 보내 주세요.'); }
      else sendHeld(t.fromHeld + 1, 3500);
      return;
    }
    if (code === 'making' && t.side && GEN === 'on') {                     // O-1367: 만드는 중에 바로 답할 수 없는 말
      queueAck(t.id); var si = S.turns.indexOf(t); if (si >= 0) S.turns.splice(si, 1); if (SY) SY.removed(t);
      if (X && t.speak && X.onDrop) { try { X.onDrop(t); } catch (e) {} }
      if (localGen() && !S.held) { S.held = t.q; toast('만드는 중이라 끝나면 보낼게요.'); }     // 이 창의 주문이 끝나면 저절로 보낸다
      else {                                                               // 다른 기기·창이 만드는 중이거나 맡아 둔 글이 이미 있음 → 저절로 보낼 길이 없으니 입력칸에 돌려놓는다
        el.input.value = el.input.value ? t.q + '\n' + el.input.value : t.q; grow();
        toast('지금 만드는 중이라 바로 답할 수 없어요. 글을 입력칸에 돌려놓았어요. 끝나면 보내 주세요.', 4000);
      }
      save(true); renderLog(); paintAll(); paintFoot(); return;
    }
    if (code === 'cancel') stopWork(t);
    t.st = 'err'; t.code = code; extra = extra || {};
    if (extra.text) { t.a = extra.text; t._shown = null; }
    t.wanted = extra.wanted || null; t.msg = extra.msg || '';
    save(true); paintTurn(t); paintAll();
    if (X && t.speak) { try { X.onFail(t); } catch (e) {} }
    if (PCV) { try { PCV.onFail(t.id); } catch (e) {} }
    if (code !== 'gone' && code !== 'offline' && code !== 'notready') queueAck(t.id);
    if (SY) SY.dirty();
    if (t.kind === 'gen') sendHeld();
    if (QUEUE === 'on' && queued().length) {
      if (code === 'cancel' || code === 'gen_canceled') pumpQueue();          // 내가 멈춘 것은 줄을 계속 보낸다
      else { S.qhold = S.qhold || 'err'; save(true); paintQ(); paintTop(); }  // 줄줄이 실패하지 않게 멈추고 물어본다
    }
  }
  function succeedWork(t, r) {                                              // O-1322: 고친 파일 받기 칩 · 이어서 작업할 문서 틀
    var sj = r.sj || {}, a = (sj.attachments || []).filter(function (x) { return x && x.url; });
    if (a.length) { t.atts = a.slice(0, 3).map(function (x) { return { name: x.name, url: x.url, size: x.size || 0 }; }); t.attsAt = now(); keepOuts(t); }
    var wc = workCtxFrom(sj.work);
    var nm = workName(t.files) || (S.work && S.work.name) || '';
    if (wc) S.work = { ctx: wc, ts: now(), name: nm };
    else if (t.files && t.files.length) S.work = { ctx: { candidates: [], last_file: null }, ts: now(), name: nm };
    S.ended = null;
    delete PEND[t.id]; paintWork();
  }
  /* O-1353 다른 기기에서 하던 문서 작업을 여기서도 이어 말할 수 있게(작업 번호는 컴퓨터가 갖고 있다) */
  /* [그만]·시간 지남·새 파일로 끝낸 문서 작업은 다른 기기 결과를 보고 되살리지 않는다 */
  function skipWork() {
    if (!SY) return;
    var ids = S.workSkip || [];
    S.turns.forEach(function (t) { if (t.op === 'work' && ids.indexOf(t.id) < 0) ids.push(t.id); });
    S.workSkip = ids.slice(-60); S.workEndAt = now();
  }
  function adoptWork() {
    if (ATTACH !== 'on') return;
    var t = S.turns[S.turns.length - 1];
    if (!t || !t.remote || (S.workSkip && S.workSkip.indexOf(t.id) >= 0) || t.st !== 'done' || t.op !== 'work' || now() - (t.ts || 0) > workTtl() || (S.work && (S.work.ts || 0) >= t.ts)) return;
    S.work = { ctx: workCtxFrom(t.work) || { candidates: [], last_file: null }, ts: t.ts, name: (t.atts && t.atts[0] && t.atts[0].name) || '' };
    S.ended = null; save(true); paintWork();
  }
  function succeed(t, r) {
    if (t.op === 'work') succeedWork(t, r);
    if (t.kind === 'wres') { var ra = ((r.sj || {}).attachments || []).filter(function (x) { return x && x.url; }); if (ra.length) { t.atts = ra.slice(0, 3).map(function (x) { return { name: x.name, url: x.url, size: x.size || 0 }; }); t.attsAt = now(); keepOuts(t); } }
    t.st = 'done'; t.code = null; t.model = r.model || t.model; t.trunc = !!r.trunc; t.prog = '';
    t.a = r.text; if (t._shown == null) t._shown = (t.a || '').length;
    if (r.dropped > 0) {                       // 앞부분 몇 줄을 자비스가 기억하지 못했다 → 그 앞을 막대·「기억하지 못해요」 줄로
      var idx = r.dropped, cid = (t.hist && t.hist[idx]) || t.id;
      var cur = S.cutId ? S.turns.indexOf(turnById(S.cutId)) : -1;
      if (S.turns.indexOf(turnById(cid)) > cur) S.cutId = cid;
    }
    var cutBefore = el.log.querySelector('.jv-cut');
    save(true); startReveal(); paintTurn(t); paintAll();
    if (r.dropped > 0 && !cutBefore || (cutBefore && cutBefore.nextSibling && cutBefore.nextSibling.getAttribute('data-t') !== S.cutId + '-q')) renderLog();
    if (X && t.speak) { try { X.onTurn(t, r, true); } catch (e) {} }
    if (PCV && !t.remote && !t.kind) { try { PCV.onDone(t.id, t.a); } catch (e) {} }
    queueAck(t.id);
    S.qhold = ''; pumpQueue();
  }

  function succeedGen(t, r) {
    var sj = r.sj || {}, a = (sj.attachments || []).filter(function (x) { return x && x.url; });
    if (!a.length) { fail(t, 'gen_upload_failed', { msg: '결과를 받지 못했어요. 「지난 결과」에서 다시 받아 보세요.' }); return; }
    t.st = 'done'; t.code = null; t.prog = ''; t.atts = a.map(function (x) { return { name: x.name, url: x.url, kind: x.kind || 'document', size: x.size || 0 }; });
    t.genInfo = sj.gen || {}; t.genKeepH = Number(sj.keep_h) || 24; t.attsAt = now(); t.saved = {}; keepOuts(t);
    var id = t.genInfo.id || t.oid;
    if (id && !S.genHist.some(function (h) { return h.id === id; })) { S.genHist.unshift({ id: id, ts: now(), kind: t.genInfo.kind || 'video', label: t.genInfo.recipe_label || '' }); S.genHist = S.genHist.slice(0, 30); }
    save(true); paintTurn(t); paintAll(); toBottom(); sendHeld(); pumpQueue();
  }
  /* 보류한 글 보내기. 주문을 취소해도 PC 가 ComfyUI 를 끌 때까지 수 초~수십 초 「만드는 중」이 남는다 →
   * 상태 조회에서 풀린 것을 본 뒤에 보내고, 그래도 PC 가 making 으로 거절하면 글을 되살려 3.5초 뒤 다시(최대 8번, 그 뒤엔 입력칸에 돌려놓고 안내). */
  function sendHeld(tries, delay) {
    tries = tries || 0;
    if (!S.held) return;
    setTimeout(function () {
      var h = S.held; if (!h) return;
      if (activeTurn()) { sendHeld(tries, 1000); return; }
      if (GEN === 'on' && ST.link && ST.link.state === 'making') {
        if (tries >= 8) { S.held = null; save(true); el.input.value = h; grow(); paintFoot(); toast('아직 만드는 중이라 글을 입력칸에 돌려놓았어요. 끝나면 보내 주세요.'); return; }
        wakeStatus(true); sendHeld(tries + 1, 3500); return;
      }
      S.held = null; save(true);
      if (!send(h, { fromHeld: tries })) { if (!S.held) { S.held = h; save(true); } sendHeld(tries + 1, 3500); }
    }, delay == null ? 900 : delay);
  }
  function applyRes(t, res) {
    if (t.st !== 'wait') return;
    t.net = false;
    var r = parseRes(res);
    if (!r) {
      t.miss = (t.miss || 0) + 1;
      if (t.miss >= (t.seen ? 3 : 4)) fail(t, 'gone');
      return;
    }
    t.miss = 0; t.seen = true;
    if (r.status === 'pending') {
      var age = now() - (t.sentAt || t.ts);
      var down = age > 6000;
      if (down !== (t.link === 'down')) { t.link = down ? 'down' : ''; paintTurn(t); paintTop(); }
      if (age > 320000) fail(t, 'timeout');
      return;
    }
    if (t.link) { t.link = ''; }
    var sig = r.status + '|' + r.n + '|' + r.prog + '|' + (r.text || '').length + '|' + (r.sj && r.sj.vparts || 0);
    if (sig !== t._sig) { t._sig = sig; t.live = now(); }
    if (r.prog) t.prog = r.prog;
    if (t.kind === 'gen') { t.gen = r.sj && r.sj.gen || t.gen; }
    if (r.status === 'done' || r.status === 'rejected') {
      if (r.code) { fail(t, r.code, { text: r.text, wanted: r.modelWanted, msg: r.msg }); return; }
      if (t.kind === 'gen') { succeedGen(t, r); return; }
      if (!r.text.trim()) { fail(t, 'empty'); return; }
      if (t.kind === 'order') { t.card = r.sj.card; t.order = r.sj.order; if (!t.card || !t.order) { fail(t, 'gen_order_unreadable', { msg: '주문서를 읽지 못했어요. 다르게 말해 주세요.' }); return; } }
      succeed(t, r);
      return;
    }
    // 처리 중 — 글자가 늘면 보여 준다
    if (r.text && r.text !== t.a) {
      t.a = r.text; if (t._shown == null) t._shown = 0; startReveal(); save();
    }
    if (X && t.speak) { try { X.onTurn(t, r, false); } catch (e) {} }
    if (now() - (t.live || t.sentAt || t.ts) > (t.op === 'work' ? 600000 : 120000)) { fail(t, 'stalled', { text: t.a }); return; }
    paintTurn(t, true); paintTop();
  }

  function schedulePoll(ms) {
    if (pollT) clearTimeout(pollT);
    pollT = setTimeout(pollTick, ms == null ? (isOpen() && !document.hidden ? 1000 : 3000) : ms);
  }
  function pollTick() {
    pollT = 0;
    var t = null, i;
    for (i = S.turns.length - 1; i >= 0; i--) if (S.turns[i].st === 'wait' && !S.turns[i].remote && !foreign(S.turns[i])) { t = S.turns[i]; break; }
    if (!t) return;
    var tid = t.id;
    bridge().poll(t.id, t.tok).then(function (res) { applyRes(t, res); }, function () {
      if (t.st === 'wait') { if (!t.net) { t.net = true; paintTurn(t, true); } }
    }).then(function () { if (turnById(tid) && turnById(tid).st === 'wait') schedulePoll(); else if (activeTurn()) schedulePoll(); });
  }

  /* ---- 받았다는 신호(ack) — 서버 줄을 지운다 ---- */
  function queueAck(id) { if (S.acks.indexOf(id) < 0) S.acks.push(id); save(true); flushAcks(); }
  var ackBusy = false;
  function flushAcks() {
    if (ackBusy || !S.acks.length || !bridge() || !(ctx && ctx.getPass && ctx.getPass())) return;
    var id = S.acks[0]; ackBusy = true;
    bridge().sendJarvis({ id: uuid(), token: uuid(), op: 'ack', targetId: id, note: '' }).then(function () {
      S.acks = S.acks.filter(function (x) { return x !== id; }); save(true); ackBusy = false; if (S.acks.length) flushAcks();
    }).catch(function () { ackBusy = false; });
  }

  /* ---- 자비스 상태 보기(status) ---- */
  function statusTick() {
    statusT = 0;
    if (!isOpen() || document.hidden) return;
    if (!(ctx && ctx.getPass && ctx.getPass()) || !bridge() || !bridge().sendJarvis) return;
    if (ST.busy) return;
    ST.busy = true;
    var id = uuid(), tok = uuid(), t0 = now();
    function done(link, err) {
      ST.busy = false;
      if (link) { ST.link = link; ST.err = false; ST.at = now(); } else if (err) { ST.err = true; }
      paintTop(); armStatus(err ? 60000 : 150000);
    }
    function look() {
      if (!isOpen()) { ST.busy = false; return; }
      bridge().poll(id, tok).then(function (res) {
        var r = parseRes(res);
        if (r && r.status === 'done') {
          if (r.code && !r.state) return done(null, true);
          if (X) { try { X.onStatus(r.sj && r.sj.voice); } catch (e) {} }
          var lk = { state: r.state, model: r.model || (r.sj && r.sj.model) || null, label: r.label, window: r.window };
          lk.can_off = !!(r.sj && r.sj.can_off);
          lk.feat = (r.sj && Array.isArray(r.sj.feat)) ? r.sj.feat : [];
          REC = lk.feat.indexOf('rec') >= 0; paintAccept();
          var hadResend = feat('resend');
          if (!hadResend && lk.feat.indexOf('resend') >= 0) setTimeout(function () { if (isOpen()) renderLog(); }, 0);
          setTimeout(prewake, 0);
          if (SY && r.sj && r.sj.hist) SY.onHead(r.sj.hist);
          if (GEN === 'on' && r.sj) { lk.gen = r.sj.gen || null; lk.paused = !!r.sj.paused; lk.eta_min = r.sj.eta_min || null; }
          return done(lk);
        }
        if (now() - t0 > 12000 && !ST.err) { ST.err = true; paintTop(); }      // 6초쯤 지나도 안 집으면 「연결이 멈춰 있어요」
        if (now() - t0 > 150000) return done(null, true);
        setTimeout(look, 1000);
      }, function () { if (now() - t0 > 20000) return done(null, true); setTimeout(look, 2000); });
    }
    bridge().sendJarvis({ id: id, token: tok, op: 'status', model: S.model, watch: true, note: '' }).then(look).catch(function () { done(null, true); });
  }
  /* O-1353 3단계: 방에 들어왔는데 자비스가 쉬고 있으면 미리 켠다(10분에 한 번). 그림·영상 작업 중이면 PC 가 알아서 건너뛴다 */
  function prewake() {
    if (PREWAKE !== 'on' || !feat('prewake') || !isOpen() || document.hidden) return;
    if (!ST.link || ST.link.state !== 'sleeping' || activeTurn() || now() - lastPre < 600000) return;
    lastPre = now();
    try { bridge().sendJarvis({ id: uuid(), token: uuid(), op: 'wake', model: S.model === '35b' ? '35b' : '12b', note: 'pre' }).then(function () { setTimeout(function () { if (isOpen()) wakeStatus(true); }, 4000); }).catch(function () {}); } catch (e) {}
  }
  function armStatus(ms) { if (statusT) clearTimeout(statusT); statusT = setTimeout(statusTick, ms == null ? 150000 : ms); }
  function wakeStatus(immediate) { if (statusT) clearTimeout(statusT); statusT = setTimeout(statusTick, immediate ? 0 : 150000); }

  /* =====================================================================
   * 5. 단추
   * ===================================================================*/
  function grow() {
    if (!el.input) return;
    el.input.style.height = 'auto'; el.input.style.height = Math.min(120, el.input.scrollHeight) + 'px';
    paintTasks();
  }
  function resend(t, o) {
    o = o || {};
    if (t.quick) o.quick = true;
    if (t.rq) o.rq = t.rq;
    var q = t.q;
    var old = t.id;
    var hadFiles = !!(t.files && t.files.length), pend = PEND[t.id];
    delete PEND[t.id];
    var i = S.turns.indexOf(t); if (i >= 0) S.turns.splice(i, 1);
    if (SY) SY.removed(t);
    if (hadFiles) {                                           // O-1322: 문서가 붙은 말은 문서와 함께 다시 보낸다(폰 메모리에 없으면 글만 되돌려 놓고 다시 고르게)
      if (!pend) {
        if (t.seen || t.sentAt) queueAck(old);
        save(true); renderLog(); paintAll(); el.input.value = (q === DEFAULT_WORK_TEXT ? '' : q); grow();
        toast('올린 파일이 폰에 남아 있지 않아요. 문서를 다시 골라 주세요.', 4000); return;
      }
      ATT = pend; o.useAtt = true; paintChips();
    }
    if (S.cutId === old) S.cutId = null;
    if (t.seen || t.sentAt) queueAck(old);
    save(true); renderLog(); paintAll();
    if (!activeTurn() && !queued().length) o.direct = true;    // 지금 보낼 수 있고 줄에 기다리는 말도 없으면 바로(고치려는 그 말이니까). 답하는 중이거나 줄이 있으면 줄 뒤에 선다(순서를 지킨다)
    send(q, o);
  }
  function goOrder(o) {
    if (activeTurn()) { toast('앞 일이 끝나면 만들 수 있어요.'); return; }
    if (!(ctx && ctx.getPass && ctx.getPass())) { try { ctx.askPass('연동 암호를 넣어 주십시오.'); } catch (e) {} return; }
    o.went = true;
    var g = { id: uuid(), tok: uuid(), kind: 'gen', q: (o.card && o.card.recipe_label || '만들기') + ' 주문', a: '', ts: now(), model: S.model, st: 'send', prog: '', order: o.order, oid: o.order && o.order.id };
    S.turns.push(g); save(true); renderLog(); paintAll(); toBottom(); submit(g);
  }
  function retarget(t, i) {                                                                                       // O-1284: 서버가 미리 검사해 둔 주문서(같은 번호·같은 seed)로 바꿔 끼운다. 보낼 때 응답기가 다시 검사한다
    var c = t.card, x = c && c.alts && c.alts[i];
    if (!x || t.went || x.chosen || !x.order) return;
    c.alts.forEach(function (y, k) { y.chosen = (k === i); });
    t.order = x.order; c.target_label = x.label || c.target_label; if (x.eta_min) c.eta_min = x.eta_min; if (x.daily_left != null) c.daily_left = x.daily_left;
    c.target_note = x.ok ? '' : ((x.label || '') + '은(는) ' + (x.why || '지금 어려워요') + ' · 그래도 줄을 서서 기다려요');
    save(true); paintTurn(t, true);
  }
  function resendGen(item) {
    if (activeTurn()) { toast('앞 일이 끝나면 받을 수 있어요.'); return; }
    var g = { id: uuid(), tok: uuid(), kind: 'gen', resend: true, oid: item.id, q: '지난 결과 다시 받기', a: '', ts: now(), model: S.model, st: 'send', prog: '' };
    S.turns.push(g); save(true); renderLog(); paintAll(); toBottom(); submit(g);
  }
  function resendWork(t) {                                                   // O-1353: 만료된 고친 파일 다시 받기
    if (activeTurn()) { toast('앞 일이 끝나면 받을 수 있어요.'); return; }
    var oid = t.kind === 'wres' ? t.oid : t.id;
    var w = { id: uuid(), tok: uuid(), kind: 'wres', oid: oid, q: '지난 파일 다시 받기', a: '', ts: now(), model: S.model, st: 'send', prog: '' };
    S.turns.push(w); save(true); renderLog(); paintAll(); toBottom(); submit(w);
  }
  function saveGen(t, i) {
    var x = t.atts && t.atts[i]; if (!x) return;
    var byUrl = function () { try { if (ctx.download) ctx.download(x.url, x.name); else global.open(x.url, '_blank'); } catch (e) { global.open(x.url, '_blank'); } markSaved(t, i); };
    if (!files0()) { byUrl(); return; }
    files0().get(fkey(t, 'out', i)).then(function (rec) {              // O-1370: 보관본이 있으면 그것으로 저장(서버에서 지워진 뒤에도 된다)
      if (!rec) { byUrl(); return; }
      global.MediaView.config({ toast: toast, download: ctx.download, calm: calm });
      global.MediaView.save({ name: x.name, blob: rec.blob }).then(function (ok) { if (ok) markSaved(t, i); });
    });
  }
  function markSaved(t, i) {
    t.saved = t.saved || {}; t.saved[i] = true; save(true); paintTurn(t, true);
    if (t.atts.every(function (_, k) { return t.saved[k]; }) && !t.acked) { t.acked = true; queueAck(t.id); toast(SY && SY.state() === 'ok' ? '저장했어요. 다른 기기에서도 보관 기간 안에 받을 수 있어요.' : '저장했어요. 서버 사본은 지웠어요.', 3000); }
  }
  function onAct(act, id, idx, side) {
    var t = turnById(id);
    if (act === 'seen') { S.introSeen = true; save(true); var n = $('jvNote'); if (n) n.parentNode.removeChild(n); return; }
    if (act === 'wagain') { if (S.ended) { S.work = S.ended.work; S.work.ts = now(); S.ended = null; save(true); renderLog(); paintWork(); paintAll(); } return; }
    if (act === 'qgo') { queued().forEach(function (q) { q.ts = now(); }); S.qhold = ''; save(true); paintQ(); paintTop(); pumpQueue(); return; }
    if (act === 'qclear') { queued().forEach(dropQ); S.qhold = ''; save(true); renderLog(); paintAll(); return; }
    if (!t) return;
    if (act === 'say') { if (PCV) PCV.toggle(t.id, t.a); return; }
    if (act === 'view') { openMedia(t, side === 'me' ? 'me' : 'out', Number(idx) || 0); return; }
    if (act === 'share') { shareMedia(t, 'out', Number(idx) || 0); return; }
    if (act === 'menu') { msgSheet(t, side); return; }
    if (act === 'fold') { t._open = !t._open; paintTurn(t, true); return; }
    if (act === 'wres') { resendWork(t); return; }
    if (act === 'gagain') { var gi = t.genInfo || {}; resendGen({ id: gi.id, kind: gi.kind || 'video', label: gi.recipe_label || '' }); return; }
    if (act === 'qdel' || act === 'qedit') {
      if (t.st !== 'queue') return;
      dropQ(t); save(true);
      if (act === 'qedit') { if (t.rq) { RQ = t.rq; paintReply(); } el.input.value = el.input.value ? t.q + '\n' + el.input.value : t.q; grow(); try { el.input.focus(); } catch (e) {} }
      if (!queued().length) S.qhold = '';
      save(true); renderLog(); paintAll(); return;
    }
    if (act === 'copy') { var cx = String(t.a || '').replace(/\*\*(.+?)\*\*/g, '$1'); copyText(cx, function (ok) { toast(ok ? '복사했어요.' : '복사하지 못했어요. 글을 길게 눌러 고르세요.'); }); return; }
    if (act === 'dl') { var dx = t.atts && t.atts[Number(idx)]; if (dx) { try { if (ctx.download) ctx.download(dx.url, dx.name, EASY === 'on' ? { viewer: VIEW_EXT.test(String(dx.name || '')), mime: '', from: { screen: 'jarvis' } } : undefined); else global.open(dx.url, '_blank'); } catch (e) { global.open(dx.url, '_blank'); } } return; }
    if (act === 'go') { goOrder(t); return; }
    if (act === 'retarget') { retarget(t, Number(idx)); return; }
    if (act === 'mk') { if (activeTurn()) { toast('앞 일이 끝나면 만들 수 있어요.'); return; } S.mode = 'order'; save(true); send(t.q); return; }
    if (act === 'discard') { var di = S.turns.indexOf(t); if (di >= 0) S.turns.splice(di, 1); if (SY) SY.removed(t); queueAck(t.id); save(true); renderLog(); paintAll(); return; }
    if (act === 'gcancel') { bridge().sendJarvis({ id: uuid(), token: uuid(), op: 'gen_cancel', targetId: t.id, note: '' }).catch(function () {}); fail(t, 'gen_canceled', { msg: '주문을 취소했어요.' }); return; }
    if (act === 'save') { saveGen(t, Number(idx)); return; }
    if (act === 'cancel') { fail(t, 'cancel'); return; }
    if (act === 'retry') { delete t.remote; t.tok = t.tok || uuid(); t.code = null; t.st = 'send'; paintTurn(t); paintAll(); submit(t); return; }
    if (act === 'resend' || act === 'requery') { resend(t); return; }
    if (act === 'fast') { resend(t, { model: '12b' }); return; }
    if (act === 'edit') {
      var i = S.turns.indexOf(t); if (i >= 0) S.turns.splice(i, 1);
      if (SY) SY.removed(t);
      save(true); renderLog(); paintAll(); el.input.value = t.q; if (t.rq) { RQ = t.rq; paintReply(); } grow(); try { el.input.focus(); } catch (e) {}
      return;
    }
    if (act === 'pass') { try { ctx.askPass('연동 암호를 다시 넣어 주십시오.'); } catch (e) {} return; }
    if (act === 'more') {
      if (S.turns.slice(S.turns.indexOf(t) + 1).some(function (x) { return x.st === 'done' && x.a; })) { toast('최근 답변을 이어 쓸 수 있어요. 이전 답은 내용을 함께 적어 다시 요청해 주세요.'); return; }
      if (buildHistory(S.turns, S.cutId).ids.indexOf(t.id) < 0) { toast('이 답변을 이어 쓰기에는 대화가 너무 길어요. 필요한 부분을 함께 적어 다시 요청해 주세요.'); return; }
      if (send('이어서 계속 써 주세요.')) { t.trunc = false; save(true); paintTurn(t, true); }
      return;
    }
  }

  function newChat() {
    var a = activeTurn();
    if (a) { toast('답하는 중에는 지울 수 없어요.'); return; }
    var qn = queued().length;
    if (SY) {
      if (!S.turns.length) { toast('지금이 새 대화예요.'); return; }
      openSheet('<div class="jv-sh-t">새 대화를 시작할까요?</div><div class="jv-sh-d">지금 대화는 지우지 않아요. 메뉴의 「지난 대화」에서 다시 볼 수 있어요.' + (qn ? ' 기다리는 말 ' + qn + '개는 지워져요.' : '') + '</div>' +
        '<div class="jv-sh-a"><button type="button" class="jv-act main" data-sh="clear">새 대화 시작</button><button type="button" class="jv-act" data-sh="close">그대로 두기</button></div>'); return;
    }
    openSheet('<div class="jv-sh-t">새 대화를 시작할까요?</div><div class="jv-sh-d">지금까지의 자비스 대화가 이 폰에서 지워져요.' + (qn ? ' 기다리는 말 ' + qn + '개도 함께 지워져요.' : '') + ' 되돌릴 수 없어요.</div>' +
      '<div class="jv-sh-a"><button type="button" class="jv-act main" data-sh="clear">새 대화 시작</button><button type="button" class="jv-act" data-sh="close">그대로 두기</button></div>');
  }
  function hush() { if (PCV && PCV.stop) { try { PCV.stop(); } catch (e) {} } }   // 대화를 바꾸면 읽던 소리도 멈춘다
  function doClear() {
    hush(); if (RQ) { RQ = null; paintReply(); } closeSearch();
    if (!SY && files0()) files0().delTurns(S.turns.map(function (t) { return t.id; }));
    if (SY) { S.qhold = ''; ATT.forEach(dropThumb); ATT = []; PEND = {}; SY.newConv(); paintChips(); paintWork(); toBottom(); toast('새 대화를 시작했어요.'); return; }
    S.turns = []; S.cutId = null; S.qhold = ''; S.acks = S.acks.slice(0, 50); S.work = null; S.ended = null; ATT.forEach(dropThumb); ATT = []; PEND = {}; save(true);
    paintChips(); paintWork();
    renderLog(); paintAll(); toBottom(); toast('새 대화를 시작했어요.');
  }

  /* ---- 작은 시트(상대 고르기·메뉴·확인) ---- */
  function openSheet(inner) {
    closeSheet();
    var d = document.createElement('div'); d.className = 'jv-sheet'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true');
    d.innerHTML = '<div class="jv-sh-bg" data-sh="close"></div><div class="jv-sh-box">' + inner + '</div>';
    d.addEventListener('click', onSheetClick);
    document.body.appendChild(d); sheetEl = d;
    var f = d.querySelector('button'); if (f) try { f.focus(); } catch (e) {}
  }
  function closeSheet() { var had = !!sheetEl; if (sheetEl && sheetEl.parentNode) sheetEl.parentNode.removeChild(sheetEl); sheetEl = null; if (had && X && X.onSheetClosed) { try { X.onSheetClosed(); } catch (e) {} } }
  function onSheetClick(ev) {
    var b = ev.target.closest ? ev.target.closest('[data-sh]') : null; if (!b) return;
    var a = b.getAttribute('data-sh');
    if (a.indexOf('v:') === 0 && X && X.onSheet) { try { X.onSheet(a); } catch (e) {} return; }       // O-1282 목소리 고르는 창
    closeSheet();
    if (a.indexOf('m:') === 0) { msgAct(a); return; }
    if (a === 'find') { openSearch(); return; }
    if (a === 'llmoff') { llmOff(); return; }
    if (a === 'past') { pastSheet(); return; }
    if (a && a.indexOf('re:') === 0) { var hid = a.slice(3), it = null; S.genHist.forEach(function (x) { if (x.id === hid) it = x; }); if (it) resendGen(it); return; }
    if (a === 'jarvis') { if (!isOpen()) open(); }
    else if (a === 'k') { if (isOpen()) ctx.openChat(); }
    else if (a === 'clear') doClear();
    else if (a === 'note') { S.introSeen = false; save(true); renderLog(); toBottom(); try { if (global.JarvisMascot) global.JarvisMascot.shot('note'); } catch (e) {} }
    else if (a === 'mascot') { var Mc = global.JarvisMascot; if (Mc) { var lb = Mc.cycle(); toast('자비스 캐릭터: ' + lb, 2200); paintTop(); } }
    else if (a === 'newchat') newChat();
    else if (a === 'convs') convSheet();
    else if (a.indexOf('conv:') === 0) { if (activeTurn() || queued().length) toast('답이 끝나면 다른 대화를 열 수 있어요.'); else if (SY && SY.open(a.slice(5))) { hush(); toBottom(); } }
    else if (a.indexOf('cdel:') === 0) delSheet(a.slice(5));
    else if (a.indexOf('cdelok:') === 0) {
      var old = S.arch && S.arch[a.slice(7)];
      if (old && files0()) files0().delTurns(old.turns.map(function (t) { return t.id; }));
      if (SY) SY.remove(a.slice(7)); convSheet();
    }
  }
  /* O-1353 지난 대화 */
  function convSheet() {
    if (!SY) return;
    var list = SY.list(), h = '<div class="jv-sh-t">지난 대화</div><div class="jv-sh-d">' + esc(SY.state() === 'ok' || SY.state() === 'unknown' ? '1호관 컴퓨터에 보관해 폰과 컴퓨터에서 같이 봐요.' : '1호관 컴퓨터에 닿지 않아, 이 기기가 받아 둔 것만 보여요.') + '</div><div class="jv-sh-a col jv-convs">';
    if (!list.length) h += '<div class="jv-sh-d">아직 지난 대화가 없어요.</div>';
    list.slice(0, 30).forEach(function (c) { h += '<div class="jv-conv"><button type="button" class="jv-act" data-sh="conv:' + esc(c.id) + '"><b>' + esc(c.title || '(제목 없음)') + '</b><span>' + esc((c.ts ? dayLabel(c.ts) + ' ' + hhmm(c.ts) + ' · ' : '') + c.n + '개') + '</span></button><button type="button" class="jv-act del" data-sh="cdel:' + esc(c.id) + '" aria-label="이 대화 지우기">지우기</button></div>'; });
    openSheet(h + '<button type="button" class="jv-act" data-sh="close">닫기</button></div>');
  }
  function delSheet(id) {
    openSheet('<div class="jv-sh-t">이 대화를 지울까요?</div><div class="jv-sh-d">폰과 컴퓨터의 「지난 대화」에서 없어져요.</div><div class="jv-sh-a"><button type="button" class="jv-act main" data-sh="cdelok:' + esc(id) + '">지우기</button><button type="button" class="jv-act" data-sh="convs">그대로 두기</button></div>');
  }
  function switchSheet(fromJarvis) {
    var k = '<button type="button" class="jv-who' + (fromJarvis ? '' : ' cur') + '" data-sh="k"><b>케이</b><span>소장 · 일정·문서·사무소 일을 맡아요</span>' + (fromJarvis ? '' : '<em>지금</em>') + '</button>';
    var j = '<button type="button" class="jv-who jv' + (fromJarvis ? ' cur' : '') + '" data-sh="jarvis"><b>자비스</b><span>이 컴퓨터의 AI · 클로드를 거치지 않아요 · 걸러 주지 않는 AI라서 답은 직접 확인해 주세요</span>' + (fromJarvis ? '<em>지금</em>' : '') + '</button>';
    openSheet('<div class="jv-sh-t">누구와 이야기할까요?</div>' + k + j);
  }
  function pastSheet() {
    var list = S.genHist.filter(function (x) { return now() - x.ts < 30 * 86400000; });
    var h = '<div class="jv-sh-t">지난 결과</div><div class="jv-sh-d">컴퓨터에 30일 동안 남아 있어요. 누르면 다시 보내 드려요.</div><div class="jv-sh-a col">';
    if (!list.length) h += '<div class="jv-sh-d">아직 만든 것이 없어요.</div>';
    list.slice(0, 10).forEach(function (x) { h += '<button type="button" class="jv-act" data-sh="re:' + esc(x.id) + '">' + esc(dayLabel(x.ts) + ' ' + hhmm(x.ts) + ' · ' + (x.kind === 'image' ? '그림' : '영상') + (x.label ? ' · ' + x.label : '')) + '</button>'; });
    openSheet(h + '<button type="button" class="jv-act" data-sh="close">닫기</button></div>');
  }
  function menuSheet() {
    openSheet('<div class="jv-sh-t">자비스</div><div class="jv-sh-a col">' + (BASICS === 'on' ? '<button type="button" class="jv-act" data-sh="find">대화에서 찾기</button>' : '') + (SY ? '<button type="button" class="jv-act" data-sh="convs">지난 대화</button>' : '') + (canOff() ? '<button type="button" class="jv-act" data-sh="llmoff">자비스 끄기 (컴퓨터 메모리 비우기)</button>' : '') + (GEN === 'on' ? '<button type="button" class="jv-act" data-sh="past">지난 결과 다시 받기</button>' : '') + '<button type="button" class="jv-act" data-sh="note">안내 다시 보기</button>' + (global.JarvisMascot && global.JarvisMascot.available() ? '<button type="button" class="jv-act" data-sh="mascot">' + esc(global.JarvisMascot.label()) + ' (누르면 바뀜)</button>' : '') + '<button type="button" class="jv-act" data-sh="newchat">새 대화 시작…</button><button type="button" class="jv-act" data-sh="close">닫기</button></div>');
  }

  /* =====================================================================
   * 6. 열기·돌아오기
   * ===================================================================*/
  function open() {
    if (!inited) return;
    tipDone();                                  // 자비스 방에 한 번 들어가 봤으면 케이 방의 안내 줄은 다시 안 뜬다
    ctx.openScreen();
    if (FIT === 'on') { try { global.RoomFit.reveal(root); } catch (e) {} }
    renderLog(); paintAll();
    try { if (global.JarvisMascot) global.JarvisMascot.onOpen(S.turns.length); } catch (e) {}       // O-1422
    setTimeout(toBottom, 30);
    wakeStatus(true);
    resume();
    if (SY) SY.sync();
    if (PCV) PCV.onOpen();
    if (EASY === 'on') { paintWork(); if (global.matchMedia && global.matchMedia('(pointer: fine)').matches && !el.input.readOnly) setTimeout(function () { if (isOpen() && !sheetEl) { try { el.input.focus({ preventScroll: true }); } catch (e) {} } }, 60); }     // 컴퓨터(웹)는 바로 쓸 수 있게
    flushAcks();
    pumpQueue();
  }

  function resume() {
    var changed = false;
    S.turns.forEach(function (t) {
      if (t.remote || foreign(t)) return;
      if (t.st === 'send') {                                   // 보내던 중에 앱이 닫혔다 — 서버가 받았는지 모른다
        if (now() - t.ts < 300000) { submit(t); }
        else { t.st = 'err'; t.code = 'offline'; changed = true; }
      } else if (t.st === 'wait') { t.net = false; t.live = now(); t._shown = null; }
    });
    if (changed) { save(true); renderLog(); paintAll(); }
    if (activeTurn()) schedulePoll(0);
  }
  /* 케이 방 첫 화면의 안내 줄(한 번만): 이름을 누르면 자비스와도 이야기할 수 있다는 것. 새 단추·메뉴 항목은 더하지 않는다.
   * 닫기(×)를 누르거나 자비스 방에 한 번 들어가면 다시 안 뜬다. 스위치 off 면 init 이 호출되지 않아 아예 없다 */
  var tipEl = null;
  function tipDone() {
    if (!S.tipSeen) { S.tipSeen = true; save(true); }
    if (tipEl && tipEl.parentNode) tipEl.parentNode.removeChild(tipEl);
    tipEl = null;
  }
  function tipShow() {
    if (S.tipSeen || tipEl) return;
    var cv = $('chatView'), sb = cv && cv.querySelector('.subbar');
    if (!sb) return;
    tipEl = document.createElement('div');
    tipEl.id = 'jvTip'; tipEl.className = 'jv-tip'; tipEl.setAttribute('role', 'note');
    tipEl.innerHTML = '<span class="jv-tip-tx">위의 이름을 누르면 자비스와도 이야기할 수 있어요</span><button type="button" class="jv-tip-x" aria-label="안내 닫기">×</button>';
    tipEl.querySelector('button').addEventListener('click', function (ev) { ev.stopPropagation(); tipDone(); });
    sb.parentNode.insertBefore(tipEl, sb.nextSibling);
  }
  function tipWatch(cv) {
    var chk = function () { if (cv.style.display !== 'none' && !S.tipSeen) tipShow(); };
    try { new MutationObserver(chk).observe(cv, { attributes: true, attributeFilter: ['style', 'class'] }); } catch (e) {}
    chk();
  }

  function back() {
    if (sheetEl) { closeSheet(); return true; }
    if (!isOpen()) return false;
    if (ROOM_SWITCH === 'off') return false;      // O-1291: 홈에 입구가 있는 판 — 뒤로 = 홈(app.js 가 홈을 연다)
    ctx.openChat();           // 자비스 방의 뒤로 = 케이 채팅(상대를 바꾼 쪽으로)
    return true;
  }

  function init(c) {
    if (inited) return true;
    ctx = c || {}; root = $('jarvisView'); if (!root) return false;
    el = { log: $('jvLog'), input: $('jvInput'), send: $('jvSend'), dot: $('jvDot'), stx: $('jvStatusTx'), seg: $('jvSeg'), hint: $('jvHint'),
           bar: $('jvBar'), longmsg: $('jvLong'), newBtn: $('jvNew'), nameBtn: $('jvNameBtn'), menuBtn: $('jvMenuBtn') };
    for (var k in el) if (!el[k]) return false;
    if (MODEL_PICK !== 'on') { root.classList.add('jv-nopick'); el.seg.hidden = true; }      // O-1429: 빠름/깊게 단추 숨김(자리도 없앤다)
    GEN = (c && c.gen === 'on') ? 'on' : 'off';
    QUEUE = (c && c.queue === 'on') ? 'on' : 'off';
    FIX = (c && c.fix === 'on') ? 'on' : 'off';
    ROOM_SWITCH = (c && c.roomSwitch === 'off') ? 'off' : 'on';
    try { if (global.JarvisFix && JarvisFix.setOn) JarvisFix.setOn(FIX === 'on'); } catch (e) {}
    load();
    if (GEN !== 'on') { S.held = null; S.mode = ''; }
    if (QUEUE !== 'on' && queued().length) {                // 스위치가 꺼졌는데 줄에 말이 남아 있으면 입력칸에 돌려놓는다
      var back0 = queued().map(function (t) { return t.q; }).join('\n');
      S.turns = S.turns.filter(function (t) { return t.st !== 'queue'; }); S.qhold = '';
      setTimeout(function () { if (el.input && !el.input.value) { el.input.value = back0; grow(); } }, 0);
    }
    inited = true;
    try { if (global.JarvisMascot) global.JarvisMascot.init({ on: (c && c.mascot === 'on') ? 'on' : 'off' }); } catch (e) {}       // O-1422 v11.06 스위치 JARVIS_MASCOT
    if (ROOM_SWITCH === 'off') root.setAttribute('data-noswitch', '1');
    var qEl = document.createElement('div'); qEl.id = 'jvQ'; qEl.className = 'jv-qstrip'; qEl.hidden = true; qEl.setAttribute('role', 'status');
    if (el.log && el.log.parentNode) el.log.parentNode.insertBefore(qEl, el.log.nextSibling);
    el.q = qEl;
    ATTACH = (c && c.attach === 'on') ? 'on' : 'off';
    UPFMT = (ATTACH === 'on' && c && c.upfmt === 'on') ? 'on' : 'off';                 // O-1331 올리기 형식 확대(스위치 JARVIS_UPFMT)
    UX = (c && c.ux === 'on') ? 'on' : 'off';
    if (UX === 'on' && !initUx()) UX = 'off';
    RESEND = (c && c.resend === 'on') ? 'on' : 'off';
    SHARE = (c && c.share === 'on') ? 'on' : 'off';
    PREWAKE = (c && c.prewake === 'on') ? 'on' : 'off';
    FIT = (c && c.fit === 'on' && global.RoomFit && global.RoomFit.isActive && global.RoomFit.isActive()) ? 'on' : 'off';
    EASY = (c && c.easy === 'on' && UX === 'on') ? 'on' : 'off';
    if (ATTACH !== 'on') S.work = null;
    if (EASY !== 'on') S.ended = null;
    if (ATTACH === 'on') {                                                  // O-1322 문서 올리기 — [＋] 단추·고른 문서 칩·문서 작업 중 띠(스위치 off 면 아무것도 만들지 않는다)
      var bi2 = root.querySelector('.jv-bar-in'), ft = root.querySelector('.jv-foot');
      if (bi2 && ft) {
        var ab = document.createElement('button'); ab.type = 'button'; ab.id = 'jvAttach'; ab.className = 'iconbtn chatattach jv-attach';
        ab.setAttribute('aria-label', UPFMT === 'on' ? '사진·문서 붙이기' : '문서 붙이기');
        ab.title = UPFMT === 'on' ? '사진·문서 붙이기 (그림·워드·엑셀·PPT·한글·PDF·글 파일·zip, 5개까지, 파일마다 40MB)' : '문서 붙이기 (워드·엑셀·PPT·한글·PDF, 3개·40MB까지)';
        ab.innerHTML = '<svg><use href="#i-plus"/></svg>';
        var fi = document.createElement('input'); fi.type = 'file'; fi.id = 'jvFile'; fi.multiple = true; fi.style.display = 'none';
        bi2.insertBefore(ab, bi2.firstChild); bi2.insertBefore(fi, bi2.firstChild);
        var wk = document.createElement('div'); wk.id = 'jvWork'; wk.className = 'jv-workbar'; wk.hidden = true; wk.setAttribute('role', 'status');
        var cp = document.createElement('div'); cp.id = 'jvChips'; cp.className = 'jv-chips'; cp.hidden = true;
        ft.parentNode.insertBefore(wk, ft); ft.parentNode.insertBefore(cp, ft);
        el.chips = cp; el.work = wk; el.attach = ab; el.file = fi;
        ab.addEventListener('click', function () { try { fi.click(); } catch (e) {} });
        if (UPFMT === 'on') {                                                // O-1331: 컴퓨터(웹)판 파일 고르기 창·끌어다 놓기·붙여넣기(Ctrl+V), 폰 카메라 단추
          var fine = false; try { fine = !!(global.matchMedia && global.matchMedia('(pointer: fine)').matches); } catch (e) {}
          if (fine) { fineFile = fi; paintAccept(); }     // 컴퓨터는 고르기 창이 알맞은 것만 보이게(폰은 모두 보이게 둔다 — 기기마다 확장자 필터가 파일을 가려서)
          var ci = document.createElement('input'); ci.type = 'file'; ci.id = 'jvCam'; ci.accept = 'image/*'; ci.setAttribute('capture', 'environment'); ci.style.display = 'none';
          bi2.insertBefore(ci, bi2.firstChild);
          ci.addEventListener('change', function () { addFiles(ci.files); ci.value = ''; });
          var dropOn = function (on) { root.classList.toggle('jv-dropping', !!on); };
          var hasFiles = function (ev) { var t = ev.dataTransfer && ev.dataTransfer.types; return !!t && Array.prototype.indexOf.call(t, 'Files') >= 0; };
          root.addEventListener('dragenter', function (ev) { if (hasFiles(ev)) { ev.preventDefault(); dropOn(true); } });
          root.addEventListener('dragover', function (ev) { if (hasFiles(ev)) { ev.preventDefault(); try { ev.dataTransfer.dropEffect = 'copy'; } catch (e) {} dropOn(true); } });
          root.addEventListener('dragleave', function (ev) { if (ev.target === root || !root.contains(ev.relatedTarget)) dropOn(false); });
          root.addEventListener('drop', function (ev) { if (!hasFiles(ev)) return; ev.preventDefault(); dropOn(false); addFiles(ev.dataTransfer.files); });
          if (el.input) el.input.addEventListener('paste', function (ev) {
            var cd = ev.clipboardData, fl = [];
            if (cd && cd.files && cd.files.length) fl = Array.prototype.slice.call(cd.files);
            else if (cd && cd.items) Array.prototype.forEach.call(cd.items, function (it) { if (it.kind === 'file') { var f = it.getAsFile(); if (f) fl.push(f); } });
            if (!fl.length) return;
            ev.preventDefault();
            fl = fl.map(function (f, i) { return (f.name && /\.[A-Za-z0-9]{2,5}$/.test(f.name) && f.name !== 'image.png') ? f : new File([f], '붙여넣은 그림' + (fl.length > 1 ? ' ' + (i + 1) : '') + '.' + ((f.type || 'image/png').split('/')[1] || 'png').replace('jpeg', 'jpg'), { type: f.type }); });
            addFiles(fl);
          });
        }
        fi.addEventListener('change', function () { addFiles(fi.files); fi.value = ''; });
        cp.addEventListener('click', function (ev) { var b = ev.target.closest ? ev.target.closest('button[data-rm]') : null; if (!b) return; dropThumb(ATT.splice(Number(b.getAttribute('data-rm')), 1)[0]); paintChips(); });
        wk.addEventListener('click', function (ev) { if (ev.target.closest && ev.target.closest('[data-wend]')) { skipWork(); S.work = null; S.ended = null; save(true); paintWork(); toast(EASY === 'on' ? '이어 하기를 끝냈어요.' : '문서 작업을 끝냈어요. 이제 그냥 대화해요.'); } });
        global.SmartAttach = global.SmartAttach || {};
        global.SmartAttach.jarvis = function (files) { addFiles(files); };         // 폰 네이티브 입력 바의 [＋](native-input.js)
        paintWork();
      }
    }
    if (FIT === 'on') {                                                     // O-1322 좁은 폰 화면: 위쪽 띠 접기·눌러서 펼치기·네이티브 입력 바가 열리면 맨 아래로
      var topEl = root.querySelector('.jv-top'), stEl = root.querySelector('.jv-st'), openT = 0;
      var openTop = function (ms) { if (!topEl) return; topEl.classList.add('rf-open'); if (openT) clearTimeout(openT); if (ms) openT = setTimeout(function () { topEl.classList.remove('rf-open'); }, ms); };
      if (stEl && topEl) stEl.addEventListener('click', function () { if (topEl.classList.contains('rf-open')) { topEl.classList.remove('rf-open'); if (openT) clearTimeout(openT); } else openTop(0); });
      if (el.seg && UX !== 'on') el.seg.addEventListener('click', function () { openTop(4500); });          // 모델을 바꾸면 걸리는 시간 안내가 잠깐 보인다
      global.RoomFit.attach({ root: root, top: topEl, onKb: function () { setTimeout(toBottom, 60); }, onNi: function (on) { if (on) { setTimeout(toBottom, 90); setTimeout(toBottom, 380); } } });
    }
    if (GEN === 'on') {
      var bi = root.querySelector('.jv-bar-in'), ci = bi && bi.querySelector('.chatinput');
      if (bi && ci) {
        var gb = document.createElement('button'); gb.type = 'button'; gb.id = 'jvGenBtn'; gb.className = 'jv-genbtn'; gb.setAttribute('aria-label', '그림·영상 만들기'); gb.setAttribute('aria-pressed', 'false'); gb.style.display = 'none';
        gb.innerHTML = '<span aria-hidden="true">🎨</span><span class="jv-gl">만들기</span>';
        bi.insertBefore(gb, ci); el.gen = gb;
        gb.addEventListener('click', function () { S.mode = S.mode === 'order' ? '' : 'order'; save(true); paintTop(); if (S.mode === 'order') { try { el.input.focus(); } catch (e) {} } });
      }
    }
    if (EASY === 'on') initEasy();
    BASICS = (c && c.basics === 'on' && global.MediaView && global.JarvisFiles) ? 'on' : 'off';
    if (BASICS === 'on') initBasics();
    if (MODEL_PICK === 'on') el.seg.addEventListener('click', function (ev) {
      var b = ev.target.closest('button'); if (!b || b.disabled) return;
      var m = b.getAttribute('data-m'); if (m === S.model) return;
      S.model = m; save(true); paintTop();
    });
    el.send.addEventListener('click', function () {
      if (el.send.getAttribute('aria-disabled') === 'true') {
        if (activeTurn()) toast('앞 질문에 답하는 중이에요. 끝나면 보낼 수 있어요.'); else toast('지금은 쉬고 있어요.');
        return;
      }
      send(el.input.value, { useAtt: true });
    });
    el.input.addEventListener('input', function () { grow(); paintFoot(); });
    el.input.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && (global.innerWidth > 700)) { ev.preventDefault(); el.send.click(); } });
    el.newBtn.addEventListener('click', newChat);
    el.nameBtn.addEventListener('click', function () { if (ROOM_SWITCH === 'off') return; switchSheet(true); });
    el.menuBtn.addEventListener('click', menuSheet);
    function onLogClick(ev) {
      var ln = BASICS === 'on' && ev.target.closest ? ev.target.closest('a[data-link]') : null;
      if (ln) { ev.preventDefault(); var w = global.open(ln.getAttribute('data-link'), '_blank'); if (!w) toast('링크를 열지 못했어요.'); return; }
      var b = ev.target.closest ? ev.target.closest('[data-act]') : null; if (!b) return;
      onAct(b.getAttribute('data-act'), b.getAttribute('data-id'), b.getAttribute('data-i'), b.getAttribute('data-s'));
    }
    el.log.addEventListener('click', onLogClick);
    el.q.addEventListener('click', onLogClick);
    // 채팅 머리줄: 이름 글자를 누르면 상대 고르기(얼굴을 누르면 예전처럼 케이 프로필)
    var cv = $('chatView');
    if (cv && ROOM_SWITCH !== 'off') {
      cv.classList.add('jv-on');
      tipWatch(cv);
      var sb = cv.querySelector('.subbar');
      if (sb) sb.addEventListener('click', function (ev) {
        var tx = ev.target.closest ? ev.target.closest('.khead-tx') : null;
        if (!tx) return;
        ev.stopPropagation(); ev.preventDefault();
        switchSheet(false);
      }, true);
    }
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      if (EASY === 'on' && isOpen()) { expireWork(); paintWork(); paintTasks(); }
      if (activeTurn()) schedulePoll(0);
      if (isOpen()) { wakeStatus(true); flushAcks(); }
    });
    global.addEventListener('online', function () { if (activeTurn()) schedulePoll(0); flushAcks(); if (isOpen()) wakeStatus(true); });
    tickT = setInterval(function () { var a = isOpen() && activeTurn(); if (a) { paintTop(); if (UX === 'on') { if (a.st === 'wait') liveProg(a); } else if (a.st === 'wait' && (a.prog === 'loading' || a.prog === 'switching' || !a.prog)) paintTurn(a, true); } if (UX === 'on') updDown(); if (EASY === 'on' && !a && isOpen()) expireWork(); }, 1000);
    if (activeTurn()) { resume(); }            // 앱을 껐다 켜도 이어서 받는다
    else if (queued().length) { setTimeout(pumpQueue, 400); }
    if (c && c.sync === 'on' && global.JarvisSync) {                 // O-1353 대화 함께 보기
      try {
        SY = global.JarvisSync;
        SY.init({ S: S, isOpen: isOpen, bridge: bridge, uuid: uuid, parseRes: parseRes, toast: toast, ack: queueAck,
                  ready: function () { return !!(ctx && ctx.getPass && ctx.getPass() && bridge() && bridge().sendJarvis && bridge().poll); },
                  busy: function () { return !!activeTurn() || queued().length > 0; },
                  wins: claimTurns, changed: function (ch) { save(true); adoptWork(); if (ch) { var st = atBottom(); renderLog(); paintAll(); if (st && isOpen()) toBottom(); } else paintTop(); } });
        save(true);
        global.addEventListener('storage', function (ev) { if (ev.key !== KEY || !ev.newValue) return; try { var d = JSON.parse(ev.newValue); lastW = d.w || lastW; if (SY.absorb(d)) { renderLog(); paintAll(); } } catch (e) {} });
        if (global.matchMedia && global.matchMedia('(pointer: fine)').matches) {          // 컴퓨터 화면에만 늘 보이는 [끄기](폰은 메뉴 안)
          var ob = document.createElement('button'); ob.type = 'button'; ob.id = 'jvOff'; ob.className = 'jv-new jv-off'; ob.textContent = '끄기'; ob.title = '자비스 끄기 (컴퓨터 메모리 비우기)'; ob.hidden = true;
          (document.getElementById('jvMrow') || root.querySelector('.jv-top')).appendChild(ob); el.off = ob; ob.addEventListener('click', llmOff);
        }
      } catch (e) { SY = null; }
    }
    var web = !(global.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform());
    if (web && ctx && ctx.pcvoice === 'on' && global.JarvisPcVoice) {                            // O-1353 4단계: 컴퓨터는 컴퓨터용 읽어 주기·말하기(폰용 🎙은 여기서 동작하지 않아 붙이지 않는다)
      try {
        PCV = global.JarvisPcVoice;
        PCV.attach({ root: root, el: el, send: send, toast: toast, isOpen: isOpen, calm: calm, micBusy: function () { return ctx && ctx.micBusy ? ctx.micBusy() : ''; },
                     repaint: function (id) { var t = turnById(id); if (t) paintTurn(t, true); }, refresh: function () { if (isOpen()) renderLog(); } });
      } catch (e) { PCV = null; }
    }
    else if (global.JarvisVoice && global.JarvisVoice.attach && !(ctx && ctx.voice === 'off')) {       // O-1282 말로 대화 — 실패해도 글 대화는 그대로
      try {
        X = global.JarvisVoice;
        X.attach({ root: root, el: el, ctx: ctx, send: send, toast: toast, bridge: bridge, uuid: uuid, isOpen: isOpen, activeTurn: activeTurn, calm: calm,
                   openSheet: openSheet, closeSheet: closeSheet, progressText: progressText, parseRes: parseRes,
                   queueOn: function () { return QUEUE === 'on'; }, fixOn: function () { return FIX === 'on'; },
                   model: function () { return S.model; }, lastTurn: function () { return S.turns[S.turns.length - 1] || null; },
                   micBusy: function () { return ctx && ctx.micBusy ? ctx.micBusy() : ''; },
                   refreshIntro: function () { if (!S.introSeen && isOpen()) renderLog(); } });
      } catch (e) { X = null; }
    }
    return true;
  }

  /* O-1353 3단계: 폰 [공유] → 자비스. 붙이고 적어 두기만 한다(보내지 않음). -> 못 받는 이유 글 또는 '' */
  function shareWhy(files) {
    if (!inited || SHARE !== 'on') return '자비스를 쓸 수 없는 화면이에요.';
    var list = files || [];
    if (list.length && ATTACH !== 'on') return '자비스에는 아직 파일을 붙일 수 없어요.';
    var have = ATT.map(function (x) { return { name: x.oname || x.name, size: x.osize || x.size }; });
    for (var i = 0; i < list.length; i++) {
      var why = attachProblem(list[i], have, ATTACH_MAX_MB);
      if (why) return why;
      have.push({ name: list[i].name, size: list[i].size });
    }
    if (have.length > attachMax()) return '자비스는 한 번에 ' + attachMax() + '개까지 받아요.';
    if (UPFMT === 'on' && list.length) {                                          // 합계 상한은 addFiles 와 같게 — 넘으면 하나도 옮기지 않는다
      var tot = ATT.reduce(function (a, x) { return a + (x.size || 0); }, 0) + list.reduce(function (a, f) { return a + (f.size || 0); }, 0);
      if (tot > ATTACH_TOTAL_MB * 1048576) return '합쳐서 ' + ATTACH_TOTAL_MB + 'MB 를 넘어 자비스로 옮기지 않았어요. 나눠서 보내 주세요.';
    }
    return '';
  }
  function shareIn(text, files) {
    var why = shareWhy(files);
    if (why) return why;
    open();
    if (files && files.length) addFiles(files);
    if (text) { el.input.value = el.input.value ? el.input.value + '\n' + text : String(text); grow(); paintFoot(); }
    return '';
  }

  global.JarvisChat = {
    canShare: function () { return inited && SHARE === 'on'; }, shareWhy: shareWhy, shareIn: shareIn,
    init: init, open: open, back: back, isOpen: isOpen,
    sheetOpen: function () { return !!sheetEl || (SQ !== null && isOpen()); }, closeSheet: function () { if (sheetEl) closeSheet(); else closeSearch(); },
    quote: function () { return RQ ? { label: '답장', text: RQ.t } : null; }, quoteClear: function () { RQ = null; paintReply(); }, quoteJump: function () { if (RQ) jumpTo(RQ.id, RQ.s); },
    nativeHint: function () { return UX === 'on' ? (MODEL_PICK === 'on' ? '자비스(' + (S.model === '35b' ? '깊게' : '빠름') + ')에게 말하기' : '자비스에게 말하기') : null; },
    _s: function () { return S; }, _st: function () { return ST; }, _send: send, _gen: function () { return GEN; }, _queue: function () { return QUEUE; }
  };
})(window);
