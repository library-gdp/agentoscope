---
status: proposed
date: 2026-12-18
decision-makers: pgd
---

# Defer a step that ends with reason error until its message error arrives

## Context and Problem Statement

오류로 끝난 LLM 호출은 OpenCode DB에 두 번 기록될 수 있습니다. 마지막 step의 `step-finish`(`reason`: `error`)와, 같은 assistant message의 `error`입니다. 지금 변환은 `step-finish`에서 `assistant_message`를 하나 넘기고, `error`가 기록되면 또 하나 넘깁니다. 그래서 LLM Call 하나가 Session Log Event 두 개로 나오고, 대사에서 LLM Call 초과 1건으로 잡혔습니다. 실 DB 표본에는 오류 message가 없어 어느 순서가 맞는지 확인하지 못했습니다. `docs/003.reference/003.OPENCODE_SESSION_LOG.md`는 assistant message당 step이 하나라고 적고 있습니다.

## Decision Drivers

- LLM 호출 하나는 `assistant_message` 하나입니다(`008.LLM_CALL.md`).
- 오류 기록(`error`)의 이름, 메시지, 코드를 잃지 않습니다.
- 확인하지 않은 OpenCode의 기록 순서를 만들어 내지 않습니다.

## Considered Options

- `step-finish`(`reason`: `error`)에서는 넘기지 않고 열어 둔다. `error`가 기록되면 그 step의 part와 오류를 `assistant_message` 하나로 넘긴다.
- `step-finish`에서 넘기고, `error`는 따로 넘긴다(지금 동작).
- `error`가 기록되면 이미 넘긴 `assistant_message`를 대신할 수 없으므로 `error`만 넘긴다.

## Decision Outcome

Chosen option: "`step-finish`(`reason`: `error`)에서는 넘기지 않고 열어 둔다", because LLM 호출 하나를 `assistant_message` 하나로 넘기면서 오류 기록을 잃지 않는 유일한 방법이기 때문입니다. `error`가 기록되면 열린 step을 `onAssistantError`가 닫으므로 기존 오류 변환을 그대로 씁니다.

- `reason`이 `error`인 `step-finish`는 `assistant_message`를 만들지 않습니다. step은 열린 채로 둡니다.
- 같은 message의 `error`가 기록되면 그 step의 part와 `error`를 `assistant_message` 하나로 넘깁니다. 이때 `stop_reason`은 넣지 않습니다(`error`가 있으면 `stop_reason`을 빼는 `008`의 규칙과 같습니다).
- `error`가 끝까지 기록되지 않으면 열린 step은 다음 message나 Turn이 시작될 때 [닫기 규칙](2026-12-18-close-unfinished-step-on-next-record.md)으로 `assistant_message`를 넘깁니다. 이 경우 `error`가 없으므로 LLM 호출은 한 번만 넘어갑니다.
- 대사는 이 규칙에 맞춰, 뒤에 message가 있고 오류 기록이 없는 `reason: error` step을 `step-start` 키의 LLM Call로 기대합니다.

## Consequences

- Good, because LLM Call 축의 초과가 0이 됩니다. 합성 DB의 `msg_e1`은 step 하나로 고쳤습니다.
- Good, because 오류 기록의 `error` 값이 `assistant_message`에 그대로 들어갑니다.
- Bad, because `reason`이 `error`인 step의 `step-finish` 토큰 사용량(`usage`)은 처음에는 오류 `assistant_message`에 넣지 않아 사라졌습니다. [2026-12-18 keep-usage-of-error-step-and-count-token-usage](2026-12-18-keep-usage-of-error-step-and-count-token-usage.md)에서 넣고 대사 축으로 세도록 고쳤습니다.
- Bad, because OpenCode가 실제로 두 기록을 모두 남기는 순서인지 실 DB로 확인하지 못했습니다. 실 DB 표본에는 오류 message가 0건입니다.

## Fixture decision

합성 DB의 `msg_e1`은 step을 두 개로 두었습니다. 실 DB는 assistant message마다 step-start와 step-finish가 정확히 하나씩(15/15)이고 `003.OPENCODE_SESSION_LOG.md`도 그렇게 적으므로, 합성 DB를 실 기록 형태에 맞춰 step 하나(`reason`: `error`)로 고쳤습니다. 축을 느슨하게 하지 않았습니다.

## Implementation Plan

- **Affected paths**:
  - `packages/plugin-opencode/src/convert.ts`: `onAssistantPart`의 `step-finish`가 `reason` `error`이면 넘기지 않음
  - `scripts/reconcile-opencode.ts`: `flushed` 조건에 `reason` `error`이고 오류 기록 없는 step 포함
  - `packages/plugin-opencode/test/scenario.ts`: `msg_e1`을 step 하나로
  - `docs/002.implementation/006.plugin/003.opencode/001.OVERVIEW.md`: 오류와 중단 절, 결정되지 않은 사항

### Verification

- [x] 합성 DB의 `msg_e1`이 LLM Call 하나로 대사된다(초과 0).
- [x] `error`의 `message`, `code`, `status_code`가 그대로 저장된다(기존 collector 테스트).
- [ ] 실 DB에서 오류 message의 기록 순서를 확인한다(표본 없음).
