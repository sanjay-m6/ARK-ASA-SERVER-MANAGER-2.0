import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
    X,
    Search,
    Download,
    Check,
    Loader2,
    Compass,
    MapPin,
    Copy,
    CheckCircle2
} from 'lucide-react';
import { cn } from '../../utils/helpers';
import { installMod, searchMods } from '../../utils/tauri';
import { ModInfo } from '../../types';
import {
    MODDED_MAP_PRESETS,
    detectMapArgumentFromMod,
    isModLikelyMap
} from '../../data/moddedMapRegistry';
import toast from 'react-hot-toast';

// Fallback images
import mapScorchedEarth from '../../assets/maps/scorched_earth.jpg';
import mapSvartalfheim from '../../assets/maps/svartalfheim.png';
import mapAmissa from '../../assets/maps/amissa.png';
import mapInsaluna from '../../assets/maps/insaluna.png';
import mapForglar from '../../assets/maps/forglar.png';
import mapAstraeos from '../../assets/maps/astraeos.jpg';
import mapTemptressLagoon from '../../assets/maps/temptress_lagoon.png';
import mapReverence from '../../assets/maps/reverence.png';
import mapTheIsland from '../../assets/maps/the_island.jpg';
import mapTheVolcano from '../../assets/maps/the_volcano.png';
import mapNyrandil from '../../assets/maps/nyrandil.png';
import mapBjarnheim from '../../assets/maps/bjarnheim.png';

const PRESET_IMAGE_MAP: Record<string, string> = {
    'ScorchedEarthRM_WP': mapScorchedEarth,
    'Bjarnheim_WP': mapBjarnheim,
    'Svartalfheim_WP': mapSvartalfheim,
    'Amissa_WP': mapAmissa,
    'Insaluna_WP': mapInsaluna,
    'Forglar_WP': mapForglar,
    'TemptressLagoon_WP': mapTemptressLagoon,
    'Reverence_WP': mapReverence,
    'TheVolcano_WP': mapTheVolcano,
    'Nyrandil_WP': mapNyrandil,
    'Althemia_WP': mapAstraeos,
    'Tharat_WP': mapReverence
};

interface ModMapHubModalProps {
    isOpen: boolean;
    onClose: () => void;
    serverId: number;
    currentMapArg: string;
    installedMods: ModInfo[];
    onMapInstalledAndSelected: (mapArg: string, modId?: string) => void;
    onRefreshInstalledMods?: () => Promise<void> | void;
}

export const ModMapHubModal: React.FC<ModMapHubModalProps> = ({
    isOpen,
    onClose,
    serverId,
    currentMapArg,
    installedMods,
    onMapInstalledAndSelected,
    onRefreshInstalledMods
}) => {
    const { t } = useTranslation();
    const [searchQuery, setSearchQuery] = useState('');
    const [activeTab, setActiveTab] = useState<'all' | 'installed' | 'presets' | 'curseforge'>('all');
    const [installingModId, setInstallingModId] = useState<string | null>(null);
    const [copiedId, setCopiedId] = useState<string | null>(null);

    // Direct ID quick install
    const [directIdInput, setDirectIdInput] = useState('');
    const [isDirectInstalling, setIsDirectInstalling] = useState(false);

    // CurseForge dynamic search state
    const [cfResults, setCfResults] = useState<ModInfo[]>([]);
    const [isSearchingCf, setIsSearchingCf] = useState(false);

    // Keyboard listener for ESC
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        if (isOpen) {
            window.addEventListener('keydown', handleKeyDown);
            document.body.style.overflow = 'hidden';
        }
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            document.body.style.overflow = 'unset';
        };
    }, [isOpen, onClose]);

    // Live search on CurseForge when tab is 'curseforge' or user searches something custom
    useEffect(() => {
        if (!isOpen) return;
        if (activeTab !== 'curseforge' && !searchQuery.trim()) return;

        const timer = setTimeout(async () => {
            const query = searchQuery.trim() || 'map';
            setIsSearchingCf(true);
            try {
                const results = await searchMods(query, 'ASA', undefined, undefined, undefined, 0);
                // Filter mods that are likely maps or user searched explicitly
                const filtered = results.filter(m => isModLikelyMap(m) || query !== 'map');
                setCfResults(filtered);
            } catch (err) {
                console.error('Failed to search CurseForge maps:', err);
            } finally {
                setIsSearchingCf(false);
            }
        }, 350);

        return () => clearTimeout(timer);
    }, [searchQuery, activeTab, isOpen]);

    // Presets for ASA
    const asaPresets = useMemo(() => {
        return MODDED_MAP_PRESETS.filter(p => p.serverType === 'ASA');
    }, []);

    // Helper to check if a preset or mod is installed
    const isModInstalled = useCallback((modId?: string, mapArg?: string): boolean => {
        if (!modId && !mapArg) return false;
        return installedMods.some(m => {
            if (modId && m.id === String(modId)) return true;
            if (mapArg && detectMapArgumentFromMod(m).toLowerCase() === mapArg.toLowerCase()) return true;
            return false;
        });
    }, [installedMods]);

    // Check if map is active
    const isMapActive = useCallback((mapArg: string): boolean => {
        return currentMapArg.toLowerCase() === mapArg.toLowerCase();
    }, [currentMapArg]);

    // Filtered lists
    const filteredPresets = useMemo(() => {
        let list = asaPresets;
        if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase();
            list = list.filter(p =>
                p.name.toLowerCase().includes(q) ||
                p.mapArgument.toLowerCase().includes(q) ||
                p.author.toLowerCase().includes(q) ||
                (p.mapModId && p.mapModId.includes(q)) ||
                p.description.toLowerCase().includes(q)
            );
        }
        if (activeTab === 'installed') {
            list = list.filter(p => isModInstalled(p.mapModId, p.mapArgument));
        }
        return list;
    }, [asaPresets, searchQuery, activeTab, isModInstalled]);

    // Handler to copy Mod ID
    const handleCopyId = (id: string, e: React.MouseEvent) => {
        e.stopPropagation();
        navigator.clipboard.writeText(id);
        setCopiedId(id);
        toast.success(t('modManager.copiedModId', { id, defaultValue: `Copied Mod ID: ${id}` }));
        setTimeout(() => setCopiedId(null), 2000);
    };

    // 1-Click Install & Activate handler
    const handleInstallAndActivate = async (
        modInfo: { id: string; name: string; mapArgument?: string; author?: string; description?: string; thumbnailUrl?: string }
    ) => {
        if (!serverId) {
            toast.error(t('modManager.selectServerFirst', 'Please select a server first'));
            return;
        }

        const mapArg = modInfo.mapArgument || detectMapArgumentFromMod(modInfo);
        setInstallingModId(modInfo.id);
        const toastId = toast.loading(t('modMapHub.installing', { name: modInfo.name, defaultValue: `Installing & configuring ${modInfo.name}...` }));

        try {
            // 1. Install mod into server database
            await installMod(serverId, {
                id: modInfo.id,
                name: modInfo.name,
                author: modInfo.author,
                description: modInfo.description,
                thumbnailUrl: modInfo.thumbnailUrl,
                enabled: true
            });

            // 2. Refresh installed mods in parent
            if (onRefreshInstalledMods) {
                await onRefreshInstalledMods();
            }

            // 3. Notify parent to select this map argument & apply launch configs
            onMapInstalledAndSelected(mapArg, modInfo.id);

            toast.success(t('modMapHub.installedActivated', { name: modInfo.name, defaultValue: `Successfully installed and activated ${modInfo.name}!` }), { id: toastId });
            onClose();
        } catch (err: any) {
            console.error('Failed to install mod map:', err);
            toast.error(t('modMapHub.installFailed', { error: String(err.message || err), defaultValue: `Installation failed: ${err.message || err}` }), { id: toastId });
        } finally {
            setInstallingModId(null);
        }
    };

    // Handler to activate an already installed map
    const handleActivateInstalled = (mapArg: string, modId?: string) => {
        onMapInstalledAndSelected(mapArg, modId);
        toast.success(t('modMapHub.activeMapChanged', { map: mapArg, defaultValue: `Active map changed to: ${mapArg}` }));
        onClose();
    };

    // Direct Mod ID / URL quick install
    const handleDirectInstall = async (e: React.FormEvent) => {
        e.preventDefault();
        const input = directIdInput.trim();
        if (!input) return;

        // Extract ID
        const match = input.match(/\d{5,}/);
        const modId = match ? match[0] : input;

        setIsDirectInstalling(true);
        const toastId = toast.loading(t('modMapHub.resolving', { id: modId, defaultValue: `Resolving CurseForge Mod ID ${modId}...` }));
        try {
            // Check if matches known preset
            const knownPreset = MODDED_MAP_PRESETS.find(p => p.mapModId === modId);
            const mapName = knownPreset ? knownPreset.name : `CurseForge Mod ${modId}`;
            const mapArg = knownPreset ? knownPreset.mapArgument : `${mapName.replace(/[^A-Za-z0-9]/g, '')}_WP`;

            await installMod(serverId, {
                id: modId,
                name: mapName,
                enabled: true
            });

            if (onRefreshInstalledMods) {
                await onRefreshInstalledMods();
            }

            onMapInstalledAndSelected(mapArg, modId);
            toast.success(t('modMapHub.mapInstalledActivated', { id: modId, defaultValue: `Successfully installed & activated map (ID: ${modId})!` }), { id: toastId });
            setDirectIdInput('');
            onClose();
        } catch (err: any) {
            console.error('Direct install failed:', err);
            toast.error(t('modMapHub.installFailed', { error: String(err.message || err), defaultValue: `Installation failed: ${err.message || err}` }), { id: toastId });
        } finally {
            setIsDirectInstalling(false);
        }
    };

    if (!isOpen) return null;

    return createPortal(
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 sm:p-6 md:p-8 bg-black/65" role="dialog" aria-modal="true">
            <div
                className="relative w-full max-w-5xl max-h-[90vh] flex flex-col bg-[var(--surface)] border border-[var(--border-hover)] rounded-2xl shadow-xl overflow-hidden text-[var(--text-primary)]"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Modal Header */}
                <div className="flex items-center justify-between p-5 sm:px-6 border-b border-[var(--border)] bg-[var(--bg-deep)] flex-shrink-0">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-lg bg-sky-500/12 border border-sky-500/25 flex items-center justify-center text-sky-600 dark:text-sky-400 shrink-0">
                            <Compass className="w-5 h-5" strokeWidth={1.5} />
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <h2 className="text-base font-semibold text-[var(--text-primary)] tracking-tight">{t('modMapHub.title', 'ASA Modded Maps Hub')}</h2>
                                <span className="text-xs px-2 py-0.5 rounded-[6px] font-medium bg-emerald-500/12 text-emerald-600 dark:text-[#4cc38a] border border-emerald-500/25">
                                    {t('modMapHub.oneClickInstall', '1-Click Install')}
                                </span>
                            </div>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                {t('modMapHub.subtitle', 'Discover, install, and switch to community modded maps instantly with automatic launch configuration.')}
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="h-9 w-9 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                    >
                        <X className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                </div>

                {/* Sub-bar: Search, Filter Tabs & Direct Paste */}
                <div className="p-4 sm:px-6 border-b border-[var(--border)] bg-[var(--surface)] space-y-3 flex-shrink-0">
                    <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
                        {/* Search Input */}
                        <div className="relative flex-1">
                            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.5} />
                            <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder={t('modMapHub.searchPlaceholder', 'Search popular maps, authors, or map arguments...')}
                                className="w-full h-9 pl-9 pr-8 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--border-hover)] transition-colors"
                            />
                            {searchQuery && (
                                <button
                                    type="button"
                                    onClick={() => setSearchQuery('')}
                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                    <X className="w-4 h-4" strokeWidth={1.5} />
                                </button>
                            )}
                        </div>

                        {/* Direct Paste / Mod ID Quick-Install Form */}
                        <form onSubmit={handleDirectInstall} className="flex gap-2 items-center flex-shrink-0">
                            <input
                                type="text"
                                value={directIdInput}
                                onChange={(e) => setDirectIdInput(e.target.value)}
                                placeholder={t('modMapHub.idPlaceholder', 'CurseForge Mod ID or URL')}
                                className="w-48 sm:w-56 px-3 h-9 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-amber-500/60 transition-colors font-mono tabular-nums"
                            />
                            <button
                                type="submit"
                                disabled={!directIdInput.trim() || isDirectInstalling}
                                className="px-3.5 h-9 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                            >
                                {isDirectInstalling ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                ) : (
                                    <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                                )}
                                <span>{t('modMapHub.installId', 'Install ID')}</span>
                            </button>
                        </form>
                    </div>

                    {/* Navigation Filter Tabs */}
                    <div className="flex items-center gap-1.5 overflow-x-auto custom-scrollbar pb-1 text-xs">
                        <button
                            type="button"
                            onClick={() => setActiveTab('all')}
                            className={cn(
                                "px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap tabular-nums",
                                activeTab === 'all'
                                    ? "bg-sky-500 text-slate-950 font-semibold"
                                    : "bg-[var(--bg-deep)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)]"
                            )}
                        >
                            {t('modMapHub.allMaps', 'All maps')} ({asaPresets.length})
                        </button>
                        <button
                            type="button"
                            onClick={() => setActiveTab('presets')}
                            className={cn(
                                "px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap",
                                activeTab === 'presets'
                                    ? "bg-sky-500 text-slate-950 font-semibold"
                                    : "bg-[var(--bg-deep)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)]"
                            )}
                        >
                            {t('modMapHub.popularPresets', 'Popular presets')}
                        </button>
                        <button
                            type="button"
                            onClick={() => setActiveTab('installed')}
                            className={cn(
                                "px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5",
                                activeTab === 'installed'
                                    ? "bg-sky-500 text-slate-950 font-semibold"
                                    : "bg-[var(--bg-deep)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)]"
                            )}
                        >
                            <span>{t('modMapHub.installedOnServer', 'Installed on server')}</span>
                            <span className={cn(
                                "px-1.5 py-0.5 rounded-full text-[11px] font-mono tabular-nums",
                                activeTab === 'installed' ? "bg-black/20 text-slate-950" : "bg-[var(--surface)] text-[var(--text-primary)]"
                            )}>
                                {installedMods.filter(isModLikelyMap).length}
                            </span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setActiveTab('curseforge')}
                            className={cn(
                                "px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5",
                                activeTab === 'curseforge'
                                    ? "bg-sky-500 text-slate-950 font-semibold"
                                    : "bg-[var(--bg-deep)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)]"
                            )}
                        >
                            <MapPin className="w-3.5 h-3.5" strokeWidth={1.5} />
                            <span>{t('modMapHub.cfLiveSearch', 'CurseForge live search')}</span>
                        </button>
                    </div>
                </div>

                {/* Modal Body: Cards Grid */}
                <div className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar space-y-4">
                    {/* Live CurseForge Mode */}
                    {activeTab === 'curseforge' ? (
                        <div>
                            {isSearchingCf ? (
                                <div className="flex flex-col items-center justify-center py-16 text-[var(--text-secondary)]">
                                    <Loader2 className="w-7 h-7 text-sky-400 animate-spin mb-3" strokeWidth={1.5} />
                                    <p className="text-sm font-medium">{t('modMapHub.searching', 'Searching CurseForge for ARK: Survival Ascended maps...')}</p>
                                </div>
                            ) : cfResults.length > 0 ? (
                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                                    {cfResults.map((mod) => {
                                        const mapArg = detectMapArgumentFromMod(mod);
                                        const installed = isModInstalled(mod.id, mapArg);
                                        const active = isMapActive(mapArg);
                                        const isInstalling = installingModId === mod.id;

                                        return (
                                            <div
                                                key={mod.id}
                                                className="group relative rounded-xl overflow-hidden bg-[var(--bg-deep)] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors flex flex-col justify-between"
                                            >
                                                <div>
                                                    {/* Thumbnail */}
                                                    <div className="relative aspect-[16/9] overflow-hidden bg-[#0f0f10]">
                                                        <img
                                                            src={mod.thumbnailUrl || mapTheIsland}
                                                            alt={mod.name}
                                                            className="w-full h-full object-cover"
                                                            onError={(e) => {
                                                                (e.currentTarget as HTMLElement).style.display = 'none';
                                                            }}
                                                        />
                                                        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-transparent" />
                                                        <div className="absolute top-2.5 right-2.5 flex gap-1.5 items-center">
                                                            <span className="text-[11px] px-2 py-0.5 rounded font-medium bg-[#141415]/90 text-sky-400 border border-sky-500/30">
                                                                CurseForge
                                                            </span>
                                                        </div>
                                                        <div className="absolute bottom-2.5 left-3 right-3">
                                                            <h4 className="font-semibold text-white text-sm leading-tight truncate">
                                                                {mod.name}
                                                            </h4>
                                                            <div className="text-[11px] text-slate-300 font-mono tabular-nums mt-0.5 flex items-center gap-2">
                                                                <span className="text-[#4cc38a] font-medium">{mapArg}</span>
                                                                <span>•</span>
                                                                <span>ID {mod.id}</span>
                                                            </div>
                                                        </div>
                                                    </div>

                                                    {/* Body */}
                                                    <div className="p-3.5 space-y-1.5 text-xs">
                                                        {mod.author && (
                                                            <div className="text-xs text-[var(--text-secondary)]">
                                                                {t('modManager.author', 'Author')}: <span className="text-[var(--text-primary)] font-medium">{mod.author}</span>
                                                            </div>
                                                        )}
                                                        <p className="text-xs text-[var(--text-muted)] line-clamp-2 leading-relaxed">
                                                            {mod.description || t('modMapHub.defaultDesc', 'Custom modded map available via CurseForge.')}
                                                        </p>
                                                    </div>
                                                </div>

                                                {/* Card Footer Actions */}
                                                <div className="p-3.5 pt-0">
                                                    {active ? (
                                                        <div className="w-full h-9 bg-[#30a46c]/15 border border-[#30a46c]/35 text-[#4cc38a] text-xs font-medium rounded-lg flex items-center justify-center gap-1.5 select-none">
                                                            <CheckCircle2 className="w-4 h-4" strokeWidth={1.5} />
                                                            <span>{t('modMapHub.activeServerMap', 'Active server map')}</span>
                                                        </div>
                                                    ) : installed ? (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleActivateInstalled(mapArg, mod.id)}
                                                            className="w-full h-9 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[#30a46c]/35 text-[#4cc38a] text-xs font-medium rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                                                        >
                                                            <Check className="w-4 h-4" strokeWidth={1.5} />
                                                            <span>{t('modMapHub.setActiveMap', 'Set as active map')}</span>
                                                        </button>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            disabled={isInstalling}
                                                            onClick={() => handleInstallAndActivate(mod)}
                                                            className="w-full h-9 bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                                                        >
                                                            {isInstalling ? (
                                                                <>
                                                                    <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} />
                                                                    <span>{t('modMapHub.installingShort', 'Installing...')}</span>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <Download className="w-4 h-4" strokeWidth={1.5} />
                                                                    <span>{t('modMapHub.installActivate', 'Install & activate')}</span>
                                                                </>
                                                            )}
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            ) : (
                                <div className="text-center py-16 text-[var(--text-muted)] space-y-2">
                                    <MapPin className="w-8 h-8 mx-auto opacity-50 text-sky-400" strokeWidth={1.5} />
                                    <p className="text-sm text-[var(--text-secondary)] font-medium">{t('modMapHub.noCfResults', { query: searchQuery, defaultValue: `No CurseForge maps found matching "${searchQuery}"` })}</p>
                                    <p className="text-xs text-[var(--text-muted)]">{t('modMapHub.noCfResultsHint', 'Try searching for map names like "Bjarnheim", "Amissa", "Forglar", or paste a Mod ID.')}</p>
                                </div>
                            )}
                        </div>
                    ) : (
                        /* Presets Mode (All / Presets / Installed) */
                        <div>
                            {filteredPresets.length > 0 ? (
                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                                    {filteredPresets.map((preset) => {
                                        const mapImage = PRESET_IMAGE_MAP[preset.mapArgument] || mapTheIsland;
                                        const installed = isModInstalled(preset.mapModId, preset.mapArgument);
                                        const active = isMapActive(preset.mapArgument);
                                        const isInstalling = installingModId === preset.mapModId;

                                        return (
                                            <div
                                                key={preset.id}
                                                className={cn(
                                                    "group relative rounded-xl overflow-hidden bg-[var(--bg-deep)] border transition-colors flex flex-col justify-between",
                                                    active
                                                        ? "border-[#30a46c]/60"
                                                        : installed
                                                            ? "border-[#30a46c]/30 hover:border-[#30a46c]/50"
                                                            : "border-[var(--border)] hover:border-[var(--border-hover)]"
                                                )}
                                            >
                                                <div>
                                                    {/* Thumbnail Banner */}
                                                    <div className="relative aspect-[16/9] overflow-hidden bg-[#0f0f10]">
                                                        <img
                                                            src={mapImage}
                                                            alt={preset.name}
                                                            className="w-full h-full object-cover"
                                                        />
                                                        <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/40 to-transparent" />

                                                        {/* Badges Top */}
                                                        <div className="absolute top-2.5 right-2.5 flex gap-1.5 items-center">
                                                            <span className="text-[11px] px-2 py-0.5 rounded font-medium bg-black/75 text-slate-200 border border-white/15">
                                                                {preset.size}
                                                            </span>
                                                            <span
                                                                className="text-[11px] px-2 py-0.5 rounded font-medium text-white bg-black/75 border"
                                                                style={{ borderColor: preset.color }}
                                                            >
                                                                {preset.dlcType}
                                                            </span>
                                                        </div>

                                                        {/* Title & Arg Bottom */}
                                                        <div className="absolute bottom-2.5 left-3 right-3">
                                                            <div className="flex items-center gap-1.5">
                                                                <MapPin className="w-3.5 h-3.5 text-sky-400 shrink-0" strokeWidth={1.5} />
                                                                <h4 className="font-semibold text-white text-sm leading-tight truncate">
                                                                    {preset.name}
                                                                </h4>
                                                            </div>
                                                            <div className="text-[11px] text-slate-300 font-mono tabular-nums mt-0.5 flex items-center gap-2">
                                                                <span className="text-[#4cc38a] font-medium">{preset.mapArgument}</span>
                                                                {preset.mapModId && (
                                                                    <>
                                                                        <span>•</span>
                                                                        <button
                                                                            type="button"
                                                                            onClick={(e) => handleCopyId(preset.mapModId!, e)}
                                                                            className="flex items-center gap-1 hover:text-white transition-colors cursor-pointer"
                                                                            title={t('modManager.copyModId', 'Copy Mod ID')}
                                                                        >
                                                                            <span>ID {preset.mapModId}</span>
                                                                            {copiedId === preset.mapModId ? (
                                                                                <Check className="w-3 h-3 text-[#4cc38a]" strokeWidth={1.5} />
                                                                            ) : (
                                                                                <Copy className="w-3 h-3 text-slate-400" strokeWidth={1.5} />
                                                                            )}
                                                                        </button>
                                                                    </>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </div>

                                                    {/* Card Body */}
                                                    <div className="p-3.5 space-y-2 text-xs">
                                                        <div className="flex items-center justify-between text-xs">
                                                            <span className="text-[var(--text-secondary)]">
                                                                {t('modManager.author', 'Author')}: <span className="text-[var(--text-primary)] font-medium">{preset.author}</span>
                                                            </span>
                                                            {installed ? (
                                                                <span className="text-[#4cc38a] font-medium flex items-center gap-1">
                                                                    <span className="w-1.5 h-1.5 rounded-full bg-[#4cc38a]" />
                                                                    {t('modManager.installedBadge', 'Installed')}
                                                                </span>
                                                            ) : (
                                                                <span className="text-[#e5933a] font-medium flex items-center gap-1">
                                                                    <span className="w-1.5 h-1.5 rounded-full bg-[#e5933a]" />
                                                                    {t('modMapHub.notInstalled', 'Not installed')}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <p className="text-xs text-[var(--text-muted)] line-clamp-2 leading-relaxed">
                                                            {preset.description}
                                                        </p>
                                                    </div>
                                                </div>

                                                {/* Footer Action Button */}
                                                <div className="p-3.5 pt-0">
                                                    {active ? (
                                                        <div className="w-full h-9 bg-[#30a46c]/15 border border-[#30a46c]/35 text-[#4cc38a] text-xs font-medium rounded-lg flex items-center justify-center gap-1.5 select-none">
                                                            <CheckCircle2 className="w-4 h-4" strokeWidth={1.5} />
                                                            <span>{t('modMapHub.activeServerMap', 'Active server map')}</span>
                                                        </div>
                                                    ) : installed ? (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleActivateInstalled(preset.mapArgument, preset.mapModId)}
                                                            className="w-full h-9 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[#30a46c]/35 text-[#4cc38a] text-xs font-medium rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                                                        >
                                                            <Check className="w-4 h-4" strokeWidth={1.5} />
                                                            <span>{t('modMapHub.setActiveMap', 'Set as active map')}</span>
                                                        </button>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            disabled={isInstalling || !preset.mapModId}
                                                            onClick={() => handleInstallAndActivate({
                                                                id: preset.mapModId!,
                                                                name: preset.name,
                                                                mapArgument: preset.mapArgument,
                                                                author: preset.author,
                                                                description: preset.description
                                                            })}
                                                            className="w-full h-9 bg-[#30a46c] hover:bg-[#38b87b] text-slate-950 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                                                        >
                                                            {isInstalling ? (
                                                                <>
                                                                    <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} />
                                                                    <span>{t('modMapHub.installingMod', 'Installing mod...')}</span>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <Download className="w-4 h-4" strokeWidth={1.5} />
                                                                    <span>{t('modMapHub.installActivate', 'Install & activate')}</span>
                                                                </>
                                                            )}
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            ) : (
                                <div className="text-center py-16 text-[var(--text-muted)] space-y-2">
                                    <MapPin className="w-8 h-8 mx-auto opacity-50 text-[#4cc38a]" strokeWidth={1.5} />
                                    <p className="text-sm text-[var(--text-secondary)] font-medium">{t('modMapHub.noMaps', 'No modded maps found')}</p>
                                    <p className="text-xs text-[var(--text-muted)]">{t('modMapHub.noMapsHint', 'Try adjusting your search query or switch to the CurseForge tab.')}</p>
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* Modal Footer Note */}
                <div className="p-3.5 px-6 border-t border-[var(--border)] bg-[var(--bg-deep)] flex items-center justify-between text-xs text-[var(--text-secondary)] flex-shrink-0">
                    <div className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-[#4cc38a]" />
                        <span>{t('modMapHub.footerA', 'Installing a modded map registers the mod and configures')} <code className="text-[#4cc38a] font-mono">-MapModID</code> {t('modMapHub.footerB', 'on server startup.')}</span>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-4 h-8 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] rounded-lg text-xs font-medium transition-colors cursor-pointer"
                    >
                        {t('common.close', 'Close')}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
};

export default ModMapHubModal;
