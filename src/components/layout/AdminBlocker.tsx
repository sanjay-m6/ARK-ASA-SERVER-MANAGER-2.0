import { Shield, AlertTriangle, XCircle } from 'lucide-react';
import { exit } from '@tauri-apps/plugin-process';
import { invoke } from '@tauri-apps/api/core';
import { useTranslation } from 'react-i18next';

export default function AdminBlocker() {
    const { t } = useTranslation();
    const handleGrantAccess = async () => {
        try {
            await invoke('request_admin_privileges');
        } catch (e) {
            console.error('Failed to request admin:', e);
        }
    };

    return (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-[var(--bg-deep)] text-[var(--text-primary)] p-4">
            <div className="max-w-md w-full bg-[var(--surface)] border border-[var(--border-hover)] rounded-2xl shadow-xl p-6 flex flex-col items-center text-center space-y-5">
                <div className="relative">
                    <div className="w-16 h-16 rounded-2xl bg-rose-500/12 border border-rose-500/25 flex items-center justify-center text-rose-600 dark:text-[#e5484d]">
                        <Shield className="w-8 h-8" strokeWidth={1.5} />
                    </div>
                    <div className="absolute -bottom-1.5 -right-1.5 bg-[var(--surface)] rounded-full p-1 border border-[var(--border-hover)]">
                        <AlertTriangle className="w-4 h-4 text-amber-500" strokeWidth={1.5} />
                    </div>
                </div>

                <div className="space-y-1.5">
                    <h1 className="text-xl font-semibold text-[var(--text-primary)] tracking-tight">
                        {t('adminBlocker.title')}
                    </h1>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                        {t('adminBlocker.description')}
                    </p>
                </div>

                <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/25 text-left w-full space-y-2.5">
                    <div className="flex items-start gap-2.5">
                        <div className="mt-1.5 w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />
                        <p className="text-xs text-[var(--text-primary)] font-medium">
                            {t('adminBlocker.missing')}
                        </p>
                    </div>
                    <div className="flex items-start gap-2.5">
                        <div className="mt-1.5 w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />
                        <p className="text-xs text-[var(--text-secondary)]">
                            {t('adminBlocker.reason')}
                        </p>
                    </div>
                </div>

                <div className="w-full pt-2 space-y-3 border-t border-[var(--border)]">
                    <p className="text-xs text-[var(--text-muted)]">
                        {t('adminBlocker.prompt')}
                    </p>

                    <div className="flex gap-2.5">
                        <button
                            onClick={handleGrantAccess}
                            className="flex-1 h-10 px-4 bg-[#30a46c] hover:bg-[#38b87b] rounded-lg text-slate-950 font-medium text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer"
                        >
                            <Shield className="w-4 h-4" strokeWidth={1.5} />
                            <span>{t('adminBlocker.grant')}</span>
                        </button>

                        <button
                            onClick={() => exit()}
                            className="flex-1 h-10 px-4 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-rose-500/40 rounded-lg text-[var(--text-secondary)] hover:text-rose-500 font-medium text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer"
                        >
                            <XCircle className="w-4 h-4" strokeWidth={1.5} />
                            <span>{t('adminBlocker.quit')}</span>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
