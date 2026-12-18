/**
 * 전체 파이프라인 대사에 쓰는 합성 OpenCode DB입니다. 한 DB에 다음을 담습니다.
 * - 정상 Turn: tool 호출(completed, error 상태 둘 다), reasoning과 text, 여러 step의 loop
 * - Subagent: `task` tool로 띄운 child session(parentID 있음)
 * - 자동 compaction: compaction part, summary message, tail_start_id, synthetic 이어가기 user message
 * - 오류로 끝난 Turn: APIError message(step 하나, reason error)
 * - 중단된 Turn: MessageAbortedError, 중단된 tool(error, interrupted)
 * - 강제 종료된 Turn: 끝나지 않은 tool과 time.completed 없는 message, 글만 남은 강제 종료 Turn
 * - text part가 두 개인 user message
 *
 * 기록 순서는 docs/003.reference/003.OPENCODE_SESSION_LOG.md의 동작별 순서를 따릅니다.
 */

import { FakeOpenCode } from "./opencode-db";

export const SCENARIO_MAIN = "ses_main";
export const SCENARIO_SUBAGENT = "ses_explore";

/** 합성 DB를 path에 만들고 연 FakeOpenCode를 돌려줍니다. 호출한 쪽이 close합니다. */
export function writeScenario(path: string): FakeOpenCode {
    const oc = new FakeOpenCode(path);
    const S = SCENARIO_MAIN;
    oc.session(S);
    oc.rename(S, "Scenario session");

    // 정상 Turn: tool 두 개가 completed, reasoning과 text가 있고 loop가 두 번 돕니다.
    oc.user(S, "msg_u1", "Look at the repo");
    oc.step(S, "msg_a1", "msg_u1", {
        reasoning: "Plan the reading",
        tools: [
            {
                part: "prt_read1",
                call: "call_read1",
                tool: "read",
                input: { filePath: "/work/project/README.md" },
                output: "# Project",
            },
            {
                part: "prt_glob1",
                call: "call_glob1",
                tool: "glob",
                input: { pattern: "**/*.ts" },
                output: "a.ts",
            },
        ],
    });
    oc.step(S, "msg_a2", "msg_u1", { text: "The repo is a monitor." });

    // 정상 Turn: completed tool과 error tool(권한 거절)이 함께 있습니다.
    oc.user(S, "msg_u2", "Run the tests and fix the config");
    oc.step(S, "msg_a3", "msg_u2", {
        tools: [
            {
                part: "prt_bash1",
                call: "call_bash1",
                tool: "bash",
                input: { command: "bun test" },
                output: "12 passed",
            },
            {
                part: "prt_edit1",
                call: "call_edit1",
                tool: "edit",
                input: { filePath: "/work/project/config.toml", oldString: "a", newString: "b" },
                error: "The user rejected permission to use this specific tool call.",
            },
        ],
    });
    oc.step(S, "msg_a4", "msg_u2", { text: "Tests pass; the edit was rejected." });

    // Subagent: 부모 session의 task tool이 child session을 띄우고, 그 결과를 받아 이어 갑니다.
    oc.user(S, "msg_u3", "Summarize the auth module");
    oc.assistant(S, "msg_a5", "msg_u3");
    oc.stepStart(S, "msg_a5");
    const task = {
        part: "prt_task1",
        call: "call_task1",
        tool: "task",
        input: {
            description: "explore auth",
            prompt: "Read the auth module",
            subagent_type: "explore",
        },
        output: `<task id="${SCENARIO_SUBAGENT}" state="completed">\n<task_result>\nAuth issues tokens.\n</task_result>\n</task>`,
        metadata: { sessionId: SCENARIO_SUBAGENT, parentSessionId: S },
    };
    oc.toolPending(S, "msg_a5", task);
    oc.session(SCENARIO_SUBAGENT, { parent: S });
    oc.user(SCENARIO_SUBAGENT, "msg_x1", "Read the auth module");
    oc.step(SCENARIO_SUBAGENT, "msg_x2", "msg_x1", {
        tools: [
            {
                part: "prt_read2",
                call: "call_read2",
                tool: "read",
                input: { filePath: "/work/project/auth.ts" },
                output: "export const token = 1;",
            },
        ],
    });
    oc.step(SCENARIO_SUBAGENT, "msg_x3", "msg_x1", { text: "Auth uses tokens." });
    oc.toolDone(S, "msg_a5", task);
    oc.stepFinish(S, "msg_a5", "tool-calls");
    oc.complete(S, "msg_a5", "msg_u3", "tool-calls");
    oc.step(S, "msg_a6", "msg_u3", { text: "The auth module issues tokens." });

    // 자동 compaction: compaction user message, summary message, tail_start_id, 이어가기 user message.
    oc.userMessage(S, "msg_u4");
    oc.part(S, {
        id: "prt_u4_compaction",
        messageID: "msg_u4",
        type: "compaction",
        auto: true,
        overflow: false,
    });
    oc.assistant(S, "msg_c1", "msg_u4", { agent: "compaction", mode: "compaction", summary: true });
    oc.stepStart(S, "msg_c1");
    oc.text(S, "msg_c1", "prt_c1_text", "Summary: the user asked about the auth module.");
    oc.stepFinish(S, "msg_c1", "stop");
    oc.complete(S, "msg_c1", "msg_u4", "stop", { summary: true });
    oc.part(S, {
        id: "prt_u4_compaction",
        messageID: "msg_u4",
        type: "compaction",
        auto: true,
        overflow: false,
        tail_start_id: "msg_a6",
    });
    oc.user(
        S,
        "msg_u5",
        "Continue if you have next steps, or stop and ask for clarification if you are unsure how to proceed.",
        { synthetic: true },
    );
    oc.step(S, "msg_a7", "msg_u5", { text: "Continuing with the next step." });

    // 오류로 끝난 Turn: assistant message 하나에 step-start와 step-finish가 하나씩이고, step이 오류 reason으로 끝납니다.
    // 실 DB의 assistant message는 모두 step이 하나였습니다(docs/003.reference/003.OPENCODE_SESSION_LOG.md).
    oc.user(S, "msg_u6", "Refactor everything");
    oc.assistant(S, "msg_e1", "msg_u6");
    oc.stepStart(S, "msg_e1");
    oc.tool(S, "msg_e1", {
        part: "prt_e1_read",
        call: "call_e1_read",
        tool: "read",
        input: { filePath: "/work/project/src/a.ts" },
        output: "export const a = 1;",
    });
    oc.text(S, "msg_e1", "prt_e1_text2", "Let me rewrite the module");
    oc.stepFinish(S, "msg_e1", "error");
    oc.fail(S, "msg_e1", "msg_u6", {
        name: "APIError",
        data: { message: "Rate limit exceeded", statusCode: 429, isRetryable: true },
    });

    // 중단된 Turn: 끝나지 않은 tool은 error(interrupted)로, message는 MessageAbortedError로 끝납니다.
    oc.user(S, "msg_u7", "Stop that and list files");
    oc.assistant(S, "msg_b1", "msg_u7");
    oc.stepStart(S, "msg_b1");
    oc.text(S, "msg_b1", "prt_b1_text", "Listing the fi");
    const bash = {
        part: "prt_b1_bash",
        call: "call_b1_bash",
        tool: "bash",
        input: { command: "ls -la" },
        error: "Tool execution aborted",
        metadata: { interrupted: true },
    };
    oc.toolPending(S, "msg_b1", bash);
    oc.toolDone(S, "msg_b1", bash);
    oc.fail(S, "msg_b1", "msg_u7", { name: "MessageAbortedError", data: { message: "aborted" } });

    // 강제 종료된 Turn: 끝 표시가 없는 text와 tool, time.completed가 없는 message가 남습니다.
    oc.user(S, "msg_u8", "Run the long migration");
    oc.assistant(S, "msg_d1", "msg_u8");
    oc.stepStart(S, "msg_d1");
    oc.part(S, {
        id: "prt_d1_text",
        messageID: "msg_d1",
        type: "text",
        text: "Starting the migration",
        time: { start: 1 },
    });
    oc.toolPending(S, "msg_d1", {
        part: "prt_d1_bash",
        call: "call_d1_bash",
        tool: "bash",
        input: { command: "make migrate" },
    });

    // 강제 종료된 Turn(글만): tool 없이 글만 남고 끝 표시가 없습니다. 다음 Turn이 시작되므로 completed가 되면 안 됩니다.
    // msg_d1과 달리 대기 중인 tool이 없어서, 끝 표시가 없다는 사실만으로 Turn이 끝나지 않았음을 드러내야 합니다.
    oc.user(S, "msg_u10", "Explain the schema");
    oc.assistant(S, "msg_d2", "msg_u10");
    oc.stepStart(S, "msg_d2");
    oc.part(S, {
        id: "prt_d2_text",
        messageID: "msg_d2",
        type: "text",
        text: "The schema has three tables and",
        time: { start: 1 },
    });

    // text part가 두 개인 user message와 그 응답입니다.
    oc.userMessage(S, "msg_u9");
    oc.part(S, {
        id: "prt_u9_text1",
        messageID: "msg_u9",
        type: "text",
        text: "First part of the request.",
    });
    oc.part(S, {
        id: "prt_u9_text2",
        messageID: "msg_u9",
        type: "text",
        text: "Second part with details.",
    });
    oc.step(S, "msg_a9", "msg_u9", { text: "Got both parts." });

    return oc;
}
