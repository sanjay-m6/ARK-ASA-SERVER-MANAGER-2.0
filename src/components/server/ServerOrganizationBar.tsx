import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Folder, Layers, FolderOpen, Filter } from 'lucide-react';
import { useServerOrganizationStore } from '../../stores/serverOrganizationStore';
import { getOrganizationSnapshot } from '../../utils/serverOrganization';
import { cn } from '../../utils/helpers';

interface Props {
  serversCount: number;
  onSelectFolderId?: (folderId: number | null) => void;
  selectedFolderId?: number | null;
  className?: string;
}

export default function ServerOrganizationBar({
  serversCount,
  onSelectFolderId,
  selectedFolderId: propSelectedFolderId,
  className
}: Props) {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { folders, setFolders, setSnapshot, setSelectedFolder } = useServerOrganizationStore();
  const [internalFolderId, setInternalFolderId] = useState<number | null>(null);

  const activeFolderId = propSelectedFolderId !== undefined ? propSelectedFolderId : internalFolderId;

  const loadOrgData = async () => {
    try {
      const snap = await getOrganizationSnapshot();
      setSnapshot(snap);
      if (snap?.folders) {
        setFolders(snap.folders);
      }
    } catch (e) {
      console.error('Failed to load organization bar snapshot:', e);
    }
  };

  useEffect(() => {
    loadOrgData();
  }, []);

  const handleFolderSelect = (folderId: number | null) => {
    if (onSelectFolderId) {
      onSelectFolderId(folderId);
    } else {
      setInternalFolderId(folderId);
    }

    if (folderId === null) {
      setSelectedFolder(null);
    } else {
      const found = folders.find(f => f.id === folderId);
      setSelectedFolder(found || null);
    }
  };

  return (
    <div className={cn("space-y-3", className)}>
      <div className="bg-[var(--surface)] p-3 rounded-xl border border-[var(--border)] flex flex-wrap items-center justify-between gap-3">
        {/* Category Filters */}
        <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
          <div className="flex items-center gap-1.5 px-2 h-8 text-xs font-medium text-[var(--text-muted)] shrink-0 whitespace-nowrap">
            <Filter className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
            <span>{t('serverOrgBar.categories', 'Categories')}</span>
          </div>

          <button
            type="button"
            onClick={() => handleFolderSelect(null)}
            className={cn(
              "flex items-center gap-2 h-8 px-3 rounded-[8px] text-xs font-medium transition-colors shrink-0 cursor-pointer border whitespace-nowrap",
              activeFolderId === null
                ? "bg-sky-500/12 text-sky-600 dark:text-sky-400 border-sky-500/35"
                : "bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border)]"
            )}
          >
            <Layers className="w-4 h-4 shrink-0" strokeWidth={1.5} />
            <span>{t('serverOrgBar.allServers', 'All Servers')}</span>
            <span className={cn(
              "ml-0.5 px-1.5 py-0.5 rounded-[4px] text-xs font-mono tabular-nums leading-none border",
              activeFolderId === null
                ? "bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/25"
                : "bg-[var(--surface)] text-[var(--text-muted)] border-[var(--border)]"
            )}>
              {serversCount}
            </span>
          </button>

          {folders.map((folder) => {
            const isSelected = activeFolderId === folder.id;
            const nodeCount = folder.serverIds?.length || 0;
            return (
              <button
                type="button"
                key={folder.id}
                onClick={() => handleFolderSelect(folder.id)}
                title={folder.name}
                className={cn(
                  "flex items-center gap-2 h-8 px-3 rounded-[8px] text-xs font-medium transition-colors max-w-full min-w-0 cursor-pointer border whitespace-nowrap",
                  isSelected
                    ? "bg-sky-500/12 text-sky-600 dark:text-sky-400 border-sky-500/35"
                    : "bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border)]"
                )}
              >
                <FolderOpen
                  className={cn("w-4 h-4 shrink-0", !folder.color && "text-[var(--text-muted)]")}
                  style={folder.color ? { color: folder.color } : undefined}
                  strokeWidth={1.5}
                />
                <span className="truncate max-w-[200px]">{folder.name}</span>
                <span className={cn(
                  "ml-0.5 px-1.5 py-0.5 rounded-[4px] text-xs font-mono tabular-nums leading-none border shrink-0",
                  isSelected
                    ? "bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/25"
                    : "bg-[var(--surface)] text-[var(--text-muted)] border-[var(--border)]"
                )}>
                  {nodeCount}
                </span>
              </button>
            );
          })}
        </div>

        {/* Direct Action Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => navigate('/tools/organization')}
            className="flex items-center gap-2 h-8 px-3 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
            title={t('serverOrgBar.openPage', 'Open full Server Organization page')}
          >
            <Folder className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
            <span>{t('sidebar.serverOrganization', 'Server Organization')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
