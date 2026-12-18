---
name: project-claude-first-update-2026-12-17
description: "v1.1.7 — 실행할 때 Claude Code 먼저 업데이트·대화 중 하네스 업데이트 1시간·깨진 새 버전 되돌리기 (2026-12-17~18, feat/claude-first-update-2026-12-17, 결정 44)"
metadata:
  node_type: memory
  type: project
  originSessionId: ef9eb29e-dabc-4eac-a061-398e79e9458f
  modified: 2026-12-17T23:54:02.111Z
---

LF 하네스 1.2.5 의 "Claude Code 먼저 업데이트 + 대화 중 하네스 뒤 업데이트" 를 gugbab 에 반영했다 (다른 세션이 사용자 요청을 전달, 코드는 받지 않고 설계·겪은 문제만 참고).

**넣은 것**
- 실행할 때 `claude-update` 하위 명령이 Claude Code 를 먼저 올린다: 한 시간에 한 번, 한도 180초, 실패해도 실행은 계속, `GUGBAB_NO_CLAUDE_UPDATE=1` 로 끔. `-p`·`--version`·`--help`·`mcp` 같은 관리용 하위 명령·개발 모드·윈도우는 건너뜀
- 대화 중 하네스 확인 간격 24시간 → 1시간, 세션 시작 때도 확인, `GUGBAB_NO_SESSION_UPDATE=1` 로 끔
- 새 버전을 받은 직후 실행 확인(`hook.js --selfcheck` + `main.js help`), 실패하면 이전 커밋으로 되돌림. 시간 초과는 한 번 더 확인, 되돌린 커밋은 `state/update-bad.json` 에 남겨 24시간 동안 다시 받지 않음
- `doctor` 에 개인 지침 안내: Claude Code 2.1.347 부터 `CLAUDE_CONFIG_DIR` 을 쓰면 `~/.claude/CLAUDE.md`·`rules` 를 읽지 않음 (공식 변경 기록으로 확인)

**가져오지 않은 것 (결정 44):** LF 의 고정 훅 입구·버전 폴더·재조립. gugbab 설치본은 git 폴더 하나를 제자리에서 갱신하는 구조라 맞지 않음.

**남은 한계**
- 깨진 새 버전을 받은 뒤 되돌리기까지 짧은 창(보통 1초 안팎) 동안 다른 세션 훅이 깨진 코드로 돈다. 받기 전 임시 폴더 사전 확인은 넣지 않음
- 윈도우 실제 PC, 실제 새 Claude Code 버전으로 올리기는 미확인 (가짜 claude·가짜 레지스트리로만)

**How to apply:** 업데이트 시험을 짤 때 하네스 원격 조회 한도는 3초(윈도우 8초)라 그보다 길게 늦추면 "조회 실패"로 건너뛴다. 래퍼 시험 인자로 `on`·`off`·`status` 같은 하위 명령 이름을 프롬프트 자리에 쓰지 않는다. 승인 확인 훅은 새 사용자 메시지마다 승인이 풀리므로, 실제 세션 시험(`wrapper-e2e`·매트릭스)과 `release-version.js bump` 는 그 차례에 승인이 있어야 돈다. 관련: [[project_v1_1_6_clean_review_2026-11-23]] · [[feedback_check_ci_before_done]]
