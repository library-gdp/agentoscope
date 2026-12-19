---
name: visualization-e2e
description: 이 Session의 변경으로 PR을 만들었거나 열린 PR에 push했고, 그 변경이 Visualization(packages/visualization/, packages/app/src/visualization-server.ts)을 고쳤을 때 사용합니다. 합성 데이터로 agentoscope를 띄워 Playwright MCP로 E2E 확인을 하고, 화면 스크린샷을 PR Review(comment)로 올립니다.
argument-hint: "[PR 번호]"
---

# Visualization E2E 스크린샷

Visualization을 고친 PR에, 실제 브라우저에서 확인한 결과를 스크린샷과 함께 PR Review로 남깁니다. 리뷰어가 코드를 받아 실행하지 않고도 화면이 어떻게 바뀌었는지, 기존 화면이 깨지지 않았는지 볼 수 있게 하는 것이 목적입니다.

## 언제 실행하나

다음을 **모두** 만족하면 실행합니다. 하나라도 아니면 실행하지 않고 끝냅니다.

1. 이 Session에서 커밋을 만들어 PR을 새로 열었거나, 열린 PR의 브랜치에 push했습니다.
2. 이번에 push한 커밋이 다음 경로의 파일을 바꿨습니다.
   - `packages/visualization/`
   - `packages/app/src/visualization-server.ts`

이번에 push한 범위는 이렇게 정합니다.

- PR을 새로 열었으면: `git diff --name-only origin/main...HEAD`
- 열린 PR에 push했으면: push하기 전 원격 브랜치의 head부터 `HEAD`까지. 그 sha를 모르면, 그 PR에 이 Skill이 남긴 가장 최근 Review의 sha(`.agents/skills/visualization-e2e/scripts/e2e-reviews.sh last <PR 번호>`)를 씁니다. 그것도 없으면 `origin/main...HEAD`를 씁니다.

```bash
git diff --name-only <범위> -- packages/visualization packages/app/src/visualization-server.ts
```

이 범위는 실행할지만 정합니다. 무엇을 확인할지는 실행할 때마다 PR 전체를 보고 정합니다(절차 1).

인자로 PR 번호를 받으면 그 PR을 씁니다. 없으면 `gh pr view --json number -q .number`로 지금 브랜치의 PR을 찾습니다.

## PR에 커밋이 더해질 때

PR에 커밋이 더해질 때마다 Review가 하나씩 더 달립니다. 리뷰어는 **가장 최근 Review 하나만 보면 되게** 합니다.

- 변경 시나리오는 항상 PR 전체(`origin/main...HEAD`)를 보고 정합니다. 마지막 Review 뒤에 들어온 커밋만 보지 않습니다.
- 마지막 Review 뒤에 바뀐 것은 본문의 "Since the previous review" 절에 따로 적고, 그 변경이 닿은 시나리오에 🆕를 붙입니다.
- 새 Review를 올린 뒤에는 이전 Review를 접습니다. 이전 Review의 본문 위쪽에 "Superseded by" 줄을 넣고 OUTDATED로 접습니다. 지우지는 않습니다.
- 스크린샷은 커밋마다 따로 저장되므로 접은 Review의 이미지도 그대로 보입니다.

## 지켜야 할 것

- **실제 데이터를 쓰지 않습니다.** 저장소가 public이고, 스크린샷은 누구나 볼 수 있는 URL로 올라갑니다. 사용자의 OpenCode DB(`~/.local/share/opencode/opencode.db`), agentoscope 설정과 데이터(`~/.config/agentoscope`, `~/.local/share/agentoscope`)를 읽거나 가리키지 않습니다. 반드시 `scripts/e2e/serve.ts`로 띄운 환경만 씁니다.
- 스크린샷의 Host에는 이 머신의 host 이름이 그대로 보입니다(os.hostname()을 그대로 씁니다). 그 밖에 합성 데이터가 아닌 값(실제 경로, 프롬프트, 토큰 등)이 보이면 올리지 않고 사용자에게 알립니다.
- 접속 URL의 `token`은 Review, 커밋, 로그에 남기지 않습니다. Playwright MCP는 `--redact-url-params token`으로 띄우므로 도구 출력에서는 가려집니다.
- 결과를 있는 그대로 적습니다. 확인하지 못한 시나리오는 확인했다고 쓰지 않고, 실패한 시나리오도 스크린샷과 함께 올립니다.
- 띄운 agentoscope는 끝날 때 반드시 `stop`으로 멈춥니다. 다른 프로세스는 건드리지 않습니다.
- 접는 Review는 이 Skill이 남긴 내 Review(표식이 있고 내가 쓴 것)뿐입니다. 다른 사람의 Review와 Comment는 건드리지 않고, Review를 지우지 않습니다.

## 준비

### Playwright MCP

Claude Code는 `.mcp.json`, Codex는 `.codex/config.toml`의 설정으로 `playwright` 서버(`@playwright/mcp`)를 headless, isolated, 1440x900으로 띄웁니다. 현재 에이전트에 등록된 Playwright MCP의 `browser_*` 도구를 사용합니다.

- 도구가 보이지 않으면 `ToolSearch`로 `playwright`를 찾아 봅니다. 그래도 없으면 사용자에게 `/mcp`에서 `playwright` 서버를 승인하고 Session을 다시 시작해 달라고 알리고 멈춥니다.
- 처음 쓸 때 브라우저가 없다는 오류가 나면 `npx -y @playwright/mcp@0.0.87 install-browser chrome-for-testing`을 실행한 뒤 다시 시도합니다.
- 스크린샷은 작업 디렉터리 안에만 저장할 수 있습니다. 파일 이름은 `.playwright-mcp/e2e/<짧은 sha>/NN-<이름>.png` 같은 상대 경로로 줍니다. `.playwright-mcp/`는 `.gitignore`에 있습니다.

### agentoscope 띄우기

`bun`이 `PATH`에 없으면 `export PATH="$HOME/.bun/bin:$PATH"`를 먼저 실행합니다.

```bash
bun scripts/e2e/serve.ts start
```

빌드한 뒤 임시 디렉터리(`/tmp/agentoscope-e2e-*`)에 설정, 데이터, Plugin, 합성 OpenCode DB를 만들고 agentoscope를 백그라운드로 띄웁니다. 합성 Session이 모두 수집되면 한 줄 JSON을 출력하고 끝납니다.

```json
{"loginUrl":"http://127.0.0.1:<포트>/login?token=<토큰>","pid":12345,"directory":"/tmp/agentoscope-e2e-XXXXXX"}
```

`directory`를 기억해 두었다가 마지막에 `bun scripts/e2e/serve.ts stop <directory>`로 멈춥니다. 시작에 실패하면 `<directory>/app.log`를 읽어 원인을 찾습니다.

### 합성 데이터

`scripts/e2e/seed-opencode-db.ts`가 만듭니다. 화면에서 무엇을 확인할 수 있는지 미리 알아 둡니다.

| Session | cwd | 내용 |
|---|---|---|
| `ses_e2e_main` | `/work/todo-app` | Session 제목 `Add a done flag to Todo`. Turn 3개. Turn 1: reasoning, `read`, `edit`, `bash` Tool Call, LLM Call 3개. Turn 2: `task` Tool Call이 Subagent `ses_e2e_child`(`grep` Tool Call)를 띄움. Turn 3: 실패한 `bash` Tool Call 뒤 다시 시도 |
| `ses_e2e_other` | `/work/blog` | Session 제목 없음. Turn 1개, `edit` Tool Call 하나 |

변경을 확인하는 데 필요한 데이터(예: Compaction, 중단된 Turn, 큰 본문)가 없으면 `seed-opencode-db.ts`에 더하고 같은 PR에 커밋합니다. Session을 더하면 `SEEDED_SESSIONS`도 고칩니다. `packages/plugin-opencode/test/opencode-db.ts`의 `FakeOpenCode`와 `packages/plugin-opencode/test/collector.test.ts`에 OpenCode의 기록 순서를 따르는 예가 있습니다.

## 절차

### 1. 무엇을 확인할지 정하기

`git fetch origin main`을 먼저 실행해 `origin/main`을 최신으로 맞춥니다.

`git diff origin/main...HEAD -- packages/visualization packages/app/src/visualization-server.ts`로 **PR 전체**의 변경을 읽고, 이 PR로 화면에서 달라져야 하는 것을 시나리오로 적습니다. 이번에 push한 커밋만 보지 않습니다. 시나리오마다 **어디서, 무엇을 하면, 무엇이 보여야 하는지**를 한 줄로 씁니다. 이것이 변경 시나리오입니다.

그다음 마지막 Review 뒤에 무엇이 바뀌었는지 알아냅니다.

```bash
.agents/skills/visualization-e2e/scripts/e2e-reviews.sh last <PR 번호>   # {"sha":"<이전 sha>","url":"..."} 또는 빈 출력
git cat-file -e <이전 sha>^{commit} && git merge-base --is-ancestor <이전 sha> HEAD
```

- 출력이 비었으면 첫 Review입니다. "Since the previous review" 절을 뺍니다.
- 이전 sha가 `HEAD`의 조상이면 `git log --oneline <이전 sha>..HEAD`와 `git diff --name-only <이전 sha> HEAD`로 그 뒤에 들어온 커밋과 파일을 봅니다. 그 변경이 닿은 변경 시나리오(새로 생긴 것, 기대가 달라진 것)에 🆕를 붙입니다. Visualization 밖의 파일도 이 절의 목록에 적습니다.
- 이전 sha가 없거나 조상이 아니면(rebase, force-push) 무엇이 새로 바뀌었는지 가려낼 수 없습니다. 그 절에 브랜치가 다시 쓰였다고만 적고 🆕는 붙이지 않습니다.

변경 시나리오 외에 기존 화면이 깨지지 않았는지 보는 기본 시나리오도 모두 실행합니다.

| 번호 | 이름 | 확인할 것 |
|---|---|---|
| 01 | `session-list` | `#/`에 합성 Session 2개가 시작 시각순으로 보이고, cwd, Turn 수, Subagent 수, Token이 보입니다. |
| 02 | `session-list-filter` | cwd에 `/work/blog`를 넣고 Apply하면 `ses_e2e_other`만 남습니다. |
| 03 | `session-graph` | `ses_e2e_main`의 Session Graph에 Turn 3개와 Token 열이 보이고, Turn 하나를 펼치면 LLM Call과 Tool Call Node가 보입니다. 실패한 `bash` Tool Call에는 FAILED가 보입니다. |
| 04 | `subagent-lane` | `ses_e2e_child`의 Show lane을 누르면 Subagent의 Lane이 보입니다. |
| 05 | `tooltip` | Node에 마우스를 올리면 Tooltip이 보입니다. |
| 06 | `detail-tool-call` | Tool Call Node를 누르면 Detail Panel에 인자와 결과가 보입니다. |
| 07 | `detail-llm-call` | LLM Call Node를 누르고 Load full input을 누르면 input이 보입니다. |

변경 시나리오는 `11`부터 번호를 붙입니다(`11-<짧은-이름>`). 변경이 기본 시나리오의 화면을 바꾸면, 그 기본 시나리오의 기대도 변경에 맞게 고쳐 적습니다.

### 2. 실행하고 찍기

1. `bun scripts/e2e/serve.ts start`로 띄웁니다.
2. `browser_navigate`로 `loginUrl`에 갑니다. 쿠키를 받고 `/`로 이동합니다. 그 뒤로는 `http://127.0.0.1:<포트>/#/...`로 다닙니다(Session Graph는 `#/session/opencode/ses_e2e_main`).
3. 시나리오마다:
   - `browser_snapshot`으로 요소의 `ref`를 찾고 `browser_click`, `browser_hover`, `browser_type` 등으로 조작합니다. `ref`는 화면이 바뀌면 달라지므로 조작 전에 다시 snapshot을 찍습니다.
   - 기대한 것이 보이는지 snapshot의 내용으로 확인합니다. 화면이 그려질 때까지 기다려야 하면 `browser_wait_for`를 씁니다.
   - `browser_take_screenshot`으로 찍습니다. `filename`은 `.playwright-mcp/e2e/<짧은 sha>/NN-<이름>.png`입니다. 페이지 전체가 필요하면 `fullPage: true`, 특정 영역만 필요하면 `element`와 `ref`를 줍니다.
   - 통과(✅), 실패(❌), 확인하지 못함(⚠️)과 그 이유를 적어 둡니다.
4. 모든 시나리오가 끝나면 `browser_console_messages`(level `error`)와 `browser_network_requests`를 확인합니다. `/favicon.ico`의 404는 알려진 것이므로 무시합니다. 그 밖의 오류와 `/api/`의 4xx, 5xx 응답은 Review에 적습니다.
5. `browser_close`로 브라우저를 닫고 `bun scripts/e2e/serve.ts stop <directory>`로 agentoscope를 멈춥니다.

찍은 스크린샷은 올리기 전에 `Read`로 열어 봅니다. 화면이 비었거나, 기대와 다르거나, 지켜야 할 것을 어기는 값이 보이면 다시 찍거나 올리지 않습니다.

### 3. 실패했을 때

- 이번 변경 때문에 실패했으면 고치고, 커밋하고, push한 뒤 이 Skill을 처음부터 다시 실행합니다. 고칠 수 없거나 고칠지 판단이 필요하면 실패한 그대로 올리고 사용자에게 알립니다.
- 이번 변경과 상관없이 원래 있던 문제이면 고치지 않습니다. Review의 "Pre-existing issues"에 적고 사용자에게 알립니다.
- 환경 문제(빌드 실패, 브라우저를 띄우지 못함, MCP 서버 없음)로 확인하지 못했으면 Review를 올리지 않고 사용자에게 원인을 알립니다.

### 4. 스크린샷 올리기

```bash
.agents/skills/visualization-e2e/scripts/publish-screenshots.sh <PR 번호> .playwright-mcp/e2e/<짧은 sha>
```

스크린샷을 orphan 브랜치 `e2e-screenshots`의 `pr-<PR 번호>/<짧은 sha>/`에 커밋해 push하고, 파일마다 `https://raw.githubusercontent.com/<owner>/<repo>/e2e-screenshots/pr-<n>/<sha>/<파일>` URL을 출력합니다. 지금 브랜치와 작업 트리는 바꾸지 않습니다. 같은 sha로 다시 실행하면 그 폴더의 스크린샷을 바꿉니다.

- `e2e-screenshots` 브랜치를 지우면 이전 Review의 이미지가 모두 깨집니다. 정리할 때는 오래된 `pr-<n>/` 폴더만 지웁니다.
- 올린 뒤에는 `.playwright-mcp/e2e/<짧은 sha>/`를 지웁니다.

### 5. PR Review 남기기

아래 형식으로 본문을 만들어 Comment Review로 남깁니다. 자기 PR에는 Approve나 Request changes를 할 수 없으므로 항상 `--comment`를 씁니다.

```bash
gh pr review <PR 번호> --comment --body-file <본문 파일>
```

본문은 PR 본문처럼 영어로 씁니다.

````markdown
<!-- visualization-e2e sha=<전체 sha> -->
## Visualization E2E — `<짧은 sha>`

Ran the built app against synthetic OpenCode data (`scripts/e2e/seed-opencode-db.ts`) in headless Chromium (1440x900) via Playwright MCP.

**Changed files in this PR:** `packages/visualization/src/web/session-graph.tsx`, …

### Since the previous review (`<이전 짧은 sha>`)

- Commits: `<짧은 sha>` <제목>, …
- Changed files: `<파일>`, …
- Scenarios marked 🆕 are new or changed since then.

<!-- 이전 sha가 HEAD의 조상이 아니면 위 목록 대신:
The branch was rewritten since `<이전 짧은 sha>` (rebase or force-push), so changes since the previous review cannot be told apart. Read this review as a whole.
첫 Review이면 이 절을 뺍니다. -->

### Scenarios for this PR

| # | Scenario | Result |
|---|---|---|
| 11 🆕 | <어디서 무엇을 하면 무엇이 보여야 하는지> | ✅ |
| 12 | <…> | ✅ |

<details open><summary>11 — <이름></summary>

![11-<이름>](<URL>)

</details>

### Regression

| # | Scenario | Result |
|---|---|---|
| 01 | Session list | ✅ |
| … | … | … |

<details><summary>Screenshots</summary>

**01 — Session list**

![01-session-list](<URL>)

…

</details>

### Console and network

- No errors other than the known `/favicon.ico` 404.

### Pre-existing issues

- <원래 있던 문제. 없으면 이 절을 뺍니다.>
````

- 변경 시나리오의 스크린샷은 펼쳐 두고(`<details open>`), 기본 시나리오의 스크린샷은 접어 둡니다.
- 실패하거나 확인하지 못한 시나리오는 결과 칸에 이유를 짧게 적습니다.
- 표식(`<!-- visualization-e2e sha=... -->`)은 반드시 본문의 첫 줄에 둡니다. `e2e-reviews.sh`가 이 줄로 이 Skill의 Review를 찾습니다.

### 6. 이전 Review 접기

새 Review가 올라간 것을 확인한 뒤에 실행합니다. 새 Review를 올리지 못했으면 이전 Review를 접지 않습니다.

```bash
.agents/skills/visualization-e2e/scripts/e2e-reviews.sh supersede <PR 번호>
```

가장 최근 Review를 뺀 나머지 중 아직 접히지 않은 것마다, 본문의 표식 바로 아래에 `> **Superseded by [<짧은 sha>](<새 Review URL>).** This review is outdated.`를 넣고 OUTDATED로 접습니다. 접은 Review의 URL을 출력합니다. 같은 sha로 다시 올렸어도 이전 Review는 접힙니다.

### 7. 사용자에게 알리기

Review의 URL(`gh api repos/{owner}/{repo}/pulls/<PR 번호>/reviews --jq '.[-1].html_url'`), 시나리오별 결과, 실패한 것과 원래 있던 문제, 접은 이전 Review의 수를 짧게 알립니다.
