import { memo } from 'react';
import { webviewSend } from '../../hooks';
import './ChatSources.scss';

interface Props {
    sources: { title: string, url: string }[];
}

function hostOf(url: string): string {
    try {
        return new URL(url).hostname.replace(/^www\./, '');
    } catch {
        return url;
    }
}

function isWebUrl(url: string): boolean {
    return url.startsWith('https://') || url.startsWith('http://');
}

/** The web pages an answer used (e.g. a provider's web search): chips that open in the browser. */
export const ChatSources = memo(function ChatSources({ sources }: Props) {
    if (!sources.length) return null;
    return (
        <div className="chat-sources" aria-label="Sources">
            <span className="chat-sources-label">Sources</span>
            {sources.map((source, i) => (
                <a
                    key={source.url}
                    className="chat-source"
                    href={source.url}
                    title={`${source.title}\n${source.url}`}
                    onClick={(e) => {
                        e.preventDefault();
                        if (isWebUrl(source.url)) webviewSend('editor/openUrl', { url: source.url });
                    }}
                >
                    <span className="chat-source-n">{i + 1}</span>
                    <span className="chat-source-title">{source.title}</span>
                    <span className="chat-source-host">{hostOf(source.url)}</span>
                </a>
            ))}
        </div>
    );
});
