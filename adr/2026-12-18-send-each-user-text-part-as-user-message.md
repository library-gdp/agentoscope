---
status: proposed
date: 2026-12-18
decision-makers: pgd
---

# Send each user text part of a Turn as its own user_message

## Context and Problem Statement

OpenCode는 사용자가 한 번 입력하면 그 입력을 user message 하나로 기록하고, 글이 있는 `text` part를 입력한 만큼 기록할 수 있습니다. 지금 변환은 Turn을 시작한 user message에서 처음 기록된 `text` part 하나만 `user_message`로 넘기고, 뒤에 기록된 `text` part는 버렸습니다. 합성 DB의 `text` part 두 개인 user message에서 두 번째 글이 agentoscope에 들어오지 않았습니다. 이는 "본문 손실 없음"을 어기며, 사용자가 실제로 친 글이 영영 사라집니다.

## Decision Drivers

- 사용자가 입력한 글은 한 글자도 잃지 않습니다(본문 손실 없음).
- Turn은 `user_message`가 시작하며, 한 Turn에 `user_message`가 여럿 있어도 Turn의 시작은 하나입니다.
- 자동 compaction 뒤 이어 가라는 글과 다시 기록한 마지막 사용자 입력은 Turn을 시작하지 않으므로 넘기지 않는다는 규칙을 바꾸지 않습니다.

## Considered Options

- 뒤에 기록된 `text` part마다 `user_message`를 같은 Turn에 하나씩 넣는다
- 같은 user message의 `text` part를 이어 붙여 `user_message` 하나로 넘긴다
- 두 번째 이후 `text` part는 버린다(지금 동작)

## Decision Outcome

Chosen option: "뒤에 기록된 `text` part마다 `user_message`를 같은 Turn에 하나씩 넣는다", because 글을 바꾸지 않고 part 단위로 그대로 보존하며, Turn의 시작 규칙과 충돌하지 않기 때문입니다. 이어 붙이면 part의 경계가 사라져 대사와 원본의 대응을 잃고, 구분자를 정해야 하는 새 규칙이 생깁니다.

결정의 세부는 다음과 같습니다.

- Turn을 시작한 user message(`messages[0]`)의 `text` part 가운데 `synthetic`도 `ignored`도 아닌 것은 part마다 `user_message` 하나입니다. 첫 번째 part는 Turn을 시작하고, 뒤의 part는 같은 Turn 안에 넣습니다.
- 같은 part를 다시 기록한 행은 한 번만 넘깁니다. 변환 상태에 넘긴 part의 id를 남깁니다.
- 자동 compaction 뒤에 같은 Turn에 들어온 user message(`messages[0]`이 아닌 것)는 이 규칙을 적용하지 않습니다.

## Consequences

- Good, because 사용자가 입력한 글의 `text` part가 모두 Session Log Event로 남습니다. 합성 DB 대사에서 본문 축의 누락 1건(두 번째 글)이 사라졌습니다.
- Good, because part 단위라서 원본 `part`의 id로 되짚을 수 있습니다.
- Bad, because 한 Turn에 `user_message`가 여럿 생깁니다. Core는 Turn의 시작을 위치 0의 `user_message`로 정하므로 Core의 규칙은 바꾸지 않지만, 이 경우의 화면 표시는 확인해야 합니다.
- Bad, because OpenCode가 실제로 두 번째 `text` part를 사용자 입력으로 기록하는 경우를 실 DB로 확인하지 못했습니다. 합성 DB로만 확인했습니다.

## Implementation Plan

- **Affected paths**:
  - `packages/plugin-opencode/src/convert.ts`: `onUserPart`가 Turn을 시작한 message의 뒤 `text` part를 `onMoreUserPart`로 넘김. 상태 `userParts`(넘긴 part의 id)
  - `docs/002.implementation/006.plugin/003.opencode/001.OVERVIEW.md`: Turn 표의 규칙
  - `scripts/reconcile-opencode.ts`, `packages/app/test/reconcile-opencode.test.ts`: 본문 축이 두 번째 글을 잡는지
- **Dependencies**: 없음
- **Migration steps**: 이미 저장된 상태 파일에는 `userParts`가 없으므로 빈 목록으로 읽습니다. 이전 빌드가 넘기지 않은 두 번째 글은 복구되지 않습니다.

### Verification

- [ ] 합성 DB의 `text` part가 두 개인 user message(`msg_u9`)의 두 번째 글이 같은 Turn의 `user_message`로 저장된다.
- [ ] 같은 part를 두 번 기록해도 `user_message`는 한 번만 저장된다.
- [ ] 자동 compaction 뒤 이어 가라는 글(synthetic)은 Turn 안에 `user_message`를 더하지 않는다.
