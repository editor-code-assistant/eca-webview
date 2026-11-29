import { useId } from 'react';
import { useSelector } from 'react-redux';
import { useChatTrust } from '../../../desktop/chatTrust';
import { DesktopIcon } from '../../../desktop/DesktopIcon';
import { desktopAction, keyLabel } from '../../../desktop/link';
import { ToolCallDetails } from '../../../protocol';
import { selectDesktop } from '../../../redux/slices/desktop';
import { ToolTip } from '../../components/ToolTip';
import './DesktopApproval.scss';

// Desktop approval card (#23): a pending tool call is shown expanded —
// diff, command or parameters — under an "Approval needed" strip, with
// a row of labelled actions. Keys: Enter approves, Shift+Enter approves
// and remembers, Esc rejects (see ChatToolCall's key listener).

/** What a pending tool call is about to do: "wants to edit a file". */
export function approvalWhat(details: ToolCallDetails | undefined, origin: string, name: string): string {
    if (details?.type === 'fileChange') return 'wants to edit a file';
    if (details?.type === 'shellCommand') return 'wants to run a command';
    return `wants to use ${name}${origin === 'mcp' ? ' (MCP)' : ''}`;
}

export function DesktopApprovalHead({ what }: { what: string }) {
    return (
        <div className="d-ap-head">
            <DesktopIcon name="shieldAlert" size={15} />
            <b>Approval needed</b>
            <span className="what">· ECA {what}</span>
        </div>
    );
}

/** Tooltip id unique to one rendered row (several calls may wait at once). */
function useTipId(prefix: string): string {
    return `${prefix}-${useId().replace(/[^\w-]/g, '')}`;
}

function ApproveAllButton({ chatId, onApprove }: { chatId: string; onApprove: () => void }) {
    const [, setChatTrust] = useChatTrust(chatId);
    const tipId = useTipId('ap-all');
    const approveAll = () => {
        setChatTrust(true, { chatOnly: true });
        onApprove();
        desktopAction('toast', {
            kind: 'approval',
            icon: 'flame',
            title: 'Auto-approve is on for this chat',
            text: 'Switch back anytime from the composer.',
            timeout: 3500,
        });
    };
    return (
        <>
            <button type="button" className="d-btn sm ghost" data-tooltip-id={tipId} onClick={approveAll}>
                Approve all in this chat
            </button>
            <ToolTip id={tipId} place="top" content="Switches this chat to Auto-approve (trust mode)" />
        </>
    );
}

interface RowProps {
    /** Set for tool calls of the open chat: offers "Approve all in this chat". */
    chatId?: string;
    hideRemember: boolean;
    /** Shell commands that "remember" would newly allow. */
    rememberKeys: string[];
    onApprove: () => void;
    onApproveAndRemember: () => void;
    onReject: () => void;
}

export function DesktopApprovalRow({ chatId, hideRemember, rememberKeys, onApprove, onApproveAndRemember, onReject }: RowProps) {
    const platform = useSelector(selectDesktop)?.platform;
    const k = (combo: string) => keyLabel(combo, platform);
    const rememberTip = rememberKeys.length > 0
        ? `Also allow ${rememberKeys.join(', ')} without asking for the rest of this session`
        : 'Allow this tool without asking for the rest of this session';
    const tipId = useTipId('ap-remember');
    return (
        <div className="d-ap-actions">
            <button type="button" className="d-btn sm" onClick={onReject}>
                <DesktopIcon name="x" size={13} />Reject<kbd>Esc</kbd>
            </button>
            <span className="d-ap-spacer" />
            {chatId && <ApproveAllButton chatId={chatId} onApprove={onApprove} />}
            {!hideRemember && (
                <>
                    <button type="button" className="d-btn sm" data-tooltip-id={tipId} onClick={onApproveAndRemember}>
                        Approve &amp; remember<kbd>{k('Shift+Enter')}</kbd>
                    </button>
                    <ToolTip id={tipId} place="top" content={rememberTip} />
                </>
            )}
            <button type="button" className="d-btn sm primary" onClick={onApprove}>
                <DesktopIcon name="check" size={13} />Approve<kbd>{k('Enter')}</kbd>
            </button>
        </div>
    );
}
