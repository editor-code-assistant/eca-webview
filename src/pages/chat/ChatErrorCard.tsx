import { memo } from 'react';
import { desktopAction, isDesktop } from '../../desktop/link';
import './ChatErrorCard.scss';

interface Props {
    text: string;
    /** The server's error type: 'rate-limited', 'network', 'auth', 'context-overflow'… */
    errorType?: string;
    /** Offered on the latest failed turn: send its prompt again. */
    onRetry?: () => void;
    /** Offered when the conversation outgrew the model's context. */
    onCompact?: () => void;
}

const TITLES: Record<string, string> = {
    'rate-limited': 'Rate limited by the provider',
    'overloaded': 'The provider is overloaded',
    'quota-exhausted': 'Out of quota',
    'network': 'Network error',
    'auth': 'Authentication failed',
    'context-overflow': 'The conversation is too long for the model',
};

/** The error that ended a turn: what happened, and what to do next. */
export const ChatErrorCard = memo(function ChatErrorCard({ text, errorType, onRetry, onCompact }: Props) {
    const title = (errorType && TITLES[errorType]) || 'The request failed';
    return (
        <div className="chat-error-card" role="alert">
            <i className="codicon codicon-error chat-error-icon" aria-hidden="true" />
            <div className="chat-error-body">
                <div className="chat-error-title">{title}</div>
                <div className="chat-error-text">{text}</div>
                {(onRetry || onCompact || isDesktop()) && (
                    <div className="chat-error-actions">
                        {onRetry && (
                            <button type="button" className="chat-error-btn primary" onClick={onRetry}>
                                <i className="codicon codicon-refresh" aria-hidden="true" /> Retry
                            </button>
                        )}
                        {onCompact && (
                            <button type="button" className="chat-error-btn" onClick={onCompact}>
                                <i className="codicon codicon-fold" aria-hidden="true" /> Compact the chat
                            </button>
                        )}
                        {isDesktop() && (
                            <button type="button" className="chat-error-btn" onClick={() => desktopAction('logs')}>
                                <i className="codicon codicon-output" aria-hidden="true" /> View logs
                            </button>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
});
