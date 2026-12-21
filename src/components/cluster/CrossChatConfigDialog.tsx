import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
    X,
    Database,
    Loader2,
    Check,
    Copy,
    Wifi,
    Layers,
    MessageSquare,
    Terminal,
    Plus,
    Download,
    ChevronDown,
    ChevronUp,
    BookOpen,
    BellOff,
    ExternalLink,
} from 'lucide-react';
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
    ClusterCrossChatConfig,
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
    const allServers = useServerStore((state) => state.servers);
    const clusterServers = allServers.filter((s) => cluster.serverIds.includes(s.id));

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
        if (!isOpen || !cluster) return;
        let cancelled = false;
        const loadConfig = async () => {
            try {
                const status = await getClusterCrossChatStatus(cluster.id);
                const data = await getClusterCrossChatConfig(cluster.id);
                if (cancelled) return;
                setIsEnabled(status);
                setConfig(data);
                if (data.mode) setActiveTab(data.mode);
                if (data.serverAliases) setServerAliases(data.serverAliases);
                setIsPluginInstalled(Boolean(data.isPluginInstalled));
                setIsLaccInstalled(Boolean(data.isLaccInstalled));
            } catch (error) {
                console.error('Failed to load cross-chat configuration:', error);
                toast.error(
                    t('clusterManager.loadConfigFailed', 'Failed to load configuration'),
                );
            }
        };
        loadConfig();
        return () => {
            cancelled = true;
        };
    }, [isOpen, cluster, t]);

    if (!isOpen) return null;

    const handleApplyLaccMod = async () => {
        setIsApplyingMod(true);
        try {
            const updatedCount = await applyLaccModToCluster(cluster.id);
            await useServerStore.getState().refreshServers();
            setIsLaccInstalled(true);
            toast.success(
                t('crossChatConfig.laccApplied', {
                    defaultValue: 'LACC Mod ID 928795 applied to {{count}} server(s)',
                    count: updatedCount,
                }),
            );
        } catch (error) {
            console.error('Failed to apply LACC mod:', error);
            toast.error(
                t('crossChatConfig.applyModFailed', {
                    defaultValue: 'Failed to apply mod: {{error}}',
                    error: String(error),
                }),
            );
        } finally {
            setIsApplyingMod(false);
        }
    };

    const handleInstallCrosschatPlugin = async () => {
        setIsInstallingPlugin(true);
        try {
            const count = await installCrosschatAscendedPlugin(cluster.id, config);
            setIsPluginInstalled(true);
            toast.success(
                t('crossChatConfig.pluginInstalled', {
                    defaultValue: 'CrosschatAscended installed and configured on {{count}} server(s)',
                    count,
                }),
            );
        } catch (error) {
            console.error('Failed to install AsaCrossChat plugin:', error);
            toast.error(
                t('crossChatConfig.pluginSetupFailed', {
                    defaultValue: 'Plugin setup failed: {{error}}',
                    error: String(error),
                }),
            );
        } finally {
            setIsInstallingPlugin(false);
        }
    };

    const handleTestMysql = async () => {
        if (!config.host.trim() || !config.port) {
            toast.error(
                t('crossChatConfig.enterHostPort', 'Enter a valid host and port first'),
            );
            return;
        }
        setIsTestingConn(true);
        try {
            await testMysqlConnection(config.host, config.port);
            toast.success(
                t('crossChatConfig.mysqlReached', {
                    defaultValue: 'Reached MySQL service at {{address}}',
                    address: `${config.host}:${config.port}`,
                }),
            );
        } catch (error) {
            toast.error(
                t('crossChatConfig.reachabilityFailed', {
                    defaultValue: 'Database reachability check failed: {{error}}',
                    error: String(error),
                }),
            );
        } finally {
            setIsTestingConn(false);
        }
    };

    const handleCopySql = () => {
        const sql = `CREATE DATABASE IF NOT EXISTS \`${config.dbName || 'test'}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;\nUSE \`${config.dbName || 'test'}\`;\nCREATE TABLE IF NOT EXISTS \`chat_logs\` (\n  \`id\` INT AUTO_INCREMENT PRIMARY KEY,\n  \`server_key\` VARCHAR(64) NOT NULL,\n  \`player_name\` VARCHAR(128) NOT NULL,\n  \`message\` TEXT NOT NULL,\n  \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`;
        navigator.clipboard.writeText(sql);
        setSqlCopied(true);
        toast.success(
            t('crossChatConfig.sqlCopied', 'MySQL utf8mb4 schema copied to clipboard'),
        );
        setTimeout(() => setSqlCopied(false), 3000);
    };

    const handleSave = async () => {
        if (activeTab === 'asa_api') {
            if (!config.host.trim()) {
                toast.error(t('clusterManager.hostRequired', 'Database host is required'));
                return;
            }
            if (!config.user.trim()) {
                toast.error(t('clusterManager.userRequired', 'Database user is required'));
                return;
            }
            if (!config.dbName.trim()) {
                toast.error(t('clusterManager.dbNameRequired', 'Database name is required'));
                return;
            }
            if (config.port <= 0) {
                toast.error(t('clusterManager.portRequired', 'Valid database port is required'));
                return;
            }
        }

        setIsSaving(true);
        try {
            const updatedConfig = { ...config, mode: activeTab, serverAliases };
            await saveClusterCrossChatConfig(cluster.id, updatedConfig);
            await toggleClusterCrossChat(cluster.id, isEnabled);

            toast.success(
                isEnabled
                    ? t('crossChatConfig.saved', 'Cross-chat settings saved and enabled')
                    : t('crossChatConfig.savedDisabled', 'Cross-chat settings saved'),
            );
            onSaved(isEnabled);
            onClose();
        } catch (error) {
            console.error('Failed to save cross-chat configuration:', error);
            const reason = typeof error === 'string' ? error : (error as Error)?.message || String(error);
            toast.error(
                t('clusterManager.saveConfigFailedWithReason', {
                    defaultValue: 'Failed to save configuration: {{error}}',
                    error: reason,
                }),
            );
        } finally {
            setIsSaving(false);
        }
    };

    const methodCards = [
        {
            id: 'lacc' as const,
            icon: Layers,
            title: t('crossChatConfig.curseforgeMod', 'CurseForge mod'),
            tag: isLaccInstalled
                ? t('crossChatConfig.modActive', 'Active')
                : t('crossChatConfig.recommended', 'Recommended'),
            installed: isLaccInstalled,
            desc: t(
                'crossChatConfig.laccShortDesc',
                'LACC mod 928795 for PC, Xbox, and PS5 crossplay',
            ),
        },
        {
            id: 'asa_api' as const,
            icon: Database,
            title: t('crossChatConfig.asaApiPlugin', 'AsaApi plugin'),
            tag: isPluginInstalled
                ? t('crossChatConfig.installed', 'Installed')
                : t('crossChatConfig.advanced', 'Advanced'),
            installed: isPluginInstalled,
            desc: t(
                'crossChatConfig.asaApiShortDesc',
                'CrosschatAscended via MySQL database sync',
            ),
        },
        {
            id: 'native' as const,
            icon: Terminal,
            title: t('crossChatConfig.nativeRcon', 'Native RCON'),
            tag: t('crossChatConfig.vanilla', 'Vanilla'),
            installed: false,
            desc: t(
                'crossChatConfig.nativeShortDesc',
                'Built-in manager relay without mods or plugins',
            ),
        },
    ];

    const saveLabel = isEnabled
        ? t('crossChatConfig.saveEnable', 'Save & enable')
        : t('crossChatConfig.saveChanges', 'Save changes');

    return createPortal(
        <div
            className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/75"
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <div className="relative w-full max-w-2xl bg-[var(--surface)] border border-[var(--border)] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
                {/* Header */}
                <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-[var(--border)] bg-[var(--bg-deep)] shrink-0">
                    <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center shrink-0">
                            <MessageSquare className="w-4 h-4 text-[var(--text-secondary)]" strokeWidth={1.5} />
                        </div>
                        <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                                <h3 className="text-base font-medium text-[var(--text-primary)] leading-tight">
                                    {t('crossChatConfig.title', 'Cross-server chat')}
                                </h3>
                                <span className="px-2 py-0.5 rounded-[4px] bg-[var(--surface)] border border-[var(--border)] font-mono text-xs text-[var(--text-secondary)] truncate max-w-[200px]">
                                    {cluster.name}
                                </span>
                            </div>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                {t(
                                    'crossChatConfig.subtitle',
                                    'Select and configure message relay across linked cluster servers',
                                )}
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        title={t('crossChatConfig.closeDialogEsc', 'Close dialog (Esc)')}
                        aria-label={t('crossChatConfig.closeDialog', 'Close dialog')}
                        className="w-8 h-8 flex items-center justify-center rounded-[8px] bg-transparent hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-[var(--border)] transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60"
                    >
                        <X className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                </div>

                {/* Body */}
                <div className="p-6 overflow-y-auto space-y-5 flex-1">
                    {/* Master Enable Switch */}
                    <div className="flex items-center justify-between gap-4 p-4 bg-[var(--bg-primary)] rounded-xl border border-[var(--border)]">
                        <div className="min-w-0">
                            <h4 className="text-sm font-medium text-[var(--text-primary)]">
                                {t('crossChatConfig.enable', 'Enable cross-server chat')}
                            </h4>
                            <p className="text-xs text-[var(--text-secondary)] mt-1">
                                {t(
                                    'crossChatConfig.enableDesc',
                                    'Relay global chat messages across all maps in this cluster',
                                )}
                            </p>
                        </div>
                        <button
                            type="button"
                            role="switch"
                            aria-checked={isEnabled}
                            aria-label={t('crossChatConfig.enable', 'Enable cross-server chat')}
                            onClick={() => setIsEnabled((prev) => !prev)}
                            className={cn(
                                'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60',
                                isEnabled ? 'bg-sky-500' : 'bg-[var(--surface-active)]',
                            )}
                        >
                            <span
                                className={cn(
                                    'pointer-events-none inline-block h-5 w-5 rounded-full bg-white transition-transform duration-150',
                                    isEnabled ? 'translate-x-5' : 'translate-x-0',
                                )}
                            />
                        </button>
                    </div>

                    {/* Method Selection */}
                    <div className="space-y-3">
                        <div className="text-xs font-medium text-[var(--text-secondary)]">
                            {t('crossChatConfig.selectMethod', 'Relay method')}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            {methodCards.map((card) => {
                                const Icon = card.icon;
                                const selected = activeTab === card.id;
                                return (
                                    <button
                                        key={card.id}
                                        type="button"
                                        onClick={() => setActiveTab(card.id)}
                                        className={cn(
                                            'p-4 rounded-xl border text-left transition-colors duration-150 flex flex-col justify-between gap-3 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60',
                                            selected
                                                ? 'bg-[var(--surface-hover)] border-sky-500/50 text-[var(--text-primary)]'
                                                : 'bg-[var(--bg-primary)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]',
                                        )}
                                    >
                                        <div className="flex items-center justify-between gap-2 w-full">
                                            <Icon
                                                className={cn(
                                                    'w-4 h-4 shrink-0',
                                                    selected ? 'text-sky-400' : 'text-[var(--text-muted)]',
                                                )}
                                                strokeWidth={1.5}
                                            />
                                            <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[var(--text-muted)]">
                                                {card.installed && (
                                                    <span className="w-1.5 h-1.5 rounded-full bg-[#4cc38a]" />
                                                )}
                                                <span className={card.installed ? 'text-[#4cc38a]' : undefined}>
                                                    {card.tag}
                                                </span>
                                            </span>
                                        </div>
                                        <div>
                                            <div className="text-sm font-medium text-[var(--text-primary)]">
                                                {card.title}
                                            </div>
                                            <div className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                                                {card.desc}
                                            </div>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Tab 1: CurseForge Mod (LACC) */}
                    {activeTab === 'lacc' && (
                        <div className="space-y-3">
                            <div className="bg-[var(--bg-primary)] rounded-xl border border-[var(--border)] p-5 space-y-4">
                                <div className="flex items-start gap-3">
                                    <Layers className="w-4 h-4 text-[var(--text-muted)] shrink-0 mt-1" strokeWidth={1.5} />
                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center justify-between flex-wrap gap-2">
                                            <h4 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                                                <span>{t('crossChatConfig.laccTitle', 'LACC mod (in-game chat and Discord)')}</span>
                                                {isLaccInstalled && (
                                                    <span className="inline-flex items-center gap-1.5 text-xs text-[#4cc38a]">
                                                        <span className="w-1.5 h-1.5 rounded-full bg-[#4cc38a]" />
                                                        {t('crossChatConfig.modActive', 'Active')}
                                                    </span>
                                                )}
                                            </h4>
                                            <button
                                                type="button"
                                                onClick={() => openUrl('https://docudex.am-s.app/LACC/servers/config/')}
                                                className="text-xs text-sky-400 hover:text-sky-300 flex items-center gap-1 transition-colors cursor-pointer"
                                            >
                                                <span>{t('crossChatConfig.officialDocs', 'Documentation')}</span>
                                                <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
                                            </button>
                                        </div>
                                        <p className="text-xs text-[var(--text-secondary)] mt-2 leading-relaxed">
                                            <Trans
                                                i18nKey="crossChatConfig.laccDesc"
                                                defaults="LACC (Lily &amp; Azure's Cluster Chat, Mod ID <b>928795</b>) runs directly inside the Unreal Engine server process. It relays chat across PC, PlayStation 5, and Xbox through a shared Discord channel webhook or LACC bot without requiring database setup."
                                                components={{ b: <strong className="font-mono font-medium tabular-nums text-[var(--text-primary)]" /> }}
                                            />
                                        </p>
                                    </div>
                                </div>

                                {isLaccInstalled && (
                                    <div className="px-3 py-2 bg-[var(--surface)] border border-[var(--border)] rounded-[8px] flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                                        <span className="w-1.5 h-1.5 rounded-full bg-[#4cc38a] shrink-0" />
                                        <span>
                                            <Trans
                                                i18nKey="crossChatConfig.laccIncluded"
                                                defaults="Mod ID <b>928795</b> is included in your cluster server launch parameters."
                                                components={{ b: <strong className="font-mono font-medium tabular-nums text-[var(--text-primary)]" /> }}
                                            />
                                        </span>
                                    </div>
                                )}

                                <div className="pt-4 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-3">
                                    <div>
                                        <div className="text-xs font-mono tabular-nums text-[var(--text-primary)]">
                                            {t('crossChatConfig.curseforgeModId', 'CurseForge mod ID: 928795')}
                                        </div>
                                        <div className="text-xs text-[var(--text-muted)] mt-1">
                                            {t('crossChatConfig.autoAppends', 'Appends to active mods list for all cluster servers')}
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={handleApplyLaccMod}
                                        disabled={isApplyingMod}
                                        className="h-9 px-4 rounded-[8px] text-xs font-medium inline-flex items-center gap-2 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border-hover)] transition-colors disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60"
                                    >
                                        {isApplyingMod ? (
                                            <Loader2 className="w-4 h-4 animate-spin text-[var(--text-muted)]" strokeWidth={1.5} />
                                        ) : isLaccInstalled ? (
                                            <Check className="w-4 h-4 text-[#4cc38a]" strokeWidth={1.5} />
                                        ) : (
                                            <Plus className="w-4 h-4 text-[var(--text-secondary)]" strokeWidth={1.5} />
                                        )}
                                        <span>
                                            {isLaccInstalled
                                                ? t('crossChatConfig.reapplyLacc', 'Re-apply LACC mod ID')
                                                : t('crossChatConfig.autoAddLacc', 'Add LACC mod ID')}
                                        </span>
                                    </button>
                                </div>
                            </div>

                            {/* LACC Guide Accordion */}
                            <div className="bg-[var(--bg-primary)] rounded-xl border border-[var(--border)] overflow-hidden">
                                <button
                                    type="button"
                                    onClick={() => setShowLaccGuide((prev) => !prev)}
                                    className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                                >
                                    <div className="flex items-center gap-2 min-w-0">
                                        <BookOpen className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                        <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                                            {t('crossChatConfig.laccGuide', 'LACC configuration and Discord setup guide')}
                                        </span>
                                    </div>
                                    {showLaccGuide ? (
                                        <ChevronUp className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                    ) : (
                                        <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                    )}
                                </button>

                                {showLaccGuide && (
                                    <div className="px-5 pb-5 border-t border-[var(--border)] space-y-3 text-xs text-[var(--text-secondary)]">
                                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-4">
                                            <div className="p-3 bg-[var(--surface)] border border-[var(--border)] rounded-[8px] space-y-1">
                                                <div className="font-medium text-[var(--text-primary)] flex items-center gap-2">
                                                    <span className="font-mono tabular-nums text-[var(--text-muted)]">1</span>
                                                    <span>{t('crossChatConfig.laccStep1', 'Install mod ID')}</span>
                                                </div>
                                                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                                    <Trans
                                                        i18nKey="crossChatConfig.laccStep1Desc"
                                                        defaults="Select <b>Add LACC mod ID</b> above to append <c>928795</c> to your servers' launch arguments."
                                                        components={{ b: <strong className="font-medium text-[var(--text-primary)]" />, c: <code className="font-mono text-[var(--text-primary)]" /> }}
                                                    />
                                                </p>
                                            </div>
                                            <div className="p-3 bg-[var(--surface)] border border-[var(--border)] rounded-[8px] space-y-1">
                                                <div className="font-medium text-[var(--text-primary)] flex items-center gap-2">
                                                    <span className="font-mono tabular-nums text-[var(--text-muted)]">2</span>
                                                    <span>{t('crossChatConfig.laccStep2', 'Create webhook')}</span>
                                                </div>
                                                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                                    <Trans
                                                        i18nKey="crossChatConfig.laccStep2Desc"
                                                        defaults="Create a cross-chat channel in Discord, open <b>Channel Settings → Integrations → Webhooks</b>, and copy the URL."
                                                        components={{ b: <strong className="font-medium text-[var(--text-primary)]" /> }}
                                                    />
                                                </p>
                                            </div>
                                            <div className="p-3 bg-[var(--surface)] border border-[var(--border)] rounded-[8px] space-y-1">
                                                <div className="font-medium text-[var(--text-primary)] flex items-center gap-2">
                                                    <span className="font-mono tabular-nums text-[var(--text-muted)]">3</span>
                                                    <span>{t('crossChatConfig.laccStep3', 'Configure INI')}</span>
                                                </div>
                                                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                                    <Trans
                                                        i18nKey="crossChatConfig.laccStep3Desc"
                                                        defaults="Add the <c>[LACC]</c> section to each server's <c>GameUserSettings.ini</c> with your webhook URL and map name."
                                                        components={{ c: <code className="font-mono text-[var(--text-primary)]" /> }}
                                                    />
                                                </p>
                                            </div>
                                        </div>

                                        <div className="p-3 bg-[var(--surface)] border border-[var(--border)] rounded-[8px] space-y-2">
                                            <div className="text-xs font-medium text-[var(--text-primary)]">
                                                {t('crossChatConfig.laccExample', 'Example GameUserSettings.ini [LACC] section')}
                                            </div>
                                            <pre className="p-3 bg-[var(--bg-deep)] rounded-[6px] text-xs font-mono text-[var(--text-secondary)] overflow-x-auto border border-[var(--border)]">
{`[LACC]
ServerWebhookURL=https://discord.com/api/webhooks/your_webhook_id/your_token
ServerName=TheIsland
ShowServerName=True
EnableDiscordRelay=True`}
                                            </pre>
                                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                                <Trans
                                                    i18nKey="crossChatConfig.laccFullOptions"
                                                    defaults="For full options (Discord bot token, role mentions, and cluster keys), see the <a>LACC server config guide</a>."
                                                    components={{
                                                        a: (
                                                            <a
                                                                href="https://docudex.am-s.app/LACC/servers/config/"
                                                                target="_blank"
                                                                rel="noreferrer"
                                                                onClick={(e) => {
                                                                    e.preventDefault();
                                                                    openUrl('https://docudex.am-s.app/LACC/servers/config/');
                                                                }}
                                                                className="text-sky-400 underline hover:text-sky-300"
                                                            />
                                                        ),
                                                    }}
                                                />
                                            </p>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Tab 2: AsaApi Plugin (MySQL) */}
                    {activeTab === 'asa_api' && (
                        <div className="space-y-3">
                            <div className="bg-[var(--bg-primary)] rounded-xl border border-[var(--border)] overflow-hidden">
                                <button
                                    type="button"
                                    onClick={() => setShowGuide((prev) => !prev)}
                                    className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                                >
                                    <div className="flex items-center gap-2 min-w-0">
                                        <BookOpen className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                        <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                                            {t('crossChatConfig.pluginGuide', 'CrosschatAscended (by Pelayori) setup guide')}
                                        </span>
                                    </div>
                                    {showGuide ? (
                                        <ChevronUp className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                    ) : (
                                        <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                    )}
                                </button>

                                {showGuide && (
                                    <div className="px-5 pb-5 border-t border-[var(--border)]">
                                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-4">
                                            <div className="p-3 bg-[var(--surface)] border border-[var(--border)] rounded-[8px] space-y-1">
                                                <div className="font-medium text-xs text-[var(--text-primary)] flex items-center gap-2">
                                                    <span className="font-mono tabular-nums text-[var(--text-muted)]">1</span>
                                                    <span>{t('crossChatConfig.pluginStep1', 'Create MySQL DB')}</span>
                                                </div>
                                                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                                    <Trans
                                                        i18nKey="crossChatConfig.pluginStep1Desc"
                                                        defaults="Create a MySQL or MariaDB database using <c>utf8mb4_unicode_ci</c> encoding."
                                                        components={{ c: <code className="font-mono text-[var(--text-primary)]" /> }}
                                                    />
                                                </p>
                                            </div>
                                            <div className="p-3 bg-[var(--surface)] border border-[var(--border)] rounded-[8px] space-y-1">
                                                <div className="font-medium text-xs text-[var(--text-primary)] flex items-center gap-2">
                                                    <span className="font-mono tabular-nums text-[var(--text-muted)]">2</span>
                                                    <span>{t('crossChatConfig.pluginStep2', 'Install plugin')}</span>
                                                </div>
                                                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                                    <Trans
                                                        i18nKey="crossChatConfig.pluginStep2Desc"
                                                        defaults="Provision plugin files directly into <c>ArkApi/Plugins/AsaCrossChat/</c>."
                                                        components={{ c: <code className="font-mono text-[var(--text-primary)]" /> }}
                                                    />
                                                </p>
                                            </div>
                                            <div className="p-3 bg-[var(--surface)] border border-[var(--border)] rounded-[8px] space-y-1">
                                                <div className="font-medium text-xs text-[var(--text-primary)] flex items-center gap-2">
                                                    <span className="font-mono tabular-nums text-[var(--text-muted)]">3</span>
                                                    <span>{t('crossChatConfig.pluginStep3', 'Verify and save')}</span>
                                                </div>
                                                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                                    <Trans
                                                        i18nKey="crossChatConfig.pluginStep3Desc"
                                                        defaults="Test database reachability, then save your configuration below."
                                                    />
                                                </p>
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* MySQL Credentials */}
                            <div className="bg-[var(--bg-primary)] rounded-xl border border-[var(--border)] p-5 space-y-4">
                                <div className="flex items-center justify-between flex-wrap gap-2">
                                    <h4 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                                        <Database className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                        <span>{t('crossChatConfig.mysqlCredentials', 'MySQL database credentials')}</span>
                                    </h4>
                                    {isPluginInstalled && (
                                        <span className="inline-flex items-center gap-1.5 text-xs text-[#4cc38a]">
                                            <span className="w-1.5 h-1.5 rounded-full bg-[#4cc38a]" />
                                            {t('crossChatConfig.installedConfigured', 'Installed and configured')}
                                        </span>
                                    )}
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    <div>
                                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                                            {t('crossChatConfig.dbHost', 'Database host')}
                                        </label>
                                        <input
                                            type="text"
                                            value={config.host}
                                            onChange={(e) => setConfig({ ...config, host: e.target.value })}
                                            placeholder="localhost"
                                            className="w-full h-9 px-3 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-sky-500/60"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                                            {t('crossChatConfig.dbPort', 'Database port')}
                                        </label>
                                        <NumberInput
                                            integer
                                            min={1}
                                            max={65535}
                                            value={config.port}
                                            onValueChange={(n) => setConfig({ ...config, port: n })}
                                            placeholder="3306"
                                            className="w-full h-9 px-3 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] text-xs text-[var(--text-primary)] font-mono tabular-nums focus:outline-none focus:border-sky-500/60"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                                            {t('crossChatConfig.dbUser', 'Database user')}
                                        </label>
                                        <input
                                            type="text"
                                            value={config.user}
                                            onChange={(e) => setConfig({ ...config, user: e.target.value })}
                                            placeholder="root"
                                            className="w-full h-9 px-3 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-sky-500/60"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                                            {t('crossChatConfig.dbPassword', 'Database password')}
                                        </label>
                                        <input
                                            type="password"
                                            value={config.pass}
                                            onChange={(e) => setConfig({ ...config, pass: e.target.value })}
                                            placeholder="Enter password"
                                            className="w-full h-9 px-3 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-sky-500/60"
                                        />
                                    </div>
                                    <div className="sm:col-span-2">
                                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                                            {t('crossChatConfig.dbName', 'Database name')}
                                        </label>
                                        <input
                                            type="text"
                                            value={config.dbName}
                                            onChange={(e) => setConfig({ ...config, dbName: e.target.value })}
                                            placeholder="ark_crosschat"
                                            className="w-full h-9 px-3 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-sky-500/60"
                                        />
                                    </div>
                                </div>

                                <div className="pt-4 border-t border-[var(--border)] space-y-3">
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                        <button
                                            type="button"
                                            onClick={handleTestMysql}
                                            disabled={isTestingConn}
                                            className="h-9 px-3 inline-flex items-center gap-2 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] rounded-[8px] text-xs font-medium border border-[var(--border)] transition-colors disabled:opacity-50 cursor-pointer"
                                        >
                                            {isTestingConn ? (
                                                <Loader2 className="w-4 h-4 animate-spin text-[var(--text-muted)]" strokeWidth={1.5} />
                                            ) : (
                                                <Wifi className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                            )}
                                            <span>{t('crossChatConfig.testReachability', 'Test reachability')}</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={handleCopySql}
                                            className="h-9 px-3 inline-flex items-center gap-2 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] text-xs font-medium transition-colors cursor-pointer"
                                        >
                                            {sqlCopied ? (
                                                <Check className="w-4 h-4 text-[#4cc38a]" strokeWidth={1.5} />
                                            ) : (
                                                <Copy className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                            )}
                                            <span>{t('crossChatConfig.copySql', 'Copy utf8mb4 SQL schema')}</span>
                                        </button>
                                    </div>

                                    <div className="p-4 bg-[var(--surface)] border border-[var(--border)] rounded-xl flex flex-wrap items-center justify-between gap-4">
                                        <div className="min-w-0 flex-1">
                                            <div className="text-xs font-medium text-[var(--text-primary)] flex items-center gap-2">
                                                {isPluginInstalled && (
                                                    <span className="w-1.5 h-1.5 rounded-full bg-[#4cc38a]" />
                                                )}
                                                <span>
                                                    {isPluginInstalled
                                                        ? t('crossChatConfig.pluginConfigured', 'Plugin files installed')
                                                        : t('crossChatConfig.oneClickSetup', 'Plugin file provisioning')}
                                                </span>
                                            </div>
                                            <div className="text-xs text-[var(--text-secondary)] mt-1">
                                                {isPluginInstalled
                                                    ? t('crossChatConfig.pluginFilesExist', 'AsaCrossChat files exist under ArkApi/Plugins/ across cluster servers')
                                                    : t('crossChatConfig.pluginAutoCreates', 'Creates PluginInfo.json and config.json under ArkApi/Plugins/AsaCrossChat/')}
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={handleInstallCrosschatPlugin}
                                            disabled={isInstallingPlugin}
                                            className="h-9 px-4 rounded-[8px] text-xs font-medium inline-flex items-center gap-2 bg-[var(--bg-primary)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border-hover)] transition-colors disabled:opacity-50 shrink-0 cursor-pointer"
                                        >
                                            {isInstallingPlugin ? (
                                                <Loader2 className="w-4 h-4 animate-spin text-[var(--text-muted)]" strokeWidth={1.5} />
                                            ) : isPluginInstalled ? (
                                                <Check className="w-4 h-4 text-[#4cc38a]" strokeWidth={1.5} />
                                            ) : (
                                                <Download className="w-4 h-4 text-[var(--text-secondary)]" strokeWidth={1.5} />
                                            )}
                                            <span>
                                                {isPluginInstalled
                                                    ? t('crossChatConfig.reinstallPlugin', 'Re-install plugin files')
                                                    : t('crossChatConfig.autoInstallPlugin', 'Install plugin files')}
                                            </span>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Tab 3: Native RCON Relay */}
                    {activeTab === 'native' && (
                        <div className="bg-[var(--bg-primary)] rounded-xl border border-[var(--border)] p-5 space-y-3">
                            <h4 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                                <Terminal className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                <span>{t('crossChatConfig.nativeTitle', 'Built-in RCON relay')}</span>
                            </h4>
                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                {t(
                                    'crossChatConfig.nativeDesc',
                                    'Reads in-game chat logs and broadcasts messages to cluster servers via RCON without mods, plugins, or external databases.',
                                )}
                            </p>
                            <div className="p-3 bg-[var(--surface)] border border-[var(--border)] rounded-[8px] text-xs text-[var(--text-secondary)]">
                                <Trans
                                    i18nKey="crossChatConfig.nativeAutoFlag"
                                    defaults="<b>Launch flag</b>: adds <c>-servergamelog</c> automatically so chat entries are captured cleanly."
                                    components={{ b: <strong className="font-medium text-[var(--text-primary)]" />, c: <code className="font-mono text-[var(--text-primary)]" /> }}
                                />
                            </div>
                        </div>
                    )}

                    {/* World Save Notifications Filter Toggle */}
                    <div className="bg-[var(--bg-primary)] rounded-xl border border-[var(--border)] p-4 flex items-center justify-between gap-4">
                        <div className="flex items-start gap-3 min-w-0">
                            <BellOff className="w-4 h-4 text-[var(--text-muted)] shrink-0 mt-0.5" strokeWidth={1.5} />
                            <div className="min-w-0">
                                <h4 className="text-sm font-medium text-[var(--text-primary)]">
                                    {t('crossChatConfig.hideWorldSave', 'Suppress world save notices')}
                                </h4>
                                <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                                    <Trans
                                        i18nKey="crossChatConfig.hideWorldSaveDesc"
                                        defaults="Filters <c>[MapName] World Save Complete</c> messages out of in-game cross-chat."
                                        components={{ c: <code className="font-mono text-[var(--text-primary)]" /> }}
                                    />
                                </p>
                            </div>
                        </div>
                        <button
                            type="button"
                            role="switch"
                            aria-checked={config.hideWorldSaveNotifs ?? true}
                            aria-label={t('crossChatConfig.hideWorldSave', 'Suppress world save notices')}
                            onClick={() =>
                                setConfig({
                                    ...config,
                                    hideWorldSaveNotifs: !(config.hideWorldSaveNotifs ?? true),
                                })
                            }
                            className={cn(
                                'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60',
                                (config.hideWorldSaveNotifs ?? true)
                                    ? 'bg-sky-500'
                                    : 'bg-[var(--surface-active)]',
                            )}
                        >
                            <span
                                className={cn(
                                    'pointer-events-none inline-block h-5 w-5 rounded-full bg-white transition-transform duration-150',
                                    (config.hideWorldSaveNotifs ?? true) ? 'translate-x-5' : 'translate-x-0',
                                )}
                            />
                        </button>
                    </div>

                    {/* Map & Server Display Names */}
                    <div className="bg-[var(--bg-primary)] rounded-xl border border-[var(--border)] p-5 space-y-4">
                        <div>
                            <h4 className="text-sm font-medium text-[var(--text-primary)]">
                                {t('crossChatConfig.displayNames', 'Server chat prefixes')}
                            </h4>
                            <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                                <Trans
                                    i18nKey="crossChatConfig.displayNamesDesc"
                                    defaults="Short prefix shown in relayed messages, such as <c>[Island]</c> or <c>[Ragnarok]</c>."
                                    components={{ c: <code className="font-mono text-[var(--text-primary)]" /> }}
                                />
                            </p>
                        </div>

                        {clusterServers.length === 0 ? (
                            <p className="text-xs text-[var(--text-muted)]">
                                {t('crossChatConfig.noServers', 'No servers linked to this cluster yet')}
                            </p>
                        ) : (
                            <div className="space-y-2">
                                {clusterServers.map((srv) => {
                                    const mapName = srv.config?.mapName;
                                    const gamePort = srv.ports?.gamePort;
                                    const currentAlias = serverAliases[srv.id] ?? '';
                                    const suggested = getSuggestedMapAlias(mapName, srv.name);
                                    return (
                                        <div
                                            key={srv.id}
                                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-[var(--surface)] border border-[var(--border)] rounded-[8px]"
                                        >
                                            <div className="min-w-0 flex-1">
                                                <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                                                    {srv.name}
                                                </div>
                                                <div className="text-xs font-mono tabular-nums text-[var(--text-muted)] flex items-center gap-2 mt-1">
                                                    <span>{mapName || t('crossChatConfig.unknown', 'Unknown')}</span>
                                                    <span>·</span>
                                                    <span>{gamePort || t('crossChatConfig.auto', 'Auto')}</span>
                                                </div>
                                            </div>

                                            <div className="flex items-center gap-2 shrink-0">
                                                <span className="text-xs text-[var(--text-muted)] font-mono hidden sm:inline">[</span>
                                                <input
                                                    type="text"
                                                    value={currentAlias}
                                                    onChange={(e) =>
                                                        setServerAliases({
                                                            ...serverAliases,
                                                            [srv.id]: e.target.value,
                                                        })
                                                    }
                                                    placeholder={suggested}
                                                    className="w-36 h-8 px-3 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[6px] text-xs font-mono text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-sky-500/60"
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

                {/* Footer */}
                <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-[var(--border)] bg-[var(--bg-deep)] shrink-0">
                    <button
                        type="button"
                        onClick={onClose}
                        className="h-9 px-4 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60"
                    >
                        {t('common.cancel', 'Cancel')}
                    </button>
                    <button
                        type="button"
                        onClick={handleSave}
                        disabled={isSaving}
                        className="h-9 px-4 inline-flex items-center gap-2 bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-[8px] text-xs font-medium transition-colors disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60"
                    >
                        {isSaving ? (
                            <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} />
                        ) : (
                            <Check className="w-4 h-4" strokeWidth={1.5} />
                        )}
                        <span>{saveLabel}</span>
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
}
