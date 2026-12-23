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
export const SEEDED_SESSIONS = 7;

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

export function seed(
    path: string,
    todoDirectory = "/work/todo-app",
    todoWorktree = "/work/todo-app-worktree",
): void {
    const opencode = new FakeOpenCode(path);
    try {
        seedTodoSession(opencode, "tests", "Add tests for the Todo store", todoDirectory);
        seedTodoSession(opencode, "sort", "Sort completed Todos", todoWorktree);
        seedTodoSession(opencode, "filter", "Filter Todo items by status", todoDirectory);
        seedMainSession(opencode, todoDirectory);
        seedTodoSession(opencode, "shortcut", "Add a keyboard shortcut", todoWorktree);
        seedTodoSession(opencode, "empty", "Improve the empty state", todoDirectory);
        seedOtherSession(opencode);
    } finally {
        opencode.close();
    }
}

function seedTodoSession(opencode: FakeOpenCode, name: string, title: string, directory: string) {
    const session = `ses_e2e_todo_${name}`;
    const user = `msg_e2e_todo_${name}_user`;
    opencode.session(session, { directory });
    opencode.user(session, user, title);
    opencode.rename(session, title);
    llmCall(
        opencode,
        session,
        `msg_e2e_todo_${name}_answer`,
        user,
        { input: 200, output: 50 },
        {
            text: "Updated the Todo app and verified the change.",
        },
    );
}

/** Turn 여섯, Tool Call, Subagent(하나, 그리고 한꺼번에 띄운 셋), 실패한 Tool Call, Compaction, 중단된 Turn이 있는 Session입니다. */
function seedMainSession(opencode: FakeOpenCode, directory: string): void {
    const s = "ses_e2e_main";
    opencode.session(s, { directory });

    // Turn 1: Skill과 파일을 읽고 코드를 고친 뒤 테스트를 돌립니다.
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
            reasoning: "I should load the TypeScript style guide and inspect the Todo type.",
            tools: [
                {
                    part: "prt_e2e_skill",
                    call: "call_e2e_skill",
                    tool: "skill",
                    input: { name: "typescript-style" },
                    output: "# TypeScript Style\nKeep type changes small and update the matching tests.",
                },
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

    // Turn 4: 작업 도중 자동 compaction이 일어나 앞의 내용이 요약으로 바뀝니다.
    opencode.user(s, "msg_e2e_u4", "Rename `title` to `label` in the Todo type.");
    llmCall(
        opencode,
        s,
        "msg_e2e_a9",
        "msg_e2e_u4",
        { input: 42000, output: 210, cacheRead: 38000 },
        {
            tools: [
                {
                    part: "prt_e2e_grep2",
                    call: "call_e2e_grep2",
                    tool: "grep",
                    input: { pattern: "title", path: "/work/todo-app/src" },
                    output: "src/todo.ts:3\nsrc/store.ts:14\nsrc/api.ts:31",
                },
            ],
        },
    );
    opencode.userMessage(s, "msg_e2e_compact");
    opencode.part(s, {
        id: "prt_e2e_compact",
        messageID: "msg_e2e_compact",
        type: "compaction",
        auto: true,
    });
    opencode.assistant(s, "msg_e2e_summary", "msg_e2e_compact", {
        summary: true,
        mode: "compaction",
    });
    opencode.stepStart(s, "msg_e2e_summary");
    opencode.text(
        s,
        "msg_e2e_summary",
        "prt_e2e_summary",
        "So far: added `done` to Todo, found every place that creates one, and ran the linter.",
    );
    opencode.stepFinish(s, "msg_e2e_summary", "stop", {
        total: 9800,
        input: 9000,
        output: 800,
        reasoning: 0,
        cache: { read: 0, write: 0 },
    });
    opencode.user(s, "msg_e2e_continue", "Continue if you have next steps", { synthetic: true });
    llmCall(
        opencode,
        s,
        "msg_e2e_a10",
        "msg_e2e_continue",
        { input: 9600, output: 120, cacheRead: 9000 },
        { text: "Renamed `title` to `label` in `src/todo.ts`." },
    );

    // Turn 5: 한 LLM Call이 task Tool Call 셋으로 Subagent 셋을 한꺼번에 띄웁니다.
    opencode.user(s, "msg_e2e_u6", "Explore the repo with three subagents and summarize.");
    const explore = (directory: string, answer: string): ToolCall => ({
        part: `prt_e2e_task_${directory}`,
        call: `call_e2e_task_${directory}`,
        tool: "task",
        input: {
            description: `Explore the ${directory} directory`,
            prompt: `Describe what the ${directory} directory does.`,
            subagent_type: "explore",
        },
        output: `<task id="ses_e2e_${directory}" state="completed">\n<task_result>\n${answer}\n</task_result>\n</task>`,
        metadata: { parentSessionId: s, sessionId: `ses_e2e_${directory}` },
    });
    llmCall(
        opencode,
        s,
        "msg_e2e_a12",
        "msg_e2e_u6",
        { input: 19000, output: 260, cacheRead: 18000 },
        {
            tools: [
                explore("docs", "docs/ holds the design documents."),
                explore("src", "src/ holds the Todo store and API."),
                explore("tests", "tests/ holds 12 unit tests."),
            ],
            // 셋이 함께 일하므로 Subagent의 기록이 서로 엇갈려 남습니다.
            whileToolsRun: () =>
                interleave([
                    explorerSteps(opencode, "docs", "docs/ holds the design documents."),
                    explorerSteps(opencode, "src", "src/ holds the Todo store and API."),
                    explorerSteps(opencode, "tests", "tests/ holds 12 unit tests."),
                ]),
        },
    );
    llmCall(
        opencode,
        s,
        "msg_e2e_a13",
        "msg_e2e_u6",
        { input: 21000, output: 180, cacheRead: 19000 },
        { text: "docs/ is the design, src/ is the Todo store and API, tests/ has 12 unit tests." },
    );

    // Turn 6: 사용자가 Tool Call이 끝나기 전에 Turn을 중단합니다.
    opencode.user(s, "msg_e2e_u5", "Run the whole test suite.");
    opencode.assistant(s, "msg_e2e_a11", "msg_e2e_u5");
    opencode.stepStart(s, "msg_e2e_a11");
    opencode.text(s, "msg_e2e_a11", "prt_e2e_a11_text", "Running the full suite now.");
    opencode.tool(s, "msg_e2e_a11", {
        part: "prt_e2e_bash4",
        call: "call_e2e_bash4",
        tool: "bash",
        input: { command: "bun test --coverage", description: "Run the whole test suite" },
        error: "Tool execution aborted",
        metadata: { interrupted: true },
    });
    opencode.fail(s, "msg_e2e_a11", "msg_e2e_u5", {
        name: "MessageAbortedError",
        data: { message: "aborted" },
    });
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

/**
 * ses_e2e_main이 한 LLM Call로 함께 띄운 Subagent 하나의 기록을 단계로 나눠 돌려줍니다.
 * 셋이 동시에 일하므로 단계를 번갈아 실행해 기록이 서로 엇갈리게 합니다.
 */
function explorerSteps(
    opencode: FakeOpenCode,
    directory: string,
    answer: string,
): readonly (() => void)[] {
    const s = `ses_e2e_${directory}`;
    return [
        () => {
            opencode.session(s, { parent: "ses_e2e_main", directory: "/work/todo-app" });
            opencode.user(
                s,
                `msg_e2e_${directory}1`,
                `Describe what the ${directory} directory does.`,
            );
        },
        () =>
            llmCall(
                opencode,
                s,
                `msg_e2e_${directory}2`,
                `msg_e2e_${directory}1`,
                { input: 2400, output: 70 },
                {
                    tools: [
                        {
                            part: `prt_e2e_list_${directory}`,
                            call: `call_e2e_list_${directory}`,
                            tool: "list",
                            input: { path: `/work/todo-app/${directory}` },
                            output: answer,
                        },
                    ],
                },
            ),
        () =>
            llmCall(
                opencode,
                s,
                `msg_e2e_${directory}3`,
                `msg_e2e_${directory}1`,
                { input: 2600, output: 40 },
                { text: answer },
            ),
    ];
}

/** 여러 Subagent의 단계를 번갈아 실행합니다. 함께 일한 Subagent의 기록이 엇갈려 남습니다. */
function interleave(steps: readonly (readonly (() => void)[])[]): void {
    const longest = steps.reduce((max, list) => Math.max(max, list.length), 0);
    for (let index = 0; index < longest; index += 1) {
        for (const list of steps) list[index]?.();
    }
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
                    part: "prt_e2e_docs_lookup",
                    call: "call_e2e_docs_lookup",
                    tool: "mcp__docs__lookup",
                    input: { query: "README title" },
                    output: "The project name is Blog.",
                },
                {
                    part: "prt_e2e_issues_lookup",
                    call: "call_e2e_issues_lookup",
                    tool: "mcp_issues_lookup",
                    input: { query: "README title typo" },
                    output: "Issue 12 tracks the typo.",
                },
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
