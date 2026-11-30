// SubagentStart / SubagentStop: 역할별 시작·종료 시각과 최종 메시지를 ops/audit-log.jsonl에 기록한다.
import { readInput, projectDir, loadConfig, appendLog, truncate } from "./common.mjs";

const input = readInput();
const root = projectDir(input);
const config = loadConfig(root);

if (!config || config.log === false) process.exit(0);

try {
  appendLog(root, {
    event: input.hook_event_name,
    agent: input.agent_type,
    agent_id: input.agent_id,
    // worktree 역할의 훅에서 cwd가 worktree를 가리키는지 확인하는 근거로 남긴다
    cwd: input.cwd,
    message:
      input.hook_event_name === "SubagentStop"
        ? truncate(input.last_assistant_message, 800)
        : undefined,
  });
} catch {
  // 기록 실패가 작업을 막지 않게 한다
}
process.exit(0);
