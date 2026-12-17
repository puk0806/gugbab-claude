// main.js — gugbab-claude 의 하위 명령 (prepare·status·doctor·on·off)
// 정상 / 악성·우회 / 경계 3계층 — 실제 프로세스로 띄워 임시 HOME·데이터 폴더에서 시험
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const MAIN = path.join(__dirname, 'main.js');
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const w = (f, s = '') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };

function setup() {
  const code = tmp('mn-code-');
  for (const f of ['.claude/hooks/cc-notify.js', '.claude/rules/git.md', '.claude/skills/react-core/SKILL.md', '.claude/CLAUDE.common.md']) w(path.join(code, f));
  w(path.join(code, 'manifest.json'), JSON.stringify({
    items: {
      'hook:bash-guard': { type: 'hook', state: 'lock', path: '.claude/hooks/cc-notify.js', hooks: [] },
      'hook:cc-notify': { type: 'hook', state: 'on', path: '.claude/hooks/cc-notify.js', hooks: [{ event: 'Stop', matcher: '', args: [] }] },
      'rule:git.md': { type: 'rule', state: 'on', path: '.claude/rules/git.md' },
      'skill:react-core': { type: 'skill', state: 'off', path: '.claude/skills/react-core' },
      'setting:claude-md': { type: 'setting', state: 'lock', key: 'claudeMd', path: '.claude/CLAUDE.common.md' },
      'setting:superpowers 플러그인': { type: 'setting', state: 'on', key: 'plugin:superpowers@m' },
    },
    hookOrder: { Stop: [{ id: 'hook:cc-notify', matcher: '', args: [] }] },
    relations: { bundles: { b: { title: '묶음 B', items: ['hook:cc-notify', 'rule:git.md'] } }, presets: { p1: { title: '프리셋 하나', enable: ['bundle:b'] } } },
    base: {},
  }));
  const home = tmp('mn-home-');
  for (const d of ['projects', 'plugins', 'plans']) fs.mkdirSync(path.join(home, '.claude', d), { recursive: true });
  const data = tmp('mn-data-');
  const proj = tmp('mn-proj-');
  return { code, home, data, proj };
}
function run(s, args, extraEnv = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], { cwd: s.proj, encoding: 'utf8', timeout: 30000,
    // USERPROFILE — 윈도우 홈은 os.homedir()(=USERPROFILE). HOME 만 바꾸면 실제 ~/.claude 를 쓰게 된다
    env: { ...process.env, HOME: s.home, USERPROFILE: s.home, GUGBAB_HOME: s.code, GUGBAB_DATA: s.data, GUGBAB_DEV: '1', ...extraEnv } });
}
// 연결된 항목인가 — 맥 심볼릭 링크 / 윈도우 파일은 하드링크(일반 파일, 2026-10-20)
const isLinked = (p) => { try { const st = fs.lstatSync(p); return st.isSymbolicLink() || (process.platform === 'win32' && st.isFile()); } catch { return false; } };

test('정상: prepare — 설정 폴더를 조립하고 그 경로를 출력', () => {
  const s = setup();
  const r = run(s, ['prepare']);
  assert.strictEqual(r.status, 0, r.stderr);
  const cfg = r.stdout.trim();
  assert.strictEqual(cfg, path.join(s.data, 'projects', path.basename(s.proj), '.claude'));
  assert.ok(isLinked(path.join(cfg, 'rules', 'git.md')));
  assert.ok(JSON.parse(fs.readFileSync(path.join(cfg, 'settings.json'), 'utf8')).hooks.Stop);
});

test('정상: off → 링크가 바로 빠지고, 룰이 바뀌면 재시작 표시', () => {
  const s = setup();
  const cfg = run(s, ['prepare']).stdout.trim();
  const r = run(s, ['off', 'rule:git.md']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /끔: rule:git\.md/);
  assert.ok(!fs.existsSync(path.join(cfg, 'rules', 'git.md')));
  assert.ok(fs.existsSync(path.join(cfg, '.gugbab-restart')));
  assert.match(r.stdout, /\/exit/);
});

test('정상: on bundle — 묶음 전체, --all 이면 모든 프로젝트(profile.json)', () => {
  const s = setup();
  run(s, ['prepare']);
  const r = run(s, ['on', 'skill:react-core', '--all']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(s.data, 'profile.json'), 'utf8')).enable, ['skill:react-core']);
  const r2 = run(s, ['off', 'bundle:b']);
  assert.match(r2.stdout, /끔: .*hook:cc-notify/);
  assert.match(r2.stdout, /rule:git\.md/);
  const st = JSON.parse(fs.readFileSync(path.join(s.data, 'projects', path.basename(s.proj), '.claude', 'settings.json'), 'utf8'));
  assert.strictEqual(st.hooks, undefined, '묶음을 끄면 그 훅만 있던 Stop 연결도 빠짐');
});

test('정상: status 는 프로젝트 이름과 켜진 수를 보여 줌', () => {
  const s = setup();
  const r = run(s, ['status']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(path.basename(s.proj)) && r.stdout.includes('룰 1/1'));
});

test('악성: 고정 항목 끄기 → 거부(exit 1), 설정 파일에 남기지 않음', () => {
  const s = setup();
  const r = run(s, ['off', 'hook:bash-guard']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /고정/);
  assert.ok(!fs.existsSync(path.join(s.data, 'projects', path.basename(s.proj), 'settings.json')));
});

test('악성: 모르는 이름·경로 조작 → 거부(exit 1)', () => {
  const s = setup();
  for (const bad of ['hook:nope', '../../etc/passwd', 'bundle:zz']) {
    const r = run(s, ['off', bad]);
    assert.strictEqual(r.status, 1, bad);
    assert.match(r.stderr, /모르는 항목|항목 이름/, bad);
  }
});

test('경계: manifest 가 깨지면 prepare 는 exit 1 + 안내', () => {
  const s = setup();
  fs.writeFileSync(path.join(s.code, 'manifest.json'), '{broken');
  const r = run(s, ['prepare']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /manifest/);
});

test('경계: 인자 없음·모르는 명령 → 사용법, on 에 항목 없음 → exit 1', () => {
  const s = setup();
  assert.match(run(s, []).stdout, /사용법/);
  assert.strictEqual(run(s, ['wat']).status, 1);
  assert.strictEqual(run(s, ['on']).status, 1);
});

test('정상: preset — 목록, 적용(--all 이면 profile)', () => {
  const s = setup();
  const list = run(s, ['preset']);
  assert.strictEqual(list.status, 0, list.stderr);
  assert.match(list.stdout, /p1 +프리셋 하나/);
  run(s, ['off', 'bundle:b', '--all']);
  const r = run(s, ['preset', 'p1', '--all']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /켬: .*hook:cc-notify/);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(s.data, 'profile.json'), 'utf8')), { enable: ['bundle:b'], disable: [] });
});

test('정상: 안 바뀌면 이유를 보여 줌 — 이 프로젝트 설정이 프로필을 덮고 있음', () => {
  const s = setup();
  run(s, ['on', 'hook:cc-notify']);
  const r = run(s, ['off', 'hook:cc-notify', '--all']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /hook:cc-notify: 이 프로젝트 설정 이\(가\) 켬으로 덮고 있음/);
});

test('정상: 묶음을 끈 뒤 그 안 항목만 다시 켜면 실제로 켜짐', () => {
  const s = setup();
  run(s, ['off', 'bundle:b']);
  const r = run(s, ['on', 'hook:cc-notify']);
  assert.match(r.stdout, /켬: hook:cc-notify/);
});

test('정상: harness --open --dry-run — comux 안이면 옆 창 나누기 계획을 보여 줌', () => {
  const s = setup();
  const r = run(s, ['harness', '--open', '--dry-run'], { COPAD_MUX: '1', COPAD_MUX_PANE: 'abc-1', TMUX: '' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /comux split --from abc-1/);
  assert.match(r.stdout, /harness --session/);
});

test('악성: 모르는 프리셋·프리셋 이름 조작 → 거부(exit 1)', () => {
  const s = setup();
  for (const bad of ['nope', '__proto__', '../p1']) {
    const r = run(s, ['preset', bad]);
    assert.strictEqual(r.status, 1, bad);
    assert.match(r.stderr, /모르는 프리셋/, bad);
  }
});

test('경계: harness 를 터미널 없이 부르면 화면을 못 띄운다고 안내(exit 1)', () => {
  const s = setup();
  const r = run(s, ['harness']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /터미널/);
  assert.match(r.stderr, /--open/);
});

test('정상: 이름에 공백·한글이 있는 설정 항목(플러그인)을 끄면 조립된 settings.json 의 enabledPlugins 가 false', () => {
  const s = setup();
  const cfg = run(s, ['prepare']).stdout.trim();
  const r = run(s, ['off', 'setting:superpowers 플러그인']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /끔: setting:superpowers 플러그인/);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(cfg, 'settings.json'), 'utf8')).enabledPlugins['superpowers@m'], false);
});

test('경계: first-run 은 터미널이 아니면 묻지 않고 조용히 끝(exit 0), 설정 파일도 만들지 않음', () => {
  const s = setup();
  const r = run(s, ['first-run']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  assert.ok(!fs.existsSync(path.join(s.data, 'projects', path.basename(s.proj), 'settings.json')));
});

test('경계: first-run — .gugbab.json 이 있어도 터미널이 아니면 안내 없이 조용히 끝, 표시 파일도 만들지 않음', () => {
  const s = setup();
  fs.writeFileSync(path.join(s.proj, '.gugbab.json'), '{}');
  const r = run(s, ['first-run']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  assert.ok(!fs.existsSync(path.join(s.data, 'projects', path.basename(s.proj), '.first-run-notice')));
});

test('악성: first-run 이 깨진 manifest 를 만나도 세션을 막지 않음(exit 0)', () => {
  const s = setup();
  fs.writeFileSync(path.join(s.code, 'manifest.json'), '{broken');
  const r = run(s, ['first-run', '-p', 'x']);
  assert.strictEqual(r.status, 0);
});

// ── claude-update — 실행할 때 Claude Code 먼저 업데이트 (2026-12-17) ──
// 래퍼가 self-update 앞에 부른다. 판정은 훅 모듈의 launchUpdate 가 하고, 이 명령은 건너뛸 때를 가리고 항상 0 으로 끝난다
function setupCu({ state = 'on', hookSrc } = {}) {
  const s = setup();
  const mf = path.join(s.code, 'manifest.json');
  const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
  m.items['hook:claude-version-check'] = { type: 'hook', state, path: '.claude/hooks/claude-version-check.js', hooks: [] };
  fs.writeFileSync(mf, JSON.stringify(m));
  s.cuLog = path.join(s.data, 'cu.json');
  // 가짜 훅 모듈 — 불린 인자를 기록하고 한 줄 알린다
  w(path.join(s.code, '.claude/hooks/claude-version-check.js'), hookSrc !== undefined ? hookSrc
    : `exports.launchUpdate = async (o) => { require('fs').writeFileSync(process.env.CU_LOG, JSON.stringify({ stateDir: o.stateDir })); o.say('Claude Code 1.0.0 → 1.0.1 업데이트 중…'); return { result: 'updated' }; };\n`);
  return s;
}
const runCu = (s, args = [], env = {}) => run(s, ['claude-update', ...args], { GUGBAB_DEV: '0', CU_LOG: s.cuLog, ...env });

test('정상: claude-update — 훅 모듈의 launchUpdate 를 이 설치의 상태 폴더로 부르고, 안내는 stderr 로만, 항상 exit 0', () => {
  const s = setupCu();
  const r = runCu(s, ['--model', 'opus']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '', 'stdout 은 쓰지 않음 (래퍼 출력 오염 방지)');
  assert.match(r.stderr, /^\[gugbab\] Claude Code 1\.0\.0 → 1\.0\.1 업데이트 중…$/m);
  assert.strictEqual(JSON.parse(fs.readFileSync(s.cuLog, 'utf8')).stateDir, path.join(s.data, 'state'));
});

test('경계: claude-update — 개발 모드·-p/--print 는 건너뜀 (스크립트를 3분까지 세우지 않게)', () => {
  for (const [args, env] of [[[], { GUGBAB_DEV: '1' }], [['-p', 'x'], {}], [['--model', 'opus', '--print'], {}]]) {
    const s = setupCu();
    const r = runCu(s, args, env);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(fs.existsSync(s.cuLog), false, JSON.stringify(args));
    assert.strictEqual(r.stdout + r.stderr, '');
  }
});

test('경계: claude-update — 세션을 열지 않는 호출(--version·--help·관리용 하위 명령)은 건너뛰고, 그런 낱말이 프롬프트·값 자리에 있을 뿐이면 그대로 올림', () => {
  for (const args of [['--version'], ['-v'], ['--help'], ['-h'], ['mcp', 'list'], ['plugin', 'install', 'x'], ['config', 'list'], ['doctor'], ['--model', 'opus', '--version']]) {
    const s = setupCu();
    assert.strictEqual(runCu(s, args).status, 0);
    assert.strictEqual(fs.existsSync(s.cuLog), false, JSON.stringify(args));
  }
  for (const args of [['mcp 설정 고쳐줘'], ['--model', 'opus', 'doctor'], ['fix the --versions flag'], ['-c'], ['--resume', 'mcp']]) {
    const s = setupCu();
    assert.strictEqual(runCu(s, args).status, 0);
    assert.strictEqual(fs.existsSync(s.cuLog), true, JSON.stringify(args));
  }
});

test('경계: claude-update — 이 프로젝트에서 claude-version-check 훅을 꺼 두었으면 올리지 않음', () => {
  const s = setupCu({ state: 'off' });
  const r = runCu(s);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.existsSync(s.cuLog), false);
});

test('악성·이상: claude-update — 훅 모듈이 없거나 깨졌거나 던지거나 거부해도, manifest 가 깨져도 exit 0 으로 실행을 막지 않음', () => {
  const cases = [
    ['모듈이 문법 오류', 'const = ;\n'],
    ['launchUpdate 가 함수 아님', "exports.launchUpdate = 'rm -rf ~';\n"],
    ['launchUpdate 가 거부', "exports.launchUpdate = async () => { throw new Error('boom'); };\n"],
    ['launchUpdate 가 바로 던짐', "exports.launchUpdate = () => { throw new Error('sync boom'); };\n"],
    ['모듈이 종료 코드만 바꿔 놓음', 'process.exitCode = 7;\n'],
  ];
  for (const [desc, src] of cases) {
    const s = setupCu({ hookSrc: src });
    const r = runCu(s);
    assert.strictEqual(r.status, 0, `${desc}: ${r.stderr}`);
    assert.strictEqual(r.stdout, '', desc);
  }
  const s = setupCu();
  fs.rmSync(path.join(s.code, '.claude/hooks/claude-version-check.js'));
  assert.strictEqual(runCu(s).status, 0, '모듈 없음');
  const t = setupCu();
  fs.writeFileSync(path.join(t.code, 'manifest.json'), '{broken');
  const r = runCu(t);
  assert.strictEqual(r.status, 0, 'manifest 깨짐');
  assert.strictEqual(fs.existsSync(t.cuLog), false, 'manifest 를 못 읽으면 올리지 않음');
});

test('정상(전 구간): 진짜 훅 모듈 + 가짜 claude + 가짜 레지스트리 — 새 버전이면 올린 뒤 끝나고, 한 시간 안 재실행은 조회조차 안 함', async (t) => {
  if (process.platform === 'win32') { t.skip('윈도우는 자동 실행 안 함 조건'); return; }
  const s = setupCu({ hookSrc: fs.readFileSync(path.join(__dirname, '..', '.claude', 'hooks', 'claude-version-check.js'), 'utf8') });
  const verFile = path.join(s.data, 'claude-ver');
  fs.writeFileSync(verFile, '2.1.348');
  const bin = path.join(tmp('mn-bin-'), 'claude');
  w(bin, `#!/bin/sh\nif [ "$1" = "update" ]; then echo run >> "${verFile}.runs"; printf 2.1.351 > "${verFile}"; echo "Successfully updated"; exit 0; fi\necho "$(cat "${verFile}") (Claude Code)"\n`);
  fs.chmodSync(bin, 0o755);
  let hits = 0;
  const server = require('http').createServer((req, res) => { hits++; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ version: '2.1.351' })); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const env = { ...process.env, HOME: s.home, GUGBAB_HOME: s.code, GUGBAB_DATA: s.data, GUGBAB_DEV: '0', GUGBAB_CLAUDE_BIN: bin, GUGBAB_TEST_NPM_LATEST_URL: `http://127.0.0.1:${server.address().port}/latest` };
  for (const k of ['GUGBAB_NO_CLAUDE_UPDATE', 'DISABLE_UPDATES', 'DISABLE_AUTOUPDATER', 'GUGBAB_STATE_DIR']) delete env[k];
  const go = (extra = {}) => new Promise((ok) => {
    const c = require('child_process').spawn(process.execPath, [MAIN, 'claude-update'], { cwd: s.proj, env: { ...env, ...extra } });
    let err = ''; c.stderr.on('data', (d) => { err += d; });
    c.on('exit', (code) => ok({ code, err }));
  });
  try {
    const r = await go();
    assert.strictEqual(r.code, 0, r.err);
    assert.match(r.err, /Claude Code 2\.1\.348 → 2\.1\.351 업데이트 중/);
    assert.match(r.err, /Claude Code 2\.1\.351 로 업데이트했습니다/);
    assert.strictEqual(fs.readFileSync(verFile, 'utf8'), '2.1.351');
    assert.strictEqual(fs.existsSync(path.join(s.data, 'state', 'claude-update.lock')), false, '잠금 풀림');
    const r2 = await go();
    assert.strictEqual(r2.code, 0);
    assert.strictEqual(r2.err, '', '한 시간 안 — 조용히');
    assert.strictEqual(hits, 1, '레지스트리는 한 번만 조회');
    assert.strictEqual(fs.readFileSync(`${verFile}.runs`, 'utf8').trim().split('\n').length, 1, 'claude update 는 한 번만');
    // 끄는 변수 — 기록이 없어도 조회하지 않음
    fs.rmSync(path.join(s.data, 'state', 'claude-version.json'));
    const r3 = await go({ GUGBAB_NO_CLAUDE_UPDATE: '1' });
    assert.strictEqual(r3.code, 0);
    assert.strictEqual(hits, 1, '끄면 조회하지 않음');
  } finally { server.close(); }
});
