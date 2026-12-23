/**
 * Session Graph의 Lane과 Node, Edge를 그리는 Rail입니다
 * (docs/001.model/009.VISUALIZATION.md의 Node, Edge, Lane).
 * 행마다 SVG 하나를 그립니다. 행의 높이는 모두 같고, Lane은 위아래 행으로 이어져 세로선이 됩니다.
 * Node는 종류마다 모양이 다르고, Spawn과 Return은 Lane 사이를 잇는 곡선입니다.
 */

/** Lane 사이의 가로 간격입니다. */
export const LANE_WIDTH = 22;
/** 행의 높이입니다. CSS의 `.row` 높이와 같아야 Lane이 행 사이에서 이어집니다. */
export const ROW_HEIGHT = 26;
/** Tool Call Node를 요청한 LLM Call의 Lane에서 오른쪽으로 내어 놓는 거리입니다. */
const TOOL_INDENT = 11;
/** Rail 오른쪽에 두는 여백입니다. */
const RAIL_PADDING = 10;

export type RailKind =
    | "turn"
    | "loading"
    | "llm_call"
    | "tool_call"
    | "spawn"
    | "return"
    | "compaction"
    | "interrupt"
    | "gap";

/** Rail을 그리는 데 필요한 행의 정보입니다. */
export interface RailRow {
    readonly kind: RailKind;
    /** 이 행이 놓인 Lane과 그 바깥 Lane의 Agent ID입니다. 마지막이 이 행의 Agent입니다. */
    readonly lanes: readonly string[];
    /** `lanes`와 같은 순서의 Lane 자리(왼쪽부터 0)입니다. 그때 열려 있는 Lane을 모두 담습니다. */
    readonly columns: readonly number[];
    /** 이 행의 Agent가 쓰는 Lane의 자리입니다. */
    readonly ownColumn: number;
    /** Spawn, Return 행에서 갈라지거나 합쳐지는 Subagent의 Agent ID입니다. */
    readonly branchAgentId?: string;
    /** 그 Subagent의 Lane 자리입니다. */
    readonly branchColumn?: number;
}

interface Segment {
    readonly x: number;
    readonly color: string;
    /** 위 행에서 이어지는 Lane입니다. 아니면 이 행의 Node에서 시작합니다. */
    readonly up: boolean;
    /** 아래 행으로 이어지는 Lane입니다. 아니면 이 행의 Node에서 끝납니다. */
    readonly down: boolean;
    readonly dashed: boolean;
}

/** Lane 사이를 잇는 곡선입니다. `laneX`가 Subagent의 Lane, `parentX`가 부모 Agent의 Lane입니다. */
interface Curve {
    readonly laneX: number;
    readonly parentX: number;
    readonly color: string;
}

export interface Rail {
    readonly kind: RailKind;
    readonly segments: readonly Segment[];
    readonly spawn?: Curve;
    readonly return?: Curve;
    /** 이 행의 Agent가 쓰는 Lane의 x입니다. */
    readonly ownX: number;
    /** Node를 그리는 x입니다. Tool Call만 Lane에서 오른쪽으로 내어 놓습니다. */
    readonly nodeX: number;
}

/** 행이 지나는 Lane입니다. 자리마다 그 자리에 있는 Agent ID를 담습니다. */
function laneStack(row: RailRow): ReadonlyMap<number, string> {
    const stack = new Map<number, string>();
    row.lanes.forEach((agentId, index) => {
        const column = row.columns[index];
        if (column !== undefined) stack.set(column, agentId);
    });
    // Spawn, Return 행은 갈라지거나 합쳐지는 Lane까지 지나갑니다.
    if (row.branchAgentId !== undefined && row.branchColumn !== undefined) {
        stack.set(row.branchColumn, row.branchAgentId);
    }
    return stack;
}

/**
 * 행마다 Rail을 만듭니다. Lane이 위아래 행으로 이어지는지는 이웃한 행의 같은 자리로 정합니다.
 * Rail의 너비는 모든 행에서 같아 Lane이 깊어져도 글과 Token 열의 자리가 흔들리지 않습니다.
 */
export function buildRails(
    rows: readonly RailRow[],
    color: (agentId: string) => string,
): { readonly rails: readonly Rail[]; readonly width: number } {
    const stacks = rows.map(laneStack);
    const depth = stacks.reduce(
        (max, stack) => Math.max(max, ...[...stack.keys()].map((column) => column + 1)),
        1,
    );
    const laneX = (column: number) => column * LANE_WIDTH + LANE_WIDTH / 2;
    const width = (depth - 1) * LANE_WIDTH + TOOL_INDENT + RAIL_PADDING + LANE_WIDTH / 2;

    const rails = rows.map((row, index) => {
        const stack = stacks[index] ?? new Map<number, string>();
        const previous = stacks[index - 1] ?? new Map<number, string>();
        const next = stacks[index + 1] ?? new Map<number, string>();
        const ownColumn = row.ownColumn;
        const segments: Segment[] = [];
        for (const [column, agentId] of [...stack].sort((a, b) => a[0] - b[0])) {
            // 갈라지거나 합쳐지는 Lane은 세로선이 아니라 곡선으로 그립니다.
            if (row.branchAgentId !== undefined && column === row.branchColumn) continue;
            segments.push({
                x: laneX(column),
                color: color(agentId),
                up: previous.get(column) === agentId,
                down: next.get(column) === agentId,
                dashed: row.kind === "gap" && column === ownColumn,
            });
        }
        const curve: Curve | undefined =
            row.branchAgentId === undefined || row.branchColumn === undefined
                ? undefined
                : {
                      laneX: laneX(row.branchColumn),
                      parentX: laneX(ownColumn),
                      color: color(row.branchAgentId),
                  };
        return {
            kind: row.kind,
            segments,
            ...(row.kind === "spawn" && curve !== undefined ? { spawn: curve } : {}),
            ...(row.kind === "return" && curve !== undefined ? { return: curve } : {}),
            ownX: laneX(ownColumn),
            nodeX: row.kind === "tool_call" ? laneX(ownColumn) + TOOL_INDENT : laneX(ownColumn),
        } satisfies Rail;
    });
    return { rails, width };
}

const MID = ROW_HEIGHT / 2;

/** 한 행의 Lane, Node, Edge입니다. 뜻은 모두 글로도 적혀 있어 스크린 리더에서는 숨깁니다. */
export function RailCell({
    rail,
    width,
    signal,
    color,
    toolName,
}: {
    readonly rail: Rail;
    readonly width: number;
    /** Signal인 행입니다. Node에 테두리를 덧그립니다. */
    readonly signal: boolean;
    /** 이 행의 Node 색입니다. */
    readonly color: string;
    readonly toolName: string | undefined;
}) {
    return (
        <svg
            class="rail"
            width={width}
            height={ROW_HEIGHT}
            viewBox={`0 0 ${width} ${ROW_HEIGHT}`}
            aria-hidden="true"
        >
            {rail.kind === "compaction" && (
                <line class="compaction-line" x1="0" y1={MID} x2={width} y2={MID} />
            )}
            {rail.segments.map((segment) => (
                <line
                    key={segment.x}
                    class={`lane-line${segment.dashed ? " dashed" : ""}`}
                    x1={segment.x}
                    y1={segment.up ? 0 : MID}
                    x2={segment.x}
                    y2={segment.down ? ROW_HEIGHT : MID}
                    style={{ stroke: segment.color }}
                />
            ))}
            {rail.spawn !== undefined && (
                <path
                    class="edge-spawn"
                    d={`M${rail.spawn.parentX},${MID} Q${rail.spawn.laneX},${MID} ${rail.spawn.laneX},${ROW_HEIGHT}`}
                    style={{ stroke: rail.spawn.color }}
                />
            )}
            {rail.return !== undefined && (
                <path
                    class="edge-return"
                    d={`M${rail.return.laneX},0 Q${rail.return.laneX},${MID} ${rail.return.parentX},${MID}`}
                    style={{ stroke: rail.return.color }}
                />
            )}
            {rail.kind === "tool_call" && (
                <path
                    class="edge-request"
                    d={`M${rail.ownX},0 V${MID - 4} Q${rail.ownX},${MID} ${rail.ownX + 4},${MID} H${rail.nodeX}`}
                    style={{ stroke: color }}
                />
            )}
            <RailNode kind={rail.kind} x={rail.nodeX} color={color} toolName={toolName} />
            {signal && <circle class="node-signal" cx={rail.nodeX} cy={MID} r="9" />}
        </svg>
    );
}

/** 행의 Lane과 Node 중심을 맞추기 위해 아이콘은 원점 기준으로 그립니다. */
const NODE_ICONS = {
    turn: "M-6.5 -5 H6.5 V4 H-1.5 L-5 7 V4 H-6.5 Z M-3 -1 H3",
    llm_call:
        "M0 -4.5 C-1 -7.4 -4.6 -7.3 -5 -4.1 C-7 -3.4 -7.8 -0.4 -5.8 1 C-6.5 3.2 -4.8 5.1 -3 4.8 Q-1.7 7.3 0 4.8 Q1.7 7.3 3 4.8 C4.8 5.1 6.5 3.2 5.8 1 C7.8 -0.4 7 -3.4 5 -4.1 C4.6 -7.3 1 -7.4 0 -4.5 Z M0 -4.5 V4.8 M-5.8 1 Q-4.2 -0.7 -2.8 0.4 M5.8 1 Q4.2 -0.7 2.8 0.4",
    compaction: "M-6 0 H6 M0 -7 V-2.5 M-2.5 -5 L0 -2.5 L2.5 -5 M0 7 V2.5 M-2.5 5 L0 2.5 L2.5 5",
    interrupt: "M-2.7 -6.5 H2.7 L6.5 -2.7 V2.7 L2.7 6.5 H-2.7 L-6.5 2.7 V-2.7 Z M-2 -2 H2 V2 H-2 Z",
    gap: "M-1.6 -1.9 A1.6 1.6 0 1 1 1 -0.6 Q0 0.1 0 1 M0 3.1 H0.1",
    loading: "M-4.2 0 H-4 M-0.1 0 H0.1 M4 0 H4.2",
} satisfies Record<Exclude<RailKind, "spawn" | "return" | "tool_call">, string>;

const USB_ICON =
    "M0 4 V-6.5 M-2 -4.5 L0 -6.5 L2 -4.5 M0 1 L-5 -2 V-3.5 M0 -0.7 L5 -2.8 V-4 M-6.5 -6.5 H-3.5 V-3.5 H-6.5 Z M5 -4 A1.4 1.4 0 1 1 5 -6.8 A1.4 1.4 0 1 1 5 -4 M0 4 A1.5 1.5 0 1 0 0 7 A1.5 1.5 0 1 0 0 4";

const TOOL_ICONS: ReadonlyMap<string, string> = new Map([
    ["apply_patch", "M-6 -5 H0 M2 -5 H6 M4 -7 V-3 M-6 0 H6 M-6 5 H0 M2 5 H6 M4 3 V7"],
    ["bash", "M-7 -5.5 H7 V5.5 H-7 Z M-4 -2.5 L-1.5 0 L-4 2.5 M1.5 2.5 H4.5"],
    ["edit", "M-6.5 6.5 L-5 2 L3.5 -6.5 L6.5 -3.5 L-2 5 Z M1.5 -4.5 L4.5 -1.5"],
    ["glob", "M0 -6.5 V6.5 M-5.5 -3.4 L5.5 3.4 M5.5 -3.4 L-5.5 3.4"],
    ["grep", "M2.8 2.8 L6.5 6.5 M4 -0.5 A4.5 4.5 0 1 1 -5 -0.5 A4.5 4.5 0 1 1 4 -0.5"],
    ["list", "M-7 5.5 V-5.5 H-2 L0 -3 H7 V5.5 Z M-3 1 H3"],
    ["list_mcp_resource_templates", USB_ICON],
    ["list_mcp_resources", USB_ICON],
    ["lsp", "M-4 -5 L-7 0 L-4 5 M4 -5 L7 0 L4 5 M2 -6 L-2 6"],
    [
        "question",
        "M-6.5 -6 H6.5 V3.5 H0 L-4 7 V3.5 H-6.5 Z M-1.5 -2.5 Q-0.5 -4.5 1 -3 Q2 -2 0 -0.5 M0 1.5 H0.1",
    ],
    ["read", "M0 -4 Q-3.5 -6.5 -7 -5 V4.5 Q-3.5 3 0 5.5 Q3.5 3 7 4.5 V-5 Q3.5 -6.5 0 -4 V5.5"],
    ["read_mcp_resource", USB_ICON],
    ["skill", "M0 -6.5 L2 -2 L6.5 0 L2 2 L0 6.5 L-2 2 L-6.5 0 L-2 -2 Z"],
    [
        "task",
        "M-6 0 H-3 Q-1 0 0 -2.5 T4 -5 H6 M-3 0 Q-1 0 0 2.5 T4 5 H6 M4 -7 L6 -5 L4 -3 M4 3 L6 5 L4 7",
    ],
    ["todowrite", "M-6 -4 L-4 -2 L-1 -5 M1 -3.5 H6 M-6 3 L-4 5 L-1 2 M1 3.5 H6"],
    ["webfetch", "M0 -6.5 V2 M-3 -1 L0 2 L3 -1 M-6 1 V5.5 H6 V1"],
    [
        "websearch",
        "M6.5 0 A6.5 6.5 0 1 1 -6.5 0 A6.5 6.5 0 1 1 6.5 0 M-6.5 0 H6.5 M0 -6.5 C-4 -3 -4 3 0 6.5 C4 3 4 -3 0 -6.5",
    ],
    ["write", "M1 6.5 H-5.5 V-6.5 H1 L5.5 -2 V0 M1 -6.5 V-2 H5.5 M2 4 H7 M4.5 1.5 V6.5"],
]);

function toolIcon(name: string): string | undefined {
    const key = name.toLowerCase();
    return key.startsWith("mcp_") ? USB_ICON : TOOL_ICONS.get(key);
}

/** 전용 아이콘이 없는 도구는 이름에서 글자 두 개를 뽑아 표시합니다. */
function toolMonogram(name: string): string {
    const words = name.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").match(/[\p{L}\p{N}]+/gu);
    const [first = "", second] = words ?? [];
    const initials = second === undefined ? first : (Array.from(first)[0] ?? "") + second;
    return Array.from(initials.toUpperCase()).slice(0, 2).join("") || "?";
}

/** Node의 종류를 색과 함께 아이콘으로 표시합니다. */
function RailNode({
    kind,
    x,
    color,
    toolName,
}: {
    readonly kind: RailKind;
    readonly x: number;
    readonly color: string;
    readonly toolName: string | undefined;
}) {
    if (kind === "spawn" || kind === "return") return null;

    const name = toolName ?? "";
    const path = kind === "tool_call" ? toolIcon(name) : NODE_ICONS[kind];
    return (
        <g
            class="node-icon"
            transform={`translate(${x} ${MID})`}
            style={{ color: kind === "interrupt" ? "var(--signal)" : color }}
        >
            <circle class="node-icon-backdrop" r="7.5" />
            {kind === "gap" && <circle class="node-icon-gap" r="6.5" />}
            {path === undefined ? (
                <>
                    <rect x="-7" y="-5.5" width="14" height="11" rx="2" />
                    <text class="node-tool-monogram">{toolMonogram(name)}</text>
                </>
            ) : (
                <path d={path} />
            )}
        </g>
    );
}
