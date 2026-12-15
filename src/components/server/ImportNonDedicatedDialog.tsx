import { useState } from 'react';
import { createPortal } from 'react-dom';
import { X, FolderOpen, Save, Loader2, CheckCircle, AlertCircle, FileUp, Info } from 'lucide-react';
import type { Server } from '../../types';
import { importNonDedicatedSave, selectFolder, selectFile } from '../../utils/tauri';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import ServerSelect from '../ui/ServerSelect';

interface Props {
    onClose: () => void;
    servers: Server[];
}

export default function ImportNonDedicatedDialog({ onClose, servers }: Props) {
    const { t } = useTranslation();
    const [selectedServerId, setSelectedServerId] = useState<number | string>('');
    const [sourcePath, setSourcePath] = useState('');
    const [importType, setImportType] = useState<'file' | 'folder'>('file');
    const [isImporting, setIsImporting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const handleSelectFile = async () => {
        try {
            const path = await selectFile(t('dialogs.importSave.selectFile'), ['ark']);

            if (path) {
                setSourcePath(path);
                setImportType('file');
                setError(null);
            }
        } catch (error) {
            console.error('Failed to select file:', error);
        }
    };

    const handleSelectFolder = async () => {
        try {
            const folder = await selectFolder(t('dialogs.importSave.selectFolder'));
            if (folder) {
                setSourcePath(folder);
                setImportType('folder');
                setError(null);
            }
        } catch (err) {
            console.error('Failed to select folder:', err);
        }
    };

    const handleImport = async () => {
        if (!selectedServerId || !sourcePath) {
            setError(t('dialogs.importSave.error')); // Using generic error or specific? Use generic for now or check keys
            // Actually keys have "Please select a target server..."?
            // "error": "Failed to import save data"
            // Let's check en.json content again if needed.
            // "Please select a target server and a source file/folder" -> I think I didn't add this specific validation error key?
            // "error": "Failed to import save data" is for the catch block.
            // I should use a generic error or add a key.
            // Let's check my en.json update.
            // I didn't add "Please select a target server..." key.
            // I will use "error" key for now, or just hardcode it? No, internationalization.
            // I will assume I can use a generic validation error or just use the error key for simple validation for now, or better, add a specific key if I can.
            // But I cannot easily edit en.json inside this tool call.
            // I'll use "dialogs.importSave.error" which says "Failed to import save data".
            // Ideally it should be "Please select..."
            // I'll stick to "dialogs.importSave.error" for the catch block.
            // For validation, I'll use "dialogs.importSave.error" as well for now or leave it hardcoded if strict?
            // No, strictly no hardcoded.
            // I'll allow myself to use "dialogs.importSave.error" here too as a fallback, or better:
            // "dialogs.importSave.validationError" <- I didn't create this.
            // I'll use `t('common.error')` + ": Please select..." if I have to? No.
            // I'll use "dialogs.importSave.error". It's a bit vague ("Failed to import...") but acceptable.
            // Wait, I can add keys to en.json later if I missed one.
            // Let's use `t('dialogs.importSave.error')` for the alert.
            setError(t('dialogs.importSave.error'));
            return;
        }

        setIsImporting(true);
        setError(null);

        try {
            await importNonDedicatedSave(Number(selectedServerId), sourcePath, importType);
            toast.success(t('dialogs.importSave.success'));
            onClose();
        } catch (err) {
            setError(String(err));
            toast.error(t('dialogs.importSave.error'));
        } finally {
            setIsImporting(false);
        }
    };

    const dialogContent = (
        <div
            className="fixed inset-0 bg-black/75 flex items-center justify-center z-[100] p-4"
            onClick={(e) => e.target === e.currentTarget && !isImporting && onClose()}
        >
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl">
                {/* Header */}
                <div className="relative p-5 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                    <div className="flex items-center gap-3.5">
                        <div className="w-11 h-11 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center">
                            <Save className="w-5 h-5 text-amber-400" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h2 className="text-lg font-semibold text-[var(--text-primary)]">{t('dialogs.importSave.title')}</h2>
                            <p className="text-xs text-[var(--text-secondary)]">{t('dialogs.importSave.subtitle')}</p>
                        </div>
                    </div>
                    {!isImporting && (
                        <button
                            onClick={onClose}
                            aria-label={t('common.close', 'Close')}
                            className="absolute top-4 right-4 p-2 hover:bg-[var(--surface-hover)] rounded-lg transition-colors cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        >
                            <X className="w-5 h-5" strokeWidth={1.5} />
                        </button>
                    )}
                </div>

                {/* Content */}
                <div className="p-6 space-y-5">

                    {/* Target Server Selection */}
                    <div>
                        <label className="text-xs font-medium text-[var(--text-secondary)] mb-2 block">
                            {t('dialogs.importSave.targetLabel')}
                        </label>
                        <ServerSelect
                            value={selectedServerId ? Number(selectedServerId) : null}
                            onChange={(id) => setSelectedServerId(id === null ? '' : id)}
                            servers={servers}
                            accentColor="amber"
                            className="w-full"
                        />
                        {servers.length === 0 && (
                            <p className="text-xs text-rose-400 mt-2">{t('dialogs.importSave.noServers')}</p>
                        )}
                    </div>

                    {/* Source Selection */}
                    <div>
                        <label className="text-xs font-medium text-[var(--text-secondary)] mb-2 block">
                            {t('dialogs.importSave.sourceLabel')}
                        </label>
                        <div className="flex flex-col gap-3">
                            <div className="flex gap-2">
                                <button
                                    onClick={handleSelectFile}
                                    disabled={isImporting}
                                    className={`flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-xl border transition-colors text-xs font-medium cursor-pointer ${importType === 'file' && sourcePath
                                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                                        : 'bg-[var(--bg-primary)] hover:bg-[var(--surface-hover)] border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                        }`}
                                >
                                    <FileUp className="w-4 h-4" strokeWidth={1.5} />
                                    <span>{t('dialogs.importSave.selectFile')}</span>
                                </button>
                                <button
                                    onClick={handleSelectFolder}
                                    disabled={isImporting}
                                    className={`flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-xl border transition-colors text-xs font-medium cursor-pointer ${importType === 'folder' && sourcePath
                                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                                        : 'bg-[var(--bg-primary)] hover:bg-[var(--surface-hover)] border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                        }`}
                                >
                                    <FolderOpen className="w-4 h-4" strokeWidth={1.5} />
                                    <span>{t('dialogs.importSave.selectFolder')}</span>
                                </button>
                            </div>

                            {sourcePath && (
                                <div className="px-3.5 py-2 bg-[var(--bg-primary)] rounded-lg border border-[var(--border)] text-xs font-mono text-[var(--text-secondary)] break-all">
                                    {sourcePath}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Warning / Info */}
                    <div className="flex items-start gap-3 p-4 bg-amber-500/10 border border-amber-500/25 rounded-xl">
                        <Info className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                        <div className="text-xs text-amber-200/85">
                            <p className="font-semibold text-amber-300 mb-1">{t('dialogs.importSave.importantNote')}</p>
                            <p className="mb-2">{t('dialogs.importSave.backupWarning')}</p>
                            <ul className="list-disc list-inside text-xs space-y-0.5 opacity-90">
                                <li><strong>{t('dialogs.importSave.fileImportDesc').split(':')[0]}:</strong>{t('dialogs.importSave.fileImportDesc').split(':')[1]}</li>
                                <li><strong>{t('dialogs.importSave.folderImportDesc').split(':')[0]}:</strong>{t('dialogs.importSave.folderImportDesc').split(':')[1]}</li>
                            </ul>
                        </div>
                    </div>

                    {/* Error Message */}
                    {error && (
                        <div className="flex items-start gap-3 p-3.5 bg-rose-500/10 border border-rose-500/25 rounded-xl">
                            <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                            <p className="text-xs text-rose-300">{error}</p>
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="p-5 border-t border-[var(--border)] bg-[var(--bg-deep)] flex gap-2.5">
                    <button
                        onClick={onClose}
                        disabled={isImporting}
                        className="flex-1 px-4 py-2.5 bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] disabled:opacity-50 text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg transition-colors text-xs font-medium cursor-pointer"
                    >
                        {t('common.cancel')}
                    </button>
                    <button
                        onClick={handleImport}
                        disabled={isImporting || !sourcePath || !selectedServerId}
                        className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors text-xs font-semibold cursor-pointer"
                    >
                        {isImporting ? (
                            <>
                                <Loader2 className="w-4 h-4 animate-spin" />
                                {t('dialogs.importServer.importing')}
                            </>
                        ) : (
                            <>
                                <CheckCircle className="w-4 h-4" strokeWidth={1.5} />
                                {t('dialogs.importSave.startImport')}
                            </>
                        )}
                    </button>
                </div>
            </div>
        </div>
    );

    return createPortal(dialogContent, document.body);
}
