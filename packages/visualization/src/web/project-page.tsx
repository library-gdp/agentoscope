import type { ProjectSummary } from "@agentoscope/core";
import { useEffect, useState } from "preact/hooks";
import { getProjectSessions } from "./api";
import { ErrorMessage } from "./errors";
import { ProjectLocation, projectName } from "./project-heading";
import { PROJECT_PAGE_SIZES, type ProjectRoute, projectHash } from "./routes";
import { SessionList } from "./session-list";
import { ThemeToggle } from "./theme";

export function ProjectPage({ route }: { readonly route: ProjectRoute }) {
    const { id, page, pageSize } = route;
    const [loaded, setLoaded] = useState<{ route: ProjectRoute; project: ProjectSummary }>();
    const [error, setError] = useState<unknown>();

    useEffect(() => {
        const request = new AbortController();
        setError(undefined);
        getProjectSessions(id, pageSize, (page - 1) * pageSize, request.signal)
            .then((project) => {
                if (request.signal.aborted) return;
                const lastPage = Math.ceil(project.sessionCount / pageSize);
                if (page > lastPage) {
                    location.replace(projectHash(id, lastPage, pageSize));
                } else {
                    setLoaded({ route: { id, page, pageSize }, project });
                }
            })
            .catch((caught: unknown) => {
                if (!request.signal.aborted) setError(caught);
            });
        return () => request.abort();
    }, [id, page, pageSize]);

    const project = loaded?.project;
    const current = loaded?.route.page === page && loaded.route.pageSize === pageSize;
    const lastPage = project === undefined ? 1 : Math.ceil(project.sessionCount / pageSize);

    return (
        <main class="session-list">
            <header class="toolbar">
                <a href="#/">← Dashboard</a>
                <ThemeToggle />
            </header>
            {project !== undefined && (
                <div class="project-page-heading">
                    <h1>{projectName(project)}</h1>
                    <ProjectLocation project={project} />
                </div>
            )}
            {error !== undefined && <ErrorMessage error={error} />}
            {project !== undefined && (
                <div class="project-controls">
                    <span>
                        {project.sessionCount} {project.sessionCount === 1 ? "session" : "sessions"}{" "}
                        · Newest first
                    </span>
                    <label>
                        Sessions per page{" "}
                        <select
                            value={pageSize}
                            onChange={(event) => {
                                location.hash = projectHash(
                                    id,
                                    1,
                                    Number(event.currentTarget.value),
                                );
                            }}
                        >
                            {PROJECT_PAGE_SIZES.map((size) => (
                                <option key={size} value={size}>
                                    {size}
                                </option>
                            ))}
                        </select>
                    </label>
                </div>
            )}
            {error === undefined && !current && <p role="status">Loading sessions…</p>}
            {current && project !== undefined && <SessionList sessions={project.sessions} />}
            {project !== undefined && (
                <nav class="pagination" aria-label="Session pages">
                    {page > 1 ? (
                        <a href={projectHash(id, page - 1, pageSize)}>Previous</a>
                    ) : (
                        <span aria-disabled="true">Previous</span>
                    )}
                    <span aria-live="polite">
                        Page {page} of {lastPage}
                    </span>
                    {page < lastPage ? (
                        <a href={projectHash(id, page + 1, pageSize)}>Next</a>
                    ) : (
                        <span aria-disabled="true">Next</span>
                    )}
                </nav>
            )}
        </main>
    );
}
