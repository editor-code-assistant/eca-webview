import { ReactNode, useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { DesktopIcon } from '../../../desktop/DesktopIcon';
import { DesktopPrefs, DesktopWorkspace, desktopAction, keyLabel } from '../../../desktop/link';
import { getLocalStorage, setLocalStorage } from '../../../localStorage';
import { selectDesktop } from '../../../redux/slices/desktop';

// Desktop-only sections of the unified Settings: app preferences live in
// eca-desktop (preferences-store.ts) and are read from the shell's state
// and written through `desktopAction('setPreferences', { patch })`.

const DOCS_URL = 'https://eca.dev';
const ISSUES_URL = 'https://github.com/editor-code-assistant/eca-desktop/issues';
const CHANGELOG_URL = 'https://github.com/editor-code-assistant/eca-desktop/blob/master/CHANGELOG.md';

// ── Building blocks ──

export function Group({ title, children }: { title?: string; children: ReactNode }) {
    return (
        <div className="d-set-group">
            {title && <div className="d-set-group-title">{title}</div>}
            {children}
        </div>
    );
}

export function Card({ children }: { children: ReactNode }) {
    return <div className="d-set-card">{children}</div>;
}

export function Row({ title, desc, stack, children }: { title: ReactNode; desc?: ReactNode; stack?: boolean; children?: ReactNode }) {
    return (
        <div className={`d-set-row${stack ? ' stack' : ''}`}>
            <div className="lbl">
                <div className="t">{title}</div>
                {desc && <div className="d">{desc}</div>}
            </div>
            {children && <div className="ctl">{children}</div>}
        </div>
    );
}

export function Note({ warn, children }: { warn?: boolean; children: ReactNode }) {
    return (
        <div className={`d-set-note${warn ? ' warn' : ''}`}>
            <DesktopIcon name={warn ? 'alert' : 'info'} size={15} />
            <span>{children}</span>
        </div>
    );
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
    return (
        <button
            type="button"
            className={`d-switch${on ? ' on' : ''}`}
            role="switch"
            aria-checked={on}
            aria-label={label}
            onClick={() => onChange(!on)}
        />
    );
}

/**
 * A choice of a few options, as a radio group: one Tab stop (the chosen
 * option), the arrow keys pick another.
 */
function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: Array<[T, string]>; onChange: (v: T) => void; label?: string }) {
    const pick = (e: React.KeyboardEvent<HTMLDivElement>) => {
        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        const at = Math.max(0, options.findIndex(([v]) => v === value));
        const next = (at + step + options.length) % options.length;
        onChange(options[next][0]);
        const buttons = e.currentTarget.querySelectorAll<HTMLButtonElement>('button');
        buttons[next]?.focus();
    };
    return (
        <div className="d-seg" role="radiogroup" aria-label={label} onKeyDown={pick}>
            {options.map(([v, text]) => (
                <button
                    type="button"
                    key={v}
                    role="radio"
                    aria-checked={v === value}
                    tabIndex={v === value || !options.some(([o]) => o === value) ? 0 : -1}
                    className={v === value ? 'on' : ''}
                    onClick={() => onChange(v)}
                >
                    {text}
                </button>
            ))}
        </div>
    );
}

function Select<T extends string | number>({ value, options, onChange, label }: {
    value: T;
    options: Array<[T, string]>;
    onChange: (v: T) => void;
    label: string;
}) {
    // A value set by hand in preferences.json stays selectable.
    const all = options.some(([v]) => v === value) ? options : [...options, [value, String(value)] as [T, string]];
    return (
        <select
            className="d-select"
            aria-label={label}
            value={String(value)}
            onChange={(e) => {
                const hit = all.find(([v]) => String(v) === e.target.value);
                if (hit) onChange(hit[0]);
            }}
        >
            {all.map(([v, text]) => <option key={String(v)} value={String(v)}>{text}</option>)}
        </select>
    );
}

/** A command line saved on Enter or when leaving the field (Esc puts the saved one back). */
function CommandInput({ value, onSave }: { value: string; onSave: (v: string) => void }) {
    const [draft, setDraft] = useState(value);
    useEffect(() => setDraft(value), [value]);
    const commit = () => {
        const next = draft.trim();
        if (next !== value) onSave(next);
    };
    return (
        <input
            className="d-input d-mono"
            placeholder="idea --line {line} {file}"
            value={draft}
            spellCheck={false}
            aria-label="Command to open files"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
                if (e.key === 'Enter') commit();
                if (e.key === 'Escape') setDraft(value);
            }}
        />
    );
}

function usePrefs(): DesktopPrefs {
    return useSelector(selectDesktop)?.prefs ?? {};
}

function setPrefs(patch: Partial<DesktopPrefs>): void {
    desktopAction('setPreferences', { patch });
}

// ── General ──

export function GeneralSection() {
    const p = usePrefs();
    const platform = useSelector(selectDesktop)?.platform;
    const sleepAfter = p.autoSleepMinutes ?? 30;
    const maxAwake = p.maxAwakeWorkspaces ?? 3;
    const minutes = (n: number) => (n === 0 ? 'Never' : n % 60 === 0 ? `${n / 60} hour${n === 60 ? '' : 's'}` : `${n} minutes`);
    return (
        <>
            <p className="d-set-desc">How ECA Desktop behaves day to day.</p>
            <Group title="Workspaces">
                <Card>
                    <Row
                        title="When ECA starts"
                        desc="Workspaces you had open come back in the sidebar. Only the one you were using starts its server; the others wake up when you open one of their chats."
                    >
                        <Select
                            label="When ECA starts"
                            value={p.startupRestore ?? 'restore'}
                            options={[
                                ['restore', 'Reopen workspaces and the last chat'],
                                ['restore-new', 'Reopen workspaces on a new chat'],
                                ['empty', 'Start with an empty sidebar'],
                            ]}
                            onChange={(v) => setPrefs({ startupRestore: v })}
                        />
                    </Row>
                    <Row
                        title="Put idle workspaces to sleep after"
                        desc="Stops a background workspace's ECA server when you haven't used it for a while. Its chats stay listed — opening one wakes it up."
                    >
                        <Select
                            label="Put idle workspaces to sleep after"
                            value={sleepAfter}
                            options={[15, 30, 60, 240, 0].map((n): [number, string] => [n, minutes(n)])}
                            onChange={(v) => setPrefs({ autoSleepMinutes: v })}
                        />
                    </Row>
                    <Row title="Keep at most this many awake" desc="Waking one more puts the least recently used idle workspace to sleep.">
                        <Select
                            label="Keep at most this many awake"
                            value={maxAwake}
                            options={[2, 3, 5, 10, 0].map((n): [number, string] => [n, n === 0 ? 'Unlimited' : String(n)])}
                            onChange={(v) => setPrefs({ maxAwakeWorkspaces: v })}
                        />
                    </Row>
                </Card>
            </Group>
            <Group title="Chats">
                <Card>
                    <Row
                        title="When deleting a chat"
                        desc="Chats are deleted on the server. With undo, the deletion waits a few seconds so you can take it back."
                    >
                        <Seg
                            label="When deleting a chat"
                            value={p.deleteMode ?? 'undo'}
                            options={[['undo', 'Delete with undo'], ['confirm', 'Always ask']]}
                            onChange={(v) => setPrefs({ deleteMode: v })}
                        />
                    </Row>
                    <Row
                        title="While ECA works, Enter"
                        desc={`Steering adds your message to what ECA is doing, at its next step; a queued one is sent when it finishes. ${keyLabel('Mod+Enter', platform)} does the other.`}
                    >
                        <Seg
                            label="While ECA works, Enter"
                            value={p.enterWhileWorking ?? 'steer'}
                            options={[['steer', 'Steers'], ['queue', 'Queues']]}
                            onChange={(v) => setPrefs({ enterWhileWorking: v })}
                        />
                    </Row>
                </Card>
            </Group>
            <Group title="Files">
                <Card>
                    <Row
                        title="Open files in"
                        desc={`A click on a file the chat names previews it in the side panel; ${keyLabel('Mod', platform)}+click, and the preview's Open, open it here.`}
                    >
                        <Select
                            label="Open files in"
                            value={p.openFilesWith ?? 'system'}
                            options={[
                                ['system', 'The system’s default app'],
                                ['vscode', 'VS Code'],
                                ['cursor', 'Cursor'],
                                ['zed', 'Zed'],
                                ['custom', 'A command of my own…'],
                            ]}
                            onChange={(v) => setPrefs({ openFilesWith: v })}
                        />
                    </Row>
                    {p.openFilesWith === 'custom' && (
                        <Row
                            stack
                            title="Command"
                            desc={<><span className="d-mono">{'{file}'}</span> and <span className="d-mono">{'{line}'}</span> are filled in, e.g. <span className="d-mono">{'idea --line {line} {file}'}</span>. Your shell’s PATH applies.</>}
                        >
                            <CommandInput value={p.openFilesCommand ?? ''} onSave={(v) => setPrefs({ openFilesCommand: v })} />
                        </Row>
                    )}
                </Card>
            </Group>
            <Group title="Notifications">
                <Card>
                    <Row title="A background chat finishes" desc="A toast (plus the unread dot) when a chat you're not looking at is done.">
                        <Switch
                            label="A background chat finishes"
                            on={p.notifyFinished !== false}
                            onChange={(on) => setPrefs({ notifyFinished: on })}
                        />
                    </Row>
                    <Row title="A chat needs your approval" desc="Never miss a tool call waiting on you in another chat or workspace.">
                        <Switch
                            label="A chat needs your approval"
                            on={p.notifyApproval !== false}
                            onChange={(on) => setPrefs({ notifyApproval: on })}
                        />
                    </Row>
                    <Row
                        title="Use system notifications when ECA is in the background"
                        desc="Otherwise you'll find a toast when you come back. Crashed servers are always reported."
                    >
                        <Switch
                            label="Use system notifications when ECA is in the background"
                            on={p.systemNotifications !== false}
                            onChange={(on) => setPrefs({ systemNotifications: on })}
                        />
                    </Row>
                </Card>
            </Group>
        </>
    );
}

// ── Appearance ──

interface ThemeCardSpec {
    id: string;
    label: string;
    icon: 'moon' | 'sun' | 'monitor' | 'palette';
    /** Preview colors; `split` paints System half dark / half light. */
    main: string;
    side: string;
    line: string;
    accent?: string;
    split?: boolean;
    custom?: boolean;
    error?: string;
    /** Keys of the theme file that were ignored (the rest applies). */
    warnings?: string[];
}

const BUILT_IN_THEMES: ThemeCardSpec[] = [
    { id: 'dark', label: 'Dark', icon: 'moon', side: '#080808', main: '#0c0c0c', line: '#2a2a2a' },
    { id: 'light', label: 'Light', icon: 'sun', side: '#f1f3f5', main: '#ffffff', line: '#dde1e6' },
    { id: 'system', label: 'System', icon: 'monitor', side: 'transparent', main: '#0c0c0c', line: '#8a8f98', split: true },
];

const ACCENTS = ['#00a5b8', '#3b82f6', '#8b5cf6', '#22c55e', '#f59e0b', '#ec4899', '#ef4444'];

const UI_FONTS: Array<[string, string]> = [
    ['', 'System default'],
    ['Inter, system-ui, sans-serif', 'Inter'],
    ["'Segoe UI', system-ui, sans-serif", 'Segoe UI'],
    ['Roboto, system-ui, sans-serif', 'Roboto'],
    ["'IBM Plex Sans', system-ui, sans-serif", 'IBM Plex Sans'],
    ["'Helvetica Neue', Helvetica, Arial, sans-serif", 'Helvetica'],
];

const CODE_FONTS: Array<[string, string]> = [
    ['', 'Theme default'],
    ["'JetBrains Mono', monospace", 'JetBrains Mono'],
    ["'Fira Code', monospace", 'Fira Code'],
    ["'SF Mono', Menlo, monospace", 'SF Mono / Menlo'],
    ["'Cascadia Code', Consolas, monospace", 'Cascadia Code'],
    ["'Source Code Pro', monospace", 'Source Code Pro'],
    ['ui-monospace, monospace', 'System monospace'],
];

function readFontScale(): number {
    const n = parseFloat(String(getLocalStorage('fontScale') ?? '1'));
    return Number.isFinite(n) && n > 0 ? n : 1;
}

function ThemeCard({ t, on }: { t: ThemeCardSpec; on: boolean }) {
    const accent = t.accent ?? 'var(--d-accent)';
    return (
        <button
            type="button"
            className={`d-theme-card${on ? ' on' : ''}${t.error ? ' broken' : ''}`}
            aria-pressed={on}
            disabled={!!t.error}
            title={t.error
                ? `Can't use this theme: ${t.error}`
                : t.warnings?.length ? `Ignored: ${t.warnings.join(', ')}.` : undefined}
            onClick={() => setPrefs({ theme: t.id })}
        >
            <div className="pv" style={{ background: t.split ? 'linear-gradient(135deg, #0c0c0c 50%, #ffffff 50%)' : t.main }}>
                <div className="ps" style={{ background: t.side }}>
                    <i style={{ background: t.line, width: '80%' }} />
                    <i style={{ background: t.line, width: '60%' }} />
                    <i style={{ background: accent, width: '70%' }} />
                </div>
                <div className="pm">
                    <i style={{ background: t.line, width: '70%' }} />
                    <i style={{ background: t.line, width: '90%' }} />
                    <i style={{ background: t.line, width: '50%' }} />
                    <i style={{ background: accent, width: '30%', marginLeft: 'auto' }} />
                </div>
            </div>
            <div className="nm">
                <DesktopIcon name={t.error ? 'alert' : t.icon} size={12} />
                <span className="nm-t">{t.label}</span>
                {t.error && <span className="d-badge">error</span>}
                {!t.error && !!t.warnings?.length && <span className="d-badge warn">partial</span>}
            </div>
        </button>
    );
}

export function AppearanceSection() {
    const p = usePrefs();
    const shell = useSelector(selectDesktop);
    const theme = p.theme ?? 'dark';
    const userThemes: ThemeCardSpec[] = (shell?.themes ?? []).map((t) => ({
        id: t.id,
        label: t.name,
        icon: 'palette',
        main: t.preview.background,
        side: t.preview.sidebar,
        line: t.preview.line,
        accent: t.preview.accent,
        custom: true,
        ...(t.error ? { error: t.error } : {}),
        ...(t.warnings?.length ? { warnings: t.warnings } : {}),
    }));
    const missing = theme.startsWith('custom:') && !userThemes.some((t) => t.id === theme && !t.error);
    const selectedWarnings = userThemes.find((t) => t.id === theme && !t.error)?.warnings;
    const accent = p.accent ?? '';
    // The color picker reports every intermediate color while dragging:
    // show them right away, save the last one.
    const [customAccent, setCustomAccent] = useState<string | null>(null);
    const accentTimer = useRef<number | undefined>(undefined);
    const pendingAccent = useRef<string | null>(null);
    const pickCustomAccent = (value: string) => {
        setCustomAccent(value);
        pendingAccent.current = value;
        window.clearTimeout(accentTimer.current);
        accentTimer.current = window.setTimeout(() => {
            pendingAccent.current = null;
            setPrefs({ accent: value });
            setCustomAccent(null);
        }, 300);
    };
    // Leaving Settings right after picking a color still saves it.
    useEffect(() => () => {
        window.clearTimeout(accentTimer.current);
        if (pendingAccent.current) setPrefs({ accent: pendingAccent.current });
    }, []);
    const [scale, setScale] = useState(readFontScale);
    const applyScale = (value: number) => {
        const rounded = Math.round(Math.max(0.8, Math.min(1.6, value)) * 100) / 100;
        document.documentElement.style.setProperty('--eca-font-size', `${rounded}em`);
        setLocalStorage('fontScale', rounded);
        setScale(rounded);
    };
    // The zoom shortcuts change it too (they set `--eca-font-size` on
    // <html>, then save it): stay in sync.
    useEffect(() => {
        const observer = new MutationObserver(() => {
            const now = readFontScale();
            setScale((cur) => (cur === now ? cur : now));
        });
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
        return () => observer.disconnect();
    }, []);
    return (
        <>
            <Group title="Theme">
                <div className="d-theme-cards">
                    {[...BUILT_IN_THEMES, ...userThemes].map((t) => <ThemeCard key={t.id} t={t} on={theme === t.id} />)}
                </div>
                {missing && (
                    <Note warn>
                        The selected theme (<code>{theme.slice('custom:'.length)}</code>) isn't in the themes folder anymore — using Dark.
                    </Note>
                )}
                {!!selectedWarnings?.length && (
                    <Note warn>
                        Part of the selected theme was ignored: {selectedWarnings.join(', ')}. The rest applies.
                    </Note>
                )}
                <Note>
                    Add your own themes as JSON files in <code>{shell?.themesDir || '~/.config/eca-desktop/themes'}</code> — colors
                    and fonts over the Dark or Light base, applied live when you save.{' '}
                    <button type="button" className="d-link" onClick={() => desktopAction('openThemesFolder')}>Open themes folder</button>
                    {' · '}
                    <button type="button" className="d-link" onClick={() => desktopAction('importTheme')}>Import theme…</button>
                </Note>
            </Group>
            <Group>
                <Card>
                    <Row title="Accent color" desc="Buttons, selection and focus.">
                        <div className="d-swatches" role="radiogroup" aria-label="Accent color">
                            {ACCENTS.map((c) => {
                                // Unset = the theme's own accent: the ECA teal (first
                                // swatch) for the built-in themes.
                                const builtIn = !theme.startsWith('custom:');
                                const on = accent ? accent === c : builtIn && c === ACCENTS[0];
                                return (
                                    <button
                                        type="button"
                                        key={c}
                                        role="radio"
                                        aria-checked={on}
                                        aria-label={`Accent ${c}`}
                                        className={`d-swatch${on ? ' on' : ''}`}
                                        style={{ background: c }}
                                        onClick={() => setPrefs({ accent: builtIn && c === ACCENTS[0] ? '' : c })}
                                    />
                                );
                            })}
                            <input
                                type="color"
                                className={`d-swatch-custom${accent && !ACCENTS.includes(accent) ? ' on' : ''}`}
                                aria-label="Custom accent color"
                                title="Custom color"
                                value={customAccent ?? (accent || '#00a5b8')}
                                onChange={(e) => pickCustomAccent(e.target.value)}
                            />
                            {accent && <button type="button" className="d-btn sm ghost" onClick={() => setPrefs({ accent: '' })}>Reset</button>}
                        </div>
                    </Row>
                    <Row title="Text size" desc="Chat and composer text. Also Ctrl/⌘ + and −.">
                        <input
                            type="range"
                            className="d-range"
                            min={0.8}
                            max={1.6}
                            step={0.05}
                            value={scale}
                            aria-label="Text size"
                            onChange={(e) => applyScale(Number(e.target.value))}
                        />
                        <span className="d-set-value">{Math.round(scale * 100)}%</span>
                        {scale !== 1 && <button type="button" className="d-btn sm ghost" onClick={() => applyScale(1)}>Reset</button>}
                    </Row>
                    <Row title="Interface font" desc="Sidebar, menus and chat text.">
                        <Select label="Interface font" value={p.uiFont ?? ''} options={UI_FONTS} onChange={(v) => setPrefs({ uiFont: v })} />
                    </Row>
                    <Row title="Code font" desc="Code blocks, diffs, logs and the config editor.">
                        <Select label="Code font" value={p.codeFont ?? ''} options={CODE_FONTS} onChange={(v) => setPrefs({ codeFont: v })} />
                    </Row>
                    <Row
                        title="Chat width"
                        desc="On large windows. Auto follows the window: 80% of the chat area, from 52em up to 100em. The others stay fixed."
                    >
                        <Seg
                            label="Chat width"
                            value={p.chatWidth ?? 'auto'}
                            options={[['auto', 'Auto'], ['comfortable', 'Comfortable'], ['wide', 'Wide'], ['full', 'Full']]}
                            onChange={(v) => setPrefs({ chatWidth: v })}
                        />
                    </Row>
                    <Row title="Grow the text with the chat" desc="The chat text gets up to 12% bigger when the column gets very wide.">
                        <Switch on={p.growChatText ?? true} label="Grow the text with the chat" onChange={(on) => setPrefs({ growChatText: on })} />
                    </Row>
                    <Row
                        title="Side panel"
                        desc={`The chat's changes, tasks and context next to it. Auto opens it on wide windows. Also ${keyLabel('Mod+Alt+B', shell?.platform)}.`}
                    >
                        <Seg
                            label="Side panel"
                            value={p.sidePanel ?? 'auto'}
                            options={[['auto', 'Auto'], ['open', 'Open'], ['closed', 'Closed']]}
                            onChange={(v) => setPrefs({ sidePanel: v })}
                        />
                    </Row>
                    <Row title="Sidebar density">
                        <Seg
                            label="Sidebar density"
                            value={p.density ?? 'comfortable'}
                            options={[['comfortable', 'Comfortable'], ['compact', 'Compact']]}
                            onChange={(v) => setPrefs({ density: v })}
                        />
                    </Row>
                    <Row
                        title="Motion"
                        desc="Animations as messages come in, panels open and cards expand. System follows your OS’s reduce-motion setting; spinners always turn."
                    >
                        <Seg
                            label="Motion"
                            value={p.motion ?? 'system'}
                            options={[['system', 'System'], ['reduce', 'Reduce'], ['full', 'Full']]}
                            onChange={(v) => setPrefs({ motion: v })}
                        />
                    </Row>
                </Card>
            </Group>
        </>
    );
}

// ── Workspaces ──

const STATUS_TEXT: Record<DesktopWorkspace['status'], string> = {
    running: 'Running',
    starting: 'Starting…',
    sleeping: 'Sleeping',
    failed: 'Failed',
};

function dotClass(status: DesktopWorkspace['status']): string {
    return ({ running: 'ok', starting: 'warn pulse', sleeping: 'hollow', failed: 'danger' } as const)[status];
}

export function WorkspacesSection() {
    const shell = useSelector(selectDesktop);
    const workspaces = shell?.workspaces ?? [];
    const chatCount = (id: string) => (shell?.chats ?? []).filter((c) => c.workspaceId === id && !c.draft).length;
    const recents = (shell?.recents ?? []).filter((r) => !r.inSidebar);
    const op = (workspaceId: string, name: string) => desktopAction('workspaceOp', { workspaceId, op: name });
    return (
        <>
            <p className="d-set-desc">
                Each workspace runs its own ECA server. Sleeping workspaces keep their chats listed but use no memory; they wake up when you open one of their chats.
            </p>
            <Card>
                {workspaces.length === 0 ? (
                    <div className="d-set-row"><span className="d-muted">No workspaces yet.</span></div>
                ) : (
                    <table className="d-ws-table">
                        <tbody>
                            {workspaces.map((w) => {
                                const n = chatCount(w.id);
                                return (
                                    <tr key={w.id}>
                                        <td className="dot"><span className={`d-dot ${dotClass(w.status)}`} /></td>
                                        <td>
                                            <div className="nm">{w.name}</div>
                                            <div className="pt">{w.path}</div>
                                        </td>
                                        <td className="d-muted" title={w.status === 'running' && w.serverVersion ? `ECA server v${w.serverVersion}` : undefined}>{STATUS_TEXT[w.status]}</td>
                                        <td className="d-muted">{n} chat{n === 1 ? '' : 's'}</td>
                                        <td className="acts">
                                            {w.status === 'running' && (
                                                <>
                                                    <button type="button" className="d-btn sm ghost" onClick={() => op(w.id, 'restart')}>Restart</button>
                                                    <button type="button" className="d-btn sm ghost" onClick={() => op(w.id, 'sleep')}>Sleep</button>
                                                </>
                                            )}
                                            {w.status === 'sleeping' && <button type="button" className="d-btn sm ghost" onClick={() => op(w.id, 'wake')}>Wake</button>}
                                            {w.status === 'failed' && <button type="button" className="d-btn sm" onClick={() => op(w.id, 'restart')}>Retry</button>}
                                            {w.status === 'starting' && <span className="d-spinner" />}
                                            <button type="button" className="d-icon-btn" title="Reveal in file manager" aria-label={`Reveal ${w.name}`} onClick={() => op(w.id, 'reveal')}>
                                                <DesktopIcon name="folderOpen" size={15} />
                                            </button>
                                            <button type="button" className="d-icon-btn" title="Remove from the sidebar (chats are kept)" aria-label={`Remove ${w.name}`} onClick={() => op(w.id, 'remove')}>
                                                <DesktopIcon name="x" size={15} />
                                            </button>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                )}
            </Card>
            {recents.length > 0 && (
                <Group title="Folders with ECA history">
                    <Card>
                        <table className="d-ws-table">
                            <tbody>
                                {recents.map((r) => (
                                    <tr key={r.uri}>
                                        <td className="dot"><DesktopIcon name="folder" size={14} /></td>
                                        <td>
                                            <div className="nm">{r.name}</div>
                                            <div className="pt">{r.path}</div>
                                        </td>
                                        <td className="d-muted">Not in the sidebar</td>
                                        <td className="d-muted">{r.chatCount ? `${r.chatCount} chat${r.chatCount === 1 ? '' : 's'}` : ''}</td>
                                        <td className="acts">
                                            <button type="button" className="d-btn sm" onClick={() => desktopAction('addWorkspace', { uri: r.uri })}>Add</button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </Card>
                </Group>
            )}
            <div className="d-set-actions">
                <button type="button" className="d-btn" onClick={() => desktopAction('addWorkspace')}>
                    <DesktopIcon name="folderPlus" size={14} />Add workspace…
                </button>
                <button type="button" className="d-btn ghost" onClick={() => desktopAction('sleepIdle')}>
                    <DesktopIcon name="moon" size={14} />Put idle workspaces to sleep
                </button>
            </div>
        </>
    );
}

// ── Server ──

export function ServerSection() {
    const shell = useSelector(selectDesktop);
    const p = shell?.prefs ?? {};
    const custom = p.serverBinaryPath ?? '';
    const [draft, setDraft] = useState(custom);
    useEffect(() => setDraft(custom), [custom]);
    const version = shell?.workspaces.find((w) => w.serverVersion)?.serverVersion;
    const commitPath = () => {
        const next = draft.trim();
        if (next !== custom) setPrefs({ serverBinaryPath: next });
    };
    const timeoutS = Math.round((p.shellEnvResolutionTimeoutMs ?? 10_000) / 1000);
    return (
        <>
            <Group title="ECA server">
                <Card>
                    <Row
                        title="Version"
                        desc={custom
                            ? <>Custom binary · <span className="d-mono">{custom}</span></>
                            : <>Managed by ECA Desktop{version ? <> · <b>v{version}</b></> : ''} · downloaded and kept up to date automatically</>}
                    />
                    <Row
                        stack
                        title="Custom server binary"
                        desc={<>Use your own <span className="d-mono">eca</span> build. Leave empty to download and update it automatically (recommended).</>}
                    >
                        <input
                            className="d-input d-mono"
                            placeholder="Auto-download (recommended)"
                            value={draft}
                            spellCheck={false}
                            aria-label="Custom server binary"
                            onChange={(e) => setDraft(e.target.value)}
                            onBlur={commitPath}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') commitPath();
                                if (e.key === 'Escape') setDraft(custom);
                            }}
                        />
                        <button type="button" className="d-btn sm" onClick={() => desktopAction('pickServerBinary')}>Browse…</button>
                        {custom && <button type="button" className="d-btn sm ghost" onClick={() => setPrefs({ serverBinaryPath: '' })}>Clear</button>}
                    </Row>
                    <Row
                        title="Send process ID"
                        desc="Lets the server exit along with ECA Desktop. Turn off when your custom binary runs it in a sandbox that hides host processes (Docker, Podman), where it would stop right after starting."
                    >
                        <Switch on={p.sendProcessId ?? true} label="Send process ID" onChange={(on) => setPrefs({ sendProcessId: on })} />
                    </Row>
                    <Row title="Restart every running server" desc="Applies server binary, process ID and environment changes.">
                        <button type="button" className="d-btn sm" onClick={() => desktopAction('restartAll')}>
                            <DesktopIcon name="refresh" size={13} />Restart all
                        </button>
                    </Row>
                </Card>
            </Group>
            <Group title="Environment">
                <Card>
                    <Row
                        title="Load my shell environment"
                        desc="Reads PATH (brew, asdf, nvm, fnm…) from your login shell so the server and MCP tools find what your terminal finds — fixes “spawn npx ENOENT”. No effect on Windows."
                    >
                        <Switch on={p.resolveShellEnv ?? true} label="Load my shell environment" onChange={(on) => setPrefs({ resolveShellEnv: on })} />
                    </Row>
                    <Row title="Shell environment timeout">
                        <Select
                            label="Shell environment timeout"
                            value={timeoutS}
                            options={[5, 10, 30, 60].map((s): [number, string] => [s, `${s} seconds`])}
                            onChange={(s) => setPrefs({ shellEnvResolutionTimeoutMs: s * 1000 })}
                        />
                    </Row>
                </Card>
            </Group>
        </>
    );
}

// ── About ──

export function AboutSection() {
    const shell = useSelector(selectDesktop);
    const version = shell?.workspaces.find((w) => w.serverVersion)?.serverVersion;
    return (
        <div className="d-about">
            <span
                className="logo"
                role="img"
                aria-label="ECA"
                style={{ WebkitMaskImage: `url(${window.mediaUrl}/logo.svg)`, maskImage: `url(${window.mediaUrl}/logo.svg)` }}
            />
            <h3>ECA Desktop</h3>
            <div className="vers">
                {shell?.appVersion ? `Desktop ${shell.appVersion}` : 'Desktop'}{version ? ` · ECA server ${version}` : ''}
            </div>
            <div className="links">
                <button type="button" className="d-btn" onClick={() => desktopAction('openUrl', { url: DOCS_URL })}>
                    <DesktopIcon name="book" size={14} />Documentation
                </button>
                <button type="button" className="d-btn" onClick={() => desktopAction('openUrl', { url: CHANGELOG_URL })}>
                    <DesktopIcon name="list" size={14} />What's new
                </button>
                <button type="button" className="d-btn" onClick={() => desktopAction('openUrl', { url: ISSUES_URL })}>
                    <DesktopIcon name="external" size={14} />Report an issue
                </button>
            </div>
            <button type="button" className="d-btn ghost sm" onClick={() => desktopAction('replayOnboarding')}>
                <DesktopIcon name="rocket" size={13} />Replay onboarding
            </button>
        </div>
    );
}
