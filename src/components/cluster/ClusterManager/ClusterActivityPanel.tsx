import { useState } from 'react';
import { ArrowLeftRight, History, Trash2 } from 'lucide-react';
import { cn } from '../../../utils/helpers';
import type { ClusterActivityEntry } from './types/cluster';

interface ClusterActivityPanelProps {
    activities: ClusterActivityEntry[];
    onClear: () => void;
}

export function ClusterActivityPanel({ activities, onClear }: ClusterActivityPanelProps) {
    const [tab, setTab] = useState<'activity' | 'transfers'>('activity');

    return (
        <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
                <div className="inline-flex p-0.5 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)]">
                    <button
                        type="button"
                        onClick={() => setTab('activity')}
                        className={cn(
                            'inline-flex items-center gap-1 h-6 px-2.5 rounded-md text-[11px] font-medium cursor-pointer',
                            tab === 'activity'
                                ? 'bg-[var(--surface-active)] text-[var(--text-primary)]'
                                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        )}
                    >
                        <History className="w-3 h-3" />
                        <span>Activity</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setTab('transfers')}
                        className={cn(
                            'inline-flex items-center gap-1 h-6 px-2.5 rounded-md text-[11px] font-medium cursor-pointer',
                            tab === 'transfers'
                                ? 'bg-[var(--surface-active)] text-[var(--text-primary)]'
                                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        )}
                    >
                        <ArrowLeftRight className="w-3 h-3" />
                        <span>Transfers</span>
                    </button>
                </div>

                {tab === 'activity' && activities.length > 0 && (
                    <button
                        type="button"
                        onClick={onClear}
                        className="inline-flex items-center gap-1 text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        title="Clear activity log"
                    >
                        <Trash2 className="w-3 h-3" />
                        <span>Clear</span>
                    </button>
                )}
            </div>

            {tab === 'activity' ? (
                activities.length === 0 ? (
                    <div className="rounded-xl p-3 bg-[var(--bg-deep)] border border-[var(--border)] text-[11px] text-[var(--text-muted)] text-center">
                        No cluster operations recorded yet in this session.
                    </div>
                ) : (
                    <div className="rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] divide-y divide-[var(--border)] max-h-48 overflow-y-auto custom-scrollbar">
                        {activities.map((item) => (
                            <div key={item.id} className="px-3 py-2 text-[11px] space-y-0.5">
                                <div className="flex items-center justify-between gap-2">
                                    <span
                                        className={cn(
                                            'font-medium truncate',
                                            item.level === 'success' && 'text-emerald-400',
                                            item.level === 'warning' && 'text-amber-400',
                                            item.level === 'error' && 'text-rose-400',
                                            item.level === 'info' && 'text-sky-400'
                                        )}
                                    >
                                        {item.serverName || 'Cluster'}
                                    </span>
                                    <span className="font-mono text-[10px] text-[var(--text-muted)] shrink-0">
                                        {item.timestamp}
                                    </span>
                                </div>
                                <p className="text-[var(--text-secondary)] leading-snug break-words">
                                    {item.message}
                                </p>
                            </div>
                        ))}
                    </div>
                )
            ) : (
                <div className="rounded-xl p-3.5 bg-[var(--bg-deep)] border border-[var(--border)] space-y-1.5 text-[11px]">
                    <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                        <ArrowLeftRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                        <span>Transfer tracking is unavailable for this configuration.</span>
                    </div>
                    <p className="text-[var(--text-muted)] leading-relaxed">
                        ARK dedicated servers do not emit structured source-to-destination transfer events natively. Transfers are never inferred from player count changes.
                    </p>
                </div>
            )}
        </div>
    );
}
