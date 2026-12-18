/**
 * Visualization E2E 확인에 쓰는 합성 OpenCode 1.19.x DB를 만듭니다.
 * 실제 OpenCode의 기록이나 사용자의 데이터를 쓰지 않으므로, 이 DB로 찍은 스크린샷은 공개해도 됩니다.
 *
 * 사용법: bun scripts/e2e/seed-opencode-db.ts <DB 파일 경로>
 */

import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";
import { FakeOpenCode, type ToolCall } from "../../packages/plugin-opencode/test/opencode-db";

/** 만드는 Session의 수입니다. serve.ts가 이 수만큼 수집될 때까지 기다립니다. */
export const SEEDED_SESSIONS = 2;

interface Usage {
    readonly input: number;
    readonly output: number;
    readonly reasoning?: number;
    readonly cacheRead?: number;
}

interface LlmCallOptions {
    readonly reasoning?: string;
    readonly text?: string;
    readonly tools?: readonly ToolCall[];
    /** Tool Call이 실행되는 동안 기록할 것입니다. Subagent를 띄운 task Tool Call에 씁니다. */
    readonly whileToolsRun?: () => void;
}

/**
 * LLM Call 한 번을 OpenCode의 기록 순서대로 기록합니다. FakeOpenCode.step과 같지만,
 * Token 사용량을 고르고 assistant message와 Tool Call의 시각을 기록한 순서대로 채웁니다.
 * (FakeOpenCode는 이 시각을 BASE_TIME으로 고정하므로 화면의 시간이 실제와 다르게 보입니다.)
 */
function llmCall(
    opencode: FakeOpenCode,
    session: string,
    message: string,
    parent: string,
    usage: Usage,
    options: LlmCallOptions = {},
): void {
    const created = opencode.tick();
    const info = (extra: Record<string, unknown>) =>
        opencode.event(session, "message.updated.1", {
            info: opencode.assistantInfo(session, message, parent, extra),
        });
    info({ time: { created } });
    opencode.stepStart(session, message);
    if (options.reasoning !== undefined) {
        opencode.text(session, message, `prt_${message}_reasoning`, options.reasoning, "reasoning");
    }
    if (options.text !== undefined) {
        opencode.text(session, message, `prt_${message}_text`, options.text);
    }
    const tools = options.tools ?? [];
    const started = new Map<ToolCall, number>();
    for (const call of tools) {
        const base = { id: call.part, messageID: message, type: "tool", callID: call.call };
        opencode.part(session, {
            ...base,
            tool: call.tool,
            state: { status: "pending", input: {}, raw: "" },
        });
        const start = opencode.tick();
        started.set(call, start);
        opencode.part(session, {
            ...base,
            tool: call.tool,
            state: { status: "running", input: call.input, time: { start } },
        });
    }
    options.whileToolsRun?.();
    for (const call of tools) {
        const time = { start: started.get(call), end: opencode.tick() };
        opencode.part(session, {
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
                          time,
                      }
                    : { status: "error", input: call.input, error: call.error, time },
        });
    }
    const finish = tools.length > 0 ? "tool-calls" : "stop";
    const reasoning = usage.reasoning ?? 0;
    opencode.stepFinish(session, message, finish, {
        total: usage.input + usage.output + reasoning,
        input: usage.input,
        output: usage.output,
        reasoning,
        cache: { read: usage.cacheRead ?? 0, write: 0 },
    });
    info({ finish, time: { created } });
    info({ finish, time: { created, completed: opencode.tick() } });
}

export function seed(path: string): void {
    const opencode = new FakeOpenCode(path);
    try {
        seedMainSession(opencode);
        seedOtherSession(opencode);
    } finally {
        opencode.close();
    }
}

/** Turn 셋, Tool Call, Subagent, 실패한 Tool Call이 있는 Session입니다. */
function seedMainSession(opencode: FakeOpenCode): void {
    const s = "ses_e2e_main";
    opencode.session(s, { directory: "/work/todo-app" });

    // Turn 1: 파일을 읽고 고친 뒤 테스트를 돌립니다.
    opencode.user(s, "msg_e2e_u1", "Add a `done` flag to the Todo type and update the tests.");
    // OpenCode처럼 첫 사용자 입력 뒤에 만든 제목을 기록합니다. ses_e2e_other는 제목을 두지 않습니다.
    opencode.rename(s, "Add a done flag to Todo");
    llmCall(
        opencode,
        s,
        "msg_e2e_a1",
        "msg_e2e_u1",
        { input: 4200, output: 180, reasoning: 120 },
        {
            reasoning: "I should look at the Todo type before changing it.",
            tools: [
                {
                    part: "prt_e2e_read1",
                    call: "call_e2e_read1",
                    tool: "read",
                    input: { filePath: "/work/todo-app/src/todo.ts" },
                    output: "export interface Todo {\n    id: string;\n    title: string;\n}\n",
                },
            ],
        },
    );
    llmCall(
        opencode,
        s,
        "msg_e2e_a2",
        "msg_e2e_u1",
        { input: 4600, output: 420, cacheRead: 4000 },
        {
            text: "I'll add the field and run the tests.",
            tools: [
                {
                    part: "prt_e2e_edit1",
                    call: "call_e2e_edit1",
                    tool: "edit",
                    input: {
                        filePath: "/work/todo-app/src/todo.ts",
                        oldString: "    title: string;\n",
                        newString: "    title: string;\n    done: boolean;\n",
                    },
                    output: "Edit applied successfully.",
                },
                {
                    part: "prt_e2e_bash1",
                    call: "call_e2e_bash1",
                    tool: "bash",
                    input: { command: "bun test", description: "Run the tests" },
                    output: " 12 pass\n 0 fail\nRan 12 tests across 3 files.",
                },
            ],
        },
    );
    llmCall(
        opencode,
        s,
        "msg_e2e_a3",
        "msg_e2e_u1",
        { input: 5100, output: 95, cacheRead: 4500 },
        { text: "Added `done: boolean` to `Todo`. All 12 tests pass." },
    );

    // Turn 2: Subagent에게 조사를 맡깁니다.
    opencode.user(s, "msg_e2e_u2", "Find every place that creates a Todo.");
    const task: ToolCall = {
        part: "prt_e2e_task",
        call: "call_e2e_task",
        tool: "task",
        input: {
            description: "Find Todo constructors",
            prompt: "List every file and line that creates a Todo object.",
            subagent_type: "explore",
        },
        output: '<task id="ses_e2e_child" state="completed">\n<task_result>\nsrc/store.ts:14 and src/api.ts:31\n</task_result>\n</task>',
        metadata: { parentSessionId: s, sessionId: "ses_e2e_child" },
    };
    llmCall(
        opencode,
        s,
        "msg_e2e_a4",
        "msg_e2e_u2",
        { input: 5600, output: 100, cacheRead: 5000 },
        { tools: [task], whileToolsRun: () => seedSubagent(opencode) },
    );
    llmCall(
        opencode,
        s,
        "msg_e2e_a5",
        "msg_e2e_u2",
        { input: 5900, output: 140, cacheRead: 5600 },
        { text: "Todos are created in `src/store.ts:14` and `src/api.ts:31`." },
    );

    // Turn 3: 실패한 Tool Call 뒤에 다시 시도합니다.
    opencode.user(s, "msg_e2e_u3", "Run the linter.");
    llmCall(
        opencode,
        s,
        "msg_e2e_a6",
        "msg_e2e_u3",
        { input: 6200, output: 60, cacheRead: 5900 },
        {
            tools: [
                {
                    part: "prt_e2e_bash2",
                    call: "call_e2e_bash2",
                    tool: "bash",
                    input: { command: "bun run lnt", description: "Run the linter" },
                    error: 'error: Script not found "lnt"',
                },
            ],
        },
    );
    llmCall(
        opencode,
        s,
        "msg_e2e_a7",
        "msg_e2e_u3",
        { input: 6400, output: 70, cacheRead: 6200 },
        {
            tools: [
                {
                    part: "prt_e2e_bash3",
                    call: "call_e2e_bash3",
                    tool: "bash",
                    input: { command: "bun run lint", description: "Run the linter" },
                    output: "Checked 24 files in 41ms. No fixes applied.",
                },
            ],
        },
    );
    llmCall(
        opencode,
        s,
        "msg_e2e_a8",
        "msg_e2e_u3",
        { input: 6600, output: 40, cacheRead: 6400 },
        { text: "The linter reports no problems." },
    );
}

/** ses_e2e_main의 task Tool Call이 띄운 Subagent입니다. */
function seedSubagent(opencode: FakeOpenCode): void {
    const s = "ses_e2e_child";
    opencode.session(s, { parent: "ses_e2e_main", directory: "/work/todo-app" });
    opencode.user(s, "msg_e2e_c1", "List every file and line that creates a Todo object.");
    llmCall(
        opencode,
        s,
        "msg_e2e_c2",
        "msg_e2e_c1",
        { input: 1800, output: 60 },
        {
            tools: [
                {
                    part: "prt_e2e_grep",
                    call: "call_e2e_grep",
                    tool: "grep",
                    input: { pattern: "Todo = \\{|: Todo = ", path: "/work/todo-app/src" },
                    output: "src/store.ts:14\nsrc/api.ts:31",
                },
            ],
        },
    );
    llmCall(
        opencode,
        s,
        "msg_e2e_c3",
        "msg_e2e_c1",
        { input: 1900, output: 30 },
        { text: "src/store.ts:14 and src/api.ts:31" },
    );
}

/** 다른 작업 디렉터리의 짧은 Session입니다. Session 목록의 거르기를 확인할 때 씁니다. */
function seedOtherSession(opencode: FakeOpenCode): void {
    const s = "ses_e2e_other";
    opencode.session(s, { directory: "/work/blog" });
    opencode.user(s, "msg_e2e_o1", "Fix the typo in the README title.");
    llmCall(
        opencode,
        s,
        "msg_e2e_o2",
        "msg_e2e_o1",
        { input: 2100, output: 50 },
        {
            tools: [
                {
                    part: "prt_e2e_edit2",
                    call: "call_e2e_edit2",
                    tool: "edit",
                    input: {
                        filePath: "/work/blog/README.md",
                        oldString: "# Bolg",
                        newString: "# Blog",
                    },
                    output: "Edit applied successfully.",
                },
            ],
        },
    );
    llmCall(
        opencode,
        s,
        "msg_e2e_o3",
        "msg_e2e_o1",
        { input: 2200, output: 20 },
        { text: "Fixed the title." },
    );
}

if (import.meta.main) {
    const path = process.argv[2];
    if (path === undefined || !isAbsolute(path)) {
        console.error("usage: bun scripts/e2e/seed-opencode-db.ts <absolute DB path>");
        process.exit(2);
    }
    if (existsSync(path)) {
        console.error(`refusing to overwrite an existing file: ${path}`);
        process.exit(1);
    }
    seed(path);
}
