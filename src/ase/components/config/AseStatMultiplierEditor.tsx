import React, { useState, memo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Heart, Zap, Moon, Wind, Apple, Droplet, Thermometer, Scale, Swords, Gauge, Shield, Wrench,
  ChevronDown, RotateCcw, Sliders, Check, User, Compass, Settings
} from 'lucide-react';
import { AseGameConfig } from '../../types/ase.types';
import { cn } from '../../../utils/helpers';
import { useTranslation } from 'react-i18next';

const UNSLOP_EASE = [0.22, 1, 0.36, 1] as const;

interface AseStatMultiplierEditorProps {
  config: AseGameConfig;
  onChange: (updatedConfig: AseGameConfig) => void;
}

interface StatDef {
  index: number;
  label: string;
  icon: React.ReactNode;
  step?: number;
  min?: number;
  max?: number;
  isLevels?: boolean;
}

const STAT_DEFINITIONS: StatDef[] = [
  { index: 0, label: 'Health', icon: <Heart className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />, step: 0.1, min: 0 },
  { index: 1, label: 'Stamina', icon: <Zap className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />, step: 0.1, min: 0 },
  { index: 2, label: 'Torpidity', icon: <Moon className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />, step: 0.1, min: 0 },
  { index: 3, label: 'Oxygen', icon: <Wind className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />, step: 0.1, min: 0 },
  { index: 4, label: 'Food', icon: <Apple className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />, step: 0.1, min: 0 },
  { index: 5, label: 'Water', icon: <Droplet className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />, step: 0.1, min: 0 },
  { index: 6, label: 'Temperature', icon: <Thermometer className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />, step: 0.1, min: 0 },
  { index: 7, label: 'Weight', icon: <Scale className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />, step: 0.1, min: 0 },
  { index: 8, label: 'Damage', icon: <Swords className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />, step: 0.1, min: 0 },
  { index: 9, label: 'Speed', icon: <Gauge className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />, step: 0.1, min: 0 },
  { index: 10, label: 'Fortitude', icon: <Shield className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />, step: 0.1, min: 0 },
  { index: 11, label: 'Crafting', icon: <Wrench className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />, step: 0.1, min: 0 }
];

interface StatMultiplierRowProps {
  stat: StatDef;
  value: number;
  min: number;
  max: number;
  step: number;
  isMutagen: boolean;
  onChange: (val: number) => void;
}

const StatMultiplierRow: React.FC<StatMultiplierRowProps> = memo(({
  stat,
  value,
  min,
  max,
  step,
  isMutagen,
  onChange
}) => {
  const { t } = useTranslation();
  const [draftValue, setDraftValue] = useState<string | null>(null);
  const displayValue = draftValue ?? String(value);

  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawVal = e.target.value;
    setDraftValue(rawVal);

    const parsed = parseFloat(rawVal);
    if (!isNaN(parsed)) {
      onChange(parsed);
    }
  };

  const handleBlur = () => {
    setDraftValue(null);
  };

  const fillPercentage = Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));

  return (
    <div className="flex items-center gap-4 py-2 group/slider">
      <div className="flex items-center gap-2.5 w-32 shrink-0">
        {stat.icon}
        <span className="text-xs font-medium text-[var(--text-secondary)] group-hover/slider:text-[var(--text-primary)] transition-colors duration-150 ease-unslop">
          {t(`ase.statMultiplier.stats.${stat.index}`, stat.label)}
        </span>
      </div>

      <div className="flex-1 flex items-center gap-3">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={Math.min(max, Math.max(min, value))}
          onChange={(e) => {
            const val = parseFloat(e.target.value);
            onChange(val);
            setDraftValue(null);
          }}
          className="w-full accent-[var(--game-accent)] h-1.5 rounded-full appearance-none cursor-pointer focus:outline-none"
          style={{
            background: `linear-gradient(to right, var(--game-accent) 0%, var(--game-accent) ${fillPercentage}%, var(--border) ${fillPercentage}%, var(--border) 100%)`,
          }}
        />

        <div className="w-20 shrink-0 flex items-center gap-1.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] px-2.5 h-8 group-focus-within/slider:border-[var(--game-accent)] transition-colors duration-150 ease-unslop">
          <input
            type="text"
            value={displayValue}
            onChange={handleTextChange}
            onBlur={handleBlur}
            className="w-full bg-transparent text-[var(--text-primary)] font-mono text-xs tabular-nums focus:outline-none text-right"
          />
          <span className="text-xs font-mono text-[var(--text-muted)] shrink-0 select-none">
            {isMutagen ? 'L' : 'x'}
          </span>
        </div>
      </div>
    </div>
  );
});

StatMultiplierRow.displayName = 'StatMultiplierRow';

export const AseStatMultiplierEditor: React.FC<AseStatMultiplierEditorProps> = memo(({ config, onChange }) => {
  const { t } = useTranslation();
  // Collapsible sections state
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    playerBase: true,
    playerPerLevel: true,
    wildPerLevel: false,
    wildMutagen: false,
    tamedPerLevel: true,
    tamedAdd: false,
    tamedAffinity: false,
    tamedMutagen: false
  });

  // Enable/Disable sections state (checkboxes like ASM)
  const [enabledSections, setEnabledSections] = useState<Record<string, boolean>>({
    playerBase: true,
    playerPerLevel: true,
    wildPerLevel: false,
    wildMutagen: false,
    tamedPerLevel: true,
    tamedAdd: false,
    tamedAffinity: false,
    tamedMutagen: false
  });

  const toggleSection = (section: string) => {
    setOpenSections(prev => ({ ...prev, [section]: !prev[section] }));
  };

  const toggleEnabled = (section: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setEnabledSections(prev => {
      const updated = { ...prev, [section]: !prev[section] };
      // If we enable it, also make sure it collapses open
      if (updated[section]) {
        setOpenSections(open => ({ ...open, [section]: true }));
      }
      return updated;
    });
  };

  const handleArrayChange = (
    key: keyof AseGameConfig,
    index: number,
    value: number
  ) => {
    const currentArray = [...((config[key] as number[]) || Array(12).fill(1.0))];
    currentArray[index] = value;
    onChange({
      ...config,
      [key]: currentArray
    });
  };

  const resetArray = (key: keyof AseGameConfig, defaultValues: number[]) => {
    onChange({
      ...config,
      [key]: [...defaultValues]
    });
  };

  const renderSectionHeader = (
    id: string,
    title: string,
    onReset: () => void
  ) => {
    const isOpen = openSections[id];
    const isEnabled = enabledSections[id];

    return (
      <div
        onClick={() => toggleSection(id)}
        className={cn(
          'flex items-center justify-between px-4 py-3 bg-[var(--surface)] border border-[var(--border)] rounded-[10px] cursor-pointer transition-colors duration-150 ease-unslop select-none',
          isOpen && 'rounded-b-none border-b-[var(--border)]',
          isEnabled ? 'hover:border-[var(--border-hover)]' : 'opacity-60'
        )}
      >
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={(e) => toggleEnabled(id, e)}
            className={cn(
              'w-5 h-5 rounded-[4px] border flex items-center justify-center transition-colors duration-150 ease-unslop shrink-0 cursor-pointer',
              isEnabled
                ? 'bg-[var(--game-accent)] border-[var(--game-accent)] text-zinc-950'
                : 'border-[var(--input-border)] bg-[var(--input-background)] hover:border-[var(--border-hover)]'
            )}
            aria-label={title}
          >
            {isEnabled && <Check className="w-3.5 h-3.5" strokeWidth={2} />}
          </button>
          <span className="font-medium text-[var(--text-primary)] text-sm truncate">{title}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isEnabled && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onReset();
              }}
              className="p-1.5 hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--game-accent-ink)] rounded-[6px] transition-colors duration-150 ease-unslop cursor-pointer"
              title={t('ase.statMultiplier.resetDefaults', 'Reset defaults')}
              aria-label={t('ase.statMultiplier.resetDefaults', 'Reset defaults')}
            >
              <RotateCcw className="w-4 h-4" strokeWidth={1.5} />
            </button>
          )}
          <ChevronDown
            className={cn(
              'w-4 h-4 text-[var(--text-muted)] transition-transform duration-150 ease-unslop',
              isOpen && 'rotate-180 text-[var(--game-accent-ink)]'
            )}
            strokeWidth={1.5}
          />
        </div>
      </div>
    );
  };

  const renderSliders = (
    key: keyof AseGameConfig,
    id: string,
    isMutagen = false
  ) => {
    const values = (config[key] as number[]) || Array(12).fill(isMutagen ? 0 : 1.0);
    const isOpen = openSections[id];
    const isEnabled = enabledSections[id];

    return (
      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: UNSLOP_EASE }}
            className="overflow-hidden"
          >
            <div className={cn(
              'p-4 bg-[var(--bg-deep)] border border-t-0 border-[var(--border)] rounded-b-[10px] grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-3',
              !isEnabled && 'pointer-events-none opacity-45'
            )}>
              {STAT_DEFINITIONS.map(stat => {
                const value = values[stat.index] !== undefined ? values[stat.index] : (isMutagen ? 0 : 1.0);
                const step = isMutagen ? 1 : (stat.step || 0.1);
                const min = isMutagen ? 0 : (stat.min !== undefined ? stat.min : 0);
                const max = isMutagen ? 100 : (stat.max !== undefined ? stat.max : 10);

                return (
                  <StatMultiplierRow
                    key={stat.index}
                    stat={stat}
                    value={value}
                    min={min}
                    max={max}
                    step={step}
                    isMutagen={isMutagen}
                    onChange={(val) => handleArrayChange(key, stat.index, val)}
                  />
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    );
  };

  const statSectionShellClass = 'space-y-3 bg-[var(--surface)]/50 p-4 rounded-[12px] border border-[var(--border)]';

  return (
    <div className="theme-ase space-y-6">
      {/* Introduction Card */}
      <div className="p-5 rounded-[12px] bg-[var(--surface)] border border-[var(--border)]">
        <div className="flex items-start gap-4">
          <div className="w-10 h-10 bg-[var(--game-accent-soft)] border border-[var(--game-accent-border)] rounded-[8px] flex items-center justify-center shrink-0">
            <Sliders className="w-5 h-5 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
          </div>
          <div>
            <h3 className="text-base font-medium text-[var(--text-primary)]">
              {t('ase.statMultiplier.title', 'Stat Multipliers Configuration')}
            </h3>
            <p className="text-xs text-[var(--text-secondary)] mt-1 leading-5">
              {t('ase.statMultiplier.desc1', 'Define the growth rate, base amounts, and breeding mutagen boosts for both players and creatures.')}{' '}
              {t('ase.statMultiplier.desc2', 'Toggle the checkboxes to enable and expand each category.')}
            </p>
          </div>
        </div>
      </div>

      {/* 1. PLAYER STAT MULTIPLIERS */}
      <div className="space-y-3">
        <div className="flex items-center gap-2 px-1">
          <User className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
          <h2 className="text-sm font-medium text-[var(--text-primary)]">{t('ase.statMultiplier.playerSettings', 'Player Settings')}</h2>
        </div>

        <div className={statSectionShellClass}>
          {/* Base Stat Multipliers */}
          <div className="rounded-[10px] overflow-hidden">
            {renderSectionHeader(
              'playerBase',
              t('ase.statMultiplier.playerBase', 'Base Stat Multipliers'),
              () => resetArray('playerBaseStatMultipliers', Array(12).fill(1.0))
            )}
            {renderSliders(
              'playerBaseStatMultipliers',
              'playerBase',
              false
            )}
          </div>

          {/* Per-Level Stat Multipliers */}
          <div className="rounded-[10px] overflow-hidden">
            {renderSectionHeader(
              'playerPerLevel',
              t('ase.statMultiplier.playerPerLevel', 'Per-Level Stat Multipliers'),
              () => resetArray('perLevelStatsMultiplierPlayer', Array(12).fill(1.0))
            )}
            {renderSliders(
              'perLevelStatsMultiplierPlayer',
              'playerPerLevel',
              false
            )}
          </div>
        </div>
      </div>

      {/* 2. WILD DINO MULTIPLIERS */}
      <div className="space-y-3">
        <div className="flex items-center gap-2 px-1">
          <Compass className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
          <h2 className="text-sm font-medium text-[var(--text-primary)]">{t('ase.statMultiplier.wildSettings', 'Wild Dino Settings')}</h2>
        </div>

        <div className={statSectionShellClass}>
          {/* Per-Level Stat Multipliers (Wild) */}
          <div className="rounded-[10px] overflow-hidden">
            {renderSectionHeader(
              'wildPerLevel',
              t('ase.statMultiplier.wildPerLevel', 'Per-Level Stat Multipliers (Wild)'),
              () => resetArray('perLevelStatsMultiplierDinoWild', Array(12).fill(1.0))
            )}
            {renderSliders(
              'perLevelStatsMultiplierDinoWild',
              'wildPerLevel',
              false
            )}
          </div>

          {/* Mutagen Level Boost (Wild) */}
          <div className="rounded-[10px] overflow-hidden">
            {renderSectionHeader(
              'wildMutagen',
              t('ase.statMultiplier.wildMutagen', 'Mutagen Level Boost (Wild)'),
              () => {
                const def = Array(12).fill(0);
                def[0] = 5; def[1] = 5; def[7] = 5; def[8] = 5;
                resetArray('mutagenLevelBoostArray', def);
              }
            )}
            {renderSliders(
              'mutagenLevelBoostArray',
              'wildMutagen',
              true
            )}
          </div>
        </div>
      </div>

      {/* 3. TAMED DINO MULTIPLIERS */}
      <div className="space-y-3">
        <div className="flex items-center gap-2 px-1">
          <Settings className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
          <h2 className="text-sm font-medium text-[var(--text-primary)]">{t('ase.statMultiplier.tamedSettings', 'Tamed Dino Settings')}</h2>
        </div>

        <div className={statSectionShellClass}>
          {/* Per-Level Stat Multipliers (Tamed) */}
          <div className="rounded-[10px] overflow-hidden">
            {renderSectionHeader(
              'tamedPerLevel',
              t('ase.statMultiplier.tamedPerLevel', 'Per-Level Stat Multipliers (Tamed)'),
              () => {
                const def = Array(12).fill(1.0);
                def[0] = 0.2; def[8] = 0.17;
                resetArray('perLevelStatsMultiplierDinoTamed', def);
              }
            )}
            {renderSliders(
              'perLevelStatsMultiplierDinoTamed',
              'tamedPerLevel',
              false
            )}
          </div>

          {/* Per-Level Stat Multipliers (Tamed) - Add */}
          <div className="rounded-[10px] overflow-hidden">
            {renderSectionHeader(
              'tamedAdd',
              t('ase.statMultiplier.tamedAdd', 'Per-Level Stat Multipliers (Tamed) - Add'),
              () => {
                const def = Array(12).fill(1.0);
                def[0] = 0.14; def[8] = 0.14;
                resetArray('perLevelStatsMultiplierDinoTamedAdd', def);
              }
            )}
            {renderSliders(
              'perLevelStatsMultiplierDinoTamedAdd',
              'tamedAdd',
              false
            )}
          </div>

          {/* Per-Level Stat Multipliers (Tamed) - Affinity */}
          <div className="rounded-[10px] overflow-hidden">
            {renderSectionHeader(
              'tamedAffinity',
              t('ase.statMultiplier.tamedAffinity', 'Per-Level Stat Multipliers (Tamed) - Affinity'),
              () => {
                const def = Array(12).fill(1.0);
                def[0] = 0.44; def[8] = 0.44;
                resetArray('perLevelStatsMultiplierDinoTamedAffinity', def);
              }
            )}
            {renderSliders(
              'perLevelStatsMultiplierDinoTamedAffinity',
              'tamedAffinity',
              false
            )}
          </div>

          {/* Mutagen Level Boost (Bred) */}
          <div className="rounded-[10px] overflow-hidden">
            {renderSectionHeader(
              'tamedMutagen',
              t('ase.statMultiplier.tamedMutagen', 'Mutagen Level Boost (Bred)'),
              () => {
                const def = Array(12).fill(0);
                def[0] = 1; def[1] = 1; def[7] = 1; def[8] = 1;
                resetArray('mutagenLevelBoostBredArray', def);
              }
            )}
            {renderSliders(
              'mutagenLevelBoostBredArray',
              'tamedMutagen',
              true
            )}
          </div>
        </div>
      </div>
    </div>
  );
});

AseStatMultiplierEditor.displayName = 'AseStatMultiplierEditor';
