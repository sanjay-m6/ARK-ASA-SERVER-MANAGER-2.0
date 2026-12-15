import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { HardDrive, AlertTriangle, X, Check, FolderOpen, FolderInput, Edit3, ArrowRight, Zap, Copy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
    splitInstallPath,
    joinFolderPath,
    sanitizeFolderNameInput,
    validateFolderName,
    arePathsIdentical,
    isCaseOnlyPathChange,
    isSameDriveOrVolume,
} from '../../utils/helpers';

export interface BulkMovePreviewServer {
    id: number;
    name: string;
    currentPath: string;
}

interface MoveServerDialogProps {
    isOpen: boolean;
    onClose: () => void;
    onConfirm: (destinationPath?: string) => void;
    isBulk?: boolean;
    serverCount?: number;
    serverName?: string;
    currentPath?: string;
    targetPath?: string;
    bulkServers?: BulkMovePreviewServer[];
    onBrowseFolder?: () => Promise<string | null | void> | string | null | void;
}

export default function MoveServerDialog({
    isOpen,
    onClose,
    onConfirm,
    isBulk = false,
    serverCount = 0,
    serverName = '',
    currentPath = '',
    targetPath = '',
    bulkServers = [],
    onBrowseFolder,
}: MoveServerDialogProps) {
    const { t } = useTranslation();

    const [baseDirectory, setBaseDirectory] = useState('');
    const [customFolderName, setCustomFolderName] = useState('');
    const wasOpenRef = useRef(false);

    useEffect(() => {
        if (!isOpen) {
            wasOpenRef.current = false;
            return;
        }

        if (!wasOpenRef.current) {
            wasOpenRef.current = true;
            if (isBulk) {
                setBaseDirectory(targetPath || '');
                setCustomFolderName('');
            } else {
                const baseSource = currentPath || targetPath || '';
                const parsed = splitInstallPath(baseSource);
                if (targetPath && currentPath && !arePathsIdentical(targetPath, currentPath)) {
                    const parsedTarget = splitInstallPath(targetPath);
                    setBaseDirectory(parsedTarget.baseDir || targetPath);
                    setCustomFolderName(parsed.folderName || parsedTarget.folderName);
                } else {
                    setBaseDirectory(parsed.baseDir);
                    setCustomFolderName(parsed.folderName);
                }
            }
            return;
        }

        // Subsequent targetPath updates from external Browse callback update ONLY baseDirectory
        if (targetPath) {
            if (isBulk) {
                setBaseDirectory(targetPath);
            } else if (!arePathsIdentical(targetPath, currentPath)) {
                setBaseDirectory(targetPath);
            }
        }
    }, [isOpen, isBulk, currentPath, targetPath]);

    const handleBrowseClick = async () => {
        if (!onBrowseFolder) return;
        const picked = await onBrowseFolder();
        if (typeof picked === 'string' && picked.trim()) {
            setBaseDirectory(picked.trim());
        }
    };

    const computedTargetPath = !isBulk
        ? joinFolderPath(baseDirectory, customFolderName)
        : baseDirectory.trim();

    const folderError = !isBulk ? validateFolderName(customFolderName) : null;
    const isMissingBase = !baseDirectory.trim();
    const isUnchanged = !isBulk && Boolean(currentPath && computedTargetPath && arePathsIdentical(currentPath, computedTargetPath));
    const isCaseOnly = !isBulk && Boolean(currentPath && computedTargetPath && isCaseOnlyPathChange(currentPath, computedTargetPath));
    const isSameDrive = !isBulk && Boolean(currentPath && computedTargetPath && isSameDriveOrVolume(currentPath, computedTargetPath));

    const canConfirm = isBulk
        ? !isMissingBase
        : !isMissingBase && !folderError && Boolean(computedTargetPath) && !isUnchanged;

    const handleConfirm = () => {
        if (!canConfirm) return;
        onConfirm(computedTargetPath);
        onClose();
    };

    return createPortal(
        <AnimatePresence>
            {isOpen && (
                <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
                    {/* Backdrop */}
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.16 }}
                        onClick={onClose}
                        className="fixed inset-0 bg-black/75"
                    />

                    {/* Dialog Container */}
                    <motion.div
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 8 }}
                        transition={{ duration: 0.16 }}
                        className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Header */}
                        <div className="relative flex items-center justify-between p-5 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                            <div className="flex items-center gap-3.5 min-w-0">
                                <div className="w-11 h-11 rounded-xl border border-sky-500/25 bg-sky-500/10 text-sky-400 flex items-center justify-center shrink-0">
                                    <HardDrive className="h-5 w-5" strokeWidth={1.5} />
                                </div>
                                <div className="min-w-0">
                                    <span className="inline-block px-2 py-0.5 rounded-md text-xs font-medium border mb-1 bg-sky-500/10 border-sky-500/25 text-sky-400">
                                        {t('serverManager.move.storageMigration', 'Storage Migration')}
                                    </span>
                                    <h2 className="text-lg font-semibold text-[var(--text-primary)] tracking-tight truncate">
                                        {isBulk
                                            ? t('serverManager.move.dialogTitleBulk', 'Move Multiple Servers')
                                            : t('serverManager.move.dialogTitle', 'Move / Rename Server Folder')}
                                    </h2>
                                </div>
                            </div>
                            <button
                                onClick={onClose}
                                aria-label={t('common.close', 'Close')}
                                className="w-8 h-8 rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors cursor-pointer shrink-0 ml-2"
                            >
                                <X className="h-4 w-4" strokeWidth={1.5} />
                            </button>
                        </div>

                        {/* Content */}
                        <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
                            <div className="bg-[var(--bg-primary)] rounded-xl border border-[var(--border)] p-4 text-[var(--text-secondary)] text-xs leading-relaxed">
                                {isBulk
                                    ? t('serverManager.move.dialogDescBulk', {
                                          count: serverCount,
                                          defaultValue: `Choose a base directory to relocate ${serverCount} selected servers. Each server keeps its own folder name.`,
                                      })
                                    : t('serverManager.move.dialogDesc', {
                                          name: serverName,
                                          defaultValue: `Rename the server folder or choose a new base directory for "${serverName}".`,
                                      })}
                            </div>

                            {/* Single-Server Path and Folder Name Details */}
                            {!isBulk && (
                                <div className="p-4 bg-[var(--bg-primary)] rounded-xl border border-[var(--border)] space-y-3.5">
                                    {currentPath && (
                                        <div className="space-y-1">
                                            <span className="text-xs font-medium text-[var(--text-secondary)] block">
                                                {t('serverManager.move.currentLocation', 'Current Folder Path')}
                                            </span>
                                            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[var(--text-primary)] font-mono text-xs break-all select-all">
                                                <FolderOpen className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                                <span className="truncate" title={currentPath}>{currentPath}</span>
                                            </div>
                                        </div>
                                    )}

                                    {/* Base Directory + Browse Button */}
                                    <div className="space-y-1.5">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-1.5">
                                                <FolderInput className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                                                <span>{t('serverManager.move.baseDirectory', 'Base Directory')}</span>
                                            </label>
                                            {onBrowseFolder && (
                                                <button
                                                    type="button"
                                                    onClick={handleBrowseClick}
                                                    className="text-xs text-sky-400 hover:text-sky-300 font-medium flex items-center gap-1 hover:underline cursor-pointer"
                                                >
                                                    <FolderInput className="w-3.5 h-3.5" />
                                                    <span>{t('common.browse', 'Browse Folder...')}</span>
                                                </button>
                                            )}
                                        </div>
                                        <input
                                            type="text"
                                            value={baseDirectory}
                                            onChange={(e) => setBaseDirectory(e.target.value)}
                                            placeholder={'e.g. E:\\Steam\\ASA\\Servers'}
                                            className="w-full px-3 py-2 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-[var(--text-primary)] font-mono text-xs focus:outline-none focus:border-sky-500"
                                        />
                                    </div>

                                    {/* Editable Destination Folder Name */}
                                    <div className="space-y-1.5">
                                        <label className="text-xs font-medium text-sky-400 flex items-center gap-1.5">
                                            <Edit3 className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                                            <span>{t('serverManager.move.targetFolderName', 'Server Folder Name')}</span>
                                        </label>

                                        <input
                                            type="text"
                                            value={customFolderName}
                                            onChange={(e) => setCustomFolderName(sanitizeFolderNameInput(e.target.value))}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter' && canConfirm) handleConfirm();
                                            }}
                                            placeholder="e.g. TheIsland, server1..."
                                            autoFocus
                                            className={`w-full px-3 py-2 bg-[var(--input-background)] border rounded-lg text-[var(--text-primary)] font-mono text-xs focus:outline-none ${
                                                folderError
                                                    ? 'border-rose-500/60 focus:border-rose-400'
                                                    : 'border-[var(--input-border)] focus:border-sky-500'
                                            }`}
                                        />

                                        {folderError && (
                                            <p className="text-xs text-rose-400 font-medium">{folderError}</p>
                                        )}
                                        {!folderError && isMissingBase && (
                                            <p className="text-xs text-rose-400 font-medium">
                                                {t('serverManager.move.baseRequired', 'Base directory cannot be empty.')}
                                            </p>
                                        )}
                                    </div>

                                    {/* Resulting Destination Preview + Mode Badge */}
                                    <div className="pt-1 space-y-2">
                                        <div className="flex items-start gap-1.5 text-xs text-[var(--text-secondary)]">
                                            <ArrowRight className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                                            <div className="min-w-0">
                                                <span className="text-[var(--text-muted)] block text-xs font-medium">
                                                    {t('serverManager.move.newLocation', 'New Path Preview')}:
                                                </span>
                                                <span className="font-mono text-emerald-400 break-all select-all font-semibold">
                                                    {computedTargetPath || '—'}
                                                </span>
                                            </div>
                                        </div>

                                        {!folderError && !isMissingBase && (
                                            <div className="text-xs">
                                                {isUnchanged ? (
                                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[var(--text-muted)]">
                                                        {t('serverManager.move.unchangedHint', 'Destination matches current path — edit the folder name or base directory.')}
                                                    </span>
                                                ) : isCaseOnly ? (
                                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-500/10 border border-sky-500/25 text-sky-300">
                                                        <Zap className="w-3.5 h-3.5" />
                                                        {t('serverManager.move.caseRenameHint', 'Instant case-only rename on same drive')}
                                                    </span>
                                                ) : isSameDrive ? (
                                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-300">
                                                        <Zap className="w-3.5 h-3.5" />
                                                        {t('serverManager.move.instantRenameHint', 'Instant move / rename on same drive (no file copying)')}
                                                    </span>
                                                ) : (
                                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-300">
                                                        <Copy className="w-3.5 h-3.5" />
                                                        {t('serverManager.move.crossDriveHint', 'Cross-drive copy & verify move (requires free space on target drive)')}
                                                    </span>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}

                            {/* Bulk Destination Directory + Server Preview */}
                            {isBulk && (
                                <div className="p-4 bg-[var(--bg-primary)] rounded-xl border border-[var(--border)] space-y-3">
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs font-medium text-sky-400 block">
                                            {t('serverManager.move.destinationDirectory', 'Destination Directory')}
                                        </span>
                                        {onBrowseFolder && (
                                            <button
                                                type="button"
                                                onClick={handleBrowseClick}
                                                className="text-xs text-sky-400 hover:text-sky-300 font-medium flex items-center gap-1 hover:underline cursor-pointer"
                                            >
                                                <FolderInput className="w-3.5 h-3.5" />
                                                <span>{t('common.browse', 'Browse...')}</span>
                                            </button>
                                        )}
                                    </div>
                                    <input
                                        type="text"
                                        value={baseDirectory}
                                        onChange={(e) => setBaseDirectory(e.target.value)}
                                        placeholder={'e.g. D:\\ARK_Servers'}
                                        className="w-full px-3 py-2 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-emerald-400 font-mono text-xs focus:outline-none focus:border-sky-500"
                                    />

                                    {bulkServers.length > 0 && baseDirectory.trim() && (
                                        <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                                            <span className="text-xs font-medium text-[var(--text-secondary)] block">
                                                {t('serverManager.move.bulkPreview', 'Target Paths')}
                                            </span>
                                            {bulkServers.map((srv) => {
                                                const parsed = splitInstallPath(srv.currentPath);
                                                const folder = parsed.folderName || sanitizeFolderNameInput(srv.name) || `server_${srv.id}`;
                                                const dest = joinFolderPath(baseDirectory, folder);
                                                return (
                                                    <div key={srv.id} className="text-xs bg-[var(--surface)] rounded-lg px-2.5 py-1.5 border border-[var(--border)] flex flex-col">
                                                        <span className="text-[var(--text-primary)] font-medium truncate">{srv.name}</span>
                                                        <span className="font-mono text-emerald-400 truncate" title={dest}>{dest}</span>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            )}

                            <div className="flex items-start gap-3 rounded-xl border border-amber-500/25 bg-amber-500/10 p-4">
                                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" strokeWidth={1.5} />
                                <div className="text-xs text-amber-200/90 leading-relaxed">
                                    <p className="font-semibold text-amber-300 mb-0.5">
                                        {t('serverManager.move.warningTitle', 'Safe Migration')}
                                    </p>
                                    <p>
                                        {t(
                                            'serverManager.move.warningDesc',
                                            'Renaming on the same drive is instant. Across different drives, files will be copied safely. Please ensure the server remains stopped during this process.'
                                        )}
                                    </p>
                                </div>
                            </div>
                        </div>

                        {/* Footer */}
                        <div className="flex items-center justify-end gap-2.5 p-5 border-t border-[var(--border)] bg-[var(--bg-deep)]">
                            <button
                                onClick={onClose}
                                className="px-4 py-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] font-medium text-xs transition-colors cursor-pointer"
                            >
                                {t('common.cancel', 'Cancel')}
                            </button>
                            <button
                                onClick={handleConfirm}
                                disabled={!canConfirm}
                                className="px-5 py-2 rounded-lg font-semibold text-xs transition-colors flex items-center gap-2 text-slate-950 bg-sky-500 hover:bg-sky-400 cursor-pointer disabled:opacity-50 disabled:pointer-events-none"
                            >
                                <Check className="h-4 w-4" strokeWidth={1.5} />
                                <span>{t('serverManager.move.confirmMove', 'Confirm Move / Rename')}</span>
                            </button>
                        </div>
                    </motion.div>
                </div>
            )}
        </AnimatePresence>,
        document.body
    );
}
