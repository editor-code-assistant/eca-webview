import { memo } from 'react';
import { DesktopIcon } from '../../../desktop/DesktopIcon';
import { useEcaDispatch } from '../../../redux/store';
import { dismissPlanReady } from '../../../redux/slices/chat';
import { implementPlan } from '../../../redux/thunks/chat';
import './DesktopPlanReady.scss';

/**
 * End of a turn of the plan agent that went well: carry the plan out
 * with the code agent (now, or after adding to the request), or keep
 * planning.
 */
export const DesktopPlanReady = memo(function DesktopPlanReady({ chatId }: { chatId: string }) {
    const dispatch = useEcaDispatch();
    return (
        <div className="d-plan-ready" role="group" aria-label="Plan ready">
            <span className="d-pr-ic" aria-hidden="true"><DesktopIcon name="hammer" size={16} /></span>
            <span className="d-pr-tx">
                <b>Plan ready</b>
                <span>Switch this chat to the code agent and have it carry out the plan?</span>
            </span>
            <span className="d-pr-actions">
                <button type="button" className="d-btn ghost sm" onClick={() => dispatch(dismissPlanReady(chatId))}>
                    Keep planning
                </button>
                <button
                    type="button"
                    className="d-btn sm"
                    title="Switch to code and put the request in the composer, to add to it first"
                    onClick={() => dispatch(implementPlan({ chatId, edit: true }))}
                >
                    Edit first
                </button>
                <button
                    type="button"
                    className="d-btn primary sm"
                    title="Switch to code and send “Implement the plan above.”"
                    onClick={() => dispatch(implementPlan({ chatId }))}
                >
                    <DesktopIcon name="hammer" size={13} />Implement with code
                </button>
            </span>
        </div>
    );
});
