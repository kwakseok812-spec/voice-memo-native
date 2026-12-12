// Supabase Edge Function 「drive-gateway」 — 큰 파일을 구글 드라이브로 올리고 받는 창구 (O-1276, 배포 전 코드).
// 배포 설정: verify_jwt = false (앱에 어떤 서비스 열쇠도 넣지 않기 위해. 출입 확인은 이 함수가 연동 암호로 직접 한다 — ach-file·album-file 과 같은 방식).
// 이 파일은 Deno(Edge Function)와 Node(단위 시험·가짜 서버) 양쪽에서 그대로 돈다. 바깥 세계(구글·DB·시계·서명)는 전부 deps 로 받는다.
// 여기에는 주소도 열쇠도 없다. 구글 열쇠는 함수 비밀 설정(GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REFRESH_TOKEN)에만 있다.
// 지우기 쉬운(erasable) 문법만 쓴다(enum·매개변수 속성 금지).
//
// 모두 POST(JSON, 본문의 a 로 구분). 응답은 정상·거절 모두 HTTP 200 + {ok, error?}. 본문이 깨졌으면 400, 크면 413, POST/GET 이 아니면 405.
//   status          {pass}                                              -> {ok, ready}
//   start_upload    {pass, name, size, mime}                            -> {ok, session_url, chunk}   (폰이 이 주소로 16MiB 조각을 직접 올린다)
//   finish_upload   {pass, drive_id, bucket, path, name, size, share?}  -> {ok, drive_id, md5, size}  (크기·md5 를 드라이브에서 직접 확인한 뒤에만 기록)
//   sign_download   {pass, bucket, path}                                -> {ok, mode:'stream'|'link', url, name, size, md5}
// GET ?t=<토큰> : sign_download·album/ach 보조가 준 짧은 주소 — 50MB 이하는 드라이브 파일을 이어받기(Range) 그대로 흘려 주고, 넘으면 링크 주소로 302 (4단계, O-1276). 토큰의 nm 이 있으면 내려받기 이름을 붙인다.
// [O-1276 5단계] 「링크 있는 누구나 읽기」를 건 시각을 표 drive_files.shared_at 에 먼저 적는다(적지 못하면 권한을 걸지 않음). 거두는 일은 PC(storage_watch.py → drive_revoke.py)가 시각을 보고 한다.
// error: bad_pass · bad_request · not_ready · too_big · mismatch · not_found · server

export const CFG = {
  BODY_MAX: 8000,
  PASS_MAX: 200,
  MAX_SIZE: 5 * 1024 * 1024 * 1024,        // 앱 공용 상한 5GB
  STREAM_MAX: 50 * 1024 * 1024,            // 이 크기 이하만 이 함수가 흘려 준다(Free 함수 한도 보호). 그 위는 「링크 있는 사람 보기」 링크
  CHUNK: 16 * 1024 * 1024,                 // 폰 조각(256KiB 의 배수)
  TOKEN_TTL_S: 3600,
  ROOT_NAME: 'AIOffice',
  BUCKETS: ['locker', 'chat'] as string[],  // 폰이 직접 올릴 수 있는 곳(옛 파일 복사는 PC 도구가 한다)
};

const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
  'access-control-allow-headers': 'content-type, authorization, apikey, x-client-info, range',
  'access-control-expose-headers': 'content-range, accept-ranges, content-length, content-disposition',
  'access-control-max-age': '86400',
};

function json(status: number, body: any): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS },
  });
}

function isObj(o: any): boolean {
  return !!o && typeof o === 'object' && !Array.isArray(o);
}

const PATH_RE = /^[0-9A-Za-z_\-.\/]{1,200}$/;           // 서버 쪽 키 모양(영문·숫자·_-./) — 이름(표시용)은 따로
const ID_RE = /^[0-9A-Za-z_\-]{10,120}$/;                // 드라이브 파일 id 모양

export function safeName(n: any): string {
  let s = typeof n === 'string' ? n : '';
  s = s.replace(/[\\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim();
  if (!s) s = 'file';
  if (s.length > 180) {
    const m = /(\.[A-Za-z0-9]{1,8})$/.exec(s);
    const ext = m ? m[1] : '';
    s = s.slice(0, 180 - ext.length) + ext;
  }
  return s;
}

function b64u(s: string): string {
  const b = typeof btoa === 'function' ? btoa(unescape(encodeURIComponent(s))) : Buffer.from(s, 'utf-8').toString('base64');
  return b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64u(s: string): string {
  const p = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = typeof atob === 'function' ? atob(p) : Buffer.from(p, 'base64').toString('binary');
  return decodeURIComponent(escape(bin));
}

export function makeHandler(deps: any) {
  const cfg = { ...CFG, ...(deps.cfg || {}) };
  const now: () => number = deps.now || (() => Date.now());
  const log: (m: string) => void = deps.log || ((m: string) => console.log('[drive-gateway] ' + m));
  const f: typeof fetch = deps.fetch || fetch;
  const GAPI = deps.gapi || 'https://www.googleapis.com/drive/v3';
  const GUP = deps.gup || 'https://www.googleapis.com/upload/drive/v3';
  let rootCache: Record<string, string> = {};
  const isoNow = () => new Date(now()).toISOString();

  function validPass(b: any): boolean {
    return typeof b.pass === 'string' && b.pass.length > 0 && b.pass.length <= cfg.PASS_MAX;
  }

  async function gcall(method: string, url: string, body?: any, extra?: Record<string, string>) {
    const tok = await deps.token();
    const headers: Record<string, string> = { authorization: 'Bearer ' + tok, ...(extra || {}) };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await f(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return res;
  }
  async function gjson(method: string, url: string, body?: any) {
    const res = await gcall(method, url, body);
    const text = await res.text();
    if (!res.ok) {
      const err: any = new Error(method + ' ' + url.replace(GAPI, '').replace(GUP, '').split('?')[0] + ' HTTP ' + res.status);
      err.status = res.status;
      throw err;
    }
    return text ? JSON.parse(text) : {};
  }

  // AIOffice/<sub> 폴더 id. 환경값 DRIVE_ROOT_FOLDER_ID 가 있으면 그 아래.
  async function folder(sub: string): Promise<string> {
    if (rootCache[sub]) return rootCache[sub];
    async function findOrCreate(name: string, parent: string | null): Promise<string> {
      const q = "mimeType='application/vnd.google-apps.folder' and name='" + name.replace(/'/g, "\\'") + "' and trashed=false" + (parent ? " and '" + parent + "' in parents" : '');
      const r = await gjson('GET', GAPI + '/files?fields=files(id)&pageSize=1&q=' + encodeURIComponent(q));
      if (r.files && r.files.length) return r.files[0].id;
      const c = await gjson('POST', GAPI + '/files?fields=id', { name, mimeType: 'application/vnd.google-apps.folder', ...(parent ? { parents: [parent] } : {}) });
      return c.id;
    }
    const root = deps.rootFolderId || (await findOrCreate(cfg.ROOT_NAME, null));
    const id = await findOrCreate(sub, root);
    rootCache[sub] = id;
    return id;
  }

  async function status(b: any) {
    if (!validPass(b)) return { ok: false, error: 'bad_request' };
    if (!(await deps.passOk(b.pass))) return { ok: false, error: 'bad_pass' };
    if (!deps.ready) return { ok: true, ready: false };
    return { ok: true, ready: true };
  }

  async function startUpload(b: any, origin: string) {
    const size = b.size;
    if (!validPass(b) || typeof size !== 'number' || !isFinite(size) || size < 0 || Math.floor(size) !== size || typeof b.name !== 'string') return { ok: false, error: 'bad_request' };
    if (size > cfg.MAX_SIZE) return { ok: false, error: 'too_big' };
    if (!(await deps.passOk(b.pass))) return { ok: false, error: 'bad_pass' };
    if (!deps.ready) return { ok: false, error: 'not_ready' };
    const parent = await folder('locker');
    const mime = typeof b.mime === 'string' && b.mime.length < 120 ? b.mime : 'application/octet-stream';
    const hdr: Record<string, string> = {
      'content-type': 'application/json; charset=UTF-8',
      'x-upload-content-type': mime,
      'x-upload-content-length': String(size),
    };
    if (origin && origin.length < 200) hdr['origin'] = origin;        // 브라우저(폰 WebView)가 이 세션 주소로 직접 올릴 수 있게(CORS)
    const res = await gcall('POST', GUP + '/files?uploadType=resumable&fields=id', { name: safeName(b.name), parents: [parent] }, hdr);
    const loc = res.headers.get('location');
    if (!res.ok || !loc) {
      await res.text().catch(() => '');
      throw Object.assign(new Error('session HTTP ' + res.status), { status: res.status });
    }
    return { ok: true, session_url: loc, chunk: cfg.CHUNK };
  }

  async function finishUpload(b: any) {
    const bucket = b.bucket;
    if (!validPass(b) || typeof b.drive_id !== 'string' || !ID_RE.test(b.drive_id) || cfg.BUCKETS.indexOf(bucket) < 0 ||
        typeof b.path !== 'string' || !PATH_RE.test(b.path) || b.path.indexOf('..') >= 0 || typeof b.size !== 'number') return { ok: false, error: 'bad_request' };
    if (!(await deps.passOk(b.pass))) return { ok: false, error: 'bad_pass' };
    if (!deps.ready) return { ok: false, error: 'not_ready' };
    let m: any;
    try {
      m = await gjson('GET', GAPI + '/files/' + b.drive_id + '?fields=id,name,size,md5Checksum,trashed');
    } catch (e: any) {
      if (e && e.status === 404) return { ok: false, error: 'not_found' };
      throw e;
    }
    // 저장 성공을 드라이브에게 직접 확인한 뒤에만 「올림」으로 기록한다(폰이 한 말만 믿지 않는다)
    if (m.trashed || Number(m.size) !== b.size || !m.md5Checksum) return { ok: false, error: 'mismatch' };
    const linkShared = b.share === true;
    // 공개한 시각을 먼저 표에 적고 나서 권한을 건다(기록이 안 되면 권한도 걸지 않는다 — 나중에 거둘 수 있어야 하므로)
    await deps.files.put({ bucket, path: b.path, drive_id: b.drive_id, size: b.size, md5: m.md5Checksum, state: linkShared ? 'shared' : 'copied', ...(linkShared ? { shared_at: isoNow() } : {}) });
    if (linkShared) await gjson('POST', GAPI + '/files/' + b.drive_id + '/permissions?fields=id', { type: 'anyone', role: 'reader' });
    return { ok: true, drive_id: b.drive_id, md5: m.md5Checksum, size: b.size };
  }

  async function signDownload(b: any, selfUrl: string) {
    if (!validPass(b) || typeof b.bucket !== 'string' || typeof b.path !== 'string' || !PATH_RE.test(b.path) || b.path.indexOf('..') >= 0) return { ok: false, error: 'bad_request' };
    if (!(await deps.passOk(b.pass))) return { ok: false, error: 'bad_pass' };
    if (!deps.ready) return { ok: false, error: 'not_ready' };
    const row = await deps.files.get(b.bucket, b.path);
    if (!row || !ID_RE.test(String(row.drive_id))) return { ok: false, error: 'not_found' };
    const size = Number(row.size) || 0;
    if (size <= cfg.STREAM_MAX) {
      const exp = Math.floor(now() / 1000) + cfg.TOKEN_TTL_S;
      const payload = b64u(JSON.stringify({ id: row.drive_id, exp, sz: size }));
      const sig = await deps.sign(payload);
      return { ok: true, mode: 'stream', url: selfUrl + '?t=' + payload + '.' + sig, size, md5: row.md5 || null, exp_s: cfg.TOKEN_TTL_S };
    }
    // 큰 파일은 「링크 있는 사람 보기」. 공개한 시각(shared_at)을 먼저 적고 권한을 건다. 이미 공개 중이면(shared_at 있음) 시각은 그대로.
    if (await deps.files.markShared(row.drive_id, isoNow()) === 'none') return { ok: false, error: 'not_found' };
    await gjson('POST', GAPI + '/files/' + row.drive_id + '/permissions?fields=id', { type: 'anyone', role: 'reader' });
    return { ok: true, mode: 'link', url: 'https://drive.usercontent.google.com/download?id=' + row.drive_id + '&export=download&confirm=t', size, md5: row.md5 || null };
  }

  // GET ?t= — 서명·만료를 확인하고 드라이브에서 흘려 준다
  async function stream(req: Request, t: string): Promise<Response> {
    const dot = t.lastIndexOf('.');
    if (dot < 0) return json(400, { ok: false, error: 'bad_request' });
    const payload = t.slice(0, dot), sig = t.slice(dot + 1);
    if (sig !== (await deps.sign(payload))) return json(403, { ok: false, error: 'bad_token' });
    let p: any;
    try { p = JSON.parse(unb64u(payload)); } catch (_) { return json(400, { ok: false, error: 'bad_request' }); }
    if (!p || !ID_RE.test(String(p.id)) || typeof p.exp !== 'number') return json(400, { ok: false, error: 'bad_request' });
    if (p.exp * 1000 < now()) return json(403, { ok: false, error: 'expired' });
    const nm = typeof p.nm === 'string' && p.nm ? safeName(p.nm) : '';
    if (typeof p.sz === 'number' && p.sz > cfg.STREAM_MAX) {
      // [O-1276 4단계] 50MB 넘는 파일은 이 함수가 흘려 주지 않고(Free 함수·전송 한도 보호) 「링크 있는 사람 보기」 주소로 보낸다(sign_download 의 link 방식과 같음).
      // 처음이면 링크 공유를 켜고(이미 켜져 있으면 같은 결과), 내려받기 이름이 있으면 드라이브 파일 이름을 그것으로 맞춘다(구글 링크의 파일 이름이 곧 내려받는 이름).
      if (await deps.files.markShared(p.id, isoNow()) === 'none') return json(404, { ok: false, error: 'not_found' });   // 기록이 없는 파일은 권한을 걸지 않는다
      await gjson('POST', GAPI + '/files/' + p.id + '/permissions?fields=id', { type: 'anyone', role: 'reader' });
      if (nm) await gjson('PATCH', GAPI + '/files/' + p.id + '?fields=id', { name: nm });
      return new Response(null, { status: 302, headers: { location: 'https://drive.usercontent.google.com/download?id=' + p.id + '&export=download&confirm=t', 'cache-control': 'no-store', ...CORS } });
    }
    const range = req.headers.get('range');
    const res = await gcall('GET', GAPI + '/files/' + p.id + '?alt=media', undefined, range ? { range } : undefined);
    if (!res.ok && res.status !== 206) {
      await res.text().catch(() => '');
      return json(res.status === 404 ? 404 : 502, { ok: false, error: res.status === 404 ? 'not_found' : 'server' });
    }
    const h: Record<string, string> = { 'cache-control': 'private, max-age=300', ...CORS };
    for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const v = res.headers.get(k);
      if (v) h[k] = v;
    }
    if (nm) h['content-disposition'] = "attachment; filename*=UTF-8''" + encodeURIComponent(nm).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());   // 내려받기 이름(Supabase 의 download= 와 같은 효과)
    return new Response(res.body, { status: res.status, headers: h });
  }

  return async function handle(req: Request): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(req.url);
    if (req.method === 'GET') {
      const t = url.searchParams.get('t');
      if (!t || t.length > 1200) return json(400, { ok: false, error: 'bad_request' });
      try {
        const r = await stream(req, t);
        log('stream ' + r.status);
        return r;
      } catch (e: any) {
        log('error stream' + (e && e.status ? ' http=' + e.status : ''));
        return json(502, { ok: false, error: 'server' });
      }
    }
    if (req.method !== 'POST') return json(405, { ok: false, error: 'method' });
    let body: any = null;
    try {
      const raw = await req.text();
      if (raw.length > cfg.BODY_MAX) return json(413, { ok: false, error: 'too_large' });
      body = JSON.parse(raw);
    } catch (_) {
      return json(400, { ok: false, error: 'bad_json' });
    }
    if (!isObj(body)) return json(400, { ok: false, error: 'bad_json' });
    const a = typeof body.a === 'string' ? body.a : '';
    const selfUrl = deps.selfUrl || (url.origin + url.pathname);
    try {
      let r: any;
      if (a === 'status') r = await status(body);
      else if (a === 'start_upload') r = await startUpload(body, req.headers.get('origin') || '');
      else if (a === 'finish_upload') r = await finishUpload(body);
      else if (a === 'sign_download') r = await signDownload(body, selfUrl);
      else r = { ok: false, error: 'bad_request' };
      log(a + ' ' + (r.ok ? 'ok' : r.error));               // 암호·세션 주소·파일 이름은 남기지 않는다
      return json(200, r);
    } catch (e: any) {
      log('error a=' + a + (e && e.status ? ' http=' + e.status : ''));
      return json(200, { ok: false, error: 'server' });
    }
  };
}
