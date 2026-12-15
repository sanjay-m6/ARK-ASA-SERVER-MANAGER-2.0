import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import toast from 'react-hot-toast';
import {
    Check,
    Copy,
    Eye,
    EyeOff,
    Globe,
    KeyRound,
    Loader2,
    Power,
    RefreshCw,
    Save,
    Smartphone,
} from 'lucide-react';
import { cn } from '../../utils/helpers';
import { useGameStore } from '../../stores/gameStore';
import { getEngineTheme } from '../../utils/gameTheme';

export interface WebPanelConfig {
    enabled: boolean;
    allowLan: boolean;
    port: number;
    apiToken: string;
}

export interface WebPanelStatus {
    running: boolean;
    bindAddress: string;
    localUrl: string;
    lanUrl?: string | null;
    config: WebPanelConfig;
    lastError?: string | null;
}

export default function WebPanelSettings() {
    const { activeGame } = useGameStore();
    const theme = getEngineTheme(activeGame);
    const [status, setStatus] = useState<WebPanelStatus | null>(null);
    const [config, setConfig] = useState<WebPanelConfig>({
        enabled: false,
        allowLan: false,
        port: 8484,
        apiToken: '',
    });
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [showToken, setShowToken] = useState(false);
    const [copiedUrl, setCopiedUrl] = useState(false);

    const applyStatus = (s: WebPanelStatus) => {
        setStatus(s);
        setConfig(s.config);
    };

    useEffect(() => {
        invoke<WebPanelStatus>('get_web_panel_status')
            .then(applyStatus)
            .catch((err) => {
                console.error('Failed to load web panel status:', err);
                toast.error(`Web panel load failed: ${String(err)}`);
            })
            .finally(() => setLoading(false));
    }, []);

    const handleSave = async (nextConfig?: WebPanelConfig) => {
        setSaving(true);
        try {
            const updated = await invoke<WebPanelStatus>('save_web_panel_config', {
                config: nextConfig ?? config,
            });
            applyStatus(updated);
            toast.success(
                updated.running
                    ? `Web admin panel listening on ${updated.bindAddress}`
                    : 'Web admin panel stopped and saved'
            );
        } catch (err) {
            toast.error(`Failed to update web panel: ${String(err)}`);
        } finally {
            setSaving(false);
        }
    };

    const handleRegenerateToken = async () => {
        setSaving(true);
        try {
            const updated = await invoke<WebPanelStatus>('regenerate_web_panel_token');
            applyStatus(updated);
            toast.success('Generated a new API access token');
        } catch (err) {
            toast.error(`Failed to regenerate token: ${String(err)}`);
        } finally {
            setSaving(false);
        }
    };

    const handleCopyLink = async () => {
        const base = status?.lanUrl || status?.localUrl || `http://127.0.0.1:${config.port}`;
        const full = `${base}/#token=${config.apiToken}`;
        try {
            await navigator.clipboard.writeText(full);
            setCopiedUrl(true);
            setTimeout(() => setCopiedUrl(false), 2000);
            toast.success('Copied authenticated web panel link');
        } catch (err) {
            toast.error(`Copy failed: ${String(err)}`);
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center py-16">
                <Loader2 className={cn('w-6 h-6 animate-spin', theme.accentText)} strokeWidth={1.5} />
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <div className="bg-[var(--surface)] rounded-xl p-6 border border-[var(--border)] space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
                    <div className="flex items-center gap-3">
                        <div className={cn('p-2.5 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)]', theme.accentText)}>
                            <Smartphone className="w-5 h-5" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                                LAN &amp; mobile web remote admin panel
                            </h2>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                Manage ASA &amp; ASE servers, tail logs, and send RCON commands from a browser over HTTP with Bearer token auth.
                            </p>
                        </div>
                    </div>

                    <div className="flex items-center gap-3">
                        <span
                            className={cn(
                                'px-2.5 py-1 rounded-full text-xs font-medium border flex items-center gap-1.5 font-mono tabular-nums',
                                status?.running
                                    ? 'bg-[#30a46c]/15 text-[#4cc38a] border-[#30a46c]/30'
                                    : 'bg-[var(--bg-deep)] text-[var(--text-muted)] border-[var(--border)]'
                            )}
                        >
                            <Power className="w-3.5 h-3.5" strokeWidth={1.5} />
                            {status?.running ? `Online (${status.bindAddress})` : 'Stopped'}
                        </span>
                        <label className="flex items-center gap-2 cursor-pointer bg-[var(--bg-deep)] px-3.5 h-9 rounded-lg border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors">
                            <span className="text-xs font-medium text-[var(--text-primary)]">Enabled</span>
                            <input
                                type="checkbox"
                                checked={config.enabled}
                                onChange={(e) => {
                                    const updated = { ...config, enabled: e.target.checked };
                                    setConfig(updated);
                                    handleSave(updated);
                                }}
                                className="w-4 h-4 rounded border-[var(--border)] bg-[var(--surface)] accent-[#0ea5e9]"
                            />
                        </label>
                    </div>
                </div>

                {status?.lastError && (
                    <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/25 text-xs text-red-400">
                        Last error: {status.lastError}
                    </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                            Listen port (1024-65535)
                        </label>
                        <input
                            type="number"
                            min={1024}
                            max={65535}
                            value={config.port}
                            onChange={(e) =>
                                setConfig({ ...config, port: Math.max(1024, Math.min(65535, Number(e.target.value) || 8484)) })
                            }
                            className="w-full bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg px-3.5 h-10 text-sm text-[var(--text-primary)] font-mono tabular-nums focus:outline-none focus:border-[var(--accent)]"
                        />
                    </div>

                    <label className="flex items-center justify-between p-3.5 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors cursor-pointer mt-auto">
                        <div className="flex items-start gap-2.5 pr-3">
                            <Globe className="w-4 h-4 text-[#e5933a] mt-0.5 shrink-0" strokeWidth={1.5} />
                            <div>
                                <span className="text-sm font-medium text-[var(--text-primary)] block">
                                    Allow LAN access (0.0.0.0)
                                </span>
                                <span className="text-xs text-[var(--text-secondary)]">
                                    Off = localhost only (127.0.0.1). Enable to access from phone on Wi-Fi.
                                </span>
                            </div>
                        </div>
                        <input
                            type="checkbox"
                            checked={config.allowLan}
                            onChange={(e) => setConfig({ ...config, allowLan: e.target.checked })}
                            className="w-4 h-4 rounded border-[var(--border)] bg-[var(--surface)] accent-[#0ea5e9] shrink-0"
                        />
                    </label>
                </div>

                {/* API Token + Connection Links */}
                <div className="p-4 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] space-y-3">
                    <label className={cn('flex items-center gap-2 text-xs font-medium', theme.accentText)}>
                        <KeyRound className="w-3.5 h-3.5" strokeWidth={1.5} />
                        Bearer API access token
                    </label>
                    <div className="flex flex-wrap gap-2">
                        <div className="relative flex-1 min-w-[240px]">
                            <input
                                type={showToken ? 'text' : 'password'}
                                value={config.apiToken}
                                onChange={(e) => setConfig({ ...config, apiToken: e.target.value })}
                                className="w-full bg-[var(--surface)] border border-[var(--border)] rounded-lg pl-3.5 pr-10 h-9 text-xs text-[var(--text-primary)] font-mono focus:outline-none focus:border-[var(--accent)]"
                            />
                            <button
                                type="button"
                                onClick={() => setShowToken(!showToken)}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                                {showToken ? <EyeOff className="w-4 h-4" strokeWidth={1.5} /> : <Eye className="w-4 h-4" strokeWidth={1.5} />}
                            </button>
                        </div>
                        <button
                            type="button"
                            onClick={handleRegenerateToken}
                            disabled={saving}
                            className="px-3.5 h-9 rounded-lg bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                            <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                            Rotate token
                        </button>
                        <button
                            type="button"
                            onClick={handleCopyLink}
                            className={cn(
                                'px-3.5 h-9 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer',
                                theme.accentSoftBg,
                                theme.accentBorder,
                                theme.accentText
                            )}
                        >
                            {copiedUrl ? <Check className="w-3.5 h-3.5" strokeWidth={1.5} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />}
                            Copy login URL
                        </button>
                    </div>
                    <div className="flex flex-wrap gap-4 text-xs text-[var(--text-muted)] font-mono tabular-nums pt-0.5">
                        <span>Local: {status?.localUrl || `http://127.0.0.1:${config.port}`}</span>
                        {status?.lanUrl && <span>LAN: {status.lanUrl}</span>}
                    </div>
                </div>

                <div className="flex justify-end">
                    <button
                        type="button"
                        onClick={() => handleSave()}
                        disabled={saving}
                        className={cn(
                            'px-4 h-9 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors disabled:opacity-50 cursor-pointer',
                            theme.primaryButton
                        )}
                    >
                        {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} /> : <Save className="w-3.5 h-3.5" strokeWidth={1.5} />}
                        Apply web panel settings
                    </button>
                </div>
            </div>
        </div>
    );
}
