import { useState } from 'react';
import { createPortal } from 'react-dom';
import { 
    X, Server as ServerIcon, Globe, HardDrive, Shield, Wifi, 
    Copy, Eye, EyeOff, FolderOpen, Hash, GitBranch, Key
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../utils/helpers';
import { toast } from 'react-hot-toast';
import { openInExplorer } from '../../utils/tauri';
import { useServerStore } from '../../stores/serverStore';
import { useAseServerStore } from '../../ase/stores/aseServerStore';
import InGameAdminModal from './InGameAdminModal';

interface ServerOverviewModalProps {
    isOpen: boolean;
    onClose: () => void;
    server: any; // Supports ASA (Server) and ASE (AseServer)
    publicIp?: string | null;
}

export default function ServerOverviewModal({
    isOpen,
    onClose,
    server,
    publicIp,
}: ServerOverviewModalProps) {
    const { t } = useTranslation();
    const [showAdminPassword, setShowAdminPassword] = useState(false);
    const [isAdminModalOpen, setIsAdminModalOpen] = useState(false);
    const asaVersions = useServerStore((state) => state.serverVersions);
    const aseVersions = useAseServerStore((state) => state.serverVersions);

    if (!isOpen || !server) return null;

    const isASE = server.serverType === 'ASE' || ('mapName' in server && !('config' in server));
    const gamePort = server.ports?.gamePort ?? server.port ?? 7777;
    const queryPort = server.ports?.queryPort ?? server.queryPort ?? 27015;
    const rconPort = server.ports?.rconPort ?? server.rconPort ?? 27020;
    const mapName = server.config?.mapName ?? server.mapName ?? 'TheIsland';
    const maxPlayers = server.config?.maxPlayers ?? server.maxPlayers ?? 70;
    const playerCount = server.players?.length ?? server.playerCount ?? 0;
    const adminPassword = server.config?.adminPassword ?? server.adminPassword ?? 'N/A';
    const serverPassword = server.config?.serverPassword ?? server.serverPassword ?? t('serverOverview.none', 'None');
    const installPath = server.installPath || 'N/A';
    const displayIp = publicIp || '127.0.0.1';
    const clusterId = server.config?.clusterId ?? server.clusterId ?? null;
    const serverVersion = isASE ? aseVersions[server.id] : asaVersions[server.id];

    const handleCopy = (text: string, label: string) => {
        navigator.clipboard.writeText(text);
        toast.success(t('serverOverview.copied', { defaultValue: 'Copied {{label}} to clipboard!', label }), { icon: '📋' });
    };

    const handleOpenExplorer = () => {
        if (installPath && installPath !== 'N/A') {
            openInExplorer(installPath).catch(err => {
                toast.error(t('serverOverview.openFolderFailed', { defaultValue: 'Failed to open folder: {{error}}', error: String(err) }));
            });
        }
    };

    return createPortal(
        <div 
            className="fixed inset-0 z-[9999] flex items-center justify-center p-4 sm:p-6 bg-slate-950/80 backdrop-blur-md overflow-y-auto animate-in fade-in duration-200"
            onClick={onClose}
        >
            <div 
                className="relative w-full max-w-2xl bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden flex flex-col my-auto max-h-[88vh] animate-in zoom-in-95 duration-200"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Top Banner & Header (Fixed, shrink-0) */}
                <div className="shrink-0 relative p-5 bg-slate-900/90 border-b border-slate-800">
                    <div className="absolute top-0 right-0 w-80 h-80 bg-gradient-to-br from-sky-500/10 via-purple-500/5 to-transparent rounded-full blur-3xl pointer-events-none" />
                    
                    <div className="flex items-center justify-between relative z-10">
                        <div className="flex items-center gap-3">
                            <div className={cn(
                                "p-2.5 rounded-xl border shadow-md flex-shrink-0",
                                isASE ? "bg-amber-500/10 border-amber-500/30 text-amber-400" : "bg-sky-500/10 border-sky-500/30 text-sky-400"
                            )}>
                                <ServerIcon className="w-5 h-5" />
                            </div>
                            <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                    <h2 className="text-lg font-black text-white tracking-wide truncate">{server.name}</h2>
                                    <span className={cn(
                                        "text-[9px] font-black px-2 py-0.5 rounded-full uppercase tracking-wider border flex-shrink-0",
                                        isASE ? "bg-amber-500/20 text-amber-300 border-amber-500/30" : "bg-sky-500/20 text-sky-300 border-sky-500/30"
                                    )}>
                                        {isASE ? 'ASE' : 'ASA'}
                                    </span>
                                </div>
                                <p className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-2 flex-wrap">
                                    <span className="font-mono">ID: {server.id}</span>
                                    <span>•</span>
                                    <span className="flex items-center gap-1 text-slate-300 truncate">
                                        <Hash className="w-3 h-3 text-slate-500 flex-shrink-0" />
                                        {t('serverOverview.map', 'Map')}: <strong className="text-white font-mono">{mapName}</strong>
                                    </span>
                                    {serverVersion && (
                                        <>
                                            <span>•</span>
                                            <span className="flex items-center gap-1 text-sky-400 truncate">
                                                <GitBranch className="w-3 h-3 text-sky-400 flex-shrink-0" />
                                                {t('serverOverview.build', 'Build')}: <strong className="text-sky-300 font-mono">{serverVersion}</strong>
                                            </span>
                                        </>
                                    )}
                                </p>
                            </div>
                        </div>

                        <div className="flex items-center gap-2.5 flex-shrink-0">
                            <span className={cn(
                                "text-[10px] font-black px-2.5 py-1 rounded-full uppercase tracking-wider border flex items-center gap-1.5 shadow-sm",
                                server.status === 'running' || server.status === 'online'
                                    ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/40"
                                    : server.status === 'starting' || server.status === 'updating'
                                    ? "bg-amber-500/20 text-amber-400 border-amber-500/40"
                                    : "bg-slate-800 text-slate-400 border-slate-700"
                            )}>
                                <span className={cn(
                                    "w-1.5 h-1.5 rounded-full",
                                    server.status === 'running' || server.status === 'online' ? "bg-emerald-400 animate-pulse" : "bg-slate-500"
                                )} />
                                {t(`serverManager.serverStatus.${server.status || 'stopped'}`, { defaultValue: server.status || 'STOPPED' })}
                            </span>

                            <button
                                onClick={onClose}
                                className="p-1.5 text-slate-400 hover:text-white bg-slate-800/80 hover:bg-slate-800 rounded-xl transition-colors border border-white/5"
                                title={t('common.close', 'Close')}
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>
                    </div>
                </div>

                {/* Modal Body - Scrollable Content (flex-1, min-h-0) */}
                <div className="p-5 overflow-y-auto space-y-5 flex-1 min-h-0 custom-scrollbar">
                    
                    {/* 1. Connection & Network Overview */}
                    <div>
                        <h3 className="text-[11px] font-black uppercase tracking-wider text-sky-400 mb-2.5 flex items-center gap-1.5">
                            <Wifi className="w-3.5 h-3.5" />
                            {t('serverOverview.connectionPorts', 'Connection & Network Ports')}
                        </h3>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl flex flex-col justify-between">
                                <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">{t('serverOverview.gamePort', 'Game Port')}</span>
                                <div className="flex items-center justify-between mt-1">
                                    <span className="text-base font-mono font-black text-sky-400">{gamePort}</span>
                                    <button 
                                        onClick={() => handleCopy(`${gamePort}`, t('serverOverview.gamePort', 'Game Port'))}
                                        className="p-1 hover:bg-slate-800 rounded text-slate-400 hover:text-white transition-colors"
                                        title={t('serverOverview.copyGamePort', 'Copy Game Port')}
                                    >
                                        <Copy className="w-3.5 h-3.5" />
                                    </button>
                                </div>
                            </div>

                            <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl flex flex-col justify-between">
                                <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">{t('serverOverview.queryPort', 'Query Port')}</span>
                                <div className="flex items-center justify-between mt-1">
                                    <span className="text-base font-mono font-black text-emerald-400">{queryPort}</span>
                                    <button 
                                        onClick={() => handleCopy(`${queryPort}`, t('serverOverview.queryPort', 'Query Port'))}
                                        className="p-1 hover:bg-slate-800 rounded text-slate-400 hover:text-white transition-colors"
                                        title={t('serverOverview.copyQueryPort', 'Copy Query Port')}
                                    >
                                        <Copy className="w-3.5 h-3.5" />
                                    </button>
                                </div>
                            </div>

                            <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl flex flex-col justify-between">
                                <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">{t('serverOverview.rconPort', 'RCON Port')}</span>
                                <div className="flex items-center justify-between mt-1">
                                    <span className="text-base font-mono font-black text-purple-400">{rconPort}</span>
                                    <button 
                                        onClick={() => handleCopy(`${rconPort}`, t('serverOverview.rconPort', 'RCON Port'))}
                                        className="p-1 hover:bg-slate-800 rounded text-slate-400 hover:text-white transition-colors"
                                        title={t('serverOverview.copyRconPort', 'Copy RCON Port')}
                                    >
                                        <Copy className="w-3.5 h-3.5" />
                                    </button>
                                </div>
                            </div>
                        </div>

                        {/* Quick Connection String Banner */}
                        <div className="mt-2.5 p-3 bg-slate-950/90 border border-sky-500/20 rounded-xl flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2 truncate">
                                <Globe className="w-4 h-4 text-sky-400 flex-shrink-0" />
                                <span className="text-xs font-mono text-slate-300 truncate">
                                    {t('serverOverview.directConnect', 'Direct Connect')}: <strong className="text-white font-mono">{displayIp}:{gamePort}</strong>
                                </span>
                            </div>
                            <button
                                onClick={() => handleCopy(`${displayIp}:${gamePort}`, t('serverOverview.directConnectIp', 'Direct Connect IP'))}
                                className="px-3 py-1.5 bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 border border-sky-500/40 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 flex-shrink-0"
                            >
                                <Copy className="w-3.5 h-3.5" />
                                <span>{t('serverOverview.copyIpPort', 'Copy IP:Port')}</span>
                            </button>
                        </div>

                        {/* Same-PC Loopback Connection Helper */}
                        <div className="mt-2 p-3 bg-emerald-500/5 border border-emerald-500/20 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                            <div className="min-w-0 space-y-0.5">
                                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                                    <ServerIcon className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                                    <span>{t('serverOverview.samePcTitle', 'Playing on the same PC?')}</span>
                                </div>
                                <p className="text-[11px] text-slate-400 leading-relaxed">
                                    {t(
                                        'serverOverview.samePcDesc',
                                        'If your public IP fails due to router NAT loopback, open the ARK console (~) on the main menu and run open 127.0.0.1:{{port}} (ASA needs ~32 GB+ RAM for server + game).',
                                        { port: gamePort }
                                    )}
                                </p>
                            </div>
                            <button
                                onClick={() => handleCopy(`open 127.0.0.1:${gamePort}`, t('serverOverview.samePcCommand', 'Same-PC Connect Command'))}
                                className="px-3 py-1.5 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 flex-shrink-0 self-start sm:self-center"
                            >
                                <Copy className="w-3.5 h-3.5" />
                                <span>{t('serverOverview.copySamePcCommand', 'Copy open 127.0.0.1:{{port}}', { port: gamePort })}</span>
                            </button>
                        </div>
                    </div>

                    {/* 2. Server Configuration & Security */}
                    <div>
                        <h3 className="text-[11px] font-black uppercase tracking-wider text-sky-400 mb-2.5 flex items-center gap-1.5">
                            <Shield className="w-3.5 h-3.5" />
                            {t('serverOverview.configSecurity', 'Configuration & Security Details')}
                        </h3>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div className="p-3.5 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2">
                                <div className="flex justify-between items-center text-xs">
                                    <span className="text-slate-400">{t('serverOverview.mapName', 'Map Name')}:</span>
                                    <span className="font-mono font-bold text-white">{mapName}</span>
                                </div>
                                <div className="flex justify-between items-center text-xs">
                                    <span className="text-slate-400">{t('serverOverview.playerCapacity', 'Player Capacity')}:</span>
                                    <span className="font-mono font-bold text-emerald-400">{playerCount} / {maxPlayers}</span>
                                </div>
                                <div className="flex justify-between items-center text-xs">
                                    <span className="text-slate-400">{t('serverOverview.battleye', 'BattlEye Anti-Cheat')}:</span>
                                    <span className={cn(
                                        "font-bold px-2 py-0.5 rounded text-[10px]",
                                        server.battleye !== false ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30" : "bg-slate-800 text-slate-400"
                                    )}>
                                        {server.battleye !== false ? t('serverOverview.enabled', 'ENABLED') : t('serverOverview.disabled', 'DISABLED')}
                                    </span>
                                </div>
                            </div>

                            <div className="p-3.5 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2">
                                <div className="flex justify-between items-center text-xs">
                                    <span className="text-slate-400">{t('serverOverview.adminPassword', 'Admin Password')}:</span>
                                    <div className="flex items-center gap-1.5">
                                        <span className="font-mono font-bold text-amber-400">
                                            {showAdminPassword ? adminPassword : '••••••••'}
                                        </span>
                                        <button
                                            onClick={() => setShowAdminPassword(!showAdminPassword)}
                                            className="p-1 text-slate-400 hover:text-white transition-colors"
                                            title={showAdminPassword ? t('serverOverview.hidePassword', 'Hide password') : t('serverOverview.showPassword', 'Show password')}
                                        >
                                            {showAdminPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                        </button>
                                        {adminPassword && adminPassword !== 'N/A' && (
                                            <button
                                                onClick={() => handleCopy(adminPassword, t('serverOverview.adminPassword', 'Admin Password'))}
                                                className="p-1 text-slate-400 hover:text-white transition-colors"
                                                title={t('serverOverview.copyAdminPassword', 'Copy Admin Password')}
                                            >
                                                <Copy className="w-3.5 h-3.5" />
                                            </button>
                                        )}
                                    </div>
                                </div>

                                <div className="flex justify-between items-center text-xs">
                                    <span className="text-slate-400">{t('serverOverview.serverPassword', 'Server Password')}:</span>
                                    <span className="font-mono font-bold text-slate-300">{serverPassword}</span>
                                </div>

                                <div className="flex justify-between items-center text-xs">
                                    <span className="text-slate-400">{t('serverOverview.clusterId', 'Cluster ID')}:</span>
                                    <span className="font-mono font-bold text-purple-400">{clusterId || t('serverOverview.standalone', 'Standalone')}</span>
                                </div>
                            </div>
                        </div>

                        {/* In-Game Admin Console Auth Quick Card */}
                        <div className="mt-2.5 p-3.5 bg-gradient-to-r from-amber-500/10 via-slate-950/90 to-slate-950/90 border border-amber-500/25 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-md">
                            <div className="flex items-center gap-2.5 min-w-0">
                                <div className="p-2 bg-amber-500/15 rounded-lg border border-amber-500/30 text-amber-400 shrink-0">
                                    <Key className="w-4 h-4" />
                                </div>
                                <div className="min-w-0">
                                    <span className="text-[10px] font-black uppercase tracking-wider text-amber-400 block">{t('serverOverview.inGameAdminAuth', 'In-Game Admin Auth')}</span>
                                    <div className="flex items-center gap-2 mt-0.5">
                                        <code className="text-xs font-mono text-amber-300 bg-black/60 px-2 py-0.5 rounded border border-amber-500/20 truncate">
                                            {adminPassword && adminPassword !== 'N/A' ? `enablecheats ${adminPassword}` : 'enablecheats <AdminPassword>'}
                                        </code>
                                    </div>
                                </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                                <button
                                    onClick={() => handleCopy(
                                        adminPassword && adminPassword !== 'N/A' ? `enablecheats ${adminPassword}` : 'enablecheats',
                                        t('serverOverview.enablecheatsCommand', 'In-Game enablecheats Command')
                                    )}
                                    className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-lg text-xs transition-all flex items-center gap-1.5 shadow-md shadow-amber-500/10"
                                    title={t('serverOverview.copyEnablecheats', 'Copy enablecheats Command')}
                                >
                                    <Copy className="w-3.5 h-3.5" />
                                    <span>{t('serverOverview.copyCommand', 'Copy Command')}</span>
                                </button>
                                <button
                                    onClick={() => setIsAdminModalOpen(true)}
                                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5"
                                    title={t('serverOverview.viewAdminGuide', 'View In-Game Admin & Cheats Guide')}
                                >
                                    <Shield className="w-3.5 h-3.5 text-amber-400" />
                                    <span>{t('serverOverview.adminGuide', 'Admin Guide')}</span>
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* 3. Storage & Local Filesystem */}
                    <div>
                        <h3 className="text-[11px] font-black uppercase tracking-wider text-sky-400 mb-2.5 flex items-center gap-1.5">
                            <HardDrive className="w-3.5 h-3.5" />
                            {t('serverOverview.storagePaths', 'Storage & File Paths')}
                        </h3>
                        <div className="p-3.5 bg-slate-950/70 border border-slate-800 rounded-xl space-y-3">
                            <div className="flex items-center justify-between gap-3">
                                <div className="min-w-0 flex-1">
                                    <span className="text-[10px] font-bold uppercase text-slate-400 block mb-1">{t('serverOverview.installFolder', 'Installation Folder')}</span>
                                    <p className="text-xs font-mono text-slate-300 truncate bg-slate-900 px-3 py-2 rounded-xl border border-slate-800">
                                        {installPath}
                                    </p>
                                </div>
                                <button
                                    onClick={handleOpenExplorer}
                                    className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-bold transition-all border border-white/10 flex items-center gap-1.5 flex-shrink-0 shadow-sm"
                                >
                                    <FolderOpen className="w-4 h-4 text-amber-400" />
                                    <span>{t('serverOverview.openFolder', 'Open Folder')}</span>
                                </button>
                            </div>
                        </div>
                    </div>

                </div>

                {/* Modal Footer (Fixed, shrink-0) */}
                <div className="shrink-0 p-4 bg-slate-950 border-t border-slate-800 flex justify-end">
                    <button
                        onClick={onClose}
                        className="px-6 py-2.5 bg-gradient-to-r from-sky-600 to-sky-500 hover:from-sky-500 hover:to-sky-400 text-white font-extrabold text-xs rounded-xl shadow-lg shadow-sky-500/20 transition-all uppercase tracking-wider"
                    >
                        {t('serverOverview.closeSummary', 'Close Summary')}
                    </button>
                </div>
            </div>

            {/* In-Game Admin & Cheats Modal */}
            {isAdminModalOpen && (
                <InGameAdminModal
                    isOpen={isAdminModalOpen}
                    onClose={() => setIsAdminModalOpen(false)}
                    adminPassword={adminPassword}
                    serverName={server.name}
                    gameType={isASE ? 'ASE' : 'ASA'}
                    installPath={installPath}
                />
            )}
        </div>,
        document.body
    );
}
