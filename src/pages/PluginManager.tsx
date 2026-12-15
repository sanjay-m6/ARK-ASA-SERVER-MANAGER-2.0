import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Plug,
    Download,
    ExternalLink,
    Loader2,
    Package,
    Trash2,
    Power,
    FolderOpen,
    AlertTriangle,
    XCircle,
    Server,
    RefreshCw,
    Search,
    ChevronDown,
    ChevronUp,
    Check,
    Info
} from 'lucide-react';
import { cn } from '../utils/helpers';
import { getEngineTheme } from '../utils/gameTheme';
import PageHeader from '../components/ui/PageHeader';
import FilterTabs from '../components/ui/FilterTabs';
import StatusBadge from '../components/ui/StatusBadge';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import ServerSelect from '../components/ui/ServerSelect';
import {
    scanPlugins,
    selectPluginArchive,
    importPluginArchive,
    uninstallPlugin,
    togglePlugin,
    setAllPluginsEnabled,
    openPluginFolder,
    installAsaApi,
    createDefaultPlugin,
    toggleApiLoader,
    startServer,
    stopServer
} from '../utils/tauri';
import { PluginInfo, PluginScanResult } from '../types';
import toast from 'react-hot-toast';
import { openUrl } from '@tauri-apps/plugin-opener';

import { useServerStore } from '../stores/serverStore';

const PLUGIN_REPOSITORY_URL = 'https://ark-server-api.com/';

export default function PluginManager() {
    const { t } = useTranslation();
    const { servers, refreshServers } = useServerStore();
    const [selectedServerId, setSelectedServerId] = useState<number | null>(null);
    const [scanResult, setScanResult] = useState<PluginScanResult | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [isImporting, setIsImporting] = useState(false);
    const [isInstallingApi, setIsInstallingApi] = useState(false);
    const [isCreatingDefault, setIsCreatingDefault] = useState(false);
    const [expandedPluginId, setExpandedPluginId] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState<'all' | 'enabled' | 'disabled' | 'error' | 'missing'>('all');
    const [isActionLoading, setIsActionLoading] = useState(false);
    const [confirmUninstallPlugin, setConfirmUninstallPlugin] = useState<PluginInfo | null>(null);

    const selectedServer = useMemo(() => servers.find(s => s.id === selectedServerId), [servers, selectedServerId]);

    const handleStartServerAction = async () => {
        if (!selectedServerId) return;
        setIsActionLoading(true);
        try {
            await startServer(selectedServerId);
            toast.success(t('serverManager.serverStarted', 'Server started successfully'));
            await refreshServers();
        } catch (error) {
            console.error('Failed to start server:', error);
            toast.error(String(error));
        } finally {
            setIsActionLoading(false);
        }
    };

    const handleStopServerAction = async () => {
        if (!selectedServerId) return;
        setIsActionLoading(true);
        try {
            await stopServer(selectedServerId);
            toast.success(t('serverManager.serverStopped', 'Server stopped successfully'));
            await refreshServers();
        } catch (error) {
            console.error('Failed to stop server:', error);
            toast.error(String(error));
        } finally {
            setIsActionLoading(false);
        }
    };

    // Auto-select first ASA server on mount or when servers load
    useEffect(() => {
        if (servers.length === 0) {
            refreshServers().catch(console.error);
        }
    }, []);

    const { activeServer } = useServerStore();
    useEffect(() => {
        if (activeServer) {
            setSelectedServerId(activeServer.id);
        }
    }, [activeServer]);

    // Scan/Load plugins when selected server changes
    const loadPluginData = async (silent = false) => {
        if (!selectedServerId) return;
        if (!silent) setIsLoading(true);
        try {
            const result = await scanPlugins(selectedServerId);
            setScanResult(result);
        } catch (error) {
            console.error('Failed to scan plugins:', error);
            toast.error(t('plugins.scanFailed', 'Failed to scan server plugins: {{error}}', { error: String(error) }));
        } finally {
            if (!silent) setIsLoading(false);
        }
    };

    useEffect(() => {
        loadPluginData();
    }, [selectedServerId]);

    // Active checks
    const isServerRunning = useMemo(() => {
        if (!selectedServer) return false;
        return ['starting', 'running', 'online', 'updating', 'restarting', 'stopping'].includes(selectedServer.status);
    }, [selectedServer]);

    // Toggle a plugin state
    const handleTogglePlugin = async (plugin: PluginInfo) => {
        if (!selectedServerId) return;

        const nextState = !plugin.enabled;
        
        // Optimistic UI update for launch mode banner responsiveness
        if (scanResult) {
            const updatedPlugins = scanResult.plugins.map(p => 
                p.id === plugin.id ? { ...p, enabled: nextState, status: nextState ? ('enabled' as const) : ('disabled' as const) } : p
            );
            const activeCount = updatedPlugins.filter(p => p.enabled && p.status === 'enabled').length;
            setScanResult({
                ...scanResult,
                plugins: updatedPlugins,
                activePluginCount: activeCount,
                launchExecutable: activeCount > 0 ? 'AsaApiLoader.exe' : 'ArkAscendedServer.exe'
            });
        }

        try {
            await togglePlugin(selectedServerId, plugin.folderName, nextState);
            toast.success(nextState ? t('plugins.enabled', 'Plugin enabled') : t('plugins.disabled', 'Plugin disabled'));
        } catch (error) {
            console.error('Failed to toggle plugin:', error);
            toast.error(String(error));
        } finally {
            // Reload canonical state
            await loadPluginData(true);
        }
    };

    // Toggle all plugins bulk helper
    const handleSetAllPlugins = async (enabled: boolean) => {
        if (!selectedServerId || !scanResult) return;

        const actionText = enabled ? t('plugins.enablingAll', 'Enabling all plugins...') : t('plugins.disablingAll', 'Disabling all plugins...');
        const toastId = toast.loading(actionText);

        try {
            await setAllPluginsEnabled(selectedServerId, enabled);
            toast.success(enabled ? t('plugins.allEnabled', 'All plugins enabled') : t('plugins.allDisabled', 'All plugins disabled'), { id: toastId });
        } catch (error) {
            console.error('Failed to toggle all plugins:', error);
            toast.error(t('plugins.toggleAllFailed', 'Failed to toggle all plugins: {{error}}', { error: String(error) }), { id: toastId });
        } finally {
            await loadPluginData();
        }
    };

    // Install ASA Server API from GitHub
    const handleInstallAsaApi = async () => {
        if (!selectedServerId) return;
        setIsInstallingApi(true);
        const toastId = toast.loading(t('plugins.installingLoader', 'Downloading and installing ASA Server API...'));
        try {
            const result = await installAsaApi(selectedServerId);
            toast.success(result, { id: toastId });
            await loadPluginData();
        } catch (error) {
            console.error('Failed to install ASA API:', error);
            toast.error(t('plugins.installLoaderFailed', 'Installation failed: {{error}}', { error: String(error) }), { id: toastId });
        } finally {
            setIsInstallingApi(false);
        }
    };

    // Import a ZIP plugin archive
    const handleImportPlugin = async () => {
        if (!selectedServerId) {
            toast.error(t('plugins.selectServerFirst', 'Please select a server first'));
            return;
        }

        try {
            const archivePath = await selectPluginArchive();
            if (!archivePath) return; // cancelled

            setIsImporting(true);
            toast.loading(t('plugins.importing', 'Importing plugin...'), { id: 'import' });

            const plugin = await importPluginArchive(selectedServerId, archivePath);
            toast.success(t('plugins.importSuccess', 'Plugin "{{name}}" imported successfully', { name: plugin.name }), { id: 'import' });

            await loadPluginData();
        } catch (error) {
            console.error('Failed to import plugin:', error);
            toast.error(t('plugins.importFailed', 'Import failed: {{error}}', { error: String(error) }), { id: 'import' });
        } finally {
            setIsImporting(false);
        }
    };

    // Create a new default template plugin
    const handleCreateDefaultPlugin = async () => {
        if (!selectedServerId) {
            toast.error(t('plugins.selectServerFirst', 'Please select a server first'));
            return;
        }

        setIsCreatingDefault(true);
        const toastId = toast.loading(t('plugins.creatingDefault', 'Creating default plugin template...'));
        try {
            await createDefaultPlugin(selectedServerId);
            toast.success(t('plugins.createDefaultSuccess', 'DefaultPlugin template created. Configure parameters in config.json.'), { id: toastId, duration: 6000 });
            await loadPluginData();
        } catch (error) {
            console.error('Failed to create default plugin:', error);
            toast.error(t('plugins.createDefaultFailed', 'Failed to create default plugin: {{error}}', { error: String(error) }), { id: toastId });
        } finally {
            setIsCreatingDefault(false);
        }
    };

    // Uninstall a plugin
    const executeUninstallPlugin = async (plugin: PluginInfo) => {
        if (!selectedServerId) return;

        const toastId = toast.loading(t('plugins.uninstalling', 'Uninstalling plugin...'));
        try {
            await uninstallPlugin(selectedServerId, plugin.folderName);
            toast.success(t('plugins.uninstallSuccess', 'Plugin uninstalled successfully'), { id: toastId });
            if (expandedPluginId === plugin.id) {
                setExpandedPluginId(null);
            }
            await loadPluginData();
        } catch (error) {
            console.error('Failed to uninstall plugin:', error);
            toast.error(t('plugins.uninstallFailed', 'Failed to uninstall: {{error}}', { error: String(error) }), { id: toastId });
        } finally {
            setConfirmUninstallPlugin(null);
        }
    };

    // Open plugins directory in explorer
    const handleOpenPluginsFolder = async () => {
        if (!selectedServerId) return;
        try {
            await openPluginFolder(selectedServerId);
        } catch (error) {
            console.error('Failed to open plugins directory:', error);
            toast.error(t('plugins.openFolderFailed', 'Failed to open folder: {{error}}', { error: String(error) }));
        }
    };

    // Toggle the overall API Loader state
    const handleToggleApiLoader = async () => {
        if (!selectedServerId || !scanResult) return;
        
        const nextState = !scanResult.apiLoaderEnabled;
        
        // Optimistic UI update
        setScanResult({
            ...scanResult,
            apiLoaderEnabled: nextState,
            launchExecutable: nextState && scanResult.loaderInstalled ? 'AsaApiLoader.exe' : 'ArkAscendedServer.exe'
        });

        try {
            await toggleApiLoader(selectedServerId, nextState);
            toast.success(nextState ? t('plugins.apiLoaderEnabled', 'API Loader enabled') : t('plugins.apiLoaderDisabled', 'API Loader disabled'));
        } catch (error) {
            console.error('Failed to toggle API Loader:', error);
            toast.error(String(error));
        } finally {
            await loadPluginData(true);
        }
    };

    // Filtering plugins based on search query and status filter tab
    const filteredPlugins = useMemo(() => {
        if (!scanResult) return [];
        return scanResult.plugins.filter(plugin => {
            const matchesSearch = plugin.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                plugin.folderName.toLowerCase().includes(searchQuery.toLowerCase());

            if (!matchesSearch) return false;

            switch (statusFilter) {
                case 'enabled':
                    return plugin.enabled && plugin.status === 'enabled';
                case 'disabled':
                    return !plugin.enabled && plugin.status === 'disabled';
                case 'error':
                    return plugin.status === 'error';
                case 'missing':
                    return plugin.status === 'missing';
                default:
                    return true;
            }
        });
    }, [scanResult, searchQuery, statusFilter]);

    // Helpers to check dependency status
    const getDependencyState = (depName: string) => {
        if (!scanResult) return { exists: false, enabled: false };
        const dep = scanResult.plugins.find(p => p.folderName === depName);
        return {
            exists: !!dep && dep.status !== 'missing',
            enabled: !!dep && dep.enabled && dep.status === 'enabled'
        };
    };

    const theme = getEngineTheme('ASA');

    const filterItems = useMemo(() => {
        if (!scanResult) return [];
        const filters = ['all', 'enabled', 'disabled', 'error', 'missing'] as const;
        return filters.map(filter => ({
            id: filter,
            label: t(`plugins.filter.${filter}`, filter.charAt(0).toUpperCase() + filter.slice(1)),
            count: scanResult.plugins.filter(p => {
                if (filter === 'all') return true;
                if (filter === 'enabled') return p.enabled && p.status === 'enabled';
                if (filter === 'disabled') return !p.enabled && p.status === 'disabled';
                return p.status === filter;
            }).length,
        }));
    }, [scanResult, t]);

    return (
        <div className="space-y-6 pb-16">
            <PageHeader
                title={t('plugins.title', 'Plugin Manager')}
                subtitle={t('plugins.subtitle', 'Manage ASA Server API plugins, toggle launch modes, and validate dependencies')}
                icon={Plug}
                engine="ASA"
                actions={
                    <div className="flex flex-wrap items-center gap-2.5">
                        {servers.length > 0 && (
                            <ServerSelect
                                value={selectedServerId}
                                onChange={setSelectedServerId}
                                accentColor="sky"
                                className="w-52"
                            />
                        )}
                        <button
                            onClick={handleOpenPluginsFolder}
                            disabled={!selectedServerId}
                            className="flex items-center gap-2 h-9 px-3.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] rounded-lg transition-colors disabled:opacity-50 font-medium text-xs cursor-pointer"
                            title={t('plugins.openFolderTooltip', 'Open Plugins directory in File Explorer')}
                        >
                            <FolderOpen className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                            <span>{t('plugins.openFolder', 'Plugins Folder')}</span>
                        </button>

                        <button
                            onClick={handleCreateDefaultPlugin}
                            disabled={isCreatingDefault || !selectedServerId}
                            className="flex items-center gap-2 h-9 px-3.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] rounded-lg transition-colors disabled:opacity-50 font-medium text-xs cursor-pointer"
                        >
                            {isCreatingDefault ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} /> : <Plug className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />}
                            <span>{t('plugins.createDefault', 'Create Template')}</span>
                        </button>

                        <button
                            onClick={handleImportPlugin}
                            disabled={isImporting || !selectedServerId}
                            className={cn('flex items-center gap-2 h-9 px-4 rounded-lg transition-colors disabled:opacity-50 font-medium text-xs cursor-pointer', theme.primaryButton)}
                        >
                            {isImporting ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} /> : <Download className="w-4 h-4" strokeWidth={1.5} />}
                            <span>{t('plugins.import', 'Import Plugin')}</span>
                        </button>
                    </div>
                }
            />

            {/* Launch banner & Warnings container */}
            {selectedServerId && scanResult && (
                <div className="space-y-4">
                    {/* Running warning */}
                    {isServerRunning && (
                        <div className="bg-sky-500/10 border border-sky-500/25 rounded-xl p-4 flex items-center gap-3">
                            <Info className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" strokeWidth={1.5} />
                            <p className="text-[var(--text-primary)] text-xs font-medium">
                                {t('plugins.serverRunningWarning', 'Server is currently running/online. Changes to plugin states will take effect on next start.')}
                            </p>
                        </div>
                    )}

                    {/* Two-column Launch Status & Controls */}
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                        {/* LEFT — Launch Mode Status Panel */}
                        <div className="rounded-xl p-5 border border-[var(--border)] bg-[var(--surface)] flex items-start gap-4">
                            <div className={cn(
                                'w-10 h-10 rounded-lg border flex items-center justify-center shrink-0',
                                scanResult.launchExecutable === 'AsaApiLoader.exe'
                                    ? 'bg-emerald-500/12 border-emerald-500/25 text-emerald-600 dark:text-[#4cc38a]'
                                    : cn(theme.accentSoftBg, theme.accentBorder, theme.accentText)
                            )}>
                                <Plug className="w-5 h-5" strokeWidth={1.5} />
                            </div>
                            <div className="flex-1 min-w-0">
                                <h3 className="font-semibold text-[var(--text-primary)] text-sm">
                                    {scanResult.launchExecutable === 'AsaApiLoader.exe'
                                        ? t('plugins.loaderLaunchMode', 'Launch Mode: Plugin Loader Active')
                                        : t('plugins.normalLaunchMode', 'Launch Mode: Normal Server Active')
                                    }
                                </h3>
                                <p className="text-[var(--text-secondary)] text-xs mt-1 leading-relaxed">
                                    {scanResult.launchExecutable === 'AsaApiLoader.exe'
                                        ? t('plugins.loaderLaunchDesc', 'Using {{exe}} to launch the server with hook plugins.', { exe: scanResult.launchExecutable })
                                        : t('plugins.normalLaunchDesc', 'Using {{exe}} (plugins loader disabled or missing).', { exe: scanResult.launchExecutable })
                                    }
                                </p>
                                <div className="mt-2.5 font-mono text-xs bg-[var(--bg-deep)] px-3 py-1.5 rounded-lg border border-[var(--border)] text-[var(--text-primary)] select-all inline-block">
                                    {scanResult.launchExecutable}
                                </div>
                            </div>
                        </div>

                        {/* RIGHT — Server Controls Panel */}
                        <div className="rounded-xl p-5 border border-[var(--border)] bg-[var(--surface)] flex flex-col justify-between gap-4">
                            <div className="flex items-center justify-between gap-3">
                                <span className="text-xs font-medium text-[var(--text-muted)]">{t('plugins.serverControls', 'Server Controls')}</span>
                                {selectedServer && (
                                    <StatusBadge
                                        status={selectedServer.status || 'stopped'}
                                        label={t(`logs.serverStatus.${selectedServer.status || 'stopped'}`, { defaultValue: selectedServer.status || 'stopped' })}
                                    />
                                )}
                            </div>

                            <div className="flex flex-wrap items-center gap-3">
                                {/* Server Start/Stop */}
                                {selectedServer && (
                                    <button
                                        onClick={isServerRunning ? handleStopServerAction : handleStartServerAction}
                                        disabled={isActionLoading || selectedServer.status === 'starting' || selectedServer.status === 'updating' || selectedServer.status === 'restarting'}
                                        className={cn(
                                            'flex items-center gap-2 h-9 px-3.5 rounded-lg text-xs font-medium transition-colors cursor-pointer select-none border disabled:opacity-50',
                                            isServerRunning
                                                ? 'bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-[#e5484d] border-rose-500/25'
                                                : 'bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-600 dark:text-[#4cc38a] border-emerald-500/25'
                                        )}
                                    >
                                        {isActionLoading ? (
                                            <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} />
                                        ) : (
                                            <Server className="w-4 h-4" strokeWidth={1.5} />
                                        )}
                                        <span>
                                            {isServerRunning
                                                ? t('serverManager.stopServer', 'Stop Server')
                                                : t('serverManager.startServer', 'Start Server')
                                            }
                                        </span>
                                    </button>
                                )}

                                {/* API Loader Toggle */}
                                <div className="flex items-center gap-2.5 bg-[var(--bg-deep)] px-3.5 h-9 rounded-lg border border-[var(--border)]">
                                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                                        {t('plugins.serverApiToggle', 'Server API (Loader)')}
                                    </span>
                                    <button
                                        onClick={handleToggleApiLoader}
                                        disabled={!scanResult.loaderInstalled || isServerRunning}
                                        className={cn(
                                            'relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border border-transparent transition-colors duration-150 focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed',
                                            scanResult.apiLoaderEnabled ? theme.accentBg : 'bg-[var(--surface-active)] border-[var(--border)]'
                                        )}
                                        role="switch"
                                        aria-checked={scanResult.apiLoaderEnabled}
                                    >
                                        <span
                                            aria-hidden="true"
                                            className={cn(
                                                'pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white transition duration-150',
                                                scanResult.apiLoaderEnabled ? 'translate-x-4' : 'translate-x-0.5'
                                            )}
                                        />
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Loader warning banner */}
                    {!scanResult.loaderInstalled && (
                        <div className="bg-amber-500/10 border border-amber-500/25 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                            <div className="flex items-start gap-3.5">
                                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" strokeWidth={1.5} />
                                <div>
                                    <h4 className="text-[var(--text-primary)] font-semibold text-sm">{t('plugins.loaderMissing', 'ASA Server API (AsaApiLoader.exe) Not Installed')}</h4>
                                    <p className="text-[var(--text-secondary)] text-xs mt-1 leading-relaxed">
                                        {t('plugins.loaderMissingDesc', 'The plugin loader is required to load enabled plugins. Toggling plugins is locked until you install the API.')}
                                    </p>
                                </div>
                            </div>
                            <div className="flex items-center gap-2.5 shrink-0 self-end md:self-center">
                                <button
                                    onClick={handleInstallAsaApi}
                                    disabled={isInstallingApi}
                                    className={cn('flex items-center gap-2 h-9 px-4 rounded-lg transition-colors disabled:opacity-50 font-medium text-xs cursor-pointer shrink-0', theme.primaryButton)}
                                >
                                    {isInstallingApi ? (
                                        <>
                                            <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} />
                                            <span>{t('plugins.installing', 'Installing...')}</span>
                                        </>
                                    ) : (
                                        <>
                                            <Download className="w-4 h-4" strokeWidth={1.5} />
                                            <span>{t('plugins.autoInstallApi', 'Auto Install API')}</span>
                                        </>
                                    )}
                                </button>
                                <button
                                    onClick={() => openUrl(`${PLUGIN_REPOSITORY_URL}resources/asa-server-api.31/`)}
                                    className="h-9 px-3.5 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] rounded-lg transition-colors text-xs font-medium cursor-pointer shrink-0"
                                >
                                    {t('plugins.manualDownload', 'Manual Download')}
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* Main plugins directory container */}
            {selectedServerId && scanResult && (
                <div className="space-y-4">
                    {/* Control and filtering bar */}
                    <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4">
                        {/* Search and Tabs */}
                        <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3 flex-1">
                            <div className="relative flex-1 max-w-md">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                <input
                                    type="text"
                                    placeholder={t('plugins.searchPlaceholder', 'Filter by name or folder...')}
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    className="w-full h-9 pl-9 pr-3 bg-[var(--input-background)] border border-[var(--input-border)] focus:border-[var(--border-hover)] rounded-lg transition-colors text-xs outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                                />
                            </div>

                            <FilterTabs
                                engine="ASA"
                                value={statusFilter}
                                onChange={setStatusFilter}
                                items={filterItems}
                            />
                        </div>

                        {/* Bulk Enable/Disable buttons */}
                        <div className="flex items-center gap-2 shrink-0">
                            <button
                                onClick={() => handleSetAllPlugins(true)}
                                disabled={!scanResult.loaderInstalled || scanResult.plugins.length === 0}
                                className="h-9 px-3 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors disabled:opacity-50 cursor-pointer"
                            >
                                {t('plugins.enableAll', 'Enable All')}
                            </button>
                            <button
                                onClick={() => handleSetAllPlugins(false)}
                                disabled={!scanResult.loaderInstalled || scanResult.plugins.length === 0}
                                className="h-9 px-3 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors disabled:opacity-50 cursor-pointer"
                            >
                                {t('plugins.disableAll', 'Disable All')}
                            </button>
                            <button
                                onClick={() => loadPluginData()}
                                disabled={isLoading}
                                className="h-9 w-9 flex items-center justify-center bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg transition-colors cursor-pointer"
                                title={t('plugins.refresh', 'Refresh list')}
                            >
                                <RefreshCw className={cn('w-4 h-4', isLoading && 'animate-spin')} strokeWidth={1.5} />
                            </button>
                        </div>
                    </div>

                    {/* Plugins grid list */}
                    {isLoading ? (
                        <div className="flex flex-col items-center justify-center py-20 bg-[var(--surface)] rounded-xl border border-[var(--border)]">
                            <Loader2 className={cn('w-7 h-7 animate-spin mb-3', theme.accentText)} strokeWidth={1.5} />
                            <p className="text-[var(--text-secondary)] text-sm font-medium">{t('plugins.scanningFolder', 'Scanning plugins folder...')}</p>
                        </div>
                    ) : filteredPlugins.length === 0 ? (
                        <div className="text-center py-16 bg-[var(--surface)] rounded-xl border border-dashed border-[var(--border)]">
                            <Package className="w-10 h-10 text-[var(--text-muted)] mx-auto mb-3" strokeWidth={1.5} />
                            <h3 className="text-base font-semibold text-[var(--text-primary)]">{t('plugins.noPlugins', 'No Plugins Discovered')}</h3>
                            <p className="text-sm text-[var(--text-secondary)] mt-1.5 mb-5 max-w-md mx-auto leading-relaxed">
                                {searchQuery || statusFilter !== 'all'
                                    ? t('plugins.noMatchingPlugins', 'No plugins matching current filters were found.')
                                    : t('plugins.noPluginsDesc', 'No plugins found in the directory. Download and import archives to activate hooks.')}
                            </p>
                            {!searchQuery && statusFilter === 'all' && (
                                <button
                                    onClick={() => openUrl(PLUGIN_REPOSITORY_URL)}
                                    className={cn('inline-flex items-center gap-2 h-9 px-4 rounded-lg transition-colors font-medium cursor-pointer text-xs border', theme.accentSoftBg, theme.accentBorder, theme.accentText)}
                                >
                                    <ExternalLink className="w-4 h-4" strokeWidth={1.5} />
                                    <span>{t('plugins.visitRepo', 'Browse Official Repository')}</span>
                                </button>
                            )}
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                            {filteredPlugins.map((plugin) => {
                                const isExpanded = expandedPluginId === plugin.id;
                                const badgeStatus =
                                    plugin.status === 'enabled'
                                        ? 'online'
                                        : plugin.status === 'error'
                                            ? 'crashed'
                                            : plugin.status === 'missing'
                                                ? 'outdated'
                                                : 'stopped';

                                return (
                                    <div
                                        key={plugin.id}
                                        className={cn(
                                            'bg-[var(--surface)] rounded-xl border transition-colors overflow-hidden',
                                            isExpanded
                                                ? cn(theme.accentBorder, 'xl:col-span-2')
                                                : 'border-[var(--border)] hover:border-[var(--border-hover)]',
                                            plugin.status === 'error' && 'border-rose-500/30',
                                            plugin.status === 'missing' && 'border-amber-500/30'
                                        )}
                                    >
                                        {/* Card Top / Header row */}
                                        <div
                                            onClick={() => setExpandedPluginId(isExpanded ? null : plugin.id)}
                                            className="p-4 flex items-center justify-between gap-4 cursor-pointer select-none"
                                        >
                                            <div className="flex items-center gap-3.5 flex-1 min-w-0">
                                                <div className={cn(
                                                    'w-10 h-10 rounded-lg shrink-0 border flex items-center justify-center transition-colors',
                                                    plugin.enabled && plugin.status === 'enabled'
                                                        ? cn(theme.accentSoftBg, theme.accentText, theme.accentBorder)
                                                        : 'bg-[var(--bg-deep)] text-[var(--text-muted)] border-[var(--border)]'
                                                )}>
                                                    <Plug className="w-4 h-4" strokeWidth={1.5} />
                                                </div>
                                                <div className="min-w-0">
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <h4 className="text-[var(--text-primary)] font-semibold truncate text-sm">{plugin.name}</h4>
                                                        <span className="text-xs font-mono text-[var(--text-secondary)] bg-[var(--bg-deep)] px-2 py-0.5 rounded-[6px] border border-[var(--border)]">
                                                            {plugin.folderName}
                                                        </span>
                                                        {plugin.version && (
                                                            <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">v{plugin.version}</span>
                                                        )}
                                                    </div>
                                                    <div className="flex items-center gap-2 mt-1 text-xs text-[var(--text-muted)]">
                                                        {plugin.author && (
                                                            <span>{t('plugins.by', 'by {{author}}', { author: plugin.author })}</span>
                                                        )}
                                                        {plugin.author && plugin.dependencies.length > 0 && <span>•</span>}
                                                        {plugin.dependencies.length > 0 && (
                                                            <span className="font-mono tabular-nums">
                                                                {t('plugins.depCount', '{{count}} dependencies', { count: plugin.dependencies.length })}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Badges, Toggle and Arrow controls */}
                                            <div className="flex items-center gap-2.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                                                <StatusBadge
                                                    status={badgeStatus}
                                                    label={t(`plugins.status.${plugin.status}`, plugin.status)}
                                                />

                                                {/* Power toggle */}
                                                <button
                                                    onClick={() => handleTogglePlugin(plugin)}
                                                    disabled={!scanResult.loaderInstalled || plugin.status === 'error' || plugin.status === 'missing'}
                                                    className={cn(
                                                        'h-8 w-8 flex items-center justify-center rounded-lg transition-colors border shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
                                                        plugin.enabled && plugin.status === 'enabled'
                                                            ? 'bg-emerald-500/12 text-emerald-600 dark:text-[#4cc38a] border-emerald-500/25 hover:bg-emerald-500/20'
                                                            : 'bg-[var(--bg-deep)] text-[var(--text-muted)] border-[var(--border)] hover:text-[var(--text-primary)]'
                                                    )}
                                                    title={plugin.enabled ? t('plugins.clickToDisable', 'Disable plugin') : t('plugins.clickToEnable', 'Enable plugin')}
                                                >
                                                    <Power className="w-4 h-4" strokeWidth={1.5} />
                                                </button>

                                                {/* Expand chevron */}
                                                <button
                                                    onClick={() => setExpandedPluginId(isExpanded ? null : plugin.id)}
                                                    className="h-8 w-8 flex items-center justify-center hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg transition-colors cursor-pointer"
                                                >
                                                    {isExpanded ? <ChevronUp className="w-4 h-4" strokeWidth={1.5} /> : <ChevronDown className="w-4 h-4" strokeWidth={1.5} />}
                                                </button>
                                            </div>
                                        </div>

                                        {/* Expandable plugin details panel */}
                                        {isExpanded && (
                                            <div className="px-4 pb-4 pt-3 border-t border-[var(--border)] bg-[var(--bg-deep)] space-y-4">
                                                {/* Error banner inside plugin if error exists */}
                                                {plugin.statusMessage && (
                                                    <div className={cn(
                                                        'p-3.5 rounded-lg flex items-start gap-2.5 border text-xs',
                                                        plugin.status === 'error'
                                                            ? 'bg-rose-500/10 border-rose-500/25 text-rose-600 dark:text-[#e5484d]'
                                                            : 'bg-amber-500/10 border-amber-500/25 text-amber-600 dark:text-amber-400'
                                                    )}>
                                                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.5} />
                                                        <div>
                                                            <h5 className="font-semibold text-[var(--text-primary)] mb-0.5">
                                                                {plugin.status === 'error' ? t('plugins.errorDetected', 'Plugin Loading Error') : t('plugins.missingTitle', 'Plugin Missing')}
                                                            </h5>
                                                            <p className="text-[var(--text-secondary)] leading-relaxed">{plugin.statusMessage}</p>
                                                        </div>
                                                    </div>
                                                )}

                                                {/* Description */}
                                                <div>
                                                    <h5 className="text-xs font-medium text-[var(--text-muted)] mb-1">{t('plugins.description', 'Description')}</h5>
                                                    <p className="text-[var(--text-secondary)] text-sm leading-relaxed max-w-4xl">
                                                        {plugin.description || t('plugins.noDescription', 'No description provided for this plugin.')}
                                                    </p>
                                                </div>

                                                {/* Dependencies */}
                                                {plugin.dependencies.length > 0 && (
                                                    <div>
                                                        <h5 className="text-xs font-medium text-[var(--text-muted)] mb-2">{t('plugins.dependencies', 'Dependencies')}</h5>
                                                        <div className="flex flex-col gap-2 max-w-md">
                                                            {plugin.dependencies.map(dep => {
                                                                const state = getDependencyState(dep);
                                                                return (
                                                                    <div key={dep} className="flex items-center justify-between p-2.5 bg-[var(--surface)] rounded-lg border border-[var(--border)] text-xs">
                                                                        <span className="font-mono text-[var(--text-primary)]">{dep}</span>
                                                                        <div className="flex items-center gap-2">
                                                                            {state.exists ? (
                                                                                state.enabled ? (
                                                                                    <span className="flex items-center gap-1 text-emerald-600 dark:text-[#4cc38a] font-medium text-xs bg-emerald-500/12 border border-emerald-500/25 px-2 py-0.5 rounded-[6px]">
                                                                                        <Check className="w-3 h-3" strokeWidth={1.5} />
                                                                                        <span>{t('plugins.depActive', 'Active')}</span>
                                                                                    </span>
                                                                                ) : (
                                                                                    <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium text-xs bg-amber-500/12 border border-amber-500/25 px-2 py-0.5 rounded-[6px]">
                                                                                        <AlertTriangle className="w-3 h-3" strokeWidth={1.5} />
                                                                                        <span>{t('plugins.depDisabled', 'Disabled')}</span>
                                                                                    </span>
                                                                                )
                                                                            ) : (
                                                                                <span className="flex items-center gap-1 text-rose-600 dark:text-[#e5484d] font-medium text-xs bg-rose-500/12 border border-rose-500/25 px-2 py-0.5 rounded-[6px]">
                                                                                    <XCircle className="w-3 h-3" strokeWidth={1.5} />
                                                                                    <span>{t('plugins.depMissing', 'Missing')}</span>
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                    </div>
                                                                );
                                                            })}
                                                        </div>
                                                    </div>
                                                )}

                                                {/* Install Path */}
                                                <div>
                                                    <h5 className="text-xs font-medium text-[var(--text-muted)] mb-1">{t('plugins.installPath', 'Installed Path')}</h5>
                                                    <code className={cn('text-xs font-mono bg-[var(--surface)] border border-[var(--border)] px-3 py-2 rounded-lg block overflow-x-auto select-all', theme.accentText)}>
                                                        {plugin.installedPath}
                                                    </code>
                                                </div>

                                                {/* Danger/Action Panel */}
                                                <div className="pt-3 flex items-center justify-between border-t border-[var(--border)]">
                                                    <div className="text-xs text-[var(--text-muted)] font-mono">
                                                        {t('plugins.id', 'ID: {{id}}', { id: plugin.id })}
                                                    </div>
                                                    <button
                                                        onClick={() => setConfirmUninstallPlugin(plugin)}
                                                        className="flex items-center gap-1.5 h-8 px-3 bg-rose-500/12 hover:bg-rose-500/20 text-rose-600 dark:text-[#e5484d] border border-rose-500/25 rounded-lg transition-colors text-xs font-medium cursor-pointer"
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                        <span>{t('plugins.delete', 'Uninstall Plugin')}</span>
                                                    </button>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}

            {/* Loading state when scan result is not yet available */}
            {selectedServerId && isLoading && !scanResult && (
                <div className="flex flex-col items-center justify-center py-20 bg-[var(--surface)] rounded-xl border border-[var(--border)]">
                    <Loader2 className={cn('w-7 h-7 animate-spin mb-3', theme.accentText)} strokeWidth={1.5} />
                    <p className="text-[var(--text-primary)] text-sm font-medium">{t('plugins.scanningFolder', 'Scanning plugins folder...')}</p>
                    <p className="text-[var(--text-secondary)] text-xs mt-1">{t('plugins.loadingDetails', 'Checking server directory and plugin configurations.')}</p>
                </div>
            )}

            {/* Error or unable to load state */}
            {selectedServerId && !isLoading && !scanResult && (
                <div className="text-center py-16 bg-[var(--surface)] rounded-xl border border-dashed border-[var(--border)]">
                    <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto mb-3" strokeWidth={1.5} />
                    <h3 className="text-base font-semibold text-[var(--text-primary)]">{t('plugins.unableToLoad', 'Plugins Unavailable')}</h3>
                    <p className="text-[var(--text-secondary)] mt-1.5 mb-5 max-w-md mx-auto leading-relaxed text-sm">
                        {t('plugins.unableToLoadDesc', 'Could not load plugin data for this server. Check that the server directory exists and is accessible.')}
                    </p>
                    <button
                        onClick={() => loadPluginData()}
                        className={cn('inline-flex items-center gap-2 h-9 px-4 border rounded-lg transition-colors font-medium cursor-pointer text-xs', theme.accentSoftBg, theme.accentBorder, theme.accentText)}
                    >
                        <RefreshCw className="w-4 h-4" strokeWidth={1.5} />
                        <span>{t('plugins.retry', 'Retry Scan')}</span>
                    </button>
                </div>
            )}

            {/* Inactive Server Selected details */}
            {!selectedServerId && (
                <div className="text-center py-16 bg-[var(--surface)] rounded-xl border border-dashed border-[var(--border)]">
                    <Server className="w-10 h-10 text-[var(--text-muted)] mx-auto mb-3" strokeWidth={1.5} />
                    <h3 className="text-base font-semibold text-[var(--text-primary)]">{t('plugins.noServerSelected', 'No Server Selected')}</h3>
                    <p className="text-sm text-[var(--text-secondary)] mt-1">{t('plugins.selectServerDesc', 'Select an ASA game server from the dropdown to audit and configure its hook plugins.')}</p>
                </div>
            )}

            <ConfirmDialog
                isOpen={confirmUninstallPlugin !== null}
                onClose={() => setConfirmUninstallPlugin(null)}
                onConfirm={() => confirmUninstallPlugin && executeUninstallPlugin(confirmUninstallPlugin)}
                title={t('plugins.delete', 'Uninstall Plugin')}
                message={t('plugins.confirmUninstall', 'Are you sure you want to uninstall "{{name}}"? This deletes its folder and config files.', { name: confirmUninstallPlugin?.name || '' })}
                variant="danger"
            />
        </div>
    );
}
