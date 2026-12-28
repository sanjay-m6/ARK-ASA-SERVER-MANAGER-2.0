import { useState, useEffect } from 'react';
import { X, Pencil, FolderOpen, Plus, Minus, AlertTriangle, Loader2, Copy, Check, Info, RefreshCw } from 'lucide-react';
import { cn } from '../../utils/helpers';
import { Cluster, Server } from '../../types';
import { updateCluster, addServerToCluster, removeServerFromCluster, selectFolder, validateClusterPath } from '../../utils/tauri';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';

interface EditClusterDialogProps {
    isOpen: boolean;
    cluster: Cluster;
    servers: Server[];
    onClose: () => void;
    onSaved: () => void;
}

export default function EditClusterDialog({
    isOpen,
    cluster,
    servers,
    onClose,
    onSaved,
}: EditClusterDialogProps) {
    const { t } = useTranslation();
    const [clusterName, setClusterName] = useState(cluster.name);
    const [clusterPath, setClusterPath] = useState(cluster.clusterPath);
    const [clusterIdString, setClusterIdString] = useState(cluster.clusterIdString || cluster.name.replace(/\s+/g, '_'));
    const [moveData, setMoveData] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [pathError, setPathError] = useState('');
    const [copied, setCopied] = useState(false);
    const [confirmRemoveServer, setConfirmRemoveServer] = useState<number | null>(null);

    // Servers in this cluster vs available
    const clusterServerIds = new Set(cluster.serverIds);
    const serversInCluster = servers.filter(s => clusterServerIds.has(s.id));
    const serversAvailable = servers.filter(s => !clusterServerIds.has(s.id));

    useEffect(() => {
        setClusterName(cluster.name);
        setClusterPath(cluster.clusterPath);
        setClusterIdString(cluster.clusterIdString || cluster.name.replace(/\s+/g, '_'));
        setMoveData(false);
        setPathError('');
        setConfirmRemoveServer(null);
    }, [cluster]);

    if (!isOpen) return null;

    const pathChanged = clusterPath !== cluster.clusterPath;
    const nameChanged = clusterName.trim() !== cluster.name;
    const idStringChanged = clusterIdString.trim() !== (cluster.clusterIdString || cluster.name.replace(/\s+/g, '_'));

    const handleGenerateUniqueId = () => {
        const base = (clusterName.trim() || cluster.name || 'ARKCluster')
            .replace(/[^A-Za-z0-9_-]/g, '')
            .replace(/^[-_]+|[-_]+$/g, '')
            .slice(0, 24) || 'ARKCluster';
        const buf = new Uint32Array(1);
        crypto.getRandomValues(buf);
        const suffix = buf[0].toString(16).padStart(8, '0');
        setClusterIdString(`${base}_${suffix}`);
    };

    const handleCopyId = () => {
        navigator.clipboard.writeText(clusterIdString);
        setCopied(true);
        toast.success(t('clusterManager.clusterIdCopied', 'Cluster ID copied to clipboard!'));
        setTimeout(() => setCopied(false), 2000);
    };

    const handleBrowse = async () => {
        const selected = await selectFolder(t('clusterManager.selectClusterDir'));
        if (selected) {
            setClusterPath(selected);
            setPathError('');
        }
    };

    const handleValidatePath = async () => {
        if (!clusterPath.trim()) {
            setPathError('');
            return;
        }
        try {
            const result = await validateClusterPath(clusterPath);
            if (!result.valid) {
                setPathError(result.error || t('clusterManager.invalidPath'));
            } else {
                setPathError('');
            }
        } catch {
            setPathError(t('clusterManager.validatePathFailed'));
        }
    };

    const handleSave = async () => {
        if (pathError) return;
        if (!nameChanged && !pathChanged && !idStringChanged) {
            onClose();
            return;
        }

        setIsSaving(true);
        try {
            await updateCluster(
                cluster.id,
                nameChanged ? clusterName.trim() : undefined,
                pathChanged ? clusterPath.trim() : undefined,
                idStringChanged ? clusterIdString.trim() : undefined,
                pathChanged ? moveData : undefined,
            );
            toast.success(t('clusterManager.updateSuccess'));
            onSaved();
            onClose();
        } catch (error) {
            console.error('Failed to update cluster:', error);
            toast.error(t('clusterManager.updateFailed', { error: String(error) }));
        } finally {
            setIsSaving(false);
        }
    };

    const handleAddServer = async (serverId: number) => {
        try {
            await addServerToCluster(cluster.id, serverId);
            toast.success(t('clusterManager.serverAdded'));
            onSaved();
        } catch (error) {
            console.error('Failed to add server:', error);
            toast.error(t('clusterManager.serverAddFailed'));
        }
    };

    const handleRemoveServer = async (serverId: number) => {
        try {
            await removeServerFromCluster(cluster.id, serverId);
            toast.success(t('clusterManager.serverRemoved'));
            setConfirmRemoveServer(null);
            onSaved();
        } catch (error) {
            console.error('Failed to remove server:', error);
            toast.error(t('clusterManager.serverRemoveFailed'));
        }
    };

    return (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center z-50 p-4">
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden max-h-[90vh] flex flex-col">
                {/* Header */}
                <div className="flex items-center justify-between p-5 border-b border-[var(--border)] bg-[var(--bg-deep)] shrink-0">
                    <div className="flex items-center gap-3">
                        <div className="p-2.5 rounded-xl bg-sky-500/10 border border-sky-500/25">
                            <Pencil className="w-5 h-5 text-sky-400" strokeWidth={1.5} />
                        </div>
                        <h2 className="text-lg font-semibold text-[var(--text-primary)]">{t('clusterManager.editCluster')}</h2>
                    </div>
                    <button
                        onClick={onClose}
                        disabled={isSaving}
                        aria-label={t('common.close', 'Close')}
                        className="p-2 hover:bg-[var(--surface-hover)] rounded-lg transition-colors disabled:opacity-50 cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                        <X className="w-5 h-5" strokeWidth={1.5} />
                    </button>
                </div>

                {/* Body */}
                <div className="p-6 space-y-5 overflow-y-auto flex-1">
                    {/* Cluster Name */}
                    <div>
                        <label className="text-xs font-medium text-[var(--text-secondary)] block mb-1.5">
                            {t('clusterManager.clusterName')}
                        </label>
                        <input
                            type="text"
                            value={clusterName}
                            onChange={e => setClusterName(e.target.value)}
                            className="w-full px-3.5 py-2 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-sm text-[var(--text-primary)] focus:outline-none focus:border-sky-500"
                            placeholder={t('editCluster.namePlaceholder', 'My Cluster')}
                        />
                    </div>

                    {/* Shared Cluster ID (For Cross-Computer Travel) */}
                    <div>
                        <label className="text-xs font-medium text-[var(--text-secondary)] flex items-center justify-between mb-1.5">
                            <span>{t('clusterManager.clusterIdString', 'Shared Cluster ID (Cross-Computer Travel)')}</span>
                            <span className="text-xs text-[var(--text-muted)] font-normal">{t('editCluster.passedAs', 'Passed as')} <code className="text-emerald-400 font-mono">-clusterid</code> {t('editCluster.launchArg', 'launch arg')}</span>
                        </label>
                        <div className="flex gap-2">
                            <input
                                type="text"
                                value={clusterIdString}
                                onChange={e => setClusterIdString(e.target.value)}
                                className="flex-1 px-3.5 py-2 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-[var(--text-primary)] font-mono text-sm focus:outline-none focus:border-sky-500"
                                placeholder="MyCluster123"
                            />
                            <button
                                type="button"
                                onClick={handleGenerateUniqueId}
                                className="px-3 py-2 bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] text-sky-400 hover:text-sky-300 rounded-lg transition-colors flex items-center gap-1.5 text-xs font-medium cursor-pointer whitespace-nowrap"
                                title={t('clusterManager.generateUniqueIdTitle', 'Generate a unique Cluster ID so unrelated public servers cannot appear in Obelisk travel lists')}
                            >
                                <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                                {t('clusterManager.generateUniqueId', 'Generate Unique ID')}
                            </button>
                            <button
                                type="button"
                                onClick={handleCopyId}
                                className="px-3 py-2 bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg transition-colors flex items-center gap-1.5 text-xs font-medium cursor-pointer"
                            >
                                {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" strokeWidth={1.5} />}
                                {copied ? t('common.copied', 'Copied!') : t('common.copy', 'Copy')}
                            </button>
                        </div>
                        <p className="text-xs text-[var(--text-muted)] mt-1.5 flex items-center gap-1.5">
                            <Info className="w-3.5 h-3.5 text-sky-400 shrink-0" strokeWidth={1.5} />
                            {t('clusterManager.clusterIdHint', 'Must match EXACTLY on all computers in this cluster. Use a unique ID because ARK matches Obelisk transfers by Cluster ID, not by server passwords.')}
                        </p>
                    </div>

                    {/* Cluster Path */}
                    <div>
                        <label className="text-xs font-medium text-[var(--text-secondary)] block mb-1.5">
                            {t('clusterManager.clusterDir')}
                        </label>
                        <div className="flex gap-2">
                            <input
                                type="text"
                                value={clusterPath}
                                onChange={e => {
                                    setClusterPath(e.target.value);
                                    setPathError('');
                                }}
                                onBlur={handleValidatePath}
                                className={cn(
                                    "flex-1 px-3.5 py-2 bg-[var(--input-background)] border rounded-lg text-sm font-mono text-[var(--text-primary)] focus:outline-none focus:border-sky-500",
                                    pathError ? "border-rose-500/50" : "border-[var(--input-border)]"
                                )}
                                placeholder="C:\ASA_Clusters"
                            />
                            <button
                                onClick={handleBrowse}
                                className="px-3.5 py-2 bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] text-[var(--text-primary)] rounded-lg transition-colors flex items-center gap-2 text-xs font-medium cursor-pointer"
                            >
                                <FolderOpen className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                                {t('common.browse', 'Browse')}
                            </button>
                        </div>
                        {pathError && (
                            <div className="flex items-center gap-1.5 mt-2 text-rose-400 text-xs">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                                <span>{pathError}</span>
                            </div>
                        )}

                        {/* Move Data Option */}
                        {pathChanged && (
                            <label className="flex items-center gap-2 mt-3 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={moveData}
                                    onChange={e => setMoveData(e.target.checked)}
                                    className="w-4 h-4 rounded accent-sky-500"
                                />
                                <span className="text-xs text-[var(--text-secondary)]">{t('clusterManager.moveData')}</span>
                            </label>
                        )}
                    </div>

                    {/* Server Membership Management */}
                    <div>
                        <label className="text-xs font-medium text-[var(--text-secondary)] block mb-2.5">
                            {t('clusterManager.membership')}
                        </label>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {/* Servers IN Cluster */}
                            <div className="bg-[var(--bg-primary)] border border-[var(--border)] rounded-xl p-4">
                                <h4 className="text-xs font-semibold text-emerald-400 mb-3 flex items-center gap-1.5 tabular-nums">
                                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                                    {t('clusterManager.inCluster')} ({serversInCluster.length})
                                </h4>
                                <div className="space-y-2 max-h-[200px] overflow-y-auto">
                                    {serversInCluster.length === 0 ? (
                                        <p className="text-xs text-[var(--text-muted)]">{t('clusterManager.noServersInCluster')}</p>
                                    ) : (
                                        serversInCluster.map(server => (
                                            <div key={server.id} className="flex items-center justify-between p-2 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
                                                <span className="text-sm text-[var(--text-primary)] truncate mr-2">{server.name}</span>
                                                {confirmRemoveServer === server.id ? (
                                                    <div className="flex items-center gap-1 shrink-0">
                                                        <button
                                                            onClick={() => handleRemoveServer(server.id)}
                                                            className="px-2 py-0.5 text-xs bg-rose-600 hover:bg-rose-500 text-white rounded transition-colors cursor-pointer"
                                                        >
                                                            {t('common.yes', 'Yes')}
                                                        </button>
                                                        <button
                                                            onClick={() => setConfirmRemoveServer(null)}
                                                            className="px-2 py-0.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                                                        >
                                                            {t('common.no', 'No')}
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <button
                                                        onClick={() => setConfirmRemoveServer(server.id)}
                                                        className="p-1.5 text-[var(--text-muted)] hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors shrink-0 cursor-pointer"
                                                        title={t('clusterManager.removeServer')}
                                                    >
                                                        <Minus className="w-4 h-4" />
                                                    </button>
                                                )}
                                            </div>
                                        ))
                                    )}
                                </div>
                            </div>

                            {/* Available Servers */}
                            <div className="bg-[var(--bg-primary)] border border-[var(--border)] rounded-xl p-4">
                                <h4 className="text-xs font-semibold text-[var(--text-secondary)] mb-3 flex items-center gap-1.5 tabular-nums">
                                    <span className="w-2 h-2 rounded-full bg-[var(--text-muted)]" />
                                    {t('clusterManager.available')} ({serversAvailable.length})
                                </h4>
                                <div className="space-y-2 max-h-[200px] overflow-y-auto">
                                    {serversAvailable.length === 0 ? (
                                        <p className="text-xs text-[var(--text-muted)]">{t('clusterManager.allServersInCluster')}</p>
                                    ) : (
                                        serversAvailable.map(server => (
                                            <div key={server.id} className="flex items-center justify-between p-2 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
                                                <span className="text-sm text-[var(--text-primary)] truncate mr-2">{server.name}</span>
                                                <button
                                                    onClick={() => handleAddServer(server.id)}
                                                    className="p-1.5 text-[var(--text-muted)] hover:text-emerald-400 hover:bg-emerald-500/10 rounded-lg transition-colors shrink-0 cursor-pointer"
                                                    title={t('clusterManager.addServer')}
                                                >
                                                    <Plus className="w-4 h-4" />
                                                </button>
                                            </div>
                                        ))
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Footer */}
                <div className="flex items-center justify-end gap-2.5 p-5 border-t border-[var(--border)] bg-[var(--bg-deep)] shrink-0">
                    <button
                        onClick={onClose}
                        disabled={isSaving}
                        className="px-4 py-2 bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors disabled:opacity-50 cursor-pointer"
                    >
                        {t('common.cancel', 'Cancel')}
                    </button>
                    <button
                        onClick={handleSave}
                        disabled={isSaving || !!pathError}
                        className="px-5 py-2 bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg text-xs font-semibold transition-colors flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                    >
                        {isSaving ? (
                            <>
                                <Loader2 className="w-4 h-4 animate-spin" />
                                {t('common.saving', 'Saving...')}
                            </>
                        ) : (
                            t('common.saveChanges', 'Save Changes')
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
}
