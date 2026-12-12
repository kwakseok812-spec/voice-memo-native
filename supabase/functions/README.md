# 서버 함수 준비본 (O-1276) — 배포하지 않은 코드

| 폴더 | 상태 | 배포 때 할 일 |
|---|---|---|
| `drive-gateway/` | **새 함수**(core.ts·index.ts + 시험 core.test.mjs) | verify_jwt=false 로 배포. 먼저 비밀 설정 3개(GOOGLE_CLIENT_ID·GOOGLE_CLIENT_SECRET·GOOGLE_REFRESH_TOKEN)와 표 drive_files(`../sql/o1276_drive_files.sql`)가 있어야 한다 |
| `album-file/` | **index.ts·db.ts·drive_fallback.ts 만 바꿈** | core.ts 는 배포본(v4)을 `get_edge_function`으로 그대로 받아 같이 올린다(이 폴더에 없음 — 바뀌지 않았기 때문). 배포 전 현재 배포본 사본을 `_deploy_backups`에 보관 |
| `ach-file/` | **index.ts·db.ts·drive_fallback.ts 만 바꿈** | core.ts 는 배포본(v7)을 받아 그대로. 사본 보관 동일 |

되돌리기: 함수를 배포 전 사본(이전 버전)으로 되돌린다. 표·비밀 설정이 없어도 album-file·ach-file 은 예전과 똑같이 동작한다(drive_fallback 이 꺼진 상태).
시험: `node drive-gateway/core.test.mjs`, `node ach-file/drive_fallback.test.mjs` (Node 24, 구글·서버 연결 없음).
⚠️ drive_fallback.ts 는 album-file·ach-file 에 같은 내용으로 두 벌이다(함수는 파일을 공유하지 못함). 한쪽만 고치지 말 것.

## 5단계(O-1276) — 공개 링크 자동 회수
- 새 칸 `drive_files.shared_at`(`../sql/o1276_drive_files_shared_at.sql`, 되돌리기 `drop column`). drive-gateway v4 는 「링크 있는 누구나 읽기」를 걸기 **전에** 이 시각을 적고(못 적으면 권한도 안 건다), 이미 공개 중이면 시각을 바꾸지 않는다.
- 거두는 쪽은 PC `voice-memo-collector\drive_revoke.py`(storage_watch.py 가 매시 35분에 부름, 스위치 `storage_watch.json` 의 `revoke_on`, 끄기 `drive_revoke.OFF`). 공유함(locker)은 안 거둠, 사진첩·실적 24시간, 그 밖 7일.
- 회수한 파일을 앱에서 다시 누르면 게이트웨이가 다시 공개한다(시각도 새로).
