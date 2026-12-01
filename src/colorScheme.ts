import { useSyncExternalStore } from 'react';

/**
 * Whether the host shows a light theme, for the few things the webview
 * paints itself instead of taking from CSS variables (code highlighting).
 * Desktop sets `data-theme` on <html>, VS Code a `vscode-*` class on
 * <body>; other hosts get the page background's luminance.
 */
function computeIsLight(): boolean {
    const theme = document.documentElement.getAttribute('data-theme');
    if (theme === 'light') return true;
    if (theme === 'dark') return false;
    const body = document.body;
    if (!body) return false;
    if (body.classList.contains('vscode-light') || body.classList.contains('vscode-high-contrast-light')) return true;
    if (body.classList.contains('vscode-dark') || body.classList.contains('vscode-high-contrast')) return false;
    const channels = getComputedStyle(body).backgroundColor.match(/\d+(\.\d+)?/g);
    if (!channels || channels.length < 3) return false;
    const [r, g, b] = channels.map(Number);
    const alpha = channels.length > 3 ? Number(channels[3]) : 1;
    if (alpha === 0) return false;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 140;
}

let isLight = typeof document !== 'undefined' ? computeIsLight() : false;
const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;

function refresh(): void {
    const next = computeIsLight();
    if (next === isLight) return;
    isLight = next;
    listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    if (!observer && typeof MutationObserver !== 'undefined') {
        // Theme switches change these attributes (desktop's data-theme,
        // VS Code's body class, inline variables some hosts set).
        observer = new MutationObserver(refresh);
        const opts = { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] };
        observer.observe(document.documentElement, opts);
        if (document.body) observer.observe(document.body, opts);
        refresh();
    }
    return () => {
        listeners.delete(listener);
        if (!listeners.size && observer) {
            observer.disconnect();
            observer = null;
        }
    };
}

/** True while the host's theme is light; re-renders on theme switches. */
export function useIsLightTheme(): boolean {
    return useSyncExternalStore(subscribe, () => isLight, () => false);
}
