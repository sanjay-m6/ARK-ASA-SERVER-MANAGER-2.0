import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
    Clock,
    Plus,
    Trash2,
    Save,
    Shield,
    Database,
    AlertTriangle,
    Check,
    Settings2,
    Info,
    Calendar,
    Sliders,
    HelpCircle,
    Terminal,
    Layers,
    ChevronDown,
    RefreshCw,
    Download,
    Zap,
    X,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { useAseServerStore } from '../stores/aseServerStore';
import {
    getAseScheduledTasks,
    createAseScheduledTask,
    toggleAseScheduledTask,
    deleteAseScheduledTask,
    getAseSchedulerSettings,
    saveAseSchedulerSettings,
} from '../utils/aseCommands';
import type { AseScheduledTask, AseSchedulerSettings } from '../types/ase.types';
import { cn } from '../../utils/helpers';
import { getEngineTheme } from '../../utils/gameTheme';
import PageHeader from '../../components/ui/PageHeader';
import { RoutinesPanel } from '../../components/scheduler/RoutinesPanel';

const ASE_TASK_TYPES = [
    { value: 'restart', icon: RefreshCw, labelKey: 'ase.scheduler.types.restart', fallback: 'Restart' },
    { value: 'update', icon: Download, labelKey: 'ase.scheduler.types.update', fallback: 'Update' },
    { value: 'backup', icon: Database, labelKey: 'ase.scheduler.types.backup', fallback: 'Backup' },
    { value: 'wipe_dinos', icon: Zap, labelKey: 'ase.scheduler.types.wipeDinos', fallback: 'Wipe dinos' },
] as const;

export default function ASEScheduler() {
    const { t } = useTranslation();
    const theme = getEngineTheme('ASE');
    const { servers, refreshServers, activeServer } = useAseServerStore();
    const [selectedServer, setSelectedServer] = useState<number | null>(() => activeServer?.id || null);
    const [settings, setSettings] = useState<AseSchedulerSettings | null>(null);
    const [isDirty, setIsDirty] = useState(false);
    const [countdown, setCountdown] = useState<string>('--:--:--');

    const [tasks, setTasks] = useState<AseScheduledTask[]>([]);
    const [showCreate, setShowCreate] = useState(false);
    const [newType, setNewType] = useState<AseScheduledTask['taskType']>('restart');
    const [newCron, setNewCron] = useState('0 */6 * * *');

    const [isTypeDropdownOpen, setIsTypeDropdownOpen] = useState(false);
    const typeDropdownRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!isTypeDropdownOpen) return;
        const handleClickOutside = (event: MouseEvent) => {
            if (typeDropdownRef.current && !typeDropdownRef.current.contains(event.target as Node)) {
                setIsTypeDropdownOpen(false);
            }
        };
        const handleEscape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setIsTypeDropdownOpen(false);
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleEscape);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleEscape);
        };
    }, [isTypeDropdownOpen]);

    useEffect(() => {
        refreshServers();
    }, []);

    useEffect(() => {
        if (activeServer) {
            setSelectedServer(activeServer.id);
        } else if (servers.length > 0 && selectedServer === null) {
            setSelectedServer(servers[0].id);
        }
    }, [activeServer, servers, selectedServer]);

    useEffect(() => {
        if (selectedServer) {
            loadSettings(selectedServer);
            loadTasks(selectedServer);
        }
    }, [selectedServer]);

    const calculateNextBasicRun = (intervalHours: number = 6) => {
        const now = new Date();
        const midnight = new Date(now);
        midnight.setHours(0, 0, 0, 0);

        const intervalMs = (intervalHours <= 0 ? 24 : intervalHours) * 60 * 60 * 1000;
        let targetMs = midnight.getTime();
        const thresholdMs = now.getTime() + 60 * 1000;

        while (targetMs <= thresholdMs) {
            targetMs += intervalMs;
        }
        return new Date(targetMs);
    };

    useEffect(() => {
        const timer = setInterval(() => {
            if (!settings || settings.mode === 'disabled') {
                setCountdown('--:--:--');
                return;
            }

            if (settings.mode === 'basic') {
                const target = settings.nextRunBasic ? new Date(settings.nextRunBasic) : calculateNextBasicRun(settings.basicIntervalHours);
                const now = new Date();
                const diff = target.getTime() - now.getTime();

                if (diff > 0) {
                    const hours = Math.floor(diff / (1000 * 60 * 60));
                    const mins = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
                    const secs = Math.floor((diff % (1000 * 60)) / 1000);
                    setCountdown(`${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`);
                } else {
                    setCountdown(t('ase.scheduler.executing', 'Executing'));
                }
            } else if (settings.mode === 'advanced' && settings.advancedTime) {
                const [h, m] = settings.advancedTime.split(':').map(Number);
                const days = settings.advancedDays ? settings.advancedDays.split(',').filter(Boolean).map(Number) : [];

                if (days.length > 0) {
                    const now = new Date();
                    let minDiff = Infinity;

                    for (const day of days) {
                        const checkDate = new Date(now);
                        checkDate.setHours(h, m, 0, 0);

                        const currentDayOfWeek = now.getDay();
                        let daysToAdd = (day - currentDayOfWeek + 7) % 7;

                        if (daysToAdd === 0 && checkDate.getTime() <= now.getTime()) {
                            daysToAdd = 7;
                        }

                        checkDate.setDate(now.getDate() + daysToAdd);
                        const diff = checkDate.getTime() - now.getTime();

                        if (diff > 0 && diff < minDiff) {
                            minDiff = diff;
                        }
                    }

                    if (minDiff !== Infinity) {
                        const hours = Math.floor(minDiff / (1000 * 60 * 60));
                        const mins = Math.floor((minDiff % (1000 * 60 * 60)) / (1000 * 60));
                        const secs = Math.floor((minDiff % (1000 * 60)) / 1000);
                        setCountdown(`${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`);
                    } else {
                        setCountdown('--:--:--');
                    }
                } else {
                    setCountdown('--:--:--');
                }
            }
        }, 1000);

        return () => clearInterval(timer);
    }, [settings]);

    const loadSettings = async (id: number) => {
        try {
            const s = await getAseSchedulerSettings(id);
            setSettings(s);
            setIsDirty(false);
        } catch (e) {
            toast.error(t('ase.scheduler.loadFailed', { defaultValue: 'Failed to load settings: {{error}}', error: String(e) }));
        }
    };

    const loadTasks = async (id: number) => {
        try {
            const task = await getAseScheduledTasks(id);
            setTasks(task);
        } catch {
            setTasks([]);
        }
    };

    const handleUpdateSettings = (updates: Partial<AseSchedulerSettings>) => {
        if (!settings) return;
        setSettings(prev => prev ? { ...prev, ...updates } : null);
        setIsDirty(true);
    };

    const handleSaveSettings = async () => {
        if (!settings) return;
        try {
            await saveAseSchedulerSettings(settings);
            setIsDirty(false);
            toast.success(t('ase.scheduler.settingsSaved', 'Automation settings saved'));
            loadSettings(settings.serverId);
        } catch (e) {
            toast.error(t('ase.scheduler.saveFailed', { defaultValue: 'Failed to save settings: {{error}}', error: String(e) }));
        }
    };

    const handleDayToggle = (dayNum: number) => {
        if (!settings) return;
        const days = settings.advancedDays ? settings.advancedDays.split(',').filter(Boolean).map(Number) : [];
        const newDays = days.includes(dayNum)
            ? days.filter(d => d !== dayNum)
            : [...days, dayNum].sort((a, b) => a - b);
        handleUpdateSettings({ advancedDays: newDays.join(',') });
    };

    const isDayEnabled = (dayNum: number) => {
        if (!settings?.advancedDays) return false;
        return settings.advancedDays.split(',').filter(Boolean).map(Number).includes(dayNum);
    };

    const getFormattedDays = (daysStr?: string) => {
        if (!daysStr) return t('ase.scheduler.noDays', 'No days selected');
        const dayNames = [0, 1, 2, 3, 4, 5, 6].map(d => t(`ase.scheduler.days.${d}`));
        return daysStr
            .split(',')
            .filter(Boolean)
            .map(Number)
            .map(d => dayNames[d])
            .join(', ');
    };

    const handleCreateTask = async () => {
        if (!selectedServer) return;
        try {
            const task = await createAseScheduledTask({ serverId: selectedServer, taskType: newType, cronExpr: newCron, enabled: true });
            setTasks(prev => [...prev, task]);
            setShowCreate(false);
            toast.success(t('ase.scheduler.customCreated', 'Custom cron task created'));
        } catch (e) {
            toast.error(`${e}`);
        }
    };

    const handleToggleTask = async (id: number, enabled: boolean) => {
        try {
            await toggleAseScheduledTask(id, !enabled);
            setTasks(prev => prev.map(tk => tk.id === id ? { ...tk, enabled: !enabled } : tk));
            toast.success(enabled ? t('ase.scheduler.taskDisabled', 'Task disabled') : t('ase.scheduler.taskEnabled', 'Task enabled'));
        } catch (e) {
            toast.error(`${e}`);
        }
    };

    const handleDeleteTask = async (id: number) => {
        try {
            await deleteAseScheduledTask(id);
            setTasks(prev => prev.filter(tk => tk.id !== id));
            toast.success(t('ase.scheduler.taskDeleted', 'Task deleted'));
        } catch (e) {
            toast.error(`${e}`);
        }
    };

    const daysOfWeek = [
        { label: 'Sun', value: 0 },
        { label: 'Mon', value: 1 },
        { label: 'Tue', value: 2 },
        { label: 'Wed', value: 3 },
        { label: 'Thu', value: 4 },
        { label: 'Fri', value: 5 },
        { label: 'Sat', value: 6 },
    ];

    const chainSteps = [
        { key: 'advancedBackup', label: '1. Server backup', desc: 'Creates a verified backup before shutdown (or directly when offline)' },
        { key: 'advancedShutdown', label: '2. Graceful shutdown', desc: 'Saves world, warns players, and stops the process', destructive: true },
        { key: 'advancedUpdate', label: '3. SteamCMD update', desc: 'Fetches game files and checks installed mods' },
        { key: 'advancedRestart', label: '4. Auto-restart', desc: 'Starts the server under watchdog monitoring' },
        { key: 'advancedDinoWipe', label: '5. Post-boot dino wipe', desc: 'Clears wild dinosaurs 3 minutes after startup' },
    ];

    const getTaskMeta = (taskType: string) =>
        ASE_TASK_TYPES.find(item => item.value === taskType) || ASE_TASK_TYPES[0];

    const getRestartFrequencyText = (hours: number) => {
        if (hours === 1) return t('ase.scheduler.freq1', '24 restarts per day (hourly cycle)');
        if (hours === 2) return t('ase.scheduler.freq2', '12 restarts per day (every 2 hours)');
        if (hours === 24) return t('ase.scheduler.freq24', 'Once per day (24-hour cycle)');
        const frequency = Number.isInteger(24 / hours) ? String(24 / hours) : (24 / hours).toFixed(1);
        return t('ase.scheduler.freqN', { defaultValue: '{{times}} restarts per day (every {{hours}} hours)', times: frequency, hours });
    };

    const parseWarningMinutes = (minutesStr?: string) => {
        if (!minutesStr) return [];
        return minutesStr
            .split(',')
            .map(s => s.trim())
            .filter(Boolean)
            .map(Number)
            .filter(n => !isNaN(n))
            .sort((a, b) => b - a);
    };

    const cronPresets = [
        { label: t('ase.scheduler.every6h', 'Every 6 hours'), cron: '0 */6 * * *', desc: t('ase.scheduler.every6hDesc', '4x daily') },
        { label: t('ase.scheduler.every12h', 'Every 12 hours'), cron: '0 */12 * * *', desc: t('ase.scheduler.every12hDesc', '2x daily') },
        { label: t('ase.scheduler.daily3am', 'Daily 03:00'), cron: '0 3 * * *', desc: t('ase.scheduler.daily3amDesc', 'Off-peak') },
        { label: t('ase.scheduler.weeklyBackup', 'Weekly backup'), cron: '0 0 * * 0', desc: t('ase.scheduler.weeklyBackupDesc', 'Sunday 00:00') },
        { label: t('ase.scheduler.everyHour', 'Every hour'), cron: '0 * * * *', desc: t('ase.scheduler.everyHourDesc', 'Hourly') },
    ];

    const selectedTypeMeta = getTaskMeta(newType);
    const SelectedTypeIcon = selectedTypeMeta.icon;

    const backupToggles = [
        {
            key: 'backupOnRestart' as const,
            label: t('ase.scheduler.backupOnRestart', 'Backup on restart'),
            desc: t('ase.scheduler.backupOnRestartDesc', 'Archive save files before restarting'),
        },
        {
            key: 'backupOnUpdate' as const,
            label: t('ase.scheduler.backupOnUpdate', 'Backup on update'),
            desc: t('ase.scheduler.backupOnUpdateDesc', 'Archive save files before SteamCMD updates'),
        },
        {
            key: 'includeClusterBackup' as const,
            label: t('ase.scheduler.includeCluster', 'Include cluster directory'),
            desc: t('ase.scheduler.includeClusterDesc', 'Include shared player transfer archives'),
        },
    ];

    return (
        <div className="space-y-6 pb-24">
            <PageHeader
                title={t('ase.scheduler.title', 'Server lifecycle automation')}
                subtitle={t('ase.scheduler.subtitle', 'Configure recurring restarts, maintenance pipelines, backup rules, and crash recovery')}
                icon={Clock}
                engine="ASE"
                meta={
                    activeServer ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[6px] bg-[var(--bg-deep)] border border-[var(--border)] text-xs font-mono tabular-nums text-[var(--text-secondary)]">
                            {activeServer.name} · #{activeServer.id} · {t('ase.scheduler.port', 'Port')} {activeServer.port}
                        </span>
                    ) : undefined
                }
            />

            {/* Quick Automation Recipes */}
            <section className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between flex-wrap gap-2">
                    <h2 className="text-base font-medium text-[var(--text-primary)]">
                        {t('ase.scheduler.recipes', 'Automation presets')}
                    </h2>
                    <span className="text-xs text-[var(--text-muted)]">
                        {t('ase.scheduler.recipesHint', 'Apply a pre-configured template')}
                    </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <button
                        type="button"
                        onClick={async () => {
                            if (!settings || !selectedServer) return;
                            const newS = { ...settings, mode: 'basic' as const, basicIntervalHours: 6, basicWarningMinutes: '15,10,5,1' };
                            await saveAseSchedulerSettings(newS);
                            await loadSettings(selectedServer);
                            toast.success(t('ase.scheduler.applied6h', 'Applied 6-hour loop preset'));
                        }}
                        className={cn(
                            'flex flex-col text-left p-4 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-xl transition-colors duration-150 cursor-pointer',
                            theme.focusRing
                        )}
                    >
                        <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)] mb-1.5">
                            <RefreshCw className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                            <span>{t('ase.scheduler.loop6h', '6-hour auto loop')}</span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                            {t('ase.scheduler.loop6hDesc', 'Restarts every 6h with 15m, 10m, 5m, 1m warnings and RCON SaveWorld')}
                        </p>
                    </button>

                    <button
                        type="button"
                        onClick={async () => {
                            if (!settings || !selectedServer) return;
                            const newS = {
                                ...settings,
                                mode: 'advanced' as const,
                                advancedTime: '03:00',
                                advancedDays: '0,1,2,3,4,5,6',
                                advancedWarningMinutes: '15,10,5,1',
                                advancedShutdown: true,
                                advancedBackup: true,
                                advancedUpdate: true,
                                advancedRestart: true,
                                advancedDinoWipe: true,
                            };
                            await saveAseSchedulerSettings(newS);
                            await loadSettings(selectedServer);
                            toast.success(t('ase.scheduler.appliedDaily', 'Applied daily 03:00 maintenance preset'));
                        }}
                        className={cn(
                            'flex flex-col text-left p-4 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-xl transition-colors duration-150 cursor-pointer',
                            theme.focusRing
                        )}
                    >
                        <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)] mb-1.5">
                            <Shield className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                            <span>{t('ase.scheduler.dailyPipeline', 'Daily 03:00 pipeline')}</span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                            {t('ase.scheduler.dailyPipelineDesc', 'SaveWorld → Backup → Stop → SteamCMD update → Dino wipe')}
                        </p>
                    </button>

                    <button
                        type="button"
                        onClick={async () => {
                            if (!selectedServer) return;
                            try {
                                const task = await createAseScheduledTask({ serverId: selectedServer, taskType: 'wipe_dinos', cronExpr: '0 * * * *', enabled: true });
                                setTasks(prev => [...prev, task]);
                                toast.success(t('ase.scheduler.createdWipe', 'Created hourly dino wipe task'));
                            } catch {
                                toast.error(t('ase.scheduler.createFailed', 'Failed to create task'));
                            }
                        }}
                        className={cn(
                            'flex flex-col text-left p-4 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-xl transition-colors duration-150 cursor-pointer',
                            theme.focusRing
                        )}
                    >
                        <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)] mb-1.5">
                            <Zap className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                            <span>{t('ase.scheduler.hourlyWipe', 'Hourly wild dino wipe')}</span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                            {t('ase.scheduler.hourlyWipeDesc', 'Runs DestroyWildDinos via RCON every hour at minute 0')}
                        </p>
                    </button>

                    <button
                        type="button"
                        onClick={async () => {
                            if (!selectedServer) return;
                            try {
                                const task = await createAseScheduledTask({ serverId: selectedServer, taskType: 'backup', cronExpr: '0 */3 * * *', enabled: true });
                                setTasks(prev => [...prev, task]);
                                toast.success(t('ase.scheduler.createdBackup', 'Created 3-hour backup task'));
                            } catch {
                                toast.error(t('ase.scheduler.createFailed', 'Failed to create task'));
                            }
                        }}
                        className={cn(
                            'flex flex-col text-left p-4 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-xl transition-colors duration-150 cursor-pointer',
                            theme.focusRing
                        )}
                    >
                        <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)] mb-1.5">
                            <Database className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                            <span>{t('ase.scheduler.snapshot3h', '3-hour save snapshot')}</span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                            {t('ase.scheduler.snapshot3hDesc', 'Issues RCON SaveWorld every 3 hours to prevent data loss')}
                        </p>
                    </button>
                </div>
            </section>

            {settings && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    {/* Main Scheduler Column */}
                    <div className="lg:col-span-2 space-y-6">
                        {/* Mode Selector */}
                        <section className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-4">
                            <div className="flex items-center gap-2">
                                <Settings2 className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                <h3 className="text-base font-medium text-[var(--text-primary)]">
                                    {t('ase.scheduler.orchestratorMode', 'Scheduler mode')}
                                </h3>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                {(['disabled', 'basic', 'advanced'] as const).map(mode => {
                                    const active = settings.mode === mode;
                                    const ModeIcon = mode === 'disabled' ? X : mode === 'basic' ? RefreshCw : Layers;
                                    return (
                                        <button
                                            key={mode}
                                            type="button"
                                            onClick={() => handleUpdateSettings({ mode })}
                                            className={cn(
                                                'p-4 rounded-xl border text-left transition-colors duration-150 flex flex-col gap-2 cursor-pointer',
                                                active
                                                    ? theme.activeRow
                                                    : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]',
                                                theme.focusRing
                                            )}
                                        >
                                            <div className="flex items-center justify-between gap-2">
                                                <span className={cn('inline-flex items-center gap-2 text-sm font-medium', active ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]')}>
                                                    <ModeIcon className={cn('w-4 h-4 shrink-0', active ? theme.accentText : 'text-[var(--text-muted)]')} strokeWidth={1.5} />
                                                    <span>
                                                        {mode === 'disabled' && t('ase.scheduler.modeDisabled', 'Inactive')}
                                                        {mode === 'basic' && t('ase.scheduler.modeBasic', 'Basic loop')}
                                                        {mode === 'advanced' && t('ase.scheduler.modeAdvanced', 'Advanced chain')}
                                                    </span>
                                                </span>
                                                {active && <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', mode === 'disabled' ? 'bg-[var(--text-muted)]' : theme.dot)} />}
                                            </div>
                                            <span className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                                {mode === 'disabled' && t('ase.scheduler.modeDisabledDesc', 'All scheduled restarts and pipeline steps are paused')}
                                                {mode === 'basic' && t('ase.scheduler.modeBasicDesc', 'Graceful restarts on a recurring hourly interval')}
                                                {mode === 'advanced' && t('ase.scheduler.modeAdvancedDesc', 'Multi-step daily or weekly maintenance sequences')}
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                        </section>

                        {/* Live Next-Run Countdown Focal Card */}
                        {settings.mode !== 'disabled' && (
                            <section className={cn('bg-[var(--surface)] border rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4', theme.accentBorder)}>
                                <div className="flex items-start gap-3 min-w-0">
                                    <div className={cn('w-10 h-10 rounded-lg border flex items-center justify-center shrink-0', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                                        <Clock className="w-5 h-5" strokeWidth={1.5} />
                                    </div>
                                    <div className="min-w-0">
                                        <p className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                                            <span>{t('ase.scheduler.nextEvent', 'Next lifecycle event')}</span>
                                            <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', theme.dot)} />
                                        </p>
                                        <p className="text-xs text-[var(--text-secondary)] mt-1">
                                            {settings.mode === 'basic'
                                                ? t('ase.scheduler.nextBasic', { defaultValue: 'Restart loop every {{hours}}h', hours: settings.basicIntervalHours })
                                                : t('ase.scheduler.nextAdvanced', { defaultValue: 'Maintenance sequence on {{days}} at {{time}}', days: getFormattedDays(settings.advancedDays), time: settings.advancedTime || '--:--' })}
                                        </p>
                                    </div>
                                </div>

                                <div className="sm:text-right shrink-0">
                                    <p className="text-xs text-[var(--text-muted)]">{t('ase.scheduler.countdown', 'Next event in')}</p>
                                    <p className={cn('text-3xl font-medium font-mono tabular-nums leading-none mt-1', theme.accentText)}>
                                        {countdown}
                                    </p>
                                </div>
                            </section>
                        )}

                        {/* Basic Restart Settings */}
                        {settings.mode === 'basic' && (
                            <section className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-5">
                                <div className="border-b border-[var(--border)] pb-4">
                                    <h3 className="text-base font-medium text-[var(--text-primary)] flex items-center gap-2">
                                        <Sliders className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                        <span>{t('ase.scheduler.basicSettings', 'Basic restart settings')}</span>
                                    </h3>
                                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                        {t('ase.scheduler.basicSettingsDesc', 'Recurring restart interval and player warnings')}
                                    </p>
                                </div>

                                <div className="space-y-4 bg-[var(--bg-deep)] p-4 rounded-xl border border-[var(--border)]">
                                    <div className="flex justify-between items-center text-sm">
                                        <span className="text-[var(--text-secondary)] font-medium">{t('ase.scheduler.frequency', 'Restart interval')}</span>
                                        <span className={cn('px-2.5 py-0.5 border font-mono tabular-nums text-xs rounded-[6px]', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                                            {t('ase.scheduler.hours', { defaultValue: '{{count}} hours', count: settings.basicIntervalHours })}
                                        </span>
                                    </div>
                                    <input
                                        type="range"
                                        min="1"
                                        max="24"
                                        aria-label={t('ase.scheduler.frequency', 'Restart interval')}
                                        value={settings.basicIntervalHours}
                                        onChange={e => handleUpdateSettings({ basicIntervalHours: Number(e.target.value) })}
                                        className="w-full h-1.5 bg-[var(--surface-active)] rounded-lg appearance-none cursor-pointer accent-amber-500 focus:outline-none"
                                    />
                                    <div className="flex justify-between text-xs text-[var(--text-muted)] font-mono tabular-nums">
                                        <span>1h</span>
                                        <span>4h</span>
                                        <span>8h</span>
                                        <span>12h</span>
                                        <span>16h</span>
                                        <span>20h</span>
                                        <span>24h</span>
                                    </div>
                                    <div className="text-xs text-[var(--text-secondary)] pt-3 border-t border-[var(--border)] flex items-center gap-2">
                                        <Info className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                        <span>{getRestartFrequencyText(settings.basicIntervalHours)}</span>
                                    </div>
                                </div>

                                <div className="space-y-3">
                                    <label htmlFor="ase-basic-warnings" className="block text-xs font-medium text-[var(--text-secondary)]">
                                        {t('ase.scheduler.warnings', 'RCON broadcast warnings (minutes before)')}
                                    </label>
                                    <input
                                        id="ase-basic-warnings"
                                        type="text"
                                        value={settings.basicWarningMinutes}
                                        onChange={e => handleUpdateSettings({ basicWarningMinutes: e.target.value })}
                                        placeholder="30,15,10,5,1"
                                        className="w-full h-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] font-mono tabular-nums text-sm placeholder:text-[var(--text-muted)]"
                                    />
                                    <div className="flex flex-wrap gap-1.5">
                                        {parseWarningMinutes(settings.basicWarningMinutes).map((mins) => (
                                            <span key={mins} className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[6px] text-[var(--text-secondary)] text-xs font-mono tabular-nums">
                                                <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', theme.dot)} />
                                                <span>{t('ase.scheduler.alertAt', { defaultValue: '{{mins}}m before', mins })}</span>
                                            </span>
                                        ))}
                                        {parseWarningMinutes(settings.basicWarningMinutes).length === 0 && (
                                            <span className="text-xs text-rose-600 dark:text-[#e5484d] flex items-center gap-1.5">
                                                <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                                <span>{t('ase.scheduler.noWarnings', 'No warnings configured; restarts execute without player notice')}</span>
                                            </span>
                                        )}
                                    </div>
                                </div>
                            </section>
                        )}

                        {/* Advanced Pipeline Scheduler */}
                        {settings.mode === 'advanced' && (
                            <section className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-5">
                                <div className="border-b border-[var(--border)] pb-4">
                                    <h3 className="text-base font-medium text-[var(--text-primary)] flex items-center gap-2">
                                        <Calendar className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                        <span>{t('ase.scheduler.advancedConfig', 'Advanced scheduler configuration')}</span>
                                    </h3>
                                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                        {t('ase.scheduler.advancedConfigDesc', 'Staged multi-step execution mapped across selected days')}
                                    </p>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div className="space-y-2 bg-[var(--bg-deep)] p-4 border border-[var(--border)] rounded-xl">
                                        <label htmlFor="ase-advanced-time" className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-1.5">
                                            <Clock className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                            <span>{t('ase.scheduler.execTime', 'Execution time')}</span>
                                        </label>
                                        <input
                                            id="ase-advanced-time"
                                            type="time"
                                            value={settings.advancedTime || '03:00'}
                                            onChange={e => handleUpdateSettings({ advancedTime: e.target.value })}
                                            className="w-full h-10 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] font-mono tabular-nums text-base"
                                        />
                                    </div>

                                    <div className="space-y-2 bg-[var(--bg-deep)] p-4 border border-[var(--border)] rounded-xl">
                                        <label htmlFor="ase-advanced-warnings" className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-1.5">
                                            <Info className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                            <span>{t('ase.scheduler.alertInterval', 'Warning minutes')}</span>
                                        </label>
                                        <input
                                            id="ase-advanced-warnings"
                                            type="text"
                                            value={settings.advancedWarningMinutes || '30,15,10,5,1'}
                                            onChange={e => handleUpdateSettings({ advancedWarningMinutes: e.target.value })}
                                            placeholder="30,15,10,5,1"
                                            className="w-full h-10 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] font-mono tabular-nums text-sm"
                                        />
                                    </div>
                                </div>

                                <div className="space-y-3 bg-[var(--bg-deep)] p-4 border border-[var(--border)] rounded-xl">
                                    <span className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-1.5">
                                        <Calendar className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                        <span>{t('ase.scheduler.weeklyDays', 'Scheduled days')}</span>
                                    </span>
                                    <div className="grid grid-cols-7 gap-2">
                                        {daysOfWeek.map(d => {
                                            const active = isDayEnabled(d.value);
                                            return (
                                                <button
                                                    key={d.value}
                                                    type="button"
                                                    aria-pressed={active}
                                                    onClick={() => handleDayToggle(d.value)}
                                                    className={cn(
                                                        'h-10 rounded-lg border flex items-center justify-center text-xs font-medium transition-colors duration-150 cursor-pointer',
                                                        active
                                                            ? theme.primaryButton
                                                            : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]',
                                                        theme.focusRing
                                                    )}
                                                >
                                                    {t(`ase.scheduler.days.${d.value}`, d.label).slice(0, 3)}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                {/* Sequential Execution Rail */}
                                <div className="space-y-3">
                                    <div className="flex items-center justify-between">
                                        <span className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                                            <Layers className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                            <span>{t('ase.scheduler.pipeline', 'Execution sequence')}</span>
                                        </span>
                                        <span className="text-xs font-mono text-[var(--text-muted)]">Sequential</span>
                                    </div>

                                    <div className="space-y-2">
                                        {chainSteps.map((step, idx) => {
                                            const isStepEnabled = Boolean(settings[step.key as keyof AseSchedulerSettings]);
                                            const nextStepKey = chainSteps[idx + 1]?.key;
                                            const nextStepEnabled = nextStepKey ? Boolean(settings[nextStepKey as keyof AseSchedulerSettings]) : false;
                                            const stepTitle = t(`ase.scheduler.chain.${step.key}.label`, step.label).split(':')[1]?.trim() || t(`ase.scheduler.chain.${step.key}.label`, step.label);
                                            return (
                                                <div key={step.key} className="relative">
                                                    {idx < chainSteps.length - 1 && (
                                                        <div
                                                            aria-hidden="true"
                                                            className={cn(
                                                                'absolute left-6 top-12 bottom-[-8px] w-px',
                                                                isStepEnabled && nextStepEnabled ? theme.accentBg : 'bg-[var(--border)]'
                                                            )}
                                                        />
                                                    )}
                                                    <button
                                                        type="button"
                                                        aria-pressed={isStepEnabled}
                                                        onClick={() => handleUpdateSettings({ [step.key]: !isStepEnabled })}
                                                        className={cn(
                                                            'w-full flex items-start gap-4 p-4 rounded-xl border text-left transition-colors duration-150 cursor-pointer relative',
                                                            isStepEnabled
                                                                ? step.destructive
                                                                    ? 'bg-rose-500/8 border-rose-500/30'
                                                                    : theme.activeRow
                                                                : 'bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)]',
                                                            theme.focusRing
                                                        )}
                                                    >
                                                        <span
                                                            className={cn(
                                                                'w-6 h-6 rounded-[6px] border flex items-center justify-center text-xs font-mono tabular-nums shrink-0 mt-0.5',
                                                                isStepEnabled
                                                                    ? step.destructive
                                                                        ? 'bg-rose-500/15 border-rose-500/40 text-rose-600 dark:text-[#e5484d]'
                                                                        : cn(theme.accentSoftBg, theme.accentBorder, theme.accentText)
                                                                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                                                            )}
                                                        >
                                                            {idx + 1}
                                                        </span>
                                                        <div className="flex-1 min-w-0">
                                                            <div className="flex items-center justify-between gap-2">
                                                                <span className={cn('text-sm font-medium', isStepEnabled ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]')}>
                                                                    {stepTitle}
                                                                </span>
                                                                {isStepEnabled && (
                                                                    <Check className={cn('w-4 h-4 shrink-0', step.destructive ? 'text-[#e5484d]' : theme.accentText)} strokeWidth={1.5} />
                                                                )}
                                                            </div>
                                                            <p className="text-xs text-[var(--text-muted)] mt-0.5">
                                                                {t(`ase.scheduler.chain.${step.key}.desc`, step.desc)}
                                                            </p>
                                                        </div>
                                                    </button>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            </section>
                        )}
                    </div>

                    {/* Right Sidebar: Watchdog & Cyclic Backups */}
                    <div className="space-y-6">
                        <section className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-4">
                            <div className="flex items-center justify-between gap-3">
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <Shield className={cn('w-4 h-4 shrink-0', settings.watchdogEnabled ? theme.accentText : 'text-[var(--text-muted)]')} strokeWidth={1.5} />
                                    <h3 className="text-base font-medium text-[var(--text-primary)] truncate">
                                        {t('ase.scheduler.watchdog', 'Guardian Watchdog')}
                                    </h3>
                                </div>
                                <button
                                    type="button"
                                    role="switch"
                                    aria-checked={settings.watchdogEnabled}
                                    aria-label={t('ase.scheduler.watchdog', 'Guardian Watchdog')}
                                    onClick={() => handleUpdateSettings({ watchdogEnabled: !settings.watchdogEnabled })}
                                    className={cn(
                                        'relative w-10 h-5 rounded-full transition-colors duration-150 shrink-0 cursor-pointer border',
                                        settings.watchdogEnabled ? 'bg-amber-500 border-amber-500' : 'bg-[var(--bg-deep)] border-[var(--border-hover)]',
                                        theme.focusRing
                                    )}
                                >
                                    <span
                                        className={cn(
                                            'block w-4 h-4 rounded-full bg-white transition-transform duration-150 absolute top-0.5 left-0.5',
                                            settings.watchdogEnabled ? 'translate-x-5' : 'translate-x-0'
                                        )}
                                    />
                                </button>
                            </div>

                            <div className="grid grid-cols-2 gap-3 text-xs bg-[var(--bg-deep)] p-4 border border-[var(--border)] rounded-xl">
                                <div className="space-y-1">
                                    <span className="text-[var(--text-muted)] block">{t('ase.scheduler.checkSpeed', 'Check interval')}</span>
                                    <span className="text-[var(--text-primary)] font-mono tabular-nums font-medium">{t('ase.scheduler.fifteenSeconds', '15s')}</span>
                                </div>
                                <div className="space-y-1">
                                    <span className="text-[var(--text-muted)] block">{t('ase.scheduler.safeguards', 'Safeguards')}</span>
                                    <span className="text-[#4cc38a] font-medium">{t('ase.scheduler.enabledCaps', 'Enabled')}</span>
                                </div>
                                <div className="space-y-1">
                                    <span className="text-[var(--text-muted)] block">{t('ase.scheduler.autorestart', 'Auto-restart')}</span>
                                    <span className={cn('font-medium', settings.watchdogEnabled ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]')}>
                                        {settings.watchdogEnabled ? t('ase.scheduler.on', 'On') : t('ase.scheduler.off', 'Off')}
                                    </span>
                                </div>
                                <div className="space-y-1">
                                    <span className="text-[var(--text-muted)] block">State</span>
                                    <span className="inline-flex items-center gap-1.5 text-[var(--text-primary)] font-medium">
                                        <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', settings.watchdogEnabled ? 'bg-[#4cc38a]' : 'bg-[var(--text-muted)]')} />
                                        <span>{settings.watchdogEnabled ? t('ase.scheduler.wdActive', 'Monitoring') : t('ase.scheduler.wdInactive', 'Standby')}</span>
                                    </span>
                                </div>
                            </div>

                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                {t('ase.scheduler.watchdogDesc', 'Scans server connectivity and process IDs. Restarts the server automatically after unexpected crashes')}
                            </p>
                        </section>

                        <section className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-4">
                            <h3 className="text-base font-medium text-[var(--text-primary)] flex items-center gap-2 border-b border-[var(--border)] pb-3">
                                <Database className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                <span>{t('ase.scheduler.cyclicBackups', 'Cyclic backups')}</span>
                            </h3>

                            <div className="space-y-2">
                                {backupToggles.map(item => {
                                    const enabled = Boolean(settings[item.key]);
                                    return (
                                        <div
                                            key={item.key}
                                            className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors duration-150"
                                        >
                                            <div className="min-w-0">
                                                <p className="text-sm font-medium text-[var(--text-primary)]">{item.label}</p>
                                                <p className="text-xs text-[var(--text-muted)] mt-0.5">{item.desc}</p>
                                            </div>
                                            <button
                                                type="button"
                                                role="switch"
                                                aria-checked={enabled}
                                                aria-label={item.label}
                                                onClick={() => handleUpdateSettings({ [item.key]: !enabled })}
                                                className={cn(
                                                    'relative w-10 h-5 rounded-full transition-colors duration-150 shrink-0 cursor-pointer border',
                                                    enabled ? 'bg-amber-500 border-amber-500' : 'bg-[var(--surface-active)] border-[var(--border-hover)]',
                                                    theme.focusRing
                                                )}
                                            >
                                                <span
                                                    className={cn(
                                                        'block w-4 h-4 rounded-full bg-white transition-transform duration-150 absolute top-0.5 left-0.5',
                                                        enabled ? 'translate-x-5' : 'translate-x-0'
                                                    )}
                                                />
                                            </button>
                                        </div>
                                    );
                                })}
                            </div>
                        </section>
                    </div>
                </div>
            )}

            {/* Unsaved Changes Action Bar */}
            {isDirty && typeof document !== 'undefined' && createPortal(
                <div className={cn('fixed bottom-12 left-6 right-6 md:left-72 z-[150] bg-[var(--surface)] p-4 rounded-xl border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 max-w-4xl mx-auto', theme.accentBorder)}>
                    <div className="flex items-center gap-3 min-w-0">
                        <AlertTriangle className={cn('w-4 h-4 shrink-0', theme.accentText)} strokeWidth={1.5} />
                        <div className="min-w-0">
                            <p className="text-sm font-medium text-[var(--text-primary)]">{t('ase.scheduler.unsaved', 'Unsaved scheduler changes')}</p>
                            <p className="text-xs text-[var(--text-secondary)]">{t('ase.scheduler.unsavedDesc', 'Save to apply updated restart and watchdog rules')}</p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
                        <button
                            type="button"
                            onClick={() => selectedServer && loadSettings(selectedServer)}
                            className="h-9 px-4 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors duration-150 cursor-pointer"
                        >
                            {t('ase.scheduler.revert', 'Revert')}
                        </button>
                        <button
                            type="button"
                            onClick={handleSaveSettings}
                            className={cn('h-9 px-4 rounded-lg text-xs font-medium flex items-center gap-2 transition-colors duration-150 cursor-pointer', theme.primaryButton, theme.focusRing)}
                        >
                            <Save className="w-4 h-4" strokeWidth={1.5} />
                            <span>{t('ase.scheduler.commit', 'Save changes')}</span>
                        </button>
                    </div>
                </div>,
                document.body
            )}

            {/* Custom Cron Tasks */}
            <section className="space-y-4 border-t border-[var(--border)] pt-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                        <h2 className="text-base font-medium text-[var(--text-primary)] flex items-center gap-2">
                            <Calendar className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                            <span>{t('ase.scheduler.cronTasks', 'Custom cron tasks')}</span>
                        </h2>
                        <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                            {t('ase.scheduler.cronTasksDesc', 'Schedule individual actions using standard cron expressions')}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={() => setShowCreate(prev => !prev)}
                        className={cn('h-9 px-4 rounded-lg text-xs font-medium flex items-center gap-2 transition-colors duration-150 cursor-pointer shrink-0', theme.primaryButton, theme.focusRing)}
                    >
                        {showCreate ? <X className="w-4 h-4" strokeWidth={1.5} /> : <Plus className="w-4 h-4" strokeWidth={1.5} />}
                        <span>{showCreate ? t('ase.scheduler.closeForm', 'Close form') : t('ase.scheduler.addTask', 'Add custom task')}</span>
                    </button>
                </div>

                {showCreate && (
                    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-4">
                        <h3 className="text-sm font-medium text-[var(--text-primary)]">
                            {t('ase.scheduler.createTitle', 'New custom cron task')}
                        </h3>

                        <div className="space-y-2">
                            <span className="text-xs font-medium text-[var(--text-secondary)] block">
                                {t('ase.scheduler.cronPresets', 'Cron presets')}
                            </span>
                            <div className="flex flex-wrap gap-2">
                                {cronPresets.map(preset => (
                                    <button
                                        key={preset.label}
                                        type="button"
                                        onClick={() => {
                                            setNewCron(preset.cron);
                                            toast.success(t('ase.scheduler.presetLoaded', { defaultValue: 'Preset "{{name}}" loaded', name: preset.label }));
                                        }}
                                        className={cn(
                                            'px-3 py-2 rounded-lg border text-xs text-left transition-colors duration-150 cursor-pointer',
                                            newCron === preset.cron
                                                ? theme.activeRow
                                                : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]',
                                            theme.focusRing
                                        )}
                                    >
                                        <span className="font-medium block">{preset.label}</span>
                                        <span className="text-xs text-[var(--text-muted)] font-mono">{preset.desc}</span>
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div className="relative" ref={typeDropdownRef}>
                                <span className="text-xs font-medium text-[var(--text-secondary)] mb-1.5 block">
                                    {t('ase.scheduler.taskAction', 'Task action')}
                                </span>
                                <button
                                    type="button"
                                    aria-expanded={isTypeDropdownOpen}
                                    onClick={() => setIsTypeDropdownOpen(prev => !prev)}
                                    className={cn(
                                        'w-full h-9 px-3 bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] rounded-lg text-[var(--text-primary)] text-sm font-medium flex items-center justify-between transition-colors duration-150 cursor-pointer',
                                        theme.focusRing
                                    )}
                                >
                                    <span className="inline-flex items-center gap-2 truncate">
                                        <SelectedTypeIcon className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                        <span>{t(selectedTypeMeta.labelKey, selectedTypeMeta.fallback)}</span>
                                    </span>
                                    <ChevronDown className={cn('w-4 h-4 text-[var(--text-muted)] transition-transform duration-150 shrink-0', isTypeDropdownOpen && 'rotate-180')} strokeWidth={1.5} />
                                </button>
                                {isTypeDropdownOpen && (
                                    <div className="absolute left-0 right-0 mt-1.5 bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl z-50 overflow-hidden p-1 space-y-1">
                                        {ASE_TASK_TYPES.map((item) => {
                                            const ItemIcon = item.icon;
                                            const isSelected = newType === item.value;
                                            return (
                                                <button
                                                    key={item.value}
                                                    type="button"
                                                    onClick={() => {
                                                        setNewType(item.value);
                                                        setIsTypeDropdownOpen(false);
                                                    }}
                                                    className={cn(
                                                        'w-full text-left px-3 py-2 rounded-lg text-xs font-medium transition-colors duration-150 flex items-center justify-between border cursor-pointer',
                                                        isSelected
                                                            ? theme.activeRow
                                                            : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                                                    )}
                                                >
                                                    <span className="inline-flex items-center gap-2">
                                                        <ItemIcon className={cn('w-4 h-4 shrink-0', isSelected ? theme.accentText : 'text-[var(--text-muted)]')} strokeWidth={1.5} />
                                                        <span>{t(item.labelKey, item.fallback)}</span>
                                                    </span>
                                                    {isSelected && <Check className={cn('w-4 h-4 shrink-0', theme.accentText)} strokeWidth={1.5} />}
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>

                            <label className="block">
                                <span className="text-xs font-medium text-[var(--text-secondary)] mb-1.5 flex items-center justify-between">
                                    <span>{t('ase.scheduler.cronExpr', 'Cron expression')}</span>
                                    <a
                                        href="https://crontab.cronhub.io"
                                        target="_blank"
                                        rel="noreferrer"
                                        className={cn('font-medium hover:underline inline-flex items-center gap-1', theme.accentText)}
                                    >
                                        <span>{t('ase.scheduler.help', 'Syntax')}</span>
                                        <HelpCircle className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    </a>
                                </span>
                                <input
                                    type="text"
                                    value={newCron}
                                    onChange={e => setNewCron(e.target.value)}
                                    placeholder="0 */6 * * *"
                                    className="w-full h-9 px-3 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-[var(--text-primary)] font-mono tabular-nums text-sm focus:outline-none focus:border-[var(--border-hover)]"
                                />
                            </label>
                        </div>

                        <div className="flex items-center gap-2 pt-1">
                            <button
                                type="button"
                                onClick={handleCreateTask}
                                className={cn('h-9 px-4 rounded-lg text-xs font-medium transition-colors duration-150 cursor-pointer', theme.primaryButton, theme.focusRing)}
                            >
                                {t('ase.scheduler.createTask', 'Create task')}
                            </button>
                            <button
                                type="button"
                                onClick={() => setShowCreate(false)}
                                className="h-9 px-4 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-lg text-xs font-medium transition-colors duration-150 cursor-pointer"
                            >
                                {t('common.cancel', 'Cancel')}
                            </button>
                        </div>
                    </div>
                )}

                {tasks.length === 0 ? (
                    <div className="text-center py-10 px-4 border border-dashed border-[var(--border)] rounded-xl bg-[var(--surface)]">
                        <Clock className="w-8 h-8 text-[var(--text-muted)] mx-auto mb-3" strokeWidth={1.5} />
                        <h3 className="text-sm font-medium text-[var(--text-primary)]">{t('ase.scheduler.noTasks', 'No custom cron tasks')}</h3>
                        <p className="text-[var(--text-secondary)] text-xs mt-1">
                            {t('ase.scheduler.noTasksDesc', 'Add custom cron rules above for wipes, backups, updates, or restarts')}
                        </p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {tasks.map(task => {
                            const meta = getTaskMeta(task.taskType);
                            const TaskIcon = meta.icon;
                            return (
                                <div key={task.id} className="bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-xl p-4 flex items-center justify-between gap-4 transition-colors duration-150">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="w-9 h-9 rounded-lg border border-[var(--border)] bg-[var(--bg-deep)] flex items-center justify-center shrink-0">
                                            <TaskIcon className="w-4 h-4 text-[var(--text-secondary)]" strokeWidth={1.5} />
                                        </div>
                                        <div className="min-w-0">
                                            <p className={cn('text-sm font-medium truncate', task.enabled ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]')}>
                                                {t(meta.labelKey, meta.fallback)}
                                            </p>
                                            <p className="text-xs text-[var(--text-secondary)] font-mono tabular-nums mt-0.5 flex items-center gap-2 flex-wrap">
                                                <span className="inline-flex items-center gap-1">
                                                    <Terminal className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                                    <span>{task.cronExpr}</span>
                                                </span>
                                                {task.lastRun && (
                                                    <span className="text-[var(--text-muted)]">
                                                        {t('ase.scheduler.last', 'Last:')} {new Date(task.lastRun).toLocaleString()}
                                                    </span>
                                                )}
                                            </p>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                        <button
                                            type="button"
                                            role="switch"
                                            aria-checked={task.enabled}
                                            aria-label={t(meta.labelKey, meta.fallback)}
                                            onClick={() => handleToggleTask(task.id, task.enabled)}
                                            className={cn(
                                                'relative w-10 h-5 rounded-full transition-colors duration-150 shrink-0 cursor-pointer border',
                                                task.enabled ? 'bg-amber-500 border-amber-500' : 'bg-[var(--bg-deep)] border-[var(--border-hover)]',
                                                theme.focusRing
                                            )}
                                        >
                                            <span
                                                className={cn(
                                                    'block w-4 h-4 rounded-full bg-white transition-transform duration-150 absolute top-0.5 left-0.5',
                                                    task.enabled ? 'translate-x-5' : 'translate-x-0'
                                                )}
                                            />
                                        </button>
                                        <button
                                            type="button"
                                            aria-label={t('common.delete', 'Delete')}
                                            onClick={() => handleDeleteTask(task.id)}
                                            className="h-8 w-8 flex items-center justify-center text-[var(--text-muted)] hover:text-[#e5484d] rounded-lg hover:bg-rose-500/10 transition-colors duration-150 cursor-pointer"
                                        >
                                            <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </section>

            <RoutinesPanel serverId={selectedServer} serverType="ASE" />
        </div>
    );
}
