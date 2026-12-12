-- O-1276 5단계 — drive_files 에 「링크 공개한 시각」 칸 추가 (공개 링크 자동 회수용). 더하기만 하는 변경이라 기존 동작에 영향 없음.
-- 되돌리기: alter table public.drive_files drop column shared_at;   (함수도 함께 v3 로 되돌릴 것 — 새 함수가 이 칸을 읽고 쓴다)
begin;
alter table public.drive_files add column if not exists shared_at timestamptz;
comment on column public.drive_files.shared_at is '「링크 있는 누구나 읽기」를 건 시각. 비어 있으면 나만 보기. PC drive_revoke.py 가 규칙(사진첩·실적 24시간, 그 밖 7일, 공유함 제외)대로 거둔다';
-- 옛 v3 함수가 state=shared 로만 적어 둔 행은 시각을 지금으로(회수 시계가 지금부터 돌게)
update public.drive_files set shared_at = now() where state = 'shared' and shared_at is null;
create index if not exists drive_files_shared_at_idx on public.drive_files (shared_at) where shared_at is not null;
commit;
