import { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { DesktopIcon } from '../../../desktop/DesktopIcon';
import { desktopAction } from '../../../desktop/link';
import { setAsideChat } from '../../../redux/slices/desktop';
import type { State } from '../../../redux/store';
import { useEcaDispatch } from '../../../redux/store';
import { askAside, toolCallApprove, toolCallReject } from '../../../redux/thunks/chat';
import { MarkdownContent } from '../MarkdownContent';
import './DesktopAside.scss';

/** Composer's "Ask aside" → the side panel's Aside tab: focus its question box. */
export const FOCUS_ASIDE_EVENT = 'eca:focusAside';

/** How many tool calls of a chat's side question wait for an approval. */
export function asideApprovals(state: State, chatId: string): number {
    const asideId = state.desktop.asides[chatId];
    const messages = asideId ? state.chat.chats[asideId]?.messages : undefined;
    return messages?.filter((m) => m.type === 'toolCall' && m.manualApproval && m.status === 'run').length ?? 0;
}

/**
 * The side panel's Aside tab: side questions about the chat, answered by a
 * chat of their own that starts as a fork of it, so this chat's history
 * doesn't get them (ECA's `chat/inlinePrompt` with `sourceChatId`).
 */
export function DesktopAside({ chatId }: { chatId: string }) {
    const dispatch = useEcaDispatch();
    const asideId = useSelector((s: State) => s.desktop.asides[chatId]);
    const messages = useSelector((s: State) => (asideId ? s.chat.chats[asideId]?.messages : undefined));
    const busy = useSelector((s: State) => (asideId ? s.chat.chats[asideId]?.progress !== undefined : false));
    const [question, setQuestion] = useState('');
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const listRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        inputRef.current?.focus();
        const focus = () => inputRef.current?.focus();
        window.addEventListener(FOCUS_ASIDE_EVENT, focus);
        return () => window.removeEventListener(FOCUS_ASIDE_EVENT, focus);
    }, []);

    useEffect(() => {
        const el = listRef.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [messages]);

    const ask = () => {
        const q = question.trim();
        if (!q) return;
        setQuestion('');
        dispatch(askAside({ chatId, message: q }));
    };
    // The side question becomes a chat of its own (in the sidebar from now
    // on); the next one asked here starts afresh.
    const openAsChat = () => {
        if (!asideId) return;
        dispatch(setAsideChat({ chatId, asideChatId: null }));
        desktopAction('openChat', { chatId: asideId });
    };

    const shown = (messages ?? []).filter((m) => (m.type === 'text' && (m.role === 'user' || m.role === 'assistant')) || m.type === 'toolCall');

    return (
        <div className="d-aside">
            <p className="d-aside-note">
                Ask a side question about this chat: the answer stays here, out of this chat’s history.
                {asideId && <> <button type="button" className="d-sp-link" onClick={openAsChat}>Open as a chat</button></>}
            </p>
            <div className="d-aside-list" ref={listRef} role="log" aria-live="polite">
                {shown.map((m, i) => {
                    // A side question isn't in the sidebar: what it waits
                    // for gets approved here.
                    if (m.type === 'toolCall' && m.manualApproval && m.status === 'run' && asideId) {
                        return (
                            <div key={`t${i}`} className="d-aside-approve" role="group" aria-label="Waiting for your approval">
                                <DesktopIcon name="shieldAlert" size={14} />
                                <span className="what">{m.summary || m.name}</span>
                                <button type="button" className="d-btn sm" onClick={() => dispatch(toolCallReject({ chatId: asideId, toolCallId: m.id }))}>
                                    Reject
                                </button>
                                <button type="button" className="d-btn sm primary" onClick={() => dispatch(toolCallApprove({ chatId: asideId, toolCallId: m.id }))}>
                                    Approve
                                </button>
                            </div>
                        );
                    }
                    if (m.type === 'toolCall') {
                        return <div key={`t${i}`} className="d-aside-tool"><i className="codicon codicon-tools" aria-hidden="true" /> {m.summary || m.name}</div>;
                    }
                    if (m.type !== 'text') return null;
                    return m.role === 'user'
                        ? <div key={`q${i}`} className="d-aside-q">{m.value}</div>
                        : <div key={`a${i}`} className="d-aside-a"><MarkdownContent content={m.value} /></div>;
                })}
                {busy && <div className="d-aside-busy">Thinking…</div>}
            </div>
            <div className="d-aside-input">
                <textarea
                    ref={inputRef}
                    rows={2}
                    value={question}
                    placeholder="Ask aside… (Enter)"
                    aria-label="Ask a side question"
                    onChange={(e) => setQuestion(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            ask();
                        }
                    }}
                />
                <button type="button" className="d-btn sm primary" onClick={ask} disabled={!question.trim()}>Ask</button>
            </div>
        </div>
    );
}
