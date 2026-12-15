import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve(null)) }));
vi.mock('react-hot-toast', () => {
    const toast = { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() };
    return { toast, default: toast };
});

import { useInstallStore } from '../installStore';

describe('installStore minimized grid & dock state', () => {
    beforeEach(() => {
        useInstallStore.setState({
            activeInstalls: {},
            currentlyViewingPath: null,
            isInstallCenterOpen: false,
            draftSetup: null,
            isDraftOpen: false,
        });
    });

    it('toggles docked vs expanded installation center grid and cleans finished jobs', () => {
        const store = useInstallStore.getState();
        store.startInstall('E:\\Servers\\server1', 'server1', 'TheIsland_WP', 'ASA');
        store.startInstall('E:\\Servers\\server2', 'server2', 'Ragnarok', 'ASE');

        expect(Object.keys(useInstallStore.getState().activeInstalls)).toHaveLength(2);
        expect(useInstallStore.getState().isInstallCenterOpen).toBe(false);

        useInstallStore.getState().toggleInstallCenter();
        expect(useInstallStore.getState().isInstallCenterOpen).toBe(true);

        useInstallStore.getState().updateProgress('E:\\Servers\\server1', {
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
});
