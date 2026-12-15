import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Timer, AlertTriangle, X, Save, Square } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTimedShutdownStore } from '../../stores/timedShutdownStore';
import { NumberInput } from '../ui/NumberInput';

interface TimedShutdownModalProps {
    isOpen: boolean;
    onClose: () => void;
    serverId: number;
    serverName: string;
    serverType?: 'ASA' | 'ASE';
    onImmediateStop?: () => void;
}

const PRESET_TIMERS = [
    { minutes: 1, seconds: 60 },
    { minutes: 2, seconds: 120 },
    { minutes: 5, seconds: 300 },
    { minutes: 10, seconds: 600 },
    { minutes: 15, seconds: 900 },
];

export const TimedShutdownModal: React.FC<TimedShutdownModalProps> = ({
    isOpen,
    onClose,
    serverId,
    serverName,
    serverType = 'ASA',
    onImmediateStop,
}) => {
    const { t } = useTranslation();
    const startShutdown = useTimedShutdownStore((state) => state.startShutdown);

    const [selectedPreset, setSelectedPreset] = useState<number>(300); // Default 5 mins (300s)
    const [customMinutes, setCustomMinutes] = useState<number>(5);
    const [customSeconds, setCustomSeconds] = useState<number>(0);
    const [isCustom, setIsCustom] = useState<boolean>(false);
    const [messageTemplate, setMessageTemplate] = useState<string>(
        t('timedShutdown.defaultMessage', 'Server shutting down in {time}! Please save your items and log out.')
    );
    const [saveWorld, setSaveWorld] = useState<boolean>(true);

    if (!isOpen) return null;

    const handleStart = () => {
        let totalSeconds = selectedPreset;
        if (isCustom) {
            totalSeconds = (customMinutes || 0) * 60 + (customSeconds || 0);
        }

        if (totalSeconds <= 0) return;

        startShutdown(serverId, serverName, serverType, totalSeconds, messageTemplate, saveWorld);
        onClose();
    };

    return createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/75">
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-5 my-auto">
                {/* Header */}
                <div className="flex items-center justify-between border-b border-[var(--border)] pb-3.5">
                    <div className="flex items-center gap-2.5">
                        <div className="p-2 bg-amber-500/10 rounded-xl border border-amber-500/25">
                            <Timer className="w-5 h-5 text-amber-400" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                {t('timedShutdown.title', 'Timed Graceful Shutdown')}
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)] font-medium truncate max-w-[280px]">
                                {t('timedShutdown.serverLabel', 'Server')}: <span className="text-sky-400 font-semibold">{serverName}</span>
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        aria-label={t('common.close', 'Close')}
                        className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                    >
                        <X className="w-5 h-5" strokeWidth={1.5} />
                    </button>
                </div>

                {/* Preset Timers */}
                <div className="space-y-2">
                    <label className="block text-xs font-medium text-[var(--text-secondary)]">
                        {t('timedShutdown.selectDuration', 'Select Countdown Duration')}
                    </label>
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 tabular-nums">
                        {PRESET_TIMERS.map((preset) => (
                            <button
                                key={preset.seconds}
                                type="button"
                                onClick={() => {
                                    setSelectedPreset(preset.seconds);
                                    setIsCustom(false);
                                }}
                                className={`py-2 px-2.5 rounded-lg text-xs font-semibold transition-colors border cursor-pointer ${
                                    !isCustom && selectedPreset === preset.seconds
                                        ? 'bg-amber-500/15 border-amber-500 text-amber-300'
                                        : 'bg-[var(--bg-primary)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]'
                                }`}
                            >
                                {t('timedShutdown.presetMinutes', { count: preset.minutes, defaultValue: '{{count}} Mins' })}
                            </button>
                        ))}
                        <button
                            type="button"
                            onClick={() => setIsCustom(true)}
                            className={`py-2 px-2.5 rounded-lg text-xs font-semibold transition-colors border cursor-pointer ${
                                isCustom
                                    ? 'bg-amber-500/15 border-amber-500 text-amber-300'
                                    : 'bg-[var(--bg-primary)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]'
                            }`}
                        >
                            {t('timedShutdown.custom', 'Custom')}
                        </button>
                    </div>

                    {/* Custom Input */}
                    {isCustom && (
                        <div className="flex items-center gap-3 pt-2 tabular-nums">
                            <div className="flex items-center gap-1.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 py-2 text-xs">
                                <span className="text-[var(--text-secondary)] font-medium">{t('timedShutdown.minutesLabel', 'Minutes:')}</span>
                                <NumberInput
                                    integer
                                    min={0}
                                    max={180}
                                    value={customMinutes}
                                    onValueChange={setCustomMinutes}
                                    className="w-12 bg-transparent text-[var(--text-primary)] font-semibold font-mono tabular-nums focus:outline-none text-center"
                                />
                            </div>
                            <div className="flex items-center gap-1.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 py-2 text-xs">
                                <span className="text-[var(--text-secondary)] font-medium">{t('timedShutdown.secondsLabel', 'Seconds:')}</span>
                                <NumberInput
                                    integer
                                    min={0}
                                    max={59}
                                    value={customSeconds}
                                    onValueChange={setCustomSeconds}
                                    className="w-12 bg-transparent text-[var(--text-primary)] font-semibold font-mono tabular-nums focus:outline-none text-center"
                                />
                            </div>
                        </div>
                    )}
                </div>

                {/* Broadcast Message */}
                <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                        <label className="block text-xs font-medium text-[var(--text-secondary)]">
                            {t('timedShutdown.broadcastMessage', 'In-Game Broadcast Message')}
                        </label>
                        <span className="text-xs text-[var(--text-muted)] font-mono">{t('timedShutdown.useTimeHint', { defaultValue: 'Use {{token}} for countdown', token: '{time}' })}</span>
                    </div>
                    <textarea
                        value={messageTemplate}
                        onChange={(e) => setMessageTemplate(e.target.value)}
                        rows={2}
                        className="w-full bg-[var(--input-background)] border border-[var(--input-border)] focus:border-amber-500 rounded-xl p-3 text-xs text-amber-200 font-medium focus:outline-none custom-scrollbar"
                    />
                </div>

                {/* Options */}
                <div className="pt-1">
                    <label className="flex items-center gap-2.5 cursor-pointer select-none group">
                        <input
                            type="checkbox"
                            checked={saveWorld}
                            onChange={(e) => setSaveWorld(e.target.checked)}
                            className="w-4 h-4 rounded accent-amber-500 cursor-pointer"
                        />
                        <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] transition-colors">
                            <Save className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.5} />
                            <span>{t('timedShutdown.saveWorldBefore', 'Save World before stopping')} (<span className="font-mono text-emerald-400">SaveWorld</span>)</span>
                        </div>
                    </label>
                </div>

                {/* Info Note */}
                <div className="p-3 bg-amber-500/10 border border-amber-500/25 rounded-xl flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" strokeWidth={1.5} />
                    <p className="text-xs text-amber-200/85 leading-relaxed">
                        {t('timedShutdown.infoNote', 'In-game broadcast announcements will be sent to players at standard interval checkpoints (15m, 10m, 5m, 2m, 1m, 30s, 10s) until the final shutdown.')}
                    </p>
                </div>

                {/* Actions */}
                <div className="flex items-center justify-between gap-3 pt-2">
                    {onImmediateStop ? (
                        <button
                            type="button"
                            onClick={() => {
                                onClose();
                                onImmediateStop();
                            }}
                            className="px-3.5 py-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 hover:text-rose-300 border border-rose-500/25 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
                            title={t('timedShutdown.stopNowTitle', 'Force stop the server immediately without waiting for countdown')}
                        >
                            <Square className="w-3.5 h-3.5 fill-current" />
                            <span>{t('timedShutdown.stopNow', 'Stop Immediately')}</span>
                        </button>
                    ) : (
                        <div></div>
                    )}
                    <div className="flex items-center gap-2.5">
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-4 py-2 bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors cursor-pointer"
                        >
                            {t('common.cancel', 'Cancel')}
                        </button>
                        <button
                            type="button"
                            onClick={handleStart}
                            className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
                        >
                            <Timer className="w-4 h-4" strokeWidth={1.5} />
                            <span>{t('timedShutdown.start', 'Start Shutdown Countdown')}</span>
                        </button>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
};
