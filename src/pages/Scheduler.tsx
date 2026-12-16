import { useState, useEffect } from 'react';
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
    Info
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
    type ScheduledTask
} from '../utils/tauri';
import { NumberInput } from '../components/ui/NumberInput';

const TASK_TYPES = [
    { value: 'restart', labelKey: 'scheduler.restart', icon: RefreshCw, color: 'text-orange-400', border: 'border-orange-500/50', bg: 'bg-orange-500/10' },
    { value: 'AutoUpdateMods', labelKey: 'scheduler.autoUpdateMods', icon: Download, color: 'text-cyan-400', border: 'border-cyan-500/50', bg: 'bg-cyan-500/10' },
    { value: 'backup', labelKey: 'scheduler.backup', icon: Terminal, color: 'text-blue-400', border: 'border-blue-500/50', bg: 'bg-blue-500/10' },
    { value: 'save-world', labelKey: 'scheduler.saveWorld', icon: Save, color: 'text-green-400', border: 'border-green-500/50', bg: 'bg-green-500/10' },
    { value: 'announcement', labelKey: 'scheduler.broadcast', icon: MessageSquare, color: 'text-purple-400', border: 'border-purple-500/50', bg: 'bg-purple-500/10' },
    { value: 'destroy-wild-dinos', labelKey: 'scheduler.destroyDinos', icon: Zap, color: 'text-red-400', border: 'border-red-500/50', bg: 'bg-red-500/10' },
    { value: 'rcon-command', labelKey: 'scheduler.rconCommand', icon: ServerIcon, color: 'text-cyan-400', border: 'border-cyan-500/50', bg: 'bg-cyan-500/10' },
];

interface CustomSelectOption {
    value: string | number;
    label: string;
    desc?: string;
    icon?: any;
}

function CustomDropdown({
    options,
    value,
    onChange,
    placeholder,
    className
}: {
    options: CustomSelectOption[];
    value: string | number;
    onChange: (val: any) => void;
    placeholder?: string;
    className?: string;
}) {
    const { t } = useTranslation();
    const [isOpen, setIsOpen] = useState(false);
    const selectedOption = options.find(o => String(o.value) === String(value)) || options[0];

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            const target = e.target as HTMLElement;
            if (!target.closest('.custom-dropdown-container')) {
                setIsOpen(false);
            }
        };
        if (isOpen) {
            document.addEventListener('mousedown', handleClickOutside);
        }
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [isOpen]);

    return (
        <div className={cn('relative custom-dropdown-container', isOpen && 'z-50', className)}>
            <button
                type="button"
                onClick={() => setIsOpen(!isOpen)}
                className="w-full h-10 bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] rounded-lg px-3.5 text-[var(--text-primary)] flex items-center justify-between transition-colors text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40 cursor-pointer"
            >
                <div className="flex items-center gap-2 truncate">
                    {selectedOption?.icon && (
                        <selectedOption.icon className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" strokeWidth={1.5} />
                    )}
                    <span className="truncate">{selectedOption?.label || placeholder || t('scheduler.selectOption', 'Select option...')}</span>
                </div>
                <ChevronDown className={cn('w-4 h-4 text-[var(--text-muted)] transition-transform duration-150 shrink-0 ml-2', isOpen && 'rotate-180')} strokeWidth={1.5} />
            </button>

            {isOpen && (
                <div className="absolute z-[110] left-0 right-0 mt-1.5 bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl shadow-xl overflow-hidden p-1.5 space-y-1 max-h-60 overflow-y-auto theme-scrollbar">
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
                                    'w-full flex items-center justify-between px-3 py-2 rounded-lg transition-colors text-left text-xs font-medium border cursor-pointer',
                                    isSelected
                                        ? 'bg-sky-500/12 border-sky-500/35 text-[var(--text-primary)]'
                                        : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                                )}
                            >
                                <div className="flex items-center gap-2.5 truncate">
                                    {Icon && <Icon className={cn('w-4 h-4 shrink-0', isSelected ? 'text-sky-600 dark:text-sky-400' : 'text-[var(--text-muted)]')} strokeWidth={1.5} />}
                                    <div className="min-w-0">
                                        <div className="truncate font-medium">{opt.label}</div>
                                        {opt.desc && <div className="text-[11px] text-[var(--text-muted)] font-normal truncate">{opt.desc}</div>}
                                    </div>
                                </div>
                                {isSelected && <Check className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 ml-2" strokeWidth={1.5} />}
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

    // UI States
    const [isSaving, setIsSaving] = useState(false);
    const [nextRunCountdown, setNextRunCountdown] = useState<string>('');
    const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);

    // New Task Form State
    const [newTaskName, setNewTaskName] = useState('');
    const [newTaskType, setNewTaskType] = useState('restart');
    const [cronSchedule, setCronSchedule] = useState('0 */6 * * *'); // Every 6 hours default
    const [customCron, setCustomCron] = useState('');
    const [preWarning, setPreWarning] = useState(5);
    const [customCommand, setCustomCommand] = useState('');
    const [announcementMsg, setAnnouncementMsg] = useState('');

    // Delete Confirmation State
    const [taskToDelete, setTaskToDelete] = useState<number | null>(null);

    // Edit Task State
    const [editingTaskId, setEditingTaskId] = useState<number | null>(null);

    // Load servers
    useEffect(() => {
        getAllServers().then(servers => {
            setServers(servers);
            if (servers.length > 0 && !selectedServerId) {
                setSelectedServerId(servers[0].id);
            }
        }).catch(console.error);
    }, [setServers]);

    // Fetch data when server changes
    useEffect(() => {
        if (!selectedServerId) return;
        fetchSettings();
        fetchTasks();
    }, [selectedServerId]);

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
            // Fallback to default settings so the UI is not blocked on a loading state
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

    // Countdown Timer logic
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
        } catch (error) {
            toast.error(t('scheduler.saveFailed'));
        } finally {
            setIsSaving(false);
        }
    };

    const toggleDay = (dayIndex: number) => {
        if (!settings) return;
        const currentDays = settings.advancedDays ? settings.advancedDays.split(',').map(Number) : [];
        let newDays = currentDays.includes(dayIndex)
            ? currentDays.filter(d => d !== dayIndex)
            : [...currentDays, dayIndex].sort();
        handleSave({ ...settings, advancedDays: newDays.join(',') });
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
            toast.success(editingTaskId !== null ? t('scheduler.taskUpdated', 'Task updated successfully') : t('scheduler.taskCreated'));
            setIsTaskModalOpen(false);
            setEditingTaskId(null);
            setNewTaskName('');
            setNewTaskType('restart');
            setCronSchedule('0 */6 * * *');
            setCustomCron('');
            setPreWarning(5);
            setCustomCommand('');
            setAnnouncementMsg('');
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
            fetchTasks(); // Refresh list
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
        } catch (error) {
            toast.error(t('scheduler.toggleFailed'));
        }
    };

    const handleEditTask = (task: ScheduledTask) => {
        setEditingTaskId(task.id);
        setNewTaskName(task.taskName || '');
        setNewTaskType(task.taskType);
        // Determine if cron matches a preset or is custom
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
                    <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto mb-3" strokeWidth={1.5} />
                    <h3 className="text-base font-semibold text-[var(--text-primary)] mb-1.5">{t('scheduler.noServers', 'No Servers Found')}</h3>
                    <p className="text-[var(--text-secondary)] text-sm max-w-md mx-auto">
                        {t('scheduler.noServersDesc', 'Please create a server in Server Manager first to configure scheduled tasks.')}
                    </p>
                </div>
            </div>
        );
    }

    if (!settings) return <div className="p-10 text-center text-sm text-[var(--text-muted)]">{t('common.loading', 'Loading...')}</div>;

    // Days of week moved after t is available if needed, but labels are hardcoded 3-letter. 
    // Usually these are fine, or we can use dayjs/date-fns/Intl. But for now keeping as is or translating short days.
    const daysOfWeek = [
        { label: t('scheduler.days.sunday', 'Sunday'), value: 0 }, { label: t('scheduler.days.monday', 'Monday'), value: 1 }, { label: t('scheduler.days.tuesday', 'Tuesday'), value: 2 },
        { label: t('scheduler.days.wednesday', 'Wednesday'), value: 3 }, { label: t('scheduler.days.thursday', 'Thursday'), value: 4 }, { label: t('scheduler.days.friday', 'Friday'), value: 5 }, { label: t('scheduler.days.saturday', 'Saturday'), value: 6 },
    ];

    const describeCron = (cron: string): string => {
        if (!cron || cron.trim() === '') return t('scheduler.cron.empty', 'Type a custom expression or pick a quick preset below');
        const trimmed = cron.trim();

        // Standard presets
        if (trimmed === '@online') return t('scheduler.cron.online', 'Executes immediately whenever the server starts up');
        if (trimmed === '* * * * *') return t('scheduler.cron.everyMinute', 'Executes every minute');
        if (trimmed === '*/5 * * * *') return t('scheduler.cron.everyNMinutes', { n: 5, defaultValue: 'Executes every {{n}} minutes' });
        if (trimmed === '*/15 * * * *') return t('scheduler.cron.everyNMinutes', { n: 15, defaultValue: 'Executes every {{n}} minutes' });
        if (trimmed === '*/30 * * * *') return t('scheduler.cron.everyNMinutes', { n: 30, defaultValue: 'Executes every {{n}} minutes' });
        if (trimmed === '0 * * * *') return t('scheduler.cron.everyHour', 'Executes every hour at minute 0');
        if (trimmed === '0 */2 * * *') return t('scheduler.cron.everyNHours', { n: 2, minute: 0, defaultValue: 'Executes every {{n}} hours at minute {{minute}}' });
        if (trimmed === '0 */3 * * *') return t('scheduler.cron.everyNHours', { n: 3, minute: 0, defaultValue: 'Executes every {{n}} hours at minute {{minute}}' });
        if (trimmed === '0 */4 * * *') return t('scheduler.cron.everyNHours', { n: 4, minute: 0, defaultValue: 'Executes every {{n}} hours at minute {{minute}}' });
        if (trimmed === '0 */6 * * *') return t('scheduler.cron.everyNHours', { n: 6, minute: 0, defaultValue: 'Executes every {{n}} hours at minute {{minute}}' });
        if (trimmed === '0 */12 * * *') return t('scheduler.cron.everyNHours', { n: 12, minute: 0, defaultValue: 'Executes every {{n}} hours at minute {{minute}}' });
        if (trimmed === '0 0 * * *') return t('scheduler.cron.midnight', 'Executes every day at midnight (00:00)');

        const parts = trimmed.split(/\s+/);
        if (parts.length === 5) {
            const [min, hr, dom, m, dow] = parts;
            const days = [
                t('scheduler.days.sunday', 'Sunday'), t('scheduler.days.monday', 'Monday'), t('scheduler.days.tuesday', 'Tuesday'),
                t('scheduler.days.wednesday', 'Wednesday'), t('scheduler.days.thursday', 'Thursday'), t('scheduler.days.friday', 'Friday'),
                t('scheduler.days.saturday', 'Saturday'),
            ];

            // 1. Check interval minutes (e.g. */10 * * * *)
            if (min.startsWith('*/') && hr === '*' && (dom === '*' || dom === '0') && (m === '*' || m === '0') && (dow === '*' || dow === '0')) {
                return t('scheduler.cron.everyNMinutes', { n: min.replace('*/', ''), defaultValue: 'Executes every {{n}} minutes' });
            }

            // 2. Check interval hours (e.g. 0 */4 * * *)
            if (hr.startsWith('*/') && (dom === '*' || dom === '0') && (m === '*' || m === '0') && (dow === '*' || dow === '0')) {
                const mStr = min === '*' ? '0' : min;
                return t('scheduler.cron.everyNHours', { n: hr.replace('*/', ''), minute: mStr, defaultValue: 'Executes every {{n}} hours at minute {{minute}}' });
            }

            // 3. Time formatting (e.g. 0 12 or 30 4)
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

            // Daily at HH:MM
            if (timeStr && (dom === '*' || dom === '0') && (m === '*' || m === '0') && (dow === '*' || dow === '0')) {
                return t('scheduler.cron.dailyAt', { time: timeStr, defaultValue: 'Executes daily at {{time}}' });
            }

            // Weekly on specific Day of Week (e.g. 0 3 * * 0)
            if (timeStr && (dom === '*' || dom === '0') && (m === '*' || m === '0') && !isNaN(Number(dow))) {
                const dayName = days[Number(dow) % 7] || t('scheduler.cron.dayN', { n: dow, defaultValue: 'Day {{n}}' });
                return t('scheduler.cron.weeklyAt', { day: dayName, time: timeStr, defaultValue: 'Executes every {{day}} at {{time}}' });
            }

            // Specific Day of Month (e.g. 0 0 1 * *)
            if (timeStr && !isNaN(Number(dom)) && Number(dom) > 0 && (m === '*' || m === '0') && (dow === '*' || dow === '0')) {
                return t('scheduler.cron.monthlyAt', { day: dom, time: timeStr, defaultValue: 'Executes on day {{day}} of every month at {{time}}' });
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
            basicWarningMinutes: '15,10,5,1'
        });
        toast.success(t('scheduler.presetApplied', 'Applied 6-Hour Maintenance Loop Preset'));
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
            advancedDinoWipe: true
        });
        toast.success(t('scheduler.presetAppliedDaily', 'Applied Daily 3:00 AM Maintenance Chain Preset'));
    };

    const applyHourlyDinoWipeTask = async () => {
        if (!selectedServerId) return;
        try {
            await createScheduledTask(
                selectedServerId,
                t('scheduler.ui.hourlyDinoWipe', 'Hourly Wild Dino Wipe'),
                'destroy-wild-dinos',
                '0 * * * *',
                null,
                null,
                0
            );
            toast.success(t('scheduler.taskCreated', 'Created Hourly Dino Wipe Task'));
            fetchTasks();
        } catch (err) {
            toast.error(t('scheduler.ui.createTaskFailed', 'Failed to create task'));
        }
    };

    const apply3hSaveWorldTask = async () => {
        if (!selectedServerId) return;
        try {
            await createScheduledTask(
                selectedServerId,
                t('scheduler.ui.saveSnapshotTaskName', '3-Hour World Save Snapshot'),
                'save-world',
                '0 */3 * * *',
                null,
                null,
                0
            );
            toast.success(t('scheduler.taskCreated', 'Created 3-Hour World Save Task'));
            fetchTasks();
        } catch (err) {
            toast.error(t('scheduler.ui.createTaskFailed', 'Failed to create task'));
        }
    };

    const selectedSrv = servers.find(s => s.id === selectedServerId) || activeServer;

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
                            #{selectedSrv.id} • {t('common.port', 'Port')} {selectedSrv.ports?.gamePort || 7777}
                        </span>
                    ) : undefined
                }
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={() => navigate('/settings?tab=notifications')}
                            className="inline-flex items-center gap-2 h-9 px-3.5 rounded-[8px] border border-[var(--border)] bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-hover)] text-xs font-medium text-[var(--text-primary)] transition-colors cursor-pointer shrink-0"
                        >
                            <Bell className="w-3.5 h-3.5 text-[var(--text-secondary)]" strokeWidth={1.5} />
                            <span>{t('scheduler.remindersButton', 'Reminders & OS Alerts')}</span>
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
                }
            />

            {/* Routines: chained steps for opening hours, maintenance and events */}
            <RoutinesPanel serverId={selectedServerId} />

            {/* Quick Preset One-Click Automation Recipes */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-3.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                    <h2 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                        <Zap className="w-4 h-4 text-amber-500" strokeWidth={1.5} />
                        <span>{t('scheduler.ui.recipesTitle', '1-Click Automation Preset Recipes')}</span>
                    </h2>
                    <span className="text-xs text-[var(--text-muted)]">{t('scheduler.ui.recipesDesc', 'Select a pre-configured template to activate instantly')}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <button
                        onClick={applyStandard6hPreset}
                        className="flex flex-col text-left p-3.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-emerald-500/40 rounded-xl transition-colors cursor-pointer"
                    >
                        <div className="flex items-center gap-2 text-xs font-semibold text-emerald-600 dark:text-[#4cc38a] mb-1">
                            <RefreshCw className="w-4 h-4" strokeWidth={1.5} />
                            <span>{t('scheduler.ui.recipe6h', '6-Hour Maintenance Loop')}</span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] leading-snug">{t('scheduler.ui.recipe6hDesc', 'Restarts server every 6 hrs with 15m, 10m, 5m, 1m warnings & RCON SaveWorld.')}</p>
                    </button>

                    <button
                        onClick={applyDailyMaintenancePreset}
                        className="flex flex-col text-left p-3.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-sky-500/40 rounded-xl transition-colors cursor-pointer"
                    >
                        <div className={cn('flex items-center gap-2 text-xs font-semibold mb-1', theme.accentText)}>
                            <Shield className="w-4 h-4" strokeWidth={1.5} />
                            <span>{t('scheduler.ui.recipeDaily', 'Daily 3 AM Full Pipeline')}</span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] leading-snug">{t('scheduler.ui.recipeDailyDesc', 'SaveWorld -> Graceful Stop -> Pre-Backup -> SteamCMD Mod Update -> Dino Wipe.')}</p>
                    </button>

                    <button
                        onClick={applyHourlyDinoWipeTask}
                        className="flex flex-col text-left p-3.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-rose-500/40 rounded-xl transition-colors cursor-pointer"
                    >
                        <div className="flex items-center gap-2 text-xs font-semibold text-rose-600 dark:text-[#e5484d] mb-1">
                            <Zap className="w-4 h-4" strokeWidth={1.5} />
                            <span>{t('scheduler.ui.hourlyDinoWipe', 'Hourly Wild Dino Wipe')}</span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] leading-snug">{t('scheduler.ui.recipeDinoDesc', 'Runs DestroyWildDinos RCON command every hour on minute 0.')}</p>
                    </button>

                    <button
                        onClick={apply3hSaveWorldTask}
                        className="flex flex-col text-left p-3.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-amber-500/40 rounded-xl transition-colors cursor-pointer"
                    >
                        <div className="flex items-center gap-2 text-xs font-semibold text-amber-600 dark:text-amber-400 mb-1">
                            <Save className="w-4 h-4" strokeWidth={1.5} />
                            <span>{t('scheduler.ui.recipeSave', '3-Hour Save Snapshot')}</span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] leading-snug">{t('scheduler.ui.recipeSaveDesc', 'Issues RCON SaveWorld every 3 hours to prevent data loss.')}</p>
                    </button>
                </div>
            </div>

            {/* Master Scheduler Engine Mode Bar */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                <div>
                    <h2 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                        <Activity className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                        <span>{t('scheduler.ui.engineStatus', 'Scheduler Engine Status')}</span>
                    </h2>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('scheduler.ui.engineStatusDesc', 'Switch between Disabled, Basic Loop Restart, or Advanced Maintenance Chain mode.')}</p>
                </div>
                <div className="inline-flex flex-wrap items-center gap-1 bg-[var(--bg-deep)] p-1 rounded-[10px] border border-[var(--border)]">
                    <button
                        onClick={() => handleSave({ ...settings, mode: 'disabled' })}
                        className={cn(
                            'h-8 px-3 rounded-[6px] text-xs font-medium transition-colors flex items-center gap-1.5 border cursor-pointer',
                            settings.mode === 'disabled'
                                ? 'bg-rose-500/15 text-rose-600 dark:text-[#e5484d] border-rose-500/30'
                                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                        )}
                    >
                        <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>{t('scheduler.ui.modeDisabled', 'Disabled (Off)')}</span>
                    </button>

                    <button
                        onClick={() => handleSave({ ...settings, mode: 'basic' })}
                        className={cn(
                            'h-8 px-3 rounded-[6px] text-xs font-medium transition-colors flex items-center gap-1.5 border cursor-pointer',
                            settings.mode === 'basic'
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-[#4cc38a] border-emerald-500/30'
                                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                        )}
                    >
                        <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>{t('scheduler.ui.modeBasic', 'Basic Loop Mode')}</span>
                    </button>

                    <button
                        onClick={() => handleSave({ ...settings, mode: 'advanced' })}
                        className={cn(
                            'h-8 px-3 rounded-[6px] text-xs font-medium transition-colors flex items-center gap-1.5 border cursor-pointer',
                            settings.mode === 'advanced'
                                ? theme.activeRow
                                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                        )}
                    >
                        <Zap className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>{t('scheduler.ui.modeAdvanced', 'Advanced Pipeline')}</span>
                    </button>
                </div>
            </div>

            {/* Basic Schedule Section */}
            <div className={cn(
                'border rounded-xl p-5 transition-colors relative z-10 bg-[var(--surface)]',
                settings.mode === 'basic'
                    ? 'border-emerald-500/40'
                    : 'border-[var(--border)] opacity-75 hover:opacity-100'
            )}>
                <div className="flex items-center justify-between mb-2">
                    <h2 className={cn('text-base font-semibold', settings.mode === 'basic' ? 'text-emerald-600 dark:text-[#4cc38a]' : 'text-[var(--text-primary)]')}>
                        {t('scheduler.basicTitle')}
                    </h2>
                    {settings.mode === 'basic' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-[#4cc38a] bg-emerald-500/12 px-2.5 py-0.5 rounded-[6px] border border-emerald-500/25">
                            <CheckCircle className="w-3.5 h-3.5" strokeWidth={1.5} />
                            <span>{t('scheduler.ui.activeUpper', 'Active')}</span>
                        </span>
                    ) : (
                        <span className="text-xs font-medium text-[var(--text-muted)] bg-[var(--bg-deep)] px-2.5 py-0.5 rounded-[6px] border border-[var(--border)]">
                            {t('scheduler.ui.inactiveUpper', 'Inactive')}
                        </span>
                    )}
                </div>
                <p className="text-[var(--text-secondary)] text-sm mb-4">{t('scheduler.basicDesc')}</p>
                <div className="space-y-4">
                    <div className="text-xs text-[var(--text-secondary)]">
                        <span className="text-[var(--text-muted)]">{t('scheduler.warningSequence')}</span> {t('scheduler.warningMessage')}
                        <span className="text-amber-600 dark:text-amber-400 font-mono mx-1">{settings.basicWarningMinutes}</span>
                        {t('scheduler.warningSuffix')}
                    </div>
                    <div className="flex items-center gap-3 flex-wrap">
                        <CustomDropdown
                            options={[1, 2, 3, 4, 6, 8, 12, 24].map(h => ({
                                value: h,
                                label: t('scheduler.ui.hoursLabel', { count: h, defaultValue: `${h} ${h === 1 ? 'Hour' : 'Hours'}` }),
                                desc: t('scheduler.ui.restartsEvery', { count: h, defaultValue: `Restarts every ${h} ${h === 1 ? 'hour' : 'hours'}` }),
                                icon: Clock
                            }))}
                            value={settings.basicIntervalHours}
                            onChange={(val) => setSettings({ ...settings, basicIntervalHours: Number(val) })}
                            className="w-44"
                        />
                        <button
                            onClick={() => handleSave({ ...settings, mode: 'basic' })}
                            className={cn(
                                'h-10 px-4 rounded-lg text-xs font-medium transition-colors flex items-center gap-2 cursor-pointer',
                                settings.mode === 'basic'
                                    ? 'bg-[#30a46c] hover:bg-[#38b87b] text-slate-950'
                                    : 'bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)]'
                            )}
                        >
                            <Save className="w-4 h-4" strokeWidth={1.5} />
                            <span>{settings.mode === 'basic' ? t('common.saveChanges', 'Save Settings') : t('scheduler.enableBasic', 'Enable Basic Mode')}</span>
                        </button>
                        {settings.mode === 'basic' && (
                            <button
                                onClick={() => handleSave({ ...settings, mode: 'disabled' })}
                                className="h-10 px-4 bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-[#e5484d] border border-rose-500/25 rounded-lg text-xs font-medium transition-colors flex items-center gap-2 cursor-pointer"
                            >
                                <X className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('scheduler.ui.disableBasic', 'Disable Basic Schedule')}</span>
                            </button>
                        )}
                        <div className={cn('ml-auto text-xs font-mono tabular-nums', settings.mode === 'basic' ? 'text-emerald-600 dark:text-[#4cc38a]' : 'text-[var(--text-muted)]')}>
                            {settings.mode === 'basic' && settings.nextRunBasic ? t('scheduler.nextShutdown', { time: nextRunCountdown }) : t('scheduler.nextShutdownNone')}
                        </div>
                    </div>
                </div>
            </div>

            {/* Advanced Schedule Section */}
            <div className={cn(
                'border rounded-xl p-5 transition-colors relative bg-[var(--surface)]',
                settings.mode === 'advanced'
                    ? theme.accentBorder
                    : 'border-[var(--border)] opacity-75 hover:opacity-100'
            )}>
                <div className="flex items-center justify-between gap-3 mb-5">
                    <div className="flex items-center gap-3">
                        <div className={cn('w-9 h-9 rounded-lg border flex items-center justify-center shrink-0', settings.mode === 'advanced' ? cn(theme.accentSoftBg, theme.accentBorder, theme.accentText) : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-muted)]')}>
                            <Zap className="w-4 h-4" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h2 className="text-base font-semibold text-[var(--text-primary)]">
                                {t('scheduler.advancedTitle')}
                            </h2>
                            <p className="text-[var(--text-secondary)] text-xs mt-0.5">{t('scheduler.advancedDesc')}</p>
                        </div>
                    </div>
                    {settings.mode === 'advanced' && (
                        <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium border px-2.5 py-0.5 rounded-[6px]', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                            <Activity className="w-3.5 h-3.5" strokeWidth={1.5} />
                            <span>{t('common.active')}</span>
                        </span>
                    )}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    {/* Left Column: Trigger Configuration */}
                    <div className="lg:col-span-5 space-y-5">
                        <div className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl p-4">
                            <h3 className="text-xs font-semibold text-[var(--text-primary)] mb-4 flex items-center gap-2">
                                <Terminal className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                                <span>{t('scheduler.triggerEvents')}</span>
                            </h3>

                            <div className="space-y-4">
                                <div>
                                    <label htmlFor="advanced-shutdown-time" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t('scheduler.shutdownTime')}</label>
                                    <input
                                        id="advanced-shutdown-time"
                                        type="time"
                                        value={settings.advancedTime || '06:00'}
                                        onChange={(e) => setSettings({ ...settings, advancedTime: e.target.value })}
                                        className="bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 h-10 text-[var(--text-primary)] text-base font-mono tabular-nums focus:border-[var(--border-hover)] focus:outline-none w-full"
                                    />
                                </div>

                                <div>
                                    <span className="block text-xs font-medium text-[var(--text-secondary)] mb-2">{t('scheduler.activeDays')}</span>
                                    <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('scheduler.activeDays', 'Active Days')}>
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
                                                        'min-w-11 h-8 px-2 rounded-lg text-xs font-medium transition-colors border cursor-pointer',
                                                        isChecked
                                                            ? theme.primaryButton
                                                            : 'bg-[var(--surface)] text-[var(--text-secondary)] border-[var(--border)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]'
                                                    )}
                                                >
                                                    {day.label.slice(0, 3)}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                <div className="pt-3 border-t border-[var(--border)]">
                                    <label htmlFor="advanced-warning-sequence" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t('scheduler.warningSequence')}</label>
                                    <div className="relative">
                                        <MessageSquare className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-amber-500" strokeWidth={1.5} />
                                        <input
                                            id="advanced-warning-sequence"
                                            type="text"
                                            value={settings.advancedWarningMinutes || ''}
                                            onChange={(e) => setSettings({ ...settings, advancedWarningMinutes: e.target.value })}
                                            placeholder="10,5,3,1"
                                            className="w-full h-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg pl-9 pr-3 text-[var(--text-primary)] text-xs focus:border-[var(--border-hover)] focus:outline-none font-mono placeholder:text-[var(--text-muted)]"
                                        />
                                    </div>
                                    <p className="text-xs text-[var(--text-muted)] mt-1.5">{t('scheduler.ui.warningHint', 'Comma-separated minutes before shutdown to warn players.')}</p>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Right Column: Workflow Steps */}
                    <div className="lg:col-span-7 space-y-3">
                        <div className="flex items-center justify-between mb-1">
                            <h3 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                <Activity className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                                <span>{t('scheduler.executionChain')}</span>
                            </h3>
                            <div className="text-xs bg-[var(--bg-deep)] text-[var(--text-secondary)] px-2.5 py-0.5 rounded-[6px] border border-[var(--border)]">
                                {t('scheduler.sequentialExecution')}
                            </div>
                        </div>

                        <div className="space-y-2.5">
                            {/* Step 1: Shutdown */}
                            <label className={cn(
                                'flex items-center gap-3.5 p-3.5 rounded-xl border transition-colors cursor-pointer',
                                settings.advancedShutdown
                                    ? 'bg-rose-500/8 border-rose-500/35'
                                    : 'bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)]'
                            )}>
                                <div className={cn(
                                    'w-6 h-6 rounded-full flex items-center justify-center border text-xs font-mono shrink-0',
                                    settings.advancedShutdown ? 'bg-rose-500 border-rose-500 text-white' : 'border-[var(--border-hover)] bg-[var(--surface)] text-[var(--text-muted)]'
                                )}>
                                    1
                                </div>
                                <div className="flex-1 min-w-0">
                                    <div className="flex items-center justify-between">
                                        <span className={cn('font-medium text-sm', settings.advancedShutdown ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]')}>{t('scheduler.stopServer')}</span>
                                        <input id="step-shutdown-checkbox" type="checkbox" checked={settings.advancedShutdown || false} onChange={(e) => setSettings({ ...settings, advancedShutdown: e.target.checked })} className="sr-only" />
                                        {settings.advancedShutdown && <CheckCircle className="w-4 h-4 text-rose-500" strokeWidth={1.5} />}
                                    </div>
                                    <p className="text-xs text-[var(--text-muted)] mt-0.5">{t('scheduler.stopServerDesc')}</p>
                                </div>
                            </label>

                            {/* Step 2: Backup */}
                            <div className="flex justify-center -my-1.5">
                                <div className={cn('w-px h-4', settings.advancedShutdown && settings.advancedBackup ? 'bg-sky-500/50' : 'bg-[var(--border)]')} />
                            </div>

                            <label className={cn(
                                'flex items-center gap-3.5 p-3.5 rounded-xl border transition-colors cursor-pointer',
                                settings.advancedBackup
                                    ? theme.activeRow
                                    : 'bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)]'
                            )}>
                                <div className={cn(
                                    'w-6 h-6 rounded-full flex items-center justify-center border text-xs font-mono shrink-0',
                                    settings.advancedBackup ? cn(theme.accentBg, 'border-transparent text-slate-950') : 'border-[var(--border-hover)] bg-[var(--surface)] text-[var(--text-muted)]'
                                )}>
                                    2
                                </div>
                                <div className="flex-1 min-w-0">
                                    <div className="flex items-center justify-between">
                                        <span className={cn('font-medium text-sm', settings.advancedBackup ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]')}>{t('scheduler.backupServer', 'Backup Server')}</span>
                                        <input id="step-backup-checkbox" type="checkbox" checked={settings.advancedBackup || false} onChange={(e) => setSettings({ ...settings, advancedBackup: e.target.checked })} className="sr-only" />
                                        {settings.advancedBackup && <CheckCircle className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />}
                                    </div>
                                    <p className="text-xs text-[var(--text-muted)] mt-0.5">{t('scheduler.backupServerDesc', 'Create an automated backup of server files.')}</p>
                                </div>
                            </label>

                            {/* Step 3: Update */}
                            <div className="flex justify-center -my-1.5">
                                <div className={cn('w-px h-4', settings.advancedBackup && settings.advancedUpdate ? 'bg-sky-500/50' : 'bg-[var(--border)]')} />
                            </div>

                            <label className={cn(
                                'flex items-center gap-3.5 p-3.5 rounded-xl border transition-colors cursor-pointer',
                                settings.advancedUpdate
                                    ? theme.activeRow
                                    : 'bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)]'
                            )}>
                                <div className={cn(
                                    'w-6 h-6 rounded-full flex items-center justify-center border text-xs font-mono shrink-0',
                                    settings.advancedUpdate ? cn(theme.accentBg, 'border-transparent text-slate-950') : 'border-[var(--border-hover)] bg-[var(--surface)] text-[var(--text-muted)]'
                                )}>
                                    3
                                </div>
                                <div className="flex-1 min-w-0">
                                    <div className="flex items-center justify-between">
                                        <span className={cn('font-medium text-sm', settings.advancedUpdate ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]')}>{t('scheduler.updateServer')}</span>
                                        <input id="step-update-checkbox" type="checkbox" checked={settings.advancedUpdate || false} onChange={(e) => setSettings({ ...settings, advancedUpdate: e.target.checked })} className="sr-only" />
                                        {settings.advancedUpdate && <CheckCircle className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />}
                                    </div>
                                    <p className="text-xs text-[var(--text-muted)] mt-0.5">{t('scheduler.updateServerDesc')}</p>
                                </div>
                            </label>

                            {/* Step 4: Restart */}
                            <div className="flex justify-center -my-1.5">
                                <div className={cn('w-px h-4', settings.advancedUpdate && settings.advancedRestart ? 'bg-emerald-500/50' : 'bg-[var(--border)]')} />
                            </div>

                            <label className={cn(
                                'flex items-center gap-3.5 p-3.5 rounded-xl border transition-colors cursor-pointer',
                                settings.advancedRestart
                                    ? 'bg-emerald-500/8 border-emerald-500/35'
                                    : 'bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)]'
                            )}>
                                <div className={cn(
                                    'w-6 h-6 rounded-full flex items-center justify-center border text-xs font-mono shrink-0',
                                    settings.advancedRestart ? 'bg-[#30a46c] border-[#30a46c] text-slate-950' : 'border-[var(--border-hover)] bg-[var(--surface)] text-[var(--text-muted)]'
                                )}>
                                    4
                                </div>
                                <div className="flex-1 min-w-0">
                                    <div className="flex items-center justify-between">
                                        <span className={cn('font-medium text-sm', settings.advancedRestart ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]')}>{t('scheduler.startServer')}</span>
                                        <input id="step-restart-checkbox" type="checkbox" checked={settings.advancedRestart || false} onChange={(e) => setSettings({ ...settings, advancedRestart: e.target.checked })} className="sr-only" />
                                        {settings.advancedRestart && <CheckCircle className="w-4 h-4 text-emerald-500" strokeWidth={1.5} />}
                                    </div>
                                    <p className="text-xs text-[var(--text-muted)] mt-0.5">{t('scheduler.startServerDesc')}</p>
                                </div>
                            </label>

                            {/* Step 5: Maintenance */}
                            <div className="flex justify-center -my-1.5">
                                <div className={cn('w-px h-4', settings.advancedRestart && settings.advancedDinoWipe ? 'bg-amber-500/50' : 'bg-[var(--border)]')} />
                            </div>

                            <label className={cn(
                                'flex items-center gap-3.5 p-3.5 rounded-xl border transition-colors cursor-pointer',
                                settings.advancedDinoWipe
                                    ? 'bg-amber-500/8 border-amber-500/35'
                                    : 'bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)]'
                            )}>
                                <div className={cn(
                                    'w-6 h-6 rounded-full flex items-center justify-center border text-xs font-mono shrink-0',
                                    settings.advancedDinoWipe ? 'bg-amber-500 border-amber-500 text-slate-950' : 'border-[var(--border-hover)] bg-[var(--surface)] text-[var(--text-muted)]'
                                )}>
                                    5
                                </div>
                                <div className="flex-1 min-w-0">
                                    <div className="flex items-center justify-between">
                                        <span className={cn('font-medium text-sm', settings.advancedDinoWipe ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]')}>{t('scheduler.destroyDinos')}</span>
                                        <input id="step-dinowipe-checkbox" type="checkbox" checked={settings.advancedDinoWipe || false} onChange={(e) => setSettings({ ...settings, advancedDinoWipe: e.target.checked })} className="sr-only" />
                                        {settings.advancedDinoWipe && <CheckCircle className="w-4 h-4 text-amber-500" strokeWidth={1.5} />}
                                    </div>
                                    <p className="text-xs text-[var(--text-muted)] mt-0.5">{t('scheduler.destroyDinosDesc')}</p>
                                </div>
                            </label>
                        </div>
                    </div>
                </div>

                <div className="flex flex-col sm:flex-row items-center justify-between pt-5 mt-6 border-t border-[var(--border)] gap-4">
                    <div className="flex items-center gap-2 text-xs">
                        <span className="text-[var(--text-muted)] font-medium">{t('scheduler.status')}:</span>
                        <span className={cn('font-mono tabular-nums font-medium px-2.5 py-1 rounded-[6px] border', settings.mode === 'advanced' ? cn(theme.accentSoftBg, theme.accentBorder, theme.accentText) : 'text-[var(--text-muted)] bg-[var(--bg-deep)] border-[var(--border)]')}>
                            {settings.mode === 'advanced' ? (
                                <span className="inline-flex items-center gap-1.5">
                                    <Activity className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    <span>{t('scheduler.nextRun')}: {nextRunCountdown}</span>
                                </span>
                            ) : t('common.inactive', 'Inactive')}
                        </span>
                    </div>
                    <div className="flex items-center gap-2.5 w-full sm:w-auto justify-end">
                        <button
                            onClick={() => handleSave(settings)}
                            disabled={isSaving}
                            className="h-9 px-4 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] rounded-lg font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 text-xs cursor-pointer"
                        >
                            {isSaving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} /> : <Save className="w-3.5 h-3.5" strokeWidth={1.5} />}
                            <span>{isSaving ? t('common.saving', 'Saving...') : t('common.saveChanges', 'Save Changes')}</span>
                        </button>
                        {settings.mode === 'advanced' ? (
                            <button
                                onClick={() => handleSave({ ...settings, mode: 'disabled' })}
                                className="h-9 px-4 bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-[#e5484d] border border-rose-500/25 rounded-lg font-medium transition-colors flex items-center gap-2 text-xs cursor-pointer"
                            >
                                <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span>{t('scheduler.ui.disableAdvanced', 'Disable Advanced Mode')}</span>
                            </button>
                        ) : (
                            <button
                                onClick={() => handleSave({ ...settings, mode: 'advanced' })}
                                className={cn('h-9 px-4 rounded-lg font-medium transition-colors flex items-center gap-2 text-xs cursor-pointer', theme.primaryButton)}
                            >
                                <Zap className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span>{t('scheduler.ui.enableAdvanced', 'Enable Advanced Mode')}</span>
                            </button>
                        )}
                    </div>
                </div>
            </div>

            {/* Guardian Watchdog Section */}
            <div className="border border-[var(--border)] rounded-xl p-5 bg-[var(--surface)]">
                <div className="flex flex-col md:flex-row gap-6 items-center">
                    <div className="flex-1 space-y-4">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                                <div className="w-10 h-10 bg-amber-500/12 border border-amber-500/25 rounded-lg text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                                    <Shield className="w-5 h-5" strokeWidth={1.5} />
                                </div>
                                <div>
                                    <h2 className="text-base font-semibold text-[var(--text-primary)]">{t('scheduler.ui.watchdogTitle', 'Guardian Watchdog')}</h2>
                                    <p className="text-xs text-amber-600 dark:text-amber-400 font-medium">{t('scheduler.ui.watchdogSubtitle', 'Automatic Process Crash Guard')}</p>
                                </div>
                            </div>
                            <button
                                role="switch"
                                aria-checked={settings.watchdogEnabled}
                                aria-label={t('scheduler.ui.watchdogTitle', 'Guardian Watchdog')}
                                onClick={() => handleSave({ ...settings, watchdogEnabled: !settings.watchdogEnabled })}
                                className={cn(
                                    'relative w-12 h-6 rounded-full transition-colors flex-shrink-0 cursor-pointer border',
                                    settings.watchdogEnabled
                                        ? 'bg-amber-500 border-amber-400/50'
                                        : 'bg-[var(--bg-deep)] border-[var(--border-hover)]'
                                )}
                            >
                                <span
                                    className={cn(
                                        'block w-4 h-4 rounded-full bg-white transition-transform',
                                        settings.watchdogEnabled ? 'translate-x-7' : 'translate-x-1'
                                    )}
                                />
                            </button>
                        </div>
                        <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                            {t('scheduler.ui.watchdogDescA', 'The')} <span className="font-semibold text-[var(--text-primary)]">{t('scheduler.ui.watchdogHeartbeat', 'Watchdog Heartbeat')}</span> {t('scheduler.ui.watchdogDescB', 'continuously monitors server connectivity and process status. If the server process crashes or terminates unexpectedly, it automatically initiates a secure recovery restart sequence.')}
                        </p>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[var(--bg-deep)] p-4 border border-[var(--border)] rounded-xl text-xs">
                            <div className="space-y-0.5">
                                <span className="text-[var(--text-muted)] block">{t('scheduler.ui.checkSpeed', 'Check Speed')}</span>
                                <span className="text-amber-600 dark:text-amber-400 font-mono font-medium">{t('scheduler.ui.fifteenSeconds', '15s')}</span>
                            </div>
                            <div className="space-y-0.5">
                                <span className="text-[var(--text-muted)] block">{t('scheduler.ui.safeGuards', 'Safe-Guards')}</span>
                                <span className="text-emerald-600 dark:text-[#4cc38a] font-medium">{t('scheduler.ui.enabledUpper', 'Enabled')}</span>
                            </div>
                            <div className="space-y-0.5">
                                <span className="text-[var(--text-muted)] block">{t('scheduler.ui.autoRestart', 'Auto-Restart')}</span>
                                <span className={cn('font-medium', settings.watchdogEnabled ? 'text-amber-600 dark:text-amber-400' : 'text-[var(--text-muted)]')}>{settings.watchdogEnabled ? t('scheduler.ui.on', 'On') : t('scheduler.ui.off', 'Off')}</span>
                            </div>
                            <div className="space-y-0.5">
                                <span className="text-[var(--text-muted)] block">{t('scheduler.ui.lastBeat', 'Last Beat')}</span>
                                <span className={cn('font-medium', theme.accentText)}>{t('scheduler.ui.justNow', 'Just now')}</span>
                            </div>
                        </div>
                    </div>

                    <div className="w-full md:w-56 h-36 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl flex flex-col items-center justify-center gap-2.5 shrink-0">
                        <div className={cn(
                            'w-10 h-10 rounded-lg border flex items-center justify-center',
                            settings.watchdogEnabled
                                ? 'bg-amber-500/12 border-amber-500/30 text-amber-600 dark:text-amber-400'
                                : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)]'
                        )}>
                            <Shield className="w-5 h-5" strokeWidth={1.5} />
                        </div>
                        <div className="text-center">
                            <p className="text-xs font-medium text-[var(--text-primary)]">{t('scheduler.ui.monitoringService', 'Monitoring Service')}</p>
                            <p className="text-xs text-[var(--text-muted)] mt-0.5 flex items-center gap-1.5 justify-center">
                                <span className={cn('w-1.5 h-1.5 rounded-full inline-block shrink-0', settings.watchdogEnabled ? 'bg-emerald-500' : 'bg-[var(--text-muted)]')} />
                                <span>{settings.watchdogEnabled ? t('scheduler.ui.activeHeartbeat', 'Active') : t('scheduler.ui.inactiveStandby', 'Inactive')}</span>
                            </p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Configured Tasks List */}
            {settings.mode === 'advanced' && (
                <div className="space-y-4 pt-2">
                    <div className="flex items-center justify-between gap-3">
                        <div>
                            <h3 className="text-base font-semibold text-[var(--text-primary)]">{t('scheduler.scheduledTasks')}</h3>
                            <p className="text-xs text-[var(--text-secondary)]">{t('scheduler.ui.tasksSubtitle', 'Automated server events and RCON cron jobs')}</p>
                        </div>
                        <button
                            onClick={() => {
                                setEditingTaskId(null);
                                setNewTaskName('');
                                setNewTaskType('restart');
                                setCronSchedule('0 */6 * * *');
                                setCustomCron('');
                                setPreWarning(5);
                                setCustomCommand('');
                                setAnnouncementMsg('');
                                setIsTaskModalOpen(true);
                            }}
                            className={cn('flex items-center gap-2 h-9 px-4 rounded-lg transition-colors font-medium text-xs cursor-pointer', theme.primaryButton)}
                        >
                            <Plus className="w-4 h-4" strokeWidth={1.5} />
                            <span>{t('scheduler.addTask')}</span>
                        </button>
                    </div>

                    {tasks.length === 0 ? (
                        <div className="bg-[var(--surface)] border border-dashed border-[var(--border)] rounded-xl p-10 text-center flex flex-col items-center justify-center gap-3">
                            <div className={cn('w-11 h-11 rounded-xl border flex items-center justify-center', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                                <Calendar className="w-5 h-5" strokeWidth={1.5} />
                            </div>
                            <h4 className="text-sm font-semibold text-[var(--text-primary)]">{t('scheduler.ui.noTasksTitle', 'No Scheduled Tasks Configured')}</h4>
                            <p className="text-xs text-[var(--text-secondary)] max-w-sm">{t('scheduler.ui.noTasksDesc', 'Create automated server restarts, wild dino wipes, RCON broadcasts, or world save tasks to execute on a set schedule.')}</p>
                            <button
                                onClick={() => {
                                    setEditingTaskId(null);
                                    setNewTaskName('');
                                    setNewTaskType('restart');
                                    setCronSchedule('0 */6 * * *');
                                    setCustomCron('');
                                    setPreWarning(5);
                                    setCustomCommand('');
                                    setAnnouncementMsg('');
                                    setIsTaskModalOpen(true);
                                }}
                                className={cn('mt-1 flex items-center gap-2 h-9 px-4 rounded-lg font-medium text-xs transition-colors cursor-pointer', theme.primaryButton)}
                            >
                                <Plus className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('scheduler.addTask')}</span>
                            </button>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                            {tasks.map(task => {
                                const taskTypeInfo = TASK_TYPES.find(t => t.value === task.taskType) || TASK_TYPES[0];
                                const Icon = taskTypeInfo.icon;
                                const cronHuman = describeCron(task.cronExpression);
                                return (
                                    <div key={task.id} className="bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-xl p-4 transition-colors flex flex-col justify-between space-y-4">
                                        <div className="space-y-3.5">
                                            {/* Top Header */}
                                            <div className="flex justify-between items-start gap-3">
                                                <div className="flex items-center gap-3 min-w-0">
                                                    <div className={cn('w-10 h-10 rounded-lg shrink-0 border border-[var(--border)] flex items-center justify-center', taskTypeInfo.bg)}>
                                                        <Icon className={cn('w-5 h-5', taskTypeInfo.color)} strokeWidth={1.5} />
                                                    </div>
                                                    <div className="overflow-hidden">
                                                        <h4 className="font-semibold text-[var(--text-primary)] text-sm truncate" title={task.taskName || getTaskTypeLabel(taskTypeInfo.labelKey)}>
                                                            {task.taskName || getTaskTypeLabel(taskTypeInfo.labelKey)}
                                                        </h4>
                                                        <div className={cn('text-xs font-medium mt-0.5', theme.accentText)}>
                                                            {getTaskTypeLabel(taskTypeInfo.labelKey)}
                                                        </div>
                                                    </div>
                                                </div>
                                                <button
                                                    role="switch"
                                                    aria-checked={task.enabled}
                                                    aria-label={t('scheduler.toggleTask', 'Toggle Task')}
                                                    onClick={() => handleToggleTask(task.id, task.enabled)}
                                                    className={cn(
                                                        'w-10 h-5 rounded-full relative transition-colors shrink-0 mt-0.5 cursor-pointer border',
                                                        task.enabled ? 'bg-[#30a46c] border-[#30a46c]' : 'bg-[var(--bg-deep)] border-[var(--border-hover)]'
                                                    )}
                                                >
                                                    <div className={cn('absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-white transition-transform', task.enabled ? 'translate-x-5' : 'translate-x-0')} />
                                                </button>
                                            </div>

                                            {/* Schedule Info Box */}
                                            <div className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg p-3 space-y-1.5">
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className={cn('font-mono font-medium text-xs px-2 py-0.5 rounded-[6px] border inline-flex items-center gap-1', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                                                        {task.cronExpression === '@online' && <Zap className="w-3 h-3" strokeWidth={1.5} />}
                                                        <span>{task.cronExpression}</span>
                                                    </span>
                                                    {task.preWarningMinutes > 0 && (
                                                        <span className="text-xs font-medium text-amber-600 dark:text-amber-400 bg-amber-500/12 border border-amber-500/25 px-2 py-0.5 rounded-[6px] shrink-0">
                                                            {t('scheduler.ui.minWarning', { mins: task.preWarningMinutes, defaultValue: `${task.preWarningMinutes}m Warning` })}
                                                        </span>
                                                    )}
                                                </div>
                                                <p className="text-xs text-[var(--text-secondary)] flex items-center gap-1.5 leading-tight">
                                                    <Clock className={cn('w-3.5 h-3.5 shrink-0', theme.accentText)} strokeWidth={1.5} />
                                                    <span>{cronHuman}</span>
                                                </p>
                                            </div>

                                            {/* RCON Broadcast or Command Preview */}
                                            {task.message && (
                                                <div className="text-xs text-[var(--text-secondary)] bg-[var(--bg-deep)] p-2.5 rounded-lg border border-[var(--border)] line-clamp-2 flex items-start gap-1.5">
                                                    <MessageSquare className={cn('w-3.5 h-3.5 shrink-0 mt-0.5', theme.accentText)} strokeWidth={1.5} />
                                                    <span>
                                                        <strong className="text-[var(--text-primary)] mr-1">{t('scheduler.ui.broadcastLabel', 'Broadcast:')}</strong>
                                                        &ldquo;{task.message}&rdquo;
                                                    </span>
                                                </div>
                                            )}
                                            {task.command && task.taskType === 'rcon-command' && (
                                                <div className="text-xs text-emerald-600 dark:text-[#4cc38a] bg-[var(--bg-deep)] p-2.5 rounded-lg border border-[var(--border)] font-mono truncate flex items-center gap-1.5">
                                                    <Terminal className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                                    <span className="truncate">{task.command}</span>
                                                </div>
                                            )}
                                        </div>

                                        {/* Footer Row */}
                                        <div className="flex items-center justify-between pt-3 border-t border-[var(--border)]">
                                            <span className="text-xs text-[var(--text-muted)] flex items-center gap-1.5">
                                                <span>{t('scheduler.lastRun')}:</span>
                                                <span className="text-[var(--text-secondary)] font-mono tabular-nums">{task.lastRun ? new Date(task.lastRun).toLocaleString() : t('common.never', 'Never')}</span>
                                            </span>
                                            <div className="flex items-center gap-1">
                                                <button
                                                    onClick={() => handleEditTask(task)}
                                                    aria-label={t('common.edit', 'Edit')}
                                                    className="h-7 w-7 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-md transition-colors cursor-pointer"
                                                    title={t('common.edit', 'Edit')}
                                                >
                                                    <Pencil className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                </button>
                                                <button
                                                    onClick={() => handleDeleteClick(task.id)}
                                                    aria-label={t('common.delete', 'Delete')}
                                                    className="h-7 w-7 flex items-center justify-center text-[var(--text-muted)] hover:text-rose-500 hover:bg-rose-500/10 rounded-md transition-colors cursor-pointer"
                                                    title={t('common.delete', 'Delete')}
                                                >
                                                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}

            {/* Add/Edit Task Modal - 2-Column Split Design */}
            {isTaskModalOpen && createPortal(
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="modal-title"
                    className="fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-4 md:p-6"
                    onClick={(e) => { if (e.target === e.currentTarget) { setIsTaskModalOpen(false); setEditingTaskId(null); } }}
                >
                    <div className="bg-[var(--surface)] border border-[var(--border-hover)] rounded-2xl w-full max-w-4xl shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
                        {/* Modal Header */}
                        <div className="px-6 py-4 border-b border-[var(--border)] bg-[var(--bg-deep)] shrink-0 flex items-center justify-between">
                            <div className="flex items-center gap-3">
                                <div className={cn('w-9 h-9 rounded-lg border flex items-center justify-center shrink-0', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                                    {editingTaskId !== null ? <Pencil className="w-4 h-4" strokeWidth={1.5} /> : <Plus className="w-4 h-4" strokeWidth={1.5} />}
                                </div>
                                <div>
                                    <h2 id="modal-title" className="text-base font-semibold text-[var(--text-primary)]">
                                        {editingTaskId !== null ? t('scheduler.editScheduledTask', 'Edit Scheduled Task') : t('scheduler.addScheduledTask')}
                                    </h2>
                                    <p className="text-xs text-[var(--text-secondary)]">
                                        {editingTaskId !== null
                                            ? t('scheduler.editTaskDesc', 'Modify the task configuration below')
                                            : t('scheduler.addTaskDesc', 'Configure a new automated task')}
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => { setIsTaskModalOpen(false); setEditingTaskId(null); }}
                                className="h-8 w-8 flex items-center justify-center hover:bg-[var(--surface-hover)] rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                                aria-label={t('common.close', 'Close')}
                            >
                                <X className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                        </div>

                        {/* Modal Body - 2 Columns */}
                        <div className="p-6 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-5 theme-scrollbar">
                            {/* Left Column: Task Identity & Type */}
                            <div className="space-y-5 bg-[var(--bg-deep)] p-5 rounded-xl border border-[var(--border)] flex flex-col justify-between">
                                <div className="space-y-4">
                                    {/* Task Name */}
                                    <div>
                                        <label htmlFor="new-task-name" className="text-xs font-medium text-[var(--text-secondary)] mb-1.5 flex items-center justify-between">
                                            <span>{t('scheduler.taskName')}</span>
                                            <span className="text-xs text-[var(--text-muted)] font-normal">({t('common.optional')})</span>
                                        </label>
                                        <input
                                            id="new-task-name"
                                            type="text"
                                            value={newTaskName}
                                            onChange={(e) => setNewTaskName(e.target.value)}
                                            placeholder={t('scheduler.taskNamePlaceholder')}
                                            className="w-full h-10 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] text-sm placeholder:text-[var(--text-muted)]"
                                        />
                                    </div>

                                    {/* Task Type */}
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
                                                            'flex items-center gap-2.5 p-2.5 rounded-lg border text-left transition-colors cursor-pointer',
                                                            active
                                                                ? theme.activeRow
                                                                : 'bg-[var(--surface)] border-[var(--border)] hover:border-[var(--border-hover)] hover:bg-[var(--surface-hover)]',
                                                            isLastOdd && 'col-span-2'
                                                        )}
                                                    >
                                                        <div className={cn('p-1.5 rounded-md', type.bg)}>
                                                            <Icon className={cn('w-4 h-4', type.color)} strokeWidth={1.5} />
                                                        </div>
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
                                    <Info className={cn('w-4 h-4 shrink-0 mt-0.5', theme.accentText)} strokeWidth={1.5} />
                                    <span>{t('scheduler.ui.taskTypeHint', 'Select a task type to configure standard maintenance or execution routines.')}</span>
                                </div>
                            </div>

                            {/* Right Column: Schedule & Options */}
                            <div className="space-y-4 bg-[var(--bg-deep)] p-5 rounded-xl border border-[var(--border)]">
                                {/* Schedule Configuration */}
                                <div>
                                    <label htmlFor="new-task-schedule" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t('scheduler.schedule')}</label>
                                    <CustomDropdown
                                        options={[
                                            { value: '0 */1 * * *', label: t('scheduler.ui.every1Hour', 'Every 1 Hour'), desc: t('scheduler.ui.runsEveryHour', 'Runs every single hour'), icon: Clock },
                                            { value: '0 */3 * * *', label: `${t('scheduler.every')} 3 ${t('scheduler.hours')}`, desc: t('scheduler.ui.runs8xDay', 'Runs 8 times per day'), icon: Clock },
                                            { value: '0 */6 * * *', label: `${t('scheduler.every')} 6 ${t('scheduler.hours')}`, desc: t('scheduler.ui.runs4xDay', 'Runs 4 times per day'), icon: Clock },
                                            { value: '0 */12 * * *', label: `${t('scheduler.every')} 12 ${t('scheduler.hours')}`, desc: t('scheduler.ui.runsTwiceDay', 'Runs twice a day'), icon: Clock },
                                            { value: '0 4 * * *', label: `${t('scheduler.daily')} ${t('scheduler.at')} 4:00 AM`, desc: t('scheduler.ui.runsNightly', 'Runs once every night'), icon: Calendar },
                                            { value: '@online', label: t('scheduler.onServerOnline', 'When Server Comes Online'), desc: t('scheduler.ui.runsOnStartup', 'Executes on server startup'), icon: Zap },
                                            { value: 'custom', label: t('scheduler.ui.customCron', 'Custom Cron Expression'), desc: t('scheduler.ui.customCronDesc', 'Define your own cron schedule'), icon: Terminal },
                                        ]}
                                        value={cronSchedule}
                                        onChange={(val) => setCronSchedule(String(val))}
                                    />

                                    {cronSchedule === 'custom' && (
                                        <div className="mt-3 space-y-2.5">
                                            <div className="relative">
                                                <input
                                                    type="text"
                                                    aria-label={t('scheduler.ui.customCron', 'Custom Cron Expression')}
                                                    value={customCron}
                                                    onChange={(e) => setCustomCron(e.target.value)}
                                                    placeholder={t('scheduler.ui.cronPlaceholder', 'e.g. 0 3 * * 0')}
                                                    className="w-full h-10 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 text-[var(--text-primary)] font-mono text-sm focus:border-[var(--border-hover)] focus:outline-none placeholder:text-[var(--text-muted)]"
                                                />
                                                {customCron && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setCustomCron('')}
                                                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] text-xs font-mono bg-[var(--surface-hover)] px-1.5 py-0.5 rounded border border-[var(--border)] cursor-pointer"
                                                    >
                                                        {t('scheduler.ui.clear', 'clear')}
                                                    </button>
                                                )}
                                            </div>

                                            {/* Format Legend */}
                                            <div className="flex items-center justify-between text-[11px] font-mono text-[var(--text-muted)] px-1">
                                                <span>{t('scheduler.ui.cronMinute', 'MIN')}</span>
                                                <span>{t('scheduler.ui.cronHour', 'HOUR')}</span>
                                                <span>{t('scheduler.ui.cronDom', 'DOM')}</span>
                                                <span>{t('scheduler.ui.cronMonth', 'MON')}</span>
                                                <span>{t('scheduler.ui.cronDow', 'DOW')}</span>
                                            </div>

                                            {/* Quick Preset Chips */}
                                            <div>
                                                <span className="block text-xs font-medium text-[var(--text-muted)] mb-1.5">{t('scheduler.ui.quickPresets', 'Quick Presets')}</span>
                                                <div className="flex flex-wrap gap-1.5">
                                                    {[
                                                        { label: t('scheduler.ui.every15m', 'Every 15m'), expr: '*/15 * * * *' },
                                                        { label: t('scheduler.ui.every30m', 'Every 30m'), expr: '*/30 * * * *' },
                                                        { label: t('scheduler.ui.every2h', 'Every 2h'), expr: '0 */2 * * *' },
                                                        { label: t('scheduler.ui.midnight', 'Midnight'), expr: '0 0 * * *' },
                                                        { label: t('scheduler.ui.sunday3am', 'Sunday 3 AM'), expr: '0 3 * * 0' },
                                                    ].map(preset => (
                                                        <button
                                                            key={preset.expr}
                                                            type="button"
                                                            onClick={() => setCustomCron(preset.expr)}
                                                            className={cn(
                                                                'px-2.5 py-1 rounded-md text-xs font-mono transition-colors border cursor-pointer',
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

                                    {/* Human Readable Cron Explanation */}
                                    <div className={cn('mt-2.5 text-xs bg-[var(--surface)] border px-3 py-2 rounded-lg font-mono flex items-center gap-2', theme.accentBorder, theme.accentText)}>
                                        <Terminal className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                                        <span>{describeCron(cronSchedule === 'custom' ? customCron : cronSchedule)}</span>
                                    </div>
                                </div>

                                {/* Dynamic Fields: RCON Command */}
                                {newTaskType === 'rcon-command' && (
                                    <div>
                                        <label htmlFor="new-task-rcon" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t('scheduler.rconCommand')}</label>
                                        <input
                                            id="new-task-rcon"
                                            type="text"
                                            value={customCommand}
                                            onChange={(e) => setCustomCommand(e.target.value)}
                                            placeholder={t('scheduler.enterRcon')}
                                            className="w-full h-10 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] font-mono text-sm placeholder:text-[var(--text-muted)]"
                                        />
                                    </div>
                                )}

                                {/* Automated RCON Broadcast Message */}
                                <div className="space-y-2">
                                    <label htmlFor="new-task-announcement" className="text-xs font-medium text-[var(--text-secondary)] flex items-center justify-between">
                                        <span>{t('scheduler.ui.broadcastTitle', 'Automated RCON Broadcast Message')}</span>
                                        <span className="text-xs text-[var(--text-muted)] font-normal">({t('common.optional')})</span>
                                    </label>
                                    <div className="relative">
                                        <textarea
                                            id="new-task-announcement"
                                            value={announcementMsg}
                                            onChange={(e) => setAnnouncementMsg(e.target.value)}
                                            placeholder={t('scheduler.ui.broadcastPlaceholder', 'e.g. Server Notice: Scheduled task executing in {mins} minutes')}
                                            className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 py-2.5 text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] min-h-[80px] text-sm placeholder:text-[var(--text-muted)] resize-none font-sans"
                                        />
                                        {announcementMsg && (
                                            <button
                                                type="button"
                                                onClick={() => setAnnouncementMsg('')}
                                                className="absolute right-2.5 bottom-2.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] text-xs font-mono bg-[var(--surface-hover)] px-1.5 py-0.5 rounded border border-[var(--border)] cursor-pointer"
                                            >
                                                {t('scheduler.ui.clear', 'clear')}
                                            </button>
                                        )}
                                    </div>

                                    {/* Broadcast Message Preset Template Chips */}
                                    <div>
                                        <div className="flex items-center justify-between text-xs text-[var(--text-muted)] mb-1.5">
                                            <span>{t('scheduler.ui.quickTemplates', 'Quick Message Templates')}</span>
                                            <span className={cn('font-mono', theme.accentText)}>{t('scheduler.ui.tags', 'Tags:')} {'{mins}'}, {'{server}'}</span>
                                        </div>
                                        <div className="flex flex-wrap gap-1.5">
                                            {[
                                                { label: t('scheduler.ui.tplRestart', 'Restart Warning'), text: t('scheduler.ui.tplRestartText', 'Server restart in {mins} minutes. Please find a safe location and log off.') },
                                                { label: t('scheduler.ui.tplDino', 'Dino Wipe Notice'), text: t('scheduler.ui.tplDinoText', 'Wild Dino Wipe executing in {mins} minutes. Finish taming now.') },
                                                { label: t('scheduler.ui.tplSave', 'Save Snapshot'), text: t('scheduler.ui.tplSaveText', 'World Save Snapshot taking place in {mins} minutes.') },
                                                { label: t('scheduler.ui.tplMaintenance', 'Maintenance'), text: t('scheduler.ui.tplMaintenanceText', 'Scheduled server maintenance starting in {mins} minutes.') },
                                            ].map(tpl => (
                                                <button
                                                    key={tpl.label}
                                                    type="button"
                                                    onClick={() => setAnnouncementMsg(tpl.text)}
                                                    className={cn(
                                                        'px-2.5 py-1 rounded-md text-xs transition-colors border font-medium cursor-pointer',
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
                                    <p className="text-xs text-[var(--text-muted)]">{t('scheduler.ui.broadcastHint', 'Sent in-game over RCON to all online players prior to task execution.')}</p>
                                </div>

                                {/* Pre-Warning Minutes */}
                                <div>
                                    <label htmlFor="new-task-warning" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t('scheduler.preWarning')}</label>
                                    <NumberInput
                                        id="new-task-warning"
                                        integer
                                        min={0}
                                        value={preWarning}
                                        onValueChange={setPreWarning}
                                        className="w-full h-10 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 text-[var(--text-primary)] focus:outline-none text-sm font-mono tabular-nums"
                                    />
                                    <p className="text-xs text-[var(--text-muted)] mt-1 leading-normal">{t('scheduler.preWarningDesc')}</p>
                                </div>
                            </div>
                        </div>

                        {/* Modal Footer */}
                        <div className="px-6 py-4 border-t border-[var(--border)] bg-[var(--bg-deep)] flex justify-end gap-2.5 shrink-0">
                            <button
                                onClick={() => { setIsTaskModalOpen(false); setEditingTaskId(null); }}
                                className="h-9 px-4 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg font-medium text-xs transition-colors border border-[var(--border)] cursor-pointer"
                            >
                                {t('common.cancel')}
                            </button>
                            <button
                                onClick={handleCreateTask}
                                className={cn('h-9 px-4 rounded-lg font-medium text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer', theme.primaryButton)}
                            >
                                {editingTaskId !== null ? <Pencil className="w-3.5 h-3.5" strokeWidth={1.5} /> : <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                <span>{editingTaskId !== null ? t('common.saveChanges', 'Save Changes') : t('scheduler.createTask')}</span>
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
                title={t('common.confirmDelete', 'Confirm Deletion')}
                message={t('scheduler.confirmDeleteMsg', 'Are you sure you want to delete this task? This action cannot be undone.')}
                confirmText={t('common.delete', 'Delete')}
                cancelText={t('common.cancel', 'Cancel')}
                variant="danger"
            />
        </div>
    );
}
