import { readFileSync, realpathSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

const localHost = hostname();

function stat(path: string) {
    return statSync(path, { throwIfNoEntry: false });
}

function readGitPath(path: string): string | undefined {
    const info = stat(path);
    if (!info?.isFile() || info.size > 4096) return undefined;
    return readFileSync(path, "utf8").trimEnd();
}

/** Git worktree마다 별도인 gitdir에서 저장소의 공통 디렉터리를 찾습니다. */
export function resolveProjectRoot(cwd: string, host: string | undefined): string | undefined {
    if (!isAbsolute(cwd) || (host !== undefined && host !== localHost)) return undefined;

    try {
        let directory = realpathSync(cwd);
        while (true) {
            const dotGit = join(directory, ".git");
            if (stat(dotGit)?.isDirectory()) return dirname(realpathSync(dotGit));
            const pointer = readGitPath(dotGit);
            if (pointer !== undefined) {
                if (!pointer.startsWith("gitdir: ")) return undefined;
                const gitDir = realpathSync(resolve(directory, pointer.slice("gitdir: ".length)));
                const commonPointer = readGitPath(join(gitDir, "commondir"));
                const common =
                    commonPointer === undefined
                        ? gitDir
                        : realpathSync(resolve(gitDir, commonPointer));
                return basename(common) === ".git" ? dirname(common) : common;
            }

            const parent = dirname(directory);
            if (directory === parent) return undefined;
            directory = parent;
        }
    } catch {
        // 옮기거나 지운 worktree, 접근할 수 없는 디렉터리는 기록된 cwd로 표시합니다.
        return undefined;
    }
}
