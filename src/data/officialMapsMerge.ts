export type OfficialMapCategory = 'released' | 'dlc' | 'upcoming';

export interface OfficialMapRecord {
    mapId: string;
    aliases: string[];
    name: string;
    description: string;
    category: OfficialMapCategory;
    dlcType: string;
    steamAppId?: number | null;
    releaseDate?: string | null;
    imageUrl?: string | null;
    localImagePath?: string | null;
    color: string;
    icon: string;
    size: string;
    source: string;
    lastSyncedAt?: string | null;
}

export interface OfficialMapSyncResult {
    maps: OfficialMapRecord[];
    newlyDiscovered: string[];
    syncedFromNetwork: boolean;
    lastSyncedAt?: string | null;
}

export interface OfficialMapEntry {
    id: string;
    name: string;
    aliases: string[];
    description: string;
    shortDescription?: string;
    category: OfficialMapCategory;
    dlcType: string;
    color: string;
    icon: string;
    size: string;
    sizeTier: 'Large' | 'Medium' | 'Small';
    image: string;
    fallbackImage: string;
    remoteImageUrl?: string;
    steamAppId?: number;
    releaseDate?: string;
    isNewRelease?: boolean;
    source?: string;
    i18nKey?: string;
    i18nDescKey?: string;
    difficultyOffset?: number;
    xpMultiplier?: number;
    harvestMultiplier?: number;
    tamingMultiplier?: number;
    notes?: string[];
    environment?: 'normal' | 'desert' | 'underground' | 'ocean' | 'space' | 'varied' | 'nordic' | 'lunar' | 'oceanic';
}

function matchesMapRecord(entry: OfficialMapEntry, rec: OfficialMapRecord): boolean {
    const recIdLower = rec.mapId.toLowerCase();
    if (entry.id.toLowerCase() === recIdLower) return true;
    if (entry.aliases.some(a => a.toLowerCase() === recIdLower)) return true;
    return rec.aliases.some(
        a => a.toLowerCase() === entry.id.toLowerCase() || entry.aliases.some(ea => ea.toLowerCase() === a.toLowerCase())
    );
}

/**
 * Pure merge helper combining built-in official ASA map metadata with dynamically synced
 * Steam/local records so newly released maps automatically appear with real artwork.
 */
export function mergeOfficialMapsCatalog(
    builtin: OfficialMapEntry[],
    dynamicRecords: OfficialMapRecord[],
    resolveLocalPath: (path: string) => string = (p) => p,
    newlyDiscoveredIds: string[] = []
): OfficialMapEntry[] {
    const newlySet = new Set(newlyDiscoveredIds.map(id => id.toLowerCase()));
    const result: OfficialMapEntry[] = builtin.map(item => ({ ...item }));

    for (const rec of dynamicRecords) {
        const localResolved = rec.localImagePath ? resolveLocalPath(rec.localImagePath) : '';
        const remoteUrl = rec.imageUrl || '';
        const dynamicImg = localResolved || remoteUrl;

        const existingIdx = result.findIndex(item => matchesMapRecord(item, rec));
        if (existingIdx !== -1) {
            const existing = result[existingIdx];
            const wasUpcoming = existing.category === 'upcoming';
            const promoted = wasUpcoming && rec.category !== 'upcoming';

            const nextCategory: OfficialMapCategory =
                rec.category !== 'upcoming'
                    ? (existing.category === 'upcoming' ? rec.category : existing.category)
                    : existing.category;

            const nextImage =
                promoted || !existing.fallbackImage
                    ? (dynamicImg || existing.image)
                    : existing.fallbackImage;

            result[existingIdx] = {
                ...existing,
                category: nextCategory,
                dlcType: promoted ? rec.dlcType : existing.dlcType,
                remoteImageUrl: remoteUrl || existing.remoteImageUrl,
                steamAppId: rec.steamAppId ?? existing.steamAppId,
                releaseDate: rec.releaseDate || existing.releaseDate,
                image: nextImage,
                isNewRelease: promoted || newlySet.has(existing.id.toLowerCase()) || existing.isNewRelease,
            };
        } else {
            const cat: OfficialMapCategory =
                rec.category === 'dlc' ? 'dlc' : rec.category === 'upcoming' ? 'upcoming' : 'released';
            const sizeTier: 'Large' | 'Medium' | 'Small' =
                rec.size.toLowerCase().includes('medium') ? 'Medium'
                    : rec.size.toLowerCase().includes('small') ? 'Small'
                    : 'Large';

            result.push({
                id: rec.mapId,
                name: rec.name,
                aliases: rec.aliases || [],
                description: rec.description || 'Official ARK: Survival Ascended expansion map.',
                shortDescription: rec.description || 'Official expansion map',
                category: cat,
                dlcType: rec.dlcType || (cat === 'dlc' ? 'Paid DLC' : 'Official Release'),
                color: rec.color || '#38bdf8',
                icon: rec.icon || '🗺️',
                size: rec.size || 'Large (~10 GB)',
                sizeTier,
                image: dynamicImg,
                fallbackImage: remoteUrl || dynamicImg,
                remoteImageUrl: remoteUrl || undefined,
                steamAppId: rec.steamAppId ?? undefined,
                releaseDate: rec.releaseDate ?? undefined,
                isNewRelease: cat !== 'upcoming' || newlySet.has(rec.mapId.toLowerCase()),
                source: rec.source,
                difficultyOffset: 1.0,
                xpMultiplier: 1.0,
                harvestMultiplier: 1.0,
                tamingMultiplier: 1.0,
                notes: [
                    rec.releaseDate ? `Released: ${rec.releaseDate}` : 'Newly detected official ASA map',
                    'Automatically synced from Steam / server metadata',
                ],
                environment: 'varied',
            });
        }
    }

    return result;
}
