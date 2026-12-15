import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2, ShieldAlert, ArrowRight, Dna } from 'lucide-react';
import { VANILLA_CREATURES } from '../../ase/data/creatures';

interface DinoSpawnEditorProps {
  value: string;
  onChange: (value: string) => void;
}

export interface NPCReplacement {
  FromClassName: string;
  ToClassName: string;
}

export const parseReplacements = (val: string): NPCReplacement[] => {
  if (!val) return [];
  const lines = val.split('\n').filter(l => l.trim());
  return lines.map(line => {
    const fromMatch = line.match(/FromClassName="([^"]+)"/);
    const toMatch = line.match(/ToClassName="([^"]*)"/);
    if (fromMatch) {
      return { FromClassName: fromMatch[1], ToClassName: toMatch ? toMatch[1] : '' };
    }
    return null;
  }).filter((r): r is NPCReplacement => r !== null);
};

export const stringifyReplacements = (replacements: NPCReplacement[]): string => {
  return replacements.map(r => `(FromClassName="${r.FromClassName}",ToClassName="${r.ToClassName}")`).join('\n');
};

export function DinoSpawnEditor({ value, onChange }: DinoSpawnEditorProps) {
  const { t } = useTranslation();
  const replacements = useMemo(() => parseReplacements(value), [value]);

  const updateReplacement = (idx: number, newRep: NPCReplacement) => {
    const newReps = [...replacements];
    newReps[idx] = newRep;
    onChange(stringifyReplacements(newReps));
  };

  const removeReplacement = (idx: number) => {
    const newReps = [...replacements];
    newReps.splice(idx, 1);
    onChange(stringifyReplacements(newReps));
  };

  const addReplacement = () => {
    onChange(stringifyReplacements([...replacements, { FromClassName: 'Dodo_Character_BP_C', ToClassName: '' }]));
  };

  const sortedCreatures = useMemo(() => {
    return [...VANILLA_CREATURES].sort((a, b) => a.name.localeCompare(b.name));
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center bg-[var(--surface)] p-4 rounded-[12px] border border-[var(--border)] gap-4">
        <div>
          <h3 className="font-medium text-sm text-[var(--text-primary)] flex items-center gap-2">
            <Dna className="w-4 h-4 text-[var(--accent)]" strokeWidth={1.5} />
            <span>{t('dinoSpawnEditor.title', 'Dino Spawn Replacements')}</span>
          </h3>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('dinoSpawnEditor.subtitle', 'Replace one creature type with another or remove it entirely')}</p>
        </div>
        <button
          type="button"
          onClick={addReplacement}
          className="h-9 px-3.5 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] rounded-[8px] flex items-center gap-1.5 text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" strokeWidth={1.5} />
          <span>{t('dinoSpawnEditor.addReplacement', 'Add Replacement')}</span>
        </button>
      </div>

      <div className="space-y-3">
        {replacements.map((rep, idx) => (
          <div key={idx} className="bg-[var(--surface)] border border-[var(--border)] rounded-[12px] p-4 flex flex-col md:flex-row items-center gap-4 relative">
            <button
              type="button"
              onClick={() => removeReplacement(idx)}
              className="absolute top-2 right-2 h-8 w-8 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--surface-hover)] rounded-[6px] transition-colors md:relative md:top-0 md:right-0 md:ml-auto cursor-pointer"
              title={t('dinoSpawnEditor.removeOverride', 'Remove override')}
            >
              <Trash2 className="w-4 h-4" strokeWidth={1.5} />
            </button>

            <div className="w-full md:flex-1 space-y-1.5">
              <label className="block text-xs font-medium text-[var(--text-secondary)]">{t('dinoSpawnEditor.replaceOriginal', 'Replace (Original Creature)')}</label>
              <select
                className="w-full h-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] px-3 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                value={rep.FromClassName}
                onChange={(e) => updateReplacement(idx, { ...rep, FromClassName: e.target.value })}
              >
                <option value="">{t('dinoSpawnEditor.selectCreature', 'Select creature')}</option>
                {sortedCreatures.map(c => (
                  <option key={c.className + '-from'} value={c.className}>{c.name}</option>
                ))}
              </select>
            </div>

            <div className="hidden md:flex items-center justify-center pt-5">
              <ArrowRight className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
            </div>

            <div className="w-full md:flex-1 space-y-1.5">
              <label className="block text-xs font-medium text-[var(--text-secondary)]">{t('dinoSpawnEditor.withReplacement', 'With (Replacement Creature)')}</label>
              <select
                className="w-full h-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] px-3 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                value={rep.ToClassName}
                onChange={(e) => updateReplacement(idx, { ...rep, ToClassName: e.target.value })}
              >
                <option value="">{t('dinoSpawnEditor.removeEntirely', '[ Remove Entirely ]')}</option>
                {sortedCreatures.map(c => (
                  <option key={c.className + '-to'} value={c.className}>{c.name}</option>
                ))}
              </select>
            </div>
          </div>
        ))}
        {replacements.length === 0 && (
          <div className="text-center py-8 bg-[var(--surface)] border border-[var(--border)] border-dashed rounded-[12px] p-6">
            <ShieldAlert className="w-8 h-8 mx-auto text-[var(--text-muted)] mb-2" strokeWidth={1.5} />
            <p className="text-xs text-[var(--text-secondary)]">{t('dinoSpawnEditor.empty', 'No dinosaur replacements configured')}</p>
            <button
              type="button"
              onClick={addReplacement}
              className="mt-3 h-8 px-3.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] rounded-[6px] text-xs font-medium transition-colors cursor-pointer"
            >
              {t('dinoSpawnEditor.addFirst', 'Add First Replacement')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
