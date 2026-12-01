// beaver-team 병합 스크립트 테스트. 실행: node --test "tests/*.test.mjs"
// 임시 git 저장소와 worktree를 만들고, 스크립트를 실제 프로세스로 실행해 결과를 확인한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "plugins", "beaver-team", "skills", "merge", "merge.mjs");

// 작업 위치에 "ok" 파일이 있으면 통과
const CHECK_OK = `node -e "process.exit(require('fs').existsSync('ok')?0:1)"`;
// x.txt와 y.txt가 함께 있으면 실패. 각자는 통과하지만 합치면 실패하는 상황을 만든다
const CHECK_NOT_BOTH = `node -e "const f=require('fs').existsSync;process.exit(f('x.txt')&&f('y.txt')?1:0)"`;

function git(cwd, ...args) {
  const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

function teamConfig(overrides = {}) {
  return {
    version: 4,
    log: true,
    roles: { "impl-lead": { worktree: true } },
    worktree: { setup: [] },
    merge: { strategy: "merge" },
    verify: { commands: [CHECK_OK], timeoutSec: 30, totalTimeoutSec: 60 },
    ...overrides,
  };
}

// 커밋 하나와 ops/team.json, .gitignore가 있는 저장소
function repo(config = teamConfig()) {
  const root = mkdtempSync(join(tmpdir(), "beaver-merge-"));
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "test@example.com");
  git(root, "config", "user.name", "test");
  git(root, "config", "core.autocrlf", "false");
  mkdirSync(join(root, "ops"), { recursive: true });
  writeFileSync(join(root, "ops", "team.json"), JSON.stringify(config, null, 2));
  writeFileSync(join(root, ".gitignore"), ".claude/worktrees/\n.beaver/\nops/.state/\nops/audit-log.jsonl\n");
  writeFileSync(join(root, "ok"), "");
  writeFileSync(join(root, "shared.txt"), "base\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "init");
  return root;
}

function setConfig(root, config) {
  writeFileSync(join(root, "ops", "team.json"), JSON.stringify(config, null, 2));
  git(root, "commit", "-q", "-am", "config");
}

// 역할의 worktree를 만들고 표식과 커밋을 남긴다
function roleWorktree(root, name, { marker = true, files = { [`${name}.txt`]: name } } = {}) {
  const dir = join(root, ".claude", "worktrees", name);
  git(root, "worktree", "add", "-q", dir, "-b", name);
  if (marker) {
    mkdirSync(join(dir, ".beaver"), { recursive: true });
    writeFileSync(join(dir, ".beaver", "agent.json"), JSON.stringify({ role: "impl-lead", task: `${name} 업무` }));
  }
  for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, file), content);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", `impl-lead ${name}`);
  return dir;
}

function run(root, ...args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: root, encoding: "utf8" });
  return { code: r.status, out: r.stdout + r.stderr };
}

const logEntries = (root) =>
  existsSync(join(root, "ops", "audit-log.jsonl"))
    ? readFileSync(join(root, "ops", "audit-log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l))
    : [];

const branches = (root) => git(root, "branch", "--format=%(refname:short)").split("\n");
const cleanup = (root) => rmSync(root, { recursive: true, force: true });

test("검증을 통과하면 병합하고 worktree와 브랜치를 정리한다", () => {
  const root = repo();
  const wt = roleWorktree(root, "a");
  const r = run(root, "merge", "a");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /결과: 병합 완료/);
  assert.equal(existsSync(join(root, "a.txt")), true);
  assert.equal(existsSync(wt), false);
  assert.equal(branches(root).includes("a"), false);
  assert.match(git(root, "log", "-1", "--format=%s"), /beaver: impl-lead a 업무 병합/);
  const last = logEntries(root).at(-1);
  assert.equal(last.event, "merge");
  assert.equal(last.result, "병합 완료");
  assert.equal(last.role, "impl-lead");
  cleanup(root);
});

test("worktree에서 검증이 실패하면 병합하지 않는다", () => {
  const root = repo();
  const wt = join(root, ".claude", "worktrees", "a");
  git(root, "worktree", "add", "-q", wt, "-b", "a");
  mkdirSync(join(wt, ".beaver"));
  writeFileSync(join(wt, ".beaver", "agent.json"), JSON.stringify({ role: "impl-lead", task: "t" }));
  git(wt, "rm", "-q", "ok");
  git(wt, "commit", "-q", "-m", "remove ok");
  const before = git(root, "rev-parse", "HEAD");
  const r = run(root, "merge", "a");
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /결과: worktree 검증 실패/);
  assert.equal(git(root, "rev-parse", "HEAD"), before);
  assert.equal(existsSync(wt), true);
  cleanup(root);
});

test("표식이 없는 worktree는 다루지 않는다", () => {
  const root = repo();
  roleWorktree(root, "mine", { marker: false });
  const r = run(root, "merge", "mine");
  assert.equal(r.code, 3);
  assert.match(r.out, /결과: 표식 없음/);
  assert.equal(existsSync(join(root, "mine.txt")), false);
  const list = run(root, "list");
  assert.match(list.out, /\(표식 없음\)/);
  cleanup(root);
});

test("worktree에 커밋하지 않은 변경이 있으면 병합하지 않는다", () => {
  const root = repo();
  const wt = roleWorktree(root, "a");
  writeFileSync(join(wt, "draft.txt"), "x");
  const r = run(root, "merge", "a");
  assert.equal(r.code, 3);
  assert.match(r.out, /draft\.txt/);
  cleanup(root);
});

test("원래 작업 공간의 ops 밖 변경이 있으면 멈추고, ops 변경만 있으면 먼저 커밋한다", () => {
  const root = repo();
  roleWorktree(root, "a");
  writeFileSync(join(root, "shared.txt"), "대표가 고침\n");
  let r = run(root, "merge", "a");
  assert.equal(r.code, 3);
  assert.match(r.out, /shared\.txt/);
  git(root, "checkout", "--", "shared.txt");

  writeFileSync(join(root, "ops", "decisions.md"), "# 결정\n");
  git(root, "add", "ops/decisions.md");
  r = run(root, "merge", "a");
  assert.equal(r.code, 0, r.out);
  assert.match(git(root, "log", "--format=%s"), /beaver: 운영 기록 갱신/);
  cleanup(root);
});

test("충돌하면 병합을 취소하고 원래 작업 공간을 그대로 둔다", () => {
  const root = repo();
  roleWorktree(root, "a", { files: { "shared.txt": "a\n" } });
  roleWorktree(root, "b", { files: { "shared.txt": "b\n" } });
  assert.equal(run(root, "merge", "a").code, 0);
  const before = git(root, "rev-parse", "HEAD");
  const r = run(root, "merge", "b");
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /shared\.txt/);
  assert.equal(git(root, "rev-parse", "HEAD"), before);
  assert.equal(git(root, "status", "--porcelain", "--untracked-files=no"), "");
  assert.equal(readFileSync(join(root, "shared.txt"), "utf8"), "a\n");
  cleanup(root);
});

test("병합 후 검증이 실패하면 병합을 되돌린다", () => {
  const root = repo(teamConfig({ verify: { commands: [CHECK_NOT_BOTH], timeoutSec: 30, totalTimeoutSec: 60 } }));
  roleWorktree(root, "a", { files: { "x.txt": "x" } });
  const wtB = roleWorktree(root, "b", { files: { "y.txt": "y" } });
  assert.equal(run(root, "merge", "a").code, 0);
  const before = git(root, "rev-parse", "HEAD");
  const r = run(root, "merge", "b");
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /결과: 병합 후 검증 실패/);
  assert.equal(git(root, "rev-parse", "HEAD"), before);
  assert.equal(existsSync(join(root, "y.txt")), false);
  assert.equal(existsSync(wtB), true);
  cleanup(root);
});

test("rebase 방식은 병합 커밋 없이 한 줄 이력으로 반영한다", () => {
  const root = repo(teamConfig({ merge: { strategy: "rebase" } }));
  roleWorktree(root, "a");
  roleWorktree(root, "b");
  assert.equal(run(root, "merge", "a").code, 0);
  const r = run(root, "merge", "b");
  assert.equal(r.code, 0, r.out);
  assert.equal(git(root, "rev-list", "--merges", "--count", "HEAD"), "0");
  assert.equal(existsSync(join(root, "a.txt")) && existsSync(join(root, "b.txt")), true);
  cleanup(root);
});

test("준비 명령은 표시 파일이 없을 때만 실행한다", () => {
  const setup = `node -e "require('fs').appendFileSync('.beaver/setup-count','x')"`;
  const root = repo(teamConfig({ worktree: { setup: [setup] } }));
  const wt = roleWorktree(root, "a");
  assert.equal(run(root, "check", "a").code, 0);
  assert.equal(run(root, "check", "a").code, 0);
  assert.equal(readFileSync(join(wt, ".beaver", "setup-count"), "utf8"), "x");
  assert.equal(existsSync(join(wt, ".beaver", "setup-done")), true);

  // 역할이 이미 준비 명령을 실행해 표시를 남겼으면 실행하지 않는다
  const wt2 = roleWorktree(root, "b");
  writeFileSync(join(wt2, ".beaver", "setup-done"), "role");
  assert.equal(run(root, "check", "b").code, 0);
  assert.equal(existsSync(join(wt2, ".beaver", "setup-count")), false);
  cleanup(root);
});

test("준비 명령이 실패하면 검증하지 않고 멈춘다", () => {
  const root = repo(teamConfig({ worktree: { setup: [`node -e "process.exit(3)"`] } }));
  const wt = roleWorktree(root, "a");
  const r = run(root, "merge", "a");
  assert.equal(r.code, 1);
  assert.match(r.out, /결과: 준비 명령 실패/);
  assert.equal(existsSync(join(wt, ".beaver", "setup-done")), false);
  cleanup(root);
});

test("시간 제한을 넘기면 하위 프로세스까지 종료하고 실패로 처리한다", () => {
  const root = repo(teamConfig());
  const grandchild = join(root, "grandchild.mjs");
  writeFileSync(
    grandchild,
    `import { spawn } from "node:child_process";
spawn(process.execPath, ["-e", "setTimeout(()=>{},60000)"], { stdio: "inherit" });
setTimeout(() => {}, 60000);
`,
  );
  setConfig(root, teamConfig({ verify: { commands: [`node grandchild.mjs`], timeoutSec: 1, totalTimeoutSec: 60 } }));
  const started = Date.now();
  const r = run(root, "verify");
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /시간 초과/);
  assert.ok(Date.now() - started < 10000, "하위 프로세스가 남아 스크립트가 끝나지 않았다");
  cleanup(root);
});

test("다른 병합이 진행 중이면 기다리게 하고, 오래된 잠금은 무시한다", async () => {
  const root = repo();
  roleWorktree(root, "a");
  mkdirSync(join(root, "ops", ".state"), { recursive: true });
  const lock = join(root, "ops", ".state", "merge.lock");
  writeFileSync(lock, "1");
  let r = run(root, "merge", "a");
  assert.equal(r.code, 3);
  assert.match(r.out, /다른 병합 진행 중/);
  const { utimesSync } = await import("node:fs");
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  utimesSync(lock, old, old);
  r = run(root, "merge", "a");
  assert.equal(r.code, 0, r.out);
  assert.equal(existsSync(lock), false);
  cleanup(root);
});

test("병합하지 않은 브랜치는 cleanup으로 지우지 않는다", () => {
  const root = repo();
  const wt = roleWorktree(root, "a");
  const r = run(root, "cleanup", "a");
  assert.equal(r.code, 3);
  assert.equal(existsSync(wt), true);
  assert.equal(branches(root).includes("a"), true);
  cleanup(root);
});

test("병합할 커밋이 없으면 병합하지 않고 cleanup을 안내한다", () => {
  const root = repo();
  const wt = join(root, ".claude", "worktrees", "a");
  git(root, "worktree", "add", "-q", wt, "-b", "a");
  mkdirSync(join(wt, ".beaver"));
  writeFileSync(join(wt, ".beaver", "agent.json"), JSON.stringify({ role: "impl-lead", task: "t" }));
  const r = run(root, "merge", "a");
  assert.equal(r.code, 3);
  assert.match(r.out, /병합할 커밋 없음/);
  assert.equal(run(root, "cleanup", "a").code, 0);
  assert.equal(existsSync(wt), false);
  cleanup(root);
});

test("worktree 경로로도 대상을 지정할 수 있고, log가 false면 기록하지 않는다", () => {
  const root = repo(teamConfig({ log: false }));
  const wt = roleWorktree(root, "a");
  const r = run(root, "merge", wt);
  assert.equal(r.code, 0, r.out);
  assert.equal(logEntries(root).length, 0);
  cleanup(root);
});

test("초기화되지 않은 저장소에서는 아무것도 바꾸지 않는다", () => {
  const root = mkdtempSync(join(tmpdir(), "beaver-merge-"));
  git(root, "init", "-q");
  const r = run(root, "list");
  assert.equal(r.code, 3);
  assert.match(r.out, /ops\/team\.json/);
  cleanup(root);
});
