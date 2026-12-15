import { cn } from '../../utils/helpers';

interface StatTileProps {
    label: string;
    value: string | number;
    detail?: string;
    tone?: 'neutral' | 'positive' | 'warning' | 'danger' | 'asa' | 'ase';
    className?: string;
}

const TONE_VALUE_CLASSES: Record<NonNullable<StatTileProps['tone']>, string> = {
    neutral: 'text-[var(--text-primary)]',
    positive: 'text-emerald-600 dark:text-[#4cc38a]',
    warning: 'text-amber-600 dark:text-amber-400',
    danger: 'text-rose-600 dark:text-[#e5484d]',
    asa: 'text-sky-600 dark:text-sky-400',
    ase: 'text-amber-600 dark:text-amber-400',
};

/** Clean Graphite numeric stat tile (`tabular-nums`, zero decorative glow blobs or duplicate icons). */
export function StatTile({
    label,
    value,
    detail,
    tone = 'neutral',
    className,
}: StatTileProps) {
    return (
        <div
            className={cn(
                'p-4 rounded-xl bg-[var(--surface)] border border-[var(--border)] flex flex-col justify-between gap-2',
                className
            )}
        >
            <span className="text-xs font-medium text-[var(--text-muted)] truncate">{label}</span>
            <div className="flex items-baseline justify-between gap-2">
                <span
                    className={cn(
                        'text-2xl font-medium font-mono tabular-nums tracking-tight leading-none',
                        TONE_VALUE_CLASSES[tone]
                    )}
                >
                    {value}
                </span>
                {detail && (
                    <span className="text-xs text-[var(--text-secondary)] truncate">{detail}</span>
                )}
            </div>
        </div>
    );
}

export default StatTile;
