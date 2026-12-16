import { createSlice } from "@reduxjs/toolkit";
import { ChatAgent, ChatCommand, ChatContent, ChatContentReceivedParams, ChatContentRole, ChatContext, ChatFile, ChatHistoryMeta, ChatSummary, ContextBreakdown, PendingQuestion, ProviderQuota, SubagentDetails, TaskDetails, ToolCallDetails, ToolCallOrigin, ToolCallOutput, ToolCallProgress } from "../../protocol";
import { isDesktop } from "../../desktop/link";
import { newChatId } from "../../util";

/**
 * Every message of a chat gets a `uid` when it first shows up: a stable
 * identity for the list (React keys, the outline), which indexes aren't
 * once older messages are paged in above the loaded ones.
 */
interface ChatMessageText {
    uid?: number,
    type: 'text',
    role: string,
    value: string,
    contentId?: string,
    timestamp?: number,
    /** A system text that is the error which ended a turn (shown as an error card). */
    error?: { type?: string },
}

interface ChatMessageToolCall {
    uid?: number,
    type: 'toolCall',
    status: 'preparing' | 'run' | 'running' | 'succeeded' | 'failed' | 'rejected',
    role: ChatContentRole,
    id: string,
    name: string,
    argumentsText?: string,
    outputs?: ToolCallOutput[],
    origin: ToolCallOrigin,
    manualApproval: boolean,
    totalTimeMs?: number,
    details?: ToolCallDetails,
    summary?: string,
    /** Latest progress the tool reported while running, e.g. MCP progress notifications. */
    progress?: ToolCallProgress,
    subagentMessages?: ChatMessage[],
    subagentChatId?: string,
}

interface ChatMessageReason {
    uid?: number,
    type: 'reason',
    role: ChatContentRole,
    id: string,
    status: 'thinking' | 'done',
    totalTimeMs?: number,
    content?: string,
}

interface ChatMessageHook {
    uid?: number,
    type: 'hook',
    role: ChatContentRole,
    id: string,
    status: 'started' | 'finished',
    name: string,
    statusCode?: number,
    output?: string,
    error?: string,
}

interface ChatMessageFlag {
    uid?: number,
    type: 'flag',
    text: string,
    contentId: string,
}

/**
 * An image of the chat, e.g. the one `view_image` read, shown right after
 * its tool call, see `ChatImageContent`.
 */
interface ChatMessageImage {
    uid?: number,
    type: 'image',
    role: ChatContentRole,
    mediaType: string,
    base64: string,
}

/** What a turn used, shown under its answer, see `ChatTurnUsageContent`. */
interface ChatMessageTurnUsage {
    uid?: number,
    type: 'turnUsage',
    model?: string,
    totalTimeMs?: number,
    outputTokens: number,
    outputTps?: number,
    inputTokens: number,
    cost?: string,
}

/** Web pages the answer used (`url` content, e.g. from a provider's web search). */
interface ChatMessageSources {
    uid?: number,
    type: 'sources',
    role: string,
    sources: { title: string, url: string }[],
}

export type ChatMessage = ChatMessageText | ChatMessageReason | ChatMessageToolCall | ChatMessageHook | ChatMessageFlag | ChatMessageImage | ChatMessageTurnUsage | ChatMessageSources;

interface CursorPreContext {
    type: 'cursor';
}

export type ChatPreContext = (ChatContext | CursorPreContext);

/**
 * A prompt waiting for the current turn to end, as it was when queued:
 * it's sent with the contexts, agent, model and variant of that moment
 * (unset: the chat's when it goes).
 */
export interface QueuedPrompt {
    id: string,
    text: string,
    contexts?: ChatPreContext[],
    agent?: string,
    model?: string,
    variant?: string | null,
    /** A steer ECA hadn't read when its turn ended. */
    wasSteer?: boolean,
}

let queuedPromptSeq = 0;

/** A queue item for `enqueuePendingPrompt`. */
export function queuedPrompt(text: string, snapshot: Omit<QueuedPrompt, 'id' | 'text'> = {}): QueuedPrompt {
    return { id: `queued-${++queuedPromptSeq}`, text, ...snapshot };
}

export interface Chat {
    id: string,
    title?: string,
    localId: number,
    lastRequestId: number,
    progress?: string,
    messages: ChatMessage[],
    addedContexts: ChatPreContext[],
    usage?: ChatUsage,
    /**
     * `true` once the line under the answer of the last turn, which
     * ended, tells its time or speed (`turnUsage`): the subheader then
     * leaves out the speed of its last response until the next turn
     * starts, see `processContentEvent`.
     */
    turnUsageShown?: boolean,
    /** Prompts sent one by one as turns end (Ctrl/⌘+Enter while ECA works). */
    pendingPrompts: QueuedPrompt[],
    /**
     * Desktop: the queue waits for the user (its tray's Send next) — the
     * turn before it was stopped or failed, so carrying on by itself
     * would surprise.
     */
    queuePaused?: boolean,
    queuePausedReason?: 'stopped' | 'failed',
    /** The user stopped the running turn: its end pauses the queue. */
    stopRequested?: boolean,
    /** The agent the last prompt was sent with (turns don't tell). */
    turnAgent?: string,
    /**
     * Desktop: the last turn, sent with the `plan` agent, ended well (not
     * stopped or failed, no queued prompt after it) — the chat offers to
     * hand the plan to the `code` agent. Cleared by the next prompt or
     * once the offer is answered.
     */
    planReady?: boolean,
    steerMessage?: string,
    /**
     * One-shot text to load into the prompt input. Set by the
     * `rollbackChat` thunk with the rolled-back message text (the
     * server drops that message from the chat) so the user can tweak
     * and resend it. Consumed and cleared by ChatPrompt.
     */
    prefillPrompt?: string,
    /**
     * The prompt input's current (unsent) text. Lives in redux — not
     * component state — so drafts survive ChatPrompt unmounts, e.g.
     * navigating to Settings/MCPs and back. Written on every input
     * change by ChatPrompt (`setPromptDraft`) and cleared on send.
     */
    promptDraft?: string,
    taskState?: TaskDetails | null,
    taskLoading?: boolean,
    pendingQuestion?: PendingQuestion,
    /**
     * `true` for a freshly minted chat that hasn't seen any user or
     * assistant text yet — i.e. the placeholder slot that used to be
     * keyed by the literal `'EMPTY'`. Cleared on the first text content
     * event. Used by the chat-tab list to render the "Empty chat" pill
     * and hide the "+ new chat" button while one already exists.
     */
    isEmpty?: boolean,
    /**
     * Per-chat selection state. Populated optimistically by the UI the
     * moment the user picks a model/agent/variant (`setChatSelection`)
     * and confirmed/updated by `config/updated` payloads that carry a
     * top-level `chatId` (`applyConfigToChat`). The server-side fields
     * are `selectModel` / `selectAgent` / `selectVariant` /
     * `selectTrust`; we mirror them here under more idiomatic webview
     * names. When unset the UI falls back to the global session
     * defaults on `state.server.config.chat` — unscoped `config/updated`
     * payloads only ever update those global mirrors, so an explicit
     * per-chat pick is never clobbered by session-wide config replays
     * (see issue #19).
     */
    selectedModel?: string,
    selectedAgent?: ChatAgent,
    selectedVariant?: string | null,
    trust?: boolean,
    /**
     * Set by `beginResume` (resume-picker click) and cleared by the
     * first content event for the chat. While `true` the welcome view
     * is suppressed in favour of a small "Resuming…" indicator so the
     * user doesn't briefly see a fresh-looking empty chat between the
     * tab switch and the server's replayed content arriving.
     */
    resuming?: boolean,
    /**
     * Set once the host announced the chat (`chat/opened`, live or
     * replayed): its content, if any, follows. Lets the desktop host
     * tell a sidebar chat still being opened from one that is empty.
     */
    opened?: boolean,
    /**
     * Set by the `rollbackChat` / `addFlag` thunks right before the
     * request is sent: the server answers those with a `chat/cleared`
     * followed by a full replay of the kept messages. While `true` the
     * UI suppresses the welcome view, hero prompt mode and message
     * enter animations so the replay doesn't flicker the whole chat.
     * Cleared by a timeout in the same thunks (`endReplay`).
     */
    replaying?: boolean,
    /**
     * A long chat opened with its newest messages only (hosts with
     * `incrementalUpdates`): older ones are paged in as the reader
     * scrolls up. Unset: the chat is all here.
     */
    history?: ChatHistory,
}

/** See `Chat.history`. */
export interface ChatHistory {
    /** Pages older messages (`chat/history` `before`); null at the start of the chat. */
    beforeCursor: string | null,
    /** Messages in the whole chat, as last told. */
    total?: number,
    /** Messages loaded so far, as the server counts them. */
    loaded?: number,
    loading?: boolean,
    /** Loading the rest of the chat at once (find's "Search all"). */
    loadingAll?: boolean,
    /** The last page didn't come (the reader can try again). */
    failed?: boolean,
    /**
     * Messages with a uid up to this one came in from older pages:
     * they don't animate in.
     */
    pagedUpTo?: number,
    /** Rolled back since it was opened: `loaded` no longer adds up (counts aren't shown). */
    approximate?: boolean,
}

interface ChatUsage {
    sessionTokens: number,
    messageOutputTps?: number,
    lastMessageCost?: string,
    sessionCost?: string,
    limit?: {
        context: number;
        output: number;
    }
    contextBreakdown?: ContextBreakdown,
    quota?: ProviderQuota,
}

const defaultContexts = [{ type: 'cursor' }];

/**
 * Build a fresh empty chat record. The chat id is a client-minted UUID
 * (see `newChatId` in src/util.ts) so it can be sent on the very first
 * `chat/prompt` — the server will auto-create the matching record and
 * echo back a `chat/opened` notification.
 *
 * `localId` is taken from and increments the slice's `chatLocalId`
 * counter so each empty slot gets a stable "Chat N" fallback title
 * (matches the previous behaviour driven by `chatTitle()`).
 */
function makeEmptyChat(localId: number): Chat {
    return {
        id: newChatId(),
        isEmpty: true,
        lastRequestId: 0,
        messages: [],
        addedContexts: defaultContexts as ChatPreContext[],
        localId,
        pendingPrompts: [],
    };
}

// Initial empty-chat slot built once at module load so the
// `initialState` literal below stays a plain value (Redux Toolkit
// requires this; you can't compute initial state inside the slice
// definition without losing some type inference).
const _initialChat = makeEmptyChat(1);
const initialChats: { [key: string]: Chat } = {
    [_initialChat.id]: _initialChat,
};

export interface CursorFocus {
    path: string,
    position: {
        start: { line: number, character: number },
        end: { line: number, character: number }
    }
}

interface SubagentMapping {
    parentChatId: string;
    toolCallId: string;
}

interface ChatState {
    chats: { [key: string]: Chat },
    chatLocalId: number,
    /** The last message uid given (see `ChatMessage.uid`). */
    messageSeq: number,
    selectedChat: string,
    contexts?: ChatContext[],
    commands?: ChatCommand[],
    files?: ChatFile[],
    cursorFocus?: CursorFocus,
    subagentChatIdToToolCallId: { [subagentChatId: string]: SubagentMapping },
    promptHistory: string[],
    /**
     * Cached result of the most recent `chat/list` RPC. Used by the
     * resume picker so re-opening the modal doesn't re-fetch. Refreshed
     * on demand by the `listChats` thunk. `undefined` distinguishes
     * "never loaded" (hide the resume hint until we know) from "loaded
     * but empty" (hide the resume hint permanently).
     */
    resumableChats?: ChatSummary[],
    /**
     * Whether the host lists chats (`chat/list`), known once the
     * `listChats` thunk ran: eca-web's remote API doesn't, so there
     * `/resume` stays the server's command (see resume.ts).
     */
    chatListSupported?: boolean,
}

const getCurrentChat = (state: ChatState): Chat => {
    return state.chats[state.selectedChat];
};

/**
 * Check if a content event is a task tool call (server="eca", name="task").
 */
function isTaskToolCall(content: ChatContent): boolean {
    if (content.type === 'toolCallPrepare' || content.type === 'toolCallRun'
        || content.type === 'toolCallRunning' || content.type === 'toolCalled'
        || content.type === 'toolCallRejected') {
        return content.server === 'eca' && content.name === 'task';
    }
    return false;
}

/**
 * The index of the message `id` names: a prompt or flag (`contentId`),
 * or a tool call, reasoning or hook (`id`). -1 when not loaded.
 */
export function lastIndexOfMessage(messages: ChatMessage[], id: string): number {
    for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i];
        if ((m.type === 'text' || m.type === 'flag') && m.contentId === id) return i;
        if ((m.type === 'toolCall' || m.type === 'reason' || m.type === 'hook') && m.id === id) return i;
    }
    return -1;
}

/**
 * Give the messages that just came in (at the end, or a flag put in
 * place) their uid, see `ChatMessage.uid`.
 */
function stampMessages(state: ChatState, messages: ChatMessage[], content: ChatContent): void {
    let i = messages.length;
    while (i > 0 && messages[i - 1].uid === undefined) i--;
    for (; i < messages.length; i++) messages[i].uid = ++state.messageSeq;
    if (content.type === 'flag' && content.afterContentId) {
        const flag = messages.find((m) => m.type === 'flag' && m.contentId === content.contentId);
        if (flag && flag.uid === undefined) flag.uid = ++state.messageSeq;
    }
}

/**
 * Apply a content event to a messages array (mutating).
 * Shared between normal chat and subagent routing.
 */
function applyContentToMessages(messages: ChatMessage[], role: ChatContentRole, content: ChatContent) {
    switch (content.type) {
        case 'text': {
            switch (role) {
                case 'user':
                case 'system': {
                    messages.push({
                        type: 'text',
                        role: role,
                        value: content.text,
                        contentId: content.contentId,
                        timestamp: Date.now(),
                    });
                    break;
                }
                case 'assistant': {
                    const lastMessage = messages[messages.length - 1];
                    // Sources arrive mid-answer: keep the answer in one
                    // piece, with its sources after it.
                    const beforeSources = lastMessage?.type === 'sources' ? messages[messages.length - 2] : undefined;
                    if (lastMessage && lastMessage.type === 'text' && lastMessage.role === 'assistant') {
                        const newMsg = { ...lastMessage } as ChatMessageText;
                        newMsg.value += content.text;
                        messages[messages.length - 1] = newMsg;
                    } else if (beforeSources && beforeSources.type === 'text' && beforeSources.role === 'assistant') {
                        messages[messages.length - 2] = { ...beforeSources, value: beforeSources.value + content.text };
                    } else {
                        messages.push({
                            type: 'text',
                            role: role,
                            value: content.text,
                        });
                    }
                    break;
                }
            }
            break;
        }
        case 'toolCallPrepare': {
            const tool: ChatMessageToolCall = {
                type: 'toolCall',
                status: 'preparing',
                role: role,
                id: content.id,
                name: content.name,
                origin: content.origin,
                argumentsText: content.argumentsText,
                manualApproval: content.manualApproval,
                summary: content.summary,
                details: content.details,
            };

            const existingIndex = messages.findIndex(msg => msg.type === 'toolCall' && msg.id === content.id);
            if (existingIndex === -1) {
                messages.push(tool);
            } else {
                const existingTool = messages[existingIndex] as ChatMessageToolCall;
                tool.argumentsText = existingTool.argumentsText + content.argumentsText;
                tool.uid = existingTool.uid;
                messages[existingIndex] = tool;
            }
            break;
        }
        case 'toolCallRun': {
            const existingIndex = messages.findIndex(msg => msg.type === 'toolCall' && msg.id === content.id);
            if (existingIndex !== -1) {
                let tool = messages[existingIndex] as ChatMessageToolCall;
                tool.status = 'run';
                tool.manualApproval = content.manualApproval;
                tool.summary = content.summary;
                tool.details = content.details;
                tool.argumentsText = JSON.stringify(content.arguments, null, 2);
                messages[existingIndex] = tool;
            }
            break;
        }
        case 'toolCallRunning': {
            const existingIndex = messages.findIndex(msg => msg.type === 'toolCall' && msg.id === content.id);
            if (existingIndex !== -1) {
                let tool = messages[existingIndex] as ChatMessageToolCall;
                tool.status = 'running';
                tool.summary = content.summary;
                tool.details = content.details;
                tool.argumentsText = JSON.stringify(content.arguments, null, 2);
                // Re-sent while running with the latest progress the tool reported.
                tool.progress = content.progress;
                messages[existingIndex] = tool;
            }
            break;
        }
        case 'toolCallRejected': {
            const existingIndex = messages.findIndex(msg => msg.type === 'toolCall' && msg.id === content.id);
            if (existingIndex !== -1) {
                let tool = messages[existingIndex] as ChatMessageToolCall;
                tool.status = 'rejected';
                tool.details = content.details;
                tool.summary = content.summary;
                tool.progress = undefined;
                messages[existingIndex] = tool;
            }
            break;
        }
        case 'toolCalled': {
            const existingIndex = messages.findIndex(msg => msg.type === 'toolCall' && msg.id === content.id);
            if (existingIndex !== -1) {
                let tool = messages[existingIndex] as ChatMessageToolCall;
                tool.outputs = content.outputs;
                tool.status = content.error ? 'failed' : 'succeeded';
                tool.details = content.details;
                tool.summary = content.summary;
                tool.totalTimeMs = content.totalTimeMs;
                tool.progress = undefined;
                messages[existingIndex] = tool;
            }
            break;
        }
        case 'reasonStarted': {
            messages.push({
                type: 'reason',
                role: role,
                status: 'thinking',
                id: content.id,
            });
            break;
        }
        case 'reasonText': {
            const existingIndex = messages.findIndex(msg => msg.type === 'reason' && msg.id === content.id);
            if (existingIndex !== -1) {
                let reason = messages[existingIndex] as ChatMessageReason;
                const newReason = { ...reason } as ChatMessageReason;
                newReason.content = (newReason.content || '') + content.text;
                messages[existingIndex] = newReason;
            }
            break;
        }
        case 'reasonFinished': {
            const existingIndex = messages.findIndex(msg => msg.type === 'reason' && msg.id === content.id);
            if (existingIndex !== -1) {
                let reason = messages[existingIndex] as ChatMessageReason;
                const newReason = { ...reason } as ChatMessageReason;
                newReason.status = 'done';
                newReason.totalTimeMs = content.totalTimeMs;
                messages[existingIndex] = newReason;
            }
            break;
        }
        case 'hookActionStarted': {
            messages.push({
                type: 'hook',
                role: role,
                id: content.id,
                name: content.name,
                status: 'started',
            });
            break;
        }
        case 'hookActionFinished': {
            const existingIndex = messages.findIndex(msg => msg.type === 'hook' && msg.id === content.id);
            if (existingIndex !== -1) {
                let hook = messages[existingIndex] as ChatMessageHook;
                const newHook = { ...hook } as ChatMessageHook;
                newHook.status = 'finished';
                newHook.statusCode = content.status;
                newHook.output = content.output;
                newHook.error = content.error;
                messages[existingIndex] = newHook;
            }
            break;
        }
        case 'flag': {
            const flag: ChatMessageFlag = { type: 'flag', text: content.text, contentId: content.contentId };
            // A flag just added: right after its message — not at all when
            // that message isn't loaded (an older page brings the flag).
            if (content.afterContentId) {
                const at = lastIndexOfMessage(messages, content.afterContentId);
                const there = messages.some((m) => m.type === 'flag' && m.contentId === content.contentId);
                if (at >= 0 && !there) messages.splice(at + 1, 0, flag);
                break;
            }
            messages.push(flag);
            break;
        }
        // In the order it comes: right after the tool call that produced it
        // (the server sends it after `toolCalled`), in subagents too.
        case 'image': {
            messages.push({
                type: 'image',
                role: role,
                mediaType: content.mediaType,
                base64: content.base64,
            });
            break;
        }
        // A web page the answer used: gathered in one Sources row per
        // answer (consecutive ones join it), each page once.
        case 'url': {
            if (!content.url) break;
            const source = { title: content.title || content.url, url: content.url };
            const lastMessage = messages[messages.length - 1];
            if (lastMessage?.type === 'sources') {
                if (!lastMessage.sources.some((s) => s.url === source.url)) {
                    messages[messages.length - 1] = { ...lastMessage, sources: [...lastMessage.sources, source] };
                }
            } else {
                messages.push({ type: 'sources', role, sources: [source] });
            }
            break;
        }
        // progress, usage, metadata are not message-level — handled separately.
        // turnUsage too: shown for the chat's own turns only, not in subagents.
    }
}

/**
 * Core content event processing logic, extracted so it can be shared
 * between `addContentReceived` (single event) and `batchContentReceived`
 * (bulk restore). Operates on the Immer draft state directly.
 */
/**
 * The turn ended with `error` (a `finished` progress carrying it): mark the
 * system text the server showed for it as the turn's error, or add one when
 * it showed none, so the chat renders an error card instead of plain text.
 */
function markTurnError(chat: Chat, error: { message: string; type?: string }): void {
    const message = (error.message ?? '').trim();
    for (let i = chat.messages.length - 1; i >= 0; i--) {
        const msg = chat.messages[i];
        if (msg.type === 'text' && msg.role === 'user') break;
        if (msg.type === 'text' && msg.role === 'system' && !msg.error
            && (!message || msg.value.includes(message))) {
            chat.messages[i] = { ...msg, error: { type: error.type } };
            return;
        }
    }
    if (message) {
        chat.messages.push({ type: 'text', role: 'system', value: message, error: { type: error.type }, timestamp: Date.now() });
    }
}

function processContentEvent(state: ChatState, payload: ChatContentReceivedParams) {
    const { chatId, parentChatId, role, content } = payload;

    // --- Subagent content: route into parent chat's tool call ---
    if (parentChatId) {
        const mapping = state.subagentChatIdToToolCallId[chatId];
        if (!mapping) return;

        const parentChat = state.chats[mapping.parentChatId];
        if (!parentChat) return;

        const toolCallIndex = parentChat.messages.findIndex(
            msg => msg.type === 'toolCall' && msg.id === mapping.toolCallId
        );
        if (toolCallIndex === -1) return;

        const toolCall = parentChat.messages[toolCallIndex] as ChatMessageToolCall;
        const msgs = toolCall.subagentMessages ? [...toolCall.subagentMessages] : [];

        applyContentToMessages(msgs, role, content);

        parentChat.messages[toolCallIndex] = { ...toolCall, subagentMessages: msgs };

        // Update the parent tool call's details with step info from subagent tool calls
        if (content.type === 'toolCallRunning' || content.type === 'toolCallRun') {
            if (content.details?.type === 'subagent') {
                const details = content.details as SubagentDetails;
                if (details.step !== undefined && toolCall.details?.type === 'subagent') {
                    (toolCall.details as SubagentDetails).step = details.step;
                    (toolCall.details as SubagentDetails).maxSteps = details.maxSteps;
                }
            }
        }

        return;
    }

    // --- Normal (non-subagent) content ---
    const isNewChat = state.chats[chatId] === undefined;

    // If this chatId is a known subagent but arrived without parentChatId
    // (e.g. from chat:status-changed events), don't create a new chat tab.
    if (isNewChat && state.subagentChatIdToToolCallId[chatId]) {
        return;
    }

    let chat;
    if (isNewChat) {
        // With client-minted UUIDs the chat record almost always exists
        // before content streams in (created by `newChat` / `chatOpened`
        // / `resetChats`). This branch still covers chat-resume edge
        // cases where the server replays content for an unknown id.
        // No EMPTY-sentinel filtering needed any more.
        chat = {
            id: chatId,
            lastRequestId: 0,
            messages: [],
            localId: state.chatLocalId++,
            addedContexts: defaultContexts,
            pendingPrompts: [],
        } as Chat;
        state.selectedChat = chatId;
    } else {
        chat = state.chats[chatId];
    }

    // Clear `isEmpty` on the first user/assistant text — that's the
    // moment a placeholder chat becomes a "real" chat in the tab list
    // (so the "+" new-chat button reappears, etc).
    if (chat.isEmpty && content.type === 'text' && (role === 'user' || role === 'assistant')) {
        chat.isEmpty = false;
    }

    // Clear the `resuming` flag the moment any content arrives for the
    // chat. Set by `beginResume` so the welcome view is suppressed
    // between tab-switch and first replayed content; once we've got at
    // least one event the chat is no longer in "loading" state.
    if (chat.resuming) {
        chat.resuming = false;
    }

    // Register subagent mapping for spawn_agent tool calls.
    // We register on all lifecycle events (including toolCallPrepare) because
    // during chat resume the server may replay events grouped by chatId,
    // so toolCalled can fire before the subagent's own content arrives.
    if (content.type === 'toolCallPrepare' || content.type === 'toolCallRun'
        || content.type === 'toolCallRunning'
        || content.type === 'toolCalled' || content.type === 'toolCallRejected') {
        if (content.details?.type === 'subagent') {
            const details = content.details as SubagentDetails;
            if (details.subagentChatId) {
                state.subagentChatIdToToolCallId[details.subagentChatId] = {
                    parentChatId: chatId,
                    toolCallId: content.id,
                };
            }
        }
    }

    // --- Task tool call: intercept and route to task state ---
    if (isTaskToolCall(content)) {
        switch (content.type) {
            case 'toolCallPrepare': {
                if (!chat.taskState) {
                    chat.taskLoading = true;
                }
                break;
            }
            case 'toolCalled': {
                if (content.details?.type === 'task') {
                    const details = content.details as TaskDetails;
                    if (details.tasks.length === 0) {
                        chat.taskState = null;
                    } else {
                        chat.taskState = details;
                    }
                }
                chat.taskLoading = false;
                break;
            }
            case 'toolCallRun':
            case 'toolCallRunning': {
                // Suppress — don't add to messages
                break;
            }
            case 'toolCallRejected': {
                chat.taskLoading = false;
                break;
            }
        }
        state.chats[chatId] = chat;
        return;
    }

    applyContentToMessages(chat.messages, role, content);

    // Another connected client may have answered this question.
    if (content.type === 'toolCalled' && chat.pendingQuestion?.toolCallId === content.id) {
        chat.pendingQuestion = undefined;
    }

    // Clear steer message when server echoes back a user message (steer consumed)
    if (content.type === 'text' && role === 'user' && chat.steerMessage) {
        chat.steerMessage = undefined;
    }

    // Store subagentChatId on the tool call message for rendering.
    // Must run after applyContentToMessages so the message exists.
    if (content.type === 'toolCallPrepare' || content.type === 'toolCallRun'
        || content.type === 'toolCallRunning'
        || content.type === 'toolCalled' || content.type === 'toolCallRejected') {
        if (content.details?.type === 'subagent') {
            const details = content.details as SubagentDetails;
            const existingIndex = chat.messages.findIndex(msg => msg.type === 'toolCall' && msg.id === content.id);
            if (existingIndex !== -1) {
                const tool = chat.messages[existingIndex] as ChatMessageToolCall;
                tool.subagentChatId = details.subagentChatId;
                if (!tool.subagentMessages) {
                    tool.subagentMessages = [];
                }
            }
        }
    }

    switch (content.type) {
        case 'progress': {
            switch (content.state) {
                case 'running': {
                    // A new turn: the subheader tells its speed again, not
                    // the speed of the previous turn's last response.
                    if (chat.progress === undefined) {
                        chat.turnUsageShown = false;
                        if (chat.usage) {
                            chat.usage.messageOutputTps = undefined;
                        }
                    }
                    chat.progress = content.text!;
                    break;
                }
                case 'finished': {
                    // A turn ends twice: its own `finished` and the one
                    // `chat/statusChanged` idle brings (RootWrapper).
                    const turnEnded = chat.progress !== undefined;
                    chat.progress = undefined;
                    // A stopped prompt never emits reasonFinished — finalize
                    // any reason still 'thinking' so it doesn't spin forever.
                    // Same for tool calls whose arguments were still streaming
                    // when the response failed: older servers never reject them.
                    chat.messages = chat.messages.map(msg => {
                        if (msg.type === 'reason' && msg.status !== 'done') {
                            return { ...msg, status: 'done' as const };
                        }
                        if (msg.type === 'toolCall' && msg.status === 'preparing') {
                            return { ...msg, status: 'rejected' as const };
                        }
                        return msg;
                    });
                    // Merge unconsumed steer into pending prompts queue
                    if (chat.steerMessage) {
                        chat.pendingPrompts.unshift(queuedPrompt(chat.steerMessage, { wasSteer: true }));
                        chat.steerMessage = undefined;
                    }
                    // Desktop: a stopped or failed turn doesn't hand over
                    // to the queue; it waits for the user's Send next.
                    if (isDesktop() && (chat.stopRequested || content.error) && chat.pendingPrompts.length > 0) {
                        chat.queuePaused = true;
                        chat.queuePausedReason = content.error ? 'failed' : 'stopped';
                    }
                    // Desktop: a plan that came out well can go to the
                    // code agent (see `planReady`) — told by the first
                    // of the two ends, which knows whether it was stopped.
                    if (content.error) {
                        chat.planReady = false;
                    } else if (turnEnded) {
                        chat.planReady = isDesktop() && chat.turnAgent === 'plan' && !chat.stopRequested
                            && !chat.replaying && chat.pendingPrompts.length === 0;
                    }
                    chat.stopRequested = false;
                    if (content.error) markTurnError(chat, content.error);
                    break;
                }
            }
            break;
        }
        case 'usage': {
            chat.usage = content;
            break;
        }
        // Ends a turn, live or when the chat is opened again: a line under
        // its answer. Only the chat's own turns, not those of the subagents
        // it runs, whose content goes to their tool call above.
        case 'turnUsage': {
            chat.messages.push({
                type: 'turnUsage',
                model: content.model,
                totalTimeMs: content.totalTimeMs,
                outputTokens: content.outputTokens,
                outputTps: content.outputTps,
                inputTokens: content.inputTokens,
                cost: content.cost,
            });
            // The line tells the time and speed of the turn, so the
            // subheader no longer does. Only once the turn ended: the server
            // tells what it used after `chat/statusChanged` idle.
            if (chat.progress === undefined
                && (content.totalTimeMs != null || content.outputTps != null)) {
                chat.turnUsageShown = true;
            }
            break;
        }
        case 'metadata': {
            chat.title = content.title;
            break;
        }
    }
    stampMessages(state, chat.messages, content);
    state.chats[chatId] = chat;
}

/** The page of older messages `prependHistory` builds, as a chat of its own for a moment. */
const HISTORY_PAGE_SUFFIX = '::older-page';

export const chatSlice = createSlice({
    name: 'chat',
    initialState: {
        chats: initialChats,
        // 1 was consumed by `_initialChat`; next slot is 2.
        chatLocalId: 2,
        messageSeq: 0,
        selectedChat: _initialChat.id,
        contexts: undefined,
        commands: undefined,
        files: undefined,
        cursorFocus: undefined,
        subagentChatIdToToolCallId: {},
        promptHistory: [],
        resumableChats: undefined,
    } as ChatState,
    reducers: {
        incRequestId: (state, action) => {
            const chatId = action.payload.chatId;
            if (state.chats[chatId]) {
                state.chats[chatId] = {
                    ...state.chats[chatId],
                    lastRequestId: (state.chats[chatId]?.lastRequestId || 0) + 1,
                };
            }
        },
        /**
         * Make room for a chat that runs in the background (a side
         * question): unlike content for an unknown chat, it doesn't select it.
         */
        ensureChat: (state, action: { payload: { chatId: string; title?: string } }) => {
            const { chatId, title } = action.payload;
            if (state.chats[chatId]) return;
            state.chats[chatId] = {
                id: chatId,
                title,
                lastRequestId: 0,
                messages: [],
                localId: state.chatLocalId++,
                addedContexts: [],
                pendingPrompts: [],
                isEmpty: true,
                opened: true,
            } as Chat;
        },
        clearChat: (state, action) => {
            const chatId = action.payload.chatId;
            if (!state.chats[chatId]) return;
            state.chats[chatId].messages = [];
            state.chats[chatId].taskState = null;
            state.chats[chatId].taskLoading = false;
            state.chats[chatId].turnUsageShown = false;
        },
        cleared: (state, action) => {
            const chatId = action.payload.chatId;
            const isMessages = action.payload.messages;
            if (isMessages && state.chats[chatId]) {
                state.chats[chatId].messages = [];
                state.chats[chatId].taskState = null;
                state.chats[chatId].taskLoading = false;
                state.chats[chatId].turnUsageShown = false;
                // What comes next is all of the chat, or tells its history.
                state.chats[chatId].history = undefined;
            }
        },
        resetChat: (state, action) => {
            const chatId = action.payload;
            const { [chatId]: _oldChat, ...newChats } = state.chats;
            state.chats = newChats;
            if (Object.values(state.chats).length === 0) {
                // Last chat removed — replace it with a freshly minted
                // empty placeholder so the UI never has zero chats.
                const fresh = makeEmptyChat(state.chatLocalId++);
                state.chats = { [fresh.id]: fresh };
                state.selectedChat = fresh.id;
                return;
            }

            if (chatId === state.selectedChat) {
                state.selectedChat = Object.keys(state.chats)[Object.keys(state.chats).length - 1];
            }
        },
        resetChats: (state) => {
            const fresh = makeEmptyChat(state.chatLocalId++);
            state.chats = { [fresh.id]: fresh };
            state.selectedChat = fresh.id;
        },
        newChat: (state) => {
            // Preserve the original "only one empty chat at a time"
            // behaviour (the EMPTY sentinel naturally enforced this by
            // sharing a key). If an empty placeholder already exists,
            // just select it; otherwise mint a new UUID-keyed slot.
            const existingEmpty = Object.values(state.chats).find(c => c.isEmpty);
            if (existingEmpty) {
                state.selectedChat = existingEmpty.id;
                return;
            }
            const fresh = makeEmptyChat(state.chatLocalId++);
            state.chats[fresh.id] = fresh;
            state.selectedChat = fresh.id;
        },
        chatOpened: (state, action) => {
            const { chatId, title, history } = action.payload as { chatId: string; title?: string; history?: ChatHistoryMeta };
            // Idempotent: the server may emit `chat/opened` for a chat
            // the client already created via UUID-upfront flow, in
            // which case we don't want to clobber its state. Only
            // create if missing.
            if (!state.chats[chatId]) {
                state.chats[chatId] = {
                    id: chatId,
                    title: title,
                    lastRequestId: 0,
                    messages: [],
                    localId: state.chatLocalId++,
                    addedContexts: defaultContexts,
                    pendingPrompts: [],
                    isEmpty: true,
                    opened: true,
                } as Chat;
            } else {
                state.chats[chatId].opened = true;
                if (title) {
                    state.chats[chatId].title = title;
                }
            }
            // A chat the server made (a fork, a side question): its newest
            // messages follow, older ones are paged.
            if (history) {
                state.chats[chatId].history = { beforeCursor: history.beforeCursor, total: history.total, loaded: history.returned };
            }
        },
        selectChat: (state, action) => {
            const chatId = action.payload as string;
            // External hosts can fire `chat/selectChat` for a chatId
            // that hasn't been materialised in the webview yet — most
            // notably eca-desktop's native sidebar
            // (`bridge.selectChatInSession` immediately sends
            // `chat/selectChat` to the renderer while the server-side
            // `chat/open` RPC is still in flight, so the server's
            // `chat/opened` notification arrives strictly later). Mint
            // an empty placeholder so downstream consumers (ChatContexts,
            // ChatPrompt, etc.) that deref `chats[selectedChat].*` don't
            // crash on the transient state. `chatOpened` is idempotent
            // and will fill in the title once it lands;
            // `processContentEvent` fills the messages.
            if (!state.chats[chatId]) {
                state.chats[chatId] = {
                    id: chatId,
                    lastRequestId: 0,
                    messages: [],
                    localId: state.chatLocalId++,
                    addedContexts: defaultContexts as ChatPreContext[],
                    pendingPrompts: [],
                    isEmpty: true,
                } as Chat;
            }
            state.selectedChat = chatId;
        },
        /**
         * Apply per-chat selection fields (model / agent / variant /
         * trust) carried by a `config/updated` whose top-level `chatId`
         * names a specific chat. Only that chat's slot is touched —
         * the global `state.server.config.chat.*` mirrors are updated
         * separately by the server slice's `setConfig` reducer so newly
         * created chats inherit the most recently selected values.
         */
        applyConfigToChat: (state, action) => {
            const { chatId, chat: chatConfig } = action.payload as {
                chatId: string;
                chat?: {
                    selectModel?: string;
                    selectAgent?: ChatAgent;
                    selectVariant?: string | null;
                    selectTrust?: boolean;
                };
            };
            const chat = state.chats[chatId];
            if (!chat || !chatConfig) return;
            if (chatConfig.selectModel !== undefined) {
                chat.selectedModel = chatConfig.selectModel;
            }
            if (chatConfig.selectAgent !== undefined) {
                chat.selectedAgent = chatConfig.selectAgent;
            }
            if (chatConfig.selectVariant !== undefined) {
                chat.selectedVariant = chatConfig.selectVariant;
            }
            if (chatConfig.selectTrust !== undefined) {
                chat.trust = chatConfig.selectTrust;
            }
        },
        /**
         * Optimistic per-chat selection update driven by the UI (the
         * SelectBox picks in ChatPrompt). Stores the pick on the chat
         * slot immediately so it survives chat switches, host config
         * replays, and component remounts — the server's scoped
         * `config/updated` echo (when the chat is known server-side)
         * simply confirms the same value. Without this, picks made on
         * a chat the server doesn't know yet (any fresh chat before its
         * first prompt) lived only in component-local state and were
         * silently reset to the session default (issue #19).
         *
         * A model change also resets the per-chat variant: variants are
         * model-dependent and recomputed server-side, so until the
         * scoped echo (known chats) or the global mirror update
         * (unknown chats) lands, the chat falls back to the
         * session-level variant instead of keeping one that may not
         * exist for the new model.
         */
        setChatSelection: (state, action) => {
            const { chatId, model, agent, variant } = action.payload as {
                chatId: string;
                model?: string;
                agent?: ChatAgent;
                variant?: string | null;
            };
            const chat = state.chats[chatId];
            if (!chat) return;
            if (model !== undefined) {
                chat.selectedModel = model;
                chat.selectedVariant = undefined;
            }
            if (agent !== undefined) {
                chat.selectedAgent = agent;
            }
            if (variant !== undefined) {
                chat.selectedVariant = variant;
            }
        },
        addContentReceived: (state, action) => {
            processContentEvent(state, action.payload as ChatContentReceivedParams);
        },
        /**
         * Process multiple content events in a single Immer draft.
         * Used during chat restore to avoid hundreds of individual Redux
         * dispatches (each creating a separate Immer draft + React render).
         * A single batchContentReceived dispatch = one draft, one render.
         */
        batchContentReceived: (state, action) => {
            const events = action.payload as ChatContentReceivedParams[];
            for (const event of events) {
                processContentEvent(state, event);
            }
        },
        /** Where the loaded messages of a long chat sit in its history (see `Chat.history`). */
        setHistoryMeta: (state, action: { payload: { chatId: string; meta: ChatHistoryMeta } }) => {
            const { chatId, meta } = action.payload;
            const chat = state.chats[chatId];
            if (!chat || !meta) return;
            chat.history = { beforeCursor: meta.beforeCursor, total: meta.total, loaded: meta.returned };
        },
        setHistoryLoading: (state, action: { payload: { chatId: string; loading: boolean; all?: boolean; failed?: boolean } }) => {
            const { chatId, loading, all, failed } = action.payload;
            const history = state.chats[chatId]?.history;
            if (!history) return;
            history.loading = loading;
            if (all !== undefined) history.loadingAll = all;
            if (failed !== undefined) history.failed = failed;
        },
        /**
         * A page of older messages (`chat/history`), above the loaded ones:
         * built like any content (subagents into their tool call, errors as
         * cards…) in a chat of its own for a moment, then moved in front.
         */
        prependHistory: (state, action: { payload: { chatId: string; contents: ChatContentReceivedParams[]; meta?: ChatHistoryMeta } }) => {
            const { chatId, contents, meta } = action.payload;
            const chat = state.chats[chatId];
            if (!chat) return;
            const pageId = chatId + HISTORY_PAGE_SUFFIX;
            state.chats[pageId] = {
                id: pageId, lastRequestId: 0, messages: [], localId: -1, addedContexts: [], pendingPrompts: [],
            } as Chat;
            for (const event of contents ?? []) {
                // A subagent's content finds its tool call (in the page) by itself.
                processContentEvent(state, event.parentChatId ? event : { ...event, chatId: pageId });
            }
            const page = state.chats[pageId].messages;
            delete state.chats[pageId];
            for (const mapping of Object.values(state.subagentChatIdToToolCallId)) {
                if (mapping.parentChatId === pageId) mapping.parentChatId = chatId;
            }
            // An answer split by the page's edge reads as one, as in a full replay.
            const last = page[page.length - 1];
            const first = chat.messages[0];
            if (last?.type === 'text' && last.role === 'assistant' && first?.type === 'text' && first.role === 'assistant') {
                chat.messages[0] = { ...first, value: last.value + first.value };
                page.pop();
            }
            chat.messages.unshift(...page);
            const history = chat.history ?? { beforeCursor: null };
            chat.history = {
                ...history,
                beforeCursor: meta ? meta.beforeCursor : null,
                total: meta?.total ?? history.total,
                loaded: (history.loaded ?? 0) + (meta?.returned ?? 0),
                loading: false,
                failed: false,
                pagedUpTo: state.messageSeq,
            };
        },
        /**
         * A rollback done in place (`chat/truncated`): drop the message
         * `contentId` and all after it, or all after `afterContentId`.
         * Only for a message loaded here (else the chat is opened again).
         */
        truncateMessages: (state, action: { payload: { chatId: string; contentId?: string; afterContentId?: string } }) => {
            const { chatId, contentId, afterContentId } = action.payload;
            const chat = state.chats[chatId];
            const id = afterContentId ?? contentId;
            if (!chat || !id) return;
            const at = lastIndexOfMessage(chat.messages, id);
            if (at < 0) return;
            chat.messages.splice(afterContentId ? at + 1 : at);
            chat.turnUsageShown = chat.messages[chat.messages.length - 1]?.type === 'turnUsage';
            // How many messages are loaded / left isn't known any more.
            if (chat.history) chat.history.approximate = true;
        },
        setCursorFocus: (state, action) => {
            state.cursorFocus = action.payload as CursorFocus;
        },
        setContexts: (state, action) => {
            state.contexts = action.payload.contexts;
        },
        addContext: (state, action) => {
            const context = action.payload.context as ChatContext;
            const prompt = action.payload.prompt as string;
            const currentChat = getCurrentChat(state);
            if (prompt === 'system') {
                currentChat.addedContexts = [...currentChat.addedContexts, context];
            } else {
                // TODO add to user prompt.
            }
        },
        removeContext: (state, action) => {
            const currentChat = getCurrentChat(state);
            const toRemove = JSON.stringify(action.payload);
            const i = currentChat.addedContexts.findIndex(context => JSON.stringify(context) === toRemove);
            currentChat.addedContexts = [...currentChat.addedContexts.slice(0, i), ...currentChat.addedContexts.slice(i + 1)];
        },
        // Chat-scoped batch removal. Unlike `removeContext` (selected-chat
        // based), this targets an explicit chatId so async callers — e.g.
        // sendPrompt detaching one-shot pasted images after a queued
        // prompt fires — can't hit the wrong chat if the user switched
        // chats in the meantime.
        removeContexts: (state, action) => {
            const { chatId, contexts } = action.payload as { chatId: string, contexts: ChatPreContext[] };
            const chat = state.chats[chatId];
            if (!chat) return;
            const toRemove = new Set(contexts.map((c) => JSON.stringify(c)));
            chat.addedContexts = chat.addedContexts.filter((c) => !toRemove.has(JSON.stringify(c)));
        },
        setCommands: (state, action) => {
            state.commands = action.payload.commands;
        },
        setFiles: (state, action) => {
            state.files = action.payload.files;
        },
        enqueuePendingPrompt: (state, action: { payload: { chatId: string, item: QueuedPrompt } }) => {
            const { chatId, item } = action.payload;
            const chat = state.chats[chatId];
            if (chat) {
                chat.pendingPrompts.push(item);
            }
        },
        dequeuePendingPrompt: (state, action) => {
            const chatId = action.payload;
            const chat = state.chats[chatId];
            if (chat && chat.pendingPrompts.length > 0) {
                chat.pendingPrompts.shift();
            }
            if (chat && chat.pendingPrompts.length === 0) chat.queuePaused = false;
        },
        removePendingPrompt: (state, action: { payload: { chatId: string, id: string } }) => {
            const chat = state.chats[action.payload.chatId];
            if (!chat) return;
            chat.pendingPrompts = chat.pendingPrompts.filter((p) => p.id !== action.payload.id);
            if (chat.pendingPrompts.length === 0) chat.queuePaused = false;
        },
        /** Move a queued prompt to position `to` (0 = sent next). */
        movePendingPrompt: (state, action: { payload: { chatId: string, id: string, to: number } }) => {
            const chat = state.chats[action.payload.chatId];
            if (!chat) return;
            const from = chat.pendingPrompts.findIndex((p) => p.id === action.payload.id);
            if (from < 0) return;
            const [item] = chat.pendingPrompts.splice(from, 1);
            const to = Math.max(0, Math.min(chat.pendingPrompts.length, action.payload.to));
            chat.pendingPrompts.splice(to, 0, item);
        },
        editPendingPrompt: (state, action: { payload: { chatId: string, id: string, text: string } }) => {
            const item = state.chats[action.payload.chatId]?.pendingPrompts.find((p) => p.id === action.payload.id);
            if (item) item.text = action.payload.text;
        },
        clearPendingPrompts: (state, action: { payload: string }) => {
            const chat = state.chats[action.payload];
            if (!chat) return;
            chat.pendingPrompts = [];
            chat.queuePaused = false;
        },
        setQueuePaused: (state, action: { payload: { chatId: string, paused: boolean } }) => {
            const chat = state.chats[action.payload.chatId];
            if (chat) chat.queuePaused = action.payload.paused && chat.pendingPrompts.length > 0;
        },
        /** The user stopped the turn (see `queuePaused`). */
        markStopRequested: (state, action: { payload: string }) => {
            const chat = state.chats[action.payload];
            if (chat && chat.progress !== undefined) chat.stopRequested = true;
        },
        /** A prompt went out with `agent` (see `turnAgent`, `planReady`). */
        markPromptSent: (state, action: { payload: { chatId: string, agent: string } }) => {
            const chat = state.chats[action.payload.chatId];
            if (!chat) return;
            chat.turnAgent = action.payload.agent;
            chat.planReady = false;
        },
        /** The plan's "Keep planning" (or the hand-over, once made). */
        dismissPlanReady: (state, action: { payload: string }) => {
            const chat = state.chats[action.payload];
            if (chat) chat.planReady = false;
        },
        setSteerMessage: (state, action) => {
            const { chatId, message } = action.payload;
            const chat = state.chats[chatId];
            if (chat) {
                chat.steerMessage = chat.steerMessage
                    ? chat.steerMessage + '\n' + message
                    : message;
            }
        },
        clearSteerMessage: (state, action) => {
            const chatId = action.payload;
            const chat = state.chats[chatId];
            if (chat) {
                chat.steerMessage = undefined;
            }
        },
        pushPromptHistory: (state, action) => {
            const prompt = action.payload as string;
            // Avoid consecutive duplicates
            if (state.promptHistory[state.promptHistory.length - 1] !== prompt) {
                state.promptHistory.push(prompt);
            }
            // Keep last 100 entries
            if (state.promptHistory.length > 100) {
                state.promptHistory = state.promptHistory.slice(-100);
            }
        },
        renameChat: (state, action) => {
            const { chatId, title } = action.payload;
            const chat = state.chats[chatId];
            if (chat) {
                chat.title = title;
            }
        },
        setPrefillPrompt: (state, action) => {
            const { chatId, text } = action.payload as { chatId: string, text: string };
            const chat = state.chats[chatId];
            if (chat) {
                chat.prefillPrompt = text;
            }
        },
        setPromptDraft: (state, action) => {
            const { chatId, text } = action.payload as { chatId: string, text: string };
            const chat = state.chats[chatId];
            if (chat) {
                chat.promptDraft = text;
            }
        },
        clearPrefillPrompt: (state, action) => {
            const chatId = action.payload as string;
            const chat = state.chats[chatId];
            if (chat) {
                chat.prefillPrompt = undefined;
            }
        },
        beginReplay: (state, action) => {
            const { chatId } = action.payload as { chatId: string };
            const chat = state.chats[chatId];
            if (chat) {
                chat.replaying = true;
            }
        },
        endReplay: (state, action) => {
            const { chatId } = action.payload as { chatId: string };
            const chat = state.chats[chatId];
            if (chat) {
                chat.replaying = false;
            }
        },
        removeFlagMessage: (state, action) => {
            const { chatId, contentId } = action.payload;
            const chat = state.chats[chatId];
            if (chat) {
                chat.messages = chat.messages.filter(
                    msg => !(msg.type === 'flag' && msg.contentId === contentId)
                );
            }
        },
        setPendingQuestion: (state, action) => {
            const data = action.payload as PendingQuestion;
            const chat = state.chats[data.chatId];
            if (chat) {
                chat.pendingQuestion = data;
            }
        },
        clearPendingQuestion: (state, action) => {
            const { chatId } = action.payload;
            const chat = state.chats[chatId];
            if (chat) {
                chat.pendingQuestion = undefined;
            }
        },
        answerPendingQuestion: (state, action) => {
            const { chatId, answer, cancelled } = action.payload;
            const chat = state.chats[chatId];
            if (chat && chat.pendingQuestion) {
                chat.pendingQuestion = {
                    ...chat.pendingQuestion,
                    answer: answer ?? undefined,
                    cancelled: !!cancelled,
                };
            }
        },
        /**
         * Resume-picker cache. Replace the cached list of resumable
         * chats with whatever the latest `chat/list` returned. The
         * thunk that drives this is also responsible for defensive
         * filtering (drop nil-id entries and subagent-prefixed ids).
         */
        setResumableChats: (state, action) => {
            state.resumableChats = action.payload as ChatSummary[];
        },
        setChatListSupported: (state, action) => {
            state.chatListSupported = action.payload as boolean;
        },
        clearResumableChats: (state) => {
            state.resumableChats = undefined;
        },
        /**
         * Rollback the optimistic update done by `beginResume`. Fired
         * by the `openChat` thunk if the server returns `{found: false}`
         * or the RPC fails. Drops the optimistic slot and falls back to
         * a fresh empty placeholder so the user always has somewhere
         * to be — rather than being stranded on a ghost chat that
         * shows "Resuming…" forever with no content arriving.
         */
        rollbackResume: (state, action) => {
            const { chatId } = action.payload as { chatId: string };
            const { [chatId]: _dropped, ...rest } = state.chats;
            state.chats = rest;
            if (Object.keys(state.chats).length === 0) {
                const fresh = makeEmptyChat(state.chatLocalId++);
                state.chats = { [fresh.id]: fresh };
                state.selectedChat = fresh.id;
                return;
            }
            if (state.selectedChat === chatId) {
                // Surface the most-recently-touched remaining chat as
                // the new selection. The object's insertion order is
                // updatedAt-ish for our purposes (newest at the end).
                const keys = Object.keys(state.chats);
                state.selectedChat = keys[keys.length - 1];
            }
        },
        /**
         * Optimistic update fired when the user picks a chat to resume.
         * Pre-creates the chat slot (so it appears in the tab strip
         * with the correct title), switches selection to it, and drops
         * the originating empty placeholder if one was provided. The
         * server's `chat/cleared` + `chat/opened` + `contentReceived`
         * cascade runs against this slot afterwards — `chatOpened` is
         * idempotent and `processContentEvent` finds the existing slot
         * and fills its messages, clearing `resuming` on the first
         * event so the "Resuming…" placeholder gives way to content.
         */
        beginResume: (state, action) => {
            const { chatId, title, originatingChatId } = action.payload as {
                chatId: string;
                title?: string;
                originatingChatId?: string;
            };
            if (!state.chats[chatId]) {
                state.chats[chatId] = {
                    id: chatId,
                    title,
                    lastRequestId: 0,
                    messages: [],
                    localId: state.chatLocalId++,
                    addedContexts: defaultContexts as ChatPreContext[],
                    pendingPrompts: [],
                    isEmpty: false,
                    resuming: true,
                } as Chat;
            } else {
                state.chats[chatId].resuming = true;
                state.chats[chatId].isEmpty = false;
                if (title && !state.chats[chatId].title) {
                    state.chats[chatId].title = title;
                }
            }
            state.selectedChat = chatId;
            if (originatingChatId && originatingChatId !== chatId) {
                const orig = state.chats[originatingChatId];
                if (orig?.isEmpty && orig.messages.length === 0) {
                    const { [originatingChatId]: _dropped, ...rest } = state.chats;
                    state.chats = rest;
                }
            }
        },
    },
});

export const {
    incRequestId,
    addContentReceived,
    batchContentReceived,
    setHistoryMeta,
    setHistoryLoading,
    prependHistory,
    truncateMessages,
    resetChat,
    clearChat,
    ensureChat,
    cleared,
    resetChats,
    newChat,
    chatOpened,
    setCursorFocus,
    selectChat,
    applyConfigToChat,
    setChatSelection,
    setContexts,
    addContext,
    removeContext,
    removeContexts,
    setCommands,
    setFiles,
    enqueuePendingPrompt,
    dequeuePendingPrompt,
    removePendingPrompt,
    movePendingPrompt,
    editPendingPrompt,
    clearPendingPrompts,
    setQueuePaused,
    markStopRequested,
    markPromptSent,
    dismissPlanReady,
    setSteerMessage,
    clearSteerMessage,
    pushPromptHistory,
    renameChat,
    setPrefillPrompt,
    setPromptDraft,
    clearPrefillPrompt,
    beginReplay,
    endReplay,
    removeFlagMessage,
    setPendingQuestion,
    clearPendingQuestion,
    answerPendingQuestion,
    setResumableChats,
    setChatListSupported,
    clearResumableChats,
    beginResume,
    rollbackResume,
} = chatSlice.actions
