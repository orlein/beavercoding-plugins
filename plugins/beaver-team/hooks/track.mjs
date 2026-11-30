// SubagentStart: 검증 대상 역할이 시작되면 실행 중 표시를 남긴다.
// verify.mjs가 이 표시로 다음을 판단한다.
// - 원래 작업 공간을 함께 쓰는 다른 검증 대상 역할이 실행 중인지
// - worktree에서 일하는 역할의 표식이 이번 실행에서 기록된 것인지 (시작 시각 비교)
import { readInput, projectDir, loadConfig, shouldVerify, usesWorktree, markActive } from "./common.mjs";

const input = readInput();
const root = projectDir(input);
const config = loadConfig(root);

if (shouldVerify(config, input.agent_type)) {
  try {
    markActive(root, input.agent_id || input.agent_type, input.agent_type, {
      worktree: usesWorktree(config, input.agent_type),
      cwd: input.cwd,
    });
  } catch {
    // 표시 실패가 작업을 막지 않게 한다
  }
}
process.exit(0);
