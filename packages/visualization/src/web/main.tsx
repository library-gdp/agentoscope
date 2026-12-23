/** Visualization SPA의 진입점입니다. Dashboard, Project와 Session Graph 화면을 hash로 고릅니다. */

import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Dashboard } from "./dashboard";
import { ProjectPage } from "./project-page";
import { parseProjectHash, parseSessionHash, sessionHash } from "./routes";
import { SessionGraph } from "./session-graph";

function App() {
    const [hash, setHash] = useState(location.hash);
    useEffect(() => {
        const onChange = () => setHash(location.hash);
        addEventListener("hashchange", onChange);
        return () => removeEventListener("hashchange", onChange);
    }, []);
    const session = parseSessionHash(hash);
    if (session !== undefined) {
        return <SessionGraph key={sessionHash(session)} session={session} />;
    }
    const project = parseProjectHash(hash);
    return project === undefined ? <Dashboard /> : <ProjectPage key={project.id} route={project} />;
}

const root = document.getElementById("app");
if (root !== null) render(<App />, root);
