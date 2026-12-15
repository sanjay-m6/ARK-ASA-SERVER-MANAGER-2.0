import React from 'react';
import { cn } from '../../utils/helpers';
import { NumberInput } from '../ui/NumberInput';

interface SettingsSliderProps {
    label: React.ReactNode;
    value: number;
    min: number;
    max: number;
    step: number;
    description?: string;
    onChange: (value: number) => void;
    isModified?: boolean;
}

export function SettingsSlider({
    label,
    value,
    min,
    max,
    step,
    description,
    onChange,
    isModified
}: SettingsSliderProps) {
    // Dynamic max allows the slider to adapt if user types a value larger than default max
    const effectiveMax = Math.max(max, value);
    // Clamp percentage between 0 and 100 for visual bar
    const percentage = Math.min(100, Math.max(0, ((value - min) / (effectiveMax - min)) * 100));

    return (
        <div className={cn(
            "bg-[var(--surface)] rounded-xl p-4 border transition-colors",
            isModified
                ? "border-amber-500/40 bg-amber-500/5 hover:border-amber-500/60"
                : "border-[var(--border)] hover:border-[var(--border-hover)]"
        )}>
            <div className="flex justify-between items-center gap-3 mb-2">
                <label className="text-[var(--text-primary)] text-sm font-medium">{label}</label>
                <div className="flex items-center gap-2">
                    {/* No min/max: the slider range is only a visual guide, any value can be typed (e.g. 0.01) */}
                    <NumberInput
                        value={value}
                        onValueChange={onChange}
                        className={cn(
                            "bg-[var(--input-background)] border rounded-lg px-2.5 py-1.5 w-24 text-right font-mono text-sm tabular-nums focus:outline-none focus:border-sky-500 transition-colors",
                            isModified
                                ? "border-amber-500/50 text-amber-300"
                                : "border-[var(--input-border)] text-[var(--text-primary)]"
                        )}
                    />
                </div>
            </div>

            {description && (
                <p className="text-[var(--text-secondary)] text-xs mb-3">{description}</p>
            )}

            <div className="relative h-2 w-full mt-2">
                <div className="absolute inset-0 h-2 bg-[var(--surface-hover)] rounded-full overflow-hidden">
                    <div
                        className={cn(
                            "h-full w-full origin-left rounded-full transition-transform duration-150",
                            isModified ? "bg-amber-500" : "bg-sky-500"
                        )}
                        style={{ transform: `scaleX(${percentage / 100})` }}
                    />
                </div>
                <input
                    type="range"
                    min={min}
                    max={effectiveMax}
                    step={step}
                    value={value}
                    onChange={(e) => onChange(parseFloat(e.target.value))}
                    className={cn(
                        "absolute inset-0 w-full h-2 appearance-none bg-transparent cursor-pointer z-10",
                        "[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4",
                        "[&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white",
                        "[&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:transition-colors",
                        "[&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:rounded-full",
                        "[&::-moz-range-thumb]:bg-white [&::-moz-range-thumb]:border-2",
                        isModified
                            ? "[&::-webkit-slider-thumb]:border-amber-500 [&::-moz-range-thumb]:border-amber-500"
                            : "[&::-webkit-slider-thumb]:border-sky-500 [&::-moz-range-thumb]:border-sky-500"
                    )}
                />
            </div>

            <div className="flex justify-between mt-1.5 text-xs font-mono tabular-nums text-[var(--text-muted)]">
                <span>{min}</span>
                <span>{max}</span>
            </div>
        </div>
    );
}
