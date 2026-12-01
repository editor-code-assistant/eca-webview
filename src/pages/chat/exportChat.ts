import { webviewSend } from '../../hooks';
import { Chat, ChatMessage } from '../../redux/slices/chat';
import { base64ByteLength, formatBytes } from './ChatImage';

function messagesToMarkdown(messages: ChatMessage[]): string {
    const parts: string[] = [];

    for (const msg of messages) {
        switch (msg.type) {
            case 'text': {
                const roleLabel = msg.role === 'user' ? 'User' : msg.role === 'assistant' ? 'Assistant' : 'System';
                parts.push(`## ${roleLabel}\n\n${msg.value}`);
                break;
            }
            case 'toolCall': {
                parts.push(`### Tool Call: ${msg.name} (${msg.status})\n`);
                if (msg.argumentsText) {
                    parts.push(`\`\`\`json\n${msg.argumentsText}\n\`\`\``);
                }
                if (msg.summary) {
                    parts.push(`**Summary:** ${msg.summary}`);
                }
                if (msg.outputs && msg.outputs.length > 0) {
                    parts.push(`**Output:**\n\`\`\`\n${msg.outputs.map(o => o.text).join('\n')}\n\`\`\``);
                }
                if (msg.subagentMessages && msg.subagentMessages.length > 0) {
                    parts.push(`#### Subagent Messages\n\n${messagesToMarkdown(msg.subagentMessages)}`);
                }
                break;
            }
            case 'reason': {
                if (msg.content) {
                    parts.push(`### Thinking\n\n${msg.content}`);
                }
                break;
            }
            case 'hook': {
                parts.push(`### Hook: ${msg.name} (${msg.status})`);
                if (msg.output) {
                    parts.push(`\`\`\`\n${msg.output}\n\`\`\``);
                }
                if (msg.error) {
                    parts.push(`**Error:** ${msg.error}`);
                }
                break;
            }
            case 'flag': {
                parts.push(`---\n\n🚩 **${msg.text}**\n\n---`);
                break;
            }
            // Not its bytes: the export stays a light text file.
            case 'image': {
                parts.push(`*[Image: ${msg.mediaType}, ${formatBytes(base64ByteLength(msg.base64))}]*`);
                break;
            }
            case 'sources': {
                parts.push(`**Sources**\n\n${msg.sources.map((s, i) => `${i + 1}. [${s.title.replace(/[[\]]/g, '')}](${s.url})`).join('\n')}`);
                break;
            }
        }
    }

    return parts.join('\n\n');
}

/** Save a chat as Markdown through the host's save dialog. */
export function exportChatToMarkdown(chat: Chat | undefined, fallbackTitle?: string): void {
    if (!chat || chat.messages.length === 0) return;
    const title = chat.title || fallbackTitle || 'Chat Export';
    const markdown = `# ${title}\n\n${messagesToMarkdown(chat.messages)}`;
    const defaultName = `${title.replace(/[^a-zA-Z0-9]/g, '-').replace(/-+/g, '-').toLowerCase()}.md`;
    webviewSend('editor/saveFile', { content: markdown, defaultName });
}
