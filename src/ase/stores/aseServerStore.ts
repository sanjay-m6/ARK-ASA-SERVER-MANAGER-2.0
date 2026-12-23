import { create } from 'zustand';
import type { AseServer, AseServerStatus } from '../types/ase.types';

export type AseServerOperationKind =
    | 'idle'
    | 'starting'
    | 'stopping'
    | 'backing_up'
    | 'restarting'
    | 'updating'
    | 'reconciling'
    | 'failed';

export interface AseServerOperationEntry {
    state: AseServerOperationKind;
    error?: string | null;
    message?: string | null;
    startedAt?: number;
}

const ASE_BUSY_STATES = new Set<AseServerOperationKind>([
    'starting',
    'stopping',
    'backing_up',
    'restarting',
    'updating',
    'reconciling',
]);

let aseRefreshSeq = 0;
let aseLatestAppliedSeq = 0;
let aseVersionPollInFlight = false;

interface AseServerStore {
    servers: AseServer[];
    activeServer: AseServer | null;
    serverVersions: Record<number, string>;
    latestPublicVersion: string | null;
    operationStates: Record<number, AseServerOperationEntry>;
    setServers: (servers: AseServer[]) => void;
    addServer: (server: AseServer) => void;
    removeServer: (serverId: number) => void;
    updateServerStatus: (serverId: number, status: AseServerStatus) => void;
    setActiveServer: (server: AseServer | null) => void;
    beginServerOperation: (serverId: number, kind: Exclude<AseServerOperationKind, 'idle' | 'failed'>, message?: string | null) => boolean;
    setServerOperationState: (serverId: number, kind: Exclude<AseServerOperationKind, 'idle' | 'failed'>, message?: string | null) => void;
    setServerOperationMessage: (serverId: number, message: string | null) => void;
    endServerOperation: (serverId: number) => void;
    failServerOperation: (serverId: number, error: string) => void;
    isServerBusy: (serverId: number) => boolean;
    refreshServers: () => Promise<void>;
    fetchServerVersion: (serverId: number, force?: boolean) => Promise<string>;
    fetchAllServerVersions: (force?: boolean) => Promise<void>;
    fetchLatestPublicVersion: () => Promise<string | null>;
    isServerOutdated: (serverId: number) => boolean;
}

export const useAseServerStore = create<AseServerStore>((set, get) => ({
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
        if (current && ASE_BUSY_STATES.has(current.state)) {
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
            return {
                operationStates: {
                    ...state.operationStates,
                    [serverId]: { state: 'idle', error: null, message: null },
                },
            };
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
        return Boolean(entry && ASE_BUSY_STATES.has(entry.state));
    },

    updateServerStatus: (serverId, status) => {
        // Wait for the stop command to confirm exit before accepting status events.
        const activeOp = get().operationStates[serverId]?.state;
        if (activeOp === 'stopping' || activeOp === 'backing_up' ||
            (activeOp === 'restarting' && (status === 'online' || status === 'running'))) {
            return;
        }
        set((state) => {
            return {
                servers: state.servers.map((server) =>
                    server.id === serverId ? { ...server, status } : server
                ),
                activeServer: state.activeServer?.id === serverId
                    ? { ...state.activeServer, status }
                    : state.activeServer,
            };
        });
    },

    setActiveServer: (server) => set({ activeServer: server }),

    fetchServerVersion: async (serverId: number, force = false) => {
        const current = get().serverVersions[serverId];
        if (current && !force) return current;

        try {
            const { getAseServerVersion } = await import('../utils/aseCommands');
            const version = await getAseServerVersion(serverId);
            set((state) => ({
                serverVersions: { ...state.serverVersions, [serverId]: version }
            }));
            return version;
        } catch (err) {
            console.error(`[ASE] Failed to get version for server ${serverId}:`, err);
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
            const { getLatestAseServerVersion } = await import('../utils/aseCommands');
            const latest = await getLatestAseServerVersion();
            set({ latestPublicVersion: latest });
            return latest;
        } catch (err) {
            console.error('[ASE] Failed to fetch latest public version:', err);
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
        const seq = ++aseRefreshSeq;
        try {
            const { getAseServers } = await import('../utils/aseCommands');
            const freshServers = await getAseServers();

            if (seq < aseLatestAppliedSeq) {
                return;
            }
            aseLatestAppliedSeq = seq;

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
                        return { ...s, status: 'restarting' as AseServerStatus };
                    }
                    if (currentStatus === 'online' && (s.status === 'running' || s.status === 'starting')) {
                        return { ...s, status: 'online' as const };
                    }
                    return s;
                });

                const isChanged =
                    state.servers.length !== merged.length ||
                    merged.some((s, i) => {
                        const prev = state.servers[i];
                        if (!prev) return true;
                        return JSON.stringify(prev) !== JSON.stringify(s);
                    });

                const nextActive = state.activeServer
                    ? merged.find((s) => s.id === state.activeServer!.id) || null
                    : null;
                const isActiveChanged =
                    state.activeServer?.id !== nextActive?.id ||
                    state.activeServer?.status !== nextActive?.status;

                if (!isChanged && !isActiveChanged) {
                    return state;
                }

                return {
                    servers: isChanged ? merged : state.servers,
                    activeServer: nextActive,
                };
            });
        } catch (error) {
            console.error('[ASE] Failed to refresh servers:', error);
            Promise.all([import('react-hot-toast'), import('i18next')]).then(([{ default: toast }, { default: i18n }]) => {
                toast.error(i18n.t('ase.serverStore.loadFailed', { defaultValue: 'Failed to load ASE servers: {{error}}', error: String(error) }));
            });
        }
    }
}));

// Automatic background update checking every 10 minutes for ASE (overlap-guarded)
if (typeof window !== 'undefined') {
    setInterval(() => {
        if (aseVersionPollInFlight) return;
        aseVersionPollInFlight = true;
        const store = useAseServerStore.getState();
        Promise.allSettled([
            store.fetchLatestPublicVersion(),
            store.fetchAllServerVersions(true),
        ]).finally(() => {
            aseVersionPollInFlight = false;
        });
    }, 600000);
}
