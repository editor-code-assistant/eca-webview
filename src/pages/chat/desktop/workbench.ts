// Pure helpers of the desktop "workbench": the chat plus its side panel.
// No React, no DOM — the layout rule and what the panel lists.

import { parseDiff } from 'react-diff-view';
import type { FileChangeDetails, ShellCommandDetails, SubagentDetails } from '../../../protocol';
import type { ChatMessage } from '../../../redux/slices/chat';

export type DiffViewMode = 'auto' | 'unified' | 'split';

/** Width from which `auto` shows a change side by side. */
export const SPLIT_MIN_WIDTH = 980;

/** Parse a tool call's diff; servers may omit the file headers or use CRLF. */
export function parseFileDiff(path: string, diff: string) {
    const normalized = diff.replace(/\r\n/g, '\n');
    try {
        return normalized.startsWith('---')
            ? parseDiff(normalized)
            : parseDiff('--- a/' + path + '\n+++ b/' + path + '\n' + normalized);
    } catch {
        return [];
    }
}

export type SidePanelMode = 'auto' | 'open' | 'closed';
export type SidePanelKind = 'docked' | 'overlay' | 'none';

/** Area (right of the shell sidebar) from which `auto` docks the panel. */
export const DOCK_AUTO_MIN = 1500;
/** Below this, an opened panel covers the chat instead of docking. */
export const DOCK_MIN = 1100;
/** The chat keeps at least this much next to a docked panel. */
const CHAT_MIN = 640;
const PANEL_MIN = 320;
const PANEL_DEFAULT_MIN = 380;
const PANEL_DEFAULT_MAX = 640;
const OVERLAY_MAX = 460;

export interface SidePanelLayout {
    kind: SidePanelKind;
    width: number;
}

/**
 * Where the side panel goes for an area `areaWidth` px wide:
 * - `auto`: docked from DOCK_AUTO_MIN, hidden below;
 * - `open`: docked from DOCK_MIN, over the chat below;
 * - `closed`: hidden.
 * A docked panel is the saved width (dragged by the user), else 28 % of
 * the area (380–640px), or half the area when widened; it always leaves
 * the chat CHAT_MIN px.
 */
export function sidePanelLayout(
    mode: SidePanelMode,
    areaWidth: number,
    savedWidth: number | undefined,
    wide: boolean,
): SidePanelLayout {
    let kind: SidePanelKind = 'none';
    if (mode === 'auto') kind = areaWidth >= DOCK_AUTO_MIN ? 'docked' : 'none';
    else if (mode === 'open') kind = areaWidth >= DOCK_MIN ? 'docked' : 'overlay';
    if (kind === 'none' || areaWidth <= 0) return { kind: 'none', width: 0 };
    if (kind === 'overlay') return { kind, width: Math.round(Math.min(OVERLAY_MAX, areaWidth * 0.92)) };
    const preferred = wide
        ? areaWidth * 0.5
        : savedWidth ?? Math.min(PANEL_DEFAULT_MAX, Math.max(PANEL_DEFAULT_MIN, areaWidth * 0.28));
    const max = Math.max(PANEL_MIN, areaWidth - CHAT_MIN);
    return { kind, width: Math.round(Math.min(max, Math.max(PANEL_MIN, preferred))) };
}

/** Largest docked panel for an area (what a drag can reach). */
export function sidePanelMaxWidth(areaWidth: number): number {
    return Math.max(PANEL_MIN, areaWidth - CHAT_MIN);
}

export const SIDE_PANEL_MIN_WIDTH = PANEL_MIN;

// ── Changes ──

export type ToolCallStatus = 'preparing' | 'run' | 'running' | 'succeeded' | 'failed' | 'rejected';

export interface FileEdit {
    toolCallId: string;
    /** The top-level tool call holding this edit (a subagent's call for nested edits). */
    rootToolCallId: string;
    /** Inside a subagent (its approvals belong to the subagent's chat). */
    nested: boolean;
    path: string;
    diff: string;
    added: number;
    removed: number;
    status: ToolCallStatus;
    /** Waiting for the user's approval. */
    pending: boolean;
}

export interface FileChangeGroup {
    path: string;
    /** Oldest first. */
    edits: FileEdit[];
    /** Lines added / removed by the applied edits. */
    added: number;
    removed: number;
    /** `A`: the chat created the file; `M`: it changed an existing one. */
    status: 'A' | 'M';
    pending: boolean;
    /** Index (in walk order) of the latest edit, to sort by recency. */
    lastSeq: number;
}

/**
 * A diff that creates its file: `--- /dev/null` or a hunk from line 0
 * (git), or how the ECA server diffs a new file — against "", one empty
 * line: a single `@@ -1,1 +1,N @@` hunk whose only old line is that empty
 * line, removed (`-`) or kept as context (` `) when the new file has a
 * blank line.
 */
export function isNewFileDiff(diff: string): boolean {
    if (/^--- \/dev\/null/m.test(diff)) return true;
    const lines = diff.replace(/\r\n/g, '\n').split('\n');
    const header = lines.find((l) => l.startsWith('@@'));
    const m = header ? /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(header) : null;
    if (!m) return false;
    const oldStart = Number(m[1]);
    const oldCount = m[2] === undefined ? 1 : Number(m[2]);
    if (oldStart === 0 && oldCount === 0) return true;
    if (oldStart !== 1 || oldCount > 1) return false;
    let hunks = 0;
    for (const l of lines) {
        if (l.startsWith('@@')) {
            if (++hunks > 1) return false;
        } else if (!(l === '' || l === '-' || l === ' ' || l.startsWith('+') || l.startsWith('---') || l.startsWith('\\'))) {
            return false; // context or removed content: the file existed
        }
    }
    return true;
}

/**
 * Files the chat edited, in the order they were first edited, with each
 * edit (subagent edits included). Rejected and failed edits are left
 * out: they changed nothing.
 */
export function collectFileChanges(messages: ChatMessage[]): FileChangeGroup[] {
    const groups = new Map<string, FileChangeGroup>();
    let seq = 0;
    const walk = (list: ChatMessage[], rootId: string | null) => {
        for (const msg of list) {
            if (msg.type !== 'toolCall') continue;
            const root = rootId ?? msg.id;
            const details = msg.details;
            if (details?.type === 'fileChange' && msg.status !== 'rejected' && msg.status !== 'failed') {
                const d = details as FileChangeDetails;
                const edit: FileEdit = {
                    toolCallId: msg.id,
                    rootToolCallId: root,
                    nested: rootId !== null,
                    path: d.path,
                    diff: d.diff ?? '',
                    added: d.linesAdded ?? 0,
                    removed: d.linesRemoved ?? 0,
                    status: msg.status,
                    pending: msg.manualApproval && msg.status === 'run',
                };
                let group = groups.get(d.path);
                if (!group) {
                    group = { path: d.path, edits: [], added: 0, removed: 0, status: 'M', pending: false, lastSeq: 0 };
                    groups.set(d.path, group);
                }
                group.edits.push(edit);
                group.lastSeq = seq++;
                if (edit.pending) {
                    group.pending = true;
                } else {
                    group.added += edit.added;
                    group.removed += edit.removed;
                }
            }
            if (msg.subagentMessages?.length) walk(msg.subagentMessages, root);
        }
    };
    walk(messages, null);
    for (const group of groups.values()) {
        const first = group.edits.find((e) => !e.pending) ?? group.edits[0];
        group.status = first && isNewFileDiff(first.diff) ? 'A' : 'M';
    }
    return [...groups.values()];
}

/** What comes after a prompt (it included), to say what a rollback or an edit undoes. */
export interface ChangesSincePrompt {
    /** The files ECA's tools changed since (workspace-relative), with their applied lines. */
    files: Array<{ path: string; added: number; removed: number }>;
    /** Shell commands run since (a rollback can't undo what they did). */
    commands: string[];
    /** Turns from this prompt on (this one included). */
    turns: number;
}

/** Messages of the turn a prompt starts: from it to the next prompt. */
export function turnMessages(messages: ChatMessage[], contentId: string): ChatMessage[] {
    const start = messages.findIndex((m) => m.type === 'text' && m.role === 'user' && m.contentId === contentId);
    if (start < 0) return [];
    const next = messages.findIndex((m, i) => i > start && m.type === 'text' && m.role === 'user');
    return messages.slice(start, next < 0 ? undefined : next);
}

export function changesSincePrompt(messages: ChatMessage[], contentId: string, workspacePath?: string): ChangesSincePrompt | null {
    const start = messages.findIndex((m) => m.type === 'text' && m.role === 'user' && m.contentId === contentId);
    if (start < 0) return null;
    const after = messages.slice(start);
    const files = collectFileChanges(after)
        .filter((g) => g.edits.some((e) => !e.pending))
        .map((g) => ({ path: relativeToWorkspace(g.path, workspacePath), added: g.added, removed: g.removed }));
    const commands = new Set<string>();
    for (const m of after) {
        if (m.type !== 'toolCall' || m.status === 'rejected' || m.details?.type !== 'shellCommand') continue;
        const cmds = (m.details as ShellCommandDetails).commands ?? [];
        const line = cmds.map((c) => [c.command, ...(c.args ?? [])].join(' ')).join(' && ');
        if (line) commands.add(line);
    }
    const turns = after.filter((m) => m.type === 'text' && m.role === 'user').length;
    return { files, commands: [...commands], turns };
}

/** The most recently edited file (the Changes tab's default). */
export function latestChangedPath(groups: FileChangeGroup[]): string | null {
    let latest: FileChangeGroup | null = null;
    for (const g of groups) if (!latest || g.lastSeq > latest.lastSeq) latest = g;
    return latest?.path ?? null;
}

// ── Context ──

export interface SubagentRun {
    toolCallId: string;
    agent: string;
    task: string;
    model?: string;
    step?: number;
    maxSteps?: number;
    status: ToolCallStatus;
}

/** Subagents the chat started (top level only), oldest first. */
export function collectSubagents(messages: ChatMessage[]): SubagentRun[] {
    const out: SubagentRun[] = [];
    for (const msg of messages) {
        if (msg.type !== 'toolCall' || msg.details?.type !== 'subagent') continue;
        const d = msg.details as SubagentDetails;
        out.push({
            toolCallId: msg.id,
            agent: d.agentName || 'subagent',
            task: msg.summary || '',
            model: d.model,
            step: d.step,
            maxSteps: d.maxSteps,
            status: msg.status,
        });
    }
    return out;
}

// ── Outline ──

export type OutlineKind = 'prompt' | 'flag' | 'edits' | 'approval' | 'heading';

export interface OutlineEntry {
    /** Stable while the chat grows (streaming appends, nothing shifts). */
    key: string;
    kind: OutlineKind;
    label: string;
    /** The message's index, which is its row in the messages scroller. */
    index: number;
    /** heading: which occurrence of this text in its answer (0-based). */
    occurrence?: number;
    /** edits / approval: the tool call's card. */
    toolCallId?: string;
}

const MAX_HEADINGS_PER_ANSWER = 12;
const MAX_PROMPT_LABEL = 200;

/** Text as compared between an answer's markdown and its rendered headings. */
export function normalizeHeadingText(s: string): string {
    return s.replace(/\s+/g, ' ').trim().replace(/\s*:$/, '');
}

/** Inline markdown reduced to its text: `code`, **bold**, *emphasis*, [links](…), tags. */
export function markdownInlineText(s: string): string {
    // Escaped characters (`\*`) are set aside first: they are text.
    return normalizeHeadingText(
        s
            .replace(/\\([\\`*_{}[\]()#+\-.!])/g, (_, c: string) => `\u0000${c.charCodeAt(0)}\u0000`)
            .replace(/`+([^`]*)`+/g, '$1')
            .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/<[^>]+>/g, '')
            .replace(/(\*\*|__)(.+?)\1/g, '$2')
            .replace(/(^|[^\w*])\*(?!\s)([^*]+?)\*(?!\w)/g, '$1$2')
            .replace(/\u0000(\d+)\u0000/g, (_, n: string) => String.fromCharCode(Number(n))),
    );
}

/**
 * Headings of an answer: markdown `#` to `###` headings and lines that
 * are only bold text (a common way to title a part of an answer), code
 * blocks skipped; at most MAX_HEADINGS_PER_ANSWER.
 */
export function answerHeadings(markdown: string): string[] {
    const out: string[] = [];
    let fence: string | null = null;
    for (const raw of markdown.split('\n')) {
        const line = raw.replace(/\r$/, '');
        const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
        if (f) {
            if (fence === null) fence = f[1][0];
            else if (f[1][0] === fence) fence = null;
            continue;
        }
        if (fence !== null) continue;
        let text: string | null = null;
        const h = /^ {0,3}#{1,3}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
        if (h) {
            text = h[1];
        } else {
            const b = /^ {0,3}(\*\*|__)(.+?)\1[ \t]*:?[ \t]*$/.exec(line);
            if (b && !b[2].includes(b[1])) text = b[2];
        }
        const label = text === null ? '' : markdownInlineText(text);
        if (label) {
            out.push(label);
            if (out.length >= MAX_HEADINGS_PER_ANSWER) break;
        }
    }
    return out;
}

/** A prompt as one line (an editor's context block dropped). */
export function promptLabel(text: string): string {
    const line = text
        .replace(/<editor-state[\s\S]*?<\/editor-state>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return line.length > MAX_PROMPT_LABEL ? line.slice(0, MAX_PROMPT_LABEL) + '…' : line;
}

// Messages are immutable (redux): an answer is parsed again only when
// it changes, i.e. while it streams.
const headingsCache = new WeakMap<ChatMessage, string[]>();

function cachedHeadings(msg: Extract<ChatMessage, { type: 'text' }>): string[] {
    let headings = headingsCache.get(msg);
    if (!headings) {
        headings = answerHeadings(msg.value);
        headingsCache.set(msg, headings);
    }
    return headings;
}

/** Files a tool call edited (its subagent's edits included) and whether it awaits approval. */
function toolCallActivity(msg: ChatMessage): { paths: string[]; pending: boolean } {
    const paths: string[] = [];
    let pending = false;
    const walk = (m: ChatMessage) => {
        if (m.type !== 'toolCall') return;
        const waiting = m.manualApproval && m.status === 'run';
        if (waiting) pending = true;
        if (m.details?.type === 'fileChange' && !waiting && m.status !== 'rejected' && m.status !== 'failed') {
            paths.push((m.details as FileChangeDetails).path);
        }
        m.subagentMessages?.forEach(walk);
    };
    walk(msg);
    return { paths, pending };
}

/**
 * The chat's outline: each prompt, then what its turn did — one
 * "Edited N files" entry (at its first edit), tool calls awaiting
 * approval, the answers' headings — and the user's flags, in order.
 */
export function outlineEntries(messages: ChatMessage[]): OutlineEntry[] {
    const out: OutlineEntry[] = [];
    const turns: Array<{ entry: OutlineEntry; paths: Set<string> }> = [];
    let turn: { entry: OutlineEntry; paths: Set<string> } | null = null;
    messages.forEach((msg, index) => {
        // Keys follow the message (its uid), not where it sits: older
        // messages paged in above don't renumber the outline.
        const id = msg.uid ?? `i${index}`;
        if (msg.type === 'text' && msg.role === 'user') {
            const label = promptLabel(msg.value);
            if (label) out.push({ key: `p${id}`, kind: 'prompt', label, index });
            turn = null;
        } else if (msg.type === 'text' && msg.role === 'assistant') {
            const seen = new Map<string, number>();
            cachedHeadings(msg).forEach((label, i) => {
                const occurrence = seen.get(label) ?? 0;
                seen.set(label, occurrence + 1);
                out.push({ key: `h${id}.${i}`, kind: 'heading', label, index, occurrence });
            });
        } else if (msg.type === 'flag') {
            out.push({ key: `f${id}`, kind: 'flag', label: msg.text || 'Flag', index });
        } else if (msg.type === 'toolCall') {
            const { paths, pending } = toolCallActivity(msg);
            if (pending) {
                out.push({ key: `a${id}`, kind: 'approval', label: 'Needs your approval', index, toolCallId: msg.id });
            }
            if (paths.length > 0) {
                if (!turn) {
                    turn = { entry: { key: `e${id}`, kind: 'edits', label: '', index, toolCallId: msg.id }, paths: new Set() };
                    turns.push(turn);
                    out.push(turn.entry);
                }
                for (const p of paths) turn.paths.add(p);
            }
        }
    });
    for (const t of turns) {
        t.entry.label = `Edited ${t.paths.size} ${t.paths.size === 1 ? 'file' : 'files'}`;
    }
    return out;
}

/** "src/main/" and "main.ts" of a path (either separator). */
export function splitPath(path: string): { dir: string; name: string } {
    const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
    return i < 0 ? { dir: '', name: path } : { dir: path.slice(0, i + 1), name: path.slice(i + 1) };
}

/**
 * A file path relative to the workspace when it is inside it. The
 * workspace comes as the shell shows it: `~/dev/app` (home-relative) or
 * an absolute path; tool calls usually give absolute file paths.
 */
export function relativeToWorkspace(filePath: string, workspacePath: string | undefined): string {
    if (!workspacePath) return filePath;
    const norm = (s: string) => s.replace(/\\/g, '/').replace(/\/+$/, '');
    const file = norm(filePath);
    const root = norm(workspacePath);
    if (root.startsWith('~')) {
        // "~/dev/app" → find "/dev/app/" in "/home/me/dev/app/src/x.ts".
        const tail = root.slice(1);
        const i = tail ? file.indexOf(tail + '/') : -1;
        return i >= 0 ? file.slice(i + tail.length + 1) : filePath;
    }
    return root && file.startsWith(root + '/') ? file.slice(root.length + 1) : filePath;
}
