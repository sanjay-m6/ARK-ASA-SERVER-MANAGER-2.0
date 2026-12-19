import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { invoke } from '@tauri-apps/api/core';
import { useTauriEvent } from '../../hooks/useTauriEvent';
import { Globe, Wifi, Terminal, AlertTriangle, Loader2, Copy, Check, Activity, Cpu, HelpCircle, GraduationCap } from 'lucide-react';
import { cn } from '../../utils/helpers';
import StatusBadge from '../ui/StatusBadge';
import { getEngineTheme } from '../../utils/gameTheme';

interface ServerStatusBarProps {
    serverId: number;
    serverType: 'ASA' | 'ASE';
}

interface VisibilityReport {
    status: string;
    availability: string;
    localIp: string;
    publicIp: string | null;
    queryPort: number;
    processRunning?: boolean;
    startupConfirmed?: boolean;
    rconReachable?: boolean;
    localQueryOk?: boolean;
    publicQueryOk?: boolean;
    externalListingStatus?: string;
    readinessStage?: string;
}

export const ServerStatusBar: React.FC<ServerStatusBarProps> = ({ serverId, serverType }) => {
    const { t } = useTranslation();
    const tokens = getEngineTheme(serverType);
    const [report, setReport] = useState<VisibilityReport | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [copiedType, setCopiedType] = useState<'lan' | 'wan' | null>(null);
    const [showGuide, setShowGuide] = useState(false);
    const inFlightRef = useRef(false);
    const mountedRef = useRef(true);

    const fetchStatus = useCallback(async () => {
        if (inFlightRef.current) return;
        inFlightRef.current = true;
        try {
            const res = await invoke<VisibilityReport>('get_server_visibility_status', {
                serverId,
                serverType,
            });
            if (!mountedRef.current) return;
            setReport(res);
            setError(null);
        } catch (err: any) {
            if (!mountedRef.current) return;
            console.error('Failed to query visibility status:', err);
            setError(String(err));
        } finally {
            inFlightRef.current = false;
            if (mountedRef.current) {
                setLoading(false);
            }
        }
    }, [serverId, serverType]);

    useEffect(() => {
        mountedRef.current = true;
        fetchStatus();
        const interval = setInterval(() => {
            if (document.visibilityState === 'visible') {
                fetchStatus();
            }
        }, 10000);
        return () => {
            mountedRef.current = false;
            clearInterval(interval);
        };
    }, [fetchStatus]);

    useTauriEvent<{ server_id: number; status: string; is_ase?: boolean; server_type?: string }>(
        'server-status-change',
        useCallback((payload) => {
            if (payload.server_type && payload.server_type !== serverType) return;
            if (payload.is_ase !== undefined && payload.is_ase !== (serverType === 'ASE')) return;
            if (payload.server_id === serverId) {
                fetchStatus();
            }
        }, [serverId, serverType, fetchStatus])
    );

    const handleCopy = async (text: string, type: 'lan' | 'wan') => {
        try {
            await navigator.clipboard.writeText(text);
            setCopiedType(type);
            setTimeout(() => setCopiedType(null), 2000);
        } catch (err) {
            console.error('Failed to copy to clipboard:', err);
        }
    };

    if (loading && !report) {
        return (
            <div className="w-full flex items-center justify-center bg-[var(--surface)] border border-[var(--border)] rounded-xl px-6 py-8 mt-4">
                <div className="flex flex-col items-center gap-2.5">
                    <Loader2 className={cn('w-6 h-6 animate-spin', tokens.accentText)} />
                    <span className="text-xs text-[var(--text-secondary)]">
                        {t('serverManager.statusBar.loading', 'Checking visibility diagnostics')}
                    </span>
                </div>
            </div>
        );
    }

    if (error && !report) {
        return (
            <div className="w-full flex flex-col sm:flex-row items-center justify-between bg-[var(--surface)] border border-rose-500/30 rounded-xl p-5 mt-4 gap-4">
                <div className="flex items-center gap-3">
                    <div className="w-9 h-9 bg-rose-500/12 rounded-[8px] border border-rose-500/25 flex items-center justify-center text-rose-500 dark:text-[#e5484d]">
                        <AlertTriangle className="w-4 h-4" strokeWidth={1.5} />
                    </div>
                    <div>
                        <h4 className="font-medium text-sm text-[var(--text-primary)]">{t('serverManager.statusBar.diagnosticsFailed', 'Diagnostics unavailable')}</h4>
                        <p className="text-xs text-rose-500 dark:text-[#e5484d] mt-0.5">{error}</p>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={fetchStatus}
                    className="px-4 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] rounded-[8px] font-medium border border-[var(--border)] transition-colors text-xs cursor-pointer shrink-0"
                >
                    {t('common.retry', 'Retry')}
                </button>
            </div>
        );
    }

    const currentStatus = report?.status || 'stopped';
    const currentAvailability = report?.availability || 'unavailable';

    const isProcessActive =
        report?.processRunning !== undefined
            ? report.processRunning
            : currentStatus !== 'stopped' && currentStatus !== 'uninstalled';
    const isPortBound =
        report?.localQueryOk === true ||
        report?.rconReachable === true ||
        report?.startupConfirmed === true ||
        currentAvailability === 'lan' ||
        currentAvailability === 'global';
    const isLanVisible =
        report?.localQueryOk !== undefined
            ? report.localQueryOk
            : currentAvailability === 'lan' || currentAvailability === 'global';
    const isWanVisible =
        report?.publicQueryOk !== undefined
            ? report.publicQueryOk
            : currentAvailability === 'global';

    const edgeColor =
        isWanVisible
            ? 'bg-emerald-500'
            : isLanVisible || report?.rconReachable
                ? 'bg-amber-500'
                : 'bg-[var(--border-hover)]';

    const lanStepText = isLanVisible
        ? t('serverManager.diagnostics.lanVisible', 'Responsive (A2S)')
        : report?.rconReachable
            ? t('serverManager.diagnostics.rconOnly', 'RCON open (A2S pending)')
            : isProcessActive
                ? t('serverManager.diagnostics.queryPending', 'Awaiting response')
                : t('serverManager.diagnostics.lanBlocked', 'No response');

    const wanStepText = isWanVisible
        ? t('serverManager.diagnostics.wanQueryOk', 'Public query OK (listing unconfirmed)')
        : isProcessActive
            ? t('serverManager.diagnostics.wanBlocked', 'Unconfirmed / filtered')
            : t('serverManager.diagnostics.unavailable', 'Unavailable');

    const diagnosticSteps = [
        {
            title: t('serverManager.diagnostics.process', 'Game process'),
            active: isProcessActive,
            text: isProcessActive ? t('serverManager.diagnostics.processRunning', 'Active PID') : t('serverManager.diagnostics.processInactive', 'Inactive'),
            icon: Cpu,
            tone: 'positive' as const,
        },
        {
            title: t('serverManager.diagnostics.port', 'UDP port binding'),
            active: isPortBound,
            text: report?.localQueryOk
                ? t('serverManager.diagnostics.portBound', 'Listening')
                : report?.rconReachable
                    ? t('serverManager.diagnostics.rconOpen', 'RCON open')
                    : report?.startupConfirmed
                        ? t('serverManager.diagnostics.initializing', 'Initializing')
                        : t('serverManager.diagnostics.portClosed', 'Closed'),
            icon: Terminal,
            tone: 'positive' as const,
        },
        {
            title: t('serverManager.diagnostics.lan', 'LAN reachability'),
            active: isLanVisible,
            text: lanStepText,
            icon: Wifi,
            tone: 'warning' as const,
        },
        {
            title: t('serverManager.diagnostics.wan', 'Global visibility'),
            active: isWanVisible,
            text: wanStepText,
            icon: Globe,
            tone: 'engine' as const,
        },
    ];

    return (
        <div className="@container w-full flex flex-col bg-[var(--surface)] border border-[var(--border)] rounded-xl mt-4 relative overflow-hidden">
            <div className={cn('absolute left-0 top-0 bottom-0 w-1', edgeColor)} aria-hidden="true" />

            {/* Header */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-4 pl-5 border-b border-[var(--border)] gap-3">
                <div className="flex items-center gap-3">
                    <Activity className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                    <div>
                        <span className="text-xs text-[var(--text-muted)] block">
                            {t('serverManager.statusBar.systemLabel', 'Network diagnostics')}
                        </span>
                        <div className="flex items-center gap-2 mt-0.5">
                            <span className="text-xs font-medium text-[var(--text-primary)]">
                                {t('serverManager.statusBar.visibility', 'Visibility').replace(/[\s:\u00a0]+$/, '')}:
                            </span>
                            <StatusBadge
                                status={currentStatus}
                                label={t(`serverManager.serverStatus.${currentStatus.toLowerCase()}`, currentStatus)}
                            />
                        </div>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        onClick={() => setShowGuide(!showGuide)}
                        className={cn(
                            'flex items-center gap-1.5 px-3 h-8 rounded-[8px] border text-xs font-medium transition-colors cursor-pointer',
                            showGuide
                                ? cn(tokens.accentSoftBg, tokens.accentBorder, tokens.accentText)
                                : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        )}
                    >
                        <HelpCircle className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>{showGuide ? t('serverManager.statusBar.hideTroubleshoot', 'Hide guide') : t('serverManager.statusBar.troubleshoot', 'Troubleshoot')}</span>
                    </button>

                    {report && (currentStatus === 'online' || currentStatus === 'starting') && (
                        <>
                            <div className="flex items-center bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] h-8 px-2.5 gap-2">
                                <span className="text-xs text-[var(--text-muted)]">{t('serverManager.statusBar.lanLabel', 'LAN')}</span>
                                <span className="text-xs font-mono tabular-nums text-[var(--text-primary)] select-text">
                                    {report.localIp}:{report.queryPort}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => handleCopy(`${report.localIp}:${report.queryPort}`, 'lan')}
                                    className="p-1 hover:bg-[var(--surface-hover)] rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                                    title={t('serverManager.statusBar.copyLan', 'Copy LAN address')}
                                >
                                    {copiedType === 'lan' ? <Check className="w-3.5 h-3.5 text-emerald-500" strokeWidth={1.5} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                </button>
                            </div>

                            {report.publicIp && (
                                <div className="flex items-center bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] h-8 px-2.5 gap-2">
                                    <span className="text-xs text-[var(--text-muted)]">{t('serverManager.statusBar.wanLabel', 'WAN')}</span>
                                    <span
                                        className={cn(
                                            'text-xs font-mono tabular-nums select-text',
                                            isWanVisible ? tokens.accentText : 'text-[var(--text-muted)] line-through'
                                        )}
                                    >
                                        {report.publicIp}:{report.queryPort}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => isWanVisible && handleCopy(`${report.publicIp}:${report.queryPort}`, 'wan')}
                                        disabled={!isWanVisible}
                                        className="p-1 hover:bg-[var(--surface-hover)] rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed transition-colors"
                                        title={isWanVisible ? t('serverManager.statusBar.copyWan', 'Copy WAN address') : t('serverManager.statusBar.wanUnavailable', 'Public IP queries blocked')}
                                    >
                                        {copiedType === 'wan' ? <Check className="w-3.5 h-3.5 text-emerald-500" strokeWidth={1.5} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                    </button>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>

            {/* Diagnostic Grid */}
            <div className="grid grid-cols-1 @[26rem]:grid-cols-2 @[52rem]:grid-cols-4 gap-3 p-4 pl-5">
                {diagnosticSteps.map((step) => {
                    const Icon = step.icon;
                    const activeBox =
                        step.tone === 'positive'
                            ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-[#4cc38a]'
                            : step.tone === 'warning'
                                ? 'bg-amber-500/10 border-amber-500/25 text-amber-600 dark:text-amber-400'
                                : cn(tokens.accentSoftBg, tokens.accentBorder, tokens.accentText);

                    return (
                        <div
                            key={step.title}
                            className="flex items-center gap-3 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[10px] p-3 min-w-0"
                        >
                            <div
                                className={cn(
                                    'w-9 h-9 rounded-[8px] border flex items-center justify-center shrink-0',
                                    step.active ? activeBox : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)]'
                                )}
                            >
                                <Icon className="w-4 h-4" strokeWidth={1.5} />
                            </div>
                            <div className="min-w-0 flex-1">
                                <div className="text-xs text-[var(--text-muted)] truncate">{step.title}</div>
                                <div className="text-xs font-medium text-[var(--text-primary)] mt-0.5 truncate">{step.text}</div>
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Guide */}
            {showGuide && (
                <div className="border-t border-[var(--border)] bg-[var(--bg-deep)] p-5 pl-6 space-y-4">
                    <div className="flex items-center gap-2">
                        <GraduationCap className={cn('w-4 h-4', tokens.accentText)} strokeWidth={1.5} />
                        <h4 className="font-medium text-sm text-[var(--text-primary)]">
                            {t('serverManager.statusBar.guide.title', 'Diagnostics guide')}
                        </h4>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] max-w-4xl leading-relaxed">
                        {t('serverManager.statusBar.guide.intro', 'Diagnostics run sequentially from local process startup through public query reachability.')}
                    </p>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[10px] p-4 space-y-2">
                            <div className="flex items-center gap-2 text-emerald-600 dark:text-[#4cc38a] text-xs font-medium">
                                <Cpu className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span>1. {t('serverManager.diagnostics.process', 'Game process')}</span>
                            </div>
                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                {t('serverManager.statusBar.guide.processDesc', 'Confirms whether the server executable is actively running on the host.')}
                            </p>
                            <div className="text-xs bg-[var(--bg-deep)] border border-[var(--border)] rounded-[6px] p-2.5 text-[var(--text-muted)]">
                                <span className="text-emerald-600 dark:text-[#4cc38a] font-medium">{t('serverManager.statusBar.guide.fix', 'Fix:')}</span>{' '}
                                {t('serverManager.statusBar.guide.processFix', 'Start the server instance from the control panel.')}
                            </div>
                        </div>

                        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[10px] p-4 space-y-2">
                            <div className="flex items-center gap-2 text-emerald-600 dark:text-[#4cc38a] text-xs font-medium">
                                <Terminal className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span>2. {t('serverManager.diagnostics.port', 'UDP port binding')}</span>
                            </div>
                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                {t('serverManager.statusBar.guide.portDesc', 'Checks whether the game/query UDP sockets are bound and listening.')}
                            </p>
                            <div className="text-xs bg-[var(--bg-deep)] border border-[var(--border)] rounded-[6px] p-2.5 text-[var(--text-muted)]">
                                <span className="text-emerald-600 dark:text-[#4cc38a] font-medium">{t('serverManager.statusBar.guide.fix', 'Fix:')}</span>{' '}
                                {serverType === 'ASE'
                                    ? t('serverManager.statusBar.guide.portFixAse', 'Check that no other server occupies the same game or query port (7777 / 27015).')
                                    : t('serverManager.statusBar.guide.portFixAsa', 'ASA needs 1-5 minutes to load maps and mods before binding port 7777. Check conflicts with netstat -ano | findstr :7777.')}
                            </div>
                        </div>

                        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[10px] p-4 space-y-2">
                            <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 text-xs font-medium">
                                <Wifi className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span>3. {t('serverManager.diagnostics.lan', 'LAN reachability')}</span>
                            </div>
                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                {t('serverManager.statusBar.guide.lanDesc', 'Queries localhost A2S responsiveness for local network joins.')}
                            </p>
                            <div className="text-xs bg-[var(--bg-deep)] border border-[var(--border)] rounded-[6px] p-2.5 text-[var(--text-muted)]">
                                <span className="text-amber-600 dark:text-amber-400 font-medium">{t('serverManager.statusBar.guide.fix', 'Fix:')}</span>{' '}
                                {t('serverManager.statusBar.guide.lanFix', 'Allow the server binary through Windows Firewall for inbound UDP/TCP traffic.')}
                            </div>
                        </div>

                        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[10px] p-4 space-y-2">
                            <div className={cn('flex items-center gap-2 text-xs font-medium', tokens.accentText)}>
                                <Globe className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span>4. {t('serverManager.diagnostics.wan', 'Global visibility')}</span>
                            </div>
                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                {t('serverManager.statusBar.guide.wanDesc', 'Tests public reachability from external nodes.')}{' '}
                                {t('serverManager.statusBar.guide.wanNote', 'Routers without NAT loopback may report filtered locally even when public players can join.')}
                            </p>
                            <div className="text-xs bg-[var(--bg-deep)] border border-[var(--border)] rounded-[6px] p-2.5 text-[var(--text-muted)]">
                                <span className={cn('font-medium', tokens.accentText)}>{t('serverManager.statusBar.guide.fix', 'Fix:')}</span>{' '}
                                {serverType === 'ASE'
                                    ? t('serverManager.statusBar.guide.wanFixAse', 'Forward Game Port (7777 UDP), Raw Port (7778 UDP), and Query Port (27015 UDP).')
                                    : t('serverManager.statusBar.guide.wanFixAsa', 'Forward Game Port (7777 UDP) on your router. Behind CGNAT, use a tunnel such as playit.gg.')}
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default ServerStatusBar;
