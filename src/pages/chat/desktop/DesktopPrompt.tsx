import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useSelector, useStore } from 'react-redux';
import { copyIcon, useCopy } from '../../../clipboard';
import { keyLabel, shellConfirm, shellMenu } from '../../../desktop/link';
import type { ShellConfirmOptions } from '../../../desktop/link';
import { selectCurrentWorkspace, selectDesktop } from '../../../redux/slices/desktop';
import type { State } from '../../../redux/store';
import { useEcaDispatch } from '../../../redux/store';
import { forkFromPrompt, retryPrompt, rollbackTo } from '../../../redux/thunks/chat';
import type { RollbackInclude } from '../../../redux/thunks/chat';
import { preprocessUserMessage } from '../ChatTextMessage';
import { MarkdownContent } from '../MarkdownContent';
import { changesSincePrompt } from './workbench';
import type { ChangesSincePrompt } from './workbench';
import './DesktopPrompt.scss';

interface Props {
    chatId: string;
    contentId?: string;
    text: string;
    canAddFlag: boolean;
    onAddFlag?: (contentId: string) => void;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** "this prompt and its answer" / "this prompt and everything after it (3 turns)" */
function removedText(turns: number): string {
    return turns <= 1 ? 'this prompt and its answer' : `this prompt and everything after it (${turns} turns)`;
}

function capitalize(s: string): string {
    return s.charAt(0).toUpperCase() + s.slice(1);
}

function commandsCaveat(commands: string[]): string | undefined {
    if (!commands.length) return undefined;
    const shown = commands.slice(0, 3).join(', ') + (commands.length > 3 ? '…' : '');
    return `Commands aren’t undone: whatever ${shown} changed stays. Only the edits made through ECA’s file tools are restored.`;
}

/** Leaving the in-place editor: focus goes back to the composer. */
function focusComposer() {
    requestAnimationFrame(() => document.querySelector<HTMLElement>('#root .prompt-area .field')?.focus());
}

type Scope = 'both' | 'conversation' | 'files';

const INCLUDE: Record<Scope, RollbackInclude[]> = {
    both: ['messages', 'tools'],
    conversation: ['messages'],
    files: ['tools'],
};

function confirmFor(scope: Scope, c: ChangesSincePrompt): ShellConfirmOptions {
    const n = c.files.length;
    const removed = capitalize(removedText(c.turns));
    const verb = c.turns <= 1 ? 'is' : 'are';
    const goBack = `${n === 1 ? 'this file goes' : 'these files go'} back to how ${n === 1 ? 'it was' : 'they were'}`;
    const alt = { altLead: 'Want to keep this conversation too?', altLabel: 'Fork from here instead' };
    switch (scope) {
        case 'both':
            return {
                title: 'Roll back the conversation and files?',
                text: `${removed} ${verb} removed, and ${goBack} before it. The prompt comes back in the composer.`,
                files: c.files, caveat: commandsCaveat(c.commands), ...alt, confirmLabel: 'Roll back', danger: true,
            };
        case 'conversation':
            return {
                title: 'Roll back the conversation?',
                text: `${removed} ${verb} removed. Your files stay as they are now. The prompt comes back in the composer.`,
                ...alt, confirmLabel: 'Roll back',
            };
        case 'files':
            return {
                title: 'Restore the files?',
                text: `${capitalize(goBack)} before this prompt. The conversation stays, and still says the edits were made, so tell the agent if you go on.`,
                files: c.files, caveat: commandsCaveat(c.commands), confirmLabel: 'Restore files', danger: true,
            };
    }
}

/**
 * A prompt of a desktop chat: its text and, on hover or focus, its actions
 * — Copy, Edit (in place), Fork, Rollback ▾ (conversation and/or files,
 * after a confirmation) and Add flag.
 */
export const DesktopPrompt = memo(function DesktopPrompt({ chatId, contentId, text, canAddFlag, onAddFlag }: Props) {
    const dispatch = useEcaDispatch();
    const store = useStore<State>();
    const workspace = useSelector(selectCurrentWorkspace);
    const platform = useSelector(selectDesktop)?.platform;
    const processed = useMemo(() => preprocessUserMessage(text), [text]);
    const [copyState, copy] = useCopy();
    const [editing, setEditing] = useState<ChangesSincePrompt | null>(null);
    const [draft, setDraft] = useState(text);
    const [restoreFiles, setRestoreFiles] = useState(false);
    const rollbackRef = useRef<HTMLButtonElement>(null);
    const editorRef = useRef<HTMLTextAreaElement>(null);

    // The editor opens focused, the caret after the text.
    useEffect(() => {
        const el = editorRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
    }, [editing]);

    const since = (): ChangesSincePrompt | null => (contentId
        ? changesSincePrompt(store.getState().chat.chats[chatId]?.messages ?? [], contentId, workspace?.path)
        : null);

    const startEdit = () => {
        const c = since();
        if (!c) return;
        setDraft(text);
        setRestoreFiles(false);
        setEditing(c);
    };

    const sendEdit = () => {
        const prompt = draft.trim();
        if (!prompt || !contentId || !editing) return;
        setEditing(null);
        focusComposer();
        dispatch(retryPrompt({ chatId, contentId, prompt, include: restoreFiles && editing.files.length ? ['messages', 'tools'] : ['messages'] }));
    };

    const cancelEdit = () => {
        setEditing(null);
        focusComposer();
    };

    const fork = () => {
        if (contentId) dispatch(forkFromPrompt({ chatId, contentId }));
    };

    const rollback = async () => {
        const c = since();
        if (!c || !contentId || !rollbackRef.current) return;
        const n = c.files.length;
        const what = removedText(c.turns);
        const noFiles = 'No file changes since this prompt';
        const picked = await shellMenu(rollbackRef.current, [
            { header: 'Roll back to before this prompt' },
            { id: 'both', icon: 'undo', label: 'Conversation and files', desc: n ? `Removes ${what} and restores ${plural(n, 'file')}` : noFiles, disabled: !n },
            { id: 'conversation', icon: 'message', label: 'Conversation only', desc: `Removes ${what}; your files stay as they are now` },
            { id: 'files', icon: 'file', label: 'Files only', desc: n ? `Restores ${plural(n, 'file')}; the conversation stays` : noFiles, disabled: !n },
            { sep: true },
            { id: 'fork', icon: 'branch', label: 'Fork from here instead', desc: 'Keeps this chat as it is; continues a copy from this prompt' },
        ], { align: 'end', width: 380 });
        if (!picked) return;
        if (picked === 'fork') {
            fork();
            return;
        }
        const scope = picked as Scope;
        const answer = await shellConfirm(confirmFor(scope, c));
        if (answer === 'alt') fork();
        if (answer !== 'ok') return;
        dispatch(rollbackTo({ chatId, contentId, include: INCLUDE[scope], files: n }));
    };

    if (editing) {
        const n = editing.files.length;
        return (
            <div className="d-prompt-editor">
                <textarea
                    ref={editorRef}
                    value={draft}
                    rows={Math.min(10, Math.max(2, draft.split('\n').length))}
                    aria-label="Edit the prompt"
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                            e.preventDefault();
                            e.stopPropagation();
                            cancelEdit();
                        } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                            e.preventDefault();
                            e.stopPropagation();
                            sendEdit();
                        }
                    }}
                />
                <div className="d-pe-bar">
                    {n > 0 ? (
                        <label title={editing.files.map((f) => f.path).join('\n')}>
                            <input type="checkbox" checked={restoreFiles} onChange={(e) => setRestoreFiles(e.target.checked)} />
                            Also restore {plural(n, 'file')} changed since
                        </label>
                    ) : <span className="d-pe-hint">No file changes since this prompt</span>}
                    <span className="d-pe-sp" />
                    <button type="button" className="d-btn sm ghost" onClick={cancelEdit}>Cancel <kbd>Esc</kbd></button>
                    <button type="button" className="d-btn sm primary" onClick={sendEdit} disabled={!draft.trim()}>
                        Send <kbd>{keyLabel('Mod+Enter', platform)}</kbd>
                    </button>
                </div>
                <div className="d-pe-note">Sending replaces {removedText(editing.turns)}.</div>
            </div>
        );
    }

    return (
        <div className="user-message d-prompt">
            <div className="user-message-card">
                <div className="user-message-content">
                    <MarkdownContent content={processed} />
                </div>
            </div>
            <div className="d-prompt-actions" role="toolbar" aria-label="Prompt actions">
                <button type="button" className="d-pa-btn" onClick={() => copy(text)} title="Copy the prompt">
                    <i className={`codicon ${copyIcon(copyState)}`} aria-hidden="true" />
                    <span>{copyState === 'copied' ? 'Copied' : 'Copy'}</span>
                </button>
                {contentId && (
                    <>
                        <button type="button" className="d-pa-btn" onClick={startEdit} title="Edit this prompt and send it again">
                            <i className="codicon codicon-edit" aria-hidden="true" /><span>Edit</span>
                        </button>
                        <button type="button" className="d-pa-btn" onClick={fork} title="Continue a copy of this chat from this prompt">
                            <i className="codicon codicon-repo-forked" aria-hidden="true" /><span>Fork</span>
                        </button>
                        <button type="button" className="d-pa-btn" ref={rollbackRef} onClick={rollback} aria-haspopup="menu" title="Roll back the conversation and/or the files">
                            <i className="codicon codicon-discard" aria-hidden="true" /><span>Rollback</span>
                            <i className="codicon codicon-chevron-down d-pa-chev" aria-hidden="true" />
                        </button>
                    </>
                )}
                {onAddFlag && contentId && canAddFlag && (
                    <button type="button" className="d-pa-btn icon" onClick={() => onAddFlag(contentId)} title="Add a flag after this prompt (a named checkpoint)" aria-label="Add a flag">
                        <i className="codicon codicon-bookmark" aria-hidden="true" />
                    </button>
                )}
            </div>
        </div>
    );
});
