/**
 * OpenCode DB 사본 하나를 agentoscope 전체 파이프라인(Plugin → Daemon → Main Server → SQLite)으로 끝까지 수집하고,
 * 그 결과를 scripts/reconcile-opencode.ts로 대사합니다.
 *
 * 원본 DB에는 쓰지 않습니다. 원본의 `opencode.db`, `opencode.db-wal`, `opencode.db-shm`을 임시 디렉터리로 복사해
 * AGENTOSCOPE_OPENCODE_DB로 가리키며, 임시 디렉터리는 끝난 뒤 지웁니다(`--keep`으로 남길 수 있습니다).
 *
 * 사용법:
 *   bun scripts/reconcile-opencode-pipeline.ts <원본 opencode.db 경로> [--no-build] [--keep] [--json]
 *
 * 수집이 끝났는지는 Main Server SQLite의 event 행 수가 QUIET_MS 동안 바뀌지 않는 것으로 판단합니다.
 * 본문은 출력하지 않으며, 대사 결과(건수와 식별자)만 출력합니다.
 */

import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { type ReconcileReport, reconcile, renderReport } from "./reconcile-opencode";

const root = join(import.meta.dir, "..");
const executable = join(root, "dist", "agentoscope");
const plugin = join(root, "dist", "plugins", "opencode.js");
const QUIET_MS = 8_000;
const TIMEOUT_MS = 10 * 60_000;

function fail(message: string): never {
    console.error(message);
    process.exit(1);
}

async function run(command: string[]): Promise<void> {
    const child = Bun.spawn(command, { cwd: root, stdout: "inherit", stderr: "inherit" });
    if ((await child.exited) !== 0) fail(`failed: ${command.join(" ")}`);
}

function eventCount(dataFile: string): number {
    if (!existsSync(dataFile)) return -1;
    const db = new Database(dataFile, { readonly: true });
    try {
        const row = db
            .query<{ count: number }, []>(
                "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'event'",
            )
            .get();
        if (row?.count !== 1) return -1;
        return (
            db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM event").get()?.count ?? 0
        );
    } catch {
        // WAL 쓰기 중에는 잠깐 읽지 못할 수 있습니다. 다음 주기에 다시 봅니다.
        return -1;
    } finally {
        db.close();
    }
}

const args = process.argv.slice(2);
const source = args.find((arg) => !arg.startsWith("--"));
if (source === undefined)
    fail(
        "usage: bun scripts/reconcile-opencode-pipeline.ts <opencode.db> [--no-build] [--keep] [--json]",
    );
const sourceDb = resolve(source);
if (!existsSync(sourceDb)) fail("the OpenCode database does not exist");
if (!args.includes("--no-build")) await run([process.execPath, "run", "build"]);
if (!existsSync(executable) || !existsSync(plugin)) fail("dist/ is missing; run bun run build");

const directory = await mkdtemp(join(tmpdir(), "agentoscope-reconcile-"));
const copy = join(directory, "opencode");
mkdirSync(copy);
const copied = join(copy, "opencode.db");
for (const suffix of ["", "-wal", "-shm"]) {
    const from = `${sourceDb}${suffix}`;
    if (existsSync(from)) copyFileSync(from, `${copied}${suffix}`);
}

const pluginDirectory = join(directory, "plugins");
mkdirSync(pluginDirectory);
copyFileSync(plugin, join(pluginDirectory, "opencode.js"));
const dataFile = join(directory, "agentoscope.db");
const config = join(directory, "config.toml");
writeFileSync(
    config,
    [
        "[main_server]",
        `data_file = ${JSON.stringify(dataFile)}`,
        "",
        "[daemon]",
        `state_directory = ${JSON.stringify(join(directory, "state"))}`,
        `plugin_directory = ${JSON.stringify(pluginDirectory)}`,
        'plugins = ["opencode"]',
        "",
        "[visualization]",
        "port = 0",
        "",
    ].join("\n"),
);

const log = Bun.file(join(directory, "app.log")).writer();
const child = Bun.spawn([executable, "run", "--config", config], {
    cwd: directory,
    env: { ...process.env, AGENTOSCOPE_OPENCODE_DB: copied },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
});
const drain = (stream: ReadableStream<Uint8Array>) =>
    (async () => {
        for await (const chunk of stream) log.write(chunk);
    })();
const draining = Promise.all([drain(child.stdout), drain(child.stderr)]);

const started = Date.now();
let last = -2;
let stableSince = Date.now();
let finished = false;
while (Date.now() - started < TIMEOUT_MS) {
    if (child.exitCode !== null)
        fail(`agentoscope exited with ${child.exitCode}; see ${join(directory, "app.log")}`);
    const count = eventCount(dataFile);
    if (count !== last) {
        last = count;
        stableSince = Date.now();
    } else if (count >= 0 && Date.now() - stableSince >= QUIET_MS) {
        finished = true;
        break;
    }
    await Bun.sleep(500);
}
child.kill("SIGTERM");
await child.exited;
await draining;
await log.end();
if (!finished) fail(`timed out; see ${join(directory, "app.log")}`);

let report: ReconcileReport;
try {
    report = reconcile(copied, dataFile);
} finally {
    if (!args.includes("--keep")) rmSync(directory, { recursive: true, force: true });
}
if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
else
    console.log(
        renderReport(report, {
            pipeline: basename(sourceDb),
            kept: args.includes("--keep") ? directory : undefined,
        }),
    );
process.exit(report.total === 0 && report.extra === 0 ? 0 : 2);
