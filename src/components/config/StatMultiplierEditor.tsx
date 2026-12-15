import { useState } from 'react';
import { User, Bone, Zap, Heart, Wind, Beef, Weight, Sword, Activity, Shield, Brain, ChevronDown, ChevronUp, RotateCcw, Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../utils/helpers';
import { NumberInput } from '../ui/NumberInput';

// Stat definitions with their INI keys and descriptions
const PLAYER_STATS = [
    { id: 0, name: 'Health', icon: Heart, color: 'text-red-400', description: 'Maximum health points' },
    { id: 1, name: 'Stamina', icon: Activity, color: 'text-yellow-400', description: 'Maximum stamina for sprinting and actions' },
    { id: 2, name: 'Torpidity', icon: Brain, color: 'text-purple-400', description: 'Resistance to being knocked out' },
    { id: 3, name: 'Oxygen', icon: Wind, color: 'text-cyan-400', description: 'Breath capacity underwater' },
    { id: 4, name: 'Food', icon: Beef, color: 'text-orange-400', description: 'Maximum food capacity' },
    { id: 5, name: 'Water', icon: Zap, color: 'text-blue-400', description: 'Maximum water capacity' },
    { id: 6, name: 'Temperature', icon: Shield, color: 'text-slate-400', description: 'Temperature resistance (unused)' },
    { id: 7, name: 'Weight', icon: Weight, color: 'text-amber-400', description: 'Maximum carry weight' },
    { id: 8, name: 'Melee Damage', icon: Sword, color: 'text-rose-400', description: 'Base melee damage' },
    { id: 9, name: 'Movement Speed', icon: Activity, color: 'text-green-400', description: 'Base movement speed' },
    { id: 10, name: 'Fortitude', icon: Shield, color: 'text-indigo-400', description: 'Resistance to weather and torpor' },
    { id: 11, name: 'Crafting Speed', icon: Brain, color: 'text-teal-400', description: 'Crafting speed' },
];

const DINO_STAT_TYPES = [
    { key: 'Wild', label: 'Wild', description: 'Per-level stat gain for wild dinos', prefix: 'PerLevelStatsMultiplier_DinoWild' },
    { key: 'Tamed', label: 'Tamed', description: 'Per-level stat gain after taming', prefix: 'PerLevelStatsMultiplier_DinoTamed' },
    { key: 'TamedAdd', label: 'Tamed Add', description: 'Additive bonus on tame', prefix: 'PerLevelStatsMultiplier_DinoTamed_Add' },
    { key: 'TamedAffinity', label: 'Tamed Affinity', description: 'Bonus based on taming effectiveness', prefix: 'PerLevelStatsMultiplier_DinoTamed_Affinity' },
];

// Official (vanilla) per-level stat defaults. PerLevelStatsMultiplier in the INI
// REPLACES the game's internal default rather than multiplying on top of it, so the
// real "no change" value is the table below — NOT 1.0 for every cell. Only Health (0)
// and Damage (8) differ from 1.0, and only for the tamed variants.
// Source: ark.wiki.gg PerLevelStatsMultiplier default table. Wild = all 1.0.
const OFFICIAL_DINO_DEFAULTS: Record<string, Record<number, number>> = {
    Tamed: { 0: 0.2, 8: 0.17 },
    TamedAdd: { 0: 0.14, 8: 0.14 },
    TamedAffinity: { 0: 0.44, 8: 0.44 },
};

const officialDinoDefault = (type: string, statId: number): number =>
    OFFICIAL_DINO_DEFAULTS[type]?.[statId] ?? 1.0;

// Format a multiplier without losing precision (0.17) or trailing-zero noise (1.00 -> 1).
const formatMult = (v: number): string => v.toFixed(2).replace(/\.?0+$/, '');

type PresetKey = 'official' | 'uniform' | 'boosted' | 'pvp';

// Flat value applied to every stat for the non-vanilla presets. "official" is handled
// separately because its value is per-stat (see officialDinoDefault).
const UNIFORM_PRESET_VALUES: Record<Exclude<PresetKey, 'official'>, number> = {
    uniform: 1.0,
    boosted: 2.0,
    pvp: 1.5,
};

const PRESET_BUTTONS: { key: PresetKey; label: string; tone: 'slate' | 'green' | 'red'; title: string }[] = [
    { key: 'official', label: 'Official', tone: 'slate', title: 'Restore real vanilla defaults (tamed Health 0.2x, Damage 0.17x, etc.)' },
    { key: 'uniform', label: '1.0x', tone: 'slate', title: 'Set every stat to a flat 1.0x (not vanilla — a uniform baseline)' },
    { key: 'boosted', label: 'Boosted 2x', tone: 'green', title: 'Double the per-level gain for every stat' },
    { key: 'pvp', label: 'PvP 1.5x', tone: 'red', title: '1.5x per-level gain for every stat' },
];

// Button styling, with a distinct highlighted state when the preset is currently active.
const presetButtonClass = (tone: 'slate' | 'green' | 'red', active: boolean): string => {
    const base = 'px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer';
    if (tone === 'green') {
        return cn(base, active
            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
            : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 hover:bg-emerald-500/20');
    }
    if (tone === 'red') {
        return cn(base, active
            ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
            : 'bg-rose-500/10 text-rose-400 border border-rose-500/20 hover:bg-rose-500/20');
    }
    return cn(base, active
        ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border border-sky-500/40'
        : 'bg-[var(--surface)] text-[var(--text-secondary)] border border-[var(--border)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]');
};

interface StatMultiplierEditorProps {
    getValue: (source: 'GameUserSettings' | 'Game', section: string, key: string, defaultValue?: string) => string;
    setValue: (source: 'GameUserSettings' | 'Game', section: string, key: string, value: string) => void;
}

export default function StatMultiplierEditor({ getValue, setValue }: StatMultiplierEditorProps) {
    const { t } = useTranslation();
    const [activeTab, setActiveTab] = useState<'player' | 'dino'>('player');
    const [activeDinoType, setActiveDinoType] = useState('Wild');
    const [expandedStats, setExpandedStats] = useState<Set<number>>(new Set());

    // Get/set player stat multiplier
    const getPlayerStat = (statId: number) => {
        const key = `PerLevelStatsMultiplier_Player[${statId}]`;
        const v = parseFloat(getValue('Game', '/Script/ShooterGame.ShooterGameMode', key, '1.0'));
        return Number.isFinite(v) ? v : 1.0; // a real 0.0 (stat disabled) must not show as 1.0
    };

    const setPlayerStat = (statId: number, value: number) => {
        const key = `PerLevelStatsMultiplier_Player[${statId}]`;
        setValue('Game', '/Script/ShooterGame.ShooterGameMode', key, formatMult(value));
    };

    // Get/set dino stat multiplier
    const getDinoStat = (statId: number, type: string) => {
        const prefix = DINO_STAT_TYPES.find(t => t.key === type)?.prefix || 'PerLevelStatsMultiplier_DinoWild';
        const key = `${prefix}[${statId}]`;
        const def = officialDinoDefault(type, statId);
        const v = parseFloat(getValue('Game', '/Script/ShooterGame.ShooterGameMode', key, def.toString()));
        return Number.isFinite(v) ? v : def;
    };

    const setDinoStat = (statId: number, type: string, value: number) => {
        const prefix = DINO_STAT_TYPES.find(t => t.key === type)?.prefix || 'PerLevelStatsMultiplier_DinoWild';
        const key = `${prefix}[${statId}]`;
        setValue('Game', '/Script/ShooterGame.ShooterGameMode', key, formatMult(value));
    };

    const toggleStat = (statId: number) => {
        const newExpanded = new Set(expandedStats);
        if (newExpanded.has(statId)) {
            newExpanded.delete(statId);
        } else {
            newExpanded.add(statId);
        }
        setExpandedStats(newExpanded);
    };

    // The value a given preset expects for one stat in the current view.
    // "official" is per-stat/type (vanilla); the others are a flat multiplier.
    const expectedPresetValue = (preset: PresetKey, statId: number): number =>
        preset === 'official'
            ? (activeTab === 'player' ? 1.0 : officialDinoDefault(activeDinoType, statId))
            : UNIFORM_PRESET_VALUES[preset];

    // Apply preset multipliers across every stat in the current view.
    const applyPreset = (preset: PresetKey) => {
        PLAYER_STATS.forEach(stat => {
            const value = expectedPresetValue(preset, stat.id);
            if (activeTab === 'player') {
                setPlayerStat(stat.id, value);
            } else {
                setDinoStat(stat.id, activeDinoType, value);
            }
        });
    };

    // The preset (if any) the current values already match — used to highlight the button.
    const activePreset: PresetKey | null = (() => {
        const current = (statId: number) =>
            activeTab === 'player' ? getPlayerStat(statId) : getDinoStat(statId, activeDinoType);
        const matches = (preset: PresetKey) =>
            PLAYER_STATS.every(s => Math.abs(current(s.id) - expectedPresetValue(preset, s.id)) < 1e-6);
        return PRESET_BUTTONS.find(b => matches(b.key))?.key ?? null;
    })();

    const renderStatSlider = (
        statId: number,
        name: string,
        icon: React.ComponentType<{ className?: string }>,
        color: string,
        description: string,
        getValue: () => number,
        setValue: (value: number) => void
    ) => {
        const Icon = icon;
        const value = getValue();
        const isExpanded = expandedStats.has(statId);
        const isDisabled = statId === 9; // Movement Speed is disabled in ASA

        return (
            <div
                key={statId}
                className={cn(
                    "bg-[var(--surface)] rounded-xl border transition-colors",
                    isDisabled ? "opacity-60 cursor-not-allowed border-[var(--border)]" : (isExpanded ? "border-sky-500/40" : "border-[var(--border)] hover:border-[var(--border-hover)]")
                )}
            >
                <div
                    className={cn("flex items-center justify-between p-3", !isDisabled && "cursor-pointer")}
                    onClick={() => !isDisabled && toggleStat(statId)}
                >
                    <div className="flex items-center gap-3">
                        <div className={cn("p-2 rounded-lg bg-[var(--bg-primary)] border border-[var(--border)]")}>
                            <Icon className={cn("w-4 h-4", color)} />
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <div className="text-sm font-medium text-[var(--text-primary)]">{name}</div>
                                {isDisabled && <span className="text-xs bg-[var(--surface-hover)] text-[var(--text-muted)] px-1.5 py-0.5 rounded">{t('statMultiplierEditor.asaDisabled', 'ASA Disabled')}</span>}
                            </div>
                            <div className="text-xs text-[var(--text-secondary)]">{description}</div>
                        </div>
                    </div>
                    <div className="flex items-center gap-3">
                        {!isDisabled && (
                            <div className={cn(
                                "px-2.5 py-1 rounded-lg font-mono text-xs font-medium tabular-nums",
                                value === 1.0 ? "bg-[var(--surface-hover)] text-[var(--text-secondary)] border border-[var(--border)]" :
                                    value > 1.0 ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/25" :
                                        "bg-rose-500/15 text-rose-400 border border-rose-500/25"
                            )}>
                                {formatMult(value)}x
                            </div>
                        )}
                        {!isDisabled && (isExpanded ? (
                            <ChevronUp className="w-4 h-4 text-[var(--text-muted)]" />
                        ) : (
                            <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                        ))}
                    </div>
                </div>

                {isExpanded && (
                    <div className="px-3 pb-3 space-y-3 border-t border-[var(--border)] mt-1 pt-3">
                        <div className="flex items-center gap-4">
                            <input
                                type="range"
                                min="0"
                                max="10"
                                step="0.1"
                                value={value}
                                onChange={(e) => setValue(parseFloat(e.target.value))}
                                className="flex-1 h-2 bg-[var(--surface-hover)] rounded-lg appearance-none cursor-pointer accent-sky-500"
                            />
                            <NumberInput
                                min={0}
                                max={100}
                                value={value}
                                onValueChange={setValue}
                                className="w-20 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-2 py-1 text-center text-[var(--text-primary)] font-mono tabular-nums text-sm focus:outline-none focus:border-sky-500"
                            />
                        </div>
                        <div className="flex gap-2">
                            {[0.5, 1.0, 2.0, 5.0, 10.0].map(preset => (
                                <button
                                    key={preset}
                                    onClick={() => setValue(preset)}
                                    className={cn(
                                        "flex-1 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer tabular-nums",
                                        value === preset
                                            ? "bg-sky-500 text-slate-950 font-semibold"
                                            : "bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)]"
                                    )}
                                >
                                    {preset}x
                                </button>
                            ))}
                        </div>
                    </div>
                )}
            </div>
        );
    };

    return (
        <div className="space-y-5">
            {/* Header with tabs */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 bg-[var(--bg-primary)] border border-[var(--border)] p-1 rounded-xl">
                    <button
                        onClick={() => setActiveTab('player')}
                        className={cn(
                            "flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer",
                            activeTab === 'player'
                                ? "bg-sky-500/15 text-sky-400 border border-sky-500/25"
                                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                        )}
                    >
                        <User className="w-4 h-4" strokeWidth={1.5} />
                        {t('statMultiplierEditor.playerStats', 'Player Stats')}
                    </button>
                    <button
                        onClick={() => setActiveTab('dino')}
                        className={cn(
                            "flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer",
                            activeTab === 'dino'
                                ? "bg-amber-500/15 text-amber-400 border border-amber-500/25"
                                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                        )}
                    >
                        <Bone className="w-4 h-4" strokeWidth={1.5} />
                        {t('statMultiplierEditor.dinoStats', 'Dino Stats')}
                    </button>
                </div>

                {/* Preset buttons */}
                <div className="flex items-center gap-1.5 flex-wrap justify-end">
                    <span className="text-xs text-[var(--text-muted)] mr-0.5">{t('statMultiplierEditor.presets', 'Presets:')}</span>
                    {PRESET_BUTTONS.map(btn => (
                        <button
                            key={btn.key}
                            onClick={() => applyPreset(btn.key)}
                            title={t(`statMultiplierEditor.presetButtons.${btn.key}.title`, { defaultValue: btn.title })}
                            aria-pressed={activePreset === btn.key}
                            className={presetButtonClass(btn.tone, activePreset === btn.key)}
                        >
                            {t(`statMultiplierEditor.presetButtons.${btn.key}.label`, { defaultValue: btn.label })}
                        </button>
                    ))}
                    <span className="w-px h-5 bg-[var(--border)] mx-0.5" aria-hidden="true" />
                    <button
                        onClick={() => applyPreset('official')}
                        className="p-1.5 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg transition-colors cursor-pointer"
                        title={t('statMultiplierEditor.resetAll', 'Reset all to Official (vanilla) defaults')}
                    >
                        <RotateCcw className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                </div>
            </div>

            {/* Dino type selector (only for dino tab) */}
            {activeTab === 'dino' && (
                <div className="flex gap-1.5 p-1 bg-[var(--bg-primary)] border border-[var(--border)] rounded-xl">
                    {DINO_STAT_TYPES.map(type => (
                        <button
                            key={type.key}
                            onClick={() => setActiveDinoType(type.key)}
                            className={cn(
                                "flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer",
                                activeDinoType === type.key
                                    ? "bg-amber-500/15 text-amber-400 border border-amber-500/25 font-semibold"
                                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                            )}
                        >
                            <div>{t(`statMultiplierEditor.dinoTypes.${type.key}.label`, { defaultValue: type.label })}</div>
                            <div className="text-xs opacity-70 font-normal">{t(`statMultiplierEditor.dinoTypes.${type.key}.description`, { defaultValue: type.description })}</div>
                        </button>
                    ))}
                </div>
            )}

            {/* Stat sliders */}
            <div className="grid gap-2">
                {PLAYER_STATS.map(stat => (
                    renderStatSlider(
                        stat.id,
                        t(`statMultiplierEditor.stats.${stat.id}.name`, { defaultValue: stat.name }),
                        stat.icon,
                        stat.color,
                        t(`statMultiplierEditor.stats.${stat.id}.description`, { defaultValue: stat.description }),
                        activeTab === 'player'
                            ? () => getPlayerStat(stat.id)
                            : () => getDinoStat(stat.id, activeDinoType),
                        activeTab === 'player'
                            ? (value) => setPlayerStat(stat.id, value)
                            : (value) => setDinoStat(stat.id, activeDinoType, value)
                    )
                ))}
            </div>

            {/* Info box */}
            <div className="bg-[var(--surface)] rounded-xl p-4 border border-[var(--border)]">
                <h4 className="text-sm font-medium text-[var(--text-primary)] mb-2 flex items-center gap-2">
                    <Info className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                    <span>{t('statMultiplierEditor.howItWorks', 'How Per-Stat Multipliers Work')}</span>
                </h4>
                <ul className="text-xs text-[var(--text-secondary)] space-y-1">
                    <li>• <strong className="text-emerald-400">{t('statMultiplierEditor.above', 'Above 1.0x')}</strong> = {t('statMultiplierEditor.aboveDesc', 'more points per level')}</li>
                    <li>• <strong className="text-rose-400">{t('statMultiplierEditor.below', 'Below 1.0x')}</strong> = {t('statMultiplierEditor.belowDesc', 'fewer points per level')}</li>
                    <li>• <strong className="text-[var(--text-primary)] font-mono">1.0x</strong> = {t('statMultiplierEditor.uniformDesc', 'flat uniform baseline for every stat (not the same as vanilla)')}</li>
                    <li>• <strong className="text-[var(--text-primary)]">{t('statMultiplierEditor.presetButtons.official.label', 'Official')}</strong> = {t('statMultiplierEditor.officialDesc', 'real vanilla defaults (e.g. tamed Health 0.2x, Damage 0.17x)')}</li>
                    <li>• {t('statMultiplierEditor.writtenTo', 'Changes are written to')} <code className="text-sky-400 font-mono">Game.ini</code></li>
                </ul>
            </div>
        </div>
    );
}
