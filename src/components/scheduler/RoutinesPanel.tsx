import { useState, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
    ListOrdered, Play, Pencil, Trash2, Plus, ChevronUp, ChevronDown, X, Loader2, CheckCircle2, XCircle, Ban,
    Megaphone, Timer, Hourglass, Terminal, Save, Power, PowerOff, RotateCw, Archive, Download,
    SlidersHorizontal, Skull, Clock, CalendarDays, Layers, Wrench, Flame,
} from 'lucide-react';
import { useTauriEvent } from '../../hooks/useTauriEvent';
import { NumberInput } from '../ui/NumberInput';
import { getAllCategories } from '../../data/configMappings';
import { cn } from '../../utils/helpers';
import { getEngineTheme } from '../../utils/gameTheme';
import {
    Routine, RoutineStep, RoutineStepType, RunningRoutine, RoutineProgressEvent, RoutineSchedule,
    getRoutines, saveRoutine, deleteRoutine, setRoutineEnabled, runRoutineNow, cancelRoutine, getRunningRoutines,
    scheduleToCron, cronToSchedule, shiftWeeklyBack, parseMinuteList,
} from '../../utils/routines';

const STEP_TYPES: { type: RoutineStepType; icon: typeof Play; label: string }[] = [
    { type: 'countdown', icon: Timer, label: 'Countdown warnings' },
    { type: 'broadcast', icon: Megaphone, label: 'Broadcast message' },
    { type: 'wait', icon: Hourglass, label: 'Wait' },
    { type: 'saveWorld', icon: Save, label: 'Save world' },
    { type: 'stop', icon: PowerOff, label: 'Stop server' },
    { type: 'setConfig', icon: SlidersHorizontal, label: 'Change config value' },
    { type: 'start', icon: Power, label: 'Start server' },
    { type: 'restart', icon: RotateCw, label: 'Restart server' },
    { type: 'backup', icon: Archive, label: 'Backup' },
    { type: 'updateServer', icon: Download, label: 'Update server (SteamCMD)' },
    { type: 'rcon', icon: Terminal, label: 'RCON command' },
    { type: 'destroyWildDinos', icon: Skull, label: 'Wipe wild dinos' },
    { type: 'wipeWorld', icon: Flame, label: 'Seasonal world wipe' },
];

const DAY_DEFAULTS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function newStep(type: RoutineStepType, t: (k: string, d: string) => string): RoutineStep {
    switch (type) {
        case 'countdown': return { type, minutes: [15, 10, 5, 1], message: t('routines.defaults.countdownMessage', 'Server shutting down in {minutes} minute(s)') };
        case 'broadcast': return { type, message: '' };
        case 'wait': return { type, minutes: 1 };
        case 'rcon': return { type, command: '' };
        case 'setConfig': return { type, file: 'GameUserSettings', section: 'ServerSettings', key: '', value: '' };
        case 'wipeWorld': return { type, archiveFirst: true, wipeCluster: false };
        default: return { type } as RoutineStep;
    }
}

function emptyRoutine(serverId: number, serverType: 'ASA' | 'ASE'): Routine {
    return { id: 0, serverId, serverType, name: '', enabled: true, cronExpression: '0 18 * * *', runOnce: false, steps: [] };
}

function nextCronDateApprox(cronExpr: string): Date | null {
    const parts = cronExpr.trim().split(/\s+/);
    if (parts.length !== 5) return null;
    const min = Number(parts[0]);
    const hr = Number(parts[1]);
    if (!Number.isInteger(min) || !Number.isInteger(hr)) return null;
    const now = new Date();
    if (/^\d+$/.test(parts[2]) && /^\d+$/.test(parts[3])) {
        const dt = new Date(now.getFullYear(), Number(parts[3]) - 1, Number(parts[2]), hr, min, 0, 0);
        if (dt <= now) dt.setFullYear(dt.getFullYear() + 1);
        return dt;
    }
    const candidate = new Date(now);
    candidate.setHours(hr, min, 0, 0);
    if (candidate <= now) candidate.setDate(candidate.getDate() + 1);
    const dows = parts[4] === '*'
        ? null
        : parts[4].split(',').map(Number).filter((n) => !Number.isNaN(n));
    for (let i = 0; i < 8; i++) {
        if (!dows || dows.includes(candidate.getDay())) return candidate;
        candidate.setDate(candidate.getDate() + 1);
    }
    return candidate;
}

export function RoutinesPanel({ serverId, serverType = 'ASA' }: { serverId: number | null; serverType?: 'ASA' | 'ASE' }) {
    const { t } = useTranslation();
    const theme = getEngineTheme(serverType);
    const [routines, setRoutines] = useState<Routine[]>([]);
    const [running, setRunning] = useState<RunningRoutine[]>([]);
    const [loading, setLoading] = useState(false);
    const [editing, setEditing] = useState<Routine | null>(null);
    const [showTemplates, setShowTemplates] = useState(false);
    const [nowMs, setNowMs] = useState(() => Date.now());

    const reload = useCallback(async () => {
        if (!serverId) return;
        setLoading(true);
        try {
            const [list, run] = await Promise.all([getRoutines(serverId, serverType), getRunningRoutines()]);
            setRoutines(list);
            setRunning(run);
        } catch (e) {
            toast.error(String(e));
        } finally {
            setLoading(false);
        }
    }, [serverId, serverType]);

    useEffect(() => { reload(); }, [reload]);

    useEffect(() => {
        const timer = setInterval(() => setNowMs(Date.now()), 30000);
        return () => clearInterval(timer);
    }, []);

    useTauriEvent<RoutineProgressEvent>('routine-progress', useCallback((ev) => {
        if (ev.serverType && ev.serverType.toUpperCase() !== serverType) return;
        if (ev.status === 'running') {
            setRunning(prev => [
                ...prev.filter(r => !(r.serverId === ev.serverId && (r.serverType ?? 'ASA').toUpperCase() === serverType)),
                { ...ev, serverType, startedAt: prev.find(r => r.serverId === ev.serverId && (r.serverType ?? 'ASA').toUpperCase() === serverType)?.startedAt ?? new Date().toISOString() },
            ]);
            return;
        }
        setRunning(prev => prev.filter(r => !(r.serverId === ev.serverId && (r.serverType ?? 'ASA').toUpperCase() === serverType)));
        if (ev.status === 'success') toast.success(t('routines.toast.finished', { name: ev.name, defaultValue: 'Routine "{{name}}" finished' }));
        if (ev.status === 'failed') toast.error(t('routines.toast.failed', { name: ev.name, error: ev.message ?? '', defaultValue: 'Routine "{{name}}" failed: {{error}}' }), { duration: 8000 });
        if (ev.status === 'cancelled') toast(t('routines.toast.cancelled', { name: ev.name, defaultValue: 'Routine "{{name}}" cancelled' }));
        reload();
    }, [t, reload, serverType]));

    const runningHere = running.find(r => r.serverId === serverId && (r.serverType ?? 'ASA').toUpperCase() === serverType);

    const nextWipeBanner = useMemo(() => {
        const enabledWipes = routines.filter((r) => r.enabled && r.steps.some((s) => s.type === 'wipeWorld'));
        let best: { routine: Routine; at: Date } | null = null;
        for (const r of enabledWipes) {
            const dt = nextCronDateApprox(r.cronExpression);
            if (dt && (!best || dt < best.at)) best = { routine: r, at: dt };
        }
        if (!best) return null;
        const diffMs = Math.max(0, best.at.getTime() - nowMs);
        const daysLeft = Math.floor(diffMs / 86400000);
        const hoursLeft = Math.floor((diffMs % 86400000) / 3600000);
        const minsLeft = Math.floor((diffMs % 3600000) / 60000);
        return {
            name: best.routine.name,
            at: best.at,
            countdown: `${daysLeft}d ${hoursLeft}h ${minsLeft}m`,
        };
    }, [routines, nowMs]);

    const handleSave = async (routine: Routine) => {
        try {
            await saveRoutine(routine);
            toast.success(t('routines.toast.saved', 'Routine saved'));
            setEditing(null);
            reload();
        } catch (e) {
            toast.error(String(e));
        }
    };

    const handleCreateMany = async (list: Routine[]) => {
        try {
            for (const r of list) await saveRoutine(r);
            toast.success(t('routines.toast.created', { count: list.length, defaultValue: '{{count}} routine(s) created' }));
            setShowTemplates(false);
            reload();
        } catch (e) {
            toast.error(String(e));
        }
    };

    if (!serverId) return null;

    return (
        <section className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1">
                    <h2 className="text-base font-medium text-[var(--text-primary)] flex items-center gap-2">
                        <ListOrdered className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                        <span>{t('routines.title', 'Routines and events')}</span>
                    </h2>
                    <p className="text-xs text-[var(--text-secondary)]">
                        {t('routines.subtitle', 'Chain scheduled steps for opening hours, maintenance, and timed config changes')}
                    </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                    <button
                        type="button"
                        onClick={() => setShowTemplates(true)}
                        className={cn(
                            'h-9 px-3 rounded-lg text-xs font-medium bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] text-[var(--text-primary)] flex items-center gap-2 cursor-pointer transition-colors duration-150',
                            theme.focusRing
                        )}
                    >
                        <Layers className="w-4 h-4 text-[var(--text-secondary)]" strokeWidth={1.5} />
                        <span>{t('routines.fromTemplate', 'From template')}</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setEditing(emptyRoutine(serverId, serverType))}
                        className={cn(
                            'h-9 px-3 rounded-lg text-xs font-medium flex items-center gap-2 cursor-pointer transition-colors duration-150',
                            theme.primaryButton,
                            theme.focusRing
                        )}
                    >
                        <Plus className="w-4 h-4" strokeWidth={1.5} />
                        <span>{t('routines.new', 'New routine')}</span>
                    </button>
                </div>
            </div>

            {nextWipeBanner && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 rounded-lg border border-rose-500/25 bg-rose-500/8 text-xs">
                    <div className="flex items-center gap-2 text-[var(--text-primary)] font-medium">
                        <Flame className="w-4 h-4 text-rose-500 shrink-0" strokeWidth={1.5} />
                        <span>Seasonal wipe: {nextWipeBanner.name}</span>
                    </div>
                    <div className="font-mono tabular-nums text-rose-600 dark:text-rose-400">
                        In {nextWipeBanner.countdown} ({nextWipeBanner.at.toLocaleString()})
                    </div>
                </div>
            )}

            {runningHere && (
                <div className={cn('flex items-center gap-3 p-4 rounded-lg border', theme.accentBorder, theme.accentSoftBg)}>
                    <Loader2 className={cn('w-4 h-4 animate-spin shrink-0', theme.accentText)} strokeWidth={1.5} />
                    <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium text-[var(--text-primary)] truncate">{runningHere.name}</div>
                        <div className="text-xs text-[var(--text-secondary)] font-mono tabular-nums mt-0.5">
                            {t('routines.runningStep', { current: runningHere.stepIndex + 1, total: runningHere.stepCount, step: runningHere.stepLabel, defaultValue: 'Step {{current}}/{{total}}: {{step}}' })}
                        </div>
                        <div className="mt-2 h-1 rounded-full bg-[var(--bg-deep)] overflow-hidden">
                            <div
                                className={cn('h-full w-full origin-left transition-transform duration-300 ease-[var(--ease-unslop)]', theme.progressBar)}
                                style={{ transform: `scaleX(${Math.min(1, Math.max(0, (runningHere.stepIndex + 1) / Math.max(1, runningHere.stepCount)))})` }}
                            />
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => cancelRoutine(runningHere.serverId, serverType)}
                        className="h-8 px-3 rounded-lg text-xs font-medium bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-[#e5484d] border border-rose-500/25 flex items-center gap-1.5 cursor-pointer transition-colors duration-150"
                    >
                        <Ban className="w-4 h-4" strokeWidth={1.5} />
                        <span>{t('routines.cancel', 'Cancel')}</span>
                    </button>
                </div>
            )}

            {loading && routines.length === 0 ? (
                <div className="flex justify-center py-8">
                    <Loader2 className="w-4 h-4 animate-spin text-[var(--text-muted)]" strokeWidth={1.5} />
                </div>
            ) : routines.length === 0 ? (
                <div className="text-center py-8 px-4 rounded-lg border border-dashed border-[var(--border)] text-sm text-[var(--text-muted)]">
                    {t('routines.empty', 'No routines configured yet. Start from a template or create one')}
                </div>
            ) : (
                <div className="space-y-2">
                    {routines.map(r => (
                        <RoutineRow
                            key={r.id}
                            routine={r}
                            isRunning={runningHere?.routineId === r.id}
                            anyRunning={!!runningHere}
                            onToggle={async (enabled) => { await setRoutineEnabled(r.id, enabled); reload(); }}
                            onRun={async () => {
                                try {
                                    await runRoutineNow(r.id);
                                    toast.success(t('routines.toast.started', { name: r.name, defaultValue: 'Routine "{{name}}" started' }));
                                    reload();
                                } catch (e) {
                                    toast.error(String(e));
                                }
                            }}
                            onEdit={() => setEditing(r)}
                            onDelete={async () => { await deleteRoutine(r.id); reload(); }}
                        />
                    ))}
                </div>
            )}

            {editing && <RoutineEditor initial={editing} onCancel={() => setEditing(null)} onSave={handleSave} />}
            {showTemplates && <TemplateWizard serverId={serverId} serverType={serverType} onCancel={() => setShowTemplates(false)} onCreate={handleCreateMany} />}
        </section>
    );
}

function useScheduleText() {
    const { t } = useTranslation();
    const dayName = (d: number) => t(`routines.days.${d}`, DAY_DEFAULTS[d]);
    return (r: Routine) => {
        const s = cronToSchedule(r.cronExpression, r.runOnce);
        switch (s.kind) {
            case 'manual': return t('routines.schedule.manualOnly', 'Manual only');
            case 'cron': return `cron: ${s.expression}`;
            case 'date': {
                const [y, m, d] = s.date.split('-');
                return t('routines.schedule.onDate', { date: `${d}/${m}/${y}`, time: s.time, defaultValue: 'On {{date}} at {{time}} (once)' });
            }
            case 'weekly':
                return s.days.length === 7
                    ? t('routines.schedule.everyDay', { time: s.time, defaultValue: 'Every day at {{time}}' })
                    : t('routines.schedule.onDays', { days: s.days.map(dayName).join(', '), time: s.time, defaultValue: '{{days}} at {{time}}' });
        }
    };
}

function RoutineRow({ routine, isRunning, anyRunning, onToggle, onRun, onEdit, onDelete }: {
    routine: Routine; isRunning: boolean; anyRunning: boolean;
    onToggle: (enabled: boolean) => void; onRun: () => void; onEdit: () => void; onDelete: () => void;
}) {
    const { t } = useTranslation();
    const scheduleText = useScheduleText();
    const [confirmDelete, setConfirmDelete] = useState(false);
    const status = routine.lastStatus;
    const theme = getEngineTheme(routine.serverType ?? 'ASA');

    return (
        <div className={cn(
            'flex flex-col md:flex-row md:items-center gap-4 p-4 rounded-lg border bg-[var(--bg-deep)] transition-colors duration-150',
            isRunning ? theme.accentBorder : 'border-[var(--border)] hover:border-[var(--border-hover)]'
        )}>
            <label className="relative inline-flex items-center cursor-pointer shrink-0" title={t('routines.enabled', 'Enabled')}>
                <input
                    type="checkbox"
                    checked={routine.enabled}
                    onChange={e => onToggle(e.target.checked)}
                    aria-label={routine.name}
                    className="sr-only peer"
                />
                <div className={cn(
                    'w-10 h-5 bg-[var(--surface-active)] border border-[var(--border-hover)] rounded-full transition-colors duration-150 after:content-[\'\'] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform after:duration-150 peer-checked:after:translate-x-5 peer-focus-visible:ring-2 peer-focus-visible:ring-sky-500/40',
                    (routine.serverType ?? 'ASA') === 'ASE'
                        ? 'peer-checked:bg-amber-500 peer-checked:border-amber-500'
                        : 'peer-checked:bg-sky-500 peer-checked:border-sky-500'
                )} />
            </label>

            <div className="flex-1 min-w-0 space-y-2">
                <div className="flex items-center gap-2 min-w-0">
                    <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', routine.enabled ? theme.dot : 'bg-[var(--text-muted)]')} />
                    <span className={cn('text-sm font-medium truncate', routine.enabled ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]')}>
                        {routine.name}
                    </span>
                    {!routine.enabled && (
                        <span className="text-xs font-mono text-[var(--text-muted)] shrink-0">Off</span>
                    )}
                </div>

                <div className="text-xs text-[var(--text-muted)] flex items-center gap-2 flex-wrap font-mono tabular-nums">
                    <span className="inline-flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                        <span>{scheduleText(routine)}</span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{t('routines.stepCount', { count: routine.steps.length, defaultValue: '{{count}} steps' })}</span>
                    {routine.lastRun && status && status !== 'running' && (
                        <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1.5" title={routine.lastError ?? undefined}>
                                {status === 'success' && <CheckCircle2 className="w-3.5 h-3.5 text-[#4cc38a] shrink-0" strokeWidth={1.5} />}
                                {status === 'failed' && <XCircle className="w-3.5 h-3.5 text-[#e5484d] shrink-0" strokeWidth={1.5} />}
                                {status === 'cancelled' && <Ban className="w-3.5 h-3.5 text-amber-500 shrink-0" strokeWidth={1.5} />}
                                <span>{t('routines.lastRun', { date: new Date(routine.lastRun).toLocaleString(), defaultValue: 'Last run {{date}}' })}</span>
                            </span>
                        </>
                    )}
                </div>

                <div className="flex flex-wrap gap-1">
                    {routine.steps.map((s, i) => {
                        const meta = STEP_TYPES.find(m => m.type === s.type);
                        const Icon = meta?.icon ?? ListOrdered;
                        return (
                            <span
                                key={i}
                                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[6px] text-xs font-mono bg-[var(--surface)] border border-[var(--border)] text-[var(--text-secondary)]"
                            >
                                <Icon className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                <span>{s.type === 'setConfig' ? `${s.key}=${s.value}` : t(`routines.steps.${s.type}`, meta?.label ?? s.type)}</span>
                            </span>
                        );
                    })}
                </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
                <button
                    type="button"
                    disabled={anyRunning}
                    onClick={onRun}
                    className={cn(
                        'h-8 px-3 rounded-lg text-xs font-medium bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] disabled:opacity-40 disabled:cursor-not-allowed text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer transition-colors duration-150',
                        theme.focusRing
                    )}
                    title={t('routines.runNow', 'Run now')}
                >
                    <Play className="w-3.5 h-3.5 text-[var(--text-secondary)]" strokeWidth={1.5} />
                    <span>{t('routines.runNow', 'Run now')}</span>
                </button>
                <button
                    type="button"
                    onClick={onEdit}
                    aria-label={t('routines.edit', 'Edit')}
                    className="h-8 w-8 flex items-center justify-center rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer transition-colors duration-150"
                    title={t('routines.edit', 'Edit')}
                >
                    <Pencil className="w-4 h-4" strokeWidth={1.5} />
                </button>
                {confirmDelete ? (
                    <button
                        type="button"
                        onClick={onDelete}
                        onBlur={() => setConfirmDelete(false)}
                        autoFocus
                        className="h-8 px-3 rounded-lg text-xs font-medium bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-600 dark:text-[#e5484d] cursor-pointer transition-colors duration-150"
                    >
                        {t('routines.confirmDelete', 'Delete?')}
                    </button>
                ) : (
                    <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        aria-label={t('routines.delete', 'Delete')}
                        className="h-8 w-8 flex items-center justify-center rounded-lg hover:bg-rose-500/10 text-[var(--text-muted)] hover:text-[#e5484d] cursor-pointer transition-colors duration-150"
                        title={t('routines.delete', 'Delete')}
                    >
                        <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                )}
            </div>
        </div>
    );
}

const inputCls = 'w-full h-9 px-3 text-sm rounded-lg bg-[var(--input-background)] border border-[var(--input-border)] text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--border-hover)] transition-colors duration-150';

function Modal({ title, children, onClose, footer }: { title: string; children: React.ReactNode; onClose: () => void; footer: React.ReactNode }) {
    const { t } = useTranslation();

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);

    if (typeof document === 'undefined') return null;

    return createPortal(
        <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 p-4 sm:p-6"
            onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
        >
            <div className="w-full max-w-3xl max-h-[calc(100vh-3rem)] flex flex-col rounded-2xl border border-[var(--border-hover)] bg-[var(--surface)] overflow-hidden">
                <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--border)] bg-[var(--bg-deep)] shrink-0">
                    <h3 className="text-base font-medium text-[var(--text-primary)]">{title}</h3>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label={t('common.close', 'Close')}
                        className="h-8 w-8 flex items-center justify-center rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer transition-colors duration-150"
                    >
                        <X className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                </div>
                <div className="flex-1 overflow-y-auto p-6 space-y-5 theme-scrollbar">{children}</div>
                <div className="flex justify-end gap-2 px-6 py-4 border-t border-[var(--border)] bg-[var(--bg-deep)] shrink-0">{footer}</div>
            </div>
        </div>,
        document.body
    );
}

function DayPicker({ days, onChange, serverType = 'ASA' }: { days: number[]; onChange: (days: number[]) => void; serverType?: 'ASA' | 'ASE' }) {
    const { t } = useTranslation();
    const theme = getEngineTheme(serverType);
    return (
        <div className="flex flex-wrap gap-1.5">
            {[1, 2, 3, 4, 5, 6, 0].map(d => {
                const active = days.includes(d);
                return (
                    <button
                        key={d}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onChange(active ? days.filter(x => x !== d) : [...days, d])}
                        className={cn(
                            'min-w-11 px-2 h-8 rounded-lg text-xs font-medium border cursor-pointer transition-colors duration-150',
                            active
                                ? theme.primaryButton
                                : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]',
                            theme.focusRing
                        )}
                    >
                        {t(`routines.days.${d}`, DAY_DEFAULTS[d])}
                    </button>
                );
            })}
        </div>
    );
}

function ScheduleEditor({ schedule, onChange, serverType = 'ASA' }: { schedule: RoutineSchedule; onChange: (s: RoutineSchedule) => void; serverType?: 'ASA' | 'ASE' }) {
    const { t } = useTranslation();
    const theme = getEngineTheme(serverType);
    const kinds: { kind: RoutineSchedule['kind']; label: string }[] = [
        { kind: 'weekly', label: t('routines.schedule.weekly', 'Days of week') },
        { kind: 'date', label: t('routines.schedule.date', 'Specific date') },
        { kind: 'manual', label: t('routines.schedule.manual', 'Manual') },
        { kind: 'cron', label: t('routines.schedule.cron', 'Cron') },
    ];
    const switchKind = (kind: RoutineSchedule['kind']) => {
        const time = 'time' in schedule ? schedule.time : '18:00';
        if (kind === 'weekly') onChange({ kind, days: [0, 1, 2, 3, 4, 5, 6], time });
        if (kind === 'date') onChange({ kind, date: new Date().toISOString().slice(0, 10), time });
        if (kind === 'manual') onChange({ kind });
        if (kind === 'cron') onChange({ kind, expression: scheduleToCron(schedule).cronExpression.replace('@manual', '0 18 * * *') });
    };
    return (
        <div className="space-y-3">
            <div className="inline-flex flex-wrap gap-1 p-1 rounded-[10px] bg-[var(--bg-deep)] border border-[var(--border)]">
                {kinds.map(k => {
                    const active = schedule.kind === k.kind;
                    return (
                        <button
                            key={k.kind}
                            type="button"
                            onClick={() => switchKind(k.kind)}
                            className={cn(
                                'h-8 px-3 rounded-[6px] text-xs font-medium border cursor-pointer transition-colors duration-150',
                                active
                                    ? theme.activeRow
                                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]',
                                theme.focusRing
                            )}
                        >
                            {k.label}
                        </button>
                    );
                })}
            </div>
            {schedule.kind === 'weekly' && (
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <DayPicker days={schedule.days} onChange={days => onChange({ ...schedule, days })} serverType={serverType} />
                    <input type="time" value={schedule.time} onChange={e => onChange({ ...schedule, time: e.target.value })} className={cn(inputCls, 'sm:w-32 font-mono tabular-nums')} />
                </div>
            )}
            {schedule.kind === 'date' && (
                <div className="flex flex-wrap gap-3">
                    <input type="date" value={schedule.date} onChange={e => onChange({ ...schedule, date: e.target.value })} className={cn(inputCls, 'w-44 font-mono tabular-nums')} />
                    <input type="time" value={schedule.time} onChange={e => onChange({ ...schedule, time: e.target.value })} className={cn(inputCls, 'w-32 font-mono tabular-nums')} />
                </div>
            )}
            {schedule.kind === 'cron' && (
                <div className="space-y-1.5">
                    <input value={schedule.expression} onChange={e => onChange({ ...schedule, expression: e.target.value })} className={cn(inputCls, 'font-mono')} placeholder="0 18 * * 1-5" />
                    <p className="text-xs text-[var(--text-muted)]">{t('routines.schedule.cronHelp', 'Minute hour day month weekday (0 = Sunday), e.g. "30 3 * * 1,4"')}</p>
                </div>
            )}
            {schedule.kind === 'manual' && (
                <p className="text-xs text-[var(--text-muted)]">{t('routines.schedule.manualHelp', 'Runs only when you click Run now')}</p>
            )}
        </div>
    );
}

function useConfigKeys() {
    return useMemo(() => {
        const keys: { key: string; section: string; file: 'GameUserSettings' | 'Game'; label: string }[] = [];
        for (const cat of getAllCategories()) {
            for (const group of cat.groups) {
                for (const f of group.fields) {
                    if (['boolean', 'slider', 'number', 'text', 'dropdown'].includes(f.type) && !keys.some(k => k.key === f.key)) {
                        keys.push({ key: f.key, section: f.section, file: group.source === 'Game' ? 'Game' : 'GameUserSettings', label: f.label });
                    }
                }
            }
        }
        return keys;
    }, []);
}

function StepFields({ step, onChange }: { step: RoutineStep; onChange: (s: RoutineStep) => void }) {
    const { t } = useTranslation();
    const configKeys = useConfigKeys();
    switch (step.type) {
        case 'broadcast':
            return <input value={step.message} onChange={e => onChange({ ...step, message: e.target.value })} className={inputCls} placeholder={t('routines.fields.message', 'Message shown to players')} />;
        case 'countdown':
            return (
                <div className="space-y-2">
                    <input
                        defaultValue={step.minutes.join(', ')}
                        onBlur={e => onChange({ ...step, minutes: parseMinuteList(e.target.value) })}
                        className={cn(inputCls, 'font-mono tabular-nums')}
                        placeholder="15, 10, 5, 1"
                    />
                    <input value={step.message} onChange={e => onChange({ ...step, message: e.target.value })} className={inputCls} placeholder={t('routines.fields.countdownMessage', 'Message ({minutes} is replaced by minutes remaining)')} />
                    <p className="text-xs text-[var(--text-muted)]">{t('routines.fields.countdownHelp', 'Warns at each minute mark and continues when time is up')}</p>
                </div>
            );
        case 'wait':
            return (
                <div className="flex items-center gap-2">
                    <NumberInput integer min={1} value={step.minutes} onValueChange={n => onChange({ ...step, minutes: n })} className={cn(inputCls, 'w-24 text-center font-mono tabular-nums')} />
                    <span className="text-xs text-[var(--text-muted)]">{t('routines.fields.minutes', 'minutes')}</span>
                </div>
            );
        case 'rcon':
            return <input value={step.command} onChange={e => onChange({ ...step, command: e.target.value })} className={cn(inputCls, 'font-mono')} placeholder="SetTimeOfDay 12:00" />;
        case 'setConfig':
            return (
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-2">
                    <input
                        list="routine-config-keys"
                        value={step.key}
                        onChange={e => {
                            const known = configKeys.find(k => k.key.toLowerCase() === e.target.value.toLowerCase());
                            onChange(known ? { ...step, key: known.key, section: known.section, file: known.file } : { ...step, key: e.target.value });
                        }}
                        className={cn(inputCls, 'font-mono')}
                        placeholder={t('routines.fields.key', 'INI key')}
                    />
                    <datalist id="routine-config-keys">
                        {configKeys.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
                    </datalist>
                    <input value={step.value} onChange={e => onChange({ ...step, value: e.target.value })} className={cn(inputCls, 'sm:w-32 font-mono tabular-nums')} placeholder={t('routines.fields.value', 'Value')} />
                    <select value={step.file} onChange={e => onChange({ ...step, file: e.target.value as 'GameUserSettings' | 'Game' })} className={cn(inputCls, 'sm:w-44')}>
                        <option value="GameUserSettings">GameUserSettings.ini</option>
                        <option value="Game">Game.ini</option>
                    </select>
                    <input value={step.section} onChange={e => onChange({ ...step, section: e.target.value })} className={cn(inputCls, 'sm:col-span-3 font-mono text-xs')} placeholder={t('routines.fields.section', 'Section')} />
                </div>
            );
        case 'wipeWorld':
            return (
                <div className="space-y-2 text-xs text-[var(--text-secondary)]">
                    <label className="flex items-center gap-2 cursor-pointer">
                        <input
                            type="checkbox"
                            checked={step.archiveFirst}
                            onChange={e => onChange({ ...step, archiveFirst: e.target.checked })}
                            className="accent-rose-500"
                        />
                        <span>{t('routines.fields.archiveBeforeWipe', 'Archive SavedArks into a zip before deleting save files')}</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                        <input
                            type="checkbox"
                            checked={Boolean(step.wipeCluster)}
                            onChange={e => onChange({ ...step, wipeCluster: e.target.checked })}
                            className="accent-rose-500"
                        />
                        <span>{t('routines.fields.wipeCluster', 'Also wipe linked Cluster transfer data')}</span>
                    </label>
                </div>
            );
        default:
            return null;
    }
}

function StepsEditor({ steps, onChange, serverType = 'ASA' }: { steps: RoutineStep[]; onChange: (steps: RoutineStep[]) => void; serverType?: 'ASA' | 'ASE' }) {
    const { t } = useTranslation();
    const theme = getEngineTheme(serverType);
    const move = (i: number, d: number) => {
        const next = [...steps];
        [next[i], next[i + d]] = [next[i + d], next[i]];
        onChange(next);
    };
    const hasConfigWhileRunning = steps.some((s, i) => s.type === 'setConfig' && !steps.slice(0, i).some(p => p.type === 'stop' || p.type === 'updateServer'));
    return (
        <div className="space-y-2">
            {steps.map((step, i) => {
                const meta = STEP_TYPES.find(m => m.type === step.type)!;
                const Icon = meta.icon;
                return (
                    <div key={i} className="flex gap-3 p-3 rounded-lg border border-[var(--border)] bg-[var(--bg-deep)]">
                        <div className="flex flex-col items-center gap-1 pt-0.5 shrink-0">
                            <span className={cn('w-6 h-6 flex items-center justify-center rounded-[6px] text-xs font-mono tabular-nums border', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                                {i + 1}
                            </span>
                            <button type="button" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up" className="text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-20 cursor-pointer transition-colors duration-150">
                                <ChevronUp className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                            <button type="button" disabled={i === steps.length - 1} onClick={() => move(i, 1)} aria-label="Move down" className="text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-20 cursor-pointer transition-colors duration-150">
                                <ChevronDown className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                        </div>
                        <div className="flex-1 min-w-0 space-y-2">
                            <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                                <Icon className="w-4 h-4 text-[var(--text-secondary)] shrink-0" strokeWidth={1.5} />
                                <span>{t(`routines.steps.${step.type}`, meta.label)}</span>
                            </div>
                            <StepFields step={step} onChange={s => onChange(steps.map((x, j) => (j === i ? s : x)))} />
                        </div>
                        <button
                            type="button"
                            onClick={() => onChange(steps.filter((_, j) => j !== i))}
                            aria-label={t('common.delete', 'Delete')}
                            className="self-start h-8 w-8 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[#e5484d] hover:bg-rose-500/10 cursor-pointer transition-colors duration-150"
                        >
                            <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                        </button>
                    </div>
                );
            })}
            {hasConfigWhileRunning && (
                <p className="text-xs text-amber-600 dark:text-amber-400 px-1">
                    {t('routines.warnConfigRunning', 'Config changes apply after a restart. Place Stop server before and Start server after Change config value')}
                </p>
            )}
            <div className="flex flex-wrap gap-1.5 pt-2">
                {STEP_TYPES.map(m => {
                    const Icon = m.icon;
                    return (
                        <button
                            key={m.type}
                            type="button"
                            onClick={() => onChange([...steps, newStep(m.type, t)])}
                            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors duration-150"
                        >
                            <Icon className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                            <span>{t(`routines.steps.${m.type}`, m.label)}</span>
                        </button>
                    );
                })}
            </div>
        </div>
    );
}

function RoutineEditor({ initial, onCancel, onSave }: { initial: Routine; onCancel: () => void; onSave: (r: Routine) => void }) {
    const { t } = useTranslation();
    const routineServerType = (initial.serverType ?? 'ASA') as 'ASA' | 'ASE';
    const theme = getEngineTheme(routineServerType);
    const [name, setName] = useState(initial.name);
    const [schedule, setSchedule] = useState<RoutineSchedule>(() => cronToSchedule(initial.cronExpression, initial.runOnce));
    const [steps, setSteps] = useState<RoutineStep[]>(initial.steps);

    const submit = () => {
        if (!name.trim()) return toast.error(t('routines.validation.name', 'Give the routine a name'));
        if (steps.length === 0) return toast.error(t('routines.validation.steps', 'Add at least one step'));
        if (schedule.kind === 'weekly' && schedule.days.length === 0) return toast.error(t('routines.validation.days', 'Pick at least one day'));
        if (steps.some(s => s.type === 'setConfig' && (!s.key.trim() || !s.section.trim()))) return toast.error(t('routines.validation.configKey', 'Fill in the key and section of every config change'));
        onSave({ ...initial, name: name.trim(), steps, ...scheduleToCron(schedule) });
    };

    return (
        <Modal
            title={initial.id ? t('routines.editTitle', 'Edit routine') : t('routines.newTitle', 'New routine')}
            onClose={onCancel}
            footer={(
                <>
                    <button
                        type="button"
                        onClick={onCancel}
                        className="h-9 px-4 rounded-lg text-xs font-medium bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors duration-150"
                    >
                        {t('common.cancel', 'Cancel')}
                    </button>
                    <button
                        type="button"
                        onClick={submit}
                        className={cn('h-9 px-4 rounded-lg text-xs font-medium cursor-pointer transition-colors duration-150', theme.primaryButton, theme.focusRing)}
                    >
                        {t('common.save', 'Save')}
                    </button>
                </>
            )}
        >
            <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t('routines.fields.name', 'Name')}</label>
                <input value={name} onChange={e => setName(e.target.value)} className={inputCls} placeholder={t('routines.fields.namePlaceholder', 'Weekend 3x XP event')} />
            </div>
            <div>
                <label className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-1.5 mb-2">
                    <CalendarDays className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                    <span>{t('routines.fields.when', 'When')}</span>
                </label>
                <ScheduleEditor schedule={schedule} onChange={setSchedule} serverType={routineServerType} />
            </div>
            <div>
                <label className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-1.5 mb-2">
                    <ListOrdered className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                    <span>{t('routines.fields.steps', 'Steps (run in order)')}</span>
                </label>
                <StepsEditor steps={steps} onChange={setSteps} serverType={routineServerType} />
            </div>
        </Modal>
    );
}

type TemplateKind = 'hours' | 'maintenance' | 'event' | 'wipe';

interface ConfigChange { key: string; section: string; file: 'GameUserSettings' | 'Game'; eventValue: string; normalValue: string }

function TemplateWizard({ serverId, serverType = 'ASA', onCancel, onCreate }: { serverId: number; serverType?: 'ASA' | 'ASE'; onCancel: () => void; onCreate: (r: Routine[]) => void }) {
    const { t } = useTranslation();
    const configKeys = useConfigKeys();
    const [kind, setKind] = useState<TemplateKind>('hours');
    const [days, setDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
    const [openTime, setOpenTime] = useState('18:00');
    const [closeTime, setCloseTime] = useState('23:00');
    const [warnings, setWarnings] = useState('15, 10, 5, 1');
    const [withBackup, setWithBackup] = useState(true);
    const [withUpdate, setWithUpdate] = useState(true);
    const [wipeDate, setWipeDate] = useState(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
    const [wipeClusterToo, setWipeClusterToo] = useState(false);
    const [eventName, setEventName] = useState('');
    const [eventMode, setEventMode] = useState<'weekly' | 'date'>('weekly');
    const [startDays, setStartDays] = useState<number[]>([5]);
    const [endDays, setEndDays] = useState<number[]>([1]);
    const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10));
    const [endDate, setEndDate] = useState(new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10));
    const [changes, setChanges] = useState<ConfigChange[]>([
        { key: 'XPMultiplier', section: 'ServerSettings', file: 'GameUserSettings', eventValue: '3', normalValue: '1' },
    ]);

    const warnList = parseMinuteList(warnings);
    const lead = warnList[0] ?? 0;
    const countdown = (message: string): RoutineStep[] => warnList.length ? [{ type: 'countdown', minutes: warnList, message }] : [];

    const weeklyAt = (d: number[], time: string, back: number) => {
        const s = shiftWeeklyBack(d, time, back);
        return scheduleToCron({ kind: 'weekly', days: s.days, time: s.time });
    };
    const dateAt = (date: string, time: string, back: number) => {
        const dt = new Date(`${date}T${time}:00`);
        dt.setMinutes(dt.getMinutes() - back);
        const pad = (n: number) => String(n).padStart(2, '0');
        return scheduleToCron({ kind: 'date', date: `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`, time: `${pad(dt.getHours())}:${pad(dt.getMinutes())}` });
    };
    const base = (name: string, cron: { cronExpression: string; runOnce: boolean }, steps: RoutineStep[]): Routine =>
        ({ id: 0, serverId, serverType, name, enabled: true, steps, ...cron });

    const build = (): Routine[] | string => {
        if (kind === 'hours') {
            if (!days.length) return t('routines.validation.days', 'Pick at least one day');
            return [
                base(t('routines.templates.openName', { time: openTime, defaultValue: 'Open server ({{time}})' }), weeklyAt(days, openTime, 0), [{ type: 'start' }]),
                base(t('routines.templates.closeName', { time: closeTime, defaultValue: 'Close server ({{time}})' }), weeklyAt(days, closeTime, lead), [
                    ...countdown(t('routines.templates.closeMessage', 'The server closes in {minutes} minute(s). Find a safe place')),
                    { type: 'saveWorld' }, { type: 'stop' },
                ]),
            ];
        }
        if (kind === 'maintenance') {
            if (!days.length) return t('routines.validation.days', 'Pick at least one day');
            return [base(t('routines.templates.maintenanceName', { time: closeTime, defaultValue: 'Maintenance ({{time}})' }), weeklyAt(days, closeTime, lead), [
                ...countdown(t('routines.templates.maintenanceMessage', 'Maintenance in {minutes} minute(s). The server will return shortly')),
                { type: 'saveWorld', skipIfOffline: true },
                ...(withBackup ? [{ type: 'backup' } as RoutineStep] : []),
                { type: 'stop' },
                ...(withUpdate ? [{ type: 'updateServer' } as RoutineStep] : []),
                { type: 'start' },
            ])];
        }
        if (kind === 'wipe') {
            if (!wipeDate) return t('routines.validation.date', 'Pick a wipe date');
            return [base(`Seasonal world wipe (${wipeDate})`, dateAt(wipeDate, closeTime, lead), [
                ...countdown('Seasonal wipe in {minutes} minute(s). Save or transfer anything needed'),
                { type: 'wipeWorld', archiveFirst: withBackup, wipeCluster: wipeClusterToo },
                { type: 'start' },
            ])];
        }
        const name = eventName.trim() || t('routines.templates.eventDefaultName', 'Event');
        const valid = changes.filter(c => c.key.trim());
        if (!valid.length) return t('routines.validation.eventChanges', 'Add at least one config change for the event');
        if (eventMode === 'weekly' && (!startDays.length || !endDays.length)) return t('routines.validation.days', 'Pick at least one day');
        const setAll = (field: 'eventValue' | 'normalValue'): RoutineStep[] =>
            valid.map(c => ({ type: 'setConfig', file: c.file, section: c.section, key: c.key, value: c[field] }));
        const startCron = eventMode === 'weekly' ? weeklyAt(startDays, openTime, lead) : dateAt(startDate, openTime, lead);
        const endCron = eventMode === 'weekly' ? weeklyAt(endDays, closeTime, lead) : dateAt(endDate, closeTime, lead);
        return [
            base(t('routines.templates.eventStartName', { name, defaultValue: '{{name}} — start' }), startCron, [
                ...countdown(t('routines.templates.eventStartMessage', { name, defaultValue: 'Restarting in {minutes} minute(s) to start {{name}}' })),
                { type: 'saveWorld' }, { type: 'stop' }, ...setAll('eventValue'), { type: 'start' },
            ]),
            base(t('routines.templates.eventEndName', { name, defaultValue: '{{name}} — end' }), endCron, [
                ...countdown(t('routines.templates.eventEndMessage', { name, defaultValue: '{{name}} ends in {minutes} minute(s). Restarting with normal rates' })),
                { type: 'saveWorld' }, { type: 'stop' }, ...setAll('normalValue'), { type: 'start' },
            ]),
        ];
    };

    const submit = () => {
        const result = build();
        if (typeof result === 'string') return toast.error(result);
        onCreate(result);
    };

    const theme = getEngineTheme(serverType);
    const checkAccent = serverType === 'ASE' ? 'accent-amber-500' : 'accent-sky-500';

    const kinds: { kind: TemplateKind; icon: typeof Play; title: string; desc: string }[] = [
        { kind: 'hours', icon: Clock, title: t('routines.templates.hours', 'Opening hours'), desc: t('routines.templates.hoursDesc', 'Server online only between two times') },
        { kind: 'maintenance', icon: Wrench, title: t('routines.templates.maintenance', 'Maintenance'), desc: t('routines.templates.maintenanceDesc', 'Warn, save, stop, backup, update, start') },
        { kind: 'event', icon: SlidersHorizontal, title: t('routines.templates.event', 'Event'), desc: t('routines.templates.eventDesc', 'Change config values for a period, then restore') },
        { kind: 'wipe', icon: Flame, title: t('routines.templates.wipe', 'Seasonal wipe'), desc: t('routines.templates.wipeDesc', 'Warn, archive save, reset map, reboot') },
    ];

    const timeInput = (value: string, set: (v: string) => void) => (
        <input type="time" value={value} onChange={e => set(e.target.value)} className={cn(inputCls, 'w-32 font-mono tabular-nums')} />
    );

    return (
        <Modal
            title={t('routines.templates.title', 'Create from template')}
            onClose={onCancel}
            footer={(
                <>
                    <button
                        type="button"
                        onClick={onCancel}
                        className="h-9 px-4 rounded-lg text-xs font-medium bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors duration-150"
                    >
                        {t('common.cancel', 'Cancel')}
                    </button>
                    <button
                        type="button"
                        onClick={submit}
                        className={cn('h-9 px-4 rounded-lg text-xs font-medium cursor-pointer transition-colors duration-150', theme.primaryButton, theme.focusRing)}
                    >
                        {t('routines.templates.create', 'Create routines')}
                    </button>
                </>
            )}
        >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {kinds.map(k => {
                    const Icon = k.icon;
                    const active = kind === k.kind;
                    return (
                        <button
                            key={k.kind}
                            type="button"
                            onClick={() => setKind(k.kind)}
                            className={cn(
                                'text-left p-4 rounded-xl border cursor-pointer transition-colors duration-150',
                                active ? cn(theme.accentBorder, theme.accentSoftBg) : 'border-[var(--border)] bg-[var(--bg-deep)] hover:border-[var(--border-hover)]',
                                theme.focusRing
                            )}
                        >
                            <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                                <Icon className={cn('w-4 h-4 shrink-0', active ? theme.accentText : 'text-[var(--text-muted)]')} strokeWidth={1.5} />
                                <span>{k.title}</span>
                            </div>
                            <p className="text-xs text-[var(--text-secondary)] mt-1.5 leading-snug">{k.desc}</p>
                        </button>
                    );
                })}
            </div>

            {kind === 'wipe' && (
                <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-3 text-sm text-[var(--text-secondary)]">
                        <span>Wipe date</span>
                        <input type="date" value={wipeDate} onChange={e => setWipeDate(e.target.value)} className={cn(inputCls, 'w-44 font-mono tabular-nums')} />
                        <span>at</span>
                        {timeInput(closeTime, setCloseTime)}
                    </div>
                    <div className="flex flex-wrap gap-4 text-xs text-[var(--text-secondary)]">
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input type="checkbox" checked={withBackup} onChange={e => setWithBackup(e.target.checked)} className="accent-rose-500" />
                            <span>Archive pre-wipe save</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input type="checkbox" checked={wipeClusterToo} onChange={e => setWipeClusterToo(e.target.checked)} className="accent-rose-500" />
                            <span>Also wipe cluster storage</span>
                        </label>
                    </div>
                </div>
            )}

            {(kind === 'hours' || kind === 'maintenance') && (
                <div className="space-y-3">
                    <DayPicker days={days} onChange={setDays} serverType={serverType} />
                    <div className="flex flex-wrap items-center gap-3 text-sm text-[var(--text-secondary)]">
                        {kind === 'hours' && <><span>{t('routines.templates.opensAt', 'Opens at')}</span>{timeInput(openTime, setOpenTime)}</>}
                        <span>{kind === 'hours' ? t('routines.templates.closesAt', 'Closes at') : t('routines.templates.stopsAt', 'Stops at')}</span>
                        {timeInput(closeTime, setCloseTime)}
                    </div>
                    {kind === 'maintenance' && (
                        <div className="flex flex-wrap gap-4 text-xs text-[var(--text-secondary)]">
                            <label className="flex items-center gap-2 cursor-pointer">
                                <input type="checkbox" checked={withBackup} onChange={e => setWithBackup(e.target.checked)} className={checkAccent} />
                                <span>{t('routines.steps.backup', 'Backup')}</span>
                            </label>
                            <label className="flex items-center gap-2 cursor-pointer">
                                <input type="checkbox" checked={withUpdate} onChange={e => setWithUpdate(e.target.checked)} className={checkAccent} />
                                <span>{t('routines.steps.updateServer', 'Update server (SteamCMD)')}</span>
                            </label>
                        </div>
                    )}
                </div>
            )}

            {kind === 'event' && (
                <div className="space-y-4">
                    <input value={eventName} onChange={e => setEventName(e.target.value)} className={inputCls} placeholder={t('routines.templates.eventNamePlaceholder', 'Event name (e.g. Weekend 3x)')} />
                    <div className="inline-flex gap-1 p-1 rounded-[10px] bg-[var(--bg-deep)] border border-[var(--border)]">
                        {(['weekly', 'date'] as const).map(m => (
                            <button
                                key={m}
                                type="button"
                                onClick={() => setEventMode(m)}
                                className={cn(
                                    'h-8 px-3 rounded-[6px] text-xs font-medium border cursor-pointer transition-colors duration-150',
                                    eventMode === m
                                        ? theme.activeRow
                                        : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]',
                                    theme.focusRing
                                )}
                            >
                                {m === 'weekly' ? t('routines.templates.everyWeek', 'Every week') : t('routines.templates.onceDates', 'Specific dates')}
                            </button>
                        ))}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-2">
                            <div className="text-xs font-medium text-[var(--text-secondary)]">{t('routines.templates.starts', 'Starts')}</div>
                            {eventMode === 'weekly' ? <DayPicker days={startDays} onChange={setStartDays} serverType={serverType} /> : <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className={cn(inputCls, 'w-44 font-mono tabular-nums')} />}
                            {timeInput(openTime, setOpenTime)}
                        </div>
                        <div className="space-y-2">
                            <div className="text-xs font-medium text-[var(--text-secondary)]">{t('routines.templates.ends', 'Ends')}</div>
                            {eventMode === 'weekly' ? <DayPicker days={endDays} onChange={setEndDays} serverType={serverType} /> : <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className={cn(inputCls, 'w-44 font-mono tabular-nums')} />}
                            {timeInput(closeTime, setCloseTime)}
                        </div>
                    </div>
                    <div className="space-y-2">
                        <div className="grid grid-cols-[1fr_6rem_6rem_2rem] gap-2 text-xs font-medium text-[var(--text-muted)]">
                            <span>{t('routines.fields.key', 'INI key')}</span>
                            <span>{t('routines.templates.duringEvent', 'During')}</span>
                            <span>{t('routines.templates.afterEvent', 'After')}</span>
                            <span />
                        </div>
                        {changes.map((c, i) => (
                            <div key={i} className="grid grid-cols-[1fr_6rem_6rem_2rem] gap-2 items-center">
                                <input
                                    list="routine-config-keys-tpl"
                                    value={c.key}
                                    onChange={e => {
                                        const known = configKeys.find(k => k.key.toLowerCase() === e.target.value.toLowerCase());
                                        setChanges(changes.map((x, j) => j !== i ? x : known ? { ...x, key: known.key, section: known.section, file: known.file } : { ...x, key: e.target.value }));
                                    }}
                                    className={cn(inputCls, 'font-mono')}
                                />
                                <input value={c.eventValue} onChange={e => setChanges(changes.map((x, j) => j === i ? { ...x, eventValue: e.target.value } : x))} className={cn(inputCls, 'font-mono tabular-nums')} />
                                <input value={c.normalValue} onChange={e => setChanges(changes.map((x, j) => j === i ? { ...x, normalValue: e.target.value } : x))} className={cn(inputCls, 'font-mono tabular-nums')} />
                                <button
                                    type="button"
                                    aria-label={t('common.delete', 'Delete')}
                                    onClick={() => setChanges(changes.filter((_, j) => j !== i))}
                                    className="h-8 w-8 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[#e5484d] hover:bg-rose-500/10 cursor-pointer transition-colors duration-150"
                                >
                                    <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                                </button>
                            </div>
                        ))}
                        <datalist id="routine-config-keys-tpl">
                            {configKeys.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
                        </datalist>
                        <button
                            type="button"
                            onClick={() => setChanges([...changes, { key: '', section: 'ServerSettings', file: 'GameUserSettings', eventValue: '', normalValue: '' }])}
                            className={cn('text-xs font-medium flex items-center gap-1.5 cursor-pointer hover:underline', theme.accentText)}
                        >
                            <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                            <span>{t('routines.templates.addChange', 'Add value')}</span>
                        </button>
                    </div>
                </div>
            )}

            <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t('routines.templates.warnings', 'Player warnings (minutes before)')}</label>
                <input value={warnings} onChange={e => setWarnings(e.target.value)} className={cn(inputCls, 'font-mono tabular-nums')} placeholder="15, 10, 5, 1" />
                <p className="text-xs text-[var(--text-muted)] mt-1.5">
                    {t('routines.templates.warningsHelp', { minutes: lead, defaultValue: 'Warnings start {{minutes}} min earlier so the stop happens at the chosen time' })}
                </p>
            </div>
        </Modal>
    );
}
