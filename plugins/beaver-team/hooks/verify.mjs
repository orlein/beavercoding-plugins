// SubagentStop: 검증 대상 역할(ops/team.json의 roles에서 verify가 true)이 종료하려 할 때 검증 명령을 실행한다.
// - 검증 위치
//   - worktree 역할(roles의 worktree가 true): 그 역할의 worktree에서 실행한다.
//     worktree를 찾지 못하면 원래 작업 공간에서 잘못 검사하지 않고 보류로 기록한다.
//     처음 검증할 때 worktree.setup 명령(의존성 설치 등)을 먼저 실행한다.
//   - 그 밖의 역할: 원래 작업 공간에서 실행한다.
// - 실패하면 종료 코드 2로 종료를 차단하고, 실패 내용을 역할에게 돌려준다.
// - 같은 역할이 maxBlocks회 넘게 차단되면 무한 반복을 막기 위해 종료를 허용하고 경고를 남긴다.
// - 원래 작업 공간을 함께 쓰는 다른 검증 대상 역할이 실행 중이면, 실패 원인이 그 역할의 작업 중 변경일 수 있으므로
//   차단하지 않고 보류 기록(ops/.state/verify-deferred.json)을 남긴다.
//   이후 원래 작업 공간에서 다른 역할 없이 검증이 통과하면 보류 기록을 지운다.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  readInput,
  projectDir,
  loadConfig,
  shouldVerify,
  usesWorktree,
  resolveWorkdir,
  appendLog,
  tail,
  stateDir,
  stateKey,
  readActive,
  clearActive,
  otherActive,
  cleanupOld,
  STATE_KEEP_MS,
  WORKTREE_META_DIR,
} from "./common.mjs";

const input = readInput();
const root = projectDir(input);
const config = loadConfig(root);
if (!shouldVerify(config, input.agent_type)) process.exit(0);

const agent = input.agent_type || "unknown";
const id = input.agent_id || agent;
// totalTimeoutSec는 hooks.json의 훅 제한 시간(1800초)보다 짧아야 한다.
// 그래야 훅이 강제 종료되기 전에 결과를 남길 수 있다. 준비 명령 시간도 여기에 포함된다.
const { commands, timeoutSec = 600, maxBlocks = 3, totalTimeoutSec = 1500 } = config.verify;
const setupCommands = (config.worktree && config.worktree.setup) || [];

const dir = stateDir(root);
const counterFile = join(dir, `verify-${stateKey(id)}.json`);
const deferredFile = join(dir, "verify-deferred.json");

cleanupOld(dir, "verify-", STATE_KEEP_MS);

const readJson = (path, fallback) => {
  try {
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback;
  } catch {
    return fallback;
  }
};

let workdir = root;
let how = "root";

const log = (entry) => {
  try {
    appendLog(root, { event: "verify", agent, agent_id: input.agent_id, workdir, how, cwd: input.cwd, ...entry });
  } catch {
    // 기록 실패가 작업을 막지 않게 한다
  }
};

// 종료를 허용하는 경로. 실행 중 표시와 차단 횟수를 정리한다.
const allow = (message) => {
  clearActive(root, id);
  rmSync(counterFile, { force: true });
  if (message) process.stdout.write(JSON.stringify({ systemMessage: message }));
  process.exit(0);
};

// 보류 경로. 차단하지 않고 기록만 남긴다. 비서가 검수 단계에서 이 기록을 확인한다.
const defer = (reason, extra = {}) => {
  mkdirSync(dir, { recursive: true });
  const deferred = readJson(deferredFile, { entries: [] });
  if (!Array.isArray(deferred.entries)) deferred.entries = [];
  deferred.entries.push({ time: new Date().toISOString(), agent, workdir, reason, ...extra });
  writeFileSync(deferredFile, JSON.stringify(deferred, null, 2), "utf8");
  log({ result: "deferred", reason, ...extra });
  allow(
    `[beaver-team] ${agent} 검증을 보류했습니다: ${reason}\n` +
      `모든 역할이 끝난 뒤 검증 리더 검수로 다시 확인해야 합니다. 보류 기록: ops/.state/verify-deferred.json` +
      (extra.failures ? `\n${extra.failures}` : ""),
  );
};

// ---- 검증 위치 결정 ----
const worktreeRole = usesWorktree(config, input.agent_type);
if (worktreeRole) {
  const started = (readActive(root, id) || {}).started || 0;
  const found = resolveWorkdir(root, input, started);
  if (!found) {
    defer("이 역할의 worktree를 찾지 못했습니다. 원래 작업 공간에서 검사하면 결과가 틀릴 수 있어 검증하지 않았습니다.");
  }
  workdir = found.dir;
  how = found.how;
}

// ---- 명령 실행 ----
// 시간 초과 시 셸뿐 아니라 셸이 띄운 하위 프로세스까지 모두 종료한다.
// Windows는 taskkill /T, 그 밖의 OS는 프로세스 그룹 전체에 신호를 보낸다.
const isWindows = process.platform === "win32";
function killTree(child) {
  try {
    if (isWindows) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    // 이미 종료된 프로세스면 무시한다
  }
}

const OUTPUT_CAP = 1024 * 1024;
function runCommand(command, limitMs) {
  return new Promise((resolve) => {
    const child = spawn(command, { cwd: workdir, shell: true, detached: !isWindows, windowsHide: true });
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
      resolve({ status: null, timedOut, output: `${output}\n${error.message}` });
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, timedOut, output });
    });
  });
}

// 전체 시간 제한 안에서 명령마다 남은 시간을 나눠 쓴다. 실패 목록을 돌려준다.
const deadline = Date.now() + totalTimeoutSec * 1000;
async function runAll(list, label = "") {
  const failed = [];
  for (const command of list) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      failed.push({ command, reason: `${label}전체 시간 제한(${totalTimeoutSec}초)을 넘어 실행하지 못함`, output: "" });
      continue;
    }
    const limit = Math.min(timeoutSec * 1000, remaining);
    const result = await runCommand(command, limit);
    if (result.status !== 0 || result.timedOut) {
      failed.push({
        command,
        reason: `${label}${result.timedOut ? `시간 초과(${Math.round(limit / 1000)}초)` : `종료 코드 ${result.status}`}`,
        output: tail(result.output, 40),
      });
    }
  }
  return failed;
}

let failures = [];

// worktree는 의존성이 설치되지 않은 상태로 만들어진다. 처음 검증할 때 준비 명령을 실행한다.
const setupStamp = join(workdir, WORKTREE_META_DIR, "setup-done");
if (worktreeRole && setupCommands.length > 0 && !existsSync(setupStamp)) {
  failures = await runAll(setupCommands, "준비 명령 ");
  if (failures.length === 0) {
    mkdirSync(join(workdir, WORKTREE_META_DIR), { recursive: true });
    writeFileSync(setupStamp, new Date().toISOString(), "utf8");
  }
}
if (failures.length === 0) failures = await runAll(commands);

// worktree 역할은 원래 작업 공간을 바꾸지 않으므로 다른 역할과 서로 영향을 주지 않는다
const others = worktreeRole ? [] : otherActive(root, id);

if (failures.length === 0) {
  // 원래 작업 공간에서 다른 역할 없이 전체가 통과했다면 이전 보류 기록은 해소된 것이다
  if (!worktreeRole && others.length === 0 && existsSync(deferredFile)) {
    rmSync(deferredFile, { force: true });
    log({ result: "pass", resolved_deferred: true });
  } else {
    log({ result: "pass" });
  }
  allow();
}

const summary = failures.map((f) => `- ${f.command}: ${f.reason}`).join("\n");

if (others.length > 0) {
  defer(`다른 검증 대상 역할(${others.join(", ")})이 원래 작업 공간에서 실행 중이라 실패 원인을 구분할 수 없습니다.`, {
    concurrent: others,
    failures: summary,
  });
}

const blocks = (readJson(counterFile, {}).blocks || 0) + 1;

if (blocks > maxBlocks) {
  log({ result: "giveup", failures: summary });
  allow(`[beaver-team] ${agent} 검증이 ${maxBlocks}회 연속 실패해 종료를 허용했습니다. 보고서의 "확인 필요"를 확인하세요.\n${summary}`);
}

mkdirSync(dir, { recursive: true });
writeFileSync(counterFile, JSON.stringify({ blocks }), "utf8");
log({ result: "block", attempt: blocks, failures: summary });

const details = failures.map((f) => `## ${f.command} (${f.reason})\n${f.output}`).join("\n\n");
process.stderr.write(
  `검증 실패로 종료가 차단되었습니다 (${blocks}/${maxBlocks}회). 검증 위치: ${workdir}\n` +
    `원인을 수정한 뒤 다시 종료하세요. 해결할 수 없는 원인이면 보고서의 "확인 필요"에 시도한 내용과 원인 추정을 적으세요.\n\n${details}\n`,
);
process.exit(2);
