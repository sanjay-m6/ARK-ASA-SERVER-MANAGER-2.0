import { useState, useEffect } from 'react';
import { Plus, Trash2, Edit2, Check, Box } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { NumberInput } from '../ui/NumberInput';

interface ResourceRequirement {
    ResourceItemTypeString: string;
    BaseResourceRequirement: number;
    bCraftingRequireExactResourceType: boolean;
}

interface CraftingCostOverride {
    ItemClassString: string;
    BaseCraftingResourceRequirements: ResourceRequirement[];
}

function parseCraftingCostLine(line: string): CraftingCostOverride {
    const result: CraftingCostOverride = {
        ItemClassString: '',
        BaseCraftingResourceRequirements: []
    };

    const itemMatch = line.match(/ItemClassString="([^"]+)"/);
    if (itemMatch) {
        result.ItemClassString = itemMatch[1];
    }

    const reqsStart = line.indexOf('BaseCraftingResourceRequirements=(');
    if (reqsStart !== -1) {
        const innerStr = line.substring(reqsStart + 'BaseCraftingResourceRequirements=('.length);
        const regex = /\(ResourceItemTypeString="([^"]+)",BaseResourceRequirement=([0-9.]+)(?:,bCraftingRequireExactResourceType=(True|False))?/gi;
        let match;
        while ((match = regex.exec(innerStr)) !== null) {
            result.BaseCraftingResourceRequirements.push({
                ResourceItemTypeString: match[1],
                BaseResourceRequirement: parseFloat(match[2]) || 1.0,
                bCraftingRequireExactResourceType: match[3] ? match[3].toLowerCase() === 'true' : false
            });
        }
    }
    return result;
}

function serializeCraftingCostLine(cost: CraftingCostOverride): string {
    const reqs = cost.BaseCraftingResourceRequirements.map(req => 
        `(ResourceItemTypeString="${req.ResourceItemTypeString}",BaseResourceRequirement=${req.BaseResourceRequirement.toFixed(1)},bCraftingRequireExactResourceType=${req.bCraftingRequireExactResourceType ? 'True' : 'False'})`
    ).join(',');
    return `(ItemClassString="${cost.ItemClassString}",BaseCraftingResourceRequirements=(${reqs}))`;
}

interface CraftingCostEditorProps {
    value: string;
    onChange: (value: string) => void;
}

export function CraftingCostEditor({ value, onChange }: CraftingCostEditorProps) {
    const { t } = useTranslation();
    const [entries, setEntries] = useState<CraftingCostOverride[]>([]);
    const [editingIndex, setEditingIndex] = useState<number | null>(null);
    const [editForm, setEditForm] = useState<CraftingCostOverride | null>(null);

    useEffect(() => {
        if (!value) {
            setEntries([]);
            return;
        }
        const parsed = value.split('\n')
            .map(l => l.trim())
            .filter(l => l.startsWith('('))
            .map(parseCraftingCostLine);
        setEntries(parsed);
    }, [value]);

    const updateEntries = (newEntries: CraftingCostOverride[]) => {
        setEntries(newEntries);
        onChange(newEntries.map(serializeCraftingCostLine).join('\n'));
    };

    const handleAdd = () => {
        const newEntry: CraftingCostOverride = {
            ItemClassString: 'PrimalItem_NewItem_C',
            BaseCraftingResourceRequirements: []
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
        setEditForm({ ...entries[index], BaseCraftingResourceRequirements: [...entries[index].BaseCraftingResourceRequirements.map(r => ({ ...r }))] });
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

    const addResourceRequirement = () => {
        if (!editForm) return;
        setEditForm({
            ...editForm,
            BaseCraftingResourceRequirements: [
                ...editForm.BaseCraftingResourceRequirements,
                {
                    ResourceItemTypeString: 'PrimalItemResource_Wood_C',
                    BaseResourceRequirement: 1.0,
                    bCraftingRequireExactResourceType: false
                }
            ]
        });
    };

    const removeResourceRequirement = (idx: number) => {
        if (!editForm) return;
        const newReqs = [...editForm.BaseCraftingResourceRequirements];
        newReqs.splice(idx, 1);
        setEditForm({
            ...editForm,
            BaseCraftingResourceRequirements: newReqs
        });
    };

    const updateResourceRequirement = (idx: number, field: keyof ResourceRequirement, val: any) => {
        if (!editForm) return;
        const newReqs = [...editForm.BaseCraftingResourceRequirements];
        newReqs[idx] = { ...newReqs[idx], [field]: val };
        setEditForm({
            ...editForm,
            BaseCraftingResourceRequirements: newReqs
        });
    };

    return (
        <div className="space-y-4">
            <div className="flex justify-end">
                <button
                    onClick={handleAdd}
                    className="flex items-center gap-2 px-3 py-1.5 bg-sky-500/15 text-sky-400 hover:bg-sky-500/25 rounded-lg transition-colors text-xs font-medium border border-sky-500/25 cursor-pointer"
                >
                    <Plus className="w-4 h-4" strokeWidth={1.5} />
                    {t('craftingCostEditor.addOverride', 'Add Crafting Cost Override')}
                </button>
            </div>

            <div className="grid grid-cols-1 gap-3">
                {entries.map((entry, idx) => (
                    <div key={idx} className="bg-[var(--surface)] border border-[var(--border)] rounded-xl overflow-hidden">
                        {editingIndex === idx && editForm ? (
                            <div className="p-4 space-y-5 bg-[var(--bg-primary)]">
                                <div>
                                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">{t('craftingCostEditor.itemToOverride', 'Item to Override (Class Name)')}</label>
                                    <input
                                        type="text"
                                        value={editForm.ItemClassString}
                                        onChange={(e) => setEditForm({ ...editForm, ItemClassString: e.target.value })}
                                        className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 py-2 text-sm text-[var(--text-primary)] font-mono focus:outline-none focus:border-sky-500"
                                        placeholder={t('craftingCostEditor.itemPlaceholder', 'e.g., PrimalItem_WeaponStoneHatchet_C')}
                                    />
                                </div>
                                
                                <div className="space-y-3">
                                    <div className="flex items-center justify-between">
                                        <label className="block text-xs font-medium text-[var(--text-secondary)]">{t('craftingCostEditor.resourceRequirements', 'Resource Requirements')}</label>
                                        <button
                                            onClick={addResourceRequirement}
                                            className="flex items-center gap-1.5 px-2.5 py-1 bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] text-[var(--text-primary)] rounded-md text-xs font-medium transition-colors cursor-pointer"
                                        >
                                            <Plus className="w-3 h-3" />
                                            {t('craftingCostEditor.addResource', 'Add Resource')}
                                        </button>
                                    </div>
                                    
                                    <div className="space-y-2 max-h-60 overflow-y-auto pr-1 custom-scrollbar">
                                        {editForm.BaseCraftingResourceRequirements.length === 0 ? (
                                            <div className="text-center py-4 text-xs text-[var(--text-muted)] border border-dashed border-[var(--border)] rounded-lg">
                                                {t('craftingCostEditor.noResources', 'No resources added. This will make the item free to craft.')}
                                            </div>
                                        ) : (
                                            editForm.BaseCraftingResourceRequirements.map((req, rIdx) => (
                                                <div key={rIdx} className="flex items-center gap-3 bg-[var(--surface)] p-2.5 rounded-lg border border-[var(--border)]">
                                                    <div className="flex-1 space-y-2">
                                                        <div className="flex gap-2">
                                                            <input
                                                                type="text"
                                                                value={req.ResourceItemTypeString}
                                                                onChange={(e) => updateResourceRequirement(rIdx, 'ResourceItemTypeString', e.target.value)}
                                                                placeholder={t('craftingCostEditor.resourceClassName', 'Resource Class Name')}
                                                                className="flex-1 bg-[var(--input-background)] border border-[var(--input-border)] rounded px-2.5 py-1 text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:border-sky-500"
                                                            />
                                                            <NumberInput
                                                                min={0}
                                                                value={req.BaseResourceRequirement}
                                                                onValueChange={(n) => updateResourceRequirement(rIdx, 'BaseResourceRequirement', n)}
                                                                placeholder={t('craftingCostEditor.amount', 'Amount')}
                                                                className="w-20 bg-[var(--input-background)] border border-[var(--input-border)] rounded px-2.5 py-1 text-xs font-mono tabular-nums text-[var(--text-primary)] focus:outline-none focus:border-sky-500"
                                                            />
                                                        </div>
                                                        <label className="flex items-center gap-2 cursor-pointer group w-fit">
                                                            <div className="relative flex items-center justify-center">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={req.bCraftingRequireExactResourceType}
                                                                    onChange={(e) => updateResourceRequirement(rIdx, 'bCraftingRequireExactResourceType', e.target.checked)}
                                                                    className="peer sr-only"
                                                                />
                                                                <div className="w-4 h-4 border border-[var(--input-border)] rounded bg-[var(--input-background)] peer-checked:bg-sky-500 peer-checked:border-sky-500 transition-colors"></div>
                                                                <Check className="absolute w-2.5 h-2.5 text-slate-950 opacity-0 peer-checked:opacity-100 transition-opacity" />
                                                            </div>
                                                            <span className="text-xs font-medium text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] transition-colors">{t('craftingCostEditor.requireExactType', 'Require Exact Type')}</span>
                                                        </label>
                                                    </div>
                                                    <button
                                                        onClick={() => removeResourceRequirement(rIdx)}
                                                        className="p-1.5 text-rose-400 hover:bg-rose-500/15 rounded-md transition-colors cursor-pointer"
                                                    >
                                                        <Trash2 className="w-4 h-4" />
                                                    </button>
                                                </div>
                                            ))
                                        )}
                                    </div>
                                </div>

                                <div className="flex justify-end gap-2 pt-3 border-t border-[var(--border)]">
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
                            <div className="p-3.5 flex items-start justify-between group">
                                <div className="flex items-start gap-3">
                                    <div className="p-2 bg-sky-500/10 text-sky-400 border border-sky-500/20 rounded-lg shrink-0 mt-0.5">
                                        <Box className="w-4 h-4" strokeWidth={1.5} />
                                    </div>
                                    <div className="flex flex-col">
                                        <span className="text-sm font-semibold text-[var(--text-primary)] font-mono break-all">{entry.ItemClassString}</span>
                                        <div className="flex flex-wrap items-center gap-2 mt-1.5">
                                            {entry.BaseCraftingResourceRequirements.map((req, rIdx) => (
                                                <span key={rIdx} className="text-xs text-[var(--text-secondary)] bg-[var(--bg-primary)] px-2 py-0.5 rounded border border-[var(--border)] tabular-nums">
                                                    {req.BaseResourceRequirement}x <span className="text-sky-400">{req.ResourceItemTypeString.replace(/PrimalItemResource_|_C/g, '')}</span>
                                                </span>
                                            ))}
                                            {entry.BaseCraftingResourceRequirements.length === 0 && (
                                                <span className="text-xs text-emerald-400 font-medium">{t('craftingCostEditor.freeToCraft', 'Free to craft')}</span>
                                            )}
                                        </div>
                                    </div>
                                </div>
                                <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0 ml-4">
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
                        {t('craftingCostEditor.empty', 'No crafting cost overrides configured. Click add to create one.')}
                    </div>
                )}
            </div>
        </div>
    );
}
