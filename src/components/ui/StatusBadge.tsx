import { cn } from '../../utils/helpers';

export type StatusKind =
    | 'online'
    | 'running'
    | 'starting'
    | 'updating'
    | 'restarting'
    | 'stopping'
    | 'backing_up'
    | 'stopped'
    | 'offline'
    | 'repairing'
    | 'crashed'
    | 'startup_timeout'
    | 'outdated';

interface StatusBadgeProps {
    status: string;
    label?: string;
    className?: string;
}

const STATUS_STYLE_MAP: Record<string, { dot: string; text: string; bg: string }> = {
    online: {
        dot: 'bg-emerald-500',
        text: 'text-emerald-600 dark:text-[#4cc38a]',
        bg: 'bg-emerald-500/10 border-emerald-500/25',
    },
    running: {
        dot: 'bg-amber-500',
        text: 'text-amber-600 dark:text-amber-400',
        bg: 'bg-amber-500/10 border-amber-500/25',
    },
    repairing: {
        dot: 'bg-amber-500',
        text: 'text-amber-600 dark:text-amber-400',
        bg: 'bg-amber-500/10 border-amber-500/25',
    },
    starting: {
        dot: 'bg-sky-500',
        text: 'text-sky-600 dark:text-sky-400',
        bg: 'bg-sky-500/10 border-sky-500/25',
    },
    updating: {
        dot: 'bg-sky-500',
        text: 'text-sky-600 dark:text-sky-400',
        bg: 'bg-sky-500/10 border-sky-500/25',
    },
    backing_up: {
        dot: 'bg-sky-500',
        text: 'text-sky-600 dark:text-sky-400',
        bg: 'bg-sky-500/10 border-sky-500/25',
    },
    restarting: {
        dot: 'bg-amber-500',
        text: 'text-amber-600 dark:text-amber-400',
        bg: 'bg-amber-500/10 border-amber-500/25',
    },
    stopping: {
        dot: 'bg-amber-500',
        text: 'text-amber-600 dark:text-amber-400',
        bg: 'bg-amber-500/10 border-amber-500/25',
    },
    outdated: {
        dot: 'bg-amber-500',
        text: 'text-amber-600 dark:text-amber-400',
        bg: 'bg-amber-500/10 border-amber-500/25',
    },
    crashed: {
        dot: 'bg-rose-500',
        text: 'text-rose-600 dark:text-[#e5484d]',
        bg: 'bg-rose-500/10 border-rose-500/25',
    },
    startup_timeout: {
        dot: 'bg-rose-500',
        text: 'text-rose-600 dark:text-[#e5484d]',
        bg: 'bg-rose-500/10 border-rose-500/25',
    },
};

const DEFAULT_STYLE = {
    dot: 'bg-[var(--text-muted)]',
    text: 'text-[var(--text-secondary)]',
    bg: 'bg-[var(--surface-hover)] border-[var(--border)]',
};

/** Quiet hairline status tag with a steady semantic indicator dot (no glow or ping loops). */
export function StatusBadge({ status, label, className }: StatusBadgeProps) {
    const key = (status || 'stopped').toLowerCase();
    const style = STATUS_STYLE_MAP[key] || DEFAULT_STYLE;
    const displayText = label || key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ');

    return (
        <span
            className={cn(
                'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[6px] border text-xs font-medium leading-tight whitespace-nowrap',
                style.bg,
                style.text,
                className
            )}
        >
            <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', style.dot)} aria-hidden="true" />
            <span>{displayText}</span>
        </span>
    );
}

export default StatusBadge;
