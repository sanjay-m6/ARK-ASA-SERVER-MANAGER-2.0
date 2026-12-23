import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Database as BackupIcon, Plus, RotateCcw, Trash2, Loader2, FileSearch,
    Calendar, Clock, HardDrive, CheckCircle, XCircle, Eye, Shield,
    Settings, ChevronDown, ChevronUp, FolderOpen, LayoutList, GitBranch, Cloud, Upload, Zap
} from 'lucide-react';
import { formatBytes, cn } from '../utils/helpers';
import { invoke } from '@tauri-apps/api/core';
import { Backup } from '../types';
import toast from 'react-hot-toast';
import { useServerStore } from '../stores/serverStore';
import { getAllServers } from '../utils/tauri';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import PageHeader from '../components/ui/PageHeader';
import FilterTabs from '../components/ui/FilterTabs';
import StatTile from '../components/ui/StatTile';
import { getEngineTheme } from '../utils/gameTheme';

import BackupPolicies from '../components/backups/BackupPolicies';
import CloudBackupPanel from '../components/backups/CloudBackupPanel';
import SaveInspectorPanel from '../components/backups/SaveInspectorPanel';
import SelectiveRestoreModal from '../components/backups/SelectiveRestoreModal';

interface BackupOptions {
    includeConfigs: boolean;
    includeSaves: boolean;
    includeMods: boolean;
    includeCluster: boolean;
    compress: boolean;
}

export default function Backups() {
    const { t } = useTranslation();
    const tokens = getEngineTheme('ASA');
    const [backups, setBackups] = useState<Backup[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [isCreating, setIsCreating] = useState(false);
    const { servers, setServers, activeServer } = useServerStore();
    const [selectedServerId, setSelectedServerId] = useState<number | null>(() => activeServer?.id || null);

    useEffect(() => {
        if (activeServer) {
            setSelectedServerId(activeServer.id);
        }
    }, [activeServer]);

    const [showOptions, setShowOptions] = useState(false);
    const [previewBackupId, setPreviewBackupId] = useState<number | null>(null);
    const [previewContents, setPreviewContents] = useState<string[]>([]);
    const [loadingPreview, setLoadingPreview] = useState(false);
    const [backupOptions, setBackupOptions] = useState<BackupOptions>({
        includeConfigs: true,
        includeSaves: true,
        includeMods: false,
        includeCluster: false,
        compress: true,
    });
    const [restoreBackupId, setRestoreBackupId] = useState<number | null>(null);

    const [viewMode, setViewMode] = useState<'list' | 'timeline'>('list');
    const [activeTab, setActiveTab] = useState<'dashboard' | 'browser' | 'policies' | 'cloud' | 'inspector'>('dashboard');
    const [uploadingCloudId, setUploadingCloudId] = useState<number | null>(null);

    const [isAutoEnabled, setIsAutoEnabled] = useState(false);
    const [autoInterval, setAutoInterval] = useState(6);
    const [showAutoMenu, setShowAutoMenu] = useState(false);

    useEffect(() => {
        if (selectedServerId) {
            invoke<any>('get_backup_policy', { serverId: selectedServerId })
                .then((p) => {
                    setIsAutoEnabled(p.enabled);
                    setAutoInterval(p.intervalHours || 6);
                })
                .catch(() => {});
        }
    }, [selectedServerId]);

    const handleToggleAutoBackup = async (enabled: boolean, intervalHours?: number) => {
        if (!selectedServerId) return;
        try {
            const currentPolicy = await invoke<any>('get_backup_policy', { serverId: selectedServerId });
            const updated = {
                ...currentPolicy,
                enabled,
                intervalHours: intervalHours ?? currentPolicy.intervalHours ?? 6,
            };
            await invoke('save_backup_policy', { policy: updated });
            setIsAutoEnabled(enabled);
            if (intervalHours) setAutoInterval(intervalHours);
            toast.success(
                enabled
                    ? t('backups.autoEnabledToast', { hours: intervalHours ?? updated.intervalHours, defaultValue: `Auto backup enabled (${intervalHours ?? updated.intervalHours}h)` })
                    : t('backups.autoDisabledToast', 'Auto backup disabled')
            );
        } catch {
            toast.error(t('backups.autoPolicyFailed', 'Failed to update auto backup policy'));
        }
    };

    const [confirmState, setConfirmState] = useState<{
        action: 'restore' | 'delete' | 'cleanup' | null;
        backupId?: number;
    }>({ action: null });
    const [isConfirmOpen, setIsConfirmOpen] = useState(false);
    const [isConfirmLoading, setIsConfirmLoading] = useState(false);

    useEffect(() => {
        getAllServers().then(setServers).catch(console.error);
    }, [setServers]);

    useEffect(() => {
        if (activeServer) {
            setSelectedServerId(activeServer.id);
        } else if (servers.length > 0 && !selectedServerId) {
            setSelectedServerId(servers[0].id);
        }
    }, [servers, activeServer, selectedServerId]);

    const fetchBackups = async () => {
        if (!selectedServerId) return;

        setIsLoading(true);
        try {
            const data = await invoke<Backup[]>('get_backups', { serverId: selectedServerId });
            setBackups(data);
        } catch (error) {
            console.error('Failed to fetch backups:', error);
            toast.error(t('backups.fetchFailed'));
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchBackups();
    }, [selectedServerId]);

    const handleCreateBackup = async () => {
        if (!selectedServerId) return;

        const opStore = useServerStore.getState();
        const acquired = opStore.beginServerOperation(selectedServerId, 'backing_up', t('backups.creating', 'Creating backup...'));
        setIsCreating(true);
        try {
            await invoke('create_backup', {
                serverId: selectedServerId,
                backupType: 'manual',
                options: {
                    includeConfigs: backupOptions.includeConfigs,
                    includeSaves: backupOptions.includeSaves,
                    includeMods: backupOptions.includeMods,
                    includeCluster: backupOptions.includeCluster,
                    compressionLevel: backupOptions.compress ? 6 : 0,
                }
            });
            toast.success(t('backups.backupCreated'));
            fetchBackups();
            setShowOptions(false);
        } catch (error) {
            console.error('Failed to create backup:', error);
            toast.error(t('backups.createFailed'));
        } finally {
            if (acquired) {
                opStore.endServerOperation(selectedServerId);
            }
            setIsCreating(false);
        }
    };

    const handleRestoreBackup = async (backupId: number) => {
        setIsConfirmLoading(true);
        try {
            await invoke('restore_backup', { backupId });
            toast.success(t('backups.restoreSuccess'));
            fetchBackups();
        } catch (error) {
            console.error('Failed to restore backup:', error);
            const errStr = typeof error === 'string' ? error : (error as any)?.message || String(error);
            toast.error(t('backups.restoreFailed', { error: errStr, defaultValue: `Failed to restore backup: ${errStr}` }));
        } finally {
            setIsConfirmLoading(false);
            setIsConfirmOpen(false);
            setConfirmState({ action: null });
        }
    };

    const handleDeleteBackup = async (backupId: number) => {
        setIsConfirmLoading(true);
        try {
            await invoke('delete_backup', { backupId });
            toast.success(t('backups.deleteSuccess'));
            fetchBackups();
        } catch (error) {
            console.error('Failed to delete backup:', error);
            const errStr = typeof error === 'string' ? error : (error as any)?.message || String(error);
            toast.error(t('backups.deleteFailed', { error: errStr, defaultValue: `Failed to delete backup: ${errStr}` }));
        } finally {
            setIsConfirmLoading(false);
            setIsConfirmOpen(false);
            setConfirmState({ action: null });
        }
    };

    const handleCleanupBackups = async () => {
        if (!selectedServerId) return;

        setIsConfirmLoading(true);
        try {
            await invoke('cleanup_old_backups', { serverId: selectedServerId });
            toast.success(t('backups.cleanupSuccess', 'Old backups removed'));
            fetchBackups();
        } catch (error) {
            console.error('Failed to cleanup backups:', error);
            toast.error(t('backups.cleanupFailed', 'Failed to cleanup old backups'));
        } finally {
            setIsConfirmLoading(false);
            setIsConfirmOpen(false);
            setConfirmState({ action: null });
        }
    };

    const handleRestore = (backupId: number) => {
        setRestoreBackupId(backupId);
    };

    const handleDelete = (backupId: number) => {
        setConfirmState({ action: 'delete', backupId });
        setIsConfirmOpen(true);
    };

    const handleCleanup = () => {
        setConfirmState({ action: 'cleanup' });
        setIsConfirmOpen(true);
    };

    const handlePreview = async (backupId: number) => {
        if (previewBackupId === backupId) {
            setPreviewBackupId(null);
            return;
        }
        setPreviewBackupId(backupId);
        setLoadingPreview(true);
        try {
            const files = await invoke<string[]>('get_backup_contents', { backupId });
            setPreviewContents(files);
        } catch (error) {
            console.error('Failed to get backup contents:', error);
            toast.error(t('backups.previewFailed', 'Failed to read backup contents'));
        } finally {
            setLoadingPreview(false);
        }
    };

    const handleVerify = async (backupId: number) => {
        const loadingToast = toast.loading(t('backups.verifying', 'Verifying backup archive'));
        try {
            const verified = await invoke<boolean>('verify_backup', { backupId });
            toast.dismiss(loadingToast);
            if (verified) {
                toast.success(t('backups.verifySuccess', 'Backup integrity verified'));
            } else {
                toast.error(t('backups.verifyFailed', 'Backup verification failed'));
            }
            fetchBackups();
        } catch (error) {
            toast.dismiss(loadingToast);
            console.error('Failed to verify backup:', error);
            const errStr = typeof error === 'string' ? error : (error as Error)?.message || String(error);
            toast.error(t('backups.verifyError', { error: errStr, defaultValue: `Backup verification failed: ${errStr}` }));
            fetchBackups();
        }
    };

    const handleUploadToCloud = async (backupId: number) => {
        setUploadingCloudId(backupId);
        const toastId = toast.loading(t('backups.uploadingCloud', 'Encrypting and uploading snapshot'));
        try {
            const res = await invoke<{ remoteKey: string; uploadedBytes: number }>('upload_backup_to_cloud', {
                backupId,
                serverType: 'ASA',
            });
            toast.success(`Uploaded to ${res.remoteKey} (${formatBytes(res.uploadedBytes)})`, { id: toastId });
        } catch (error) {
            toast.error(`Cloud upload failed: ${String(error)}`, { id: toastId });
        } finally {
            setUploadingCloudId(null);
        }
    };

    const handleConfirmAction = () => {
        if (confirmState.action === 'restore' && confirmState.backupId !== undefined) {
            handleRestoreBackup(confirmState.backupId);
        } else if (confirmState.action === 'delete' && confirmState.backupId !== undefined) {
            handleDeleteBackup(confirmState.backupId);
        } else if (confirmState.action === 'cleanup') {
            handleCleanupBackups();
        }
    };

    const totalSize = backups.reduce((acc, b) => acc + (b.size || 0), 0);
    const lastBackup = backups.length > 0 ? backups[0] : null;

    const tabItems = [
        { id: 'dashboard' as const, label: t('backups.tabDashboard', 'Overview'), icon: LayoutList },
        { id: 'browser' as const, label: t('backups.tabBrowser', 'Snapshots'), icon: HardDrive, count: backups.length },
        { id: 'policies' as const, label: t('backups.tabPolicies', 'Policies'), icon: Shield },
        { id: 'cloud' as const, label: t('backups.tabCloud', 'Cloud sync'), icon: Cloud },
        { id: 'inspector' as const, label: t('backups.tabInspector', 'Save inspector'), icon: FileSearch },
    ];

    return (
        <div className="space-y-6">
            <PageHeader
                title={t('backups.title', 'Backups & recovery')}
                subtitle={t('backups.subtitle', 'Manage local snapshots, retention schedules, encrypted cloud sync, and save inspection')}
                icon={BackupIcon}
                engine="ASA"
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        {/* Quick Auto Backup */}
                        <div className="relative">
                            <button
                                type="button"
                                onClick={() => setShowAutoMenu(!showAutoMenu)}
                                className={cn(
                                    'flex items-center gap-2 px-3 h-9 rounded-[8px] transition-colors font-medium text-xs border cursor-pointer',
                                    isAutoEnabled
                                        ? cn(tokens.accentSoftBg, tokens.accentBorder, tokens.accentText)
                                        : 'bg-[var(--bg-deep)] text-[var(--text-secondary)] border-[var(--border)] hover:text-[var(--text-primary)]'
                                )}
                            >
                                <Clock className="w-4 h-4" strokeWidth={1.5} />
                                <span className="tabular-nums">
                                    {isAutoEnabled
                                        ? t('backups.autoOnShort', { hours: autoInterval, defaultValue: `Auto: ${autoInterval}h` })
                                        : t('backups.autoOff', 'Auto: off')}
                                </span>
                                <ChevronDown className={cn('w-3.5 h-3.5 transition-transform', showAutoMenu && 'rotate-180')} strokeWidth={1.5} />
                            </button>

                            {showAutoMenu && (
                                <div className="absolute right-0 mt-1.5 w-64 bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl shadow-xl z-50 overflow-hidden p-3 space-y-2">
                                    <div className="flex items-center justify-between pb-2 border-b border-[var(--border)]">
                                        <span className="text-xs font-medium text-[var(--text-primary)]">{t('backups.automatedBackup', 'Automated backup')}</span>
                                        <span
                                            className={cn(
                                                'text-xs font-medium px-2 py-0.5 rounded-[4px] border',
                                                isAutoEnabled
                                                    ? cn(tokens.accentSoftBg, tokens.accentBorder, tokens.accentText)
                                                    : 'bg-[var(--bg-deep)] text-[var(--text-muted)] border-[var(--border)]'
                                            )}
                                        >
                                            {isAutoEnabled ? t('backups.activeUpper', 'Active') : t('backups.disabledUpper', 'Off')}
                                        </span>
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => {
                                            handleToggleAutoBackup(!isAutoEnabled);
                                            setShowAutoMenu(false);
                                        }}
                                        className={cn(
                                            'w-full flex items-center justify-center px-3 h-8 rounded-[6px] text-xs font-medium transition-colors border cursor-pointer',
                                            isAutoEnabled
                                                ? 'bg-rose-500/12 text-rose-500 dark:text-[#e5484d] border-rose-500/25 hover:bg-rose-500/20'
                                                : tokens.primaryButton
                                        )}
                                    >
                                        <span>{isAutoEnabled ? t('backups.disableAuto', 'Disable auto backup') : t('backups.enableAutoNow', 'Enable auto backup')}</span>
                                    </button>

                                    <div className="pt-2 border-t border-[var(--border)] space-y-1">
                                        <span className="text-xs text-[var(--text-muted)] px-1 block">{t('backups.quickPresets', 'Interval presets')}</span>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                handleToggleAutoBackup(true, 1);
                                                setShowAutoMenu(false);
                                            }}
                                            className="w-full text-left px-2.5 h-8 rounded-[6px] text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] transition-colors flex items-center justify-between cursor-pointer"
                                        >
                                            <span className="flex items-center gap-2"><Zap className="w-3.5 h-3.5 text-amber-500" strokeWidth={1.5} /> {t('backups.presetHigh', 'High protection')}</span>
                                            <span className="font-mono text-[var(--text-muted)]">1h</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                handleToggleAutoBackup(true, 6);
                                                setShowAutoMenu(false);
                                            }}
                                            className="w-full text-left px-2.5 h-8 rounded-[6px] text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] transition-colors flex items-center justify-between cursor-pointer"
                                        >
                                            <span className="flex items-center gap-2"><Shield className="w-3.5 h-3.5 text-sky-500" strokeWidth={1.5} /> {t('backups.presetBalanced', 'Balanced')}</span>
                                            <span className="font-mono text-[var(--text-muted)]">6h</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                handleToggleAutoBackup(true, 24);
                                                setShowAutoMenu(false);
                                            }}
                                            className="w-full text-left px-2.5 h-8 rounded-[6px] text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] transition-colors flex items-center justify-between cursor-pointer"
                                        >
                                            <span className="flex items-center gap-2"><HardDrive className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} /> {t('backups.presetStorage', 'Storage saver')}</span>
                                            <span className="font-mono text-[var(--text-muted)]">24h</span>
                                        </button>
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => {
                                            setActiveTab('policies');
                                            setShowAutoMenu(false);
                                        }}
                                        className={cn('w-full text-center py-1.5 text-xs font-medium border-t border-[var(--border)] pt-2 block cursor-pointer', tokens.accentText)}
                                    >
                                        {t('backups.configurePolicies', 'Open retention policies')}
                                    </button>
                                </div>
                            )}
                        </div>

                        {/* Create Backup */}
                        <div className="relative">
                            <button
                                type="button"
                                onClick={() => setShowOptions(!showOptions)}
                                className={cn('flex items-center gap-1.5 px-3.5 h-9 rounded-[8px] transition-colors text-xs cursor-pointer', tokens.primaryButton)}
                            >
                                <Plus className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('backups.createBackup')}</span>
                                <ChevronDown className={cn('w-3.5 h-3.5 transition-transform', showOptions && 'rotate-180')} strokeWidth={1.5} />
                            </button>

                            {showOptions && (
                                <div className="absolute right-0 mt-1.5 w-72 bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl shadow-xl z-50 overflow-hidden">
                                    <div className="px-4 py-3 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                                        <h4 className="font-medium text-xs text-[var(--text-primary)] flex items-center gap-2">
                                            <Settings className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                                            <span>{t('backups.options')}</span>
                                        </h4>
                                    </div>
                                    <div className="p-4 space-y-3">
                                        <label className="flex items-center justify-between cursor-pointer">
                                            <span className="text-[var(--text-secondary)] text-xs">{t('backups.includeConfigs')}</span>
                                            <input
                                                type="checkbox"
                                                checked={backupOptions.includeConfigs}
                                                onChange={(e) => setBackupOptions({ ...backupOptions, includeConfigs: e.target.checked })}
                                                className="w-4 h-4 rounded accent-sky-500 cursor-pointer"
                                            />
                                        </label>
                                        <label className="flex items-center justify-between cursor-pointer">
                                            <span className="text-[var(--text-secondary)] text-xs">{t('backups.includeSaves')}</span>
                                            <input
                                                type="checkbox"
                                                checked={backupOptions.includeSaves}
                                                onChange={(e) => setBackupOptions({ ...backupOptions, includeSaves: e.target.checked })}
                                                className="w-4 h-4 rounded accent-sky-500 cursor-pointer"
                                            />
                                        </label>
                                        <label className="flex items-center justify-between cursor-pointer">
                                            <span className="text-[var(--text-secondary)] text-xs">{t('backups.includeMods')}</span>
                                            <input
                                                type="checkbox"
                                                checked={backupOptions.includeMods}
                                                onChange={(e) => setBackupOptions({ ...backupOptions, includeMods: e.target.checked })}
                                                className="w-4 h-4 rounded accent-sky-500 cursor-pointer"
                                            />
                                        </label>
                                        <label className="flex items-center justify-between cursor-pointer">
                                            <span className="text-[var(--text-secondary)] text-xs">{t('backups.includeCluster', 'Include shared cluster data')}</span>
                                            <input
                                                type="checkbox"
                                                checked={backupOptions.includeCluster}
                                                onChange={(e) => setBackupOptions({ ...backupOptions, includeCluster: e.target.checked })}
                                                className="w-4 h-4 rounded accent-sky-500 cursor-pointer"
                                            />
                                        </label>
                                        <label className="flex items-center justify-between cursor-pointer">
                                            <span className="text-[var(--text-secondary)] text-xs">{t('backups.compress')}</span>
                                            <input
                                                type="checkbox"
                                                checked={backupOptions.compress}
                                                onChange={(e) => setBackupOptions({ ...backupOptions, compress: e.target.checked })}
                                                className="w-4 h-4 rounded accent-sky-500 cursor-pointer"
                                            />
                                        </label>
                                    </div>
                                    <div className="p-3 border-t border-[var(--border)] bg-[var(--bg-deep)]">
                                        <button
                                            type="button"
                                            onClick={handleCreateBackup}
                                            disabled={isCreating}
                                            className={cn('w-full flex items-center justify-center gap-2 h-9 rounded-[8px] transition-colors text-xs cursor-pointer disabled:opacity-50', tokens.primaryButton)}
                                        >
                                            {isCreating ? (
                                                <>
                                                    <Loader2 className="w-4 h-4 animate-spin" />
                                                    <span>{t('backups.creating')}</span>
                                                </>
                                            ) : (
                                                <>
                                                    <Plus className="w-4 h-4" strokeWidth={1.5} />
                                                    <span>{t('backups.createNow')}</span>
                                                </>
                                            )}
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                }
            />

            {/* Unified Nested Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <FilterTabs
                    items={tabItems}
                    value={activeTab}
                    onChange={setActiveTab}
                    engine="ASA"
                />

                {(activeTab === 'dashboard' || activeTab === 'browser') && backups.length > 0 && (
                    <FilterTabs
                        items={[
                            { id: 'list', label: t('backups.listView', 'List'), icon: LayoutList },
                            { id: 'timeline', label: t('backups.timelineView', 'Timeline'), icon: GitBranch },
                        ]}
                        value={viewMode}
                        onChange={(v) => setViewMode(v as 'list' | 'timeline')}
                        engine="ASA"
                    />
                )}
            </div>

            {activeTab === 'policies' && <BackupPolicies serverId={selectedServerId} />}
            {activeTab === 'cloud' && <CloudBackupPanel serverId={selectedServerId} onDownloaded={fetchBackups} />}
            {activeTab === 'inspector' && (
                <SaveInspectorPanel serverId={selectedServerId} serverType="ASA" backups={backups} />
            )}

            {(activeTab === 'dashboard' || activeTab === 'browser') && (
                <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        <StatTile
                            label={t('backups.totalBackups', 'Total backups')}
                            value={backups.length}
                            tone="asa"
                        />
                        <StatTile
                            label={t('backups.storageUsed', 'Storage used')}
                            value={formatBytes(totalSize)}
                            tone="neutral"
                        />
                        <StatTile
                            label={t('backups.lastBackup', 'Last backup')}
                            value={lastBackup ? new Date(lastBackup.createdAt).toLocaleDateString() : t('common.never', 'Never')}
                            tone="positive"
                        />
                        <div className="p-4 rounded-xl bg-[var(--surface)] border border-[var(--border)] flex items-center">
                            <button
                                type="button"
                                onClick={handleCleanup}
                                className="w-full h-10 flex items-center justify-center gap-2 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors border border-[var(--border)] text-xs font-medium cursor-pointer"
                            >
                                <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('backups.cleanupOld', 'Cleanup old')}</span>
                            </button>
                        </div>
                    </div>

                    <div className="space-y-4">
                        {isLoading ? (
                            <div className="flex justify-center py-16">
                                <Loader2 className={cn('w-7 h-7 animate-spin', tokens.accentText)} />
                            </div>
                        ) : backups.length === 0 ? (
                            <div className="text-center py-12 px-6 rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                                <div className={cn('w-12 h-12 rounded-xl flex items-center justify-center border mx-auto mb-3', tokens.accentSoftBg, tokens.accentBorder, tokens.accentText)}>
                                    <Shield className="w-5 h-5" strokeWidth={1.5} />
                                </div>
                                <h3 className="text-base font-medium text-[var(--text-primary)] mb-1">{t('backups.noBackups', 'No backups found')}</h3>
                                <p className="text-[var(--text-secondary)] max-w-md mx-auto mb-5 text-xs">
                                    {t('backups.emptyDesc', 'Create a manual snapshot or enable scheduled retention policies for your server saves.')}
                                </p>

                                <div className="flex flex-wrap items-center justify-center gap-2.5">
                                    <button
                                        type="button"
                                        onClick={handleCreateBackup}
                                        disabled={isCreating}
                                        className={cn('flex items-center gap-1.5 px-4 h-9 rounded-[8px] transition-colors text-xs cursor-pointer', tokens.primaryButton)}
                                    >
                                        {isCreating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" strokeWidth={1.5} />}
                                        <span>{t('backups.createFirstBtn', 'Create first backup')}</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setActiveTab('policies')}
                                        className="flex items-center gap-1.5 px-4 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] font-medium rounded-[8px] border border-[var(--border)] transition-colors text-xs cursor-pointer"
                                    >
                                        <Settings className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                        <span>{t('backups.setupPresets', 'Configure policy')}</span>
                                    </button>
                                </div>
                            </div>
                        ) : viewMode === 'timeline' ? (
                            <div className="relative">
                                <div className="absolute left-5 top-5 bottom-5 w-px bg-[var(--border-hover)] z-0" />

                                {(() => {
                                    const grouped: Record<string, Backup[]> = {};
                                    for (const b of backups) {
                                        const dateKey = new Date(b.createdAt).toLocaleDateString();
                                        if (!grouped[dateKey]) grouped[dateKey] = [];
                                        grouped[dateKey].push(b);
                                    }
                                    return Object.entries(grouped).map(([date, dayBackups]) => {
                                        const dayTotalSize = dayBackups.reduce((acc, curr) => acc + curr.size, 0);
                                        return (
                                            <div key={date} className="mb-8 relative">
                                                <div className="flex items-center gap-3 mb-4 relative z-10">
                                                    <div className={cn('w-10 h-10 rounded-[10px] flex items-center justify-center border shrink-0', tokens.accentSoftBg, tokens.accentBorder, tokens.accentText)}>
                                                        <Calendar className="w-4 h-4" strokeWidth={1.5} />
                                                    </div>
                                                    <div className="px-3.5 py-2 rounded-[10px] border border-[var(--border)] flex items-center gap-3 bg-[var(--surface)]">
                                                        <div>
                                                            <p className="text-sm font-medium text-[var(--text-primary)] leading-none">{date}</p>
                                                            <p className="text-xs font-mono tabular-nums text-[var(--text-muted)] mt-1">
                                                                {t('backups.snapshotCount', { count: dayBackups.length, defaultValue: `${dayBackups.length} snapshot(s)` })}
                                                            </p>
                                                        </div>
                                                        <div className="h-5 w-px bg-[var(--border)]" />
                                                        <span className="text-xs font-mono tabular-nums text-[var(--text-secondary)]">
                                                            {formatBytes(dayTotalSize)}
                                                        </span>
                                                    </div>
                                                </div>

                                                <div className="ml-12 space-y-3">
                                                    {dayBackups.map((backup) => {
                                                        const isManual = backup.backupType === 'manual';
                                                        return (
                                                            <div key={backup.id} className="relative">
                                                                <div
                                                                    className={cn(
                                                                        'absolute -left-[33px] top-6 w-2.5 h-2.5 rounded-full border-2 border-[var(--bg-primary)] z-10',
                                                                        isManual ? 'bg-amber-500' : 'bg-sky-500'
                                                                    )}
                                                                />

                                                                <div className="bg-[var(--surface)] rounded-xl p-4 border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors">
                                                                    <div className="flex flex-wrap items-center justify-between gap-4">
                                                                        <div className="flex items-center gap-3">
                                                                            <span
                                                                                className={cn(
                                                                                    'px-2 py-0.5 rounded-[4px] text-xs font-medium border',
                                                                                    isManual
                                                                                        ? 'bg-amber-500/12 text-amber-600 dark:text-amber-400 border-amber-500/25'
                                                                                        : 'bg-sky-500/12 text-sky-600 dark:text-sky-400 border-sky-500/25'
                                                                                )}
                                                                            >
                                                                                {t(`backups.type.${backup.backupType}`, backup.backupType)}
                                                                            </span>

                                                                            <div>
                                                                                <div className="flex items-center gap-2">
                                                                                    <h4 className="font-medium text-[var(--text-primary)] text-sm">
                                                                                        {isManual ? t('backups.manualSnapshot', 'Manual snapshot') : t('backups.automatedScheduled', 'Scheduled backup')}
                                                                                    </h4>
                                                                                    {backup.verified && (
                                                                                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-[#4cc38a]">
                                                                                            <CheckCircle className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                                            <span>{t('backups.verified', 'Verified')}</span>
                                                                                        </span>
                                                                                    )}
                                                                                </div>
                                                                                <div className="flex items-center gap-2.5 text-xs text-[var(--text-muted)] mt-1 font-mono tabular-nums">
                                                                                    <span className="flex items-center gap-1">
                                                                                        <Clock className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                                        {new Date(backup.createdAt).toLocaleTimeString()}
                                                                                    </span>
                                                                                    <span>/</span>
                                                                                    <span className="text-[var(--text-secondary)]">
                                                                                        {formatBytes(backup.size)}
                                                                                    </span>
                                                                                </div>
                                                                            </div>
                                                                        </div>

                                                                        <div className="flex items-center gap-2">
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => handlePreview(backup.id)}
                                                                                className="px-2.5 h-8 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[6px] border border-[var(--border)] transition-colors text-xs flex items-center gap-1.5 cursor-pointer"
                                                                                title={t('backups.preview')}
                                                                            >
                                                                                <Eye className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                                <span className="hidden sm:inline">{t('backups.previewShort', 'Preview')}</span>
                                                                            </button>

                                                                            <button
                                                                                type="button"
                                                                                onClick={() => handleVerify(backup.id)}
                                                                                className="px-2.5 h-8 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[6px] border border-[var(--border)] transition-colors text-xs flex items-center gap-1.5 cursor-pointer"
                                                                                title={t('backups.verify')}
                                                                            >
                                                                                <Shield className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                                <span className="hidden sm:inline">{t('backups.verifyShort', 'Verify')}</span>
                                                                            </button>

                                                                            <button
                                                                                type="button"
                                                                                onClick={() => handleRestore(backup.id)}
                                                                                className="flex items-center gap-1.5 px-3 h-8 bg-[#4cc38a] hover:bg-emerald-400 text-slate-950 font-medium rounded-[6px] text-xs transition-colors cursor-pointer"
                                                                            >
                                                                                <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                                <span>{t('backups.restoreBackup', 'Restore')}</span>
                                                                            </button>

                                                                            <button
                                                                                type="button"
                                                                                onClick={() => handleDelete(backup.id)}
                                                                                className="w-8 h-8 flex items-center justify-center bg-[var(--bg-deep)] hover:bg-rose-500/12 hover:text-rose-500 text-[var(--text-muted)] rounded-[6px] border border-[var(--border)] transition-colors cursor-pointer"
                                                                                title={t('backups.deleteBackup', 'Delete backup')}
                                                                            >
                                                                                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                            </button>
                                                                        </div>
                                                                    </div>

                                                                    <div className="flex flex-wrap items-center gap-1.5 mt-3 pt-2.5 border-t border-[var(--border)] text-xs text-[var(--text-muted)]">
                                                                        <span className="mr-1">{t('backups.targets', 'Included')}:</span>
                                                                        {backup.includesConfigs && <span className="px-2 py-0.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[4px] font-mono">Configs</span>}
                                                                        {backup.includesSaves && <span className="px-2 py-0.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[4px] font-mono">Saves</span>}
                                                                        {backup.includesMods && <span className="px-2 py-0.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[4px] font-mono">Mods</span>}
                                                                        {backup.includesCluster && <span className="px-2 py-0.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[4px] font-mono">Cluster</span>}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        );
                                    });
                                })()}
                            </div>
                        ) : (
                            <div className="grid gap-3">
                                {backups.map((backup) => (
                                    <div
                                        key={backup.id}
                                        className="bg-[var(--surface)] rounded-xl p-4 hover:border-[var(--border-hover)] transition-colors border border-[var(--border)]"
                                    >
                                        <div className="flex flex-wrap items-center justify-between gap-4">
                                            <div className="flex items-center gap-3.5">
                                                <div className={cn('w-10 h-10 rounded-[10px] flex items-center justify-center border', tokens.accentSoftBg, tokens.accentBorder, tokens.accentText)}>
                                                    <BackupIcon className="w-4 h-4" strokeWidth={1.5} />
                                                </div>
                                                <div>
                                                    <div className="flex items-center gap-2 mb-1">
                                                        <h3 className="font-medium text-[var(--text-primary)] text-sm">
                                                            {backup.backupType === 'manual' ? t('backups.manualServerBackup', 'Manual server backup') : t('backups.autoServerBackup', 'Scheduled backup')}
                                                        </h3>
                                                        {backup.verified ? (
                                                            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-[#4cc38a]">
                                                                <CheckCircle className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                <span>{t('backups.verified', 'Verified')}</span>
                                                            </span>
                                                        ) : (
                                                            <span className="inline-flex items-center gap-1 text-xs text-[var(--text-muted)]">
                                                                <XCircle className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                <span>{t('backups.unverified', 'Unverified')}</span>
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)] font-mono tabular-nums">
                                                        <span className="flex items-center gap-1">
                                                            <Calendar className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                            {new Date(backup.createdAt).toLocaleDateString()}
                                                        </span>
                                                        <span className="flex items-center gap-1">
                                                            <Clock className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                            {new Date(backup.createdAt).toLocaleTimeString()}
                                                        </span>
                                                        <span className="text-[var(--text-secondary)]">
                                                            {formatBytes(backup.size)}
                                                        </span>
                                                    </div>
                                                </div>
                                            </div>

                                            <div className="flex items-center gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => handlePreview(backup.id)}
                                                    className="px-2.5 h-8 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[6px] border border-[var(--border)] transition-colors text-xs flex items-center gap-1.5 cursor-pointer"
                                                    title={t('backups.preview')}
                                                >
                                                    <Eye className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                    <span className="hidden sm:inline">{t('backups.previewShort', 'Preview')}</span>
                                                </button>

                                                <button
                                                    type="button"
                                                    onClick={() => handleVerify(backup.id)}
                                                    className="px-2.5 h-8 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[6px] border border-[var(--border)] transition-colors text-xs flex items-center gap-1.5 cursor-pointer"
                                                    title={t('backups.verify')}
                                                >
                                                    <Shield className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                    <span className="hidden sm:inline">{t('backups.verifyShort', 'Verify')}</span>
                                                </button>

                                                <button
                                                    type="button"
                                                    onClick={() => handleUploadToCloud(backup.id)}
                                                    disabled={uploadingCloudId === backup.id}
                                                    className="px-2.5 h-8 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[6px] border border-[var(--border)] transition-colors text-xs flex items-center gap-1.5 cursor-pointer"
                                                    title={t('backups.uploadCloud', 'Upload encrypted snapshot to cloud')}
                                                >
                                                    {uploadingCloudId === backup.id ? (
                                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                    ) : (
                                                        <Upload className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                    )}
                                                    <span className="hidden sm:inline">{t('backups.cloudShort', 'Cloud')}</span>
                                                </button>

                                                <button
                                                    type="button"
                                                    onClick={() => handleRestore(backup.id)}
                                                    className="flex items-center gap-1.5 px-3 h-8 bg-[#4cc38a] hover:bg-emerald-400 text-slate-950 font-medium rounded-[6px] text-xs transition-colors cursor-pointer"
                                                >
                                                    <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                    <span>{t('backups.restoreBackup', 'Restore')}</span>
                                                </button>

                                                <button
                                                    type="button"
                                                    onClick={() => handleDelete(backup.id)}
                                                    className="w-8 h-8 flex items-center justify-center bg-[var(--bg-deep)] hover:bg-rose-500/12 hover:text-rose-500 text-[var(--text-muted)] rounded-[6px] border border-[var(--border)] transition-colors cursor-pointer"
                                                    title={t('backups.deleteBackup', 'Delete backup')}
                                                >
                                                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                </button>
                                            </div>
                                        </div>

                                        {previewBackupId === backup.id && (
                                            <div className="mt-3 pt-3 border-t border-[var(--border)]">
                                                <div className="flex items-center justify-between mb-2">
                                                    <h4 className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-1.5">
                                                        <FolderOpen className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                        <span>{t('backups.contents')}</span>
                                                    </h4>
                                                    <button
                                                        type="button"
                                                        onClick={() => setPreviewBackupId(null)}
                                                        className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                                    >
                                                        <ChevronUp className="w-4 h-4" strokeWidth={1.5} />
                                                    </button>
                                                </div>
                                                {loadingPreview ? (
                                                    <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] py-3">
                                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                        <span>{t('common.loading', 'Loading')}</span>
                                                    </div>
                                                ) : (
                                                    <div className="bg-[var(--bg-deep)] rounded-[8px] p-3 max-h-48 overflow-y-auto font-mono text-xs border border-[var(--border)] text-[var(--text-secondary)]">
                                                        {previewContents.length === 0 ? (
                                                            <p className="text-[var(--text-muted)]">{t('backups.noFiles')}</p>
                                                        ) : (
                                                            previewContents.slice(0, 50).map((file, idx) => (
                                                                <div key={idx} className="py-0.5 hover:text-[var(--text-primary)]">
                                                                    {file}
                                                                </div>
                                                            ))
                                                        )}
                                                        {previewContents.length > 50 && (
                                                            <p className="text-[var(--text-muted)] mt-2">{t('backups.moreFiles', { count: previewContents.length - 50 })}</p>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </>
            )}

            <ConfirmDialog
                isOpen={isConfirmOpen}
                onClose={() => {
                    if (isConfirmLoading) return;
                    setIsConfirmOpen(false);
                    setConfirmState({ action: null });
                }}
                onConfirm={handleConfirmAction}
                isLoading={isConfirmLoading}
                title={
                    confirmState.action === 'delete'
                        ? t('backups.confirmDeleteTitle', 'Delete backup?')
                        : confirmState.action === 'restore'
                            ? t('backups.confirmRestoreTitle', 'Restore backup?')
                            : t('backups.confirmCleanupTitle', 'Clean old backups?')
                }
                message={
                    confirmState.action === 'delete'
                        ? t('backups.confirmDeleteMsg')
                        : confirmState.action === 'restore'
                            ? t('backups.confirmRestoreMsg')
                            : t('backups.confirmCleanup')
                }
                confirmText={
                    confirmState.action === 'delete'
                        ? t('backups.deleteNow', 'Delete')
                        : confirmState.action === 'restore'
                            ? t('backups.restoreNow', 'Restore')
                            : t('backups.cleanupNow', 'Clean')
                }
                variant={confirmState.action === 'restore' ? 'warning' : 'danger'}
            />

            {selectedServerId !== null && restoreBackupId !== null && (
                <SelectiveRestoreModal
                    isOpen={restoreBackupId !== null}
                    onClose={() => setRestoreBackupId(null)}
                    serverId={selectedServerId}
                    backupId={restoreBackupId}
                    isAse={false}
                    onRestored={fetchBackups}
                />
            )}
        </div>
    );
}
