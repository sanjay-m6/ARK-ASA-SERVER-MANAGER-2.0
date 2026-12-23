import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import {
    getServerStatusDisplayLabel,
    getStatusDotClass,
    getStatusTextClass,
    normalizeBadgeServerStatus,
    resolveEffectiveServerStatus,
    summarizeServerStatuses,
} from '../serverStatus';

const fakeT = ((_key: string, defaultValue?: string) => defaultValue ?? _key) as unknown as TFunction;

describe('serverStatus utilities', () => {
    it('does not treat a running (initializing) server as online', () => {
        const summary = summarizeServerStatuses([{ id: 1, status: 'running' }]);
        expect(summary.onlineCount).toBe(0);
        expect(summary.startingCount).toBe(1);
        expect(summary.activeCount).toBe(1);
        expect(summary.aggregateStatus).toBe('starting');
        expect(normalizeBadgeServerStatus('running')).toBe('starting');
        expect(getServerStatusDisplayLabel(fakeT, summary.aggregateStatus)).toBe('Starting');
        expect(getStatusDotClass(summary.aggregateStatus)).toBe('bg-sky-500');
        expect(getStatusTextClass(summary.aggregateStatus)).toContain('sky');
    });

    it('reports online only when at least one server has confirmed online status', () => {
        const summary = summarizeServerStatuses([
            { id: 1, status: 'online' },
            { id: 2, status: 'running' },
        ]);
        expect(summary.onlineCount).toBe(1);
        expect(summary.startingCount).toBe(1);
        expect(summary.activeCount).toBe(2);
        expect(summary.aggregateStatus).toBe('online');
        expect(getStatusDotClass(summary.aggregateStatus)).toBe('bg-emerald-500');
    });

    it('reflects stopping, restarting, updating, and repairing transitions from operationStates', () => {
        expect(resolveEffectiveServerStatus('online', 'stopping')).toBe('stopping');
        expect(resolveEffectiveServerStatus('online', 'restarting')).toBe('restarting');
        expect(resolveEffectiveServerStatus('stopped', 'updating')).toBe('updating');
        expect(resolveEffectiveServerStatus('stopped', 'starting')).toBe('starting');
        expect(resolveEffectiveServerStatus('online', 'starting')).toBe('online');
        expect(resolveEffectiveServerStatus('stopped', 'failed')).toBe('stopped');

        const stoppingSummary = summarizeServerStatuses(
            [{ id: 1, status: 'running' }],
            { 1: { state: 'stopping' } }
        );
        expect(stoppingSummary.aggregateStatus).toBe('stopping');
        expect(stoppingSummary.stoppingCount).toBe(1);
        expect(stoppingSummary.onlineCount).toBe(0);
        expect(getStatusDotClass(stoppingSummary.aggregateStatus)).toBe('bg-amber-500');
    });

    it('reports backing_up prominently over online and stopped with sky styling', () => {
        expect(resolveEffectiveServerStatus('online', 'backing_up')).toBe('backing_up');
        expect(resolveEffectiveServerStatus('stopped', 'backing_up')).toBe('backing_up');
        expect(normalizeBadgeServerStatus('backing_up')).toBe('backing_up');
        expect(getServerStatusDisplayLabel(fakeT, 'backing_up')).toBe('Backing up');
        expect(getStatusDotClass('backing_up')).toBe('bg-sky-500');
        expect(getStatusTextClass('backing_up')).toContain('sky');

        const summary = summarizeServerStatuses(
            [{ id: 1, status: 'stopped' }],
            { 1: { state: 'backing_up' } }
        );
        expect(summary.aggregateStatus).toBe('backing_up');
        expect(summary.backingUpCount).toBe(1);
        expect(summary.activeCount).toBe(1);
        expect(summary.onlineCount).toBe(0);
    });

    it('reports crashed, startup_timeout, and offline accurately', () => {
        expect(summarizeServerStatuses([{ id: 1, status: 'crashed' }]).aggregateStatus).toBe('crashed');
        expect(summarizeServerStatuses([{ id: 1, status: 'startup_timeout' }]).aggregateStatus).toBe('startup_timeout');
        expect(summarizeServerStatuses([{ id: 1, status: 'stopped' }]).aggregateStatus).toBe('offline');
        expect(summarizeServerStatuses([]).aggregateStatus).toBe('offline');
    });
});
