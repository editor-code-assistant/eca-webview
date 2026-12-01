import { ReactElement, useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { DesktopIcon } from '../../../desktop/DesktopIcon';
import { selectCurrentWorkspace } from '../../../redux/slices/desktop';
import { clearPendingPrompts, editPendingPrompt, movePendingPrompt, QueuedPrompt, removePendingPrompt } from '../../../redux/slices/chat';
import { useEcaDispatch } from '../../../redux/store';
import { sendQueuedPrompt, steerPromptRemove, steerQueuedPrompt } from '../../../redux/thunks/chat';
import './DesktopQueueTray.scss';

interface Props {
    chatId: string;
    /** What was steered and ECA hasn't read yet. */
    steer?: string;
    queue: QueuedPrompt[];
    paused: boolean;
    pausedReason?: 'stopped' | 'failed';
    loading: boolean;
    waitingApproval: boolean;
    /** The workspace's server isn't ready: the queue goes once it is. */
    waitingForServer: boolean;
    /** Take a text back into the composer (to edit and send again). */
    onTakeBack: (text: string) => void;
    /** A queued prompt is being edited: the queue holds until it's done. */
    onEditing: (editing: boolean) => void;
}

function contextsLabel(q: QueuedPrompt): string | null {
    const n = q.contexts?.filter((c) => c.type !== 'cursor' && c.type !== 'repoMap').length ?? 0;
    return n ? `${n} attached` : null;
}

/**
 * What waits above the desktop composer: the steer ECA reads at its next
 * step, and the queue sent one by one as turns end — each queued prompt
 * can be sent now, edited (inline), moved or removed. After a stopped or
 * failed turn the queue pauses until Send next.
 */
export function DesktopQueueTray({ chatId, steer, queue, paused, pausedReason, loading, waitingApproval, waitingForServer, onTakeBack, onEditing }: Props) {
    const dispatch = useEcaDispatch();
    const ws = useSelector(selectCurrentWorkspace);
    const [editing, setEditing] = useState<string | null>(null);
    const [draft, setDraft] = useState('');
    const [dragId, setDragId] = useState<string | null>(null);
    const [dropAt, setDropAt] = useState<number | null>(null);
    const editRef = useRef<HTMLInputElement>(null);
    const rowRefs = useRef(new Map<string, HTMLDivElement>());

    useEffect(() => {
        onEditing(editing !== null);
        if (!editing) return;
        const el = editRef.current;
        el?.focus();
        el?.setSelectionRange(el.value.length, el.value.length);
    }, [editing]);
    // The edited prompt left the queue (removed, cleared): stop editing.
    useEffect(() => {
        if (editing && !queue.some((q) => q.id === editing)) setEditing(null);
    }, [queue, editing]);
    useEffect(() => () => onEditing(false), []);

    if (!steer && queue.length === 0) return null;

    const startEdit = (q: QueuedPrompt) => {
        setEditing(q.id);
        setDraft(q.text);
    };
    const saveEdit = () => {
        const text = draft.trim();
        if (editing && text) dispatch(editPendingPrompt({ chatId, id: editing, text }));
        setEditing(null);
    };
    const move = (q: QueuedPrompt, to: number) => {
        dispatch(movePendingPrompt({ chatId, id: q.id, to }));
        requestAnimationFrame(() => rowRefs.current.get(q.id)?.focus());
    };
    // Running: Send now steers it in. Otherwise (paused, or the server
    // just isn't busy) it goes as the next prompt.
    const sendNow = (q: QueuedPrompt) => {
        if (loading) dispatch(steerQueuedPrompt({ chatId, id: q.id }));
        else dispatch(sendQueuedPrompt({ chatId, id: q.id }));
    };

    let head: ReactElement;
    if (queue.length > 0 && paused) {
        head = (
            <div className="d-qt-head paused">
                <DesktopIcon name="pause" size={12} />
                <b>Queue paused</b>
                <span>{pausedReason === 'failed' ? 'the turn failed' : 'you stopped ECA'}; nothing is sent until you say so</span>
                <span className="sp" />
                <button type="button" className="lnk primary" disabled={loading} onClick={() => dispatch(sendQueuedPrompt({ chatId, resume: true }))}>
                    <DesktopIcon name="send" size={12} />Send next
                </button>
                <button type="button" className="lnk" onClick={() => dispatch(clearPendingPrompts(chatId))}>Clear</button>
            </div>
        );
    } else if (queue.length > 0) {
        const when = waitingForServer
            ? `sent when ${ws ? ws.name : 'the server'} is ready`
            : waitingApproval ? 'waits for your approval, then for ECA to finish' : 'sent one by one when ECA finishes';
        head = (
            <div className={`d-qt-head${waitingApproval ? ' wait' : ''}`}>
                {waitingApproval && <DesktopIcon name="shieldAlert" size={12} />}
                <b>Queued · {queue.length}</b>
                <span>{when}</span>
                <span className="sp" />
                <button type="button" className="lnk" onClick={() => dispatch(clearPendingPrompts(chatId))}>Clear</button>
            </div>
        );
    } else {
        head = (
            <div className="d-qt-head">
                <b>Steering</b>
                <span>ECA reads it at its next step</span>
            </div>
        );
    }

    const onDragOver = (e: React.DragEvent, i: number) => {
        if (!dragId) return;
        e.preventDefault();
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setDropAt(e.clientY < r.top + r.height / 2 ? i : i + 1);
    };
    const onDrop = (e: React.DragEvent) => {
        if (!dragId || dropAt === null) return;
        e.preventDefault();
        const from = queue.findIndex((q) => q.id === dragId);
        dispatch(movePendingPrompt({ chatId, id: dragId, to: dropAt > from ? dropAt - 1 : dropAt }));
        setDragId(null);
        setDropAt(null);
    };

    return (
        <div className="d-qtray" role="region" aria-label="Waiting to be sent" onDrop={onDrop}>
            {head}
            {steer && (
                <div className="d-qt-row steer">
                    <span className="tag"><DesktopIcon name="steer" size={11} />Steer</span>
                    <button type="button" className="txt" title={steer} onClick={() => { dispatch(steerPromptRemove({ chatId })); onTakeBack(steer); }}>
                        {steer}
                    </button>
                    <span className="meta">at ECA’s next step</span>
                    <span className="acts">
                        <button type="button" className="qa" title="Take it back to edit" onClick={() => { dispatch(steerPromptRemove({ chatId })); onTakeBack(steer); }}>
                            <DesktopIcon name="pencil" size={12} />Edit
                        </button>
                        <button type="button" className="qa" title="Remove" aria-label="Remove the steer" onClick={() => dispatch(steerPromptRemove({ chatId }))}>
                            <DesktopIcon name="x" size={12} />
                        </button>
                    </span>
                </div>
            )}
            {queue.map((q, i) => {
                if (editing === q.id) {
                    return (
                        <div key={q.id} className="d-qt-row editing">
                            <span className="n">{i + 1}</span>
                            <input
                                ref={editRef}
                                className="ed"
                                value={draft}
                                aria-label="Edit the queued message"
                                onChange={(e) => setDraft(e.target.value)}
                                onBlur={saveEdit}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') { e.preventDefault(); saveEdit(); }
                                    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setEditing(null); }
                                }}
                            />
                            <span className="edhint">Enter saves · Esc cancels</span>
                        </div>
                    );
                }
                const attached = contextsLabel(q);
                return (
                    <div
                        key={q.id}
                        ref={(el) => { if (el) rowRefs.current.set(q.id, el); else rowRefs.current.delete(q.id); }}
                        className={`d-qt-row${dragId === q.id ? ' dragging' : ''}${dropAt === i ? ' drop-before' : ''}${dropAt === i + 1 && i === queue.length - 1 ? ' drop-after' : ''}`}
                        tabIndex={0}
                        draggable
                        onDragStart={(e) => { setDragId(q.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', q.text); }}
                        onDragEnd={() => { setDragId(null); setDropAt(null); }}
                        onDragOver={(e) => onDragOver(e, i)}
                        onKeyDown={(e) => {
                            if (e.target !== e.currentTarget) return;
                            if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); move(q, i - 1); }
                            else if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); move(q, i + 1); }
                            else if (e.key === 'Enter') { e.preventDefault(); startEdit(q); }
                            else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); dispatch(removePendingPrompt({ chatId, id: q.id })); }
                        }}
                        aria-label={`Queued ${i + 1}: ${q.text}`}
                    >
                        <span className="grip" title="Drag to reorder (or Alt+↑ / Alt+↓)"><DesktopIcon name="grip" size={12} /></span>
                        <span className="n">{i + 1}</span>
                        <button type="button" className="txt" title={q.text} onClick={() => startEdit(q)}>{q.text}</button>
                        <span className="meta">
                            {q.wasSteer ? 'was a steer' : attached}
                        </span>
                        <span className="acts">
                            <button type="button" className="qa now" title={loading ? 'Steer it into the current turn instead of waiting' : 'Send it now'} onClick={() => sendNow(q)}>
                                <DesktopIcon name={loading ? 'steer' : 'send'} size={12} />{loading ? 'Send now' : 'Send'}
                            </button>
                            <button type="button" className="qa" title="Edit" aria-label="Edit" onClick={() => startEdit(q)}>
                                <DesktopIcon name="pencil" size={12} />
                            </button>
                            <button type="button" className="qa" title="Move up (Alt+↑)" aria-label="Move up" disabled={i === 0} onClick={() => move(q, i - 1)}>
                                <DesktopIcon name="chevUp" size={12} />
                            </button>
                            <button type="button" className="qa" title="Move down (Alt+↓)" aria-label="Move down" disabled={i === queue.length - 1} onClick={() => move(q, i + 1)}>
                                <DesktopIcon name="chevDown" size={12} />
                            </button>
                            <button type="button" className="qa" title="Remove" aria-label="Remove" onClick={() => dispatch(removePendingPrompt({ chatId, id: q.id }))}>
                                <DesktopIcon name="x" size={12} />
                            </button>
                        </span>
                    </div>
                );
            })}
        </div>
    );
}
