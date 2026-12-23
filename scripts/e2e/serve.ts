/**
 * Visualization E2E 확인을 위해 빌드한 agentoscope를 사용자의 설정, 데이터와 떨어진 임시 디렉터리에서 실행합니다.
 * 수집 대상은 seed-opencode-db.ts가 만든 합성 OpenCode DB뿐입니다.
 *
 * 사용법:
 *   bun scripts/e2e/serve.ts start [--no-build]
 *       빌드하고 실행한 뒤, 합성 Session이 모두 수집되면 {"loginUrl", "pid", "directory"}를 한 줄 JSON으로 출력하고 끝납니다.
 *       agentoscope는 백그라운드에서 계속 실행됩니다.
 *   bun scripts/e2e/serve.ts stop <directory>
 *       start가 띄운 agentoscope를 멈추고 임시 디렉터리를 지웁니다.
 */

import {
    closeSync,
    copyFileSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    openSync,
    readFileSync,
} from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { SEEDED_SESSIONS, seed } from "./seed-opencode-db";

const root = join(import.meta.dir, "..", "..");
const executable = join(root, "dist", "agentoscope");
const plugin = join(root, "dist", "plugins", "opencode.js");
const DIRECTORY_PREFIX = "agentoscope-e2e-";
const READY_TIMEOUT_MS = 30_000;

function fail(message: string): never {
    console.error(message);
    process.exit(1);
}

async function run(command: string[]): Promise<string> {
    const child = Bun.spawn(command, { cwd: root, stdout: "pipe", stderr: "inherit" });
    const output = await new Response(child.stdout).text();
    if ((await child.exited) !== 0) fail(`failed: ${command.join(" ")}`);
    return output;
}

async function start(build: boolean): Promise<void> {
    if (build) await run([process.execPath, "run", "build"]);
    if (!existsSync(executable) || !existsSync(plugin)) fail("dist/ is missing; run bun run build");

    const directory = mkdtempSync(join(tmpdir(), DIRECTORY_PREFIX));
    const stateDirectory = join(directory, "state");
    const pluginDirectory = join(directory, "plugins");
    const config = join(directory, "config.toml");
    const opencodeDb = join(directory, "opencode", "opencode.db");
    mkdirSync(pluginDirectory, { recursive: true });
    mkdirSync(join(directory, "opencode"));
    copyFileSync(plugin, join(pluginDirectory, "opencode.js"));
    const todoDirectory = join(directory, "todo-app");
    const todoWorktree = join(directory, "todo-app-worktree");
    await run(["git", "init", "--quiet", todoDirectory]);
    await run([
        "git",
        "-C",
        todoDirectory,
        "-c",
        "user.name=E2E",
        "-c",
        "user.email=e2e@example.com",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        "commit",
        "--quiet",
        "--allow-empty",
        "-m",
        "Seed Todo project",
    ]);
    await run(["git", "-C", todoDirectory, "worktree", "add", "--quiet", "--detach", todoWorktree]);
    seed(opencodeDb, todoDirectory, todoWorktree);
    await writeFile(
        config,
        [
            "[main_server]",
            `data_file = ${JSON.stringify(join(directory, "agentoscope.db"))}`,
            "",
            "[daemon]",
            `state_directory = ${JSON.stringify(stateDirectory)}`,
            `plugin_directory = ${JSON.stringify(pluginDirectory)}`,
            'plugins = ["opencode"]',
            "",
            "[visualization]",
            "port = 0",
            "",
        ].join("\n"),
    );

    const log = openSync(join(directory, "app.log"), "a");
    const child = Bun.spawn([executable, "run", "--config", config], {
        cwd: directory,
        env: { ...process.env, AGENTOSCOPE_OPENCODE_DB: opencodeDb },
        stdin: "ignore",
        stdout: log,
        stderr: log,
    });
    closeSync(log);
    child.unref();
    await writeFile(join(directory, "app.pid"), `${child.pid}\n`);

    // 합성 Session이 모두 보이고 수집 결과가 더 바뀌지 않으면 준비된 것으로 봅니다.
    const deadline = Date.now() + READY_TIMEOUT_MS;
    let loginUrl: string | undefined;
    let previous: Snapshot | undefined;
    while (Date.now() < deadline) {
        if (child.exitCode !== null) {
            fail(`agentoscope exited with ${child.exitCode}; see ${join(directory, "app.log")}`);
        }
        loginUrl ??= await tryLoginUrl(config);
        if (loginUrl !== undefined) {
            const current = await snapshot(loginUrl);
            if (
                current.sessions >= SEEDED_SESSIONS &&
                previous !== undefined &&
                previous.text === current.text
            ) {
                console.log(JSON.stringify({ loginUrl, pid: child.pid, directory }));
                process.exit(0);
            }
            previous = current;
        }
        await Bun.sleep(1000);
    }
    child.kill();
    fail(`timed out waiting for the seeded sessions; see ${join(directory, "app.log")}`);
}

async function tryLoginUrl(config: string): Promise<string | undefined> {
    const child = Bun.spawn([executable, "url", "--config", config], {
        stdout: "pipe",
        stderr: "ignore",
    });
    const output = (await new Response(child.stdout).text()).trim();
    return (await child.exited) === 0 && output !== "" ? output : undefined;
}

interface Snapshot {
    readonly sessions: number;
    readonly text: string;
}

/** 로그인해 받은 쿠키로 Session 목록과 각 Session을 읽습니다. */
async function snapshot(loginUrl: string): Promise<Snapshot> {
    const login = await fetch(loginUrl, { redirect: "manual" });
    const cookie = login.headers.get("set-cookie")?.split(";")[0];
    if (cookie === undefined) return { sessions: 0, text: "" };
    const read = async (path: string) =>
        (await fetch(new URL(path, loginUrl), { headers: { cookie } })).text();
    const list = await read("/api/sessions");
    const sessions = JSON.parse(list) as { agentKind: string; sessionId: string }[];
    const details = await Promise.all(
        sessions.map((session) =>
            read(
                `/api/sessions/${encodeURIComponent(session.agentKind)}/${encodeURIComponent(session.sessionId)}`,
            ),
        ),
    );
    return { sessions: sessions.length, text: [list, ...details].join("\n") };
}

async function stop(directory: string | undefined): Promise<void> {
    if (directory === undefined || !basename(directory).startsWith(DIRECTORY_PREFIX)) {
        fail("usage: bun scripts/e2e/serve.ts stop <directory printed by start>");
    }
    const pidFile = join(directory, "app.pid");
    if (existsSync(pidFile)) {
        const pid = Number(readFileSync(pidFile, "utf8").trim());
        if (Number.isInteger(pid) && pid > 0) {
            try {
                process.kill(pid, "SIGTERM");
                const deadline = Date.now() + 10_000;
                while (Date.now() < deadline && isAlive(pid)) await Bun.sleep(100);
            } catch {
                // 이미 끝난 프로세스입니다.
            }
        }
    }
    await rm(directory, { recursive: true, force: true });
}

function isAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

const [command, ...rest] = process.argv.slice(2);
if (command === "start") await start(!rest.includes("--no-build"));
else if (command === "stop") await stop(rest[0]);
else fail("usage: bun scripts/e2e/serve.ts start [--no-build] | stop <directory>");
