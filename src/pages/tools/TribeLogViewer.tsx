import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
    ScrollText, RefreshCw, Loader2, Search,
    Skull, Heart, Hammer, UserPlus, UserMinus,
    ArrowUpDown, Star, AlertTriangle, Zap, Tag
} from 'lucide-react';
import { cn } from '../../utils/helpers';
import { getTribeLogs, getAllServers, type TribeLogEntry, type TribeLogResult } from '../../utils/tauri';
import toast from 'react-hot-toast';
import { useServerStore } from '../../stores/serverStore';
import { PageHeader } from '../../components/ui/PageHeader';
import { StatTile } from '../../components/ui/StatTile';

const EVENT_CONFIG: Record<string, { icon: any; color: string; label: string }> = {
    tamed: { icon: Heart, color: 'text-[#4cc38a]', label: 'Tamed' },
    killed: { icon: Skull, color: 'text-red-400', label: 'Killed' },
    member_killed: { icon: Skull, color: 'text-red-400', label: 'Member killed' },
    enemy_killed: { icon: Zap, color: 'text-amber-400', label: 'Enemy killed' },
    destroyed: { icon: Hammer, color: 'text-amber-400', label: 'Destroyed' },
    demolished: { icon: Hammer, color: 'text-amber-400', label: 'Demolished' },
    starved: { icon: AlertTriangle, color: 'text-amber-400', label: 'Starved' },
    claimed: { icon: Star, color: 'text-[#4cc38a]', label: 'Claimed' },
    member_added: { icon: UserPlus, color: 'text-sky-400', label: 'Member added' },
    member_removed: { icon: UserMinus, color: 'text-[var(--text-secondary)]', label: 'Member left' },
    tribe_renamed: { icon: Tag, color: 'text-sky-400', label: 'Renamed' },
    transfer: { icon: ArrowUpDown, color: 'text-sky-400', label: 'Transfer' },
    other: { icon: ScrollText, color: 'text-[var(--text-muted)]', label: 'Event' },
};

export default function TribeLogViewer() {
    const { t } = useTranslation();
    const [selectedServerId, setSelectedServerId] = useState<number | null>(null);
    const [logResult, setLogResult] = useState<TribeLogResult | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [filterType, setFilterType] = useState<string>('all');

    const { activeServer } = useServerStore();

    useEffect(() => {
        if (activeServer) {
            setSelectedServerId(activeServer.id);
        } else {
            getAllServers()
                .then((s) => {
                    if (s.length > 0 && !selectedServerId) setSelectedServerId(s[0].id);
                })
                .catch(console.error);
        }
    }, [activeServer]);

    const loadLogs = async () => {
        if (!selectedServerId) return;
        setIsLoading(true);
        try {
            const result = await getTribeLogs(selectedServerId, 500);
            setLogResult(result);
            if (result.entries.length === 0) {
                toast(t('tribeLog.noEntries', 'No tribe log entries found for this server.'));
            }
        } catch (error) {
            toast.error(t('tribeLog.failedLoad', { defaultValue: 'Failed to load tribe logs: {{error}}', error: String(error) }));
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        if (selectedServerId) loadLogs();
    }, [selectedServerId]);

    const filteredEntries = (logResult?.entries || []).filter((entry) => {
        if (filterType !== 'all' && entry.event_type !== filterType) return false;
        if (searchQuery && !entry.message.toLowerCase().includes(searchQuery.toLowerCase())) return false;
        return true;
    });

    const groupedByDay = filteredEntries.reduce<Record<number, TribeLogEntry[]>>((acc, entry) => {
        if (!acc[entry.day]) acc[entry.day] = [];
        acc[entry.day].push(entry);
        return acc;
    }, {});
    const sortedDays = Object.keys(groupedByDay)
        .map(Number)
        .sort((a, b) => b - a);

    const eventLabel = (key: string) => {
        const k = EVENT_CONFIG[key] ? key : 'other';
        return t(`tribeLog.events.${k}`, EVENT_CONFIG[k].label);
    };

    const typeCounts = (logResult?.entries || []).reduce<Record<string, number>>((acc, e) => {
        acc[e.event_type] = (acc[e.event_type] || 0) + 1;
        return acc;
    }, {});

    return (
        <div className="space-y-6">
            <PageHeader
                title={t('tribeLog.title', 'Tribe log viewer')}
                subtitle={t('tribeLog.subtitle', 'Parse and inspect tribe history across your server saves.')}
                icon={ScrollText}
                engine="ASA"
                actions={
                    <button
                        type="button"
                        onClick={loadLogs}
                        disabled={isLoading}
                        className="flex items-center gap-2 px-4 h-9 bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                    >
                        <RefreshCw className={cn('w-3.5 h-3.5', isLoading && 'animate-spin')} strokeWidth={1.5} />
                        <span>{t('common.refresh', 'Refresh')}</span>
                    </button>
                }
            />

            {/* Stats */}
            {logResult && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <StatTile
                        label={t('tribeLog.totalEntries', 'Total entries')}
                        value={logResult.total_parsed}
                        tone="asa"
                    />
                    <StatTile
                        label={t('tribeLog.deaths', 'Deaths')}
                        value={(typeCounts['member_killed'] || 0) + (typeCounts['killed'] || 0)}
                        tone="danger"
                    />
                    <StatTile
                        label={t('tribeLog.tames', 'Tames')}
                        value={typeCounts['tamed'] || 0}
                        tone="positive"
                    />
                    <StatTile
                        label={t('tribeLog.destroyed', 'Destroyed')}
                        value={(typeCounts['destroyed'] || 0) + (typeCounts['demolished'] || 0)}
                        tone="warning"
                    />
                </div>
            )}

            {/* Filters */}
            <div className="flex flex-wrap items-center gap-3">
                <div className="flex-1 min-w-[220px] relative">
                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" strokeWidth={1.5} />
                    <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder={t('tribeLog.searchPlaceholder', 'Search tribe logs...')}
                        className="w-full bg-[var(--surface)] border border-[var(--border)] rounded-lg pl-9 pr-4 h-9 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-sky-500/60"
                    />
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                        type="button"
                        onClick={() => setFilterType('all')}
                        className={cn(
                            'px-3 h-9 rounded-lg text-xs font-medium border transition-colors cursor-pointer',
                            filterType === 'all'
                                ? 'bg-sky-500/15 text-sky-400 border-sky-500/35'
                                : 'bg-[var(--surface)] text-[var(--text-secondary)] border-[var(--border)] hover:text-[var(--text-primary)]'
                        )}
                    >
                        {t('common.all', 'All')}
                    </button>
                    {Object.entries(EVENT_CONFIG).filter(([key]) => typeCounts[key]).map(([key, cfg]) => {
                        const Icon = cfg.icon;
                        return (
                            <button
                                type="button"
                                key={key}
                                onClick={() => setFilterType(key === filterType ? 'all' : key)}
                                className={cn(
                                    'flex items-center gap-1.5 px-3 h-9 rounded-lg text-xs font-medium border transition-colors cursor-pointer tabular-nums',
                                    filterType === key
                                        ? 'bg-sky-500/15 text-sky-400 border-sky-500/35'
                                        : 'bg-[var(--surface)] text-[var(--text-secondary)] border-[var(--border)] hover:text-[var(--text-primary)]'
                                )}
                            >
                                <Icon className={cn('w-3.5 h-3.5', cfg.color)} strokeWidth={1.5} />
                                <span>{eventLabel(key)}</span>
                                <span className="ml-0.5 text-[11px] font-mono opacity-75">{typeCounts[key]}</span>
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Log Timeline */}
            {isLoading ? (
                <div className="flex justify-center py-20">
                    <Loader2 className="w-7 h-7 text-sky-400 animate-spin" strokeWidth={1.5} />
                </div>
            ) : filteredEntries.length === 0 ? (
                <div className="text-center py-16 bg-[var(--surface)] rounded-xl border-dashed border border-[var(--border)]">
                    <ScrollText className="w-10 h-10 text-[var(--text-muted)] mx-auto mb-3" strokeWidth={1.5} />
                    <h3 className="text-base font-semibold text-[var(--text-primary)]">{t('tribeLog.noEntries', 'No tribe log entries found')}</h3>
                    <p className="text-xs text-[var(--text-secondary)] mt-1">{t('tribeLog.noEntriesDesc', 'Tribe logs will appear here after events occur in-game')}</p>
                </div>
            ) : (
                <div className="space-y-6">
                    {sortedDays.map((day) => (
                        <div key={day}>
                            <div className="flex items-center gap-3 mb-3">
                                <div className="px-2.5 py-1 bg-sky-500/15 text-sky-400 rounded-md text-xs font-semibold font-mono tabular-nums border border-sky-500/30">
                                    {t('tribeLog.day', { defaultValue: 'Day {{day}}', day })}
                                </div>
                                <div className="flex-1 h-px bg-[var(--border)]" />
                                <span className="text-xs text-[var(--text-muted)] font-mono tabular-nums">{t('tribeLog.eventCount', { defaultValue: '{{count}} events', count: groupedByDay[day].length })}</span>
                            </div>

                            <div className="space-y-2 ml-4 border-l border-[var(--border)] pl-4">
                                {groupedByDay[day].map((entry, idx) => {
                                    const cfg = EVENT_CONFIG[entry.event_type] || EVENT_CONFIG.other;
                                    const Icon = cfg.icon;
                                    return (
                                        <div
                                            key={idx}
                                            className="bg-[var(--surface)] border border-[var(--border)] rounded-lg p-3 hover:border-[var(--border-hover)] transition-colors relative"
                                        >
                                            <div className={cn(
                                                'absolute -left-[21px] top-4 w-2.5 h-2.5 rounded-full border border-[var(--bg-primary)]',
                                                entry.event_type === 'member_killed' || entry.event_type === 'killed' ? 'bg-red-500' :
                                                entry.event_type === 'tamed' ? 'bg-[#4cc38a]' :
                                                entry.event_type === 'destroyed' || entry.event_type === 'demolished' ? 'bg-[#e5933a]' :
                                                'bg-sky-500'
                                            )} />

                                            <div className="flex items-start gap-3">
                                                <div className={cn('p-1.5 rounded-md bg-[var(--bg-deep)] border border-[var(--border)] shrink-0', cfg.color)}>
                                                    <Icon className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <p className="text-[var(--text-primary)] text-xs font-medium leading-relaxed">{entry.message}</p>
                                                    <div className="flex items-center gap-2.5 mt-1">
                                                        <span className={cn(
                                                            'px-1.5 py-0.5 rounded text-[11px] font-medium',
                                                            entry.event_type === 'member_killed' || entry.event_type === 'killed'
                                                                ? 'bg-red-500/15 text-red-400'
                                                                : entry.event_type === 'tamed'
                                                                ? 'bg-[#30a46c]/15 text-[#4cc38a]'
                                                                : 'bg-[var(--bg-deep)] text-[var(--text-secondary)]'
                                                        )}>{eventLabel(entry.event_type)}</span>
                                                        {entry.timestamp && (
                                                            <span className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums">{entry.timestamp}</span>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
