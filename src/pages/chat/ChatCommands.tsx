import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { TooltipRefProps } from "react-tooltip";
import { isDesktop } from "../../desktop/link";
import { ChatCommand } from "../../protocol";
import { State, useEcaDispatch } from "../../redux/store";
import { queryCommands } from "../../redux/thunks/chat";
import { asClientCommand } from "../../resume";
import { ToolTip } from "../components/ToolTip";
import './ChatCommands.scss';
import './ChatContexts.scss';

interface Props {
    chatId: string,
    input: HTMLTextAreaElement | null,
    onCommandSelected: (cmd: ChatCommand) => void,
    onCompleting: (completing: boolean) => void,
}

function icon(command: ChatCommand): React.ReactNode {
    let icon = '';
    switch (command.type) {
        case 'mcpPrompt':
            icon = 'debug-line-by-line';
            break;
        case 'native':
            icon = 'menu';
            break;
        default:
            icon = 'question';
            break;
    }

    return (<i className={`icon ${command.type} codicon codicon-${icon}`}></i>);
}

function isCommand(input: HTMLTextAreaElement | null): boolean {
    return input?.value.startsWith('/') || false;
}

export const ChatCommands = memo(({ chatId, input, onCommandSelected, onCompleting }: Props) => {
    const dispatch = useEcaDispatch();
    const openPopupRef = useRef<TooltipRefProps>(null);
    const [selectedIndex, setSelectedIndex] = useState(0);
    const [show, setShow] = useState(false);
    const serverCommands = useSelector((state: State) => state.chat.commands);
    // `/resume` runs on the client where the host lists chats (see
    // resume.ts): without the server's arguments, which picking it
    // would ask for, and with the client's description.
    const clientResume = useSelector((state: State) => state.chat.chatListSupported !== false);
    const commands = useMemo(
        () => clientResume ? serverCommands?.map(asClientCommand) : serverCommands,
        [serverCommands, clientResume]);

    const promptValue = input?.value;
    const query = promptValue?.substring(1) || '';
    // Desktop host: nothing to pick (no match, or no server to ask — a
    // sleeping workspace) means no popup, and Enter sends the prompt as
    // typed. Other hosts keep the popup (and swallow Enter) while typing.
    const visible = show && (!isDesktop() || (!!commands && commands.length > 0));

    useEffect(() => {
        if (isCommand(input)) {
            dispatch(queryCommands({
                chatId,
                query: query,
            }));
        }
    }, [promptValue]);

    useEffect(() => {
        if (visible) {
            // Each time it opens, from the first command.
            setSelectedIndex(0);
            openPopupRef.current?.open({ anchorSelect: '.prompt-area .field', });
            onCompleting(true);
        } else {
            openPopupRef.current?.close();
            onCompleting(false);
        }
    }, [visible]);

    const selectCommand = (command: ChatCommand, event: any) => {
        setShow(false);
        event.preventDefault();
        onCommandSelected(command);
    }

    useEffect(() => {
        setSelectedIndex(0);
    }, [commands?.length]);

    useEffect(() => {
        if (!input) return;

        // Only user-driven events may open the popup: typing (native
        // `input`) and focusing the field. Programmatic value changes —
        // prompt history navigation, prefill, command insertion — never
        // do; otherwise restoring a `/command` from history popped the
        // list open and its ArrowUp/ArrowDown handlers below swallowed
        // the next history keystrokes.
        const updateShow = () => {
            setShow(isCommand(input) && !input.value.includes(' '));
        }
        const handleBlur = () => setShow(false);

        const handleKeyDown = (e: KeyboardEvent) => {
            if (!show || !commands || commands.length === 0) return;
            if (e.key === "ArrowDown") {
                setSelectedIndex((prev) => (prev + 1) % commands.length);
                e.preventDefault();
            } else if (e.key === "ArrowUp") {
                setSelectedIndex((prev) => (prev - 1 + commands.length) % commands.length);
                e.preventDefault();
            } else if ((e.key === "Enter" || e.key === "Tab") && commands[selectedIndex]) {
                selectCommand(commands[selectedIndex], e)
            } else if (e.key === "Escape") {
                setShow(false);
                e.preventDefault();
            }
        };

        input.addEventListener('input', updateShow);
        input.addEventListener('focus', updateShow);
        input.addEventListener('blur', handleBlur);
        input.addEventListener('keydown', handleKeyDown);
        return () => {
            input.removeEventListener('input', updateShow);
            input.removeEventListener('focus', updateShow);
            input.removeEventListener('blur', handleBlur);
            input.removeEventListener('keydown', handleKeyDown);
        };
        // `show` must be a dep: handleKeyDown closes over it, and without it
        // Escape (show=false, same value) left a stale handler that still
        // treated the next Enter as a command selection.
    }, [input, show, commands, selectedIndex, onCommandSelected]);

    return visible ? (
        <ToolTip
            ref={openPopupRef}
            delayHide={0}
            delayShow={0}
            globalCloseEvents={{ escape: true, clickOutsideAnchor: true }}
            imperativeModeOnly
            clickable
            className="scrollable commands-container"
            place="top-start">
            <ul className="commands">
                {commands && commands.map((command, index) => (
                    <li onClick={(e) => selectCommand(command, e)}
                        onMouseDown={(e) => selectCommand(command, e)}
                        onMouseEnter={() => setSelectedIndex(index)}
                        key={index}
                        className={`item ${index === selectedIndex ? 'selected' : ''}`}>
                        {icon(command)}
                        <span className="label">{command.name}</span>
                        <span className="args">({(command.arguments ?? []).map((a) => a.name).join(', ')})</span>
                        <span className="description">{command.description}</span>
                    </li>
                ))}
            </ul>
        </ToolTip>
    ) : null;
});
