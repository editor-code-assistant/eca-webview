import { KeyboardEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { webviewSend } from '../../hooks';
import { ChatContentRole, EditorSaveImageParams } from '../../protocol';
import { State } from '../../redux/store';
import { editorName } from '../../util';
import './ChatImage.scss';

// An image of the chat, like the one `view_image` read, shown right after
// its tool call the way eca-emacs shows it: compact until expanded, under
// a header telling its format and size, with actions to zoom, expand and
// save it.

/** Max height in px of an image until it is expanded (eca-emacs' default). */
export const COMPACT_HEIGHT = 300;
/** How much each zoom step grows or shrinks an image. */
const ZOOM_STEP = 1.2;
/** Zooming out stops shrinking an image below this height in px. */
const MIN_HEIGHT = 50;
/** The left and right borders of the card, around the image (ChatImage.scss). */
const CARD_BORDERS_X = 2;
/** Room for sub-pixel rounding when comparing sizes. */
const EPSILON = 1;

const EXTENSIONS: Record<string, string> = {
    'image/png': 'png',
    'image/x-png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
};

/** The extension of image files of `mediaType`, undefined when unknown. */
export function imageExtension(mediaType: string): string | undefined {
    return EXTENSIONS[(mediaType ?? '').toLowerCase()];
}

/** The format of an image as its header tells it, e.g. `PNG`. */
export function imageFormat(mediaType: string): string {
    const ext = imageExtension(mediaType) ?? (mediaType ?? '').split('/')[1]?.split('+')[0];
    return ext ? ext.toUpperCase() : '?';
}

/** The size of base64 data once decoded, in bytes. */
export function base64ByteLength(base64: string): number {
    const data = base64.replace(/\s/g, '');
    const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor(data.length * 3 / 4) - padding);
}

/** A size in bytes like eca-emacs tells it: `999 B`, `2.5 kB`, `245 kB`, `1.2 MB`. */
export function formatBytes(bytes: number): string {
    const prefixes = ['', 'k', 'M', 'G'];
    let size = bytes;
    let i = 0;
    while (size >= 1000 && i < prefixes.length - 1) {
        size /= 1000;
        i++;
    }
    const fraction = size % 1;
    const text = size < 10 && fraction >= 0.05 && fraction < 0.95 ? size.toFixed(1) : size.toFixed(0);
    return `${text} ${prefixes[i]}B`;
}

/** The file name an image is saved as, like eca-emacs: `eca-image-20250101-120000.png`. */
export function defaultImageName(mediaType: string, date: Date = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
        + `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
    return `eca-image-${stamp}.${imageExtension(mediaType) ?? 'bin'}`;
}

/** Download `src` as `name`, for hosts that don't save files themselves (web). */
function downloadImage(src: string, name: string) {
    const link = document.createElement('a');
    link.href = src;
    link.download = name;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
}

interface Props {
    role: ChatContentRole,
    mediaType: string,
    base64: string,
}

function chatImage({ role, mediaType, base64 }: Props) {
    const src = useMemo(() => `data:${mediaType};base64,${base64}`, [mediaType, base64]);
    const bytes = useMemo(() => base64ByteLength(base64), [base64]);

    // Hosts that save files (`editor/saveImage`) ask where; browsers download.
    const hostSaves = useSelector((state: State) => !!state.server.capabilities?.saveImage);
    const canSave = hostSaves || editorName() === 'web';

    // The most the image may be tall, in px; null when expanded: as wide as
    // the chat allows, never past its own size.
    const [height, setHeight] = useState<number | null>(COMPACT_HEIGHT);
    const [natural, setNatural] = useState<{ width: number, height: number } | null>(null);
    const [failed, setFailed] = useState(false);
    // The room the chat leaves for the image, in px.
    const [room, setRoom] = useState(0);

    const rootRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const root = rootRef.current;
        if (!root) return;
        const measure = () => {
            const width = Math.max(0, root.clientWidth - CARD_BORDERS_X);
            setRoom((prev) => (Math.abs(prev - width) >= EPSILON ? width : prev));
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(root);
        return () => observer.disconnect();
    }, []);

    // Sizes, once the image is decoded and the chat measured.
    const fullHeight = natural && room > 0
        ? natural.height * Math.min(1, room / natural.width)
        : null;
    const shownHeight = fullHeight === null
        ? null
        : height === null ? fullHeight : Math.min(height, fullHeight);
    const atFull = fullHeight !== null && shownHeight !== null && shownHeight >= fullHeight - EPSILON;
    // Small images show whole even when compact: nothing to expand.
    const expandable = fullHeight !== null && fullHeight > COMPACT_HEIGHT + EPSILON;
    const canToggle = shownHeight !== null && (!atFull || expandable);
    const shrinks = atFull && expandable;
    const canZoomIn = shownHeight !== null && !atFull;
    const canZoomOut = shownHeight !== null && shownHeight > MIN_HEIGHT + EPSILON;

    const toggleSize = useCallback(() => {
        if (!canToggle) return;
        setHeight(shrinks ? COMPACT_HEIGHT : null);
    }, [canToggle, shrinks]);

    const zoomIn = useCallback(() => {
        if (!canZoomIn || shownHeight === null || fullHeight === null) return;
        const target = Math.round(shownHeight * ZOOM_STEP);
        setHeight(target >= fullHeight - EPSILON ? null : target);
    }, [canZoomIn, shownHeight, fullHeight]);

    const zoomOut = useCallback(() => {
        if (!canZoomOut || shownHeight === null) return;
        setHeight(Math.max(MIN_HEIGHT, Math.round(shownHeight / ZOOM_STEP)));
    }, [canZoomOut, shownHeight]);

    const save = useCallback(() => {
        if (!canSave) return;
        const defaultName = defaultImageName(mediaType);
        if (hostSaves) {
            webviewSend<EditorSaveImageParams>('editor/saveImage', { base64, mediaType, defaultName });
        } else {
            downloadImage(src, defaultName);
        }
    }, [canSave, hostSaves, base64, mediaType, src]);

    // Like the keys on eca-emacs' images.
    const onFrameKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        switch (e.key) {
            case '+':
            case '=':
                zoomIn();
                break;
            case '-':
                zoomOut();
                break;
            case '0':
                setHeight(COMPACT_HEIGHT);
                break;
            case 's':
            case 'S':
                if (!canSave) return;
                save();
                break;
            default:
                return;
        }
        e.preventDefault();
        e.stopPropagation();
    };

    const format = imageFormat(mediaType);
    const label = [
        'Image',
        format,
        natural ? `${natural.width}×${natural.height}` : undefined,
        formatBytes(bytes),
    ].filter(Boolean).join(' · ');

    const frameHelp = [
        canToggle ? `Click to ${shrinks ? 'shrink' : 'expand'}` : undefined,
        '+/− to zoom',
        canSave ? 'S to save' : undefined,
    ].filter(Boolean).join(' · ');

    return (
        <div ref={rootRef} className={`chat-image ${role === 'user' ? 'user' : ''}`}>
            <div className={`chat-image-card ${failed ? 'failed' : ''}`}>
                <div className="chat-image-header">
                    <i className="chat-image-icon codicon codicon-file-media" aria-hidden="true" />
                    <span className="chat-image-label" title={`${label} (${mediaType})`}>{label}</span>
                    <span className="chat-image-actions">
                        {!failed && (
                            <>
                                <button
                                    type="button"
                                    onClick={zoomOut}
                                    disabled={!canZoomOut}
                                    title="Zoom out (−)"
                                    aria-label="Zoom out"
                                    data-collapsible-header
                                >
                                    <i className="codicon codicon-zoom-out" />
                                </button>
                                <button
                                    type="button"
                                    onClick={zoomIn}
                                    disabled={!canZoomIn}
                                    title={canZoomIn ? 'Zoom in (+)' : 'At its full size'}
                                    aria-label="Zoom in"
                                    data-collapsible-header
                                >
                                    <i className="codicon codicon-zoom-in" />
                                </button>
                                <button
                                    type="button"
                                    onClick={toggleSize}
                                    disabled={!canToggle}
                                    title={!canToggle ? 'Shown whole' : shrinks ? 'Shrink' : 'Expand'}
                                    aria-label={shrinks ? 'Shrink' : 'Expand'}
                                    data-collapsible-header
                                >
                                    <i className={`codicon ${shrinks ? 'codicon-screen-normal' : 'codicon-screen-full'}`} />
                                </button>
                            </>
                        )}
                        {canSave && (
                            <button type="button" onClick={save} title="Save image (S)" aria-label="Save image">
                                <i className="codicon codicon-save" />
                            </button>
                        )}
                    </span>
                </div>
                {failed ? (
                    <div className="chat-image-unsupported">
                        Can't show {mediaType} images here.
                    </div>
                ) : (
                    <button
                        type="button"
                        className={`chat-image-frame ${canToggle ? (shrinks ? 'shrinks' : 'expands') : ''}`}
                        onClick={toggleSize}
                        onKeyDown={onFrameKeyDown}
                        title={frameHelp}
                        aria-label={`${label}. ${frameHelp}`}
                        data-collapsible-header
                    >
                        <img
                            src={src}
                            alt={label}
                            draggable={false}
                            style={{ maxHeight: shownHeight ?? height ?? undefined }}
                            onLoad={(e) => {
                                const img = e.currentTarget;
                                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                                    setNatural({ width: img.naturalWidth, height: img.naturalHeight });
                                }
                            }}
                            onError={() => setFailed(true)}
                        />
                    </button>
                )}
            </div>
        </div>
    );
}

export const ChatImage = memo(chatImage);
