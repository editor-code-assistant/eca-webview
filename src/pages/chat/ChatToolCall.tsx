import { memo, useEffect, useRef, useState } from 'react';
import { Diff, Hunk, parseDiff } from 'react-diff-view';
import 'react-diff-view/style/index.css';
import { motion, AnimatePresence } from 'framer-motion';
import { useBackgroundCollapse, useKeyPressedListener } from '../../hooks';
import { useSelector } from 'react-redux';
import { FileChangeDetails, JsonOutputsDetails, ShellCommandBreakdown, ShellCommandDetails, SubagentDetails, ToolCallDetails, ToolCallOutput, ToolCallProgress } from '../../protocol';
import { ChatMessage } from '../../redux/slices/chat';
import { selectJobByToolCallId } from '../../redux/slices/jobs';
import { EcaDispatch, State, useEcaDispatch } from '../../redux/store';
import { toolCallApprove, toolCallReject } from '../../redux/thunks/chat';
import { editorOpenFile } from '../../redux/thunks/editor';
import { pathBasename } from '../../util';
import { ApprovalActions } from './ApprovalActions';
import { ChatSubagentToolCall } from './ChatSubagentToolCall';
import { ChatTime } from './ChatTime';
import './ChatToolCall.scss';
import { MarkdownContent } from './MarkdownContent';
import { approvalKeyBlocked, isDesktop } from '../../desktop/link';
import { DesktopIcon } from '../../desktop/DesktopIcon';
import { openInEditor } from '../../desktop/files';
import { selectCurrentWorkspace, selectDesktop } from '../../redux/slices/desktop';
import { approvalWhat, DesktopApprovalHead } from './desktop/DesktopApproval';
import { DesktopDiff } from './desktop/DesktopDiff';
import { relativeToWorkspace, splitPath } from './desktop/workbench';
import { useWorkbench } from './desktop/workbenchContext';
import { CardToggle } from './CardToggle';

interface Props {
    chatId: string,
    toolCallId: string,
    name: string,
    status: string,
    origin: string,
    argumentsText?: string,
    manualApproval: boolean,
    totalTimeMs?: number,
    outputs?: ToolCallOutput[],
    details?: ToolCallDetails,
    summary?: string,
    progress?: ToolCallProgress,
    subagentMessages?: ChatMessage[],
    subagentChatId?: string,
    depth?: number,
}

// Progress values come verbatim from third-party MCP servers, so every
// field is checked before use instead of trusting the declared types.

/** Progress number without float noise, e.g. 0.3333… as 0.33. */
function progressNumber(n: number): string {
    return String(Math.round(n * 100) / 100);
}

/**
 * Parts of the progress a running tool reports, shown as eca-emacs does:
 * "3/10 · Indexing files", only the message when the total is unknown,
 * or only the progress so far when there is no message either.
 */
function toolCallProgressParts(progress?: ToolCallProgress): { count?: string, message?: string } | null {
    if (!progress) return null;
    const value = Number.isFinite(progress.progress) ? progress.progress : undefined;
    const total = Number.isFinite(progress.total) ? progress.total : undefined;
    const message = (typeof progress.message === 'string' && progress.message.trim()) || undefined;
    let count: string | undefined;
    if (value !== undefined && total !== undefined) {
        count = `${progressNumber(value)}/${progressNumber(total)}`;
    } else if (value !== undefined && !message) {
        count = progressNumber(value);
    }
    return count || message ? { count, message } : null;
}

/** Done fraction (0-1) of a running tool's progress, null when its total is unknown. */
function toolCallProgressRatio(progress?: ToolCallProgress): number | null {
    const value = progress?.progress;
    const total = progress?.total;
    if (typeof value !== 'number' || typeof total !== 'number'
        || !Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return null;
    return Math.min(1, Math.max(0, value / total));
}

/** What a tool call's status icon says, for screen readers. */
function statusLabel(status: string): string {
    switch (status) {
        case 'preparing': return 'Preparing';
        case 'run': return 'Waiting';
        case 'running': return 'Running';
        case 'succeeded': return 'Done';
        case 'failed': return 'Failed';
        case 'rejected': return 'Rejected';
        default: return status;
    }
}

function ToolCallCard({ props, iconClass, extraClassName, defaultOpen, headerContent, bodyContent, approvalComp }: {
    props: Props,
    iconClass: string,
    extraClassName?: string,
    defaultOpen?: boolean,
    headerContent: React.ReactNode,
    bodyContent: React.ReactNode,
    approvalComp: React.ReactNode,
}) {
    const [expanded, setExpanded] = useState(defaultOpen ?? false);
    const cardRef = useRef<HTMLDivElement>(null);
    const collapse = () => setExpanded(false);
    const { onMouseDown, onMouseUp } = useBackgroundCollapse(expanded, collapse, cardRef);
    const isActive = props.status === 'preparing' || props.status === 'run' || props.status === 'running';
    // Sent by the server while the tool runs, e.g. MCP progress notifications.
    const progress = props.status === 'running' ? props.progress : undefined;
    const progressParts = toolCallProgressParts(progress);
    const progressRatio = toolCallProgressRatio(progress);

    // Desktop: a call waiting for approval opens up (diff / command /
    // parameters in view) under an "Approval needed" strip, and folds
    // back once answered unless the user toggled it meanwhile.
    const awaitingApproval = isDesktop() && props.manualApproval && props.status === 'run';
    const autoExpanded = useRef(false);
    useEffect(() => {
        if (awaitingApproval) {
            if (!expanded) {
                setExpanded(true);
                autoExpanded.current = true;
            }
        } else if (autoExpanded.current) {
            autoExpanded.current = false;
            setExpanded(false);
        }
    }, [awaitingApproval]);

    const toggleExpanded = () => {
        autoExpanded.current = false;
        setExpanded(!expanded);
    };

    return (
        <div
            className={`tool-call-card ${isActive ? 'active' : ''} ${props.status} ${extraClassName || ''}${awaitingApproval ? ' d-approval-card' : ''}`}
            ref={cardRef}
            data-collapsible
            // Desktop: the side panel's "Show in chat" scrolls to it.
            data-tool-call-id={isDesktop() ? props.toolCallId : undefined}
            onMouseDown={onMouseDown}
            onMouseUp={onMouseUp}
        >
            {awaitingApproval && <DesktopApprovalHead what={approvalWhat(props.details, props.origin, props.name)} />}
            <div className="tool-call-card-header" onClick={toggleExpanded} data-collapsible-header>
                <CardToggle open={expanded} label={props.summary || props.name} />
                {headerContent}
                {/* The count never shrinks, only the message truncates in narrow panels. */}
                {progressParts?.count && <span className="tool-call-progress-count">{progressParts.count}</span>}
                {progressParts?.message && (
                    <span className="tool-call-progress-message" title={progressParts.message}>
                        {progressParts.count ? `· ${progressParts.message}` : progressParts.message}
                    </span>
                )}
                <span className="spacing" />
                <i className={`tool-call-status codicon ${iconClass}`} role="img" aria-label={statusLabel(props.status)} />
                {progressRatio !== null && (
                    <span className="tool-call-progress-bar" style={{ width: `${progressRatio * 100}%` }} />
                )}
            </div>

            <AnimatePresence initial={defaultOpen}>
                {expanded && (
                    <motion.div
                        className="tool-call-card-body"
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.2, ease: "easeOut" }}
                        style={{ overflow: "hidden" }}
                    >
                        {bodyContent}
                    </motion.div>
                )}
            </AnimatePresence>

            {approvalComp}
        </div>
    );
}

function GenericToolCallHeader({ props }: { props: Props }) {
    const originTxt = props.origin === 'mcp' ? 'MCP' : 'ECA';

    let verb: string;
    switch (props.status) {
        case 'preparing':
        case 'run':
            verb = 'Will call';
            break;
        case 'running':
            verb = 'Calling';
            break;
        case 'succeeded':
        case 'failed':
            verb = 'Called';
            break;
        case 'rejected':
            verb = 'Rejected';
            break;
        default:
            verb = 'Calling';
    }

    // Desktop: files in the summary relative to the workspace.
    const workspace = useSelector(selectCurrentWorkspace);
    const summary = props.summary && isDesktop() ? relativeSummary(props.summary, workspace?.path) : props.summary;
    const description = summary || `${verb} ${originTxt} tool`;

    return (
        <>
            <span className="tool-call-description">{description}</span>
            {!props.summary && <span className="tool-call-name">{props.name}</span>}
            {props.totalTimeMs && <ChatTime ms={props.totalTimeMs} />}
        </>
    );
}

function GenericToolCallBody({ props }: { props: Props }) {
    const showOutput = props.status === 'succeeded' || props.status === 'failed';

    return (
        <div>
            <p>Parameters:</p>
            {props.status === 'preparing'
                // Arguments are still streaming: re-highlighting the whole
                // growing text on every chunk is quadratic and pegs the CPU on
                // long tool calls (e.g. writing a big file), so show it raw
                // until it is complete.
                ? <pre className="args-streaming">{props.argumentsText}</pre>
                : <MarkdownContent codeClassName='args' content={'```javascript\n' + props.argumentsText + '\n```'} />}
            {showOutput && (
                <div>
                    <p>Result:</p>
                    {(props.outputs ?? []).filter(Boolean).map((output, index) => {
                        const outputTxt = output.text ? '```javascript\n' + output.text + '\n```' : 'Empty';
                        return (<MarkdownContent codeClassName='output' key={props.toolCallId + index} content={outputTxt} />);
                    })}
                </div>
            )}
        </div>
    );
}

/** Class conveying the remember state of a breakdown command. */
function shellCommandStateClass(cmd: ShellCommandBreakdown): string {
    if (!cmd.approvalKey) return 'neutral';
    return cmd.remembered ? 'remembered' : 'not-remembered';
}

function ShellCommandBody({ props }: { props: Props }) {
    const details = props.details as ShellCommandDetails;
    const commands = details.commands ?? [];

    let args: { command?: string, working_directory?: string, background?: string } = {};
    try {
        args = JSON.parse(props.argumentsText || '{}');
    } catch { /* ignore partial json */ }

    const rawCommand = args.command ?? '';
    const workingDirectory = args.working_directory;
    const background = args.background ?? details.background;

    // `(always asks)` only helps while pending approval; on trusted/auto-allowed
    // or finished calls it would contradict the fact the call already ran.
    const annotateAlwaysAsks = props.manualApproval && props.status === 'run';
    // The raw command is always shown verbatim; the derived per-command lines
    // are added only when they help: chained commands or always-asks annotations.
    const showBreakdown = commands.length > 1
        || (annotateAlwaysAsks && commands.some((cmd) => !cmd.approvalKey));
    // Single command: the raw line is the command itself, so it carries the
    // remember-state color directly.
    const rawClass = commands.length === 1 ? shellCommandStateClass(commands[0]) : 'raw';

    const showOutput = props.status === 'succeeded' || props.status === 'failed';

    return (
        <div className="shell-command-body">
            <div className="shell-command-line">
                <span className="shell-command-prefix">$ </span>
                <span className={`shell-command-word ${rawClass}`}>{rawCommand}</span>
            </div>
            {showBreakdown && (
                <div className="shell-command-breakdown">
                    {commands.map((cmd, index) => (
                        <div className="shell-command-line" key={index}>
                            <span className="shell-command-prefix">{index === 0 ? '$ ' : '↳ '}</span>
                            <span className={`shell-command-word ${shellCommandStateClass(cmd)}`}>{cmd.command}</span>
                            {(cmd.args ?? []).length > 0 && <span className="shell-command-args"> {cmd.args.join(' ')}</span>}
                            {annotateAlwaysAsks && !cmd.approvalKey && (
                                <span className="shell-command-always-asks"> (always asks)</span>
                            )}
                        </div>
                    ))}
                </div>
            )}
            {workingDirectory && <div className="shell-command-meta">in {workingDirectory}</div>}
            {background && <div className="shell-command-meta">background: {String(background)}</div>}
            {showOutput && (
                <div>
                    <p>Output:</p>
                    {(props.outputs ?? []).filter(Boolean).map((output, index) => {
                        const outputTxt = output.text ? '```\n' + output.text + '\n```' : 'Empty';
                        return (<MarkdownContent codeClassName='output' key={props.toolCallId + index} content={outputTxt} />);
                    })}
                </div>
            )}
        </div>
    );
}

function JsonOutputsBody({ props }: { props: Props }) {
    const details = props.details as JsonOutputsDetails;
    const argsTxt = '```javascript\n' + props.argumentsText + '\n```';

    return (
        <div>
            <p>Parameters:</p>
            <MarkdownContent codeClassName='args' content={argsTxt} />
            <p>Json output:</p>
            {(details.jsons ?? []).filter(Boolean).map((json, index) => {
                const outputTxt = '```javascript\n' + json + '\n```';
                return (<MarkdownContent codeClassName='output' key={props.toolCallId + index} content={outputTxt} />);
            })}
        </div>
    );
}

/** Desktop: "Edited", "Writing", "Not edited"… for a file change, from its tool and status. */
function fileChangeVerb(name: string, status: string): string {
    const write = /write|create/i.test(name);
    if (status === 'succeeded') return write ? 'Wrote' : 'Edited';
    if (status === 'rejected') return write ? 'Not written' : 'Not edited';
    if (status === 'failed') return write ? 'Couldn’t write' : 'Couldn’t edit';
    return write ? 'Writing' : 'Editing';
}

/** The first line a diff changes (in the new file), for "preview at the change". */
function firstChangedLine(diff: string | undefined): number | undefined {
    if (!diff) return undefined;
    const lines = diff.replace(/\r\n/g, '\n').split('\n');
    const at = lines.findIndex((l) => /^@@ -\d+(?:,\d+)? \+\d+/.test(l));
    if (at < 0) return undefined;
    let line = Number(/\+(\d+)/.exec(lines[at])?.[1] ?? 1);
    for (const l of lines.slice(at + 1)) {
        if (l.startsWith('+') || l.startsWith('-')) return line;
        if (l.startsWith('@@')) break;
        line++;
    }
    return undefined;
}

/** Desktop: a tool summary without the workspace's own path in front of its files. */
function relativeSummary(text: string, workspacePath: string | undefined): string {
    if (!workspacePath) return text;
    const root = workspacePath.replace(/\\/g, '/').replace(/\/+$/, '');
    const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // "~/dev/app": any absolute path ending with "/dev/app/".
    const re = root.startsWith('~')
        ? new RegExp(`\\S*${escaped(root.slice(1))}/`, 'g')
        : new RegExp(`${escaped(root)}/`, 'g');
    return text.replace(re, '');
}

/** Desktop: the workspace-relative path of a file change (folder dimmed); click previews it. */
function DesktopFileChangeName({ path, diff }: { path: string; diff?: string }) {
    const workspace = useSelector(selectCurrentWorkspace);
    const mac = useSelector(selectDesktop)?.platform === 'mac';
    const workbench = useWorkbench();
    const { dir, name } = splitPath(relativeToWorkspace(path, workspace?.path));
    const open = (e: React.MouseEvent | React.KeyboardEvent) => {
        e.stopPropagation();
        e.preventDefault();
        const line = firstChangedLine(diff);
        if (e.ctrlKey || e.metaKey || !workbench.available) openInEditor(path, line);
        else workbench.previewFile(path, line);
    };
    return (
        <button
            type="button"
            className="file-change-name d-file-change-name"
            title={`${dir}${name} — preview (${mac ? '⌘' : 'Ctrl'}+click opens it)`}
            onClick={open}
        >
            <span className="dir">{dir}</span><span className="nm">{name}</span>
        </button>
    );
}

function FileChangeHeader({ props, dispatch }: { props: Props, dispatch: EcaDispatch }) {
    const { path, linesAdded, linesRemoved, diff } = props.details as FileChangeDetails;
    const fileName = pathBasename(path);
    // Desktop: the side panel lists the chat's changes (no-op elsewhere).
    const workbench = useWorkbench();

    const openFile = (e: React.MouseEvent<HTMLSpanElement, MouseEvent>) => {
        e.stopPropagation();
        dispatch(editorOpenFile({ path }));
    };

    return (
        <>
            {isDesktop()
                ? <>
                    <span className="d-tool-verb">{fileChangeVerb(props.name, props.status)}</span>
                    <DesktopFileChangeName path={path} diff={diff} />
                </>
                : <span className="file-change-name" onClick={openFile}>{fileName}</span>}
            <span className="file-change-lines-added">+{linesAdded}</span>
            <span className="file-change-lines-removed">-{linesRemoved}</span>
            {props.totalTimeMs && <ChatTime ms={props.totalTimeMs} />}
            {workbench.available && (
                <button
                    type="button"
                    className="d-show-in-panel"
                    title="Show in the side panel"
                    aria-label="Show in the side panel"
                    onClick={(e) => {
                        e.stopPropagation();
                        workbench.showFile(path);
                    }}
                >
                    <DesktopIcon name="panelRight" size={13} />
                </button>
            )}
        </>
    );
}

function FileChangeBody({ props }: { props: Props }) {
    const { path, diff } = props.details as FileChangeDetails;
    // Desktop: side by side when the card is wide enough, with a layout
    // switch per diff; long lines wrap.
    if (isDesktop()) {
        return (
            <DesktopDiff
                path={path}
                diff={diff ?? ''}
                pinId={props.toolCallId}
                lineNumbers={false}
                look="chat"
                caption={<DesktopFileChangeName path={path} diff={diff} />}
            />
        );
    }
    // Windows servers may emit CRLF hunks; parse-diff expects LF.
    const normalizedDiff = diff.replace(/\r\n/g, '\n');
    let fileDiffs;
    if (normalizedDiff.startsWith('---')) {
        fileDiffs = parseDiff(normalizedDiff);
    } else {
        fileDiffs = parseDiff('--- a/' + path + '\n+++ b/' + path + '\n' + normalizedDiff);
    }

    return (
        <div>
            <span>Tool: </span>
            <span>{props.name}</span>
            {fileDiffs.map(({ oldRevision, newRevision, type, hunks }) => (
                <Diff key={oldRevision + '-' + newRevision} viewType="unified" gutterType='none' diffType={type} hunks={hunks}>
                    {hunks => hunks.map(hunk => <Hunk key={hunk.content} hunk={hunk} />)}
                </Diff>
            ))}
        </div>
    );
}

function chatToolCall(props: Props) {
    const dispatch = useEcaDispatch();

    // Hide active tool call while a question is pending (question shown in messages instead)
    const hiddenByQuestion = useSelector((state: State) => {
        const q = state.chat.chats[props.chatId]?.pendingQuestion;
        if (!q || q.answer !== undefined || q.cancelled) return false;
        // If question specifies a toolCallId, match it; otherwise hide any running tool call
        if (q.toolCallId) return q.toolCallId === props.toolCallId;
        return props.status === 'preparing' || props.status === 'run' || props.status === 'running';
    });

    const waitingApproval = props.manualApproval && props.status === 'run';

    const rejectToolCall = () => {
        dispatch(toolCallReject({ chatId: props.chatId, toolCallId: props.toolCallId }));
    };

    const approveToolCall = () => {
        dispatch(toolCallApprove({ chatId: props.chatId, toolCallId: props.toolCallId }));
    };

    const approveToolCallAndRemember = () => {
        dispatch(toolCallApprove({ chatId: props.chatId, toolCallId: props.toolCallId, save: 'session' }));
    };

    useKeyPressedListener((e) => {
        if (!waitingApproval || approvalKeyBlocked(e)) return;

        const isEnter = e.key === 'Enter' && !e.shiftKey;
        const isShiftEnter = e.key === 'Enter' && e.shiftKey;
        const isEsc = e.key === 'Escape';

        if (isEnter) {
            e.preventDefault();
            approveToolCall();
            return;
        }

        if (isShiftEnter) {
            e.preventDefault();
            approveToolCallAndRemember();
            return;
        }

        if (isEsc) {
            e.preventDefault();
            rejectToolCall();
            return;
        }
    }, [waitingApproval]);

    // Check if this is a background job tool call
    const isBackground = props.details && 'background' in props.details && (props.details as any).background;
    const bgJob = useSelector((state: State) =>
        isBackground && props.toolCallId ? selectJobByToolCallId(props.toolCallId)(state) : undefined
    );

    let iconClass: string;
    if (isBackground && props.status === 'succeeded') {
        // Background job: derive icon from job status
        const jobStatus = bgJob?.status;
        switch (jobStatus) {
            case 'running':
                iconClass = 'codicon-circle-filled background-running';
                break;
            case 'completed':
                iconClass = 'codicon-check succeeded';
                break;
            case 'failed':
                iconClass = 'codicon-error failed';
                break;
            case 'killed':
                iconClass = 'codicon-circle-filled background-killed';
                break;
            default:
                // Job evicted or not found — show success
                iconClass = 'codicon-check succeeded';
        }
    } else {
        switch (props.status) {
            case 'preparing':
            case 'run':
            case 'running':
                iconClass = 'codicon-loading codicon-modifier-spin';
                break;
            case 'succeeded':
                iconClass = 'codicon-check succeeded';
                break;
            case 'failed':
            case 'rejected':
                iconClass = 'codicon-error failed';
                break;
            default:
                iconClass = 'codicon-question';
        }
    }

    const bgCardClass = isBackground && bgJob?.status === 'running' ? 'background-running' : '';

    // All hooks above — safe to early-return now
    if (hiddenByQuestion) return null;

    const approvalComp = (
        <ApprovalActions
            waitingApproval={waitingApproval}
            details={props.details}
            // Subagent tool calls (nested, depth > 0) belong to the subagent's chat.
            chatId={props.depth ? undefined : props.chatId}
            onApprove={approveToolCall}
            onApproveAndRemember={approveToolCallAndRemember}
            onReject={rejectToolCall}
        />
    );

    // Subagent has its own card component
    if (props.details?.type === 'subagent') {
        return (
            <ChatSubagentToolCall
                chatId={props.chatId}
                toolCallId={props.toolCallId}
                name={props.name}
                status={props.status}
                argumentsText={props.argumentsText}
                manualApproval={props.manualApproval}
                totalTimeMs={props.totalTimeMs}
                outputs={props.outputs}
                details={props.details as SubagentDetails}
                summary={props.summary}
                subagentMessages={props.subagentMessages}
                subagentChatId={props.subagentChatId}
                depth={props.depth}
            />
        );
    }

    // File change card with diff
    if (props.details?.type === 'fileChange') {
        return (
            <ToolCallCard
                props={props}
                iconClass={iconClass}
                extraClassName={bgCardClass}
                headerContent={<FileChangeHeader props={props} dispatch={dispatch} />}
                bodyContent={<FileChangeBody props={props} />}
                approvalComp={approvalComp}
            />
        );
    }

    // Shell command card with per-command breakdown and remember state
    if (props.details?.type === 'shellCommand') {
        return (
            <ToolCallCard
                props={props}
                iconClass={iconClass}
                extraClassName={bgCardClass}
                headerContent={<GenericToolCallHeader props={props} />}
                bodyContent={<ShellCommandBody props={props} />}
                approvalComp={approvalComp}
            />
        );
    }

    // JSON outputs card
    if (props.details?.type === 'jsonOutputs') {
        return (
            <ToolCallCard
                props={props}
                iconClass={iconClass}
                extraClassName={bgCardClass}
                headerContent={<GenericToolCallHeader props={props} />}
                bodyContent={<JsonOutputsBody props={props} />}
                approvalComp={approvalComp}
            />
        );
    }

    // Generic tool call card
    return (
        <ToolCallCard
            props={props}
            iconClass={iconClass}
            extraClassName={bgCardClass}
                            headerContent={<GenericToolCallHeader props={props} />}
                            bodyContent={<GenericToolCallBody props={props} />}
                            approvalComp={approvalComp}
        />
    );
}

// Memoized for the whole lifecycle so the card instance (and its expanded
// state) survives status transitions; see the note on ChatReason.
export const ChatToolCall = memo(chatToolCall);
