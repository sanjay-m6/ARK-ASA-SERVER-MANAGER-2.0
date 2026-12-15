import { useState } from 'react';
import { useCrashNotificationStore } from '../../stores/crashNotificationStore';
import { X, Search, FileDown, Trash2, Calendar, HardDrive, Cpu, AlertTriangle, ShieldCheck, HelpCircle } from 'lucide-react';
import { motion } from 'framer-motion';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '../ui/ConfirmDialog';

export default function CrashArchiveModal() {
    const { t } = useTranslation();
    const { archive, isArchiveOpen, setArchiveOpen, clearArchive } = useCrashNotificationStore();
    const [search, setSearch] = useState('');
    const [statusFilter, setStatusFilter] = useState<'All' | 'Resolved' | 'Archived'>('All');
    const [expandedIds, setExpandedIds] = useState<string[]>([]);
    const [confirmClearOpen, setConfirmClearOpen] = useState(false);

    const toggleExpand = (id: string) => {
        setExpandedIds(prev =>
            prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
        );
    };

    const handleExportJson = () => {
        try {
            const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(archive, null, 2));
            const downloadAnchor = document.createElement('a');
            downloadAnchor.setAttribute('href', dataStr);
            downloadAnchor.setAttribute('download', `ai_copilot_crash_history_${Date.now()}.json`);
            document.body.appendChild(downloadAnchor);
            downloadAnchor.click();
            downloadAnchor.remove();
            toast.success(t('crashArchive.exported', 'Crash history exported'));
        } catch {
            toast.error(t('crashArchive.exportFailed', 'Failed to export crash history'));
        }
    };

    const handleConfirmClearHistory = () => {
        clearArchive();
        setConfirmClearOpen(false);
        toast.success(t('crashArchive.cleared', 'Crash history archive cleared'));
    };

    const filtered = archive.filter(item => {
        const matchesSearch =
            item.serverName.toLowerCase().includes(search.toLowerCase()) ||
            item.crashReason.toLowerCase().includes(search.toLowerCase()) ||
            item.exceptionType.toLowerCase().includes(search.toLowerCase()) ||
            item.executableName.toLowerCase().includes(search.toLowerCase()) ||
            (item.diagnosis?.rootCause && item.diagnosis.rootCause.toLowerCase().includes(search.toLowerCase()));

        const matchesStatus =
            statusFilter === 'All' ||
            item.status === statusFilter;

        return matchesSearch && matchesStatus;
    });

    if (!isArchiveOpen) return null;

    return (
        <>
            <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
                <div
                    className="absolute inset-0 bg-black/75"
                    onClick={() => setArchiveOpen(false)}
                />

                <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                    className="relative bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl w-full max-w-4xl h-[80vh] flex flex-col overflow-hidden shadow-2xl font-sans"
                >
                    {/* Header */}
                    <div className="px-6 py-4 border-b border-[var(--border)] bg-[var(--bg-deep)] flex items-center justify-between">
                        <div className="flex items-center gap-3">
                            <div className="p-2 bg-[var(--surface)] border border-[var(--border)] text-sky-400 rounded-lg">
                                <Cpu className="w-5 h-5" strokeWidth={1.5} />
                            </div>
                            <div>
                                <h2 className="text-base font-semibold text-[var(--text-primary)]">{t('crashArchive.title', 'AI crash archive')}</h2>
                                <p className="text-xs text-[var(--text-secondary)]">{t('crashArchive.subtitle', 'Review historical crash events and automated diagnoses')}</p>
                            </div>
                        </div>

                        <button
                            type="button"
                            onClick={() => setArchiveOpen(false)}
                            className="p-1.5 hover:bg-[var(--surface-hover)] rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                        >
                            <X className="w-4 h-4" strokeWidth={1.5} />
                        </button>
                    </div>

                    {/* Toolbar */}
                    <div className="px-6 py-3 bg-[var(--surface)] border-b border-[var(--border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="relative flex-1 max-w-md">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                            <input
                                type="text"
                                placeholder={t('crashArchive.searchPlaceholder', 'Search server name, exception, root cause...')}
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                className="w-full pl-9 pr-4 h-9 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] transition-colors"
                            />
                        </div>

                        <div className="flex items-center gap-2 flex-wrap">
                            <select
                                value={statusFilter}
                                onChange={(e) => setStatusFilter(e.target.value as any)}
                                className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-primary)] h-9 px-3 focus:outline-none focus:border-[var(--accent)]"
                            >
                                <option value="All">{t('crashArchive.allStatuses', 'All statuses')}</option>
                                <option value="Resolved">{t('crashArchive.status.Resolved', 'Resolved')}</option>
                                <option value="Archived">{t('crashArchive.archivedDismissed', 'Archived (dismissed)')}</option>
                            </select>

                            <button
                                type="button"
                                onClick={handleExportJson}
                                disabled={archive.length === 0}
                                className="flex items-center gap-1.5 h-9 px-3.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] disabled:opacity-50 text-[var(--text-primary)] border border-[var(--border)] rounded-lg text-xs font-medium transition-colors cursor-pointer"
                                title={t('crashArchive.exportTitle', 'Export to JSON')}
                            >
                                <FileDown className="w-3.5 h-3.5" strokeWidth={1.5} /> {t('crashArchive.exportJson', 'Export JSON')}
                            </button>

                            <button
                                type="button"
                                onClick={() => setConfirmClearOpen(true)}
                                disabled={archive.length === 0}
                                className="flex items-center gap-1.5 h-9 px-3.5 bg-red-500/10 hover:bg-red-500/20 disabled:opacity-50 text-red-400 border border-red-500/25 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                                title={t('crashArchive.clearArchive', 'Clear archive')}
                            >
                                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} /> {t('crashArchive.clearHistory', 'Clear history')}
                            </button>
                        </div>
                    </div>

                    {/* Content */}
                    <div className="flex-1 overflow-y-auto p-6 custom-scrollbar bg-[var(--bg-deep)]">
                        {filtered.length === 0 ? (
                            <div className="h-full flex flex-col items-center justify-center text-center gap-3">
                                <div className="p-3 bg-[var(--surface)] text-[var(--text-muted)] rounded-full border border-[var(--border)]">
                                    <HelpCircle className="w-6 h-6" strokeWidth={1.5} />
                                </div>
                                <div>
                                    <h3 className="font-semibold text-[var(--text-primary)] text-sm">{t('crashArchive.empty', 'No crashes logged')}</h3>
                                    <p className="text-xs text-[var(--text-secondary)] max-w-[280px] mt-1">{t('crashArchive.emptyDesc', 'Resolved or dismissed crashes appear here for future inspection.')}</p>
                                </div>
                            </div>
                        ) : (
                            <div className="flex flex-col gap-3">
                                {filtered.map((item) => {
                                    const isExpanded = expandedIds.includes(item.id);
                                    return (
                                        <div
                                            key={item.id}
                                            className="bg-[var(--surface)] border border-[var(--border)] rounded-xl overflow-hidden hover:border-[var(--border-hover)] transition-colors"
                                        >
                                            <div
                                                onClick={() => toggleExpand(item.id)}
                                                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer select-none hover:bg-[var(--surface-hover)]/40 transition-colors"
                                            >
                                                <div className="flex items-start sm:items-center gap-3">
                                                    <div className={`p-2 rounded-lg border shrink-0 ${
                                                        item.status === 'Resolved'
                                                            ? 'bg-[#30a46c]/15 text-[#4cc38a] border-[#30a46c]/30'
                                                            : 'bg-[var(--bg-deep)] text-[var(--text-muted)] border-[var(--border)]'
                                                    }`}>
                                                        {item.status === 'Resolved' ? (
                                                            <ShieldCheck className="w-4 h-4" strokeWidth={1.5} />
                                                        ) : (
                                                            <AlertTriangle className="w-4 h-4" strokeWidth={1.5} />
                                                        )}
                                                    </div>
                                                    <div>
                                                        <div className="flex items-center gap-2 flex-wrap">
                                                            <span className="font-semibold text-[var(--text-primary)] text-xs">
                                                                {item.serverName}
                                                            </span>
                                                            <span className="bg-[var(--bg-deep)] text-[var(--text-muted)] border border-[var(--border)] text-[10px] px-1.5 py-0.5 rounded font-mono">
                                                                {item.crashHash}
                                                            </span>
                                                        </div>
                                                        <div className="flex items-center gap-3 text-[11px] text-[var(--text-secondary)] mt-1 flex-wrap tabular-nums">
                                                            <span className="flex items-center gap-1">
                                                                <Calendar className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                {new Date(item.timestamp).toLocaleString()}
                                                            </span>
                                                            <span className="flex items-center gap-1">
                                                                <HardDrive className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                {item.executableName}
                                                            </span>
                                                            <span>{t('crashArchive.occurrences', 'Occurrences')}: <strong className="text-[var(--text-primary)] font-mono">{item.occurrences}</strong></span>
                                                        </div>
                                                    </div>
                                                </div>

                                                <div className="flex items-center gap-3 self-end sm:self-auto">
                                                    <span className={`text-[11px] font-medium py-0.5 px-2.5 rounded-full border ${
                                                        item.status === 'Resolved'
                                                            ? 'bg-[#30a46c]/15 text-[#4cc38a] border-[#30a46c]/30'
                                                            : 'bg-[var(--bg-deep)] text-[var(--text-secondary)] border-[var(--border)]'
                                                    }`}>
                                                        {t(`crashArchive.status.${item.status}`, item.status)}
                                                    </span>
                                                </div>
                                            </div>

                                            {isExpanded && (
                                                <div className="border-t border-[var(--border)] bg-[var(--bg-deep)] p-4 flex flex-col gap-3 text-xs">
                                                    <div className="flex flex-col gap-1">
                                                        <span className="text-[var(--text-secondary)] font-medium">{t('crashArchive.crashReason', 'Crash reason / exception:')}</span>
                                                        <span className="text-red-400 font-semibold font-mono bg-[var(--surface)] border border-[var(--border)] px-2.5 py-1 rounded w-max">
                                                            {item.crashReason} ({item.exceptionType})
                                                        </span>
                                                    </div>

                                                    {item.diagnosis ? (
                                                        <div className="flex flex-col gap-2.5 bg-[var(--surface)] border border-[var(--border)] p-3.5 rounded-lg">
                                                            <div className="flex items-center justify-between border-b border-[var(--border)] pb-1.5">
                                                                <span className="font-semibold text-sky-400 flex items-center gap-1.5">
                                                                    <Cpu className="w-4 h-4" strokeWidth={1.5} /> {t('crashArchive.diagnosisSummary', 'AI diagnosis summary')}
                                                                </span>
                                                                <span className="text-[11px] font-mono tabular-nums font-medium px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-400 border border-sky-500/30">
                                                                    {t('crashArchive.confidence', { defaultValue: '{{score}}% confidence', score: item.diagnosis.confidenceScore })}
                                                                </span>
                                                            </div>

                                                            <div className="flex flex-col gap-1">
                                                                <span className="text-[var(--text-muted)] font-medium">{t('crashArchive.rootCause', 'Root cause:')}</span>
                                                                <span className="text-[var(--text-primary)] leading-relaxed">{item.diagnosis.rootCause}</span>
                                                            </div>

                                                            <div className="flex flex-col gap-1">
                                                                <span className="text-[var(--text-muted)] font-medium">{t('crashArchive.recommendedFix', 'Recommended fix:')}</span>
                                                                <span className="text-[var(--text-primary)] leading-relaxed bg-[var(--bg-deep)] p-2.5 rounded border border-[var(--border)] block whitespace-pre-wrap font-mono text-[11px]">
                                                                    {item.diagnosis.recommendedFix}
                                                                </span>
                                                            </div>
                                                        </div>
                                                    ) : (
                                                        <div className="text-[var(--text-muted)] text-xs">{t('crashArchive.noDiagnosis', 'No diagnosis generated.')}</div>
                                                    )}

                                                    <div className="flex flex-col gap-1">
                                                        <span className="text-[var(--text-secondary)] font-medium">{t('crashArchive.logTrace', 'Log trace / exception dump:')}</span>
                                                        <pre className="bg-[#0f0f10] border border-[var(--border)] p-3 rounded-lg text-[11px] text-slate-300 font-mono overflow-x-auto max-h-36 custom-scrollbar select-text">
                                                            {item.stackTrace}
                                                        </pre>
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    {/* Footer */}
                    <div className="px-6 py-3.5 border-t border-[var(--border)] bg-[var(--surface)] flex justify-end">
                        <button
                            type="button"
                            onClick={() => setArchiveOpen(false)}
                            className="h-9 px-4 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] rounded-lg text-xs font-medium transition-colors cursor-pointer"
                        >
                            {t('crashArchive.close', 'Close archive')}
                        </button>
                    </div>
                </motion.div>
            </div>

            <ConfirmDialog
                isOpen={confirmClearOpen}
                onClose={() => setConfirmClearOpen(false)}
                onConfirm={handleConfirmClearHistory}
                title={t('crashArchive.clearHistory', 'Clear crash archive')}
                message={t('crashArchive.clearConfirm', 'Clear the entire crash history archive? This cannot be undone.')}
                confirmText={t('crashArchive.clearHistory', 'Clear history')}
                variant="danger"
            />
        </>
    );
}
