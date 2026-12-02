import { ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { useWebviewListener } from '../../../hooks';
import { desktopAction } from '../../../desktop/link';
import { selectDesktop, selectSidePanelFile, selectSidePanelUi, setSidePanelTab, setSidePanelWide, showFilePreview, SidePanelTab } from '../../../redux/slices/desktop';
import { useEcaDispatch } from '../../../redux/store';
import { DesktopSidePanel } from './DesktopSidePanel';
import { SidePanelMode, sidePanelLayout, sidePanelMaxWidth, SIDE_PANEL_MIN_WIDTH } from './workbench';
import { WorkbenchApi, WorkbenchContext } from './workbenchContext';
import './DesktopWorkbench.scss';

function setPanelPrefs(patch: { sidePanel?: SidePanelMode; sidePanelWidth?: number }): void {
    desktopAction('setPreferences', { patch });
}

interface Props {
    chatId: string;
    /** The chat has content to show (not a new / empty chat). */
    hasContent: boolean;
    children: ReactNode;
}

/**
 * The chat plus its side panel (Changes / Tasks / Context). Whether the
 * panel shows is the `sidePanel` preference (auto: on wide areas), see
 * `sidePanelLayout`; toggling it (top-bar button, View › Toggle Side
 * Panel) pins it open or closed.
 */
export function DesktopWorkbench({ chatId, hasContent, children }: Props) {
    const dispatch = useEcaDispatch();
    const prefs = useSelector(selectDesktop)?.prefs;
    const ui = useSelector(selectSidePanelUi);
    const ref = useRef<HTMLDivElement>(null);
    const [area, setArea] = useState(0);

    // Measured before paint (no first frame without the panel); the window
    // resize listener backs the observer up.
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const measure = () => setArea(el.clientWidth);
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        window.addEventListener('resize', measure);
        return () => {
            ro.disconnect();
            window.removeEventListener('resize', measure);
        };
    }, []);

    // Toggles apply at once; the preference round-trip (main persists it,
    // the shell sends it back) then confirms them.
    const savedMode: SidePanelMode = prefs?.sidePanel ?? 'auto';
    const [pendingMode, setPendingMode] = useState<SidePanelMode | null>(null);
    useEffect(() => setPendingMode(null), [savedMode]);
    const mode = pendingMode ?? savedMode;

    // A drag shows its width live and keeps it until the saved one catches up.
    const savedWidth = prefs?.sidePanelWidth;
    const [dragWidth, setDragWidth] = useState<number | null>(null);
    useEffect(() => setDragWidth(null), [savedWidth]);

    const layout = hasContent
        ? sidePanelLayout(mode, area, dragWidth ?? savedWidth, ui.wide)
        : { kind: 'none' as const, width: 0 };

    const setMode = useCallback((next: SidePanelMode) => {
        setPendingMode(next);
        setPanelPrefs({ sidePanel: next });
    }, []);

    const toggle = useCallback(() => {
        setMode(layout.kind !== 'none' ? 'closed' : 'open');
    }, [layout.kind, setMode]);

    const openTab = useCallback((tab: SidePanelTab) => {
        dispatch(setSidePanelTab(tab));
        if (layout.kind === 'none') setMode('open');
    }, [dispatch, layout.kind, setMode]);

    const showFile = useCallback((path: string) => {
        dispatch(selectSidePanelFile(path));
        openTab('changes');
    }, [dispatch, openTab]);

    const previewFile = useCallback((path: string, line?: number) => {
        dispatch(showFilePreview({ path, line }));
        if (layout.kind === 'none') setMode('open');
    }, [dispatch, layout.kind, setMode]);

    // View › Toggle Side Panel (Ctrl/Cmd+Alt+B) and the shell's palette.
    useWebviewListener('desktop/toggleSidePanel', () => {
        if (hasContent) toggle();
    }, [toggle, hasContent]);

    // A panel covering the chat closes with Esc (unless something else used it).
    useEffect(() => {
        if (layout.kind !== 'overlay') return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            e.preventDefault();
            setMode('closed');
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [layout.kind, setMode]);

    const startResize = (e: React.PointerEvent<HTMLElement>) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const handle = e.currentTarget;
        handle.setPointerCapture(e.pointerId);
        // A dragged width replaces "half the window".
        if (ui.wide) dispatch(setSidePanelWide(false));
        const startX = e.clientX;
        const startWidth = layout.width;
        const max = sidePanelMaxWidth(area);
        let last = startWidth;
        const onMove = (ev: PointerEvent) => {
            last = Math.round(Math.min(max, Math.max(SIDE_PANEL_MIN_WIDTH, startWidth + (startX - ev.clientX))));
            setDragWidth(last);
        };
        const onUp = () => {
            handle.removeEventListener('pointermove', onMove);
            handle.removeEventListener('pointerup', onUp);
            handle.removeEventListener('pointercancel', onUp);
            if (last !== startWidth) setPanelPrefs({ sidePanelWidth: last });
            else setDragWidth(null);
        };
        handle.addEventListener('pointermove', onMove);
        handle.addEventListener('pointerup', onUp);
        handle.addEventListener('pointercancel', onUp);
    };

    const api = useMemo<WorkbenchApi>(
        () => ({ available: hasContent, kind: layout.kind, toggle, openTab, showFile, previewFile }),
        [hasContent, layout.kind, toggle, openTab, showFile, previewFile],
    );

    return (
        <WorkbenchContext.Provider value={api}>
            <div ref={ref} className={`d-workbench panel-${layout.kind}`}>
                {children}
                {layout.kind !== 'none' && (
                    <DesktopSidePanel
                        chatId={chatId}
                        kind={layout.kind}
                        width={layout.width}
                        onClose={() => setMode('closed')}
                        onResizeStart={startResize}
                        onResetWidth={() => {
                            setDragWidth(null);
                            setPanelPrefs({ sidePanelWidth: undefined });
                        }}
                    />
                )}
            </div>
        </WorkbenchContext.Provider>
    );
}
