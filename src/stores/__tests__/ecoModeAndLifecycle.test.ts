import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getEcoModeState, optimizeMemory, toggleEcoMode } from '../../utils/tauri';
import { useServerStore } from '../serverStore';
import { LogBuffer } from '../../utils/logBuffer';
import type { Server } from '../../types';

const { invoke, notify } = vi.hoisted(() => ({
    invoke: vi.fn(),
    notify: Object.assign(vi.fn(), { loading: vi.fn(), error: vi.fn(), success: vi.fn() }),
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('react-hot-toast', () => ({ toast: notify, default: notify }));

const sampleServer = { id: 12, name: 'Center', status: 'online' } as Server;

describe('v5.2.4 Eco Mode & lifecycle frontend regressions', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        invoke.mockReset().mockResolvedValue(undefined);
        useServerStore.setState({ servers: [sampleServer], activeServer: sampleServer, operationStates: {} });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('invokes Eco Mode and manager-only optimizeMemory IPC without arbitrary PID arguments', async () => {
        invoke.mockResolvedValueOnce(true);
        await expect(getEcoModeState()).resolves.toBe(true);
        expect(invoke).toHaveBeenCalledWith('get_eco_mode_state');

        await toggleEcoMode(true);
        expect(invoke).toHaveBeenCalledWith('toggle_eco_mode', { enable: true });

        await optimizeMemory();
        expect(invoke).toHaveBeenCalledWith('optimize_memory');
    });

    it('prevents duplicate concurrent lifecycle operations and clears busy state on failure', () => {
        const store = useServerStore.getState();
        expect(store.beginServerOperation(12, 'restarting', 'Restarting...')).toBe(true);
        expect(useServerStore.getState().beginServerOperation(12, 'restarting', 'Duplicate')).toBe(false);
        expect(useServerStore.getState().beginServerOperation(12, 'stopping', 'Stop')).toBe(false);

        // Unrelated server #99 remains unaffected
        expect(useServerStore.getState().beginServerOperation(99, 'stopping', 'Stopping #99')).toBe(true);

        useServerStore.getState().failServerOperation(12, 'RCON timeout');
        expect(useServerStore.getState().operationStates[12]?.error).toBe('RCON timeout');
        expect(useServerStore.getState().operationStates[12]?.state).toBe('failed');

        // Retrying after failure is allowed
        expect(useServerStore.getState().beginServerOperation(12, 'stopping', 'Retry')).toBe(true);
        useServerStore.getState().endServerOperation(12);
        useServerStore.getState().endServerOperation(99);
    });

    it('keeps live log buffer bounded under heavy log bursts', () => {
        const buffer = new LogBuffer(200);
        for (let i = 0; i < 5000; i++) {
            buffer.push(`burst-${i}`);
        }
        expect(buffer.size).toBe(200);
        const drained = buffer.drain();
        expect(drained.length).toBe(200);
        expect(drained[0]).toBe('burst-4800');
        expect(drained[drained.length - 1]).toBe('burst-4999');
    });
});
