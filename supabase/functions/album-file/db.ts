// album-file 의 DB·저장소 연결부 (Supabase REST + Storage REST, 서비스 키는 실행 환경이 주는 값만 사용).
// [O-1276 변경] 서버 저장소에 파일이 없으면(드라이브로 옮긴 뒤) drive_files 표를 보고 drive-gateway 의 짧은 받기 주소를 대신 준다.
//   fb(makeDriveFallback)가 없거나 표에 없으면 예전과 똑같이 동작한다. 이 변경 외에는 배포본 v4 와 같다.
const BUCKET = 'album-files';
const COLS = 'id,rev,deleted_at,obj_s,obj_p,data';

function enc(v: any): string {
  return encodeURIComponent(String(v));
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
      const err: any = new Error(method + ' ' + full.replace(root, '').split('?')[0] + ' HTTP ' + res.status);
      err.status = res.status;
      throw err;
    }
    return text ? JSON.parse(text) : null;
  }

  function full(signedURL: string): string {
    return signedURL.startsWith('http') ? signedURL : stor + (signedURL.startsWith('/') ? '' : '/') + signedURL;
  }

  return {
    async passOk(pass: string) {
      return (await call('POST', rest + 'rpc/_sync_pass_ok', { p_pass: pass })) === true;
    },
    async itemGet(id: string) {
      const out = await call('GET', rest + 'album_photos?id=eq.' + enc(id) + '&select=' + COLS + '&limit=1');
      return out && out.length ? out[0] : null;
    },
    async itemsGet(ids: string[]) {
      if (!ids.length) return [];
      return (await call('GET', rest + 'album_photos?id=in.(' + ids.map(enc).join(',') + ')&select=' + COLS + '&limit=' + ids.length)) || [];
    },
    async itemUpdate(id: string, rev: number, patch: any) {
      return (await call('PATCH', rest + 'album_photos?id=eq.' + enc(id) + '&rev=eq.' + enc(rev), patch, 'return=representation')) || [];
    },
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
