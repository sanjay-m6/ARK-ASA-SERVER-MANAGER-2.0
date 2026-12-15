import type { LucideIcon } from 'lucide-react';
import { cn } from '../../utils/helpers';
import type { ServerType } from '../../types';

export interface FilterTabItem<T extends string = string> {
    id: T;
    label: string;
    icon?: LucideIcon;
    count?: number;
    hasIndicator?: boolean;
}

interface FilterTabsProps<T extends string = string> {
    items: FilterTabItem<T>[];
    value: T;
    onChange: (value: T) => void;
    engine?: ServerType;
    className?: string;
}

/** Nested-radius segmented control (`rounded-[10px]` shell, `4px` padding, `6px` inner tabs) with unified engine or neutral selection. */
export default function FilterTabs<T extends string = string>({
    items,
    value,
    onChange,
    engine = 'ASA',
    className,
}: FilterTabsProps<T>) {
    const activeAccent =
        engine === 'ASE'
            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30'
            : 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30';

    return (
        <div
            className={cn(
                'inline-flex flex-wrap items-center gap-1 p-1 rounded-[10px] bg-[var(--bg-deep)] border border-[var(--border)]',
                className
            )}
            role="tablist"
        >
            {items.map((item) => {
                const isActive = item.id === value;
                const Icon = item.icon;
                return (
                    <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => onChange(item.id)}
                        className={cn(
                            'inline-flex items-center gap-2 h-8 px-3 rounded-[6px] text-xs font-medium border transition-colors duration-150 ease-unslop cursor-pointer whitespace-nowrap',
                            isActive
                                ? activeAccent
                                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                        )}
                    >
                        {Icon && <Icon className="w-4 h-4 shrink-0" strokeWidth={1.5} />}
                        <span>{item.label}</span>
                        {typeof item.count === 'number' && (
                            <span
                                className={cn(
                                    'font-mono text-xs tabular-nums px-1.5 py-0.5 rounded-[4px] leading-none',
                                    isActive
                                        ? 'bg-black/10 dark:bg-white/10 text-current'
                                        : 'bg-[var(--surface-hover)] text-[var(--text-muted)]'
                                )}
                            >
                                {item.count}
                            </span>
                        )}
                        {item.hasIndicator && (
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" aria-hidden="true" />
                        )}
                    </button>
                );
            })}
        </div>
    );
}
