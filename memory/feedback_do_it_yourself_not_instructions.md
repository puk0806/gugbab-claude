---
name: feedback-do-it-yourself-not-instructions
description: "맥 설정·네트워크 같은 기기 작업은 \"설정 화면에서 직접 하세요\" 안내 대신 Claude 가 명령으로 직접 실행하기를 원함"
metadata:
  node_type: memory
  type: feedback
  originSessionId: c390c2f2-0d69-4aa4-a61f-100c57aa6ee9
  modified: 2026-12-01T06:39:26.000Z
---

맥 설정·네트워크 연결 같은 기기 작업을 요청받으면, 사용자에게 설정 화면 경로를 안내하고 끝내지 말고 명령으로 직접 실행한다.

**Why:** 2026-11-30 메뉴 막대 Wi-Fi 아이콘 표시와 사무실 Wi-Fi 연결 진단 때, 진단을 먼저 하느라 아이콘 표시가 늦어지자 "일단 보이게 하라고" 재촉했고, 설정 화면에서 직접 해 보라는 안내에는 "너가 다시 시도해봐"를 두 번 말했다. (해석은 Claude 의 것: 안내보다 실행을 원한다)

**How to apply:**
- 요청이 여러 개면 사용자가 말한 순서대로, 눈에 보이는 결과가 나오는 것부터 실행한다
- `defaults write` 는 승인 확인 훅이 "파일을 바꾸는 명령"으로 막는다 → 처음부터 짧게 "진행할까요?" 를 받고 실행한다
- `networksetup`·`system_profiler`·`ifconfig`·`ipconfig`·`killall` 은 확인 창이 한 번 뜬다 → 답변에 미리 알린다
- 사용자가 준 비밀번호는 명령 인자로만 쓰고 파일·메모리에 적지 않는다
- 화면을 볼 수 없어 결과를 확인 못 한 것은 그렇다고 말한다

관련: [[reference-mac-wifi-diagnosis]] · [[feedback-finish-then-report-once]]
