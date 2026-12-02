import { useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { ROUTES } from '../../../App';
import { useChatTrust } from '../../../desktop/chatTrust';
import { DesktopIcon } from '../../../desktop/DesktopIcon';
import { DesktopWorkspace, desktopAction, keyLabel, shellMenu, ShellMenuItem } from '../../../desktop/link';
import { selectCurrentWorkspace, selectDesktop } from '../../../redux/slices/desktop';
import { ToolTip } from '../../components/ToolTip';
import { DictationButton } from '../../../dictation/DictationButton';
import { Dictation } from '../../../dictation/useDictation';
import type { State } from '../../../redux/store';
import { asideApprovals, FOCUS_ASIDE_EVENT } from './DesktopAside';
import { useWorkbench } from './workbenchContext';
import './DesktopComposer.scss';

// Labelled pickers, approval mode, key hint and send button of the
// desktop composer — the bottom row of ChatPrompt on the desktop host,
// replacing the SelectBoxes. Menus are the shell's (see desktop/link.ts).

const AGENT_INFO: Record<string, { desc: string; icon: string }> = {
    code: { desc: 'Reads, edits and runs things to get the task done', icon: 'code' },
    plan: { desc: 'Researches and plans; doesn’t change your files', icon: 'book' },
};

const EFFORT_DESC: Record<string, string> = {
    none: 'No extra thinking',
    minimal: 'Fastest, almost no thinking',
    low: 'Quick answers',
    medium: 'Balanced',
    high: 'Thinks longer on hard problems',
    xhigh: 'Thinks even longer',
    max: 'Most thorough; slower and pricier',
};
const EFFORT_ORDER = Object.keys(EFFORT_DESC);

/** Known effort levels from lightest to heaviest, then the rest by name. */
function sortVariants(variants: string[]): string[] {
    const rank = (v: string) => {
        const i = EFFORT_ORDER.indexOf(v.toLowerCase());
        return i < 0 ? EFFORT_ORDER.length : i;
    };
    return [...variants].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** "provider/model" → ["provider", "model"]. */
function splitModel(model: string | undefined): [string, string] {
    if (!model) return ['', ''];
    const i = model.indexOf('/');
    return i > 0 ? [model.slice(0, i), model.slice(i + 1)] : ['', model];
}

// Hide a pill's tooltip as soon as it's clicked (its menu opens over it).
const TIP_CLOSE = { mouseleave: true, blur: true, click: true } as const;

interface BarProps {
    chatId: string;
    enabled: boolean;
    loading: boolean;
    /** The composer is empty and a tool call waits for approval. */
    approvalKeys: boolean;
    agents: string[];
    models: string[];
    variants: string[];
    selectedAgent?: string;
    selectedModel?: string;
    selectedVariant?: string | null;
    onAgent: (agent: string) => void;
    onModel: (model: string) => void;
    onVariant: (variant: string | null) => void;
    canSend: boolean;
    /** While ECA works, Enter queues (setting); Ctrl/⌘+Enter steers. */
    enterQueues: boolean;
    onSend: () => void;
    onSteer: () => void;
    onQueue: () => void;
    onStopAndSend: () => void;
    onStop: () => void;
    /** Back to the prompt after a menu closes. */
    focusInput: () => void;
    /** Voice dictation: its button sits before Send. */
    dictation?: Dictation;
}

export function DesktopComposerBar(props: BarProps) {
    const { chatId, enabled, loading, agents, models, variants, selectedAgent, selectedModel, selectedVariant } = props;
    const navigate = useNavigate();
    const platform = useSelector(selectDesktop)?.platform;
    const workbench = useWorkbench();
    // "Ask aside": the side panel's Aside tab, its question box focused.
    const askAside = () => {
        workbench.openTab('aside');
        window.setTimeout(() => window.dispatchEvent(new Event(FOCUS_ASIDE_EVENT)), 50);
    };
    const asideWaiting = useSelector((state: State) => asideApprovals(state, chatId)) > 0;
    const [trust, setChatTrust] = useChatTrust(chatId);
    const k = (combo: string) => keyLabel(combo, platform);

    const pickAgent = async (el: HTMLElement) => {
        const id = await shellMenu(el, agents.map((a): ShellMenuItem => ({
            id: a,
            label: a,
            desc: AGENT_INFO[a]?.desc,
            icon: AGENT_INFO[a]?.icon ?? 'bot',
            checked: a === selectedAgent,
        })), { side: 'top', width: 300 });
        if (id && id !== selectedAgent) props.onAgent(id);
        props.focusInput();
    };

    const pickModel = async (el: HTMLElement) => {
        const items: ShellMenuItem[] = [];
        let lastProvider: string | null = null;
        [...models].sort((a, b) => a.localeCompare(b)).forEach((m) => {
            const [provider, name] = splitModel(m);
            if (provider !== lastProvider) {
                items.push({ header: provider || 'Models' });
                lastProvider = provider;
            }
            items.push({ id: m, label: name, search: provider, icon: 'cpu', checked: m === selectedModel });
        });
        if (!items.length) items.push({ id: '__none', label: 'No models yet — connect a provider', disabled: true });
        items.push({ sep: true }, { id: '__providers', label: 'Connect more providers…', icon: 'key' });
        const id = await shellMenu(el, items, {
            side: 'top',
            width: 360,
            search: models.length > 6 ? 'Search models…' : undefined,
        });
        if (id === '__providers') {
            navigate(ROUTES.SETTINGS, { state: { tab: 'providers' } });
            return;
        }
        if (id && id !== selectedModel) props.onModel(id);
        props.focusInput();
    };

    const pickEffort = async (el: HTMLElement) => {
        if (!variants.length) return;
        const id = await shellMenu(el, [
            { id: '__default', label: 'Default', desc: 'The model’s own default', checked: !selectedVariant },
            { sep: true },
            ...sortVariants(variants).map((v): ShellMenuItem => ({
                id: v,
                label: v,
                desc: EFFORT_DESC[v.toLowerCase()],
                checked: v === selectedVariant,
            })),
        ], { side: 'top', width: 280, checks: true });
        if (id === '__default') props.onVariant(null);
        else if (id) props.onVariant(id);
        props.focusInput();
    };

    const pickApproval = async (el: HTMLElement) => {
        const id = await shellMenu(el, [
            {
                id: 'ask',
                label: 'Ask first',
                icon: 'shieldCheck',
                desc: 'Pause before edits, commands and other risky tools. Read-only tools run freely.',
                checked: !trust,
            },
            {
                id: 'auto',
                label: 'Auto-approve (trust mode)',
                icon: 'flame',
                desc: 'Run every tool call in this chat without asking. Deny rules from your config still apply.',
                checked: trust,
            },
        ], { side: 'top', width: 340 });
        if (id === 'ask' && trust) setChatTrust(false);
        if (id === 'auto' && !trust) setChatTrust(true);
        props.focusInput();
    };

    const [provider, modelName] = splitModel(selectedModel);
    const hasModel = !!selectedModel;
    const hasVariants = variants.length > 0;

    // While ECA works: steer now, queue for later, or stop and send.
    const pickSend = async (el: HTMLElement) => {
        const id = await shellMenu(el, [
            { id: 'steer', icon: 'steer', label: 'Steer now', desc: 'ECA reads it at its next step, without stopping', kbd: props.enterQueues ? 'Mod+Enter' : 'Enter' },
            { id: 'queue', icon: 'plus', label: 'Queue', desc: 'Sent as the next prompt when ECA finishes', kbd: props.enterQueues ? 'Enter' : 'Mod+Enter' },
            { sep: true },
            { id: 'stop', icon: 'stopSend', label: 'Stop and send', desc: 'Stops this turn, then sends it as a new prompt' },
        ], { side: 'top', align: 'end', width: 330 });
        if (id === 'steer') props.onSteer();
        else if (id === 'queue') props.onQueue();
        else if (id === 'stop') props.onStopAndSend();
        else props.focusInput();
    };

    let hint: string[];
    if (props.approvalKeys) hint = [`${k('Enter')} approve`, 'Esc reject'];
    else if (!enabled) hint = [`${k('Enter')} sends when ready`, `${k('Shift+Enter')} new line`];
    else if (loading) {
        hint = props.enterQueues
            ? [`${k('Enter')} queue`, `${k('Mod+Enter')} steer`, 'Esc stop']
            : [`${k('Enter')} steer`, `${k('Mod+Enter')} queue`, 'Esc stop'];
    } else hint = [`${k('Enter')} send`, `${k('Shift+Enter')} new line`];

    return (
        <div className="d-cmp-bar">
            <button
                type="button"
                className="d-pill"
                data-tooltip-id="cmp-agent"
                disabled={!agents.length}
                onClick={(e) => pickAgent(e.currentTarget)}
            >
                <DesktopIcon name="bot" size={14} />
                <span className="lbl">{selectedAgent || 'Agent'}</span>
                <DesktopIcon name="chevDown" size={12} className="chev" />
            </button>
            <ToolTip id="cmp-agent" place="top" closeEvents={TIP_CLOSE} content="Agent" />

            <button
                type="button"
                className={`d-pill${hasModel ? '' : ' attention'}`}
                data-tooltip-id="cmp-model"
                onClick={(e) => pickModel(e.currentTarget)}
            >
                <DesktopIcon name="cpu" size={14} />
                <span className="lbl">{hasModel ? modelName : 'Choose model'}</span>
                <DesktopIcon name="chevDown" size={12} className="chev" />
            </button>
            <ToolTip
                id="cmp-model"
                place="top"
                closeEvents={TIP_CLOSE}
                content={hasModel ? `Model${provider ? ` · ${provider}` : ''}` : 'Choose a model'}
            />

            <button
                type="button"
                className={`d-pill${hasVariants ? '' : ' disabled'}`}
                data-tooltip-id="cmp-effort"
                aria-disabled={!hasVariants}
                onClick={(e) => pickEffort(e.currentTarget)}
            >
                <DesktopIcon name="gauge" size={14} />
                <span className="lbl"><span className="k">Effort</span> {hasVariants ? (selectedVariant || 'default') : 'n/a'}</span>
                <DesktopIcon name="chevDown" size={12} className="chev" />
            </button>
            <ToolTip
                id="cmp-effort"
                place="top"
                closeEvents={TIP_CLOSE}
                content={hasVariants ? 'Reasoning effort (model variant)' : `${modelName || 'This model'} has no effort levels`}
            />

            <span className="d-cmp-sep" />

            <button
                type="button"
                className={`d-pill${trust ? ' trust' : ''}`}
                data-tooltip-id="cmp-approval"
                onClick={(e) => pickApproval(e.currentTarget)}
            >
                <DesktopIcon name={trust ? 'flame' : 'shieldCheck'} size={14} />
                <span className="lbl">{trust ? 'Auto-approve' : 'Ask first'}</span>
                <DesktopIcon name="chevDown" size={12} className="chev" />
            </button>
            <ToolTip
                id="cmp-approval"
                place="top"
                closeEvents={TIP_CLOSE}
                content={trust ? 'Trust mode: tool calls run without asking' : 'ECA asks before edits and commands'}
            />

            <span className="d-cmp-spacer" />
            {/* Whole parts only: a part that doesn't fit wraps out of sight. */}
            <span className="d-cmp-hint">
                <i />
                {hint.map((part, i) => <span key={part}>{i > 0 && <b>·</b>}{part}</span>)}
            </span>

            {workbench.available && (
                <>
                    <button type="button" className={`d-pill d-cmp-aside${asideWaiting ? ' attention' : ''}`} data-tooltip-id="cmp-aside" onClick={askAside}>
                        <DesktopIcon name={asideWaiting ? 'shieldAlert' : 'message'} size={14} />
                        <span className="lbl">Ask aside</span>
                    </button>
                    <ToolTip
                        id="cmp-aside"
                        place="top"
                        closeEvents={TIP_CLOSE}
                        content={asideWaiting
                            ? 'Your side question waits for your approval'
                            : 'A side question: answered in the side panel, out of this chat'}
                    />
                </>
            )}

            {props.dictation && <DictationButton dictation={props.dictation} variant="desktop" />}

            {/* While ECA works, Stop stays; the send button does what
                Enter does (steer or queue) and its ▾ lists the others. */}
            {loading && (
                <>
                    <button type="button" className="d-cmp-stop" aria-label="Stop" data-tooltip-id="cmp-stop" onClick={props.onStop}>
                        <DesktopIcon name="stop" size={14} />
                    </button>
                    <ToolTip id="cmp-stop" place="top" closeEvents={TIP_CLOSE} content="Stop (Esc)" />
                </>
            )}
            {loading && enabled ? (
                <div className={`d-cmp-split${props.canSend ? '' : ' disabled'}`}>
                    <button
                        type="button"
                        className="go"
                        disabled={!props.canSend}
                        data-tooltip-id="cmp-send"
                        onClick={props.enterQueues ? props.onQueue : props.onSteer}
                    >
                        <DesktopIcon name={props.enterQueues ? 'plus' : 'steer'} size={13} />
                        {props.enterQueues ? 'Queue' : 'Steer'}
                    </button>
                    <button
                        type="button"
                        className="more"
                        aria-label="More ways to send"
                        aria-haspopup="menu"
                        disabled={!props.canSend}
                        onClick={(e) => pickSend(e.currentTarget.parentElement ?? e.currentTarget)}
                    >
                        <DesktopIcon name="chevDown" size={12} />
                    </button>
                    <ToolTip
                        id="cmp-send"
                        place="top"
                        closeEvents={TIP_CLOSE}
                        content={props.enterQueues
                            ? `Queue: sent when ECA finishes (${k('Enter')})`
                            : `Steer: ECA reads it at its next step (${k('Enter')})`}
                    />
                </div>
            ) : (
                <>
                    <button
                        type="button"
                        className="d-cmp-send"
                        aria-label="Send message"
                        data-tooltip-id="cmp-send"
                        disabled={!props.canSend}
                        onClick={props.onSend}
                    >
                        <DesktopIcon name="arrowUp" size={15} />
                    </button>
                    <ToolTip id="cmp-send" place="top" closeEvents={TIP_CLOSE} content={enabled ? `Send (${k('Enter')})` : 'Send once the server is ready'} />
                </>
            )}
        </div>
    );
}

function progressLabel(ws: DesktopWorkspace): string {
    const p = ws.progress;
    if (!p) return '';
    return p.total > 0 ? `${p.label} · ${p.n}/${p.total}` : p.label;
}

/**
 * One line above the composer while the open chat's workspace has no
 * running server: asleep (sending wakes it), starting, or failed.
 */
export function DesktopDockNote() {
    const ws = useSelector(selectCurrentWorkspace);
    if (!ws || ws.status === 'running') return null;
    if (ws.status === 'sleeping') {
        return (
            <div className="d-dock-note">
                <DesktopIcon name="moon" size={14} />
                <span>{ws.name} is sleeping — sending a message wakes it up.</span>
                <button type="button" className="d-link" onClick={() => desktopAction('wake', { workspaceId: ws.id })}>Wake now</button>
            </div>
        );
    }
    if (ws.status === 'starting') {
        const label = progressLabel(ws);
        return (
            <div className="d-dock-note">
                <span className="d-spinner" />
                <span>Starting {ws.name}… messages send once it’s ready.</span>
                {label && <span className="sub">{label}</span>}
            </div>
        );
    }
    return (
        <div className="d-dock-note failed">
            <DesktopIcon name="alertCircle" size={14} />
            <span>The server for {ws.name} failed —</span>
            <button type="button" className="d-link" onClick={() => desktopAction('retry', { workspaceId: ws.id })}>Retry</button>
            <span>·</span>
            <button type="button" className="d-link" onClick={() => desktopAction('logs')}>Logs</button>
        </div>
    );
}
