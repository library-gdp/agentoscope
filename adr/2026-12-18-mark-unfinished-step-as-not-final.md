---
status: proposed
date: 2026-12-18
decision-makers: pgd
---

# Mark a step closed without an end marker as unfinished so it is not a final response

## Context and Problem Statement

[ADR 2026-12-18 close-unfinished-step-on-next-record](2026-12-18-close-unfinished-step-on-next-record.md)는 OpenCode 프로세스가 강제로 종료되어 끝 표시(`step-finish`, 오류 기록) 없이 남은 step을 `assistant_message` 하나로 넘기기로 했습니다. 본문 손실은 해소되었지만, 글만 있는 그 `assistant_message`는 `error`도 `tool_use`도 없어서 Core가 최종 응답으로 보고 Turn을 `completed`로 정합니다. 응답이 스트리밍 도중에 끊긴 Turn이 정상 완료한 Turn과 구별되지 않습니다. 대사가 이를 재지 못해 누락 0을 보고했습니다.

`docs/001.model/003.domain_model/006.TURN.md`는 최종 응답도 중단도 없이 다음 Turn이 시작된 Turn을 `errored`로, Session이 그 Turn에서 끝난 Turn을 `in_progress`로 정합니다. 그러므로 끝 표시 없이 끊긴 Turn은 `completed`가 아니어야 합니다.

## Decision Drivers

- 끝 표시 없이 끊긴 응답은 Turn을 `completed`로 만들면 안 됩니다(INTENT-1.0: 사람이 실패라고 판단한 작업을 역추적하려면 실패가 데이터에 남아야 합니다).
- `turn_interrupted`는 에이전트가 사용자 중단을 기록했을 때만 씁니다(`002.SESSION_LOG_EVENT.md`).
- `stop_reason`이 없는 것은 "에이전트가 기록하지 않음"의 뜻이므로, 그것만으로 "끝나지 않음"을 뜻하게 하면 다른 Plugin(Claude Code 등)의 기록 방식에 영향을 줍니다.
- Core의 기존 final 판정(`stop_reason` 없는 최종 응답은 `completed`)을 바꾸면 기존 테스트의 전제가 바뀝니다.

## Considered Options

- Core가 `stop_reason`이 없는 `assistant_message`를 최종 응답으로 보지 않는다.
- Plugin이 끊긴 step을 `error`가 있는 `assistant_message`로 넘긴다.
- `assistant_message`에 `unfinished: true`를 더한다. Plugin이 끝 표시 없이 닫은 응답임을 드러내고, Core는 그것을 최종 응답으로 보지 않는다.
- `turn_interrupted`를 만든다(지금 쓰지 않는 쪽).

## Decision Outcome

Chosen option: "`assistant_message`에 `unfinished: true`를 더한다", because 끝 표시가 없었다는 사실을 Plugin의 관찰로서 Session Log Event에 남기면서, 에이전트가 기록하지 않은 `stop_reason`과 오류를 만들지 않고, 다른 Plugin의 `stop_reason` 기록 방식과 무관하게 Core 규칙을 정할 수 있기 때문입니다. `error`는 OpenCode가 낸 것이 아니므로 거짓이고, `turn_interrupted`는 사용자 중단의 기록이므로 거짓입니다. Core의 `stop_reason` 규칙을 바꾸는 쪽은 다른 Plugin의 기록이 빠질 때 정상 Turn을 `in_progress`로 바꿀 위험이 있습니다.

결정의 세부는 다음과 같습니다.

- `unfinished`는 `assistant_message`의 선택 필드이며 `true`일 때만 넣습니다. 의미는 "Plugin이 에이전트의 끝 표시 없이 닫은 응답"입니다(`002.SESSION_LOG_EVENT.md`).
- Core의 `deriveTurn`은 `unfinished`가 있는 `assistant_message`를 `tool_use`가 없어도 최종 응답으로 보지 않습니다. 그 Turn의 `status`는 다음 Turn이 시작되면 `errored`(기존 규칙), 없으면 `in_progress`입니다. `completed`는 최종 응답이나 사용자 compaction 요약으로만 됩니다(`006.TURN.md`).
- `stop_reason` 규칙과 기존 `derive.test.ts`의 전제(`stop_reason` 없는 최종 응답은 `completed`)는 바꾸지 않습니다. 새 테스트 하나를 더해 `unfinished`가 있으면 `in_progress`임을 확인합니다.
- 대사는 Turn의 `status`를 직접 셉니다. 기대값은 OpenCode 원본에서 정합니다. 오류 기록(출력 토큰 한도 제외)이나 끝 표시 없는 message가 있는 Turn, 그리고 응답이 한 번도 없는 Turn은 "중단·오류·강제 종료 Turn" 축에서 `completed`가 아니어야 합니다. 나머지 Turn은 "정상 종료 Turn(completed)" 축에서 `completed`여야 합니다. 이전 반복의 축은 끝 표시가 있는 event가 있는지만 세어서, 이 구분을 잡지 못했습니다.

## Consequences

- Good, because 끝 표시 없이 끊긴 Turn이 `completed`로 보이지 않습니다. 합성 DB의 `msg_d2`(글만 남은 강제 종료 Turn)는 `errored`가 되고, `msg_d1`도 `errored`입니다.
- Good, because 대사가 Turn `status`를 직접 재므로, 이 규칙이 깨지면(예: `unfinished` 표시를 빼면) 축이 누락을 보고합니다. negative control로 확인했습니다.
- Good, because `stop_reason`의 의미(에이전트가 기록한 값)를 바꾸지 않습니다.
- Bad, because `assistant_message`에 필드가 하나 늘어 Session Log Event 버전 `1` 안에서 Plugin과 Main Server가 모두 이 필드를 알아야 합니다. 모르는 Main Server는 이 필드를 무시하고 `completed`로 저장하게 됩니다. 이 필드는 선택이므로 구버전 Main Server에서도 저장은 실패하지 않습니다.
- Bad, because 응답 없이 끊긴 Turn(프롬프트만 있음)도 이제 대사의 "중단·오류·강제 종료 Turn" 축에 듭니다. 진행 중인 Turn과 구별되지 않습니다. 실 DB의 그런 Turn 2건은 `in_progress`로 남습니다.

## Implementation Plan

- **Affected paths**:
  - `packages/plugin-api/src/session-log-event.ts`: `AssistantMessageEvent.unfinished`
  - `packages/plugin-opencode/src/convert.ts`: `flushOpenStep`가 `unfinished: true`를 넣음
  - `packages/core/src/derive.ts`: `unfinished`가 있으면 final로 보지 않음, `DERIVATION_VERSION` 2
  - `packages/core/test/derive.test.ts`: 새 테스트 하나
  - `packages/plugin-opencode/test/scenario.ts`: `msg_d2`(글만 남은 강제 종료 Turn)
  - `packages/plugin-opencode/test/collector.test.ts`: 강제 종료 시나리오의 batchSize 불변성
  - `scripts/reconcile-opencode.ts`: Turn `status` 축 두 개
  - `packages/app/test/reconcile-opencode.test.ts`: 직접 확인과 status negative control
  - `docs/001.model/003.domain_model/002.SESSION_LOG_EVENT.md`, `006.TURN.md`, `docs/002.implementation/006.plugin/003.opencode/001.OVERVIEW.md`
- **Dependencies**: [close-unfinished-step-on-next-record](2026-12-18-close-unfinished-step-on-next-record.md)
- **Migration steps**: Core의 구성 규칙이 바뀌므로 `DERIVATION_VERSION`을 `2`로 올려 기존 DB의 파생 데이터를 다시 만듭니다. 이 변경 전에 저장된 강제 종료 응답에는 `unfinished`가 없으므로, 다시 만들어도 그 Turn은 `completed`로 남습니다. 고치려면 그 Session을 다시 수집해야 합니다.

### Verification

- [x] 합성 DB에서 글만 남은 강제 종료 Turn의 `status`가 `completed`가 아닙니다(`SELECT`로 확인).
- [x] `unfinished` 표시를 빼면 "중단·오류·강제 종료 Turn" 축이 누락 1건을 보고합니다(negative control).
- [x] 실 DB 사본에서 대사가 0/0입니다.
- [x] batchSize 1, 2, 3, 7, 1000에서 같은 Transport Unit이 나옵니다.
