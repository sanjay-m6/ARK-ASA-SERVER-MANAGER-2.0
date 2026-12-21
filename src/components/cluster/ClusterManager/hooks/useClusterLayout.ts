import { useState, useEffect, useRef, useCallback } from 'react';
import type { LayoutMode, NodePosition, PersistedClusterLayout } from '../types/cluster';
import { computeAutoLayout } from '../utils/clusterLayoutEngine';
import { loadClusterLayout, saveClusterLayout } from '../utils/clusterPersistence';

interface UseClusterLayoutArgs {
    clusterId: number | null;
    isAse: boolean;
    serverIds: number[];
    canvasWidth: number;
    canvasHeight: number;
    zoom: number;
    panX: number;
    panY: number;
    onRestoreViewport: (zoom: number, panX: number, panY: number) => void;
    onFitViewport: (positions: Record<number, NodePosition>, ids: number[]) => void;
}

export function useClusterLayout({
    clusterId,
    isAse,
    serverIds,
    canvasWidth,
    canvasHeight,
    zoom,
    panX,
    panY,
    onRestoreViewport,
    onFitViewport,
}: UseClusterLayoutArgs) {
    const [positions, setPositions] = useState<Record<number, NodePosition>>({});
    const [layoutMode, setLayoutMode] = useState<LayoutMode>('auto');
    const [locked, setLocked] = useState(false);
    const [hydratedClusterKey, setHydratedClusterKey] = useState<string | null>(null);
    const saveTimerRef = useRef<number | null>(null);
    const serverIdsKey = serverIds.join(',');
    const clusterKey = clusterId !== null ? `${isAse ? 'ASE' : 'ASA'}:${clusterId}` : null;

    // Load persisted layout when switching cluster
    useEffect(() => {
        let cancelled = false;
        if (clusterId === null || !clusterKey) {
            setPositions({});
            setHydratedClusterKey(null);
            return () => {
                cancelled = true;
            };
        }

        loadClusterLayout(clusterId, isAse).then((saved) => {
            if (cancelled) return;
            const parsedPositions: Record<number, NodePosition> = {};
            for (const [k, v] of Object.entries(saved.positions)) {
                const sid = Number(k);
                if (Number.isFinite(sid) && v && Number.isFinite(v.x) && Number.isFinite(v.y)) {
                    parsedPositions[sid] = { x: v.x, y: v.y };
                }
            }

            const hasAllCurrent =
                serverIds.length > 0 && serverIds.every((sid) => Boolean(parsedPositions[sid]));

            if (saved.layoutMode === 'manual' && hasAllCurrent) {
                setPositions(parsedPositions);
                setLayoutMode('manual');
                setLocked(saved.locked);
                onRestoreViewport(saved.zoom, saved.panX, saved.panY);
            } else {
                const auto = computeAutoLayout({
                    serverIds,
                    canvasWidth: canvasWidth || 960,
                    canvasHeight: canvasHeight || 620,
                });
                const merged: Record<number, NodePosition> = { ...auto.positions };
                if (saved.layoutMode === 'manual') {
                    for (const sid of serverIds) {
                        if (parsedPositions[sid]) {
                            merged[sid] = parsedPositions[sid];
                        }
                    }
                }
                setPositions(merged);
                setLayoutMode(saved.layoutMode);
                setLocked(saved.locked);
                if (saved.layoutMode === 'manual' && Object.keys(parsedPositions).length > 0) {
                    onRestoreViewport(saved.zoom, saved.panX, saved.panY);
                } else {
                    onFitViewport(merged, serverIds);
                }
            }
            setHydratedClusterKey(clusterKey);
        });

        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [clusterKey]);

    // When servers are added/removed in the active cluster, preserve existing coordinates
    useEffect(() => {
        if (!clusterKey || hydratedClusterKey !== clusterKey) return;
        setPositions((prev) => {
            const existingValid = serverIds.every((sid) => Boolean(prev[sid]));
            const extraKeys = Object.keys(prev).filter((k) => !serverIds.includes(Number(k)));
            if (existingValid && extraKeys.length === 0) {
                return prev;
            }
            const auto = computeAutoLayout({
                serverIds,
                canvasWidth: canvasWidth || 960,
                canvasHeight: canvasHeight || 620,
            });
            if (layoutMode === 'auto') {
                return auto.positions;
            }
            const next: Record<number, NodePosition> = {};
            for (const sid of serverIds) {
                next[sid] = prev[sid] ?? auto.positions[sid];
            }
            return next;
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [serverIdsKey, clusterKey, hydratedClusterKey]);

    // Debounced persistence per cluster
    const persistNow = useCallback(
        (
            nextPositions: Record<number, NodePosition>,
            nextMode: LayoutMode,
            nextLocked: boolean,
            nextZoom: number,
            nextPanX: number,
            nextPanY: number
        ) => {
            if (clusterId === null || !clusterKey || hydratedClusterKey !== clusterKey) return;
            if (saveTimerRef.current !== null) {
                window.clearTimeout(saveTimerRef.current);
            }
            saveTimerRef.current = window.setTimeout(() => {
                const stringPositions: Record<string, NodePosition> = {};
                for (const [sid, p] of Object.entries(nextPositions)) {
                    stringPositions[String(sid)] = { x: Math.round(p.x), y: Math.round(p.y) };
                }
                const payload: PersistedClusterLayout = {
                    positions: stringPositions,
                    zoom: nextZoom,
                    panX: Math.round(nextPanX),
                    panY: Math.round(nextPanY),
                    layoutMode: nextMode,
                    locked: nextLocked,
                };
                saveClusterLayout(clusterId, isAse, payload);
            }, 350);
        },
        [clusterId, isAse, clusterKey, hydratedClusterKey]
    );

    useEffect(() => {
        persistNow(positions, layoutMode, locked, zoom, panX, panY);
    }, [positions, layoutMode, locked, zoom, panX, panY, persistNow]);

    useEffect(() => {
        return () => {
            if (saveTimerRef.current !== null) {
                window.clearTimeout(saveTimerRef.current);
            }
        };
    }, []);

    const updateNodePosition = useCallback(
        (serverId: number, x: number, y: number) => {
            if (locked) return;
            setLayoutMode('manual');
            setPositions((prev) => ({
                ...prev,
                [serverId]: { x: Math.round(x), y: Math.round(y) },
            }));
        },
        [locked]
    );

    const autoArrange = useCallback(() => {
        const auto = computeAutoLayout({
            serverIds,
            canvasWidth: canvasWidth || 960,
            canvasHeight: canvasHeight || 620,
        });
        setPositions(auto.positions);
        setLayoutMode('auto');
        onFitViewport(auto.positions, serverIds);
    }, [serverIds, canvasWidth, canvasHeight, onFitViewport]);

    const resetLayout = useCallback(() => {
        setLocked(false);
        const auto = computeAutoLayout({
            serverIds,
            canvasWidth: canvasWidth || 960,
            canvasHeight: canvasHeight || 620,
        });
        setPositions(auto.positions);
        setLayoutMode('auto');
        onFitViewport(auto.positions, serverIds);
    }, [serverIds, canvasWidth, canvasHeight, onFitViewport]);

    const toggleLock = useCallback(() => {
        setLocked((prev) => !prev);
    }, []);

    return {
        positions,
        layoutMode,
        locked,
        updateNodePosition,
        autoArrange,
        resetLayout,
        toggleLock,
    };
}
