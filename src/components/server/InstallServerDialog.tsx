import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
    X, Folder, Download, CheckCircle, AlertCircle, Loader2,
    Server, MapPin, Settings, Zap, ArrowRight, ArrowLeft,
    HardDrive, Network, Shield, Terminal, ChevronDown, ChevronUp, Globe,
    Copy, ArrowDownToLine, Clock, Minus, Users, Key, Lock,
    AlertTriangle, Check, Trash2, PauseCircle, RefreshCw, XCircle, Wand2
} from 'lucide-react';
import { useServerStore } from '../../stores/serverStore';
import { useInstallStore, resolveInstallTask } from '../../stores/installStore';
import { installServer, InstallServerParams, selectFolder, updateServerSettings, getInstallSystemSpecs, type SystemHardwareSpecs } from '../../utils/tauri';
import {
    generateAutoServerName,
    deriveDefaultFolderName,
    sanitizeFolderNameInput,
    validateFolderName,
    splitInstallPath,
} from '../../utils/helpers';
import { allocateNextAvailablePorts } from '../../utils/portAllocator';
import toast from 'react-hot-toast';
import type { ServerType } from '../../types';
import { MODDED_MAP_PRESETS, getModdedMapByMapArg, buildLaunchArgs, isOfficialMap } from '../../data/moddedMapRegistry';
import { useOfficialMapStore } from '../../stores/officialMapStore';

import { useTranslation } from 'react-i18next';
import { getPlatformInfo, getDefaultServerDir, joinPlatformPath, isWindowsOS } from '../../platform/platform';

// Local fallback images for community / mod maps
import mapTheIsland from '../../assets/maps/the_island.jpg';
import mapScorchedEarth from '../../assets/maps/scorched_earth.jpg';
import mapForglar from '../../assets/maps/forglar.png';
import mapSvartalfheim from '../../assets/maps/svartalfheim.png';
import mapAmissa from '../../assets/maps/amissa.png';
import mapInsaluna from '../../assets/maps/insaluna.png';
import mapTemptressLagoon from '../../assets/maps/temptress_lagoon.png';
import mapReverence from '../../assets/maps/reverence.png';
import mapTheVolcano from '../../assets/maps/the_volcano.png';
import mapNyrandil from '../../assets/maps/nyrandil.png';
import mapBjarnheim from '../../assets/maps/bjarnheim.png';
import { NumberInput } from '../ui/NumberInput';

interface Props {
    onClose: () => void;
}

export default function InstallServerDialog({ onClose }: Props) {
    const { t } = useTranslation();
    const { addServer } = useServerStore();
    const { maps: officialMaps, initOfficialMaps, syncNow: syncOfficialMaps, isSyncing: isSyncingOfficialMaps } = useOfficialMapStore();

    useEffect(() => {
        initOfficialMaps();
    }, [initOfficialMaps]);

    const STEPS = useMemo(() => [
        { id: 1, title: t('dialogs.installServer.steps.map'), icon: MapPin, description: t('dialogs.installServer.steps.mapDesc') },
        { id: 2, title: t('dialogs.installServer.steps.details'), icon: Server, description: t('dialogs.installServer.steps.detailsDesc') },
        { id: 3, title: t('dialogs.installServer.steps.network'), icon: Network, description: t('dialogs.installServer.steps.networkDesc') },
        { id: 4, title: t('dialogs.installServer.steps.install'), icon: Download, description: t('dialogs.installServer.steps.installDesc') },
    ], [t]);

    const MAPS_ASA = useMemo(() => {
        const formatOfficial = (m: (typeof officialMaps)[number]) => ({
            id: m.id,
            name: m.i18nKey ? t(`dialogs.installServer.maps.${m.i18nKey}`, m.name) : m.name,
            description: m.i18nDescKey === 'comingSoon'
                ? t('dialogs.installServer.mapDescriptions.comingSoon', { date: m.releaseDate || 'TBC', defaultValue: m.shortDescription || 'Coming Soon' })
                : m.i18nDescKey
                    ? t(`dialogs.installServer.mapDescriptions.${m.i18nDescKey}`, m.shortDescription || m.description)
                    : (m.shortDescription || m.description),
            color: m.color,
            icon: m.icon,
            size: m.sizeTier,
            image: m.image,
            fallbackImage: m.fallbackImage,
            isNewRelease: m.isNewRelease,
            releaseDate: m.releaseDate,
        });

        return {
            released: officialMaps.filter(m => m.category === 'released').map(formatOfficial),
            dlc: officialMaps.filter(m => m.category === 'dlc').map(formatOfficial),
            premiumMods: [
                { id: 'Forglar_WP', name: t('dialogs.installServer.maps.forglar', 'Forglar'), description: t('dialogs.installServer.mapDescriptions.premium', 'Premium community mod map'), color: '#06b6d4', icon: '🌿', size: 'Medium', image: mapForglar, fallbackImage: mapForglar },
                { id: 'Svartalfheim_WP', name: t('dialogs.installServer.maps.svartalfheim', 'Svartalfheim'), description: t('dialogs.installServer.mapDescriptions.premium', 'Premium community mod map'), color: '#0284c7', icon: '⛰️', size: 'Medium', image: mapSvartalfheim, fallbackImage: mapSvartalfheim },
                { id: 'Amissa_WP', name: t('dialogs.installServer.maps.amissa', 'Amissa'), description: t('dialogs.installServer.mapDescriptions.premium', 'Premium community mod map'), color: '#16a34a', icon: '🍃', size: 'Large', image: mapAmissa, fallbackImage: mapAmissa },
                { id: 'Insaluna_WP', name: t('dialogs.installServer.maps.insaluna', 'Insaluna'), description: t('dialogs.installServer.mapDescriptions.premium', 'Premium community mod map'), color: '#818cf8', icon: '🌙', size: 'Large', image: mapInsaluna, fallbackImage: mapInsaluna },
                { id: 'TemptressLagoon_WP', name: t('dialogs.installServer.maps.temptressLagoon', 'Temptress Lagoon'), description: t('dialogs.installServer.mapDescriptions.premium', 'Premium community mod map'), color: '#0ea5e9', icon: '🏝️', size: 'Medium', image: mapTemptressLagoon, fallbackImage: mapTemptressLagoon },
                { id: 'Reverence_WP', name: t('dialogs.installServer.maps.reverence', 'Reverence'), description: t('dialogs.installServer.mapDescriptions.premium', 'Premium community mod map'), color: '#d97706', icon: '🏛️', size: 'Large', image: mapReverence, fallbackImage: mapReverence },
                { id: 'TheVolcano_WP', name: t('dialogs.installServer.maps.theVolcano', 'The Volcano'), description: t('dialogs.installServer.mapDescriptions.theVolcano', 'Volcanic overhaul with active calderas & hot springs'), color: '#ef4444', icon: '🌋', size: 'Large', image: mapTheVolcano, fallbackImage: mapTheVolcano },
                { id: 'Nyrandil_WP', name: t('dialogs.installServer.maps.nyrandil', 'Nyrandil'), description: t('dialogs.installServer.mapDescriptions.nyrandil', 'Enchanted fantasy realm with massive redwoods & dungeons'), color: '#10b981', icon: '🌲', size: 'Large', image: mapNyrandil, fallbackImage: mapNyrandil },
                { id: 'Bjarnheim_WP', name: t('dialogs.installServer.maps.bjarnheim', 'Bjarnheim'), description: t('dialogs.installServer.mapDescriptions.bjarnheim', '144km² Nordic fantasy map inspired by Skyrim'), color: '#38bdf8', icon: '❄️', size: 'Large', image: mapBjarnheim, fallbackImage: mapBjarnheim },
            ],
            moddedMaps: MODDED_MAP_PRESETS.filter(p => p.serverType === 'ASA').map(p => ({
                id: p.mapArgument,
                name: p.name,
                description: t(`dialogs.installServer.moddedMapDesc.${p.mapArgument}`, p.description),
                color: p.color,
                icon: p.icon,
                size: p.size === 'Large (~6 GB)' ? 'Large' : 'Medium',
                image: p.mapArgument === 'TheVolcano_WP' ? mapTheVolcano :
                       p.mapArgument === 'Nyrandil_WP' ? mapNyrandil :
                       p.mapArgument === 'Bjarnheim_WP' ? mapBjarnheim :
                       p.mapArgument === 'ScorchedEarthRM_WP' ? mapScorchedEarth : mapTheIsland,
                fallbackImage: mapTheIsland,
                author: p.author
            })),
            upcoming: officialMaps.filter(m => m.category === 'upcoming').map(formatOfficial),
        };
    }, [t, officialMaps]);

    const ALL_MAPS = useMemo(() => [...MAPS_ASA.released, ...MAPS_ASA.dlc, ...MAPS_ASA.premiumMods, ...MAPS_ASA.moddedMaps, ...MAPS_ASA.upcoming], [MAPS_ASA]);
    // Connect to global concurrent installation store
    const { activeInstalls, currentlyViewingPath, startInstall, setViewingPath, removeInstall, draftSetup, setDraftSetup } = useInstallStore();
    const activeTask = resolveInstallTask(activeInstalls, currentlyViewingPath);

    const [step, setStep] = useState(draftSetup?.step || 1);
    const [showConsole, setShowConsole] = useState(true);
    const consoleRef = useRef<HTMLDivElement>(null);
    const dialogRef = useRef<HTMLDivElement>(null);
    const cancelMenuRef = useRef<HTMLDivElement>(null);

    const isInstalling = !!activeTask && !activeTask.isComplete && !activeTask.isError;
    const progress = activeTask ? {
        stage: activeTask.stage,
        progress: activeTask.progress,
        message: activeTask.message,
        isComplete: activeTask.isComplete,
        isError: activeTask.isError,
    } : null;
    const consoleLogs = activeTask ? activeTask.logs : [];

    // Skip to console step if we open the dialog and an install is active/viewing
    useEffect(() => {
        if (resolveInstallTask(activeInstalls, currentlyViewingPath)) {
            setStep(4);
        }
    }, [currentlyViewingPath, activeInstalls]);

    // Auto-scroll console to bottom (only when auto-scroll is enabled)
    const [showScrollToBottom, setShowScrollToBottom] = useState(false);
    const [showTimestamps, setShowTimestamps] = useState(true);
    const [stepDirection, setStepDirection] = useState<'forward' | 'backward'>('forward');
    const [isAutoScrollEnabled, setIsAutoScrollEnabled] = useState(true);
    const [showCancelMenu, setShowCancelMenu] = useState(false);
    const [isCancelling, setIsCancelling] = useState(false);
    const [isRepairingSteamcmd, setIsRepairingSteamcmd] = useState(false);
    const [isClearingCache, setIsClearingCache] = useState(false);
    const [repairFeedback, setRepairFeedback] = useState<{ ok: boolean; text: string } | null>(null);
    const [hardwareSpecs, setHardwareSpecs] = useState<SystemHardwareSpecs | null>(null);

    const { servers } = useServerStore();
    const autoServerName = useMemo(() => generateAutoServerName(servers), [servers]);

    const initialPorts = useMemo(() => {
        return allocateNextAvailablePorts(servers);
    }, [servers]);

    const [formData, setFormData] = useState<InstallServerParams>(draftSetup?.formData || {
        serverType: 'ASA' as ServerType,
        installPath: '', // Will be calculated
        name: autoServerName,
        sessionName: 'My ASA Server',
        mapName: 'TheIsland_WP',
        gamePort: initialPorts.gamePort,
        queryPort: initialPorts.queryPort,
        rconPort: initialPorts.rconPort,
        crossplay: true,
        pveMode: true,
        maxPlayers: 70,
        adminPassword: '',
        serverPassword: '',
    });

    const handleAutoAllocatePorts = () => {
        const free = allocateNextAvailablePorts(servers);
        setFormData(prev => ({
            ...prev,
            gamePort: free.gamePort,
            queryPort: free.queryPort,
            rconPort: free.rconPort,
        }));
        toast.success(t('dialogs.installServer.autoAllocated', { defaultValue: 'Auto-allocated free ports: Game ({{game}}), Query ({{query}}), RCON ({{rcon}})', game: free.gamePort, query: free.queryPort, rcon: free.rconPort }));
    };

    useEffect(() => {
        if (!draftSetup?.formData) {
            setFormData(prev => ({ ...prev, name: autoServerName }));
        }
    }, [autoServerName, draftSetup?.formData]);

    // Base directory & server folder name state (decoupled from profile name)
    const [baseDir, setBaseDir] = useState(draftSetup?.baseDir || getDefaultServerDir());
    const [folderName, setFolderName] = useState<string>(() => {
        if (draftSetup?.formData?.installPath) {
            return splitInstallPath(draftSetup.formData.installPath).folderName;
        }
        return deriveDefaultFolderName(draftSetup?.formData?.name || autoServerName);
    });
    const [folderManuallyEdited, setFolderManuallyEdited] = useState<boolean>(
        Boolean(draftSetup?.formData?.installPath)
    );

    useEffect(() => {
        if (!draftSetup?.baseDir) {
            getPlatformInfo().then(info => {
                if (info?.defaultServerDir) {
                    setBaseDir(info.defaultServerDir);
                }
            }).catch(console.error);
        }
    }, [draftSetup?.baseDir]);

    // Sync default folder name from profile name unless manually overridden
    useEffect(() => {
        if (!folderManuallyEdited) {
            setFolderName(deriveDefaultFolderName(formData.name));
        }
    }, [formData.name, folderManuallyEdited]);

    const folderNameError = validateFolderName(folderName);

    // Effect: Update final install path whenever baseDir or folderName changes
    useEffect(() => {
        const effectiveFolder = folderName.trim() || deriveDefaultFolderName(formData.name);
        const finalPath = joinPlatformPath(baseDir, effectiveFolder);

        setFormData(prev => {
            // Only update if changed to avoid loops
            if (prev.installPath === finalPath) return prev;
            return { ...prev, installPath: finalPath };
        });
    }, [baseDir, folderName, formData.name]);

    const selectedMap = useMemo(() =>
        ALL_MAPS.find(m => m.id === formData.mapName) || ALL_MAPS[0],
        [formData.mapName]
    );



    // Auto-scroll console to bottom (only when auto-scroll is enabled)
    useEffect(() => {
        if (consoleRef.current && showConsole && isAutoScrollEnabled) {
            consoleRef.current.scrollTop = consoleRef.current.scrollHeight;
        }
    }, [consoleLogs, showConsole, isAutoScrollEnabled]);

    // Detect scroll position for scroll-to-bottom button
    const handleConsoleScroll = useCallback(() => {
        if (!consoleRef.current) return;
        const { scrollTop, scrollHeight, clientHeight } = consoleRef.current;
        const isNearBottom = scrollHeight - scrollTop - clientHeight < 50;
        setShowScrollToBottom(!isNearBottom);
        setIsAutoScrollEnabled(isNearBottom);
    }, []);

    // Scroll to bottom function
    const scrollToBottom = useCallback(() => {
        if (consoleRef.current) {
            consoleRef.current.scrollTo({
                top: consoleRef.current.scrollHeight,
                behavior: 'smooth'
            });
            setIsAutoScrollEnabled(true);
        }
    }, []);

    // Copy logs to clipboard
    const copyLogsToClipboard = useCallback(() => {
        const logText = consoleLogs.map(log =>
            showTimestamps ? `[${log.timestamp}] ${log.line}` : log.line
        ).join('\n');
        navigator.clipboard.writeText(logText);
        toast.success(t('dialogs.installServer.logsCopied'));
    }, [consoleLogs, showTimestamps]);

    // Keyboard accessibility - Escape to close, Enter to proceed
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !isInstalling) {
                onClose();
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isInstalling, onClose]);

    // Fetch live RAM and target drive capacity when viewing Step 4 Pre-flight Review
    useEffect(() => {
        if (step !== 4 || isInstalling || progress) return;
        const targetPath = formData.installPath || baseDir;
        if (!targetPath) return;

        let cancelled = false;
        getInstallSystemSpecs(targetPath)
            .then((specs) => {
                if (!cancelled) setHardwareSpecs(specs);
            })
            .catch(() => {
                if (!cancelled) setHardwareSpecs(null);
            });

        return () => {
            cancelled = true;
        };
    }, [step, isInstalling, progress, formData.installPath, baseDir]);

    const handleSelectFolder = async () => {
        try {
            const folder = await selectFolder(t('dialogs.installServer.selectBaseDir', 'Select Base Directory (Servers will be created inside)'));
            if (folder) {
                setBaseDir(folder);
            }
        } catch (error) {
            console.error('Failed to select folder:', error);
        }
    };

    useEffect(() => {
        if (!showCancelMenu) return;
        const onPointerDown = (e: MouseEvent) => {
            if (cancelMenuRef.current && !cancelMenuRef.current.contains(e.target as Node)) {
                setShowCancelMenu(false);
            }
        };
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setShowCancelMenu(false);
        };
        document.addEventListener('mousedown', onPointerDown);
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('mousedown', onPointerDown);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [showCancelMenu]);

    const handleCancelInstall = async (deleteFiles: boolean, clearCache: boolean) => {
        const jobId = activeTask?.jobId;
        if (!jobId) {
            toast.error(t('dialogs.installServer.cancelNoJob', 'No active installation job found to cancel.'), { id: 'cancel-install' });
            return;
        }
        try {
            setIsCancelling(true);
            setShowCancelMenu(false);
            toast.loading(t('dialogs.installServer.cancelling', 'Cancelling installation...'), { id: 'cancel-install' });
            const { cancelInstallation } = await import('../../utils/tauri');
            await cancelInstallation(jobId, deleteFiles, clearCache);
            removeInstall(jobId);
            toast.success(t('dialogs.installServer.cancelSuccess', 'Installation cancelled successfully.'), { id: 'cancel-install' });
            setIsCancelling(false);
            if (deleteFiles) {
                setStep(1);
            } else {
                onClose();
            }
        } catch (e) {
            toast.error(t('dialogs.installServer.cancelFailed', { defaultValue: 'Failed to cancel: {{error}}', error: String(e) }), { id: 'cancel-install' });
            setIsCancelling(false);
        }
    };

    const handleInstall = async () => {
        setDraftSetup(null); // Clear draft since we're installing
        toast.dismiss(`install-toast-${formData.installPath}`);
        const jobId = startInstall(formData.installPath, formData.name, formData.mapName, formData.serverType);
        setViewingPath(jobId);
        setStep(4);
        try {
            const server = await installServer({ ...formData, jobId });

            // If it is a modded map, auto-inject launch arguments (never for official maps)
            const officialDynamicIds = officialMaps.filter(m => m.category !== 'upcoming').map(m => m.id);
            if (!isOfficialMap(formData.mapName, officialDynamicIds)) {
                const moddedPreset = getModdedMapByMapArg(formData.mapName, 'ASA');
                if (moddedPreset?.mapModId) {
                    const newCustomArgs = buildLaunchArgs(moddedPreset, '');
                    try {
                        await updateServerSettings({
                            serverId: server.id,
                            customArgs: newCustomArgs
                        });
                        server.config.customArgs = newCustomArgs;
                        server.config.custom_args = newCustomArgs;
                    } catch (err) {
                        console.error('Failed to auto-configure modded map launch args:', err);
                    }
                }
            }

            addServer(server);
        } catch (error) {
            if (useInstallStore.getState().retiredJobIds[jobId] || /installation cancelled/i.test(String(error))) {
                return;
            }
            console.error('Installation failed:', error);
            toast.error(`${t('dialogs.installServer.installationFailed')}: ${error}`, {
                id: `install-toast-${jobId}`
            });
        }
    };

    const handleMinimize = () => {
        if (!isInstalling) {
            // Save state as draft
            setDraftSetup({ step, formData, baseDir });
        }
        onClose();
        setViewingPath(null);
    };

    const handleClose = () => {
        if (!isInstalling) {
            setDraftSetup(null); // Clear draft
        }
        onClose();
        setViewingPath(null);
    };

    const canProceed = () => {
        if (step === 1) return !!formData.mapName;
        if (step === 2) return formData.name.trim().length > 0 && baseDir.trim().length > 0 && formData.installPath.length > 0 && !folderNameError;
        if (step === 3) return formData.gamePort > 0 && formData.queryPort > 0 && formData.rconPort > 0;
        return true;
    };

    const nextStep = () => {
        setStepDirection('forward');
        if (step < 4) setStep(step + 1);
        else handleInstall();
    };

    const prevStep = () => {
        setStepDirection('backward');
        if (step > 1) setStep(step - 1);
        else handleClose();
    };

    const dialogContent = (
        <div
            className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-[100] p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-dialog-title"
            aria-describedby="install-dialog-description"
        >
            <div
                ref={dialogRef}
                className="bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
            >
                {/* Header with Steps - Fixed at top */}
                <div className="relative flex-shrink-0 flex flex-col border-b border-[var(--border)] bg-[var(--bg-deep)]">
                    {/* Top Actions Bar */}
                    <div className="flex justify-between items-center px-5 pt-4 pb-3 gap-4">
                        <div className="flex items-center gap-3.5 min-w-0">
                            <div className="w-10 h-10 rounded-lg bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center shrink-0 text-sky-400">
                                <Server className="w-5 h-5" strokeWidth={1.5} />
                            </div>
                            <div className="min-w-0">
                                <h2 id="install-dialog-title" className="text-base sm:text-lg font-semibold text-[var(--text-primary)] truncate">
                                    {t('dialogs.installServer.title', 'Deploy new server')}
                                </h2>
                                <p id="install-dialog-description" className="text-xs text-[var(--text-secondary)] truncate">
                                    {t('dialogs.installServer.subtitle', { map: selectedMap.name, desc: selectedMap.description })}
                                </p>
                            </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                            <button
                                type="button"
                                onClick={handleMinimize}
                                className="px-3 h-8 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-sky-400 border border-[var(--border)] rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
                                aria-label={t('dialogs.installServer.minimizeAria', 'Minimize installation')}
                                title={t('dialogs.installServer.minimize', 'Minimize to background')}
                            >
                                <Minus className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span className="text-xs font-medium">{t('dialogs.installServer.minimizeBtn', 'Minimize')}</span>
                            </button>
                            {!isInstalling && (
                                <button
                                    type="button"
                                    onClick={handleClose}
                                    className="p-1.5 bg-[var(--surface)] hover:bg-red-500/15 text-[var(--text-muted)] hover:text-red-400 border border-[var(--border)] hover:border-red-500/30 rounded-lg transition-colors cursor-pointer"
                                    aria-label={t('dialogs.installServer.closeAria', 'Close dialog')}
                                >
                                    <X className="w-4 h-4" strokeWidth={1.5} />
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Step Indicators */}
                    {!isInstalling && (
                        <div className="flex justify-center px-4 pb-3">
                            <div className="bg-[var(--surface)] rounded-lg p-1 flex gap-1 border border-[var(--border)]">
                                {STEPS.map((s) => {
                                    const Icon = s.icon;
                                    const isActive = step === s.id;
                                    const isCompleted = step > s.id;
                                    return (
                                        <button
                                            key={s.id}
                                            type="button"
                                            onClick={() => {
                                                if (s.id < step) {
                                                    setStepDirection('backward');
                                                    setStep(s.id);
                                                }
                                            }}
                                            disabled={s.id > step}
                                            aria-label={`${s.title} - ${isCompleted ? t('dialogs.installServer.stepCompleted', 'Completed') : isActive ? t('dialogs.installServer.stepCurrent', 'Current step') : t('dialogs.installServer.stepUnavailable', 'Not yet available')}`}
                                            aria-current={isActive ? 'step' : undefined}
                                            className={`flex items-center gap-2 px-3 py-1.5 rounded-md transition-colors ${isActive
                                                ? 'bg-sky-500/15 text-sky-400 border border-sky-500/30'
                                                : isCompleted
                                                    ? 'text-[#4cc38a] hover:bg-[var(--surface-hover)] cursor-pointer'
                                                    : 'text-[var(--text-muted)]'
                                                }`}
                                        >
                                            <div className={`w-6 h-6 rounded flex items-center justify-center ${isActive
                                                ? 'bg-sky-500/20 text-sky-400'
                                                : isCompleted
                                                    ? 'bg-[#30a46c]/15 text-[#4cc38a]'
                                                    : 'bg-[var(--bg-deep)] text-[var(--text-muted)]'
                                                }`}>
                                                {isCompleted ? (
                                                    <CheckCircle className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                ) : (
                                                    <Icon className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                )}
                                            </div>
                                            <div className="hidden md:block text-left">
                                                <div className="text-xs font-medium leading-tight">{s.title}</div>
                                                <div className="text-[11px] opacity-75">{s.description}</div>
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>

                {/* Content Area - Scrollable */}
                <div className="flex-1 overflow-y-auto min-h-0 custom-scrollbar bg-[var(--surface)]">
                    <div
                        className={`p-4 sm:p-6 ${stepDirection === 'forward' ? 'animate-slide-in-right' : 'animate-slide-in-left'
                            }`}
                        key={step}
                    >
                        {/* Screen reader announcement for progress */}
                        {progress && (
                            <div role="status" aria-live="polite" className="sr-only">
                                {progress.isComplete
                                    ? `${t('dialogs.installServer.success')}`
                                    : progress.isError
                                        ? `${t('dialogs.installServer.installationFailed')}: ${progress.message}`
                                        : progress.progress === null
                                            ? `${t('dialogs.installServer.installing')}: ${progress.message}`
                                            : `${t('dialogs.installServer.installing')}: ${Math.round(progress.progress)}% - ${progress.message}`
                                }
                            </div>
                        )}
                        {/* Step 1: Map Selection */}
                        {step === 1 && !isInstalling && (
                            <div className="space-y-6">
                                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                                    <div>
                                        <h3 className="text-lg font-semibold text-[var(--text-primary)]">{t('dialogs.installServer.chooseMap', 'Choose map')}</h3>
                                        <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('dialogs.installServer.chooseMapDesc', 'Select the world you want to host')}</p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => syncOfficialMaps(true)}
                                        disabled={isSyncingOfficialMaps}
                                        className="self-start sm:self-auto inline-flex items-center gap-2 px-3 h-8 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-xs font-medium text-sky-400 transition-colors cursor-pointer disabled:opacity-50"
                                        title={t('dialogs.installServer.syncOfficialMapsTooltip', 'Check Steam for newly released official ASA maps and artwork')}
                                    >
                                        <RefreshCw className={`w-3.5 h-3.5 ${isSyncingOfficialMaps ? 'animate-spin' : ''}`} strokeWidth={1.5} />
                                        <span>{isSyncingOfficialMaps ? t('dialogs.installServer.syncingMaps', 'Syncing...') : t('dialogs.installServer.syncOfficialMaps', 'Sync official maps')}</span>
                                    </button>
                                </div>

                                {/* Released Official Maps */}
                                <div>
                                    <h4 className="text-xs font-semibold text-[var(--text-secondary)] mb-2.5 flex items-center gap-2 tabular-nums">
                                        <span className="w-2 h-2 bg-sky-500 rounded-full" />
                                        {t('dialogs.installServer.officialMaps', 'Official maps')}
                                        <span className="text-xs font-normal text-[var(--text-muted)]">({MAPS_ASA.released.length})</span>
                                    </h4>
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                        {MAPS_ASA.released.map((map) => (
                                            <button
                                                key={map.id}
                                                type="button"
                                                onClick={() => setFormData({ ...formData, mapName: map.id })}
                                                className={`rounded-lg border transition-colors text-left relative group overflow-hidden cursor-pointer ${formData.mapName === map.id
                                                    ? 'border-sky-500 ring-2 ring-sky-500/30 z-10'
                                                    : 'border-[var(--border)] hover:border-[var(--border-hover)]'
                                                    }`}
                                                style={{ minHeight: '132px' }}
                                            >
                                                <img
                                                    src={map.image}
                                                    alt={map.name}
                                                    onError={(e) => {
                                                        if (map.fallbackImage && e.currentTarget.src !== map.fallbackImage) {
                                                            e.currentTarget.src = map.fallbackImage;
                                                        }
                                                    }}
                                                    className="absolute inset-0 w-full h-full object-cover"
                                                />
                                                <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent" />
                                                <div className="absolute top-2 right-2 flex items-center gap-1">
                                                    {map.isNewRelease && (
                                                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#30a46c] text-slate-950 font-semibold">
                                                            {t('dialogs.installServer.badgeNew', 'New')}
                                                        </span>
                                                    )}
                                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/70 text-slate-200 font-medium">{map.size}</span>
                                                </div>
                                                {formData.mapName === map.id && (
                                                    <div className="absolute top-2 left-2 bg-black/60 rounded-full p-0.5 border border-sky-400">
                                                        <CheckCircle className="w-4 h-4 text-sky-400" strokeWidth={2} />
                                                    </div>
                                                )}
                                                <div className="absolute bottom-0 left-0 right-0 p-2.5">
                                                    <div className="font-semibold text-white text-sm truncate">{map.name}</div>
                                                    <div className="text-[11px] text-slate-300 mt-0.5 truncate">{map.description}</div>
                                                </div>
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {/* DLC Maps */}
                                <div>
                                    <h4 className="text-xs font-semibold text-[var(--text-secondary)] mb-2.5 flex items-center gap-2 tabular-nums">
                                        <span className="w-2 h-2 bg-sky-400 rounded-full" />
                                        {t('dialogs.installServer.dlcMaps', 'Official DLC expansions')}
                                        <span className="text-xs font-normal text-[var(--text-muted)]">({MAPS_ASA.dlc.length})</span>
                                    </h4>
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                        {MAPS_ASA.dlc.map((map) => (
                                            <button
                                                key={map.id}
                                                type="button"
                                                onClick={() => setFormData({ ...formData, mapName: map.id })}
                                                className={`rounded-lg border transition-colors text-left relative group overflow-hidden cursor-pointer ${formData.mapName === map.id
                                                    ? 'border-sky-500 ring-2 ring-sky-500/30 z-10'
                                                    : 'border-[var(--border)] hover:border-[var(--border-hover)]'
                                                    }`}
                                                style={{ minHeight: '132px' }}
                                            >
                                                <img
                                                    src={map.image}
                                                    alt={map.name}
                                                    onError={(e) => {
                                                        if (map.fallbackImage && e.currentTarget.src !== map.fallbackImage) {
                                                            e.currentTarget.src = map.fallbackImage;
                                                        }
                                                    }}
                                                    className="absolute inset-0 w-full h-full object-cover"
                                                />
                                                <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent" />
                                                <div className="absolute top-2 right-2 flex items-center gap-1">
                                                    {map.isNewRelease && (
                                                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#30a46c] text-slate-950 font-semibold">
                                                            {t('dialogs.installServer.badgeNew', 'New')}
                                                        </span>
                                                    )}
                                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/70 text-sky-300 font-medium border border-sky-500/30">{t('dialogs.installServer.badgeDlc', 'DLC')}</span>
                                                </div>
                                                {formData.mapName === map.id && (
                                                    <div className="absolute top-2 left-2 bg-black/60 rounded-full p-0.5 border border-sky-400">
                                                        <CheckCircle className="w-4 h-4 text-sky-400" strokeWidth={2} />
                                                    </div>
                                                )}
                                                <div className="absolute bottom-0 left-0 right-0 p-2.5">
                                                    <div className="font-semibold text-white text-sm truncate">{map.name}</div>
                                                    <div className="text-[11px] text-slate-300 mt-0.5 truncate">{map.description}</div>
                                                </div>
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {/* Premium Mod Maps */}
                                <div>
                                    <h4 className="text-xs font-semibold text-[var(--text-secondary)] mb-2.5 flex items-center gap-2">
                                        <span className="w-2 h-2 bg-amber-400 rounded-full" />
                                        {t('dialogs.installServer.premiumMaps', 'Premium mod maps')}
                                    </h4>
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                        {MAPS_ASA.premiumMods.map((map) => (
                                            <button
                                                key={map.id}
                                                type="button"
                                                onClick={() => setFormData({ ...formData, mapName: map.id })}
                                                className={`rounded-lg border transition-colors text-left relative group overflow-hidden cursor-pointer ${formData.mapName === map.id
                                                    ? 'border-sky-500 ring-2 ring-sky-500/30 z-10'
                                                    : 'border-[var(--border)] hover:border-[var(--border-hover)]'
                                                    }`}
                                                style={{ minHeight: '132px' }}
                                            >
                                                <img src={map.image} alt={map.name} className="absolute inset-0 w-full h-full object-cover" />
                                                <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent" />
                                                <div className="absolute top-2 right-2">
                                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/70 text-amber-300 font-medium border border-amber-500/30">{t('dialogs.installServer.badgeMod', 'Mod')}</span>
                                                </div>
                                                {formData.mapName === map.id && (
                                                    <div className="absolute top-2 left-2 bg-black/60 rounded-full p-0.5 border border-sky-400">
                                                        <CheckCircle className="w-4 h-4 text-sky-400" strokeWidth={2} />
                                                    </div>
                                                )}
                                                <div className="absolute bottom-0 left-0 right-0 p-2.5">
                                                    <div className="font-semibold text-white text-sm truncate">{map.name}</div>
                                                    <div className="text-[11px] text-slate-300 mt-0.5 truncate">{map.description}</div>
                                                </div>
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {/* Modded Expansion Maps */}
                                <div>
                                    <h4 className="text-xs font-semibold text-[var(--text-secondary)] mb-2.5 flex items-center gap-2">
                                        <span className="w-2 h-2 bg-[#4cc38a] rounded-full" />
                                        {t('dialogs.installServer.moddedMaps', 'Modded expansion maps')}
                                    </h4>
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                        {MAPS_ASA.moddedMaps.map((map) => (
                                            <button
                                                key={map.id}
                                                type="button"
                                                onClick={() => setFormData({ ...formData, mapName: map.id })}
                                                className={`rounded-lg border transition-colors text-left relative group overflow-hidden cursor-pointer ${formData.mapName === map.id
                                                    ? 'border-sky-500 ring-2 ring-sky-500/30 z-10'
                                                    : 'border-[var(--border)] hover:border-[var(--border-hover)]'
                                                    }`}
                                                style={{ minHeight: '132px' }}
                                            >
                                                <img src={map.image} alt={map.name} className="absolute inset-0 w-full h-full object-cover" />
                                                <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent" />
                                                <div className="absolute top-2 right-2">
                                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/70 text-[#4cc38a] font-medium border border-[#30a46c]/30">{t('dialogs.installServer.badgeModded', 'Modded')}</span>
                                                </div>
                                                {formData.mapName === map.id && (
                                                    <div className="absolute top-2 left-2 bg-black/60 rounded-full p-0.5 border border-sky-400">
                                                        <CheckCircle className="w-4 h-4 text-sky-400" strokeWidth={2} />
                                                    </div>
                                                )}
                                                <div className="absolute bottom-0 left-0 right-0 p-2.5">
                                                    <div className="font-semibold text-white text-sm truncate">{map.name}</div>
                                                    {(map as any).author && (
                                                        <div className="text-[10px] text-amber-300 font-medium">
                                                            {t('dialogs.installServer.byAuthor', { defaultValue: 'By {{author}}', author: (map as any).author })}
                                                        </div>
                                                    )}
                                                    <div className="text-[11px] text-slate-300 mt-0.5 line-clamp-1">{map.description}</div>
                                                </div>
                                            </button>
                                        ))}
                                    </div>
                                    <p className="mt-2 text-xs text-[#4cc38a] flex items-center gap-1.5 font-medium">
                                        <Check className="w-3.5 h-3.5" strokeWidth={2} />
                                        <span>{t('dialogs.installServer.moddedMapSuccess', 'Launch configuration will be set automatically')}</span>
                                    </p>
                                </div>

                                {/* Upcoming Maps */}
                                <div>
                                    <h4 className="text-xs font-semibold text-[var(--text-secondary)] mb-2.5 flex items-center gap-2">
                                        <span className="w-2 h-2 bg-[#e5933a] rounded-full" />
                                        {t('dialogs.installServer.upcomingMaps', 'Coming soon')}
                                    </h4>
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                        {MAPS_ASA.upcoming.map((map) => (
                                            <div
                                                key={map.id}
                                                className="rounded-lg border border-[var(--border)] text-left relative overflow-hidden opacity-60 cursor-not-allowed"
                                                style={{ minHeight: '132px' }}
                                            >
                                                <img src={map.image} alt={map.name} className="absolute inset-0 w-full h-full object-cover grayscale" />
                                                <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/60 to-black/30" />
                                                <div className="absolute top-2 right-2">
                                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/70 text-[#e5933a] font-medium">{t('dialogs.installServer.badgeSoon', 'Soon')}</span>
                                                </div>
                                                <div className="absolute bottom-0 left-0 right-0 p-2.5">
                                                    <div className="font-semibold text-slate-200 text-sm">{map.name}</div>
                                                    <div className="text-[11px] text-slate-400 mt-0.5">{map.description}</div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                {/* Custom Map Option */}
                                <div className="bg-[var(--bg-deep)] rounded-lg p-3.5 border border-[var(--border)]">
                                    <div className="flex items-center gap-3">
                                        <div className="w-9 h-9 rounded-md bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center shrink-0">
                                            <Settings className="w-4 h-4 text-[var(--text-secondary)]" strokeWidth={1.5} />
                                        </div>
                                        <div className="flex-1">
                                            <div className="text-xs font-medium text-[var(--text-primary)]">{t('dialogs.installServer.customMap', 'Custom map')}</div>
                                            <input
                                                type="text"
                                                placeholder={t('dialogs.installServer.enterMapName', 'Enter map ID (e.g. MyCustomMap_WP)')}
                                                className="mt-1 w-full bg-transparent border-none text-[var(--text-primary)] text-xs font-mono focus:outline-none placeholder-[var(--text-muted)]"
                                                onChange={(e) => e.target.value && setFormData({ ...formData, mapName: e.target.value })}
                                            />
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Step 2: Server Details */}
                        {step === 2 && !isInstalling && (
                            <div className="space-y-5 max-w-lg mx-auto">
                                <div className="text-center mb-4">
                                    <h3 className="text-lg font-semibold text-[var(--text-primary)]">{t('dialogs.installServer.serverDetails', 'Server details')}</h3>
                                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('dialogs.installServer.serverDetailsDesc', 'Profile name and installation folder')}</p>
                                </div>

                                <div className="space-y-4">
                                    <div>
                                        <label className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                            <Server className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                                            {t('dialogs.installServer.serverName', 'Server profile name')}
                                        </label>
                                        <input
                                            type="text"
                                            value={formData.name}
                                            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                            className="w-full px-3.5 h-10 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-sky-400 font-mono text-sm focus:outline-none focus:border-sky-500 transition-colors"
                                            placeholder="server1"
                                        />
                                        <p className="text-xs text-[var(--text-muted)] mt-1">{t('dialogs.installServer.profileNameHint', 'Unique profile name for this server (e.g. server1, Aberration_PVP).')}</p>
                                    </div>

                                    <div>
                                        <label className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                            <Globe className="w-3.5 h-3.5 text-[#4cc38a]" strokeWidth={1.5} />
                                            {t('dialogs.installServer.sessionName')}
                                            <span className="text-xs text-[#4cc38a] font-normal">{t('dialogs.installServer.publicVisibility')}</span>
                                        </label>
                                        <input
                                            type="text"
                                            value={formData.sessionName ?? ''}
                                            onChange={(e) => setFormData({ ...formData, sessionName: e.target.value })}
                                            className="w-full px-3.5 h-10 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] text-sm focus:outline-none focus:border-sky-500 transition-colors"
                                            placeholder={t('dialogs.installServer.sessionNamePlaceholder', 'My ASA Server')}
                                        />
                                        <p className="text-xs text-[var(--text-muted)] mt-1">{t('dialogs.installServer.sessionNameDesc')}</p>
                                    </div>

                                    <div>
                                        <label className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                            <HardDrive className="w-3.5 h-3.5" strokeWidth={1.5} />
                                            {t('dialogs.installServer.baseFolder')}
                                        </label>
                                        <div className="flex gap-2">
                                            <input
                                                type="text"
                                                value={baseDir}
                                                onChange={(e) => setBaseDir(e.target.value)}
                                                className="flex-1 px-3.5 h-10 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] font-mono text-xs focus:outline-none focus:border-sky-500 transition-colors"
                                                placeholder={isWindowsOS() ? "C:\\ARKServers" : "~/ASA-SERVERS"}
                                            />
                                            <button
                                                type="button"
                                                onClick={handleSelectFolder}
                                                className="px-3.5 h-10 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] rounded-lg transition-colors cursor-pointer"
                                                title={t('dialogs.installServer.selectBaseFolder', 'Select base folder')}
                                            >
                                                <Folder className="w-4 h-4 text-[var(--text-primary)]" strokeWidth={1.5} />
                                            </button>
                                        </div>
                                    </div>

                                    <div>
                                        <label className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                            <span className="flex items-center gap-2">
                                                <Folder className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                                                {t('dialogs.installServer.folderName', 'Server folder name')}
                                            </span>
                                            {folderManuallyEdited && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setFolderManuallyEdited(false);
                                                        setFolderName(deriveDefaultFolderName(formData.name));
                                                    }}
                                                    className="text-xs text-sky-400 hover:underline cursor-pointer"
                                                >
                                                    {t('dialogs.installServer.syncFromProfile', 'Sync with profile name')}
                                                </button>
                                            )}
                                        </label>
                                        <input
                                            type="text"
                                            value={folderName}
                                            onChange={(e) => {
                                                setFolderManuallyEdited(true);
                                                setFolderName(sanitizeFolderNameInput(e.target.value));
                                            }}
                                            className={`w-full px-3.5 h-10 bg-[var(--bg-deep)] border rounded-lg text-sky-300 font-mono text-xs focus:outline-none transition-colors ${
                                                folderNameError
                                                    ? 'border-red-500/60 focus:border-red-500'
                                                    : 'border-[var(--border)] focus:border-sky-500'
                                            }`}
                                            placeholder="server1"
                                        />
                                        {folderNameError && (
                                            <p className="text-xs text-red-400 mt-1">{folderNameError}</p>
                                        )}

                                        {/* Path Preview */}
                                        <div className="mt-2 p-2.5 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)] flex items-start gap-2">
                                            <div className="text-xs font-mono text-[var(--text-secondary)] break-all">
                                                {t('dialogs.installServer.willInstallTo')} <span className="text-[#4cc38a]">{formData.installPath}</span>
                                            </div>
                                        </div>
                                        <p className="text-xs text-[var(--text-muted)] mt-1.5">
                                            {t('dialogs.installServer.uniqueFolder')}
                                        </p>
                                    </div>

                                    {/* PvE/PvP Toggle */}
                                    <div>
                                        <label className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)] mb-2">
                                            <Shield className="w-3.5 h-3.5" strokeWidth={1.5} />
                                            {t('dialogs.installServer.gameMode')}
                                        </label>
                                        <div className="flex gap-2.5">
                                            <button
                                                type="button"
                                                onClick={() => setFormData({ ...formData, pveMode: true })}
                                                className={`flex-1 flex items-center justify-center gap-2.5 px-3.5 py-3 rounded-lg border transition-colors cursor-pointer ${formData.pveMode !== false
                                                    ? 'bg-[#30a46c]/15 border-[#30a46c]/50 text-[#4cc38a]'
                                                    : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)]'
                                                    }`}
                                            >
                                                <Shield className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                                <div className="text-left">
                                                    <div className="font-semibold text-xs">{t('dialogs.installServer.pve')}</div>
                                                    <div className="text-[11px] opacity-75">{t('dialogs.installServer.pveDesc')}</div>
                                                </div>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setFormData({ ...formData, pveMode: false })}
                                                className={`flex-1 flex items-center justify-center gap-2.5 px-3.5 py-3 rounded-lg border transition-colors cursor-pointer ${formData.pveMode === false
                                                    ? 'bg-red-500/15 border-red-500/50 text-red-400'
                                                    : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)]'
                                                    }`}
                                            >
                                                <Zap className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                                <div className="text-left">
                                                    <div className="font-semibold text-xs">{t('dialogs.installServer.pvp')}</div>
                                                    <div className="text-[11px] opacity-75">{t('dialogs.installServer.pvpDesc')}</div>
                                                </div>
                                            </button>
                                        </div>
                                    </div>

                                    {/* Crossplay Toggle */}
                                    <div>
                                        <label className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)] mb-2">
                                            <Globe className="w-3.5 h-3.5" strokeWidth={1.5} />
                                            {t('dialogs.installServer.crossplay')}
                                        </label>
                                        <div className="flex gap-2.5">
                                            <button
                                                type="button"
                                                onClick={() => setFormData({ ...formData, crossplay: false })}
                                                className={`flex-1 flex items-center justify-center gap-2.5 px-3.5 py-3 rounded-lg border transition-colors cursor-pointer ${formData.crossplay !== true
                                                    ? 'bg-sky-500/15 border-sky-500/50 text-sky-400'
                                                    : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)]'
                                                    }`}
                                            >
                                                <Server className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                                <div className="text-left">
                                                    <div className="font-semibold text-xs">{t('dialogs.installServer.pcOnly')}</div>
                                                    <div className="text-[11px] opacity-75">{t('dialogs.installServer.pcOnlyDesc')}</div>
                                                </div>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setFormData({ ...formData, crossplay: true })}
                                                className={`flex-1 flex items-center justify-center gap-2.5 px-3.5 py-3 rounded-lg border transition-colors cursor-pointer ${formData.crossplay === true
                                                    ? 'bg-sky-500/15 border-sky-500/50 text-sky-400'
                                                    : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)]'
                                                    }`}
                                            >
                                                <Globe className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                                <div className="text-left">
                                                    <div className="font-semibold text-xs">{t('dialogs.installServer.crossplay')}</div>
                                                    <div className="text-[11px] opacity-75">{t('dialogs.installServer.crossplayDesc')}</div>
                                                </div>
                                            </button>
                                        </div>
                                        <p className="text-xs text-[var(--text-muted)] mt-1.5">
                                            {t('dialogs.installServer.crossplayInfo')}
                                        </p>
                                    </div>

                                    {/* Max Players */}
                                    <div>
                                        <label className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                            <Users className="w-3.5 h-3.5 text-[#4cc38a]" strokeWidth={1.5} />
                                            {t('dialogs.installServer.maxPlayers', 'Max players')}
                                        </label>
                                        <NumberInput
                                            integer
                                            value={formData.maxPlayers ?? 70}
                                            onValueChange={(n) => setFormData({ ...formData, maxPlayers: n })}
                                            className="w-full px-3.5 h-10 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] text-sm focus:outline-none focus:border-sky-500 transition-colors font-mono tabular-nums"
                                            placeholder="70"
                                            min={1}
                                            max={250}
                                        />
                                        <p className="text-xs text-[var(--text-muted)] mt-1">{t('dialogs.installServer.maxPlayersDesc', 'Maximum number of players allowed on the server')}</p>
                                    </div>

                                    {/* Admin Password */}
                                    <div>
                                        <label className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                            <Key className="w-3.5 h-3.5 text-[#e5933a]" strokeWidth={1.5} />
                                            {t('dialogs.installServer.adminPassword', 'Admin password')}
                                        </label>
                                        <input
                                            type="password"
                                            value={formData.adminPassword ?? ''}
                                            onChange={(e) => setFormData({ ...formData, adminPassword: e.target.value })}
                                            className="w-full px-3.5 h-10 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] text-sm focus:outline-none focus:border-sky-500 transition-colors font-mono"
                                            placeholder="admin123"
                                        />
                                        <p className="text-xs text-[var(--text-muted)] mt-1">{t('dialogs.installServer.adminPasswordDesc', 'Password used to gain admin rights on the server (default: admin123)')}</p>
                                    </div>

                                    {/* Server Password */}
                                    <div>
                                        <label className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                            <Lock className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                                            {t('dialogs.installServer.serverPassword', 'Server password')}
                                            <span className="text-xs text-[var(--text-muted)] font-normal ml-1">({t('common.optional', 'Optional')})</span>
                                        </label>
                                        <input
                                            type="password"
                                            value={formData.serverPassword ?? ''}
                                            onChange={(e) => setFormData({ ...formData, serverPassword: e.target.value })}
                                            className="w-full px-3.5 h-10 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] text-sm focus:outline-none focus:border-sky-500 transition-colors font-mono"
                                            placeholder={t('dialogs.installServer.serverPasswordPlaceholder', 'Leave empty for public access')}
                                        />
                                        <p className="text-xs text-[var(--text-muted)] mt-1">{t('dialogs.installServer.serverPasswordDesc', 'Password required for players to join the server')}</p>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Step 3: Network Configuration */}
                        {step === 3 && !isInstalling && (
                            <div className="space-y-5 max-w-lg mx-auto">
                                <div className="text-center mb-4 flex flex-col items-center">
                                    <h3 className="text-lg font-semibold text-[var(--text-primary)]">{t('dialogs.installServer.networkConfig', 'Network config')}</h3>
                                    <p className="text-xs text-[var(--text-secondary)] mt-0.5 mb-3">{t('dialogs.installServer.configurePorts', 'Configure ports')}</p>
                                    <button
                                        type="button"
                                        onClick={handleAutoAllocatePorts}
                                        className="inline-flex items-center gap-1.5 px-3.5 h-8 bg-sky-500/15 hover:bg-sky-500/25 text-sky-400 border border-sky-500/30 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                                    >
                                        <Wand2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        <span>{t('dialogs.installServer.autoAllocate', 'Auto-allocate free ports')}</span>
                                    </button>
                                </div>

                                <div className="grid grid-cols-1 gap-3">
                                    <div className="bg-[var(--bg-deep)] rounded-lg p-3.5 border border-[var(--border)]">
                                        <div className="flex items-center justify-between gap-3">
                                            <div className="flex items-center gap-3">
                                                <div className="w-9 h-9 rounded-md bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center shrink-0">
                                                    <Zap className="w-4 h-4 text-[#4cc38a]" strokeWidth={1.5} />
                                                </div>
                                                <div>
                                                    <div className="text-xs font-medium text-[var(--text-primary)]">{t('dialogs.installServer.gamePort')}</div>
                                                    <div className="text-[11px] text-[var(--text-muted)]">{t('dialogs.installServer.gamePortDesc')}</div>
                                                </div>
                                            </div>
                                            <NumberInput
                                                integer
                                                min={1}
                                                max={65535}
                                                value={formData.gamePort}
                                                onValueChange={(n) => setFormData({ ...formData, gamePort: n })}
                                                className="w-24 px-3 h-9 bg-[var(--surface)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] text-center font-mono tabular-nums text-xs focus:outline-none focus:border-sky-500"
                                            />
                                        </div>
                                    </div>

                                    <div className="bg-[var(--bg-deep)] rounded-lg p-3.5 border border-[var(--border)]">
                                        <div className="flex items-center justify-between gap-3">
                                            <div className="flex items-center gap-3">
                                                <div className="w-9 h-9 rounded-md bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center shrink-0">
                                                    <Network className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                                                </div>
                                                <div>
                                                    <div className="text-xs font-medium text-[var(--text-primary)]">{t('dialogs.installServer.queryPort')}</div>
                                                    <div className="text-[11px] text-[var(--text-muted)]">{t('dialogs.installServer.queryPortDesc')}</div>
                                                </div>
                                            </div>
                                            <NumberInput
                                                integer
                                                min={1}
                                                max={65535}
                                                value={formData.queryPort}
                                                onValueChange={(n) => setFormData({ ...formData, queryPort: n })}
                                                className="w-24 px-3 h-9 bg-[var(--surface)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] text-center font-mono tabular-nums text-xs focus:outline-none focus:border-sky-500"
                                            />
                                        </div>
                                    </div>

                                    <div className="bg-[var(--bg-deep)] rounded-lg p-3.5 border border-[var(--border)]">
                                        <div className="flex items-center justify-between gap-3">
                                            <div className="flex items-center gap-3">
                                                <div className="w-9 h-9 rounded-md bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center shrink-0">
                                                    <Shield className="w-4 h-4 text-[#e5933a]" strokeWidth={1.5} />
                                                </div>
                                                <div>
                                                    <div className="text-xs font-medium text-[var(--text-primary)]">{t('dialogs.installServer.rconPort')}</div>
                                                    <div className="text-[11px] text-[var(--text-muted)]">{t('dialogs.installServer.rconPortDesc')}</div>
                                                </div>
                                            </div>
                                            <NumberInput
                                                integer
                                                min={1}
                                                max={65535}
                                                value={formData.rconPort}
                                                onValueChange={(n) => setFormData({ ...formData, rconPort: n })}
                                                className="w-24 px-3 h-9 bg-[var(--surface)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] text-center font-mono tabular-nums text-xs focus:outline-none focus:border-sky-500"
                                            />
                                        </div>
                                    </div>
                                </div>

                                <div className="bg-[#e5933a]/10 border border-[#e5933a]/25 rounded-lg p-3.5 flex items-start gap-2.5">
                                    <AlertCircle className="w-4 h-4 text-[#e5933a] flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                                    <div className="text-xs text-[var(--text-secondary)]">
                                        {t('dialogs.installServer.portsWarning')}
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Step 4: Pre-flight Review */}
                        {step === 4 && !isInstalling && !progress && (() => {
                            const hasDuplicatePorts = formData.gamePort === formData.queryPort || formData.gamePort === formData.rconPort || formData.queryPort === formData.rconPort;
                            const hasPrivilegedPorts = formData.gamePort < 1024 || formData.queryPort < 1024 || formData.rconPort < 1024;
                            const weakPassword = (formData.adminPassword ?? '').length > 0 && (formData.adminPassword ?? '').length < 6;
                            const criticalRam = hardwareSpecs ? hardwareSpecs.ramTotalGb < 16 : false;
                            const samePcRamAdvisory = hardwareSpecs ? hardwareSpecs.ramTotalGb < 32 : false;
                            const lowDiskSpace = hardwareSpecs && hardwareSpecs.destinationTotalGb > 0 ? hardwareSpecs.destinationFreeGb < 65 : false;
                            const hasWarnings = hasDuplicatePorts || hasPrivilegedPorts || weakPassword || criticalRam || lowDiskSpace;

                            return (
                                <div className="space-y-4 max-w-lg mx-auto">
                                    <div>
                                        <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-0.5 flex items-center gap-2"><Download className="w-4 h-4 text-[#4cc38a]" strokeWidth={1.5} />{t('dialogs.installServer.preflight', 'Pre-flight review')}</h3>
                                        <p className="text-xs text-[var(--text-muted)]">{t('dialogs.installServer.preflightDesc', 'Verify every detail before installation begins')}</p>
                                    </div>

                                    {/* Global Status Banner */}
                                    <div className={`flex items-center gap-2.5 p-3 rounded-lg border text-xs font-medium ${hasWarnings
                                            ? 'bg-[#e5933a]/10 border-[#e5933a]/25 text-[#e5933a]'
                                            : 'bg-[#30a46c]/10 border-[#30a46c]/25 text-[#4cc38a]'
                                        }`}>
                                        {hasWarnings ? (
                                            <><AlertTriangle className="w-4 h-4 flex-shrink-0" strokeWidth={1.5} />{t('dialogs.installServer.preflightWarning', 'Some settings need attention - review the warnings below')}</>
                                        ) : (
                                            <><CheckCircle className="w-4 h-4 flex-shrink-0" strokeWidth={1.5} />{t('dialogs.installServer.preflightOk', 'All settings look good - ready to deploy')}</>
                                        )}
                                    </div>

                                    {/* Map Preview Card */}
                                    <div className="relative h-24 rounded-lg overflow-hidden border border-[var(--border)] bg-[var(--bg-deep)]">
                                        {selectedMap.image ? (
                                            <img src={selectedMap.image} alt={selectedMap.name} className="w-full h-full object-cover opacity-65" />
                                        ) : (
                                            <div className="w-full h-full bg-[var(--surface-hover)]" />
                                        )}
                                        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent" />
                                        <div className="absolute bottom-3 left-4">
                                            <p className="text-sm font-semibold text-white">{selectedMap.name}</p>
                                            <p className="text-xs text-slate-300 leading-normal">{selectedMap.description}</p>
                                        </div>
                                        <div className="absolute top-3 right-3">
                                            <span className="p-1.5 rounded-md bg-black/60 border border-white/15 inline-flex text-sky-400">
                                                <Globe className="w-4 h-4" strokeWidth={1.5} />
                                            </span>
                                        </div>
                                    </div>

                                    {/* Section: Identity */}
                                    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-deep)] overflow-hidden">
                                        <div className="flex items-center gap-2 px-3.5 py-2 bg-[var(--surface)] border-b border-[var(--border)]">
                                            <Server className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                                            <span className="text-xs font-medium text-[var(--text-secondary)]">{t('dialogs.installServer.reviewIdentity', 'Identity')}</span>
                                            <Check className="w-3.5 h-3.5 text-[#4cc38a] ml-auto" strokeWidth={1.5} />
                                        </div>
                                        <div className="divide-y divide-[var(--border)]">
                                            {[
                                                { label: t('dialogs.installServer.serverName', 'Server name'), value: formData.name },
                                                { label: t('dialogs.installServer.sessionName', 'Session name'), value: formData.sessionName || formData.name, sub: t('dialogs.installServer.publicVisibility', 'Shown in server browser') },
                                                { label: t('dialogs.installServer.maxPlayers', 'Max players'), value: String(formData.maxPlayers ?? 70) },
                                            ].map(row => (
                                                <div key={row.label} className="flex items-center justify-between px-3.5 py-2">
                                                    <div>
                                                        <span className="text-xs text-[var(--text-muted)]">{row.label}</span>
                                                        {row.sub && <span className="text-[11px] text-[var(--text-muted)] ml-1.5">({row.sub})</span>}
                                                    </div>
                                                    <span className="text-xs font-medium text-[var(--text-primary)] font-mono tabular-nums truncate max-w-[180px]" title={row.value}>{row.value}</span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>

                                    {/* Section: Game Mode */}
                                    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-deep)] overflow-hidden">
                                        <div className="flex items-center gap-2 px-3.5 py-2 bg-[var(--surface)] border-b border-[var(--border)]">
                                            <Settings className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                                            <span className="text-xs font-medium text-[var(--text-secondary)]">{t('dialogs.installServer.reviewGameMode', 'Game mode')}</span>
                                            <Check className="w-3.5 h-3.5 text-[#4cc38a] ml-auto" strokeWidth={1.5} />
                                        </div>
                                        <div className="divide-y divide-[var(--border)]">
                                            <div className="flex items-center justify-between px-3.5 py-2">
                                                <span className="text-xs text-[var(--text-muted)]">{t('dialogs.installServer.gameMode', 'Mode')}</span>
                                                <div className="flex items-center gap-1.5">
                                                    {formData.pveMode !== false ? (
                                                        <Shield className="w-3.5 h-3.5 text-[#4cc38a]" strokeWidth={1.5} />
                                                    ) : (
                                                        <Zap className="w-3.5 h-3.5 text-red-400" strokeWidth={1.5} />
                                                    )}
                                                    <span className="text-xs font-medium text-[var(--text-primary)]">{formData.pveMode !== false ? t('dialogs.installServer.pve', 'PvE') : t('dialogs.installServer.pvp', 'PvP')}</span>
                                                </div>
                                            </div>
                                            <div className="flex items-center justify-between px-3.5 py-2">
                                                <span className="text-xs text-[var(--text-muted)]">{t('dialogs.installServer.crossplay', 'Crossplay')}</span>
                                                <div className="flex items-center gap-1.5">
                                                    {formData.crossplay === true ? (
                                                        <Globe className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                                                    ) : (
                                                        <Server className="w-3.5 h-3.5 text-[var(--text-secondary)]" strokeWidth={1.5} />
                                                    )}
                                                    <span className="text-xs font-medium text-[var(--text-primary)]">{formData.crossplay === true ? t('dialogs.installServer.crossplay', 'Crossplay') : t('dialogs.installServer.pcOnly', 'PC only')}</span>
                                                </div>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Section: Network */}
                                    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-deep)] overflow-hidden">
                                        <div className="flex items-center gap-2 px-3.5 py-2 bg-[var(--surface)] border-b border-[var(--border)]">
                                            <Network className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                                            <span className="text-xs font-medium text-[var(--text-secondary)]">{t('dialogs.installServer.reviewNetwork', 'Network')}</span>
                                            {(hasDuplicatePorts || hasPrivilegedPorts) ? (
                                                <AlertTriangle className="w-3.5 h-3.5 text-[#e5933a] ml-auto" strokeWidth={1.5} />
                                            ) : (
                                                <Check className="w-3.5 h-3.5 text-[#4cc38a] ml-auto" strokeWidth={1.5} />
                                            )}
                                        </div>
                                        <div className="divide-y divide-[var(--border)]">
                                            {[
                                                { label: t('dialogs.installServer.gamePort', 'Game port'), value: formData.gamePort, protocol: 'UDP' },
                                                { label: t('dialogs.installServer.queryPort', 'Query port'), value: formData.queryPort, protocol: 'UDP/TCP' },
                                                { label: t('dialogs.installServer.rconPort', 'RCON port'), value: formData.rconPort, protocol: 'TCP' },
                                            ].map(row => (
                                                <div key={row.label} className="flex items-center justify-between px-3.5 py-2">
                                                    <span className="text-xs text-[var(--text-muted)]">{row.label}</span>
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-[11px] font-mono text-[var(--text-muted)]">{row.protocol}</span>
                                                        <span className="text-xs font-semibold text-[var(--text-primary)] font-mono tabular-nums">{row.value}</span>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                        {hasDuplicatePorts && (
                                            <div className="flex items-start gap-2 px-3.5 py-2 bg-red-500/10 border-t border-red-500/20">
                                                <AlertCircle className="w-3.5 h-3.5 text-red-400 flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                                                <span className="text-[11px] text-red-400">{t('dialogs.installServer.portCollision', 'Port collision detected - game, query, and RCON ports must be unique')}</span>
                                            </div>
                                        )}
                                        {hasPrivilegedPorts && (
                                            <div className="flex items-start gap-2 px-3.5 py-2 bg-[#e5933a]/10 border-t border-[#e5933a]/20">
                                                <AlertTriangle className="w-3.5 h-3.5 text-[#e5933a] flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                                                <span className="text-[11px] text-[#e5933a]">{t('dialogs.installServer.privilegedPorts', 'Ports below 1024 are privileged and may require administrator access')}</span>
                                            </div>
                                        )}
                                    </div>

                                    {/* Section: Security */}
                                    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-deep)] overflow-hidden">
                                        <div className="flex items-center gap-2 px-3.5 py-2 bg-[var(--surface)] border-b border-[var(--border)]">
                                            <Shield className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                                            <span className="text-xs font-medium text-[var(--text-secondary)]">{t('dialogs.installServer.reviewSecurity', 'Security')}</span>
                                            {weakPassword ? (
                                                <AlertTriangle className="w-3.5 h-3.5 text-[#e5933a] ml-auto" strokeWidth={1.5} />
                                            ) : (
                                                <Check className="w-3.5 h-3.5 text-[#4cc38a] ml-auto" strokeWidth={1.5} />
                                            )}
                                        </div>
                                        <div className="divide-y divide-[var(--border)]">
                                            <div className="flex items-center justify-between px-3.5 py-2">
                                                <span className="text-xs text-[var(--text-muted)]">{t('dialogs.installServer.adminPassword', 'Admin password')}</span>
                                                <span className="text-xs font-mono text-[var(--text-primary)]">{'*'.repeat(Math.min((formData.adminPassword ?? '').length, 12)) || 'None'}</span>
                                            </div>
                                            <div className="flex items-center justify-between px-3.5 py-2">
                                                <span className="text-xs text-[var(--text-muted)]">{t('dialogs.installServer.serverPassword', 'Server password')}</span>
                                                <span className="text-xs font-mono text-[var(--text-primary)]">{(formData.serverPassword ?? '').length > 0 ? '*'.repeat(Math.min((formData.serverPassword ?? '').length, 12)) : t('dialogs.installServer.publicAccess', 'Public')}</span>
                                            </div>
                                        </div>
                                        {weakPassword && (
                                            <div className="flex items-start gap-2 px-3.5 py-2 bg-[#e5933a]/10 border-t border-[#e5933a]/20">
                                                <AlertTriangle className="w-3.5 h-3.5 text-[#e5933a] flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                                                <span className="text-[11px] text-[#e5933a]">{t('dialogs.installServer.weakPassword', 'Password is short - use 6+ characters for better security')}</span>
                                            </div>
                                        )}
                                    </div>

                                    {/* Section: Storage */}
                                    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-deep)] overflow-hidden">
                                        <div className="flex items-center gap-2 px-3.5 py-2 bg-[var(--surface)] border-b border-[var(--border)]">
                                            <HardDrive className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                                            <span className="text-xs font-medium text-[var(--text-secondary)]">{t('dialogs.installServer.reviewStorage', 'Storage')}</span>
                                            <Check className="w-3.5 h-3.5 text-[#4cc38a] ml-auto" strokeWidth={1.5} />
                                        </div>
                                        <div className="px-3.5 py-2">
                                            <div className="flex items-center justify-between mb-1">
                                                <span className="text-xs text-[var(--text-muted)]">{t('dialogs.installServer.installPath', 'Install path')}</span>
                                            </div>
                                            <span className="text-[11px] font-mono text-[var(--text-primary)] break-all leading-relaxed" title={formData.installPath}>{formData.installPath}</span>
                                        </div>
                                    </div>

                                    {/* Section: System Readiness */}
                                    {hardwareSpecs && (
                                        <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-deep)] overflow-hidden">
                                            <div className="flex items-center gap-2 px-3.5 py-2 bg-[var(--surface)] border-b border-[var(--border)]">
                                                <Server className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                                                <span className="text-xs font-medium text-[var(--text-secondary)]">
                                                    {t('dialogs.installServer.systemReadiness', 'System & host readiness')}
                                                </span>
                                                {(criticalRam || lowDiskSpace) ? (
                                                    <AlertTriangle className="w-3.5 h-3.5 text-red-400 ml-auto" strokeWidth={1.5} />
                                                ) : samePcRamAdvisory ? (
                                                    <AlertTriangle className="w-3.5 h-3.5 text-[#e5933a] ml-auto" strokeWidth={1.5} />
                                                ) : (
                                                    <Check className="w-3.5 h-3.5 text-[#4cc38a] ml-auto" strokeWidth={1.5} />
                                                )}
                                            </div>
                                            <div className="divide-y divide-[var(--border)]">
                                                <div className="flex items-center justify-between px-3.5 py-2">
                                                    <span className="text-xs text-[var(--text-muted)]">{t('dialogs.installServer.systemMemory', 'System RAM (total / free)')}</span>
                                                    <span className={`text-xs font-mono tabular-nums font-medium ${
                                                        criticalRam ? 'text-red-400' : samePcRamAdvisory ? 'text-[#e5933a]' : 'text-[#4cc38a]'
                                                    }`}>
                                                        {hardwareSpecs.ramTotalGb.toFixed(1)} GB / {hardwareSpecs.ramFreeGb.toFixed(1)} GB
                                                    </span>
                                                </div>
                                                {hardwareSpecs.destinationTotalGb > 0 && (
                                                    <div className="flex items-center justify-between px-3.5 py-2">
                                                        <span className="text-xs text-[var(--text-muted)]">{t('dialogs.installServer.targetDriveFree', 'Target drive free space')}</span>
                                                        <span className={`text-xs font-mono tabular-nums font-medium ${
                                                            lowDiskSpace ? 'text-red-400' : 'text-[#4cc38a]'
                                                        }`}>
                                                            {hardwareSpecs.destinationFreeGb.toFixed(1)} GB / {hardwareSpecs.destinationTotalGb.toFixed(0)} GB
                                                        </span>
                                                    </div>
                                                )}
                                            </div>
                                            {criticalRam && (
                                                <div className="flex items-start gap-2 px-3.5 py-2 bg-red-500/10 border-t border-red-500/20">
                                                    <AlertCircle className="w-3.5 h-3.5 text-red-400 flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                                                    <span className="text-[11px] text-red-400">
                                                        {t('dialogs.installServer.ramBelow16Warning', 'Less than 16 GB RAM detected. An ASA dedicated server needs 16 GB+ on a standalone host (32 GB+ to also play the game on this PC).')}
                                                    </span>
                                                </div>
                                            )}
                                            {!criticalRam && samePcRamAdvisory && (
                                                <div className="flex items-start gap-2 px-3.5 py-2 bg-[#e5933a]/10 border-t border-[#e5933a]/20">
                                                    <AlertTriangle className="w-3.5 h-3.5 text-[#e5933a] flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                                                    <span className="text-[11px] text-[#e5933a]">
                                                        {t('dialogs.installServer.ramSamePcWarning', 'Same-PC host + play notice: 32 GB+ RAM is recommended to run both the ASA dedicated server and game client smoothly.')}
                                                    </span>
                                                </div>
                                            )}
                                            {lowDiskSpace && (
                                                <div className="flex items-start gap-2 px-3.5 py-2 bg-red-500/10 border-t border-red-500/20">
                                                    <AlertCircle className="w-3.5 h-3.5 text-red-400 flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                                                    <span className="text-[11px] text-red-400">
                                                        {t('dialogs.installServer.diskBelow65Warning', 'Target drive has less than 65 GB free. Dedicated server files need ~60+ GB plus world saves and updates.')}
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {/* Download Warning */}
                                    <div className="p-3 bg-[#e5933a]/10 border border-[#e5933a]/20 rounded-lg space-y-1">
                                        <div className="flex items-center gap-2">
                                            <HardDrive className="w-4 h-4 text-[#e5933a] flex-shrink-0" strokeWidth={1.5} />
                                            <span className="text-xs text-[#e5933a] font-medium">{t('dialogs.installServer.downloadWarning', 'SteamCMD will download ~60 GB of server files (AppID 2430930)')}</span>
                                        </div>
                                        <p className="text-xs text-[var(--text-secondary)] pl-6 leading-relaxed">
                                            {t(
                                                'dialogs.installServer.clientReuseNote',
                                                'Steam game client files (AppID 2399830) cannot directly run as the dedicated server. You can migrate a Singleplayer world later via Import Save.'
                                            )}
                                        </p>
                                    </div>
                                </div>
                            );
                        })()}

                        {/* Step 4: Installing */}
                        {(step === 4 || isInstalling) && progress && (
                            <div className="space-y-5 max-w-lg mx-auto">
                                {/* Server Card */}
                                <div className="p-4 rounded-lg border border-[var(--border)] bg-[var(--bg-deep)]">
                                    <div className="flex items-center gap-3.5">
                                        <div className="w-11 h-11 rounded-lg bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center text-sky-400 shrink-0">
                                            <Globe className="w-5 h-5" strokeWidth={1.5} />
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <h4 className="font-semibold text-[var(--text-primary)] text-sm truncate">{formData.name}</h4>
                                            <p className="text-xs text-[var(--text-secondary)] truncate">{selectedMap.name}</p>
                                        </div>
                                    </div>
                                </div>

                                {/* Progress Indicator */}
                                <div className="text-center py-4">
                                    {progress.isComplete ? (
                                        <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-[#30a46c]/15 border border-[#30a46c]/30 mb-3">
                                            <CheckCircle className="w-8 h-8 text-[#4cc38a]" strokeWidth={1.5} />
                                        </div>
                                    ) : progress.isError ? (
                                        <div className="space-y-4">
                                            <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-red-500/15 border border-red-500/30 mb-1">
                                                <AlertCircle className="w-8 h-8 text-red-400" strokeWidth={1.5} />
                                            </div>
                                            <h3 className="text-lg font-semibold text-[var(--text-primary)]">{t('dialogs.installServer.installationFailed', 'Installation failed')}</h3>
                                            <p className="text-red-300 text-xs max-w-md mx-auto bg-red-500/10 border border-red-500/25 rounded-lg p-3">{progress.message}</p>

                                            {/* Recovery Actions */}
                                            <div className="flex flex-wrap justify-center gap-2 pt-1">
                                                <button
                                                    type="button"
                                                    disabled={isRepairingSteamcmd || isClearingCache}
                                                    onClick={() => {
                                                        setRepairFeedback(null);
                                                        removeInstall(activeTask?.jobId || formData.installPath);
                                                        handleInstall();
                                                    }}
                                                    className="flex items-center gap-1.5 px-4 h-9 bg-[#30a46c] hover:bg-[#38b87b] text-slate-950 rounded-lg font-semibold transition-colors text-xs cursor-pointer disabled:opacity-50"
                                                >
                                                    <Zap className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                    {t('dialogs.installServer.tryAgain', 'Try again')}
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={isRepairingSteamcmd || isClearingCache}
                                                    onClick={async () => {
                                                        setIsRepairingSteamcmd(true);
                                                        setRepairFeedback(null);
                                                        try {
                                                            const { repairSteamcmd } = await import('../../utils/tauri');
                                                            toast.loading(t('dialogs.installServer.repairing', 'Repairing SteamCMD...'), { id: 'repair' });
                                                            const repairedDir = await repairSteamcmd(formData.installPath);
                                                            const okText = t('dialogs.installServer.repairedPath', {
                                                                defaultValue: 'SteamCMD repaired at {{path}}. Click Try again to install.',
                                                                path: repairedDir,
                                                            });
                                                            setRepairFeedback({ ok: true, text: okText });
                                                            toast.success(okText, { id: 'repair' });
                                                        } catch (e) {
                                                            const errText = t('dialogs.installServer.repairFailed', { defaultValue: 'Repair failed: {{error}}', error: String(e) });
                                                            setRepairFeedback({ ok: false, text: errText });
                                                            toast.error(errText, { id: 'repair' });
                                                        } finally {
                                                            setIsRepairingSteamcmd(false);
                                                        }
                                                    }}
                                                    className="flex items-center gap-1.5 px-4 h-9 bg-[#e5933a] hover:bg-amber-400 text-slate-950 rounded-lg font-semibold transition-colors text-xs cursor-pointer disabled:opacity-50"
                                                >
                                                    {isRepairingSteamcmd ? (
                                                        <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                                    ) : (
                                                        <Settings className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                    )}
                                                    {isRepairingSteamcmd
                                                        ? t('dialogs.installServer.repairing', 'Repairing SteamCMD...')
                                                        : t('dialogs.installServer.repairSteamcmd', 'Repair SteamCMD')}
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={isRepairingSteamcmd || isClearingCache}
                                                    onClick={async () => {
                                                        setIsClearingCache(true);
                                                        setRepairFeedback(null);
                                                        try {
                                                            const { clearSteamcmdCache } = await import('../../utils/tauri');
                                                            toast.loading(t('dialogs.installServer.clearingCache', 'Clearing cache...'), { id: 'cache' });
                                                            await clearSteamcmdCache(formData.installPath);
                                                            const okText = t('dialogs.installServer.cacheCleared', 'Cache cleared. Try installing again.');
                                                            setRepairFeedback({ ok: true, text: okText });
                                                            toast.success(okText, { id: 'cache' });
                                                        } catch (e) {
                                                            const errText = t('dialogs.installServer.clearCacheFailed', { defaultValue: 'Clear cache failed: {{error}}', error: String(e) });
                                                            setRepairFeedback({ ok: false, text: errText });
                                                            toast.error(errText, { id: 'cache' });
                                                        } finally {
                                                            setIsClearingCache(false);
                                                        }
                                                    }}
                                                    className="flex items-center gap-1.5 px-4 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] rounded-lg font-medium transition-colors text-xs cursor-pointer disabled:opacity-50"
                                                >
                                                    {isClearingCache ? (
                                                        <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                                    ) : (
                                                        <HardDrive className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                    )}
                                                    {isClearingCache
                                                        ? t('dialogs.installServer.clearingCache', 'Clearing cache...')
                                                        : t('dialogs.installServer.clearCache', 'Clear cache')}
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={isRepairingSteamcmd || isClearingCache}
                                                    onClick={() => {
                                                        setRepairFeedback(null);
                                                        removeInstall(activeTask?.jobId || formData.installPath);
                                                        setStep(2);
                                                    }}
                                                    className="flex items-center gap-1.5 px-4 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg font-medium transition-colors text-xs cursor-pointer disabled:opacity-50"
                                                >
                                                    <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                    {t('dialogs.installServer.backToSettings', 'Back to settings')}
                                                </button>
                                            </div>
                                            {repairFeedback && (
                                                <div
                                                    role="status"
                                                    className={`max-w-md mx-auto rounded-lg border px-3 py-2 text-xs ${
                                                        repairFeedback.ok
                                                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                                                            : 'bg-red-500/10 border-red-500/30 text-red-400'
                                                    }`}
                                                >
                                                    {repairFeedback.text}
                                                </div>
                                            )}

                                            {/* Diagnostic Tips */}
                                            <div className="text-left bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg p-3.5 text-xs space-y-1 max-w-md mx-auto">
                                                <p className="text-[var(--text-primary)] font-medium mb-1.5">{t('dialogs.installServer.diagnosticTips', 'Troubleshooting tips')}:</p>
                                                <p className="text-[var(--text-secondary)]">- {t('dialogs.installServer.tips.disk', 'Ensure at least 60 GB of free disk space')}</p>
                                                <p className="text-[var(--text-secondary)]">- {t('dialogs.installServer.tips.antivirus', "Check that antivirus is not blocking SteamCMD")}</p>
                                                <p className="text-[var(--text-secondary)]">- {t('dialogs.installServer.tips.internet', 'Verify stable internet connection')}</p>
                                                <p className="text-[var(--text-secondary)]">- {t('dialogs.installServer.tips.admin', 'Try running the app as Administrator')}</p>
                                                <p className="text-[var(--text-secondary)]">- {t('dialogs.installServer.tips.path', 'Avoid non-ASCII characters in install path')}</p>
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-sky-500/15 border border-sky-500/30 mb-3">
                                            <Loader2 className="w-8 h-8 animate-spin text-sky-400" strokeWidth={1.5} />
                                        </div>
                                    )}

                                    {!progress.isError && (
                                        <>
                                            <h3 className="text-lg font-semibold text-[var(--text-primary)]">
                                                {progress.isComplete ? t('dialogs.installServer.readyToPlay') : t('dialogs.installServer.installing')}
                                            </h3>
                                            <p className="text-xs text-[var(--text-secondary)] mt-1">{progress.message}</p>
                                        </>
                                    )}
                                </div>

                                {/* Progress Bar */}
                                {!progress.isError && (
                                    <div>
                                        <div className="flex justify-between text-xs mb-1.5">
                                            <span className="text-[var(--text-secondary)] capitalize">{progress.stage}</span>
                                            <span className="text-[var(--text-primary)] font-mono tabular-nums">
                                                {progress.progress === null ? '—' : `${Math.round(progress.progress)}%`}
                                            </span>
                                        </div>
                                        <div className="h-2 bg-[var(--bg-deep)] border border-[var(--border)] rounded-full overflow-hidden">
                                            <div
                                                className={progress.progress === null
                                                    ? 'h-full w-2/5 rounded-full bg-sky-500 animate-pulse'
                                                    : 'h-full w-full origin-left rounded-full transition-transform duration-300'}
                                                style={progress.progress === null ? undefined : {
                                                    transform: `scaleX(${Math.max(0, Math.min(100, progress.progress)) / 100})`,
                                                    backgroundColor: progress.isComplete ? '#30a46c' : '#0ea5e9'
                                                }}
                                            />
                                        </div>
                                    </div>
                                )}

                                {/* Terminal Console */}
                                <div className="rounded-lg overflow-hidden border border-[var(--border)] bg-[#0f0f10]">
                                    <div className="flex items-center justify-between px-3.5 py-2 bg-[var(--bg-deep)] border-b border-[var(--border)]">
                                        <div className="flex items-center gap-2">
                                            <Terminal className="w-3.5 h-3.5 text-[var(--text-secondary)]" strokeWidth={1.5} />
                                            <span className="text-xs font-medium text-[var(--text-primary)]">{t('dialogs.installServer.steamCmdOutput')}</span>
                                            <span className="text-xs text-[var(--text-muted)] font-mono tabular-nums hidden sm:inline">({consoleLogs.length} {t('common.lines')})</span>
                                        </div>
                                        <div className="flex items-center gap-1">
                                            <button
                                                type="button"
                                                onClick={() => setShowTimestamps(!showTimestamps)}
                                                className={`p-1.5 rounded transition-colors cursor-pointer ${showTimestamps ? 'bg-[var(--surface)] text-[var(--text-primary)]' : 'hover:bg-[var(--surface)] text-[var(--text-muted)]'}`}
                                                title={showTimestamps ? t('dialogs.installServer.hideTimestamps', 'Hide timestamps') : t('dialogs.installServer.showTimestamps', 'Show timestamps')}
                                                aria-label={showTimestamps ? t('dialogs.installServer.hideTimestamps', 'Hide timestamps') : t('dialogs.installServer.showTimestamps', 'Show timestamps')}
                                            >
                                                <Clock className="w-3.5 h-3.5" strokeWidth={1.5} />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={copyLogsToClipboard}
                                                className="p-1.5 hover:bg-[var(--surface)] rounded transition-colors text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-50 cursor-pointer"
                                                title={t('dialogs.installServer.copyLogs', 'Copy logs')}
                                                aria-label={t('dialogs.installServer.copyLogs', 'Copy logs')}
                                                disabled={consoleLogs.length === 0}
                                            >
                                                <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setShowConsole(!showConsole)}
                                                className="p-1.5 hover:bg-[var(--surface)] rounded transition-colors cursor-pointer"
                                                aria-label={showConsole ? t('dialogs.installServer.collapseConsole', 'Collapse console') : t('dialogs.installServer.expandConsole', 'Expand console')}
                                            >
                                                {showConsole ? (
                                                    <ChevronUp className="w-3.5 h-3.5 text-[var(--text-secondary)]" strokeWidth={1.5} />
                                                ) : (
                                                    <ChevronDown className="w-3.5 h-3.5 text-[var(--text-secondary)]" strokeWidth={1.5} />
                                                )}
                                            </button>
                                        </div>
                                    </div>
                                    {showConsole && (
                                        <div className="relative">
                                            <div
                                                ref={consoleRef}
                                                onScroll={handleConsoleScroll}
                                                className="h-36 sm:h-48 overflow-y-auto p-3 font-mono text-xs leading-relaxed custom-scrollbar"
                                            >
                                                {consoleLogs.length === 0 ? (
                                                    <div className="text-[var(--text-muted)] flex items-center gap-2">
                                                        <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                                        {t('dialogs.installServer.waitingOutput')}
                                                    </div>
                                                ) : (
                                                    consoleLogs.map((log, idx) => (
                                                        <div key={idx} className="flex gap-2 hover:bg-white/[0.03] px-1 rounded transition-colors">
                                                            {showTimestamps && (
                                                                <span className="text-slate-600 flex-shrink-0 text-xs tabular-nums">[{log.timestamp}]</span>
                                                            )}
                                                            <span className={
                                                                log.lineType === 'error' ? 'text-red-400' :
                                                                    log.lineType === 'success' ? 'text-[#4cc38a]' :
                                                                        log.lineType === 'warning' ? 'text-[#e5933a]' :
                                                                            log.lineType === 'progress' ? 'text-sky-400' :
                                                                                'text-slate-300'
                                                            }>
                                                                {log.line}
                                                            </span>
                                                        </div>
                                                    ))
                                                )}
                                            </div>
                                            {showScrollToBottom && consoleLogs.length > 5 && (
                                                <button
                                                    type="button"
                                                    onClick={scrollToBottom}
                                                    className="absolute bottom-2 right-2 p-1.5 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] rounded-full transition-colors cursor-pointer"
                                                    title={t('dialogs.installServer.scrollBottom', 'Scroll to bottom')}
                                                    aria-label={t('dialogs.installServer.scrollBottomAria', 'Scroll to bottom of console')}
                                                >
                                                    <ArrowDownToLine className="w-3.5 h-3.5 text-[var(--text-primary)]" strokeWidth={1.5} />
                                                </button>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                {/* Footer Buttons - Fixed at bottom */}
                <div className="px-5 py-3.5 bg-[var(--bg-deep)] border-t border-[var(--border)] flex justify-between items-center relative z-20">
                    {isInstalling ? (
                        <div className="relative z-50" ref={cancelMenuRef}>
                            <button
                                type="button"
                                onClick={() => setShowCancelMenu(!showCancelMenu)}
                                disabled={isCancelling}
                                className="flex items-center gap-2 px-4 h-9 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-400 border border-red-500/30 font-medium text-xs transition-colors cursor-pointer disabled:opacity-50"
                            >
                                <XCircle className="w-4 h-4" strokeWidth={1.5} />
                                <span>{isCancelling ? t('dialogs.installServer.cancelling', 'Cancelling...') : t('dialogs.installServer.cancelInstall', 'Cancel installation')}</span>
                                <ChevronUp className={`w-3.5 h-3.5 transition-transform ${showCancelMenu ? 'rotate-180' : ''}`} strokeWidth={1.5} />
                            </button>

                            {showCancelMenu && (
                                <div className="absolute left-0 bottom-12 w-80 bg-[var(--surface)] border border-red-500/30 rounded-xl p-2 shadow-2xl z-50">
                                    <div className="text-xs font-medium text-[var(--text-secondary)] px-3 py-1.5 border-b border-[var(--border)] flex items-center justify-between">
                                        <span>{t('dialogs.installServer.cancelOptionsTitle', 'Cancellation options')}</span>
                                        <XCircle className="w-3.5 h-3.5 text-[var(--text-muted)] cursor-pointer hover:text-[var(--text-primary)]" strokeWidth={1.5} onClick={() => setShowCancelMenu(false)} />
                                    </div>

                                    <button
                                        type="button"
                                        disabled={isCancelling}
                                        onClick={() => handleCancelInstall(false, false)}
                                        className="w-full text-left flex items-start gap-2.5 p-2.5 rounded-lg hover:bg-[var(--surface-hover)] transition-colors mt-1 cursor-pointer disabled:opacity-50"
                                    >
                                        <PauseCircle className="w-4 h-4 text-[#e5933a] flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                                        <div>
                                            <div className="text-xs font-medium text-[var(--text-primary)]">
                                                {t('dialogs.installServer.cancelKeepFiles', 'Stop & keep partial download')}
                                            </div>
                                            <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                                                {t('dialogs.installServer.cancelKeepFilesDesc', 'Stops SteamCMD. Keeps downloaded files to resume later.')}
                                            </div>
                                        </div>
                                    </button>

                                    <button
                                        type="button"
                                        disabled={isCancelling}
                                        onClick={() => handleCancelInstall(true, false)}
                                        className="w-full text-left flex items-start gap-2.5 p-2.5 rounded-lg hover:bg-red-500/15 transition-colors cursor-pointer disabled:opacity-50"
                                    >
                                        <Trash2 className="w-4 h-4 text-red-400 flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                                        <div>
                                            <div className="text-xs font-medium text-[var(--text-primary)]">
                                                {t('dialogs.installServer.cancelDeleteFiles', 'Stop & delete server folder')}
                                            </div>
                                            <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                                                {t('dialogs.installServer.cancelDeleteFilesDesc', 'Stops process and removes target directory.')}
                                            </div>
                                        </div>
                                    </button>

                                    <button
                                        type="button"
                                        disabled={isCancelling}
                                        onClick={() => handleCancelInstall(true, true)}
                                        className="w-full text-left flex items-start gap-2.5 p-2.5 rounded-lg hover:bg-[var(--surface-hover)] transition-colors cursor-pointer disabled:opacity-50"
                                    >
                                        <RefreshCw className="w-4 h-4 text-sky-400 flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                                        <div>
                                            <div className="text-xs font-medium text-[var(--text-primary)]">
                                                {t('dialogs.installServer.cancelPurgeCache', 'Stop & purge SteamCMD cache')}
                                            </div>
                                            <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                                                {t('dialogs.installServer.cancelPurgeCacheDesc', 'Stops process, purges download cache, and resets.')}
                                            </div>
                                        </div>
                                    </button>
                                </div>
                            )}
                        </div>
                    ) : (
                        <button
                            type="button"
                            onClick={prevStep}
                            className="flex items-center gap-1.5 px-4 h-9 rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors font-medium text-xs disabled:opacity-50 cursor-pointer"
                            disabled={isInstalling}
                        >
                            <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
                            {step === 1 ? t('common.cancel', 'Cancel') : t('common.back', 'Back')}
                        </button>
                    )}

                    <button
                        type="button"
                        onClick={() => {
                            if (progress?.isComplete) {
                                if (currentlyViewingPath) {
                                    removeInstall(currentlyViewingPath);
                                }
                                onClose();
                            } else if (progress?.isError) {
                                if (currentlyViewingPath) {
                                    removeInstall(currentlyViewingPath);
                                }
                                onClose();
                            } else {
                                nextStep();
                            }
                        }}
                        disabled={!canProceed() || isInstalling}
                        className={`flex items-center gap-1.5 px-5 h-9 rounded-lg font-semibold text-xs transition-colors ${progress?.isComplete
                            ? 'bg-[#30a46c] hover:bg-[#38b87b] text-slate-950 cursor-pointer'
                            : progress?.isError
                                ? 'bg-red-500 hover:bg-red-400 text-white cursor-pointer'
                                : !canProceed() || isInstalling
                                    ? 'bg-[var(--surface)] border border-[var(--border)] text-[var(--text-muted)] cursor-not-allowed'
                                    : 'bg-sky-500 hover:bg-sky-400 text-slate-950 cursor-pointer'
                            }`}
                    >
                        {isInstalling ? (
                            <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                Installing...
                            </>
                        ) : progress?.isComplete ? (
                            <>
                                <CheckCircle className="w-3.5 h-3.5" strokeWidth={1.5} />
                                {t('common.done', 'Done')}
                            </>
                        ) : progress?.isError ? (
                            <>
                                <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                                {t('common.close', 'Close')}
                            </>
                        ) : step === 4 ? (
                            <>
                                <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                                {t('dialogs.installServer.install', 'Install')}
                            </>
                        ) : (
                            <>
                                {t('common.next')}
                                <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
                            </>
                        )}
                    </button>
                </div>
            </div>
        </div>
    );

    return createPortal(dialogContent, document.body);
}
