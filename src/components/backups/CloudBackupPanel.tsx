import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import toast from 'react-hot-toast';
import {
    Cloud,
    Download,
    KeyRound,
    Loader2,
    RefreshCw,
    Save,
    ShieldCheck,
    Wifi,
} from 'lucide-react';
import { cn, formatBytes } from '../../utils/helpers';
import { useGameStore } from '../../stores/gameStore';
import { getEngineTheme } from '../../utils/gameTheme';

export type CloudProviderKind = 's3' | 'b2' | 'dropbox' | 'gdrive' | 'ftp';

export interface CloudBackupConfig {
    enabled: boolean;
    provider: CloudProviderKind;
    remotePrefix: string;
    endpoint?: string | null;
    region?: string | null;
    bucket?: string | null;
    bucketId?: string | null;
    accessKeyId?: string | null;
    secretAccessKey?: string | null;
    refreshToken?: string | null;
    clientId?: string | null;
    clientSecret?: string | null;
    compressZstd: boolean;
    encryptionPassphrase?: string | null;
}

interface CloudRemoteEntry {
    path: string;
    name: string;
    sizeBytes: number;
    encrypted: boolean;
}

interface CloudBackupPanelProps {
    serverId: number | null;
    onDownloaded?: () => void;
}

const DEFAULT_CONFIG: CloudBackupConfig = {
    enabled: false,
    provider: 's3',
    remotePrefix: 'ark-backups',
    endpoint: '',
    region: 'us-east-1',
    bucket: '',
    bucketId: '',
    accessKeyId: '',
    secretAccessKey: '',
    refreshToken: '',
    clientId: '',
    clientSecret: '',
    compressZstd: true,
    encryptionPassphrase: '',
};

export default function CloudBackupPanel({ serverId, onDownloaded }: CloudBackupPanelProps) {
    const { activeGame } = useGameStore();
    const theme = getEngineTheme(activeGame);
    const [config, setConfig] = useState<CloudBackupConfig>(DEFAULT_CONFIG);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [testing, setTesting] = useState(false);
    const [listing, setListing] = useState(false);
    const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
    const [remoteEntries, setRemoteEntries] = useState<CloudRemoteEntry[]>([]);

    useEffect(() => {
        let cancelled = false;
        invoke<CloudBackupConfig>('get_cloud_backup_config')
            .then((cfg) => {
                if (!cancelled && cfg) setConfig({ ...DEFAULT_CONFIG, ...cfg });
            })
            .catch((err) => {
                console.error('Failed to load cloud backup config:', err);
                toast.error(`Failed to load cloud settings: ${String(err)}`);
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    const handleSave = async () => {
        setSaving(true);
        try {
            await invoke('save_cloud_backup_config', { config });
            toast.success('Cloud backup configuration saved');
        } catch (err) {
            toast.error(`Save failed: ${String(err)}`);
        } finally {
            setSaving(false);
        }
    };

    const handleTest = async () => {
        setTesting(true);
        try {
            const res = await invoke<{ success: boolean; provider: string; message: string }>(
                'test_cloud_backup_connection',
                { config }
            );
            toast.success(`${res.provider.toUpperCase()}: ${res.message}`);
        } catch (err) {
            toast.error(String(err));
        } finally {
            setTesting(false);
        }
    };

    const handleListRemote = async () => {
        setListing(true);
        try {
            await invoke('save_cloud_backup_config', { config });
            const entries = await invoke<CloudRemoteEntry[]>('list_cloud_backups', {
                serverId: serverId ?? null,
            });
            setRemoteEntries(entries);
        } catch (err) {
            toast.error(`Failed to list cloud snapshots: ${String(err)}`);
        } finally {
            setListing(false);
        }
    };

    const handleDownload = async (remoteKey: string) => {
        if (!serverId) {
            toast.error('Select a server before downloading a cloud snapshot');
            return;
        }
        setDownloadingKey(remoteKey);
        try {
            const destPath = await invoke<string>('download_cloud_backup', {
                remoteKey,
                serverId,
            });
            toast.success(`Decrypted & downloaded to ${destPath}`);
            onDownloaded?.();
        } catch (err) {
            toast.error(`Cloud restore download failed: ${String(err)}`);
        } finally {
            setDownloadingKey(null);
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center py-16">
                <Loader2 className={cn('w-6 h-6 animate-spin', theme.accentText)} strokeWidth={1.5} />
            </div>
        );
    }

    const p = config.provider;
    const inputClass = 'w-full bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg px-3.5 h-10 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] transition-colors';

    return (
        <div className="space-y-6">
            <div className="bg-[var(--surface)] rounded-xl p-6 border border-[var(--border)] space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
                    <div className="flex items-center gap-3">
                        <div className={cn('p-2.5 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)]', theme.accentText)}>
                            <Cloud className="w-5 h-5" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                                Encrypted off-site cloud backup sync
                            </h2>
                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                Zero-knowledge AES-256-GCM + Zstd replication via OpenDAL (S3 / R2 / MinIO, Backblaze B2, Dropbox, Google Drive, FTP)
                            </p>
                        </div>
                    </div>

                    <label className="flex items-center gap-2.5 cursor-pointer bg-[var(--bg-deep)] px-3.5 h-9 rounded-lg border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors">
                        <span className="text-xs font-medium text-[var(--text-primary)]">
                            Enable auto cloud sync
                        </span>
                        <input
                            type="checkbox"
                            checked={config.enabled}
                            onChange={(e) => setConfig({ ...config, enabled: e.target.checked })}
                            className="w-4 h-4 rounded border-[var(--border)] bg-[var(--surface)] accent-[#0ea5e9]"
                        />
                    </label>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                            Storage provider
                        </label>
                        <select
                            value={p}
                            onChange={(e) =>
                                setConfig({ ...config, provider: e.target.value as CloudProviderKind })
                            }
                            className={inputClass}
                        >
                            <option value="s3">AWS S3 / Cloudflare R2 / MinIO (S3-Compatible)</option>
                            <option value="b2">Backblaze B2</option>
                            <option value="dropbox">Dropbox</option>
                            <option value="gdrive">Google Drive</option>
                            <option value="ftp">FTP Server</option>
                        </select>
                    </div>

                    <div>
                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                            Remote folder prefix
                        </label>
                        <input
                            type="text"
                            value={config.remotePrefix}
                            onChange={(e) => setConfig({ ...config, remotePrefix: e.target.value })}
                            placeholder="ark-backups"
                            className={cn(inputClass, 'font-mono')}
                        />
                    </div>

                    {(p === 's3' || p === 'b2') && (
                        <div>
                            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                Bucket name
                            </label>
                            <input
                                type="text"
                                value={config.bucket || ''}
                                onChange={(e) => setConfig({ ...config, bucket: e.target.value })}
                                placeholder="my-ark-backups"
                                className={inputClass}
                            />
                        </div>
                    )}

                    {p === 's3' && (
                        <>
                            <div>
                                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                    Endpoint URL (optional for AWS, required for R2/MinIO)
                                </label>
                                <input
                                    type="text"
                                    value={config.endpoint || ''}
                                    onChange={(e) => setConfig({ ...config, endpoint: e.target.value })}
                                    placeholder="https://<account>.r2.cloudflarestorage.com"
                                    className={cn(inputClass, 'font-mono')}
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                    Region
                                </label>
                                <input
                                    type="text"
                                    value={config.region || ''}
                                    onChange={(e) => setConfig({ ...config, region: e.target.value })}
                                    placeholder="us-east-1"
                                    className={inputClass}
                                />
                            </div>
                        </>
                    )}

                    {p === 'b2' && (
                        <div>
                            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                Backblaze Bucket ID
                            </label>
                            <input
                                type="text"
                                value={config.bucketId || ''}
                                onChange={(e) => setConfig({ ...config, bucketId: e.target.value })}
                                className={cn(inputClass, 'font-mono')}
                            />
                        </div>
                    )}

                    {p === 'ftp' && (
                        <div>
                            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                FTP endpoint URI
                            </label>
                            <input
                                type="text"
                                value={config.endpoint || ''}
                                onChange={(e) => setConfig({ ...config, endpoint: e.target.value })}
                                placeholder="ftp://192.168.1.50:21"
                                className={cn(inputClass, 'font-mono')}
                            />
                        </div>
                    )}

                    {(p === 's3' || p === 'b2' || p === 'ftp') && (
                        <>
                            <div>
                                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                    {p === 'ftp' ? 'FTP username' : 'Access Key ID / App Key ID'}
                                </label>
                                <input
                                    type="text"
                                    value={config.accessKeyId || ''}
                                    onChange={(e) => setConfig({ ...config, accessKeyId: e.target.value })}
                                    className={cn(inputClass, 'font-mono')}
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                    {p === 'ftp' ? 'FTP password' : 'Secret Access Key / Application Key'}
                                </label>
                                <input
                                    type="password"
                                    value={config.secretAccessKey || ''}
                                    onChange={(e) => setConfig({ ...config, secretAccessKey: e.target.value })}
                                    className={cn(inputClass, 'font-mono')}
                                />
                            </div>
                        </>
                    )}

                    {(p === 'dropbox' || p === 'gdrive') && (
                        <>
                            <div>
                                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                    OAuth Access Token
                                </label>
                                <input
                                    type="password"
                                    value={config.secretAccessKey || ''}
                                    onChange={(e) => setConfig({ ...config, secretAccessKey: e.target.value })}
                                    className={cn(inputClass, 'font-mono')}
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                    OAuth Refresh Token (optional)
                                </label>
                                <input
                                    type="password"
                                    value={config.refreshToken || ''}
                                    onChange={(e) => setConfig({ ...config, refreshToken: e.target.value })}
                                    className={cn(inputClass, 'font-mono')}
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                    OAuth Client ID (optional)
                                </label>
                                <input
                                    type="text"
                                    value={config.clientId || ''}
                                    onChange={(e) => setConfig({ ...config, clientId: e.target.value })}
                                    className={cn(inputClass, 'font-mono')}
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                                    OAuth Client Secret (optional)
                                </label>
                                <input
                                    type="password"
                                    value={config.clientSecret || ''}
                                    onChange={(e) => setConfig({ ...config, clientSecret: e.target.value })}
                                    className={cn(inputClass, 'font-mono')}
                                />
                            </div>
                        </>
                    )}
                </div>

                {/* Compression + Encryption */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-[var(--border)]">
                    <label className="flex items-center justify-between p-4 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] cursor-pointer">
                        <div>
                            <span className="text-sm font-medium text-[var(--text-primary)] block">Zstd stream compression</span>
                            <span className="text-xs text-[var(--text-secondary)]">Recompresses snapshots before transfer for minimal bandwidth</span>
                        </div>
                        <input
                            type="checkbox"
                            checked={config.compressZstd}
                            onChange={(e) => setConfig({ ...config, compressZstd: e.target.checked })}
                            className="w-4 h-4 rounded border-[var(--border)] bg-[var(--surface)] accent-[#0ea5e9]"
                        />
                    </label>

                    <div className="p-4 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] space-y-2">
                        <label className="flex items-center gap-2 text-xs font-medium text-[#4cc38a]">
                            <KeyRound className="w-3.5 h-3.5" strokeWidth={1.5} />
                            AES-256-GCM encryption passphrase
                        </label>
                        <input
                            type="password"
                            value={config.encryptionPassphrase || ''}
                            onChange={(e) => setConfig({ ...config, encryptionPassphrase: e.target.value })}
                            placeholder="Leave blank for unencrypted transfer"
                            className="w-full bg-[var(--surface)] border border-[var(--border)] rounded-lg px-3 h-9 text-xs text-[var(--text-primary)] font-mono focus:outline-none focus:border-[var(--accent)]"
                        />
                    </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                    <button
                        type="button"
                        onClick={handleTest}
                        disabled={testing}
                        className="px-4 h-9 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer"
                    >
                        {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} /> : <Wifi className={cn('w-3.5 h-3.5', theme.accentText)} strokeWidth={1.5} />}
                        Test connection
                    </button>
                    <button
                        type="button"
                        onClick={handleSave}
                        disabled={saving}
                        className={cn(
                            'px-4 h-9 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50',
                            theme.primaryButton
                        )}
                    >
                        {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} /> : <Save className="w-3.5 h-3.5" strokeWidth={1.5} />}
                        Save cloud config
                    </button>
                </div>
            </div>

            {/* Remote Snapshot Browser */}
            <div className="bg-[var(--surface)] rounded-xl p-6 border border-[var(--border)] space-y-4">
                <div className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-2.5">
                        <ShieldCheck className="w-5 h-5 text-[#4cc38a]" strokeWidth={1.5} />
                        <h3 className="text-base font-semibold text-[var(--text-primary)]">Remote cloud snapshots</h3>
                    </div>
                    <button
                        type="button"
                        onClick={handleListRemote}
                        disabled={listing}
                        className="px-3.5 h-9 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer"
                    >
                        <RefreshCw className={cn('w-3.5 h-3.5', listing && 'animate-spin')} strokeWidth={1.5} />
                        Fetch remote backups
                    </button>
                </div>

                {remoteEntries.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)] py-6 text-center">
                        Click "Fetch remote backups" to list off-site snapshots for this server.
                    </p>
                ) : (
                    <div className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-lg overflow-hidden">
                        {remoteEntries.map((entry) => (
                            <div
                                key={entry.path}
                                className="flex items-center justify-between gap-4 px-4 py-3 bg-[var(--bg-deep)]"
                            >
                                <div className="min-w-0">
                                    <div className="text-xs font-mono text-[var(--text-primary)] truncate">{entry.path}</div>
                                    <div className="text-[11px] text-[var(--text-secondary)] font-mono tabular-nums mt-0.5">
                                        {formatBytes(entry.sizeBytes)} {entry.encrypted ? '• Encrypted ARKCB1' : ''}
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => handleDownload(entry.path)}
                                    disabled={downloadingKey === entry.path}
                                    className="px-3 h-8 rounded-md bg-[#30a46c]/15 hover:bg-[#30a46c]/25 text-[#4cc38a] border border-[#30a46c]/30 text-xs font-medium flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                                >
                                    {downloadingKey === entry.path ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                    ) : (
                                        <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    )}
                                    Download & decrypt
                                </button>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
