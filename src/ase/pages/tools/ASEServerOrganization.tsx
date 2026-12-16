import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Archive,
  ArrowUpDown,
  BarChart2,
  Bookmark,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Edit,
  Folder,
  FolderOpen,
  Heart,
  Info,
  LayoutGrid,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { toast } from 'react-hot-toast';
import { useServerStore } from '../../../stores/serverStore';
import { cn } from '../../../utils/helpers';
import { getEngineTheme } from '../../../utils/gameTheme';
import PageHeader from '../../../components/ui/PageHeader';
import FilterTabs from '../../../components/ui/FilterTabs';
import StatTile from '../../../components/ui/StatTile';
import {
  createServerFolder,
  getAllFolders,
  updateServerFolder,
  deleteServerFolder,
  addServerToFolder,
  removeServerFromFolder,
  archiveServer,
  restoreServer,
  getArchivedServers,
  updateServerCustomization,
  bulkMoveServers,
  bulkArchiveServers,
  bulkTagServers,
  bulkColorServers,
  getOrganizationSnapshot,
  reorderServers,
} from '../../../utils/serverOrganization';
import type {
  EnhancedServerInfo,
  ServerArchive as ArchiveType,
  ServerFolder as FolderType,
  ServerOrganizationSnapshot,
} from '../../../types/server-organization';

export default function ASEServerOrganization() {
  const { t } = useTranslation();
  const { servers } = useServerStore();
  const engine = 'ASE' as const;
  const theme = getEngineTheme(engine);
  const accentText = theme.accentText;
  const accentBtn = theme.primaryButton;
  const accentProgress = theme.progressBar;

  const [activeTab, setActiveTab] = useState<'folders' | 'customizations' | 'bulk' | 'archive' | 'layouts'>('folders');
  const [snapshot, setSnapshot] = useState<ServerOrganizationSnapshot | null>(null);
  const [folders, setFolders] = useState<FolderType[]>([]);
  const [archived, setArchived] = useState<ArchiveType[]>([]);
  const [loading, setLoading] = useState(true);

  const [showFolderModal, setShowFolderModal] = useState(false);
  const [editingFolder, setEditingFolder] = useState<FolderType | null>(null);
  const [folderForm, setFolderForm] = useState({
    name: '',
    description: '',
    color: '#f59e0b',
    icon: 'folder',
  });

  const [selectedCustomServer, setSelectedCustomServer] = useState<number | null>(null);
  const [customForm, setCustomForm] = useState({
    displayName: '',
    customIcon: '',
    customBanner: '',
    colorTag: '#f59e0b',
    isPinned: false,
    favorite: false,
    tags: [] as string[],
    notes: '',
    newTag: '',
  });

  const [selectedServers, setSelectedServers] = useState<number[]>([]);
  const [bulkAction, setBulkAction] = useState<'move' | 'archive' | 'tag' | 'color' | null>(null);
  const [bulkFolder, setBulkFolder] = useState<number>(0);
  const [bulkTags, setBulkTags] = useState<string>('');
  const [bulkColor, setBulkColor] = useState<string>('#EF4444');
  const [bulkArchiveReason, setBulkArchiveReason] = useState<string>('');

  const [showDeleteFolderModal, setShowDeleteFolderModal] = useState(false);
  const [folderToDelete, setFolderToDelete] = useState<number | null>(null);

  const [showArchiveModal, setShowArchiveModal] = useState(false);
  const [serverToArchive, setServerToArchive] = useState<number | null>(null);
  const [archiveReasonInput, setArchiveReasonInput] = useState('');

  const fetchData = React.useCallback(async (withSpinner = false) => {
    if (withSpinner) setLoading(true);
    try {
      const [snap, allFolders, allArchived] = await Promise.all([
        getOrganizationSnapshot(),
        getAllFolders(),
        getArchivedServers(),
      ]);
      setSnapshot(snap || null);
      setFolders(Array.isArray(allFolders) ? allFolders : []);
      setArchived(Array.isArray(allArchived) ? allArchived : []);
    } catch (e) {
      console.error('Failed to load organization data:', e);
      toast.error(t('serverOrganization.toasts.syncFailed', 'Failed to sync organization data from database.'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void fetchData(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [servers, fetchData]);

  const handleSaveFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderForm.name.trim()) return;

    try {
      if (editingFolder) {
        await updateServerFolder(editingFolder.id, {
          name: folderForm.name,
          description: folderForm.description || undefined,
          color: folderForm.color,
          icon: folderForm.icon,
        });
        toast.success(
          t('serverOrganization.toasts.folderUpdated', {
            defaultValue: 'Folder "{{name}}" updated successfully.',
            name: folderForm.name,
          })
        );
      } else {
        await createServerFolder({
          name: folderForm.name,
          description: folderForm.description || undefined,
          color: folderForm.color,
          icon: folderForm.icon,
        });
        toast.success(
          t('serverOrganization.toasts.folderCreated', {
            defaultValue: 'Folder "{{name}}" created successfully.',
            name: folderForm.name,
          })
        );
      }
      setShowFolderModal(false);
      setEditingFolder(null);
      setFolderForm({ name: '', description: '', color: '#f59e0b', icon: 'folder' });
      fetchData();
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      toast.error(
        t('serverOrganization.toasts.folderSaveFailed', {
          defaultValue: 'Failed to save folder changes: {{error}}',
          error: msg,
        })
      );
    }
  };

  const handleEditFolder = (folder: FolderType) => {
    setEditingFolder(folder);
    setFolderForm({
      name: folder.name,
      description: folder.description || '',
      color: folder.color || '#f59e0b',
      icon: folder.icon || 'folder',
    });
    setShowFolderModal(true);
  };

  const handleDeleteFolder = (id: number) => {
    setFolderToDelete(id);
    setShowDeleteFolderModal(true);
  };

  const confirmDeleteFolder = async () => {
    if (folderToDelete === null) return;
    try {
      await deleteServerFolder(folderToDelete);
      toast.success(t('serverOrganization.toasts.folderDeleted', 'Folder deleted successfully.'));
      fetchData();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      toast.error(
        t('serverOrganization.toasts.folderDeleteFailed', {
          defaultValue: 'Failed to delete folder: {{error}}',
          error: msg,
        })
      );
    } finally {
      setShowDeleteFolderModal(false);
      setFolderToDelete(null);
    }
  };

  const handleToggleServerFolder = async (serverId: number, folderId: number, isAssigned: boolean) => {
    try {
      if (isAssigned) {
        await removeServerFromFolder(serverId, folderId);
        toast.success(t('serverOrganization.toasts.removedFromFolder', 'Server removed from folder.'));
      } else {
        await addServerToFolder(serverId, folderId);
        toast.success(t('serverOrganization.toasts.assignedToFolder', 'Server assigned to folder.'));
      }
      fetchData();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      toast.error(
        t('serverOrganization.toasts.assignFailed', {
          defaultValue: 'Failed to modify server folder allocation: {{error}}',
          error: msg,
        })
      );
    }
  };

  const handleSelectCustomServer = (serverId: number) => {
    setSelectedCustomServer(serverId);
    const server = snapshot?.servers?.find((s: EnhancedServerInfo) => s.id === serverId);
    const cust = server?.customization;

    setCustomForm({
      displayName: cust?.displayName || '',
      customIcon: cust?.customIcon || '',
      customBanner: cust?.customBanner || '',
      colorTag: cust?.colorTag || '#f59e0b',
      isPinned: cust?.isPinned || false,
      favorite: cust?.favorite || false,
      tags: cust?.tags || [],
      notes: cust?.notes || '',
      newTag: '',
    });
  };

  const handleSaveCustomization = async () => {
    if (!selectedCustomServer) return;
    try {
      await updateServerCustomization({
        serverId: selectedCustomServer,
        displayName: customForm.displayName || undefined,
        customIcon: customForm.customIcon || undefined,
        customBanner: customForm.customBanner || undefined,
        colorTag: customForm.colorTag,
        isPinned: customForm.isPinned,
        favorite: customForm.favorite,
        tags: customForm.tags,
        notes: customForm.notes || undefined,
      });
      toast.success(t('serverOrganization.toasts.customizationSaved', 'Server customization settings saved.'));
      fetchData();
    } catch {
      toast.error(t('serverOrganization.toasts.customizationFailed', 'Failed to save customization settings.'));
    }
  };

  const handleAddTag = () => {
    if (!customForm.newTag.trim()) return;
    if (customForm.tags.includes(customForm.newTag.trim())) return;
    setCustomForm({
      ...customForm,
      tags: [...customForm.tags, customForm.newTag.trim()],
      newTag: '',
    });
  };

  const handleRemoveTag = (tag: string) => {
    setCustomForm({
      ...customForm,
      tags: customForm.tags.filter((item) => item !== tag),
    });
  };

  const handleToggleSelectAll = () => {
    if (selectedServers.length === servers.length) {
      setSelectedServers([]);
    } else {
      setSelectedServers(servers.map((s) => s.id));
    }
  };

  const handleToggleSelectServer = (id: number) => {
    if (selectedServers.includes(id)) {
      setSelectedServers(selectedServers.filter((item) => item !== id));
    } else {
      setSelectedServers([...selectedServers, id]);
    }
  };

  const handleExecuteBulkAction = async () => {
    if (selectedServers.length === 0) {
      toast.error(t('serverOrganization.toasts.selectAtLeastOne', 'Please select at least one server.'));
      return;
    }

    try {
      if (bulkAction === 'move') {
        if (!bulkFolder) return;
        await bulkMoveServers(selectedServers, bulkFolder);
        toast.success(
          t('serverOrganization.toasts.bulkMoved', {
            count: selectedServers.length,
            defaultValue: 'Moved {{count}} servers to target folder.',
          })
        );
      } else if (bulkAction === 'archive') {
        await bulkArchiveServers(selectedServers, bulkArchiveReason || undefined);
        toast.success(
          t('serverOrganization.toasts.bulkArchived', {
            count: selectedServers.length,
            defaultValue: 'Archived {{count}} servers.',
          })
        );
      } else if (bulkAction === 'tag') {
        const tagsArr = bulkTags
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean);
        await bulkTagServers(selectedServers, tagsArr);
        toast.success(
          t('serverOrganization.toasts.bulkTagged', {
            count: selectedServers.length,
            defaultValue: 'Applied tags to {{count}} servers.',
          })
        );
      } else if (bulkAction === 'color') {
        await bulkColorServers(selectedServers, bulkColor);
        toast.success(
          t('serverOrganization.toasts.bulkColored', {
            count: selectedServers.length,
            defaultValue: 'Applied color branding to {{count}} servers.',
          })
        );
      }
      setSelectedServers([]);
      setBulkAction(null);
      fetchData();
    } catch {
      toast.error(t('serverOrganization.toasts.bulkFailed', 'Failed to complete bulk operation.'));
    }
  };

  const handleArchiveSingleServer = (id: number) => {
    setServerToArchive(id);
    setArchiveReasonInput('');
    setShowArchiveModal(true);
  };

  const confirmArchiveServer = async () => {
    if (serverToArchive === null) return;
    try {
      await archiveServer(serverToArchive, archiveReasonInput || undefined);
      toast.success(t('serverOrganization.toasts.archived', 'Server archived successfully.'));
      fetchData();
    } catch {
      toast.error(t('serverOrganization.toasts.archiveFailed', 'Failed to archive server.'));
    } finally {
      setShowArchiveModal(false);
      setServerToArchive(null);
      setArchiveReasonInput('');
    }
  };

  const handleRestoreSingleServer = async (id: number) => {
    try {
      await restoreServer(id);
      toast.success(t('serverOrganization.toasts.restored', 'Server restored and returned to active dashboard.'));
      fetchData();
    } catch {
      toast.error(t('serverOrganization.toasts.restoreFailed', 'Failed to restore server.'));
    }
  };

  const handleMoveOrder = async (serverId: number, direction: 'up' | 'down') => {
    const activeServers = snapshot?.servers || [];
    const index = activeServers.findIndex((s: EnhancedServerInfo) => s.id === serverId);
    if (index === -1) return;

    const newIndex = direction === 'up' ? index - 1 : index + 1;
    if (newIndex < 0 || newIndex >= activeServers.length) return;

    const ids = activeServers.map((s: EnhancedServerInfo) => s.id);
    const temp = ids[index];
    ids[index] = ids[newIndex];
    ids[newIndex] = temp;

    try {
      await reorderServers(ids);
      toast.success(t('serverOrganization.toasts.orderUpdated', 'Sorting order updated.'));
      fetchData();
    } catch {
      toast.error(t('serverOrganization.toasts.orderFailed', 'Failed to update reordering sequence.'));
    }
  };

  return (
    <div className="space-y-6 pb-10">
      <PageHeader
        title={t('sidebar.serverOrganization', 'Server Organization')}
        subtitle={t(
          'serverOrganization.subtitle',
          'Group, customize display cards, pin favorite nodes, perform transaction-safe bulk editing, and audit server health.'
        )}
        icon={Folder}
        engine={engine}
        actions={
          <button
            type="button"
            onClick={() => void fetchData(true)}
            className="h-9 px-3.5 bg-[var(--bg-deep)] border border-[var(--border)] hover:bg-[var(--surface-hover)] transition-colors rounded-lg flex items-center gap-2 text-xs font-medium text-[var(--text-primary)] cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" strokeWidth={1.5} />
            <span>{t('serverOrganization.refreshDatabase', 'Refresh Database')}</span>
          </button>
        }
      />

      <FilterTabs
        engine={engine}
        value={activeTab}
        onChange={setActiveTab}
        items={[
          { id: 'folders', label: t('serverOrganization.tabs.folders', 'Folders & Placement'), icon: FolderOpen },
          { id: 'customizations', label: t('serverOrganization.tabs.customizations', 'Branding & Details'), icon: Palette },
          { id: 'bulk', label: t('serverOrganization.tabs.bulk', 'Bulk Safe Operations'), icon: CheckSquare },
          { id: 'archive', label: t('serverOrganization.tabs.archive', 'Archival Logs'), icon: Archive },
          { id: 'layouts', label: t('serverOrganization.tabs.layouts', 'Layout Metrics'), icon: BarChart2 },
        ]}
      />

      {loading ? (
        <div className="flex justify-center py-20">
          <RefreshCw className={cn('w-7 h-7 animate-spin', accentText)} strokeWidth={1.5} />
        </div>
      ) : (
        <div className="space-y-6">
          {/* FOLDERS TAB */}
          {activeTab === 'folders' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-[var(--text-primary)]">
                    {t('serverOrganization.folders.title', 'Hierarchy Trees')}
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingFolder(null);
                      setFolderForm({ name: '', description: '', color: '#f59e0b', icon: 'folder' });
                      setShowFolderModal(true);
                    }}
                    className={cn(
                      'h-9 px-3.5 rounded-lg flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer',
                      accentBtn
                    )}
                  >
                    <Plus className="w-4 h-4" strokeWidth={1.5} />
                    <span>{t('serverOrganization.folders.create', 'Create Category')}</span>
                  </button>
                </div>

                <div className="space-y-3">
                  {folders.length === 0 ? (
                    <div className="text-center py-12 bg-[var(--surface)] border border-dashed border-[var(--border)] rounded-xl">
                      <Folder className="w-10 h-10 text-[var(--text-muted)] mx-auto mb-3" strokeWidth={1.5} />
                      <h4 className="text-sm font-semibold text-[var(--text-primary)]">
                        {t('serverOrganization.folders.empty', 'No Folders Registered')}
                      </h4>
                      <p className="text-xs text-[var(--text-secondary)] mt-1">
                        {t('serverOrganization.folders.emptyDesc', 'Create a folder category first to arrange your nodes.')}
                      </p>
                    </div>
                  ) : (
                    folders.map((folder) => (
                      <div
                        key={folder.id}
                        className="bg-[var(--surface)] border border-[var(--border)] rounded-xl overflow-hidden"
                      >
                        <div
                          className="flex items-center justify-between p-4 bg-[var(--surface)] border-b border-[var(--border)]"
                          style={{ borderLeft: `4px solid ${folder.color || '#f59e0b'}` }}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                              style={{ backgroundColor: `${folder.color || '#f59e0b'}20` }}
                            >
                              <FolderOpen
                                className="w-4 h-4"
                                style={{ color: folder.color || '#f59e0b' }}
                                strokeWidth={1.5}
                              />
                            </div>
                            <div className="min-w-0">
                              <h4 className="text-sm font-semibold text-[var(--text-primary)] truncate">
                                {folder.name}
                              </h4>
                              {folder.description && (
                                <p className="text-xs text-[var(--text-secondary)] mt-0.5 truncate">
                                  {folder.description}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleEditFolder(folder)}
                              aria-label={t('common.edit', 'Edit')}
                              className="h-8 w-8 flex items-center justify-center hover:bg-[var(--surface-hover)] rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                            >
                              <Edit className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteFolder(folder.id)}
                              aria-label={t('common.delete', 'Delete')}
                              className="h-8 w-8 flex items-center justify-center hover:bg-rose-500/10 rounded-lg text-[var(--text-muted)] hover:text-rose-500 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                          </div>
                        </div>

                        <div className="p-4 bg-[var(--bg-deep)]">
                          <h5 className="text-xs font-medium text-[var(--text-muted)] mb-2.5">
                            {t('serverOrganization.folders.assignedNodes', 'Assigned Nodes')}
                          </h5>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                            {servers.map((server) => {
                              const snapServer = snapshot?.servers?.find((s: EnhancedServerInfo) => s.id === server.id);
                              const isAssigned = snapServer?.folderIds?.includes(folder.id);
                              return (
                                <div
                                  key={server.id}
                                  className={cn(
                                    'p-3 border rounded-lg flex items-center justify-between transition-colors bg-[var(--surface)]',
                                    isAssigned ? 'border-[var(--border-hover)]' : 'border-[var(--border)] opacity-65'
                                  )}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <Server className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                    <div className="truncate">
                                      <span className="text-xs font-medium text-[var(--text-primary)]">
                                        {snapServer?.customization?.displayName || server.name}
                                      </span>
                                      <span className="text-xs text-[var(--text-muted)] ml-1.5">
                                        ({t(`logs.serverStatus.${server.status}`, { defaultValue: server.status })})
                                      </span>
                                    </div>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => handleToggleServerFolder(server.id, folder.id, !!isAssigned)}
                                    className={cn(
                                      'h-7 px-2.5 text-xs font-medium rounded-md transition-colors cursor-pointer shrink-0 border',
                                      isAssigned
                                        ? 'bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-[#e5484d] border-rose-500/25'
                                        : 'bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] border-[var(--border)]'
                                    )}
                                  >
                                    {isAssigned
                                      ? t('serverOrganization.folders.eject', 'Eject')
                                      : t('serverOrganization.folders.assign', 'Assign')}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Side Info */}
              <div className="space-y-5">
                <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-3 flex items-center gap-2">
                    <Info className={cn('w-4 h-4', accentText)} strokeWidth={1.5} />
                    <span>{t('serverOrganization.guidelines.title', 'Arrangement Guidelines')}</span>
                  </h3>
                  <div className="text-xs text-[var(--text-secondary)] space-y-2.5 leading-relaxed">
                    <p>
                      {t(
                        'serverOrganization.guidelines.intro',
                        'Creating clear categorical folders makes it simple to manage extensive cluster networks.'
                      )}
                    </p>
                    <ul className="list-disc pl-4 space-y-1.5">
                      <li>
                        {t(
                          'serverOrganization.guidelines.tip1',
                          'Assign nodes to multiple folders depending on administrative hierarchies.'
                        )}
                      </li>
                      <li>
                        {t(
                          'serverOrganization.guidelines.tip2',
                          'Select unique colors per category folder to customize dashboard headers.'
                        )}
                      </li>
                      <li>
                        {t(
                          'serverOrganization.guidelines.tip3',
                          'Deleting folders will not modify or purge the underlying server files.'
                        )}
                      </li>
                    </ul>
                  </div>
                </div>

                <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-3.5">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                    <ArrowUpDown className={cn('w-4 h-4', accentText)} strokeWidth={1.5} />
                    <span>{t('serverOrganization.startupOrder.title', 'Global Startup Order')}</span>
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                    {t(
                      'serverOrganization.startupOrder.desc',
                      'Adjust the sequence for startup priorities across nodes. The Sequential Auto-Start Engine starts nodes from top to bottom.'
                    )}
                  </p>

                  <div className="space-y-2">
                    {(snapshot?.servers || []).map((server: EnhancedServerInfo, idx: number) => (
                      <div
                        key={server.id}
                        className="p-2.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">{idx + 1}.</span>
                          <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                            {server.customization?.displayName || server.name}
                          </span>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleMoveOrder(server.id, 'up')}
                            disabled={idx === 0}
                            aria-label="Move up"
                            className="h-6 w-6 flex items-center justify-center hover:bg-[var(--surface-hover)] rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                          >
                            <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.5} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveOrder(server.id, 'down')}
                            disabled={idx === (snapshot?.servers?.length || 1) - 1}
                            aria-label="Move down"
                            className="h-6 w-6 flex items-center justify-center hover:bg-[var(--surface-hover)] rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                          >
                            <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.5} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* CUSTOMIZATIONS TAB */}
          {activeTab === 'customizations' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="space-y-3">
                <h3 className="text-xs font-semibold text-[var(--text-muted)]">
                  {t('serverOrganization.custom.selectNode', 'Select Server Node')}
                </h3>
                <div className="space-y-2">
                  {servers.map((server) => {
                    const cust = snapshot?.servers?.find((s: EnhancedServerInfo) => s.id === server.id)?.customization;
                    const isSelected = selectedCustomServer === server.id;

                    return (
                      <button
                        type="button"
                        key={server.id}
                        onClick={() => handleSelectCustomServer(server.id)}
                        className={cn(
                          'w-full p-3.5 border rounded-xl flex items-center justify-between text-left transition-colors cursor-pointer',
                          isSelected
                            ? theme.activeRow
                            : 'bg-[var(--surface)] border-[var(--border)] hover:border-[var(--border-hover)] hover:bg-[var(--surface-hover)]'
                        )}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className="w-3 h-3 rounded-full shrink-0"
                            style={{ backgroundColor: cust?.colorTag || '#64748B' }}
                          />
                          <div className="min-w-0">
                            <h4 className="text-sm font-medium text-[var(--text-primary)] truncate">
                              {cust?.displayName || server.name}
                            </h4>
                            <p className="text-xs text-[var(--text-muted)] mt-0.5 truncate">
                              {t('serverOrganization.custom.originalName', {
                                name: server.name,
                                defaultValue: `Original Name: ${server.name}`,
                              })}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {cust?.favorite && <Heart className="w-3.5 h-3.5 text-rose-500 fill-rose-500" strokeWidth={1.5} />}
                          {cust?.isPinned && <Bookmark className={cn('w-3.5 h-3.5', accentText)} strokeWidth={1.5} />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-2">
                {selectedCustomServer ? (
                  <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6 space-y-5">
                    <div className="border-b border-[var(--border)] pb-4">
                      <h3 className="text-base font-semibold text-[var(--text-primary)]">
                        {t('serverOrganization.custom.title', 'Card Customization')}
                      </h3>
                      <p className="text-xs text-[var(--text-secondary)] mt-1">
                        {t(
                          'serverOrganization.custom.desc',
                          'Configure metadata, color-coded tags, and customized banners for this server node.'
                        )}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <label className="text-xs text-[var(--text-secondary)] font-medium block">
                          {t('serverOrganization.custom.displayName', 'Display Name Override')}
                        </label>
                        <input
                          type="text"
                          value={customForm.displayName}
                          onChange={(e) => setCustomForm({ ...customForm, displayName: e.target.value })}
                          className="w-full h-10 px-3.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg focus:outline-none focus:border-[var(--border-hover)] text-[var(--text-primary)] text-sm"
                          placeholder={t('serverOrganization.custom.displayNamePlaceholder', 'e.g. [US] PVP Cluster')}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-xs text-[var(--text-secondary)] font-medium block">
                          {t('serverOrganization.custom.colorTag', 'Color Indicator Tag')}
                        </label>
                        <div className="flex gap-2">
                          <input
                            type="color"
                            value={customForm.colorTag}
                            onChange={(e) => setCustomForm({ ...customForm, colorTag: e.target.value })}
                            className="w-10 h-10 bg-transparent border-0 cursor-pointer rounded"
                          />
                          <input
                            type="text"
                            value={customForm.colorTag}
                            onChange={(e) => setCustomForm({ ...customForm, colorTag: e.target.value })}
                            className="flex-1 h-10 px-3.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg focus:outline-none text-[var(--text-primary)] text-sm font-mono"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-xs text-[var(--text-secondary)] font-medium block">
                          {t('serverOrganization.custom.iconUrl', 'Custom Icon URL')}
                        </label>
                        <input
                          type="text"
                          value={customForm.customIcon}
                          onChange={(e) => setCustomForm({ ...customForm, customIcon: e.target.value })}
                          className="w-full h-10 px-3.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg focus:outline-none focus:border-[var(--border-hover)] text-[var(--text-primary)] text-sm"
                          placeholder="https://example.com/icon.png"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-xs text-[var(--text-secondary)] font-medium block">
                          {t('serverOrganization.custom.bannerUrl', 'Custom Banner Card URL')}
                        </label>
                        <input
                          type="text"
                          value={customForm.customBanner}
                          onChange={(e) => setCustomForm({ ...customForm, customBanner: e.target.value })}
                          className="w-full h-10 px-3.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg focus:outline-none focus:border-[var(--border-hover)] text-[var(--text-primary)] text-sm"
                          placeholder="https://example.com/banner.png"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-6 p-4 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl">
                      <label className="flex items-center gap-3 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={customForm.isPinned}
                          onChange={(e) => setCustomForm({ ...customForm, isPinned: e.target.checked })}
                          className="w-4 h-4 rounded accent-amber-500"
                        />
                        <div>
                          <span className="text-xs font-medium text-[var(--text-primary)] block">
                            {t('serverOrganization.custom.pinTop', 'Pin Favorite to Top')}
                          </span>
                          <span className="text-xs text-[var(--text-muted)]">
                            {t('serverOrganization.custom.pinTopDesc', 'Node will stay pinned above regular lists.')}
                          </span>
                        </div>
                      </label>

                      <label className="flex items-center gap-3 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={customForm.favorite}
                          onChange={(e) => setCustomForm({ ...customForm, favorite: e.target.checked })}
                          className="w-4 h-4 rounded accent-amber-500"
                        />
                        <div>
                          <span className="text-xs font-medium text-[var(--text-primary)] block">
                            {t('serverOrganization.custom.heart', 'Heart Node')}
                          </span>
                          <span className="text-xs text-[var(--text-muted)]">
                            {t('serverOrganization.custom.heartDesc', 'Mark node with a quick favorite indicator.')}
                          </span>
                        </div>
                      </label>
                    </div>

                    <div className="space-y-2.5">
                      <label className="text-xs text-[var(--text-secondary)] font-medium block">
                        {t('serverOrganization.custom.tags', 'Custom Tags')}
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {customForm.tags.length === 0 ? (
                          <span className="text-xs text-[var(--text-muted)]">
                            {t('serverOrganization.custom.noTags', 'No tags assigned. Add some below.')}
                          </span>
                        ) : (
                          customForm.tags.map((tag) => (
                            <span
                              key={tag}
                              className="px-2.5 py-1 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-xs text-[var(--text-secondary)] flex items-center gap-1.5"
                            >
                              <span>{tag}</span>
                              <button
                                type="button"
                                onClick={() => handleRemoveTag(tag)}
                                aria-label="Remove tag"
                                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                              >
                                <X className="w-3 h-3" strokeWidth={1.5} />
                              </button>
                            </span>
                          ))
                        )}
                      </div>

                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={customForm.newTag}
                          onChange={(e) => setCustomForm({ ...customForm, newTag: e.target.value })}
                          className="h-9 px-3.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg focus:outline-none focus:border-[var(--border-hover)] text-[var(--text-primary)] text-xs flex-1 max-w-xs"
                          placeholder={t('serverOrganization.custom.tagPlaceholder', 'e.g. cluster-alpha')}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddTag();
                            }
                          }}
                        />
                        <button
                          type="button"
                          onClick={handleAddTag}
                          className="h-9 px-3.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] rounded-lg text-xs font-medium text-[var(--text-primary)] cursor-pointer"
                        >
                          {t('serverOrganization.custom.addTag', 'Add Tag')}
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs text-[var(--text-secondary)] font-medium block">
                        {t('serverOrganization.custom.notes', 'Internal Admin Notes')}
                      </label>
                      <textarea
                        value={customForm.notes}
                        onChange={(e) => setCustomForm({ ...customForm, notes: e.target.value })}
                        className="w-full h-24 p-3.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg focus:outline-none focus:border-[var(--border-hover)] text-[var(--text-primary)] text-sm"
                        placeholder={t(
                          'serverOrganization.custom.notesPlaceholder',
                          'Write setup schedules, cluster notes, map keys...'
                        )}
                      />
                    </div>

                    <div className="flex justify-end gap-3 pt-4 border-t border-[var(--border)]">
                      <button
                        type="button"
                        onClick={handleSaveCustomization}
                        className={cn('h-9 px-5 rounded-lg text-xs font-medium transition-colors cursor-pointer', accentBtn)}
                      >
                        {t('ase.serverOrganization.saveConfig', 'Save Configuration')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="text-center py-24 bg-[var(--surface)] border border-dashed border-[var(--border)] rounded-xl flex flex-col justify-center items-center">
                    <Palette className="w-10 h-10 text-[var(--text-muted)] mb-3" strokeWidth={1.5} />
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                      {t('serverOrganization.custom.emptyTitle', 'Select a Node to Edit Customization')}
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)] max-w-xs mt-1">
                      {t(
                        'serverOrganization.custom.emptyDesc',
                        'Configure individual server labels, custom banners, custom tag styles, and admin notes.'
                      )}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* BULK OPERATIONS TAB */}
          {activeTab === 'bulk' && (
            <div className="space-y-5">
              <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div>
                    <h3 className="text-base font-semibold text-[var(--text-primary)]">
                      {t('serverOrganization.bulk.title', 'Bulk Server Selection')}
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                      {t(
                        'serverOrganization.bulk.desc',
                        'Select multiple servers and apply bulk actions under transactional rollback protection.'
                      )}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleToggleSelectAll}
                    className="h-9 px-3.5 bg-[var(--bg-deep)] border border-[var(--border)] hover:bg-[var(--surface-hover)] transition-colors rounded-lg text-xs font-medium text-[var(--text-primary)] cursor-pointer self-start md:self-auto"
                  >
                    {selectedServers.length === servers.length && servers.length > 0
                      ? t('common.deselectAll', 'Deselect All')
                      : t('common.selectAll', 'Select All')}
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                  {servers.map((server) => {
                    const isChecked = selectedServers.includes(server.id);
                    const snapServer = snapshot?.servers?.find((s: EnhancedServerInfo) => s.id === server.id);
                    return (
                      <label
                        key={server.id}
                        className={cn(
                          'p-3 border rounded-xl flex items-center gap-3 cursor-pointer transition-colors',
                          isChecked
                            ? theme.activeRow
                            : 'bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)]'
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleSelectServer(server.id)}
                          className="w-4 h-4 rounded accent-amber-500 shrink-0"
                        />
                        <div className="min-w-0">
                          <span className="text-xs font-medium text-[var(--text-primary)] block truncate">
                            {snapServer?.customization?.displayName || server.name}
                          </span>
                          <span className="text-xs text-[var(--text-muted)] truncate block">
                            {t('serverOrganization.bulk.status', {
                              defaultValue: 'Status: {{status}}',
                              status: server.status,
                            })}
                          </span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {selectedServers.length > 0 && (
                <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-5">
                  <div className="border-b border-[var(--border)] pb-3.5">
                    <h3 className="text-base font-semibold text-[var(--text-primary)]">
                      {t('serverOrganization.bulk.configure', 'Configure Bulk Action')}
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                      {t('serverOrganization.bulk.applyTo', {
                        count: selectedServers.length,
                        defaultValue: `Apply updates to all ${selectedServers.length} selected nodes.`,
                      })}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2.5">
                    {(
                      [
                        { id: 'move', label: t('serverOrganization.bulk.actions.move', 'Move to Category Folder'), icon: FolderOpen },
                        { id: 'tag', label: t('serverOrganization.bulk.actions.tag', 'Apply Tags'), icon: Tag },
                        { id: 'color', label: t('serverOrganization.bulk.actions.color', 'Apply Color Indicator'), icon: Palette },
                        { id: 'archive', label: t('serverOrganization.bulk.actions.archive', 'Archive Nodes'), icon: Archive },
                      ] as const
                    ).map((act) => (
                      <button
                        type="button"
                        key={act.id}
                        onClick={() => setBulkAction(act.id)}
                        className={cn(
                          'flex items-center gap-2 h-9 px-3.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer',
                          bulkAction === act.id
                            ? theme.activeRow
                            : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                        )}
                      >
                        <act.icon className="w-4 h-4" strokeWidth={1.5} />
                        <span>{act.label}</span>
                      </button>
                    ))}
                  </div>

                  {bulkAction === 'move' && (
                    <div className="space-y-1.5 max-w-sm">
                      <label className="text-xs text-[var(--text-secondary)] font-medium block">
                        {t('serverOrganization.bulk.targetFolder', 'Target Folder Category')}
                      </label>
                      <select
                        value={bulkFolder}
                        onChange={(e) => setBulkFolder(Number(e.target.value))}
                        className="w-full h-10 px-3.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg focus:outline-none text-[var(--text-primary)] text-sm"
                      >
                        <option value={0}>
                          {t('ase.serverOrganization.selectTargetCategory', '-- Select target category --')}
                        </option>
                        {folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {bulkAction === 'tag' && (
                    <div className="space-y-1.5 max-w-sm">
                      <label className="text-xs text-[var(--text-secondary)] font-medium block">
                        {t('serverOrganization.bulk.tagsLabel', 'Custom Tags (comma separated)')}
                      </label>
                      <input
                        type="text"
                        value={bulkTags}
                        onChange={(e) => setBulkTags(e.target.value)}
                        className="w-full h-10 px-3.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg focus:outline-none text-[var(--text-primary)] text-sm"
                        placeholder={t('serverOrganization.bulk.tagsPlaceholder', 'e.g. cluster-beta, new-season, pvp')}
                      />
                    </div>
                  )}

                  {bulkAction === 'color' && (
                    <div className="space-y-1.5 max-w-sm">
                      <label className="text-xs text-[var(--text-secondary)] font-medium block">
                        {t('serverOrganization.bulk.colorLabel', 'Color Indicator')}
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="color"
                          value={bulkColor}
                          onChange={(e) => setBulkColor(e.target.value)}
                          className="w-10 h-10 bg-transparent border-0 cursor-pointer rounded"
                        />
                        <input
                          type="text"
                          value={bulkColor}
                          onChange={(e) => setBulkColor(e.target.value)}
                          className="flex-1 h-10 px-3.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg focus:outline-none text-[var(--text-primary)] text-sm font-mono"
                        />
                      </div>
                    </div>
                  )}

                  {bulkAction === 'archive' && (
                    <div className="space-y-1.5 max-w-md">
                      <label className="text-xs text-[var(--text-secondary)] font-medium block">
                        {t('serverOrganization.bulk.reasonLabel', 'Reason for Archiving')}
                      </label>
                      <input
                        type="text"
                        value={bulkArchiveReason}
                        onChange={(e) => setBulkArchiveReason(e.target.value)}
                        className="w-full h-10 px-3.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg focus:outline-none text-[var(--text-primary)] text-sm"
                        placeholder={t(
                          'serverOrganization.bulk.reasonPlaceholder',
                          'e.g. End of PVP Season 3, merging with Cluster Beta'
                        )}
                      />
                    </div>
                  )}

                  {bulkAction && (
                    <div className="flex justify-end gap-3 pt-4 border-t border-[var(--border)]">
                      <button
                        type="button"
                        onClick={handleExecuteBulkAction}
                        className={cn(
                          'h-9 px-4 rounded-lg text-xs font-medium transition-colors cursor-pointer',
                          accentBtn
                        )}
                      >
                        {t('serverOrganization.bulk.execute', 'Execute Operation Safely')}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ARCHIVE LOGS TAB */}
          {activeTab === 'archive' && (
            <div className="space-y-5">
              <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5">
                <h3 className="text-xs font-semibold text-[var(--text-muted)] mb-3">
                  {t('serverOrganization.archive.quickTitle', 'Quick Archival Manager')}
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {servers.map((server) => (
                    <div
                      key={server.id}
                      className="p-3 border border-[var(--border)] bg-[var(--bg-deep)] rounded-lg flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <span className="text-xs font-medium text-[var(--text-primary)] block truncate">
                          {snapshot?.servers?.find((s: EnhancedServerInfo) => s.id === server.id)?.customization?.displayName ||
                            server.name}
                        </span>
                        <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
                          {t('serverOrganization.archive.originalId', {
                            id: server.id,
                            defaultValue: 'Original Node ID: {{id}}',
                          })}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleArchiveSingleServer(server.id)}
                        className="h-8 w-8 flex items-center justify-center hover:bg-rose-500/10 rounded-lg text-[var(--text-muted)] hover:text-rose-500 transition-colors cursor-pointer shrink-0"
                        title={t('serverOrganization.archive.modalTitle', 'Archive Server Node')}
                      >
                        <Archive className="w-4 h-4" strokeWidth={1.5} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-4">
                <div>
                  <h3 className="text-base font-semibold text-[var(--text-primary)]">
                    {t('serverOrganization.archive.registryTitle', 'Archived Servers Registry')}
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    {t(
                      'serverOrganization.archive.registryDesc',
                      'Archived servers have their auto-start sequences bypassed to conserve memory.'
                    )}
                  </p>
                </div>

                <div className="space-y-3">
                  {archived.length === 0 ? (
                    <div className="text-center py-12 bg-[var(--bg-deep)] border border-dashed border-[var(--border)] rounded-xl">
                      <Archive className="w-10 h-10 text-[var(--text-muted)] mx-auto mb-3" strokeWidth={1.5} />
                      <h4 className="text-sm font-semibold text-[var(--text-primary)]">
                        {t('serverOrganization.archive.emptyTitle', 'Archived Registry Clear')}
                      </h4>
                      <p className="text-xs text-[var(--text-secondary)] mt-1">
                        {t(
                          'serverOrganization.archive.emptyDesc',
                          'No server nodes are currently parked in the archives.'
                        )}
                      </p>
                    </div>
                  ) : (
                    archived.map((arc) => (
                      <div
                        key={arc.id}
                        className="p-4 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl flex flex-col md:flex-row md:items-center justify-between gap-4"
                      >
                        <div className="space-y-1">
                          <span className="text-sm font-semibold text-[var(--text-primary)] block font-mono">
                            {t('serverOrganization.archive.nodeId', {
                              id: arc.serverId,
                              defaultValue: 'Server Node ID: {{id}}',
                            })}
                          </span>
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
                            <span className="font-mono tabular-nums">
                              {t('serverOrganization.archive.archivedAt', {
                                date: arc.archivedAt,
                                defaultValue: 'Archived At: {{date}}',
                              })}
                            </span>
                            {arc.archiveReason && (
                              <span>
                                {t('serverOrganization.archive.reason', {
                                  reason: arc.archiveReason,
                                  defaultValue: 'Reason: {{reason}}',
                                })}
                              </span>
                            )}
                            {arc.notes && (
                              <span>
                                {t('serverOrganization.archive.notes', {
                                  notes: arc.notes,
                                  defaultValue: 'Notes: {{notes}}',
                                })}
                              </span>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleRestoreSingleServer(arc.serverId)}
                          className={cn(
                            'h-9 px-3.5 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer shrink-0',
                            accentBtn
                          )}
                        >
                          <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
                          <span>{t('serverOrganization.archive.restore', 'Restore Node')}</span>
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* LAYOUTS & STATS TAB */}
          {activeTab === 'layouts' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 space-y-5">
                <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5">
                  <h3 className="text-base font-semibold text-[var(--text-primary)] mb-4">
                    {t('serverOrganization.layouts.summary', 'Dashboard Analytics Summary')}
                  </h3>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
                    <StatTile
                      label={t('serverOrganization.layouts.totalServers', 'Total Servers')}
                      value={snapshot?.statistics?.totalServers || servers.length}
                      className="bg-[var(--bg-deep)]"
                    />
                    <StatTile
                      label={t('serverOrganization.layouts.activeNodes', 'Active Nodes')}
                      value={snapshot?.statistics?.activeServers || servers.length}
                      tone="positive"
                      className="bg-[var(--bg-deep)]"
                    />
                    <StatTile
                      label={t('serverOrganization.layouts.archivedNodes', 'Archived Nodes')}
                      value={snapshot?.statistics?.archivedServers || archived.length}
                      tone="danger"
                      className="bg-[var(--bg-deep)]"
                    />
                    <StatTile
                      label={t('serverOrganization.layouts.activeUptime', 'Active Uptime')}
                      value={t('serverOrganization.layouts.hours', {
                        hours: snapshot?.statistics?.totalUptimeHours || 0,
                        defaultValue: `${snapshot?.statistics?.totalUptimeHours || 0} hrs`,
                      })}
                      tone="ase"
                      className="bg-[var(--bg-deep)]"
                    />
                  </div>
                </div>

                <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-3.5">
                  <h3 className="text-base font-semibold text-[var(--text-primary)]">
                    {t('serverOrganization.layouts.mapDistribution', 'Active Map Distribution')}
                  </h3>
                  <div className="space-y-2">
                    {Object.entries(snapshot?.statistics?.serverCountByMap || {}).map(([map, count]) => (
                      <div
                        key={map}
                        className="flex items-center justify-between p-2.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg"
                      >
                        <span className="text-xs font-medium text-[var(--text-primary)]">{String(map)}</span>
                        <span
                          className={cn(
                            'px-2 py-0.5 border text-xs font-mono tabular-nums font-medium rounded-[6px]',
                            theme.accentSoftBg,
                            theme.accentBorder,
                            accentText
                          )}
                        >
                          {t('serverOrganization.layouts.nodes', {
                            count: Number(count),
                            defaultValue: `${String(count)} nodes`,
                          })}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-3.5">
                <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                  <LayoutGrid className={cn('w-4 h-4', accentText)} strokeWidth={1.5} />
                  <span>{t('serverOrganization.layouts.customLayouts', 'Dashboard Custom Layouts')}</span>
                </h3>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {t(
                    'serverOrganization.layouts.customLayoutsDesc',
                    'Select and save custom views for the main dashboard display cards.'
                  )}
                </p>

                <div className="space-y-2">
                  {[
                    {
                      id: 'grid',
                      label: t('serverOrganization.layouts.grid', 'Grid Matrix'),
                      desc: t('serverOrganization.layouts.gridDesc', 'Detailed cards in modern grids.'),
                    },
                    {
                      id: 'list',
                      label: t('serverOrganization.layouts.list', 'Classic List'),
                      desc: t('serverOrganization.layouts.listDesc', 'Chronological rows with action keys.'),
                    },
                    {
                      id: 'compact',
                      label: t('serverOrganization.layouts.compact', 'Compact Grid'),
                      desc: t('serverOrganization.layouts.compactDesc', 'Minimized row widgets without banners.'),
                    },
                  ].map((lay) => (
                    <div
                      key={lay.id}
                      className="p-3 border border-[var(--border)] bg-[var(--bg-deep)] rounded-lg flex items-center justify-between hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
                    >
                      <div>
                        <span className="text-xs font-medium text-[var(--text-primary)] block">{lay.label}</span>
                        <span className="text-xs text-[var(--text-muted)]">{lay.desc}</span>
                      </div>
                      <div className="w-4 h-4 rounded-full border border-[var(--border-hover)] flex items-center justify-center shrink-0">
                        {lay.id === 'grid' && <div className={cn('w-2 h-2 rounded-full', accentProgress)} />}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* CREATE/EDIT FOLDER MODAL */}
      <AnimatePresence>
        {showFolderModal && (
          <div
            className="fixed inset-0 bg-black/65 z-[999] flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
          >
            <motion.div
              initial={{ scale: 0.98, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.98, opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="w-full max-w-md bg-[var(--surface)] border border-[var(--border-hover)] rounded-2xl overflow-hidden shadow-xl"
            >
              <div className="p-5 border-b border-[var(--border)] bg-[var(--bg-deep)] flex items-center justify-between">
                <h4 className="text-base font-semibold text-[var(--text-primary)]">
                  {editingFolder
                    ? t('serverOrganization.folderModal.editTitle', 'Edit Folder Category')
                    : t('serverOrganization.folderModal.createTitle', 'Create Folder Category')}
                </h4>
                <button
                  type="button"
                  onClick={() => setShowFolderModal(false)}
                  aria-label={t('common.close', 'Close')}
                  className="h-8 w-8 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <X className="w-4 h-4" strokeWidth={1.5} />
                </button>
              </div>

              <form onSubmit={handleSaveFolder} className="p-5 space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs text-[var(--text-secondary)] font-medium block">
                    {t('modOrganization.categoryName', 'Category Name')}
                  </label>
                  <input
                    type="text"
                    required
                    value={folderForm.name}
                    onChange={(e) => setFolderForm({ ...folderForm, name: e.target.value })}
                    className="w-full h-10 px-3.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg focus:outline-none focus:border-[var(--border-hover)] text-[var(--text-primary)] text-sm"
                    placeholder={t('serverOrganization.folderModal.namePlaceholder', 'e.g. Cluster Alpha PVP')}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs text-[var(--text-secondary)] font-medium block">
                    {t('common.description', 'Description')}
                  </label>
                  <input
                    type="text"
                    value={folderForm.description}
                    onChange={(e) => setFolderForm({ ...folderForm, description: e.target.value })}
                    className="w-full h-10 px-3.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg focus:outline-none focus:border-[var(--border-hover)] text-[var(--text-primary)] text-sm"
                    placeholder={t(
                      'serverOrganization.folderModal.descPlaceholder',
                      'e.g. Primary cluster containing Ragnarok'
                    )}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs text-[var(--text-secondary)] font-medium block">
                    {t('serverOrganization.folderModal.color', 'Category Color')}
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="color"
                      value={folderForm.color}
                      onChange={(e) => setFolderForm({ ...folderForm, color: e.target.value })}
                      className="w-10 h-10 bg-transparent border-0 cursor-pointer rounded"
                    />
                    <input
                      type="text"
                      value={folderForm.color}
                      onChange={(e) => setFolderForm({ ...folderForm, color: e.target.value })}
                      className="flex-1 h-10 px-3.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg focus:outline-none text-[var(--text-primary)] text-sm font-mono"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2.5 pt-4 border-t border-[var(--border)]">
                  <button
                    type="button"
                    onClick={() => setShowFolderModal(false)}
                    className="h-9 px-4 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] rounded-lg text-xs font-medium text-[var(--text-secondary)] cursor-pointer"
                  >
                    {t('common.cancel', 'Cancel')}
                  </button>
                  <button
                    type="submit"
                    className={cn(
                      'h-9 px-4 rounded-lg text-xs font-medium transition-colors cursor-pointer',
                      accentBtn
                    )}
                  >
                    {t('serverOrganization.folderModal.save', 'Save Category')}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}

        {showDeleteFolderModal && (
          <div
            className="fixed inset-0 bg-black/65 z-[999] flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
          >
            <motion.div
              initial={{ scale: 0.98, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.98, opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="w-full max-w-md bg-[var(--surface)] border border-[var(--border-hover)] rounded-2xl overflow-hidden shadow-xl p-6 space-y-5"
            >
              <div className="flex items-center gap-3.5">
                <div className="w-10 h-10 bg-rose-500/12 rounded-xl border border-rose-500/25 text-rose-600 dark:text-[#e5484d] flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" strokeWidth={1.5} />
                </div>
                <div>
                  <h4 className="text-base font-semibold text-[var(--text-primary)]">
                    {t('modOrganization.deleteCategory', 'Delete Category')}
                  </h4>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    {t('confirmDialog.cannotUndo', 'This action cannot be undone.')}
                  </p>
                </div>
              </div>

              <p className="text-xs text-[var(--text-secondary)] leading-relaxed bg-[var(--bg-deep)] p-4 border border-[var(--border)] rounded-xl">
                {t(
                  'serverOrganization.deleteModal.body',
                  'Are you sure you want to delete this folder category? Assigned servers will move to the unassigned list. Server files and configurations will not be deleted.'
                )}
              </p>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => {
                    setShowDeleteFolderModal(false);
                    setFolderToDelete(null);
                  }}
                  className="h-9 px-4 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] rounded-lg text-xs font-medium text-[var(--text-secondary)] transition-colors cursor-pointer"
                >
                  {t('common.cancel', 'Cancel')}
                </button>
                <button
                  type="button"
                  onClick={confirmDeleteFolder}
                  className="h-9 px-4 bg-[#e5484d] hover:bg-rose-500 text-white font-medium rounded-lg text-xs transition-colors cursor-pointer"
                >
                  {t('modOrganization.deleteCategory', 'Delete Category')}
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {showArchiveModal && (
          <div
            className="fixed inset-0 bg-black/65 z-[999] flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
          >
            <motion.div
              initial={{ scale: 0.98, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.98, opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="w-full max-w-md bg-[var(--surface)] border border-[var(--border-hover)] rounded-2xl overflow-hidden shadow-xl p-6 space-y-5"
            >
              <div className="flex items-center gap-3.5">
                <div
                  className={cn(
                    'w-10 h-10 rounded-xl border flex items-center justify-center shrink-0',
                    theme.accentSoftBg,
                    theme.accentBorder,
                    accentText
                  )}
                >
                  <Archive className="w-5 h-5" strokeWidth={1.5} />
                </div>
                <div>
                  <h4 className="text-base font-semibold text-[var(--text-primary)]">
                    {t('serverOrganization.archive.modalTitle', 'Archive Server Node')}
                  </h4>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    {t('serverOrganization.archive.modalSubtitle', 'Optimize active system capacity.')}
                  </p>
                </div>
              </div>

              <p className="text-xs text-[var(--text-secondary)] leading-relaxed bg-[var(--bg-deep)] p-4 border border-[var(--border)] rounded-xl">
                {t(
                  'serverOrganization.archive.modalBody',
                  'Bypasses sequential startup routines for inactive periods. Please specify a reason for archiving below.'
                )}
              </p>

              <div className="space-y-1.5">
                <label className="text-xs text-[var(--text-secondary)] font-medium block">
                  {t('serverOrganization.archive.reasonOptional', 'Reason (Optional)')}
                </label>
                <input
                  type="text"
                  value={archiveReasonInput}
                  onChange={(e) => setArchiveReasonInput(e.target.value)}
                  className="w-full h-10 px-3.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg focus:outline-none focus:border-[var(--border-hover)] text-[var(--text-primary)] text-sm"
                  placeholder={t(
                    'serverOrganization.archive.reasonPlaceholder',
                    'e.g. Inactive season, offline maintenance'
                  )}
                  autoFocus
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => {
                    setShowArchiveModal(false);
                    setServerToArchive(null);
                    setArchiveReasonInput('');
                  }}
                  className="h-9 px-4 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] rounded-lg text-xs font-medium text-[var(--text-secondary)] transition-colors cursor-pointer"
                >
                  {t('common.cancel', 'Cancel')}
                </button>
                <button
                  type="button"
                  onClick={confirmArchiveServer}
                  className={cn(
                    'h-9 px-4 rounded-lg text-xs font-medium transition-colors cursor-pointer',
                    accentBtn
                  )}
                >
                  {t('serverOrganization.archive.confirm', 'Archive Node')}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
