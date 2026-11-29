import { useCallback } from 'react';
import { useSelector } from 'react-redux';
import { webviewSend } from '../hooks';
import { applyConfigToChat } from '../redux/slices/chat';
import { selectDesktopChat } from '../redux/slices/desktop';
import { setTrust } from '../redux/slices/server';
import { State, useEcaDispatch } from '../redux/store';

export interface SetChatTrustOptions {
    /**
     * Only this chat ("Approve all in this chat"): leave the session
     * mirror — what other chats without their own value, and new chats,
     * follow — untouched.
     */
    chatOnly?: boolean;
}

/**
 * Trust ("Auto-approve") mode of a chat, and its setter.
 *
 * Same semantics as the subheader's trust toggle: the chat's own value
 * when the server sent one (scoped `config/updated`), else the session
 * mirror. The composer pill updates both — new chats inherit the last
 * choice — unless `chatOnly` is set. The chat's value is persisted
 * (`chat/update`) once the server knows the chat: a sidebar chat, or a
 * new one after its first prompt.
 */
export function useChatTrust(chatId: string): [boolean, (on: boolean, opts?: SetChatTrustOptions) => void] {
    const dispatch = useEcaDispatch();
    const globalTrust = useSelector((state: State) => state.server.trust);
    const perChatTrust = useSelector((state: State) => state.chat.chats[chatId]?.trust);
    const knownToServer = useSelector((state: State) =>
        !!selectDesktopChat(state, chatId) || (state.chat.chats[chatId]?.messages.length ?? 0) > 0);
    const trust = perChatTrust ?? globalTrust;

    const set = useCallback((on: boolean, opts: SetChatTrustOptions = {}) => {
        if (!opts.chatOnly) {
            dispatch(setTrust(on));
            webviewSend('server/setTrust', on);
        }
        dispatch(applyConfigToChat({ chatId, chat: { selectTrust: on } }));
        if (knownToServer) {
            webviewSend('chat/update', { chatId, trust: on });
        }
    }, [chatId, knownToServer, dispatch]);

    return [trust, set];
}
