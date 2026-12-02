import { useEffect } from "react";
import { useSelector } from "react-redux";
import { Outlet, useNavigate } from "react-router-dom";
import { DesktopState, desktopAction, isDesktop, onShellEvent, requestDesktopState } from "../desktop/link";
import { setDesktopState } from "../redux/slices/desktop";
import { respondRequest as respondWebviewRequest, useKeyPressedListener, useWebviewListener, webviewSend } from "../hooks";
import { getLocalStorage, setLocalStorage } from "../localStorage";
import { AskQuestionData, ChatClearedParams, ChatContentReceivedParams, ChatContext, ChatHistoryMeta, ChatQueryCommandsResponse, ChatQueryContextResponse, ChatQueryFilesResponse, ChatTruncatedParams, EditorCapabilities, JobsUpdatedParams, ProviderStatus, ToolServerRemovedParams, ToolServerUpdatedParams, WorkspaceFolder } from "../protocol";
import { addContentReceived, applyConfigToChat, batchContentReceived, addContext, chatOpened, cleared, clearChat, newChat, resetChat, resetChats, selectChat, setCommands, setContexts, setFiles, setHistoryMeta, setPendingQuestion, } from "../redux/slices/chat";
import { setJobs } from "../redux/slices/jobs";
import { LogEntry, appendLogEntry, setLogEntries } from "../redux/slices/logs";
import { removeMcpServer, setMcpServers } from "../redux/slices/mcp";
import { updateProvider } from "../redux/slices/providers";
import { InitProgressTask, ServerStatus, setConfig, setEditorCapabilities, setTrust, setWorkspaceFolders, upsertProgress } from "../redux/slices/server";
import { State, useEcaDispatch } from "../redux/store";
import { applyTruncation, sendPromptToCurrentChat, stopPrompt } from "../redux/thunks/chat";
import { focusChanged } from "../redux/thunks/editor";
import { statusChanged } from "../redux/thunks/server";

interface NavigateTo {
    path: string,
    toggle?: boolean,
    // Arbitrary route state forwarded to the target component via
    // `react-router`'s `useLocation().state`. Used by the desktop menu's
    // "View Logs" item to preselect the Settings → Logs tab.
    state?: unknown,
}

const RootWrapper = () => {
    const navigate = useNavigate();
    const dispatch = useEcaDispatch();

    useWebviewListener(
        "navigateTo",
        async (data: NavigateTo) => {
            if (data.toggle && location.pathname === data.path) {
                navigate("/");
            } else {
                navigate(data.path, data.state ? { state: data.state } : undefined);
            }
        },
        [location, navigate],
    );

    // Desktop LogStore → Redux. `logs/snapshot` hydrates the slice on
    // demand (LogsTab requests it on mount); `logs/appended` streams
    // every new entry live. We listen at the root so entries also
    // accumulate in the store even when the user hasn't opened the
    // tab yet — the cap is enforced inside the reducer.
    useWebviewListener('logs/snapshot', (entries: LogEntry[]) => {
        dispatch(setLogEntries(entries));
    });

    useWebviewListener('logs/appended', (entry: LogEntry) => {
        dispatch(appendLogEntry(entry));
    });

    useWebviewListener('server/statusChanged', (status: ServerStatus) => {
        dispatch(statusChanged({ status: status }));
    });

    // ECA server init-progress notifications. Forwarded by the desktop
    // bridge for the active session only (see src/main/bridge.ts). The
    // webview just funnels the payload into the server slice; rendering
    // is driven by `selectInitProgressString`, consumed by Chat.tsx and
    // ChatPrompt.tsx.
    useWebviewListener('$/progress', (task: InitProgressTask) => {
        dispatch(upsertProgress(task));
    });

    useWebviewListener('server/setWorkspaceFolders', (workspaceFolders: WorkspaceFolder[]) => {
        dispatch(setWorkspaceFolders(workspaceFolders));
    });

    useWebviewListener('server/setTrust', (trust: boolean) => {
        dispatch(setTrust(trust));
    });

    useWebviewListener('chat/contentReceived', (contentReceived: ChatContentReceivedParams) => {
        dispatch(addContentReceived(contentReceived))

        let isMcpTool = false;
        let anyWriteTool = false;

        if (contentReceived.content.type === 'toolCalled') {
            isMcpTool = contentReceived.content.origin === 'mcp';
            anyWriteTool = contentReceived.content.name === "eca_edit_file"
                || contentReceived.content.name === "eca_write_file"
                || contentReceived.content.name === "eca_shell_command";
        }

        if (isMcpTool || anyWriteTool) {
            webviewSend('editor/refresh', {});
        }
    });

    useWebviewListener('chat/batchContentReceived', (events: ChatContentReceivedParams[]) => {
        dispatch(batchContentReceived(events));
    });

    useWebviewListener('chat/queryContext', (result: ChatQueryContextResponse) => {
        dispatch(setContexts(result));
    });

    useWebviewListener('chat/addContextToSystemPrompt', (context: ChatContext) => {
        dispatch(addContext({ context: context, prompt: 'system' }));
    });

    useWebviewListener('chat/queryCommands', (result: ChatQueryCommandsResponse) => {
        dispatch(setCommands(result));
    });

    useWebviewListener('chat/queryFiles', (result: ChatQueryFilesResponse) => {
        dispatch(setFiles(result));
    });

    useWebviewListener('chat/cleared', (result: ChatClearedParams) => {
        dispatch(cleared(result));
    });

    useWebviewListener('chat/deleted', (chatId: string) => {
        dispatch(resetChat(chatId));
    });

    useWebviewListener('chat/opened', (data: { chatId: string; title?: string; history?: ChatHistoryMeta }) => {
        dispatch(chatOpened(data));
    });

    useWebviewListener('chat/statusChanged', (data: { chatId: string; status: string }) => {
        if (data.status === 'idle') {
            dispatch(addContentReceived({
                chatId: data.chatId,
                role: 'system',
                content: { type: 'progress', state: 'finished' },
            }));
        } else if (data.status === 'running') {
            dispatch(addContentReceived({
                chatId: data.chatId,
                role: 'system',
                content: { type: 'progress', state: 'running', text: 'Running...' },
            }));
        }
    });

    useWebviewListener('chat/askQuestion', (data: AskQuestionData) => {
        dispatch(setPendingQuestion(data));
    });

    useWebviewListener('tool/serversUpdated', (mcps: ToolServerUpdatedParams) => {
        dispatch(setMcpServers(mcps));
    });

    useWebviewListener('tool/serverRemoved', (params: ToolServerRemovedParams) => {
        dispatch(removeMcpServer(params));
    });

    // Main-side dispatches the RPC result back as an 'mcp/addServer'/'mcp/removeServer'
    // message keyed by requestId. `respondWebviewRequest` resolves the thunk's promise
    // so callers can surface validation errors from the server.
    useWebviewListener('mcp/addServer', (data: any) => {
        respondWebviewRequest(data.requestId, data);
    });

    useWebviewListener('mcp/removeServer', (data: any) => {
        respondWebviewRequest(data.requestId, data);
    });

    // Requests the webview waits for (Retry, Rollback, Fork, Ask aside): the server's answer.
    useWebviewListener('chat/rollback', (data: any) => {
        if (data?.requestId) respondWebviewRequest(data.requestId, data);
    });
    useWebviewListener('chat/fork', (data: any) => {
        if (data?.requestId) respondWebviewRequest(data.requestId, data);
    });
    useWebviewListener('chat/inlinePrompt', (data: any) => {
        if (data?.requestId) respondWebviewRequest(data.requestId, data);
    });
    // Desktop "+ Add context › … from your computer": the picked paths.
    useWebviewListener('editor/pickPaths', (data: any) => {
        if (data?.requestId) respondWebviewRequest(data.requestId, data);
    });
    // Desktop: files the chat names (links, the side panel's File tab).
    useWebviewListener('editor/statPaths', (data: any) => {
        if (data?.requestId) respondWebviewRequest(data.requestId, data);
    });
    useWebviewListener('editor/readFile', (data: any) => {
        if (data?.requestId) respondWebviewRequest(data.requestId, data);
    });
    useWebviewListener('editor/openFileFailed', (data: { path?: unknown; reason?: unknown; message?: unknown }) => {
        if (!isDesktop()) return;
        const name = typeof data?.path === 'string' ? data.path : 'That file';
        if (data?.reason === 'outside') {
            desktopAction('toast', { kind: 'danger', icon: 'alertCircle', title: 'Not opened: outside the workspace', text: `${name} isn’t in this chat’s workspace, so ECA doesn’t open it.`, timeout: 6000 });
        } else {
            desktopAction('toast', { kind: 'danger', icon: 'alertCircle', title: 'Couldn’t open the file', text: typeof data?.message === 'string' ? data.message : name, timeout: 7000 });
        }
    });

    useWebviewListener('config/updated', (config: { [key: string]: any }) => {
        // Always update the global last-known mirrors (models list,
        // selectModel, selectAgent, …) so newly-created chats inherit
        // the most recently selected session defaults — including when
        // the payload is scoped to a single chat. The server slice's
        // setConfig knows to skip the global trust mirror in that case.
        dispatch(setConfig(config));

        // Per-chat scoping: when the server tags the payload with a
        // top-level `chatId`, apply the per-chat fields ONLY to that
        // chat. Unscoped payloads (legacy / initial post-`initialize`
        // push / host cache replays) only update the global mirrors via
        // `setConfig` above — chats without an explicit per-chat pick
        // inherit them through the `?? global` fallback, and chats WITH
        // an explicit pick keep it. Fanning the values out onto every
        // chat here used to convert stale session defaults into
        // explicit per-chat picks, silently resetting the user's model
        // selection (issue #19).
        if (config.chatId) {
            dispatch(applyConfigToChat({ chatId: config.chatId, chat: config.chat }));
        }
    });

    // What the host can do, e.g. record for dictation (see EditorCapabilities).
    useWebviewListener('editor/capabilities', (capabilities: EditorCapabilities) => {
        dispatch(setEditorCapabilities(capabilities));
    });

    // Dictation: the transcript, and the recordings of hosts that record.
    useWebviewListener('audio/transcribe', (data: any) => {
        respondWebviewRequest(data.requestId, data);
    });

    useWebviewListener('editor/startAudioRecording', (data: any) => {
        respondWebviewRequest(data.requestId, data);
    });

    useWebviewListener('editor/stopAudioRecording', (data: any) => {
        respondWebviewRequest(data.requestId, data);
    });

    useWebviewListener('providers/updated', (provider: ProviderStatus) => {
        dispatch(updateProvider(provider));
    });

    useWebviewListener('jobs/updated', (data: JobsUpdatedParams) => {
        dispatch(setJobs(data.jobs));
    });

    useWebviewListener('jobs/list', (data: any) => {
        respondWebviewRequest(data.requestId, data);
    });

    // Resume-picker round trips. The host forwards the JSON-RPC result
    // back as a message keyed by `requestId`; we just close the pending
    // promise. The thunks in `redux/thunks/chat.ts` handle the result
    // shape (chats list / found+chatId, or { error }).
    useWebviewListener('chat/list', (data: any) => {
        respondWebviewRequest(data.requestId, data);
    });

    useWebviewListener('chat/open', (data: any) => {
        respondWebviewRequest(data.requestId, data);
    });

    // Long chats (hosts with `incrementalUpdates`): where the loaded
    // messages sit in the history, its older pages, rollbacks in place.
    useWebviewListener('chat/historyMeta', (data: { chatId: string; meta: ChatHistoryMeta }) => {
        if (data?.chatId && data.meta) dispatch(setHistoryMeta(data));
    });

    useWebviewListener('chat/history', (data: any) => {
        if (data?.requestId) respondWebviewRequest(data.requestId, data);
    });

    useWebviewListener('chat/truncated', (params: ChatTruncatedParams) => {
        if (params?.chatId) dispatch(applyTruncation(params));
    });

    useWebviewListener('jobs/readOutput', (data: any) => {
        respondWebviewRequest(data.requestId, data);
    });

    useWebviewListener('jobs/kill', (data: any) => {
        respondWebviewRequest(data.requestId, data);
    });

    useWebviewListener('editor/focusChanged', (focus: any) => {
        dispatch(focusChanged(focus))
    });

    useWebviewListener('editor/readInput', (data: { requestId: string, value: string | null }) => {
        respondWebviewRequest(data.requestId, data.value);
    });

    useWebviewListener('editor/readGlobalConfig', (data: any) => {
        respondWebviewRequest(data.requestId, data);
    });

    useWebviewListener('editor/writeGlobalConfig', (data: any) => {
        respondWebviewRequest(data.requestId, data);
    });

    useWebviewListener('providers/list', (data: any) => {
        respondWebviewRequest(data.requestId, data);
    });

    useWebviewListener('providers/login', (data: any) => {
        respondWebviewRequest(data.requestId, data);
    });

    useWebviewListener('providers/loginInput', (data: any) => {
        respondWebviewRequest(data.requestId, data);
    });

    useWebviewListener('providers/logout', (data: any) => {
        respondWebviewRequest(data.requestId, data);
    });

    // The pasted image's temp file — or why there's none (too big…).
    useWebviewListener('editor/saveClipboardImage', (data: { requestId: string, path?: string, error?: string, size?: number, max?: number }) => {
        if (data?.requestId) respondWebviewRequest(data.requestId, data);
    });

    useWebviewListener('chat/createNewChat', () => {
        dispatch(newChat());
    });

    useWebviewListener('chat/selectChat', (chatId: string) => {
        dispatch(selectChat(chatId));
    });

    useWebviewListener('chat/sendPromptToCurrentChat', (data: { prompt: string }) => {
        dispatch(sendPromptToCurrentChat({ prompt: data.prompt }));
    });

    // ── Desktop keyboard shortcuts routed through the webview ──
    //
    // The host reads `selectedChat` at dispatch time so we can safely pin it
    // in the listener deps — the listener closure will re-register whenever
    // the selection changes, ensuring the right chat is targeted. Empty
    // placeholder chats (the new replacement for the old `'EMPTY'`
    // sentinel — see the `isEmpty` flag on `Chat`) are ignored for
    // destructive ops.
    const selectedChat = useSelector((state: State) => state.chat.selectedChat);
    const selectedChatIsEmpty = useSelector(
        (state: State) => !!state.chat.chats[state.chat.selectedChat]?.isEmpty,
    );
    const selectedChatActionable = !!selectedChat && !selectedChatIsEmpty;

    useWebviewListener('chat/closeCurrent', async () => {
        if (selectedChatActionable) {
            // Close is local-only: the chat stays on the server (resumable
            // via the resume picker) until retention cleanup or an explicit
            // /delete-chat removes it.
            dispatch(resetChat(selectedChat));
        }
    }, [selectedChat, selectedChatActionable]);

    useWebviewListener('chat/renameCurrent', async () => {
        if (selectedChatActionable) {
            // ChatHeader listens for this DOM event and enters rename mode
            // on the currently-selected tab. Using a DOM event avoids
            // threading rename state through Redux for a transient UI mode.
            document.dispatchEvent(new CustomEvent('eca:requestRenameCurrent'));
        }
    }, [selectedChat, selectedChatActionable]);

    useWebviewListener('chat/clearCurrent', async () => {
        if (selectedChatActionable) {
            dispatch(clearChat({ chatId: selectedChat }));
            webviewSend('chat/clearChat', { chatId: selectedChat });
        }
    }, [selectedChat, selectedChatActionable]);

    useWebviewListener('chat/exportCurrent', async (data?: { chatId?: string }) => {
        // A host may name the chat it means (the desktop sidebar exports a
        // chat it just opened): then only that one, never another chat
        // still on screen.
        if (selectedChatActionable && (!data?.chatId || data.chatId === selectedChat)) {
            // ChatSubHeader owns the markdown serialization; surface the
            // request as a DOM event so the component runs its existing
            // `exportChat()` flow without duplicating logic here.
            document.dispatchEvent(new CustomEvent('eca:requestExportCurrent'));
        }
    }, [selectedChat, selectedChatActionable]);

    useWebviewListener('chat/stopCurrent', async () => {
        if (selectedChatActionable) {
            dispatch(stopPrompt({ chatId: selectedChat }));
        }
    }, [selectedChat, selectedChatActionable]);

    // Desktop host: mirror the shell's workspaces / chats state (see
    // src/desktop/link.ts). Requested once on mount — the shell may have
    // broadcast it before this component existed.
    useEffect(() => {
        if (!isDesktop()) return;
        const off = onShellEvent<DesktopState>('eca-desktop:state', (state) => {
            if (state) dispatch(setDesktopState(state));
        });
        requestDesktopState();
        return off;
    }, []);

    useEffect(() => {
        // Reset stale chat state before requesting fresh state from the bridge.
        // The Redux store is a module-level singleton that persists across
        // WebviewApp unmount/remount cycles (e.g. disconnect → reconnect).
        // Without this reset, restoreChats() would replay messages on top of
        // stale state, causing duplicates.
        dispatch(resetChats());
        webviewSend('webview/ready', {});
    }, []);

    // Initialize base UI font size from local storage on mount (em units)
    useEffect(() => {
        const saved = getLocalStorage("fontScale");
        const base = typeof saved === "number" ? saved : 1;
        document.documentElement.style.setProperty("--eca-font-size", `${base}em`);
    }, []);

    const getCurrent = () => {
        const v = getComputedStyle(document.documentElement).getPropertyValue("--eca-font-size").trim();
        const n = parseFloat(v || "1");
        return Number.isFinite(n) && n > 0 ? n : 1;
    };

    const setScale = (em: number) => {
        const clamped = Math.max(0.8, Math.min(1.6, em));
        const rounded = Math.round(clamped * 100) / 100; // avoid float drift
        document.documentElement.style.setProperty("--eca-font-size", `${rounded}em`);
        setLocalStorage("fontScale", rounded);
    };

    // Host-driven font size changes — editors can expose their own
    // commands/keybindings (e.g. VS Code's `eca.chat.increaseFontSize`)
    // and route them here instead of relying on the in-webview
    // shortcuts below, which only work while the webview has focus.
    useWebviewListener('editor/changeFontSize', (data: { action: 'increase' | 'decrease' | 'reset' }) => {
        switch (data.action) {
            case 'increase': setScale(getCurrent() + 0.1); break;
            case 'decrease': setScale(getCurrent() - 0.1); break;
            case 'reset': setScale(1); break;
        }
    });

    // Global shortcut: Alt+Shift+(+/-) to zoom font size by 0.1em, Alt+Shift+0 to reset
    useKeyPressedListener((e) => {
        const isMac = navigator.platform.toLowerCase().includes('mac');
        const isJBCombo = (isMac && e.metaKey && !e.ctrlKey && !e.altKey) || (!isMac && e.ctrlKey && !e.metaKey && !e.altKey);
        const isAltShiftCombo = e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey;

        if (isJBCombo || isAltShiftCombo) {
            const isIncreaseKey = e.key === '+' || e.key === '=' || e.code === 'NumpadAdd';
            const isDecreaseKey = e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract';
            const isResetKey = e.key === '0' || e.code === 'Numpad0';

            if (isIncreaseKey) {
                e.preventDefault();
                setScale(getCurrent() + 0.1);
            } else if (isDecreaseKey) {
                e.preventDefault();
                setScale(getCurrent() - 0.1);
            } else if (isResetKey) {
                e.preventDefault();
                setScale(1);
            }
        }
    });

    return (
        <Outlet />
    );
}

export default RootWrapper;
