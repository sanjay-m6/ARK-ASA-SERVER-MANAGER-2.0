import { useState } from 'react';
import { User, Bone, Zap, Heart, Wind, Beef, Weight, Sword, Activity, Shield, Brain, ChevronDown, ChevronUp, RotateCcw, Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../utils/helpers';
import { NumberInput } from '../ui/NumberInput';

// Stat definitions with their INI keys and descriptions
const PLAYER_STATS = [
    { id: 0, name: 'Health', icon: Heart, description: 'Maximum health points' },
    { id: 1, name: 'Stamina', icon: Activity, description: 'Maximum stamina for sprinting and actions' },
    { id: 2, name: 'Torpidity', icon: Brain, description: 'Resistance to being knocked out' },
    { id: 3, name: 'Oxygen', icon: Wind, description: 'Breath capacity underwater' },
    { id: 4, name: 'Food', icon: Beef, description: 'Maximum food capacity' },
    { id: 5, name: 'Water', icon: Zap, description: 'Maximum water capacity' },
    { id: 6, name: 'Temperature', icon: Shield, description: 'Temperature resistance (unused)' },
    { id: 7, name: 'Weight', icon: Weight, description: 'Maximum carry weight' },
    { id: 8, name: 'Melee Damage', icon: Sword, description: 'Base melee damage' },
    { id: 9, name: 'Movement Speed', icon: Activity, description: 'Base movement speed' },
    { id: 10, name: 'Fortitude', icon: Shield, description: 'Resistance to weather and torpor' },
    { id: 11, name: 'Crafting Speed', icon: Brain, description: 'Crafting speed' },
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
const presetButtonClass = (_tone: 'slate' | 'green' | 'red', active: boolean): string => {
    const base = 'h-8 px-3 rounded-[6px] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer border';
    return cn(
        base,
        active
            ? 'bg-[var(--button-primary)] text-[var(--button-primary-text)] border-transparent'
            : 'bg-[var(--surface)] text-[var(--text-secondary)] border-[var(--border)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
    );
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
        icon: React.ComponentType<{ className?: string; strokeWidth?: number }>,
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
                    'bg-[var(--surface)] rounded-[10px] border transition-colors duration-150 ease-unslop',
                    isDisabled
                        ? 'opacity-60 cursor-not-allowed border-[var(--border)]'
                        : isExpanded
                            ? 'border-[var(--accent)]/50'
                            : 'border-[var(--border)] hover:border-[var(--border-hover)]'
                )}
            >
                <div
                    className={cn('flex items-center justify-between p-3', !isDisabled && 'cursor-pointer')}
                    onClick={() => !isDisabled && toggleStat(statId)}
                >
                    <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-[6px] bg-[var(--bg-deep)] border border-[var(--border)] flex items-center justify-center shrink-0">
                            <Icon className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <div className="text-sm font-medium text-[var(--text-primary)]">{name}</div>
                                {isDisabled && (
                                    <span className="text-xs bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-muted)] px-2 py-0.5 rounded-[4px]">
                                        {t('statMultiplierEditor.asaDisabled', 'ASA Disabled')}
                                    </span>
                                )}
                            </div>
                            <div className="text-xs text-[var(--text-secondary)]">{description}</div>
                        </div>
                    </div>
                    <div className="flex items-center gap-3">
                        {!isDisabled && (
                            <div className={cn(
                                'px-2.5 py-1 rounded-[6px] font-mono text-xs font-medium tabular-nums border',
                                value === 1.0
                                    ? 'bg-[var(--bg-deep)] text-[var(--text-secondary)] border-[var(--border)]'
                                    : value > 1.0
                                        ? 'bg-[var(--bg-deep)] text-[var(--success)] border-[var(--success)]/30'
                                        : 'bg-[var(--bg-deep)] text-[var(--danger)] border-[var(--danger)]/30'
                            )}>
                                {formatMult(value)}x
                            </div>
                        )}
                        {!isDisabled && (isExpanded ? (
                            <ChevronUp className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                        ) : (
                            <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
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
                                className="flex-1 h-2 bg-[var(--surface-hover)] rounded-full appearance-none cursor-pointer accent-[var(--accent)]"
                            />
                            <NumberInput
                                min={0}
                                max={100}
                                value={value}
                                onValueChange={setValue}
                                className="w-20 h-8 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[6px] px-2 text-center text-[var(--text-primary)] font-mono tabular-nums text-xs focus:outline-none focus:border-[var(--accent)]"
                            />
                        </div>
                        <div className="flex gap-2">
                            {[0.5, 1.0, 2.0, 5.0, 10.0].map(preset => (
                                <button
                                    type="button"
                                    key={preset}
                                    onClick={() => setValue(preset)}
                                    className={cn(
                                        'flex-1 h-7 rounded-[6px] text-xs font-mono font-medium transition-colors duration-150 ease-unslop cursor-pointer tabular-nums border',
                                        value === preset
                                            ? 'bg-[var(--button-primary)] text-[var(--button-primary-text)] border-transparent'
                                            : 'bg-[var(--bg-deep)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border)]'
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
                <div className="flex items-center gap-1 bg-[var(--bg-deep)] border border-[var(--border)] p-1 rounded-[10px]">
                    <button
                        type="button"
                        onClick={() => setActiveTab('player')}
                        className={cn(
                            'h-8 flex items-center gap-2 px-3 rounded-[6px] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer border',
                            activeTab === 'player'
                                ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border-[var(--border-hover)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border-transparent'
                        )}
                    >
                        <User className="w-4 h-4" strokeWidth={1.5} />
                        <span>{t('statMultiplierEditor.playerStats', 'Player Stats')}</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('dino')}
                        className={cn(
                            'h-8 flex items-center gap-2 px-3 rounded-[6px] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer border',
                            activeTab === 'dino'
                                ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border-[var(--border-hover)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border-transparent'
                        )}
                    >
                        <Bone className="w-4 h-4" strokeWidth={1.5} />
                        <span>{t('statMultiplierEditor.dinoStats', 'Dino Stats')}</span>
                    </button>
                </div>

                {/* Preset buttons */}
                <div className="flex items-center gap-1.5 flex-wrap justify-end">
                    <span className="text-xs text-[var(--text-muted)] mr-1">{t('statMultiplierEditor.presets', 'Presets')}</span>
                    {PRESET_BUTTONS.map(btn => (
                        <button
                            type="button"
                            key={btn.key}
                            onClick={() => applyPreset(btn.key)}
                            title={t(`statMultiplierEditor.presetButtons.${btn.key}.title`, { defaultValue: btn.title })}
                            aria-pressed={activePreset === btn.key}
                            className={presetButtonClass(btn.tone, activePreset === btn.key)}
                        >
                            {t(`statMultiplierEditor.presetButtons.${btn.key}.label`, { defaultValue: btn.label })}
                        </button>
                    ))}
                    <span className="w-px h-5 bg-[var(--border)] mx-1" aria-hidden="true" />
                    <button
                        type="button"
                        onClick={() => applyPreset('official')}
                        className="w-8 h-8 flex items-center justify-center bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-[6px] transition-colors duration-150 ease-unslop cursor-pointer"
                        title={t('statMultiplierEditor.resetAll', 'Reset all to Official (vanilla) defaults')}
                    >
                        <RotateCcw className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                </div>
            </div>

            {/* Dino type selector (only for dino tab) */}
            {activeTab === 'dino' && (
                <div className="flex gap-1 p-1 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[10px]">
                    {DINO_STAT_TYPES.map(type => (
                        <button
                            type="button"
                            key={type.key}
                            onClick={() => setActiveDinoType(type.key)}
                            className={cn(
                                'flex-1 py-2 px-3 rounded-[6px] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer border',
                                activeDinoType === type.key
                                    ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border-[var(--border-hover)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border-transparent'
                            )}
                        >
                            <div>{t(`statMultiplierEditor.dinoTypes.${type.key}.label`, { defaultValue: type.label })}</div>
                            <div className="text-xs text-[var(--text-muted)] font-normal mt-0.5">{t(`statMultiplierEditor.dinoTypes.${type.key}.description`, { defaultValue: type.description })}</div>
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
            <div className="bg-[var(--surface)] rounded-[12px] p-4 border border-[var(--border)]">
                <h4 className="text-xs font-medium text-[var(--text-primary)] mb-2 flex items-center gap-2">
                    <Info className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                    <span>{t('statMultiplierEditor.howItWorks', 'How Per-Stat Multipliers Work')}</span>
                </h4>
                <ul className="text-xs text-[var(--text-secondary)] space-y-1 tabular-nums">
                    <li>· <span className="font-medium text-[var(--success)]">{t('statMultiplierEditor.above', 'Above 1.0x')}</span> = {t('statMultiplierEditor.aboveDesc', 'more points per level')}</li>
                    <li>· <span className="font-medium text-[var(--danger)]">{t('statMultiplierEditor.below', 'Below 1.0x')}</span> = {t('statMultiplierEditor.belowDesc', 'fewer points per level')}</li>
                    <li>· <span className="font-medium text-[var(--text-primary)] font-mono">1.0x</span> = {t('statMultiplierEditor.uniformDesc', 'flat uniform baseline for every stat (not the same as vanilla)')}</li>
                    <li>· <span className="font-medium text-[var(--text-primary)]">{t('statMultiplierEditor.presetButtons.official.label', 'Official')}</span> = {t('statMultiplierEditor.officialDesc', 'real vanilla defaults (e.g. tamed Health 0.2x, Damage 0.17x)')}</li>
                    <li>· {t('statMultiplierEditor.writtenTo', 'Changes are written to')} <code className="text-[var(--accent)] font-mono">Game.ini</code></li>
                </ul>
            </div>
        </div>
    );
}
