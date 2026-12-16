import { useEffect, useState } from 'react';
import {
    Bell,
    CalendarCheck,
    Monitor,
    Moon,
    Send,
    ShieldAlert,
    Volume2,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { isPermissionGranted, requestPermission } from '@tauri-apps/plugin-notification';
import { cn } from '../../utils/helpers';
import { getEngineTheme } from '../../utils/gameTheme';
import { useGameStore } from '../../stores/gameStore';
import { useNotificationStore } from '../../stores/notificationStore';
import type { NotificationPreferences } from '../../types/notifications';
import RemindersManager from '../notifications/RemindersManager';

export default function NotificationSettings() {
    const { t } = useTranslation();
    const { activeGame } = useGameStore();
    const theme = getEngineTheme(activeGame);

    const {
        preferences,
        dailySummaryPreview,
        loaded,
        refreshAll,
        updatePreferences,
        sendTest,
        triggerSummaryNow,
    } = useNotificationStore();

    const [osPermission, setOsPermission] = useState<'granted' | 'denied' | 'default' | 'unknown'>('unknown');
    const [testing, setTesting] = useState(false);
    const [sendingSummary, setSendingSummary] = useState(false);

    useEffect(() => {
        if (!loaded) {
            refreshAll();
        }
        isPermissionGranted()
            .then((granted) => setOsPermission(granted ? 'granted' : 'default'))
            .catch(() => setOsPermission('unknown'));
    }, [loaded, refreshAll]);

    const toggleTrackClass = activeGame === 'ASE' ? 'peer-checked:bg-amber-500' : 'peer-checked:bg-sky-500';

    const handlePrefChange = async <K extends keyof NotificationPreferences>(
        key: K,
        value: NotificationPreferences[K]
    ) => {
        const next: NotificationPreferences = {
            ...preferences,
            [key]: value,
        };
        try {
            await updatePreferences(next);
        } catch (err) {
            toast.error(String(err));
        }
    };

    const handleEnableNativeOs = async (enabled: boolean) => {
        if (enabled && osPermission !== 'granted') {
            try {
                const state = await requestPermission();
                setOsPermission(state);
            } catch {
                // Desktop Windows defaults to granted in Tauri plugin
            }
        }
        await handlePrefChange('nativeOsEnabled', enabled);
    };

    const handleSendTest = async () => {
        setTesting(true);
        try {
            await sendTest();
            toast.success(t('notifications.settings.testSent', 'Test notification dispatched to OS and notification center'));
        } catch (err) {
            toast.error(String(err));
        } finally {
            setTesting(false);
        }
    };

    const handleTriggerSummaryNow = async () => {
        setSendingSummary(true);
        try {
            await triggerSummaryNow();
            toast.success(t('notifications.settings.summarySent', 'Daily summary notification sent'));
        } catch (err) {
            toast.error(String(err));
        } finally {
            setSendingSummary(false);
        }
    };

    const categories: Array<{
        key: keyof Pick<
            NotificationPreferences,
            'catCrashes' | 'catLifecycle' | 'catBackups' | 'catUpdates' | 'catReminders'
        >;
        title: string;
        desc: string;
    }> = [
        {
            key: 'catCrashes',
            title: t('notifications.categories.crashes', 'Server crashes & Watchdog auto-recovery'),
            desc: t('notifications.categories.crashesDesc', 'Instant high-priority alert if a server terminates unexpectedly or triggers crash loop protection.'),
        },
        {
            key: 'catLifecycle',
            title: t('notifications.categories.lifecycle', 'Server online, startup timeout & scheduled routines'),
            desc: t('notifications.categories.lifecycleDesc', 'Alerts when servers finish booting online, time out during startup, or finish automated routines.'),
        },
        {
            key: 'catBackups',
            title: t('notifications.categories.backups', 'Automated & manual backups'),
            desc: t('notifications.categories.backupsDesc', 'Notify when world/config backups finish or encounter an error.'),
        },
        {
            key: 'catUpdates',
            title: t('notifications.categories.updates', 'App releases & Steam/Mod updates'),
            desc: t('notifications.categories.updatesDesc', 'Alert when new manager releases or server/mod updates are available.'),
        },
        {
            key: 'catReminders',
            title: t('notifications.categories.reminders', 'Reminders & scheduled daily summary'),
            desc: t('notifications.categories.remindersDesc', 'Deliver scheduled maintenance reminders and the daily fleet status digest.'),
        },
    ];

    return (
        <div className="space-y-6">
            {/* 1. Native OS & Global Delivery */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-start gap-3.5">
                        <div className={cn('p-2.5 rounded-lg border shrink-0 bg-[var(--bg-deep)] border-[var(--border)]', theme.accentText)}>
                            <Bell className="w-5 h-5" strokeWidth={1.5} />
                        </div>
                        <div>
                            <div className="flex flex-wrap items-center gap-2">
                                <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                                    {t('notifications.settings.title', 'Global Notifications & Native OS Alerts')}
                                </h2>
                                {osPermission === 'granted' && (
                                    <span className="inline-flex items-center h-6 px-2 rounded-[6px] bg-emerald-500/10 border border-emerald-500/25 text-emerald-600 dark:text-[#4cc38a] text-xs font-medium">
                                        {t('notifications.settings.osReady', 'OS Ready')}
                                    </span>
                                )}
                            </div>
                            <p className="text-sm text-[var(--text-secondary)] mt-0.5">
                                {t(
                                    'notifications.settings.subtitle',
                                    'Receive native desktop notifications even when minimized to the system tray, plus in-app alerts across ASA and ASE.'
                                )}
                            </p>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={handleSendTest}
                        disabled={testing}
                        className="inline-flex items-center gap-2 h-9 px-3.5 rounded-[8px] border border-[var(--border)] bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-hover)] text-xs font-medium text-[var(--text-primary)] transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                    >
                        <Send className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>{testing ? t('notifications.settings.sending', 'Sending...') : t('notifications.settings.testButton', 'Send test notification')}</span>
                    </button>
                </div>

                <div className="space-y-3">
                    {/* Master switch */}
                    <div className="flex items-center justify-between p-4 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)]">
                        <div className="pr-4">
                            <h3 className="text-sm font-medium text-[var(--text-primary)]">
                                {t('notifications.settings.masterTitle', 'Enable global notification system')}
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                {t('notifications.settings.masterDesc', 'Controls all event alerts, tray notifications, scheduled reminders, and daily summaries.')}
                            </p>
                        </div>
                        <label className="relative inline-flex items-center cursor-pointer shrink-0">
                            <input
                                type="checkbox"
                                checked={preferences.globalEnabled}
                                onChange={(e) => handlePrefChange('globalEnabled', e.target.checked)}
                                className="sr-only peer"
                            />
                            <div className={cn("w-10 h-5 bg-[var(--surface-hover)] rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform", toggleTrackClass)} />
                        </label>
                    </div>

                    {/* Native OS Notifications */}
                    <div className="flex items-center justify-between p-4 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)]">
                        <div className="pr-4">
                            <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                                <Monitor className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                                {t('notifications.settings.nativeOsTitle', 'Native OS desktop notifications (including System Tray)')}
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                {t('notifications.settings.nativeOsDesc', 'Delivers alerts directly via the Rust background service so notifications fire even when minimized to tray.')}
                            </p>
                        </div>
                        <label className="relative inline-flex items-center cursor-pointer shrink-0">
                            <input
                                type="checkbox"
                                checked={preferences.nativeOsEnabled}
                                disabled={!preferences.globalEnabled}
                                onChange={(e) => handleEnableNativeOs(e.target.checked)}
                                className="sr-only peer"
                            />
                            <div className={cn("w-10 h-5 bg-[var(--surface-hover)] rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform peer-disabled:opacity-40", toggleTrackClass)} />
                        </label>
                    </div>

                    {/* Only OS toast when minimized / unfocused */}
                    <div className="flex items-center justify-between p-4 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)]">
                        <div className="pr-4">
                            <h3 className="text-sm font-medium text-[var(--text-primary)]">
                                {t('notifications.settings.trayOnlyTitle', 'Only fire OS banners while minimized or unfocused')}
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                {t('notifications.settings.trayOnlyDesc', 'Avoid redundant OS popups while actively viewing the manager window; always notifies when hidden in tray.')}
                            </p>
                        </div>
                        <label className="relative inline-flex items-center cursor-pointer shrink-0">
                            <input
                                type="checkbox"
                                checked={preferences.trayOnly}
                                disabled={!preferences.globalEnabled || !preferences.nativeOsEnabled}
                                onChange={(e) => handlePrefChange('trayOnly', e.target.checked)}
                                className="sr-only peer"
                            />
                            <div className={cn("w-10 h-5 bg-[var(--surface-hover)] rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform peer-disabled:opacity-40", toggleTrackClass)} />
                        </label>
                    </div>

                    {/* In-app & Sound */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="flex items-center justify-between p-4 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)]">
                            <div className="pr-4">
                                <h3 className="text-sm font-medium text-[var(--text-primary)]">
                                    {t('notifications.settings.inAppTitle', 'In-app toast alerts & center feed')}
                                </h3>
                                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                    {t('notifications.settings.inAppDesc', 'Show toast popups and update the top-bar notification center.')}
                                </p>
                            </div>
                            <label className="relative inline-flex items-center cursor-pointer shrink-0">
                                <input
                                    type="checkbox"
                                    checked={preferences.inAppEnabled}
                                    disabled={!preferences.globalEnabled}
                                    onChange={(e) => handlePrefChange('inAppEnabled', e.target.checked)}
                                    className="sr-only peer"
                                />
                                <div className={cn("w-10 h-5 bg-[var(--surface-hover)] rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform peer-disabled:opacity-40", toggleTrackClass)} />
                            </label>
                        </div>

                        <div className="flex items-center justify-between p-4 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)]">
                            <div className="pr-4">
                                <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                                    <Volume2 className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                                    {t('notifications.settings.soundTitle', 'Notification sound')}
                                </h3>
                                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                    {t('notifications.settings.soundDesc', 'Allow OS toast audio cues when alerts arrive.')}
                                </p>
                            </div>
                            <label className="relative inline-flex items-center cursor-pointer shrink-0">
                                <input
                                    type="checkbox"
                                    checked={preferences.soundEnabled}
                                    disabled={!preferences.globalEnabled || !preferences.nativeOsEnabled}
                                    onChange={(e) => handlePrefChange('soundEnabled', e.target.checked)}
                                    className="sr-only peer"
                                />
                                <div className={cn("w-10 h-5 bg-[var(--surface-hover)] rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform peer-disabled:opacity-40", toggleTrackClass)} />
                            </label>
                        </div>
                    </div>
                </div>
            </div>

            {/* 2. Scheduled Daily Reminder Summary */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-start gap-3.5">
                        <div className={cn('p-2.5 rounded-lg border shrink-0 bg-[var(--bg-deep)] border-[var(--border)]', theme.accentText)}>
                            <CalendarCheck className="w-5 h-5" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                                {t('notifications.summary.title', 'Scheduled Daily Reminder Summary')}
                            </h2>
                            <p className="text-sm text-[var(--text-secondary)] mt-0.5">
                                {t(
                                    'notifications.summary.subtitle',
                                    'Receive a daily OS + in-app digest summarizing online servers, crashes, 24h backups, and today’s reminders.'
                                )}
                            </p>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={handleTriggerSummaryNow}
                        disabled={sendingSummary}
                        className="inline-flex items-center gap-2 h-9 px-3.5 rounded-[8px] border border-[var(--border)] bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-hover)] text-xs font-medium text-[var(--text-primary)] transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                    >
                        <Send className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>{sendingSummary ? t('notifications.settings.sending', 'Sending...') : t('notifications.summary.sendNow', 'Send daily summary now')}</span>
                    </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="flex items-center justify-between p-4 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)]">
                        <div className="pr-4">
                            <h3 className="text-sm font-medium text-[var(--text-primary)]">
                                {t('notifications.summary.enableTitle', 'Enable daily summary notification')}
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                {t('notifications.summary.enableDesc', 'Runs reliably via the background scheduler even when hidden in tray.')}
                            </p>
                        </div>
                        <label className="relative inline-flex items-center cursor-pointer shrink-0">
                            <input
                                type="checkbox"
                                checked={preferences.dailySummaryEnabled}
                                disabled={!preferences.globalEnabled}
                                onChange={(e) => handlePrefChange('dailySummaryEnabled', e.target.checked)}
                                className="sr-only peer"
                            />
                            <div className={cn("w-10 h-5 bg-[var(--surface-hover)] rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform peer-disabled:opacity-40", toggleTrackClass)} />
                        </label>
                    </div>

                    <div className="flex items-center justify-between p-4 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)] gap-4">
                        <div>
                            <h3 className="text-sm font-medium text-[var(--text-primary)]">
                                {t('notifications.summary.timeTitle', 'Daily delivery time')}
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                {preferences.dailySummaryLastSentDate
                                    ? t('notifications.summary.lastSent', {
                                          date: preferences.dailySummaryLastSentDate,
                                          defaultValue: 'Last sent: {{date}}',
                                      })
                                    : t('notifications.summary.notSentYet', 'Scheduled local time')}
                            </p>
                        </div>
                        <input
                            type="time"
                            value={preferences.dailySummaryTime}
                            disabled={!preferences.globalEnabled || !preferences.dailySummaryEnabled}
                            onChange={(e) => handlePrefChange('dailySummaryTime', e.target.value)}
                            className="h-9 px-3 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] text-sm font-mono tabular-nums text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] disabled:opacity-40 shrink-0"
                        />
                    </div>
                </div>

                {dailySummaryPreview && (
                    <div className="p-4 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                            <span>{t('notifications.summary.previewLabel', 'Live Daily Summary Preview')}</span>
                            <span className="font-mono tabular-nums">
                                {dailySummaryPreview.onlineServers}/{dailySummaryPreview.totalServers} online · {dailySummaryPreview.enabledRemindersCount} active reminders
                            </span>
                        </div>
                        <p className="text-sm font-medium text-[var(--text-primary)]">{dailySummaryPreview.title}</p>
                        <p className="text-xs text-[var(--text-secondary)] whitespace-pre-line leading-relaxed">
                            {dailySummaryPreview.body}
                        </p>
                    </div>
                )}
            </div>

            {/* 3. Custom & Scheduled Reminders */}
            <RemindersManager />

            {/* 4. Event Categories & Quiet Hours */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6 space-y-4">
                    <div className="flex items-start gap-3">
                        <div className={cn('p-2.5 rounded-lg border shrink-0 bg-[var(--bg-deep)] border-[var(--border)]', theme.accentText)}>
                            <ShieldAlert className="w-5 h-5" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h2 className="text-base font-semibold text-[var(--text-primary)]">
                                {t('notifications.categories.title', 'Event Triggers')}
                            </h2>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                {t('notifications.categories.subtitle', 'Choose which global manager events generate notifications.')}
                            </p>
                        </div>
                    </div>

                    <div className="space-y-2.5">
                        {categories.map((cat) => (
                            <div
                                key={cat.key}
                                className="flex items-center justify-between p-3.5 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)] gap-3"
                            >
                                <div className="min-w-0">
                                    <h3 className="text-xs font-medium text-[var(--text-primary)]">{cat.title}</h3>
                                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">{cat.desc}</p>
                                </div>
                                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                                    <input
                                        type="checkbox"
                                        checked={preferences[cat.key]}
                                        disabled={!preferences.globalEnabled}
                                        onChange={(e) => handlePrefChange(cat.key, e.target.checked)}
                                        className="sr-only peer"
                                    />
                                    <div className={cn("w-10 h-5 bg-[var(--surface-hover)] rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform peer-disabled:opacity-40", toggleTrackClass)} />
                                </label>
                            </div>
                        ))}
                    </div>
                </div>

                <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6 space-y-4 h-fit">
                    <div className="flex items-start gap-3">
                        <div className={cn('p-2.5 rounded-lg border shrink-0 bg-[var(--bg-deep)] border-[var(--border)]', theme.accentText)}>
                            <Moon className="w-5 h-5" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h2 className="text-base font-semibold text-[var(--text-primary)]">
                                {t('notifications.quietHours.title', 'Quiet Hours')}
                            </h2>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                {t(
                                    'notifications.quietHours.subtitle',
                                    'Suppress non-critical OS banners during quiet hours while still recording every alert inside the global feed. Critical crashes always notify.'
                                )}
                            </p>
                        </div>
                    </div>

                    <div className="space-y-3">
                        <div className="flex items-center justify-between p-4 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)]">
                            <span className="text-sm font-medium text-[var(--text-primary)]">
                                {t('notifications.quietHours.enable', 'Enable quiet hours')}
                            </span>
                            <label className="relative inline-flex items-center cursor-pointer shrink-0">
                                <input
                                    type="checkbox"
                                    checked={preferences.quietHoursEnabled}
                                    disabled={!preferences.globalEnabled}
                                    onChange={(e) => handlePrefChange('quietHoursEnabled', e.target.checked)}
                                    className="sr-only peer"
                                />
                                <div className={cn("w-10 h-5 bg-[var(--surface-hover)] rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform peer-disabled:opacity-40", toggleTrackClass)} />
                            </label>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                            <label className="block p-3.5 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)] space-y-1.5">
                                <span className="text-xs text-[var(--text-secondary)] block">
                                    {t('notifications.quietHours.start', 'From')}
                                </span>
                                <input
                                    type="time"
                                    value={preferences.quietHoursStart}
                                    disabled={!preferences.globalEnabled || !preferences.quietHoursEnabled}
                                    onChange={(e) => handlePrefChange('quietHoursStart', e.target.value)}
                                    className="w-full h-9 px-3 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] text-sm font-mono tabular-nums text-[var(--text-primary)] focus:outline-none disabled:opacity-40"
                                />
                            </label>

                            <label className="block p-3.5 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)] space-y-1.5">
                                <span className="text-xs text-[var(--text-secondary)] block">
                                    {t('notifications.quietHours.end', 'Until')}
                                </span>
                                <input
                                    type="time"
                                    value={preferences.quietHoursEnd}
                                    disabled={!preferences.globalEnabled || !preferences.quietHoursEnabled}
                                    onChange={(e) => handlePrefChange('quietHoursEnd', e.target.value)}
                                    className="w-full h-9 px-3 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] text-sm font-mono tabular-nums text-[var(--text-primary)] focus:outline-none disabled:opacity-40"
                                />
                            </label>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
