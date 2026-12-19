import { deepStrictEqual } from "node:assert";
import { execFileSync } from "node:child_process";
import {
    copyFileSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    readlinkSync,
    symlinkSync,
    unlinkSync,
} from "node:fs";
import { dirname, relative } from "node:path";

const sync = process.argv.includes("--sync");

function mismatch(path: string) {
    console.error(`하네스 원본과 일치하지 않습니다: ${path}`);
    process.exitCode = 1;
}

function copy(source: string, target: string) {
    const stat = lstatSync(target, { throwIfNoEntry: false });
    if (stat && !stat.isFile()) return mismatch(target);
    if (stat && readFileSync(source).equals(readFileSync(target))) return;
    if (!sync) return mismatch(target);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
}

function link(source: string, target: string) {
    const expected = relative(dirname(target), source);
    const stat = lstatSync(target, { throwIfNoEntry: false });
    if (stat && !stat.isSymbolicLink()) return mismatch(target);
    if (stat && readlinkSync(target) === expected) return;
    if (!sync) return mismatch(target);
    mkdirSync(dirname(target), { recursive: true });
    if (stat) unlinkSync(target);
    symlinkSync(expected, target, "dir");
}

const files = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    { encoding: "utf8" },
)
    .split("\0")
    .filter((path) => path && existsSync(path));
for (const path of files) {
    if (path.endsWith("/AGENTS.md")) copy(path, `${dirname(path)}/CLAUDE.md`);
    if (path.endsWith("/CLAUDE.md") && !existsSync(`${dirname(path)}/AGENTS.md`)) mismatch(path);
    if (path.startsWith(".agents/rules/") && path.endsWith(".md"))
        copy(path, path.replace(".agents/", ".claude/"));
    if (
        path.startsWith(".claude/rules/") &&
        path.endsWith(".md") &&
        !existsSync(path.replace(".claude/", ".agents/"))
    )
        mismatch(path);
}

for (const name of readdirSync(".agents/skills")) {
    const source = `.agents/skills/${name}`;
    if (!existsSync(`${source}/SKILL.md`)) mismatch(source);
    else link(source, `.claude/skills/${name}`);
}
for (const name of readdirSync(".claude/skills")) {
    if (!existsSync(`.agents/skills/${name}`)) mismatch(`.claude/skills/${name}`);
}

const claude = JSON.parse(readFileSync(".mcp.json", "utf8"));
const codex = Bun.TOML.parse(readFileSync(".codex/config.toml", "utf8")) as {
    mcp_servers: Record<string, unknown>;
};
deepStrictEqual(codex.mcp_servers.playwright, claude.mcpServers.playwright);
