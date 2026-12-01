# beaver-team

Claude Code용 위임 구조 플러그인. 사용자는 비서와만 대화한다. Sonnet 비서가 대화를 듣고 정리하면, 플래너가 업무의 중요도와 복잡도에 맞는 모델로 판단과 설계를 한다. 비서는 그 설계에 따라 프로젝트 역할에게 업무를 맡긴다. 코드를 바꾸는 역할은 각자 git worktree에서 **동시에** 일한다. 비서는 병합 스크립트로 결과를 반영한다. 스크립트는 병합 전후에 테스트·타입 검사·린트를 실행하고, 실패하면 병합하지 않거나 되돌린다.

Claude Code 기본 기능(하위 에이전트, 스킬, 플러그인, worktree)만 사용한다. 훅은 쓰지 않는다. 외부 프로그램은 병합 스크립트 실행용 Node.js와 git만 필요하다.

## 구조

```
대표 (사용자): 방향 지시, 결정 승인, 자유 관찰·개입
└─ 비서 (Sonnet): 대화 정리 → 등급 판정 → 설계 요청 → 위임 → 병합 → 검수 → 보고, 프로젝트 역할 관리
   ├─ [기본 뼈대] 플래너: 판단, 설계, 업무 분해, 역할 구성 제안. 등급별로 모델과 effort가 다름
   ├─ [기본 뼈대] 감사: 결정 기록, 정합성 점검, 역할 재편 시 메모리 재해석
   ├─ [기본 뼈대] 검증 리더: 독립 검수, 파일 수정 없음
   ├─ [기본 뼈대] 탐색 (Haiku), 작업자 (Sonnet)
   └─ [프로젝트 역할] 비서가 추가·수정·이름 변경·통합·분리·삭제
        예: impl-lead, design-lead, backend-lead, balance-designer …
        코드를 바꾸는 역할은 실행마다 자기 worktree와 브랜치에서 동시에 일함
공통 리더 규칙: 역할 파일의 skills 항목으로 시작 시 읽힘
병합 스크립트: 병합 전후 검증, 실패 시 되돌리기, worktree 정리
```

| 구분 | 위치 | 변경 |
| --- | --- | --- |
| 기본 뼈대 (비서, 플래너, 감사, 검증 리더, 탐색, 작업자) | 플러그인 | 플러그인 업데이트로만 |
| 플래너 등급표 | `ops/team.json`의 `planner.tiers` | 대표가 비서에게 요청해서 |
| 프로젝트 역할 | `.claude/agents/<역할>.md` | 비서가 `manage-team` 절차로 자유롭게 |
| 프로젝트 역할의 공통 규칙 | 플러그인 스킬 `beaver-team:lead-rules` | 역할 파일 frontmatter의 `skills`로 시작 시 읽힘. 플러그인 업데이트로 모든 프로젝트에 반영 |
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
- 업무마다 `ops/plans/YYYY-MM-DD-주제/` 폴더를 만든다. 결과가 분명한 작은 변경은 예외다(아래 "사용"의 "작은 변경 바로 처리"). 비서는 대화를 `request.md`에 정리하고, 플래너는 `design.md`에 설계를 적는다. 대표와 나눈 대화를 플래너가 직접 볼 수 없으므로 이 폴더가 전달 수단이다.
- 두 파일을 나눈 이유: 플래너는 백그라운드에서 실행되고, 그동안 비서는 대표와 대화를 계속하며 `request.md`를 갱신한다. 한 파일을 함께 고치면 서로의 내용을 덮어쓸 수 있다.
- 대표가 승인한 설계의 결론(데이터 구조, 외부 공개 인터페이스, 담당 범위, 선택한 방안)은 감사가 `ops/decisions.md`에 기록한다. 역할은 이 결론을 따르고, 바꿔야 하면 작업을 멈추고 보고한다.
- 방안 선택, 우선순위, 업무 분해, 역할 구성 판단은 비서가 하지 않고 플래너에게 요청한다.
- 비서는 업무마다 중요도(되돌리기 비용, 영향 범위)와 복잡도(결정 요소, 불확실성)를 보고 등급을 정한다. 둘 가운데 높은 쪽을 따른다.

| 등급 | 기본 모델 / effort | 예 |
| --- | --- | --- |
| `standard` (기본) | opus / medium | 문구 수정, 작은 버그, 기존 설계 안의 기능 추가, 역할 하나 추가 |
| `critical` | fable / xhigh (Pro 요금제는 opus / xhigh) | 데이터 모델, 아키텍처, 외부 공개 API, 보안·결제, 대규모 재편 |

- 대표가 등급을 직접 지정할 수 있다. 예: "깊게 검토해", "가볍게 봐 줘".
- 기본은 `standard`다. 무겁거나 중요한 계획만 `critical`(Fable)로 올린다.
- 플래너가 받은 등급이 낮다고 판단하면 상향을 요청하고, 비서가 `critical`로 다시 호출한다.
- 0.4.1 이하에서 만든 `ops/team.json`에 남은 `light` 등급은 쓰지 않는다. 비서가 대표에게 알리고 지운다.
- 등급표는 `ops/team.json`의 `planner.tiers`에 있다. 비서에게 "플래너 등급을 이렇게 바꿔"라고 요청해 조정한다.

## 병렬 작업

병렬 처리는 이 플러그인의 중요한 목표다. 코드를 바꾸는 역할(worktree 역할)은 서로 분리된 작업 공간에서 동시에 일한다.

```
원래 작업 공간 (main)
├─ .claude/worktrees/<이름1>/  ← impl-lead: API 업무 (브랜치 A)
├─ .claude/worktrees/<이름2>/  ← impl-lead: 동기화 업무 (브랜치 B)   같은 역할도 동시에 가능
└─ .claude/worktrees/<이름3>/  ← design-lead: 설정 화면 (브랜치 C)
비서: 병합 스크립트로 A → B → C 순서로 병합 (병합 전후 검증) → 검증 리더가 원래 작업 공간에서 최종 검수
```

| 단계 | 담당 | 내용 |
| --- | --- | --- |
| 분해 | 플래너 | 의존 관계가 없는 업무를 같은 단계로 묶는다. 동시에 실행할 업무끼리 수정 파일이 겹치지 않게 나누고, 병합 순서를 정한다. 공용 기반이 필요하면 먼저 단독으로 실행하는 단계로 뺀다 |
| 준비 | 비서 | `ops/` 계획을 커밋한다. worktree는 마지막 커밋에서 만들어진다 |
| 실행 | worktree 역할 | 각자 worktree에서 일하고 커밋한다. 시작할 때 `.beaver/agent.json` 표식을 남기고 준비 명령(의존성 설치)을 실행한다. 마치기 전에 검증 명령을 직접 실행한다 |
| 병합 | 비서 (병합 스크립트) | 정해진 순서대로 하나씩 병합한다. worktree에서 검증 → 병합 → 원래 작업 공간에서 검증 → 정리 |
| 실패 | 담당 역할 | 스크립트가 병합을 취소하거나 되돌린다. 비서는 같은 역할에게 수정이나 충돌 해결을 맡긴다. 비서는 코드를 직접 고치지 않는다 |
| 다음 단계 | 비서 | 앞 단계 브랜치가 모두 병합된 뒤에 위임한다. worktree는 위임 시점의 마지막 커밋에서 만들어지기 때문이다 |

- 같은 역할이 동시에 여러 번 실행되면 메모리 파일이 병합할 때 충돌한다. 이때 비서는 위임문에 "메모리 기록 보류"를 적고, 역할은 보고서의 "메모리 후보"에 적는다. 감사가 나중에 메모리에 기록한다.
- worktree를 쓰지 않는 역할의 코드 변경 업무는 원래 작업 공간을 함께 쓰므로 한 번에 하나만 실행한다. 끝나면 비서가 병합 스크립트의 `verify`로 원래 작업 공간을 검증한다.
- 진행 파일(`ops/progress/`)은 각 worktree 안에 있다. 비서에게 진행 상황을 물으면 모든 worktree의 진행 파일을 모아 보고한다.

## 역할 재편과 메모리 보존

- 프로젝트 역할은 `memory: project`로 각자 메모리를 쌓는다. 메모리 디렉터리(`.claude/agent-memory/<역할>/`)는 역할 이름에 묶여 있다.
- 비서가 역할을 바꿀 때는 감사가 기존 메모리를 **재해석**한다. 항목마다 유지·이관·복사·보관·확인 필요 가운데 하나로 처리하고, 받는 역할의 범위와 용어에 맞게 문장을 다시 쓴다. 사실과 근거는 바꾸지 않고 출처를 남긴다.
- 어디에도 해당하지 않는 기억은 지우지 않고 `ops/archive/memory/`에 보관한다. 파일 이동과 삭제는 `git mv`, `git rm`으로 하므로 git 이력에도 남는다.
- 모든 변경은 `ops/team-history.md`에 이유와 메모리 처리 표와 함께 기록된다.
- `.claude/agents/`는 Claude Code의 보호 경로라 역할 파일을 쓸 때 승인 창이 표시된다. 역할 메모리 디렉터리의 마크다운 파일은 보호 경로 예외라 재해석은 승인 없이 진행된다.

## 요구 사항

- Claude Code 최신 버전 (`claude update`). 개발 시점 검증 버전은 2.1.332.
- Node.js가 PATH에 있을 것. 병합 스크립트가 Node로 실행된다. Windows, macOS, Linux 모두 같은 스크립트를 쓴다.
- 병합 방식을 PR(풀 리퀘스트)로 고르면 `gh` 명령과 원격 저장소 푸시 권한이 필요하다.
- git 저장소와 커밋 하나 이상. 병렬 작업이 git worktree를 쓰고, 역할 재편 기록이 git 이력을 쓴다. git 저장소가 아니면 병렬 작업 없이 설치할 수 있다.
- `.claude/settings.json`의 `"worktree": { "baseRef": "head" }`. init이 설정한다. 기본값은 원격 기본 브랜치라서, 푸시하지 않은 계획 커밋이 worktree에 들어가지 않는다.
- 구독 계정으로 로그인. `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN` 환경변수가 있으면 구독 대신 API로 과금될 수 있으므로 제거한다. `/status`로 확인한다.
- 비서는 요금제와 관계없이 Sonnet으로 실행된다. Fable은 플래너의 `critical` 등급에서만 쓴다. Fable은 Max, Ultra, Team 프리미엄 좌석에서 요금제 한도 안에 포함된다. Pro와 Team 일반 좌석은 Fable이 사용 크레딧으로 과금되므로, 설치할 때 `pro`를 선택하면 `critical` 등급이 Opus로 설정된다.

## 설치

세 가지 방법이 있다. 업데이트를 받으려면 1번을 권장한다.

### 1. 마켓플레이스로 설치 (권장)

저장소: https://github.com/orlein/beavercoding-plugins

**컴퓨터 전체에 적용**

```bash
claude plugin marketplace add orlein/beavercoding-plugins
claude plugin install beaver-team@beavercoding
```

**특정 저장소에만 적용 (팀원과 공유)**

프로젝트 루트에서 실행한다.

```bash
claude plugin marketplace add orlein/beavercoding-plugins --scope project
claude plugin install beaver-team@beavercoding --scope project
```

`.claude/settings.json`에 아래 내용이 기록된다. 이 파일을 커밋하면 저장소를 받은 팀원도 같은 플러그인을 쓰게 된다.

```json
{
  "extraKnownMarketplaces": {
    "beavercoding": { "source": { "source": "github", "repo": "orlein/beavercoding-plugins" } }
  },
  "enabledPlugins": { "beaver-team@beavercoding": true }
}
```

**예전 주소로 설치한 경우 (재등록)**

이 저장소의 예전 이름은 `orlein/beaver-team-marketplace`다. 예전 주소로 등록한 마켓플레이스도 지금은 GitHub가 새 주소로 연결해 주므로 그대로 업데이트된다. 다만 같은 계정에 예전 이름의 저장소가 새로 생기면 이 연결이 끊긴다. 아래 순서로 새 주소에 다시 등록해 두는 것을 권장한다. 마켓플레이스 이름(`beavercoding`)과 플러그인 이름(`beaver-team@beavercoding`)은 그대로라서, 다시 설치해도 프로젝트의 `ops/`와 `.claude/` 설정은 그대로 유지된다.

1. 현재 등록 주소를 확인한다. 목록에서 `beavercoding`의 주소가 `beaver-team-marketplace`이면 재등록 대상이다.

   ```bash
   claude plugin marketplace list
   ```

2. 컴퓨터 전체에 설치했다면 아래를 실행한다. 마켓플레이스를 제거하면 그 마켓플레이스로 설치한 플러그인도 함께 제거될 수 있어서 마지막 줄로 다시 설치한다.

   ```bash
   claude plugin marketplace remove beavercoding --scope user
   claude plugin marketplace add orlein/beavercoding-plugins
   claude plugin install beaver-team@beavercoding
   ```

3. 특정 저장소에만 설치했다면 프로젝트 루트에서 2번 명령의 `--scope user`를 `--scope project`로 바꾸고, 나머지 두 줄에도 `--scope project`를 붙여 실행한다. `remove`에서 `--scope`를 빼면 모든 범위의 등록이 함께 지워진다. 이어서 `.claude/settings.json`의 `extraKnownMarketplaces.beavercoding.source.repo`가 `orlein/beavercoding-plugins`인지 확인하고, 아니면 고쳐서 커밋한다. 팀원은 이 커밋을 받은 뒤 다음 세션부터 새 주소를 쓴다.

### 2. 마켓플레이스 없이 저장소에 포함

`plugins/beaver-team` 폴더를 프로젝트의 `.claude/skills/beaver-team/`으로 복사하고 커밋한다. 처음 열 때 작업 공간 신뢰 확인을 승인하면 로드된다. 업데이트는 폴더를 다시 복사해야 한다.

### 3. 마켓플레이스 없이 컴퓨터 전체에 적용

`plugins/beaver-team` 폴더를 `~/.claude/skills/beaver-team/`으로 복사한다. 다음 세션부터 모든 프로젝트에서 로드된다.

> 전역 설치해도 `/beaver-team:init`을 실행하지 않은 프로젝트에서는 비서가 자동으로 시작되지 않는다. 플러그인은 훅을 쓰지 않으므로 다른 세션에 영향을 주지 않는다.

## 프로젝트에 적용

1. 프로젝트 루트에서 `claude`를 실행한다.
2. `/beaver-team:init` 실행. 요금제를 미리 정했다면 `/beaver-team:init max` 또는 `/beaver-team:init pro`. 요금제는 플래너 `critical` 등급의 모델을 정한다.
   - 시작 역할 선택: 기본 역할(`impl-lead`, `design-lead`) 또는 비서가 첫 세션에서 설계
   - 검증 명령 확정 (`package.json` 기준으로 후보 제시)
   - 병합 방식 선택: 로컬 병합, rebase 후 병합, PR로 제출
   - 기존 `WorktreeCreate` 훅과 기존 worktree 확인
   - `ops/` 운영 파일, `.claude/agents/` 시작 역할, 비서 기본 실행 설정, 권한 허용 목록 생성
3. Claude Code를 종료하고 다시 `claude` 실행. 비서가 자동으로 시작된다.
4. `/beaver-team:selftest` 실행. 위임, 공통 규칙 전달, 감사 재개, 역할 재편과 메모리 이전, 플래너 등급별 모델 지정, worktree 병렬 작업과 병합 스크립트가 실제로 동작하는지 점검한다.

0.1, 0.2, 0.3 설치본은 `/beaver-team:init`을 다시 실행하면 0.4로 업그레이드된다. 0.3의 훅 설정은 플러그인과 함께 사라지고, 역할 파일에 공통 규칙 항목이 추가된다. 0.2에서 Pro용으로 프로젝트에 복사한 `.claude/agents/secretary.md`는 업그레이드 중에 제거 여부를 묻는다.

## 작업 내용 확인

모든 내용이 파일이나 Claude Code 기본 화면에 남는다. 별도 UI는 없다.

| 보고 싶은 것 | 방법 |
| --- | --- |
| 지금 일하는 역할과 실시간 작업 | 입력창 아래 패널에서 역할 선택 → `Enter`. 기록 화면에 입력하면 그 역할에게 직접 지시 |
| 전체 현황, 개별 중단 | `/tasks`, 선택 후 `x` |
| 역할별 진행 단계 요약 | 비서에게 "진행 상황 보여줘", 또는 `.claude/worktrees/*/ops/progress/<역할>.md` |
| 동시에 일하는 worktree | 비서에게 "worktree 목록 보여줘" (병합 스크립트의 `list`) |
| 요청 정리와 설계 | `ops/plans/` |
| 업무 보고서 | `ops/reports/` |
| 현재 역할 구성 | 비서에게 "지금 팀 보여줘", 또는 `ops/team.json`과 `.claude/agents/` |
| 역할 변경 이력과 메모리 처리 | `ops/team-history.md`, git 이력 |
| 역할별 기억 | `.claude/agent-memory/<역할>/MEMORY.md` |
| 결정 이력 | `ops/decisions.md` |
| 병합과 검증 기록 | `ops/audit-log.jsonl` |

## 운영 파일

| 파일 | 내용 | 관리 |
| --- | --- | --- |
| `ops/team.json` | 프로젝트 역할 명단(`roles`, 역할마다 `worktree`), 플래너 등급표(`planner.tiers`), worktree 준비 명령(`worktree.setup`), 병합 방식(`merge`), 검증 명령, 기록 여부 | 비서 |
| `ops/plans/<업무>/` | 업무별 계획 폴더. `request.md`(요청 정리, 승인)는 비서, `design.md`(설계)는 플래너가 작성 | 비서, 플래너 |
| `ops/.state/` | 병합 스크립트의 잠금 파일 (git 추적 제외) | 병합 스크립트 |
| `ops/team-history.md` | 역할 변경 이력과 메모리 처리 표. 추가만 함 | 비서, 감사 |
| `ops/state.md` | 확정 규칙, 진행 중인 업무, 감사 ID, 추가 검증 항목 | 감사 |
| `ops/decisions.md` | 결정 이력. 추가만 함 | 감사 |
| `ops/improvements.md` | 개선 제안 | 비서, 감사 |
| `ops/progress/<역할>.md` | 역할별 현재 단계. worktree 역할은 자기 worktree 안에 둔다 (git 추적 제외) | 각 역할 |
| `.worktreeinclude` | worktree에 복사할 git 추적 제외 파일 목록 (`.env` 등). 프로젝트 루트 | 대표 |
| `ops/reports/` | 비서 보고서 | 비서 |
| `ops/archive/` | 재편으로 보관한 메모리 | 비서, 감사 |
| `ops/audit-log.jsonl` | 병합과 검증 기록 (git 추적 제외) | 병합 스크립트 |

## 사용

**업무 지시**: 비서에게 하고 싶은 이야기를 편하게 말한다. 예: "동기화 기능 추가. 이번 주 안에."
비서가 내용을 정리하고 플래너에게 설계를 요청한다. 비서가 플래너의 권고와 결정 필요 항목을 보고하면 승인한다.

**작은 변경 바로 처리**: 문구, 오타, 설정값 하나처럼 무엇을 바꿀지 분명한 일은 비서가 플래너, 감사, 검증 리더를 거치지 않고 역할 하나에게 바로 맡긴다. 예: "로그인 버튼 문구를 '시작하기'로 바꿔. 바로 해."
- 조건: 바꿀 파일이 한두 개, 방안 선택이 필요 없음, 데이터 구조·외부 공개 인터페이스·보안·결제·역할 구성과 무관, 기존 결정과 충돌 없음
- 생략하는 것: 계획 폴더, 플래너 설계, 감사의 결정 기록, 검증 리더 검수, 보고서 파일. 비서는 대화로 한두 줄 보고한다
- 유지하는 것: 역할의 worktree 작업과 병합 스크립트의 검증. 검증 없이 코드가 들어오는 경로는 없다
- 역할이 작업 중에 판단이 필요하다고 보고하면 비서가 병합하지 않고 원래 절차(플래너 설계)로 전환한다
- "검토해", "설계부터"라고 하면 작은 변경도 원래 절차로 진행한다

**역할 구성 변경**: 비서에게 말로 요청하거나, 비서가 업무에 맞춰 스스로 조정한다. 어느 쪽이든 결과와 메모리 처리를 보고한다.
- "지금 팀 보여줘"
- "백엔드 리더를 따로 둬"
- "디자인 리더와 구현 리더를 합쳐"
- 기본 뼈대에 대한 변경 요청은 비서가 변경안만 `ops/improvements.md`에 기록한다.

**완료까지 자동 진행**: `/goal <완료 조건>`. 조건은 "테스트 통과"처럼 출력으로 증명 가능한 형태로 쓴다.

## 병합 스크립트 동작

비서는 `beaver-team:merge` 스킬로 실행한다. 역할의 결과는 이 스크립트를 거쳐서만 원래 작업 공간에 들어온다.

- 대상: `.beaver/agent.json` 표식이 있는 worktree만 다룬다. 대표나 다른 도구가 만든 worktree는 건드리지 않는다.
- `merge <브랜치>`의 순서
  1. 사전 확인: 역할의 worktree에 커밋하지 않은 변경이 없는지, 원래 작업 공간에 `ops/` 밖의 커밋하지 않은 변경이 없는지 확인한다. `ops/` 변경만 있으면 먼저 커밋한다.
  2. worktree에서 준비 명령(역할이 아직 실행하지 않았을 때만)과 검증 명령 실행. 실패하면 병합하지 않는다.
  3. 병합: `merge.strategy`에 따라 `git merge --no-ff`, 또는 rebase 후 fast-forward. 충돌하면 병합을 취소하고 충돌 파일 목록을 알린다.
  4. 원래 작업 공간에서 검증 명령 실행. 실패하면 병합 직전 커밋으로 되돌린다. 먼저 병합된 브랜치와 함께 동작하지 않는 문제를 여기서 잡는다.
  5. 정리: `git worktree remove`, `git branch -d`. 강제 삭제는 하지 않는다.
- `merge.strategy`가 `pr`이면 2번 뒤에 브랜치를 푸시하고 `gh pr create`로 PR을 만든다. worktree와 브랜치는 리뷰 반영을 위해 남긴다.
- 시간 제한: 명령마다 `timeoutSec`(기본 600초), 단계마다 합계 `totalTimeoutSec`(기본 1500초). 시간을 넘기면 하위 프로세스까지 모두 종료한다.
- 동시에 두 병합이 원래 작업 공간을 바꾸지 않도록 `ops/.state/merge.lock`으로 막는다.
- 종료 코드: 0 성공, 1 검증 실패, 2 충돌, 3 사전 조건 불충족. 모든 결과는 `ops/audit-log.jsonl`에 기록된다.

### 훅을 쓰지 않는 이유
- 0.3까지는 역할이 종료할 때 훅이 검증을 강제했다. 0.4에서 병합 지점의 검사로 옮겼다.
- 훅이 역할의 worktree를 찾으려면 공식 문서에 없는 동작(종료 훅에 전달되는 작업 위치)에 기대야 했다. 병합 스크립트는 비서가 아는 브랜치 이름으로 위치를 찾는다.
- 대신 잃는 것: 검증 실패 시 역할이 종료 직전 그 자리에서 고치던 구조. 지금은 역할이 마치기 전에 스스로 검증하고, 병합에서 실패하면 비서가 같은 역할을 재개해 고치게 하므로 왕복이 한 번 늘 수 있다.
- 검증을 강제하는 힘은 "비서가 병합 스크립트로만 병합한다"는 규칙에 달려 있다. 스크립트가 검증, 병합, 되돌리기를 한 명령으로 묶어 비서가 단계를 빠뜨릴 여지를 줄였다.

## 알려진 제약과 확인 필요 사항

- 공통 규칙은 역할 파일 frontmatter의 `skills: [beaver-team:lead-rules]`로 전달한다. 공식 문서는 `skills` 항목이 스킬 전체 내용을 시작 시 넣는다고 설명하지만, 플러그인 스킬 이름(`beaver-team:` 접두어)을 쓸 수 있는지는 나와 있지 않다. `/beaver-team:selftest` 2번 항목으로 확인하고, 실패하면 점검 결과에 대체 방법이 안내된다.
- 병합 스킬의 `allowed-tools`가 비서의 스크립트 실행 승인 창을 없애는지는 selftest 7-4로 확인한다. 표시되면 권한 허용 목록에 직접 추가한다.
- 중첩 위임(역할이 작업자 호출)은 환경에 따라 동작하지 않는다는 제보가 있다. 같은 점검 항목으로 확인한다.
- `.claude/settings.json`의 `"agent": "beaver-team:secretary"`처럼 플러그인 이름이 붙은 값이 인식되는지는 실제 실행으로 확인이 필요하다. 재시작 후 비서가 시작되지 않으면 `claude --agent beaver-team:secretary`로 실행한다.
- 플러그인 에이전트(감사, 플래너)의 `memory: project` 저장 위치는 실제 실행으로 확인이 필요하다.
- 플래너 등급은 비서가 Agent 도구를 호출할 때 `model`, `effort` 인자로 지정한다. 모델 지정이 적용되는지는 `/beaver-team:selftest` 6번 항목으로 확인한다. effort는 에이전트가 스스로 확인할 수 없어 점검하지 못한다.
- 역할 파일 쓰기는 보호 경로라 auto 모드에서는 분류 모델이 판단한다. 차단되면 승인이 필요하다.
- worktree 동작 가운데 공식 문서에 없는 부분이 있다. `/beaver-team:selftest` 7번 항목으로 확인한다.
  - worktree 역할의 `memory: project`가 원래 작업 공간과 worktree 가운데 어디에 쌓이는지
  - worktree 역할이 호출한 작업자가 같은 worktree에서 일하는지 (2번 항목)
  - 플러그인 에이전트 frontmatter의 `isolation` 지원 여부. 현재 worktree 역할은 모두 프로젝트 역할이라 해당하지 않는다.
- worktree를 쓰려면 Claude Code 버전이 `isolation: worktree`를 지원해야 한다. 지원하는 최소 버전은 문서에 나와 있지 않다.
- 동시에 실행하는 검증 명령이 같은 포트나 테스트 DB를 쓰면 worktree를 분리해도 서로 간섭한다. 테스트가 포트와 DB 이름을 실행마다 다르게 쓰도록 프로젝트 쪽에서 맞춰야 한다.
- 검증 명령이 오래 걸리면 병합 하나에 검증이 두 번(worktree, 원래 작업 공간) 실행되어 시간이 두 배로 든다. 비서는 스크립트를 백그라운드로 실행하고 그동안 대표와 대화를 계속한다.
- 실제 병합, 충돌 취소, 병합 후 되돌리기는 사용자 브랜치에 기록이 남으므로 selftest에서 점검하지 않는다. 이 저장소의 자동 테스트가 확인한다.

## 개발

병합 스크립트 테스트: `node --test "tests/*.test.mjs"`. GitHub Actions가 Windows, macOS, Linux에서 같은 테스트를 실행한다.

## 라이선스

MIT
