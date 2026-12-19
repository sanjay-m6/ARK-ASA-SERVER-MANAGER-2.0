import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../../utils/helpers';
import { getEngineTheme } from '../../utils/gameTheme';
import type { ServerType } from '../../types';

interface PageHeaderProps {
    title: string;
    subtitle?: string;
    icon?: LucideIcon;
    engine?: ServerType;
    meta?: ReactNode;
    actions?: ReactNode;
    className?: string;
}

/** Shared Graphite page header with flat surface framing, hairline border, and single engine accent. */
export function PageHeader({
    title,
    subtitle,
    icon: Icon,
    engine = 'ASA',
    meta,
    actions,
    className,
}: PageHeaderProps) {
    const tokens = getEngineTheme(engine);

    return (
        <header
            className={cn(
                'flex flex-col gap-4 p-4 sm:p-5 rounded-xl bg-[var(--surface)] border border-[var(--border)] xl:flex-row xl:flex-wrap xl:items-center xl:justify-between',
                className
            )}
        >
            <div className="flex w-full min-w-0 items-start gap-3 basis-auto sm:gap-3.5 sm:items-center xl:w-auto xl:flex-1 xl:basis-[420px]">
                {Icon && (
                    <div
                        className={cn(
                            'w-10 h-10 rounded-[8px] border flex items-center justify-center shrink-0',
                            tokens.accentSoftBg,
                            tokens.accentBorder,
                            tokens.accentText
                        )}
                    >
                        <Icon className="w-5 h-5" strokeWidth={1.5} />
                    </div>
                )}
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
                        <h1 className="text-xl sm:text-2xl font-medium tracking-tight text-[var(--text-primary)] leading-tight break-words">
                            {title}
                        </h1>
                        {meta}
                    </div>
                    {subtitle && (
                        <p className="text-sm text-[var(--text-secondary)] mt-1 leading-snug max-w-2xl">
                            {subtitle}
                        </p>
                    )}
                </div>
            </div>

            {actions && (
                <div className="flex w-full flex-wrap items-center gap-2 min-w-0 xl:w-auto xl:justify-end">
                    {actions}
                </div>
            )}
        </header>
    );
}

export default PageHeader;
