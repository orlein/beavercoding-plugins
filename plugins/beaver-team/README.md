# beaver-team

Claude Code용 위임 구조 플러그인. 사용자는 Sonnet 비서와만 대화한다. 비서는 대화를 정리하고, 판단과 설계는 업무 등급에 맞는 모델로 실행한 플래너에게 맡긴다. 비서는 그 설계에 따라 프로젝트 역할을 구성·재편하며 업무를 맡기고, 역할을 바꿀 때는 감사가 기존 메모리를 재해석해 새 구성으로 옮긴다. 코드를 바꾸는 역할은 각자 git worktree에서 동시에 일하고, 비서가 병합 스크립트로 테스트·타입 검사·린트를 실행한 뒤 결과를 병합한다. 훅은 쓰지 않는다.

## 설치

```bash
/plugin marketplace add orlein/beavercoding-plugins
/plugin install beaver-team@beavercoding
```

또는 셸에서:

```bash
claude plugin marketplace add orlein/beavercoding-plugins
claude plugin install beaver-team@beavercoding
```

예전 주소(`orlein/beaver-team-marketplace`)로 설치했다면 저장소 루트 README의 "예전 주소로 설치한 경우 (재등록)"를 따라 새 주소로 다시 등록한다.

## 빠른 시작

1. 프로젝트 루트에서 `claude` 실행
2. `/beaver-team:init` 실행 (요금제, 시작 역할, 검증 명령 확정)
3. Claude Code 재시작 → 비서가 자동으로 시작됨
4. `/beaver-team:selftest`로 동작 점검

요구 사항: Claude Code 최신 버전, PATH의 Node.js, 구독 계정 로그인, git 저장소 권장.

설치 방법, 운영 파일, 작업 내용 확인 방법, 알려진 제약은 저장소 루트의 README를 참고한다.
