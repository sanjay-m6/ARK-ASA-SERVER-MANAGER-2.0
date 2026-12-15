import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Send,
    Search,
    Download,
    Pause,
    Play,
    Trash2,
    Terminal,
    Users,
    Save,
    Radio,
    AlertTriangle,
    Info,
    Bug,
    RefreshCw,
    Copy,
    Check,
    WrapText,
    Server,
    Sun,
    Activity,
    X,
    Layers,
    Clock,
    ChevronDown,
    ChevronUp,
    ShieldAlert
} from 'lucide-react';
import { cn } from '../utils/helpers';
import { useServerStore } from '../stores/serverStore';
import { getAllServers, getServerLogs } from '../utils/tauri';
import { useTauriEvent } from '../hooks/useTauriEvent';
import { invoke } from '@tauri-apps/api/core';
import toast from 'react-hot-toast';
import { PageHeader } from '../components/ui/PageHeader';
import { StatusBadge } from '../components/ui/StatusBadge';

interface LogEntry {
    timestamp: string;
    level: 'info' | 'warning' | 'error' | 'debug' | 'cfcore' | 'rcon';
    source?: string;
    message: string;
    raw: string;
}

interface ServerLogEvent {
    server_id: number;
    line: string;
    is_stderr: boolean;
}

interface RconResponse {
    command: string;
    response: string;
    success: boolean;
    timestamp: string;
}

const QUICK_COMMANDS = [
    { labelKey: 'logs.quickCommands.saveWorld', label: 'Save world', command: 'SaveWorld', icon: Save },
    { labelKey: 'logs.quickCommands.listPlayers', label: 'List players', command: 'ListPlayers', icon: Users },
    { labelKey: 'logs.quickCommands.broadcast', label: 'Broadcast', command: 'Broadcast Server announcement here...', icon: Radio },
    { labelKey: 'logs.quickCommands.destroyDinos', label: 'Destroy wild dinos', command: 'DestroyWildDinos', icon: RefreshCw },
    { labelKey: 'logs.quickCommands.setDay', label: 'Set day (12:00)', command: 'SetTimeOfDay 12:00', icon: Sun },
    { labelKey: 'logs.quickCommands.doExit', label: 'Save & exit', command: 'DoExit', icon: ShieldAlert },
];

function parseLogLevel(line: string): 'info' | 'warning' | 'error' | 'debug' | 'cfcore' | 'rcon' {
    const lowerLine = line.toLowerCase();
    if (lowerLine.startsWith('[rcon]') || lowerLine.includes('rcon:')) {
        return 'rcon';
    }
    if (lowerLine.includes('error') || lowerLine.includes('failed') || lowerLine.includes('exception') || lowerLine.includes('fatal') || lowerLine.includes('crash')) {
        return 'error';
    }
    if (lowerLine.includes('warning') || lowerLine.includes('warn') || lowerLine.includes('not found') || lowerLine.includes('missing')) {
        return 'warning';
    }
    if (lowerLine.includes('cfcore') || lowerLine.includes('curseforge') || lowerLine.includes('mod')) {
        return 'cfcore';
    }
    if (lowerLine.includes('debug') || lowerLine.includes('verbose') || lowerLine.includes('trace')) {
        return 'debug';
    }
    return 'info';
}

function parseSource(line: string): string | undefined {
    const match = line.match(/\[([A-Za-z0-9_.-]+)\]/g);
    if (match && match.length > 0) {
        for (const token of match) {
            const inner = token.replace(/[[\]]/g, '');
            if (!['INFO', 'WARN', 'WARNING', 'ERROR', 'DEBUG', 'CFCORE'].includes(inner.toUpperCase()) && isNaN(Number(inner))) {
                return inner;
            }
        }
    }
    return undefined;
}

function parseTimestamp(line: string): string {
    const match = line.match(/\[(\d{4})\.(\d{2})\.(\d{2})-(\d{2})\.(\d{2})\.(\d{2}):\d{3}\]/);
    if (match) {
        const [, , month, day, hour, min, sec] = match;
        return `${month}/${day} ${hour}:${min}:${sec}`;
    }
    const timeMatch = line.match(/\[(\d{2}\/\d{2},\s*\d{2}:\d{2}:\d{2})\]/);
    if (timeMatch) {
        return timeMatch[1];
    }
    const d = new Date();
    return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export default function LogsConsole() {
    const { t } = useTranslation();
    const { servers, setServers, activeServer } = useServerStore();
    const [selectedServerId, setSelectedServerId] = useState<number | null>(() => activeServer?.id || null);
    const [logs, setLogs] = useState<LogEntry[]>([]);
    const [command, setCommand] = useState('');
    const [commandHistory, setCommandHistory] = useState<string[]>([]);
    const [historyIndex, setHistoryIndex] = useState(-1);
    const [searchQuery, setSearchQuery] = useState('');
    const [activeFilters, setActiveFilters] = useState<Set<string>>(new Set(['info', 'warning', 'error', 'cfcore', 'debug', 'rcon']));
    const [autoScroll, setAutoScroll] = useState(true);
    const [wordWrap, setWordWrap] = useState(true);
    const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
    const [copiedAll, setCopiedAll] = useState(false);
    const [isRconExpanded, setIsRconExpanded] = useState(true);
    const [latestRcon, setLatestRcon] = useState<RconResponse | null>(null);
    const [isExecutingRcon, setIsExecutingRcon] = useState(false);
    const logContainerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        getAllServers().then(setServers).catch(console.error);
    }, [setServers]);

    useEffect(() => {
        if (activeServer) {
            setSelectedServerId(activeServer.id);
            setLogs([]);
        }
    }, [activeServer]);

    const serversRef = useRef(servers);
    useEffect(() => { serversRef.current = servers; }, [servers]);

    const selectedServer = useMemo(() => {
        return servers.find(s => s.id === selectedServerId) || activeServer || null;
    }, [servers, selectedServerId, activeServer]);

    useTauriEvent<ServerLogEvent>(
        'server_log',
        useCallback((payload) => {
            if (payload.server_id === selectedServerId) {
                const line = payload.line;
                const entry: LogEntry = {
                    timestamp: parseTimestamp(line),
                    level: parseLogLevel(line),
                    source: parseSource(line),
                    message: line.replace(/\[\d{4}\.\d{2}\.\d{2}-\d{2}\.\d{2}\.\d{2}:\d{3}\]\[\s*\d+\]/, '').trim(),
                    raw: line,
                };
                setLogs(prev => [...prev, entry].slice(-2500));
            }
        }, [selectedServerId]),
        Boolean(selectedServerId)
    );

    useEffect(() => {
        let cancelled = false;

        if (selectedServerId) {
            setLogs([]);
            const server = serversRef.current.find(s => s.id === selectedServerId);
            if (server) {
                getServerLogs(selectedServerId, server.installPath)
                    .then(history => {
                        if (cancelled) return;
                        const entries: LogEntry[] = history.map((h: any) => {
                            const line = h.line;
                            return {
                                timestamp: parseTimestamp(line),
                                level: parseLogLevel(line),
                                source: parseSource(line),
                                message: line.replace(/\[\d{4}\.\d{2}\.\d{2}-\d{2}\.\d{2}\.\d{2}:\d{3}\]\[\s*\d+\]/, '').trim(),
                                raw: line,
                            };
                        });
                        setLogs(prev => {
                            const existingRaws = new Set(prev.map(p => p.raw));
                            const uniqueHistory = entries.filter(e => !existingRaws.has(e.raw));
                            return [...uniqueHistory, ...prev].slice(-2500);
                        });
                    })
                    .catch(console.error);
            }
        }

        return () => { cancelled = true; };
    }, [selectedServerId]);

    useEffect(() => {
        if (autoScroll && logContainerRef.current) {
            logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
        }
    }, [logs, autoScroll]);

    const filteredLogs = useMemo(() => {
        return logs.filter(log => {
            if (!activeFilters.has(log.level)) return false;
            if (searchQuery.trim()) {
                const query = searchQuery.toLowerCase();
                return log.raw.toLowerCase().includes(query) || log.message.toLowerCase().includes(query);
            }
            return true;
        });
    }, [logs, activeFilters, searchQuery]);

    const logStats = useMemo(() => ({
        total: logs.length,
        info: logs.filter(l => l.level === 'info').length,
        warning: logs.filter(l => l.level === 'warning').length,
        error: logs.filter(l => l.level === 'error').length,
        cfcore: logs.filter(l => l.level === 'cfcore').length,
        rcon: logs.filter(l => l.level === 'rcon').length,
    }), [logs]);

    const toggleFilter = (level: string) => {
        setActiveFilters(prev => {
            const next = new Set(prev);
            if (next.has(level)) {
                if (next.size > 1) next.delete(level);
            } else {
                next.add(level);
            }
            return next;
        });
    };

    const handleCopyLine = (text: string, index: number) => {
        navigator.clipboard.writeText(text);
        setCopiedIndex(index);
        setTimeout(() => setCopiedIndex(null), 1500);
        toast.success(t('logs.lineCopied', 'Copied line'), { id: 'copy-line' });
    };

    const handleCopyAll = () => {
        if (filteredLogs.length === 0) return;
        const fullContent = filteredLogs.map(l => l.raw).join('\n');
        navigator.clipboard.writeText(fullContent);
        setCopiedAll(true);
        setTimeout(() => setCopiedAll(false), 2000);
        toast.success(t('logs.allCopied', 'Copied {{count}} log entries', { count: filteredLogs.length }), { id: 'copy-all' });
    };

    const handleSendCommand = async (cmdToSend?: string) => {
        const finalCmd = (cmdToSend || command).trim();
        if (!finalCmd || !selectedServerId) return;

        setIsExecutingRcon(true);
        const execTime = new Date().toLocaleTimeString();

        try {
            const response = await invoke<{ success: boolean; message: string }>('rcon_send_command', {
                serverId: selectedServerId,
                command: finalCmd,
            });

            setCommandHistory(prev => [finalCmd, ...prev.filter(c => c !== finalCmd)].slice(0, 50));
            setHistoryIndex(-1);

            const rconResult: RconResponse = {
                command: finalCmd,
                response: response.message || (response.success ? t('logs.commandExecuted', 'Command executed') : t('logs.executionFailedNoOutput', 'Execution failed with no output')),
                success: response.success,
                timestamp: execTime,
            };
            setLatestRcon(rconResult);

            setLogs(prev => [
                ...prev,
                {
                    timestamp: execTime,
                    level: 'rcon',
                    source: 'RCON',
                    message: `> ${finalCmd}`,
                    raw: `[RCON] > ${finalCmd}`,
                },
                {
                    timestamp: execTime,
                    level: response.success ? 'info' : 'error',
                    source: 'RCON',
                    message: response.message || (response.success ? t('common.success', 'Success') : t('logs.failed', 'Failed')),
                    raw: `[RCON Response] ${response.message}`,
                }
            ]);

            if (!cmdToSend) setCommand('');
            if (response.success) {
                toast.success(t('logs.commandSuccess', 'RCON: {{cmd}} executed', { cmd: finalCmd }));
            } else {
                toast.error(t('logs.commandFailed', 'RCON error: {{msg}}', { msg: response.message }));
            }
        } catch (error) {
            const errorMsg = String(error);
            setLatestRcon({
                command: finalCmd,
                response: errorMsg,
                success: false,
                timestamp: execTime,
            });
            toast.error(t('logs.rconError', 'RCON connection error: {{error}}', { error: errorMsg }));
        } finally {
            setIsExecutingRcon(false);
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            handleSendCommand();
        } else if (e.key === 'ArrowUp' && commandHistory.length > 0) {
            e.preventDefault();
            const newIndex = Math.min(historyIndex + 1, commandHistory.length - 1);
            setHistoryIndex(newIndex);
            setCommand(commandHistory[newIndex]);
        } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            const newIndex = Math.max(historyIndex - 1, -1);
            setHistoryIndex(newIndex);
            setCommand(newIndex === -1 ? '' : commandHistory[newIndex]);
        }
    };

    const exportLogs = () => {
        if (logs.length === 0) {
            toast.error(t('logs.noLogsToExport', 'No logs available to export'));
            return;
        }
        const content = logs.map(l => l.raw).join('\n');
        const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        const serverName = selectedServer?.name ? selectedServer.name.replace(/[^a-z0-9_-]/gi, '_') : 'server';
        a.download = `${serverName}_logs_${new Date().toISOString().replace(/[:.]/g, '-')}.log`;
        a.click();
        URL.revokeObjectURL(url);
        toast.success(t('logs.exportSuccess', 'Server log file downloaded'));
    };

    const isServerOnline = selectedServer?.status === 'running' || selectedServer?.status === 'online';

    return (
        <div className="space-y-4 h-full flex flex-col max-w-[1600px] mx-auto pb-2">
            <PageHeader
                title={t('logs.title', 'Logs & RCON console')}
                subtitle={t('logs.realTimeLogs', 'Real-time Unreal Engine 5 log output and direct RCON terminal')}
                icon={Terminal}
                engine="ASA"
                meta={
                    <span className={cn(
                        'flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border',
                        autoScroll
                            ? 'bg-[#30a46c]/15 text-[#4cc38a] border-[#30a46c]/30'
                            : 'bg-[#e5933a]/15 text-[#e5933a] border-[#e5933a]/30'
                    )}>
                        <Activity className="w-3 h-3" strokeWidth={1.5} />
                        {autoScroll ? t('logs.liveStreaming', 'Streaming') : t('logs.streamPaused', 'Paused')}
                    </span>
                }
                actions={
                    <div className="flex items-center gap-2.5 flex-wrap">
                        {servers.length > 1 && (
                            <div className="relative min-w-[200px]">
                                <select
                                    value={selectedServerId || ''}
                                    onChange={(e) => setSelectedServerId(Number(e.target.value))}
                                    className="w-full pl-3 pr-8 h-9 bg-[var(--surface)] border border-[var(--border)] rounded-lg text-xs font-medium text-[var(--text-primary)] appearance-none focus:outline-none focus:border-sky-500 cursor-pointer"
                                >
                                    {servers.map(s => (
                                        <option key={s.id} value={s.id}>
                                            {s.name} ({s.config?.mapName || t('logs.map', 'Map')} - {t('logs.portLabel', { defaultValue: 'Port {{port}}', port: s.ports?.gamePort || '7777' })})
                                        </option>
                                    ))}
                                </select>
                                <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--text-muted)] pointer-events-none" strokeWidth={1.5} />
                            </div>
                        )}

                        {selectedServer && (
                            <div className="flex items-center gap-2 px-3 h-9 bg-[var(--surface)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-primary)]">
                                <Server className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                                <span className="font-medium truncate max-w-[140px]">{selectedServer.name}</span>
                                <StatusBadge status={selectedServer.status} />
                            </div>
                        )}
                    </div>
                }
            />

            {/* Smart Toolbar */}
            <div className="bg-[var(--surface)] p-3 rounded-xl flex flex-wrap items-center justify-between gap-3 border border-[var(--border)]">
                {/* Search Bar */}
                <div className="relative flex-1 min-w-[200px] max-w-sm">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                    <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder={t('logs.searchLogs', 'Search logs...')}
                        className="w-full pl-9 pr-8 h-9 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] text-xs font-mono placeholder:text-[var(--text-muted)] focus:outline-none focus:border-sky-500/60"
                    />
                    {searchQuery && (
                        <button
                            type="button"
                            onClick={() => setSearchQuery('')}
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                    )}
                </div>

                {/* Filter Pills */}
                <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                        type="button"
                        onClick={() => toggleFilter('info')}
                        className={cn(
                            'flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-xs font-medium transition-colors border shrink-0 cursor-pointer select-none tabular-nums',
                            activeFilters.has('info')
                                ? 'bg-sky-500/15 text-sky-400 border-sky-500/35'
                                : 'bg-[var(--bg-deep)] text-[var(--text-muted)] border-[var(--border)] hover:text-[var(--text-primary)]'
                        )}
                    >
                        <Info className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                        <span>{t('logs.levels.info', 'Info')}</span>
                        <span className="px-1.5 py-0.5 bg-sky-500/15 rounded text-[11px] font-mono leading-none">{logStats.info}</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => toggleFilter('warning')}
                        className={cn(
                            'flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-xs font-medium transition-colors border shrink-0 cursor-pointer select-none tabular-nums',
                            activeFilters.has('warning')
                                ? 'bg-[#e5933a]/15 text-[#e5933a] border-[#e5933a]/35'
                                : 'bg-[var(--bg-deep)] text-[var(--text-muted)] border-[var(--border)] hover:text-[var(--text-primary)]'
                        )}
                    >
                        <AlertTriangle className="w-3.5 h-3.5 text-[#e5933a]" strokeWidth={1.5} />
                        <span>{t('logs.filterWarn', 'Warn')}</span>
                        <span className="px-1.5 py-0.5 bg-[#e5933a]/15 rounded text-[11px] font-mono leading-none">{logStats.warning}</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => toggleFilter('error')}
                        className={cn(
                            'flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-xs font-medium transition-colors border shrink-0 cursor-pointer select-none tabular-nums',
                            activeFilters.has('error')
                                ? 'bg-red-500/15 text-red-400 border-red-500/35'
                                : 'bg-[var(--bg-deep)] text-[var(--text-muted)] border-[var(--border)] hover:text-[var(--text-primary)]'
                        )}
                    >
                        <Bug className="w-3.5 h-3.5 text-red-400" strokeWidth={1.5} />
                        <span>{t('logs.levels.error', 'Error')}</span>
                        <span className="px-1.5 py-0.5 bg-red-500/15 rounded text-[11px] font-mono leading-none">{logStats.error}</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => toggleFilter('cfcore')}
                        className={cn(
                            'flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-xs font-medium transition-colors border shrink-0 cursor-pointer select-none tabular-nums',
                            activeFilters.has('cfcore')
                                ? 'bg-sky-500/15 text-sky-400 border-sky-500/35'
                                : 'bg-[var(--bg-deep)] text-[var(--text-muted)] border-[var(--border)] hover:text-[var(--text-primary)]'
                        )}
                    >
                        <Layers className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                        <span>{t('logs.filterMods', 'Mods')}</span>
                        <span className="px-1.5 py-0.5 bg-sky-500/15 rounded text-[11px] font-mono leading-none">{logStats.cfcore}</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => toggleFilter('rcon')}
                        className={cn(
                            'flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-xs font-medium transition-colors border shrink-0 cursor-pointer select-none tabular-nums',
                            activeFilters.has('rcon')
                                ? 'bg-[#30a46c]/15 text-[#4cc38a] border-[#30a46c]/35'
                                : 'bg-[var(--bg-deep)] text-[var(--text-muted)] border-[var(--border)] hover:text-[var(--text-primary)]'
                        )}
                    >
                        <Terminal className="w-3.5 h-3.5 text-[#4cc38a]" strokeWidth={1.5} />
                        <span>RCON</span>
                        <span className="px-1.5 py-0.5 bg-[#30a46c]/15 rounded text-[11px] font-mono leading-none">{logStats.rcon}</span>
                    </button>
                </div>

                {/* Console Actions */}
                <div className="flex items-center gap-1.5 shrink-0">
                    <button
                        type="button"
                        onClick={() => setWordWrap(!wordWrap)}
                        className={cn(
                            'px-2.5 h-8 rounded-lg transition-colors border text-xs font-medium flex items-center gap-1.5 cursor-pointer select-none',
                            wordWrap
                                ? 'bg-[var(--surface-hover)] text-[var(--text-primary)] border-[var(--border-hover)]'
                                : 'bg-[var(--bg-deep)] text-[var(--text-secondary)] border-[var(--border)] hover:text-[var(--text-primary)]'
                        )}
                        title={wordWrap ? t('logs.disableWordWrap', 'Disable word wrap') : t('logs.enableWordWrap', 'Enable word wrap')}
                    >
                        <WrapText className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>{wordWrap ? t('logs.wrap', 'Wrap') : t('logs.noWrap', 'No wrap')}</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => setAutoScroll(!autoScroll)}
                        className={cn(
                            'px-2.5 h-8 rounded-lg transition-colors border text-xs font-medium flex items-center gap-1.5 cursor-pointer select-none',
                            autoScroll
                                ? 'bg-[#30a46c]/15 text-[#4cc38a] border-[#30a46c]/35'
                                : 'bg-[#e5933a]/15 text-[#e5933a] border-[#e5933a]/35'
                        )}
                        title={autoScroll ? t('logs.pauseAutoScroll', 'Pause auto-scroll') : t('logs.resumeAutoScroll', 'Resume auto-scroll')}
                    >
                        {autoScroll ? <Pause className="w-3.5 h-3.5" strokeWidth={1.5} /> : <Play className="w-3.5 h-3.5" strokeWidth={1.5} />}
                        <span>{autoScroll ? t('logs.autoScrollShort', 'Auto-scroll') : t('logs.paused', 'Paused')}</span>
                    </button>

                    <button
                        type="button"
                        onClick={handleCopyAll}
                        className="px-2.5 h-8 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-lg transition-colors text-xs font-medium flex items-center gap-1.5 cursor-pointer select-none"
                        title={t('logs.copyAllLogs', 'Copy all logs')}
                    >
                        {copiedAll ? <Check className="w-3.5 h-3.5 text-[#4cc38a]" strokeWidth={1.5} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />}
                        <span>{copiedAll ? t('logs.copiedShort', 'Copied') : t('common.copy', 'Copy')}</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => {
                            setLogs([]);
                            toast.success(t('logs.cleared', 'Console cleared'));
                        }}
                        className="p-2 bg-[var(--bg-deep)] hover:bg-red-500/15 text-[var(--text-muted)] hover:text-red-400 border border-[var(--border)] hover:border-red-500/30 rounded-lg transition-colors text-xs cursor-pointer select-none"
                        title={t('logs.clearLogs', 'Clear logs')}
                    >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>

                    <button
                        type="button"
                        onClick={exportLogs}
                        className="px-2.5 h-8 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-sky-400 border border-[var(--border)] rounded-lg transition-colors text-xs font-medium flex items-center gap-1.5 cursor-pointer select-none"
                        title={t('logs.exportLogs', 'Download log file')}
                    >
                        <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>{t('logs.export', 'Export')}</span>
                    </button>
                </div>
            </div>

            {/* Log Stream Terminal */}
            <div className="flex-1 flex flex-col min-h-[380px] bg-[#0f0f10] border border-[var(--border)] rounded-xl overflow-hidden relative font-mono">
                <div className="px-4 py-2 bg-[var(--bg-deep)] border-b border-[var(--border)] flex items-center justify-between text-xs text-[var(--text-secondary)] select-none">
                    <div className="flex items-center gap-2">
                        <Terminal className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                        <span className="font-semibold text-[var(--text-primary)]">ShooterGame.log</span>
                        <span className="text-[var(--text-muted)]">•</span>
                        <span className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums">
                            {filteredLogs.length} / {logs.length} {t('logs.entries', 'entries')}
                        </span>
                    </div>

                    <div className="flex items-center gap-3 text-[11px]">
                        {searchQuery && (
                            <span className="text-[#e5933a] bg-[#e5933a]/15 px-2 py-0.5 rounded border border-[#e5933a]/30 font-mono tabular-nums">
                                {t('logs.matches', { defaultValue: '{{count}} matches', count: filteredLogs.length })}
                            </span>
                        )}
                        <span className="text-[var(--text-muted)] flex items-center gap-1 tabular-nums">
                            <Clock className="w-3 h-3" strokeWidth={1.5} />
                            {new Date().toLocaleTimeString()}
                        </span>
                    </div>
                </div>

                {/* Log Lines Container */}
                <div
                    ref={logContainerRef}
                    className="flex-1 p-3 sm:p-4 overflow-y-auto space-y-0.5 text-xs leading-relaxed custom-scrollbar"
                >
                    {filteredLogs.length === 0 ? (
                        <div className="flex flex-col items-center justify-center h-full py-16 text-center text-[var(--text-muted)] select-none font-sans">
                            <div className="p-3 bg-[var(--surface)] rounded-xl border border-[var(--border)] mb-3">
                                <Terminal className="w-8 h-8 text-[var(--text-muted)]" strokeWidth={1.5} />
                            </div>
                            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                                {searchQuery ? t('logs.noSearchResults', 'No logs matching query') : t('logs.waitingForLogs', 'Awaiting server output')}
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] max-w-md mt-1">
                                {searchQuery
                                    ? t('logs.clearQueryHint', 'Try adjusting search keywords or active log level filters.')
                                    : t('logs.startServerHint', 'Logs stream here once the server starts and writes to ShooterGame.log.')}
                            </p>
                        </div>
                    ) : (
                        filteredLogs.map((log, index) => {
                            const isSearchMatch = searchQuery && log.raw.toLowerCase().includes(searchQuery.toLowerCase());

                            return (
                                <div
                                    key={index}
                                    className={cn(
                                        'group flex items-start gap-2 py-0.5 px-2 rounded hover:bg-white/[0.03] transition-colors relative',
                                        wordWrap ? 'break-words whitespace-pre-wrap' : 'whitespace-pre overflow-x-auto',
                                        log.level === 'error' && 'bg-red-500/5 text-red-300',
                                        log.level === 'warning' && 'bg-amber-500/5 text-amber-200',
                                        log.level === 'cfcore' && 'bg-sky-500/5 text-sky-200',
                                        log.level === 'rcon' && 'bg-[#30a46c]/5 text-[#4cc38a]',
                                        isSearchMatch && 'ring-1 ring-amber-500/40 bg-amber-500/10'
                                    )}
                                >
                                    <span className="text-slate-600 select-none text-[11px] w-7 shrink-0 text-right font-mono tabular-nums opacity-60 group-hover:opacity-100">
                                        {index + 1}
                                    </span>

                                    <span className="text-slate-500 text-[11px] shrink-0 select-none font-mono tabular-nums">
                                        [{log.timestamp}]
                                    </span>

                                    <span className={cn(
                                        'font-semibold text-[10px] px-1.5 py-0.5 rounded shrink-0 uppercase select-none',
                                        log.level === 'info' && 'bg-sky-500/15 text-sky-400',
                                        log.level === 'warning' && 'bg-[#e5933a]/15 text-[#e5933a]',
                                        log.level === 'error' && 'bg-red-500/20 text-red-400',
                                        log.level === 'cfcore' && 'bg-sky-500/15 text-sky-400',
                                        log.level === 'debug' && 'bg-white/5 text-slate-400',
                                        log.level === 'rcon' && 'bg-[#30a46c]/15 text-[#4cc38a]'
                                    )}>
                                        {log.level}
                                    </span>

                                    {log.source && (
                                        <span className="text-slate-400 bg-white/5 px-1.5 py-0.5 rounded text-[11px] border border-white/10 shrink-0 select-none">
                                            [{log.source}]
                                        </span>
                                    )}

                                    <span className={cn(
                                        'flex-1 font-mono',
                                        log.level === 'info' && 'text-slate-200',
                                        log.level === 'warning' && 'text-amber-200',
                                        log.level === 'error' && 'text-red-300 font-medium',
                                        log.level === 'cfcore' && 'text-sky-200',
                                        log.level === 'debug' && 'text-slate-400',
                                        log.level === 'rcon' && 'text-[#4cc38a]'
                                    )}>
                                        {log.message}
                                    </span>

                                    <button
                                        type="button"
                                        onClick={() => handleCopyLine(log.raw, index)}
                                        className="opacity-0 group-hover:opacity-100 p-1 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded transition-opacity shrink-0 select-none cursor-pointer"
                                        title={t('logs.copyThisLine', 'Copy line')}
                                    >
                                        {copiedIndex === index ? <Check className="w-3 h-3 text-[#4cc38a]" strokeWidth={1.5} /> : <Copy className="w-3 h-3" strokeWidth={1.5} />}
                                    </button>
                                </div>
                            );
                        })
                    )}
                </div>
            </div>

            {/* RCON Console & Command Suite */}
            <div className="bg-[var(--surface)] rounded-xl border border-[var(--border)] overflow-hidden">
                <div
                    onClick={() => setIsRconExpanded(!isRconExpanded)}
                    className="px-4 py-3 bg-[var(--bg-deep)] border-b border-[var(--border)] flex items-center justify-between cursor-pointer select-none hover:bg-[var(--surface-hover)]/40 transition-colors"
                >
                    <div className="flex items-center gap-2.5">
                        <div className="p-1.5 bg-[var(--surface)] border border-[var(--border)] rounded-md text-[#4cc38a]">
                            <Terminal className="w-4 h-4" strokeWidth={1.5} />
                        </div>
                        <span className="font-semibold text-xs text-[var(--text-primary)]">{t('logs.rconSuite', 'RCON admin terminal')}</span>
                        {selectedServer && (
                            <span className="text-xs text-[var(--text-secondary)] flex items-center gap-1.5 ml-2 font-mono tabular-nums">
                                <span className={cn('w-2 h-2 rounded-full', isServerOnline ? 'bg-[#30a46c]' : 'bg-[var(--text-muted)]')} />
                                <span>{selectedServer.name} ({t('logs.portLabel', { defaultValue: 'Port {{port}}', port: selectedServer.ports?.rconPort || '27020' })})</span>
                            </span>
                        )}
                    </div>

                    <div className="flex items-center gap-2">
                        {isExecutingRcon && (
                            <span className="text-xs text-[#4cc38a] flex items-center gap-1">
                                <RefreshCw className="w-3 h-3 animate-spin" strokeWidth={1.5} />
                                {t('logs.executing', 'Executing...')}
                            </span>
                        )}
                        <span className="p-1 text-[var(--text-muted)]">
                            {isRconExpanded ? <ChevronUp className="w-4 h-4" strokeWidth={1.5} /> : <ChevronDown className="w-4 h-4" strokeWidth={1.5} />}
                        </span>
                    </div>
                </div>

                {isRconExpanded && (
                    <div className="p-3 sm:p-4 space-y-3">
                        {/* Quick Command Chips */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-medium text-[var(--text-muted)] mr-1 select-none flex items-center gap-1">
                                <Radio className="w-3 h-3 text-sky-400" strokeWidth={1.5} />
                                {t('logs.quickActions', 'Quick actions:')}
                            </span>
                            {QUICK_COMMANDS.map((cmd) => (
                                <button
                                    type="button"
                                    key={cmd.command}
                                    onClick={() => {
                                        if (cmd.command.includes('...')) {
                                            setCommand('Broadcast ');
                                        } else {
                                            handleSendCommand(cmd.command);
                                        }
                                    }}
                                    disabled={!isServerOnline || isExecutingRcon}
                                    className="flex items-center gap-1.5 px-2.5 h-8 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] hover:border-sky-500/40 text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-medium rounded-md transition-colors border border-[var(--border)] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                                >
                                    <cmd.icon className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    <span>{t(cmd.labelKey, cmd.label)}</span>
                                </button>
                            ))}
                        </div>

                        {/* Latest Response Card */}
                        {latestRcon && (
                            <div className={cn(
                                'p-2.5 rounded-lg border text-xs font-mono flex items-start gap-2',
                                latestRcon.success
                                    ? 'bg-[#30a46c]/10 border-[#30a46c]/30 text-[#4cc38a]'
                                    : 'bg-red-500/10 border-red-500/30 text-red-400'
                            )}>
                                <span className="font-semibold shrink-0 tabular-nums">[{latestRcon.timestamp}] &gt; {latestRcon.command}:</span>
                                <span className="flex-1 select-text">{latestRcon.response}</span>
                                <button type="button" onClick={() => setLatestRcon(null)} className="text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer">
                                    <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                                </button>
                            </div>
                        )}

                        {/* Command Input Dock */}
                        <div className="flex items-center gap-2">
                            <div className="relative flex-1">
                                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-[#4cc38a] font-semibold select-none text-xs">
                                    &gt;_
                                </span>
                                <input
                                    type="text"
                                    value={command}
                                    onChange={(e) => setCommand(e.target.value)}
                                    onKeyDown={handleKeyDown}
                                    placeholder={isServerOnline ? t('logs.enterCommandPlaceholder', 'Enter RCON command... (Up/Down for history, Enter to send)') : t('logs.serverOfflinePlaceholder', 'Server must be running to send RCON commands')}
                                    disabled={!isServerOnline || isExecutingRcon}
                                    className="w-full pl-10 pr-4 h-10 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] font-mono text-xs placeholder:text-[var(--text-muted)] focus:outline-none focus:border-sky-500 disabled:opacity-50 disabled:cursor-not-allowed"
                                />
                            </div>

                            <button
                                type="button"
                                onClick={() => handleSendCommand()}
                                disabled={!command.trim() || !isServerOnline || isExecutingRcon}
                                className="flex items-center gap-2 px-4 h-10 bg-[#30a46c] hover:bg-[#38b87b] disabled:bg-[var(--bg-deep)] disabled:text-[var(--text-muted)] disabled:border disabled:border-[var(--border)] disabled:cursor-not-allowed text-slate-950 rounded-lg transition-colors font-semibold text-xs shrink-0 cursor-pointer"
                            >
                                <Send className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span>{t('logs.send', 'Send')}</span>
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
