// beaver-team 훅 공용 함수
// 플러그인 훅은 플러그인이 켜진 모든 세션에서 실행되므로,
// ops/team.json이 없는 프로젝트에서는 아무 동작도 하지 않는다.
import { readFileSync, existsSync, appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export function readInput() {
  try {
    const raw = readFileSync(0, "utf8");
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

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
