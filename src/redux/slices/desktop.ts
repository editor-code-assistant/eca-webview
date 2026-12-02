import { createSlice, PayloadAction } from "@reduxjs/toolkit";
import type { DesktopChat, DesktopState, DesktopWorkspace } from "../../desktop/link";

export type SidePanelTab = 'changes' | 'tasks' | 'context' | 'aside' | 'file';

/** A workspace file shown in the side panel's File tab, at a line. */
export interface PreviewedFile {
    path: string;
    line?: number;
    /** Bumped on each show, so showing the same line again scrolls to it again. */
    seq: number;
}

/**
 * Session state of the chat's side panel (desktop host). Whether it is
 * open and how wide it is are app preferences (`sidePanel`,
 * `sidePanelWidth` in DesktopState.prefs); this is what doesn't outlive
 * the window: the tab, the "half the window" toggle, the file shown.
 */
interface SidePanelUi {
    tab: SidePanelTab;
    wide: boolean;
    /** File picked in the Changes tab; null = the most recently edited. */
    selectedPath: string | null;
    /** Changes of one turn only (its prompt's contentId, from Review); null = the whole chat. */
    changesTurn: string | null;
    /** The file of the File tab (a path clicked in the chat); null = no File tab. */
    file: PreviewedFile | null;
    /** The tab to go back to when the File tab closes. */
    tabBeforeFile: SidePanelTab;
}

/**
 * State mirrored from the eca-desktop shell (workspaces, chats, which
 * one is open). Only populated on the desktop host; `null` elsewhere.
 * See src/desktop/link.ts.
 */
interface DesktopSliceState {
    shell: DesktopState | null;
    panel: SidePanelUi;
    /** Each chat's side questions ("Ask aside"): chat id → the aside chat's id. */
    asides: Record<string, string>;
}

const initialState: DesktopSliceState = {
    shell: null,
    panel: { tab: 'changes', wide: false, selectedPath: null, changesTurn: null, file: null, tabBeforeFile: 'changes' },
    asides: {},
};

export const desktopSlice = createSlice({
    name: 'desktop',
    initialState,
    reducers: {
        setDesktopState: (state, action: PayloadAction<DesktopState>) => {
            state.shell = action.payload;
        },
        setSidePanelTab: (state, action: PayloadAction<SidePanelTab>) => {
            state.panel.tab = action.payload;
        },
        setSidePanelWide: (state, action: PayloadAction<boolean>) => {
            state.panel.wide = action.payload;
        },
        selectSidePanelFile: (state, action: PayloadAction<string | null>) => {
            state.panel.selectedPath = action.payload;
        },
        setChangesTurn: (state, action: PayloadAction<string | null>) => {
            state.panel.changesTurn = action.payload;
            state.panel.selectedPath = null;
        },
        /** A file of the chat in the side panel's File tab, at a line. */
        showFilePreview: (state, action: PayloadAction<{ path: string; line?: number }>) => {
            if (state.panel.tab !== 'file') state.panel.tabBeforeFile = state.panel.tab;
            state.panel.file = { path: action.payload.path, line: action.payload.line, seq: (state.panel.file?.seq ?? 0) + 1 };
            state.panel.tab = 'file';
        },
        closeFilePreview: (state) => {
            state.panel.file = null;
            if (state.panel.tab === 'file') state.panel.tab = state.panel.tabBeforeFile;
        },
        /** `null`: the chat's next side question starts a new aside chat. */
        setAsideChat: (state, action: PayloadAction<{ chatId: string; asideChatId: string | null }>) => {
            const { chatId, asideChatId } = action.payload;
            if (asideChatId) state.asides[chatId] = asideChatId;
            else delete state.asides[chatId];
        },
    },
});

export const {
    setDesktopState, setSidePanelTab, setSidePanelWide, selectSidePanelFile, setChangesTurn, setAsideChat,
    showFilePreview, closeFilePreview,
} = desktopSlice.actions;

type WithDesktop = { desktop: DesktopSliceState };

export const selectDesktop = (state: WithDesktop): DesktopState | null => state.desktop.shell;

export const selectSidePanelUi = (state: WithDesktop): SidePanelUi => state.desktop.panel;

/** The workspace the open chat belongs to (the active one). */
export const selectCurrentWorkspace = (state: WithDesktop): DesktopWorkspace | null => {
    const shell = state.desktop.shell;
    if (!shell) return null;
    return shell.workspaces.find((w) => w.id === shell.activeWorkspaceId) ?? shell.workspaces[0] ?? null;
};

export const selectDesktopChat = (state: WithDesktop, chatId: string | undefined): DesktopChat | null => {
    if (!chatId) return null;
    return state.desktop.shell?.chats.find((c) => c.id === chatId) ?? null;
};

/** Most recent chats of a workspace (no draft, no archived). */
export function recentChats(shell: DesktopState | null, workspaceId: string | undefined): DesktopChat[] {
    if (!shell || !workspaceId) return [];
    return shell.chats
        .filter((c) => c.workspaceId === workspaceId && !c.draft && !c.archived)
        .sort((a, b) => b.updatedAt - a.updatedAt);
}

export default desktopSlice.reducer;
