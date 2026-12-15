import React, { useState, useMemo } from 'react';
import { GraduationCap, Info, Check, TrendingUp, Table, ChevronLeft, ChevronRight, Sliders } from 'lucide-react';
import { AseGameConfig } from '../../types/ase.types';
import { toast } from 'react-hot-toast';
import { cn } from '../../../utils/helpers';
import { useTranslation } from 'react-i18next';

interface AseLevelGeneratorProps {
  config: AseGameConfig;
  onChange: (updatedConfig: AseGameConfig) => void;
}

type GeneratorTarget = 'player' | 'dino';

interface GeneratorSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (val: number) => void;
  isFloat?: boolean;
}

const GeneratorSlider: React.FC<GeneratorSliderProps> = ({
  label,
  value,
  min,
  max,
  step,
  onChange,
  isFloat = false
}) => {
  const [draftValue, setDraftValue] = useState<string | null>(null);
  const displayValue = draftValue ?? (isFloat ? value.toFixed(2) : String(value));

  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawVal = e.target.value;
    setDraftValue(rawVal);

    const parsed = isFloat ? parseFloat(rawVal) : parseInt(rawVal, 10);
    if (!isNaN(parsed)) {
      onChange(parsed);
    }
  };

  const handleBlur = () => {
    setDraftValue(null);
  };

  const fillPercentage = Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));

  return (
    <div className="space-y-2">
      <label className="text-xs font-medium text-[var(--text-secondary)] block">
        {label}
      </label>
      <div className="flex items-center gap-3">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => {
            const val = isFloat ? parseFloat(e.target.value) : parseInt(e.target.value, 10);
            onChange(val);
            setDraftValue(null);
          }}
          className="w-full accent-[var(--game-accent)] h-1.5 rounded-full appearance-none cursor-pointer focus:outline-none"
          style={{
            background: `linear-gradient(to right, var(--game-accent) 0%, var(--game-accent) ${fillPercentage}%, var(--border) ${fillPercentage}%, var(--border) 100%)`,
          }}
        />
        <input
          type="text"
          value={displayValue}
          onChange={handleTextChange}
          onBlur={handleBlur}
          className="w-16 h-8 bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] focus:border-[var(--game-accent)] rounded-[6px] px-2 text-xs text-[var(--text-primary)] text-center font-mono tabular-nums transition-colors duration-150 ease-unslop focus:outline-none"
        />
      </div>
    </div>
  );
};

export function AseLevelGenerator({ config, onChange }: AseLevelGeneratorProps) {
  const { t } = useTranslation();
  const [target, setTarget] = useState<GeneratorTarget>('player');
  const [baseXp, setBaseXp] = useState<number>(10);
  const [exponent, setExponent] = useState<number>(2.2);

  // Wild Dino Max Level state
  const [wildDinoLevel, setWildDinoLevel] = useState<number>(150);

  const itemsPerPage = 6;

  // Derive default max level from current config overrides for selected target
  const defaultMaxLevel = useMemo(() => {
    const lines = (config.levelExperienceRampOverrides || '').split('\n').map(l => l.trim()).filter(Boolean);
    const currentRamp = target === 'player' ? lines[0] : lines[1];
    if (currentRamp) {
      const matches = [...currentRamp.matchAll(/ExperiencePointsForLevel\[(\d+)\]/g)];
      if (matches.length > 0) {
        const indices = matches.map(m => parseInt(m[1], 10));
        return Math.max(...indices) + 1;
      }
    }
    return target === 'player' ? 105 : 88;
  }, [target, config.levelExperienceRampOverrides]);

  const rampKey = `${target}:${config.levelExperienceRampOverrides || ''}`;
  const [maxLevelOverride, setMaxLevelOverride] = useState<{ key: string; value: number } | null>(null);
  const maxLevel = maxLevelOverride?.key === rampKey ? maxLevelOverride.value : defaultMaxLevel;
  const setMaxLevel = (val: number) => setMaxLevelOverride({ key: rampKey, value: val });

  const [pageState, setPageState] = useState<{ key: string; value: number }>({ key: rampKey, value: 0 });
  const page = pageState.key === rampKey ? pageState.value : 0;
  const setPage = (updater: number | ((p: number) => number)) =>
    setPageState(prev => ({
      key: rampKey,
      value: typeof updater === 'function' ? updater(prev.key === rampKey ? prev.value : 0) : updater,
    }));

  // Compute XP data list dynamically
  const xpData = useMemo(() => {
    const data = [];
    let totalXp = 0;
    for (let i = 0; i < maxLevel; i++) {
      const xpNeeded = Math.floor(baseXp * Math.pow(i, exponent));
      totalXp += xpNeeded;
      data.push({ level: i + 1, xpNeeded, totalXp });
    }
    return data;
  }, [maxLevel, baseXp, exponent]);

  // SVG Path generation for XP Curve
  const svgPath = useMemo(() => {
    if (xpData.length < 2) return '';
    const width = 320;
    const height = 120;
    const padding = 10;
    const chartWidth = width - padding * 2;
    const chartHeight = height - padding * 2;

    const maxTotalXp = xpData[xpData.length - 1].totalXp || 1;
    const points = xpData.map((d, index) => {
      const x = padding + (index / (xpData.length - 1)) * chartWidth;
      const y = padding + chartHeight - (d.totalXp / maxTotalXp) * chartHeight;
      return `${x},${y}`;
    });

    return `M ${points.join(' L ')}`;
  }, [xpData]);

  // SVG Fill Path (closed area for gradient fill)
  const svgFillPath = useMemo(() => {
    if (xpData.length < 2) return '';
    const width = 320;
    const height = 120;
    const padding = 10;
    const chartWidth = width - padding * 2;
    const chartHeight = height - padding * 2;

    const maxTotalXp = xpData[xpData.length - 1].totalXp || 1;
    const points = xpData.map((d, index) => {
      const x = padding + (index / (xpData.length - 1)) * chartWidth;
      const y = padding + chartHeight - (d.totalXp / maxTotalXp) * chartHeight;
      return `${x},${y}`;
    });

    const startX = padding;
    const startY = height - padding;
    const endX = padding + chartWidth;

    return `M ${startX},${startY} L ${points.join(' L ')} L ${endX},${startY} Z`;
  }, [xpData]);

  const handleApplyXpRamp = () => {
    // Generate XP ramp overrides for levels 2 to maxLevel.
    // There will be maxLevel - 1 entries in the ramp: index 0 to maxLevel - 2.
    const levels = [];
    for (let i = 0; i < maxLevel - 1; i++) {
      // ExperiencePointsForLevel[i] is for Level i + 2.
      // Its cumulative XP is xpData[i + 1].totalXp.
      levels.push(`ExperiencePointsForLevel[${i}]=${xpData[i + 1].totalXp}`);
    }
    const rampString = `(${levels.join(',')})`;

    const currentRamps = (config.levelExperienceRampOverrides || '').split('\n').map(l => l.trim()).filter(Boolean);
    
    let newPlayerRamp = currentRamps[0] || '';
    let newDinoRamp = currentRamps[1] || '';

    // The max experience points is the cumulative XP for the max level + 1 (so we add 1 to the final level's total XP)
    const maxExperience = (xpData[maxLevel - 1].totalXp + 1).toString();

    const updatedConfig = { ...config };

    if (target === 'player') {
      newPlayerRamp = rampString;
      updatedConfig.overrideMaxExperiencePointsPlayer = maxExperience;
    } else {
      newDinoRamp = rampString;
      updatedConfig.overrideMaxExperiencePointsDino = maxExperience;

      // If we are setting dino ramp but player ramp is empty, we must generate a default player ramp 
      // or else it will be saved as the first element and interpreted as a player ramp by ARK.
      if (!newPlayerRamp) {
        const defaultPlayerLevels = [];
        let total = 0;
        for (let i = 0; i < 104; i++) {
          const xp = Math.floor(10 * Math.pow(i + 1, 2.2));
          total += xp;
          defaultPlayerLevels.push(`ExperiencePointsForLevel[${i}]=${total}`);
        }
        newPlayerRamp = `(${defaultPlayerLevels.join(',')})`;
        updatedConfig.overrideMaxExperiencePointsPlayer = (total + 1).toString();
      }
    }

    // Combine player and dino overrides separated by newline
    const combinedOverrides = [newPlayerRamp, newDinoRamp].filter(Boolean).join('\n');
    updatedConfig.levelExperienceRampOverrides = combinedOverrides;

    onChange(updatedConfig);
    toast.success(target === 'player' ? t('ase.levelGenerator.playerRampApplied', 'Player XP ramp applied') : t('ase.levelGenerator.dinoRampApplied', 'Dino XP ramp applied'));
  };

  const applyDinoLevel = (level: number) => {
    const difficulty = (level / 30).toFixed(1);
    onChange({
      ...config,
      overrideOfficialDifficulty: parseFloat(difficulty),
      difficultyOffset: 1.0
    });
    toast.success(t('ase.levelGenerator.wildLevelSet', { defaultValue: 'Wild dino max level set to {{level}}', level }));
  };

  const paginatedData = useMemo(() => {
    const startIndex = page * itemsPerPage;
    return xpData.slice(startIndex, startIndex + itemsPerPage);
  }, [xpData, page]);

  const maxPage = Math.ceil(xpData.length / itemsPerPage);

  const applyPreset = (preset: 'official' | 'high' | 'brutal') => {
    if (preset === 'official') {
      setBaseXp(10);
      setExponent(2.2);
      setMaxLevel(target === 'player' ? 105 : 88);
    } else if (preset === 'high') {
      setBaseXp(5);
      setExponent(1.8);
      setMaxLevel(target === 'player' ? 150 : 120);
    } else if (preset === 'brutal') {
      setBaseXp(20);
      setExponent(2.5);
      setMaxLevel(target === 'player' ? 80 : 60);
    }
    setPage(0);
    toast.success(t('ase.levelGenerator.presetApplied', { defaultValue: 'Applied {{preset}} curve preset', preset: t(`ase.levelGenerator.presets.${preset}`, preset) }));
  };

  const panelClass = 'bg-[var(--surface)] border border-[var(--border)] rounded-[12px] p-5';

  return (
    <div className="theme-ase space-y-6">
      <div className="flex flex-col gap-1.5">
        <h3 className="text-lg font-medium text-[var(--text-primary)] flex items-center gap-2">
          <GraduationCap className="w-5 h-5 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
          <span>{t('ase.levelGenerator.title', 'Level & XP Generator')}</span>
        </h3>
        <p className="text-xs text-[var(--text-secondary)]">
          {t('ase.levelGenerator.subtitle', 'Generate custom experience ramps for players and dinos, or configure wild dino max level')}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        {/* Dynamic XP Generator Configuration */}
        <div className={cn(panelClass, 'lg:col-span-3 flex flex-col justify-between gap-6')}>
          <div className="space-y-5">
            {/* Target & Presets Row */}
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-[var(--border)] pb-4">
              <div>
                <h4 className="text-sm font-medium text-[var(--text-primary)]">{t('ase.levelGenerator.customCurve', 'Custom Experience Curve')}</h4>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">{t('ase.levelGenerator.customCurveDesc', 'Configure target and rate coefficients')}</p>
              </div>

              {/* Target Selector */}
              <div className="flex bg-[var(--bg-deep)] p-1 rounded-[8px] border border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => setTarget('player')}
                  className={cn(
                    'h-7 px-3 rounded-[6px] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer',
                    target === 'player'
                      ? 'bg-[var(--game-accent)] text-zinc-950'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  )}
                >
                  {t('ase.levelGenerator.players', 'Players')}
                </button>
                <button
                  type="button"
                  onClick={() => setTarget('dino')}
                  className={cn(
                    'h-7 px-3 rounded-[6px] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer',
                    target === 'dino'
                      ? 'bg-[var(--game-accent)] text-zinc-950'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  )}
                >
                  {t('ase.levelGenerator.tamedDinos', 'Tamed Dinos')}
                </button>
              </div>
            </div>

            {/* Presets Button Group */}
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs text-[var(--text-muted)] mr-1 font-medium">
                {t('ase.levelGenerator.presetsLabel', 'Presets').replace(/:$/, '')}
              </span>
              {(['official', 'high', 'brutal'] as const).map((preset) => {
                const label = preset === 'official'
                  ? t('ase.levelGenerator.presets.official', 'Official Scale')
                  : preset === 'high'
                    ? t('ase.levelGenerator.presets.high', 'High-Rate')
                    : t('ase.levelGenerator.presets.brutal', 'Brutal Curve');
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className="h-7 px-2.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[6px] transition-colors duration-150 ease-unslop cursor-pointer"
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {/* Custom Input Sliders */}
            <div className="space-y-4">
              <GeneratorSlider
                label={t('ase.levelGenerator.maxLevel', 'Max Level Limit')}
                min={5}
                max={500}
                step={1}
                value={maxLevel}
                onChange={setMaxLevel}
              />

              <GeneratorSlider
                label={t('ase.levelGenerator.baseXp', 'Base XP Multiplier')}
                min={1}
                max={100}
                step={1}
                value={baseXp}
                onChange={setBaseXp}
              />

              <GeneratorSlider
                label={t('ase.levelGenerator.exponent', 'Exponential Curve Exponent')}
                min={1.0}
                max={4.0}
                step={0.05}
                value={exponent}
                onChange={setExponent}
                isFloat={true}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={handleApplyXpRamp}
            className="w-full h-9 flex items-center justify-center gap-2 px-4 bg-[var(--game-accent)] hover:opacity-90 text-zinc-950 text-xs font-medium rounded-[8px] transition-opacity duration-150 ease-unslop cursor-pointer"
          >
            <Check className="w-4 h-4" strokeWidth={1.5} />
            <span>{target === 'player' ? t('ase.levelGenerator.applyPlayerRamp', 'Apply Player XP Ramp') : t('ase.levelGenerator.applyDinoRamp', 'Apply Dino XP Ramp')}</span>
          </button>
        </div>

        {/* Visualizer & Preview Table */}
        <div className={cn(panelClass, 'lg:col-span-2 flex flex-col justify-between gap-5')}>
          <div>
            <h4 className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-2 mb-3">
              <TrendingUp className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
              <span>{t('ase.levelGenerator.curveViz', 'XP Curve Visualization')}</span>
            </h4>

            {/* SVG Line Chart */}
            <div className="w-full bg-[var(--bg-deep)] rounded-[8px] p-3 border border-[var(--border)] flex items-center justify-center relative overflow-hidden h-[124px]">
              {xpData.length > 1 ? (
                <svg width="320" height="120" viewBox="0 0 320 120" className="w-full h-full overflow-visible">
                  {/* Grid Lines */}
                  <line x1="10" y1="10" x2="310" y2="10" stroke="var(--border)" strokeWidth="1" />
                  <line x1="10" y1="60" x2="310" y2="60" stroke="var(--border)" strokeWidth="1" />
                  <line x1="10" y1="110" x2="310" y2="110" stroke="var(--border)" strokeWidth="1" />

                  {/* Subtle Monochrome Area Fill */}
                  <path d={svgFillPath} fill="var(--game-accent)" fillOpacity="0.1" />

                  {/* Stroke Line */}
                  <path d={svgPath} fill="none" stroke="var(--game-accent)" strokeWidth="2" strokeLinecap="round" />

                  {/* Endpoint Marker */}
                  {xpData.length > 0 && (
                    <circle
                      cx={310}
                      cy={10}
                      r="3.5"
                      fill="var(--game-accent)"
                    />
                  )}
                </svg>
              ) : (
                <span className="text-xs text-[var(--text-muted)]">{t('ase.levelGenerator.insufficient', 'Insufficient levels data')}</span>
              )}
            </div>
          </div>

          {/* Level XP Table Panel */}
          <div className="space-y-3">
            <h4 className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-2">
              <Table className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
              <span>{t('ase.levelGenerator.progressionTable', 'Level Progression Table')}</span>
            </h4>

            <div className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border)] text-xs text-[var(--text-muted)] font-medium bg-[var(--surface)]">
                    <th className="py-2 px-2.5 whitespace-nowrap font-medium">{t('ase.levelGenerator.colLevel', 'Level')}</th>
                    <th className="py-2 px-2.5 whitespace-nowrap font-medium">{t('ase.levelGenerator.colXpRequired', 'XP Required')}</th>
                    <th className="py-2 px-2.5 text-right whitespace-nowrap font-medium">{t('ase.levelGenerator.colTotalXp', 'Total XP')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)] text-xs text-[var(--text-secondary)] tabular-nums">
                  {paginatedData.map((d) => (
                    <tr key={d.level} className="hover:bg-[var(--surface-hover)]">
                      <td className="py-2 px-2.5 font-medium text-[var(--text-primary)] font-mono whitespace-nowrap">{t('ase.levelGenerator.lvl', { defaultValue: 'Lvl {{level}}', level: d.level })}</td>
                      <td className="py-2 px-2.5 font-mono whitespace-nowrap">{d.xpNeeded.toLocaleString()}</td>
                      <td className="py-2 px-2.5 text-right font-mono font-medium text-[var(--game-accent-ink)] whitespace-nowrap">{d.totalXp.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Table Pagination Controls */}
              <div className="flex items-center justify-between border-t border-[var(--border)] px-3 py-2 bg-[var(--surface)] text-[var(--text-muted)] text-xs font-mono tabular-nums">
                <span>{t('ase.levelGenerator.pageOf', { defaultValue: 'Page {{page}} of {{total}}', page: page + 1, total: maxPage || 1 })}</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPage(p => Math.max(0, p - 1))}
                    disabled={page === 0}
                    className="w-7 h-7 flex items-center justify-center bg-[var(--bg-deep)] border border-[var(--border)] hover:bg-[var(--surface-hover)] disabled:opacity-35 rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 ease-unslop cursor-pointer disabled:cursor-not-allowed"
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPage(p => Math.min(maxPage - 1, p + 1))}
                    disabled={page >= maxPage - 1}
                    className="w-7 h-7 flex items-center justify-center bg-[var(--bg-deep)] border border-[var(--border)] hover:bg-[var(--surface-hover)] disabled:opacity-35 rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 ease-unslop cursor-pointer disabled:cursor-not-allowed"
                    aria-label="Next page"
                  >
                    <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Wild Dino Max Level & Difficulty Offset */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <div className={cn(panelClass, 'lg:col-span-3 flex flex-col justify-between gap-6')}>
          <div>
            <h4 className="text-sm font-medium text-[var(--text-primary)]">{t('ase.levelGenerator.wildMaxLevel', 'Wild Dino Max Level')}</h4>
            <p className="text-xs text-[var(--text-secondary)] mt-1 mb-5 leading-5">
              {t('ase.levelGenerator.wildMaxLevelDesc', 'Calculates the Official Difficulty settings needed for this maximum wild dino spawn level')}
            </p>
            <GeneratorSlider
              label={t('ase.levelGenerator.dinoLevelTarget', 'Dino Level Target')}
              min={30}
              max={600}
              step={30}
              value={wildDinoLevel}
              onChange={setWildDinoLevel}
            />
          </div>
          <button
            type="button"
            onClick={() => applyDinoLevel(wildDinoLevel)}
            className="w-full h-9 flex items-center justify-center gap-2 px-4 bg-[var(--game-accent)] hover:opacity-90 text-zinc-950 text-xs font-medium rounded-[8px] transition-opacity duration-150 ease-unslop cursor-pointer"
          >
            <Check className="w-4 h-4" strokeWidth={1.5} />
            <span>{t('ase.levelGenerator.applyWild', 'Apply Wild Dino Difficulty')}</span>
          </button>
        </div>

        {/* Info card */}
        <div className={cn(panelClass, 'lg:col-span-2 flex flex-col gap-3')}>
          <h4 className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
            <span>{t('ase.levelGenerator.formulaParams', 'Formula Parameters')}</span>
          </h4>

          <div className="space-y-3 text-xs text-[var(--text-secondary)] leading-5">
            <div>
              <span className="text-[var(--text-primary)] font-medium block mb-0.5">{t('ase.levelGenerator.mathTitle', 'XP Progression Math')}</span>
              {t('ase.levelGenerator.mathDesc', 'Generated per level using')}{' '}
              <code className="bg-[var(--bg-deep)] px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] text-xs text-[var(--game-accent-ink)] font-mono">BaseXP * Level ^ Exponent</code>
            </div>
            <div>
              <span className="text-[var(--text-primary)] font-medium block mb-0.5">{t('ase.levelGenerator.dualRamp', 'Dual-Ramp Injection')}</span>
              {t('ase.levelGenerator.dualRampDesc', 'Applies overrides for players (line 1) and dinos (line 2) in Game.ini')}
            </div>
            <div>
              <span className="text-[var(--text-primary)] font-medium block mb-0.5">{t('ase.levelGenerator.diffCalc', 'Difficulty Offset Calculation')}</span>
              {t('ase.levelGenerator.diffDesc1', 'Wild spawns use')}{' '}
              <code className="bg-[var(--bg-deep)] px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] text-xs text-[var(--game-accent-ink)] font-mono">Difficulty = Level / 30</code>.{' '}
              {t('ase.levelGenerator.diffDesc2', 'Level 150 yields difficulty 5.0.')}
            </div>
          </div>
        </div>
      </div>

      <div className="bg-[var(--game-accent-soft)] border border-[var(--game-accent-border)] rounded-[10px] p-4 flex gap-3 text-xs text-[var(--text-secondary)] leading-5">
        <Info className="w-4 h-4 shrink-0 text-[var(--game-accent-ink)] mt-0.5" strokeWidth={1.5} />
        <div>
          <span className="block mb-1 font-medium text-[var(--text-primary)]">{t('ase.levelGenerator.important', 'Important System Details')}</span>
          {t('ase.levelGenerator.importantDesc1', 'Applying these curves writes overrides to')}{' '}
          <code className="bg-[var(--bg-deep)] border border-[var(--border)] px-1.5 py-0.5 rounded-[4px] text-[var(--text-primary)] font-mono text-xs">Game.ini</code>{' '}
          {t('ase.levelGenerator.importantDesc2', 'up to the selected level cap.')}
        </div>
      </div>
    </div>
  );
}
