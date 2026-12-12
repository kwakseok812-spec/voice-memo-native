// ach-file 의 DB·저장소 연결부. Supabase REST(PostgREST)와 Storage REST 를 서비스 키로 부른다.
// 서비스 키는 Edge Function 실행 환경이 주는 값(SUPABASE_SERVICE_ROLE_KEY)만 쓴다 — 이 파일에는 적지 않는다.
// 만지는 것: ach_items(읽기 + purge 때 data·rev 고치기), 함수 _sync_pass_ok(연동 암호 확인), 저장소 ach-files(서명·삭제).
// [O-1276 변경] 서버 저장소에 파일이 없으면(드라이브로 옮긴 뒤) drive_files 표를 보고 drive-gateway 의 짧은 받기 주소를 대신 준다.
//   fb(makeDriveFallback)가 없거나 표에 없으면 예전과 똑같이 동작한다(없음 처리). 이 변경 외에는 배포본 v7 과 같다.

const BUCKET = 'ach-files';
const COLS = 'id,rev,deleted_at,data';

function enc(v: any): string {
  return encodeURIComponent(String(v));
}

function encPath(p: string): string {
  return String(p).split('/').map(encodeURIComponent).join('/');
}

export function restDb(url: string, key: string, fetchImpl?: typeof fetch, fb?: any) {
  const f = fetchImpl || fetch;
  const root = url.replace(/\/+$/, '');
  const rest = root + '/rest/v1/';
  const stor = root + '/storage/v1';

  async function call(method: string, full: string, body?: any, prefer?: string) {
    const headers: Record<string, string> = { apikey: key, authorization: 'Bearer ' + key };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (prefer) headers['prefer'] = prefer;
    const res = await f(full, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    if (!res.ok) {
      const err: any = new Error(method + ' ' + full.replace(root, '').split('?')[0] + ' HTTP ' + res.status);   // 본문·열쇠·토큰은 넣지 않는다
      err.status = res.status;
      throw err;
    }
    return text ? JSON.parse(text) : null;
  }

  // Storage 가 돌려주는 signedURL('/object/sign/ach-files/…?token=…')을 전체 주소로
  function full(signedURL: string, downloadName?: string | null): string {
    let u = signedURL.startsWith('http') ? signedURL : stor + (signedURL.startsWith('/') ? '' : '/') + signedURL;
    if (downloadName) u += (u.indexOf('?') >= 0 ? '&' : '?') + 'download=' + enc(downloadName);
    return u;
  }

  return {
    async passOk(pass: string) {
      return (await call('POST', rest + 'rpc/_sync_pass_ok', { p_pass: pass })) === true;
    },
    async itemGet(id: string) {
      const out = await call('GET', rest + 'ach_items?id=eq.' + enc(id) + '&select=' + COLS + '&limit=1');
      return out && out.length ? out[0] : null;
    },
    async itemsGet(ids: string[]) {
      if (!ids.length) return [];
      return (await call('GET', rest + 'ach_items?id=in.(' + ids.map(enc).join(',') + ')&select=' + COLS + '&limit=' + ids.length)) || [];
    },
    // rev 가 그대로일 때만 고친다. 반환: 고쳐진 행 목록(비어 있으면 그 사이 바뀜)
    async itemUpdate(id: string, rev: number, patch: any) {
      return (await call('PATCH', rest + 'ach_items?id=eq.' + enc(id) + '&rev=eq.' + enc(rev), patch, 'return=representation')) || [];
    },
    async sign(path: string, ttl: number, downloadName?: string | null) {
      try {
        const j = await call('POST', stor + '/object/sign/' + BUCKET + '/' + encPath(path), { expiresIn: ttl });
        if (j && j.signedURL) return full(j.signedURL, downloadName);
      } catch (e: any) {
        if (!(fb && fb.enabled && e && (e.status === 400 || e.status === 404))) throw e;      // 개체 없음(400/404)일 때만 드라이브를 본다
      }
      if (fb && fb.enabled) {
        const m = await fb.urlsFor(BUCKET, [path], ttl, downloadName);
        if (m[path]) return m[path];
      }
      throw new Error('sign failed');
    },
    // 반환: {개체이름: 주소} (서명하지 못한 것은 빠짐). 서버에 없는 것은 드라이브 주소로 채운다.
    async signMany(paths: string[], ttl: number) {
      const arr = await call('POST', stor + '/object/sign/' + BUCKET, { expiresIn: ttl, paths });
      const out: Record<string, string> = {};
      for (const r of arr || []) if (r && r.path && r.signedURL && !r.error) out[r.path] = full(r.signedURL);
      if (fb && fb.enabled) {
        const missing = paths.filter((p) => !out[p]);
        if (missing.length) Object.assign(out, await fb.urlsFor(BUCKET, missing, ttl));
      }
      return out;
    },
    async removeObjects(paths: string[]) {
      await call('DELETE', stor + '/object/' + BUCKET, { prefixes: paths });
    },
  };
}
