import { useState, useEffect } from 'react';
import { useCrashNotificationStore, CrashNotification } from '../../stores/crashNotificationStore';
import {
    AlertOctagon, X, ChevronDown, ChevronUp, Cpu,
    CheckCircle2, FileText, Check, Loader2
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';

function LastSeenTimer({ timestamp }: { timestamp: number }) {
    const { t } = useTranslation();
    const [text, setText] = useState(() => t('crashNotif.justNow', 'just now'));

    useEffect(() => {
        const update = () => {
            const diff = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
            if (diff < 5) {
                setText(t('crashNotif.justNow', 'just now'));
            } else if (diff < 60) {
                setText(t('crashNotif.secondsAgo', { count: diff, defaultValue: '{{count}}s ago' }));
            } else {
                const mins = Math.floor(diff / 60);
                setText(t('crashNotif.minutesAgo', { count: mins, defaultValue: '{{count}}m ago' }));
            }
        };

        update();
        const timer = setInterval(update, 1000);
        return () => clearInterval(timer);
    }, [timestamp, t]);

    return <span className="tabular-nums">{text}</span>;
}

function getProgressPct(status: string): number {
    switch (status) {
        case 'Pending': return 10;
        case 'Queued': return 30;
        case 'Analyzing': return 55;
        case 'Generating Fix': return 80;
        case 'Completed': return 100;
        default: return 0;
    }
}

function getStatusLabel(status: string): [string, string] {
    switch (status) {
        case 'Pending': return ['crashNotif.status.pending', 'Pending analysis...'];
        case 'Queued': return ['crashNotif.status.queued', 'Queued for AI...'];
        case 'Analyzing': return ['crashNotif.status.analyzing', 'Analyzing logs...'];
        case 'Generating Fix': return ['crashNotif.status.generating', 'Generating fix...'];
        case 'Completed': return ['crashNotif.status.completed', 'Diagnosis complete'];
        default: return ['crashNotif.status.idle', 'Idle'];
    }
}

interface CardProps {
    notif: CrashNotification;
}

function CrashNotificationCard({ notif }: CardProps) {
    const { t } = useTranslation();
    const { resolveNotification, dismissNotification } = useCrashNotificationStore();
    const [isExpanded, setIsExpanded] = useState(false);
    const [isApplyingFix, setIsApplyingFix] = useState(false);

    const progressPct = getProgressPct(notif.status);
    const [statusKey, statusDefault] = getStatusLabel(notif.status);
    const isAiDone = notif.status === 'Completed';

    const handleApplyFix = async () => {
        setIsApplyingFix(true);
        await new Promise((resolve) => setTimeout(resolve, 1200));
        setIsApplyingFix(false);
        toast.success(t('crashNotif.fixApplied', { defaultValue: 'AI recommendation applied to "{{name}}"', name: notif.serverName }));
        resolveNotification(notif.id);
    };

    const handleViewLogs = () => {
        toast.success(t('crashNotif.openingLogs', { defaultValue: 'Opening crash log files for "{{name}}"', name: notif.serverName }));
    };

    const handleIgnore = () => {
        dismissNotification(notif.id);
        toast.success(t('crashNotif.dismissed', { defaultValue: 'Dismissed crash alert for "{{name}}"', name: notif.serverName }));
    };

    return (
        <motion.div
            layout
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="bg-[var(--surface)] border border-red-500/35 hover:border-red-500/55 rounded-xl p-4 shadow-2xl flex flex-col gap-3 font-sans transition-colors w-96 select-none"
        >
            {/* Header */}
            <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                    <div className="p-2 bg-red-500/15 text-red-400 border border-red-500/25 rounded-lg shrink-0">
                        <AlertOctagon className="w-4 h-4" strokeWidth={1.5} />
                    </div>
                    <div>
                        <h4 className="text-sm font-semibold text-[var(--text-primary)] leading-tight">
                            {notif.serverName}
                        </h4>
                        <p className="text-xs text-red-400 font-medium mt-0.5">
                            {t('crashNotif.detected', { defaultValue: '{{reason}} detected', reason: notif.crashReason })}
                        </p>
                    </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                    <button
                        type="button"
                        onClick={() => setIsExpanded(!isExpanded)}
                        className="p-1.5 hover:bg-[var(--surface-hover)] rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                        title={isExpanded ? t('crashNotif.collapse', 'Collapse') : t('crashNotif.expand', 'Expand')}
                    >
                        {isExpanded ? <ChevronUp className="w-4 h-4" strokeWidth={1.5} /> : <ChevronDown className="w-4 h-4" strokeWidth={1.5} />}
                    </button>
                    <button
                        type="button"
                        onClick={handleIgnore}
                        className="p-1.5 hover:bg-[var(--surface-hover)] rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                        title={t('crashNotif.dismiss', 'Dismiss')}
                    >
                        <X className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                </div>
            </div>

            {/* Merge Stats */}
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)] px-2.5 bg-[var(--bg-deep)] py-1.5 rounded-lg border border-[var(--border)] tabular-nums">
                <span>{t('crashArchive.occurrences', 'Occurrences')}: <strong className="text-[var(--text-primary)] font-mono">{notif.occurrences}</strong></span>
                <span>{t('crashNotif.lastSeen', 'Last seen')}: <strong className="text-[var(--text-primary)] font-mono"><LastSeenTimer timestamp={notif.lastSeen} /></strong></span>
            </div>

            {/* AI Progress Tracker */}
            <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--text-secondary)] font-medium flex items-center gap-1.5">
                        <Cpu className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                        {t(statusKey, statusDefault)}
                    </span>
                    <span className="text-sky-400 font-mono tabular-nums font-medium">
                        {progressPct}%
                    </span>
                </div>
                <div className="h-1.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-full overflow-hidden">
                    <div
                        className={`h-full w-full origin-left rounded-full transition-transform duration-300 ${
                            isAiDone ? 'bg-[#30a46c]' : 'bg-sky-500'
                        }`}
                        style={{ transform: `scaleX(${progressPct / 100})` }}
                    />
                </div>
            </div>

            {/* Expandable Section */}
            <AnimatePresence initial={false}>
                {isExpanded && (
                    <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                        className="overflow-hidden flex flex-col gap-3 border-t border-[var(--border)] pt-3"
                    >
                        <div className="flex flex-col gap-1 text-xs">
                            <span className="text-[var(--text-secondary)] font-medium">{t('crashNotif.signature', 'Crash signature:')}</span>
                            <div className="flex gap-2 text-[var(--text-primary)] font-mono text-[11px]">
                                <span className="bg-[var(--bg-deep)] px-2 py-0.5 rounded border border-[var(--border)] truncate max-w-[140px]" title={t('crashNotif.executable', 'Executable')}>
                                    {notif.executableName}
                                </span>
                                <span className="bg-[var(--bg-deep)] px-2 py-0.5 rounded border border-[var(--border)] truncate max-w-[180px]" title={t('crashNotif.exception', 'Exception')}>
                                    {notif.exceptionType}
                                </span>
                            </div>
                        </div>

                        <div className="flex flex-col gap-1 text-xs">
                            <span className="text-[var(--text-secondary)] font-medium">{t('crashNotif.logSnippet', 'Log snippet:')}</span>
                            <pre className="bg-[#0f0f10] border border-[var(--border)] p-2.5 rounded-lg text-[11px] text-slate-300 font-mono overflow-x-auto max-h-24 custom-scrollbar">
                                {notif.stackTrace}
                            </pre>
                        </div>

                        {notif.diagnosis && (
                            <div className="flex flex-col gap-2 bg-[var(--bg-deep)] border border-[var(--border)] p-3 rounded-lg">
                                <div className="flex items-center justify-between text-xs border-b border-[var(--border)] pb-1.5">
                                    <span className="font-semibold text-sky-400 flex items-center gap-1.5">
                                        <Cpu className="w-3.5 h-3.5" strokeWidth={1.5} /> {t('crashNotif.recommendation', 'AI recommendation')}
                                    </span>
                                    <span className="text-[11px] font-mono tabular-nums font-medium px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-400 border border-sky-500/30">
                                        {t('crashArchive.confidence', { defaultValue: '{{score}}% confidence', score: notif.diagnosis.confidenceScore })}
                                    </span>
                                </div>

                                <div className="text-xs flex flex-col gap-0.5">
                                    <span className="text-[var(--text-muted)] font-medium">{t('crashArchive.rootCause', 'Root cause:')}</span>
                                    <span className="text-[var(--text-primary)] leading-relaxed">{notif.diagnosis.rootCause}</span>
                                </div>

                                <div className="text-xs flex flex-col gap-0.5">
                                    <span className="text-[var(--text-muted)] font-medium">{t('crashArchive.recommendedFix', 'Recommended fix:')}</span>
                                    <span className="text-[var(--text-primary)] leading-relaxed bg-[var(--surface)] p-2 rounded border border-[var(--border)] block whitespace-pre-wrap font-mono text-[11px]">
                                        {notif.diagnosis.recommendedFix}
                                    </span>
                                </div>

                                <div className="flex items-center gap-2 mt-1">
                                    <button
                                        type="button"
                                        disabled={isApplyingFix}
                                        onClick={handleApplyFix}
                                        className="flex-1 h-8 px-3 bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-md font-semibold text-xs transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                                    >
                                        {isApplyingFix ? (
                                            <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                        ) : (
                                            <Check className="w-3.5 h-3.5" strokeWidth={2} />
                                        )}
                                        {isApplyingFix ? t('crashNotif.applying', 'Applying...') : t('crashNotif.applyFix', 'Apply fix')}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleViewLogs}
                                        className="h-8 px-2.5 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] rounded-md font-medium text-xs transition-colors flex items-center justify-center gap-1 cursor-pointer"
                                        title={t('crashNotif.viewLogs', 'View logs')}
                                    >
                                        <FileText className="w-3.5 h-3.5" strokeWidth={1.5} /> {t('crashNotif.logs', 'Logs')}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => resolveNotification(notif.id)}
                                        className="h-8 px-2.5 bg-[#30a46c]/15 hover:bg-[#30a46c]/25 text-[#4cc38a] border border-[#30a46c]/30 rounded-md font-medium text-xs transition-colors flex items-center justify-center gap-1 cursor-pointer"
                                        title={t('crashNotif.markResolved', 'Mark resolved')}
                                    >
                                        <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.5} /> {t('crashNotif.resolve', 'Resolve')}
                                    </button>
                                </div>
                            </div>
                        )}
                    </motion.div>
                )}
            </AnimatePresence>
        </motion.div>
    );
}

export default function CrashNotificationCenter() {
    const { activeNotifications } = useCrashNotificationStore();

    return (
        <div className="fixed bottom-12 right-6 z-[100] flex flex-col gap-3 max-w-[95vw] pointer-events-none">
            <div className="flex flex-col gap-3 pointer-events-auto">
                <AnimatePresence mode="popLayout">
                    {activeNotifications.map((notif) => (
                        <CrashNotificationCard key={notif.id} notif={notif} />
                    ))}
                </AnimatePresence>
            </div>
        </div>
    );
}
