// In-page link with the eca-desktop shell.
//
// On the desktop host the webview shares its document with the desktop
// shell (sidebar, menus, toasts), so the desktop-only chrome talks to it
// through window CustomEvents rather than the editor transport:
//
//   shell → webview
//     eca-desktop:state        DesktopState (workspaces, chats, selection)
//     eca-desktop:menu-result  { requestId, id | null } answering a `menu` action
//     eca-desktop:confirm-result { requestId, result: ok | cancel | alt } answering a `confirm` action
//     eca-desktop:rename-top   { chatId } start renaming in the top bar
//   webview → shell
//     eca-desktop:request-state  ask for the state (on mount)
//     eca-desktop:action         { type, ...data }
//
// Mirror of eca-desktop/src/renderer/shell/webview-link.ts — keep in sync.
// Nothing here runs on other hosts: callers gate on `isDesktop()`.

import { editorName } from '../util';

export type DesktopWorkspaceStatus = 'sleeping' | 'starting' | 'running' | 'failed';

export interface DesktopWorkspace {
    id: string;
    name: string;
    path: string;
    status: DesktopWorkspaceStatus;
    progress: { label: string; n: number; total: number } | null;
    error: { title: string; detail: string } | null;
    serverVersion: string | null;
}

/** App preferences (eca-desktop's preferences-store.ts). Unset = default. */
export interface DesktopPrefs {
    /** `dark` | `light` | `system` | `custom:<id>` (a user theme). */
    theme?: string;
    accent?: string;
    uiFont?: string;
    codeFont?: string;
    chatWidth?: 'auto' | 'comfortable' | 'wide' | 'full';
    /** Grow the chat text a little on wide chats. Unset = on. */
    growChatText?: boolean;
    /** The chat's side panel. Unset = auto (open on wide windows). */
    sidePanel?: 'auto' | 'open' | 'closed';
    /** Docked side panel width in px. Unset = 28 % of the area (380–640). */
    sidePanelWidth?: number;
    density?: 'comfortable' | 'compact';
    notifyFinished?: boolean;
    notifyApproval?: boolean;
    systemNotifications?: boolean;
    startupRestore?: 'restore' | 'restore-new' | 'empty';
    autoSleepMinutes?: number;
    maxAwakeWorkspaces?: number;
    deleteMode?: 'undo' | 'confirm';
    /** What Enter does while ECA works (Ctrl/⌘+Enter does the other). Unset = steer. */
    enterWhileWorking?: 'steer' | 'queue';
    /** How files named in the chat open (Ctrl/⌘+click, "Open"). Unset = the system's default app. */
    openFilesWith?: 'system' | 'vscode' | 'cursor' | 'zed' | 'custom';
    /** The command of `openFilesWith: 'custom'` ({file}, {line}). */
    openFilesCommand?: string;
    /** Animations. Unset = follow the system's reduced motion. */
    motion?: 'system' | 'reduce' | 'full';
    serverBinaryPath?: string;
    resolveShellEnv?: boolean;
    shellEnvResolutionTimeoutMs?: number;
    /** Send the app's PID on `initialize`, so the server exits with it. Unset = on. */
    sendProcessId?: boolean;
    [key: string]: unknown;
}

export interface DesktopRecent {
    uri: string;
    name: string;
    path: string;
    chatCount: number;
    inSidebar: boolean;
}

export interface DesktopChat {
    id: string;
    workspaceId: string;
    title: string;
    status: 'idle' | 'running' | 'approval';
    updatedAt: number;
    pinned: boolean;
    archived: boolean;
    unread: boolean;
    draft: boolean;
    messageCount?: number;
    model?: string;
}

/** A user theme from ~/.config/eca-desktop/themes (eca-desktop's themes.ts). */
export interface DesktopTheme {
    id: string;
    name: string;
    base: 'dark' | 'light';
    preview: { background: string; sidebar: string; line: string; foreground: string; accent: string };
    /** Why the file can't be used. */
    error?: string;
    /** Keys of the file that were ignored (the rest applies). */
    warnings?: string[];
}

export interface DesktopState {
    platform: 'mac' | 'win' | 'linux';
    appVersion: string | null;
    activeWorkspaceId: string | null;
    selectedId: string | null;
    prefs: DesktopPrefs;
    recents: DesktopRecent[];
    workspaces: DesktopWorkspace[];
    chats: DesktopChat[];
    themes?: DesktopTheme[];
    themesDir?: string;
}

export const isDesktop = (): boolean => editorName() === 'desktop';

/** Filesystem path of a dropped file (eca-desktop's preload), or null. */
export function droppedFilePath(file: File): string | null {
    const api = (window as unknown as { ecaDesktop?: { pathForFile?: (f: File) => string } }).ecaDesktop;
    try {
        return api?.pathForFile?.(file) || null;
    } catch {
        return null;
    }
}

/** Ask the shell to do something (open a chat, a menu, the palette…). */
export function desktopAction(type: string, data: Record<string, unknown> = {}): void {
    window.dispatchEvent(new CustomEvent('eca-desktop:action', { detail: { ...data, type } }));
}

export interface AnchorRect {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

export function rectOf(el: Element): AnchorRect {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
}

/** Item of a shell menu. `icon` is a shell icon name (lucide-style). */
export interface ShellMenuItem {
    id?: string;
    label?: string;
    desc?: string;
    icon?: string;
    right?: string;
    kbd?: string;
    checked?: boolean;
    disabled?: boolean;
    danger?: boolean;
    header?: string;
    sep?: boolean;
    /** Extra text the menu's filter box matches. */
    search?: string;
}

export interface ShellMenuOptions {
    side?: 'top' | 'bottom';
    align?: 'start' | 'end';
    width?: number;
    /** Placeholder of a filter box at the top of the menu. */
    search?: string;
    /** Leading check column (radio-like menus). */
    checks?: boolean;
}

let menuSeq = 0;
const pendingMenus = new Map<number, (id: string | null) => void>();
// Clicking the trigger of an open menu closes it (the shell closes menus
// on any outside mousedown): ignore the click that follows that close.
const closedAt = new WeakMap<Element, number>();
let openTrigger: Element | null = null;
let listeningForMenus = false;

function listenForMenuResults(): void {
    if (listeningForMenus) return;
    listeningForMenus = true;
    window.addEventListener('eca-desktop:menu-result', (ev) => {
        const { requestId, id } = (ev as CustomEvent<{ requestId: number; id: string | null }>).detail ?? {};
        const resolve = pendingMenus.get(requestId);
        if (!resolve) return;
        pendingMenus.delete(requestId);
        resolve(id ?? null);
    });
}

/**
 * Open one of the shell's menus next to `trigger`. Resolves with the
 * chosen item's id, or null when the menu was dismissed.
 */
export function shellMenu(trigger: Element, items: ShellMenuItem[], opts: ShellMenuOptions = {}): Promise<string | null> {
    listenForMenuResults();
    const last = closedAt.get(trigger);
    if (last !== undefined && Date.now() - last < 300) {
        closedAt.delete(trigger);
        return Promise.resolve(null);
    }
    const requestId = ++menuSeq;
    openTrigger = trigger;
    return new Promise((resolve) => {
        pendingMenus.set(requestId, (id) => {
            if (openTrigger === trigger) {
                closedAt.set(trigger, Date.now());
                openTrigger = null;
            }
            resolve(id);
        });
        desktopAction('menu', { requestId, anchor: rectOf(trigger), items, ...opts });
    });
}

export interface ShellConfirmOptions {
    title: string;
    text: string;
    /** Files the action touches (workspace-relative paths, with their line counts). */
    files?: Array<{ path: string; added: number; removed: number }>;
    /** A warning shown above the buttons. */
    caveat?: string;
    /** A third way out, shown as "<altLead> <altLabel>" (answers `alt`). */
    altLead?: string;
    altLabel?: string;
    confirmLabel: string;
    danger?: boolean;
}

let confirmSeq = 0;
const pendingConfirms = new Map<number, (result: 'ok' | 'cancel' | 'alt') => void>();
let listeningForConfirms = false;

/** Ask the shell for a confirmation dialog; resolves with the user's answer. */
export function shellConfirm(opts: ShellConfirmOptions): Promise<'ok' | 'cancel' | 'alt'> {
    if (!listeningForConfirms) {
        listeningForConfirms = true;
        window.addEventListener('eca-desktop:confirm-result', (ev) => {
            const { requestId, result } = (ev as CustomEvent<{ requestId: number; result: 'ok' | 'cancel' | 'alt' }>).detail ?? {};
            const resolve = pendingConfirms.get(requestId);
            if (!resolve) return;
            pendingConfirms.delete(requestId);
            resolve(result === 'ok' || result === 'alt' ? result : 'cancel');
        });
    }
    const requestId = ++confirmSeq;
    return new Promise((resolve) => {
        pendingConfirms.set(requestId, resolve);
        desktopAction('confirm', { requestId, ...opts });
    });
}

/** Subscribe to a shell → webview event; returns the unsubscribe function. */
export function onShellEvent<T>(name: 'eca-desktop:state' | 'eca-desktop:rename-top' | 'eca-desktop:load-all-history', handler: (detail: T) => void): () => void {
    const listener = (ev: Event) => handler((ev as CustomEvent<T>).detail);
    window.addEventListener(name, listener);
    return () => window.removeEventListener(name, listener);
}

export function requestDesktopState(): void {
    window.dispatchEvent(new CustomEvent('eca-desktop:request-state'));
}

/**
 * Whether a document-level approval shortcut (Enter / Shift+Enter / Esc
 * answering a pending tool call) must be ignored on the desktop host:
 * the key was already handled (the composer sent or stopped, a shell
 * menu used it), or it was typed in the shell's own UI (sidebar, menus,
 * dialogs), in a text field, or in a composer that has text.
 */
export function approvalKeyBlocked(e: KeyboardEvent): boolean {
    if (!isDesktop()) return false;
    if (e.defaultPrevented) return true;
    const t = e.target;
    if (!(t instanceof Element)) return false;
    if (t.closest('#sidebar, #empty-state, #sh-layer')) return true;
    if (t instanceof HTMLInputElement || t instanceof HTMLSelectElement) return true;
    if (t instanceof HTMLTextAreaElement) return t.value.trim() !== '';
    // Enter on a focused button or link activates that instead.
    if (e.key === 'Enter' && t.closest('button, a, [role="button"]')) return true;
    return t instanceof HTMLElement && t.isContentEditable;
}

/** Platform-aware shortcut label: "Mod+Shift+K" → "⌘⇧K" / "Ctrl+Shift+K". */
export function keyLabel(combo: string, platform: DesktopState['platform'] | undefined): string {
    const mac = platform === 'mac';
    const map: Record<string, string> = mac
        ? { Mod: '⌘', Ctrl: '⌃', Shift: '⇧', Alt: '⌥', Enter: '↩', Esc: 'Esc' }
        : { Mod: 'Ctrl', Ctrl: 'Ctrl', Shift: 'Shift', Alt: 'Alt', Enter: 'Enter', Esc: 'Esc' };
    const parts = combo.split('+').map((p) => map[p] ?? p);
    return mac ? parts.join('') : parts.join('+');
}
