// beaver-team 훅 테스트. 실행: node --test tests/
// 훅 스크립트를 실제 프로세스로 실행하고, 임시 프로젝트 폴더의 결과를 확인한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HOOKS = join(dirname(fileURLToPath(import.meta.url)), "..", "plugins", "beaver-team", "hooks");

// "ok" 파일이 있으면 통과, 없으면 실패하는 검증 명령
const CHECK_OK = `node -e "process.exit(require('fs').existsSync('ok')?0:1)"`;

function project(config) {
  const root = mkdtempSync(join(tmpdir(), "beaver-team-"));
  if (config) {
    mkdirSync(join(root, "ops"), { recursive: true });
    writeFileSync(join(root, "ops", "team.json"), JSON.stringify(config));
  }
  return root;
}

function config(overrides = {}) {
  return {
    version: 3,
    log: true,
    roles: { "impl-lead": { verify: true }, "design-lead": { verify: true }, docs: { verify: false }, plain: {} },
    verify: { commands: [CHECK_OK], timeoutSec: 30, maxBlocks: 2, totalTimeoutSec: 60, ...overrides },
  };
}

function run(hook, root, input) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root };
  const r = spawnSync(process.execPath, [join(HOOKS, hook)], { input: JSON.stringify(input), env, encoding: "utf8" });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

const start = (root, agent, id = agent) => {
  run("inject.mjs", root, { hook_event_name: "SubagentStart", agent_type: agent, agent_id: id });
  run("track.mjs", root, { hook_event_name: "SubagentStart", agent_type: agent, agent_id: id });
};
const stop = (root, agent, id = agent) =>
  run("verify.mjs", root, { hook_event_name: "SubagentStop", agent_type: agent, agent_id: id });

const logEntries = (root) =>
  readFileSync(join(root, "ops", "audit-log.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));

const activeFiles = (root) => {
  const dir = join(root, "ops", ".state", "active");
  return existsSync(dir) ? readdirSync(dir) : [];
};

test("초기화되지 않은 프로젝트에서는 모든 훅이 아무것도 하지 않는다", () => {
  const root = project(null);
  for (const hook of ["inject.mjs", "track.mjs", "log.mjs", "verify.mjs"]) {
    const r = run(hook, root, { hook_event_name: "SubagentStop", agent_type: "impl-lead", agent_id: "a" });
    assert.equal(r.code, 0, hook);
    assert.equal(r.stdout, "", hook);
  }
  assert.equal(existsSync(join(root, "ops")), false);
  rmSync(root, { recursive: true, force: true });
});

test("공통 규칙은 명단에 있는 역할에만 주입되고 역할 이름이 들어간다", () => {
  const root = project(config());
  const r = run("inject.mjs", root, { agent_type: "impl-lead" });
  const ctx = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
  assert.match(ctx, /beaver-team 공통 리더 규칙/);
  assert.match(ctx, /`impl-lead`/);
  assert.doesNotMatch(ctx, /\{\{role\}\}/);
  assert.equal(run("inject.mjs", root, { agent_type: "beaver-team:planner" }).stdout, "");
  rmSync(root, { recursive: true, force: true });
});

test("verify가 true인 역할만 검증한다", () => {
  const root = project(config());
  assert.equal(stop(root, "impl-lead").code, 2);
  for (const agent of ["docs", "plain", "beaver-team:planner", "beaver-team:secretary"]) {
    assert.equal(stop(root, agent).code, 0, agent);
  }
  rmSync(root, { recursive: true, force: true });
});

test("maxBlocks를 넘으면 종료를 허용하고 경고를 남긴다", () => {
  const root = project(config());
  start(root, "impl-lead");
  assert.equal(stop(root, "impl-lead").code, 2);
  assert.equal(stop(root, "impl-lead").code, 2);
  const r = stop(root, "impl-lead");
  assert.equal(r.code, 0);
  assert.match(JSON.parse(r.stdout).systemMessage, /2회 연속 실패/);
  assert.deepEqual(
    logEntries(root).filter((e) => e.event === "verify").map((e) => e.result),
    ["block", "block", "giveup"],
  );
  assert.deepEqual(activeFiles(root), []);
  rmSync(root, { recursive: true, force: true });
});

test("통과하면 차단 횟수와 실행 중 표시를 지운다", () => {
  const root = project(config());
  start(root, "impl-lead");
  assert.equal(stop(root, "impl-lead").code, 2);
  writeFileSync(join(root, "ok"), "");
  assert.equal(stop(root, "impl-lead").code, 0);
  assert.equal(existsSync(join(root, "ops", ".state", "verify-impl-lead.json")), false);
  assert.deepEqual(activeFiles(root), []);
  rmSync(root, { recursive: true, force: true });
});

test("다른 검증 대상 역할이 실행 중이면 차단하지 않고 보류한다", () => {
  const root = project(config());
  start(root, "impl-lead");
  start(root, "design-lead");

  const r = stop(root, "impl-lead");
  assert.equal(r.code, 0);
  assert.match(JSON.parse(r.stdout).systemMessage, /보류/);
  const deferredPath = join(root, "ops", ".state", "verify-deferred.json");
  const deferred = JSON.parse(readFileSync(deferredPath, "utf8"));
  assert.deepEqual(deferred.entries[0].concurrent, ["design-lead"]);

  // 마지막 역할이 혼자 남은 상태에서 전체 통과하면 보류가 해소된다
  writeFileSync(join(root, "ok"), "");
  assert.equal(stop(root, "design-lead").code, 0);
  assert.equal(existsSync(deferredPath), false);
  assert.deepEqual(activeFiles(root), []);
  rmSync(root, { recursive: true, force: true });
});

test("다른 역할이 남아 있으면 통과해도 보류 기록을 유지한다", () => {
  const root = project(config());
  start(root, "impl-lead");
  start(root, "design-lead");
  stop(root, "impl-lead"); // 보류
  start(root, "impl-lead", "impl-2");
  writeFileSync(join(root, "ok"), "");
  assert.equal(stop(root, "design-lead").code, 0);
  assert.equal(existsSync(join(root, "ops", ".state", "verify-deferred.json")), true);
  rmSync(root, { recursive: true, force: true });
});

test("오래된 실행 중 표시는 무시한다", () => {
  const root = project(config());
  const dir = join(root, "ops", ".state", "active");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "ghost.json"), JSON.stringify({ agent: "design-lead", started: Date.now() - 7 * 3600 * 1000 }));
  start(root, "impl-lead");
  assert.equal(stop(root, "impl-lead").code, 2);
  assert.equal(existsSync(join(dir, "ghost.json")), false);
  rmSync(root, { recursive: true, force: true });
});

test("전체 시간 제한을 넘으면 남은 명령은 실행하지 않고 실패로 처리한다", () => {
  const slow = `node -e "setTimeout(()=>{},3000)"`;
  const root = project(config({ commands: [slow, CHECK_OK], totalTimeoutSec: 1 }));
  writeFileSync(join(root, "ok"), "");
  const r = stop(root, "impl-lead");
  assert.equal(r.code, 2);
  assert.match(r.stderr, /시간 초과\(1초\)/);
  assert.match(r.stderr, /전체 시간 제한\(1초\)을 넘어 실행하지 못함/);
  rmSync(root, { recursive: true, force: true });
});

test("시간 초과 시 검증 명령이 띄운 하위 프로세스까지 종료한다", () => {
  const root = project(config({ commands: ["node parent.mjs"], timeoutSec: 1 }));
  // parent.mjs가 grandchild를 띄우고, grandchild는 2초 뒤 late 파일을 만든다
  writeFileSync(
    join(root, "grandchild.mjs"),
    `import { writeFileSync } from "node:fs";
setTimeout(() => writeFileSync("late", ""), 2000);`,
  );
  writeFileSync(
    join(root, "parent.mjs"),
    `import { spawn } from "node:child_process";
spawn(process.execPath, ["grandchild.mjs"], { stdio: "inherit" });
setTimeout(() => {}, 10000);`,
  );
  const began = Date.now();
  const r = stop(root, "impl-lead");
  assert.equal(r.code, 2);
  assert.ok(Date.now() - began < 5000, "시간 제한이 지나도 검증 훅이 끝나지 않았다");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2500);
  assert.equal(existsSync(join(root, "late")), false, "하위 프로세스가 살아남아 파일을 만들었다");
  rmSync(root, { recursive: true, force: true });
});

// ---- worktree 역할 ----

const git = (cwd, ...args) => {
  const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

// git 저장소와 worktree 하나를 만든다. impl-lead는 worktree 역할, design-lead는 원래 작업 공간 역할.
function repoWithWorktree(extra = {}) {
  const root = project({
    ...config(),
    roles: { "impl-lead": { verify: true, worktree: true }, "design-lead": { verify: true } },
    ...extra,
  });
  git(root, "init", "-q");
  git(root, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init");
  const wt = join(root, ".claude", "worktrees", "w1");
  git(root, "worktree", "add", "-q", wt, "-b", "w1");
  return { root, wt };
}

const writeMarker = (wt, role) => {
  mkdirSync(join(wt, ".beaver"), { recursive: true });
  writeFileSync(join(wt, ".beaver", "agent.json"), JSON.stringify({ role, task: "t" }));
};

const lastVerify = (root) => logEntries(root).filter((e) => e.event === "verify").at(-1);

test("worktree 역할은 cwd가 가리키는 worktree에서 검증한다", () => {
  const { root, wt } = repoWithWorktree();
  start(root, "impl-lead");
  writeFileSync(join(wt, "ok"), ""); // worktree에만 ok가 있다
  const r = run("verify.mjs", root, { agent_type: "impl-lead", agent_id: "impl-lead", cwd: wt });
  assert.equal(r.code, 0);
  assert.equal(lastVerify(root).how, "cwd");
  rmSync(root, { recursive: true, force: true });
});

test("cwd가 원래 작업 공간이면 역할이 남긴 표식으로 worktree를 찾는다", () => {
  const { root, wt } = repoWithWorktree();
  start(root, "impl-lead");
  writeMarker(wt, "impl-lead");
  const r = run("verify.mjs", root, { agent_type: "impl-lead", agent_id: "impl-lead", cwd: root });
  assert.equal(r.code, 2); // worktree에 ok가 없으므로 실패
  assert.match(r.stderr, /검증 위치: .*w1/);
  assert.equal(lastVerify(root).how, "marker");
  rmSync(root, { recursive: true, force: true });
});

test("worktree를 찾지 못하면 원래 작업 공간에서 검사하지 않고 보류한다", () => {
  const { root } = repoWithWorktree();
  writeFileSync(join(root, "ok"), ""); // 원래 작업 공간에서 검사했다면 통과했을 상황
  start(root, "impl-lead");
  const r = run("verify.mjs", root, { agent_type: "impl-lead", agent_id: "impl-lead", cwd: root });
  assert.equal(r.code, 0);
  assert.match(JSON.parse(r.stdout).systemMessage, /worktree를 찾지 못했습니다/);
  assert.equal(lastVerify(root).result, "deferred");
  rmSync(root, { recursive: true, force: true });
});

test("같은 역할의 표식이 둘 이상이면 애매하므로 보류한다", () => {
  const { root, wt } = repoWithWorktree();
  const wt2 = join(root, ".claude", "worktrees", "w2");
  git(root, "worktree", "add", "-q", wt2, "-b", "w2");
  start(root, "impl-lead");
  writeMarker(wt, "impl-lead");
  writeMarker(wt2, "impl-lead");
  const r = run("verify.mjs", root, { agent_type: "impl-lead", agent_id: "impl-lead", cwd: root });
  assert.equal(r.code, 0);
  assert.equal(lastVerify(root).result, "deferred");
  rmSync(root, { recursive: true, force: true });
});

test("이전 실행에서 남은 표식은 이번 역할의 worktree로 보지 않는다", () => {
  const { root, wt } = repoWithWorktree();
  writeMarker(wt, "impl-lead");
  const old = new Date(Date.now() - 60 * 60 * 1000);
  utimesSync(join(wt, ".beaver", "agent.json"), old, old);
  start(root, "impl-lead");
  const r = run("verify.mjs", root, { agent_type: "impl-lead", agent_id: "impl-lead", cwd: root });
  assert.equal(r.code, 0);
  assert.equal(lastVerify(root).result, "deferred");
  rmSync(root, { recursive: true, force: true });
});

test("worktree 역할은 원래 작업 공간의 다른 역할과 서로 영향을 주지 않는다", () => {
  const { root, wt } = repoWithWorktree();
  start(root, "design-lead"); // 원래 작업 공간 역할
  start(root, "impl-lead"); // worktree 역할
  // worktree 역할의 실패는 보류가 아닌 차단
  const r1 = run("verify.mjs", root, { agent_type: "impl-lead", agent_id: "impl-lead", cwd: wt });
  assert.equal(r1.code, 2);
  // 원래 작업 공간 역할도 worktree 역할 때문에 보류되지 않고 차단
  const r2 = run("verify.mjs", root, { agent_type: "design-lead", agent_id: "design-lead", cwd: root });
  assert.equal(r2.code, 2);
  rmSync(root, { recursive: true, force: true });
});

test("worktree 준비 명령은 처음 검증할 때 한 번만 실행한다", () => {
  const setup = `node -e "require('fs').appendFileSync('setup.log','x')"`;
  const { root, wt } = repoWithWorktree({ worktree: { setup: [setup] } });
  start(root, "impl-lead");
  const input = { agent_type: "impl-lead", agent_id: "impl-lead", cwd: wt };
  assert.equal(run("verify.mjs", root, input).code, 2);
  writeFileSync(join(wt, "ok"), "");
  assert.equal(run("verify.mjs", root, input).code, 0);
  assert.equal(readFileSync(join(wt, "setup.log"), "utf8"), "x");
  rmSync(root, { recursive: true, force: true });
});

test("worktree 준비 명령이 실패하면 검증 명령은 실행하지 않고 차단한다", () => {
  const { root, wt } = repoWithWorktree({ worktree: { setup: [`node -e "process.exit(3)"`] } });
  start(root, "impl-lead");
  writeFileSync(join(wt, "ok"), "");
  const r = run("verify.mjs", root, { agent_type: "impl-lead", agent_id: "impl-lead", cwd: wt });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /준비 명령 종료 코드 3/);
  assert.equal(existsSync(join(wt, ".beaver", "setup-done")), false);
  rmSync(root, { recursive: true, force: true });
});

test("기록 훅은 시작과 종료를 남기고, log가 false면 남기지 않는다", () => {
  const root = project(config());
  run("log.mjs", root, { hook_event_name: "SubagentStart", agent_type: "impl-lead", agent_id: "a" });
  run("log.mjs", root, {
    hook_event_name: "SubagentStop",
    agent_type: "impl-lead",
    agent_id: "a",
    last_assistant_message: "x".repeat(1000),
  });
  const [s, e] = logEntries(root);
  assert.equal(s.event, "SubagentStart");
  assert.equal(e.event, "SubagentStop");
  assert.ok(e.message.length < 1000);

  const quiet = project({ ...config(), log: false });
  run("log.mjs", quiet, { hook_event_name: "SubagentStart", agent_type: "impl-lead" });
  assert.equal(existsSync(join(quiet, "ops", "audit-log.jsonl")), false);
  rmSync(root, { recursive: true, force: true });
  rmSync(quiet, { recursive: true, force: true });
});
