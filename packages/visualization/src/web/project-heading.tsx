import type { ProjectSummary } from "@agentoscope/core";

export function projectName({ path }: ProjectSummary): string {
    return path?.split(/[\\/]/).filter(Boolean).at(-1) ?? path ?? "Unknown project";
}

export function ProjectLocation({ project }: { readonly project: ProjectSummary }) {
    return (
        <div class="project-location">
            {project.path !== undefined && <span>{project.path}</span>}
            {project.host !== undefined && <span>{project.host}</span>}
        </div>
    );
}
