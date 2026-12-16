// Resuming chats, as in eca-emacs and eca-cli: `/resume` runs on the
// client and opens the resume picker (the one the "Resume a previous
// chat" hint of new chats opens), instead of the server's `/resume`,
// which lists the chats as text to resume one by its number. Where the
// host can't list chats (eca-web: its remote API has no `chat/list`),
// `/resume` stays the server's command (`chatListSupported`).

import { ChatCommand, ChatSummary } from "./protocol";
import { relativeTime } from "./util";

export const RESUME_COMMAND_DESCRIPTION =
    "Pick a previous chat to resume; 'latest' resumes the last one, other text filters the chats";

/**
 * The server's command as the client runs it: `/resume` without the
 * server's arguments, which picking it in the commands menu would ask
 * for, and with the client's description. Other commands as they are.
 */
export function asClientCommand(command: ChatCommand): ChatCommand {
    return command.name === 'resume'
        ? { ...command, description: RESUME_COMMAND_DESCRIPTION, arguments: [] }
        : command;
}

/**
 * When `prompt` is the `/resume` command, `{ query }`, the text typed
 * after it, if any; null otherwise. A prompt of several lines starting
 * with `/resume` is a prompt.
 */
export function parseResumeCommand(prompt: string): { query?: string } | null {
    const match = /^\/resume(?:[ \t]+(.+))?$/.exec(prompt.trim());
    if (!match) return null;
    return match[1] ? { query: match[1].trim() } : {};
}

/** Whether the text after `/resume` asks for the most recent chat. */
export function isLatest(query?: string): boolean {
    return query?.trim().toLowerCase() === 'latest';
}

/**
 * The chats the resume picker offers, in their order (most recently
 * active first): those not open in a tab, the current one included.
 */
export function resumableChats(chats: ChatSummary[], openChatIds: string[]): ChatSummary[] {
    const open = new Set(openChatIds);
    return chats.filter((c) => c.id && !open.has(c.id));
}

function chatTitle(chat: ChatSummary): string {
    return chat.title?.trim() ? chat.title : 'Untitled';
}

/** Epoch ms as a local date and time: `2026-12-16 11:03`. */
function localDateTime(ms: number): string {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * The chats' titles, unique, as the picker tells its rows apart by
 * them: one several chats share gets the date its chat started (or was
 * last active), then a number if that's not enough. Never the chat's id.
 */
export function chatTitles(chats: ChatSummary[]): string[] {
    const shared = new Map<string, number>();
    chats.forEach((c) => shared.set(chatTitle(c), (shared.get(chatTitle(c)) ?? 0) + 1));
    const used = new Set<string>();
    return chats.map((c) => {
        const title = chatTitle(c);
        const ms = c.createdAt ?? c.updatedAt;
        const base = ms != null && (shared.get(title) ?? 0) > 1
            ? `${title} (${localDateTime(ms)})`
            : title;
        let label = base;
        for (let n = 2; used.has(label); n++) {
            label = `${base} (${n})`;
        }
        used.add(label);
        return label;
    });
}

export interface ChatDetails {
    /** When the chat was last active: `5m ago`. */
    time?: string;
    /** Its prompts, or its messages from servers not telling them. */
    count?: string;
    agent?: string;
    model?: string;
    running: boolean;
    inline: boolean;
    flags: string[];
}

function quantity(n: number, noun: string): string {
    return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

/**
 * What the resume picker tells about a chat, in the order eca-emacs and
 * eca-cli show it: when it was last active, its prompts (its messages,
 * tool calls included, from ECA servers up to 0.180.0), its agent and
 * model, whether it runs or is an inline chat, and its flags.
 */
export function chatDetails(chat: ChatSummary): ChatDetails {
    const ms = chat.updatedAt ?? chat.createdAt;
    return {
        time: ms != null ? relativeTime(ms) : undefined,
        count: chat.userMessageCount != null
            ? quantity(chat.userMessageCount, 'prompt')
            : chat.messageCount != null ? quantity(chat.messageCount, 'message') : undefined,
        agent: chat.agent || undefined,
        model: chat.model || undefined,
        running: chat.status === 'running' || chat.status === 'stopping',
        inline: chat.kind === 'inline',
        flags: (chat.flags ?? []).filter((f) => typeof f === 'string' && f !== ''),
    };
}
