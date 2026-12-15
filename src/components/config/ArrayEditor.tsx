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
        <div className="bg-[var(--surface)] rounded-[12px] p-4 border border-[var(--border)]">
            <div className="flex items-center justify-between mb-4">
                <h4 className="text-sm font-medium text-[var(--text-primary)]">{label}</h4>
                <button
                    type="button"
                    onClick={handleAdd}
                    className="h-8 flex items-center gap-1.5 px-3 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] rounded-[6px] transition-colors duration-150 ease-unslop text-xs font-medium cursor-pointer"
                >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>{t('arrayEditor.addEntry', 'Add Entry')}</span>
                </button>
            </div>

            <div className="space-y-2">
                {items.length === 0 && (
                    <div className="text-center py-6 text-[var(--text-muted)] text-xs bg-[var(--bg-deep)] rounded-[8px] border border-dashed border-[var(--border)]">
                        {t('arrayEditor.noEntries', 'No entries configured')}
                    </div>
                )}

                {items.map((item) => (
                    <div
                        key={item.id}
                        className={cn(
                            'p-3 rounded-[8px] border transition-colors duration-150 ease-unslop',
                            editingId === item.id
                                ? 'bg-[var(--surface-hover)] border-[var(--accent)]/50'
                                : 'bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)]'
                        )}
                    >
                        {editingId === item.id ? (
                            <div className="space-y-3">
                                <div className="grid grid-cols-1 gap-2.5">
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
                                                className="w-full h-8 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[6px] px-2.5 text-xs font-mono text-[var(--text-primary)] focus:border-[var(--accent)] outline-none"
                                            />
                                        </div>
                                    ))}
                                </div>
                                <div className="flex justify-end gap-2 pt-2">
                                    <button
                                        type="button"
                                        onClick={() => setEditingId(null)}
                                        className="w-7 h-7 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-[6px] hover:bg-[var(--surface)] cursor-pointer"
                                    >
                                        <X className="w-4 h-4" strokeWidth={1.5} />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleSaveEdit}
                                        className="h-7 px-3 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] rounded-[6px] text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                                    >
                                        <Check className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        <span>{t('arrayEditor.confirm', 'Confirm')}</span>
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <div className="flex items-center justify-between group">
                                <div className="flex flex-wrap gap-x-4 gap-y-1">
                                    {Object.entries(item.fields).map(([k, v]) => (
                                        <div key={k} className="flex flex-col">
                                            <span className="text-xs text-[var(--text-muted)]">{templateLabel(k)}</span>
                                            <span className="text-xs text-[var(--text-primary)] font-mono tabular-nums">{v}</span>
                                        </div>
                                    ))}
                                </div>
                                <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setEditingId(item.id);
                                            setEditValues(item.fields);
                                        }}
                                        className="w-7 h-7 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface)] rounded-[6px] transition-colors cursor-pointer"
                                    >
                                        <Edit2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleRemove(item.id)}
                                        className="w-7 h-7 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--surface)] rounded-[6px] transition-colors cursor-pointer"
                                    >
                                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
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
