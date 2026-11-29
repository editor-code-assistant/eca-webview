import { webviewSend, webviewSendAndGet } from '../hooks';
import { recordingToWav, toBase64 } from './wav';

/** A recording, ready for `audio/transcribe`. */
export interface Recording {
    /** base64 */
    audio: string;
    mimeType: string;
}

/** Records the microphone, one dictation at a time. */
export interface Recorder {
    /** Resolves once recording. */
    start(): Promise<void>;
    stop(): Promise<Recording>;
    /** Stops and drops the recording. */
    cancel(): void;
}

/** An error whose message the user reads as is. */
export class DictationError extends Error {}

/** Why getUserMedia failed, as the user should read it. */
function microphoneError(error: unknown): DictationError {
    switch ((error as { name?: string } | null)?.name) {
        case 'NotAllowedError':
        case 'SecurityError':
            return new DictationError('Microphone access was denied. Allow it in your system settings to dictate.');
        case 'NotFoundError':
        case 'OverconstrainedError':
            return new DictationError('No microphone was found.');
        case 'NotReadableError':
        case 'AbortError':
            return new DictationError('The microphone is unavailable, maybe in use by another app.');
        default:
            return new DictationError(`Could not use the microphone: ${(error as Error)?.message ?? String(error)}`);
    }
}

// What MediaRecorder may record in, best first: the recording becomes a
// WAV anyway.
const RECORDING_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];

/** Records in the webview itself (desktop, web). */
export class WebviewRecorder implements Recorder {
    private stream: MediaStream | null = null;
    private recorder: MediaRecorder | null = null;
    private chunks: Blob[] = [];

    async start(): Promise<void> {
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            throw new DictationError('This window can’t record the microphone.');
        }
        try {
            this.stream = await navigator.mediaDevices.getUserMedia({
                audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            });
        } catch (error) {
            throw microphoneError(error);
        }
        const mimeType = RECORDING_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
        this.chunks = [];
        this.recorder = new MediaRecorder(this.stream, mimeType ? { mimeType } : undefined);
        this.recorder.ondataavailable = (event) => {
            if (event.data.size > 0) this.chunks.push(event.data);
        };
        this.recorder.start(250);
    }

    async stop(): Promise<Recording> {
        const recorder = this.recorder;
        if (!recorder) throw new DictationError('Nothing was recorded.');
        if (recorder.state !== 'inactive') {
            await new Promise<void>((resolve) => {
                recorder.addEventListener('stop', () => resolve(), { once: true });
                recorder.stop();
            });
        }
        const recording = new Blob(this.chunks, { type: recorder.mimeType });
        this.release();
        if (recording.size === 0) throw new DictationError('Nothing was recorded.');
        let wav: ArrayBuffer;
        try {
            wav = await recordingToWav(recording);
        } catch {
            throw new DictationError('Could not read the recording.');
        }
        return { audio: await toBase64(wav), mimeType: 'audio/wav' };
    }

    cancel(): void {
        if (this.recorder && this.recorder.state !== 'inactive') {
            try {
                this.recorder.stop();
            } catch {
                // already stopped
            }
        }
        this.release();
    }

    private release(): void {
        this.stream?.getTracks().forEach((track) => track.stop());
        this.stream = null;
        this.recorder = null;
        this.chunks = [];
    }
}

const TIMEOUT = 'Wait webview response timeout';

/**
 * Asks the host to record (VS Code, IntelliJ), as their webviews can't use
 * the microphone. Its replies carry `error.message` when it can't.
 */
export class HostRecorder implements Recorder {
    async start(): Promise<void> {
        const result = await this.ask('editor/startAudioRecording', 30000);
        if (result?.error) throw new DictationError(result.error.message || 'The editor could not start recording.');
    }

    async stop(): Promise<Recording> {
        const result = await this.ask('editor/stopAudioRecording', 60000);
        if (result?.error) throw new DictationError(result.error.message || 'The editor could not stop recording.');
        if (!result?.audio) throw new DictationError('Nothing was recorded.');
        return { audio: result.audio, mimeType: result.mimeType || 'audio/wav' };
    }

    cancel(): void {
        webviewSend('editor/cancelAudioRecording', {});
    }

    private async ask(type: string, timeoutMs: number): Promise<any> {
        try {
            return await webviewSendAndGet(type, {}, timeoutMs);
        } catch (error) {
            if ((error as Error)?.message === TIMEOUT) throw new DictationError('The editor didn’t answer.');
            throw error;
        }
    }
}

export function createRecorder(kind: 'webview' | 'host'): Recorder {
    return kind === 'host' ? new HostRecorder() : new WebviewRecorder();
}
