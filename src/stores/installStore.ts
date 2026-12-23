import { create } from 'zustand';
import { listen } from '@tauri-apps/api/event';
import type { ServerType } from '../types';
import { toast } from 'react-hot-toast';
import i18n from '../i18n';
import { useServerStore } from './serverStore';
import { useAseServerStore } from '../ase/stores/aseServerStore';
import { normalizePath } from '../utils/helpers';

export { normalizePath };

const MAX_FINISHED_HISTORY = 20;

export function generateInstallJobId(): string {
    const bytes = new Uint8Array(16);
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
        globalThis.crypto.getRandomValues(bytes);
    } else {
        for (let i = 0; i < bytes.length; i++) {
            bytes[i] = Math.floor(Math.random() * 256);
        }
    }
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface InstallProgressData {
    jobId?: string;
    sequence?: number;
    installPath: string;
    stage: string;
    progress: number | null;
    message: string;
    isComplete: boolean;
    isError: boolean;
}

export interface ConsoleOutputData {
    jobId?: string;
    sequence?: number;
    stream?: 'stdout' | 'stderr' | null;
    installPath: string;
    line: string;
    lineType: string;
    timestamp: string;
}

export interface InstallTask {
    jobId: string;
    lastSequence: number;
    installPath: string;
    name: string;
    mapName: string;
    serverType: ServerType;
    progress: number | null;
    stage: string;
    message: string;
    isComplete: boolean;
    isError: boolean;
    logs: ConsoleOutputData[];
    startedAt: number;
    finishedAt?: number;
}

export interface DraftSetup {
    step: number;
    formData: any;
    baseDir: string;
}

export function resolveInstallTask(
    activeInstalls: Record<string, InstallTask>,
    keyOrPath: string | null | undefined,
): InstallTask | null {
    if (!keyOrPath) return null;
    if (activeInstalls[keyOrPath]) return activeInstalls[keyOrPath];
    const norm = normalizePath(keyOrPath);
    if (activeInstalls[norm]) return activeInstalls[norm];
    return getLatestInstallForPath(activeInstalls, keyOrPath);
}

export function getLatestInstallForPath(
    activeInstalls: Record<string, InstallTask>,
    installPath: string,
): InstallTask | null {
    const norm = normalizePath(installPath);
    let best: InstallTask | null = null;
    for (const task of Object.values(activeInstalls)) {
        if (normalizePath(task.installPath) !== norm) continue;
        if (!best) {
            best = task;
            continue;
        }
        const bestActive = !best.isComplete && !best.isError;
        const currActive = !task.isComplete && !task.isError;
        if (currActive && !bestActive) {
            best = task;
        } else if (currActive === bestActive && task.startedAt >= best.startedAt) {
            best = task;
        }
    }
    return best;
}

function pruneFinishedHistory(
    activeInstalls: Record<string, InstallTask>,
    retiredJobIds: Record<string, number>,
): { activeInstalls: Record<string, InstallTask>; retiredJobIds: Record<string, number> } {
    const finished = Object.values(activeInstalls)
        .filter((t) => t.isComplete || t.isError)
        .sort((a, b) => (b.finishedAt ?? b.startedAt) - (a.finishedAt ?? a.startedAt));
    if (finished.length <= MAX_FINISHED_HISTORY) {
        return { activeInstalls, retiredJobIds };
    }
    const nextInstalls = { ...activeInstalls };
    const nextRetired = { ...retiredJobIds };
    for (const old of finished.slice(MAX_FINISHED_HISTORY)) {
        delete nextInstalls[old.jobId];
        nextRetired[old.jobId] = Date.now();
    }
    return { activeInstalls: nextInstalls, retiredJobIds: nextRetired };
}

function lookupServerMeta(installPath: string): {
    name: string;
    mapName: string;
    serverType: ServerType;
} {
    const normalized = normalizePath(installPath);
    const asaMatch = useServerStore.getState().servers.find((s) => normalizePath(s.installPath) === normalized);
    const aseMatch = asaMatch
        ? null
        : useAseServerStore.getState().servers.find((s) => normalizePath(s.installPath) === normalized);
    return {
        name: asaMatch?.name || aseMatch?.name || 'ARK Server',
        mapName: asaMatch?.config.mapName || aseMatch?.mapName || 'TheIsland_WP',
        serverType: asaMatch?.serverType || (aseMatch ? 'ASE' : 'ASA'),
    };
}

interface InstallStore {
    activeInstalls: Record<string, InstallTask>;
    latestJobByPath: Record<string, string>;
    retiredJobIds: Record<string, number>;
    currentlyViewingPath: string | null;
    isInstallCenterOpen: boolean;
    setInstallCenterOpen: (open: boolean) => void;
    toggleInstallCenter: () => void;
    startInstall: (
        installPath: string,
        name: string,
        mapName: string,
        serverType: ServerType,
        requestedJobId?: string,
    ) => string;
    updateProgress: (installPath: string, progress: InstallProgressData) => void;
    addLog: (installPath: string, log: ConsoleOutputData) => void;
    removeInstall: (keyOrPath: string) => void;
    clearCompleted: () => void;
    setViewingPath: (keyOrPath: string | null) => void;
    draftSetup: DraftSetup | null;
    setDraftSetup: (draft: DraftSetup | null) => void;
    isDraftOpen: boolean;
    setDraftOpen: (open: boolean) => void;
}

export const useInstallStore = create<InstallStore>((set) => ({
    activeInstalls: {},
    latestJobByPath: {},
    retiredJobIds: {},
    currentlyViewingPath: null,
    isInstallCenterOpen: false,
    draftSetup: null,
    isDraftOpen: false,

    setInstallCenterOpen: (isInstallCenterOpen) => set({ isInstallCenterOpen }),
    toggleInstallCenter: () => set((state) => ({ isInstallCenterOpen: !state.isInstallCenterOpen })),
    setDraftSetup: (draftSetup) => set({ draftSetup }),
    setDraftOpen: (isDraftOpen) => set({ isDraftOpen }),

    startInstall: (installPath, name, mapName, serverType, requestedJobId) => {
        const jobId = requestedJobId || generateInstallJobId();
        const normalized = normalizePath(installPath);
        const now = Date.now();
        set((state) => {
            const nextRetired = { ...state.retiredJobIds };
            const prevKey = state.latestJobByPath[normalized];
            if (prevKey && prevKey !== jobId) {
                const prevTask = state.activeInstalls[prevKey];
                if (prevTask && (prevTask.isComplete || prevTask.isError)) {
                    nextRetired[prevKey] = now;
                }
            }
            const nextInstalls: Record<string, InstallTask> = {
                ...state.activeInstalls,
                [jobId]: {
                    jobId,
                    lastSequence: 0,
                    installPath,
                    name,
                    mapName,
                    serverType,
                    progress: null,
                    stage: 'preparing',
                    message: i18n.t('installStore.preparing', 'Preparing installation...'),
                    isComplete: false,
                    isError: false,
                    logs: [],
                    startedAt: now,
                },
            };
            const pruned = pruneFinishedHistory(nextInstalls, nextRetired);
            return {
                activeInstalls: pruned.activeInstalls,
                retiredJobIds: pruned.retiredJobIds,
                latestJobByPath: { ...state.latestJobByPath, [normalized]: jobId },
            };
        });
        return jobId;
    },

    updateProgress: (installPath, progressData) =>
        set((state) => {
            const normalized = normalizePath(installPath);
            const hasExplicitJobId = typeof progressData.jobId === 'string' && progressData.jobId.length > 0;
            const jobId = hasExplicitJobId
                ? progressData.jobId!
                : state.latestJobByPath[normalized] || normalized;

            // Ignore late events belonging to already retired/removed/superseded jobs
            if (hasExplicitJobId && state.retiredJobIds[jobId]) {
                return state;
            }
            const latestForPath = state.latestJobByPath[normalized];
            if (hasExplicitJobId && latestForPath && latestForPath !== jobId && !state.activeInstalls[jobId]) {
                return state;
            }

            const existing = state.activeInstalls[jobId];
            if (
                existing &&
                typeof progressData.sequence === 'number' &&
                progressData.sequence <= existing.lastSequence
            ) {
                return state;
            }

            const seq = typeof progressData.sequence === 'number'
                ? progressData.sequence
                : (existing?.lastSequence ?? 0);
            const clampedProgress =
                progressData.progress === null || progressData.progress === undefined || !Number.isFinite(progressData.progress)
                    ? null
                    : Math.max(0, Math.min(100, progressData.progress));
            const now = Date.now();
            const isTerminal = progressData.isComplete || progressData.isError;

            let task: InstallTask;
            if (!existing) {
                const meta = lookupServerMeta(installPath);
                task = {
                    jobId,
                    lastSequence: seq,
                    installPath,
                    ...meta,
                    progress: clampedProgress,
                    stage: progressData.stage,
                    message: progressData.message,
                    isComplete: progressData.isComplete,
                    isError: progressData.isError,
                    logs: [],
                    startedAt: now,
                    finishedAt: isTerminal ? now : undefined,
                };
            } else {
                const toastId = `install-toast-${jobId}`;
                if (progressData.isComplete && !existing.isComplete) {
                    const msg =
                        progressData.message && progressData.message !== 'Update complete'
                            ? i18n.t('installStore.updatedWithMessage', {
                                  defaultValue: 'Server "{{name}}" updated: {{message}}',
                                  name: existing.name,
                                  message: progressData.message,
                              })
                            : i18n.t('installStore.updatedSuccess', {
                                  defaultValue: 'Server "{{name}}" updated successfully!',
                                  name: existing.name,
                              });
                    toast.success(msg, { id: toastId, duration: 5000 });
                    useServerStore.getState().fetchAllServerVersions(true);
                    useServerStore.getState().refreshServers();
                } else if (progressData.isError && !existing.isError && progressData.stage !== 'cancelled') {
                    toast.error(
                        i18n.t('installStore.installFailed', {
                            defaultValue: 'Server "{{name}}" installation failed: {{error}}',
                            name: existing.name,
                            error: progressData.message || i18n.t('installStore.unknownError', 'Unknown error'),
                        }),
                        { id: toastId, duration: 8000 },
                    );
                } else if (!progressData.isError && existing.isError) {
                    toast.dismiss(toastId);
                }

                task = {
                    ...existing,
                    lastSequence: seq,
                    progress: clampedProgress,
                    stage: progressData.stage,
                    message: progressData.message,
                    isComplete: progressData.isComplete,
                    isError: progressData.isError,
                    finishedAt: isTerminal ? existing.finishedAt ?? now : undefined,
                };
            }

            const nextInstalls = { ...state.activeInstalls, [jobId]: task };
            const nextLatest = { ...state.latestJobByPath };
            const prevLatestTask = latestForPath ? state.activeInstalls[latestForPath] : undefined;
            if (!prevLatestTask || prevLatestTask.isComplete || prevLatestTask.isError || task.startedAt >= prevLatestTask.startedAt) {
                nextLatest[normalized] = jobId;
            }
            const pruned = pruneFinishedHistory(nextInstalls, state.retiredJobIds);
            return {
                activeInstalls: pruned.activeInstalls,
                retiredJobIds: pruned.retiredJobIds,
                latestJobByPath: nextLatest,
            };
        }),

    addLog: (installPath, logData) =>
        set((state) => {
            const normalized = normalizePath(installPath);
            const hasExplicitJobId = typeof logData.jobId === 'string' && logData.jobId.length > 0;
            const jobId = hasExplicitJobId
                ? logData.jobId!
                : state.latestJobByPath[normalized] || normalized;

            if (hasExplicitJobId && state.retiredJobIds[jobId]) {
                return state;
            }
            const latestForPath = state.latestJobByPath[normalized];
            if (hasExplicitJobId && latestForPath && latestForPath !== jobId && !state.activeInstalls[jobId]) {
                return state;
            }

            const existing = state.activeInstalls[jobId];
            if (
                existing &&
                typeof logData.sequence === 'number' &&
                logData.sequence <= existing.lastSequence
            ) {
                return state;
            }

            const seq = typeof logData.sequence === 'number'
                ? logData.sequence
                : (existing?.lastSequence ?? 0);

            const task: InstallTask = existing
                ? {
                      ...existing,
                      lastSequence: seq,
                      logs: [...existing.logs.slice(-500), logData],
                  }
                : {
                      jobId,
                      lastSequence: seq,
                      installPath,
                      ...lookupServerMeta(installPath),
                      progress: null,
                      stage: 'updating',
                      message: i18n.t('installStore.updating', 'Updating...'),
                      isComplete: false,
                      isError: false,
                      logs: [logData],
                      startedAt: Date.now(),
                  };

            return {
                activeInstalls: { ...state.activeInstalls, [jobId]: task },
                latestJobByPath: latestForPath ? state.latestJobByPath : { ...state.latestJobByPath, [normalized]: jobId },
            };
        }),

    removeInstall: (keyOrPath) =>
        set((state) => {
            const target = resolveInstallTask(state.activeInstalls, keyOrPath);
            if (!target) return state;
            const activeInstalls = { ...state.activeInstalls };
            delete activeInstalls[target.jobId];
            const retiredJobIds = { ...state.retiredJobIds, [target.jobId]: Date.now() };
            const normalized = normalizePath(target.installPath);
            const latestJobByPath = { ...state.latestJobByPath };
            if (latestJobByPath[normalized] === target.jobId) {
                delete latestJobByPath[normalized];
            }
            const viewingSame =
                state.currentlyViewingPath === target.jobId ||
                (state.currentlyViewingPath && normalizePath(state.currentlyViewingPath) === normalized);
            return {
                activeInstalls,
                retiredJobIds,
                latestJobByPath,
                currentlyViewingPath: viewingSame ? null : state.currentlyViewingPath,
            };
        }),

    clearCompleted: () =>
        set((state) => {
            const activeInstalls = { ...state.activeInstalls };
            const retiredJobIds = { ...state.retiredJobIds };
            const latestJobByPath = { ...state.latestJobByPath };
            const now = Date.now();
            Object.entries(activeInstalls).forEach(([key, task]) => {
                if (task.isComplete || task.isError) {
                    delete activeInstalls[key];
                    retiredJobIds[key] = now;
                    const norm = normalizePath(task.installPath);
                    if (latestJobByPath[norm] === key) {
                        delete latestJobByPath[norm];
                    }
                }
            });
            return { activeInstalls, retiredJobIds, latestJobByPath };
        }),

    setViewingPath: (keyOrPath) =>
        set((state) => {
            if (!keyOrPath) return { currentlyViewingPath: null };
            const matched = resolveInstallTask(state.activeInstalls, keyOrPath);
            return { currentlyViewingPath: matched ? matched.jobId : keyOrPath };
        }),
}));

let listenersInitialized = false;

export const initializeInstallListeners = () => {
    if (listenersInitialized) return;
    listenersInitialized = true;

    listen<InstallProgressData>('install-progress', (event) => {
        const { installPath } = event.payload;
        if (installPath) {
            useInstallStore.getState().updateProgress(installPath, event.payload);
        }
    }).catch((err) => {
        console.error(err);
    });

    listen<ConsoleOutputData>('install-console', (event) => {
        const { installPath } = event.payload;
        if (installPath) {
            useInstallStore.getState().addLog(installPath, event.payload);
        }
    }).catch((err) => {
        console.error(err);
    });
};
