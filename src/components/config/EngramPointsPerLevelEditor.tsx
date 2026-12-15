import { useState, useEffect, useMemo } from 'react';
import { Plus, Trash2, RotateCcw, Copy, Check, Eye, List, Zap, Layers, ArrowRight } from 'lucide-react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { NumberInput } from '../ui/NumberInput';

interface EngramPointsPerLevelEditorProps {
    value: string;
    onChange: (value: string) => void;
}

/**
 * Robustly parses a raw value string into an array of numeric engram point values per level.
 * Accepts:
 *  - Multiline numeric strings ("0\n2400\n2400")
 *  - Full INI lines ("OverridePlayerLevelEngramPoints=2400")
 *  - Comma-separated strings ("0,2400,2400")
 * Explicitly preserves zero (0) values and preserves exact level ordering.
 */
export function parseEngramPoints(input: string): number[] {
    if (!input || typeof input !== 'string') return [];
    
    const lines = input.split(/[\r\n]+/);
    const result: number[] = [];

    for (const rawLine of lines) {
        let line = rawLine.trim();
        if (!line) continue;

        // Strip comment prefix if any
        if (line.startsWith(';') || line.startsWith('#')) continue;

        // If line contains '=' (e.g. OverridePlayerLevelEngramPoints=2400)
        if (line.includes('=')) {
            const parts = line.split('=');
            if (parts.length >= 2) {
                line = parts[1].trim();
            }
        }

        // If line contains comma separated numbers
        if (line.includes(',')) {
            const subParts = line.split(',');
            for (const sub of subParts) {
                const trimmedSub = sub.trim();
                const num = Number(trimmedSub);
                if (!isNaN(num) && isFinite(num)) {
                    result.push(num);
                }
            }
            continue;
        }

        const num = Number(line);
        if (!isNaN(num) && isFinite(num)) {
            result.push(num);
        }
    }

    return result;
}

export function serializeEngramPoints(levels: number[]): string {
    return levels.map(v => (isNaN(v) ? 0 : Math.max(0, Math.floor(v)))).join('\n');
}

export function EngramPointsPerLevelEditor({ value, onChange }: EngramPointsPerLevelEditorProps) {
    const { t } = useTranslation();
    const [levels, setLevels] = useState<number[]>([]);
    const [defaultPoints, setDefaultPoints] = useState<number>(2400);
    const [targetLevelCount, setTargetLevelCount] = useState<number>(105);
    const [viewMode, setViewMode] = useState<'grid' | 'raw'>('grid');
    const [copied, setCopied] = useState(false);

    // Sync from prop
    useEffect(() => {
        const parsed = parseEngramPoints(value);
        setLevels(parsed);
    }, [value]);

    const updateLevels = (newLevels: number[]) => {
        setLevels(newLevels);
        onChange(serializeEngramPoints(newLevels));
    };

    const handleLevelChange = (index: number, valStr: string) => {
        const parsedVal = valStr === '' ? 0 : parseInt(valStr, 10);
        const finalVal = isNaN(parsedVal) ? 0 : Math.max(0, parsedVal);
        const next = [...levels];
        next[index] = finalVal;
        updateLevels(next);
    };

    const handleAddLevel = () => {
        const next = [...levels, defaultPoints];
        updateLevels(next);
        toast.success(t('engramPointsEditor.toasts.levelAdded', { defaultValue: 'Level {{level}} added ({{points}} points)', level: next.length, points: defaultPoints }));
    };

    const handleDeleteLevel = (index: number) => {
        const next = levels.filter((_, i) => i !== index);
        updateLevels(next);
    };

    const handleApplyToAll = () => {
        if (levels.length === 0) {
            toast.error(t('engramPointsEditor.toasts.addLevelFirst', 'Add at least one level first or generate levels'));
            return;
        }
        const next = levels.map(() => defaultPoints);
        updateLevels(next);
        toast.success(t('engramPointsEditor.toasts.appliedToAll', { defaultValue: 'Applied {{points}} engram points to all {{count}} levels', points: defaultPoints, count: levels.length }));
    };

    const handleGenerateLevels = (count: number) => {
        const next: number[] = [];
        for (let i = 0; i < count; i++) {
            // Level 1 typically grants 0 or starting points, rest get defaultPoints
            next.push(i === 0 ? 0 : defaultPoints);
        }
        updateLevels(next);
        toast.success(t('engramPointsEditor.toasts.generated', { defaultValue: 'Generated {{count}} levels ({{points}} pts/level)', count, points: defaultPoints }));
    };

    const handleReset = () => {
        updateLevels([]);
        toast.success(t('engramPointsEditor.toasts.cleared', 'Cleared all level overrides'));
    };

    // Raw INI preview text matching exact Game.ini output
    const rawIniPreview = useMemo(() => {
        if (levels.length === 0) {
            return `; ${t('engramPointsEditor.rawEmptyLine1', 'No Engram Points Overrides Configured')}\n; ${t('engramPointsEditor.rawEmptyLine2', 'Default ARK server progression will be used.')}`;
        }
        let ini = '[/Script/ShooterGame.ShooterGameMode]\n';
        for (const pts of levels) {
            ini += `OverridePlayerLevelEngramPoints=${pts}\n`;
        }
        return ini.trim();
    }, [levels, t]);

    const copyRawPreview = () => {
        navigator.clipboard.writeText(rawIniPreview);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
        toast.success(t('engramPointsEditor.toasts.copied', 'Raw INI configuration copied to clipboard'));
    };

    return (
        <div className="w-full bg-[var(--surface)] border border-[var(--border)] rounded-[12px] p-5 space-y-5 text-left">
            {/* Header & Quick Tools Bar */}
            <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 pb-4 border-b border-[var(--border)]">
                <div>
                    <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-[8px] bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--game-accent-ink,var(--accent))] flex items-center justify-center shrink-0">
                            <Layers className="w-4 h-4" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h4 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2 flex-wrap">
                                <span>{t('engramPointsEditor.title', 'Engram Points Per Level')}</span>
                                <span className="text-xs px-2 py-0.5 rounded-[4px] bg-[var(--bg-deep)] text-[var(--text-secondary)] font-mono tabular-nums border border-[var(--border)]">
                                    {t('engramPointsEditor.levelsConfigured', { defaultValue: '{{count}} Levels Configured', count: levels.length })}
                                </span>
                            </h4>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                {t('engramPointsEditor.subtitle', 'Set custom Engram Points awarded to players upon each level up')}
                            </p>
                        </div>
                    </div>
                </div>

                {/* Mode Toggle & Presets */}
                <div className="flex items-center gap-2 self-end md:self-auto">
                    <button
                        type="button"
                        onClick={() => setViewMode(viewMode === 'grid' ? 'raw' : 'grid')}
                        className="h-8 flex items-center gap-2 px-3 rounded-[6px] bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 ease-unslop cursor-pointer"
                    >
                        {viewMode === 'grid' ? <Eye className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} /> : <List className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />}
                        <span>{viewMode === 'grid' ? t('engramPointsEditor.showRaw', 'Raw INI Preview') : t('engramPointsEditor.showGrid', 'Level Grid')}</span>
                    </button>
                    <button
                        type="button"
                        onClick={handleReset}
                        className="h-8 flex items-center gap-1.5 px-3 rounded-[6px] bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--danger)] transition-colors duration-150 ease-unslop cursor-pointer"
                    >
                        <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>{t('common.reset', 'Reset')}</span>
                    </button>
                </div>
            </div>

            {/* Quick Generator Panel */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-[var(--bg-deep)] p-4 rounded-[10px] border border-[var(--border)]">
                {/* Default Points Input */}
                <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                        {t('engramPointsEditor.pointsPerLevel', 'Points Per Level')}
                    </label>
                    <NumberInput
                        integer
                        min={0}
                        max={100000}
                        value={defaultPoints}
                        onValueChange={setDefaultPoints}
                        className="w-full h-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] px-3 text-[var(--text-primary)] font-mono tabular-nums text-xs focus:outline-none focus:border-[var(--accent)] transition-colors duration-150 ease-unslop"
                    />
                </div>

                {/* Max Level Target Input */}
                <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                        {t('engramPointsEditor.targetLevelCount', 'Target Level Count')}
                    </label>
                    <NumberInput
                        integer
                        min={1}
                        max={500}
                        value={targetLevelCount}
                        onValueChange={setTargetLevelCount}
                        className="w-full h-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] px-3 text-[var(--text-primary)] font-mono tabular-nums text-xs focus:outline-none focus:border-[var(--accent)] transition-colors duration-150 ease-unslop"
                    />
                </div>

                {/* Quick Generator Buttons */}
                <div className="flex items-end">
                    <button
                        type="button"
                        onClick={() => handleGenerateLevels(targetLevelCount)}
                        className="w-full h-9 flex items-center justify-center gap-2 px-3 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] rounded-[8px] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer tabular-nums"
                    >
                        <Zap className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                        <span>{t('engramPointsEditor.generateLevels', { defaultValue: 'Generate {{count}} Levels', count: targetLevelCount })}</span>
                    </button>
                </div>

                {/* Apply to All */}
                <div className="flex items-end">
                    <button
                        type="button"
                        onClick={handleApplyToAll}
                        className="w-full h-9 flex items-center justify-center gap-2 px-3 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] rounded-[8px] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer tabular-nums"
                    >
                        <ArrowRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                        <span>{t('engramPointsEditor.applyToAll', { defaultValue: 'Apply {{points}} to All', points: defaultPoints })}</span>
                    </button>
                </div>
            </div>

            {/* Main Content Area */}
            {viewMode === 'grid' ? (
                <div className="space-y-4">
                    {levels.length === 0 ? (
                        <div className="text-center py-10 bg-[var(--bg-deep)] rounded-[10px] border border-dashed border-[var(--border)] p-6 space-y-3">
                            <Layers className="w-8 h-8 text-[var(--text-muted)] mx-auto opacity-60" strokeWidth={1.5} />
                            <p className="text-sm font-medium text-[var(--text-primary)]">{t('engramPointsEditor.emptyTitle', 'No Custom Engram Points Configured')}</p>
                            <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
                                {t('engramPointsEditor.emptyDescription', 'Generate standard level progression or add levels manually')}
                            </p>
                            <div className="flex justify-center gap-3 pt-2">
                                <button
                                    type="button"
                                    onClick={() => handleGenerateLevels(105)}
                                    className="h-9 px-4 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] rounded-[8px] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer tabular-nums"
                                >
                                    {t('engramPointsEditor.generateDefault', 'Generate 105 Levels (2400 pts)')}
                                </button>
                                <button
                                    type="button"
                                    onClick={handleAddLevel}
                                    className="h-9 px-4 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] rounded-[8px] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer"
                                >
                                    {t('engramPointsEditor.addFirstLevel', '+ Add Level 1')}
                                </button>
                            </div>
                        </div>
                    ) : (
                        <>
                            {/* Scrollable Level Table Grid */}
                            <div className="max-h-[380px] overflow-y-auto border border-[var(--border)] rounded-[10px] bg-[var(--bg-deep)] custom-scrollbar">
                                <table className="w-full text-left border-collapse">
                                    <thead className="bg-[var(--surface)] sticky top-0 z-10 text-xs font-medium text-[var(--text-secondary)] border-b border-[var(--border)]">
                                        <tr>
                                            <th className="py-2.5 px-4 w-28">{t('engramPointsEditor.playerLevel', 'Player Level')}</th>
                                            <th className="py-2.5 px-4">{t('engramPointsEditor.pointsGranted', 'Engram Points Granted')}</th>
                                            <th className="py-2.5 px-4 w-24 text-right">{t('common.actions', 'Actions')}</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[var(--border)] font-mono text-xs text-[var(--text-primary)] tabular-nums">
                                        {levels.map((pts, idx) => (
                                            <tr key={idx} className="hover:bg-[var(--surface-hover)]/60 transition-colors duration-150 ease-unslop">
                                                <td className="py-2 px-4 font-medium text-[var(--text-secondary)]">
                                                    {t('engramPointsEditor.level', { defaultValue: 'Level {{level}}', level: idx + 1 })}
                                                </td>
                                                <td className="py-2 px-4">
                                                    <div className="flex items-center gap-3">
                                                        <NumberInput
                                                            integer
                                                            min={0}
                                                            max={100000}
                                                            value={pts}
                                                            onValueChange={(n) => handleLevelChange(idx, String(n))}
                                                            className="w-36 h-8 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[6px] px-3 text-[var(--text-primary)] font-mono tabular-nums text-xs focus:outline-none focus:border-[var(--accent)]"
                                                        />
                                                        <span className="text-xs text-[var(--text-muted)] font-sans tabular-nums">
                                                            {pts === 0 ? t('engramPointsEditor.starter', '(0 points - starter)') : t('engramPointsEditor.plusPoints', { defaultValue: '+{{points}} pts', points: pts.toLocaleString() })}
                                                        </span>
                                                    </div>
                                                </td>
                                                <td className="py-2 px-4 text-right">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeleteLevel(idx)}
                                                        className="w-7 h-7 inline-flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--surface-hover)] transition-colors duration-150 ease-unslop cursor-pointer"
                                                        title={t('engramPointsEditor.deleteLevel', 'Delete Level')}
                                                    >
                                                        <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            {/* Add Level Row Button */}
                            <div className="flex flex-wrap justify-between items-center gap-3 pt-1">
                                <button
                                    type="button"
                                    onClick={handleAddLevel}
                                    className="h-9 flex items-center gap-2 px-3.5 rounded-[8px] bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer tabular-nums"
                                >
                                    <Plus className="w-4 h-4 text-[var(--accent)]" strokeWidth={1.5} />
                                    <span>{t('engramPointsEditor.addLevel', { defaultValue: 'Add Level {{level}} ({{points}} pts)', level: levels.length + 1, points: defaultPoints })}</span>
                                </button>
                                <span className="text-xs text-[var(--text-secondary)] font-mono tabular-nums">
                                    {t('engramPointsEditor.total', 'Total Engram Points')}{' '}
                                    <span className="font-medium text-[var(--text-primary)]">{levels.reduce((a, b) => a + b, 0).toLocaleString()}</span>
                                </span>
                            </div>
                        </>
                    )}
                </div>
            ) : (
                /* Raw INI Preview Panel */
                <div className="space-y-0">
                    <div className="flex items-center justify-between bg-[var(--bg-deep)] px-4 py-2.5 rounded-t-[10px] border border-[var(--border)] border-b-0">
                        <span className="text-xs font-medium text-[var(--text-primary)] font-mono flex items-center gap-2">
                            <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)]" />
                            <span>{t('engramPointsEditor.rawPreviewTitle', 'Generated Game.ini Output')}</span>
                        </span>
                        <button
                            type="button"
                            onClick={copyRawPreview}
                            className="h-7 flex items-center gap-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] px-2.5 rounded-[6px] border border-[var(--border)] transition-colors duration-150 ease-unslop cursor-pointer"
                        >
                            {copied ? <Check className="w-3.5 h-3.5 text-[var(--success)]" strokeWidth={1.5} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />}
                            <span>{copied ? t('engramPointsEditor.copied', 'Copied') : t('engramPointsEditor.copySnippet', 'Copy INI Snippet')}</span>
                        </button>
                    </div>
                    <pre className="w-full bg-[var(--bg-deep)] border border-[var(--border)] rounded-b-[10px] p-4 text-xs font-mono tabular-nums text-[var(--text-secondary)] overflow-x-auto max-h-[300px] leading-relaxed">
                        {rawIniPreview}
                    </pre>
                </div>
            )}
        </div>
    );
}
