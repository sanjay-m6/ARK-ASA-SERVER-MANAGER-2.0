import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';

interface Option {
    value: string;
    label: string;
}

interface SettingsDropdownProps {
    label: string;
    value: string;
    options: Option[];
    description?: string;
    onChange: (value: string) => void;
}

export function SettingsDropdown({
    label,
    value,
    options,
    description,
    onChange
}: SettingsDropdownProps) {
    const { t } = useTranslation();
    const [isOpen, setIsOpen] = useState(false);
    const dropdownRef = useRef<HTMLDivElement>(null);

    const selectedOption = options.find(opt => opt.value === value);

    useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
                setIsOpen(false);
            }
        }

        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    return (
        <div
            ref={dropdownRef}
            className="bg-[var(--surface)] rounded-xl p-4 border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors relative"
        >
            <label className="text-[var(--text-primary)] text-sm font-medium block mb-1">{label}</label>
            {description && (
                <p className="text-[var(--text-secondary)] text-xs mb-3">{description}</p>
            )}

            <button
                type="button"
                onClick={() => setIsOpen(!isOpen)}
                className="w-full flex items-center justify-between bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 py-2.5 text-sm text-left hover:border-[var(--border-hover)] transition-colors cursor-pointer"
            >
                <span className="text-[var(--text-primary)]">{selectedOption?.label || value}</span>
                <ChevronDown
                    className={`w-4 h-4 text-[var(--text-muted)] transition-transform ${isOpen ? 'rotate-180' : ''}`}
                    strokeWidth={1.5}
                />
            </button>

            {isOpen && (
                <div className="absolute left-0 right-0 top-full mt-1.5 bg-[var(--surface)] border border-[var(--border)] rounded-xl shadow-2xl z-50 max-h-60 overflow-y-auto">
                    {options.map((option) => (
                        <button
                            key={option.value}
                            type="button"
                            onClick={() => {
                                onChange(option.value);
                                setIsOpen(false);
                            }}
                            className={`w-full px-3.5 py-2.5 text-sm text-left hover:bg-[var(--surface-hover)] transition-colors cursor-pointer ${option.value === value
                                ? 'text-sky-400 bg-sky-500/10 font-medium'
                                : 'text-[var(--text-primary)]'
                                }`}
                        >
                            {option.label}
                        </button>
                    ))}

                    {/* Custom Value Option */}
                    <div className="border-t border-[var(--border)] p-2">
                        <input
                            type="text"
                            placeholder={t('settingsDropdown.customPlaceholder', 'Enter custom value...')}
                            className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 py-2 text-[var(--text-primary)] text-xs focus:outline-none focus:border-sky-500"
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    onChange(e.currentTarget.value);
                                    setIsOpen(false);
                                }
                            }}
                            onClick={(e) => e.stopPropagation()}
                        />
                        <p className="text-xs text-[var(--text-muted)] mt-1 pl-1">{t('settingsDropdown.pressEnter', 'Press Enter to set custom value')}</p>
                    </div>
                </div>
            )}
        </div>
    );
}
