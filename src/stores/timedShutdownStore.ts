import { create } from 'zustand';
import { toast } from 'react-hot-toast';
import i18n from '../i18n';
import { rconBroadcast, stopServer, forceStopServer, createBackup } from '../utils/tauri';
import { aseRconBroadcast, stopAseServer, forceStopAseServer, createAseBackup } from '../ase/utils/aseCommands';
import type { ServerType } from '../types';
import { useServerStore } from './serverStore';
import { useAseServerStore } from '../ase/stores/aseServerStore';

// ASA and ASE profiles have independent IDs. Only the in-memory timer key is signed.
export const shutdownKey = (id: number, type: ServerType) => type === 'ASE' ? -id : id;

export interface ActiveShutdown {
    serverId: number;
    serverName: string;
    serverType: 'ASA' | 'ASE';
    totalSeconds: number;
    remainingSeconds: number;
    messageTemplate: string;
    intervalId: number;
}

interface TimedShutdownStore {
    activeShutdowns: Record<number, ActiveShutdown>;
    startShutdown: (
        serverId: number,
        serverName: string,
        serverType: 'ASA' | 'ASE',
        durationSeconds: number,
        messageTemplate: string
    ) => void;
    cancelShutdown: (serverId: number, serverType: ServerType, silent?: boolean) => void;
    formatTime: (seconds: number) => string;
}

export const useTimedShutdownStore = create<TimedShutdownStore>((set, get) => ({
    activeShutdowns: {},

    formatTime: (seconds: number) => {
        if (seconds >= 60) {
            const mins = Math.floor(seconds / 60);
            const secs = seconds % 60;
            if (secs === 0) {
                return `${mins} minute${mins > 1 ? 's' : ''}`;
            }
            return `${mins}m ${secs}s`;
        }
        return `${seconds} second${seconds > 1 ? 's' : ''}`;
    },

    startShutdown: (serverId, serverName, serverType, durationSeconds, messageTemplate) => {
        const key = shutdownKey(serverId, serverType);
        // Cancel existing countdown if running
        get().cancelShutdown(serverId, serverType);

        const sendBroadcast = async (msg: string) => {
            try {
                if (serverType === 'ASE') {
                    await aseRconBroadcast(serverId, msg);
                } else {
                    await rconBroadcast(serverId, msg);
                }
            } catch (err) {
                console.warn(`[TimedShutdown] Failed to send broadcast to server ${serverId}:`, err);
            }
        };

        const formatMessage = (sec: number) => {
            const formattedTime = get().formatTime(sec);
            if (messageTemplate.includes('{time}')) {
                return messageTemplate.replace(/\{time\}/g, formattedTime);
            }
            return i18n.t('timedShutdown.broadcastRemaining', { defaultValue: '{{message}} ({{time}} remaining)', message: messageTemplate, time: formattedTime });
        };

        // Initial broadcast announcement
        const initialMsg = formatMessage(durationSeconds);
        sendBroadcast(initialMsg);
        toast.success(i18n.t('timedShutdown.toast.started', { defaultValue: 'Timed shutdown started for "{{name}}" ({{time}})', name: serverName, time: get().formatTime(durationSeconds) }));

        let currentRemaining = durationSeconds;

        const intervalId = window.setInterval(async () => {
            currentRemaining -= 1;

            if (currentRemaining <= 0) {
                get().cancelShutdown(serverId, serverType, true);
                await stopManagedServer(serverId, serverType, 'countdown');
                return;
            }

            // Checkpoints for broadcasts:
            // 15m (900s), 10m (600s), 5m (300s), 3m (180s), 2m (120s), 1m (60s), 30s, 15s, 10s, 5s
            const checkpoints = [900, 600, 300, 180, 120, 60, 30, 15, 10, 5];
            if (checkpoints.includes(currentRemaining)) {
                const broadcastMsg = formatMessage(currentRemaining);
                sendBroadcast(broadcastMsg);
            }

            // Update remaining time in state
            set((state) => {
                const existing = state.activeShutdowns[key];
                if (!existing) return state;
                return {
                    activeShutdowns: {
                        ...state.activeShutdowns,
                        [key]: {
                            ...existing,
                            remainingSeconds: currentRemaining
                        }
                    }
                };
            });
        }, 1000);

        set((state) => ({
            activeShutdowns: {
                ...state.activeShutdowns,
                [key]: {
                    serverId,
                    serverName,
                    serverType,
                    totalSeconds: durationSeconds,
                    remainingSeconds: durationSeconds,
                    messageTemplate,
                    intervalId
                }
            }
        }));
    },

    cancelShutdown: (serverId, serverType, silent = false) => {
        const key = shutdownKey(serverId, serverType);
        const existing = get().activeShutdowns[key];
        if (!existing) return;
        window.clearInterval(existing.intervalId);
        set((state) => {
            const next = { ...state.activeShutdowns };
            delete next[key];
            return { activeShutdowns: next };
        });
        if (silent) return;

        const cancelMsg = 'ℹ️ ' + i18n.t('timedShutdown.broadcastCancelled', 'Scheduled server shutdown has been CANCELLED by server administrator.');
        const broadcast = serverType === 'ASE' ? aseRconBroadcast : rconBroadcast;
        broadcast(serverId, cancelMsg).catch(() => {});
        toast.success(i18n.t('timedShutdown.toast.cancelled', { defaultValue: 'Shutdown cancelled for "{{name}}"', name: existing.serverName }));
    }
}));

// The backend owns SaveWorld and DoExit. Never send a second save from a timer,
// retry an uncertain write, or turn a failed graceful stop into a force stop.
export async function stopManagedServer(
    serverId: number,
    serverType: ServerType,
    mode: 'graceful' | 'countdown' | 'confirmedForce' | 'backupAndStop' = 'graceful',
): Promise<boolean> {
    const ase = serverType === 'ASE';
    const store = ase ? useAseServerStore.getState() : useServerStore.getState();
    const name = store.servers.find(server => server.id === serverId)?.name ?? `#${serverId}`;
    const id = `stop-${serverType}-${serverId}`;
    const force = mode === 'confirmedForce';
    const withBackup = mode === 'backupAndStop';
    const initialMsg = force
        ? i18n.t('serverManager.labels.stopping', 'Stopping...')
        : withBackup
            ? i18n.t('serverManager.backupAndStopping', 'Saving & shutting down before backup...')
            : i18n.t('serverManager.serverStopping', 'Stopping server gracefully...');

    if (!store.beginServerOperation(serverId, 'stopping', initialMsg)) {
        toast(i18n.t('serverManager.errors.operationInProgress', 'Server operation is already in progress.'), { id: `busy-${id}` });
        return false;
    }

    useTimedShutdownStore.getState().cancelShutdown(serverId, serverType, true);
    toast.loading(`${name} — ${initialMsg}`, { id });
    try {
        if (mode === 'countdown') {
            const broadcast = ase ? aseRconBroadcast : rconBroadcast;
            await broadcast(serverId, '⚠️ Server is shutting down NOW! Saving world data...').catch(() => {});
        }
        const stop = force
            ? (ase ? forceStopAseServer : forceStopServer)
            : (ase ? stopAseServer : stopServer);
        await stop(serverId);

        if (withBackup) {
            const backingUpMsg = i18n.t('serverManager.creatingShutdownBackup', 'Server stopped — creating backup...');
            store.setServerOperationState(serverId, 'backing_up', backingUpMsg);
            toast.loading(`${name} — ${backingUpMsg}`, { id });
            try {
                if (ase) {
                    await createAseBackup(serverId);
                } else {
                    await createBackup(serverId, 'manual');
                }
            } catch (backupError) {
                const warnMsg = i18n.t('serverManager.stoppedBackupFailed', {
                    defaultValue: 'Server stopped cleanly, but backup failed: {{error}}',
                    error: String(backupError),
                });
                // Clear 'backing_up' state first so status can transition to 'stopped' while keeping the UI warning visible.
                store.failServerOperation(serverId, warnMsg);
                store.updateServerStatus(serverId, 'stopped');
                toast.error(`${name} — ${warnMsg}`, { id, duration: 10000 });
                return true;
            }
            store.endServerOperation(serverId);
            store.updateServerStatus(serverId, 'stopped');
            toast.success(`${name} — ${i18n.t('serverManager.serverStoppedAndBackedUp', 'Server stopped & backup created')}`, { id });
            return true;
        }

        store.endServerOperation(serverId);
        store.updateServerStatus(serverId, 'stopped');
        toast.success(`${name} — ${i18n.t('serverManager.serverStopped', 'Server stopped')}`, { id });
        return true;
    } catch (error) {
        store.failServerOperation(serverId, String(error));
        toast.error(i18n.t('timedShutdown.toast.stopFailed', {
            defaultValue: 'Failed to stop server "{{name}}": {{error}}', name, error: String(error),
        }), { id, duration: 10000 });
        void store.refreshServers();
        return false;
    }
}
