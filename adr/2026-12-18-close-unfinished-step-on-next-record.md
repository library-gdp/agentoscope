---
status: proposed
date: 2026-12-18
decision-makers: pgd
---

# Close an unfinished step on the next record as an assistant_message without turn_interrupted

## Context and Problem Statement

OpenCode 프로세스가 강제로 종료되면 `step-finish`도 오류 기록도 없이 step이 남고, 그 step의 `text`, `reasoning`, `tool` part는 DB에 있습니다. 지금 변환은 이 step을 넘기지 않아 본문이 사라집니다. 합성 DB 대사에서 누락 6건이 이 step 하나에서 나왔습니다(본문, Tool Call, Tool Call 본문, LLM Call input 본문, 중단·오류 Turn). 끝 표시가 없으므로 언제 닫을지, 그리고 Turn의 `status`를 무엇으로 볼지 정해야 합니다. `docs/001.model/003.domain_model/006.TURN.md`는 끝 표시 없이 끝난 Turn을 `errored`(다음 Turn이 시작된 경우)나 `in_progress`(Session이 그 Turn에서 끝난 경우)로 정하고 있습니다.

## Decision Drivers

- 본문 손실이 없어야 합니다(DoD 2).
- OpenCode가 기록하지 않은 것을 만들지 않습니다. 특히 사용자가 중단했다는 기록(`turn_interrupted`)은 OpenCode가 기록한 중단에서만 만듭니다(`docs/001.model/003.domain_model/002.SESSION_LOG_EVENT.md`의 `turn_interrupted` 정의).
- Turn의 `status` 판단 기준(`006.TURN.md`)과 맞아야 합니다.
- 수집은 결정적이어야 하고, 시계를 읽지 않습니다.

## Considered Options

- 열린 step을 닫는 행에서 `assistant_message` 하나로 넘긴다. 끝 표시가 없으므로 `stop_reason`과 `error`는 넣지 않는다. `unfinished: true`를 넣는다([ADR](2026-12-18-mark-unfinished-step-as-not-final.md)). `usage`는 `reason`이 `error`인 `step-finish`의 토큰이 있었을 때만 넣는다([ADR](2026-12-18-keep-usage-of-error-step-and-count-token-usage.md)).
- 열린 step을 `error`가 있는 `assistant_message`로 넘긴다. 오류 이름은 만들어 넣어야 한다.
- 열린 step을 `turn_interrupted`와 함께 넘긴다.
- 열린 step을 넘기지 않는다(지금 동작).

## Decision Outcome

Chosen option: "열린 step을 닫는 행에서 `assistant_message` 하나로 넘긴다", because 본문을 잃지 않으면서 OpenCode가 기록하지 않은 오류나 중단을 만들지 않기 때문입니다. `error`를 만들면 OpenCode가 낸 것이 아닌 오류 이름이 들어가고, `turn_interrupted`는 사용자 중단의 기록이라 거짓이 됩니다.

결정의 세부는 다음과 같습니다.

- 닫는 행은 다음 assistant message의 첫 기록(`message.updated.1`)이나 Turn을 시작하는 user message의 글 part입니다. 그 행이 만드는 Session Log Event보다 먼저, 이전 Turn의 Transport Unit으로 넘깁니다.
- 열린 step의 `assistant_message`에는 글이 있는 `text`와 `reasoning`, 그리고 모든 `tool`(대기, 실행 중 포함)의 `tool_use`를 넣고, 끝난 `tool`의 `tool_result`를 뒤에 붙입니다. `stop_reason`과 `error`는 넣지 않습니다.
- event id는 열린 step의 `step-start` 행 `id`입니다. 그 행은 다른 Session Log Event를 만들지 않으므로 id가 겹치지 않으며, 대사는 그 step의 키로 그대로 씁니다.
- 닫을 행이 없는 마지막 step은 넘기지 않습니다. Session이 아직 진행 중일 수 있기 때문입니다.
- `status`는 Core의 기존 규칙을 그대로 씁니다. 새 Turn이 시작되면 `errored`, Session이 그 Turn에서 끝났으면 `in_progress`입니다.

## Consequences

- Good, because 본문, Tool Call, LLM Call input 축의 강제 종료 누락이 0이 됩니다. 합성 DB와 실 DB 사본의 대사가 0/0입니다.
- Good, because 거짓 `error`나 `turn_interrupted`를 만들지 않습니다.
- Bad, because 글만 있는 열린 step은 `tool_use`가 없어 Core가 최종 응답으로 보고 Turn을 `completed`로 정했습니다. 이 결과는 [2026-12-18 mark-unfinished-step-as-not-final](2026-12-18-mark-unfinished-step-as-not-final.md)에서 `unfinished` 표시로 고쳤습니다.
- Bad, because 한 레코드가 두 Transport Unit을 만듭니다. Plugin의 Transport Unit 규칙(레코드마다 하나)과 맞지 않는 예외입니다. 두 unit은 각자 Turn 위치를 가지므로 Core 규칙은 바뀌지 않습니다.
- Bad, because 강제 종료 뒤 OpenCode가 같은 step을 나중에 완료하면 같은 호출이 두 번 넘어갈 수 있습니다. 실 DB에서 그런 기록은 확인하지 못했습니다.

## Implementation Plan

- **Affected paths**:
  - `packages/plugin-opencode/src/convert.ts`: `flushOpenStep`, `withBefore`, `step.id`, `Conversion.before`
  - `packages/plugin-opencode/src/collector.ts`: `before` unit을 먼저 넘김
  - `scripts/reconcile-opencode.ts`: 뒤에 message가 있는 열린 step을 `step-start` 키의 LLM Call로 기대. 끝 표시 없는 message는 `terminal` 축에서 빼기
  - `packages/plugin-opencode/test/scenario.ts`: `msg_d1`이 강제 종료 형태를 담음(변경 없음)
  - `docs/002.implementation/006.plugin/003.opencode/001.OVERVIEW.md`: 강제 종료 절
- **Dependencies**: 없음
- **Migration steps**: 저장된 상태에 `step.id`가 없으면 `<row id>:flush`를 event id로 씁니다. 이 경우 대사의 키가 맞지 않을 수 있으나, 새 수집부터는 `step-start` id를 씁니다.

### Verification

- [x] 합성 DB의 `msg_d1`(강제 종료)의 본문, Tool Call, LLM Call input 축 누락이 0이다.
- [x] `packages/app/test/reconcile-opencode.test.ts`의 `KNOWN_GAPS`가 비어 있고, 축의 `missing`이 0이다.
- [x] 끝 표시가 있는 Turn(`msg_e1`, `msg_b1`)의 대사는 바뀌지 않는다.
- [x] 열린 step을 넘기는 코드를 끄면 대사 테스트가 실패한다(negative control).
- [x] Core가 `stop_reason` 없는 글 only 응답을 `completed`로 보는 문제는 후속 ADR에서 해결했습니다.
