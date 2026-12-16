export type NotificationCategory =
    | 'server'
    | 'crash'
    | 'backup'
    | 'update'
    | 'reminder'
    | 'summary'
    | 'system';

export type NotificationSeverity = 'info' | 'success' | 'warning' | 'critical';

export type ReminderScheduleType = 'daily' | 'weekly' | 'once' | 'interval';

export interface NotificationPreferences {
    globalEnabled: boolean;
    nativeOsEnabled: boolean;
    trayOnly: boolean;
    inAppEnabled: boolean;
    soundEnabled: boolean;
    catCrashes: boolean;
    catLifecycle: boolean;
    catBackups: boolean;
    catUpdates: boolean;
    catReminders: boolean;
    dailySummaryEnabled: boolean;
    dailySummaryTime: string;
    dailySummaryLastSentDate: string;
    quietHoursEnabled: boolean;
    quietHoursStart: string;
    quietHoursEnd: string;
}

export interface AppNotification {
    id: number;
    title: string;
    message: string;
    category: NotificationCategory | string;
    severity: NotificationSeverity | string;
    source: 'ASA' | 'ASE' | 'global' | string;
    serverId: number | null;
    serverName: string | null;
    isRead: boolean;
    actionRoute: string | null;
    createdAt: string;
}

export interface AppReminder {
    id: number;
    title: string;
    message: string;
    scheduleType: ReminderScheduleType | string;
    remindAtTime: string;
    daysOfWeek: string;
    remindAtDatetime: string | null;
    intervalMinutes: number;
    severity: NotificationSeverity | string;
    serverId: number | null;
    serverType: 'ASA' | 'ASE' | 'global' | string;
    enabled: boolean;
    notifyNativeOs: boolean;
    includeInDailySummary: boolean;
    lastTriggeredAt: string | null;
    createdAt: string;
}

export interface CreateReminderRequest {
    title: string;
    message: string;
    scheduleType: ReminderScheduleType;
    remindAtTime: string;
    daysOfWeek: string;
    remindAtDatetime: string | null;
    intervalMinutes: number;
    severity: NotificationSeverity;
    serverId: number | null;
    serverType: 'ASA' | 'ASE' | 'global';
    enabled: boolean;
    notifyNativeOs: boolean;
    includeInDailySummary: boolean;
}

export interface DailySummarySnapshot {
    totalServers: number;
    onlineServers: number;
    crashedServers: number;
    stoppedServers: number;
    backupsLast24h: number;
    enabledRemindersCount: number;
    dueTodayReminders: string[];
    title: string;
    body: string;
}
