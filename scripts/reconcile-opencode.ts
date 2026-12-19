/**
 * OpenCode 원본 DB와 agentoscope DB를 대사해 누락 건수를 축별로 셉니다.
 *
 * 기대값은 OpenCode의 원본 테이블(`session`, `message`, `part`)에서 직접 계산하며, agentoscope의 변환 코드를 쓰지 않습니다.
 * `event` 테이블은 agentoscope가 넘긴 Session Log Event가 어느 OpenCode 행과 어느 message, part에서 나왔는지
 * 찾는 데만 씁니다. 본문은 출력하지 않고, 건수와 식별자(message, part, callID의 id)만 출력합니다.
 *
 * 비교는 여러 중복도를 보존합니다(multiset). 기대값이 2건인데 저장된 것이 1건이면 1건 누락이고,
 * 저장된 것이 기대보다 많으면 초과(extra)로 따로 셉니다. 중복은 누락으로 접히지 않습니다.
 *
 * 사용법: bun scripts/reconcile-opencode.ts <OpenCode DB 사본> <agentoscope DB> [--json]
 *
 * 축과 기대값의 규칙은 docs/002.implementation/006.plugin/003.opencode/001.OVERVIEW.md를 따릅니다.
 * LLM Call input 축의 기대값은 docs/001.model/003.domain_model/008.LLM_CALL.md의 구성 규칙을 따릅니다.
 * 기대값 계산이 잘못되면 누락을 과대 또는 과소하게 셉니다. 규칙을 바꾸면 이 파일과 문서를 함께 바꿉니다.
 */

import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { resolve } from "node:path";

/** 축마다 출력하는 누락 식별자의 최대 개수입니다. */
const EXAMPLES = 10;
const MAX_DEPTH = 64;

export interface AxisReport {
    readonly axis: string;
    /** 기대값의 개수입니다. */
    readonly expected: number;
    /** 누락된 개수입니다. */
    readonly missing: number;
    /** 기대값보다 많이 저장된 개수입니다(중복). 누락 합계에는 넣지 않습니다. */
    readonly extra: number;
    /** 누락된 식별자의 앞부분입니다. */
    readonly examples: readonly string[];
}

export interface ReconcileReport {
    readonly axes: readonly AxisReport[];
    /** 모든 축의 누락 합계입니다. 0이어야 완료입니다. */
    readonly total: number;
    /** 모든 축의 초과(중복) 합계입니다. 0이어야 완료입니다. */
    readonly extra: number;
    /** agentoscope가 넘긴 Session Log Event 가운데 OpenCode의 `event` 행으로 거슬러 올라가지 못한 개수입니다. */
    readonly unmapped: number;
}

type Json = Record<string, unknown>;

interface PartRow {
    readonly id: string;
    readonly messageId: string;
    readonly data: Json;
}

interface MessageRow {
    readonly id: string;
    readonly sessionId: string;
    /** message 행의 time_created입니다. session 안 message의 순서입니다(OpenCode의 message_session_time_created_id_idx). */
    readonly order: number;
    readonly info: Json;
}

function asObject(text: string): Json | undefined {
    try {
        const value: unknown = JSON.parse(text);
        return typeof value === "object" && value !== null && !Array.isArray(value)
            ? (value as Json)
            : undefined;
    } catch {
        return undefined;
    }
}

function digest(text: string): string {
    return createHash("sha256").update(text).digest("hex");
}

/** 키 순서와 상관없이 같은 JSON은 같은 문자열이 되게 합니다. */
function stable(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
    if (typeof value === "object" && value !== null) {
        const entries = Object.keys(value)
            .sort()
            .map((key) => `${JSON.stringify(key)}:${stable((value as Json)[key])}`);
        return `{${entries.join(",")}}`;
    }
    return JSON.stringify(value) ?? "null";
}

function str(value: unknown): string | undefined {
    return typeof value === "string" ? value : undefined;
}

function record(value: unknown): Json | undefined {
    return typeof value === "object" && value !== null && !Array.isArray(value)
        ? (value as Json)
        : undefined;
}

/** 여러 번 나온 키를 세는 비교입니다. 기대값보다 적게 저장되면 누락, 많이 저장되면 초과입니다. */
export function multisetDiff(
    expected: readonly string[],
    actual: readonly string[],
): { missing: string[]; extra: number } {
    const have = new Map<string, number>();
    for (const key of actual) have.set(key, (have.get(key) ?? 0) + 1);
    const missing: string[] = [];
    for (const key of expected) {
        const count = have.get(key) ?? 0;
        if (count > 0) have.set(key, count - 1);
        else missing.push(key);
    }
    let extra = 0;
    for (const count of have.values()) extra += count;
    return { missing, extra };
}

/** 글이 있고 synthetic이나 ignored가 아닌 text part입니다. Turn을 시작하는 user message의 text입니다. */
function isLeadingText(part: PartRow): boolean {
    return (
        typeof part.data.type === "string" &&
        part.data.type === "text" &&
        part.data.synthetic !== true &&
        part.data.ignored !== true &&
        typeof part.data.text === "string" &&
        part.data.text !== ""
    );
}

/** LLM Call 하나의 기대값 키입니다. step-finish part의 id이고, 오류 message는 `err:<message id>`입니다. */
function llmKeyForError(messageId: string): string {
    return `err:${messageId}`;
}

/** OpenCode의 tokens를 Token Usage 필드로 옮깁니다. 기록된 항목만 넣습니다(docs/001.model/003.domain_model/003.TOKEN_USAGE.md). */
function tokenUsageOf(tokens: unknown): Json {
    const item = record(tokens);
    if (item === undefined) return {};
    const cache = record(item.cache);
    const usage: Json = {};
    if (typeof item.input === "number") usage.input_tokens = item.input;
    if (typeof item.output === "number") usage.output_tokens = item.output;
    if (typeof cache?.read === "number") usage.cache_read_tokens = cache.read;
    if (typeof cache?.write === "number") usage.cache_write_tokens = cache.write;
    if (typeof item.reasoning === "number") usage.reasoning_tokens = item.reasoning;
    return usage;
}

/** 입력(input) 본문 한 조각의 키입니다. 종류와 내용의 해시로 만듭니다. */
const inputKey = {
    user: (text: string) => `user|${digest(text)}`,
    text: (text: string) => `text|${digest(text)}`,
    reasoning: (text: string) => `reasoning|${digest(text)}`,
    summary: (text: string) => `summary|${digest(text)}`,
    toolUse: (callId: string, name: string, input: unknown) =>
        `tool_use|${digest(stable({ id: callId, name, input }))}`,
    toolResult: (callId: string, output: unknown, isError: boolean) =>
        `tool_result|${digest(stable({ id: callId, output, is_error: isError }))}`,
};

/** OpenCode 원본을 읽어 기대값을 만듭니다. */
function expectations(source: Database) {
    const sessionParent = new Map<string, string | null>();
    for (const row of source
        .query<{ id: string; parent_id: string | null }, []>("SELECT id, parent_id FROM session")
        .all()) {
        sessionParent.set(row.id, row.parent_id);
    }

    const messages = new Map<string, MessageRow>();
    for (const row of source
        .query<{ id: string; session_id: string; time_created: number; data: string }, []>(
            "SELECT id, session_id, time_created, data FROM message ORDER BY time_created, id",
        )
        .all()) {
        const info = asObject(row.data);
        if (info !== undefined)
            messages.set(row.id, {
                id: row.id,
                sessionId: row.session_id,
                order: row.time_created,
                info,
            });
    }

    const partsOf = new Map<string, PartRow[]>();
    for (const row of source
        .query<{ id: string; message_id: string; data: string }, []>(
            "SELECT id, message_id, data FROM part ORDER BY time_created, id",
        )
        .all()) {
        const data = asObject(row.data);
        if (data === undefined) continue;
        const list = partsOf.get(row.message_id) ?? [];
        list.push({ id: row.id, messageId: row.message_id, data });
        partsOf.set(row.message_id, list);
    }
    const partsFor = (messageId: string): readonly PartRow[] => partsOf.get(messageId) ?? [];
    const typeOf = (part: PartRow) => str(part.data.type);

    /** 메시지가 속한 Main Agent 또는 Subagent session의 루트 session id입니다. */
    const rootOf = (session: string): string | undefined => {
        let current = session;
        for (let depth = 0; depth < MAX_DEPTH; depth++) {
            const parent = sessionParent.get(current);
            if (parent === undefined) return undefined;
            if (parent === null) return current;
            current = parent;
        }
        return undefined;
    };

    // 메시지가 있는 session만 Agent를 만듭니다. 메시지가 없는 session은 Session Log Event가 없습니다.
    const agentSessions = new Set([...messages.values()].map((message) => message.sessionId));

    // Turn을 시작하는 user message와 Turn에 속한 user message를 시간순으로 정합니다.
    const starters = new Set<string>();
    const members = new Set<string>();
    const bySession = new Map<string, MessageRow[]>();
    for (const message of messages.values()) {
        if (message.info.role !== "user") continue;
        const list = bySession.get(message.sessionId) ?? [];
        list.push(message);
        bySession.set(message.sessionId, list);
    }
    for (const list of bySession.values()) {
        list.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
        let absorbNext = false;
        for (const message of list) {
            const parts = partsFor(message.id);
            const compactions = parts.filter((part) => typeOf(part) === "compaction");
            if (compactions.some((part) => part.data.auto === true)) {
                // 자동 compaction은 지금 Turn에 속하며 Turn을 시작하지 않습니다. 뒤따르는 user message도 그렇습니다.
                members.add(message.id);
                absorbNext = true;
                continue;
            }
            if (absorbNext) {
                members.add(message.id);
                absorbNext = false;
                continue;
            }
            if (compactions.length > 0) {
                starters.add(message.id);
                members.add(message.id);
                continue;
            }
            if (parts.some(isLeadingText)) {
                starters.add(message.id);
                members.add(message.id);
            }
        }
    }

    const assistants = [...messages.values()].filter(
        (message) =>
            message.info.role === "assistant" && members.has(str(message.info.parentID) ?? ""),
    );
    const assistantIds = new Set(assistants.map((message) => message.id));
    const allParts = [...partsOf.values()].flat();
    const stepFinishes = allParts.filter(
        (part) => typeOf(part) === "step-finish" && assistantIds.has(part.messageId),
    );
    // 모든 tool part(대기 중, 실행 중 포함)입니다. Tool Call이 불린 사실 자체를 셉니다.
    const toolCalls = allParts.filter(
        (part) => typeOf(part) === "tool" && assistantIds.has(part.messageId),
    );
    // 끝난(completed, error) tool part입니다. 결과(tool_result)가 있어야 합니다.
    const toolResults = toolCalls.filter((part) => {
        const status = str(record(part.data.state)?.status);
        return status === "completed" || status === "error";
    });
    const compactionParts = allParts.filter(
        (part) => typeOf(part) === "compaction" && members.has(part.messageId),
    );
    // 오류 기록이 있는 assistant message입니다. 출력 토큰 한도(MessageOutputLengthError)는 응답이 잘린 것이라
    // Turn을 멈추지 않고 최종 응답(max_tokens)으로 끝나므로 뺍니다(docs/001.model/003.domain_model/006.TURN.md).
    const errored = assistants.filter((message) => {
        const error = record(message.info.error);
        return error !== undefined && error.name !== "MessageOutputLengthError";
    });
    // 끝 표시(time.completed)가 없는 assistant message입니다. 강제 종료된 LLM 호출입니다.
    const unfinished = assistants.filter((message) => {
        const time = record(message.info.time);
        return time?.completed === undefined;
    });
    // 어느 Turn 시작 message에 속하는지입니다. 자동 compaction으로 이어진 message는 앞 Turn에 속합니다.
    const ownerOf = new Map<string, string>();
    for (const list of bySession.values()) {
        let owner: string | undefined;
        for (const message of list) {
            if (starters.has(message.id)) owner = message.id;
            if (members.has(message.id) && owner !== undefined) ownerOf.set(message.id, owner);
        }
    }
    // 끝나지 않은 Turn의 시작 message입니다. 오류 기록으로 멈췄거나 끝 표시 없는 step이 있는 Turn입니다.
    // 끝 표시가 없어도 Turn이 끝나지 않았을 수 있으므로 completed가 아니어야 합니다.
    // 응답이 한 번도 없는 Turn(프롬프트만 있고 끊김)도 여기에 듭니다. completed는 최종 응답이나 사용자가 요청한
    // compaction의 요약으로만 되므로, 응답 없는 Turn은 completed가 될 수 없습니다.
    const stoppedStarters = new Set<string>();
    const answered = new Set<string>();
    for (const message of assistants) {
        const owner = ownerOf.get(str(message.info.parentID) ?? "");
        if (owner !== undefined) answered.add(owner);
    }
    for (const message of [...errored, ...unfinished]) {
        const owner = ownerOf.get(str(message.info.parentID) ?? "");
        if (owner !== undefined) stoppedStarters.add(owner);
    }
    for (const starter of starters) {
        if (!answered.has(starter)) stoppedStarters.add(starter);
    }

    return {
        agentSessions,
        rootOf,
        sessionParent,
        starters,
        members,
        assistantIds,
        assistants,
        stepFinishes,
        toolCalls,
        toolResults,
        compactionParts,
        errored,
        unfinished,
        stoppedStarters,
        messages,
        partsFor,
        typeOf,
    };
}

/**
 * LLM Call마다 input(같은 Agent에서 그 LLM Call 앞의 Session Log Event를 본문 키로 바꾼 것)의 기대값입니다.
 * 키: LLM Call 키(step-finish part id, 오류 message는 err:<id>). 값: input 본문 키의 목록입니다.
 *
 * OpenCode 기록을 session마다 시간순으로 걸으며 모델이 받았을 history를 쌓습니다. 자동 compaction
 * message에서 history를 비우고, 글이 있는 Turn 시작 user message와 assistant message의 본문(text, reasoning,
 * tool 인자와 결과)을 넣습니다. 끝나지 않은 step의 본문도 원본에 있으니 뒤 LLM Call의 input에 넣습니다.
 */
function inputExpectations(e: ReturnType<typeof expectations>): Map<string, string[]> {
    const result = new Map<string, string[]>();
    const bySession = new Map<string, MessageRow[]>();
    for (const message of e.messages.values()) {
        const list = bySession.get(message.sessionId) ?? [];
        list.push(message);
        bySession.set(message.sessionId, list);
    }
    for (const list of bySession.values()) {
        list.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
        let history: string[] = [];
        for (const message of list) {
            const parts = e.partsFor(message.id);
            if (message.info.role === "user") {
                if (parts.some((part) => e.typeOf(part) === "compaction")) {
                    // compaction 뒤의 input은 compaction에서 시작합니다. 그 앞의 본문은 요약으로 바뀌었습니다.
                    history = [];
                    continue;
                }
                if (!e.starters.has(message.id)) continue;
                for (const part of parts) {
                    if (isLeadingText(part)) history.push(inputKey.user(str(part.data.text) ?? ""));
                }
                continue;
            }
            if (!e.assistantIds.has(message.id)) continue;

            const summary = message.info.summary === true;
            const errored = message.info.error !== undefined;
            const finishes = parts.filter((part) => e.typeOf(part) === "step-finish");
            const lastFinish = finishes.at(-1)?.id;
            // 마지막 step이 끝 표시 없이 닫혔습니다. 끝 표시가 없거나, reason이 error인데 오류 기록이 없습니다.
            const flushed =
                !errored &&
                (finishes.length === 0 || str(finishes.at(-1)?.data.reason) === "error");
            let buffer: string[] = [];
            let stepTexts: string[] = [];
            for (const part of parts) {
                const type = e.typeOf(part);
                if (type === "text" || type === "reasoning") {
                    const text = str(part.data.text) ?? "";
                    if (text === "") continue;
                    if (summary) {
                        if (type === "text") stepTexts.push(text);
                    } else {
                        buffer.push(
                            type === "text" ? inputKey.text(text) : inputKey.reasoning(text),
                        );
                    }
                } else if (type === "tool") {
                    const state = record(part.data.state) ?? {};
                    const callId = str(part.data.callID) ?? "";
                    const name = str(part.data.tool) ?? "";
                    buffer.push(inputKey.toolUse(callId, name, state.input ?? {}));
                    const status = str(state.status);
                    if (status === "completed" || status === "error") {
                        const output = (status === "completed" ? state.output : state.error) ?? "";
                        buffer.push(inputKey.toolResult(callId, output, status === "error"));
                    }
                } else if (type === "step-finish") {
                    // 오류 기록 없이 reason이 error로 끝난 step은 아래에서 step-start의 키로 셉니다.
                    if (part.id === lastFinish && flushed) continue;
                    const key =
                        part.id === lastFinish && errored ? llmKeyForError(message.id) : part.id;
                    result.set(key, [...history]);
                    if (summary && stepTexts.length > 0)
                        buffer.push(inputKey.summary(stepTexts.join("\n\n")));
                    history.push(...buffer);
                    buffer = [];
                    stepTexts = [];
                }
            }
            if (errored && finishes.length === 0) {
                result.set(llmKeyForError(message.id), [...history]);
            }
            // 끝 표시 없이 끝난 step(강제 종료, 또는 오류 기록 없는 error step)은 다음 message가 시작될 때 step-start 행의 id로 LLM Call 하나가 됩니다.
            // 뒤에 message가 없는 마지막 step은 Session이 아직 진행 중일 수 있어 기대값에 넣지 않습니다.
            const later = list.indexOf(message) < list.length - 1;
            const stepStart = parts.filter((part) => e.typeOf(part) === "step-start").at(-1);
            if (flushed && buffer.length > 0 && later && stepStart !== undefined) {
                result.set(str(stepStart.id) ?? "", [...history]);
            }
            // 끝나지 않은 step의 본문도 OpenCode에는 남아 있으므로 뒤 input에 넣습니다.
            history.push(...buffer);
        }
    }
    return result;
}

interface SourceRow {
    readonly type: string;
    readonly data: Json;
}

/** agentoscope의 Session Log Event 하나를 거슬러 올라갈 OpenCode 행을 찾습니다. */
function sourceOf(source: Database, cache: Map<string, SourceRow | null>, eventId: string) {
    const base = eventId.split(":")[0] ?? eventId;
    const cached = cache.get(base);
    if (cached !== undefined) return cached;
    const row = source
        .query<{ type: string; data: string }, [string]>(
            "SELECT type, data FROM event WHERE id = ?",
        )
        .get(base);
    const found = row === null ? null : { type: row.type, data: asObject(row.data) ?? {} };
    cache.set(base, found);
    return found;
}

/** assistant_message 또는 compaction_summary의 LLM Call 키입니다. step-finish part에서 왔으면 part id, 오류 message면 err:<id>입니다. */
function llmKeyOf(origin: SourceRow | null): string | undefined {
    if (origin === null) return undefined;
    const part = record(origin.data.part);
    // step-start 행은 끝 표시 없이 닫힌 step의 LLM Call만 event를 만듭니다. 그 키는 step-start part id입니다.
    if (part !== undefined)
        return part.type === "step-finish" || part.type === "step-start" ? str(part.id) : undefined;
    const info = record(origin.data.info);
    const id = str(info?.id);
    return id === undefined ? undefined : llmKeyForError(id);
}

interface Emitted {
    readonly eventType: string;
    /** agentoscope가 저장한 event_id입니다. Turn의 시작 event(turn_id)를 찾을 때 씁니다. */
    readonly eventId: string;
    readonly messageId?: string | undefined;
    readonly partId?: string | undefined;
    readonly partType?: string | undefined;
    /** assistant_message 또는 compaction_summary의 LLM Call 키입니다(llmKeyOf). */
    readonly llmKey?: string | undefined;
    readonly body: Json;
}

function readEmitted(source: Database, target: Database): { events: Emitted[]; unmapped: number } {
    const cache = new Map<string, SourceRow | null>();
    const rows = target
        .query<{ event_id: string; type: string; body: string }, []>(
            "SELECT event_id, type, body FROM event ORDER BY pk",
        )
        .all();
    const events: Emitted[] = [];
    let unmapped = 0;
    for (const row of rows) {
        const body = asObject(row.body) ?? {};
        const origin = sourceOf(source, cache, row.event_id);
        if (origin === null) {
            unmapped++;
            continue;
        }
        const part = record(origin.data.part);
        const info = record(origin.data.info);
        events.push({
            eventType: row.type,
            eventId: row.event_id,
            body,
            messageId: str(info?.id) ?? str(part?.messageID),
            partId: str(part?.id),
            partType: str(part?.type),
            llmKey: llmKeyOf(origin),
        });
    }
    return { events, unmapped };
}

/**
 * agentoscope가 저장한 LLM Call마다 실제 input 본문 키를 읽습니다. 같은 Agent의 event를 Turn 순서(started_at_us,
 * ingest_id)와 Turn 안 위치로 정렬하고, 그 LLM Call 앞에서 가장 가까운 compaction부터 읽습니다.
 * LLM Call 키(llmKeyOf)로 돌려줍니다.
 */
function actualInputs(source: Database, target: Database): Map<string, string[]> {
    const cache = new Map<string, SourceRow | null>();
    const turnsByAgent = new Map<number, { turnId: string; startedAt: number; ingest: number }[]>();
    for (const row of target
        .query<{ agent_pk: number; turn_id: string; started_at_us: number; ingest_id: number }, []>(
            "SELECT agent_pk, turn_id, started_at_us, ingest_id FROM turn",
        )
        .all()) {
        const list = turnsByAgent.get(row.agent_pk) ?? [];
        list.push({ turnId: row.turn_id, startedAt: row.started_at_us, ingest: row.ingest_id });
        turnsByAgent.set(row.agent_pk, list);
    }
    const turnIndex = new Map<string, number>();
    for (const [agent, list] of turnsByAgent) {
        list.sort(
            (a, b) =>
                a.startedAt - b.startedAt ||
                a.ingest - b.ingest ||
                (a.turnId < b.turnId ? -1 : a.turnId === b.turnId ? 0 : 1),
        );
        list.forEach((turn, index) => {
            turnIndex.set(`${agent}|${turn.turnId}`, index);
        });
    }

    const eventsByAgent = new Map<
        number,
        { index: number; position: number; pk: number; eventId: string; type: string; body: Json }[]
    >();
    for (const row of target
        .query<
            {
                agent_pk: number;
                turn_id: string;
                position: number;
                pk: number;
                event_id: string;
                type: string;
                body: string;
            },
            []
        >("SELECT agent_pk, turn_id, position, pk, event_id, type, body FROM event")
        .all()) {
        const index = turnIndex.get(`${row.agent_pk}|${row.turn_id}`);
        // turn 행이 없는 Turn의 event는 input에 넣지 않습니다.
        if (index === undefined) continue;
        const list = eventsByAgent.get(row.agent_pk) ?? [];
        list.push({
            index,
            position: row.position,
            pk: row.pk,
            eventId: row.event_id,
            type: row.type,
            body: asObject(row.body) ?? {},
        });
        eventsByAgent.set(row.agent_pk, list);
    }

    const keysOf = (event: { type: string; body: Json }): string[] => {
        const body = event.body;
        if (event.type === "user_message") return [inputKey.user(str(body.text) ?? "")];
        if (event.type === "compaction_summary") {
            const text = str(body.text) ?? "";
            return text === "" ? [] : [inputKey.summary(text)];
        }
        if (event.type === "assistant_message") {
            const keys: string[] = [];
            const content = Array.isArray(body.content) ? body.content : [];
            for (const block of content) {
                const item = record(block);
                if (item === undefined) continue;
                const text = str(item.text) ?? "";
                if (item.type === "text" && text !== "") keys.push(inputKey.text(text));
                if (item.type === "reasoning" && text !== "") keys.push(inputKey.reasoning(text));
                if (item.type === "tool_use") {
                    keys.push(
                        inputKey.toolUse(
                            str(item.tool_use_id) ?? "",
                            str(item.name) ?? "",
                            item.input ?? {},
                        ),
                    );
                }
            }
            return keys;
        }
        if (event.type === "tool_result") {
            return [
                inputKey.toolResult(
                    str(body.tool_use_id) ?? "",
                    body.output ?? "",
                    body.is_error === true,
                ),
            ];
        }
        return [];
    };

    const result = new Map<string, string[]>();
    for (const list of eventsByAgent.values()) {
        list.sort((a, b) => a.index - b.index || a.position - b.position || a.pk - b.pk);
        let start = 0;
        list.forEach((event, i) => {
            if (event.type === "compaction") start = i;
            if (event.type !== "assistant_message" && event.type !== "compaction_summary") return;
            const key = llmKeyOf(sourceOf(source, cache, event.eventId));
            if (key === undefined) return;
            const input: string[] = [];
            for (let j = start; j < i; j++) input.push(...keysOf(list[j] as (typeof list)[number]));
            result.set(key, input);
        });
    }
    return result;
}

/** 두 DB를 대사합니다. */
export function reconcile(opencodePath: string, agentoscopePath: string): ReconcileReport {
    const source = new Database(resolve(opencodePath), { readonly: true });
    const target = new Database(resolve(agentoscopePath), { readonly: true });
    try {
        return compare(source, target);
    } finally {
        source.close();
        target.close();
    }
}

function compare(source: Database, target: Database): ReconcileReport {
    const expected = expectations(source);
    const { typeOf } = expected;
    const { events, unmapped } = readEmitted(source, target);
    const axes: AxisReport[] = [];
    const add = (axis: string, expectedKeys: readonly string[], actualKeys: readonly string[]) => {
        const { missing, extra } = multisetDiff(expectedKeys, actualKeys);
        axes.push({
            axis,
            expected: expectedKeys.length,
            missing: missing.length,
            extra,
            examples: missing.slice(0, EXAMPLES),
        });
    };

    // Session과 Agent는 agentoscope의 session, agent 테이블에서 찾습니다.
    const storedSessions = target
        .query<{ session_id: string }, []>("SELECT session_id FROM session")
        .all()
        .map((row) => row.session_id);
    const storedAgents = target
        .query<{ agent_id: string; parent_agent_id: string | null }, []>(
            "SELECT agent_id, parent_agent_id FROM agent",
        )
        .all();
    const agentIds = storedAgents.map((row) => row.agent_id);
    const agentParent = new Map(storedAgents.map((row) => [row.agent_id, row.parent_agent_id]));

    // 같은 루트를 가진 Subagent가 여럿이어도 Session은 하나입니다.
    const roots = new Set(
        [...expected.agentSessions].map((session) => expected.rootOf(session) ?? session),
    );
    add("Session", [...roots], storedSessions);
    add("Agent", [...expected.agentSessions], agentIds);
    const parentPairs = [...expected.agentSessions]
        .map((session) => [session, expected.sessionParent.get(session) ?? null] as const)
        .filter(([, parent]) => parent !== null)
        .map(([session, parent]) => `${session}->${parent}`);
    const storedParentPairs = [...agentParent]
        .filter(([, parent]) => parent !== null)
        .map(([agent, parent]) => `${agent}->${parent}`);
    add("Agent 부모 관계", parentPairs, storedParentPairs);

    // Turn 하나는 시작 message 하나입니다. 글이 여러 part인 message의 두 번째 user_message는 Turn을 늘리지 않습니다.
    const turnStarts = new Set(
        events
            .filter((event) => event.eventType === "user_message")
            .map((event) => event.messageId ?? ""),
    );
    add("Turn", [...expected.starters], [...turnStarts]);

    // LLM Call: step-finish part마다 하나입니다. 오류 message는 오류 event가 LLM Call 하나입니다.
    const llmExpected = inputExpectations(expected);
    const llmActual = events
        .filter(
            (event) =>
                event.eventType === "assistant_message" || event.eventType === "compaction_summary",
        )
        .map((event) => event.llmKey ?? "");
    add("LLM Call", [...llmExpected.keys()], llmActual);

    // Tool Call은 callID로 셉니다. 대기·실행 중인 Tool Call도 포함합니다.
    const toolUseIds: string[] = [];
    const toolUseBodies: string[] = [];
    const toolResultIds: string[] = [];
    const toolResultBodies: string[] = [];
    for (const event of events) {
        if (event.eventType === "tool_result") {
            const id = str(event.body.tool_use_id) ?? "";
            toolResultIds.push(id);
            toolResultBodies.push(`${id}|result|${digest(stable(event.body.output ?? ""))}`);
        }
        if (event.eventType === "assistant_message") {
            const content = Array.isArray(event.body.content) ? event.body.content : [];
            for (const block of content) {
                const item = record(block);
                if (item?.type === "tool_use") {
                    const id = str(item.tool_use_id) ?? "";
                    toolUseIds.push(id);
                    toolUseBodies.push(`${id}|input|${digest(stable(item.input ?? {}))}`);
                }
            }
        }
    }
    add(
        "Tool Call",
        expected.toolCalls.map((part) => str(part.data.callID) ?? ""),
        toolUseIds,
    );
    add(
        "Tool Result",
        expected.toolResults.map((part) => str(part.data.callID) ?? ""),
        toolResultIds,
    );
    const toolBodyKeys: string[] = [];
    for (const part of expected.toolCalls) {
        const state = record(part.data.state) ?? {};
        const callId = str(part.data.callID) ?? "";
        toolBodyKeys.push(`${callId}|input|${digest(stable(state.input ?? {}))}`);
        const status = str(state.status);
        if (status === "completed" || status === "error") {
            const output = (status === "completed" ? state.output : state.error) ?? "";
            toolBodyKeys.push(`${callId}|result|${digest(stable(output))}`);
        }
    }
    add("Tool Call 본문(인자·결과)", toolBodyKeys, [...toolUseBodies, ...toolResultBodies]);

    // LLM Call의 input 본문입니다. 입력 조각 하나가 기대값 하나입니다. 기대값이 없는 LLM Call은 LLM Call 축에서 셉니다.
    const actualInput = actualInputs(source, target);
    {
        let expectedCount = 0;
        const missing: string[] = [];
        let extra = 0;
        for (const [key, input] of llmExpected) {
            const actual = actualInput.get(key) ?? [];
            // LLM Call이 통째로 없으면 그 input 본문은 모두 누락입니다. 셈에서 빼지 않습니다.
            expectedCount += input.length;
            const diff = multisetDiff(input, actual);
            missing.push(
                ...diff.missing.map((item) => `${key} ${item.slice(0, item.indexOf("|"))}`),
            );
            extra += diff.extra;
        }
        axes.push({
            axis: "LLM Call input 본문",
            expected: expectedCount,
            missing: missing.length,
            extra,
            examples: missing.slice(0, EXAMPLES),
        });
    }

    // Token Usage는 LLM Call(step-finish)과 compaction 요약에 붙습니다. 기대값은 OpenCode의 step-finish tokens에서 정합니다.
    // 끝 표시 없이 닫힌 step이나 reason이 error인 step의 usage는 그 step이 event가 된 키(step-start id 또는 err:<id>)에 붙습니다.
    const usageExpected: string[] = [];
    for (const message of expected.assistants) {
        const parts = expected.partsFor(message.id);
        const finishes = parts.filter((part) => expected.typeOf(part) === "step-finish");
        const lastFinish = finishes.at(-1);
        const errorRecorded = message.info.error !== undefined;
        for (const finish of finishes) {
            const usage = tokenUsageOf(finish.data.tokens);
            if (Object.keys(usage).length === 0) continue;
            let key = finish.id;
            if (finish === lastFinish && errorRecorded) key = llmKeyForError(message.id);
            else if (finish === lastFinish && str(finish.data.reason) === "error") {
                // 오류 기록 없이 error로 끝난 step은 다음 message가 시작될 때 닫힙니다. 그 뒤에 message가 있어야 event가 생깁니다.
                const list = [...expected.messages.values()]
                    .filter((other) => other.sessionId === message.sessionId)
                    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
                const later = list.indexOf(message) < list.length - 1;
                const stepStart = parts
                    .filter((part) => expected.typeOf(part) === "step-start")
                    .at(-1);
                if (!later || stepStart === undefined) continue;
                key = str(stepStart.id) ?? "";
            }
            usageExpected.push(`${key}|${stable(usage)}`);
        }
    }
    const usageActual = events
        .filter((event) => event.body.usage !== undefined)
        .map((event) => `${event.llmKey ?? ""}|${stable(event.body.usage)}`);
    add("Token Usage", usageExpected, usageActual);

    const compactionsSeen = events
        .filter((event) => event.eventType === "compaction")
        .map((event) => event.partId ?? "");
    add(
        "Compaction",
        expected.compactionParts.map((part) => part.id),
        compactionsSeen,
    );

    // Turn의 status를 agentoscope의 turn 테이블에서 읽어 시작 message별로 모읍니다. turn_id는 시작 user_message의 event_id입니다.
    const startMessage = new Map<string, string>();
    for (const event of events) {
        if (event.eventType === "user_message")
            startMessage.set(event.eventId, event.messageId ?? "");
    }
    const completedStarts: string[] = [];
    const notCompletedStarts: string[] = [];
    for (const row of target
        .query<{ turn_id: string; status: string }, []>("SELECT turn_id, status FROM turn")
        .all()) {
        const message = startMessage.get(row.turn_id);
        if (message === undefined) continue;
        if (row.status === "completed") completedStarts.push(message);
        else notCompletedStarts.push(message);
    }

    // 끝나지 않은 Turn의 status는 completed가 아니어야 합니다. 축은 Turn이 있는지가 아니라 status가 completed가 아닌지를 셉니다.
    // 기대값은 OpenCode 원본에서 정합니다. 오류 기록(출력 토큰 한도 제외)이나 끝 표시 없는 step이 있거나, 응답이 없는 Turn입니다.
    // 끝 표시가 없는 step이 있으면 agentoscope가 turn_interrupted를 만들지 않으므로(OpenCode가 중단을 기록하지 않음),
    // 그 Turn은 completed가 되면 안 됩니다(docs/001.model/003.domain_model/006.TURN.md의 status 규칙).
    add("중단·오류·강제 종료 Turn", [...expected.stoppedStarters], notCompletedStarts);
    add(
        "정상 종료 Turn(completed)",
        [...expected.starters].filter((message) => !expected.stoppedStarters.has(message)),
        completedStarts,
    );

    const texts: string[] = [];
    for (const event of events) {
        if (event.eventType === "user_message") {
            texts.push(`${event.messageId}|${digest(str(event.body.text) ?? "")}`);
        }
        if (event.eventType === "assistant_message" || event.eventType === "compaction_summary") {
            const content = Array.isArray(event.body.content) ? event.body.content : [];
            for (const block of content) {
                const item = record(block);
                if (item?.type === "text" || item?.type === "reasoning") {
                    texts.push(`${event.messageId}|${digest(str(item.text) ?? "")}`);
                }
            }
        }
        if (event.eventType === "compaction_summary") {
            texts.push(`${event.messageId}|${digest(str(event.body.text) ?? "")}`);
        }
    }
    const textKeys: string[] = [];
    for (const message of expected.messages.values()) {
        const parts = expected.partsFor(message.id);
        if (expected.starters.has(message.id)) {
            for (const part of parts) {
                if (isLeadingText(part)) {
                    textKeys.push(`${message.id}|${digest(str(part.data.text) ?? "")}`);
                }
            }
        }
        if (expected.assistantIds.has(message.id)) {
            if (message.info.summary === true) {
                const joined = parts
                    .filter((part) => typeOf(part) === "text")
                    .map((part) => str(part.data.text) ?? "")
                    .filter((text) => text !== "")
                    .join("\n\n");
                if (joined !== "") textKeys.push(`${message.id}|${digest(joined)}`);
                continue;
            }
            for (const part of parts) {
                const type = typeOf(part);
                const text = str(part.data.text);
                if (
                    (type === "text" || type === "reasoning") &&
                    text !== undefined &&
                    text !== ""
                ) {
                    textKeys.push(`${message.id}|${digest(text)}`);
                }
            }
        }
    }
    add("본문(text·reasoning·user 입력)", textKeys, texts);

    return {
        axes,
        total: axes.reduce((sum, axis) => sum + axis.missing, 0),
        extra: axes.reduce((sum, axis) => sum + axis.extra, 0),
        unmapped,
    };
}

/** 사람이 읽는 형식으로 대사 결과를 만듭니다. 본문은 포함하지 않습니다. */
export function renderReport(
    report: ReconcileReport,
    options: { readonly pipeline?: string | undefined; readonly kept?: string | undefined } = {},
): string {
    const lines: string[] = [];
    if (options.pipeline !== undefined) lines.push(`source: ${options.pipeline}`);
    for (const axis of report.axes) {
        lines.push(
            `${axis.axis}: expected ${axis.expected}, missing ${axis.missing}, extra ${axis.extra}${
                axis.examples.length > 0 ? ` [${axis.examples.join(", ")}]` : ""
            }`,
        );
    }
    lines.push(`unmapped agentoscope events: ${report.unmapped}`);
    lines.push(`total missing: ${report.total}`);
    lines.push(`total extra: ${report.extra}`);
    if (options.kept !== undefined) lines.push(`kept directory: ${options.kept}`);
    return `${lines.join("\n")}\n`;
}

if (import.meta.main) {
    const [opencode, agentoscope, flag] = process.argv.slice(2);
    if (opencode === undefined || agentoscope === undefined) {
        console.error(
            "usage: bun scripts/reconcile-opencode.ts <OpenCode DB copy> <agentoscope DB> [--json]",
        );
        process.exit(1);
    }
    const report = reconcile(opencode, agentoscope);
    if (flag === "--json") console.log(JSON.stringify(report, null, 2));
    else process.stdout.write(renderReport(report));
    process.exit(report.total === 0 && report.extra === 0 ? 0 : 2);
}
