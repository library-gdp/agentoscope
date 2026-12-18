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
}: {
    readonly rail: Rail;
    readonly width: number;
    /** Signal인 행입니다. Node에 테두리를 덧그립니다. */
    readonly signal: boolean;
    /** 이 행의 Node 색입니다. */
    readonly color: string;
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
                    d={`M${rail.ownX},0 L${rail.ownX},${MID - 7} Q${rail.ownX},${MID} ${rail.ownX + 7},${MID} L${rail.nodeX - 3},${MID}`}
                    style={{ stroke: color }}
                />
            )}
            <RailNode kind={rail.kind} x={rail.nodeX} color={color} />
            {signal && <circle class="node-signal" cx={rail.nodeX} cy={MID} r="9" />}
        </svg>
    );
}

/** Node의 모양입니다. 종류마다 다릅니다(색만으로 구분하지 않습니다). */
function RailNode({
    kind,
    x,
    color,
}: {
    readonly kind: RailKind;
    readonly x: number;
    readonly color: string;
}) {
    switch (kind) {
        // Prompt는 Turn의 머리이므로 테두리를 두른 큰 Node로 그립니다.
        case "turn":
            return (
                <>
                    <circle class="node-ring" cx={x} cy={MID} r="6.5" style={{ stroke: color }} />
                    <circle class="node-fill" cx={x} cy={MID} r="3" style={{ fill: color }} />
                </>
            );
        case "llm_call":
            return <circle class="node-fill" cx={x} cy={MID} r="5" style={{ fill: color }} />;
        case "tool_call":
            return (
                <rect
                    class="node-fill"
                    x={x - 3.5}
                    y={MID - 3.5}
                    width="7"
                    height="7"
                    rx="1.5"
                    style={{ fill: color }}
                />
            );
        // Compaction은 Lane을 가로지르는 경계선 위의 마름모입니다.
        case "compaction":
            return (
                <path
                    class="node-fill"
                    d={`M${x},${MID - 5} L${x + 5},${MID} L${x},${MID + 5} L${x - 5},${MID} Z`}
                    style={{ fill: color }}
                />
            );
        case "interrupt":
            return (
                <path
                    class="node-interrupt"
                    d={`M${x - 4.5},${MID - 4.5} L${x + 4.5},${MID + 4.5} M${x + 4.5},${MID - 4.5} L${x - 4.5},${MID + 4.5}`}
                />
            );
        case "gap":
            return (
                <circle
                    class="node-hollow dashed"
                    cx={x}
                    cy={MID}
                    r="4.5"
                    style={{ stroke: color }}
                />
            );
        case "loading":
            return <circle class="node-hollow" cx={x} cy={MID} r="3.5" style={{ stroke: color }} />;
        // Spawn, Return은 Node 없이 곡선만 그립니다.
        default:
            return null;
    }
}
