import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Wifi, Router, Globe, Loader2, Check, X,
    Shield, Trash2, AlertTriangle, Radio
} from 'lucide-react';
import { cn } from '../../utils/helpers';
import { useAseServerStore } from '../stores/aseServerStore';
import {
    discoverAseUPnPGateway,
    forwardAseServerPorts,
    removeAseServerPortForwards,
    type AseUPnPGatewayInfo,
    type AseUPnPForwardResult,
    type AsePortMappingResult
} from '../utils/aseCommands';
import toast from 'react-hot-toast';
import { PageHeader } from '../../components/ui/PageHeader';
import { StatTile } from '../../components/ui/StatTile';

export default function ASEUPnPPanel() {
    const { t } = useTranslation();
    const { servers, activeServer } = useAseServerStore();
    const [selectedServerId, setSelectedServerId] = useState<number | null>(() => activeServer?.id || null);
    const [gateway, setGateway] = useState<AseUPnPGatewayInfo | null>(null);
    const [isDiscovering, setIsDiscovering] = useState(false);
    const [isForwarding, setIsForwarding] = useState(false);
    const [isRemoving, setIsRemoving] = useState(false);
    const [lastResult, setLastResult] = useState<AseUPnPForwardResult | null>(null);
    const [lastRemovalResult, setLastRemovalResult] = useState<AsePortMappingResult[] | null>(null);
    const [discoveryError, setDiscoveryError] = useState<string | null>(null);

    useEffect(() => {
        if (activeServer) {
            setSelectedServerId(activeServer.id);
        } else if (servers.length > 0 && !selectedServerId) {
            setSelectedServerId(servers[0].id);
        }
    }, [activeServer, servers, selectedServerId]);

    const handleDiscover = async () => {
        setIsDiscovering(true);
        setDiscoveryError(null);
        try {
            const gw = await discoverAseUPnPGateway();
            setGateway(gw);
            toast.success(t('ase.upnp.discoverSuccess', 'UPnP gateway discovered'));
        } catch (error) {
            setDiscoveryError(String(error));
            setGateway(null);
            toast.error(t('ase.upnp.discoverFailed', { defaultValue: 'Gateway discovery failed: {{error}}', error: String(error) }));
        } finally {
            setIsDiscovering(false);
        }
    };

    const handleForward = async () => {
        if (!selectedServerId) return;
        setIsForwarding(true);
        setLastRemovalResult(null);
        try {
            const result = await forwardAseServerPorts(selectedServerId);
            setLastResult(result);
            setGateway(result.gateway);
            if (result.allSuccess) {
                toast.success(t('ase.upnp.forwardAllSuccess', 'All ASE ports forwarded'));
            } else {
                toast.error(t('ase.upnp.forwardSomeFailed', 'Some ASE ports failed to forward'));
            }
        } catch (error) {
            toast.error(t('ase.upnp.forwardFailed', { defaultValue: 'Port forwarding failed: {{error}}', error: String(error) }));
        } finally {
            setIsForwarding(false);
        }
    };

    const handleRemove = async () => {
        if (!selectedServerId) return;
        setIsRemoving(true);
        setLastResult(null);
        try {
            const result = await removeAseServerPortForwards(selectedServerId);
            setLastRemovalResult(result);
            toast.success(t('ase.upnp.removeSuccess', 'ASE port forwards removed'));
        } catch (error) {
            toast.error(t('ase.upnp.removeFailed', { defaultValue: 'Failed to remove forwards: {{error}}', error: String(error) }));
        } finally {
            setIsRemoving(false);
        }
    };

    const selectedServer = servers.find(s => s.id === selectedServerId);

    return (
        <div className="space-y-6">
            <PageHeader
                title={t('upnp.title', 'ASE UPnP port forwarding')}
                subtitle={t('ase.upnp.subtitle', 'Automatically map query and game ports on your router for server visibility.')}
                icon={Globe}
                engine="ASE"
            />

            {/* Gateway Discovery */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6">
                <div className="flex items-center justify-between gap-4 mb-4">
                    <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                        <Router className="w-4 h-4 text-amber-400" strokeWidth={1.5} />
                        {t('upnp.gateway', 'UPnP IGD gateway status')}
                    </h3>
                    <button
                        type="button"
                        onClick={handleDiscover}
                        disabled={isDiscovering}
                        className="flex items-center gap-2 px-3.5 h-9 bg-amber-500/15 hover:bg-amber-500/25 text-amber-400 border border-amber-500/30 rounded-lg text-xs font-medium transition-colors disabled:opacity-50 cursor-pointer"
                    >
                        {isDiscovering ? <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} /> : <Wifi className="w-3.5 h-3.5" strokeWidth={1.5} />}
                        <span>{isDiscovering ? t('ase.upnp.scanning', 'Scanning IGD...') : t('ase.upnp.discoverGateway', 'Discover gateway')}</span>
                    </button>
                </div>

                {discoveryError && (
                    <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/25 text-xs text-red-400 flex items-center gap-2 mb-4">
                        <AlertTriangle className="w-4 h-4 flex-shrink-0" strokeWidth={1.5} />
                        <span>{discoveryError}</span>
                    </div>
                )}

                {gateway ? (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <StatTile
                            label={t('upnp.gatewayAddr', 'Gateway local address')}
                            value={gateway.gatewayAddress}
                            tone="neutral"
                        />
                        <StatTile
                            label={t('upnp.externalIp', 'External public IP')}
                            value={gateway.externalIp}
                            tone="ase"
                        />
                        <StatTile
                            label={t('upnp.status', 'UPnP IGD status')}
                            value={t('upnp.available', 'Available')}
                            tone="positive"
                        />
                    </div>
                ) : !discoveryError && !isDiscovering ? (
                    <div className="text-center py-8 text-[var(--text-muted)]">
                        <Wifi className="w-8 h-8 mx-auto mb-2.5 opacity-40 text-amber-400" strokeWidth={1.5} />
                        <p className="text-xs">{t('upnp.clickDiscover', 'Click "Discover gateway" to listen for UPnP router announcements.')}</p>
                    </div>
                ) : null}
            </div>

            {/* Port Forwarding Panel */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6">
                <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2 mb-4">
                    <Globe className="w-4 h-4 text-amber-400" strokeWidth={1.5} />
                    {t('ase.upnp.portRedirections', 'Automated port redirections')}
                </h3>

                <div className="space-y-4">
                    {selectedServer && (
                        <div className="grid grid-cols-3 gap-3">
                            <StatTile
                                label={t('ase.upnp.gamePort', 'Game port')}
                                value={selectedServer.port}
                                detail="UDP"
                                tone="ase"
                            />
                            <StatTile
                                label={t('ase.upnp.queryPort', 'Query port')}
                                value={selectedServer.queryPort}
                                detail="UDP"
                                tone="neutral"
                            />
                            <StatTile
                                label={t('ase.upnp.rconPort', 'RCON port')}
                                value={selectedServer.rconPort}
                                detail="TCP"
                                tone="neutral"
                            />
                        </div>
                    )}

                    <div className="flex items-center gap-3">
                        <button
                            type="button"
                            onClick={handleForward}
                            disabled={isForwarding || !selectedServerId}
                            className="flex-1 flex items-center justify-center gap-2 px-4 h-10 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold rounded-lg text-xs transition-colors disabled:opacity-50 cursor-pointer"
                        >
                            {isForwarding ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} /> : <Radio className="w-4 h-4" strokeWidth={1.5} />}
                            <span>{isForwarding ? t('ase.upnp.forwarding', 'Injecting port forwards...') : t('ase.upnp.forwardAll', 'Inject port forwards')}</span>
                        </button>
                        <button
                            type="button"
                            onClick={handleRemove}
                            disabled={isRemoving || !selectedServerId}
                            className="flex items-center gap-2 px-4 h-10 bg-[var(--bg-deep)] hover:bg-red-500/15 hover:text-red-400 text-[var(--text-secondary)] border border-[var(--border)] rounded-lg text-xs font-medium transition-colors disabled:opacity-50 cursor-pointer"
                        >
                            {isRemoving ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} /> : <Trash2 className="w-4 h-4" strokeWidth={1.5} />}
                            <span>{t('ase.upnp.removeMapping', 'Remove port mapping')}</span>
                        </button>
                    </div>

                    {lastResult && (
                        <div className="space-y-2 mt-4">
                            <h4 className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-2">
                                <Shield className="w-3.5 h-3.5 text-amber-400" strokeWidth={1.5} />
                                {t('upnp.results', 'Forwarding results')}
                            </h4>
                            {lastResult.mappings.map((m, idx) => (
                                <div
                                    key={idx}
                                    className={cn(
                                        'flex items-center justify-between p-3 rounded-lg border',
                                        m.success
                                            ? 'bg-[#30a46c]/10 border-[#30a46c]/25'
                                            : 'bg-red-500/10 border-red-500/25'
                                    )}
                                >
                                    <div className="flex items-center gap-2.5">
                                        {m.success ? (
                                            <Check className="w-4 h-4 text-[#4cc38a]" strokeWidth={2} />
                                        ) : (
                                            <X className="w-4 h-4 text-red-400" strokeWidth={2} />
                                        )}
                                        <span className="text-[var(--text-primary)] font-mono tabular-nums text-xs">{m.protocol}:{m.port}</span>
                                    </div>
                                    {m.error && (
                                        <span className="text-xs text-red-400 truncate max-w-[200px]">{m.error}</span>
                                    )}
                                    {m.success && (
                                        <span className="text-xs text-[#4cc38a]">{t('upnp.forwarded', 'Forwarded')}</span>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}

                    {lastRemovalResult && (
                        <div className="space-y-2 mt-4">
                            <h4 className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-2">
                                <Shield className="w-3.5 h-3.5 text-amber-400" strokeWidth={1.5} />
                                {t('ase.upnp.removalStatus', 'Removal mappings status')}
                            </h4>
                            {lastRemovalResult.map((m, idx) => (
                                <div
                                    key={idx}
                                    className="flex items-center justify-between p-3 rounded-lg border bg-[var(--bg-deep)] border-[var(--border)]"
                                >
                                    <div className="flex items-center gap-2.5">
                                        <Check className="w-4 h-4 text-[#4cc38a]" strokeWidth={2} />
                                        <span className="text-[var(--text-primary)] font-mono tabular-nums text-xs">{m.protocol}:{m.port}</span>
                                    </div>
                                    <span className="text-xs text-[var(--text-secondary)]">{t('ase.upnp.unmapped', 'Unmapped')}</span>
                                </div>
                            ))}
                        </div>
                    )}

                    <div className="p-3.5 rounded-lg bg-[#e5933a]/10 border border-[#e5933a]/25 text-xs text-[var(--text-secondary)] flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-[#e5933a] shrink-0 mt-0.5" strokeWidth={1.5} />
                        <span>{t('ase.upnp.safetyNote', 'IGD dynamic leases request 24-hour reservations by default. Ensure UPnP is enabled on your router.')}</span>
                    </div>
                </div>
            </div>
        </div>
    );
}
