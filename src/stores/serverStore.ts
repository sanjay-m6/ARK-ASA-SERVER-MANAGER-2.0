import { create } from 'zustand';
import type { Server, ServerStatus } from '../types';
import i18n from '../i18n';

export type ServerOperationKind =
    | 'idle'
    | 'starting'
    | 'stopping'
    | 'backing_up'
    | 'restarting'
    | 'updating'
    | 'reconciling'
    | 'failed';

export interface ServerOperationEntry {
    state: ServerOperationKind;
    error?: string | null;
    message?: string | null;
    startedAt?: number;
}

const BUSY_OPERATION_STATES = new Set<ServerOperationKind>([
    'starting',
    'stopping',
    'backing_up',
    'restarting',
    'updating',
    'reconciling',
]);

let refreshSeq = 0;
let latestAppliedRefreshSeq = 0;
let versionPollInFlight = false;

function shallowServerEquals(a: Server, b: Server): boolean {
    if (a === b) return true;
    return (
        a.id === b.id &&
        a.name === b.name &&
        a.status === b.status &&
        a.ipAddress === b.ipAddress &&
        a.installPath === b.installPath &&
        a.autoStart === b.autoStart &&
        a.autoStop === b.autoStop &&
        a.intelligentMode === b.intelligentMode &&
        a.reachability === b.reachability &&
        a.ports?.gamePort === b.ports?.gamePort &&
        a.ports?.queryPort === b.ports?.queryPort &&
        a.ports?.rconPort === b.ports?.rconPort &&
        a.config?.mapName === b.config?.mapName &&
        a.config?.clusterId === b.config?.clusterId &&
        a.config?.maxPlayers === b.config?.maxPlayers &&
        a.rconConfig?.enabled === b.rconConfig?.enabled &&
        JSON.stringify(a) === JSON.stringify(b)
    );
}

interface ServerStore {
    servers: Server[];
    activeServer: Server | null;
    serverVersions: Record<number, string>;
    latestPublicVersion: string | null;
    operationStates: Record<number, ServerOperationEntry>;
    setServers: (servers: Server[]) => void;
    addServer: (server: Server) => void;
    removeServer: (serverId: number) => void;
    updateServerStatus: (serverId: number, status: ServerStatus) => void;
    setActiveServer: (server: Server | null) => void;
    beginServerOperation: (serverId: number, kind: Exclude<ServerOperationKind, 'idle' | 'failed'>, message?: string | null) => boolean;
    setServerOperationState: (serverId: number, kind: Exclude<ServerOperationKind, 'idle' | 'failed'>, message?: string | null) => void;
    setServerOperationMessage: (serverId: number, message: string | null) => void;
    endServerOperation: (serverId: number) => void;
    failServerOperation: (serverId: number, error: string) => void;
    isServerBusy: (serverId: number) => boolean;
    checkReachability: (serverId: number, gamePort: number) => Promise<void>;
    refreshServers: () => Promise<void>;
    fetchServerVersion: (serverId: number, force?: boolean) => Promise<string>;
    fetchAllServerVersions: (force?: boolean) => Promise<void>;
    fetchLatestPublicVersion: () => Promise<string | null>;
    isServerOutdated: (serverId: number) => boolean;
}

export const useServerStore = create<ServerStore>((set, get) => ({
    servers: [],
    activeServer: null,
    serverVersions: {},
    latestPublicVersion: null,
    operationStates: {},

    setServers: (servers) => set({ servers }),

    addServer: (server) => set((state) => ({
        servers: [...state.servers, server],
    })),

    removeServer: (serverId) => set((state) => {
        const nextOps = { ...state.operationStates };
        delete nextOps[serverId];
        return {
            servers: state.servers.filter((s) => s.id !== serverId),
            activeServer: state.activeServer?.id === serverId ? null : state.activeServer,
            operationStates: nextOps,
        };
    }),

    beginServerOperation: (serverId, kind, message = null) => {
        const current = get().operationStates[serverId];
        if (current && BUSY_OPERATION_STATES.has(current.state)) {
            return false;
        }
        set((state) => ({
            operationStates: {
                ...state.operationStates,
                [serverId]: { state: kind, error: null, message, startedAt: Date.now() },
            },
        }));
        return true;
    },

    setServerOperationState: (serverId, kind, message = null) => {
        set((state) => ({
            operationStates: {
                ...state.operationStates,
                [serverId]: { state: kind, error: null, message, startedAt: Date.now() },
            },
        }));
    },

    setServerOperationMessage: (serverId, message) => {
        set((state) => {
            const current = state.operationStates[serverId];
            if (!current) return state;
            return {
                operationStates: {
                    ...state.operationStates,
                    [serverId]: { ...current, message },
                },
            };
        });
    },

    endServerOperation: (serverId) => {
        set((state) => {
            if (!state.operationStates[serverId] || state.operationStates[serverId].state === 'idle') {
                return state;
            }
            const nextOps = { ...state.operationStates };
            nextOps[serverId] = { state: 'idle', error: null, message: null };
            return { operationStates: nextOps };
        });
    },

    failServerOperation: (serverId, error) => {
        set((state) => ({
            operationStates: {
                ...state.operationStates,
                [serverId]: { state: 'failed', error, message: null, startedAt: state.operationStates[serverId]?.startedAt },
            },
        }));
    },

    isServerBusy: (serverId) => {
        const entry = get().operationStates[serverId];
        return Boolean(entry && BUSY_OPERATION_STATES.has(entry.state));
    },

    updateServerStatus: (serverId, status) => {
        // Only a completed stop command can mark the server stopped. A delayed
        // startup event must not write 'online' back into the database.
        const activeOp = get().operationStates[serverId]?.state;
        if (activeOp === 'stopping' || activeOp === 'backing_up' ||
            (activeOp === 'restarting' && (status === 'online' || status === 'running'))) {
            return;
        }
        set((state) => {
            const prevServer = state.servers.find((s) => s.id === serverId);
            if (prevServer && prevServer.status === status && state.activeServer?.id !== serverId) {
                return state;
            }
            return {
                servers: state.servers.map((server) =>
                    server.id === serverId ? { ...server, status } : server
                ),
                activeServer: state.activeServer?.id === serverId
                    ? { ...state.activeServer, status }
                    : state.activeServer,
            };
        });

        // Persist 'online' status to DB so refreshServers reads the correct state
        if (status === 'online') {
            import('../utils/tauri').then(({ updateServerStatusInDb }) => {
                const current = get();
                const op = current.operationStates[serverId]?.state;
                if (op !== 'stopping' && op !== 'backing_up' && op !== 'restarting' && current.servers.some(s => s.id === serverId && s.status === 'online')) {
                    updateServerStatusInDb(serverId, 'online').catch(console.error);
                }
            });
        }
    },

    setActiveServer: (server) => {
        if (server) {
            localStorage.setItem('activeAsaServerId', server.id.toString());
        } else {
            localStorage.removeItem('activeAsaServerId');
        }
        set({ activeServer: server });
    },

    checkReachability: async (serverId: number, port: number) => {
        try {
            const { checkServerReachability } = await import('../utils/tauri');
            const status = await checkServerReachability(port, 'UDP');

            let reachability: 'Public' | 'LAN' | 'Unknown' = 'Unknown';
            if (status === 'Public') reachability = 'Public';
            else if (status === 'LAN') reachability = 'LAN';

            set((state) => ({
                servers: state.servers.map((s) =>
                    s.id === serverId ? { ...s, reachability: reachability } : s
                )
            }));
        } catch (error) {
            console.error('Failed to check reachability:', error);
        }
    },

    fetchServerVersion: async (serverId: number, force = false) => {
        const current = get().serverVersions[serverId];
        if (current && !force) return current;

        try {
            const { getServerVersion } = await import('../utils/tauri');
            const version = await getServerVersion(serverId);
            set((state) => ({
                serverVersions: { ...state.serverVersions, [serverId]: version }
            }));
            return version;
        } catch (err) {
            console.error(`Failed to get version for server ${serverId}:`, err);
            const fallback = 'Unknown';
            set((state) => ({
                serverVersions: { ...state.serverVersions, [serverId]: fallback }
            }));
            return fallback;
        }
    },

    fetchAllServerVersions: async (force = false) => {
        const { servers, fetchServerVersion } = get();
        await Promise.all(servers.map(s => fetchServerVersion(s.id, force)));
    },

    fetchLatestPublicVersion: async () => {
        try {
            const { getLatestServerVersion } = await import('../utils/tauri');
            const latest = await getLatestServerVersion();
            set({ latestPublicVersion: latest });
            return latest;
        } catch (err) {
            console.error('Failed to fetch latest public version:', err);
            return null;
        }
    },

    isServerOutdated: (serverId: number) => {
        const { serverVersions, latestPublicVersion } = get();
        const localVer = serverVersions[serverId];
        if (!localVer || !latestPublicVersion) return false;
        const match = localVer.match(/Build\s+(\d+)/i);
        if (match && match[1]) {
            const localNum = parseInt(match[1].trim(), 10);
            const remoteNum = parseInt(latestPublicVersion.trim(), 10);
            if (!isNaN(localNum) && !isNaN(remoteNum)) {
                return remoteNum > localNum;
            }
            return match[1].trim() !== latestPublicVersion.trim();
        }
        if (localVer.startsWith('Build ')) {
            return !localVer.includes(latestPublicVersion.trim());
        }
        return false;
    },

    refreshServers: async () => {
        const operationsAtRequest = get().operationStates;
        const seq = ++refreshSeq;
        try {
            const { getAllServers } = await import('../utils/tauri');
            const freshServers = await getAllServers();

            // Drop stale out-of-order responses so slower polls never overwrite newer state
            if (seq < latestAppliedRefreshSeq) {
                return;
            }
            latestAppliedRefreshSeq = seq;

            const savedActiveIdStr = localStorage.getItem('activeAsaServerId');
            const savedActiveId = savedActiveIdStr ? parseInt(savedActiveIdStr, 10) : null;

            set((state) => {
                const currentStatusMap = new Map(
                    state.servers.map(s => [s.id, s.status])
                );
                const merged = freshServers.map(s => {
                    const currentStatus = currentStatusMap.get(s.id);
                    const activeOp = state.operationStates[s.id]?.state;
                    // A poll issued before completion may resolve after a verified exit.
                    // Preserve just this server's status, still updating the other rows.
                    if (activeOp === 'stopping' || activeOp === 'backing_up' || operationsAtRequest[s.id] !== state.operationStates[s.id]) {
                        return { ...s, status: currentStatus ?? s.status };
                    }
                    if (activeOp === 'restarting' && (s.status === 'online' || s.status === 'running' || s.status === 'stopped')) {
                        return { ...s, status: 'restarting' as ServerStatus };
                    }
                    if (currentStatus === 'online' && (s.status === 'running' || s.status === 'starting')) {
                        return { ...s, status: 'online' as const };
                    }
                    return s;
                });

                // Compare merged servers with state.servers to prevent redundant state mutations
                const isChanged =
                    state.servers.length !== merged.length ||
                    merged.some((s, i) => {
                        const prev = state.servers[i];
                        if (!prev) return true;
                        return !shallowServerEquals(prev, s);
                    });

                let newActive = state.activeServer ? merged.find(s => s.id === state.activeServer!.id) || state.activeServer : null;
                if (savedActiveId !== null) {
                    const found = merged.find(s => s.id === savedActiveId);
                    if (found) newActive = found;
                }
                if (!newActive && merged.length > 0) {
                    newActive = merged[0];
                    localStorage.setItem('activeAsaServerId', newActive.id.toString());
                }

                if (!isChanged && state.activeServer?.id === newActive?.id) {
                    return state;
                }

                return { servers: merged, activeServer: newActive };
            });
        } catch (error) {
            console.error('Failed to refresh servers:', error);
            import('react-hot-toast').then(({ default: toast }) => {
                toast.error(i18n.t('serverStore.loadFailed', { defaultValue: 'Failed to load servers: {{error}}', error: String(error) }));
            });
        }
    }
}));

// Automatic background update checking every 10 minutes (overlap-guarded)
if (typeof window !== 'undefined') {
    setInterval(() => {
        if (versionPollInFlight) return;
        versionPollInFlight = true;
        const store = useServerStore.getState();
        Promise.allSettled([
            store.fetchLatestPublicVersion(),
            store.fetchAllServerVersions(true),
        ]).finally(() => {
            versionPollInFlight = false;
        });
    }, 600000);
}
