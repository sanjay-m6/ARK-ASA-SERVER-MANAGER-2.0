import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Copy, Settings, Database, X, Server, ArrowRight, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../utils/helpers';
import { Server as ServerType } from '../../types';

interface CloneOptionsModalProps {
    isOpen: boolean;
    onClose: () => void;
    sourceServer: ServerType;
    allServers: ServerType[];
    onCloneServer: () => Promise<void>;
    onTransferSettings: (targetServerId: number) => Promise<void>;
    onExtractData: (targetServerId: number) => Promise<void>;
}

type ActionType = 'clone' | 'transfer' | 'extract' | null;

export default function CloneOptionsModal({
    isOpen,
    onClose,
    sourceServer,
    allServers,
    onCloneServer,
    onTransferSettings,
    onExtractData,
}: CloneOptionsModalProps) {
    const { t } = useTranslation();
    const [selectedAction, setSelectedAction] = useState<ActionType>(null);
    const [targetServerId, setTargetServerId] = useState<number | null>(null);
    const [isLoading, setIsLoading] = useState(false);

    // Filter out the source server from target options
    const targetServers = allServers.filter(s => s.id !== sourceServer.id);

    const handleExecute = async () => {
        setIsLoading(true);
        try {
            if (selectedAction === 'clone') {
                await onCloneServer();
            } else if (selectedAction === 'transfer' && targetServerId) {
                await onTransferSettings(targetServerId);
            } else if (selectedAction === 'extract' && targetServerId) {
                await onExtractData(targetServerId);
            }
            onClose();
        } finally {
            setIsLoading(false);
            setSelectedAction(null);
            setTargetServerId(null);
        }
    };

    const handleClose = () => {
        setSelectedAction(null);
        setTargetServerId(null);
        onClose();
    };

    if (!isOpen) return null;

    const modalContent = (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center z-[100] p-4">
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">
                {/* Header */}
                <div className="flex items-center justify-between p-5 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                    <div className="flex items-center gap-3">
                        <div className="p-2 bg-sky-500/10 border border-sky-500/25 rounded-lg">
                            <Copy className="w-5 h-5 text-sky-400" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h2 className="text-lg font-semibold text-[var(--text-primary)]">{t('cloneOptions.serverActions', 'Server Actions')}</h2>
                            <p className="text-xs text-[var(--text-secondary)]">{t('cloneOptions.source', { defaultValue: 'Source: {{name}}', name: sourceServer.name })}</p>
                        </div>
                    </div>
                    <button
                        onClick={handleClose}
                        aria-label={t('common.close', 'Close')}
                        className="p-2 hover:bg-[var(--surface-hover)] rounded-lg transition-colors cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                        <X className="w-5 h-5" strokeWidth={1.5} />
                    </button>
                </div>

                {/* Action Selection */}
                <div className="p-5 space-y-3">
                    {/* Clone Server */}
                    <button
                        onClick={() => setSelectedAction('clone')}
                        className={cn(
                            "w-full p-4 rounded-xl border text-left transition-colors cursor-pointer",
                            selectedAction === 'clone'
                                ? "bg-sky-500/10 border-sky-500/45"
                                : "bg-[var(--bg-primary)] border-[var(--border)] hover:border-[var(--border-hover)]"
                        )}
                    >
                        <div className="flex items-center gap-4">
                            <div className={cn(
                                "p-2.5 rounded-lg border",
                                selectedAction === 'clone' ? "bg-sky-500/15 border-sky-500/30" : "bg-[var(--surface)] border-[var(--border)]"
                            )}>
                                <Copy className={cn(
                                    "w-5 h-5",
                                    selectedAction === 'clone' ? "text-sky-400" : "text-[var(--text-muted)]"
                                )} strokeWidth={1.5} />
                            </div>
                            <div>
                                <h3 className="font-semibold text-sm text-[var(--text-primary)]">{t('cloneOptions.cloneServer', 'Clone Server')}</h3>
                                <p className="text-xs text-[var(--text-secondary)]">{t('cloneOptions.cloneDesc', 'Create a duplicate of this server with ports offset by +10')}</p>
                            </div>
                        </div>
                    </button>

                    {/* Transfer Settings */}
                    <button
                        onClick={() => setSelectedAction('transfer')}
                        className={cn(
                            "w-full p-4 rounded-xl border text-left transition-colors cursor-pointer",
                            selectedAction === 'transfer'
                                ? "bg-emerald-500/10 border-emerald-500/45"
                                : "bg-[var(--bg-primary)] border-[var(--border)] hover:border-[var(--border-hover)]"
                        )}
                    >
                        <div className="flex items-center gap-4">
                            <div className={cn(
                                "p-2.5 rounded-lg border",
                                selectedAction === 'transfer' ? "bg-emerald-500/15 border-emerald-500/30" : "bg-[var(--surface)] border-[var(--border)]"
                            )}>
                                <Settings className={cn(
                                    "w-5 h-5",
                                    selectedAction === 'transfer' ? "text-emerald-400" : "text-[var(--text-muted)]"
                                )} strokeWidth={1.5} />
                            </div>
                            <div>
                                <h3 className="font-semibold text-sm text-[var(--text-primary)]">{t('cloneOptions.transferSettings', 'Transfer Settings')}</h3>
                                <p className="text-xs text-[var(--text-secondary)]">{t('cloneOptions.transferDesc', 'Copy INI config files to another server')}</p>
                            </div>
                        </div>
                    </button>

                    {/* Extract Data */}
                    <button
                        onClick={() => setSelectedAction('extract')}
                        className={cn(
                            "w-full p-4 rounded-xl border text-left transition-colors cursor-pointer",
                            selectedAction === 'extract'
                                ? "bg-amber-500/10 border-amber-500/45"
                                : "bg-[var(--bg-primary)] border-[var(--border)] hover:border-[var(--border-hover)]"
                        )}
                    >
                        <div className="flex items-center gap-4">
                            <div className={cn(
                                "p-2.5 rounded-lg border",
                                selectedAction === 'extract' ? "bg-amber-500/15 border-amber-500/30" : "bg-[var(--surface)] border-[var(--border)]"
                            )}>
                                <Database className={cn(
                                    "w-5 h-5",
                                    selectedAction === 'extract' ? "text-amber-400" : "text-[var(--text-muted)]"
                                )} strokeWidth={1.5} />
                            </div>
                            <div>
                                <h3 className="font-semibold text-sm text-[var(--text-primary)]">{t('cloneOptions.extractData', 'Extract Save Data')}</h3>
                                <p className="text-xs text-[var(--text-secondary)]">{t('cloneOptions.extractDesc', 'Copy world/player data to another server')}</p>
                            </div>
                        </div>
                    </button>

                    {/* Target Server Selection (for transfer/extract) */}
                    {(selectedAction === 'transfer' || selectedAction === 'extract') && (
                        <div className="mt-4 p-4 bg-[var(--bg-primary)] rounded-xl border border-[var(--border)]">
                            <div className="flex items-center gap-2 mb-3">
                                <ArrowRight className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                <span className="text-xs font-semibold text-[var(--text-secondary)]">{t('cloneOptions.selectTarget', 'Select Target Server')}</span>
                            </div>

                            {targetServers.length === 0 ? (
                                <p className="text-xs text-[var(--text-muted)]">{t('cloneOptions.noOtherServers', 'No other servers available')}</p>
                            ) : (
                                <div className="space-y-2 max-h-40 overflow-y-auto">
                                    {targetServers.map(server => (
                                        <button
                                            key={server.id}
                                            onClick={() => setTargetServerId(server.id)}
                                            className={cn(
                                                "w-full p-3 rounded-lg border text-left transition-colors flex items-center gap-3 cursor-pointer",
                                                targetServerId === server.id
                                                    ? "bg-[var(--surface-active)] border-sky-500/40"
                                                    : "bg-[var(--surface)] border-[var(--border)] hover:bg-[var(--surface-hover)]"
                                            )}
                                        >
                                            <Server className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                            <span className="text-sm text-[var(--text-primary)]">{server.name}</span>
                                            <span className="text-xs text-[var(--text-muted)] ml-auto">{server.config.mapName}</span>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="flex items-center justify-end gap-2.5 p-5 border-t border-[var(--border)] bg-[var(--bg-deep)]">
                    <button
                        onClick={handleClose}
                        className="px-4 py-2 bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors cursor-pointer"
                    >
                        {t('common.cancel', 'Cancel')}
                    </button>
                    <button
                        onClick={handleExecute}
                        disabled={
                            !selectedAction ||
                            isLoading ||
                            ((selectedAction === 'transfer' || selectedAction === 'extract') && !targetServerId)
                        }
                        className={cn(
                            "px-5 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-2 cursor-pointer",
                            "disabled:opacity-50 disabled:cursor-not-allowed",
                            selectedAction === 'clone' && "bg-sky-500 hover:bg-sky-400 text-slate-950",
                            selectedAction === 'transfer' && "bg-emerald-600 hover:bg-emerald-500 text-white",
                            selectedAction === 'extract' && "bg-amber-500 hover:bg-amber-400 text-slate-950",
                            !selectedAction && "bg-[var(--surface-hover)] text-[var(--text-muted)] border border-[var(--border)]"
                        )}
                    >
                        {isLoading ? (
                            <>
                                <Loader2 className="w-4 h-4 animate-spin" />
                                {t('cloneOptions.processing', 'Processing...')}
                            </>
                        ) : (
                            <>
                                {t('cloneOptions.execute', 'Execute')}
                            </>
                        )}
                    </button>
                </div>
            </div>
        </div>
    );

    return createPortal(modalContent, document.body);
}
