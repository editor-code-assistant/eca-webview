import { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { ChatMessage } from '../../redux/slices/chat';
import { State } from '../../redux/store';

/** The first sentence of an answer, without its markdown, for a screen reader. */
function firstSentence(markdown: string, max = 200): string {
    const text = markdown
        .replace(/```[\s\S]*?(```|$)/g, ' ')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/[*_`>|]/g, '')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\s+/g, ' ')
        .trim();
    const end = text.search(/[.!?](\s|$)/);
    const sentence = end >= 0 ? text.slice(0, end + 1) : text;
    return sentence.length > max ? `${sentence.slice(0, max - 1)}…` : sentence;
}

/** Tool calls waiting for the user's approval: id → what they'd do. */
function pendingApprovals(messages: ChatMessage[]): Map<string, string> {
    const out = new Map<string, string>();
    for (const m of messages) {
        if (m.type === 'toolCall' && m.manualApproval && m.status === 'run') out.set(m.id, m.summary || m.name);
    }
    return out;
}

/** The error card ending the last turn, if any. */
function lastError(messages: ChatMessage[]): ChatMessage | undefined {
    for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i];
        if (m.type === 'text' && m.role === 'user') return undefined;
        if (m.type === 'text' && m.role === 'system' && m.error) return m;
    }
    return undefined;
}

/** The answer of the last turn (its last text after the prompt). */
function lastAnswer(messages: ChatMessage[]): string | undefined {
    for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i];
        if (m.type === 'text' && m.role === 'user') return undefined;
        if (m.type === 'text' && m.role === 'assistant' && m.value.trim()) return m.value;
    }
    return undefined;
}

/**
 * What screen readers hear about the open chat, without reading every
 * streamed token: a turn starting, its end with the answer's first
 * sentence (polite); a tool call waiting for approval, a failed turn
 * (assertive). Nothing when another chat is opened.
 */
export function ChatAnnouncer({ chatId }: { chatId: string }) {
    const chat = useSelector((state: State) => state.chat.chats[chatId]);
    const running = chat?.progress !== undefined;
    const messages = chat?.messages;
    const [polite, setPolite] = useState('');
    const [assertive, setAssertive] = useState('');
    const seen = useRef<{ chatId: string, running: boolean, approvals: Set<string>, error?: ChatMessage } | null>(null);

    useEffect(() => {
        const list = messages ?? [];
        const approvals = pendingApprovals(list);
        const error = lastError(list);
        const before = seen.current;
        seen.current = { chatId, running, approvals: new Set(approvals.keys()), error };
        // Another chat (or the first look at this one): what's there is old news.
        if (!before || before.chatId !== chatId) return;
        const say = (set: (text: string) => void, text: string) => {
            // The same words again are announced again.
            set('');
            window.setTimeout(() => set(text), 60);
        };
        if (!before.running && running) say(setPolite, 'ECA is working on it.');
        if (error && error !== before.error) {
            say(setAssertive, `The turn failed: ${firstSentence(error.type === 'text' ? error.value : '')}`);
        } else if (before.running && !running) {
            const answer = lastAnswer(list);
            say(setPolite, answer ? `ECA answered: ${firstSentence(answer)}` : 'ECA finished.');
        }
        for (const [id, what] of approvals) {
            if (!before.approvals.has(id)) say(setAssertive, `Approval needed: ${what}`);
        }
    }, [chatId, running, messages]);

    return (
        <>
            <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{polite}</div>
            <div className="sr-only" role="alert" aria-live="assertive" aria-atomic="true">{assertive}</div>
        </>
    );
}
