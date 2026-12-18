# 훅 (Hooks)

Claude Code 이벤트에 반응하는 자동화 훅 모음 (총 31종 = 실행 훅 30종 + `statusline.sh` — 2026-11-23 `clean-review-guard`(Codex 리뷰가 돌지 않을 때 깨끗한 Claude 리뷰어) 추가 · 2026-11-11 `session-start`(내장 gitStatus 와 중복)·`parallel-hint`(선호 안내)·`relation-guard`(관계 검사는 `scripts/relations.test.js` 가 맡음) 제거 · 2026-10-19 레포·래퍼 전용 🔒 `wrapper-version-check` 추가 — 2026-10-17 실측 — 같은 날 레포 전용 🔒 `release-version-guard` 추가 — 같은 날 옛 복사 설치와 함께 `instructions-loaded` 삭제 — 2026-10-16 레포 전용 `relation-guard`, 2026-10-17 레포·래퍼 전용 `parallel-hint`·`claude-version-check` 추가).

훅 파일 위치: `.claude/hooks/`

공용 헬퍼(훅이 아님, `.claude/hooks/lib/`): `winpath.js` — 윈도우 경로 세 모양(`C:\…`·`C:/…`·Git Bash `/c/…`)을 한 비교 형식으로(`normPath`·`isUnder`·`samePath`, 맥에서는 그대로) · `testfs.js` — 테스트 전용 링크 헬퍼(윈도우 폴더 링크 = junction, 파일 심볼릭 링크는 권한 없으면 건너뜀). 윈도우에서 훅은 Git Bash 로 실행된다(2026-10-20 실측).

> **2026-07 훅 다이어트**: 훅 29→22종, Stop 차단형 6→3개.
> 판단 기준 — *"없으면 비가역 사고가 나는가? 아니면 CLAUDE.md 한 줄/네이티브 기능으로 충분한가"*
> - `task-plan-guard` + `confirmation-gate` → 네이티브 **Plan Mode**로 대체
> - `pending-test-guard` + `readme-guard` + `session-summary`(추적) → **`deliverable-guard`** 1개로 통합
> - `session-handoff` / `session-handoff-inject` → 네이티브 **resume**이 커버, 제거
> - `careful-with-judge`(rm -rf 분석) → `bash-guard`에 흡수 / `verification-gate`(경고만) → 제거
> - 보호 파일(verification.md·SKILL.md·memory/) Bash 차단을 **쓰기 연산만**으로 축소 (읽기 전용 grep/diff 오탐 수정)
> - 차단형(blocking) 훅 전체에 `*.test.js` 필수화

---

## 공통 훅 (18종) — 모든 템플릿

| 훅 | 이벤트 | 설명 | 테스트 |
|----|--------|------|:---:|
| [bash-guard.js](../../.claude/hooks/bash-guard.js) | PreToolUse·PostToolUse·PermissionRequest | 위험 Bash 차단(rm -rf 시스템/홈/.git·force push 등) + 보호 파일 *쓰기 연산* 차단 + **프로젝트 소스·설정 파일을 `cat`·`echo`·`printf`·`tee`·`sed`·`awk`·`perl` 로 직접 쓰기(리다이렉트·heredoc·`sed -i`) 차단 — Write·Edit 검사 훅을 비켜 가므로 도구로 쓰게 함, 명령 출력·임시 폴더·`.git` 안·소스 아닌 파일은 그대로**(2026-10-22) + **`python3`·`node`·`perl`·`ruby` 코드(heredoc·`-c`·`-e`·파이프) 안에서 프로젝트 소스에 쓰기도 차단 — 확인 창 없이 Edit 로 다시 하게 함, 읽기만·임시 폴더·경로 불명은 그대로**(2026-11-23) + **프로젝트 안 셸 스크립트 파일 실행(`sh`·`bash`·`zsh`·`dash`) 자동 허용 — `-c`·표준입력·임시 폴더·밖 링크는 확인**(2026-11-23) + **쓰기 대상 위치 판정**(`cp`·`mv`·`tee`·`install`·`rsync`·`mkdir`·`ln`·리다이렉트 등의 목적지 — task-confirm-guard 승인 상태 폴더는 차단, 보호 파일(`~/.zshrc`·`~/.ssh/*`·`.env` 등)은 프로젝트·허용·임시 폴더 밖이면 차단·안이면 확인, 그 밖에 프로젝트·허용·임시 폴더·`/dev` 밖(`~/.claude/settings.json`·`/etc/hosts` 등)이면 확인 — 2026-10-23) + 안전 패턴 자동 허용. `git reset --hard`는 git 으로 푸시 여부를 확인해 **미푸시 커밋·커밋 안 한 작업만 지우면 자동, 푸시된 커밋을 지우면 차단**, 판정 불가면 확인(2026-10-06 — 구 `HEAD~2+` 정적 차단 대체). `git clean -f` 자동. **gh**: 조회 자동·PR 생성/머지·릴리스·`gh api` 쓰기는 확인·`gh repo delete` 차단 / **curl·wget 파일 업로드**(`-d @`·`-F`·`-T`·`--post-file`) 확인 / **docker·podman 정리·볼륨 삭제** 확인 / **`killall`·`pkill`**: 실행 전에 `pgrep` 으로 뽑은 대상이 전부 이 Claude 세션이 띄운 프로세스면 자동, 다른 것이 섞이거나 0개·변수 패턴·모르는 옵션이면 확인(2026-11-18) / **`kill -9`**: 이 Claude 세션이 띄운 프로세스면 자동, 아니면 확인(ps 로 부모 추적) / **확인 창이 뜰 명령은 먼저 거부**(2026-11-18): 위험 판정은 없지만 자동 허용도 안 되는 명령은 default·acceptEdits 모드에서 확인 창 대신 거부하고 자동 허용되는 형태로 다시 쓰게 함 — 답변·Bash 설명 칸에 "확인 창" 을 적어 알렸을 때만 통과, 설정 allow 규칙에 맞는 명령(변수·치환 없을 때)·`claude -p`·`--allowedTools` 세션은 제외 / **`git stash` 거부**(list·show 제외, 2026-11-18) / **보호 파일 Bash 이동·삭제 거부**: 변수 경로(`…/$p/SKILL.md`)·그 파일이 든 폴더(`rm -rf docs/skills`·`git mv .claude/skills`)까지, `git rm --cached`·임시 폴더·node_modules 는 제외(2026-11-18) / **읽기 넓힘**: 출력만 하는 `awk`(문자열·정규식 밖의 print `>`·`|`·system·getline 없음), `ps`·`pgrep`·`lsof` 변수 인자, 반복문 앞 고정 변수, `gugbab-claude status`·`preset`(목록) (2026-11-18) / **같은 명령에서 `T=$(mktemp …)` 로 만든 임시 폴더**: 그 안 쓰기·`rm -rf "$T"` 자동(결정 42 사용자 승인 예외 — 재정의·조건부 대입·mktemp 바꿔치기·mv·cd·find 로 쓰기는 확인, 2026-11-18) / **개인키·인증 파일 경로가 인자에 있으면 차단**(protect-secrets 판정 공유) — 2026-10-06 / **하네스 설치 폴더(`GUGBAB_HOME`) Bash 쓰기 확인**: `touch`·`mv`·`cp` 목적지·`sed -i`·출력 리다이렉트 등(읽기·`CLAUDE_BASH_GUARD_ALLOWED_DIRS` 의 이 프로젝트 메모리 폴더·하네스 자체 작업은 제외) — 2026-10-19 계획서 결정 39 / **같은 명령 안 고정값 변수 풀기**: `X=값; $X …` 를 풀어 판정 — 숨긴 위험은 차단, 원래 판정 못 하던 명령이 풀어 보니 읽기 전용이면 자동, 쓰기·삭제·실행은 지금처럼 확인. 값을 확실히 모르면(조건·반복·서브셸·치환·read·위험 변수 등) 풀지 않음 — 2026-10-21 계획서 결정 42 / **윈도우 실행 파일 이름**: `git.exe`·`GIT.EXE`·`"C:\…\git.exe"`·`rm.exe` 도 `\` 경로·확장자를 떼고 git·rm 으로 판정, `cmd`·`powershell`·`pwsh`·`wsl` 등은 안의 명령을 판정할 수 없어 확인 — 2026-10-20 / **윈도우 경로**: `C:…`·`C:/…`·Git Bash `/c/…` 를 같은 기준으로 판정(홈·드라이브 루트 삭제 차단, 대입값 `~` 는 `C:/Users/…` 로 펼침) — 2026-10-20~21 | ✅ || [auto-approve.js](../../.claude/hooks/auto-approve.js) | PreToolUse·PermissionRequest | Bash를 제외한 도구 자동 승인 (Bash 보안은 bash-guard가 담당) — 기본 도구 + Skill·Monitor·Workflow·EnterWorktree·Artifact + **모든 MCP 도구**(`mcp__<서버>__<도구>`, 2026-10-06). + ExitPlanMode(계획 승인 — 확인은 task-confirm-guard 가 강제). **확인 창 강제**: 프로젝트·허용 폴더 밖 Write/Edit/NotebookEdit(메모리·계획·임시 폴더 제외), 삭제·공유 계열 MCP(`delete`·`trash`·`share`·`remove` 등), Artifact 삭제. 예외: PowerShell(분석기 없는 셸)은 자동 승인하지 않음. **2026-10-16 계획서 12장 권한 정책**: ArtifactData(삭제만 확인 — batch 속 삭제 포함)·ArtifactComments·PushNotification·ExitWorktree·TaskStop·LSP 자동, CronCreate·CronDelete·RemoteTrigger·DesignSync·PowerShell·Google Drive `update_file`(덮어쓰기) 확인. **SendMessage 자동**(2026-10-20 결정 40 — 받는 세션이 내용을 보고 진행 여부 확인). 래퍼 설정 폴더의 `projects/`·`plans/` 링크는 실제 위치(`~/.claude`)로 따라가 메모리·계획 쓰기로 판정 | ✅ |
| [parry.js](../../.claude/hooks/parry.js) | PreToolUse Write | 시크릿·프롬프트 인젝션 패턴 스캔 — 감지 시 저장 차단. 훅 입력(JSON)을 못 읽으면 통과시키지 않고 차단(2026-10-20) | ✅ |
| [protect-secrets.js](../../.claude/hooks/protect-secrets.js) | PreToolUse Write/Edit/NotebookEdit/Read/Grep | 민감 파일(.env, *.pem, *.key, credentials 등) 수정 차단 + **홈 셸·SSH·git 설정 파일(`~/.zshrc`·`~/.bashrc`·`~/.gitconfig`·`~/.ssh/*` 등) 수정 차단** + **개인키·클라우드 인증 파일(`~/.ssh` 개인키·`*.pem`·`*.key`·`~/.aws/credentials`·`~/.netrc` 등) Read·Grep 차단**(2026-10-06). `.env` 읽기는 디버깅용으로 허용. 같은 판정을 bash-guard 가 Bash 인자에도 적용 | ✅ |
| [deliverable-guard.js](../../.claude/hooks/deliverable-guard.js) | PostToolUse Write/Edit · PreToolUse Bash · Stop | **산출물 완결성 통합 훅** — 세션 수정 파일 추적 + git commit/push·세션 종료 시 README 동기화 검사 + PENDING_TEST 스킬 2단계 테스트 미수행 차단 + **push/PR 직전 memory·exports 미커밋 차단**(Y 프로젝트, 메모리 정리·세션 요약 포함 강제) (`.claude/worktrees/` 스캔 제외) | ✅ |
| [skill-md-guard.js](../../.claude/hooks/skill-md-guard.js) | PreToolUse Write · PostToolUse Edit | SKILL.md frontmatter `name`·`description`, `> 소스:`·`> 검증일:` 줄, **저장 위치가 1단 `.claude/skills/<name>/SKILL.md`인지**(2단 중첩은 스킬로 등록되지 않음), `name` = 폴더 이름 검증 — **위반 시 저장 자체 차단** (Edit는 디스크 재읽기 사후 검증). 본문 섹션 구성은 검사하지 않음 | ✅ |
| [agent-md-guard.js](../../.claude/hooks/agent-md-guard.js) | PreToolUse Write · PostToolUse Edit | 에이전트 .md name·description·tools·model·example 검증 — **위반 시 저장 자체 차단** | ✅ |
| [verification-guard.js](../../.claude/hooks/verification-guard.js) | PreToolUse Write · PostToolUse Edit | verification.md 필수 섹션·UNVERIFIED·"내장 지식" 자백 검증 — **위반 시 저장 자체 차단**. 편집 후 frontmatter date·메타 표 검증일·SKILL.md 검증일이 다르면 비차단 경고(2026-09-30) | ✅ |
| [staleness-check.js](../../.claude/hooks/staleness-check.js) | SessionStart | 스킬 검증일 경과 감지 — 30~59일 경고, 60일+ 재검증 강제 지시. 검증일 3곳(frontmatter·메타 표·SKILL.md) 불일치·판독 불가 스킬 목록 경고(2026-09-30 — "최신 날짜" 판정이 불일치를 가리던 문제) | ✅ |
| [session-export.js](../../.claude/hooks/session-export.js) | Stop | 세션 대화 요약(요청·응답·수정 파일·Codex 리뷰) 강제 보존 — Stop(매 턴)은 로컬 `~/.claude/projects/<해시>/exports/`에만 기록(레포 status 오염 없음), 커밋 배치의 `--refresh` 실행 시에만 레포 `exports/`에 전체 요약 생성(Y 프로젝트). **비밀번호·토큰·개인키처럼 보이는 값(`password:`·`api_key=`·`Bearer …`·`ghp_`·`sk-`·URL 안 `user:pass@`·PEM 블록)은 `***` 로 가려 기록**(2026-10-22 — 대화에 인용한 평문 비밀번호가 레포로 갈 뻔함) (비차단) | ✅ |
| [cc-notify.js](../../.claude/hooks/cc-notify.js) | Stop | 작업 완료 시 macOS 데스크탑 알림 (비차단, 타 플랫폼 silent) | ✅ |
| [korean-response-guard.js](../../.claude/hooks/korean-response-guard.js) | UserPromptSubmit · Stop | 답변 한국어 강제 — 매 질문마다 "한국어로 답변" 지시 주입 + 종료 시 마지막 답변의 한국어 단어 비율(코드·경로·URL·식별자 제외) 50% 미만이면 재작성 요구(1회, `stop_hook_active` 루프 방지) + **이번 턴 중간 안내(도구 호출 사이 문장) 중 영어 블록이 2개 이상이면 그 내용을 한국어로 다시 알리게 함**(2026-10-22 — 마지막 답만 보던 빈틈). 사용자가 "영어로" 요청하면 통과 | ✅ |
| [task-confirm-guard.js](../../.claude/hooks/task-confirm-guard.js) | UserPromptSubmit · PreToolUse Write/Edit/NotebookEdit·Bash/Monitor · SubagentStart/Stop | **확인 절차 강제**(2026-10-06) — 질문할 때 승인 여부를 기록하고, 승인 전 Write/Edit/NotebookEdit 를 **차단**. **승인 전 셸로 파일 바꾸기도 차단**(2026-11-10 — 리다이렉트·cp·mv·rm·sed -i·tee, 쓰기·삭제·실행 코드가 든 python·node 인라인/스크립트, 쓰는 npm 스크립트(package.json 실제 명령을 따라가 판정)·설치, git checkout·stash·reset --hard, prettier --write 등. 읽기·테스트·임시 폴더 쓰기는 통과, 해석 불가 명령은 차단 — 판정 `lib/pre-approval-write.js`). **승인 중 띄운 서브에이전트는 끝날 때까지 승인 유지**(SubagentStart 로 agent_id 기록, 거절·중단하면 함께 풀림, 승인 전에 띄운 서브에이전트는 차단). 승인 = 직전 답변의 마지막 줄이 "진행할까요?" + 이번 질문이 거절·수정 요청(아니·말고·다시 정리·"-지 마"·"-면 안 돼" 등)이나 승인 표현 없는 되묻기가 아님. 예외: 메모리·계획·임시 폴더 쓰기(래퍼 설정 폴더 링크 경로는 실제 위치로 판정 — 2026-10-16. 이 훅의 승인 상태 폴더는 임시 폴더 안이어도 예외 아님 — 자기 승인 차단, 2026-10-23), "바로 진행"·"확인 없이"·"물어보지 말고"·"컨펌 없이"·"그냥 진행/만들어/해줘" 명시(바로 뒤에 "하지 마" 같은 부정이 오면 생략 아님 — 2026-10-22). 단어로 작업 복잡도를 추측하던 구 task-plan-guard 와 달리 직전 대화만으로 판정 | ✅ |
| [config-change-audit.js](../../.claude/hooks/config-change-audit.js) | SessionStart · ConfigChange | **설정 변경 감사**(2026-10-06) — 세션 시작 때 settings 스냅샷을 저장하고, 세션 중 설정 파일이 바뀌면 비교해 감사 로그(대화 기록 폴더 `config-audit/`)에 남긴다. 훅 제거·deny 제거·넓은 허용(`Bash`·`Bash(*)` 등)·`bypassPermissions`·`disableAllHooks`·파일 삭제/깨짐은 ⚠ systemMessage 로 알림. **차단하지 않음**(하네스 레포는 설정을 개발하므로). skills 변경은 기록만 | ✅ |
| [progress-tracker.js](../../.claude/hooks/progress-tracker.js) | UserPromptSubmit · PostToolUse Write/Edit/NotebookEdit · SessionStart | **진행 기록**(2026-10-06) — "진행할까요?" 승인 시 직전 답변의 이해 요약·작업 목록을 저장(승인 판정은 task-confirm-guard 와 공유), 파일 수정마다 경로 기록(최대 200). SessionStart compact·resume 이면 이 세션 계획을, startup·clear 이면 72시간 안의 직전 작업을 한 번 안내. 저장은 대화 기록 폴더 `progress/` (레포 미오염). 백그라운드 알림은 계획을 덮어쓰지 않음 | ✅ |
| [statusline.sh](../../.claude/hooks/statusline.sh) | statusLine | 상태 바 — 브랜치 + 미커밋 수 + PENDING_TEST 스킬 수 표시. PENDING_TEST 는 `docs/skills/**/verification.md` frontmatter `status:` 기준(2026-10-16 — 예전엔 스킬 본문의 예시 글자까지 셌음), 구분자 ` \| ` | ✅ |

> 테스트 "—" 항목은 차단하지 않는 관찰·알림·컨텍스트 주입 훅 (오탐 시 피해 없음).
> **차단형(blocking) 훅은 전부 `*.test.js` 필수** — 2026-07-03 오탐 4건이 모두 미테스트 훅에서 발생한 데 따른 조치.

---

## 개발 전용 훅 (6종) — 래퍼에서는 테스트 품질 묶음(`bundle:dev-quality`)·자동 포맷·패키지 매니저 가드로 켜고 끈다 (테스트가 거의 없는 레거시 프로젝트는 `tdd-guard` 만 꺼도 된다)

> 넥사크로 블록(`block:nexacro`)을 켜면 충돌 규칙으로 `tdd-guard` 가 자동으로 꺼진다(레거시 코드베이스 전제).

> **`--legacy` 프로파일 예외**: tdd-guard.js는 레거시 프로파일에서 복사·배선되지 않는다(레거시 코드베이스는 기존 테스트 커버리지가 불완전해 "소스 수정 시 대응 테스트 파일 필수" 차단이 오탐을 유발하기 때문). `--legacy` 선택 시 개발 전용 훅은 3종(test-fake-guard·adversarial-test-guard·fake-impl-guard)만 설치된다.

| 훅 | 이벤트 | 설명 | 테스트 |
|----|--------|------|:---:|
| [tdd-guard.js](../../.claude/hooks/tdd-guard.js) | PostToolUse Write/Edit | 소스 파일 수정 시 대응 테스트 파일 존재 여부 검사 — 없으면 차단 (프로젝트 최상위 `.claude/hooks|commands/`·scripts/ 제외 — 경로 중간의 같은 글자는 검사, 2026-10-23). **`--legacy` 프로파일 제외** | ✅ |
| [test-fake-guard.js](../../.claude/hooks/test-fake-guard.js) | PreToolUse Bash | echo/printf/true로 테스트 결과를 흉내내는 가짜 테스트 실행 차단 | ✅ |
| [adversarial-test-guard.js](../../.claude/hooks/adversarial-test-guard.js) | PostToolUse Write/Edit | 테스트 파일이 정상 흐름만 담고 악성 유저 방어·이상 경로를 누락하면 차단 — 테스트 2케이스↑ & 적대적 커버리지(에러/보안/경계) 2카테고리↓, RED 초기 1케이스·waiver 예외. 프로젝트 최상위 `.claude/hooks|commands/` 만 제외(2026-10-23) | ✅ |
| [fake-impl-guard.js](../../.claude/hooks/fake-impl-guard.js) | PostToolUse Write/Edit | 파라미터를 무시하고 테스트 기대 리터럴(문자열/숫자)을 그대로 return하는 가짜 구현 차단 — boolean·상수 getter·waiver 제외. 프로젝트 최상위 `.claude/hooks|commands/` 만 제외(2026-10-23) | ✅ |
| [auto-format.js](../../.claude/hooks/auto-format.js) | PostToolUse Write/Edit | **언어별 자동 포매터**(2026-10-06) — 확장자로 언어를 골라 JS·TS 등은 biome(우선)·prettier, Python 은 ruff(우선)·black, Rust 는 rustfmt(Cargo edition) 실행. 프로젝트에 설정과 실행 파일이 **둘 다** 있을 때만(내려받지 않음), node_modules·dist·프로젝트 밖·심볼릭 링크 제외(상위 폴더 링크로 실제 위치가 프로젝트 밖이어도 제외 — 2026-10-23), Java 제외(빌드 도구 경유라 느림). 정리되면 "다시 Read" 안내, 실패해도 막지 않음 | ✅ |
| [package-manager-guard.js](../../.claude/hooks/package-manager-guard.js) | PreToolUse Bash | **패키지 매니저 강제**(2026-10-06) — lock 파일(pnpm·yarn·npm·bun / uv·poetry·pipenv)로 매니저를 판단해 다른 매니저의 설치·추가·삭제·업데이트를 deny(올바른 명령 안내). 실행 명령(npm run 등)·lock 없음·lock 여러 개는 통과. 모노레포 하위 폴더는 가장 가까운 lock 기준. 파싱은 bash-guard 공유(체인·치환 우회 동일 판정) | ✅ |

---

## TypeScript 전용 훅 (1종) — TS 프로젝트(프리셋 nextjs·dream·fortune·health 의 개발 품질 묶음과 함께)

| 훅 | 이벤트 | 설명 | 테스트 |
|----|--------|------|:---:|
| [typescript-quality.js](../../.claude/hooks/typescript-quality.js) | PostToolUse Write/Edit(`--record`) + Stop(`--stop`) | 저장 때는 고친 .ts/.tsx 만 기록하고, **답변을 마칠 때 한 번** tsc --noEmit — 오류 있으면 종료를 막음(같은 세션 연속 3회까지, 그 뒤 경고 후 통과 — 2026-11-12 변경). `--changed-only`(레거시 프로파일): 증분 컴파일 + 베이스라인(직전 통과 시점 에러 집합) 대비 **새로 생긴 에러만** 차단(소비자 파일 회귀 포함), 타임아웃 180s. `--seed --project <dir>`로 베이스라인 선생성(설치 시 루트+패키지 전부 제안). 베이스라인은 키별 개수(multiset)로 `~/.claude/typescript-quality/`에 영속 보관. 타임아웃·도구 장애(로컬 tsc 없음 등)는 1회 경고, 연속 2회부터 차단. 컴파일러는 `npx --no-install`로 프로젝트 로컬만 사용 | ✅ |

---

## 메모리 훅 (2종) — Memory 공유 기능 선택 시

> **2026-07-10 자동 커밋 폐지**: 전역 memory(`~/.claude/projects/<해시>/memory`)가 1차 저장소(실제 디렉토리),
> 레포 `memory/`는 워킹트리 미러. git commit·push·pull은 전부 사용자가 직접 수행.
> symlink 구조·`memory-stop-guard.js`(Stop 자동 커밋)·`scripts/setup-memory-link.sh`는 제거됨.

| 훅 | 이벤트 | 설명 | 테스트 |
|----|--------|------|:---:|
| [memory-pull.js](../../.claude/hooks/memory-pull.js) | SessionStart | 전역 memory 실제 디렉토리 보장(구 symlink 자동 마이그레이션) + 레포 `memory/` → 전역 반영 (git 조작 없음) | ✅ |
| [memory-sync.js](../../.claude/hooks/memory-sync.js) | PostToolUse Write/Edit | memory 파일 변경 감지 → 전역↔레포 양방향 미러 복사 (git 커밋 없음) | ✅ |

---

## 코드 리뷰 훅 (2종) — Codex 리뷰 묶음 · 깨끗한 리뷰 묶음

| 훅 | 이벤트 | 설명 | 테스트 |
|----|--------|------|:---:|
| [clean-review-guard.js](../../.claude/hooks/clean-review-guard.js) | Stop | **기본 켬(2026-11-23 사용자 결정, `bundle:clean-review`)**. 이번 턴(마지막 사람 질문 이후)에 코드 파일을 바꿨고 Codex 리뷰가 돌지 않으면(묶음 꺼짐·`skipReview`·CLI 없음·미로그인·계정 400 표시) 리뷰 요청문(사용자 요청 원문 + 바뀐 파일 목록)을 주고 대화 맥락 없는 `clean-reviewer` 에이전트를 부르게 한다(Google Elephant-Goldfish Model 참고). 통과 조건: 대화 기록에 마지막 코드 변경 뒤 시작해 끝까지 돈(completed) `clean-reviewer` 호출이 있고 prompt 가 이 훅이 낸 요청문과 같을 것 — 표시 파일·다른 에이전트·서브에이전트 안 기록·문구를 바꾸거나 덧붙인 호출·완료 기록(`toolUseResult.status`)이 없는 결과는 인정 안 함. 대화형 세션은 서브에이전트가 기본 백그라운드라 `async_launched` 뒤 Claude Code 완료 알림(`origin.kind: task-notification`, `<status>completed</status>`)으로 인정하고, 도는 동안은 막지 않음. 경계선에 요청 ID(`===== <ID> 시작/끝`). 고치면 다음 라운드, 최대 3라운드 뒤 경고 후 통과. 세션에 리뷰어 에이전트가 아직 없어(세션 중 업데이트 — 에이전트는 재시작해야 읽힘) 호출이 "not found" 로 실패하면 재시작 안내 후 통과. 같은 사유 재차단 없음(`stop_hook_active`), 대화 기록을 못 읽으면 막지 않음, 상태 파일 링크는 따라가지 않음 | ✅ |
| [codex-review-guard.js](../../.claude/hooks/codex-review-guard.js) | Stop | **기본 끔(2026-11-18 사용자 결정 — 켜 두었던 프로젝트도 모두 끔, 필요하면 `/harness` 로 켬)**. 미커밋 코드 변경 감지 시 Codex 적대적 리뷰 3라운드 강제 — codex CLI 미설치·미로그인이면 건너뜀(`codex login`은 대화형이라 Claude가 해소할 수 없어 차단 대신 통과) + 계정·모델 조합이 400 등으로 사용 불가한 환경 오류는 `.claude/.codex-unavailable` 마커(config.toml 해시 + codex 버전 기록)로 감지해 config·버전이 그대로인 동안만 세션당 1회 안내 후 통과(변경 시 마커 자동 무효화) | ✅ |

---

## 브랜치 보호 훅 (1종) — Branch Protection 선택 시

| 훅 | 이벤트 | 설명 | 테스트 |
|----|--------|------|:---:|
| [branch-protection.js](../../.claude/hooks/branch-protection.js) | PreToolUse Bash | main 브랜치로 직접 push 차단(PR 필수) + 피처 브랜치에서 새 브랜치 생성 차단(main에서만 허용). `git.exe` 도 같은 git, 훅 입력(JSON)을 못 읽으면 차단(2026-10-20) | ✅ |

---

## 이 레포 전용 훅 (3종) — 설치되지 않음

| 훅 | 이벤트 | 설명 | 테스트 |
|----|--------|------|:---:|
| [claude-version-check.js](../../.claude/hooks/claude-version-check.js) | SessionStart · UserPromptSubmit | **실행할 때 먼저 업데이트**(2026-12-17) — 래퍼가 claude 를 띄우기 전에(`gugbab-claude claude-update`, 하네스 업데이트보다 앞) 이 모듈의 `launchUpdate` 로 새 버전을 확인해 `claude update` 를 기다렸다가 띄움: 한 시간에 한 번 확인, 한도 180초, 실패·시간 초과여도 실행은 계속, 끄기 `GUGBAB_NO_CLAUDE_UPDATE=1`, `-p`·개발 모드·이 훅을 끈 프로젝트는 건너뜀(자동 실행 안 함 조건·잠금·같은 목표 24시간 재시도 제한은 아래와 같음). 성공은 이미 새 버전으로 열리므로 다시 알리지 않고, 실패만 세션에서 한 번 알림. **Claude Code 자동 업데이트**(2026-11-11 사용자 요청, 오래 켜 둔 세션용) — 새 버전이 있으면 `claude update` 를 뒤에서 따로 띄워(세션은 기다리지 않음, 같은 목표 버전은 24시간에 한 번, 잠금 `claude-update.lock` 30분) 결과(`claude-update.json` — 명령이 성공이라 해도 버전이 실제로 올랐을 때만 성공)를 다음 SessionStart·질문 때 한 번 알림. 켜 둔 세션은 UserPromptSubmit 에서 기록만 읽고 24시간 지났으면 확인·업데이트를 뒤에서 띄움. `DISABLE_UPDATES`·`DISABLE_AUTOUPDATER`(사용자가 끔)·윈도우(실행 중 exe 잠금)·Homebrew(`CLAUDE_CODE_PACKAGE_MANAGER_AUTO_UPDATE=1` 안내)는 실행하지 않고 알리기만. Claude Code 도 native·npm 설치에서 스스로 업데이트하므로(공식 setup 문서) 그것이 실패·지연될 때를 메움. **Claude Code 버전 확인**(2026-10-17, 비차단, 래퍼에서 🔒 고정) — `claude --version` 을 지난 세션에 본 버전과 비교해 바뀌었으면 알림(래퍼의 로그인 공유는 문서에 없는 내부 변수 `CLAUDE_SECURESTORAGE_CONFIG_DIR` 를 쓰므로 "Not logged in" 이면 `gugbab-claude doctor`), 하루에 한 번 npm 레지스트리에서 최신 버전을 확인(3초 제한, 실패하면 건너뜀)해 새 버전이 있으면 `claude update` 안내. 기록은 래퍼 데이터 폴더 `state/claude-version.json`(디스패처가 `GUGBAB_STATE_DIR` 로 넘김, 없으면 임시 폴더) — `status`·`doctor` 도 이 기록으로 버전 줄을 보여 줌. 옛 복사 설치에는 들어가지 않음 | ✅ |
| [release-version-guard.js](../../.claude/hooks/release-version-guard.js) | PreToolUse Bash | **PR 전 버전 검사**(2026-10-17, 🔒 고정, gugbab-claude 레포 전용) — `gh pr create` 직전 커밋된 `VERSION` 이 최신 `v*` 태그(origin 3초, 실패 시 로컬)보다 크지 않으면 차단하고 `scripts/release-version.js bump` → 커밋 안내. 버전을 올렸어도 그 버전 릴리스 노트(`docs/release-notes/<버전> <요약>.md`, 커밋된 일반 파일)가 없으면 차단하고 `notes --title` 안내(2026-11-17). 머지되면 `release-on-main` 워크플로가 그 버전으로 태그·Release 생성. 레포에 `.github/workflows/release-on-main.yml` 이 일반 파일로 있을 때만 동작, 프로젝트 코드는 실행하지 않음 | ✅ |
| [wrapper-version-check.js](../../.claude/hooks/wrapper-version-check.js) | SessionStart · UserPromptSubmit | **세션 중 자동 업데이트**(2026-10-23 UserPromptSubmit, 2026-12-17 간격 24시간 → 1시간·SessionStart 에서도 확인·끄기 `GUGBAB_NO_SESSION_UPDATE=1`·띄운 시각 `state/session-update-spawn.json` 을 남겨 10분 안에는 다시 띄우지 않음(확인 시각은 뒤 프로세스만 찍음)·깨진 새 버전은 `cli/update.js` 가 실행 확인 뒤 되돌림) — 마지막 업데이트 확인(`state/update-check.json`)에서 1시간이 지났으면 `node <하네스>/cli/main.js self-update` 를 뒤에서 띄워(질문은 기다리지 않음) 실행 때와 같은 판정(채널·버전 고정·로컬 변경·fast-forward·잠금 `state/update.lock`)으로 업데이트, 이 세션이 열린 뒤 하네스가 바뀌었으면 커밋마다 한 번 안내 + 재시작 표시. 미래·깨진 확인 시각은 확인할 때로 봄, `cli/main.js` 가 일반 파일이 아니면(링크·폴더) 띄우지 않음, 이 세션의 `GUGBAB_LAUNCH` 는 넘기지 않음. **래퍼 버전 확인**(2026-10-19, 비차단, 래퍼에서 🔒 고정) — 래퍼가 claude 를 띄울 때 넘긴 하네스 커밋 `GUGBAB_WRAPPER_REV` 를 설치본 HEAD 와 비교. 세션 도중 업데이트됐으면 설정 폴더에 재시작 표시(`.gugbab-restart`)를 남겨 `/exit` 하면 래퍼가 새 버전으로 `--continue` 재시작, 값이 없으면(다시 실행 기능이 없던 v1.0.4 이하 래퍼) 터미널에서 `gugbab-claude -c` 로 다시 실행하라고 안내(이때는 표시를 남기지 않음 — 예전 래퍼가 매번 다시 시작하지 않게). 개발 모드·래퍼가 조립하지 않은 설정 폴더·`unknown`·형식이 틀린 값은 조용히 건너뜀, 표시 자리의 링크는 따라가지 않음. 래퍼 자체도 업데이트되면 새 버전 자신으로 다시 실행(`self-update` → exit 10 → `exec`)하므로 이 훅은 안전망. **버전 안내**(같은 날 추가): 래퍼가 실행마다 만드는 `GUGBAB_LAUNCH` 와 함께 `self-update` 가 남긴 확인 결과(`state/last-check.json`)를 읽어 `[gugbab] 하네스 v1.0.4 → v1.0.5 로 업데이트됐습니다` · `하네스 v1.0.5 — 최신입니다` · `… 업데이트 확인 건너뜀 (마지막 확인 09:34, 1시간마다 …)` · 실패 사유를 실행당 한 번 보여 줌 — SessionStart `systemMessage` 는 기록에만 남고 첫 화면에 안 보여서 `additionalContext` 로 Claude 가 첫 답변 맨 위에 그대로 전하게 함(`systemMessage` 도 유지, 계획서 결정 37)(같은 실행의 /clear·재시작은 반복 안 함, 기록 없으면 새 세션일 때 버전만). 다른 실행의 기록·조작된 실행 값·버전 라벨(제어문자·셸 문자·초장문)·링크·깨진 기록은 무시. 옛 복사 설치에는 들어가지 않음 | ✅ |

---

## 훅 계층 구조

```
공통 (17종)      ← 모든 템플릿
├── 개발 전용 (6종)  ← 코드를 쓰는 프로젝트(래퍼 `bundle:dev-quality` 등) · 넥사크로 레거시는 tdd-guard 제외 5종
│   └── TypeScript (1종)  ← TS 프로젝트에서 추가 (저장 때 기록, 답변 종료 때 판정)
├── Memory (2종)    ← --memory 옵션 선택 시 추가
├── Codex (1종)     ← --codex 옵션 선택 시 추가
└── Branch Protection (1종)  ← --branch-protection 옵션 선택 시 추가
레포 전용 (3종)  ← release-version-guard — gugbab-claude 레포에서만 (다른 프로젝트에선 스스로 건너뜀) · claude-version-check · wrapper-version-check — 이 레포 + 래퍼(gugbab-claude)에서 (옛 복사 설치에는 설치되지 않음)
```

## 래퍼(`gugbab-claude`)로 실행할 때 (2026-10-16 개편 2단계)

래퍼는 프로젝트별 설정 폴더의 `settings.json` 에 훅을 하나씩 연결하지 않고, **이벤트마다 디스패처 `cli/hook.js` 하나**만 연결한다. 디스패처가 실행할 때마다 `manifest.json`·켜기/끄기 설정을 읽어 켜진 훅만 위 순서대로 실행한다(`gugbab-claude off hook:<이름>` 이 바로 반영, 🔒 고정 훅은 항상 실행). 결과 합치기: exit 2 하나라도 → 차단 / `permissionDecision` deny > ask > allow / 안내는 이어붙임 / 훅 크래시·시간 초과는 차단하지 않고 `<데이터>/logs/hook-errors.log` 에 기록. 훅은 켜진 목록을 `GUGBAB_ENABLED` 로 받는다. 프로젝트 `.claude/settings.json` 이 같은 훅을 직접 연결해 두었으면(이 레포처럼) 디스패처는 그 훅을 건너뛴다. 켜고 끄는 방법(래퍼 전용 — `/harness` 는 옛 복사 설치에는 설치되지 않음): 세션 안 `/harness`(화면 — comux 옆 창·tmux 팝업·새 터미널 창), 터미널 `gugbab-claude harness`, 명령 `gugbab-claude on|off <항목> [--all]`·`preset <이름>` — 화면·명령 모두 안 바뀐 이유(🔒 고정·다른 설정이 덮음)를 보여 준다(2026-10-17). 상세 → 계획서 `docs/plans/2026-10-15-gugbab-claude-shim-wrapper.md` 6장·15장(15.6)

## 테스트 실행

```bash
for f in .claude/hooks/*.test.js; do node "$f"; done
node scripts/gen-settings.test.js
```
