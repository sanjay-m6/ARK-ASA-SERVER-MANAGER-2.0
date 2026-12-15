import { useState, useEffect } from 'react';
import { CheckCircle, XCircle, Loader2, RefreshCw, Wifi, Globe, Shield, AlertTriangle } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { cn } from '../../utils/helpers';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { useGameStore } from '../../stores/gameStore';
import { getEngineTheme } from '../../utils/gameTheme';

interface PortInfo {
    port: number;
    protocol: 'TCP' | 'UDP' | 'Both';
    name: string;
    description: string;
    status?: 'checking' | 'open' | 'closed' | 'unknown';
}

const DEFAULT_PORTS: PortInfo[] = [
    { port: 7777, protocol: 'UDP', name: 'settings.portValidator.ports.game', description: 'settings.portValidator.ports.gameDesc' },
    { port: 7778, protocol: 'UDP', name: 'settings.portValidator.ports.gamePlus', description: 'settings.portValidator.ports.gamePlusDesc' },
    { port: 27015, protocol: 'UDP', name: 'settings.portValidator.ports.query', description: 'settings.portValidator.ports.queryDesc' },
    { port: 27020, protocol: 'TCP', name: 'settings.portValidator.ports.rcon', description: 'settings.portValidator.ports.rconDesc' },
];

export default function PortValidator() {
    const { t } = useTranslation();
    const { activeGame } = useGameStore();
    const theme = getEngineTheme(activeGame);
    const [ports, setPorts] = useState<PortInfo[]>(DEFAULT_PORTS);
    const [isChecking, setIsChecking] = useState(false);
    const [lastCheckTime, setLastCheckTime] = useState<Date | null>(null);
    const [publicIp, setPublicIp] = useState<string | null>(null);
    const [localIp, setLocalIp] = useState<string | null>(null);

    useEffect(() => {
        fetchIpAddresses();
    }, []);

    const fetchIpAddresses = async () => {
        try {
            const response = await fetch('https://api.ipify.org?format=json');
            const data = await response.json();
            setPublicIp(data.ip);
        } catch (err) {
            console.error('Failed to get public IP:', err);
        }

        try {
            const ip = await invoke<string>('get_local_ip').catch(() => null);
            if (ip) setLocalIp(ip);
        } catch (err) {
            console.error('Failed to get local IP:', err);
        }
    };

    const checkPort = async (port: number, protocol: string): Promise<'open' | 'closed' | 'unknown'> => {
        try {
            const result = await invoke<'Public' | 'LAN' | 'Unknown' | 'Offline'>('check_server_reachability', { port, protocol });
            if (result === 'Public' || result === 'LAN') return 'open';
            if (result === 'Offline') return 'closed';
            return 'unknown';
        } catch (err) {
            console.error(`Failed to check port ${port}:`, err);
            return 'unknown';
        }
    };

    const checkAllPorts = async () => {
        setIsChecking(true);
        setPorts(prev => prev.map(p => ({ ...p, status: 'checking' as const })));

        const updatedPorts: PortInfo[] = [];
        for (const portInfo of ports) {
            const status = await checkPort(portInfo.port, portInfo.protocol);
            updatedPorts.push({ ...portInfo, status });
        }

        setPorts(updatedPorts);
        setLastCheckTime(new Date());
        setIsChecking(false);

        const openCount = updatedPorts.filter(p => p.status === 'open').length;
        if (openCount === updatedPorts.length) {
            toast.success(t('settings.portValidator.allOpen'));
        } else if (openCount > 0) {
            toast.success(t('settings.portValidator.partialOpen', { count: openCount, total: updatedPorts.length }));
        } else {
            toast.error(t('settings.portValidator.noOpen'));
        }
    };

    const getStatusIcon = (status?: PortInfo['status']) => {
        switch (status) {
            case 'checking':
                return <Loader2 className="w-4 h-4 text-sky-400 animate-spin" strokeWidth={1.5} />;
            case 'open':
                return <CheckCircle className="w-4 h-4 text-[#4cc38a]" strokeWidth={1.5} />;
            case 'closed':
                return <XCircle className="w-4 h-4 text-red-400" strokeWidth={1.5} />;
            default:
                return <AlertTriangle className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />;
        }
    };

    const getStatusLabel = (status?: PortInfo['status']) => {
        switch (status) {
            case 'checking': return t('settings.portValidator.checking');
            case 'open': return t('settings.portValidator.open');
            case 'closed': return t('settings.portValidator.closed');
            default: return t('settings.portValidator.notChecked');
        }
    };

    return (
        <div className="space-y-5">
            {/* Header */}
            <div className="flex items-center justify-between gap-4">
                <div>
                    <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                        <Shield className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                        {t('settings.portValidator.title')}
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                        {t('settings.portValidator.description')}
                    </p>
                </div>
                <button
                    type="button"
                    onClick={checkAllPorts}
                    disabled={isChecking}
                    className={cn(
                        'flex items-center gap-2 px-4 h-9 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shrink-0',
                        theme.primaryButton
                    )}
                >
                    <RefreshCw className={cn('w-3.5 h-3.5', isChecking && 'animate-spin')} strokeWidth={1.5} />
                    {isChecking ? t('settings.portValidator.checking') : t('settings.portValidator.checkAll')}
                </button>
            </div>

            {/* IP Addresses */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-[var(--bg-deep)] rounded-lg p-3.5 border border-[var(--border)]">
                    <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)] mb-1">
                        <Globe className="w-3.5 h-3.5" strokeWidth={1.5} />
                        {t('settings.portValidator.publicIp')}
                    </div>
                    <div className="text-sm text-[var(--text-primary)] font-mono tabular-nums">
                        {publicIp || t('settings.portValidator.fetching')}
                    </div>
                </div>
                <div className="bg-[var(--bg-deep)] rounded-lg p-3.5 border border-[var(--border)]">
                    <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)] mb-1">
                        <Wifi className="w-3.5 h-3.5" strokeWidth={1.5} />
                        {t('settings.portValidator.localIp')}
                    </div>
                    <div className="text-sm text-[var(--text-primary)] font-mono tabular-nums">
                        {localIp || t('settings.portValidator.notAvailable')}
                    </div>
                </div>
            </div>

            {/* Port Status Table */}
            <div className="bg-[var(--bg-deep)] rounded-lg border border-[var(--border)] overflow-hidden">
                <table className="w-full">
                    <thead>
                        <tr className="border-b border-[var(--border)] bg-[var(--surface)]">
                            <th className="text-left p-3.5 text-xs font-medium text-[var(--text-muted)]">{t('settings.portValidator.port')}</th>
                            <th className="text-left p-3.5 text-xs font-medium text-[var(--text-muted)]">{t('settings.portValidator.protocol')}</th>
                            <th className="text-left p-3.5 text-xs font-medium text-[var(--text-muted)]">{t('settings.portValidator.purpose')}</th>
                            <th className="text-center p-3.5 text-xs font-medium text-[var(--text-muted)]">{t('settings.portValidator.status')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {ports.map((portInfo) => (
                            <tr key={portInfo.port} className="border-b border-[var(--border)] last:border-0">
                                <td className="p-3.5">
                                    <span className={cn('font-mono tabular-nums text-xs font-medium', theme.accentText)}>{portInfo.port}</span>
                                </td>
                                <td className="p-3.5">
                                    <span className={cn(
                                        'px-2 py-0.5 rounded text-[11px] font-mono font-medium',
                                        portInfo.protocol === 'TCP' && 'bg-sky-500/15 text-sky-400',
                                        portInfo.protocol === 'UDP' && 'bg-[var(--surface)] text-[var(--text-secondary)] border border-[var(--border)]',
                                        portInfo.protocol === 'Both' && 'bg-[#e5933a]/15 text-[#e5933a]'
                                    )}>
                                        {portInfo.protocol}
                                    </span>
                                </td>
                                <td className="p-3.5">
                                    <div className="text-[var(--text-primary)] text-xs font-medium">{t(portInfo.name)}</div>
                                    <div className="text-[var(--text-muted)] text-[11px]">{t(portInfo.description)}</div>
                                </td>
                                <td className="p-3.5">
                                    <div className="flex items-center justify-center gap-1.5">
                                        {getStatusIcon(portInfo.status)}
                                        <span className={cn(
                                            'text-xs font-medium',
                                            portInfo.status === 'open' && 'text-[#4cc38a]',
                                            portInfo.status === 'closed' && 'text-red-400',
                                            portInfo.status === 'checking' && 'text-sky-400',
                                            !portInfo.status && 'text-[var(--text-muted)]'
                                        )}>
                                            {getStatusLabel(portInfo.status)}
                                        </span>
                                    </div>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {/* Last Check Time */}
            {lastCheckTime && (
                <div className="text-center text-xs text-[var(--text-muted)] font-mono tabular-nums">
                    {t('settings.portValidator.lastChecked', { time: lastCheckTime.toLocaleTimeString() })}
                </div>
            )}

            {/* Help Text */}
            <div className="bg-[var(--bg-deep)] rounded-lg p-4 border border-[var(--border)]">
                <h4 className="text-xs font-medium text-[var(--text-primary)] mb-2">{t('settings.portValidator.troubleshooting')}</h4>
                <ul className="text-xs text-[var(--text-secondary)] space-y-1">
                    <li>- <strong className="text-[var(--text-primary)]">{t('settings.portValidator.tipClosed').split('?')[0]}?</strong> {t('settings.portValidator.tipClosed').split('? ')[1]}</li>
                    <li>- <strong className="text-[var(--text-primary)]">{t('settings.portValidator.tipUnknown').split('?')[0]}?</strong> {t('settings.portValidator.tipUnknown').split('? ')[1]}</li>
                    <li>- <strong className="text-[var(--text-primary)]">{t('settings.portValidator.tipCgnat').split('?')[0]}?</strong> {t('settings.portValidator.tipCgnat').split('? ')[1]}</li>
                </ul>
            </div>
        </div>
    );
}
