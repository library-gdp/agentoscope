import { useEffect, useState } from "preact/hooks";

const paths = {
    pulse: "M2 12h5l3-9 4 18 3-9h5",
    folder: "M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z",
    host: "M3 4h18v13H3zM12 17v4m-4 0h8",
    terminal: "m5 6 6 6-6 6m8 0h6",
    clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2",
    history: "M3 5v5h5M3.5 10a9 9 0 1 1 1 7M12 7v5l3 2",
    layers: "m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5",
    agents: "M16 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm4-3a4 4 0 0 1 0 7m1 4a5 5 0 0 1 4 5v1",
    eye: "M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12Zm13 0a3 3 0 1 0-6 0 3 3 0 1 0 6 0Z",
    check: "m4 12 5 5L20 6",
    copy: "M9 9h11v12H9zM15 6V3H4v12h2",
    close: "m6 6 12 12M6 18 18 6",
    right: "m9 6 6 6-6 6",
    panel: "M3 4h18v16H3zM14 4v16",
    down: "M12 4v16m-7-7 7 7 7-7",
};

export function Icon({ name }: { readonly name: keyof typeof paths }) {
    return (
        <svg
            class="ui-icon"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
        >
            <path d={paths[name]} />
        </svg>
    );
}

export function CopyButton({ text, label }: { readonly text: string; readonly label: string }) {
    const [result, setResult] = useState("");
    useEffect(() => {
        if (!result) return;
        const timer = setTimeout(() => setResult(""), 2000);
        return () => clearTimeout(timer);
    }, [result]);

    async function copy() {
        try {
            await navigator.clipboard.writeText(text);
            setResult("Copied");
        } catch {
            setResult("Copy failed");
        }
    }

    return (
        <button type="button" class="copy-button" onClick={copy} aria-label={label} title={label}>
            <Icon name={result === "Copied" ? "check" : "copy"} />
            <span role="status">{result}</span>
        </button>
    );
}
