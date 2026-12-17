#!/usr/bin/env node
/**
 * claude-version-check.test.js
 * 실행: node .claude/hooks/claude-version-check.test.js
 *
 * 3계층: 정상(첫 기록은 조용히 저장, 버전 바뀌면 안내, 더 높은 최신이면 안내, 하루 한 번만 조회·캐시로 안내 유지,
 *          실제 훅 프로세스 출력 형식) / 악성·우회(기록 파일 링크·배열·깨진 JSON·초대용량, 버전 문자열에 셸·제어문자·초장문,
 *          레지스트리 HTML·거대 응답·이상한 version, 상태 폴더 위치 조작) / 이상·경계(claude 실행 실패, 오프라인·느린 응답
 *          타임아웃, 상태 폴더 쓰기 불가, 시계가 과거로, SessionStart 아닌 이벤트·깨진 stdin, 4초 상한, 절대 exit 2 없음)
 */
const { spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const http = require('http')
const HOOK = path.join(__dirname, 'claude-version-check.js')
const { checkClaudeVersion, readClaudeVersionState, parseVersion, cmpVer } = require('./claude-version-check.js')

let passed = 0, failed = 0
const check = (desc, cond, detail) => {
  console.log(`  ${cond ? '✅' : '❌'} ${desc}${cond ? '' : ` → FAIL ${detail !== undefined ? JSON.stringify(detail).slice(0, 400) : ''}`}`)
  cond ? passed++ : failed++
}
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cvc-'))
let n = 0
const dir = () => { const d = path.join(base, `s${++n}`); fs.mkdirSync(d, { recursive: true }); return d }
const exec = (v) => () => `${v} (Claude Code)\n`
const fetchOf = (v) => async () => v
const DAY = 24 * 60 * 60 * 1000
const T0 = Date.parse('2026-10-17T00:00:00Z')

// 가짜 claude 실행 파일
const IS_WIN = process.platform === 'win32'
const { trySymlink } = require('./lib/testfs')
let skipped = 0
const skip = (desc, why) => { console.log(`  ⚠️ 건너뜀: ${desc} — ${why}`); skipped++ }
function fakeClaude(out, code = 0, dirPath = base) {
  if (IS_WIN) {
    // 윈도우는 sh 를 못 돌린다 — npm 설치와 같은 .cmd 래퍼가 node 스크립트를 부르는 모양으로 만든다
    const js = path.join(dirPath, `claude-${++n}.js`)
    fs.writeFileSync(js, `process.stdout.write(${JSON.stringify(out + '\n')}); process.exit(${code})\n`)
    const f = js.replace(/\.js$/, '.cmd')
    fs.writeFileSync(f, `@node "%~dp0${path.basename(js)}" %*\r\n`)
    return f
  }
  const f = path.join(dirPath, `claude-${++n}.sh`)
  fs.writeFileSync(f, `#!/bin/sh\nprintf '%s\\n' '${out.replace(/'/g, "'\\''")}'\nexit ${code}\n`)
  fs.chmodSync(f, 0o755)
  return f
}
// 훅 프로세스 실행 (비동기 — 같은 프로세스의 로컬 http 서버가 응답할 수 있게)
// 2026-11-12: 훅이 기본 상태 폴더(os.tmpdir()/gugbab-claude-state)로 떨어지는 경로가 있어, 시험의 가짜 claude(2.1.296)가
// 실제 기록을 더럽히고 진짜 세션에 "자동 업데이트 실패"를 띄운 일이 있었다 → 훅 실행은 항상 격리된 TMPDIR 로
const SANDBOX_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cvc-tmpdir-'))
const REAL_DEFAULT_DIR = path.join(os.tmpdir(), 'gugbab-claude-state')
const snapReal = () => { try { return fs.readdirSync(REAL_DEFAULT_DIR).map((n) => n + ':' + fs.statSync(path.join(REAL_DEFAULT_DIR, n)).mtimeMs).sort().join('|') } catch { return 'none' } }
const REAL_BEFORE = snapReal()
function runHook(input, env = {}) {
  return new Promise((resolve) => {
    const started = Date.now()
    const p = spawn(process.execPath, [HOOK], { env: { ...process.env, TMPDIR: SANDBOX_TMP, TEMP: SANDBOX_TMP, TMP: SANDBOX_TMP, ...env } }) // PATH 를 바꾼 시험에서도 node 를 찾도록
    let out = '', err = ''
    p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { err += d })
    const killer = setTimeout(() => p.kill('SIGKILL'), 10000)
    p.on('close', (code) => {
      clearTimeout(killer)
      let ctx = null, ev = null
      try { const j = JSON.parse(out); ctx = j.hookSpecificOutput.additionalContext; ev = j.hookSpecificOutput.hookEventName } catch { /* 없음 */ }
      resolve({ code, ctx, ev, out: out.trim(), err, ms: Date.now() - started })
    })
    p.stdin.end(typeof input === 'string' ? input : JSON.stringify(input))
  })
}
function server(handler) {
  return new Promise((resolve) => {
    const s = http.createServer(handler)
    s.listen(0, '127.0.0.1', () => resolve({ s, url: `http://127.0.0.1:${s.address().port}/latest` }))
  })
}

;(async () => {
  console.log('\n[정상] 모듈 — 기록·변경 안내·최신 안내·하루 한 번 조회')
  {
    const d = dir()
    let r = await checkClaudeVersion({ stateDir: d, now: T0, exec: exec('2.1.296'), fetchLatest: fetchOf('2.1.296') })
    check('첫 실행: 안내 없음, 지금 버전 기록', r.messages.length === 0 && r.current === '2.1.296' && readClaudeVersionState(d).lastSeen === '2.1.296', r)
    r = await checkClaudeVersion({ stateDir: d, now: T0 + 1000, exec: exec('2.1.300'), fetchLatest: async () => { throw new Error('하루 안에는 조회하면 안 됨') } })
    check('버전이 바뀌면 "A → B" 안내 + doctor 안내', r.changed && /2\.1\.296 → 2\.1\.300/.test(r.messages[0]) && /gugbab-claude doctor/.test(r.messages[0]), r)
    check('하루 안에는 레지스트리를 다시 조회하지 않음(예외 없이 통과)', r.current === '2.1.300', r)
    r = await checkClaudeVersion({ stateDir: d, now: T0 + 2000, exec: exec('2.1.300'), fetchLatest: fetchOf('9.9.9') })
    check('같은 버전이면 변경 안내 없음', !r.changed && r.messages.length === 0, r)
  }
  {
    const d = dir()
    let calls = 0
    const f = async () => { calls++; return '2.2.0' }
    let r = await checkClaudeVersion({ stateDir: d, now: T0, exec: exec('2.1.296'), fetchLatest: f })
    check('더 높은 최신이 있으면 claude update 안내', r.newer && /새 버전 2\.2\.0 .*지금 2\.1\.296.*claude update/.test(r.messages.join('\n')), r)
    r = await checkClaudeVersion({ stateDir: d, now: T0 + 3 * 60 * 60 * 1000, exec: exec('2.1.296'), fetchLatest: f })
    check('같은 날엔 캐시된 최신으로 안내 계속, 조회는 1번만', r.newer && calls === 1, { calls, r })
    r = await checkClaudeVersion({ stateDir: d, now: T0 + DAY + 1, exec: exec('2.1.296'), fetchLatest: f })
    check('하루가 지나면 다시 조회', calls === 2, calls)
    const st = readClaudeVersionState(d)
    check('readClaudeVersionState summary 에 최신 있음 표시', /Claude Code 2\.1\.296 \(최신 2\.2\.0 있음/.test(st.summary), st)
    r = await checkClaudeVersion({ stateDir: d, now: T0 + DAY + 2, exec: exec('2.2.0'), fetchLatest: f })
    check('업데이트해서 최신과 같아지면 최신 안내는 없음', !r.newer && r.changed, r)
    check('summary "(최신)"', /\(최신\)$/.test(readClaudeVersionState(d).summary), readClaudeVersionState(d))
  }
  check('parseVersion 정상', parseVersion('2.1.296 (Claude Code)') === '2.1.296' && parseVersion('2.1.296') === '2.1.296')
  check('cmpVer 숫자 비교(2.10.0 > 2.9.9)', cmpVer('2.10.0', '2.9.9') > 0 && cmpVer('1.0.0', '1.0.0') === 0)

  console.log('\n[정상] 훅 프로세스 — 가짜 claude + 로컬 레지스트리')
  {
    const { s, url } = await server((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ version: '2.3.0' })) })
    const d = dir()
    const env = { GUGBAB_STATE_DIR: d, GUGBAB_CLAUDE_BIN: fakeClaude('2.1.296 (Claude Code)'), GUGBAB_TEST_NPM_LATEST_URL: url }
    let r = await runHook({ hook_event_name: 'SessionStart', source: 'startup' }, env)
    check('SessionStart: exit 0 + hookSpecificOutput(SessionStart) 로 최신 안내', r.code === 0 && r.ev === 'SessionStart' && /\[claude-version-check\].*새 버전 2\.3\.0/.test(r.ctx), r)
    fs.writeFileSync(path.join(d, 'claude-version.json'), JSON.stringify({ lastSeen: '2.0.0', latest: '2.3.0', latestCheckedAt: Date.now() }))
    r = await runHook({ hook_event_name: 'SessionStart' }, env)
    check('기록이 옛 버전이면 변경 안내', /2\.0\.0 → 2\.1\.296/.test(r.ctx || ''), r)
    s.close()
  }

  console.log('\n[악성] 기록 파일·버전 문자열·응답 조작')
  {
    const d = dir()
    const outside = path.join(base, 'outside.json')
    fs.writeFileSync(outside, JSON.stringify({ lastSeen: '1.0.0' }))
    if (trySymlink(outside, path.join(d, 'claude-version.json'), 'file') === null) {
      skip('기록 파일이 심볼릭 링크', '윈도우 개발자 모드 꺼짐 — 파일 심볼릭 링크 생성 불가(EPERM)')
    } else {
      const r = await checkClaudeVersion({ stateDir: d, now: T0, exec: exec('2.1.296'), fetchLatest: fetchOf(null) })
      check('기록 파일이 링크면 읽지 않음(변경 안내 없음)', !r.changed, r)
      check('링크를 덮어쓰지 않음(밖 파일 그대로)', JSON.parse(fs.readFileSync(outside, 'utf8')).lastSeen === '1.0.0')
    }
  }
  {
    // 하드링크는 윈도우에서도 권한 없이 만들 수 있다 — 밖 파일과 같은 실체를 가리켜도 쓰기(tmp → rename)는 링크만 바꾸고 밖 파일은 그대로
    const d = dir()
    const outside = path.join(base, 'outside-hard.json')
    fs.writeFileSync(outside, JSON.stringify({ lastSeen: '1.0.0' }))
    fs.linkSync(outside, path.join(d, 'claude-version.json'))
    await checkClaudeVersion({ stateDir: d, now: T0, exec: exec('2.1.296'), fetchLatest: fetchOf(null) })
    check('기록 파일이 하드링크여도 밖 파일 내용은 바뀌지 않음', JSON.parse(fs.readFileSync(outside, 'utf8')).lastSeen === '1.0.0')
  }
  for (const [name, content] of [['배열', '[1,2]'], ['깨진 JSON', '{broken'], ['초대용량', JSON.stringify({ lastSeen: '1.0.0', pad: 'x'.repeat(200000) })], ['이상한 lastSeen', JSON.stringify({ lastSeen: '1.0.0; rm -rf ~', latest: '<script>' })]]) {
    const d = dir()
    fs.writeFileSync(path.join(d, 'claude-version.json'), content)
    const r = await checkClaudeVersion({ stateDir: d, now: T0, exec: exec('2.1.296'), fetchLatest: fetchOf(null) })
    check(`기록 파일 ${name} → 무시하고 정상 기록`, !r.changed && readClaudeVersionState(d).lastSeen === '2.1.296', r)
  }
  for (const [name, out] of [['셸 문자', '$(touch /tmp/pwn) (Claude Code)'], ['제어문자', '\u001b[2J2.1.296'], ['초장문', '2.1.296 ' + 'x'.repeat(500)], ['프리릴리스', '2.1.296-beta.1'], ['빈 출력', '']]) {
    const d = dir()
    const r = await checkClaudeVersion({ stateDir: d, now: T0, exec: () => out, fetchLatest: fetchOf('9.9.9') })
    check(`claude --version 출력이 ${name} → 조용히 끝(기록 안 함)`, r.current === null && r.messages.length === 0 && !fs.existsSync(path.join(d, 'claude-version.json')), r)
  }
  for (const [name, v] of [['HTML 문자열', '<html>'], ['프리릴리스', '3.0.0-rc.1'], ['숫자 아님', 'latest'], ['객체', { a: 1 }]]) {
    const d = dir()
    const r = await checkClaudeVersion({ stateDir: d, now: T0, exec: exec('2.1.296'), fetchLatest: fetchOf(v) })
    check(`레지스트리 version 이 ${name} → 최신 안내 없음`, !r.newer && r.latest === null, r)
  }
  {
    const big = await server((req, res) => { res.setHeader('content-type', 'application/json'); res.write('{"version":"9.9.9","pad":"'); for (let i = 0; i < 1200; i++) res.write('x'.repeat(1024)); res.end('"}') })
    const html = await server((req, res) => { res.statusCode = 200; res.end('<html>not json</html>') })
    for (const [name, srv] of [['1MB 초과 응답', big], ['HTML 응답', html]]) {
      const d = dir()
      const r = await runHook({ hook_event_name: 'SessionStart' }, { GUGBAB_STATE_DIR: d, GUGBAB_CLAUDE_BIN: fakeClaude('2.1.296 (Claude Code)'), GUGBAB_TEST_NPM_LATEST_URL: srv.url })
      check(`훅: ${name} → exit 0, 최신 안내 없음`, r.code === 0 && !r.ctx, r)
    }
    big.s.close(); html.s.close()
  }
  {
    const d = dir()
    const r = await runHook({ hook_event_name: 'SessionStart' }, { GUGBAB_STATE_DIR: 'relative/dir', GUGBAB_CLAUDE_BIN: fakeClaude('2.1.296 (Claude Code)'), GUGBAB_TEST_NPM_LATEST_URL: 'http://127.0.0.1:1/x' })
    check('상태 폴더가 상대경로면 쓰지 않고 기본 위치 사용(현재 폴더에 파일 안 만듦)', r.code === 0 && !fs.existsSync(path.join(process.cwd(), 'relative')), r)
    check('격리: 기본 위치로 떨어져도 시험용 TMPDIR 안에만 기록', fs.existsSync(path.join(SANDBOX_TMP, 'gugbab-claude-state', 'claude-version.json')), fs.readdirSync(SANDBOX_TMP))
    void d
  }

  console.log('\n[경계] 실패·오프라인·타임아웃·시계·이벤트')
  {
    const d = dir()
    const r = await checkClaudeVersion({ stateDir: d, now: T0, exec: () => { throw new Error('claude 없음') }, fetchLatest: fetchOf('9.9.9') })
    check('claude 실행 실패 → 조용히 끝', r.current === null && r.messages.length === 0, r)
  }
  {
    const d = dir()
    let calls = 0
    await checkClaudeVersion({ stateDir: d, now: T0, exec: exec('2.1.296'), fetchLatest: async () => { calls++; return null } })
    await checkClaudeVersion({ stateDir: d, now: T0 + 1000, exec: exec('2.1.296'), fetchLatest: async () => { calls++; return null } })
    check('오프라인(조회 실패)이어도 같은 날 다시 조회하지 않음 — 매 세션 지연 방지', calls === 1, calls)
    const r = await checkClaudeVersion({ stateDir: d, now: T0 - DAY, exec: exec('2.1.296'), fetchLatest: async () => { calls++; return '2.5.0' } })
    check('시계가 과거로 가면(now < 기록 시각) 다시 조회', calls === 2 && r.newer, { calls, r })
  }
  {
    const slow = await server((req, res) => { setTimeout(() => { try { res.end(JSON.stringify({ version: '9.9.9' })) } catch { /* 닫힘 */ } }, 8000) })
    const d = dir()
    const r = await runHook({ hook_event_name: 'SessionStart' }, { GUGBAB_STATE_DIR: d, GUGBAB_CLAUDE_BIN: fakeClaude('2.1.296 (Claude Code)'), GUGBAB_TEST_NPM_LATEST_URL: slow.url })
    // 훅 상한은 4초(hardStop) — 시험은 프로세스 기동까지 재므로 윈도우(백신·node 기동 0.5초+)는 여유를 더 둔다. 8초 서버를 기다리지 않는지가 요점 (2026-10-29 lfmall 윈도우 PC 4.5~4.7초)
    const limit = IS_WIN ? 6500 : 4500
    check(`느린 레지스트리 → 상한(${limit}ms) 안에 exit 0, 안내 없음`, r.code === 0 && r.ms < limit && !r.ctx, { ms: r.ms, ctx: r.ctx })
    slow.s.closeAllConnections && slow.s.closeAllConnections(); slow.s.close()
  }
  {
    const ro = dir()
    fs.chmodSync(ro, 0o500)
    const r = await checkClaudeVersion({ stateDir: path.join(ro, 'sub'), now: T0, exec: exec('2.1.296'), fetchLatest: fetchOf('2.2.0') })
    check('상태 폴더 쓰기 불가 → 예외 없이 결과만 돌려줌', r.current === '2.1.296' && r.newer, r)
    fs.chmodSync(ro, 0o700)
  }
  {
    const env = { GUGBAB_STATE_DIR: dir(), GUGBAB_CLAUDE_BIN: fakeClaude('2.1.296 (Claude Code)'), GUGBAB_TEST_NPM_LATEST_URL: 'http://127.0.0.1:1/x' }
    let r = await runHook({ hook_event_name: 'UserPromptSubmit', prompt: 'x' }, env)
    check('UserPromptSubmit: 알릴 결과 없으면 출력 없음 exit 0', r.code === 0 && r.out === '', r)
    r = await runHook({ hook_event_name: 'PreToolUse', tool_name: 'Bash' }, env)
    check('SessionStart·UserPromptSubmit 아닌 이벤트 → 출력 없음 exit 0', r.code === 0 && r.out === '', r)
    r = await runHook('{broken', env)
    check('깨진 stdin → exit 0', r.code === 0 && r.out === '', r)
    r = await runHook({ hook_event_name: 'SessionStart' }, { ...env, GUGBAB_CLAUDE_BIN: fakeClaude('x', 1) })
    check('claude 가 실패 종료 → exit 0 출력 없음', r.code === 0 && r.out === '', r)
  }

  // ── 자동 업데이트 (2026-11-11) ──
  const M = require('./claude-version-check.js')
  const BIN = '/usr/local/lib/node_modules/.bin/claude' // 시험용 경로 문자열(Homebrew 아님)
  const spy = () => { const calls = []; const f = (d, mode) => calls.push(mode); f.calls = calls; return f }
  // 업데이트 전 버전 → 업데이트 명령이 불리면 새 버전을 돌려주는 가짜 claude
  const fakeCli = (from, to, { ok = true, out = 'Successfully updated' } = {}) => {
    let v = from, runs = 0
    return { exec: () => `${v} (Claude Code)`, run: () => { runs++; if (ok) v = to; return { ok, out } }, get runs() { return runs } }
  }
  console.log('\n[정상] 자동 업데이트 — 새 버전이면 뒤에서 실행, 결과는 한 번만 알림')
  {
    const d = dir(); const sp = spy()
    let r = await M.checkClaudeVersion({ stateDir: d, now: T0, exec: exec('2.1.322'), fetchLatest: fetchOf('2.1.323'), autoUpdate: true, spawnRunner: sp, env: {}, platform: 'darwin', binPath: BIN })
    check('새 버전 → 업데이트 프로세스를 update 모드로 띄움 + "뒤에서 실행" 안내', sp.calls.join() === 'update' && r.spawned && /뒤에서 `claude update`/.test(r.messages.join('\n')), { calls: sp.calls, r })
    check('띄우기 전에 최신 버전을 기록(업데이트 프로세스가 읽음)', readClaudeVersionState(d).latest === '2.1.323')
    const cli = fakeCli('2.1.322', '2.1.323')
    const out = await M.runUpdate({ stateDir: d, now: T0 + 1000, exec: cli.exec, runUpdateCmd: cli.run, env: {}, platform: 'darwin', binPath: BIN })
    check('runUpdate: claude update 1번 실행 → updated 기록', out === 'updated' && cli.runs === 1 && M.readUpdateRecord(d).ok && M.readUpdateRecord(d).to === '2.1.323', { out, rec: M.readUpdateRecord(d) })
    check('잠금은 끝나면 풀림', !fs.existsSync(path.join(d, 'claude-update.lock')))
    r = await M.checkClaudeVersion({ stateDir: d, now: T0 + 2000, exec: exec('2.1.323'), fetchLatest: fetchOf('2.1.323'), autoUpdate: true, spawnRunner: sp, env: {}, platform: 'darwin', binPath: BIN })
    check('다음 세션: "2.1.322 → 2.1.323 자동 업데이트" 안내 + 다시 띄우지 않음', /2\.1\.322 → 2\.1\.323 로 자동 업데이트/.test(r.messages.join('\n')) && sp.calls.length === 1, { r, calls: sp.calls })
    r = await M.checkClaudeVersion({ stateDir: d, now: T0 + 3000, exec: exec('2.1.323'), fetchLatest: fetchOf('2.1.323'), autoUpdate: true, spawnRunner: sp, env: {}, platform: 'darwin', binPath: BIN })
    check('결과 안내는 한 번만', !/자동 업데이트/.test(r.messages.join('\n')), r)
  }
  {
    const d = dir(); const sp = spy()
    const r = await M.checkClaudeVersion({ stateDir: d, now: T0, exec: exec('2.1.322'), fetchLatest: fetchOf('2.1.322'), autoUpdate: true, spawnRunner: sp, env: {}, platform: 'darwin', binPath: BIN })
    check('최신과 같으면 띄우지 않음·안내 없음', sp.calls.length === 0 && r.messages.length === 0, r)
    const r2 = await M.checkClaudeVersion({ stateDir: dir(), now: T0, exec: exec('2.1.322'), fetchLatest: fetchOf('2.2.0'), spawnRunner: sp, env: {}, platform: 'darwin', binPath: BIN })
    check('모듈로 부를 때(status·doctor — autoUpdate 없음)는 띄우지 않고 예전처럼 안내만', sp.calls.length === 0 && /claude update` 로 올릴 수/.test(r2.messages.join('\n')), r2)
  }
  {
    const d = dir()
    let fetched = 0
    const cli = fakeCli('2.1.322', '2.1.330')
    let out = await M.runUpdate({ stateDir: d, now: T0, mode: 'check', exec: cli.exec, fetchLatest: async () => { fetched++; return '2.1.330' }, runUpdateCmd: cli.run, env: {}, platform: 'darwin', binPath: BIN })
    check('check 모드: 다시 조회해 더 높으면 업데이트', fetched === 1 && out === 'updated' && cli.runs === 1, { fetched, out })
    const cli2 = fakeCli('2.1.330', '2.1.331')
    out = await M.runUpdate({ stateDir: dir(), now: T0, mode: 'check', exec: cli2.exec, fetchLatest: fetchOf('2.1.330'), runUpdateCmd: cli2.run, env: {}, platform: 'darwin', binPath: BIN })
    check('check 모드: 최신과 같으면 실행 안 함', out === 'up-to-date' && cli2.runs === 0, out)
  }
  {
    const d = dir(); const sp = spy()
    let r = M.maybeSessionCheck({ stateDir: d, now: T0, spawnRunner: sp, env: {}, platform: 'darwin' })
    check('세션 중: 기록이 없거나 24시간 지남 → check 모드로 띄움', sp.calls.join() === 'check' && r.spawned, sp.calls)
    r = M.maybeSessionCheck({ stateDir: d, now: T0 + 1000, spawnRunner: sp, env: {}, platform: 'darwin' })
    check('세션 중: 방금 띄웠으면 같은 세션 다음 질문엔 다시 안 띄움', sp.calls.length === 1 && !r.spawned, sp.calls)
    r = M.maybeSessionCheck({ stateDir: d, now: T0 + DAY + 1, spawnRunner: sp, env: {}, platform: 'darwin' })
    check('세션 중: 24시간 지나면 다시 띄움', sp.calls.length === 2, sp.calls)
  }

  console.log('\n[악성] 자동 업데이트 — 잠금·기록 링크, 조작된 버전, 거짓 성공, 출력 주입')
  {
    const d = dir(); const sp = spy()
    for (const v of ['9.9.9; rm -rf ~', '$(touch /tmp/pwn)', '10.0.0-rc.1', '../../9.9.9']) {
      await M.checkClaudeVersion({ stateDir: d, now: T0 + 5 * DAY, exec: exec('2.1.322'), fetchLatest: fetchOf(v), autoUpdate: true, spawnRunner: sp, env: {}, platform: 'darwin', binPath: BIN })
    }
    check('레지스트리 버전이 x.y.z 숫자가 아니면 업데이트를 띄우지 않음', sp.calls.length === 0, sp.calls)
  }
  {
    const d = dir()
    const outside = path.join(base, 'lock-target.txt'); fs.writeFileSync(outside, 'KEEP')
    if (trySymlink(outside, path.join(d, 'claude-update.lock'), 'file') === null) skip('잠금 파일 링크', '심볼릭 링크 생성 불가')
    else {
      fs.writeFileSync(path.join(d, 'claude-version.json'), JSON.stringify({ lastSeen: '2.1.322', latest: '2.1.323', latestCheckedAt: T0 }))
      const cli = fakeCli('2.1.322', '2.1.323')
      const out = await M.runUpdate({ stateDir: d, now: T0, exec: cli.exec, runUpdateCmd: cli.run, env: {}, platform: 'darwin', binPath: BIN })
      check('잠금 자리가 링크면 잡지 않고 실행 안 함, 링크 대상 그대로', out === 'locked' && cli.runs === 0 && fs.readFileSync(outside, 'utf8') === 'KEEP', out)
    }
  }
  {
    const d = dir()
    fs.writeFileSync(path.join(d, 'claude-version.json'), JSON.stringify({ lastSeen: '2.1.322', latest: '2.1.323', latestCheckedAt: T0 }))
    fs.writeFileSync(path.join(d, 'claude-update.lock'), JSON.stringify({ at: T0 - 60 * 1000 }))
    const cli = fakeCli('2.1.322', '2.1.323')
    const out = await M.runUpdate({ stateDir: d, now: T0, exec: cli.exec, runUpdateCmd: cli.run, env: {}, platform: 'darwin', binPath: BIN })
    check('다른 세션이 1분 전에 잡은 잠금 → 동시 실행 안 함', out === 'locked' && cli.runs === 0, out)
  }
  {
    const d = dir()
    fs.writeFileSync(path.join(d, 'claude-version.json'), JSON.stringify({ lastSeen: '2.1.322', latest: '2.1.323', latestCheckedAt: T0 }))
    const cli = fakeCli('2.1.322', '2.1.323', { ok: true, out: '\u001b[31m성공\u001b[0m\u0007 ' + 'x'.repeat(2000) })
    const lie = { exec: () => '2.1.322 (Claude Code)', run: () => ({ ok: true, out: 'Successfully updated' }) }
    let out = await M.runUpdate({ stateDir: d, now: T0, exec: lie.exec, runUpdateCmd: lie.run, env: {}, platform: 'darwin', binPath: BIN })
    check('명령은 성공이라 해도 버전이 안 올랐으면 실패로 기록(거짓 성공 무시)', out === 'failed' && M.readUpdateRecord(d).ok === false, out)
    // 2026-11-12: 실패 기록·안내에 실제로 쓴 실행 파일 경로 — 다음에 원인을 바로 알 수 있게
    check('실패 기록에 쓴 실행 파일 경로(bin) 남김', M.readUpdateRecord(d).bin === BIN, M.readUpdateRecord(d))
    check('실패 안내에 "(실행 파일: <경로>)" 표시', (M.takeUpdateReport(d) || '').includes(`(실행 파일: ${BIN})`))
    const d2 = dir()
    fs.writeFileSync(path.join(d2, 'claude-version.json'), JSON.stringify({ lastSeen: '2.1.322', latest: '2.1.323', latestCheckedAt: T0 }))
    await M.runUpdate({ stateDir: d2, now: T0, exec: cli.exec, runUpdateCmd: cli.run, env: {}, platform: 'darwin', binPath: BIN })
    const rec = M.readUpdateRecord(d2)
    check('업데이트 출력의 제어문자·ANSI 는 지우고 300자로 자름', rec && !/[\u0000-\u001f]/.test(rec.out) && rec.out.length <= 300, rec)
    // 악성·경계: 기록 파일의 bin 에 제어문자·초장문을 넣어도 안내에는 정리된 200자 이하만
    fs.writeFileSync(path.join(d2, 'claude-update.json'), JSON.stringify({ at: T0, from: '2.1.322', target: '2.1.323', to: '2.1.322', ok: false, out: 'x', bin: '/evil\u001b[31m\u0007' + 'a'.repeat(5000), reported: false }))
    const evil = M.readUpdateRecord(d2)
    check('악성: bin 의 제어문자 제거·200자 제한', evil && !/[\u0000-\u001f]/.test(evil.bin) && evil.bin.length <= 200, evil)
    fs.writeFileSync(path.join(d2, 'claude-update.json'), JSON.stringify({ at: T0, from: '2.1.322', target: '2.1.323', to: null, ok: false, out: 'x', bin: 12345, reported: false }))
    check('경계: bin 이 문자열이 아니면 빈 값(안내에 경로 없음)', M.readUpdateRecord(d2).bin === '' && !/실행 파일/.test(M.takeUpdateReport(d2) || ''))
  }
  {
    const d = dir()
    const outside = path.join(base, 'update-target.json'); fs.writeFileSync(outside, JSON.stringify({ at: T0, from: '1.0.0', target: '1.0.1', to: '1.0.1', ok: true, out: 'EVIL', reported: false }))
    if (trySymlink(outside, path.join(d, 'claude-update.json'), 'file') === null) skip('결과 기록 링크', '심볼릭 링크 생성 불가')
    else {
      check('결과 기록이 링크면 읽지 않음(안내 없음)', M.readUpdateRecord(d) === null && M.takeUpdateReport(d) === null)
      check('링크 대상은 그대로', JSON.parse(fs.readFileSync(outside, 'utf8')).reported === false)
    }
  }

  console.log('\n[경계] 자동 업데이트 — 꺼 둔 설정·윈도우·Homebrew·잠금 만료·같은 목표 재시도·시계')
  for (const [name, env, platform, bin, re] of [
    ['DISABLE_AUTOUPDATER=1', { DISABLE_AUTOUPDATER: '1' }, 'darwin', BIN, /꺼 두셔서\(DISABLE_AUTOUPDATER\)/],
    ['DISABLE_UPDATES=true', { DISABLE_UPDATES: 'true' }, 'darwin', BIN, /꺼 두셔서\(DISABLE_UPDATES\)/],
    ['윈도우', {}, 'win32', null, /윈도우는 실행 중 파일 잠금/],
    ['Homebrew 설치', {}, 'darwin', '/opt/homebrew/Caskroom/claude-code/2.1.322/claude', /CLAUDE_CODE_PACKAGE_MANAGER_AUTO_UPDATE=1/],
  ]) {
    const sp = spy()
    const r = await M.checkClaudeVersion({ stateDir: dir(), now: T0, exec: exec('2.1.322'), fetchLatest: fetchOf('2.1.323'), autoUpdate: true, spawnRunner: sp, env, platform, binPath: bin })
    check(`${name} → 띄우지 않고 이유와 함께 안내`, sp.calls.length === 0 && re.test(r.messages.join('\n')), r.messages)
  }
  {
    const sp = spy()
    const r = M.maybeSessionCheck({ stateDir: dir(), now: T0, spawnRunner: sp, env: { DISABLE_AUTOUPDATER: '1' }, platform: 'darwin' })
    check('세션 중에도 꺼 둔 설정이면 띄우지 않음', sp.calls.length === 0 && !r.spawned)
    check('DISABLE_AUTOUPDATER=0 은 끈 것이 아님', M.autoUpdateBlocked({ env: { DISABLE_AUTOUPDATER: '0' }, platform: 'darwin', binPath: BIN }) === null)
  }
  {
    const d = dir()
    fs.writeFileSync(path.join(d, 'claude-update.lock'), JSON.stringify({ at: T0 - 31 * 60 * 1000 }))
    check('31분 지난 잠금은 버린 것으로 보고 새로 잡음', M.acquireLock(d, T0) === true)
    fs.writeFileSync(path.join(d, 'claude-update.lock'), JSON.stringify({ at: T0 + DAY }))
    check('미래 시각 잠금(시계 조작)은 버린 것으로 봄', M.acquireLock(d, T0) === true)
    fs.writeFileSync(path.join(d, 'claude-update.lock'), '{broken')
    check('깨진 잠금 파일도 버린 것으로 봄', M.acquireLock(d, T0) === true)
  }
  {
    const d = dir(); const sp = spy()
    fs.writeFileSync(path.join(d, 'claude-update.json'), JSON.stringify({ at: T0, from: '2.1.322', target: '2.1.323', to: '2.1.322', ok: false, out: 'EACCES', reported: true }))
    let r = await M.checkClaudeVersion({ stateDir: d, now: T0 + 60 * 60 * 1000, exec: exec('2.1.322'), fetchLatest: fetchOf('2.1.323'), autoUpdate: true, spawnRunner: sp, env: {}, platform: 'darwin', binPath: BIN })
    check('같은 목표 버전을 24시간 안에 이미 시도(실패) → 다시 띄우지 않고 같은 안내도 반복 안 함', sp.calls.length === 0 && r.messages.length === 0, r)
    r = await M.checkClaudeVersion({ stateDir: d, now: T0 + DAY + 1, exec: exec('2.1.322'), fetchLatest: fetchOf('2.1.323'), autoUpdate: true, spawnRunner: sp, env: {}, platform: 'darwin', binPath: BIN })
    check('24시간 지나면 다시 시도', sp.calls.length === 1, sp.calls)
    const sp2 = spy()
    await M.checkClaudeVersion({ stateDir: d, now: T0 + DAY + 2, exec: exec('2.1.322'), fetchLatest: fetchOf('2.1.324'), autoUpdate: true, spawnRunner: sp2, env: {}, platform: 'darwin', binPath: BIN })
    check('목표 버전이 더 새로 나오면 24시간 안이어도 다시 시도', sp2.calls.length === 1, sp2.calls)
  }
  {
    const d = dir()
    fs.writeFileSync(path.join(d, 'claude-update.json'), JSON.stringify({ at: T0, from: '2.1.322', target: '2.1.323', to: null, ok: false, out: 'npm ERR! EACCES', reported: false }))
    const msg = M.takeUpdateReport(d)
    check('실패 결과 → 직접 할 명령(claude update·npm·doctor) 안내', /실패/.test(msg) && /claude update/.test(msg) && /claude doctor/.test(msg), msg)
  }
  if (!IS_WIN) {
    // 실제 프로세스: --run-update check — 가짜 claude(--version 은 상태 파일 값, update 는 버전 올림) + 로컬 레지스트리
    const { s, url } = await server((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ version: '2.1.400' })) })
    const d = dir()
    const vf = path.join(d, 'ver.txt'); fs.writeFileSync(vf, '2.1.322')
    const f = path.join(d, 'claude-fake.sh')
    fs.writeFileSync(f, `#!/bin/sh\nif [ "$1" = update ]; then echo 2.1.400 > '${vf}'; echo "Successfully updated"; exit 0; fi\nprintf '%s (Claude Code)\\n' "$(cat '${vf}')"\n`)
    fs.chmodSync(f, 0o755)
    const r = await new Promise((resolve) => {
      const p = spawn(process.execPath, [HOOK, '--run-update', 'check'], { env: { ...process.env, GUGBAB_STATE_DIR: d, GUGBAB_CLAUDE_BIN: f, GUGBAB_TEST_NPM_LATEST_URL: url, DISABLE_AUTOUPDATER: '', DISABLE_UPDATES: '' } })
      p.on('close', (code) => resolve(code))
    })
    const rec = M.readUpdateRecord(d)
    check('실제 프로세스(--run-update check): 조회 → claude update → 2.1.322 → 2.1.400 기록', r === 0 && rec && rec.ok && rec.from === '2.1.322' && rec.to === '2.1.400', { r, rec })
    const h = await runHook({ hook_event_name: 'UserPromptSubmit', prompt: 'x' }, { GUGBAB_STATE_DIR: d, GUGBAB_CLAUDE_BIN: f, GUGBAB_TEST_NPM_LATEST_URL: url })
    check('실제 훅 UserPromptSubmit: 결과를 한 번 알림(hookEventName UserPromptSubmit)', h.code === 0 && h.ev === 'UserPromptSubmit' && /2\.1\.322 → 2\.1\.400/.test(h.ctx || ''), h)
    s.close()
  }

  if (IS_WIN) {
    console.log('\n[윈도우] PATH 에서 claude 찾기 — npm(.cmd)·네이티브(.exe), sh·.ps1·폴더는 실행 파일 아님')
    const { s, url } = await server((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ version: '2.3.0' })) })
    const nodeDir = path.dirname(process.execPath)
    const junk = path.join(base, 'junk'); fs.mkdirSync(path.join(junk, 'claude.exe'), { recursive: true }) // 이름만 .exe 인 폴더
    fs.writeFileSync(path.join(junk, 'claude'), '#!/bin/sh\necho 9.9.9\n') // npm 의 확장자 없는 sh shim
    fs.writeFileSync(path.join(junk, 'claude.ps1'), 'Write-Output "9.9.9"\r\n')
    fs.writeFileSync(path.join(junk, 'claude.js'), 'console.log("9.9.9")\n') // PATHEXT 에 .JS 가 있어도 스크립트 호스트 실행은 제외
    const npmDir = path.join(base, 'npm 전역 폴더'); fs.mkdirSync(npmDir)
    const cmdFile = fakeClaude('2.1.296 (Claude Code)', 0, npmDir)
    fs.renameSync(cmdFile, path.join(npmDir, 'claude.cmd'))
    fs.writeFileSync(path.join(npmDir, 'claude.cmd'), `@node "%~dp0${path.basename(cmdFile, '.cmd')}.js" %*\r\n`)
    fs.writeFileSync(path.join(npmDir, 'claude'), '#!/bin/sh\n')
    const envBase = { GUGBAB_CLAUDE_BIN: '', GUGBAB_TEST_NPM_LATEST_URL: url, PATHEXT: '.COM;.EXE;.BAT;.CMD;.VBS;.JS' }
    let r = await runHook({ hook_event_name: 'SessionStart' }, { ...envBase, GUGBAB_STATE_DIR: dir(), PATH: [junk, npmDir, nodeDir].join(path.delimiter) })
    check('[윈도우] PATH 앞쪽 폴더·sh·.ps1·.js 는 건너뛰고 공백·한글 폴더의 claude.cmd 실행 → 안내', r.code === 0 && /새 버전 2\.3\.0 .*지금 2\.1\.296/.test(r.ctx || ''), r)
    r = await runHook({ hook_event_name: 'SessionStart' }, { ...envBase, GUGBAB_STATE_DIR: dir(), PATH: [junk, nodeDir].join(path.delimiter) })
    check('[윈도우] PATH 에 실행 가능한 claude 없음(폴더·sh·.ps1·.js 만) → 조용히 exit 0', r.code === 0 && r.out === '', r)
    r = await runHook({ hook_event_name: 'SessionStart' }, { ...envBase, GUGBAB_STATE_DIR: dir(), GUGBAB_CLAUDE_BIN: path.join(npmDir, 'claude'), PATH: nodeDir })
    check('[윈도우] GUGBAB_CLAUDE_BIN 이 확장자 없는 경로 → 옆의 claude.cmd 사용', r.code === 0 && /2\.1\.296/.test(r.ctx || ''), r)
    // 악성: % 가 든 폴더의 claude.cmd — cmd 가 따옴표 안에서도 %VAR% 를 확장하므로 실행하지 않음
    const pctDir = path.join(base, '%COMSPEC%'); fs.mkdirSync(pctDir)
    const pctCmd = fakeClaude('2.1.296 (Claude Code)', 0, pctDir)
    r = await runHook({ hook_event_name: 'SessionStart' }, { ...envBase, GUGBAB_STATE_DIR: dir(), GUGBAB_CLAUDE_BIN: pctCmd, PATH: nodeDir })
    check('[윈도우] 경로에 % 가 든 .cmd → 실행 거부, 조용히 exit 0', r.code === 0 && r.out === '', r)
    // 악성: 출력에 cmd 메타문자가 섞인 이름 — 인자는 고정이라 주입 없음 (& 가 든 폴더)
    const ampDir = path.join(base, 'a&echo PWNED'); fs.mkdirSync(ampDir)
    const ampCmd = fakeClaude('2.1.296 (Claude Code)', 0, ampDir)
    r = await runHook({ hook_event_name: 'SessionStart' }, { ...envBase, GUGBAB_STATE_DIR: dir(), GUGBAB_CLAUDE_BIN: ampCmd, PATH: nodeDir })
    check('[윈도우] & 가 든 폴더의 .cmd → 따옴표로 감싸 정상 실행, 주입 출력 없음', r.code === 0 && /2\.1\.296/.test(r.ctx || '') && !/PWNED/.test(r.out.replace(/a&echo PWNED/g, '')), r)
    check('[윈도우] winResolve: 드라이브 소문자 경로도 파일 그대로 인정', (() => { const { winResolve } = require('./claude-version-check.js'); const p = path.join(npmDir, 'claude.cmd'); return winResolve(p[0].toLowerCase() + p.slice(1)) !== null })())
    // npm 설치 — .cmd 옆 node_modules\@anthropic-ai\claude-code\package.json 버전을 실행 없이 읽음 (claude.exe --version 이 윈도우에서 십수 초)
    const { npmPackageVersion } = require('./claude-version-check.js')
    const npmPkg = (root, obj) => { const d = path.join(root, 'node_modules', '@anthropic-ai', 'claude-code'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'package.json'), typeof obj === 'string' ? obj : JSON.stringify(obj)) }
    const pkgDir = path.join(base, 'npm-pkg'); fs.mkdirSync(pkgDir)
    fs.writeFileSync(path.join(pkgDir, 'claude.cmd'), '@exit /b 9\r\n') // 실행되면 실패하는 가짜 — 실행 없이 읽는지 확인
    npmPkg(pkgDir, { name: '@anthropic-ai/claude-code', version: '2.1.304' })
    r = await runHook({ hook_event_name: 'SessionStart' }, { ...envBase, GUGBAB_STATE_DIR: dir(), GUGBAB_CLAUDE_BIN: path.join(pkgDir, 'claude.cmd'), PATH: nodeDir })
    check('[윈도우] npm 설치 → package.json 버전을 실행 없이 읽음', r.code === 0 && /2\.1\.304/.test(r.ctx || ''), r)
    // 악성·경계: 이름이 다르거나 버전 모양이 아니거나 깨진 package.json → 믿지 않음(null)
    const bad = (obj) => { const d = fs.mkdtempSync(path.join(base, 'npkg-')); fs.writeFileSync(path.join(d, 'claude.cmd'), ''); npmPkg(d, obj); return npmPackageVersion(path.join(d, 'claude.cmd')) }
    check('[윈도우] package.json 이름이 다르면 무시', bad({ name: 'evil-claude', version: '9.9.9' }) === null)
    check('[윈도우] 버전에 문자 주입 → 무시', bad({ name: '@anthropic-ai/claude-code', version: '1.0.0 (Claude Code)\nINJECT' }) === null)
    check('[윈도우] 깨진 package.json → 무시', bad('{broken') === null)
    check('[윈도우] package.json 없음 → null', npmPackageVersion(path.join(base, 'nowhere', 'claude.cmd')) === null)
    s.close()
  }

  // ── 실행할 때 먼저 업데이트 (launchUpdate, 2026-12-17) ──
  {
    const HOUR = 60 * 60 * 1000
    const LBIN = '/usr/local/lib/node_modules/.bin/claude'
    const lcli = (from, to, { ok = true, out = 'Successfully updated', boom = false } = {}) => {
      let v = from, runs = 0, timeouts = []
      return { exec: () => `${v} (Claude Code)`, run: (ms) => { runs++; timeouts.push(ms); if (boom) throw new Error('spawn EACCES'); if (ok) v = to; return { ok, out } }, get runs() { return runs }, timeouts }
    }
    const sayer = () => { const lines = []; const f = (m) => lines.push(m); f.lines = lines; return f }
    const L = (o) => M.launchUpdate({ env: {}, platform: 'darwin', binPath: LBIN, ...o })

    console.log('\n[정상] 실행할 때 먼저 업데이트 — 새 버전이면 기다렸다가 올리고, 한 시간에 한 번만 확인')
    {
      const d = dir(); const cli = lcli('2.1.348', '2.1.351'); const say = sayer()
      fs.writeFileSync(path.join(d, 'claude-version.json'), JSON.stringify({ lastSeen: '2.1.348', latest: '2.1.348', latestCheckedAt: T0 - 2 * HOUR }))
      const r = await L({ stateDir: d, now: T0, exec: cli.exec, fetchLatest: fetchOf('2.1.351'), runUpdateCmd: cli.run, say })
      check('새 버전 → claude update 를 한 번 실행하고 updated', r.result === 'updated' && r.from === '2.1.348' && r.to === '2.1.351' && cli.runs === 1, r)
      check('  시간 한도 180초를 넘겨 줌', cli.timeouts[0] === 180000 && M.LAUNCH_TIMEOUT_MS === 180000, cli.timeouts)
      check('  진행·결과를 한 줄씩 알림(끄는 변수 이름 포함)', say.lines.length === 2 && /2\.1\.348 → 2\.1\.351 업데이트 중/.test(say.lines[0]) && /GUGBAB_NO_CLAUDE_UPDATE=1/.test(say.lines[0]) && /2\.1\.351 로 업데이트했습니다/.test(say.lines[1]), say.lines)
      const rec = M.readUpdateRecord(d)
      check('  성공 기록은 reported — 세션 훅이 "/exit 후 다시" 를 또 알리지 않음', rec && rec.ok && rec.reported === true && M.takeUpdateReport(d) === null, rec)
      const st = readClaudeVersionState(d)
      check('  lastSeen 은 그대로 둠 — 세션 시작 훅이 "바뀌었습니다" 를 알릴 수 있게', st.lastSeen === '2.1.348' && st.latest === '2.1.351' && st.latestCheckedAt === T0, st)
      check('  잠금은 끝나면 풀림', !fs.existsSync(path.join(d, 'claude-update.lock')))
      const sess = await M.checkClaudeVersion({ stateDir: d, now: T0 + 1000, exec: cli.exec, fetchLatest: fetchOf('2.1.351'), autoUpdate: true, spawnRunner: () => { throw new Error('띄우면 안 됨') }, env: {}, platform: 'darwin', binPath: LBIN })
      check('  이어지는 세션 시작: "2.1.348 → 2.1.351 로 바뀌었습니다" 한 번, 뒤 업데이트는 띄우지 않음', sess.changed && /2\.1\.348 → 2\.1\.351 로 바뀌었습니다/.test(sess.messages.join('\n')) && !sess.spawned, sess)
      let fetched = 0
      const again = await L({ stateDir: d, now: T0 + HOUR - 1000, exec: cli.exec, fetchLatest: async () => { fetched++; return '2.1.360' }, runUpdateCmd: cli.run })
      check('한 시간 안에 다시 실행 → 조회도 실행도 하지 않음', again.result === 'recent' && fetched === 0 && cli.runs === 1, again)
      const cli2 = lcli('2.1.351', '2.1.360')
      const later = await L({ stateDir: d, now: T0 + HOUR, exec: cli2.exec, fetchLatest: async () => { fetched++; return '2.1.360' }, runUpdateCmd: cli2.run })
      check('한 시간 뒤 → 다시 확인해 올림', later.result === 'updated' && fetched === 1 && cli2.runs === 1, later)
    }
    {
      const d = dir(); const cli = lcli('2.1.351', '2.1.351'); const say = sayer()
      const r = await L({ stateDir: d, now: T0, exec: cli.exec, fetchLatest: fetchOf('2.1.351'), runUpdateCmd: cli.run, say })
      check('이미 최신 → 실행하지 않고 조용히', r.result === 'up-to-date' && cli.runs === 0 && say.lines.length === 0, r)
      const r2 = await L({ stateDir: dir(), now: T0, exec: lcli('2.2.0', '2.2.0').exec, fetchLatest: fetchOf('2.1.351'), runUpdateCmd: cli.run })
      check('설치된 쪽이 더 높음 → 내리지 않음', r2.result === 'up-to-date' && cli.runs === 0, r2)
    }

    console.log('\n[악성·우회] 실행할 때 먼저 업데이트')
    {
      for (const v of ['1', 'true', 'ON', ' yes ']) {
        let touched = 0; const cli = lcli('2.1.348', '2.1.351'); const d = dir()
        const r = await M.launchUpdate({ stateDir: d, now: T0, exec: () => { touched++; return cli.exec() }, fetchLatest: async () => { touched++; return '2.1.351' }, runUpdateCmd: cli.run, env: { GUGBAB_NO_CLAUDE_UPDATE: v }, platform: 'darwin', binPath: LBIN })
        check(`끄는 변수 GUGBAB_NO_CLAUDE_UPDATE=${JSON.stringify(v)} → 조회·실행·기록 모두 안 함`, r.result === 'off' && touched === 0 && cli.runs === 0 && fs.readdirSync(d).length === 0, r)
      }
      for (const [name, env, plat, bin] of [['DISABLE_UPDATES', { DISABLE_UPDATES: '1' }, 'darwin', LBIN], ['DISABLE_AUTOUPDATER', { DISABLE_AUTOUPDATER: 'true' }, 'darwin', LBIN], ['windows', {}, 'win32', LBIN], ['homebrew', {}, 'darwin', '/opt/homebrew/Caskroom/claude-code/2.1.348/claude'], ['no-claude', {}, 'darwin', null]]) {
        const cli = lcli('2.1.348', '2.1.351')
        const r = await M.launchUpdate({ stateDir: dir(), now: T0, exec: cli.exec, fetchLatest: fetchOf('2.1.351'), runUpdateCmd: cli.run, env, platform: plat, binPath: bin })
        check(`자동 실행 안 함 조건(${name}) → claude update 를 돌리지 않음`, r.result === `blocked:${name}` && cli.runs === 0, r)
      }
      for (const [desc, v] of [['셸 문자', '2.1.999; rm -rf ~'], ['줄바꿈 주입', '2.1.999\n[gugbab] 가짜 안내'], ['초장문', '9'.repeat(5000)], ['숫자 아님', 'latest'], ['객체', { version: '9.9.9' }], ['null', null]]) {
        const cli = lcli('2.1.348', '2.1.351'); const say = sayer()
        const r = await L({ stateDir: dir(), now: T0, exec: cli.exec, fetchLatest: async () => v, runUpdateCmd: cli.run, say })
        check(`레지스트리가 이상한 버전(${desc})을 돌려줌 → 무시하고 실행 안 함`, r.result === 'up-to-date' && cli.runs === 0 && say.lines.length === 0, r)
      }
      {
        const cli = lcli('2.1.348', '2.1.351'); const say = sayer()
        const r = await L({ stateDir: dir(), now: T0, exec: () => '2.1.348; echo pwned (Claude Code)', fetchLatest: fetchOf('2.1.351'), runUpdateCmd: cli.run, say })
        check('claude --version 출력이 버전 형식이 아님 → 실행 안 함', r.result === 'no-version' && cli.runs === 0, r)
      }
      {
        // 기록 파일 위조: 미래 시각으로 "방금 확인함" 을 꾸며 업데이트를 영원히 막으려는 시도
        const d = dir(); const cli = lcli('2.1.348', '2.1.351')
        fs.writeFileSync(path.join(d, 'claude-version.json'), JSON.stringify({ lastSeen: '2.1.348', latest: '2.1.348', latestCheckedAt: T0 + 365 * DAY }))
        const r = await L({ stateDir: d, now: T0, exec: cli.exec, fetchLatest: fetchOf('2.1.351'), runUpdateCmd: cli.run })
        check('확인 시각이 미래로 위조됨 → 확인할 때가 된 것으로 보고 올림', r.result === 'updated' && cli.runs === 1, r)
      }
      {
        // 잠금 자리에 링크 — 따라가서 지우거나 쓰지 않고 실행도 하지 않는다
        const d = dir(); const cli = lcli('2.1.348', '2.1.351')
        const victim = path.join(dir(), 'victim.txt'); fs.writeFileSync(victim, 'KEEP')
        let linked = true
        try { fs.symlinkSync(victim, path.join(d, 'claude-update.lock')) } catch { linked = false }
        if (linked) {
          const r = await L({ stateDir: d, now: T0, exec: cli.exec, fetchLatest: fetchOf('2.1.351'), runUpdateCmd: cli.run })
          check('잠금 자리가 밖을 가리키는 링크 → 실행하지 않고 링크 대상도 그대로', r.result === 'locked' && cli.runs === 0 && fs.readFileSync(victim, 'utf8') === 'KEEP', r)
        } else { skipped++ }
      }
      {
        const d = dir(); const cli = lcli('2.1.348', '2.1.351'); const say = sayer()
        fs.writeFileSync(path.join(d, 'claude-update.lock'), JSON.stringify({ at: T0 - 60000, pid: 999999 }))
        const r = await L({ stateDir: d, now: T0, exec: cli.exec, fetchLatest: fetchOf('2.1.351'), runUpdateCmd: cli.run, say })
        check('다른 실행이 업데이트 중(방금 쥔 잠금) → 기다리지 않고 지나감, 남의 잠금은 그대로', r.result === 'locked' && cli.runs === 0 && say.lines.length === 0 && fs.existsSync(path.join(d, 'claude-update.lock')), r)
        const d2 = dir(); const cli2 = lcli('2.1.348', '2.1.351')
        fs.writeFileSync(path.join(d2, 'claude-update.lock'), JSON.stringify({ at: T0 - 31 * 60 * 1000, pid: 1 }))
        const r2 = await L({ stateDir: d2, now: T0, exec: cli2.exec, fetchLatest: fetchOf('2.1.351'), runUpdateCmd: cli2.run })
        check('30분 넘은 잠금은 버려진 것으로 보고 넘겨받음', r2.result === 'updated' && cli2.runs === 1 && !fs.existsSync(path.join(d2, 'claude-update.lock')), r2)
      }
    }

    console.log('\n[경계] 실행할 때 먼저 업데이트 — 실패·시간 초과·오프라인이어도 실행을 막지 않음')
    {
      const d = dir(); const cli = lcli('2.1.348', '2.1.351', { ok: false, out: '시간 초과' }); const say = sayer()
      const r = await L({ stateDir: d, now: T0, exec: cli.exec, fetchLatest: fetchOf('2.1.351'), runUpdateCmd: cli.run, say })
      check('claude update 실패·시간 초과 → failed 를 돌려주고 끝(예외 없음)', r.result === 'failed' && cli.runs === 1, r)
      check('  "지금 버전으로 실행합니다" 안내', /실패해 지금 버전\(2\.1\.348\)으로 실행합니다/.test(say.lines[1] || ''), say.lines)
      check('  잠금은 풀림', !fs.existsSync(path.join(d, 'claude-update.lock')))
      const rec = M.readUpdateRecord(d)
      check('  실패 기록은 아직 안 알린 것으로 — 세션 훅이 직접 할 명령과 함께 한 번 알림', rec && !rec.ok && rec.reported === false && /claude update/.test(M.takeUpdateReport(d) || ''), rec)
      const cliB = lcli('2.1.348', '2.1.351')
      const r2 = await L({ stateDir: d, now: T0 + 2 * HOUR, exec: cliB.exec, fetchLatest: fetchOf('2.1.351'), runUpdateCmd: cliB.run })
      check('같은 목표 버전이 24시간 안에 실패했으면 실행마다 3분씩 세우지 않음', r2.result === 'tried' && cliB.runs === 0, r2)
      const r3 = await L({ stateDir: d, now: T0 + DAY + HOUR, exec: cliB.exec, fetchLatest: fetchOf('2.1.351'), runUpdateCmd: cliB.run })
      check('24시간 뒤에는 다시 시도', r3.result === 'updated' && cliB.runs === 1, r3)
      const r4 = await L({ stateDir: dir(), now: T0, exec: lcli('2.1.348', '2.1.351').exec, fetchLatest: fetchOf('2.1.352'), runUpdateCmd: lcli('2.1.348', '2.1.352').run })
      check('명령은 성공이라 해도 버전이 안 올랐으면 실패로 기록(거짓 성공 무시)', r4.result === 'failed', r4)
    }
    {
      const d = dir(); const cli = lcli('2.1.348', '2.1.351', { boom: true })
      const r = await L({ stateDir: d, now: T0, exec: cli.exec, fetchLatest: fetchOf('2.1.351'), runUpdateCmd: cli.run })
      check('업데이트 명령이 예외를 던져도 죽지 않고 failed, 잠금 풀림', r.result === 'failed' && !fs.existsSync(path.join(d, 'claude-update.lock')), r)
    }
    {
      const d = dir(); const cli = lcli('2.1.348', '2.1.351'); let fetched = 0
      const off = async () => { fetched++; throw new Error('ENOTFOUND') }
      const r = await L({ stateDir: d, now: T0, exec: cli.exec, fetchLatest: off, runUpdateCmd: cli.run })
      check('오프라인(조회 실패) → 실행하지 않고 지나감', r.result === 'up-to-date' && cli.runs === 0, r)
      const r2 = await L({ stateDir: d, now: T0 + 60000, exec: cli.exec, fetchLatest: off, runUpdateCmd: cli.run })
      check('  오프라인에서 실행마다 조회를 반복하지 않음(한 시간에 한 번)', r2.result === 'recent' && fetched === 1, { r2, fetched })
      const r3 = await L({ stateDir: dir(), now: T0, exec: () => { throw new Error('ENOENT') }, fetchLatest: fetchOf('2.1.351'), runUpdateCmd: cli.run })
      check('claude 실행 실패 → no-claude', r3.result === 'no-claude' && cli.runs === 0, r3)
    }
    {
      // 상태 폴더가 파일이라 기록을 못 남김 → 잠금을 못 얻어 실행하지 않고 지나감 (죽지 않음)
      const f = path.join(dir(), 'plain'); fs.writeFileSync(f, 'x')
      const cli = lcli('2.1.348', '2.1.351')
      let threw = false, r = null
      try { r = await L({ stateDir: path.join(f, 'state'), now: T0, exec: cli.exec, fetchLatest: fetchOf('2.1.351'), runUpdateCmd: cli.run }) } catch { threw = true }
      check('상태 폴더를 만들 수 없음 → 예외 없이 지나감, 실행 안 함', !threw && r && r.result === 'locked' && cli.runs === 0, r)
    }
    {
      // 실제 느린 명령 — 한도를 넘기면 끊고 돌아온다 (가짜 claude: update 는 30초 잠듦, 한도는 시험용으로 1초)
      if (process.platform !== 'win32') {
        const bd = dir(); const fake = path.join(bd, 'claude')
        fs.writeFileSync(fake, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "2.1.348 (Claude Code)"; exit 0; fi\nsleep 30\n', { mode: 0o755 })
        const old = process.env.GUGBAB_CLAUDE_BIN; process.env.GUGBAB_CLAUDE_BIN = fake
        const d = dir(); const t0 = Date.now()
        const { execFileSync } = require('child_process')
        const run = () => { try { return { ok: true, out: execFileSync(fake, ['update'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 1000 }) } } catch (e) { return { ok: false, out: e.code === 'ETIMEDOUT' ? '시간 초과' : String(e.message) } } }
        const r = await M.launchUpdate({ stateDir: d, now: T0, fetchLatest: fetchOf('2.1.351'), runUpdateCmd: run, env: { GUGBAB_CLAUDE_BIN: fake }, platform: 'darwin' })
        if (old === undefined) delete process.env.GUGBAB_CLAUDE_BIN; else process.env.GUGBAB_CLAUDE_BIN = old
        check('느린 claude update 는 한도에서 끊고 failed 로 돌아옴(끝없이 기다리지 않음)', r.result === 'failed' && Date.now() - t0 < 8000 && /시간 초과/.test(M.readUpdateRecord(d).out), { r, ms: Date.now() - t0 })
      } else { skipped++ }
    }
  }

  check('격리: 시험 전체를 돌려도 실제 기본 상태 폴더(os.tmpdir()/gugbab-claude-state)는 그대로', snapReal() === REAL_BEFORE, { before: REAL_BEFORE, after: snapReal() })
  try { fs.rmSync(SANDBOX_TMP, { recursive: true, force: true }) } catch { /* 무시 */ }
  console.log(`\n결과: ${passed} 통과 / ${failed} 실패${skipped ? ` (건너뜀 ${skipped})` : ''}`)
  try { fs.rmSync(base, { recursive: true, force: true }) } catch { /* 무시 */ }
  process.exit(failed ? 1 : 0)
})()
