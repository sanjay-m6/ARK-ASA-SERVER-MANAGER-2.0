import { describe, expect, it } from 'vitest';
import { LogBuffer, mergeLogHistory } from '../logBuffer';

const heapUsed = () =>
    (globalThis as { process?: { memoryUsage?: () => { heapUsed: number } } }).process?.memoryUsage?.().heapUsed ?? 0;

describe('log console buffer', () => {
    it.each([2500, 2000])('bounds a burst at %i rows and isolates profile changes', limit => {
        const pending = new LogBuffer(limit);
        const before = heapUsed();
        let peak = before;
        const start = performance.now();
        for (let i = 0; i < 50000; i++) {
            if (i === 25000) pending.clear();
            pending.push('line ' + i);
            if (i % 100 === 0) peak = Math.max(peak, heapUsed());
            if (i === 25001) expect(pending.size).toBe(2);
        }
        const batch = pending.drain();
        console.info('burst', { limit, ms: performance.now() - start, heapDelta: peak - before });
        expect(batch).toHaveLength(limit);
        expect(batch[0]).toBe('line ' + (50000 - limit));
        expect(batch[limit - 1]).toBe('line 49999');
        expect(pending.drain()).toEqual([]);
    });

    it('keeps repeated lines while removing a duplicate live suffix from history', () => {
        expect(mergeLogHistory(['a', 'b', 'b'], ['b', 'b', 'c'], 5)).toEqual(['a', 'b', 'b', 'c']);
        expect(mergeLogHistory(['a', 'b', 'b'], ['a', 'c'], 3)).toEqual(['b', 'a', 'c']);
    });
});
