import { memo, useEffect, useState } from "react";
import { useSelector } from "react-redux";
import { WorkspaceFolder } from "../../protocol";
import { addContext, ChatPreContext, CursorFocus, removeContext, removeContexts, setPromptDraft } from "../../redux/slices/chat";
import { State, useEcaDispatch } from "../../redux/store";
import { queryContext } from "../../redux/thunks/chat";
import { editorReadInput } from "../../redux/thunks/editor";
import { webviewSendAndGet } from "../../hooks";
import { isDesktop, shellMenu } from "../../desktop/link";
import { pathBasename, relativizeFromRoot } from "../../util";
import { getImagePreview, removeImagePreview } from "../../imagePreviews";
import { ToolTip } from "../components/ToolTip";
import './ChatContexts.scss';

/** "Pasted text" chips (a `text` context): lines and weight. */
function textStats(content: string): string {
    const lines = content.split('\n').length;
    const kb = new Blob([content]).size / 1024;
    return `${lines} line${lines === 1 ? '' : 's'} · ${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
}

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'];

function isImagePath(path: string): boolean {
    const ext = path.split('.').pop()?.toLowerCase();
    return !!ext && IMAGE_EXTENSIONS.includes(ext);
}

interface Props {
    chatId: string,
    enabled: boolean,
    /** Desktop: the row's "/ Commands" button. */
    onCommands?: () => void,
}

function absPathToFilename(path: string) {
    return pathBasename(path);
}

function contextLabel(context: ChatPreContext, cursorFocus: CursorFocus | undefined): string {
    switch (context.type) {
        case 'file':
            const path = absPathToFilename(context.path);
            if (context.linesRange) {
                return `${path} (${context.linesRange.start}-${context.linesRange.end})`;
            }
            return path;
        case 'directory':
            return pathBasename(context.path);
        case 'web':
            return context.url;
        case 'repoMap':
            return 'repoMap';
        case 'cursor':
            const filename = cursorFocus ? absPathToFilename(cursorFocus?.path) : '';
            const startLine = cursorFocus?.position.start.line;
            const startCharacter = cursorFocus?.position.start.character;

            return `cursor (${filename}:${startLine}:${startCharacter})`;
        case 'mcpResource':
            return context.server + ':' + context.name;
        case 'text':
            return context.label;
        default:
            return 'Unknown Context';
    }
}

function contextDescription(context: ChatPreContext, workspaceFolders: WorkspaceFolder[]): string {
    switch (context.type) {
        case 'file':
        case 'directory':
            return relativizeFromRoot(context.path, workspaceFolders) || context.path;
        case 'repoMap':
            return 'Summary view of workspaces files';
        case 'cursor':
            return 'Cursor path + position/selection';
        case 'mcpResource':
            return context.description;
        default:
            return '';
    }
}

function contextIcon(context: ChatPreContext): React.ReactNode {
    let icon = '';
    switch (context.type) {
        case 'file':
            icon = isImagePath(context.path) ? 'file-media' : 'file';
            break;
        case 'directory':
            icon = 'folder';
            break;
        case 'web':
            icon = 'globe';
            break;
        case 'repoMap':
            icon = 'sparkle-filled';
            break;
        case 'cursor':
            icon = 'circle-filled';
            break;
        case 'mcpResource':
            icon = 'file-code';
            break;
        case 'text':
            icon = 'note';
            break;
        default:
            icon = 'question';
            break;
    }

    return (<i className={`context-icon ${context.type} codicon codicon-${icon}`}></i>);
}

export const ChatContexts = memo(({ chatId, enabled, onCommands }: Props) => {
    const [query, setQuery] = useState('');
    // Desktop: "+ Add context" is a menu; its "Search the workspace"
    // opens the search below. A pasted text's chip opens its preview.
    const desktop = isDesktop();
    const [searchOpen, setSearchOpen] = useState(false);
    const [previewAt, setPreviewAt] = useState<number | null>(null);
    const promptDraft = useSelector((state: State) => state.chat.chats[chatId]?.promptDraft ?? '');
    const contexts = useSelector((state: State) => state.chat.contexts);
    // Optional-chain + default: `chats[chatId]` can be transiently
    // missing right after the parent re-renders following a host-
    // driven `chat/selectChat` (eca-desktop's native sidebar fires
    // this before the server's `chat/opened` cascade lands). The
    // `selectChat` reducer mints a placeholder slot to close the
    // gap, but this defensive read also guards future code paths
    // that might set `selectedChat` without ensuring the slot exists.
    const addedContexts = useSelector((state: State) => state.chat.chats[chatId]?.addedContexts ?? []);
    const workspaceFolders = useSelector((state: State) => state.server.workspaceFolders);
    const dispatch = useEcaDispatch();

    const cursorFocus = useSelector((state: State) => state.chat.cursorFocus);

    useEffect(() => {
        dispatch(queryContext({
            chatId,
            query: query,
            // A pasted text has nothing to do with the suggestions.
            contexts: addedContexts.filter((c) => c.type !== 'text'),
        }));
    }, [query, addedContexts]);

    const onInputQueryChanged = (e: React.ChangeEvent<HTMLInputElement>) => {
        setQuery(e.target.value);
    }

    const onContextAdded = (context: ChatPreContext) => {
        dispatch(addContext({ context: context, prompt: 'system' }));
    }

    const onContextRemoved = (context: ChatPreContext) => {
        if (context.type === 'file') {
            removeImagePreview(context.path);
        }
        dispatch(removeContext(context));
    }

    // A chip has the keyboard's focus: Delete or Backspace takes it out,
    // focus going to the next chip (or the previous one, or the prompt).
    const onChipKey = (e: React.KeyboardEvent<HTMLElement>, context: ChatPreContext) => {
        if (e.key !== 'Delete' && e.key !== 'Backspace') return;
        e.preventDefault();
        const list = e.currentTarget.closest('.contexts');
        const chipsOf = () => Array.from(list?.querySelectorAll<HTMLElement>('.added-context') ?? []);
        const at = chipsOf().indexOf(e.currentTarget);
        onContextRemoved(context);
        // The chips that follow move up a place (the next one is now at `at`).
        requestAnimationFrame(() => {
            const left = chipsOf();
            const next = left[Math.min(at, left.length - 1)];
            if (next) next.focus();
            else document.querySelector<HTMLTextAreaElement>('#root .prompt-area .field')?.focus();
        });
    }

    // A `cursor` context is meaningless without a live cursor focus
    // (hosts without an editor — e.g. eca-desktop / web — never send
    // one). It is already dropped at prompt-send time by
    // `refineContext`, so hide the chip too instead of rendering a
    // confusing "cursor (:undefined:undefined)".
    const visibleContexts = addedContexts.filter(
        (context) => context.type !== 'cursor' || !!cursorFocus,
    );

    const has = (type: 'file' | 'directory', path: string) =>
        addedContexts.some((c) => c.type === type && c.path === path);

    // Desktop: files or a folder picked in the OS dialog (several at once).
    const addFromComputer = async (kind: 'files' | 'folder') => {
        const root = workspaceFolders[0]?.uri;
        let paths: string[] = [];
        try {
            const result = await webviewSendAndGet('editor/pickPaths', { kind, ...(root ? { defaultUri: root } : {}) }, 30 * 60_000);
            paths = Array.isArray(result?.paths) ? result.paths : [];
        } catch {
            paths = [];
        }
        const type = kind === 'folder' ? 'directory' : 'file';
        paths.filter((p) => !has(type, p)).forEach((p) => {
            dispatch(addContext({ context: { type, path: p }, prompt: 'system' }));
        });
    };

    const addWebPage = async () => {
        const answer = (await dispatch(editorReadInput({ message: 'Web page to add as context (its URL)' }))).payload as string | null;
        const text = answer?.trim();
        if (!text) return;
        const url = /^https?:\/\//i.test(text) ? text : `https://${text}`;
        try {
            new URL(url);
        } catch {
            return;
        }
        if (!addedContexts.some((c) => c.type === 'web' && c.url === url)) {
            dispatch(addContext({ context: { type: 'web', url }, prompt: 'system' }));
        }
    };

    const pickAdd = async (el: HTMLElement) => {
        const id = await shellMenu(el, [
            { header: 'Add context' },
            { id: 'search', icon: 'search', label: 'Search the workspace', desc: 'Files, folders and MCP resources by name' },
            { id: 'files', icon: 'file', label: 'Files from your computer…', desc: 'Also outside the workspace' },
            { id: 'folder', icon: 'folder', label: 'A folder from your computer…', desc: 'ECA can look through what it holds' },
            { id: 'web', icon: 'globe', label: 'Web page…', desc: 'ECA fetches it when you send' },
            { sep: true },
            { id: 'hint', icon: 'upload', label: 'Or drop and paste', desc: 'Drop files on the composer; paste images or long text', disabled: true },
        ], { side: 'top', width: 330 });
        if (id === 'search') setSearchOpen(true);
        else if (id === 'files' || id === 'folder') void addFromComputer(id);
        else if (id === 'web') void addWebPage();
    };

    // A long paste back into the prompt, as text.
    const pasteInline = (context: ChatPreContext) => {
        if (context.type !== 'text') return;
        dispatch(removeContexts({ chatId, contexts: [context] }));
        dispatch(setPromptDraft({ chatId, text: promptDraft ? `${promptDraft}\n${context.content}` : context.content }));
        setPreviewAt(null);
    };

    return (
        <div className="contexts">
            {desktop ? (
                <button
                    type="button"
                    disabled={!enabled}
                    data-tooltip-id="add-context"
                    className="add d-add"
                    aria-label="Add context"
                    title="Files, folders, web pages — or drop files and paste images or long text"
                    onClick={(e) => void pickAdd(e.currentTarget)}
                >
                    <i className="codicon codicon-add" aria-hidden="true" />{visibleContexts.length === 0 ? 'Add context' : ''}
                </button>
            ) : (
                <button disabled={!enabled} data-tooltip-id="add-context" className="add">@{visibleContexts.length === 0 ? " Add context" : ""}</button>
            )}
            {enabled && visibleContexts.map((context, index) => {
                if (context.type === 'text') {
                    // A long paste: its chip shows how long it is; on
                    // desktop a click shows it (with Paste inline instead).
                    return (
                        <span key={index} className="text-context-wrap">
                            <button
                                type="button"
                                className="added-context text-context"
                                title={desktop ? 'See it (Delete removes it)' : 'Remove'}
                                aria-expanded={desktop ? previewAt === index : undefined}
                                onClick={() => (desktop ? setPreviewAt(previewAt === index ? null : index) : onContextRemoved(context))}
                                onKeyDown={(e) => onChipKey(e, context)}
                            >
                                {contextIcon(context)}
                                {context.label}
                                <span className="sub">{textStats(context.content).split(' · ')[0]}</span>
                            </button>
                            {desktop && previewAt === index && (
                                <span className="text-preview" role="dialog" aria-label={context.label}>
                                    <span className="tp-head">
                                        <b>{context.label}</b>
                                        <span className="sub">{textStats(context.content)} · sent with the prompt</span>
                                        <button type="button" className="tp-x" aria-label="Close" onClick={() => setPreviewAt(null)}>
                                            <i className="codicon codicon-close" />
                                        </button>
                                    </span>
                                    <pre>{context.content.split('\n').slice(0, 14).join('\n')}</pre>
                                    <span className="tp-foot">
                                        <button type="button" onClick={() => pasteInline(context)}>Paste it inline instead</button>
                                        <span className="sp" />
                                        <button type="button" className="ghost" onClick={() => { setPreviewAt(null); onContextRemoved(context); }}>Remove</button>
                                    </span>
                                </span>
                            )}
                        </span>
                    );
                }
                // Pasted images render as a thumbnail chip (preview bytes
                // captured at paste time); other contexts keep the
                // icon+label chip.
                const preview = context.type === 'file' ? getImagePreview(context.path) : undefined;
                if (preview) {
                    return (
                        <button
                            type="button"
                            onClick={() => onContextRemoved(context)}
                            onKeyDown={(e) => onChipKey(e, context)}
                            key={index}
                            className="added-context image-context"
                            title={contextLabel(context, cursorFocus)}
                            aria-label={`Remove image ${contextLabel(context, cursorFocus)}`}
                        >
                            <img src={preview} alt="" />
                            <i className="remove-overlay codicon codicon-close" aria-hidden="true" />
                        </button>
                    );
                }
                return (
                    <button
                        type="button"
                        onClick={() => onContextRemoved(context)}
                        onKeyDown={(e) => onChipKey(e, context)}
                        key={index}
                        className="added-context"
                        aria-label={`Remove ${contextLabel(context, cursorFocus)}`}
                        title="Remove"
                    >
                        {contextIcon(context)}
                        {contextLabel(context, cursorFocus)}
                    </button>
                );
            })}
            {desktop && onCommands && (
                <button
                    type="button"
                    className="d-cmd-btn"
                    disabled={!enabled}
                    title="Commands (type / in the prompt)"
                    onClick={onCommands}
                >
                    <b>/</b>Commands
                </button>
            )}
            <ToolTip id="add-context"
                delayHide={5}
                delayShow={5}
                globalCloseEvents={{ escape: true, clickOutsideAnchor: true }}
                {...(desktop
                    // Desktop: opened by the menu's "Search the workspace".
                    ? { isOpen: searchOpen, setIsOpen: setSearchOpen, openEvents: {}, closeEvents: {} }
                    : { openOnClick: true })}
                className="scrollable"
                clickable
                place="top-start">
                <div className="add-context-container">
                    <input autoFocus value={query} onChange={onInputQueryChanged} type="text" placeholder="Add files, folders..." />
                    {!contexts && (
                        <div className="loading">
                            <i className="codicon codicon-loading codicon-modifier-spin"></i>
                        </div>
                    )}

                    {contexts && contexts.length > 0 && (
                        <ul className="context-list">
                            {contexts.map((context, index) => (
                                <li onClick={() => onContextAdded(context)} key={index} className="context-item">
                                    {contextIcon(context)}
                                    <span className="label">{contextLabel(context, cursorFocus)}</span>
                                    <span className="description">{contextDescription(context, workspaceFolders)}</span>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>

            </ToolTip>
        </div>
    );
});
