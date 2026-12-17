// 업데이트 — 실행할 때 원격 하네스를 최신화 (계획서 4장 ①)
//   마지막 확인 후 1시간이 지났을 때만 git fetch (3초 제한, 실패·오프라인이면 건너뜀)
//   채널 stable = v* 태그 중 최신 / main = origin/main / branch = 설치 때 고른 origin/<브랜치>(PR 머지 전 시험). fast-forward 로만 갱신
//   로컬 변경이 있거나 fast-forward 가 안 되면 갱신하지 않고 경고 (덮어쓰지 않음)
//   개발 모드·버전 고정(--version)이면 확인하지 않음
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { renameRetry } = require('./winfs');

const INTERVAL_MS = 60 * 60 * 1000;
// 세션이 켜져 있는 동안의 확인 간격 — wrapper-version-check 훅이 질문할 때 이 간격이 지났으면 뒤에서 self-update 를 띄운다 (2026-10-23)
//   2026-12-17: 24시간 → 1시간 (실행할 때와 같은 간격 — 켜 둔 세션도 새 버전을 그날 안에 받게)
const SESSION_INTERVAL_MS = 60 * 60 * 1000;
// 업데이트 잠금 — 여러 세션·실행이 동시에 fetch·checkout 하지 않게. 이보다 오래된 잠금은 죽은 프로세스가 남긴 것으로 보고 넘겨받는다
const LOCK_STALE_MS = 10 * 60 * 1000;
// 윈도우는 git 첫 실행·자격 증명 관리자(GCM) 초기화가 느려 3초면 자주 fetch-failed — 8초 (2026-10-20)
const FETCH_TIMEOUT_MS = process.platform === 'win32' ? 8000 : 3000;
const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/; // 옵션처럼 보이는 이름·경로 조작 거부

// 자격 증명 창·프롬프트를 띄우지 않는다 — 세션 시작 전 자동 확인이 사용자 입력을 기다리며 멈추지 않게 (윈도우 GCM 창 대비)
const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
function git(cwd, args, timeout = 10000) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout, env: GIT_ENV }).trim();
}

// v<숫자>.<숫자>.<숫자> 만 — 프리릴리스·옵션처럼 보이는 이름은 제외
function latestTag(tags) {
  const ok = tags.filter(t => /^v\d+\.\d+\.\d+$/.test(t));
  ok.sort((a, b) => {
    const pa = a.slice(1).split('.').map(Number), pb = b.slice(1).split('.').map(Number);
    for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
    return 0;
  });
  return ok[ok.length - 1] || null;
}

function describe(cwd) {
  try { return git(cwd, ['describe', '--tags', '--exact-match', 'HEAD']); } catch { /* 태그 아님 */ }
  try { return git(cwd, ['rev-parse', '--short', 'HEAD']); } catch { return '?'; }
}

// 잠금 얻기 — 일반 파일만 만들고(wx), 남이 쥔 잠금이 오래됐거나 깨졌으면 지우고 한 번 더. 링크·폴더 자리면 손대지 않고 실패
function acquireLock(lockFile, now) {
  for (let i = 0; i < 2; i++) {
    try {
      fs.writeFileSync(lockFile, JSON.stringify({ at: now, pid: process.pid }), { flag: 'wx' });
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') return false;
    }
    let st;
    try { st = fs.lstatSync(lockFile); } catch { continue; } // 그 사이 풀림 → 다시
    if (!st.isFile()) return false;
    let at = NaN;
    try { at = Number(JSON.parse(fs.readFileSync(lockFile, 'utf8')).at); } catch { /* 깨짐 → 오래된 것으로 */ }
    const fresh = Number.isFinite(at) && at <= now && now - at < LOCK_STALE_MS;
    if (fresh) return false;
    try { fs.rmSync(lockFile); } catch { return false; }
  }
  return false;
}
function releaseLock(lockFile) {
  try {
    if (!fs.lstatSync(lockFile).isFile()) return;
    const v = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    if (v && v.pid === process.pid) fs.rmSync(lockFile);
  } catch { /* 이미 없음·남의 것 */ }
}

// 새 버전 실행 확인 (2026-12-17) — 갱신한 직후 그 버전의 디스패처·하위 명령이 실제로 뜨는지 본다. 문제 없으면 null, 있으면 사유
//   켜 둔 세션은 갱신 즉시 새 훅 코드로 돌기 때문에, 깨진 버전(문법 오류·빠진 파일·깨진 manifest)을 받으면 모든 세션의 훅이 한꺼번에 죽는다
//   → `node cli/hook.js --selfcheck` 가 "gugbab-hook-ok" 를 찍고 `node cli/main.js help` 가 0 으로 끝나야 통과. 아니면 checkLocked 가 되돌린다
const VERIFY_TIMEOUT_MS = process.platform === 'win32' ? 30000 : 10000;
function verifyHarness(codeHome) {
  const once = (file, args) => execFileSync(process.execPath, [path.join(codeHome, 'cli', file), ...args], {
    cwd: codeHome, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: VERIFY_TIMEOUT_MS, maxBuffer: 1024 * 1024,
    env: { ...process.env, GUGBAB_HOME: codeHome }, windowsHide: true,
  });
  // 시간 초과는 한 번 더 — 부하·백신 검사로 느렸을 뿐인 멀쩡한 버전을 되돌리지 않게. 두 번 다 끊기면 멈추는 버전으로 본다
  const run = (file, args) => {
    try { return once(file, args); } catch (e) {
      if (e && (e.code === 'ETIMEDOUT' || e.killed)) return once(file, args);
      throw e;
    }
  };
  const why = (e) => String((e && (e.stderr || e.message)) || '').trim().split('\n').filter(Boolean).pop() || '알 수 없는 오류';
  try { if (!/^gugbab-hook-ok$/m.test(run('hook.js', ['--selfcheck']))) return '훅 디스패처가 확인 응답을 하지 않음'; } catch (e) { return `훅 디스패처 실행 실패: ${why(e).slice(0, 200)}`; }
  try { run('main.js', ['help']); } catch (e) { return `하위 명령 실행 실패: ${why(e).slice(0, 200)}`; }
  return null;
}

function checkUpdate({ codeHome, stateDir, channel = 'stable', branch = null, dev = false, pin = null, now = Date.now(), verify = verifyHarness }) {
  if (dev) return { updated: false, skipped: 'dev' };
  if (pin) return { updated: false, skipped: 'pinned' };
  if (channel === 'branch' && (typeof branch !== 'string' || !BRANCH_RE.test(branch) || branch.includes('..'))) return { updated: false, skipped: 'bad-branch' };
  try { git(codeHome, ['rev-parse', '--git-dir']); } catch { return { updated: false, skipped: 'not-git' }; }

  const stampFile = path.join(stateDir, 'update-check.json');
  let last = 0;
  try { last = Number(JSON.parse(fs.readFileSync(stampFile, 'utf8')).at) || 0; } catch { /* 처음 */ }
  if (now - last < INTERVAL_MS && now >= last) return { updated: false, skipped: 'recent', lastCheckAt: last };
  try { fs.mkdirSync(stateDir, { recursive: true }); } catch { /* 아래 잠금에서 실패로 처리 */ }
  const lockFile = path.join(stateDir, 'update.lock');
  if (!acquireLock(lockFile, now)) return { updated: false, skipped: 'locked' };
  try {
    return checkLocked({ codeHome, stampFile, channel, branch, now, verify });
  } finally {
    releaseLock(lockFile);
  }
}

// 되돌린 커밋 기록(state/update-bad.json) — 일반 파일·작은 JSON·커밋 형식만 읽고(링크·폴더·위조 값은 없는 것으로), 임시 파일 → rename 으로 쓴다
const BAD_FILE = 'update-bad.json';
const BAD_RETRY_MS = 24 * 60 * 60 * 1000;
function readBad(f) {
  try {
    const st = fs.lstatSync(f);
    if (!st.isFile() || st.size > 1024) return null;
    const v = JSON.parse(fs.readFileSync(f, 'utf8'));
    return v && typeof v.sha === 'string' && /^[0-9a-f]{40}$/.test(v.sha) && Number.isFinite(v.at) && v.at > 0 ? { sha: v.sha, at: v.at } : null;
  } catch { return null; }
}
function writeBad(f, rec) {
  const tmpf = `${f}.${process.pid}.tmp`;
  try {
    try { if (!fs.lstatSync(f).isFile()) return false; } catch { /* 없음 → 새로 */ }
    fs.writeFileSync(tmpf, JSON.stringify(rec), { flag: 'wx' });
    renameRetry(tmpf, f);
    return true;
  } catch {
    try { if (fs.lstatSync(tmpf).isFile()) fs.rmSync(tmpf); } catch { /* 없음 */ }
    return false;
  }
}

function checkLocked({ codeHome, stampFile, channel, branch, now, verify }) {
  try { fs.writeFileSync(stampFile, JSON.stringify({ at: now })); } catch { /* 기록 실패는 무시 */ }

  try { git(codeHome, ['fetch', '--quiet', '--tags', '--force', 'origin'], FETCH_TIMEOUT_MS); } catch { return { updated: false, skipped: 'fetch-failed' }; }

  let target;
  let label;
  if (channel === 'main' || channel === 'branch') {
    label = channel === 'main' ? 'main' : branch;
    target = `refs/remotes/origin/${label}`;
  } else {
    label = latestTag(git(codeHome, ['tag', '--list', 'v*']).split('\n').filter(Boolean));
    if (!label) return { updated: false, skipped: 'no-tag' };
    target = `refs/tags/${label}`;
  }
  let targetSha, headSha;
  try { targetSha = git(codeHome, ['rev-parse', `${target}^{commit}`]); headSha = git(codeHome, ['rev-parse', 'HEAD']); } catch { return { updated: false, skipped: 'no-target' }; }
  if (targetSha === headSha) return { updated: false, skipped: 'up-to-date', version: describe(codeHome) };
  // 실행 확인에 실패해 되돌린 커밋은 24시간 동안 다시 받아 보지 않는다 — 확인 간격이 한 시간이라, 그대로 두면 깨진 버전이
  // 고쳐질 때까지 매시간 "바꿈 → 확인 실패 → 되돌림" 을 되풀이하며 그때마다 켜 둔 세션의 훅이 잠깐 깨진 코드로 돈다.
  // 다른 커밋(고친 새 버전)이 올라오면 바로 받는다. `gugbab-claude update` 는 이 기록을 지우고 바로 다시 시도
  const badFile = path.join(path.dirname(stampFile), BAD_FILE);
  const bad0 = readBad(badFile);
  if (bad0 && bad0.sha === targetSha && bad0.at <= now && now - bad0.at < BAD_RETRY_MS) return { updated: false, skipped: 'broken' };

  if (git(codeHome, ['status', '--porcelain', '--untracked-files=no'])) {
    return { updated: false, skipped: 'local-changes', message: `[gugbab] 하네스 폴더에 로컬 변경이 있어 업데이트하지 않았습니다 (${codeHome})` };
  }
  try { git(codeHome, ['merge-base', '--is-ancestor', headSha, targetSha]); } catch {
    return { updated: false, skipped: 'not-ff', message: `[gugbab] 원격 이력이 달라 fast-forward 할 수 없어 업데이트하지 않았습니다 — \`gugbab-claude doctor\`` };
  }
  const from = describe(codeHome);
  try {
    if (channel !== 'stable') git(codeHome, ['merge', '--ff-only', '--quiet', targetSha]);
    else git(codeHome, ['checkout', '--quiet', '--detach', targetSha]);
  } catch (e) { return { updated: false, skipped: 'failed', message: `[gugbab] 업데이트 실패: ${e.message.split('\n')[0]}` }; }
  const to = channel === 'stable' ? label : `${label} ${describe(codeHome)}`;
  // 새 버전이 실제로 뜨는지 확인 — 안 뜨면 이전 커밋으로 되돌린다(바로 위에서 로컬 변경이 없음을 확인했으므로 잃는 것이 없다)
  //   같은 버전은 확인 시각(update-check.json) 때문에 한 시간 뒤에야 다시 시도한다. `gugbab-claude update` 는 바로 다시 시도
  let bad = null;
  try { bad = typeof verify === 'function' ? verify(codeHome) : null; } catch (e) { bad = `확인 중 오류: ${String(e && e.message).split('\n')[0]}`; }
  if (bad) {
    try {
      if (channel !== 'stable') git(codeHome, ['reset', '--quiet', '--hard', headSha]);
      else git(codeHome, ['checkout', '--quiet', '--detach', headSha]);
    } catch (e) {
      return { updated: false, skipped: 'failed', message: `[gugbab] 새 버전(${to})이 실행 확인에 실패했고(${bad}) 이전 버전으로 되돌리지도 못했습니다: ${e.message.split('\n')[0]} — \`gugbab-claude doctor\`` };
    }
    writeBad(badFile, { sha: targetSha, at: now });
    return { updated: false, skipped: 'broken', message: `[gugbab] 새 버전(${to})이 실행 확인에 실패해 이전 버전(${from})을 유지합니다 — ${bad}` };
  }
  return { updated: true, from, to, message: `[gugbab] 하네스 ${from} → ${to}` };
}

// 채널 기록(state/channel.json) — install.sh 가 설치 폴더에 쓴다. 설치 폴더 것을 먼저, 없으면 데이터 폴더 것
// (데이터 폴더를 GUGBAB_DATA 로 따로 두면 두 위치가 달라진다 — 2026-10-17 실측). 일반 파일·객체만, 링크는 무시
function readChannel({ codeHome, stateDir }) {
  for (const dir of [codeHome && path.join(codeHome, 'state'), stateDir]) {
    if (!dir) continue;
    const f = path.join(dir, 'channel.json');
    try {
      if (!fs.lstatSync(f).isFile()) continue;
      const v = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (v && typeof v === 'object' && !Array.isArray(v)) return v;
    } catch { /* 없음·깨짐 → 다음 위치 */ }
  }
  return {};
}

// 지금 버전과 채널 — status·doctor 가 보여 준다
function versionInfo({ codeHome, stateDir, dev = false }) {
  const ch = readChannel({ codeHome, stateDir });
  let isGit = true;
  try { git(codeHome, ['rev-parse', '--git-dir']); } catch { isGit = false; }
  if (!isGit) return { version: '?', channel: 'stable', text: '? (git 저장소가 아님)', hint: null };
  let tag = null;
  try { tag = git(codeHome, ['describe', '--tags', '--exact-match', 'HEAD']); } catch { /* 태그 위가 아님 */ }
  if (tag && !/^v\d+\.\d+\.\d+$/.test(tag)) tag = null;
  let short = '?';
  try { short = git(codeHome, ['rev-parse', '--short', 'HEAD']); } catch { /* 무시 */ }
  const version = tag || short;
  if (dev) return { version, channel: 'dev', text: `${version} (개발 모드 — 자동 최신화 끔)`, hint: null };
  const pin = typeof ch.pin === 'string' && /^v\d+\.\d+\.\d+$/.test(ch.pin) ? ch.pin : null;
  if (pin) return { version, channel: 'pinned', text: `${version} (고정 — 자동 최신화 끔, 바꾸려면 설치 명령을 다시)`, hint: null };
  if (ch.channel === 'branch' && typeof ch.branch === 'string' && BRANCH_RE.test(ch.branch) && !ch.branch.includes('..')) {
    return { version, channel: 'branch', text: `${ch.branch} ${short} (브랜치 시험 채널 — 그 브랜치를 따라감)`, hint: null };
  }
  if (ch.channel === 'main') {
    let latest = null;
    try { latest = latestTag(git(codeHome, ['tag', '--list', 'v*']).split('\n').filter(Boolean)); } catch { /* 무시 */ }
    return { version, channel: 'main', text: `main ${short} (main 채널 — main 최신 커밋을 따라감)`,
      hint: latest ? `안정 버전 ${latest} 이 있습니다 — 버전(태그)만 받으려면 설치 명령을 다시 실행하세요 (기본 stable)` : null };
  }
  return { version, channel: 'stable', text: `${version} (stable — 최신 v* 태그를 따라감)`, hint: null };
}

// 이번 실행의 업데이트 확인 결과 기록(state/last-check.json) — wrapper-version-check 훅이 세션 시작 때 사용자에게 보여 준다 (2026-10-19)
//   launch = 래퍼가 실행마다 새로 만드는 값(GUGBAB_LAUNCH). 훅은 자기 세션의 launch 와 같을 때만 결과를 보여 주고 한 번 보여 주면 shown 표시
//   링크·폴더 자리에는 쓰지 않음, 임시 파일 → rename 으로 통째로 바꿈
const LAUNCH_RE = /^\d{1,10}-\d{1,13}$/;
const RESULTS = new Set(['updated', 'up-to-date', 'recent', 'fetch-failed', 'pinned', 'local-changes', 'not-ff', 'failed', 'no-tag', 'no-target', 'not-git', 'bad-branch', 'error', 'locked', 'broken']);
function writeLastCheck({ stateDir, launch, result, now = Date.now() }) {
  if (typeof launch !== 'string' || !LAUNCH_RE.test(launch) || !result || result.skipped === 'dev') return false;
  const kind = result.updated ? 'updated' : result.skipped;
  if (!RESULTS.has(kind)) return false;
  const rec = { launch, at: now, result: kind };
  if (kind === 'updated') { rec.from = result.from; rec.to = result.to; }
  if (kind === 'recent' && Number.isFinite(result.lastCheckAt)) rec.lastCheckAt = result.lastCheckAt;
  const f = path.join(stateDir, 'last-check.json');
  const tmpf = `${f}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    try { if (!fs.lstatSync(f).isFile()) return false; } catch { /* 없음 → 새로 */ }
    fs.writeFileSync(tmpf, JSON.stringify(rec), { flag: 'wx' });
    renameRetry(tmpf, f);
    return true;
  } catch {
    try { if (fs.lstatSync(tmpf).isFile()) fs.rmSync(tmpf); } catch { /* 없음 */ }
    return false;
  }
}

module.exports = { checkUpdate, verifyHarness, BAD_FILE, BAD_RETRY_MS, latestTag, versionInfo, readChannel, writeLastCheck, INTERVAL_MS, SESSION_INTERVAL_MS, LOCK_STALE_MS };
