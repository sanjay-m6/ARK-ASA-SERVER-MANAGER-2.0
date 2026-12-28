import { describe, it, expect } from 'vitest';
import { MODDED_MAP_PRESETS, buildLaunchArgs, isOfficialMap } from '../moddedMapRegistry';

describe('moddedMapRegistry - Insaluna and Map Presets', () => {
  it('should have the correct CurseForge project ID 939532 for Insaluna', () => {
    const insaluna = MODDED_MAP_PRESETS.find(p => p.mapArgument === 'Insaluna_WP');
    expect(insaluna).toBeDefined();
    expect(insaluna?.mapModId).toBe('939532');
    expect(insaluna?.name).toBe('Insaluna');
    expect(insaluna?.author).toBe('armangamer777');
  });

  it('should build launch arguments with -MapModID=939532 and -mods=939532 for Insaluna', () => {
    const insaluna = MODDED_MAP_PRESETS.find(p => p.mapArgument === 'Insaluna_WP')!;
    const args = buildLaunchArgs(insaluna, '-clusterid=mycluster');
    expect(args).toContain('-MapModID=939532');
    expect(args).toContain('-mods=939532');
  });

  it('should use valid CurseForge IDs for Forglar Free (935835) and Premium (1009169)', () => {
    const forglarFree = MODDED_MAP_PRESETS.find(p => p.id === 'asa_forglar');
    const forglarPremium = MODDED_MAP_PRESETS.find(p => p.id === 'asa_forglar_premium');
    expect(forglarFree?.mapModId).toBe('935835');
    expect(forglarPremium?.mapModId).toBe('1009169');
    expect(MODDED_MAP_PRESETS.some(p => ['947113', '945244', '952876'].includes(p.mapModId ?? ''))).toBe(false);
  });

  it('should accurately classify official vs custom map arguments', () => {
    expect(isOfficialMap('TheIsland_WP')).toBe(true);
    expect(isOfficialMap('Astraeos_WP')).toBe(true);
    expect(isOfficialMap('Dragontopia_WP')).toBe(true);
    expect(isOfficialMap('BobsMissions_WP')).toBe(true);
    expect(isOfficialMap('Insaluna_WP')).toBe(false);
    expect(isOfficialMap('Elysium_WP', ['Elysium_WP'])).toBe(true);
  });
});
