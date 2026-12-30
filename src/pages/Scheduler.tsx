import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { RoutinesPanel } from '../components/scheduler/RoutinesPanel';
import {
    Save,
    Trash2,
    Plus,
    Terminal,
    MessageSquare,
    RefreshCw,
    Zap,
    Activity,
    Server as ServerIcon,
    CheckCircle,
    Download,
    AlertTriangle,
    Shield,
    Pencil,
    ChevronDown,
    Check,
    Clock,
    Calendar,
    Bell,
    X,
    Info,
} from 'lucide-react';
import { cn } from '../utils/helpers';
import { getEngineTheme } from '../utils/gameTheme';
import PageHeader from '../components/ui/PageHeader';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import ServerSelect from '../components/ui/ServerSelect';
import { toast } from 'react-hot-toast';
import { useServerStore } from '../stores/serverStore';
import {
    getAllServers,
    getSchedulerSettings,
    saveSchedulerSettings,
    getScheduledTasks,
    createScheduledTask,
    deleteScheduledTask,
    toggleScheduledTask,
    type SchedulerSettings,
    type ScheduledTask,
} from '../utils/tauri';
import { NumberInput } from '../components/ui/NumberInput';

const TASK_TYPES = [
    { value: 'restart', labelKey: 'scheduler.restart', icon: RefreshCw },
    { value: 'AutoUpdateMods', labelKey: 'scheduler.autoUpdateMods', icon: Download },
    { value: 'backup', labelKey: 'scheduler.backup', icon: Terminal },
    { value: 'save-world', labelKey: 'scheduler.saveWorld', icon: Save },
    { value: 'announcement', labelKey: 'scheduler.broadcast', icon: MessageSquare },
    { value: 'destroy-wild-dinos', labelKey: 'scheduler.destroyDinos', icon: Zap },
    { value: 'rcon-command', labelKey: 'scheduler.rconCommand', icon: ServerIcon },
];

interface CustomSelectOption {
    value: string | number;
    label: string;
    desc?: string;
    icon?: typeof Clock;
}

function CustomDropdown({
    options,
    value,
    onChange,
    placeholder,
    className,
}: {
    options: CustomSelectOption[];
    value: string | number;
    onChange: (val: string | number) => void;
    placeholder?: string;
    className?: string;
}) {
    const { t } = useTranslation();
    const theme = getEngineTheme('ASA');
    const [isOpen, setIsOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);
    const selectedOption = options.find(o => String(o.value) === String(value)) || options[0];

    useEffect(() => {
        if (!isOpen) return;
        const handleClickOutside = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
                setIsOpen(false);
            }
        };
        const handleEscape = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setIsOpen(false);
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleEscape);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleEscape);
        };
    }, [isOpen]);

    return (
        <div ref={containerRef} className={cn('relative', isOpen && 'z-50', className)}>
            <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setIsOpen(prev => !prev)}
                className={cn(
                    'w-full h-9 bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] rounded-lg px-3 text-[var(--text-primary)] flex items-center justify-between transition-colors duration-150 text-xs font-medium cursor-pointer',
                    theme.focusRing
                )}
            >
                <div className="flex items-center gap-2 truncate">
                    {selectedOption?.icon && (
                        <selectedOption.icon className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                    )}
                    <span className="truncate">{selectedOption?.label || placeholder || t('scheduler.selectOption', 'Select option')}</span>
                </div>
                <ChevronDown
                    className={cn('w-4 h-4 text-[var(--text-muted)] transition-transform duration-150 shrink-0', isOpen && 'rotate-180')}
                    strokeWidth={1.5}
                />
            </button>

            {isOpen && (
                <div className="absolute z-[110] left-0 right-0 mt-1.5 bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl overflow-hidden p-1 space-y-1 max-h-60 overflow-y-auto theme-scrollbar">
                    {options.map((opt) => {
                        const isSelected = String(opt.value) === String(value);
                        const Icon = opt.icon;
                        return (
                            <button
                                key={String(opt.value)}
                                type="button"
                                onClick={() => {
                                    onChange(opt.value);
                                    setIsOpen(false);
                                }}
                                className={cn(
                                    'w-full flex items-center justify-between px-3 py-2 rounded-lg transition-colors duration-150 text-left text-xs font-medium border cursor-pointer',
                                    isSelected
                                        ? theme.activeRow
                                        : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                                )}
                            >
                                <div className="flex items-center gap-2 truncate min-w-0">
                                    {Icon && <Icon className={cn('w-4 h-4 shrink-0', isSelected ? theme.accentText : 'text-[var(--text-muted)]')} strokeWidth={1.5} />}
                                    <div className="min-w-0">
                                        <div className="truncate font-medium">{opt.label}</div>
                                        {opt.desc && <div className="text-xs text-[var(--text-muted)] font-normal truncate">{opt.desc}</div>}
                                    </div>
                                </div>
                                {isSelected && <Check className={cn('w-4 h-4 shrink-0', theme.accentText)} strokeWidth={1.5} />}
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

export default function Scheduler() {
    const { t } = useTranslation();

    const getTaskTypeLabel = (labelKey: string) => {
        if (labelKey === 'scheduler.boostStart') return t('scheduler.boostStart', 'Boost Event Start');
        if (labelKey === 'scheduler.boostEnd') return t('scheduler.boostEnd', 'Boost Event End');
        if (labelKey === 'scheduler.saveWorld') return t('scheduler.saveWorld', 'Save World');
        return t(labelKey);
    };

    const { servers, setServers, activeServer } = useServerStore();
    const navigate = useNavigate();
    const [selectedServerId, setSelectedServerId] = useState<number | null>(() => activeServer?.id || null);

    useEffect(() => {
        if (activeServer) {
            setSelectedServerId(activeServer.id);
        }
    }, [activeServer]);

    const [settings, setSettings] = useState<SchedulerSettings | null>(null);
    const [tasks, setTasks] = useState<ScheduledTask[]>([]);
    const [isSaving, setIsSaving] = useState(false);
    const [nextRunCountdown, setNextRunCountdown] = useState<string>('');
    const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);

    const [newTaskName, setNewTaskName] = useState('');
    const [newTaskType, setNewTaskType] = useState('restart');
    const [cronSchedule, setCronSchedule] = useState('0 */6 * * *');
    const [customCron, setCustomCron] = useState('');
    const [preWarning, setPreWarning] = useState(5);
    const [customCommand, setCustomCommand] = useState('');
    const [announcementMsg, setAnnouncementMsg] = useState('');

    const [taskToDelete, setTaskToDelete] = useState<number | null>(null);
    const [editingTaskId, setEditingTaskId] = useState<number | null>(null);

    useEffect(() => {
        getAllServers().then(list => {
            setServers(list);
            if (list.length > 0 && !selectedServerId) {
                setSelectedServerId(list[0].id);
            }
        }).catch(console.error);
    }, [setServers]);

    useEffect(() => {
        if (!selectedServerId) return;
        fetchSettings();
        fetchTasks();
    }, [selectedServerId]);

    useEffect(() => {
        if (!isTaskModalOpen) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setIsTaskModalOpen(false);
                setEditingTaskId(null);
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [isTaskModalOpen]);

    const fetchSettings = async () => {
        if (!selectedServerId) return;
        try {
            const data = await getSchedulerSettings(selectedServerId);
            const normalized: SchedulerSettings = {
                serverId: selectedServerId,
                mode: data?.mode || 'disabled',
                basicIntervalHours: data?.basicIntervalHours ?? 6,
                basicWarningMinutes: data?.basicWarningMinutes || '30,10,5,1',
                nextRunBasic: data?.nextRunBasic ?? null,
                advancedTime: data?.advancedTime || '06:00',
                advancedDays: (data?.advancedDays && data.advancedDays.trim() !== '') ? data.advancedDays : '0,1,2,3,4,5,6',
                advancedWarningMinutes: data?.advancedWarningMinutes || '30,15,10,5,1',
                advancedShutdown: data?.advancedShutdown ?? false,
                advancedBackup: data?.advancedBackup ?? false,
                advancedUpdate: data?.advancedUpdate ?? false,
                advancedRestart: data?.advancedRestart ?? false,
                advancedDinoWipe: data?.advancedDinoWipe ?? false,
                watchdogEnabled: data?.watchdogEnabled ?? false,
            };
            setSettings(normalized);
        } catch (error) {
            console.error('Failed to fetch settings:', error);
            toast.error(t('scheduler.loadFailed', 'Failed to load scheduler settings'));
            setSettings({
                serverId: selectedServerId,
                mode: 'disabled',
                basicIntervalHours: 6,
                basicWarningMinutes: '30,10,5,1',
                nextRunBasic: null,
                advancedTime: '06:00',
                advancedDays: '0,1,2,3,4,5,6',
                advancedWarningMinutes: '30,15,10,5,1',
                advancedShutdown: false,
                advancedBackup: false,
                advancedUpdate: false,
                advancedRestart: false,
                advancedDinoWipe: false,
                watchdogEnabled: false,
            });
        }
    };

    const fetchTasks = async () => {
        if (!selectedServerId) return;
        try {
            const data = await getScheduledTasks(selectedServerId);
            setTasks(data);
        } catch (error) {
            console.error('Failed to fetch tasks:', error);
            toast.error(t('scheduler.loadTasksFailed', 'Failed to load scheduled tasks'));
            setTasks([]);
        }
    };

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
        const interval = setInterval(() => {
            if (settings?.mode === 'basic') {
                if (settings.nextRunBasic) {
                    updateCountdown(settings.nextRunBasic);
                } else {
                    const fallback = calculateNextBasicRun(settings.basicIntervalHours);
                    updateCountdown(fallback.toISOString());
                }
            } else if (settings?.mode === 'advanced') {
                const next = calculateNextAdvancedRun();
                if (next) updateCountdown(next.toISOString());
                else setNextRunCountdown(t('scheduler.notScheduled'));
            } else {
                setNextRunCountdown(t('scheduler.notScheduled'));
            }
        }, 1000);
        return () => clearInterval(interval);
    }, [settings]);

    const updateCountdown = (targetIso: string) => {
        const now = new Date().getTime();
        const target = new Date(targetIso).getTime();
        const distance = target - now;
        if (distance < 0) {
            setNextRunCountdown(t('scheduler.pending'));
            return;
        }
        const days = Math.floor(distance / (1000 * 60 * 60 * 24));
        const hours = Math.floor((distance % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
        const minutes = Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60));
        const seconds = Math.floor((distance % (1000 * 60)) / 1000);
        setNextRunCountdown(`${days.toString().padStart(2, '0')}:${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`);
    };

    const calculateNextAdvancedRun = () => {
        if (!settings?.advancedTime) return null;
        const hasStep = settings.advancedShutdown || settings.advancedBackup || settings.advancedUpdate || settings.advancedRestart || settings.advancedDinoWipe;
        if (!hasStep) return null;
        const [hour, minute] = settings.advancedTime.split(':').map(Number);
        const rawDays = settings.advancedDays?.trim();
        const enabledDays = rawDays && rawDays.length > 0 ? rawDays.split(',').map(Number) : [0, 1, 2, 3, 4, 5, 6];
        const now = new Date();
        for (let i = 0; i < 14; i++) {
            const checkDate = new Date();
            checkDate.setDate(now.getDate() + i);
            checkDate.setHours(hour, minute, 0, 0);
            if (checkDate.getTime() <= now.getTime()) continue;
            if (enabledDays.includes(checkDate.getDay())) return checkDate;
        }
        return null;
    };

    const handleSave = async (newSettings: SchedulerSettings) => {
        setIsSaving(true);
        try {
            await saveSchedulerSettings(newSettings);
            await fetchSettings();
            toast.success(t('scheduler.saveSuccess'));
        } catch {
            toast.error(t('scheduler.saveFailed'));
        } finally {
            setIsSaving(false);
        }
    };

    const toggleDay = (dayIndex: number) => {
        if (!settings) return;
        const currentDays = settings.advancedDays ? settings.advancedDays.split(',').map(Number) : [];
        const newDays = currentDays.includes(dayIndex)
            ? currentDays.filter(d => d !== dayIndex)
            : [...currentDays, dayIndex].sort();
        handleSave({ ...settings, advancedDays: newDays.join(',') });
    };

    const resetTaskForm = () => {
        setEditingTaskId(null);
        setNewTaskName('');
        setNewTaskType('restart');
        setCronSchedule('0 */6 * * *');
        setCustomCron('');
        setPreWarning(5);
        setCustomCommand('');
        setAnnouncementMsg('');
    };

    const handleCreateTask = async () => {
        if (!selectedServerId) return;
        const cron = cronSchedule === 'custom' ? customCron : cronSchedule;
        if (!cron) {
            toast.error(t('scheduler.invalidSchedule'));
            return;
        }

        try {
            await createScheduledTask(
                selectedServerId,
                newTaskName || null,
                newTaskType,
                cron,
                newTaskType === 'rcon-command' ? customCommand : null,
                announcementMsg.trim() ? announcementMsg.trim() : null,
                preWarning
            );
            if (editingTaskId !== null) {
                await deleteScheduledTask(editingTaskId);
            }
            toast.success(editingTaskId !== null ? t('scheduler.taskUpdated', 'Task updated') : t('scheduler.taskCreated'));
            setIsTaskModalOpen(false);
            resetTaskForm();
            fetchTasks();
        } catch (error) {
            toast.error(t('scheduler.createFailed', { error: String(error) }));
        }
    };

    const handleDeleteClick = (taskId: number) => {
        setTaskToDelete(taskId);
    };

    const confirmDeleteTask = async () => {
        if (!taskToDelete) return;
        try {
            await deleteScheduledTask(taskToDelete);
            toast.success(t('scheduler.taskDeleted'));
            fetchTasks();
        } catch (error) {
            toast.error(t('scheduler.deleteFailed', { error: String(error) }));
        } finally {
            setTaskToDelete(null);
        }
    };

    const handleToggleTask = async (taskId: number, current: boolean) => {
        try {
            await toggleScheduledTask(taskId, !current);
            fetchTasks();
        } catch {
            toast.error(t('scheduler.toggleFailed'));
        }
    };

    const handleEditTask = (task: ScheduledTask) => {
        setEditingTaskId(task.id);
        setNewTaskName(task.taskName || '');
        setNewTaskType(task.taskType);
        const presetCrons = ['0 */1 * * *', '0 */3 * * *', '0 */6 * * *', '0 */12 * * *', '0 4 * * *', '@online'];
        if (presetCrons.includes(task.cronExpression)) {
            setCronSchedule(task.cronExpression);
            setCustomCron('');
        } else {
            setCronSchedule('custom');
            setCustomCron(task.cronExpression);
        }
        setCustomCommand(task.command || '');
        setAnnouncementMsg(task.message || '');
        setPreWarning(task.preWarningMinutes || 0);
        setIsTaskModalOpen(true);
    };

    const theme = getEngineTheme('ASA');

    if (servers.length === 0) {
        return (
            <div className="space-y-6 pb-16">
                <PageHeader
                    title={t('scheduler.title')}
                    subtitle={t('scheduler.subtitle')}
                    icon={Calendar}
                    engine="ASA"
                />

                <div className="border border-dashed border-[var(--border)] rounded-xl p-12 text-center bg-[var(--surface)]">
                    <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto mb-3" strokeWidth={1.5} />
                    <h3 className="text-base font-medium text-[var(--text-primary)] mb-1.5">{t('scheduler.noServers', 'No servers found')}</h3>
                    <p className="text-[var(--text-secondary)] text-sm max-w-md mx-auto">
                        {t('scheduler.noServersDesc', 'Create a server in Server Manager first to configure scheduled tasks')}
                    </p>
                </div>
            </div>
        );
    }

    if (!settings) {
        return <div className="p-10 text-center text-sm text-[var(--text-muted)]">{t('common.loading', 'Loading')}</div>;
    }

    const daysOfWeek = [
        { label: t('scheduler.days.sunday', 'Sunday'), value: 0 },
        { label: t('scheduler.days.monday', 'Monday'), value: 1 },
        { label: t('scheduler.days.tuesday', 'Tuesday'), value: 2 },
        { label: t('scheduler.days.wednesday', 'Wednesday'), value: 3 },
        { label: t('scheduler.days.thursday', 'Thursday'), value: 4 },
        { label: t('scheduler.days.friday', 'Friday'), value: 5 },
        { label: t('scheduler.days.saturday', 'Saturday'), value: 6 },
    ];

    const describeCron = (cron: string): string => {
        if (!cron || cron.trim() === '') return t('scheduler.cron.empty', 'Type a custom expression or pick a preset');
        const trimmed = cron.trim();

        if (trimmed === '@online') return t('scheduler.cron.online', 'Runs when the server starts');
        if (trimmed === '* * * * *') return t('scheduler.cron.everyMinute', 'Runs every minute');
        if (trimmed === '*/5 * * * *') return t('scheduler.cron.everyNMinutes', { n: 5, defaultValue: 'Runs every {{n}} minutes' });
        if (trimmed === '*/15 * * * *') return t('scheduler.cron.everyNMinutes', { n: 15, defaultValue: 'Runs every {{n}} minutes' });
        if (trimmed === '*/30 * * * *') return t('scheduler.cron.everyNMinutes', { n: 30, defaultValue: 'Runs every {{n}} minutes' });
        if (trimmed === '0 * * * *') return t('scheduler.cron.everyHour', 'Runs every hour at minute 0');
        if (trimmed === '0 */2 * * *') return t('scheduler.cron.everyNHours', { n: 2, minute: 0, defaultValue: 'Runs every {{n}} hours at minute {{minute}}' });
        if (trimmed === '0 */3 * * *') return t('scheduler.cron.everyNHours', { n: 3, minute: 0, defaultValue: 'Runs every {{n}} hours at minute {{minute}}' });
        if (trimmed === '0 */4 * * *') return t('scheduler.cron.everyNHours', { n: 4, minute: 0, defaultValue: 'Runs every {{n}} hours at minute {{minute}}' });
        if (trimmed === '0 */6 * * *') return t('scheduler.cron.everyNHours', { n: 6, minute: 0, defaultValue: 'Runs every {{n}} hours at minute {{minute}}' });
        if (trimmed === '0 */12 * * *') return t('scheduler.cron.everyNHours', { n: 12, minute: 0, defaultValue: 'Runs every {{n}} hours at minute {{minute}}' });
        if (trimmed === '0 0 * * *') return t('scheduler.cron.midnight', 'Runs every day at 00:00');

        const parts = trimmed.split(/\s+/);
        if (parts.length === 5) {
            const [min, hr, dom, m, dow] = parts;
            const days = [
                t('scheduler.days.sunday', 'Sunday'), t('scheduler.days.monday', 'Monday'), t('scheduler.days.tuesday', 'Tuesday'),
                t('scheduler.days.wednesday', 'Wednesday'), t('scheduler.days.thursday', 'Thursday'), t('scheduler.days.friday', 'Friday'),
                t('scheduler.days.saturday', 'Saturday'),
            ];

            if (min.startsWith('*/') && hr === '*' && (dom === '*' || dom === '0') && (m === '*' || m === '0') && (dow === '*' || dow === '0')) {
                return t('scheduler.cron.everyNMinutes', { n: min.replace('*/', ''), defaultValue: 'Runs every {{n}} minutes' });
            }

            if (hr.startsWith('*/') && (dom === '*' || dom === '0') && (m === '*' || m === '0') && (dow === '*' || dow === '0')) {
                const mStr = min === '*' ? '0' : min;
                return t('scheduler.cron.everyNHours', { n: hr.replace('*/', ''), minute: mStr, defaultValue: 'Runs every {{n}} hours at minute {{minute}}' });
            }

            let timeStr = '';
            if (!isNaN(Number(hr)) && !isNaN(Number(min))) {
                const hNum = Number(hr);
                const mNum = Number(min);
                const ampm = hNum >= 12 ? 'PM' : 'AM';
                const displayH = hNum % 12 === 0 ? 12 : hNum % 12;
                const displayM = mNum < 10 ? `0${mNum}` : `${mNum}`;
                timeStr = `${displayH}:${displayM} ${ampm}`;
            } else if (hr === '*' && !isNaN(Number(min))) {
                timeStr = t('scheduler.cron.atMinuteEveryHour', { minute: min, defaultValue: 'at minute {{minute}} of every hour' });
            }

            if (timeStr && (dom === '*' || dom === '0') && (m === '*' || m === '0') && (dow === '*' || dow === '0')) {
                return t('scheduler.cron.dailyAt', { time: timeStr, defaultValue: 'Runs daily at {{time}}' });
            }

            if (timeStr && (dom === '*' || dom === '0') && (m === '*' || m === '0') && !isNaN(Number(dow))) {
                const dayName = days[Number(dow) % 7] || t('scheduler.cron.dayN', { n: dow, defaultValue: 'Day {{n}}' });
                return t('scheduler.cron.weeklyAt', { day: dayName, time: timeStr, defaultValue: 'Runs every {{day}} at {{time}}' });
            }

            if (timeStr && !isNaN(Number(dom)) && Number(dom) > 0 && (m === '*' || m === '0') && (dow === '*' || dow === '0')) {
                return t('scheduler.cron.monthlyAt', { day: dom, time: timeStr, defaultValue: 'Runs on day {{day}} of every month at {{time}}' });
            }
        }

        return t('scheduler.cron.custom', { expr: trimmed, defaultValue: 'Custom schedule: "{{expr}}"' });
    };

    const applyStandard6hPreset = () => {
        if (!settings) return;
        handleSave({
            ...settings,
            mode: 'basic',
            basicIntervalHours: 6,
            basicWarningMinutes: '15,10,5,1',
        });
        toast.success(t('scheduler.presetApplied', 'Applied 6-hour maintenance loop'));
    };

    const applyDailyMaintenancePreset = () => {
        if (!settings) return;
        handleSave({
            ...settings,
            mode: 'advanced',
            advancedTime: '03:00',
            advancedDays: '0,1,2,3,4,5,6',
            advancedWarningMinutes: '15,10,5,1',
            advancedShutdown: true,
            advancedBackup: true,
            advancedUpdate: true,
            advancedRestart: true,
            advancedDinoWipe: true,
        });
        toast.success(t('scheduler.presetAppliedDaily', 'Applied daily 03:00 maintenance chain'));
    };

    const applyHourlyDinoWipeTask = async () => {
        if (!selectedServerId) return;
        try {
            await createScheduledTask(
                selectedServerId,
                t('scheduler.ui.hourlyDinoWipe', 'Hourly wild dino wipe'),
                'destroy-wild-dinos',
                '0 * * * *',
                null,
                null,
                0
            );
            toast.success(t('scheduler.taskCreated', 'Created hourly dino wipe task'));
            fetchTasks();
        } catch {
            toast.error(t('scheduler.ui.createTaskFailed', 'Failed to create task'));
        }
    };

    const apply3hSaveWorldTask = async () => {
        if (!selectedServerId) return;
        try {
            await createScheduledTask(
                selectedServerId,
                t('scheduler.ui.saveSnapshotTaskName', '3-hour world save snapshot'),
                'save-world',
                '0 */3 * * *',
                null,
                null,
                0
            );
            toast.success(t('scheduler.taskCreated', 'Created 3-hour world save task'));
            fetchTasks();
        } catch {
            toast.error(t('scheduler.ui.createTaskFailed', 'Failed to create task'));
        }
    };

    const selectedSrv = servers.find(s => s.id === selectedServerId) || activeServer;

    const executionSteps = [
        {
            id: 'step-backup-checkbox',
            index: 1,
            checked: Boolean(settings.advancedBackup),
            onChange: (checked: boolean) => setSettings({ ...settings, advancedBackup: checked }),
            title: t('scheduler.backupServer', 'Backup server'),
            desc: t('scheduler.backupServerDesc', 'Create a verified backup (runs before shutdown when online, or directly offline)'),
        },
        {
            id: 'step-shutdown-checkbox',
            index: 2,
            checked: Boolean(settings.advancedShutdown),
            onChange: (checked: boolean) => setSettings({ ...settings, advancedShutdown: checked }),
            title: t('scheduler.stopServer'),
            desc: t('scheduler.stopServerDesc'),
            destructive: true,
        },
        {
            id: 'step-update-checkbox',
            index: 3,
            checked: Boolean(settings.advancedUpdate),
            onChange: (checked: boolean) => setSettings({ ...settings, advancedUpdate: checked }),
            title: t('scheduler.updateServer'),
            desc: t('scheduler.updateServerDesc'),
        },
        {
            id: 'step-restart-checkbox',
            index: 4,
            checked: Boolean(settings.advancedRestart),
            onChange: (checked: boolean) => setSettings({ ...settings, advancedRestart: checked }),
            title: t('scheduler.startServer'),
            desc: t('scheduler.startServerDesc'),
        },
        {
            id: 'step-dinowipe-checkbox',
            index: 5,
            checked: Boolean(settings.advancedDinoWipe),
            onChange: (checked: boolean) => setSettings({ ...settings, advancedDinoWipe: checked }),
            title: t('scheduler.destroyDinos'),
            desc: t('scheduler.destroyDinosDesc'),
        },
    ];

    const recipes = [
        {
            onClick: applyStandard6hPreset,
            icon: RefreshCw,
            title: t('scheduler.ui.recipe6h', '6-hour maintenance loop'),
            desc: t('scheduler.ui.recipe6hDesc', 'Restarts every 6h with 15m, 10m, 5m, 1m warnings and RCON SaveWorld'),
        },
        {
            onClick: applyDailyMaintenancePreset,
            icon: Shield,
            title: t('scheduler.ui.recipeDaily', 'Daily 03:00 pipeline'),
            desc: t('scheduler.ui.recipeDailyDesc', 'SaveWorld → Backup → Stop → SteamCMD update → Dino wipe'),
        },
        {
            onClick: applyHourlyDinoWipeTask,
            icon: Zap,
            title: t('scheduler.ui.hourlyDinoWipe', 'Hourly wild dino wipe'),
            desc: t('scheduler.ui.recipeDinoDesc', 'Runs DestroyWildDinos via RCON every hour at minute 0'),
        },
        {
            onClick: apply3hSaveWorldTask,
            icon: Save,
            title: t('scheduler.ui.recipeSave', '3-hour save snapshot'),
            desc: t('scheduler.ui.recipeSaveDesc', 'Issues RCON SaveWorld every 3 hours to prevent data loss'),
        },
    ];

    return (
        <div className="space-y-6 pb-16 relative">
            <PageHeader
                title={t('scheduler.title')}
                subtitle={t('scheduler.subtitle')}
                icon={Calendar}
                engine="ASA"
                meta={
                    selectedSrv ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[6px] bg-[var(--bg-deep)] border border-[var(--border)] text-xs font-mono tabular-nums text-[var(--text-secondary)]">
                            #{selectedSrv.id} · {t('common.port', 'Port')} {selectedSrv.ports?.gamePort || 7777}
                        </span>
                    ) : undefined
                }
                actions={(
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={() => navigate('/settings?tab=notifications')}
                            className={cn(
                                'inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-[var(--border)] bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-hover)] text-xs font-medium text-[var(--text-primary)] transition-colors duration-150 cursor-pointer shrink-0',
                                theme.focusRing
                            )}
                        >
                            <Bell className="w-4 h-4 text-[var(--text-secondary)]" strokeWidth={1.5} />
                            <span>{t('scheduler.remindersButton', 'Reminders and OS alerts')}</span>
                        </button>
                        {servers.length > 0 && (
                            <ServerSelect
                                value={selectedServerId}
                                onChange={setSelectedServerId}
                                accentColor="sky"
                                className="w-56"
                            />
                        )}
                    </div>
                )}
            />

            {/* Routines: chained steps for opening hours, maintenance and events */}
            <RoutinesPanel serverId={selectedServerId} />

            {/* Quick preset automation recipes */}
            <section className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between flex-wrap gap-2">
                    <h2 className="text-base font-medium text-[var(--text-primary)]">
                        {t('scheduler.ui.recipesTitle', 'Automation presets')}
                    </h2>
                    <span className="text-xs text-[var(--text-muted)]">
                        {t('scheduler.ui.recipesDesc', 'Apply a template immediately')}
                    </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    {recipes.map(recipe => {
                        const Icon = recipe.icon;
                        return (
                            <button
                                key={recipe.title}
                                type="button"
                                onClick={recipe.onClick}
                                className={cn(
                                    'flex flex-col text-left p-4 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-xl transition-colors duration-150 cursor-pointer',
                                    theme.focusRing
                                )}
                            >
                                <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)] mb-1.5">
                                    <Icon className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                    <span>{recipe.title}</span>
                                </div>
                                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{recipe.desc}</p>
                            </button>
                        );
                    })}
                </div>
            </section>

            {/* Scheduler engine mode selector + live countdown focal strip */}
            <section className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                        <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', settings.mode === 'disabled' ? 'bg-[var(--text-muted)]' : theme.dot)} />
                        <h2 className="text-base font-medium text-[var(--text-primary)]">
                            {t('scheduler.ui.engineStatus', 'Scheduler mode')}
                        </h2>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)]">
                        {t('scheduler.ui.engineStatusDesc', 'Choose disabled, basic restart loop, or advanced maintenance pipeline')}
                    </p>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                    <div className="text-left sm:text-right">
                        <div className="text-xs text-[var(--text-muted)]">{t('scheduler.nextRun', 'Next run')}</div>
                        <div className={cn('text-lg font-mono tabular-nums font-medium leading-tight mt-0.5', settings.mode === 'disabled' ? 'text-[var(--text-muted)]' : theme.accentText)}>
                            {nextRunCountdown || t('scheduler.notScheduled')}
                        </div>
                    </div>

                    <div className="inline-flex flex-wrap items-center gap-1 bg-[var(--bg-deep)] p-1 rounded-[10px] border border-[var(--border)] shrink-0">
                        <button
                            type="button"
                            onClick={() => handleSave({ ...settings, mode: 'disabled' })}
                            className={cn(
                                'h-8 px-3 rounded-[6px] text-xs font-medium transition-colors duration-150 flex items-center gap-1.5 border cursor-pointer',
                                settings.mode === 'disabled'
                                    ? 'bg-rose-500/12 text-rose-600 dark:text-[#e5484d] border-rose-500/30'
                                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]',
                                theme.focusRing
                            )}
                        >
                            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                            <span>{t('scheduler.ui.modeDisabled', 'Disabled')}</span>
                        </button>

                        <button
                            type="button"
                            onClick={() => handleSave({ ...settings, mode: 'basic' })}
                            className={cn(
                                'h-8 px-3 rounded-[6px] text-xs font-medium transition-colors duration-150 flex items-center gap-1.5 border cursor-pointer',
                                settings.mode === 'basic'
                                    ? theme.activeRow
                                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]',
                                theme.focusRing
                            )}
                        >
                            <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                            <span>{t('scheduler.ui.modeBasic', 'Basic loop')}</span>
                        </button>

                        <button
                            type="button"
                            onClick={() => handleSave({ ...settings, mode: 'advanced' })}
                            className={cn(
                                'h-8 px-3 rounded-[6px] text-xs font-medium transition-colors duration-150 flex items-center gap-1.5 border cursor-pointer',
                                settings.mode === 'advanced'
                                    ? theme.activeRow
                                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]',
                                theme.focusRing
                            )}
                        >
                            <Zap className="w-3.5 h-3.5" strokeWidth={1.5} />
                            <span>{t('scheduler.ui.modeAdvanced', 'Advanced pipeline')}</span>
                        </button>
                    </div>
                </div>
            </section>

            {/* Basic Schedule Section */}
            <section className={cn(
                'border rounded-xl p-5 transition-colors duration-150 relative z-10 bg-[var(--surface)]',
                settings.mode === 'basic' ? theme.accentBorder : 'border-[var(--border)]'
            )}>
                <div className="flex items-center justify-between gap-3 mb-2">
                    <h2 className={cn('text-base font-medium', settings.mode === 'basic' ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]')}>
                        {t('scheduler.basicTitle')}
                    </h2>
                    {settings.mode === 'basic' ? (
                        <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-0.5 rounded-[6px] border', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                            <span className={cn('w-1.5 h-1.5 rounded-full', theme.dot)} />
                            <span>{t('scheduler.ui.activeUpper', 'Active')}</span>
                        </span>
                    ) : (
                        <span className="text-xs font-mono text-[var(--text-muted)] bg-[var(--bg-deep)] px-2.5 py-0.5 rounded-[6px] border border-[var(--border)]">
                            {t('scheduler.ui.inactiveUpper', 'Inactive')}
                        </span>
                    )}
                </div>
                <p className="text-[var(--text-secondary)] text-sm mb-4">{t('scheduler.basicDesc')}</p>
                <div className="space-y-4">
                    <div className="text-xs text-[var(--text-secondary)]">
                        <span className="text-[var(--text-muted)]">{t('scheduler.warningSequence')}</span> {t('scheduler.warningMessage')}
                        <span className="text-[var(--text-primary)] font-mono tabular-nums mx-1">{settings.basicWarningMinutes}</span>
                        {t('scheduler.warningSuffix')}
                    </div>
                    <div className="flex items-center gap-3 flex-wrap">
                        <CustomDropdown
                            options={[1, 2, 3, 4, 6, 8, 12, 24].map(h => ({
                                value: h,
                                label: t('scheduler.ui.hoursLabel', { count: h, defaultValue: `${h} ${h === 1 ? 'hour' : 'hours'}` }),
                                desc: t('scheduler.ui.restartsEvery', { count: h, defaultValue: `Restarts every ${h} ${h === 1 ? 'hour' : 'hours'}` }),
                                icon: Clock,
                            }))}
                            value={settings.basicIntervalHours}
                            onChange={(val) => setSettings({ ...settings, basicIntervalHours: Number(val) })}
                            className="w-44"
                        />
                        <button
                            type="button"
                            onClick={() => handleSave({ ...settings, mode: 'basic' })}
                            className={cn(
                                'h-9 px-4 rounded-lg text-xs font-medium transition-colors duration-150 flex items-center gap-2 cursor-pointer',
                                settings.mode === 'basic'
                                    ? theme.primaryButton
                                    : 'bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)]',
                                theme.focusRing
                            )}
                        >
                            <Save className="w-4 h-4" strokeWidth={1.5} />
                            <span>{settings.mode === 'basic' ? t('common.saveChanges', 'Save changes') : t('scheduler.enableBasic', 'Enable basic mode')}</span>
                        </button>
                        {settings.mode === 'basic' && (
                            <button
                                type="button"
                                onClick={() => handleSave({ ...settings, mode: 'disabled' })}
                                className="h-9 px-4 bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-[#e5484d] border border-rose-500/25 rounded-lg text-xs font-medium transition-colors duration-150 flex items-center gap-2 cursor-pointer"
                            >
                                <X className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('scheduler.ui.disableBasic', 'Disable basic schedule')}</span>
                            </button>
                        )}
                        <div className={cn('sm:ml-auto text-xs font-mono tabular-nums', settings.mode === 'basic' ? theme.accentText : 'text-[var(--text-muted)]')}>
                            {settings.mode === 'basic' && settings.nextRunBasic
                                ? t('scheduler.nextShutdown', { time: nextRunCountdown })
                                : t('scheduler.nextShutdownNone')}
                        </div>
                    </div>
                </div>
            </section>

            {/* Advanced Schedule Section */}
            <section className={cn(
                'border rounded-xl p-5 transition-colors duration-150 bg-[var(--surface)]',
                settings.mode === 'advanced' ? theme.accentBorder : 'border-[var(--border)]'
            )}>
                <div className="flex items-center justify-between gap-3 mb-5">
                    <div className="space-y-0.5">
                        <h2 className={cn('text-base font-medium', settings.mode === 'advanced' ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]')}>
                            {t('scheduler.advancedTitle')}
                        </h2>
                        <p className="text-[var(--text-secondary)] text-xs">{t('scheduler.advancedDesc')}</p>
                    </div>
                    {settings.mode === 'advanced' ? (
                        <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium border px-2.5 py-0.5 rounded-[6px] shrink-0', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                            <span className={cn('w-1.5 h-1.5 rounded-full', theme.dot)} />
                            <span>{t('common.active')}</span>
                        </span>
                    ) : (
                        <span className="text-xs font-mono text-[var(--text-muted)] bg-[var(--bg-deep)] px-2.5 py-0.5 rounded-[6px] border border-[var(--border)] shrink-0">
                            {t('scheduler.ui.inactiveUpper', 'Inactive')}
                        </span>
                    )}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    {/* Left Column: Trigger Configuration */}
                    <div className="lg:col-span-5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl p-5 space-y-5">
                        <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                            <Clock className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                            <span>{t('scheduler.triggerEvents')}</span>
                        </h3>

                        <div className="space-y-4">
                            <div>
                                <label htmlFor="advanced-shutdown-time" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                    {t('scheduler.shutdownTime')}
                                </label>
                                <input
                                    id="advanced-shutdown-time"
                                    type="time"
                                    value={settings.advancedTime || '06:00'}
                                    onChange={(e) => setSettings({ ...settings, advancedTime: e.target.value })}
                                    className="bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 h-10 text-[var(--text-primary)] text-base font-mono tabular-nums focus:border-[var(--border-hover)] focus:outline-none w-full"
                                />
                            </div>

                            <div>
                                <span className="block text-xs font-medium text-[var(--text-secondary)] mb-2">{t('scheduler.activeDays')}</span>
                                <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('scheduler.activeDays', 'Active days')}>
                                    {daysOfWeek.map((day) => {
                                        const isChecked = settings.advancedDays?.split(',').map(Number).includes(day.value);
                                        return (
                                            <button
                                                key={day.value}
                                                type="button"
                                                onClick={() => toggleDay(day.value)}
                                                aria-pressed={isChecked}
                                                aria-label={day.label}
                                                className={cn(
                                                    'min-w-11 h-8 px-2 rounded-lg text-xs font-medium transition-colors duration-150 border cursor-pointer',
                                                    isChecked
                                                        ? theme.primaryButton
                                                        : 'bg-[var(--surface)] text-[var(--text-secondary)] border-[var(--border)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]',
                                                    theme.focusRing
                                                )}
                                            >
                                                {day.label.slice(0, 3)}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            <div className="pt-4 border-t border-[var(--border)]">
                                <label htmlFor="advanced-warning-sequence" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                    {t('scheduler.warningSequence')}
                                </label>
                                <div className="relative">
                                    <MessageSquare className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                    <input
                                        id="advanced-warning-sequence"
                                        type="text"
                                        value={settings.advancedWarningMinutes || ''}
                                        onChange={(e) => setSettings({ ...settings, advancedWarningMinutes: e.target.value })}
                                        placeholder="10,5,3,1"
                                        className="w-full h-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg pl-9 pr-3 text-[var(--text-primary)] text-xs focus:border-[var(--border-hover)] focus:outline-none font-mono tabular-nums placeholder:text-[var(--text-muted)]"
                                    />
                                </div>
                                <p className="text-xs text-[var(--text-muted)] mt-1.5">
                                    {t('scheduler.ui.warningHint', 'Comma-separated minutes before shutdown to warn players')}
                                </p>
                            </div>
                        </div>
                    </div>

                    {/* Right Column: Sequential Execution Rail */}
                    <div className="lg:col-span-7 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                            <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                                <Activity className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                <span>{t('scheduler.executionChain')}</span>
                            </h3>
                            <span className="text-xs font-mono text-[var(--text-muted)]">
                                {t('scheduler.sequentialExecution')}
                            </span>
                        </div>

                        <div className="space-y-2">
                            {executionSteps.map((step, i) => {
                                const nextChecked = executionSteps[i + 1]?.checked;
                                return (
                                    <div key={step.id} className="relative">
                                        {i < executionSteps.length - 1 && (
                                            <div
                                                aria-hidden="true"
                                                className={cn(
                                                    'absolute left-6 top-12 bottom-[-8px] w-px',
                                                    step.checked && nextChecked ? theme.accentBg : 'bg-[var(--border)]'
                                                )}
                                            />
                                        )}
                                        <label
                                            className={cn(
                                                'flex items-start gap-4 p-4 rounded-xl border transition-colors duration-150 cursor-pointer relative',
                                                step.checked
                                                    ? step.destructive
                                                        ? 'bg-rose-500/8 border-rose-500/30'
                                                        : theme.activeRow
                                                    : 'bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)]'
                                            )}
                                        >
                                            <span
                                                className={cn(
                                                    'w-6 h-6 rounded-[6px] flex items-center justify-center border text-xs font-mono tabular-nums shrink-0 mt-0.5',
                                                    step.checked
                                                        ? step.destructive
                                                            ? 'bg-rose-500/15 border-rose-500/40 text-rose-600 dark:text-[#e5484d]'
                                                            : cn(theme.accentSoftBg, theme.accentBorder, theme.accentText)
                                                        : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                                                )}
                                            >
                                                {step.index}
                                            </span>
                                            <div className="flex-1 min-w-0">
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className={cn('font-medium text-sm', step.checked ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]')}>
                                                        {step.title}
                                                    </span>
                                                    <input
                                                        id={step.id}
                                                        type="checkbox"
                                                        checked={step.checked}
                                                        onChange={(e) => step.onChange(e.target.checked)}
                                                        className="sr-only"
                                                    />
                                                    {step.checked && (
                                                        <CheckCircle
                                                            className={cn('w-4 h-4 shrink-0', step.destructive ? 'text-[#e5484d]' : theme.accentText)}
                                                            strokeWidth={1.5}
                                                        />
                                                    )}
                                                </div>
                                                <p className="text-xs text-[var(--text-muted)] mt-0.5">{step.desc}</p>
                                            </div>
                                        </label>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </div>

                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between pt-5 mt-6 border-t border-[var(--border)] gap-4">
                    <div className="flex items-center gap-2 text-xs">
                        <span className="text-[var(--text-muted)]">{t('scheduler.status')}:</span>
                        <span
                            className={cn(
                                'font-mono tabular-nums font-medium px-2.5 py-1 rounded-[6px] border',
                                settings.mode === 'advanced'
                                    ? cn(theme.accentSoftBg, theme.accentBorder, theme.accentText)
                                    : 'text-[var(--text-muted)] bg-[var(--bg-deep)] border-[var(--border)]'
                            )}
                        >
                            {settings.mode === 'advanced'
                                ? `${t('scheduler.nextRun')}: ${nextRunCountdown}`
                                : t('common.inactive', 'Inactive')}
                        </span>
                    </div>
                    <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                        <button
                            type="button"
                            onClick={() => handleSave(settings)}
                            disabled={isSaving}
                            className={cn(
                                'h-9 px-4 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] text-[var(--text-primary)] rounded-lg font-medium transition-colors duration-150 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 text-xs cursor-pointer',
                                theme.focusRing
                            )}
                        >
                            {isSaving ? <RefreshCw className="w-4 h-4 animate-spin" strokeWidth={1.5} /> : <Save className="w-4 h-4 text-[var(--text-secondary)]" strokeWidth={1.5} />}
                            <span>{isSaving ? t('common.saving', 'Saving') : t('common.saveChanges', 'Save changes')}</span>
                        </button>
                        {settings.mode === 'advanced' ? (
                            <button
                                type="button"
                                onClick={() => handleSave({ ...settings, mode: 'disabled' })}
                                className="h-9 px-4 bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-[#e5484d] border border-rose-500/25 rounded-lg font-medium transition-colors duration-150 flex items-center gap-2 text-xs cursor-pointer"
                            >
                                <X className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('scheduler.ui.disableAdvanced', 'Disable advanced mode')}</span>
                            </button>
                        ) : (
                            <button
                                type="button"
                                onClick={() => handleSave({ ...settings, mode: 'advanced' })}
                                className={cn('h-9 px-4 rounded-lg font-medium transition-colors duration-150 flex items-center gap-2 text-xs cursor-pointer', theme.primaryButton, theme.focusRing)}
                            >
                                <Zap className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('scheduler.ui.enableAdvanced', 'Enable advanced mode')}</span>
                            </button>
                        )}
                    </div>
                </div>
            </section>

            {/* Guardian Watchdog Section */}
            <section className="border border-[var(--border)] rounded-xl p-5 bg-[var(--surface)] space-y-4">
                <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0">
                        <div className={cn(
                            'w-10 h-10 rounded-lg border flex items-center justify-center shrink-0',
                            settings.watchdogEnabled
                                ? cn(theme.accentSoftBg, theme.accentBorder, theme.accentText)
                                : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-muted)]'
                        )}>
                            <Shield className="w-5 h-5" strokeWidth={1.5} />
                        </div>
                        <div className="min-w-0">
                            <h2 className="text-base font-medium text-[var(--text-primary)]">{t('scheduler.ui.watchdogTitle', 'Guardian Watchdog')}</h2>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                {t('scheduler.ui.watchdogDesc', 'Monitors server process status and connectivity, restarting automatically after unexpected crashes')}
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        role="switch"
                        aria-checked={settings.watchdogEnabled}
                        aria-label={t('scheduler.ui.watchdogTitle', 'Guardian Watchdog')}
                        onClick={() => handleSave({ ...settings, watchdogEnabled: !settings.watchdogEnabled })}
                        className={cn(
                            'relative w-10 h-5 rounded-full transition-colors duration-150 shrink-0 cursor-pointer border mt-1',
                            settings.watchdogEnabled ? 'bg-sky-500 border-sky-500' : 'bg-[var(--bg-deep)] border-[var(--border-hover)]',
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

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[var(--bg-deep)] p-4 border border-[var(--border)] rounded-xl text-xs">
                    <div className="space-y-1">
                        <span className="text-[var(--text-muted)] block">{t('scheduler.ui.checkSpeed', 'Check interval')}</span>
                        <span className="text-[var(--text-primary)] font-mono tabular-nums font-medium">{t('scheduler.ui.fifteenSeconds', '15s')}</span>
                    </div>
                    <div className="space-y-1">
                        <span className="text-[var(--text-muted)] block">{t('scheduler.ui.safeGuards', 'Safeguards')}</span>
                        <span className="text-[#4cc38a] font-medium">{t('scheduler.ui.enabledUpper', 'Enabled')}</span>
                    </div>
                    <div className="space-y-1">
                        <span className="text-[var(--text-muted)] block">{t('scheduler.ui.autoRestart', 'Auto-restart')}</span>
                        <span className={cn('font-medium', settings.watchdogEnabled ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]')}>
                            {settings.watchdogEnabled ? t('scheduler.ui.on', 'On') : t('scheduler.ui.off', 'Off')}
                        </span>
                    </div>
                    <div className="space-y-1">
                        <span className="text-[var(--text-muted)] block">{t('scheduler.ui.monitoringService', 'State')}</span>
                        <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                            <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', settings.watchdogEnabled ? 'bg-[#4cc38a]' : 'bg-[var(--text-muted)]')} />
                            <span>{settings.watchdogEnabled ? t('scheduler.ui.activeHeartbeat', 'Monitoring') : t('scheduler.ui.inactiveStandby', 'Standby')}</span>
                        </span>
                    </div>
                </div>
            </section>

            {/* Configured Tasks List */}
            {settings.mode === 'advanced' && (
                <section className="space-y-4 pt-2">
                    <div className="flex items-center justify-between gap-3">
                        <div>
                            <h3 className="text-base font-medium text-[var(--text-primary)]">{t('scheduler.scheduledTasks')}</h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('scheduler.ui.tasksSubtitle', 'Automated server events and RCON cron jobs')}</p>
                        </div>
                        <button
                            type="button"
                            onClick={() => {
                                resetTaskForm();
                                setIsTaskModalOpen(true);
                            }}
                            className={cn('flex items-center gap-2 h-9 px-4 rounded-lg transition-colors duration-150 font-medium text-xs cursor-pointer shrink-0', theme.primaryButton, theme.focusRing)}
                        >
                            <Plus className="w-4 h-4" strokeWidth={1.5} />
                            <span>{t('scheduler.addTask')}</span>
                        </button>
                    </div>

                    {tasks.length === 0 ? (
                        <div className="bg-[var(--surface)] border border-dashed border-[var(--border)] rounded-xl p-10 text-center flex flex-col items-center justify-center gap-3">
                            <Calendar className="w-8 h-8 text-[var(--text-muted)]" strokeWidth={1.5} />
                            <h4 className="text-sm font-medium text-[var(--text-primary)]">{t('scheduler.ui.noTasksTitle', 'No scheduled tasks configured')}</h4>
                            <p className="text-xs text-[var(--text-secondary)] max-w-sm">
                                {t('scheduler.ui.noTasksDesc', 'Add automated restarts, wild dino wipes, RCON broadcasts, or world saves')}
                            </p>
                            <button
                                type="button"
                                onClick={() => {
                                    resetTaskForm();
                                    setIsTaskModalOpen(true);
                                }}
                                className={cn('mt-1 flex items-center gap-2 h-9 px-4 rounded-lg font-medium text-xs transition-colors duration-150 cursor-pointer', theme.primaryButton, theme.focusRing)}
                            >
                                <Plus className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('scheduler.addTask')}</span>
                            </button>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                            {tasks.map(task => {
                                const taskTypeInfo = TASK_TYPES.find(item => item.value === task.taskType) || TASK_TYPES[0];
                                const Icon = taskTypeInfo.icon;
                                const cronHuman = describeCron(task.cronExpression);
                                return (
                                    <div key={task.id} className="bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-xl p-4 transition-colors duration-150 flex flex-col justify-between gap-4">
                                        <div className="space-y-3">
                                            <div className="flex justify-between items-start gap-3">
                                                <div className="flex items-center gap-3 min-w-0">
                                                    <div className="w-9 h-9 rounded-lg shrink-0 border border-[var(--border)] bg-[var(--bg-deep)] flex items-center justify-center">
                                                        <Icon className="w-4 h-4 text-[var(--text-secondary)]" strokeWidth={1.5} />
                                                    </div>
                                                    <div className="min-w-0">
                                                        <h4
                                                            className={cn('font-medium text-sm truncate', task.enabled ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]')}
                                                            title={task.taskName || getTaskTypeLabel(taskTypeInfo.labelKey)}
                                                        >
                                                            {task.taskName || getTaskTypeLabel(taskTypeInfo.labelKey)}
                                                        </h4>
                                                        <div className="text-xs text-[var(--text-muted)] mt-0.5">
                                                            {getTaskTypeLabel(taskTypeInfo.labelKey)}
                                                        </div>
                                                    </div>
                                                </div>
                                                <button
                                                    type="button"
                                                    role="switch"
                                                    aria-checked={task.enabled}
                                                    aria-label={t('scheduler.toggleTask', 'Toggle task')}
                                                    onClick={() => handleToggleTask(task.id, task.enabled)}
                                                    className={cn(
                                                        'w-10 h-5 rounded-full relative transition-colors duration-150 shrink-0 mt-0.5 cursor-pointer border',
                                                        task.enabled ? 'bg-sky-500 border-sky-500' : 'bg-[var(--bg-deep)] border-[var(--border-hover)]',
                                                        theme.focusRing
                                                    )}
                                                >
                                                    <span className={cn('block absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform duration-150', task.enabled ? 'translate-x-5' : 'translate-x-0')} />
                                                </button>
                                            </div>

                                            <div className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg p-3 space-y-1.5">
                                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                                    <span className={cn('font-mono tabular-nums text-xs px-2 py-0.5 rounded-[6px] border inline-flex items-center gap-1', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                                                        {task.cronExpression === '@online' && <Zap className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                                        <span>{task.cronExpression}</span>
                                                    </span>
                                                    {task.preWarningMinutes > 0 && (
                                                        <span className="text-xs font-mono tabular-nums text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/25 px-2 py-0.5 rounded-[6px] shrink-0">
                                                            {t('scheduler.ui.minWarning', { mins: task.preWarningMinutes, defaultValue: `${task.preWarningMinutes}m warning` })}
                                                        </span>
                                                    )}
                                                </div>
                                                <p className="text-xs text-[var(--text-secondary)] flex items-center gap-1.5 leading-snug">
                                                    <Clock className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.5} />
                                                    <span>{cronHuman}</span>
                                                </p>
                                            </div>

                                            {task.message && (
                                                <div className="text-xs text-[var(--text-secondary)] bg-[var(--bg-deep)] p-3 rounded-lg border border-[var(--border)] line-clamp-2 flex items-start gap-2">
                                                    <MessageSquare className="w-4 h-4 shrink-0 text-[var(--text-muted)]" strokeWidth={1.5} />
                                                    <span className="min-w-0">
                                                        <span className="text-[var(--text-primary)] font-medium">{t('scheduler.ui.broadcastLabel', 'Broadcast:')}</span> {task.message}
                                                    </span>
                                                </div>
                                            )}
                                            {task.command && task.taskType === 'rcon-command' && (
                                                <div className="text-xs text-[var(--text-primary)] bg-[var(--bg-deep)] p-3 rounded-lg border border-[var(--border)] font-mono truncate flex items-center gap-2">
                                                    <Terminal className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                                    <span className="truncate">{task.command}</span>
                                                </div>
                                            )}
                                        </div>

                                        <div className="flex items-center justify-between pt-3 border-t border-[var(--border)] gap-2">
                                            <span className="text-xs text-[var(--text-muted)] truncate">
                                                {t('scheduler.lastRun')}:{' '}
                                                <span className="text-[var(--text-secondary)] font-mono tabular-nums">
                                                    {task.lastRun ? new Date(task.lastRun).toLocaleString() : t('common.never', 'Never')}
                                                </span>
                                            </span>
                                            <div className="flex items-center gap-1 shrink-0">
                                                <button
                                                    type="button"
                                                    onClick={() => handleEditTask(task)}
                                                    aria-label={t('common.edit', 'Edit')}
                                                    className="h-8 w-8 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-lg transition-colors duration-150 cursor-pointer"
                                                    title={t('common.edit', 'Edit')}
                                                >
                                                    <Pencil className="w-4 h-4" strokeWidth={1.5} />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleDeleteClick(task.id)}
                                                    aria-label={t('common.delete', 'Delete')}
                                                    className="h-8 w-8 flex items-center justify-center text-[var(--text-muted)] hover:text-[#e5484d] hover:bg-rose-500/10 rounded-lg transition-colors duration-150 cursor-pointer"
                                                    title={t('common.delete', 'Delete')}
                                                >
                                                    <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </section>
            )}

            {/* Add/Edit Task Modal */}
            {isTaskModalOpen && createPortal(
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="modal-title"
                    className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 md:p-6"
                    onClick={(e) => {
                        if (e.target === e.currentTarget) {
                            setIsTaskModalOpen(false);
                            setEditingTaskId(null);
                        }
                    }}
                >
                    <div className="bg-[var(--surface)] border border-[var(--border-hover)] rounded-2xl w-full max-w-4xl overflow-hidden flex flex-col max-h-[90vh]">
                        <div className="px-6 py-4 border-b border-[var(--border)] bg-[var(--bg-deep)] shrink-0 flex items-center justify-between">
                            <div>
                                <h2 id="modal-title" className="text-base font-medium text-[var(--text-primary)]">
                                    {editingTaskId !== null ? t('scheduler.editScheduledTask', 'Edit scheduled task') : t('scheduler.addScheduledTask')}
                                </h2>
                                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                    {editingTaskId !== null
                                        ? t('scheduler.editTaskDesc', 'Modify the task configuration below')
                                        : t('scheduler.addTaskDesc', 'Configure an automated task')}
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => { setIsTaskModalOpen(false); setEditingTaskId(null); }}
                                className="h-8 w-8 flex items-center justify-center hover:bg-[var(--surface-hover)] rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer"
                                aria-label={t('common.close', 'Close')}
                            >
                                <X className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                        </div>

                        <div className="p-6 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-5 theme-scrollbar">
                            <div className="space-y-5 bg-[var(--bg-deep)] p-5 rounded-xl border border-[var(--border)] flex flex-col justify-between">
                                <div className="space-y-4">
                                    <div>
                                        <label htmlFor="new-task-name" className="text-xs font-medium text-[var(--text-secondary)] mb-1.5 flex items-center justify-between">
                                            <span>{t('scheduler.taskName')}</span>
                                            <span className="text-xs text-[var(--text-muted)] font-normal">{t('common.optional')}</span>
                                        </label>
                                        <input
                                            id="new-task-name"
                                            type="text"
                                            value={newTaskName}
                                            onChange={(e) => setNewTaskName(e.target.value)}
                                            placeholder={t('scheduler.taskNamePlaceholder')}
                                            className="w-full h-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] text-sm placeholder:text-[var(--text-muted)]"
                                        />
                                    </div>

                                    <div>
                                        <span className="block text-xs font-medium text-[var(--text-secondary)] mb-2">{t('scheduler.taskType')}</span>
                                        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('scheduler.taskType')}>
                                            {TASK_TYPES.map((type, idx) => {
                                                const Icon = type.icon;
                                                const isLastOdd = idx === TASK_TYPES.length - 1 && TASK_TYPES.length % 2 !== 0;
                                                const active = newTaskType === type.value;
                                                return (
                                                    <button
                                                        key={type.value}
                                                        type="button"
                                                        role="radio"
                                                        aria-checked={active}
                                                        onClick={() => setNewTaskType(type.value)}
                                                        className={cn(
                                                            'flex items-center gap-2.5 p-3 rounded-lg border text-left transition-colors duration-150 cursor-pointer',
                                                            active
                                                                ? theme.activeRow
                                                                : 'bg-[var(--surface)] border-[var(--border)] hover:border-[var(--border-hover)] hover:bg-[var(--surface-hover)]',
                                                            isLastOdd && 'col-span-2',
                                                            theme.focusRing
                                                        )}
                                                    >
                                                        <Icon className={cn('w-4 h-4 shrink-0', active ? theme.accentText : 'text-[var(--text-muted)]')} strokeWidth={1.5} />
                                                        <span className={cn('text-xs font-medium leading-snug', active ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]')}>
                                                            {getTaskTypeLabel(type.labelKey)}
                                                        </span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </div>

                                <div className="p-3 bg-[var(--surface)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-secondary)] flex items-start gap-2 leading-relaxed">
                                    <Info className="w-4 h-4 shrink-0 text-[var(--text-muted)] mt-0.5" strokeWidth={1.5} />
                                    <span>{t('scheduler.ui.taskTypeHint', 'Select a task type to configure standard maintenance or RCON routines')}</span>
                                </div>
                            </div>

                            <div className="space-y-4 bg-[var(--bg-deep)] p-5 rounded-xl border border-[var(--border)]">
                                <div>
                                    <label htmlFor="new-task-schedule" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t('scheduler.schedule')}</label>
                                    <CustomDropdown
                                        options={[
                                            { value: '0 */1 * * *', label: t('scheduler.ui.every1Hour', 'Every 1 hour'), desc: t('scheduler.ui.runsEveryHour', '24 times per day'), icon: Clock },
                                            { value: '0 */3 * * *', label: `${t('scheduler.every')} 3 ${t('scheduler.hours')}`, desc: t('scheduler.ui.runs8xDay', '8 times per day'), icon: Clock },
                                            { value: '0 */6 * * *', label: `${t('scheduler.every')} 6 ${t('scheduler.hours')}`, desc: t('scheduler.ui.runs4xDay', '4 times per day'), icon: Clock },
                                            { value: '0 */12 * * *', label: `${t('scheduler.every')} 12 ${t('scheduler.hours')}`, desc: t('scheduler.ui.runsTwiceDay', 'Twice per day'), icon: Clock },
                                            { value: '0 4 * * *', label: `${t('scheduler.daily')} ${t('scheduler.at')} 04:00`, desc: t('scheduler.ui.runsNightly', 'Once every night'), icon: Calendar },
                                            { value: '@online', label: t('scheduler.onServerOnline', 'When server comes online'), desc: t('scheduler.ui.runsOnStartup', 'Runs on startup'), icon: Zap },
                                            { value: 'custom', label: t('scheduler.ui.customCron', 'Custom cron expression'), desc: t('scheduler.ui.customCronDesc', 'Define a cron schedule'), icon: Terminal },
                                        ]}
                                        value={cronSchedule}
                                        onChange={(val) => setCronSchedule(String(val))}
                                    />

                                    {cronSchedule === 'custom' && (
                                        <div className="mt-3 space-y-2.5">
                                            <div className="relative">
                                                <input
                                                    type="text"
                                                    aria-label={t('scheduler.ui.customCron', 'Custom cron expression')}
                                                    value={customCron}
                                                    onChange={(e) => setCustomCron(e.target.value)}
                                                    placeholder={t('scheduler.ui.cronPlaceholder', '0 3 * * 0')}
                                                    className="w-full h-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 text-[var(--text-primary)] font-mono text-sm focus:border-[var(--border-hover)] focus:outline-none placeholder:text-[var(--text-muted)]"
                                                />
                                                {customCron && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setCustomCron('')}
                                                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] text-xs font-mono bg-[var(--surface-hover)] px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] cursor-pointer"
                                                    >
                                                        {t('scheduler.ui.clear', 'clear')}
                                                    </button>
                                                )}
                                            </div>

                                            <div className="flex items-center justify-between text-xs font-mono text-[var(--text-muted)] px-1">
                                                <span>{t('scheduler.ui.cronMinute', 'min')}</span>
                                                <span>{t('scheduler.ui.cronHour', 'hour')}</span>
                                                <span>{t('scheduler.ui.cronDom', 'day')}</span>
                                                <span>{t('scheduler.ui.cronMonth', 'mon')}</span>
                                                <span>{t('scheduler.ui.cronDow', 'dow')}</span>
                                            </div>

                                            <div>
                                                <span className="block text-xs font-medium text-[var(--text-muted)] mb-1.5">{t('scheduler.ui.quickPresets', 'Presets')}</span>
                                                <div className="flex flex-wrap gap-1.5">
                                                    {[
                                                        { label: t('scheduler.ui.every15m', '15m'), expr: '*/15 * * * *' },
                                                        { label: t('scheduler.ui.every30m', '30m'), expr: '*/30 * * * *' },
                                                        { label: t('scheduler.ui.every2h', '2h'), expr: '0 */2 * * *' },
                                                        { label: t('scheduler.ui.midnight', '00:00'), expr: '0 0 * * *' },
                                                        { label: t('scheduler.ui.sunday3am', 'Sun 03:00'), expr: '0 3 * * 0' },
                                                    ].map(preset => (
                                                        <button
                                                            key={preset.expr}
                                                            type="button"
                                                            onClick={() => setCustomCron(preset.expr)}
                                                            className={cn(
                                                                'h-7 px-2.5 rounded-[6px] text-xs font-mono tabular-nums transition-colors duration-150 border cursor-pointer',
                                                                customCron === preset.expr
                                                                    ? theme.activeRow
                                                                    : 'bg-[var(--surface)] text-[var(--text-secondary)] border-[var(--border)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]'
                                                            )}
                                                        >
                                                            {preset.label}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    <div className="mt-3 text-xs bg-[var(--surface)] border border-[var(--border)] px-3 py-2 rounded-lg font-mono flex items-center gap-2 text-[var(--text-secondary)]">
                                        <Terminal className="w-4 h-4 shrink-0 text-[var(--text-muted)]" strokeWidth={1.5} />
                                        <span>{describeCron(cronSchedule === 'custom' ? customCron : cronSchedule)}</span>
                                    </div>
                                </div>

                                {newTaskType === 'rcon-command' && (
                                    <div>
                                        <label htmlFor="new-task-rcon" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t('scheduler.rconCommand')}</label>
                                        <input
                                            id="new-task-rcon"
                                            type="text"
                                            value={customCommand}
                                            onChange={(e) => setCustomCommand(e.target.value)}
                                            placeholder={t('scheduler.enterRcon')}
                                            className="w-full h-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] font-mono text-sm placeholder:text-[var(--text-muted)]"
                                        />
                                    </div>
                                )}

                                <div className="space-y-2">
                                    <label htmlFor="new-task-announcement" className="text-xs font-medium text-[var(--text-secondary)] flex items-center justify-between">
                                        <span>{t('scheduler.ui.broadcastTitle', 'RCON broadcast message')}</span>
                                        <span className="text-xs text-[var(--text-muted)] font-normal">{t('common.optional')}</span>
                                    </label>
                                    <div className="relative">
                                        <textarea
                                            id="new-task-announcement"
                                            value={announcementMsg}
                                            onChange={(e) => setAnnouncementMsg(e.target.value)}
                                            placeholder={t('scheduler.ui.broadcastPlaceholder', 'Scheduled task running in {mins} minutes')}
                                            className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 py-2 text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] min-h-20 text-sm placeholder:text-[var(--text-muted)] resize-none font-sans"
                                        />
                                        {announcementMsg && (
                                            <button
                                                type="button"
                                                onClick={() => setAnnouncementMsg('')}
                                                className="absolute right-2 bottom-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] text-xs font-mono bg-[var(--surface-hover)] px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] cursor-pointer"
                                            >
                                                {t('scheduler.ui.clear', 'clear')}
                                            </button>
                                        )}
                                    </div>

                                    <div>
                                        <div className="flex items-center justify-between text-xs text-[var(--text-muted)] mb-1.5">
                                            <span>{t('scheduler.ui.quickTemplates', 'Message templates')}</span>
                                            <span className="font-mono">{t('scheduler.ui.tags', 'Tags:')} {'{mins}'}, {'{server}'}</span>
                                        </div>
                                        <div className="flex flex-wrap gap-1.5">
                                            {[
                                                { label: t('scheduler.ui.tplRestart', 'Restart'), text: t('scheduler.ui.tplRestartText', 'Server restart in {mins} minutes. Find a safe location and log off.') },
                                                { label: t('scheduler.ui.tplDino', 'Dino wipe'), text: t('scheduler.ui.tplDinoText', 'Wild dino wipe in {mins} minutes. Finish taming now.') },
                                                { label: t('scheduler.ui.tplSave', 'World save'), text: t('scheduler.ui.tplSaveText', 'World save snapshot in {mins} minutes.') },
                                                { label: t('scheduler.ui.tplMaintenance', 'Maintenance'), text: t('scheduler.ui.tplMaintenanceText', 'Scheduled maintenance starting in {mins} minutes.') },
                                            ].map(tpl => (
                                                <button
                                                    key={tpl.label}
                                                    type="button"
                                                    onClick={() => setAnnouncementMsg(tpl.text)}
                                                    className={cn(
                                                        'h-7 px-2.5 rounded-[6px] text-xs transition-colors duration-150 border font-medium cursor-pointer',
                                                        announcementMsg === tpl.text
                                                            ? theme.activeRow
                                                            : 'bg-[var(--surface)] text-[var(--text-secondary)] border-[var(--border)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]'
                                                    )}
                                                >
                                                    {tpl.label}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    <p className="text-xs text-[var(--text-muted)]">{t('scheduler.ui.broadcastHint', 'Sent over RCON to online players before execution')}</p>
                                </div>

                                <div>
                                    <label htmlFor="new-task-warning" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t('scheduler.preWarning')}</label>
                                    <NumberInput
                                        id="new-task-warning"
                                        integer
                                        min={0}
                                        value={preWarning}
                                        onValueChange={setPreWarning}
                                        className="w-full h-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 text-[var(--text-primary)] focus:outline-none text-sm font-mono tabular-nums"
                                    />
                                    <p className="text-xs text-[var(--text-muted)] mt-1">{t('scheduler.preWarningDesc')}</p>
                                </div>
                            </div>
                        </div>

                        <div className="px-6 py-4 border-t border-[var(--border)] bg-[var(--bg-deep)] flex justify-end gap-2 shrink-0">
                            <button
                                type="button"
                                onClick={() => { setIsTaskModalOpen(false); setEditingTaskId(null); }}
                                className="h-9 px-4 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg font-medium text-xs transition-colors duration-150 border border-[var(--border)] cursor-pointer"
                            >
                                {t('common.cancel')}
                            </button>
                            <button
                                type="button"
                                onClick={handleCreateTask}
                                className={cn('h-9 px-4 rounded-lg font-medium text-xs transition-colors duration-150 flex items-center justify-center gap-1.5 cursor-pointer', theme.primaryButton, theme.focusRing)}
                            >
                                {editingTaskId !== null ? <Pencil className="w-4 h-4" strokeWidth={1.5} /> : <Plus className="w-4 h-4" strokeWidth={1.5} />}
                                <span>{editingTaskId !== null ? t('common.saveChanges', 'Save changes') : t('scheduler.createTask')}</span>
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            <ConfirmDialog
                isOpen={taskToDelete !== null}
                onClose={() => setTaskToDelete(null)}
                onConfirm={confirmDeleteTask}
                title={t('common.confirmDelete', 'Confirm deletion')}
                message={t('scheduler.confirmDeleteMsg', 'Delete this scheduled task? This cannot be undone.')}
                confirmText={t('common.delete', 'Delete')}
                cancelText={t('common.cancel', 'Cancel')}
                variant="danger"
            />
        </div>
    );
}
