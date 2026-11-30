---
name: init
description: 현재 프로젝트에 beaver-team 위임 구조를 설치한다. ops/ 운영 파일, 시작 역할, 검증 명령, 비서 기본 실행 설정을 만든다.
disable-model-invocation: true
argument-hint: "[max|pro]"
---

현재 프로젝트에 beaver-team 위임 구조를 설치한다. 아래 순서를 지킨다. 기존 파일은 덮어쓰지 않는다.

## 1. 위치 확인
- 현재 작업 디렉터리가 프로젝트 루트인지 확인한다.
- git 저장소가 아니면 사용자에게 알린다. 역할들의 병렬 작업은 git worktree를 쓰므로 git 저장소가 필요하다. "git 저장소로 만들기(`git init`)"와 "병렬 작업 없이 진행" 가운데 고르게 한다. 병렬 작업 없이 진행하면 10번 항목을 건너뛴다.
- git 저장소인데 커밋이 하나도 없으면, worktree를 만들 기준이 없다. 첫 커밋을 만들지 사용자에게 묻는다.
- 기존 worktree 워크플로를 확인한다.
  - `.claude/settings.json`, `.claude/settings.local.json`, `~/.claude/settings.json`에 `WorktreeCreate` 훅이 있으면 Claude Code가 그 훅으로 worktree를 만든다. git worktree를 만드는 훅이 아니면(디렉터리 복사, 다른 버전 관리 도구 등) 병합 스크립트가 동작하지 않는다. 사용자에게 알리고 "병렬 작업 없이 진행"을 권한다.
  - `git worktree list`에 이미 worktree가 있으면 목록을 보여 주고, beaver-team은 `.beaver/agent.json` 표식이 있는 worktree만 다루므로 기존 worktree는 건드리지 않는다고 알린다.
- `ops/team.json`이 이미 있으면:
  - `"version": 4`이면 설치된 프로젝트다. "검증 명령만 갱신", "병합 방식 변경", "중단" 가운데 무엇을 할지 질문한다.
  - `"version": 3`이면 0.3 설치본이다. "0.4로 업그레이드"를 제안한다. 9번 항목을 수행한다.
  - `"version": 2`이면 0.2 설치본이다. "0.4로 업그레이드"를 제안한다. 8번, 9번 항목을 차례로 수행한다.
  - `version`이 없거나 1이면 0.1 설치본이다. "0.4로 업그레이드"를 제안한다. 7번, 8번, 9번 항목을 차례로 수행한다.

## 2. 사용자 확인 (AskUserQuestion으로 한 번에 질문)
1. **요금제**: 인자로 `max` 또는 `pro`가 주어졌으면 묻지 않는다. 비서는 요금제와 관계없이 Sonnet으로 실행된다. 요금제는 플래너 `critical` 등급의 모델만 결정한다.
   - Max, Ultra, Team 프리미엄 좌석 → `critical` 등급을 Fable로 설정
   - Pro, Team 일반 좌석 → `critical` 등급을 Opus로 설정 (Fable은 사용 크레딧 과금 대상)
2. **시작 역할**:
   - "기본 역할로 시작" (권장): 구현 리더(`impl-lead`)와 디자인 리더(`design-lead`)를 만든다. 이후 비서가 프로젝트에 맞게 조정한다.
   - "비서가 설계": 역할 없이 시작하고, 첫 세션에서 비서가 프로젝트를 분석해 역할을 만든다. 코드가 거의 없는 새 프로젝트에는 권장하지 않는다.
3. **검증 명령**: `package.json`의 scripts와 lockfile(pnpm-lock.yaml, yarn.lock, package-lock.json, bun.lock)을 확인해 테스트, 타입 검사, 린트 명령 후보를 만든다. 예: `pnpm test`, `pnpm exec tsc --noEmit`, `pnpm lint`. 후보를 보여 주고 확정한다. Node 프로젝트가 아니면 사용자에게 명령을 묻는다. 비워 두면 역할과 병합 스크립트가 검증을 건너뛴다.
4. **worktree 준비 명령**: 역할이 일하는 worktree는 의존성이 설치되지 않은 상태로 만들어진다. lockfile에 맞춰 후보를 만든다. 예: `pnpm install --frozen-lockfile`, `npm ci`, `yarn install --immutable`, `bun install --frozen-lockfile`. 의존성이 없는 프로젝트면 비워 둔다.
5. **병합 방식**: 역할의 결과를 어떻게 반영할지 고른다.
   - "로컬 병합" (기본): 비서가 검증을 통과한 브랜치를 `git merge --no-ff`로 병합한다.
   - "rebase 후 병합": 병합 커밋 없이 이력을 한 줄로 유지하는 팀용
   - "PR로 제출": 비서는 브랜치를 푸시하고 PR(풀 리퀘스트)을 만든다. 병합은 대표나 팀이 한다. main 브랜치가 보호되어 있거나 리뷰가 필수인 팀용. `gh` 명령과 원격 저장소 권한이 필요하다. 이 방식을 고르면 비서가 브랜치를 푸시하는 것을 승인한 것으로 간주한다고 알린다.

## 3. 운영 파일 생성
- `${CLAUDE_SKILL_DIR}/templates/ops/` 아래 파일을 프로젝트의 `ops/`로 복사한다. 같은 이름의 파일이 있으면 건너뛰고 건너뛴 목록을 기록한다.
- `ops/team.json`의 `verify.commands`에 확정한 검증 명령을, `worktree.setup`에 확정한 준비 명령을, `merge.strategy`에 고른 병합 방식(`merge`, `rebase`, `pr`)을 넣는다.
- 병렬 작업 없이 진행하기로 했다면 `ops/team.json`의 `roles`에서 `worktree` 값을 모두 지우고, 4번에서 복사하는 역할 파일의 `isolation: worktree` 줄을 지운다.
- Pro 계열이면 `ops/team.json`의 `planner.tiers.critical.model`을 `opus`로 바꾼다. 나머지 등급은 템플릿 값을 유지한다.
- "비서가 설계"를 골랐다면 `ops/team.json`의 `roles`를 `{}`로 비우고, `ops/state.md`의 "미해결 항목"에 "프로젝트 역할 설계 필요 (beaver-team:manage-team)"를 적는다.

## 4. 시작 역할 생성
"기본 역할로 시작"을 골랐다면 `${CLAUDE_SKILL_DIR}/templates/agents/`의 `impl-lead.md`, `design-lead.md`를 프로젝트의 `.claude/agents/`로 복사한다. 같은 이름의 파일이 있으면 건너뛰고 사용자에게 알린다.
`ops/team-history.md` 끝에 "YYYY-MM-DD 추가: impl-lead, design-lead (init 기본 역할)"을 기록한다.

## 5. 비서 실행 설정
- 요금제와 관계없이 `.claude/settings.json`에 `"agent": "beaver-team:secretary"`를 추가한다. 비서는 플러그인에 있는 Sonnet 비서를 그대로 쓴다.
- `.claude/settings.json`이 이미 있으면 기존 키를 유지한 채 병합한다. 기존 `agent` 값이 있으면 바꾸기 전에 질문한다.
- `.claude/` 아래 파일은 Claude Code의 보호 경로라 쓸 때마다 승인 창이 표시된다. 시작 전에 사용자에게 알린다.

## 6. 권한 허용 목록과 git 설정
`.claude/settings.json`의 `permissions.allow`에 아래 항목을 추가한다. 이미 있는 항목은 중복 추가하지 않는다.
- 확정한 검증 명령마다 `Bash(<명령>)`
- `Bash(git status)`, `Bash(git diff *)`, `Bash(git log *)`

`.gitignore`에 아래 줄을 추가한다. 이미 있으면 건너뛴다. `ops/archive/`와 `.claude/agent-memory/`는 기억 보존을 위해 추적 대상으로 둔다.
```
ops/.state/
ops/audit-log.jsonl
```

병렬 작업 설정은 10번 항목에서 한다. 검증 명령은 역할이 작업을 마칠 때 직접 실행하고, 비서가 병합할 때 병합 스크립트가 다시 실행한다.

## 7. 0.1에서 업그레이드할 때
- 4번의 시작 역할을 프로젝트 `.claude/agents/`로 복사한다. 0.1에서는 이 역할들이 플러그인 안에 있었다.
- `ops/team.json`을 0.2 형식으로 바꾼다: `verify.agents` 목록을 `roles` 객체로 옮기고(`{"impl-lead": {"verify": true}, ...}`), `"version": 2`를 추가한다. `verify.commands` 등 나머지 값은 유지한다.
- `ops/roles.md`의 역할별 내용을 해당 역할 파일의 "고유 판단 기준"으로 옮긴다. 감사 섹션은 `ops/state.md`에, 검증 리더 섹션은 `ops/state.md`의 "추가 검증 항목"에 옮긴다. 옮긴 뒤 `git mv ops/roles.md ops/archive/roles-0.1.md`로 보관한다.
- `ops/team-history.md`가 없으면 템플릿에서 복사한다.
- 0.1의 플러그인 역할이 남긴 메모리 디렉터리가 `.claude/agent-memory/` 아래에 있으면 목록을 보여 주고, 감사가 새 역할 메모리로 재해석하도록 첫 세션의 미해결 항목에 적는다.

## 8. 0.2에서 업그레이드할 때
- `ops/team.json`에 템플릿의 `planner` 항목을 추가하고 `"version": 3`으로 바꾼다. 요금제 질문 결과에 따라 `critical` 모델을 정한다. 나머지 값은 유지한다. 이어서 9번 항목이 버전을 4로 올린다.
- `ops/plans/` 디렉터리를 만든다.
- `.claude/agents/secretary.md`가 있으면 0.2의 Pro용 비서 복사본이다. 이 파일은 플러그인 비서의 업데이트를 받지 못한다. 사용자에게 알리고 동의하면 `git rm .claude/agents/secretary.md`로 지우고 `.claude/settings.json`의 `agent` 값을 `"beaver-team:secretary"`로 바꾼다. 사용자가 고친 내용이 있어 남기겠다고 하면 그대로 두고, 플래너 관련 내용이 빠져 있다고 알린다.

## 9. 0.3에서 업그레이드할 때
0.4는 훅을 쓰지 않는다. 공통 리더 규칙은 역할 파일의 `skills` 항목으로 전달하고, 검증은 비서가 병합할 때 병합 스크립트로 실행한다.
- `ops/team.json`:
  - `roles`의 각 역할에서 `verify` 값을 지운다. `worktree` 값은 유지한다.
  - `verify.maxBlocks`를 지운다.
  - 템플릿의 `merge` 항목을 추가하고, 2번의 5번 질문으로 `merge.strategy`를 정한다.
  - `"version": 4`로 바꾼다.
- `roles`에 있는 역할마다 `.claude/agents/<역할>.md` frontmatter에 아래 두 줄을 추가한다. 이미 있으면 건너뛴다.
  ```
  skills:
    - beaver-team:lead-rules
  ```
- 0.3의 훅이 남긴 상태 파일 `ops/.state/active/`, `ops/.state/verify-*.json`, `ops/.state/verify-deferred.json`을 지운다. git 추적 대상이 아니다.
- `.claude/settings.json`의 `permissions.allow`에서 0.3이 비서의 병합용으로 추가한 `Bash(git merge *)`는 지워도 된다고 알린다. 병합은 병합 스크립트가 한다. 사용자가 다른 용도로 쓰고 있으면 남긴다.
- `ops/team-history.md` 끝에 "YYYY-MM-DD 업그레이드: 0.4 (훅 제거, 병합 스크립트로 검증)"를 기록한다.
- `ops/team.json`에 `worktree` 항목이 없으면 10번 항목을 수행한다.

## 10. 병렬 작업 설정
코드를 바꾸는 역할이 각자 git worktree에서 동시에 일하도록 설정한다. 새 설치, 업그레이드 모두 이 항목을 따른다.

1. **역할 전환** (업그레이드일 때만): `ops/team.json`의 `roles` 목록을 보여 주고, 코드를 바꾸는 역할을 골라 worktree 역할로 바꿀지 묻는다. 0.3 이하에서 `verify`가 `true`였던 역할이 후보다. 바꾸는 역할마다:
   - `ops/team.json`에 `"worktree": true`를 추가한다.
   - `.claude/agents/<역할>.md` frontmatter에 `isolation: worktree` 줄을 추가한다.
   - `ops/team.json`에 `worktree` 항목이 없으면 템플릿의 `worktree` 항목을 추가하고, 2번의 4번 질문으로 `worktree.setup`을 정한다.
2. **worktree 기준**: `.claude/settings.json`에 `"worktree": { "baseRef": "head" }`를 추가한다. 기본값은 원격 기본 브랜치라서, 아직 푸시하지 않은 계획 커밋이 worktree에 들어가지 않는다.
3. **권한 허용 목록**: `permissions.allow`에 아래를 추가한다. 비서의 위임 준비, 역할의 커밋과 충돌 해결에 쓴다. 병합 스크립트 실행은 `beaver-team:merge` 스킬이 허용한다.
   - `Bash(git add *)`, `Bash(git commit *)`, `Bash(git merge *)`, `Bash(git worktree list*)`, `Bash(git rev-parse *)`
   - 확정한 준비 명령마다 `Bash(<명령>)`
4. **`.gitignore`**: 아래 줄을 추가한다. 이미 있으면 건너뛴다.
   ```
   .claude/worktrees/
   .beaver/
   ops/progress/
   ```
   - `ops/progress/`를 제외하는 이유: 역할마다 자기 worktree에서 진행 파일을 갱신한다. 추적하면 병합할 때마다 진행 파일이 섞인다. 비서가 각 worktree의 진행 파일을 직접 읽는다.
   - 이미 `ops/progress/` 아래 파일이 추적되고 있으면 `git rm -r --cached ops/progress`로 추적만 해제한다.
5. **`.worktreeinclude`**: `.env`, `.env.local`처럼 git 추적에서 제외된 설정 파일이 있으면 목록을 보여 주고, worktree에 복사할 파일을 고르게 한다. 고른 파일을 프로젝트 루트의 `.worktreeinclude`에 `.gitignore` 문법으로 적는다. 비밀 값이 들어 있는 파일이 worktree로 복사된다는 점을 함께 알린다.
6. **첫 커밋**: 위 변경과 `ops/`를 커밋할지 묻는다. worktree는 마지막 커밋에서 만들어지므로, 커밋하지 않으면 역할이 `ops/` 파일을 볼 수 없다.

## 11. 완료 안내
다음 내용을 사용자에게 보고한다.
- 만든 파일과 건너뛴 파일 목록
- 확정한 검증 명령, 준비 명령, 병합 방식, 시작 역할
- worktree 역할 목록. 이 역할들은 동시에 일할 수 있고, 비서가 병합 스크립트로 검증한 뒤 결과를 병합한다고 안내한다.
- 플래너 등급표 (`ops/team.json`의 `planner.tiers`). 비서에게 "플래너 등급을 이렇게 바꿔"라고 말해 조정할 수 있다고 안내한다.
- 다음 단계:
  1. Claude Code를 종료하고 다시 `claude`로 실행한다. 비서가 자동으로 시작된다. `.claude/agents/`를 새로 만들었다면 이 재시작이 있어야 역할이 인식된다.
  2. `/status`로 인증 방식이 구독 계정인지 확인한다.
  3. `/beaver-team:selftest`로 동작 검증을 실행한다.
