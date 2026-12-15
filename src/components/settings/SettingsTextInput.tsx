

interface SettingsTextInputProps {
    label: string;
    value: string;
    description?: string;
    placeholder?: string;
    type?: 'text' | 'password' | 'number';
    onChange: (value: string) => void;
}

export function SettingsTextInput({
    label,
    value,
    description,
    placeholder,
    type = 'text',
    onChange
}: SettingsTextInputProps) {
    return (
        <div className="bg-[var(--surface)] rounded-xl p-4 border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors">
            <label className="text-[var(--text-primary)] text-sm font-medium block mb-1">{label}</label>
            {description && (
                <p className="text-[var(--text-secondary)] text-xs mb-3">{description}</p>
            )}

            <input
                type={type}
                value={value}
                placeholder={placeholder}
                onChange={(e) => onChange(e.target.value)}
                className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-sky-500 transition-colors"
            />
        </div>
    );
}
