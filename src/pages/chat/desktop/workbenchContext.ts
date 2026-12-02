// React glue of the desktop workbench (the chat plus its side panel):
// its context, and small DOM helpers. Kept apart from the components so
// those modules export components only (Fast Refresh).

import { createContext, useContext, useLayoutEffect, useState } from 'react';
import type { SidePanelTab } from '../../../redux/slices/desktop';
import type { SidePanelKind } from './workbench';

/** What the chat's chrome can ask of the side panel (desktop host only). */
export interface WorkbenchApi {
    available: boolean;
    kind: SidePanelKind;
    toggle: () => void;
    openTab: (tab: SidePanelTab) => void;
    /** The file's changes, in the Changes tab. */
    showFile: (path: string) => void;
    /** The file itself (as it is now), in the File tab, at a line. */
    previewFile: (path: string, line?: number) => void;
}

const NOOP: WorkbenchApi = { available: false, kind: 'none', toggle: () => {}, openTab: () => {}, showFile: () => {}, previewFile: () => {} };

export const WorkbenchContext = createContext<WorkbenchApi>(NOOP);

/** The side panel's controls; a no-op outside the desktop workbench. */
export function useWorkbench(): WorkbenchApi {
    return useContext(WorkbenchContext);
}

/** Current inline size of an element, kept up to date (measured before paint). */
export function useElementWidth(ref: React.RefObject<HTMLElement | null>): number {
    const [width, setWidth] = useState(0);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const measure = () => setWidth(el.clientWidth);
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
    }, [ref]);
    return width;
}

/** A short ring around an element of the chat (where a jump landed). */
export function flashElement(el: HTMLElement): void {
    el.classList.remove('d-flash');
    void el.offsetWidth; // restart the animation
    el.classList.add('d-flash');
    window.setTimeout(() => el.classList.remove('d-flash'), 1600);
}

/** Scroll the chat to a tool call's card and flash it; false when it isn't rendered. */
export function showToolCallInChat(toolCallId: string): boolean {
    const card = document.querySelector<HTMLElement>(`.messages-container [data-tool-call-id="${CSS.escape(toolCallId)}"]`);
    if (!card) return false;
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    flashElement(card);
    return true;
}
