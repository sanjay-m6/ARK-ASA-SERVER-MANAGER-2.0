import type { ServerType } from '../../../../types';

// ASA bundled map artwork (src/assets/maps)
import asaTheIsland from '../../../../assets/maps/the_island.jpg';
import asaScorchedEarth from '../../../../assets/maps/scorched_earth.jpg';
import asaTheCenter from '../../../../assets/maps/the_center.jpg';
import asaAberration from '../../../../assets/maps/aberration.jpg';
import asaExtinction from '../../../../assets/maps/extinction.jpg';
import asaRagnarok from '../../../../assets/maps/ragnarok.jpg';
import asaValguero from '../../../../assets/maps/valguero.jpg';
import asaLostColony from '../../../../assets/maps/lost_colony.jpg';
import asaGenesis from '../../../../assets/maps/genesis.jpg';
import asaGenesis2 from '../../../../assets/maps/genesis2.png';
import asaAstraeos from '../../../../assets/maps/astraeos.jpg';
import asaDragontopia from '../../../../assets/maps/dragontopia.jpg';
import asaArkClub from '../../../../assets/maps/ark_club.jpg';
import asaFjordur from '../../../../assets/maps/fjordur.png';
import asaCrystalIsles from '../../../../assets/maps/crystal_isles.png';
import asaLostIsland from '../../../../assets/maps/lost_island.png';
import asaAmissa from '../../../../assets/maps/amissa.png';
import asaBjarnheim from '../../../../assets/maps/bjarnheim.png';
import asaForglar from '../../../../assets/maps/forglar.png';
import asaInsaluna from '../../../../assets/maps/insaluna.png';
import asaNyrandil from '../../../../assets/maps/nyrandil.png';
import asaReverence from '../../../../assets/maps/reverence.png';
import asaSvartalfheim from '../../../../assets/maps/svartalfheim.png';
import asaTemptressLagoon from '../../../../assets/maps/temptress_lagoon.png';
import asaTheVolcano from '../../../../assets/maps/the_volcano.png';

// ASE bundled map artwork (src/assets/Ase_maps)
import aseIsland from '../../../../assets/Ase_maps/island.webp';
import aseScorchedEarth from '../../../../assets/Ase_maps/Scorched Earth.webp';
import aseTheCenter from '../../../../assets/Ase_maps/center.webp';
import aseAberration from '../../../../assets/Ase_maps/Aberration.webp';
import aseExtinction from '../../../../assets/Ase_maps/Extinction.webp';
import aseGenesis from '../../../../assets/Ase_maps/gen-1.webp';
import aseGenesis2 from '../../../../assets/Ase_maps/gen-2.webp';
import aseRagnarok from '../../../../assets/Ase_maps/rangrock.png';
import aseValguero from '../../../../assets/Ase_maps/Valguero.png';
import aseCrystalIsles from '../../../../assets/Ase_maps/cryslis.jpg';
import aseLostIsland from '../../../../assets/Ase_maps/Lostisland.jpg';
import aseFjordur from '../../../../assets/Ase_maps/fjordur.jpg';
import aseAquatic from '../../../../assets/Ase_maps/AQUAtic.png';

export interface MapRegistryEntry {
    key: string;
    friendlyName: string;
    aliases: string[];
    engine: 'ASA' | 'ASE' | 'BOTH';
    image: string;
    accentColor: string;
    isModded?: boolean;
}

export const MAP_REGISTRY: MapRegistryEntry[] = [
    // ASA Official & DLC Maps
    {
        key: 'theisland_wp',
        friendlyName: 'The Island',
        aliases: ['theisland_wp', 'theisland', 'the island', 'theislandreforged_wp'],
        engine: 'ASA',
        image: asaTheIsland,
        accentColor: '#22c55e',
    },
    {
        key: 'scorchedearth_wp',
        friendlyName: 'Scorched Earth',
        aliases: ['scorchedearth_wp', 'scorchedearth', 'scorched earth', 'scorchedearthrm_wp'],
        engine: 'ASA',
        image: asaScorchedEarth,
        accentColor: '#f59e0b',
    },
    {
        key: 'thecenter_wp',
        friendlyName: 'The Center',
        aliases: ['thecenter_wp', 'thecenter', 'the center'],
        engine: 'ASA',
        image: asaTheCenter,
        accentColor: '#3b82f6',
    },
    {
        key: 'aberration_wp',
        friendlyName: 'Aberration',
        aliases: ['aberration_wp', 'aberration'],
        engine: 'ASA',
        image: asaAberration,
        accentColor: '#a855f7',
    },
    {
        key: 'extinction_wp',
        friendlyName: 'Extinction',
        aliases: ['extinction_wp', 'extinction'],
        engine: 'ASA',
        image: asaExtinction,
        accentColor: '#64748b',
    },
    {
        key: 'ragnarok_wp',
        friendlyName: 'Ragnarok',
        aliases: ['ragnarok_wp', 'ragnarok'],
        engine: 'ASA',
        image: asaRagnarok,
        accentColor: '#ef4444',
    },
    {
        key: 'valguero_wp',
        friendlyName: 'Valguero',
        aliases: ['valguero_wp', 'valguero'],
        engine: 'ASA',
        image: asaValguero,
        accentColor: '#10b981',
    },
    {
        key: 'lostcolony_wp',
        friendlyName: 'Lost Colony',
        aliases: ['lostcolony_wp', 'lostcolony', 'lost colony'],
        engine: 'ASA',
        image: asaLostColony,
        accentColor: '#8b5cf6',
    },
    {
        key: 'genesis_wp',
        friendlyName: 'Genesis Part 1',
        aliases: ['genesis_wp', 'genesis', 'genesis1', 'gen1', 'genesis part 1'],
        engine: 'ASA',
        image: asaGenesis,
        accentColor: '#14b8a6',
    },
    {
        key: 'genesis2_wp',
        friendlyName: 'Genesis Part 2',
        aliases: ['genesis2_wp', 'genesis2', 'gen2', 'genesis part 2'],
        engine: 'ASA',
        image: asaGenesis2,
        accentColor: '#6366f1',
    },
    {
        key: 'astraeos_wp',
        friendlyName: 'Astraeos',
        aliases: ['astraeos_wp', 'astraeos', 'astraos'],
        engine: 'ASA',
        image: asaAstraeos,
        accentColor: '#ec4899',
    },
    {
        key: 'dragontopia_wp',
        friendlyName: 'Dragontopia',
        aliases: ['dragontopia_wp', 'dragontopia'],
        engine: 'ASA',
        image: asaDragontopia,
        accentColor: '#f59e0b',
    },
    {
        key: 'clubark_wp',
        friendlyName: 'Club ARK',
        aliases: ['clubark_wp', 'clubark', 'club ark', 'bobsmissions_wp', 'bobsmissions'],
        engine: 'ASA',
        image: asaArkClub,
        accentColor: '#e11d48',
    },
    {
        key: 'fjordur_wp',
        friendlyName: 'Fjordur',
        aliases: ['fjordur_wp', 'fjordur'],
        engine: 'ASA',
        image: asaFjordur,
        accentColor: '#0ea5e9',
    },
    {
        key: 'crystalisles_wp',
        friendlyName: 'Crystal Isles',
        aliases: ['crystalisles_wp', 'crystalisles', 'crystal isles'],
        engine: 'ASA',
        image: asaCrystalIsles,
        accentColor: '#c084fc',
    },
    {
        key: 'lostisland_wp',
        friendlyName: 'Lost Island',
        aliases: ['lostisland_wp', 'lostisland', 'lost island'],
        engine: 'ASA',
        image: asaLostIsland,
        accentColor: '#fb923c',
    },
    // ASA Modded Maps with real bundled artwork
    {
        key: 'amissa_wp',
        friendlyName: 'Amissa',
        aliases: ['amissa_wp', 'amissa'],
        engine: 'ASA',
        image: asaAmissa,
        accentColor: '#16a34a',
        isModded: true,
    },
    {
        key: 'bjarnheim_wp',
        friendlyName: 'Bjarnheim',
        aliases: ['bjarnheim_wp', 'bjarnheim'],
        engine: 'ASA',
        image: asaBjarnheim,
        accentColor: '#38bdf8',
        isModded: true,
    },
    {
        key: 'forglar_wp',
        friendlyName: 'Forglar',
        aliases: ['forglar_wp', 'forglar'],
        engine: 'ASA',
        image: asaForglar,
        accentColor: '#06b6d4',
        isModded: true,
    },
    {
        key: 'insaluna_wp',
        friendlyName: 'Insaluna',
        aliases: ['insaluna_wp', 'insaluna'],
        engine: 'ASA',
        image: asaInsaluna,
        accentColor: '#818cf8',
        isModded: true,
    },
    {
        key: 'nyrandil_wp',
        friendlyName: 'Nyrandil',
        aliases: ['nyrandil_wp', 'nyrandil'],
        engine: 'ASA',
        image: asaNyrandil,
        accentColor: '#10b981',
        isModded: true,
    },
    {
        key: 'reverence_wp',
        friendlyName: 'Reverence',
        aliases: ['reverence_wp', 'reverence'],
        engine: 'ASA',
        image: asaReverence,
        accentColor: '#d97706',
        isModded: true,
    },
    {
        key: 'svartalfheim_wp',
        friendlyName: 'Svartalfheim',
        aliases: ['svartalfheim_wp', 'svartalfheim'],
        engine: 'ASA',
        image: asaSvartalfheim,
        accentColor: '#0284c7',
        isModded: true,
    },
    {
        key: 'temptresslagoon_wp',
        friendlyName: 'Temptress Lagoon',
        aliases: ['temptresslagoon_wp', 'temptresslagoon', 'temptress lagoon'],
        engine: 'ASA',
        image: asaTemptressLagoon,
        accentColor: '#0ea5e9',
        isModded: true,
    },
    {
        key: 'thevolcano_wp',
        friendlyName: 'The Volcano',
        aliases: ['thevolcano_wp', 'thevolcano', 'the volcano'],
        engine: 'ASA',
        image: asaTheVolcano,
        accentColor: '#ef4444',
        isModded: true,
    },
    // ASE Official & DLC Maps
    {
        key: 'theisland',
        friendlyName: 'The Island',
        aliases: ['theisland', 'theisland_wp', 'the island'],
        engine: 'ASE',
        image: aseIsland,
        accentColor: '#22c55e',
    },
    {
        key: 'scorchedearth_p',
        friendlyName: 'Scorched Earth',
        aliases: ['scorchedearth_p', 'scorchedearth', 'scorched earth', 'scorchedearth_wp'],
        engine: 'ASE',
        image: aseScorchedEarth,
        accentColor: '#f59e0b',
    },
    {
        key: 'thecenter',
        friendlyName: 'The Center',
        aliases: ['thecenter', 'thecenter_p', 'the center', 'thecenter_wp'],
        engine: 'ASE',
        image: aseTheCenter,
        accentColor: '#3b82f6',
    },
    {
        key: 'aberration_p',
        friendlyName: 'Aberration',
        aliases: ['aberration_p', 'aberration', 'aberration_wp'],
        engine: 'ASE',
        image: aseAberration,
        accentColor: '#a855f7',
    },
    {
        key: 'extinction',
        friendlyName: 'Extinction',
        aliases: ['extinction', 'extinction_p', 'extinction_wp'],
        engine: 'ASE',
        image: aseExtinction,
        accentColor: '#64748b',
    },
    {
        key: 'genesis',
        friendlyName: 'Genesis Part 1',
        aliases: ['genesis', 'genesis_wp', 'gen1', 'genesis part 1'],
        engine: 'ASE',
        image: aseGenesis,
        accentColor: '#14b8a6',
    },
    {
        key: 'gen2',
        friendlyName: 'Genesis Part 2',
        aliases: ['gen2', 'genesis2', 'genesis2_wp', 'genesis part 2'],
        engine: 'ASE',
        image: aseGenesis2,
        accentColor: '#6366f1',
    },
    {
        key: 'ragnarok',
        friendlyName: 'Ragnarok',
        aliases: ['ragnarok', 'ragnarok_wp'],
        engine: 'ASE',
        image: aseRagnarok,
        accentColor: '#ef4444',
    },
    {
        key: 'valguero_p',
        friendlyName: 'Valguero',
        aliases: ['valguero_p', 'valguero', 'valguero_wp'],
        engine: 'ASE',
        image: aseValguero,
        accentColor: '#10b981',
    },
    {
        key: 'crystalisles',
        friendlyName: 'Crystal Isles',
        aliases: ['crystalisles', 'crystalisles_wp', 'crystal isles'],
        engine: 'ASE',
        image: aseCrystalIsles,
        accentColor: '#c084fc',
    },
    {
        key: 'lostisland',
        friendlyName: 'Lost Island',
        aliases: ['lostisland', 'lostisland_wp', 'lost island'],
        engine: 'ASE',
        image: aseLostIsland,
        accentColor: '#fb923c',
    },
    {
        key: 'fjordur',
        friendlyName: 'Fjordur',
        aliases: ['fjordur', 'fjordur_wp'],
        engine: 'ASE',
        image: aseFjordur,
        accentColor: '#0ea5e9',
    },
    {
        key: 'aquatic',
        friendlyName: 'Pre-Aquatica (Aquatic)',
        aliases: ['aquatic', 'pre-aquatica'],
        engine: 'ASE',
        image: aseAquatic,
        accentColor: '#06b6d4',
    },
];

export interface ResolvedMapInfo {
    mapKey: string;
    friendlyName: string;
    imageUrl: string | null;
    isCustomThumbnail: boolean;
    isUnknownMap: boolean;
    accentColor: string;
}

export function normalizeMapKey(rawMapName?: string | null): string {
    return (rawMapName || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '');
}

function prettifyMapId(raw: string): string {
    const cleaned = raw.trim().replace(/_(wp|p)$/i, '').replace(/[_-]+/g, ' ');
    if (!cleaned) return 'Unknown Map';
    return cleaned.replace(/([a-z])([A-Z])/g, '$1 $2').trim();
}

/**
 * Resolves a configured map identifier to its exact metadata & thumbnail.
 * Never returns an unrelated map image as a fallback for unknown/custom maps.
 */
export function resolveMapInfo(
    rawMapName: string | null | undefined,
    engine: ServerType,
    customThumbnails: Record<string, string> = {}
): ResolvedMapInfo {
    const raw = (rawMapName || '').trim();
    const norm = raw.toLowerCase();
    const stripped = norm.replace(/_(wp|p)$/i, '');
    const customKey = normalizeMapKey(raw);

    if (customKey && customThumbnails[customKey]) {
        const entry = findRegistryEntry(norm, stripped, engine);
        return {
            mapKey: customKey,
            friendlyName: entry?.friendlyName ?? prettifyMapId(raw),
            imageUrl: customThumbnails[customKey],
            isCustomThumbnail: true,
            isUnknownMap: !entry,
            accentColor: entry?.accentColor ?? '#06b6d4',
        };
    }

    const entry = findRegistryEntry(norm, stripped, engine);
    if (entry) {
        return {
            mapKey: customKey || entry.key,
            friendlyName: entry.friendlyName,
            imageUrl: entry.image,
            isCustomThumbnail: false,
            isUnknownMap: false,
            accentColor: entry.accentColor,
        };
    }

    return {
        mapKey: customKey || 'unknown',
        friendlyName: prettifyMapId(raw),
        imageUrl: null,
        isCustomThumbnail: false,
        isUnknownMap: true,
        accentColor: engine === 'ASE' ? '#f59e0b' : '#06b6d4',
    };
}

function findRegistryEntry(
    norm: string,
    stripped: string,
    engine: ServerType
): MapRegistryEntry | undefined {
    if (!norm) return undefined;
    const engineFirst = MAP_REGISTRY.filter((e) => e.engine === engine || e.engine === 'BOTH');
    const exactEngine = engineFirst.find(
        (e) => e.key === norm || e.aliases.includes(norm) || e.aliases.includes(stripped)
    );
    if (exactEngine) return exactEngine;
    return MAP_REGISTRY.find(
        (e) => e.key === norm || e.aliases.includes(norm) || e.aliases.includes(stripped)
    );
}
