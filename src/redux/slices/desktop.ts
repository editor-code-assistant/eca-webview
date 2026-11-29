import { createSlice, PayloadAction } from "@reduxjs/toolkit";
import type { DesktopChat, DesktopState, DesktopWorkspace } from "../../desktop/link";

export type SidePanelTab = 'changes' | 'tasks' | 'context';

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
}

/**
 * State mirrored from the eca-desktop shell (workspaces, chats, which
 * one is open). Only populated on the desktop host; `null` elsewhere.
 * See src/desktop/link.ts.
 */
interface DesktopSliceState {
    shell: DesktopState | null;
    panel: SidePanelUi;
}

const initialState: DesktopSliceState = {
    shell: null,
    panel: { tab: 'changes', wide: false, selectedPath: null },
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
    },
});

export const { setDesktopState, setSidePanelTab, setSidePanelWide, selectSidePanelFile } = desktopSlice.actions;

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
