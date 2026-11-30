// beaver-team 훅 공용 함수
// 플러그인 훅은 플러그인이 켜진 모든 세션에서 실행되므로,
// ops/team.json이 없는 프로젝트에서는 아무 동작도 하지 않는다.
import {
  readFileSync,
  existsSync,
  appendFileSync,
  mkdirSync,
  writeFileSync,
  readdirSync,
  statSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

// 실행 중 표시가 이 시간보다 오래되면 비정상 종료로 보고 무시한다
export const ACTIVE_STALE_MS = 6 * 60 * 60 * 1000;
// 차단 횟수 파일이 이 시간보다 오래되면 정리한다
export const STATE_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
// worktree 안에서 beaver-team이 쓰는 파일의 위치. git 추적 대상에서 제외한다.
export const WORKTREE_META_DIR = ".beaver";

export function readInput() {
  try {
    const raw = readFileSync(0, "utf8");
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

// 설정과 상태를 읽고 쓰는 기준 위치. worktree에서 일하는 역할의 훅에서도 원래 작업 공간을 가리킨다.
export function projectDir(input) {
  return process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
}

// 초기화되지 않은 프로젝트면 null
export function loadConfig(root) {
  const path = join(root, "ops", "team.json");
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

// "beaver-team:worker" → "worker"
export function shortName(agentType = "") {
  const parts = String(agentType).split(":");
  return parts[parts.length - 1];
}

// ops/team.json 명단에 있는 프로젝트 역할이면 그 설정, 아니면 null.
// 프로젝트 역할은 .claude/agents/의 이름 그대로(접두어 없이) 명단에 적는다.
export function projectRole(config, agentType) {
  if (!config || !config.roles || !agentType) return null;
  return Object.prototype.hasOwnProperty.call(config.roles, agentType) ? config.roles[agentType] || {} : null;
}

// 이 역할이 검증 대상인지. 명단에서 verify가 true로 명시된 역할만 대상이다.
// 0.1 형식(verify.agents 목록)도 인정한다.
export function needsVerify(config, agentType) {
  const role = projectRole(config, agentType);
  if (role) return role.verify === true;
  const legacy = config && config.verify && config.verify.agents;
  return Array.isArray(legacy) && legacy.includes(shortName(agentType));
}

// 이 역할이 자기 worktree에서 일하는지. 명단에서 worktree가 true로 명시된 역할만 해당한다.
// 역할 파일의 frontmatter에도 isolation: worktree가 있어야 실제로 worktree에서 실행된다.
export function usesWorktree(config, agentType) {
  const role = projectRole(config, agentType);
  return Boolean(role && role.worktree === true);
}

// 검증 훅이 실제로 동작할 역할인지. 시작 기록(track.mjs)과 검증(verify.mjs)이 같은 기준을 쓴다.
export function shouldVerify(config, agentType) {
  const commands = config && config.verify && config.verify.commands;
  return Array.isArray(commands) && commands.length > 0 && needsVerify(config, agentType);
}

export function stateDir(root) {
  return join(root, "ops", ".state");
}

// 파일 이름으로 쓸 수 있게 agent ID를 바꾼다
export function stateKey(id) {
  return String(id || "unknown").replace(/[^\w-]/g, "_");
}

function activeDir(root) {
  return join(stateDir(root), "active");
}

function activePath(root, id) {
  return join(activeDir(root), `${stateKey(id)}.json`);
}

// 검증 대상 역할이 실행 중임을 표시한다. 역할마다 파일 하나라서 동시에 써도 충돌하지 않는다.
// worktree: 이 역할이 자기 worktree에서 일하는지. 원래 작업 공간을 함께 쓰는 역할끼리만 서로 영향을 준다.
export function markActive(root, id, agent, { worktree = false, cwd } = {}) {
  const dir = activeDir(root);
  mkdirSync(dir, { recursive: true });
  writeFileSync(activePath(root, id), JSON.stringify({ agent, worktree, cwd, started: Date.now() }), "utf8");
}

export function readActive(root, id) {
  try {
    return JSON.parse(readFileSync(activePath(root, id), "utf8"));
  } catch {
    return null;
  }
}

export function clearActive(root, id) {
  rmSync(activePath(root, id), { force: true });
}

// 자기 자신을 뺀, 원래 작업 공간에서 실행 중인 다른 검증 대상 역할 이름 목록.
// worktree에서 일하는 역할은 원래 작업 공간을 바꾸지 않으므로 제외한다. 오래된 표시는 지운다.
export function otherActive(root, id, now = Date.now()) {
  const dir = activeDir(root);
  if (!existsSync(dir)) return [];
  const self = `${stateKey(id)}.json`;
  const names = [];
  for (const file of readdirSync(dir)) {
    if (file === self || !file.endsWith(".json")) continue;
    const path = join(dir, file);
    try {
      const { agent, started, worktree } = JSON.parse(readFileSync(path, "utf8"));
      if (!started || now - started > ACTIVE_STALE_MS) {
        rmSync(path, { force: true });
        continue;
      }
      if (worktree) continue;
      names.push(agent || file.replace(/\.json$/, ""));
    } catch {
      rmSync(path, { force: true });
    }
  }
  return names;
}

// prefix로 시작하는 오래된 상태 파일을 지운다
export function cleanupOld(dir, prefix, maxAgeMs, now = Date.now()) {
  if (!existsSync(dir)) return;
  for (const file of readdirSync(dir)) {
    if (!file.startsWith(prefix)) continue;
    const path = join(dir, file);
    try {
      if (now - statSync(path).mtimeMs > maxAgeMs) rmSync(path, { force: true });
    } catch {
      // 다른 훅이 먼저 지웠으면 무시한다
    }
  }
}

// ---- worktree 위치 찾기 ----

function normalize(path) {
  const p = resolve(path).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? p.toLowerCase() : p;
}

export function samePath(a, b) {
  return normalize(a) === normalize(b);
}

function git(cwd, args) {
  const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", windowsHide: true });
  return r.status === 0 ? r.stdout.trim() : null;
}

// dir이 root와 같은 저장소의 다른 worktree면 그 worktree의 최상위 경로, 아니면 null
function worktreeTop(root, dir) {
  if (!dir || !existsSync(dir)) return null;
  const top = git(dir, ["rev-parse", "--show-toplevel"]);
  if (!top || samePath(top, root)) return null;
  const common = git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const rootCommon = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!common || !rootCommon || !samePath(common, rootCommon)) return null;
  return top;
}

// root 저장소에 연결된 worktree 경로 목록 (root 제외)
function listWorktrees(root) {
  const out = git(root, ["worktree", "list", "--porcelain"]);
  if (!out) return [];
  return out
    .split(/\r?\n/)
    .filter((l) => l.startsWith("worktree "))
    .map((l) => l.slice("worktree ".length))
    .filter((p) => !samePath(p, root));
}

// worktree에서 일하는 역할의 작업 위치를 찾는다. 찾지 못하면 null.
// 1. 훅 입력의 cwd가 같은 저장소의 다른 worktree면 그것을 쓴다.
// 2. 역할이 시작할 때 남긴 표식(<worktree>/.beaver/agent.json)에서 역할 이름이 같고,
//    이 역할의 시작 시각 이후에 기록된 것이 하나뿐이면 그것을 쓴다.
// 원래 작업 공간에서 잘못 검사하는 것보다 찾지 못했다고 알리는 편이 안전하므로, 애매하면 null을 돌려준다.
export function resolveWorkdir(root, input, startedAt = 0) {
  const fromCwd = worktreeTop(root, input.cwd);
  if (fromCwd) return { dir: fromCwd, how: "cwd" };

  const candidates = [];
  for (const dir of listWorktrees(root)) {
    const marker = join(dir, WORKTREE_META_DIR, "agent.json");
    try {
      const { role } = JSON.parse(readFileSync(marker, "utf8"));
      if (role !== input.agent_type) continue;
      if (statSync(marker).mtimeMs + 1000 < startedAt) continue;
      candidates.push(dir);
    } catch {
      // 표식이 없는 worktree는 다른 용도다
    }
  }
  if (candidates.length === 1) return { dir: candidates[0], how: "marker" };
  return null;
}

export function appendLog(root, entry) {
  const dir = join(root, "ops");
  mkdirSync(dir, { recursive: true });
  const line = JSON.stringify({ time: new Date().toISOString(), ...entry });
  appendFileSync(join(dir, "audit-log.jsonl"), line + "\n", "utf8");
}

export function truncate(text, max) {
  if (!text) return "";
  const s = String(text);
  return s.length > max ? s.slice(0, max) + " …(생략)" : s;
}

export function tail(text, lines) {
  return String(text || "").split(/\r?\n/).slice(-lines).join("\n");
}
