import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { invoke } from '@tauri-apps/api/core';
import { ArrowUpCircle, Download, CheckCircle, RefreshCw, X, AlertCircle, ExternalLink, Loader2, FileText, Copy } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import toast from 'react-hot-toast';

export interface AppUpdateInfo {
    current_version: String;
    latest_version: String;
    update_available: boolean;
    release_notes: String;
    release_date: String;
    download_url?: string;
}

interface AppUpdateModalProps {
    isOpen: boolean;
    onClose: () => void;
    autoCheckOnMount?: boolean;
}

function formatInlineMarkdown(str: string) {
    // Regex split for **bold** and `code`
    const parts = str.split(/(\*\*.*?\*\*|`.*?`)/g);

    return parts.map((part, index) => {
        if (part.startsWith('**') && part.endsWith('**')) {
            const boldText = part.slice(2, -2);
            return (
                <span key={index} className="font-semibold text-[var(--text-primary)] bg-[var(--surface-hover)] px-1.5 py-0.5 rounded border border-[var(--border)]">
                    {boldText}
                </span>
            );
        }
        if (part.startsWith('`') && part.endsWith('`')) {
            const codeText = part.slice(1, -1);
            return (
                <code key={index} className="font-mono text-[11px] font-medium bg-sky-500/10 text-sky-300 border border-sky-500/20 px-1.5 py-0.5 rounded">
                    {codeText}
                </code>
            );
        }
        return part;
    });
}

function renderFormattedMarkdown(text: string) {
    if (!text) return null;

    const lines = text.split('\n');

    return (
        <div className="space-y-2.5 text-xs leading-relaxed text-[var(--text-secondary)] select-text">
            {lines.map((line, idx) => {
                const trimmed = line.trim();
                if (!trimmed) return <div key={idx} className="h-1" />;

                // ## Header
                if (trimmed.startsWith('## ')) {
                    const title = trimmed.replace(/^##\s+/, '');
                    return (
                        <h4 key={idx} className="text-sm font-semibold text-sky-400 flex items-center gap-2 pt-2 pb-1 border-b border-[var(--border)]">
                            {formatInlineMarkdown(title)}
                        </h4>
                    );
                }

                // ### Header
                if (trimmed.startsWith('### ')) {
                    const title = trimmed.replace(/^###\s+/, '');
                    return (
                        <h5 key={idx} className="text-xs font-semibold text-[var(--text-primary)] mt-3 mb-1 flex items-center gap-1.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-sky-400 inline-block" />
                            {formatInlineMarkdown(title)}
                        </h5>
                    );
                }

                // List item '- ' or '* '
                if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
                    const itemText = trimmed.replace(/^[-*]\s+/, '');
                    return (
                        <div key={idx} className="flex items-start gap-2.5 pl-1">
                            <div className="w-1.5 h-1.5 rounded-full bg-sky-400 mt-1.5 shrink-0" />
                            <div className="flex-1 text-[var(--text-primary)]">
                                {formatInlineMarkdown(itemText)}
                            </div>
                        </div>
                    );
                }

                // Normal paragraph
                return (
                    <p key={idx} className="text-[var(--text-secondary)] leading-relaxed">
                        {formatInlineMarkdown(trimmed)}
                    </p>
                );
            })}
        </div>
    );
}

export default function AppUpdateModal({ isOpen, onClose }: AppUpdateModalProps) {
    const { t } = useTranslation();
    const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
    const [isChecking, setIsChecking] = useState(false);
    const [isInstalling, setIsInstalling] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    const checkUpdates = async () => {
        setIsChecking(true);
        setErrorMsg(null);
        try {
            const info = await invoke<AppUpdateInfo>('check_app_update');
            setUpdateInfo(info);
            if (info.update_available) {
                toast.success(t('appUpdate.newUpdateToast', { version: info.latest_version, defaultValue: `New update available: v${info.latest_version}` }));
            } else {
                toast.success(t('appUpdate.upToDateToast', 'Your ARK Server Manager is up to date!'));
            }
        } catch (err) {
            console.error("Failed to check updates:", err);
            setErrorMsg(err instanceof Error ? err.message : String(err));
            toast.error(t('appUpdate.checkFailed', 'Failed to check for updates'));
        } finally {
            setIsChecking(false);
        }
    };

    useEffect(() => {
        if (isOpen) {
            checkUpdates();
        }
    }, [isOpen]);

    const handleInstallUpdate = async () => {
        setIsInstalling(true);
        const toastId = toast.loading(t('appUpdate.installing', 'Downloading and installing application update...'));
        try {
            await invoke('install_app_update');
            toast.success(t('appUpdate.installed', 'Update installed! Restarting application...'), { id: toastId });
        } catch (err) {
            console.error("Failed to install update:", err);
            toast.error(
                t('appUpdate.installFallback', {
                    defaultValue: 'Automated install unavailable ({{err}}). Opening release download page...',
                    err: String(err),
                }),
                { id: toastId }
            );
            if (updateInfo?.download_url) {
                window.open(updateInfo.download_url, '_blank');
            }
        } finally {
            setIsInstalling(false);
        }
    };

    if (!isOpen) return null;

    return (
        <AnimatePresence>
            <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/75 p-4">
                <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                    className="relative w-full max-w-lg bg-[var(--surface)] border border-[var(--border)] rounded-2xl shadow-2xl overflow-hidden p-6"
                >
                    {/* Close Button */}
                    <button
                        onClick={onClose}
                        aria-label={t('common.close', 'Close')}
                        className="absolute top-4 right-4 p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                    >
                        <X className="w-5 h-5" />
                    </button>

                    {/* Modal Header */}
                    <div className="flex items-center gap-3 mb-6">
                        <div className="w-11 h-11 rounded-xl bg-sky-500/10 border border-sky-500/25 flex items-center justify-center text-sky-400 shrink-0">
                            <ArrowUpCircle className="w-5 h-5" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h3 className="text-lg font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                {t('appUpdate.title', 'Application Updates')}
                                {isChecking && <Loader2 className="w-4 h-4 text-sky-400 animate-spin" />}
                            </h3>
                            <p className="text-xs text-[var(--text-secondary)]">{t('appUpdate.subtitle', 'Keep ARK Server Manager running at peak performance')}</p>
                        </div>
                    </div>

                    {/* Content Area */}
                    {isChecking ? (
                        <div className="py-12 text-center space-y-3">
                            <Loader2 className="w-8 h-8 text-sky-400 animate-spin mx-auto" />
                            <p className="text-sm font-medium text-[var(--text-secondary)]">{t('appUpdate.checking', 'Checking GitHub for latest release...')}</p>
                        </div>
                    ) : updateInfo ? (
                        <div className="space-y-4">
                            {/* Version Comparison Card */}
                            <div className="p-4 rounded-xl border bg-[var(--bg-primary)] border-[var(--border)] flex items-center justify-between">
                                <div>
                                    <span className="text-xs font-medium text-[var(--text-secondary)] block">{t('appUpdate.currentVersion', 'Installed Version')}</span>
                                    <span className="text-lg font-semibold font-mono tabular-nums text-[var(--text-primary)]">v{updateInfo.current_version}</span>
                                </div>

                                <div className="text-center px-4">
                                    <div className="w-8 h-px bg-[var(--border)] mx-auto mb-1" />
                                    <span className="text-[11px] font-medium text-sky-400">
                                        {updateInfo.update_available ? t('appUpdate.updateReady', 'Update Ready') : t('appUpdate.latest', 'Latest')}
                                    </span>
                                </div>

                                <div className="text-right">
                                    <span className="text-xs font-medium text-[var(--text-secondary)] block">{t('appUpdate.latestVersion', 'Latest Version')}</span>
                                    <span className={`text-lg font-semibold font-mono tabular-nums ${updateInfo.update_available ? 'text-emerald-400' : 'text-[var(--text-primary)]'}`}>
                                        v{updateInfo.latest_version}
                                    </span>
                                </div>
                            </div>

                            {/* Status Banner */}
                            {updateInfo.update_available ? (
                                <div className="p-3.5 bg-emerald-500/10 border border-emerald-500/25 rounded-xl flex items-center gap-3">
                                    <ArrowUpCircle className="w-5 h-5 text-emerald-400 shrink-0" strokeWidth={1.5} />
                                    <div>
                                        <p className="text-xs font-semibold text-emerald-300">{t('appUpdate.newVersionAvailable', 'New Version Available!')}</p>
                                        <p className="text-xs text-emerald-200/80 tabular-nums">{t('appUpdate.newVersionDesc', { version: updateInfo.latest_version })}</p>
                                    </div>
                                </div>
                            ) : (
                                <div className="p-3.5 bg-[var(--bg-primary)] border border-[var(--border)] rounded-xl flex items-center gap-3">
                                    <CheckCircle className="w-5 h-5 text-emerald-400 shrink-0" strokeWidth={1.5} />
                                    <div>
                                        <p className="text-xs font-semibold text-[var(--text-primary)]">{t('appUpdate.upToDate', 'Up to Date')}</p>
                                        <p className="text-xs text-[var(--text-secondary)]">{t('appUpdate.upToDateDesc', 'You are currently running the latest version of ARK Server Manager 2.0.')}</p>
                                    </div>
                                </div>
                            )}

                            {/* Release Notes Header & Formatted Body */}
                            {updateInfo.release_notes && (
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between">
                                        <div className="flex items-center gap-1.5">
                                            <FileText className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                                            <span className="text-xs font-semibold text-[var(--text-secondary)]">{t('appUpdate.releaseNotes', 'Release Notes')}</span>
                                        </div>
                                        <button
                                            onClick={() => {
                                                navigator.clipboard.writeText(String(updateInfo.release_notes));
                                                toast.success(t('appUpdate.notesCopied', 'Release notes copied to clipboard'));
                                            }}
                                            className="px-2.5 py-1 bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors flex items-center gap-1 border border-[var(--border)] cursor-pointer"
                                            title={t('appUpdate.copyNotesTooltip', 'Copy release notes to clipboard')}
                                        >
                                            <Copy className="w-3 h-3 text-sky-400" strokeWidth={1.5} />
                                            <span>{t('appUpdate.copyNotes', 'Copy Notes')}</span>
                                        </button>
                                    </div>

                                    <div className="p-4 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl max-h-60 overflow-y-auto scrollbar-thin">
                                        {renderFormattedMarkdown(String(updateInfo.release_notes))}
                                    </div>
                                </div>
                            )}
                        </div>
                    ) : errorMsg ? (
                        <div className="p-4 bg-rose-500/10 border border-rose-500/25 rounded-xl flex items-center gap-3 text-xs text-rose-300">
                            <AlertCircle className="w-5 h-5 shrink-0" strokeWidth={1.5} />
                            <p>{errorMsg}</p>
                        </div>
                    ) : null}

                    {/* Footer Actions */}
                    <div className="flex items-center justify-between gap-3 mt-6 pt-4 border-t border-[var(--border)]">
                        <button
                            onClick={checkUpdates}
                            disabled={isChecking}
                            className="flex items-center gap-2 px-3.5 py-2 bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors cursor-pointer"
                        >
                            <RefreshCw className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin' : ''}`} />
                            <span>{t('appUpdate.reCheck', 'Re-Check')}</span>
                        </button>

                        <div className="flex items-center gap-2">
                            {updateInfo?.download_url && (
                                <a
                                    href={updateInfo.download_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="p-2 bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg border border-[var(--border)] transition-colors"
                                    title="Open GitHub Release Page"
                                >
                                    <ExternalLink className="w-4 h-4" strokeWidth={1.5} />
                                </a>
                            )}

                            {updateInfo?.update_available ? (
                                <button
                                    onClick={handleInstallUpdate}
                                    disabled={isInstalling}
                                    className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-lg text-xs transition-colors cursor-pointer"
                                >
                                    {isInstalling ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" strokeWidth={1.5} />}
                                    <span>{t('appUpdate.installUpdate', 'Install Update Now')}</span>
                                </button>
                            ) : (
                                <button
                                    onClick={onClose}
                                    className="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white font-semibold rounded-lg text-xs transition-colors cursor-pointer"
                                >
                                    {t('appUpdate.close', 'Close')}
                                </button>
                            )}
                        </div>
                    </div>
                </motion.div>
            </div>
        </AnimatePresence>
    );
}
