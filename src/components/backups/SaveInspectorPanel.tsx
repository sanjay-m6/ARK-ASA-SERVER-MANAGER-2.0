import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import toast from 'react-hot-toast';
import {
    FileSearch,
    Loader2,
    RefreshCw,
    RotateCcw,
    Shield,
    User,
    Users,
} from 'lucide-react';
import { cn, formatBytes } from '../../utils/helpers';
import type { Backup } from '../../types';
import { getEngineTheme } from '../../utils/gameTheme';

export interface ArkProfileSummary {
    fileName: string;
    relativePath: string;
    playerId: string;
    steamName?: string | null;
    characterName?: string | null;
    tribeName?: string | null;
    sizeBytes: number;
    modifiedAt?: string | null;
}

export interface ArkTribeSummary {
    fileName: string;
    relativePath: string;
    tribeId: string;
    tribeName?: string | null;
    logCount: number;
    sizeBytes: number;
}

export interface ExtractedTribeLog {
    timestamp: string;
    day: number;
    tribeName?: string | null;
    eventType: string;
    message: string;
    rawLine: string;
}

export interface SaveInspectSummary {
    profiles: ArkProfileSummary[];
    tribes: ArkTribeSummary[];
    extractedLogs: ExtractedTribeLog[];
}

export interface BackupSaveEntry {
    entryPath: string;
    fileName: string;
    kind: string;
    sizeBytes: number;
}

interface SaveInspectorPanelProps {
    serverId: number | null;
    serverType?: 'ASA' | 'ASE';
    backups: Backup[];
}

export default function SaveInspectorPanel({
    serverId,
    serverType = 'ASA',
    backups,
}: SaveInspectorPanelProps) {
    const theme = getEngineTheme(serverType);
    const [loading, setLoading] = useState(false);
    const [summary, setSummary] = useState<SaveInspectSummary | null>(null);
    const [selectedBackupId, setSelectedBackupId] = useState<number | null>(() => backups[0]?.id ?? null);
    const [archiveEntries, setArchiveEntries] = useState<BackupSaveEntry[]>([]);
    const [loadingArchive, setLoadingArchive] = useState(false);
    const [restoringEntry, setRestoringEntry] = useState<string | null>(null);

    const inspectLive = async () => {
        if (!serverId) return;
        setLoading(true);
        try {
            const data = await invoke<SaveInspectSummary>('inspect_server_saves', {
                serverId,
                serverType,
            });
            setSummary(data);
        } catch (err) {
            toast.error(`Save inspection failed: ${String(err)}`);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        inspectLive();
    }, [serverId, serverType]);

    useEffect(() => {
        if (backups.length > 0 && !selectedBackupId) {
            setSelectedBackupId(backups[0].id);
        }
    }, [backups, selectedBackupId]);

    const loadArchiveEntries = async (backupId: number) => {
        setLoadingArchive(true);
        try {
            const items = await invoke<BackupSaveEntry[]>('list_backup_save_entries', { backupId });
            setArchiveEntries(items);
        } catch (err) {
            toast.error(`Failed to list backup save entries: ${String(err)}`);
        } finally {
            setLoadingArchive(false);
        }
    };

    useEffect(() => {
        if (selectedBackupId) {
            loadArchiveEntries(selectedBackupId);
        } else {
            setArchiveEntries([]);
        }
    }, [selectedBackupId]);

    const handleGranularRestore = async (entryPath: string) => {
        if (!selectedBackupId || !serverId) return;
        setRestoringEntry(entryPath);
        try {
            const dest = await invoke<string>('restore_backup_save_entry', {
                backupId: selectedBackupId,
                serverId,
                entryPath,
            });
            toast.success(`Restored ${entryPath} -> ${dest} (.bak saved)`);
            inspectLive();
        } catch (err) {
            toast.error(String(err));
        } finally {
            setRestoringEntry(null);
        }
    };

    return (
        <div className="space-y-6">
            {/* Live Save Files (.arkprofile & .arktribe) */}
            <div className="bg-[var(--surface)] rounded-xl p-6 border border-[var(--border)] space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
                    <div className="flex items-center gap-3">
                        <div className={cn('p-2.5 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)]', theme.accentText)}>
                            <FileSearch className="w-5 h-5" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                                Binary save inspector (.arkprofile / .arktribe)
                            </h2>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                Decodes player IDs, character names, tribe names, and binary tribe log events from live save files.
                            </p>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={inspectLive}
                        disabled={loading || !serverId}
                        className="px-3.5 h-9 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                    >
                        <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.5} />
                        Scan SavedArks
                    </button>
                </div>

                {loading ? (
                    <div className="flex items-center justify-center py-12">
                        <Loader2 className={cn('w-6 h-6 animate-spin', theme.accentText)} strokeWidth={1.5} />
                    </div>
                ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                        {/* Player Profiles */}
                        <div className="space-y-2.5">
                            <h3 className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-2 tabular-nums">
                                <User className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                                Player profiles ({summary?.profiles.length ?? 0})
                            </h3>
                            <div className="max-h-72 overflow-y-auto custom-scrollbar space-y-2 pr-1">
                                {(summary?.profiles ?? []).length === 0 ? (
                                    <p className="text-xs text-[var(--text-muted)] py-4">No `.arkprofile` files found on disk.</p>
                                ) : (
                                    summary!.profiles.map((p) => (
                                        <div
                                            key={p.relativePath}
                                            className="p-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-xs space-y-1"
                                        >
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="font-semibold text-[var(--text-primary)] truncate">
                                                    {p.characterName || p.steamName || p.playerId}
                                                </span>
                                                <span className="text-[var(--text-secondary)] font-mono tabular-nums shrink-0">
                                                    {formatBytes(p.sizeBytes)}
                                                </span>
                                            </div>
                                            <div className="text-[var(--text-secondary)] font-mono truncate">
                                                ID: {p.playerId} {p.steamName ? `• Account: ${p.steamName}` : ''}
                                            </div>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>

                        {/* Tribes */}
                        <div className="space-y-2.5">
                            <h3 className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-2 tabular-nums">
                                <Users className="w-4 h-4 text-[#e5933a]" strokeWidth={1.5} />
                                Tribes &amp; logs ({summary?.tribes.length ?? 0})
                            </h3>
                            <div className="max-h-72 overflow-y-auto custom-scrollbar space-y-2 pr-1">
                                {(summary?.tribes ?? []).length === 0 ? (
                                    <p className="text-xs text-[var(--text-muted)] py-4">No `.arktribe` files found on disk.</p>
                                ) : (
                                    summary!.tribes.map((tr) => (
                                        <div
                                            key={tr.relativePath}
                                            className="p-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-xs space-y-1"
                                        >
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="font-semibold text-[#e5933a] truncate">
                                                    {tr.tribeName || `Tribe ${tr.tribeId}`}
                                                </span>
                                                <span className="text-[var(--text-secondary)] font-mono tabular-nums shrink-0">
                                                    {tr.logCount} logs • {formatBytes(tr.sizeBytes)}
                                                </span>
                                            </div>
                                            <div className="text-[var(--text-muted)] font-mono truncate">{tr.relativePath}</div>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {/* Granular Single Profile / Tribe Restore from ZIP Backup */}
            <div className="bg-[var(--surface)] rounded-xl p-6 border border-[var(--border)] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <div className="p-2 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-[#4cc38a]">
                            <Shield className="w-4 h-4" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h3 className="text-base font-semibold text-[var(--text-primary)]">
                                Granular player/tribe recovery
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)]">
                                Restore a single `.arkprofile` or `.arktribe` from any ZIP backup without overwriting the map save. Server must be stopped first.
                            </p>
                        </div>
                    </div>

                    {backups.length > 0 && (
                        <select
                            value={selectedBackupId ?? ''}
                            onChange={(e) => setSelectedBackupId(Number(e.target.value))}
                            className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg px-3 h-9 text-xs text-[var(--text-primary)] font-mono tabular-nums"
                        >
                            {backups.map((b) => (
                                <option key={b.id} value={b.id}>
                                    #{b.id} - {new Date(b.createdAt).toLocaleString()} ({formatBytes(b.size)})
                                </option>
                            ))}
                        </select>
                    )}
                </div>

                {loadingArchive ? (
                    <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)] py-4">
                        <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} /> Reading save files from backup ZIP...
                    </div>
                ) : archiveEntries.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)] py-4">
                        No `.arkprofile` or `.arktribe` files found inside the selected backup archive.
                    </p>
                ) : (
                    <div className="max-h-72 overflow-y-auto custom-scrollbar divide-y divide-[var(--border)] border border-[var(--border)] rounded-lg">
                        {archiveEntries.map((entry) => (
                            <div
                                key={entry.entryPath}
                                className="flex items-center justify-between gap-3 px-4 py-2.5 bg-[var(--bg-deep)] text-xs"
                            >
                                <div className="min-w-0">
                                    <div className="font-mono text-[var(--text-primary)] truncate">{entry.entryPath}</div>
                                    <div className="text-[var(--text-muted)] font-mono tabular-nums text-[11px]">
                                        {entry.kind} • {formatBytes(entry.sizeBytes)}
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    disabled={restoringEntry === entry.entryPath}
                                    onClick={() => handleGranularRestore(entry.entryPath)}
                                    className="px-3 h-8 rounded-md bg-[#30a46c]/15 hover:bg-[#30a46c]/25 text-[#4cc38a] border border-[#30a46c]/30 font-medium flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                                >
                                    {restoringEntry === entry.entryPath ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                    ) : (
                                        <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    )}
                                    Restore file
                                </button>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
