import React, { useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Info, ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';

interface ConfigTooltipProps {
    label: string;
    description?: string;
    defaultValue?: string;
    currentValue?: string;
    wikiLink?: string;
    /** INI location of the setting, shown as it appears in the file */
    iniFile?: string;
    iniSection?: string;
    iniKey?: string;
    /** Value currently saved in the file (undefined = key not present, the game uses its default) */
    fileValue?: string;
    /** Edited in the UI but not saved yet */
    isUnsaved?: boolean;
    children: React.ReactNode;
}

// Long array/struct values would blow up the tooltip
const preview = (v: string) => {
    const firstLine = v.split('\n')[0];
    const extra = v.split('\n').length - 1;
    const text = firstLine.length > 120 ? `${firstLine.slice(0, 120)}…` : firstLine;
    return extra > 0 ? `${text} (+${extra})` : text;
};

export const ConfigTooltip = ({
    label,
    description,
    defaultValue,
    currentValue,
    wikiLink,
    iniFile,
    iniSection,
    iniKey,
    fileValue,
    isUnsaved,
    children
}: ConfigTooltipProps) => {
    const { t } = useTranslation();
    const [isVisible, setIsVisible] = useState(false);
    const [tooltipPos, setTooltipPos] = useState({ bottom: 0, left: 0 });
    const timeoutRef = useRef<any>(null);
    const triggerRef = useRef<HTMLDivElement>(null);

    const showTooltip = () => {
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        timeoutRef.current = setTimeout(() => {
            if (triggerRef.current) {
                const rect = triggerRef.current.getBoundingClientRect();
                setTooltipPos({
                    bottom: window.innerHeight - rect.top + 8,
                    left: rect.left,
                });
            }
            setIsVisible(true);
        }, 200);
    };

    const hideTooltip = () => {
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        setIsVisible(false);
    };

    const tooltipContent = (description || defaultValue || iniKey) ? (
        <AnimatePresence>
            {isVisible && (
                <motion.div
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 4 }}
                    transition={{ duration: 0.12 }}
                    style={{ bottom: tooltipPos.bottom, left: tooltipPos.left }}
                    className="fixed z-[9999] w-80 bg-[var(--surface)] border border-[var(--border)] rounded-xl shadow-2xl p-4 pointer-events-none origin-bottom-left"
                >
                    <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2">
                            <h4 className="font-semibold text-[var(--text-primary)] text-sm">{label}</h4>
                            <Info className="w-3.5 h-3.5 text-sky-400 flex-shrink-0" strokeWidth={1.5} />
                        </div>

                        {description && (
                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                {description}
                            </p>
                        )}

                        {iniKey && (
                            <div className={`rounded-lg p-2.5 border ${isUnsaved ? 'bg-sky-500/10 border-sky-500/30' : 'bg-[var(--bg-primary)] border-[var(--border)]'}`}>
                                <div className="flex items-center justify-between gap-2">
                                    <div className="text-xs text-[var(--text-muted)] font-medium">
                                        {t('configTooltip.inFile', { file: iniFile ?? 'INI', defaultValue: 'In {{file}}' })}
                                    </div>
                                    {isUnsaved && (
                                        <span className="text-[11px] font-medium text-sky-300 bg-sky-500/15 px-1.5 py-0.5 rounded">
                                            {t('configTooltip.unsaved', 'Not saved')}
                                        </span>
                                    )}
                                </div>
                                {iniSection && <div className="text-[11px] text-[var(--text-muted)] font-mono mt-1">[{iniSection}]</div>}
                                <div className="text-xs font-mono mt-0.5 break-all">
                                    {fileValue !== undefined ? (
                                        <><span className="text-[var(--text-secondary)]">{iniKey}=</span><span className="text-emerald-300">{preview(fileValue)}</span></>
                                    ) : (
                                        <span className="text-[var(--text-secondary)]">
                                            {iniKey} <span className="text-[var(--text-muted)]">— {t('configTooltip.notInFile', 'not in the file (game default is used)')}</span>
                                        </span>
                                    )}
                                </div>
                                {isUnsaved && currentValue !== undefined && (
                                    <div className="text-xs font-mono mt-1 text-sky-300 break-all">
                                        → {iniKey}={preview(currentValue)}
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="grid grid-cols-2 gap-2 pt-1">
                            {defaultValue !== undefined && (
                                <div className="bg-[var(--bg-primary)] rounded-lg p-2 border border-[var(--border)]">
                                    <div className="text-[11px] text-[var(--text-muted)] font-medium">{t('configTooltip.default', 'Default')}</div>
                                    <div className="text-xs text-[var(--text-primary)] font-mono mt-0.5 tabular-nums">{defaultValue}</div>
                                </div>
                            )}
                            {currentValue !== undefined && currentValue !== defaultValue && (
                                <div className="bg-amber-500/10 rounded-lg p-2 border border-amber-500/25">
                                    <div className="text-[11px] text-amber-400 font-medium">{t('configTooltip.current', 'Current')}</div>
                                    <div className="text-xs text-amber-300 font-mono mt-0.5 tabular-nums">{currentValue}</div>
                                </div>
                            )}
                        </div>

                        {wikiLink && (
                            <div className="flex items-center gap-1.5 text-xs text-sky-400 font-medium pt-1">
                                <ExternalLink className="w-3 h-3" strokeWidth={1.5} />
                                <span>{t('configTooltip.wikiAvailable', 'Wiki link available')}</span>
                            </div>
                        )}
                    </div>

                    {/* Arrow pointing down toward the trigger */}
                    <div className="absolute bottom-0 left-4 translate-y-full overflow-hidden h-2 w-4">
                        <div className="w-3 h-3 bg-[var(--surface)] border-r border-b border-[var(--border)] rotate-45 -translate-y-1.5 translate-x-0.5" />
                    </div>
                </motion.div>
            )}
        </AnimatePresence>
    ) : null;

    return (
        <div
            ref={triggerRef}
            className="relative inline-block"
            onMouseEnter={showTooltip}
            onMouseLeave={hideTooltip}
        >
            {children}
            {tooltipContent && createPortal(tooltipContent, document.body)}
        </div>
    );
};
