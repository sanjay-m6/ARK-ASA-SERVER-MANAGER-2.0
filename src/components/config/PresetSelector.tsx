import { useState, useEffect, useRef } from 'react';
import { ChevronDown, Check, SlidersHorizontal, Download, Upload, Save, Trash2, X, Pencil, RefreshCw, Scale, Zap, Rocket, Flame, Shield, Wrench } from 'lucide-react';
import {
    PRESETS,
    ConfigPreset,
    getCustomPresets,
    saveCustomPreset,
    updateCustomPreset,
    deleteCustomPreset,
    exportPresetToJson,
    importPresetFromJson,
} from '../../data/presets';
import { cn } from '../../utils/helpers';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';

// Built-in presets (non-custom ids) get translated names/descriptions; custom presets keep user text
export const presetDisplayName = (t: any, preset: ConfigPreset) =>
    preset.id.startsWith('custom_') ? preset.name : t(`presetSelector.builtin.${preset.id}.name`, { defaultValue: preset.name });
export const presetDisplayDescription = (t: any, preset: ConfigPreset) =>
    preset.id.startsWith('custom_') ? preset.description : t(`presetSelector.builtin.${preset.id}.description`, { defaultValue: preset.description });

interface PresetSelectorProps {
    onApplyPreset: (preset: ConfigPreset) => void;
    currentPreset?: string;
    onSaveCurrentAsPreset?: (name: string, description: string) => void;
    onUpdatePresetWithCurrent?: (presetId: string) => void;
}

const renderPresetIcon = (id: string) => {
    const cls = 'w-4 h-4 text-[var(--text-muted)]';
    switch (id) {
        case 'official': return <Scale className={cls} strokeWidth={1.5} />;
        case 'boosted_2x': return <Zap className={cls} strokeWidth={1.5} />;
        case 'boosted_5x': return <Rocket className={cls} strokeWidth={1.5} />;
        case 'boosted_10x': return <Flame className={cls} strokeWidth={1.5} />;
        case 'pve_casual': return <Shield className={cls} strokeWidth={1.5} />;
        default: return <Wrench className={cls} strokeWidth={1.5} />;
    }
};

export const PresetSelector = ({ onApplyPreset, currentPreset, onSaveCurrentAsPreset, onUpdatePresetWithCurrent }: PresetSelectorProps) => {
    const { t } = useTranslation();
    const [isOpen, setIsOpen] = useState(false);
    const [customPresets, setCustomPresets] = useState<ConfigPreset[]>([]);
    const [showSaveDialog, setShowSaveDialog] = useState(false);
    const [saveName, setSaveName] = useState('');
    const [saveDesc, setSaveDesc] = useState('');
    const [showEditDialog, setShowEditDialog] = useState(false);
    const [editingPreset, setEditingPreset] = useState<ConfigPreset | null>(null);
    const [editName, setEditName] = useState('');
    const [editDesc, setEditDesc] = useState('');
    const fileInputRef = useRef<HTMLInputElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const [dropdownPos, setDropdownPos] = useState({ top: 0, right: 0 });

    useEffect(() => {
        setCustomPresets(getCustomPresets());
    }, [isOpen]);

    const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        try {
            const text = await file.text();
            const preset = importPresetFromJson(text);
            saveCustomPreset(preset);
            setCustomPresets(getCustomPresets());
            toast.success(t('presetSelector.toasts.imported', { defaultValue: 'Preset "{{name}}" imported successfully', name: preset.name }));
        } catch (err) {
            toast.error(t('presetSelector.toasts.importFailed', { defaultValue: 'Import failed: {{error}}', error: String(err) }));
        }
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const handleDeleteCustom = (presetId: string, e: React.MouseEvent) => {
        e.stopPropagation();
        deleteCustomPreset(presetId);
        setCustomPresets(getCustomPresets());
        toast.success(t('presetSelector.toasts.deleted', 'Preset deleted'));
    };

    const handleExportPreset = (preset: ConfigPreset, e: React.MouseEvent) => {
        e.stopPropagation();
        exportPresetToJson(preset);
        toast.success(t('presetSelector.toasts.exported', { defaultValue: 'Preset "{{name}}" exported', name: presetDisplayName(t, preset) }));
    };

    const handleSavePreset = () => {
        if (!saveName.trim()) { toast.error(t('presetSelector.toasts.enterName', 'Please enter a name')); return; }
        if (onSaveCurrentAsPreset) {
            onSaveCurrentAsPreset(saveName.trim(), saveDesc.trim());
        }
        setShowSaveDialog(false);
        setSaveName('');
        setSaveDesc('');
        setCustomPresets(getCustomPresets());
    };

    const handleOpenEditDialog = (preset: ConfigPreset, e: React.MouseEvent) => {
        e.stopPropagation();
        setEditingPreset(preset);
        setEditName(preset.name);
        setEditDesc(preset.description || '');
        setShowEditDialog(true);
        setIsOpen(false);
    };

    const handleSaveEdit = (alsoUpdateSettings: boolean = false) => {
        if (!editingPreset) return;
        if (!editName.trim()) {
            toast.error(t('presetSelector.toasts.enterName', 'Please enter a name'));
            return;
        }

        if (alsoUpdateSettings && onUpdatePresetWithCurrent) {
            onUpdatePresetWithCurrent(editingPreset.id);
        }

        updateCustomPreset(editingPreset.id, {
            name: editName.trim(),
            description: editDesc.trim(),
        });

        setShowEditDialog(false);
        setEditingPreset(null);
        setCustomPresets(getCustomPresets());
        toast.success(t('presetSelector.toasts.updated', { defaultValue: 'Preset "{{name}}" updated', name: editName.trim() }));
    };

    return (
        <div className="relative">
            <button
                type="button"
                ref={buttonRef}
                onClick={() => {
                    if (!isOpen && buttonRef.current) {
                        const rect = buttonRef.current.getBoundingClientRect();
                        setDropdownPos({ top: rect.bottom + 8, right: window.innerWidth - rect.right });
                    }
                    setIsOpen(!isOpen);
                }}
                className="h-9 flex items-center gap-2 px-3 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] text-xs font-medium text-[var(--text-primary)] transition-colors duration-150 ease-unslop cursor-pointer"
            >
                <SlidersHorizontal className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                <span>{t('presetSelector.button', 'Presets')}</span>
                <ChevronDown className={cn('w-4 h-4 text-[var(--text-muted)] transition-transform duration-150 ease-unslop shrink-0', isOpen && 'rotate-180')} strokeWidth={1.5} />
            </button>

            {/* Hidden file input for import */}
            <input
                ref={fileInputRef}
                type="file"
                accept=".json"
                onChange={handleImportFile}
                className="hidden"
                aria-label={t('presetSelector.importFileAria', 'Import preset file')}
            />

            {isOpen && (
                <>
                    {/* Backdrop */}
                    <div className="fixed inset-0 z-[60]" onClick={() => setIsOpen(false)} />

                    {/* Dropdown — fixed so it escapes overflow:hidden ancestors */}
                    <div
                        className="fixed z-[70] w-80 bg-[var(--bg-primary)] border border-[var(--border-hover)] rounded-[12px] shadow-[0_16px_40px_rgba(0,0,0,0.45)] overflow-hidden"
                        style={{ top: dropdownPos.top, right: dropdownPos.right }}
                    >
                        {/* Header with actions */}
                        <div className="px-3 py-2.5 border-b border-[var(--border)] bg-[var(--bg-deep)] flex items-center justify-between">
                            <h3 className="text-xs font-medium text-[var(--text-secondary)]">{t('presetSelector.quickApply', 'Quick Apply')}</h3>
                            <div className="flex items-center gap-1">
                                <button
                                    type="button"
                                    onClick={() => fileInputRef.current?.click()}
                                    className="w-7 h-7 flex items-center justify-center hover:bg-[var(--surface-hover)] rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                                    title={t('presetSelector.importTitle', 'Import Preset (.json)')}
                                    aria-label={t('presetSelector.importAria', 'Import preset from file')}
                                >
                                    <Upload className="w-3.5 h-3.5" strokeWidth={1.5} />
                                </button>
                                {onSaveCurrentAsPreset && (
                                    <button
                                        type="button"
                                        onClick={() => { setShowSaveDialog(true); setIsOpen(false); }}
                                        className="w-7 h-7 flex items-center justify-center hover:bg-[var(--surface-hover)] rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                                        title={t('presetSelector.saveCurrent', 'Save Current as Preset')}
                                        aria-label={t('presetSelector.saveCurrentAria', 'Save current settings as preset')}
                                    >
                                        <Save className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    </button>
                                )}
                            </div>
                        </div>

                        <div className="max-h-96 overflow-y-auto divide-y divide-[var(--border)] custom-scrollbar">
                            {/* Built-in presets */}
                            {PRESETS.map((preset) => (
                                <button
                                    type="button"
                                    key={preset.id}
                                    onClick={() => {
                                        onApplyPreset(preset);
                                        setIsOpen(false);
                                    }}
                                    className={cn(
                                        'w-full p-3 text-left hover:bg-[var(--surface-hover)] transition-colors duration-150 ease-unslop cursor-pointer',
                                        currentPreset === preset.id && 'bg-[var(--surface-active)]'
                                    )}
                                >
                                    <div className="flex items-start gap-3">
                                        <div className="w-8 h-8 rounded-[6px] flex items-center justify-center bg-[var(--bg-deep)] border border-[var(--border)] shrink-0">
                                            {renderPresetIcon(preset.id)}
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-2">
                                                <h4 className="font-medium text-sm text-[var(--text-primary)] truncate">{presetDisplayName(t, preset)}</h4>
                                                {currentPreset === preset.id && (
                                                    <Check className="w-4 h-4 text-[var(--success)] shrink-0" strokeWidth={1.5} />
                                                )}
                                            </div>
                                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">{presetDisplayDescription(t, preset)}</p>
                                            <div className="flex flex-wrap gap-1 mt-1.5">
                                                <span className="text-xs font-mono tabular-nums px-2 py-0.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[4px] text-[var(--text-muted)]">
                                                    {t('presetSelector.settingsCount', { defaultValue: '{{count}} settings', count: Object.keys(preset.settings.GameUserSettings).length + Object.keys(preset.settings.Game).length })}
                                                </span>
                                            </div>
                                        </div>
                                        {/* Export button */}
                                        <button
                                            type="button"
                                            onClick={(e) => handleExportPreset(preset, e)}
                                            className="w-7 h-7 flex items-center justify-center hover:bg-[var(--surface)] rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors shrink-0 cursor-pointer"
                                            title={t('presetSelector.exportThis', 'Export this preset')}
                                            aria-label={t('presetSelector.exportAria', { defaultValue: 'Export {{name}}', name: presetDisplayName(t, preset) })}
                                        >
                                            <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        </button>
                                    </div>
                                </button>
                            ))}

                            {/* Custom presets section */}
                            {customPresets.length > 0 && (
                                <>
                                    <div className="px-3 py-2 bg-[var(--bg-deep)]">
                                        <span className="text-xs font-medium text-[var(--text-muted)]">{t('presetSelector.customPresets', 'Custom Presets')}</span>
                                    </div>
                                    {customPresets.map((preset) => (
                                        <button
                                            type="button"
                                            key={preset.id}
                                            onClick={() => {
                                                onApplyPreset(preset);
                                                setIsOpen(false);
                                            }}
                                            className="w-full p-3 text-left hover:bg-[var(--surface-hover)] transition-colors duration-150 ease-unslop cursor-pointer"
                                        >
                                            <div className="flex items-start gap-3">
                                                <div className="w-8 h-8 rounded-[6px] flex items-center justify-center bg-[var(--bg-deep)] border border-[var(--border)] shrink-0">
                                                    {renderPresetIcon(preset.id)}
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <h4 className="font-medium text-sm text-[var(--text-primary)] truncate">{preset.name}</h4>
                                                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">{preset.description}</p>
                                                </div>
                                                <div className="flex items-center gap-1 shrink-0">
                                                    <button
                                                        type="button"
                                                        onClick={(e) => handleOpenEditDialog(preset, e)}
                                                        className="w-7 h-7 flex items-center justify-center hover:bg-[var(--surface)] rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                                                        title={t('presetSelector.renameEdit', 'Rename / Edit')}
                                                        aria-label={t('presetSelector.editAria', { defaultValue: 'Edit {{name}}', name: preset.name })}
                                                    >
                                                        <Pencil className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={(e) => handleExportPreset(preset, e)}
                                                        className="w-7 h-7 flex items-center justify-center hover:bg-[var(--surface)] rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                                                        title={t('presetSelector.export', 'Export')}
                                                        aria-label={t('presetSelector.exportAria', { defaultValue: 'Export {{name}}', name: preset.name })}
                                                    >
                                                        <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={(e) => handleDeleteCustom(preset.id, e)}
                                                        className="w-7 h-7 flex items-center justify-center hover:bg-[var(--surface)] rounded-[6px] text-[var(--text-muted)] hover:text-[var(--danger)] transition-colors cursor-pointer"
                                                        title={t('common.delete', 'Delete')}
                                                        aria-label={t('presetSelector.deleteAria', { defaultValue: 'Delete {{name}}', name: preset.name })}
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                    </button>
                                                </div>
                                            </div>
                                        </button>
                                    ))}
                                </>
                            )}
                        </div>

                        <div className="p-2.5 border-t border-[var(--border)] bg-[var(--bg-deep)]">
                            <p className="text-xs text-[var(--text-muted)] text-center">
                                {t('presetSelector.footer', 'Click to apply · Export/Import JSON')}
                            </p>
                        </div>
                    </div>
                </>
            )}

            {/* Save Preset Dialog */}
            {showSaveDialog && (
                <div className="fixed inset-0 bg-black/75 flex items-center justify-center z-50 p-4">
                    <div className="bg-[var(--bg-primary)] border border-[var(--border)] rounded-[16px] p-6 w-96 shadow-[0_24px_48px_rgba(0,0,0,0.45)]">
                        <div className="flex items-center justify-between mb-4">
                            <h3 className="text-base font-medium text-[var(--text-primary)]">{t('presetSelector.saveCurrent', 'Save Current as Preset')}</h3>
                            <button type="button" onClick={() => setShowSaveDialog(false)} className="w-8 h-8 flex items-center justify-center hover:bg-[var(--surface-hover)] rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer" aria-label={t('common.close', 'Close')}>
                                <X className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                        </div>
                        <div className="space-y-4">
                            <div>
                                <label htmlFor="preset-name" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t('presetSelector.presetName', 'Preset Name')}</label>
                                <input
                                    id="preset-name"
                                    type="text"
                                    value={saveName}
                                    onChange={(e) => setSaveName(e.target.value)}
                                    className="w-full h-9 px-3 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] text-[var(--text-primary)] text-xs focus:outline-none focus:border-[var(--accent)]"
                                    placeholder={t('presetSelector.namePlaceholder', 'My Server Config')}
                                />
                            </div>
                            <div>
                                <label htmlFor="preset-desc" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t('presetSelector.descriptionOptional', 'Description (optional)')}</label>
                                <input
                                    id="preset-desc"
                                    type="text"
                                    value={saveDesc}
                                    onChange={(e) => setSaveDesc(e.target.value)}
                                    className="w-full h-9 px-3 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] text-[var(--text-primary)] text-xs focus:outline-none focus:border-[var(--accent)]"
                                    placeholder={t('presetSelector.descPlaceholder', 'High rates PvE setup')}
                                />
                            </div>
                            <button
                                type="button"
                                onClick={handleSavePreset}
                                className="w-full h-9 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] font-medium rounded-[8px] transition-colors text-xs cursor-pointer"
                            >
                                {t('presetSelector.savePreset', 'Save Preset')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Edit Preset Dialog */}
            {showEditDialog && editingPreset && (
                <div className="fixed inset-0 bg-black/75 flex items-center justify-center z-50 p-4">
                    <div className="bg-[var(--bg-primary)] border border-[var(--border)] rounded-[16px] p-6 w-96 shadow-[0_24px_48px_rgba(0,0,0,0.45)]">
                        <div className="flex items-center justify-between mb-4">
                            <h3 className="text-base font-medium text-[var(--text-primary)]">{t('presetSelector.editPreset', 'Edit Preset')}</h3>
                            <button type="button" onClick={() => { setShowEditDialog(false); setEditingPreset(null); }} className="w-8 h-8 flex items-center justify-center hover:bg-[var(--surface-hover)] rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer" aria-label={t('common.close', 'Close')}>
                                <X className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                        </div>
                        <div className="space-y-4">
                            <div>
                                <label htmlFor="edit-preset-name" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t('presetSelector.presetName', 'Preset Name')}</label>
                                <input
                                    id="edit-preset-name"
                                    type="text"
                                    value={editName}
                                    onChange={(e) => setEditName(e.target.value)}
                                    className="w-full h-9 px-3 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] text-[var(--text-primary)] text-xs focus:outline-none focus:border-[var(--accent)]"
                                    placeholder={t('presetSelector.presetName', 'Preset Name')}
                                    autoFocus
                                />
                            </div>
                            <div>
                                <label htmlFor="edit-preset-desc" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t('presetSelector.descriptionOptional', 'Description (optional)')}</label>
                                <input
                                    id="edit-preset-desc"
                                    type="text"
                                    value={editDesc}
                                    onChange={(e) => setEditDesc(e.target.value)}
                                    className="w-full h-9 px-3 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] text-[var(--text-primary)] text-xs focus:outline-none focus:border-[var(--accent)]"
                                    placeholder={t('common.description', 'Description')}
                                />
                            </div>
                            <div className="flex flex-col gap-2 pt-2">
                                <button
                                    type="button"
                                    onClick={() => handleSaveEdit(false)}
                                    className="w-full h-9 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] font-medium rounded-[8px] transition-colors text-xs cursor-pointer"
                                >
                                    {t('common.saveChanges', 'Save Changes')}
                                </button>
                                {onUpdatePresetWithCurrent && (
                                    <button
                                        type="button"
                                        onClick={() => handleSaveEdit(true)}
                                        className="w-full h-9 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] font-medium rounded-[8px] transition-colors text-xs flex items-center justify-center gap-2 cursor-pointer"
                                        title={t('presetSelector.overwriteTitle', 'Overwrite preset settings with current configuration rates and rules')}
                                    >
                                        <RefreshCw className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                                        <span>{t('presetSelector.saveAndUpdate', 'Save & Update With Current Settings')}</span>
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
