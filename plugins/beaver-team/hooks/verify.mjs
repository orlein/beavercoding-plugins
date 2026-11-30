// SubagentStop: 검증 대상 역할(ops/team.json의 roles에서 verify가 true)이 종료하려 할 때 검증 명령을 실행한다.
// 실패하면 종료 코드 2로 종료를 차단하고, 실패 내용을 리더에게 돌려준다.
// 같은 리더가 maxBlocks회 넘게 차단되면 무한 반복을 막기 위해 종료를 허용하고 경고를 남긴다.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { readInput, projectDir, loadConfig, needsVerify, appendLog, tail } from "./common.mjs";

const input = readInput();
const root = projectDir(input);
const config = loadConfig(root);
if (!config || !config.verify) process.exit(0);

const agent = input.agent_type || "unknown";
const { commands = [], timeoutSec = 600, maxBlocks = 3 } = config.verify;

if (!needsVerify(config, input.agent_type) || commands.length === 0) process.exit(0);

const stateDir = join(root, "ops", ".state");
const stateKey = String(input.agent_id || agent).replace(/[^\w-]/g, "_");
const stateFile = join(stateDir, `verify-${stateKey}.json`);
const readCount = () => {
  try {
    return existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")).blocks || 0 : 0;
  } catch {
    return 0;
  }
};

const failures = [];
for (const command of commands) {
  const result = spawnSync(command, {
    cwd: root,
    shell: true,
    encoding: "utf8",
    timeout: timeoutSec * 1000,
    maxBuffer: 32 * 1024 * 1024,
  });
  const timedOut = result.error && result.error.code === "ETIMEDOUT";
  if (result.status !== 0 || timedOut) {
    failures.push({
      command,
      reason: timedOut ? `시간 초과(${timeoutSec}초)` : `종료 코드 ${result.status}`,
      output: tail(`${result.stdout || ""}\n${result.stderr || ""}`, 40),
    });
  }
}

if (failures.length === 0) {
  rmSync(stateFile, { force: true });
  appendLog(root, { event: "verify", agent, agent_id: input.agent_id, result: "pass" });
  process.exit(0);
}

const blocks = readCount() + 1;
const summary = failures.map((f) => `- ${f.command}: ${f.reason}`).join("\n");

if (blocks > maxBlocks) {
  rmSync(stateFile, { force: true });
  appendLog(root, { event: "verify", agent, agent_id: input.agent_id, result: "giveup", failures: summary });
  process.stdout.write(
    JSON.stringify({
      systemMessage: `[beaver-team] ${agent} 검증이 ${maxBlocks}회 연속 실패해 종료를 허용했습니다. 보고서의 "확인 필요"를 확인하세요.\n${summary}`,
    }),
  );
  process.exit(0);
}

mkdirSync(stateDir, { recursive: true });
writeFileSync(stateFile, JSON.stringify({ blocks }), "utf8");
appendLog(root, { event: "verify", agent, agent_id: input.agent_id, result: "block", attempt: blocks, failures: summary });

const details = failures.map((f) => `## ${f.command} (${f.reason})\n${f.output}`).join("\n\n");
process.stderr.write(
  `검증 실패로 종료가 차단되었습니다 (${blocks}/${maxBlocks}회). 원인을 수정한 뒤 다시 종료하세요.\n` +
    `해결할 수 없는 원인이면 보고서의 "확인 필요"에 시도한 내용과 원인 추정을 적으세요.\n\n${details}\n`,
);
process.exit(2);
