import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Save, Calendar, Layers, Power, Loader2, Shield, ArrowRightLeft, Plus, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import toast from 'react-hot-toast';
import { NumberInput } from '../ui/NumberInput';
import { useTranslation } from 'react-i18next';

interface EventProfile {
    id?: number;
    server_id: number;
    profile_name: string;
    harvest_multiplier: number;
    stack_size_multiplier: number;
    structure_resistance: number;
    structure_damage: number;
    is_active: boolean;
}

interface TransferPolicy {
    id?: number;
    server_id: number;
    item_whitelist: string;
    dino_whitelist: string;
    max_quantity: number;
    enabled: boolean;
}

interface AdvancedConfigDashboardProps {
    serverId: number | null;
}

// Reusable slider with visual feedback
function MultiplierSlider({ label, value, onChange, min, max, step, description, color = 'sky', suffix = 'x' }: {
    label: string; value: number; onChange: (v: number) => void;
    min: number; max: number; step: number; description?: string;
    color?: 'sky' | 'indigo' | 'emerald' | 'red' | 'amber'; suffix?: string;
}) {
    const colorMap = {
        sky: { text: 'text-sky-400', accent: 'accent-sky-500', bg: 'bg-sky-500', focus: 'focus:border-sky-500' },
        indigo: { text: 'text-sky-400', accent: 'accent-sky-500', bg: 'bg-sky-500', focus: 'focus:border-sky-500' },
        emerald: { text: 'text-emerald-400', accent: 'accent-emerald-500', bg: 'bg-emerald-500', focus: 'focus:border-emerald-500' },
        red: { text: 'text-rose-400', accent: 'accent-rose-500', bg: 'bg-rose-500', focus: 'focus:border-rose-500' },
        amber: { text: 'text-amber-400', accent: 'accent-amber-500', bg: 'bg-amber-500', focus: 'focus:border-amber-500' },
    };
    const c = colorMap[color];
    const ratio = max > min ? Math.min(Math.max((value - min) / (max - min), 0), 1) : 0;

    return (
        <div className="group">
            <div className="flex justify-between text-sm mb-2.5">
                <span className="text-[var(--text-primary)] font-medium">{label}</span>
                <div className="flex items-center gap-1.5">
                    <NumberInput
                        min={min} max={max} value={value}
                        onValueChange={onChange}
                        className={`w-20 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-2 py-1 text-right font-mono tabular-nums text-sm ${c.text} focus:outline-none ${c.focus}`}
                    />
                    <span className={`${c.text} font-mono font-semibold text-xs tabular-nums`}>{suffix}</span>
                </div>
            </div>
            <div className="relative h-1.5 bg-[var(--surface-active)] rounded-full overflow-hidden">
                <div className={`w-full h-full ${c.bg} rounded-full origin-left transition-transform duration-150`} style={{ transform: `scaleX(${ratio})` }} />
            </div>
            <input
                type="range" min={min} max={max} step={step} value={value}
                onChange={e => onChange(parseFloat(e.target.value))}
                className={`w-full h-2 bg-transparent rounded-lg appearance-none cursor-pointer ${c.accent} -mt-1.5 relative z-10 opacity-0 hover:opacity-100`}
            />
            {description && <p className="text-xs text-[var(--text-muted)] mt-1">{description}</p>}
        </div>
    );
}

export default function AdvancedConfigDashboard({ serverId }: AdvancedConfigDashboardProps) {
    const { t } = useTranslation();
    const [profiles, setProfiles] = useState<EventProfile[]>([]);
    const [activeTab, setActiveTab] = useState<'event' | 'structure' | 'transfer'>('event');
    const [isLoading, setIsLoading] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [transferPolicy, setTransferPolicy] = useState<TransferPolicy | null>(null);
    const [currentProfile, setCurrentProfile] = useState<EventProfile>({
        server_id: serverId || 0, profile_name: t('advancedConfig.newProfileName', 'New Event Profile'),
        harvest_multiplier: 1.0, stack_size_multiplier: 1.0,
        structure_resistance: 1.0, structure_damage: 1.0, is_active: false
    });

    useEffect(() => { if (serverId) loadData(); }, [serverId]);

    const loadData = async () => {
        if (!serverId) return;
        setIsLoading(true);
        try {
            const profs: EventProfile[] = await invoke('get_event_profiles', { serverId });
            setProfiles(profs);
            const active = profs.find(p => p.is_active);
            if (active) setCurrentProfile(active);
            else if (profs.length > 0) setCurrentProfile({ ...profs[0], is_active: false });

            const policy: TransferPolicy | null = await invoke('get_transfer_policy', { serverId });
            setTransferPolicy(policy || { server_id: serverId, item_whitelist: '', dino_whitelist: '', max_quantity: 100, enabled: false });
        } catch (error) {
            console.error("Failed to load advanced config:", error);
            toast.error(t('advancedConfig.toasts.loadFailed', 'Failed to load configuration'));
        } finally { setIsLoading(false); }
    };

    const handleSavePolicy = async () => {
        if (!transferPolicy) return;
        setIsSaving(true);
        try {
            await invoke('save_transfer_policy', { policy: transferPolicy });
            toast.success(t('advancedConfig.toasts.policySaved', 'Transfer policy saved'));
        } catch (error) {
            console.error("Failed to save policy:", error);
            toast.error(t('advancedConfig.toasts.policySaveFailed', 'Failed to save policy'));
        } finally { setIsSaving(false); }
    };

    const handleSaveProfile = async () => {
        if (!serverId) return;
        setIsSaving(true);
        try {
            const profileToSave = { ...currentProfile, server_id: serverId };
            const id = await invoke<number>('save_event_profile', { profile: profileToSave });
            setCurrentProfile({ ...currentProfile, id });
            const profs: EventProfile[] = await invoke('get_event_profiles', { serverId });
            setProfiles(profs);
            toast.success(t('advancedConfig.toasts.profileSaved', 'Profile saved'));
        } catch (error) {
            console.error('Failed to save profile:', error);
            toast.error(t('advancedConfig.toasts.profileSaveFailed', 'Failed to save profile'));
        } finally { setIsSaving(false); }
    };

    const toggleEventMode = async (enable: boolean) => {
        if (!serverId) return;
        setIsLoading(true);
        try {
            if (enable) {
                let pid = currentProfile.id;
                if (!pid) {
                    pid = await invoke<number>('save_event_profile', { profile: { ...currentProfile, server_id: serverId } });
                    setCurrentProfile({ ...currentProfile, id: pid });
                }
                await invoke('activate_event_profile', { serverId, profileId: pid });
            } else {
                await invoke('activate_event_profile', { serverId, profileId: null });
            }
            toast.success(enable ? t('advancedConfig.toasts.eventActivated', 'Event mode activated') : t('advancedConfig.toasts.eventDeactivated', 'Event mode deactivated'));
            loadData();
        } catch (error) {
            console.error('Failed to toggle event mode:', error);
            toast.error(t('advancedConfig.toasts.eventToggleFailed', 'Failed to toggle event mode'));
        } finally { setIsLoading(false); }
    };

    const createNewProfile = () => {
        setCurrentProfile({
            server_id: serverId || 0, profile_name: t('advancedConfig.profileNameN', { defaultValue: 'Event Profile {{n}}', n: profiles.length + 1 }),
            harvest_multiplier: 2.0, stack_size_multiplier: 1.0,
            structure_resistance: 1.0, structure_damage: 1.0, is_active: false
        });
    };

    if (!serverId) return (
        <div className="flex flex-col items-center justify-center h-64 text-[var(--text-muted)] gap-3">
            <AlertTriangle className="w-10 h-10 opacity-40" />
            <p className="text-base font-medium">{t('advancedConfig.selectServer', 'Select a server to configure advanced settings')}</p>
        </div>
    );

    const isActive = profiles.some(p => p.id === currentProfile.id && p.is_active);

    const tabs = [
        { id: 'event' as const, label: t('advancedConfig.tabs.event', 'Event Profiles'), icon: Calendar },
        { id: 'structure' as const, label: t('advancedConfig.tabs.structure', 'Structure Overrides'), icon: Shield },
        { id: 'transfer' as const, label: t('advancedConfig.tabs.transfer', 'Transfer Policy'), icon: ArrowRightLeft },
    ];

    return (
        <div className="flex flex-col h-full gap-6 text-[var(--text-primary)]">
            {/* Header */}
            <div className="flex items-center justify-between gap-4">
                <div>
                    <h2 className="text-xl font-semibold text-[var(--text-primary)]">
                        {t('advancedConfig.title', 'Advanced Configuration')}
                    </h2>
                    <p className="text-[var(--text-secondary)] text-sm mt-1">{t('advancedConfig.subtitle', 'Configure event multipliers, structure limits, and transfer policies')}</p>
                </div>
                <div className="flex items-center gap-3">
                    <div className="bg-[var(--surface)] px-3.5 py-2 rounded-lg border border-[var(--border)] flex items-center gap-2">
                        <Calendar className="w-4 h-4 text-sky-400" />
                        <span className="text-sm font-medium tabular-nums text-[var(--text-secondary)]">{t('advancedConfig.serverId', { defaultValue: 'Server ID: {{id}}', id: serverId })}</span>
                    </div>
                </div>
            </div>

            {/* Tabs */}
            <div className="flex gap-1 bg-[var(--bg-primary)] p-1 rounded-lg border border-[var(--border)] self-start">
                {tabs.map(tab => {
                    const Icon = tab.icon;
                    return (
                        <button key={tab.id} onClick={() => setActiveTab(tab.id)}
                            className={`px-3.5 py-2 text-sm font-medium transition-colors rounded-md flex items-center gap-2 ${
                                activeTab === tab.id
                                    ? 'bg-sky-500/15 text-sky-400 border border-sky-500/30'
                                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border border-transparent'
                            }`}
                        >
                            <Icon className="w-4 h-4" />{tab.label}
                        </button>
                    );
                })}
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto pr-2">
                <AnimatePresence mode="wait">
                    {/* ── EVENT PROFILES ── */}
                    {activeTab === 'event' && (
                        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
                            className="grid grid-cols-1 lg:grid-cols-3 gap-6"
                        >
                            {/* Left Panel: Status + Profile Selector */}
                            <div className="lg:col-span-1 space-y-4">
                                {/* Status Card */}
                                <div className={`p-5 rounded-xl border transition-colors ${
                                    isActive ? 'bg-sky-500/8 border-sky-500/30' : 'bg-[var(--surface)] border-[var(--border)]'
                                }`}>
                                    <div className="flex items-center justify-between mb-3">
                                        <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                            <Power className={`w-4 h-4 ${isActive ? 'text-sky-400' : 'text-[var(--text-muted)]'}`} />
                                            {t('advancedConfig.eventMode', 'Event Mode')}
                                        </h3>
                                        <label className="relative inline-flex items-center cursor-pointer">
                                            <input type="checkbox" checked={isActive} onChange={e => toggleEventMode(e.target.checked)}
                                                className="sr-only peer" disabled={isLoading} />
                                            <div className="w-11 h-6 bg-[var(--surface-active)] border border-[var(--border)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[3px] after:start-[3px] after:bg-white after:rounded-full after:h-[18px] after:w-[18px] after:transition-transform peer-checked:bg-sky-500 peer-checked:border-sky-500" />
                                        </label>
                                    </div>
                                    <div className={`flex items-center gap-2 text-xs font-medium mb-3 ${isActive ? 'text-sky-400' : 'text-[var(--text-muted)]'}`}>
                                        {isActive ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Power className="w-3.5 h-3.5" />}
                                        {isActive ? t('advancedConfig.activeLive', 'Active · Live on Server') : t('advancedConfig.inactiveStandard', 'Inactive · Standard Config')}
                                    </div>
                                    <p className="text-xs text-[var(--text-secondary)] bg-[var(--bg-primary)] p-3 rounded-lg border border-[var(--border)] leading-relaxed">
                                        {t('advancedConfig.overrideNote', 'When active, these settings OVERRIDE your base server configuration. Disabling reverts to standard settings.')}
                                    </p>
                                </div>

                                {/* Profile List */}
                                <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl overflow-hidden">
                                    <div className="p-4 border-b border-[var(--border)] flex items-center justify-between">
                                        <h4 className="text-sm font-semibold text-[var(--text-primary)]">{t('advancedConfig.savedProfiles', 'Saved Profiles')}</h4>
                                        <button onClick={createNewProfile}
                                            className="p-1.5 rounded-lg hover:bg-sky-500/15 text-[var(--text-secondary)] hover:text-sky-400 transition-colors"
                                            title={t('advancedConfig.newProfile', 'New Profile')}
                                        >
                                            <Plus className="w-4 h-4" />
                                        </button>
                                    </div>
                                    <div className="max-h-40 overflow-y-auto">
                                        {profiles.length === 0 ? (
                                            <p className="p-4 text-xs text-[var(--text-muted)] text-center">{t('advancedConfig.noProfiles', 'No profiles yet. Create one below.')}</p>
                                        ) : profiles.map(p => (
                                            <button key={p.id} onClick={() => setCurrentProfile(p)}
                                                className={`w-full text-left px-4 py-3 text-sm transition-colors border-b border-[var(--border)] last:border-0 flex items-center justify-between ${
                                                    currentProfile.id === p.id ? 'bg-sky-500/12 text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                                                }`}
                                            >
                                                <span className="truncate">{p.profile_name}</span>
                                                {p.is_active && <span className="text-xs px-2 py-0.5 bg-sky-500/15 text-sky-400 border border-sky-500/30 rounded-md font-medium">{t('advancedConfig.live', 'Live')}</span>}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {/* Profile Name Editor */}
                                <div className="bg-[var(--surface)] border border-[var(--border)] p-4 rounded-xl space-y-3">
                                    <label className="block text-[var(--text-secondary)] text-xs font-medium">{t('advancedConfig.profileName', 'Profile Name')}</label>
                                    <input type="text" value={currentProfile.profile_name}
                                        onChange={e => setCurrentProfile({ ...currentProfile, profile_name: e.target.value })}
                                        className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 py-2.5 text-[var(--text-primary)] text-sm focus:border-sky-500 focus:outline-none transition-colors"
                                    />
                                    <button onClick={handleSaveProfile} disabled={isSaving}
                                        className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-sky-500 hover:bg-sky-400 text-slate-950 text-sm font-semibold rounded-lg transition-colors disabled:opacity-50"
                                    >
                                        {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                                        {t('advancedConfig.saveProfile', 'Save Profile')}
                                    </button>
                                </div>
                            </div>

                            {/* Right Panel: Multipliers */}
                            <div className="lg:col-span-2">
                                <div className="bg-[var(--surface)] border border-[var(--border)] p-6 rounded-xl space-y-6">
                                    <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                        <Layers className="w-4 h-4 text-sky-400" />
                                        {t('advancedConfig.multipliersTitle', 'Economic & Structure Multipliers')}
                                    </h3>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-6">
                                        <MultiplierSlider label={t('advancedConfig.harvestAmount', 'Harvest Amount')} value={currentProfile.harvest_multiplier}
                                            onChange={v => setCurrentProfile({ ...currentProfile, harvest_multiplier: v })}
                                            min={1} max={100} step={0.5} color="sky" description={t('advancedConfig.harvestAmountDesc', 'Multiplies resource yield from harvesting')} />
                                        <MultiplierSlider label={t('advancedConfig.stackSize', 'Inventory Stack Size')} value={currentProfile.stack_size_multiplier}
                                            onChange={v => setCurrentProfile({ ...currentProfile, stack_size_multiplier: v })}
                                            min={1} max={50} step={0.5} color="amber" description={t('advancedConfig.stackSizeDesc', 'Global multiplier for item stack sizes')} />
                                        <MultiplierSlider label={t('advancedConfig.structureResistance', 'Structure Resistance')} value={currentProfile.structure_resistance}
                                            onChange={v => setCurrentProfile({ ...currentProfile, structure_resistance: v })}
                                            min={0.01} max={5} step={0.1} color="emerald" description={t('advancedConfig.structureResistanceDesc', 'Lower = Stronger (0.5 = 2x Health)')} />
                                        <MultiplierSlider label={t('advancedConfig.structureDamage', 'Structure Damage')} value={currentProfile.structure_damage}
                                            onChange={v => setCurrentProfile({ ...currentProfile, structure_damage: v })}
                                            min={0.1} max={10} step={0.1} color="red" description={t('advancedConfig.structureDamageDesc', 'Damage dealt by Spikes/Turrets')} />
                                    </div>
                                </div>
                            </div>
                        </motion.div>
                    )}

                    {/* ── STRUCTURE OVERRIDES ── */}
                    {activeTab === 'structure' && (
                        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
                            className="space-y-6"
                        >
                            <div className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-8 text-center">
                                <div className="w-12 h-12 rounded-xl bg-emerald-500/12 border border-emerald-500/25 flex items-center justify-center mx-auto mb-4">
                                    <Shield className="w-6 h-6 text-emerald-400" />
                                </div>
                                <h3 className="text-base font-semibold text-[var(--text-primary)] mb-2">{t('advancedConfig.tabs.structure', 'Structure Overrides')}</h3>
                                <p className="text-[var(--text-secondary)] text-sm max-w-md mx-auto mb-4">
                                    {t('advancedConfig.structureNotImplemented', 'Per-structure resistance overrides are not yet implemented due to ARK INI limitations.')}
                                </p>
                                <div className="bg-emerald-500/8 border border-emerald-500/20 rounded-lg p-3.5 max-w-md mx-auto">
                                    <p className="text-xs text-emerald-300 flex items-center justify-center gap-2">
                                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                        {t('advancedConfig.structureHint', 'Use Global Structure Resistance in the Event Profiles tab for general balancing.')}
                                    </p>
                                </div>
                            </div>
                        </motion.div>
                    )}

                    {/* ── TRANSFER POLICY ── */}
                    {activeTab === 'transfer' && (
                        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
                            className="space-y-5 max-w-5xl"
                        >
                            {/* Enable Toggle */}
                            <div className="bg-[var(--surface)] p-5 rounded-xl border border-[var(--border)] flex items-center justify-between gap-4">
                                <div>
                                    <h3 className="text-base font-semibold text-[var(--text-primary)]">{t('advancedConfig.enableTransferPolicy', 'Enable Custom Transfer Policy')}</h3>
                                    <p className="text-[var(--text-secondary)] text-sm mt-0.5">{t('advancedConfig.enableTransferPolicyDesc', 'Enforce whitelists and limits for item/dino transfers')}</p>
                                </div>
                                <button onClick={() => transferPolicy && setTransferPolicy({ ...transferPolicy, enabled: !transferPolicy.enabled })}
                                    className={`relative w-12 h-7 rounded-full transition-colors border ${transferPolicy?.enabled ? 'bg-amber-500 border-amber-500' : 'bg-[var(--surface-active)] border-[var(--border)]'}`}
                                >
                                    <div className={`absolute top-[3px] left-[3px] w-5 h-5 bg-white rounded-full transition-transform ${
                                        transferPolicy?.enabled ? 'translate-x-5' : 'translate-x-0'
                                    }`} />
                                </button>
                            </div>

                            {/* Whitelists */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                <div className={`bg-[var(--surface)] p-5 rounded-xl border transition-colors ${
                                    transferPolicy?.enabled ? 'border-amber-500/30' : 'border-[var(--border)] opacity-60'
                                }`}>
                                    <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-1 flex items-center gap-2">
                                        <Layers className="w-4 h-4 text-amber-400" /> {t('advancedConfig.itemWhitelist', 'Item Whitelist')}
                                    </h3>
                                    <p className="text-xs text-[var(--text-muted)] mb-3">{t('advancedConfig.itemWhitelistDesc', 'Comma-separated Blueprint Paths or Item Names')}</p>
                                    <textarea value={transferPolicy?.item_whitelist || ''}
                                        onChange={e => transferPolicy && setTransferPolicy({ ...transferPolicy, item_whitelist: e.target.value })}
                                        className="w-full h-48 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg p-3.5 text-sm text-[var(--text-primary)] focus:border-amber-500 focus:outline-none resize-none font-mono"
                                        placeholder="PrimalItemResource_Metal_C&#10;PrimalItemResource_Polymer_C"
                                        disabled={!transferPolicy?.enabled}
                                    />
                                </div>
                                <div className={`bg-[var(--surface)] p-5 rounded-xl border transition-colors ${
                                    transferPolicy?.enabled ? 'border-amber-500/30' : 'border-[var(--border)] opacity-60'
                                }`}>
                                    <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-1 flex items-center gap-2">
                                        <Shield className="w-4 h-4 text-amber-400" /> {t('advancedConfig.dinoWhitelist', 'Dino Whitelist')}
                                    </h3>
                                    <p className="text-xs text-[var(--text-muted)] mb-3">{t('advancedConfig.dinoWhitelistDesc', 'Comma-separated Dino Character BPs')}</p>
                                    <textarea value={transferPolicy?.dino_whitelist || ''}
                                        onChange={e => transferPolicy && setTransferPolicy({ ...transferPolicy, dino_whitelist: e.target.value })}
                                        className="w-full h-48 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg p-3.5 text-sm text-[var(--text-primary)] focus:border-amber-500 focus:outline-none resize-none font-mono"
                                        placeholder="Rex_Character_BP_C&#10;Argent_Character_BP_C"
                                        disabled={!transferPolicy?.enabled}
                                    />
                                </div>
                            </div>

                            {/* Transfer Limits */}
                            <div className={`bg-[var(--surface)] p-5 rounded-xl border transition-colors ${
                                transferPolicy?.enabled ? 'border-amber-500/30' : 'border-[var(--border)] opacity-60'
                            }`}>
                                <MultiplierSlider label={t('advancedConfig.maxQuantity', 'Max Item Quantity per Transfer')} value={transferPolicy?.max_quantity || 100}
                                    onChange={v => transferPolicy && setTransferPolicy({ ...transferPolicy, max_quantity: Math.round(v) })}
                                    min={1} max={1000} step={1} color="amber" suffix="" description={t('advancedConfig.maxQuantityDesc', 'Maximum number of items allowed per transfer action')}
                                />
                            </div>

                            <div className="flex justify-end">
                                <button onClick={handleSavePolicy} disabled={isSaving}
                                    className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm rounded-lg transition-colors flex items-center gap-2 disabled:opacity-50"
                                >
                                    {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                                    {t('advancedConfig.savePolicy', 'Save Policy')}
                                </button>
                            </div>
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
        </div>
    );
}
