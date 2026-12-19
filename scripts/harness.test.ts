import { expect, test } from "bun:test";

test("Claude Code and Codex harness files are in sync", () => {
    const result = Bun.spawnSync([process.execPath, "scripts/harness.ts"], {
        cwd: `${import.meta.dir}/..`,
        stderr: "inherit",
    });
    expect(result.exitCode).toBe(0);
});
