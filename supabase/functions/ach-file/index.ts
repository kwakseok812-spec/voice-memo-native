// Supabase Edge Function 「ach-file」 — 실적 탭 논문 파일 서명 주소 창구.
// 배포 설정: verify_jwt = false (앱에 어떤 서비스 열쇠도 넣지 않기 위해. 출입 확인은 이 함수가 연동 암호로 직접 한다).
// 논리는 core.ts, DB·저장소 연결은 db.ts. [O-1276] 드라이브 보조(drive_fallback.ts) 연결만 추가.
import { makeHandler } from './core.ts';
import { restDb } from './db.ts';
import { makeDriveFallback } from './drive_fallback.ts';

const url = Deno.env.get('SUPABASE_URL') || '';
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
// [O-1276] 드라이브 보조(구글 비밀 설정이 없으면 enabled=false 라 예전과 똑같이 동작)
const fb = makeDriveFallback({
  url, key,
  secret: Deno.env.get('GOOGLE_CLIENT_SECRET') || '',
  selfUrl: url.replace(/\/+$/, '') + '/functions/v1/drive-gateway',
});

const handle = makeHandler({ db: restDb(url, key, undefined, fb) });

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return await handle(req);
  if (!url || !key) {
    return new Response(JSON.stringify({ ok: false, error: 'server' }), {
      status: 200,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
    });
  }
  return await handle(req);
});
