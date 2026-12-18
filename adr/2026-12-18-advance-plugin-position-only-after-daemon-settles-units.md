---
status: proposed
date: 2026-12-18
decision-makers: pgd
---

# Advance the Plugin collection position only after the Daemon settles each Transport Unit

## Context and Problem Statement

Plugin은 Session Log를 읽어 Transport Unit으로 Daemon에 넘기고, 어디까지 수집했는지를 Plugin 상태 파일(`state.json`)의 `seq`로 저장합니다. 지금까지 `submit`은 결과를 돌려주지 않았고, Plugin은 넘긴 직후 `seq`를 옮겨 저장했습니다. 그래서 Daemon이 재시도를 다 쓰고 버리거나(`dropped a transport unit after all retries failed`), 종료 중에 큐를 버리면, Plugin은 그 구간을 이미 수집한 것으로 기록하고 재시작해도 다시 읽지 않습니다.

실 OpenCode DB 사본으로 측정하면, Ack가 전부 실패한 1회차에서 Transport Unit 20건(Session Log Event 41건)이 영구히 사라지고, 재시작 뒤 다시 읽히는 것은 0건이었습니다. 이는 agentoscope가 OpenCode 세션을 누락 없이 수집해야 한다는 목표와 맞지 않습니다.

Main Server는 `event_id`로 중복을 걸러내므로, 같은 Transport Unit을 여러 번 보내도 저장 결과는 한 번 보낸 것과 같습니다. 따라서 중복은 허용하고 누락만 막는 쪽이 가장 싸고 안전합니다.

## Decision Drivers

- 누락은 허용하지 않고, 중복은 `event_id`로 걸러 허용합니다.
- Observe-only 원칙에 따라 수집이 OpenCode의 동작을 막으면 안 됩니다. Ack를 기다리는 시간이 Plugin의 메모리나 진행을 무한정 붙잡으면 안 됩니다.
- Plugin API의 변경은 이미 빌드한 Plugin과의 호환을 깨므로 버전으로 드러내야 합니다.

## Considered Options

- Plugin이 `submit`의 결과(`SubmitResult`)를 기다리고, 확정된 구간까지만 `seq`를 옮겨 저장한다
- `submit`은 그대로 두고, 재시작 때 Daemon의 Ack 로그를 보고 빠진 구간을 찾는다
- Daemon이 실패한 Transport Unit을 디스크 큐에 영속화해 재시작 뒤에도 보낸다

## Decision Outcome

Chosen option: "Plugin이 `submit`의 결과를 기다리고, 확정된 구간까지만 `seq`를 옮겨 저장한다", because 누락을 막는 지점이 Plugin의 수집 위치 하나로 좁혀지고, 재시작 때 Daemon의 내부 상태에 기대지 않아도 되기 때문입니다. Daemon에 영속 큐를 새로 두는 것은 Daemon을 상태 저장 프로세스로 만들고 Plugin 밖의 책임을 늘리므로 기각했습니다.

결정의 세부는 다음과 같습니다.

- **Plugin API 버전 2**: `PluginContext.submit`은 `Promise<SubmitResult>`를 돌려줍니다. `SubmitResult`는 `accepted`, `rejected`, `abandoned` 가운데 하나입니다.
  - `accepted`: Main Server가 받아 저장했습니다(Ack accepted).
  - `rejected`: Main Server가 재전송해도 소용없다고 거절했습니다(Ack rejected, `retryable: false`). 다시 보내지 않고 로그를 남깁니다. 이 구간은 확정합니다.
  - `abandoned`: 재시도를 다 쓰거나, 종료 때문에 보내지 못했습니다. Plugin은 이 구간을 확정하지 않습니다.
- **배치 단위 확정**: Plugin은 한 번에 `batchSize`(기본 100) 행을 읽어 Transport Unit을 만들고, 그 Transport Unit들의 결과가 모두 확정될 때까지 기다립니다. 모두 `accepted` 또는 `rejected`이면 그 배치의 끝까지 `seq`와 변환 상태를 옮기고 저장합니다. 하나라도 `abandoned`이면 아무것도 저장하지 않고 돌아가며, 다음 수집(WAL 변경 알림 또는 30초마다)이 같은 위치부터 다시 읽습니다. 변환은 복사본에서 하므로 저장하지 않은 변환 상태는 버려집니다.
- **상한**: Plugin은 한 배치 이상을 앞서 읽지 않습니다. 확정되지 않은 Transport Unit은 최대 `batchSize`개이며, 그 기다림은 Daemon의 Ack 타임아웃과 재시도 횟수로 상한이 정해집니다. 기다리는 동안 OpenCode의 DB 쓰기와 무관하므로 OpenCode 동작에는 영향이 없습니다.
- **종료**: Plugin의 `stop`은 기다리는 수집을 깨웁니다(`interrupt`). 깨어난 수집은 확정되지 않은 구간을 저장하지 않고 끝납니다. Daemon은 종료할 때 큐에 남은 Transport Unit을 `abandoned`로 알리고 버립니다.
- **재시작**: 상태 파일에 저장된 위치는 확정된 구간의 끝입니다. 재시작하면 그 뒤부터 다시 읽어, 버려진 구간이 모두 다시 보내집니다. 이미 받은 구간이 다시 보내질 수 있으며, Main Server가 `event_id`로 걸러냅니다.

## Consequences

- Good, because Daemon이 Transport Unit을 버려도, 재시작한 Plugin이 그 구간을 다시 읽어 보냅니다. 실 DB 사본에서 1회차에 20건이 버려졌을 때 2회차에 20건이 모두 다시 보내졌고, 이는 처음부터 한 번에 읽은 결과와 같습니다.
- Good, because 저장되는 위치는 항상 Main Server가 받았다고 확정한 구간의 끝이므로, 상태 파일은 누락 없는 위치만 가리킵니다.
- Good, because 확정되지 않은 Transport Unit의 수가 배치 크기로 상한이 정해지므로, Plugin의 메모리가 무한정 늘지 않습니다.
- Good, because 수집이 Daemon의 결과를 기다리는 동안에도 OpenCode의 DB 쓰기는 막지 않습니다. Plugin은 읽기 전용 연결만 씁니다.
- Bad, because Ack가 느리면 수집 진행이 느려집니다. 배치마다 Transport Unit의 결과를 기다리므로 한 배치의 처리 시간이 Ack 시간만큼 늘어납니다.
- Bad, because 재시도를 다 쓴 구간은 다음 수집 주기(최대 30초)까지 기다렸다가 다시 보내므로, 일시적인 장애가 길면 같은 Transport Unit을 반복해서 보냅니다.
- Bad, because 재시도로도 `rejected`(재전송 불가 거절)된 Transport Unit은 확정하고 넘어갑니다. 이 구간은 다시 보내도 저장되지 않으므로 누락으로 남지만, 로그에 `error`로 기록됩니다. Main Server의 검증 규칙이 바뀌지 않는 한 이 경로는 드뭅니다.
- Bad, because Plugin API가 바뀌어 `PLUGIN_API_VERSION`을 2로 올립니다. 버전 1로 빌드한 Plugin은 Daemon이 불러오지 않습니다.

## Implementation Plan

- **Affected paths**:
  - `packages/plugin-api/src/plugin.ts`: `SubmitResult`, `PluginContext.submit`의 반환 타입, `PLUGIN_API_VERSION` 2
  - `packages/daemon/src/sender.ts`: 넘긴 Transport Unit마다 `SubmitResult`를 한 번만 알림. 재시도 소진과 종료 때 `abandoned`
  - `packages/daemon/src/daemon.ts`: `submit`이 sender의 결과를 돌려줌. 종료 뒤에는 `abandoned`
  - `packages/plugin-opencode/src/collector.ts`: 배치 단위 확정, 복사본에서 변환, `interrupt`
  - `packages/plugin-opencode/src/plugin.ts`: `submit` 래퍼, `stop`에서 `interrupt`
  - 테스트: `packages/daemon/test/sender.test.ts`, `packages/plugin-opencode/test/collector.test.ts`, `packages/plugin-opencode/test/plugin.test.ts`
- **Dependencies**: 없음
- **Patterns to follow**: 확정된 구간만 상태 파일에 저장합니다. 저장은 기존처럼 임시 파일 쓰기 뒤 rename으로 합니다. 배치가 확정되면 `session` 상태를 복사본(`working`)으로 통째로 바꿔 넣습니다. 변환이 속성을 지우므로(`delete state.step`) 속성 단위로 병합하면 안 됩니다. 변환 상태(`AgentState`)는 JSON으로 표현되는 값만 써야 합니다. 복사(`structuredClone`)와 저장(`JSON`)이 둘 다 이 전제에 기대므로, Map, Set, 함수, 클래스 인스턴스를 넣으면 복사나 저장에서 조용히 달라집니다.
- **Patterns to avoid**:
  - `submit`을 기다리지 않고 `seq`를 옮기지 않습니다.
  - 확정되지 않은 구간을 상태 파일에 쓰지 않습니다.
  - Daemon이 버린 Transport Unit을 조용히 `accepted`로 취급하지 않습니다.
- **Configuration**: 설정은 바뀌지 않습니다. 배치 크기는 기존 `batchSize`(기본 100)를 그대로 씁니다.
- **Migration steps**: 이미 저장된 `state.json`은 그대로 읽습니다. 이전 빌드가 옮겨 저장한 위치에서 시작하므로, 그 시점에 버려졌던 구간은 복구되지 않습니다. 이 한계는 이번 변경 이전의 데이터에 한정됩니다.

### Verification

- [ ] Daemon이 모든 Transport Unit을 `abandoned`로 알리면 상태 파일의 `seq`는 0에 머물고, 다음 수집이 처음부터 같은 Transport Unit을 다시 보냅니다.
- [ ] 배치 중 하나만 `abandoned`이면 그 배치 이후의 위치는 저장되지 않고, 재시작 뒤 그 Transport Unit부터 다시 보냅니다.
- [ ] 확정되지 않은 수집 중에 `stop`을 부르면 기다림이 끝나고, 저장된 위치는 확정된 구간의 끝에 머뭅니다.
- [ ] Daemon의 재시도가 소진된 Transport Unit은 `abandoned`로 이행하고, 큐에 남은 Transport Unit은 종료 때 `abandoned`로 이행합니다.
- [ ] 재시도로도 거절된 Transport Unit은 `rejected`로 이행하고 로그에 `error`가 남습니다.
- [ ] 실 OpenCode DB 사본에서 1회차 모두 `abandoned`, 2회차 모두 `accepted`로 돌리면 2회차가 처음부터 한 번에 읽은 결과와 같습니다.

## Alternatives Considered

- **Daemon의 영속 큐**: 재시작 뒤에도 실패한 Transport Unit을 보낼 수 있습니다. 하지만 Daemon이 Session Log Event의 저장 상태를 가진 프로세스가 되고, 두 곳(Plugin 상태와 Daemon 큐)에 같은 진실을 나눠 가져야 하므로 기각했습니다.
- **재시작 때 Ack 로그를 대조**: Daemon이 Ack를 기록하는 로그를 Plugin이 읽는 방식입니다. 로그 형식과 회전에 기대는 결합이 생기므로 기각했습니다.
- **Ack를 기다리지 않고 `seq`를 옮긴 뒤 재시작 때 전체를 다시 읽기**: 구현은 단순하지만, 긴 Session마다 매번 전체를 다시 보내므로 기각했습니다.

## More Information

- 관련 ADR: [Read Session Log Files incrementally from an Ack-confirmed offset](2026-10-19-read-session-log-files-incrementally-from-acked-offset.md)(superseded). 이 ADR이 세운 "성공 Ack 뒤에만 위치를 옮긴다"는 원칙을 Plugin의 `seq`에 다시 적용합니다.
- 관련 ADR: [Send Session Log Events one record per Transport Unit](2026-10-29-send-session-log-events-one-record-per-transport-unit.md)
- 용어: [Glossary](../docs/001.model/002.GLOSSARY.md)
- 다시 검토할 조건: `rejected`로 확정되는 Transport Unit이 실제로 생기거나, Ack를 기다리는 시간이 수집 지연으로 드러날 때
