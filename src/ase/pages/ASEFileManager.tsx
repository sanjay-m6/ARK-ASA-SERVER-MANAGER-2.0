import { useState, useEffect, useCallback } from 'react';
import { FolderOpen, File, ChevronRight, ArrowUp, RefreshCw, Save, X, FileText, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { invoke } from '@tauri-apps/api/core';
import toast from 'react-hot-toast';
import { useAseServerStore } from '../stores/aseServerStore';
import { formatBytes } from '../../utils/helpers';
import { PageHeader } from '../../components/ui/PageHeader';

interface FileEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  last_modified: number;
}

const EDITABLE_EXTENSIONS = new Set(['ini', 'txt', 'log', 'json', 'cfg', 'bat', 'sh', 'yaml', 'yml']);

export default function ASEFileManager() {
  const { t } = useTranslation();
  const { servers, activeServer } = useAseServerStore();
  const [selectedServer, setSelectedServer] = useState<number | null>(() => activeServer?.id || null);
  const [currentPath, setCurrentPath] = useState<string>('');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [editingFile, setEditingFile] = useState<{ path: string; name: string; content: string } | null>(null);
  const [isSavingFile, setIsSavingFile] = useState(false);

  useEffect(() => {
    if (activeServer) {
      setSelectedServer(activeServer.id);
    }
  }, [activeServer]);

  const server = servers.find((s) => s.id === selectedServer) || null;

  const loadDirectory = useCallback(async (dirPath: string) => {
    if (!dirPath) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const list = await invoke<FileEntry[]>('read_directory', { path: dirPath });
      setEntries(list);
      setCurrentPath(dirPath);
    } catch (err) {
      const msg = String(err);
      setErrorMsg(msg);
      toast.error(t('ase.fileManager.readFailed', { defaultValue: 'Failed to open directory: {{err}}', err: msg }));
    } finally {
      setIsLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (server?.installPath) {
      loadDirectory(server.installPath);
    } else {
      setEntries([]);
      setCurrentPath('');
    }
  }, [server?.installPath, loadDirectory]);

  const handleGoUp = async () => {
    if (!currentPath || !server?.installPath) return;
    if (currentPath === server.installPath) return;
    try {
      const parent = await invoke<string>('get_parent_directory', { path: currentPath });
      if (parent && parent !== currentPath && parent.length >= server.installPath.length) {
        await loadDirectory(parent);
      } else {
        await loadDirectory(server.installPath);
      }
    } catch (err) {
      toast.error(String(err));
    }
  };

  const handleOpenEntry = async (entry: FileEntry) => {
    if (entry.is_dir) {
      await loadDirectory(entry.path);
      return;
    }

    const ext = entry.name.split('.').pop()?.toLowerCase() || '';
    if (!EDITABLE_EXTENSIONS.has(ext)) {
      toast(t('ase.fileManager.binaryPreviewUnsupported', 'Binary file cannot be edited in text viewer'));
      return;
    }

    try {
      const content = await invoke<string>('read_file_content', { path: entry.path });
      setEditingFile({ path: entry.path, name: entry.name, content });
    } catch (err) {
      toast.error(String(err));
    }
  };

  const handleSaveFile = async () => {
    if (!editingFile) return;
    setIsSavingFile(true);
    try {
      await invoke('write_file_content', {
        path: editingFile.path,
        content: editingFile.content,
      });
      toast.success(t('ase.fileManager.saved', 'File saved'));
      setEditingFile(null);
      if (currentPath) await loadDirectory(currentPath);
    } catch (err) {
      toast.error(String(err));
    } finally {
      setIsSavingFile(false);
    }
  };

  const relativeSegments = (() => {
    if (!server?.installPath || !currentPath) return [];
    const normRoot = server.installPath.replace(/\\/g, '/').replace(/\/+$/, '');
    const normCur = currentPath.replace(/\\/g, '/').replace(/\/+$/, '');
    if (!normCur.startsWith(normRoot)) return [];
    const rel = normCur.slice(normRoot.length).replace(/^\/+/, '');
    return rel ? rel.split('/') : [];
  })();

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('ase.fileManager.title', 'ASE file manager')}
        subtitle={t('ase.fileManager.subtitle', 'Browse server files and edit INI configuration files.')}
        icon={FolderOpen}
        engine="ASE"
        actions={
          <div className="flex items-center gap-2">
            {servers.length > 1 && (
              <select
                value={selectedServer ?? ''}
                onChange={(e) => setSelectedServer(Number(e.target.value))}
                className="bg-[var(--surface)] border border-[var(--border)] rounded-lg px-3 h-9 text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:border-amber-500/60"
              >
                {servers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => currentPath && loadDirectory(currentPath)}
              disabled={!currentPath || isLoading}
              className="px-3.5 h-9 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] rounded-lg text-xs font-medium text-[var(--text-primary)] flex items-center gap-1.5 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} strokeWidth={1.5} />
              {t('common.refresh', 'Refresh')}
            </button>
          </div>
        }
      />

      <div className="bg-[var(--surface)] border border-[var(--border)] rounded-lg p-3 flex items-center gap-1.5 flex-wrap">
        <button
          type="button"
          onClick={() => server?.installPath && loadDirectory(server.installPath)}
          disabled={!server?.installPath}
          className="text-xs text-amber-400 hover:underline font-mono cursor-pointer"
        >
          root
        </button>
        {relativeSegments.map((part, i, arr) => {
          const sep = currentPath.includes('\\') ? '\\' : '/';
          const targetPath = `${server?.installPath.replace(/[\\/]+$/, '')}${sep}${arr.slice(0, i + 1).join(sep)}`;
          return (
            <span key={`${part}-${i}`} className="flex items-center gap-1">
              <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
              <button
                type="button"
                onClick={() => loadDirectory(targetPath)}
                className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-mono cursor-pointer"
              >
                {part}
              </button>
            </span>
          );
        })}
        {relativeSegments.length > 0 && (
          <button
            type="button"
            onClick={handleGoUp}
            className="ml-auto p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-md transition-colors cursor-pointer"
            title={t('ase.fileManager.up', 'Parent folder')}
          >
            <ArrowUp className="w-4 h-4" strokeWidth={1.5} />
          </button>
        )}
      </div>

      <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-3">
        {!server ? (
          <div className="text-center py-12 text-[var(--text-muted)] text-xs">
            {t('ase.fileManager.noServer', 'Select an ASE server to browse its files')}
          </div>
        ) : isLoading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-6 h-6 text-amber-400 animate-spin" strokeWidth={1.5} />
          </div>
        ) : errorMsg ? (
          <div className="text-center py-12 text-red-400 text-xs">{errorMsg}</div>
        ) : entries.length === 0 ? (
          <div className="text-center py-12">
            <FolderOpen className="w-8 h-8 text-[var(--text-muted)] mx-auto mb-2" strokeWidth={1.5} />
            <p className="text-[var(--text-muted)] text-xs">{t('ase.fileManager.empty', 'Empty directory')}</p>
          </div>
        ) : (
          <div className="divide-y divide-[var(--border)]">
            {entries.map((entry) => (
              <button
                type="button"
                key={entry.path}
                onClick={() => handleOpenEntry(entry)}
                className="w-full flex items-center gap-3 px-3 py-2.5 hover:bg-[var(--surface-hover)] transition-colors text-left rounded-lg cursor-pointer"
              >
                {entry.is_dir ? (
                  <FolderOpen className="w-4 h-4 text-amber-400 flex-shrink-0" strokeWidth={1.5} />
                ) : EDITABLE_EXTENSIONS.has(entry.name.split('.').pop()?.toLowerCase() || '') ? (
                  <FileText className="w-4 h-4 text-sky-400 flex-shrink-0" strokeWidth={1.5} />
                ) : (
                  <File className="w-4 h-4 text-[var(--text-muted)] flex-shrink-0" strokeWidth={1.5} />
                )}
                <span className={`text-xs truncate ${entry.is_dir ? 'text-[var(--text-primary)] font-medium' : 'text-[var(--text-secondary)]'}`}>
                  {entry.name}
                </span>
                {!entry.is_dir && (
                  <span className="text-xs text-[var(--text-muted)] ml-auto font-mono tabular-nums">
                    {formatBytes(entry.size)}
                  </span>
                )}
                {entry.is_dir && <ChevronRight className="w-4 h-4 text-[var(--text-muted)] ml-auto" strokeWidth={1.5} />}
              </button>
            ))}
          </div>
        )}
      </div>

      {editingFile && (
        <div className="bg-[var(--surface)] rounded-xl p-4 space-y-3 border border-amber-500/35">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-amber-400" strokeWidth={1.5} />
              <span className="text-xs font-semibold text-[var(--text-primary)] font-mono">{editingFile.name}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSaveFile}
                disabled={isSavingFile}
                className="px-3.5 h-8 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" strokeWidth={1.5} />
                {isSavingFile ? t('common.saving', 'Saving...') : t('common.save', 'Save')}
              </button>
              <button
                type="button"
                onClick={() => setEditingFile(null)}
                className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>
          </div>
          <textarea
            value={editingFile.content}
            onChange={(e) => setEditingFile({ ...editingFile, content: e.target.value })}
            rows={16}
            className="w-full bg-[#0f0f10] border border-[var(--border)] rounded-lg p-3.5 text-xs font-mono text-slate-200 focus:outline-none focus:border-amber-500/50"
          />
        </div>
      )}

      {server && (
        <div className="bg-[var(--surface)] p-3.5 rounded-lg border border-[var(--border)]">
          <p className="text-xs text-[var(--text-secondary)] font-mono flex items-center gap-2 flex-wrap">
            <span className="text-amber-400 font-semibold">
              {t('ase.fileManager.installPath', 'Install path:')}
            </span>
            {server.installPath}
          </p>
        </div>
      )}
    </div>
  );
}
