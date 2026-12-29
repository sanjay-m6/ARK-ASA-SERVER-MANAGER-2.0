import { useState, useEffect, useMemo, useRef } from 'react';
import { useTranslation, Trans } from 'react-i18next';
import { useServerStore } from '../../stores/serverStore';
import { updateServerSettings, optimizeMemory, setProcessPriority, toggleEcoMode, getEcoModeState, startServer, restartServer, getInstalledMods, installMod, toggleMod } from '../../utils/tauri';
import { useTauriEvent } from '../../hooks/useTauriEvent';
import type { ModInfo } from '../../types';
import {
  Cpu, Save, Loader2, AlertTriangle, Zap, Activity, Eraser, BarChart2, Leaf, Copy,
  Flame, Shield, Check, Terminal, Sliders, Filter, CheckCircle2, RotateCcw,
  Globe, Radio, Settings2, FileText, Play, Package, MapPin, Calendar
} from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { MODDED_MAP_PRESETS, buildLaunchArgs } from '../../data/moddedMapRegistry';
import LaunchArgsEditor from '../../components/ui/LaunchArgsEditor';
import PlatformSelector from '../../components/config/PlatformSelector';
import { cn } from '../../utils/helpers';
import { getEngineTheme } from '../../utils/gameTheme';

interface FlagDefinition {
  flag: string;
  label: string;
  desc: string;
  category: 'security' | 'gameplay' | 'performance' | 'network' | 'events';
}

const COMMON_FLAGS: FlagDefinition[] = [
  // Security & Anti-Cheat
  { flag: '-NoBattlEye', label: 'Disable BattlEye', desc: 'Disables BattlEye anti-cheat verification for client connections.', category: 'security' },
  { flag: '-insecure', label: 'Insecure Mode', desc: 'Disables VAC security checks on the server process.', category: 'security' },
  { flag: '-AdditionalDupeProtection', label: 'Dupe Protection', desc: 'Enforces strict item and dino duplicate validation on transfer.', category: 'security' },
  { flag: '-ValidateItemDinoSpawns', label: 'Validate Spawns', desc: 'Validates spawned item and creature data structures.', category: 'security' },
  { flag: '-DoCustomCosmeticValidation', label: 'Validate Custom Cosmetics', desc: 'Enforces strict server-side validation on custom player cosmetics and skins.', category: 'security' },

  // Gameplay & World Rules
  { flag: '-ForceAllowCaveFlyers', label: 'Force Allow Cave Flyers', desc: 'Allows players to mount and ride flying creatures inside cave volumes.', category: 'gameplay' },
  { flag: '-PreventUploadDinos', label: 'Prevent Dino Uploads', desc: 'Blocks players from uploading tamed dinosaurs to cluster transfer.', category: 'gameplay' },
  { flag: '-ForceRespawnDinos', label: 'Force Wipe Wild Dinos', desc: 'Executes wild dinosaur wipe on server boot up.', category: 'gameplay' },
  { flag: '-ServerAllowAnsel', label: 'Allow NVIDIA Ansel', desc: 'Enables 3D Ansel photography mode for connected clients.', category: 'gameplay' },
  { flag: '-usestore', label: 'Use Cosmetic Store', desc: 'Enables custom cosmetic and mod store backend subsystem.', category: 'gameplay' },
  { flag: '-converttostore', label: 'Convert to Store', desc: 'Converts legacy saved items and cosmetics to modern store structure.', category: 'gameplay' },

  // Engine & Performance
  { flag: '-StructureMemoryOptimizations', label: 'Structure Memory Opts', desc: 'Compresses structure mesh footprint in system RAM.', category: 'performance' },
  { flag: '-StructureStasisGrid', label: 'Structure Stasis Grid', desc: 'Puts distant structures into low-overhead stasis grids.', category: 'performance' },
  { flag: '-NoMemoryBias', label: 'No Memory Bias', desc: 'Bypasses engine memory allocation bias thresholds.', category: 'performance' },
  { flag: '-lowmemory', label: 'Low RAM Mode (4GB)', desc: 'Optimizes engine buffers for system memory constraints.', category: 'performance' },
  { flag: '-nomansky', label: 'Disable Dynamic Sky', desc: 'Disables clouds and sky mesh rendering to reduce GPU/CPU load.', category: 'performance' },
  { flag: '-d3d10', label: 'DirectX 10 Shader Fallback', desc: 'Forces legacy D3D10 renderer pipeline.', category: 'performance' },
  { flag: '-sm4', label: 'Shader Model 4', desc: 'Forces Shader Model 4 for lower hardware rendering.', category: 'performance' },
  { flag: '-DisablePhysX', label: 'Disable PhysX Check', desc: 'Disables strict PhysX movement validation checks.', category: 'performance' },

  // Network & Connectivity
  { flag: '-crossplay', label: 'Enable Crossplay', desc: 'Enables multi-platform player crossplay connectivity.', category: 'network' },
  { flag: '-UseServerPCOnly', label: 'PC-Only Mode', desc: 'Restricts server connection exclusively to PC players (Disables Crossplay).', category: 'network' },
  { flag: '-PublicIPForEpic', label: 'Public IP for EGS', desc: 'Broadcasting public IP for Epic Games Store master server.', category: 'network' },
  { flag: '-epiconly', label: 'Epic Players Only', desc: 'Restricts server connection exclusively to Epic Games clients.', category: 'network' },
  { flag: '-AllowSharedConnections', label: 'Shared Connections', desc: 'Allows multiple client connections from shared network adapters.', category: 'network' },
  { flag: '-exclusivejoin', label: 'Exclusive Join Only', desc: 'Only permits players listed in the exclusive join whitelist.', category: 'network' },
];

interface EventModDefinition {
  modId: string;
  label: string;
  desc: string;
  legacyFlag: string;
}

const ASA_EVENT_MODS: EventModDefinition[] = [
  { modId: '927090', label: 'Winter Wonderland', desc: 'Activates the official Winter Wonderland holiday event mod (CurseForge ID: 927090).', legacyFlag: '-activeevent=WinterWonderland' },
  { modId: '877745', label: 'Eggcellent Adventure', desc: 'Activates the official Eggcellent Adventure Easter event mod (CurseForge ID: 877745).', legacyFlag: '-activeevent=Easter' },
  { modId: '927084', label: 'Love Ascended', desc: 'Activates the official Love Ascended Valentine\'s Day event mod (CurseForge ID: 927084).', legacyFlag: '-activeevent=vday' },
  { modId: '927091', label: 'Summer Bash', desc: 'Activates the official Summer Bash event mod (CurseForge ID: 927091).', legacyFlag: '-activeevent=Summer' },
  { modId: '877752', label: 'Fear Ascended', desc: 'Activates the official Fear Ascended Halloween event mod (CurseForge ID: 877752).', legacyFlag: '-activeevent=FearEvolved' },
  { modId: '927083', label: 'Turkey Trial', desc: 'Activates the official Turkey Trial Thanksgiving event mod (CurseForge ID: 927083).', legacyFlag: '-activeevent=Thanksgiving' },
];

// i18n key slug for a launch flag (e.g. '-NoBattlEye' -> 'NoBattlEye')
const flagSlug = (flag: string) => flag.replace(/^-/, '').replace(/=/g, '_');

export default function AdvancedPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const flagLabel = (f: FlagDefinition) => t(`advanced.flagDefs.${flagSlug(f.flag)}.label`, f.label);
    const flagDesc = (f: FlagDefinition) => t(`advanced.flagDefs.${flagSlug(f.flag)}.desc`, f.desc);
    const categoryLabel = (cat: string) => t(`advanced.cat${cat.charAt(0).toUpperCase()}${cat.slice(1)}`, cat);
    const location = useLocation();
    const { servers, refreshServers, activeServer } = useServerStore();
    const [selectedServerId, setSelectedServerId] = useState<number | null>(() => activeServer?.id || null);
    const [customArgs, setCustomArgs] = useState('');
    const [originalArgs, setOriginalArgs] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [isOptimizing, setIsOptimizing] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedCategory, setSelectedCategory] = useState<string>('all');
    const [highPriority, setHighPriority] = useState(false);
    const [ecoModeActive, setEcoModeActive] = useState(false);
    const [installedMods, setInstalledMods] = useState<ModInfo[]>([]);
    const [togglingEventId, setTogglingEventId] = useState<string | null>(null);

    const loadedServerIdRef = useRef<number | null>(null);

    useEffect(() => {
        let cancelled = false;
        getEcoModeState()
            .then((enabled) => {
                if (!cancelled) setEcoModeActive(enabled);
            })
            .catch(() => {});
        return () => { cancelled = true; };
    }, []);

    useTauriEvent<{ enabled?: boolean }>('eco-mode-changed', (payload) => {
        if (typeof payload?.enabled === 'boolean') {
            setEcoModeActive(payload.enabled);
        }
    });

    // Load installed mods for the selected server so ASA event mod toggles stay in sync
    useEffect(() => {
        if (!selectedServerId) {
            setInstalledMods([]);
            return;
        }
        let cancelled = false;
        getInstalledMods(selectedServerId)
            .then(mods => {
                if (!cancelled) setInstalledMods(mods || []);
            })
            .catch(() => {
                if (!cancelled) setInstalledMods([]);
            });
        return () => { cancelled = true; };
    }, [selectedServerId]);

    // Initialize selectedServerId on mount or location state without overriding manual dropdown switches
    useEffect(() => {
        if (selectedServerId === null) {
            if (location.state?.serverId) setSelectedServerId(location.state.serverId);
            else if (activeServer) setSelectedServerId(activeServer.id);
            else if (servers.length > 0) setSelectedServerId(servers[0].id);
        }
    }, [activeServer, servers, selectedServerId, location.state]);

    // Load custom args when selected server ID changes or initial server list loads
    useEffect(() => {
        if (!selectedServerId) return;
        const server = servers.find(s => s.id === selectedServerId) || (activeServer?.id === selectedServerId ? activeServer : null);
        if (server) {
            const args = server.config?.customArgs || server.config?.custom_args || '';
            if (loadedServerIdRef.current !== selectedServerId) {
                setCustomArgs(args);
                setOriginalArgs(args);
                loadedServerIdRef.current = selectedServerId;
            } else if (args !== originalArgs) {
                if (customArgs === originalArgs) {
                    setCustomArgs(args);
                }
                setOriginalArgs(args);
            }
        }
    }, [selectedServerId, servers, activeServer, customArgs, originalArgs]);

    const isDirty = useMemo(() => customArgs !== originalArgs, [customArgs, originalArgs]);

    const activeFlagCount = useMemo(() => {
        if (!customArgs.trim()) return 0;
        return customArgs.trim().split(/\s+/).filter(Boolean).length;
    }, [customArgs]);

    const [isExecuting, setIsExecuting] = useState(false);

    const handleSave = async () => {
        if (!selectedServerId) return;
        setIsLoading(true);
        try {
            await updateServerSettings({
                serverId: selectedServerId,
                customArgs: customArgs
            });
            await refreshServers();
            setOriginalArgs(customArgs);
            loadedServerIdRef.current = selectedServerId;
            toast.success(t('advanced.savedSuccess', 'Boot Launch Parameters saved successfully'));
        } catch (err) {
            console.error('Failed to save boot launch parameters:', err);
            toast.error(t('advanced.saveFailed', { error: String(err), defaultValue: `Failed to save settings: ${err}` }));
        } finally {
            setIsLoading(false);
        }
    };

    const handleExecute = async () => {
        if (!selectedServerId) {
            toast.error(t('advanced.noServerSelected', 'No server selected'));
            return;
        }
        setIsExecuting(true);
        try {
            if (isDirty) {
                await updateServerSettings({
                    serverId: selectedServerId,
                    customArgs: customArgs
                });
                setOriginalArgs(customArgs);
                loadedServerIdRef.current = selectedServerId;
            }

            const currentSrv = servers.find(s => s.id === selectedServerId) || activeServer;
            const isRunning = currentSrv?.status === 'running' || currentSrv?.status === 'online' || currentSrv?.status === 'starting';

            if (isRunning) {
                toast.loading(t('advanced.restarting', 'Restarting server with updated boot parameters...'), { id: 'execute-server-toast' });
                await restartServer(selectedServerId);
                toast.success(t('advanced.restartInitiated', 'Server restart initiated with custom boot parameters'), { id: 'execute-server-toast' });
            } else {
                toast.loading(t('advanced.launching', 'Launching server with custom boot parameters...'), { id: 'execute-server-toast' });
                await startServer(selectedServerId);
                toast.success(t('advanced.launched', 'Server executed with custom boot parameters'), { id: 'execute-server-toast' });
            }
            await refreshServers();
        } catch (err) {
            console.error('Failed to execute server:', err);
            toast.error(t('advanced.executionFailed', { error: String(err), defaultValue: `Execution failed: ${err}` }), { id: 'execute-server-toast' });
        } finally {
            setIsExecuting(false);
        }
    };

    const handleOptimizeMemory = async () => {
        setIsOptimizing(true);
        try {
            await optimizeMemory();
            toast.success(t('advanced.memoryOptimized', 'Manager caches cleared (game servers untouched)'));
        } catch (err) {
            console.error(err);
            toast.error(t('advanced.memoryOptimizeFailed', 'Failed to optimize memory'));
        } finally {
            setIsOptimizing(false);
        }
    };

    const handleSetPriority = async (high: boolean) => {
        try {
            await setProcessPriority(high);
            setHighPriority(high);
            toast.success(high ? t('advanced.prioritySetHigh', 'Process priority set to High') : t('advanced.prioritySetNormal', 'Process priority set to Normal'));
        } catch (err) {
            console.error(err);
            toast.error(t('advanced.priorityFailed', 'Failed to change process priority'));
        }
    };

    const handleToggleEco = async () => {
        try {
            const nextState = !ecoModeActive;
            await toggleEcoMode(nextState);
            setEcoModeActive(nextState);
            toast.success(nextState ? t('advanced.ecoEnabled', 'Ultra Eco Mode Enabled') : t('advanced.ecoDisabled', 'Eco Mode Disabled'));
        } catch (err) {
            console.error(err);
            toast.error(t('advanced.ecoFailed', 'Failed to toggle Eco Mode'));
        }
    };

    const isFlagActive = (flag: string) => {
        if (!customArgs.trim()) return false;
        if (flag.includes('=')) {
            const [key, val] = flag.split('=');
            const regex = new RegExp(`(?:^|\\s)${key.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}=([^\\s]+)`, 'i');
            const match = customArgs.match(regex);
            return match ? match[1].toLowerCase() === val.toLowerCase() : false;
        }
        const regex = new RegExp(`(?:^|\\s)${flag.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}(?=\\s|$)`, 'i');
        return regex.test(customArgs);
    };

    const toggleFlag = (flag: string) => {
        if (flag.includes('=')) {
            const [key] = flag.split('=');
            const keyRegex = new RegExp(`(?:^|\\s)${key.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}=([^\\s]+)`, 'gi');
            if (isFlagActive(flag)) {
                // Remove existing flag
                const updated = customArgs.replace(keyRegex, '').trim();
                setCustomArgs(updated);
            } else {
                // Remove any existing instance of this key first, then append new value
                let updated = customArgs.replace(keyRegex, '').trim();
                updated = updated ? `${updated} ${flag}` : flag;
                setCustomArgs(updated.trim());
            }
        } else {
            const flagRegex = new RegExp(`(?:^|\\s)${flag.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}(?=\\s|$)`, 'gi');
            if (isFlagActive(flag)) {
                const updated = customArgs.replace(flagRegex, '').trim();
                setCustomArgs(updated);
            } else {
                const updated = customArgs ? `${customArgs.trim()} ${flag}` : flag;
                setCustomArgs(updated);
            }
        }
    };

    const applyTuningPreset = (presetFlags: string, name: string) => {
        let current = customArgs;
        const flags = presetFlags.split(/\s+/).filter(Boolean);
        flags.forEach(f => {
            if (!current.toLowerCase().includes(f.toLowerCase())) {
                current = current ? `${current.trim()} ${f}` : f;
            }
        });
        setCustomArgs(current);
        toast.success(t('advanced.appliedPreset', { name, defaultValue: `Applied ${name} profile` }));
    };

    const isEventModActive = (modId: string) => {
        const installed = installedMods.find(m => m.id === modId);
        if (installed && installed.enabled !== false) return true;
        const modsMatch = customArgs.match(/(?:^|\s)-mods=([^\s]+)/i);
        if (modsMatch) {
            return modsMatch[1].split(',').map(s => s.trim()).includes(modId);
        }
        return false;
    };

    const toggleEventMod = async (eventDef: EventModDefinition) => {
        if (!selectedServerId || togglingEventId) return;
        setTogglingEventId(eventDef.modId);
        try {
            // Strip any legacy ASE -activeevent= flags from customArgs if present
            const cleanedArgs = customArgs
                .replace(/(?:^|\s)-activeevent=[^\s]+/gi, '')
                .replace(/\s+/g, ' ')
                .trim();
            if (cleanedArgs !== customArgs.trim()) {
                setCustomArgs(cleanedArgs);
                setOriginalArgs(cleanedArgs);
                await updateServerSettings({ serverId: selectedServerId, customArgs: cleanedArgs });
            }

            const existing = installedMods.find(m => m.id === eventDef.modId);
            const currentlyEnabled = existing ? existing.enabled !== false : false;
            const nextEnabled = !currentlyEnabled;

            if (existing) {
                await toggleMod(selectedServerId, eventDef.modId, nextEnabled);
            } else {
                await installMod(selectedServerId, {
                    id: eventDef.modId,
                    name: eventDef.label,
                    author: 'Studio Wildcard',
                    description: eventDef.desc,
                    serverType: 'ASA',
                    enabled: true,
                });
            }

            const updatedMods = await getInstalledMods(selectedServerId);
            setInstalledMods(updatedMods || []);
            await refreshServers();
            toast.success(
                nextEnabled
                    ? t('advanced.eventModEnabled', { name: eventDef.label, id: eventDef.modId, defaultValue: `${eventDef.label} event mod (${eventDef.modId}) enabled in -mods=` })
                    : t('advanced.eventModDisabled', { name: eventDef.label, id: eventDef.modId, defaultValue: `${eventDef.label} event mod (${eventDef.modId}) disabled` })
            );
        } catch (err) {
            console.error('Failed to toggle ASA event mod:', err);
            toast.error(t('advanced.eventModFailed', { error: String(err), defaultValue: `Failed to toggle event mod: ${err}` }));
        } finally {
            setTogglingEventId(null);
        }
    };

    const filteredEventMods = useMemo(() => {
        if (selectedCategory !== 'all' && selectedCategory !== 'events') return [];
        const q = searchQuery.toLowerCase();
        return ASA_EVENT_MODS.filter(ev =>
            !q ||
            ev.label.toLowerCase().includes(q) ||
            ev.modId.includes(q) ||
            ev.desc.toLowerCase().includes(q)
        );
    }, [selectedCategory, searchQuery]);

    const currentServer = useMemo(() => {
        return servers.find(s => s.id === selectedServerId);
    }, [servers, selectedServerId]);

    const filteredFlags = useMemo(() => {
        return COMMON_FLAGS.filter(f => {
            const matchesCat = selectedCategory === 'all' || f.category === selectedCategory;
            const matchesSearch = !searchQuery || 
                f.label.toLowerCase().includes(searchQuery.toLowerCase()) || 
                f.flag.toLowerCase().includes(searchQuery.toLowerCase()) ||
                f.desc.toLowerCase().includes(searchQuery.toLowerCase()) ||
                flagLabel(f).toLowerCase().includes(searchQuery.toLowerCase()) ||
                flagDesc(f).toLowerCase().includes(searchQuery.toLowerCase());
            return matchesCat && matchesSearch;
        });
    }, [selectedCategory, searchQuery, t]);

    const assembledCommandLine = useMemo(() => {
        if (!currentServer) return 'ArkAscendedServer.exe TheIsland_WP?listen';
        const rawMap = currentServer.config?.mapName || 'TheIsland_WP';
        const map = (rawMap.toLowerCase() === 'astraeos' || rawMap.toLowerCase() === 'astraos') ? 'Astraeos_WP' : rawMap;
        const port = currentServer.ports?.gamePort || 7777;
        const queryPort = currentServer.ports?.queryPort || 27015;
        const rconPort = currentServer.ports?.rconPort || 32330;
        const maxPlayers = currentServer.config?.maxPlayers || 70;
        let base = `ArkAscendedServer.exe ${map}?listen?SessionName="${currentServer.name}"?Port=${port}?QueryPort=${queryPort}?RCONPort=${rconPort}?MaxPlayers=${maxPlayers}?RCONEnabled=True`;
        const activeModIds = installedMods.filter(m => m.enabled !== false && /^\d+$/.test(m.id)).map(m => m.id);
        if (activeModIds.length > 0 && !/(?:^|\s)-mods=/i.test(customArgs)) {
            base += ` -mods=${activeModIds.join(',')}`;
        }
        if (customArgs.trim()) {
            base += ` ${customArgs.trim()}`;
        }
        return base;
    }, [currentServer, customArgs, installedMods]);

    const theme = getEngineTheme('ASA');

    return (
        <div className="h-full flex flex-col bg-[var(--bg-deep)] text-[var(--text-primary)] rounded-xl overflow-hidden border border-[var(--border)]">
            {/* Top Control Bar */}
            <div className="px-5 py-4 border-b border-[var(--border)] bg-[var(--surface)] flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <div className={cn('w-10 h-10 rounded-lg border flex items-center justify-center shrink-0', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                        <Cpu className="w-5 h-5" strokeWidth={1.5} />
                    </div>
                    <div>
                        <div className="flex items-center gap-2">
                            <h1 className="text-base font-semibold text-[var(--text-primary)] tracking-tight">{t('advanced.title', 'Boot Launch Parameters')}</h1>
                            {isDirty && (
                                <span className="inline-flex items-center px-2 py-0.5 text-xs font-medium bg-amber-500/12 text-amber-600 dark:text-amber-400 border border-amber-500/25 rounded-[6px]">
                                    {t('advanced.unsavedChanges', 'Unsaved Changes')}
                                </span>
                            )}
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                            {t('advanced.subtitle', 'Manage command-line switches, performance flags, and execution priority')}
                        </p>
                    </div>
                </div>

                {/* Server Switcher & Save Action */}
                <div className="flex items-center gap-2.5 flex-wrap">
                    {/* Server Selector */}
                    <div className="flex items-center gap-2 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg px-3 h-9">
                        <Radio className={cn('w-3.5 h-3.5', theme.accentText)} strokeWidth={1.5} />
                        <select
                            value={selectedServerId || ''}
                            onChange={(e) => {
                                const newId = Number(e.target.value);
                                setSelectedServerId(newId);
                                const server = servers.find(s => s.id === newId);
                                const args = server?.config?.customArgs || server?.config?.custom_args || '';
                                setCustomArgs(args);
                                setOriginalArgs(args);
                                loadedServerIdRef.current = newId;
                            }}
                            className="bg-transparent text-xs text-[var(--text-primary)] font-medium outline-none cursor-pointer pr-2"
                        >
                            {servers.length === 0 ? (
                                <option value="" className="bg-[var(--surface)] text-[var(--text-primary)]">{t('advanced.noServersAvailable', 'No servers available')}</option>
                            ) : (
                                servers.map(s => (
                                    <option key={s.id} value={s.id} className="bg-[var(--surface)] text-[var(--text-primary)]">
                                        {s.name} ({s.status})
                                    </option>
                                ))
                            )}
                        </select>
                    </div>

                    {/* Reset Button */}
                    {isDirty && (
                        <button
                            onClick={() => setCustomArgs(originalArgs)}
                            className="h-9 px-3 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors border border-[var(--border)] flex items-center gap-1.5 cursor-pointer"
                            title={t('advanced.discardTitle', 'Discard unsaved changes')}
                        >
                            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
                            <span>{t('advanced.discard', 'Discard')}</span>
                        </button>
                    )}

                    {/* Save Button */}
                    <button
                        onClick={handleSave}
                        disabled={isLoading || !selectedServerId}
                        className={cn(
                            'flex items-center gap-2 h-9 px-3.5 rounded-lg font-medium text-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed',
                            isDirty
                                ? theme.primaryButton
                                : 'bg-[var(--bg-deep)] text-[var(--text-secondary)] border border-[var(--border)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                        )}
                    >
                        {isLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} /> : <Save className="w-3.5 h-3.5" strokeWidth={1.5} />}
                        <span>{isLoading ? t('advanced.saving', 'Saving...') : t('advanced.saveParameters', 'Save Parameters')}</span>
                    </button>

                    {/* Execute Button */}
                    <button
                        onClick={handleExecute}
                        disabled={isExecuting || !selectedServerId}
                        className="flex items-center gap-2 h-9 px-3.5 rounded-lg font-medium text-xs bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-600 dark:text-[#4cc38a] border border-emerald-500/25 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                        title={t('advanced.executeTitle', 'Execute server directly with configured boot parameters')}
                    >
                        {isExecuting ? <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} /> : <Play className="w-3.5 h-3.5" strokeWidth={1.5} />}
                        <span>{isExecuting ? t('advanced.executing', 'Executing...') : t('advanced.executeServer', 'Execute Server')}</span>
                    </button>
                </div>
            </div>

            {/* Scrollable Main Workspace */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5 theme-scrollbar">
                {/* 1. Notice Banner */}
                <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                        <div className="w-8 h-8 bg-amber-500/12 border border-amber-500/25 rounded-lg text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 mt-0.5">
                            <AlertTriangle className="w-4 h-4" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                                {t('advanced.safetyBannerTitle', 'Boot Command Line Safety & Override Matrix')}
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                                <Trans
                                    i18nKey="advanced.safetyBannerDescRich"
                                    defaults="Parameters added here are directly passed to <0>ArkAscendedServer.exe</0> on boot. Use visual flag toggles below to prevent syntax typos."
                                    components={[<code className={cn('font-mono bg-[var(--bg-deep)] px-1.5 py-0.5 rounded border border-[var(--border)]', theme.accentText)} />]}
                                />
                            </p>
                        </div>
                    </div>
                    {activeFlagCount > 0 && (
                        <div className={cn('px-3 py-1.5 border rounded-lg text-right shrink-0', theme.accentSoftBg, theme.accentBorder)}>
                            <span className={cn('text-xs font-medium block', theme.accentText)}>{t('advanced.activeSwitches', 'Active Switches')}</span>
                            <span className="text-sm font-mono tabular-nums font-semibold text-[var(--text-primary)]">{activeFlagCount} Flags</span>
                        </div>
                    )}
                </div>

                {/* Platform Selection Checklist */}
                <PlatformSelector
                    serverId={selectedServerId}
                    customArgs={customArgs}
                    onChange={setCustomArgs}
                />

                {/* 2. Raw Command Input & Real-Time Terminal Preview */}
                <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-4">
                    <div className="flex items-center justify-between">
                        <h2 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                            <Terminal className="w-4 h-4 text-emerald-600 dark:text-[#4cc38a]" strokeWidth={1.5} />
                            <span>{t('advanced.rawInspectorTitle', 'Raw Custom Arguments & Command Inspector')}</span>
                        </h2>
                        {customArgs.trim() && (
                            <button
                                onClick={() => setCustomArgs('')}
                                className="text-xs text-[var(--text-muted)] hover:text-rose-500 transition-colors flex items-center gap-1.5 cursor-pointer"
                            >
                                <Eraser className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span>{t('advanced.clearAll', 'Clear All Flags')}</span>
                            </button>
                        )}
                    </div>

                    {/* Tag & Text Launch Args Editor */}
                    <div className="space-y-1.5">
                        <label className="text-xs font-medium text-[var(--text-secondary)] block">{t('advanced.customArgsLabel', 'Custom Launch Arguments')}</label>
                        <LaunchArgsEditor
                            value={customArgs}
                            onChange={setCustomArgs}
                            accentColor="sky"
                            placeholder={t('advanced.customArgsPlaceholder', 'e.g. -NoBattlEye -ForceAllowCaveFlyers (toggle flags below to add)')}
                        />
                    </div>

                    {/* Mods Warning Box */}
                    {customArgs.toLowerCase().includes('-mods=') && (
                        <div className="flex items-start gap-2.5 p-3.5 bg-amber-500/10 border border-amber-500/25 rounded-xl">
                            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                            <div className="text-xs">
                                <p className="font-semibold text-amber-600 dark:text-amber-400">Conditional -mods= configuration detected</p>
                                <p className="text-[var(--text-secondary)] mt-0.5">
                                    <Trans
                                        i18nKey="advanced.modsNote"
                                        defaults="If active mods are enabled in the Mod Manager, any manual <0>-mods=</0> here will be automatically formatted at boot time."
                                        components={[<code className="font-mono bg-amber-500/15 px-1 rounded text-amber-600 dark:text-amber-300" />]}
                                    />
                                </p>
                            </div>
                        </div>
                    )}

                    {/* Legacy Events Warning Box */}
                    {customArgs.toLowerCase().includes('-activeevent=') && (
                        <div className="flex items-start justify-between gap-3 p-3.5 bg-amber-500/10 border border-amber-500/25 rounded-xl">
                            <div className="flex items-start gap-2.5 text-xs">
                                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                                <div>
                                    <p className="font-semibold text-amber-600 dark:text-amber-400">{t('advanced.legacyEventTitle', 'Legacy -activeevent switch detected')}</p>
                                    <p className="text-[var(--text-secondary)] mt-0.5">
                                        {t('advanced.legacyEventDesc', 'ARK: Survival Ascended does not support -activeevent arguments. Official seasonal events (like Turkey Trial) are CurseForge mods that should be enabled in the Mod Manager.')}
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => {
                                    const cleaned = customArgs
                                        .split(/\s+/)
                                        .filter(arg => !arg.toLowerCase().startsWith('-activeevent='))
                                        .join(' ');
                                    setCustomArgs(cleaned);
                                    toast.success(t('advanced.cleanedLegacyEventFlags', 'Removed legacy -activeevent flags'));
                                }}
                                className="h-8 px-3 bg-amber-500/15 hover:bg-amber-500/25 text-amber-600 dark:text-amber-300 border border-amber-500/30 rounded-lg text-xs font-medium shrink-0 cursor-pointer transition-colors flex items-center gap-1.5"
                            >
                                <Eraser className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span>{t('advanced.cleanNow', 'Clean Now')}</span>
                            </button>
                        </div>
                    )}

                    {/* Live Terminal Synthesizer Box */}
                    <div className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl p-4 space-y-2.5">
                        <div className="flex items-center justify-between pb-2.5 border-b border-[var(--border)] flex-wrap gap-2">
                            <div className="flex items-center gap-2">
                                <Terminal className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                                <span className="text-xs font-mono text-[var(--text-muted)]">{t('advanced.bootCommandLine', 'Boot Executable Command Line')}</span>
                            </div>
                            <div className="flex items-center gap-2 flex-wrap">
                                <button
                                    onClick={handleExecute}
                                    disabled={isExecuting || !selectedServerId}
                                    className="h-8 px-3 bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-600 dark:text-[#4cc38a] border border-emerald-500/25 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                                >
                                    {isExecuting ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                    ) : (
                                        <Play className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    )}
                                    <span>{t('advanced.executeServer', 'Execute Server')}</span>
                                </button>
                                <button
                                    onClick={() => {
                                        navigator.clipboard.writeText(assembledCommandLine);
                                        toast.success(t('advanced.commandCopied', 'Full command line copied to clipboard'));
                                    }}
                                    className="h-8 px-2.5 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 border border-[var(--border)] cursor-pointer"
                                >
                                    <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    <span>{t('advanced.copyCommand', 'Copy Command')}</span>
                                </button>
                                <button
                                    onClick={() => {
                                        const server = servers.find(s => s.id === selectedServerId);
                                        const pathStr = server ? (typeof server.installPath === 'string' ? server.installPath : String(server.installPath)) : 'C:/path/to/ShooterGame';
                                        const win64Path = `${pathStr.replace(/\\/g, '/')}/ShooterGame/Binaries/Win64`;
                                        const batContent = `@echo off\r\n:: Auto-generated launch script by ARK ASA Server Manager\r\ntitle ASA Server - ${server?.name || 'Server'}\r\ncd /d "${win64Path}"\r\n"ArkAscendedServer.exe" ${assembledCommandLine}\r\npause\r\n`;
                                        navigator.clipboard.writeText(batContent);
                                        toast.success(t('advanced.batCopied', 'Copied start_server.bat script to clipboard (auto-generated in server folder on boot)'));
                                    }}
                                    className={cn('h-8 px-2.5 border rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer', theme.accentSoftBg, theme.accentBorder, theme.accentText)}
                                >
                                    <FileText className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    <span>{t('advanced.copyBatScript', 'Copy .bat Script')}</span>
                                </button>
                            </div>
                        </div>
                        <pre className="text-xs font-mono text-emerald-600 dark:text-[#4cc38a] whitespace-pre-wrap break-all leading-relaxed p-1">
                            {assembledCommandLine}
                        </pre>
                    </div>
                </div>

                {/* 3. Quick Profile Presets Bar */}
                <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-4">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                        <h2 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                            <Sliders className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                            <span>{t('advanced.presetsTitle', 'One-Click Parameter Presets')}</span>
                        </h2>
                        <span className="text-xs text-[var(--text-muted)]">{t('advanced.presetsSubtitle', 'Click to append optimized flag profiles')}</span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        {/* Preset 1: Max Performance */}
                        <button
                            onClick={() => applyTuningPreset('-structurememopts -StructureStasisGrid -NoMemoryBias -lowmemory -nomansky', t('advanced.presetMaxPerfName', 'Max Performance'))}
                            className="p-3.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-xl text-left transition-colors flex items-start gap-3 cursor-pointer"
                        >
                            <Zap className="w-4 h-4 text-amber-500 flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                            <div>
                                <h4 className="text-xs font-semibold text-[var(--text-primary)]">{t('advanced.presetMaxPerf', 'Max Performance Profile')}</h4>
                                <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('advanced.presetMaxPerfDesc', 'RAM & mesh stasis tuning (-structurememopts -nomansky -lowmemory)')}</p>
                            </div>
                        </button>

                        {/* Preset 2: Hardened PvP */}
                        <button
                            onClick={() => applyTuningPreset('-NoBattlEye -AdditionalDupeProtection -ValidateItemDinoSpawns -PreventUploadDinos', t('advanced.presetHardenedName', 'Hardened Security'))}
                            className="p-3.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-xl text-left transition-colors flex items-start gap-3 cursor-pointer"
                        >
                            <Shield className="w-4 h-4 text-rose-500 flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                            <div>
                                <h4 className="text-xs font-semibold text-[var(--text-primary)]">{t('advanced.presetHardenedSecurity', 'Hardened Security & Anti-Dupe')}</h4>
                                <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('advanced.presetHardenedSecurityDesc', 'Strict spawn validation & dupe prevention flags')}</p>
                            </div>
                        </button>

                        {/* Preset 3: Cave Flyer Unlocked */}
                        <button
                            onClick={() => applyTuningPreset('-ForceAllowCaveFlyers', t('advanced.presetCaveFlyerName', 'Cave Flyers Unlocked'))}
                            className="p-3.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-xl text-left transition-colors flex items-start gap-3 cursor-pointer"
                        >
                            <Globe className="w-4 h-4 text-emerald-500 flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                            <div>
                                <h4 className="text-xs font-semibold text-[var(--text-primary)]">{t('advanced.presetCaveFlyer', 'Cave Flyer Unlocked')}</h4>
                                <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('advanced.presetCaveFlyerDesc', 'Force allow mounting & flying in cave volumes')}</p>
                            </div>
                        </button>
                    </div>

                    {/* Modded Maps Presets */}
                    <div className="pt-3 border-t border-[var(--border)]">
                        <div className="text-xs font-medium text-[var(--text-muted)] mb-2.5 flex items-center gap-1.5">
                            <Flame className="w-3.5 h-3.5 text-amber-500" strokeWidth={1.5} />
                            <span>{t('advanced.moddedMapsPresets', 'Modded Map Launch Presets')}</span>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {MODDED_MAP_PRESETS.filter(p => p.serverType === 'ASA').map(preset => {
                                const hasPreset = preset.mapModId ? customArgs.includes(`-MapModID=${preset.mapModId}`) : false;
                                return (
                                    <button
                                        key={preset.id}
                                        onClick={() => {
                                            if (!preset.mapModId) return;
                                            if (hasPreset) {
                                                toast(t('advanced.mapPresetAlreadyApplied', 'Map preset already applied'));
                                                return;
                                            }
                                            const newArgs = buildLaunchArgs(preset, customArgs);
                                            setCustomArgs(newArgs);
                                            toast.success(t('advanced.mapPresetApplied', { name: preset.name, defaultValue: `${preset.name} launch parameters applied` }));
                                        }}
                                        className={cn(
                                            'flex items-center justify-between p-2.5 rounded-lg border text-left transition-colors text-xs cursor-pointer',
                                            hasPreset
                                                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-[#4cc38a] font-medium'
                                                : 'bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border-[var(--border)] hover:border-[var(--border-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                        )}
                                    >
                                        <div className="flex items-center gap-2 truncate">
                                            <MapPin className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.5} />
                                            <span className="truncate">{preset.name}</span>
                                            {preset.author && <span className="text-xs text-[var(--text-muted)] font-normal">({preset.author})</span>}
                                        </div>
                                        {hasPreset ? (
                                            <span className="text-xs px-2 py-0.5 bg-emerald-500/15 text-emerald-600 dark:text-[#4cc38a] rounded-[6px] font-medium">{t('advanced.active', 'Active')}</span>
                                        ) : (
                                            <span className={cn('text-xs font-mono', theme.accentText)}>{t('advanced.apply', '+ Apply')}</span>
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </div>

                {/* 4. Interactive Parameter Matrix (Visual Flag Switcher) */}
                <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                        <div>
                            <h2 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                <Settings2 className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                                <span>{t('advanced.matrixTitle', 'Visual Parameter Matrix')}</span>
                            </h2>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                {t('advanced.matrixSubtitle', 'Toggle standard server switches directly into your boot configuration')}
                            </p>
                        </div>

                        {/* Search & Category Filter */}
                        <div className="flex items-center gap-2.5 flex-wrap">
                            <div className="relative">
                                <Filter className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.5} />
                                <input
                                    type="text"
                                    placeholder={t('advanced.filterPlaceholder', 'Filter parameters...')}
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    className="h-8 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--border-hover)] outline-none w-44"
                                />
                            </div>

                            <div className="flex items-center gap-1 bg-[var(--bg-deep)] p-1 border border-[var(--border)] rounded-[10px] text-xs">
                                {['all', 'security', 'gameplay', 'performance', 'network', 'events'].map(cat => (
                                    <button
                                        key={cat}
                                        onClick={() => setSelectedCategory(cat)}
                                        className={cn(
                                            'h-7 px-2.5 rounded-[6px] capitalize font-medium transition-colors text-xs cursor-pointer border',
                                            selectedCategory === cat
                                                ? theme.activeRow
                                                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                                        )}
                                    >
                                        {categoryLabel(cat)}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>

                    {/* Flag Cards Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                        {selectedCategory === 'events' && (
                            <div className="col-span-full p-4 rounded-xl border border-[var(--border)] bg-[var(--bg-deep)] flex flex-col gap-3">
                                <div className="flex items-start gap-3">
                                    <div className={cn('w-9 h-9 rounded-lg border flex items-center justify-center shrink-0', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                                        <Calendar className="w-4 h-4" strokeWidth={1.5} />
                                    </div>
                                    <div className="space-y-1">
                                        <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                                            {t('advanced.asaEventsNoticeTitle', 'ARK: Survival Ascended Seasonal Events')}
                                        </h3>
                                        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                            {t('advanced.asaEventsNoticeDesc', 'Unlike legacy ARK: Survival Evolved, ARK: Survival Ascended does not use -activeevent command line arguments. Official holiday events (e.g. Turkey Trial, Winter Wonderland, Love Evolved) are distributed as CurseForge mods. Enable official event mods in the Mod Manager to include them in the server -mods= parameter.')}
                                        </p>
                                    </div>
                                </div>
                                <div className="flex items-center gap-2.5 pt-1">
                                    <button
                                        type="button"
                                        onClick={() => navigate('/mods')}
                                        className={cn('h-8 px-3.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-2 cursor-pointer', theme.primaryButton)}
                                    >
                                        <Package className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        <span>{t('advanced.goToModManager', 'Open Mod Manager')}</span>
                                    </button>
                                    {customArgs.toLowerCase().includes('-activeevent=') && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const cleaned = customArgs
                                                    .split(/\s+/)
                                                    .filter(arg => !arg.toLowerCase().startsWith('-activeevent='))
                                                    .join(' ');
                                                setCustomArgs(cleaned);
                                                toast.success(t('advanced.cleanedLegacyEventFlags', 'Removed legacy -activeevent flags'));
                                            }}
                                            className="h-8 px-3.5 bg-amber-500/12 hover:bg-amber-500/20 text-amber-600 dark:text-amber-300 border border-amber-500/25 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
                                        >
                                            <Eraser className="w-3.5 h-3.5" strokeWidth={1.5} />
                                            <span>{t('advanced.cleanLegacyEventFlags', 'Remove Legacy -activeevent Flags')}</span>
                                        </button>
                                    )}
                                </div>
                            </div>
                        )}

                        {filteredFlags.length === 0 && filteredEventMods.length === 0 ? (
                            <div className="col-span-full p-8 text-center text-xs text-[var(--text-muted)]">
                                {t('advanced.noFlagsFound', 'No flags match your filter criteria.')}
                            </div>
                        ) : (
                            <>
                                {filteredFlags.map(f => {
                                    const active = isFlagActive(f.flag);
                                    return (
                                        <button
                                            key={f.flag}
                                            onClick={() => toggleFlag(f.flag)}
                                            className={cn(
                                                'p-3.5 rounded-xl border text-left transition-colors flex flex-col justify-between gap-3 cursor-pointer',
                                                active
                                                    ? theme.activeRow
                                                    : 'bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border-[var(--border)] hover:border-[var(--border-hover)]'
                                            )}
                                        >
                                            <div>
                                                <div className="flex items-center justify-between gap-2">
                                                    <code className={cn(
                                                        'text-xs font-mono font-medium px-2 py-0.5 rounded-[6px] border',
                                                        active
                                                            ? cn(theme.accentSoftBg, theme.accentText, theme.accentBorder)
                                                            : 'bg-[var(--surface)] text-[var(--text-secondary)] border-[var(--border)]'
                                                    )}>
                                                        {f.flag}
                                                    </code>
                                                    <div className={cn(
                                                        'w-4 h-4 rounded-full flex items-center justify-center transition-colors',
                                                        active ? cn(theme.accentBg, 'text-slate-950') : 'bg-[var(--surface)] text-[var(--text-muted)] border border-[var(--border)]'
                                                    )}>
                                                        <Check className="w-2.5 h-2.5" strokeWidth={2.5} />
                                                    </div>
                                                </div>
                                                <h4 className="text-xs font-semibold text-[var(--text-primary)] mt-2">{flagLabel(f)}</h4>
                                                <p className="text-xs text-[var(--text-secondary)] mt-1 leading-snug">{flagDesc(f)}</p>
                                            </div>

                                            <div className="flex items-center justify-between text-xs text-[var(--text-muted)] pt-2 border-t border-[var(--border)]">
                                                <span className="capitalize font-medium">{categoryLabel(f.category)}</span>
                                                <span className={cn('font-medium', active ? theme.accentText : 'text-[var(--text-muted)]')}>
                                                    {active ? t('advanced.enabled', 'Enabled') : t('advanced.disabled', 'Disabled')}
                                                </span>
                                            </div>
                                        </button>
                                    );
                                })}

                                {filteredEventMods.map(ev => {
                                    const active = isEventModActive(ev.modId);
                                    const busy = togglingEventId === ev.modId;
                                    return (
                                        <button
                                            key={ev.modId}
                                            disabled={busy}
                                            onClick={() => toggleEventMod(ev)}
                                            className={cn(
                                                'p-3.5 rounded-xl border text-left transition-colors flex flex-col justify-between gap-3 cursor-pointer disabled:opacity-60',
                                                active
                                                    ? theme.activeRow
                                                    : 'bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border-[var(--border)] hover:border-[var(--border-hover)]'
                                            )}
                                        >
                                            <div>
                                                <div className="flex items-center justify-between gap-2">
                                                    <code className={cn(
                                                        'text-xs font-mono font-medium px-2 py-0.5 rounded-[6px] border',
                                                        active
                                                            ? cn(theme.accentSoftBg, theme.accentText, theme.accentBorder)
                                                            : 'bg-[var(--surface)] text-[var(--text-secondary)] border-[var(--border)]'
                                                    )}>
                                                        -mods={ev.modId}
                                                    </code>
                                                    <div className={cn(
                                                        'w-4 h-4 rounded-full flex items-center justify-center transition-colors',
                                                        active ? cn(theme.accentBg, 'text-slate-950') : 'bg-[var(--surface)] text-[var(--text-muted)] border border-[var(--border)]'
                                                    )}>
                                                        {busy ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : <Check className="w-2.5 h-2.5" strokeWidth={2.5} />}
                                                    </div>
                                                </div>
                                                <h4 className="text-xs font-semibold text-[var(--text-primary)] mt-2">{ev.label}</h4>
                                                <p className="text-xs text-[var(--text-secondary)] mt-1 leading-snug">{ev.desc}</p>
                                            </div>

                                            <div className="flex items-center justify-between text-xs text-[var(--text-muted)] pt-2 border-t border-[var(--border)]">
                                                <span className="capitalize font-medium">{categoryLabel('events')}</span>
                                                <span className={cn('font-medium', active ? theme.accentText : 'text-[var(--text-muted)]')}>
                                                    {active ? t('advanced.enabled', 'Enabled') : t('advanced.disabled', 'Disabled')}
                                                </span>
                                            </div>
                                        </button>
                                    );
                                })}
                            </>
                        )}
                    </div>
                </div>

                {/* 5. Performance & Hardware Optimizer Suite */}
                <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-4">
                    <div>
                        <h2 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                            <Zap className="w-4 h-4 text-amber-500" strokeWidth={1.5} />
                            <span>{t('advanced.optimizerTitle', 'Server Manager Performance & Hardware Optimizer')}</span>
                        </h2>
                        <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                            {t('advanced.optimizerSubtitle', 'Real-time memory vacuuming, process scheduling priority, and eco-mode controls')}
                        </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        {/* Memory Vacuum */}
                        <div className="bg-[var(--bg-deep)] p-4 rounded-xl border border-[var(--border)] flex flex-col justify-between gap-3">
                            <div>
                                <h3 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 mb-1">
                                    <Activity className={cn('w-3.5 h-3.5', theme.accentText)} strokeWidth={1.5} />
                                    <span>{t('advanced.memoryVacuum', 'Memory Vacuum')}</span>
                                </h3>
                                <p className="text-xs text-[var(--text-secondary)]">
                                    {t('advanced.memoryVacuumDesc', 'Force garbage collection to trim unused background RAM allocation.')}
                                </p>
                            </div>
                            <button
                                onClick={handleOptimizeMemory}
                                disabled={isOptimizing}
                                className="w-full h-9 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] rounded-lg transition-colors border border-[var(--border)] text-xs font-medium flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                            >
                                {isOptimizing ? <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} /> : <Eraser className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                <span>{t('advanced.optimizeRam', 'Optimize System RAM')}</span>
                            </button>
                        </div>

                        {/* Process Priority */}
                        <div className="bg-[var(--bg-deep)] p-4 rounded-xl border border-[var(--border)] flex flex-col justify-between gap-3">
                            <div>
                                <h3 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 mb-1">
                                    <BarChart2 className="w-3.5 h-3.5 text-amber-500" strokeWidth={1.5} />
                                    <span>{t('advanced.processPriority', 'Process Priority')}</span>
                                </h3>
                                <p className="text-xs text-[var(--text-secondary)]">
                                    {t('advanced.processPriorityDesc', 'Raise manager CPU scheduling thread priority under heavy cluster load.')}
                                </p>
                            </div>
                            <div className="flex gap-2">
                                <button
                                    onClick={() => handleSetPriority(false)}
                                    className={cn(
                                        'flex-1 h-9 rounded-lg text-xs font-medium transition-colors border cursor-pointer',
                                        !highPriority
                                            ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border-[var(--border-hover)]'
                                            : 'bg-[var(--surface)] text-[var(--text-secondary)] border-[var(--border)] hover:text-[var(--text-primary)]'
                                    )}
                                >
                                    {t('advanced.priorityNormal', 'Normal')}
                                </button>
                                <button
                                    onClick={() => handleSetPriority(true)}
                                    className={cn(
                                        'flex-1 h-9 rounded-lg text-xs font-medium transition-colors border cursor-pointer',
                                        highPriority
                                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/35'
                                            : 'bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] border-[var(--border)]'
                                    )}
                                >
                                    {t('advanced.priorityHigh', 'High Priority')}
                                </button>
                            </div>
                        </div>

                        {/* Ultra Eco Mode */}
                        <div className="bg-[var(--bg-deep)] p-4 rounded-xl border border-[var(--border)] flex flex-col justify-between gap-3">
                            <div>
                                <div className="flex items-center justify-between mb-1">
                                    <h3 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                                        <Leaf className="w-3.5 h-3.5 text-emerald-500" strokeWidth={1.5} />
                                        <span>{t('advanced.ultraEcoMode', 'Ultra Eco Mode')}</span>
                                    </h3>
                                    <span className="text-[11px] font-mono tabular-nums bg-emerald-500/10 text-emerald-600 dark:text-[#4cc38a] px-1.5 py-0.5 rounded-[4px] border border-emerald-500/25">&lt;50MB RAM</span>
                                </div>
                                <p className="text-xs text-[var(--text-secondary)]">
                                    {t('advanced.ultraEcoModeDesc', 'Aggressively trims memory footprint when running idle in background.')}
                                </p>
                            </div>
                            <button
                                onClick={handleToggleEco}
                                className={cn(
                                    'w-full h-9 rounded-lg transition-colors border text-xs font-medium flex items-center justify-center gap-2 cursor-pointer',
                                    ecoModeActive
                                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-[#4cc38a] border-emerald-500/35'
                                        : 'bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] border-[var(--border)] hover:text-[var(--text-primary)]'
                                )}
                            >
                                {ecoModeActive ? <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.5} /> : <Leaf className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                <span>{ecoModeActive ? t('advanced.ecoModeActive', 'Eco Mode Active') : t('advanced.enableEcoMode', 'Enable Eco Mode')}</span>
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
