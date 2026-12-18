/**
 * 테스트용 OpenCode 1.19.x DB입니다. docs/003.reference/003.OPENCODE_SESSION_LOG.md의 기록 순서대로
 * `event`, `event_sequence` 행을 한 트랜잭션씩 쓰고, OpenCode처럼 그 이벤트를 `session`, `message`, `part`에 투영합니다.
 * 스키마는 opencode-schema.sql(실제 DB의 DDL)을 씁니다.
 */

import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const BASE_TIME = 1_793_194_597_000;

const SCHEMA = readFileSync(join(import.meta.dir, "opencode-schema.sql"), "utf8");

export interface ToolCall {
    readonly part: string;
    readonly call: string;
    readonly tool: string;
    readonly input: Record<string, unknown>;
    readonly output?: string;
    readonly error?: string;
    readonly metadata?: Record<string, unknown>;
}

type Json = Record<string, unknown>;

function without(object: Json, keys: readonly string[]): Json {
    const copy: Json = { ...object };
    for (const key of keys) delete copy[key];
    return copy;
}

export class FakeOpenCode {
    readonly db: Database;
    private counter = 0;
    private clock = BASE_TIME;

    constructor(readonly path: string) {
        this.db = new Database(path, { create: true });
        this.db.exec("PRAGMA journal_mode = WAL");
        this.db.exec(SCHEMA);
        this.db.exec(
            "INSERT OR IGNORE INTO project (id, worktree, time_created, time_updated, sandboxes) VALUES ('global', '/', 0, 0, '[]')",
        );
    }

    close(): void {
        this.db.close();
    }

    /** 다음 시각(밀리초)입니다. 기록할 때마다 1초씩 늘어납니다. */
    tick(): number {
        this.clock += 1000;
        return this.clock;
    }

    /** 이벤트 하나를 OpenCode처럼 한 트랜잭션으로 쓰고 투영합니다. 쓴 행의 id를 돌려줍니다. */
    event(session: string, type: string, data: Record<string, unknown>): string {
        const id = `evt_${String(++this.counter).padStart(6, "0")}`;
        this.db.transaction(() => {
            const row = this.db
                .query<{ seq: number }, [string]>(
                    "SELECT seq FROM event_sequence WHERE aggregate_id = ?",
                )
                .get(session);
            const seq = row === null ? 0 : row.seq + 1;
            this.db
                .query(
                    "INSERT INTO event_sequence (aggregate_id, seq) VALUES (?, ?) ON CONFLICT DO UPDATE SET seq = excluded.seq",
                )
                .run(session, seq);
            const payload = { sessionID: session, ...data };
            this.db
                .query(
                    "INSERT INTO event (id, aggregate_id, seq, type, data) VALUES (?, ?, ?, ?, ?)",
                )
                .run(id, session, seq, type, JSON.stringify(payload));
            this.project(type, payload);
        })();
        return id;
    }

    /** 이벤트를 session, message, part 테이블에 투영합니다. 같은 id의 행은 제자리에서 갱신합니다. */
    private project(type: string, data: Json): void {
        if (type === "session.created.1" || type === "session.updated.1") {
            const info = data.info as Json;
            const id = info.id as string;
            const time = (info.time as Json | undefined)?.created ?? this.clock;
            if (type === "session.created.1") {
                this.db
                    .query(
                        `INSERT INTO session (id, project_id, parent_id, slug, directory, title, version, time_created, time_updated)
                         VALUES (?, 'global', ?, ?, ?, ?, '1.19.5', ?, ?)`,
                    )
                    .run(
                        id,
                        (info.parentID as string | undefined) ?? null,
                        `slug-${id}`,
                        info.directory as string,
                        (info.title as string | undefined) ?? "",
                        time as number,
                        time as number,
                    );
            } else if (info.title !== undefined) {
                this.db
                    .query("UPDATE session SET title = ?, time_updated = ? WHERE id = ?")
                    .run(info.title as string, this.clock, id);
            }
            return;
        }
        if (type === "message.updated.1") {
            const info = data.info as Json;
            // message 행의 time_created는 처음 쓴 시각입니다. OpenCode가 session의 message를 이 열과 id 순으로 읽습니다.
            this.db
                .query(
                    `INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)
                     ON CONFLICT (id) DO UPDATE SET data = excluded.data, time_updated = excluded.time_updated`,
                )
                .run(
                    info.id as string,
                    data.sessionID as string,
                    this.clock,
                    this.clock,
                    JSON.stringify(without(info, ["id", "sessionID"])),
                );
            return;
        }
        if (type === "message.part.updated.1") {
            const part = data.part as Json;
            this.db
                .query(
                    `INSERT INTO part (id, message_id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?)
                     ON CONFLICT (id) DO UPDATE SET data = excluded.data, time_updated = excluded.time_updated`,
                )
                .run(
                    part.id as string,
                    part.messageID as string,
                    part.sessionID as string,
                    this.clock,
                    this.clock,
                    JSON.stringify(without(part, ["id", "sessionID", "messageID"])),
                );
        }
    }

    session(id: string, options: { parent?: string; directory?: string } = {}): string {
        const directory = options.directory ?? "/work/project";
        return this.event(id, "session.created.1", {
            info: {
                id,
                directory,
                ...(options.parent ? { parentID: options.parent } : {}),
                time: { created: this.tick() },
            },
        });
    }

    /** session의 제목을 OpenCode처럼 바꾸고 `session.updated.1`을 기록합니다. */
    rename(id: string, title: string): string {
        return this.event(id, "session.updated.1", { info: { id, title } });
    }

    /** session과 그 이벤트, 투영한 행을 지웁니다. */
    deleteSession(id: string): void {
        this.db.transaction(() => {
            this.db.query("DELETE FROM part WHERE session_id = ?").run(id);
            this.db.query("DELETE FROM message WHERE session_id = ?").run(id);
            this.db.query("DELETE FROM event_sequence WHERE aggregate_id = ?").run(id);
            this.db.query("DELETE FROM event WHERE aggregate_id = ?").run(id);
            this.db.query("DELETE FROM session WHERE id = ?").run(id);
        })();
    }

    userMessage(session: string, message: string): string {
        return this.event(session, "message.updated.1", {
            info: { id: message, sessionID: session, role: "user", time: { created: this.tick() } },
        });
    }

    part(session: string, part: Record<string, unknown>): string {
        return this.event(session, "message.part.updated.1", {
            part: { sessionID: session, ...part },
            time: this.tick(),
        });
    }

    /** 사용자 입력입니다. user message와 text part를 기록하고, text part 행의 id를 돌려줍니다. */
    user(
        session: string,
        message: string,
        text: string,
        options: { synthetic?: boolean } = {},
    ): string {
        this.userMessage(session, message);
        return this.part(session, {
            id: `prt_${message}_text`,
            messageID: message,
            type: "text",
            text,
            ...(options.synthetic ? { synthetic: true } : {}),
        });
    }

    assistantInfo(
        session: string,
        message: string,
        parent: string,
        extra: Record<string, unknown> = {},
    ): Record<string, unknown> {
        return {
            id: message,
            sessionID: session,
            role: "assistant",
            parentID: parent,
            modelID: "model-1",
            providerID: "provider",
            mode: "build",
            agent: "build",
            // 실 DB에서 message 행의 time_created는 info.time.created와 같습니다(20/20). 그래서 지금 시각을 씁니다.
            time: { created: this.clock },
            ...extra,
        };
    }

    /** assistant message를 만듭니다. */
    assistant(
        session: string,
        message: string,
        parent: string,
        extra: Record<string, unknown> = {},
    ): string {
        return this.event(session, "message.updated.1", {
            info: this.assistantInfo(session, message, parent, extra),
        });
    }

    stepStart(session: string, message: string, part = `prt_${message}_start`): string {
        return this.part(session, { id: part, messageID: message, type: "step-start" });
    }

    /** text나 reasoning part를 시작과 끝 두 번 기록합니다. 끝 행의 id를 돌려줍니다. */
    text(
        session: string,
        message: string,
        part: string,
        text: string,
        type: "text" | "reasoning" = "text",
    ): string {
        const start = this.tick();
        this.part(session, { id: part, messageID: message, type, text: "", time: { start } });
        return this.part(session, {
            id: part,
            messageID: message,
            type,
            text,
            time: { start, end: this.tick() },
        });
    }

    toolPending(session: string, message: string, call: ToolCall): string {
        this.part(session, {
            id: call.part,
            messageID: message,
            type: "tool",
            callID: call.call,
            tool: call.tool,
            state: { status: "pending", input: {}, raw: "" },
        });
        return this.part(session, {
            id: call.part,
            messageID: message,
            type: "tool",
            callID: call.call,
            tool: call.tool,
            state: { status: "running", input: call.input, time: { start: BASE_TIME } },
        });
    }

    toolDone(session: string, message: string, call: ToolCall): string {
        const end = this.tick();
        return this.part(session, {
            id: call.part,
            messageID: message,
            type: "tool",
            callID: call.call,
            tool: call.tool,
            state:
                call.error === undefined
                    ? {
                          status: "completed",
                          input: call.input,
                          output: call.output ?? "",
                          title: call.tool,
                          metadata: call.metadata ?? {},
                          time: { start: BASE_TIME, end },
                      }
                    : {
                          status: "error",
                          input: call.input,
                          error: call.error,
                          ...(call.metadata ? { metadata: call.metadata } : {}),
                          time: { start: BASE_TIME, end },
                      },
        });
    }

    tool(session: string, message: string, call: ToolCall): string {
        this.toolPending(session, message, call);
        return this.toolDone(session, message, call);
    }

    stepFinish(
        session: string,
        message: string,
        reason: string,
        tokens: Record<string, unknown> = {
            total: 120,
            input: 100,
            output: 15,
            reasoning: 5,
            cache: { read: 30, write: 0 },
        },
    ): string {
        return this.part(session, {
            id: `prt_${message}_finish_${this.counter}`,
            messageID: message,
            type: "step-finish",
            reason,
            cost: 0,
            tokens,
        });
    }

    /** step이 끝난 뒤 assistant message에 finish와 time.completed를 채웁니다. */
    complete(
        session: string,
        message: string,
        parent: string,
        finish: string,
        extra: Record<string, unknown> = {},
    ): string {
        // OpenCode는 message를 갱신할 때 처음 쓴 속성(summary 등)을 유지하므로 extra로 그대로 넘깁니다.
        this.event(session, "message.updated.1", {
            info: this.assistantInfo(session, message, parent, { finish, ...extra }),
        });
        return this.event(session, "message.updated.1", {
            info: this.assistantInfo(session, message, parent, {
                finish,
                ...extra,
                time: { created: this.createdOf(message), completed: this.tick() },
            }),
        });
    }

    /** message 행에 처음 쓴 시각(time_created)입니다. 뒤의 갱신이 같은 값을 쓰도록 읽습니다. */
    private createdOf(message: string): number {
        const row = this.db
            .query<{ time_created: number }, [string]>(
                "SELECT time_created FROM message WHERE id = ?",
            )
            .get(message);
        return row?.time_created ?? this.clock;
    }

    /** assistant message에 error를 채웁니다. */
    fail(
        session: string,
        message: string,
        parent: string,
        error: Record<string, unknown>,
        extra: Record<string, unknown> = {},
    ): string {
        return this.event(session, "message.updated.1", {
            info: this.assistantInfo(session, message, parent, {
                error,
                time: { created: this.createdOf(message), completed: this.tick() },
                ...extra,
            }),
        });
    }

    /** LLM 호출 한 번을 OpenCode의 에이전트 루프 순서대로 기록합니다. step-finish 행의 id를 돌려줍니다. */
    step(
        session: string,
        message: string,
        parent: string,
        options: {
            text?: string;
            reasoning?: string;
            tools?: readonly ToolCall[];
            finish?: string;
        } = {},
    ): string {
        this.assistant(session, message, parent);
        this.stepStart(session, message);
        if (options.reasoning !== undefined) {
            this.text(session, message, `prt_${message}_reasoning`, options.reasoning, "reasoning");
        }
        if (options.text !== undefined) {
            this.text(session, message, `prt_${message}_text`, options.text);
        }
        for (const call of options.tools ?? []) this.toolPending(session, message, call);
        for (const call of options.tools ?? []) this.toolDone(session, message, call);
        const finish = options.finish ?? ((options.tools?.length ?? 0) > 0 ? "tool-calls" : "stop");
        const id = this.stepFinish(session, message, finish);
        this.complete(session, message, parent, finish);
        return id;
    }
}
