import { useEffect, useMemo, useState } from 'react';
import { ErrorBoundary, FallbackProps } from 'react-error-boundary';
import { useSelector } from 'react-redux';
import { useLocation, useNavigate } from 'react-router-dom';
import { ROUTES } from '../../../App';
import { buildErrorReport, captureComponentStack } from '../../components/ErrorFallback';
import { DesktopIcon, DesktopIconName } from '../../../desktop/DesktopIcon';
import { desktopAction } from '../../../desktop/link';
import { selectCurrentWorkspace, selectDesktop } from '../../../redux/slices/desktop';
import { State } from '../../../redux/store';
import { GlobalConfigTab } from '../GlobalConfigTab';
import { JobsTab } from '../JobsTab';
import { LogsTab } from '../LogsTab';
import { MCPsTab } from '../MCPsTab';
import { ProvidersTab } from '../ProvidersTab';
import {
    AboutSection, AppearanceSection, GeneralSection, Note, ServerSection, WorkspacesSection,
} from './DesktopSettingsSections';
import './DesktopSettings.scss';

// The desktop host's single Settings surface: the app's own preferences
// (formerly a separate Preferences window) next to the server-backed
// pages (providers, MCP, jobs, logs, config) — one left nav, searchable.

type SectionId = 'general' | 'appearance' | 'providers' | 'mcps' | 'workspaces' | 'server' | 'jobs' | 'logs' | 'config' | 'about';

interface NavItem {
    id: SectionId | 'shortcuts';
    label: string;
    icon: DesktopIconName;
    keywords: string;
}

const NAV: Array<{ group: string } | NavItem> = [
    { group: 'App' },
    { id: 'general', label: 'General', icon: 'sliders', keywords: 'startup restore reopen launch sleep idle memory awake delete undo confirm notifications alerts approval finished enter steer queue send keys files open editor vscode code cursor zed path' },
    { id: 'appearance', label: 'Appearance', icon: 'palette', keywords: 'theme dark light system custom themes accent color text size font code zoom width density compact motion animation reduce accessibility' },
    { id: 'shortcuts', label: 'Keyboard shortcuts', icon: 'keyboard', keywords: 'keys hotkeys keybindings' },
    { group: 'AI' },
    { id: 'providers', label: 'Models & providers', icon: 'cpu', keywords: 'login logout api key copilot anthropic claude openai gpt gemini ollama models' },
    { id: 'mcps', label: 'MCP servers', icon: 'plug', keywords: 'tools servers add remove oauth' },
    { group: 'ECA server' },
    { id: 'workspaces', label: 'Workspaces', icon: 'folder', keywords: 'sessions servers sleep wake remove projects folders recent' },
    { id: 'server', label: 'Server', icon: 'server', keywords: 'binary path version update shell environment env path timeout restart process id pid sandbox docker podman container' },
    { id: 'jobs', label: 'Background jobs', icon: 'zap', keywords: 'processes shell running' },
    { id: 'logs', label: 'Logs', icon: 'scroll', keywords: 'debug errors troubleshooting' },
    { id: 'config', label: 'Config file', icon: 'code', keywords: 'json global config.json rules approval tool' },
    { group: '' },
    { id: 'about', label: 'About', icon: 'info', keywords: 'version help docs changelog issue' },
];

const SECTION_IDS = new Set<string>(NAV.flatMap((n) => ('id' in n && n.id !== 'shortcuts' ? [n.id] : [])));

const isItem = (n: { group: string } | NavItem): n is NavItem => 'id' in n;

function matches(item: NavItem, q: string): boolean {
    return !q || `${item.label} ${item.keywords}`.toLowerCase().includes(q);
}

/** Server-backed pages need a workspace with a server to talk to. */
function ServerScopeNote({ what }: { what: string }) {
    const ws = useSelector(selectCurrentWorkspace);
    if (!ws) {
        return <Note warn>Add a workspace first — {what} are managed by its ECA server.</Note>;
    }
    if (ws.status === 'sleeping') {
        return <Note>{ws.name} is asleep: it wakes up to list its {what}.</Note>;
    }
    if (ws.status === 'failed') {
        return <Note warn>The server of {ws.name} failed to start — {what} can't be listed until it runs. <button type="button" className="d-link" onClick={() => desktopAction('retry', { workspaceId: ws.id })}>Retry</button></Note>;
    }
    return null;
}

/**
 * A section that broke while drawing: said in its place — the rest of
 * Settings keeps working — with a way to try again, the details to
 * report, and the logs.
 */
function SectionError({ error, resetErrorBoundary, label, onLogs }: FallbackProps & { label: string; onLogs?: () => void }) {
    const [copied, setCopied] = useState(false);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(buildErrorReport(error));
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            setCopied(false);
        }
    };
    return (
        <div className="d-set-error" role="alert">
            <DesktopIcon name="alertCircle" size={18} />
            <div className="tx">
                <div className="t">{label} couldn’t be shown</div>
                <div className="s">Something in this section broke while it was drawn; the rest of Settings still works.</div>
                {error?.message && <pre className="msg">{error.message}</pre>}
                <div className="actions">
                    <button type="button" className="d-btn sm primary" onClick={resetErrorBoundary}>Try again</button>
                    <button type="button" className="d-btn sm" onClick={() => void copy()}>
                        <DesktopIcon name={copied ? 'check' : 'copy'} size={13} />{copied ? 'Copied' : 'Copy details'}
                    </button>
                    {onLogs && <button type="button" className="d-btn sm ghost" onClick={onLogs}>Logs</button>}
                </div>
            </div>
        </div>
    );
}

function SectionBody({ id }: { id: SectionId }) {
    switch (id) {
        case 'general': return <GeneralSection />;
        case 'appearance': return <AppearanceSection />;
        case 'workspaces': return <WorkspacesSection />;
        case 'server': return <ServerSection />;
        case 'about': return <AboutSection />;
        // The server-backed pages bring their own description.
        case 'providers':
            return (
                <>
                    <ServerScopeNote what="providers" />
                    <ProvidersTab />
                </>
            );
        case 'mcps':
            return (
                <>
                    <ServerScopeNote what="MCP servers" />
                    <MCPsTab />
                </>
            );
        case 'jobs': return <JobsTab />;
        case 'logs': return <LogsTab />;
        case 'config': return <GlobalConfigTab />;
    }
}

export function DesktopSettings() {
    const location = useLocation();
    const navigate = useNavigate();
    const requested = (location.state as { tab?: string } | null)?.tab;
    const [section, setSection] = useState<SectionId>(requested && SECTION_IDS.has(requested) ? requested as SectionId : 'general');
    const [query, setQuery] = useState('');
    const q = query.trim().toLowerCase();

    // A later navigate('/settings', { state: { tab } }) while open (menu "View Logs"…).
    useEffect(() => {
        if (requested && SECTION_IDS.has(requested)) setSection(requested as SectionId);
    }, [location.state]);

    // Tell the shell: it shows Settings even when there's no workspace.
    useEffect(() => {
        desktopAction('settingsState', { open: true });
        return () => desktopAction('settingsState', { open: false });
    }, []);

    const close = () => navigate(ROUTES.CHAT);

    // Esc closes Settings (when not editing a field; shell menus and
    // dialogs handle their own Esc first).
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            const t = e.target as HTMLElement | null;
            if (t && (t.closest('#sh-layer') || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
            close();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, []);

    // Badges: things that need attention.
    const shell = useSelector(selectDesktop);
    const failedWorkspaces = (shell?.workspaces ?? []).filter((w) => w.status === 'failed').length;
    const mcpServers = useSelector((state: State) => state.mcp.servers);
    const mcpIssues = useMemo(
        () => mcpServers.filter((s) => s.type === 'mcp' && (s.status === 'failed' || s.status === 'requires-auth')).length,
        [mcpServers],
    );
    const badges: Partial<Record<SectionId, number>> = { workspaces: failedWorkspaces, mcps: mcpIssues };

    const onSearch = (value: string) => {
        setQuery(value);
        const needle = value.trim().toLowerCase();
        const first = NAV.find((n): n is NavItem => isItem(n) && n.id !== 'shortcuts' && matches(n, needle));
        if (needle && first && first.id !== 'shortcuts') setSection(first.id);
    };

    const current = NAV.find((n): n is NavItem => isItem(n) && n.id === section);
    const visible = NAV.filter((n) => (isItem(n) ? matches(n, q) : !q));

    return (
        <div className="d-settings">
            <nav className="d-set-nav" aria-label="Settings sections">
                <div className="d-set-search">
                    <DesktopIcon name="search" size={14} />
                    <input
                        className="d-input"
                        placeholder="Search settings"
                        value={query}
                        spellCheck={false}
                        aria-label="Search settings"
                        onChange={(e) => onSearch(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Escape' && query) {
                                e.preventDefault();
                                onSearch('');
                            }
                        }}
                    />
                </div>
                {visible.map((n, i) => {
                    if (!isItem(n)) {
                        return n.group ? <div key={`g-${n.group}`} className="d-set-nav-group">{n.group}</div> : <div key={`sp-${i}`} className="d-set-nav-space" />;
                    }
                    const badge = n.id !== 'shortcuts' ? badges[n.id] : 0;
                    return (
                        <button
                            type="button"
                            key={n.id}
                            className={`d-set-nav-item${n.id === section ? ' on' : ''}`}
                            aria-current={n.id === section ? 'page' : undefined}
                            onClick={() => (n.id === 'shortcuts' ? desktopAction('shortcuts') : setSection(n.id))}
                        >
                            <DesktopIcon name={n.icon} size={15} />
                            <span>{n.label}</span>
                            {!!badge && <span className="d-badge danger">{badge}</span>}
                        </button>
                    );
                })}
                {visible.length === 0 && <div className="d-set-nav-empty">No matching settings</div>}
            </nav>
            <div className="d-set-main">
                <div className="d-set-head">
                    <h2>{current?.label ?? 'Settings'}</h2>
                    <button type="button" className="d-icon-btn" aria-label="Close settings" title="Close (Esc)" onClick={close}>
                        <DesktopIcon name="x" />
                    </button>
                </div>
                <div className={`d-set-body scrollable section-${section}`} key={section}>
                    <ErrorBoundary
                        onError={captureComponentStack}
                        fallbackRender={(props) => (
                            <SectionError
                                {...props}
                                label={current?.label ?? 'This section'}
                                onLogs={section === 'logs' ? undefined : () => setSection('logs')}
                            />
                        )}
                    >
                        <SectionBody id={section} />
                    </ErrorBoundary>
                </div>
            </div>
        </div>
    );
}
