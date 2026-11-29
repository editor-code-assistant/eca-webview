import { useEffect, useMemo, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { ROUTES } from '../../../App';
import { DesktopIcon } from '../../../desktop/DesktopIcon';
import { desktopAction, keyLabel, onShellEvent, rectOf } from '../../../desktop/link';
import { selectRunningJobCount } from '../../../redux/slices/jobs';
import { selectCurrentWorkspace, selectDesktop, selectDesktopChat } from '../../../redux/slices/desktop';
import { State, useEcaDispatch } from '../../../redux/store';
import { sendPromptToCurrentChat } from '../../../redux/thunks/chat';
import { formatNumber } from '../../../util';
import { ToolTip } from '../../components/ToolTip';
import { ChatTimeline } from '../ChatTimeline';
import { ContextLegend } from '../ContextBar';
import { exportChatToMarkdown } from '../exportChat';
import { useWorkbench } from './workbenchContext';
import { collectFileChanges } from './workbench';
import './DesktopTopBar.scss';

interface Props {
    chatId: string;
}

/** Compact token count: 31_400 → "31k". */
function kTokens(n: number): string {
    return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
}

/**
 * Desktop top bar: `[workspace ▾] / chat title  (status)` on the left —
 * the title renames in place — and the chat's usage, MCP status, find,
 * timeline and actions on the right. Replaces the tab header and the
 * subheader on the desktop host; menus come from the shell.
 */
export function DesktopTopBar({ chatId }: Props) {
    const dispatch = useEcaDispatch();
    const navigate = useNavigate();
    const shell = useSelector(selectDesktop);
    const workspace = useSelector(selectCurrentWorkspace);
    const desktopChat = useSelector((state: State) => selectDesktopChat(state, chatId));
    const chat = useSelector((state: State) => state.chat.chats[chatId]);
    // A new chat: unknown to the shell (it only lists chats the server
    // has) and nothing sent yet. A sidebar chat that is still being
    // opened is known to the shell even though it has no messages yet.
    const isDraft = !desktopChat && (!chat || chat.messages.length === 0);
    const title = desktopChat?.title || chat?.title || 'Untitled chat';

    // ── Rename in place ──
    const [renaming, setRenaming] = useState<string | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const startRename = () => {
        if (isDraft) return;
        setRenaming(title);
    };
    useEffect(() => {
        if (renaming !== null) inputRef.current?.select();
    }, [renaming !== null]);
    const focusPrompt = () => requestAnimationFrame(() => {
        document.querySelector<HTMLTextAreaElement>('#root .prompt-area .field')?.focus();
    });
    const commitRename = (value: string) => {
        const next = value.replace(/\s+/g, ' ').trim();
        setRenaming(null);
        if (next && next !== title) desktopAction('rename', { chatId, title: next });
        focusPrompt();
    };
    useEffect(() => {
        // From the shell's chat menu ("Rename") and the F2 menu item.
        const offTop = onShellEvent<{ chatId: string }>('eca-desktop:rename-top', (d) => {
            if (d?.chatId === chatId) startRename();
        });
        const onF2 = () => startRename();
        document.addEventListener('eca:requestRenameCurrent', onF2);
        return () => {
            offTop();
            document.removeEventListener('eca:requestRenameCurrent', onF2);
        };
    }, [chatId, title, isDraft]);

    // Export (menu "Export Chat…" / Mod+Shift+E): the subheader that
    // used to handle it isn't rendered on desktop. Reads the chat through
    // a ref so streaming doesn't re-subscribe the listener on every chunk.
    const exportSource = useRef({ chat, title });
    useEffect(() => {
        exportSource.current = { chat, title };
    });
    useEffect(() => {
        const handler = () => exportChatToMarkdown(exportSource.current.chat, exportSource.current.title);
        document.addEventListener('eca:requestExportCurrent', handler);
        return () => document.removeEventListener('eca:requestExportCurrent', handler);
    }, []);

    // ── Status ──
    const running = !!chat?.progress || desktopChat?.status === 'running';
    const waitingApproval = desktopChat?.status === 'approval';
    let pill: { cls: string; label: string; icon?: 'shieldAlert' | 'moon' | 'alertCircle'; spin?: boolean } | null = null;
    if (waitingApproval) pill = { cls: 'approval', label: 'Needs approval', icon: 'shieldAlert' };
    else if (running) pill = { cls: 'running', label: 'Working…', spin: true };
    else if (workspace?.status === 'starting') pill = { cls: 'starting', label: 'Starting server', spin: true };
    else if (workspace?.status === 'sleeping') pill = { cls: 'sleeping', label: 'Sleeping', icon: 'moon' };
    else if (workspace?.status === 'failed') pill = { cls: 'failed', label: 'Server failed', icon: 'alertCircle' };

    // ── Usage ──
    const usage = chat?.usage;
    const contextLimit = usage?.limit?.context;
    const pct = usage && contextLimit ? Math.min(100, Math.round((usage.sessionTokens / contextLimit) * 100)) : null;
    const cost = usage?.sessionCost;
    const turnUsageShown = !!chat?.turnUsageShown;
    const tps = !turnUsageShown && typeof usage?.messageOutputTps === 'number' ? Math.round(usage.messageOutputTps) : null;

    // ── Side panel ──
    const workbench = useWorkbench();
    const panelShown = workbench.kind !== 'none';
    const changedFiles = useMemo(
        () => (workbench.available ? collectFileChanges(chat?.messages ?? []).length : 0),
        [workbench.available, chat?.messages],
    );

    // ── MCP servers ──
    const allServers = useSelector((state: State) => state.mcp.servers);
    const mcps = useMemo(() => allServers.filter((s) => s.type === 'mcp'), [allServers]);
    const mcpRunning = mcps.filter((s) => s.status === 'running').length;
    const mcpIssues = mcps.filter((s) => s.status === 'failed' || s.status === 'requires-auth').length;
    const runningJobs = useSelector(selectRunningJobCount);

    const narrow = typeof window !== 'undefined' && window.innerWidth < 768;
    const [, forceRender] = useState(0);
    useEffect(() => {
        const onResize = () => forceRender((n) => n + 1);
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);

    const statusDot = (status: string | undefined) => (
        <span className={`d-dot ${({ running: 'ok', starting: 'warn pulse', sleeping: 'hollow', failed: 'danger' } as Record<string, string>)[status ?? ''] ?? ''}`} />
    );

    return (
        <div className={`desktop-topbar${shell?.platform === 'mac' ? ' mac' : ''}`}>
            <div className="tb-left">
                {narrow && (
                    <button type="button" className="d-icon-btn" aria-label="Show sidebar" onClick={() => desktopAction('toggleSidebar')}>
                        <DesktopIcon name="panel" />
                    </button>
                )}
                {workspace && (
                    <>
                        <button
                            type="button"
                            className="crumb-ws"
                            data-tooltip-id="tb-ws"
                            onClick={(e) => desktopAction('wsMenu', { anchor: rectOf(e.currentTarget), mode: isDraft ? 'newChatIn' : 'switch' })}
                        >
                            <span className="ws-ico"><DesktopIcon name="folder" size={14} />{statusDot(workspace.status)}</span>
                            <span className="nm">{workspace.name}</span>
                            <DesktopIcon name="chevDown" size={12} />
                        </button>
                        <ToolTip id="tb-ws" place="bottom">{isDraft ? 'Start this chat in another workspace' : 'Switch workspace'}</ToolTip>
                        <span className="crumb-sep">/</span>
                    </>
                )}
                {renaming !== null ? (
                    <input
                        ref={inputRef}
                        className="crumb-rename"
                        value={renaming}
                        aria-label="Chat title"
                        spellCheck={false}
                        onChange={(e) => setRenaming(e.target.value)}
                        onBlur={(e) => commitRename(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                commitRename((e.target as HTMLInputElement).value);
                            } else if (e.key === 'Escape') {
                                e.preventDefault();
                                e.stopPropagation();
                                setRenaming(null);
                                focusPrompt();
                            }
                        }}
                    />
                ) : isDraft ? (
                    <span className="crumb-title placeholder">New chat</span>
                ) : (
                    <>
                        <span className="crumb-title" data-tooltip-id="tb-title" onClick={startRename}>{title}</span>
                        <ToolTip id="tb-title" place="bottom">Click to rename (F2)</ToolTip>
                    </>
                )}
                {pill && (
                    <span className={`status-pill ${pill.cls}`}>
                        {pill.spin ? <span className="d-spinner" /> : pill.icon && <DesktopIcon name={pill.icon} size={12} />}
                        {pill.label}
                    </span>
                )}
            </div>
            <div className="tb-right">
                {!isDraft && usage && (
                    <>
                        <button
                            type="button"
                            className={`tb-chip usage${pct !== null && pct >= 85 ? ' high' : ''}`}
                            data-tooltip-id="tb-usage"
                            onClick={() => workbench.available
                                ? workbench.openTab('context')
                                : dispatch(sendPromptToCurrentChat({ prompt: '/context' }))}
                        >
                            <span>{kTokens(usage.sessionTokens)}{contextLimit ? ` / ${kTokens(contextLimit)}` : ''}</span>
                            {pct !== null && <span className="meter"><span style={{ width: `${pct}%` }} /></span>}
                            {cost && <span>${cost}</span>}
                        </button>
                        <ToolTip id="tb-usage" className="details-tooltip context-usage-tooltip" place="bottom">
                            <p>Session tokens: {formatNumber(usage.sessionTokens)}{pct !== null ? ` (${pct}% of the context)` : ''}</p>
                            {usage.lastMessageCost && <p>Last message cost: ${usage.lastMessageCost}</p>}
                            {usage.sessionCost && <p>Session cost: ${usage.sessionCost}</p>}
                            {contextLimit != null && <p>Context limit: {formatNumber(contextLimit)}</p>}
                            {usage.limit?.output != null && <p>Output limit: {formatNumber(usage.limit.output)}</p>}
                            {usage.contextBreakdown && <ContextLegend breakdown={usage.contextBreakdown} />}
                            <p className="context-usage-hint">{workbench.available ? 'Click for the context in the side panel' : 'Click to run /context'}</p>
                        </ToolTip>
                    </>
                )}
                {!isDraft && tps !== null && <span className="tb-chip tps" title="Output speed of the last response">{tps} tok/s</span>}
                {runningJobs > 0 && (
                    <button type="button" className="tb-chip jobs" onClick={() => navigate(ROUTES.SETTINGS, { state: { tab: 'jobs' } })}>
                        <span className="d-spinner" />{runningJobs} {runningJobs === 1 ? 'job' : 'jobs'}
                    </button>
                )}
                {mcps.length > 0 && workspace?.status === 'running' && (
                    <>
                        <button
                            type="button"
                            className={`tb-chip mcp${mcpIssues ? ' issues' : ''}`}
                            data-tooltip-id="tb-mcp"
                            onClick={() => workbench.available
                                ? workbench.openTab('context')
                                : navigate(ROUTES.SETTINGS, { state: { tab: 'mcps' } })}
                        >
                            <DesktopIcon name="plug" size={14} />
                            <span>MCP {mcpRunning}/{mcps.length}</span>
                            <span className="mcp-dots">
                                {mcps.slice(0, 8).map((s) => (
                                    <span key={s.name} className={`d-dot ${({ running: 'ok', starting: 'warn', 'requires-auth': 'approval', failed: 'danger' } as Record<string, string>)[s.status] ?? ''}`} />
                                ))}
                            </span>
                        </button>
                        <ToolTip id="tb-mcp" place="bottom">
                            {mcpRunning} of {mcps.length} MCP servers running{mcpIssues ? ` · ${mcpIssues} need attention` : ''}
                        </ToolTip>
                    </>
                )}
                {!isDraft && (
                    <>
                        {(!!usage || tps !== null || runningJobs > 0 || (mcps.length > 0 && workspace?.status === 'running')) && (
                            <span className="tb-divider" />
                        )}
                        <button type="button" className="d-icon-btn" data-tooltip-id="tb-find" aria-label="Find in chat" onClick={() => desktopAction('find')}>
                            <DesktopIcon name="search" />
                        </button>
                        <ToolTip id="tb-find" place="bottom">Find in chat</ToolTip>
                        <div className="tb-timeline"><ChatTimeline chatId={chatId} /></div>
                        <button
                            type="button"
                            className="d-icon-btn"
                            data-tooltip-id="tb-more"
                            aria-label="Chat actions"
                            onClick={(e) => desktopAction('chatMenu', { chatId, anchor: rectOf(e.currentTarget) })}
                        >
                            <DesktopIcon name="more" />
                        </button>
                        <ToolTip id="tb-more" place="bottom">Chat actions</ToolTip>
                    </>
                )}
                {workbench.available && (
                    <>
                        <button
                            type="button"
                            className={`d-icon-btn tb-panel${panelShown ? ' on' : ''}`}
                            data-tooltip-id="tb-panel"
                            aria-label={panelShown ? 'Hide the side panel' : 'Show the side panel'}
                            aria-pressed={panelShown}
                            onClick={workbench.toggle}
                        >
                            <DesktopIcon name="panelRight" />
                            {!panelShown && changedFiles > 0 && <span className="tb-panel-count">{changedFiles}</span>}
                        </button>
                        <ToolTip id="tb-panel" place="bottom">
                            {panelShown ? 'Hide' : 'Show'} changes, tasks and context ({keyLabel('Mod+Alt+B', shell?.platform)})
                        </ToolTip>
                    </>
                )}
            </div>
        </div>
    );
}
