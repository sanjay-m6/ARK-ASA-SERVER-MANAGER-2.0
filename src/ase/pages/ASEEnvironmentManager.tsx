import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Globe, Save, RotateCw, Leaf, Sprout, Search, Filter, ChevronDown,
  Check, Zap, Wheat, TreePine, Gem, Flame, Droplets, Mountain,
  X, Info, AlertTriangle, Sliders, LayoutGrid, ChevronLeft, ChevronRight,
  Package, Clock
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { useAseServerStore } from '../stores/aseServerStore';
import { AseGameConfig } from '../types/ase.types';

// ─── Static Resource Database ──────────────────────────────────────────────────
interface ResourceEntry {
  className: string;
  displayName: string;
  category: string;
  icon: string;
}

const RESOURCE_DATABASE: ResourceEntry[] = [
  // Core Resources
  { className: 'PrimalItemResource_Stone_C', displayName: 'Stone', category: 'Core', icon: '🪨' },
  { className: 'PrimalItemResource_Wood_C', displayName: 'Wood', category: 'Core', icon: '🪵' },
  { className: 'PrimalItemResource_Thatch_C', displayName: 'Thatch', category: 'Core', icon: '🌾' },
  { className: 'PrimalItemResource_Flint_C', displayName: 'Flint', category: 'Core', icon: '🔥' },
  { className: 'PrimalItemResource_Fiber_C', displayName: 'Fiber', category: 'Core', icon: '🧶' },
  { className: 'PrimalItemResource_Hide_C', displayName: 'Hide', category: 'Core', icon: '🐾' },
  { className: 'PrimalItemResource_Chitin_C', displayName: 'Chitin / Keratin', category: 'Core', icon: '🦴' },
  { className: 'PrimalItemResource_Metal_C', displayName: 'Metal', category: 'Core', icon: '⛏️' },
  { className: 'PrimalItemResource_MetalIngot_C', displayName: 'Metal Ingot', category: 'Core', icon: '🔩' },
  { className: 'PrimalItemResource_Crystal_C', displayName: 'Crystal', category: 'Core', icon: '💎' },
  { className: 'PrimalItemResource_Obsidian_C', displayName: 'Obsidian', category: 'Core', icon: '🖤' },
  { className: 'PrimalItemResource_Cemite_C', displayName: 'Cementing Paste', category: 'Core', icon: '🧪' },
  { className: 'PrimalItemResource_Silicon_C', displayName: 'Silica Pearls', category: 'Core', icon: '🫧' },
  { className: 'PrimalItemResource_Polymer_C', displayName: 'Polymer', category: 'Core', icon: '🔲' },
  { className: 'PrimalItemResource_Electronics_C', displayName: 'Electronics', category: 'Core', icon: '⚡' },
  { className: 'PrimalItemResource_Oil_C', displayName: 'Oil', category: 'Core', icon: '🛢️' },
  { className: 'PrimalItemResource_Gasoline_C', displayName: 'Gasoline', category: 'Core', icon: '⛽' },
  { className: 'PrimalItemResource_Gunpowder_C', displayName: 'Gunpowder', category: 'Core', icon: '💥' },
  { className: 'PrimalItemResource_NarcoBerry_C', displayName: 'Narcoberry', category: 'Core', icon: '🫐' },
  { className: 'PrimalItemResource_Sparkpowder_C', displayName: 'Sparkpowder', category: 'Core', icon: '✨' },
  { className: 'PrimalItemResource_Charcoalite_C', displayName: 'Charcoal', category: 'Core', icon: '🖤' },
  { className: 'PrimalItemResource_Sap_C', displayName: 'Sap', category: 'Core', icon: '🍯' },
  { className: 'PrimalItemResource_Sand_C', displayName: 'Sand', category: 'Core', icon: '🏖️' },
  { className: 'PrimalItemResource_BlackPearl_C', displayName: 'Black Pearl', category: 'Core', icon: '🖤' },

  // Consumables
  { className: 'PrimalItemConsumable_RawMeat_C', displayName: 'Raw Meat', category: 'Consumables', icon: '🥩' },
  { className: 'PrimalItemConsumable_CookedMeat_C', displayName: 'Cooked Meat', category: 'Consumables', icon: '🍖' },
  { className: 'PrimalItemConsumable_RawPrimeMeat_C', displayName: 'Raw Prime Meat', category: 'Consumables', icon: '🥓' },
  { className: 'PrimalItemConsumable_Berry_Amarberry_C', displayName: 'Amarberry', category: 'Consumables', icon: '🍇' },
  { className: 'PrimalItemConsumable_Berry_Azulberry_C', displayName: 'Azulberry', category: 'Consumables', icon: '🫐' },
  { className: 'PrimalItemConsumable_Berry_Tintoberry_C', displayName: 'Tintoberry', category: 'Consumables', icon: '🍒' },
  { className: 'PrimalItemConsumable_Berry_Mejoberry_C', displayName: 'Mejoberry', category: 'Consumables', icon: '🍑' },
  { className: 'PrimalItemConsumable_Berry_Stimberry_C', displayName: 'Stimberry', category: 'Consumables', icon: '🍓' },

  // Aberration
  { className: 'PrimalItemResource_ApexDrop_Basilisk_C', displayName: 'Basilisk Scale', category: 'Aberration', icon: '🐍' },
  { className: 'PrimalItemResource_Gem_C', displayName: 'Blue Gem', category: 'Aberration', icon: '🔵' },
  { className: 'PrimalItemResource_Gem_BioLum_C', displayName: 'Green Gem', category: 'Aberration', icon: '🟢' },
  { className: 'PrimalItemResource_Gem_Element_C', displayName: 'Red Gem', category: 'Aberration', icon: '🔴' },
  { className: 'PrimalItemResource_FungalWood_C', displayName: 'Fungal Wood', category: 'Aberration', icon: '🍄' },
  { className: 'PrimalItemResource_Gas_C', displayName: 'Congealed Gas Ball', category: 'Aberration', icon: '💨' },

  // Extinction
  { className: 'PrimalItemResource_Dust_C', displayName: 'Element Dust', category: 'Extinction', icon: '⚗️' },
  { className: 'PrimalItemResource_ScrapMetal_C', displayName: 'Scrap Metal', category: 'Extinction', icon: '🔧' },
  { className: 'PrimalItemResource_ScrapMetalIngot_C', displayName: 'Scrap Metal Ingot', category: 'Extinction', icon: '⚙️' },
  { className: 'PrimalItemResource_CorruptedPolymer_C', displayName: 'Corrupted Nodule', category: 'Extinction', icon: '🟣' },
  { className: 'PrimalItemResource_ElementShard_C', displayName: 'Element Shard', category: 'Extinction', icon: '🌐' },

  // Genesis
  { className: 'PrimalItemResource_Mutagen_C', displayName: 'Mutagen', category: 'Genesis', icon: '🧬' },
  { className: 'PrimalItemResource_MutagelBulb_C', displayName: 'Mutagel', category: 'Genesis', icon: '🫧' },
  { className: 'PrimalItemResource_AmberGem_C', displayName: 'Ambergris', category: 'Genesis', icon: '🟡' },
  { className: 'PrimalItemResource_RareFlower_C', displayName: 'Rare Flower', category: 'Genesis', icon: '🌸' },
  { className: 'PrimalItemResource_RareMushroom_C', displayName: 'Rare Mushroom', category: 'Genesis', icon: '🍄' },
];

// ─── Preset Definitions ────────────────────────────────────────────────────────
interface RatePreset {
  label: string;
  tag: string;
  color: string;
  harvestAmount: number;
  tamingSpeed: number;
  dinoCount: number;
  resourceRespawn: number;
  harvestHealth: number;
  xp: number;
}

const UNSLOP_EASE = [0.22, 1, 0.36, 1] as const;

const PRESETS: RatePreset[] = [
  { label: 'Official Rates', tag: '1x', color: 'amber', harvestAmount: 1, tamingSpeed: 1, dinoCount: 1, resourceRespawn: 1, harvestHealth: 1, xp: 1 },
  { label: 'Boosted', tag: '3x', color: 'emerald', harvestAmount: 3, tamingSpeed: 3, dinoCount: 1, resourceRespawn: 0.5, harvestHealth: 1, xp: 2 },
  { label: 'High Rates', tag: '5x', color: 'cyan', harvestAmount: 5, tamingSpeed: 5, dinoCount: 1, resourceRespawn: 0.3, harvestHealth: 1, xp: 3 },
  { label: 'PvE Balanced', tag: 'PvE', color: 'sky', harvestAmount: 2, tamingSpeed: 4, dinoCount: 1, resourceRespawn: 0.5, harvestHealth: 1, xp: 2 },
  { label: 'PvP Harvester', tag: 'PvP', color: 'rose', harvestAmount: 5, tamingSpeed: 10, dinoCount: 1.5, resourceRespawn: 0.2, harvestHealth: 1, xp: 5 },
  { label: 'Hardcore Survival', tag: 'HC', color: 'orange', harvestAmount: 0.5, tamingSpeed: 0.5, dinoCount: 1.5, resourceRespawn: 2, harvestHealth: 2, xp: 0.5 },
  { label: 'Primitive Economy', tag: 'PRIM', color: 'stone', harvestAmount: 0.25, tamingSpeed: 0.25, dinoCount: 2, resourceRespawn: 3, harvestHealth: 3, xp: 0.25 },
];

const ITEMS_PER_PAGE = 12;

const CATEGORY_ICONS: Record<string, React.ReactNode> = {
  All: <LayoutGrid className="w-3.5 h-3.5" strokeWidth={1.5} />,
  Core: <Mountain className="w-3.5 h-3.5" strokeWidth={1.5} />,
  Consumables: <Wheat className="w-3.5 h-3.5" strokeWidth={1.5} />,
  Aberration: <Gem className="w-3.5 h-3.5" strokeWidth={1.5} />,
  Extinction: <Flame className="w-3.5 h-3.5" strokeWidth={1.5} />,
  Genesis: <Droplets className="w-3.5 h-3.5" strokeWidth={1.5} />,
  Modded: <Package className="w-3.5 h-3.5" strokeWidth={1.5} />,
};

// ─── Helpers ────────────────────────────────────────────────────────────────────
function classNameToDisplay(className: string): string {
  let name = className
    .replace(/^PrimalItemResource_/, '')
    .replace(/^PrimalItemConsumable_/, '')
    .replace(/_C$/, '');
  name = name.replace(/([a-z])([A-Z])/g, '$1 $2');
  name = name.replace(/_/g, ' ');
  return name;
}

function parseMultiplierString(raw: string): Map<string, number> {
  const map = new Map<string, number>();
  if (!raw) return map;
  for (const chunk of raw.split(';')) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    const classMatch = trimmed.match(/ClassName\s*=\s*"([^"]+)"/i);
    const multMatch = trimmed.match(/Multiplier\s*=\s*([\d.]+)/i);
    if (classMatch && multMatch) {
      map.set(classMatch[1], parseFloat(multMatch[1]));
    }
  }
  return map;
}

function serializeMultiplierMap(map: Map<string, number>): string {
  const entries: string[] = [];
  map.forEach((mult, className) => {
    entries.push(`(ClassName="${className}",Multiplier=${mult.toFixed(6)})`);
  });
  return entries.join(';');
}

import { cn } from '../../utils/helpers';
import { NumberInput } from '../../components/ui/NumberInput';

interface ASEEnvironmentManagerProps {
  embedded?: boolean;
  config?: AseGameConfig;
  onChange?: (config: AseGameConfig) => void;
  externalSearchQuery?: string;
}

// ─── Component ──────────────────────────────────────────────────────────────────
export default function ASEEnvironmentManager({ embedded = false, config: propConfig, onChange, externalSearchQuery }: ASEEnvironmentManagerProps = {}) {
  const { t } = useTranslation();
  const { servers } = useAseServerStore();
  const selectedServer = servers[0];

  // Config state
  const [config, setConfig] = useState<AseGameConfig | null>(null);
  const [originalConfig, setOriginalConfig] = useState<AseGameConfig | null>(null);
  const [loading, setLoading] = useState(!embedded);
  const [saving, setSaving] = useState(false);

  // Resource multiplier map
  const [resourceMultipliers, setResourceMultipliers] = useState<Map<string, number>>(new Map());
  const [originalResourceMultipliers, setOriginalResourceMultipliers] = useState<Map<string, number>>(new Map());

  // UI state
  const [searchQuery, setSearchQuery] = useState('');

  // Sync external search query from visual editor sidebar
  useEffect(() => {
    if (externalSearchQuery !== undefined) {
      setSearchQuery(externalSearchQuery);
    }
  }, [externalSearchQuery]);
  const [activeCategory, setActiveCategory] = useState('All');
  const [currentPage, setCurrentPage] = useState(1);
  const [presetDropdownOpen, setPresetDropdownOpen] = useState(false);
  const presetRef = useRef<HTMLDivElement>(null);

  // Click outside handler for preset dropdown
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (presetRef.current && !presetRef.current.contains(e.target as Node)) {
        setPresetDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Sync propConfig and parse overrides when embedded
  useEffect(() => {
    if (embedded && propConfig) {
      if (propConfig !== config) {
        setConfig(propConfig);
      }
      if (propConfig.harvestResourceItemAmountClassMultipliers !== config?.harvestResourceItemAmountClassMultipliers) {
        const parsed = parseMultiplierString(propConfig.harvestResourceItemAmountClassMultipliers);
        setResourceMultipliers(parsed);
      }
    }
  }, [embedded, propConfig, config]);

  // Load config
  useEffect(() => {
    if (embedded) return;
    if (!selectedServer) { setLoading(false); return; }
    (async () => {
      try {
        const cfg = await invoke<AseGameConfig>('read_ase_config', { serverId: selectedServer.id });
        setConfig(cfg);
        setOriginalConfig(JSON.parse(JSON.stringify(cfg)));
        const parsed = parseMultiplierString(cfg.harvestResourceItemAmountClassMultipliers);
        setResourceMultipliers(parsed);
        setOriginalResourceMultipliers(new Map(parsed));
      } catch (e) {
        toast.error(t('ase.environment.loadFailed', { defaultValue: 'Failed to load config: {{error}}', error: String(e) }));
      } finally {
        setLoading(false);
      }
    })();
  }, [selectedServer?.id, embedded]);

  // Modded resource detection
  const moddedResources = useMemo<ResourceEntry[]>(() => {
    const knownClasses = new Set(RESOURCE_DATABASE.map(r => r.className));
    const modded: ResourceEntry[] = [];
    resourceMultipliers.forEach((_, className) => {
      if (!knownClasses.has(className)) {
        modded.push({
          className,
          displayName: classNameToDisplay(className),
          category: 'Modded',
          icon: '🔧',
        });
      }
    });
    return modded;
  }, [resourceMultipliers]);

  // Combined resources
  const allResources = useMemo(() => [...RESOURCE_DATABASE, ...moddedResources], [moddedResources]);

  // Get categories
  const categories = useMemo(() => {
    const cats = ['All', ...new Set(allResources.map(r => r.category))];
    return cats;
  }, [allResources]);

  // Filtered + paginated resources
  const filteredResources = useMemo(() => {
    let res = allResources;
    if (activeCategory !== 'All') res = res.filter(r => r.category === activeCategory);
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      res = res.filter(r =>
        r.displayName.toLowerCase().includes(q) ||
        r.className.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q)
      );
    }
    return res;
  }, [allResources, activeCategory, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredResources.length / ITEMS_PER_PAGE));
  const paginatedResources = useMemo(() => {
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return filteredResources.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredResources, currentPage]);

  // Reset pagination on filter change
  useEffect(() => { setCurrentPage(1); }, [searchQuery, activeCategory]);

  // Dirty state
  const isDirty = useMemo(() => {
    if (!config || !originalConfig) return false;
    const globalChanged =
      config.harvestAmountMultiplier !== originalConfig.harvestAmountMultiplier ||
      config.tamingSpeedMultiplier !== originalConfig.tamingSpeedMultiplier ||
      config.dinoCountMultiplier !== originalConfig.dinoCountMultiplier ||
      config.resourcesRespawnPeriodMultiplier !== originalConfig.resourcesRespawnPeriodMultiplier ||
      config.harvestHealthMultiplier !== originalConfig.harvestHealthMultiplier ||
      config.xpMultiplier !== originalConfig.xpMultiplier ||
      config.clampResourceHarvestDamage !== originalConfig.clampResourceHarvestDamage ||
      config.optimizedHarvestingHealth !== originalConfig.optimizedHarvestingHealth;
    if (globalChanged) return true;
    if (resourceMultipliers.size !== originalResourceMultipliers.size) return true;
    for (const [k, v] of resourceMultipliers) {
      if (originalResourceMultipliers.get(k) !== v) return true;
    }
    for (const [k] of originalResourceMultipliers) {
      if (!resourceMultipliers.has(k)) return true;
    }
    return false;
  }, [config, originalConfig, resourceMultipliers, originalResourceMultipliers]);

  // Setters
  const updateGlobal = useCallback((key: keyof AseGameConfig, val: number | boolean) => {
    if (embedded && propConfig && onChange) {
      onChange({ ...propConfig, [key]: val });
    } else {
      setConfig(prev => prev ? { ...prev, [key]: val } : prev);
    }
  }, [embedded, propConfig, onChange]);

  const updateResourceMultiplier = useCallback((className: string, multiplier: number) => {
    setResourceMultipliers(prev => {
      const next = new Map(prev);
      if (multiplier === 1) {
        next.delete(className);
      } else {
        next.set(className, multiplier);
      }
      if (embedded && propConfig && onChange) {
        onChange({
          ...propConfig,
          harvestResourceItemAmountClassMultipliers: serializeMultiplierMap(next)
        });
      }
      return next;
    });
  }, [embedded, propConfig, onChange]);

  const removeResourceMultiplier = useCallback((className: string) => {
    setResourceMultipliers(prev => {
      const next = new Map(prev);
      next.delete(className);
      if (embedded && propConfig && onChange) {
        onChange({
          ...propConfig,
          harvestResourceItemAmountClassMultipliers: serializeMultiplierMap(next)
        });
      }
      return next;
    });
  }, [embedded, propConfig, onChange]);

  // Apply preset
  const applyPreset = useCallback((preset: RatePreset) => {
    if (embedded && propConfig && onChange) {
      onChange({
        ...propConfig,
        harvestAmountMultiplier: preset.harvestAmount,
        tamingSpeedMultiplier: preset.tamingSpeed,
        dinoCountMultiplier: preset.dinoCount,
        resourcesRespawnPeriodMultiplier: preset.resourceRespawn,
        harvestHealthMultiplier: preset.harvestHealth,
        xpMultiplier: preset.xp,
      });
    } else {
      setConfig(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          harvestAmountMultiplier: preset.harvestAmount,
          tamingSpeedMultiplier: preset.tamingSpeed,
          dinoCountMultiplier: preset.dinoCount,
          resourcesRespawnPeriodMultiplier: preset.resourceRespawn,
          harvestHealthMultiplier: preset.harvestHealth,
          xpMultiplier: preset.xp,
        };
      });
    }
    setPresetDropdownOpen(false);
    toast.success(t('ase.environment.presetApplied', { defaultValue: 'Applied {{name}} preset', name: t(`ase.environment.presets.${preset.tag}`, preset.label) }));
  }, [embedded, propConfig, onChange]);

  // Save
  const handleSave = async () => {
    if (!config || !selectedServer) return;
    setSaving(true);
    try {
      const finalConfig = {
        ...config,
        harvestResourceItemAmountClassMultipliers: serializeMultiplierMap(resourceMultipliers),
      };
      await invoke('write_ase_config', { serverId: selectedServer.id, config: finalConfig });
      setOriginalConfig(JSON.parse(JSON.stringify(finalConfig)));
      setConfig(finalConfig);
      setOriginalResourceMultipliers(new Map(resourceMultipliers));
      toast.success(t('ase.environment.saved', 'Environment configuration saved'));
    } catch (e) {
      toast.error(t('ase.environment.saveFailed', { defaultValue: 'Failed to save: {{error}}', error: String(e) }));
    } finally {
      setSaving(false);
    }
  };

  // Revert
  const handleRevert = () => {
    if (originalConfig) {
      setConfig(JSON.parse(JSON.stringify(originalConfig)));
      setResourceMultipliers(new Map(originalResourceMultipliers));
      toast('Configuration reverted', {
        icon: <RotateCw className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />,
      });
    }
  };

  // Loading state
  if (loading) {
    return (
      <div className="theme-ase flex items-center justify-center h-full min-h-[400px]">
        <div className="text-center">
          <Globe className="w-8 h-8 text-[var(--game-accent-ink)] mx-auto mb-3" strokeWidth={1.5} />
          <p className="text-[var(--text-secondary)] text-xs font-medium">{t('ase.environment.loading', 'Loading environment configuration')}</p>
        </div>
      </div>
    );
  }

  // No server state
  if (!selectedServer || !config) {
    return (
      <div className="theme-ase flex items-center justify-center h-full min-h-[400px]">
        <div className="text-center">
          <Globe className="w-10 h-10 text-[var(--text-muted)] mx-auto mb-3" strokeWidth={1.5} />
          <h3 className="text-base font-medium text-[var(--text-primary)] mb-1">{t('ase.environment.noServer', 'No Server Selected')}</h3>
          <p className="text-[var(--text-secondary)] text-xs">{t('ase.environment.noServerDesc', 'Create or select an ASE server to manage environment settings')}</p>
        </div>
      </div>
    );
  }

  const panelClass = 'bg-[var(--surface)] border border-[var(--border)] rounded-[12px] p-5';

  const renderSliderGrid = (
    sliders: Array<{ key: keyof AseGameConfig; label: string; icon: React.ReactNode; max: number; step: number }>
  ) => (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {sliders.map(slider => {
        const val = (config[slider.key] as number) ?? 1.0;
        const pct = Math.min(100, Math.max(0, (val / slider.max) * 100));
        return (
          <div key={slider.key} className="bg-[var(--bg-deep)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] p-4 transition-colors duration-150 ease-unslop">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[var(--text-muted)] shrink-0">{slider.icon}</span>
                <span className="text-xs font-medium text-[var(--text-primary)] truncate">{slider.label}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <NumberInput
                  value={val}
                  onValueChange={n => updateGlobal(slider.key, n)}
                  min={0}
                  max={slider.max}
                  className="w-16 h-8 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[6px] px-2 text-xs font-mono text-[var(--text-primary)] text-center focus:outline-none focus:border-[var(--game-accent)] tabular-nums"
                />
                <span className="text-xs text-[var(--text-muted)] font-mono">×</span>
              </div>
            </div>
            <input
              type="range"
              value={val}
              onChange={e => updateGlobal(slider.key, parseFloat(e.target.value))}
              min={0}
              max={slider.max}
              step={slider.step}
              className="w-full h-1.5 bg-[var(--border)] rounded-full appearance-none cursor-pointer accent-[var(--game-accent)]"
              style={{
                background: `linear-gradient(to right, var(--game-accent) 0%, var(--game-accent) ${pct}%, var(--border) ${pct}%, var(--border) 100%)`,
              }}
            />
          </div>
        );
      })}
    </div>
  );

  return (
    <motion.div
      className={cn('theme-ase space-y-6', !embedded && 'pb-24')}
      initial={embedded ? undefined : { opacity: 0, y: 8 }}
      animate={embedded ? undefined : { opacity: 1, y: 0 }}
      transition={embedded ? undefined : { duration: 0.18, ease: UNSLOP_EASE }}
    >
      {/* Header */}
      {!embedded && (
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 bg-[var(--game-accent-soft)] border border-[var(--game-accent-border)] rounded-[8px] flex items-center justify-center shrink-0">
              <Globe className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
            </div>
            <div>
              <h1 className="text-lg font-medium text-[var(--text-primary)] tracking-tight">{t('ase.environment.title', 'Environment & Harvest')}</h1>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {selectedServer?.name} · Manage rates, resources, and taming economy
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 bg-[var(--game-accent-soft)] border border-[var(--game-accent-border)] rounded-[6px] text-xs font-mono font-medium text-[var(--game-accent-ink)]">
              {t('ase.environment.engine', 'ASE Engine')}
            </span>
            {resourceMultipliers.size > 0 && (
              <span className="px-2.5 py-1 bg-[var(--surface)] border border-[var(--border)] rounded-[6px] text-xs font-mono text-[var(--text-secondary)] tabular-nums">
                {resourceMultipliers.size} Override{resourceMultipliers.size !== 1 ? 's' : ''}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Global Rates & Preset Panel */}
      <div className={panelClass}>
        <div className="flex items-center justify-between mb-5 gap-3">
          <h2 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
            <span>{t('ase.environment.globalRates', 'Global Rate Multipliers')}</span>
          </h2>
          {/* Preset Dropdown */}
          <div className="relative z-20" ref={presetRef}>
            <button
              type="button"
              onClick={() => setPresetDropdownOpen(!presetDropdownOpen)}
              className="flex items-center gap-2 h-8 px-3 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] text-xs font-medium text-[var(--text-primary)] transition-colors duration-150 ease-unslop cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
              <span>{t('ase.environment.applyPreset', 'Apply Preset')}</span>
              <ChevronDown className={cn('w-3.5 h-3.5 text-[var(--text-muted)] transition-transform duration-150 ease-unslop', presetDropdownOpen && 'rotate-180')} strokeWidth={1.5} />
            </button>
            <AnimatePresence>
              {presetDropdownOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.15, ease: UNSLOP_EASE }}
                  className="absolute right-0 mt-2 w-64 bg-[var(--bg-primary)] border border-[var(--border)] rounded-[10px] shadow-[var(--shadow)] z-50 overflow-hidden p-1"
                >
                  {PRESETS.map(preset => (
                    <button
                      key={preset.tag}
                      type="button"
                      onClick={() => applyPreset(preset)}
                      className="w-full flex items-center gap-3 px-3 py-2 rounded-[6px] hover:bg-[var(--surface-hover)] transition-colors duration-150 ease-unslop text-left cursor-pointer"
                    >
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-medium text-[var(--text-primary)] truncate">{t(`ase.environment.presets.${preset.tag}`, preset.label)}</p>
                        <p className="text-xs font-mono text-[var(--text-muted)] tabular-nums">
                          H:{preset.harvestAmount}x T:{preset.tamingSpeed}x XP:{preset.xp}x
                        </p>
                      </div>
                      <span className="text-xs font-mono font-medium text-[var(--game-accent-ink)] bg-[var(--game-accent-soft)] border border-[var(--game-accent-border)] px-2 py-0.5 rounded-[4px] shrink-0">
                        {preset.tag}
                      </span>
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Slider Grid */}
        {renderSliderGrid([
          { key: 'harvestAmountMultiplier', label: t('ase.environment.harvestAmount', 'Harvest Amount'), icon: <Leaf className="w-4 h-4" strokeWidth={1.5} />, max: 20, step: 0.5 },
          { key: 'tamingSpeedMultiplier', label: t('ase.environment.tamingSpeed', 'Taming Speed'), icon: <Sprout className="w-4 h-4" strokeWidth={1.5} />, max: 50, step: 0.5 },
          { key: 'dinoCountMultiplier', label: t('ase.environment.dinoCount', 'Dino Spawn Count'), icon: <TreePine className="w-4 h-4" strokeWidth={1.5} />, max: 5, step: 0.1 },
          { key: 'resourcesRespawnPeriodMultiplier', label: t('ase.environment.resourceRespawn', 'Resource Respawn'), icon: <RotateCw className="w-4 h-4" strokeWidth={1.5} />, max: 10, step: 0.1 },
          { key: 'harvestHealthMultiplier', label: t('ase.environment.harvestHealth', 'Harvest Health'), icon: <Mountain className="w-4 h-4" strokeWidth={1.5} />, max: 10, step: 0.1 },
          { key: 'xpMultiplier', label: t('ase.environment.xpMultiplier', 'XP Multiplier'), icon: <Zap className="w-4 h-4" strokeWidth={1.5} />, max: 50, step: 0.5 },
        ])}

        {/* Toggle Checkboxes */}
        <div className="flex flex-wrap gap-3 mt-4 pt-4 border-t border-[var(--border)]">
          {[
            { key: 'clampResourceHarvestDamage' as keyof AseGameConfig, label: t('ase.environment.clampHarvest', 'Clamp Resource Harvest Damage'), tip: t('ase.environment.clampHarvestTip', 'Prevents excessive resource damage from high-level dinos') },
            { key: 'optimizedHarvestingHealth' as keyof AseGameConfig, label: t('ase.environment.optimizedHarvest', 'Use Optimized Harvesting Health'), tip: t('ase.environment.optimizedHarvestTip', 'Applies optimized health calculations for harvested resources') },
          ].map(toggle => (
            <button
              key={toggle.key}
              type="button"
              onClick={() => updateGlobal(toggle.key, !config[toggle.key])}
              className="flex items-center gap-2.5 h-9 px-3 bg-[var(--bg-deep)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] hover:bg-[var(--surface-hover)] transition-colors duration-150 ease-unslop cursor-pointer"
              title={toggle.tip}
            >
              <div className={cn(
                'w-4 h-4 rounded-[4px] border flex items-center justify-center transition-colors duration-150 ease-unslop',
                config[toggle.key] ? 'bg-[var(--game-accent)] border-[var(--game-accent)] text-zinc-950' : 'border-[var(--input-border)] bg-[var(--input-background)]'
              )}>
                {config[toggle.key] && <Check className="w-3 h-3" strokeWidth={2} />}
              </div>
              <span className="text-xs font-medium text-[var(--text-primary)]">{toggle.label}</span>
              <Info className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
            </button>
          ))}
        </div>
      </div>

      {/* Agriculture & Farming Settings */}
      <div className={panelClass}>
        <div className="flex items-center gap-2 mb-4">
          <Sprout className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
          <h2 className="text-sm font-medium text-[var(--text-primary)]">{t('ase.environment.agriculture', 'Agriculture & Ecosystem')}</h2>
        </div>
        {renderSliderGrid([
          { key: 'cropGrowthSpeedMultiplier', label: t('ase.environment.cropGrowth', 'Crop Growth Speed'), icon: <Sprout className="w-4 h-4" strokeWidth={1.5} />, max: 20, step: 0.1 },
          { key: 'cropDecaySpeedMultiplier', label: t('ase.environment.cropDecay', 'Crop Decay Speed'), icon: <Droplets className="w-4 h-4" strokeWidth={1.5} />, max: 20, step: 0.1 },
          { key: 'poopIntervalMultiplier', label: t('ase.environment.poopInterval', 'Poop Interval'), icon: <Mountain className="w-4 h-4" strokeWidth={1.5} />, max: 10, step: 0.1 },
          { key: 'layEggIntervalMultiplier', label: t('ase.environment.layEgg', 'Lay Egg Interval'), icon: <Gem className="w-4 h-4" strokeWidth={1.5} />, max: 10, step: 0.1 },
          { key: 'hairGrowthSpeedMultiplier', label: t('ase.environment.hairGrowth', 'Hair Growth Speed'), icon: <Clock className="w-4 h-4" strokeWidth={1.5} />, max: 10, step: 0.1 },
        ])}
      </div>

      {/* Per-Resource Harvest Overrides */}
      <div className={panelClass}>
        <div className="flex flex-col md:flex-row md:items-center justify-between mb-4 gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <Wheat className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
            <h2 className="text-sm font-medium text-[var(--text-primary)]">
              {t('ase.environment.customHarvest', 'Custom Harvest Amount Multipliers')}
            </h2>
            <span className="text-xs font-mono text-[var(--text-muted)]">
              Game.ini
            </span>
          </div>
          {/* Search */}
          <div className="relative w-full md:w-56">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--text-muted)] pointer-events-none" strokeWidth={1.5} />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder={t('ase.environment.searchResources', 'Search resources')}
              className="w-full h-9 pl-9 pr-3 bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] focus:border-[var(--game-accent)] rounded-[8px] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none transition-colors duration-150 ease-unslop"
            />
          </div>
        </div>

        {/* Category Tabs */}
        <div className="flex flex-wrap gap-1 mb-4 p-1 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[10px]">
          {categories.map(cat => (
            <button
              key={cat}
              type="button"
              onClick={() => setActiveCategory(cat)}
              className={cn(
                'flex items-center gap-1.5 h-8 px-3 rounded-[6px] text-xs font-medium border transition-colors duration-150 ease-unslop cursor-pointer tabular-nums',
                activeCategory === cat
                  ? 'bg-[var(--game-accent-soft)] text-[var(--game-accent-ink)] border-[var(--game-accent-border)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] border-transparent'
              )}
            >
              {CATEGORY_ICONS[cat] || <Filter className="w-3.5 h-3.5" strokeWidth={1.5} />}
              <span>{t(`ase.environment.categories.${cat}`, cat)}</span>
              {cat !== 'All' && (
                <span className="text-xs font-mono opacity-75">
                  ({allResources.filter(r => r.category === cat).length})
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Resource Table */}
        <div className="space-y-1.5">
          {/* Header */}
          <div className="grid grid-cols-12 gap-3 px-4 py-2 text-xs text-[var(--text-muted)] font-medium bg-[var(--bg-deep)] rounded-[8px] border border-[var(--border)]">
            <div className="col-span-4">{t('ase.environment.colResource', 'Resource')}</div>
            <div className="col-span-3">{t('ase.environment.colClass', 'Class Name')}</div>
            <div className="col-span-1">{t('ase.environment.colSource', 'Source')}</div>
            <div className="col-span-3">{t('ase.environment.colMultiplier', 'Multiplier')}</div>
            <div className="col-span-1 text-right">{t('ase.environment.colReset', 'Reset')}</div>
          </div>

          {/* Rows */}
          <AnimatePresence mode="popLayout">
            {paginatedResources.map(resource => {
              const mult = resourceMultipliers.get(resource.className) ?? 1;
              const hasOverride = resourceMultipliers.has(resource.className);
              const multPct = Math.min(100, Math.max(0, (mult / 20) * 100));
              return (
                <motion.div
                  key={resource.className}
                  layout
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.15, ease: UNSLOP_EASE }}
                  className={cn(
                    'grid grid-cols-12 gap-3 items-center px-4 py-2.5 rounded-[8px] border transition-colors duration-150 ease-unslop',
                    hasOverride
                      ? 'bg-[var(--game-accent-soft)] border-[var(--game-accent-border)]'
                      : 'bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)]'
                  )}
                >
                  <div className="col-span-4 min-w-0">
                    <p className="text-xs font-medium text-[var(--text-primary)] truncate">{resource.displayName}</p>
                  </div>
                  <div className="col-span-3 min-w-0">
                    <p className="text-xs font-mono text-[var(--text-muted)] truncate" title={resource.className}>
                      {resource.className}
                    </p>
                  </div>
                  <div className="col-span-1">
                    <span className={cn(
                      'text-xs font-mono px-1.5 py-0.5 rounded-[4px] border',
                      resource.category === 'Modded'
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]/25'
                        : 'bg-[var(--surface)] text-[var(--text-secondary)] border-[var(--border)]'
                    )}>
                      {resource.category === 'Modded' ? 'MOD' : 'BASE'}
                    </span>
                  </div>
                  <div className="col-span-3 flex items-center gap-2">
                    <input
                      type="range"
                      value={mult}
                      onChange={e => updateResourceMultiplier(resource.className, parseFloat(e.target.value))}
                      min={0}
                      max={20}
                      step={0.1}
                      className="flex-1 h-1.5 bg-[var(--border)] rounded-full appearance-none cursor-pointer accent-[var(--game-accent)]"
                      style={{
                        background: `linear-gradient(to right, var(--game-accent) 0%, var(--game-accent) ${multPct}%, var(--border) ${multPct}%, var(--border) 100%)`,
                      }}
                    />
                    <NumberInput
                      value={mult}
                      onValueChange={n => updateResourceMultiplier(resource.className, n)}
                      min={0}
                      max={20}
                      className="w-14 h-8 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[6px] px-1.5 text-xs font-mono text-[var(--text-primary)] text-center focus:outline-none focus:border-[var(--game-accent)] tabular-nums"
                    />
                    <span className="text-xs text-[var(--text-muted)] font-mono">×</span>
                  </div>
                  <div className="col-span-1 text-right">
                    {hasOverride && (
                      <button
                        type="button"
                        onClick={() => removeResourceMultiplier(resource.className)}
                        className="p-1 hover:bg-red-500/10 rounded-[6px] transition-colors duration-150 ease-unslop text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                        title={t('ase.environment.removeOverride', 'Remove custom override')}
                        aria-label={t('ase.environment.removeOverride', 'Remove custom override')}
                      >
                        <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                    )}
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>

          {filteredResources.length === 0 && (
            <div className="text-center py-10">
              <Search className="w-7 h-7 text-[var(--text-muted)] mx-auto mb-2" strokeWidth={1.5} />
              <p className="text-xs text-[var(--text-muted)]">{t('ase.environment.noMatch', 'No resources match your search')}</p>
            </div>
          )}
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between mt-4 pt-4 border-t border-[var(--border)]">
            <p className="text-xs font-mono text-[var(--text-muted)] tabular-nums">
              {t('ase.environment.showingRange', { defaultValue: 'Showing {{from}}–{{to}} of {{total}}', from: ((currentPage - 1) * ITEMS_PER_PAGE) + 1, to: Math.min(currentPage * ITEMS_PER_PAGE, filteredResources.length), total: filteredResources.length })}
            </p>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
                disabled={currentPage === 1}
                className="w-7 h-7 flex items-center justify-center rounded-[6px] border border-[var(--border)] bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] disabled:opacity-35 disabled:cursor-not-allowed transition-colors duration-150 ease-unslop cursor-pointer"
                aria-label="Previous page"
              >
                <ChevronLeft className="w-3.5 h-3.5 text-[var(--text-secondary)]" strokeWidth={1.5} />
              </button>
              {Array.from({ length: Math.min(totalPages, 7) }, (_, i) => {
                let page: number;
                if (totalPages <= 7) {
                  page = i + 1;
                } else if (currentPage <= 4) {
                  page = i + 1;
                } else if (currentPage >= totalPages - 3) {
                  page = totalPages - 6 + i;
                } else {
                  page = currentPage - 3 + i;
                }
                return (
                  <button
                    key={page}
                    type="button"
                    onClick={() => setCurrentPage(page)}
                    className={cn(
                      'w-7 h-7 rounded-[6px] text-xs font-mono font-medium transition-colors duration-150 ease-unslop border cursor-pointer tabular-nums',
                      currentPage === page
                        ? 'bg-[var(--game-accent-soft)] text-[var(--game-accent-ink)] border-[var(--game-accent-border)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] border-transparent'
                    )}
                  >
                    {page}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setCurrentPage(Math.min(totalPages, currentPage + 1))}
                disabled={currentPage === totalPages}
                className="w-7 h-7 flex items-center justify-center rounded-[6px] border border-[var(--border)] bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] disabled:opacity-35 disabled:cursor-not-allowed transition-colors duration-150 ease-unslop cursor-pointer"
                aria-label="Next page"
              >
                <ChevronRight className="w-3.5 h-3.5 text-[var(--text-secondary)]" strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Floating Save/Revert Bar */}
      {!embedded && (
        <AnimatePresence>
          {isDirty && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              transition={{ duration: 0.18, ease: UNSLOP_EASE }}
              className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50"
            >
              <div className="flex items-center gap-3 px-4 py-2.5 bg-[var(--bg-deep)] border border-[var(--game-accent-border)] rounded-[12px] shadow-[var(--shadow)]">
                <AlertTriangle className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
                <span className="text-xs text-[var(--text-primary)] font-medium">{t('ase.environment.unsaved', 'Unsaved environment changes')}</span>
                <button
                  type="button"
                  onClick={handleRevert}
                  className="h-8 px-3 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface)] border border-[var(--border)] rounded-[8px] hover:bg-[var(--surface-hover)] transition-colors duration-150 ease-unslop cursor-pointer"
                >
                  {t('ase.environment.revert', 'Revert')}
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className="h-8 px-3.5 text-xs font-medium text-zinc-950 bg-[var(--game-accent)] hover:opacity-90 rounded-[8px] transition-opacity duration-150 ease-unslop disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" strokeWidth={1.5} />
                  <span>{saving ? t('ase.environment.saving', 'Saving') : t('ase.environment.saveChanges', 'Save Changes')}</span>
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </motion.div>
  );
}
