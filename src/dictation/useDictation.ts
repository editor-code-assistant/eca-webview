import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { useSelector } from 'react-redux';
import { webviewSendAndGet } from '../hooks';
import { AudioTranscribeParams, AudioTranscribeResponse } from '../protocol';
import { State } from '../redux/store';
import { createRecorder, DictationError, Recorder } from './recorder';

// Voice dictation, as eca-emacs does it: the button records, the server
// transcribes with the provider of the chat's model (`audio/transcribe`)
// and the text goes into the prompt, unsent, to review first. Click to
// record and click again to transcribe, or hold the button while
// speaking; Esc drops the recording.

export type DictationState = 'idle' | 'starting' | 'recording' | 'transcribing';

/** Holding the button longer than this records until it's released. */
const HOLD_MS = 700;
/** Recordings stop and transcribe after this, as eca-emacs's. */
export const MAX_RECORDING_SECONDS = 300;
/** The server waits up to 2 min for providers; uploading takes a bit more. */
const TRANSCRIBE_TIMEOUT_MS = 150000;
/** How long a note (an error, or no speech) stays. */
const NOTE_MS = 8000;

/** The provider of a `provider/model` id, or null. */
export function modelProvider(model: string | undefined): string | null {
    const i = model ? model.indexOf('/') : -1;
    return model && i > 0 ? model.slice(0, i) : null;
}

export interface Dictation {
    /** The chat can dictate: show the button. */
    available: boolean;
    state: DictationState;
    /** Seconds recorded so far. */
    seconds: number;
    /** What went wrong, or that there was no speech. */
    note: string | null;
    dismissNote: () => void;
    /** The button's handlers: a click toggles, a hold records while held. */
    buttonHandlers: {
        onPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
        onPointerUp: (event: React.PointerEvent<HTMLElement>) => void;
        onMouseDown: (event: React.MouseEvent<HTMLElement>) => void;
        onClick: (event: React.MouseEvent<HTMLElement>) => void;
    };
}

interface Options {
    chatId: string;
    /** The chat's model, whose provider transcribes. */
    model?: string;
    /** The server runs and the prompt takes text. */
    enabled: boolean;
    /** Puts the transcript in the prompt. */
    insert: (text: string) => void;
}

/** What the user should read about a dictation that failed. */
function failureNote(error: unknown): string {
    if (error instanceof DictationError) return error.message;
    const message = (error as Error)?.message;
    return message ? `Dictation failed: ${message}` : 'Dictation failed.';
}

export function useDictation({ chatId, model, enabled, insert }: Options): Dictation {
    const providers = useSelector((state: State) => state.server.config.chat.transcription?.providers);
    const recorderKind = useSelector((state: State) => state.server.capabilities.dictation?.recorder);
    const provider = modelProvider(model);
    const available = enabled && !!recorderKind && !!provider && !!providers?.includes(provider);

    const [state, setState] = useState<DictationState>('idle');
    const [seconds, setSeconds] = useState(0);
    const [note, setNote] = useState<string | null>(null);

    // The dictation going on: `run` changes when it ends, so the results
    // of a dropped one (Esc, another chat) are ignored.
    const stateRef = useRef<DictationState>('idle');
    const recorderRef = useRef<Recorder | null>(null);
    const runRef = useRef(0);
    const pressedAtRef = useRef<number | null>(null);
    const stopWhenStartedRef = useRef(false);
    const latest = useRef({ chatId, model, insert });
    latest.current = { chatId, model, insert };

    const setPhase = (next: DictationState) => {
        stateRef.current = next;
        setState(next);
    };

    const reset = () => {
        recorderRef.current = null;
        pressedAtRef.current = null;
        stopWhenStartedRef.current = false;
        setPhase('idle');
        setSeconds(0);
    };

    const cancel = useCallback(() => {
        runRef.current += 1;
        recorderRef.current?.cancel();
        reset();
    }, []);

    const transcribe = useCallback(async () => {
        if (stateRef.current === 'starting') {
            stopWhenStartedRef.current = true;
            return;
        }
        const recorder = recorderRef.current;
        if (!recorder || stateRef.current !== 'recording') return;
        const run = runRef.current;
        const { chatId: forChat, model: withModel } = latest.current;
        setPhase('transcribing');
        try {
            const recording = await recorder.stop();
            if (run !== runRef.current) return;
            const params: AudioTranscribeParams = {
                chatId: forChat,
                model: withModel,
                audio: recording.audio,
                mimeType: recording.mimeType,
            };
            let result: (AudioTranscribeResponse & { error?: { message?: string } }) | null;
            try {
                result = await webviewSendAndGet('audio/transcribe', params, TRANSCRIBE_TIMEOUT_MS);
            } catch {
                throw new DictationError('The transcription took too long.');
            }
            if (run !== runRef.current) return;
            if (result?.error) throw new DictationError(result.error.message || 'The transcription failed.');
            const text = (result?.text ?? '').trim();
            if (text) latest.current.insert(text);
            else setNote('No speech was recognized.');
        } catch (error) {
            if (run === runRef.current) setNote(failureNote(error));
        } finally {
            if (run === runRef.current) reset();
        }
    }, []);

    const start = useCallback(async () => {
        if (!recorderKind || stateRef.current !== 'idle') return;
        const run = ++runRef.current;
        const recorder = createRecorder(recorderKind);
        recorderRef.current = recorder;
        stopWhenStartedRef.current = false;
        setNote(null);
        setSeconds(0);
        setPhase('starting');
        try {
            await recorder.start();
        } catch (error) {
            if (run === runRef.current) {
                reset();
                setNote(failureNote(error));
            }
            return;
        }
        if (run !== runRef.current) {
            recorder.cancel();
            return;
        }
        setPhase('recording');
        if (stopWhenStartedRef.current) void transcribe();
    }, [recorderKind, transcribe]);

    // The clock, and the cap on how long a recording gets.
    useEffect(() => {
        if (state !== 'recording') return;
        const startedAt = Date.now();
        const timer = window.setInterval(() => {
            const elapsed = Math.floor((Date.now() - startedAt) / 1000);
            setSeconds(elapsed);
            if (elapsed >= MAX_RECORDING_SECONDS) void transcribe();
        }, 250);
        return () => window.clearInterval(timer);
    }, [state, transcribe]);

    // Esc drops the recording, before the prompt's own Esc handling.
    useEffect(() => {
        if (state !== 'starting' && state !== 'recording') return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            cancel();
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [state, cancel]);

    // A dictation belongs to its chat: switching chats or leaving drops it.
    useEffect(() => () => cancel(), [chatId, cancel]);
    useEffect(() => {
        if (!available && stateRef.current !== 'idle') cancel();
    }, [available, cancel]);

    useEffect(() => {
        if (!note) return;
        const timer = window.setTimeout(() => setNote(null), NOTE_MS);
        return () => window.clearTimeout(timer);
    }, [note]);

    const buttonHandlers: Dictation['buttonHandlers'] = {
        onPointerDown: (event) => {
            if (event.button !== 0) return;
            if (stateRef.current === 'idle') {
                // Released past HOLD_MS, it was a hold: transcribe then.
                event.currentTarget.setPointerCapture?.(event.pointerId);
                pressedAtRef.current = Date.now();
                void start();
            } else if (stateRef.current === 'starting' || stateRef.current === 'recording') {
                pressedAtRef.current = null;
                void transcribe();
            }
        },
        onPointerUp: () => {
            const pressedAt = pressedAtRef.current;
            pressedAtRef.current = null;
            if (pressedAt !== null && Date.now() - pressedAt >= HOLD_MS) void transcribe();
        },
        // Keep the prompt focused, its caret where the text goes.
        onMouseDown: (event) => event.preventDefault(),
        // The keyboard and assistive tech click without a pointer: toggle.
        onClick: (event) => {
            if (event.detail !== 0) return;
            if (stateRef.current === 'idle') void start();
            else void transcribe();
        },
    };

    return {
        available,
        state,
        seconds,
        note,
        dismissNote: () => setNote(null),
        buttonHandlers,
    };
}
