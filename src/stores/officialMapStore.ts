import { create } from 'zustand';
import { convertFileSrc } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import toast from 'react-hot-toast';
import {
    BUILTIN_OFFICIAL_MAPS,
    OfficialMapEntry,
    OfficialMapRecord,
    OfficialMapSyncResult,
    mergeOfficialMapsCatalog,
} from '../data/officialMapsCatalog';
import { getOfficialMaps, syncOfficialMaps } from '../utils/tauri';

interface OfficialMapStoreState {
    maps: OfficialMapEntry[];
    lastSyncedAt: string | null;
    isSyncing: boolean;
    newlyDiscoveredIds: string[];
    initialized: boolean;
    initOfficialMaps: () => Promise<void>;
    syncNow: (force?: boolean) => Promise<OfficialMapSyncResult | null>;
    applyRecords: (records: OfficialMapRecord[], newlyDiscovered?: string[], lastSyncedAt?: string | null) => void;
}

const safeResolveLocalPath = (localPath: string): string => {
    try {
        return convertFileSrc(localPath);
    } catch {
        return localPath;
    }
};

let listenerRegistered = false;

export const useOfficialMapStore = create<OfficialMapStoreState>((set, get) => ({
    maps: BUILTIN_OFFICIAL_MAPS,
    lastSyncedAt: null,
    isSyncing: false,
    newlyDiscoveredIds: [],
    initialized: false,

    applyRecords: (records, newlyDiscovered = [], lastSyncedAt) => {
        const prevNewly = get().newlyDiscoveredIds;
        const combinedNewly = Array.from(new Set([...prevNewly, ...newlyDiscovered]));
        const merged = mergeOfficialMapsCatalog(
            BUILTIN_OFFICIAL_MAPS,
            records,
            safeResolveLocalPath,
            combinedNewly
        );
        const latestSync =
            lastSyncedAt ??
            records.map(r => r.lastSyncedAt).find(Boolean) ??
            get().lastSyncedAt;

        set({
            maps: merged,
            newlyDiscoveredIds: combinedNewly,
            lastSyncedAt: latestSync,
        });
    },

    initOfficialMaps: async () => {
        if (!listenerRegistered) {
            listenerRegistered = true;
            listen<OfficialMapSyncResult>('official-maps-updated', (event) => {
                if (event.payload?.maps) {
                    get().applyRecords(
                        event.payload.maps,
                        event.payload.newlyDiscovered || [],
                        event.payload.lastSyncedAt
                    );
                }
            }).catch(() => {
                listenerRegistered = false;
            });
        }

        if (get().initialized) return;
        set({ initialized: true });
        try {
            const records = await getOfficialMaps();
            if (Array.isArray(records) && records.length > 0) {
                get().applyRecords(records);
            }
        } catch (err) {
            console.warn('Could not load cached official maps:', err);
        }
    },

    syncNow: async (force = true) => {
        if (get().isSyncing) return null;
        set({ isSyncing: true });
        try {
            const res = await syncOfficialMaps(force);
            if (res?.maps) {
                get().applyRecords(res.maps, res.newlyDiscovered || [], res.lastSyncedAt);
            }
            if (res?.newlyDiscovered && res.newlyDiscovered.length > 0) {
                toast.success(`New official map(s) detected: ${res.newlyDiscovered.join(', ')}`);
            } else {
                toast.success('Official map catalog synced with Steam.');
            }
            return res;
        } catch (err) {
            console.error('Failed to sync official maps:', err);
            toast.error(`Official map sync failed: ${err}`);
            return null;
        } finally {
            set({ isSyncing: false });
        }
    },
}));
