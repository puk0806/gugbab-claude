#!/usr/bin/env node
// gugbab-claude 하위 명령 — bin/gugbab-claude 가 부른다
//   prepare [--no-update]   업데이트 → 프로젝트 확인 → 조립, 설정 폴더 경로를 stdout 으로 (래퍼 실행 직전)
//   self-update             업데이트만 — 갱신됐으면 exit 10 (래퍼가 새 버전으로 다시 실행, 2026-10-19)
//   claude-update [claude 인자…]  Claude Code 먼저 업데이트 (래퍼가 self-update 앞에 부름, 2026-12-17) — 항상 exit 0
//   compose                 조립만
//   status                  이 프로젝트에 적용된 항목 요약
//   doctor                  설치·조립 상태 점검
//   on|off <항목> [--all]   켜기·끄기 (기본 = 이 프로젝트, --all = 모든 프로젝트)
//   preset [이름] [--all]   프리셋 목록 / 적용 (블록·묶음 조합)
//   first-run [claude 인자…] 프로젝트에서 처음 실행할 때 기본 프리셋 고르기 (래퍼가 세션 직전에 부름, 묻지 않을 때는 조용히 끝)
//   harness                 켜기·끄기 화면(TUI) — 터미널에서
//   harness --open          화면을 comux 옆 창 · tmux 팝업 · 새 터미널 창에 띄움 (/harness 가 부름, --dry-run 은 계획만)
'use strict';
const fs = require('fs');
const path = require('path');
const { getPaths } = require('./paths');
const { resolveProject } = require('./project');
const { resolve, expand } = require('./resolve');
const { loadLayers, readJsonObject, readSkipped } = require('./layers');
const { applyToggle, applyPreset, explainUnchanged, commitLayer, layerIndex } = require('./apply');
const { compose } = require('./compose');
const { checkUpdate, readChannel, writeLastCheck } = require('./update');
const { runDoctor } = require('./doctor');
const { statusLines } = require('./status');

const USAGE = `사용법: gugbab-claude [claude 인자…]
       gugbab-claude status | doctor | update
       gugbab-claude on|off <항목|bundle:이름|block:이름> [--all]
       gugbab-claude preset [이름] [--all]
       gugbab-claude harness [--open [--dry-run]]   켜기·끄기 화면
       gugbab-claude --raw [claude 인자…]   하네스 없이 실행`;

const args = process.argv.slice(2);
const cmd = args[0];
const paths = getPaths();

// state/channel.json — install.sh 가 기록 (stable · main · branch + 브랜치 이름)
function channelOf(ch) {
  if (ch.channel === 'main') return { channel: 'main' };
  if (ch.channel === 'branch') return { channel: 'branch', branch: typeof ch.branch === 'string' ? ch.branch : null };
  return { channel: 'stable' };
}
// claude-version-check 훅이 남긴 기록(<데이터>/state/claude-version.json)의 한 줄 요약 — 훅이 없거나 기록이 없으면 null
function claudeVersionSummary() {
  try { return require(path.join(paths.harnessRoot, 'hooks', 'claude-version-check.js')).readClaudeVersionState(paths.stateDir).summary || null; } catch { return null; }
}
function fail(msg) { process.stderr.write(msg + '\n'); process.exit(1); }
function loadManifest() {
  try { return JSON.parse(fs.readFileSync(paths.manifestPath, 'utf8')); }
  catch (e) { return fail(`[gugbab] manifest.json 을 읽지 못했습니다 (${paths.manifestPath}): ${e.message}`); }
}
function context() {
  const manifest = loadManifest();
  const project = resolveProject(process.cwd(), paths.dataDir);
  const resolved = resolve(manifest, loadLayers(paths, project));
  return { manifest, project, resolved };
}
function report(lines) {
  const uniq = [...new Set(lines)];
  if (!uniq.length) return;
  const shown = uniq.slice(0, 8).map(l => `[gugbab] ${l}`);
  if (uniq.length > 8) shown.push(`[gugbab] …외 ${uniq.length - 8}개 — gugbab-claude status`);
  process.stderr.write(shown.join('\n') + '\n');
}

// 자동 업데이트 한 번 — 실패는 알리고 넘어간다
//   래퍼가 넘긴 실행 값(GUGBAB_LAUNCH)이 있으면 결과를 state/last-check.json 에 남긴다 → 세션 시작 때 훅이 화면에 보여 줌 (2026-10-19)
function autoUpdate() {
  const ch = readChannel({ codeHome: paths.codeHome, stateDir: paths.stateDir });
  let r;
  try {
    r = checkUpdate({ codeHome: paths.codeHome, stateDir: paths.stateDir, ...channelOf(ch), dev: paths.dev, pin: typeof ch.pin === 'string' ? ch.pin : null });
    if (r.message) process.stderr.write(r.message + '\n');
  } catch (e) { process.stderr.write(`[gugbab] 업데이트 확인 실패(무시): ${e.message}\n`); r = { updated: false, skipped: 'error' }; }
  writeLastCheck({ stateDir: paths.stateDir, launch: process.env.GUGBAB_LAUNCH, result: r });
  return r;
}

function prepare(withUpdate) {
  if (withUpdate) autoUpdate();
  const { manifest, project, resolved } = context();
  const r = compose({ manifest, paths, project, resolved });
  report([
    ...resolved.warnings,
    ...r.warnings,
    ...resolved.refused.map(x => `🔒 고정이라 끄지 못함: ${x.id} (${x.source})`),
    ...resolved.unknown.map(x => `모르는 이름 무시: ${x}`),
  ]);
  return project;
}

// 층 하나를 고치고 결과를 알린다 — 안 바뀌었으면 왜 그런지(고정·위쪽 층·의존)를 같이
function changeAndReport({ manifest, project, all, ids, action, mutate, title }) {
  const scope = all ? 'profile' : 'project';
  let r;
  try { r = commitLayer({ manifest, paths, project, scope, mutate }); } catch (e) { fail(`[gugbab] ${e.message}`); }
  const lines = [`[gugbab] ${title ? `${title} → ` : ''}${all ? '모든 프로젝트' : `이 프로젝트(${project.id})`}에 기록했습니다`];
  if (r.turnedOn.length) lines.push(`  켬: ${r.turnedOn.join(', ')}`);
  if (r.turnedOff.length) lines.push(`  끔: ${r.turnedOff.join(', ')}`);
  const why = explainUnchanged(ids, action, r.layers, r.after, layerIndex(scope), manifest);
  if (!r.turnedOn.length && !r.turnedOff.length) lines.push('  바뀐 항목 없음');
  if (!(why.length === 1 && why[0] === '이미 그 상태입니다') || (!r.turnedOn.length && !r.turnedOff.length)) {
    for (const w of why.slice(0, 6)) lines.push(`  · ${w}`);
    if (why.length > 6) lines.push(`  · …외 ${why.length - 6}개`);
  }
  for (const wmsg of r.after.warnings) lines.push(`  ⚠ ${wmsg}`);
  lines.push(r.needRestart ? '  룰·에이전트·설정이 바뀌었습니다 — /exit 하면 래퍼가 대화를 이어서(--continue) 다시 시작합니다' : '  훅·스킬·커맨드는 바로 반영됩니다');
  process.stdout.write(lines.join('\n') + '\n');
}

switch (cmd) {
  case 'prepare': {
    const project = prepare(!args.includes('--no-update'));
    process.stdout.write(project.configDir + '\n');
    break;
  }
  case 'compose':
    prepare(false);
    break;
  case 'self-update':
    // 래퍼 전용 — 갱신됐으면 종료 코드 10 (래퍼가 새 버전 자신으로 다시 실행), 아니면 0. stdout 은 쓰지 않는다
    process.exit(autoUpdate().updated ? 10 : 0);
    break;
  case 'claude-update': {
    // 래퍼 전용 (2026-12-17) — claude 를 띄우기 전에 Claude Code 를 먼저 올린다(하네스 업데이트보다 앞). 항상 exit 0, stdout 은 쓰지 않는다
    //   건너뜀: 개발 모드 · -p/--print(스크립트를 3분까지 세우지 않게) · GUGBAB_NO_CLAUDE_UPDATE=1 · claude-version-check 훅을 끈 프로젝트
    //   판정·한도(한 시간에 한 번, 180초)·기록은 훅 모듈의 launchUpdate 가 한다. 어떤 오류든 실행을 막지 않는다
    const rest = args.slice(1);
    //   세션을 열지 않는 호출(--version·--help, claude 의 관리용 하위 명령)도 건너뜀 — 버전 한 줄 보려고 3분을 기다리지 않게
    const QUICK_FLAGS = new Set(['-p', '--print', '-v', '--version', '-h', '--help']);
    const QUICK_CMDS = new Set(['mcp', 'plugin', 'plugins', 'config', 'doctor', 'install', 'update', 'auth', 'setup-token', 'agents']);
    if (paths.dev || rest.some(a => QUICK_FLAGS.has(a)) || QUICK_CMDS.has(rest[0])) process.exit(0);
    let launchUpdate = null;
    try {
      const manifest = JSON.parse(fs.readFileSync(paths.manifestPath, 'utf8'));
      const project = resolveProject(process.cwd(), paths.dataDir);
      if (resolve(manifest, loadLayers(paths, project)).enabled.has('hook:claude-version-check')) {
        launchUpdate = require(path.join(paths.harnessRoot, 'hooks', 'claude-version-check.js')).launchUpdate;
      }
    } catch { launchUpdate = null; }
    if (typeof launchUpdate !== 'function') process.exit(0);
    // Ctrl+C — 기본 동작(바로 종료)이면 잠금이 남는다. 받아 두면 `claude update` 만 끝나고 launchUpdate 가 잠금을 풀고 돌아온다
    process.on('SIGINT', () => {});
    // 바로 던지는 경우(동기 예외)까지 받는다 — 이 명령의 실패가 claude 실행을 막으면 안 된다
    Promise.resolve().then(() => launchUpdate({ stateDir: paths.stateDir, say: (m) => process.stderr.write(`[gugbab] ${m}\n`) })).then(() => process.exit(0), () => process.exit(0));
    break;
  }
  case 'status': {
    const { manifest, project, resolved } = context();
    const version = require('./update').versionInfo({ codeHome: paths.codeHome, stateDir: paths.stateDir, dev: paths.dev });
    process.stdout.write(statusLines({ manifest, resolved, project, paths, skipped: readSkipped(project.configDir), version, claudeVersion: claudeVersionSummary() }).join('\n') + '\n');
    break;
  }
  case 'doctor': {
    const project = resolveProject(process.cwd(), paths.dataDir);
    const res = runDoctor({ paths, project });
    const icon = { ok: '✓', warn: '⚠', fail: '✗', info: '·' };
    process.stdout.write(res.map(x => `${icon[x.level]} ${x.msg}`).join('\n') + '\n');
    process.exit(res.some(x => x.level === 'fail') ? 1 : 0);
    break;
  }
  case 'update': {
    const ch = readChannel({ codeHome: paths.codeHome, stateDir: paths.stateDir });
    try { fs.rmSync(path.join(paths.stateDir, 'update-check.json'), { force: true }); } catch { /* 없음 */ }
    // 직접 부른 업데이트는 "실행 확인에 실패해 되돌린 커밋" 기록도 지우고 바로 다시 시도한다 (2026-12-17)
    try { fs.rmSync(path.join(paths.stateDir, require('./update').BAD_FILE), { force: true }); } catch { /* 없음 */ }
    const r = checkUpdate({ codeHome: paths.codeHome, stateDir: paths.stateDir, ...channelOf(ch), dev: paths.dev, pin: null });
    process.stdout.write((r.message || `[gugbab] ${r.updated ? '갱신됨' : r.skipped === 'up-to-date' ? `이미 최신 (${r.version})` : `건너뜀 (${r.skipped})`}`) + '\n');
    break;
  }
  case 'on':
  case 'off': {
    const id = args[1];
    const all = args.includes('--all');
    if (!id || id.startsWith('--')) fail('[gugbab] 켜거나 끌 항목을 적어 주세요 — 예: gugbab-claude off hook:cc-notify');
    const { manifest, project, resolved: before } = context();
    const ids = expand(id, manifest);
    if (!ids || !ids.length) fail(`[gugbab] 모르는 항목입니다: ${id} — gugbab-claude status 로 이름을 확인하세요`);
    if (cmd === 'off' && ids.every(i => before.locked.has(i))) fail(`[gugbab] 🔒 고정 항목이라 끌 수 없습니다: ${id}`);
    changeAndReport({ manifest, project, all, ids, action: cmd, mutate: (l) => applyToggle(l, cmd, id, manifest) });
    break;
  }
  case 'preset': {
    const name = args[1] && !args[1].startsWith('--') ? args[1] : null;
    const all = args.includes('--all');
    const manifest = loadManifest();
    const presets = (manifest.relations || {}).presets || {};
    if (!name) {
      const lines = ['프리셋 — gugbab-claude preset <이름> [--all] (블록·묶음을 한 번에 켬)'];
      for (const [n, p] of Object.entries(presets)) lines.push(`  ${n.padEnd(16)} ${p.title || ''}  (${(p.enable || []).join(', ')})`);
      process.stdout.write(lines.join('\n') + '\n');
      break;
    }
    if (!Object.prototype.hasOwnProperty.call(presets, name)) fail(`[gugbab] 모르는 프리셋입니다: ${name} — gugbab-claude preset 으로 목록 확인`);
    const project = resolveProject(process.cwd(), paths.dataDir);
    const ids = [...new Set(presets[name].enable.flatMap(g => expand(g, manifest) || []))];
    changeAndReport({ manifest, project, all, ids, action: 'on', mutate: (l) => applyPreset(l, name, manifest), title: `프리셋 ${name}` });
    break;
  }
  case 'first-run': {
    // 세션을 막지 않는다 — 어떤 오류든 조용히 끝내고 래퍼는 그대로 claude 를 띄운다
    try {
      const manifest = JSON.parse(fs.readFileSync(paths.manifestPath, 'utf8')); // loadManifest 는 실패 때 exit 1 이라 여기선 직접 읽는다
      const project = resolveProject(process.cwd(), paths.dataDir);
      const { shouldAsk, noticeSkipOnce, runFirstRun } = require('./first-run');
      const sa = shouldAsk({ project, argv: args.slice(1), isTTY: !!(process.stdin.isTTY && process.stdout.isTTY), env: process.env, manifest });
      if (!sa.ask) {
        if (sa.notice && noticeSkipOnce({ project })) process.stdout.write('', () => process.exit(0)); // 안내가 다 나간 뒤 끝냄 (윈도우 터미널 쓰기는 비동기)
        else process.exit(0);
        break;
      }
      runFirstRun({ manifest, paths, project }).then(() => process.exit(0), () => process.exit(0));
    } catch { process.exit(0); }
    break;
  }
  case 'harness': {
    const manifest = loadManifest();
    if (args.includes('--open')) {
      const { planLaunch, describePlan, launch, rootFromConfigDir } = require('./open');
      const root = rootFromConfigDir(process.env, paths.projectsDir) || resolveProject(process.cwd(), paths.dataDir).root;
      let plan;
      try { plan = planLaunch({ env: process.env, platform: process.platform, bin: path.join(paths.codeHome, 'bin', 'gugbab-claude'), root }); } catch (e) { fail(`[gugbab] ${e.message}`); }
      if (args.includes('--dry-run')) { process.stdout.write(`[${plan.kind}]\n${describePlan(plan)}\n`); break; }
      try { process.stdout.write(`[gugbab] ${launch(plan)}\n`); } catch (e) { fail(`[gugbab] ${e.message}`); }
      break;
    }
    if (!process.stdin.isTTY || !process.stdout.isTTY) fail('[gugbab] 켜기·끄기 화면은 터미널에서만 띄울 수 있습니다 — claude 안에서는 /harness (= gugbab-claude harness --open)');
    const project = resolveProject(process.cwd(), paths.dataDir);
    const { runTui, summaryLines } = require('./tui');
    const session = args.includes('--session');
    // macOS 새 터미널 창으로 띄운 경우(/harness, open.js) — 끝나면 그 창도 닫는다. 닫기 도우미는 화면이 도는 지금 띄워야
    // "실행 중인 창"으로 이 창을 정확히 고른다. 오류로 끝나면 도우미를 멈춰 창을 남겨 둔다(오류 내용을 보게)
    const open = session && args.includes('--close-terminal') && process.platform === 'darwin' ? require('./open') : null;
    const tty = open ? open.currentTty() : null;
    let closer = null;
    if (tty) { try { closer = open.scheduleTerminalClose({ tty }); } catch { closer = null; /* 창은 남지만 설정은 저장됨 */ } }
    runTui({ manifest, paths, project, holdOnExit: session })
      .then((r) => { if (!session) process.stdout.write(summaryLines(r).join('\n') + '\n'); process.exit(0); })
      .catch((e) => { if (closer && closer.pid) { try { process.kill(closer.pid); } catch { /* 이미 끝남 */ } } fail(`[gugbab] ${e.message}`); });
    break;
  }
  case undefined:
  case 'help':
  case '--help':
    process.stdout.write(USAGE + '\n');
    break;
  default:
    fail(`[gugbab] 모르는 명령: ${cmd}\n${USAGE}`);
}
