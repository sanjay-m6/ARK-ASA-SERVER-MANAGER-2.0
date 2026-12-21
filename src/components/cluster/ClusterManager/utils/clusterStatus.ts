import type { ClusterHealthTone, ClusterNodeData, NodeVisualStatus } from '../types/cluster';

export const STATUS_COLORS: Record<NodeVisualStatus, string> = {
    online: '#22C55E',
    offline: '#64748B',
    starting: '#EAB308',
    updating: '#3B82F6',
    crashed: '#EF4444',
    warning: '#F97316',
    unknown: '#94A3B8',
};

export const HEALTH_TONE_COLORS: Record<ClusterHealthTone, string> = {
    healthy: '#22C55E',
    attention: '#EAB308',
    critical: '#EF4444',
    maintenance: '#3B82F6',
    offline: '#64748B',
    unknown: '#94A3B8',
};

export function resolveNodeVisualStatus(
    rawStatus: string | null | undefined,
    hasWarning = false,
    hasCritical = false
): NodeVisualStatus {
    const s = (rawStatus || '').trim().toLowerCase();
    if (hasCritical || s === 'crashed' || s === 'startup_timeout') return 'crashed';
    if (s === 'updating' || s === 'repairing') return 'updating';
    if (s === 'starting' || s === 'running' || s === 'restarting' || s === 'stopping') return 'starting';
    if (s === 'online') return hasWarning ? 'warning' : 'online';
    if (s === 'stopped' || s === 'offline') return 'offline';
    return 'unknown';
}

export function getVisualStatusLabel(status: NodeVisualStatus, rawStatus?: string): string {
    const raw = (rawStatus || '').toLowerCase();
    if (status === 'starting') {
        if (raw === 'restarting') return 'Restarting';
        if (raw === 'stopping') return 'Stopping';
        return 'Starting';
    }
    if (status === 'updating') {
        return raw === 'repairing' ? 'Repairing' : 'Updating';
    }
    switch (status) {
        case 'online':
            return 'Online';
        case 'offline':
            return 'Offline';
        case 'crashed':
            return raw === 'startup_timeout' ? 'Startup timeout' : 'Crashed';
        case 'warning':
            return 'Warning';
        default:
            return 'Unknown';
    }
}

export function computeClusterHealthTone(nodes: ClusterNodeData[]): {
    tone: ClusterHealthTone;
    label: string;
} {
    if (nodes.length === 0) {
        return { tone: 'unknown', label: 'Empty Cluster' };
    }
    const hasCrashed = nodes.some((n) => n.visualStatus === 'crashed' || n.criticalCount > 0);
    if (hasCrashed) {
        return { tone: 'critical', label: 'Critical Issue' };
    }
    const hasUpdating = nodes.some((n) => n.visualStatus === 'updating');
    if (hasUpdating) {
        return { tone: 'maintenance', label: 'Maintenance / Updating' };
    }
    const hasWarning = nodes.some(
        (n) => n.visualStatus === 'warning' || n.visualStatus === 'starting' || n.warningCount > 0
    );
    if (hasWarning) {
        return { tone: 'attention', label: 'Attention Required' };
    }
    const hasOnline = nodes.some((n) => n.visualStatus === 'online');
    if (hasOnline) {
        return { tone: 'healthy', label: 'Cluster Healthy' };
    }
    const allOffline = nodes.every((n) => n.visualStatus === 'offline');
    if (allOffline) {
        return { tone: 'offline', label: 'Offline' };
    }
    return { tone: 'unknown', label: 'Status Unknown' };
}

export function formatMetricPercent(val: number | null | undefined): string {
    if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
    return `${Math.round(val * 10) / 10}%`;
}

export function formatPlayerRatio(players: number | null | undefined, maxPlayers: number): string {
    if (players === null || players === undefined) {
        return `N/A / ${maxPlayers}`;
    }
    return `${players} / ${maxPlayers}`;
}

export function formatBytes(bytes: number | null | undefined): string {
    if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return 'N/A';
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
    if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${bytes} B`;
}
