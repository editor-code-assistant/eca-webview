import { useEffect, useMemo, useRef } from 'react';
import { useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { ROUTES } from '../../../App';
import { DesktopIcon, DesktopIconName } from '../../../desktop/DesktopIcon';
import { keyLabel } from '../../../desktop/link';
import { selectJobs } from '../../../redux/slices/jobs';
import {
    closeFilePreview,
    selectCurrentWorkspace,
    selectDesktop,
    selectSidePanelFile,
    selectSidePanelUi,
    setChangesTurn,
    setSidePanelTab,
    setSidePanelWide,
    SidePanelTab,
} from '../../../redux/slices/desktop';
import { asideApprovals, DesktopAside } from './DesktopAside';
import { DesktopFileView } from './DesktopFileView';
import { State, useEcaDispatch } from '../../../redux/store';
import { sendPromptToCurrentChat, toolCallApprove, toolCallReject } from '../../../redux/thunks/chat';
import { editorOpenFile } from '../../../redux/thunks/editor';
import { formatNumber, pathBasename } from '../../../util';
import { DesktopDiff } from './DesktopDiff';
import {
    collectFileChanges,
    collectSubagents,
    FileChangeGroup,
    FileEdit,
    latestChangedPath,
    relativeToWorkspace,
    SidePanelKind,
    splitPath,
    turnMessages,
} from './workbench';
import { showToolCallInChat } from './workbenchContext';
import './DesktopSidePanel.scss';

function kTokens(n: number): string {
    return n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : String(n);
}

function Empty({ icon, title, text }: { icon: DesktopIconName; title: string; text: string }) {
    return (
        <div className="d-sp-empty">
            <DesktopIcon name={icon} size={20} />
            <b>{title}</b>
            <span>{text}</span>
        </div>
    );
}

// ── Changes ──

function EditSection({ chatId, edit, label }: { chatId: string; edit: FileEdit; label: string }) {
    const dispatch = useEcaDispatch();
    const applying = edit.status === 'preparing' || edit.status === 'running' || (edit.status === 'run' && !edit.pending);
    return (
        <section className={`d-sp-edit${edit.pending ? ' pending' : ''}`}>
            <div className="d-sp-edit-head">
                {edit.pending && <DesktopIcon name="shieldAlert" size={14} />}
                <span className="lbl">{label}</span>
                <span className="add">+{edit.added}</span>
                <span className="del">−{edit.removed}</span>
                {applying && <span className="sub"><span className="d-spinner" /> applying</span>}
                <span className="sp" />
                <button type="button" className="d-sp-link" onClick={() => showToolCallInChat(edit.rootToolCallId)}>
                    <DesktopIcon name="jump" size={13} />Show in chat
                </button>
            </div>
            {edit.pending && !edit.nested && (
                <div className="d-sp-approve">
                    <span>This edit waits for your approval.</span>
                    <span className="sp" />
                    <button type="button" className="d-btn sm" onClick={() => dispatch(toolCallReject({ chatId, toolCallId: edit.toolCallId }))}>
                        <DesktopIcon name="x" size={13} />Reject
                    </button>
                    <button type="button" className="d-btn sm primary" onClick={() => dispatch(toolCallApprove({ chatId, toolCallId: edit.toolCallId }))}>
                        <DesktopIcon name="check" size={13} />Approve
                    </button>
                </div>
            )}
            <DesktopDiff path={edit.path} diff={edit.diff} pinId={`panel:${edit.toolCallId}`} />
        </section>
    );
}

function ChangesTab({ chatId, groups, turn }: { chatId: string; groups: FileChangeGroup[]; turn: number | null }) {
    const dispatch = useEcaDispatch();
    const ui = useSelector(selectSidePanelUi);
    const workspace = useSelector(selectCurrentWorkspace);
    // Shown when Review picked a turn: back to the whole chat from here.
    const scope = turn !== null && (
        <div className="d-sp-scope" role="group" aria-label="Which changes">
            <button type="button" onClick={() => dispatch(setChangesTurn(null))}>Whole chat</button>
            <button type="button" className="on" aria-pressed="true">Turn {turn}</button>
        </div>
    );
    if (groups.length === 0) {
        return (
            <>
                {scope}
                <Empty icon="fileDiff" title="No file changes yet" text="Files this chat edits show up here, with their diffs." />
            </>
        );
    }
    const selectedPath = ui.selectedPath && groups.some((g) => g.path === ui.selectedPath)
        ? ui.selectedPath
        : latestChangedPath(groups);
    const group = groups.find((g) => g.path === selectedPath) ?? groups[0];
    const added = groups.reduce((n, g) => n + g.added, 0);
    const removed = groups.reduce((n, g) => n + g.removed, 0);
    const rel = (p: string) => relativeToWorkspace(p, workspace?.path);
    // Newest first; a pending edit leads.
    const edits = [...group.edits].reverse().sort((a, b) => Number(b.pending) - Number(a.pending));
    const applied = group.edits.filter((e) => !e.pending).length;
    let n = applied;
    return (
        <>
            {scope}
            <div className="d-sp-summary">
                <DesktopIcon name="fileDiff" size={14} />
                <span><b>{groups.length} {groups.length === 1 ? 'file' : 'files'}</b> changed in {turn !== null ? `turn ${turn}` : 'this chat'}</span>
                <span className="add">+{added}</span>
                <span className="del">−{removed}</span>
            </div>
            <ul className="d-sp-files" aria-label="Changed files">
                {groups.map((g) => {
                    const { dir, name } = splitPath(rel(g.path));
                    const sel = g.path === group.path;
                    return (
                        <li key={g.path}>
                            <button
                                type="button"
                                className={`d-sp-file${sel ? ' sel' : ''}`}
                                aria-current={sel}
                                title={rel(g.path)}
                                onClick={() => dispatch(selectSidePanelFile(g.path))}
                            >
                                <span className={`st ${g.status}`} title={g.status === 'A' ? 'Created by this chat' : 'Modified'}>{g.status}</span>
                                <span className="nm"><span className="dir">{dir}</span>{name}</span>
                                {g.pending && <span className="pend">waiting</span>}
                                <span className="add">+{g.added}</span>
                                <span className="del">−{g.removed}</span>
                            </button>
                        </li>
                    );
                })}
            </ul>
            <div className="d-sp-file-view">
                <div className="d-sp-file-head">
                    <span className="path" title={group.path}>{rel(group.path)}</span>
                    <span className="sp" />
                    <button type="button" className="d-btn sm ghost" onClick={() => dispatch(editorOpenFile({ path: group.path }))}>
                        <DesktopIcon name="external" size={13} />Open
                    </button>
                </div>
                {edits.map((edit) => {
                    const label = edit.pending
                        ? 'Waiting for approval'
                        : applied > 1 ? `Edit ${n--} of ${applied}` : 'Edit';
                    return <EditSection key={edit.toolCallId} chatId={chatId} edit={edit} label={label} />;
                })}
            </div>
        </>
    );
}

// ── Tasks ──

function TasksTab({ chatId }: { chatId: string }) {
    const taskState = useSelector((state: State) => state.chat.chats[chatId]?.taskState);
    const tasks = taskState?.tasks ?? [];
    if (tasks.length === 0) {
        return <Empty icon="list" title="No task list" text="When the agent plans its work, its tasks and their progress show up here." />;
    }
    const done = taskState?.summary?.done ?? tasks.filter((t) => t.status === 'done').length;
    const total = taskState?.summary?.total ?? tasks.length;
    return (
        <div className="d-sp-sec">
            <div className="d-sp-progress">
                <span>{done} of {total} done</span>
                <span className="bar"><span style={{ width: `${total ? (done / total) * 100 : 0}%` }} /></span>
            </div>
            {taskState?.activeSummary && (
                <div className="d-sp-now"><span className="d-spinner" />{taskState.activeSummary}</div>
            )}
            <ul className="d-sp-tasks">
                {tasks.map((t) => (
                    <li key={t.id} className={t.status} title={t.description || t.subject}>
                        <span className="st">
                            {t.status === 'done'
                                ? <DesktopIcon name="check" size={14} />
                                : t.status === 'in-progress'
                                    ? <span className="d-spinner" />
                                    : t.isBlocked ? <DesktopIcon name="lock" size={12} /> : <span className="ring" />}
                        </span>
                        <span className="tx">
                            {t.subject}
                            {t.status === 'in-progress' && t.description && <small>{t.description}</small>}
                        </span>
                    </li>
                ))}
            </ul>
        </div>
    );
}

// ── Context ──

function ContextTab({ chatId }: { chatId: string }) {
    const dispatch = useEcaDispatch();
    const navigate = useNavigate();
    const messages = useSelector((state: State) => state.chat.chats[chatId]?.messages);
    const usage = useSelector((state: State) => state.chat.chats[chatId]?.usage);
    const allJobs = useSelector(selectJobs);
    const servers = useSelector((state: State) => state.mcp.servers);
    const subagents = useMemo(() => collectSubagents(messages ?? []), [messages]);
    const jobs = useMemo(() => allJobs.filter((j) => j.chatId === chatId), [allJobs, chatId]);
    const mcps = useMemo(() => {
        const rank = (s: string) => (s === 'failed' || s === 'requires-auth' ? 0 : s === 'running' ? 1 : 2);
        return servers.filter((s) => s.type === 'mcp').sort((a, b) => rank(a.status) - rank(b.status));
    }, [servers]);
    const mcpRunning = mcps.filter((s) => s.status === 'running').length;

    const limit = usage?.limit?.context ?? usage?.contextBreakdown?.contextLimit;
    const used = usage?.contextBreakdown?.usedTokens ?? usage?.sessionTokens;
    const pct = used !== undefined && limit ? Math.min(100, Math.round((used / limit) * 100)) : null;
    const breakdown = usage?.contextBreakdown;
    const windows = usage?.quota?.windows ?? [];

    return (
        <>
            <div className="d-sp-sec">
                <h4>Context window{pct !== null && <span className="r">{pct}%</span>}</h4>
                {usage && used !== undefined ? (
                    <>
                        <div className="d-sp-big">
                            <b>{kTokens(used)}</b>
                            {limit ? <span>of {kTokens(limit)} tokens</span> : <span>tokens</span>}
                        </div>
                        {limit ? (
                            <div className="d-sp-ctxbar" role="img" aria-label={`${pct}% of the context window used`}>
                                {breakdown
                                    ? breakdown.categories.map((c) => (
                                        <span key={c.name} style={{ width: `${(c.tokens / limit) * 100}%`, background: c.color }} />
                                    ))
                                    : <span style={{ width: `${pct}%` }} className="plain" />}
                            </div>
                        ) : null}
                        {breakdown && (
                            <div className="d-sp-legend">
                                {breakdown.categories.map((c) => (
                                    <div key={c.name} className="row">
                                        <span className="sw" style={{ background: c.color }} />
                                        <span className="nm">{c.name}</span>
                                        <span className="v">{formatNumber(c.tokens)}</span>
                                    </div>
                                ))}
                                {limit ? (
                                    <div className="row">
                                        <span className="sw free" />
                                        <span className="nm">Free</span>
                                        <span className="v">{formatNumber(Math.max(0, breakdown.freeTokens ?? limit - breakdown.usedTokens))}</span>
                                    </div>
                                ) : null}
                            </div>
                        )}
                        <div className="d-sp-actions">
                            <button type="button" className="d-btn sm ghost" onClick={() => dispatch(sendPromptToCurrentChat({ prompt: '/context' }))}>
                                Details (/context)
                            </button>
                        </div>
                    </>
                ) : (
                    <p className="d-sp-note">The context use shows up with the next answer.</p>
                )}
            </div>
            {(usage?.sessionCost || usage?.lastMessageCost || windows.length > 0) && (
                <div className="d-sp-sec">
                    <h4>{windows.length > 0 ? 'Plan usage' : 'Cost'}</h4>
                    {usage?.sessionCost && <div className="d-sp-row"><span className="grow">This chat</span><b>${usage.sessionCost}</b></div>}
                    {usage?.lastMessageCost && <div className="d-sp-row"><span className="grow">Last answer</span><span>${usage.lastMessageCost}</span></div>}
                    {windows.map((w) => (
                        <div key={w.id} className="d-sp-row">
                            <span className="grow">{w.label}</span>
                            <span className="meter"><span style={{ width: `${Math.min(100, w.usedPercent)}%` }} /></span>
                            <span className="sub">{Math.round(w.usedPercent)}%</span>
                        </div>
                    ))}
                </div>
            )}
            {subagents.length > 0 && (
                <div className="d-sp-sec">
                    <h4>Subagents</h4>
                    {subagents.map((s) => (
                        <button type="button" key={s.toolCallId} className="d-sp-row link" onClick={() => showToolCallInChat(s.toolCallId)}>
                            <DesktopIcon name="bot" size={14} />
                            <span className="grow"><b>{s.agent}</b>{s.task ? ` · ${s.task}` : ''}</span>
                            {s.maxSteps ? <span className="sub">{s.step ?? 0}/{s.maxSteps}</span> : null}
                            {s.status === 'succeeded'
                                ? <DesktopIcon name="check" size={14} className="ok" />
                                : s.status === 'failed' || s.status === 'rejected'
                                    ? <DesktopIcon name="x" size={14} className="danger" />
                                    : <span className="d-spinner" />}
                        </button>
                    ))}
                </div>
            )}
            {jobs.length > 0 && (
                <div className="d-sp-sec">
                    <h4>Background jobs<button type="button" className="r d-sp-link" onClick={() => navigate(ROUTES.SETTINGS, { state: { tab: 'jobs' } })}>All jobs</button></h4>
                    {jobs.map((j) => (
                        <div key={j.id} className="d-sp-row">
                            {j.status === 'running' ? <span className="d-spinner" /> : <span className={`d-dot ${j.status === 'completed' ? 'ok' : j.status === 'failed' ? 'danger' : ''}`} />}
                            <span className="grow mono" title={j.summary || j.label}>{j.label}</span>
                            <span className="sub">{j.status === 'running' ? j.elapsed : j.status}</span>
                        </div>
                    ))}
                </div>
            )}
            <div className="d-sp-sec">
                <h4>
                    MCP servers{mcps.length > 0 && <span className="r">{mcpRunning} of {mcps.length} running</span>}
                </h4>
                {mcps.length === 0 && <p className="d-sp-note">No MCP servers configured.</p>}
                {mcps.map((s) => (
                    <div key={s.name} className="d-sp-row">
                        <span className={`d-dot ${({ running: 'ok', starting: 'warn', 'requires-auth': 'approval', failed: 'danger' } as Record<string, string>)[s.status] ?? ''}`} />
                        <span className="grow">{s.name}</span>
                        <span className="sub">
                            {s.status === 'running'
                                ? `${s.tools?.length ?? 0} tools`
                                : s.status === 'requires-auth' ? 'needs login' : s.status}
                        </span>
                    </div>
                ))}
                <div className="d-sp-actions">
                    <button type="button" className="d-btn sm ghost" onClick={() => navigate(ROUTES.SETTINGS, { state: { tab: 'mcps' } })}>
                        Manage MCP servers
                    </button>
                </div>
            </div>
        </>
    );
}

// ── Panel ──

interface Props {
    chatId: string;
    kind: Exclude<SidePanelKind, 'none'>;
    width: number;
    onClose: () => void;
    onResizeStart: (e: React.PointerEvent<HTMLElement>) => void;
    onResetWidth: () => void;
}

/**
 * The chat's side panel (desktop host): what the chat changed (files and
 * their diffs), its task list, and what it uses (context window, cost,
 * subagents, jobs, MCP servers). Docked next to the chat, or over it on
 * narrow windows.
 */
export function DesktopSidePanel({ chatId, kind, width, onClose, onResizeStart, onResetWidth }: Props) {
    const dispatch = useEcaDispatch();
    const ui = useSelector(selectSidePanelUi);
    const platform = useSelector(selectDesktop)?.platform;
    const messages = useSelector((state: State) => state.chat.chats[chatId]?.messages);
    const taskState = useSelector((state: State) => state.chat.chats[chatId]?.taskState);
    const usage = useSelector((state: State) => state.chat.chats[chatId]?.usage);
    const groups = useMemo(() => collectFileChanges(messages ?? []), [messages]);
    // Review on a turn: that turn's changes only (falls back to the whole
    // chat when the turn isn't in this chat, e.g. after switching chats).
    const turn = useMemo(() => {
        if (!ui.changesTurn || !messages) return null;
        const msgs = turnMessages(messages, ui.changesTurn);
        if (!msgs.length) return null;
        const prompts = messages.filter((m) => m.type === 'text' && m.role === 'user');
        const n = prompts.findIndex((m) => m.type === 'text' && m.contentId === ui.changesTurn) + 1;
        return { n, groups: collectFileChanges(msgs) };
    }, [messages, ui.changesTurn]);

    const pending = groups.some((g) => g.pending);
    // Tool calls of the side question waiting for an approval (given in its tab).
    const asideWaiting = useSelector((state: State) => asideApprovals(state, chatId));
    const limit = usage?.limit?.context;
    const pct = usage && limit ? Math.min(100, Math.round((usage.sessionTokens / limit) * 100)) : null;
    // `minor`: the first badge a narrow panel drops (the top bar's usage
    // chip shows the context % too).
    const tabs: Array<{ id: SidePanelTab; label: string; badge: string | null; attention?: boolean; minor?: boolean }> = [
        { id: 'changes', label: 'Changes', badge: groups.length ? String(groups.length) : null, attention: pending },
        { id: 'tasks', label: 'Tasks', badge: taskState?.summary ? `${taskState.summary.done}/${taskState.summary.total}` : null },
        { id: 'context', label: 'Context', badge: pct !== null ? `${pct}%` : null, minor: true },
        { id: 'aside', label: 'Aside', badge: asideWaiting ? String(asideWaiting) : null, attention: asideWaiting > 0 },
    ];

    // When the tabs overflow (a very narrow panel), keep the active one in
    // view, also as badges come and go.
    const tabsRef = useRef<HTMLDivElement>(null);
    const badges = tabs.map((t) => t.badge ?? '').join('|');
    useEffect(() => {
        const strip = tabsRef.current;
        const on = strip?.querySelector<HTMLElement>('.d-sp-tab.on');
        if (!strip || !on) return;
        const s = strip.getBoundingClientRect();
        const t = on.getBoundingClientRect();
        if (t.left < s.left) strip.scrollLeft -= s.left - t.left;
        else if (t.right > s.right) strip.scrollLeft += t.right - s.right;
    }, [ui.tab, width, badges]);

    return (
        <aside className={`d-side-panel ${kind}`} style={{ width }} aria-label="Chat side panel">
            {kind === 'docked' && (
                <div
                    className="d-sp-resize"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize the side panel (double-click resets)"
                    onPointerDown={onResizeStart}
                    onDoubleClick={onResetWidth}
                />
            )}
            <div className="d-sp-head">
                <div className="d-sp-tabs" role="tablist" ref={tabsRef}>
                    {tabs.map((t) => (
                        <button
                            key={t.id}
                            type="button"
                            role="tab"
                            aria-selected={ui.tab === t.id}
                            className={`d-sp-tab${ui.tab === t.id ? ' on' : ''}`}
                            onClick={() => dispatch(setSidePanelTab(t.id))}
                        >
                            {t.label}
                            {t.badge && <span className={`badge${t.attention ? ' attention' : ''}${t.minor ? ' minor' : ''}`}>{t.badge}</span>}
                        </button>
                    ))}
                    {/* A file clicked in the chat: its own tab (closed from its view), the first to shrink. */}
                    {ui.file && (
                        <button
                            type="button"
                            role="tab"
                            aria-selected={ui.tab === 'file'}
                            className={`d-sp-tab d-sp-tab-file${ui.tab === 'file' ? ' on' : ''}`}
                            title={ui.file.path}
                            onClick={() => dispatch(setSidePanelTab('file'))}
                        >
                            <DesktopIcon name="file" size={12} /><span className="nm">{pathBasename(ui.file.path)}</span>
                        </button>
                    )}
                </div>
                <span className="d-sp-tools">
                    {kind === 'docked' && (
                        <button
                            type="button"
                            className="d-icon-btn"
                            title={ui.wide ? 'Back to the usual width' : 'Widen to half the window'}
                            aria-label={ui.wide ? 'Back to the usual width' : 'Widen to half the window'}
                            onClick={() => dispatch(setSidePanelWide(!ui.wide))}
                        >
                            <DesktopIcon name={ui.wide ? 'minimize' : 'maximize'} size={14} />
                        </button>
                    )}
                    <button
                        type="button"
                        className="d-icon-btn"
                        title={`Hide the side panel (${keyLabel('Mod+Alt+B', platform)})`}
                        aria-label="Hide the side panel"
                        onClick={onClose}
                    >
                        <DesktopIcon name="x" size={14} />
                    </button>
                </span>
            </div>
            <div className="d-sp-body" role="tabpanel">
                {ui.tab === 'changes' && <ChangesTab chatId={chatId} groups={turn ? turn.groups : groups} turn={turn?.n ?? null} />}
                {ui.tab === 'tasks' && <TasksTab chatId={chatId} />}
                {ui.tab === 'context' && <ContextTab chatId={chatId} />}
                {ui.tab === 'aside' && <DesktopAside chatId={chatId} />}
                {ui.tab === 'file' && ui.file && <DesktopFileView chatId={chatId} file={ui.file} onClose={() => dispatch(closeFilePreview())} />}
            </div>
        </aside>
    );
}
