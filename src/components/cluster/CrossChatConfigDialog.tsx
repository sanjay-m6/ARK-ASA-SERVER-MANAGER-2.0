import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Database, Loader2, Check, Copy, Wifi, Layers, MessageSquare, Terminal, Wand2, CheckCircle2, ChevronDown, ChevronUp, BookOpen, Tag, BellOff, ExternalLink } from 'lucide-react';
import { openUrl } from '@tauri-apps/plugin-opener';
import { cn } from '../../utils/helpers';
import { Cluster } from '../../types';
import {
    getClusterCrossChatConfig,
    saveClusterCrossChatConfig,
    toggleClusterCrossChat,
    getClusterCrossChatStatus,
    applyLaccModToCluster,
    installCrosschatAscendedPlugin,
    testMysqlConnection,
    ClusterCrossChatConfig
} from '../../utils/tauri';
import toast from 'react-hot-toast';
import { useTranslation, Trans } from 'react-i18next';

import { useServerStore } from '../../stores/serverStore';
import { NumberInput } from '../ui/NumberInput';

interface CrossChatConfigDialogProps {
    isOpen: boolean;
    cluster: Cluster;
    onClose: () => void;
    onSaved: (enabled: boolean) => void;
}

const getSuggestedMapAlias = (mapName?: string, serverName?: string): string => {
    if (!mapName) return serverName || 'Server';
    const lower = mapName.toLowerCase();
    if (lower.includes('theisland') || lower.includes('island')) return 'Island';
    if (lower.includes('scorched')) return 'Scorched Earth';
    if (lower.includes('aberration')) return 'Aberration';
    if (lower.includes('extinction')) return 'Extinction';
    if (lower.includes('blinkingfluid') || lower.includes('genesis')) return 'Genesis';
    if (lower.includes('ragnarok')) return 'Ragnarok';
    if (lower.includes('valguero')) return 'Valguero';
    if (lower.includes('crystalisles') || lower.includes('crystal')) return 'Crystal Isles';
    if (lower.includes('center')) return 'The Center';
    if (lower.includes('lostisland')) return 'Lost Island';
    if (lower.includes('fjordur')) return 'Fjordur';
    if (lower.includes('astral')) return 'Astral';
    return mapName.replace(/_WP$|_P$/i, '').trim() || serverName || 'Server';
};

export default function CrossChatConfigDialog({
    isOpen,
    cluster,
    onClose,
    onSaved,
}: CrossChatConfigDialogProps) {
    const { t } = useTranslation();
    const allServers = useServerStore(state => state.servers);
    const clusterServers = allServers.filter(s => cluster.serverIds.includes(s.id));

    const [activeTab, setActiveTab] = useState<'lacc' | 'asa_api' | 'native'>('lacc');
    const [isEnabled, setIsEnabled] = useState(false);
    const [serverAliases, setServerAliases] = useState<Record<string, string>>({});
    const [config, setConfig] = useState<ClusterCrossChatConfig>({
        mode: 'lacc',
        host: 'localhost',
        user: 'root',
        pass: '',
        dbName: 'test',
        port: 3306,
        fetchInterval: 0.25,
        debug: false,
    });
    const [isSaving, setIsSaving] = useState(false);
    const [isTestingConn, setIsTestingConn] = useState(false);
    const [isApplyingMod, setIsApplyingMod] = useState(false);
    const [isInstallingPlugin, setIsInstallingPlugin] = useState(false);
    const [isPluginInstalled, setIsPluginInstalled] = useState(false);
    const [isLaccInstalled, setIsLaccInstalled] = useState(false);
    const [sqlCopied, setSqlCopied] = useState(false);
    const [showGuide, setShowGuide] = useState(false);
    const [showLaccGuide, setShowLaccGuide] = useState(false);

    useEffect(() => {
        if (isOpen && cluster) {
            const loadConfig = async () => {
                try {
                    const status = await getClusterCrossChatStatus(cluster.id);
                    setIsEnabled(status);

                    const data = await getClusterCrossChatConfig(cluster.id);
                    setConfig(data);
                    if (data.mode) {
                        setActiveTab(data.mode);
                    }
                    if (data.serverAliases) {
                        setServerAliases(data.serverAliases);
                    }
                    if (data.isPluginInstalled) setIsPluginInstalled(true);
                    if (data.isLaccInstalled) setIsLaccInstalled(true);
                } catch (error) {
                    console.error('Failed to load cross-chat configuration:', error);
                    toast.error(t('clusterManager.loadConfigFailed', 'Failed to load configuration'));
                }
            };
            loadConfig();
        }
    }, [isOpen, cluster]);

    if (!isOpen) return null;

    const handleApplyLaccMod = async () => {
        setIsApplyingMod(true);
        try {
            const updatedCount = await applyLaccModToCluster(cluster.id);
            await useServerStore.getState().refreshServers();
            setIsLaccInstalled(true);
            toast.success(t('crossChatConfig.laccApplied', { defaultValue: 'LACC Mod ID (928795) applied to {{count}} servers in cluster!', count: updatedCount }));
        } catch (error) {
            console.error('Failed to apply LACC mod:', error);
            toast.error(t('crossChatConfig.applyModFailed', { defaultValue: 'Failed to apply mod: {{error}}', error: String(error) }));
        } finally {
            setIsApplyingMod(false);
        }
    };

    const handleInstallCrosschatPlugin = async () => {
        setIsInstallingPlugin(true);
        try {
            const count = await installCrosschatAscendedPlugin(cluster.id, config);
            setIsPluginInstalled(true);
            toast.success(t('crossChatConfig.pluginInstalled', { defaultValue: 'CrosschatAscended plugin installed & configured on {{count}} servers!', count }));
        } catch (error) {
            console.error('Failed to install AsaCrossChat plugin:', error);
            toast.error(t('crossChatConfig.pluginSetupFailed', { defaultValue: 'Plugin setup failed: {{error}}', error: String(error) }));
        } finally {
            setIsInstallingPlugin(false);
        }
    };

    const handleTestMysql = async () => {
        if (!config.host.trim() || !config.port) {
            toast.error(t('crossChatConfig.enterHostPort', 'Please enter a valid Host and Port first.'));
            return;
        }
        setIsTestingConn(true);
        try {
            await testMysqlConnection(config.host, config.port);
            toast.success(t('crossChatConfig.mysqlReached', { defaultValue: 'Successfully reached MySQL service at {{address}}!', address: `${config.host}:${config.port}` }));
        } catch (error) {
            toast.error(t('crossChatConfig.reachabilityFailed', { defaultValue: 'Database reachability check failed: {{error}}', error: String(error) }));
        } finally {
            setIsTestingConn(false);
        }
    };

    const handleCopySql = () => {
        const sql = `CREATE DATABASE IF NOT EXISTS \`${config.dbName || 'test'}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;\nUSE \`${config.dbName || 'test'}\`;\nCREATE TABLE IF NOT EXISTS \`chat_logs\` (\n  \`id\` INT AUTO_INCREMENT PRIMARY KEY,\n  \`server_key\` VARCHAR(64) NOT NULL,\n  \`player_name\` VARCHAR(128) NOT NULL,\n  \`message\` TEXT NOT NULL,\n  \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`;
        navigator.clipboard.writeText(sql);
        setSqlCopied(true);
        toast.success(t('crossChatConfig.sqlCopied', 'MySQL utf8mb4 schema script copied to clipboard!'));
        setTimeout(() => setSqlCopied(false), 3000);
    };

    const handleSave = async () => {
        if (activeTab === 'asa_api') {
            if (!config.host.trim()) {
                toast.error(t('clusterManager.hostRequired', 'Database Host is required'));
                return;
            }
            if (!config.user.trim()) {
                toast.error(t('clusterManager.userRequired', 'Database User is required'));
                return;
            }
            if (!config.dbName.trim()) {
                toast.error(t('clusterManager.dbNameRequired', 'Database Name is required'));
                return;
            }
            if (config.port <= 0) {
                toast.error(t('clusterManager.portRequired', 'Valid Database Port is required'));
                return;
            }
        }

        setIsSaving(true);
        try {
            const updatedConfig = { ...config, mode: activeTab, serverAliases };
            await saveClusterCrossChatConfig(cluster.id, updatedConfig);
            await toggleClusterCrossChat(cluster.id, isEnabled);

            toast.success(t('crossChatConfig.saved', 'Cross-chat mode and settings saved successfully!'));
            onSaved(isEnabled);
            onClose();
        } catch (error) {
            console.error('Failed to save cross-chat configuration:', error);
            toast.error(t('clusterManager.saveConfigFailed', 'Failed to save configuration'));
        } finally {
            setIsSaving(false);
        }
    };

    return createPortal(
        <div 
            className="fixed inset-0 z-[9999] flex items-center justify-center pt-14 pb-6 px-4 bg-black/80"
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <div className="relative w-full max-w-2xl bg-[var(--surface)] border border-[var(--border)] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh] my-auto">
                {/* Modal Header */}
                <div className="flex items-center justify-between p-5 border-b border-[var(--border)] bg-[var(--bg-deep)] shrink-0">
                    <div className="flex items-center gap-3">
                        <div className="p-2.5 bg-emerald-500/10 rounded-xl border border-emerald-500/25 shrink-0">
                            <MessageSquare className="w-5 h-5 text-emerald-400" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h3 className="text-lg font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                {t('crossChatConfig.title', 'Cross-Server Chat Setup')}
                                <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/25">
                                    {cluster.name}
                                </span>
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)]">{t('crossChatConfig.subtitle', 'Choose the optimal cross-chat mechanism for your ARK cluster')}</p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        title={t('crossChatConfig.closeDialogEsc', 'Close Dialog (Esc)')}
                        aria-label={t('crossChatConfig.closeDialog', 'Close dialog')}
                        className="p-2 bg-[var(--surface-hover)] hover:bg-rose-500/15 text-[var(--text-muted)] hover:text-rose-400 border border-[var(--border)] hover:border-rose-500/30 rounded-lg transition-colors shrink-0 cursor-pointer"
                    >
                        <X className="w-5 h-5" strokeWidth={1.5} />
                    </button>
                </div>

                {/* Main Content Area */}
                <div className="p-6 overflow-y-auto space-y-5 flex-1">
                    {/* Master Enable Switch */}
                    <div className="flex items-center justify-between p-4 bg-[var(--bg-primary)] rounded-xl border border-[var(--border)]">
                        <div>
                            <h4 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                <MessageSquare className="w-4 h-4 text-emerald-400" strokeWidth={1.5} />
                                {t('crossChatConfig.enable', 'Enable Cross-Server Chat')}
                            </h4>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('crossChatConfig.enableDesc', 'Relay global chat messages across all maps in this cluster')}</p>
                        </div>
                        <label className="relative inline-flex items-center cursor-pointer">
                            <input
                                type="checkbox"
                                checked={isEnabled}
                                onChange={(e) => setIsEnabled(e.target.checked)}
                                className="sr-only peer"
                            />
                            <div className="w-11 h-6 bg-[var(--surface-active)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-5 peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-transform peer-checked:bg-emerald-500"></div>
                        </label>
                    </div>

                    {/* Mode Selection Tabs */}
                    <div>
                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-2.5">
                            {t('crossChatConfig.selectMethod', 'Select Cross-Chat Method')}
                        </label>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            {/* Tab 1: CurseForge Mod (LACC) */}
                            <button
                                type="button"
                                onClick={() => setActiveTab('lacc')}
                                className={cn(
                                    "p-4 rounded-xl border text-left transition-colors relative overflow-hidden flex flex-col justify-between cursor-pointer",
                                    activeTab === 'lacc'
                                        ? "bg-emerald-500/10 border-emerald-500/45 text-[var(--text-primary)]"
                                        : "bg-[var(--bg-primary)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                                )}
                            >
                                <div className="flex items-center justify-between mb-2">
                                    <Layers className="w-5 h-5 text-emerald-400" strokeWidth={1.5} />
                                    {isLaccInstalled ? (
                                        <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 flex items-center gap-1">
                                            <CheckCircle2 className="w-3 h-3" /> {t('crossChatConfig.modActive', 'Mod Active')}
                                        </span>
                                    ) : (
                                        <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
                                            {t('crossChatConfig.recommended', 'Recommended')}
                                        </span>
                                    )}
                                </div>
                                <div>
                                    <div className="font-semibold text-sm text-[var(--text-primary)]">{t('crossChatConfig.curseforgeMod', 'CurseForge Mod')}</div>
                                    <div className="text-xs text-[var(--text-secondary)] mt-1">{t('crossChatConfig.laccShortDesc', 'LACC Mod ID: 928795. Works on PC + Xbox + PS5 Crossplay.')}</div>
                                </div>
                            </button>

                            {/* Tab 2: AsaApi Plugin */}
                            <button
                                type="button"
                                onClick={() => setActiveTab('asa_api')}
                                className={cn(
                                    "p-4 rounded-xl border text-left transition-colors relative overflow-hidden flex flex-col justify-between cursor-pointer",
                                    activeTab === 'asa_api'
                                        ? "bg-sky-500/10 border-sky-500/45 text-[var(--text-primary)]"
                                        : "bg-[var(--bg-primary)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                                )}
                            >
                                <div className="flex items-center justify-between mb-2">
                                    <Database className="w-5 h-5 text-sky-400" strokeWidth={1.5} />
                                    {isPluginInstalled ? (
                                        <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 flex items-center gap-1">
                                            <CheckCircle2 className="w-3 h-3" /> {t('crossChatConfig.installed', 'Installed')}
                                        </span>
                                    ) : (
                                        <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-sky-500/15 text-sky-300 border border-sky-500/25">
                                            {t('crossChatConfig.advanced', 'Advanced')}
                                        </span>
                                    )}
                                </div>
                                <div>
                                    <div className="font-semibold text-sm text-[var(--text-primary)]">{t('crossChatConfig.asaApiPlugin', 'AsaApi Plugin')}</div>
                                    <div className="text-xs text-[var(--text-secondary)] mt-1">{t('crossChatConfig.asaApiShortDesc', 'CrosschatAscended via MySQL database sync.')}</div>
                                </div>
                            </button>

                            {/* Tab 3: Native RCON Relay */}
                            <button
                                type="button"
                                onClick={() => setActiveTab('native')}
                                className={cn(
                                    "p-4 rounded-xl border text-left transition-colors relative overflow-hidden flex flex-col justify-between cursor-pointer",
                                    activeTab === 'native'
                                        ? "bg-amber-500/10 border-amber-500/45 text-[var(--text-primary)]"
                                        : "bg-[var(--bg-primary)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                                )}
                            >
                                <div className="flex items-center justify-between mb-2">
                                    <Terminal className="w-5 h-5 text-amber-400" strokeWidth={1.5} />
                                    <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-amber-500/15 text-amber-300 border border-amber-500/25">
                                        {t('crossChatConfig.vanilla', 'Vanilla')}
                                    </span>
                                </div>
                                <div>
                                    <div className="font-semibold text-sm text-[var(--text-primary)]">{t('crossChatConfig.nativeRcon', 'Native RCON')}</div>
                                    <div className="text-xs text-[var(--text-secondary)] mt-1">{t('crossChatConfig.nativeShortDesc', 'Built-in Manager engine. 0 Mods / 0 Plugins needed.')}</div>
                                </div>
                            </button>
                        </div>
                    </div>

                    {/* Tab 1 Body: CurseForge Mod (LACC) */}
                    {activeTab === 'lacc' && (
                        <div className="space-y-4">
                            <div className="bg-[var(--bg-primary)] rounded-xl border border-emerald-500/25 p-5 space-y-4">
                                <div className="flex items-start gap-3">
                                    <Layers className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" strokeWidth={1.5} />
                                    <div className="flex-1">
                                        <div className="flex items-center justify-between flex-wrap gap-2">
                                            <h4 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                                {t('crossChatConfig.laccTitle', 'LACC Mod (In-Game Cross-Chat & Discord)')}
                                                {isLaccInstalled && (
                                                    <span className="px-2 py-0.5 bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 text-xs font-medium rounded-full flex items-center gap-1">
                                                        <CheckCircle2 className="w-3 h-3" /> {t('crossChatConfig.modActive', 'Mod Active')}
                                                    </span>
                                                )}
                                            </h4>
                                            <button
                                                type="button"
                                                onClick={() => openUrl('https://docudex.am-s.app/LACC/servers/config/')}
                                                className="text-xs text-emerald-400 hover:text-emerald-300 font-medium flex items-center gap-1 hover:underline cursor-pointer"
                                            >
                                                <span>{t('crossChatConfig.officialDocs', 'Official Documentation')}</span>
                                                <ExternalLink className="w-3 h-3" />
                                            </button>
                                        </div>
                                        <p className="text-xs text-[var(--text-secondary)] mt-1.5 leading-relaxed">
                                            <Trans i18nKey="crossChatConfig.laccDesc" defaults="LACC (Lily &amp; Azure's Cluster Chat, Mod ID <b>928795</b>) runs directly inside the Unreal Engine server process. It relays chat across PC, PlayStation 5, and Xbox through a shared Discord channel webhook or LACC bot without requiring database setup." components={{ b: <strong /> }} />
                                        </p>
                                    </div>
                                </div>

                                {isLaccInstalled && (
                                    <div className="p-3 bg-emerald-500/10 border border-emerald-500/25 rounded-xl flex items-center gap-2 text-xs text-emerald-300">
                                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                                        <span><Trans i18nKey="crossChatConfig.laccIncluded" defaults="<b>Mod ID 928795</b> is currently included in your cluster server launch parameters." components={{ b: <strong /> }} /></span>
                                    </div>
                                )}

                                <div className="pt-3 border-t border-[var(--border)] flex items-center justify-between gap-3">
                                    <div>
                                        <div className="text-xs font-mono text-emerald-400 font-semibold tabular-nums">{t('crossChatConfig.curseforgeModId', 'CurseForge Mod ID: 928795')}</div>
                                        <div className="text-xs text-[var(--text-muted)]">{t('crossChatConfig.autoAppends', 'Auto-appends to active mods list for all cluster servers')}</div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={handleApplyLaccMod}
                                        disabled={isApplyingMod}
                                        className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer bg-emerald-600 hover:bg-emerald-500 text-white"
                                    >
                                        {isApplyingMod ? (
                                            <Loader2 className="w-4 h-4 animate-spin" />
                                        ) : isLaccInstalled ? (
                                            <CheckCircle2 className="w-4 h-4 text-emerald-200" />
                                        ) : (
                                            <Wand2 className="w-4 h-4" />
                                        )}
                                        <span>{isLaccInstalled ? t('crossChatConfig.reapplyLacc', 'Re-Apply LACC Mod ID') : t('crossChatConfig.autoAddLacc', 'Auto-Add LACC Mod ID')}</span>
                                    </button>
                                </div>
                            </div>

                            {/* Collapsible LACC Configuration & Discord Setup Guide */}
                            <div className="bg-[var(--bg-primary)] rounded-xl border border-emerald-500/25 overflow-hidden">
                                <button
                                    type="button"
                                    onClick={() => setShowLaccGuide(!showLaccGuide)}
                                    className="w-full p-4 flex items-center justify-between text-left hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                                >
                                    <div className="flex items-center gap-2.5">
                                        <BookOpen className="w-4 h-4 text-emerald-400" strokeWidth={1.5} />
                                        <span className="text-xs font-semibold text-[var(--text-primary)]">{t('crossChatConfig.laccGuide', 'LACC Configuration & Discord Integration Guide')}</span>
                                        <span className="px-2 py-0.5 bg-emerald-500/15 text-emerald-300 text-xs rounded font-medium border border-emerald-500/25">
                                            {t('crossChatConfig.howItWorks', 'How It Works')}
                                        </span>
                                    </div>
                                    {showLaccGuide ? <ChevronUp className="w-4 h-4 text-[var(--text-muted)]" /> : <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />}
                                </button>

                                {showLaccGuide && (
                                    <div className="p-4 pt-0 border-t border-[var(--border)] space-y-3 text-xs text-[var(--text-secondary)]">
                                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-3">
                                            <div className="p-3 bg-[var(--surface)] border border-[var(--border)] rounded-xl space-y-1.5">
                                                <div className="font-semibold text-emerald-400 flex items-center gap-1.5">
                                                    <span className="w-4 h-4 rounded-full bg-emerald-500/20 text-emerald-300 flex items-center justify-center text-[11px] tabular-nums">1</span>
                                                    {t('crossChatConfig.laccStep1', 'Install Mod ID')}
                                                </div>
                                                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                                    <Trans i18nKey="crossChatConfig.laccStep1Desc" defaults="Click <b>Auto-Add LACC Mod ID</b> above to add <c>928795</c> to your servers' launch arguments so the game client and server download it automatically." components={{ b: <strong />, c: <code /> }} />
                                                </p>
                                            </div>

                                            <div className="p-3 bg-[var(--surface)] border border-[var(--border)] rounded-xl space-y-1.5">
                                                <div className="font-semibold text-emerald-400 flex items-center gap-1.5">
                                                    <span className="w-4 h-4 rounded-full bg-emerald-500/20 text-emerald-300 flex items-center justify-center text-[11px] tabular-nums">2</span>
                                                    {t('crossChatConfig.laccStep2', 'Create Discord Webhook')}
                                                </div>
                                                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                                    <Trans i18nKey="crossChatConfig.laccStep2Desc" defaults="In your Discord server, create a dedicated cross-chat channel, go to <b>Channel Settings → Integrations → Webhooks</b>, and copy the Webhook URL." components={{ b: <strong /> }} />
                                                </p>
                                            </div>

                                            <div className="p-3 bg-[var(--surface)] border border-[var(--border)] rounded-xl space-y-1.5">
                                                <div className="font-semibold text-emerald-400 flex items-center gap-1.5">
                                                    <span className="w-4 h-4 rounded-full bg-emerald-500/20 text-emerald-300 flex items-center justify-center text-[11px] tabular-nums">3</span>
                                                    {t('crossChatConfig.laccStep3', 'Configure INI')}
                                                </div>
                                                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                                    <Trans i18nKey="crossChatConfig.laccStep3Desc" defaults="In each server's <c>GameUserSettings.ini</c>, add the <c>[LACC]</c> section with your webhook URL and map name as documented." components={{ c: <code /> }} />
                                                </p>
                                            </div>
                                        </div>

                                        <div className="p-3 bg-[var(--surface)] border border-[var(--border)] rounded-xl space-y-2">
                                            <div className="text-xs font-semibold text-emerald-400">{t('crossChatConfig.laccExample', 'Example GameUserSettings.ini [LACC] Section:')}</div>
                                            <pre className="p-2.5 bg-[#0f0f10] rounded-lg text-xs font-mono text-emerald-300 overflow-x-auto border border-[var(--border)]">
{`[LACC]
ServerWebhookURL=https://discord.com/api/webhooks/your_webhook_id/your_token
ServerName=TheIsland
ShowServerName=True
EnableDiscordRelay=True`}
                                            </pre>
                                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                                <Trans i18nKey="crossChatConfig.laccFullOptions" defaults="For full configuration options (such as Discord Bot token, role mentions, and cluster keys), visit the <a>official LACC server config guide</a>." components={{ a: <a href="https://docudex.am-s.app/LACC/servers/config/" target="_blank" rel="noreferrer" onClick={(e) => { e.preventDefault(); openUrl('https://docudex.am-s.app/LACC/servers/config/'); }} className="text-emerald-400 underline font-medium hover:text-emerald-300" /> }} />
                                            </p>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Tab 2 Body: AsaApi Plugin (MySQL) */}
                    {activeTab === 'asa_api' && (
                        <div className="space-y-4">
                            {/* Interactive Setup & Install Guide Banner */}
                            <div className="bg-[var(--bg-primary)] rounded-xl border border-sky-500/25 overflow-hidden">
                                <button
                                    type="button"
                                    onClick={() => setShowGuide(!showGuide)}
                                    className="w-full p-4 flex items-center justify-between text-left hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                                >
                                    <div className="flex items-center gap-2.5">
                                        <BookOpen className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                                        <span className="text-xs font-semibold text-[var(--text-primary)]">{t('crossChatConfig.pluginGuide', 'CrosschatAscended (by Pelayori) — Installation Guide')}</span>
                                        <span className="px-2 py-0.5 bg-sky-500/15 text-sky-300 text-xs rounded font-medium border border-sky-500/25">
                                            {t('crossChatConfig.setupInstructions', 'Setup Instructions')}
                                        </span>
                                    </div>
                                    {showGuide ? <ChevronUp className="w-4 h-4 text-[var(--text-muted)]" /> : <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />}
                                </button>

                                {showGuide && (
                                    <div className="p-4 pt-0 border-t border-[var(--border)] space-y-3 text-xs text-[var(--text-secondary)]">
                                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-3">
                                            <div className="p-3 bg-[var(--surface)] border border-[var(--border)] rounded-xl space-y-1">
                                                <div className="font-semibold text-sky-400 flex items-center gap-1.5">
                                                    <span className="w-4 h-4 rounded-full bg-sky-500/20 text-sky-300 flex items-center justify-center text-[11px] tabular-nums">1</span>
                                                    {t('crossChatConfig.pluginStep1', 'Create MySQL DB')}
                                                </div>
                                                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                                    <Trans i18nKey="crossChatConfig.pluginStep1Desc" defaults="Create a MySQL / MariaDB database using <c>utf8mb4_unicode_ci</c> encoding to support all languages and emojis natively." components={{ c: <code /> }} />
                                                </p>
                                            </div>

                                            <div className="p-3 bg-[var(--surface)] border border-[var(--border)] rounded-xl space-y-1">
                                                <div className="font-semibold text-sky-400 flex items-center gap-1.5">
                                                    <span className="w-4 h-4 rounded-full bg-sky-500/20 text-sky-300 flex items-center justify-center text-[11px] tabular-nums">2</span>
                                                    {t('crossChatConfig.pluginStep2', 'Auto-Install Plugin')}
                                                </div>
                                                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                                    <Trans i18nKey="crossChatConfig.pluginStep2Desc" defaults="Click <b>Auto-Install Plugin Files</b> below. Manager provisions files directly to <c>ArkApi/Plugins/AsaCrossChat/</c>." components={{ b: <strong />, c: <code /> }} />
                                                </p>
                                            </div>

                                            <div className="p-3 bg-[var(--surface)] border border-[var(--border)] rounded-xl space-y-1">
                                                <div className="font-semibold text-sky-400 flex items-center gap-1.5">
                                                    <span className="w-4 h-4 rounded-full bg-sky-500/20 text-sky-300 flex items-center justify-center text-[11px] tabular-nums">3</span>
                                                    {t('crossChatConfig.pluginStep3', 'Verify & Enable')}
                                                </div>
                                                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                                    <Trans i18nKey="crossChatConfig.pluginStep3Desc" defaults="Click <b>Test Database Reachability</b> to confirm connection, then hit <b>Save &amp; Enable</b> below!" components={{ b: <strong /> }} />
                                                </p>
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* MySQL Form */}
                            <div className="bg-[var(--bg-primary)] rounded-xl border border-[var(--border)] p-5 space-y-4">
                                <div className="flex items-center justify-between flex-wrap gap-2">
                                    <h4 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                        <Database className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                                        {t('crossChatConfig.mysqlCredentials', 'MySQL Database Credentials')}
                                    </h4>
                                    {isPluginInstalled && (
                                        <span className="px-2.5 py-0.5 bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 text-xs font-medium rounded-full flex items-center gap-1.5">
                                            <CheckCircle2 className="w-3.5 h-3.5" /> {t('crossChatConfig.installedConfigured', 'Installed & Configured')}
                                        </span>
                                    )}
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    <div>
                                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">{t('crossChatConfig.dbHost', 'Database Host')}</label>
                                        <input
                                            type="text"
                                            value={config.host}
                                            onChange={(e) => setConfig({ ...config, host: e.target.value })}
                                            placeholder="localhost"
                                            className="w-full px-3.5 py-2 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-sky-500"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">{t('crossChatConfig.dbPort', 'Database Port')}</label>
                                        <NumberInput
                                            integer
                                            min={1}
                                            max={65535}
                                            value={config.port}
                                            onValueChange={(n) => setConfig({ ...config, port: n })}
                                            placeholder="3306"
                                            className="w-full px-3.5 py-2 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-xs text-[var(--text-primary)] font-mono tabular-nums focus:outline-none focus:border-sky-500"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">{t('crossChatConfig.dbUser', 'Database User')}</label>
                                        <input
                                            type="text"
                                            value={config.user}
                                            onChange={(e) => setConfig({ ...config, user: e.target.value })}
                                            placeholder="root"
                                            className="w-full px-3.5 py-2 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-sky-500"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">{t('crossChatConfig.dbPassword', 'Database Password')}</label>
                                        <input
                                            type="password"
                                            value={config.pass}
                                            onChange={(e) => setConfig({ ...config, pass: e.target.value })}
                                            placeholder="••••••••"
                                            className="w-full px-3.5 py-2 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-sky-500"
                                        />
                                    </div>
                                    <div className="sm:col-span-2">
                                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">{t('crossChatConfig.dbName', 'Database Name')}</label>
                                        <input
                                            type="text"
                                            value={config.dbName}
                                            onChange={(e) => setConfig({ ...config, dbName: e.target.value })}
                                            placeholder="ark_crosschat"
                                            className="w-full px-3.5 py-2 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-sky-500"
                                        />
                                    </div>
                                </div>

                                <div className="pt-3 border-t border-[var(--border)] space-y-3">
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                        <button
                                            type="button"
                                            onClick={handleTestMysql}
                                            disabled={isTestingConn}
                                            className="flex items-center gap-2 px-3.5 py-2 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] rounded-lg text-xs font-medium border border-[var(--border)] transition-colors disabled:opacity-50 cursor-pointer"
                                        >
                                            {isTestingConn ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5 text-sky-400" />}
                                            <span>{t('crossChatConfig.testReachability', 'Test Database Reachability')}</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={handleCopySql}
                                            className="flex items-center gap-2 px-3.5 py-2 bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 border border-sky-500/25 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                                        >
                                            {sqlCopied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                                            <span>{t('crossChatConfig.copySql', 'Copy utf8mb4 SQL Schema')}</span>
                                        </button>
                                    </div>

                                    {/* 1-Click Plugin Setup Box */}
                                    <div className={cn(
                                        "p-3.5 border rounded-xl flex items-center justify-between gap-4 transition-colors",
                                        isPluginInstalled
                                            ? "bg-emerald-500/10 border-emerald-500/25"
                                            : "bg-sky-500/10 border-sky-500/25"
                                    )}>
                                        <div>
                                            <div className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                                                {isPluginInstalled ? (
                                                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                                                ) : (
                                                    <Wand2 className="w-4 h-4 text-sky-400" />
                                                )}
                                                {isPluginInstalled ? t('crossChatConfig.pluginConfigured', 'Plugin Configured & Installed') : t('crossChatConfig.oneClickSetup', '1-Click Plugin Setup')}
                                            </div>
                                            <div className="text-xs text-[var(--text-secondary)] mt-0.5">
                                                {isPluginInstalled
                                                    ? t('crossChatConfig.pluginFilesExist', 'Plugin files exist in ArkApi/Plugins/AsaCrossChat/ across all cluster servers.')
                                                    : t('crossChatConfig.pluginAutoCreates', 'Automatically creates AsaCrossChat/PluginInfo.json & config.json in ArkApi/Plugins/ for all servers.')}
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={handleInstallCrosschatPlugin}
                                            disabled={isInstallingPlugin}
                                            className={cn(
                                                "flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 shrink-0 cursor-pointer",
                                                isPluginInstalled
                                                    ? "bg-emerald-600 hover:bg-emerald-500 text-white"
                                                    : "bg-sky-500 hover:bg-sky-400 text-slate-950"
                                            )}
                                        >
                                            {isInstallingPlugin ? (
                                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                            ) : isPluginInstalled ? (
                                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-200" />
                                            ) : (
                                                <Wand2 className="w-3.5 h-3.5" />
                                            )}
                                            <span>{isPluginInstalled ? t('crossChatConfig.reinstallPlugin', 'Re-Install Plugin Files') : t('crossChatConfig.autoInstallPlugin', 'Auto-Install Plugin Files')}</span>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Tab 3 Body: Native RCON Relay */}
                    {activeTab === 'native' && (
                        <div className="bg-[var(--bg-primary)] rounded-xl border border-amber-500/25 p-5 space-y-3">
                            <h4 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                <Terminal className="w-4 h-4 text-amber-400" strokeWidth={1.5} />
                                {t('crossChatConfig.nativeTitle', 'Built-in Manager RCON Relay')}
                            </h4>
                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                {t('crossChatConfig.nativeDesc', "Uses the application's background engine to read in-game chat logs and broadcast messages to all cluster servers via RCON. Requires zero mods, zero plugins, and zero external databases.")}
                            </p>
                            <div className="p-3 bg-amber-500/10 border border-amber-500/25 rounded-lg text-xs text-amber-300">
                                <Trans i18nKey="crossChatConfig.nativeAutoFlag" defaults="<b>Auto-Flag Injection</b>: ARK Server Manager will automatically include <c>-servergamelog</c> when launching your cluster servers so in-game chat entries are captured cleanly." components={{ b: <strong />, c: <code /> }} />
                            </div>
                        </div>
                    )}

                    {/* World Save Notifications Filter Toggle */}
                    <div className="bg-[var(--bg-primary)] rounded-xl border border-[var(--border)] p-5 flex items-center justify-between gap-4">
                        <div className="space-y-0.5">
                            <h4 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                <BellOff className="w-4 h-4 text-amber-400" strokeWidth={1.5} />
                                {t('crossChatConfig.hideWorldSave', 'Disable World Save Notifications in Cross-Chat')}
                            </h4>
                            <p className="text-xs text-[var(--text-secondary)]">
                                <Trans i18nKey="crossChatConfig.hideWorldSaveDesc" defaults="Automatically suppress <c>[MapName] World Save Complete</c> messages from being broadcast into in-game cross-chat during map saves." components={{ c: <code className="text-amber-300 font-mono" /> }} />
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => setConfig({ ...config, hideWorldSaveNotifs: !(config.hideWorldSaveNotifs ?? true) })}
                            className={cn(
                                "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none",
                                (config.hideWorldSaveNotifs ?? true) ? "bg-amber-500" : "bg-[var(--surface-active)]"
                            )}
                        >
                            <span
                                className={cn(
                                    "pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white transition-transform",
                                    (config.hideWorldSaveNotifs ?? true) ? "translate-x-5" : "translate-x-0"
                                )}
                            />
                        </button>
                    </div>

                    {/* Map & Server Cross-Chat Display Names */}
                    <div className="bg-[var(--bg-primary)] rounded-xl border border-[var(--border)] p-5 space-y-4">
                        <div>
                            <h4 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                <Tag className="w-4 h-4 text-emerald-400" strokeWidth={1.5} />
                                {t('crossChatConfig.displayNames', 'Map & Server Cross-Chat Display Names')}
                            </h4>
                            <p className="text-xs text-[var(--text-secondary)] mt-1">
                                <Trans i18nKey="crossChatConfig.displayNamesDesc" defaults="Customize the map prefix displayed in in-game chat when messages are relayed across cluster servers (e.g. <c>[Island]</c> or <c>[Ragnarok]</c> instead of full server names)." components={{ c: <code className="text-emerald-400" /> }} />
                            </p>
                        </div>

                        {clusterServers.length === 0 ? (
                            <p className="text-xs text-[var(--text-muted)]">{t('crossChatConfig.noServers', 'No servers linked to this cluster yet.')}</p>
                        ) : (
                            <div className="space-y-2.5">
                                {clusterServers.map((srv) => {
                                    const mapName = srv.config?.mapName;
                                    const gamePort = srv.ports?.gamePort;
                                    const currentAlias = serverAliases[srv.id] ?? '';
                                    const suggested = getSuggestedMapAlias(mapName, srv.name);
                                    return (
                                        <div key={srv.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-[var(--surface)] border border-[var(--border)] rounded-xl">
                                            <div className="min-w-0 flex-1">
                                                <div className="text-xs font-semibold text-[var(--text-primary)] truncate">{srv.name}</div>
                                                <div className="text-xs font-mono tabular-nums text-[var(--text-secondary)] flex items-center gap-2 mt-0.5">
                                                    <span>{t('crossChatConfig.mapLabel', 'Map:')} <span className="text-sky-400">{mapName || t('crossChatConfig.unknown', 'Unknown')}</span></span>
                                                    <span>•</span>
                                                    <span>{t('crossChatConfig.portLabel', 'Port:')} <span className="text-[var(--text-primary)]">{gamePort || t('crossChatConfig.auto', 'Auto')}</span></span>
                                                </div>
                                            </div>

                                            <div className="flex items-center gap-2 shrink-0">
                                                <span className="text-xs text-[var(--text-muted)] font-mono hidden sm:inline">[</span>
                                                <input
                                                    type="text"
                                                    value={currentAlias}
                                                    onChange={(e) => setServerAliases({ ...serverAliases, [srv.id]: e.target.value })}
                                                    placeholder={suggested}
                                                    className="w-36 px-3 py-1.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-xs font-semibold text-emerald-400 placeholder-[var(--text-muted)] focus:outline-none focus:border-emerald-500"
                                                />
                                                <span className="text-xs text-[var(--text-muted)] font-mono hidden sm:inline">]</span>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>

                {/* Modal Footer */}
                <div className="flex items-center justify-end gap-2.5 p-5 border-t border-[var(--border)] bg-[var(--bg-deep)]">
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-4 py-2 bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors cursor-pointer"
                    >
                        {t('common.cancel', 'Cancel')}
                    </button>
                    <button
                        type="button"
                        onClick={handleSave}
                        disabled={isSaving}
                        className="flex items-center gap-2 px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                    >
                        {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" strokeWidth={1.5} />}
                        <span>{t('crossChatConfig.saveEnable', 'Save & Enable')}</span>
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
}
