// SubagentStart: ops/team.json 명단에 있는 프로젝트 역할이 시작되면
// 플러그인의 공통 리더 규칙(rules/lead.md)을 그 역할의 문맥에 주입한다.
// 공통 규칙은 플러그인에만 있으므로, 플러그인을 업데이트하면 모든 프로젝트 역할에 바로 반영된다.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readInput, projectDir, loadConfig, projectRole } from "./common.mjs";

const input = readInput();
const config = loadConfig(projectDir(input));
const agentType = input.agent_type;

if (!projectRole(config, agentType)) process.exit(0);

let rules;
try {
  rules = readFileSync(fileURLToPath(new URL("../rules/lead.md", import.meta.url)), "utf8");
} catch {
  process.exit(0);
}

process.stdout.write(
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "SubagentStart",
      additionalContext: rules.replaceAll("{{role}}", agentType),
    },
  }),
);
process.exit(0);
