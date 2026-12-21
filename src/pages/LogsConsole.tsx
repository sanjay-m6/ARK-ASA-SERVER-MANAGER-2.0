import React, { useState, useEffect, useMemo } from 'react';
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
    RefreshCw,
    Copy,
    Check,
    WrapText,
    Server,
    Sun,
    X,
    Clock,
    ChevronDown,
    ChevronUp,
    ShieldAlert,
} from 'lucide-react';
import { cn } from '../utils/helpers';
import { useServerStore } from '../stores/serverStore';
import { useConsoleLogs } from '../hooks/useConsoleLogs';
import { VirtualLogRows } from '../components/ui/VirtualLogRows';
import type { Server as Profile } from '../types';
import { invoke } from '@tauri-apps/api/core';
import toast from 'react-hot-toast';
import { PageHeader } from '../components/ui/PageHeader';
import { StatusBadge } from '../components/ui/StatusBadge';

type LogLevel = 'info' | 'warning' | 'error' | 'debug' | 'cfcore' | 'rcon';

interface LogEntry {
    timestamp: string;
    level: LogLevel;
    source?: string;
    message: string;
    raw: string;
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

const LEVEL_LABEL: Record<LogLevel, string> = {
    info: 'info',
    warning: 'warn',
    error: 'error',
    debug: 'debug',
    cfcore: 'mods',
    rcon: 'rcon',
};

function parseLogLevel(line: string): LogLevel {
    const lowerLine = line.toLowerCase();
    if (lowerLine.startsWith('[rcon]') || lowerLine.includes('rcon:')) {
        return 'rcon';
    }
    if (
        lowerLine.includes('error') ||
        lowerLine.includes('failed') ||
        lowerLine.includes('exception') ||
        lowerLine.includes('fatal') ||
        lowerLine.includes('crash')
    ) {
        return 'error';
    }
    if (
        lowerLine.includes('warning') ||
        lowerLine.includes('warn') ||
        lowerLine.includes('not found') ||
        lowerLine.includes('missing')
    ) {
        return 'warning';
    }
    // Only tag real CFCore/CurseForge log lines, not raw JSON continuation fields
    if (
        lowerLine.includes('logcfcore') ||
        lowerLine.includes('loadgamemods') ||
        lowerLine.includes('cfcore:')
    ) {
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
            if (
                !['INFO', 'WARN', 'WARNING', 'ERROR', 'DEBUG', 'CFCORE'].includes(inner.toUpperCase()) &&
                Number.isNaN(Number(inner))
            ) {
                return inner;
            }
        }
    }
    return undefined;
}

/**
 * Extract only genuine timestamps from log lines. Returns an empty string for
 * continuation lines (such as multi-line JSON blocks) instead of inventing a clock time.
 */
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
    return '';
}

export default function LogsConsole() {
    const servers = useServerStore((s) => s.servers);
    const activeId = useServerStore((s) => s.activeServer?.id);
    const [override, select] = useState<{ active?: number; id: number } | null>(null);
    const selectedId = override && override.active === activeId ? override.id : activeId;
    const selected = servers.find((s) => s.id === selectedId) ?? servers[0];
    useEffect(() => {
        if (!servers.length) void useServerStore.getState().refreshServers();
    }, [servers.length]);
    return (
        <ProfileConsole
            key={JSON.stringify([selected?.id, selected?.installPath])}
            servers={servers}
            selectedServer={selected}
            setSelectedServerId={(id) => select({ active: activeId, id })}
        />
    );
}

function parseEntry(line: string): LogEntry {
    return {
        timestamp: parseTimestamp(line),
        level: parseLogLevel(line),
        source: parseSource(line),
        message: line.replace(/\[\d{4}\.\d{2}\.\d{2}-\d{2}\.\d{2}\.\d{2}:\d{3}\]\[\s*\d+\]/, '').trim(),
        raw: line,
    };
}

const raw = (entry: LogEntry) => entry.raw;

function ProfileConsole({
    servers,
    selectedServer,
    setSelectedServerId,
}: {
    servers: Profile[];
    selectedServer?: Profile;
    setSelectedServerId: (id: number) => void;
}) {
    const { t } = useTranslation();
    const selectedServerId = selectedServer?.id;
    const { logs, clear, append } = useConsoleLogs(
        'server_log',
        selectedServerId,
        selectedServer?.installPath,
        2500,
        parseEntry,
        raw,
    );
    const [command, setCommand] = useState('');
    const [commandHistory, setCommandHistory] = useState<string[]>([]);
    const [historyIndex, setHistoryIndex] = useState(-1);
    const [searchQuery, setSearchQuery] = useState('');
    const [activeFilters, setActiveFilters] = useState<Set<string>>(
        new Set(['info', 'warning', 'error', 'cfcore', 'debug', 'rcon']),
    );
    const [autoScroll, setAutoScroll] = useState(true);
    const [wordWrap, setWordWrap] = useState(true);
    const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
    const [copiedAll, setCopiedAll] = useState(false);
    const [isRconExpanded, setIsRconExpanded] = useState(true);
    const [latestRcon, setLatestRcon] = useState<RconResponse | null>(null);
    const [isExecutingRcon, setIsExecutingRcon] = useState(false);

    const filteredLogs = useMemo(() => {
        const query = searchQuery.trim().toLowerCase();
        return logs.filter((log) => {
            if (!activeFilters.has(log.level)) return false;
            if (query) {
                return log.raw.toLowerCase().includes(query) || log.message.toLowerCase().includes(query);
            }
            return true;
        });
    }, [logs, activeFilters, searchQuery]);

    const logStats = useMemo(() => {
        let info = 0;
        let warning = 0;
        let error = 0;
        let cfcore = 0;
        let rcon = 0;
        let lastTimestamp = '';
        for (const l of logs) {
            if (l.level === 'info') info++;
            else if (l.level === 'warning') warning++;
            else if (l.level === 'error') error++;
            else if (l.level === 'cfcore') cfcore++;
            else if (l.level === 'rcon') rcon++;
            if (l.timestamp) lastTimestamp = l.timestamp;
        }
        return { total: logs.length, info, warning, error, cfcore, rcon, lastTimestamp };
    }, [logs]);

    const toggleFilter = (level: string) => {
        setActiveFilters((prev) => {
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
        const fullContent = filteredLogs.map((l) => l.raw).join('\n');
        navigator.clipboard.writeText(fullContent);
        setCopiedAll(true);
        setTimeout(() => setCopiedAll(false), 2000);
        toast.success(
            t('logs.allCopied', 'Copied {{count}} log entries', { count: filteredLogs.length }),
            { id: 'copy-all' },
        );
    };

    const handleSendCommand = async (cmdToSend?: string) => {
        const finalCmd = (cmdToSend || command).trim();
        if (!finalCmd || !selectedServerId) return;

        setIsExecutingRcon(true);
        const now = new Date();
        const execTime = `${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;

        try {
            const response = await invoke<{ success: boolean; message: string }>('rcon_send_command', {
                serverId: selectedServerId,
                command: finalCmd,
            });

            setCommandHistory((prev) => [finalCmd, ...prev.filter((c) => c !== finalCmd)].slice(0, 50));
            setHistoryIndex(-1);

            const rconResult: RconResponse = {
                command: finalCmd,
                response:
                    response.message ||
                    (response.success
                        ? t('logs.commandExecuted', 'Command executed')
                        : t('logs.executionFailedNoOutput', 'Execution failed with no output')),
                success: response.success,
                timestamp: execTime,
            };
            setLatestRcon(rconResult);

            append([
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
                    message:
                        response.message ||
                        (response.success ? t('common.success', 'Success') : t('logs.failed', 'Failed')),
                    raw: `[RCON Response] ${response.message}`,
                },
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
        const content = logs.map((l) => l.raw).join('\n');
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

    const filterItems: Array<{ id: LogLevel; label: string; count: number; dotClass?: string }> = [
        { id: 'info', label: t('logs.levels.info', 'Info'), count: logStats.info },
        { id: 'warning', label: t('logs.filterWarn', 'Warn'), count: logStats.warning, dotClass: 'bg-[#e5933a]' },
        { id: 'error', label: t('logs.levels.error', 'Error'), count: logStats.error, dotClass: 'bg-[#e5484d]' },
        { id: 'cfcore', label: t('logs.filterMods', 'Mods'), count: logStats.cfcore },
        { id: 'rcon', label: 'RCON', count: logStats.rcon },
    ];

    return (
        <div className="space-y-4 h-full flex flex-col max-w-[1600px] mx-auto pb-2">
            <PageHeader
                title={t('logs.title', 'Logs console')}
                subtitle={t('logs.realTimeLogs', 'Server log output and RCON terminal')}
                icon={Terminal}
                engine="ASA"
                meta={
                    <span className="inline-flex items-center gap-2 px-2 py-1 rounded-[6px] text-xs font-mono text-[var(--text-secondary)] bg-[var(--bg-deep)] border border-[var(--border)]">
                        <span
                            className={cn(
                                'w-1.5 h-1.5 rounded-full',
                                autoScroll && isServerOnline ? 'bg-sky-400' : 'bg-[var(--text-muted)]',
                            )}
                        />
                        <span>
                            {autoScroll
                                ? t('logs.following', 'Following')
                                : t('logs.streamPaused', 'Paused')}
                        </span>
                    </span>
                }
                actions={
                    <div className="flex items-center gap-2 flex-wrap">
                        {servers.length > 1 && (
                            <div className="relative min-w-[200px]">
                                <select
                                    value={selectedServerId || ''}
                                    onChange={(e) => setSelectedServerId(Number(e.target.value))}
                                    className="w-full pl-3 pr-8 h-9 bg-[var(--surface)] border border-[var(--border)] rounded-[8px] text-xs font-medium text-[var(--text-primary)] appearance-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60 cursor-pointer"
                                >
                                    {servers.map((s) => (
                                        <option key={s.id} value={s.id}>
                                            {s.name} ({s.config?.mapName || t('logs.map', 'Map')} ·{' '}
                                            {t('logs.portLabel', {
                                                defaultValue: 'Port {{port}}',
                                                port: s.ports?.gamePort || '7777',
                                            })}
                                            )
                                        </option>
                                    ))}
                                </select>
                                <ChevronDown
                                    className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)] pointer-events-none"
                                    strokeWidth={1.5}
                                />
                            </div>
                        )}

                        {selectedServer && (
                            <div className="flex items-center gap-2 px-3 h-9 bg-[var(--surface)] border border-[var(--border)] rounded-[8px] text-xs text-[var(--text-primary)]">
                                <Server className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                <span className="font-medium truncate max-w-[140px]">{selectedServer.name}</span>
                                <StatusBadge status={selectedServer.status} />
                            </div>
                        )}
                    </div>
                }
            />

            {/* Toolbar */}
            <div className="bg-[var(--surface)] p-3 rounded-xl flex flex-wrap items-center justify-between gap-3 border border-[var(--border)]">
                {/* Search */}
                <div className="relative flex-1 min-w-[200px] max-w-sm">
                    <Search
                        className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]"
                        strokeWidth={1.5}
                    />
                    <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder={t('logs.searchLogs', 'Search logs')}
                        className="w-full pl-9 pr-8 h-8 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] text-[var(--text-primary)] text-xs font-mono placeholder:text-[var(--text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60"
                    />
                    {searchQuery && (
                        <button
                            type="button"
                            onClick={() => setSearchQuery('')}
                            aria-label={t('common.clear', 'Clear search')}
                            className="absolute right-1 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded-[4px] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                    )}
                </div>

                {/* Level Filters */}
                <div className="flex items-center gap-1 flex-wrap" role="group" aria-label="Log level filters">
                    {filterItems.map((item) => {
                        const active = activeFilters.has(item.id);
                        return (
                            <button
                                key={item.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() => toggleFilter(item.id)}
                                className={cn(
                                    'inline-flex items-center gap-2 px-3 h-8 rounded-[8px] text-xs font-medium transition-colors border shrink-0 cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60',
                                    active
                                        ? 'bg-[var(--surface-hover)] text-[var(--text-primary)] border-[var(--border-hover)]'
                                        : 'bg-[var(--bg-deep)] text-[var(--text-muted)] border-[var(--border)] opacity-60 hover:opacity-100 hover:text-[var(--text-primary)]',
                                )}
                            >
                                {item.dotClass && (
                                    <span
                                        className={cn(
                                            'w-1.5 h-1.5 rounded-full shrink-0',
                                            active ? item.dotClass : 'bg-[var(--text-muted)]',
                                        )}
                                    />
                                )}
                                <span>{item.label}</span>
                                <span className="font-mono tabular-nums text-[var(--text-muted)]">{item.count}</span>
                            </button>
                        );
                    })}
                </div>

                {/* Console Actions */}
                <div className="flex items-center gap-2 shrink-0">
                    <div className="flex items-center gap-1">
                        <button
                            type="button"
                            onClick={() => setWordWrap(!wordWrap)}
                            className={cn(
                                'px-3 h-8 rounded-[8px] transition-colors border text-xs font-medium inline-flex items-center gap-2 cursor-pointer select-none',
                                wordWrap
                                    ? 'bg-[var(--surface-hover)] text-[var(--text-primary)] border-[var(--border-hover)]'
                                    : 'bg-[var(--bg-deep)] text-[var(--text-secondary)] border-[var(--border)] hover:text-[var(--text-primary)]',
                            )}
                            title={
                                wordWrap
                                    ? t('logs.disableWordWrap', 'Disable word wrap')
                                    : t('logs.enableWordWrap', 'Enable word wrap')
                            }
                        >
                            <WrapText className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                            <span>{wordWrap ? t('logs.wrap', 'Wrap') : t('logs.noWrap', 'No wrap')}</span>
                        </button>

                        <button
                            type="button"
                            onClick={() => setAutoScroll(!autoScroll)}
                            className={cn(
                                'px-3 h-8 rounded-[8px] transition-colors border text-xs font-medium inline-flex items-center gap-2 cursor-pointer select-none',
                                autoScroll
                                    ? 'bg-[var(--surface-hover)] text-[var(--text-primary)] border-sky-500/40'
                                    : 'bg-[var(--bg-deep)] text-[var(--text-secondary)] border-[var(--border)] hover:text-[var(--text-primary)]',
                            )}
                            title={
                                autoScroll
                                    ? t('logs.pauseAutoScroll', 'Pause following')
                                    : t('logs.resumeAutoScroll', 'Resume following')
                            }
                        >
                            {autoScroll ? (
                                <Pause className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                            ) : (
                                <Play className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                            )}
                            <span>{autoScroll ? t('logs.following', 'Following') : t('logs.paused', 'Paused')}</span>
                        </button>

                        <button
                            type="button"
                            onClick={handleCopyAll}
                            className="px-3 h-8 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] transition-colors text-xs font-medium inline-flex items-center gap-2 cursor-pointer select-none"
                            title={t('logs.copyAllLogs', 'Copy all logs')}
                        >
                            {copiedAll ? (
                                <Check className="w-4 h-4 text-[#4cc38a]" strokeWidth={1.5} />
                            ) : (
                                <Copy className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                            )}
                            <span>{copiedAll ? t('logs.copiedShort', 'Copied') : t('common.copy', 'Copy')}</span>
                        </button>

                        <button
                            type="button"
                            onClick={exportLogs}
                            className="px-3 h-8 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] transition-colors text-xs font-medium inline-flex items-center gap-2 cursor-pointer select-none"
                            title={t('logs.exportLogs', 'Download log file')}
                        >
                            <Download className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                            <span>{t('logs.export', 'Export')}</span>
                        </button>
                    </div>

                    <div className="w-px h-5 bg-[var(--border)]" />

                    <button
                        type="button"
                        onClick={() => {
                            clear();
                            toast.success(t('logs.cleared', 'Console cleared'));
                        }}
                        aria-label={t('logs.clearLogs', 'Clear logs')}
                        title={t('logs.clearLogs', 'Clear logs')}
                        className="w-8 h-8 flex items-center justify-center bg-[var(--bg-deep)] hover:bg-rose-500/12 text-[var(--text-muted)] hover:text-[#e5484d] border border-[var(--border)] rounded-[8px] transition-colors cursor-pointer select-none"
                    >
                        <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                </div>
            </div>

            {/* Log Stream Terminal */}
            <div className="flex-1 flex flex-col min-h-[380px] bg-[#0f0f10] border border-[var(--border)] rounded-xl overflow-hidden relative font-mono">
                <div className="px-4 h-10 bg-[var(--bg-deep)] border-b border-[var(--border)] flex items-center justify-between text-xs text-[var(--text-secondary)] select-none">
                    <div className="flex items-center gap-2 min-w-0">
                        <Terminal className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                        <span className="font-medium text-[var(--text-primary)]">ShooterGame.log</span>
                        <span className="text-[var(--text-muted)]">·</span>
                        <span className="text-xs text-[var(--text-muted)] tabular-nums">
                            {filteredLogs.length} / {logs.length} {t('logs.entries', 'entries')}
                        </span>
                    </div>

                    <div className="flex items-center gap-3 text-xs">
                        {searchQuery && (
                            <span className="text-[#e5933a] font-mono tabular-nums">
                                {t('logs.matches', { defaultValue: '{{count}} matches', count: filteredLogs.length })}
                            </span>
                        )}
                        <span className="text-[var(--text-muted)] inline-flex items-center gap-2 tabular-nums">
                            <Clock className="w-4 h-4" strokeWidth={1.5} />
                            <span>{logStats.lastTimestamp || '—'}</span>
                        </span>
                    </div>
                </div>

                {/* Virtualized Aligned Rows */}
                <VirtualLogRows
                    rows={filteredLogs}
                    follow={autoScroll}
                    onPause={() => setAutoScroll(false)}
                    className="flex-1 p-4 overflow-y-auto text-xs leading-5 custom-scrollbar"
                    empty={
                        <div className="flex flex-col items-center justify-center h-full py-16 text-center text-[var(--text-muted)] select-none font-sans">
                            <div className="w-12 h-12 rounded-xl bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center mb-3">
                                <Terminal className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                            </div>
                            <h3 className="text-sm font-medium text-[var(--text-primary)]">
                                {searchQuery
                                    ? t('logs.noSearchResults', 'No matching logs')
                                    : t('logs.waitingForLogs', 'Awaiting server output')}
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] max-w-md mt-1">
                                {searchQuery
                                    ? t('logs.clearQueryHint', 'Adjust your search term or active level filters')
                                    : t('logs.startServerHint', 'Output appears here once ShooterGame.log receives entries')}
                            </p>
                        </div>
                    }
                >
                    {(log, index) => {
                        const isSearchMatch =
                            Boolean(searchQuery.trim()) &&
                            log.raw.toLowerCase().includes(searchQuery.trim().toLowerCase());

                        return (
                            <div
                                key={index}
                                className={cn(
                                    'group flex items-start gap-3 px-2 py-0.5 rounded-[4px] hover:bg-white/[0.03] transition-colors relative',
                                    wordWrap ? 'break-words whitespace-pre-wrap' : 'whitespace-pre overflow-x-auto',
                                    log.level === 'error' && 'bg-rose-500/[0.08]',
                                    log.level === 'warning' && 'bg-[#e5933a]/[0.07]',
                                    isSearchMatch && 'ring-1 ring-sky-500/40 bg-sky-500/[0.07]',
                                )}
                            >
                                {/* Line number gutter */}
                                <span className="text-[#5c5c63] select-none w-9 shrink-0 text-right tabular-nums">
                                    {index + 1}
                                </span>

                                {/* Genuine timestamp gutter (blank on continuation lines) */}
                                <span className="text-[#6d6d75] shrink-0 w-[108px] select-none tabular-nums">
                                    {log.timestamp}
                                </span>

                                {/* Fixed-width quiet level column */}
                                <span
                                    className={cn(
                                        'w-12 shrink-0 select-none',
                                        log.level === 'error' && 'text-[#e5484d] font-medium',
                                        log.level === 'warning' && 'text-[#e5933a] font-medium',
                                        log.level === 'rcon' && 'text-sky-400',
                                        (log.level === 'info' || log.level === 'cfcore' || log.level === 'debug') &&
                                            'text-[#71717a]',
                                    )}
                                >
                                    {LEVEL_LABEL[log.level]}
                                </span>

                                {/* Aligned message column */}
                                <span
                                    className={cn(
                                        'flex-1 min-w-0',
                                        log.level === 'error' && 'text-rose-200',
                                        log.level === 'warning' && 'text-amber-100',
                                        log.level === 'rcon' && 'text-sky-200',
                                        log.level === 'debug' && 'text-[#85858b]',
                                        (log.level === 'info' || log.level === 'cfcore') && 'text-[#d4d4d8]',
                                    )}
                                >
                                    {log.message}
                                </span>

                                <button
                                    type="button"
                                    onClick={() => handleCopyLine(log.raw, index)}
                                    aria-label={t('logs.copyThisLine', 'Copy line')}
                                    title={t('logs.copyThisLine', 'Copy line')}
                                    className="opacity-0 group-hover:opacity-100 w-6 h-5 flex items-center justify-center bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-[4px] transition-opacity shrink-0 select-none cursor-pointer"
                                >
                                    {copiedIndex === index ? (
                                        <Check className="w-3.5 h-3.5 text-[#4cc38a]" strokeWidth={1.5} />
                                    ) : (
                                        <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    )}
                                </button>
                            </div>
                        );
                    }}
                </VirtualLogRows>
            </div>

            {/* RCON Command Dock */}
            <div className="bg-[var(--surface)] rounded-xl border border-[var(--border)] overflow-hidden">
                <button
                    type="button"
                    onClick={() => setIsRconExpanded(!isRconExpanded)}
                    className="w-full px-4 h-12 bg-[var(--bg-deep)] border-b border-[var(--border)] flex items-center justify-between cursor-pointer select-none hover:bg-[var(--surface-hover)]/50 transition-colors"
                >
                    <div className="flex items-center gap-3 min-w-0">
                        <Terminal className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                        <span className="font-medium text-xs text-[var(--text-primary)]">
                            {t('logs.rconSuite', 'RCON terminal')}
                        </span>
                        {selectedServer && (
                            <span className="text-xs text-[var(--text-muted)] inline-flex items-center gap-2 font-mono tabular-nums truncate">
                                <span
                                    className={cn(
                                        'w-1.5 h-1.5 rounded-full shrink-0',
                                        isServerOnline ? 'bg-[#4cc38a]' : 'bg-[var(--text-muted)]',
                                    )}
                                />
                                <span>
                                    {selectedServer.name} ·{' '}
                                    {selectedServer.ports?.rconPort || '27020'}
                                </span>
                            </span>
                        )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                        {isExecutingRcon && (
                            <span className="text-xs text-[var(--text-secondary)] inline-flex items-center gap-2">
                                <RefreshCw className="w-4 h-4 animate-spin text-[var(--text-muted)]" strokeWidth={1.5} />
                                <span>{t('logs.executing', 'Executing')}</span>
                            </span>
                        )}
                        {isRconExpanded ? (
                            <ChevronUp className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                        ) : (
                            <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                        )}
                    </div>
                </button>

                {isRconExpanded && (
                    <div className="p-4 space-y-3">
                        {/* Quick Actions */}
                        <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-medium text-[var(--text-muted)] select-none">
                                {t('logs.quickActions', 'Quick commands')}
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
                                    className="inline-flex items-center gap-2 px-3 h-8 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-medium rounded-[8px] transition-colors border border-[var(--border)] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                                >
                                    <cmd.icon className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                    <span>{t(cmd.labelKey, cmd.label)}</span>
                                </button>
                            ))}
                        </div>

                        {/* Latest Response */}
                        {latestRcon && (
                            <div
                                className={cn(
                                    'px-3 py-2 rounded-[8px] border text-xs font-mono flex items-start gap-2',
                                    latestRcon.success
                                        ? 'bg-[var(--bg-deep)] border-[var(--border-hover)] text-[#4cc38a]'
                                        : 'bg-rose-500/10 border-rose-500/30 text-rose-300',
                                )}
                            >
                                <span className="font-medium shrink-0 tabular-nums">
                                    [{latestRcon.timestamp}] &gt; {latestRcon.command}:
                                </span>
                                <span className="flex-1 select-text break-words">{latestRcon.response}</span>
                                <button
                                    type="button"
                                    onClick={() => setLatestRcon(null)}
                                    aria-label={t('common.dismiss', 'Dismiss response')}
                                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer"
                                >
                                    <X className="w-4 h-4" strokeWidth={1.5} />
                                </button>
                            </div>
                        )}

                        {/* Command Input */}
                        <div className="flex items-center gap-2">
                            <div className="relative flex-1">
                                <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono text-[var(--text-muted)] font-medium select-none text-xs">
                                    &gt;_
                                </span>
                                <input
                                    type="text"
                                    value={command}
                                    onChange={(e) => setCommand(e.target.value)}
                                    onKeyDown={handleKeyDown}
                                    placeholder={
                                        isServerOnline
                                            ? t('logs.enterCommandPlaceholder', 'Enter RCON command')
                                            : t('logs.serverOfflinePlaceholder', 'Start server to send RCON commands')
                                    }
                                    disabled={!isServerOnline || isExecutingRcon}
                                    className="w-full pl-9 pr-4 h-10 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] text-[var(--text-primary)] font-mono text-xs placeholder:text-[var(--text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60 disabled:opacity-50 disabled:cursor-not-allowed"
                                />
                            </div>

                            <button
                                type="button"
                                onClick={() => handleSendCommand()}
                                disabled={!command.trim() || !isServerOnline || isExecutingRcon}
                                className="inline-flex items-center gap-2 px-4 h-10 bg-sky-500 hover:bg-sky-400 disabled:bg-[var(--bg-deep)] disabled:text-[var(--text-muted)] disabled:border disabled:border-[var(--border)] disabled:cursor-not-allowed text-slate-950 rounded-[8px] transition-colors font-medium text-xs shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60"
                            >
                                <Send className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('logs.send', 'Send')}</span>
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
