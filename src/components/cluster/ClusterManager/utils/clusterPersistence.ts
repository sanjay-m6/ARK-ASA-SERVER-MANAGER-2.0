import { invoke } from '@tauri-apps/api/core';
import type { PersistedClusterLayout } from '../types/cluster';

const DEFAULT_LAYOUT: PersistedClusterLayout = {
    positions: {},
    zoom: 1,
    panX: 0,
    panY: 0,
    layoutMode: 'auto',
    locked: false,
};

function storageKey(clusterId: number, isAse: boolean): string {
    return `asm_cluster_layout_v1_${isAse ? 'ASE' : 'ASA'}_${clusterId}`;
}

export function getDefaultPersistedLayout(): PersistedClusterLayout {
    return { ...DEFAULT_LAYOUT, positions: {} };
}

export async function loadClusterLayout(
    clusterId: number,
    isAse: boolean
): Promise<PersistedClusterLayout> {
    try {
        const raw = await invoke<string | null>('get_cluster_ui_layout', {
            clusterId,
            isAse,
        });
        if (raw) {
            const parsed = JSON.parse(raw) as Partial<PersistedClusterLayout>;
            return {
                positions: parsed.positions && typeof parsed.positions === 'object' ? parsed.positions : {},
                zoom: typeof parsed.zoom === 'number' && Number.isFinite(parsed.zoom) ? parsed.zoom : 1,
                panX: typeof parsed.panX === 'number' && Number.isFinite(parsed.panX) ? parsed.panX : 0,
                panY: typeof parsed.panY === 'number' && Number.isFinite(parsed.panY) ? parsed.panY : 0,
                layoutMode: parsed.layoutMode === 'manual' ? 'manual' : 'auto',
                locked: Boolean(parsed.locked),
            };
        }
    } catch {
        // Fallback to localStorage (e.g., browser preview or transient backend issue)
    }
    try {
        const local = localStorage.getItem(storageKey(clusterId, isAse));
        if (local) {
            const parsed = JSON.parse(local) as Partial<PersistedClusterLayout>;
            return {
                positions: parsed.positions && typeof parsed.positions === 'object' ? parsed.positions : {},
                zoom: typeof parsed.zoom === 'number' ? parsed.zoom : 1,
                panX: typeof parsed.panX === 'number' ? parsed.panX : 0,
                panY: typeof parsed.panY === 'number' ? parsed.panY : 0,
                layoutMode: parsed.layoutMode === 'manual' ? 'manual' : 'auto',
                locked: Boolean(parsed.locked),
            };
        }
    } catch {
        // Ignore storage parse failure
    }
    return getDefaultPersistedLayout();
}

export async function saveClusterLayout(
    clusterId: number,
    isAse: boolean,
    layout: PersistedClusterLayout
): Promise<void> {
    const payload = JSON.stringify(layout);
    try {
        localStorage.setItem(storageKey(clusterId, isAse), payload);
    } catch {
        // Ignore quota errors
    }
    try {
        await invoke('save_cluster_ui_layout', {
            clusterId,
            isAse,
            layoutJson: payload,
        });
    } catch {
        // Silently keep local copy if backend unavailable
    }
}
