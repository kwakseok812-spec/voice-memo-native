// drive-gateway 입구(Deno). 논리는 core.ts. 비밀값은 함수 비밀 설정에서만 읽는다(이 파일·저장소에 값 없음).
import { makeHandler } from './core.ts';

const url = Deno.env.get('SUPABASE_URL') || '';
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const cid = Deno.env.get('GOOGLE_CLIENT_ID') || '';
const csec = Deno.env.get('GOOGLE_CLIENT_SECRET') || '';
const rtok = Deno.env.get('GOOGLE_REFRESH_TOKEN') || '';
const rootFolderId = Deno.env.get('DRIVE_ROOT_FOLDER_ID') || '';
const ready = !!(cid && csec && rtok);

let tokCache = { v: '', exp: 0 };
async function token(): Promise<string> {
  if (tokCache.v && Date.now() < tokCache.exp - 60000) return tokCache.v;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cid, client_secret: csec, refresh_token: rtok, grant_type: 'refresh_token' }),
  });
  if (!res.ok) { await res.text(); const e: any = new Error('token HTTP ' + res.status); e.status = res.status; throw e; }
  const j = await res.json();
  tokCache = { v: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return tokCache.v;
}

// 받기 주소 서명용 열쇠 = 클라이언트 비밀에서 만든 값(비밀 설정을 하나 더 늘리지 않으려고)
let hmacKey: CryptoKey | null = null;
async function sign(data: string): Promise<string> {
  if (!hmacKey) {
    hmacKey = await crypto.subtle.importKey('raw', new TextEncoder().encode('drive-url|' + csec), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  }
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode(data)));
  return Array.from(sig).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const H = { apikey: key, authorization: 'Bearer ' + key, 'content-type': 'application/json' };
async function rest(method: string, path: string, body?: any, prefer?: string) {
  const headers: Record<string, string> = { ...H };
  if (prefer) headers['prefer'] = prefer;
  const res = await fetch(url.replace(/\/+$/, '') + '/rest/v1/' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) { const e: any = new Error(method + ' ' + path.split('?')[0] + ' HTTP ' + res.status); e.status = res.status; throw e; }
  return text ? JSON.parse(text) : null;
}

const handle = makeHandler({
  ready,
  rootFolderId,
  selfUrl: url.replace(/\/+$/, '') + '/functions/v1/drive-gateway',
  token,
  sign,
  passOk: async (pass: string) => (await rest('POST', 'rpc/_sync_pass_ok', { p_pass: pass })) === true,
  files: {
    get: async (bucket: string, path: string) => {
      const r = await rest('GET', 'drive_files?bucket=eq.' + encodeURIComponent(bucket) + '&path=eq.' + encodeURIComponent(path) + '&select=drive_id,size,md5,state,shared_at&limit=1');
      return r && r.length ? r[0] : null;
    },
    put: async (row: any) => { await rest('POST', 'drive_files?on_conflict=bucket,path', row, 'resolution=merge-duplicates,return=minimal'); },
    // [5단계] 공개 시각 기록. drive_id 로 찾아 shared_at 이 비어 있는 행에만 시각을 적는다. 'none'(기록 없음) | 'already'(이미 공개 중) | 'set'
    markShared: async (driveId: string, iso: string) => {
      const q = 'drive_files?drive_id=eq.' + encodeURIComponent(driveId);
      const r = await rest('GET', q + '&select=bucket,path,shared_at');
      if (!r || !r.length) return 'none';
      if (r.every((x: any) => x.shared_at)) return 'already';
      await rest('PATCH', q + '&shared_at=is.null', { shared_at: iso }, 'return=minimal');
      return 'set';
    },
  },
});

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return await handle(req);
  if (!url || !key) {
    return new Response(JSON.stringify({ ok: false, error: 'server' }), { status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } });
  }
  return await handle(req);
});
