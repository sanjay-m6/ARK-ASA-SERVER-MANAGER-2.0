import { useTranslation } from 'react-i18next';
import { cn } from '../../utils/helpers';

interface CopilotSuggestionsProps {
    suggestions: string[];
    onSelect: (suggestion: string) => void;
    disabled?: boolean;
}

export default function CopilotSuggestions({ suggestions, onSelect, disabled }: CopilotSuggestionsProps) {
    const { t } = useTranslation();
    if (suggestions.length === 0) return null;

    return (
        <div className="px-3 py-2.5 border-b border-[var(--border)]">
            <p className="text-[11px] font-medium text-[var(--text-muted)] mb-1.5">{t('copilot.suggestions', 'Suggestions')}</p>
            <div className="flex flex-wrap gap-1.5">
                {suggestions.slice(0, 4).map((suggestion) => (
                    <button
                        key={suggestion}
                        type="button"
                        onClick={() => onSelect(suggestion)}
                        disabled={disabled}
                        className={cn(
                            'text-xs px-2.5 py-1 rounded-md border transition-colors text-left leading-tight cursor-pointer',
                            disabled
                                ? 'bg-[var(--bg-deep)] text-[var(--text-muted)] border-[var(--border)] cursor-not-allowed'
                                : 'bg-[var(--bg-deep)] text-[var(--text-secondary)] border-[var(--border)] hover:bg-sky-500/10 hover:text-sky-400 hover:border-sky-500/30'
                        )}
                    >
                        {suggestion}
                    </button>
                ))}
            </div>
        </div>
    );
}
