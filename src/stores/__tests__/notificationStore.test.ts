import { beforeEach, describe, expect, it, vi } from 'vitest';

const { toastMock } = vi.hoisted(() => ({
    toastMock: Object.assign(vi.fn(), {
        success: vi.fn(),
        error: vi.fn(),
    }),
}));

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve(null)) }));
vi.mock('react-hot-toast', () => ({ toast: toastMock, default: toastMock }));

import { DEFAULT_NOTIFICATION_PREFS, useNotificationStore } from '../notificationStore';

describe('notificationStore global notification feed & toast gating', () => {
    beforeEach(() => {
        toastMock.mockClear();
        toastMock.success.mockClear();
        toastMock.error.mockClear();
        (globalThis as unknown as { document?: { hidden: boolean } }).document = { hidden: false };
        useNotificationStore.setState({
            preferences: { ...DEFAULT_NOTIFICATION_PREFS },
            notifications: [],
            reminders: [],
            dailySummaryPreview: null,
            loaded: true,
            loading: false,
        });
    });

    it('deduplicates incoming global notifications by id and emits severity toast when visible', () => {
        const sample = {
            id: 42,
            title: 'Server Crashed — Island',
            message: 'Unexpected exit',
            category: 'crash',
            severity: 'critical',
            source: 'ASA',
            serverId: 1,
            serverName: 'Island',
            isRead: false,
            actionRoute: '/servers',
            createdAt: '2026-12-16T18:00:00Z',
        };

        const store = useNotificationStore.getState();
        store.handleIncomingNotification(sample);
        store.handleIncomingNotification(sample);

        expect(useNotificationStore.getState().notifications).toHaveLength(1);
        expect(toastMock.error).toHaveBeenCalledTimes(1);
    });

    it('skips in-app toast when hidden to tray or inAppEnabled is disabled while still storing feed item', () => {
        (globalThis as unknown as { document?: { hidden: boolean } }).document = { hidden: true };

        const store = useNotificationStore.getState();
        store.handleIncomingNotification({
            id: 101,
            title: 'Daily Server Summary',
            message: '2/4 servers online',
            category: 'summary',
            severity: 'info',
            source: 'global',
            serverId: null,
            serverName: null,
            isRead: false,
            actionRoute: '/settings?tab=notifications',
            createdAt: '2026-12-16T09:00:00Z',
        });

        expect(useNotificationStore.getState().notifications).toHaveLength(1);
        expect(toastMock).not.toHaveBeenCalled();

        (globalThis as unknown as { document?: { hidden: boolean } }).document = { hidden: false };
        useNotificationStore.setState({
            preferences: { ...DEFAULT_NOTIFICATION_PREFS, inAppEnabled: false },
        });

        useNotificationStore.getState().handleIncomingNotification({
            id: 102,
            title: 'Backup Completed',
            message: '150 MB',
            category: 'backup',
            severity: 'success',
            source: 'ASA',
            serverId: 1,
            serverName: 'Island',
            isRead: false,
            actionRoute: '/backups',
            createdAt: '2026-12-16T10:00:00Z',
        });

        expect(useNotificationStore.getState().notifications).toHaveLength(2);
        expect(toastMock.success).not.toHaveBeenCalled();
    });
});
