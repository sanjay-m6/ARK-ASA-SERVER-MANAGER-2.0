import type { TFunction } from 'i18next';

export type AggregateServerStatus =
    | 'online'
    | 'starting'
    | 'updating'
    | 'restarting'
    | 'stopping'
    | 'backing_up'
    | 'repairing'
    | 'crashed'
    | 'startup_timeout'
    | 'offline';

export interface ServerOperationStateLike {
    state?: string;
}

export interface ServerStatusLike {
    id: number;
    status?: string | null;
}

export interface ServerStatusSummary {
    total: number;
    onlineCount: number;
    startingCount: number;
    updatingCount: number;
    restartingCount: number;
    stoppingCount: number;
    backingUpCount: number;
    repairingCount: number;
    errorCount: number;
    activeCount: number;
    aggregateStatus: AggregateServerStatus;
}

/**
 * Resolves the effective display status for a server, letting active per-server
 * transitions override lagging persisted statuses without masking an already-online server.
 */
export function resolveEffectiveServerStatus(
    serverStatus?: string | null,
    opState?: string | null
): string {
    const raw = (serverStatus || 'stopped').toLowerCase();
    const op = (opState || '').toLowerCase();

    if (op === 'stopping') {
        return 'stopping';
    }
    if (op === 'backing_up') {
        return 'backing_up';
    }
    if (op === 'restarting') {
        return 'restarting';
    }
    if (
        op === 'updating' &&
        (raw === 'stopped' || raw === 'crashed' || raw === 'startup_timeout' || raw === 'offline')
    ) {
        return 'updating';
    }
    if (
        op === 'starting' &&
        (raw === 'stopped' || raw === 'crashed' || raw === 'startup_timeout' || raw === 'offline')
    ) {
        return 'starting';
    }
    return raw;
}

/**
 * Normalizes a single server's status for shared chrome badges/dots so an
 * initializing OS process (`running`) is never presented as confirmed `online`.
 */
export function normalizeBadgeServerStatus(status?: string | null): AggregateServerStatus {
    const key = (status || 'offline').toLowerCase();
    if (key === 'online') return 'online';
    if (key === 'starting' || key === 'running') return 'starting';
    if (key === 'updating') return 'updating';
    if (key === 'restarting') return 'restarting';
    if (key === 'stopping') return 'stopping';
    if (key === 'backing_up') return 'backing_up';
    if (key === 'repairing') return 'repairing';
    if (key === 'crashed') return 'crashed';
    if (key === 'startup_timeout') return 'startup_timeout';
    return 'offline';
}

/**
 * Computes accurate per-state counts and aggregate status across a list of servers.
 * Only servers with effective status `'online'` count as online; `'running'` is grouped
 * with `'starting'` until startup/readiness is confirmed.
 */
export function summarizeServerStatuses(
    servers: ServerStatusLike[],
    operationStates?: Record<number, ServerOperationStateLike | undefined>
): ServerStatusSummary {
    let onlineCount = 0;
    let startingCount = 0;
    let updatingCount = 0;
    let restartingCount = 0;
    let stoppingCount = 0;
    let backingUpCount = 0;
    let repairingCount = 0;
    let crashedCount = 0;
    let startupTimeoutCount = 0;

    for (const server of servers) {
        const effective = resolveEffectiveServerStatus(
            server.status,
            operationStates?.[server.id]?.state
        );
        if (effective === 'online') {
            onlineCount += 1;
        } else if (effective === 'running' || effective === 'starting') {
            startingCount += 1;
        } else if (effective === 'updating') {
            updatingCount += 1;
        } else if (effective === 'restarting') {
            restartingCount += 1;
        } else if (effective === 'stopping') {
            stoppingCount += 1;
        } else if (effective === 'backing_up') {
            backingUpCount += 1;
        } else if (effective === 'repairing') {
            repairingCount += 1;
        } else if (effective === 'crashed') {
            crashedCount += 1;
        } else if (effective === 'startup_timeout') {
            startupTimeoutCount += 1;
        }
    }

    const errorCount = crashedCount + startupTimeoutCount;
    const activeCount =
        onlineCount +
        startingCount +
        updatingCount +
        restartingCount +
        stoppingCount +
        backingUpCount +
        repairingCount;

    let aggregateStatus: AggregateServerStatus = 'offline';
    if (onlineCount > 0) {
        aggregateStatus = 'online';
    } else if (stoppingCount > 0) {
        aggregateStatus = 'stopping';
    } else if (backingUpCount > 0) {
        aggregateStatus = 'backing_up';
    } else if (restartingCount > 0) {
        aggregateStatus = 'restarting';
    } else if (updatingCount > 0) {
        aggregateStatus = 'updating';
    } else if (repairingCount > 0) {
        aggregateStatus = 'repairing';
    } else if (startingCount > 0) {
        aggregateStatus = 'starting';
    } else if (crashedCount > 0) {
        aggregateStatus = 'crashed';
    } else if (startupTimeoutCount > 0) {
        aggregateStatus = 'startup_timeout';
    }

    return {
        total: servers.length,
        onlineCount,
        startingCount,
        updatingCount,
        restartingCount,
        stoppingCount,
        backingUpCount,
        repairingCount,
        errorCount,
        activeCount,
        aggregateStatus,
    };
}

export function getStatusDotClass(status?: string | null): string {
    const key = (status || 'stopped').toLowerCase();
    switch (key) {
        case 'online':
            return 'bg-emerald-500';
        case 'starting':
        case 'updating':
        case 'backing_up':
            return 'bg-sky-500';
        case 'running':
        case 'restarting':
        case 'stopping':
        case 'repairing':
        case 'outdated':
            return 'bg-amber-500';
        case 'crashed':
        case 'startup_timeout':
            return 'bg-rose-500';
        default:
            return 'bg-[var(--text-muted)]';
    }
}

export function getStatusTextClass(status?: string | null): string {
    const key = (status || 'stopped').toLowerCase();
    switch (key) {
        case 'online':
            return 'text-emerald-600 dark:text-[#4cc38a]';
        case 'starting':
        case 'updating':
        case 'backing_up':
            return 'text-sky-600 dark:text-sky-400';
        case 'running':
        case 'restarting':
        case 'stopping':
        case 'repairing':
        case 'outdated':
            return 'text-amber-600 dark:text-amber-400';
        case 'crashed':
        case 'startup_timeout':
            return 'text-rose-600 dark:text-[#e5484d]';
        default:
            return 'text-[var(--text-muted)]';
    }
}

export function getServerStatusDisplayLabel(
    t: TFunction,
    status: AggregateServerStatus | string
): string {
    const key = (status || 'offline').toLowerCase();
    switch (key) {
        case 'online':
            return t('common.online', 'Online');
        case 'starting':
        case 'running':
            return t('common.starting', 'Starting');
        case 'updating':
            return t('common.updating', 'Updating');
        case 'restarting':
            return t('serverManager.serverStatus.restarting', 'Restarting');
        case 'stopping':
            return t('common.stopping', 'Stopping');
        case 'backing_up':
            return t('common.backingUp', 'Backing up');
        case 'repairing':
            return t('common.repairing', 'Repairing');
        case 'crashed':
            return t('common.crashed', 'Crashed');
        case 'startup_timeout':
            return t('serverManager.serverStatus.startup_timeout', 'Startup timeout');
        case 'stopped':
            return t('common.stopped', 'Stopped');
        default:
            return t('common.offline', 'Offline');
    }
}
