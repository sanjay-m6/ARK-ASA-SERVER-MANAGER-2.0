import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Shield, Save, Clock, HardDrive, Server, Loader2, Info,
    Zap, ShieldCheck, Play, Check, Sliders, Bell,
    FolderOpen, Folder, RotateCcw
} from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import toast from 'react-hot-toast';
import { BackupPolicy } from '../../types';
import { getPlatformInfo } from '../../platform/platform';
import { cn } from '../../utils/helpers';
import { NumberInput } from '../ui/NumberInput';
import { getEngineTheme } from '../../utils/gameTheme';

interface BackupPoliciesProps {
    serverId: number | null;
}

type PresetType = 'high_protection' | 'balanced' | 'storage_saver' | 'on_event' | 'custom';

export default function BackupPolicies({ serverId }: BackupPoliciesProps) {
    const { t } = useTranslation();
    const tokens = getEngineTheme('ASA');
    const [policy, setPolicy] = useState<BackupPolicy | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [isTestingWebhook, setIsTestingWebhook] = useState(false);
    const [isTriggeringNow, setIsTriggeringNow] = useState(false);
    const [activePreset, setActivePreset] = useState<PresetType>('balanced');
    const [defaultBackupDir, setDefaultBackupDir] = useState<string>('C:/ASA_Backups');

    const [targets, setTargets] = useState({
        saves: true,
        configs: true,
        mods: false,
        logs: false,
    });

    useEffect(() => {
        getPlatformInfo().then((info) => {
            if (info?.defaultBackupDir) {
                setDefaultBackupDir(info.defaultBackupDir);
            }
        }).catch(console.error);
    }, []);

    useEffect(() => {
        if (!serverId) return;

        const fetchPolicy = async () => {
            setIsLoading(true);
            try {
                const data = await invoke<BackupPolicy>('get_backup_policy', { serverId });
                setPolicy(data);
                detectPreset(data);
            } catch (err) {
                console.error('Failed to fetch policy:', err);
                toast.error(t('backupPolicies.fetchFailed', 'Failed to fetch backup policies'));
            } finally {
                setIsLoading(false);
            }
        };
        fetchPolicy();
    }, [serverId]);

    const detectPreset = (p: BackupPolicy) => {
        if (p.intervalHours === 1 && p.retentionDays >= 30 && p.backupBeforeUpdate && p.backupBeforeRestart) {
            setActivePreset('high_protection');
        } else if (p.intervalHours === 6 && p.retentionDays === 14 && p.backupBeforeUpdate && p.backupBeforeRestart) {
            setActivePreset('balanced');
        } else if (p.intervalHours === 24 && p.retentionDays <= 7 && !p.backupBeforeUpdate) {
            setActivePreset('storage_saver');
        } else if (p.backupBeforeUpdate && p.backupBeforeRestart && p.intervalHours >= 12) {
            setActivePreset('on_event');
        } else {
            setActivePreset('custom');
        }
    };

    const applyPreset = (preset: PresetType) => {
        if (!policy) return;
        setActivePreset(preset);

        switch (preset) {
            case 'high_protection':
                setPolicy({
                    ...policy,
                    enabled: true,
                    intervalHours: 1,
                    retentionDays: 30,
                    retentionCount: 50,
                    storageQuotaGb: 100,
                    backupBeforeUpdate: true,
                    backupBeforeRestart: true,
                    compressionEnabled: true,
                });
                toast.success(t('backupPolicies.appliedHigh', 'Applied High protection preset (1h)'));
                break;
            case 'balanced':
                setPolicy({
                    ...policy,
                    enabled: true,
                    intervalHours: 6,
                    retentionDays: 14,
                    retentionCount: 20,
                    storageQuotaGb: 50,
                    backupBeforeUpdate: true,
                    backupBeforeRestart: true,
                    compressionEnabled: true,
                });
                toast.success(t('backupPolicies.appliedBalanced', 'Applied Balanced preset (6h)'));
                break;
            case 'storage_saver':
                setPolicy({
                    ...policy,
                    enabled: true,
                    intervalHours: 24,
                    retentionDays: 7,
                    retentionCount: 10,
                    storageQuotaGb: 20,
                    backupBeforeUpdate: false,
                    backupBeforeRestart: true,
                    compressionEnabled: true,
                });
                toast.success(t('backupPolicies.appliedStorage', 'Applied Storage saver preset (24h)'));
                break;
            case 'on_event':
                setPolicy({
                    ...policy,
                    enabled: true,
                    intervalHours: 12,
                    retentionDays: 14,
                    retentionCount: 15,
                    storageQuotaGb: 40,
                    backupBeforeUpdate: true,
                    backupBeforeRestart: true,
                    compressionEnabled: true,
                });
                toast.success(t('backupPolicies.appliedOnEvent', 'Applied On-event preset'));
                break;
            case 'custom':
                break;
        }
    };

    const handleSave = async () => {
        if (!policy || !serverId) return;

        setIsSaving(true);
        try {
            await invoke('save_backup_policy', { policy });
            toast.success(t('backupPolicies.saved', 'Backup policies saved'));
        } catch (err) {
            console.error('Failed to save policy:', err);
            const message = err instanceof Error ? err.message : JSON.stringify(err);
            toast.error(t('backupPolicies.saveFailed', { error: message }));
        } finally {
            setIsSaving(false);
        }
    };

    const handleTriggerBackupNow = async () => {
        if (!serverId) return;
        setIsTriggeringNow(true);
        try {
            await invoke('create_backup', {
                serverId,
                backupType: 'scheduled',
                options: {
                    includeConfigs: targets.configs,
                    includeSaves: targets.saves,
                    includeMods: targets.mods,
                    includeCluster: false,
                    compressionLevel: (policy?.compressionEnabled ?? true) ? 6 : 0,
                },
            });
            toast.success(t('backupPolicies.backupCreated', 'Scheduled backup created'));
        } catch (err) {
            console.error('Failed to create backup:', err);
            toast.error(t('backupPolicies.backupFailed', { error: err instanceof Error ? err.message : String(err), defaultValue: 'Failed to create backup: {{error}}' }));
        } finally {
            setIsTriggeringNow(false);
        }
    };

    const handleTestWebhook = async () => {
        if (!policy?.discordWebhook) {
            toast.error(t('backupPolicies.enterWebhookFirst', 'Enter a Discord webhook URL first'));
            return;
        }
        setIsTestingWebhook(true);
        try {
            const resp = await fetch(policy.discordWebhook, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    embeds: [{
                        title: `ASA Server Manager — ${t('backupPolicies.webhookTestTitle', 'Backup Notification')}`,
                        description: t('backupPolicies.webhookTestDesc', 'Automated backup webhook verification succeeded.'),
                        color: 944233,
                        timestamp: new Date().toISOString(),
                    }]
                })
            });
            if (resp.ok) {
                toast.success(t('backupPolicies.webhookTestSent', 'Discord webhook test delivered'));
            } else {
                toast.error(t('backupPolicies.webhookStatus', { status: resp.status, defaultValue: 'Discord API returned status {{status}}' }));
            }
        } catch (err) {
            toast.error(t('backupPolicies.webhookTestFailed', { error: err instanceof Error ? err.message : String(err), defaultValue: 'Failed to send webhook test: {{error}}' }));
        } finally {
            setIsTestingWebhook(false);
        }
    };

    const handleBrowseBackupDir = async () => {
        try {
            const selected = await invoke<string | null>('select_folder', {
                title: t('backupPolicies.selectLocation', 'Select backup directory'),
            });
            if (selected) {
                setPolicy({ ...policy!, customBackupDir: selected });
                setActivePreset('custom');
                toast.success(t('backupPolicies.locationSet', { path: selected, defaultValue: `Backup directory set to ${selected}` }));
            }
        } catch (err) {
            console.error('Failed to select folder:', err);
            toast.error(t('backupPolicies.selectDirFailed', 'Failed to select backup directory'));
        }
    };

    const handleResetBackupDir = () => {
        if (!policy) return;
        setPolicy({ ...policy, customBackupDir: undefined });
        setActivePreset('custom');
        toast.success(t('backupPolicies.locationReset', 'Backup directory reset to default'));
    };

    if (!serverId) return null;

    if (isLoading) {
        return (
            <div className="flex justify-center items-center py-16">
                <Loader2 className={cn('w-7 h-7 animate-spin', tokens.accentText)} />
            </div>
        );
    }

    if (!policy) return null;

    const presets = [
        {
            id: 'high_protection' as const,
            title: t('backupPolicies.presetHigh', 'High protection'),
            desc: t('backupPolicies.presetHighDesc', 'Hourly snapshots, 30-day retention, 100 GB cap'),
            tag: t('backupPolicies.presetHighTag', 'Active servers'),
            icon: Zap,
        },
        {
            id: 'balanced' as const,
            title: t('backupPolicies.presetBalanced', 'Balanced'),
            desc: t('backupPolicies.presetBalancedDesc', 'Every 6 hours, 14-day retention, 50 GB cap'),
            tag: t('backupPolicies.presetBalancedTag', 'Recommended'),
            icon: ShieldCheck,
        },
        {
            id: 'storage_saver' as const,
            title: t('backupPolicies.presetStorage', 'Storage saver'),
            desc: t('backupPolicies.presetStorageDesc', 'Daily snapshots, 7-day retention, 20 GB cap'),
            tag: t('backupPolicies.presetStorageTag', 'Low disk'),
            icon: HardDrive,
        },
        {
            id: 'on_event' as const,
            title: t('backupPolicies.presetOnEvent', 'On event'),
            desc: t('backupPolicies.presetOnEventDesc', 'Before scheduled restarts and Steam updates'),
            tag: t('backupPolicies.presetOnEventTag', 'Maintenance'),
            icon: Clock,
        },
        {
            id: 'custom' as const,
            title: t('backupPolicies.presetCustom', 'Custom'),
            desc: t('backupPolicies.presetCustomDesc', 'Manual schedule, target scope, and limits'),
            tag: t('backupPolicies.presetCustomTag', 'Manual'),
            icon: Sliders,
        },
    ];

    return (
        <div className="space-y-6">
            <div className="bg-[var(--surface)] p-5 rounded-xl border border-[var(--border)]">
                {/* Header */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[var(--border)] pb-4">
                    <div className="flex items-center gap-3">
                        <div className={cn('w-10 h-10 rounded-[10px] flex items-center justify-center border', tokens.accentSoftBg, tokens.accentBorder, tokens.accentText)}>
                            <Shield className="w-5 h-5" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h2 className="text-base font-medium text-[var(--text-primary)]">
                                {t('backupPolicies.systemTitle', 'Automated backup schedule')}
                            </h2>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                {t('backupPolicies.systemSubtitle', 'Configure snapshot frequency, retention pruning, and storage quotas')}
                            </p>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                        <button
                            type="button"
                            onClick={handleTriggerBackupNow}
                            disabled={isTriggeringNow}
                            className="flex items-center gap-1.5 px-3.5 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] font-medium rounded-[8px] border border-[var(--border)] transition-colors text-xs cursor-pointer disabled:opacity-50"
                        >
                            {isTriggeringNow ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" strokeWidth={1.5} />}
                            <span>{t('backupPolicies.backupNow', 'Run now')}</span>
                        </button>

                        <label className="flex items-center gap-2.5 cursor-pointer bg-[var(--bg-deep)] px-3.5 h-9 rounded-[8px] border border-[var(--border)]">
                            <span className="text-[var(--text-primary)] font-medium text-xs">{t('backupPolicies.enable', 'Enabled')}</span>
                            <div className="relative">
                                <input
                                    type="checkbox"
                                    className="sr-only peer"
                                    checked={policy.enabled}
                                    onChange={(e) => setPolicy({ ...policy, enabled: e.target.checked })}
                                />
                                <div className="w-9 h-5 bg-[var(--surface-active)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-4 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform peer-checked:bg-sky-500" />
                            </div>
                        </label>
                    </div>
                </div>

                {/* Presets */}
                <div className="mb-6">
                    <h3 className="text-xs font-medium text-[var(--text-secondary)] mb-3">
                        {t('backupPolicies.presetsTitle', 'Policy presets')}
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                        {presets.map((preset) => {
                            const isSelected = activePreset === preset.id;
                            const Icon = preset.icon;
                            return (
                                <button
                                    key={preset.id}
                                    type="button"
                                    onClick={() => applyPreset(preset.id)}
                                    className={cn(
                                        'p-3.5 rounded-xl border text-left transition-colors duration-150 flex flex-col justify-between gap-2.5 cursor-pointer',
                                        isSelected
                                            ? tokens.activeRow
                                            : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:bg-[var(--surface-hover)]'
                                    )}
                                >
                                    <div>
                                        <div className="flex items-center justify-between gap-2 mb-1">
                                            <div className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]">
                                                <Icon className={cn('w-4 h-4', isSelected ? tokens.accentText : 'text-[var(--text-muted)]')} strokeWidth={1.5} />
                                                <span>{preset.title}</span>
                                            </div>
                                            {isSelected && <Check className={cn('w-4 h-4 shrink-0', tokens.accentText)} strokeWidth={1.5} />}
                                        </div>
                                        <p className="text-xs text-[var(--text-muted)] leading-relaxed">{preset.desc}</p>
                                    </div>
                                    <span className="inline-block w-fit text-xs font-mono px-2 py-0.5 bg-[var(--surface)] text-[var(--text-secondary)] rounded-[4px] border border-[var(--border)]">
                                        {preset.tag}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* Options Grid */}
                <div className={cn('grid grid-cols-1 md:grid-cols-2 gap-6 transition-opacity', !policy.enabled && 'opacity-50 pointer-events-none')}>
                    {/* Schedule & Triggers */}
                    <div className="space-y-4">
                        <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2 border-b border-[var(--border)] pb-2">
                            <Clock className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                            <span>{t('backupPolicies.scheduleTriggers', 'Schedule & triggers')}</span>
                        </h3>

                        <div>
                            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                {t('backupPolicies.intervalLabel', 'Backup interval (hours)')}
                            </label>
                            <div className="flex items-center gap-2">
                                <NumberInput
                                    integer
                                    min={1}
                                    max={720}
                                    value={policy.intervalHours}
                                    onValueChange={(n) => {
                                        setPolicy({ ...policy, intervalHours: n });
                                        setActivePreset('custom');
                                    }}
                                    className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] px-3 h-9 text-sm font-mono tabular-nums text-[var(--text-primary)] focus:outline-none focus:border-sky-500"
                                />
                                <span className="text-xs text-[var(--text-muted)] whitespace-nowrap">{t('backupPolicies.hrs', 'hrs')}</span>
                            </div>
                            <div className="flex flex-wrap gap-1.5 mt-2">
                                {[1, 3, 6, 12, 24, 48].map((h) => (
                                    <button
                                        key={h}
                                        type="button"
                                        onClick={() => {
                                            setPolicy({ ...policy, intervalHours: h });
                                            setActivePreset('custom');
                                        }}
                                        className={cn(
                                            'px-2.5 h-7 rounded-[6px] text-xs font-mono tabular-nums border transition-colors cursor-pointer',
                                            policy.intervalHours === h
                                                ? cn(tokens.accentSoftBg, tokens.accentText, tokens.accentBorder)
                                                : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                        )}
                                    >
                                        {h}h
                                    </button>
                                ))}
                            </div>
                        </div>

                        <label className="flex items-center justify-between p-3.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[10px] cursor-pointer hover:border-[var(--border-hover)] transition-colors">
                            <div className="pr-3">
                                <span className="text-[var(--text-primary)] font-medium block text-xs">{t('backupPolicies.beforeServerUpdate', 'Backup before Steam update')}</span>
                                <span className="text-xs text-[var(--text-muted)]">{t('backupPolicies.beforeServerUpdateDesc', 'Save a snapshot automatically before SteamCMD runs')}</span>
                            </div>
                            <input
                                type="checkbox"
                                checked={policy.backupBeforeUpdate}
                                onChange={(e) => {
                                    setPolicy({ ...policy, backupBeforeUpdate: e.target.checked });
                                    setActivePreset('custom');
                                }}
                                className="w-4 h-4 rounded accent-sky-500 cursor-pointer shrink-0"
                            />
                        </label>

                        <label className="flex items-center justify-between p-3.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[10px] cursor-pointer hover:border-[var(--border-hover)] transition-colors">
                            <div className="pr-3">
                                <span className="text-[var(--text-primary)] font-medium block text-xs">{t('backupPolicies.beforeScheduledRestart', 'Backup before scheduled restart')}</span>
                                <span className="text-xs text-[var(--text-muted)]">{t('backupPolicies.beforeScheduledRestartDesc', 'Generate a snapshot during planned restarts')}</span>
                            </div>
                            <input
                                type="checkbox"
                                checked={policy.backupBeforeRestart}
                                onChange={(e) => {
                                    setPolicy({ ...policy, backupBeforeRestart: e.target.checked });
                                    setActivePreset('custom');
                                }}
                                className="w-4 h-4 rounded accent-sky-500 cursor-pointer shrink-0"
                            />
                        </label>

                        <div className="pt-1">
                            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-2">
                                {t('backupPolicies.targets', 'Included data targets')}
                            </label>
                            <div className="grid grid-cols-2 gap-2">
                                <label className="flex items-center gap-2 p-2.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] cursor-pointer text-xs text-[var(--text-primary)]">
                                    <input
                                        type="checkbox"
                                        checked={targets.saves}
                                        onChange={(e) => setTargets({ ...targets, saves: e.target.checked })}
                                        className="w-4 h-4 rounded accent-sky-500"
                                    />
                                    <span>{t('backupPolicies.targetSaves', 'Save games (.ark)')}</span>
                                </label>
                                <label className="flex items-center gap-2 p-2.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] cursor-pointer text-xs text-[var(--text-primary)]">
                                    <input
                                        type="checkbox"
                                        checked={targets.configs}
                                        onChange={(e) => setTargets({ ...targets, configs: e.target.checked })}
                                        className="w-4 h-4 rounded accent-sky-500"
                                    />
                                    <span>{t('backupPolicies.targetConfigs', 'INI configurations')}</span>
                                </label>
                                <label className="flex items-center gap-2 p-2.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] cursor-pointer text-xs text-[var(--text-primary)]">
                                    <input
                                        type="checkbox"
                                        checked={targets.mods}
                                        onChange={(e) => setTargets({ ...targets, mods: e.target.checked })}
                                        className="w-4 h-4 rounded accent-sky-500"
                                    />
                                    <span>{t('backupPolicies.targetMods', 'Mod data & cache')}</span>
                                </label>
                                <label className="flex items-center gap-2 p-2.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] cursor-pointer text-xs text-[var(--text-primary)]">
                                    <input
                                        type="checkbox"
                                        checked={targets.logs}
                                        onChange={(e) => setTargets({ ...targets, logs: e.target.checked })}
                                        className="w-4 h-4 rounded accent-sky-500"
                                    />
                                    <span>{t('backupPolicies.targetLogs', 'Logs & chat')}</span>
                                </label>
                            </div>
                        </div>
                    </div>

                    {/* Retention & Limits */}
                    <div className="space-y-4">
                        <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2 border-b border-[var(--border)] pb-2">
                            <HardDrive className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                            <span>{t('backupPolicies.retentionLimits', 'Retention & storage limits')}</span>
                        </h3>

                        <div>
                            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                {t('backupPolicies.retentionDuration', 'Retention duration (days)')}
                            </label>
                            <NumberInput
                                integer
                                min={1}
                                value={policy.retentionDays}
                                onValueChange={(n) => {
                                    setPolicy({ ...policy, retentionDays: n });
                                    setActivePreset('custom');
                                }}
                                className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] px-3 h-9 text-sm font-mono tabular-nums text-[var(--text-primary)] focus:outline-none focus:border-sky-500"
                            />
                            <p className="text-xs text-[var(--text-muted)] mt-1">{t('backupPolicies.retentionDurationDesc', 'Backups older than this window are pruned automatically')}</p>
                        </div>

                        <div>
                            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                {t('backupPolicies.maxCountKeep', 'Maximum snapshots kept')}
                            </label>
                            <NumberInput
                                integer
                                min={1}
                                value={policy.retentionCount}
                                onValueChange={(n) => {
                                    setPolicy({ ...policy, retentionCount: n });
                                    setActivePreset('custom');
                                }}
                                className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] px-3 h-9 text-sm font-mono tabular-nums text-[var(--text-primary)] focus:outline-none focus:border-sky-500"
                            />
                            <p className="text-xs text-[var(--text-muted)] mt-1">{t('backupPolicies.maxCountKeepDesc', 'Caps total local snapshot count')}</p>
                        </div>

                        <div>
                            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                {t('backupPolicies.diskQuota', 'Disk quota (GB)')}
                            </label>
                            <NumberInput
                                min={1}
                                value={policy.storageQuotaGb}
                                onValueChange={(n) => {
                                    setPolicy({ ...policy, storageQuotaGb: n });
                                    setActivePreset('custom');
                                }}
                                className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] px-3 h-9 text-sm font-mono tabular-nums text-[var(--text-primary)] focus:outline-none focus:border-sky-500"
                            />
                            <p className="text-xs text-[var(--text-muted)] mt-1">{t('backupPolicies.diskQuotaDesc', 'Prunes oldest backups before exceeding quota')}</p>
                        </div>

                        <div className="pt-2 border-t border-[var(--border)]">
                            <div className="flex items-center justify-between mb-1.5">
                                <label className="text-xs font-medium text-[var(--text-secondary)]">
                                    {t('backupPolicies.storageLocation', 'Backup directory')}
                                </label>
                                <span className="text-xs font-mono px-2 py-0.5 rounded-[4px] bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-secondary)]">
                                    {policy.customBackupDir ? t('backupPolicies.customPath', 'Custom') : t('backupPolicies.defaultPath', 'Default')}
                                </span>
                            </div>
                            <div className="flex items-center gap-2">
                                <div className="relative flex-1">
                                    <input
                                        type="text"
                                        readOnly
                                        value={policy.customBackupDir || defaultBackupDir}
                                        placeholder={defaultBackupDir}
                                        className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] pl-3 pr-8 h-9 text-[var(--text-primary)] text-xs font-mono truncate focus:outline-none"
                                    />
                                    <Folder className="w-4 h-4 text-[var(--text-muted)] absolute right-2.5 top-2.5" strokeWidth={1.5} />
                                </div>
                                <button
                                    type="button"
                                    onClick={handleBrowseBackupDir}
                                    className="flex items-center gap-1.5 px-3 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
                                    title={t('backupPolicies.browseForFolder', 'Browse for folder')}
                                >
                                    <FolderOpen className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                                    <span>{t('common.browse', 'Browse')}</span>
                                </button>
                                {policy.customBackupDir && (
                                    <button
                                        type="button"
                                        onClick={handleResetBackupDir}
                                        className="flex items-center gap-1.5 px-3 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] border border-[var(--border)] rounded-[8px] text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
                                        title={t('backupPolicies.resetLocation', 'Reset to default')}
                                    >
                                        <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        <span>{t('common.reset', 'Reset')}</span>
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Compression & Discord Webhook */}
                    <div className="space-y-4 md:col-span-2 border-t border-[var(--border)] pt-5">
                        <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                            <Server className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                            <span>{t('backupPolicies.compressionDiscord', 'Compression & notifications')}</span>
                        </h3>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <label className="flex items-center justify-between p-3.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[10px] cursor-pointer hover:border-[var(--border-hover)] transition-colors">
                                <div className="pr-3">
                                    <span className="text-[var(--text-primary)] font-medium block text-xs">{t('backupPolicies.zipCompression', 'ZIP compression')}</span>
                                    <span className="text-xs text-[var(--text-muted)]">{t('backupPolicies.zipCompressionDesc', 'Store backups as compressed .zip archives')}</span>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={policy.compressionEnabled}
                                    onChange={(e) => setPolicy({ ...policy, compressionEnabled: e.target.checked })}
                                    className="w-4 h-4 rounded accent-sky-500 cursor-pointer shrink-0"
                                />
                            </label>

                            <label className="flex items-center justify-between p-3.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[10px] cursor-pointer hover:border-[var(--border-hover)] transition-colors">
                                <div className="pr-3">
                                    <span className="text-[var(--text-primary)] font-medium block text-xs">{t('backupPolicies.cloudSyncEnable', 'Automatic cloud upload')}</span>
                                    <span className="text-xs text-[var(--text-muted)]">{t('backupPolicies.cloudSyncEnableDesc', 'Sync new snapshots to configured cloud storage')}</span>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={policy.cloudSyncEnabled}
                                    onChange={(e) => setPolicy({ ...policy, cloudSyncEnabled: e.target.checked })}
                                    className="w-4 h-4 rounded accent-sky-500 cursor-pointer shrink-0"
                                />
                            </label>
                        </div>

                        <div className="p-4 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[10px] space-y-2">
                            <label className="text-xs font-medium text-[var(--text-primary)] flex items-center gap-2">
                                <Bell className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                                <span>{t('backupPolicies.webhookLabel', 'Discord webhook URL (optional)')}</span>
                            </label>
                            <div className="flex gap-2">
                                <input
                                    type="url"
                                    placeholder="https://discord.com/api/webhooks/..."
                                    value={policy.discordWebhook || ''}
                                    onChange={(e) => setPolicy({ ...policy, discordWebhook: e.target.value })}
                                    className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] px-3 h-9 text-[var(--text-primary)] text-xs font-mono focus:outline-none focus:border-sky-500"
                                />
                                <button
                                    type="button"
                                    onClick={handleTestWebhook}
                                    disabled={isTestingWebhook}
                                    className="px-4 h-9 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] text-xs font-medium rounded-[8px] border border-[var(--border)] flex items-center gap-1.5 shrink-0 cursor-pointer"
                                >
                                    {isTestingWebhook ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <span>{t('backupPolicies.test', 'Test')}</span>}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="mt-6 pt-4 border-t border-[var(--border)] flex justify-end">
                    <button
                        type="button"
                        onClick={handleSave}
                        disabled={isSaving}
                        className={cn('flex items-center gap-2 px-4 h-9 rounded-[8px] transition-colors text-xs cursor-pointer disabled:opacity-50', tokens.primaryButton)}
                    >
                        {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" strokeWidth={1.5} />}
                        <span>{t('backupPolicies.saveBtn', 'Save policy')}</span>
                    </button>
                </div>
            </div>

            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 flex items-start gap-3">
                <Info className={cn('w-4 h-4 mt-0.5 shrink-0', tokens.accentText)} strokeWidth={1.5} />
                <div className="text-xs text-[var(--text-secondary)]">
                    <p className="font-medium text-[var(--text-primary)] mb-0.5">{t('backupPolicies.executionActive', 'Automated scheduler active')}</p>
                    <p>{t('backupPolicies.executionActiveDesc', 'Runs snapshots at the configured interval, prunes expired archives, and posts Discord status updates.')}</p>
                </div>
            </div>
        </div>
    );
}
