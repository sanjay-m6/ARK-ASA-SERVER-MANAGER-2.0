import React, { useState, useEffect, useMemo, memo, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from 'i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { Save, RotateCcw, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, Check, CheckSquare, Settings2, Users, Flame, Hammer, MonitorPlay, Search, Shield, Globe, Cpu, Map, Compass, Download, FileText, Database, Loader2, Sliders, AlertTriangle, X, ExternalLink, Copy, GraduationCap, BarChart3, RefreshCw, TerminalSquare, Lock, Unlock, Pencil, Info } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { motion, AnimatePresence } from 'framer-motion';

const UNSLOP_EASE = [0.22, 1, 0.36, 1] as const;
import { useAseServerStore } from '../stores/aseServerStore';
import { readAseConfig, writeAseConfig, updateAseServer, getAseLaunchArguments, syncAseServerFromIni, getAseConfigDiagnostics, readAseIniRaw, writeAseIniRaw, validateAseConfig } from '../utils/aseCommands';
import { AseGameConfig, AseDiagnostics, ValidationResult } from '../types/ase.types';
import { EngramOverridesEditor } from '../../components/config/EngramOverridesEditor';
import { CraftingCostEditor } from '../../components/config/CraftingCostEditor';
import { PresetSelector } from '../../components/config/PresetSelector';
import { ArrayEditor } from '../../components/config/ArrayEditor';
import { LootCrateEditor } from '../../components/config/LootCrateEditor';
import { DinoSpawnEditor } from '../../components/config/DinoSpawnEditor';
import { ConfigPreset, saveCustomPreset } from '../../data/presets';
import { AseStatMultiplierEditor } from '../components/config/AseStatMultiplierEditor';
import { AseLevelGenerator } from '../components/config/AseLevelGenerator';
import ASEEnvironmentManager from './ASEEnvironmentManager';
import { ASEDinoSpawnControl } from '../components/config/ASEDinoSpawnControl';
import { CodeEditor } from '../../components/ui/CodeEditor';
import { cn } from '../../utils/helpers';
import aseLogo from '../../assets/ase-icon.png';
import { ASE_MAPS } from '../data/aseMaps';
import { getModdedMapByMapArg, buildLaunchArgs } from '../../data/moddedMapRegistry';
import { NumberInput } from '../../components/ui/NumberInput';

const MANUAL_KEYS = [
  'sessionName', 'serverPassword', 'serverAdminPassword', 'SpectatorPassword',
  'maxPlayers', 'rconPort', 'RCONServerLogBuffer', 'autoSavePeriodMinutes',
  'backupQuantity', 'newSaveGameFormat', 'useStore', 'backupTransferPlayerDatas',
  'motd', 'motdDuration', 'motdInterval', 'motdIntervalEnabled',
  'enableExtinctionEvent', 'extinctionEventTimeInterval'
];

const defaultConfig: AseGameConfig = {
  // Identity
  sessionName: 'My ASE Server', serverPassword: '', serverAdminPassword: 'admin123', maxPlayers: 70, RCONServerLogBuffer: 600, enableExclusiveJoin: false,
  // Difficulty
  difficultyOffset: 1.0, overrideOfficialDifficulty: 5.0, MaxDifficulty: false,
  // Core Rates
  xpMultiplier: 1.0, tamingSpeedMultiplier: 1.0, harvestAmountMultiplier: 1.0, harvestHealthMultiplier: 1.0,
  resourcesRespawnPeriodMultiplier: 1.0, itemStackSizeMultiplier: 1.0,
  // Player Stats
  playerCharacterFoodDrainMultiplier: 1.0, playerCharacterWaterDrainMultiplier: 1.0, playerCharacterStaminaDrainMultiplier: 1.0,
  playerCharacterHealthRecoveryMultiplier: 1.0, playerDamageMultiplier: 1.0, playerResistanceMultiplier: 1.0,
  // Dino Stats
  dinoCharacterFoodDrainMultiplier: 1.0, dinoCharacterHealthRecoveryMultiplier: 1.0, dinoCharacterStaminaDrainMultiplier: 1.0, dinoDamageMultiplier: 1.0,
  dinoResistanceMultiplier: 1.0, maxTamedDinos: 5000, dinoCountMultiplier: 1.0, wildDinoTorporDrainMultiplier: 1.0,
  tamedDinoTorporDrainMultiplier: 1.0, passiveTameIntervalMultiplier: 1.0, useSingleplayerSettings: false,
  disableDinoBreeding: false, allowUnclaimDinos: false, useDinoLevelUpAnimations: true, maxPersonalTamedDinos: 40,
  personalTamedDinosSaddleStructureCost: 0.0,
  tamedDinoDamageMultiplier: 1.0,
  tamedDinoResistanceMultiplier: 1.0,
  bUseTameLimitForStructuresOnly: false,
  bAllowRaidDinoFeeding: false,
  raidDinoCharacterFoodDrainMultiplier: 1.0,
  forceAllowCaveFlyers: false,
  bForceCanRideFliers: true,
  preventDinoMateBoost: false,
  disableDinoDecayPve: false,
  allowDinoLevelUpAnimation: true,
  bAllowFlyingStaminaRecovery: false,
  bAllowMultipleAttachedC4: false,
  disableDinoDecayPvp: false,
  bAllowFlyerSpeedLeveling: false,
  bAllowUnclaimDinos: true,
  bDisableDinoRiding: false,
  bDisableDinoTaming: false,
  bDisableDinoBreeding: false,
  dinoSpawnWeightMultipliers: [],
  dinoClassDamageMultipliers: [],
  dinoClassResistanceMultipliers: [],
  tamedDinoClassDamageMultipliers: [],
  tamedDinoClassResistanceMultipliers: [],
  npcReplacements: [],
  preventDinoTameClassNames: [],
  excludeDinoClasses: [],
  configAddNpcSpawnEntriesContainer: [],
  configSubtractNpcSpawnEntriesContainer: [],
  configOverrideNpcSpawnEntriesContainer: [],
  // Breeding
  eggHatchSpeedMultiplier: 1.0, babyMatureSpeedMultiplier: 1.0, babyCuddleIntervalMultiplier: 1.0,
  babyImprintAmountMultiplier: 1.0, matingIntervalMultiplier: 1.0, babyFoodConsumptionSpeedMultiplier: 1.0,
  babyCuddleGracePeriodMultiplier: 1.0, babyCuddleLoseImprintQualitySpeedMultiplier: 1.0, mutagenLevelBoost: 5,
  mutagenLevelBoostBred: 1, maxImprintLimit: 1.0,
  // Structures
  theMaxStructuresInRange: 10500, structureDamageMultiplier: 1.0, structureResistanceMultiplier: 1.0,
  perPlatformMaxStructuresMultiplier: 1.0, autoDestroyDecayedDinos: false, disableStructureDecayPve: false,
  pveAllowStructuresAtSupplyDrops: false, forceAllStructureLocking: false, autoDestroyOldStructuresMultiplier: 0.0,
  structurePickupTimeAfterPlacement: 30.0, structurePickupHoldDuration: 0.5, allowIntegratedSpinetAttachment: true,
  ignoreLimitMaxStructuresInRangeTypeFlag: false, ignoreStructuresPreventionVolumes: false, bDisableStructurePlacementCollision: false,
  // PvP Rules
  serverPve: false, allowCaveBuildingPvp: false, disableRailgunPvp: false, enablePvpGamma: false,
  pvpStructureDecay: false, pvpDinoDecay: false, globalPoweredBatteryDurabilityDecreasePerSecond: 4.0,
  PreventOfflinePvP: false, PreventOfflinePvPInterval: 900,
  // Player Rules
  allowThirdPersonPlayer: true, serverCrosshair: true, showMapPlayerLocation: true, allowFlyerCarryPve: false,
  disableWeatherFog: false, allowAnyoneBabyImprintCuddle: false, allowHitMarkers: true, enableExtraStructurePreventionVolumes: false,
  showFloatingDamageText: false, forceFlyerexplosives: false, bUseCorpseLocator: true, bShowStatusTypes: true,
  bAllowUnlimitedRespecs: false,
  // Tribe Settings
  preventTribeAlliances: false, allowTribeAlliance: true, allowTribeWarfare: false, maxTribeLogs: 100, maxNumberOfPlayersInTribe: 0,
  // Tribute / Transfer
  maxTributeDinos: 20, maxTributeItems: 50, noTributeDownloads: false, preventDownloadSurvivors: false,
  preventDownloadItems: false, preventDownloadDinos: false, preventUploadSurvivors: false, preventUploadItems: false,
  preventUploadDinos: false, disableCustomFoldersInTributeInventories: false, crossarkAllowForeignDinoDownloads: true,
  // Environment
  dayCycleSpeedScale: 1.0, dayTimeSpeedScale: 1.0, nightTimeSpeedScale: 1.0, spoilingTimeMultiplier: 1.0,
  itemDecompositionTimeMultiplier: 1.0, corpseDecompositionTimeMultiplier: 1.0, cropGrowthSpeedMultiplier: 1.0,
  cropDecaySpeedMultiplier: 1.0, layEggIntervalMultiplier: 1.0, poopIntervalMultiplier: 1.0, hairGrowthSpeedMultiplier: 1.0,
  customRecipeEffectivenessMultiplier: 1.0, customRecipeSkillMultiplier: 1.0, fishingLootQualityMultiplier: 1.0,
  supplyCrateLootQualityMultiplier: 1.0, globalSpoilingTimeMultiplier: 1.0,
  globalItemDecompositionTimeMultiplier: 1.0,
  globalCorpseDecompositionTimeMultiplier: 1.0,
  killXpMultiplier: 1.0, harvestXpMultiplier: 1.0, craftXpMultiplier: 1.0,
  genericXpMultiplier: 1.0, specialXpMultiplier: 1.0,
  // Hexagons
  maxHexagonsPerCharacter: 2000000.0, hexagonRewardMultiplier: 1.0,
  // Engrams
  autoUnlockAllEngrams: false, onlyAllowSpecifiedEngrams: false, overrideNamedEngramEntries: '', configOverrideItemCraftingCosts: '',
  // Network / Admin
  rconEnabled: true, rconPort: 27020, battleEyeEnforcer: true, enableCreativeMode: false, serverForceNoHud: false,
  kickIdlePlayerPeriod: 3600.0, destroyTamesOverLevelClamp: 0, SpectatorPassword: '',
  // Mods & MOTD & Auto-save
  activeMods: '', motd: '', motdDuration: 20, autoSavePeriodMinutes: 15.0,
  backupQuantity: 20,
  newSaveGameFormat: false,
  useStore: false,
  backupTransferPlayerDatas: false,
  motdIntervalEnabled: false,
  motdInterval: 60,
  enableExtinctionEvent: false,
  extinctionEventTimeInterval: 30,
  preventSpawnAnimations: false,
  // Events
  activeEvent: '', eventColorsChanceOverride: 0.0,
  // Administration
  badWordFilter: '', adminList: '', customDynamicConfigUrl: '', customLiveTuningUrl: '', useSecureSpawnRules: false,
  useItemDupeCheck: false, secureSendArkPayload: false, culture: '',
  // Launcher
  launcherArgs: '', useAllAvailableCores: true, useLowMemory: false, noBattleEye: false, enableAutomanagedMods: false,
  // Specific Maps
  ragnarokVolcanoIntensity: 1.0, ragnarokVolcanoInterval: 0.0, enableRagnarokSettings: false,
  useFjordurTraversalBuff: true, enableFjordurSettings: false, adjustableMutagenSpawnDelayMultiplier: 1.0,
  // Chat & Voice
  globalVoiceChat: false, proximityVoiceChat: false, alwaysNotifyPlayerJoined: false, alwaysNotifyPlayerLeft: false, serverAdminCommandLogging: false,
  // PvP & PvE Advanced
  bDisableFriendlyFire: false, allowCryoCooldownOnPvE: false, disableCryopodFridgeRequirement: false, allowCryoFridgeOnSaddle: false, disableCryopodEnemyCheck: false, enableCryoSicknessPvp: true, pvpZoneStructureDamageMultiplier: 6.0, structureDamageRepairCooldown: 180.0,
  // Player Stats / Diseases / Food / Flyer
  nonPermanentDiseases: false, preventDiseases: false, tamedDinoCharacterFoodDrainMultiplier: 1.0, wildDinoCharacterFoodDrainMultiplier: 1.0, allowFlyingStaminaRecovery: false,
  // Core Rates
  clampResourceHarvestDamage: false, optimizedHarvestingHealth: false, tamedDinoHarvestingDamageMultiplier: 1.0, dinoTurretDamageMultiplier: 1.0,
  // Structures & Decay
  structureDecayPeriodMultiplier: 1.0, pveDinoDecayPeriodMultiplier: 1.0, fastDecayUnsnappedCoreStructures: false, bAllowPlatformSaddleMultiFloors: false, flyerPlatformMaxStructuresMultiplier: 1.0,

  // Classic ASM Full Options Integration
  badWordListUrl: '', badWordWhiteListUrl: '', bFilterTribeNames: false, bFilterCharacterNames: false, bFilterChat: false,
  banListUrl: '', useBanListUrl: false, useDynamicConfigUrl: false, useCustomLiveTuningUrl: false,
  kickIdlePlayersPeriod: 3600.0, enableIdleTimeout: false, noPlayervac: false, noAntiSpeedHack: false,
  speedHackCpuBias: 1.0, disableMovementValidation: false, outputServerLogToConsole: true, noHangDet: true,
  noDinos: false, noUnderMeshChecking: false, noUnderMeshKilling: false, enableVivox: false,
  allowSharedConnections: false, creatureUploadIssueProtection: false, additionalDupeProtection: false,
  secureItemDinoSpawningRules: false, forceRespawnDinosOnStartup: false, enableAutoForceRespawnDinos: false,
  autoForceRespawnDinosInterval: 24.0, forceDirectX10: false, forceShaderModel4: false, forceLowMemory: false,
  forceNoManSky: false, useNoMemoryBias: false, stasisKeepControllers: false, serverAllowAnsel: false,
  structureMemoryOptimizations: false, structureStasisGrid: false, enableCrossplay: false,
  enablePublicIpForEpic: false, epicStorePlayersOnly: false, alternateSaveDirectoryName: '',
  clusterDirectoryOverride: '', serverLanguage: '', useClusterDirectoryOverride: false, harvestResourceItemAmountClassMultipliers: '',
  levelExperienceRampOverrides: '', overrideMaxExperiencePointsPlayer: '', overrideMaxExperiencePointsDino: '',

  playerHarvestingDamageMultiplier: 1.0,
  craftingSkillBonusMultiplier: 1.0,
  maxFallSpeedMultiplier: 1.0,
  playerBaseStatMultipliers: [1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
  perLevelStatsMultiplierPlayer: [1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
  perLevelStatsMultiplierDinoWild: [1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
  perLevelStatsMultiplierDinoTamed: [0.2, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.17, 1.0, 1.0, 1.0],
  perLevelStatsMultiplierDinoTamedAdd: [0.14, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.14, 1.0, 1.0, 1.0],
  perLevelStatsMultiplierDinoTamedAffinity: [0.44, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.44, 1.0, 1.0, 1.0],
  mutagenLevelBoostArray: [5, 5, 0, 0, 0, 0, 0, 5, 5, 0, 0, 0],
  mutagenLevelBoostBredArray: [1, 1, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0],
  configOverrideSupplyCrateItems: [],
};

type ConfigFile = 'GameUserSettings.ini' | 'Game.ini';
type TabType = 'administration' | 'general' | 'rates' | 'player' | 'breeding' | 'structures' | 'pvp' | 'tribe' | 'transfer' | 'environment' | 'engrams' | 'admin' | 'advanced' | 'server_options' | 'search' | 'diagnostics' | 'stats' | 'levels' | 'dino_control' | 'players';

const aseFieldClass =
  'w-full h-9 px-3 bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] focus:border-[var(--game-accent)] rounded-[8px] text-xs font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none transition-colors duration-150 ease-unslop tabular-nums';

const FieldWrapper = memo(({ label, description, children, file, layout = 'vertical', configKey, className }: { label: string; description?: string; children: React.ReactNode; file?: string; layout?: 'horizontal' | 'vertical'; configKey?: string; className?: string }) => {
  const { t } = useTranslation();
  return (
    <div className={cn(
      'p-4 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-hover)] transition-colors duration-150 ease-unslop flex justify-between gap-3 w-full',
      layout === 'horizontal' ? 'sm:flex-row sm:items-start flex-col' : 'flex-col',
      className
    )}>
      <div className="flex-1 min-w-0 text-left">
        <div className="flex items-center gap-2 mb-1 text-sm font-medium text-[var(--text-primary)]">
          <span>{label}</span>
          {configKey && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                window.open(`https://ark.wiki.gg/wiki/Server_configuration#${configKey}`, '_blank');
              }}
              className="text-[var(--text-muted)] hover:text-[var(--game-accent-ink)] transition-colors duration-150 ease-unslop p-1 rounded-[6px] hover:bg-[var(--surface-hover)] cursor-pointer"
              title={t('ase.configEditor.searchWiki', { defaultValue: 'Search Wiki for {{key}}', key: configKey })}
            >
              <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          )}
        </div>
        {description && <div className="text-xs text-[var(--text-secondary)] leading-5">{description}</div>}
        {file && (
          <div className="mt-2.5 inline-flex items-center px-2 py-0.5 rounded-[4px] bg-[var(--bg-deep)] font-mono text-xs text-[var(--text-muted)] border border-[var(--border)]">
            {file}
          </div>
        )}
      </div>
      <div className={cn(
        layout === 'horizontal' ? 'w-auto shrink-0 flex justify-end items-start' : 'w-full'
      )}>
        {children}
      </div>
    </div>
  );
});
FieldWrapper.displayName = 'FieldWrapper';

const Toggle = memo(({ label, value, onChange, desc, file, configKey }: { label: string; value: boolean; onChange: (v: boolean) => void; desc?: string; file?: string; configKey?: string }) => (
  <FieldWrapper label={label} description={desc} file={file} layout="horizontal" configKey={configKey}>
    <button
      type="button"
      role="switch"
      aria-checked={value}
      onClick={(e) => { e.preventDefault(); onChange(!value); }}
      className={cn(
        'relative w-11 h-6 rounded-full transition-colors duration-150 ease-unslop focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--game-accent)]/40 shrink-0 mt-0.5 cursor-pointer',
        value
          ? 'bg-[var(--game-accent)] border border-transparent'
          : 'bg-[var(--bg-tertiary)] border border-[var(--border)]'
      )}
    >
      <span
        className={cn(
          'block w-4 h-4 rounded-full transition-transform duration-150 ease-unslop',
          value ? 'translate-x-5 bg-zinc-950' : 'translate-x-1 bg-[var(--text-secondary)]'
        )}
      />
    </button>
  </FieldWrapper>
));
Toggle.displayName = 'Toggle';

// `step` is accepted for field-definition compatibility but no longer needed by the text-based NumberInput
const NumberField = memo(({ label, value, onChange, desc, file, configKey }: { label: string; value: number; onChange: (v: number) => void; desc?: string; step?: number; file?: string; configKey?: string }) => {
  return (
    <FieldWrapper label={label} description={desc} file={file} layout="vertical" configKey={configKey}>
      <NumberInput
        value={value}
        onValueChange={onChange}
        className={aseFieldClass}
      />
    </FieldWrapper>
  );
});
NumberField.displayName = 'NumberField';

const TextInput = memo(({ label, value, onChange, desc, placeholder, file, configKey }: { label: string; value: string; onChange: (v: string) => void; desc?: string; placeholder?: string; file?: string; configKey?: string }) => {
  const [localValue, setLocalValue] = useState<string>(value || '');

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLocalValue(value || '');
  }, [value]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => setLocalValue(e.target.value);
  const handleBlur = () => onChange(localValue);
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur();
  };

  return (
    <FieldWrapper label={label} description={desc} file={file} layout="vertical" configKey={configKey}>
      <input
        type="text"
        value={localValue}
        onChange={handleChange}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className={aseFieldClass}
      />
    </FieldWrapper>
  );
});
TextInput.displayName = 'TextInput';

const MOTD_SWATCHES = [
  { name: 'Red', color: '1,0,0,1', hex: '#ef4444' },
  { name: 'Green', color: '0,1,0,1', hex: '#22c55e' },
  { name: 'Blue', color: '0,0.5,1,1', hex: '#3b82f6' },
  { name: 'Yellow', color: '1,1,0,1', hex: '#facc15' },
  { name: 'Orange', color: '1,0.65,0,1', hex: '#f97316' },
  { name: 'Cyan', color: '0,1,1,1', hex: '#22d3ee' },
  { name: 'White', color: '1,1,1,1', hex: '#ffffff' },
] as const;

const TextAreaInput = memo(({ idKey, label, value, onChange, desc, file }: { idKey: string; label: string; value: string; onChange: (v: string) => void; desc?: string; file?: string }) => {
  const { t } = useTranslation();
  const [localValue, setLocalValue] = useState<string>(value || '');

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLocalValue(value || '');
  }, [value]);

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setLocalValue(e.target.value);
    onChange(e.target.value);
  };

  const handleBlur = () => onChange(localValue);

  const insertColorTag = (colorStr: string) => {
    const textarea = document.getElementById(`textarea-${idKey}`) as HTMLTextAreaElement;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selectedText = localValue.substring(start, end);
    const newText = selectedText
      ? `${localValue.substring(0, start)}<RichColor Color="${colorStr}">${selectedText}</>${localValue.substring(end)}`
      : `${localValue.substring(0, start)}<RichColor Color="${colorStr}">TEXT</>${localValue.substring(end)}`;

    setLocalValue(newText);
    onChange(newText);

    setTimeout(() => {
      textarea.focus();
      if (selectedText) {
        textarea.setSelectionRange(start + `<RichColor Color="${colorStr}">`.length + selectedText.length + 3, start + `<RichColor Color="${colorStr}">`.length + selectedText.length + 3);
      } else {
        textarea.setSelectionRange(start + `<RichColor Color="${colorStr}">`.length, start + `<RichColor Color="${colorStr}">`.length + 4);
      }
    }, 0);
  };

  const insertNewline = () => {
    const textarea = document.getElementById(`textarea-${idKey}`) as HTMLTextAreaElement;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;

    const newText = `${localValue.substring(0, start)}\\n${localValue.substring(end)}`;

    setLocalValue(newText);
    onChange(newText);

    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(start + 2, start + 2);
    }, 0);
  };

  return (
    <FieldWrapper label={label} description={desc} file={file} layout="vertical" configKey={idKey}>
      <div className="w-full flex flex-col">
        {/* Toolbar */}
        {idKey === 'motd' && (
          <div className="flex flex-wrap items-center gap-2 bg-[var(--bg-deep)] px-3 py-2 rounded-t-[8px] border border-[var(--input-border)] border-b-0">
            <span className="text-xs font-medium text-[var(--text-muted)] select-none mr-1">
              {t('ase.configEditor.motdColors', 'MOTD Colors').replace(/:$/, '')}
            </span>
            {MOTD_SWATCHES.map(c => (
              <button
                key={c.name}
                type="button"
                onClick={() => insertColorTag(c.color)}
                className="w-5 h-5 rounded-full border border-[var(--border-hover)] cursor-pointer shrink-0"
                style={{ backgroundColor: c.hex }}
                title={t('ase.configEditor.formatTo', { defaultValue: 'Format selection to {{color}}', color: t(`ase.configEditor.colors.${c.name}`, c.name) })}
              />
            ))}
            <div className="h-4 w-px bg-[var(--border)] mx-1" />
            <button
              type="button"
              onClick={insertNewline}
              className="px-2.5 py-1 rounded-[6px] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] text-xs font-mono transition-colors duration-150 ease-unslop cursor-pointer"
              title={t('configEditor.motd.insertNewlineTitle', 'Insert literal newline \\n tag')}
            >
              + \n
            </button>
          </div>
        )}

        {/* Text Area */}
        <textarea
          id={`textarea-${idKey}`}
          value={localValue}
          onChange={handleChange}
          onBlur={handleBlur}
          placeholder={idKey === 'motd' ? t('ase.configEditor.motdPlaceholder', 'Enter server welcome message using \\n for line breaks') : t('ase.configEditor.entriesPlaceholder', 'Enter entries (one per line)')}
          rows={4}
          className={cn(
            'w-full bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] focus:border-[var(--game-accent)] px-3 py-2.5 text-[var(--text-primary)] focus:outline-none font-mono transition-colors duration-150 ease-unslop text-xs placeholder:text-[var(--text-muted)] resize-y min-h-[92px]',
            idKey === 'motd' ? 'rounded-b-[8px]' : 'rounded-[8px]'
          )}
        />

        {/* Real-time Game Preview */}
        {idKey === 'motd' && (
          <div className="mt-3 flex flex-col gap-2 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] p-3">
            <div className="text-xs text-[var(--text-muted)] flex items-center justify-between">
              <span className="font-medium">{t('configEditor.motd.broadcastPreview', 'In-Game Broadcast Preview')}</span>
              <span className="font-mono text-xs bg-[var(--game-accent-soft)] border border-[var(--game-accent-border)] text-[var(--game-accent-ink)] px-2 py-0.5 rounded-[4px]">
                {t('configEditor.motd.realTime', 'Real-Time')}
              </span>
            </div>
            <div className="text-sm font-medium leading-6 p-3 rounded-[6px] bg-[var(--bg-primary)] border border-[var(--border)] font-sans break-words select-none max-h-[150px] overflow-y-auto custom-scrollbar text-left">
              {renderMotdPreview(localValue)}
            </div>
          </div>
        )}
      </div>
    </FieldWrapper>
  );
});
TextAreaInput.displayName = 'TextAreaInput';

const SelectInput = memo(({ label, value, onChange, desc, options, file, configKey }: { label: string; value: string; onChange: (v: string) => void; desc?: string; options: { label: string; value: string }[]; file?: string; configKey?: string }) => (
  <FieldWrapper label={label} description={desc} file={file} layout="vertical" configKey={configKey}>
    <div className="relative">
      <select
        value={value ?? ''}
        onChange={e => onChange(e.target.value)}
        className="w-full h-9 appearance-none bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] focus:border-[var(--game-accent)] rounded-[8px] px-3 pr-9 text-xs font-medium text-[var(--text-primary)] focus:outline-none transition-colors duration-150 ease-unslop cursor-pointer"
      >
        {options.map(opt => <option key={opt.value} value={opt.value} className="bg-[var(--bg-primary)] text-[var(--text-primary)]">{opt.label}</option>)}
      </select>
      <ChevronDown className="w-4 h-4 text-[var(--text-muted)] pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" strokeWidth={1.5} />
    </div>
  </FieldWrapper>
));
SelectInput.displayName = 'SelectInput';

const renderMotdPreview = (text: string) => {
  if (!text) return <span className="text-[var(--text-muted)] text-xs">{i18n.t('ase.configEditor.noMotd', 'No message entered')}</span>;

  const lines = text.split('\\n');

  return lines.map((line, lineIdx) => {
    const elements: React.ReactNode[] = [];
    const regex = /<RichColor\s+Color="([^"]+)">([\s\S]*?)<\/>/gi;
    let lastIndex = 0;
    let match;

    while ((match = regex.exec(line)) !== null) {
      const matchIndex = match.index;
      if (matchIndex > lastIndex) {
        elements.push(<span key={lastIndex}>{line.substring(lastIndex, matchIndex)}</span>);
      }

      const colorParts = match[1].split(',').map(c => parseFloat(c.trim()));
      const textVal = match[2];

      if (colorParts.length >= 3) {
        const r = Math.round((colorParts[0] || 0) * 255);
        const g = Math.round((colorParts[1] || 0) * 255);
        const b = Math.round((colorParts[2] || 0) * 255);
        const a = colorParts[3] !== undefined ? colorParts[3] : 1;
        const style = { color: `rgba(${r}, ${g}, ${b}, ${a})` };

        elements.push(
          <span key={matchIndex} style={style} className="font-semibold">
            {textVal}
          </span>
        );
      } else {
        elements.push(<span key={matchIndex}>{match[0]}</span>);
      }

      lastIndex = regex.lastIndex;
    }

    if (lastIndex < line.length) {
      elements.push(<span key={lastIndex}>{line.substring(lastIndex)}</span>);
    }

    return (
      <div key={lineIdx} className="min-h-[1.2em]">
        {elements.length > 0 ? elements : <span className="opacity-0">.</span>}
      </div>
    );
  });
};

export default function ASEConfigEditor() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { servers, activeServer } = useAseServerStore();
  const [selectedServer, setSelectedServer] = useState<number | null>(activeServer?.id || null);

  useEffect(() => {
    if (activeServer) {
      setSelectedServer(activeServer.id);
    } else if (location.state?.serverId && servers.some(s => s.id === location.state.serverId)) {
      setSelectedServer(location.state.serverId);
    } else if (!selectedServer && servers.length > 0) {
      setSelectedServer(servers[0].id);
    }
  }, [activeServer, servers, location.state]);

  const [showUnsavedWarning, setShowUnsavedWarning] = useState(false);
  const [pendingServerSwitch, setPendingServerSwitch] = useState<number | null>(null);
  const [config, setConfig] = useState<AseGameConfig>(defaultConfig);
  const [activeFile, setActiveFile] = useState<ConfigFile>('GameUserSettings.ini');
  const [activeTab, setActiveTab] = useState<TabType>('general');
  const [isDirty, setIsDirty] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [launchArgs, setLaunchArgs] = useState<string[]>([]);
  const [diagnostics, setDiagnostics] = useState<AseDiagnostics | null>(null);
  const [validationResult, setValidationResult] = useState<ValidationResult | null>(null);
  const [isValidating, setIsValidating] = useState(false);
  const [editorMode, setEditorMode] = useState<'visual' | 'raw'>('visual');
  const [rawIniContent, setRawIniContent] = useState<string>('');
  const [mapName, setMapName] = useState<string>('TheIsland');

  const [isLoading, setIsLoading] = useState(false);
  // Server whose INI is currently loaded into `config`; null while loading or after a failed load.
  // Saving the visual editor is only allowed when this matches the selected server.
  const [loadedServerId, setLoadedServerId] = useState<number | null>(null);
  const selectedServerRef = useRef<number | null>(selectedServer);
  useEffect(() => {
    selectedServerRef.current = selectedServer;
  }, [selectedServer]);
  // `${serverId}:${file}` of the content currently in the raw editor (null if not loaded).
  const rawLoadedKeyRef = useRef<string | null>(null);
  // Server whose record last seeded mapName/adminState.
  const adminSeededForRef = useRef<number | null>(null);

  // Sidebar resize and collapse states
  const [sidebarWidth, setSidebarWidth] = useState(256);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isResizing, setIsResizing] = useState(false);

  const [viewMode, setViewMode] = useState<'visual' | 'raw-gus' | 'raw-game' | 'levels' | 'stats' | 'diagnostics'>('visual');

  // Preset selector states
  const [currentPreset, setCurrentPreset] = useState<string | undefined>();
  const [copied, setCopied] = useState(false);

  // Peer port lock state
  const [isPeerPortLocked, setIsPeerPortLocked] = useState(true);

  const loadLaunchArgs = async (id: number) => {
    try {
      const args = await getAseLaunchArguments(id);
      setLaunchArgs(args);
    } catch {
      setLaunchArgs([]);
    }
  };

  const loadDiagnostics = async (id: number) => {
    try {
      const diag = await getAseConfigDiagnostics(id);
      setDiagnostics(diag);
    } catch (e) {
      console.error('Failed to load diagnostics:', e);
      setDiagnostics(null);
    }

    setIsValidating(true);
    try {
      const val = await validateAseConfig(id);
      setValidationResult(val);
    } catch (e) {
      console.error('Failed to validate configuration:', e);
      setValidationResult(null);
    } finally {
      setIsValidating(false);
    }
  };

  const loadConfig = async (id: number) => {
    setIsLoading(true);
    setLoadedServerId(null);
    try {
      await syncAseServerFromIni(id);
      const c = await readAseConfig(id);
      // Ignore a late response for a server that is no longer selected; applying it would
      // let the next save write server A's settings into server B.
      if (selectedServerRef.current !== id) return;
      setConfig({ ...defaultConfig, ...c });
      setLoadedServerId(id);
      setIsDirty(false);
    } catch (e) {
      console.error('Failed to load config:', e);
      if (selectedServerRef.current !== id) return;
      // loadedServerId stays null, so these placeholder defaults can never be saved over the real INI.
      setConfig(defaultConfig);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (selectedServer) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      loadConfig(selectedServer);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      loadLaunchArgs(selectedServer);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      loadDiagnostics(selectedServer);
    }
  }, [selectedServer]);

  const [adminState, setAdminState] = useState({
    localIp: '',
    port: 7777,
    peerPort: 7778,
    queryPort: 27015,
    rconPort: 27020,
    activeMods: '',
    totalConversionId: '',
  });

  useEffect(() => {
    // While there are unsaved edits, don't re-seed map/admin fields from the server record
    // (unless they were never seeded for this server): this effect also fires when isDirty
    // flips to true, which used to revert the user's first edit to port/RCON/mods/map
    // (e.g. picking TheIsland) right after it was made.
    if (selectedServer && (!isDirty || adminSeededForRef.current !== selectedServer)) {
      const serverObj = servers.find(s => s.id === selectedServer);
      if (serverObj) {
        adminSeededForRef.current = selectedServer;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setMapName(serverObj.mapName || 'TheIsland');

        let localIp = '';
        let peerPort = serverObj.port + 1;
        let totalConversionId = '';

        if (serverObj.extraArgs) {
          const multihomeMatch = serverObj.extraArgs.match(/-MultiHome=([\d.]+)/);
          if (multihomeMatch) localIp = multihomeMatch[1];

          const peerPortMatch = serverObj.extraArgs.match(/\?PeerPort=(\d+)/);
          if (peerPortMatch) peerPort = parseInt(peerPortMatch[1], 10);

          const tcMatch = serverObj.extraArgs.match(/-TotalConversionMod=(\d+)/);
          if (tcMatch) totalConversionId = tcMatch[1];
        }

        setAdminState({
          localIp,
          port: serverObj.port || 7777,
          peerPort,
          queryPort: serverObj.queryPort || 27015,
          rconPort: serverObj.rconPort || 27020,
          activeMods: serverObj.activeMods || '',
          totalConversionId,
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedServer, servers, isDirty]);


  useEffect(() => {
    let cancelled = false;
    const fetchRawIni = async () => {
      if (!selectedServer || editorMode !== 'raw') return;
      rawLoadedKeyRef.current = null;
      setIsLoading(true);
      try {
        const raw = await readAseIniRaw(selectedServer, activeFile);
        // A late response for a previous server/file must not land in the editor.
        if (cancelled) return;
        setRawIniContent(raw);
        rawLoadedKeyRef.current = `${selectedServer}:${activeFile}`;
      } catch (e) {
        toast.error(t('ase.configEditor.rawLoadFailed', { defaultValue: 'Failed to load raw INI: {{error}}', error: String(e) }));
      } finally {
        setIsLoading(false);
      }
    };
    fetchRawIni();
    return () => { cancelled = true; };
  }, [selectedServer, activeFile, editorMode]);

  useEffect(() => {
    if (editorMode === 'visual' && selectedServer) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      loadConfig(selectedServer);
    }
  }, [editorMode, selectedServer]);

  useEffect(() => {
    if (selectedServer) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      loadLaunchArgs(selectedServer);
    }
  }, [config, selectedServer]);

  useEffect(() => {
    if (selectedServer && activeTab === 'diagnostics') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      loadDiagnostics(selectedServer);
    }
  }, [activeTab, selectedServer]);

  const fetchLocalIp = async () => {
    try {
      const ip = await invoke<string>('get_local_ip');
      if (ip && ip !== '127.0.0.1') {
        setAdminState(prev => ({ ...prev, localIp: ip }));
        setIsDirty(true);
        toast.success(t('ase.configEditor.detectedIp', { defaultValue: 'Detected IP: {{ip}}', ip }));
      } else {
        toast.error(t('ase.configEditor.ipUndetermined', 'Could not determine local IP automatically'));
      }
    } catch (err) {
      console.error("Failed to detect IP", err);
      toast.error(t('ase.configEditor.ipDetectFailed', 'Failed to detect local IP'));
    }
  };

  const insertMotdColorTag = (colorStr: string) => {
    const textarea = document.getElementById(`motd-textarea`) as HTMLTextAreaElement;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const currentText = config.motd || '';
    const selectedText = currentText.substring(start, end);

    const replacement = `<RichColor Color="${colorStr}">${selectedText || 'Text'}</>`;
    const newText = currentText.substring(0, start) + replacement + currentText.substring(end);

    setConfig({ ...config, motd: newText });
    setIsDirty(true);

    setTimeout(() => {
      textarea.focus();
      const newCursorPos = start + `<RichColor Color="${colorStr}">`.length + (selectedText ? selectedText.length : 4);
      textarea.setSelectionRange(
        selectedText ? newCursorPos : start + `<RichColor Color="${colorStr}">`.length,
        selectedText ? newCursorPos : start + `<RichColor Color="${colorStr}">`.length + 4
      );
    }, 50);
  };

  const insertMotdNewline = () => {
    const textarea = document.getElementById(`motd-textarea`) as HTMLTextAreaElement;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const currentText = config.motd || '';

    const newText = currentText.substring(0, start) + '\\n' + currentText.substring(end);
    setConfig({ ...config, motd: newText });
    setIsDirty(true);

    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(start + 2, start + 2);
    }, 50);
  };

  const addFirewallRules = async () => {
    if (!selectedServer) return;
    try {
      const toastId = toast.loading(t('ase.configEditor.addingFirewall', 'Adding firewall rules (requires admin)...'));
      await invoke('create_ase_firewall_rules', { serverId: selectedServer });
      toast.success(t('ase.configEditor.firewallAdded', 'Firewall rules added'), { id: toastId });
    } catch (err) {
      console.error("Failed to add firewall rules", err);
      toast.error(t('ase.configEditor.firewallFailed', { defaultValue: 'Failed to add firewall rules: {{error}}', error: String(err) }));
    }
  };

  const handleSave = useCallback(async () => {
    if (!selectedServer) return;
    // Never write placeholder defaults or another server's state: only save what was
    // actually loaded for the selected server.
    if (editorMode === 'visual' && loadedServerId !== selectedServer) {
      toast.error(t('ase.configEditor.notLoaded', 'Configuration has not finished loading for this server. Reload it before saving.'));
      return;
    }
    if (editorMode !== 'visual' && rawLoadedKeyRef.current !== `${selectedServer}:${activeFile}`) {
      toast.error(t('ase.configEditor.fileNotLoaded', { defaultValue: '{{file}} has not finished loading. Reload it before saving.', file: activeFile }));
      return;
    }
    setIsLoading(true);
    try {
      if (editorMode === 'visual') {
        const server = servers.find(s => s.id === selectedServer);

        // Active mods and RCON can be edited in two places (Admin panel -> adminState, and the
        // visual config fields). Use whichever one the user changed, so the other copy doesn't
        // silently revert it during save.
        const configToSave: AseGameConfig = { ...config };
        if (server) {
          if (adminState.activeMods !== (server.activeMods || '')) {
            configToSave.activeMods = adminState.activeMods;
          }
          if (adminState.rconPort !== (server.rconPort || 27020)) {
            if (adminState.rconPort > 0) {
              configToSave.rconPort = adminState.rconPort;
              configToSave.rconEnabled = true;
            } else {
              configToSave.rconEnabled = false;
            }
          }
        }

        await writeAseConfig(selectedServer, configToSave);
        // Sync the DB (incl. the ase_mods table) from the INI we just wrote *before*
        // updateAseServer: it regenerates GameUserSettings.ini from the DB, and with a stale
        // ase_mods table it would overwrite ActiveMods with the old mod list.
        await syncAseServerFromIni(selectedServer);

        if (server) {
          let extraArgs = server.extraArgs || '';

          extraArgs = extraArgs.replace(/-MultiHome=[\d.]+\s*/g, '');
          if (adminState.localIp) {
            extraArgs += ` -MultiHome=${adminState.localIp.trim()}`;
          }

          extraArgs = extraArgs.replace(/\?PeerPort=\d+\s*/g, '');
          if (adminState.peerPort !== adminState.port + 1) {
            extraArgs += ` ?PeerPort=${adminState.peerPort}`;
          }

          extraArgs = extraArgs.replace(/-TotalConversionMod=\d+\s*/g, '');
          if (adminState.totalConversionId) {
            extraArgs += ` -TotalConversionMod=${adminState.totalConversionId.trim()}`;
          }

          await updateAseServer(selectedServer, {
            mapName,
            port: adminState.port,
            queryPort: adminState.queryPort,
            // The backend regenerates RCONEnabled from this (port > 0), so pass 0 when RCON is
            // disabled; otherwise a disabled RCON toggle was re-enabled on every save.
            rconPort: configToSave.rconEnabled ? configToSave.rconPort : 0,
            activeMods: configToSave.activeMods,
            extraArgs: extraArgs.trim()
          });
        }
      } else {
        await writeAseIniRaw(selectedServer, activeFile, rawIniContent);
      }
      // Force sync SQLite DB cache with the newly updated raw/visual INI
      await syncAseServerFromIni(selectedServer);
      // Reload configuration state so visual editor is updated
      const c = await readAseConfig(selectedServer);
      setConfig({ ...defaultConfig, ...c });
      setIsDirty(false);
      loadDiagnostics(selectedServer);
      // Refresh servers list to reflect updates in UI
      await useAseServerStore.getState().refreshServers();
      toast.success(t('configEditor.toasts.saveSuccess', 'Configuration saved'));
    } catch (e) {
      toast.error(t('ase.configEditor.saveFailed', { defaultValue: 'Failed to save config: {{error}}', error: String(e) }));
    } finally {
      setIsLoading(false);
    }
  }, [selectedServer, editorMode, config, mapName, activeFile, rawIniContent, adminState, servers, loadedServerId]);

  // Ctrl+S keyboard shortcut
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        if (isDirty && !isLoading) {
          handleSave();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isDirty, isLoading, handleSave]);



  const confirmServerSwitch = useCallback(() => {
    setShowUnsavedWarning(false);
    setIsDirty(false);
    if (pendingServerSwitch !== null) {
      setSelectedServer(pendingServerSwitch);
      setPendingServerSwitch(null);
    }
  }, [pendingServerSwitch]);

  const cancelServerSwitch = useCallback(() => {
    setShowUnsavedWarning(false);
    setPendingServerSwitch(null);
  }, []);

  // Sidebar resize handlers
  const startResizing = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
  };

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizing) return;
      const newWidth = e.clientX;
      if (newWidth >= 200 && newWidth <= 500) {
        setSidebarWidth(newWidth);
      }
    };

    const handleMouseUp = () => {
      setIsResizing(false);
    };

    if (isResizing) {
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    }

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing]);

  const handleSwitchViewMode = async (mode: 'visual' | 'raw-gus' | 'raw-game' | 'levels' | 'stats' | 'diagnostics') => {
    if (viewMode === mode) return;

    if (mode === 'raw-gus') {
      setActiveFile('GameUserSettings.ini');
      setEditorMode('raw');
    } else if (mode === 'raw-game') {
      setActiveFile('Game.ini');
      setEditorMode('raw');
    } else {
      setEditorMode('visual');
      if (mode === 'levels' || mode === 'stats') {
        setActiveFile('Game.ini');
      } else {
        setActiveFile('GameUserSettings.ini');
      }
      if (mode === 'levels') {
        setActiveTab('levels');
      } else if (mode === 'stats') {
        setActiveTab('stats');
      } else if (mode === 'diagnostics') {
        setActiveTab('diagnostics');
      } else {
        if (activeTab === 'levels' || activeTab === 'stats' || activeTab === 'diagnostics') {
          setActiveTab('general');
        }
      }
    }
    setViewMode(mode);
  };

  const copyToClipboard = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    toast.success(t('configEditor.toasts.copySuccess', 'Copied to clipboard'));
  };

  const applyAsePreset = (preset: ConfigPreset, currentConfig: AseGameConfig): AseGameConfig => {
    const updatedConfig = { ...currentConfig } as Record<string, unknown>;
    const presetSettings = {
      ...preset.settings.GameUserSettings,
      ...preset.settings.Game
    };
    const configKeys = Object.keys(updatedConfig) as (keyof AseGameConfig)[];

    Object.entries(presetSettings).forEach(([presetKey, val]) => {
      const matchedKey = configKeys.find(
        k => k.toLowerCase() === presetKey.toLowerCase()
      );
      if (matchedKey) {
        const defaultValue = defaultConfig[matchedKey];
        if (typeof defaultValue === 'boolean') {
          updatedConfig[matchedKey] = val.toLowerCase() === 'true';
        } else if (typeof defaultValue === 'number') {
          updatedConfig[matchedKey] = parseFloat(val);
        } else {
          updatedConfig[matchedKey] = val;
        }
      }
    });
    return updatedConfig as unknown as AseGameConfig;
  };

  const handleApplyPreset = (preset: ConfigPreset) => {
    const newConfig = applyAsePreset(preset, config);
    setConfig(newConfig);
    setIsDirty(true);
    setCurrentPreset(preset.id);
    toast.success(t('ase.configEditor.presetApplied', { defaultValue: 'Preset "{{name}}" applied', name: preset.name }));
  };

  const update = (key: keyof AseGameConfig, val: string | number | boolean | number[] | string[]) => {
    setConfig(prev => ({ ...prev, [key]: val }));
    setIsDirty(true);
  };

  const handleRawChange = (val: string) => {
    setRawIniContent(val);
    setIsDirty(true);
  };

  const [isMapOpen, setIsMapOpen] = useState(false);
  const mapDropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdown on click outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (mapDropdownRef.current && !mapDropdownRef.current.contains(event.target as Node)) {
        setIsMapOpen(false);
      }
    };
    if (isMapOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isMapOpen]);

  const selectedMapMeta = useMemo(() => {
    return ASE_MAPS.find(m => m.serverArg === mapName);
  }, [mapName]);

  const knownValues = useMemo(() => ASE_MAPS.map(m => m.serverArg), []);
  const [isCustomMode, setIsCustomMode] = useState<boolean>(() => !knownValues.includes(mapName));

  const lastKnownValueRef = useRef(mapName);
  useEffect(() => {
    if (mapName !== lastKnownValueRef.current) {
      lastKnownValueRef.current = mapName;
      if (knownValues.includes(mapName)) {
        setIsCustomMode(false);
      } else if (mapName !== '') {
        setIsCustomMode(true);
      }
    }
  }, [mapName, knownValues]);

  const isCustomValue = isCustomMode || !knownValues.includes(mapName);
  const dropdownValue = isCustomValue ? '__CUSTOM__' : mapName;

  const groupedMaps = useMemo(() => {
    return {
      official: ASE_MAPS.filter(m => m.dlcType !== 'Workshop Mod'),
      modded: ASE_MAPS.filter(m => m.dlcType === 'Workshop Mod')
    };
  }, []);

  const handleMapChange = (newMap: string) => {
    setMapName(newMap);
    setIsDirty(true);

    // Auto-inject modded map parameters
    const preset = getModdedMapByMapArg(newMap, 'ASE');
    if (preset) {
      const updatedArgs = buildLaunchArgs(preset, config.launcherArgs || '');
      if (updatedArgs !== config.launcherArgs) {
        setConfig(prev => ({
          ...prev,
          launcherArgs: updatedArgs
        }));
        toast.success(t('ase.configEditor.modLaunchConfigured', { defaultValue: '{{name}} mod launch parameters configured in Advanced', name: preset.name }));
      }
    }
  };

  const renderMapSelector = () => {
    const mapGroups = [
      {
        title: t('ase.configEditor.officialMapsGroup', 'Official Maps'),
        icon: Globe,
        maps: groupedMaps.official,
        showAuthor: false,
      },
      {
        title: t('ase.configEditor.moddedMapsGroup', 'Workshop Modded Maps'),
        icon: Compass,
        maps: groupedMaps.modded,
        showAuthor: true,
      },
    ];

    return (
      <div className="p-4 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-hover)] transition-colors duration-150 ease-unslop flex flex-col gap-4 text-left">
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium text-[var(--text-primary)] mb-1">
            {t('ase.configEditor.mapProfile', 'Active Map Profile')}
          </div>
          <div className="text-xs text-[var(--text-secondary)] leading-5">
            {t('ase.configEditor.mapProfileDesc', 'Select the active map for this ARK: Survival Evolved server instance')}
          </div>
        </div>

        {/* Dropdown Container */}
        <div ref={mapDropdownRef} className="relative w-full z-20">
          <button
            type="button"
            onClick={() => setIsMapOpen(!isMapOpen)}
            className="w-full flex items-center justify-between bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] focus:border-[var(--game-accent)] rounded-[8px] px-3 py-2.5 text-[var(--text-primary)] transition-colors duration-150 ease-unslop focus:outline-none text-left cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-[6px] bg-[var(--bg-deep)] border border-[var(--border)] flex items-center justify-center text-[var(--game-accent-ink)] shrink-0">
                {dropdownValue === '__CUSTOM__' ? (
                  <Pencil className="w-4 h-4" strokeWidth={1.5} />
                ) : selectedMapMeta?.isModded ? (
                  <Compass className="w-4 h-4" strokeWidth={1.5} />
                ) : (
                  <Map className="w-4 h-4" strokeWidth={1.5} />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                  {dropdownValue === '__CUSTOM__'
                    ? (mapName || t('ase.configEditor.customMap', 'Custom Map'))
                    : (selectedMapMeta ? selectedMapMeta.name : (mapName || t('ase.configEditor.customMap', 'Custom Map')))}
                </div>
                <div className="text-xs text-[var(--game-accent-ink)] font-medium mt-0.5 truncate">
                  {dropdownValue === '__CUSTOM__'
                    ? (mapName ? t('ase.configEditor.customModMap', 'Custom Mod Map') : t('ase.configEditor.customMapArg', 'Custom Map Argument'))
                    : (selectedMapMeta
                      ? (selectedMapMeta.author
                        ? `${t(`ase.maps.dlcType.${selectedMapMeta.dlcType.replace(/\s+/g, '')}`, selectedMapMeta.dlcType)} · ${t('ase.installWizard.byAuthor', { defaultValue: 'By {{author}}', author: selectedMapMeta.author })}`
                        : t(`ase.maps.dlcType.${selectedMapMeta.dlcType.replace(/\s+/g, '')}`, selectedMapMeta.dlcType))
                      : t('ase.configEditor.officialMap', 'Official Map'))}
                </div>
              </div>
            </div>
            {isMapOpen ? (
              <ChevronUp className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
            ) : (
              <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
            )}
          </button>

          {/* Options Dropdown */}
          {isMapOpen && (
            <div className="absolute left-0 right-0 mt-2 bg-[var(--bg-primary)] border border-[var(--border)] rounded-[12px] shadow-[var(--shadow)] overflow-hidden max-h-[380px] overflow-y-auto z-30 p-2 space-y-3 custom-scrollbar">
              {mapGroups.map(group => {
                if (!group.maps || group.maps.length === 0) return null;
                const GroupIcon = group.icon;
                return (
                  <div key={group.title} className="space-y-1">
                    <div className="px-2.5 py-1.5 text-xs font-medium text-[var(--text-muted)] bg-[var(--bg-deep)] border border-[var(--border)] rounded-[6px] flex items-center gap-2 select-none">
                      <GroupIcon className="w-3.5 h-3.5 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
                      <span>{group.title}</span>
                    </div>
                    <div className="space-y-1">
                      {group.maps.map(m => {
                        const isSelected = mapName === m.serverArg;
                        return (
                          <button
                            key={m.serverArg}
                            type="button"
                            onClick={() => {
                              setIsCustomMode(false);
                              handleMapChange(m.serverArg);
                              setIsMapOpen(false);
                            }}
                            className={cn(
                              'w-full flex items-center justify-between px-2.5 py-2 rounded-[8px] text-left text-xs transition-colors duration-150 ease-unslop border gap-3 cursor-pointer',
                              isSelected
                                ? 'bg-[var(--game-accent-soft)] border-[var(--game-accent-border)] text-[var(--text-primary)] font-medium'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] border-transparent hover:text-[var(--text-primary)]'
                            )}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              {m.image && (
                                <div className="w-12 h-8 rounded-[6px] overflow-hidden relative border border-[var(--border)] shrink-0 bg-[var(--bg-deep)]">
                                  <img
                                    src={m.image}
                                    alt={m.name}
                                    className="w-full h-full object-cover"
                                  />
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                                  {m.name}
                                </div>
                                <div className="text-xs text-[var(--text-muted)] truncate mt-0.5 flex items-center gap-1.5 tabular-nums">
                                  <span>{m.size || 'Unknown size'}</span>
                                  {group.showAuthor && m.author && (
                                    <>
                                      <span>·</span>
                                      <span className="text-[var(--game-accent-ink)] font-medium">By {m.author}</span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {m.dlcType && (
                                <span className="hidden sm:inline-block text-xs px-2 py-0.5 rounded-[4px] font-medium bg-[var(--surface)] border border-[var(--border)] text-[var(--text-secondary)]">
                                  {m.dlcType}
                                </span>
                              )}
                              {isSelected && <Check className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {/* Custom Selector */}
              <div className="border-t border-[var(--border)] pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsCustomMode(true);
                    if (!isCustomValue) {
                      handleMapChange('');
                    }
                    setIsMapOpen(false);
                  }}
                  className={cn(
                    'w-full flex items-center justify-between px-2.5 py-2 rounded-[8px] text-left text-xs transition-colors duration-150 ease-unslop border gap-3 cursor-pointer',
                    dropdownValue === '__CUSTOM__'
                      ? 'bg-[var(--game-accent-soft)] border-[var(--game-accent-border)] text-[var(--text-primary)] font-medium'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] border-transparent hover:text-[var(--text-primary)]'
                  )}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-12 h-8 rounded-[6px] border border-[var(--border)] shrink-0 bg-[var(--bg-deep)] flex items-center justify-center text-[var(--text-muted)]">
                      <Pencil className="w-4 h-4" strokeWidth={1.5} />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                        {t('ase.configEditor.customMapModId', 'Custom Map / Mod ID')}
                      </div>
                      <div className="text-xs text-[var(--text-muted)] mt-0.5">
                        {t('ase.configEditor.customMapDesc', 'Specify custom identifier launch arguments')}
                      </div>
                    </div>
                  </div>
                  {dropdownValue === '__CUSTOM__' && <Check className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Custom Map Input Field */}
        {dropdownValue === '__CUSTOM__' && (
          <div className="space-y-2 relative z-10">
            <label className="text-xs font-medium text-[var(--text-secondary)] block">
              {t('ase.configEditor.customMapName', 'Custom Map Name / Server Argument')}
            </label>
            <input
              type="text"
              value={mapName}
              onChange={(e) => handleMapChange(e.target.value)}
              placeholder={t('ase.configEditor.customMapPlaceholder', 'e.g. TheIslandReforged')}
              className={aseFieldClass}
            />
          </div>
        )}

        {/* Map Preview Card */}
        <div className="relative rounded-[10px] overflow-hidden border border-[var(--border)] bg-[var(--bg-deep)] min-h-[180px] flex flex-col justify-end select-none">
          {selectedMapMeta ? (
            <>
              {selectedMapMeta.image && (
                <img
                  src={selectedMapMeta.image}
                  alt={selectedMapMeta.name}
                  className="absolute inset-0 w-full h-full object-cover"
                />
              )}
              {/* Photo legibility scrim */}
              <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-black/15" />

              {/* Badges */}
              <div className="absolute top-3 right-3 flex gap-2 items-center z-10">
                <span className="text-xs px-2 py-0.5 rounded-[4px] font-medium bg-zinc-950/85 border border-white/10 text-zinc-200 tabular-nums">
                  {selectedMapMeta.size}
                </span>
                <span className="text-xs px-2 py-0.5 rounded-[4px] font-medium text-zinc-950 bg-[var(--game-accent)]">
                  {selectedMapMeta.dlcType}
                </span>
              </div>

              {/* Card Contents */}
              <div className="relative p-4 z-10">
                <h4 className="font-medium text-white text-base leading-tight mb-1">{selectedMapMeta.name}</h4>
                {selectedMapMeta.author && (
                  <div className="text-xs text-amber-300 font-medium mb-1">
                    {t('ase.installWizard.byAuthor', { defaultValue: 'By {{author}}', author: selectedMapMeta.author })}
                  </div>
                )}
                <p className="text-xs text-zinc-200 leading-5 line-clamp-2">
                  {selectedMapMeta.isModded
                    ? selectedMapMeta.description
                    : t(`ase.maps.desc.${selectedMapMeta.serverArg}`, selectedMapMeta.description)}
                </p>
                {selectedMapMeta.mapModId && (
                  <div className="mt-2 text-xs text-zinc-300 font-mono tabular-nums">
                    {t('ase.configEditor.modId', 'Mod ID').replace(/:$/, '')}{' '}
                    <span className="text-white">{selectedMapMeta.mapModId}</span>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="relative p-6 z-10 flex flex-col justify-center items-center h-full text-[var(--text-muted)] bg-[var(--bg-deep)]">
              <Map className="w-8 h-8 mb-2 stroke-[1.5]" />
              <div className="text-sm font-medium text-[var(--text-primary)]">
                {t('ase.configEditor.customModdedSelected', 'Custom Modded Map Selected')}
              </div>
              <div className="text-xs text-[var(--text-secondary)] mt-1">
                {t('ase.configEditor.customModdedDesc', 'Specify custom identifier launch arguments as needed')}
              </div>
            </div>
          )}
        </div>

        {/* Total Conversion and Mods */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-[var(--text-secondary)]">
              {t('ase.configEditor.totalConversion', 'Total Conversion ID')}
            </label>
            <input
              type="text"
              value={adminState.totalConversionId}
              onChange={e => { setAdminState({ ...adminState, totalConversionId: e.target.value }); setIsDirty(true); }}
              className={aseFieldClass}
              placeholder={t('ase.configEditor.modIdPlaceholder', 'Mod ID (e.g. 111111111)')}
            />
          </div>
          <div className="flex flex-col gap-1.5 md:col-span-2">
            <label className="text-xs font-medium text-[var(--text-secondary)]">
              {t('ase.configEditor.activeMods', 'Active Mod IDs')}
            </label>
            <input
              type="text"
              value={adminState.activeMods}
              onChange={e => { setAdminState({ ...adminState, activeMods: e.target.value }); setIsDirty(true); }}
              className={aseFieldClass}
              placeholder={t('ase.configEditor.activeModsPlaceholder', 'Comma separated list (e.g. 123456, 789012)')}
            />
            <p className="text-xs text-[var(--text-muted)]">
              {t('ase.configEditor.activeModsDesc', 'List of workshop Mod IDs loaded on server startup (comma separated)')}
            </p>
          </div>
        </div>
      </div>
    );
  };

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleImportIni = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      parseIniContent(content);
      e.target.value = '';
    };
    reader.readAsText(file);
  };

  const parseIniContent = (content: string) => {
    const lines = content.split('\n');
    const newConfig = { ...config };
    let importedCount = 0;

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('[') || trimmed.startsWith(';')) continue;

      const equalsIdx = trimmed.indexOf('=');
      if (equalsIdx === -1) continue;

      const key = trimmed.substring(0, equalsIdx).trim();
      const valStr = trimmed.substring(equalsIdx + 1).trim();

      const field = schema.find(f => f.key === key);
      if (field) {
        let parsedVal: string | number | boolean = valStr;

        if (parsedVal.startsWith('"') && parsedVal.endsWith('"')) {
          parsedVal = parsedVal.substring(1, parsedVal.length - 1);
        }

        if (field.type === 'number') {
          const parsedNum = parseFloat(valStr);
          if (isNaN(parsedNum)) continue;
          parsedVal = parsedNum;
        } else if (field.type === 'toggle') {
          parsedVal = valStr.toLowerCase() === 'true' || valStr === '1';
        }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (newConfig as any)[key] = parsedVal;
        importedCount++;
      }
    }

    if (importedCount > 0) {
      setConfig(newConfig as AseGameConfig);
      setIsDirty(true);
      toast.success(t('ase.configEditor.importedSettings', { defaultValue: 'Imported {{count}} settings from INI', count: importedCount }));

      // Warn user to check the map setting
      setTimeout(() => {
        toast(t('ase.configEditor.verifyMapImport', 'Verify your Map setting manually if needed — INI imports do not include launch map arguments'), {
          icon: <Info className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />,
          duration: 6000,
        });
      }, 500);
    } else {
      toast.error(t('ase.configEditor.noMatchingFile', 'No matching settings found in the file'));
    }
  };

  interface SchemaField {
    file: string;
    tab: string;
    type: string;
    key: string;
    label: string;
    desc?: string;
    step?: number;
    options?: { label: string; value: string }[];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    template?: Record<string, any>;
  }

  const tabs: { id: TabType; label: string; icon: React.ReactNode }[] = useMemo(() => ([
    { id: 'general', label: 'General', icon: <Settings2 className="w-4 h-4" strokeWidth={1.5} /> },
    { id: 'server_options', label: 'Server Options', icon: <Cpu className="w-4 h-4" strokeWidth={1.5} /> },
    { id: 'rates', label: 'Rates & Multipliers', icon: <Flame className="w-4 h-4" strokeWidth={1.5} /> },
    { id: 'stats', label: 'Stat Multipliers', icon: <Sliders className="w-4 h-4" strokeWidth={1.5} /> },
    { id: 'levels', label: 'Level Generator', icon: <GraduationCap className="w-4 h-4" strokeWidth={1.5} /> },
    { id: 'player', label: 'Player & Dino', icon: <Users className="w-4 h-4" strokeWidth={1.5} /> },
    { id: 'dino_control', label: 'Dino Spawn Control', icon: <Compass className="w-4 h-4" strokeWidth={1.5} /> },
    { id: 'breeding', label: 'Breeding', icon: <CheckSquare className="w-4 h-4" strokeWidth={1.5} /> },
    { id: 'structures', label: 'Structures', icon: <Hammer className="w-4 h-4" strokeWidth={1.5} /> },
    { id: 'pvp', label: 'PvP Rules', icon: <Shield className="w-4 h-4" strokeWidth={1.5} /> },
    { id: 'tribe', label: 'Tribe & Alliances', icon: <Users className="w-4 h-4" strokeWidth={1.5} /> },
    { id: 'transfer', label: 'Tribute & Transfer', icon: <Globe className="w-4 h-4" strokeWidth={1.5} /> },
    { id: 'environment', label: 'Environment', icon: <Map className="w-4 h-4" strokeWidth={1.5} /> },
    { id: 'engrams', label: 'Engrams & Crafting', icon: <Hammer className="w-4 h-4" strokeWidth={1.5} /> },
    { id: 'admin', label: 'Server Rules', icon: <MonitorPlay className="w-4 h-4" strokeWidth={1.5} /> },
    { id: 'advanced', label: 'Advanced', icon: <Cpu className="w-4 h-4" strokeWidth={1.5} /> },
  ] as { id: TabType; label: string; icon: React.ReactNode }[]).map(tab => ({ ...tab, label: t(`ase.configEditor.tabs.${tab.id}`, tab.label) })), [t]);

  // eslint-disable-next-line react-hooks/preserve-manual-memoization
  const schema: SchemaField[] = useMemo(() => [
    // GENERAL - GameUserSettings.ini
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'serverPve', label: 'PvE Mode', desc: 'Disables player vs player combat and structure damage' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'battleEyeEnforcer', label: 'BattlEye Anti-Cheat', desc: 'Requires client restart if changed' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'preventSpawnAnimations', label: 'Prevent Spawn Animations', desc: 'Skips waking-up scratching animation when respawning' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'text', key: 'sessionName', label: t('configEditor.fields.SessionName.label', 'Session Name'), desc: 'The name of the server shown in the server list' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'text', key: 'serverPassword', label: t('configEditor.fields.ServerPassword.label', 'Server Password'), desc: 'Password required to join the server (leave blank for public)' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'text', key: 'serverAdminPassword', label: t('configEditor.adminPassword', 'Admin Password'), desc: 'Password required to gain administrator/cheat access' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'text', key: 'SpectatorPassword', label: t('ase.configEditor.spectatorPassword', 'Spectator Password'), desc: 'Password required to use spectator mode' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'number', key: 'maxPlayers', label: t('configEditor.fields.MaxPlayers.label', 'Max Players'), desc: 'Maximum number of player slots' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'number', key: 'rconPort', label: t('configEditor.fields.RCONPort.label', 'RCON Port'), desc: 'Port used for remote console connection' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'number', key: 'RCONServerLogBuffer', label: 'RCON Server Log Buffer', desc: 'Buffer size for RCON logging history' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'number', key: 'autoSavePeriodMinutes', label: t('ase.configEditor.autoSave', 'Auto Save Period (Mins)'), desc: 'Interval in minutes between automatic world saves' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'number', key: 'backupQuantity', label: t('ase.configEditor.backupQty', 'Backup Quantity'), desc: 'Number of backup archives to keep before pruning' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'newSaveGameFormat', label: t('ase.configEditor.newSaveFormat', 'New Save Game Format'), desc: 'Uses the optimized new save format structure' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'useStore', label: t('ase.configEditor.useStore', 'Use Store'), desc: 'Enables in-game storefront/microtransaction systems if applicable' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'backupTransferPlayerDatas', label: t('ase.configEditor.backupTransfer', 'Backup Transfer Player Datas'), desc: 'Includes cross-server player transfer profiles in backups' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'textarea', key: 'motd', label: 'Message of the Day (MOTD)', desc: 'Welcome message shown to players when they connect' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'number', key: 'motdDuration', label: 'MOTD Duration', desc: 'Duration in seconds the welcome message stays on screen' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'number', key: 'motdInterval', label: 'MOTD Periodic Interval', desc: 'Interval in minutes between repeating MOTD broadcasts' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'motdIntervalEnabled', label: t('ase.configEditor.periodicMotd', 'Enable Periodic MOTD'), desc: 'Repeats the MOTD message periodically during gameplay' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'enableExtinctionEvent', label: t('ase.configEditor.extinction', 'Enable Extinction Event'), desc: 'Enables automatic server wiping cycles' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'number', key: 'extinctionEventTimeInterval', label: t('ase.configEditor.extinctionInterval', 'Extinction Interval (Days)'), desc: 'Number of days between automatic server wipes' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'allowHitMarkers', label: 'Allow Hit Markers', desc: 'Displays crosshair hit indicators when damaging targets' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'forceFlyerexplosives', label: 'Force Flyer Explosives', desc: 'Allows placing C4 explosives on flying tames' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'bForceCanRideFliers', label: 'Force Can Ride Fliers', desc: 'Allow riding flyers on Genesis: Part 1 and other flyer-restricted maps (bForceCanRideFliers)' },

    // RATES - GameUserSettings.ini
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'number', key: 'xpMultiplier', label: 'XP Multiplier', desc: 'Global experience gain rate', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'number', key: 'tamingSpeedMultiplier', label: 'Taming Speed', desc: 'Faster taming process', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'number', key: 'harvestAmountMultiplier', label: 'Harvest Amount', desc: 'Amount of resources gathered per hit', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'number', key: 'harvestHealthMultiplier', label: 'Harvest Node Health', desc: 'Durability of resource nodes', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'number', key: 'resourcesRespawnPeriodMultiplier', label: 'Resource Respawn Period', desc: 'Lower means faster respawn', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'number', key: 'itemStackSizeMultiplier', label: 'Item Stack Size', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'number', key: 'difficultyOffset', label: 'Difficulty Offset', desc: 'Base difficulty scale (0.0 - 1.0)', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'number', key: 'overrideOfficialDifficulty', label: 'Override Official Difficulty', desc: 'Max wild dino level multiplier (e.g. 5.0 = lvl 150)', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'toggle', key: 'MaxDifficulty', label: 'Max Difficulty', desc: 'Forces max wild dino level to 150' },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'toggle', key: 'clampResourceHarvestDamage', label: 'Clamp Resource Harvest Damage', desc: 'Clamps harvesting damage to node health' },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'toggle', key: 'optimizedHarvestingHealth', label: 'Optimized Harvesting Health', desc: 'Optimizes resource node health for harvesting' },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'number', key: 'tamedDinoHarvestingDamageMultiplier', label: 'Tamed Dino Harvest Damage', desc: 'Multiplier for resources harvested by tamed dinos', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'number', key: 'dinoTurretDamageMultiplier', label: 'Dino Turret Damage Multiplier', desc: 'Multiplier for damage dealt to dinos by turrets', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'number', key: 'genericXpMultiplier', label: 'Generic XP Multiplier', desc: 'Multiplier for generic experience gain', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'number', key: 'specialXpMultiplier', label: 'Special XP Multiplier', desc: 'Multiplier for special action experience gain', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'number', key: 'fishingLootQualityMultiplier', label: 'Fishing Loot Quality', desc: 'Multiplier for fishing loot quality. WARNING: High values can cause item requirements to overflow and break loot tables.', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'number', key: 'supplyCrateLootQualityMultiplier', label: 'Supply Crate Loot Quality', desc: 'Multiplier for supply crate loot quality. WARNING: Values above 2.0 can glitch beaver dams (no cementing paste), alphas (no loot), wyverns (no milk), and cause drops to despawn.', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'number', key: 'globalSpoilingTimeMultiplier', label: 'Global Spoiling Time', desc: 'Global multiplier for food spoiling speed', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'number', key: 'globalItemDecompositionTimeMultiplier', label: 'Global Item Decomposition Time', desc: 'Global multiplier for item decomposition time on floor', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'rates', type: 'number', key: 'globalCorpseDecompositionTimeMultiplier', label: 'Global Corpse Decomposition Time', desc: 'Global multiplier for corpse decomposition time on floor', step: 0.1 },

    // AGRICULTURE - Game.ini
    { file: 'Game.ini', tab: 'rates', type: 'number', key: 'cropGrowthSpeedMultiplier', label: 'Crop Growth Speed', desc: 'Crop growth speed multiplier', step: 0.1 },
    { file: 'Game.ini', tab: 'rates', type: 'number', key: 'cropDecaySpeedMultiplier', label: 'Crop Decay Speed', desc: 'Crop decay speed multiplier', step: 0.1 },
    { file: 'Game.ini', tab: 'rates', type: 'number', key: 'poopIntervalMultiplier', label: 'Poop Interval', desc: 'How often dinos and players poop', step: 0.1 },
    { file: 'Game.ini', tab: 'rates', type: 'number', key: 'layEggIntervalMultiplier', label: 'Lay Egg Interval', desc: 'How often dinos lay eggs', step: 0.1 },
    { file: 'Game.ini', tab: 'rates', type: 'number', key: 'hairGrowthSpeedMultiplier', label: 'Hair Growth Speed', desc: 'How fast player hair grows', step: 0.1 },

    // PLAYER - GameUserSettings.ini
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'allowThirdPersonPlayer', label: 'Allow Third Person' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'serverCrosshair', label: 'Show Crosshair' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'showMapPlayerLocation', label: 'Show Player on Map' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'playerCharacterFoodDrainMultiplier', label: 'Player Food Drain', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'playerCharacterWaterDrainMultiplier', label: 'Player Water Drain', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'playerCharacterStaminaDrainMultiplier', label: 'Player Stamina Drain', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'playerCharacterHealthRecoveryMultiplier', label: 'Player Health Recovery', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'playerResistanceMultiplier', label: 'Player Resistance', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'playerDamageMultiplier', label: 'Player Damage', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'playerHarvestingDamageMultiplier', label: 'Player Harvesting Damage Multiplier', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'craftingSkillBonusMultiplier', label: 'Crafting Skill Bonus Multiplier', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'nonPermanentDiseases', label: 'Non-Permanent Diseases', desc: 'Diseases will be cured upon respawning' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'preventDiseases', label: 'Prevent Diseases', desc: 'Completely disables sickness and swamp fever' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'bUseCorpseLocator', label: 'Use Corpse Locator', desc: 'Shows a green beam of light indicating where you died' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'bShowStatusTypes', label: 'Show Status Types', desc: 'Shows buffs/debuffs icons on the HUD' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'bAllowUnlimitedRespecs', label: 'Allow Unlimited Respecs', desc: 'Allows consuming Mindwipe Tonic without cooldown' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'showFloatingDamageText', label: 'Show Floating Damage Text', desc: 'Displays RPG-style damage numbers' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'allowFlyingStaminaRecovery', label: 'Flyer Stamina Recovery', desc: 'Allows flyers to regain stamina when standing on top of them in mid-air' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'allowFlyerCarryPve', label: 'Allow Flyer Carry in PvE' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'dinoDamageMultiplier', label: 'Dino Damage', desc: 'Global wild/tamed damage multiplier', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'dinoResistanceMultiplier', label: 'Dino Resistance', desc: 'Lower means dinos take less damage', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'dinoCharacterFoodDrainMultiplier', label: 'Dino Food Drain', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'dinoCharacterHealthRecoveryMultiplier', label: 'Dino Health Recovery', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'wildDinoTorporDrainMultiplier', label: 'Wild Dino Torpor Drain', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'tamedDinoTorporDrainMultiplier', label: 'Tamed Dino Torpor Drain', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'tamedDinoCharacterFoodDrainMultiplier', label: 'Tamed Dino Food Drain', desc: 'Multiplier for tamed dino food consumption rate', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'wildDinoCharacterFoodDrainMultiplier', label: 'Wild Dino Food Drain', desc: 'Multiplier for wild dino food consumption rate', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'dinoCountMultiplier', label: 'Dino Count Multiplier', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'maxTamedDinos', label: 'Max Tamed Dinos (Global)' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'maxPersonalTamedDinos', label: 'Max Personal Tamed Dinos' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'allowUnclaimDinos', label: 'Allow Unclaim Dinos' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'disableDinoBreeding', label: 'Disable Dino Breeding' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'useDinoLevelUpAnimations', label: 'Use Dino Level-Up Animations' },
    { file: 'Game.ini', tab: 'player', type: 'number', key: 'maxFallSpeedMultiplier', label: 'Max Fall Speed Multiplier', desc: 'Global limit for fall acceleration speed', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'dinoCharacterStaminaDrainMultiplier', label: 'Dino Stamina Drain Multiplier', desc: 'Multiplier for dino stamina drain rate', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'tamedDinoDamageMultiplier', label: 'Tamed Dino Damage Multiplier', desc: 'Multiplier for damage dealt by tamed dinos', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'tamedDinoResistanceMultiplier', label: 'Tamed Dino Resistance Multiplier', desc: 'Multiplier for resistance (damage taken) of tamed dinos', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'raidDinoCharacterFoodDrainMultiplier', label: 'Raid Dino Food Drain Multiplier', desc: 'Multiplier for food drain of raid/titan class dinos', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'passiveTameIntervalMultiplier', label: 'Passive Tame Interval Multiplier', desc: 'Multiplier for passive taming interval', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'number', key: 'personalTamedDinosSaddleStructureCost', label: 'Personal Tamed Dino Saddle Structure Cost', desc: 'Structure cost modifier for platforms on personal tames', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'bUseTameLimitForStructuresOnly', label: 'Use Tame Limit For Structures Only', desc: 'Restrict tame limits rules to structure-carrying saddles only' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'bAllowRaidDinoFeeding', label: 'Allow Raid Dino Feeding', desc: 'Allow feeding raid/titan dinos so they don\'t starve' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'forceAllowCaveFlyers', label: 'Force Allow Cave Flyers', desc: 'Allow riding flyers inside caves' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'bForceCanRideFliers', label: 'Force Can Ride Fliers (Genesis / Restricted Maps)', desc: 'Allow riding flyers on Genesis: Part 1 and other flyer-restricted maps (bForceCanRideFliers)' },
    { file: 'Game.ini', tab: 'player', type: 'toggle', key: 'preventDinoMateBoost', label: 'Prevent Dino Mate Boost', desc: 'Disables mate boosting stat improvements for wild and tamed dinos' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'disableDinoDecayPve', label: 'Disable Dino Decay (PvE)', desc: 'Disable decay timer for tames in PvE mode' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'disableDinoDecayPvp', label: 'Disable Dino Decay (PvP)', desc: 'Disable decay timer for tames in PvP mode' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'allowDinoLevelUpAnimation', label: 'Allow Dino Level-Up Animation', desc: 'Plays the leveling-up sound/particles on dino level-up' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'bAllowFlyingStaminaRecovery', label: 'Allow Flying Stamina Recovery', desc: 'Allows flyers to regenerate stamina in mid-air when standing on them' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'bAllowMultipleAttachedC4', label: 'Allow Multiple Attached C4', desc: 'Allow sticking multiple C4 explosives to a single entity' },
    { file: 'Game.ini', tab: 'player', type: 'toggle', key: 'bAllowFlyerSpeedLeveling', label: 'Allow Flyer Speed Leveling', desc: 'Allow players to allocate stats into flyer speed' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'bAllowUnclaimDinos', label: 'Allow Unclaim Dinos (b)', desc: 'Enables or disables unclaiming dinos' },
    { file: 'Game.ini', tab: 'player', type: 'toggle', key: 'bDisableDinoRiding', label: 'Disable Dino Riding', desc: 'Disable dino riding' },
    { file: 'Game.ini', tab: 'player', type: 'toggle', key: 'bDisableDinoTaming', label: 'Disable Dino Taming', desc: 'Disable taming' },
    { file: 'Game.ini', tab: 'player', type: 'toggle', key: 'bDisableDinoBreeding', label: 'Disable Dino Breeding (b)', desc: 'Disable dino breeding' },
    { file: 'Game.ini', tab: 'player', type: 'array', key: 'dinoSpawnWeightMultipliers', label: 'Dino Spawn Weight Multipliers', desc: 'Customize spawn rate and limit multipliers for specific dino classes.', template: { DinoNameTag: { label: 'Dino Tag/Name', placeholder: 'Dodo' }, SpawnLimitPercentage: { label: 'Spawn Limit %', placeholder: '1.0' }, SpawnWeightMultiplier: { label: 'Spawn Weight Mult', placeholder: '1.0' }, OverrideSpawnLimitPercentage: { label: 'Override Limit % (True/False)', placeholder: 'True' } } },
    { file: 'Game.ini', tab: 'player', type: 'array', key: 'dinoClassDamageMultipliers', label: 'Wild Dino Damage Multipliers', desc: 'Adjust damage dealt by specific wild dino classes.', template: { ClassName: { label: 'Dino Class Name', placeholder: 'Dodo_Character_BP_C' }, Multiplier: { label: 'Damage Multiplier', placeholder: '1.0' } } },
    { file: 'Game.ini', tab: 'player', type: 'array', key: 'dinoClassResistanceMultipliers', label: 'Wild Dino Resistance Multipliers', desc: 'Adjust resistance (damage taken) for specific wild dino classes (lower = more resistant).', template: { ClassName: { label: 'Dino Class Name', placeholder: 'Dodo_Character_BP_C' }, Multiplier: { label: 'Resistance Multiplier', placeholder: '1.0' } } },
    { file: 'Game.ini', tab: 'player', type: 'array', key: 'tamedDinoClassDamageMultipliers', label: 'Tamed Dino Damage Multipliers', desc: 'Adjust damage dealt by specific tamed dino classes.', template: { ClassName: { label: 'Dino Class Name', placeholder: 'Dodo_Character_BP_C' }, Multiplier: { label: 'Damage Multiplier', placeholder: '1.0' } } },
    { file: 'Game.ini', tab: 'player', type: 'array', key: 'tamedDinoClassResistanceMultipliers', label: 'Tamed Dino Resistance Multipliers', desc: 'Adjust resistance (damage taken) for specific tamed dino classes (lower = more resistant).', template: { ClassName: { label: 'Dino Class Name', placeholder: 'Dodo_Character_BP_C' }, Multiplier: { label: 'Resistance Multiplier', placeholder: '1.0' } } },
    { file: 'Game.ini', tab: 'dino_control', type: 'dino_spawns', key: 'npcReplacements', label: 'NPC Replacements', desc: 'Visual editor for overriding dinosaur spawns.' },
    { file: 'Game.ini', tab: 'advanced', type: 'loot_crates', key: 'configOverrideSupplyCrateItems', label: 'Supply Crate Overrides', desc: 'Visual editor for customizing loot crate drops.' },
    { file: 'Game.ini', tab: 'player', type: 'textarea', key: 'preventDinoTameClassNames', label: 'Prevent Dino Taming Classes', desc: 'List of dino class names that cannot be tamed. Enter one class name per line.' },
    { file: 'GameUserSettings.ini', tab: 'player', type: 'toggle', key: 'useSingleplayerSettings', label: 'Use Singleplayer Settings', desc: 'Applies singleplayer stat/rate overrides to scale for solo play' },

    // BREEDING - Game.ini
    { file: 'Game.ini', tab: 'breeding', type: 'number', key: 'matingIntervalMultiplier', label: 'Mating Interval', desc: 'Lower means dinos can mate sooner', step: 0.1 },
    { file: 'Game.ini', tab: 'breeding', type: 'number', key: 'eggHatchSpeedMultiplier', label: 'Egg Hatch Speed', desc: 'Higher means faster hatching/gestation', step: 0.1 },
    { file: 'Game.ini', tab: 'breeding', type: 'number', key: 'babyMatureSpeedMultiplier', label: 'Baby Mature Speed', desc: 'Higher means babies grow faster', step: 0.1 },
    { file: 'Game.ini', tab: 'breeding', type: 'number', key: 'babyFoodConsumptionSpeedMultiplier', label: 'Baby Food Consumption', desc: 'Lower means babies eat less', step: 0.1 },
    { file: 'Game.ini', tab: 'breeding', type: 'number', key: 'babyCuddleIntervalMultiplier', label: 'Cuddle Interval', desc: 'Lower means imprint requests happen sooner', step: 0.1 },
    { file: 'Game.ini', tab: 'breeding', type: 'number', key: 'babyImprintAmountMultiplier', label: 'Imprint Amount', desc: 'Higher means more % per imprint', step: 0.1 },
    { file: 'Game.ini', tab: 'breeding', type: 'number', key: 'babyCuddleGracePeriodMultiplier', label: 'Cuddle Grace Period', step: 0.1 },
    { file: 'Game.ini', tab: 'breeding', type: 'number', key: 'babyCuddleLoseImprintQualitySpeedMultiplier', label: 'Imprint Quality Loss Speed', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'breeding', type: 'toggle', key: 'allowAnyoneBabyImprintCuddle', label: 'Anyone Can Imprint', desc: 'Allow tribe members to imprint babies' },
    { file: 'Game.ini', tab: 'breeding', type: 'number', key: 'mutagenLevelBoost', label: 'Mutagen Level Boost (Wild)' },
    { file: 'Game.ini', tab: 'breeding', type: 'number', key: 'mutagenLevelBoostBred', label: 'Mutagen Level Boost (Bred)' },
    { file: 'Game.ini', tab: 'breeding', type: 'number', key: 'maxImprintLimit', label: 'Max Imprint Limit', step: 0.1 },

    // STRUCTURES - GameUserSettings.ini
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'number', key: 'theMaxStructuresInRange', label: 'Max Structures in Range', desc: 'Engine limit for structures rendered at once' },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'number', key: 'perPlatformMaxStructuresMultiplier', label: 'Platform Saddle Limit Multiplier', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'number', key: 'structureDamageMultiplier', label: 'Structure Damage', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'number', key: 'structureResistanceMultiplier', label: 'Structure Resistance', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'toggle', key: 'disableStructureDecayPve', label: 'Disable PvE Decay' },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'number', key: 'structureDecayPeriodMultiplier', label: 'Structure Decay Period', desc: 'Higher means structures take longer to decay', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'number', key: 'pveDinoDecayPeriodMultiplier', label: 'PvE Dino Decay Period', desc: 'Higher means dinos take longer to decay in PvE', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'toggle', key: 'fastDecayUnsnappedCoreStructures', label: 'Fast Decay Unsnapped Core', desc: 'Causes unsnapped pillar/foundation core structures to decay quickly' },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'toggle', key: 'bAllowPlatformSaddleMultiFloors', label: 'Allow Platform Multi-Floors', desc: 'Enables building multi-floored layouts on platform saddles' },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'number', key: 'flyerPlatformMaxStructuresMultiplier', label: 'Flyer Platform Structure Limit', desc: 'Multiplier for structure limit specifically on flying platform saddles', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'number', key: 'autoDestroyOldStructuresMultiplier', label: 'Auto Destroy Old Structures Multiplier', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'toggle', key: 'pveAllowStructuresAtSupplyDrops', label: 'Allow Structures at Drops (PvE)' },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'toggle', key: 'autoDestroyDecayedDinos', label: 'Auto-Destroy Decayed Dinos' },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'toggle', key: 'bDisableStructurePlacementCollision', label: 'Disable Structure Placement Collision', desc: 'Allows structures to clip into terrain' },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'toggle', key: 'forceAllStructureLocking', label: 'Force All Structure Locking' },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'toggle', key: 'allowIntegratedSpinetAttachment', label: 'Allow S+ Integrated Structures' },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'toggle', key: 'enableExtraStructurePreventionVolumes', label: 'Extra Structure Prevention Volumes' },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'number', key: 'structurePickupTimeAfterPlacement', label: 'Structure Pickup Time Limit (Secs)', desc: 'Time window in seconds to pick up placed structures', step: 1.0 },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'number', key: 'structurePickupHoldDuration', label: 'Structure Pickup Hold Duration (Secs)', desc: 'Duration in seconds a player must hold key to pick up', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'toggle', key: 'ignoreLimitMaxStructuresInRangeTypeFlag', label: 'Ignore Range Limit for Type Flag', desc: 'Disable limits checks for max structures of specific types' },
    { file: 'GameUserSettings.ini', tab: 'structures', type: 'toggle', key: 'ignoreStructuresPreventionVolumes', label: 'Ignore Structure Prevention Volumes', desc: 'Disable spawn-prevention volume blocks for structures' },

    // PVP RULES
    { file: 'GameUserSettings.ini', tab: 'pvp', type: 'toggle', key: 'allowCaveBuildingPvp', label: 'Allow Cave Building (PvP)' },
    { file: 'GameUserSettings.ini', tab: 'pvp', type: 'toggle', key: 'disableRailgunPvp', label: 'Disable Railgun in PvP' },
    { file: 'GameUserSettings.ini', tab: 'pvp', type: 'toggle', key: 'enablePvpGamma', label: 'Enable PvP Gamma' },
    { file: 'GameUserSettings.ini', tab: 'pvp', type: 'toggle', key: 'PreventOfflinePvP', label: 'Prevent Offline PvP', desc: 'Makes structures and dinos invulnerable when tribe is offline' },
    { file: 'GameUserSettings.ini', tab: 'pvp', type: 'number', key: 'PreventOfflinePvPInterval', label: 'Offline PvP Prevention Interval', desc: 'Time in seconds after logout before protection activates', step: 1.0 },
    { file: 'GameUserSettings.ini', tab: 'pvp', type: 'toggle', key: 'pvpStructureDecay', label: 'PvP Structure Decay' },
    { file: 'GameUserSettings.ini', tab: 'pvp', type: 'toggle', key: 'pvpDinoDecay', label: 'PvP Dino Decay' },
    { file: 'GameUserSettings.ini', tab: 'pvp', type: 'number', key: 'globalPoweredBatteryDurabilityDecreasePerSecond', label: 'Battery Durability Decrease/Sec', step: 0.1 },
    { file: 'Game.ini', tab: 'general', type: 'toggle', key: 'bDisableFriendlyFire', label: 'Disable Friendly Fire', desc: 'Prevents damaging tribe members and owned tames' },
    { file: 'GameUserSettings.ini', tab: 'pvp', type: 'toggle', key: 'allowCryoCooldownOnPvE', label: 'Allow Cryo Cooldown on PvE', desc: 'Enables cryo sickness cooldown on PvE' },
    { file: 'GameUserSettings.ini', tab: 'pvp', type: 'toggle', key: 'disableCryopodFridgeRequirement', label: 'Disable Cryo Fridge Requirement', desc: 'Allows deploying dinos without requiring a nearby powered Cryofridge' },
    { file: 'GameUserSettings.ini', tab: 'pvp', type: 'toggle', key: 'allowCryoFridgeOnSaddle', label: 'Allow Cryofridge on Saddles / Rafts', desc: 'Allows placing Cryofridges on platform saddles and rafts' },
    { file: 'GameUserSettings.ini', tab: 'pvp', type: 'toggle', key: 'disableCryopodEnemyCheck', label: 'Disable Cryopod Enemy Check', desc: 'Allows deploying cryopods even if enemies are nearby' },
    { file: 'GameUserSettings.ini', tab: 'pvp', type: 'toggle', key: 'enableCryoSicknessPvp', label: 'Enable Cryo Sickness (PvP)', desc: 'Enables cryo sickness cooldown effects on PvP' },
    { file: 'GameUserSettings.ini', tab: 'pvp', type: 'number', key: 'pvpZoneStructureDamageMultiplier', label: 'PvP Zone Structure Damage', desc: 'Damage multiplier for structures inside PvP zones', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'pvp', type: 'number', key: 'structureDamageRepairCooldown', label: 'Structure Repair Cooldown (s)', desc: 'Cooldown in seconds after structure is damaged before it can be repaired', step: 1.0 },

    // TRIBE - GameUserSettings.ini
    { file: 'GameUserSettings.ini', tab: 'tribe', type: 'toggle', key: 'preventTribeAlliances', label: 'Prevent Tribe Alliances' },
    { file: 'GameUserSettings.ini', tab: 'tribe', type: 'toggle', key: 'allowTribeAlliance', label: 'Allow Tribe Alliances' },
    { file: 'GameUserSettings.ini', tab: 'tribe', type: 'toggle', key: 'allowTribeWarfare', label: 'Allow Tribe Warfare' },
    { file: 'GameUserSettings.ini', tab: 'tribe', type: 'number', key: 'maxTribeLogs', label: 'Max Tribe Logs' },
    { file: 'GameUserSettings.ini', tab: 'tribe', type: 'number', key: 'maxNumberOfPlayersInTribe', label: 'Max Players per Tribe (0 = no limit)' },

    // TRANSFER - GameUserSettings.ini
    { file: 'GameUserSettings.ini', tab: 'transfer', type: 'number', key: 'maxTributeDinos', label: 'Max Tribute Dinos' },
    { file: 'GameUserSettings.ini', tab: 'transfer', type: 'number', key: 'maxTributeItems', label: 'Max Tribute Items' },
    { file: 'GameUserSettings.ini', tab: 'transfer', type: 'toggle', key: 'noTributeDownloads', label: 'No Tribute Downloads' },
    { file: 'GameUserSettings.ini', tab: 'transfer', type: 'toggle', key: 'preventDownloadSurvivors', label: 'Prevent Download Survivors' },
    { file: 'GameUserSettings.ini', tab: 'transfer', type: 'toggle', key: 'preventDownloadItems', label: 'Prevent Download Items' },
    { file: 'GameUserSettings.ini', tab: 'transfer', type: 'toggle', key: 'preventDownloadDinos', label: 'Prevent Download Dinos' },
    { file: 'GameUserSettings.ini', tab: 'transfer', type: 'toggle', key: 'preventUploadSurvivors', label: 'Prevent Upload Survivors' },
    { file: 'GameUserSettings.ini', tab: 'transfer', type: 'toggle', key: 'preventUploadItems', label: 'Prevent Upload Items' },
    { file: 'GameUserSettings.ini', tab: 'transfer', type: 'toggle', key: 'preventUploadDinos', label: 'Prevent Upload Dinos' },
    { file: 'GameUserSettings.ini', tab: 'transfer', type: 'toggle', key: 'crossarkAllowForeignDinoDownloads', label: 'CrossARK Allow Foreign Dino Downloads' },
    { file: 'GameUserSettings.ini', tab: 'transfer', type: 'toggle', key: 'disableCustomFoldersInTributeInventories', label: 'Disable Custom Folders in Tributes', desc: 'Disables creating custom folders in obelisk/tribute inventories' },

    // ENVIRONMENT - GameUserSettings.ini
    { file: 'GameUserSettings.ini', tab: 'environment', type: 'number', key: 'dayCycleSpeedScale', label: 'Day Cycle Speed', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'environment', type: 'number', key: 'dayTimeSpeedScale', label: 'Day Time Speed', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'environment', type: 'number', key: 'nightTimeSpeedScale', label: 'Night Time Speed', step: 0.1 },
    { file: 'Game.ini', tab: 'environment', type: 'number', key: 'spoilingTimeMultiplier', label: 'Spoiling Time Multiplier', step: 0.1 },
    { file: 'Game.ini', tab: 'environment', type: 'number', key: 'itemDecompositionTimeMultiplier', label: 'Item Decomposition Time', step: 0.1 },
    { file: 'Game.ini', tab: 'environment', type: 'number', key: 'corpseDecompositionTimeMultiplier', label: 'Corpse Decomposition Time', step: 0.1 },
    { file: 'Game.ini', tab: 'environment', type: 'number', key: 'cropGrowthSpeedMultiplier', label: 'Crop Growth Speed', step: 0.1 },
    { file: 'Game.ini', tab: 'environment', type: 'number', key: 'cropDecaySpeedMultiplier', label: 'Crop Decay Speed', step: 0.1 },
    { file: 'Game.ini', tab: 'environment', type: 'number', key: 'layEggIntervalMultiplier', label: 'Lay Egg Interval', step: 0.1 },
    { file: 'Game.ini', tab: 'environment', type: 'number', key: 'poopIntervalMultiplier', label: 'Poop Interval', step: 0.1 },
    { file: 'Game.ini', tab: 'environment', type: 'number', key: 'hairGrowthSpeedMultiplier', label: 'Hair Growth Speed', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'environment', type: 'number', key: 'resourceNoReplenishRadiusPlayers', label: 'Resource No Replenish Radius (Players)', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'environment', type: 'number', key: 'resourceNoReplenishRadiusStructures', label: 'Resource No Replenish Radius (Structures)', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'environment', type: 'number', key: 'killXpMultiplier', label: 'Kill XP Multiplier', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'environment', type: 'number', key: 'harvestXpMultiplier', label: 'Harvest XP Multiplier', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'environment', type: 'number', key: 'craftXpMultiplier', label: 'Craft XP Multiplier', step: 0.1 },

    // ENGRAMS & CRAFTING
    { file: 'GameUserSettings.ini', tab: 'engrams', type: 'toggle', key: 'autoUnlockAllEngrams', label: 'Auto Unlock All Engrams', desc: 'Automatically unlocks all engrams as players level up.' },
    { file: 'GameUserSettings.ini', tab: 'engrams', type: 'toggle', key: 'onlyAllowSpecifiedEngrams', label: 'Only Allow Specified Engrams', desc: 'If enabled, locks all engrams except those specifically allowed.' },
    { file: 'GameUserSettings.ini', tab: 'engrams', type: 'toggle', key: 'bAllowUnlimitedRespecs', label: 'Allow Unlimited Respecs', desc: 'Allows consuming Mindwipe Tonic without cooldown.' },
    { file: 'GameUserSettings.ini', tab: 'engrams', type: 'number', key: 'itemStackSizeMultiplier', label: 'Item Stack Size Multiplier', desc: 'Global multiplier for all item stack sizes.', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'engrams', type: 'number', key: 'customRecipeEffectivenessMultiplier', label: 'Custom Recipe Effectiveness', desc: 'Multiplier for the effectiveness of custom crafted food/drink recipes.', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'engrams', type: 'number', key: 'customRecipeSkillMultiplier', label: 'Custom Recipe Crafting Skill Effect', desc: 'Multiplier for the impact of crafting skill on custom recipe stats.', step: 0.1 },
    { file: 'Game.ini', tab: 'engrams', type: 'engram_entries', key: 'overrideNamedEngramEntries', label: 'Engram Overrides' },
    { file: 'Game.ini', tab: 'engrams', type: 'crafting_costs', key: 'configOverrideItemCraftingCosts', label: 'Crafting Cost Overrides' },

    // ADMIN - GameUserSettings.ini
    { file: 'GameUserSettings.ini', tab: 'admin', type: 'text', key: 'adminList', label: 'Admin Steam IDs', desc: 'Warning: ARK dedicated servers do not support multiple IDs here (it will delete any after the first comma). For multiple admins, please use the Player Management tab to add them to AllowedCheaterSteamIDs.txt' },
    { file: 'GameUserSettings.ini', tab: 'admin', type: 'text', key: 'badWordFilter', label: 'Bad Word Filter', desc: 'Comma separated' },
    { file: 'GameUserSettings.ini', tab: 'admin', type: 'toggle', key: 'enableCreativeMode', label: 'Enable Creative Mode' },
    { file: 'GameUserSettings.ini', tab: 'admin', type: 'toggle', key: 'enableExclusiveJoin', label: 'Enable Exclusive Join Mode', desc: 'Launches the server with -exclusivejoin. Only players in the Exclusive Join list will be allowed to join.' },
    { file: 'GameUserSettings.ini', tab: 'admin', type: 'toggle', key: 'serverForceNoHud', label: 'Force No HUD' },
    { file: 'GameUserSettings.ini', tab: 'admin', type: 'number', key: 'kickIdlePlayerPeriod', label: 'Kick Idle Player Period (Secs)' },
    { file: 'GameUserSettings.ini', tab: 'admin', type: 'number', key: 'destroyTamesOverLevelClamp', label: 'Destroy Tames Over Level Clamp', desc: '0 = disabled' },
    { file: 'GameUserSettings.ini', tab: 'admin', type: 'text', key: 'SpectatorPassword', label: t('ase.configEditor.spectatorPassword', 'Spectator Password'), desc: 'Password required to use spectator mode' },
    { file: 'GameUserSettings.ini', tab: 'admin', type: 'toggle', key: 'useSecureSpawnRules', label: 'Use Secure Spawn Rules' },
    { file: 'GameUserSettings.ini', tab: 'admin', type: 'toggle', key: 'useItemDupeCheck', label: 'Use Item Dupe Check' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'globalVoiceChat', label: 'Global Voice Chat', desc: 'Allows everyone to hear voice communications across the map' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'proximityVoiceChat', label: 'Proximity Voice Chat', desc: 'Restricts voice chat to nearby players only' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'alwaysNotifyPlayerJoined', label: 'Notify Player Joined', desc: 'Shows a broadcast notification when a player connects' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'alwaysNotifyPlayerLeft', label: 'Notify Player Left', desc: 'Shows a broadcast notification when a player disconnects' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'serverAdminCommandLogging', label: 'Log Admin Commands', desc: 'Logs all admin command usages to server logs and chat' },
    { file: 'GameUserSettings.ini', tab: 'admin', type: 'toggle', key: 'secureSendArkPayload', label: 'Secure Send ARK Payload', desc: 'Enforces secure validation of network transmission payloads' },
    { file: 'GameUserSettings.ini', tab: 'admin', type: 'text', key: 'culture', label: 'Server Localization/Culture', desc: 'Sets the server localization/culture code (e.g. en, de, fr)' },

    // ADVANCED - GameUserSettings.ini
    { file: 'GameUserSettings.ini', tab: 'advanced', type: 'toggle', key: 'disableWeatherFog', label: 'Disable Fog' },
    {
      file: 'GameUserSettings.ini', tab: 'advanced', type: 'select', key: 'activeEvent', label: 'Active Event', desc: 'Predefined holiday events', options: [
        { label: 'None', value: '' },
        { label: 'Easter', value: 'Easter' },
        { label: 'Summer', value: 'Summer' },
        { label: 'Winter Wonderland', value: 'WinterWonderland' },
        { label: 'Fear Evolved (Halloween)', value: 'FearEvolved' },
        { label: 'Turkey Trial (Thanksgiving)', value: 'TurkeyTrial' },
        { label: 'Valentine', value: 'Valentine' },
        { label: 'Anniversary', value: 'Anniversary' }
      ]
    },
    { file: 'GameUserSettings.ini', tab: 'advanced', type: 'text', key: 'launcherArgs', label: 'Custom Launcher Args', desc: 'Additional command line arguments' },
    { file: 'GameUserSettings.ini', tab: 'advanced', type: 'toggle', key: 'useAllAvailableCores', label: 'Use All Cores' },
    { file: 'GameUserSettings.ini', tab: 'advanced', type: 'toggle', key: 'useLowMemory', label: 'Low Memory Mode' },
    { file: 'GameUserSettings.ini', tab: 'advanced', type: 'toggle', key: 'noBattleEye', label: 'Disable BattlEye (Launcher Arg)' },
    { file: 'GameUserSettings.ini', tab: 'advanced', type: 'toggle', key: 'enableAutomanagedMods', label: 'Enable Auto-Managed Mods (Server CMD)', desc: 'If enabled, the server downloads/updates mods via a popup command prompt on startup. Disable to download/install mods silently via the manager.' },
    { file: 'GameUserSettings.ini', tab: 'advanced', type: 'text', key: 'activeMods', label: 'Active Mods', desc: 'Comma-separated Workshop IDs' },
    { file: 'GameUserSettings.ini', tab: 'advanced', type: 'number', key: 'eventColorsChanceOverride', label: 'Event Colors Chance Override', desc: 'Chance factor override for custom event dinosaur color spawns', step: 0.01 },
    { file: 'GameUserSettings.ini', tab: 'advanced', type: 'number', key: 'ragnarokVolcanoIntensity', label: 'Ragnarok Volcano Intensity', desc: 'Volcano eruption intensity multiplier (Ragnarok map)', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'advanced', type: 'number', key: 'ragnarokVolcanoInterval', label: 'Ragnarok Volcano Interval', desc: 'Eruption frequency interval in seconds (0 = default)', step: 1.0 },
    { file: 'GameUserSettings.ini', tab: 'advanced', type: 'toggle', key: 'enableRagnarokSettings', label: 'Enable Ragnarok Volcano Settings', desc: 'Enables active volcano mechanics on Ragnarok' },
    { file: 'GameUserSettings.ini', tab: 'advanced', type: 'toggle', key: 'useFjordurTraversalBuff', label: 'Use Fjordur Traversal Buff', desc: 'Enables teleportation traversal mechanics on Fjordur' },
    { file: 'GameUserSettings.ini', tab: 'advanced', type: 'toggle', key: 'enableFjordurSettings', label: 'Enable Fjordur Specific Settings', desc: 'Enables custom mechanics on Fjordur' },
    { file: 'GameUserSettings.ini', tab: 'advanced', type: 'number', key: 'adjustableMutagenSpawnDelayMultiplier', label: 'Adjustable Mutagen Spawn Delay Multiplier', desc: 'Delay multiplier for spawn rates of mutagen resources', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'advanced', type: 'number', key: 'maxHexagonsPerCharacter', label: 'Max Hexagons Per Character', desc: 'Genesis hexagon token max cap', step: 1000.0 },
    { file: 'GameUserSettings.ini', tab: 'advanced', type: 'number', key: 'hexagonRewardMultiplier', label: 'Hexagon Reward Multiplier', desc: 'Multiplier for Genesis hexagon tokens earned from missions', step: 0.1 },
    { file: 'Game.ini', tab: 'advanced', type: 'text', key: 'harvestResourceItemAmountClassMultipliers', label: 'Harvest Resource Item Amount Class Multipliers', desc: 'Advanced class-level harvest multipliers override string (semicolon-separated)' },

    // SERVER OPTIONS - GameUserSettings.ini (Classic ASM features)
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'useBanListUrl', label: 'Use Ban List URL', desc: 'Download server bans from a remote URL on startup' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'text', key: 'banListUrl', label: 'Ban List URL', desc: 'Remote URL pointing to banlist.txt' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'useDynamicConfigUrl', label: 'Use Dynamic Config URL', desc: 'Sync configuration dynamically from a remote URL' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'text', key: 'customDynamicConfigUrl', label: 'Dynamic Config URL', desc: 'Remote URL pointing to dynamic config file' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'useCustomLiveTuningUrl', label: 'Use Custom Live Tuning URL', desc: 'Download custom live tuning params on boot' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'text', key: 'customLiveTuningUrl', label: 'Custom Live Tuning URL', desc: 'Remote URL pointing to live tuning file' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'text', key: 'badWordListUrl', label: 'Bad Word List URL', desc: 'Remote URL pointing to a list of censored words' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'text', key: 'badWordWhiteListUrl', label: 'Bad Word Whitelist URL', desc: 'Remote URL pointing to a list of allowed words' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'bFilterTribeNames', label: 'Filter Tribe Names', desc: 'Apply bad word filter to tribe names' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'bFilterCharacterNames', label: 'Filter Character Names', desc: 'Apply bad word filter to survivor names' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'bFilterChat', label: 'Filter Chat', desc: 'Apply bad word filter to chat messages' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'enableIdleTimeout', label: 'Enable Idle Timeout', desc: 'Kick players who remain idle' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'number', key: 'kickIdlePlayersPeriod', label: 'Idle Timeout Duration (Secs)', desc: 'Seconds before an idle player is kicked', step: 10.0 },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'noPlayervac', label: 'Disable Valve Anti-Cheat (VAC)', desc: 'Spawns server in insecure mode' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'noAntiSpeedHack', label: 'Disable Anti-Speed Hack Detection', desc: 'Turns off built-in player speed-hack checks' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'number', key: 'speedHackCpuBias', label: 'Anti-Speed Hack Bias', desc: 'Built-in anti-speed hack threshold scale', step: 0.1 },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'disableMovementValidation', label: 'Disable Player Move Physics Optimization', desc: 'Disables movement correction checks' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'outputServerLogToConsole', label: 'Output Server Log to Server Console', desc: 'Streams logging directly into terminal output' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'noHangDet', label: 'Disable Hang Detection', desc: 'Prevent server from restarting if it stops responding briefly' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'noDinos', label: 'No Dinos Mode', desc: 'Prevents any wild or tamed creatures from spawning' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'noUnderMeshChecking', label: 'Disable Under Mesh Checking', desc: 'Disables mesh exploitation prevention checks' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'noUnderMeshKilling', label: 'Disable Under Mesh Killing', desc: 'Prevents server from killing players who clip under mesh' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'enableVivox', label: 'Enable Vivox (In-Game Voice)', desc: 'Uses Vivox spatial sound engine instead of default' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'allowSharedConnections', label: 'Allow Shared Connections', desc: 'Allow multiple clients on the same IP' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'creatureUploadIssueProtection', label: 'Creature Upload Issue Protection', desc: 'Validates payloads when uploading characters' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'additionalDupeProtection', label: 'Additional Dupe Protection', desc: 'Enables deep item duping checking rules' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'secureItemDinoSpawningRules', label: 'Secure Item/Dino Spawning Rules', desc: 'Protects console commands from duplicate spawns' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'forceRespawnDinosOnStartup', label: 'Force Respawn Dinos on Startup', desc: 'Performs a wild dino wipe every boot' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'enableAutoForceRespawnDinos', label: 'Enable Auto Force Respawn Dinos', desc: 'Periodically wipes wild dinos to keep populations fresh' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'number', key: 'autoForceRespawnDinosInterval', label: 'Auto Force Respawn Interval (Hours)', desc: 'Interval between periodic dino wipes', step: 1.0 },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'forceDirectX10', label: 'Force DirectX 10', desc: 'Uses d3d10 instructions' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'forceShaderModel4', label: 'Force Shader Model 4', desc: 'Forces Shader Model 4 rendering limit' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'forceLowMemory', label: 'Force Low Memory Mode', desc: 'Reduces memory usage' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'forceNoManSky', label: 'Force No Man\'s Sky (Low Quality Sky)', desc: 'Disables advanced trueSky clouds' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'useNoMemoryBias', desc: 'Prevents caching in page pools', label: 'Use No Memory Bias' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'stasisKeepControllers', label: 'Stasis Keep Controllers', desc: 'Keeps AI controller structures cached in stasis grid' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'serverAllowAnsel', label: 'Server Allow Ansel', desc: 'Allows connected clients to capture high-fidelity 3D pictures' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'structureMemoryOptimizations', label: 'Structure Memory Optimizations', desc: 'Compacts structure assets memory footprint' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'structureStasisGrid', label: 'Structure Stasis Grid', desc: 'Optimizes stasis grid handling for faster loading' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'enableCrossplay', label: 'Enable Crossplay', desc: 'Allows Epic Games Store and Steam players to join together' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'enablePublicIpForEpic', label: 'Enable Public IP for Epic', desc: 'Resolves server\'s public IP automatically to prevent EGS time-outs' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'toggle', key: 'epicStorePlayersOnly', label: 'Epic Store Players Only', desc: 'Blocks Steam connections completely' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'text', key: 'alternateSaveDirectoryName', label: 'Alternate Save Directory Name', desc: 'Alternate folder name for server savegames' },
    { file: 'GameUserSettings.ini', tab: 'general', type: 'text', key: 'clusterDirectoryOverride', label: 'Cluster Directory Override', desc: 'Absolute custom path for cluster data files' },
    {
      file: 'GameUserSettings.ini', tab: 'general', type: 'select', key: 'serverLanguage', label: 'Server Language', desc: 'Forces server language',
      options: [
        { label: 'Default', value: '' },
        { label: 'English', value: 'en' },
        { label: 'French', value: 'fr' },
        { label: 'German', value: 'de' },
        { label: 'Italian', value: 'it' },
        { label: 'Spanish', value: 'es' },
        { label: 'Russian', value: 'ru' },
        { label: 'Portuguese', value: 'pt-BR' },
        { label: 'Simplified Chinese', value: 'zh' },
        { label: 'Traditional Chinese', value: 'zh-TW' },
        { label: 'Japanese', value: 'ja' },
        { label: 'Korean', value: 'ko' },
        { label: 'Polish', value: 'pl' },
        { label: 'Turkish', value: 'tr' }
      ]
    },
    { file: 'GameUserSettings.ini', tab: 'advanced', type: 'toggle', key: 'useClusterDirectoryOverride', label: 'Enable Cluster Directory Override', desc: 'Uses ClusterDirectoryOverride instead of default Save directory' },

    // SPAWN OVERRIDES - Game.ini
    { file: 'Game.ini', tab: 'advanced', type: 'textarea', key: 'configAddNpcSpawnEntriesContainer', label: 'Add NPC Spawn Entries Container', desc: 'Adds custom spawn entries. One entry per line.' },
    { file: 'Game.ini', tab: 'advanced', type: 'textarea', key: 'configSubtractNpcSpawnEntriesContainer', label: 'Subtract NPC Spawn Entries Container', desc: 'Removes specific spawn entries. One entry per line.' },
    { file: 'Game.ini', tab: 'advanced', type: 'textarea', key: 'configOverrideNpcSpawnEntriesContainer', label: 'Override NPC Spawn Entries Container', desc: 'Overrides specific spawn entries. One entry per line.' },
  ].map(f => ({
    ...f,
    label: t(`ase.configEditor.fields.${f.key}.label`, f.label),
    desc: f.desc ? t(`ase.configEditor.fields.${f.key}.desc`, f.desc) : f.desc,
    options: f.options?.map(o => ({ ...o, label: t(`ase.configEditor.options.${f.key}.${o.value || 'none'}`, o.label) })),
  })), [t]);
  const handleSaveCurrentAsPreset = useCallback((name: string, description: string) => {
    const gusSettings: Record<string, string> = {};
    const gameSettings: Record<string, string> = {};

    schema.forEach(field => {
      const val = config[field.key as keyof AseGameConfig];
      if (val !== undefined && val !== null) {
        const valStr = Array.isArray(val) ? JSON.stringify(val) : String(val);
        const presetKey = field.key.charAt(0).toUpperCase() + field.key.slice(1);
        if (field.file === 'GameUserSettings.ini') {
          gusSettings[presetKey] = valStr;
        } else {
          gameSettings[presetKey] = valStr;
        }
      }
    });

    const preset: ConfigPreset = {
      id: `custom_${Date.now()}`,
      name,
      description,
      icon: '⚙️',
      color: 'from-amber-500 to-orange-500',
      settings: {
        GameUserSettings: gusSettings,
        Game: gameSettings
      }
    };

    saveCustomPreset(preset);
    setCurrentPreset(preset.id);
    toast.success(t('configEditor.toasts.presetSaved', 'Preset saved successfully'));
  }, [config, schema]);

  const getMatchCount = useCallback((tabId: string, file: string) => {
    if (!searchQuery) return 0;
    const query = searchQuery.toLowerCase();

    // Support smart keywords for custom/utility tabs not present in schema
    if (tabId === 'dino_control') {
      const dinoKeywords = ['spawn', 'dino', 'creature', 'npc', 'replace', 'tame', 'breed', 'multiplier', 'damage', 'resistance'];
      const matches = dinoKeywords.some(k => k.includes(query) || query.includes(k));
      return matches ? 1 : 0;
    }
    if (tabId === 'levels') {
      const levelKeywords = ['level', 'xp', 'experience', 'dino level', 'player level', 'max level'];
      const matches = levelKeywords.some(k => k.includes(query) || query.includes(k));
      return matches ? 1 : 0;
    }
    if (tabId === 'stats') {
      const statsKeywords = ['stat', 'multiplier', 'health', 'stamina', 'oxygen', 'food', 'water', 'weight', 'damage', 'speed', 'temperature', 'fortitude', 'crafting'];
      const matches = statsKeywords.some(k => k.includes(query) || query.includes(k));
      return matches ? 1 : 0;
    }
    if (tabId === 'diagnostics') {
      const diagKeywords = ['diagnostic', 'issue', 'validator', 'error', 'warning', 'validation'];
      const matches = diagKeywords.some(k => k.includes(query) || query.includes(k));
      return matches ? 1 : 0;
    }

    return schema.filter(field =>
      field.tab === tabId &&
      field.file === file &&
      (field.label?.toLowerCase().includes(query) ||
        field.key.toLowerCase().includes(query) ||
        field.desc?.toLowerCase().includes(query))
    ).length;
  }, [searchQuery, schema]);

  const tabMatchCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    if (!searchQuery) return counts;

    // 1. Count fields in schema
    schema.forEach(field => {
      const query = searchQuery.toLowerCase();
      const matchLabel = field.label?.toLowerCase().includes(query);
      const matchKey = field.key.toLowerCase().includes(query);
      const matchDesc = field.desc?.toLowerCase().includes(query);
      if (matchLabel || matchKey || matchDesc) {
        const key = `${field.tab}::${field.file}`;
        counts[key] = (counts[key] || 0) + 1;
      }
    });

    // 2. Add counts for custom/utility tabs
    const customTabs = [
      { id: 'dino_control', file: 'Game.ini' },
      { id: 'levels', file: 'Game.ini' },
      { id: 'stats', file: 'Game.ini' },
      { id: 'diagnostics', file: 'Utilities' }
    ];
    customTabs.forEach(t => {
      const count = getMatchCount(t.id, t.file);
      if (count > 0) {
        counts[`${t.id}::${t.file}`] = count;
      }
    });

    return counts;
  }, [searchQuery, schema, getMatchCount]);

  // Show all tabs in visual mode regardless of activeFile, so the user can configure everything seamlessly!
  const activeFileTabs = useMemo(() => {
    const validTabIds = new Set(schema.map(f => f.tab));
    validTabIds.add('environment');
    const list = tabs.filter(t =>
      validTabIds.has(t.id) ||
      t.id === 'stats' ||
      t.id === 'levels' ||
      t.id === 'dino_control'
    );
    list.push({ id: 'diagnostics', label: t('ase.configEditor.tabs.diagnostics', 'Diagnostics'), icon: <Database className="w-4 h-4" strokeWidth={1.5} /> });
    list.push({ id: 'players', label: t('ase.configEditor.tabs.players', 'Player Management'), icon: <Users className="w-4 h-4" strokeWidth={1.5} /> });
    return list;
  }, [schema, tabs]);

  useEffect(() => {
    // If the current tab isn't valid for the new activeFile, or if we switched to GameUserSettings.ini while on levels/stats/dino_control, switch to the first valid one
    const isInvalidTab = !activeFileTabs.some(t => t.id === activeTab);
    const isGameIniSpecificTab = (activeTab === 'levels' || activeTab === 'stats' || activeTab === 'dino_control') && activeFile === 'GameUserSettings.ini';

    if (isInvalidTab || isGameIniSpecificTab) {
      if (activeFileTabs.length > 0) {
        const fallbackTab = activeFileTabs.find(t => t.id !== 'levels' && t.id !== 'stats' && t.id !== 'dino_control') || activeFileTabs[0];
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setActiveTab(fallbackTab.id);
      }
    }
  }, [activeFile, activeFileTabs, activeTab]);

  useEffect(() => {
    if (location.state?.initialMode) {
      const mode = location.state.initialMode;
      if (mode === 'gus') handleSwitchViewMode('raw-gus');
      else if (mode === 'game') handleSwitchViewMode('raw-game');
      else handleSwitchViewMode(mode);
    }
  }, [location.state]);


  const renderField = (field: SchemaField) => {
    if (field.type === 'text') {
      return <TextInput key={field.key} file={field.file} label={field.label} value={config[field.key as keyof AseGameConfig] as string} onChange={v => update(field.key as keyof AseGameConfig, v)} desc={field.desc} />;
    }
    if (field.type === 'textarea') {
      const isArrayField = Array.isArray(config[field.key as keyof AseGameConfig]);
      let valStr = '';
      if (isArrayField) {
        let lines = (config[field.key as keyof AseGameConfig] as string[] || []);
        if (field.key === 'preventDinoTameClassNames') {
          lines = lines.map(s => s.replace(/^"+|"+$/g, ''));
        }
        valStr = lines.join('\n');
      } else {
        valStr = config[field.key as keyof AseGameConfig] as string || '';
      }

      return (
        <TextAreaInput
          key={field.key}
          idKey={field.key}
          file={field.file}
          label={field.label}
          value={valStr}
          onChange={v => {
            if (isArrayField) {
              const lines = v.split('\n').map(s => s.trim()).filter(s => s !== '');
              if (field.key === 'preventDinoTameClassNames') {
                update(field.key as keyof AseGameConfig, lines.map(line => {
                  const cleaned = line.replace(/^"+|"+$/g, '');
                  return `"${cleaned}"`;
                }));
              } else {
                update(field.key as keyof AseGameConfig, lines);
              }
            } else {
              update(field.key as keyof AseGameConfig, v);
            }
          }}
          desc={field.desc}
        />
      );
    }
    const renderWideCard = (wikiKey: string, content: React.ReactNode) => (
      <FieldWrapper
        key={field.key}
        label={field.label}
        description={field.desc}
        file={field.file}
        configKey={wikiKey}
        className="col-span-1 md:col-span-2"
      >
        {content}
      </FieldWrapper>
    );

    if (field.type === 'array') {
      const arrayVal = (config[field.key as keyof AseGameConfig] as string[]) || [];
      return renderWideCard(
        field.key,
        <ArrayEditor
          label=""
          value={arrayVal.join(',')}
          onChange={v => {
            const items = v.match(/\(([^)]+)\)/g) || [];
            update(field.key as keyof AseGameConfig, items);
          }}
          template={field.template || {}}
          fieldKey={field.key}
        />
      );
    }
    if (field.type === 'number') {
      return <NumberField key={field.key} configKey={field.key} file={field.file} label={field.label} value={config[field.key as keyof AseGameConfig] as number} onChange={v => update(field.key as keyof AseGameConfig, v)} desc={field.desc} step={field.step} />;
    }
    if (field.type === 'toggle') {
      return <Toggle key={field.key} configKey={field.key} file={field.file} label={field.label} value={config[field.key as keyof AseGameConfig] as boolean} onChange={v => update(field.key as keyof AseGameConfig, v)} desc={field.desc} />;
    }
    if (field.type === 'select') {
      return <SelectInput key={field.key} configKey={field.key} file={field.file} label={field.label!} value={config[field.key as keyof AseGameConfig] as string} onChange={v => update(field.key as keyof AseGameConfig, v)} desc={field.desc} options={field.options || []} />;
    }
    if (field.type === 'loot_crates') {
      const arrayVal = (config[field.key as keyof AseGameConfig] as string[]) || [];
      return renderWideCard(
        field.key,
        <LootCrateEditor
          value={arrayVal.join('\n')}
          onChange={v => {
            update(field.key as keyof AseGameConfig, v.split('\n'));
          }}
        />
      );
    }
    if (field.type === 'dino_spawns') {
      const arrayVal = (config[field.key as keyof AseGameConfig] as string[]) || [];
      return renderWideCard(
        field.key,
        <DinoSpawnEditor
          value={arrayVal.join('\n')}
          onChange={v => {
            update(field.key as keyof AseGameConfig, v.split('\n'));
          }}
        />
      );
    }
    if (field.type === 'engram_entries') {
      return renderWideCard(
        'OverrideNamedEngramEntries',
        <EngramOverridesEditor value={config.overrideNamedEngramEntries} onChange={(v: string) => update('overrideNamedEngramEntries', v)} />
      );
    }
    if (field.type === 'crafting_costs') {
      return renderWideCard(
        'ConfigOverrideItemCraftingCosts',
        <CraftingCostEditor value={config.configOverrideItemCraftingCosts} onChange={(v: string) => update('configOverrideItemCraftingCosts', v)} />
      );
    }
    return null;
  };

  const viewModeTabs = [
    { id: 'visual', label: t('ase.configEditor.viewModes.visual', 'Visual Editor'), icon: Sliders },
    { id: 'raw-gus', label: 'Raw GameUserSettings.ini', icon: FileText },
    { id: 'raw-game', label: 'Raw Game.ini', icon: FileText },
    { id: 'levels', label: t('ase.configEditor.tabs.levels', 'Level Generator'), icon: GraduationCap },
    { id: 'stats', label: t('ase.configEditor.tabs.stats', 'Stat Multipliers'), icon: BarChart3 },
    { id: 'diagnostics', label: t('ase.configEditor.tabs.diagnostics', 'Diagnostics'), icon: Database },
  ] as const;

  const sectionCardClass = 'bg-[var(--surface)] border border-[var(--border)] rounded-[12px] p-5';
  const checkboxRowClass = 'flex items-center gap-3 h-10 px-3 bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] rounded-[8px] cursor-pointer transition-colors duration-150 ease-unslop';

  return (
    <div className="theme-ase h-full min-h-0 flex flex-col bg-[var(--bg-primary)] text-[var(--text-primary)] rounded-[12px] overflow-hidden border border-[var(--border)]">
      {/* Header */}
      <div className="shrink-0 px-6 py-4 border-b border-[var(--border)] flex flex-col gap-4 bg-[var(--bg-deep)]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-4 min-w-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-[8px] border border-[var(--border)] flex items-center justify-center bg-[var(--surface)] overflow-hidden shrink-0">
                <img src={aseLogo} alt="ARK Survival Evolved" className="w-full h-full object-cover" />
              </div>
              <h2 className="text-lg font-medium tracking-tight text-[var(--text-primary)] truncate">
                {t('ase.configEditor.title', 'ASE Configuration')}
              </h2>
            </div>

            <PresetSelector
              onApplyPreset={handleApplyPreset}
              currentPreset={currentPreset}
              onSaveCurrentAsPreset={handleSaveCurrentAsPreset}
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <input type="file" accept=".ini" className="hidden" ref={fileInputRef} onChange={handleImportIni} />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-9 h-9 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors duration-150 ease-unslop cursor-pointer"
              title={t('ase.configEditor.importIni', 'Import INI')}
              aria-label={t('ase.configEditor.importIni', 'Import INI')}
            >
              <Download className="w-4 h-4" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              onClick={() => setConfig(defaultConfig)}
              className="w-9 h-9 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors duration-150 ease-unslop cursor-pointer"
              title={t('ase.configEditor.resetDefault', 'Reset Default')}
              aria-label={t('ase.configEditor.resetDefault', 'Reset Default')}
            >
              <RotateCcw className="w-4 h-4" strokeWidth={1.5} />
            </button>
            <a
              href="https://ark.wiki.gg/wiki/Server_configuration"
              target="_blank"
              rel="noreferrer"
              className="h-9 px-3 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-medium flex items-center gap-2 transition-colors duration-150 ease-unslop"
            >
              <ExternalLink className="w-4 h-4" strokeWidth={1.5} />
              <span>{t('configEditor.buttons.wiki', 'Wiki')}</span>
            </a>
            <button
              type="button"
              onClick={handleSave}
              disabled={isLoading}
              className="h-9 px-4 flex items-center gap-2 bg-[var(--game-accent)] hover:opacity-90 text-zinc-950 text-xs font-medium rounded-[8px] transition-[opacity,background-color] duration-150 ease-unslop disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {isLoading ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} /> : <Save className="w-4 h-4" strokeWidth={1.5} />}
              <span>{t('configEditor.buttons.save', 'Save Changes')}</span>
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div
          role="tablist"
          aria-label={t('ase.configEditor.title', 'ASE Configuration')}
          className="flex items-center gap-1 bg-[var(--bg-primary)] p-1 rounded-[10px] self-start border border-[var(--border)] max-w-full overflow-x-auto scrollbar-thin"
        >
          {viewModeTabs.map(tab => {
            const Icon = tab.icon;
            const isTabActive = viewMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isTabActive}
                onClick={() => handleSwitchViewMode(tab.id)}
                className={cn(
                  'h-8 px-3 rounded-[6px] text-xs font-medium transition-colors duration-150 ease-unslop flex items-center gap-2 shrink-0 border cursor-pointer',
                  isTabActive
                    ? 'bg-[var(--game-accent-soft)] border-[var(--game-accent-border)] text-[var(--game-accent-ink)]'
                    : 'bg-transparent border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                )}
              >
                <Icon className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        {['visual', 'levels', 'stats', 'diagnostics'].includes(viewMode) && (
          <>
            {/* Sidebar */}
            <div
              className={cn(
                'bg-[var(--bg-deep)] border-r border-[var(--border)] overflow-hidden h-full min-h-0 shrink-0 relative transition-[width,padding] duration-200 ease-unslop flex flex-col gap-5 p-4 pr-3',
                isSidebarCollapsed && 'w-0 p-0 border-r-0'
              )}
              style={{ width: isSidebarCollapsed ? 0 : `${sidebarWidth}px` }}
            >
              {!isSidebarCollapsed && (
                <>
                  <div className="shrink-0 relative group">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)] group-focus-within:text-[var(--game-accent-ink)] transition-colors duration-150 ease-unslop pointer-events-none" strokeWidth={1.5} />
                    <input
                      type="text"
                      placeholder={t('configEditor.placeholders.searchSettings', 'Search settings')}
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                      className="w-full h-9 pl-9 pr-3 bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] focus:border-[var(--game-accent)] rounded-[8px] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none transition-colors duration-150 ease-unslop"
                    />
                  </div>

                  <div className="space-y-5 overflow-y-auto flex-1 min-h-0 pr-1 custom-scrollbar">
                    {[
                      {
                        title: t('ase.configEditor.groupGus', 'GameUserSettings.ini (GUS)'),
                        ids: ['general', 'server_options', 'rates', 'player', 'pvp', 'structures', 'tribe', 'transfer', 'environment', 'admin', 'advanced', 'breeding', 'engrams'],
                        fileType: 'GameUserSettings.ini',
                      },
                      {
                        title: t('ase.configEditor.groupGame', 'Game.ini Settings'),
                        ids: ['breeding', 'engrams', 'environment', 'levels', 'stats', 'player', 'dino_control'],
                        fileType: 'Game.ini',
                      },
                      {
                        title: t('ase.configEditor.groupUtilities', 'Utilities'),
                        ids: ['diagnostics', 'players'],
                        fileType: 'Utilities',
                      }
                    ].map(group => {
                      const groupTabs = activeFileTabs.filter(t => {
                        if (!group.ids.includes(t.id as string)) return false;
                        if (!searchQuery) return true;
                        const matchCount = group.fileType === 'Utilities'
                          ? getMatchCount(t.id, 'Utilities')
                          : getMatchCount(t.id, group.fileType);
                        if (matchCount > 0) return true;
                        return t.label.toLowerCase().includes(searchQuery.toLowerCase());
                      });
                      if (groupTabs.length === 0) return null;
                      return (
                        <div key={group.title} className="flex flex-col gap-1 text-left">
                          <h3 className="text-xs font-medium text-[var(--text-muted)] px-3 mb-1">{group.title}</h3>
                          {groupTabs.map(tab => {
                            const isTabActive = activeTab === tab.id;
                            const isActive = isTabActive && (
                              (group.fileType === 'GameUserSettings.ini' && activeFile === 'GameUserSettings.ini') ||
                              (group.fileType === 'Game.ini' && activeFile === 'Game.ini') ||
                              group.fileType === 'Utilities'
                            );
                            const matchCount = getMatchCount(tab.id, group.fileType);
                            return (
                              <button
                                key={tab.id}
                                type="button"
                                onClick={() => {
                                  if (tab.id === 'levels' || tab.id === 'stats' || tab.id === 'diagnostics') {
                                    handleSwitchViewMode(tab.id);
                                  } else if (tab.id === 'players') {
                                    navigate('/ase/players', { state: { serverId: selectedServer } });
                                  } else {
                                    handleSwitchViewMode('visual');
                                    setActiveTab(tab.id);
                                    if (group.fileType === 'Game.ini') {
                                      setActiveFile('Game.ini');
                                    } else {
                                      setActiveFile('GameUserSettings.ini');
                                    }
                                  }
                                }}
                                className={cn(
                                  'flex items-center justify-between w-full px-3 h-9 rounded-[8px] text-xs font-medium transition-colors duration-150 ease-unslop border text-left cursor-pointer',
                                  isActive
                                    ? 'bg-[var(--game-accent-soft)] border-[var(--game-accent-border)] text-[var(--game-accent-ink)]'
                                    : 'bg-transparent border-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                                )}
                              >
                                <span className="flex items-center gap-2.5 min-w-0 truncate">
                                  <span className={cn('shrink-0', isActive ? 'text-[var(--game-accent-ink)]' : 'text-[var(--text-muted)]')}>
                                    {tab.icon}
                                  </span>
                                  <span className="truncate">{tab.label}</span>
                                </span>
                                {searchQuery && matchCount > 0 && (
                                  <span className={cn(
                                    'px-1.5 py-0.5 text-xs font-mono tabular-nums rounded-[4px] shrink-0',
                                    isActive ? 'bg-[var(--game-accent-soft)] text-[var(--game-accent-ink)]' : 'bg-[var(--surface)] text-[var(--text-secondary)] border border-[var(--border)]'
                                  )}>
                                    {matchCount}
                                  </span>
                                )}
                                {tab.id === 'diagnostics' && validationResult && validationResult.issues.length > 0 && (
                                  <span className={cn(
                                    'px-1.5 py-0.5 text-xs font-mono tabular-nums rounded-[4px] border shrink-0',
                                    validationResult.issues.some(i => i.severity === 'Error')
                                      ? 'bg-red-500/10 text-[var(--danger)] border-red-500/25'
                                      : 'bg-[var(--game-accent-soft)] text-[var(--game-accent-ink)] border-[var(--game-accent-border)]'
                                  )}>
                                    {validationResult.issues.length}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>

                  {/* Resize Handle */}
                  <div
                    className={cn(
                      'absolute top-0 right-0 w-1 h-full cursor-col-resize hover:bg-[var(--game-accent)]/50 transition-colors duration-150 ease-unslop z-10',
                      isResizing && 'bg-[var(--game-accent)]'
                    )}
                    onMouseDown={startResizing}
                  />
                </>
              )}
            </div>

            {/* Collapse/Expand Button */}
            <button
              type="button"
              onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
              className="absolute top-16 left-0 z-20 w-6 h-9 bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--border-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 ease-unslop flex items-center justify-center rounded-r-[8px] cursor-pointer"
              style={{ marginLeft: isSidebarCollapsed ? '0px' : `${sidebarWidth}px` }}
              aria-label={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {isSidebarCollapsed ? (
                <ChevronRight className="w-4 h-4" strokeWidth={1.5} />
              ) : (
                <ChevronLeft className="w-4 h-4" strokeWidth={1.5} />
              )}
            </button>
          </>
        )}

        {/* Content Area */}
        <div className="flex-1 min-h-0 overflow-y-auto bg-[var(--bg-primary)] py-6 pr-6 pl-10 scrollbar-thin">
          <AnimatePresence mode="wait">
            {isLoading && !config.sessionName ? (
              <motion.div
                key="loading"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18, ease: UNSLOP_EASE }}
                className="flex items-center justify-center h-full min-h-[300px]"
              >
                <div className="flex flex-col items-center gap-3">
                  <div className="w-10 h-10 rounded-[10px] bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center text-[var(--game-accent-ink)]">
                    <Loader2 className="w-5 h-5 animate-spin" strokeWidth={1.5} />
                  </div>
                  <span className="text-[var(--text-secondary)] text-sm font-medium">{t('configEditor.loading', 'Loading settings')}</span>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key={viewMode + (viewMode === 'visual' ? activeTab : '') + searchQuery}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18, ease: UNSLOP_EASE }}
                className="h-full"
              >
                {viewMode === 'raw-gus' || viewMode === 'raw-game' ? (
                  <div className="flex flex-col h-full gap-4 min-h-[450px]">
                    <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
                      <div>
                        <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                          <FileText className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
                          <span>{t('ase.configEditor.rawEditor', { defaultValue: 'Raw {{file}} Editor', file: activeFile })}</span>
                        </h3>
                        <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                          {t('ase.configEditor.rawDesc', 'Edit raw INI configuration lines directly using standard Key=Value syntax')}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyToClipboard(rawIniContent)}
                        className="flex items-center gap-2 h-9 px-3 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors duration-150 ease-unslop text-xs font-medium cursor-pointer"
                      >
                        {copied ? <Check className="w-4 h-4 text-[var(--success)]" strokeWidth={1.5} /> : <Copy className="w-4 h-4" strokeWidth={1.5} />}
                        <span>{t('configEditor.buttons.copy', 'Copy')}</span>
                      </button>
                    </div>
                    <div className="flex-1 h-full min-h-[350px]">
                      <CodeEditor
                        value={rawIniContent}
                        onChange={handleRawChange}
                        className="h-full border border-[var(--border)] bg-[var(--input-background)] rounded-[10px]"
                      />
                    </div>
                  </div>
                ) : viewMode === 'diagnostics' ? (
                  <div className="space-y-6">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
                      <div>
                        <h2 className="text-base font-medium text-[var(--text-primary)] flex items-center gap-2">
                          <Database className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
                          <span>{t('ase.configEditor.diagTitle', 'Configuration Diagnostics & Cache')}</span>
                        </h2>
                        <p className="text-xs text-[var(--text-secondary)] mt-1">
                          {t('ase.configEditor.diagDesc', 'Verify profile integrity, parse status, and sync state parameters')}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            if (!selectedServer) return;
                            setIsLoading(true);
                            try {
                              await syncAseServerFromIni(selectedServer);
                              await loadConfig(selectedServer);
                              await loadDiagnostics(selectedServer);
                              toast.success(t('ase.configEditor.reloaded', 'Configuration reloaded from disk'));
                            } catch (e) {
                              toast.error(t('ase.configEditor.reloadFailed', { defaultValue: 'Reload failed: {{error}}', error: String(e) }));
                            } finally {
                              setIsLoading(false);
                            }
                          }}
                          className="h-9 px-3 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] text-xs font-medium flex items-center gap-2 transition-colors duration-150 ease-unslop cursor-pointer"
                        >
                          <RotateCcw className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                          <span>{t('ase.configEditor.reload', 'Reload Configuration')}</span>
                        </button>

                        <button
                          type="button"
                          onClick={async () => {
                            if (!selectedServer) return;
                            setIsLoading(true);
                            try {
                              await syncAseServerFromIni(selectedServer);
                              await loadConfig(selectedServer);
                              await loadDiagnostics(selectedServer);
                              toast.success(t('ase.configEditor.rebuilt', 'Server profile rebuilt from raw configuration'));
                            } catch (e) {
                              toast.error(t('ase.configEditor.rebuildFailed', { defaultValue: 'Rebuild failed: {{error}}', error: String(e) }));
                            } finally {
                              setIsLoading(false);
                            }
                          }}
                          className="h-9 px-3 bg-[var(--game-accent)] hover:opacity-90 text-zinc-950 rounded-[8px] text-xs font-medium flex items-center gap-2 transition-opacity duration-150 ease-unslop cursor-pointer"
                        >
                          <Cpu className="w-4 h-4" strokeWidth={1.5} />
                          <span>{t('ase.configEditor.rebuild', 'Force Rebuild Profile')}</span>
                        </button>
                      </div>
                    </div>

                    {/* Info grid */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="bg-[var(--surface)] p-4 rounded-[12px] border border-[var(--border)] flex flex-col justify-between min-h-[100px]">
                        <span className="text-xs font-medium text-[var(--text-muted)]">{t('ase.configEditor.cacheStatus', 'Cache Status')}</span>
                        <div className="mt-2 flex items-center gap-2">
                          {diagnostics?.cacheStatus.toLowerCase().includes('fresh') ? (
                            <span className="px-2.5 py-1 rounded-[6px] bg-emerald-500/10 border border-emerald-500/25 text-[var(--success)] text-xs font-medium flex items-center gap-2">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                              {t('ase.configEditor.fresh', 'Fresh (Synced)')}
                            </span>
                          ) : (
                            <span className="px-2.5 py-1 rounded-[6px] bg-[var(--game-accent-soft)] border border-[var(--game-accent-border)] text-[var(--game-accent-ink)] text-xs font-medium flex items-center gap-2">
                              <span className="w-1.5 h-1.5 rounded-full bg-[var(--game-accent)]" />
                              {t('ase.configEditor.stale', 'Stale (External edits)')}
                            </span>
                          )}
                        </div>
                        <span className="text-xs text-[var(--text-muted)] mt-2">{t('ase.configEditor.cacheDesc', 'Compares files vs active SQLite db records')}</span>
                      </div>

                      <div className="bg-[var(--surface)] p-4 rounded-[12px] border border-[var(--border)] flex flex-col justify-between min-h-[100px]">
                        <span className="text-xs font-medium text-[var(--text-muted)]">{t('ase.configEditor.hash', 'Configuration Hash')}</span>
                        <div className="mt-2 text-xs font-mono font-medium text-[var(--text-primary)] truncate tabular-nums" title={diagnostics?.configHash || 'N/A'}>
                          {diagnostics?.configHash ? `${diagnostics.configHash.substring(0, 16)}...` : 'Unknown'}
                        </div>
                        <span className="text-xs text-[var(--text-muted)] mt-2">{t('ase.configEditor.hashDesc', 'Combined SHA-256 profile integrity check')}</span>
                      </div>

                      <div className="bg-[var(--surface)] p-4 rounded-[12px] border border-[var(--border)] flex flex-col justify-between min-h-[100px]">
                        <span className="text-xs font-medium text-[var(--text-muted)]">{t('ase.configEditor.lastSync', 'Last Sync Execution')}</span>
                        <div className="mt-2 text-xs font-mono font-medium text-[var(--text-primary)] tabular-nums">
                          {diagnostics?.lastParsed ? new Date(diagnostics.lastParsed).toLocaleString() : 'Never'}
                        </div>
                        <span className="text-xs text-[var(--text-muted)] mt-2">{t('ase.configEditor.lastSyncDesc', 'Timestamp of database parity parse')}</span>
                      </div>
                    </div>

                    {/* Configuration Validation Panel */}
                    <div className={cn(sectionCardClass, 'space-y-4 text-left')}>
                      <h3 className="text-sm font-medium text-[var(--text-primary)] border-b border-[var(--border)] pb-3 flex items-center gap-2">
                        <Shield className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
                        <span>{t('ase.configEditor.integrity', 'Configuration Integrity Check')}</span>
                      </h3>
                      {isValidating ? (
                        <div className="flex items-center gap-2 text-[var(--text-secondary)] text-xs py-2">
                          <Loader2 className="w-4 h-4 animate-spin text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                          <span>{t('ase.configEditor.analyzing', 'Analyzing configuration files')}</span>
                        </div>
                      ) : validationResult ? (
                        validationResult.issues.length === 0 ? (
                          <div className="flex items-center gap-3 bg-emerald-500/10 border border-emerald-500/20 p-4 rounded-[8px] text-xs">
                            <Check className="w-4 h-4 text-[var(--success)] shrink-0" strokeWidth={1.5} />
                            <div>
                              <div className="font-medium text-[var(--text-primary)]">{t('ase.configEditor.allPassed', 'All checks passed')}</div>
                              <div className="mt-0.5 text-[var(--text-secondary)]">{t('ase.configEditor.allPassedDesc', 'No structural syntax errors, unbalanced parentheses, or misplaced keys were found')}</div>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            <div className="text-xs font-medium text-[var(--text-secondary)] tabular-nums">
                              {t('ase.configEditor.issuesFound', { defaultValue: 'Found {{count}} issue(s) in configuration files', count: validationResult.issues.length })}
                            </div>
                            <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1 custom-scrollbar">
                              {validationResult.issues.map((issue, idx) => {
                                const isError = issue.severity === 'Error';
                                return (
                                  <div
                                    key={idx}
                                    className={cn(
                                      'flex items-start gap-3 p-3.5 rounded-[8px] border text-xs leading-5',
                                      isError
                                        ? 'bg-red-500/10 border-red-500/25 text-[var(--text-primary)]'
                                        : 'bg-[var(--game-accent-soft)] border-[var(--game-accent-border)] text-[var(--text-primary)]'
                                    )}
                                  >
                                    <AlertTriangle className={cn('w-4 h-4 shrink-0 mt-0.5', isError ? 'text-[var(--danger)]' : 'text-[var(--game-accent-ink)]')} strokeWidth={1.5} />
                                    <div className="flex-1 space-y-1">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className={cn('px-2 py-0.5 rounded-[4px] text-xs font-medium', isError ? 'bg-red-500/15 text-[var(--danger)] border border-red-500/30' : 'bg-[var(--game-accent-soft)] text-[var(--game-accent-ink)] border border-[var(--game-accent-border)]')}>
                                          {issue.severity}
                                        </span>
                                        <span className="font-medium text-[var(--text-primary)] font-mono text-xs bg-[var(--bg-deep)] px-2 py-0.5 rounded-[4px] border border-[var(--border)]">
                                          {issue.file}
                                        </span>
                                        {issue.lineNumber && (
                                          <span className="text-[var(--text-muted)] text-xs font-mono tabular-nums">
                                            {t('ase.configEditor.lineN', { defaultValue: 'Line {{line}}', line: issue.lineNumber })}
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-xs text-[var(--text-secondary)] font-mono">
                                        {t('ase.configEditor.section', 'Section').replace(/:$/, '')}{' '}
                                        <span className="text-[var(--text-primary)]">[{issue.section}]</span>
                                        {issue.key && (
                                          <>
                                            {' '}· {t('ase.configEditor.key', 'Key').replace(/:$/, '')}{' '}
                                            <span className="text-[var(--text-primary)]">{issue.key}</span>
                                          </>
                                        )}
                                      </div>
                                      <p className="text-[var(--text-secondary)] mt-1">{issue.message}</p>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )
                      ) : (
                        <div className="text-[var(--text-muted)] text-xs py-2">{t('ase.configEditor.noValidation', 'No validation results loaded')}</div>
                      )}
                    </div>

                    {/* File details panel */}
                    <div className={cn(sectionCardClass, 'space-y-4')}>
                      <h3 className="text-sm font-medium text-[var(--text-primary)] border-b border-[var(--border)] pb-3">
                        {t('ase.configEditor.trackedFiles', 'Tracked Source Configuration Files')}
                      </h3>
                      <div className="space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs bg-[var(--bg-deep)] p-3.5 rounded-[8px] border border-[var(--border)]">
                          <div>
                            <div className="font-mono font-medium text-[var(--text-primary)] flex items-center gap-2">
                              <span className={cn('w-2 h-2 rounded-full', diagnostics?.gusExists ? 'bg-emerald-500' : 'bg-red-500')} />
                              <span>GameUserSettings.ini</span>
                            </div>
                            <span className="text-xs text-[var(--text-muted)] mt-1 block">{t('ase.configEditor.gusDesc', 'Stores general identity, rates, administration, and launcher parameters')}</span>
                          </div>
                          <div className="text-right flex flex-row sm:flex-col justify-between sm:justify-start gap-4 sm:gap-1 text-xs font-mono tabular-nums">
                            <span className="text-[var(--text-secondary)]">
                              {t('ase.configEditor.size', 'Size').replace(/:$/, '')}{' '}
                              <span className="text-[var(--text-primary)] font-medium">{diagnostics?.gusSize ? (diagnostics.gusSize / 1024).toFixed(2) : '0.00'} KB</span>
                            </span>
                            <span className="text-[var(--text-secondary)]">
                              {t('ase.configEditor.modified', 'Modified').replace(/:$/, '')}{' '}
                              <span className="text-[var(--text-primary)] font-medium">{diagnostics?.gusModified ? new Date(diagnostics.gusModified).toLocaleString() : t('ase.configEditor.na', 'N/A')}</span>
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs bg-[var(--bg-deep)] p-3.5 rounded-[8px] border border-[var(--border)]">
                          <div>
                            <div className="font-mono font-medium text-[var(--text-primary)] flex items-center gap-2">
                              <span className={cn('w-2 h-2 rounded-full', diagnostics?.gameIniExists ? 'bg-emerald-500' : 'bg-[var(--text-muted)]')} />
                              <span>Game.ini</span>
                            </div>
                            <span className="text-xs text-[var(--text-muted)] mt-1 block">{t('ase.configEditor.gameDesc', 'Stores gameplay multipliers, breeding settings, engrams, and crafting overrides')}</span>
                          </div>
                          <div className="text-right flex flex-row sm:flex-col justify-between sm:justify-start gap-4 sm:gap-1 text-xs font-mono tabular-nums">
                            <span className="text-[var(--text-secondary)]">
                              {t('ase.configEditor.size', 'Size').replace(/:$/, '')}{' '}
                              <span className="text-[var(--text-primary)] font-medium">{diagnostics?.gameIniSize ? (diagnostics.gameIniSize / 1024).toFixed(2) : '0.00'} KB</span>
                            </span>
                            <span className="text-[var(--text-secondary)]">
                              {t('ase.configEditor.modified', 'Modified').replace(/:$/, '')}{' '}
                              <span className="text-[var(--text-primary)] font-medium">{diagnostics?.gameIniModified ? new Date(diagnostics.gameIniModified).toLocaleString() : t('ase.configEditor.na', 'N/A')}</span>
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Live launch preview */}
                    <div className={cn(sectionCardClass, 'space-y-3')}>
                      <h3 className="text-sm font-medium text-[var(--text-primary)] border-b border-[var(--border)] pb-3 flex items-center gap-2">
                        <Cpu className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
                        <span>Live Boot Launch Parameters</span>
                      </h3>
                      <p className="text-xs text-[var(--text-secondary)] leading-5">
                        {t('ase.configEditor.cmdLineDesc', 'Command line arguments generated on startup from current server parameters')}
                      </p>
                      <div className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] p-4 font-mono text-xs text-[var(--text-primary)] break-all select-all leading-relaxed">
                        <span className="text-[var(--game-accent-ink)] select-none mr-2">ShooterGameServer.exe</span>
                        {diagnostics?.activeLaunchArgs && diagnostics.activeLaunchArgs.length > 0
                          ? diagnostics.activeLaunchArgs.join(' ')
                          : t('ase.configEditor.noArgs', 'No arguments detected')}
                      </div>
                    </div>

                    {/* Server Readiness Pre-flight Checks */}
                    <div className={cn(sectionCardClass, 'space-y-3')}>
                      <h3 className="text-sm font-medium text-[var(--text-primary)] border-b border-[var(--border)] pb-3 flex items-center gap-2">
                        <Shield className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
                        <span>Server Launch Readiness</span>
                      </h3>
                      <p className="text-xs text-[var(--text-secondary)] leading-5">
                        {t('ase.configEditor.preflightDesc', 'Pre-flight checks to verify the server is ready to launch')}
                      </p>
                      <div className="space-y-2">
                        {/* Executable check */}
                        <div className="flex items-center gap-3 bg-[var(--bg-deep)] p-3 rounded-[8px] border border-[var(--border)]">
                          <span className={cn('w-2 h-2 rounded-full shrink-0', diagnostics?.gusExists !== undefined ? 'bg-emerald-500' : 'bg-red-500')} />
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-medium text-[var(--text-primary)]">{t('ase.configEditor.serverExe', 'Server Executable')}</div>
                            <div className="text-xs font-mono text-[var(--text-muted)] mt-0.5 truncate">ShooterGame/Binaries/Win64/ShooterGameServer.exe</div>
                          </div>
                          <span className="text-xs font-medium text-[var(--text-secondary)] shrink-0">
                            {diagnostics?.gusExists !== undefined ? 'Found' : 'Unknown'}
                          </span>
                        </div>

                        {/* GameUserSettings.ini check */}
                        <div className="flex items-center gap-3 bg-[var(--bg-deep)] p-3 rounded-[8px] border border-[var(--border)]">
                          <span className={cn('w-2 h-2 rounded-full shrink-0', diagnostics?.gusExists ? 'bg-emerald-500' : 'bg-red-500')} />
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-mono font-medium text-[var(--text-primary)]">GameUserSettings.ini</div>
                            <div className="text-xs text-[var(--text-muted)] mt-0.5">{t('ase.configEditor.gusCheckDesc', 'Core server identity, rates, and admin config')}</div>
                          </div>
                          <span className={cn('text-xs font-medium shrink-0', diagnostics?.gusExists ? 'text-[var(--success)]' : 'text-[var(--danger)]')}>
                            {diagnostics?.gusExists ? 'Present' : 'Missing'}
                          </span>
                        </div>

                        {/* Game.ini check */}
                        <div className="flex items-center gap-3 bg-[var(--bg-deep)] p-3 rounded-[8px] border border-[var(--border)]">
                          <span className={cn('w-2 h-2 rounded-full shrink-0', diagnostics?.gameIniExists ? 'bg-emerald-500' : 'bg-[var(--game-accent)]')} />
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-mono font-medium text-[var(--text-primary)]">Game.ini</div>
                            <div className="text-xs text-[var(--text-muted)] mt-0.5">{t('ase.configEditor.gameCheckDesc', 'Breeding, engrams, and gameplay overrides')}</div>
                          </div>
                          <span className={cn('text-xs font-medium shrink-0', diagnostics?.gameIniExists ? 'text-[var(--success)]' : 'text-[var(--game-accent-ink)]')}>
                            {diagnostics?.gameIniExists ? t('ase.configEditor.present', 'Present') : t('ase.configEditor.createdOnSave', 'Will be created on save')}
                          </span>
                        </div>

                        {/* Map validation */}
                        <div className="flex items-center gap-3 bg-[var(--bg-deep)] p-3 rounded-[8px] border border-[var(--border)]">
                          <span className={cn('w-2 h-2 rounded-full shrink-0', mapName && mapName.trim().length > 0 ? 'bg-emerald-500' : 'bg-red-500')} />
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-medium text-[var(--text-primary)]">{t('ase.configEditor.mapConfig', 'Map Configuration')}</div>
                            <div className="text-xs text-[var(--text-muted)] mt-0.5">
                              {mapName && mapName.trim().length > 0
                                ? t('ase.configEditor.activeMap', { defaultValue: 'Active map: {{map}}', map: mapName })
                                : t('ase.configEditor.noMap', 'No map selected — server will fail to start')}
                            </div>
                          </div>
                          <span className={cn('text-xs font-medium shrink-0', mapName && mapName.trim().length > 0 ? 'text-[var(--success)]' : 'text-[var(--danger)]')}>
                            {mapName && mapName.trim().length > 0 ? 'Valid' : 'Invalid'}
                          </span>
                        </div>
                      </div>

                      {/* Crash hint */}
                      <div className="mt-3 p-3 bg-[var(--game-accent-soft)] border border-[var(--game-accent-border)] rounded-[8px]">
                        <div className="flex items-start gap-2.5">
                          <AlertTriangle className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0 mt-0.5" strokeWidth={1.5} />
                          <div className="text-xs text-[var(--text-secondary)] leading-5">
                            <span className="font-medium text-[var(--game-accent-ink)]">{t('ase.configEditor.code0Title', 'Server crashes with Code 0?')}</span>{' '}
                            {t('ase.configEditor.code0Desc1', 'This usually means the server files are incomplete or corrupt.')}{' '}
                            {t('ase.configEditor.code0Desc2', 'Try updating the server via SteamCMD on the dashboard or verify the ARK server installation path.')}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : viewMode === 'stats' ? (
                  <div className="max-w-4xl mx-auto space-y-6">
                    <AseStatMultiplierEditor
                      config={config}
                      onChange={(updated) => {
                        setConfig(updated);
                        setIsDirty(true);
                      }}
                    />
                  </div>
                ) : viewMode === 'levels' ? (
                  <div className="max-w-2xl mx-auto space-y-6">
                    <AseLevelGenerator
                      config={config}
                      onChange={(updated) => {
                        setConfig(updated);
                        setIsDirty(true);
                      }}
                    />
                  </div>
                ) : (
                  /* Visual Editor content */
                  <>
                    {activeTab === 'environment' ? (
                      <ASEEnvironmentManager
                        embedded={true}
                        config={config}
                        onChange={(updated) => {
                          setConfig(updated);
                          setIsDirty(true);
                        }}
                        externalSearchQuery={searchQuery}
                      />
                    ) : activeTab === 'dino_control' ? (
                      <ASEDinoSpawnControl
                        config={config}
                        onChange={(updated) => {
                          setConfig(updated);
                          setIsDirty(true);
                        }}
                        externalSearchQuery={searchQuery}
                      />
                    ) : (
                      (() => {
                        if (['administration', 'diagnostics', 'stats', 'levels', 'environment', 'dino_control'].includes(activeTab)) return null;

                        const tabFields = schema.filter(f => f.tab === activeTab && f.file === activeFile);
                        if (tabFields.length === 0) return null;

                        const filteredFields = tabFields.filter(f => {
                          if (!searchQuery) return true;
                          const q = searchQuery.toLowerCase();
                          return f.label?.toLowerCase().includes(q) ||
                            f.key.toLowerCase().includes(q) ||
                            f.desc?.toLowerCase().includes(q);
                        });

                        if (searchQuery && filteredFields.length === 0) {
                          return (
                            <div className="flex flex-col items-center justify-center py-16 px-6 bg-[var(--surface)] border border-[var(--border)] rounded-[12px] text-center">
                              <Search className="w-8 h-8 text-[var(--text-muted)] mb-3" strokeWidth={1.5} />
                              <h3 className="text-base font-medium text-[var(--text-primary)]">No matches in "{tabs.find(t => t.id === activeTab)?.label}"</h3>
                              <p className="text-xs text-[var(--text-secondary)] mt-1 max-w-sm">
                                {t('ase.configEditor.noMatchHere', 'No settings match in this category. Matches found in other sections')}
                              </p>
                              <div className="flex flex-wrap justify-center gap-2 mt-4">
                                {Object.entries(tabMatchCounts).map(([key, count]) => {
                                  const [tabId, file] = key.split('::');
                                  const targetTab = tabs.find(t => t.id === tabId);
                                  if (!targetTab || count === 0) return null;
                                  return (
                                    <button
                                      key={key}
                                      type="button"
                                      onClick={() => {
                                        if (tabId === 'levels' || tabId === 'stats' || tabId === 'diagnostics') {
                                          handleSwitchViewMode(tabId);
                                        } else {
                                          handleSwitchViewMode('visual');
                                          setActiveTab(tabId as TabType);
                                          if (file === 'Game.ini' || file === 'GameUserSettings.ini') {
                                            setActiveFile(file);
                                          }
                                        }
                                      }}
                                      className="h-8 px-3 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] text-xs font-medium transition-colors duration-150 ease-unslop flex items-center gap-2 cursor-pointer"
                                    >
                                      <span>{targetTab.label}</span>
                                      <span className="px-1.5 py-0.5 bg-[var(--game-accent-soft)] text-[var(--game-accent-ink)] text-xs font-mono tabular-nums rounded-[4px]">
                                        {count}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        }

                        return (
                          <div className="max-w-5xl mx-auto space-y-6">
                            <div className="space-y-4 text-left">
                              <div className="flex items-center gap-3 pb-3 border-b border-[var(--border)] relative">
                                <span className="w-1.5 h-4 rounded-full bg-[var(--game-accent)]" />
                                <h3 className="text-sm font-mono font-medium text-[var(--text-primary)]">
                                  {activeFile}
                                </h3>
                              </div>

                              {activeTab === 'general' && activeFile === 'GameUserSettings.ini' && !searchQuery && (
                                <>
                                  <div className="space-y-6 mb-6">
                                    {/* Name and Passwords */}
                                    <div className={sectionCardClass}>
                                      <h3 className="text-sm font-medium text-[var(--text-primary)] mb-4 flex items-center gap-2">
                                        <Settings2 className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
                                        <span>Name and Passwords</span>
                                      </h3>
                                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                        <div className="flex flex-col gap-1.5">
                                          <label className="text-xs font-medium text-[var(--text-secondary)]">{t('configEditor.fields.SessionName.label', 'Session Name')}</label>
                                          <input type="text" value={config.sessionName || ''} onChange={e => { setConfig({ ...config, sessionName: e.target.value }); setIsDirty(true); }} className={aseFieldClass} />
                                        </div>
                                        <div className="flex flex-col gap-1.5">
                                          <label className="text-xs font-medium text-[var(--text-secondary)]">{t('configEditor.fields.ServerPassword.label', 'Server Password')}</label>
                                          <input type="text" value={config.serverPassword || ''} onChange={e => { setConfig({ ...config, serverPassword: e.target.value }); setIsDirty(true); }} className={aseFieldClass} placeholder={t('ase.configEditor.leaveBlank', 'Leave blank for public')} />
                                        </div>
                                        <div className="flex flex-col gap-1.5">
                                          <label className="text-xs font-medium text-[var(--text-secondary)]">{t('configEditor.adminPassword', 'Admin Password')}</label>
                                          <input type="text" value={config.serverAdminPassword || ''} onChange={e => { setConfig({ ...config, serverAdminPassword: e.target.value }); setIsDirty(true); }} className={aseFieldClass} />
                                        </div>
                                        <div className="flex flex-col gap-1.5">
                                          <label className="text-xs font-medium text-[var(--text-secondary)]">{t('ase.configEditor.spectatorPassword', 'Spectator Password')}</label>
                                          <input type="text" value={config.SpectatorPassword || ''} onChange={e => { setConfig({ ...config, SpectatorPassword: e.target.value }); setIsDirty(true); }} className={aseFieldClass} />
                                        </div>
                                      </div>
                                    </div>

                                    {/* Networking */}
                                    <div className={sectionCardClass}>
                                      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                                        <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                                          <Globe className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
                                          <span>Networking</span>
                                        </h3>
                                        <button
                                          type="button"
                                          onClick={addFirewallRules}
                                          className="flex items-center gap-2 h-8 px-3 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--game-accent-ink)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer"
                                        >
                                          <Shield className="w-3.5 h-3.5" strokeWidth={1.5} />
                                          <span>Add Firewall Exception</span>
                                        </button>
                                      </div>
                                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
                                        <div className="flex flex-col gap-1.5 lg:col-span-2">
                                          <label className="text-xs font-medium text-[var(--text-secondary)]">{t('settings.portValidator.localIp', 'Local IP')}</label>
                                          <div className="flex items-center gap-2">
                                            <input type="text" value={adminState.localIp} onChange={e => { setAdminState({ ...adminState, localIp: e.target.value }); setIsDirty(true); }} className={aseFieldClass} placeholder="e.g. 192.168.1.100" />
                                            <button
                                              type="button"
                                              title={t('ase.configEditor.detectIp', 'Detect Local IP')}
                                              onClick={fetchLocalIp}
                                              className="w-9 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--game-accent-ink)] rounded-[8px] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors duration-150 ease-unslop flex items-center justify-center shrink-0 cursor-pointer"
                                            >
                                              <RefreshCw className="w-4 h-4" strokeWidth={1.5} />
                                            </button>
                                          </div>
                                        </div>
                                        <div className="flex flex-col gap-1.5">
                                          <label className="text-xs font-medium text-[var(--text-secondary)]">{t('ase.configEditor.serverPort', 'Server Port')}</label>
                                          <NumberInput integer min={0} max={65535} value={adminState.port} onValueChange={newPort => {
                                            setAdminState({ ...adminState, port: newPort, peerPort: isPeerPortLocked ? (newPort ? newPort + 1 : adminState.peerPort) : adminState.peerPort });
                                            setIsDirty(true);
                                          }} className={aseFieldClass} />
                                        </div>
                                        <div className="flex flex-col gap-1.5">
                                          <label className="text-xs font-medium text-[var(--text-secondary)]">{t('settings.firewallAutomation.headers.peerPort', 'Peer Port')}</label>
                                          <div className="relative">
                                            <NumberInput
                                              integer
                                              min={0}
                                              max={65535}
                                              disabled={isPeerPortLocked}
                                              value={adminState.peerPort}
                                              onValueChange={n => { setAdminState({ ...adminState, peerPort: n }); setIsDirty(true); }}
                                              className={cn(aseFieldClass, 'pr-9 disabled:opacity-50 disabled:cursor-not-allowed')}
                                            />
                                            <button
                                              type="button"
                                              onClick={() => setIsPeerPortLocked(!isPeerPortLocked)}
                                              title={isPeerPortLocked ? t('ase.configEditor.lockPeer', 'Unlock to edit manually') : t('ase.configEditor.autoPeer', 'Lock to auto-calculate')}
                                              className={cn(
                                                'absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 rounded-[6px] transition-colors duration-150 ease-unslop cursor-pointer',
                                                isPeerPortLocked
                                                  ? 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                                                  : 'text-[var(--game-accent-ink)] bg-[var(--game-accent-soft)]'
                                              )}
                                            >
                                              {isPeerPortLocked ? <Lock className="w-3.5 h-3.5" strokeWidth={1.5} /> : <Unlock className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                            </button>
                                          </div>
                                        </div>
                                        <div className="flex flex-col gap-1.5">
                                          <label className="text-xs font-medium text-[var(--text-secondary)]">{t('configEditor.fields.QueryPort.label', 'Query Port')}</label>
                                          <NumberInput integer min={0} max={65535} value={adminState.queryPort} onValueChange={n => { setAdminState({ ...adminState, queryPort: n }); setIsDirty(true); }} className={aseFieldClass} />
                                        </div>
                                        <div className="flex flex-col gap-1.5">
                                          <label className="text-xs font-medium text-[var(--text-secondary)]">{t('configEditor.fields.MaxPlayers.label', 'Max Players')}</label>
                                          <NumberInput integer min={1} value={config.maxPlayers ?? 70} onValueChange={n => { setConfig({ ...config, maxPlayers: n }); setIsDirty(true); }} className={aseFieldClass} />
                                        </div>
                                      </div>

                                      {adminState.localIp && (
                                        <div className="mt-4 p-3 bg-[var(--game-accent-soft)] border border-[var(--game-accent-border)] rounded-[8px]">
                                          <div className="flex items-start gap-2.5">
                                            <AlertTriangle className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0 mt-0.5" strokeWidth={1.5} />
                                            <div className="text-xs text-[var(--text-secondary)] leading-5">
                                              <span className="font-medium text-[var(--game-accent-ink)]">{t('ase.configEditor.warning', 'Warning').replace(/:$/, '')}</span>{' '}
                                              {t('ase.configEditor.localIpWarn1', 'Specifying a Local IP binds strictly to that address')}{' '}
                                              (<code className="text-[var(--text-primary)] bg-[var(--bg-deep)] px-1.5 py-0.5 rounded-[4px] font-mono text-xs">-MultiHome</code>).{' '}
                                              {t('ase.configEditor.localIpWarn2', 'Required for LAN or multi-homing setups, but prevents Steam Master Server registration. Leave blank for public listing.')}
                                            </div>
                                          </div>
                                        </div>
                                      )}
                                    </div>

                                    {/* RCON */}
                                    <div className={sectionCardClass}>
                                      <h3 className="text-sm font-medium text-[var(--text-primary)] mb-4 flex items-center gap-2">
                                        <MonitorPlay className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
                                        <span>RCON</span>
                                      </h3>
                                      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
                                        <label className={checkboxRowClass}>
                                          <input type="checkbox" checked={adminState.rconPort > 0} onChange={e => { setAdminState({ ...adminState, rconPort: e.target.checked ? 27020 : 0 }); setIsDirty(true); }} className="w-4 h-4 rounded border-[var(--input-border)] bg-[var(--input-background)] text-[var(--game-accent)] focus:ring-0" />
                                          <span className="text-xs font-medium text-[var(--text-primary)]">{t('rconHelp.enableRcon', 'Enable RCON')}</span>
                                        </label>
                                        <div className="flex flex-col gap-1.5">
                                          <label className="text-xs font-medium text-[var(--text-secondary)]">{t('configEditor.fields.RCONPort.label', 'RCON Port')}</label>
                                          <NumberInput integer min={1} max={65535} disabled={adminState.rconPort === 0} value={adminState.rconPort > 0 ? adminState.rconPort : 27020} onValueChange={n => { setAdminState({ ...adminState, rconPort: n }); setIsDirty(true); }} className={cn(aseFieldClass, 'disabled:opacity-50')} />
                                        </div>
                                        <div className="flex flex-col gap-1.5">
                                          <label className="text-xs font-medium text-[var(--text-secondary)]">{t('ase.configEditor.logBuffer', 'Server Log Buffer')}</label>
                                          <NumberInput integer min={0} value={config.RCONServerLogBuffer ?? 600} onValueChange={n => { setConfig({ ...config, RCONServerLogBuffer: n }); setIsDirty(true); }} className={aseFieldClass} />
                                        </div>
                                        <div className="flex flex-col">
                                          <button
                                            type="button"
                                            onClick={() => navigate('/ase/rcon', { state: { serverId: selectedServer } })}
                                            disabled={adminState.rconPort === 0}
                                            className="flex items-center justify-center gap-2 px-4 h-10 bg-[var(--game-accent-soft)] text-[var(--game-accent-ink)] border border-[var(--game-accent-border)] hover:bg-[var(--game-accent)] hover:text-zinc-950 transition-colors duration-150 ease-unslop rounded-[8px] w-full text-xs font-medium disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                                          >
                                            <TerminalSquare className="w-4 h-4" strokeWidth={1.5} />
                                            <span>Open RCON</span>
                                          </button>
                                        </div>
                                      </div>
                                    </div>

                                    {/* Saves & Official Settings */}
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                      <div className={sectionCardClass}>
                                        <h3 className="text-sm font-medium text-[var(--text-primary)] mb-4 flex items-center gap-2">
                                          <Save className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
                                          <span>Saves</span>
                                        </h3>
                                        <div className="space-y-4">
                                          <div className="flex flex-col gap-1.5">
                                            <label className="text-xs font-medium text-[var(--text-secondary)]">{t('ase.configEditor.autoSave', 'Auto Save Period (Mins)')}</label>
                                            <NumberInput min={0} value={config.autoSavePeriodMinutes ?? 15} onValueChange={n => { setConfig({ ...config, autoSavePeriodMinutes: n }); setIsDirty(true); }} className={aseFieldClass} />
                                          </div>
                                          <div className="flex flex-col gap-1.5">
                                            <label className="text-xs font-medium text-[var(--text-secondary)]">{t('ase.configEditor.backupQty', 'Backup Quantity')}</label>
                                            <NumberInput integer min={0} value={config.backupQuantity ?? 0} onValueChange={n => { setConfig({ ...config, backupQuantity: n }); setIsDirty(true); }} className={aseFieldClass} />
                                            <p className="text-xs text-[var(--text-muted)]">{t('ase.configEditor.backupQtyDesc', 'Number of backup archives to retain before pruning oldest files')}</p>
                                          </div>
                                        </div>
                                      </div>

                                      <div className={sectionCardClass}>
                                        <h3 className="text-sm font-medium text-[var(--text-primary)] mb-4 flex items-center gap-2">
                                          <Database className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
                                          <span>Official Save Settings</span>
                                        </h3>
                                        <div className="space-y-3">
                                          <label className={checkboxRowClass}>
                                            <input type="checkbox" checked={!!config.newSaveGameFormat} onChange={e => { setConfig({ ...config, newSaveGameFormat: e.target.checked }); setIsDirty(true); }} className="w-4 h-4 rounded border-[var(--input-border)] bg-[var(--input-background)] text-[var(--game-accent)] focus:ring-0" />
                                            <span className="text-xs font-medium text-[var(--text-primary)]">{t('ase.configEditor.newSaveFormat', 'New Save Game Format')}</span>
                                          </label>
                                          <label className={checkboxRowClass}>
                                            <input type="checkbox" checked={!!config.useStore} onChange={e => { setConfig({ ...config, useStore: e.target.checked }); setIsDirty(true); }} className="w-4 h-4 rounded border-[var(--input-border)] bg-[var(--input-background)] text-[var(--game-accent)] focus:ring-0" />
                                            <span className="text-xs font-medium text-[var(--text-primary)]">{t('ase.configEditor.useStore', 'Use Store')}</span>
                                          </label>
                                          <label className={checkboxRowClass}>
                                            <input type="checkbox" checked={!!config.backupTransferPlayerDatas} onChange={e => { setConfig({ ...config, backupTransferPlayerDatas: e.target.checked }); setIsDirty(true); }} className="w-4 h-4 rounded border-[var(--input-border)] bg-[var(--input-background)] text-[var(--game-accent)] focus:ring-0" />
                                            <span className="text-xs font-medium text-[var(--text-primary)]">{t('ase.configEditor.backupTransfer', 'Backup Transfer Player Datas')}</span>
                                          </label>
                                        </div>
                                      </div>
                                    </div>

                                    {/* MOTD and Extinction */}
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                      <div className={sectionCardClass}>
                                        <h3 className="text-sm font-medium text-[var(--text-primary)] mb-4 flex items-center gap-2">
                                          <FileText className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
                                          <span>Message of the Day</span>
                                        </h3>
                                        <div className="space-y-4">
                                          <div className="w-full flex flex-col">
                                            {/* Toolbar */}
                                            <div className="flex flex-wrap items-center gap-2 bg-[var(--bg-deep)] px-3 py-2 rounded-t-[8px] border border-[var(--input-border)] border-b-0">
                                              <span className="text-xs font-medium text-[var(--text-muted)] select-none mr-1">
                                                {t('ase.configEditor.motdColors', 'MOTD Colors').replace(/:$/, '')}
                                              </span>
                                              {MOTD_SWATCHES.map(c => (
                                                <button
                                                  key={c.name}
                                                  type="button"
                                                  onClick={() => insertMotdColorTag(c.color)}
                                                  className="w-5 h-5 rounded-full border border-[var(--border-hover)] cursor-pointer shrink-0"
                                                  style={{ backgroundColor: c.hex }}
                                                  title={t('ase.configEditor.formatTo', { defaultValue: 'Format selection to {{color}}', color: t(`ase.configEditor.colors.${c.name}`, c.name) })}
                                                />
                                              ))}
                                              <div className="h-4 w-px bg-[var(--border)] mx-1" />
                                              <button
                                                type="button"
                                                onClick={insertMotdNewline}
                                                className="px-2.5 py-1 rounded-[6px] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] text-xs font-mono transition-colors duration-150 ease-unslop cursor-pointer"
                                                title={t('configEditor.motd.insertNewlineTitle', 'Insert literal newline \\n tag')}
                                              >
                                                + \n
                                              </button>
                                            </div>

                                            {/* Text Area */}
                                            <textarea
                                              id="motd-textarea"
                                              value={config.motd || ''}
                                              onChange={e => { setConfig({ ...config, motd: e.target.value }); setIsDirty(true); }}
                                              placeholder={t('ase.configEditor.motdPlaceholder', 'Enter server welcome message using \\n for line breaks')}
                                              rows={4}
                                              className="w-full bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] focus:border-[var(--game-accent)] rounded-b-[8px] px-3 py-2.5 text-[var(--text-primary)] focus:outline-none font-mono transition-colors duration-150 ease-unslop text-xs placeholder:text-[var(--text-muted)] resize-y min-h-[92px]"
                                            />

                                            {/* Real-time Game Preview */}
                                            <div className="mt-3 flex flex-col gap-2 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] p-3">
                                              <div className="text-xs text-[var(--text-muted)] flex items-center justify-between">
                                                <span className="font-medium">{t('configEditor.motd.broadcastPreview', 'In-Game Broadcast Preview')}</span>
                                                <span className="font-mono text-xs bg-[var(--game-accent-soft)] border border-[var(--game-accent-border)] text-[var(--game-accent-ink)] px-2 py-0.5 rounded-[4px]">
                                                  {t('configEditor.motd.realTime', 'Real-Time')}
                                                </span>
                                              </div>
                                              <div className="text-sm font-medium leading-6 p-3 rounded-[6px] bg-[var(--bg-primary)] border border-[var(--border)] font-sans break-words select-none max-h-[150px] overflow-y-auto custom-scrollbar text-left">
                                                {renderMotdPreview(config.motd || '')}
                                              </div>
                                            </div>
                                          </div>
                                          <div className="grid grid-cols-2 gap-4">
                                            <div className="flex flex-col gap-1.5">
                                              <label className="text-xs font-medium text-[var(--text-secondary)]">{t('ase.configEditor.duration', 'Duration')}</label>
                                              <NumberInput min={0} value={config.motdDuration ?? 0} onValueChange={n => { setConfig({ ...config, motdDuration: n }); setIsDirty(true); }} className={aseFieldClass} />
                                            </div>
                                            <div className="flex flex-col gap-1.5">
                                              <label className="text-xs font-medium text-[var(--text-secondary)]">{t('ase.configEditor.intervalMins', 'Interval (Mins)')}</label>
                                              <NumberInput min={0} disabled={!config.motdIntervalEnabled} value={config.motdInterval ?? 0} onValueChange={n => { setConfig({ ...config, motdInterval: n }); setIsDirty(true); }} className={cn(aseFieldClass, 'disabled:opacity-50')} />
                                            </div>
                                          </div>
                                          <label className={checkboxRowClass}>
                                            <input type="checkbox" checked={!!config.motdIntervalEnabled} onChange={e => { setConfig({ ...config, motdIntervalEnabled: e.target.checked }); setIsDirty(true); }} className="w-4 h-4 rounded border-[var(--input-border)] bg-[var(--input-background)] text-[var(--game-accent)] focus:ring-0" />
                                            <span className="text-xs font-medium text-[var(--text-primary)]">{t('ase.configEditor.periodicMotd', 'Enable Periodic MOTD')}</span>
                                          </label>
                                        </div>
                                      </div>

                                      <div className={sectionCardClass}>
                                        <h3 className="text-sm font-medium text-[var(--text-primary)] mb-4 flex items-center gap-2">
                                          <AlertTriangle className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
                                          <span>Extinction Event</span>
                                        </h3>
                                        <div className="space-y-4">
                                          <label className={checkboxRowClass}>
                                            <input type="checkbox" checked={!!config.enableExtinctionEvent} onChange={e => { setConfig({ ...config, enableExtinctionEvent: e.target.checked }); setIsDirty(true); }} className="w-4 h-4 rounded border-[var(--input-border)] bg-[var(--input-background)] text-[var(--game-accent)] focus:ring-0" />
                                            <span className="text-xs font-medium text-[var(--text-primary)]">{t('ase.configEditor.extinction', 'Enable Extinction Event')}</span>
                                          </label>
                                          <div className="flex flex-col gap-1.5">
                                            <label className="text-xs font-medium text-[var(--text-secondary)]">{t('ase.configEditor.extinctionInterval', 'Extinction Interval (Days)')}</label>
                                            <NumberInput min={0} disabled={!config.enableExtinctionEvent} value={config.extinctionEventTimeInterval ?? 0} onValueChange={n => { setConfig({ ...config, extinctionEventTimeInterval: n }); setIsDirty(true); }} className={cn(aseFieldClass, 'disabled:opacity-50')} />
                                          </div>
                                        </div>
                                      </div>
                                    </div>
                                  </div>

                                  <div className="mb-6">
                                    {renderMapSelector()}
                                  </div>
                                </>
                              )}

                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                {filteredFields
                                  .filter(field => searchQuery || !MANUAL_KEYS.includes(field.key))
                                  .map(field => renderField(field))}
                              </div>
                            </div>
                          </div>
                        );
                      })()
                    )}
                    {activeTab === 'server_options' && (
                      <div className="mt-6 p-5 bg-[var(--surface)] border border-[var(--border)] rounded-[12px]">
                        <div className="flex items-center gap-2 mb-2 text-sm font-medium text-[var(--text-primary)]">
                          <Cpu className="w-4 h-4 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
                          <span>Real-time Launch Preview</span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] mb-4 leading-5">
                          {t('ase.configEditor.liveCmd', 'Live command line compiled on server boot from active settings')}
                        </p>
                        <div className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] p-4 font-mono text-xs text-[var(--text-primary)] break-all select-all leading-relaxed">
                          <span className="text-[var(--game-accent-ink)] select-none mr-2">ShooterGameServer.exe</span>
                          {launchArgs.join(' ')}
                        </div>
                        {config.enablePublicIpForEpic && (
                          <div className="mt-3 inline-flex items-center gap-2 text-xs bg-[var(--game-accent-soft)] border border-[var(--game-accent-border)] px-3 py-1.5 rounded-[8px] text-[var(--game-accent-ink)] font-medium">
                            <Globe className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                            <span>EGS Crossplay enabled: public IP resolves dynamically on boot to prevent client timeouts</span>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Floating Sticky Save Bar */}
      <AnimatePresence>
        {isDirty && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.18, ease: UNSLOP_EASE }}
            className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-2.5 bg-[var(--bg-deep)] border border-[var(--game-accent-border)] rounded-[12px] shadow-[var(--shadow)]"
          >
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 bg-[var(--game-accent)] rounded-full shrink-0" />
              <span className="text-xs font-medium text-[var(--text-primary)]">{t('settings.unsaved.title', 'Unsaved changes')}</span>
              <span className="text-xs text-[var(--text-muted)] font-mono hidden sm:inline">{t('ase.configEditor.saveHint', '(Ctrl+S)')}</span>
            </div>
            <div className="h-4 w-px bg-[var(--border)]" />
            <button
              type="button"
              onClick={() => {
                if (selectedServer) {
                  loadConfig(selectedServer);
                }
              }}
              className="h-8 px-3 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] transition-colors duration-150 ease-unslop cursor-pointer"
            >
              {t('advanced.discard', 'Discard')}
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isLoading}
              className="h-8 px-3.5 text-xs font-medium text-zinc-950 bg-[var(--game-accent)] hover:opacity-90 disabled:opacity-50 rounded-[8px] transition-opacity duration-150 ease-unslop flex items-center gap-2 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>{isLoading ? t('advanced.saving', 'Saving') : t('configEditor.buttons.save', 'Save Changes')}</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Unsaved Changes Warning Modal */}
      <AnimatePresence>
        {showUnsavedWarning && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: UNSLOP_EASE }}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4"
            onClick={cancelServerSwitch}
          >
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.18, ease: UNSLOP_EASE }}
              className="bg-[var(--bg-primary)] border border-[var(--border)] rounded-[16px] p-6 max-w-md w-full shadow-[0_16px_48px_rgba(0,0,0,0.45)]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start gap-3 mb-5">
                <div className="w-9 h-9 rounded-[8px] bg-[var(--game-accent-soft)] border border-[var(--game-accent-border)] flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-medium text-[var(--text-primary)]">{t('advanced.unsavedChanges', 'Unsaved Changes')}</h3>
                  <p className="text-xs text-[var(--text-secondary)] mt-1 leading-5">
                    {t('ase.configEditor.switchWarn', 'You have unsaved configuration changes. Switching servers will discard them')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={cancelServerSwitch}
                  className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-[6px] hover:bg-[var(--surface-hover)] transition-colors duration-150 ease-unslop shrink-0 cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" strokeWidth={1.5} />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 justify-end">
                <button
                  type="button"
                  onClick={cancelServerSwitch}
                  className="h-9 px-3 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] transition-colors duration-150 ease-unslop whitespace-nowrap cursor-pointer"
                >
                  {t('ase.configEditor.stayHere', 'Stay Here')}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await handleSave();
                    confirmServerSwitch();
                  }}
                  className="h-9 px-3.5 text-xs font-medium text-zinc-950 bg-[var(--game-accent)] hover:opacity-90 rounded-[8px] transition-opacity duration-150 ease-unslop flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" strokeWidth={1.5} />
                  <span>Save & Switch</span>
                </button>
                <button
                  type="button"
                  onClick={confirmServerSwitch}
                  className="h-9 px-3 text-xs font-medium text-[var(--danger)] bg-red-500/10 hover:bg-red-500/20 border border-red-500/25 rounded-[8px] transition-colors duration-150 ease-unslop whitespace-nowrap cursor-pointer"
                >
                  {t('ase.configEditor.discardSwitch', 'Discard & Switch')}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
