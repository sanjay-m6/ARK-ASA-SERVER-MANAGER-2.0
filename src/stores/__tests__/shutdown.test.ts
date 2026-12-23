import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAseServerStore } from '../../ase/stores/aseServerStore';
import type { AseServer } from '../../ase/types/ase.types';
import type { Server } from '../../types';
import { useServerStore } from '../serverStore';
import { stopManagedServer, useTimedShutdownStore } from '../timedShutdownStore';

const { invoke, notify } = vi.hoisted(() => ({
    invoke: vi.fn(),
    notify: Object.assign(vi.fn(), { loading: vi.fn(), error: vi.fn(), success: vi.fn() }),
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('react-hot-toast', () => ({ toast: notify, default: notify }));

const asa = { id: 9, name: 'Island', status: 'online' } as Server;
const ase = { id: 9, name: 'Ragnarok', status: 'online' } as AseServer;

describe('Server Manager shutdown', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
        vi.stubGlobal('window', { setInterval, clearInterval });
        vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
        invoke.mockReset().mockResolvedValue(undefined);
        useServerStore.setState({ servers: [asa], activeServer: asa, operationStates: {} });
        useAseServerStore.setState({ servers: [ase], activeServer: ase, operationStates: {} });
        useTimedShutdownStore.setState({ activeShutdowns: {} });
    });

    afterEach(() => {
        vi.clearAllTimers();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it.each([
        ['ASA', 'stop_server', useServerStore, asa],
        ['ASE', 'stop_ase_server', useAseServerStore, ase],
    ] as const)('keeps %s busy until verified exit, even after slow polls and duplicate clicks', async (type, command, store, server) => {
        let confirmExit!: () => void;
        let finishPoll!: () => void;
        invoke.mockImplementation((cmd: string) => {
            if (cmd === command) return new Promise<void>(resolve => { confirmExit = resolve; });
            if (cmd.startsWith('get_')) return new Promise(resolve => { finishPoll = () => resolve([server]); });
            return Promise.resolve();
        });

        const stop = stopManagedServer(server.id, type);
        await vi.advanceTimersByTimeAsync(90000);
        const poll = store.getState().refreshServers();
        await vi.advanceTimersByTimeAsync(1);
        store.getState().updateServerStatus(server.id, 'stopped');
        store.getState().updateServerStatus(server.id, 'online');
        expect(store.getState().activeServer?.status).toBe('online');
        expect(store.getState().isServerBusy(server.id)).toBe(true);
        expect(await stopManagedServer(server.id, type)).toBe(false);
        expect(await stopManagedServer(server.id, type, 'confirmedForce')).toBe(false);
        expect(notify.success).not.toHaveBeenCalled();
        confirmExit();
        expect(await stop).toBe(true);
        finishPoll();
        await poll;
        expect(store.getState().activeServer?.status).toBe('stopped');
        expect(store.getState().servers[0].status).toBe('stopped');
        expect(store.getState().isServerBusy(server.id)).toBe(false);
        expect(invoke.mock.calls.filter(([cmd]) => !cmd.startsWith('get_'))).toEqual([[command, { serverId: 9 }]]);
    });

    it('leaves a rejected save retryable without invoking Force Stop or reporting success', async () => {
        invoke.mockRejectedValueOnce('SaveWorld failed').mockResolvedValueOnce([asa]);
        expect(await stopManagedServer(9, 'ASA')).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(notify.error).toHaveBeenCalledWith(expect.stringContaining('SaveWorld failed'), expect.anything());
        expect(notify.success).not.toHaveBeenCalled();
        expect(useServerStore.getState().isServerBusy(9)).toBe(false);
        expect(useServerStore.getState().activeServer?.status).toBe('online');
        expect(await stopManagedServer(9, 'ASA')).toBe(true);
        expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(['stop_server', 'get_all_servers', 'stop_server']);
    });

    it('keeps same-ID countdowns independent and hands saving to the backend exactly once', async () => {
        const { startShutdown } = useTimedShutdownStore.getState();
        startShutdown(9, 'Island', 'ASA', 2, '{time}');
        startShutdown(9, 'Ragnarok', 'ASE', 3, '{time}');
        expect(Object.keys(useTimedShutdownStore.getState().activeShutdowns)).toHaveLength(2);
        await stopManagedServer(9, 'ASA');
        await vi.advanceTimersByTimeAsync(5000);
        expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual([
            'rcon_broadcast', 'ase_rcon_broadcast', 'stop_server', 'ase_rcon_broadcast', 'stop_ase_server',
        ]);
        expect(useTimedShutdownStore.getState().activeShutdowns).toEqual({});
        expect(useAseServerStore.getState().activeServer?.status).toBe('stopped');
    });

    it('only uses the explicit force command for the selected engine after confirmation', async () => {
        await stopManagedServer(9, 'ASE', 'confirmedForce');
        expect(invoke.mock.calls).toEqual([['force_stop_ase_server', { serverId: 9 }]]);
        expect(useServerStore.getState().activeServer?.status).toBe('online');
    });

    it('stops servers stuck in unknown or stale restarting state and deduplicates concurrent callers', async () => {
        const stale = { ...asa, status: 'unknown' } as Server;
        useServerStore.setState({ servers: [stale], activeServer: stale, operationStates: {} });
        let finishStop!: () => void;
        invoke.mockImplementation((cmd: string) => {
            if (cmd === 'stop_server') return new Promise<void>(resolve => { finishStop = resolve; });
            return Promise.resolve();
        });
        const first = stopManagedServer(9, 'ASA');
        const second = stopManagedServer(9, 'ASA');
        expect(await second).toBe(false);
        expect(invoke.mock.calls).toEqual([['stop_server', { serverId: 9 }]]);
        finishStop();
        expect(await first).toBe(true);
        expect(useServerStore.getState().servers[0].status).toBe('stopped');
    });

    it('backupAndStop shuts down first, transitions through backing_up, and backs up cleanly', async () => {
        const callOrder: string[] = [];
        const statesDuringBackup: string[] = [];
        invoke.mockImplementation((cmd: string) => {
            callOrder.push(cmd);
            if (cmd === 'create_backup') {
                statesDuringBackup.push(useServerStore.getState().operationStates[9]?.state ?? 'missing');
                // A late 'online' event during backup must not overwrite server state.
                useServerStore.getState().updateServerStatus(9, 'online');
            }
            return Promise.resolve(undefined);
        });
        expect(await stopManagedServer(9, 'ASA', 'backupAndStop')).toBe(true);
        expect(callOrder).toEqual(['stop_server', 'create_backup']);
        expect(statesDuringBackup).toEqual(['backing_up']);
        expect(useServerStore.getState().servers[0].status).toBe('stopped');
        expect(useServerStore.getState().isServerBusy(9)).toBe(false);

        // If stop fails, backup must never run over a live/hung server.
        useServerStore.setState({ servers: [asa], activeServer: asa, operationStates: {} });
        invoke.mockReset();
        invoke.mockRejectedValueOnce('DoExit timed out').mockResolvedValueOnce([asa]);
        expect(await stopManagedServer(9, 'ASA', 'backupAndStop')).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(['stop_server', 'get_all_servers']);
        expect(useServerStore.getState().operationStates[9]?.error).toContain('DoExit timed out');

        // If backup fails after confirmed stop, server still becomes stopped and warning stays visible.
        useServerStore.setState({ servers: [asa], activeServer: asa, operationStates: {} });
        invoke.mockReset();
        invoke.mockResolvedValueOnce(undefined).mockRejectedValueOnce('disk full');
        expect(await stopManagedServer(9, 'ASA', 'backupAndStop')).toBe(true);
        expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(['stop_server', 'create_backup']);
        expect(useServerStore.getState().servers[0].status).toBe('stopped');
        expect(useServerStore.getState().isServerBusy(9)).toBe(false);
        expect(useServerStore.getState().operationStates[9]?.error).toContain('disk full');

        // ASE backupAndStop invokes stop_ase_server then create_ase_backup.
        invoke.mockReset().mockResolvedValue(undefined);
        expect(await stopManagedServer(9, 'ASE', 'backupAndStop')).toBe(true);
        expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(['stop_ase_server', 'create_ase_backup']);
    });
});
