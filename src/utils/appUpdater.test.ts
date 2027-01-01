import { describe, expect, it } from 'vitest';
import { acceptUpdate, activeUpdate, emptyUpdate, updateProgress, type UpdateSnapshot } from '../components/UpdateChecker';

describe('shared updater state', () => {
    const available: UpdateSnapshot = { ...emptyUpdate, revision: 1, phase: 'available', version: '5.2.7' };
    it('rejects stale snapshot after a newer download event', () => {
        const downloading: UpdateSnapshot = { ...available, revision: 2, phase: 'downloading', downloaded: 25, total: 100 };
        expect(acceptUpdate(downloading, available)).toBe(downloading);
        expect(acceptUpdate(available, downloading)).toBe(downloading);
        expect(updateProgress(downloading)).toBe(25);
    });
    it('represents unknown size honestly and caps determinate progress', () => {
        expect(updateProgress({ ...available, phase: 'downloading', downloaded: 5, total: null })).toBeNull();
        expect(updateProgress({ ...available, phase: 'downloading', downloaded: 101, total: 100 })).toBe(100);
        expect(updateProgress({ ...available, phase: 'ready' })).toBe(100);
    });
    it('keeps verified, failed and available versions visible; hides skipped and idle', () => {
        expect(activeUpdate(available)).toBe(true);
        expect(activeUpdate({ ...available, phase: 'ready' })).toBe(true);
        expect(activeUpdate({ ...available, phase: 'failed' })).toBe(true);
        expect(activeUpdate({ ...available, phase: 'skipped' })).toBe(false);
        expect(activeUpdate(emptyUpdate)).toBe(false);
    });
});
