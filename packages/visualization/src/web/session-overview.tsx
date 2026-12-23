import type { AgentSummary, SessionDetail } from "@agentoscope/core";
import { CopyButton, Icon } from "./controls";
import { cacheTokens, formatCount, formatTime, formatTimeRange } from "./format";
import { ThemeToggle } from "./theme";

export function SessionOverview({
    detail,
    title,
    shownLanes,
    onToggleLane,
}: {
    readonly detail: SessionDetail;
    readonly title: string;
    readonly shownLanes: ReadonlySet<string>;
    readonly onToggleLane: (agentId: string) => void;
}) {
    const { usage } = detail;
    const subagents = detail.agents.filter((agent) => agent.parentId !== undefined);
    return (
        <header>
            <nav class="session-nav" aria-label="Breadcrumb">
                <span class="brand">
                    <Icon name="pulse" />
                    agentoscope
                </span>
                <a href="#/" class="back-link">
                    Dashboard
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
                        <dd>
                            <SubagentLanes
                                agents={subagents}
                                shown={shownLanes}
                                onToggle={onToggleLane}
                            />
                        </dd>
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

function SubagentLanes({
    agents,
    shown,
    onToggle,
}: {
    readonly agents: readonly AgentSummary[];
    readonly shown: ReadonlySet<string>;
    readonly onToggle: (agentId: string) => void;
}) {
    if (!agents.length) return 0;

    return (
        <>
            <button
                type="button"
                class="lane-picker"
                popovertarget="subagent-lanes"
                aria-label={`Subagent lanes (${agents.length})`}
            >
                {agents.length}
                <Icon name="right" />
            </button>
            <div id="subagent-lanes" class="lane-options surface" popover="auto">
                {agents.map(({ agentId }) => {
                    const visible = shown.has(agentId);
                    return (
                        <button
                            key={agentId}
                            type="button"
                            aria-pressed={visible}
                            popovertarget="subagent-lanes"
                            popovertargetaction="hide"
                            onClick={() => onToggle(agentId)}
                        >
                            <code>{agentId}</code>
                            <Icon name={visible ? "check" : "eye"} />
                            {visible ? "Hide lane" : "Show lane"}
                        </button>
                    );
                })}
            </div>
        </>
    );
}
