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
      <div className="bg-[var(--surface)] p-2.5 rounded-xl border border-[var(--border)] flex flex-wrap items-center justify-between gap-3">
        {/* Category Pills */}
        <div className="flex items-center gap-2 flex-wrap overflow-x-auto py-0.5 max-w-full">
          <div className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-[var(--text-secondary)] border-r border-[var(--border)] mr-1 shrink-0">
            <Filter className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
            <span>{t('serverOrgBar.categories', 'Categories')}</span>
          </div>

          <button
            onClick={() => handleFolderSelect(null)}
            className={cn(
              "flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors shrink-0 cursor-pointer",
              activeFolderId === null
                ? "bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold border border-sky-400/30"
                : "bg-[var(--bg-primary)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)]"
            )}
          >
            <Layers className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>{t('serverOrgBar.allServers', 'All Servers')}</span>
            <span className={cn(
              "ml-1 px-1.5 py-0.5 rounded-full text-[11px] font-mono tabular-nums leading-none",
              activeFolderId === null ? "bg-slate-950/20 text-slate-950" : "bg-[var(--surface-hover)] text-[var(--text-muted)]"
            )}>
              {serversCount}
            </span>
          </button>

          {folders.map((folder) => {
            const isSelected = activeFolderId === folder.id;
            const nodeCount = folder.serverIds?.length || 0;
            return (
              <button
                key={folder.id}
                onClick={() => handleFolderSelect(folder.id)}
                className={cn(
                  "flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors shrink-0 cursor-pointer border",
                  isSelected
                    ? "bg-sky-500/15 text-sky-400 border-sky-500/40 font-semibold"
                    : "bg-[var(--bg-primary)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border)]"
                )}
              >
                <FolderOpen className="w-3.5 h-3.5" style={{ color: folder.color || '#38bdf8' }} strokeWidth={1.5} />
                <span>{folder.name}</span>
                <span className={cn(
                  "ml-1 px-1.5 py-0.5 rounded-full text-[11px] font-mono tabular-nums leading-none",
                  isSelected ? "bg-sky-500/20 text-sky-300" : "bg-[var(--surface-hover)] text-[var(--text-muted)]"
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
            onClick={() => navigate('/tools/organization')}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/25 hover:border-sky-500/40 text-sky-400 rounded-lg text-xs font-medium transition-colors cursor-pointer"
            title={t('serverOrgBar.openPage', 'Open full Server Organization page')}
          >
            <Folder className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>{t('sidebar.serverOrganization', 'Server Organization')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
