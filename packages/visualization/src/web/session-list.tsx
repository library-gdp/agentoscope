import type { SessionSummary } from "@agentoscope/core";
import { formatTime, formatUsage } from "./format";
import { sessionHash } from "./routes";

export function SessionList({ sessions }: { readonly sessions: readonly SessionSummary[] }) {
    return (
        <ul class="sessions">
            {sessions.map((session) => (
                <li key={`${session.agentKind}/${session.sessionId}`}>
                    <a
                        class="session-card"
                        href={sessionHash(session)}
                        title={`Session ID: ${session.sessionId}`}
                    >
                        <div class="session-title">
                            <span class="session-name">{session.title ?? session.sessionId}</span>
                            <span class="agent-kind">{session.agentKind}</span>
                            {session.cwd !== undefined && <span class="cwd">{session.cwd}</span>}
                            {session.host !== undefined && <span class="host">{session.host}</span>}
                        </div>
                        <div class="session-meta">
                            {session.startedAtUs === undefined ? (
                                <span>
                                    No turns recorded. First received{" "}
                                    {formatTime(session.firstReceivedAtUs)}
                                </span>
                            ) : (
                                <span>
                                    {formatTime(session.startedAtUs)} ..{" "}
                                    {formatTime(session.endedAtUs)}
                                </span>
                            )}
                            <span>Turns {session.turnCount}</span>
                            <span>Subagents {Math.max(session.agentCount - 1, 0)}</span>
                            <span>Tokens {formatUsage(session.usage)}</span>
                        </div>
                    </a>
                </li>
            ))}
        </ul>
    );
}
