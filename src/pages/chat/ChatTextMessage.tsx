import { memo, useMemo } from "react";
import { copyIcon, useCopy } from "../../clipboard";
import { MarkdownContent } from "./MarkdownContent";
import './ChatTextMessage.scss';

interface Props {
    role: string,
    text: string,
    // Data + stable-handler props (instead of per-message closures) so the
    // memo below actually prevents re-renders while other messages stream —
    // an inline `() => ...` prop would defeat it on every render of the
    // parent list (issue #18).
    contentId?: string,
    canAddFlag?: boolean,
    onRollback?: (contentId: string) => void;
    onAddFlag?: (contentId: string) => void;
    showActions?: boolean;
}

/**
 * Preprocess user message text so it renders faithfully as markdown.
 *
 * Fixes two CommonMark behaviours that feel wrong for chat messages:
 * 1. Single newlines are "soft breaks" (rendered as spaces) — we convert
 *    them to hard breaks (trailing two-space + newline).
 * 2. Multiple consecutive blank lines collapse into one paragraph break —
 *    we insert `\u00A0` spacer paragraphs for the extra lines.
 *
 * Fenced code blocks are left untouched.
 */
export function preprocessUserMessage(text: string): string {
    // Split around fenced code blocks (``` ... ```), process only prose parts
    const parts = text.split(/(^```[\s\S]*?^```)/m);

    return parts.map((part, i) => {
        // Odd indices are code blocks — leave them untouched
        if (i % 2 === 1) return part;

        // 1. Preserve extra blank lines (3+ consecutive newlines)
        let result = part.replace(/\n{3,}/g, (match) => {
            const extraBlanks = match.length - 2;
            return '\n\n' + '\u00A0\n\n'.repeat(extraBlanks);
        });

        // 2. Convert single newlines to hard breaks (two trailing spaces)
        //    but skip newlines that are part of paragraph breaks (\n\n)
        result = result.replace(/(?<!\n)\n(?!\n)/g, '  \n');

        return result;
    }).join('');
}

export const ChatTextMessage = memo(({ role, text, contentId, canAddFlag, onRollback, onAddFlag, showActions = true }: Props) => {
    const processedText = useMemo(() => role === 'user' ? preprocessUserMessage(text) : text, [role, text]);
    const [copyState, copy] = useCopy();
    const onCopyClicked = () => copy(text);

    if (role === 'system') {
        return (
            <div className="system-message">
                <span>{text}</span>
            </div>
        );
    }

    if (role === 'user') {
        return (
            <div className="user-message">
                <div className="user-message-card">
                    <div className="user-message-content">
                        <MarkdownContent content={processedText} />
                    </div>
                </div>
                {showActions && (
                    <div className="user-message-actions">
                        <button onClick={onCopyClicked} className="action-btn" title="Copy message" aria-label="Copy message">
                            <i className={`codicon ${copyIcon(copyState)}`} />
                        </button>
                        {onAddFlag && contentId && canAddFlag && (
                            <button onClick={() => onAddFlag(contentId)} className="action-btn" title="Add flag after this message">
                                <i className="codicon codicon-bookmark" />
                            </button>
                        )}
                        {onRollback && contentId && (
                            <button onClick={() => onRollback(contentId)} className="action-btn" title="Rollback to this message">
                                <i className="codicon codicon-discard" />
                            </button>
                        )}
                    </div>
                )}
            </div>
        );
    }

    // Assistant: Copy shows on hover, just below the text (in the gap to
    // the next message, so it takes no room).
    return (
        <div className="assistant-message">
            <MarkdownContent content={text} />
            {showActions && (
                <div className="assistant-message-actions">
                    <button onClick={onCopyClicked} className="action-btn" title="Copy answer" aria-label="Copy answer">
                        <i className={`codicon ${copyIcon(copyState)}`} />
                    </button>
                </div>
            )}
        </div>
    );
});
