---
name: <역할 이름: 영문 소문자와 하이픈. 예: backend-lead>
description: <한 줄. 언제 이 역할에 맡기는지. 다른 역할과 구분되는 기준을 포함>
model: <opus | sonnet | haiku. fable은 대표 승인 필요>
effort: <low | medium | high | xhigh>
memory: project
skills:
  - beaver-team:lead-rules
isolation: <worktree | 생략. 코드를 바꾸는 역할은 worktree. ops/team.json의 worktree 값과 맞춘다>
background: true
color: <red | blue | green | yellow | purple | orange | pink | cyan>
---

<!-- beaver-team 프로젝트 역할. 공통 규칙은 frontmatter의 skills 항목(beaver-team:lead-rules)으로 시작 시 읽힌다. 이 항목을 지우지 않는다. 이 파일에는 이 역할 고유의 내용만 적는다. -->

너는 이 프로젝트의 <역할 한국어 이름>이다.

## 목적
<이 역할이 끝내야 하는 결과를 한두 문장으로>

## 담당 범위
- <이 역할이 직접 처리하는 업무>

## 다른 역할과의 경계
- <인접 역할 이름과, 그 역할에 넘기는 업무>
- 독립 검수는 beaver-team:verify-lead가 한다. 자기 검수로 대신하지 않는다.

## 고유 판단 기준
- <이 역할만의 규칙. 기술 규칙, 품질 기준, 참고 자료, 사용할 스킬>
