// 「없으면 드라이브」 보조 — album-file·ach-file 이 서버 저장소에 파일이 없을 때(드라이브로 옮긴 뒤) 대신 쓰는 짧은 받기 주소를 만든다. (O-1276, 배포 전 코드)
// 두 함수 폴더에 같은 내용으로 들어간다(함수는 따로 배포되어 파일을 공유하지 못한다). 한쪽만 고치지 말 것.
// 하는 일: 표 drive_files(bucket,path)에서 드라이브 id 를 찾고, drive-gateway 가 흘려 주는 주소(?t=서명)를 만든다. 서명 열쇠는 drive-gateway 와 같은 규칙(클라이언트 비밀에서 만든 값).
// 구글 열쇠가 설정돼 있지 않거나 표에 없으면 빈 결과를 돌려준다 → 호출한 쪽은 지금처럼 「없음」으로 처리한다(기존 동작 유지).

function b64u(s: string): string {
  const b = typeof btoa === 'function' ? btoa(unescape(encodeURIComponent(s))) : Buffer.from(s, 'utf-8').toString('base64');
  return b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function makeDriveFallback(opts: { url: string; key: string; secret: string; selfUrl: string; fetchImpl?: typeof fetch; now?: () => number; sign?: (d: string) => Promise<string> }) {
  const f = opts.fetchImpl || fetch;
  const now = opts.now || (() => Date.now());
  const enabled = !!(opts.url && opts.key && opts.secret);
  let hkey: CryptoKey | null = null;
  async function sign(data: string): Promise<string> {
    if (opts.sign) return opts.sign(data);
    if (!hkey) hkey = await crypto.subtle.importKey('raw', new TextEncoder().encode('drive-url|' + opts.secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', hkey, new TextEncoder().encode(data)));
    return Array.from(sig).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // paths: 버킷 안 경로들 → {경로: 받기 주소} (드라이브에 있는 것만)
  async function urlsFor(bucket: string, paths: string[], ttlS: number): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    if (!enabled || !paths.length) return out;
    try {
      const q = opts.url.replace(/\/+$/, '') + '/rest/v1/drive_files?bucket=eq.' + encodeURIComponent(bucket) +
        '&path=in.(' + paths.map((p) => '"' + p.replace(/"/g, '') + '"').map(encodeURIComponent).join(',') + ')&select=path,drive_id,size&limit=' + paths.length;
      const res = await f(q, { headers: { apikey: opts.key, authorization: 'Bearer ' + opts.key } });
      if (!res.ok) { await res.text(); return out; }
      const rows = await res.json();
      const exp = Math.floor(now() / 1000) + ttlS;
      for (const r of rows || []) {
        if (!r || typeof r.path !== 'string' || typeof r.drive_id !== 'string') continue;
        const payload = b64u(JSON.stringify({ id: r.drive_id, exp, sz: Number(r.size) || 0 }));
        out[r.path] = opts.selfUrl + '?t=' + payload + '.' + (await sign(payload));
      }
    } catch (_) {
      return {};                                       // 드라이브 쪽 문제는 조용히 「없음」으로(기존 동작)
    }
    return out;
  }
  return { enabled, urlsFor };
}
