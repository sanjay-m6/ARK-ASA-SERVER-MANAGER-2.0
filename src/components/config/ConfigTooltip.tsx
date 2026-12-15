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
                    transition={{ duration: 0.12, ease: [0.22, 1, 0.36, 1] }}
                    style={{ bottom: tooltipPos.bottom, left: tooltipPos.left }}
                    className="fixed z-[9999] w-80 bg-[var(--surface)] border border-[var(--border-hover)] rounded-[12px] shadow-[0_16px_40px_rgba(0,0,0,0.45)] p-4 pointer-events-none origin-bottom-left"
                >
                    <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2">
                            <h4 className="font-medium text-[var(--text-primary)] text-sm">{label}</h4>
                            <Info className="w-4 h-4 text-[var(--text-muted)] flex-shrink-0" strokeWidth={1.5} />
                        </div>

                        {description && (
                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                {description}
                            </p>
                        )}

                        {iniKey && (
                            <div className={`rounded-[8px] p-2.5 border ${isUnsaved ? 'bg-[var(--bg-deep)] border-[var(--accent)]/40' : 'bg-[var(--bg-deep)] border-[var(--border)]'}`}>
                                <div className="flex items-center justify-between gap-2">
                                    <div className="text-xs text-[var(--text-muted)] font-medium">
                                        {t('configTooltip.inFile', { file: iniFile ?? 'INI', defaultValue: 'In {{file}}' })}
                                    </div>
                                    {isUnsaved && (
                                        <span className="text-xs font-medium text-[var(--accent)] bg-[var(--surface)] border border-[var(--border)] px-2 py-0.5 rounded-[4px]">
                                            {t('configTooltip.unsaved', 'Not saved')}
                                        </span>
                                    )}
                                </div>
                                {iniSection && <div className="text-xs text-[var(--text-muted)] font-mono mt-1">[{iniSection}]</div>}
                                <div className="text-xs font-mono tabular-nums mt-0.5 break-all">
                                    {fileValue !== undefined ? (
                                        <><span className="text-[var(--text-secondary)]">{iniKey}=</span><span className="text-[var(--success)]">{preview(fileValue)}</span></>
                                    ) : (
                                        <span className="text-[var(--text-secondary)]">
                                            {iniKey} <span className="text-[var(--text-muted)]">— {t('configTooltip.notInFile', 'not in file (game default)')}</span>
                                        </span>
                                    )}
                                </div>
                                {isUnsaved && currentValue !== undefined && (
                                    <div className="text-xs font-mono tabular-nums mt-1 text-[var(--accent)] break-all">
                                        → {iniKey}={preview(currentValue)}
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="grid grid-cols-2 gap-2 pt-1">
                            {defaultValue !== undefined && (
                                <div className="bg-[var(--bg-deep)] rounded-[8px] p-2.5 border border-[var(--border)]">
                                    <div className="text-xs text-[var(--text-muted)] font-medium">{t('configTooltip.default', 'Default')}</div>
                                    <div className="text-xs text-[var(--text-primary)] font-mono mt-0.5 tabular-nums">{defaultValue}</div>
                                </div>
                            )}
                            {currentValue !== undefined && currentValue !== defaultValue && (
                                <div className="bg-[var(--bg-deep)] rounded-[8px] p-2.5 border border-[var(--warning)]/35">
                                    <div className="text-xs text-[var(--warning)] font-medium">{t('configTooltip.current', 'Current')}</div>
                                    <div className="text-xs text-[var(--text-primary)] font-mono mt-0.5 tabular-nums">{currentValue}</div>
                                </div>
                            )}
                        </div>

                        {wikiLink && (
                            <div className="flex items-center gap-1.5 text-xs text-[var(--accent)] font-medium pt-1">
                                <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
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
