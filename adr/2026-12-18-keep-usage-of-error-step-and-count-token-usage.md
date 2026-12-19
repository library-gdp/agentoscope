---
status: proposed
date: 2026-12-18
decision-makers: pgd
---

# Keep the usage of an error step and count Token Usage in the reconciliation

## Context and Problem Statement

[ADR 2026-12-18 defer-error-step-until-message-error](2026-12-18-defer-error-step-until-message-error.md)는 `reason`이 `error`인 `step-finish`를 넘기지 않고 열어 두었다가, 같은 message의 `error`가 기록되면 그 LLM 호출의 `assistant_message` 하나로 넘기기로 했습니다. 이때 `step-finish`의 `tokens`(Token Usage)를 넣지 않아서, 오류로 끝난 LLM 호출의 사용량이 사라졌습니다. 이전 방식은 중복(초과 1건)이었지만 사용량은 남았습니다. 대사에는 Token Usage를 재는 축이 없어서 이 손실을 어떤 축도 잡지 못했습니다. INTENT-1.0은 토큰 낭비를 찾는 것을 목적으로 하므로, 오류 호출의 사용량도 남아야 합니다.

## Decision Drivers

- 에이전트가 기록한 Token Usage는 빠지면 Main Server에서 다시 얻을 수 없습니다(`003.TOKEN_USAGE.md`: 에이전트가 기록한 항목은 그대로 둡니다).
- 중복(같은 호출을 두 번 넘기기)을 다시 만들지 않습니다.
- 대사는 Token Usage를 OpenCode 원본의 `tokens`에서 직접 세야 합니다. 축이 없으면 같은 손실이 다시 조용히 생깁니다.

## Considered Options

- 오류 `assistant_message`에 `reason`이 `error`인 `step-finish`의 `usage`를 넣는다. 열린 step에 usage를 남겨 두었다가 오류 기록이나 닫기 때 넣는다.
- `reason`이 `error`인 `step-finish`를 그대로 `assistant_message`로 넘기고, 오류 기록은 따로 넘긴다(중복 허용).
- usage를 버리고 대사에 축을 두지 않는다(지금 동작).

## Decision Outcome

Chosen option: "열린 step에 usage를 남겨 두었다가 오류 기록이나 닫기 때 넣는다", because 호출 하나를 `assistant_message` 하나로 넘기는 규칙을 지키면서 사용량을 잃지 않기 때문입니다. 두 번째 방법은 중복을 만들고, 세 번째는 손실을 방치합니다.

결정의 세부는 다음과 같습니다.

- 열린 step(`state.step`)에 `usage`를 둡니다. `reason`이 `error`인 `step-finish`가 오면 그 `tokens`를 Token Usage로 바꿔 넣습니다.
- 같은 message의 `error`가 기록되면 그 `assistant_message`의 `usage`로 넣습니다. 오류 뒤에 `step-finish`가 오는 순서는 실 DB에서 확인하지 못했으므로 `step-finish`가 먼저 온다고 가정합니다.
- 오류 기록이 오지 않고 step을 끝 표시 없이 닫을 때도 같은 `usage`를 넣습니다. 그 `assistant_message`에는 `unfinished`가 붙습니다([ADR](2026-12-18-mark-unfinished-step-as-not-final.md)).
- 대사에 "Token Usage" 축을 더합니다. 기대값은 step-finish마다 `tokens`에서 정한 Token Usage 필드입니다. 키는 LLM Call과 같은 규칙(`step-finish` part id, 오류는 `err:<id>`, 끝 표시 없이 닫힌 step은 `step-start` id)을 따릅니다. 실제 값은 `usage`가 있는 `assistant_message`와 `compaction_summary`에서 읽습니다.
- 같은 반복에서 조용한 포기 경로에 `warn`을 남깁니다. 포기한 step은 상태에 남기고 다음 message가 기록되면 버립니다. 포기는 이 결정과 별개의 운영 관찰 규칙입니다(`001.OVERVIEW.md`의 강제 종료 절).

## Consequences

- Good, because 오류로 끝난 LLM 호출의 사용량이 Session Log Event에 남습니다. 합성 DB의 `msg_e1`에서 `usage`가 확인됩니다.
- Good, because Token Usage 축이 이 손실을 다시 잡습니다. negative control에서 오류 `assistant_message`의 `usage`를 빼면 누락 1건을 보고합니다.
- Bad, because 오류 기록보다 `step-finish`가 늦게 오면 usage가 빠집니다. 실 DB에 오류 기록이 없어 순서를 확인하지 못했습니다. 이 경우 대사에서 누락으로 보입니다.
- Bad, because 축을 추가하면서 대사가 OpenCode의 `tokens` 해석 규칙을 한 번 더 가집니다. 이 규칙은 `003.TOKEN_USAGE.md`의 필드를 따르므로 두 곳이 같은 필드 이름을 씁니다.

## Implementation Plan

- **Affected paths**:
  - `packages/plugin-opencode/src/convert.ts`: `AgentState.step.usage`, `onPart`(reason `error`), `onAssistantError`, `flushOpenStep`
  - `packages/plugin-opencode/src/collector.ts`: `ConvertDeps.warn`
  - `packages/plugin-opencode/test/collector.test.ts`: "LLM call error step that keeps the usage of its finish" 시나리오
  - `scripts/reconcile-opencode.ts`: `tokenUsageOf`, "Token Usage" 축
  - `packages/app/test/reconcile-opencode.test.ts`: "Token Usage"를 핵심 축에 추가
  - `docs/001.model/003.domain_model/003.TOKEN_USAGE.md`, `docs/002.implementation/006.plugin/003.opencode/001.OVERVIEW.md`
- **Dependencies**: [defer-error-step-until-message-error](2026-12-18-defer-error-step-until-message-error.md), [mark-unfinished-step-as-not-final](2026-12-18-mark-unfinished-step-as-not-final.md)
- **Migration steps**: 없음. 이 변경 전에 수집한 오류 호출의 usage는 되살릴 수 없습니다. 다시 수집해야 합니다.

### Verification

- [x] 합성 DB의 `msg_e1` 오류 호출이 `usage`를 가지며, Token Usage 축의 누락이 0입니다.
- [x] `usage`를 넣는 줄을 빼면 Token Usage 축이 `err:msg_e1` 누락 1건을 보고합니다(negative control).
- [x] 실 DB 사본에서 Token Usage 축이 0/0입니다.
- [x] batchSize 1, 2, 3, 7, 1000에서 같은 Transport Unit이 나옵니다.
