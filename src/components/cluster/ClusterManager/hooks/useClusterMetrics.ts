import { useState, useEffect, useRef, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { ServerHealthSnapshot } from '../types/cluster';

const POLL_INTERVAL_MS = 10_000;

/**
 * Single shared polling hook for real backend cluster server metrics.
 * Passes `isAse` explicitly to prevent ASA/ASE ID collisions, pauses while hidden,
 * and avoids overlapping IPC calls.
 */
export function useClusterMetrics(clusterId: number | null, isAse: boolean) {
    const [healthMap, setHealthMap] = useState<Map<number, ServerHealthSnapshot>>(() => new Map());
    const [lastUpdated, setLastUpdated] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);
    const inFlightRef = useRef(false);
    const mountedRef = useRef(true);
    const reqGenRef = useRef(0);

    const fetchMetrics = useCallback(async () => {
        if (clusterId === null || inFlightRef.current) return;
        inFlightRef.current = true;
        const myGen = ++reqGenRef.current;

        try {
            const list = await invoke<ServerHealthSnapshot[]>('get_cluster_servers_health', {
                clusterId,
                isAse,
            });
            if (!mountedRef.current || myGen !== reqGenRef.current) return;
            const next = new Map<number, ServerHealthSnapshot>();
            for (const item of list) {
                next.set(item.id, item);
            }
            setHealthMap(next);
            setLastUpdated(Date.now());
            setError(null);
        } catch (err) {
            if (!mountedRef.current || myGen !== reqGenRef.current) return;
            setError(typeof err === 'string' ? err : String(err));
        } finally {
            inFlightRef.current = false;
        }
    }, [clusterId, isAse]);

    useEffect(() => {
        mountedRef.current = true;
        setHealthMap(new Map());
        setError(null);
        setLastUpdated(null);

        if (clusterId === null) {
            return () => {
                mountedRef.current = false;
            };
        }

        fetchMetrics();
        const timer = window.setInterval(() => {
            if (document.visibilityState === 'visible') {
                fetchMetrics();
            }
        }, POLL_INTERVAL_MS);

        return () => {
            mountedRef.current = false;
            window.clearInterval(timer);
        };
    }, [clusterId, isAse, fetchMetrics]);

    return { healthMap, lastUpdated, error, refreshMetrics: fetchMetrics };
}
