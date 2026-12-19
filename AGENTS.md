# AGENTS.md

## Project
AI 코딩 에이전트(Claude Code, Codex, OpenCode 등)의 작업을 수집, 저장, 시각화하는 모니터링 애플리케이션입니다.

## Rules

| 규칙 | 읽고 적용할 때 |
|---|---|
| [Git Workflow](.agents/rules/git-workflow.md) | 모든 작업을 시작하기 전 |

## Agent Harness

- 공통 규칙은 `.agents/rules/`에서 수정하고 위 표에 적용 조건을 적습니다. 경로별 규칙은 Claude Code가 같은 조건으로 읽도록 파일의 `paths`에도 패턴을 적습니다.
- 공통 Skill과 부속 파일은 `.agents/skills/`에서 수정합니다. Skill 안에서 저장소 경로를 쓸 때도 원본을 가리킵니다.
- 루트 `CLAUDE.md`는 `@AGENTS.md`로 공통 지침을 읽습니다. 하위 디렉터리에서는 `AGENTS.md`를 수정합니다.
- 변경 후 `bun run sync:harness`로 규칙과 하위 지침을 복사하고 Skill 링크를 만듭니다. 원본을 삭제하거나 이름을 바꾸면 이전 복사본과 링크도 삭제합니다. `bun run check:harness`로 확인한 뒤 함께 커밋합니다.
- Playwright MCP 설정은 `.mcp.json`과 `.codex/config.toml`에서 동일하게 유지합니다.

## Intent
프로젝트의 목적과 기대 결과는 `intent/`에서 관리합니다. 기능의 범위나 우선순위를 판단해야 할 때 먼저 읽으세요.

| 문서 | 요약 |
|---|---|
| [INTENT-1.0.md](intent/INTENT-1.0.md) | 사람이 실패라고 판단한 에이전트 작업을 사후에 역추적해, 각 LLM Call의 모든 input과 output을 보고 잘못된 판단 지점과 토큰 낭비를 찾아 워크플로우와 하네스를 개선하게 합니다. |

## Documentation
설계 문서는 `docs/`에 있으며, 구현에 의존하지 않는 `docs/001.model/`과 구체적인 구현 방안을 다루는 `docs/002.implementation/`, 외부 도구와 기술의 동작을 정리한 참고자료 `docs/003.reference/`로 나뉩니다. 세 디렉터리의 구분은 [docs/AGENTS.md](docs/AGENTS.md)를 참고하세요. 작업을 시작하기 전에 아래 표에서 작업과 관련된 문서를 찾아 읽으세요. 모든 문서를 미리 읽을 필요는 없습니다.

| 문서 | 내용 | 이럴 때 읽기 |
|---|---|---|
| [System Architecture](docs/001.model/001.SYSTEM_ARCHITECTURE.md) | 시스템 구성(Client Adapter Daemon, Main Server), 데이터 흐름, 전달 보장, 원칙(Observe-only, Fail-open, Masking) | 프로세스 간 역할 분담이나 데이터 흐름을 확인할 때 |
| [Glossary](docs/001.model/002.GLOSSARY.md) | 도메인 용어(Session, Main Agent, Subagent, Turn, Loop, LLM Call, Tool Call 등), Session ID와 Agent ID, Session 제목 같은 식별자, 시스템 구성, 수집, 전송, 데이터(원본 데이터, 파생 데이터, 수신 기록), Visualization(Session Graph, Node, Edge, Lane, Detail Panel, Input Delta, Signal) 관련 용어의 정의 | 도메인 모델이나 Session Log Event를 설계할 때, 문서나 코드에서 용어의 의미를 확인할 때 |
| [Domain Model Overview](docs/001.model/003.domain_model/001.OVERVIEW.md) | 도메인 모델의 전체 구성(Session Log Event와 Activity Model의 구분, 모델 간 관계를 나타낸 Mermaid 그림), Activity Model의 id와 계산 값 규칙 | 도메인 모델의 전체 구조를 파악할 때, Session Log Event와 Activity Model의 관계를 확인할 때 |
| [Session Log Event](docs/001.model/003.domain_model/002.SESSION_LOG_EVENT.md) | Session Log Event의 공통 필드와 종류별(`user_message`, `assistant_message`, `tool_result`, `turn_interrupted`, `compaction`, `compaction_summary`) 필드 | Session Log Event를 만들거나 바꿀 때, Plugin의 변환 규칙을 정할 때 |
| [Token Usage](docs/001.model/003.domain_model/003.TOKEN_USAGE.md) | Token Usage의 필드 | 토큰 사용량을 기록하거나 합산할 때 |
| [Session](docs/001.model/003.domain_model/004.SESSION.md) | Activity Model Session의 필드 | Core의 Session을 구성하거나 저장 구조를 설계할 때 |
| [Agent](docs/001.model/003.domain_model/005.AGENT.md) | Activity Model Agent(Main Agent, Subagent)의 필드와 구성 규칙 | Core의 Agent를 구성하거나 부모 Agent와의 관계를 다룰 때 |
| [Turn](docs/001.model/003.domain_model/006.TURN.md) | Activity Model Turn의 필드, 구성 규칙(Agent 안 Turn의 순서 포함), `status` 판단 기준 | Core의 Turn을 구성하거나 Turn의 끝과 `status`를 판단할 때 |
| [Loop](docs/001.model/003.domain_model/007.LOOP.md) | Activity Model Loop의 필드 | Core의 Loop를 구성할 때 |
| [LLM Call](docs/001.model/003.domain_model/008.LLM_CALL.md) | Activity Model LLM Call의 필드와 `input` 구성 규칙 | Core의 LLM Call을 구성하거나 `input`의 범위를 다룰 때 |
| [Tool Call](docs/001.model/003.domain_model/009.TOOL_CALL.md) | Activity Model Tool Call의 필드와 Subagent 연결 | Core의 Tool Call을 구성하거나 Subagent를 띄운 Tool Call을 다룰 때 |
| [Compaction](docs/001.model/003.domain_model/010.COMPACTION.md) | Activity Model Compaction의 필드 | Core의 Compaction을 구성할 때 |
| [Agent Logging Protocol](docs/001.model/004.AGENT_LOGGING_PROTOCOL.md) | Transport Unit, Ack의 형식, 버전 규칙, Transport가 지켜야 하는 규칙 | Daemon과 Main Server 사이의 통신을 설계하거나 구현할 때 |
| [Plugin Specification](docs/001.model/005.PLUGIN_SPEC.md) | Plugin이 정의하는 Trigger, 수집 방식과 지켜야 하는 규칙, Session ID와 Agent ID 규칙, Turn 단위, 레코드 하나마다 넘기는 Transport Unit의 규칙, 에이전트 id, event id 규칙, 에이전트별 문서에 적을 내용 | 새 에이전트를 지원하거나 Plugin을 구현할 때, 에이전트별 Plugin 문서를 쓸 때 |
| [Client Adapter Daemon](docs/001.model/006.CLIENT_ADAPTER_DAEMON.md) | Daemon의 구성 요소, Transport Unit 전송, Ack 처리, 설정 | Daemon을 구현하거나 바꿀 때 |
| [Application Architecture](docs/001.model/007.APPLICATION_ARCHITECTURE.md) | Main Server의 모듈 구성(Core, Input Adapter, Persistence, Visualization)과 모듈 간 의존 관계 | Main Server의 모듈을 추가하거나 바꿀 때, 모듈 간 의존 관계를 확인할 때 |
| [Data Architecture](docs/001.model/008.DATA_ARCHITECTURE.md) | 데이터가 있는 곳과 소유자, Main Server가 저장하는 Entity(원본 데이터: Session, Agent, Session Log Event, 수신 기록 / 파생 데이터: Turn, LLM Call, Tool Call, Compaction)의 목록과 필드, 관계, 원자적 쓰기, 질의, Session 단위 삭제, 형식 변경 처리 | Persistence나 Ingest API, Query API를 설계하거나 구현할 때, 무엇을 저장하고 무엇을 계산할지 정할 때 |
| [Visualization](docs/001.model/009.VISUALIZATION.md) | Visualization의 사용자 이야기와 그 검토 결과, 화면 구성(Session 목록, Session Graph의 Node, Edge, Lane, Token 열, Tooltip, Detail Panel), Edge Case, 화면에 필요한 데이터의 검증, 빠진 데이터와 정해야 하는 규칙, 더해야 하는 질의 | Visualization의 화면을 설계하거나 바꿀 때, 화면에 필요한 데이터나 Query API를 정할 때 |
| [Tech Stack](docs/002.implementation/001.TECH_STACK.md) | 구현 언어(모두 TypeScript), 런타임(Bun), 프레임워크(Hono), Daemon과 Main Server를 한 프로세스로 구동하는 실행 구성, 저장소(SQLite), 코드 저장소와 빌드(Bun workspaces, 패키지 구성과 의존 관계), 라이브러리(Valibot, `bun:sqlite`), Visualization(Preact), 품질 도구(`bun test`, Biome, `tsc`), 지원 플랫폼과 배포, 그 이유 | 코드를 작성하기 전에 구현 언어와 런타임, 라이브러리, 도구, 실행 구성을 확인할 때 |
| [Message Convention](docs/002.implementation/002.MESSAGE_CONVENTION.md) | Agent Logging Protocol 메시지 규약(UTF-8 JSON, 시각 형식)과 Transport Unit, Ack 예시 | 메시지를 직렬화하거나 해석할 때 |
| [Transport](docs/002.implementation/003.TRANSPORT.md) | Transport(프로세스 내 호출, 표준입출력, Unix Socket, REST API, Streamable HTTP, WebSocket)별 바인딩 | Transport를 고르거나 구현할 때, Daemon의 Transport Client나 Main Server의 Input Adapter를 구현할 때 |
| [Plugin Guide](docs/002.implementation/004.PLUGIN_GUIDE.md) | Plugin을 Daemon과 따로 빌드하고 Daemon이 시작할 때 불러와 Plugin Collection에 등록하는 방식(패키지 구성, 빌드한 Plugin, 불러오기, 등록, 고르기 절차, Plugin 추가하기), Plugin의 상태 저장, Session Log를 파일로 수집하는 경우의 지침, Plugin 구현에 관한 결정되지 않은 사항 | Plugin 코드를 작성하거나 Daemon에 추가할 때 |
| [Plugin Interface](docs/002.implementation/005.PLUGIN_INTERFACE.md) | Plugin이 구현하는 TypeScript 인터페이스(`PluginModule`, `PluginRegistry`, `Plugin`, `PluginContext`, `PluginTransportUnit`), Plugin API 버전, 시작과 종료, Transport Unit 넘기기와 로그, Plugin의 상태 디렉터리, Session Log Event 타입, Daemon과 Main Server가 함께 쓰는 Transport Unit과 Ack 타입 | Plugin이나 Daemon 코드에서 둘 사이의 인터페이스를 구현하거나 바꿀 때 |
| [Claude Code Plugin](docs/002.implementation/006.plugin/001.claude_code/001.OVERVIEW.md) | Claude Code Plugin 구현 방안. Main Agent와 Subagent의 Session ID, Agent ID, 부모 Agent ID를 Session Log에서 알아내는 방법, Session 제목(`ai-title` 레코드) | Claude Code Plugin을 구현하거나 바꿀 때 |
| [Codex Plugin](docs/002.implementation/006.plugin/002.codex/001.OVERVIEW.md) | Codex Plugin 구현 방안. thread_id로 Session ID, Agent ID, 부모 Agent ID를 알아내는 방법 | Codex Plugin을 구현하거나 바꿀 때 |
| [OpenCode v1 Plugin](docs/002.implementation/006.plugin/003.opencode/001.OVERVIEW.md) | OpenCode v1 Plugin 구현 방안. 대상 버전(1.19.x), session id와 `parentID`로 Session ID, Agent ID, 부모 Agent ID를 알아내는 방법, Session 제목(`session.title`), Trigger(WAL 변경 감시), `event` 테이블 수집 방식과 상태 파일, `event` 행을 Session Log Event로 바꾸는 변환(Turn, step 단위 LLM Call, 오류와 중단, compaction), input 기록 범위 | OpenCode Plugin을 구현하거나 바꿀 때 |
| [OpenCode v1 Plugin 설정](docs/002.implementation/006.plugin/003.opencode/002.CONFIGURATION.md) | agentoscope가 OpenCode v1 Plugin에 쓰는 설정: OpenCode의 환경 변수와 설정을 읽지 않는 원칙, 수집할 DB 경로를 받는 환경 변수(`AGENTOSCOPE_OPENCODE_DB`) | OpenCode Plugin의 설정을 추가하거나 바꿀 때, 수집할 DB 위치를 지정할 때 |
| [Client Adapter Daemon 구현](docs/002.implementation/007.CLIENT_ADAPTER_DAEMON.md) | Daemon의 실행 방식, 상주 방식, 배포, 설정 파일의 위치와 `[daemon]` 설정 항목(상태 디렉터리, Plugin 디렉터리, 사용할 Plugin, Ack 타임아웃, 재시도), 시작과 종료 순서, 잠금 파일, 로그 파일 | Daemon 코드를 작성, 빌드, 배포할 때 |
| [Data Storage](docs/002.implementation/008.DATA_STORAGE.md) | Main Server 데이터의 SQLite 설정과 라이브러리(`bun:sqlite`), 설정 항목과 기본값, Transport Unit 트랜잭션과 Turn을 다시 만드는 규칙, LLM Call input 질의, Turn의 Node 메타데이터 질의, 스키마 버전과 파생 데이터 재구성, Session 삭제 | Persistence를 구현할 때, 저장소 설정이나 쓰기, 읽기 절차를 바꿀 때 |
| [Table Definition](docs/002.implementation/009.TABLE_DEFINITION.md) | Main Server SQLite 테이블 정의서: 테이블 목록, 관계와 외래 키, 테이블별 열(타입, NULL, 키, Entity 필드 대응), 제약 조건, 인덱스, DDL | 테이블을 만들거나 바꿀 때, 질의를 작성할 때 |
| [Query API](docs/002.implementation/010.QUERY_API.md) | Query API의 구현 방안: 프로세스 내 호출 방식, 메서드 목록, 시작 시각순 Session 목록, Turn 단위로 불러오는 Node 메타데이터(`getTurnNodes`)의 타입과 구성 규칙, 프롬프트와 Tool Call 인자의 앞부분을 원문에서 읽는 방식 | Query API를 구현하거나 바꿀 때, Visualization이 데이터를 불러오는 방법을 확인할 때 |
| [Visualization 구현](docs/002.implementation/011.VISUALIZATION.md) | Visualization의 구현 방안: Main Server가 웹 서버로 SPA와 Hono 라우트를 제공하는 구성, 처음 구현하는 범위, 라우트와 Query API의 대응, 접속(바인딩, 포트, 접근 토큰, 접속 정보 파일과 `agentoscope url`), 큰 데이터 조회(NDJSON 스트리밍), 테마(라이트와 다크 모드, 운영체제 설정 따르기, 토글) | Visualization을 구현하거나 라우트, 접속 방식, 큰 본문 조회, 테마와 색을 바꿀 때 |
| [OpenCode v1 WAL과 SHM](docs/003.reference/001.OPENCODE_WAL_AND_SHM.md) | OpenCode v1 SQLite DB 옆의 `-wal`, `-shm` 파일: OpenCode의 SQLite 설정(WAL, `synchronous` 등), WAL의 쓰기, 읽기, checkpoint, 생성과 삭제, wal-index(SHM)의 내용과 성질, 다른 프로세스에서 읽을 때의 동작 | OpenCode Plugin의 Trigger나 DB 읽기 방식을 바꾸거나, `-wal`, `-shm` 파일의 동작을 확인할 때 |
| [OpenCode v1 데이터 아키텍처](docs/003.reference/002.OPENCODE_DATA_ARCHITECTURE.md) | OpenCode 1.19.5 SQLite DB의 ERD: 테이블 분류(이벤트 로그, Session Log v1/v2, Project, 계정 등), 외래 키와 값으로만 이어지는 관계, 식별자 형식, 테이블별 열, `event`, `message`, `part`의 JSON 내용 | OpenCode DB에서 무엇을 어디서 읽을지 정하거나, OpenCode 테이블 사이의 관계를 확인할 때 |
| [OpenCode v1 Session Log](docs/003.reference/003.OPENCODE_SESSION_LOG.md) | OpenCode 1.19.5 Session Log의 구성: session, message, part, step, 이벤트의 개념, 개념과 테이블의 대응, 이벤트를 테이블에 반영하는 방식, 사용자 입력, 에이전트 루프, tool 실행, 중단, Subagent, compaction, 되돌리기의 기록 순서, 실제 DB의 행과 이벤트 예시, DB에 기록되지 않는 정보(system prompt, 스트리밍 중의 내용 등) | OpenCode의 message, part, event가 무엇이고 어떤 순서로 기록되는지 확인할 때, OpenCode의 기록을 해석하거나 변환하는 규칙을 정할 때 |

아키텍처 문서와 명세 문서(모듈별 API 명세, Domain Model, Agent Logging Protocol 등)는 모두 이 표에 행으로 추가합니다.

`docs/`의 문서를 추가, 삭제, 수정할 때는 [docs/AGENTS.md](docs/AGENTS.md)의 작성 규칙과 넘버링 규칙을 따릅니다.
