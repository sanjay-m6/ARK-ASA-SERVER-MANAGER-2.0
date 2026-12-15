import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Search, Info, X, Download, Upload, Plus, Trash2, ArrowRight, Pencil, Compass, ChevronDown } from 'lucide-react';
import { VANILLA_CREATURES, CreatureData } from '../../data/creatures';
import { AseGameConfig } from '../../types/ase.types';
import { cn } from '../../../utils/helpers';
import { toast } from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { NumberInput } from '../../../components/ui/NumberInput';

interface ASEDinoSpawnControlProps {
  config: AseGameConfig;
  onChange: (updated: AseGameConfig) => void;
  externalSearchQuery?: string;
}

type TabType = 'spawn' | 'multipliers' | 'spawn_containers' | 'tamed_damage' | 'tamed_resistance' | 'wild_damage' | 'wild_resistance' | 'replacements';

// Helper: Parse NPCReplacements string: (FromClassName="Class1",ToClassName="Class2")
function parseReplacement(itemStr: string): { from: string; to: string } | null {
  const fromMatch = itemStr.match(/FromClassName="([^"]+)"/);
  const toMatch = itemStr.match(/ToClassName="([^"]*)"/);
  if (fromMatch) {
    return {
      from: fromMatch[1],
      to: toMatch ? toMatch[1] : ''
    };
  }
  return null;
}

// Helper: Compile NPCReplacements string
function stringifyReplacement(from: string, to: string): string {
  return `(FromClassName="${from}",ToClassName="${to}")`;
}

// Helper: Parse DinoSpawnWeightMultipliers string:
// (DinoNameTag="Tag",SpawnWeightMultiplier=1.0,OverrideSpawnLimitPercentage=True,SpawnLimitPercentage=1.0)
interface SpawnWeightParsed {
  tag: string;
  weight: number;
  override: boolean;
  limit: number;
}
function parseSpawnWeight(itemStr: string): SpawnWeightParsed | null {
  const tagMatch = itemStr.match(/DinoNameTag="([^"]+)"/);
  const weightMatch = itemStr.match(/SpawnWeightMultiplier=([\d.]+)/);
  const overrideMatch = itemStr.match(/OverrideSpawnLimitPercentage=(True|False)/i);
  const limitMatch = itemStr.match(/SpawnLimitPercentage=([\d.]+)/);
  
  if (tagMatch) {
    return {
      tag: tagMatch[1],
      weight: weightMatch ? parseFloat(weightMatch[1]) : 1.0,
      override: overrideMatch ? overrideMatch[1].toLowerCase() === 'true' : false,
      limit: limitMatch ? parseFloat(limitMatch[1]) : 1.0
    };
  }
  return null;
}

function stringifySpawnWeight(parsed: SpawnWeightParsed): string {
  const overrideStr = parsed.override ? 'True' : 'False';
  return `(DinoNameTag="${parsed.tag}",SpawnWeightMultiplier=${parsed.weight.toFixed(4)},OverrideSpawnLimitPercentage=${overrideStr},SpawnLimitPercentage=${parsed.limit.toFixed(4)})`;
}

// Helper: Parse Class Multipliers: (ClassName="Class",Multiplier=1.0)
function parseClassMultiplier(itemStr: string): { className: string; multiplier: number } | null {
  const classMatch = itemStr.match(/ClassName="([^"]+)"/);
  const multMatch = itemStr.match(/Multiplier=([\d.]+)/);
  if (classMatch && multMatch) {
    return {
      className: classMatch[1],
      multiplier: parseFloat(multMatch[1])
    };
  }
  return null;
}

function stringifyClassMultiplier(className: string, multiplier: number): string {
  return `(ClassName="${className}",Multiplier=${multiplier.toFixed(4)})`;
}

// Spawn Containers Data and Types
interface SpawnContainerParsed {
  containerClass: string;
  entryName: string;
  entryWeight: number;
  dinoClass: string;
  maxLimit: number;
}

const SPAWN_CONTAINERS = [
  { value: 'DinoSpawnEntriesBeach_C', label: 'Beaches (Island/Center/Ragnarok)' },
  { value: 'DinoSpawnEntriesGrassland_C', label: 'Grasslands (Island/Center/Ragnarok)' },
  { value: 'DinoSpawnEntriesMountain_C', label: 'Mountains (Island/Center/Ragnarok)' },
  { value: 'DinoSpawnEntriesPlains_C', label: 'Plains (Island/Center/Ragnarok)' },
  { value: 'DinoSpawnEntriesRedwood_C', label: 'Redwood Forests (Island/Center/Ragnarok)' },
  { value: 'DinoSpawnEntriesWater_C', label: 'Deep Ocean (Island/Center/Ragnarok)' },
  { value: 'DinoSpawnEntriesTundra_C', label: 'Snow / Ice Tundra (Island/Center/Ragnarok)' },
  { value: 'DinoSpawnEntriesJungle_C', label: 'Jungles (Island/Center/Ragnarok)' },
  { value: 'DinoSpawnEntriesSwamp_C', label: 'Swamp (Island/Center/Ragnarok)' },
  { value: 'DinoSpawnEntriesCave_C', label: 'Caves (Island/Center/Ragnarok)' },
  { value: 'DinoSpawnEntriesMonsterIsland_C', label: 'Monster / Carno Island (Island)' },
  { value: 'DinoSpawnEntriesDunes_C', label: 'Sand Dunes (Scorched Earth)' },
  { value: 'DinoSpawnEntriesCanyon_C', label: 'Canyons (Scorched Earth)' },
  { value: 'DinoSpawnEntriesAberration_C', label: 'Fertile Bio-Dome (Aberration)' },
  { value: 'DinoSpawnEntriesAberration_Blue_C', label: 'Luminous Swamp (Aberration)' },
  { value: 'DinoSpawnEntriesAberration_Red_C', label: 'Radiation Zone (Aberration)' },
  { value: 'DinoSpawnEntriesExtinction_C', label: 'Wasteland (Extinction)' },
  { value: 'Custom', label: 'Custom Container Class' }
];

function parseSpawnContainer(itemStr: string): SpawnContainerParsed | null {
  try {
    const containerMatch = itemStr.match(/NPCSpawnEntriesContainerClassString="([^"]+)"/);
    const entryNameMatch = itemStr.match(/AnEntryName="([^"]+)"/);
    const entryWeightMatch = itemStr.match(/EntryWeight=([\d.]+)/);
    // Support both NPCsToSpawnStrings and NPCsToSpawn
    const dinoClassMatch = itemStr.match(/NPCsToSpawnStrings=\("([^"]+)"\)/) || itemStr.match(/NPCsToSpawn=\("([^"]+)"\)/);
    // Support both NPCClassString and NPCClass
    const limitMatch = itemStr.match(/MaxPercentageOfDesiredNumToAllow=([\d.]+)/);
    
    if (containerMatch && entryNameMatch && dinoClassMatch) {
      const dinoClass = dinoClassMatch[1];
      const maxLimit = limitMatch ? parseFloat(limitMatch[1]) : 1.0;
      return {
        containerClass: containerMatch[1],
        entryName: entryNameMatch[1],
        entryWeight: entryWeightMatch ? parseFloat(entryWeightMatch[1]) : 1.0,
        dinoClass,
        maxLimit
      };
    }
  } catch (e) {
    console.error('Failed to parse spawn container entry:', e);
  }
  return null;
}

function stringifySpawnContainer(data: SpawnContainerParsed): string {
  return `(NPCSpawnEntriesContainerClassString="${data.containerClass}",NPCSpawnEntries=((AnEntryName="${data.entryName}",EntryWeight=${data.entryWeight.toFixed(2)},NPCsToSpawnStrings=("${data.dinoClass}"))),NPCSpawnLimits=((NPCClassString="${data.dinoClass}",MaxPercentageOfDesiredNumToAllow=${data.maxLimit.toFixed(2)})))`;
}

// Custom Virtual Scroll Hook for 1000+ Dino Rows
function useVirtualList<T>({
  items,
  itemHeight = 64,
  containerHeight = 450,
  overscan = 6
}: {
  items: T[];
  itemHeight?: number;
  containerHeight?: number;
  overscan?: number;
}) {
  const [scrollTop, setScrollTop] = useState(0);
  const totalHeight = items.length * itemHeight;

  const startIndex = Math.max(0, Math.floor(scrollTop / itemHeight) - overscan);
  const endIndex = Math.min(items.length - 1, Math.floor((scrollTop + containerHeight) / itemHeight) + overscan);

  const visibleItems = useMemo(() => {
    return items.slice(startIndex, endIndex + 1).map((item, index) => ({
      item,
      index: startIndex + index,
      style: {
        position: 'absolute' as const,
        top: 0,
        transform: `translateY(${(startIndex + index) * itemHeight}px)`,
        height: itemHeight,
        width: '100%'
      }
    }));
  }, [items, startIndex, endIndex, itemHeight]);

  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    setScrollTop(e.currentTarget.scrollTop);
  };

  return { visibleItems, totalHeight, onScroll };
}

export function ASEDinoSpawnControl({ config, onChange, externalSearchQuery }: ASEDinoSpawnControlProps) {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<TabType>('spawn');

  // Spawn Container Form States
  const [containerClass, setContainerClass] = useState('DinoSpawnEntriesBeach_C');
  const [customContainerClass, setCustomContainerClass] = useState('');
  const [containerAction, setContainerAction] = useState<'add' | 'override'>('add');
  const [containerDinoClass, setContainerDinoClass] = useState('Dodo_Character_BP_C');
  const [containerEntryName, setContainerEntryName] = useState('DodoCustom');
  const [containerEntryWeight, setContainerEntryWeight] = useState(1.0);
  const [containerMaxLimit, setContainerMaxLimit] = useState(0.1);
  const [editingContainerIndex, setEditingContainerIndex] = useState<number | null>(null);
  const [editingContainerAction, setEditingContainerAction] = useState<'add' | 'override' | null>(null);
  
  // Custom Mod Creatures State (user-added + detected from INI overrides)
  const [addedCustomCreatures, setAddedCustomCreatures] = useState<CreatureData[]>([]);
  const [isCustomModalOpen, setIsCustomModalOpen] = useState(false);
  const [newCustomName, setNewCustomName] = useState('');
  const [newCustomClass, setNewCustomClass] = useState('');
  const [newCustomTag, setNewCustomTag] = useState('');
  const [newCustomMod, setNewCustomMod] = useState('Custom Mod');

  // Helper to strip surrounding quotes
  const cleanClassName = (cls: string) => cls.replace(/^"+|"+$/g, '').trim();

  // Combined creature list (Vanilla + INI custom + user added)
  const allCreatures = useMemo(() => {
    const knownClasses = new Set<string>(VANILLA_CREATURES.map(c => c.className));
    const extras: CreatureData[] = [];

    const registerIfUnknown = (rawCls: string) => {
      const cls = cleanClassName(rawCls);
      if (cls && !knownClasses.has(cls)) {
        knownClasses.add(cls);
        extras.push({
          name: cls.replace(/_Character_BP_C$/i, '').replace(/_/g, ' '),
          className: cls,
          tag: cls.replace(/_Character_BP_C$/i, ''),
          expansion: 'Custom Added',
          breedable: false,
          tameable: false,
        });
      }
    };

    (config.preventDinoTameClassNames || []).forEach(registerIfUnknown);
    (config.excludeDinoClasses || []).forEach(registerIfUnknown);

    addedCustomCreatures.forEach(c => {
      if (!knownClasses.has(c.className)) {
        knownClasses.add(c.className);
        extras.push(c);
      }
    });

    return [...VANILLA_CREATURES, ...extras];
  }, [config.preventDinoTameClassNames, config.excludeDinoClasses, addedCustomCreatures]);

  // Migrate any old, non-functional excludeDinoClasses array entries to npcReplacements format automatically
  useEffect(() => {
    if (config.excludeDinoClasses && config.excludeDinoClasses.length > 0) {
      const replacements = [...(config.npcReplacements || [])];
      let changed = false;
      config.excludeDinoClasses.forEach(rawCls => {
        const cleanCls = cleanClassName(rawCls);
        if (cleanCls) {
          const exists = replacements.some(item => {
            const parsed = parseReplacement(item);
            return parsed ? parsed.from === cleanCls : false;
          });
          if (!exists) {
            replacements.push(stringifyReplacement(cleanCls, ''));
            changed = true;
          }
        }
      });
      onChange({
        ...config,
        excludeDinoClasses: [],
        npcReplacements: replacements
      });
      if (changed) {
        toast.success(t('ase.dinoSpawnControl.migrated', { defaultValue: 'Migrated {{count}} excluded creatures to NPCReplacements format', count: config.excludeDinoClasses.length }));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.excludeDinoClasses]);

  // Search & Filter state (tracks external sidebar search seamlessly without effect-driven setState)
  const [searchState, setSearchState] = useState<{ base: string; value: string }>({
    base: externalSearchQuery ?? '',
    value: externalSearchQuery ?? '',
  });
  const searchQuery = searchState.base === (externalSearchQuery ?? '') ? searchState.value : (externalSearchQuery ?? '');
  const setSearchQuery = (val: string) => setSearchState({ base: externalSearchQuery ?? '', value: val });
  const [modFilter, setModFilter] = useState('All');
  const [typeFilter, setTypeFilter] = useState('All');
  const [aggressionFilter, setAggressionFilter] = useState('All');
  const [dietFilter, setDietFilter] = useState('All');

  // Selected row indices
  const [selectedClasses, setSelectedClasses] = useState<Set<string>>(new Set());

  // Sidebar creature info state
  const [selectedCreature, setSelectedCreature] = useState<CreatureData | null>(null);

  // Import / Export JSON
  const [importString, setImportString] = useState('');
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);

  const addSpawnContainersList = useMemo(() => {
    const list: (SpawnContainerParsed & { raw: string; index: number })[] = [];
    (config.configAddNpcSpawnEntriesContainer || []).forEach((item, index) => {
      const parsed = parseSpawnContainer(item);
      if (parsed) {
        list.push({ ...parsed, raw: item, index });
      }
    });
    return list;
  }, [config.configAddNpcSpawnEntriesContainer]);

  const overrideSpawnContainersList = useMemo(() => {
    const list: (SpawnContainerParsed & { raw: string; index: number })[] = [];
    (config.configOverrideNpcSpawnEntriesContainer || []).forEach((item, index) => {
      const parsed = parseSpawnContainer(item);
      if (parsed) {
        list.push({ ...parsed, raw: item, index });
      }
    });
    return list;
  }, [config.configOverrideNpcSpawnEntriesContainer]);

  // Parse mapped values for easier lookups
  const excludedSpawns = useMemo(() => {
    const set = new Set<string>();
    (config.npcReplacements || []).forEach(item => {
      const parsed = parseReplacement(item);
      if (parsed) {
        set.add(cleanClassName(parsed.from));
      }
    });
    return set;
  }, [config.npcReplacements]);

  const preventedTaming = useMemo(() => {
    const set = new Set<string>();
    (config.preventDinoTameClassNames || []).forEach(cls => {
      if (cls) set.add(cleanClassName(cls));
    });
    return set;
  }, [config.preventDinoTameClassNames]);

  const activeReplacementsMap = useMemo(() => {
    const map = new Map<string, string>();
    (config.npcReplacements || []).forEach(item => {
      const parsed = parseReplacement(item);
      if (parsed) map.set(parsed.from, parsed.to);
    });
    return map;
  }, [config.npcReplacements]);

  const spawnMultipliersMap = useMemo(() => {
    const map = new Map<string, SpawnWeightParsed>();
    (config.dinoSpawnWeightMultipliers || []).forEach(item => {
      const parsed = parseSpawnWeight(item);
      if (parsed) map.set(parsed.tag, parsed);
    });
    return map;
  }, [config.dinoSpawnWeightMultipliers]);

  const wildDamageMap = useMemo(() => {
    const map = new Map<string, number>();
    (config.dinoClassDamageMultipliers || []).forEach(item => {
      const parsed = parseClassMultiplier(item);
      if (parsed) map.set(parsed.className, parsed.multiplier);
    });
    return map;
  }, [config.dinoClassDamageMultipliers]);

  const wildResistanceMap = useMemo(() => {
    const map = new Map<string, number>();
    (config.dinoClassResistanceMultipliers || []).forEach(item => {
      const parsed = parseClassMultiplier(item);
      if (parsed) map.set(parsed.className, parsed.multiplier);
    });
    return map;
  }, [config.dinoClassResistanceMultipliers]);

  const tamedDamageMap = useMemo(() => {
    const map = new Map<string, number>();
    (config.tamedDinoClassDamageMultipliers || []).forEach(item => {
      const parsed = parseClassMultiplier(item);
      if (parsed) map.set(parsed.className, parsed.multiplier);
    });
    return map;
  }, [config.tamedDinoClassDamageMultipliers]);

  const tamedResistanceMap = useMemo(() => {
    const map = new Map<string, number>();
    (config.tamedDinoClassResistanceMultipliers || []).forEach(item => {
      const parsed = parseClassMultiplier(item);
      if (parsed) map.set(parsed.className, parsed.multiplier);
    });
    return map;
  }, [config.tamedDinoClassResistanceMultipliers]);

  // Statistics counters
  const stats = useMemo(() => {
    let spawnable = 0;
    let tameable = 0;
    let breedable = 0;
    
    allCreatures.forEach(c => {
      if (!excludedSpawns.has(c.className)) spawnable++;
      if (!preventedTaming.has(c.className)) tameable++;
      if (c.breedable) breedable++;
    });

    return {
      total: allCreatures.length,
      spawnable,
      tameable,
      breedable,
      replacements: activeReplacementsMap.size
    };
  }, [allCreatures, excludedSpawns, preventedTaming, activeReplacementsMap]);

  // Filtered Creature list
  const filteredCreatures = useMemo(() => {
    return allCreatures.filter(c => {
      // Search query
      if (searchQuery) {
        const query = searchQuery.toLowerCase();
        const matchesName = c.name.toLowerCase().includes(query);
        const matchesClass = c.className.toLowerCase().includes(query);
        const matchesExpansion = c.expansion.toLowerCase().includes(query);
        const matchesTag = c.tag.toLowerCase().includes(query);
        if (!matchesName && !matchesClass && !matchesExpansion && !matchesTag) return false;
      }

      // Mod/DLC Filter
      if (modFilter !== 'All') {
        const isVanillaMap = ['The Island', 'Scorched Earth', 'Aberration', 'Extinction', 'Genesis Part 1', 'Genesis Part 2', 'Ragnarok', 'Valguero', 'Crystal Isles', 'Lost Island', 'Fjordur', 'The Center'].includes(c.expansion);
        if (modFilter === 'Vanilla' && c.expansion !== 'The Island') return false;
        if (modFilter === 'DLC' && (!isVanillaMap || c.expansion === 'The Island')) return false;
        if (modFilter === 'Mods' && isVanillaMap) return false;
      }

      // Type Filter
      if (typeFilter !== 'All') {
        if (typeFilter === 'Flyer' && !c.isFlyer) return false;
        if (typeFilter === 'Water' && !c.isWater) return false;
        if (typeFilter === 'Boss' && !c.isBoss) return false;
        if (typeFilter === 'Tek' && !c.isTek) return false;
        if (typeFilter === 'Aberrant' && !c.isAberrant) return false;
        if (typeFilter === 'Corrupted' && !c.isCorrupted) return false;
        if (typeFilter === 'X' && !c.isXVariant) return false;
        if (typeFilter === 'R' && !c.isRVariant) return false;
      }

      // Aggression Filter
      if (aggressionFilter !== 'All' && c.aggression !== aggressionFilter) return false;

      // Diet Filter
      if (dietFilter !== 'All' && c.diet !== dietFilter) return false;

      return true;
    });
  }, [allCreatures, searchQuery, modFilter, typeFilter, aggressionFilter, dietFilter]);

  // Scroll Virtualization
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerHeight, setContainerHeight] = useState(480);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.height > 0) {
          setContainerHeight(entry.contentRect.height);
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeTab]);

  const { visibleItems, totalHeight, onScroll } = useVirtualList({
    items: filteredCreatures,
    itemHeight: 68,
    containerHeight,
    overscan: 8
  });

  const wrapInQuotes = (cls: string) => {
    const cleaned = cls.replace(/^"+|"+$/g, '').trim();
    return `"${cleaned}"`;
  };

  // Event handlers for modifying config
  const toggleSpawnable = (className: string, currentVal: boolean) => {
    let replacements = [...(config.npcReplacements || [])];
    const cleanCls = cleanClassName(className);
    
    // Remove existing replacement entry for this class
    replacements = replacements.filter(item => {
      const parsed = parseReplacement(item);
      return parsed ? parsed.from !== cleanCls : true;
    });

    if (currentVal) {
      // Currently spawnable -> click means prevent spawning (replace with "")
      replacements.push(stringifyReplacement(cleanCls, ''));
    }

    onChange({
      ...config,
      npcReplacements: replacements
    });
  };

  const toggleTameable = (className: string, currentVal: boolean) => {
    let nextArr = (config.preventDinoTameClassNames || []).map(cleanClassName);
    const cleanCls = cleanClassName(className);
    if (currentVal) {
      // Currently tameable -> disable taming
      if (!nextArr.includes(cleanCls)) {
        nextArr.push(cleanCls);
      }
    } else {
      // Untameable -> make tameable
      nextArr = nextArr.filter(c => c !== cleanCls);
    }
    onChange({
      ...config,
      preventDinoTameClassNames: nextArr.map(wrapInQuotes)
    });
  };

  const setReplacement = (fromClass: string, toClass: string) => {
    let replacements = [...(config.npcReplacements || [])];
    // Remove existing replacement for this class if present
    replacements = replacements.filter(item => {
      const parsed = parseReplacement(item);
      return parsed ? parsed.from !== fromClass : true;
    });

    if (toClass === '__disabled__') {
      replacements.push(stringifyReplacement(fromClass, ''));
    } else if (toClass !== '__none__' && toClass !== '') {
      replacements.push(stringifyReplacement(fromClass, toClass));
    }

    onChange({
      ...config,
      npcReplacements: replacements
    });
  };

  const setSpawnWeightOverride = (tag: string, weight: number, limit: number, override: boolean) => {
    let weights = [...(config.dinoSpawnWeightMultipliers || [])];
    weights = weights.filter(item => {
      const parsed = parseSpawnWeight(item);
      return parsed ? parsed.tag !== tag : true;
    });

    // Only append if it deviates from defaults (weight: 1.0, limit: 1.0, override: false)
    if (weight !== 1.0 || limit !== 1.0 || override) {
      weights.push(stringifySpawnWeight({ tag, weight, limit, override }));
    }

    onChange({
      ...config,
      dinoSpawnWeightMultipliers: weights
    });
  };

  const setClassMultiplierValue = (
    className: string, 
    value: number, 
    configKey: 'dinoClassDamageMultipliers' | 'dinoClassResistanceMultipliers' | 'tamedDinoClassDamageMultipliers' | 'tamedDinoClassResistanceMultipliers'
  ) => {
    let arr = [...(config[configKey] || [])];
    arr = arr.filter(item => {
      const parsed = parseClassMultiplier(item);
      return parsed ? parsed.className !== className : true;
    });

    // Save override if value is not 1.0
    if (value !== 1.0) {
      arr.push(stringifyClassMultiplier(className, value));
    }

    onChange({
      ...config,
      [configKey]: arr
    });
  };

  // Bulk operations
  const handleBulkToggleSpawn = (enable: boolean) => {
    const targets = selectedClasses.size > 0 
      ? Array.from(selectedClasses) 
      : filteredCreatures.map(c => c.className);
      
    let replacements = [...(config.npcReplacements || [])];
    targets.forEach(clsName => {
      const cleanCls = cleanClassName(clsName);
      
      // Remove existing replacement for this class
      replacements = replacements.filter(item => {
        const parsed = parseReplacement(item);
        return parsed ? parsed.from !== cleanCls : true;
      });

      if (!enable) {
        // disable -> replace with empty string
        replacements.push(stringifyReplacement(cleanCls, ''));
      }
    });

    onChange({
      ...config,
      npcReplacements: replacements
    });
    toast.success(t('ase.dinoSpawnControl.updatedSpawn', { defaultValue: 'Updated spawn settings for {{count}} creatures', count: targets.length }));
  };

  const handleBulkToggleTame = (enable: boolean) => {
    const targets = selectedClasses.size > 0 
      ? Array.from(selectedClasses) 
      : filteredCreatures.map(c => c.className);

    let nextArr = (config.preventDinoTameClassNames || []).map(cleanClassName);
    targets.forEach(clsName => {
      const cleanCls = cleanClassName(clsName);
      if (enable) {
        nextArr = nextArr.filter(c => c !== cleanCls);
      } else {
        if (!nextArr.includes(cleanCls)) nextArr.push(cleanCls);
      }
    });

    onChange({
      ...config,
      preventDinoTameClassNames: nextArr.map(wrapInQuotes)
    });
    toast.success(t('ase.dinoSpawnControl.updatedTaming', { defaultValue: 'Updated taming settings for {{count}} creatures', count: targets.length }));
  };

  const handleSaveSpawnContainer = () => {
    if (!containerDinoClass) {
      toast.error(t('ase.dinoSpawnControl.selectDino', 'Please select a dino class'));
      return;
    }
    const finalContainer = containerClass === 'Custom' ? customContainerClass.trim() : containerClass;
    if (!finalContainer) {
      toast.error(t('ase.dinoSpawnControl.enterContainer', 'Please enter a container class name'));
      return;
    }
    const cleanEntryName = containerEntryName.trim() || 'CustomEntry';

    const entryData: SpawnContainerParsed = {
      containerClass: finalContainer,
      entryName: cleanEntryName,
      entryWeight: containerEntryWeight,
      dinoClass: containerDinoClass,
      maxLimit: containerMaxLimit
    };

    const newString = stringifySpawnContainer(entryData);

    const configKey = containerAction === 'add' 
      ? 'configAddNpcSpawnEntriesContainer' 
      : 'configOverrideNpcSpawnEntriesContainer';

    const currentList = [...(config[configKey] || [])];

    if (editingContainerIndex !== null && editingContainerAction === containerAction) {
      // Editing existing entry in the same list
      currentList[editingContainerIndex] = newString;
    } else {
      // Adding new entry, or moving between lists (add vs override)
      if (editingContainerIndex !== null && editingContainerAction !== null) {
        // Remove from old list
        const oldKey = editingContainerAction === 'add' 
          ? 'configAddNpcSpawnEntriesContainer' 
          : 'configOverrideNpcSpawnEntriesContainer';
        const oldList = [...(config[oldKey] || [])].filter((_, idx) => idx !== editingContainerIndex);
        onChange({
          ...config,
          [oldKey]: oldList,
          [configKey]: [...currentList, newString]
        });
        resetSpawnContainerForm();
        toast.success(t('ase.dinoSpawnControl.entryUpdated', 'Spawn container entry updated'));
        return;
      } else {
        currentList.push(newString);
      }
    }

    onChange({
      ...config,
      [configKey]: currentList
    });

    resetSpawnContainerForm();
    toast.success(t('ase.dinoSpawnControl.entrySaved', 'Spawn container entry saved'));
  };

  const handleDeleteSpawnContainer = (action: 'add' | 'override', index: number) => {
    const configKey = action === 'add' 
      ? 'configAddNpcSpawnEntriesContainer' 
      : 'configOverrideNpcSpawnEntriesContainer';
    const list = [...(config[configKey] || [])].filter((_, idx) => idx !== index);
    onChange({
      ...config,
      [configKey]: list
    });
    toast.success(t('ase.dinoSpawnControl.entryDeleted', 'Spawn container entry deleted'));
  };

  const handleEditSpawnContainer = (action: 'add' | 'override', index: number, data: SpawnContainerParsed) => {
    setContainerAction(action);
    if (['DinoSpawnEntriesBeach_C', 'DinoSpawnEntriesGrassland_C', 'DinoSpawnEntriesMountain_C', 'DinoSpawnEntriesPlains_C', 'DinoSpawnEntriesRedwood_C', 'DinoSpawnEntriesWater_C', 'DinoSpawnEntriesTundra_C', 'DinoSpawnEntriesJungle_C', 'DinoSpawnEntriesSwamp_C', 'DinoSpawnEntriesCave_C', 'DinoSpawnEntriesMonsterIsland_C', 'DinoSpawnEntriesDunes_C', 'DinoSpawnEntriesCanyon_C', 'DinoSpawnEntriesAberration_C', 'DinoSpawnEntriesAberration_Red_C', 'DinoSpawnEntriesAberration_Blue_C', 'DinoSpawnEntriesExtinction_C'].includes(data.containerClass)) {
      setContainerClass(data.containerClass);
      setCustomContainerClass('');
    } else {
      setContainerClass('Custom');
      setCustomContainerClass(data.containerClass);
    }
    setContainerDinoClass(data.dinoClass);
    setContainerEntryName(data.entryName);
    setContainerEntryWeight(data.entryWeight);
    setContainerMaxLimit(data.maxLimit);
    setEditingContainerIndex(index);
    setEditingContainerAction(action);
  };

  const resetSpawnContainerForm = () => {
    setContainerClass('DinoSpawnEntriesBeach_C');
    setCustomContainerClass('');
    setContainerDinoClass('Dodo_Character_BP_C');
    setContainerEntryName('DodoCustom');
    setContainerEntryWeight(1.0);
    setContainerMaxLimit(0.1);
    setEditingContainerIndex(null);
    setEditingContainerAction(null);
  };

  const handleResetFiltersAndSelections = () => {
    setSelectedClasses(new Set());
    setSearchQuery('');
    setModFilter('All');
    setTypeFilter('All');
    setAggressionFilter('All');
    setDietFilter('All');
    toast.success(t('ase.dinoSpawnControl.filtersReset', 'Filters and selections reset'));
  };

  // Add a Custom Mod Creature
  const handleAddCustomCreature = () => {
    if (!newCustomName || !newCustomClass) {
      toast.error(t('ase.dinoSpawnControl.enterNameClass', 'Please enter Name and Class Name'));
      return;
    }
    const cleanClass = newCustomClass.trim();
    const cleanName = newCustomName.trim();
    const cleanTag = newCustomTag.trim() || cleanClass.replace(/_Character_BP_C$/i, '');

    // Check duplicate
    if (allCreatures.some(c => c.className === cleanClass)) {
      toast.error(t('ase.dinoSpawnControl.classExists', 'Creature with this Class Name already exists'));
      return;
    }

    const newCreature: CreatureData = {
      name: cleanName,
      className: cleanClass,
      tag: cleanTag,
      expansion: newCustomMod,
      breedable: true,
      tameable: true
    };

    setAddedCustomCreatures(prev => [...prev, newCreature]);
    setIsCustomModalOpen(false);
    setNewCustomName('');
    setNewCustomClass('');
    setNewCustomTag('');
    toast.success(t('ase.dinoSpawnControl.customAdded', { defaultValue: 'Custom creature "{{name}}" added', name: cleanName }));
  };

  // Export / Import logic
  const handleExportConfig = () => {
    const data = {
      excludeDinoClasses: config.excludeDinoClasses || [],
      preventDinoTameClassNames: config.preventDinoTameClassNames || [],
      npcReplacements: config.npcReplacements || [],
      dinoSpawnWeightMultipliers: config.dinoSpawnWeightMultipliers || [],
      dinoClassDamageMultipliers: config.dinoClassDamageMultipliers || [],
      dinoClassResistanceMultipliers: config.dinoClassResistanceMultipliers || [],
      tamedDinoClassDamageMultipliers: config.tamedDinoClassDamageMultipliers || [],
      tamedDinoClassResistanceMultipliers: config.tamedDinoClassResistanceMultipliers || []
    };
    navigator.clipboard.writeText(JSON.stringify(data, null, 2));
    toast.success(t('ase.dinoSpawnControl.exported', 'Creature configuration exported (JSON copied to clipboard)'));
  };

  const handleImportConfig = () => {
    try {
      const parsed = JSON.parse(importString);
      onChange({
        ...config,
        excludeDinoClasses: parsed.excludeDinoClasses || config.excludeDinoClasses || [],
        preventDinoTameClassNames: parsed.preventDinoTameClassNames || config.preventDinoTameClassNames || [],
        npcReplacements: parsed.npcReplacements || config.npcReplacements || [],
        dinoSpawnWeightMultipliers: parsed.dinoSpawnWeightMultipliers || config.dinoSpawnWeightMultipliers || [],
        dinoClassDamageMultipliers: parsed.dinoClassDamageMultipliers || config.dinoClassDamageMultipliers || [],
        dinoClassResistanceMultipliers: parsed.dinoClassResistanceMultipliers || config.dinoClassResistanceMultipliers || [],
        tamedDinoClassDamageMultipliers: parsed.tamedDinoClassDamageMultipliers || config.tamedDinoClassDamageMultipliers || [],
        tamedDinoClassResistanceMultipliers: parsed.tamedDinoClassResistanceMultipliers || config.tamedDinoClassResistanceMultipliers || []
      });
      setIsImportModalOpen(false);
      setImportString('');
      toast.success(t('ase.dinoSpawnControl.imported', 'Creature configurations imported'));
    } catch {
      toast.error(t('ase.dinoSpawnControl.invalidJson', 'Invalid JSON format'));
    }
  };

  // Bulk actions row selection helpers
  const handleRowSelect = (className: string) => {
    const next = new Set(selectedClasses);
    if (next.has(className)) {
      next.delete(className);
    } else {
      next.add(className);
    }
    setSelectedClasses(next);
  };

  const handleSelectAllFiltered = () => {
    const next = new Set(selectedClasses);
    const allFiltered = filteredCreatures.map(c => c.className);
    const areAllSelected = allFiltered.every(cls => next.has(cls));
    
    if (areAllSelected) {
      allFiltered.forEach(cls => next.delete(cls));
    } else {
      allFiltered.forEach(cls => next.add(cls));
    }
    setSelectedClasses(next);
  };



  const controlInputClass =
    'w-full h-9 px-3 bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] focus:border-[var(--game-accent)] rounded-[8px] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none transition-colors duration-150 ease-unslop tabular-nums';

  const renderContainerRuleCard = (action: 'add' | 'override', item: SpawnContainerParsed & { raw: string; index: number }) => {
    const dino = allCreatures.find(cr => cr.className === item.dinoClass);
    const isAdd = action === 'add';
    return (
      <div
        key={`${action}-${item.index}`}
        className="flex items-center justify-between p-3.5 rounded-[10px] bg-[var(--bg-deep)] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors duration-150 ease-unslop gap-3"
      >
        <div className="flex flex-col min-w-0 gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                'px-2 py-0.5 rounded-[4px] text-xs font-mono font-medium border',
                isAdd
                  ? 'bg-emerald-500/10 text-[var(--success)] border-emerald-500/25'
                  : 'bg-[var(--game-accent-soft)] text-[var(--game-accent-ink)] border-[var(--game-accent-border)]'
              )}
            >
              {isAdd ? t('ase.dinoSpawnControl.add', 'ADD') : t('ase.dinoSpawnControl.override', 'OVERRIDE')}
            </span>
            <span className="text-xs font-mono font-medium text-[var(--game-accent-ink)] truncate max-w-[180px]" title={item.containerClass}>
              {item.containerClass.replace(/_C$/i, '')}
            </span>
            <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
            <span className="text-xs font-medium text-[var(--text-primary)] truncate max-w-[180px]">
              {dino?.name || item.dinoClass.replace(/_Character_BP_C$/i, '')}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)] tabular-nums">
            <span>
              {t('ase.dinoSpawnControl.entryName', 'Entry Name')}{' '}
              <span className="font-mono text-[var(--text-secondary)]">{item.entryName}</span>
            </span>
            <span>
              {t('ase.dinoSpawnControl.weight', 'Weight')}{' '}
              <span className="font-mono text-[var(--text-secondary)]">{item.entryWeight.toFixed(2)}</span>
            </span>
            <span>
              {t('ase.dinoSpawnControl.limit', 'Limit')}{' '}
              <span className="font-mono text-[var(--text-secondary)]">{(item.maxLimit * 100).toFixed(0)}%</span>
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => handleEditSpawnContainer(action, item.index, item)}
            className="w-8 h-8 flex items-center justify-center rounded-[6px] bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 ease-unslop cursor-pointer"
            title={t('ase.dinoSpawnControl.editSpawnEntry', 'Edit spawn entry')}
            aria-label={t('ase.dinoSpawnControl.editSpawnEntry', 'Edit spawn entry')}
          >
            <Pencil className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={() => handleDeleteSpawnContainer(action, item.index)}
            className="w-8 h-8 flex items-center justify-center rounded-[6px] bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-[var(--danger)] transition-colors duration-150 ease-unslop cursor-pointer"
            title={t('ase.dinoSpawnControl.deleteEntry', 'Delete entry')}
            aria-label={t('ase.dinoSpawnControl.deleteEntry', 'Delete entry')}
          >
            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="theme-ase flex flex-col gap-6 text-left relative min-h-[600px]">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6 bg-[var(--surface)] p-5 rounded-[12px] border border-[var(--border)]">
        <div>
          <h2 className="text-lg font-medium text-[var(--text-primary)] tracking-tight flex items-center gap-2.5">
            <Compass className="w-5 h-5 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
            <span>{t('ase.dinoSpawnControl.title', 'Creature Spawn Control')}</span>
          </h2>
          <p className="text-xs text-[var(--text-secondary)] mt-1 max-w-xl leading-5">
            {t('ase.dinoSpawnControl.intro', 'Configure creature spawning, taming, breeding, damage multipliers, resistance, and NPC replacements')}
          </p>
        </div>

        {/* Statistics Cards Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 w-full lg:w-auto shrink-0">
          {[
            { label: t('ase.dinoSpawnControl.flags.total', 'Total'), count: stats.total, accent: 'text-[var(--text-primary)]' },
            { label: t('ase.dinoSpawnControl.flags.spawnable', 'Spawnable'), count: stats.spawnable, accent: 'text-[var(--success)]' },
            { label: t('ase.dinoSpawnControl.flags.tameable', 'Tameable'), count: stats.tameable, accent: 'text-[var(--accent)]' },
            { label: t('ase.dinoSpawnControl.flags.breedable', 'Breedable'), count: stats.breedable, accent: 'text-[var(--text-primary)]' },
            { label: t('ase.dinoSpawnControl.flags.replacements', 'Replacements'), count: stats.replacements, accent: stats.replacements > 0 ? 'text-[var(--game-accent-ink)]' : 'text-[var(--text-muted)]' },
          ].map(stat => (
            <div key={stat.label} className="px-3 py-2.5 rounded-[8px] border border-[var(--border)] bg-[var(--bg-deep)] flex flex-col items-center justify-center min-w-[84px]">
              <span className="text-xs text-[var(--text-muted)]">{stat.label}</span>
              <span className={cn('text-base font-mono font-medium mt-0.5 tabular-nums leading-none', stat.accent)}>
                {stat.count}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Tabs Navigation */}
      <div className="flex flex-wrap gap-1 bg-[var(--bg-deep)] p-1 rounded-[10px] border border-[var(--border)]">
        {[
          { id: 'spawn', label: t('ase.dinoSpawnControl.tabSpawn', 'Creature List') },
          { id: 'multipliers', label: t('ase.dinoSpawnControl.tabMultipliers', 'Spawn Multipliers') },
          { id: 'spawn_containers', label: t('ase.dinoSpawnControl.tabContainers', 'Spawn Containers') },
          { id: 'tamed_damage', label: t('ase.dinoSpawnControl.tabTamedDamage', 'Tamed Damage') },
          { id: 'tamed_resistance', label: t('ase.dinoSpawnControl.tabTamedResistance', 'Tamed Resistance') },
          { id: 'wild_damage', label: t('ase.dinoSpawnControl.tabWildDamage', 'Wild Damage') },
          { id: 'wild_resistance', label: t('ase.dinoSpawnControl.tabWildResistance', 'Wild Resistance') },
          { id: 'replacements', label: t('ase.dinoSpawnControl.tabReplacements', 'NPC Replacements') }
        ].map(tab => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id as TabType)}
            className={cn(
              'h-8 px-3 rounded-[6px] text-xs font-medium border transition-colors duration-150 ease-unslop cursor-pointer',
              activeTab === tab.id
                ? 'bg-[var(--game-accent-soft)] border-[var(--game-accent-border)] text-[var(--game-accent-ink)]'
                : 'bg-transparent border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Toolbar / Search bar / Advanced filters */}
      {activeTab !== 'spawn_containers' && (
        <div className="flex flex-col md:flex-row gap-3 justify-between items-stretch md:items-center bg-[var(--surface)] p-4 rounded-[12px] border border-[var(--border)]">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)] pointer-events-none" strokeWidth={1.5} />
            <input
              type="text"
              placeholder={t('ase.dinoSpawnControl.searchPlaceholder', 'Search creature name, class, or expansion')}
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className={cn(controlInputClass, 'pl-9')}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <select
                value={modFilter}
                onChange={e => setModFilter(e.target.value)}
                className="h-9 appearance-none bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] rounded-[8px] px-3 pr-8 text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:border-[var(--game-accent)] cursor-pointer"
              >
                <option value="All">{t('ase.dinoSpawnControl.allMods', 'All Mods/DLCs')}</option>
                <option value="Vanilla">{t('ase.dinoSpawnControl.vanilla', 'Vanilla (The Island)')}</option>
                <option value="DLC">{t('ase.dinoSpawnControl.dlcExpansions', 'DLC Expansions')}</option>
                <option value="Mods">{t('ase.dinoSpawnControl.customMods', 'Custom Mods')}</option>
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" strokeWidth={1.5} />
            </div>

            <div className="relative">
              <select
                value={typeFilter}
                onChange={e => setTypeFilter(e.target.value)}
                className="h-9 appearance-none bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] rounded-[8px] px-3 pr-8 text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:border-[var(--game-accent)] cursor-pointer"
              >
                <option value="All">{t('ase.dinoSpawnControl.allTypes', 'All Types')}</option>
                <option value="Flyer">{t('ase.dinoSpawnControl.flyers', 'Flyers')}</option>
                <option value="Water">{t('ase.dinoSpawnControl.waterCreatures', 'Water Creatures')}</option>
                <option value="Boss">{t('ase.dinoSpawnControl.bosses', 'Bosses')}</option>
                <option value="Tek">{t('ase.dinoSpawnControl.tekVariants', 'Tek Variants')}</option>
                <option value="Aberrant">{t('ase.dinoSpawnControl.aberrantVariants', 'Aberrant Variants')}</option>
                <option value="Corrupted">{t('ase.dinoSpawnControl.corruptedVariants', 'Corrupted Variants')}</option>
                <option value="X">{t('ase.dinoSpawnControl.xVariants', 'X Variants')}</option>
                <option value="R">{t('ase.dinoSpawnControl.rVariants', 'R Variants')}</option>
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" strokeWidth={1.5} />
            </div>

            <button
              type="button"
              onClick={() => setIsCustomModalOpen(true)}
              className="h-9 px-3 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] text-[var(--text-primary)] text-xs font-medium transition-colors duration-150 ease-unslop flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
              <span>Custom Mod Entry</span>
            </button>

            <button
              type="button"
              onClick={handleExportConfig}
              className="w-9 h-9 flex items-center justify-center bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors duration-150 ease-unslop cursor-pointer"
              title={t('ase.dinoSpawnControl.exportSettings', 'Export settings')}
              aria-label={t('ase.dinoSpawnControl.exportSettings', 'Export settings')}
            >
              <Download className="w-4 h-4" strokeWidth={1.5} />
            </button>

            <button
              type="button"
              onClick={() => setIsImportModalOpen(true)}
              className="w-9 h-9 flex items-center justify-center bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors duration-150 ease-unslop cursor-pointer"
              title={t('ase.dinoSpawnControl.importSettings', 'Import settings')}
              aria-label={t('ase.dinoSpawnControl.importSettings', 'Import settings')}
            >
              <Upload className="w-4 h-4" strokeWidth={1.5} />
            </button>

            <button
              type="button"
              onClick={handleResetFiltersAndSelections}
              className="h-9 px-3 bg-red-500/10 border border-red-500/25 text-[var(--danger)] hover:bg-red-500/20 rounded-[8px] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer"
            >
              {t('ase.dinoSpawnControl.reset', 'Reset')}
            </button>
          </div>
        </div>
      )}

      {/* Bulk actions floating bar */}
      {activeTab !== 'spawn_containers' && (selectedClasses.size > 0 || searchQuery) && (
        <div className="flex flex-wrap items-center justify-between gap-4 bg-[var(--bg-deep)] border border-[var(--border)] px-4 py-3 rounded-[10px]">
          <div className="text-xs text-[var(--text-secondary)] tabular-nums">
            {selectedClasses.size > 0 ? (
              <span>
                {t('ase.dinoSpawnControl.selectedPrefix', 'Selected')}{' '}
                <span className="font-mono font-medium text-[var(--text-primary)]">{selectedClasses.size}</span>{' '}
                {t('ase.dinoSpawnControl.creaturesSuffix', 'creatures')}
              </span>
            ) : (
              <span>
                {t('ase.dinoSpawnControl.allPrefix', 'All')}{' '}
                <span className="font-mono font-medium text-[var(--text-primary)]">{filteredCreatures.length}</span>{' '}
                {t('ase.dinoSpawnControl.filteredSuffix', 'filtered creatures')}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleBulkToggleSpawn(true)}
              className="h-8 px-3 bg-emerald-500/10 border border-emerald-500/25 hover:bg-emerald-500/20 text-[var(--success)] text-xs font-medium rounded-[6px] transition-colors duration-150 ease-unslop cursor-pointer"
            >
              {t('ase.dinoSpawnControl.enableSpawn', 'Enable Spawn')}
            </button>
            <button
              type="button"
              onClick={() => handleBulkToggleSpawn(false)}
              className="h-8 px-3 bg-red-500/10 border border-red-500/25 hover:bg-red-500/20 text-[var(--danger)] text-xs font-medium rounded-[6px] transition-colors duration-150 ease-unslop cursor-pointer"
            >
              {t('ase.dinoSpawnControl.disableSpawn', 'Disable Spawn')}
            </button>
            <button
              type="button"
              onClick={() => handleBulkToggleTame(true)}
              className="h-8 px-3 bg-[var(--accent-soft)] border border-[var(--accent)]/30 hover:opacity-90 text-[var(--accent)] text-xs font-medium rounded-[6px] transition-opacity duration-150 ease-unslop cursor-pointer"
            >
              {t('ase.dinoSpawnControl.enableTame', 'Enable Tame')}
            </button>
            <button
              type="button"
              onClick={() => handleBulkToggleTame(false)}
              className="h-8 px-3 bg-[var(--game-accent-soft)] border border-[var(--game-accent-border)] hover:opacity-90 text-[var(--game-accent-ink)] text-xs font-medium rounded-[6px] transition-opacity duration-150 ease-unslop cursor-pointer"
            >
              {t('ase.dinoSpawnControl.disableTame', 'Disable Tame')}
            </button>
            <button
              type="button"
              onClick={() => setSelectedClasses(new Set())}
              className="h-8 px-3 bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--border-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-medium rounded-[6px] transition-colors duration-150 ease-unslop cursor-pointer"
            >
              {t('ase.dinoSpawnControl.clearSelected', 'Clear Selected')}
            </button>
          </div>
        </div>
      )}

      {/* Main content grid */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-stretch">
        {activeTab === 'spawn_containers' ? (
          <div className="xl:col-span-2 flex flex-col bg-[var(--surface)] rounded-[12px] border border-[var(--border)] overflow-hidden min-h-[480px]">
            {/* Spawn Containers visual editor */}
            <div className="p-5 flex flex-col gap-6 text-left">
              <div className="bg-[var(--bg-deep)] rounded-[10px] border border-[var(--border)] p-4 flex flex-col gap-4">
                <h3 className="text-sm font-medium text-[var(--text-primary)]">
                  {editingContainerIndex !== null ? t('ase.dinoSpawnControl.editEntry', 'Edit Spawn Entry') : t('ase.dinoSpawnControl.addEntryTitle', 'Add Custom Spawn Entry')}
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Spawn Container Dropdown */}
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-medium text-[var(--text-secondary)]">{t('ase.dinoSpawnControl.spawnContainer', 'Spawn Container')}</label>
                    <select
                      value={containerClass}
                      onChange={e => setContainerClass(e.target.value)}
                      className={cn(controlInputClass, 'cursor-pointer')}
                    >
                      {SPAWN_CONTAINERS.map(opt => (
                        <option key={opt.value} value={opt.value} className="bg-[var(--bg-primary)] text-[var(--text-primary)]">
                          {t(`ase.dinoSpawnControl.containers.${opt.value}`, opt.label)}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Custom Container Class input if Custom selected */}
                  {containerClass === 'Custom' && (
                    <div className="flex flex-col gap-1.5">
                      <label className="text-xs font-medium text-[var(--text-secondary)]">{t('ase.dinoSpawnControl.customContainer', 'Custom Container Class String')}</label>
                      <input
                        type="text"
                        placeholder={t('ase.dinoSpawnControl.containerPlaceholder', 'e.g. DinoSpawnEntriesGrassland_C')}
                        value={customContainerClass}
                        onChange={e => setCustomContainerClass(e.target.value)}
                        className={cn(controlInputClass, 'font-mono')}
                      />
                    </div>
                  )}

                  {/* Config Action Add vs Override */}
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-medium text-[var(--text-secondary)]">{t('ase.dinoSpawnControl.actionType', 'Action Type')}</label>
                    <select
                      value={containerAction}
                      onChange={e => setContainerAction(e.target.value as 'add' | 'override')}
                      className={cn(controlInputClass, 'cursor-pointer')}
                    >
                      <option value="add" className="bg-[var(--bg-primary)] text-[var(--text-primary)]">{t('ase.dinoSpawnControl.addSpawns', 'Add Spawns (Append to existing)')}</option>
                      <option value="override" className="bg-[var(--bg-primary)] text-[var(--text-primary)]">{t('ase.dinoSpawnControl.overrideSpawns', 'Override Spawns (Replace container contents)')}</option>
                    </select>
                  </div>

                  {/* Creature Select */}
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-medium text-[var(--text-secondary)]">{t('ase.dinoSpawnControl.targetCreature', 'Target Creature')}</label>
                    <select
                      value={containerDinoClass}
                      onChange={e => {
                        setContainerDinoClass(e.target.value);
                        const cr = allCreatures.find(c => c.className === e.target.value);
                        if (cr) {
                          setContainerEntryName(cr.name.replace(/\s+/g, '') + 'Custom');
                        }
                      }}
                      className={cn(controlInputClass, 'cursor-pointer')}
                    >
                      {allCreatures.map(cr => (
                        <option key={cr.className} value={cr.className} className="bg-[var(--bg-primary)] text-[var(--text-primary)]">
                          {cr.name} ({cr.className})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Unique Entry Name */}
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-medium text-[var(--text-secondary)]">{t('ase.dinoSpawnControl.uniqueEntryName', 'Unique Entry Name')}</label>
                    <input
                      type="text"
                      placeholder={t('ase.dinoSpawnControl.entryPlaceholder', 'e.g. RaptorCustom')}
                      value={containerEntryName}
                      onChange={e => setContainerEntryName(e.target.value)}
                      className={controlInputClass}
                    />
                  </div>

                  {/* Entry Weight */}
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-medium text-[var(--text-secondary)] tabular-nums">
                      Entry Weight ({containerEntryWeight.toFixed(2)})
                    </label>
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        min="0.01"
                        max="10.0"
                        step="0.05"
                        value={containerEntryWeight}
                        onChange={e => setContainerEntryWeight(parseFloat(e.target.value))}
                        className="flex-1 accent-[var(--game-accent)] bg-[var(--border)] rounded-lg h-1.5 cursor-pointer"
                      />
                      <NumberInput
                        min={0.01}
                        value={containerEntryWeight}
                        onValueChange={setContainerEntryWeight}
                        className="w-16 h-8 bg-[var(--input-background)] border border-[var(--input-border)] text-center text-xs font-mono text-[var(--text-primary)] rounded-[6px] focus:border-[var(--game-accent)] focus:outline-none tabular-nums"
                      />
                    </div>
                  </div>

                  {/* Spawn Limit Percentage */}
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-medium text-[var(--text-secondary)] tabular-nums">
                      Spawn Limit ({containerMaxLimit.toFixed(2)} / {(containerMaxLimit * 100).toFixed(0)}%)
                    </label>
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        min="0.00"
                        max="1.0"
                        step="0.01"
                        value={containerMaxLimit}
                        onChange={e => setContainerMaxLimit(parseFloat(e.target.value))}
                        className="flex-1 accent-[var(--game-accent)] bg-[var(--border)] rounded-lg h-1.5 cursor-pointer"
                      />
                      <NumberInput
                        min={0}
                        max={1}
                        value={containerMaxLimit}
                        onValueChange={setContainerMaxLimit}
                        className="w-16 h-8 bg-[var(--input-background)] border border-[var(--input-border)] text-center text-xs font-mono text-[var(--text-primary)] rounded-[6px] focus:border-[var(--game-accent)] focus:outline-none tabular-nums"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex justify-end gap-2 mt-2 pt-3 border-t border-[var(--border)]">
                  {editingContainerIndex !== null && (
                    <button
                      type="button"
                      onClick={resetSpawnContainerForm}
                      className="h-9 px-3 bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--surface-hover)] rounded-[8px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer"
                    >
                      {t('ase.dinoSpawnControl.cancelEdit', 'Cancel Edit')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSaveSpawnContainer}
                    className="h-9 px-4 bg-[var(--game-accent)] hover:opacity-90 text-zinc-950 rounded-[8px] text-xs font-medium transition-opacity duration-150 ease-unslop cursor-pointer"
                  >
                    {editingContainerIndex !== null ? t('ase.dinoSpawnControl.updateEntry', 'Update Entry') : t('ase.dinoSpawnControl.addEntry', 'Add Entry')}
                  </button>
                </div>
              </div>

              {/* List of active entries */}
              <div className="flex flex-col gap-3">
                <h4 className="text-xs font-medium text-[var(--text-secondary)] tabular-nums">
                  {t('ase.dinoSpawnControl.activeRules', 'Active Spawn Container Rules')} ({addSpawnContainersList.length + overrideSpawnContainersList.length})
                </h4>

                {(addSpawnContainersList.length === 0 && overrideSpawnContainersList.length === 0) ? (
                  <div className="text-[var(--text-muted)] text-xs py-10 text-center bg-[var(--bg-deep)] rounded-[10px] border border-dashed border-[var(--border)]">
                    {t('ase.dinoSpawnControl.noRules', 'No custom spawn container overrides configured')}
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-[450px] overflow-y-auto pr-1 custom-scrollbar">
                    {addSpawnContainersList.map(item => renderContainerRuleCard('add', item))}
                    {overrideSpawnContainersList.map(item => renderContainerRuleCard('override', item))}
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="xl:col-span-2 flex flex-col bg-[var(--surface)] rounded-[12px] border border-[var(--border)] overflow-hidden min-h-[480px]">
            {/* Header Row */}
            <div className="grid grid-cols-12 gap-2 px-5 py-3 bg-[var(--bg-deep)] border-b border-[var(--border)] text-xs font-medium text-[var(--text-muted)] items-center select-none text-left">
              {activeTab === 'spawn' && (
                <div className="col-span-1 flex items-center justify-center">
                  <input
                    type="checkbox"
                    checked={filteredCreatures.length > 0 && filteredCreatures.every(c => selectedClasses.has(c.className))}
                    onChange={handleSelectAllFiltered}
                    className="w-3.5 h-3.5 accent-[var(--game-accent)] rounded border-[var(--input-border)] bg-[var(--input-background)] cursor-pointer"
                  />
                </div>
              )}
              <div className={cn(
                activeTab === 'spawn' ? 'col-span-3' :
                activeTab === 'multipliers' ? 'col-span-4' :
                'col-span-3'
              )}>{t('ase.dinoSpawnControl.creatureName', 'Creature Name')}</div>
              <div className="col-span-2">{t('ase.dinoSpawnControl.expansionMod', 'Expansion / Mod')}</div>

              {activeTab === 'spawn' && (
                <>
                  <div className="col-span-1 text-center">{t('ase.dinoSpawnControl.colSpawn', 'Spawn')}</div>
                  <div className="col-span-1 text-center">{t('ase.dinoSpawnControl.colTame', 'Tame')}</div>
                  <div className="col-span-1 text-center">{t('ase.dinoSpawnControl.colBreed', 'Breed')}</div>
                  <div className="col-span-3">{t('ase.dinoSpawnControl.replaceWith', 'Replace With')}</div>
                </>
              )}
              {activeTab === 'multipliers' && (
                <>
                  <div className="col-span-2 text-center">{t('ase.dinoSpawnControl.spawnWeight', 'Spawn Weight')}</div>
                  <div className="col-span-2 text-center">{t('ase.dinoSpawnControl.spawnLimitPct', 'Spawn Limit %')}</div>
                  <div className="col-span-2 text-center">{t('ase.dinoSpawnControl.colOverride', 'Override')}</div>
                </>
              )}
              {['tamed_damage', 'tamed_resistance', 'wild_damage', 'wild_resistance'].includes(activeTab) && (
                <div className="col-span-7 text-right pr-4">{t('ase.dinoSpawnControl.multiplierValue', 'Multiplier Value')}</div>
              )}
            </div>

            {/* Virtualized Rows Container */}
            <div
              ref={containerRef}
              onScroll={onScroll}
              className="flex-1 overflow-y-auto min-h-[350px] max-h-[500px] relative custom-scrollbar bg-[var(--bg-primary)]"
            >
              {filteredCreatures.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full min-h-[350px] text-[var(--text-muted)] gap-1.5">
                  <Info className="w-7 h-7 text-[var(--text-muted)]" strokeWidth={1.5} />
                  <span className="text-xs font-medium text-[var(--text-primary)]">{t('ase.dinoSpawnControl.noCreatures', 'No creatures found')}</span>
                  <span className="text-xs text-[var(--text-muted)]">{t('ase.dinoSpawnControl.adjustFilters', 'Adjust filters or search query')}</span>
                </div>
              ) : (
                <div style={{ height: totalHeight, width: '100%', position: 'relative' }}>
                  {visibleItems.map(({ item: c, style, index }) => {
                    const isSelected = selectedClasses.has(c.className);
                    return (
                      <div
                        key={c.className}
                        style={style}
                        onClick={() => setSelectedCreature(c)}
                        className={cn(
                          'grid grid-cols-12 gap-2 px-5 py-2 items-center border-b border-[var(--border)] hover:bg-[var(--surface-hover)] transition-colors duration-150 ease-unslop cursor-pointer',
                          index % 2 === 0 ? 'bg-transparent' : 'bg-[var(--surface)]/30',
                          selectedCreature?.className === c.className && 'bg-[var(--game-accent-soft)] border-l-2 border-l-[var(--game-accent)]'
                        )}
                      >
                        {/* Checkbox selector column */}
                        {activeTab === 'spawn' && (
                          <div className="col-span-1 flex items-center justify-center" onClick={e => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => handleRowSelect(c.className)}
                              className="w-3.5 h-3.5 accent-[var(--game-accent)] rounded border-[var(--input-border)] bg-[var(--input-background)] cursor-pointer"
                            />
                          </div>
                        )}

                        {/* Icon & Name */}
                        <div className={cn(
                          'flex items-center gap-3 text-left min-w-0',
                          activeTab === 'spawn' ? 'col-span-3' :
                          activeTab === 'multipliers' ? 'col-span-4' :
                          'col-span-3'
                        )}>
                          <div className="w-8 h-8 rounded-[6px] bg-[var(--bg-deep)] border border-[var(--border)] flex items-center justify-center text-xs font-mono font-medium text-[var(--text-secondary)] shrink-0 select-none uppercase">
                            {c.name.substring(0, 2)}
                          </div>
                          <div className="flex flex-col min-w-0">
                            <span className="text-xs font-medium text-[var(--text-primary)] truncate">{c.name}</span>
                            <span className="text-xs font-mono text-[var(--text-muted)] truncate" title={c.className}>{c.className}</span>
                          </div>
                        </div>

                        {/* Expansion Badge */}
                        <div className="col-span-2 text-left min-w-0">
                          <span className={cn(
                            'inline-block truncate max-w-full px-2 py-0.5 rounded-[4px] text-xs font-medium border',
                            c.expansion === 'Custom Mod' || c.expansion === 'Custom Added'
                              ? 'bg-[var(--game-accent-soft)] text-[var(--game-accent-ink)] border-[var(--game-accent-border)]'
                              : 'bg-[var(--bg-deep)] text-[var(--text-secondary)] border-[var(--border)]'
                          )}>
                            {c.expansion.replace('Genesis ', 'Gen ')}
                          </span>
                        </div>

                        {/* SPAWN TAB COLUMNS */}
                        {activeTab === 'spawn' && (
                          <>
                            <div className="col-span-1 flex justify-center" onClick={e => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={!excludedSpawns.has(cleanClassName(c.className))}
                                onChange={e => toggleSpawnable(c.className, e.target.checked)}
                                className="w-3.5 h-3.5 accent-emerald-500 rounded border-[var(--input-border)] bg-[var(--input-background)] cursor-pointer"
                              />
                            </div>
                            <div className="col-span-1 flex justify-center" onClick={e => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={!preventedTaming.has(cleanClassName(c.className))}
                                onChange={e => toggleTameable(c.className, e.target.checked)}
                                className="w-3.5 h-3.5 accent-[var(--accent)] rounded border-[var(--input-border)] bg-[var(--input-background)] cursor-pointer"
                              />
                            </div>
                            <div className="col-span-1 flex justify-center">
                              <span className={cn('text-xs font-mono', c.breedable ? 'text-[var(--game-accent-ink)] font-medium' : 'text-[var(--text-muted)]')}>
                                {c.breedable ? 'Yes' : 'No'}
                              </span>
                            </div>
                            <div className="col-span-3 flex items-center pr-2" onClick={e => e.stopPropagation()}>
                              <select
                                value={activeReplacementsMap.get(c.className) || '__none__'}
                                onChange={e => setReplacement(c.className, e.target.value)}
                                className="w-full h-8 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[6px] px-2 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--game-accent)] cursor-pointer"
                              >
                                <option value="__none__" className="bg-[var(--bg-primary)]">{t('ase.dinoSpawnControl.noReplacement', 'No Replacement')}</option>
                                <option value="__disabled__" className="bg-[var(--bg-primary)]">{t('ase.dinoSpawnControl.disabledRemove', 'Disabled (Remove Spawns)')}</option>
                                {allCreatures
                                  .filter(other => other.className !== c.className)
                                  .map(other => (
                                    <option key={other.className} value={other.className} className="bg-[var(--bg-primary)]">
                                      Replace with {other.name}
                                    </option>
                                  ))}
                              </select>
                            </div>
                          </>
                        )}

                        {/* MULTIPLIERS TAB COLUMNS */}
                        {activeTab === 'multipliers' && (
                          <>
                            <div className="col-span-2 flex items-center gap-1.5 px-1 justify-center">
                              <NumberInput
                                value={spawnMultipliersMap.get(c.tag)?.weight ?? 1.0}
                                onValueChange={weightVal => {
                                  const parsedObj = spawnMultipliersMap.get(c.tag) || { tag: c.tag, weight: 1.0, limit: 1.0, override: false };
                                  setSpawnWeightOverride(c.tag, weightVal, parsedObj.limit, parsedObj.override);
                                }}
                                className="w-16 h-8 bg-[var(--input-background)] border border-[var(--input-border)] text-center text-xs font-mono text-[var(--text-primary)] rounded-[6px] tabular-nums"
                              />
                            </div>

                            <div className="col-span-2 flex items-center gap-1.5 px-1 justify-center">
                              <NumberInput
                                value={spawnMultipliersMap.get(c.tag)?.limit ?? 1.0}
                                onValueChange={limitVal => {
                                  const parsedObj = spawnMultipliersMap.get(c.tag) || { tag: c.tag, weight: 1.0, limit: 1.0, override: false };
                                  setSpawnWeightOverride(c.tag, parsedObj.weight, limitVal, parsedObj.override);
                                }}
                                className="w-16 h-8 bg-[var(--input-background)] border border-[var(--input-border)] text-center text-xs font-mono text-[var(--text-primary)] rounded-[6px] tabular-nums"
                              />
                            </div>

                            <div className="col-span-2 flex items-center justify-center">
                              <input
                                type="checkbox"
                                checked={spawnMultipliersMap.get(c.tag)?.override ?? false}
                                onChange={e => {
                                  const overrideVal = e.target.checked;
                                  const parsedObj = spawnMultipliersMap.get(c.tag) || { tag: c.tag, weight: 1.0, limit: 1.0, override: false };
                                  setSpawnWeightOverride(c.tag, parsedObj.weight, parsedObj.limit, overrideVal);
                                }}
                                className="w-4 h-4 accent-[var(--game-accent)] rounded border-[var(--input-border)] bg-[var(--input-background)] cursor-pointer"
                              />
                            </div>
                          </>
                        )}

                        {/* DAMAGE/RESISTANCE TABS COLUMNS */}
                        {['tamed_damage', 'tamed_resistance', 'wild_damage', 'wild_resistance'].includes(activeTab) && (
                          (() => {
                            const configKey =
                              activeTab === 'tamed_damage' ? 'tamedDinoClassDamageMultipliers' :
                              activeTab === 'tamed_resistance' ? 'tamedDinoClassResistanceMultipliers' :
                              activeTab === 'wild_damage' ? 'dinoClassDamageMultipliers' :
                              'dinoClassResistanceMultipliers';

                            const targetMap =
                              activeTab === 'tamed_damage' ? tamedDamageMap :
                              activeTab === 'tamed_resistance' ? tamedResistanceMap :
                              activeTab === 'wild_damage' ? wildDamageMap :
                              wildResistanceMap;

                            const val = targetMap.get(c.className) ?? 1.0;

                            return (
                              <div className="col-span-7 flex items-center justify-end gap-3 pr-2">
                                <input
                                  type="range"
                                  min="0.0"
                                  max="5.0"
                                  step="0.05"
                                  value={val}
                                  onChange={e => setClassMultiplierValue(c.className, parseFloat(e.target.value), configKey)}
                                  className="w-28 accent-[var(--game-accent)] bg-[var(--border)] rounded-lg h-1.5 cursor-pointer"
                                />
                                <NumberInput
                                  min={0}
                                  value={val}
                                  onValueChange={n => setClassMultiplierValue(c.className, n, configKey)}
                                  className="w-16 h-8 bg-[var(--input-background)] border border-[var(--input-border)] text-center text-xs font-mono text-[var(--text-primary)] rounded-[6px] focus:border-[var(--game-accent)] focus:outline-none tabular-nums"
                                />
                                <button
                                  type="button"
                                  disabled={val === 1.0}
                                  onClick={() => setClassMultiplierValue(c.className, 1.0, configKey)}
                                  className="text-xs text-[var(--text-muted)] hover:text-[var(--danger)] font-medium disabled:opacity-35 px-1 cursor-pointer disabled:cursor-not-allowed"
                                >
                                  {t('ase.dinoSpawnControl.reset', 'Reset')}
                                </button>
                              </div>
                            );
                          })()
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Footer of Table */}
            <div className="px-5 py-3 bg-[var(--bg-deep)] border-t border-[var(--border)] flex justify-between items-center text-xs text-[var(--text-muted)] select-none tabular-nums">
              <div>
                {t('ase.dinoSpawnControl.showingOf', { defaultValue: 'Showing {{shown}} of {{total}} Creatures', shown: filteredCreatures.length, total: allCreatures.length })}
              </div>
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span>{t('ase.dinoSpawnControl.dinoConfigsActive', 'Dino configs active')}</span>
              </div>
            </div>
          </div>
        )}

        {/* Side Panels: Info & Replacement Details */}
        <div className="xl:col-span-1 flex flex-col gap-6">
          {activeTab === 'spawn_containers' ? (
            <div className="bg-[var(--surface)] rounded-[12px] border border-[var(--border)] p-5 flex flex-col gap-4 text-left">
              <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center justify-between pb-3 border-b border-[var(--border)]">
                <span>{t('ase.dinoSpawnControl.containersHelp', 'Spawn Containers Help')}</span>
                <span className="text-xs font-mono bg-[var(--game-accent-soft)] text-[var(--game-accent-ink)] border border-[var(--game-accent-border)] px-2 py-0.5 rounded-[4px]">
                  {t('ase.dinoSpawnControl.guides', 'Guide')}
                </span>
              </h3>
              <div className="text-xs text-[var(--text-secondary)] space-y-3 leading-5">
                <p>
                  <code className="font-mono text-[var(--text-primary)]">ConfigAddNPCSpawnEntriesContainer</code>{' '}
                  {t('ase.dinoSpawnControl.helpAdd', 'appends new spawn rules to existing container entries.')}
                </p>
                <p>
                  <code className="font-mono text-[var(--text-primary)]">ConfigOverrideNPCSpawnEntriesContainer</code>{' '}
                  {t('ase.dinoSpawnControl.helpOverride', 'replaces existing spawn container entries with custom rules.')}
                </p>
                <p>
                  <span className="font-medium text-[var(--text-primary)]">{t('ase.dinoSpawnControl.entryWeight', 'Entry Weight')}</span>{' '}
                  {t('ase.dinoSpawnControl.helpWeight', 'controls how frequently the creature spawns relative to other container entries.')}
                </p>
                <p>
                  <span className="font-medium text-[var(--text-primary)]">{t('ase.dinoSpawnControl.spawnLimit', 'Spawn Limit')}</span>{' '}
                  {t('ase.dinoSpawnControl.helpLimit', 'caps the maximum percentage share of total spawns (e.g. 0.10 = 10% cap).')}
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Replacement Rules Summary Panel */}
              <div className="bg-[var(--surface)] rounded-[12px] border border-[var(--border)] p-5 flex flex-col gap-4 text-left">
                <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center justify-between pb-3 border-b border-[var(--border)] tabular-nums">
                  <span>Active Replacements ({activeReplacementsMap.size})</span>
                  <span className="text-xs font-mono bg-[var(--bg-deep)] text-[var(--text-secondary)] border border-[var(--border)] px-2 py-0.5 rounded-[4px]">
                    Game.ini
                  </span>
                </h3>

                {activeReplacementsMap.size === 0 ? (
                  <div className="text-[var(--text-muted)] text-xs py-6 text-center">
                    {t('ase.dinoSpawnControl.noActiveReplacements', 'No active replacements or overrides configured')}
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-[250px] overflow-y-auto pr-1 custom-scrollbar">
                    {Array.from(activeReplacementsMap.entries()).map(([fromClass, toClass]) => {
                      const fromDino = allCreatures.find(cr => cr.className === fromClass);
                      const toDino = allCreatures.find(cr => cr.className === toClass);

                      return (
                        <div key={fromClass} className="flex items-center justify-between p-3 rounded-[8px] bg-[var(--bg-deep)] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors duration-150 ease-unslop gap-2">
                          <div className="flex flex-col min-w-0">
                            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                              <span className="truncate max-w-[100px] text-[var(--game-accent-ink)]">{fromDino?.name || fromClass.replace(/_Character_BP_C$/i, '')}</span>
                              <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                              <span className="truncate max-w-[100px] text-[var(--text-primary)]">
                                {(toClass === 'Disabled' || toClass === '')
                                  ? <span className="text-[var(--danger)] font-medium">{t('ase.dinoSpawnControl.disabled', 'Disabled')}</span>
                                  : (toDino?.name || toClass.replace(/_Character_BP_C$/i, ''))}
                              </span>
                            </div>
                            <span className="text-xs font-mono text-[var(--text-muted)] truncate mt-0.5">{fromClass}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setReplacement(fromClass, '')}
                            className="w-7 h-7 flex items-center justify-center rounded-[6px] bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-[var(--danger)] transition-colors duration-150 ease-unslop cursor-pointer shrink-0"
                            title={t('ase.dinoSpawnControl.removeReplacement', 'Remove replacement override')}
                            aria-label={t('ase.dinoSpawnControl.removeReplacement', 'Remove replacement override')}
                          >
                            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Creature Info Detail Panel */}
              {selectedCreature ? (
                <div className="bg-[var(--surface)] rounded-[12px] border border-[var(--game-accent-border)] p-5 flex flex-col gap-4 text-left">
                  <div className="flex items-start justify-between pb-3 border-b border-[var(--border)] gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-medium text-[var(--text-primary)] truncate">
                        {selectedCreature.name}
                      </h3>
                      <span className="text-xs font-mono text-[var(--text-muted)] block mt-0.5 truncate">{selectedCreature.className}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedCreature(null)}
                      className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-[6px] transition-colors duration-150 ease-unslop cursor-pointer shrink-0"
                      aria-label="Close details"
                    >
                      <X className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                  </div>

                  {/* Stats & Properties */}
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="p-2.5 rounded-[8px] bg-[var(--bg-deep)] border border-[var(--border)]">
                      <span className="text-xs text-[var(--text-muted)] block mb-0.5">{t('ase.dinoSpawnControl.expansion', 'Expansion')}</span>
                      <span className="font-medium text-[var(--text-primary)]">{selectedCreature.expansion}</span>
                    </div>
                    <div className="p-2.5 rounded-[8px] bg-[var(--bg-deep)] border border-[var(--border)]">
                      <span className="text-xs text-[var(--text-muted)] block mb-0.5">{t('ase.dinoSpawnControl.dinoTag', 'Dino Tag')}</span>
                      <span className="font-medium text-[var(--text-primary)] font-mono truncate block">{selectedCreature.tag}</span>
                    </div>
                    <div className="p-2.5 rounded-[8px] bg-[var(--bg-deep)] border border-[var(--border)]">
                      <span className="text-xs text-[var(--text-muted)] block mb-0.5">{t('ase.dinoSpawnControl.dietLabel', 'Diet')}</span>
                      <span className="font-medium text-[var(--text-primary)]">{t(`ase.dinoSpawnControl.diet.${selectedCreature.diet || 'Omnivore'}`, selectedCreature.diet || 'Omnivore')}</span>
                    </div>
                    <div className="p-2.5 rounded-[8px] bg-[var(--bg-deep)] border border-[var(--border)]">
                      <span className="text-xs text-[var(--text-muted)] block mb-0.5">{t('ase.dinoSpawnControl.aggressionLabel', 'Aggression')}</span>
                      <span className="font-medium text-[var(--text-primary)]">{t(`ase.dinoSpawnControl.aggression.${selectedCreature.aggression || 'Neutral'}`, selectedCreature.aggression || 'Neutral')}</span>
                    </div>
                  </div>

                  {/* Behavior Flags List */}
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { label: t('ase.dinoSpawnControl.flags.flyer', 'Flyer'), active: selectedCreature.isFlyer },
                      { label: t('ase.dinoSpawnControl.flags.water', 'Water'), active: selectedCreature.isWater },
                      { label: t('ase.dinoSpawnControl.flags.boss', 'Boss'), active: selectedCreature.isBoss },
                      { label: t('ase.dinoSpawnControl.flags.tek', 'Tek Variant'), active: selectedCreature.isTek },
                      { label: t('ase.dinoSpawnControl.flags.aberrant', 'Aberrant'), active: selectedCreature.isAberrant },
                      { label: t('ase.dinoSpawnControl.flags.corrupted', 'Corrupted'), active: selectedCreature.isCorrupted },
                      { label: t('ase.dinoSpawnControl.flags.xVariant', 'X-Variant'), active: selectedCreature.isXVariant },
                      { label: t('ase.dinoSpawnControl.flags.rVariant', 'R-Variant'), active: selectedCreature.isRVariant },
                      { label: t('ase.dinoSpawnControl.flags.breedable', 'Breedable'), active: selectedCreature.breedable }
                    ]
                      .filter(f => f.active)
                      .map(f => (
                        <span key={f.label} className="px-2 py-0.5 rounded-[4px] bg-[var(--game-accent-soft)] border border-[var(--game-accent-border)] text-xs font-medium text-[var(--game-accent-ink)]">
                          {f.label}
                        </span>
                      ))}
                  </div>

                  {/* Spawn Multiplier Override Status */}
                  <div className="text-xs text-[var(--text-secondary)] bg-[var(--bg-deep)] p-3 rounded-[8px] border border-[var(--border)] flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-[var(--text-muted)]">{t('ase.dinoSpawnControl.activeOverrides', 'Active Overrides')}</span>
                    <div className="flex justify-between items-center text-xs">
                      <span>{t('ase.dinoSpawnControl.excludedFromSpawning', 'Excluded from spawning').replace(/:$/, '')}</span>
                      <span className={cn('font-medium', excludedSpawns.has(selectedCreature.className) ? 'text-[var(--danger)]' : 'text-[var(--success)]')}>
                        {excludedSpawns.has(selectedCreature.className) ? t('ase.dinoSpawnControl.yes', 'Yes') : t('ase.dinoSpawnControl.no', 'No')}
                      </span>
                    </div>
                    <div className="flex justify-between items-center text-xs">
                      <span>{t('ase.dinoSpawnControl.tamingDisabled', 'Taming disabled').replace(/:$/, '')}</span>
                      <span className={cn('font-medium', preventedTaming.has(selectedCreature.className) ? 'text-[var(--danger)]' : 'text-[var(--success)]')}>
                        {preventedTaming.has(selectedCreature.className) ? t('ase.dinoSpawnControl.yes', 'Yes') : t('ase.dinoSpawnControl.no', 'No')}
                      </span>
                    </div>
                    <div className="flex justify-between items-center text-xs">
                      <span>{t('ase.dinoSpawnControl.customSpawnMult', 'Custom spawn multiplier').replace(/:$/, '')}</span>
                      <span className={cn('font-medium', spawnMultipliersMap.has(selectedCreature.tag) ? 'text-[var(--game-accent-ink)]' : 'text-[var(--text-muted)]')}>
                        {spawnMultipliersMap.has(selectedCreature.tag) ? t('ase.dinoSpawnControl.yes', 'Yes') : t('ase.dinoSpawnControl.noDefault', 'No (Default)')}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="bg-[var(--surface)]/40 rounded-[12px] border border-dashed border-[var(--border)] p-6 flex flex-col items-center justify-center text-center gap-2 h-[220px]">
                  <Info className="w-6 h-6 text-[var(--text-muted)]" strokeWidth={1.5} />
                  <div className="text-xs font-medium text-[var(--text-primary)]">{t('ase.dinoSpawnControl.selectCreature', 'Select a creature')}</div>
                  <p className="text-xs text-[var(--text-muted)] max-w-[220px] leading-5">
                    {t('ase.dinoSpawnControl.selectCreatureDesc', 'Click a creature row to inspect class tags, variants, and override status')}
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Custom Creature Creation Modal */}
      {isCustomModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75"
        >
          <div className="bg-[var(--bg-primary)] border border-[var(--border)] rounded-[16px] w-full max-w-md p-6 flex flex-col gap-4 text-left shadow-[0_16px_48px_rgba(0,0,0,0.45)]">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <h3 className="text-base font-medium text-[var(--text-primary)]">{t('ase.dinoSpawnControl.addModded', 'Add Custom Modded Creature')}</h3>
              <button
                type="button"
                onClick={() => setIsCustomModalOpen(false)}
                className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-[6px] hover:bg-[var(--surface-hover)] cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>

            <div className="flex flex-col gap-3.5">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-[var(--text-secondary)]">{t('ase.dinoSpawnControl.creatureName', 'Creature Name')}</label>
                <input
                  type="text"
                  placeholder={t('ase.dinoSpawnControl.namePlaceholder', 'e.g. Modded Raptor')}
                  value={newCustomName}
                  onChange={e => setNewCustomName(e.target.value)}
                  className={controlInputClass}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-[var(--text-secondary)]">{t('ase.dinoSpawnControl.blueprintClass', 'Blueprint Class Name')}</label>
                <input
                  type="text"
                  placeholder={t('ase.dinoSpawnControl.classPlaceholder', 'e.g. CustomRaptor_Character_BP_C')}
                  value={newCustomClass}
                  onChange={e => setNewCustomClass(e.target.value)}
                  className={cn(controlInputClass, 'font-mono')}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-[var(--text-secondary)]">{t('ase.dinoSpawnControl.dinoNameTag', 'Dino Name Tag (Optional)')}</label>
                <input
                  type="text"
                  placeholder={t('ase.dinoSpawnControl.tagPlaceholder', 'e.g. CustomRaptor')}
                  value={newCustomTag}
                  onChange={e => setNewCustomTag(e.target.value)}
                  className={cn(controlInputClass, 'font-mono')}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-[var(--text-secondary)]">{t('ase.dinoSpawnControl.modSource', 'Mod Source Name')}</label>
                <input
                  type="text"
                  placeholder={t('ase.dinoSpawnControl.modPlaceholder', 'e.g. Primal Fear')}
                  value={newCustomMod}
                  onChange={e => setNewCustomMod(e.target.value)}
                  className={controlInputClass}
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 mt-2 pt-3 border-t border-[var(--border)]">
              <button
                type="button"
                onClick={() => setIsCustomModalOpen(false)}
                className="h-9 px-3 bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--surface-hover)] rounded-[8px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer"
              >
                {t('common.cancel', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={handleAddCustomCreature}
                className="h-9 px-4 bg-[var(--game-accent)] hover:opacity-90 text-zinc-950 rounded-[8px] text-xs font-medium transition-opacity duration-150 ease-unslop cursor-pointer"
              >
                {t('ase.dinoSpawnControl.addCreature', 'Add Creature')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Import Config Modal */}
      {isImportModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75"
        >
          <div className="bg-[var(--bg-primary)] border border-[var(--border)] rounded-[16px] w-full max-w-lg p-6 flex flex-col gap-4 text-left shadow-[0_16px_48px_rgba(0,0,0,0.45)]">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <h3 className="text-base font-medium text-[var(--text-primary)]">{t('ase.dinoSpawnControl.importTitle', 'Import Creature Configs')}</h3>
              <button
                type="button"
                onClick={() => setIsImportModalOpen(false)}
                className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-[6px] hover:bg-[var(--surface-hover)] cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-xs font-medium text-[var(--text-secondary)]">{t('ase.dinoSpawnControl.pasteJson', 'Paste JSON Configuration')}</label>
              <textarea
                rows={10}
                placeholder='{ "excludeDinoClasses": [...], "preventDinoTameClassNames": [...] }'
                value={importString}
                onChange={e => setImportString(e.target.value)}
                className="w-full bg-[var(--input-background)] border border-[var(--input-border)] focus:border-[var(--game-accent)] rounded-[8px] p-3 text-xs font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none resize-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[var(--border)]">
              <button
                type="button"
                onClick={() => setIsImportModalOpen(false)}
                className="h-9 px-3 bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--surface-hover)] rounded-[8px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer"
              >
                {t('common.cancel', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={handleImportConfig}
                className="h-9 px-4 bg-[var(--game-accent)] hover:opacity-90 text-zinc-950 rounded-[8px] text-xs font-medium transition-opacity duration-150 ease-unslop cursor-pointer"
              >
                {t('ase.dinoSpawnControl.import', 'Import')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
