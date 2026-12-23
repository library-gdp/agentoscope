import type { AgentSummary, SessionDetail } from "@agentoscope/core";
import { CopyButton, Icon } from "./controls";
import { cacheTokens, formatCount, formatTime, formatTimeRange } from "./format";
import { ThemeToggle } from "./theme";

export function SessionOverview({
    detail,
    title,
    subagents,
}: {
    readonly detail: SessionDetail;
    readonly title: string;
    readonly subagents: number;
}) {
    const { usage } = detail;
    return (
        <header>
            <nav class="session-nav" aria-label="Breadcrumb">
                <span class="brand">
                    <Icon name="pulse" />
                    agentoscope
                </span>
                <a href="#/" class="back-link">
                    Sessions
                </a>
                <Icon name="right" />
                <code title={detail.sessionId}>{detail.sessionId}</code>
                <CopyButton text={detail.sessionId} label="Copy session ID" />
                <ThemeToggle />
            </nav>
            <div class="session-overview">
                <div class="session-heading">
                    <h1 title={`Session ID: ${detail.sessionId}`}>{title}</h1>
                    <span class="agent-tag">
                        <Icon name="terminal" />
                        {detail.agentKind}
                    </span>
                </div>
                <div class="session-context">
                    {detail.cwd !== undefined && (
                        <span>
                            <Icon name="folder" />
                            {detail.cwd}
                        </span>
                    )}
                    {detail.host !== undefined && (
                        <span>
                            <Icon name="host" />
                            {detail.host}
                        </span>
                    )}
                    <span>
                        <Icon name="clock" />
                        {detail.startedAtUs === undefined
                            ? `First received ${formatTime(detail.firstReceivedAtUs)}`
                            : formatTimeRange(detail.startedAtUs, detail.endedAtUs)}
                    </span>
                </div>
                <dl class="session-stats">
                    <div>
                        <dt>Turns</dt>
                        <dd>{detail.turnCount}</dd>
                    </div>
                    <div>
                        <dt>Subagents</dt>
                        <dd>{subagents}</dd>
                    </div>
                    <div>
                        <dt>Input tokens</dt>
                        <dd>{formatCount(usage.inputTokens)}</dd>
                    </div>
                    <div>
                        <dt>Cache</dt>
                        <dd>{formatCount(cacheTokens(usage))}</dd>
                    </div>
                    <div>
                        <dt>Output</dt>
                        <dd>{formatCount(usage.outputTokens)}</dd>
                    </div>
                    {usage.reasoningTokens !== undefined && (
                        <div>
                            <dt>Reasoning</dt>
                            <dd>{formatCount(usage.reasoningTokens)}</dd>
                        </div>
                    )}
                </dl>
            </div>
        </header>
    );
}

export function AgentList({
    agents,
    colors,
    shownLanes,
    onToggle,
}: {
    readonly agents: ReadonlyMap<string, AgentSummary>;
    readonly colors: ReadonlyMap<string, string>;
    readonly shownLanes: ReadonlySet<string>;
    readonly onToggle: (agentId: string) => void;
}) {
    const list = [...agents.values()];
    const reasoning = list.some(({ usage }) => usage.reasoningTokens !== undefined);
    return (
        <section class="agents surface" aria-labelledby="agents-title">
            <header class="surface-header">
                <h2 id="agents-title">
                    <Icon name="agents" />
                    Agents <span class="agent-count">{list.length}</span>
                </h2>
            </header>
            <table>
                <thead>
                    <tr>
                        <th>Agent</th>
                        <th>Parent</th>
                        <th>Turns</th>
                        <th>Input</th>
                        <th>Cache</th>
                        <th>Output</th>
                        {reasoning && <th>Reasoning</th>}
                        <th aria-label="Lane" />
                    </tr>
                </thead>
                <tbody>
                    {list.map(({ agentId, parentId, turnCount, usage }) => {
                        const shown = shownLanes.has(agentId);
                        return (
                            <tr key={agentId}>
                                <th scope="row">
                                    <span class="agent-identity">
                                        <span
                                            class="lane-swatch"
                                            style={{ background: colors.get(agentId) }}
                                        />
                                        <code>{agentId}</code>
                                        {parentId === undefined && (
                                            <span class="main-badge">Main</span>
                                        )}
                                    </span>
                                </th>
                                <td class="parent">
                                    {parentId === undefined ? (
                                        "–"
                                    ) : (
                                        <>
                                            <code>{parentId}</code>
                                            {!agents.has(parentId) && " (not recorded)"}
                                        </>
                                    )}
                                </td>
                                <td data-label="Turns">{turnCount}</td>
                                <td data-label="Input">{formatCount(usage.inputTokens)}</td>
                                <td data-label="Cache">{formatCount(cacheTokens(usage))}</td>
                                <td data-label="Output">{formatCount(usage.outputTokens)}</td>
                                {reasoning && (
                                    <td data-label="Reasoning">
                                        {formatCount(usage.reasoningTokens)}
                                    </td>
                                )}
                                <td class="lane-action">
                                    {parentId !== undefined && (
                                        <button
                                            type="button"
                                            class="action"
                                            aria-pressed={shown}
                                            onClick={() => onToggle(agentId)}
                                        >
                                            <Icon name={shown ? "check" : "eye"} />
                                            {shown ? "Hide lane" : "Show lane"}
                                        </button>
                                    )}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </section>
    );
}
