// update.js — 실행 때 원격 하네스 최신화 (1시간에 한 번, 3초 제한, fast-forward 만)
// 정상 / 악성·우회 / 경계 3계층 — 진짜 git 저장소 두 개(원격·설치본)로 시험
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');
const { checkUpdate, latestTag, versionInfo, readChannel } = require('./update');

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const sh = (cmd, cwd) => execSync(cmd, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();

const HOOK_OK = "if (process.argv[2] === '--selfcheck') { process.stdout.write('gugbab-hook-ok\\n'); process.exit(0); }\n";
function setup() {
  const origin = tmp('up-origin-');
  // 갱신 직후 실행 확인(verifyHarness, 2026-12-17)이 진짜로 돌도록 최소한의 디스패처·하위 명령을 함께 둔다
  fs.mkdirSync(path.join(origin, 'cli'));
  fs.writeFileSync(path.join(origin, 'cli', 'hook.js'), HOOK_OK);
  fs.writeFileSync(path.join(origin, 'cli', 'main.js'), 'process.exit(0);\n');
  sh('git init -q -b main && echo 1 > f && git add f cli && git commit -q -m one && git tag v1.0.0', origin);
  const home = path.join(tmp('up-home-'), 'gugbab');
  sh(`git clone -q --branch v1.0.0 "${origin}" "${home}" 2>/dev/null || git clone -q "${origin}" "${home}"`, os.tmpdir());
  sh('git checkout -q v1.0.0', home);
  const state = tmp('up-state-');
  return { origin, home, state };
}
const head = (dir) => sh('git rev-parse HEAD', dir);
const now = () => Date.parse('2026-10-16T00:00:00Z');

test('정상: stable — 새 태그가 있으면 그 태그로, 한 줄 안내', () => {
  const s = setup();
  sh('echo 2 > f && git commit -qam two && git tag v1.1.0', s.origin);
  const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() });
  assert.strictEqual(r.updated, true);
  assert.match(r.message, /v1\.0\.0 → v1\.1\.0/);
  assert.strictEqual(head(s.home), sh('git rev-parse v1.1.0', s.origin));
});

test('정상: 1시간 안에 다시 실행하면 확인하지 않음', () => {
  const s = setup();
  checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() });
  sh('echo 3 > f && git commit -qam three && git tag v1.2.0', s.origin);
  const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() + 30 * 60 * 1000 });
  assert.strictEqual(r.skipped, 'recent');
  const r2 = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() + 61 * 60 * 1000 });
  assert.strictEqual(r2.updated, true);
});

test('정상: 개발 모드·버전 고정이면 갱신하지 않음', () => {
  const s = setup();
  sh('echo 2 > f && git commit -qam two && git tag v1.1.0', s.origin);
  assert.strictEqual(checkUpdate({ codeHome: s.home, stateDir: s.state, dev: true, now: now() }).skipped, 'dev');
  assert.strictEqual(checkUpdate({ codeHome: s.home, stateDir: s.state, pin: 'v1.0.0', now: now() }).skipped, 'pinned');
});

test('악성: 로컬에서 고친 파일이 있으면 덮어쓰지 않고 경고', () => {
  const s = setup();
  sh('echo 2 > f && git commit -qam two && git tag v1.1.0', s.origin);
  fs.writeFileSync(path.join(s.home, 'f'), 'local edit');
  const before = head(s.home);
  const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() });
  assert.strictEqual(r.updated, false);
  assert.match(r.message, /로컬 변경/);
  assert.strictEqual(head(s.home), before);
  assert.strictEqual(fs.readFileSync(path.join(s.home, 'f'), 'utf8'), 'local edit');
});

test('악성: 원격 이력이 갈라졌으면(fast-forward 불가) 갱신 거부', () => {
  const s = setup();
  sh('git checkout -q -b side v1.0.0~0 && git reset -q --hard v1.0.0', s.origin);
  sh('git checkout -q --orphan rewrite && echo x > f && git add f && git commit -q -m rewritten && git tag v2.0.0', s.origin);
  const before = head(s.home);
  const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() });
  assert.strictEqual(r.updated, false);
  assert.match(r.message, /fast-forward/);
  assert.strictEqual(head(s.home), before);
});

test('악성: 태그 이름에 옵션·이상한 문자 → 후보에서 제외', () => {
  assert.strictEqual(latestTag(['v1.0.0', '--upload-pack=x', 'v1.2.0', 'v1.10.0', 'v2.0.0-rc1', 'vx']), 'v1.10.0');
});

test('경계: 원격이 없거나(오프라인) git 저장소가 아니면 조용히 건너뜀', () => {
  const s = setup();
  fs.rmSync(s.origin, { recursive: true, force: true });
  const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() });
  assert.strictEqual(r.updated, false);
  assert.ok(r.skipped === 'fetch-failed', JSON.stringify(r));
  const notRepo = tmp('up-not-');
  assert.strictEqual(checkUpdate({ codeHome: notRepo, stateDir: s.state, channel: 'stable', now: now() + 1e8 }).skipped, 'not-git');
});

test('경계: main 채널 — origin/main 으로 fast-forward', () => {
  const s = setup();
  sh('git checkout -q main', s.home);
  sh('echo 4 > f && git commit -qam four', s.origin);
  const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'main', now: now() });
  assert.strictEqual(r.updated, true);
  assert.strictEqual(head(s.home), sh('git rev-parse main', s.origin));
});

test('정상: branch 채널 — 설치할 때 고른 브랜치(origin/<브랜치>)를 따라 fast-forward (PR 머지 전 시험용)', () => {
  const s = setup();
  sh('git checkout -q -b feat/x && echo 5 > f && git commit -qam five', s.origin);
  sh('git fetch -q origin && git checkout -q -b feat/x origin/feat/x', s.home);
  sh('echo 6 > f && git commit -qam six', s.origin);
  const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'branch', branch: 'feat/x', now: now() });
  assert.strictEqual(r.updated, true, JSON.stringify(r));
  assert.strictEqual(head(s.home), sh('git rev-parse feat/x', s.origin));
  assert.match(r.message, /feat\/x/);
});

test('악성: branch 채널에 이상한 브랜치 이름(옵션·경로 조작·빈 값) → 갱신하지 않음', () => {
  const s = setup();
  for (const bad of ['--upload-pack=x', '../main', '', null, 'a b', 'x;rm']) {
    const r = checkUpdate({ codeHome: s.home, stateDir: path.join(s.state, String(Math.random())), channel: 'branch', branch: bad, now: now() });
    assert.strictEqual(r.updated, false, String(bad));
    assert.strictEqual(r.skipped, 'bad-branch', String(bad));
  }
});

// ── versionInfo — status·doctor 가 보여 줄 지금 버전과 채널 (1.0.0 → 1.0.1 업데이트 시험 때 확인용) ──
const writeChannel = (s, obj) => { fs.mkdirSync(s.state, { recursive: true }); fs.writeFileSync(path.join(s.state, 'channel.json'), JSON.stringify(obj)); };

test('정상: stable 채널 + 태그 위 → "v1.0.0 (stable …)", 업데이트하면 새 태그로 바뀜', () => {
  const s = setup();
  writeChannel(s, { channel: 'stable' });
  let v = versionInfo({ codeHome: s.home, stateDir: s.state });
  assert.deepStrictEqual([v.version, v.channel], ['v1.0.0', 'stable']);
  assert.match(v.text, /^v1\.0\.0 \(stable/);
  sh('echo 2 > f && git commit -qam two && git tag v1.0.1', s.origin);
  checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() });
  v = versionInfo({ codeHome: s.home, stateDir: s.state });
  assert.strictEqual(v.version, 'v1.0.1');
});

test('정상: 고정(pin)·main·branch·개발 모드 표시', () => {
  const s = setup();
  writeChannel(s, { channel: 'stable', pin: 'v1.0.0' });
  assert.match(versionInfo({ codeHome: s.home, stateDir: s.state }).text, /v1\.0\.0 \(고정/);
  sh('git checkout -q main', s.home);
  writeChannel(s, { channel: 'main' });
  const m = versionInfo({ codeHome: s.home, stateDir: s.state });
  assert.strictEqual(m.channel, 'main');
  assert.match(m.text, /main 채널/);
  writeChannel(s, { channel: 'branch', branch: 'feat/x' });
  assert.match(versionInfo({ codeHome: s.home, stateDir: s.state }).text, /feat\/x .*브랜치/);
  assert.match(versionInfo({ codeHome: s.home, stateDir: s.state, dev: true }).text, /개발 모드/);
});

test('정상: main 채널인데 안정 버전 태그가 있으면 stable 로 바꾸는 법을 알려 줌', () => {
  const s = setup();
  sh('git checkout -q main', s.home);
  writeChannel(s, { channel: 'main' });
  const v = versionInfo({ codeHome: s.home, stateDir: s.state });
  assert.match(v.hint, /v1\.0\.0.*설치 명령을 다시/);
});

test('악성: channel.json 의 이상한 값(모르는 채널·명령 같은 브랜치 이름)은 그대로 출력하지 않음', () => {
  const s = setup();
  writeChannel(s, { channel: 'evil', branch: '$(rm -rf ~)' });
  const v = versionInfo({ codeHome: s.home, stateDir: s.state });
  assert.strictEqual(v.channel, 'stable');
  writeChannel(s, { channel: 'branch', branch: '$(rm -rf ~)\u001b[2J' });
  const b = versionInfo({ codeHome: s.home, stateDir: s.state });
  assert.ok(!b.text.includes('$(') && !b.text.includes('\u001b'), b.text);
});

test('경계: git 저장소가 아니거나 channel.json 이 없거나 깨져도 죽지 않음', () => {
  const d = tmp('up-nogit-');
  assert.strictEqual(versionInfo({ codeHome: d, stateDir: d }).version, '?');
  const s = setup();
  fs.mkdirSync(s.state, { recursive: true });
  fs.writeFileSync(path.join(s.state, 'channel.json'), '{broken');
  assert.strictEqual(versionInfo({ codeHome: s.home, stateDir: s.state }).channel, 'stable');
});

test('정상·경계: 채널 기록은 설치 폴더(<코드>/state) 것을 먼저 읽음 — 데이터 폴더를 따로 둬도(GUGBAB_DATA) 맞게 표시', () => {
  const s = setup();
  sh('git checkout -q main', s.home);
  fs.mkdirSync(path.join(s.home, 'state'), { recursive: true });
  fs.writeFileSync(path.join(s.home, 'state', 'channel.json'), JSON.stringify({ channel: 'main' }));
  const otherData = tmp('up-data-');
  assert.strictEqual(versionInfo({ codeHome: s.home, stateDir: otherData }).channel, 'main');
  assert.deepStrictEqual(readChannel({ codeHome: s.home, stateDir: otherData }), { channel: 'main' });
  // 설치 폴더에 없으면 데이터 폴더 것, 둘 다 없으면 빈 값(stable)
  fs.rmSync(path.join(s.home, 'state'), { recursive: true });
  writeChannel(s, { channel: 'branch', branch: 'feat/x' });
  assert.strictEqual(readChannel({ codeHome: s.home, stateDir: s.state }).branch, 'feat/x');
  assert.deepStrictEqual(readChannel({ codeHome: tmp('up-x-'), stateDir: tmp('up-y-') }), {});
});

test('악성: 설치 폴더의 channel.json 이 깨졌거나 배열·링크로 밖을 가리키면 무시', () => {
  const s = setup();
  fs.mkdirSync(path.join(s.home, 'state'), { recursive: true });
  fs.writeFileSync(path.join(s.home, 'state', 'channel.json'), '[1,2]');
  writeChannel(s, { channel: 'main' });
  assert.deepStrictEqual(readChannel({ codeHome: s.home, stateDir: s.state }), { channel: 'main' });
  const outside = path.join(tmp('up-out-'), 'c.json');
  fs.writeFileSync(outside, JSON.stringify({ channel: 'branch', branch: 'evil' }));
  fs.rmSync(path.join(s.home, 'state', 'channel.json'));
  // 윈도우 권한 없으면(EPERM) 링크 시험만 건너뜀 — 깨진 값·배열 시험은 위에서 이미 확인
  if (require('../.claude/hooks/lib/testfs').trySymlink(outside, path.join(s.home, 'state', 'channel.json')) !== null) assert.deepStrictEqual(readChannel({ codeHome: s.home, stateDir: s.state }), { channel: 'main' });
});

// ── 확인 결과 기록 (state/last-check.json — 세션 시작 때 wrapper-version-check 훅이 화면에 보여 줌, 2026-10-19) ──
const { writeLastCheck } = require('./update');
const L = '12345-1792370048';
const readLast = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'last-check.json'), 'utf8'));

test('정상: 갱신·최신·1시간 안 결과가 사유 코드와 버전(이전→새, 지금)을 돌려줌', () => {
  const s = setup();
  sh('echo 2 > f && git commit -qam two && git tag v1.1.0', s.origin);
  const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() });
  assert.deepStrictEqual([r.updated, r.from, r.to], [true, 'v1.0.0', 'v1.1.0']);
  const t = setup();
  const r2 = checkUpdate({ codeHome: t.home, stateDir: t.state, channel: 'stable', now: now() });
  assert.deepStrictEqual([r2.skipped, r2.version], ['up-to-date', 'v1.0.0']);
  const r3 = checkUpdate({ codeHome: t.home, stateDir: t.state, channel: 'stable', now: now() + 60000 });
  assert.deepStrictEqual([r3.skipped, r3.lastCheckAt], ['recent', now()]);
});

test('정상: 실행 값이 있으면 결과를 기록 — 갱신은 이전·새 버전, 1시간 안은 마지막 확인 시각', () => {
  const d = tmp('up-last-');
  assert.strictEqual(writeLastCheck({ stateDir: d, launch: L, result: { updated: true, from: 'v1.0.4', to: 'v1.0.5' }, now: 7 }), true);
  assert.deepStrictEqual(readLast(d), { launch: L, at: 7, result: 'updated', from: 'v1.0.4', to: 'v1.0.5' });
  writeLastCheck({ stateDir: d, launch: L, result: { updated: false, skipped: 'recent', lastCheckAt: 3 }, now: 8 });
  assert.deepStrictEqual(readLast(d), { launch: L, at: 8, result: 'recent', lastCheckAt: 3 });
  writeLastCheck({ stateDir: d, launch: L, result: { updated: false, skipped: 'local-changes', message: 'x' }, now: 9 });
  assert.deepStrictEqual(readLast(d), { launch: L, at: 9, result: 'local-changes' }, '메시지(경로 포함)는 기록하지 않음');
  assert.deepStrictEqual(fs.readdirSync(d), ['last-check.json'], '임시 파일이 남지 않음');
});

test('악성: 조작된 실행 값·모르는 결과는 기록하지 않음', () => {
  const d = tmp('up-last-');
  for (const launch of [undefined, '', '$(id)', `${L}\n`, '../1-2', '1'.repeat(40), 12345]) {
    assert.strictEqual(writeLastCheck({ stateDir: d, launch, result: { updated: false, skipped: 'up-to-date' } }), false, String(launch));
  }
  assert.strictEqual(writeLastCheck({ stateDir: d, launch: L, result: { updated: false, skipped: 'rm -rf' } }), false);
  assert.strictEqual(writeLastCheck({ stateDir: d, launch: L, result: null }), false);
  assert.deepStrictEqual(fs.readdirSync(d), []);
});

test('악성: 기록 자리에 심은 링크·폴더는 따라가 쓰지 않음', () => {
  const d = tmp('up-last-');
  const victim = path.join(tmp('up-victim-'), 'v.txt'); fs.writeFileSync(victim, 'keep');
  if (require('../.claude/hooks/lib/testfs').trySymlink(victim, path.join(d, 'last-check.json')) !== null) { // 윈도우 권한 없으면 폴더 시험만
    assert.strictEqual(writeLastCheck({ stateDir: d, launch: L, result: { updated: false, skipped: 'up-to-date' } }), false);
    assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'keep');
  }
  const e = tmp('up-last-'); fs.mkdirSync(path.join(e, 'last-check.json'));
  assert.strictEqual(writeLastCheck({ stateDir: e, launch: L, result: { updated: false, skipped: 'up-to-date' } }), false);
});

test('경계: 개발 모드는 기록하지 않고, 상태 폴더가 없으면 만들고, 못 쓰는 곳이면 false (죽지 않음)', () => {
  const d = tmp('up-last-');
  assert.strictEqual(writeLastCheck({ stateDir: d, launch: L, result: { updated: false, skipped: 'dev' } }), false);
  const nested = path.join(tmp('up-last-'), 'a', 'state');
  assert.strictEqual(writeLastCheck({ stateDir: nested, launch: L, result: { updated: false, skipped: 'fetch-failed' } }), true);
  assert.strictEqual(readLast(nested).result, 'fetch-failed');
  const file = path.join(tmp('up-last-'), 'plain'); fs.writeFileSync(file, 'x');
  assert.strictEqual(writeLastCheck({ stateDir: path.join(file, 'state'), launch: L, result: { updated: false, skipped: 'up-to-date' } }), false);
});

// ── 업데이트 잠금 (state/update.lock — 세션 중 자동 업데이트와 실행 때 확인이 겹치지 않게, 2026-10-23) ──
const { LOCK_STALE_MS, SESSION_INTERVAL_MS, INTERVAL_MS } = require('./update');
const lockOf = (s) => path.join(s.state, 'update.lock');

test('정상: 업데이트가 끝나면 잠금을 풀고, 다음 확인도 그대로 됨', () => {
  const s = setup();
  sh('echo 2 > f && git commit -qam two && git tag v1.1.0', s.origin);
  assert.strictEqual(checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() }).updated, true);
  assert.strictEqual(fs.existsSync(lockOf(s)), false, '잠금이 남지 않음');
  sh('echo 3 > f && git commit -qam three && git tag v1.2.0', s.origin);
  assert.strictEqual(checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() + INTERVAL_MS + 1 }).updated, true);
});

test('정상: 세션 중 간격은 실행 때 간격과 같은 1시간 (2026-12-17 — 24시간에서 줄임)', () => {
  assert.strictEqual(SESSION_INTERVAL_MS, 60 * 60 * 1000);
  assert.strictEqual(SESSION_INTERVAL_MS, INTERVAL_MS);
});

// ── 새 버전 실행 확인 + 되돌리기 (2026-12-17) ──
// 켜 둔 세션은 갱신 즉시 새 훅 코드로 돌기 때문에, 깨진 버전을 받으면 모든 세션의 훅이 죽는다 → 확인에 실패하면 이전 커밋 유지
const { verifyHarness } = require('./update');
const REPO_ROOT = path.resolve(__dirname, '..');
const pushVersion = (s, tag, files) => {
  for (const [rel, body] of Object.entries(files)) {
    if (body === null) fs.rmSync(path.join(s.origin, rel));
    else fs.writeFileSync(path.join(s.origin, rel), body);
  }
  sh(`git add -A && git commit -q -m ${tag} && git tag ${tag}`, s.origin);
};

test('정상: 이 레포의 진짜 디스패처·하위 명령은 실행 확인을 통과', () => {
  assert.strictEqual(verifyHarness(REPO_ROOT), null);
});

test('정상: 실행 확인을 통과한 새 버전은 그대로 적용', () => {
  const s = setup();
  pushVersion(s, 'v1.1.0', { f: '2\n' });
  let seen = null;
  const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now(), verify: (h) => { seen = h; return verifyHarness(h); } });
  assert.strictEqual(r.updated, true, r.message);
  assert.strictEqual(seen, s.home, '확인은 설치 폴더를 대상으로');
});

test('악성: 디스패처가 문법 오류로 죽는 새 버전 → 적용하지 않고 이전 커밋으로 되돌림, 잠금도 풀림', () => {
  const s = setup();
  const before = head(s.home);
  pushVersion(s, 'v1.1.0', { 'cli/hook.js': 'const = ;\n', f: '2\n' });
  const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() });
  assert.strictEqual(r.updated, false);
  assert.strictEqual(r.skipped, 'broken');
  assert.match(r.message, /실행 확인에 실패해 이전 버전\(v1\.0\.0\)을 유지/);
  assert.strictEqual(head(s.home), before, '이전 커밋 그대로');
  assert.strictEqual(fs.readFileSync(path.join(s.home, 'f'), 'utf8').trim(), '1', '작업 트리도 이전 내용');
  assert.strictEqual(sh('git status --porcelain --untracked-files=no', s.home), '', '되돌린 뒤 로컬 변경이 남지 않음');
  assert.strictEqual(fs.existsSync(lockOf(s)), false);
});

test('악성: 확인 응답을 흉내만 내는 버전(0 으로 끝나지만 약속한 글이 없음·다른 글에 섞음) → 거부', () => {
  for (const body of ['process.exit(0);\n', "console.log('not gugbab-hook-ok');\n", "console.log('gugbab-hook-ok-but-not-really');\n"]) {
    const s = setup();
    const before = head(s.home);
    pushVersion(s, 'v1.1.0', { 'cli/hook.js': body });
    const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() });
    assert.strictEqual(r.skipped, 'broken', body);
    assert.strictEqual(head(s.home), before, body);
  }
});

test('악성: 디스패처는 멀쩡한데 하위 명령(main.js)이 죽거나 파일이 빠진 버전 → 거부', () => {
  for (const files of [{ 'cli/main.js': "throw new Error('boom');\n" }, { 'cli/main.js': null }, { 'cli/hook.js': null }]) {
    const s = setup();
    const before = head(s.home);
    pushVersion(s, 'v1.1.0', files);
    const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() });
    assert.strictEqual(r.skipped, 'broken', JSON.stringify(files));
    assert.strictEqual(head(s.home), before);
  }
});

test('악성: main·branch 채널도 깨진 커밋이면 브랜치를 이전 커밋으로 되돌림 (브랜치에 붙은 채로)', () => {
  const s = setup();
  sh('git checkout -q -B main origin/main', s.home);
  const before = head(s.home);
  sh('printf "const = ;\\n" > cli/hook.js && git commit -qam broken', s.origin);
  const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'main', now: now() });
  assert.strictEqual(r.skipped, 'broken');
  assert.strictEqual(head(s.home), before);
  assert.strictEqual(sh('git rev-parse --abbrev-ref HEAD', s.home), 'main');
});

test('경계: 깨진 버전은 한 시간 안에는 다시 시도하지 않고, 고친 버전이 올라오면 그 뒤 확인에서 적용', () => {
  const s = setup();
  pushVersion(s, 'v1.1.0', { 'cli/hook.js': 'const = ;\n' });
  assert.strictEqual(checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() }).skipped, 'broken');
  let verified = 0;
  const r1 = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() + 59 * 60 * 1000, verify: () => { verified++; return null; } });
  assert.strictEqual(r1.skipped, 'recent');
  assert.strictEqual(verified, 0, '한 시간 안에는 받지도 확인하지도 않음');
  pushVersion(s, 'v1.1.1', { 'cli/hook.js': HOOK_OK });
  const r2 = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() + INTERVAL_MS + 1 });
  assert.strictEqual(r2.updated, true, r2.message);
  assert.match(r2.message, /v1\.0\.0 → v1\.1\.1/);
});

test('경계: 확인 함수가 예외를 던져도 죽지 않고 되돌림, 확인이 끝없이 걸리는 버전은 시간 한도로 끊고 거부', () => {
  const s = setup();
  const before = head(s.home);
  pushVersion(s, 'v1.1.0', { f: '2\n' });
  const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now(), verify: () => { throw new Error('verify crashed'); } });
  assert.strictEqual(r.skipped, 'broken');
  assert.match(r.message, /verify crashed/);
  assert.strictEqual(head(s.home), before);
  const t = setup();
  const tb = head(t.home);
  pushVersion(t, 'v1.1.0', { 'cli/hook.js': 'setInterval(() => {}, 1000);\n' });
  const t0 = Date.now();
  const r2 = checkUpdate({ codeHome: t.home, stateDir: t.state, channel: 'stable', now: now() });
  assert.strictEqual(r2.skipped, 'broken');
  assert.strictEqual(head(t.home), tb);
  // 한도 = 실행 확인 한도(맥 10초·윈도우 30초) × 2(시간 초과는 한 번 더 확인) + 여유
  assert.ok(Date.now() - t0 < (process.platform === 'win32' ? 90000 : 40000), '한도 안에 끝남');
});

// ── 되돌린 커밋은 24시간 동안 다시 받아 보지 않음 (2026-12-17 리뷰 지적 — 매시간 "바꿈 → 실패 → 되돌림" 반복 방지) ──
const { BAD_FILE, BAD_RETRY_MS } = require('./update');
const badOf = (s) => path.join(s.state, BAD_FILE);
function brokenOnce() {
  const s = setup();
  pushVersion(s, 'v1.1.0', { 'cli/hook.js': 'const = ;\n' });
  assert.strictEqual(checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() }).skipped, 'broken');
  return s;
}

test('정상: 되돌린 커밋을 기록하고, 한 시간 뒤 확인에서 같은 커밋이면 바꾸지도 확인하지도 않음 — 고친 버전은 바로 받음', () => {
  const s = brokenOnce();
  const before = head(s.home);
  const rec = JSON.parse(fs.readFileSync(badOf(s), 'utf8'));
  assert.strictEqual(rec.sha, sh('git rev-list -n 1 v1.1.0', s.origin)); // `^{commit}` 은 윈도우 셸이 `^` 를 지워서 못 씀
  let verified = 0;
  const v = () => { verified++; return null; };
  for (const dt of [INTERVAL_MS + 1, 5 * INTERVAL_MS, BAD_RETRY_MS - 1]) {
    fs.rmSync(path.join(s.state, 'update-check.json'), { force: true });
    const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() + dt, verify: v });
    assert.strictEqual(r.skipped, 'broken', String(dt));
    assert.strictEqual(head(s.home), before);
  }
  assert.strictEqual(verified, 0, '같은 커밋은 작업 트리를 바꾸지 않으므로 확인도 돌지 않음');
  assert.strictEqual(fs.existsSync(lockOf(s)), false);
  pushVersion(s, 'v1.1.1', { 'cli/hook.js': HOOK_OK });
  fs.rmSync(path.join(s.state, 'update-check.json'), { force: true });
  const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() + 2 * INTERVAL_MS });
  assert.strictEqual(r.updated, true, '다른 커밋(고친 버전)은 기록과 무관하게 받음');
});

test('경계: 24시간이 지나면 같은 커밋도 다시 확인하고, 기록을 지우면(gugbab-claude update) 바로 다시 확인', () => {
  const s = brokenOnce();
  let verified = 0;
  fs.rmSync(path.join(s.state, 'update-check.json'), { force: true });
  const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() + BAD_RETRY_MS, verify: () => { verified++; return null; } });
  assert.strictEqual(verified, 1);
  assert.strictEqual(r.updated, true);
  const t = brokenOnce();
  fs.rmSync(badOf(t)); fs.rmSync(path.join(t.state, 'update-check.json'), { force: true });
  let v2 = 0;
  checkUpdate({ codeHome: t.home, stateDir: t.state, channel: 'stable', now: now() + 1000, verify: () => { v2++; return null; } });
  assert.strictEqual(v2, 1, '기록이 없으면 바로 다시 확인');
});

test('악성: 되돌린 커밋 기록을 위조해 업데이트를 막으려는 시도 — 미래 시각·형식 틀린 커밋·깨진 JSON·초대용량·폴더·링크는 무시하고 정상 버전을 받음', () => {
  const mk = () => { const s = setup(); pushVersion(s, 'v1.1.0', { f: '2\n' }); return s; };
  const target = (s) => sh('git rev-list -n 1 v1.1.0', s.origin);
  const forged = [
    (s) => fs.writeFileSync(badOf(s), JSON.stringify({ sha: target(s), at: now() + 365 * BAD_RETRY_MS })),
    (s) => fs.writeFileSync(badOf(s), JSON.stringify({ sha: target(s).toUpperCase(), at: now() - 1000 })),
    (s) => fs.writeFileSync(badOf(s), JSON.stringify({ sha: 'v1.1.0', at: now() - 1000 })),
    (s) => fs.writeFileSync(badOf(s), JSON.stringify({ sha: target(s), at: 'now' })),
    (s) => fs.writeFileSync(badOf(s), JSON.stringify({ sha: target(s), at: -5 })),
    (s) => fs.writeFileSync(badOf(s), '{broken'),
    (s) => fs.writeFileSync(badOf(s), JSON.stringify({ sha: target(s), at: now() - 1000, pad: 'x'.repeat(5000) })),
    (s) => fs.mkdirSync(badOf(s)),
  ];
  for (const [i, f] of forged.entries()) {
    const s = mk(); f(s);
    const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() });
    assert.strictEqual(r.updated, true, `위조 ${i}: ${r.skipped}`);
  }
  // 링크: 다른 곳의 "진짜처럼 보이는" 기록을 가리켜도 따라가지 않고, 되돌릴 때 링크 대상을 덮어쓰지도 않음
  const s = mk();
  const outside = path.join(tmp('up-bad-out-'), 'rec.json');
  fs.writeFileSync(outside, JSON.stringify({ sha: target(s), at: now() - 1000 }));
  let linked = true;
  try { fs.symlinkSync(outside, badOf(s)); } catch { linked = false; }
  if (linked) {
    assert.strictEqual(checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() }).updated, true);
    const t = setup(); pushVersion(t, 'v1.1.0', { 'cli/hook.js': 'const = ;\n' });
    const victim = path.join(tmp('up-bad-victim-'), 'keep.txt'); fs.writeFileSync(victim, 'KEEP');
    fs.symlinkSync(victim, badOf(t));
    assert.strictEqual(checkUpdate({ codeHome: t.home, stateDir: t.state, channel: 'stable', now: now() }).skipped, 'broken');
    assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'KEEP', '링크 대상은 그대로');
  }
});

test('경계: 실행 확인이 한 번 시간 초과돼도(부하·백신 검사) 다시 확인해 통과하면 멀쩡한 버전을 되돌리지 않음', () => {
  const s = setup();
  const flag = path.join(s.state, 'first-run-done');
  // 첫 실행만 멈추고(표시 파일을 남김) 두 번째부터는 바로 응답하는 디스패처
  pushVersion(s, 'v1.1.0', { 'cli/hook.js': `const fs=require('fs');const f=${JSON.stringify(flag)};if(!fs.existsSync(f)){fs.writeFileSync(f,'');setInterval(()=>{},1000);}else{process.stdout.write('gugbab-hook-ok\\n');process.exit(0);}\n` });
  const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() });
  assert.strictEqual(r.updated, true, r.message);
  assert.strictEqual(head(s.home), sh('git rev-parse v1.1.0', s.origin));
});

test('경계: 실행 확인 결과 사유(broken)는 세션 시작 안내 기록으로 남는다', () => {
  const st = tmp('up-broken-');
  assert.strictEqual(writeLastCheck({ stateDir: st, launch: '123-1700000000', result: { updated: false, skipped: 'broken' } }), true);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(st, 'last-check.json'), 'utf8')).result, 'broken');
});

test('악성·경합: 다른 프로세스가 방금 쥔 잠금이 있으면 fetch·checkout 하지 않고 locked, 확인 시각도 안 바꿈', () => {
  const s = setup();
  sh('echo 2 > f && git commit -qam two && git tag v1.1.0', s.origin);
  fs.writeFileSync(lockOf(s), JSON.stringify({ at: now() - 1000, pid: 999999 }));
  const before = head(s.home);
  const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() });
  assert.strictEqual(r.skipped, 'locked');
  assert.strictEqual(head(s.home), before, '갱신하지 않음');
  assert.strictEqual(fs.existsSync(path.join(s.state, 'update-check.json')), false, '확인 시각을 남기지 않음 → 다음에 다시 시도');
  assert.ok(fs.existsSync(lockOf(s)), '남의 잠금은 지우지 않음');
});

test('경계: 오래된(10분 넘은)·깨진·미래 시각 잠금은 죽은 프로세스 것으로 보고 넘겨받음', () => {
  for (const content of [JSON.stringify({ at: now() - LOCK_STALE_MS - 1, pid: 1 }), '{깨진', JSON.stringify({ at: now() + 60000, pid: 1 }), JSON.stringify({ at: 'x' })]) {
    const s = setup();
    sh('echo 2 > f && git commit -qam two && git tag v1.1.0', s.origin);
    fs.writeFileSync(lockOf(s), content);
    const r = checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() });
    assert.strictEqual(r.updated, true, content);
    assert.strictEqual(fs.existsSync(lockOf(s)), false, `넘겨받은 잠금도 풀림: ${content}`);
  }
});

test('악성: 잠금 자리에 심은 링크·폴더는 따라가거나 지우지 않음 → locked', () => {
  const s = setup();
  fs.mkdirSync(s.state, { recursive: true });
  fs.mkdirSync(lockOf(s));
  assert.strictEqual(checkUpdate({ codeHome: s.home, stateDir: s.state, channel: 'stable', now: now() }).skipped, 'locked');
  assert.ok(fs.statSync(lockOf(s)).isDirectory(), '폴더는 그대로');
  const t = setup();
  const victim = path.join(tmp('up-victim-'), 'v.txt'); fs.writeFileSync(victim, JSON.stringify({ at: 0 }));
  fs.mkdirSync(t.state, { recursive: true });
  if (require('../.claude/hooks/lib/testfs').trySymlink(victim, lockOf(t)) !== null) {
    assert.strictEqual(checkUpdate({ codeHome: t.home, stateDir: t.state, channel: 'stable', now: now() }).skipped, 'locked');
    assert.strictEqual(fs.readFileSync(victim, 'utf8'), JSON.stringify({ at: 0 }), '링크 대상은 그대로');
  }
});

test('경계: 잠금 중 결과(locked)도 기록할 수 있음 — 세션 시작 안내용', () => {
  const d = tmp('up-last-');
  assert.strictEqual(writeLastCheck({ stateDir: d, launch: L, result: { updated: false, skipped: 'locked' } }), true);
  assert.strictEqual(readLast(d).result, 'locked');
});
