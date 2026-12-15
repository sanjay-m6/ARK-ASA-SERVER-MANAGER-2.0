import { useState, useEffect } from 'react';
import { Plus, Trash2, Edit2, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { NumberInput } from '../ui/NumberInput';
interface EngramOverride {
    EngramClassName: string;
    EngramHidden: boolean;
    EngramPointsCost: number;
    EngramLevelRequirement: number;
    RemoveEngramPreReq: boolean;
}

function parseEngramLine(line: string): EngramOverride {
    const defaultEngram: EngramOverride = {
        EngramClassName: '',
        EngramHidden: false,
        EngramPointsCost: 0,
        EngramLevelRequirement: 1,
        RemoveEngramPreReq: false
    };

    if (!line.trim().startsWith('(')) return defaultEngram;

    const inner = line.trim().slice(1, -1);
    const parts = inner.split(',').map(p => p.trim());
    
    parts.forEach(part => {
        const [k, ...vParts] = part.split('=');
        if (!k || vParts.length === 0) return;
        
        const key = k.trim();
        const v = vParts.join('=').trim();
        
        if (key === 'EngramClassName') {
            defaultEngram.EngramClassName = v.replace(/^"|"$/g, '');
        } else if (key === 'EngramHidden') {
            defaultEngram.EngramHidden = v.toLowerCase() === 'true';
        } else if (key === 'EngramPointsCost') {
            defaultEngram.EngramPointsCost = parseInt(v) || 0;
        } else if (key === 'EngramLevelRequirement') {
            defaultEngram.EngramLevelRequirement = parseInt(v) || 1;
        } else if (key === 'RemoveEngramPreReq') {
            defaultEngram.RemoveEngramPreReq = v.toLowerCase() === 'true';
        }
    });

    return defaultEngram;
}

function serializeEngramLine(engram: EngramOverride): string {
    return `(EngramClassName="${engram.EngramClassName}",EngramHidden=${engram.EngramHidden ? 'True' : 'False'},EngramPointsCost=${engram.EngramPointsCost},EngramLevelRequirement=${engram.EngramLevelRequirement},RemoveEngramPreReq=${engram.RemoveEngramPreReq ? 'True' : 'False'})`;
}

interface EngramOverridesEditorProps {
    value: string;
    onChange: (value: string) => void;
}

export function EngramOverridesEditor({ value, onChange }: EngramOverridesEditorProps) {
    const { t } = useTranslation();
    const [entries, setEntries] = useState<EngramOverride[]>([]);
    const [editingIndex, setEditingIndex] = useState<number | null>(null);
    const [editForm, setEditForm] = useState<EngramOverride | null>(null);

    useEffect(() => {
        if (!value) {
            setEntries([]);
            return;
        }
        const parsed = value.split('\n')
            .map(l => l.trim())
            .filter(l => l.startsWith('('))
            .map(parseEngramLine);
        setEntries(parsed);
    }, [value]);

    const updateEntries = (newEntries: EngramOverride[]) => {
        setEntries(newEntries);
        onChange(newEntries.map(serializeEngramLine).join('\n'));
    };

    const handleAdd = () => {
        const newEntry: EngramOverride = {
            EngramClassName: 'EngramEntry_NewItem_C',
            EngramHidden: false,
            EngramPointsCost: 0,
            EngramLevelRequirement: 1,
            RemoveEngramPreReq: false
        };
        const newEntries = [...entries, newEntry];
        updateEntries(newEntries);
        setEditingIndex(newEntries.length - 1);
        setEditForm(newEntry);
    };

    const handleDelete = (index: number) => {
        const newEntries = [...entries];
        newEntries.splice(index, 1);
        updateEntries(newEntries);
        if (editingIndex === index) {
            setEditingIndex(null);
            setEditForm(null);
        } else if (editingIndex !== null && editingIndex > index) {
            setEditingIndex(editingIndex - 1);
        }
    };

    const handleEdit = (index: number) => {
        setEditingIndex(index);
        setEditForm(entries[index]);
    };

    const handleSaveEdit = () => {
        if (editingIndex !== null && editForm) {
            const newEntries = [...entries];
            newEntries[editingIndex] = editForm;
            updateEntries(newEntries);
            setEditingIndex(null);
            setEditForm(null);
        }
    };

    const handleCancelEdit = () => {
        setEditingIndex(null);
        setEditForm(null);
    };

    return (
        <div className="space-y-4">
            <div className="flex justify-end">
                <button
                    onClick={handleAdd}
                    className="flex items-center gap-2 px-3 py-1.5 bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 rounded-lg transition-colors text-xs font-medium border border-emerald-500/25 cursor-pointer"
                >
                    <Plus className="w-4 h-4" strokeWidth={1.5} />
                    {t('engramOverridesEditor.addOverride', 'Add Engram Override')}
                </button>
            </div>

            <div className="grid grid-cols-1 gap-3">
                {entries.map((entry, idx) => (
                    <div key={idx} className="bg-[var(--surface)] border border-[var(--border)] rounded-xl overflow-hidden">
                        {editingIndex === idx && editForm ? (
                            <div className="p-4 space-y-4 bg-[var(--bg-primary)]">
                                <div>
                                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">{t('engramOverridesEditor.className', 'Engram Class Name')}</label>
                                    <input
                                        type="text"
                                        value={editForm.EngramClassName}
                                        onChange={(e) => setEditForm({ ...editForm, EngramClassName: e.target.value })}
                                        className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 py-2 text-sm font-mono text-[var(--text-primary)] focus:outline-none focus:border-sky-500"
                                    />
                                </div>
                                <div className="grid grid-cols-2 gap-4">
                                    <div>
                                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">{t('engramOverridesEditor.pointsCost', 'Points Cost')}</label>
                                        <NumberInput
                                            integer
                                            min={0}
                                            value={editForm.EngramPointsCost}
                                            onValueChange={(n) => setEditForm({ ...editForm, EngramPointsCost: n })}
                                            className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-[var(--text-primary)] focus:outline-none focus:border-sky-500"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">{t('engramOverridesEditor.levelRequirement', 'Level Requirement')}</label>
                                        <NumberInput
                                            integer
                                            min={0}
                                            value={editForm.EngramLevelRequirement}
                                            onValueChange={(n) => setEditForm({ ...editForm, EngramLevelRequirement: n })}
                                            className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 py-2 text-sm font-mono tabular-nums text-[var(--text-primary)] focus:outline-none focus:border-sky-500"
                                        />
                                    </div>
                                </div>
                                <div className="flex items-center gap-6 pt-2">
                                    <label className="flex items-center gap-2 cursor-pointer group">
                                        <div className="relative flex items-center justify-center">
                                            <input
                                                type="checkbox"
                                                checked={editForm.EngramHidden}
                                                onChange={(e) => setEditForm({ ...editForm, EngramHidden: e.target.checked })}
                                                className="peer sr-only"
                                            />
                                            <div className="w-4 h-4 border border-[var(--input-border)] rounded bg-[var(--input-background)] peer-checked:bg-sky-500 peer-checked:border-sky-500 transition-colors"></div>
                                            <Check className="absolute w-3 h-3 text-slate-950 opacity-0 peer-checked:opacity-100 transition-opacity" />
                                        </div>
                                        <span className="text-xs font-medium text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] transition-colors">{t('engramOverridesEditor.hidden', 'Hidden')}</span>
                                    </label>

                                    <label className="flex items-center gap-2 cursor-pointer group">
                                        <div className="relative flex items-center justify-center">
                                            <input
                                                type="checkbox"
                                                checked={editForm.RemoveEngramPreReq}
                                                onChange={(e) => setEditForm({ ...editForm, RemoveEngramPreReq: e.target.checked })}
                                                className="peer sr-only"
                                            />
                                            <div className="w-4 h-4 border border-[var(--input-border)] rounded bg-[var(--input-background)] peer-checked:bg-sky-500 peer-checked:border-sky-500 transition-colors"></div>
                                            <Check className="absolute w-3 h-3 text-slate-950 opacity-0 peer-checked:opacity-100 transition-opacity" />
                                        </div>
                                        <span className="text-xs font-medium text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] transition-colors">{t('engramOverridesEditor.removePrereqs', 'Remove Prerequisites')}</span>
                                    </label>
                                </div>
                                <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border)]">
                                    <button
                                        onClick={handleCancelEdit}
                                        className="px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                                    >
                                        {t('common.cancel', 'Cancel')}
                                    </button>
                                    <button
                                        onClick={handleSaveEdit}
                                        className="px-3.5 py-1.5 bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                                    >
                                        {t('common.save', 'Save')}
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <div className="p-3.5 flex items-center justify-between group">
                                <div className="flex flex-col">
                                    <span className="text-sm font-semibold font-mono text-sky-400">{entry.EngramClassName}</span>
                                    <div className="flex items-center gap-4 mt-1 text-xs text-[var(--text-secondary)] tabular-nums">
                                        <span>{t('engramOverridesEditor.costLabel', 'Cost:')} <span className="text-[var(--text-primary)] font-mono">{entry.EngramPointsCost}</span></span>
                                        <span>{t('engramOverridesEditor.levelLabel', 'Level:')} <span className="text-[var(--text-primary)] font-mono">{entry.EngramLevelRequirement}</span></span>
                                        {entry.EngramHidden && <span className="text-rose-400 font-medium">{t('engramOverridesEditor.hidden', 'Hidden')}</span>}
                                        {entry.RemoveEngramPreReq && <span className="text-amber-400 font-medium">{t('engramOverridesEditor.noPrereqs', 'No Pre-reqs')}</span>}
                                    </div>
                                </div>
                                <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                    <button
                                        onClick={() => handleEdit(idx)}
                                        className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-md transition-colors cursor-pointer"
                                    >
                                        <Edit2 className="w-4 h-4" />
                                    </button>
                                    <button
                                        onClick={() => handleDelete(idx)}
                                        className="p-1.5 text-rose-400 hover:text-rose-300 hover:bg-rose-500/15 rounded-md transition-colors cursor-pointer"
                                    >
                                        <Trash2 className="w-4 h-4" />
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                ))}
                {entries.length === 0 && (
                    <div className="text-center py-6 text-xs text-[var(--text-muted)] bg-[var(--surface)] border border-[var(--border)] border-dashed rounded-xl">
                        {t('engramOverridesEditor.empty', 'No engram overrides configured. Click add to create one.')}
                    </div>
                )}
            </div>
        </div>
    );
}
