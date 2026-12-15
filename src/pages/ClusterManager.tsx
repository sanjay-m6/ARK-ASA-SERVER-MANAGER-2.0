import { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Network, Trash2, Loader2, Play, Square, RotateCw, MessageCircle, FlaskConical, ChevronDown, ChevronUp, Pencil, FolderOpen, Folder, Search, Clock, Globe, X, Copy, Check, Info } from 'lucide-react';
import { cn } from '../utils/helpers';
import { getEngineTheme } from '../utils/gameTheme';
import PageHeader from '../components/ui/PageHeader';
import { createCluster, getClusters, deleteCluster, startCluster, stopCluster, restartCluster, getClusterCrossChatStatus, selectFolder, validateClusterConfiguration, addServerToCluster, removeServerFromCluster, scanExistingClusters, type ClusterValidationResult, type ClusterValidationIssue } from '../utils/tauri';
import { startServer, stopServer } from '../utils/tauri';
import { Cluster, Server } from '../types';
import toast from 'react-hot-toast';
import { useServerStore } from '../stores/serverStore';
import { useTauriEvent } from '../hooks/useTauriEvent';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import DiscordBridgeSettings from '../components/cluster/DiscordBridgeSettings';
import EditClusterDialog from '../components/cluster/EditClusterDialog';
import VisualClusterBuilder from '../components/cluster/VisualClusterBuilder';
import CrossChatConfigDialog from '../components/cluster/CrossChatConfigDialog';
import { useTranslation } from 'react-i18next';

export default function ClusterManager() {
    const { t } = useTranslation();
    const [clusters, setClusters] = useState<Cluster[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [isCreating, setIsCreating] = useState(false);
    const [newClusterName, setNewClusterName] = useState('');
    const [newClusterPath, setNewClusterPath] = useState('');
    const [newClusterIdString, setNewClusterIdString] = useState('');
    const [selectedServers, setSelectedServers] = useState<number[]>([]);
    const [startingCluster, setStartingCluster] = useState<number | null>(null);
    const [stoppingCluster, setStoppingCluster] = useState<number | null>(null);
    const [restartingCluster, setRestartingCluster] = useState<number | null>(null);
    const [crossChatStatus, setCrossChatStatus] = useState<Record<number, boolean>>({});
    const [expandedDiscord, setExpandedDiscord] = useState<number | null>(null);
    const [editCluster, setEditCluster] = useState<Cluster | null>(null);
    const [showGuide, setShowGuide] = useState(false);
    const [copiedText, setCopiedText] = useState<string | null>(null);
    const [validationResult, setValidationResult] = useState<ClusterValidationResult | null>(null);
    const [validatingClusterId, setValidatingClusterId] = useState<number | null>(null);
    const { servers, refreshServers } = useServerStore();

    // Close guide on Escape key
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && showGuide) {
                setShowGuide(false);
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [showGuide]);

    const handleCopy = useCallback((text: string) => {
        navigator.clipboard.writeText(text);
        setCopiedText(text);
        toast.success(t('common.copied', 'Copied to clipboard!'));
        setTimeout(() => setCopiedText(null), 2000);
    }, [t]);

    const fetchClusters = async () => {
        setIsLoading(true);
        try {
            const data = await getClusters();
            setClusters(data);

            // Fetch cross-chat status for each cluster
            const statuses: Record<number, boolean> = {};
            for (const cluster of data) {
                try {
                    statuses[cluster.id] = await getClusterCrossChatStatus(cluster.id);
                } catch {
                    statuses[cluster.id] = false;
                }
            }
            setCrossChatStatus(statuses);
        } catch (error) {
            console.error('Failed to fetch clusters:', error);
            toast.error(t('clusterManager.fetchFailed', 'Failed to fetch clusters'));
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchClusters();
    }, []);

    // Listen for server status changes to update cluster view in realtime safely
    useTauriEvent<{ is_ase?: boolean; server_type?: string }>(
        'server-status-change',
        useCallback((payload) => {
            if (payload?.is_ase === true || payload?.server_type === 'ASE') return;
            refreshServers();
        }, [refreshServers])
    );

    const handleCreateCluster = async () => {
        if (!newClusterName.trim()) {
            toast.error(t('clusterManager.clusterNameReq', 'Cluster name is required'));
            return;
        }
        if (selectedServers.length < 1) {
            toast.error(t('clusterManager.selectServersReq', 'Please select at least 1 server'));
            return;
        }

        try {
            await createCluster(
                newClusterName.trim(),
                selectedServers,
                newClusterPath.trim() || undefined,
                newClusterIdString.trim() || newClusterName.trim().replace(/\s+/g, '_'),
                true,
            );
            toast.success(t('clusterManager.clusterCreated', 'Cluster created successfully'));
            setNewClusterName('');
            setNewClusterPath('');
            setNewClusterIdString('');
            setSelectedServers([]);
            setIsCreating(false);
            fetchClusters();
        } catch (error) {
            console.error('Failed to create cluster:', error);
            const errStr = typeof error === 'string' ? error : (error as any)?.message || t('clusterManager.unknownError', 'Unknown error');
            toast.error(t('clusterManager.createFailed', { error: errStr, defaultValue: `Failed to create cluster: ${errStr}` }));
        }
    };

    const [deleteConfirmCluster, setDeleteConfirmCluster] = useState<Cluster | null>(null);
    const [configuringCrossChat, setConfiguringCrossChat] = useState<Cluster | null>(null);

    const confirmDeleteCluster = async () => {
        if (!deleteConfirmCluster) return;
        try {
            await deleteCluster(deleteConfirmCluster.id);
            toast.success(t('clusterManager.clusterDeleted', 'Cluster deleted successfully'));
            setDeleteConfirmCluster(null);
            fetchClusters();
        } catch (error) {
            console.error('Failed to delete cluster:', error);
            const errStr = typeof error === 'string' ? error : (error as any)?.message || t('clusterManager.unknownError', 'Unknown error');
            toast.error(t('clusterManager.deleteFailed', { error: errStr, defaultValue: `Failed to delete cluster: ${errStr}` }));
        }
    };

    const [staggerDelay, setStaggerDelay] = useState<number>(15);
    const [discoveredClusters, setDiscoveredClusters] = useState<{ name: string; path: string; exists_in_db: boolean }[]>([]);
    const [isScanningClusters, setIsScanningClusters] = useState<boolean>(false);

    const handleScanClusters = async () => {
        setIsScanningClusters(true);
        try {
            const discovered = await scanExistingClusters();
            setDiscoveredClusters(discovered);
            if (discovered.length === 0) {
                toast.error(t('clusterManager.noClustersFound', 'No existing cluster directories found in default path.'));
            } else {
                toast.success(t('clusterManager.clustersDiscovered', { count: discovered.length, defaultValue: `Discovered ${discovered.length} cluster folders.` }));
            }
        } catch (err) {
            console.error('Failed to scan cluster directories:', err);
            const errStr = typeof err === 'string' ? err : (err as any)?.message || t('clusterManager.scanFailed', 'Failed to scan cluster directories');
            toast.error(errStr);
        } finally {
            setIsScanningClusters(false);
        }
    };

    const handleStartCluster = async (clusterId: number) => {
        setStartingCluster(clusterId);
        try {
            await startCluster(clusterId, staggerDelay);
            toast.success(t('clusterManager.startClusterWithDelay', { delay: staggerDelay, defaultValue: `Starting cluster servers with ${staggerDelay}s delay` }));
            refreshServers();
        } catch (error) {
            console.error('Failed to start cluster:', error);
            const errStr = typeof error === 'string' ? error : (error as any)?.message || t('clusterManager.startFailed', 'Failed to start cluster');
            toast.error(errStr);
        } finally {
            setStartingCluster(null);
        }
    };

    const handleStopCluster = async (clusterId: number) => {
        setStoppingCluster(clusterId);
        try {
            await stopCluster(clusterId);
            toast.success(t('clusterManager.stopCluster', 'Stopping cluster servers'));
            refreshServers();
        } catch (error) {
            console.error('Failed to stop cluster:', error);
            const errStr = typeof error === 'string' ? error : (error as any)?.message || t('clusterManager.stopFailed', 'Failed to stop cluster');
            toast.error(errStr);
        } finally {
            setStoppingCluster(null);
        }
    };

    const handleRestartCluster = async (clusterId: number) => {
        setRestartingCluster(clusterId);
        try {
            await restartCluster(clusterId, staggerDelay);
            toast.success(t('clusterManager.restartClusterWithDelay', { delay: staggerDelay, defaultValue: `Restarting all cluster servers with ${staggerDelay}s launch delay` }));
            refreshServers();
        } catch (error) {
            console.error('Failed to restart cluster:', error);
            const errStr = typeof error === 'string' ? error : (error as any)?.message || t('clusterManager.restartFailed', 'Failed to restart cluster');
            toast.error(errStr);
        } finally {
            setRestartingCluster(null);
        }
    };

    const handleValidateCluster = async (clusterId: number) => {
        setValidatingClusterId(clusterId);
        try {
            const result = await validateClusterConfiguration(clusterId);
            setValidationResult(result);

            const hasErrors = result.issues.some((issue: ClusterValidationIssue) => issue.level === 'error');
            if (!hasErrors && result.issues.length === 0) {
                toast.success(t('clusterManager.validationOk', 'Cluster configuration looks good'));
            } else if (!hasErrors) {
                toast.success(t('clusterManager.validationWarnings', 'Cluster valid with warnings'));
            } else {
                toast.error(t('clusterManager.validationErrors', 'Cluster has configuration problems'));
            }
        } catch (error) {
            console.error('Failed to validate cluster:', error);
            const errStr = typeof error === 'string' ? error : (error as any)?.message || t('clusterManager.validationFailed', 'Failed to validate cluster configuration');
            toast.error(errStr);
        } finally {
            setValidatingClusterId(null);
        }
    };

    const toggleServerSelection = (serverId: number) => {
        setSelectedServers(prev =>
            prev.includes(serverId)
                ? prev.filter(id => id !== serverId)
                : [...prev, serverId]
        );
    };

    const getServerStatus = (serverId: number): Server | undefined => {
        return servers.find(s => s.id === serverId);
    };

    const isServerActive = (server: Server | undefined): boolean => {
        return server?.status === 'running' || server?.status === 'online' || server?.status === 'starting';
    };

    const getClusterRunningCount = (cluster: Cluster): number => {
        return cluster.serverIds.filter(id => isServerActive(getServerStatus(id))).length;
    };



    const handleBrowseClusterPath = async () => {
        const selected = await selectFolder(t('clusterManager.selectClusterDir'));
        if (selected) {
            setNewClusterPath(selected);
        }
    };

    const theme = getEngineTheme('ASA');

    return (
        <div className="space-y-6 pb-10">
            <PageHeader
                title={t('clusterManager.title')}
                subtitle={t('clusterManager.subtitle')}
                icon={Network}
                engine="ASA"
                actions={
                    <div className="flex items-center gap-2.5">
                        <button
                            onClick={() => setShowGuide(true)}
                            className="flex items-center gap-2 h-9 px-3.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] rounded-lg transition-colors text-xs font-medium cursor-pointer"
                        >
                            <Globe className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                            <span>{t('clusterManager.crossComputerGuide', 'Cross-Computer Cluster Guide')}</span>
                        </button>
                        {!isCreating && (
                            <button
                                onClick={() => setIsCreating(true)}
                                className={cn('flex items-center gap-2 h-9 px-4 rounded-lg transition-colors text-xs font-medium cursor-pointer', theme.primaryButton)}
                            >
                                <Plus className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('clusterManager.createCluster')}</span>
                            </button>
                        )}
                    </div>
                }
            />

            {/* Create Cluster Form */}
            {isCreating && (
                <div className="bg-[var(--surface)] rounded-xl p-6 border border-[var(--border)]">
                    <h3 className="text-base font-semibold text-[var(--text-primary)] mb-4">{t('clusterManager.clusterConfig')}</h3>
                    <div className="space-y-5">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div>
                                <label className="text-xs font-medium text-[var(--text-secondary)] block mb-1.5">{t('clusterManager.clusterName')}</label>
                                <input
                                    type="text"
                                    value={newClusterName}
                                    onChange={(e) => {
                                        setNewClusterName(e.target.value);
                                        if (!newClusterIdString) {
                                            setNewClusterIdString(e.target.value.replace(/\s+/g, '_'));
                                        }
                                    }}
                                    className="w-full h-10 px-3.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)]"
                                    placeholder={t('clusterManager.placeholderName')}
                                />
                            </div>
                            <div>
                                <label className="text-xs font-medium text-[var(--text-secondary)] flex items-center justify-between mb-1.5">
                                    <span>{t('clusterManager.clusterIdString', 'Shared Cluster ID (-clusterid)')}</span>
                                    <span className={cn('text-xs', theme.accentText)}>{t('clusterManager.matchAcrossMachines', 'Match across machines')}</span>
                                </label>
                                <input
                                    type="text"
                                    value={newClusterIdString}
                                    onChange={(e) => setNewClusterIdString(e.target.value)}
                                    className="w-full h-10 px-3.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-[var(--text-primary)] font-mono text-sm focus:outline-none focus:border-[var(--border-hover)]"
                                    placeholder="MyCrossCluster123"
                                />
                            </div>
                        </div>

                        {/* Cluster Folder Path & Auto-Connect */}
                        <div>
                            <div className="flex items-center justify-between mb-1.5">
                                <label className="text-xs font-medium text-[var(--text-secondary)]">
                                    {t('clusterManager.clusterDir')}
                                    <span className="text-[var(--text-muted)] font-normal ml-1">({t('common.optional', 'optional')})</span>
                                </label>
                                <button
                                    type="button"
                                    onClick={handleScanClusters}
                                    disabled={isScanningClusters}
                                    className={cn('text-xs flex items-center gap-1 font-medium disabled:opacity-50 cursor-pointer', theme.accentText)}
                                >
                                    {isScanningClusters ? <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} /> : <Search className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                    <span>{t('clusterManager.autoDetect', 'Auto-Detect Multi-Root Clusters')}</span>
                                </button>
                            </div>
                            <div className="flex gap-2 mb-2">
                                <input
                                    type="text"
                                    value={newClusterPath}
                                    onChange={(e) => setNewClusterPath(e.target.value)}
                                    className="flex-1 h-10 px-3.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-sm text-[var(--text-primary)] font-mono focus:outline-none focus:border-[var(--border-hover)]"
                                    placeholder={t('clusterManager.placeholderPath')}
                                />
                                <button
                                    onClick={handleBrowseClusterPath}
                                    className="h-10 px-3.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] rounded-lg transition-colors flex items-center gap-2 text-xs font-medium cursor-pointer"
                                >
                                    <FolderOpen className="w-4 h-4" strokeWidth={1.5} />
                                    <span>{t('common.browse', 'Browse')}</span>
                                </button>
                            </div>

                            {discoveredClusters.length > 0 && (
                                <div className="p-3 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl space-y-2 mb-2">
                                    <span className={cn('text-xs font-medium block', theme.accentText)}>{t('clusterManager.discoveredFolders', 'Discovered Cluster Folders (Select to Auto-Connect):')}</span>
                                    <div className="flex flex-wrap gap-2">
                                        {discoveredClusters.map(folder => (
                                            <button
                                                key={folder.path}
                                                type="button"
                                                onClick={() => {
                                                    setNewClusterName(folder.name);
                                                    setNewClusterPath(folder.path);
                                                }}
                                                className={cn('px-3 py-1.5 border text-[var(--text-primary)] text-xs rounded-lg font-mono flex items-center gap-1.5 cursor-pointer transition-colors', theme.accentSoftBg, theme.accentBorder)}
                                            >
                                                <Folder className={cn('w-3.5 h-3.5', theme.accentText)} strokeWidth={1.5} />
                                                <span>{folder.name}</span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}

                            <p className="text-xs text-[var(--text-muted)]">
                                {t('clusterManager.defaultPath')}
                            </p>
                        </div>

                        <div>
                            <label className="text-xs font-medium text-[var(--text-secondary)] block mb-2">{t('clusterManager.selectServers')}</label>
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                                {servers.map(server => (
                                    <div
                                        key={server.id}
                                        onClick={() => toggleServerSelection(server.id)}
                                        className={cn(
                                            'p-3.5 rounded-xl border cursor-pointer transition-colors flex items-center gap-3',
                                            selectedServers.includes(server.id)
                                                ? theme.activeRow
                                                : 'bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)] hover:bg-[var(--surface-hover)]'
                                        )}
                                    >
                                        <div className={cn(
                                            'w-4 h-4 rounded-full border flex items-center justify-center shrink-0',
                                            selectedServers.includes(server.id) ? cn(theme.accentBg, 'border-transparent') : 'border-[var(--border-hover)]'
                                        )}>
                                            {selectedServers.includes(server.id) && <div className="w-1.5 h-1.5 bg-slate-950 rounded-full" />}
                                        </div>
                                        <span className="text-sm text-[var(--text-primary)] font-medium truncate">{server.name}</span>
                                    </div>
                                ))}
                            </div>
                        </div>

                        <div className="flex justify-end gap-2.5 pt-4 border-t border-[var(--border)]">
                            <button
                                onClick={() => setIsCreating(false)}
                                className="h-9 px-4 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] rounded-lg transition-colors cursor-pointer"
                            >
                                {t('common.cancel', 'Cancel')}
                            </button>
                            <button
                                onClick={handleCreateCluster}
                                className={cn('h-9 px-4 rounded-lg transition-colors text-xs font-medium cursor-pointer', theme.primaryButton)}
                            >
                                {t('clusterManager.createCluster')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Clusters List */}
            <div className="grid grid-cols-1 gap-5">
                {isLoading ? (
                    <div className="flex justify-center py-20">
                        <Loader2 className={cn('w-7 h-7 animate-spin', theme.accentText)} strokeWidth={1.5} />
                    </div>
                ) : clusters.length === 0 && !isCreating ? (
                    <div className="text-center py-16 bg-[var(--surface)] rounded-xl border border-dashed border-[var(--border)]">
                        <Network className="w-10 h-10 text-[var(--text-muted)] mx-auto mb-3" strokeWidth={1.5} />
                        <h3 className="text-base font-semibold text-[var(--text-primary)]">{t('clusterManager.noClusters')}</h3>
                        <p className="text-sm text-[var(--text-secondary)] mt-1">{t('clusterManager.createFirst')}</p>
                    </div>
                ) : (
                    clusters.map(cluster => (
                        <div key={cluster.id} className="bg-[var(--surface)] rounded-xl p-5 relative group border border-[var(--border)]">
                            {/* Action Buttons (top-right) */}
                            <div className="absolute top-4 right-4 flex items-center gap-1">
                                <button
                                    onClick={() => setEditCluster(cluster)}
                                    className="p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-lg transition-colors cursor-pointer"
                                    title={t('clusterManager.editCluster')}
                                >
                                    <Pencil className="w-4 h-4" strokeWidth={1.5} />
                                </button>
                                <button
                                    onClick={() => setDeleteConfirmCluster(cluster)}
                                    className="p-2 text-[var(--text-muted)] hover:text-rose-500 hover:bg-rose-500/10 rounded-lg transition-colors cursor-pointer"
                                    title={t('clusterManager.deleteCluster')}
                                >
                                    <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                                </button>
                            </div>

                            <div className="flex flex-wrap items-center gap-4 mb-5 pr-20">
                                <div className={cn('w-10 h-10 rounded-lg border flex items-center justify-center shrink-0', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                                    <Network className="w-5 h-5" strokeWidth={1.5} />
                                </div>
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <h3 className="text-base font-semibold text-[var(--text-primary)]">{cluster.name}</h3>
                                        <span className={cn('px-2 py-0.5 border text-xs font-mono rounded-[6px] flex items-center gap-1', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                                            <span className="font-sans">ID:</span>
                                            <span>{cluster.clusterIdString || cluster.name.replace(/\s+/g, '_')}</span>
                                        </span>
                                    </div>
                                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                        <span className="font-mono tabular-nums">#{cluster.id} • {cluster.serverIds.length} Servers • </span>
                                        <span className={cn(
                                            'font-medium font-mono tabular-nums',
                                            getClusterRunningCount(cluster) > 0 ? 'text-emerald-600 dark:text-[#4cc38a]' : 'text-[var(--text-muted)]'
                                        )}>
                                            {t('clusterManager.runningCount', { running: getClusterRunningCount(cluster), total: cluster.serverIds.length })}
                                        </span>
                                    </p>
                                    <p className="text-xs text-[var(--text-muted)] mt-1 font-mono truncate max-w-[420px] flex items-center gap-1.5" title={cluster.clusterPath}>
                                        <Folder className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                                        <span className="truncate">{cluster.clusterPath}</span>
                                    </p>
                                </div>

                                {/* Control Buttons */}
                                <div className="flex flex-wrap items-center gap-2 lg:ml-auto">
                                    <div className="flex items-center gap-1.5 h-8 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg px-2.5 text-xs" title={t('clusterManager.delayTooltip', 'Delay between consecutive server launches to prevent crashes')}>
                                        <Clock className="w-3.5 h-3.5 text-amber-500" strokeWidth={1.5} />
                                        <span className="text-[var(--text-secondary)]">{t('clusterManager.delay', 'Delay:')}</span>
                                        <select
                                            value={staggerDelay}
                                            onChange={(e) => setStaggerDelay(Number(e.target.value))}
                                            className="bg-transparent text-[var(--text-primary)] font-mono tabular-nums text-xs focus:outline-none cursor-pointer"
                                        >
                                            <option value={5} className="bg-[var(--surface)] text-[var(--text-primary)]">5s</option>
                                            <option value={15} className="bg-[var(--surface)] text-[var(--text-primary)]">15s</option>
                                            <option value={30} className="bg-[var(--surface)] text-[var(--text-primary)]">30s</option>
                                            <option value={60} className="bg-[var(--surface)] text-[var(--text-primary)]">60s</option>
                                        </select>
                                    </div>
                                    <button
                                        onClick={() => handleStartCluster(cluster.id)}
                                        disabled={startingCluster === cluster.id || getClusterRunningCount(cluster) === cluster.serverIds.length}
                                        className="flex items-center gap-1.5 h-8 px-3 bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-600 dark:text-[#4cc38a] border border-emerald-500/25 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium cursor-pointer"
                                    >
                                        {startingCluster === cluster.id ? (
                                            <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                        ) : (
                                            <Play className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        )}
                                        <span>{t('clusterManager.startAll')}</span>
                                    </button>
                                    <button
                                        onClick={() => handleStopCluster(cluster.id)}
                                        disabled={stoppingCluster === cluster.id || getClusterRunningCount(cluster) === 0}
                                        className="flex items-center gap-1.5 h-8 px-3 bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-[#e5484d] border border-rose-500/25 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium cursor-pointer"
                                    >
                                        {stoppingCluster === cluster.id ? (
                                            <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                        ) : (
                                            <Square className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        )}
                                        <span>{t('clusterManager.stopAll')}</span>
                                    </button>
                                    <button
                                        onClick={() => handleRestartCluster(cluster.id)}
                                        disabled={restartingCluster === cluster.id}
                                        className="flex items-center gap-1.5 h-8 px-3 bg-amber-500/12 hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/25 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium cursor-pointer"
                                        title={t('clusterManager.restartAllTooltip', 'Restart all servers in this cluster with staggered delay')}
                                    >
                                        {restartingCluster === cluster.id ? (
                                            <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                        ) : (
                                            <RotateCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        )}
                                        <span>{t('clusterManager.restartAll', 'Restart All')}</span>
                                    </button>
                                    <button
                                        onClick={() => handleValidateCluster(cluster.id)}
                                        disabled={validatingClusterId === cluster.id}
                                        className="flex items-center gap-1.5 h-8 px-3 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium cursor-pointer"
                                    >
                                        {validatingClusterId === cluster.id ? (
                                            <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                        ) : (
                                            <FlaskConical className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        )}
                                        <span>{t('clusterManager.validateCluster', 'Validate')}</span>
                                    </button>

                                    {/* Cross-Chat Settings */}
                                    <button
                                        onClick={() => setConfiguringCrossChat(cluster)}
                                        className={cn(
                                            'flex items-center gap-1.5 h-8 px-3 rounded-lg transition-colors text-xs font-medium border cursor-pointer',
                                            crossChatStatus[cluster.id]
                                                ? 'bg-emerald-500/12 border-emerald-500/25 text-emerald-600 dark:text-[#4cc38a] hover:bg-emerald-500/20'
                                                : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                                        )}
                                        title={t('clusterManager.crossChatSetup', 'Cross-Server Chat Setup')}
                                    >
                                        <MessageCircle className="w-3.5 h-3.5 text-emerald-600 dark:text-[#4cc38a]" strokeWidth={1.5} />
                                        <span>{t('clusterManager.crossChatLabel', 'Cross-Chat')}</span>
                                        {crossChatStatus[cluster.id] && (
                                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                                        )}
                                    </button>
                                </div>
                            </div>

                            {/* Visual Topology Builder */}
                            <div className="mt-4">
                                <VisualClusterBuilder
                                    cluster={cluster}
                                    servers={servers}
                                    allServers={servers}
                                    onAddServer={async (serverId) => {
                                        try {
                                            await addServerToCluster(cluster.id, serverId);
                                            toast.success(t('clusterManager.serverAdded', 'Server added to cluster'));
                                            fetchClusters();
                                        } catch (error) {
                                            console.error('Failed to add server:', error);
                                            toast.error(t('clusterManager.addFailed', 'Failed to add server'));
                                        }
                                    }}
                                    onRemoveServer={async (serverId) => {
                                        try {
                                            await removeServerFromCluster(cluster.id, serverId);
                                            toast.success(t('clusterManager.serverRemoved', 'Server removed from cluster'));
                                            fetchClusters();
                                        } catch (error) {
                                            console.error('Failed to remove server:', error);
                                            toast.error(t('clusterManager.removeFailed', 'Failed to remove server'));
                                        }
                                    }}
                                    onStartServer={async (serverId) => {
                                        try {
                                            await startServer(serverId);
                                            toast.success(t('clusterManager.serverStarted', 'Server started'));
                                            refreshServers();
                                        } catch (error) {
                                            console.error('Failed to start server:', error);
                                            toast.error(t('clusterManager.serverStartFailed', 'Failed to start server'));
                                        }
                                    }}
                                    onStopServer={async (serverId) => {
                                        try {
                                            await stopServer(serverId);
                                            toast.success(t('clusterManager.serverStopped', 'Server stopped'));
                                            refreshServers();
                                        } catch (error) {
                                            console.error('Failed to stop server:', error);
                                            toast.error(t('clusterManager.serverStopFailed', 'Failed to stop server'));
                                        }
                                    }}
                                />
                            </div>

                            {/* Discord Bridge Settings Toggle */}
                            <button
                                onClick={() => setExpandedDiscord(expandedDiscord === cluster.id ? null : cluster.id)}
                                className="w-full mt-4 p-3 flex items-center justify-between text-left bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] rounded-lg transition-colors border border-[var(--border)] cursor-pointer"
                            >
                                <div className="flex items-center gap-2">
                                    <MessageCircle className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                                    <span className="text-xs font-medium text-[var(--text-primary)]">{t('clusterManager.discordSettings')}</span>
                                </div>
                                {expandedDiscord === cluster.id ? (
                                    <ChevronUp className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                ) : (
                                    <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                )}
                            </button>

                            {/* Discord Settings Panel */}
                            {expandedDiscord === cluster.id && (
                                <div className="mt-4">
                                    <DiscordBridgeSettings
                                        clusterId={cluster.id}
                                        clusterName={cluster.name}
                                    />
                                </div>
                            )}
                        </div>
                    ))
                )}
            </div>

            {/* Delete Confirmation Dialog */}
            <ConfirmDialog
                isOpen={!!deleteConfirmCluster}
                onClose={() => setDeleteConfirmCluster(null)}
                onConfirm={confirmDeleteCluster}
                title={t('clusterManager.confirmDelete')}
                message={t('clusterManager.confirmDeleteMsg', { name: deleteConfirmCluster?.name || '' })}
                confirmText={t('common.delete', 'Delete')}
                variant="danger"
            />

            {/* Edit Cluster Dialog */}
            {editCluster && (
                <EditClusterDialog
                    isOpen={true}
                    cluster={editCluster}
                    servers={servers}
                    onClose={() => setEditCluster(null)}
                    onSaved={() => {
                        fetchClusters();
                        refreshServers();
                    }}
                />
            )}

            {/* Cross-Server Chat Configuration Dialog */}
            {configuringCrossChat && (
                <CrossChatConfigDialog
                    isOpen={configuringCrossChat !== null}
                    cluster={configuringCrossChat}
                    onClose={() => setConfiguringCrossChat(null)}
                    onSaved={(enabled) => {
                        if (configuringCrossChat) {
                            setCrossChatStatus(prev => ({ ...prev, [configuringCrossChat.id]: enabled }));
                        }
                    }}
                />
            )}

            {/* Cluster Validation Result Dialog */}
            {validationResult && (
                <ConfirmDialog
                    isOpen={!!validationResult}
                    onClose={() => setValidationResult(null)}
                    onConfirm={() => setValidationResult(null)}
                    title={t('clusterManager.validationTitle', 'Cluster Validation')}
                    message={
                        validationResult.issues.length === 0
                            ? t('clusterManager.validationOkDetailed', 'All linked servers share the same cluster configuration and ports are unique.')
                            : validationResult.issues
                                .map((issue: ClusterValidationIssue) => {
                                    const prefix = issue.level === 'error' ? 'ERROR:' : 'WARNING:';
                                    return `${prefix} [${issue.server_id}] ${issue.server_name}: ${issue.message}`;
                                })
                                .join('\n')
                    }
                    variant={validationResult.issues.some((i: ClusterValidationIssue) => i.level === 'error') ? 'danger' : validationResult.issues.length > 0 ? 'warning' : 'success'}
                    confirmText={t('common.ok', 'OK')}
                />
            )}
            {/* Cross-Computer Setup Guide Modal (Rendered via React Portal) */}
            {showGuide && createPortal(
                <div
                    className="fixed inset-0 z-[99999] bg-black/65 flex items-center justify-center p-4 md:p-8"
                    onClick={() => setShowGuide(false)}
                    role="dialog"
                    aria-modal="true"
                >
                    <div
                        className="bg-[var(--surface)] border border-[var(--border-hover)] rounded-2xl max-w-4xl w-full p-6 shadow-xl space-y-5 max-h-[88vh] flex flex-col relative overflow-hidden"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Header */}
                        <div className="flex items-center justify-between border-b border-[var(--border)] pb-4 shrink-0">
                            <div className="flex items-center gap-3">
                                <div className={cn('w-10 h-10 rounded-lg border flex items-center justify-center shrink-0', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                                    <Globe className="w-5 h-5" strokeWidth={1.5} />
                                </div>
                                <div>
                                    <h3 className="text-base font-semibold text-[var(--text-primary)]">
                                        {t('clusterManager.guideTitle', 'Cross-Computer Cluster Setup Guide')}
                                    </h3>
                                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                        {t('clusterManager.guideSubtitle', 'How to link ARK servers hosted across 2 or more physical PCs')}
                                    </p>
                                </div>
                            </div>
                            <button
                                onClick={() => setShowGuide(false)}
                                className="p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-lg transition-colors cursor-pointer border border-transparent hover:border-[var(--border)]"
                                title={t('clusterManager.closeEsc', 'Close (Esc)')}
                            >
                                <X className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                        </div>

                        {/* Steps Content (Scrollable) */}
                        <div className="flex-1 overflow-y-auto theme-scrollbar pr-1 space-y-3.5 text-sm">
                            {/* Step 1 */}
                            <div className="p-4 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl space-y-2.5">
                                <h4 className={cn('font-semibold flex items-center gap-2.5 text-sm', theme.accentText)}>
                                    <span className={cn('w-5 h-5 rounded-full text-slate-950 font-mono text-xs flex items-center justify-center shrink-0', theme.accentBg)}>1</span>
                                    <span>{t('clusterManager.step1Title', 'Set Up Shared Storage Folder (LAN SMB / Network Drive)')}</span>
                                </h4>
                                <p className="text-[var(--text-secondary)] text-xs leading-relaxed">
                                    {t('clusterManager.step1Desc', 'ARK clusters use a shared folder to write character, dino, and item transfer files between servers.')}
                                </p>
                                <div className="space-y-2 text-xs bg-[var(--surface)] p-3 rounded-lg border border-[var(--border)]">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-[var(--text-primary)] font-medium">{t('clusterManager.computerAPrimary', 'Computer A (Primary):')}</span>
                                        <button
                                            onClick={() => handleCopy('C:\\ARKClusterData')}
                                            className="px-2 py-1 rounded bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-emerald-600 dark:text-[#4cc38a] font-mono text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
                                            title={t('clusterManager.clickToCopyPath', 'Click to copy path')}
                                        >
                                            {copiedText === 'C:\\ARKClusterData' ? <Check className="w-3 h-3" strokeWidth={1.5} /> : <Copy className="w-3 h-3 opacity-60" strokeWidth={1.5} />}
                                            <span>C:\ARKClusterData</span>
                                        </button>
                                        <span className="text-[var(--text-muted)]">{t('clusterManager.sharedAs', 'shared as')}</span>
                                        <button
                                            onClick={() => handleCopy('\\\\192.168.1.100\\ARKClusterData')}
                                            className="px-2 py-1 rounded bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-emerald-600 dark:text-[#4cc38a] font-mono text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
                                            title={t('clusterManager.clickToCopyNetworkPath', 'Click to copy network path')}
                                        >
                                            {copiedText === '\\\\192.168.1.100\\ARKClusterData' ? <Check className="w-3 h-3" strokeWidth={1.5} /> : <Copy className="w-3 h-3 opacity-60" strokeWidth={1.5} />}
                                            <span>\\192.168.1.100\ARKClusterData</span>
                                        </button>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-[var(--text-primary)] font-medium">{t('clusterManager.computerBSecondary', 'Computer B (Secondary):')}</span>
                                        <span className="text-[var(--text-secondary)]">{t('clusterManager.mapNetworkPath', 'Map or access the shared network path:')}</span>
                                        <button
                                            onClick={() => handleCopy('\\\\192.168.1.100\\ARKClusterData')}
                                            className="px-2 py-1 rounded bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-emerald-600 dark:text-[#4cc38a] font-mono text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
                                            title={t('clusterManager.clickToCopyPath', 'Click to copy path')}
                                        >
                                            {copiedText === '\\\\192.168.1.100\\ARKClusterData' ? <Check className="w-3 h-3" strokeWidth={1.5} /> : <Copy className="w-3 h-3 opacity-60" strokeWidth={1.5} />}
                                            <span>\\192.168.1.100\ARKClusterData</span>
                                        </button>
                                    </div>
                                </div>
                            </div>

                            {/* Step 2 */}
                            <div className="p-4 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl space-y-2.5">
                                <h4 className={cn('font-semibold flex items-center gap-2.5 text-sm', theme.accentText)}>
                                    <span className={cn('w-5 h-5 rounded-full text-slate-950 font-mono text-xs flex items-center justify-center shrink-0', theme.accentBg)}>2</span>
                                    <span>{t('clusterManager.step2Title', 'Use the EXACT SAME Cluster ID String')}</span>
                                </h4>
                                <p className="text-[var(--text-secondary)] text-xs leading-relaxed">
                                    {t('clusterManager.step2Desc', 'Both Manager instances must launch their servers with the identical cluster ID string so ARK client connects them.')}
                                </p>
                                <div className="flex items-center gap-2 bg-[var(--surface)] p-3 rounded-lg border border-[var(--border)] text-xs">
                                    <span className="text-[var(--text-muted)] font-mono">-clusterid=</span>
                                    <button
                                        onClick={() => handleCopy('MyAwesomeARKCluster')}
                                        className={cn('px-2 py-1 rounded border font-mono font-medium text-xs flex items-center gap-1.5 cursor-pointer transition-colors', theme.accentSoftBg, theme.accentBorder, theme.accentText)}
                                        title={t('clusterManager.clickToCopyId', 'Click to copy cluster ID')}
                                    >
                                        {copiedText === 'MyAwesomeARKCluster' ? <Check className="w-3.5 h-3.5" strokeWidth={1.5} /> : <Copy className="w-3.5 h-3.5 opacity-60" strokeWidth={1.5} />}
                                        <span>MyAwesomeARKCluster</span>
                                    </button>
                                </div>
                            </div>

                            {/* Step 3 */}
                            <div className="p-4 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl space-y-2.5">
                                <h4 className={cn('font-semibold flex items-center gap-2.5 text-sm', theme.accentText)}>
                                    <span className={cn('w-5 h-5 rounded-full text-slate-950 font-mono text-xs flex items-center justify-center shrink-0', theme.accentBg)}>3</span>
                                    <span>{t('clusterManager.step3Title', 'Create Cluster on Both Computers')}</span>
                                </h4>
                                <div className="space-y-2 text-xs bg-[var(--surface)] p-3 rounded-lg border border-[var(--border)]">
                                    <p className="text-[var(--text-secondary)] leading-relaxed">
                                        • {t('clusterManager.guideOn', 'On')} <strong className="text-[var(--text-primary)]">{t('clusterManager.computerA', 'Computer A')}</strong>: {t('clusterManager.guideClick', 'Click')} <span className={cn('font-medium', theme.accentText)}>+ {t('clusterManager.createCluster', 'Create Cluster')}</span> {t('clusterManager.guideWithId', 'with ID')} <code className="text-emerald-600 dark:text-[#4cc38a] bg-[var(--bg-deep)] px-1.5 py-0.5 rounded border border-[var(--border)]">MyAwesomeARKCluster</code> {t('clusterManager.guideAndPath', 'and path')} <code className="text-emerald-600 dark:text-[#4cc38a] bg-[var(--bg-deep)] px-1.5 py-0.5 rounded border border-[var(--border)]">C:\ARKClusterData</code>.
                                    </p>
                                    <p className="text-[var(--text-secondary)] leading-relaxed">
                                        • {t('clusterManager.guideOn', 'On')} <strong className="text-[var(--text-primary)]">{t('clusterManager.computerB', 'Computer B')}</strong>: {t('clusterManager.guideClick', 'Click')} <span className={cn('font-medium', theme.accentText)}>+ {t('clusterManager.createCluster', 'Create Cluster')}</span> {t('clusterManager.guideWithThe', 'with the')} <strong className="text-[var(--text-primary)]">{t('clusterManager.sameId', 'SAME ID')}</strong> <code className="text-emerald-600 dark:text-[#4cc38a] bg-[var(--bg-deep)] px-1.5 py-0.5 rounded border border-[var(--border)]">MyAwesomeARKCluster</code> {t('clusterManager.guideAndNetworkPath', 'and network path')} <code className="text-emerald-600 dark:text-[#4cc38a] bg-[var(--bg-deep)] px-1.5 py-0.5 rounded border border-[var(--border)]">\\192.168.1.100\ARKClusterData</code>.
                                    </p>
                                </div>
                            </div>

                            {/* Step 4 */}
                            <div className="p-4 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl space-y-2.5">
                                <h4 className="font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-2.5 text-sm">
                                    <span className="w-5 h-5 rounded-full bg-amber-500 text-slate-950 font-mono text-xs flex items-center justify-center shrink-0">4</span>
                                    <span>{t('clusterManager.step4Title', 'Start Servers & Travel Across Maps')}</span>
                                </h4>
                                <p className="text-[var(--text-secondary)] text-xs leading-relaxed">
                                    {t('clusterManager.step4Desc', 'Start all servers across both machines. In-game Obelisks, Supply Drops, and Tek Transmitters will automatically list all maps across both computers for seamless transfers.')}
                                </p>
                            </div>
                        </div>

                        {/* Footer */}
                        <div className="flex items-center justify-between pt-4 border-t border-[var(--border)] shrink-0">
                            <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                                <Info className={cn('w-4 h-4 shrink-0', theme.accentText)} strokeWidth={1.5} />
                                <span>{t('clusterManager.guideTip', 'Port forwarding is still required individually per machine for public play.')}</span>
                            </div>
                            <button
                                onClick={() => setShowGuide(false)}
                                className={cn('h-9 px-5 rounded-lg text-xs font-medium transition-colors cursor-pointer', theme.primaryButton)}
                            >
                                {t('common.gotIt', 'Got It')}
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
}
