import React, { useState, useEffect, useMemo } from 'react';
import { 
  Laptop, Gamepad2, Smartphone, Monitor, ShieldCheck, Terminal, 
  Check, Info, Copy, CheckCheck, SlidersHorizontal, Layers, Globe
} from 'lucide-react';
import { useServerStore } from '../../stores/serverStore';
import { updateServerSettings } from '../../utils/tauri';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { cn } from '../../utils/helpers';

export interface PlatformSelection {
    pc: boolean;
    ps5: boolean;
    xbox: boolean;
    msStore: boolean;
}

export function parsePlatformSelection(customArgs: string | undefined): PlatformSelection {
    if (!customArgs || !customArgs.trim()) {
        // Default in ASA: Full Crossplay enabled
        return { pc: true, ps5: true, xbox: true, msStore: true };
    }

    const args = customArgs.trim().split(/\s+/);
    const platformArg = args.find(a => a.toLowerCase().startsWith('-serverplatform='));

    if (platformArg) {
        const val = platformArg.substring('-serverplatform='.length).toUpperCase();
        if (val === 'ALL') {
            return { pc: true, ps5: true, xbox: true, msStore: true };
        }
        const parts = val.split('+');
        return {
            pc: parts.includes('PC') || parts.includes('ALL'),
            ps5: parts.includes('PS5') || parts.includes('ALL'),
            xbox: parts.includes('XSX') || parts.includes('XBOX') || parts.includes('ALL'),
            msStore: parts.includes('WINGDK') || parts.includes('MSSTORE') || parts.includes('MICROSOFTSTORE') || parts.includes('ALL')
        };
    }

    const hasCrossplay = args.some(a => a.toLowerCase() === '-crossplay');
    const hasPcOnly = args.some(a => a.toLowerCase() === '-useserverpconly');

    if (hasPcOnly) {
        return { pc: true, ps5: false, xbox: false, msStore: false };
    }
    if (hasCrossplay) {
        return { pc: true, ps5: true, xbox: true, msStore: true };
    }

    return { pc: true, ps5: true, xbox: true, msStore: true };
}

export function buildPlatformCustomArgs(currentArgs: string | undefined, selection: PlatformSelection): string {
    const raw = currentArgs || '';
    let args = raw.trim().split(/\s+/).filter(a =>
        a &&
        !a.toLowerCase().startsWith('-serverplatform=') &&
        a.toLowerCase() !== '-useserverpconly' &&
        a.toLowerCase() !== '-crossplay'
    );

    const activePlatforms: string[] = [];
    if (selection.pc) activePlatforms.push('PC');
    if (selection.ps5) activePlatforms.push('PS5');
    if (selection.xbox) activePlatforms.push('XSX');
    if (selection.msStore) activePlatforms.push('WinGDK');

    if (activePlatforms.length === 4) {
        // Official ASA standard for open crossplay across all platforms
        args.push('-ServerPlatform=ALL');
        args.push('-crossplay');
    } else if (activePlatforms.length === 1 && activePlatforms[0] === 'PC') {
        // Official ASA standard for PC Only Mode
        args.push('-ServerPlatform=PC');
        args.push('-UseServerPCOnly');
    } else if (activePlatforms.length > 0) {
        args.push(`-ServerPlatform=${activePlatforms.join('+')}`);
    }

    return args.join(' ').trim();
}

interface PlatformSelectorProps {
    serverId?: number | null;
    customArgs?: string;
    onChange?: (newCustomArgs: string) => void;
    compact?: boolean;
}

export const PlatformSelector: React.FC<PlatformSelectorProps> = ({
    serverId,
    customArgs: externalCustomArgs,
    onChange,
    compact = false
}) => {
    const { t } = useTranslation();
    const { servers, activeServer, refreshServers } = useServerStore();
    const targetServerId = serverId ?? activeServer?.id;
    const server = servers.find(s => s.id === targetServerId);
    const [copied, setCopied] = useState(false);

    const effectiveCustomArgs = externalCustomArgs !== undefined 
        ? externalCustomArgs 
        : (server?.config?.customArgs || server?.config?.custom_args || '');

    const [selection, setSelection] = useState<PlatformSelection>(() =>
        parsePlatformSelection(effectiveCustomArgs)
    );

    useEffect(() => {
        setSelection(parsePlatformSelection(effectiveCustomArgs));
    }, [effectiveCustomArgs]);

    const activeCount = useMemo(() => Object.values(selection).filter(Boolean).length, [selection]);

    const generatedFlag = useMemo(() => {
        const activePlatforms: string[] = [];
        if (selection.pc) activePlatforms.push('PC');
        if (selection.ps5) activePlatforms.push('PS5');
        if (selection.xbox) activePlatforms.push('XSX');
        if (selection.msStore) activePlatforms.push('WinGDK');

        if (activePlatforms.length === 4) return '-ServerPlatform=ALL -crossplay';
        if (activePlatforms.length === 1 && activePlatforms[0] === 'PC') return '-ServerPlatform=PC -UseServerPCOnly';
        if (activePlatforms.length === 0) return t('platformSelector.noneBlocked', 'None (All Blocked)');
        return `-ServerPlatform=${activePlatforms.join('+')}`;
    }, [selection, t]);

    const handleCopyFlag = () => {
        navigator.clipboard.writeText(generatedFlag);
        setCopied(true);
        toast.success(t('platformSelector.toasts.flagCopied', 'Launch flag copied to clipboard'));
        setTimeout(() => setCopied(false), 2000);
    };

    const handleToggle = async (key: keyof PlatformSelection) => {
        const newSelection = { ...selection, [key]: !selection[key] };
        
        if (!newSelection.pc && !newSelection.ps5 && !newSelection.xbox && !newSelection.msStore) {
            toast.error(t('platformSelector.toasts.atLeastOne', 'At least one platform must remain enabled'));
            return;
        }

        setSelection(newSelection);
        const newCustomArgs = buildPlatformCustomArgs(effectiveCustomArgs, newSelection);

        if (onChange) {
            onChange(newCustomArgs);
        }

        if (targetServerId && externalCustomArgs === undefined) {
            try {
                await updateServerSettings({
                    serverId: targetServerId,
                    customArgs: newCustomArgs
                });
                await refreshServers();
                toast.success(t('platformSelector.toasts.updated', 'Platform settings updated'));
            } catch (err) {
                console.error(err);
                toast.error(t('platformSelector.toasts.updateFailed', 'Failed to update platform settings'));
            }
        }
    };

    const applyPreset = (preset: 'fullCrossplay' | 'pcOnly' | 'consolesOnly' | 'allPcClients') => {
        let newSel: PlatformSelection;
        switch (preset) {
            case 'fullCrossplay':
                newSel = { pc: true, ps5: true, xbox: true, msStore: true };
                break;
            case 'pcOnly':
                newSel = { pc: true, ps5: false, xbox: false, msStore: false };
                break;
            case 'consolesOnly':
                newSel = { pc: false, ps5: true, xbox: true, msStore: false };
                break;
            case 'allPcClients':
                newSel = { pc: true, ps5: false, xbox: false, msStore: true };
                break;
        }
        setSelection(newSel);
        const newCustomArgs = buildPlatformCustomArgs(effectiveCustomArgs, newSel);
        if (onChange) onChange(newCustomArgs);
        if (targetServerId && externalCustomArgs === undefined) {
            updateServerSettings({ serverId: targetServerId, customArgs: newCustomArgs }).then(refreshServers);
            toast.success(t('platformSelector.toasts.presetApplied', 'Preset applied'));
        }
    };

    const isFullCrossplay = selection.pc && selection.ps5 && selection.xbox && selection.msStore;
    const isPcOnly = selection.pc && !selection.ps5 && !selection.xbox && !selection.msStore;
    const isConsolesOnly = !selection.pc && selection.ps5 && selection.xbox && !selection.msStore;
    const isAllPcClients = selection.pc && !selection.ps5 && !selection.xbox && selection.msStore;

    const platformCards = [
        {
            id: 'pc' as const,
            name: 'PC (Steam & Epic)',
            tag: 'Steam + Epic Games',
            flagCode: 'PC',
            desc: t('platformSelector.platforms.pc.desc', 'Windows Steam & Epic Games Store players'),
            icon: Laptop,
        },
        {
            id: 'ps5' as const,
            name: 'PlayStation 5',
            tag: t('platformSelector.platforms.ps5.tag', 'PS5 Console'),
            flagCode: 'PS5',
            desc: t('platformSelector.platforms.ps5.desc', 'PlayStation 5 cross-network console survivors'),
            icon: Gamepad2,
        },
        {
            id: 'xbox' as const,
            name: 'Xbox Series X/S',
            tag: 'Xbox XSX | XSS',
            flagCode: 'XSX',
            desc: t('platformSelector.platforms.xbox.desc', 'Xbox Series X and Series S console players'),
            icon: Smartphone,
        },
        {
            id: 'msStore' as const,
            name: 'Microsoft Store',
            tag: 'WinGDK / Xbox App',
            flagCode: 'WinGDK',
            desc: t('platformSelector.platforms.msStore.desc', 'PC Xbox App & Windows GDK store clients'),
            icon: Monitor,
        }
    ];

    if (compact) {
        return (
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[12px] p-4 space-y-3">
                <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[var(--text-primary)] flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-[var(--accent)]" strokeWidth={1.5} />
                        <span>{t('platformSelector.compatibility', 'Platform Compatibility')}</span>
                    </span>
                    <span className="text-xs font-mono tabular-nums px-2 py-0.5 rounded-[4px] bg-[var(--bg-deep)] text-[var(--text-secondary)] border border-[var(--border)]">
                        {t('platformSelector.enabledCount', { defaultValue: '{{count}}/4 Enabled', count: activeCount })}
                    </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                    {platformCards.map(p => {
                        const Icon = p.icon;
                        const isChecked = selection[p.id];
                        return (
                            <button
                                type="button"
                                key={p.id}
                                onClick={() => handleToggle(p.id)}
                                className={cn(
                                    'flex items-center gap-2.5 px-3 py-2.5 rounded-[8px] text-xs font-medium border transition-colors duration-150 ease-unslop text-left cursor-pointer',
                                    isChecked
                                        ? 'bg-[var(--surface-active)] border-[var(--accent)]/50 text-[var(--text-primary)]'
                                        : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]'
                                )}
                            >
                                <div className={cn(
                                    'w-4 h-4 rounded-[4px] flex items-center justify-center border transition-colors duration-150 ease-unslop shrink-0',
                                    isChecked ? 'bg-[var(--accent)] border-transparent text-slate-950' : 'border-[var(--border-hover)] bg-[var(--surface)]'
                                )}>
                                    {isChecked && <Check className="w-3 h-3" strokeWidth={2} />}
                                </div>
                                <Icon className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                <span className="truncate">{p.name.split(' ')[0]}</span>
                            </button>
                        );
                    })}
                </div>
            </div>
        );
    }

    const presetPills: Array<{ id: 'fullCrossplay' | 'pcOnly' | 'consolesOnly' | 'allPcClients'; active: boolean; label: string; icon: typeof Globe }> = [
        { id: 'fullCrossplay', active: isFullCrossplay, label: t('platformSelector.fullCrossplay', 'Full Crossplay'), icon: Globe },
        { id: 'pcOnly', active: isPcOnly, label: t('platformSelector.pcOnly', 'PC Only'), icon: Laptop },
        { id: 'consolesOnly', active: isConsolesOnly, label: t('platformSelector.consolesOnly', 'Consoles Only'), icon: Gamepad2 },
        { id: 'allPcClients', active: isAllPcClients, label: t('platformSelector.allPcStores', 'All PC Stores'), icon: Layers },
    ];

    return (
        <div className="relative bg-[var(--surface)] border border-[var(--border)] rounded-[12px] p-5 space-y-5 overflow-hidden">
            {/* Header Section */}
            <div className="relative flex flex-col gap-4 border-b border-[var(--border)] pb-4">
                <div className="flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-[8px] bg-[var(--bg-deep)] border border-[var(--border)] flex items-center justify-center shrink-0 text-[var(--accent)]">
                            <ShieldCheck className="w-4 h-4" strokeWidth={1.5} />
                        </div>
                        <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                                <h3 className="text-base font-medium text-[var(--text-primary)] whitespace-nowrap">
                                    {t('platformSelector.title', 'Platform Access Control')}
                                </h3>
                                <span className={cn(
                                    'px-2 py-0.5 rounded-[4px] text-xs font-medium border flex items-center gap-1.5 whitespace-nowrap shrink-0 tabular-nums bg-[var(--bg-deep)] border-[var(--border)]',
                                    isFullCrossplay
                                        ? 'text-[var(--success)]'
                                        : isPcOnly
                                        ? 'text-[var(--accent)]'
                                        : 'text-[var(--warning)]'
                                )}>
                                    <span className={cn(
                                        'w-1.5 h-1.5 rounded-full',
                                        isFullCrossplay ? 'bg-[var(--success)]' : isPcOnly ? 'bg-[var(--accent)]' : 'bg-[var(--warning)]'
                                    )} />
                                    {isFullCrossplay ? t('platformSelector.fullCrossplay', 'Full Crossplay') : isPcOnly ? t('platformSelector.pcExclusive', 'PC Exclusive') : isConsolesOnly ? t('platformSelector.consolesOnly', 'Consoles Only') : t('platformSelector.custom', { defaultValue: 'Custom ({{count}}/4)', count: activeCount })}
                                </span>
                            </div>
                            <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                                {t('platformSelector.description', 'Control multi-platform player connectivity with')}{' '}
                                <code className="text-[var(--text-primary)] font-mono bg-[var(--bg-deep)] px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] whitespace-nowrap">-ServerPlatform</code>{' '}
                                {t('platformSelector.descriptionSuffix', 'arguments')}
                            </p>
                        </div>
                    </div>

                    {/* Fast Presets */}
                    <div className="flex items-center gap-2 flex-wrap shrink-0">
                        <span className="text-xs font-medium text-[var(--text-muted)] flex items-center gap-1.5 mr-1">
                            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                            <span>{t('platformSelector.presets', 'Presets')}</span>
                        </span>

                        {presetPills.map(({ id, active, label, icon: PresetIcon }) => (
                            <button
                                key={id}
                                type="button"
                                onClick={() => applyPreset(id)}
                                className={cn(
                                    'h-8 px-3 rounded-[6px] text-xs font-medium border transition-colors duration-150 ease-unslop flex items-center gap-1.5 cursor-pointer whitespace-nowrap',
                                    active
                                        ? 'bg-[var(--button-primary)] border-transparent text-[var(--button-primary-text)]'
                                        : 'bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                )}
                            >
                                <PresetIcon className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                                <span>{label}</span>
                            </button>
                        ))}
                    </div>
                </div>
            </div>

            {/* Platform Selection Cards Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                {platformCards.map(p => {
                    const Icon = p.icon;
                    const isChecked = selection[p.id];

                    return (
                        <div
                            key={p.id}
                            onClick={() => handleToggle(p.id)}
                            className={cn(
                                'group relative p-4 rounded-[10px] border transition-colors duration-150 ease-unslop cursor-pointer select-none flex flex-col justify-between min-h-[176px]',
                                isChecked
                                    ? 'bg-[var(--surface-hover)] border-[var(--accent)]/50'
                                    : 'bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)]'
                            )}
                        >
                            {/* Top row: Brand Icon & Switch */}
                            <div className="flex items-center justify-between gap-3 mb-3">
                                <div className={cn(
                                    'w-9 h-9 rounded-[8px] border flex items-center justify-center shrink-0 transition-colors duration-150 ease-unslop',
                                    isChecked
                                        ? 'bg-[var(--surface)] border-[var(--accent)]/40 text-[var(--accent)]'
                                        : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                                )}>
                                    <Icon className="w-4 h-4" strokeWidth={1.5} />
                                </div>

                                <div className={cn(
                                    'w-10 h-5 rounded-full p-0.5 transition-colors duration-150 ease-unslop relative border shrink-0',
                                    isChecked
                                        ? 'bg-[var(--accent)] border-transparent'
                                        : 'bg-[var(--surface)] border-[var(--border-hover)]'
                                )}>
                                    <div className={cn(
                                        'w-3.5 h-3.5 rounded-full bg-white transition-transform duration-150 ease-unslop',
                                        isChecked ? 'translate-x-5' : 'translate-x-0.5'
                                    )} />
                                </div>
                            </div>

                            {/* Middle row: Platform Name, Tag, Description */}
                            <div className="space-y-1.5 mb-3 flex-1">
                                <h4 className="text-sm font-medium text-[var(--text-primary)] truncate">
                                    {p.name}
                                </h4>
                                <span className="inline-block text-xs font-mono px-2 py-0.5 rounded-[4px] border bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)]">
                                    {p.tag}
                                </span>
                                <p className="text-xs text-[var(--text-secondary)] leading-snug pt-0.5 line-clamp-2">
                                    {p.desc}
                                </p>
                            </div>

                            {/* Bottom row: Status & Engine Tag */}
                            <div className="pt-2.5 border-t border-[var(--border)] flex items-center justify-between text-xs font-mono tabular-nums">
                                <div className="flex items-center gap-2">
                                    <span className={cn('w-1.5 h-1.5 rounded-full', isChecked ? 'bg-[var(--success)]' : 'bg-[var(--text-muted)]')} />
                                    <span className={isChecked ? 'text-[var(--success)] font-medium' : 'text-[var(--text-muted)]'}>
                                        {isChecked ? t('platformSelector.allowed', 'Allowed') : t('platformSelector.blocked', 'Blocked')}
                                    </span>
                                </div>
                                <span className="px-2 py-0.5 rounded-[4px] border text-xs bg-[var(--surface)] border-[var(--border)] text-[var(--text-secondary)]">
                                    {p.flagCode}
                                </span>
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Generated Command Preview Box */}
            <div className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-[10px] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-[6px] bg-[var(--surface)] border border-[var(--border)] text-[var(--text-secondary)] flex items-center justify-center shrink-0">
                        <Terminal className="w-4 h-4" strokeWidth={1.5} />
                    </div>
                    <div className="min-w-0">
                        <span className="text-xs font-medium text-[var(--text-muted)] block">
                            {t('platformSelector.activeFlag', 'Active launch flag')}
                        </span>
                        <code className="text-xs font-mono font-medium text-[var(--text-primary)] truncate block tabular-nums">
                            {generatedFlag}
                        </code>
                    </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                    <button
                        type="button"
                        onClick={handleCopyFlag}
                        className="h-8 px-3 rounded-[6px] text-xs font-medium bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] flex items-center gap-1.5 transition-colors duration-150 ease-unslop cursor-pointer"
                        title={t('platformSelector.copyFlag', 'Copy launch flag')}
                    >
                        {copied ? <CheckCheck className="w-3.5 h-3.5 text-[var(--success)]" strokeWidth={1.5} /> : <Copy className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />}
                        <span>{copied ? t('platformSelector.copied', 'Copied') : t('common.copy', 'Copy')}</span>
                    </button>
                    <div className="text-xs text-[var(--text-muted)] hidden md:flex items-center gap-1.5 border-l border-[var(--border)] pl-3">
                        <Info className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                        <span>{t('platformSelector.autoInjected', 'Auto-injected on launch')}</span>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default PlatformSelector;
