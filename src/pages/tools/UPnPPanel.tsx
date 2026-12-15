import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Wifi, Router, Globe, Loader2, Check, X,
    Shield, Trash2, AlertTriangle, Radio
} from 'lucide-react';
import { cn } from '../../utils/helpers';
import {
    discoverUpnpGateway, forwardServerPorts, removeServerPortForwards,
    getAllServers,
    type UPnPGatewayInfo, type UPnPForwardResult
} from '../../utils/tauri';
import { Server } from '../../types';
import toast from 'react-hot-toast';
import { useServerStore } from '../../stores/serverStore';
import { PageHeader } from '../../components/ui/PageHeader';
import { StatTile } from '../../components/ui/StatTile';

export default function UPnPPanel() {
    const { t } = useTranslation();
    const [servers, setServers] = useState<Server[]>([]);
    const [selectedServerId, setSelectedServerId] = useState<number | null>(null);
    const [gateway, setGateway] = useState<UPnPGatewayInfo | null>(null);
    const [isDiscovering, setIsDiscovering] = useState(false);
    const [isForwarding, setIsForwarding] = useState(false);
    const [isRemoving, setIsRemoving] = useState(false);
    const [lastResult, setLastResult] = useState<UPnPForwardResult | null>(null);
    const [discoveryError, setDiscoveryError] = useState<string | null>(null);

    const { activeServer } = useServerStore();

    useEffect(() => {
        getAllServers()
            .then((s) => {
                setServers(s);
            })
            .catch(console.error);
    }, []);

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
            const gw = await discoverUpnpGateway();
            setGateway(gw);
            toast.success(t('upnp.discoverSuccess', 'UPnP gateway discovered'));
        } catch (error) {
            setDiscoveryError(String(error));
            setGateway(null);
            toast.error(t('upnp.discoverFailed', { defaultValue: 'Gateway discovery failed: {{error}}', error: String(error) }));
        } finally {
            setIsDiscovering(false);
        }
    };

    const handleForward = async () => {
        if (!selectedServerId) return;
        setIsForwarding(true);
        try {
            const result = await forwardServerPorts(selectedServerId);
            setLastResult(result);
            setGateway(result.gateway);
            if (result.all_success) {
                toast.success(t('upnp.forwardAllSuccess', 'All ports forwarded'));
            } else {
                toast.error(t('upnp.forwardSomeFailed', 'Some ports failed to forward'));
            }
        } catch (error) {
            toast.error(t('upnp.forwardFailed', { defaultValue: 'Port forwarding failed: {{error}}', error: String(error) }));
        } finally {
            setIsForwarding(false);
        }
    };

    const handleRemove = async () => {
        if (!selectedServerId) return;
        setIsRemoving(true);
        try {
            await removeServerPortForwards(selectedServerId);
            setLastResult(null);
            toast.success(t('upnp.removeSuccess', 'Port forwards removed'));
        } catch (error) {
            toast.error(t('upnp.removeFailed', { defaultValue: 'Failed to remove forwards: {{error}}', error: String(error) }));
        } finally {
            setIsRemoving(false);
        }
    };

    const selectedServer = servers.find(s => s.id === selectedServerId);

    return (
        <div className="space-y-6">
            <PageHeader
                title={t('upnp.title', 'UPnP port forwarding')}
                subtitle={t('upnp.subtitle', 'Automatically configure router port mappings for server access.')}
                icon={Globe}
                engine="ASA"
            />

            {/* Gateway Discovery */}
            <div className="bg-[var(--surface)] rounded-xl p-6 border border-[var(--border)]">
                <div className="flex items-center justify-between gap-4 mb-4">
                    <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                        <Router className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                        {t('upnp.gateway', 'Gateway status')}
                    </h3>
                    <button
                        type="button"
                        onClick={handleDiscover}
                        disabled={isDiscovering}
                        className="flex items-center gap-2 px-3.5 h-9 bg-sky-500/15 hover:bg-sky-500/25 text-sky-400 border border-sky-500/30 rounded-lg text-xs font-medium transition-colors disabled:opacity-50 cursor-pointer"
                    >
                        {isDiscovering ? <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} /> : <Wifi className="w-3.5 h-3.5" strokeWidth={1.5} />}
                        <span>{isDiscovering ? t('upnp.scanning', 'Scanning...') : t('upnp.discoverGateway', 'Discover gateway')}</span>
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
                            label={t('upnp.gatewayAddr', 'Gateway address')}
                            value={gateway.gateway_address}
                            tone="neutral"
                        />
                        <StatTile
                            label={t('upnp.externalIp', 'External IP')}
                            value={gateway.external_ip}
                            tone="asa"
                        />
                        <StatTile
                            label={t('upnp.status', 'Status')}
                            value={t('upnp.available', 'Available')}
                            tone="positive"
                        />
                    </div>
                ) : !discoveryError && !isDiscovering ? (
                    <div className="text-center py-8 text-[var(--text-muted)]">
                        <Wifi className="w-8 h-8 mx-auto mb-2.5 opacity-40" strokeWidth={1.5} />
                        <p className="text-xs">{t('upnp.clickDiscover', 'Click "Discover gateway" to detect your UPnP-enabled router')}</p>
                    </div>
                ) : null}
            </div>

            {/* Port Forwarding Panel */}
            <div className="bg-[var(--surface)] rounded-xl p-6 border border-[var(--border)]">
                <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2 mb-4">
                    <Globe className="w-4 h-4 text-[#4cc38a]" strokeWidth={1.5} />
                    {t('upnp.portForward', 'Port forwarding')}
                </h3>

                <div className="space-y-4">
                    {selectedServer && (
                        <div className="grid grid-cols-3 gap-3">
                            <StatTile
                                label={t('upnp.gamePort', 'Game port')}
                                value={selectedServer.ports.gamePort}
                                detail="UDP"
                                tone="asa"
                            />
                            <StatTile
                                label={t('upnp.queryPort', 'Query port')}
                                value={selectedServer.ports.queryPort}
                                detail="UDP"
                                tone="neutral"
                            />
                            <StatTile
                                label={t('upnp.rconPort', 'RCON port')}
                                value={selectedServer.ports.rconPort}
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
                            className="flex-1 flex items-center justify-center gap-2 px-4 h-10 bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                        >
                            {isForwarding ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} /> : <Radio className="w-4 h-4" strokeWidth={1.5} />}
                            <span>{isForwarding ? t('upnp.forwarding', 'Forwarding...') : t('upnp.forwardAll', 'Forward all ports')}</span>
                        </button>
                        <button
                            type="button"
                            onClick={handleRemove}
                            disabled={isRemoving || !selectedServerId}
                            className="flex items-center gap-2 px-4 h-10 bg-[var(--bg-deep)] hover:bg-red-500/15 hover:text-red-400 text-[var(--text-secondary)] border border-[var(--border)] rounded-lg text-xs font-medium transition-colors disabled:opacity-50 cursor-pointer"
                        >
                            {isRemoving ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} /> : <Trash2 className="w-4 h-4" strokeWidth={1.5} />}
                            <span>{t('upnp.remove', 'Remove')}</span>
                        </button>
                    </div>

                    {lastResult && (
                        <div className="space-y-2 mt-4">
                            <h4 className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-2">
                                <Shield className="w-3.5 h-3.5" strokeWidth={1.5} />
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

                    <div className="p-3.5 rounded-lg bg-[#e5933a]/10 border border-[#e5933a]/25 text-xs text-[var(--text-secondary)] flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-[#e5933a] shrink-0 mt-0.5" strokeWidth={1.5} />
                        <span>{t('upnp.safetyNote', 'UPnP mappings have a 24-hour lease by default. Your router must support UPnP/IGD for automatic port forwarding.')}</span>
                    </div>
                </div>
            </div>
        </div>
    );
}
