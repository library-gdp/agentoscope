/**
 * 테마입니다(docs/002.implementation/011.VISUALIZATION.md의 테마).
 * `system`은 운영체제의 설정을 따르고, `light`와 `dark`는 한쪽으로 고정합니다.
 * 고른 테마는 `:root`의 `data-theme`으로 적용하고 `localStorage`에 남겨 다음 접속에도 씁니다.
 * 색을 고르는 일은 styles.css의 `color-scheme`과 `light-dark()`가 합니다.
 */

import { useEffect, useState } from "preact/hooks";

export type Theme = "system" | "light" | "dark";

/** 고른 테마를 남기는 `localStorage`의 키입니다. index.html의 첫 그리기 전 스크립트도 같은 키를 읽습니다. */
export const THEME_KEY = "agentoscope.theme";

/** 토글을 누를 때 도는 순서입니다. */
const ORDER = ["system", "light", "dark"] as const;
const LABELS: Record<Theme, string> = { system: "System", light: "Light", dark: "Dark" };
const ICONS: Record<Theme, string> = { system: "◐", light: "☀", dark: "☾" };

/** 남겨 둔 테마입니다. 고른 적이 없거나 값이 이상하면 `system`입니다. */
export function readTheme(): Theme {
    let stored: string | null = null;
    try {
        stored = localStorage.getItem(THEME_KEY);
    } catch {
        // localStorage를 막아 둔 브라우저에서는 테마를 남기지 않습니다.
    }
    return ORDER.includes(stored as Theme) ? (stored as Theme) : "system";
}

/** 테마를 화면에 적용합니다. `system`이면 `data-theme`을 지워 운영체제의 설정을 따르게 합니다. */
export function applyTheme(theme: Theme): void {
    const root = document.documentElement;
    if (theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
}

function storeTheme(theme: Theme): void {
    try {
        if (theme === "system") localStorage.removeItem(THEME_KEY);
        else localStorage.setItem(THEME_KEY, theme);
    } catch {
        // localStorage를 막아 둔 브라우저에서는 테마를 남기지 않습니다.
    }
}

/** 테마를 System → Light → Dark 순으로 바꾸는 버튼입니다. 지금 테마를 글자로 보입니다. */
export function ThemeToggle() {
    const [theme, setTheme] = useState<Theme>(readTheme);
    useEffect(() => {
        applyTheme(theme);
        storeTheme(theme);
    }, [theme]);
    const next = ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length] as Theme;
    const description = `Theme: ${LABELS[theme]}. Click for ${LABELS[next]}.`;
    return (
        <button
            type="button"
            class="theme-toggle"
            title={description}
            aria-label={description}
            onClick={() => setTheme(next)}
        >
            <span aria-hidden="true">{ICONS[theme]}</span>
            {LABELS[theme]}
        </button>
    );
}
