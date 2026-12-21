import { describe, expect, it } from 'vitest';
import { resolveMapInfo } from '../utils/mapRegistry';
import {
    CARD_HEIGHT,
    CARD_WIDTH,
    HUB_RADIUS,
    computeAutoLayout,
    computeFitViewport,
} from '../utils/clusterLayoutEngine';
import { computeConnectionGeometry } from '../utils/clusterConnections';
import {
    computeClusterHealthTone,
    formatMetricPercent,
    formatPlayerRatio,
    resolveNodeVisualStatus,
} from '../utils/clusterStatus';
import type { ClusterNodeData } from '../types/cluster';

describe('ClusterManager mapRegistry', () => {
    it('resolves official ASA and ASE map IDs to matching thumbnails and friendly names', () => {
        const asaIsland = resolveMapInfo('TheIsland_WP', 'ASA');
        expect(asaIsland.friendlyName).toBe('The Island');
        expect(asaIsland.imageUrl).toBeTruthy();
        expect(asaIsland.isUnknownMap).toBe(false);

        const aseScorched = resolveMapInfo('ScorchedEarth_P', 'ASE');
        expect(aseScorched.friendlyName).toBe('Scorched Earth');
        expect(aseScorched.imageUrl).toBeTruthy();
        expect(aseScorched.isUnknownMap).toBe(false);

        const asaCenter = resolveMapInfo('TheCenter_WP', 'ASA');
        expect(asaCenter.imageUrl).not.toBe(asaIsland.imageUrl);
    });

    it('returns null image (never a wrong map) for unknown custom maps unless custom thumbnail provided', () => {
        const unknown = resolveMapInfo('MyCustomArena_WP', 'ASA');
        expect(unknown.isUnknownMap).toBe(true);
        expect(unknown.imageUrl).toBeNull();
        expect(unknown.friendlyName).toBe('My Custom Arena');

        const withCustom = resolveMapInfo('MyCustomArena_WP', 'ASA', {
            mycustomarena_wp: 'data:image/png;base64,AAA',
        });
        expect(withCustom.isCustomThumbnail).toBe(true);
        expect(withCustom.imageUrl).toBe('data:image/png;base64,AAA');
    });
});

describe('ClusterManager layout engine & connections', () => {
    it.each([0, 1, 2, 3, 5, 6, 10, 15, 25])(
        'produces non-overlapping layout clear of hub for %i servers',
        (count) => {
            const ids = Array.from({ length: count }, (_, i) => i + 101);
            const { positions } = computeAutoLayout({
                serverIds: ids,
                canvasWidth: 1280,
                canvasHeight: 720,
            });

            // Every card clears the hub bounding box
            for (const sid of ids) {
                const p = positions[sid];
                expect(p).toBeDefined();
                const overlapHubX = CARD_WIDTH / 2 + HUB_RADIUS - Math.abs(p.x);
                const overlapHubY = CARD_HEIGHT / 2 + HUB_RADIUS - Math.abs(p.y);
                expect(overlapHubX > 0 && overlapHubY > 0).toBe(false);
            }

            // No card-to-card overlap
            for (let i = 0; i < ids.length; i++) {
                for (let j = i + 1; j < ids.length; j++) {
                    const a = positions[ids[i]];
                    const b = positions[ids[j]];
                    const overlapX = CARD_WIDTH - Math.abs(b.x - a.x);
                    const overlapY = CARD_HEIGHT - Math.abs(b.y - a.y);
                    expect(overlapX > 0 && overlapY > 0).toBe(false);
                }
            }

            if (count > 0) {
                const fit = computeFitViewport(positions, ids, 1280, 720);
                expect(fit.zoom).toBeGreaterThanOrEqual(0.25);
                expect(fit.zoom).toBeLessThanOrEqual(1.15);
            }
        }
    );

    it('attaches connection curve endpoints precisely to hub edge and card boundary', () => {
        const geom = computeConnectionGeometry({ x: 0, y: -280 });
        expect(Math.round(geom.startX)).toBe(0);
        expect(Math.round(geom.startY)).toBe(-(HUB_RADIUS + 2));
        expect(Math.round(geom.endX)).toBe(0);
        expect(Math.round(geom.endY)).toBe(-(280 - CARD_HEIGHT / 2));
        expect(geom.path.startsWith('M ')).toBe(true);
    });
});

describe('ClusterManager status & honest metrics', () => {
    it('formats unavailable metrics as N/A instead of misleading zeros', () => {
        expect(formatMetricPercent(null)).toBe('N/A');
        expect(formatMetricPercent(0)).toBe('0%');
        expect(formatPlayerRatio(null, 70)).toBe('N/A / 70');
        expect(formatPlayerRatio(0, 70)).toBe('0 / 70');
        expect(resolveNodeVisualStatus('running')).toBe('starting');
        expect(resolveNodeVisualStatus('online')).toBe('online');
        expect(resolveNodeVisualStatus('online', true)).toBe('warning');
        expect(resolveNodeVisualStatus('crashed')).toBe('crashed');
        expect(resolveNodeVisualStatus('stopped')).toBe('offline');
    });

    it('computes accurate cluster hub health tones', () => {
        const makeNode = (visualStatus: ClusterNodeData['visualStatus'], criticalCount = 0): ClusterNodeData => ({
            serverId: 1,
            name: 'Node',
            mapId: 'TheIsland_WP',
            friendlyMapName: 'The Island',
            thumbnailUrl: null,
            isCustomThumbnail: false,
            isUnknownMap: false,
            mapAccentColor: '#22c55e',
            statusRaw: visualStatus,
            visualStatus,
            serverType: 'ASA',
            gamePort: 7777,
            queryPort: 27015,
            rconPort: 27020,
            rconEnabled: true,
            ipAddress: null,
            installPath: 'D:\\srv',
            maxPlayers: 70,
            players: 0,
            cpuPercent: null,
            ramPercent: null,
            ramBytes: null,
            totalRamBytes: null,
            uptime: 'N/A',
            processId: null,
            lastStarted: null,
            lastBackup: null,
            mods: [],
            modIds: [],
            modCount: 0,
            warningCount: 0,
            criticalCount,
            version: null,
            outdated: false,
        });

        expect(computeClusterHealthTone([]).tone).toBe('unknown');
        expect(computeClusterHealthTone([makeNode('offline')]).tone).toBe('offline');
        expect(computeClusterHealthTone([makeNode('online')]).tone).toBe('healthy');
        expect(computeClusterHealthTone([makeNode('online'), makeNode('updating')]).tone).toBe('maintenance');
        expect(computeClusterHealthTone([makeNode('online'), makeNode('crashed')]).tone).toBe('critical');
    });
});
