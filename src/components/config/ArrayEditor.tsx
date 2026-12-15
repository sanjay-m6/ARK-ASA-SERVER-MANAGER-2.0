import { useState, useEffect } from 'react';
import { Plus, Trash2, Edit2, Check, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../utils/helpers';

interface ArrayItem {
    id: string;
    fields: Record<string, string>;
}

interface ArrayEditorProps {
    label: string;
    value: string; // The raw INI string e.g. (ClassName="DinoX",Multiplier=2.0)
    onChange: (newValue: string) => void;
    template: Record<string, { label: string; placeholder: string }>;
    // Config key of the field, used to look up translated template labels (configEditor.templates.<fieldKey>.<prop>.label)
    fieldKey?: string;
}

export const ArrayEditor = ({ label, value, onChange, template, fieldKey }: ArrayEditorProps) => {
    const { t } = useTranslation();
    const templateLabel = (prop: string) => {
        const fallback = template[prop]?.label || prop;
        return fieldKey ? t(`configEditor.templates.${fieldKey}.${prop}.label`, { defaultValue: fallback }) : fallback;
    };
    const [items, setItems] = useState<ArrayItem[]>([]);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [editValues, setEditValues] = useState<Record<string, string>>({});

    // Parse INI string to items
    // ARK format: (Field1="Val1",Field2=2.0),(Field1="Val2",Field2=3.0)
    useEffect(() => {
        if (!value) {
            setItems([]);
            return;
        }

        const itemsMatch = value.match(/\(([^)]+)\)/g);
        if (!itemsMatch) {
            setItems([]);
            return;
        }

        const parsedItems = itemsMatch.map((raw, idx) => {
            const inner = raw.slice(1, -1);
            const fields: Record<string, string> = {};
            const pairs = inner.split(',');

            pairs.forEach(pair => {
                const [k, v] = pair.split('=');
                if (k && v) {
                    fields[k.trim()] = v.trim().replace(/^"|"$/g, '');
                }
            });

            return { id: idx.toString(), fields };
        });

        setItems(parsedItems);
    }, [value]);

    const serialize = (newItems: ArrayItem[]) => {
        const serialized = newItems.map(item => {
            const pairs = Object.entries(item.fields)
                .map(([k, v]) => {
                    const isNumeric = !isNaN(parseFloat(v)) && isFinite(Number(v));
                    const formattedValue = isNumeric ? v : `"${v}"`;
                    return `${k}=${formattedValue}`;
                })
                .join(',');
            return `(${pairs})`;
        }).join(',');
        onChange(serialized);
    };

    const handleAdd = () => {
        const newFields: Record<string, string> = {};
        Object.keys(template).forEach(key => newFields[key] = '');

        const newItem: ArrayItem = {
            id: Date.now().toString(),
            fields: newFields
        };

        setEditingId(newItem.id);
        setEditValues(newFields);
        setItems([...items, newItem]);
    };

    const handleSaveEdit = () => {
        const newItems = items.map(item =>
            item.id === editingId ? { ...item, fields: editValues } : item
        );
        setItems(newItems);
        serialize(newItems);
        setEditingId(null);
    };

    const handleRemove = (id: string) => {
        const newItems = items.filter(item => item.id !== id);
        setItems(newItems);
        serialize(newItems);
    };

    return (
        <div className="bg-[var(--surface)] rounded-xl p-4 border border-[var(--border)]">
            <div className="flex items-center justify-between mb-4">
                <h4 className="text-sm font-semibold text-[var(--text-primary)]">{label}</h4>
                <button
                    onClick={handleAdd}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 bg-sky-500/15 hover:bg-sky-500/25 text-sky-400 border border-sky-500/25 rounded-lg transition-colors text-xs font-medium cursor-pointer"
                >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.5} /> {t('arrayEditor.addEntry', 'Add Entry')}
                </button>
            </div>

            <div className="space-y-2">
                {items.length === 0 && (
                    <div className="text-center py-6 text-[var(--text-muted)] text-xs bg-[var(--bg-primary)] rounded-lg border border-dashed border-[var(--border)]">
                        {t('arrayEditor.noEntries', 'No entries configured')}
                    </div>
                )}

                {items.map((item) => (
                    <div
                        key={item.id}
                        className={cn(
                            "p-3 rounded-lg border transition-colors",
                            editingId === item.id
                                ? "bg-[var(--surface-hover)] border-sky-500/50"
                                : "bg-[var(--bg-primary)] border-[var(--border)] hover:border-[var(--border-hover)]"
                        )}
                    >
                        {editingId === item.id ? (
                            <div className="space-y-3">
                                <div className="grid grid-cols-1 gap-2">
                                    {Object.entries(template).map(([key, info]) => (
                                        <div key={key}>
                                            <label className="text-xs text-[var(--text-secondary)] font-medium mb-1 block">
                                                {templateLabel(key)}
                                            </label>
                                            <input
                                                type="text"
                                                value={editValues[key] || ''}
                                                placeholder={info.placeholder}
                                                onChange={(e) => setEditValues({ ...editValues, [key]: e.target.value })}
                                                className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-md px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-sky-500 outline-none"
                                            />
                                        </div>
                                    ))}
                                </div>
                                <div className="flex justify-end gap-2 pt-2">
                                    <button
                                        onClick={() => setEditingId(null)}
                                        className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-md hover:bg-[var(--surface-active)] cursor-pointer"
                                    >
                                        <X className="w-4 h-4" />
                                    </button>
                                    <button
                                        onClick={handleSaveEdit}
                                        className="px-3 py-1 bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-md text-xs font-semibold flex items-center gap-1 cursor-pointer"
                                    >
                                        <Check className="w-3.5 h-3.5" /> {t('arrayEditor.confirm', 'Confirm')}
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <div className="flex items-center justify-between group">
                                <div className="flex flex-wrap gap-x-4 gap-y-1">
                                    {Object.entries(item.fields).map(([k, v]) => (
                                        <div key={k} className="flex flex-col">
                                            <span className="text-[11px] text-[var(--text-muted)] font-medium">{templateLabel(k)}</span>
                                            <span className="text-xs text-[var(--text-primary)] font-mono">{v}</span>
                                        </div>
                                    ))}
                                </div>
                                <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                    <button
                                        onClick={() => {
                                            setEditingId(item.id);
                                            setEditValues(item.fields);
                                        }}
                                        className="p-1.5 text-[var(--text-muted)] hover:text-sky-400 transition-colors cursor-pointer"
                                    >
                                        <Edit2 className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                        onClick={() => handleRemove(item.id)}
                                        className="p-1.5 text-[var(--text-muted)] hover:text-rose-400 transition-colors cursor-pointer"
                                    >
                                        <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                ))}
            </div>
        </div>
    );
};
