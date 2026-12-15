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
      <div className="flex justify-between items-center bg-[var(--surface)] p-4 rounded-xl border border-[var(--border)] gap-4">
        <div>
          <h3 className="font-semibold text-sm text-[var(--text-primary)] flex items-center gap-2">
            <Dna className="w-4 h-4 text-sky-500" strokeWidth={1.5} />
            <span>{t('dinoSpawnEditor.title', 'Dino Spawn Replacements')}</span>
          </h3>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('dinoSpawnEditor.subtitle', 'Replace one type of dinosaur with another, or remove it entirely.')}</p>
        </div>
        <button
          onClick={addReplacement}
          className="h-9 px-3.5 bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" strokeWidth={1.5} />
          <span>{t('dinoSpawnEditor.addReplacement', 'Add Replacement')}</span>
        </button>
      </div>

      <div className="space-y-3">
        {replacements.map((rep, idx) => (
          <div key={idx} className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 flex flex-col md:flex-row items-center gap-4 relative">
            <button
              onClick={() => removeReplacement(idx)}
              className="absolute top-2 right-2 h-8 w-8 flex items-center justify-center text-[var(--text-muted)] hover:text-rose-500 hover:bg-rose-500/10 rounded-lg transition-colors md:relative md:top-0 md:right-0 md:ml-auto cursor-pointer"
              title={t('dinoSpawnEditor.removeOverride', 'Remove override')}
            >
              <Trash2 className="w-4 h-4" strokeWidth={1.5} />
            </button>

            <div className="w-full md:flex-1 space-y-1">
              <label className="block text-xs font-medium text-[var(--text-secondary)]">{t('dinoSpawnEditor.replaceOriginal', 'Replace (Original Creature)')}</label>
              <select
                className="w-full h-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)]"
                value={rep.FromClassName}
                onChange={(e) => updateReplacement(idx, { ...rep, FromClassName: e.target.value })}
              >
                <option value="">{t('dinoSpawnEditor.selectCreature', 'Select a creature...')}</option>
                {sortedCreatures.map(c => (
                  <option key={c.className + '-from'} value={c.className}>{c.name}</option>
                ))}
              </select>
            </div>

            <div className="hidden md:flex items-center justify-center pt-5">
              <ArrowRight className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
            </div>

            <div className="w-full md:flex-1 space-y-1">
              <label className="block text-xs font-medium text-[var(--text-secondary)]">{t('dinoSpawnEditor.withReplacement', 'With (Replacement Creature)')}</label>
              <select
                className="w-full h-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)]"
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
          <div className="text-center py-8 bg-[var(--surface)] border border-[var(--border)] border-dashed rounded-xl">
            <ShieldAlert className="w-8 h-8 mx-auto text-[var(--text-muted)] mb-2" strokeWidth={1.5} />
            <p className="text-xs text-[var(--text-secondary)]">{t('dinoSpawnEditor.empty', 'No dinosaur replacements configured.')}</p>
            <button
              onClick={addReplacement}
              className="mt-3 h-8 px-3.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors cursor-pointer"
            >
              {t('dinoSpawnEditor.addFirst', 'Add First Replacement')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
