import { useState } from 'react';
import { createPortal } from 'react-dom';
import {
    AlertTriangle,
    CheckCircle2,
    HelpCircle,
    Loader2,
    RefreshCw,
    Stethoscope,
    Wrench,
    X,
    XCircle,
} from 'lucide-react';
import { cn } from '../../../utils/helpers';
import type { ClusterHealthCheckItem, ClusterHealthReport } from './types/cluster';

interface ClusterHealthPanelProps {
    isOpen: boolean;
    report: ClusterHealthReport | null;
    isLoading: boolean;
    fixingId: string | null;
    onClose: () => void;
    onRerun: () => void;
    onApplyFix: (item: ClusterHealthCheckItem) => void;
    onOpenSettings: (route: string, serverId?: number | null) => void;
}

type Bucket = 'all' | 'critical' | 'warning' | 'passed' | 'unable_to_verify';

export function ClusterHealthPanel({
    isOpen,
    report,
    isLoading,
    fixingId,
    onClose,
    onRerun,
    onApplyFix,
    onOpenSettings,
}: ClusterHealthPanelProps) {
    const [bucket, setBucket] = useState<Bucket>('all');

    if (!isOpen) return null;

    const checks = report?.checks ?? [];
    const filtered = bucket === 'all' ? checks : checks.filter((c) => c.severity === bucket);

    return createPortal(
        <div
            className="fixed inset-0 z-[99999] bg-black/65 flex items-center justify-center p-4"
            onClick={onClose}
            role="dialog"
            aria-modal="true"
        >
            <div
                className="w-full max-w-4xl max-h-[86vh] flex flex-col rounded-2xl bg-[var(--surface)] border border-[var(--border-hover)] shadow-2xl overflow-hidden"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                    <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-lg bg-sky-500/12 border border-sky-500/30 flex items-center justify-center text-sky-400">
                            <Stethoscope className="w-4 h-4" />
                        </div>
                        <div>
                            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                                Cluster Health Doctor
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)]">
                                {report ? `${report.clusterName} · Checked ${new Date(report.checkedAt).toLocaleTimeString()}` : 'Validating ports, paths, configs, mods, and backups'}
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={onRerun}
                            disabled={isLoading}
                            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-xs text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
                        >
                            {isLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                            <span>Re-run</span>
                        </button>
                        <button
                            type="button"
                            onClick={onClose}
                            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                        >
                            <X className="w-4 h-4" />
                        </button>
                    </div>
                </div>

                {/* Filter Tabs */}
                {report && (
                    <div className="shrink-0 flex flex-wrap items-center gap-1.5 px-5 py-3 border-b border-[var(--border)] bg-[var(--surface)]">
                        <BucketBtn active={bucket === 'all'} label={`All (${checks.length})`} onClick={() => setBucket('all')} />
                        <BucketBtn active={bucket === 'critical'} tone="critical" label={`Critical (${report.criticalCount})`} onClick={() => setBucket('critical')} />
                        <BucketBtn active={bucket === 'warning'} tone="warning" label={`Warning (${report.warningCount})`} onClick={() => setBucket('warning')} />
                        <BucketBtn active={bucket === 'passed'} tone="passed" label={`Passed (${report.passedCount})`} onClick={() => setBucket('passed')} />
                        <BucketBtn active={bucket === 'unable_to_verify'} label={`Unable to verify (${report.unableToVerifyCount})`} onClick={() => setBucket('unable_to_verify')} />
                    </div>
                )}

                {/* Checks Body */}
                <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-2.5 custom-scrollbar">
                    {isLoading && !report ? (
                        <div className="py-16 flex flex-col items-center gap-2 text-xs text-[var(--text-secondary)]">
                            <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
                            <span>Scanning cluster health...</span>
                        </div>
                    ) : filtered.length === 0 ? (
                        <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                            No items in this category.
                        </div>
                    ) : (
                        filtered.map((item) => {
                            const Icon =
                                item.severity === 'critical'
                                    ? XCircle
                                    : item.severity === 'warning'
                                      ? AlertTriangle
                                      : item.severity === 'passed'
                                        ? CheckCircle2
                                        : HelpCircle;
                            const toneClass =
                                item.severity === 'critical'
                                    ? 'text-rose-400 border-rose-500/25 bg-rose-500/8'
                                    : item.severity === 'warning'
                                      ? 'text-amber-400 border-amber-500/25 bg-amber-500/8'
                                      : item.severity === 'passed'
                                        ? 'text-emerald-400 border-emerald-500/25 bg-emerald-500/8'
                                        : 'text-slate-300 border-[var(--border)] bg-[var(--bg-deep)]';

                            return (
                                <div key={item.id} className={cn('rounded-xl p-3.5 border space-y-2 text-xs', toneClass)}>
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="flex items-start gap-2.5 min-w-0">
                                            <Icon className="w-4 h-4 shrink-0 mt-0.5" />
                                            <div className="min-w-0 space-y-0.5">
                                                <div className="font-semibold text-[var(--text-primary)]">
                                                    {item.title}
                                                </div>
                                                <div className="text-[11px] text-[var(--text-secondary)]">
                                                    {item.serverName} · {item.category}
                                                </div>
                                                <p className="text-[var(--text-secondary)] leading-relaxed pt-0.5">
                                                    {item.description}
                                                </p>
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-1.5 shrink-0">
                                            {item.fixKind && (
                                                <button
                                                    type="button"
                                                    onClick={() => onApplyFix(item)}
                                                    disabled={fixingId === item.id}
                                                    className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/35 text-emerald-300 font-medium cursor-pointer disabled:opacity-50"
                                                >
                                                    {fixingId === item.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wrench className="w-3 h-3" />}
                                                    <span>Apply Fix</span>
                                                </button>
                                            )}
                                            {item.settingsRoute && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        onOpenSettings(item.settingsRoute!, item.serverId);
                                                        onClose();
                                                    }}
                                                    className="h-7 px-2.5 rounded-md bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] cursor-pointer"
                                                >
                                                    Open Settings
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    {(item.currentValue || item.expectedValue || item.suggestion) && (
                                        <div className="pl-6 space-y-1 text-[11px]">
                                            {item.currentValue && (
                                                <div className="font-mono text-[var(--text-secondary)] break-all">
                                                    <span className="text-[var(--text-muted)]">Current: </span>
                                                    {item.currentValue}
                                                </div>
                                            )}
                                            {item.expectedValue && (
                                                <div className="font-mono text-[var(--text-secondary)] break-all">
                                                    <span className="text-[var(--text-muted)]">Expected: </span>
                                                    {item.expectedValue}
                                                </div>
                                            )}
                                            {item.suggestion && (
                                                <div className="text-[var(--text-primary)]/90">
                                                    <span className="text-[var(--text-muted)]">Suggestion: </span>
                                                    {item.suggestion}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            );
                        })
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
}

function BucketBtn({
    active,
    tone,
    label,
    onClick,
}: {
    active: boolean;
    tone?: 'critical' | 'warning' | 'passed';
    label: string;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            className={cn(
                'h-7 px-2.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors',
                active
                    ? tone === 'critical'
                        ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                        : tone === 'warning'
                          ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                          : tone === 'passed'
                            ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                            : 'bg-[var(--surface-active)] border-[var(--border-hover)] text-[var(--text-primary)]'
                    : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
        >
            {label}
        </button>
    );
}
