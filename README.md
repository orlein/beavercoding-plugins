# beaver-team

Claude Code용 위임 구조 플러그인. 사용자는 비서와만 대화한다. Sonnet 비서가 대화를 듣고 정리하면, 플래너가 업무의 중요도와 복잡도에 맞는 모델로 판단과 설계를 한다. 비서는 그 설계에 따라 프로젝트 역할에게 업무를 맡기고, 역할이 종료하려 하면 훅이 테스트·타입 검사·린트를 강제 실행한다.

Claude Code 기본 기능(하위 에이전트, 스킬, 훅, 플러그인)만 사용한다. 외부 프로그램은 훅 실행용 Node.js 하나만 필요하다.

## 구조

```
대표 (사용자): 방향 지시, 결정 승인, 자유 관찰·개입
└─ 비서 (Sonnet): 대화 정리 → 등급 판정 → 설계 요청 → 위임 → 검수 → 보고, 프로젝트 역할 관리
   ├─ [기본 뼈대] 플래너: 판단, 설계, 업무 분해, 역할 구성 제안. 등급별로 모델과 effort가 다름
   ├─ [기본 뼈대] 감사: 결정 기록, 정합성 점검, 역할 재편 시 메모리 재해석
   ├─ [기본 뼈대] 검증 리더: 독립 검수, 파일 수정 없음
   ├─ [기본 뼈대] 탐색 (Haiku), 작업자 (Sonnet)
   └─ [프로젝트 역할] 비서가 추가·수정·이름 변경·통합·분리·삭제
        예: impl-lead, design-lead, backend-lead, balance-designer …
훅: 프로젝트 역할에 공통 규칙 주입, 종료 시 검증 강제, 시작·종료 기록
```

| 구분 | 위치 | 변경 |
| --- | --- | --- |
| 기본 뼈대 (비서, 플래너, 감사, 검증 리더, 탐색, 작업자) | 플러그인 | 플러그인 업데이트로만 |
| 플래너 등급표 | `ops/team.json`의 `planner.tiers` | 대표가 비서에게 요청해서 |
| 프로젝트 역할 | `.claude/agents/<역할>.md` | 비서가 `manage-team` 절차로 자유롭게 |
| 프로젝트 역할의 공통 규칙 | 플러그인 `rules/lead.md` | 훅이 역할 시작 시 주입. 플러그인 업데이트로 모든 프로젝트에 반영 |
| 프로젝트 역할의 고유 내용 | 역할 파일 본문 | 비서 |

| 에이전트 | 이름 | 모델 |
| --- | --- | --- |
| 비서 | `beaver-team:secretary` | sonnet |
| 플래너 | `beaver-team:planner` | 등급별로 다름 (아래 표) |
| 감사 | `beaver-team:auditor` | opus |
| 검증 리더 | `beaver-team:verify-lead` | opus |
| 탐색 | `beaver-team:explorer` | haiku |
| 작업자 | `beaver-team:worker` | sonnet |
| 시작 역할 | `impl-lead`, `design-lead` (프로젝트에 생성) | opus |

## 비서와 플래너

- 대표는 비서와 오래 많이 이야기한다. 그래서 비서는 비용이 낮은 Sonnet으로 실행하고, 듣고 정리하는 일에 집중한다.
- 비서는 대화를 `ops/plans/YYYY-MM-DD-주제.md`의 "대표 요청 정리"에 기록한다. 플래너는 이 파일을 읽고 "설계"를 적는다. 대표와 나눈 대화를 플래너가 직접 볼 수 없으므로 이 파일이 전달 수단이다.
- 방안 선택, 우선순위, 업무 분해, 역할 구성 판단은 비서가 하지 않고 플래너에게 요청한다.
- 비서는 업무마다 중요도(되돌리기 비용, 영향 범위)와 복잡도(결정 요소, 불확실성)를 보고 등급을 정한다. 둘 가운데 높은 쪽을 따른다.

| 등급 | 기본 모델 / effort | 예 |
| --- | --- | --- |
| `light` | sonnet / medium | 문구 수정, 작은 버그, 기존 패턴 반복 |
| `standard` | opus / medium | 기존 설계 안의 기능 추가, 역할 하나 추가 |
| `critical` | fable / xhigh (Pro 요금제는 opus / xhigh) | 데이터 모델, 아키텍처, 외부 공개 API, 보안·결제, 대규모 재편 |

- 대표가 등급을 직접 지정할 수 있다. 예: "깊게 검토해", "가볍게 봐 줘".
- 플래너가 받은 등급이 낮다고 판단하면 상향을 요청하고, 비서가 한 등급 올려 다시 호출한다.
- 등급표는 `ops/team.json`의 `planner.tiers`에 있다. 비서에게 "플래너 등급을 이렇게 바꿔"라고 요청해 조정한다.

## 역할 재편과 메모리 보존

- 프로젝트 역할은 `memory: project`로 각자 메모리를 쌓는다. 메모리 디렉터리(`.claude/agent-memory/<역할>/`)는 역할 이름에 묶여 있다.
- 비서가 역할을 바꿀 때는 감사가 기존 메모리를 **재해석**한다. 항목마다 유지·이관·복사·보관·확인 필요 가운데 하나로 처리하고, 받는 역할의 범위와 용어에 맞게 문장을 다시 쓴다. 사실과 근거는 바꾸지 않고 출처를 남긴다.
- 어디에도 해당하지 않는 기억은 지우지 않고 `ops/archive/memory/`에 보관한다. 파일 이동과 삭제는 `git mv`, `git rm`으로 하므로 git 이력에도 남는다.
- 모든 변경은 `ops/team-history.md`에 이유와 메모리 처리 표와 함께 기록된다.
- `.claude/agents/`는 Claude Code의 보호 경로라 역할 파일을 쓸 때 승인 창이 표시된다. 역할 메모리 디렉터리의 마크다운 파일은 보호 경로 예외라 재해석은 승인 없이 진행된다.

## 요구 사항

- Claude Code 최신 버전 (`claude update`). 개발 시점 검증 버전은 2.1.332.
- Node.js가 PATH에 있을 것. 훅 스크립트가 Node로 실행된다. Windows, macOS, Linux 모두 같은 스크립트를 쓴다.
- git 저장소 권장. 역할 재편 기록이 git 이력을 쓴다.
- 구독 계정으로 로그인. `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN` 환경변수가 있으면 구독 대신 API로 과금될 수 있으므로 제거한다. `/status`로 확인한다.
- 비서는 요금제와 관계없이 Sonnet으로 실행된다. Fable은 플래너의 `critical` 등급에서만 쓴다. Fable은 Max, Ultra, Team 프리미엄 좌석에서 요금제 한도 안에 포함된다. Pro와 Team 일반 좌석은 Fable이 사용 크레딧으로 과금되므로, 설치할 때 `pro`를 선택하면 `critical` 등급이 Opus로 설정된다.

## 설치

세 가지 방법이 있다. 업데이트를 받으려면 1번을 권장한다.

### 1. 마켓플레이스로 설치 (권장)

저장소: https://github.com/orlein/beaver-team

**컴퓨터 전체에 적용**

```bash
claude plugin marketplace add orlein/beaver-team
claude plugin install beaver-team@beavercoding
```

**특정 저장소에만 적용 (팀원과 공유)**

프로젝트 루트에서 실행한다.

```bash
claude plugin marketplace add orlein/beaver-team --scope project
claude plugin install beaver-team@beavercoding --scope project
```

`.claude/settings.json`에 아래 내용이 기록된다. 이 파일을 커밋하면 저장소를 받은 팀원도 같은 플러그인을 쓰게 된다.

```json
{
  "extraKnownMarketplaces": {
    "beavercoding": { "source": { "source": "github", "repo": "orlein/beaver-team" } }
  },
  "enabledPlugins": { "beaver-team@beavercoding": true }
}
```

### 2. 마켓플레이스 없이 저장소에 포함

`plugins/beaver-team` 폴더를 프로젝트의 `.claude/skills/beaver-team/`으로 복사하고 커밋한다. 처음 열 때 작업 공간 신뢰 확인을 승인하면 로드된다. 업데이트는 폴더를 다시 복사해야 한다.

### 3. 마켓플레이스 없이 컴퓨터 전체에 적용

`plugins/beaver-team` 폴더를 `~/.claude/skills/beaver-team/`으로 복사한다. 다음 세션부터 모든 프로젝트에서 로드된다.

> 전역 설치해도 `/beaver-team:init`을 실행하지 않은 프로젝트에서는 훅이 아무 동작도 하지 않고, 비서도 자동으로 시작되지 않는다.

## 프로젝트에 적용

1. 프로젝트 루트에서 `claude`를 실행한다.
2. `/beaver-team:init` 실행. 요금제를 미리 정했다면 `/beaver-team:init max` 또는 `/beaver-team:init pro`. 요금제는 플래너 `critical` 등급의 모델을 정한다.
   - 시작 역할 선택: 기본 역할(`impl-lead`, `design-lead`) 또는 비서가 첫 세션에서 설계
   - 검증 명령 확정 (`package.json` 기준으로 후보 제시)
   - `ops/` 운영 파일, `.claude/agents/` 시작 역할, 비서 기본 실행 설정, 권한 허용 목록 생성
3. Claude Code를 종료하고 다시 `claude` 실행. 비서가 자동으로 시작된다.
4. `/beaver-team:selftest` 실행. 위임, 공통 규칙 주입, 감사 재개, 훅 차단, 역할 재편과 메모리 이전, 플래너 등급별 모델 지정이 실제로 동작하는지 점검한다.

0.1, 0.2 설치본은 `/beaver-team:init`을 다시 실행하면 0.3으로 업그레이드된다. 0.2에서 Pro용으로 프로젝트에 복사한 `.claude/agents/secretary.md`는 업그레이드 중에 제거 여부를 묻는다.

## 작업 내용 확인

모든 내용이 파일이나 Claude Code 기본 화면에 남는다. 별도 UI는 없다.

| 보고 싶은 것 | 방법 |
| --- | --- |
| 지금 일하는 역할과 실시간 작업 | 입력창 아래 패널에서 역할 선택 → `Enter`. 기록 화면에 입력하면 그 역할에게 직접 지시 |
| 전체 현황, 개별 중단 | `/tasks`, 선택 후 `x` |
| 역할별 진행 단계 요약 | `ops/progress/<역할>.md` |
| 요청 정리와 설계 | `ops/plans/` |
| 업무 보고서 | `ops/reports/` |
| 현재 역할 구성 | 비서에게 "지금 팀 보여줘", 또는 `ops/team.json`과 `.claude/agents/` |
| 역할 변경 이력과 메모리 처리 | `ops/team-history.md`, git 이력 |
| 역할별 기억 | `.claude/agent-memory/<역할>/MEMORY.md` |
| 결정 이력 | `ops/decisions.md` |
| 훅 기록 (시작·종료·검증) | `ops/audit-log.jsonl` |

## 운영 파일

| 파일 | 내용 | 관리 |
| --- | --- | --- |
| `ops/team.json` | 프로젝트 역할 명단(`roles`), 플래너 등급표(`planner.tiers`), 검증 명령, 기록 여부 | 비서 |
| `ops/plans/` | 업무별 계획 파일. "대표 요청 정리"는 비서, "설계"는 플래너가 작성 | 비서, 플래너 |
| `ops/team-history.md` | 역할 변경 이력과 메모리 처리 표. 추가만 함 | 비서, 감사 |
| `ops/state.md` | 확정 규칙, 진행 중인 업무, 감사 ID, 추가 검증 항목 | 감사 |
| `ops/decisions.md` | 결정 이력. 추가만 함 | 감사 |
| `ops/improvements.md` | 개선 제안 | 비서, 감사 |
| `ops/progress/<역할>.md` | 역할별 현재 단계 | 각 역할 |
| `ops/reports/` | 비서 보고서 | 비서 |
| `ops/archive/` | 재편으로 보관한 메모리 | 비서, 감사 |
| `ops/audit-log.jsonl` | 훅 기록 (git 추적 제외) | 훅 |

## 사용

**업무 지시**: 비서에게 하고 싶은 이야기를 편하게 말한다. 예: "동기화 기능 추가. 이번 주 안에."
비서가 내용을 정리하고 플래너에게 설계를 요청한다. 비서가 플래너의 권고와 결정 필요 항목을 보고하면 승인한다.

**역할 구성 변경**: 비서에게 말로 요청하거나, 비서가 업무에 맞춰 스스로 조정한다. 어느 쪽이든 결과와 메모리 처리를 보고한다.
- "지금 팀 보여줘"
- "백엔드 리더를 따로 둬"
- "디자인 리더와 구현 리더를 합쳐"
- 기본 뼈대에 대한 변경 요청은 비서가 변경안만 `ops/improvements.md`에 기록한다.

**완료까지 자동 진행**: `/goal <완료 조건>`. 조건은 "테스트 통과"처럼 출력으로 증명 가능한 형태로 쓴다.

## 검증 훅 동작

- 대상: `ops/team.json`의 `roles`에서 `verify`가 `true`인 프로젝트 역할
- 역할이 종료하려 하면 `verify.commands`를 순서대로 실행한다.
- 하나라도 실패하면 종료가 차단되고 실패 출력의 끝부분 40줄이 역할에게 전달된다.
- 같은 역할이 `maxBlocks`(기본 3)회 넘게 차단되면 무한 반복을 막기 위해 종료를 허용하고 경고를 표시한다.
- 모든 결과는 `ops/audit-log.jsonl`에 기록된다.

## 알려진 제약과 확인 필요 사항

- 공통 규칙 주입은 `SubagentStart` 훅의 `additionalContext`를 사용한다. 실제 세션에서 역할 문맥에 들어가는지는 `/beaver-team:selftest` 2번 항목으로 확인한다. 실패하면 점검 결과에 대체 방법이 안내된다.
- 중첩 위임(역할이 작업자 호출)은 환경에 따라 동작하지 않는다는 제보가 있다. 같은 점검 항목으로 확인한다.
- `.claude/settings.json`의 `"agent": "beaver-team:secretary"`처럼 플러그인 이름이 붙은 값이 인식되는지는 실제 실행으로 확인이 필요하다. 재시작 후 비서가 시작되지 않으면 `claude --agent beaver-team:secretary`로 실행한다.
- 플러그인 에이전트(감사, 플래너)의 `memory: project` 저장 위치는 실제 실행으로 확인이 필요하다.
- 플래너 등급은 비서가 Agent 도구를 호출할 때 `model`, `effort` 인자로 지정한다. 모델 지정이 적용되는지는 `/beaver-team:selftest` 8번 항목으로 확인한다. effort는 에이전트가 스스로 확인할 수 없어 점검하지 못한다.
- 역할 파일 쓰기는 보호 경로라 auto 모드에서는 분류 모델이 판단한다. 차단되면 승인이 필요하다.
- 검증 명령이 시간 초과로 중단될 때, 명령이 띄운 하위 프로세스가 남을 수 있다.

## 라이선스

MIT
