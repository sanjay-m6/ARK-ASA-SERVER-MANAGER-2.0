import { describe, it, expect } from 'vitest';
import {
    mergeOfficialMapsCatalog,
    OfficialMapEntry,
    OfficialMapRecord,
} from '../officialMapsMerge';

const makeMockBuiltin = (): OfficialMapEntry[] => [
    {
        id: 'TheIsland_WP',
        name: 'The Island',
        aliases: ['TheIsland'],
        description: 'Base map',
        category: 'released',
        dlcType: 'Official Release',
        color: '#22c55e',
        icon: '🏝️',
        size: 'Large (~8 GB)',
        sizeTier: 'Large',
        image: '/assets/the_island.jpg',
        fallbackImage: '/assets/the_island.jpg',
    },
    {
        id: 'Dragontopia_WP',
        name: 'Dragontopia',
        aliases: ['Dragontopia'],
        description: 'Sky island DLC',
        category: 'dlc',
        dlcType: 'Paid DLC',
        color: '#f59e0b',
        icon: '🐉',
        size: 'Large (~10 GB)',
        sizeTier: 'Large',
        image: '/assets/dragontopia.jpg',
        fallbackImage: '/assets/dragontopia.jpg',
        steamAppId: 4558490,
        releaseDate: '3 Jul, 2026',
    },
    {
        id: 'Genesis2_WP',
        name: 'Genesis Part 2',
        aliases: ['Genesis2', 'Gen2'],
        description: 'Colony ship',
        category: 'upcoming',
        dlcType: 'Upcoming',
        color: '#6366f1',
        icon: '🛸',
        size: 'Large (~12 GB)',
        sizeTier: 'Large',
        image: '/assets/genesis2.png',
        fallbackImage: '/assets/genesis2.png',
    },
];

describe('officialMapsMerge catalog merging', () => {
    it('promotes an upcoming map to released with real Steam image when Steam marks coming_soon false', () => {
        const dynamic: OfficialMapRecord[] = [
            {
                mapId: 'Genesis2_WP',
                aliases: ['Genesis2'],
                name: 'Genesis Part 2',
                description: 'Genesis Part 2 released!',
                category: 'released',
                dlcType: 'Official Release',
                steamAppId: 5000001,
                releaseDate: '12 Dec, 2026',
                imageUrl: 'https://shared.akamai.steamstatic.com/gen2/ss_0.jpg',
                localImagePath: 'C:/AppData/official_maps_cache/5000001.jpg',
                color: '#6366f1',
                icon: '🛸',
                size: 'Large (~12 GB)',
                source: 'steam_dlc',
            },
        ];

        const merged = mergeOfficialMapsCatalog(
            makeMockBuiltin(),
            dynamic,
            (p) => `asset://${p}`,
            ['Genesis2_WP']
        );

        const gen2 = merged.find(m => m.id === 'Genesis2_WP')!;
        expect(gen2.category).toBe('released');
        expect(gen2.dlcType).toBe('Official Release');
        expect(gen2.image).toBe('asset://C:/AppData/official_maps_cache/5000001.jpg');
        expect(gen2.isNewRelease).toBe(true);
        expect(gen2.releaseDate).toBe('12 Dec, 2026');
    });

    it('adds newly released unknown Steam DLC maps directly into dlc/released with local cached image', () => {
        const dynamic: OfficialMapRecord[] = [
            {
                mapId: 'Elysium_WP',
                aliases: ['Elysium'],
                name: 'Elysium',
                description: 'Brand new floating citadel world',
                category: 'dlc',
                dlcType: 'Paid DLC',
                steamAppId: 9000003,
                releaseDate: '10 Oct, 2027',
                imageUrl: 'https://shared.akamai.steamstatic.com/elysium/ss_0.jpg',
                localImagePath: 'C:/AppData/official_maps_cache/9000003.jpg',
                color: '#38bdf8',
                icon: '🗺️',
                size: 'Large (~10 GB)',
                source: 'steam_dlc',
            },
        ];

        const merged = mergeOfficialMapsCatalog(
            makeMockBuiltin(),
            dynamic,
            (p) => `asset://${p}`
        );

        const elysium = merged.find(m => m.id === 'Elysium_WP');
        expect(elysium).toBeDefined();
        expect(elysium?.category).toBe('dlc');
        expect(elysium?.image).toBe('asset://C:/AppData/official_maps_cache/9000003.jpg');
        expect(elysium?.remoteImageUrl).toBe('https://shared.akamai.steamstatic.com/elysium/ss_0.jpg');
    });
});
