import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Shield, RefreshCw, Check, AlertTriangle, Server, Wifi, Plus, Trash2, ShieldCheck, Zap } from 'lucide-react';
import toast from 'react-hot-toast';
import { cn } from '../../utils/helpers';
import { useTranslation } from 'react-i18next';
import { NumberInput } from '../ui/NumberInput';
import { getEngineTheme } from '../../utils/gameTheme';
import { StatTile } from '../ui/StatTile';

interface ServerFirewallStatus {
    serverId: number;
    serverName: string;
    gamePort: number;
    queryPort: number;
    rconPort: number;
    rconEnabled: boolean;
    gamePortStatus: 'open' | 'closed' | 'unknown';
    queryPortStatus: 'open' | 'closed' | 'unknown';
    rconPortStatus: 'open' | 'closed' | 'unknown';
    peerPort?: number;
    peerPortStatus?: 'open' | 'closed' | 'unknown';
}

interface FirewallOperationResult {
    success: boolean;
    message: string;
    requiresAdmin: boolean;
}

interface ManualPort {
    port: number;
    protocol: 'TCP' | 'UDP';
    description: string;
    status: 'open' | 'closed' | 'unknown' | 'checking';
}

function PortStatusBadge({ status }: { status: 'open' | 'closed' | 'unknown' }) {
    const { t } = useTranslation();
    if (status === 'open') {
        return (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#30a46c]/15 text-[#4cc38a] border border-[#30a46c]/30">
                <Check className="w-3 h-3" strokeWidth={2} />
                {t('settings.firewallAutomation.status.configured', 'Configured')}
            </span>
        );
    }
    if (status === 'closed') {
        return (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#e5933a]/15 text-[#e5933a] border border-[#e5933a]/30">
                <Shield className="w-3 h-3" strokeWidth={1.5} />
                {t('settings.firewallAutomation.status.notConfigured', 'Not configured')}
            </span>
        );
    }
    return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[var(--bg-deep)] text-[var(--text-muted)] border border-[var(--border)]">
            <AlertTriangle className="w-3 h-3" strokeWidth={1.5} />
            {t('settings.firewallAutomation.status.unknown', 'Unknown')}
        </span>
    );
}

export default function FirewallSettings({ mode = 'asa' }: { mode?: 'asa' | 'ase' }) {
    const { t } = useTranslation();
    const theme = getEngineTheme(mode === 'ase' ? 'ASE' : 'ASA');
    const [servers, setServers] = useState<ServerFirewallStatus[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isAssigning, setIsAssigning] = useState<number | 'all' | null>(null);

    const [manualPorts, setManualPorts] = useState<ManualPort[]>([]);
    const [newPort, setNewPort] = useState<string>('');
    const [newProtocol, setNewProtocol] = useState<'TCP' | 'UDP' | 'BOTH'>('UDP');
    const [newDescription, setNewDescription] = useState<string>('');
    const [isAddingPort, setIsAddingPort] = useState(false);

    const loadFirewallStatus = async (silent: boolean = false) => {
        if (!silent) setIsLoading(true);
        try {
            const status = await invoke<ServerFirewallStatus[]>(
                mode === 'ase' ? 'get_all_ase_servers_firewall_status' : 'get_all_servers_firewall_status'
            );
            setServers(status);
        } catch (error) {
            console.error('Failed to load firewall status:', error);
            if (!silent) {
                toast.error(t('settings.firewallAutomation.messages.loadFailed', 'Failed to load firewall status'));
            }
        } finally {
            if (!silent) setIsLoading(false);
        }
    };

    useEffect(() => {
        loadFirewallStatus();

        const handleStatusUpdate = () => loadFirewallStatus(true);
        window.addEventListener('firewall-status-updated', handleStatusUpdate);
        window.addEventListener('focus', handleStatusUpdate);

        const interval = setInterval(() => {
            loadFirewallStatus(true);
        }, 5000);

        return () => {
            window.removeEventListener('firewall-status-updated', handleStatusUpdate);
            window.removeEventListener('focus', handleStatusUpdate);
            clearInterval(interval);
        };
    }, [mode]);

    const handleAssignPorts = async (serverId: number) => {
        setIsAssigning(serverId);
        try {
            const result = await invoke<FirewallOperationResult>(
                mode === 'ase' ? 'create_ase_firewall_rules' : 'create_firewall_rules',
                { serverId }
            );

            if (result.requiresAdmin) {
                toast.error(result.message, { duration: 6000 });
            } else if (result.success) {
                toast.success(result.message);
                await loadFirewallStatus(true);
            } else {
                toast.error(result.message);
            }
        } catch (error) {
            console.error('Failed to create firewall rules:', error);
            toast.error(t('settings.firewallAutomation.messages.createFailed', 'Failed to create firewall rules'));
        } finally {
            setIsAssigning(null);
        }
    };

    const handleAssignAllPorts = async () => {
        setIsAssigning('all');
        try {
            const result = await invoke<FirewallOperationResult>(
                mode === 'ase' ? 'create_all_ase_firewall_rules' : 'create_all_firewall_rules'
            );

            if (result.requiresAdmin) {
                toast.error(result.message, { duration: 6000 });
            } else if (result.success) {
                toast.success(result.message);
                await loadFirewallStatus(true);
            } else {
                toast.error(result.message);
            }
        } catch (error) {
            console.error('Failed to create firewall rules:', error);
            toast.error(t('settings.firewallAutomation.messages.createFailed', 'Failed to create firewall rules'));
        } finally {
            setIsAssigning(null);
        }
    };

    const handleRemovePorts = async (serverId: number) => {
        setIsAssigning(serverId);
        try {
            const result = await invoke<FirewallOperationResult>(
                mode === 'ase' ? 'remove_ase_firewall_rules' : 'remove_firewall_rules',
                { serverId }
            );

            if (result.requiresAdmin) {
                toast.error(result.message, { duration: 6000 });
            } else if (result.success) {
                toast.success(result.message);
                await loadFirewallStatus(true);
            } else {
                toast.error(result.message);
            }
        } catch (error) {
            console.error('Failed to remove firewall rules:', error);
            toast.error(t('settings.firewallAutomation.messages.removeFailed', 'Failed to remove firewall rules'));
        } finally {
            setIsAssigning(null);
        }
    };

    const allPortsOpen = (server: ServerFirewallStatus) => {
        return (
            server.gamePortStatus === 'open' &&
            server.queryPortStatus === 'open' &&
            (!server.peerPort || server.peerPortStatus === 'open') &&
            (!server.rconEnabled || server.rconPortStatus === 'open')
        );
    };

    const fullyConfiguredCount = servers.filter(allPortsOpen).length;
    const missingCount = servers.length - fullyConfiguredCount;

    const handleAddManualPort = async () => {
        const portNum = parseInt(newPort);
        if (isNaN(portNum) || portNum <= 0 || portNum > 65535) {
            toast.error(t('settings.firewallAutomation.messages.invalidPort', 'Invalid port number'));
            return;
        }

        if (manualPorts.some((p) => p.port === portNum && p.protocol === newProtocol)) {
            toast.error(t('settings.firewallAutomation.messages.duplicatePort', 'Port already exists in the list'));
            return;
        }

        setIsAddingPort(true);
        try {
            const result = await invoke<FirewallOperationResult>('create_manual_firewall_rule', {
                port: portNum,
                protocol: newProtocol,
                description: newDescription || `Custom Port ${portNum}`,
            });

            if (result.requiresAdmin) {
                toast.error(result.message, { duration: 6000 });
            } else if (result.success) {
                toast.success(result.message);
                if (newProtocol === 'BOTH') {
                    setManualPorts((prev) => [
                        ...prev,
                        {
                            port: portNum,
                            protocol: 'TCP',
                            description: newDescription || `Custom Port ${portNum}`,
                            status: 'open',
                        },
                        {
                            port: portNum,
                            protocol: 'UDP',
                            description: newDescription || `Custom Port ${portNum}`,
                            status: 'open',
                        },
                    ]);
                } else {
                    setManualPorts((prev) => [
                        ...prev,
                        {
                            port: portNum,
                            protocol: newProtocol as 'TCP' | 'UDP',
                            description: newDescription || `Custom Port ${portNum}`,
                            status: 'open',
                        },
                    ]);
                }
                setNewPort('');
                setNewDescription('');
            } else {
                toast.error(result.message);
            }
        } catch (error) {
            console.error('Failed to create manual firewall rule:', error);
            toast.error(t('settings.firewallAutomation.messages.manualCreateFailed', 'Failed to create manual firewall rule'));
        } finally {
            setIsAddingPort(false);
        }
    };

    const handleRemoveManualPort = async (port: ManualPort) => {
        try {
            const result = await invoke<FirewallOperationResult>('remove_manual_firewall_rule', {
                port: port.port,
                protocol: port.protocol,
                description: port.description,
            });

            if (result.requiresAdmin) {
                toast.error(result.message, { duration: 6000 });
            } else if (result.success) {
                toast.success(result.message);
                setManualPorts((prev) => prev.filter((p) => !(p.port === port.port && p.protocol === port.protocol)));
            } else {
                toast.error(result.message);
            }
        } catch (error) {
            console.error('Failed to remove manual firewall rule:', error);
            toast.error(t('settings.firewallAutomation.messages.manualRemoveFailed', 'Failed to remove manual firewall rule'));
        }
    };

    return (
        <div className="space-y-6">
            {/* Header Card */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6 space-y-6">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="flex items-start gap-3.5">
                        <div className="p-2.5 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-[#4cc38a] shrink-0">
                            <ShieldCheck className="w-5 h-5" strokeWidth={1.5} />
                        </div>
                        <div>
                            <div className="flex items-center gap-2.5 flex-wrap">
                                <h2 className="text-lg font-semibold text-[var(--text-primary)] tracking-tight">
                                    {t('settings.firewallAutomation.title', 'Firewall automation')}
                                </h2>
                                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#30a46c]/15 text-[#4cc38a] border border-[#30a46c]/30">
                                    {t('settings.firewallAutomation.realtimeSync', 'Live status')}
                                </span>
                            </div>
                            <p className="text-[var(--text-secondary)] mt-1 text-sm leading-relaxed">
                                {mode === 'ase'
                                    ? t('settings.firewallAutomation.descriptionEvolved', 'Manage Windows Defender Firewall rules for your ARK: Survival Evolved servers.')
                                    : t('settings.firewallAutomation.description', 'Manage Windows Defender Firewall rules for your ARK: Survival Ascended servers.')}
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                        <button
                            type="button"
                            onClick={() => loadFirewallStatus()}
                            disabled={isLoading}
                            className="flex items-center gap-2 px-3.5 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg transition-colors border border-[var(--border)] text-xs font-medium disabled:opacity-50 cursor-pointer"
                        >
                            <RefreshCw className={cn('w-3.5 h-3.5', isLoading && 'animate-spin')} strokeWidth={1.5} />
                            <span>{t('settings.firewallAutomation.refresh', 'Refresh')}</span>
                        </button>
                        {servers.length > 0 && (
                            <button
                                type="button"
                                onClick={handleAssignAllPorts}
                                disabled={isAssigning !== null}
                                className={cn(
                                    'flex items-center gap-2 px-4 h-9 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer',
                                    missingCount === 0
                                        ? 'bg-[var(--bg-deep)] text-[var(--text-primary)] border border-[var(--border)] hover:bg-[var(--surface-hover)]'
                                        : theme.primaryButton
                                )}
                            >
                                {isAssigning === 'all' ? (
                                    <>
                                        <RefreshCw className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                        <span>{t('settings.firewallAutomation.assigning', 'Assigning ports...')}</span>
                                    </>
                                ) : (
                                    <>
                                        <Zap className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        <span>{missingCount === 0 ? 'Re-sync all ports' : 'Assign all ports'}</span>
                                    </>
                                )}
                            </button>
                        )}
                    </div>
                </div>

                {/* Summary Metrics Bar */}
                {servers.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <StatTile
                            label={t('settings.firewallAutomation.totalServers', 'Total servers')}
                            value={servers.length}
                            tone={mode === 'ase' ? 'ase' : 'asa'}
                        />
                        <StatTile
                            label={t('settings.firewallAutomation.fullyConfigured', 'Fully configured')}
                            value={fullyConfiguredCount}
                            tone="positive"
                        />
                        <StatTile
                            label={t('settings.firewallAutomation.actionRequired', 'Action required')}
                            value={missingCount}
                            tone={missingCount > 0 ? 'warning' : 'neutral'}
                        />
                    </div>
                )}

                {/* Admin Info Banner */}
                <div className="bg-[#e5933a]/10 border border-[#e5933a]/25 rounded-lg p-3.5">
                    <div className="flex items-start gap-3">
                        <AlertTriangle className="w-4 h-4 text-[#e5933a] shrink-0 mt-0.5" strokeWidth={1.5} />
                        <div className="text-xs">
                            <p className="font-medium text-[#e5933a] mb-0.5">{t('settings.firewallAutomation.adminRequired', 'Administrator privileges required')}</p>
                            <p className="text-[var(--text-secondary)]">{t('settings.firewallAutomation.adminRequiredDesc', 'Modifying Windows Firewall rules requires running as Administrator.')}</p>
                        </div>
                    </div>
                </div>

                {/* Server List Table */}
                {isLoading ? (
                    <div className="flex justify-center py-12">
                        <RefreshCw className="w-6 h-6 text-[var(--text-muted)] animate-spin" strokeWidth={1.5} />
                    </div>
                ) : servers.length === 0 ? (
                    <div className="text-center py-12 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)]">
                        <Server className="w-8 h-8 text-[var(--text-muted)] mx-auto mb-2.5" strokeWidth={1.5} />
                        <p className="text-sm text-[var(--text-primary)] font-medium">{t('settings.firewallAutomation.noServers', 'No servers found')}</p>
                        <p className="text-xs text-[var(--text-muted)] mt-1">{t('settings.firewallAutomation.createProfile', 'Create a server profile first to manage its firewall rules.')}</p>
                    </div>
                ) : (
                    <div className="overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--bg-deep)]">
                        <table className="w-full text-left border-collapse">
                            <thead>
                                <tr className="border-b border-[var(--border)] bg-[var(--surface)] text-xs font-medium text-[var(--text-muted)]">
                                    <th className="py-3 px-4">{t('settings.firewallAutomation.headers.server', 'Server')}</th>
                                    <th className="py-3 px-4 text-center">{t('settings.firewallAutomation.headers.gamePort', 'Game port')}</th>
                                    <th className="py-3 px-4 text-center">{t('settings.firewallAutomation.headers.peerPort', 'Peer port')}</th>
                                    <th className="py-3 px-4 text-center">{t('settings.firewallAutomation.headers.queryPort', 'Query port')}</th>
                                    <th className="py-3 px-4 text-center">{t('settings.firewallAutomation.headers.rconPort', 'RCON port')}</th>
                                    <th className="py-3 px-4 text-right">{t('settings.firewallAutomation.headers.actions', 'Actions')}</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--border)] text-xs">
                                {servers.map((server) => {
                                    const isOpen = allPortsOpen(server);
                                    return (
                                        <tr key={server.serverId} className="hover:bg-[var(--surface-hover)]/40 transition-colors">
                                            <td className="py-3.5 px-4">
                                                <div className="flex items-center gap-3">
                                                    <div className={cn(
                                                        'p-2 rounded-lg border shrink-0',
                                                        isOpen
                                                            ? 'bg-[#30a46c]/10 border-[#30a46c]/30 text-[#4cc38a]'
                                                            : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)]'
                                                    )}>
                                                        <Wifi className="w-4 h-4" strokeWidth={1.5} />
                                                    </div>
                                                    <div>
                                                        <p className="font-medium text-[var(--text-primary)] text-sm">{server.serverName}</p>
                                                        <p className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums mt-0.5">ID {server.serverId}</p>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="py-3.5 px-4 text-center">
                                                <div className="flex flex-col items-center gap-1">
                                                    <span className="font-mono font-medium text-sm text-[var(--text-primary)] tabular-nums">{server.gamePort}</span>
                                                    <PortStatusBadge status={server.gamePortStatus} />
                                                    <span className="text-[10px] text-[var(--text-muted)] font-mono">UDP</span>
                                                </div>
                                            </td>
                                            <td className="py-3.5 px-4 text-center">
                                                {server.peerPort ? (
                                                    <div className="flex flex-col items-center gap-1">
                                                        <span className="font-mono font-medium text-sm text-[var(--text-primary)] tabular-nums">{server.peerPort}</span>
                                                        <PortStatusBadge status={server.peerPortStatus || 'unknown'} />
                                                        <span className="text-[10px] text-[var(--text-muted)] font-mono">UDP</span>
                                                    </div>
                                                ) : (
                                                    <span className="text-[var(--text-muted)] font-mono">-</span>
                                                )}
                                            </td>
                                            <td className="py-3.5 px-4 text-center">
                                                <div className="flex flex-col items-center gap-1">
                                                    <span className="font-mono font-medium text-sm text-[var(--text-primary)] tabular-nums">{server.queryPort}</span>
                                                    <PortStatusBadge status={server.queryPortStatus} />
                                                    <span className="text-[10px] text-[var(--text-muted)] font-mono">UDP</span>
                                                </div>
                                            </td>
                                            <td className="py-3.5 px-4 text-center">
                                                {server.rconEnabled ? (
                                                    <div className="flex flex-col items-center gap-1">
                                                        <span className="font-mono font-medium text-sm text-[var(--text-primary)] tabular-nums">{server.rconPort}</span>
                                                        <PortStatusBadge status={server.rconPortStatus} />
                                                        <span className="text-[10px] text-[var(--text-muted)] font-mono">TCP</span>
                                                    </div>
                                                ) : (
                                                    <span className="text-[var(--text-muted)] text-[11px]">{t('settings.firewallAutomation.messages.disabled', 'Disabled')}</span>
                                                )}
                                            </td>
                                            <td className="py-3.5 px-4 text-right">
                                                <div className="flex items-center justify-end gap-2">
                                                    {isOpen ? (
                                                        <div className="flex items-center gap-2">
                                                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-[#30a46c]/15 text-[#4cc38a] border border-[#30a46c]/30">
                                                                <Check className="w-3.5 h-3.5" strokeWidth={2} />
                                                                {t('settings.firewallAutomation.status.configured', 'Configured')}
                                                            </span>
                                                            <button
                                                                type="button"
                                                                onClick={() => handleRemovePorts(server.serverId)}
                                                                disabled={isAssigning !== null}
                                                                className="p-2 text-[var(--text-muted)] hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors border border-[var(--border)] hover:border-red-500/25 disabled:opacity-50 cursor-pointer"
                                                                title={t('settings.firewallAutomation.removeRules', 'Remove firewall rules')}
                                                            >
                                                                {isAssigning === server.serverId ? (
                                                                    <RefreshCw className="w-4 h-4 animate-spin" strokeWidth={1.5} />
                                                                ) : (
                                                                    <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                                                                )}
                                                            </button>
                                                        </div>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleAssignPorts(server.serverId)}
                                                            disabled={isAssigning !== null}
                                                            className={cn(
                                                                'flex items-center gap-1.5 px-3.5 h-8 text-xs font-semibold rounded-lg transition-colors disabled:opacity-50 cursor-pointer',
                                                                theme.primaryButton
                                                            )}
                                                        >
                                                            {isAssigning === server.serverId ? (
                                                                <>
                                                                    <RefreshCw className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                                                    <span>{t('settings.firewallAutomation.assigning', 'Assigning...')}</span>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <Check className="w-3.5 h-3.5" strokeWidth={2} />
                                                                    <span>{t('settings.firewallAutomation.assignPorts', 'Assign ports')}</span>
                                                                </>
                                                            )}
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {/* Manual Port Assignment Section */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6">
                <h3 className="text-base font-semibold text-[var(--text-primary)] mb-1 flex items-center gap-2">
                    <Plus className="w-4 h-4 text-[#4cc38a]" strokeWidth={1.5} />
                    {t('settings.firewallAutomation.manual.title', 'Manual port assignment')}
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mb-5">
                    {t('settings.firewallAutomation.manual.description', 'Manually open specific ports in Windows Firewall for additional services.')}
                </p>

                {/* Add Port Form */}
                <div className="flex flex-wrap items-end gap-3 mb-5">
                    <div className="flex-1 min-w-[120px]">
                        <label className="block text-xs text-[var(--text-secondary)] mb-1.5">{t('settings.firewallAutomation.manual.portNumber', 'Port number')}</label>
                        <NumberInput
                            integer
                            value={newPort}
                            onValueChange={(n) => setNewPort(String(n))}
                            placeholder={t('settings.firewallAutomation.manual.placeholderPort', 'e.g. 8080')}
                            min={1}
                            max={65535}
                            className="w-full px-3 h-9 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] font-mono tabular-nums text-xs placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                        />
                    </div>
                    <div className="w-28">
                        <label className="block text-xs text-[var(--text-secondary)] mb-1.5">{t('settings.firewallAutomation.manual.protocol', 'Protocol')}</label>
                        <select
                            value={newProtocol}
                            onChange={(e) => setNewProtocol(e.target.value as 'TCP' | 'UDP' | 'BOTH')}
                            className="w-full px-3 h-9 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] text-xs font-medium focus:outline-none focus:border-[var(--accent)]"
                        >
                            <option value="UDP">UDP</option>
                            <option value="TCP">TCP</option>
                            <option value="BOTH">{t('settings.firewallAutomation.manual.both', 'BOTH')}</option>
                        </select>
                    </div>
                    <div className="flex-1 min-w-[200px]">
                        <label className="block text-xs text-[var(--text-secondary)] mb-1.5">{t('settings.firewallAutomation.manual.descriptionLabel', 'Description')}</label>
                        <input
                            type="text"
                            value={newDescription}
                            onChange={(e) => setNewDescription(e.target.value)}
                            placeholder={t('settings.firewallAutomation.manual.placeholderService', 'Custom service port')}
                            className="w-full px-3 h-9 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] text-xs placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                        />
                    </div>
                    <button
                        type="button"
                        onClick={handleAddManualPort}
                        disabled={isAddingPort || !newPort}
                        className={cn(
                            'flex items-center gap-1.5 px-4 h-9 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer',
                            theme.primaryButton
                        )}
                    >
                        {isAddingPort ? (
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                        ) : (
                            <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                        )}
                        <span>{t('settings.firewallAutomation.manual.addPort', 'Add port')}</span>
                    </button>
                </div>

                {/* Manual Ports List */}
                {manualPorts.length > 0 && (
                    <div className="border-t border-[var(--border)] pt-4">
                        <h4 className="text-xs font-medium text-[var(--text-secondary)] mb-3">{t('settings.firewallAutomation.manual.customManualPorts', 'Custom manual ports')}</h4>
                        <div className="space-y-2">
                            {manualPorts.map((port, index) => (
                                <div key={index} className="flex items-center justify-between p-3 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)]">
                                    <div className="flex items-center gap-3.5">
                                        <span className="font-mono text-sm font-semibold text-[var(--text-primary)] tabular-nums">{port.port}</span>
                                        <span className="px-2 py-0.5 text-[11px] font-mono font-medium rounded bg-[var(--surface)] text-[var(--text-secondary)] border border-[var(--border)]">
                                            {port.protocol}
                                        </span>
                                        <span className="text-xs text-[var(--text-secondary)]">{port.description}</span>
                                    </div>
                                    <div className="flex items-center gap-2.5">
                                        <PortStatusBadge status={port.status === 'checking' ? 'unknown' : port.status} />
                                        <button
                                            type="button"
                                            onClick={() => handleRemoveManualPort(port)}
                                            className="p-1.5 text-[var(--text-muted)] hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                                            title={t('settings.firewallAutomation.manual.removeRule', 'Remove rule')}
                                        >
                                            <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
