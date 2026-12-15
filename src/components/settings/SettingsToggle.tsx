

import { useTranslation } from 'react-i18next';

interface SettingsToggleProps {
    label: string;
    value: boolean;
    description?: string;
    onChange: (value: boolean) => void;
}

export function SettingsToggle({
    label,
    value,
    description,
    onChange
}: SettingsToggleProps) {
    const { t } = useTranslation();
    return (
        <div
            className="bg-[var(--surface)] rounded-xl p-4 border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors cursor-pointer"
            onClick={() => onChange(!value)}
        >
            <div className="flex justify-between items-center gap-4">
                <div className="flex-1 min-w-0">
                    <label className="text-[var(--text-primary)] text-sm font-medium cursor-pointer block">{label}</label>
                    {description && (
                        <p className="text-[var(--text-secondary)] text-xs mt-1">{description}</p>
                    )}
                </div>

                <div className="shrink-0">
                    <div
                        className={`relative w-11 h-6 rounded-full transition-colors ${value
                            ? 'bg-sky-600'
                            : 'bg-[var(--surface-active)]'
                            }`}
                    >
                        <div
                            className={`absolute top-1 left-1 w-4 h-4 bg-white rounded-full transition-transform ${value ? 'translate-x-5' : 'translate-x-0'
                                }`}
                        />
                    </div>
                </div>
            </div>

            <div className={`mt-2 text-xs font-medium transition-colors ${value ? 'text-sky-400' : 'text-[var(--text-muted)]'
                }`}>
                {value ? t('settingsToggle.enabled', 'Enabled') : t('settingsToggle.disabled', 'Disabled')}
            </div>
        </div>
    );
}
