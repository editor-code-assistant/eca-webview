// Files the chat names (desktop host): which paths in an answer are files
// of the workspace (eca-desktop checks, answers are cached), their content
// for the side panel's preview, and opening or revealing them. The host
// resolves a relative path against the chat's workspace and refuses
// anything outside it.

import { useSyncExternalStore } from 'react';
import { webviewSend, webviewSendAndGet } from '../hooks';

export interface FileRef {
    path: string;
    line?: number;
    column?: number;
}

// A path as a model writes one: optional file:// or ./, ../, /, C:\; folders;
// a name with an extension; optional :line[:column] (or #L12 in links).
const PATH_RE = /^(?:file:\/\/)?((?:\.{1,2}[\\/]|[\\/]|[A-Za-z]:[\\/])?(?:[\w@.+-]+[\\/])*[\w@+-][\w@.+-]*\.[A-Za-z][A-Za-z0-9]{0,9})(?::(\d+)(?::(\d+))?|#L(\d+)(?:-L?\d+)?)?$/;

/** The file a text names (`src/server.ts:27`, `./a.tsx`, `file:///x/y.md#L3`), or null. */
export function parseFileRef(text: string): FileRef | null {
    let t = text.trim();
    if (!t || t.length > 400 || /\s/.test(t) || /^[a-z][a-z0-9+.-]*:\/\//i.test(t) && !t.startsWith('file://')) return null;
    try {
        t = decodeURI(t);
    } catch { /* keep it as written */ }
    const m = PATH_RE.exec(t);
    if (!m) return null;
    const line = Number(m[2] ?? m[4]) || undefined;
    const column = Number(m[3]) || undefined;
    return { path: m[1], ...(line ? { line } : {}), ...(column ? { column } : {}) };
}

// ── Which paths are workspace files (batched, cached) ──

interface Known {
    abs: string | null;
    at: number;
}

/** A "not a file" answer is asked again after this long (the agent may create it). */
const MISS_TTL_MS = 20_000;
const known = new Map<string, Known>();
const queued = new Map<string, { workspace: string; path: string }>();
const listeners = new Set<() => void>();
let version = 0;
let flushTimer: number | null = null;

const keyOf = (workspace: string, path: string) => `${workspace}\n${path}`;

function notify(): void {
    version++;
    listeners.forEach((l) => l());
}

async function flush(): Promise<void> {
    flushTimer = null;
    const batch = [...queued.entries()];
    queued.clear();
    if (batch.length === 0) return;
    let answers: unknown[] = [];
    try {
        const result = await webviewSendAndGet('editor/statPaths', { paths: batch.map(([, q]) => q.path) }, 10_000);
        answers = Array.isArray(result?.paths) ? result.paths : [];
    } catch {
        answers = [];
    }
    const now = Date.now();
    batch.forEach(([key], i) => {
        const abs = answers[i];
        known.set(key, { abs: typeof abs === 'string' ? abs : null, at: now });
    });
    notify();
}

function request(workspace: string, path: string): void {
    const key = keyOf(workspace, path);
    if (queued.has(key)) return;
    queued.set(key, { workspace, path });
    if (flushTimer === null) flushTimer = window.setTimeout(() => void flush(), 40);
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/**
 * The absolute path of `path` when it is a file of the workspace; null when
 * it isn't; undefined until the host has answered.
 */
export function useWorkspaceFile(path: string | null | undefined, workspace: string | undefined): string | null | undefined {
    useSyncExternalStore(subscribe, () => version);
    if (!path || !workspace) return null;
    const entry = known.get(keyOf(workspace, path));
    if (!entry || (entry.abs === null && Date.now() - entry.at > MISS_TTL_MS)) {
        request(workspace, path);
        return entry ? entry.abs : undefined;
    }
    return entry.abs;
}

// ── Content ──

export type PreviewError = 'outside' | 'missing' | 'not-a-file' | 'too-large' | 'binary' | 'unreadable' | 'timeout';

export interface FileContent {
    path?: string;
    content?: string;
    size?: number;
    error?: PreviewError;
}

const contents = new Map<string, { at: number; promise: Promise<FileContent> }>();

/** A workspace file's text (cached a few seconds; `fresh` reads it again). */
export function readWorkspaceFile(path: string, fresh = false): Promise<FileContent> {
    const cached = contents.get(path);
    if (cached && !fresh && Date.now() - cached.at < 5_000) return cached.promise;
    const promise = webviewSendAndGet('editor/readFile', { path }, 15_000)
        .then((r) => ({ path: r?.path, content: r?.content, size: r?.size, error: r?.error }) as FileContent)
        .catch(() => ({ error: 'timeout' as const }));
    contents.set(path, { at: Date.now(), promise });
    return promise;
}

/** Opens a workspace file with what Settings › General picked (the system's default app by default). */
export function openInEditor(path: string, line?: number): void {
    webviewSend('editor/openFile', { path, ...(line ? { line } : {}) });
}

/** Shows a workspace file in the system's file manager. */
export function revealInFolder(path: string): void {
    webviewSend('editor/revealFile', { path });
}

const LANGUAGES: Record<string, string> = {
    ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx', js: 'javascript', mjs: 'javascript', cjs: 'javascript',
    jsx: 'jsx', json: 'json', jsonc: 'json', md: 'markdown', mdx: 'markdown', py: 'python', rb: 'ruby', go: 'go', rs: 'rust',
    java: 'java', kt: 'kotlin', kts: 'kotlin', clj: 'clojure', cljs: 'clojure', cljc: 'clojure', edn: 'clojure', bb: 'clojure',
    sh: 'bash', bash: 'bash', zsh: 'bash', fish: 'bash', yml: 'yaml', yaml: 'yaml', toml: 'toml', ini: 'ini', css: 'css',
    scss: 'scss', sass: 'sass', less: 'less', html: 'markup', htm: 'markup', xml: 'markup', svg: 'markup', vue: 'markup',
    sql: 'sql', c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', hpp: 'cpp', cs: 'csharp', php: 'php', swift: 'swift', lua: 'lua',
    ex: 'elixir', exs: 'elixir', erl: 'erlang', hs: 'haskell', scala: 'scala', dart: 'dart', graphql: 'graphql', gql: 'graphql',
    tf: 'hcl', nix: 'nix', el: 'lisp', r: 'r', pl: 'perl', ps1: 'powershell', proto: 'protobuf', diff: 'diff', patch: 'diff',
};

/** Prism language of a file, from its extension ('text' when unknown). */
export function languageOf(path: string): string {
    const ext = path.split(/[\\/]/).pop()?.split('.').pop()?.toLowerCase() ?? '';
    return LANGUAGES[ext] ?? 'text';
}

/** A readable name for a language ("TypeScript"), for the preview's header. */
export function languageLabel(language: string): string {
    const labels: Record<string, string> = {
        typescript: 'TypeScript', tsx: 'TSX', javascript: 'JavaScript', jsx: 'JSX', json: 'JSON', markdown: 'Markdown',
        python: 'Python', clojure: 'Clojure', bash: 'Shell', yaml: 'YAML', markup: 'HTML/XML', csharp: 'C#', cpp: 'C++', hcl: 'HCL',
    };
    return labels[language] ?? (language === 'text' ? 'Text' : language[0].toUpperCase() + language.slice(1));
}
