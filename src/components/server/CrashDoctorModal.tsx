import { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
    X,
    AlertTriangle,
    ShieldAlert,
    Wrench,
    RefreshCw,
    CheckCircle2,
    Terminal,
    ChevronDown,
    ChevronRight,
    Info,
    Check,
} from 'lucide-react';
import { cn } from '../../utils/helpers';
import { useTranslation } from 'react-i18next';
import { diagnoseServerCrash, repairAndRecoverServer } from '../../utils/tauri';
import { CrashDiagnosisReport, ServerRepairOptions } from '../../types';
import { toast } from 'react-hot-toast';
import { useTauriEvent } from '../../hooks/useTauriEvent';

interface CrashDoctorModalProps {
    isOpen: boolean;
    serverId: number | null;
    serverName?: string;
    onClose: () => void;
    onRepaired?: () => void;
}

const UNSLOP_EASE = [0.22, 1, 0.36, 1] as const;

type CauseSeverity = 'danger' | 'warning' | 'neutral';

export default function CrashDoctorModal({
    isOpen,
    serverId,
    serverName,
    onClose,
    onRepaired,
}: CrashDoctorModalProps) {
    const { t } = useTranslation();

    const [loading, setLoading] = useState(false);
    const [report, setReport] = useState<CrashDiagnosisReport | null>(null);
    const [repairing, setRepairing] = useState(false);
    const [repairLogs, setRepairLogs] = useState<string[]>([]);
    const [repairSuccess, setRepairSuccess] = useState(false);
    const [showLogTail, setShowLogTail] = useState(false);
    const [showAdvanced, setShowAdvanced] = useState(false);

    const [options, setOptions] = useState<ServerRepairOptions>({
        quarantine_proxy_dlls: true,
        clear_mod_cache: true,
        validate_steam_files: false,
        wipe_wild_dinos: true,
        launch_no_mods: false,
        launch_after_repair: true,
    });

    const runDiagnosis = useCallback(async () => {
        if (!serverId) return;
        setLoading(true);
        setRepairSuccess(false);
        setRepairLogs([]);
        try {
            const data = await diagnoseServerCrash(serverId);
            setReport(data);
            setOptions(prev => ({
                ...prev,
                quarantine_proxy_dlls: data.active_proxy_dlls && data.active_proxy_dlls.length > 0,
                clear_mod_cache: data.mod_cache_folder_count > 0,
                wipe_wild_dinos: true,
                validate_steam_files: data.issues.some(i => i.id === 'engine_assertion_failure' || i.id === 'access_violation'),
            }));
        } catch (err: unknown) {
            console.error('Crash diagnosis failed:', err);
            const message = typeof err === 'string'
                ? err
                : err instanceof Error
                    ? err.message
                    : t('crashDoctor.diagnoseFailed', 'Failed to diagnose server');
            toast.error(message);
        } finally {
            setLoading(false);
        }
    }, [serverId, t]);

    useEffect(() => {
        if (isOpen && serverId) {
            runDiagnosis();
        }
    }, [isOpen, serverId, runDiagnosis]);

    useEffect(() => {
        if (!isOpen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !repairing) {
                onClose();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isOpen, repairing, onClose]);

    useTauriEvent<{ server_id: number; line: string; lines?: string[] }>(
        'server_log',
        useCallback((payload) => {
            if (payload.server_id === serverId) {
                setRepairLogs(prev => prev.concat(payload.lines ?? [payload.line]).slice(-40));
            }
        }, [serverId]),
        Boolean(isOpen && serverId)
    );

    if (typeof document === 'undefined') return null;

    const handleExecuteRepair = async () => {
        if (!serverId) return;
        setRepairing(true);
        setRepairLogs(['[Crash doctor] Initializing recovery sequence']);
        try {
            await repairAndRecoverServer(serverId, options);
            setRepairSuccess(true);
            toast.success(t('crashDoctor.repairSuccess', 'Recovery completed and server startup initiated'));
            if (onRepaired) {
                onRepaired();
            }
        } catch (err: unknown) {
            console.error('Server repair error:', err);
            const message = typeof err === 'string'
                ? err
                : err instanceof Error
                    ? err.message
                    : t('crashDoctor.recoverFailed', 'Failed to recover server');
            toast.error(message);
        } finally {
            setRepairing(false);
        }
    };

    const causeSeverity: CauseSeverity = report
        ? report.active_proxy_dlls.length > 0 || report.issues.some(i => i.severity === 'critical')
            ? 'danger'
            : report.fatal_error_lines.length > 0 || report.issues.some(i => i.severity === 'high')
                ? 'warning'
                : 'neutral'
        : 'neutral';

    const causeAccentClass: Record<CauseSeverity, string> = {
        danger: 'border-l-[#e5484d]',
        warning: 'border-l-amber-500',
        neutral: 'border-l-[var(--border-hover)]',
    };

    const causeIconClass: Record<CauseSeverity, string> = {
        danger: 'text-rose-600 dark:text-[#e5484d]',
        warning: 'text-amber-600 dark:text-amber-400',
        neutral: 'text-[var(--text-muted)]',
    };

    const CauseIcon = causeSeverity === 'danger'
        ? ShieldAlert
        : causeSeverity === 'warning'
            ? AlertTriangle
            : Info;

    const engineBadgeClass = report?.server_type?.toUpperCase() === 'ASE'
        ? 'border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400'
        : 'border-sky-500/25 bg-sky-500/10 text-sky-600 dark:text-sky-400';

    const pipelineOptions: Array<{
        key: keyof ServerRepairOptions;
        label: string;
        description: string;
    }> = [
        {
            key: 'quarantine_proxy_dlls',
            label: t('crashDoctor.quarantineProxyDlls', 'Quarantine proxy DLLs (.disabled)'),
            description: t('crashDoctor.quarantineDesc', 'Renames version.dll, dxgi.dll, and winhttp.dll so conflicting hooks do not load on startup'),
        },
        {
            key: 'clear_mod_cache',
            label: t('crashDoctor.purgeModCache', 'Purge CFCore mod cache'),
            description: t('crashDoctor.purgeModCacheDesc', 'Clears ShooterGame/Binaries/Win64/ShooterGame/Mods to rebuild cached mod assets'),
        },
        {
            key: 'wipe_wild_dinos',
            label: t('crashDoctor.wipeWildDinos', 'Wipe wild dinos on launch (-ForceRespawnDinos)'),
            description: t('crashDoctor.wipeWildDinosDesc', 'Removes corrupted wild spawn actors that can crash map loading after updates'),
        },
        {
            key: 'validate_steam_files',
            label: t('crashDoctor.validateFiles', 'Verify server files with SteamCMD'),
            description: t('crashDoctor.validateFilesDesc', 'Repairs missing or damaged engine binaries (typically takes 2–5 minutes)'),
        },
        {
            key: 'launch_no_mods',
            label: t('crashDoctor.safeRecoveryMode', 'Start without mods (safe recovery)'),
            description: t('crashDoctor.safeRecoveryDesc', 'Launches the vanilla map to verify base game and save file integrity'),
        },
    ];

    const formatSeverityLabel = (severity: string) => {
        const translated = t(`crashDoctor.severity.${severity}`, severity);
        return translated.charAt(0).toUpperCase() + translated.slice(1);
    };

    const modalContent = (
        <AnimatePresence>
            {isOpen && serverId && (
                <div
                    className="fixed inset-0 z-[100] flex items-center justify-center p-4"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="crash-doctor-title"
                >
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.18, ease: UNSLOP_EASE }}
                        onClick={repairing ? undefined : onClose}
                        className="fixed inset-0 bg-black/65"
                    />

                    <motion.div
                        initial={{ opacity: 0, scale: 0.98, y: 8 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.98, y: 6 }}
                        transition={{ duration: 0.2, ease: UNSLOP_EASE }}
                        onClick={(e) => e.stopPropagation()}
                        className="relative w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden rounded-2xl border border-[var(--border-hover)] bg-[var(--surface)] shadow-xl"
                    >
                        {/* Header */}
                        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-[var(--border)] bg-[var(--bg-deep)] shrink-0">
                            <div className="flex items-center gap-3 min-w-0">
                                <div className="w-9 h-9 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] flex items-center justify-center shrink-0">
                                    <ShieldAlert className={cn('w-4 h-4', causeIconClass[causeSeverity])} strokeWidth={1.5} />
                                </div>
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <h2
                                            id="crash-doctor-title"
                                            className="text-base font-semibold text-[var(--text-primary)] truncate leading-snug"
                                        >
                                            {t('crashDoctor.title', 'Crash doctor & map recovery')}
                                        </h2>
                                        {report?.server_type && (
                                            <span
                                                className={cn(
                                                    'px-1.5 py-0.5 rounded-[6px] border text-xs font-medium font-mono leading-none shrink-0',
                                                    engineBadgeClass
                                                )}
                                            >
                                                {report.server_type}
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-xs text-[var(--text-muted)] mt-0.5 truncate">
                                        <span>{serverName || report?.server_name}</span>
                                        <span className="mx-1.5" aria-hidden="true">/</span>
                                        <span>{t('crashDoctor.mapLabel', 'Map')} </span>
                                        <span className="font-mono text-[var(--text-secondary)]">
                                            {report?.map_name || t('common.loading', 'Loading')}
                                        </span>
                                    </p>
                                </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                                <button
                                    type="button"
                                    onClick={runDiagnosis}
                                    disabled={loading || repairing}
                                    title={t('crashDoctor.refresh', 'Re-scan server')}
                                    aria-label={t('crashDoctor.refresh', 'Re-scan server')}
                                    className="w-8 h-8 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors duration-150 disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-hover)] cursor-pointer"
                                >
                                    <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} strokeWidth={1.5} />
                                </button>
                                <button
                                    type="button"
                                    onClick={onClose}
                                    disabled={repairing}
                                    title={t('common.close', 'Close')}
                                    aria-label={t('common.close', 'Close')}
                                    className="w-8 h-8 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors duration-150 disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-hover)] cursor-pointer"
                                >
                                    <X className="w-4 h-4" strokeWidth={1.5} />
                                </button>
                            </div>
                        </div>

                        {/* Body */}
                        <div className="p-5 space-y-4 overflow-y-auto custom-scrollbar flex-1">
                            {loading ? (
                                <div className="py-16 flex flex-col items-center justify-center gap-3 text-center">
                                    <RefreshCw className="w-5 h-5 text-[var(--text-muted)] animate-spin" strokeWidth={1.5} />
                                    <div className="space-y-1">
                                        <p className="text-sm font-medium text-[var(--text-primary)]">
                                            {t('crashDoctor.diagnosing', 'Inspecting crash logs and server state')}
                                        </p>
                                        <p className="text-xs text-[var(--text-muted)]">
                                            {t('crashDoctor.diagnosingDesc', 'Checking proxy DLL hooks, mod cache, and world save integrity')}
                                        </p>
                                    </div>
                                </div>
                            ) : report ? (
                                <>
                                    {/* Primary Cause Summary */}
                                    <div
                                        className={cn(
                                            'p-4 rounded-xl border border-[var(--border)] border-l-2 bg-[var(--bg-deep)] flex items-start gap-3',
                                            causeAccentClass[causeSeverity]
                                        )}
                                    >
                                        <div className="w-5 h-5 flex items-center justify-center shrink-0 mt-0.5">
                                            <CauseIcon className={cn('w-4 h-4', causeIconClass[causeSeverity])} strokeWidth={1.5} />
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <div className="text-xs text-[var(--text-muted)]">
                                                {t('crashDoctor.primaryCause', 'Detected primary cause')}
                                            </div>
                                            <h3 className="text-sm font-medium text-[var(--text-primary)] mt-1">
                                                {report.primary_cause}
                                            </h3>
                                            <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                                                {report.recommended_action}
                                            </p>
                                        </div>
                                    </div>

                                    {/* Diagnostic Summary Metrics */}
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                        <div className="p-4 rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] flex flex-col justify-between gap-2">
                                            <span className="text-xs text-[var(--text-muted)] truncate">
                                                {t('crashDoctor.metrics.proxyDlls', 'Proxy DLLs')}
                                            </span>
                                            <div className="space-y-1 min-w-0">
                                                <div
                                                    className={cn(
                                                        'text-sm font-medium tabular-nums truncate',
                                                        report.active_proxy_dlls.length > 0
                                                            ? 'text-rose-600 dark:text-[#e5484d]'
                                                            : 'text-emerald-600 dark:text-[#4cc38a]'
                                                    )}
                                                >
                                                    {report.active_proxy_dlls.length > 0
                                                        ? t('crashDoctor.metrics.activeCrashing', '{{count}} active', { count: report.active_proxy_dlls.length })
                                                        : t('crashDoctor.metrics.cleanQuarantined', 'Clean')}
                                                </div>
                                                <div className="text-xs text-[var(--text-secondary)] truncate">
                                                    {report.active_proxy_dlls.join(', ') || t('crashDoctor.metrics.noHooks', 'No active hooks')}
                                                </div>
                                            </div>
                                        </div>

                                        <div className="p-4 rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] flex flex-col justify-between gap-2">
                                            <span className="text-xs text-[var(--text-muted)] truncate">
                                                {t('crashDoctor.metrics.modCache', 'Mod cache')}
                                            </span>
                                            <div className="space-y-1 min-w-0">
                                                <div className="text-sm font-medium font-mono tabular-nums text-[var(--text-primary)] truncate">
                                                    {t('crashDoctor.metrics.cachedCount', '{{count}} cached', { count: report.mod_cache_folder_count })}
                                                </div>
                                                <div className="text-xs font-mono tabular-nums text-[var(--text-secondary)] truncate">
                                                    {t('crashDoctor.metrics.mbCompiled', '{{size}} MB compiled', { size: (report.mod_cache_size_bytes / (1024 * 1024)).toFixed(1) })}
                                                </div>
                                            </div>
                                        </div>

                                        <div className="p-4 rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] flex flex-col justify-between gap-2">
                                            <span className="text-xs text-[var(--text-muted)] truncate">
                                                {t('crashDoctor.metrics.worldSave', 'World save')}
                                            </span>
                                            <div className="space-y-1 min-w-0">
                                                <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                                                    {report.primary_save_exists
                                                        ? t('crashDoctor.metrics.saveOk', 'Save present')
                                                        : t('crashDoctor.metrics.freshMap', 'No save yet')}
                                                </div>
                                                <div className="text-xs font-mono tabular-nums text-[var(--text-secondary)] truncate">
                                                    {t('crashDoctor.metrics.saveFiles', '{{size}} MB ({{count}} files)', {
                                                        size: (report.total_save_size_bytes / (1024 * 1024)).toFixed(1),
                                                        count: report.save_file_count,
                                                    })}
                                                </div>
                                            </div>
                                        </div>

                                        <div className="p-4 rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] flex flex-col justify-between gap-2">
                                            <span className="text-xs text-[var(--text-muted)] truncate">
                                                {t('crashDoctor.metrics.crashErrors', 'Crash errors')}
                                            </span>
                                            <div className="space-y-1 min-w-0">
                                                <div
                                                    className={cn(
                                                        'text-sm font-medium font-mono tabular-nums truncate',
                                                        report.fatal_error_lines.length > 0
                                                            ? 'text-amber-600 dark:text-amber-400'
                                                            : 'text-[var(--text-primary)]'
                                                    )}
                                                >
                                                    {t('crashDoctor.metrics.detectedCount', '{{count}} logged', { count: report.fatal_error_lines.length })}
                                                </div>
                                                <div className="text-xs text-[var(--text-secondary)] truncate">
                                                    {report.fatal_error_lines.length > 0
                                                        ? t('crashDoctor.metrics.inShooterLog', 'In ShooterGame.log')
                                                        : t('crashDoctor.metrics.noAssertErrors', 'No fatal lines')}
                                                </div>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Identified Crash Factors */}
                                    {report.issues.length > 0 && (
                                        <div className="space-y-2">
                                            <h4 className="text-xs font-medium text-[var(--text-muted)]">
                                                {t('crashDoctor.identifiedFactors', 'Identified crash factors ({{count}})', { count: report.issues.length })}
                                            </h4>
                                            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] divide-y divide-[var(--border)]">
                                                {report.issues.map((issue) => (
                                                    <div key={issue.id} className="p-4 flex items-start gap-3">
                                                        <span
                                                            className={cn(
                                                                'px-1.5 py-0.5 rounded-[6px] border text-xs font-medium leading-none mt-0.5 shrink-0',
                                                                issue.severity === 'critical'
                                                                    ? 'border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-[#e5484d]'
                                                                    : issue.severity === 'high'
                                                                        ? 'border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                                                        : 'border-sky-500/25 bg-sky-500/10 text-sky-600 dark:text-sky-400'
                                                            )}
                                                        >
                                                            {formatSeverityLabel(issue.severity)}
                                                        </span>
                                                        <div className="flex-1 min-w-0 space-y-1">
                                                            <h5 className="text-sm font-medium text-[var(--text-primary)]">{issue.title}</h5>
                                                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{issue.description}</p>
                                                            <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-[#4cc38a] pt-0.5">
                                                                <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                                                                <span>{issue.fix}</span>
                                                            </div>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                    {/* Fatal Error Log Excerpt */}
                                    {report.fatal_error_lines.length > 0 && (
                                        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] overflow-hidden">
                                            <button
                                                type="button"
                                                onClick={() => setShowLogTail(!showLogTail)}
                                                className="w-full px-4 py-3 flex items-center justify-between gap-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors duration-150 cursor-pointer"
                                            >
                                                <div className="flex items-center gap-2">
                                                    <Terminal className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                                    <span className="tabular-nums">
                                                        {t('crashDoctor.recentLogsTitle', 'Fatal error logs ({{count}} lines)', { count: report.fatal_error_lines.length })}
                                                    </span>
                                                </div>
                                                {showLogTail
                                                    ? <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                                    : <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />}
                                            </button>
                                            {showLogTail && (
                                                <div className="p-4 border-t border-[var(--border)] bg-[var(--bg-primary)] text-xs font-mono tabular-nums max-h-48 overflow-y-auto space-y-1 custom-scrollbar">
                                                    {report.fatal_error_lines.map((line, idx) => (
                                                        <div key={idx} className="text-rose-600 dark:text-[#e5484d] whitespace-pre-wrap break-all leading-relaxed">
                                                            {line}
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {/* Recovery Options */}
                                    <div>
                                        <button
                                            type="button"
                                            onClick={() => setShowAdvanced(!showAdvanced)}
                                            className="inline-flex items-center gap-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 rounded-[6px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-hover)] cursor-pointer"
                                        >
                                            {showAdvanced
                                                ? <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                                : <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />}
                                            <span>{t('crashDoctor.customizePipeline', 'Recovery options')}</span>
                                        </button>

                                        {showAdvanced && (
                                            <div className="mt-2 rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] divide-y divide-[var(--border)]">
                                                {pipelineOptions.map((opt) => (
                                                    <label
                                                        key={opt.key}
                                                        className="flex items-start gap-3 px-4 py-3 hover:bg-[var(--surface-hover)] transition-colors duration-150 cursor-pointer"
                                                    >
                                                        <input
                                                            type="checkbox"
                                                            checked={Boolean(options[opt.key])}
                                                            onChange={(e) => setOptions({ ...options, [opt.key]: e.target.checked })}
                                                            className="mt-0.5 w-4 h-4 rounded-[4px] border border-[var(--input-border)] bg-[var(--surface)] accent-[var(--text-primary)] shrink-0 cursor-pointer"
                                                        />
                                                        <div className="min-w-0">
                                                            <span className="block text-sm font-medium text-[var(--text-primary)] leading-snug">
                                                                {opt.label}
                                                            </span>
                                                            <span className="block text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                                                                {opt.description}
                                                            </span>
                                                        </div>
                                                    </label>
                                                ))}
                                            </div>
                                        )}
                                    </div>

                                    {/* Live Recovery Output */}
                                    {repairLogs.length > 0 && (
                                        <div className="p-4 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] font-mono text-xs tabular-nums max-h-40 overflow-y-auto custom-scrollbar space-y-1">
                                            {repairLogs.map((log, idx) => (
                                                <div key={idx} className="leading-relaxed text-[var(--text-secondary)] whitespace-pre-wrap break-all">
                                                    {log}
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </>
                            ) : (
                                <div className="py-12 text-center space-y-1">
                                    <p className="text-sm font-medium text-[var(--text-primary)]">
                                        {t('crashDoctor.diagnoseFailed', 'Failed to diagnose server')}
                                    </p>
                                    <p className="text-xs text-[var(--text-muted)]">
                                        {t('crashDoctor.refresh', 'Re-scan server')}
                                    </p>
                                </div>
                            )}
                        </div>

                        {/* Footer */}
                        <div className="px-5 py-4 border-t border-[var(--border)] bg-[var(--bg-deep)] shrink-0 flex items-center justify-between gap-3">
                            <button
                                type="button"
                                onClick={onClose}
                                disabled={repairing}
                                className="px-4 h-9 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-medium transition-colors duration-150 disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-hover)] cursor-pointer"
                            >
                                {repairSuccess ? t('common.close', 'Close') : t('common.cancel', 'Cancel')}
                            </button>

                            <button
                                type="button"
                                onClick={handleExecuteRepair}
                                disabled={repairing || loading || !report}
                                className={cn(
                                    'px-4 h-9 rounded-[8px] font-medium text-xs inline-flex items-center gap-2 transition-[color,background-color,transform] duration-150 active:scale-[0.98] disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-hover)] cursor-pointer',
                                    repairSuccess
                                        ? 'bg-[#4cc38a] hover:bg-emerald-400 text-slate-950'
                                        : 'bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)]'
                                )}
                            >
                                {repairing ? (
                                    <>
                                        <RefreshCw className="w-4 h-4 animate-spin" strokeWidth={1.5} />
                                        <span>{t('crashDoctor.healing', 'Running recovery')}</span>
                                    </>
                                ) : repairSuccess ? (
                                    <>
                                        <CheckCircle2 className="w-4 h-4" strokeWidth={1.5} />
                                        <span>{t('crashDoctor.healedCleanly', 'Recovery launched')}</span>
                                    </>
                                ) : (
                                    <>
                                        <Wrench className="w-4 h-4" strokeWidth={1.5} />
                                        <span>{t('crashDoctor.autoFixLaunch', 'Repair & launch map')}</span>
                                    </>
                                )}
                            </button>
                        </div>
                    </motion.div>
                </div>
            )}
        </AnimatePresence>
    );

    return createPortal(modalContent, document.body);
}
