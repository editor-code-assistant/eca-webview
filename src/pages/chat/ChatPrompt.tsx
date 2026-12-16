import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { shallowEqual, useSelector } from "react-redux";
import { AnimatePresence, motion } from "framer-motion";
import { SyncLoader } from "react-spinners";
import { useStickyString, useWebviewListener, webviewSend, webviewSendAndGet } from "../../hooks";
import { State, useEcaDispatch } from "../../redux/store";
import { answerQuestion, cancelQuestion, listChats, openChat, queuePrompt, sendPrompt, sendQueuedPrompt, steerPrompt, steerPromptRemove, stopPrompt } from "../../redux/thunks/chat";
import { isLatest, parseResumeCommand, resumableChats as notOpenChats } from "../../resume";
import { addContext, clearPrefillPrompt, pushPromptHistory, QueuedPrompt, removeContexts, setChatSelection, setPromptDraft, setSteerMessage } from "../../redux/slices/chat";
import { selectInitProgressString } from "../../redux/slices/server";
import { SelectBox } from "../components/SelectBox";
import { ChatCommands } from "./ChatCommands";
import { ChatContexts } from "./ChatContexts";
import { ChatFileMentions } from "./ChatFileMentions";
import { ChatResumePicker } from "../components/ChatResumePicker";
import './ChatPrompt.scss';
import { ChatAgent, ChatCommand, ChatContext } from "../../protocol";
import { editorReadInput } from "../../redux/thunks/editor";
import { setImagePreview } from "../../imagePreviews";
import { desktopAction, droppedFilePath, isDesktop, keyLabel } from "../../desktop/link";
import { selectCurrentWorkspace, selectDesktop } from "../../redux/slices/desktop";
import { DesktopComposerBar } from "./desktop/DesktopComposer";
import { DesktopQueueTray } from "./desktop/DesktopQueueTray";
import { useDictation } from "../../dictation/useDictation";
import { DictationButton, DictationNote } from "../../dictation/DictationButton";

/** The biggest pasted image attached (the desktop host refuses bigger ones too). */
const MAX_PASTED_IMAGE_BYTES = 20 * 1_048_576;

function formatMB(bytes: number): string {
    return `${(bytes / 1_048_576).toFixed(bytes >= 10 * 1_048_576 ? 0 : 1)} MB`;
}

interface ChatPromptProps {
    enabled: boolean,
    chatId: string,
    heroMode?: boolean,
}

const NO_PROMPTS: QueuedPrompt[] = [];

/** Over 40 lines or 4,000 characters, a paste becomes an attachment (desktop). */
function isLongPaste(text: string): boolean {
    return text.length > 4000 || text.split('\n').length > 40;
}

export const ChatPrompt = memo(({ chatId, enabled, heroMode }: ChatPromptProps) => {
    const [commandCompleting, setCommandCompleting] = useState(false);
    const [fileCompleting, setFileCompleting] = useState(false);
    const [isFocused, setIsFocused] = useState(false);
    // One-shot shake played when the user presses Enter while the server
    // isn't Running. Controlled from handleKeyDown; reset via setTimeout
    // after the CSS animation duration defined in ChatPrompt.scss.
    const [shake, setShake] = useState(false);
    const inputCompleting = commandCompleting || fileCompleting;
    const dispatch = useEcaDispatch();
    // Desktop host: labelled pickers row, and prompts typed while the
    // workspace's server is asleep or starting are queued until it's
    // ready (sending wakes a sleeping one).
    const desktop = isDesktop();
    const workspace = useSelector(selectCurrentWorkspace);
    const queueUntilReady = desktop && !enabled && workspace?.status !== 'failed';

    // The prompt draft lives in redux (per chat) rather than local state
    // so unsent text survives ChatPrompt unmounts — e.g. navigating to
    // the Settings/MCPs page and back. The setter keeps the
    // setState-like signature so call sites read as before.
    const promptValue = useSelector((state: State) => state.chat.chats[chatId]?.promptDraft ?? '');
    const setPromptValue = useCallback((text: string) => {
        dispatch(setPromptDraft({ chatId, text }));
    }, [chatId, dispatch]);

    // Prompt history navigation
    const promptHistory = useSelector((state: State) => state.chat.promptHistory);
    const [historyIndex, setHistoryIndex] = useState(-1);
    const [draftPrompt, setDraftPrompt] = useState('');

    // Per-chat selection: set optimistically the moment the user picks
    // a model/agent/variant (`setChatSelection`) and confirmed by scoped
    // `config/updated` payloads (`applyConfigToChat` in
    // src/redux/slices/chat.ts). When unset we fall back to the global
    // last-known mirrors on `state.server.config.chat` so every new
    // chat starts with the session defaults. These derived values are
    // used directly — no component-local copy — so switching chats or
    // remounting can never desync the SelectBoxes from the state the
    // prompts are actually sent with (issue #19).
    const perChatSelectedModel = useSelector((state: State) => state.chat.chats[chatId]?.selectedModel);
    const perChatSelectedAgent = useSelector((state: State) => state.chat.chats[chatId]?.selectedAgent);
    const perChatSelectedVariant = useSelector((state: State) => state.chat.chats[chatId]?.selectedVariant);

    const globalSelectAgent = useSelector((state: State) => state.server.config.chat.selectAgent);
    const agents = useSelector((state: State) => state.server.config.chat.agents || []);
    const globalSelectModel = useSelector((state: State) => state.server.config.chat.selectModel);
    const models = useSelector((state: State) => state.server.config.chat.models || []);
    const variants = useSelector((state: State) => state.server.config.chat.variants || []);
    const globalSelectedVariant = useSelector((state: State) => state.server.config.chat.selectedVariant);

    const selectedModel = perChatSelectedModel ?? globalSelectModel;
    const selectedAgent = perChatSelectedAgent ?? globalSelectAgent;
    const selectedVariant = perChatSelectedVariant !== undefined ? perChatSelectedVariant : globalSelectedVariant;

    const currentProgress = useSelector((state: State) => state.chat.chats[chatId]?.progress);
    const loading = currentProgress !== undefined;

    // Resume picker. Visible only on an empty chat once we know the
    // server has resumable chats; the cache itself lives on the redux
    // slice (`state.chat.resumableChats`) so the picker can render
    // immediately without a second RPC roundtrip. We refetch whenever
    // we land in a new empty chat to keep `relativeTime()` honest.
    const [resumePickerOpen, setResumePickerOpen] = useState(false);
    // What `/resume <text>` typed after it, filtering the picker.
    const [resumeQuery, setResumeQuery] = useState('');
    const chatIsEmpty = useSelector((state: State) => !!state.chat.chats[chatId]?.isEmpty);
    const chatMessagesEmpty = useSelector((state: State) => (state.chat.chats[chatId]?.messages?.length ?? 0) === 0);
    const listedChats = useSelector((state: State) => state.chat.resumableChats);
    // Chats open in a tab, the current one included, aren't offered:
    // the picker resumes the others, as in eca-emacs.
    const openChatIds = useSelector((state: State) => Object.keys(state.chat.chats), shallowEqual);
    const resumableChats = useMemo(
        () => listedChats && notOpenChats(listedChats, openChatIds),
        [listedChats, openChatIds]);
    const isResumableSlot = chatIsEmpty && chatMessagesEmpty;
    // Desktop lists the workspace's chats on the new-chat screen instead.
    const showResumeHint = !desktop && enabled && isResumableSlot && !currentProgress && (resumableChats?.length ?? 0) > 0;

    // ECA server init-progress line (eca-emacs parity). When the server
    // is still starting up, we prefer this live "N/M · title" over the
    // static "Waiting for ECA server…" so the user can see what the
    // server is actually doing — e.g. "Loading models 2/5". When the
    // server is Running, this selector returns null and the hint is
    // hidden entirely by the `!enabled` guard around the block.
    //
    // `useStickyString` smooths out the rapid start→finish churn of a
    // fast ECA boot so titles don't flicker through for <100 ms each
    // and the whole line doesn't flash in and back out on the same
    // frame. See the hook's comment for minShow/trailingMs semantics.
    const initProgress = useStickyString(useSelector(selectInitProgressString));

    const onStop = () => {
        dispatch(stopPrompt({ chatId }));
    };
    const waitingApproval = useSelector((state: State) => {
        const messages = state.chat.chats[chatId]?.messages ?? [];
        return messages.some(msg => {
            if (msg.type !== 'toolCall') return false;
            if (msg.status === 'run' && msg.manualApproval) return true;
            return msg.subagentMessages?.some(
                sub => sub.type === 'toolCall' && sub.status === 'run' && sub.manualApproval
            ) ?? false;
        });
    });
    const pendingPrompts = useSelector((state: State) => state.chat.chats[chatId]?.pendingPrompts ?? NO_PROMPTS);
    const queuePaused = useSelector((state: State) => !!state.chat.chats[chatId]?.queuePaused);
    const queuePausedReason = useSelector((state: State) => state.chat.chats[chatId]?.queuePausedReason);
    const steerMessage = useSelector((state: State) => state.chat.chats[chatId]?.steerMessage);
    // Desktop setting: Enter queues while ECA works (Ctrl/⌘+Enter steers).
    const enterQueues = useSelector((state: State) => desktop && selectDesktop(state)?.prefs?.enterWhileWorking === 'queue');
    const platform = useSelector((state: State) => selectDesktop(state)?.platform);
    const pendingQuestion = useSelector((state: State) => state.chat.chats[chatId]?.pendingQuestion);
    const isAnswerMode = !!pendingQuestion && !pendingQuestion.answer && !pendingQuestion.cancelled && !!pendingQuestion.allowFreeform;
    const isQuestionPending = !!pendingQuestion && !pendingQuestion.answer && !pendingQuestion.cancelled;

    // Fetch the resumable-chats list whenever the user is sitting in
    // an empty placeholder. Cheap when the cache is already populated
    // (the thunk just overwrites it with the latest); does nothing
    // useful while the server isn't running yet (the host returns an
    // error envelope, the thunk sets the cache to `[]`, and the hint
    // stays hidden). Re-fires on `chatId` change so a brand-new "+"
    // chat picks up a fresh list.
    useEffect(() => {
        if (!desktop && enabled && isResumableSlot) {
            dispatch(listChats());
        }
    }, [enabled, isResumableSlot, chatId]);

    // Auto-send queued prompts when loading finishes — not after a
    // stopped or failed turn (desktop): the queue waits for Send next.
    // Nor while a queued prompt is being edited in the tray: it goes
    // once the edit is done.
    const [queueHold, setQueueHold] = useState(false);
    useEffect(() => {
        if (!loading && pendingPrompts.length > 0 && selectedAgent && !queuePaused && !queueHold) {
            dispatch(sendQueuedPrompt({ chatId }));
        }
    }, [loading, queueHold]);

    // Desktop: send what was queued while the server wasn't ready, once
    // it is (and its config — the agent — has arrived).
    useEffect(() => {
        if (!desktop || !enabled || loading || !selectedAgent || pendingPrompts.length === 0 || queuePaused) return;
        dispatch(sendQueuedPrompt({ chatId }));
    }, [enabled, selectedAgent, chatId]);

    // Send `prompt` to the chat, or steer the running prompt with it.
    const sendOrSteer = (prompt: string) => {
        if (!selectedAgent) return;
        if (loading) {
            dispatch(steerPrompt({ chatId, message: prompt }));
            dispatch(setSteerMessage({ chatId, message: prompt }));
        } else {
            dispatch(sendPrompt({ prompt: prompt, chatId, model: selectedModel, agent: selectedAgent, variant: selectedVariant }));
        }
    };

    // `/resume` (see resume.ts): the resume picker on a fresh list of
    // the chats, filtered by the text typed after it, or `latest` to
    // resume the most recent one right away. This chat, when it's an
    // empty placeholder, closes once a chat is resumed (`beginResume`).
    // A host that can't list chats (eca-web) gets the server's
    // `/resume` instead, `fallback` sending the prompt as typed.
    const resumeFromCommand = async (query: string | undefined, fallback: () => void) => {
        const listed = await dispatch(listChats()).unwrap();
        if (listed === null) {
            fallback();
            return;
        }
        const candidates = notOpenChats(listed, openChatIds);
        if (isLatest(query) && candidates.length > 0) {
            const latest = candidates[0];
            dispatch(openChat({ chatId: latest.id, originatingChatId: chatId, title: latest.title }))
                .unwrap()
                .catch((err) => console.error('Failed to resume chat:', err));
            return;
        }
        setResumeQuery(isLatest(query) ? '' : (query ?? ''));
        setResumePickerOpen(true);
    };

    // A prompt that is the `/resume` command runs on the client, also
    // while a prompt runs, instead of being sent or steered into it
    // (see `resumeFromCommand` for `fallback`). Returns whether it was
    // one.
    const runResumeCommand = (prompt: string, fallback: () => void): boolean => {
        const resume = parseResumeCommand(prompt);
        if (!resume) return false;
        dispatch(pushPromptHistory(prompt));
        setHistoryIndex(-1);
        setDraftPrompt('');
        setPromptValue('');
        resumeFromCommand(resume.query, fallback);
        return true;
    };

    const sendPromptValue = () => {
        const prompt = promptValue.trim();
        if (!prompt || inputCompleting) return;

        // Answer mode: send as question answer instead of chat prompt
        if (isAnswerMode) {
            dispatch(answerQuestion({ chatId, answer: prompt }));
            setPromptValue('');
            return;
        }

        if (runResumeCommand(prompt, () => sendOrSteer(prompt))) return;

        if (selectedAgent) {
            dispatch(pushPromptHistory(prompt));
            setHistoryIndex(-1);
            setDraftPrompt('');
            sendOrSteer(prompt);
            setPromptValue('')
        }
    }

    const queuePromptValue = () => {
        const prompt = promptValue.trim();
        if (prompt && loading && !inputCompleting
            && runResumeCommand(prompt, () => dispatch(queuePrompt({ chatId, prompt })))) {
            return;
        }
        if (prompt && loading && !inputCompleting) {
            dispatch(pushPromptHistory(prompt));
            setHistoryIndex(-1);
            setDraftPrompt('');
            dispatch(queuePrompt({ chatId, prompt }));
            setPromptValue('');
        }
    }

    // Desktop "Stop and send": stop the turn, then send the draft as a
    // new prompt once it has ended (the effect below).
    const [sendAfterStop, setSendAfterStop] = useState<string | null>(null);
    const stopAndSend = () => {
        const prompt = promptValue.trim();
        if (!prompt || inputCompleting || !loading) return;
        // `/resume` opens the picker, the turn going on.
        if (runResumeCommand(prompt, () => {
            setSendAfterStop(prompt);
            dispatch(stopPrompt({ chatId }));
        })) return;
        dispatch(pushPromptHistory(prompt));
        setHistoryIndex(-1);
        setDraftPrompt('');
        setPromptValue('');
        setSendAfterStop(prompt);
        dispatch(stopPrompt({ chatId }));
    }
    useEffect(() => {
        if (loading || sendAfterStop === null || !selectedAgent) return;
        dispatch(sendPrompt({ prompt: sendAfterStop, chatId, model: selectedModel, agent: selectedAgent, variant: selectedVariant }));
        setSendAfterStop(null);
    }, [loading, sendAfterStop]);

    // Desktop, server not ready: queue the prompt (sent by the effect
    // above once it is) and wake the workspace if it's asleep.
    const queueUntilServerReady = () => {
        const prompt = promptValue.trim();
        if (!prompt || inputCompleting || !queueUntilReady) return;
        dispatch(pushPromptHistory(prompt));
        setHistoryIndex(-1);
        setDraftPrompt('');
        dispatch(queuePrompt({ chatId, prompt }));
        setPromptValue('');
        if (workspace?.status === 'sleeping') {
            desktopAction('wake', { workspaceId: workspace.id });
        }
    }

    const shakePrompt = () => {
        setShake(true);
        // Duration matches the prompt-shake keyframes in ChatPrompt.scss.
        window.setTimeout(() => setShake(false), 320);
    }

    const handleModelChanged = (newModel: string) => {
        // Optimistic per-chat update so the pick sticks to this chat
        // immediately (and survives chat switches / host config
        // replays). The server's scoped `config/updated` echo — when
        // the chat is already known server-side — confirms it.
        dispatch(setChatSelection({ chatId, model: newModel }));
        // Include the currently-selected chat id so the server can
        // persist the model on `[:chats chat-id]` and emit a scoped
        // `config/updated` back. The chatId field is optional on the
        // wire — older servers that don't understand it will fall
        // through to the legacy session-wide path.
        webviewSend('chat/selectedModelChanged', {
            ...(chatId ? { chatId } : {}),
            model: newModel,
            ...(selectedVariant ? { variant: selectedVariant } : {}),
        });
    }

    const handleAgentChanged = (newAgent: string) => {
        dispatch(setChatSelection({ chatId, agent: newAgent as ChatAgent }));
        webviewSend('chat/selectedAgentChanged', {
            ...(chatId ? { chatId } : {}),
            agent: newAgent,
        });
    }

    const handleVariantChanged = (newVariant: string) => {
        dispatch(setChatSelection({ chatId, variant: newVariant === 'No variant' ? null : newVariant }));
    }

    const variantOptions = ['No variant', ...[...variants].sort()];

    const handleKeyDown = (e: React.KeyboardEvent) => {
        // A completion menu (commands, @ mentions) took the key on the
        // field first: its Enter picked an item, its Esc closed it. Not
        // also a send, steer or stop — whether or not React has already
        // re-rendered with the picked text.
        if (e.nativeEvent.defaultPrevented) return;

        // ── Escape: layered cancel ──
        //
        // Completion menus (slash commands, @file mentions) attach their own
        // keydown listeners with stopPropagation(), so this branch only runs
        // when no completion menu is open.
        //   1. Cancel a pending askQuestion (both select-option and answer mode).
        //   2. Stop an in-flight generation.
        //   3. Blur the textarea so window-level shortcuts work.
        //
        // Desktop: with a tool call waiting for approval and nothing typed,
        // Enter / Shift+Enter / Esc answer the approval card (its document
        // key listener) instead of sending, stopping or blurring.
        const approvalKey = e.key === "Enter" ? !e.ctrlKey && !e.metaKey && !e.altKey : e.key === "Escape";
        if (desktop && waitingApproval && approvalKey && !promptValue.trim() && !inputCompleting && !isQuestionPending) {
            return;
        }

        if (e.key === "Escape" && !inputCompleting) {
            if (isQuestionPending || isAnswerMode) {
                dispatch(cancelQuestion({ chatId }));
                e.preventDefault();
                return;
            }
            if (loading) {
                dispatch(stopPrompt({ chatId }));
                e.preventDefault();
                return;
            }
            (e.target as HTMLTextAreaElement).blur();
            return;
        }

        // ── Server not ready: Enter is a no-op ──
        //
        // The textarea itself stays editable (drafts survive startup) but
        // pressing Enter must NOT submit and, crucially, must NOT insert a
        // newline (the textarea's default behavior). This single branch
        // swallows Enter + any modifier (plain, Shift, Ctrl, Meta) and
        // triggers a short shake on the prompt card as passive feedback.
        //
        // Desktop: Shift+Enter still adds a line, and Enter queues the
        // prompt until the server is ready (shakes only when it failed).
        if (desktop && !enabled && e.key === "Enter") {
            if (e.shiftKey) return;
            e.preventDefault();
            if (queueUntilReady && promptValue.trim() && !inputCompleting) {
                queueUntilServerReady();
            } else {
                shakePrompt();
            }
            return;
        }
        if (!enabled && e.key === "Enter") {
            e.preventDefault();
            shakePrompt();
            return;
        }

        // While ECA works, Enter steers and Ctrl/⌘+Enter queues — or
        // the other way round (desktop setting). Otherwise both send.
        const modEnter = e.key === "Enter" && (e.ctrlKey || e.metaKey);
        if ((modEnter || (e.key === "Enter" && !e.shiftKey)) && enabled) {
            e.preventDefault();
            if (!loading || isAnswerMode) sendPromptValue();
            else if (modEnter !== enterQueues) queuePromptValue();
            else sendPromptValue();
            return;
        }

        // Don't cycle history while a completion menu is open
        if (inputCompleting) return;

        // Prompt history: Up/Down arrows only when cursor is at the very
        // start (ArrowUp) or very end (ArrowDown) of the text. This avoids
        // hijacking arrow navigation on visually-wrapped long lines.
        const textarea = e.target as HTMLTextAreaElement;
        const cursorAtStart = textarea.selectionStart === 0 && textarea.selectionEnd === 0;
        const cursorAtEnd = textarea.selectionStart === promptValue.length;
        if (e.key === "ArrowUp" && cursorAtStart && promptHistory.length > 0) {
            e.preventDefault();
            if (historyIndex === -1) {
                setDraftPrompt(promptValue);
                const newIndex = promptHistory.length - 1;
                setHistoryIndex(newIndex);
                setPromptValue(promptHistory[newIndex]);
            } else if (historyIndex > 0) {
                const newIndex = historyIndex - 1;
                setHistoryIndex(newIndex);
                setPromptValue(promptHistory[newIndex]);
            }
            return;
        }

        if (e.key === "ArrowDown" && cursorAtEnd && historyIndex !== -1) {
            e.preventDefault();
            if (historyIndex < promptHistory.length - 1) {
                const newIndex = historyIndex + 1;
                setHistoryIndex(newIndex);
                setPromptValue(promptHistory[newIndex]);
            } else {
                setHistoryIndex(-1);
                setPromptValue(draftPrompt);
            }
            return;
        }
    }

    const inputRef = useRef<HTMLTextAreaElement>(null);
    useEffect(() => {
        inputRef.current?.focus();
    }, [enabled, chatId]);

    // Voice dictation (src/dictation): the transcript goes in at the
    // caret, a space apart from a word before it, unsent — as eca-emacs.
    const insertDictation = useCallback((text: string) => {
        const input = inputRef.current;
        const value = input?.value ?? promptValue;
        const at = input ? input.selectionEnd : value.length;
        const before = value.slice(0, at);
        const spacer = before && !/\s$/.test(before) ? ' ' : '';
        const caret = before.length + spacer.length + text.length;
        setPromptValue(before + spacer + text + value.slice(at));
        requestAnimationFrame(() => {
            input?.focus();
            input?.setSelectionRange(caret, caret);
        });
    }, [promptValue, setPromptValue]);
    const dictation = useDictation({
        chatId,
        model: selectedModel,
        enabled: enabled && !(isQuestionPending && !isAnswerMode),
        insert: insertDictation,
    });

    // One-shot prompt prefill (e.g. the text of a rolled-back message).
    const prefillPrompt = useSelector((state: State) => state.chat.chats[chatId]?.prefillPrompt);
    useEffect(() => {
        if (prefillPrompt !== undefined) {
            setPromptValue(prefillPrompt);
            dispatch(clearPrefillPrompt(chatId));
            inputRef.current?.focus();
        }
    }, [prefillPrompt, chatId]);

    useWebviewListener('chat/focusPrompt', () => {
        inputRef.current?.focus();
    });

    const onPromptChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
        setPromptValue(event.target.value);
        // "/ Commands" found nothing to list: the draft stays in the history.
        if (draftUnderCommands.current && !draftUnderCommands.current.opened) draftUnderCommands.current = null;
        // Reset history browsing when the user types manually
        if (historyIndex !== -1) {
            setHistoryIndex(-1);
            setDraftPrompt('');
        }
    }

    // A pasted image: saved to a temp file, attached with a thumbnail.
    // One too big to attach (or that couldn't be saved) is said, not dropped.
    const attachPastedImage = useCallback((file: File, mimeType: string) => {
        const refuse = (size: number) => {
            console.warn(`Pasted image too large to attach: ${size} bytes`);
            desktopAction('toast', {
                kind: 'danger', icon: 'alertCircle', title: 'Image not attached',
                text: `It’s ${formatMB(size)}; images up to ${formatMB(MAX_PASTED_IMAGE_BYTES)} can be attached.`, timeout: 7000,
            });
        };
        // Desktop refuses those (and says so); other hosts decide themselves.
        if (isDesktop() && file.size > MAX_PASTED_IMAGE_BYTES) {
            refuse(file.size);
            return;
        }
        const reader = new FileReader();
        reader.onload = async () => {
            const dataUri = reader.result as string;
            // Strip the data:image/...;base64, prefix to get raw base64
            const base64Data = dataUri.replace(/^data:[^;]+;base64,/, '');
            try {
                const result = await webviewSendAndGet('editor/saveClipboardImage', {
                    base64Data,
                    mimeType,
                });
                if (result?.error === 'too-large') {
                    refuse(typeof result.size === 'number' ? result.size : file.size);
                    return;
                }
                if (result?.error) {
                    console.warn('Pasted image not attached:', result.error);
                    desktopAction('toast', { kind: 'danger', icon: 'alertCircle', title: 'Image not attached', text: 'It couldn’t be saved for the chat.', timeout: 7000 });
                    return;
                }
                if (result?.path) {
                    // Keep the bytes we already have so the context
                    // chip can render an instant thumbnail preview
                    // (see imagePreviews.ts for why not redux).
                    setImagePreview(result.path, dataUri);
                    dispatch(addContext({
                        context: { type: 'file', path: result.path },
                        prompt: 'system',
                    }));
                }
            } catch (err) {
                console.error('Failed to save clipboard image:', err);
            }
        };
        reader.readAsDataURL(file);
    }, [dispatch]);

    // Desktop: a long paste becomes a "Pasted text" attachment, so the
    // prompt stays readable; its note offers to paste it inline instead.
    const addedContexts = useSelector((state: State) => state.chat.chats[chatId]?.addedContexts);
    const [longPaste, setLongPaste] = useState<{ context: ChatContext & { type: 'text' }, start: number, end: number } | null>(null);
    const longPasteAttached = !!longPaste && !!addedContexts?.some((c) => c === longPaste.context
        || (c.type === 'text' && c.label === longPaste.context.label && c.content === longPaste.context.content));

    const onPaste = useCallback((e: React.ClipboardEvent<HTMLTextAreaElement>) => {
        const items = e.clipboardData?.items;
        if (!items) return;

        // Every image pasted at once (not just the first).
        const images = Array.from(items).filter((item) => item.type.startsWith('image/'));
        if (images.length > 0) {
            e.preventDefault();
            images.forEach((item) => {
                const file = item.getAsFile();
                if (file) attachPastedImage(file, item.type);
            });
            return;
        }

        if (!desktop) return;
        const text = e.clipboardData.getData('text/plain');
        if (!isLongPaste(text)) return;
        e.preventDefault();
        const pasted = (addedContexts ?? []).filter((c) => c.type === 'text' && c.label.startsWith('Pasted text')).length;
        const context = { type: 'text' as const, label: pasted ? `Pasted text ${pasted + 1}` : 'Pasted text', content: text };
        dispatch(addContext({ context, prompt: 'system' }));
        const input = e.currentTarget;
        setLongPaste({ context, start: input.selectionStart, end: input.selectionEnd });
    }, [dispatch, attachPastedImage, desktop, addedContexts]);

    const pasteLongInline = () => {
        if (!longPaste) return;
        const { context, start, end } = longPaste;
        dispatch(removeContexts({ chatId, contexts: [context] }));
        setPromptValue(promptValue.slice(0, start) + context.content + promptValue.slice(end));
        setLongPaste(null);
        requestAnimationFrame(() => {
            inputRef.current?.focus();
            const caret = start + context.content.length;
            inputRef.current?.setSelectionRange(caret, caret);
        });
    };

    // Desktop: files and folders dropped on the composer become contexts
    // (by path); images are attached with a thumbnail, like pasted ones
    // (and saved like them when they aren't files, e.g. from a web page).
    const [dropOver, setDropOver] = useState(false);
    const draggingFiles = (e: React.DragEvent) => desktop && Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const onDragOver = (e: React.DragEvent) => {
        if (!draggingFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        if (!dropOver) setDropOver(true);
    };
    const onDragLeave = (e: React.DragEvent) => {
        if (dropOver && !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setDropOver(false);
    };
    const onDrop = (e: React.DragEvent) => {
        if (!draggingFiles(e)) return;
        e.preventDefault();
        setDropOver(false);
        const existing = addedContexts ?? [];
        for (const item of Array.from(e.dataTransfer.items)) {
            if (item.kind !== 'file') continue;
            const file = item.getAsFile();
            if (!file) continue;
            const path = droppedFilePath(file);
            if (!path) {
                if (file.type.startsWith('image/')) attachPastedImage(file, file.type);
                continue;
            }
            const isDir = !!item.webkitGetAsEntry?.()?.isDirectory;
            if (!isDir && file.type.startsWith('image/')) {
                const reader = new FileReader();
                reader.onload = () => {
                    setImagePreview(path, reader.result as string);
                    dispatch(addContext({ context: { type: 'file', path }, prompt: 'system' }));
                };
                reader.readAsDataURL(file);
                continue;
            }
            const type = isDir ? 'directory' as const : 'file' as const;
            if (existing.some((c) => c.type === type && c.path === path)) continue;
            dispatch(addContext({ context: { type, path }, prompt: 'system' }));
        }
        inputRef.current?.focus();
    };

    // Desktop "/ Commands": the commands list, as typing "/" opens it. A
    // draft waits meanwhile: back when the list closes without a pick,
    // and in the prompt history (↑) when a command replaced it.
    const draftUnderCommands = useRef<{ text: string, opened: boolean } | null>(null);
    const openCommands = () => {
        if (promptValue.trim()) {
            dispatch(pushPromptHistory(promptValue));
            draftUnderCommands.current = { text: promptValue, opened: false };
        }
        setPromptValue('/');
        requestAnimationFrame(() => {
            inputRef.current?.focus();
            inputRef.current?.setSelectionRange(1, 1);
        });
    };
    useEffect(() => {
        const waiting = draftUnderCommands.current;
        if (!waiting) return;
        if (commandCompleting) {
            waiting.opened = true;
            return;
        }
        if (!waiting.opened) return;
        draftUnderCommands.current = null;
        if (promptValue === '/' || promptValue === '') setPromptValue(waiting.text);
    }, [commandCompleting]);

    const onFileSelected = (path: string, replaceStart: number, replaceEnd: number) => {
        const before = promptValue.substring(0, replaceStart);
        const after = promptValue.substring(replaceEnd);
        setPromptValue(before + path + after);
        inputRef.current?.focus();
    };

    const onCommandSelected = async (command: ChatCommand) => {
        inputRef.current?.focus();
        let prompt = `/${command.name}`;
        setPromptValue(prompt)

        const args = command.arguments ?? [];
        for (let i = 0; i < args.length; i++) {
            const arg = args[i];
            prompt += " ";
            const message = `Arg: ${arg.name}\nDescription: ${arg.description}\n\nInput value:`;
            const userArgInput = (await dispatch(editorReadInput({ message: message }))).payload as (string | null);

            if (userArgInput) {
                if (userArgInput.indexOf(' ') >= 0) {
                    prompt += `"${userArgInput}"`;
                } else {
                    prompt += userArgInput;
                }
                setPromptValue(prompt)
            }
        }
        setPromptValue(prompt);
        inputRef.current?.focus();
    }

    const sendDisabled = !enabled || inputCompleting || !promptValue.trim() || (isQuestionPending && !isAnswerMode);

    const placeholderText = isAnswerMode
        ? "Answer>"
        : isQuestionPending
            ? "Select an option above..."
            : desktop
                ? (waitingApproval
                    ? "Waiting for your approval above…"
                    : loading
                        ? (enterQueues
                            ? `Queue a follow-up, or steer ECA (${keyLabel('Mod+Enter', platform)})…`
                            : `Steer ECA, or queue a follow-up (${keyLabel('Mod+Enter', platform)})…`)
                        : `${selectedAgent === 'plan' ? 'Plan, research, explore…' : 'Code, ask, build…'}   @ adds context · / for commands`)
                : selectedAgent === 'plan'
                    ? "Plan, research, explore..."
                    : selectedAgent === 'code'
                        ? "Code, ask, build..."
                        : "Ask, plan, build...";

    // Desktop composer row.
    const desktopCanSend = !inputCompleting && !!promptValue.trim() && (!isQuestionPending || isAnswerMode)
        && (enabled || queueUntilReady);
    const desktopSend = () => {
        if (enabled) sendPromptValue();
        else queueUntilServerReady();
        inputRef.current?.focus();
    };
    // The tray's steer Edit: back into the composer, before what's typed.
    const takeBack = (text: string) => {
        setPromptValue(promptValue.trim() ? `${text}\n${promptValue}` : text);
        inputRef.current?.focus();
    };

    return (
        <motion.div
            layout="position"
            layoutDependency={heroMode}
            transition={{
                layout: {
                    type: "spring",
                    stiffness: 260,
                    damping: 34,
                    mass: 0.9,
                },
            }}
            className={['prompt-area', heroMode && 'hero', isFocused && 'focused', loading && 'running', waitingApproval && 'waiting-approval', !enabled && 'waiting', shake && 'shake'].filter(Boolean).join(' ')}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
        >
            {dropOver && (
                <div className="d-drop-overlay" aria-hidden="true">
                    <i className="codicon codicon-cloud-upload" />
                    <b>Drop to add as context</b>
                    <span>Files and folders by their path · images attached</span>
                </div>
            )}
            {desktop && (
                <DesktopQueueTray
                    chatId={chatId}
                    steer={steerMessage}
                    queue={pendingPrompts}
                    paused={queuePaused}
                    pausedReason={queuePausedReason}
                    loading={loading}
                    waitingApproval={waitingApproval}
                    waitingForServer={!enabled}
                    onTakeBack={takeBack}
                    onEditing={setQueueHold}
                />
            )}
            <AnimatePresence initial={false}>
                {currentProgress && (
                    <motion.div
                        key="progress-area"
                        className="progress-area"
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.22, ease: "easeOut" }}
                    >
                        <p>{currentProgress}</p>
                        <SyncLoader className="spinner" size={2} />
                        <div className="divider"></div>
                        <button type="button" onClick={onStop} className="stop">Stop</button>
                    </motion.div>
                )}
                {showResumeHint && (
                    <motion.div
                        key="resume-hint"
                        className="resume-hint"
                        role="button"
                        tabIndex={0}
                        aria-label={`Resume a previous chat (${resumableChats!.length} available)`}
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.22, ease: "easeOut" }}
                        onClick={() => setResumePickerOpen(true)}
                        onKeyDown={(e) => {
                            // Keyboard parity with the click handler — Enter
                            // and Space open the picker. We deliberately
                            // don't bind these on the wrapping prompt card
                            // so users typing in the textarea above aren't
                            // hijacked.
                            if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setResumePickerOpen(true);
                            }
                        }}
                    >
                        <i className="codicon codicon-history" />
                        <span className="resume-hint-text">Resume a previous chat</span>
                        <span className="resume-hint-count">{resumableChats!.length}</span>
                    </motion.div>
                )}
            </AnimatePresence>
            {resumePickerOpen && resumableChats && (
                <ChatResumePicker
                    chats={resumableChats}
                    originatingChatId={chatId}
                    initialQuery={resumeQuery}
                    onClose={() => {
                        setResumePickerOpen(false);
                        setResumeQuery('');
                    }}
                />
            )}
            <ChatContexts enabled={enabled} chatId={chatId} onCommands={desktop ? openCommands : undefined} />
            <ChatCommands
                input={inputRef.current}
                chatId={chatId}
                onCommandSelected={onCommandSelected}
                onCompleting={setCommandCompleting}
            />
            <ChatFileMentions
                input={inputRef.current}
                chatId={chatId}
                promptValue={promptValue}
                onFileSelected={onFileSelected}
                onCompleting={setFileCompleting}
            />
            <DictationNote dictation={dictation} />
            <textarea
                ref={inputRef}
                autoFocus
                value={promptValue}
                onChange={onPromptChange}
                onKeyDown={handleKeyDown}
                onPaste={onPaste}
                onFocus={() => setIsFocused(true)}
                onBlur={() => setIsFocused(false)}
                placeholder={placeholderText}
                className="field"
                disabled={isQuestionPending && !isAnswerMode}
                aria-label={isAnswerMode ? "Answer question" : "Chat prompt"}
            />
            {desktop && longPaste && longPasteAttached && (
                <div className="d-paste-note">
                    <i className="codicon codicon-note" aria-hidden="true" />
                    <span>The long paste became an attachment ({longPaste.context.content.split('\n').length} lines), so the prompt stays readable.</span>
                    <a role="button" tabIndex={0} onClick={pasteLongInline} onKeyDown={(e) => { if (e.key === 'Enter') pasteLongInline(); }}>Paste it inline instead</a>
                </div>
            )}
            {!desktop && enabled && (
                <div className="toolbar">
                    <SelectBox
                        id="select-agent"
                        defaultOption={selectedAgent}
                        onSelected={handleAgentChanged}
                        options={agents}
                        title="Select agent"
                    />
                    <SelectBox
                        id="select-model"
                        defaultOption={selectedModel}
                        onSelected={handleModelChanged}
                        options={models}
                        title="Select model"
                    />
                    <SelectBox
                        id="select-variant"
                        defaultOption={selectedVariant || 'No variant'}
                        onSelected={handleVariantChanged}
                        options={variantOptions}
                        title="Select variant"
                    />
                </div>
            )}
            {!desktop && !enabled && (
                // Inline "waiting for server" hint shown in place of the
                // toolbar. Gives users who are already focused on the
                // prompt a local explanation for why Enter is inert —
                // without requiring them to look back up at the main
                // startup-card. When the server has started emitting
                // $/progress notifications we swap the generic copy for
                // the live "N/M · title" line so the hint and the main
                // indicator stop repeating the same generic message
                // (before this wiring the user would see "Starting ECA
                // server…" AND "Waiting for ECA server…" at once).
                //
                // AnimatePresence + motion.span cross-fades the text
                // whenever the displayed string changes (e.g. progress
                // appearing, new title, then falling back to the
                // generic copy once init settles). The status-dot is
                // intentionally kept outside the animated element so
                // its pulse animation isn't interrupted on every swap.
                <div className="prompt-waiting-hint" aria-hidden="true">
                    <span className="status-dot" />
                    <AnimatePresence mode="wait" initial={false}>
                        <motion.span
                            key={initProgress ?? 'waiting'}
                            initial={{ opacity: 0, y: 2 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -2 }}
                            transition={{ duration: 0.18, ease: "easeOut" }}
                        >
                            {initProgress ?? 'Waiting for ECA server…'}
                        </motion.span>
                    </AnimatePresence>
                </div>
            )}
            {!desktop && steerMessage && (
                <div className="steer-indicator" title={steerMessage}>
                    <span
                        className="steer-text"
                        onClick={() => {
                            // Edit: pull the pending steer back into the input.
                            dispatch(steerPromptRemove({ chatId }));
                            setPromptValue(steerMessage);
                            inputRef.current?.focus();
                        }}
                    >
                        Steering: {steerMessage.length > 40 ? steerMessage.substring(0, 40) + '...' : steerMessage}
                    </span>
                    <button
                        className="steer-remove"
                        onClick={() => dispatch(steerPromptRemove({ chatId }))}
                        title="Remove steering message"
                        aria-label="Remove steering message"
                    >
                        <i className="codicon codicon-close" />
                    </button>
                </div>
            )}
            {desktop ? (
                <>
                    <DesktopComposerBar
                        chatId={chatId}
                        enabled={enabled}
                        loading={loading}
                        approvalKeys={waitingApproval && !promptValue.trim()}
                        agents={agents}
                        models={models}
                        variants={variants}
                        selectedAgent={selectedAgent}
                        selectedModel={selectedModel}
                        selectedVariant={selectedVariant}
                        onAgent={handleAgentChanged}
                        onModel={handleModelChanged}
                        onVariant={(variant) => dispatch(setChatSelection({ chatId, variant }))}
                        canSend={desktopCanSend}
                        enterQueues={enterQueues}
                        onSend={desktopSend}
                        onSteer={() => { sendPromptValue(); inputRef.current?.focus(); }}
                        onQueue={() => { queuePromptValue(); inputRef.current?.focus(); }}
                        onStopAndSend={() => { stopAndSend(); inputRef.current?.focus(); }}
                        onStop={onStop}
                        focusInput={() => inputRef.current?.focus()}
                        dictation={dictation}
                    />
                </>
            ) : (
                <>
                    {pendingPrompts.length > 0 && (
                        <div className="queue-indicator">Queued: {pendingPrompts.length} message{pendingPrompts.length > 1 ? 's' : ''}</div>
                    )}
                    <div className="spacing"></div>
                    <DictationButton dictation={dictation} variant="classic" />
                    <div className="send">
                        <i
                            onClick={sendDisabled ? undefined : sendPromptValue}
                            className={`codicon codicon-send${sendDisabled ? ' disabled' : ''}`}
                            role="button"
                            aria-label="Send message"
                            aria-disabled={sendDisabled}
                            tabIndex={sendDisabled ? -1 : 0}
                        />
                    </div>
                </>
            )}
        </motion.div>
    );
});
