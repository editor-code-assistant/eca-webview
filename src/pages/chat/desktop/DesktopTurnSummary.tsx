import { memo } from 'react';
import './DesktopTurnSummary.scss';

interface Props {
    /** The turn's prompt. */
    contentId: string;
    files: number;
    added: number;
    removed: number;
    onReview: (contentId: string) => void;
}

/** End of a turn that edited files: what it changed, and a way to look at it. */
export const DesktopTurnSummary = memo(function DesktopTurnSummary({ contentId, files, added, removed, onReview }: Props) {
    return (
        <div className="d-turn-sum">
            <span className="d-ts-lbl">
                <i className="codicon codicon-diff-multiple" aria-hidden="true" />
                <b>Edited {files} file{files === 1 ? '' : 's'}</b>
                <span className="add">+{added}</span>
                <span className="del">−{removed}</span>
            </span>
            <span className="d-ts-sep" />
            <button type="button" onClick={() => onReview(contentId)} title="See this turn's changes in the side panel">
                <i className="codicon codicon-eye" aria-hidden="true" /> Review
            </button>
        </div>
    );
});
