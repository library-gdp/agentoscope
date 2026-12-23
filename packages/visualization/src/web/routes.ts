import type { SessionRef } from "@agentoscope/core";

/** Session Graph를 여는 hash입니다. */
export function sessionHash(ref: SessionRef): string {
    return `#/session/${encodeURIComponent(ref.agentKind)}/${encodeURIComponent(ref.sessionId)}`;
}

export function parseSessionHash(hash: string): SessionRef | undefined {
    const match = /^#\/session\/([^/]+)\/([^/]+)$/.exec(hash);
    if (match === null) return undefined;
    try {
        return {
            agentKind: decodeURIComponent(match[1] ?? ""),
            sessionId: decodeURIComponent(match[2] ?? ""),
        };
    } catch {
        return undefined;
    }
}

export const PROJECT_PAGE_SIZES: readonly number[] = [5, 10, 25, 50];
const DEFAULT_PROJECT_PAGE_SIZE = 10;

export interface ProjectRoute {
    readonly id: string;
    readonly page: number;
    readonly pageSize: number;
}

export function projectHash(id: string, page = 1, pageSize = DEFAULT_PROJECT_PAGE_SIZE): string {
    return `#/project/${encodeURIComponent(id)}?page=${page}&pageSize=${pageSize}`;
}

export function parseProjectHash(hash: string): ProjectRoute | undefined {
    const match = /^#\/project\/([^/?]+)(?:\?(.*))?$/.exec(hash);
    const id = match?.[1];
    if (id === undefined) return undefined;
    const params = new URLSearchParams(match?.[2]);
    const pageSize = Number(params.get("pageSize"));
    const size = PROJECT_PAGE_SIZES.includes(pageSize) ? pageSize : DEFAULT_PROJECT_PAGE_SIZE;
    const page = Number(params.get("page"));
    try {
        return {
            id: decodeURIComponent(id),
            page: Number.isSafeInteger(page) && page > 0 && (page - 1) * size < 1e9 ? page : 1,
            pageSize: size,
        };
    } catch {
        return undefined;
    }
}
