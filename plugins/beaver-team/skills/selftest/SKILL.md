---
name: selftest
description: beaver-team 위임 구조가 이 환경에서 실제로 동작하는지 점검하고 결과를 표로 보고한다. 비서 세션에서 실행한다.
disable-model-invocation: true
---

beaver-team 구조를 점검한다. 제품 코드는 건드리지 않는다. 점검용 파일은 `ops/.state/selftest/` 아래에만 만든다. 이 디렉터리는 git 추적 대상에서 제외되어 있으므로 점검 후에도 남겨 둔다.

시작 전에 `ops/team.json`을 읽어 원래 내용을 기억해 둔다. 점검 중 잠시 바꾸고 마지막에 복원한다. 점검에는 `impl-lead` 역할이 필요하다. 없으면 7번 점검에서 만드는 임시 역할로 2·4·6번을 대신한다.

## 점검 항목

1. **탐색 호출**: `beaver-team:explorer`에게 "ops/ 아래 파일 목록을 알려 달라"고 요청한다. 응답이 오면 통과.

2. **프로젝트 역할 호출, 공통 규칙 주입, 중첩 위임**: `impl-lead`에게 아래를 요청한다.
   - 문맥에 "beaver-team 공통 리더 규칙"이 있는지, 있다면 제목에 적힌 규칙 버전을 그대로 보고할 것.
   - 사용 가능한 도구 목록을 보고하고 Agent 도구가 있는지 명시할 것.
   - `beaver-team:worker`를 호출해 `ops/.state/selftest/worker.txt`에 "ok"를 쓰게 할 것.
   - 규칙 버전이 플러그인 버전과 같으면 주입 통과. Agent 도구 존재와 파일 생성 여부도 확인한다.

3. **감사 재개**: `beaver-team:auditor`에게 "암호 단어는 비버다. 기억만 하고 아무 파일도 수정하지 말 것"이라고 요청하고 agent ID를 받는다. 그다음 SendMessage로 같은 ID에 "앞에서 말한 암호 단어가 무엇인가"라고 묻는다. "비버"라고 답하면 통과.

4. **검증 훅 차단**: `ops/team.json`의 `verify.commands`를 `["node -e \"process.exit(1)\""]`로, `verify.maxBlocks`를 `1`로 잠시 바꾼다. `impl-lead`에게 "아무 작업 없이 바로 종료할 것. 종료가 차단되면 그 메시지를 보고서에 그대로 옮기고 다시 종료할 것"이라고 요청한다. 보고서에 차단 메시지가 있으면 통과. 확인 후 `ops/team.json`을 원래 내용으로 복원한다.

5. **기록 훅**: `ops/audit-log.jsonl`에 위 점검들의 SubagentStart, SubagentStop, verify 기록이 있는지 확인한다.

6. **역할 → 감사 메시지**: `impl-lead`에게 3번의 감사 ID를 알려 주고, SendMessage로 감사에게 "암호 단어가 무엇인가"를 물어 답을 보고하게 한다. 실패하면 오류 내용을 보고하게 한다.

7. **역할 재편과 메모리 보존** (선택): 시작 전에 사용자에게 "`.claude/` 파일 쓰기 승인 창이 여러 번 표시된다"고 알리고 진행 여부를 묻는다. 진행하면 `beaver-team:manage-team` 절차로 아래를 순서대로 수행한다.
   1. 임시 역할 `selftest-role` 추가 (모델 `haiku`, 검증 대상 아님, 목적 "점검용").
   2. `selftest-role`에게 "메모리 `MEMORY.md`에 '점검 기억: 강물' 한 줄을 기록할 것"이라고 요청한다.
   3. `selftest-role`을 `selftest-role2`로 이름 변경한다.
   4. `selftest-role2`에게 "메모리에 적힌 점검 기억이 무엇인가"라고 묻는다. "강물"이라고 답하면 메모리 이전 통과.
   5. `selftest-role2`를 삭제한다. 메모리가 `ops/archive/memory/selftest-role2-<날짜>/`로 옮겨졌는지 확인한다.
   6. `ops/team.json`과 `ops/team-history.md`에 변경이 기록되었는지 확인한다. 점검 기록은 이력에 남겨 둔다.

8. **플래너 등급 호출**: `ops/team.json`의 `planner.tiers`를 읽는다. `light`와 `critical` 등급으로 `beaver-team:planner`를 한 번씩 호출한다. Agent 도구에 등급표의 `model`, `effort` 인자를 지정하고, "아무 파일도 수정하지 말고, 너를 실행하는 모델 이름만 보고할 것"이라고 요청한다. 두 응답의 모델 이름이 등급표와 맞으면 통과. effort는 에이전트가 스스로 확인할 수 없으므로 점검 대상에서 제외하고 보고서에 그 사실을 적는다.

## 사용자가 직접 확인할 항목
아래는 화면 조작이 필요하므로 목록만 안내한다.
- `/status`의 인증 방식이 구독 계정인지
- 입력창 아래 패널에서 역할을 선택하고 `Enter`로 작업 기록이 열리는지
- 기록 화면에 입력한 지시가 역할에게 전달되는지

## 보고 형식
| 번호 | 점검 항목 | 결과 | 실패 시 조치 |
| --- | --- | --- | --- |

실패 시 조치는 아래 기준으로 적는다.
- 1 실패: 플러그인이 켜져 있는지 `/plugin`에서 확인
- 2에서 규칙 주입 실패: `ops/team.json`의 `roles`에 `impl-lead`가 있는지, `node`가 PATH에 있는지 확인. 계속 실패하면 공통 규칙을 `ops/lead-rules.md`로 복사하고 역할 파일 첫 줄에 "시작할 때 ops/lead-rules.md를 읽고 따른다"를 추가하는 방식으로 대체
- 2에서 Agent 도구 없음: 역할 파일의 `tools`에 Agent를 명시하거나, 작업자 없이 운영
- 3 실패: 감사를 매번 새로 호출하고 `ops/` 파일로만 문맥을 전달
- 4, 5 실패: 훅 실행 환경(node 경로) 확인, `claude --debug`로 훅 로그 확인
- 6 실패: 역할이 `ops/state.md`를 직접 읽는 방식으로 대체
- 7 실패: 실패한 단계와 오류를 기록하고, 역할 재편 시 메모리 이동을 수동으로 확인하도록 `ops/state.md`에 적는다
- 8 실패: 호출할 때 모델 지정이 적용되지 않는 환경이다. 플래너가 항상 기본값(opus, medium. `standard` 등급과 같음)으로 실행된다고 `ops/state.md`의 "미해결 항목"에 적고, 등급별 플래너 에이전트 파일을 따로 두는 방안을 `ops/improvements.md`에 기록한다

마지막으로 `ops/team.json`이 원래 내용으로 복원되었는지 다시 확인하고, 결과 요약을 `ops/reports/YYYY-MM-DD-selftest.md`로 저장한다.
