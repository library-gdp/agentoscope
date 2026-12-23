import type { ProjectSummary } from "@agentoscope/core";
import { useEffect, useState } from "preact/hooks";
import { listProjects } from "./api";
import { ErrorMessage } from "./errors";
import { ProjectLocation, projectName } from "./project-heading";
import { projectHash } from "./routes";
import { SessionList } from "./session-list";
import { ThemeToggle } from "./theme";

interface Filter {
    readonly agent: string;
    readonly cwd: string;
    readonly host: string;
}

export function Dashboard() {
    const [filter, setFilter] = useState<Filter>({ agent: "", cwd: "", host: "" });
    const [draft, setDraft] = useState(filter);
    const [projects, setProjects] = useState<readonly ProjectSummary[]>();
    const [error, setError] = useState<unknown>();

    useEffect(() => {
        const request = new AbortController();
        setProjects(undefined);
        setError(undefined);
        listProjects(filter, request.signal)
            .then((result) => {
                if (!request.signal.aborted) setProjects(result);
            })
            .catch((caught: unknown) => {
                if (!request.signal.aborted) setError(caught);
            });
        return () => request.abort();
    }, [filter]);

    const field = (name: keyof Filter, label: string) => (
        <label>
            {label}{" "}
            <input
                value={draft[name]}
                placeholder="all"
                onInput={(event) => setDraft({ ...draft, [name]: event.currentTarget.value })}
            />
        </label>
    );

    return (
        <main class="session-list">
            <header class="toolbar">
                <h1>Dashboard</h1>
                <ThemeToggle />
            </header>
            <form
                class="filters"
                onSubmit={(event) => {
                    event.preventDefault();
                    setFilter(draft);
                }}
            >
                {field("agent", "Agent")}
                {field("cwd", "cwd")}
                {field("host", "Host")}
                <button type="submit">Apply</button>
            </form>
            {error !== undefined && <ErrorMessage error={error} />}
            {projects === undefined && error === undefined && (
                <p role="status">Loading projects…</p>
            )}
            {projects?.length === 0 && <p class="empty">No matching sessions.</p>}
            <div class="projects">
                {projects?.map((project) => (
                    <section class="project-card" key={project.id}>
                        <header class="project-header">
                            <div>
                                <h2>
                                    <a href={projectHash(project.id)}>{projectName(project)}</a>
                                </h2>
                                <ProjectLocation project={project} />
                            </div>
                            <a
                                class="project-link"
                                href={projectHash(project.id)}
                                aria-label={`View all sessions for ${projectName(project)}`}
                            >
                                View all sessions <span aria-hidden="true">→</span>
                            </a>
                        </header>
                        <SessionList sessions={project.sessions} />
                    </section>
                ))}
            </div>
        </main>
    );
}
