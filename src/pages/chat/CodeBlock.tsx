import { memo } from 'react';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { dracula, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { copyIcon, useCopy } from '../../clipboard';
import { useIsLightTheme } from '../../colorScheme';
import './CodeBlock.scss';

interface Props {
    code: string;
    /** Prism language from the fence (```ts); none for a bare block. */
    language?: string;
}

const CODE_STYLE = { margin: 0, borderRadius: 0, scrollbarWidth: 'thin' as const };

/**
 * The highlighted code, memoized apart from the header: highlighting a big
 * block is expensive, and the copy feedback must not redo it.
 */
const HighlightedCode = memo(function HighlightedCode({ code, language, light }: { code: string; language: string; light: boolean }) {
    return (
        <SyntaxHighlighter
            customStyle={CODE_STYLE}
            wrapLines={true}
            wrapLongLines={true}
            PreTag="div"
            children={code}
            language={language}
            style={light ? oneLight : dracula}
        />
    );
});

/** A fenced code block of a message: language, Copy, and highlighting that follows the theme. */
export const CodeBlock = memo(function CodeBlock({ code, language }: Props) {
    const light = useIsLightTheme();
    const [copyState, copy] = useCopy();
    const label = copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Copy failed' : 'Copy';
    return (
        <div className={`md-code ${light ? 'light' : 'dark'}`}>
            <div className="md-code-header">
                <span className="md-code-lang">{language ?? ''}</span>
                <button type="button" className="md-code-copy" onClick={() => copy(code)} title="Copy code" aria-label="Copy code">
                    <i className={`codicon ${copyIcon(copyState)}`} aria-hidden="true" />
                    <span>{label}</span>
                </button>
            </div>
            <HighlightedCode code={code} language={language ?? 'text'} light={light} />
        </div>
    );
});
