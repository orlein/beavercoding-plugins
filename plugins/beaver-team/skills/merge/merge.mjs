// beaver-team 병합 스크립트. 비서가 beaver-team:merge 스킬로 실행한다.
// 훅을 쓰지 않고, 역할의 결과가 원래 작업 공간에 들어오는 지점(병합)에서 검증을 강제한다.
//
// 사용법: node merge.mjs <명령> [대상]
//   list              beaver-team 역할의 worktree 목록과 상태
//   verify [경로]     검증 명령 실행. 경로를 생략하면 원래 작업 공간
//   check <대상>      역할의 worktree에서 준비 명령(처음 한 번)과 검증 명령 실행
//   merge <대상>      check → 병합 방식에 따라 병합 → 원래 작업 공간에서 검증 → 정리
//   cleanup <대상>    worktree와 브랜치 정리 (강제 삭제하지 않음)
// 대상: 브랜치 이름 또는 worktree 경로
//
// 종료 코드: 0 성공, 1 검증 실패, 2 병합 충돌, 3 사전 조건 불충족이나 사용법 오류
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, statSync, appendFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";

const META_DIR = ".beaver";
const LOCK_STALE_MS = 60 * 60 * 1000;
const OUTPUT_CAP = 1024 * 1024;
const isWindows = process.platform === "win32";

const EXIT = { ok: 0, verifyFailed: 1, conflict: 2, precondition: 3 };

// ---- 출력과 종료 ----

const say = (line = "") => process.stdout.write(line + "\n");

let releaseLock = () => {};

function finish(code, result, detail = {}) {
  releaseLock();
  log({ result, ...detail });
  say("");
  say(`결과: ${result}`);
  process.exit(code);
}

// ---- git ----

function git(cwd, args) {
  const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", windowsHide: true });
  return { ok: r.status === 0, raw: r.stdout || "", out: (r.stdout || "").trim(), err: (r.stderr || "").trim() };
}

function gitOut(cwd, args) {
  const r = git(cwd, args);
  return r.ok ? r.out : null;
}

// 같은 위치를 가리키는 다른 표기를 하나로 맞춘다.
// macOS의 /var와 /private/var 같은 심볼릭 링크, Windows의 짧은 이름(RUNNER~1)을 실제 경로로 바꾼다.
function normalize(path) {
  let p = resolve(path);
  try {
    p = realpathSync.native(p);
  } catch {
    // 없는 경로는 그대로 비교한다.
  }
  p = p.replace(/[\\/]+$/, "");
  return isWindows ? p.toLowerCase() : p;
}

const samePath = (a, b) => normalize(a) === normalize(b);

// 저장소에 연결된 worktree 목록. [{ path, branch }]
function listWorktrees(root) {
  const out = gitOut(root, ["worktree", "list", "--porcelain"]);
  if (!out) return [];
  const entries = [];
  let current = null;
  for (const line of out.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      current = { path: line.slice("worktree ".length), branch: null };
      entries.push(current);
    } else if (current && line.startsWith("branch ")) {
      current.branch = line.slice("branch ".length).replace(/^refs\/heads\//, "");
    }
  }
  return entries;
}

function readMarker(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, META_DIR, "agent.json"), "utf8"));
  } catch {
    return null;
  }
}

// 대상(브랜치 이름이나 경로)에 해당하는 역할의 worktree. 원래 작업 공간과 표식 없는 worktree는 대상이 아니다.
function findWorktree(root, target) {
  if (!target) finish(EXIT.precondition, "사용법 오류", { reason: "대상(브랜치 이름 또는 worktree 경로)이 필요합니다" });
  const all = listWorktrees(root).filter((w) => !samePath(w.path, root));
  const byPath = existsSync(target) ? all.find((w) => samePath(w.path, target)) : null;
  const found = byPath || all.find((w) => w.branch === target);
  if (!found) {
    say(`"${target}"에 해당하는 worktree가 없습니다. \`node merge.mjs list\`로 목록을 확인하세요.`);
    finish(EXIT.precondition, "대상 없음", { target });
  }
  const marker = readMarker(found.path);
  if (!marker) {
    say(`${found.path}에 beaver-team 표식(${META_DIR}/agent.json)이 없습니다.`);
    say("역할이 시작 절차를 수행하지 않았거나, 대표나 다른 도구가 만든 worktree입니다. 이 스크립트는 다루지 않습니다.");
    finish(EXIT.precondition, "표식 없음", { target, workdir: found.path });
  }
  if (!found.branch) {
    say(`${found.path}는 브랜치가 아닌 커밋을 가리키고 있어(detached HEAD) 병합할 수 없습니다.`);
    finish(EXIT.precondition, "브랜치 없음", { workdir: found.path });
  }
  return { ...found, role: marker.role, task: marker.task };
}

// ---- 설정과 기록 ----

const cwd = process.cwd();
const root = gitOut(cwd, ["rev-parse", "--show-toplevel"]);
if (!root) {
  say("git 저장소 안에서 실행해야 합니다.");
  process.exit(EXIT.precondition);
}

function loadConfig() {
  try {
    return JSON.parse(readFileSync(join(root, "ops", "team.json"), "utf8"));
  } catch {
    return null;
  }
}

const config = loadConfig();
if (!config) {
  say("ops/team.json이 없거나 읽을 수 없습니다. /beaver-team:init으로 설치한 프로젝트에서 실행하세요.");
  process.exit(EXIT.precondition);
}

const verifyConfig = config.verify || {};
const commands = Array.isArray(verifyConfig.commands) ? verifyConfig.commands : [];
const timeoutSec = verifyConfig.timeoutSec || 600;
const totalTimeoutSec = verifyConfig.totalTimeoutSec || 1500;
const setupCommands = (config.worktree && config.worktree.setup) || [];
const mergeConfig = config.merge || {};
const strategy = mergeConfig.strategy || "merge";
const remote = mergeConfig.remote || "origin";

const [command, target] = process.argv.slice(2);
let logBase = { event: command };

function log(entry) {
  if (config.log === false) return;
  try {
    mkdirSync(join(root, "ops"), { recursive: true });
    const line = JSON.stringify({ time: new Date().toISOString(), ...logBase, ...entry });
    appendFileSync(join(root, "ops", "audit-log.jsonl"), line + "\n", "utf8");
  } catch {
    // 기록 실패가 작업을 막지 않게 한다
  }
}

// 원래 작업 공간을 바꾸는 명령은 한 번에 하나만 실행한다
function takeLock() {
  const dir = join(root, "ops", ".state");
  const path = join(dir, "merge.lock");
  mkdirSync(dir, { recursive: true });
  try {
    if (existsSync(path) && Date.now() - statSync(path).mtimeMs > LOCK_STALE_MS) rmSync(path, { force: true });
    writeFileSync(path, String(process.pid), { flag: "wx" });
  } catch {
    say(`다른 병합이 진행 중입니다(${path}). 끝난 뒤 다시 실행하세요. 1시간 넘게 남아 있으면 비정상 종료한 것이므로 지워도 됩니다.`);
    finish(EXIT.precondition, "다른 병합 진행 중");
  }
  releaseLock = () => {
    rmSync(path, { force: true });
    releaseLock = () => {};
  };
}

// ---- 명령 실행 ----

// 시간 초과 시 셸이 띄운 하위 프로세스까지 모두 종료한다
function killTree(child) {
  try {
    if (isWindows) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    // 이미 종료된 프로세스면 무시한다
  }
}

function runCommand(line, dir, limitMs) {
  return new Promise((done) => {
    const child = spawn(line, { cwd: dir, shell: true, detached: !isWindows, windowsHide: true });
    let output = "";
    const collect = (chunk) => {
      output += chunk;
      if (output.length > OUTPUT_CAP) output = output.slice(-OUTPUT_CAP);
    };
    child.stdout.setEncoding("utf8").on("data", collect);
    child.stderr.setEncoding("utf8").on("data", collect);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, limitMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      done({ status: null, timedOut, output: `${output}\n${error.message}` });
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      done({ status, timedOut, output });
    });
  });
}

const tail = (text, lines) => String(text || "").split(/\r?\n/).slice(-lines).join("\n");

// 명령 목록을 차례로 실행한다. 전체 시간 제한 안에서 명령마다 남은 시간을 나눠 쓴다. 실패 목록을 돌려준다.
async function runAll(list, dir, label) {
  const deadline = Date.now() + totalTimeoutSec * 1000;
  const failed = [];
  for (const line of list) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      failed.push({ command: line, reason: `전체 시간 제한(${totalTimeoutSec}초)을 넘어 실행하지 못함`, output: "" });
      continue;
    }
    const limit = Math.min(timeoutSec * 1000, remaining);
    say(`[${label}] ${line}`);
    const r = await runCommand(line, dir, limit);
    if (r.status !== 0 || r.timedOut) {
      const reason = r.timedOut ? `시간 초과(${Math.round(limit / 1000)}초)` : `종료 코드 ${r.status}`;
      failed.push({ command: line, reason, output: tail(r.output, 40) });
      say(`  실패: ${reason}`);
    } else {
      say("  통과");
    }
  }
  return failed;
}

function printFailures(failures) {
  for (const f of failures) {
    say("");
    say(`## ${f.command} (${f.reason})`);
    say(f.output);
  }
}

const summarize = (failures) => failures.map((f) => `${f.command}: ${f.reason}`).join("; ");

// 검증 명령 실행. 실패하면 실패 목록, 통과하면 빈 목록
async function verifyIn(dir, label) {
  if (commands.length === 0) {
    say(`[${label}] ops/team.json의 verify.commands가 비어 있어 검사하지 않았습니다.`);
    return [];
  }
  return runAll(commands, dir, label);
}

// worktree는 의존성이 설치되지 않은 상태로 만들어진다. 역할이 준비 명령을 실행하면 표시 파일을 남기고,
// 표시가 없으면 여기서 실행한다.
async function ensureSetup(dir) {
  const stamp = join(dir, META_DIR, "setup-done");
  if (setupCommands.length === 0 || existsSync(stamp)) return [];
  const failures = await runAll(setupCommands, dir, "준비 명령");
  if (failures.length === 0) writeFileSync(stamp, new Date().toISOString(), "utf8");
  return failures;
}

// ---- 상태 확인 ----

// 추적 중인 파일의 변경과 추적하지 않는 파일. .gitignore에 있는 파일은 제외된다.
function dirtyPaths(dir, { untracked = true } = {}) {
  const args = ["status", "--porcelain"];
  if (!untracked) args.push("--untracked-files=no");
  // 줄 앞의 상태 표시 두 글자에 공백이 들어가므로 앞뒤 공백을 자르지 않은 출력을 쓴다
  const r = git(dir, args);
  return (r.ok ? r.raw : "")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => l.slice(3).replace(/^"|"$/g, ""));
}

function currentBranch(dir) {
  const name = gitOut(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  return name && name !== "HEAD" ? name : null;
}

function aheadCount(base, branch) {
  return Number(gitOut(root, ["rev-list", "--count", `${base}..${branch}`]) || 0);
}

// 역할의 worktree에 커밋하지 않은 변경이 없어야 한다
function requireCleanWorktree(wt) {
  const dirty = dirtyPaths(wt.path);
  if (dirty.length > 0) {
    say(`${wt.path}에 커밋하지 않은 변경이 있습니다. 역할에게 커밋을 요청하세요.`);
    for (const p of dirty.slice(0, 20)) say(`- ${p}`);
    finish(EXIT.precondition, "worktree에 커밋하지 않은 변경", { files: dirty.slice(0, 20) });
  }
}

// 원래 작업 공간은 추적 중인 파일에 변경이 없어야 한다. 실패 시 병합을 되돌리는 동작이 다른 변경을 지우지 않게 하기 위해서다.
// ops/ 아래 변경(비서와 감사의 기록)뿐이면 먼저 커밋한다.
function requireCleanRoot() {
  const dirty = dirtyPaths(root, { untracked: false });
  if (dirty.length === 0) return;
  const outside = dirty.filter((p) => !p.replace(/\\/g, "/").startsWith("ops/"));
  if (outside.length > 0) {
    say("원래 작업 공간에 커밋하지 않은 변경이 있습니다. 대표가 직접 고친 내용일 수 있으므로 대표에게 확인하세요.");
    for (const p of outside.slice(0, 20)) say(`- ${p}`);
    finish(EXIT.precondition, "원래 작업 공간에 커밋하지 않은 변경", { files: outside.slice(0, 20) });
  }
  const add = git(root, ["add", "ops"]);
  const commit = add.ok ? git(root, ["commit", "-m", "beaver: 운영 기록 갱신"]) : add;
  if (!commit.ok) {
    say(`ops/ 변경을 커밋하지 못했습니다.\n${commit.err || commit.out}`);
    finish(EXIT.precondition, "ops 커밋 실패");
  }
  say("ops/ 아래 변경을 먼저 커밋했습니다: beaver: 운영 기록 갱신");
}

function conflictedFiles(dir) {
  return (gitOut(dir, ["diff", "--name-only", "--diff-filter=U"]) || "").split(/\r?\n/).filter(Boolean);
}

// ---- 정리 ----

// 강제 삭제는 하지 않는다. 커밋하지 않은 변경이 남아 있으면 git이 거부한다.
function cleanup(wt, { deleteBranch = true } = {}) {
  const problems = [];
  const removed = git(root, ["worktree", "remove", wt.path]);
  if (!removed.ok) problems.push(`worktree 삭제 실패: ${removed.err || removed.out}`);
  if (deleteBranch && removed.ok) {
    const branch = git(root, ["branch", "-d", wt.branch]);
    if (!branch.ok) problems.push(`브랜치 삭제 실패: ${branch.err || branch.out}`);
  }
  if (problems.length === 0) say(`정리 완료: ${wt.path}${deleteBranch ? `, 브랜치 ${wt.branch}` : ""}`);
  else for (const p of problems) say(p);
  return problems;
}

// ---- 명령 ----

async function cmdList() {
  const base = currentBranch(root) || "HEAD";
  const all = listWorktrees(root).filter((w) => !samePath(w.path, root));
  if (all.length === 0) {
    say("역할의 worktree가 없습니다.");
    process.exit(EXIT.ok);
  }
  say("| 경로 | 브랜치 | 역할 | 업무 | 병합할 커밋 | 커밋하지 않은 변경 |");
  say("| --- | --- | --- | --- | --- | --- |");
  for (const w of all) {
    const marker = readMarker(w.path);
    if (!marker) {
      say(`| ${w.path} | ${w.branch || "-"} | (표식 없음) | 다루지 않음 | - | - |`);
      continue;
    }
    const ahead = w.branch ? aheadCount(base, w.branch) : 0;
    const dirty = existsSync(w.path) ? dirtyPaths(w.path).length : 0;
    say(`| ${w.path} | ${w.branch || "-"} | ${marker.role || "-"} | ${marker.task || "-"} | ${ahead} | ${dirty ? `${dirty}개` : "없음"} |`);
  }
  say("");
  say("표식 없음: 역할이 시작 절차를 수행하지 않았거나, 대표나 다른 도구가 만든 worktree입니다.");
  process.exit(EXIT.ok);
}

async function cmdVerify() {
  const dir = target ? resolve(target) : root;
  logBase = { ...logBase, workdir: dir };
  const failures = await verifyIn(dir, "검증");
  if (failures.length > 0) {
    printFailures(failures);
    finish(EXIT.verifyFailed, "검증 실패", { failures: summarize(failures) });
  }
  finish(EXIT.ok, "통과");
}

// 역할의 worktree에서 준비 명령과 검증 명령을 실행한다. 통과하면 worktree 정보를 돌려준다.
async function checkWorktree(wt) {
  requireCleanWorktree(wt);
  const setupFailures = await ensureSetup(wt.path);
  if (setupFailures.length > 0) {
    printFailures(setupFailures);
    say("");
    say("준비 명령이 실패했습니다. .env 같은 파일이 필요하면 .worktreeinclude에 추가하세요.");
    finish(EXIT.verifyFailed, "준비 명령 실패", { failures: summarize(setupFailures) });
  }
  const failures = await verifyIn(wt.path, "worktree 검증");
  if (failures.length > 0) {
    printFailures(failures);
    say("");
    say(`검증에 실패해 병합하지 않았습니다. ${wt.role}에게 이 worktree에서 수정하도록 요청하세요.`);
    finish(EXIT.verifyFailed, "worktree 검증 실패", { failures: summarize(failures) });
  }
}

async function cmdCheck() {
  const wt = findWorktree(root, target);
  logBase = { ...logBase, branch: wt.branch, role: wt.role, task: wt.task, workdir: wt.path };
  await checkWorktree(wt);
  finish(EXIT.ok, "통과");
}

async function cmdMerge() {
  const wt = findWorktree(root, target);
  logBase = { ...logBase, branch: wt.branch, role: wt.role, task: wt.task, workdir: wt.path, strategy };
  if (!["merge", "rebase", "pr"].includes(strategy)) {
    say(`ops/team.json의 merge.strategy 값 "${strategy}"를 알 수 없습니다. merge, rebase, pr 가운데 하나여야 합니다.`);
    finish(EXIT.precondition, "병합 방식 오류");
  }
  const base = currentBranch(root);
  if (!base) {
    say("원래 작업 공간이 브랜치가 아닌 커밋을 가리키고 있어(detached HEAD) 병합할 수 없습니다.");
    finish(EXIT.precondition, "원래 작업 공간 브랜치 없음");
  }
  if (aheadCount(base, wt.branch) === 0) {
    say(`${wt.branch}에 ${base}보다 앞선 커밋이 없습니다. 병합할 내용이 없으면 cleanup으로 정리하세요.`);
    finish(EXIT.precondition, "병합할 커밋 없음");
  }

  if (strategy === "pr") return mergeByPullRequest(wt, base);

  takeLock();
  requireCleanRoot();

  if (strategy === "rebase") {
    requireCleanWorktree(wt);
    const rebased = git(wt.path, ["rebase", base]);
    if (!rebased.ok) {
      const files = conflictedFiles(wt.path);
      git(wt.path, ["rebase", "--abort"]);
      say(`${base} 위로 rebase하다 충돌했습니다. rebase를 취소했습니다.`);
      for (const f of files) say(`- ${f}`);
      finish(EXIT.conflict, "충돌", { files });
    }
  }

  await checkWorktree(wt);

  const before = gitOut(root, ["rev-parse", "HEAD"]);
  const args =
    strategy === "rebase"
      ? ["merge", "--ff-only", wt.branch]
      : ["merge", "--no-ff", "-m", `beaver: ${wt.role} ${wt.task || ""} 병합 (${wt.branch})`.replace(/\s+/g, " "), wt.branch];
  const merged = git(root, args);
  if (!merged.ok) {
    const files = conflictedFiles(root);
    git(root, ["merge", "--abort"]);
    say(`${wt.branch}를 병합하다 충돌했습니다. 병합을 취소했습니다. 원래 작업 공간은 병합 전 상태입니다.`);
    for (const f of files) say(`- ${f}`);
    if (files.length === 0) say(merged.err || merged.out);
    finish(EXIT.conflict, "충돌", { files });
  }
  say(`병합 완료: ${wt.branch} → ${base}`);

  const after = await verifyIn(root, "병합 후 검증");
  if (after.length > 0) {
    printFailures(after);
    git(root, ["reset", "--hard", before]);
    say("");
    say(`병합 후 검증에 실패해 병합을 되돌렸습니다. worktree(${wt.path})는 남겨 두었습니다.`);
    say("먼저 병합된 다른 브랜치와 함께 동작하지 않는 것이 원인일 가능성이 높습니다.");
    finish(EXIT.verifyFailed, "병합 후 검증 실패", { failures: summarize(after) });
  }

  const problems = cleanup(wt);
  finish(EXIT.ok, problems.length ? "병합 완료, 정리 실패" : "병합 완료", problems.length ? { problems } : {});
}

// 브랜치를 원격 저장소에 올리고 PR을 만든다. 병합은 대표나 팀이 한다.
// 리뷰 의견을 반영할 수 있도록 worktree와 브랜치는 남겨 둔다.
async function mergeByPullRequest(wt, base) {
  await checkWorktree(wt);
  const pushed = git(wt.path, ["push", "-u", remote, wt.branch]);
  if (!pushed.ok) {
    say(`${remote}에 ${wt.branch}를 올리지 못했습니다.\n${pushed.err || pushed.out}`);
    finish(EXIT.precondition, "푸시 실패");
  }
  say(`푸시 완료: ${remote}/${wt.branch}`);
  const title = `${wt.role}: ${wt.task || wt.branch}`;
  const pr = spawnSync("gh", ["pr", "create", "--head", wt.branch, "--base", base, "--title", title, "--fill"], {
    cwd: wt.path,
    encoding: "utf8",
    windowsHide: true,
  });
  if (pr.status === 0) {
    say(`PR 생성: ${(pr.stdout || "").trim()}`);
    finish(EXIT.ok, "PR 생성", { url: (pr.stdout || "").trim() });
  }
  say("gh로 PR을 만들지 못했습니다. 저장소 웹 화면에서 직접 만드세요.");
  say((pr.stderr || pr.error?.message || "").trim());
  finish(EXIT.ok, "푸시 완료, PR 생성 실패");
}

async function cmdCleanup() {
  const wt = findWorktree(root, target);
  logBase = { ...logBase, branch: wt.branch, role: wt.role, workdir: wt.path };
  // 병합하지 않은 커밋이 있고 원격에도 올리지 않은 브랜치는 정리하지 않는다. 작업 결과가 사라지기 때문이다.
  const base = currentBranch(root) || "HEAD";
  const upstream = gitOut(root, ["rev-parse", "--abbrev-ref", `${wt.branch}@{upstream}`]);
  if (aheadCount(base, wt.branch) > 0 && !upstream) {
    say(`${wt.branch}에 병합하지 않은 커밋이 있습니다. 결과를 버리려면 대표에게 확인한 뒤 git으로 직접 지워야 합니다.`);
    finish(EXIT.precondition, "병합하지 않은 커밋 있음");
  }
  const problems = cleanup(wt);
  if (problems.length > 0) finish(EXIT.precondition, "정리 실패", { problems });
  finish(EXIT.ok, "정리 완료");
}

const handlers = { list: cmdList, verify: cmdVerify, check: cmdCheck, merge: cmdMerge, cleanup: cmdCleanup };
const handler = handlers[command];
if (!handler) {
  say("사용법: node merge.mjs <list|verify|check|merge|cleanup> [브랜치 또는 worktree 경로]");
  process.exit(EXIT.precondition);
}
await handler();
