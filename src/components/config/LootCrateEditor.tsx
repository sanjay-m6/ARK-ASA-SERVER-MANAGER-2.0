import { useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2, ChevronDown, ChevronRight, PackageOpen, LayoutList, X } from 'lucide-react';
import { arkItems, arkSupplyCrates } from '../../data/arkItems';
import { parseLootCrateString, stringifyLootCrate, LootCrate } from '../../utils/lootCrateParser';
import { NumberInput } from '../ui/NumberInput';

interface LootCrateEditorProps {
  value: string;
  onChange: (value: string) => void;
}

export function LootCrateEditor({ value, onChange }: LootCrateEditorProps) {
  const { t } = useTranslation();
  const [expandedCrates, setExpandedCrates] = useState<Record<number, boolean>>({});
  const [expandedSets, setExpandedSets] = useState<Record<string, boolean>>({});

  const crates = useMemo(() => {
    const lines = typeof value === 'string' && value ? value.split('\n') : [];
    return lines
      .map((str, idx) => ({ idx, parsed: parseLootCrateString(str.trim()) }))
      .filter(item => item.parsed !== null) as { idx: number; parsed: LootCrate }[];
  }, [value]);

  const updateCrate = (idx: number, newCrate: LootCrate) => {
    const lines = typeof value === 'string' && value ? value.split('\n') : [];
    lines[idx] = stringifyLootCrate(newCrate);
    onChange(lines.join('\n'));
  };

  /** Deep-clone a parsed crate so we never mutate the useMemo cache */
  const cloneCrate = (crate: LootCrate): LootCrate => structuredClone(crate);

  const removeCrate = (idx: number) => {
    const lines = typeof value === 'string' && value ? value.split('\n') : [];
    lines.splice(idx, 1);
    onChange(lines.join('\n'));
  };

  const addCrate = () => {
    const newCrate: LootCrate = {
      SupplyCrateClassString: 'SupplyCrate_Level03_C',
      MinItemSets: 1,
      MaxItemSets: 1,
      NumItemSetsPower: 1.0,
      bSetsRandomWithoutReplacement: true,
      ItemSets: []
    };
    const lines = typeof value === 'string' && value ? value.split('\n') : [];
    onChange([...lines, stringifyLootCrate(newCrate)].join('\n'));
  };

  const toggleCrate = (idx: number) => {
    setExpandedCrates(prev => ({ ...prev, [idx]: !prev[idx] }));
  };

  const toggleSet = (crateIdx: number, setIdx: number) => {
    const key = `${crateIdx}-${setIdx}`;
    setExpandedSets(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const inputClass =
    'w-full h-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] px-3 text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] transition-colors duration-150 ease-unslop';
  const compactNumberClass =
    'w-full h-8 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[6px] px-2 text-xs font-mono tabular-nums text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] transition-colors duration-150 ease-unslop';

  return (
    <div className="space-y-4">
      {/* Render datalists ONCE at top level */}
      <datalist id="supply-crates">
        {arkSupplyCrates.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </datalist>
      <datalist id="ark-items">
        {arkItems.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </datalist>

      <div className="flex justify-between items-center bg-[var(--surface)] p-4 rounded-[12px] border border-[var(--border)] gap-4">
        <div>
          <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
            <PackageOpen className="w-4 h-4 text-[var(--accent)] shrink-0" strokeWidth={1.5} />
            <span>{t('lootCrateEditor.title', 'Loot Crate Overrides')}</span>
          </h3>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('lootCrateEditor.subtitle', 'Override contents of supply drops and loot crates')}</p>
        </div>
        <button
          type="button"
          onClick={addCrate}
          className="h-9 px-3.5 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] rounded-[8px] flex items-center gap-1.5 text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4 shrink-0" strokeWidth={1.5} />
          <span>{t('lootCrateEditor.addOverride', 'Add Override')}</span>
        </button>
      </div>

      <div className="space-y-3">
        {crates.map(({ idx, parsed }) => (
          <div key={idx} className="bg-[var(--surface)] border border-[var(--border)] rounded-[12px] overflow-hidden">
            <div
              className="flex items-center justify-between p-3.5 bg-[var(--bg-deep)] cursor-pointer hover:bg-[var(--surface-hover)] transition-colors duration-150 ease-unslop"
              onClick={() => toggleCrate(idx)}
            >
              <div className="flex items-center gap-3 min-w-0">
                {expandedCrates[idx] ? <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} /> : <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />}
                <div className="flex flex-col min-w-0">
                  <span className="text-sm font-medium text-[var(--text-primary)] truncate">
                    {arkSupplyCrates.find(c => c.id === parsed.SupplyCrateClassString)?.name || parsed.SupplyCrateClassString || t('lootCrateEditor.newCrate', 'New Crate Override')}
                  </span>
                  <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">{t('lootCrateEditor.itemSetsCount', { defaultValue: '{{count}} Item Sets', count: parsed.ItemSets.length })}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); removeCrate(idx); }}
                className="w-8 h-8 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--surface-hover)] rounded-[6px] transition-colors duration-150 ease-unslop cursor-pointer shrink-0"
                title={t('common.delete', 'Delete')}
              >
                <Trash2 className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>

            {expandedCrates[idx] && (
              <div className="p-4 space-y-5 border-t border-[var(--border)] bg-[var(--bg-primary)]">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t('lootCrateEditor.targetCrate', 'Target Supply Crate Class')}</label>
                    <input
                      type="text"
                      className={inputClass}
                      value={parsed.SupplyCrateClassString}
                      onChange={(e) => {
                        const clone = cloneCrate(parsed);
                        clone.SupplyCrateClassString = e.target.value;
                        updateCrate(idx, clone);
                      }}
                      list="supply-crates"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t('lootCrateEditor.minSets', 'Min Sets Generated')}</label>
                      <NumberInput
                        className={`${inputClass} tabular-nums`}
                        value={parsed.MinItemSets}
                        onValueChange={(n) => { const clone = cloneCrate(parsed); clone.MinItemSets = n; updateCrate(idx, clone); }}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t('lootCrateEditor.maxSets', 'Max Sets Generated')}</label>
                      <NumberInput
                        className={`${inputClass} tabular-nums`}
                        value={parsed.MaxItemSets}
                        onValueChange={(n) => { const clone = cloneCrate(parsed); clone.MaxItemSets = n; updateCrate(idx, clone); }}
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex justify-between items-center">
                    <h4 className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-2 tabular-nums">
                      <LayoutList className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                      <span>{t('lootCrateEditor.itemSets', 'Item Sets')} ({parsed.ItemSets.length})</span>
                    </h4>
                    <button
                      type="button"
                      onClick={() => {
                        const clone = cloneCrate(parsed);
                        clone.ItemSets.push({
                          MinNumItems: 1, MaxNumItems: 1, NumItemsPower: 1.0, SetWeight: 1.0, bItemsRandomWithoutReplacement: true, ItemEntries: []
                        });
                        updateCrate(idx, clone);
                      }}
                      className="h-8 text-xs px-3 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] rounded-[6px] text-[var(--text-primary)] font-medium transition-colors duration-150 ease-unslop cursor-pointer"
                    >
                      {t('lootCrateEditor.addSet', '+ Add Set')}
                    </button>
                  </div>

                  {parsed.ItemSets.map((set, setIdx) => (
                    <div key={setIdx} className="border border-[var(--border)] rounded-[10px] bg-[var(--surface)] overflow-hidden">
                      <div
                        className="flex items-center justify-between px-3 py-2.5 bg-[var(--bg-deep)] cursor-pointer hover:bg-[var(--surface-hover)] transition-colors duration-150 ease-unslop"
                        onClick={() => toggleSet(idx, setIdx)}
                      >
                        <div className="flex items-center gap-2 text-xs text-[var(--text-primary)] tabular-nums">
                          {expandedSets[`${idx}-${setIdx}`] ? <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} /> : <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />}
                          <span className="font-medium">{t('lootCrateEditor.itemSet', { defaultValue: 'Item Set {{index}}', index: setIdx + 1 })}</span>
                          <span className="text-xs font-mono text-[var(--text-muted)]">({t('lootCrateEditor.itemsCount', { defaultValue: '{{count}} items', count: set.ItemEntries.length })})</span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const clone = cloneCrate(parsed);
                            clone.ItemSets.splice(setIdx, 1);
                            updateCrate(idx, clone);
                          }}
                          className="w-7 h-7 flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--surface-hover)] transition-colors duration-150 ease-unslop cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                      </div>

                      {expandedSets[`${idx}-${setIdx}`] && (
                        <div className="p-4 border-t border-[var(--border)] space-y-4">
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <div>
                              <label className="block text-xs text-[var(--text-secondary)] mb-1">{t('lootCrateEditor.setWeight', 'Set Weight')}</label>
                              <NumberInput
                                className={compactNumberClass}
                                value={set.SetWeight}
                                onValueChange={(n) => { const clone = cloneCrate(parsed); clone.ItemSets[setIdx].SetWeight = n; updateCrate(idx, clone); }}
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[var(--text-secondary)] mb-1">{t('lootCrateEditor.minItems', 'Min Items')}</label>
                              <NumberInput
                                className={compactNumberClass}
                                value={set.MinNumItems}
                                onValueChange={(n) => { const clone = cloneCrate(parsed); clone.ItemSets[setIdx].MinNumItems = n; updateCrate(idx, clone); }}
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[var(--text-secondary)] mb-1">{t('lootCrateEditor.maxItems', 'Max Items')}</label>
                              <NumberInput
                                className={compactNumberClass}
                                value={set.MaxNumItems}
                                onValueChange={(n) => { const clone = cloneCrate(parsed); clone.ItemSets[setIdx].MaxNumItems = n; updateCrate(idx, clone); }}
                              />
                            </div>
                            <div className="flex flex-col justify-end">
                              <button
                                type="button"
                                onClick={() => {
                                  const clone = cloneCrate(parsed);
                                  clone.ItemSets[setIdx].ItemEntries.push({
                                    EntryWeight: 1.0, ItemClassStrings: [''], ItemsWeights: [1.0], MinQuantity: 1, MaxQuantity: 1, MinQuality: 1.0, MaxQuality: 1.0, bForceBlueprint: false, ChanceToBeBlueprintOverride: 0.0
                                  });
                                  updateCrate(idx, clone);
                                }}
                                className="h-8 px-3 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] rounded-[6px] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer"
                              >
                                {t('lootCrateEditor.addItem', '+ Add Item')}
                              </button>
                            </div>
                          </div>

                          {set.ItemEntries.length > 0 && (
                            <div className="space-y-3 mt-3">
                              {set.ItemEntries.map((entry, entryIdx) => (
                                <div key={entryIdx} className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] p-3 flex flex-col gap-3 relative">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const clone = cloneCrate(parsed);
                                      clone.ItemSets[setIdx].ItemEntries.splice(entryIdx, 1);
                                      updateCrate(idx, clone);
                                    }}
                                    className="absolute top-2.5 right-2.5 w-6 h-6 flex items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                                  >
                                    <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                                  </button>
                                  <div className="pr-8">
                                    <div className="flex items-center justify-between mb-2">
                                      <label className="block text-xs font-medium text-[var(--text-secondary)]">{t('lootCrateEditor.itemClasses', 'Item Classes (Options)')}</label>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const clone = cloneCrate(parsed);
                                          clone.ItemSets[setIdx].ItemEntries[entryIdx].ItemClassStrings.push('');
                                          clone.ItemSets[setIdx].ItemEntries[entryIdx].ItemsWeights.push(1.0);
                                          updateCrate(idx, clone);
                                        }}
                                        className="text-xs bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] px-2 py-1 rounded-[4px] border border-[var(--border)] transition-colors cursor-pointer"
                                      >
                                        {t('lootCrateEditor.addOption', '+ Add Option')}
                                      </button>
                                    </div>
                                    <div className="space-y-2">
                                      {entry.ItemClassStrings.map((itemClass, classIdx) => (
                                        <div key={classIdx} className="flex gap-2 items-center">
                                          <div className="flex-grow">
                                            <input
                                              type="text"
                                              className="w-full h-8 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[6px] px-2.5 text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                                              value={itemClass}
                                              onChange={(e) => { const clone = cloneCrate(parsed); clone.ItemSets[setIdx].ItemEntries[entryIdx].ItemClassStrings[classIdx] = e.target.value; updateCrate(idx, clone); }}
                                              list="ark-items"
                                              placeholder={t('lootCrateEditor.itemPlaceholder', 'PrimalItemResource_Stone_C')}
                                            />
                                          </div>
                                          <div className="w-24 shrink-0 flex items-center gap-1.5" title={t('lootCrateEditor.weightTitle', 'Probability weight relative to other options in this entry')}>
                                            <label className="text-xs text-[var(--text-muted)]">{t('lootCrateEditor.wt', 'Wt')}</label>
                                            <NumberInput
                                              className={compactNumberClass}
                                              value={entry.ItemsWeights[classIdx] !== undefined ? entry.ItemsWeights[classIdx] : 1.0}
                                              onValueChange={(n) => { const clone = cloneCrate(parsed); clone.ItemSets[setIdx].ItemEntries[entryIdx].ItemsWeights[classIdx] = n; updateCrate(idx, clone); }}
                                            />
                                          </div>
                                          {entry.ItemClassStrings.length > 1 && (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                const clone = cloneCrate(parsed);
                                                clone.ItemSets[setIdx].ItemEntries[entryIdx].ItemClassStrings.splice(classIdx, 1);
                                                clone.ItemSets[setIdx].ItemEntries[entryIdx].ItemsWeights.splice(classIdx, 1);
                                                updateCrate(idx, clone);
                                              }}
                                              className="w-7 h-7 flex items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--surface-hover)] shrink-0 cursor-pointer"
                                              title={t('lootCrateEditor.removeOption', 'Remove Option')}
                                            >
                                              <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                                            </button>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                                    <div>
                                      <label className="block text-xs text-[var(--text-muted)] mb-1">{t('lootCrateEditor.weight', 'Weight')}</label>
                                      <NumberInput className={compactNumberClass} value={entry.EntryWeight} onValueChange={(n) => { const clone = cloneCrate(parsed); clone.ItemSets[setIdx].ItemEntries[entryIdx].EntryWeight = n; updateCrate(idx, clone); }} />
                                    </div>
                                    <div>
                                      <label className="block text-xs text-[var(--text-muted)] mb-1">{t('lootCrateEditor.minQty', 'Min Qty')}</label>
                                      <NumberInput className={compactNumberClass} value={entry.MinQuantity} onValueChange={(n) => { const clone = cloneCrate(parsed); clone.ItemSets[setIdx].ItemEntries[entryIdx].MinQuantity = n; updateCrate(idx, clone); }} />
                                    </div>
                                    <div>
                                      <label className="block text-xs text-[var(--text-muted)] mb-1">{t('lootCrateEditor.maxQty', 'Max Qty')}</label>
                                      <NumberInput className={compactNumberClass} value={entry.MaxQuantity} onValueChange={(n) => { const clone = cloneCrate(parsed); clone.ItemSets[setIdx].ItemEntries[entryIdx].MaxQuantity = n; updateCrate(idx, clone); }} />
                                    </div>
                                    <div>
                                      <label className="block text-xs text-[var(--text-muted)] mb-1">{t('lootCrateEditor.minQuality', 'Min Quality')}</label>
                                      <NumberInput className={compactNumberClass} value={entry.MinQuality} onValueChange={(n) => { const clone = cloneCrate(parsed); clone.ItemSets[setIdx].ItemEntries[entryIdx].MinQuality = n; updateCrate(idx, clone); }} />
                                    </div>
                                    <div>
                                      <label className="block text-xs text-[var(--text-muted)] mb-1">{t('lootCrateEditor.maxQuality', 'Max Quality')}</label>
                                      <NumberInput className={compactNumberClass} value={entry.MaxQuality} onValueChange={(n) => { const clone = cloneCrate(parsed); clone.ItemSets[setIdx].ItemEntries[entryIdx].MaxQuality = n; updateCrate(idx, clone); }} />
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
        {crates.length === 0 && (
          <div className="text-center py-8 bg-[var(--surface)] border border-[var(--border)] border-dashed rounded-[12px] p-6">
            <PackageOpen className="w-8 h-8 mx-auto text-[var(--text-muted)] mb-2" strokeWidth={1.5} />
            <p className="text-xs text-[var(--text-secondary)]">{t('lootCrateEditor.empty', 'No loot crate overrides configured')}</p>
            <button
              type="button"
              onClick={addCrate}
              className="mt-3 h-8 px-4 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] rounded-[6px] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer"
            >
              {t('lootCrateEditor.addFirst', 'Add First Override')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
