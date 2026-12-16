import { createAsyncThunk } from "@reduxjs/toolkit";
import { desktopAction, isDesktop } from "../../desktop/link";
import { newChatId } from "../../util";
import { setAsideChat } from "../slices/desktop";
import { webviewSend, webviewSendAndGet } from "../../hooks";
import { getImagePreview, removeImagePreview } from "../../imagePreviews";
import { ChatContentReceivedParams, ChatContext, ChatHistoryMeta, ChatSummary, ChatTruncatedParams } from "../../protocol";
import { beginReplay, beginResume, clearPendingQuestion, clearSteerMessage, ChatPreContext, CursorFocus, dismissPlanReady, endReplay, enqueuePendingPrompt, ensureChat, incRequestId, lastIndexOfMessage, markPromptSent, markStopRequested, prependHistory, queuedPrompt, removeContexts, removeFlagMessage, removePendingPrompt, rollbackResume, setChatListSupported, setChatSelection, setHistoryLoading, setPrefillPrompt, setQueuePaused, setResumableChats, setSteerMessage, truncateMessages } from "../slices/chat";
import type { State, ThunkApiType } from "../store";

function refineContext(context: ChatPreContext, cursorFocus?: CursorFocus): ChatContext | null {
    switch (context.type) {
        case 'cursor':
            if (cursorFocus) {
                return {
                    type: 'cursor',
                    path: cursorFocus.path,
                    position: cursorFocus.position
                };
            } else {
                return null;
            }
        default:
            return context;
    }
}

/**
 * Contexts sent with one prompt only (pasted images, pasted text): they
 * live on in the conversation server-side, so they leave the composer
 * once sent (or queued) instead of going with every follow-up.
 */
export function isOneShotContext(c: ChatPreContext): boolean {
    return c.type === 'text' || (c.type === 'file' && getImagePreview(c.path) !== undefined);
}

function forgetImagePreviews(contexts: ChatPreContext[]): void {
    contexts.forEach((c) => {
        if (c.type === 'file') removeImagePreview(c.path);
    });
}

export const sendPrompt = createAsyncThunk<void, { chatId: string, prompt: string, model?: string, agent: string, variant?: string | null, contexts?: ChatPreContext[] }, ThunkApiType>(
    "chat/sendPrompt",
    async ({ prompt, chatId, model, agent, variant, contexts: queuedContexts }, { dispatch, getState }) => {
        const state = getState();
        let requestId = state.chat.chats[chatId].lastRequestId;

        dispatch(incRequestId(chatId));
        dispatch(markPromptSent({ chatId, agent }));

        // A queued prompt brings the contexts it was queued with.
        const contexts = queuedContexts ?? state.chat.chats[chatId].addedContexts;
        // Desktop host: the chat's own trust (what its composer pill shows)
        // wins over the session mirror. Other hosts send the session value.
        const trust = isDesktop()
            ? state.chat.chats[chatId].trust ?? state.server.trust
            : state.server.trust;

        webviewSend('chat/userPrompt',
            {
                // The webview now mints chat ids up-front (UUID) and
                // sends them on every prompt, including the very first.
                // Unknown ids tell the server "create this chat for
                // me", which it confirms via `chat/opened`.
                chatId,
                requestId,
                prompt,
                contexts: contexts.map((c) => refineContext(c, state.chat.cursorFocus)).filter(x => x !== null),
                model,
                agent,
                ...(variant ? { variant } : {}),
                ...(trust ? { trust } : {}),
            },
        );

        // Pasted images and text are one-shot: they were just sent with
        // this prompt (and live on in the conversation server-side), so
        // detach them from the chat's contexts instead of re-sending
        // them on every follow-up. @-added contexts stay sticky. A
        // queued prompt's left the composer when it was queued.
        const oneShot = contexts.filter(isOneShotContext);
        if (oneShot.length > 0) {
            if (!queuedContexts) dispatch(removeContexts({ chatId, contexts: oneShot }));
            forgetImagePreviews(oneShot);
        }
    }
);

/**
 * Queue a prompt for when the running turn ends, with what it would be
 * sent with now: the composer's contexts (its one-shot ones go with it
 * and leave the composer), agent, model and variant.
 */
export const queuePrompt = createAsyncThunk<void, { chatId: string, prompt: string }, ThunkApiType>(
    "chat/queuePrompt",
    async ({ chatId, prompt }, { dispatch, getState }) => {
        const state = getState();
        const contexts = state.chat.chats[chatId]?.addedContexts ?? [];
        const { model, agent, variant } = promptSelection(state, chatId);
        dispatch(enqueuePendingPrompt({ chatId, item: queuedPrompt(prompt, { contexts, agent, model, variant }) }));
        const oneShot = contexts.filter(isOneShotContext);
        if (oneShot.length > 0) dispatch(removeContexts({ chatId, contexts: oneShot }));
    }
);

/**
 * Send a queued prompt now (the next one when `id` is unset), as it was
 * queued. `resume` also lifts a paused queue: the rest follows as turns end.
 */
export const sendQueuedPrompt = createAsyncThunk<void, { chatId: string, id?: string, resume?: boolean }, ThunkApiType>(
    "chat/sendQueuedPrompt",
    async ({ chatId, id, resume }, { dispatch, getState }) => {
        const state = getState();
        const queue = state.chat.chats[chatId]?.pendingPrompts ?? [];
        const item = id ? queue.find((p) => p.id === id) : queue[0];
        if (!item) return;
        const selection = promptSelection(state, chatId);
        const agent = item.agent ?? selection.agent;
        if (!agent) return;
        dispatch(removePendingPrompt({ chatId, id: item.id }));
        if (resume) dispatch(setQueuePaused({ chatId, paused: false }));
        dispatch(sendPrompt({
            chatId,
            prompt: item.text,
            agent,
            model: item.model ?? selection.model,
            variant: item.variant !== undefined ? item.variant : selection.variant,
            ...(item.contexts ? { contexts: item.contexts } : {}),
        }));
    }
);

/** Steer a queued prompt into the running turn instead of waiting. */
export const steerQueuedPrompt = createAsyncThunk<void, { chatId: string, id: string }, ThunkApiType>(
    "chat/steerQueuedPrompt",
    async ({ chatId, id }, { dispatch, getState }) => {
        const item = getState().chat.chats[chatId]?.pendingPrompts.find((p) => p.id === id);
        if (!item) return;
        dispatch(removePendingPrompt({ chatId, id }));
        dispatch(steerPrompt({ chatId, message: item.text }));
        dispatch(setSteerMessage({ chatId, message: item.text }));
    }
);

export const toolCallApprove = createAsyncThunk<void, { chatId: string, toolCallId: string, save?: string }, ThunkApiType>(
    "chat/toolCallApprove",
    async ({ chatId, toolCallId, save }, _) => {
        webviewSend('chat/toolCallApprove', { chatId, toolCallId, save });
    }
);

export const toolCallReject = createAsyncThunk<void, { chatId: string, toolCallId: string }, ThunkApiType>(
    "chat/toolCallReject",
    async ({ chatId, toolCallId }, _) => {
        webviewSend('chat/toolCallReject', { chatId, toolCallId });
    }
);

export const stopPrompt = createAsyncThunk<void, { chatId: string }, ThunkApiType>(
    "chat/stopPrompt",
    async ({ chatId }, { dispatch }) => {
        dispatch(markStopRequested(chatId));
        webviewSend('chat/promptStop', { chatId });
    }
);

export const steerPrompt = createAsyncThunk<void, { chatId: string, message: string }, ThunkApiType>(
    "chat/steerPrompt",
    async ({ chatId, message }, _) => {
        webviewSend('chat/promptSteer', { chatId, message });
    }
);

export const steerPromptRemove = createAsyncThunk<void, { chatId: string }, ThunkApiType>(
    "chat/steerPromptRemove",
    async ({ chatId }, { dispatch }) => {
        webviewSend('chat/promptSteerRemove', { chatId });
        dispatch(clearSteerMessage(chatId));
    }
);

/**
 * Rollback and addFlag are answered by the server with a `chat/cleared`
 * followed by a full replay of the kept messages. Mark the chat as
 * `replaying` around that window so the UI doesn't flash the welcome
 * view, hero prompt and message enter animations. The replay is a
 * local synchronous burst, so a short timeout comfortably covers it.
 */
const REPLAY_WINDOW_MS = 1000;

export const rollbackChat = createAsyncThunk<void, { chatId: string, contentId: string }, ThunkApiType>(
    "chat/rollback",
    async ({ chatId, contentId }, { dispatch, getState }) => {
        // A rolled-back user message is removed from the chat by the
        // server — load its text back into the prompt input so the
        // user can tweak and resend it instead of retyping. A flag is
        // kept, only what came after it being removed, so it loads
        // nothing and the draft stays.
        const messages = getState().chat.chats[chatId]?.messages ?? [];
        const rolledBack = messages.find(msg => msg.type === 'text' && msg.contentId === contentId);
        if (rolledBack && rolledBack.type === 'text') {
            dispatch(setPrefillPrompt({ chatId, text: rolledBack.value }));
        }
        dispatch(beginReplay({ chatId }));
        webviewSend('chat/rollback', { chatId, contentId });
        setTimeout(() => dispatch(endReplay({ chatId })), REPLAY_WINDOW_MS);
    }
);

/** A flag is a named checkpoint (`text` is required by the server): the name tells flags apart. */
export const addFlag = createAsyncThunk<void, { chatId: string, contentId: string, text: string }, ThunkApiType>(
    "chat/addFlag",
    async ({ chatId, contentId, text }, { dispatch }) => {
        dispatch(beginReplay({ chatId }));
        webviewSend('chat/addFlag', { chatId, contentId, text });
        setTimeout(() => dispatch(endReplay({ chatId })), REPLAY_WINDOW_MS);
    }
);

export const removeFlag = createAsyncThunk<void, { chatId: string, contentId: string }, ThunkApiType>(
    "chat/removeFlag",
    async ({ chatId, contentId }, { dispatch }) => {
        webviewSend('chat/removeFlag', { chatId, contentId });
        dispatch(removeFlagMessage({ chatId, contentId }));
    }
);

export const forkFromFlag = createAsyncThunk<void, { chatId: string, contentId: string }, ThunkApiType>(
    "chat/fork",
    async ({ chatId, contentId }, _) => {
        webviewSend('chat/fork', { chatId, contentId });
    }
);

export const queryContext = createAsyncThunk<void, { chatId?: string, query: string, contexts: ChatPreContext[] }, ThunkApiType>(
    "chat/queryContext",
    async ({ chatId, query, contexts }, _) => {
        webviewSend('chat/queryContext', { chatId, query, contexts });
    }
);

export const queryCommands = createAsyncThunk<void, { chatId?: string, query: string }, ThunkApiType>(
    "chat/queryCommands",
    async ({ chatId, query }, _) => {
        webviewSend('chat/queryCommands', { chatId, query });
    }
);

export const queryFiles = createAsyncThunk<void, { chatId?: string, query: string }, ThunkApiType>(
    "chat/queryFiles",
    async ({ chatId, query }, _) => {
        webviewSend('chat/queryFiles', { chatId, query });
    }
);

export const answerQuestion = createAsyncThunk<void, { chatId: string, answer: string }, ThunkApiType>(
    "chat/answerQuestion",
    async ({ chatId, answer }, { dispatch, getState }) => {
        const state = getState();
        const chat = state.chat.chats[chatId];
        if (!chat?.pendingQuestion) return;

        const requestId = chat.pendingQuestion.requestId;
        webviewSend('chat/answerQuestion', { requestId, answer, cancelled: false });
        dispatch(clearPendingQuestion({ chatId }));
    }
);

export const cancelQuestion = createAsyncThunk<void, { chatId: string }, ThunkApiType>(
    "chat/cancelQuestion",
    async ({ chatId }, { dispatch, getState }) => {
        const state = getState();
        const chat = state.chat.chats[chatId];
        if (!chat?.pendingQuestion) return;

        const requestId = chat.pendingQuestion.requestId;
        webviewSend('chat/answerQuestion', { requestId, answer: null, cancelled: true });
        dispatch(clearPendingQuestion({ chatId }));
    }
);

/**
 * Fetch the list of resumable chats from the server and cache it on
 * `state.chat.resumableChats`. Drops entries that the server-side
 * projection might leak even though it shouldn't — defensive against
 * older server versions where:
 *   - legacy rows produced nil ids (fixed in eca commit 98b85d6e), and
 *   - subagent chats without an explicit `:subagent` flag slip into
 *     the list (identified by their `subagent-` id prefix).
 *
 * On any RPC failure the cache is set to an empty array so the hint
 * stays hidden — better than leaving the user staring at a broken
 * "Resume" affordance that does nothing — and the thunk resolves to
 * `null`, telling `/resume` the host can't list chats (eca-web's
 * remote API has no `chat/list`), so it goes to the server instead.
 */
export const listChats = createAsyncThunk<ChatSummary[] | null, void, ThunkApiType>(
    "chat/list",
    async (_, { dispatch }) => {
        try {
            // All of them, as eca-emacs and eca-cli list them: the
            // picker filters by title, so older chats stay findable.
            const result = await webviewSendAndGet('chat/list', { sortBy: 'updatedAt' });
            if (!result || result.error) {
                if (result?.error) {
                    console.error('chat/list failed:', result.error);
                }
                dispatch(setResumableChats([]));
                dispatch(setChatListSupported(false));
                return null;
            }
            const chats: ChatSummary[] = ((result.chats ?? []) as ChatSummary[]).filter(
                (c) => c.id && !c.id.startsWith('subagent-'),
            );
            dispatch(setResumableChats(chats));
            dispatch(setChatListSupported(true));
            return chats;
        } catch (err) {
            console.error('chat/list error:', err);
            dispatch(setResumableChats([]));
            dispatch(setChatListSupported(false));
            return null;
        }
    }
);

/**
 * Resume a persisted chat. Two phases:
 *
 *   1. **Optimistic update (synchronous):** dispatches `beginResume`,
 *      which pre-creates the chat slot with the picker-known title,
 *      switches selection to it, and drops the originating empty
 *      placeholder. The user sees an instant tab swap and a small
 *      "Resuming…" placeholder where the welcome view would otherwise
 *      sit — no lingering empty-chat surface while the server replays.
 *
 *   2. **Server replay:** the `chat/open` request causes the server
 *      to emit `chat/cleared` → `chat/opened` → N × `chat/contentReceived`
 *      → `config/updated` BEFORE the response returns. Those flow
 *      through the regular RootWrapper listeners; `chatOpened` is
 *      idempotent (the slot exists, only title is updated) and
 *      `processContentEvent` fills messages, clearing the `resuming`
 *      flag on the first event.
 *
 * On `{found: false}` or RPC error the thunk rejects. The optimistic
 * chat slot is left in place — the user sees a chat with title but no
 * content. A rollback path could restore the originating placeholder
 * if this turns out to be confusing in practice.
 */
export const openChat = createAsyncThunk<
    { chatId: string; title?: string },
    { chatId: string; originatingChatId?: string; title?: string },
    ThunkApiType
>(
    "chat/open",
    async ({ chatId, originatingChatId, title }, { dispatch }) => {
        // Phase 1: optimistic UI update — fires synchronously before
        // any await so the picker's `onClose()` + this dispatch batch
        // into a single React render.
        dispatch(beginResume({ chatId, title, originatingChatId }));

        try {
            // Phase 2: server replay.
            const result = await webviewSendAndGet('chat/open', { chatId });
            if (result?.error) {
                throw new Error(result.error.message ?? 'Failed to open chat');
            }
            // The server emits `{:found? bool ...}` and `csk/->camelCaseString`
            // preserves the trailing `?` on the wire — so the JSON we receive
            // has key `"found?"` literally. Accept both shapes so we don't
            // care which side of a future server-side rename we're on.
            const found = result?.found ?? result?.['found?'];
            if (!found) {
                throw new Error('Chat not found');
            }
            return { chatId: result.chatId ?? chatId, title: result.title };
        } catch (err) {
            // Phase 3 (failure path): rollback the optimistic chat slot
            // so the user isn't stranded on a ghost chat with a stuck
            // "Resuming…" spinner that never resolves.
            dispatch(rollbackResume({ chatId }));
            throw err;
        }
    }
);

/**
 * The model, agent and variant a prompt in `chatId` goes with: the chat's
 * own selection (set via scoped `config/updated`), else the global
 * last-known mirrors, else the first available.
 */
function promptSelection(state: State, chatId: string) {
    const chat = state.chat.chats[chatId];
    const model = chat?.selectedModel
        || state.server.config.chat.selectModel
        || state.server.config.chat.models[0];
    const agent = chat?.selectedAgent
        || state.server.config.chat.selectAgent
        || state.server.config.chat.agents[0];
    const variant = chat?.selectedVariant !== undefined
        ? chat.selectedVariant
        : state.server.config.chat.selectedVariant;
    return { model, agent, variant };
}

export const sendPromptToCurrentChat = createAsyncThunk<void, { prompt: string }, ThunkApiType>(
    "chat/sendPromptToCurrentChat",
    async ({ prompt }, { dispatch, getState }) => {
        const state = getState();
        const chatId = state.chat.selectedChat;
        const { model, agent, variant } = promptSelection(state, chatId);
        if (model && agent) {
            dispatch(sendPrompt({ prompt, chatId, model, agent, variant }));
        }
    }
);

export const IMPLEMENT_PLAN_PROMPT = 'Implement the plan above.';

/**
 * Desktop "Plan ready": the chat switches to the code agent and asks it
 * to carry out the plan — or, with `edit`, puts that request in the
 * composer (before what's typed) to add to it first.
 */
export const implementPlan = createAsyncThunk<void, { chatId: string, edit?: boolean }, ThunkApiType>(
    "chat/implementPlan",
    async ({ chatId, edit }, { dispatch, getState }) => {
        dispatch(dismissPlanReady(chatId));
        dispatch(setChatSelection({ chatId, agent: 'code' }));
        webviewSend('chat/selectedAgentChanged', { chatId, agent: 'code' });
        const state = getState();
        if (edit) {
            const draft = state.chat.chats[chatId]?.promptDraft?.trim();
            dispatch(setPrefillPrompt({ chatId, text: `${IMPLEMENT_PLAN_PROMPT} ${draft ?? ''}` }));
            return;
        }
        const { model, variant } = promptSelection(state, chatId);
        dispatch(sendPrompt({ chatId, prompt: IMPLEMENT_PLAN_PROMPT, agent: 'code', model, variant }));
    }
);

export type RollbackInclude = 'messages' | 'tools';

function errorText(result: unknown, fallback: string): string | null {
    const error = (result as { error?: { message?: string; code?: string } } | null)?.error;
    return error ? (error.message || error.code || fallback) : null;
}

/**
 * Roll back to before a prompt (desktop's Rollback ▾): `include` picks the
 * conversation (`messages`), the files ECA's tools changed (`tools`), or
 * both. Waits for the server's answer and tells what happened. A rolled-
 * back conversation puts the prompt back in the composer.
 */
export const rollbackTo = createAsyncThunk<boolean, { chatId: string, contentId: string, include: RollbackInclude[], files?: number }, ThunkApiType>(
    "chat/rollbackTo",
    async ({ chatId, contentId, include, files }, { dispatch, getState }) => {
        const messages = getState().chat.chats[chatId]?.messages ?? [];
        const prompt = messages.find((msg) => msg.type === 'text' && msg.contentId === contentId);
        const conversation = include.includes('messages');
        if (conversation) dispatch(beginReplay({ chatId }));
        let error: string | null = null;
        try {
            const result = await webviewSendAndGet('chat/rollback', { chatId, contentId, include }, 15000);
            error = errorText(result, 'The rollback failed.');
        } catch {
            error = 'ECA didn’t answer the rollback.';
        }
        if (conversation) setTimeout(() => dispatch(endReplay({ chatId })), REPLAY_WINDOW_MS);
        if (error) {
            desktopAction('toast', { kind: 'danger', icon: 'alertCircle', title: 'Rollback failed', text: error, timeout: 7000 });
            return false;
        }
        if (conversation && prompt?.type === 'text') dispatch(setPrefillPrompt({ chatId, text: prompt.value }));
        const restored = include.includes('tools') && files ? `${files} file${files === 1 ? '' : 's'} restored. ` : '';
        desktopAction('toast', {
            kind: 'ok', icon: 'undo', title: conversation ? 'Rolled back' : 'Files restored',
            text: conversation ? `${restored}Your prompt is back in the composer.` : restored.trim() || 'Files restored.',
            timeout: 5000,
        });
        return true;
    }
);

/** Fork a chat at a prompt (inclusive): the copy opens in the background, the user stays. */
export const forkFromPrompt = createAsyncThunk<void, { chatId: string, contentId: string }, ThunkApiType>(
    "chat/forkFromPrompt",
    async ({ chatId, contentId }) => {
        let result: { chatId?: string } | null = null;
        try {
            result = await webviewSendAndGet('chat/fork', { chatId, contentId }, 15000);
        } catch {
            result = null;
        }
        if (result?.chatId) {
            desktopAction('toast', { kind: 'ok', icon: 'branch', title: 'Forked', text: 'A copy of this chat up to that prompt is in the sidebar.', timeout: 5000 });
        } else {
            const error = errorText(result, '') || 'That prompt wasn’t found.';
            desktopAction('toast', { kind: 'danger', icon: 'alertCircle', title: 'Fork failed', text: error, timeout: 7000 });
        }
    }
);

/**
 * "Ask aside": a side question about `chatId`, answered in its side panel
 * by a chat of its own that starts as a fork of it (`chat/inlinePrompt`
 * with `sourceChatId`), so this chat's history doesn't get it. One aside
 * chat per chat: follow-ups go to the same one.
 */
export const askAside = createAsyncThunk<void, { chatId: string, message: string }, ThunkApiType>(
    "chat/askAside",
    async ({ chatId, message }, { dispatch, getState }) => {
        let asideChatId = getState().desktop.asides[chatId];
        if (!asideChatId) {
            asideChatId = newChatId();
            dispatch(setAsideChat({ chatId, asideChatId }));
        }
        dispatch(ensureChat({ chatId: asideChatId }));
        try {
            const result = await webviewSendAndGet('chat/inlinePrompt', { chatId: asideChatId, sourceChatId: chatId, message }, 30000);
            const error = errorText(result, 'The side question failed.');
            if (error) desktopAction('toast', { kind: 'danger', icon: 'alertCircle', title: 'Side question failed', text: error, timeout: 7000 });
        } catch {
            // No answer in time: the reply still streams in when it comes.
        }
    }
);

// ── Long chats (hosts with `incrementalUpdates`, see `Chat.history`) ──

/** Messages per page as the reader scrolls up; "Search all" asks for bigger ones. */
const HISTORY_PAGE = 50;
const HISTORY_PAGE_ALL = 200;

/**
 * Open the chat again at its newest messages (the server clears and
 * replays them): its history changed in a way the loaded part can't
 * follow — a stale page cursor, a rollback to a message not loaded.
 */
export const reopenChat = createAsyncThunk<void, { chatId: string }, ThunkApiType>(
    "chat/reopen",
    async ({ chatId }, { dispatch }) => {
        dispatch(beginReplay({ chatId }));
        try {
            await webviewSendAndGet('chat/open', { chatId, limit: HISTORY_PAGE }, 30000);
        } catch (err) {
            console.warn('[ECA] Re-opening the chat failed:', err);
        }
        setTimeout(() => dispatch(endReplay({ chatId })), REPLAY_WINDOW_MS);
    }
);

/**
 * The page of messages before the loaded ones, put above them. True when
 * one came in. A stale cursor (the history changed meanwhile) opens the
 * chat again at its newest messages.
 */
export const loadOlderMessages = createAsyncThunk<boolean, { chatId: string, limit?: number }, ThunkApiType>(
    "chat/loadOlderMessages",
    async ({ chatId, limit }, { dispatch, getState }) => {
        const history = getState().chat.chats[chatId]?.history;
        if (!history?.beforeCursor || history.loading) return false;
        const cursor = history.beforeCursor;
        dispatch(setHistoryLoading({ chatId, loading: true, failed: false }));
        let result: { contents?: ChatContentReceivedParams[], meta?: ChatHistoryMeta, error?: { code?: string, message?: string } } | null;
        try {
            result = await webviewSendAndGet('chat/history', { chatId, before: cursor, limit: limit ?? HISTORY_PAGE }, 30000);
        } catch {
            result = null;
        }
        // Cleared or opened again meanwhile: that page no longer fits.
        if (getState().chat.chats[chatId]?.history?.beforeCursor !== cursor) return false;
        if (result?.error?.code === 'cursor_expired') {
            dispatch(setHistoryLoading({ chatId, loading: false }));
            await dispatch(reopenChat({ chatId }));
            return false;
        }
        if (!result || result.error || !Array.isArray(result.contents)) {
            if (result?.error) console.warn('[ECA] Loading older messages failed:', result.error);
            dispatch(setHistoryLoading({ chatId, loading: false, failed: true }));
            return false;
        }
        dispatch(prependHistory({ chatId, contents: result.contents, meta: result.meta }));
        return true;
    }
);

/** Every older message of the chat, page after page (find's "Search all"). */
export const loadAllHistory = createAsyncThunk<void, { chatId: string }, ThunkApiType>(
    "chat/loadAllHistory",
    async ({ chatId }, { dispatch, getState }) => {
        const history = () => getState().chat.chats[chatId]?.history;
        if (!history()?.beforeCursor || history()?.loadingAll) return;
        dispatch(setHistoryLoading({ chatId, loading: !!history()?.loading, all: true, failed: false }));
        try {
            // A page already on its way (scrolling up) comes first.
            for (let wait = 0; history()?.loading && wait < 300; wait++) {
                await new Promise((resolve) => setTimeout(resolve, 100));
            }
            for (let pages = 0; history()?.beforeCursor && pages < 1000; pages++) {
                const loaded = (await dispatch(loadOlderMessages({ chatId, limit: HISTORY_PAGE_ALL }))).payload;
                if (!loaded) break;
            }
        } finally {
            dispatch(setHistoryLoading({ chatId, loading: false, all: false }));
        }
    }
);

/**
 * `chat/truncated` (a rollback done in place): drop the end of the
 * transcript — or, when the message isn't loaded here, open the chat
 * again at its newest messages.
 */
export const applyTruncation = createAsyncThunk<void, ChatTruncatedParams, ThunkApiType>(
    "chat/applyTruncation",
    async (params, { dispatch, getState }) => {
        const chat = getState().chat.chats[params.chatId];
        if (!chat) return;
        const id = params.afterContentId ?? params.contentId;
        if (id && lastIndexOfMessage(chat.messages, id) >= 0) {
            dispatch(truncateMessages(params));
        } else {
            await dispatch(reopenChat({ chatId: params.chatId }));
        }
    }
);

/**
 * Retry a turn that failed (rate limit, network, provider error…): take
 * the failed prompt and everything after it out of the conversation —
 * messages only, files stay as they are — then send the prompt again, so
 * the chat reads as if the failure never happened and the model doesn't
 * get the prompt twice (the server keeps a failed prompt for the next one).
 * When the host can't roll back (no answer), the prompt is just sent again.
 */
export const retryPrompt = createAsyncThunk<void, { chatId: string, contentId: string, prompt: string, include?: RollbackInclude[] }, ThunkApiType>(
    "chat/retryPrompt",
    async ({ chatId, contentId, prompt, include }, { dispatch, getState }) => {
        const { model, agent, variant } = promptSelection(getState(), chatId);
        if (!model || !agent) return;
        dispatch(beginReplay({ chatId }));
        try {
            const result = await webviewSendAndGet('chat/rollback', { chatId, contentId, include: include ?? ['messages'] }, 10000);
            if (result?.error) console.warn('[ECA] Retry: the rollback failed, sending again anyway:', result.error);
        } catch (err) {
            console.warn('[ECA] Retry: no rollback answer, sending again:', err);
        }
        setTimeout(() => dispatch(endReplay({ chatId })), REPLAY_WINDOW_MS);
        dispatch(sendPrompt({ prompt, chatId, model, agent, variant }));
    }
);
