import { RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { useSelector } from 'react-redux';
import { AnimatePresence, motion } from 'framer-motion';
import { ChatMessage } from '../../redux/slices/chat';
import { ServerStatus } from '../../redux/slices/server';
import { State, useEcaDispatch } from '../../redux/store';
import { addFlag, forkFromFlag, removeFlag, retryPrompt, rollbackChat, sendPromptToCurrentChat } from '../../redux/thunks/chat';
import { editorReadInput } from '../../redux/thunks/editor';
import { isDesktop } from '../../desktop/link';
import { setChangesTurn } from '../../redux/slices/desktop';
import { DesktopPlanReady } from './desktop/DesktopPlanReady';
import { DesktopPrompt } from './desktop/DesktopPrompt';
import { DesktopTurnSummary } from './desktop/DesktopTurnSummary';
import { collectFileChanges } from './desktop/workbench';
import { useWorkbench } from './desktop/workbenchContext';
import { MessageErrorFallback, captureComponentStack } from '../components/ErrorFallback';
import { ChatErrorCard } from './ChatErrorCard';
import { ChatHook } from './ChatHook';
import { ChatImage } from './ChatImage';
import './ChatMessages.scss';
import { ChatQuestion } from './ChatQuestion';
import { ChatReason } from './ChatReason';
import { ChatSources } from './ChatSources';
import { ChatTextMessage } from './ChatTextMessage';
import { ChatFlag } from './ChatFlag';
import { ChatToolCall } from './ChatToolCall';
import { ChatTurnUsage } from './ChatTurnUsage';

const messageVariants = {
    hidden: { opacity: 0, y: 6 },
    visible: { opacity: 1, y: 0 },
};

const messageTransition = {
    type: "spring" as const,
    stiffness: 500,
    damping: 35,
    mass: 0.8,
};

interface ChatMessagesProps {
    children: React.ReactNode,
    chatId: string,
}

export function ChatMessages({ chatId, children }: ChatMessagesProps) {
    const dispatch = useEcaDispatch();
    const messages = useSelector((state: State) => state.chat.chats[chatId]?.messages ?? []);
    const pendingQuestion = useSelector((state: State) => state.chat.chats[chatId]?.pendingQuestion);
    // While the server replays the chat (rollback/addFlag) the messages
    // remount in a quick burst — entering them with the usual animation
    // makes the whole chat visibly flicker.
    const replaying = useSelector((state: State) => !!state.chat.chats[chatId]?.replaying);

    // Track how many messages existed on first render so we only animate new ones
    const initialCountRef = useRef(messages.length);

    const scrollRef = useRef<HTMLDivElement>(null);
    const { userScrolled, scrollToBottom } = useAutoScroll(scrollRef, messages);

    // Stable identities (useCallback + contentId passed by the child) so the
    // memo on ChatTextMessage/ChatFlag holds while other messages stream.
    // Inline `() => ...` props recreated per render used to defeat those
    // memos, forcing every markdown message to re-parse (and Prism to
    // re-highlight) ~30x/s during streaming — saturating the main thread
    // and swallowing clicks like the Stop button (issue #18).
    const onRollbackClicked = useCallback((contentId: string) => {
        dispatch(rollbackChat({ chatId, contentId }));
    }, [dispatch, chatId]);

    // A flag is a named checkpoint: ask for the name (Esc cancels).
    const onAddFlagClicked = useCallback(async (contentId: string) => {
        const name = (await dispatch(editorReadInput({ message: 'Name this flag (a checkpoint to fork or roll back to)' }))).payload as string | null;
        if (name === null || name === undefined) return;
        dispatch(addFlag({ chatId, contentId, text: name.trim() || 'Checkpoint' }));
    }, [dispatch, chatId]);

    const onForkFromFlagClicked = useCallback((contentId: string) => {
        dispatch(forkFromFlag({ chatId, contentId }));
    }, [dispatch, chatId]);

    const onRemoveFlagClicked = useCallback((contentId: string) => {
        dispatch(removeFlag({ chatId, contentId }));
    }, [dispatch, chatId]);

    // A failed turn's error card offers Retry while it's still the latest
    // turn: the prompt it retries is the last user message before it.
    const lastUserIndex = useMemo(() => {
        for (let i = messages.length - 1; i >= 0; i--) {
            const m = messages[i];
            if (m.type === 'text' && m.role === 'user') return i;
        }
        return -1;
    }, [messages]);
    const lastUser = lastUserIndex >= 0 ? messages[lastUserIndex] : undefined;
    const retryContentId = lastUser?.type === 'text' ? lastUser.contentId : undefined;
    const retryText = lastUser?.type === 'text' ? lastUser.value : undefined;
    // Desktop only for now: Retry waits for the host to answer the rollback.
    const onRetryClicked = useMemo(() => (isDesktop() && retryContentId && retryText
        ? () => { dispatch(retryPrompt({ chatId, contentId: retryContentId, prompt: retryText })); }
        : undefined), [dispatch, chatId, retryContentId, retryText]);
    const onCompactClicked = useCallback(() => {
        dispatch(sendPromptToCurrentChat({ prompt: '/compact' }));
    }, [dispatch]);

    // Desktop: each turn that edited files ends with "Edited N files ·
    // Review", under its usage line (turnUsage index → the turn's files).
    const desktop = isDesktop();
    const workbench = useWorkbench();
    const turnSummaries = useMemo(() => {
        const out = new Map<number, { contentId: string; files: number; added: number; removed: number }>();
        if (!desktop) return out;
        let start = -1;
        messages.forEach((m, i) => {
            if (m.type === 'text' && m.role === 'user') start = i;
            if (m.type !== 'turnUsage' || start < 0) return;
            const prompt = messages[start];
            const contentId = prompt.type === 'text' ? prompt.contentId : undefined;
            const groups = collectFileChanges(messages.slice(start, i)).filter((g) => g.edits.some((e) => !e.pending));
            if (contentId && groups.length) {
                out.set(i, {
                    contentId,
                    files: groups.length,
                    added: groups.reduce((n, g) => n + g.added, 0),
                    removed: groups.reduce((n, g) => n + g.removed, 0),
                });
            }
        });
        return out;
    }, [messages, desktop]);
    const onReviewTurn = useCallback((contentId: string) => {
        dispatch(setChangesTurn(contentId));
        workbench.openTab('changes');
    }, [dispatch, workbench]);

    // Desktop: a plan agent's turn that went well ends with "Plan ready"
    // (hand it to the code agent), while nothing else is going on and the
    // server can take the prompt.
    const planReady = useSelector((state: State) => !!state.chat.chats[chatId]?.planReady);
    const turnRunning = useSelector((state: State) => state.chat.chats[chatId]?.progress !== undefined);
    const hasCodeAgent = useSelector((state: State) => (state.server.config.chat.agents ?? []).includes('code'));
    const serverRunning = useSelector((state: State) => state.server.status === ServerStatus.Running);
    const showPlanReady = desktop && planReady && !turnRunning && hasCodeAgent && serverRunning && !pendingQuestion;

    return (
        <div className="messages-wrapper">
            {/*
              * `tabIndex={-1}` (click-focusable, not in the Tab order) makes
              * selecting message text focus this scroller instead of leaving
              * focus on <body>. VS Code >= 1.143 refocuses the webview's last
              * focused element before running clipboard commands whenever
              * <body> is active (microsoft/vscode#341552, reported upstream as
              * microsoft/vscode#343489). That's usually the prompt textarea,
              * so Cmd/Ctrl+C and context-menu Copy wiped the selection and
              * copied nothing. Keep it on the scroller itself: a focusable
              * ancestor would break arrow/Page-key scrolling. `*:focus` in
              * index.css hides the focus ring.
              */}
            <div className="messages-container scrollable" ref={scrollRef} tabIndex={-1}>
            {messages.map((message, index) => {
                const shouldAnimate = !replaying && index >= initialCountRef.current;

                const renderMessage = () => {
                    switch (message.type) {
                        case 'text': {
                            if (message.role === 'system' && message.error) {
                                const latest = index > lastUserIndex;
                                return (
                                    <ChatErrorCard
                                        text={message.value}
                                        errorType={message.error.type}
                                        onRetry={latest ? onRetryClicked : undefined}
                                        onCompact={latest && message.error.type === 'context-overflow' ? onCompactClicked : undefined} />
                                );
                            }
                            // A flag is always inserted right after its target
                            // message — if one is already there, don't offer
                            // adding another (prevents stacking duplicate flags).
                            const alreadyFlagged = messages[index + 1]?.type === 'flag';
                            if (desktop && message.role === 'user') {
                                return (
                                    <DesktopPrompt
                                        chatId={chatId}
                                        contentId={message.contentId}
                                        text={message.value}
                                        canAddFlag={!alreadyFlagged}
                                        onAddFlag={onAddFlagClicked} />
                                );
                            }
                            return (
                                <ChatTextMessage
                                    text={message.value}
                                    role={message.role}
                                    contentId={message.contentId}
                                    canAddFlag={!alreadyFlagged}
                                    onRollback={onRollbackClicked}
                                    onAddFlag={onAddFlagClicked} />
                            );
                        }
                        case 'toolCall':
                            return (
                                <ChatToolCall
                                    chatId={chatId}
                                    toolCallId={message.id}
                                    name={message.name}
                                    origin={message.origin}
                                    status={message.status}
                                    outputs={message.outputs}
                                    details={message.details}
                                    totalTimeMs={message.totalTimeMs}
                                    manualApproval={message.manualApproval}
                                    summary={message.summary}
                                    progress={message.progress}
                                    argumentsText={message.argumentsText}
                                    subagentMessages={message.subagentMessages}
                                    subagentChatId={message.subagentChatId}
                                />
                            );
                        case 'reason':
                            return (
                                <ChatReason
                                    id={message.id}
                                    status={message.status}
                                    totalTimeMs={message.totalTimeMs}
                                    content={message.content} />
                            );
                        case 'hook':
                            return (
                                <ChatHook
                                    id={message.id}
                                    status={message.status}
                                    name={message.name}
                                    statusCode={message.statusCode}
                                    output={message.output}
                                    error={message.error}
                                />
                            );
                        case 'flag':
                            return (
                                <ChatFlag
                                    text={message.text}
                                    contentId={message.contentId}
                                    onRollback={onRollbackClicked}
                                    onFork={onForkFromFlagClicked}
                                    onRemove={onRemoveFlagClicked}
                                />
                            );
                        case 'image':
                            return (
                                <ChatImage
                                    role={message.role}
                                    mediaType={message.mediaType}
                                    base64={message.base64}
                                />
                            );
                        case 'sources':
                            return <ChatSources sources={message.sources} />;
                        case 'turnUsage': {
                            const summary = turnSummaries.get(index);
                            return (
                                <>
                                    <ChatTurnUsage
                                        model={message.model}
                                        totalTimeMs={message.totalTimeMs}
                                        outputTokens={message.outputTokens}
                                        outputTps={message.outputTps}
                                        inputTokens={message.inputTokens}
                                        cost={message.cost}
                                    />
                                    {summary && (
                                        <DesktopTurnSummary
                                            contentId={summary.contentId}
                                            files={summary.files}
                                            added={summary.added}
                                            removed={summary.removed}
                                            onReview={onReviewTurn} />
                                    )}
                                </>
                            );
                        }
                        default:
                            return null;
                    }
                };

                const key = message.type === 'toolCall'
                    ? `chat-toolcall-${index}`
                    : message.type === 'reason'
                        ? `chat-reason-${index}`
                        : message.type === 'hook'
                            ? `chat-hook-${index}`
                            : message.type === 'flag'
                                ? `chat-flag-${index}`
                                : message.type === 'image'
                                    ? `chat-image-${index}`
                                    : message.type === 'turnUsage'
                                        ? `chat-turn-usage-${index}`
                                        : `chat-message-${index}`;

                // The line telling what a turn used is glued to the answer
                // above it, see ChatMessages.scss.
                const rowClassName = message.type === 'turnUsage'
                    ? 'message-row turn-usage-row'
                    : messages[index + 1]?.type === 'turnUsage'
                        ? 'message-row before-turn-usage'
                        : 'message-row';

                return (
                    <motion.div
                        key={key}
                        className={rowClassName}
                        variants={messageVariants}
                        initial={shouldAnimate ? "hidden" : false}
                        animate="visible"
                        transition={messageTransition}
                    >
                        <ErrorBoundary FallbackComponent={MessageErrorFallback} onError={captureComponentStack}>
                            {renderMessage()}
                        </ErrorBoundary>
                    </motion.div>
                );
            })}
            {showPlanReady && (
                <motion.div
                    key="chat-plan-ready"
                    className="message-row"
                    variants={messageVariants}
                    initial="hidden"
                    animate="visible"
                    transition={messageTransition}
                >
                    <DesktopPlanReady chatId={chatId} />
                </motion.div>
            )}
            {pendingQuestion && (
                <motion.div
                    key="chat-question-standalone"
                    className="message-row"
                    variants={messageVariants}
                    initial="hidden"
                    animate="visible"
                    transition={messageTransition}
                >
                    <ChatQuestion chatId={chatId} question={pendingQuestion} />
                </motion.div>
            )}
            {/*
              * Render the empty-state welcome LAST so that while it is exiting
              * (AnimatePresence keeps it mounted for the duration of its exit
              * animation) the already-mounted user message stays above it in
              * the flex flow. Placing it first here, combined with its
              * `flex: 1`, would expand the welcome to fill the column and push
              * the first user message to the bottom for ~250ms, then snap it
              * back to the top when the welcome finally unmounts.
              */}
            <AnimatePresence initial={false}>
                {messages.length === 0 && children}
            </AnimatePresence>
            </div>
            <AnimatePresence>
                {userScrolled && (
                    <motion.button
                        type="button"
                        key="scroll-to-bottom"
                        className="scroll-to-bottom-btn"
                        onClick={() => scrollToBottom(true)}
                        aria-label="Scroll to latest messages"
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 8 }}
                        transition={{ duration: 0.15 }}
                    >
                        <i className="codicon codicon-arrow-down" aria-hidden="true" />
                    </motion.button>
                )}
            </AnimatePresence>
        </div>
    );
}

// Tolerance in pixels for considering the scroll container "at bottom".
// Larger than 1px to avoid flicker from sub-pixel rounding, smooth-scroll
// inertia, and DPR variations across editors and zoom levels. This same
// threshold drives both the auto-stick-to-bottom suspend logic and the
// visibility of the floating "scroll to latest" button.
const AT_BOTTOM_THRESHOLD_PX = 24;

const useAutoScroll = (ref: RefObject<HTMLDivElement | null>, messages: ChatMessage[]) => {
    const [userScrolled, setUserScrolled] = useState(false);
    const userMsgsCount = useMemo(() => messages.filter((msg) => 'role' in msg && msg.role === 'user').length, [messages.length]);

    // Active "header toggle" anchor. While set, the ResizeObserver below
    // freezes scrollTop to the value captured at click time instead of
    // pinning the chat to the bottom — that way the start of the block
    // the user just clicked stays at the same on-screen position
    // throughout the open/close animation, regardless of what other
    // scroll mechanisms (browser scroll anchoring, our own RO pin, etc.)
    // might try to do during the layout shift.
    const headerToggleRef = useRef<{ endsAt: number; frozenScrollTop: number } | null>(null);

    useEffect(() => {
        setUserScrolled(false);
    }, [userMsgsCount]);

    useEffect(() => {
        if (!ref.current || messages.length === 0) return;

        const handleScroll = () => {
            const elem = ref.current;
            if (!elem) return;

            // A user scroll during the animation window cancels the freeze
            // so we don't fight them. Self-induced scrolls from the freeze
            // restore land exactly on `frozenScrollTop`, so they don't
            // trip this check.
            const anchor = headerToggleRef.current;
            if (anchor && Math.abs(elem.scrollTop - anchor.frozenScrollTop) > 1) {
                headerToggleRef.current = null;
            }

            const isAtBottom =
                Math.abs(elem.scrollHeight - elem.scrollTop - elem.clientHeight) < AT_BOTTOM_THRESHOLD_PX;
            setUserScrolled(!isAtBottom);
        };

        // Detect clicks on any expandable header so we can freeze scrollTop
        // for the duration of the open/close animation. All expandable cards
        // in the chat (`ChatToolCall`, `ChatReason`, `ChatTask`,
        // `ChatSubagentToolCall`, and the generic `ChatCollapsableMessage`)
        // mark their header with `data-collapsible-header`, so a single
        // capture-phase listener on the container catches them all and runs
        // before React's onClick toggles the state.
        const handleHeaderClick = (e: Event) => {
            const target = e.target as HTMLElement | null;
            if (!target?.closest('[data-collapsible-header]')) return;
            const elem = ref.current;
            if (!elem) return;
            // Framer Motion's height-auto spring runs ~250–400ms for typical
            // content; 800ms gives a comfortable margin for tall bodies and
            // slower frames before we re-arm auto-pin.
            headerToggleRef.current = {
                endsAt: performance.now() + 800,
                frozenScrollTop: elem.scrollTop,
            };
        };

        const resizeObserver = new ResizeObserver(() => {
            const elem = ref.current;
            if (!elem) return;

            // While a collapsible is animating, actively keep scrollTop at
            // the value it had when the header was clicked. This neutralizes
            // our own pin-to-bottom impulse AND any external mutator (e.g.
            // a stray browser scroll-anchoring adjustment) that would move
            // the just-opened block out of view.
            const anchor = headerToggleRef.current;
            if (anchor && performance.now() < anchor.endsAt) {
                if (elem.scrollTop !== anchor.frozenScrollTop) {
                    elem.scrollTop = anchor.frozenScrollTop;
                }
                return;
            }
            if (anchor) {
                // Window expired. Clear the anchor and, if the expansion
                // pushed the bottom out of view, flag the user as scrolled
                // away so subsequent streaming chunks won't yank them back
                // — and the floating "scroll to latest" button surfaces.
                headerToggleRef.current = null;
                const isAtBottom =
                    Math.abs(elem.scrollHeight - elem.scrollTop - elem.clientHeight) < AT_BOTTOM_THRESHOLD_PX;
                if (!isAtBottom) {
                    setUserScrolled(true);
                    return;
                }
            }

            if (userScrolled) return;
            elem.scrollTop = elem.scrollHeight;
        });

        ref.current.addEventListener("scroll", handleScroll);
        ref.current.addEventListener("click", handleHeaderClick, true);

        resizeObserver.observe(ref.current);

        Array.from(ref.current.children).forEach((child) => {
            resizeObserver.observe(child);
        });

        return () => {
            resizeObserver.disconnect();
            ref.current?.removeEventListener("scroll", handleScroll);
            ref.current?.removeEventListener("click", handleHeaderClick, true);
        };
    }, [ref, messages.length, userScrolled]);

    // Imperative scroll-to-bottom used by the floating button. We optimistically
    // clear `userScrolled` so that any streaming chunks arriving during (or
    // right after) the smooth-scroll animation will keep the view pinned via
    // the ResizeObserver above — matching the "stay at bottom for new messages
    // until the user scrolls again" expectation.
    //
    // We also reset `scrollLeft` to 0. On iOS Safari/WebKit a wide markdown
    // payload (e.g. an unbreakable token in a long code block) can leave the
    // scroll container scrolled horizontally — clipping the start of every
    // line. The user reported "text clipped on left side" on iPhone; resetting
    // scrollLeft snaps the column back into view alongside the vertical jump.
    const scrollToBottom = useCallback((smooth = false) => {
        const elem = ref.current;
        if (!elem) return;
        elem.scrollTo({
            top: elem.scrollHeight,
            left: 0,
            behavior: smooth ? 'smooth' : 'auto',
        });
        setUserScrolled(false);
    }, [ref]);

    return { userScrolled, scrollToBottom };
}
