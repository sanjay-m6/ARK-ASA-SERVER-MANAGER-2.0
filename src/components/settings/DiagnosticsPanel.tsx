import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { CheckCircle, Download, RefreshCw, AlertTriangle } from 'lucide-react';

interface DiagnosticResult {
    steamcmd_installed: boolean;
    internet_connected: boolean;
    disk_space_ok: boolean;
    memory_ok: boolean;
    issues: string[];
}

export default function DiagnosticsPanel() {
    const { t } = useTranslation();
    const [result, setResult] = useState<DiagnosticResult | null>(null);
    const [isInstalling, setIsInstalling] = useState(false);
    const [steamcmdDir, setSteamcmdDir] = useState<string>('');

    const fetchSteamcmdDir = async () => {
        try {
            const dir = await invoke<string>('get_steamcmd_dir');
            setSteamcmdDir(dir);
        } catch (e) {
            console.error('Failed to get SteamCMD dir:', e);
        }
    };

    useEffect(() => {
        fetchSteamcmdDir();
    }, []);

    const runDiagnostics = async () => {
        const toastId = toast.loading(t('settings.diagnostics.running'));
        try {
            await fetchSteamcmdDir();
            const res = await invoke<DiagnosticResult>('run_diagnostics');
            setResult(res);

            if (steamcmdDir && /[^\x00-\x7F]/.test(steamcmdDir)) {
                if (!res.issues.some(i => i.includes('non-ASCII') || i.includes('non-English'))) {
                    res.issues.push(`SteamCMD installation path contains non-ASCII characters: "${steamcmdDir}". This causes SteamCMD to crash.`);
                }
            }

            if (res.issues.length === 0) {
                toast.success(t('settings.diagnostics.healthy'), { id: toastId });
            } else {
                toast.error(t('settings.diagnostics.issuesFound', { count: res.issues.length }), { id: toastId });
            }

            const report = res.issues.length === 0
                ? t('settings.diagnostics.reportHealthy')
                : t('settings.diagnostics.reportIssues', { issues: res.issues.map((i: string) => `- ${i}`).join('\n') });

            await invoke('plugin:dialog|message', {
                title: t('settings.diagnostics.reportTitle'),
                message: report,
                kind: res.issues.length === 0 ? 'info' : 'warning'
            });

        } catch (e) {
            console.error(e);
            const msg = e instanceof Error ? e.message : String(e);
            toast.error(t('settings.diagnostics.failed', { error: msg }), { id: toastId });
        }
    };

    const installSteamCmd = async () => {
        if (!result || result.steamcmd_installed) return;

        setIsInstalling(true);
        const toastId = toast.loading(t('settings.diagnostics.installSteamCmd'));

        try {
            await invoke('install_steamcmd');
            toast.success(t('settings.diagnostics.installSuccess'), { id: toastId });
            runDiagnostics();
        } catch (error) {
            console.error(error);
            const msg = error instanceof Error ? error.message : String(error);
            toast.error(t('settings.diagnostics.installFailed', { error: msg }), { id: toastId });
        } finally {
            setIsInstalling(false);
        }
    };

    return (
        <div className="space-y-4">
            <button
                type="button"
                onClick={runDiagnostics}
                className="w-full h-11 bg-[#30a46c] hover:bg-[#38b87b] text-slate-950 rounded-lg transition-colors font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
                <CheckCircle className="w-4 h-4" strokeWidth={2} />
                {t('settings.diagnostics.runCheck')}
            </button>

            {steamcmdDir && /[^\x00-\x7F]/.test(steamcmdDir) && (
                <div className="bg-red-500/10 border border-red-500/25 rounded-lg p-4">
                    <div className="flex items-start gap-3">
                        <div className="p-2 bg-red-500/15 rounded-lg shrink-0">
                            <AlertTriangle className="w-4 h-4 text-red-400" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h4 className="text-sm font-semibold text-red-400">{t('settings.diagnostics.nonAsciiPath', 'SteamCMD path error')}</h4>
                            <p className="text-xs text-red-300/80 mt-1">
                                {t('settings.diagnostics.nonAsciiPathDesc', 'Your current SteamCMD path contains non-ASCII characters: "{{path}}". SteamCMD cannot run from this location. Set an ASCII-only custom SteamCMD path in Settings.', { path: steamcmdDir })}
                            </p>
                        </div>
                    </div>
                </div>
            )}

            {/* Quick Fix Actions */}
            {result && !result.steamcmd_installed && (
                <div className="bg-[#e5933a]/10 border border-[#e5933a]/25 rounded-lg p-4 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                        <div className="p-2 bg-[#e5933a]/15 rounded-lg shrink-0">
                            <AlertTriangle className="w-4 h-4 text-[#e5933a]" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h4 className="text-sm font-semibold text-[#e5933a]">{t('settings.diagnostics.steamCmdMissing')}</h4>
                            <p className="text-xs text-[var(--text-secondary)]">{t('settings.diagnostics.steamCmdRequired')}</p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={installSteamCmd}
                        disabled={isInstalling}
                        className="px-4 h-9 bg-[#e5933a] hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-lg transition-colors flex items-center gap-2 disabled:opacity-50 disabled:cursor-wait cursor-pointer shrink-0"
                    >
                        {isInstalling ? (
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                        ) : (
                            <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                        )}
                        {isInstalling ? t('settings.diagnostics.installing') : t('settings.diagnostics.installNow')}
                    </button>
                </div>
            )}
        </div>
    );
}
