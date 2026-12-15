import React, { useState, useCallback, useRef } from 'react';
import { FileText, Upload, AlertCircle, Check, X, Clipboard, FileUp, Link } from 'lucide-react';
import { cn } from '../../utils/helpers';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';

interface AdvancedModInputProps {
    onImport: (modIds: string[]) => void;
    isLoading?: boolean;
}

/** Extract mod ID from a CurseForge URL or return the raw value */
function extractModId(input: string): string {
    const trimmed = input.trim();

    // Match CurseForge project URLs: https://www.curseforge.com/ark-survival-ascended/mods/MODNAME/files/12345
    const cfMatch = trimmed.match(/curseforge\.com\/.*\/(\d+)/);
    if (cfMatch) return cfMatch[1];

    // Match any contiguous numeric Mod ID (4+ digits)
    const numericMatch = trimmed.match(/(\d{4,})/);
    if (numericMatch) return numericMatch[1];

    return trimmed;
}

export const AdvancedModInput: React.FC<AdvancedModInputProps> = ({
    onImport,
    isLoading = false
}) => {
    const { t } = useTranslation();
    const [inputText, setInputText] = useState('');
    const [parsedIds, setParsedIds] = useState<string[]>([]);
    const [errors, setErrors] = useState<string[]>([]);
    const fileInputRef = useRef<HTMLInputElement>(null);

    // Parse and validate mod IDs (supports raw IDs, URLs, commas, newlines)
    const parseModIds = useCallback((text: string) => {
        // Split by comma, newline, or space
        const rawIds = text.split(/[,\n\s]+/).filter(id => id.trim());
        const validIds: string[] = [];
        const errorList: string[] = [];
        const seen = new Set<string>();

        rawIds.forEach((id, index) => {
            const extracted = extractModId(id);
            if (!extracted) return;

            // Validate: must be alphanumeric, dashes, or underscores after extraction
            if (!/^[\w-]+$/.test(extracted)) {
                errorList.push(t('advancedModInput.invalidLine', { line: index + 1, id, defaultValue: `Line ${index + 1}: "${id}" is not a valid mod ID or URL` }));
                return;
            }

            // Check for duplicates
            if (seen.has(extracted)) {
                errorList.push(t('advancedModInput.duplicate', { id: extracted, defaultValue: `Duplicate mod ID: ${extracted}` }));
                return;
            }

            seen.add(extracted);
            validIds.push(extracted);
        });

        setParsedIds(validIds);
        setErrors(errorList);
    }, [t]);

    const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
        const text = e.target.value;
        setInputText(text);
        parseModIds(text);
    };

    const handleImport = () => {
        if (parsedIds.length === 0) {
            toast.error(t('advancedModInput.noValidIds', 'No valid mod IDs to import'));
            return;
        }
        onImport(parsedIds);
    };

    const handleClear = () => {
        setInputText('');
        setParsedIds([]);
        setErrors([]);
    };

    const handlePasteFromClipboard = async () => {
        try {
            const text = await navigator.clipboard.readText();
            if (text) {
                setInputText(text);
                parseModIds(text);
                toast.success(t('advancedModInput.pasted', 'Pasted from clipboard'));
            }
        } catch {
            toast.error(t('advancedModInput.clipboardFailed', 'Failed to read clipboard. Try pasting manually.'));
        }
    };

    const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        try {
            const text = await file.text();
            setInputText(text);
            parseModIds(text);
            toast.success(t('advancedModInput.loadedFile', { name: file.name, defaultValue: `Loaded ${file.name}` }));
        } catch {
            toast.error(t('advancedModInput.fileFailed', 'Failed to read file'));
        }
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    return (
        <div className="space-y-4">
            {/* Header */}
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-[var(--text-secondary)]">
                    <FileText className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                    <span className="text-sm font-medium">{t('advancedModInput.title', 'Bulk Mod ID Import')}</span>
                </div>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={handlePasteFromClipboard}
                        className="flex items-center gap-1.5 px-2.5 h-8 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-hover)] text-xs font-medium transition-colors cursor-pointer"
                        title={t('advancedModInput.pasteTooltip', 'Paste from clipboard')}
                    >
                        <Clipboard className="w-3.5 h-3.5" strokeWidth={1.5} />
                        {t('common.paste', 'Paste')}
                    </button>
                    <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="flex items-center gap-1.5 px-2.5 h-8 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-hover)] text-xs font-medium transition-colors cursor-pointer"
                        title={t('advancedModInput.fileTooltip', 'Import from .txt file')}
                    >
                        <FileUp className="w-3.5 h-3.5" strokeWidth={1.5} />
                        {t('common.file', 'File')}
                    </button>
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept=".txt,.csv,.text"
                        onChange={handleFileImport}
                        className="hidden"
                        aria-label={t('advancedModInput.fileAria', 'Import mod IDs from file')}
                    />
                </div>
            </div>

            {/* Input Textarea */}
            <textarea
                value={inputText}
                onChange={handleTextChange}
                placeholder={t('advancedModInput.placeholder', "Paste mod IDs or CurseForge URLs (comma, newline, or space separated)\n\nExamples:\n123456789\nhttps://www.curseforge.com/ark-survival-ascended/mods/mymod/files/987654")}
                className={cn(
                    "w-full h-32 px-4 py-3 rounded-xl",
                    "bg-[var(--input-background)] border border-[var(--input-border)]",
                    "text-[var(--text-primary)] placeholder-[var(--text-muted)]",
                    "font-mono text-sm tabular-nums",
                    "focus:outline-none focus:border-[var(--game-accent)]",
                    "resize-none transition-colors"
                )}
            />

            {/* URL hint */}
            <div className="flex items-center gap-1.5 text-[var(--text-muted)] text-xs">
                <Link className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>{t('advancedModInput.urlHint', 'Supports CurseForge URLs — mod IDs are extracted automatically')}</span>
            </div>

            {/* Status Bar */}
            <div className="flex items-center justify-between text-sm">
                <div className="flex items-center gap-4">
                    {/* Valid count */}
                    {parsedIds.length > 0 && (
                        <div className="flex items-center gap-1.5 text-emerald-400">
                            <Check className="w-4 h-4" />
                            <span>{t('advancedModInput.validCount', { count: parsedIds.length, defaultValue: `${parsedIds.length} valid mod(s)` })}</span>
                        </div>
                    )}

                    {/* Error count */}
                    {errors.length > 0 && (
                        <div className="flex items-center gap-1.5 text-amber-400">
                            <AlertCircle className="w-4 h-4" />
                            <span>{t('advancedModInput.errorCount', { count: errors.length, defaultValue: `${errors.length} error(s)` })}</span>
                        </div>
                    )}
                </div>

                {/* Actions */}
                <div className="flex items-center gap-2">
                    <button
                        onClick={handleClear}
                        disabled={!inputText}
                        className={cn(
                            "px-3 py-1.5 rounded-lg text-sm font-medium",
                            "bg-[var(--surface-hover)] border border-[var(--border)]",
                            "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-active)]",
                            "disabled:opacity-40 disabled:cursor-not-allowed",
                            "transition-colors flex items-center gap-1.5 cursor-pointer"
                        )}
                    >
                        <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                        {t('common.clear', 'Clear')}
                    </button>

                    <button
                        onClick={handleImport}
                        disabled={parsedIds.length === 0 || isLoading}
                        className={cn(
                            "px-4 py-1.5 rounded-lg text-sm font-semibold",
                            "bg-sky-500 hover:bg-sky-400 text-slate-950",
                            "disabled:opacity-40 disabled:cursor-not-allowed",
                            "transition-colors flex items-center gap-1.5 cursor-pointer"
                        )}
                    >
                        <Upload className="w-3.5 h-3.5" strokeWidth={1.5} />
                        {isLoading ? t('advancedModInput.importing', 'Importing...') : t('modManager.importMods', 'Import Mods')}
                    </button>
                </div>
            </div>

            {/* Error List */}
            {errors.length > 0 && (
                <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/25">
                    <div className="text-amber-600 dark:text-amber-400 text-sm font-medium mb-2">{t('advancedModInput.validationIssues', 'Validation Issues')}</div>
                    <ul className="text-amber-700 dark:text-amber-300/80 text-xs space-y-1">
                        {errors.slice(0, 5).map((error, i) => (
                            <li key={i}>• {error}</li>
                        ))}
                        {errors.length > 5 && (
                            <li className="text-amber-600/70 dark:text-amber-400/70">{t('advancedModInput.andMore', { count: errors.length - 5, defaultValue: `and ${errors.length - 5} more` })}</li>
                        )}
                    </ul>
                </div>
            )}

            {/* Preview */}
            {parsedIds.length > 0 && (
                <div className="p-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)]">
                    <div className="text-[var(--text-muted)] text-xs mb-2">{t('advancedModInput.previewTitle', 'Mod IDs to import (order preserved)')}</div>
                    <div className="flex flex-wrap gap-1.5">
                        {parsedIds.slice(0, 10).map((id, i) => (
                            <span
                                key={i}
                                className="px-2 py-0.5 rounded bg-[var(--surface)] border border-[var(--border)] text-[var(--text-primary)] text-xs font-mono tabular-nums"
                            >
                                {id}
                            </span>
                        ))}
                        {parsedIds.length > 10 && (
                            <span className="px-2 py-0.5 rounded bg-[var(--surface-hover)] text-[var(--text-muted)] text-xs font-mono tabular-nums">
                                {t('advancedModInput.plusMore', { count: parsedIds.length - 10, defaultValue: `+${parsedIds.length - 10} more` })}
                            </span>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

export default AdvancedModInput;
