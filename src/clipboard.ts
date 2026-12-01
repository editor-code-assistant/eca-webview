import { useCallback, useEffect, useRef, useState } from 'react';

export type CopyState = 'idle' | 'copied' | 'failed';

/**
 * Copy text to the clipboard with feedback: the state reads 'copied' (or
 * 'failed') for a moment, then 'idle' again.
 */
export function useCopy(): [CopyState, (text: string) => void] {
    const [state, setState] = useState<CopyState>('idle');
    const timer = useRef<number | undefined>(undefined);
    useEffect(() => () => window.clearTimeout(timer.current), []);
    const copy = useCallback((text: string) => {
        const show = (next: CopyState) => {
            setState(next);
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setState('idle'), 1500);
        };
        navigator.clipboard.writeText(text).then(
            () => show('copied'),
            (err) => {
                console.error('Copy failed:', err);
                show('failed');
            },
        );
    }, []);
    return [state, copy];
}

/** The codicon for a copy button in `state`. */
export function copyIcon(state: CopyState): string {
    return state === 'copied' ? 'codicon-check' : state === 'failed' ? 'codicon-error' : 'codicon-copy';
}
