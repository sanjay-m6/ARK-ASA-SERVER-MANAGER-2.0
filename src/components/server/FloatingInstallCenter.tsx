import { useInstallStore } from '../../stores/installStore';
import {
    Terminal,
    Trash2,
    Layers,
    CheckCircle,
    AlertCircle,
    Loader2,
    PanelBottomClose,
    Maximize2,
    ArrowUpRight,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { motion, AnimatePresence } from 'framer-motion';
import { cn } from '../../utils/helpers';

const UNSLOP_EASE = [0.22, 1, 0.36, 1] as const;

export default function FloatingInstallCenter() {
    const { t } = useTranslation();
    const {
        activeInstalls,
        setViewingPath,
        removeInstall,
        clearCompleted,
        draftSetup,
        setDraftSetup,
        setDraftOpen,
        isDraftOpen,
        isInstallCenterOpen,
        setInstallCenterOpen,
    } = useInstallStore();

    const tasks = Object.values(activeInstalls);
    const activeCount = tasks.filter((item) => !item.isComplete && !item.isError).length;
    const completedCount = tasks.filter((item) => item.isComplete).length;
    const failedCount = tasks.filter((item) => item.isError).length;
    const hasDraft = !!draftSetup && !isDraftOpen;
    const totalCards = tasks.length + (hasDraft ? 1 : 0);

    const openTaskConsole = (installPath: string) => {
        setViewingPath(installPath);
        setInstallCenterOpen(false);
    };

    const resumeDraft = () => {
        setDraftOpen(true);
        setInstallCenterOpen(false);
    };

    return (
        <AnimatePresence>
            {totalCards > 0 && isInstallCenterOpen && (
                <motion.section
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                    transition={{ duration: 0.18, ease: UNSLOP_EASE }}
                    className={cn(
                        'fixed bottom-12 right-4 left-4 sm:left-auto sm:right-6 z-50 font-sans',
                        totalCards > 1 ? 'sm:w-[600px]' : 'sm:w-[380px]'
                    )}
                    aria-label={t('installCenter.title', 'Installation center')}
                >
                    <div className="bg-[var(--surface)] border border-[var(--border-hover)] rounded-2xl shadow-xl overflow-hidden">
                        {/* Header Bar */}
                        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                            <div className="flex items-center gap-2.5 min-w-0">
                                <div className="relative flex-shrink-0">
                                    <div className="w-8 h-8 rounded-[8px] bg-sky-500/14 border border-sky-500/30 flex items-center justify-center text-sky-600 dark:text-sky-400">
                                        <Layers className="w-4 h-4" strokeWidth={1.5} />
                                    </div>
                                    {activeCount > 0 && (
                                        <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] px-1 items-center justify-center rounded-full bg-sky-500 font-mono text-xs tabular-nums font-medium text-slate-950">
                                            {activeCount}
                                        </span>
                                    )}
                                </div>
                                <div className="min-w-0">
                                    <h3 className="text-sm font-medium text-[var(--text-primary)] truncate">
                                        {t('installCenter.title', 'Installation center')}
                                    </h3>
                                    <p className="text-xs text-[var(--text-secondary)] truncate">
                                        {activeCount > 0
                                            ? t('installCenter.activeJobs', {
                                                  count: activeCount,
                                                  defaultValue: '{{count}} active',
                                              })
                                            : hasDraft
                                            ? t('installCenter.setupDraftActive', 'Setup draft ready to resume')
                                            : t('installCenter.allDone', 'All tasks finished')}
                                    </p>
                                </div>
                            </div>

                            <div className="flex items-center gap-1.5 flex-shrink-0">
                                {(completedCount > 0 || failedCount > 0) && (
                                    <button
                                        type="button"
                                        onClick={clearCompleted}
                                        className="px-2.5 h-7 rounded-[6px] text-xs font-medium bg-[var(--surface)] hover:bg-rose-500/12 text-[var(--text-secondary)] hover:text-rose-500 border border-[var(--border)] transition-colors duration-150 flex items-center gap-1 cursor-pointer"
                                        title={t('installCenter.clearAll', 'Clear finished jobs')}
                                    >
                                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        <span>{t('common.clear', 'Clear')}</span>
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => setInstallCenterOpen(false)}
                                    className="px-2.5 h-7 rounded-[6px] text-xs font-medium bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] transition-colors duration-150 flex items-center gap-1 cursor-pointer"
                                    title={t('installCenter.dockToBar', 'Minimize to bottom bar')}
                                >
                                    <PanelBottomClose className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    <span className="hidden sm:inline">{t('installCenter.dock', 'Dock')}</span>
                                </button>
                            </div>
                        </div>

                        {/* Responsive Card Grid */}
                        <div
                            className={cn(
                                'p-3 grid gap-2.5 max-h-[340px] overflow-y-auto custom-scrollbar',
                                totalCards > 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
                            )}
                        >
                            {hasDraft && (
                                <div
                                    onClick={resumeDraft}
                                    role="button"
                                    tabIndex={0}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault();
                                            resumeDraft();
                                        }
                                    }}
                                    className="group bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-sky-500/40 rounded-xl p-3 flex flex-col gap-3 transition-colors duration-150 cursor-pointer"
                                >
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="flex items-center gap-2.5 min-w-0">
                                            <div className="w-8 h-8 rounded-[8px] bg-sky-500/12 text-sky-600 dark:text-sky-400 border border-sky-500/25 flex items-center justify-center flex-shrink-0">
                                                <Layers className="w-4 h-4" strokeWidth={1.5} />
                                            </div>
                                            <div className="min-w-0">
                                                <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                                                    {draftSetup.formData.name ||
                                                        t('installCenter.unnamedSetup', 'Unnamed server setup')}
                                                </div>
                                                <div className="flex items-center gap-1.5 mt-0.5 text-xs text-[var(--text-muted)]">
                                                    <span className="px-1.5 py-px rounded-[4px] bg-sky-500/10 text-sky-600 dark:text-sky-400 font-mono border border-sky-500/20">
                                                        {draftSetup.formData.serverType || 'ASA'}
                                                    </span>
                                                    <span>{t('installCenter.setupDraft', 'Draft')}</span>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-1 flex-shrink-0">
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    resumeDraft();
                                                }}
                                                className="p-1.5 rounded-[6px] bg-sky-500/12 hover:bg-sky-500/20 text-sky-600 dark:text-sky-400 border border-sky-500/25 transition-colors cursor-pointer"
                                                title={t('installCenter.resume', 'Resume server setup')}
                                            >
                                                <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setDraftSetup(null);
                                                }}
                                                className="p-1.5 rounded-[6px] bg-[var(--surface)] hover:bg-rose-500/12 text-[var(--text-muted)] hover:text-rose-500 border border-[var(--border)] transition-colors cursor-pointer"
                                                title={t('installCenter.discard', 'Discard draft')}
                                            >
                                                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                            </button>
                                        </div>
                                    </div>

                                    {(() => {
                                        const totalSteps = draftSetup.formData.serverType === 'ASE' ? 6 : 3;
                                        const pct = Math.round((draftSetup.step / totalSteps) * 100);
                                        return (
                                            <div className="space-y-1.5">
                                                <div className="flex items-center justify-between text-xs">
                                                    <span className="text-[var(--text-secondary)]">
                                                        {t('installCenter.minimizedAtStep', {
                                                            defaultValue: 'Step {{step}} / {{total}}',
                                                            step: draftSetup.step,
                                                            total: totalSteps,
                                                        })}
                                                    </span>
                                                    <span className="font-mono tabular-nums font-medium text-[var(--text-primary)]">{pct}%</span>
                                                </div>
                                                <div className="h-1.5 bg-[var(--surface)] rounded-full overflow-hidden">
                                                    <div
                                                        className="h-full w-full rounded-full bg-sky-500 origin-left transition-transform duration-200"
                                                        style={{ transform: `scaleX(${pct / 100})` }}
                                                    />
                                                </div>
                                            </div>
                                        );
                                    })()}
                                </div>
                            )}

                            {tasks.map((task) => {
                                const isRunning = !task.isComplete && !task.isError;
                                const isASE = task.serverType === 'ASE';
                                const isIndeterminate = task.progress === null && isRunning;
                                const pct = task.progress === null ? 0 : Math.min(100, Math.max(0, Math.round(task.progress)));

                                return (
                                    <div
                                        key={task.jobId}
                                        onClick={() => openTaskConsole(task.jobId)}
                                        role="button"
                                        tabIndex={0}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault();
                                                openTaskConsole(task.installPath);
                                            }
                                        }}
                                        className={cn(
                                            'group bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] rounded-xl p-3 border flex flex-col gap-3 transition-colors duration-150 cursor-pointer',
                                            task.isComplete
                                                ? 'border-emerald-500/30'
                                                : task.isError
                                                ? 'border-rose-500/30'
                                                : 'border-[var(--border)] hover:border-[var(--border-hover)]'
                                        )}
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="flex items-center gap-2.5 min-w-0">
                                                <div
                                                    className={cn(
                                                        'w-8 h-8 rounded-[8px] flex items-center justify-center border flex-shrink-0',
                                                        task.isComplete
                                                            ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-600 dark:text-[#4cc38a]'
                                                            : task.isError
                                                            ? 'bg-rose-500/12 border-rose-500/30 text-rose-500 dark:text-[#e5484d]'
                                                            : isASE
                                                            ? 'bg-amber-500/12 border-amber-500/30 text-amber-600 dark:text-amber-400'
                                                            : 'bg-sky-500/12 border-sky-500/30 text-sky-600 dark:text-sky-400'
                                                    )}
                                                >
                                                    {task.isComplete ? (
                                                        <CheckCircle className="w-4 h-4" strokeWidth={1.5} />
                                                    ) : task.isError ? (
                                                        <AlertCircle className="w-4 h-4" strokeWidth={1.5} />
                                                    ) : (
                                                        <Loader2 className="w-4 h-4 animate-spin" />
                                                    )}
                                                </div>

                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-1">
                                                        <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                                                            {task.name}
                                                        </span>
                                                        <ArrowUpRight className="w-3.5 h-3.5 text-[var(--text-muted)] group-hover:text-[var(--text-primary)] transition-colors flex-shrink-0" strokeWidth={1.5} />
                                                    </div>
                                                    <div className="flex items-center gap-1.5 mt-0.5 text-xs text-[var(--text-muted)] truncate">
                                                        <span
                                                            className={cn(
                                                                'px-1.5 py-px rounded-[4px] font-mono border',
                                                                isASE
                                                                    ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20'
                                                                    : 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20'
                                                            )}
                                                        >
                                                            {task.serverType}
                                                        </span>
                                                        <span className="truncate">{task.mapName}</span>
                                                    </div>
                                                </div>
                                            </div>

                                            <div className="flex items-center gap-1 flex-shrink-0">
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        openTaskConsole(task.jobId);
                                                    }}
                                                    className="px-2 h-7 rounded-[6px] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer"
                                                    title={t('installCenter.viewLogs', 'Open installation console')}
                                                >
                                                    <Terminal className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                    <span>Logs</span>
                                                </button>
                                                {!isRunning && (
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            removeInstall(task.jobId);
                                                        }}
                                                        className="p-1.5 rounded-[6px] hover:bg-rose-500/12 text-[var(--text-muted)] hover:text-rose-500 transition-colors cursor-pointer"
                                                        title={t('installCenter.dismiss', 'Dismiss')}
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        <div className="space-y-1.5">
                                            <div className="flex items-center justify-between gap-2 text-xs">
                                                <span className="text-[var(--text-secondary)] truncate">
                                                    {task.message || task.stage}
                                                </span>
                                                <span className="font-mono tabular-nums font-medium text-[var(--text-primary)] flex-shrink-0">
                                                    {isIndeterminate ? '—' : `${pct}%`}
                                                </span>
                                            </div>

                                            <div className="h-1.5 bg-[var(--surface)] rounded-full overflow-hidden">
                                                <div
                                                    className={cn(
                                                        'h-full rounded-full origin-left transition-transform duration-200',
                                                        isIndeterminate ? 'w-2/5 animate-pulse' : 'w-full',
                                                        task.isComplete
                                                            ? 'bg-[#4cc38a]'
                                                            : task.isError
                                                            ? 'bg-[#e5484d]'
                                                            : isASE
                                                            ? 'bg-amber-500'
                                                            : 'bg-sky-500'
                                                    )}
                                                    style={isIndeterminate ? undefined : { transform: `scaleX(${pct / 100})` }}
                                                />
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </motion.section>
            )}
        </AnimatePresence>
    );
}
