---
name: reference-mac-wifi-diagnosis
description: 이 맥에서 Wi-Fi 연결 문제를 볼 때 쓴 명령과 실측 — 사무실 Wi-Fi 는 비공개(임의) 기기 주소로 붙으면 IP 를 못 받음
metadata:
  node_type: memory
  type: reference
  originSessionId: c390c2f2-0d69-4aa4-a61f-100c57aa6ee9
  modified: 2026-12-01T06:39:35.162Z
---

2026-11-30 이 맥(macOS 27.0)에서 사무실 Wi-Fi 가 "연결은 되는데 인터넷이 안 됨" 을 진단한 기록.

**실측 결과**
- 접속(비밀번호 인증)은 성공, 신호도 정상. 그런데 IP 를 받지 못해 `169.254.x.x` 임시 주소가 붙었다
- 그때 쓰인 기기 주소가 임의로 만든 비공개 주소였다. 실제 기기 주소로 다시 붙자 1초 만에 사내 대역 IP 를 받고 인터넷이 됐다
- 결론(추정 포함): 사무실 네트워크는 임의 주소에 IP 를 주지 않는다 → 그 네트워크의 "비공개 Wi-Fi 주소" 를 꺼 두어야 한다. 임의 주소에서 실제 주소로 바뀐 계기는 확인하지 못했다

**쓴 명령**
- 상태: `ifconfig en0`(기기 주소·IP), `ipconfig getsummary en0`(DHCP 상태·임대 시각), `system_profiler SPAirPortDataType`
- 연결: `networksetup -setairportnetwork en0 <이름> <비밀번호>`, 껐다 켜기 `networksetup -setairportpower en0 off|on`
- 기록: `/usr/bin/log show --predicate ...` — zsh 내장 `log` 와 겹치므로 전체 경로로. 출력이 수 MB 라 `grep` 으로 걸러 본다
- 메뉴 막대 아이콘: `defaults -currentHost write com.apple.controlcenter WiFi -int 18` 뒤 `killall ControlCenter` (macOS 27 에서 실제로 보이는지는 사용자 확인을 받지 못함)

**함정**
- 네트워크 이름은 위치 권한이 없어 `<redacted>` 로 나온다 → 이름 대신 IP 대역·DNS 로 어느 네트워크인지 추정한다
- 비밀번호 없이 연결을 시도하면 `Error: -3900` 으로 접속 자체가 실패해 진단에 쓸모가 없다
- 연결을 바꾸는 시험은 원래 네트워크로 되돌아오는 단계까지 한 명령에 넣어 백그라운드로 돌린다(중간에 끊겨도 복귀)

관련: [[feedback-do-it-yourself-not-instructions]]
