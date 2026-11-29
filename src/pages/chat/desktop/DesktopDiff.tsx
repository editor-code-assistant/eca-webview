import { ReactNode, useMemo, useRef, useState } from 'react';
import { Diff, Hunk } from 'react-diff-view';
import 'react-diff-view/style/index.css';
import { DiffViewMode, isNewFileDiff, parseFileDiff, SPLIT_MIN_WIDTH } from './workbench';
import { useElementWidth } from './workbenchContext';
import './DesktopDiff.scss';

// Layouts the user picked, by `pinId`, for the session: a chat card's
// body unmounts when the card folds.
const pinnedModes = new Map<string, DiffViewMode>();

interface Props {
    path: string;
    diff: string;
    /** Keeps the layout picked for this diff (e.g. its tool call id) when it remounts. */
    pinId?: string;
    /** Line numbers in a gutter (the chat's cards keep none, as before). */
    lineNumbers?: boolean;
    /** Show the Auto / Unified / Side by side switch. */
    modeSwitch?: boolean;
    /** Shown on the switch's line, at its left. */
    caption?: ReactNode;
    /** `chat`: the chat's diff colours, text sized with the chat. */
    look?: 'panel' | 'chat';
}

/**
 * A file change, unified or side by side. `auto` goes side by side when
 * the diff is at least SPLIT_MIN_WIDTH wide, except for one-sided diffs
 * such as new files (an empty left side helps nobody). Long lines wrap.
 */
export function DesktopDiff({ path, diff, pinId, lineNumbers = true, modeSwitch = true, caption, look = 'panel' }: Props) {
    const ref = useRef<HTMLDivElement>(null);
    const width = useElementWidth(ref);
    const [mode, setModeState] = useState<DiffViewMode>(() => (pinId && pinnedModes.get(pinId)) || 'auto');
    const files = useMemo(() => parseFileDiff(path, diff), [path, diff]);
    const oneSided = useMemo(
        () => isNewFileDiff(diff) || files.every((f) => f.type === 'add' || f.type === 'delete'),
        [diff, files],
    );
    const view = oneSided ? 'unified' : mode === 'auto' ? (width >= SPLIT_MIN_WIDTH ? 'split' : 'unified') : mode;
    const showSwitch = modeSwitch && !oneSided;

    const setMode = (next: DiffViewMode) => {
        if (pinId) {
            if (next === 'auto') pinnedModes.delete(pinId);
            else pinnedModes.set(pinId, next);
        }
        setModeState(next);
    };

    const classes = ['d-diff', view];
    if (!lineNumbers) classes.push('no-gutter');
    if (look === 'chat') classes.push('in-chat');

    return (
        <div className={classes.join(' ')} ref={ref}>
            {(caption || showSwitch) && (
                <div className="d-diff-bar">
                    {caption && <span className="d-diff-caption">{caption}</span>}
                    {showSwitch && (
                        <div className="d-diff-modes" role="group" aria-label="Diff layout">
                            {(['auto', 'unified', 'split'] as const).map((m) => (
                                <button
                                    key={m}
                                    type="button"
                                    className={mode === m ? 'on' : ''}
                                    aria-pressed={mode === m}
                                    title={m === 'auto' ? `Side by side when there is room (now: ${view === 'split' ? 'side by side' : 'unified'})` : undefined}
                                    onClick={() => setMode(m)}
                                >
                                    {m === 'auto' ? 'Auto' : m === 'unified' ? 'Unified' : 'Side by side'}
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            )}
            {files.map(({ oldRevision, newRevision, type, hunks }) => (
                <Diff
                    key={oldRevision + '-' + newRevision}
                    viewType={view}
                    gutterType={lineNumbers ? 'default' : 'none'}
                    diffType={type}
                    hunks={hunks}
                >
                    {(hs) => hs.map((hunk) => <Hunk key={hunk.content} hunk={hunk} />)}
                </Diff>
            ))}
        </div>
    );
}
