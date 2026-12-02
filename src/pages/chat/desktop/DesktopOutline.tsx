import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { DesktopIcon, DesktopIconName } from '../../../desktop/DesktopIcon';
import { State } from '../../../redux/store';
import { normalizeHeadingText, OutlineEntry, outlineEntries } from './workbench';
import { flashElement } from './workbenchContext';
import './DesktopOutline.scss';

/** Room needed left of the chat's column (the scroller's padding) to show the outline. */
const MIN_MARGIN = 252;
const OUTLINE_WIDTH = 220;
/**
 * A pick stays marked while its smooth scroll runs: this long after the
 * click, then as long as scroll events keep coming (only ours: the
 * reader's wheel, keys or pointer drop the pick at once).
 */
const PICK_SETTLE_MS = 300;

const ICONS: Partial<Record<OutlineEntry['kind'], DesktopIconName>> = {
    edits: 'fileDiff',
    approval: 'shieldAlert',
    flag: 'flag',
};

// Keys that scroll the chat: the reader takes over from a pick.
const SCROLL_KEYS = new Set(['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' ']);

function sameEntries(a: OutlineEntry[], b: OutlineEntry[]): boolean {
    return a.length === b.length && a.every((e, i) => {
        const o = b[i];
        return e.key === o.key && e.label === o.label && e.index === o.index
            && e.occurrence === o.occurrence && e.toolCallId === o.toolCallId;
    });
}

function messagesScroller(nav: HTMLElement | null): HTMLElement | null {
    return nav?.parentElement?.querySelector<HTMLElement>(':scope > .messages-wrapper > .messages-container') ?? null;
}

/**
 * Where an entry jumps: its message's row, or the heading / card in it.
 * Rows say their message's index (the list also holds other rows, e.g.
 * the edge of a long chat's loaded part).
 */
function findTarget(scroller: HTMLElement, entry: OutlineEntry): HTMLElement | null {
    const row = scroller.querySelector<HTMLElement>(`:scope > [data-msg-index="${entry.index}"]`);
    if (!row) return null;
    if (entry.kind === 'heading') {
        let skip = entry.occurrence ?? 0;
        let matched: HTMLElement | null = null;
        for (const el of row.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6, strong, b')) {
            if (matched?.contains(el)) continue; // `### **Title**`: one heading
            if (normalizeHeadingText(el.textContent ?? '') !== entry.label) continue;
            if (skip-- === 0) return el;
            matched = el;
        }
    } else if (entry.toolCallId) {
        const card = row.querySelector<HTMLElement>(`[data-tool-call-id="${CSS.escape(entry.toolCallId)}"]`);
        if (card) return card;
    }
    return row;
}

/**
 * An outline of the chat in the left margin, when the window leaves room
 * for it (desktop host): each prompt, then its turn's edits, approvals
 * and the answers' headings. It marks the part being read; a click
 * scrolls there, and the clicked entry stays marked until the reader
 * scrolls by themselves.
 */
export function DesktopOutline({ chatId }: { chatId: string }) {
    const messages = useSelector((state: State) => state.chat.chats[chatId]?.messages);
    // Same entries, same array: the list doesn't re-render while an answer streams.
    const stable = useRef<OutlineEntry[]>([]);
    const entries = useMemo(() => {
        const next = outlineEntries(messages ?? []);
        if (!sameEntries(stable.current, next)) stable.current = next;
        return stable.current;
    }, [messages]);

    const navRef = useRef<HTMLElement>(null);
    const [left, setLeft] = useState<number | null>(null); // null: no room
    const [current, setCurrent] = useState<string | null>(null);
    const pick = useRef<{ key: string; until: number } | null>(null);
    const targets = useRef(new Map<string, HTMLElement>());

    useEffect(() => targets.current.clear(), [entries]);

    const targetOf = useCallback((scroller: HTMLElement, entry: OutlineEntry): HTMLElement | null => {
        let el = targets.current.get(entry.key);
        if (!el || !el.isConnected) {
            el = findTarget(scroller, entry) ?? undefined;
            if (el) targets.current.set(entry.key, el);
        }
        return el ?? null;
    }, []);

    // Room left of the column: the scroller's padding, which follows the
    // chat area (window, side panel) and the chat width setting — both
    // change the scroller's content box.
    useLayoutEffect(() => {
        const nav = navRef.current;
        const container = nav?.parentElement;
        const scroller = messagesScroller(nav);
        if (!container || !scroller) return;
        const measure = () => {
            const pad = parseFloat(getComputedStyle(scroller).paddingLeft) || 0;
            if (pad < MIN_MARGIN) {
                setLeft(null);
                return;
            }
            const gutter = (scroller.offsetWidth - scroller.clientWidth) / 2;
            const columnLeft = scroller.getBoundingClientRect().left - container.getBoundingClientRect().left + gutter + pad;
            setLeft(Math.round(Math.max(12, columnLeft / 2 - OUTLINE_WIDTH / 2)));
        };
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(scroller);
        return () => ro.disconnect();
    }, []);

    const visible = left !== null && entries.length >= 2;

    // Scroll spy: the last entry above a line near the top of the chat.
    useEffect(() => {
        const scroller = messagesScroller(navRef.current);
        if (!scroller || !visible) return;
        let frame = 0;
        const spy = () => {
            frame = 0;
            const box = scroller.getBoundingClientRect();
            let key: string | null = null;
            const p = pick.current;
            if (p) {
                const entry = entries.find((e) => e.key === p.key);
                const top = entry ? targetOf(scroller, entry)?.getBoundingClientRect().top : undefined;
                const inView = top !== undefined && top >= box.top - 2 && top < box.bottom;
                if (entry && (inView || performance.now() < p.until)) key = p.key;
                else pick.current = null;
            }
            if (key === null) {
                const probe = box.top + Math.min(140, box.height / 4);
                for (const entry of entries) {
                    const el = targetOf(scroller, entry);
                    if (!el) continue;
                    if (el.getBoundingClientRect().top > probe) break;
                    key = entry.key;
                }
                // Scrolled to the end: the last part is the one being read.
                const overflows = scroller.scrollHeight > scroller.clientHeight + 4;
                if (overflows && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 4) {
                    key = entries[entries.length - 1].key;
                }
                key ??= entries[0].key;
            }
            setCurrent(key);
        };
        const schedule = () => {
            if (!frame) frame = requestAnimationFrame(spy);
        };
        const onScroll = () => {
            if (pick.current) pick.current.until = performance.now() + PICK_SETTLE_MS;
            schedule();
        };
        const drop = () => { pick.current = null; };
        const onKey = (e: KeyboardEvent) => {
            if (SCROLL_KEYS.has(e.key)) drop();
        };
        spy();
        scroller.addEventListener('scroll', onScroll, { passive: true });
        scroller.addEventListener('wheel', drop, { passive: true });
        scroller.addEventListener('touchstart', drop, { passive: true });
        scroller.addEventListener('pointerdown', drop);
        document.addEventListener('keydown', onKey, true);
        const ro = new ResizeObserver(schedule);
        ro.observe(scroller);
        return () => {
            cancelAnimationFrame(frame);
            scroller.removeEventListener('scroll', onScroll);
            scroller.removeEventListener('wheel', drop);
            scroller.removeEventListener('touchstart', drop);
            scroller.removeEventListener('pointerdown', drop);
            document.removeEventListener('keydown', onKey, true);
            ro.disconnect();
        };
    }, [entries, visible, targetOf]);

    // The marked entry stays in view in a long outline.
    useEffect(() => {
        const nav = navRef.current;
        if (!nav || !current || nav.scrollHeight <= nav.clientHeight) return;
        const item = nav.querySelector<HTMLElement>(`[data-key="${CSS.escape(current)}"]`);
        if (!item) return;
        const top = item.offsetTop;
        const bottom = top + item.offsetHeight;
        if (top < nav.scrollTop + 28) nav.scrollTop = Math.max(0, top - 28);
        else if (bottom > nav.scrollTop + nav.clientHeight - 8) nav.scrollTop = bottom - nav.clientHeight + 8;
    }, [current, visible]);

    // The wheel over the outline scrolls the chat (as over the rest of the
    // margin), once the outline itself can't scroll that way.
    useEffect(() => {
        const nav = navRef.current;
        if (!nav) return;
        const onWheel = (e: WheelEvent) => {
            if (e.ctrlKey) return;
            const scroller = messagesScroller(nav);
            if (!scroller) return;
            const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * scroller.clientHeight : e.deltaY;
            const outlineScrolls = dy < 0
                ? nav.scrollTop > 0
                : nav.scrollTop + nav.clientHeight < nav.scrollHeight - 1;
            if (outlineScrolls) return;
            e.preventDefault();
            pick.current = null;
            scroller.scrollTop += dy;
        };
        nav.addEventListener('wheel', onWheel, { passive: false });
        return () => nav.removeEventListener('wheel', onWheel);
    }, []);

    const go = useCallback((entry: OutlineEntry) => {
        const scroller = messagesScroller(navRef.current);
        const el = scroller && targetOf(scroller, entry);
        if (!scroller || !el) return;
        pick.current = { key: entry.key, until: performance.now() + PICK_SETTLE_MS };
        setCurrent(entry.key);
        const top = scroller.scrollTop + el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16;
        scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
        if (entry.kind === 'edits' || entry.kind === 'approval') flashElement(el);
    }, [targetOf]);

    const items = useMemo(() => entries.map((entry) => {
        const icon = ICONS[entry.kind];
        const on = current === entry.key;
        return (
            <button
                key={entry.key}
                type="button"
                data-key={entry.key}
                className={`d-ol-item ${entry.kind}${on ? ' on' : ''}`}
                title={entry.label}
                aria-current={on ? 'location' : undefined}
                onClick={() => go(entry)}
            >
                {icon && <DesktopIcon name={icon} size={12} />}
                <span>{entry.label}</span>
            </button>
        );
    }), [entries, current, go]);

    return (
        <nav
            ref={navRef}
            className="d-outline"
            aria-label="Chat outline"
            hidden={!visible}
            style={left !== null ? { left } : undefined}
        >
            {visible && (
                <>
                    <div className="d-ol-title">In this chat</div>
                    {items}
                </>
            )}
        </nav>
    );
}
