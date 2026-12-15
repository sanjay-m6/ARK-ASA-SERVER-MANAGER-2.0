import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Key, Lock, Eye, EyeOff, ExternalLink, Save, X, CheckCircle, AlertCircle, Loader2, Info } from 'lucide-react';
import { getSetting, setSetting } from '../../utils/tauri';
import { invoke } from '@tauri-apps/api/core';
import toast from 'react-hot-toast';
import { cn } from '../../utils/helpers';

interface CurseForgeKeyModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSaved?: () => void;
}

export default function CurseForgeKeyModal({ isOpen, onClose, onSaved }: CurseForgeKeyModalProps) {
    const { t } = useTranslation();
    const [apiKey, setApiKey] = useState('');
    const [showKey, setShowKey] = useState(false);
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    const [isVerifying, setIsVerifying] = useState(false);
    const [keyStatus, setKeyStatus] = useState<'idle' | 'valid' | 'invalid'>('idle');

    useEffect(() => {
        if (isOpen) {
            setIsLoading(true);
            getSetting('curseforge_api_key')
                .then((key) => {
                    setApiKey(key || '');
                    setKeyStatus('idle');
                })
                .catch((err) => {
                    console.error('Failed to load CurseForge key:', err);
                })
                .finally(() => {
                    setIsLoading(false);
                });
        }
    }, [isOpen]);

    if (!isOpen) return null;

    const handleVerify = async () => {
        if (!apiKey.trim()) {
            toast.error(t('settings.curseforgeKey.enterKeyFirst', 'Enter an API key first'));
            return;
        }
        setIsVerifying(true);
        try {
            const isValid = await invoke<boolean>('verify_curseforge_key', { apiKey: apiKey.trim() });
            if (isValid) {
                setKeyStatus('valid');
                toast.success(t('settings.keyVerified', 'CurseForge API key verified'));
            } else {
                setKeyStatus('invalid');
                toast.error(t('settings.invalidKey', 'Invalid CurseForge API key'));
            }
        } catch (error) {
            console.error('Verification failed:', error);
            setKeyStatus('invalid');
            toast.error(t('settings.verificationFailed', 'Failed to verify CurseForge API key'));
        } finally {
            setIsVerifying(false);
        }
    };

    const handleSave = async () => {
        setIsSaving(true);
        try {
            await setSetting('curseforge_api_key', apiKey.trim());
            toast.success(t('settings.curseforgeKeySaved', 'CurseForge API key saved'));
            if (onSaved) {
                onSaved();
            }
            onClose();
        } catch (error) {
            console.error('Failed to save CurseForge key:', error);
            toast.error(t('settings.saveFailed', 'Failed to save CurseForge API key'));
        } finally {
            setIsSaving(false);
        }
    };

    return createPortal(
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
            <div className="relative w-full max-w-xl flex flex-col bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl shadow-2xl overflow-hidden">
                {/* Header */}
                <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                    <div className="flex items-center gap-3">
                        <div className="p-2.5 bg-[var(--surface)] rounded-lg border border-[var(--border)] text-amber-400">
                            <Key className="w-5 h-5" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h2 className="text-base font-semibold text-[var(--text-primary)]">
                                {t('settings.curseforgeModalTitle', 'CurseForge API key')}
                            </h2>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                {t('settings.curseforgeModalSubtitle', 'Configure API key for live mod search and updates')}
                            </p>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={onClose}
                        className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-lg transition-colors cursor-pointer"
                    >
                        <X className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                </div>

                {/* Body */}
                <div className="p-6 space-y-5 overflow-y-auto max-h-[70vh]">
                    {isLoading ? (
                        <div className="flex justify-center py-10">
                            <Loader2 className="w-6 h-6 text-amber-400 animate-spin" strokeWidth={1.5} />
                        </div>
                    ) : (
                        <>
                            <div>
                                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                    {t('settings.curseforgeKeyLabel', 'CurseForge API key')}
                                </label>
                                <div className="relative">
                                    <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                    <input
                                        type={showKey ? 'text' : 'password'}
                                        value={apiKey}
                                        onChange={(e) => {
                                            setApiKey(e.target.value);
                                            setKeyStatus('idle');
                                        }}
                                        placeholder={t('settings.curseforgeKeyPlaceholder', 'Enter your CurseForge API key')}
                                        className="w-full pl-10 pr-28 h-10 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-amber-500/60 transition-colors font-mono text-xs"
                                    />
                                    <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                                        <button
                                            type="button"
                                            onClick={() => setShowKey(!showKey)}
                                            className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                                        >
                                            {showKey ? <EyeOff className="w-4 h-4" strokeWidth={1.5} /> : <Eye className="w-4 h-4" strokeWidth={1.5} />}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={handleVerify}
                                            disabled={isVerifying || !apiKey.trim()}
                                            className="px-2.5 h-7 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-amber-400 border border-amber-500/30 text-xs font-medium rounded-md transition-colors disabled:opacity-50 flex items-center gap-1 cursor-pointer"
                                        >
                                            {isVerifying ? <Loader2 className="w-3 h-3 animate-spin" strokeWidth={1.5} /> : null}
                                            <span>{t('settings.verify', 'Verify')}</span>
                                        </button>
                                    </div>
                                </div>

                                {keyStatus === 'valid' && (
                                    <div className="mt-2 flex items-center gap-1.5 text-[#4cc38a] text-xs font-medium">
                                        <CheckCircle className="w-4 h-4" strokeWidth={1.5} />
                                        <span>{t('settings.keyValidMessage', 'Key verified and active')}</span>
                                    </div>
                                )}

                                {keyStatus === 'invalid' && (
                                    <div className="mt-2 flex items-center gap-1.5 text-red-400 text-xs font-medium">
                                        <AlertCircle className="w-4 h-4" strokeWidth={1.5} />
                                        <span>{t('settings.keyInvalidMessage', 'Key verification failed. Check your key.')}</span>
                                    </div>
                                )}
                            </div>

                            {/* Help & External Link Banner */}
                            <div className="p-4 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 text-[var(--text-primary)] text-xs font-medium">
                                        <Info className="w-4 h-4 text-amber-400" strokeWidth={1.5} />
                                        <span>{t('settings.needCurseforgeKey', 'Need an API key?')}</span>
                                    </div>
                                    <a
                                        href="https://console.curseforge.com/"
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-xs text-amber-400 hover:text-amber-300 font-medium flex items-center gap-1 underline"
                                    >
                                        <span>console.curseforge.com</span>
                                        <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    </a>
                                </div>
                                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                    {t('settings.curseforgeModalHelp', 'CurseForge requires a free API key to search mods and enable automated mod updates on startup.')}
                                </p>
                            </div>
                        </>
                    )}
                </div>

                {/* Footer */}
                <div className="flex items-center justify-end gap-2.5 px-6 py-4 border-t border-[var(--border)] bg-[var(--bg-deep)]">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={isSaving}
                        className="px-4 h-9 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                    >
                        {t('common.cancel', 'Cancel')}
                    </button>

                    <button
                        type="button"
                        onClick={handleSave}
                        disabled={isSaving || isLoading}
                        className="flex items-center gap-2 px-4 h-9 rounded-lg font-semibold text-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed bg-sky-500 hover:bg-sky-400 text-slate-950 cursor-pointer"
                    >
                        <Save className={cn('w-4 h-4', isSaving && 'animate-spin')} strokeWidth={1.5} />
                        <span>{isSaving ? t('common.saving', 'Saving...') : t('common.saveSettings', 'Save key')}</span>
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
}
