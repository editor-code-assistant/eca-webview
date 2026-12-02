import { ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSelector } from 'react-redux';
import { FileRef, openInEditor, parseFileRef, readWorkspaceFile, useWorkspaceFile } from '../../../desktop/files';
import { keyLabel } from '../../../desktop/link';
import { selectCurrentWorkspace, selectDesktop } from '../../../redux/slices/desktop';
import { relativeToWorkspace, splitPath } from './workbench';
import { useWorkbench } from './workbenchContext';
import './FileLink.scss';

const OPENER_LABELS: Record<string, string> = {
    vscode: 'VS Code', cursor: 'Cursor', zed: 'Zed', custom: 'your editor', system: 'the default app',
};

/** What Ctrl/⌘+click opens a file with ("VS Code", "the default app"). */
export function useOpenerLabel(): string {
    const how = useSelector(selectDesktop)?.prefs?.openFilesWith ?? 'system';
    return OPENER_LABELS[how] ?? OPENER_LABELS.system;
}

interface CardProps {
    anchor: HTMLElement;
    abs: string;
    line?: number;
}

/** Path, a peek at the line and what clicking does, over a file link. */
function FileHoverCard({ anchor, abs, line }: CardProps) {
    const workspace = useSelector(selectCurrentWorkspace);
    const platform = useSelector(selectDesktop)?.platform;
    const opener = useOpenerLabel();
    const [peek, setPeek] = useState<string[] | null>(null);
    useEffect(() => {
        let live = true;
        void readWorkspaceFile(abs).then((r) => {
            if (!live || r.content === undefined) return;
            const lines = r.content.split('\n');
            const at = Math.min(Math.max((line ?? 1) - 1, 0), Math.max(lines.length - 1, 0));
            const from = Math.max(0, at - 2);
            setPeek(lines.slice(from, from + 5).map((l, i) => `${String(from + i + 1).padStart(4)}${from + i === at && line ? '▸' : ' '} ${l}`));
        });
        return () => { live = false; };
    }, [abs, line]);
    const r = anchor.getBoundingClientRect();
    const below = r.top < 190;
    const style: React.CSSProperties = {
        left: Math.max(8, Math.min(r.left, window.innerWidth - 360)),
        ...(below ? { top: r.bottom + 8 } : { bottom: window.innerHeight - r.top + 8 }),
    };
    const { dir, name } = splitPath(relativeToWorkspace(abs, workspace?.path));
    return createPortal(
        <div className="d-file-card" role="tooltip" style={style}>
            <div className="fc-path"><span className="dir">{dir}</span>{name}{line ? `:${line}` : ''}</div>
            {peek && <pre className="fc-peek">{peek.join('\n')}</pre>}
            <div className="fc-keys">
                <span><kbd>Click</kbd> Preview in the side panel{line ? `, at line ${line}` : ''}</span>
                <span><kbd>{keyLabel('Mod', platform)}</kbd>+<kbd>Click</kbd> Open in {opener}</span>
            </div>
        </div>,
        document.body,
    );
}

interface LinkProps {
    abs: string;
    fileRef: FileRef;
    /** `code`: a path written as inline code; `a`: a markdown link. */
    as: 'a' | 'code';
    children: ReactNode;
}

/**
 * A path in an answer that is a file of the workspace: click previews it
 * in the side panel (at its line), Ctrl/⌘+click opens it.
 */
export function FileLink({ abs, fileRef, as, children }: LinkProps) {
    const workbench = useWorkbench();
    const ref = useRef<HTMLAnchorElement>(null);
    const [card, setCard] = useState(false);
    const timer = useRef<number | null>(null);
    const show = (delay: number) => {
        if (timer.current) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setCard(true), delay);
    };
    const hide = () => {
        if (timer.current) window.clearTimeout(timer.current);
        timer.current = null;
        setCard(false);
    };
    useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

    const go = (e: React.MouseEvent | React.KeyboardEvent) => {
        e.preventDefault();
        e.stopPropagation();
        hide();
        if (e.ctrlKey || e.metaKey || !workbench.available) openInEditor(abs, fileRef.line);
        else workbench.previewFile(abs, fileRef.line);
    };

    return (
        <>
            <a
                ref={ref}
                href="#"
                className={`d-flink ${as === 'code' ? 'inline-code d-flink-code' : ''}`}
                onClick={go}
                onKeyDown={(e) => { if (e.key === 'Enter') go(e); }}
                onMouseEnter={() => show(450)}
                onMouseLeave={hide}
                onFocus={() => show(700)}
                onBlur={hide}
            >
                {children}
            </a>
            {card && ref.current && <FileHoverCard anchor={ref.current} abs={abs} line={fileRef.line} />}
        </>
    );
}

/** Inline code that names a workspace file becomes a FileLink (once the host says it is one). */
export function InlineFileCode({ text, className, children }: { text: string; className: string; children: ReactNode }) {
    const workspace = useSelector(selectCurrentWorkspace);
    const fileRef = parseFileRef(text);
    const abs = useWorkspaceFile(fileRef?.path, workspace?.id);
    if (!fileRef || !abs) return <code className={className}>{children}</code>;
    return <FileLink abs={abs} fileRef={fileRef} as="code">{children}</FileLink>;
}

/** A markdown link to a local path: a FileLink when it names a workspace file, plain text otherwise. */
export function MarkdownFileLink({ href, children }: { href: string; children: ReactNode }) {
    const workspace = useSelector(selectCurrentWorkspace);
    const fileRef = parseFileRef(href);
    const abs = useWorkspaceFile(fileRef?.path, workspace?.id);
    if (!fileRef || !abs) return <span className="d-flink-dead" title={fileRef ? 'Not a file of this workspace' : undefined}>{children}</span>;
    return <FileLink abs={abs} fileRef={fileRef} as="a">{children}</FileLink>;
}
