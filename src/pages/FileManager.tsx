import { invoke } from '@tauri-apps/api/core';
import {
    ArrowLeft,
    ArrowRight,
    ArrowUp,
    Edit2,
    ExternalLink,
    File,
    FileText,
    Folder,
    HardDrive,
    LayoutGrid,
    List as ListIcon,
    Monitor,
    Plus,
    RefreshCw,
    Save,
    Search,
    Trash2,
    X
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { getDefaultServerDir, isWindowsOS } from '../platform/platform';
import { useServerStore } from '../stores/serverStore';
import { cn } from '../utils/helpers';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';

interface FileEntry {
    name: string;
    path: string;
    is_dir: boolean;
    size: number;
    last_modified: number;
}

interface DiskEntry {
    name: string;
    mount_point: string;
    total_space: number;
    available_space: number;
}

const formatSize = (bytes: number) => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
};

const formatDate = (timestamp: number) => {
    return new Date(timestamp * 1000).toLocaleString();
};

export default function FileManager() {
    const { t } = useTranslation();
    const [currentPath, setCurrentPath] = useState<string>(isWindowsOS() ? 'C:/' : '/');
    const [history, setHistory] = useState<string[]>([isWindowsOS() ? 'C:/' : '/']);
    const [historyIndex, setHistoryIndex] = useState(0);

    const [files, setFiles] = useState<FileEntry[]>([]);
    const [drives, setDrives] = useState<DiskEntry[]>([]);
    const [selectedFile, setSelectedFile] = useState<FileEntry | null>(null);
    const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

    const [isEditorOpen, setIsEditorOpen] = useState(false);
    const [editorContent, setEditorContent] = useState('');
    const [editorFile, setEditorFile] = useState<FileEntry | null>(null);

    const [isRenameOpen, setIsRenameOpen] = useState(false);
    const [newName, setNewName] = useState('');
    const [isCreateFolderOpen, setIsCreateFolderOpen] = useState(false);
    const [newFolderName, setNewFolderName] = useState('');
    const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState('');

    const loadDrives = async () => {
        try {
            const disks = await invoke<DiskEntry[]>('get_disks');
            setDrives(disks);
        } catch (err) {
            console.error('Failed to load drives:', err);
        }
    };

    const loadDirectory = useCallback(async (path: string, addToHistory = true) => {
        try {
            setLoading(true);
            setError(null);

            const entries = await invoke<FileEntry[]>('read_directory', { path });
            setFiles(entries);
            setCurrentPath(path);
            setSelectedFile(null);

            if (addToHistory) {
                const newHistory = history.slice(0, historyIndex + 1);
                newHistory.push(path);
                setHistory(newHistory);
                setHistoryIndex(newHistory.length - 1);
            }
        } catch (err) {
            setError(String(err));
            toast.error(t('fileManager.loadDirFailed', { defaultValue: 'Failed to load directory: {{error}}', error: String(err) }));
        } finally {
            setLoading(false);
        }
    }, [history, historyIndex, t]);

    const activeServer = useServerStore(state => state.activeServer);

    useEffect(() => {
        loadDrives();
        if (activeServer?.installPath) {
            loadDirectory(activeServer.installPath, false);
        } else {
            loadDirectory(isWindowsOS() ? 'C:/' : '/', false);
        }
    }, [activeServer?.id]);

    const handleNavigate = (path: string) => {
        if (path === currentPath) return;
        loadDirectory(path);
    };

    const handleBack = () => {
        if (historyIndex > 0) {
            const newIndex = historyIndex - 1;
            setHistoryIndex(newIndex);
            loadDirectory(history[newIndex], false);
        }
    };

    const handleForward = () => {
        if (historyIndex < history.length - 1) {
            const newIndex = historyIndex + 1;
            setHistoryIndex(newIndex);
            loadDirectory(history[newIndex], false);
        }
    };

    const handleUp = async () => {
        try {
            const parent = await invoke<string>('get_parent_directory', { path: currentPath });
            if (parent !== currentPath) {
                handleNavigate(parent);
            }
        } catch (err) {
            console.error(err);
        }
    };

    const openFile = async (file: FileEntry) => {
        if (file.is_dir) {
            handleNavigate(file.path);
        } else {
            try {
                setLoading(true);
                const content = await invoke<string>('read_file_content', { path: file.path });
                setEditorContent(content);
                setEditorFile(file);
                setIsEditorOpen(true);
            } catch (err) {
                toast.error(t('fileManager.readFailed', { defaultValue: 'Failed to read file: {{error}}', error: String(err) }));
            } finally {
                setLoading(false);
            }
        }
    };

    const saveFile = async () => {
        if (!editorFile) return;
        try {
            setSaving(true);
            await invoke('write_file_content', {
                path: editorFile.path,
                content: editorContent
            });
            toast.success(t('fileManager.fileSavedSuccess', 'File saved'));
        } catch (err) {
            toast.error(t('fileManager.saveFailed', { defaultValue: 'Failed to save file: {{error}}', error: String(err) }));
        } finally {
            setSaving(false);
        }
    };

    const createFolder = async () => {
        if (!newFolderName) return;
        try {
            const separator = currentPath.endsWith('/') || currentPath.endsWith('\\') ? '' : '/';
            const path = `${currentPath}${separator}${newFolderName}`;

            await invoke('create_directory', { path });
            toast.success(t('fileManager.folderCreated', 'Folder created'));
            setIsCreateFolderOpen(false);
            setNewFolderName('');
            loadDirectory(currentPath, false);
        } catch (err) {
            toast.error(t('fileManager.createFolderFailed', { defaultValue: 'Failed to create folder: {{error}}', error: String(err) }));
        }
    };

    const renameItem = async () => {
        if (!selectedFile || !newName) return;
        try {
            const parent = await invoke<string>('get_parent_directory', { path: selectedFile.path });
            const separator = parent.endsWith('/') || parent.endsWith('\\') ? '' : '/';
            const newPath = `${parent}${separator}${newName}`;

            await invoke('rename_item', { oldPath: selectedFile.path, newPath });
            toast.success(t('fileManager.itemRenamed', 'Item renamed'));
            setIsRenameOpen(false);
            setNewName('');
            loadDirectory(currentPath, false);
        } catch (err) {
            toast.error(t('fileManager.renameFailed', { defaultValue: 'Failed to rename: {{error}}', error: String(err) }));
        }
    };

    const performDeleteItem = async () => {
        if (!selectedFile) return;
        try {
            await invoke('delete_item', { path: selectedFile.path });
            toast.success(t('fileManager.itemDeleted', 'Item deleted'));
            loadDirectory(currentPath, false);
            setSelectedFile(null);
        } catch (err) {
            toast.error(t('fileManager.deleteFailed', { defaultValue: 'Failed to delete: {{error}}', error: String(err) }));
        }
    };

    const openInExplorer = async () => {
        try {
            await invoke('open_in_explorer', { path: currentPath });
        } catch (err) {
            toast.error(t('fileManager.openExplorerFailed', { defaultValue: 'Failed to open explorer: {{error}}', error: String(err) }));
        }
    };

    const filteredFiles = files.filter(f => f.name.toLowerCase().includes(searchQuery.toLowerCase()));

    return (
        <div className="h-full flex flex-col overflow-hidden bg-[var(--bg-primary)] rounded-xl border border-[var(--border)]">
            {/* Top Bar */}
            <div className="flex items-center gap-2 p-2.5 bg-[var(--surface)] border-b border-[var(--border)]">
                <div className="flex items-center gap-1">
                    <button type="button" onClick={handleBack} disabled={historyIndex === 0} title={t('fileManager.back', 'Back')} aria-label={t('fileManager.back', 'Back')} className="p-1.5 rounded-md hover:bg-[var(--surface-hover)] disabled:opacity-30 cursor-pointer">
                        <ArrowLeft className="w-4 h-4 text-[var(--text-secondary)]" strokeWidth={1.5} />
                    </button>
                    <button type="button" onClick={handleForward} disabled={historyIndex === history.length - 1} title={t('fileManager.forward', 'Forward')} aria-label={t('fileManager.forward', 'Forward')} className="p-1.5 rounded-md hover:bg-[var(--surface-hover)] disabled:opacity-30 cursor-pointer">
                        <ArrowRight className="w-4 h-4 text-[var(--text-secondary)]" strokeWidth={1.5} />
                    </button>
                    <button type="button" onClick={handleUp} title={t('fileManager.parentFolder', 'Parent folder')} aria-label={t('fileManager.parentFolder', 'Parent folder')} className="p-1.5 rounded-md hover:bg-[var(--surface-hover)] cursor-pointer">
                        <ArrowUp className="w-4 h-4 text-[var(--text-secondary)]" strokeWidth={1.5} />
                    </button>
                </div>

                {/* Address Bar */}
                <div className="flex-1 flex items-center bg-[var(--bg-deep)] border border-[var(--border)] rounded-md px-3 h-8 gap-2">
                    <Monitor className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                    <input
                        value={currentPath}
                        onChange={(e) => setCurrentPath(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && loadDirectory(currentPath)}
                        className="flex-1 bg-transparent border-none outline-none text-xs text-[var(--text-primary)] font-mono"
                    />
                    <button type="button" onClick={() => loadDirectory(currentPath, false)} title={t('fileManager.refreshFiles', 'Refresh')} aria-label={t('fileManager.refreshFiles', 'Refresh')} className="p-1 hover:bg-[var(--surface-hover)] rounded cursor-pointer">
                        <RefreshCw className={cn('w-3.5 h-3.5 text-[var(--text-secondary)]', loading && 'animate-spin')} strokeWidth={1.5} />
                    </button>
                </div>

                {/* Search */}
                <div className="w-56 flex items-center bg-[var(--bg-deep)] border border-[var(--border)] rounded-md px-3 h-8">
                    <Search className="w-3.5 h-3.5 text-[var(--text-muted)] mr-2" strokeWidth={1.5} />
                    <input
                        placeholder={t('fileManager.searchPlaceholder', 'Filter...')}
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="flex-1 bg-transparent border-none outline-none text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)]"
                    />
                </div>

                {/* Actions */}
                <div className="flex items-center gap-1 border-l border-[var(--border)] pl-2">
                    <button type="button" title={t('fileManager.newFolder', 'New folder')} onClick={() => setIsCreateFolderOpen(true)} className="p-1.5 rounded-md hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer">
                        <Plus className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                    <button type="button" title={t('fileManager.openInExplorer', 'Open in Explorer')} onClick={openInExplorer} className="p-1.5 rounded-md hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer">
                        <ExternalLink className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                    <div className="w-px h-5 bg-[var(--border)] mx-1" />
                    <button
                        type="button"
                        title={t('fileManager.gridView', 'Grid view')}
                        onClick={() => setViewMode('grid')}
                        className={cn('p-1.5 rounded-md transition-colors cursor-pointer', viewMode === 'grid' ? 'bg-sky-500/15 text-sky-400' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]')}
                    >
                        <LayoutGrid className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                    <button
                        type="button"
                        title={t('fileManager.listView', 'List view')}
                        onClick={() => setViewMode('list')}
                        className={cn('p-1.5 rounded-md transition-colors cursor-pointer', viewMode === 'list' ? 'bg-sky-500/15 text-sky-400' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]')}
                    >
                        <ListIcon className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                </div>
            </div>

            <div className="flex-1 flex overflow-hidden">
                {/* Sidebar */}
                <div className="w-60 bg-[var(--bg-deep)] border-r border-[var(--border)] flex flex-col p-2.5 space-y-4 overflow-y-auto">
                    <div>
                        <div className="px-2.5 py-1.5 text-xs font-medium text-[var(--text-muted)]">{t('fileManager.thisPc', 'This PC')}</div>
                        <div className="space-y-1">
                            {drives.map(drive => {
                                const usedRatio = drive.total_space > 0
                                    ? Math.min(1, Math.max(0, (drive.total_space - drive.available_space) / drive.total_space))
                                    : 0;
                                return (
                                    <button
                                        type="button"
                                        key={drive.mount_point}
                                        onClick={() => {
                                            const sep = isWindowsOS()
                                                ? (drive.mount_point.endsWith('\\') ? '' : '\\')
                                                : (drive.mount_point.endsWith('/') ? '' : '/');
                                            loadDirectory(drive.mount_point + sep);
                                        }}
                                        className={cn(
                                            'w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs text-left transition-colors cursor-pointer',
                                            currentPath.startsWith(drive.mount_point) ? 'bg-sky-500/15 text-sky-400' : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                                        )}
                                    >
                                        <HardDrive className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                        <div className="flex-1 overflow-hidden">
                                            <div className="truncate font-medium">{drive.name || t('fileManager.localDisk', 'Local disk')} ({drive.mount_point.replace(/\\/g, '')})</div>
                                            <div className="mt-1 w-full bg-[var(--surface)] rounded-full h-1 overflow-hidden">
                                                <div
                                                    className="h-full w-full bg-sky-500/70 origin-left transition-transform"
                                                    style={{ transform: `scaleX(${usedRatio})` }}
                                                />
                                            </div>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div>
                        <div className="px-2.5 py-1.5 text-xs font-medium text-[var(--text-muted)]">{t('fileManager.quickAccess', 'Quick access')}</div>
                        <button type="button" onClick={() => loadDirectory(isWindowsOS() ? 'C:/ARKServers/' : getDefaultServerDir())} className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs text-left text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] cursor-pointer">
                            <Folder className="w-4 h-4 text-[#4cc38a]" strokeWidth={1.5} />
                            <span>{t('fileManager.arkServers', 'ARK servers')}</span>
                        </button>
                        <button type="button" onClick={() => loadDirectory(isWindowsOS() ? 'C:/Users/' : '/home/')} className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs text-left text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] cursor-pointer">
                            <Folder className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                            <span>{t('fileManager.users', 'Users')}</span>
                        </button>
                    </div>
                </div>

                {/* Main View */}
                <div className="flex-1 flex flex-col min-w-0 bg-[var(--bg-primary)]" onClick={() => setSelectedFile(null)}>
                    {selectedFile && (
                        <div className="bg-sky-500/10 border-b border-sky-500/25 px-4 py-2 flex items-center justify-between" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
                                {selectedFile.is_dir ? <Folder className="w-4 h-4 text-amber-400" strokeWidth={1.5} /> : <File className="w-4 h-4 text-sky-400" strokeWidth={1.5} />}
                                <span className="font-medium font-mono">{selectedFile.name}</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <button type="button" onClick={() => { setNewName(selectedFile.name); setIsRenameOpen(true); }} className="px-2.5 h-7 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] rounded-md text-xs font-medium text-[var(--text-primary)] transition-colors flex items-center gap-1.5 cursor-pointer">
                                    <Edit2 className="w-3.5 h-3.5" strokeWidth={1.5} /> {t('fileManager.rename', 'Rename')}
                                </button>
                                <button type="button" onClick={() => setConfirmDeleteOpen(true)} className="px-2.5 h-7 bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-400 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer">
                                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} /> {t('fileManager.delete', 'Delete')}
                                </button>
                            </div>
                        </div>
                    )}

                    {/* File List */}
                    <div className="flex-1 overflow-y-auto p-4 custom-scrollbar" onClick={() => setSelectedFile(null)}>
                        {error ? (
                            <div className="flex items-center justify-center h-full text-xs text-red-400">{error}</div>
                        ) : filteredFiles.length === 0 ? (
                            <div className="flex items-center justify-center h-full text-xs text-[var(--text-muted)]">{t('fileManager.folderEmpty', 'Folder is empty')}</div>
                        ) : (
                            <div className={cn(
                                viewMode === 'grid'
                                    ? 'grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-3'
                                    : 'space-y-1'
                            )}>
                                {filteredFiles.map((file) => (
                                    <div
                                        key={file.path}
                                        onClick={(e) => { e.stopPropagation(); setSelectedFile(file); }}
                                        onDoubleClick={(e) => { e.stopPropagation(); openFile(file); }}
                                        className={cn(
                                            'group rounded-lg transition-colors cursor-pointer border border-transparent',
                                            viewMode === 'grid'
                                                ? 'flex flex-col items-center p-3 hover:bg-[var(--surface-hover)] gap-2 text-center'
                                                : 'flex items-center p-2 hover:bg-[var(--surface-hover)] gap-3',
                                            selectedFile?.path === file.path && 'bg-sky-500/10 border-sky-500/30'
                                        )}
                                    >
                                        <div className={cn('relative shrink-0', viewMode === 'grid' ? 'w-10 h-10' : 'w-4 h-4')}>
                                            {file.is_dir ? (
                                                <Folder className={cn(
                                                    'w-full h-full text-amber-400',
                                                    selectedFile?.path === file.path && 'text-amber-300'
                                                )} strokeWidth={1.5} />
                                            ) : (
                                                <FileText className={cn(
                                                    'w-full h-full text-[var(--text-secondary)]',
                                                    selectedFile?.path === file.path && 'text-sky-400'
                                                )} strokeWidth={1.5} />
                                            )}
                                        </div>

                                        <div className={cn('flex-1 min-w-0', viewMode === 'grid' ? '' : 'flex items-center justify-between w-full')}>
                                            <span className={cn(
                                                'truncate text-xs font-medium',
                                                'text-[var(--text-primary)]',
                                                viewMode === 'grid' && 'w-full block',
                                                selectedFile?.path === file.path && 'text-sky-400'
                                            )}>
                                                {file.name}
                                            </span>

                                            {viewMode === 'list' && (
                                                <div className="flex items-center gap-8 text-xs text-[var(--text-muted)] font-mono tabular-nums">
                                                    <span className="w-36 text-right">{formatDate(file.last_modified)}</span>
                                                    <span className="w-20 text-right">{file.is_dir ? '-' : formatSize(file.size)}</span>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Footer Info */}
                    <div className="bg-[var(--surface)] px-4 py-1.5 border-t border-[var(--border)] flex items-center gap-3 text-xs text-[var(--text-muted)] font-mono tabular-nums">
                        <span>{t('fileManager.itemCount', { count: filteredFiles.length, defaultValue: '{{count}} items' })}</span>
                        {selectedFile && (
                            <>
                                <span className="w-px h-3 bg-[var(--border)]" />
                                <span>{selectedFile.is_dir ? t('fileManager.folder', 'Folder') : t('fileManager.file', 'File')}</span>
                                <span className="w-px h-3 bg-[var(--border)]" />
                                <span>{selectedFile.is_dir ? '-' : formatSize(selectedFile.size)}</span>
                            </>
                        )}
                    </div>
                </div>
            </div>

            {/* Editor Modal */}
            {isEditorOpen && editorFile && (
                <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm flex items-center justify-center p-6">
                    <div className="w-full max-w-5xl h-[80vh] bg-[var(--surface)] rounded-xl shadow-2xl border border-[var(--border-hover)] flex flex-col overflow-hidden">
                        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                            <div className="flex items-center gap-2.5">
                                <FileText className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                                <span className="font-semibold text-sm text-[var(--text-primary)] font-mono">{editorFile.name}</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={saveFile}
                                    disabled={saving}
                                    className="bg-sky-500 hover:bg-sky-400 text-slate-950 px-3.5 h-8 rounded-lg text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                                >
                                    {saving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} /> : <Save className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                    {t('fileManager.save', 'Save')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setIsEditorOpen(false)}
                                    title={t('fileManager.close', 'Close')}
                                    aria-label={t('fileManager.close', 'Close')}
                                    className="p-1.5 hover:bg-[var(--surface-hover)] rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                    <X className="w-4 h-4" strokeWidth={1.5} />
                                </button>
                            </div>
                        </div>
                        <textarea
                            value={editorContent}
                            onChange={(e) => setEditorContent(e.target.value)}
                            className="flex-1 bg-[#0f0f10] p-5 font-mono text-xs text-slate-200 resize-none outline-none leading-relaxed"
                            spellCheck={false}
                        />
                    </div>
                </div>
            )}

            {/* Create Folder Modal */}
            {isCreateFolderOpen && (
                <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="w-full max-w-sm bg-[var(--surface)] rounded-xl border border-[var(--border-hover)] p-5 shadow-2xl">
                        <h3 className="text-base font-semibold text-[var(--text-primary)] mb-3">{t('fileManager.createNewFolder', 'Create new folder')}</h3>
                        <input
                            value={newFolderName}
                            onChange={(e) => setNewFolderName(e.target.value)}
                            placeholder={t('fileManager.folderName', 'Folder name')}
                            className="w-full bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg px-3.5 h-10 text-xs text-[var(--text-primary)] outline-none focus:border-sky-500 mb-4"
                            autoFocus
                            onKeyDown={(e) => e.key === 'Enter' && createFolder()}
                        />
                        <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => setIsCreateFolderOpen(false)} className="px-3.5 h-9 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer">{t('fileManager.cancel', 'Cancel')}</button>
                            <button type="button" onClick={createFolder} className="px-4 h-9 bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg text-xs font-semibold cursor-pointer">{t('fileManager.create', 'Create')}</button>
                        </div>
                    </div>
                </div>
            )}

            {/* Rename Modal */}
            {isRenameOpen && (
                <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="w-full max-w-sm bg-[var(--surface)] rounded-xl border border-[var(--border-hover)] p-5 shadow-2xl">
                        <h3 className="text-base font-semibold text-[var(--text-primary)] mb-3">{t('fileManager.renameItem', 'Rename item')}</h3>
                        <input
                            value={newName}
                            onChange={(e) => setNewName(e.target.value)}
                            placeholder={t('fileManager.newName', 'New name')}
                            className="w-full bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg px-3.5 h-10 text-xs text-[var(--text-primary)] outline-none focus:border-sky-500 mb-4"
                            autoFocus
                            onKeyDown={(e) => e.key === 'Enter' && renameItem()}
                        />
                        <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => setIsRenameOpen(false)} className="px-3.5 h-9 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer">{t('fileManager.cancel', 'Cancel')}</button>
                            <button type="button" onClick={renameItem} className="px-4 h-9 bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg text-xs font-semibold cursor-pointer">{t('fileManager.rename', 'Rename')}</button>
                        </div>
                    </div>
                </div>
            )}

            <ConfirmDialog
                isOpen={confirmDeleteOpen}
                onClose={() => setConfirmDeleteOpen(false)}
                onConfirm={performDeleteItem}
                title={t('fileManager.delete', 'Delete item')}
                message={t('fileManager.deleteConfirm', { defaultValue: 'Delete "{{name}}"? This cannot be undone.', name: selectedFile?.name || '' })}
                confirmText={t('fileManager.delete', 'Delete')}
                variant="danger"
            />
        </div>
    );
}
