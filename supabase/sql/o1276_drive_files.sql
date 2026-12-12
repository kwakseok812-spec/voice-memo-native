-- O-1276 새 표 drive_files — 「서버 파일 ↔ 구글 드라이브 파일」 대응표. (준비본: 서버에 실행하는 것은 대표님 승인 뒤)
-- 되돌리기: drop table public.drive_files;  (이 표를 읽는 함수는 「없으면 서버 파일」로 되돌아가므로 표를 지워도 앱은 멈추지 않는다)
begin;
create table if not exists public.drive_files (
  bucket     text        not null,                 -- 옛 저장소 버킷 이름(locker·chat 은 새로 올린 것)
  path       text        not null,                 -- 옛 버킷 안의 경로(같은 경로로 찾는다)
  drive_id   text        not null,                 -- 구글 드라이브 파일 id
  size       bigint      not null,
  md5        text,                                 -- 드라이브가 알려 준 md5Checksum
  state      text        not null default 'copied' check (state in ('copied','shared','server_deleted','restored')),
  created_at timestamptz not null default now(),
  primary key (bucket, path)
);
alter table public.drive_files enable row level security;
revoke all on public.drive_files from anon, authenticated;     -- 서비스 열쇠(함수·PC 도구)만 읽고 쓴다
create index if not exists drive_files_drive_id_idx on public.drive_files (drive_id);
commit;
