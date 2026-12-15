import { useMemo } from 'react';
import { createPortal } from 'react-dom';
import { X, AlertTriangle, ShieldAlert, Wand2, Server } from 'lucide-react';
import { cn } from '../../utils/helpers';
import { useTranslation } from 'react-i18next';
import { ConflictCheckResult } from '../../utils/tauri';
import { allocateNextAvailablePorts, ServerPortConfig, MinimalServerProfile } from '../../utils/portAllocator';

interface PortConflictModalProps {
    isOpen: boolean;
    onClose: () => void;
    onConfirm: () => void;
    onAutoFix?: (newPorts: ServerPortConfig) => void;
    result: ConflictCheckResult | null;
    existingServers?: MinimalServerProfile[];
    currentServerId?: number;
}

export default function PortConflictModal({
    isOpen,
    onClose,
    onConfirm,
    onAutoFix,
    result,
    existingServers = [],
    currentServerId,
}: PortConflictModalProps) {
    const { t } = useTranslation();

    // Calculate recommended next available ports for auto-fix
    const suggestedPorts = useMemo(() => {
        if (!isOpen) return null;
        return allocateNextAvailablePorts(existingServers, {
            excludeServerId: currentServerId,
        });
    }, [isOpen, existingServers, currentServerId]);

    if (!isOpen || !result) return null;

    const isHardConflict = result.has_active_conflicts;

    const handleAutoFixClick = () => {
        if (onAutoFix && suggestedPorts) {
            onAutoFix(suggestedPorts);
            onClose();
        }
    };

    const modalContent = (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center z-[100] p-4">
            <div className={cn(
                "bg-[var(--surface)] border rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden",
                isHardConflict ? "border-rose-500/40" : "border-amber-500/40"
            )}>
                {/* Header */}
                <div className="flex items-center justify-between p-5 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                    <div className="flex items-center gap-3">
                        <div className={cn(
                            "p-2.5 rounded-xl border",
                            isHardConflict 
                                ? "bg-rose-500/10 border-rose-500/25 text-rose-400" 
                                : "bg-amber-500/10 border-amber-500/25 text-amber-400"
                        )}>
                            {isHardConflict ? (
                                <ShieldAlert className="w-5 h-5" strokeWidth={1.5} />
                            ) : (
                                <AlertTriangle className="w-5 h-5" strokeWidth={1.5} />
                            )}
                        </div>
                        <div>
                            <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                                {isHardConflict 
                                    ? t('serverManager.conflicts.hardTitle', 'Critical Port Conflict') 
                                    : t('serverManager.conflicts.softTitle', 'Port Conflict Warning')}
                            </h2>
                            <p className="text-xs text-[var(--text-secondary)] font-medium mt-0.5 tabular-nums">
                                {result.conflicts.length} conflicting port{result.conflicts.length > 1 ? 's' : ''} detected
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        aria-label={t('common.close', 'Close')}
                        className="p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-lg transition-colors cursor-pointer"
                    >
                        <X className="w-5 h-5" strokeWidth={1.5} />
                    </button>
                </div>

                {/* Content */}
                <div className="p-6 space-y-5">
                    <p className="text-[var(--text-secondary)] leading-relaxed text-sm">
                        {isHardConflict 
                            ? t('serverManager.conflicts.hardMessage', 'One or more configured ports are currently active in another server or process. Reassign ports automatically to resolve.')
                            : t('serverManager.conflicts.softMessage', 'One or more ports are configured on offline server profiles. You can reassign free ports or start anyway.')
                        }
                    </p>

                    {/* Detected Conflicts List */}
                    <div className="bg-[var(--bg-primary)] rounded-xl border border-[var(--border)] overflow-hidden">
                        <div className="px-4 py-2.5 bg-[var(--bg-deep)] border-b border-[var(--border)] flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
                            <span>{t('serverManager.conflicts.detectedConflicts', 'Detected Conflicts')}</span>
                            <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">{t('serverManager.conflicts.total', { defaultValue: '{{count}} Total', count: result.conflicts.length })}</span>
                        </div>
                        <div className="divide-y divide-[var(--border)] max-h-40 overflow-y-auto">
                            {result.conflicts.map((conflict, idx) => (
                                <div key={idx} className="p-3.5 flex items-center justify-between gap-3 hover:bg-[var(--surface-hover)]/40 transition-colors">
                                    <div className="flex items-center gap-3">
                                        <div className="w-8 h-8 rounded-lg bg-[var(--surface)] flex items-center justify-center shrink-0 border border-[var(--border)]">
                                            <Server className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                        </div>
                                        <div>
                                            <div className="font-semibold text-xs text-[var(--text-primary)] tabular-nums">
                                                {t('serverManager.conflicts.portLabel', { defaultValue: '{{type}} Port', type: conflict.port_type })} <span className="font-mono text-sky-400">({conflict.port_number})</span>
                                            </div>
                                            <div className="text-xs text-[var(--text-secondary)] mt-0.5">
                                                {conflict.conflicting_server_name 
                                                    ? `${t('serverManager.conflicts.usedBy', 'Used by:')} ${conflict.conflicting_server_name}`
                                                    : t('serverManager.conflicts.unknownProcess', 'Used by unknown external process')}
                                            </div>
                                        </div>
                                    </div>
                                    {conflict.is_running ? (
                                        <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-rose-500/10 text-rose-400 border border-rose-500/25 shrink-0">
                                            {t('common.status.online', 'Online')}
                                        </span>
                                    ) : (
                                        <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-[var(--surface)] text-[var(--text-muted)] border border-[var(--border)] shrink-0">
                                            {t('common.status.offline', 'Offline')}
                                        </span>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Auto-Fix Available Allocation Preview */}
                    {onAutoFix && suggestedPorts && (
                        <div className="bg-sky-500/10 border border-sky-500/25 rounded-xl p-4 space-y-2.5">
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2 text-xs font-semibold text-sky-400">
                                    <Wand2 className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                                    <span>{t('serverManager.conflicts.recommended', 'Recommended Auto-Port Allocation')}</span>
                                </div>
                                <span className="px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-300 text-xs font-medium border border-sky-500/25">
                                    {t('serverManager.conflicts.conflictFree', 'Conflict-Free')}
                                </span>
                            </div>

                            <div className="grid grid-cols-3 gap-2 pt-1 tabular-nums">
                                <div className="bg-[var(--surface)] p-2 rounded-lg border border-sky-500/20 text-center">
                                    <div className="text-xs font-medium text-[var(--text-muted)]">{t('serverManager.conflicts.game', 'Game')}</div>
                                    <div className="text-xs font-semibold font-mono text-emerald-400">{suggestedPorts.gamePort}</div>
                                </div>
                                <div className="bg-[var(--surface)] p-2 rounded-lg border border-sky-500/20 text-center">
                                    <div className="text-xs font-medium text-[var(--text-muted)]">{t('serverManager.conflicts.query', 'Query')}</div>
                                    <div className="text-xs font-semibold font-mono text-sky-400">{suggestedPorts.queryPort}</div>
                                </div>
                                <div className="bg-[var(--surface)] p-2 rounded-lg border border-sky-500/20 text-center">
                                    <div className="text-xs font-medium text-[var(--text-muted)]">RCON</div>
                                    <div className="text-xs font-semibold font-mono text-amber-400">{suggestedPorts.rconPort}</div>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {/* Footer Actions */}
                <div className="flex flex-col sm:flex-row items-center justify-end gap-2.5 p-5 border-t border-[var(--border)] bg-[var(--bg-deep)]">
                    <button
                        onClick={onClose}
                        className="w-full sm:w-auto px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] rounded-lg transition-colors cursor-pointer"
                    >
                        {t('dialogs.confirm.cancel', 'Cancel')}
                    </button>

                    <button
                        onClick={() => {
                            onConfirm();
                            onClose();
                        }}
                        className="w-full sm:w-auto px-4 py-2 text-xs font-medium text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/25 rounded-lg transition-colors cursor-pointer"
                    >
                        {t('serverManager.conflicts.startAnyway', 'Start Anyway')}
                    </button>

                    {onAutoFix && suggestedPorts && (
                        <button
                            onClick={handleAutoFixClick}
                            className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2 bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                        >
                            <Wand2 className="w-4 h-4" strokeWidth={1.5} />
                            <span>{t('serverManager.conflicts.autoFixStart', 'Auto-Fix Ports & Start')}</span>
                        </button>
                    )}
                </div>
            </div>
        </div>
    );

    return createPortal(modalContent, document.body);
}
