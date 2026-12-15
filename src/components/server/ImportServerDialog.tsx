import { useState, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, FolderOpen, Server, Loader2, CheckCircle, AlertCircle, Eye, MapPin, Users, Wifi, Shield, Package, Terminal } from 'lucide-react';
import { useServerStore } from '../../stores/serverStore';
import { useAseServerStore } from '../../ase/stores/aseServerStore';
import { importServer, importAseServer, previewImportSettings, selectFolder } from '../../utils/tauri';
import type { ImportPreview } from '../../utils/tauri';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';

interface Props {
    onClose: () => void;
    initialType?: 'ASA' | 'ASE';
}

export default function ImportServerDialog({ onClose, initialType = 'ASA' }: Props) {
    const { t } = useTranslation();
    const { addServer } = useServerStore();
    const { addServer: addAseServer } = useAseServerStore();
    const [installPath, setInstallPath] = useState('');
    const [serverName, setServerName] = useState(t('dialogs.importServer.defaultName', 'My ARK Server'));
    const [serverType, setServerType] = useState<'ASA' | 'ASE'>(initialType);
    const [isImporting, setIsImporting] = useState(false);
    const [isPreviewing, setIsPreviewing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [preview, setPreview] = useState<ImportPreview | null>(null);

    const handlePreview = useCallback(async (targetPath: string, targetType: 'ASA' | 'ASE') => {
        if (!targetPath || !targetPath.trim()) return;

        setIsPreviewing(true);
        setError(null);
        try {
            const result = await previewImportSettings(targetPath, targetType);
            setPreview(result);
            // Auto-fill session name if detected
            if (result.sessionName && result.sessionName.trim()) {
                setServerName(result.sessionName);
            }
        } catch (err) {
            console.error('Failed to preview settings:', err);
            setPreview(null);
        } finally {
            setIsPreviewing(false);
        }
    }, []);

    // Auto-preview settings when path or serverType changes
    useEffect(() => {
        if (!installPath || !installPath.trim()) {
            setPreview(null);
            return;
        }

        const timer = setTimeout(() => {
            handlePreview(installPath, serverType);
        }, 500); // Debounce manual typing / changes

        return () => clearTimeout(timer);
    }, [installPath, serverType, handlePreview]);

    const handleSelectFolder = async () => {
        try {
            const folder = await selectFolder(t('dialogs.importServer.selectFolder', 'Select Server Folder'));
            if (folder) {
                setInstallPath(folder);
                setError(null);
                setPreview(null);
                // Try to extract name from folder path
                const folderName = folder.split('\\').pop() || folder.split('/').pop();
                if (folderName) {
                    setServerName(folderName);
                }
            }
        } catch (err) {
            console.error('Failed to select folder:', err);
        }
    };

    const handleImport = async () => {
        if (!installPath || !serverName) {
            setError(t('dialogs.importServer.fillRequired', 'Please fill in all required fields.'));
            return;
        }

        setIsImporting(true);
        setError(null);

        try {
            if (serverType === 'ASE') {
                const aseServer = await importAseServer(installPath, serverName);
                addAseServer(aseServer);
                toast.success(t('dialogs.importServer.success', { name: aseServer.name || serverName }));
            } else {
                const server = await importServer(installPath, serverName);
                addServer(server);
                toast.success(t('dialogs.importServer.success', { name: server.name }));
            }
            onClose();
        } catch (err) {
            setError(String(err));
            toast.error(t('dialogs.importServer.error', 'Import failed.'));
        } finally {
            setIsImporting(false);
        }
    };

    const isASA = serverType === 'ASA';
    const accentText = isASA ? 'text-sky-400' : 'text-amber-400';

    const dialogContent = (
        <div
            className="fixed inset-0 bg-black/75 flex items-center justify-center z-[100] p-4"
            onClick={(e) => e.target === e.currentTarget && !isImporting && onClose()}
        >
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl w-full max-w-lg overflow-hidden shadow-2xl max-h-[90vh] flex flex-col">
                {/* Header */}
                <div className="relative p-5 border-b border-[var(--border)] flex-shrink-0">
                    <div className="flex items-center gap-3.5 pr-8">
                        <div className={`w-10 h-10 rounded-lg border flex items-center justify-center flex-shrink-0 ${
                            isASA
                                ? 'bg-sky-500/12 border-sky-500/25 text-sky-400'
                                : 'bg-amber-500/12 border-amber-500/25 text-amber-400'
                        }`}>
                            <FolderOpen className="w-5 h-5" />
                        </div>
                        <div>
                            <h2 className="text-lg font-semibold text-[var(--text-primary)]">{t('dialogs.importServer.title', 'Import Existing Server')}</h2>
                            <p className="text-xs text-[var(--text-secondary)]">{t('dialogs.importServer.subtitle', 'Import an existing ARK server installation')}</p>
                        </div>
                    </div>
                    {!isImporting && (
                        <button
                            onClick={onClose}
                            className="absolute top-4 right-4 p-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-lg transition-colors"
                            aria-label={t('common.close', 'Close')}
                        >
                            <X className="w-4 h-4" />
                        </button>
                    )}
                </div>

                {/* Content */}
                <div className="p-5 space-y-5 overflow-y-auto flex-1">
                    {/* Server Type Selector */}
                    <div>
                        <label className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)] mb-2">
                            <Server className="w-3.5 h-3.5" />
                            {t('dialogs.importServer.serverType', 'Server Type')}
                        </label>
                        <div className="flex gap-2">
                            <button
                                onClick={() => { setServerType('ASA'); setPreview(null); }}
                                disabled={isImporting}
                                className={`flex-1 px-4 py-2.5 rounded-lg font-medium text-sm transition-colors ${
                                    isASA
                                        ? 'bg-sky-500/15 border border-sky-500/40 text-sky-400'
                                        : 'bg-[var(--bg-primary)] border border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]'
                                }`}
                            >
                                ARK: Survival Ascended
                            </button>
                            <button
                                onClick={() => { setServerType('ASE'); setPreview(null); }}
                                disabled={isImporting}
                                className={`flex-1 px-4 py-2.5 rounded-lg font-medium text-sm transition-colors ${
                                    !isASA
                                        ? 'bg-amber-500/15 border border-amber-500/40 text-amber-400'
                                        : 'bg-[var(--bg-primary)] border border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]'
                                }`}
                            >
                                ARK: Survival Evolved
                            </button>
                        </div>
                    </div>

                    {/* Folder Selection */}
                    <div>
                        <label className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)] mb-2">
                            <FolderOpen className="w-3.5 h-3.5" />
                            {t('dialogs.importServer.folderLabel', 'Server Installation Folder')}
                        </label>
                        <div className="flex gap-2">
                            <input
                                type="text"
                                value={installPath}
                                onChange={(e) => setInstallPath(e.target.value)}
                                placeholder={t('dialogs.importServer.folderPlaceholder', 'Select the server installation folder...')}
                                className={`flex-1 px-3.5 py-2.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-[var(--text-primary)] placeholder:text-[var(--text-muted)] font-mono text-sm focus:outline-none focus:ring-2 ${
                                    isASA ? 'focus:ring-sky-500/30 focus:border-sky-500/50' : 'focus:ring-amber-500/30 focus:border-amber-500/50'
                                }`}
                                disabled={isImporting}
                            />
                            <button
                                onClick={handleSelectFolder}
                                disabled={isImporting}
                                className="px-3.5 py-2.5 bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] disabled:opacity-50 rounded-lg transition-colors text-[var(--text-primary)]"
                                title={t('dialogs.importServer.browse', 'Browse')}
                            >
                                <FolderOpen className="w-4 h-4" />
                            </button>
                        </div>
                        <p className="text-xs text-[var(--text-muted)] mt-1.5">
                            {t('dialogs.importServer.folderHint', 'Select the root folder containing ShooterGame/')}
                        </p>
                    </div>

                    {/* Server Name */}
                    <div>
                        <label className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)] mb-2">
                            <Server className="w-3.5 h-3.5" />
                            {t('dialogs.importServer.nameLabel', 'Server Profile Name')}
                        </label>
                        <input
                            type="text"
                            value={serverName}
                            onChange={(e) => setServerName(e.target.value)}
                            placeholder={t('dialogs.importServer.namePlaceholder', 'server1')}
                            className={`w-full px-3.5 py-2.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 ${
                                isASA ? 'focus:ring-sky-500/30 focus:border-sky-500/50' : 'focus:ring-amber-500/30 focus:border-amber-500/50'
                            }`}
                            disabled={isImporting}
                        />
                        <p className="text-xs text-[var(--text-muted)] mt-1.5">
                            {t('dialogs.importServer.nameHint', 'A friendly profile name for this server in the manager')}
                        </p>
                    </div>

                    {/* Preview Panel */}
                    {isPreviewing && (
                        <div className="flex items-center gap-3 p-4 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg">
                            <Loader2 className={`w-4 h-4 animate-spin ${accentText}`} />
                            <span className="text-sm text-[var(--text-secondary)]">{t('dialogs.importServer.detecting', 'Detecting server settings...')}</span>
                        </div>
                    )}

                    {preview && !isPreviewing && (
                        <div className="space-y-3">
                            <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
                                <Eye className={`w-3.5 h-3.5 ${accentText}`} />
                                {t('dialogs.importServer.detectedSettings', 'Detected Settings')}
                            </div>
                            <div className="grid grid-cols-2 gap-2.5 p-3.5 bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg text-xs">
                                <div className="flex items-center gap-2 min-w-0">
                                    <MapPin className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                                    <span className="text-[var(--text-muted)]">{t('dialogs.importServer.map', 'Map')}:</span>
                                    <span className="text-[var(--text-primary)] font-medium truncate">{preview.mapName}</span>
                                </div>
                                <div className="flex items-center gap-2 min-w-0">
                                    <Users className={`w-3.5 h-3.5 flex-shrink-0 ${accentText}`} />
                                    <span className="text-[var(--text-muted)]">{t('dialogs.importServer.players', 'Players')}:</span>
                                    <span className="text-[var(--text-primary)] font-medium tabular-nums">{preview.maxPlayers}</span>
                                </div>
                                <div className="flex items-center gap-2 min-w-0">
                                    <Wifi className={`w-3.5 h-3.5 flex-shrink-0 ${accentText}`} />
                                    <span className="text-[var(--text-muted)]">{t('dialogs.importServer.gamePort', 'Game Port')}:</span>
                                    <span className="text-[var(--text-primary)] font-medium font-mono tabular-nums">{preview.gamePort}</span>
                                </div>
                                <div className="flex items-center gap-2 min-w-0">
                                    <Wifi className={`w-3.5 h-3.5 flex-shrink-0 ${accentText}`} />
                                    <span className="text-[var(--text-muted)]">{t('dialogs.importServer.queryPort', 'Query Port')}:</span>
                                    <span className="text-[var(--text-primary)] font-medium font-mono tabular-nums">{preview.queryPort}</span>
                                </div>
                                <div className="flex items-center gap-2 min-w-0">
                                    <Terminal className="w-3.5 h-3.5 text-[var(--text-secondary)] flex-shrink-0" />
                                    <span className="text-[var(--text-muted)]">{t('dialogs.importServer.rconPort', 'RCON Port')}:</span>
                                    <span className="text-[var(--text-primary)] font-medium font-mono tabular-nums">{preview.rconPort}</span>
                                </div>
                                <div className="flex items-center gap-2 min-w-0">
                                    <Shield className="w-3.5 h-3.5 text-[var(--text-secondary)] flex-shrink-0" />
                                    <span className="text-[var(--text-muted)]">{t('dialogs.importServer.adminPass', 'Admin Pass')}:</span>
                                    <span className="text-[var(--text-primary)] font-medium">{preview.adminPassword ? '••••••' : t('dialogs.importServer.notSet', 'Not set')}</span>
                                </div>
                                {preview.ipAddress && (
                                    <div className="flex items-center gap-2 col-span-2 min-w-0">
                                        <Wifi className="w-3.5 h-3.5 text-[var(--text-secondary)] flex-shrink-0" />
                                        <span className="text-[var(--text-muted)]">{t('dialogs.importServer.ipAddress', 'IP Address')}:</span>
                                        <span className="text-[var(--text-primary)] font-medium font-mono tabular-nums">{preview.ipAddress}</span>
                                    </div>
                                )}
                                {preview.activeMods && (
                                    <div className="flex items-center gap-2 col-span-2 min-w-0">
                                        <Package className={`w-3.5 h-3.5 flex-shrink-0 ${accentText}`} />
                                        <span className="text-[var(--text-muted)]">{t('dialogs.importServer.activeMods', 'Active Mods')}:</span>
                                        <span className="text-[var(--text-primary)] font-medium tabular-nums">
                                            {t('dialogs.importServer.modCount', { defaultValue: '{{count}} mod(s)', count: preview.activeMods.split(',').filter(Boolean).length })}
                                        </span>
                                    </div>
                                )}
                                {preview.clusterId && (
                                    <div className="flex items-center gap-2 col-span-2 min-w-0">
                                        <Server className="w-3.5 h-3.5 text-[var(--text-secondary)] flex-shrink-0" />
                                        <span className="text-[var(--text-muted)]">{t('dialogs.importServer.clusterId', 'Cluster ID')}:</span>
                                        <span className="text-[var(--text-primary)] font-medium truncate">{preview.clusterId}</span>
                                    </div>
                                )}
                            </div>

                            {/* Steam Game Client Folder Warning (Blocks accidental overwrite/download) */}
                            {preview.isGameClientInstall && preview.clientInstallMessage && (
                                <div className="p-3.5 bg-rose-500/12 border border-rose-500/30 rounded-lg space-y-1.5">
                                    <div className="flex items-center gap-2 text-sm font-semibold text-rose-300">
                                        <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0" />
                                        <span>{t('dialogs.importServer.clientFolderDetected', 'Steam Game Client Folder Detected (Cannot Import Directly)')}</span>
                                    </div>
                                    <p className="text-xs text-rose-200/90 leading-relaxed">{preview.clientInstallMessage}</p>
                                </div>
                            )}

                            {/* Warnings */}
                            {preview.warnings.length > 0 && !preview.isGameClientInstall && (
                                <div className="p-3 bg-amber-500/10 border border-amber-500/25 rounded-lg space-y-1">
                                    {preview.warnings.map((w, i) => (
                                        <div key={i} className="flex items-start gap-2 text-xs text-amber-300/90">
                                            <AlertCircle className="w-3.5 h-3.5 text-amber-400 flex-shrink-0 mt-0.5" />
                                            <span>{w}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    {/* Error Message */}
                    {error && (
                        <div className="flex items-start gap-3 p-3.5 bg-rose-500/12 border border-rose-500/30 rounded-lg">
                            <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
                            <p className="text-sm text-rose-300">{error}</p>
                        </div>
                    )}

                    {/* Info Box */}
                    <div className={`flex items-start gap-3 p-3.5 rounded-lg border ${
                        isASA
                            ? 'bg-sky-500/8 border-sky-500/25'
                            : 'bg-amber-500/8 border-amber-500/25'
                    }`}>
                        <CheckCircle className={`w-4 h-4 flex-shrink-0 mt-0.5 ${accentText}`} />
                        <div className="text-xs text-[var(--text-secondary)]">
                            <p className="font-medium text-[var(--text-primary)] mb-1">{t('dialogs.importServer.whatImports', 'What will be imported:')}</p>
                            <ul className="list-disc list-inside space-y-0.5">
                                <li>{t('dialogs.importServer.importDetails.mapSession', 'Map name, session name, and player count')}</li>
                                <li>{t('dialogs.importServer.importDetails.ports', 'Game, Query, and RCON ports')}</li>
                                <li>{t('dialogs.importServer.importDetails.admin', 'Admin and server passwords')}</li>
                                <li>{t('dialogs.importServer.importDetails.modsCluster', 'Active mods and cluster settings')}</li>
                                <li>{t('dialogs.importServer.importDetails.ipArgs', 'IP address and custom launch arguments')}</li>
                            </ul>
                        </div>
                    </div>
                </div>

                {/* Footer */}
                <div className="p-5 border-t border-[var(--border)] bg-[var(--bg-primary)] flex gap-3 flex-shrink-0">
                    <button
                        onClick={onClose}
                        disabled={isImporting}
                        className="flex-1 px-4 py-2.5 bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] disabled:opacity-50 text-[var(--text-primary)] rounded-lg transition-colors text-sm font-medium"
                    >
                        {t('common.cancel', 'Cancel')}
                    </button>
                    <button
                        onClick={handleImport}
                        disabled={isImporting || !installPath || !serverName || Boolean(preview?.isGameClientInstall)}
                        className={`flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg transition-colors text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 ${
                            isASA
                                ? 'bg-sky-500 hover:bg-sky-400'
                                : 'bg-amber-500 hover:bg-amber-400'
                        }`}
                    >
                        {isImporting ? (
                            <>
                                <Loader2 className="w-4 h-4 animate-spin" />
                                {t('dialogs.importServer.importing', 'Importing...')}
                            </>
                        ) : (
                            <>
                                <CheckCircle className="w-4 h-4" />
                                {t('dialogs.importServer.import', 'Import Server')}
                            </>
                        )}
                    </button>
                </div>
            </div>
        </div>
    );

    return createPortal(dialogContent, document.body);
}
