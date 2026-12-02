import { useSelector } from 'react-redux';
import { DesktopIcon, DesktopIconName } from '../../../desktop/DesktopIcon';
import { DesktopChat, DesktopWorkspace, desktopAction, keyLabel, rectOf } from '../../../desktop/link';
import { setPromptDraft } from '../../../redux/slices/chat';
import { recentChats, selectCurrentWorkspace, selectDesktop } from '../../../redux/slices/desktop';
import { State, useEcaDispatch } from '../../../redux/store';
import './DesktopHero.scss';

const SUGGESTIONS: Array<{ icon: DesktopIconName; label: string; text: string }> = [
    { icon: 'book', label: 'Explain this codebase', text: 'Give me a tour of this codebase: the main modules, how they fit together, and where I should start reading.' },
    { icon: 'alert', label: 'Find likely bugs', text: 'Review the recent changes on this branch and point out likely bugs or missed edge cases.' },
    { icon: 'check', label: 'Write tests', text: 'Find the least-tested module, add focused tests for it and run them.' },
    { icon: 'branch', label: 'Review my changes', text: 'Review my uncommitted changes like a senior reviewer would.' },
];

const CONTINUE_LIMIT = 4;

function statusDotClass(status: string | undefined): string {
    return ({ running: 'ok', starting: 'warn pulse', sleeping: 'hollow', failed: 'danger' } as Record<string, string>)[status ?? ''] ?? '';
}

function agoText(ts: number): string {
    if (!ts) return '';
    const diff = Date.now() - ts;
    const min = 60_000, hour = 60 * min, day = 24 * hour;
    if (diff < min) return 'just now';
    if (diff < hour) return `${Math.floor(diff / min)} min ago`;
    if (diff < day) {
        const h = Math.floor(diff / hour);
        return `${h} hour${h > 1 ? 's' : ''} ago`;
    }
    if (diff < 2 * day) return 'yesterday';
    if (diff < 7 * day) return `${Math.floor(diff / day)} days ago`;
    return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function progressText(ws: DesktopWorkspace): string {
    const p = ws.progress;
    if (!p) return 'Starting ECA server';
    return p.total > 0 ? `${p.label} · ${p.n}/${p.total}` : p.label;
}

/** Status line under the workspace target while its server isn't ready. */
function WorkspaceStatusLine({ ws }: { ws: DesktopWorkspace }) {
    if (ws.status === 'starting') {
        return (
            <div className="d-hero-status">
                <span className="d-spinner" />{progressText(ws)}… — start typing, it sends once the server is ready
            </div>
        );
    }
    if (ws.status === 'sleeping') {
        return (
            <div className="d-hero-status sleeping">
                <DesktopIcon name="moon" size={14} />Sleeping — it wakes up as soon as you send
            </div>
        );
    }
    if (ws.status === 'failed') {
        return (
            <div className="d-hero-status failed">
                <DesktopIcon name="alertCircle" size={14} />Server failed to start ·
                <button type="button" className="d-link" onClick={() => desktopAction('retry', { workspaceId: ws.id })}>Retry</button>·
                <button type="button" className="d-link" onClick={() => desktopAction('logs')}>Logs</button>
            </div>
        );
    }
    return null;
}

/** Above the composer: "New chat · in [workspace ▾]". */
export function DesktopHeroHeader() {
    const ws = useSelector(selectCurrentWorkspace);
    return (
        <div className="d-hero-head">
            <div className="d-hero-mark">
                <span
                    className="welcome-logo-icon"
                    role="img"
                    aria-label="ECA"
                    style={{ WebkitMaskImage: `url(${window.mediaUrl}/logo.svg)`, maskImage: `url(${window.mediaUrl}/logo.svg)` }}
                />
            </div>
            <h1 className="d-hero-title">New chat</h1>
            {ws && (
                <div className="d-hero-target">
                    <span>in</span>
                    <button
                        type="button"
                        className="d-ws-picker"
                        title="Start this chat in another workspace"
                        onClick={(e) => desktopAction('wsMenu', { anchor: rectOf(e.currentTarget), mode: 'newChatIn' })}
                    >
                        <span className="ws-ico"><DesktopIcon name="folder" size={14} /><span className={`d-dot ${statusDotClass(ws.status)}`} /></span>
                        {ws.name}
                        <DesktopIcon name="chevDown" size={12} />
                    </button>
                    <span className="path">{ws.path}</span>
                </div>
            )}
            {ws && <WorkspaceStatusLine ws={ws} />}
        </div>
    );
}

function ContinueRow({ chat }: { chat: DesktopChat }) {
    // "provider/model" → "model": the provider is noise here.
    const model = chat.model?.slice(chat.model.indexOf('/') + 1);
    const messages = chat.messageCount ? `${chat.messageCount} message${chat.messageCount === 1 ? '' : 's'}` : '';
    const sub = [agoText(chat.updatedAt), messages, model].filter(Boolean).join(' · ');
    return (
        <button type="button" className="d-cont-row" onClick={() => desktopAction('openChat', { chatId: chat.id })}>
            <span className="ic">
                {chat.status === 'running' ? <span className="d-spinner" />
                    : chat.status === 'approval' ? <DesktopIcon name="shieldAlert" size={14} className="approval" />
                        : chat.unread ? <span className="d-dot accent" />
                            : <DesktopIcon name="message" size={14} />}
            </span>
            <span className="tx">
                <span className="t">{chat.title}</span>
                <span className="s">{sub}</span>
            </span>
            <span className="go"><DesktopIcon name="arrowRight" size={14} /></span>
        </button>
    );
}

/** Below the composer: suggestions and the workspace's recent chats. */
export function DesktopHeroExtras({ chatId }: { chatId: string }) {
    const dispatch = useEcaDispatch();
    const shell = useSelector(selectDesktop);
    const ws = useSelector(selectCurrentWorkspace);
    const all = recentChats(shell, ws?.id);
    const recents = all.slice(0, CONTINUE_LIMIT);
    const applySuggestion = (text: string) => {
        dispatch(setPromptDraft({ chatId, text }));
        // Put the caret at the end of the filled prompt.
        requestAnimationFrame(() => {
            const field = document.querySelector<HTMLTextAreaElement>('#root .prompt-area .field');
            if (field) {
                field.focus();
                field.setSelectionRange(field.value.length, field.value.length);
            }
        });
    };
    return (
        <div className="d-hero-extras">
            <div className="d-suggestions">
                {SUGGESTIONS.map((s) => (
                    <button type="button" key={s.label} className="d-suggestion" onClick={() => applySuggestion(s.text)}>
                        <DesktopIcon name={s.icon} size={14} />{s.label}
                    </button>
                ))}
            </div>
            {ws && recents.length > 0 && (
                <div className="d-continue">
                    <div className="d-continue-head">
                        Continue in {ws.name}
                        <button type="button" className="d-link" onClick={() => desktopAction('openPalette', { query: `${ws.name} ` })}>
                            All {all.length} chat{all.length > 1 ? 's' : ''} <kbd>{keyLabel('Mod+K', shell?.platform)}</kbd>
                        </button>
                    </div>
                    <div className="d-continue-list">
                        {recents.map((c) => <ContinueRow key={c.id} chat={c} />)}
                    </div>
                </div>
            )}
        </div>
    );
}

/** A sidebar chat that is open but has nothing in it (e.g. only local commands were run). */
export function DesktopEmptyChat() {
    return (
        <div className="d-state-card quiet">
            <div className="state-ico"><DesktopIcon name="message" size={20} /></div>
            <p>No messages in this chat yet — write one below.</p>
        </div>
    );
}

/**
 * Shown instead of an empty transcript while a chat from the sidebar is
 * being opened: its workspace is waking up, asleep, failed — or the
 * server is still replaying it.
 */
export function DesktopChatState({ chatId }: { chatId: string }) {
    const ws = useSelector(selectCurrentWorkspace);
    const chat = useSelector((state: State) => state.desktop.shell?.chats.find((c) => c.id === chatId));
    const title = chat?.title ? `“${chat.title}”` : 'this chat';
    if (!ws) return null;
    if (ws.status === 'failed') {
        return (
            <div className="d-state-card failed">
                <div className="state-ico"><DesktopIcon name="alertCircle" size={22} /></div>
                <h2>{ws.name} couldn’t start</h2>
                <p>ECA needs this workspace’s server running to open {title}.</p>
                {ws.error && <div className="err">{ws.error.detail}</div>}
                <div className="row">
                    <button type="button" className="d-btn primary" onClick={() => desktopAction('retry', { workspaceId: ws.id })}>
                        <DesktopIcon name="refresh" size={14} />Retry
                    </button>
                    <button type="button" className="d-btn" onClick={() => desktopAction('openConfig', { workspaceId: ws.id })}>
                        <DesktopIcon name="code" size={14} />Open config
                    </button>
                    <button type="button" className="d-btn ghost" onClick={() => desktopAction('logs')}>
                        <DesktopIcon name="scroll" size={14} />View logs
                    </button>
                </div>
            </div>
        );
    }
    if (ws.status === 'sleeping') {
        return (
            <div className="d-state-card">
                <div className="state-ico"><DesktopIcon name="moon" size={22} /></div>
                <h2>{ws.name} is sleeping</h2>
                <p>Its ECA server is stopped to save memory. Wake it to open {title}.</p>
                <div className="row">
                    <button type="button" className="d-btn primary" onClick={() => desktopAction('wake', { workspaceId: ws.id })}>
                        <DesktopIcon name="power" size={14} />Wake {ws.name}
                    </button>
                </div>
            </div>
        );
    }
    if (ws.status === 'starting') {
        const p = ws.progress;
        const determinate = !!p && p.total > 0;
        return (
            <div className="d-state-card">
                <div className="state-ico"><span className="d-spinner lg" /></div>
                <h2>Waking up {ws.name}…</h2>
                <p>Starting its ECA server to open {title}. You can already type below — it sends once the server is ready.</p>
                <div className={`d-progress${determinate ? '' : ' indeterminate'}`}>
                    <span style={determinate ? { width: `${Math.round((p!.n / p!.total) * 100)}%` } : undefined} />
                </div>
                <div className="step">{progressText(ws)}</div>
            </div>
        );
    }
    return (
        <div className="d-state-card quiet">
            <div className="state-ico"><span className="d-spinner lg" /></div>
            <p>Opening {title}…</p>
        </div>
    );
}
