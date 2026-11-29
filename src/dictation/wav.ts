// Recordings go to the server as 16 kHz mono 16-bit PCM WAV, the format
// every provider transcribes (Anthropic's takes nothing else), whatever
// the browser recorded in.

export const WAV_SAMPLE_RATE = 16000;

/** `samples` (mono, -1..1) at `sampleRate` as a 16-bit PCM WAV file. */
export function encodeWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
    const dataBytes = samples.length * 2;
    const buffer = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(buffer);
    const ascii = (offset: number, text: string) => {
        for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
    };
    ascii(0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    ascii(8, 'WAVE');
    ascii(12, 'fmt ');
    view.setUint32(16, 16, true); // fmt chunk size
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true); // bytes per second
    view.setUint16(32, 2, true); // bytes per sample frame
    view.setUint16(34, 16, true); // bits per sample
    ascii(36, 'data');
    view.setUint32(40, dataBytes, true);
    for (let i = 0; i < samples.length; i++) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return buffer;
}

/** The channels of `audio` averaged into one. */
function toMono(audio: AudioBuffer): Float32Array {
    if (audio.numberOfChannels === 1) return audio.getChannelData(0);
    const mono = new Float32Array(audio.length);
    for (let c = 0; c < audio.numberOfChannels; c++) {
        const channel = audio.getChannelData(c);
        for (let i = 0; i < channel.length; i++) mono[i] += channel[i] / audio.numberOfChannels;
    }
    return mono;
}

/**
 * A browser recording (e.g. MediaRecorder's webm/opus) as a 16 kHz mono
 * WAV. Decoding on an OfflineAudioContext at 16 kHz resamples it too.
 */
export async function recordingToWav(recording: Blob): Promise<ArrayBuffer> {
    const context = new OfflineAudioContext(1, 1, WAV_SAMPLE_RATE);
    const audio = await context.decodeAudioData(await recording.arrayBuffer());
    return encodeWav(toMono(audio), audio.sampleRate);
}

/** `data` in base64, as `audio/transcribe` takes recordings. */
export function toBase64(data: ArrayBuffer): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve((reader.result as string).replace(/^data:[^,]*,/, ''));
        reader.onerror = () => reject(reader.error ?? new Error('Could not read the recording'));
        reader.readAsDataURL(new Blob([data]));
    });
}
