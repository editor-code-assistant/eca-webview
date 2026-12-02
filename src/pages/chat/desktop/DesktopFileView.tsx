import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { dracula, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { ROUTES } from '../../../App';
import { useIsLightTheme } from '../../../colorScheme';
import { DesktopIcon } from '../../../desktop/DesktopIcon';
import { FileContent, languageLabel, languageOf, openInEditor, readWorkspaceFile, revealInFolder } from '../../../desktop/files';
import { shellMenu } from '../../../desktop/link';
import { webviewSend } from '../../../hooks';
import { PreviewedFile, selectCurrentWorkspace, selectDesktop } from '../../../redux/slices/desktop';
import { State } from '../../../redux/store';
import { useOpenerLabel } from './FileLink';
import { collectFileChanges, relativeToWorkspace, splitPath } from './workbench';
import './DesktopFileView.scss';

/** Lines shown around the target line of a very long file. */
const WINDOW = 600;
const LONG_FILE = 3000;

const ERRORS: Record<string, string> = {
    outside: 'This file is outside the workspace.',
    missing: 'This file isn’t there (any more).',
    'not-a-file': 'This is a folder, not a file.',
    'too-large': 'Too big to preview here.',
    binary: 'Not a text file.',
    unreadable: 'This file couldn’t be read.',
    timeout: 'This file couldn’t be read in time.',
};

function formatSize(bytes: number): string {
    return bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// The body scrolls both ways (not the code block), and the named line's
// highlight spans the widest line.
const CODE_STYLE = {
    margin: 0, borderRadius: 0, background: 'transparent', padding: '6px 0', fontSize: '12px', lineHeight: 1.6,
    overflow: 'visible', width: 'max-content', minWidth: '100%',
};
const NUMBER_STYLE = { minWidth: '3.2em', paddingRight: '1.1em', opacity: 0.45, userSelect: 'none' as const };

const Code = memo(function Code({ code, language, light, first, target }: { code: string; language: string; light: boolean; first: number; target?: number }) {
    return (
        <SyntaxHighlighter
            customStyle={CODE_STYLE}
            language={language}
            style={light ? oneLight : dracula}
            showLineNumbers
            startingLineNumber={first}
            lineNumberStyle={NUMBER_STYLE}
            wrapLines
            lineProps={(n: number) => (n === target ? { className: 'd-fv-hit', 'data-line': n } : { 'data-line': n })}
            PreTag="div"
        >
            {code}
        </SyntaxHighlighter>
    );
});

/** The File tab: a workspace file as it is now, at the line the chat named. */
export function DesktopFileView({ chatId, file, onClose }: { chatId: string; file: PreviewedFile; onClose: () => void }) {
    const navigate = useNavigate();
    const light = useIsLightTheme();
    const workspace = useSelector(selectCurrentWorkspace);
    const prefs = useSelector(selectDesktop)?.prefs;
    const how = prefs?.openFilesWith ?? 'system';
    const command = prefs?.openFilesCommand?.trim();
    const opener = useOpenerLabel();
    const messages = useSelector((state: State) => state.chat.chats[chatId]?.messages);
    const [result, setResult] = useState<FileContent | null>(null);
    const bodyRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        let live = true;
        setResult(null);
        void readWorkspaceFile(file.path, true).then((r) => { if (live) setResult(r); });
        return () => { live = false; };
    }, [file.path, file.seq]);

    const lines = useMemo(() => (result?.content ?? '').split('\n'), [result?.content]);
    // A very long file: the part around the line.
    const total = result?.content !== undefined ? lines.length : 0;
    const target = file.line && file.line <= total ? file.line : undefined;
    const first = total > LONG_FILE ? Math.max(1, (target ?? 1) - WINDOW) : 1;
    const last = total > LONG_FILE ? Math.min(total, first + WINDOW * 2) : total;
    const code = useMemo(() => lines.slice(first - 1, last).join('\n'), [lines, first, last]);

    // To the line once shown (and again on each new show of the same file).
    useEffect(() => {
        if (!target || !result?.content) return;
        const frame = requestAnimationFrame(() => {
            const hit = bodyRef.current?.querySelector<HTMLElement>('.d-fv-hit');
            hit?.scrollIntoView({ block: 'center' });
        });
        return () => cancelAnimationFrame(frame);
    }, [target, result?.content, file.seq]);

    const edited = useMemo(
        () => collectFileChanges(messages ?? []).some((g) => g.path === file.path || g.path === result?.path),
        [messages, file.path, result?.path],
    );
    const abs = result?.path ?? file.path;
    const { dir, name } = splitPath(relativeToWorkspace(abs, workspace?.path));
    const language = languageOf(abs);

    const pickOpen = async (el: HTMLElement) => {
        const id = await shellMenu(el, [
            { header: 'Open in' },
            { id: 'vscode', icon: 'external', label: 'VS Code', checked: how === 'vscode' },
            { id: 'cursor', icon: 'external', label: 'Cursor', checked: how === 'cursor' },
            { id: 'zed', icon: 'external', label: 'Zed', checked: how === 'zed' },
            { id: 'system', icon: 'external', label: 'The system’s default app', checked: how === 'system' },
            ...(command ? [{ id: 'custom', icon: 'external', label: 'My command', desc: command, checked: how === 'custom' }] : []),
            { sep: true },
            { id: 'reveal', icon: 'folder', label: 'Reveal in folder' },
            { id: 'copy', icon: 'copy', label: 'Copy path', desc: `${dir}${name}${target ? `:${target}` : ''}` },
            { sep: true },
            { id: 'settings', icon: 'settings', label: 'Choose the editor…', desc: 'Settings › General › Files' },
        ], { width: 300 });
        if (!id) return;
        if (id === 'reveal') revealInFolder(abs);
        else if (id === 'copy') void navigator.clipboard?.writeText(`${dir}${name}${target ? `:${target}` : ''}`);
        else if (id === 'settings') navigate(ROUTES.SETTINGS, { state: { tab: 'general' } });
        else webviewSend('editor/openFile', { path: abs, ...(target ? { line: target } : {}), with: id });
    };

    return (
        <div className="d-fv">
            <div className="d-fv-head">
                <span className="d-fv-path" title={abs}><span className="dir">{dir}</span>{name}</span>
                <span className="d-fv-open">
                    <button type="button" onClick={() => openInEditor(abs, target)} title={`Open in ${opener}${target ? ` at line ${target}` : ''}`}>
                        <DesktopIcon name="external" size={13} />Open
                    </button>
                    <button type="button" aria-label="Open with…" aria-haspopup="menu" onClick={(e) => void pickOpen(e.currentTarget.parentElement ?? e.currentTarget)}>
                        <DesktopIcon name="chevDown" size={12} />
                    </button>
                </span>
                <button type="button" className="d-icon-btn d-fv-close" aria-label="Close the file" title="Close the file" onClick={onClose}>
                    <DesktopIcon name="x" size={13} />
                </button>
            </div>
            {result?.content !== undefined && (
                <div className="d-fv-meta">
                    <span>{total} {total === 1 ? 'line' : 'lines'}</span>
                    <span>{languageLabel(language)}</span>
                    {target && <span>line {target}</span>}
                    {total > LONG_FILE && <span>showing lines {first}–{last}</span>}
                    {edited && <span className="edited">Edited in this chat</span>}
                </div>
            )}
            <div className="d-fv-body" ref={bodyRef}>
                {!result && <div className="d-fv-note"><span className="d-spinner" /> Reading…</div>}
                {result?.error && (
                    <div className="d-fv-note">
                        <DesktopIcon name="fileDiff" size={16} />
                        <span>{ERRORS[result.error] ?? ERRORS.unreadable}{result.error === 'too-large' && result.size ? ` (${formatSize(result.size)})` : ''}</span>
                        {result.error !== 'outside' && result.error !== 'missing' && (
                            <button type="button" className="d-btn sm" onClick={() => openInEditor(abs, target)}>Open in {opener}</button>
                        )}
                    </div>
                )}
                {result?.content !== undefined && <Code code={code} language={language} light={light} first={first} target={target} />}
            </div>
        </div>
    );
}
