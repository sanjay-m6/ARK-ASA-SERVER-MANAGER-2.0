import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from '../../types';

const { invokeMock, toastErrorMock } = vi.hoisted(() => ({
    invokeMock: vi.fn(),
    toastErrorMock: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({
    invoke: invokeMock,
}));

vi.mock('react-hot-toast', () => ({
    default: Object.assign(vi.fn(), { error: toastErrorMock, success: vi.fn() }),
    toast: Object.assign(vi.fn(), { error: toastErrorMock, success: vi.fn() }),
}));

import { useServerStore } from '../serverStore';

function makeServer(id: number, status: Server['status']): Server {
    return {
        id,
        name: `Server ${id}`,
        installPath: `C:/Ark/Server${id}`,
        status,
        serverType: 'ASA',
        createdAt: '2026-12-19T00:00:00Z',
        ports: { gamePort: 7777 + id, queryPort: 27015 + id, rconPort: 32330 + id },
        config: {
            maxPlayers: 70,
            sessionName: `Server ${id}`,
            mapName: 'TheIsland_WP',
            adminPassword: 'test',
        },
    };
}

describe('serverStore per-server operation isolation & stale response protection', () => {
    beforeEach(() => {
        invokeMock.mockReset();
        toastErrorMock.mockReset();
        const storage = new Map<string, string>();
        (globalThis as unknown as { localStorage?: Storage }).localStorage = {
            getItem: (k: string) => storage.get(k) ?? null,
            setItem: (k: string, v: string) => {
                storage.set(k, v);
            },
            removeItem: (k: string) => {
                storage.delete(k);
            },
            clear: () => storage.clear(),
            key: () => null,
            length: 0,
        };
        useServerStore.setState({
            servers: [makeServer(1, 'online'), makeServer(2, 'stopped')],
            activeServer: makeServer(1, 'online'),
            serverVersions: {},
            latestPublicVersion: null,
            operationStates: {},
        });
    });

    it('prevents duplicate ops on the same server while keeping other servers independent', () => {
        const store = useServerStore.getState();

        expect(store.beginServerOperation(1, 'stopping')).toBe(true);
        expect(store.beginServerOperation(1, 'stopping')).toBe(false);
        expect(store.beginServerOperation(1, 'starting')).toBe(false);
        expect(store.isServerBusy(1)).toBe(true);

        // Server 2 remains fully controllable while Server 1 is busy
        expect(store.isServerBusy(2)).toBe(false);
        expect(store.beginServerOperation(2, 'starting')).toBe(true);
        expect(store.isServerBusy(2)).toBe(true);

        store.endServerOperation(1);
        expect(store.isServerBusy(1)).toBe(false);
        expect(store.isServerBusy(2)).toBe(true);
    });

    it('allows immediate retry after failure and ignores stale online flickers during stop', () => {
        const store = useServerStore.getState();
        store.beginServerOperation(1, 'stopping');

        // Stale online event must not flip server 1 back while stopping
        store.updateServerStatus(1, 'online');
        store.failServerOperation(1, 'RCON connection failed');

        expect(store.isServerBusy(1)).toBe(false);
        expect(useServerStore.getState().operationStates[1]?.state).toBe('failed');
        expect(store.beginServerOperation(1, 'stopping')).toBe(true);
    });

    it('discards out-of-order refreshServers responses so older data cannot overwrite newer state', async () => {
        let resolveFirst!: (val: Server[]) => void;
        let resolveSecond!: (val: Server[]) => void;

        const firstPromise = new Promise<Server[]>((res) => {
            resolveFirst = res;
        });
        const secondPromise = new Promise<Server[]>((res) => {
            resolveSecond = res;
        });

        const queue: Array<Promise<Server[]>> = [firstPromise, secondPromise];
        invokeMock.mockImplementation((cmd: string) => {
            if (cmd === 'get_all_servers') {
                return queue.shift() ?? Promise.resolve([]);
            }
            return Promise.resolve();
        });

        const p1 = useServerStore.getState().refreshServers();
        const p2 = useServerStore.getState().refreshServers();

        // Newer response resolves first with Server 1 stopped
        resolveSecond([makeServer(1, 'stopped'), makeServer(2, 'online')]);
        await p2;
        expect(useServerStore.getState().servers[0].status).toBe('stopped');
        expect(useServerStore.getState().servers[1].status).toBe('online');

        // Older response resolves late with stale Server 1 online — must be ignored
        resolveFirst([makeServer(1, 'online'), makeServer(2, 'stopped')]);
        await p1;
        expect(useServerStore.getState().servers[0].status).toBe('stopped');
        expect(useServerStore.getState().servers[1].status).toBe('online');
    });
});
