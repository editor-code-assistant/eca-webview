import { DesktopIcon } from '../desktop/DesktopIcon';
import { ToolTip } from '../pages/components/ToolTip';
import { Dictation, DictationState } from './useDictation';
import './Dictation.scss';

/** 75 → "1:15". */
function clock(seconds: number): string {
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

const LABELS: Record<DictationState, string> = {
    idle: 'Dictate',
    starting: 'Starting the microphone…',
    recording: 'Stop recording and transcribe',
    transcribing: 'Transcribing…',
};

const HINTS: Record<DictationState, string> = {
    idle: 'Dictate: click, or hold while you speak',
    starting: 'Starting the microphone…',
    recording: 'Click to transcribe · Esc discards',
    transcribing: 'Transcribing…',
};

// Hide the tooltip once the button is pressed.
const TIP_CLOSE = { mouseleave: true, blur: true, click: true } as const;

interface Props {
    dictation: Dictation;
    /** `desktop`: the desktop composer's look; `classic`: the other hosts'. */
    variant: 'classic' | 'desktop';
}

/** The mic button next to Send, shown when the chat's model dictates. */
export function DictationButton({ dictation, variant }: Props) {
    if (!dictation.available) return null;
    const { state, seconds, buttonHandlers } = dictation;
    const recording = state === 'starting' || state === 'recording';
    const transcribing = state === 'transcribing';
    const time = state === 'recording' ? <span className="dictation-time">{clock(seconds)}</span> : null;

    if (variant === 'desktop') {
        return (
            <>
                <button
                    type="button"
                    className={`d-cmp-mic${recording ? ' recording' : ''}`}
                    aria-label={LABELS[state]}
                    aria-pressed={recording}
                    disabled={transcribing}
                    data-tooltip-id="cmp-mic"
                    {...buttonHandlers}
                >
                    {transcribing ? <span className="d-spinner" /> : <DesktopIcon name="mic" size={15} />}
                    {time}
                </button>
                <ToolTip id="cmp-mic" place="top" closeEvents={TIP_CLOSE} content={HINTS[state]} />
            </>
        );
    }

    const icon = transcribing
        ? 'codicon-loading codicon-modifier-spin'
        : recording ? 'codicon-mic-filled' : 'codicon-mic';
    return (
        <button
            type="button"
            className={`dictation-btn${recording ? ' recording' : ''}`}
            aria-label={LABELS[state]}
            aria-pressed={recording}
            disabled={transcribing}
            title={HINTS[state]}
            {...buttonHandlers}
        >
            <i className={`codicon ${icon}`} />
            {time}
        </button>
    );
}

/** A line in the prompt about the last dictation: an error, or no speech. */
export function DictationNote({ dictation }: { dictation: Dictation }) {
    if (!dictation.note) return null;
    return (
        <div className="dictation-note" role="status">
            <i className="codicon codicon-mic" />
            <span className="dictation-note-text">{dictation.note}</span>
            <button type="button" aria-label="Dismiss" title="Dismiss" onClick={dictation.dismissNote}>
                <i className="codicon codicon-close" />
            </button>
        </div>
    );
}
