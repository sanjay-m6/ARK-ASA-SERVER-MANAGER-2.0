import { create } from 'zustand';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import toast from 'react-hot-toast';
import type {
    AppNotification,
    AppReminder,
    CreateReminderRequest,
    DailySummarySnapshot,
    NotificationPreferences,
} from '../types/notifications';
import {
    clearNotifications,
    createReminder,
    deleteReminder,
    getNotificationPreferences,
    getNotifications,
    getReminders,
    markAllNotificationsRead,
    markNotificationRead,
    previewDailySummary,
    saveNotificationPreferences,
    sendTestNotification,
    toggleReminder,
    triggerDailySummaryNow,
    updateReminder,
} from '../utils/tauri';

export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
    globalEnabled: true,
    nativeOsEnabled: true,
    trayOnly: false,
    inAppEnabled: true,
    soundEnabled: true,
    catCrashes: true,
    catLifecycle: true,
    catBackups: true,
    catUpdates: true,
    catReminders: true,
    dailySummaryEnabled: true,
    dailySummaryTime: '09:00',
    dailySummaryLastSentDate: '',
    quietHoursEnabled: false,
    quietHoursStart: '23:00',
    quietHoursEnd: '07:00',
};

interface NotificationState {
    preferences: NotificationPreferences;
    notifications: AppNotification[];
    reminders: AppReminder[];
    dailySummaryPreview: DailySummarySnapshot | null;
    loaded: boolean;
    loading: boolean;

    refreshAll: () => Promise<void>;
    refreshFeed: () => Promise<void>;
    refreshReminders: () => Promise<void>;
    updatePreferences: (next: NotificationPreferences) => Promise<NotificationPreferences>;
    markRead: (id: number) => Promise<void>;
    markAllRead: () => Promise<void>;
    clearAll: () => Promise<void>;
    sendTest: () => Promise<AppNotification | null>;
    triggerSummaryNow: () => Promise<AppNotification | null>;
    addReminder: (request: CreateReminderRequest) => Promise<AppReminder>;
    editReminder: (id: number, request: CreateReminderRequest) => Promise<AppReminder>;
    toggleReminderEnabled: (id: number, enabled: boolean) => Promise<void>;
    removeReminder: (id: number) => Promise<void>;
    handleIncomingNotification: (notif: AppNotification) => void;
}

let refreshAllSeq = 0;
let refreshFeedSeq = 0;
let refreshRemindersSeq = 0;

export const useNotificationStore = create<NotificationState>((set, get) => ({
    preferences: DEFAULT_NOTIFICATION_PREFS,
    notifications: [],
    reminders: [],
    dailySummaryPreview: null,
    loaded: false,
    loading: false,

    refreshAll: async () => {
        const seq = ++refreshAllSeq;
        set({ loading: true });
        try {
            const [prefsRes, notifsRes, remindersRes, summaryRes] = await Promise.allSettled([
                getNotificationPreferences(),
                getNotifications(80),
                getReminders(),
                previewDailySummary(),
            ]);

            if (seq < refreshAllSeq) return;

            set((state) => ({
                preferences:
                    prefsRes.status === 'fulfilled' && prefsRes.value
                        ? prefsRes.value
                        : state.preferences,
                notifications:
                    notifsRes.status === 'fulfilled' && Array.isArray(notifsRes.value)
                        ? notifsRes.value
                        : state.notifications,
                reminders:
                    remindersRes.status === 'fulfilled' && Array.isArray(remindersRes.value)
                        ? remindersRes.value
                        : state.reminders,
                dailySummaryPreview:
                    summaryRes.status === 'fulfilled' && summaryRes.value
                        ? summaryRes.value
                        : state.dailySummaryPreview,
                loaded: true,
                loading: false,
            }));
        } catch (err) {
            console.warn('[notifications] Failed to load notification state:', err);
            if (seq === refreshAllSeq) {
                set({ loading: false, loaded: true });
            }
        }
    },

    refreshFeed: async () => {
        const seq = ++refreshFeedSeq;
        try {
            const list = await getNotifications(80);
            if (seq < refreshFeedSeq) return;
            if (Array.isArray(list)) {
                set({ notifications: list });
            }
        } catch (err) {
            console.warn('[notifications] Failed to refresh feed:', err);
        }
    },

    refreshReminders: async () => {
        const seq = ++refreshRemindersSeq;
        try {
            const [remRes, sumRes] = await Promise.allSettled([getReminders(), previewDailySummary()]);
            if (seq < refreshRemindersSeq) return;
            set((state) => ({
                reminders:
                    remRes.status === 'fulfilled' && Array.isArray(remRes.value)
                        ? remRes.value
                        : state.reminders,
                dailySummaryPreview:
                    sumRes.status === 'fulfilled' && sumRes.value
                        ? sumRes.value
                        : state.dailySummaryPreview,
            }));
        } catch (err) {
            console.warn('[notifications] Failed to refresh reminders:', err);
        }
    },

    updatePreferences: async (next) => {
        const saved = await saveNotificationPreferences(next);
        set({ preferences: saved });
        previewDailySummary()
            .then((summary) => {
                if (summary) set({ dailySummaryPreview: summary });
            })
            .catch(() => {});
        return saved;
    },

    markRead: async (id) => {
        set((state) => ({
            notifications: state.notifications.map((n) => (n.id === id ? { ...n, isRead: true } : n)),
        }));
        await markNotificationRead(id);
    },

    markAllRead: async () => {
        set((state) => ({
            notifications: state.notifications.map((n) => ({ ...n, isRead: true })),
        }));
        await markAllNotificationsRead();
    },

    clearAll: async () => {
        set({ notifications: [] });
        await clearNotifications();
    },

    sendTest: async () => {
        return await sendTestNotification();
    },

    triggerSummaryNow: async () => {
        const res = await triggerDailySummaryNow();
        await get().refreshReminders();
        return res;
    },

    addReminder: async (request) => {
        const created = await createReminder(request);
        await get().refreshReminders();
        return created;
    },

    editReminder: async (id, request) => {
        const updated = await updateReminder(id, request);
        await get().refreshReminders();
        return updated;
    },

    toggleReminderEnabled: async (id, enabled) => {
        set((state) => ({
            reminders: state.reminders.map((r) => (r.id === id ? { ...r, enabled } : r)),
        }));
        await toggleReminder(id, enabled);
        await get().refreshReminders();
    },

    removeReminder: async (id) => {
        set((state) => ({
            reminders: state.reminders.filter((r) => r.id !== id),
        }));
        await deleteReminder(id);
        await get().refreshReminders();
    },

    handleIncomingNotification: (notif) => {
        if (!notif || typeof notif.id !== 'number') return;
        if (get().notifications.some((existing) => existing.id === notif.id)) {
            return;
        }
        const prefs = get().preferences;

        set((state) => {
            if (state.notifications.some((existing) => existing.id === notif.id)) {
                return state;
            }
            return {
                notifications: [notif, ...state.notifications].slice(0, 80),
            };
        });

        if (notif.category === 'summary' || notif.category === 'reminder') {
            previewDailySummary()
                .then((summary) => {
                    if (summary) set({ dailySummaryPreview: summary });
                })
                .catch(() => {});
        }

        if (prefs.globalEnabled && prefs.inAppEnabled && !document.hidden) {
            const toastText = notif.message ? `${notif.title} — ${notif.message}` : notif.title;
            const opts = {
                id: `global-notif-${notif.id}`,
                duration: notif.severity === 'critical' ? 7500 : 4500,
            };
            if (notif.severity === 'critical') {
                toast.error(toastText, opts);
            } else if (notif.severity === 'success') {
                toast.success(toastText, opts);
            } else {
                toast(toastText, opts);
            }
        }
    },
}));

let initPromise: Promise<void> | null = null;
let listenerUnlistens: UnlistenFn[] = [];
let listenerGeneration = 0;

export function teardownNotificationListeners() {
    listenerGeneration += 1;
    initPromise = null;
    const toClean = listenerUnlistens;
    listenerUnlistens = [];
    for (const unlisten of toClean) {
        try {
            unlisten();
        } catch {
            // Ignore cleanup errors on already-disposed listeners
        }
    }
}

export async function initializeNotificationListeners() {
    if (initPromise) return initPromise;
    const myGen = ++listenerGeneration;

    initPromise = (async () => {
        await useNotificationStore.getState().refreshAll();
        if (myGen !== listenerGeneration) return;

        try {
            const registered: UnlistenFn[] = await Promise.all([
                listen<AppNotification>('global-notification', (event) => {
                    useNotificationStore.getState().handleIncomingNotification(event.payload);
                }),
                listen('notifications-updated', () => {
                    useNotificationStore.getState().refreshFeed();
                }),
                listen<NotificationPreferences>('notification-prefs-changed', (event) => {
                    if (event.payload) {
                        useNotificationStore.setState({ preferences: event.payload });
                    } else {
                        useNotificationStore.getState().refreshAll();
                    }
                }),
                listen('reminders-updated', () => {
                    useNotificationStore.getState().refreshReminders();
                }),
                listen<string>('navigate-to', (event) => {
                    if (typeof event.payload === 'string' && event.payload.startsWith('/')) {
                        window.dispatchEvent(new CustomEvent('tray-navigate', { detail: event.payload }));
                    }
                }),
            ]);

            if (myGen !== listenerGeneration) {
                for (const unlisten of registered) {
                    try {
                        unlisten();
                    } catch {
                        // Ignore stale cleanup errors
                    }
                }
                return;
            }

            listenerUnlistens = registered;
        } catch (err) {
            console.warn('[notifications] Failed to register Tauri event listeners:', err);
            if (myGen === listenerGeneration) {
                // Allow retry after a transient failure
                initPromise = null;
            }
        }
    })();

    return initPromise;
}
