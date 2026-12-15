import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { X, AlertTriangle, CheckCircle, AlertOctagon } from 'lucide-react';
import { cn } from '../../utils/helpers';
import { useTranslation } from 'react-i18next';

interface ConfirmDialogProps {
    isOpen: boolean;
    onClose: () => void;
    onConfirm: () => void;
    title: string;
    message: string;
    confirmText?: string;
    cancelText?: string;
    variant?: 'danger' | 'warning' | 'success';
    isLoading?: boolean;
}

const UNSLOP_EASE = [0.22, 1, 0.36, 1] as const;

export function ConfirmDialog({
    isOpen,
    onClose,
    onConfirm,
    title,
    message,
    confirmText,
    cancelText,
    variant = 'danger',
    isLoading = false,
}: ConfirmDialogProps) {
    const { t } = useTranslation();

    const effectiveConfirmText = confirmText || t('dialogs.confirm.confirm', 'Confirm');
    const effectiveCancelText = cancelText || t('dialogs.confirm.cancel', 'Cancel');

    const variantStyles = {
        danger: {
            icon: AlertOctagon,
            badgeText: t('confirmDialog.criticalAction', 'Critical action'),
            badgeBg: 'bg-rose-500/10 border-rose-500/25 text-rose-500 dark:text-[#e5484d]',
            iconBg: 'bg-rose-500/12 border-rose-500/25 text-rose-500 dark:text-[#e5484d]',
            buttonBg: 'bg-[#e5484d] hover:bg-rose-500 text-white border border-rose-500/30',
        },
        warning: {
            icon: AlertTriangle,
            badgeText: t('confirmDialog.warning', 'Warning'),
            badgeBg: 'bg-amber-500/10 border-amber-500/25 text-amber-600 dark:text-amber-400',
            iconBg: 'bg-amber-500/12 border-amber-500/25 text-amber-600 dark:text-amber-400',
            buttonBg: 'bg-amber-500 hover:bg-amber-400 text-slate-950 border border-amber-400/30',
        },
        success: {
            icon: CheckCircle,
            badgeText: t('confirmDialog.confirmation', 'Confirmation'),
            badgeBg: 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-[#4cc38a]',
            iconBg: 'bg-emerald-500/12 border-emerald-500/25 text-emerald-600 dark:text-[#4cc38a]',
            buttonBg: 'bg-[#4cc38a] hover:bg-emerald-400 text-slate-950 border border-emerald-400/30',
        },
    };

    const style = variantStyles[variant];
    const Icon = style.icon;

    if (typeof document === 'undefined') return null;

    const messageParts = message.split(/\n\n(?=⚠️|WARNING:)/i);
    const mainBody = messageParts[0] || message;
    const warningCallout = messageParts.length > 1 ? messageParts.slice(1).join('\n\n') : null;

    return createPortal(
        <AnimatePresence>
            {isOpen && (
                <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4" role="dialog" aria-modal="true">
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.18, ease: UNSLOP_EASE }}
                        onClick={isLoading ? undefined : onClose}
                        className="fixed inset-0 bg-black/65"
                    />

                    <motion.div
                        initial={{ opacity: 0, scale: 0.98, y: 8 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.98, y: 6 }}
                        transition={{ duration: 0.2, ease: UNSLOP_EASE }}
                        className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-[var(--border-hover)] bg-[var(--surface)] shadow-xl"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between p-5 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                            <div className="flex items-center gap-3 min-w-0">
                                <div className={cn('w-10 h-10 rounded-[10px] border flex items-center justify-center shrink-0', style.iconBg)}>
                                    <Icon className="w-4 h-4" strokeWidth={1.5} />
                                </div>
                                <div className="min-w-0">
                                    <span className={cn('inline-block px-2 py-0.5 rounded-[4px] text-xs font-medium border mb-1', style.badgeBg)}>
                                        {style.badgeText}
                                    </span>
                                    <h2 className="text-base font-semibold text-[var(--text-primary)] truncate">{title}</h2>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={onClose}
                                disabled={isLoading}
                                className="w-8 h-8 rounded-[8px] bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-[var(--border)] flex items-center justify-center transition-colors duration-150 disabled:opacity-40 disabled:pointer-events-none cursor-pointer shrink-0 ml-2"
                                title={effectiveCancelText}
                            >
                                <X className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                        </div>

                        <div className="p-5 space-y-3">
                            <div className="bg-[var(--bg-deep)] rounded-xl border border-[var(--border)] p-4 text-[var(--text-secondary)] text-sm leading-relaxed whitespace-pre-line">
                                {mainBody}
                            </div>

                            {warningCallout && (
                                <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3.5 flex items-start gap-2.5 text-xs text-amber-700 dark:text-amber-300 leading-relaxed">
                                    <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" strokeWidth={1.5} />
                                    <div className="whitespace-pre-line">
                                        {warningCallout.replace(/^⚠️\s*/, '')}
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-[var(--border)] bg-[var(--bg-deep)]">
                            <button
                                type="button"
                                onClick={onClose}
                                disabled={isLoading}
                                className="px-4 h-9 rounded-[8px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] font-medium text-xs transition-colors duration-150 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                            >
                                {effectiveCancelText}
                            </button>
                            <button
                                type="button"
                                onClick={onConfirm}
                                disabled={isLoading}
                                className={cn(
                                    'px-4 h-9 rounded-[8px] font-medium text-xs transition-colors duration-150 flex items-center gap-1.5 disabled:opacity-50 disabled:pointer-events-none cursor-pointer',
                                    style.buttonBg
                                )}
                            >
                                {isLoading ? (
                                    <>
                                        <span className="w-3.5 h-3.5 rounded-full border-2 border-current/30 border-t-current animate-spin" />
                                        <span>{t('common.processing', 'Processing')}</span>
                                    </>
                                ) : (
                                    effectiveConfirmText
                                )}
                            </button>
                        </div>
                    </motion.div>
                </div>
            )}
        </AnimatePresence>,
        document.body
    );
}

export default ConfirmDialog;
