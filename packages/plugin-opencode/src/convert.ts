/**
 * OpenCode `event` 행 하나를 Session Log Event로 변환합니다.
 * 규칙은 docs/002.implementation/006.plugin/003.opencode/001.OVERVIEW.md의 "변환"을 따릅니다.
 *
 * 변환은 Agent(OpenCode session)마다 AgentState를 이어 가며 하고, 같은 행을 같은 AgentState에서 변환하면
 * 언제나 같은 결과가 나옵니다. 현재 시각이나 난수를 쓰지 않습니다.
 */

import type {
    ContentBlock,
    JsonObject,
    SessionLogEvent,
    StopReason,
    TokenUsage,
} from "@agentoscope/plugin-api";
import * as v from "valibot";
import {
    type AssistantInfo,
    isKnownPartType,
    messageUpdatedSchema,
    partSchemas,
    partUpdatedSchema,
    type Tokens,
    type ToolPart,
} from "./records";

/** `event` 테이블의 행입니다. */
export interface EventRow {
    readonly id: string;
    readonly seq: number;
    readonly type: string;
    readonly data: string;
}

/** 진행 중이거나 최근의 Turn입니다. */
export interface TurnState {
    /** Turn을 시작한 user_message의 event_id입니다. */
    id: string;
    /** 다음 Session Log Event의 Turn 안 위치입니다. */
    next: number;
    /** 이 Turn에 속한 OpenCode user message의 id입니다. 첫 값이 Turn을 시작한 message입니다. */
    messages: string[];
    /** 자동 compaction 뒤 OpenCode가 이어서 기록하는 user message를 이 Turn에 넣을지입니다. */
    absorbNext?: boolean;
}

/** Agent(OpenCode session) 하나의 변환 상태입니다. JSON으로 저장합니다. */
export interface AgentState {
    /** 마지막으로 수집한 `seq`입니다. 아직 수집하지 않았으면 -1입니다. */
    seq: number;
    /** 최근 Turn입니다. 마지막 값이 지금 Turn입니다. */
    turns: TurnState[];
    /** 최근에 본 user message의 id입니다. */
    users: string[];
    /** Turn을 시작하지 않는 user message(subtask command 등)의 id입니다. */
    skipped: string[];
    /** 지금 assistant message입니다. */
    assistant?: {
        id: string;
        parent: string;
        /** 이 message를 처음 기록한 행의 `seq`입니다. */
        seq: number;
        model?: string;
        created?: number;
        summary?: boolean;
    };
    /**
     * 열려 있는 step입니다. seq와 id는 `step-start` 행의 `seq`와 `id`입니다. id는 step을 끝 표시 없이 닫을 때
     * 넘기는 assistant_message의 event id가 됩니다. usage는 reason이 error인 step-finish의 Token Usage입니다.
     * 오류 기록이 그 step을 닫을 때 넣고, 오류 기록이 오지 않으면 끝 표시 없이 닫을 때 넣습니다.
     * 예전에 저장한 상태에는 없을 수 있습니다.
     */
    step?: { message: string; seq: number; id?: string; usage?: TokenUsage };
    /** Turn을 시작한 user message의 text part 가운데 user_message로 넘긴 part의 id입니다. */
    userParts?: string[];
    /** step을 Session Log Event로 넘긴 assistant message의 id입니다. */
    emitted: string[];
    /** error를 Session Log Event로 넘긴 assistant message의 id입니다. */
    closed: string[];
}

/** 최근 Turn을 몇 개까지 기억하는지입니다. 이전 Turn의 늦은 레코드도 그 Turn에 넣기 위해 하나보다 많이 둡니다. */
const MAX_TURNS = 4;
/** 최근 message id를 몇 개까지 기억하는지입니다. */
const MAX_IDS = 16;

export function newAgentState(): AgentState {
    return { seq: -1, turns: [], users: [], skipped: [], emitted: [], closed: [] };
}

/** 레코드 하나를 변환한 결과입니다. */
export type Conversion =
    | {
          readonly kind: "unit";
          readonly turn: { readonly id: string; readonly position: number };
          readonly events: readonly [SessionLogEvent, ...SessionLogEvent[]];
          /**
           * 같은 레코드가 먼저 닫아야 할 다른 Turn에 넣는 Transport Unit입니다. 끝 표시 없이 끝난 step을 이전 Turn에 넘길 때 씁니다.
           * 새 Turn의 시작은 turn과 events로 넘기고, 이 값은 그보다 먼저 넘깁니다.
           */
          readonly before?: {
              readonly turn: { readonly id: string; readonly position: number };
              readonly events: readonly [SessionLogEvent, ...SessionLogEvent[]];
          };
      }
    | { readonly kind: "none" }
    | { readonly kind: "invalid"; readonly reason: string };

export interface ConvertDeps {
    /**
     * 같은 session에서 fromSeq보다 크고 toSeq보다 작은 `message.part.updated.1` 행 가운데 messageId의 part를
     * part마다 마지막 기록 하나씩, 처음 기록된 순서로 돌려줍니다.
     */
    stepParts(fromSeq: number, toSeq: number, messageId: string): readonly unknown[];
    /** 변환이 조용히 버리는 레코드를 운영자가 알 수 있게 남깁니다. 없으면 아무것도 하지 않습니다. */
    warn?(message: string, details: Readonly<Record<string, string | number>>): void;
}

const NONE: Conversion = { kind: "none" };

type Draft = SessionLogEvent extends infer E
    ? E extends SessionLogEvent
        ? Omit<E, "event_id">
        : never
    : never;

function remember(list: string[], id: string): void {
    if (list.includes(id)) return;
    list.push(id);
    if (list.length > MAX_IDS) list.shift();
}

function turnOf(state: AgentState, messageId: string): TurnState | undefined {
    return state.turns.find((turn) => turn.messages.includes(messageId));
}

function startTurn(state: AgentState, id: string, messageId: string): TurnState {
    const turn: TurnState = { id, next: 0, messages: [messageId] };
    state.turns.push(turn);
    if (state.turns.length > MAX_TURNS) state.turns.shift();
    return turn;
}

/** 레코드 하나에서 나온 Session Log Event에 event id를 붙입니다. 여럿이면 `<event 행 id>:<순번>`입니다. */
function eventIds(rowId: string, drafts: readonly Draft[]): SessionLogEvent[] {
    return drafts.map(
        (draft, index) =>
            ({
                event_id: drafts.length === 1 ? rowId : `${rowId}:${index}`,
                ...draft,
            }) as SessionLogEvent,
    );
}

function emit(turn: TurnState, rowId: string, drafts: readonly Draft[]): Conversion {
    const events = eventIds(rowId, drafts);
    const [first, ...rest] = events;
    if (first === undefined) return NONE;
    const conversion: Conversion = {
        kind: "unit",
        turn: { id: turn.id, position: turn.next },
        events: [first, ...rest],
    };
    turn.next += events.length;
    return conversion;
}

/** main 앞에 before를 붙입니다. main이 unit이 아니면 before만 돌려줍니다. */
function withBefore(before: Conversion, main: Conversion): Conversion {
    if (before.kind !== "unit") return main;
    if (main.kind !== "unit") return before;
    return { ...main, before: { turn: before.turn, events: before.events } };
}

/** Unix epoch 밀리초를 RFC 3339(UTC) 시각으로 바꿉니다. */
export function timestamp(ms: number): string {
    return new Date(ms).toISOString();
}

function invalid(reason: string): Conversion {
    return { kind: "invalid", reason };
}

function issues(result: { issues?: readonly v.BaseIssue<unknown>[] }): string {
    return (result.issues ?? [])
        .slice(0, 3)
        .map((issue) => `${v.getDotPath(issue) ?? "(root)"}: ${issue.message}`)
        .join("; ");
}

export function convert(row: EventRow, state: AgentState, deps: ConvertDeps): Conversion {
    if (row.type !== "message.updated.1" && row.type !== "message.part.updated.1") return NONE;
    let data: unknown;
    try {
        data = JSON.parse(row.data);
    } catch {
        return invalid("data is not JSON");
    }
    return row.type === "message.updated.1"
        ? onMessage(row, data, state, deps)
        : onPart(row, data, state, deps);
}

function onMessage(row: EventRow, data: unknown, state: AgentState, deps: ConvertDeps): Conversion {
    const parsed = v.safeParse(messageUpdatedSchema, data);
    if (!parsed.success) return invalid(`message: ${issues(parsed)}`);
    const info = parsed.output.info;
    if (info.role === "user") {
        remember(state.users, info.id);
        return NONE;
    }
    if (info.role !== "assistant") return NONE;
    const assistant = info as AssistantInfo;
    const known = state.emitted.includes(assistant.id) || state.closed.includes(assistant.id);
    let before: Conversion = NONE;
    if (state.assistant?.id !== assistant.id && !known) {
        before = flushOpenStep(row, state, deps, assistant.time.created ?? 0);
        state.assistant = {
            id: assistant.id,
            parent: assistant.parentID,
            seq: row.seq,
            ...(assistant.modelID ? { model: assistant.modelID } : {}),
            ...(assistant.time.created === undefined ? {} : { created: assistant.time.created }),
            ...(assistant.summary === true ? { summary: true } : {}),
        };
    }
    if (assistant.error === undefined || state.closed.includes(assistant.id)) return before;
    remember(state.closed, assistant.id);
    return withBefore(before, onAssistantError(row, assistant, state, deps));
}

/**
 * 끝 표시(step-finish, 오류, 중단) 없이 끝난 step을 지금까지의 part로 assistant_message 하나로 넘깁니다.
 * OpenCode 프로세스가 강제로 종료되면 step이 이렇게 남습니다. 다음 message나 Turn이 시작될 때 닫습니다.
 * 끝 표시가 없으므로 stop_reason과 usage는 넣지 않습니다. 실행 중이거나 대기 중인 tool은 tool_use만 넣습니다.
 * event id는 step-start 행의 id입니다. OpenCode 행 하나가 만든 event는 그 행 id를 쓰므로, step-start 행은 이 경우에만
 * event를 만들어 id가 겹치지 않습니다. at은 이 step을 닫는 레코드의 시각입니다(이 함수는 시계를 읽지 않습니다).
 */
function flushOpenStep(
    row: EventRow,
    state: AgentState,
    deps: ConvertDeps,
    at: number,
): Conversion {
    const step = state.step;
    const assistant = state.assistant;
    if (step === undefined) return NONE;
    // 이 step의 message가 이미 지나갔거나 그 message를 이미 넘겼으면 더 닫을 것이 없으므로 치웁니다.
    if (assistant === undefined || step.message !== assistant.id) {
        delete state.step;
        return NONE;
    }
    if (state.emitted.includes(assistant.id) || state.closed.includes(assistant.id)) {
        delete state.step;
        return NONE;
    }
    // 아래 가드에서 포기하면 state.step을 남겨 둡니다. 포기는 warn으로 남기고, 같은 message의 다음 닫기 기회에 다시 봅니다.
    const abandon = (reason: string): Conversion => {
        deps.warn?.("left an OpenCode step open that cannot be closed yet", {
            reason,
            message: assistant.id,
        });
        return NONE;
    };
    if (at === 0) return abandon("no time for the step");
    const turn = turnOf(state, assistant.parent);
    if (turn === undefined) return abandon("no turn for the message");
    const stamp = timestamp(at);
    const content = buildContent(deps.stepParts(step.seq, row.seq, assistant.id), stamp);
    if (content.blocks.length === 0) return abandon("no content parts");
    delete state.step;
    remember(state.emitted, assistant.id);
    const model = assistant.model ? { model: assistant.model } : {};
    return emit(turn, step.id ?? `${row.id}:flush`, [
        {
            type: "assistant_message",
            timestamp: stamp,
            ...model,
            content: content.blocks,
            // 끝 표시 없이 닫았으므로 최종 응답이 아닙니다. 끝 표시가 없어 stop_reason은 넣지 않습니다.
            unfinished: true,
            ...(step.usage === undefined ? {} : { usage: step.usage }),
            ...(assistant.created === undefined
                ? {}
                : { started_at: timestamp(assistant.created) }),
        },
        ...content.results,
    ]);
}

/** LLM 호출 오류, 출력 토큰 한도, 사용자 중단을 기록한 assistant message를 변환합니다. */
function onAssistantError(
    row: EventRow,
    info: AssistantInfo,
    state: AgentState,
    deps: ConvertDeps,
): Conversion {
    const step = state.step?.message === info.id ? state.step : undefined;
    if (step !== undefined) delete state.step;
    // reason이 error인 step의 Token Usage입니다. 이 오류 기록이 그 step의 LLM Call을 닫습니다.
    const stepUsage = step?.usage === undefined ? {} : { usage: step.usage };
    const turn = turnOf(state, info.parentID);
    if (turn === undefined) return NONE;
    const error = info.error;
    if (error === undefined) return NONE;
    if (info.summary === true) turn.absorbNext = false;

    const at = info.time.completed ?? info.time.created;
    if (at === undefined) return invalid("assistant message has no time");
    const content = step
        ? buildContent(deps.stepParts(step.seq, row.seq, info.id), timestamp(at))
        : { blocks: [], results: [] };
    const common = {
        type: "assistant_message" as const,
        timestamp: timestamp(at),
        ...(info.modelID ? { model: info.modelID } : {}),
        ...(info.time.created === undefined ? {} : { started_at: timestamp(info.time.created) }),
    };

    if (error.name === "MessageAbortedError") {
        const drafts: Draft[] = [];
        if (content.blocks.length > 0) {
            drafts.push({ ...common, content: content.blocks }, ...content.results);
        }
        drafts.push({ type: "turn_interrupted", timestamp: timestamp(at) });
        return emit(turn, row.id, drafts);
    }
    if (error.name === "MessageOutputLengthError") {
        if (step === undefined && state.emitted.includes(info.id)) return NONE;
        return emit(turn, row.id, [
            { ...common, content: content.blocks, stop_reason: "max_tokens" },
            ...content.results,
        ]);
    }
    const message = error.data?.message;
    const statusCode = error.data?.statusCode;
    return emit(turn, row.id, [
        {
            ...common,
            content: content.blocks,
            ...stepUsage,
            error: {
                message: typeof message === "string" && message !== "" ? message : error.name,
                code: error.name,
                ...(typeof statusCode === "number" && Number.isSafeInteger(statusCode)
                    ? { status_code: statusCode }
                    : {}),
                // OpenCode는 다시 시도하지 않을 때만 message에 error를 기록하고 루프를 멈춥니다.
                will_retry: false,
            },
        },
        ...content.results,
    ]);
}

function onPart(row: EventRow, data: unknown, state: AgentState, deps: ConvertDeps): Conversion {
    const parsed = v.safeParse(partUpdatedSchema, data);
    if (!parsed.success) return invalid(`part: ${issues(parsed)}`);
    const { part, time } = parsed.output;
    if (!isKnownPartType(part.type)) return NONE;
    const typed = v.safeParse(partSchemas[part.type], part);
    if (!typed.success) return invalid(`${part.type} part: ${issues(typed)}`);
    if (state.users.includes(part.messageID)) {
        return onUserPart(row, part.messageID, typed.output, time, state, part.id, deps);
    }
    if (state.assistant?.id === part.messageID) {
        return onAssistantPart(row, typed.output, time, state, deps);
    }
    return NONE;
}

type TypedPart = v.InferOutput<(typeof partSchemas)[keyof typeof partSchemas]>;

/** user message의 part로 Turn을 시작하거나, 지금 Turn에 compaction을 넣습니다. */
function onUserPart(
    row: EventRow,
    messageId: string,
    part: TypedPart,
    time: number | undefined,
    state: AgentState,
    partId: string,
    deps: ConvertDeps,
): Conversion {
    const owner = turnOf(state, messageId);
    if (owner !== undefined)
        return onMoreUserPart(row, owner, messageId, part, time, state, partId);
    if (state.skipped.includes(messageId)) return NONE;
    const current = state.turns.at(-1);

    if (part.type === "compaction") {
        if (time === undefined) return invalid("compaction part has no time");
        if (part.auto === true) {
            // 자동 compaction은 Turn 도중에 일어나므로 지금 Turn에 넣습니다.
            if (current === undefined) {
                remember(state.skipped, messageId);
                return NONE;
            }
            current.messages.push(messageId);
            current.absorbNext = true;
            return emit(current, row.id, [
                { type: "compaction", trigger: "auto", timestamp: timestamp(time) },
            ]);
        }
        // 사용자가 요청한 compaction은 Turn을 시작합니다. 요청에는 글이 없습니다.
        const before = flushOpenStep(row, state, deps, time);
        const turn = startTurn(state, `${row.id}:0`, messageId);
        return withBefore(
            before,
            emit(turn, row.id, [
                { type: "user_message", text: "", timestamp: timestamp(time) },
                { type: "compaction", trigger: "manual", timestamp: timestamp(time) },
            ]),
        );
    }
    if (current?.absorbNext === true) {
        // 자동 compaction 뒤 작업을 이어 가라는 message, 또는 다시 기록한 마지막 사용자 입력입니다.
        current.messages.push(messageId);
        current.absorbNext = false;
        return NONE;
    }
    if (part.type === "subtask") {
        remember(state.skipped, messageId);
        return NONE;
    }
    if (part.type === "text" && part.synthetic !== true && part.ignored !== true) {
        if (time === undefined) return invalid("text part has no time");
        const before = flushOpenStep(row, state, deps, time);
        const turn = startTurn(state, row.id, messageId);
        remember(sentParts(state), partId);
        return withBefore(
            before,
            emit(turn, row.id, [
                { type: "user_message", text: part.text, timestamp: timestamp(time) },
            ]),
        );
    }
    return NONE;
}

/** step의 끝에서 그 step의 part로 assistant_message와 tool_result를 만듭니다. */
function onAssistantPart(
    row: EventRow,
    part: TypedPart,
    time: number | undefined,
    state: AgentState,
    deps: ConvertDeps,
): Conversion {
    const assistant = state.assistant;
    if (assistant === undefined) return NONE;
    if (part.type === "step-start") {
        state.step = { message: assistant.id, seq: row.seq, id: row.id };
        return NONE;
    }
    if (part.type !== "step-finish") return NONE;
    // reason이 error인 step은 같은 message의 오류 기록과 한 LLM 호출입니다. 오류 기록을 기다리며 step을 열어 둡니다.
    // 오류 기록이 오지 않으면 다음 message나 Turn이 시작될 때 flushOpenStep이 닫습니다.
    if (part.reason === "error") {
        const usage = toUsage(part.tokens).usage;
        if (state.step?.message === assistant.id && usage !== undefined) state.step.usage = usage;
        return NONE;
    }
    const from = state.step?.message === assistant.id ? state.step.seq : assistant.seq;
    delete state.step;
    const turn = turnOf(state, assistant.parent);
    if (turn === undefined) return NONE;
    if (time === undefined) return invalid("step-finish part has no time");
    remember(state.emitted, assistant.id);

    const at = timestamp(time);
    const { blocks, results } = buildContent(deps.stepParts(from, row.seq, assistant.id), at);
    const usage = toUsage(part.tokens);
    const model = assistant.model ? { model: assistant.model } : {};
    if (assistant.summary === true) {
        const text = blocks
            .flatMap((block) => (block.type === "text" ? [block.text] : []))
            .join("\n\n");
        return emit(turn, row.id, [
            { type: "compaction_summary", text, timestamp: at, ...model, ...usage },
        ]);
    }
    const stopReason = toStopReason(part.reason);
    return emit(turn, row.id, [
        {
            type: "assistant_message",
            timestamp: at,
            ...model,
            content: blocks,
            ...(stopReason === undefined ? {} : { stop_reason: stopReason }),
            ...usage,
            ...(assistant.created === undefined
                ? {}
                : { started_at: timestamp(assistant.created) }),
        },
        ...results,
    ]);
}

/** OpenCode(AI SDK)의 종료 이유를 stop_reason으로 옮깁니다. */
function toStopReason(reason: string | undefined): StopReason | undefined {
    switch (reason) {
        case undefined:
            return undefined;
        case "stop":
            return "end_turn";
        case "tool-calls":
            return "tool_use";
        case "length":
            return "max_tokens";
        case "content-filter":
            return "refusal";
        default:
            return "other";
    }
}

/** OpenCode의 tokens를 Token Usage로 옮깁니다. OpenCode가 기록한 항목만 넣습니다. */
function toUsage(tokens: Tokens | undefined): { usage?: TokenUsage } {
    if (tokens === undefined) return {};
    const usage: { -readonly [K in keyof TokenUsage]: TokenUsage[K] } = {};
    if (tokens.input !== undefined) usage.input_tokens = tokens.input;
    if (tokens.output !== undefined) usage.output_tokens = tokens.output;
    if (tokens.cache?.read !== undefined) usage.cache_read_tokens = tokens.cache.read;
    if (tokens.cache?.write !== undefined) usage.cache_write_tokens = tokens.cache.write;
    if (tokens.reasoning !== undefined) usage.reasoning_tokens = tokens.reasoning;
    return Object.keys(usage).length === 0 ? {} : { usage };
}

interface Content {
    readonly blocks: ContentBlock[];
    readonly results: Draft[];
}

/** step의 part로 content 블록과 tool_result를 만듭니다. tool_result는 tool 호출 순서를 따릅니다. */
function buildContent(parts: readonly unknown[], fallback: string): Content {
    const blocks: ContentBlock[] = [];
    const results: Draft[] = [];
    for (const raw of parts) {
        const type = (raw as { type?: unknown })?.type;
        if (type === "text" || type === "reasoning") {
            const parsed = v.safeParse(partSchemas[type], raw);
            // 글이 없는 part(공급자가 추론을 암호화해 넘긴 reasoning 등)는 넣지 않습니다.
            if (parsed.success && parsed.output.text !== "") {
                blocks.push({ type, text: parsed.output.text });
            }
        } else if (type === "tool") {
            const parsed = v.safeParse(partSchemas.tool, raw);
            if (!parsed.success) continue;
            const tool = parsed.output;
            blocks.push({
                type: "tool_use",
                tool_use_id: tool.callID,
                name: tool.tool,
                input: (tool.state.input ?? {}) as JsonObject,
            });
            const result = toolResult(tool, fallback);
            if (result !== undefined) results.push(result);
        }
    }
    return { blocks, results };
}

function toolResult(tool: ToolPart, fallback: string): Draft | undefined {
    const { state } = tool;
    if (state.status !== "completed" && state.status !== "error") return undefined;
    const subagent = tool.tool === "task" ? state.metadata?.sessionId : undefined;
    return {
        type: "tool_result",
        timestamp: state.time?.end === undefined ? fallback : timestamp(state.time.end),
        tool_use_id: tool.callID,
        output: (state.status === "completed" ? state.output : state.error) ?? "",
        is_error: state.status === "error",
        ...(typeof subagent === "string" && subagent !== "" ? { subagent_id: subagent } : {}),
    };
}

/** user_message로 넘긴 text part의 id 목록입니다. 없으면 만듭니다. */
function sentParts(state: AgentState): string[] {
    if (state.userParts === undefined) state.userParts = [];
    return state.userParts;
}

/**
 * Turn을 시작한 user message의 두 번째 이후 text part입니다. 글이 있는 part마다 user_message 하나를 Turn 안에 넘깁니다.
 * 같은 part를 다시 기록하면 한 번만 넘깁니다. 자동 compaction 뒤 이어 가라는 글과 다시 기록한 입력은 Turn을 시작하지 않았으므로 넘기지 않습니다.
 */
function onMoreUserPart(
    row: EventRow,
    turn: TurnState,
    messageId: string,
    part: TypedPart,
    time: number | undefined,
    state: AgentState,
    partId: string,
): Conversion {
    if (turn.messages[0] !== messageId) return NONE;
    if (part.type !== "text" || part.synthetic === true || part.ignored === true) return NONE;
    const sent = sentParts(state);
    if (sent.includes(partId)) return NONE;
    if (time === undefined) return invalid("text part has no time");
    remember(sent, partId);
    return emit(turn, row.id, [
        { type: "user_message", text: part.text, timestamp: timestamp(time) },
    ]);
}
