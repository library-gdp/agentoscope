/**
 * 합성 OpenCode DB(세 축인 Subagent, Compaction, 중단·오류·강제 종료 Turn을 모두 담음)를 전체 파이프라인
 * (Plugin → Daemon → Main Server → SQLite)으로 끝까지 수집하고, scripts/reconcile-opencode.ts로 대사합니다.
 * 핵심 축은 기대값이 0보다 커야 합니다. 알려진 누락과 초과는 KNOWN_GAPS와 KNOWN_EXTRAS에 적고, 그 밖의 누락과 초과는 실패입니다.
 */

import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { startDaemon } from "@agentoscope/daemon";
import { multisetDiff, type ReconcileReport, reconcile } from "../../../scripts/reconcile-opencode";
import { writeScenario } from "../../plugin-opencode/test/scenario";
import { cleanUp, start, temporaryDirectory } from "./support";

const savedDb = process.env.AGENTOSCOPE_OPENCODE_DB;

afterEach(() => {
    if (savedDb === undefined) delete process.env.AGENTOSCOPE_OPENCODE_DB;
    else process.env.AGENTOSCOPE_OPENCODE_DB = savedDb;
    cleanUp();
});

/** 기대값이 0보다 커야 하는 축입니다. 합성 DB가 이 축의 데이터를 담고 있다는 뜻입니다. */
const CORE_AXES = [
    "Agent 부모 관계",
    "Compaction",
    "중단·오류·강제 종료 Turn",
    "정상 종료 Turn(completed)",
    "LLM Call input 본문",
    "Tool Call 본문(인자·결과)",
    "Token Usage",
];

/**
 * 누락과 초과의 허용 목록입니다. 지금은 비어 있습니다. 끝 표시 없이 끝난 step(msg_d1)은 다음 message가 시작될 때
 * assistant_message로 넘기므로(convert.ts flushOpenStep) 누락이 없고, 오류 step(msg_e1)의 LLM Call은 한 번만 셉니다.
 * 여기에 항목을 넣으면 그 축의 누락이나 초과를 허용하는 것이므로, 새 누락이나 초과는 실패입니다.
 */
const KNOWN_GAPS: Readonly<Record<string, number>> = {};
const KNOWN_EXTRAS: Readonly<Record<string, number>> = {};

async function settle(dataFile: string, quietMs = 1500, timeoutMs = 30_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    let last = -1;
    let since = Date.now();
    while (Date.now() < deadline) {
        let count = -1;
        try {
            const db = new Database(dataFile, { readonly: true });
            try {
                count =
                    db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM event").get()
                        ?.count ?? -1;
            } finally {
                db.close();
            }
        } catch {
            count = -1;
        }
        if (count !== last) {
            last = count;
            since = Date.now();
        } else if (count > 0 && Date.now() - since >= quietMs) return;
        await Bun.sleep(100);
    }
    throw new Error("timed out while collecting");
}

function axis(report: ReconcileReport, name: string) {
    const found = report.axes.find((item) => item.axis === name);
    if (found === undefined) throw new Error(`no axis ${name}`);
    return found;
}

describe("multisetDiff keeps multiplicity", () => {
    test("two expected copies with one stored is one missing", () => {
        expect(multisetDiff(["a", "a"], ["a"])).toEqual({ missing: ["a"], extra: 0 });
    });
    test("one expected copy with two stored is one extra", () => {
        expect(multisetDiff(["a"], ["a", "a"])).toEqual({ missing: [], extra: 1 });
    });
});

describe("reconcile the synthetic OpenCode DB through the whole pipeline", () => {
    test("every axis is covered and only the known gaps remain", async () => {
        const directory = temporaryDirectory();
        const plugins = join(directory, "plugins");
        const build = await Bun.build({
            entrypoints: [join(import.meta.dir, "../../plugin-opencode/src/index.ts")],
            target: "bun",
            format: "esm",
            outdir: plugins,
            naming: "opencode.js",
        });
        expect(build.success).toBe(true);

        const opencodePath = join(directory, "opencode.db");
        writeScenario(opencodePath).close();
        const { server, dataFile } = await start(join(directory, "data", "agentoscope.db"));
        process.env.AGENTOSCOPE_OPENCODE_DB = opencodePath;
        const daemon = await startDaemon({
            stateDirectory: join(directory, "state"),
            pluginDirectory: plugins,
            plugins: ["opencode"],
            transport: server.receive,
            ackTimeoutMs: 10_000,
            retry: { count: 3, intervalMs: 10, maxIntervalMs: 100 },
            host: "box",
            logger: { info() {}, warn() {}, error() {} },
        });
        try {
            await settle(dataFile);
        } finally {
            await daemon.stop();
        }

        const report = reconcile(opencodePath, dataFile);
        for (const name of CORE_AXES) {
            expect({ axis: name, expected: axis(report, name).expected > 0 }).toEqual({
                axis: name,
                expected: true,
            });
        }
        for (const item of report.axes) {
            expect({ axis: item.axis, missing: item.missing }).toEqual({
                axis: item.axis,
                missing: KNOWN_GAPS[item.axis] ?? 0,
            });
            expect({ axis: item.axis, extra: item.extra }).toEqual({
                axis: item.axis,
                extra: KNOWN_EXTRAS[item.axis] ?? 0,
            });
        }
        expect(report.unmapped).toBe(0);

        // 글만 남고 끝 표시 없이 끊긴 Turn은 다음 Turn이 시작되었으므로 completed가 되면 안 됩니다. 축과 별도로 직접 확인합니다.
        const check = new Database(dataFile, { readonly: true });
        try {
            const row = check
                .query<{ status: string }, []>(
                    `SELECT t.status AS status FROM turn t
                     JOIN event e ON e.agent_pk = t.agent_pk AND e.turn_id = t.turn_id
                     WHERE e.type = 'user_message' AND e.body LIKE '%Explain the schema%'`,
                )
                .get();
            expect(row?.status).not.toBe("completed");
        } finally {
            check.close();
        }

        // 음성 대조: 자동 compaction 이벤트 하나를 지우면 Compaction 축이 누락을 잡아야 합니다.
        const copy = join(directory, "tampered.db");
        for (const suffix of ["", "-wal", "-shm"]) {
            if (existsSync(`${dataFile}${suffix}`))
                copyFileSync(`${dataFile}${suffix}`, `${copy}${suffix}`);
        }
        const tamper = new Database(copy);
        tamper.query("DELETE FROM event WHERE type = 'compaction'").run();
        tamper
            .query("DELETE FROM event WHERE type = 'tool_result' AND body LIKE '%call_glob1%'")
            .run();
        tamper.close();
        const tampered = reconcile(opencodePath, copy);
        expect(axis(tampered, "Compaction").missing).toBe(axis(report, "Compaction").expected);
        // 음성 대조: 도구 결과 하나를 지우면 LLM Call의 input 본문 축이 그 결과를 잡아야 합니다.
        expect(axis(tampered, "LLM Call input 본문").missing).toBeGreaterThan(
            axis(report, "LLM Call input 본문").missing,
        );
        // 음성 대조: 끝나지 않은 Turn의 status를 completed로 바꾸면 중단·오류·강제 종료 Turn 축이 누락을 잡아야 합니다.
        const statusCopy = join(directory, "status-tampered.db");
        for (const suffix of ["", "-wal", "-shm"]) {
            if (existsSync(`${dataFile}${suffix}`))
                copyFileSync(`${dataFile}${suffix}`, `${statusCopy}${suffix}`);
        }
        const flipped = new Database(statusCopy);
        flipped.query("UPDATE turn SET status = 'completed' WHERE status <> 'completed'").run();
        flipped.close();
        const flippedReport = reconcile(opencodePath, statusCopy);
        expect(axis(flippedReport, "중단·오류·강제 종료 Turn").missing).toBe(
            axis(report, "중단·오류·강제 종료 Turn").expected,
        );
        expect(axis(flippedReport, "정상 종료 Turn(completed)").extra).toBeGreaterThan(0);
    });
});
