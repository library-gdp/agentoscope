# Git 워크플로우

커밋 가능한 변경사항이 생길 때마다 다음을 순서대로 수행한다.

1. **커밋**: 논리적 단위로 변경사항을 커밋한다. 커밋 메시지는 Conventional Commits 형식(`feat:`, `fix:`, `docs:`, `chore:` 등)을 따른다.
2. **푸시**: 원격 저장소(`origin`)에 브랜치를 push한다.
3. **PR 생성**: `gh pr create`로 `main` 대상 Pull Request를 연다.
   - 해당 브랜치에 이미 열린 PR이 있으면 새로 만들지 않고 push만 한다.
4. **Visualization E2E**: 이번에 push한 커밋이 Visualization(`packages/visualization/`, `packages/app/src/visualization-server.ts`)을 바꿨으면 `visualization-e2e` Skill을 실행해 E2E 스크린샷을 PR Review로 남긴다.

## 브랜치

- `main`에 직접 커밋하지 않는다. 작업 브랜치를 최신 `origin/main`에서 생성한다.
- 현재 작업 중인 브랜치에 열린 PR이 있는 상태에서 추가 작업을 하면, 새 브랜치를 만들지 않는다. 그 브랜치에 커밋하고 push해서 이미 열려 있는 PR에 반영한다.
- 브랜치 이름은 `<type>/<짧은-설명>` 형식을 따른다. (예: `feat/add-loop-monitor`, `docs/update-readme`)
- 이미 병합된 브랜치에 이어서 커밋하지 않는다. 새 브랜치를 만든다.
