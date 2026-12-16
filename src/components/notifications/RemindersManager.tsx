import { useMemo, useState } from 'react';
import {
    BellRing,
    Calendar,
    Clock,
    Edit2,
    Plus,
    Repeat,
    Server as ServerIcon,
    Sparkles,
    Trash2,
    X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { cn } from '../../utils/helpers';
import { getEngineTheme } from '../../utils/gameTheme';
import { useGameStore } from '../../stores/gameStore';
import { useServerStore } from '../../stores/serverStore';
import { useAseServerStore } from '../../ase/stores/aseServerStore';
import { useNotificationStore } from '../../stores/notificationStore';
import { NumberInput } from '../ui/NumberInput';
import type {
    AppReminder,
    CreateReminderRequest,
    NotificationSeverity,
    ReminderScheduleType,
} from '../../types/notifications';

const WEEKDAY_LABELS = [
    { idx: '0', short: 'Sun' },
    { idx: '1', short: 'Mon' },
    { idx: '2', short: 'Tue' },
    { idx: '3', short: 'Wed' },
    { idx: '4', short: 'Thu' },
    { idx: '5', short: 'Fri' },
    { idx: '6', short: 'Sat' },
];

const EMPTY_FORM: CreateReminderRequest = {
    title: '',
    message: '',
    scheduleType: 'daily',
    remindAtTime: '09:00',
    daysOfWeek: '1,2,3,4,5',
    remindAtDatetime: '',
    intervalMinutes: 120,
    severity: 'info',
    serverId: null,
    serverType: 'global',
    enabled: true,
    notifyNativeOs: true,
    includeInDailySummary: true,
};

function defaultOnceDatetime(): string {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function RemindersManager() {
    const { t } = useTranslation();
    const { activeGame } = useGameStore();
    const theme = getEngineTheme(activeGame);
    const asaServers = useServerStore((s) => s.servers);
    const aseServers = useAseServerStore((s) => s.servers);

    const {
        reminders,
        addReminder,
        editReminder,
        toggleReminderEnabled,
        removeReminder,
    } = useNotificationStore();

    const [isFormOpen, setIsFormOpen] = useState(false);
    const [editingId, setEditingId] = useState<number | null>(null);
    const [saving, setSaving] = useState(false);
    const [form, setForm] = useState<CreateReminderRequest>({
        ...EMPTY_FORM,
        remindAtDatetime: defaultOnceDatetime(),
    });

    const toggleTrackClass = activeGame === 'ASE' ? 'peer-checked:bg-amber-500' : 'peer-checked:bg-sky-500';

    const serverOptions = useMemo(() => {
        const list: Array<{ key: string; label: string; serverId: number | null; serverType: 'ASA' | 'ASE' | 'global' }> = [
            {
                key: 'global',
                label: t('notifications.reminders.globalScope', 'All servers (Global)'),
                serverId: null,
                serverType: 'global',
            },
        ];
        for (const s of asaServers) {
            list.push({ key: `ASA:${s.id}`, label: `ASA — ${s.name}`, serverId: s.id, serverType: 'ASA' });
        }
        for (const s of aseServers) {
            list.push({ key: `ASE:${s.id}`, label: `ASE — ${s.name}`, serverId: s.id, serverType: 'ASE' });
        }
        return list;
    }, [asaServers, aseServers, t]);

    const selectedScopeKey =
        form.serverType === 'global' || form.serverId == null
            ? 'global'
            : `${form.serverType}:${form.serverId}`;

    const openCreate = (preset?: Partial<CreateReminderRequest>) => {
        setEditingId(null);
        setForm({
            ...EMPTY_FORM,
            remindAtDatetime: defaultOnceDatetime(),
            ...preset,
        });
        setIsFormOpen(true);
    };

    const openEdit = (r: AppReminder) => {
        setEditingId(r.id);
        setForm({
            title: r.title,
            message: r.message,
            scheduleType: (r.scheduleType as ReminderScheduleType) || 'daily',
            remindAtTime: r.remindAtTime || '09:00',
            daysOfWeek: r.daysOfWeek || '0,1,2,3,4,5,6',
            remindAtDatetime: r.remindAtDatetime || defaultOnceDatetime(),
            intervalMinutes: r.intervalMinutes || 60,
            severity: (r.severity as NotificationSeverity) || 'info',
            serverId: r.serverId,
            serverType: (r.serverType as 'ASA' | 'ASE' | 'global') || 'global',
            enabled: r.enabled,
            notifyNativeOs: r.notifyNativeOs,
            includeInDailySummary: r.includeInDailySummary,
        });
        setIsFormOpen(true);
    };

    const toggleWeekday = (idx: string) => {
        const current = new Set(
            form.daysOfWeek
                .split(',')
                .map((d) => d.trim())
                .filter(Boolean)
        );
        if (current.has(idx)) {
            current.delete(idx);
        } else {
            current.add(idx);
        }
        const sorted = Array.from(current).sort((a, b) => Number(a) - Number(b));
        setForm((prev) => ({
            ...prev,
            daysOfWeek: sorted.length > 0 ? sorted.join(',') : '0,1,2,3,4,5,6',
        }));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!form.title.trim()) {
            toast.error(t('notifications.reminders.titleRequired', 'Reminder title is required'));
            return;
        }
        setSaving(true);
        try {
            const payload: CreateReminderRequest = {
                ...form,
                title: form.title.trim(),
                message: form.message.trim(),
                remindAtDatetime: form.scheduleType === 'once' ? (form.remindAtDatetime || defaultOnceDatetime()) : null,
            };
            if (editingId !== null) {
                await editReminder(editingId, payload);
                toast.success(t('notifications.reminders.updated', 'Reminder updated'));
            } else {
                await addReminder(payload);
                toast.success(t('notifications.reminders.created', 'Reminder scheduled'));
            }
            setIsFormOpen(false);
            setEditingId(null);
        } catch (err) {
            toast.error(String(err));
        } finally {
            setSaving(false);
        }
    };

    const handleToggle = async (r: AppReminder) => {
        try {
            await toggleReminderEnabled(r.id, !r.enabled);
        } catch (err) {
            toast.error(String(err));
        }
    };

    const handleDelete = async (id: number) => {
        try {
            await removeReminder(id);
            toast.success(t('notifications.reminders.deleted', 'Reminder deleted'));
        } catch (err) {
            toast.error(String(err));
        }
    };

    const formatScheduleLabel = (r: AppReminder) => {
        if (r.scheduleType === 'once') {
            return r.remindAtDatetime ? r.remindAtDatetime.replace('T', ' ') : 'One-time';
        }
        if (r.scheduleType === 'interval') {
            return `Every ${r.intervalMinutes}m`;
        }
        if (r.scheduleType === 'weekly') {
            const days = r.daysOfWeek
                .split(',')
                .map((d) => WEEKDAY_LABELS.find((w) => w.idx === d.trim())?.short)
                .filter(Boolean)
                .join(', ');
            return `${days || 'Weekly'} @ ${r.remindAtTime}`;
        }
        return `Daily @ ${r.remindAtTime}`;
    };

    const findServerName = (r: AppReminder) => {
        if (r.serverId == null || r.serverType === 'global') return null;
        const pool = r.serverType === 'ASE' ? aseServers : asaServers;
        const found = pool.find((s) => s.id === r.serverId);
        return found ? `${r.serverType}: ${found.name}` : `${r.serverType} #${r.serverId}`;
    };

    return (
        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3.5">
                    <div className={cn('p-2.5 rounded-lg border shrink-0 bg-[var(--bg-deep)] border-[var(--border)]', theme.accentText)}>
                        <BellRing className="w-5 h-5" strokeWidth={1.5} />
                    </div>
                    <div>
                        <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                            {t('notifications.reminders.title', 'Scheduled Reminders')}
                        </h2>
                        <p className="text-sm text-[var(--text-secondary)] mt-0.5">
                            {t(
                                'notifications.reminders.subtitle',
                                'Create recurring daily, weekly, interval, or one-time maintenance reminders that fire in the background and appear in your daily summary.'
                            )}
                        </p>
                    </div>
                </div>

                <button
                    type="button"
                    onClick={() => openCreate()}
                    className={cn(
                        'inline-flex items-center gap-2 h-9 px-3.5 rounded-[8px] text-xs font-medium transition-colors cursor-pointer shrink-0',
                        theme.primaryButton
                    )}
                >
                    <Plus className="w-4 h-4" strokeWidth={1.75} />
                    <span>{t('notifications.reminders.addButton', 'New reminder')}</span>
                </button>
            </div>

            {/* Quick Presets */}
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-[var(--text-muted)] inline-flex items-center gap-1.5 mr-1">
                    <Sparkles className="w-3.5 h-3.5" strokeWidth={1.5} />
                    {t('notifications.reminders.quickTemplates', 'Quick templates:')}
                </span>
                <button
                    type="button"
                    onClick={() =>
                        openCreate({
                            title: t('notifications.reminders.presetBackupTitle', 'Verify Off-Site World Backups'),
                            message: t('notifications.reminders.presetBackupBody', 'Check recent cluster backups and storage space.'),
                            scheduleType: 'daily',
                            remindAtTime: '20:00',
                        })
                    }
                    className="h-7 px-2.5 rounded-[6px] bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                >
                    {t('notifications.reminders.presetBackupChip', '+ Daily Backup Audit')}
                </button>
                <button
                    type="button"
                    onClick={() =>
                        openCreate({
                            title: t('notifications.reminders.presetModsTitle', 'Review Workshop / CurseForge Mod Updates'),
                            message: t('notifications.reminders.presetModsBody', 'Inspect mod compatibility and pending updates before weekend peak.'),
                            scheduleType: 'weekly',
                            daysOfWeek: '5',
                            remindAtTime: '17:00',
                        })
                    }
                    className="h-7 px-2.5 rounded-[6px] bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                >
                    {t('notifications.reminders.presetModsChip', '+ Weekly Mod Review')}
                </button>
                <button
                    type="button"
                    onClick={() =>
                        openCreate({
                            title: t('notifications.reminders.presetRestartTitle', 'Check RCON & Player Queue'),
                            message: t('notifications.reminders.presetRestartBody', 'Inspect player ping, active sessions, and server memory headroom.'),
                            scheduleType: 'interval',
                            intervalMinutes: 240,
                        })
                    }
                    className="h-7 px-2.5 rounded-[6px] bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                >
                    {t('notifications.reminders.presetHealthChip', '+ 4h Health Reminder')}
                </button>
            </div>

            {/* Inline Create / Edit Drawer */}
            {isFormOpen && (
                <form
                    onSubmit={handleSubmit}
                    className="p-5 rounded-xl bg-[var(--bg-deep)] border border-[var(--border-hover)] space-y-4"
                >
                    <div className="flex items-center justify-between">
                        <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                            {editingId !== null
                                ? t('notifications.reminders.editHeading', 'Edit Reminder')
                                : t('notifications.reminders.createHeading', 'Create Reminder')}
                        </h3>
                        <button
                            type="button"
                            onClick={() => {
                                setIsFormOpen(false);
                                setEditingId(null);
                            }}
                            className="p-1.5 rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                            aria-label={t('common.close', 'Close')}
                        >
                            <X className="w-4 h-4" strokeWidth={1.5} />
                        </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <label className="block space-y-1.5">
                            <span className="text-xs font-medium text-[var(--text-secondary)]">
                                {t('notifications.reminders.fieldTitle', 'Title')}
                            </span>
                            <input
                                type="text"
                                value={form.title}
                                onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                                placeholder={t('notifications.reminders.titlePlaceholder', 'e.g. Wipe Warning or Mod Check')}
                                className="w-full h-9 px-3 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)]"
                            />
                        </label>

                        <label className="block space-y-1.5">
                            <span className="text-xs font-medium text-[var(--text-secondary)]">
                                {t('notifications.reminders.fieldScope', 'Target server')}
                            </span>
                            <select
                                value={selectedScopeKey}
                                onChange={(e) => {
                                    const match = serverOptions.find((o) => o.key === e.target.value);
                                    if (match) {
                                        setForm((prev) => ({
                                            ...prev,
                                            serverId: match.serverId,
                                            serverType: match.serverType,
                                        }));
                                    }
                                }}
                                className="w-full h-9 px-3 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)]"
                            >
                                {serverOptions.map((opt) => (
                                    <option key={opt.key} value={opt.key}>
                                        {opt.label}
                                    </option>
                                ))}
                            </select>
                        </label>
                    </div>

                    <label className="block space-y-1.5">
                        <span className="text-xs font-medium text-[var(--text-secondary)]">
                            {t('notifications.reminders.fieldMessage', 'Notes / notification body')}
                        </span>
                        <input
                            type="text"
                            value={form.message}
                            onChange={(e) => setForm((prev) => ({ ...prev, message: e.target.value }))}
                            placeholder={t('notifications.reminders.messagePlaceholder', 'Optional details shown in OS toast & notification center')}
                            className="w-full h-9 px-3 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)]"
                        />
                    </label>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <label className="block space-y-1.5">
                            <span className="text-xs font-medium text-[var(--text-secondary)]">
                                {t('notifications.reminders.fieldScheduleType', 'Schedule')}
                            </span>
                            <select
                                value={form.scheduleType}
                                onChange={(e) =>
                                    setForm((prev) => ({
                                        ...prev,
                                        scheduleType: e.target.value as ReminderScheduleType,
                                    }))
                                }
                                className="w-full h-9 px-3 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)]"
                            >
                                <option value="daily">{t('notifications.reminders.typeDaily', 'Daily at time')}</option>
                                <option value="weekly">{t('notifications.reminders.typeWeekly', 'Weekly on selected days')}</option>
                                <option value="interval">{t('notifications.reminders.typeInterval', 'Repeating interval')}</option>
                                <option value="once">{t('notifications.reminders.typeOnce', 'One-time date & time')}</option>
                            </select>
                        </label>

                        {(form.scheduleType === 'daily' || form.scheduleType === 'weekly') && (
                            <label className="block space-y-1.5">
                                <span className="text-xs font-medium text-[var(--text-secondary)]">
                                    {t('notifications.reminders.fieldTime', 'Trigger time')}
                                </span>
                                <input
                                    type="time"
                                    value={form.remindAtTime}
                                    onChange={(e) => setForm((prev) => ({ ...prev, remindAtTime: e.target.value }))}
                                    className="w-full h-9 px-3 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] text-sm font-mono tabular-nums text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)]"
                                />
                            </label>
                        )}

                        {form.scheduleType === 'interval' && (
                            <div className="space-y-1.5">
                                <span className="text-xs font-medium text-[var(--text-secondary)] block">
                                    {t('notifications.reminders.fieldInterval', 'Interval (minutes)')}
                                </span>
                                <NumberInput
                                    integer
                                    min={5}
                                    max={10080}
                                    value={String(form.intervalMinutes)}
                                    onValueChange={(n) => setForm((prev) => ({ ...prev, intervalMinutes: Math.max(5, n) }))}
                                    className="w-full h-9 px-3 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] text-sm font-mono tabular-nums text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)]"
                                />
                            </div>
                        )}

                        {form.scheduleType === 'once' && (
                            <label className="block space-y-1.5">
                                <span className="text-xs font-medium text-[var(--text-secondary)]">
                                    {t('notifications.reminders.fieldDatetime', 'Date & time')}
                                </span>
                                <input
                                    type="datetime-local"
                                    value={form.remindAtDatetime || ''}
                                    onChange={(e) => setForm((prev) => ({ ...prev, remindAtDatetime: e.target.value }))}
                                    className="w-full h-9 px-3 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] text-sm font-mono tabular-nums text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)]"
                                />
                            </label>
                        )}

                        <label className="block space-y-1.5">
                            <span className="text-xs font-medium text-[var(--text-secondary)]">
                                {t('notifications.reminders.fieldSeverity', 'Priority')}
                            </span>
                            <select
                                value={form.severity}
                                onChange={(e) =>
                                    setForm((prev) => ({
                                        ...prev,
                                        severity: e.target.value as NotificationSeverity,
                                    }))
                                }
                                className="w-full h-9 px-3 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)]"
                            >
                                <option value="info">{t('notifications.severity.info', 'Info')}</option>
                                <option value="warning">{t('notifications.severity.warning', 'Important Warning')}</option>
                            </select>
                        </label>
                    </div>

                    {form.scheduleType === 'weekly' && (
                        <div className="space-y-1.5">
                            <span className="text-xs font-medium text-[var(--text-secondary)] block">
                                {t('notifications.reminders.fieldDays', 'Days of week')}
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                                {WEEKDAY_LABELS.map((d) => {
                                    const active = form.daysOfWeek
                                        .split(',')
                                        .map((x) => x.trim())
                                        .includes(d.idx);
                                    return (
                                        <button
                                            key={d.idx}
                                            type="button"
                                            onClick={() => toggleWeekday(d.idx)}
                                            className={cn(
                                                'h-8 px-3 rounded-[6px] border text-xs font-medium transition-colors cursor-pointer',
                                                active
                                                    ? cn(theme.accentSoftBg, theme.accentBorder, theme.accentText)
                                                    : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                            )}
                                        >
                                            {d.short}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-[var(--border)]">
                        <div className="flex flex-wrap items-center gap-5">
                            <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={form.notifyNativeOs}
                                    onChange={(e) => setForm((prev) => ({ ...prev, notifyNativeOs: e.target.checked }))}
                                    className="rounded border-[var(--border)]"
                                />
                                <span>{t('notifications.reminders.optionOs', 'Trigger native OS notification')}</span>
                            </label>
                            <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={form.includeInDailySummary}
                                    onChange={(e) => setForm((prev) => ({ ...prev, includeInDailySummary: e.target.checked }))}
                                    className="rounded border-[var(--border)]"
                                />
                                <span>{t('notifications.reminders.optionSummary', 'Include in daily reminder summary')}</span>
                            </label>
                        </div>

                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => {
                                    setIsFormOpen(false);
                                    setEditingId(null);
                                }}
                                className="h-9 px-3.5 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                            >
                                {t('common.cancel', 'Cancel')}
                            </button>
                            <button
                                type="submit"
                                disabled={saving}
                                className={cn(
                                    'h-9 px-4 rounded-[8px] text-xs font-medium transition-colors cursor-pointer disabled:opacity-50',
                                    theme.primaryButton
                                )}
                            >
                                {saving
                                    ? t('common.saving', 'Saving')
                                    : editingId !== null
                                      ? t('common.saveChanges', 'Save changes')
                                      : t('notifications.reminders.saveNew', 'Create reminder')}
                            </button>
                        </div>
                    </div>
                </form>
            )}

            {/* Reminder List */}
            {reminders.length === 0 ? (
                <div className="p-8 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] text-center">
                    <Clock className="w-7 h-7 text-[var(--text-muted)] mx-auto mb-2 opacity-60" strokeWidth={1.5} />
                    <p className="text-sm font-medium text-[var(--text-primary)]">
                        {t('notifications.reminders.emptyTitle', 'No reminders configured')}
                    </p>
                    <p className="text-xs text-[var(--text-secondary)] mt-1 max-w-md mx-auto">
                        {t(
                            'notifications.reminders.emptyDesc',
                            'Add a reminder or pick a quick template above to receive background OS alerts and daily summary items even when minimized to tray.'
                        )}
                    </p>
                </div>
            ) : (
                <div className="space-y-2.5">
                    {reminders.map((r) => {
                        const serverLabel = findServerName(r);
                        return (
                            <div
                                key={r.id}
                                className={cn(
                                    'flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-[var(--bg-deep)] border transition-colors',
                                    r.enabled ? 'border-[var(--border)] hover:border-[var(--border-hover)]' : 'border-[var(--border)] opacity-65'
                                )}
                            >
                                <div className="min-w-0 flex-1 space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-sm font-medium text-[var(--text-primary)] truncate">
                                            {r.title}
                                        </span>
                                        <span className="inline-flex items-center gap-1 h-6 px-2 rounded-[6px] bg-[var(--surface)] border border-[var(--border)] text-xs font-mono tabular-nums text-[var(--text-secondary)]">
                                            {r.scheduleType === 'interval' ? (
                                                <Repeat className="w-3 h-3 text-[var(--text-muted)]" strokeWidth={1.5} />
                                            ) : (
                                                <Calendar className="w-3 h-3 text-[var(--text-muted)]" strokeWidth={1.5} />
                                            )}
                                            {formatScheduleLabel(r)}
                                        </span>
                                        {serverLabel && (
                                            <span className="inline-flex items-center gap-1 h-6 px-2 rounded-[6px] bg-[var(--surface)] border border-[var(--border)] text-xs text-[var(--text-secondary)]">
                                                <ServerIcon className="w-3 h-3 text-[var(--text-muted)]" strokeWidth={1.5} />
                                                {serverLabel}
                                            </span>
                                        )}
                                        {r.includeInDailySummary && (
                                            <span className="inline-flex items-center h-6 px-2 rounded-[6px] bg-[var(--surface)] border border-[var(--border)] text-xs text-[var(--text-muted)]">
                                                {t('notifications.reminders.summaryBadge', 'Daily Summary')}
                                            </span>
                                        )}
                                    </div>
                                    {r.message && (
                                        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{r.message}</p>
                                    )}
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                    <label className="relative inline-flex items-center cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={r.enabled}
                                            onChange={() => handleToggle(r)}
                                            className="sr-only peer"
                                            aria-label={t('notifications.reminders.toggleLabel', { title: r.title, defaultValue: 'Toggle reminder {{title}}' })}
                                        />
                                        <div
                                            className={cn(
                                                "w-10 h-5 bg-[var(--surface-hover)] rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform",
                                                toggleTrackClass
                                            )}
                                        />
                                    </label>
                                    <button
                                        type="button"
                                        onClick={() => openEdit(r)}
                                        className="w-8 h-8 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                                        title={t('common.edit', 'Edit')}
                                    >
                                        <Edit2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleDelete(r.id)}
                                        className="w-8 h-8 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] hover:bg-rose-500/10 hover:border-rose-500/30 flex items-center justify-center text-[var(--text-secondary)] hover:text-rose-400 transition-colors cursor-pointer"
                                        title={t('common.delete', 'Delete')}
                                    >
                                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
