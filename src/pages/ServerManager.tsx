import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Plus, Play, Square, RotateCw, Trash2, Download, Settings, Terminal, Globe, Shield,
    ChevronDown, ChevronUp, Copy, AppWindow, RefreshCw, ExternalLink,
    Check, XCircle, GripVertical, Network, FolderOpen, FolderInput, Users, PenLine, Cpu, HelpCircle,
    Loader2, AlertTriangle, GitBranch, FileText, Edit2, LayoutGrid, LayoutList, Layers, Timer,
    Stethoscope, Server as ServerIcon
} from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import ActionDropdown from '../components/ui/ActionDropdown';
import StatusBadge from '../components/ui/StatusBadge';
import { getEngineTheme } from '../utils/gameTheme';
import { useServerStore } from '../stores/serverStore';
import { useInstallStore, getLatestInstallForPath } from '../stores/installStore';
import { cn, formatInstallStage, isUpdateInProgressError, joinFolderPath, splitInstallPath } from '../utils/helpers';
import ImportServerDialog from '../components/server/ImportServerDialog';
import ImportNonDedicatedDialog from '../components/server/ImportNonDedicatedDialog';
import ExportProfileModal from '../components/server/ExportProfileModal';
import ServerPresetModal from '../components/presets/ServerPresetModal';
import { ArkServerPreset } from '../types/preset.types';
import CloneOptionsModal from '../components/server/CloneOptionsModal';
import MoveServerDialog from '../components/server/MoveServerDialog';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import PortConflictModal from '../components/server/PortConflictModal';
import CrashDoctorModal from '../components/server/CrashDoctorModal';
import { TimedShutdownModal } from '../components/server/TimedShutdownModal';
import { ServerTimedShutdownBanner } from '../components/server/ServerTimedShutdownBanner';
import { useServerOrganizationStore } from '../stores/serverOrganizationStore';
import { motion, AnimatePresence } from 'framer-motion';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';

import { startServer, stopServer, forceStopServer, restartServer, deleteServer, checkServerHasSaves, ServerSaveInfo, updateServer, updateServerSettings, getServerLogs, cloneServer, transferSettings, extractSaveData, showServerConsole, hardcoreRetryMods, startServerNoMods, toggleServerAutomation, checkPortConflicts, ConflictCheckResult, setServerStartupConfig, moveServer, clearModCache, openInExplorer, getAllServersUpdateSettings, syncServerFromIni } from '../utils/tauri';
import { updateServerCustomization as apiUpdateServerCustomization } from '../utils/serverOrganization';
import toast from 'react-hot-toast';
import { useTauriEvent } from '../hooks/useTauriEvent';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';

import { useNavigate } from 'react-router-dom';
import { Server, ServerStartupProgressEvent } from '../types';
import ServerStatusBar from '../components/server/ServerStatusBar';
import ServerOrganizationBar from '../components/server/ServerOrganizationBar';
import { usePublicIP } from '../hooks/usePublicIP';
import serverBrowserGuide from '../assets/server_browser_guide.png';

import { NumberInput } from '../components/ui/NumberInput';

interface ServerLogEvent {
    server_id: number;
    line: string;
    lines?: string[];
    is_stderr: boolean;
}

export default function ServerManager() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const engineTokens = getEngineTheme('ASA');
    const { data: publicIp } = usePublicIP();
    const getServerDisplayIp = (ip?: string | null) => (ip && ip !== "0.0.0.0" && ip !== "127.0.0.1") ? ip : (publicIp || "0.0.0.0");
    const {
        servers,
        setServers,
        removeServer,
        updateServerStatus,
        refreshServers,
        serverVersions,
        latestPublicVersion,
        operationStates,
        beginServerOperation,
        endServerOperation,
        failServerOperation,
        fetchServerVersion,
        fetchAllServerVersions,
        fetchLatestPublicVersion,
        isServerOutdated
    } = useServerStore();
    const logBaselineRef = useRef<Record<number, number>>({});
    const logPollInFlightRef = useRef<Record<number, boolean>>({});
    const scrollRafRef = useRef<Record<number, number>>({});
    const mountedRef = useRef(true);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            Object.values(scrollRafRef.current).forEach((rafId) => cancelAnimationFrame(rafId));
            scrollRafRef.current = {};
        };
    }, []);
    const { activeInstalls, removeInstall, setDraftOpen } = useInstallStore();
    const [serverLogs, setServerLogs] = useState<Record<number, string[]>>({});
    const [expandedConsoles, setExpandedConsoles] = useState<Record<number, boolean>>({});
    const [showUpdateConsole, setShowUpdateConsole] = useState<Record<number, boolean>>({});
    const consoleRefs = useRef<Record<number, HTMLDivElement | null>>({});
    const [cloneModalServer, setCloneModalServer] = useState<Server | null>(null);
    const [deleteConfirmServer, setDeleteConfirmServer] = useState<Server | null>(null);
    const [deleteSaveInfo, setDeleteSaveInfo] = useState<ServerSaveInfo | null>(null);
    const [forceStopServerId, setForceStopServerId] = useState<number | null>(null);
    const [forceStopReason, setForceStopReason] = useState<string | null>(null);
    const [deepRepairServerId, setDeepRepairServerId] = useState<number | null>(null);
    const [timedShutdownServer, setTimedShutdownServer] = useState<Server | null>(null);
    const [showImportDialog, setShowImportDialog] = useState(false);
    const [showNonDedicatedImport, setShowNonDedicatedImport] = useState(false);
    const [showExportModal, setShowExportModal] = useState(false);
    const [exportTargetServerIds, setExportTargetServerIds] = useState<number[]>([]);
    const [showPresetModal, setShowPresetModal] = useState(false);
    const [presetModalInitialTab, setPresetModalInitialTab] = useState<'library' | 'export' | 'import'>('library');
    const [presetModalInitialServerId, setPresetModalInitialServerId] = useState<number | undefined>(undefined);

    const handleOpenPresetModal = (tab: 'library' | 'export' | 'import' = 'library', serverId?: number) => {
        setPresetModalInitialTab(tab);
        setPresetModalInitialServerId(serverId);
        setShowPresetModal(true);
    };

    const handleCreateServerFromPreset = (preset: ArkServerPreset) => {
        useInstallStore.getState().setDraftSetup({
            step: 1,
            formData: {
                name: `${preset.name}`,
                serverType: preset.serverType,
                mapName: preset.targetMap || (preset.serverType === 'ASE' ? 'TheIsland' : 'TheIsland_WP'),
                pveMode: preset.serverSettings?.pveMode ?? true,
                crossplay: preset.serverSettings?.crossplay ?? true,
                maxPlayers: preset.serverSettings?.maxPlayers ?? 70,
            },
            baseDir: '',
        });
        useInstallStore.getState().setDraftOpen(true);
    };

    const [updateOnStart, setUpdateOnStart] = useState(false);
    const [serverUpdateSettings, setServerUpdateSettings] = useState<Record<number, { auto_update: boolean, update_on_start: boolean }>>({});
    const [crashDoctorServer, setCrashDoctorServer] = useState<Server | null>(null);
    const [isCrashDoctorOpen, setIsCrashDoctorOpen] = useState(false);

    const handleOpenCrashDoctor = (server: Server, e?: React.MouseEvent) => {
        if (e) e.stopPropagation();
        setCrashDoctorServer(server);
        setIsCrashDoctorOpen(true);
    };

    useEffect(() => {
        let isMounted = true;
        getAllServersUpdateSettings()
            .then(res => {
                if (isMounted && res) {
                    setServerUpdateSettings(res);
                }
            })
            .catch(e => console.error("Failed to load server update settings:", e));
        return () => { isMounted = false; };
    }, [servers.length]);

    const handleToggleAutoUpdate = async (serverId: number, enabled: boolean) => {
        try {
            await invoke('set_auto_update', { serverId, enabled });
            setServerUpdateSettings(prev => ({
                ...prev,
                [serverId]: { ...prev[serverId], auto_update: enabled }
            }));
            toast.success(enabled ? t('serverManager.toast.autoUpdateEnabled', 'Auto-Update enabled! Server will broadcast and update on new release.') : t('serverManager.toast.autoUpdateDisabled', 'Auto-Update disabled'));
        } catch (err: any) {
            toast.error(t('serverManager.toast.settingUpdateFailed', { error: String(err), defaultValue: `Failed to update setting: ${err}` }));
        }
    };

    const handleToggleUpdateOnStart = async (serverId: number, enabled: boolean) => {
        try {
            await invoke('set_update_on_start', { serverId, enabled });
            setServerUpdateSettings(prev => ({
                ...prev,
                [serverId]: { ...prev[serverId], update_on_start: enabled }
            }));
            toast.success(enabled ? t('serverManager.toast.updateOnStartEnabled', 'Update on Start enabled') : t('serverManager.toast.updateOnStartDisabled', 'Update on Start disabled'));
        } catch (err: any) {
            toast.error(t('serverManager.toast.settingUpdateFailed', { error: String(err), defaultValue: `Failed to update setting: ${err}` }));
        }
    };
    const [selectedServers, setSelectedServers] = useState<number[]>([]);
    const [showGuide, setShowGuide] = useState(false);

    // Move Server State
    const [showMoveDialog, setShowMoveDialog] = useState(false);
    const [moveServerTarget, setMoveServerTarget] = useState<Server | null>(null);
    const [moveServerPath, setMoveServerPath] = useState<string>('');
    const [isBulkMove, setIsBulkMove] = useState(false);

    // UI QoL State
    const { customizations, updateServerCustomization } = useServerOrganizationStore();
    const [editingServerId, setEditingServerId] = useState<number | null>(null);
    const [editServerName, setEditServerName] = useState("");
    const [collapsedServers, setCollapsedServers] = useState<Record<number, boolean>>({});

    const [viewMode, setViewMode] = useState<'list' | 'grid'>(() => (localStorage.getItem('arkServerManagerViewMode') as 'list' | 'grid') || 'grid');

    const toggleViewMode = (mode: 'list' | 'grid') => {
        setViewMode(mode);
        localStorage.setItem('arkServerManagerViewMode', mode);
    };

    const [serverOrder, setServerOrder] = useState<number[]>(() => {
        const saved = localStorage.getItem('arkServerOrder');
        return saved ? JSON.parse(saved) : [];
    });

    useEffect(() => {
        localStorage.setItem('arkServerOrder', JSON.stringify(serverOrder));
    }, [serverOrder]);

    const [selectedFolderId, setSelectedFolderId] = useState<number | null>(null);
    const { snapshot } = useServerOrganizationStore();

    const filteredCategoryServers = servers.filter(server => {
        if (selectedFolderId !== null) {
            const serverFolderIds = snapshot?.servers?.find((s: any) => s.id === server.id)?.folderIds || [];
            if (!serverFolderIds.includes(selectedFolderId)) return false;
        }
        return true;
    });

    const orderedServers = [...filteredCategoryServers].sort((a, b) => {
        const indexA = serverOrder.indexOf(a.id);
        const indexB = serverOrder.indexOf(b.id);
        if (indexA === -1 && indexB === -1) return 0;
        if (indexA === -1) return 1;
        if (indexB === -1) return -1;
        return indexA - indexB;
    });

    const handleDragEnd = (result: any) => {
        if (!result.destination) return;

        const currentOrder = orderedServers.map(s => s.id);
        const [reorderedItem] = currentOrder.splice(result.source.index, 1);
        currentOrder.splice(result.destination.index, 0, reorderedItem);

        setServerOrder(currentOrder);
    };

    const handleRenameStart = (server: Server, e: React.MouseEvent) => {
        e.stopPropagation();
        setEditingServerId(server.id);
        const custom = customizations.get(server.id);
        setEditServerName(custom?.displayName || server.name);
    };

    const handleRenameSave = async (server: Server) => {
        if (editingServerId === server.id) {
            const newName = editServerName.trim();
            if (!newName) {
                toast.error(t('serverManager.errors.emptyName', 'Profile name cannot be empty.'));
                setEditingServerId(null);
                return;
            }

            try {
                // Save ONLY to SQLite backend 'server_customization' table (displayName)
                // DO NOT alter the INI server name (SessionName in GameUserSettings.ini)
                const custom = customizations.get(server.id) || {
                    serverId: server.id,
                    isPinned: false,
                    pinOrder: 0,
                    isMinimized: false,
                    tags: [],
                    favorite: false,
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                };
                const updatedCustom = { ...custom, displayName: newName };
                await apiUpdateServerCustomization(updatedCustom);
                updateServerCustomization(updatedCustom);

                toast.success(t('serverManager.toast.nameUpdated', { name: newName, defaultValue: `Profile name updated to "${newName}"` }));
            } catch (err) {
                console.error("Failed to rename server profile:", err);
                toast.error(t('serverManager.renameFailed', 'Failed to update profile name.'));
            } finally {
                setEditingServerId(null);
            }
        }
    };

    const handleRenameKeyDown = (e: React.KeyboardEvent, server: Server) => {
        if (e.key === 'Enter') {
            handleRenameSave(server);
        } else if (e.key === 'Escape') {
            setEditingServerId(null);
        }
    };

    const toggleCollapse = (serverId: number, e: React.MouseEvent) => {
        // Prevent toggle if interacting with buttons, inputs, labels
        if ((e.target as HTMLElement).closest('button, input, label, .no-collapse')) return;
        setCollapsedServers(prev => ({ ...prev, [serverId]: !prev[serverId] }));
    };

    const handleExportProfile = (server?: Server, e?: React.MouseEvent) => {
        if (e) e.stopPropagation();
        if (server) {
            setExportTargetServerIds([server.id]);
        } else if (selectedServers.length > 0) {
            setExportTargetServerIds(selectedServers);
        } else {
            setExportTargetServerIds(servers.map(s => s.id));
        }
        setShowExportModal(true);
    };

    // Baseline: number of log lines at server start, so we only detect startup in NEW lines
    const [logBaseline, setLogBaseline] = useState<Record<number, number>>({});

    // Startup Progress State
    const [startupProgress, setStartupProgress] = useState<Record<number, { elapsed: number, confirmed: boolean }>>({});

    // Move Progress State
    const [moveProgress, setMoveProgress] = useState<Record<number, { status: string, progress: number }>>({});

    // Port Conflict State
    const [showConflictModal, setShowConflictModal] = useState(false);
    const [conflictResult, setConflictResult] = useState<ConflictCheckResult | null>(null);
    const [pendingStartParams, setPendingStartParams] = useState<{ id: number, noMods: boolean } | null>(null);

    const checkPortsBeforeStart = async (serverId: number): Promise<boolean> => {
        try {
            const result = await checkPortConflicts(serverId);
            if (result.has_active_conflicts) {
                setConflictResult(result);
                setShowConflictModal(true);
                return false;
            }
            return true;
        } catch (error) {
            console.error("Failed to check port conflicts:", error);
            // If check fails, proceed anyway and let backend handle errors
            return true;
        }
    };

    const handleAutoFixPorts = async (newPorts: { gamePort: number; queryPort: number; rconPort: number }) => {
        if (!pendingStartParams) return;
        const targetServerId = pendingStartParams.id;
        try {
            await updateServerSettings({
                serverId: targetServerId,
                gamePort: newPorts.gamePort,
                queryPort: newPorts.queryPort,
                rconPort: newPorts.rconPort,
            });

            toast.success(
                t('serverManager.toast.portsReassigned', { game: newPorts.gamePort, query: newPorts.queryPort, rcon: newPorts.rconPort, defaultValue: `Ports reassigned: Game (${newPorts.gamePort}), Query (${newPorts.queryPort}), RCON (${newPorts.rconPort})` })
            );

            await refreshServers();

            if (pendingStartParams.noMods) {
                await handleStartServerNoMods(targetServerId, true);
            } else {
                await handleStartServer(targetServerId, true);
            }
        } catch (err) {
            console.error("Failed to auto-fix ports:", err);
            toast.error(t('serverManager.toast.autoFixPortsFailed', { error: String(err), defaultValue: `Auto-fix ports failed: ${err}` }));
        } finally {
            setShowConflictModal(false);
            setPendingStartParams(null);
        }
    };

    // Helper to format elapsed time
    const formatElapsedTime = (seconds: number) => {
        const mins = Math.floor(seconds / 60);
        const secs = seconds % 60;
        return `${mins}m ${secs}s`;
    };

    const handleForceStop = (serverId: number, e: React.MouseEvent) => {
        e.stopPropagation();
        setForceStopReason(null);
        setForceStopServerId(serverId);
    };

    const confirmForceStop = async () => {
        if (forceStopServerId === null) return;
        const targetId = forceStopServerId;
        try {
            await forceStopServer(targetId);
            endServerOperation(targetId);
            updateServerStatus(targetId, 'stopped');
            setServerLogs(prev => ({ ...prev, [targetId]: [] }));
            setExpandedConsoles(prev => ({ ...prev, [targetId]: false }));
            toast.success(t('serverManager.serverStopped'));
            refreshServers();
        } catch (error) {
            failServerOperation(targetId, String(error));
            toast.error(t('serverManager.stopFailed', { error }));
            refreshServers().catch(() => { });
        } finally {
            setForceStopServerId(null);
            setForceStopReason(null);
        }
    };




    const handleDialogClose = async () => {
        setDraftOpen(false);
        setShowImportDialog(false);
        setShowNonDedicatedImport(false);
        await refreshServers();
    };

    const handleToggleAutomation = async (serverId: number, type: 'auto_start' | 'auto_stop' | 'intelligent_mode', current: boolean) => {
        try {
            await toggleServerAutomation(serverId, type, !current);
            toast.success(current ? t('serverManager.automationDisabled') : t('serverManager.automationEnabled'));
            // Optimistic update
            const updatedServers = servers.map(s => {
                if (s.id === serverId) {
                    const key = type === 'auto_start' ? 'autoStart' : type === 'auto_stop' ? 'autoStop' : 'intelligentMode';
                    return {
                        ...s,
                        [key]: !current
                    };
                }
                return s;
            });
            setServers(updatedServers);
        } catch (error) {
            console.error('Failed to toggle automation:', error);
            toast.error(t('serverManager.automationFailed', { error }));
        }
    };

    const handleMoveServer = async (serverId: number) => {
        try {
            const server = servers.find(s => s.id === serverId);
            if (!server) return;

            if (server.status !== 'stopped' && server.status !== 'crashed') {
                toast.error(t('serverManager.move.mustBeStopped', 'Server must be stopped before moving or changing folder.'));
                return;
            }

            setMoveServerTarget(server);
            setMoveServerPath(server.installPath);
            setIsBulkMove(false);
            setShowMoveDialog(true);
        } catch (error) {
            console.error('Failed to prepare move server:', error);
            toast.error(t('serverManager.move.failed', 'Failed to prepare move server.'));
        }
    };

    const handleBrowseMoveFolder = async (): Promise<string | null> => {
        try {
            const selectedPath = await open({
                directory: true,
                multiple: false,
                title: t('serverManager.move.selectFolder', 'Select Base Directory')
            });
            if (selectedPath && !Array.isArray(selectedPath)) {
                return selectedPath as string;
            }
        } catch (error) {
            console.error('Failed to browse folder:', error);
        }
        return null;
    };

    const handleClearModCache = async (serverId: number) => {
        try {
            const server = servers.find(s => s.id === serverId);
            if (!server) return;

            if (server.status !== 'stopped' && server.status !== 'crashed') {
                toast.error(t('serverManager.modCache.mustBeStopped', 'Server must be stopped before clearing mod cache.'));
                return;
            }

            toast.loading(t('serverManager.modCache.clearing', 'Clearing mod cache...'), { id: 'clear-mod-cache' });
            const result = await clearModCache(serverId);
            toast.success(result, { id: 'clear-mod-cache', duration: 6000 });
        } catch (error) {
            console.error('Failed to clear mod cache:', error);
            toast.error(t('serverManager.modCache.failed', 'Failed to clear mod cache.'), { id: 'clear-mod-cache' });
        }
    };

    const confirmMoveServer = async (customPath?: string) => {
        const finalPath = customPath || moveServerPath;
        if (!finalPath) return;

        if (isBulkMove) {
            try {
                const seenTargets = new Set<string>();
                for (const serverId of selectedServers) {
                    const server = servers.find(s => s.id === serverId);
                    if (!server) continue;
                    const folderName = splitInstallPath(server.installPath).folderName || `server_${server.id}`;
                    const key = folderName.toLowerCase();
                    if (seenTargets.has(key)) {
                        toast.error(t('serverManager.move.bulkDuplicateFolder', { folder: folderName, defaultValue: `Multiple selected servers share the folder name "${folderName}". Rename one individually first.` }));
                        return;
                    }
                    seenTargets.add(key);
                }

                toast.loading(t('serverManager.move.startedBulk', { count: selectedServers.length, defaultValue: `Moving ${selectedServers.length} servers...` }), { id: 'bulk-move' });

                let successCount = 0;
                for (const serverId of selectedServers) {
                    try {
                        const server = servers.find(s => s.id === serverId);
                        if (server) {
                            toast.loading(t('serverManager.move.movingServer', { name: server.name, defaultValue: `Moving ${server.name}...` }), { id: 'bulk-move' });
                            const folderName = splitInstallPath(server.installPath).folderName || `server_${server.id}`;
                            const serverTargetDir = joinFolderPath(finalPath, folderName);
                            await moveServer(serverId, serverTargetDir, false);
                            successCount++;
                        }
                    } catch (err) {
                        console.error(`Failed to move server ${serverId}:`, err);
                        toast.error(String(err) || t('serverManager.move.bulkFailedOne', { defaultValue: 'Failed to move a server.' }));
                    }
                }

                if (successCount > 0) {
                    toast.success(t('serverManager.move.bulkSuccess', { count: successCount, defaultValue: `Successfully moved ${successCount} servers!` }), { id: 'bulk-move' });
                } else {
                    toast.dismiss('bulk-move');
                }

                refreshServers();
                setSelectedServers([]);
            } catch (error) {
                console.error('Failed to bulk move servers:', error);
                toast.error(t('serverManager.move.failed', 'Failed to move servers.'), { id: 'bulk-move' });
            }
        } else if (moveServerTarget) {
            const toastId = `move-server-${moveServerTarget.id}`;
            try {
                toast.loading(t('serverManager.move.started', 'Moving / renaming server folder...'), { id: toastId });

                await moveServer(moveServerTarget.id, finalPath, false);

                toast.success(t('serverManager.move.success', 'Server folder updated successfully!'), { id: toastId });
                refreshServers();
            } catch (error) {
                console.error('Failed to move server:', error);
                toast.error(String(error) || t('serverManager.move.failed', 'Failed to move server.'), { id: toastId });
                refreshServers();
            }
        }
    };


    useEffect(() => {
        // Initial fetch
        refreshServers();

        // Poll for server status updates
        const interval = setInterval(() => {
            if (document.visibilityState === 'visible') refreshServers();
        }, 10000);

        return () => {
            clearInterval(interval);
        };
    }, [refreshServers]);

    // Safe event listeners via useTauriEvent hook
    useTauriEvent<ServerStartupProgressEvent>(
        'server-startup-progress',
        useCallback((payload) => {
            setStartupProgress(prev => ({
                ...prev,
                [payload.server_id]: {
                    elapsed: payload.elapsed_seconds,
                    confirmed: payload.startup_confirmed
                }
            }));
        }, [])
    );

    useTauriEvent<{ server_id: number; is_ase?: boolean; status: string; progress: number; is_complete?: boolean; is_error?: boolean }>(
        'server-move-progress',
        useCallback((payload) => {
            if (payload.is_ase) return;
            setMoveProgress(prev => ({
                ...prev,
                [payload.server_id]: {
                    status: payload.status,
                    progress: payload.progress
                }
            }));
            if (payload.is_complete || payload.is_error || payload.progress >= 100) {
                setTimeout(() => {
                    setMoveProgress(prev => {
                        const next = { ...prev };
                        delete next[payload.server_id];
                        return next;
                    });
                }, 2500);
            }
        }, [])
    );

    useTauriEvent<{ server_id: number; status: any; is_ase?: boolean; server_type?: string }>(
        'server-status-change',
        useCallback((payload) => {
            if (payload.is_ase === true || payload.server_type === 'ASE') return;
            const { server_id, status } = payload;

            // If timed out, show error toast
            if (status === 'startup_timeout') {
                toast.error(t('serverManager.startupTimeout'));
                setStartupProgress(prev => {
                    const newProgress = { ...prev };
                    delete newProgress[server_id];
                    return newProgress;
                });
            } else if (status === 'online' || status === 'stopped' || status === 'crashed') {
                // Clear progress on final states
                setStartupProgress(prev => {
                    const newProgress = { ...prev };
                    delete newProgress[server_id];
                    return newProgress;
                });
            }

            updateServerStatus(server_id, status);
            refreshServers();
        }, [updateServerStatus, refreshServers, t])
    );

    useTauriEvent<{ server_id: number }>(
        'server-config-synced',
        useCallback((payload) => {
            console.log(`[Config Sync] Config synced from disk for server ${payload.server_id}`);
            refreshServers();
        }, [refreshServers])
    );

    // Stable identity key so status polls & optimistic updates do not re-fetch Steam build IDs
    const serverVersionKey = useMemo(
        () => servers.map(s => `${s.id}:${s.installPath}`).sort().join('|'),
        [servers]
    );
    const pendingLogPollKey = useMemo(
        () =>
            servers
                .filter(s => s.status === 'starting' || s.status === 'running')
                .map(s => `${s.id}:${s.installPath}`)
                .sort()
                .join('|'),
        [servers]
    );

    // Fetch latest public version & local server versions only when server membership/paths change
    useEffect(() => {
        fetchLatestPublicVersion();
        if (serverVersionKey) {
            fetchAllServerVersions();
        }
    }, [serverVersionKey, fetchLatestPublicVersion, fetchAllServerVersions]);

    // Subscribe to server log events safely (batched rAF auto-scroll, cleaned up on unmount)
    useTauriEvent<ServerLogEvent>(
        'server_log',
        useCallback((payload) => {
            const { server_id, line } = payload;
            if (server_id <= 0) return;
            const lines = payload.lines ?? [line];
            setServerLogs(prev => {
                const logs = prev[server_id] || [];
                const newLogs = logs.concat(lines).slice(-500);
                return { ...prev, [server_id]: newLogs };
            });

            // Failsafe: If log indicates startup, force UI to update status
            if (lines.some(value => value.toLowerCase().includes('advertising for join'))) {
                console.log(`[Frontend] Detected startup log for server ${server_id}, forcing ONLINE status.`);
                updateServerStatus(server_id, 'online');
                refreshServers().catch(() => { });
            }

            if (scrollRafRef.current[server_id]) {
                cancelAnimationFrame(scrollRafRef.current[server_id]);
            }
            scrollRafRef.current[server_id] = requestAnimationFrame(() => {
                delete scrollRafRef.current[server_id];
                const consoleEl = consoleRefs.current[server_id];
                if (consoleEl) {
                    consoleEl.scrollTop = consoleEl.scrollHeight;
                }
            });
        }, [updateServerStatus, refreshServers])
    );

    // Fetch initial logs for running servers
    const [logsFetched, setLogsFetched] = useState<Record<number, boolean>>({});

    useEffect(() => {
        logBaselineRef.current = logBaseline;
    }, [logBaseline]);

    useEffect(() => {
        servers.forEach(server => {
            if ((server.status === 'running' || server.status === 'online' || server.status === 'starting') && !logsFetched[server.id]) {
                setLogsFetched(prev => ({ ...prev, [server.id]: true }));
                setExpandedConsoles(prev => ({ ...prev, [server.id]: true }));

                getServerLogs(server.id, server.installPath)
                    .then(logEvents => {
                        if (!mountedRef.current) return;
                        const logLines = logEvents.slice(-500).map((e: any) => e.line);
                        setServerLogs(prev => {
                            const existing = prev[server.id];
                            if (
                                existing &&
                                existing.length === logLines.length &&
                                existing[existing.length - 1] === logLines[logLines.length - 1]
                            ) {
                                return prev;
                            }
                            return { ...prev, [server.id]: logLines };
                        });

                        if (logBaselineRef.current[server.id] !== undefined) {
                            setLogBaseline(prev => ({
                                ...prev,
                                [server.id]: logLines.length
                            }));
                        } else if (server.status === 'running' || server.status === 'starting') {
                            const hasStartupLine = logLines.some((line: string) =>
                                line.toLowerCase().includes('advertising for join')
                            );
                            if (hasStartupLine) {
                                console.log(`[Frontend] Initial fetch detected online for server ${server.id} (already running from DB)`);
                                updateServerStatus(server.id, 'online');
                            }
                        }

                        if (scrollRafRef.current[server.id]) {
                            cancelAnimationFrame(scrollRafRef.current[server.id]);
                        }
                        scrollRafRef.current[server.id] = requestAnimationFrame(() => {
                            delete scrollRafRef.current[server.id];
                            const consoleEl = consoleRefs.current[server.id];
                            if (consoleEl) {
                                consoleEl.scrollTop = consoleEl.scrollHeight;
                            }
                        });
                    })
                    .catch(console.error);
            }
        });
    }, [servers, logsFetched, updateServerStatus]);

    // Periodic startup detection: single stable interval for pending servers, overlap- & unmount-safe
    useEffect(() => {
        if (!pendingLogPollKey) return;
        let cancelled = false;
        const targets = pendingLogPollKey.split('|').map(entry => {
            const sep = entry.indexOf(':');
            return {
                id: Number(entry.slice(0, sep)),
                installPath: entry.slice(sep + 1),
            };
        });

        const pollInterval = setInterval(() => {
            if (cancelled || document.visibilityState !== 'visible') return;
            targets.forEach(server => {
                if (logPollInFlightRef.current[server.id]) return;
                logPollInFlightRef.current[server.id] = true;
                getServerLogs(server.id, server.installPath)
                    .then(logEvents => {
                        if (cancelled || !mountedRef.current) return;
                        const logLines = logEvents.map((e: any) => e.line);
                        setServerLogs(prev => {
                            const existing = prev[server.id];
                            if (
                                existing &&
                                existing.length === logLines.length &&
                                existing[existing.length - 1] === logLines[logLines.length - 1]
                            ) {
                                return prev;
                            }
                            return { ...prev, [server.id]: logLines };
                        });

                        const baseline = logBaselineRef.current[server.id] ?? 0;
                        const newLines = logLines.slice(baseline);
                        const hasStartupLine = newLines.some((line: string) =>
                            line.toLowerCase().includes('advertising for join')
                        );
                        if (hasStartupLine) {
                            console.log(`[Frontend] Startup poll detected online for server ${server.id} (new lines after baseline ${baseline})`);
                            updateServerStatus(server.id, 'online');
                        }
                    })
                    .catch(console.error)
                    .finally(() => {
                        logPollInFlightRef.current[server.id] = false;
                    });
            });
        }, 10000);

        return () => {
            cancelled = true;
            clearInterval(pollInterval);
        };
    }, [pendingLogPollKey, updateServerStatus]);

    const toggleConsole = (serverId: number) => {
        setExpandedConsoles(prev => ({ ...prev, [serverId]: !prev[serverId] }));
    };

    const handleStartServer = async (serverId: number, skipCheck: boolean = false) => {
        const shouldUpdate = updateOnStart;
        if (!beginServerOperation(serverId, shouldUpdate ? 'updating' : 'starting')) {
            toast(t('serverManager.errors.operationInProgress', 'Server operation is already in progress.'), {
                id: `op-busy-${serverId}`,
            });
            return;
        }

        if (!skipCheck) {
            const ok = await checkPortsBeforeStart(serverId);
            if (!ok) {
                endServerOperation(serverId);
                setPendingStartParams({ id: serverId, noMods: false });
                return;
            }
        }

        try {
            updateServerStatus(serverId, shouldUpdate ? 'updating' : 'starting');
            setLogBaseline(prev => ({ ...prev, [serverId]: 0 }));
            setLogsFetched(prev => ({ ...prev, [serverId]: false }));
            setExpandedConsoles(prev => ({ ...prev, [serverId]: true }));
            setServerLogs(prev => ({ ...prev, [serverId]: [] }));

            await startServer(serverId, shouldUpdate);

            endServerOperation(serverId);
            toast.success(shouldUpdate ? t('serverManager.updatingAndStarting') : t('serverManager.serverStarted'));
            setUpdateOnStart(false);
        } catch (error: any) {
            const errorMsg = String(error);
            if (isUpdateInProgressError(error)) {
                endServerOperation(serverId);
                updateServerStatus(serverId, 'updating');
                toast(errorMsg, { id: `update-status-${serverId}` });
                return;
            }
            failServerOperation(serverId, errorMsg);
            updateServerStatus(serverId, 'stopped');
            setServerLogs(prev => ({
                ...prev,
                [serverId]: [...(prev[serverId] || []), `Startup failed: ${errorMsg}`]
            }));
            toast.error(errorMsg, { duration: 10000 });
            refreshServers().catch(() => { });
        }
    };

    const handleStartServerNoMods = async (serverId: number, skipCheck: boolean = false) => {
        if (!beginServerOperation(serverId, 'starting')) {
            toast(t('serverManager.errors.operationInProgress', 'Server operation is already in progress.'), {
                id: `op-busy-${serverId}`,
            });
            return;
        }

        if (!skipCheck) {
            const ok = await checkPortsBeforeStart(serverId);
            if (!ok) {
                endServerOperation(serverId);
                setPendingStartParams({ id: serverId, noMods: true });
                return;
            }
        }

        try {
            updateServerStatus(serverId, 'starting');
            setLogBaseline(prev => ({ ...prev, [serverId]: 0 }));
            setLogsFetched(prev => ({ ...prev, [serverId]: false }));
            setExpandedConsoles(prev => ({ ...prev, [serverId]: true }));
            setServerLogs(prev => ({ ...prev, [serverId]: [] }));
            await startServerNoMods(serverId);
            endServerOperation(serverId);
            toast.success(t('serverManager.serverStartedNoMods'));
        } catch (error) {
            const errorMsg = String(error);
            failServerOperation(serverId, errorMsg);
            updateServerStatus(serverId, 'stopped');
            toast.error(t('serverManager.startFailed', { error: errorMsg }));
            refreshServers().catch(() => { });
        }
    };

    const handleStopServer = async (serverId: number) => {
        if (!beginServerOperation(serverId, 'stopping')) {
            toast(t('serverManager.errors.operationInProgress', 'Server operation is already in progress.'), {
                id: `op-busy-${serverId}`,
            });
            return;
        }

        const toastId = `stop-server-${serverId}`;
        toast.loading(t('serverManager.serverStopping', 'Stopping server gracefully...'), { id: toastId });
        try {
            await stopServer(serverId);
            endServerOperation(serverId);
            updateServerStatus(serverId, 'stopped');
            setServerLogs(prev => ({ ...prev, [serverId]: [] }));
            setExpandedConsoles(prev => ({ ...prev, [serverId]: false }));
            toast.success(t('serverManager.serverStopped'), { id: toastId });
        } catch (error) {
            const errorMsg = String(error);
            failServerOperation(serverId, errorMsg);
            toast.error(t('serverManager.stopFailed', { error: errorMsg }), { id: toastId, duration: 8000 });
            if (/saveworld|rcon|doexit|authentication|timeout/i.test(errorMsg)) {
                setForceStopReason(errorMsg);
                setForceStopServerId(serverId);
            }
            refreshServers().catch(() => { });
        }
    };

    const handleRestartServer = async (serverId: number, wipeDinos?: boolean) => {
        if (!beginServerOperation(serverId, 'restarting')) {
            toast(t('serverManager.errors.operationInProgress', 'Server operation is already in progress.'), {
                id: `op-busy-${serverId}`,
            });
            return;
        }

        try {
            updateServerStatus(serverId, 'restarting');
            setLogBaseline(prev => ({ ...prev, [serverId]: 0 }));
            setLogsFetched(prev => ({ ...prev, [serverId]: false }));
            await restartServer(serverId, wipeDinos);
            endServerOperation(serverId);
            updateServerStatus(serverId, 'starting');
            toast.success(wipeDinos ? t('serverManager.serverRestartedWipeDinos', 'Server restart initiated with wild dino wipe') : t('serverManager.serverRestarted'));
        } catch (error) {
            const errorMsg = String(error);
            failServerOperation(serverId, errorMsg);
            toast.error(t('serverManager.restartFailed', { error: errorMsg }), { duration: 8000 });
            refreshServers().catch(() => { });
        }
    };

    const handleInitiateDeleteServer = async (server: Server) => {
        setDeleteConfirmServer(server);
        setDeleteSaveInfo(null);
        try {
            const info = await checkServerHasSaves(server.id);
            setDeleteSaveInfo(info);
        } catch (_) {
            setDeleteSaveInfo(null);
        }
    };

    const confirmDeleteServer = async () => {
        if (!deleteConfirmServer) return;
        try {
            const serverId = deleteConfirmServer.id;
            const serverName = deleteConfirmServer.name;
            toast.loading(t('serverManager.toast.deletingServer', { name: serverName, defaultValue: `Deleting server instance "${serverName}" and removing files on disk...` }), { id: 'delete-server' });

            // Pass true to trigger complete folder removal on disk & SQL cascade
            await deleteServer(serverId, true);

            // Purge mod cache if available
            try { await clearModCache(serverId); } catch (cacheErr) { console.warn('Mod cache clear skipped:', cacheErr); }

            removeServer(serverId);
            toast.success(t('serverManager.toast.serverDeletedSafety', { name: serverName, defaultValue: `Server instance "${serverName}" deleted. Safety backup preserved if saves existed.` }), { id: 'delete-server' });
            setDeleteConfirmServer(null);
            setDeleteSaveInfo(null);
        } catch (error) {
            console.error('Failed to delete server:', error);
            toast.error(t('serverManager.deleteFailed', { error: String(error) }), { id: 'delete-server' });
        }
    };

    const handleUpdateServer = async (serverId: number) => {
        const current = servers.find(s => s.id === serverId);
        if (current?.status === 'updating' || !beginServerOperation(serverId, 'updating')) {
            setCollapsedServers(prev => ({ ...prev, [serverId]: false }));
            toast(
                t('serverManager.toast.updateAlreadyInProgress', 'Server update is already in progress.'),
                { id: `update-status-${serverId}` }
            );
            return;
        }

        try {
            setCollapsedServers(prev => ({ ...prev, [serverId]: false }));

            updateServerStatus(serverId, 'updating');
            const wasUpdated = await updateServer(serverId);
            endServerOperation(serverId);
            updateServerStatus(serverId, 'stopped');

            const newVer = await fetchServerVersion(serverId, true);

            if (wasUpdated === false) {
                toast.success(t('serverManager.toast.serverUpToDateVersion', { version: newVer.split(' (')[0], defaultValue: `Server up to date! (${newVer.split(' (')[0]})` }), { id: `update-status-${serverId}` });
            } else {
                toast.success(t('serverManager.toast.serverUpdatedVersion', { version: newVer.split(' (')[0], defaultValue: `Server updated successfully! (${newVer.split(' (')[0]})` }), { id: `update-status-${serverId}` });
            }
        } catch (error) {
            if (isUpdateInProgressError(error)) {
                endServerOperation(serverId);
                updateServerStatus(serverId, 'updating');
                toast(
                    t('serverManager.toast.updateAlreadyInProgress', 'Server update is already in progress.'),
                    { id: `update-status-${serverId}` }
                );
                return;
            }
            failServerOperation(serverId, String(error));
            updateServerStatus(serverId, 'stopped');
            setShowUpdateConsole(prev => ({ ...prev, [serverId]: true }));
            toast.error(t('serverManager.updateFailed', { error }), { id: `update-status-${serverId}` });
            refreshServers().catch(() => { });
        }
    };

    const handleBulkUpdateSelected = async () => {
        if (selectedServers.length === 0) return;
        toast(t('serverManager.startingParallelUpdates', { count: selectedServers.length, defaultValue: `Starting parallel update for ${selectedServers.length} server(s)...` }), { id: 'bulk-update-start' });
        await Promise.all(selectedServers.map(id => handleUpdateServer(id)));
        await fetchAllServerVersions(true);
    };

    const handleUpdateAllOutdated = async () => {
        const outdatedServers = servers.filter(s => isServerOutdated(s.id));
        if (outdatedServers.length === 0) {
            toast.success(t('serverManager.allServersUpToDate', 'All servers are up to date'), { id: 'all-up-to-date' });
            return;
        }
        toast(t('serverManager.startingParallelOutdatedUpdates', { count: outdatedServers.length, defaultValue: `Updating ${outdatedServers.length} outdated server(s) in parallel...` }), { id: 'bulk-update-outdated' });
        await Promise.all(outdatedServers.map(s => handleUpdateServer(s.id)));
        await fetchAllServerVersions(true);
    };

    const handleShowConsole = async (serverId: number) => {
        try {
            await showServerConsole(serverId);
            toast.success(t('serverManager.consoleSent'));
        } catch (error) {
            toast.error(t('serverManager.consoleFailed', { error }));
        }
    };

    const handleHardcoreRetry = (serverId: number) => {
        setDeepRepairServerId(serverId);
    };

    const confirmDeepRepair = async () => {
        if (deepRepairServerId === null) return;
        const serverId = deepRepairServerId;
        setDeepRepairServerId(null);
        try {
            updateServerStatus(serverId, 'starting');
            setExpandedConsoles(prev => ({ ...prev, [serverId]: true }));
            await hardcoreRetryMods(serverId);
            // Don't set to 'running' — keep 'starting' until detection confirms 'online'
            toast.success(t('serverManager.deepRepairStarted'));
        } catch (error) {
            updateServerStatus(serverId, 'stopped');
            toast.error(t('serverManager.deepRepairFailed', { error }));
        }
    };

    const handleSyncFromIni = async (serverId: number, e?: React.MouseEvent) => {
        if (e) e.stopPropagation();
        try {
            toast.loading(t('serverManager.toast.syncing', 'Syncing settings from disk / Beacon...'), { id: `sync-${serverId}` });
            const updated = await syncServerFromIni(serverId);
            await refreshServers();
            if (updated) {
                toast.success(
                    t('serverManager.toast.syncedFromIni', { maxPlayers: updated.config.maxPlayers, ip: updated.ipAddress || t('common.default', 'Default'), rcon: updated.rconConfig?.enabled ? t('common.enabled', 'Enabled') : t('common.disabled', 'Disabled'), defaultValue: 'Synced from INI: Max Players: {{maxPlayers}}, IP: {{ip}}, RCON: {{rcon}}' }),
                    { id: `sync-${serverId}`, duration: 5000 }
                );
            } else {
                toast.success(t('serverManager.toast.alreadyInSync', 'Settings are already in sync with INI'), { id: `sync-${serverId}` });
            }
        } catch (err: any) {
            toast.error(t('serverManager.toast.syncFailed', { error: String(err), defaultValue: `Sync failed: ${err}` }), { id: `sync-${serverId}` });
        }
    };

    const openCloneModal = (server: Server) => {
        setCloneModalServer(server);
    };

    const handleCloneServer = async () => {
        if (!cloneModalServer) return;
        try {
            const newServer = await cloneServer(cloneModalServer.id);
            setServers([...servers, newServer]);
            toast.success(t('serverManager.serverCloned', { name: newServer.name }));
        } catch (error) {
            toast.error(t('serverManager.cloneFailed', { error }));
        }
    };

    const handleTransferSettings = async (targetServerId: number) => {
        if (!cloneModalServer) return;
        try {
            await transferSettings(cloneModalServer.id, targetServerId);
            toast.success(t('dashboard.settingsTransferred'));
        } catch (error) {
            toast.error(t('dashboard.failedTransfer', { error }));
        }
    };

    const handleExtractData = async (targetServerId: number) => {
        if (!cloneModalServer) return;
        try {
            await extractSaveData(cloneModalServer.id, targetServerId);
            toast.success(t('dashboard.saveDataExtracted'));
        } catch (error) {
            toast.error(t('dashboard.failedExtract', { error }));
        }
    };

    const handleSelectServer = (serverId: number) => {
        setSelectedServers(prev =>
            prev.includes(serverId) ? prev.filter(id => id !== serverId) : [...prev, serverId]
        );
    };

    const handleSelectAll = () => {
        if (selectedServers.length === servers.length && servers.length > 0) {
            setSelectedServers([]);
        } else {
            setSelectedServers(servers.map(s => s.id));
        }
    };

    const handleBulkStart = async () => {
        const serversToStart = servers.filter(s => selectedServers.includes(s.id) && (s.status === 'stopped' || s.status === 'crashed'));
        if (serversToStart.length === 0) {
            toast.error(t('serverManager.noStartableServersSelected', 'No startable servers selected.'));
            return;
        }

        toast.success(t('serverManager.bulkStartInitiated', { count: serversToStart.length }));

        for (const server of serversToStart) {
            handleStartServer(server.id); // fire off and continue
            await new Promise(resolve => setTimeout(resolve, 500)); // stagger starts
        }
        setSelectedServers([]); // Clear selection after starting
    };

    const handleStartAll = async () => {
        const serversToStart = servers.filter(s => s.status === 'stopped' || s.status === 'crashed');
        if (serversToStart.length === 0) {
            toast.error(t('serverManager.noStartableServers', 'No offline servers available to start.'));
            return;
        }

        toast.success(t('serverManager.bulkStartInitiated', { count: serversToStart.length }));

        for (const server of serversToStart) {
            handleStartServer(server.id);
            await new Promise(resolve => setTimeout(resolve, 500));
        }
    };

    const handleBulkStop = async () => {
        const serversToStop = servers.filter(s => selectedServers.includes(s.id) && s.status !== 'stopped');
        if (serversToStop.length === 0) {
            toast.error(t('serverManager.noStoppableServersSelected', 'No active servers selected to stop.'));
            return;
        }

        toast.success(t('serverManager.bulkStopInitiated', { count: serversToStop.length }));
        await Promise.all(serversToStop.map(s => handleStopServer(s.id)));
        setSelectedServers([]); // Clear selection after stopping
    };

    const handleBulkMoveServers = async () => {
        try {
            if (selectedServers.length === 0) return;

            // Validate that all selected servers are stopped
            const selectedServerObjs = servers.filter(s => selectedServers.includes(s.id));
            const runningServers = selectedServerObjs.filter(s => s.status !== 'stopped' && s.status !== 'crashed');

            if (runningServers.length > 0) {
                toast.error(t('serverManager.move.bulkMustBeStopped', 'All selected servers must be stopped before moving.'));
                return;
            }

            const selectedPath = await open({
                directory: true,
                multiple: false,
                title: t('serverManager.move.selectFolder', 'Select New Server Directory')
            });

            if (selectedPath && !Array.isArray(selectedPath)) {
                setMoveServerPath(selectedPath as string);
                setIsBulkMove(true);
                setShowMoveDialog(true);
            }
        } catch (error) {
            console.error('Failed to bulk move servers:', error);
            toast.error(t('serverManager.move.failed', 'Failed to prepare move servers.'));
        }
    };

    const handleStopAll = async () => {
        const serversToStop = servers.filter(s => s.status !== 'stopped');
        if (serversToStop.length === 0) {
            toast.error(t('serverManager.noStoppableServers', 'No active servers available to stop.'));
            return;
        }

        toast.success(t('serverManager.bulkStopInitiated', { count: serversToStop.length }));
        await Promise.all(serversToStop.map(s => handleStopServer(s.id)));
    };

    const getServerStatusLabel = (server: Server) => {
        if (server.status === 'running' || server.status === 'starting') {
            const elapsed = startupProgress[server.id]
                ? ` (${formatElapsedTime(startupProgress[server.id].elapsed)})`
                : '';
            return `${t('serverManager.serverStatus.loading', 'Starting...')}${elapsed}`;
        }
        if (server.status === 'repairing') {
            return t('serverManager.serverStatus.repairing', 'Repairing');
        }
        if (server.status === 'startup_timeout') {
            return t('serverManager.serverStatus.startup_timeout', 'Startup timeout');
        }
        return t(`serverManager.serverStatus.${server.status}`, server.status || 'Stopped');
    };

    const renderStatusDot = (status: string) => {
        const dotTone =
            status === 'online'
                ? 'bg-emerald-500'
                : status === 'running' || status === 'starting' || status === 'repairing'
                    ? 'bg-amber-500'
                    : status === 'updating'
                        ? 'bg-sky-500'
                        : status === 'crashed' || status === 'startup_timeout'
                            ? 'bg-rose-500'
                            : 'bg-[var(--text-muted)]';
        return <span className={cn('w-2.5 h-2.5 rounded-full shrink-0', dotTone)} aria-hidden="true" />;
    };

    const renderActionToolbar = (server: Server, dropdownDirection: 'up' | 'down' = 'down') => {
        const opEntry = operationStates[server.id];
        const opBusy = Boolean(
            opEntry &&
            opEntry.state !== 'idle' &&
            opEntry.state !== 'failed'
        );
        const isStoppedOrCrashed = !opBusy && (server.status === 'stopped' || server.status === 'crashed');
        const isRunningOrOnline = !opBusy && (server.status === 'running' || server.status === 'online');
        const isOutdated = isServerOutdated(server.id);
        const isStopLocked = server.status !== 'stopped' && server.status !== 'crashed';
        const busyLabel =
            opEntry?.state === 'stopping'
                ? t('serverManager.labels.stopping', 'Stopping...')
                : opEntry?.state === 'restarting'
                    ? t('serverManager.labels.restarting', 'Restarting...')
                    : opEntry?.state === 'updating' || server.status === 'updating'
                        ? t('dashboard.updating', 'Updating...')
                        : opEntry?.state === 'starting' || server.status === 'starting'
                            ? t('dashboard.starting', 'Starting...')
                            : t('serverManager.labels.busy', 'Busy');

        return (
            <div
                onClick={(e) => e.stopPropagation()}
                className="flex flex-wrap items-center gap-2 no-collapse min-w-0"
            >
                {/* Run / Stop primary split control */}
                {isStoppedOrCrashed ? (
                    <div className="flex items-center gap-1.5">
                        <ActionDropdown
                            align="left"
                            preferredDirection={dropdownDirection}
                            trigger={() => (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleStartServer(server.id);
                                    }}
                                    className="flex items-center gap-1.5 h-8 px-3 bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-600 dark:text-[#4cc38a] border border-emerald-500/30 rounded-[8px] text-xs font-medium transition-colors cursor-pointer"
                                    title={t('serverManager.tooltips.start', 'Start Server')}
                                >
                                    <Play className="w-3.5 h-3.5 fill-current" strokeWidth={1.5} />
                                    <span>{t('serverManager.buttons.start', 'Start')}</span>
                                    <ChevronDown className="w-3.5 h-3.5 opacity-70" strokeWidth={1.5} />
                                </button>
                            )}
                        >
                            {({ close }) => (
                                <div className="w-56 bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl shadow-xl p-1.5 space-y-0.5">
                                    <div className="px-2.5 py-1 text-xs font-medium text-[var(--text-muted)]">
                                        {t('serverManager.actions.launchOptions', 'Launch Options')}
                                    </div>
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            close();
                                            handleStartServer(server.id);
                                        }}
                                        className="w-full text-left px-2.5 py-2 hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors flex items-center gap-2.5 text-xs font-medium cursor-pointer"
                                    >
                                        <Play className="w-4 h-4 text-emerald-500 shrink-0" strokeWidth={1.5} />
                                        <div className="flex flex-col min-w-0">
                                            <span>{t('serverManager.actions.normalStart', 'Normal Start')}</span>
                                            <span className="text-[11px] text-[var(--text-muted)] font-normal truncate">
                                                {t('serverManager.actions.launchActiveMods', 'Launch with active mods')}
                                            </span>
                                        </div>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            close();
                                            handleStartServerNoMods(server.id);
                                        }}
                                        className="w-full text-left px-2.5 py-2 hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors flex items-center gap-2.5 text-xs font-medium cursor-pointer"
                                        title={t('serverManager.tooltips.startNoMods')}
                                    >
                                        <Shield className="w-4 h-4 text-amber-500 shrink-0" strokeWidth={1.5} />
                                        <div className="flex flex-col min-w-0">
                                            <span>{t('serverManager.actions.startNoMods', 'Start (No Mods)')}</span>
                                            <span className="text-[11px] text-[var(--text-muted)] font-normal truncate">
                                                {t('serverManager.actions.cleanBootNoMods', 'Clean boot without mods')}
                                            </span>
                                        </div>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            close();
                                            handleOpenCrashDoctor(server, e);
                                        }}
                                        className="w-full text-left px-2.5 py-2 hover:bg-rose-500/10 text-rose-500 dark:text-[#e5484d] rounded-[8px] transition-colors flex items-center gap-2.5 text-xs font-medium cursor-pointer"
                                        title={t('serverManager.labels.crashDoctorTooltip', 'Diagnose map crash logs and run automated recovery')}
                                    >
                                        <Stethoscope className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                        <div className="flex flex-col min-w-0">
                                            <span>{t('serverManager.actions.crashDoctor', 'Crash Doctor & Auto-Fix')}</span>
                                            <span className="text-[11px] text-[var(--text-muted)] font-normal truncate">
                                                {t('serverManager.actions.autoHealMods', 'Auto-heal DLLs & mod cache')}
                                            </span>
                                        </div>
                                    </button>
                                </div>
                            )}
                        </ActionDropdown>

                        {server.status === 'crashed' && (
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    handleOpenCrashDoctor(server, e);
                                }}
                                className="flex items-center gap-1.5 h-8 px-2.5 bg-rose-500/12 hover:bg-rose-500/20 text-rose-500 dark:text-[#e5484d] border border-rose-500/30 rounded-[8px] text-xs font-medium transition-colors cursor-pointer"
                                title={t('serverManager.labels.fixCrashTooltip', 'Diagnose and 1-Click Fix Map Crash')}
                            >
                                <Stethoscope className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('serverManager.actions.fixCrash', 'Fix Crash')}</span>
                            </button>
                        )}
                    </div>
                ) : isRunningOrOnline ? (
                    <ActionDropdown
                        align="left"
                        preferredDirection={dropdownDirection}
                        trigger={() => (
                            <button
                                type="button"
                                onClick={() => setTimedShutdownServer(server)}
                                className="flex items-center gap-1.5 h-8 px-3 bg-rose-500/12 hover:bg-rose-500/20 text-rose-500 dark:text-[#e5484d] border border-rose-500/30 rounded-[8px] text-xs font-medium transition-colors cursor-pointer"
                                title={t('dashboard.stopOptions', 'Stop / Shutdown Options')}
                            >
                                <Square className="w-3.5 h-3.5 fill-current" strokeWidth={1.5} />
                                <span>{t('common.stop', 'Stop')}</span>
                                <ChevronDown className="w-3.5 h-3.5 opacity-70" strokeWidth={1.5} />
                            </button>
                        )}
                    >
                        {({ close }) => (
                            <div className="w-56 bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl shadow-xl p-1.5 space-y-0.5">
                                <div className="px-2.5 py-1 text-xs font-medium text-[var(--text-muted)]">
                                    {t('serverManager.actions.shutdownOptions', 'Shutdown Options')}
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        close();
                                        setTimedShutdownServer(server);
                                    }}
                                    className="w-full text-left px-2.5 py-2 hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors flex items-center gap-2.5 text-xs font-medium cursor-pointer"
                                >
                                    <Timer className="w-4 h-4 text-amber-500 shrink-0" strokeWidth={1.5} />
                                    <div className="flex flex-col min-w-0">
                                        <span>{t('serverManager.actions.timedShutdown', 'Timed Shutdown')}</span>
                                        <span className="text-[11px] text-[var(--text-muted)] font-normal truncate">
                                            {t('serverManager.actions.timedShutdownDesc', 'Countdown with broadcasts')}
                                        </span>
                                    </div>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        close();
                                        handleStopServer(server.id);
                                    }}
                                    className="w-full text-left px-2.5 py-2 hover:bg-rose-500/10 text-rose-500 dark:text-[#e5484d] rounded-[8px] transition-colors flex items-center gap-2.5 text-xs font-medium cursor-pointer"
                                >
                                    <Square className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                    <div className="flex flex-col min-w-0">
                                        <span>{t('serverManager.actions.immediateStop', 'Immediate Stop')}</span>
                                        <span className="text-[11px] text-[var(--text-muted)] font-normal truncate">
                                            {t('serverManager.actions.immediateStopDesc', 'Halt process right away')}
                                        </span>
                                    </div>
                                </button>
                            </div>
                        )}
                    </ActionDropdown>
                ) : (
                    <span
                        className="flex items-center gap-1.5 h-8 px-3 rounded-[8px] bg-amber-500/10 border border-amber-500/25 text-amber-600 dark:text-amber-400 text-xs font-medium whitespace-nowrap"
                        title={busyLabel}
                    >
                        <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" strokeWidth={1.5} />
                        <span>{busyLabel}</span>
                    </span>
                )}

                {/* Secondary Action Cluster */}
                <div className="inline-flex items-center h-8 px-0.5 gap-0.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px]">
                    {/* Restart */}
                    <ActionDropdown
                        align="right"
                        preferredDirection={dropdownDirection}
                        trigger={({ toggle }) => (
                            <button
                                type="button"
                                disabled={server.status === 'stopped'}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    toggle();
                                }}
                                className="w-7 h-7 rounded-[6px] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35 disabled:pointer-events-none flex items-center justify-center transition-colors cursor-pointer"
                                title={t('serverManager.tooltips.restartOptions', 'Restart Options')}
                            >
                                <RotateCw className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                        )}
                    >
                        {({ close }) => (
                            <div className="w-56 bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl shadow-xl p-1.5 space-y-0.5">
                                <div className="px-2.5 py-1 text-xs font-medium text-[var(--text-muted)]">
                                    {t('serverManager.actions.restartControl', 'Restart Control')}
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        close();
                                        handleRestartServer(server.id);
                                    }}
                                    className="w-full text-left px-2.5 py-2 text-xs hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors flex items-center gap-2.5 font-medium cursor-pointer"
                                >
                                    <RotateCw className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                    <span>{t('serverManager.actions.normalRestart', 'Normal Restart')}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        close();
                                        handleRestartServer(server.id, true);
                                    }}
                                    className="w-full text-left px-2.5 py-2 text-xs hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors flex items-center gap-2.5 font-medium cursor-pointer"
                                    title={t('dashboard.restartWipeDinosTooltip', 'Gracefully restart the server and wipe all wild dinosaurs')}
                                >
                                    <RefreshCw className="w-4 h-4 text-amber-500 shrink-0" strokeWidth={1.5} />
                                    <span>{t('serverManager.actions.restartWipeDinos', 'Restart & Wipe Dinos')}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        close();
                                        handleHardcoreRetry(server.id);
                                    }}
                                    className="w-full text-left px-2.5 py-2 text-xs hover:bg-rose-500/10 text-rose-500 dark:text-[#e5484d] rounded-[8px] transition-colors flex items-center gap-2.5 font-medium cursor-pointer"
                                    title={t('serverManager.tooltips.deepRepair')}
                                >
                                    <Shield className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                    <span>{t('serverManager.actions.deepRepair', 'Deep Repair')}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        close();
                                        handleOpenCrashDoctor(server);
                                    }}
                                    className="w-full text-left px-2.5 py-2 text-xs hover:bg-rose-500/10 text-rose-500 dark:text-[#e5484d] rounded-[8px] transition-colors flex items-center gap-2.5 font-medium cursor-pointer"
                                    title={t('serverManager.labels.crashDoctorTooltip2', 'Diagnose crash logs and run 1-click map recovery')}
                                >
                                    <Stethoscope className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                    <span>{t('serverManager.actions.crashDoctorDiag', 'Crash Doctor')}</span>
                                </button>
                            </div>
                        )}
                    </ActionDropdown>

                    {/* Console Window */}
                    <button
                        type="button"
                        onClick={() => handleShowConsole(server.id)}
                        disabled={server.status === 'stopped'}
                        className="w-7 h-7 rounded-[6px] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35 disabled:pointer-events-none flex items-center justify-center transition-colors cursor-pointer"
                        title={t('serverManager.labels.openConsole', 'Open Console')}
                    >
                        <AppWindow className="w-4 h-4" strokeWidth={1.5} />
                    </button>

                    {/* Update Dropdown */}
                    <ActionDropdown
                        align="right"
                        preferredDirection={dropdownDirection}
                        trigger={() => (
                            <button
                                type="button"
                                onClick={() => handleUpdateServer(server.id)}
                                className={cn(
                                    'relative w-7 h-7 rounded-[6px] flex items-center justify-center transition-colors cursor-pointer',
                                    isOutdated
                                        ? 'bg-amber-500/12 text-amber-500 hover:bg-amber-500/20'
                                        : updateOnStart
                                            ? 'text-emerald-500 hover:bg-[var(--surface-hover)]'
                                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                                )}
                                title={isOutdated ? t('serverManager.tooltips.updateRequired', 'New update available. Click to install.') : t('serverManager.tooltips.update', 'Update Server')}
                            >
                                <Download className="w-4 h-4" strokeWidth={1.5} />
                                {isOutdated && (
                                    <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-amber-400" aria-hidden="true" />
                                )}
                            </button>
                        )}
                    >
                        {({ close }) => (
                            <div className="w-60 bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl shadow-xl p-1.5 space-y-0.5">
                                <div className="px-2.5 py-1 text-xs font-medium text-[var(--text-muted)]">
                                    {t('serverManager.actions.steamCmdUpdates', 'SteamCMD Updates')}
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        close();
                                        handleUpdateServer(server.id);
                                    }}
                                    className="w-full text-left px-2.5 py-2 text-xs hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors flex items-center gap-2.5 font-medium cursor-pointer"
                                >
                                    <Download className="w-4 h-4 text-sky-400 shrink-0" strokeWidth={1.5} />
                                    <div className="flex flex-col min-w-0">
                                        <span>{t('serverManager.tooltips.update', 'Update Server Now')}</span>
                                        <span className="text-[11px] text-[var(--text-muted)] font-normal truncate">
                                            {t('serverManager.actions.checkApplyUpdates', 'Check and apply Steam updates')}
                                        </span>
                                    </div>
                                </button>
                                <label className="w-full text-left px-2.5 py-2 hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors flex items-center justify-between gap-2 cursor-pointer text-xs border-t border-[var(--border)]">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                        <RefreshCw className="w-4 h-4 text-emerald-500 shrink-0" strokeWidth={1.5} />
                                        <span className="font-medium truncate">{t('serverManager.buttons.updateOnStart', 'Update on Start')}</span>
                                    </div>
                                    <input
                                        type="checkbox"
                                        checked={!!serverUpdateSettings[server.id]?.update_on_start}
                                        onChange={(e) => handleToggleUpdateOnStart(server.id, e.target.checked)}
                                        className="w-4 h-4 rounded bg-[var(--bg-deep)] border-[var(--border)] text-emerald-500 focus:ring-emerald-500/40 cursor-pointer shrink-0"
                                    />
                                </label>
                                <label className="w-full text-left px-2.5 py-2 hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors flex items-center justify-between gap-2 cursor-pointer text-xs">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                        <RefreshCw className="w-4 h-4 text-amber-500 shrink-0" strokeWidth={1.5} />
                                        <span className="font-medium truncate">{t('serverManager.actions.autoUpdateRelease', 'Auto-Update on Release')}</span>
                                    </div>
                                    <input
                                        type="checkbox"
                                        checked={!!serverUpdateSettings[server.id]?.auto_update}
                                        onChange={(e) => handleToggleAutoUpdate(server.id, e.target.checked)}
                                        className="w-4 h-4 rounded bg-[var(--bg-deep)] border-[var(--border)] text-amber-500 focus:ring-amber-500/40 cursor-pointer shrink-0"
                                    />
                                </label>
                            </div>
                        )}
                    </ActionDropdown>

                    {/* More / Settings Dropdown */}
                    <ActionDropdown
                        align="right"
                        preferredDirection={dropdownDirection}
                        trigger={({ toggle }) => (
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    toggle();
                                }}
                                className="w-7 h-7 rounded-[6px] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors cursor-pointer"
                                title={t('serverManager.labels.moreOptions', 'More Options')}
                            >
                                <Settings className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                        )}
                    >
                        {({ close }) => (
                            <div className="w-56 bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl shadow-xl p-1.5 space-y-0.5">
                                <div className="px-2.5 py-1 text-xs font-medium text-[var(--text-muted)]">
                                    {t('serverManager.actions.managementConfig', 'Management & Config')}
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        close();
                                        navigate('/config', { state: { serverId: server.id } });
                                    }}
                                    className="w-full text-left px-2.5 py-2 text-xs hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors flex items-center gap-2.5 font-medium cursor-pointer"
                                >
                                    <Settings className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                    <span>{t('serverManager.actions.configEditor', 'Config Editor')}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        close();
                                        navigate('/config', { state: { serverId: server.id, initialMode: 'gus' } });
                                    }}
                                    className="w-full text-left px-2.5 py-2 text-xs hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors flex items-center gap-2.5 font-medium cursor-pointer"
                                >
                                    <FileText className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                    <span>{t('serverManager.actions.editRawIni', 'Edit Raw INI Files')}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        close();
                                        handleSyncFromIni(server.id, e);
                                    }}
                                    className="w-full text-left px-2.5 py-2 text-xs hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors flex items-center gap-2.5 font-medium cursor-pointer"
                                    title={t('serverManager.labels.syncTooltip', 'Sync Max Players, Server IP, RCON and Ports from GameUserSettings.ini or Beacon')}
                                >
                                    <RotateCw className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                    <span>{t('serverManager.actions.syncFromIni', 'Sync from INI / Beacon')}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        close();
                                        navigate('/tools/files', { state: { initialPath: server.installPath } });
                                    }}
                                    className="w-full text-left px-2.5 py-2 text-xs hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors flex items-center gap-2.5 font-medium cursor-pointer"
                                >
                                    <FolderOpen className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                    <span>{t('serverManager.actions.fileManager', 'File Manager')}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        close();
                                        handleMoveServer(server.id);
                                    }}
                                    disabled={isStopLocked}
                                    className="w-full text-left px-2.5 py-2 text-xs hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors flex items-center gap-2.5 font-medium cursor-pointer disabled:opacity-35 disabled:pointer-events-none"
                                    title={isStopLocked ? t('serverManager.move.mustBeStopped', 'Server must be stopped before moving or renaming folder.') : undefined}
                                >
                                    <FolderInput className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                    <span>{t('serverManager.actions.moveServer', 'Move / Rename Folder')}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        close();
                                        openCloneModal(server);
                                    }}
                                    className="w-full text-left px-2.5 py-2 text-xs hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors flex items-center gap-2.5 font-medium cursor-pointer"
                                >
                                    <Copy className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                    <span>{t('serverManager.actions.cloneServer', 'Clone Server')}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        close();
                                        handleOpenPresetModal('export', server.id);
                                    }}
                                    className="w-full text-left px-2.5 py-2 text-xs hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors flex items-center gap-2.5 font-medium cursor-pointer"
                                >
                                    <Layers className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                    <span>{t('serverManager.actions.exportTemplate', 'Export as Template')}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        close();
                                        handleClearModCache(server.id);
                                    }}
                                    className="w-full text-left px-2.5 py-2 text-xs hover:bg-[var(--surface-hover)] text-amber-600 dark:text-amber-400 rounded-[8px] transition-colors flex items-center gap-2.5 font-medium cursor-pointer"
                                >
                                    <RefreshCw className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                    <span>{t('serverManager.actions.clearModCache', 'Clear Mod Cache')}</span>
                                </button>
                                <div className="border-t border-[var(--border)] my-1" />
                                <button
                                    type="button"
                                    onClick={() => {
                                        close();
                                        handleInitiateDeleteServer(server);
                                    }}
                                    className="w-full text-left px-2.5 py-2 text-xs hover:bg-rose-500/10 text-rose-500 dark:text-[#e5484d] rounded-[8px] transition-colors flex items-center gap-2.5 font-medium cursor-pointer"
                                >
                                    <Trash2 className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                    <span>{t('serverManager.actions.deleteServer', 'Delete Server')}</span>
                                </button>
                            </div>
                        )}
                    </ActionDropdown>
                </div>
            </div>
        );
    };

    const renderNameAndProfile = (server: Server, compact = false) => {
        const displayName = customizations.get(server.id)?.displayName || server.name;
        return (
            <div className="min-w-0 flex-1 space-y-2">
                {editingServerId === server.id ? (
                    <div className="flex items-center gap-2 no-collapse" onClick={(e) => e.stopPropagation()}>
                        <input
                            type="text"
                            value={editServerName}
                            onChange={(e) => setEditServerName(e.target.value)}
                            onKeyDown={(e) => handleRenameKeyDown(e, server)}
                            onBlur={() => handleRenameSave(server)}
                            autoFocus
                            className="h-8 bg-[var(--bg-deep)] border border-sky-500 rounded-[8px] px-2.5 text-sm font-medium text-[var(--text-primary)] focus:outline-none w-full max-w-[260px]"
                        />
                        <button
                            type="button"
                            onClick={() => handleRenameSave(server)}
                            className="w-8 h-8 bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 rounded-[8px] shrink-0 cursor-pointer flex items-center justify-center"
                        >
                            <Check className="w-4 h-4" strokeWidth={1.5} />
                        </button>
                    </div>
                ) : (
                    <div className="flex items-center flex-wrap gap-2 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0 group/title">
                            <h3
                                className={cn(
                                    'font-medium text-[var(--text-primary)] group-hover/title:text-sky-400 transition-colors truncate cursor-pointer leading-snug',
                                    compact ? 'text-base' : 'text-base sm:text-lg'
                                )}
                                onClick={(e) => handleRenameStart(server, e)}
                                onDoubleClick={(e) => handleRenameStart(server, e)}
                                title={t('serverManager.labels.clickToRename', 'Click to rename')}
                            >
                                {displayName}
                            </h3>
                            <button
                                type="button"
                                onClick={(e) => handleRenameStart(server, e)}
                                className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-[6px] transition-colors shrink-0 cursor-pointer"
                                title={t('serverManager.labels.renameProfile', 'Rename Server Profile')}
                            >
                                <Edit2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                            </button>
                        </div>

                        {server.installPath && (
                            <button
                                type="button"
                                onClick={async (e) => {
                                    e.stopPropagation();
                                    try {
                                        await openInExplorer(server.installPath);
                                        toast.success(t('dashboard.openedFolder', 'Opened server directory in Explorer'));
                                    } catch (err) {
                                        toast.error(t('dashboard.cannotOpenFolder', { error: String(err), defaultValue: `Cannot open folder: ${err}` }));
                                    }
                                }}
                                className="inline-flex items-center gap-1.5 h-6 px-2 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-[6px] transition-colors shrink-0 cursor-pointer no-collapse text-xs"
                                title={t('serverManager.labels.openFolderOnDisk', { path: server.installPath, defaultValue: `Open real server folder on disk:\n${server.installPath}` })}
                            >
                                <FolderOpen className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                                <ExternalLink className="w-3 h-3 shrink-0 opacity-75" strokeWidth={1.5} />
                            </button>
                        )}

                        <StatusBadge status={server.status} label={getServerStatusLabel(server)} />

                        {startupProgress[server.id]?.confirmed && (server.status === 'running' || server.status === 'starting') && (
                            <Check className="w-4 h-4 text-emerald-500 shrink-0" strokeWidth={1.75} />
                        )}

                        {(server.status === 'running' || server.status === 'starting' || server.status === 'startup_timeout') && (
                            <button
                                type="button"
                                onClick={(e) => handleForceStop(server.id, e)}
                                className="h-6 px-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 dark:text-[#e5484d] border border-rose-500/25 rounded-[6px] text-xs font-medium transition-colors flex items-center gap-1 no-collapse cursor-pointer"
                                title={t('serverManager.tooltips.forceStop')}
                            >
                                <XCircle className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span>{server.status === 'starting' ? t('serverManager.buttons.cancel') : t('serverManager.buttons.forceStop')}</span>
                            </button>
                        )}
                    </div>
                )}

                {/* Metadata row */}
                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-[var(--text-secondary)]">
                    <span className="inline-flex items-center gap-1.5 truncate max-w-full" title={t('serverManager.labels.map', 'Map')}>
                        <Globe className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                        <span className="truncate">{server.config.mapName}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-mono tabular-nums" title={t('common.port', 'Port')}>
                        <Terminal className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                        <span>{t('serverManager.portInfo', { port: server.ports.gamePort, defaultValue: `Port ${server.ports.gamePort}` })}</span>
                    </span>
                    {serverVersions[server.id] && (
                        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-[var(--text-muted)] max-w-full truncate" title={t('serverManager.labels.serverBuild', 'Server Build')}>
                            <GitBranch className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                            <span className="truncate">{serverVersions[server.id]}</span>
                        </span>
                    )}
                    {isServerOutdated(server.id) && (
                        <span
                            className="inline-flex items-center gap-1.5 h-6 px-2 bg-amber-500/10 border border-amber-500/25 text-amber-600 dark:text-amber-400 rounded-[6px] text-xs font-medium"
                            title={t('serverManager.tooltips.updateAvailable', 'New version available on Steam')}
                        >
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                            <span>{t('serverManager.status.updateAvailable', 'Update Available')}</span>
                        </span>
                    )}
                </div>
            </div>
        );
    };

    const renderAutomationToggle = (
        checked: boolean,
        onChange: () => void,
        activeTrackClass: string,
        label: string,
        sublabel?: string,
        icon?: React.ReactNode
    ) => (
        <label className="flex items-center gap-2.5 cursor-pointer select-none no-collapse">
            <div className="relative flex items-center">
                <input
                    type="checkbox"
                    className="sr-only peer"
                    checked={checked}
                    onChange={onChange}
                />
                <div
                    className={cn(
                        'relative w-9 h-5 rounded-full border transition-colors duration-150',
                        checked ? activeTrackClass : 'bg-[var(--surface)] border-[var(--border-hover)]'
                    )}
                >
                    <span
                        className={cn(
                            'block w-3.5 h-3.5 rounded-full bg-white mt-[2px] transition-transform duration-150',
                            checked ? 'translate-x-[18px]' : 'translate-x-[2px]'
                        )}
                    />
                </div>
            </div>
            <div className="flex flex-col leading-tight">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                    {icon}
                    <span>{label}</span>
                </div>
                {sublabel && <span className="text-[11px] text-[var(--text-muted)] mt-0.5">{sublabel}</span>}
            </div>
        </label>
    );

    const renderDetailsSection = (server: Server, layout: 'grid' | 'list') => {
        const isMoveDisabled = server.status !== 'stopped' && server.status !== 'crashed';
        return (
            <div className="mt-4 p-4 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl space-y-4">
                <div className={cn('grid gap-3.5 text-sm', layout === 'grid' ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4')}>
                    {/* Install Path */}
                    <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                            <div className="flex items-center gap-1.5 truncate">
                                <FolderOpen className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                                <span className="font-medium text-[var(--text-secondary)] truncate">{t('serverManager.serverDetails.installPath')}</span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleMoveServer(server.id);
                                    }}
                                    disabled={isMoveDisabled}
                                    className="text-xs text-sky-500 hover:text-sky-400 flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-sky-500/10 hover:bg-sky-500/15 border border-sky-500/25 transition-colors font-medium cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                                    title={
                                        isMoveDisabled
                                            ? t('serverManager.move.mustBeStopped', 'Server must be stopped before moving or changing folder.')
                                            : t('serverManager.actions.moveFolderTooltip', 'Change folder name or move server')
                                    }
                                >
                                    <FolderInput className="w-3 h-3" strokeWidth={1.5} />
                                    <span>{t('serverManager.actions.changeFolder', 'Change / Rename')}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={async (e) => {
                                        e.stopPropagation();
                                        try {
                                            await openInExplorer(server.installPath);
                                            toast.success(t('dashboard.openedFolder', 'Opened server directory in Explorer'));
                                        } catch (err) {
                                            toast.error(t('dashboard.cannotOpenFolder', { error: String(err), defaultValue: `Cannot open folder: ${err}` }));
                                        }
                                    }}
                                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)] p-1 rounded-[4px] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                                    title={t('serverManager.labels.openInExplorer', 'Open in Explorer')}
                                >
                                    <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
                                </button>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                handleMoveServer(server.id);
                            }}
                            className="w-full flex items-center justify-between text-[var(--text-secondary)] font-mono text-xs bg-[var(--surface)] px-3 py-2 rounded-[8px] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors cursor-pointer group/path text-left"
                            title={t('serverManager.actions.clickToChangeFolder', 'Click to change folder name or move server')}
                        >
                            <span className="truncate" title={server.installPath}>{server.installPath}</span>
                            <Edit2 className="w-3.5 h-3.5 text-[var(--text-muted)] group-hover/path:text-[var(--text-primary)] shrink-0 ml-2 transition-colors" strokeWidth={1.5} />
                        </button>
                    </div>

                    {/* Max Players */}
                    <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                            <Users className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                            <span className="font-medium text-[var(--text-secondary)] truncate">{t('serverManager.serverDetails.maxPlayers')}</span>
                        </div>
                        <div className="text-[var(--text-secondary)] text-xs bg-[var(--surface)] px-3 py-2 rounded-[8px] border border-[var(--border)] truncate font-mono tabular-nums">
                            {server.config.maxPlayers} {t('serverManager.serverDetails.survivors')}
                        </div>
                    </div>

                    {/* Session Name */}
                    <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                            <PenLine className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                            <span className="font-medium text-[var(--text-secondary)] truncate">{t('serverManager.serverDetails.sessionName')}</span>
                        </div>
                        <div className="text-[var(--text-secondary)] text-xs bg-[var(--surface)] px-3 py-2 rounded-[8px] border border-[var(--border)] truncate">
                            {server.config.sessionName}
                        </div>
                    </div>

                    {/* Connection */}
                    <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                            <Network className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                            <span className="font-medium text-[var(--text-secondary)] truncate">{t('serverManager.serverDetails.connection')}</span>
                        </div>
                        <div className="text-[var(--text-secondary)] font-mono tabular-nums text-xs bg-[var(--surface)] px-3 py-2 rounded-[8px] border border-[var(--border)] truncate">
                            {getServerDisplayIp(server.ipAddress)} : {server.ports.gamePort}
                        </div>
                    </div>
                </div>

                {/* Move Progress */}
                {moveProgress[server.id] && (
                    <div className="p-3 bg-[var(--surface)] rounded-[8px] border border-[var(--border)] space-y-2">
                        <div className="flex justify-between items-center text-xs">
                            <span className="font-medium text-[var(--text-primary)]">{t('serverManager.actions.movingServer', 'Moving Server...')}</span>
                            <span className="text-[var(--text-muted)] truncate max-w-[55%]">{moveProgress[server.id].status}</span>
                        </div>
                        <div className="w-full bg-[var(--bg-deep)] rounded-full h-1.5 overflow-hidden border border-[var(--border)]">
                            <div
                                className="w-full h-full bg-sky-500 origin-left transition-transform duration-300"
                                style={{ transform: `scaleX(${Math.max(0.05, Math.min(1, moveProgress[server.id].progress / 100))})` }}
                            />
                        </div>
                        <div className="text-xs text-[var(--text-muted)] font-mono tabular-nums">
                            {Math.round(moveProgress[server.id].progress)}%
                        </div>
                    </div>
                )}

                {/* Automation Controls */}
                <div className="pt-3.5 border-t border-[var(--border)] flex flex-wrap items-center gap-x-6 gap-y-3" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                        <Cpu className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                        <span>{t('serverManager.serverDetails.automation', 'Automation')}</span>
                    </div>

                    {renderAutomationToggle(
                        server.autoStart || false,
                        () => handleToggleAutomation(server.id, 'auto_start', server.autoStart || false),
                        'bg-emerald-500 border-emerald-400/50',
                        t('serverManager.serverDetails.autoStart')
                    )}

                    {server.autoStart && (
                        <div className="flex items-center gap-2.5 bg-[var(--surface)] px-2.5 py-1 rounded-[8px] border border-[var(--border)] text-xs no-collapse tabular-nums">
                            <div className="flex items-center gap-1.5 text-[var(--text-muted)]">
                                <span>{t('serverManager.labels.delay', 'Delay:')}</span>
                                <NumberInput
                                    integer
                                    min={0}
                                    placeholder="0"
                                    value={server.startupDelay}
                                    onValueChange={async (delay) => {
                                        try {
                                            await setServerStartupConfig(server.id, delay, server.startupPriority || 0);
                                            const updated = servers.map(s => s.id === server.id ? { ...s, startupDelay: delay } : s);
                                            setServers(updated);
                                        } catch (err) {
                                            console.error("Failed to update delay:", err);
                                        }
                                    }}
                                    className="w-11 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[6px] px-1.5 py-0.5 text-[var(--text-primary)] font-mono text-center text-xs focus:outline-none focus:border-sky-500"
                                />
                                <span>s</span>
                            </div>
                            <div className="w-px h-3.5 bg-[var(--border)]" />
                            <div className="flex items-center gap-1.5 text-[var(--text-muted)]">
                                <span>{t('serverManager.labels.priority', 'Priority:')}</span>
                                <NumberInput
                                    integer
                                    min={0}
                                    placeholder="0"
                                    value={server.startupPriority}
                                    onValueChange={async (priority) => {
                                        try {
                                            await setServerStartupConfig(server.id, server.startupDelay || 0, priority);
                                            const updated = servers.map(s => s.id === server.id ? { ...s, startupPriority: priority } : s);
                                            setServers(updated);
                                        } catch (err) {
                                            console.error("Failed to update priority:", err);
                                        }
                                    }}
                                    className="w-10 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[6px] px-1.5 py-0.5 text-[var(--text-primary)] font-mono text-center text-xs focus:outline-none focus:border-sky-500"
                                />
                            </div>
                        </div>
                    )}

                    {renderAutomationToggle(
                        server.autoStop || false,
                        () => handleToggleAutomation(server.id, 'auto_stop', server.autoStop || false),
                        'bg-rose-500 border-rose-400/50',
                        t('serverManager.serverDetails.autoStop'),
                        t('serverManager.serverDetails.onConfigChange')
                    )}

                    {renderAutomationToggle(
                        !!serverUpdateSettings[server.id]?.auto_update,
                        () => handleToggleAutoUpdate(server.id, !serverUpdateSettings[server.id]?.auto_update),
                        'bg-amber-500 border-amber-400/50',
                        t('serverManager.labels.autoUpdate', 'Auto-Update'),
                        t('serverManager.labels.steamWebApiRelease', 'Steam Web API Release'),
                        <RefreshCw className={cn('w-3.5 h-3.5', serverUpdateSettings[server.id]?.auto_update ? 'text-amber-500' : 'text-[var(--text-muted)]')} strokeWidth={1.5} />
                    )}

                    {renderAutomationToggle(
                        server.intelligentMode || false,
                        () => handleToggleAutomation(server.id, 'intelligent_mode', server.intelligentMode || false),
                        'bg-sky-500 border-sky-400/50',
                        t('serverManager.serverDetails.intelligentMode'),
                        t('serverManager.serverDetails.dataSafetyLabel'),
                        <Shield className={cn('w-3.5 h-3.5', server.intelligentMode ? 'text-sky-400' : 'text-[var(--text-muted)]')} strokeWidth={1.5} />
                    )}
                </div>
            </div>
        );
    };

    const renderUpdateProgressPanel = (server: Server) => {
        const activeInstall = getLatestInstallForPath(activeInstalls, server.installPath);
        const showUpdatePanel = server.status === 'updating' || (activeInstall && (!activeInstall.isComplete || activeInstall.isError));
        if (!showUpdatePanel) return null;

        const isIndeterminate = !activeInstall || (activeInstall.progress === null && !activeInstall.isComplete && !activeInstall.isError);
        const pct = activeInstall?.progress === null || activeInstall?.progress === undefined
            ? 0
            : Math.max(0, Math.min(100, activeInstall.progress));

        return (
            <div className="mt-3 bg-[var(--bg-deep)] rounded-xl border border-sky-500/25 p-4 space-y-3" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                        {activeInstall?.isError ? (
                            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" strokeWidth={1.5} />
                        ) : (
                            <Loader2 className="w-4 h-4 text-sky-400 animate-spin shrink-0" strokeWidth={1.5} />
                        )}
                        <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                            {t('serverManager.statusBar.updateMode', 'SteamCMD Update Mode')}: {formatInstallStage(activeInstall?.stage)}
                        </span>
                    </div>
                    <span className="text-xs font-mono font-medium text-sky-400 tabular-nums shrink-0">
                        {isIndeterminate ? '—' : `${Math.round(pct)}%`}
                    </span>
                </div>

                <div className="w-full bg-[var(--surface)] rounded-full h-1.5 overflow-hidden border border-[var(--border)]">
                    <div
                        className={cn(
                            'h-full bg-sky-500 origin-left transition-transform duration-300',
                            isIndeterminate ? 'w-2/5 animate-pulse' : 'w-full'
                        )}
                        style={isIndeterminate ? undefined : { transform: `scaleX(${pct / 100})` }}
                    />
                </div>

                <p className="text-xs text-[var(--text-muted)] truncate">
                    {activeInstall?.message || t('serverManager.statusBar.preparingUpdate', 'Preparing server update pipeline...')}
                </p>

                {activeInstall?.isError && (
                    <div className="p-3 bg-rose-500/10 border border-rose-500/25 rounded-[8px] space-y-2.5">
                        <p className="text-xs text-rose-400 font-medium flex items-center gap-1.5">
                            <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                            <span>{t('serverManager.labels.updateFailed', 'Update Failed:')} {activeInstall.message || t('serverManager.labels.unknownError', 'Unknown error')}</span>
                        </p>
                        <div className="flex flex-wrap gap-2">
                            <button
                                type="button"
                                onClick={() => {
                                    removeInstall(activeInstall.jobId);
                                    handleUpdateServer(server.id);
                                }}
                                className="h-7 px-3 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-500 border border-emerald-500/30 rounded-[6px] text-xs font-medium transition-colors cursor-pointer"
                            >
                                {t('dialogs.installServer.tryAgain', 'Try Again')}
                            </button>
                            <button
                                type="button"
                                onClick={async () => {
                                    try {
                                        const { repairSteamcmd } = await import('../utils/tauri');
                                        toast.loading(t('serverManager.toast.repairingSteamcmd', 'Repairing SteamCMD...'), { id: 'repair' });
                                        await repairSteamcmd();
                                        toast.success(t('serverManager.toast.steamcmdRepaired', 'SteamCMD repaired! Try updating again.'), { id: 'repair' });
                                    } catch (e) {
                                        toast.error(t('serverManager.toast.repairFailed', { error: String(e), defaultValue: `Repair failed: ${e}` }), { id: 'repair' });
                                    }
                                }}
                                className="h-7 px-3 bg-amber-500/15 hover:bg-amber-500/25 text-amber-400 border border-amber-500/30 rounded-[6px] text-xs font-medium transition-colors cursor-pointer"
                            >
                                {t('dialogs.installServer.repairSteamcmd', 'Repair SteamCMD')}
                            </button>
                            <button
                                type="button"
                                onClick={() => removeInstall(server.installPath)}
                                className="h-7 px-3 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] border border-[var(--border)] rounded-[6px] text-xs font-medium transition-colors cursor-pointer"
                            >
                                {t('common.dismiss', 'Dismiss')}
                            </button>
                        </div>
                    </div>
                )}

                <div className="border-t border-[var(--border)] pt-2.5">
                    <button
                        type="button"
                        onClick={() => setShowUpdateConsole(prev => ({ ...prev, [server.id]: !prev[server.id] }))}
                        className="flex items-center gap-2 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors select-none font-medium cursor-pointer"
                    >
                        <Terminal className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                        <span>{showUpdateConsole[server.id] ? t('serverManager.statusBar.hideLogs', 'Hide Console Logs') : t('serverManager.statusBar.showLogs', 'Show Console Logs')}</span>
                        <span className="text-xs bg-[var(--surface)] border border-[var(--border)] px-1.5 py-0.5 rounded-[4px] text-[var(--text-muted)] font-mono tabular-nums">
                            {activeInstall?.logs?.length || 0} {t('common.lines', 'lines')}
                        </span>
                    </button>

                    {showUpdateConsole[server.id] && (
                        <div className="mt-2 bg-[#0f0f10] rounded-[8px] p-3 font-mono text-xs h-40 overflow-y-auto border border-[var(--border)] space-y-1 select-text">
                            {!activeInstall || activeInstall.logs.length === 0 ? (
                                <div className="text-[var(--text-muted)]">{t('serverManager.statusBar.waitingOutput', 'Waiting for SteamCMD stream output...')}</div>
                            ) : (
                                activeInstall.logs.map((log, i) => (
                                    <div key={i} className="flex gap-2.5 items-start leading-relaxed">
                                        <span className="text-[var(--text-muted)] select-none shrink-0 tabular-nums">{log.timestamp}</span>
                                        <span className={cn(
                                            'break-all',
                                            log.lineType === 'error' && 'text-rose-400',
                                            log.lineType === 'success' && 'text-emerald-400',
                                            log.lineType === 'warning' && 'text-amber-400',
                                            log.lineType === 'progress' && 'text-sky-400',
                                            log.lineType === 'info' && 'text-[var(--text-secondary)]'
                                        )}>
                                            {log.line}
                                        </span>
                                    </div>
                                ))
                            )}
                        </div>
                    )}
                </div>
            </div>
        );
    };

    const renderEmbeddedConsolePanel = (server: Server) => {
        if (!expandedConsoles[server.id] && !(serverLogs[server.id]?.length > 0)) return null;

        return (
            <div className="mt-4 border-t border-[var(--border)] pt-3.5" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between mb-2">
                    <button
                        type="button"
                        onClick={() => toggleConsole(server.id)}
                        className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors no-collapse cursor-pointer"
                    >
                        <Terminal className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                        <span>{t('serverManager.serverDetails.consoleOutput')}</span>
                        {expandedConsoles[server.id] ? (
                            <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.5} />
                        ) : (
                            <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.5} />
                        )}
                    </button>

                    {(server.status === 'running' || server.status === 'online' || server.status === 'starting') && (
                        <button
                            type="button"
                            onClick={() => handleShowConsole(server.id)}
                            className="flex items-center gap-1.5 h-7 px-2.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-[6px] text-xs font-medium transition-colors no-collapse cursor-pointer"
                            title={t('serverManager.tooltips.showConsoleBtn')}
                        >
                            <AppWindow className="w-3.5 h-3.5" strokeWidth={1.5} />
                            <span>{t('serverManager.serverDetails.showConsole')}</span>
                        </button>
                    )}
                </div>

                {expandedConsoles[server.id] && (
                    <div
                        ref={el => { consoleRefs.current[server.id] = el; }}
                        className="bg-[#0f0f10] rounded-[8px] p-3 font-mono text-xs h-44 overflow-y-auto border border-[var(--border)] tabular-nums"
                    >
                        {(serverLogs[server.id] || []).length === 0 ? (
                            <p className="text-[var(--text-muted)]">{t('serverManager.serverDetails.waitingOutput')}</p>
                        ) : (
                            (serverLogs[server.id] || []).map((lineItem, idx) => {
                                let line = '';
                                if (typeof lineItem === 'string') {
                                    line = lineItem;
                                } else if (lineItem !== null && lineItem !== undefined) {
                                    line = JSON.stringify(lineItem) || '';
                                }

                                let colorClass = 'text-[var(--text-secondary)]';
                                let prefixColor = '';
                                const colonIdx = line.indexOf(':');
                                const prefix = colonIdx > 0 && colonIdx < 30 ? line.substring(0, colonIdx).trim() : '';

                                if (
                                    line.includes('Error') || line.includes('error') ||
                                    line.includes('Failed') || line.includes('failed') ||
                                    line.includes('FAIL') || line.includes("Couldn't") || line.includes('No machine id')
                                ) {
                                    colorClass = 'text-rose-400';
                                } else if (line.includes('Warning') || line.includes('warning')) {
                                    colorClass = 'text-amber-400';
                                } else if (
                                    line.includes('successfully') || line.includes('Success') || line.includes('success') ||
                                    line.includes('Started') || line.includes('Initialized') ||
                                    line.includes('Complete') || line.includes('Done') ||
                                    line.includes('[online]') || line.includes('Full Startup')
                                ) {
                                    colorClass = 'text-emerald-400';
                                } else if (prefix === 'CFCore') {
                                    prefixColor = 'text-sky-400';
                                    colorClass = 'text-sky-300';
                                } else if (line.includes('Server:') || line.includes('Status')) {
                                    colorClass = 'text-sky-400';
                                } else if (line.includes('Player') || line.includes('connected') || line.includes('joined') || line.includes('disconnected')) {
                                    colorClass = 'text-sky-300';
                                } else if (prefix === 'None') {
                                    prefixColor = 'text-[var(--text-muted)]';
                                } else if (prefix === 'LogNet' || prefix === 'LogInit') {
                                    prefixColor = 'text-emerald-400';
                                    colorClass = 'text-[var(--text-primary)]';
                                }

                                if (prefixColor && colonIdx > 0) {
                                    return (
                                        <div key={idx} className="py-0.5 break-all leading-relaxed">
                                            <span className={prefixColor}>{line.substring(0, colonIdx + 1)}</span>
                                            <span className={colorClass}>{line.substring(colonIdx + 1)}</span>
                                        </div>
                                    );
                                }

                                return (
                                    <div key={idx} className={cn('py-0.5 break-all leading-relaxed', colorClass)}>
                                        {line}
                                    </div>
                                );
                            })
                        )}
                    </div>
                )}
            </div>
        );
    };

    const renderGridCard = (server: Server, _index: number, provided: any, snapshot: any) => {
        const isSelected = selectedServers.includes(server.id);
        return (
            <div
                ref={provided.innerRef}
                {...provided.draggableProps}
                style={{
                    ...provided.draggableProps.style,
                    zIndex: snapshot.isDragging ? 100 : undefined,
                }}
                className={cn(
                    'bg-[var(--surface)] border rounded-xl p-5 relative group flex flex-col transition-colors duration-150 cursor-pointer hover:z-30 z-10',
                    snapshot.isDragging
                        ? 'border-sky-500/60 ring-2 ring-sky-500/20 cursor-grabbing z-[100]'
                        : isSelected
                            ? 'border-sky-500/45'
                            : 'border-[var(--border)] hover:border-[var(--border-hover)]'
                )}
                onClick={(e) => toggleCollapse(server.id, e)}
            >
                <div className="flex items-start justify-between gap-3 mb-4">
                    <div className="flex items-center gap-2 h-6 shrink-0">
                        <div
                            {...provided.dragHandleProps}
                            className="flex items-center justify-center w-5 h-5 cursor-grab text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors no-collapse shrink-0"
                            onClick={(e) => e.stopPropagation()}
                            title={t('serverManager.labels.dragToReorder', 'Drag to reorder')}
                        >
                            <GripVertical className="w-4 h-4" strokeWidth={1.5} />
                        </div>

                        <label className="relative flex items-center justify-center w-5 h-5 cursor-pointer no-collapse shrink-0" onClick={(e) => e.stopPropagation()}>
                            <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => handleSelectServer(server.id)}
                                className="sr-only"
                            />
                            <div className={cn(
                                'w-4 h-4 rounded-[4px] border flex items-center justify-center transition-colors',
                                isSelected
                                    ? 'bg-sky-500 border-sky-500 text-slate-950'
                                    : 'border-[var(--border)] bg-[var(--bg-deep)] hover:border-sky-500/50'
                            )}>
                                {isSelected && <Check className="w-3 h-3 stroke-[2.5]" />}
                            </div>
                        </label>

                        {renderStatusDot(server.status)}
                    </div>

                    {renderNameAndProfile(server, true)}

                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            setCollapsedServers(prev => ({ ...prev, [server.id]: !prev[server.id] }));
                        }}
                        className="w-7 h-7 rounded-[6px] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors shrink-0 cursor-pointer no-collapse"
                        aria-label={collapsedServers[server.id] ? t('common.expandAll', 'Expand') : t('common.collapseAll', 'Collapse')}
                    >
                        {collapsedServers[server.id] ? <ChevronDown className="w-4 h-4" strokeWidth={1.5} /> : <ChevronUp className="w-4 h-4" strokeWidth={1.5} />}
                    </button>
                </div>

                {/* Action Footer Pod */}
                <div className="pt-3 border-t border-[var(--border)] flex items-center justify-between gap-2 no-collapse mt-auto">
                    {renderActionToolbar(server, 'down')}
                </div>

                <ServerTimedShutdownBanner serverId={server.id} className="mt-3" />

                <AnimatePresence initial={false}>
                    {!collapsedServers[server.id] && (
                        <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.18 }}
                            className="overflow-hidden"
                        >
                            {renderDetailsSection(server, 'grid')}
                            {renderUpdateProgressPanel(server)}
                            <ServerStatusBar serverId={server.id} serverType="ASA" />
                            {renderEmbeddedConsolePanel(server)}
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
        );
    };

    return (
        <div className="space-y-5">
            {/* Header */}
            <PageHeader
                icon={ServerIcon}
                engine="ASA"
                title={t('serverManager.title', 'Server Manager')}
                subtitle={t('serverManager.subtitle', 'Deploy, configure, and manage your ARK servers')}
                meta={
                    <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
                        {latestPublicVersion && (
                            <span className="inline-flex items-center min-h-[28px] px-2.5 py-1 rounded-[6px] bg-[var(--bg-deep)] border border-[var(--border)] text-xs font-mono tabular-nums text-[var(--text-secondary)] max-w-full leading-tight break-words">
                                {t('serverManager.labels.latestPublicBuild', 'Latest public build:')} {latestPublicVersion}
                            </span>
                        )}
                        <button
                            type="button"
                            onClick={() => setShowGuide(!showGuide)}
                            className={cn(
                                'w-7 h-7 rounded-[6px] border flex items-center justify-center transition-colors cursor-pointer shrink-0',
                                showGuide
                                    ? cn(engineTokens.accentSoftBg, engineTokens.accentBorder, engineTokens.accentText)
                                    : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                            )}
                            title={showGuide ? t('serverManager.statusBar.hideGuide', 'Hide Search Guide') : t('serverManager.statusBar.showGuide', 'Show Search Guide')}
                        >
                            <HelpCircle className="w-4 h-4" strokeWidth={1.5} />
                        </button>
                    </div>
                }
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        {/* View Mode Switcher */}
                        <div className="inline-flex items-center h-9 bg-[var(--bg-deep)] p-[3px] gap-0.5 rounded-[8px] border border-[var(--border)]">
                            <button
                                type="button"
                                onClick={() => toggleViewMode('grid')}
                                className={cn(
                                    'flex items-center gap-1.5 h-7 px-2.5 rounded-[5px] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap border',
                                    viewMode === 'grid'
                                        ? 'bg-[var(--surface-hover)] text-[var(--text-primary)] border-[var(--border-hover)]'
                                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-transparent'
                                )}
                                title={t('serverManager.labels.gridViewTooltip', 'Grid view')}
                            >
                                <LayoutGrid className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                                <span>{t('serverManager.labels.grid', 'Grid')}</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => toggleViewMode('list')}
                                className={cn(
                                    'flex items-center gap-1.5 h-7 px-2.5 rounded-[5px] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap border',
                                    viewMode === 'list'
                                        ? 'bg-[var(--surface-hover)] text-[var(--text-primary)] border-[var(--border-hover)]'
                                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-transparent'
                                )}
                                title={t('serverManager.labels.listViewTooltip', 'List view')}
                            >
                                <LayoutList className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                                <span>{t('serverManager.labels.list', 'List')}</span>
                            </button>
                        </div>

                        <button
                            type="button"
                            onClick={() => setShowImportDialog(true)}
                            className="flex items-center gap-2 h-9 px-3 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] transition-colors text-xs font-medium whitespace-nowrap cursor-pointer"
                        >
                            <Download className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                            <span>{t('serverManager.buttons.importExisting')}</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setShowNonDedicatedImport(true)}
                            className="flex items-center gap-2 h-9 px-3 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] transition-colors text-xs font-medium whitespace-nowrap cursor-pointer"
                        >
                            <FolderInput className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                            <span>{t('serverManager.buttons.importSave')}</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => handleOpenPresetModal('library')}
                            className="flex items-center gap-2 h-9 px-3 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] transition-colors text-xs font-medium whitespace-nowrap cursor-pointer"
                            title={t('serverManager.labels.templatesTooltip', 'Server Templates & Presets: export, import, and apply server rates, INIs, and modpacks')}
                        >
                            <Layers className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                            <span>{t('serverManager.labels.templates', 'Templates & Presets')}</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setDraftOpen(true)}
                            className={cn(
                                'flex items-center gap-2 h-9 px-4 rounded-[8px] text-xs font-medium whitespace-nowrap cursor-pointer transition-colors',
                                engineTokens.primaryButton
                            )}
                        >
                            <Plus className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                            <span>{t('serverManager.buttons.deployServer')}</span>
                        </button>
                    </div>
                }
            />

            {/* Server Listing Guide (Collapsible) */}
            <AnimatePresence>
                {showGuide && (
                    <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.2 }}
                        className="overflow-hidden"
                    >
                        <div className="rounded-xl p-5 border border-[var(--border)] bg-[var(--surface)] space-y-4">
                            <h5 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                                <HelpCircle className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                                {t('serverManager.statusBar.guideTitle', 'Guide: How to Find Your Server in the In-Game Browser')}
                            </h5>
                            <div className="text-sm text-[var(--text-secondary)] space-y-3 leading-relaxed max-w-4xl">
                                <p className="flex items-start gap-3">
                                    <span className="flex items-center justify-center w-6 h-6 rounded-[6px] bg-[var(--bg-deep)] text-xs font-mono tabular-nums font-medium text-[var(--text-primary)] shrink-0 mt-0.5 border border-[var(--border)]">1</span>
                                    <span>
                                        {t('serverManager.guide.step1a', 'To find the server in the server list, you first need to enter')} <code className="bg-[var(--bg-deep)] border border-[var(--border)] px-2 py-0.5 rounded-[4px] font-mono text-sky-400 select-text">Ark.UseServerList 0</code> {t('serverManager.guide.step1b', 'in the in-game console.')}
                                    </span>
                                </p>
                                <div className="flex items-start gap-3">
                                    <span className="flex items-center justify-center w-6 h-6 rounded-[6px] bg-[var(--bg-deep)] text-xs font-mono tabular-nums font-medium text-[var(--text-primary)] shrink-0 mt-0.5 border border-[var(--border)]">2</span>
                                    <div>
                                        <span>{t('serverManager.guide.step2a', 'Then, under the')} <strong className="text-[var(--text-primary)]">Unofficial</strong> {t('serverManager.guide.step2b', 'tab, enable the checkboxes at the bottom:')}</span>
                                        <ul className="list-disc pl-5 mt-2 space-y-1 text-[var(--text-secondary)]">
                                            <li>{t('serverManager.guide.enable', 'Enable')} <strong className="text-[var(--text-primary)]">Show Password Protected Servers</strong> {t('serverManager.guide.ifPassword', '(if your server has a password).')}</li>
                                            <li>{t('serverManager.guide.enable', 'Enable')} <strong className="text-[var(--text-primary)]">Show Player Servers</strong>.</li>
                                            <li>{t('serverManager.guide.crossplayA', 'If the server is set to crossplay, enable the crossplay-related checkboxes. If it is')} <strong className="text-amber-500">{t('serverManager.guide.not', 'not')}</strong> {t('serverManager.guide.crossplayB', 'a crossplay server, make sure to enable the')} <strong className="text-[var(--text-primary)]">PC-Only Online Multiplayer</strong> {t('serverManager.guide.checkbox', 'checkbox.')}</li>
                                        </ul>
                                    </div>
                                </div>
                                <p className="flex items-start gap-3">
                                    <span className="flex items-center justify-center w-6 h-6 rounded-[6px] bg-[var(--bg-deep)] text-xs font-mono tabular-nums font-medium text-[var(--text-primary)] shrink-0 mt-0.5 border border-[var(--border)]">3</span>
                                    <span>
                                        {t('serverManager.guide.step3', 'After that, you can search for your server name in the top right search bar.')}
                                    </span>
                                </p>
                                <div className="border border-[var(--border)] rounded-xl overflow-hidden bg-[var(--bg-deep)] max-w-4xl">
                                    <img
                                        src={serverBrowserGuide}
                                        alt={t('serverManager.guide.imageAlt', 'ARK: Survival Ascended Server List Browser Settings Guide')}
                                        className="w-full h-auto object-cover"
                                    />
                                </div>
                                <div className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-[10px] p-4 text-xs text-[var(--text-secondary)]">
                                    <strong className="text-[var(--text-primary)] font-medium block mb-1">{t('serverManager.guide.filtersTitle', 'Additional Filters & Mods Checklist:')}</strong>
                                    {t('serverManager.guide.filtersA', 'Make sure that the server filters for')} <strong className="text-[var(--text-primary)]">Maps</strong> {t('serverManager.guide.and', 'and')} <strong className="text-[var(--text-primary)]">PvP/PvE</strong> {t('serverManager.guide.filtersB', 'are either set to')} <strong className="text-[var(--text-primary)]">All</strong> {t('serverManager.guide.filtersC', "or match your server's current settings exactly, and that the list is not being filtered by any active mods.")}
                                </div>
                                <div className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-[10px] p-4 text-xs text-[var(--text-secondary)] leading-relaxed">
                                    <strong className="text-[var(--text-primary)] font-medium flex items-center gap-2 mb-1.5">
                                        <Globe className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                                        <span>{t('serverManager.guide.consoleTitle', 'Console (PS5 / Xbox) & Local LAN Direct Connect:')}</span>
                                    </strong>
                                    {t('serverManager.guide.consoleA', 'If console or LAN players receive')} <span className="text-amber-400 font-mono">"Login Failed, Connection Lost"</span> {t('serverManager.guide.consoleB', 'when clicking the server from the browser (caused by router NAT loopback), they can direct-connect in seconds:')}
                                    <ol className="list-decimal pl-5 mt-1.5 space-y-1 text-[var(--text-secondary)]">
                                        <li>{t('serverManager.guide.consoleStep1a', 'On console, go to')} <strong className="text-[var(--text-primary)]">Settings</strong> → <strong className="text-[var(--text-primary)]">Advanced</strong> {t('serverManager.guide.consoleStep1b', 'and toggle')} <strong className="text-sky-400">Console Access: ON</strong>.</li>
                                        <li>{t('serverManager.guide.press', 'Press')} <kbd className="bg-[var(--surface)] px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] text-xs font-mono text-[var(--text-primary)]">L1 + R1 + Square + Triangle</kbd> {t('serverManager.guide.consoleStep2', '(or Options → console icon) in the main menu.')}</li>
                                        <li>{t('serverManager.guide.type', 'Type')} <code className="bg-[var(--surface)] px-2 py-0.5 rounded-[4px] border border-[var(--border)] text-sky-400 font-mono">open &lt;Host_Local_IP&gt;:7777</code> {t('serverManager.guide.eg', '(e.g.')} <code className="text-emerald-400 font-mono">open 192.168.1.50:7777</code>) {t('serverManager.guide.consoleStep3', 'and press enter to connect directly across your home network.')}</li>
                                    </ol>
                                </div>
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Server Organization Bar */}
            {servers.length > 0 && (
                <ServerOrganizationBar
                    serversCount={servers.length}
                    selectedFolderId={selectedFolderId}
                    onSelectFolderId={setSelectedFolderId}
                />
            )}

            {/* Bulk Actions Bar */}
            {servers.length > 0 && (
                <div className="sticky top-3 z-20 flex flex-col xl:flex-row items-start xl:items-center justify-between bg-[var(--surface)] border border-[var(--border)] rounded-xl p-3 gap-3">
                    <label className="flex items-center gap-2.5 text-sm text-[var(--text-primary)] cursor-pointer select-none whitespace-nowrap shrink-0 px-1">
                        <div className="relative flex items-center justify-center w-5 h-5 shrink-0">
                            <input
                                type="checkbox"
                                checked={servers.length > 0 && selectedServers.length === servers.length}
                                onChange={handleSelectAll}
                                className="sr-only"
                            />
                            <div className={cn(
                                'w-4 h-4 rounded-[4px] border flex items-center justify-center transition-colors',
                                servers.length > 0 && selectedServers.length === servers.length
                                    ? 'bg-sky-500 border-sky-500 text-slate-950'
                                    : 'border-[var(--border)] bg-[var(--bg-deep)] hover:border-sky-500/50'
                            )}>
                                {servers.length > 0 && selectedServers.length === servers.length && <Check className="w-3 h-3 stroke-[2.5]" />}
                            </div>
                        </div>
                        <span className="font-medium text-xs sm:text-sm text-[var(--text-primary)] tabular-nums whitespace-nowrap">
                            {selectedServers.length > 0
                                ? t('serverManager.buttons.selectedCount', { count: selectedServers.length })
                                : t('serverManager.buttons.selectAll')}
                        </span>
                    </label>

                    <div className="flex flex-wrap items-center gap-2 w-full xl:w-auto xl:justify-end">
                        {/* Lifecycle Cluster */}
                        <div className="flex flex-wrap items-center gap-1.5">
                            <button
                                type="button"
                                onClick={handleBulkStart}
                                disabled={selectedServers.length === 0}
                                className="group flex items-center gap-1.5 h-8 px-3 bg-[var(--bg-deep)] hover:bg-emerald-500/12 text-[var(--text-secondary)] hover:text-emerald-500 border border-[var(--border)] hover:border-emerald-500/30 rounded-[8px] transition-colors text-xs font-medium disabled:opacity-35 disabled:pointer-events-none cursor-pointer whitespace-nowrap"
                            >
                                <Play className="w-3.5 h-3.5 text-[var(--text-muted)] group-hover:text-emerald-500 transition-colors shrink-0" strokeWidth={1.5} />
                                <span>{t('serverManager.buttons.startSelected')}</span>
                            </button>
                            <button
                                type="button"
                                onClick={handleStartAll}
                                className="group flex items-center gap-1.5 h-8 px-3 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] transition-colors text-xs font-medium cursor-pointer whitespace-nowrap"
                            >
                                <Play className="w-3.5 h-3.5 text-[var(--text-muted)] group-hover:text-sky-400 transition-colors shrink-0" strokeWidth={1.5} />
                                <span>{t('serverManager.buttons.startAll')}</span>
                            </button>
                            <button
                                type="button"
                                onClick={handleBulkStop}
                                disabled={selectedServers.length === 0}
                                className="group flex items-center gap-1.5 h-8 px-3 bg-[var(--bg-deep)] hover:bg-rose-500/12 text-[var(--text-secondary)] hover:text-rose-400 border border-[var(--border)] hover:border-rose-500/30 rounded-[8px] transition-colors text-xs font-medium disabled:opacity-35 disabled:pointer-events-none cursor-pointer whitespace-nowrap"
                            >
                                <Square className="w-3.5 h-3.5 text-[var(--text-muted)] group-hover:text-rose-400 transition-colors shrink-0" strokeWidth={1.5} />
                                <span>{t('serverManager.buttons.stopSelected', 'Stop Selected')}</span>
                            </button>
                            <button
                                type="button"
                                onClick={handleStopAll}
                                className="group flex items-center gap-1.5 h-8 px-3 bg-[var(--bg-deep)] hover:bg-rose-500/12 text-[var(--text-secondary)] hover:text-rose-400 border border-[var(--border)] hover:border-rose-500/30 rounded-[8px] transition-colors text-xs font-medium cursor-pointer whitespace-nowrap"
                            >
                                <Square className="w-3.5 h-3.5 text-[var(--text-muted)] group-hover:text-rose-400 transition-colors shrink-0" strokeWidth={1.5} />
                                <span>{t('serverManager.buttons.stopAll', 'Stop All')}</span>
                            </button>
                        </div>

                        {/* Maintenance & Profile Cluster */}
                        <div className="flex flex-wrap items-center gap-1.5">
                            <button
                                type="button"
                                onClick={handleBulkUpdateSelected}
                                disabled={selectedServers.length === 0}
                                className="flex items-center gap-1.5 h-8 px-3 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] transition-colors text-xs font-medium disabled:opacity-35 disabled:pointer-events-none cursor-pointer whitespace-nowrap"
                                title={t('serverManager.labels.updateSelectedTooltip', 'Update selected servers concurrently in parallel')}
                            >
                                <Download className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                <span>{t('serverManager.buttons.updateSelected', 'Update Selected')}</span>
                            </button>
                            {servers.some(s => isServerOutdated(s.id)) && (
                                <button
                                    type="button"
                                    onClick={handleUpdateAllOutdated}
                                    className="flex items-center gap-1.5 h-8 px-3 bg-amber-500/12 hover:bg-amber-500/20 text-amber-500 border border-amber-500/30 rounded-[8px] transition-colors text-xs font-medium cursor-pointer whitespace-nowrap"
                                    title={t('serverManager.labels.updateOutdatedTooltip', 'Update all outdated servers simultaneously in parallel')}
                                >
                                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                                    <span>{t('serverManager.buttons.updateOutdated', 'Update Outdated')}</span>
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={handleBulkMoveServers}
                                disabled={selectedServers.length === 0}
                                className="flex items-center gap-1.5 h-8 px-3 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] transition-colors text-xs font-medium disabled:opacity-35 disabled:pointer-events-none cursor-pointer whitespace-nowrap"
                            >
                                <FolderInput className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                <span>{t('serverManager.buttons.moveSelected', 'Move Selected')}</span>
                            </button>
                            <button
                                type="button"
                                onClick={(e) => handleExportProfile(undefined, e)}
                                disabled={selectedServers.length === 0 && servers.length === 0}
                                className="flex items-center gap-1.5 h-8 px-3 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] transition-colors text-xs font-medium disabled:opacity-35 disabled:pointer-events-none cursor-pointer whitespace-nowrap"
                                title={t('serverManager.labels.exportProfileTooltip', 'Export selected server configuration profile to JSON')}
                            >
                                <Download className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                <span>{t('serverManager.labels.exportProfile', 'Export Profile')}</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Server List */}
            {servers.length === 0 ? (
                <div className="rounded-xl p-12 text-center border border-[var(--border)] bg-[var(--surface)]">
                    <div className="w-12 h-12 bg-[var(--bg-deep)] rounded-xl flex items-center justify-center mx-auto mb-4 border border-[var(--border)]">
                        <ServerIcon className="w-6 h-6 text-[var(--text-muted)]" strokeWidth={1.5} />
                    </div>
                    <h3 className="text-lg font-medium text-[var(--text-primary)] mb-2">{t('serverManager.emptyState.title', 'No Servers Found')}</h3>
                    <p className="text-sm text-[var(--text-secondary)] mb-6 max-w-md mx-auto">
                        {t('serverManager.emptyState.description', 'Get started by deploying your first ARK: Survival Ascended server.')}
                    </p>
                    <div className="flex justify-center">
                        <button
                            type="button"
                            onClick={() => setDraftOpen(true)}
                            className={cn('h-9 px-5 rounded-[8px] text-xs font-medium transition-colors cursor-pointer flex items-center gap-2', engineTokens.primaryButton)}
                        >
                            <Plus className="w-4 h-4" strokeWidth={1.75} />
                            <span>{t('serverManager.buttons.installFirst', 'Deploy Server')}</span>
                        </button>
                    </div>
                </div>
            ) : (
                <div className="grid gap-4">
                    <DragDropContext onDragEnd={handleDragEnd}>
                        <Droppable droppableId="server-list">
                            {(provided) => (
                                <div
                                    className={cn(
                                        'grid gap-4 items-start',
                                        viewMode === 'grid'
                                            ? 'grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3'
                                            : 'grid-cols-1'
                                    )}
                                    {...provided.droppableProps}
                                    ref={provided.innerRef}
                                >
                                    {orderedServers.map((server, index) => (
                                        <Draggable key={server.id.toString()} draggableId={server.id.toString()} index={index}>
                                            {(provided, snapshot) => {
                                                if (viewMode === 'grid') {
                                                    return renderGridCard(server, index, provided, snapshot);
                                                }
                                                const isSelected = selectedServers.includes(server.id);
                                                return (
                                                    <div
                                                        ref={provided.innerRef}
                                                        {...provided.draggableProps}
                                                        style={{
                                                            ...provided.draggableProps.style,
                                                            zIndex: snapshot.isDragging ? 100 : undefined,
                                                        }}
                                                        className={cn(
                                                            'bg-[var(--surface)] border rounded-xl p-5 relative group transition-colors duration-150 cursor-pointer hover:z-30 z-10',
                                                            snapshot.isDragging
                                                                ? 'border-sky-500/60 ring-2 ring-sky-500/20 cursor-grabbing z-[100]'
                                                                : isSelected
                                                                    ? 'border-sky-500/45'
                                                                    : 'border-[var(--border)] hover:border-[var(--border-hover)]'
                                                        )}
                                                        onClick={(e) => toggleCollapse(server.id, e)}
                                                    >
                                                        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                                                            <div className="flex items-start justify-between gap-3 flex-1 min-w-0">
                                                                <div className="flex items-start gap-3 flex-1 min-w-0">
                                                                    <div className="flex items-center gap-2 h-6 shrink-0">
                                                                        <div
                                                                            {...provided.dragHandleProps}
                                                                            className="flex items-center justify-center w-5 h-5 cursor-grab text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors no-collapse shrink-0"
                                                                            onClick={(e) => e.stopPropagation()}
                                                                            title={t('serverManager.labels.dragToReorder', 'Drag to reorder')}
                                                                        >
                                                                            <GripVertical className="w-4 h-4" strokeWidth={1.5} />
                                                                        </div>

                                                                        <label className="relative flex items-center justify-center w-5 h-5 cursor-pointer no-collapse shrink-0" onClick={(e) => e.stopPropagation()}>
                                                                            <input
                                                                                type="checkbox"
                                                                                checked={isSelected}
                                                                                onChange={() => handleSelectServer(server.id)}
                                                                                className="sr-only"
                                                                            />
                                                                            <div className={cn(
                                                                                'w-4 h-4 rounded-[4px] border flex items-center justify-center transition-colors',
                                                                                isSelected
                                                                                    ? 'bg-sky-500 border-sky-500 text-slate-950'
                                                                                    : 'border-[var(--border)] bg-[var(--bg-deep)] hover:border-sky-500/50'
                                                                            )}>
                                                                                {isSelected && <Check className="w-3 h-3 stroke-[2.5]" />}
                                                                            </div>
                                                                        </label>

                                                                        {renderStatusDot(server.status)}
                                                                    </div>

                                                                    {renderNameAndProfile(server, false)}
                                                                </div>

                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        setCollapsedServers(prev => ({ ...prev, [server.id]: !prev[server.id] }));
                                                                    }}
                                                                    className="xl:hidden w-7 h-7 rounded-[6px] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors shrink-0 cursor-pointer no-collapse"
                                                                    aria-label={collapsedServers[server.id] ? t('common.expandAll', 'Expand') : t('common.collapseAll', 'Collapse')}
                                                                >
                                                                    {collapsedServers[server.id] ? <ChevronDown className="w-4 h-4" strokeWidth={1.5} /> : <ChevronUp className="w-4 h-4" strokeWidth={1.5} />}
                                                                </button>
                                                            </div>

                                                            <div className="flex items-center justify-between xl:justify-end gap-3 pt-3 border-t border-[var(--border)] xl:pt-0 xl:border-t-0 shrink-0 no-collapse">
                                                                {renderActionToolbar(server, 'down')}
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        setCollapsedServers(prev => ({ ...prev, [server.id]: !prev[server.id] }));
                                                                    }}
                                                                    className="hidden xl:flex w-7 h-7 rounded-[6px] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] items-center justify-center transition-colors shrink-0 cursor-pointer no-collapse"
                                                                    aria-label={collapsedServers[server.id] ? t('common.expandAll', 'Expand') : t('common.collapseAll', 'Collapse')}
                                                                >
                                                                    {collapsedServers[server.id] ? <ChevronDown className="w-4 h-4" strokeWidth={1.5} /> : <ChevronUp className="w-4 h-4" strokeWidth={1.5} />}
                                                                </button>
                                                            </div>
                                                        </div>

                                                        <ServerTimedShutdownBanner serverId={server.id} className="mt-3" />

                                                        <AnimatePresence initial={false}>
                                                            {!collapsedServers[server.id] && (
                                                                <motion.div
                                                                    initial={{ height: 0, opacity: 0 }}
                                                                    animate={{ height: 'auto', opacity: 1 }}
                                                                    exit={{ height: 0, opacity: 0 }}
                                                                    transition={{ duration: 0.18 }}
                                                                    className="overflow-hidden"
                                                                >
                                                                    {renderDetailsSection(server, 'list')}
                                                                    {renderUpdateProgressPanel(server)}
                                                                    <ServerStatusBar serverId={server.id} serverType="ASA" />
                                                                    {renderEmbeddedConsolePanel(server)}
                                                                </motion.div>
                                                            )}
                                                        </AnimatePresence>
                                                    </div>
                                                );
                                            }}
                                        </Draggable>
                                    ))}
                                    {provided.placeholder}
                                </div>
                            )}
                        </Droppable>
                    </DragDropContext>
                </div>
            )}

            {/* Import Server Dialog */}
            {showImportDialog && (
                <ImportServerDialog onClose={handleDialogClose} />
            )}

            {/* Non-Dedicated Import Dialog */}
            {showNonDedicatedImport && (
                <ImportNonDedicatedDialog onClose={handleDialogClose} servers={servers} />
            )}

            {/* Export Profile Modal */}
            <ExportProfileModal
                isOpen={showExportModal}
                onClose={() => setShowExportModal(false)}
                servers={servers}
                initialSelectedServerIds={exportTargetServerIds}
            />

            {/* Server Preset & Template Hub Modal */}
            <ServerPresetModal
                isOpen={showPresetModal}
                onClose={() => setShowPresetModal(false)}
                servers={servers}
                initialServerId={presetModalInitialServerId}
                initialTab={presetModalInitialTab}
                onCreateServerFromPreset={handleCreateServerFromPreset}
            />

            {/* Clone Options Modal */}
            {cloneModalServer && (
                <CloneOptionsModal
                    isOpen={true}
                    onClose={() => setCloneModalServer(null)}
                    sourceServer={cloneModalServer}
                    allServers={servers}
                    onCloneServer={handleCloneServer}
                    onTransferSettings={handleTransferSettings}
                    onExtractData={handleExtractData}
                />
            )}

            {/* Delete Confirmation Dialog */}
            <ConfirmDialog
                isOpen={!!deleteConfirmServer}
                onClose={() => { setDeleteConfirmServer(null); setDeleteSaveInfo(null); }}
                onConfirm={confirmDeleteServer}
                title={t('serverManager.confirmDelete')}
                message={
                    deleteConfirmServer ? (
                        deleteSaveInfo?.has_saves ? (
                            `${t('serverManager.confirmDeleteMsg', { name: deleteConfirmServer.name })}\n\n${t('serverManager.labels.deleteSaveWarning', { players: deleteSaveInfo.player_count, tribes: deleteSaveInfo.tribe_count, defaultValue: 'WARNING: Active save data detected ({{players}} players, {{tribes}} tribes). An emergency safety backup will be created in C:\\ASA_Backups\\safety_net\\ before disk removal.' })}`
                        ) : (
                            t('serverManager.confirmDeleteMsg', { name: deleteConfirmServer.name })
                        )
                    ) : ''
                }
                confirmText={t('serverManager.buttons.delete')}
                variant="danger"
            />

            {/* Force Stop Confirmation Dialog */}
            <ConfirmDialog
                isOpen={forceStopServerId !== null}
                onClose={() => {
                    setForceStopServerId(null);
                    setForceStopReason(null);
                }}
                onConfirm={confirmForceStop}
                title={t('serverManager.confirmForceStopTitle', 'Force Stop Server')}
                message={
                    forceStopReason
                        ? `${forceStopReason}\n\n${t('serverManager.confirmForceStop')}`
                        : t('serverManager.confirmForceStop')
                }
                confirmText={t('serverManager.buttons.forceStop', 'Force Stop')}
                variant="danger"
            />

            {/* Deep Repair Confirmation Dialog */}
            <ConfirmDialog
                isOpen={deepRepairServerId !== null}
                onClose={() => setDeepRepairServerId(null)}
                onConfirm={confirmDeepRepair}
                title={t('serverManager.actions.deepRepair', 'Deep Repair')}
                message={t('serverManager.confirmDeepRepair', 'Deep Repair will stop the server, delete the mod cache (.temp folder), and force a fresh download. This may take longer than a normal restart. Continue?')}
                confirmText={t('serverManager.actions.deepRepair', 'Deep Repair')}
                variant="danger"
            />

            {/* Port Conflict Modal */}
            <PortConflictModal
                isOpen={showConflictModal}
                onClose={() => {
                    setShowConflictModal(false);
                    setPendingStartParams(null);
                }}
                onConfirm={() => {
                    if (pendingStartParams) {
                        if (pendingStartParams.noMods) {
                            handleStartServerNoMods(pendingStartParams.id, true);
                        } else {
                            handleStartServer(pendingStartParams.id, true);
                        }
                    }
                }}
                onAutoFix={handleAutoFixPorts}
                result={conflictResult}
                existingServers={servers}
                currentServerId={pendingStartParams?.id}
            />

            <MoveServerDialog
                isOpen={showMoveDialog}
                onClose={() => setShowMoveDialog(false)}
                onConfirm={confirmMoveServer}
                isBulk={isBulkMove}
                serverCount={selectedServers.length}
                serverName={moveServerTarget?.name}
                currentPath={moveServerTarget?.installPath}
                targetPath={moveServerPath}
                bulkServers={servers
                    .filter(s => selectedServers.includes(s.id))
                    .map(s => ({ id: s.id, name: s.name, currentPath: s.installPath }))}
                onBrowseFolder={handleBrowseMoveFolder}
            />

            {timedShutdownServer && (
                <TimedShutdownModal
                    isOpen={!!timedShutdownServer}
                    onClose={() => setTimedShutdownServer(null)}
                    serverId={timedShutdownServer.id}
                    serverName={timedShutdownServer.name}
                    serverType="ASA"
                    onImmediateStop={() => handleStopServer(timedShutdownServer.id)}
                />
            )}

            {/* Crash Doctor & Map Recovery Modal */}
            <CrashDoctorModal
                isOpen={isCrashDoctorOpen}
                serverId={crashDoctorServer?.id || null}
                serverName={crashDoctorServer?.name}
                onClose={() => {
                    setIsCrashDoctorOpen(false);
                    setCrashDoctorServer(null);
                }}
                onRepaired={() => {
                    refreshServers();
                }}
            />
        </div>
    );
}
