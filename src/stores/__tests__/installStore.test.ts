import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve(null)) }));
vi.mock('react-hot-toast', () => {
    const toast = { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() };
    return { toast, default: toast };
});

import { invoke } from '@tauri-apps/api/core';
import { cancelInstallation } from '../../utils/tauri';
import { useInstallStore, getLatestInstallForPath } from '../installStore';

describe('installStore jobId isolation, indeterminate progress, and history bounds', () => {
    beforeEach(() => {
        useInstallStore.setState({
            activeInstalls: {},
            latestJobByPath: {},
            retiredJobIds: {},
            currentlyViewingPath: null,
            isInstallCenterOpen: false,
            draftSetup: null,
            isDraftOpen: false,
        });
    });

    it('toggles docked vs expanded installation center grid and cleans finished jobs', () => {
        const store = useInstallStore.getState();
        const job1 = store.startInstall('E:\\Servers\\server1', 'server1', 'TheIsland_WP', 'ASA');
        store.startInstall('E:\\Servers\\server2', 'server2', 'Ragnarok', 'ASE');

        expect(Object.keys(useInstallStore.getState().activeInstalls)).toHaveLength(2);
        expect(useInstallStore.getState().isInstallCenterOpen).toBe(false);

        useInstallStore.getState().toggleInstallCenter();
        expect(useInstallStore.getState().isInstallCenterOpen).toBe(true);

        useInstallStore.getState().updateProgress('E:\\Servers\\server1', {
            jobId: job1,
            sequence: 1,
            installPath: 'E:\\Servers\\server1',
            stage: 'complete',
            progress: 100,
            message: 'Complete',
            isComplete: true,
            isError: false,
        });

        useInstallStore.getState().clearCompleted();
        const remaining = Object.values(useInstallStore.getState().activeInstalls);
        expect(remaining).toHaveLength(1);
        expect(remaining[0].name).toBe('server2');

        useInstallStore.getState().setInstallCenterOpen(false);
        expect(useInstallStore.getState().isInstallCenterOpen).toBe(false);
    });

    it('preserves indeterminate null, 0%, 2%, and 17% progress without an 18% floor', () => {
        const store = useInstallStore.getState();
        const job = store.startInstall('E:\\Servers\\s1', 's1', 'TheIsland_WP', 'ASA');
        expect(useInstallStore.getState().activeInstalls[job].progress).toBeNull();

        for (const [seq, pct] of [[1, 0], [2, 2], [3, 17], [4, null]] as const) {
            store.updateProgress('E:\\Servers\\s1', {
                jobId: job,
                sequence: seq,
                installPath: 'E:\\Servers\\s1',
                stage: pct === null ? 'connecting' : 'downloading',
                progress: pct,
                message: 'step',
                isComplete: false,
                isError: false,
            });
            expect(useInstallStore.getState().activeInstalls[job].progress).toBe(pct);
        }
    });

    it('ignores late events from a previous job on the same path and out-of-order sequences', () => {
        const store = useInstallStore.getState();
        const run1 = store.startInstall('E:\\Servers\\dup', 'dup', 'TheIsland_WP', 'ASA', 'aaaaaaaaaaaaaaaa1111111111111111');
        store.updateProgress('E:\\Servers\\dup', {
            jobId: run1,
            sequence: 5,
            installPath: 'E:\\Servers\\dup',
            stage: 'complete',
            progress: 100,
            message: 'done',
            isComplete: true,
            isError: false,
        });

        const run2 = store.startInstall('E:\\Servers\\dup', 'dup', 'TheIsland_WP', 'ASA', 'bbbbbbbbbbbbbbbb2222222222222222');
        store.updateProgress('E:\\Servers\\dup', {
            jobId: run2,
            sequence: 3,
            installPath: 'E:\\Servers\\dup',
            stage: 'downloading',
            progress: 42,
            message: 'downloading',
            isComplete: false,
            isError: false,
        });

        // Out-of-order event on run2 must be ignored
        store.updateProgress('E:\\Servers\\dup', {
            jobId: run2,
            sequence: 2,
            installPath: 'E:\\Servers\\dup',
            stage: 'preparing',
            progress: 10,
            message: 'stale',
            isComplete: false,
            isError: false,
        });

        // Late event from retired run1 must be ignored
        store.updateProgress('E:\\Servers\\dup', {
            jobId: run1,
            sequence: 99,
            installPath: 'E:\\Servers\\dup',
            stage: 'error',
            progress: 0,
            message: 'late failure',
            isComplete: false,
            isError: true,
        });

        const state = useInstallStore.getState();
        const latest = getLatestInstallForPath(state.activeInstalls, 'E:\\Servers\\dup');
        expect(latest?.jobId).toBe(run2);
        expect(latest?.progress).toBe(42);
        expect(latest?.isError).toBe(false);
    });

    it('bounds finished job history to 20 entries', () => {
        const store = useInstallStore.getState();
        for (let i = 0; i < 25; i++) {
            const jid = `${i.toString(16).padStart(32, '0')}`;
            store.startInstall(`E:\\Servers\\srv${i}`, `srv${i}`, 'TheIsland_WP', 'ASA', jid);
            store.updateProgress(`E:\\Servers\\srv${i}`, {
                jobId: jid,
                sequence: 1,
                installPath: `E:\\Servers\\srv${i}`,
                stage: 'complete',
                progress: 100,
                message: 'ok',
                isComplete: true,
                isError: false,
            });
        }
        expect(Object.keys(useInstallStore.getState().activeInstalls).length).toBeLessThanOrEqual(20);
    });

    it('invokes cancel_installation with jobId (not installPath) and suppresses failure toast on cancelled stage', async () => {
        await cancelInstallation('job-abc-12345678', true, false);
        expect(invoke).toHaveBeenCalledWith('cancel_installation', {
            jobId: 'job-abc-12345678',
            deleteFiles: true,
            clearCache: false,
        });

        const { toast } = await import('react-hot-toast');
        vi.mocked(toast.error).mockClear();
        const store = useInstallStore.getState();
        const job = store.startInstall('E:\\Servers\\cancelme', 'cancelme', 'ScorchedEarth_WP', 'ASA');
        store.updateProgress('E:\\Servers\\cancelme', {
            jobId: job,
            sequence: 1,
            installPath: 'E:\\Servers\\cancelme',
            stage: 'cancelled',
            progress: null,
            message: 'Installation cancelled.',
            isComplete: false,
            isError: true,
        });
        expect(toast.error).not.toHaveBeenCalled();
    });
});
