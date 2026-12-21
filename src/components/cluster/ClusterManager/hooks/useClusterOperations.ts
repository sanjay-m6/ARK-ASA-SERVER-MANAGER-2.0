import { useState, useEffect, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { ClusterActivityEntry, RollingRestartJobStatus } from '../types/cluster';

const MAX_ACTIVITY_ITEMS = 80;

export function useClusterOperations(clusterId: number | null, isAse: boolean) {
    const [activities, setActivities] = useState<ClusterActivityEntry[]>([]);
    const [rollingJob, setRollingJob] = useState<RollingRestartJobStatus | null>(null);
    const [customThumbnails, setCustomThumbnails] = useState<Record<string, string>>({});

    const logActivity = useCallback(
        (
            level: ClusterActivityEntry['level'],
            message: string,
            server?: { id?: number; name?: string }
        ) => {
            const entry: ClusterActivityEntry = {
                id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                timestamp: new Date().toLocaleTimeString(),
                level,
                message,
                serverId: server?.id,
                serverName: server?.name,
            };
            setActivities((prev) => [entry, ...prev].slice(0, MAX_ACTIVITY_ITEMS));
        },
        []
    );

    const clearActivities = useCallback(() => setActivities([]), []);

    // Load cached custom map thumbnails once
    useEffect(() => {
        let mounted = true;
        invoke<Record<string, string>>('get_custom_map_thumbnails')
            .then((map) => {
                if (mounted && map && typeof map === 'object') {
                    setCustomThumbnails(map);
                }
            })
            .catch(() => {
                // Keep empty map outside Tauri
            });
        return () => {
            mounted = false;
        };
    }, []);

    const saveThumbnail = useCallback(async (mapKey: string, dataUrl: string) => {
        const saved = await invoke<string>('save_custom_map_thumbnail', {
            mapKey,
            dataUrl,
        });
        setCustomThumbnails((prev) => ({ ...prev, [mapKey]: saved }));
    }, []);

    const removeThumbnail = useCallback(async (mapKey: string) => {
        await invoke('remove_custom_map_thumbnail', { mapKey });
        setCustomThumbnails((prev) => {
            const next = { ...prev };
            delete next[mapKey];
            return next;
        });
    }, []);

    // Hydrate and subscribe to rolling restart job updates
    useEffect(() => {
        if (clusterId === null) {
            setRollingJob(null);
            return;
        }
        let mounted = true;
        let unlisten: UnlistenFn | null = null;

        invoke<RollingRestartJobStatus | null>('get_cluster_rolling_restart_status', {
            clusterId,
            isAse,
        })
            .then((status) => {
                if (mounted) setRollingJob(status);
            })
            .catch(() => {});

        listen<RollingRestartJobStatus>('cluster-rolling-restart', (event) => {
            if (!mounted) return;
            const payload = event.payload;
            if (payload.clusterId === clusterId && payload.isAse === isAse) {
                setRollingJob(payload);
                const level =
                    payload.state === 'failed'
                        ? 'error'
                        : payload.state === 'completed'
                          ? 'success'
                          : payload.state === 'cancelled'
                            ? 'warning'
                            : 'info';
                logActivity(level, payload.message, {
                    id: payload.currentServerId ?? undefined,
                    name: payload.currentServerName ?? undefined,
                });
            }
        })
            .then((fn) => {
                if (mounted) unlisten = fn;
                else fn();
            })
            .catch(() => {});

        return () => {
            mounted = false;
            if (unlisten) unlisten();
        };
    }, [clusterId, isAse, logActivity]);

    return {
        activities,
        logActivity,
        clearActivities,
        rollingJob,
        setRollingJob,
        customThumbnails,
        saveThumbnail,
        removeThumbnail,
    };
}
