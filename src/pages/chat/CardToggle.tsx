import { motion } from 'framer-motion';

/**
 * The chevron of a card that opens and closes (tool calls, thoughts,
 * tasks…): a real button, so the keyboard reaches it (Tab, then Enter or
 * Space) and screen readers hear whether the card is open. Its click
 * bubbles to the card's header, which does the toggling — the mouse can
 * click anywhere on the header, as before.
 */
export function CardToggle({ open, label, className = 'chevron' }: { open: boolean, label?: string, className?: string }) {
    return (
        <button
            type="button"
            className="card-toggle"
            aria-expanded={open}
            aria-label={label ? `${label} — ${open ? 'hide' : 'show'} details` : (open ? 'Hide details' : 'Show details')}
        >
            <motion.i
                className={`${className} codicon codicon-chevron-right`}
                animate={{ rotate: open ? 90 : 0 }}
                transition={{ type: "spring", stiffness: 300, damping: 25 }}
            />
        </button>
    );
}
