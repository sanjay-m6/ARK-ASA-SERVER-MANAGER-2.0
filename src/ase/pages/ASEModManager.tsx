import { useState, useEffect, useMemo } from 'react';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import { createPortal } from 'react-dom';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { 
  Puzzle, Search, Download, ExternalLink, Trash2, 
  CheckCircle2, AlertCircle, Loader2, X, Copy, ArrowUp, ArrowDown, 
  CheckSquare, Square, ChevronUp, ChevronDown, Layers, PlusCircle, RefreshCw,
  GripVertical, Undo, Redo, Pin, Wrench, Globe, Flame,
  User, HardDrive, Users, FolderOpen, Terminal, ShieldCheck
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import i18n from 'i18next';
import { motion, AnimatePresence } from 'framer-motion';
import { useAseModStore } from '../stores/aseModStore';
import { useAseServerStore } from '../stores/aseServerStore';
import ModOrganizationBar from '../../components/mods/ModOrganizationBar';
import ModCategorySelector from '../../components/mods/ModCategorySelector';
import { useModOrganizationStore } from '../../stores/modOrganizationStore';

import { 
  searchWorkshop, downloadWorkshopMod, removeWorkshopMod, 
  toggleAseMod, updateAseModOrder 
} from '../utils/aseCommands';

const UNSLOP_EASE = [0.22, 1, 0.36, 1] as const;


const getModImageSrc = (mod: any) => {
  if (!mod) return '';
  if (mod.cachedImageUrl) {
    try {
      return convertFileSrc(mod.cachedImageUrl);
    } catch (e) {
      console.error("Failed to convert cached image path:", e);
    }
  }
  return mod.previewUrl || '';
};

const resolveModDetails = (mod: any) => {
  if (!mod) return { name: '', description: '', previewUrl: '', remotePreviewUrl: '' };
  
  let name = mod.name;
  if (!name || name.startsWith('Workshop Mod #')) {
    name = `Workshop Mod #${mod.workshopId}`;
  }
  
  const description = mod.description || 'No description available on Steam Workshop.';
  const previewUrl = getModImageSrc(mod);
  const remotePreviewUrl = mod.remotePreviewUrl || mod.previewUrl || '';
  const author = mod.author || i18n.t('ase.modManager.steamModAuthor', 'Steam Mod Author');
  const fileSize = mod.fileSize || 0;
  const subscribers = mod.subscribers || mod.subscriberCount || 0;
  const tags = mod.tags || [];

  return {
    ...mod,
    name,
    description,
    previewUrl,
    remotePreviewUrl,
    author,
    fileSize,
    subscribers,
    tags
  };
};

const ModImage = ({ mod, className }: { mod: any; className?: string }) => {
  const resolved = resolveModDetails(mod);
  const [src, setSrc] = useState(resolved.previewUrl || '');
  const [fallbackAttempted, setFallbackAttempted] = useState(false);

  useEffect(() => {
    setSrc(resolved.previewUrl || '');
    setFallbackAttempted(false);
  }, [resolved.previewUrl]);

  const handleError = () => {
    if (!fallbackAttempted && resolved.remotePreviewUrl && src !== resolved.remotePreviewUrl) {
      setSrc(resolved.remotePreviewUrl);
      setFallbackAttempted(true);
    } else {
      setSrc('');
    }
  };

  if (!src) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[var(--bg-deep)] relative overflow-hidden">
        <Puzzle className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
      </div>
    );
  }

  return (
    <img 
      src={src} 
      alt="Mod Thumbnail" 
      className={className} 
      onError={handleError} 
    />
  );
};

export default function ASEModManager() {
  const { t } = useTranslation();
  const { servers, activeServer } = useAseServerStore();
  const { 
    installedMods, 
    searchResults, 
    isSearching, 
    setSearchResults, 
    setIsSearching, 
    refreshInstalledMods,
    installingQueue,
    addToQueue,
    updateQueueStatus,
    removeFromQueue,
    clearQueue,
    setIsInstalling
  } = useAseModStore();

  const { categories: orgCategories, activeCategoryId, isModInCategory } = useModOrganizationStore();

  const [query, setQuery] = useState('');
  const [installedFilter, setInstalledFilter] = useState('');



  const [selectedServer, setSelectedServer] = useState<number | null>(() => activeServer?.id || null);

  useEffect(() => {
    if (activeServer) {
      setSelectedServer(activeServer.id);
      refreshInstalledMods(activeServer.id);
    }
  }, [activeServer]);
  const [selectedModDetail, setSelectedModDetail] = useState<any | null>(null);

  const [activeTab, setActiveTab] = useState<'available' | 'installed' | 'logs'>('available');
  const { downloadLogs } = useAseModStore();
  const [selectedLogModId, setSelectedLogModId] = useState<string>('');

  // Diagnostics state
  const [showDiagnosticModal, setShowDiagnosticModal] = useState(false);
  const [isDiagnosing, setIsDiagnosing] = useState(false);
  const [diagnosticResult, setDiagnosticResult] = useState<any>(null);

  // Auto-select active downloading mod or first mod with logs
  useEffect(() => {
    const logKeys = Object.keys(downloadLogs);
    if (logKeys.length > 0 && (!selectedLogModId || !logKeys.includes(selectedLogModId))) {
      const activeDownloading = Object.values(installingQueue).find(
        m => m.status === 'downloading' || m.status === 'extracting'
      );
      if (activeDownloading) {
        setSelectedLogModId(activeDownloading.workshopId);
      } else {
        setSelectedLogModId(logKeys[0]);
      }
    }
  }, [downloadLogs, installingQueue, selectedLogModId]);
  
  // Selection & Manual Mod installation states
  const [selectedModIds, setSelectedModIds] = useState<string[]>([]);
  const [manualModId, setManualModId] = useState('');
  const [queueState, setQueueState] = useState<'minimized' | 'collapsed' | 'expanded'>('expanded');
  const [discoverCategory, setDiscoverCategory] = useState<string>('Featured');

  // Real-time Steam storefront states
  const [storefrontMods, setStorefrontMods] = useState<any[]>([]);
  const [isLoadingStorefront, setIsLoadingStorefront] = useState(false);
  const [visibleModsCount, setVisibleModsCount] = useState(20);


  // Drag and Drop reordering states (managed by @hello-pangea/dnd)

  // Undo/Redo stacks for load order
  const [undoHistory, setUndoHistory] = useState<string[][]>([]);
  const [redoHistory, setRedoHistory] = useState<string[][]>([]);

  // Sorting and Pinning (Favorite) states
  const [sortOrder, setSortOrder] = useState<'load_order' | 'name' | 'size'>('load_order');
  const [pinnedModIds, setPinnedModIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('ase_pinned_mods');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [expandedModId, setExpandedModId] = useState<string | null>(null);

  const handleTogglePin = (workshopId: string) => {
    setPinnedModIds(prev => {
      const next = prev.includes(workshopId) 
        ? prev.filter(id => id !== workshopId) 
        : [...prev, workshopId];
      localStorage.setItem('ase_pinned_mods', JSON.stringify(next));
      return next;
    });
  };
  const [isRepairing, setIsRepairing] = useState(false);


  const handleRepairMod = async (workshopId: string, forceRedownload: boolean = false) => {
    if (!selectedServer) return;
    setIsRepairing(true);
    try {
      if (forceRedownload) {
        const { forceDownloadAseMod } = await import('../utils/aseCommands');
        toast(t('ase.modManager.redownloading', 'Force redownloading and extracting mod files'));
        await forceDownloadAseMod(selectedServer, workshopId);
        toast.success(t('ase.modManager.redownloaded', 'Mod redownloaded and reinstalled'));
        setSelectedModDetail(null);
        refreshInstalledMods(selectedServer);
      } else {
        const { repairAseMod } = await import('../utils/aseCommands');
        toast(t('ase.modManager.repairing', 'Running structural repair locally'));
        const report = await repairAseMod(selectedServer, workshopId);
        if (report.isValid) {
          toast.success(t('ase.modManager.repaired', 'Mod repaired and re-validated'));
        } else {
          toast.error(t('ase.modManager.repairIssues', 'Local repair completed, but some validation issues remain.'));
        }
        refreshInstalledMods(selectedServer);
      }
    } catch (error) {
      console.error('Failed to repair mod:', error);
      toast.error(t('ase.modManager.repairFailed', 'Failed to repair/reinstall mod.'));
    } finally {
      setIsRepairing(false);
    }
  };

  const handleValidateSpawns = async () => {
    if (!selectedServer) return;
    setIsDiagnosing(true);
    setShowDiagnosticModal(true);
    try {
      const result = await invoke('diagnose_spawn_issues', { serverId: selectedServer });
      setDiagnosticResult(result);
    } catch (error) {
      console.error('Failed to run diagnostics:', error);
      toast.error(t('ase.modManager.diagFailed', 'Failed to run spawn diagnostics.'));
      setShowDiagnosticModal(false);
    } finally {
      setIsDiagnosing(false);
    }
  };

  const handleOpenModFolder = async (workshopId: string) => {
    if (!selectedServer) return;
    const serverObj = servers.find(s => s.id === selectedServer);
    if (!serverObj) {
      toast.error(t('ase.modManager.noServer', 'No active server selected'));
      return;
    }
    const path = `${serverObj.installPath}/ShooterGame/Content/Mods/${workshopId}`;
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_in_explorer', { path });
    } catch (err) {
      toast.error(t('ase.modManager.openFolderFailed', { defaultValue: 'Failed to open folder: {{error}}', error: String(err) }));
    }
  };

  const fetchStorefrontMods = async (category: string = 'Featured') => {
    setIsLoadingStorefront(true);
    setStorefrontMods([]); // Clear old list immediately to trigger premium skeleton shimmer!
    try {
      const { searchWorkshop } = await import('../utils/aseCommands');
      
      // Select best search term for real-time Steam Workshop loading based on the selected filter
      let queryTerm = "Ark";
      if (category === 'Structures') {
        queryTerm = "Structures";
      } else if (category === 'Dinos') {
        queryTerm = "Dino";
      } else if (category === 'Utilities') {
        queryTerm = "Utility";
      } else if (category === 'All') {
        queryTerm = "Mod"; // More generic search to get a wide variety of all mods
      }
      
      const details = await searchWorkshop(queryTerm);
      
      const mapped = details.slice(0, 20).map((item: any, index: number) => {
        const title = item.name || '';
        const desc = item.description || 'No description available.';
        
        // Dynamic categorization tags
        const tags: string[] = ['All'];
        const titleLower = title.toLowerCase();
        if (
          titleLower.includes('dino') || 
          titleLower.includes('pet') || 
          titleLower.includes('beast') ||
          titleLower.includes('addition') ||
          titleLower.includes('taming')
        ) {
          tags.push('Dinos');
        } else if (
          titleLower.includes('structure') || 
          titleLower.includes('build') || 
          titleLower.includes('platform') || 
          titleLower.includes('castle') || 
          titleLower.includes('pillar') ||
          titleLower.includes('saddle') ||
          titleLower.includes('decor') ||
          titleLower.includes('rp')
        ) {
          tags.push('Structures');
        } else {
          tags.push('Utilities');
        }
        
        // Force the active loaded category tag to exist so client filter doesn't filter it out
        if (category !== 'All' && !tags.includes(category)) {
          tags.push(category);
        }

        // The first 8 mods get "Featured" status dynamically
        if (index < 8) {
          tags.push('Featured');
        }

        return {
          ...item,
          description: desc.substring(0, 180) + (desc.length > 180 ? '...' : ''),
          tags: tags,
        };
      });

      const validMapped = mapped.filter((item: any) => item.name);
      if (validMapped.length > 0) {
        setStorefrontMods(validMapped);
      }
    } catch (error) {
      console.error('Failed to load real-time steam storefront mods:', error);
    } finally {
      setIsLoadingStorefront(false);
    }
  };

  useEffect(() => {
    fetchStorefrontMods('Featured');
  }, []);

  // Real-time debounced workshop search
  useEffect(() => {
    if (!query.trim() || query.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(() => {
      handleSearch();
    }, 500);
    return () => clearTimeout(timer);
  }, [query]);

  // Refresh installed mods when server changes
  useEffect(() => {
    if (selectedServer) {
      refreshInstalledMods(selectedServer);
    }
  }, [selectedServer]);

  // Serial Queue Background Worker
  useEffect(() => {
    if (!selectedServer) return;
    const queueItems = Object.values(installingQueue);
    const hasQueued = queueItems.some(item => item.status === 'queued');
    const isCurrentlyProcessing = queueItems.some(item => item.status === 'downloading' || item.status === 'extracting');
    
    if (hasQueued && !isCurrentlyProcessing) {
      const nextMod = queueItems.find(item => item.status === 'queued');
      if (nextMod) {
        runQueueDownload(nextMod.workshopId, nextMod.modName);
      }
    }
  }, [installingQueue, selectedServer]);

  const runQueueDownload = async (workshopId: string, modName: string) => {
    if (!selectedServer) return;
    
    updateQueueStatus(workshopId, 'downloading');
    setIsInstalling(workshopId); // Keep for backwards compatibility
    
    try {
      await downloadWorkshopMod(selectedServer, workshopId, modName);
      updateQueueStatus(workshopId, 'completed');
      toast.success(t('ase.modManager.installed', { defaultValue: 'Mod "{{name}}" installed', name: modName }));
      refreshInstalledMods(selectedServer);
    } catch (e) {
      updateQueueStatus(workshopId, 'failed', String(e));
      toast.error(t('ase.modManager.installFailed', { defaultValue: 'Failed to install "{{name}}": {{error}}', name: modName, error: String(e) }));
    } finally {
      setIsInstalling(null);
    }
  };

  const handleSearch = async () => {
    if (!query.trim()) return;
    setIsSearching(true);
    try { 
      const results = await searchWorkshop(query); 
      setSearchResults(results); 
    } catch (e) { 
      toast.error(t('ase.modManager.searchFailed', { defaultValue: 'Search failed: {{error}}', error: String(e) })); 
    } finally { 
      setIsSearching(false); 
    }
  };

  const handleInstallSingle = (workshopId: string, modName: string, modImage?: string) => {
    if (!selectedServer) { toast.error(t('ase.modManager.selectServer', 'Select a server first')); return; }
    if (isInstalled(workshopId)) { toast.error(t('ase.modManager.alreadyInstalled', 'Mod is already installed')); return; }
    
    addToQueue(workshopId, modName, modImage);
    toast.success(t('ase.modManager.addedToQueue', { defaultValue: 'Added "{{name}}" to download queue', name: modName }));
  };

  const handleBulkInstall = () => {
    if (!selectedServer) { toast.error(t('ase.modManager.selectServer', 'Select a server first')); return; }
    if (selectedModIds.length === 0) return;

    let addedCount = 0;
    selectedModIds.forEach(id => {
      if (isInstalled(id)) return;
      const mod = searchResults.find(m => m.workshopId === id) || storefrontMods.find(m => m.workshopId === id);
      const modName = mod ? mod.name : `Workshop Mod #${id}`;
      const modImage = mod ? (mod.previewUrl || mod.cachedImageUrl) : undefined;
      addToQueue(id, modName, modImage);
      addedCount++;
    });

    if (addedCount > 0) {
      toast.success(t('ase.modManager.addedManyToQueue', { defaultValue: 'Added {{count}} mods to download queue', count: addedCount }));
    } else {
      toast.error(t('ase.modManager.selectedAlreadyInstalled', 'Selected mods are already installed'));
    }
    setSelectedModIds([]); // Clear selection
  };

  const handleManualInstall = () => {
    if (!selectedServer) { toast.error(t('ase.modManager.selectServer', 'Select a server first')); return; }
    if (!manualModId.trim()) return;
    
    const idParts = manualModId.split(/[\s,]+/);
    const invalidIds: string[] = [];
    const alreadyInstalledIds: string[] = [];
    const addedIds: string[] = [];

    idParts.forEach(id => {
      const cleanId = id.trim();
      if (!cleanId) return;
      if (!/^\d+$/.test(cleanId)) {
        invalidIds.push(cleanId);
        return;
      }

      if (isInstalled(cleanId)) {
        alreadyInstalledIds.push(cleanId);
        return;
      }

      addToQueue(cleanId, `Workshop Mod #${cleanId}`);
      addedIds.push(cleanId);
    });

    if (invalidIds.length > 0) {
      toast.error(t('ase.modManager.invalidIds', { defaultValue: 'Invalid Workshop ID(s): {{ids}}. Must be numeric values.', ids: invalidIds.join(', ') }));
    }

    if (alreadyInstalledIds.length > 0) {
      toast(t('ase.modManager.alreadyInstalledIds', { defaultValue: 'Mod ID(s) already installed: {{ids}}', ids: alreadyInstalledIds.join(', ') }));
    }

    if (addedIds.length > 0) {
      toast.success(t('ase.modManager.addedManyToQueue', { defaultValue: 'Added {{count}} mods to download queue', count: addedIds.length }));
      setManualModId('');

      // Fetch details asynchronously in a batch
      import('../utils/aseCommands').then(async ({ getAseWorkshopDetails }) => {
        try {
          const details = await getAseWorkshopDetails(addedIds);
          if (details && details.length > 0) {
            details.forEach(d => {
              useAseModStore.getState().updateQueueModDetails(d.workshopId, d.name, d.previewUrl);
            });
          }
        } catch (e) {
          console.error("Failed to fetch workshop details for manually queued mods:", e);
        }
      });
    }
  };

  const handleRemove = async (workshopId: string) => {
    if (!selectedServer) return;
    if (!confirm(t('ase.modManager.confirmRemove', 'Remove this mod and delete its files?'))) return;
    try { 
      await removeWorkshopMod(selectedServer, workshopId); 
      toast.success(t('ase.modManager.removed', 'Mod removed successfully')); 
      refreshInstalledMods(selectedServer); 
    } catch (e) { 
      toast.error(`${e}`); 
    }
  };

  const handleToggleModActive = async (workshopId: string, currentEnabled: boolean) => {
    if (!selectedServer) return;
    try {
      const { toggleAseMod } = await import('../utils/aseCommands');
      await toggleAseMod(selectedServer, workshopId, !currentEnabled);
      toast.success(currentEnabled ? t('ase.modManager.disabledInOrder', 'Mod disabled in load order') : t('ase.modManager.enabledInOrder', 'Mod enabled in load order'));
      refreshInstalledMods(selectedServer);
    } catch (e) {
      toast.error(t('ase.modManager.toggleFailed', { defaultValue: 'Failed to toggle mod: {{error}}', error: String(e) }));
    }
  };

  const pushToUndoHistory = (ids: string[]) => {
    setUndoHistory(prev => [...prev.slice(-49), ids]);
    setRedoHistory([]);
  };

  const handleUndo = async () => {
    if (undoHistory.length === 0 || !selectedServer) return;
    const previousIds = undoHistory[undoHistory.length - 1];
    const currentIds = installedMods.map(m => m.workshopId);

    setUndoHistory(prev => prev.slice(0, -1));
    setRedoHistory(prev => [...prev, currentIds]);

    try {
      await updateAseModOrder(selectedServer, previousIds);
      toast.success(t('ase.modManager.undone', 'Undo: Reordered mods'));
      refreshInstalledMods(selectedServer);
    } catch (e) {
      toast.error(t('ase.modManager.undoFailed', { defaultValue: 'Undo failed: {{error}}', error: String(e) }));
    }
  };

  const handleRedo = async () => {
    if (redoHistory.length === 0 || !selectedServer) return;
    const nextIds = redoHistory[redoHistory.length - 1];
    const currentIds = installedMods.map(m => m.workshopId);

    setRedoHistory(prev => prev.slice(0, -1));
    setUndoHistory(prev => [...prev, currentIds]);

    try {
      await updateAseModOrder(selectedServer, nextIds);
      toast.success(t('ase.modManager.redone', 'Redo: Reordered mods'));
      refreshInstalledMods(selectedServer);
    } catch (e) {
      toast.error(t('ase.modManager.redoFailed', { defaultValue: 'Redo failed: {{error}}', error: String(e) }));
    }
  };

  const onDragEnd = async (result: any) => {
    if (!result.destination || !selectedServer) return;

    const sourceIndex = result.source.index;
    const destinationIndex = result.destination.index;

    if (sourceIndex === destinationIndex) return;

    const currentIds = installedMods.map(m => m.workshopId);
    pushToUndoHistory(currentIds);

    // Reorder the elements in filteredInstalledMods first (which is the visual list)
    const newFilteredMods = [...filteredInstalledMods];
    const [removed] = newFilteredMods.splice(sourceIndex, 1);
    newFilteredMods.splice(destinationIndex, 0, removed);

    // Build the new order of ALL installed mods by mapping the visual list changes
    const filteredIdsSet = new Set(filteredInstalledMods.map((m: any) => m.workshopId));
    const newFilteredIds = newFilteredMods.map((m: any) => m.workshopId);

    const orderedIds: string[] = [];
    let filteredPtr = 0;

    for (const mod of installedMods) {
      if (filteredIdsSet.has(mod.workshopId)) {
        if (filteredPtr < newFilteredIds.length) {
          orderedIds.push(newFilteredIds[filteredPtr]);
          filteredPtr++;
        }
      } else {
        orderedIds.push(mod.workshopId);
      }
    }

    try {
      await updateAseModOrder(selectedServer, orderedIds);
      toast.success(t('ase.modManager.orderUpdated', 'Load order updated'));
      refreshInstalledMods(selectedServer);
    } catch (e) {
      toast.error(t('ase.modManager.orderFailed', { defaultValue: 'Failed to update order: {{error}}', error: String(e) }));
    }
  };

  const renderClone = (provided: any, _snapshot: any, rubric: any) => {
    const mod = filteredInstalledMods[rubric.source.index];
    if (!mod) return null;
    const resolved = resolveModDetails(mod);
    const i = rubric.source.index;

    return createPortal(
      <div
        ref={provided.innerRef}
        {...provided.draggableProps}
        {...provided.dragHandleProps}
        style={{
          ...provided.draggableProps.style,
          width: provided.draggableProps.style?.width || '100%',
        }}
        className="bg-[var(--surface)] border border-[var(--game-accent)] rounded-xl overflow-hidden shadow-xl flex flex-col justify-between p-4 pointer-events-none select-none max-w-4xl"
      >
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="cursor-grabbing p-1.5 text-[var(--game-accent-ink)] shrink-0">
              <GripVertical className="w-4 h-4" strokeWidth={1.5} />
            </div>
            <div className="w-8 h-8 flex items-center justify-center bg-[var(--bg-deep)] rounded-lg border border-[var(--border)] text-xs text-[var(--game-accent-ink)] font-mono font-semibold tabular-nums shrink-0">
              {i + 1}
            </div>
            <div className="w-10 h-10 rounded-lg border border-[var(--border)] bg-[var(--bg-deep)] overflow-hidden shrink-0 flex items-center justify-center">
              <ModImage mod={resolved} className="w-full h-full object-cover" />
            </div>
            <div className="min-w-0">
              <h4 className="text-sm font-semibold text-[var(--text-primary)] truncate pr-4 flex flex-wrap items-center gap-2">
                {resolved.name}
                {pinnedModIds.includes(mod.workshopId) && (
                  <span className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-700 dark:text-amber-300 font-medium">{t('ase.modManager.pinned', 'Pinned')}</span>
                )}
                {!mod.enabled && (
                  <span className="px-2 py-0.5 rounded bg-[var(--bg-deep)] border border-[var(--border)] text-[11px] text-[var(--text-muted)] font-medium">{t('ase.modManager.disabled', 'Disabled')}</span>
                )}
              </h4>
              <p className="text-xs text-[var(--text-muted)] mt-0.5 font-mono tabular-nums flex items-center gap-1.5 flex-wrap">
                <span>ID {mod.workshopId}</span>
                {mod.version && (
                  <>
                    <span className="opacity-40">•</span>
                    <span className="text-[var(--text-secondary)]">v{mod.version}</span>
                  </>
                )}
                {resolved.fileSize > 0 && (
                  <>
                    <span className="opacity-40">•</span>
                    <span className="text-[var(--text-secondary)]">{(resolved.fileSize / (1024 * 1024)).toFixed(1)} MB</span>
                  </>
                )}
              </p>
            </div>
          </div>
        </div>
      </div>,
      document.body
    );
  };

  const handleMoveMod = async (index: number, direction: 'up' | 'down') => {
    if (!selectedServer) return;
    const newMods = [...installedMods];
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    
    if (targetIndex < 0 || targetIndex >= newMods.length) return;
    
    const currentIds = installedMods.map(m => m.workshopId);
    pushToUndoHistory(currentIds);

    const temp = newMods[index];
    newMods[index] = newMods[targetIndex];
    newMods[targetIndex] = temp;
    
    const orderedIds = newMods.map(m => m.workshopId);
    
    try {
      await updateAseModOrder(selectedServer, orderedIds);
      toast.success(t('ase.modManager.orderUpdated', 'Load order updated'));
      refreshInstalledMods(selectedServer);
    } catch (e) {
      toast.error(t('ase.modManager.orderFailed', { defaultValue: 'Failed to update order: {{error}}', error: String(e) }));
    }
  };

  const handleBulkInstalledAction = async (action: 'enable_all' | 'disable_all' | 'uninstall_all') => {
    if (!selectedServer) return;
    
    if (action === 'uninstall_all') {
      if (!confirm(t('ase.modManager.confirmUninstallAll', 'Are you absolutely sure you want to uninstall ALL mods? This will erase all mod assets.'))) return;
      try {
        for (const mod of installedMods) {
          await removeWorkshopMod(selectedServer, mod.workshopId);
        }
        toast.success(t('ase.modManager.allUninstalled', 'All mods uninstalled'));
        refreshInstalledMods(selectedServer);
      } catch (e) {
        toast.error(t('ase.modManager.uninstallFailed', { defaultValue: 'Failed to uninstall mods: {{error}}', error: String(e) }));
      }
      return;
    }

    const enable = action === 'enable_all';
    try {
      for (const mod of installedMods) {
        if (mod.enabled !== enable) {
          await toggleAseMod(selectedServer, mod.workshopId, enable);
        }
      }
      toast.success(enable ? t('modManager.allEnabled', 'All mods enabled') : t('modManager.allDisabled', 'All mods disabled'));
      refreshInstalledMods(selectedServer);
    } catch (e) {
      toast.error(t('ase.modManager.bulkFailed', { defaultValue: 'Bulk action failed: {{error}}', error: String(e) }));
    }
  };

  const toggleSelectMod = (id: string) => {
    setSelectedModIds(prev => 
      prev.includes(id) ? prev.filter(mId => mId !== id) : [...prev, id]
    );
  };

  const handleSelectAll = () => {
    const uninstalledIds = searchResults
      .map(m => m.workshopId)
      .filter(id => id !== '0' && !isInstalled(id));
    setSelectedModIds(uninstalledIds);
  };

  const isInstalled = (id: string) => installedMods.some(m => m.workshopId === id);

  const filteredInstalledMods = [...installedMods]
    .filter(mod => {
      const matchesSearch = !installedFilter || mod.name.toLowerCase().includes(installedFilter.toLowerCase()) || mod.workshopId.includes(installedFilter);
      if (!matchesSearch) return false;
      if (activeCategoryId !== 'all' && !isModInCategory(mod.workshopId, activeCategoryId)) return false;
      return true;
    })
    .sort((a, b) => {
      // 1. Pinned mods always stay on top
      const aPinned = pinnedModIds.includes(a.workshopId);
      const bPinned = pinnedModIds.includes(b.workshopId);
      if (aPinned && !bPinned) return -1;
      if (!aPinned && bPinned) return 1;

      // 2. Secondary sorting strategy
      if (sortOrder === 'name') {
        return a.name.localeCompare(b.name);
      }
      if (sortOrder === 'size') {
        const aSize = a.fileSize || 0;
        const bSize = b.fileSize || 0;
        return bSize - aSize;
      }
      return 0; // Default: load order
    });

  const activeQueueList = Object.values(installingQueue);
  const activeDownloadsCount = activeQueueList.filter(m => m.status === 'downloading' || m.status === 'extracting').length;
  const completedDownloadsCount = activeQueueList.filter(m => m.status === 'completed').length;
  const totalInQueue = activeQueueList.length;
  const baseModsList = storefrontMods;
  const displayMods = searchResults.length > 0 
    ? searchResults 
    : baseModsList.filter(mod => discoverCategory === 'All' || mod.tags.includes(discoverCategory));

  const categoryFilteredDisplayMods = useMemo(() => {
    if (activeCategoryId === 'all') return displayMods;
    return displayMods.filter(mod => isModInCategory(mod.workshopId || mod.id, activeCategoryId));
  }, [displayMods, activeCategoryId, isModInCategory]);

  const slicedDisplayMods = categoryFilteredDisplayMods.slice(0, visibleModsCount);

  const modCountMap = useMemo(() => {
    const counts: Record<string, number> = {};
    orgCategories.forEach((cat) => {
      if (cat.id === 'all') {
        counts[cat.id] = activeTab === 'installed' ? installedMods.length : displayMods.length;
      } else {
        const list = activeTab === 'installed' ? installedMods : displayMods;
        counts[cat.id] = list.filter((mod) => isModInCategory(mod.workshopId || mod.id, cat.id)).length;
      }
    });
    return counts;
  }, [orgCategories, activeTab, installedMods, displayMods, isModInCategory]);

  return (
    <motion.div className="space-y-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18, ease: UNSLOP_EASE }}>
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[var(--border)] pb-5">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--text-primary)] tracking-tight flex items-center gap-3">
            <div className="p-2 bg-[var(--surface)] border border-[var(--border)] rounded-lg text-[var(--game-accent-ink)]">
              <Puzzle className="w-5 h-5" strokeWidth={1.5} />
            </div>
            {t('ase.modManager.title', 'Mod Manager')}
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">{t('ase.modManager.subtitle', 'Manage Steam Workshop mods for ARK: Survival Evolved')}</p>
        </div>
      </div>

      {/* Info Banner */}
      <div className="flex items-start md:items-center gap-3 p-4 bg-[var(--surface)] border border-[var(--border)] rounded-xl">
        <div className="mt-0.5 md:mt-0 p-1.5 bg-amber-500/10 rounded-lg shrink-0 text-[var(--game-accent-ink)]">
          <AlertCircle className="w-4 h-4" strokeWidth={1.5} />
        </div>
        <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
          {t('ase.modManager.infoDesc1', 'ASE mods are automatically downloaded via SteamCMD (App ID 346110) and extracted to the server.')}{' '}
          {t('ase.modManager.infoDesc2', 'The')} <code className="bg-[var(--bg-deep)] text-[var(--game-accent-ink)] px-1.5 py-0.5 rounded border border-[var(--border)] text-xs font-mono">ActiveMods=</code> {t('ase.modManager.infoDesc3', 'line in')} <code className="text-[var(--text-primary)] font-mono text-xs">GameUserSettings.ini</code> {t('ase.modManager.infoDesc4', 'is managed for you automatically.')}
        </p>
      </div>

      {/* Custom Mod Category Organization Bar */}
      <ModOrganizationBar modCountMap={modCountMap} />

      {/* Search and Tabs Panel */}
      <div className="flex flex-col md:flex-row gap-4 justify-between items-center bg-[var(--surface)] p-4 rounded-xl border border-[var(--border)]">
        <div className="relative w-full md:w-96">
          <input
            type="text"
            value={activeTab === 'available' ? query : installedFilter}
            onChange={(e) => activeTab === 'available' ? setQuery(e.target.value) : setInstalledFilter(e.target.value)}
            placeholder={activeTab === 'available' ? t('ase.modManager.searchWorkshop', 'Search Steam Workshop') : t('ase.modManager.filterInstalled', 'Filter installed mods')}
            className="w-full h-10 pl-10 pr-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--game-accent)] transition-colors"
          />
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)] pointer-events-none z-10" strokeWidth={1.5} />
          {((activeTab === 'available' && query) || (activeTab === 'installed' && installedFilter)) && (
            <button
              type="button"
              onClick={() => activeTab === 'available' ? setQuery('') : setInstalledFilter('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors z-10 cursor-pointer"
            >
              <X className="w-4 h-4" strokeWidth={1.5} />
            </button>
          )}
        </div>

        <div className="flex items-center gap-3 flex-shrink-0 w-full md:w-auto justify-between md:justify-end">
          {activeTab === 'available' && query.trim() && (
            <button
              type="button"
              onClick={handleSearch}
              disabled={isSearching}
              className="px-4 h-10 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 rounded-lg text-xs font-semibold transition-colors focus:outline-none flex items-center gap-2 shrink-0 cursor-pointer"
            >
              {isSearching ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} /> : <Search className="w-4 h-4" strokeWidth={1.5} />}
              {t('common.search', 'Search')}
            </button>
          )}

          <div className="flex p-1 bg-[var(--bg-deep)] rounded-xl border border-[var(--border)] shrink-0 gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('available')}
              className={`px-4 h-8 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                activeTab === 'available'
                  ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border-hover)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t('ase.modManager.discover', 'Discover Mods')}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('installed')}
              className={`px-4 h-8 rounded-lg text-xs font-medium transition-colors flex items-center gap-2 cursor-pointer ${
                activeTab === 'installed'
                  ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border-hover)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t('ase.modManager.installedMods', 'Installed Mods')}
              <span className="flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded bg-[var(--surface)] border border-[var(--border)] text-[11px] font-mono tabular-nums text-[var(--text-secondary)]">
                {installedMods.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('logs')}
              className={`px-4 h-8 rounded-lg text-xs font-medium transition-colors flex items-center gap-2 cursor-pointer ${
                activeTab === 'logs'
                  ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border-hover)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t('ase.modManager.downloadLogs', 'Download Logs')}
              {activeDownloadsCount > 0 && (
                <span className="w-2 h-2 rounded-full bg-amber-500" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Grid / Content Area */}
      <div className="relative pb-24">
        <AnimatePresence mode="wait">
          {activeTab === 'available' ? (
            <motion.div
              key="available"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: UNSLOP_EASE }}
              className="space-y-6"
            >
              {/* Manual Mod ID Panel */}
              <div className="bg-[var(--surface)] p-4 sm:p-5 rounded-xl border border-[var(--border)] flex flex-col md:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-amber-500/10 rounded-lg text-[var(--game-accent-ink)]">
                    <PlusCircle className="w-4 h-4" strokeWidth={1.5} />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">{t('ase.modManager.quickInstall', 'Quick Install by Workshop ID')}</h3>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('ase.modManager.quickInstallDesc', 'Directly download any unlisted or custom Steam Workshop mod')}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 w-full md:w-auto">
                  <input
                    type="text"
                    value={manualModId}
                    onChange={e => setManualModId(e.target.value)}
                    placeholder={t('ase.modManager.workshopIdPlaceholder', 'Enter Steam Workshop ID (e.g. 731604991)')}
                    className="w-full md:w-72 h-9 px-3.5 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--game-accent)] transition-colors font-mono tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={handleManualInstall}
                    className="px-4 h-9 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-lg flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                    {t('common.install', 'Install')}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {isSearching ? (
                  <div className="col-span-full flex flex-col items-center justify-center py-28 gap-3">
                    <Loader2 className="w-8 h-8 text-[var(--game-accent-ink)] animate-spin" strokeWidth={1.5} />
                    <p className="text-sm text-[var(--text-muted)]">{t('ase.modManager.querying', 'Querying Steam Workshop API')}</p>
                  </div>
                ) : !query.trim() || query.trim().length < 2 ? (
                  <>
                    {/* Steam Workshop Hub Header & Filter Strip */}
                    <div className="col-span-full mb-1">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-[var(--border)] pb-4 gap-4">
                        <div>
                          <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                            <Layers className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                            {t('ase.modManager.storefront', 'Steam Workshop Storefront')}
                            {isLoadingStorefront ? (
                              <span className="flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/25 text-xs text-amber-700 dark:text-amber-300 font-medium shrink-0">
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                                {t('ase.modManager.syncingLive', 'Syncing Live')}
                              </span>
                            ) : (
                              <span className="flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-300 font-medium shrink-0">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                {t('ase.modManager.liveApi', 'Live Steam API')}
                              </span>
                            )}
                          </h3>
                          <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('ase.modManager.storefrontDesc', 'Explore recommended, popular, and featured Steam mods')}</p>
                        </div>
                        <div className="flex items-center gap-1 overflow-x-auto max-w-full scrollbar-none bg-[var(--surface)] p-1 rounded-xl border border-[var(--border)]">
                          {[
                            { id: 'Featured', label: t('ase.modManager.catFeatured', 'Featured'), icon: Layers },
                            { id: 'Structures', label: t('ase.modManager.catStructures', 'Structures'), icon: Puzzle },
                            { id: 'Dinos', label: t('ase.modManager.catDinos', 'Dinos'), icon: Flame },
                            { id: 'Utilities', label: t('ase.modManager.catUtilities', 'Utilities'), icon: Wrench },
                            { id: 'All', label: t('ase.modManager.catAll', 'All Mods'), icon: Globe }
                          ].map((cat) => {
                            const IconComponent = cat.icon;
                            const isSelected = discoverCategory === cat.id;

                            return (
                              <button
                                type="button"
                                key={cat.id}
                                onClick={() => {
                                  setDiscoverCategory(cat.id);
                                  fetchStorefrontMods(cat.id);
                                }}
                                className={`px-3 h-8 rounded-lg text-xs font-medium whitespace-nowrap transition-colors border flex items-center gap-1.5 cursor-pointer ${
                                  isSelected
                                    ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border-[var(--border-hover)]'
                                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border-transparent'
                                }`}
                              >
                                <IconComponent className={`w-3.5 h-3.5 ${isSelected ? 'text-[var(--game-accent-ink)]' : ''}`} strokeWidth={1.5} />
                                {cat.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Popular Mods Map */}
                    {isLoadingStorefront && storefrontMods.length === 0 ? (
                      Array.from({ length: 6 }).map((_, i) => (
                        <div key={i} className="rounded-2xl overflow-hidden border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
                          <div className="h-40 bg-[var(--bg-deep)] rounded-xl flex items-center justify-center border border-[var(--border)]">
                            <Puzzle className="w-7 h-7 text-[var(--text-muted)] opacity-50" strokeWidth={1.5} />
                          </div>
                          <div className="h-4 bg-[var(--surface-hover)] rounded w-2/3" />
                          <div className="h-3 bg-[var(--surface-hover)] rounded w-full mt-2" />
                          <div className="h-3 bg-[var(--surface-hover)] rounded w-5/6 mt-1" />
                          <div className="flex justify-between items-center border-t border-[var(--border)] pt-4 mt-4">
                            <div className="h-3 bg-[var(--surface-hover)] rounded w-1/4" />
                            <div className="h-3 bg-[var(--surface-hover)] rounded w-1/4" />
                          </div>
                        </div>
                      ))
                    ) : (
                      slicedDisplayMods.map((mod: any) => {
                        const workshopId = mod.workshopId;
                        const installed = isInstalled(workshopId);
                        const queueItem = activeQueueList.find(item => item.workshopId === workshopId);
                        const isQueuedOrDownloading = !!queueItem;
                        const isSelected = selectedModIds.includes(workshopId);

                        return (
                          <div
                            key={workshopId}
                            onClick={() => setSelectedModDetail(mod)}
                            className={`bg-[var(--surface)] border rounded-2xl overflow-hidden group hover:border-[var(--border-hover)] transition-colors flex flex-col cursor-pointer relative ${
                              installed ? 'border-amber-500/35' : 'border-[var(--border)]'
                            } ${isSelected ? 'border-[var(--game-accent)] ring-2 ring-amber-500/25' : ''}`}
                          >
                            <div className="relative h-44 overflow-hidden shrink-0 bg-[var(--bg-deep)] border-b border-[var(--border)]">
                              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent z-10" />
                              {getModImageSrc(mod) ? (
                                <img
                                  src={getModImageSrc(mod)}
                                  alt={mod.name || 'Mod Preview'}
                                  loading="lazy"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="w-full h-full bg-[var(--bg-deep)] relative flex items-center justify-center overflow-hidden">
                                  <Puzzle className="w-9 h-9 text-[var(--text-muted)] opacity-50" strokeWidth={1.5} />
                                </div>
                              )}

                              {/* Multi Selection Checkbox */}
                              {!installed && (
                                <div
                                  className="absolute top-3 left-3 z-20"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleSelectMod(workshopId);
                                  }}
                                >
                                  <div className="p-1.5 rounded-lg bg-black/70 hover:bg-black/85 border border-white/15 transition-colors cursor-pointer">
                                    {isSelected ? (
                                      <CheckSquare className="w-4 h-4 text-amber-400" strokeWidth={1.5} />
                                    ) : (
                                      <Square className="w-4 h-4 text-slate-300 hover:text-white keep-white" strokeWidth={1.5} />
                                    )}
                                  </div>
                                </div>
                              )}

                              {/* Mod Status Badges (Top Right) */}
                              <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5">
                                {installed ? (
                                  <span className="px-2 py-0.5 rounded-md bg-black/70 border border-emerald-400/35 text-emerald-300 text-[11px] font-medium keep-white">
                                    {t('ase.modManager.installedBadge', 'Installed')}
                                  </span>
                                ) : isQueuedOrDownloading && queueItem ? (
                                  <span className="px-2 py-0.5 rounded-md bg-black/70 border border-sky-400/35 text-sky-300 text-[11px] font-medium tabular-nums keep-white">
                                    {queueItem.status === 'queued' ? t('ase.modManager.queued', 'Queued') :
                                     queueItem.status === 'downloading' ? (
                                       queueItem.totalBytes && queueItem.totalBytes > 0
                                         ? `${Math.round(queueItem.progress)}% (${(( queueItem.downloadedBytes || 0) / 1048576).toFixed(0)} / ${(queueItem.totalBytes / 1048576).toFixed(0)} MB)`
                                         : t('ase.modManager.downloadingPct', { defaultValue: 'Downloading ({{pct}}%)', pct: Math.round(queueItem.progress) })
                                     ) :
                                     queueItem.status === 'extracting' ? t('ase.modManager.extractingPct', { defaultValue: 'Extracting ({{pct}}%)', pct: Math.round(queueItem.progress) }) :
                                     queueItem.status === 'failed' ? t('ase.modManager.failed', 'Failed') : t('ase.modManager.installing', 'Installing')}
                                  </span>
                                ) : null}
                              </div>

                              {/* Progress bar overlay at the bottom of the image */}
                              {isQueuedOrDownloading && queueItem && (
                                <div className="absolute bottom-0 left-0 right-0 h-1 bg-[var(--bg-deep)] z-20">
                                  <div
                                    className={`h-full transition-[width] duration-200 ${
                                      queueItem.status === 'downloading' ? 'bg-sky-500' :
                                      queueItem.status === 'extracting' ? 'bg-amber-400' :
                                      queueItem.status === 'failed' ? 'bg-rose-500' : 'bg-[var(--text-muted)]'
                                    }`}
                                    style={{ width: `${queueItem.progress}%` }}
                                  />
                                </div>
                              )}
                            </div>

                            <div className="p-5 flex flex-col flex-grow">
                              <h3 className="text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--game-accent-ink)] transition-colors line-clamp-1">{mod.name}</h3>
                              <p className="text-xs text-[var(--text-secondary)] mt-2 line-clamp-2 leading-relaxed flex-grow">{mod.description}</p>

                              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3.5 mt-4 text-xs text-[var(--text-muted)]">
                                <div onClick={(e) => e.stopPropagation()}>
                                  <ModCategorySelector modId={workshopId} modName={mod.name} modDescription={mod.description} />
                                </div>
                                <span className="font-mono tabular-nums">{mod.subscriberCount ? mod.subscriberCount.toLocaleString() : '100K+'} subs</span>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </>
                ) : searchResults.length === 0 ? (
                  <div className="col-span-full text-center py-20 bg-[var(--surface)] border border-dashed border-[var(--border-hover)] rounded-2xl flex flex-col items-center justify-center p-6">
                    <Search className="w-10 h-10 text-[var(--text-muted)] mb-3" strokeWidth={1.5} />
                    <h3 className="text-base font-medium text-[var(--text-primary)]">{t('ase.modManager.noMods', 'No Mods Found')}</h3>
                    <p className="text-[var(--text-secondary)] text-xs mt-1 max-w-sm leading-relaxed">
                      {t('ase.modManager.noModsDesc', { defaultValue: 'We couldn\'t find any Steam Workshop mods matching "{{query}}". Double check your spelling or search by workshop ID directly.', query })}
                    </p>
                  </div>
                ) : (
                  searchResults.map((mod: any) => {
                    const workshopId = mod.workshopId || mod.id;
                    const installed = isInstalled(workshopId);
                    const queueItem = activeQueueList.find(item => item.workshopId === workshopId);
                    const isQueuedOrDownloading = !!queueItem;
                    const isSelected = selectedModIds.includes(workshopId);

                    return (
                      <div
                        key={workshopId}
                        onClick={() => setSelectedModDetail(mod)}
                        className={`bg-[var(--surface)] border rounded-2xl overflow-hidden group hover:border-[var(--border-hover)] transition-colors flex flex-col cursor-pointer relative ${
                          installed ? 'border-amber-500/35' : 'border-[var(--border)]'
                        } ${isSelected ? 'border-[var(--game-accent)] ring-2 ring-amber-500/25' : ''}`}
                      >
                        <div className="relative h-44 overflow-hidden shrink-0 bg-[var(--bg-deep)] border-b border-[var(--border)]">
                          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent z-10" />
                          {getModImageSrc(mod) ? (
                            <img
                              src={getModImageSrc(mod)}
                              alt={mod.name || 'Mod Preview'}
                              loading="lazy"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full bg-[var(--bg-deep)] relative flex items-center justify-center overflow-hidden">
                              <Puzzle className="w-9 h-9 text-[var(--text-muted)] opacity-50" strokeWidth={1.5} />
                            </div>
                          )}

                          {/* Multi Selection Checkbox */}
                          {!installed && workshopId !== '0' && (
                            <div
                              className="absolute top-3 left-3 z-20"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleSelectMod(workshopId);
                              }}
                            >
                              <div className="p-1.5 rounded-lg bg-black/70 hover:bg-black/85 border border-white/15 transition-colors cursor-pointer">
                                {isSelected ? (
                                  <CheckSquare className="w-4 h-4 text-amber-400" strokeWidth={1.5} />
                                ) : (
                                  <Square className="w-4 h-4 text-slate-300 hover:text-white keep-white" strokeWidth={1.5} />
                                )}
                              </div>
                            </div>
                          )}

                          <div className="absolute bottom-3 left-4 z-20 pr-4">
                            <h3 className="text-sm font-semibold text-white keep-white truncate leading-tight">
                              {mod.name}
                            </h3>
                            <p className="text-[11px] text-slate-300 keep-white mt-0.5 font-mono tabular-nums">ID {workshopId}</p>
                          </div>

                          {/* Progress bar overlay at the bottom of the image */}
                          {isQueuedOrDownloading && queueItem && (
                            <div className="absolute bottom-0 left-0 right-0 h-1 bg-[var(--bg-deep)] z-20">
                              <div
                                className={`h-full transition-[width] duration-200 ${
                                  queueItem.status === 'downloading' ? 'bg-sky-500' :
                                  queueItem.status === 'extracting' ? 'bg-amber-400' :
                                  queueItem.status === 'failed' ? 'bg-rose-500' : 'bg-[var(--text-muted)]'
                                }`}
                                style={{ width: `${queueItem.progress}%` }}
                              />
                            </div>
                          )}
                        </div>

                        <div className="p-5 flex-1 flex flex-col justify-between">
                          <p className="text-[var(--text-secondary)] text-xs line-clamp-3 mb-4 leading-relaxed">
                            {mod.description || 'No description available on Steam Workshop.'}
                          </p>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border)] mt-auto">
                            <div onClick={(e) => e.stopPropagation()}>
                              <ModCategorySelector modId={workshopId} modName={mod.name} modDescription={mod.description} />
                            </div>

                            <div className="flex items-center gap-2" onClick={e => e.stopPropagation()}>
                              <a
                                href={`https://steamcommunity.com/sharedfiles/filedetails/?id=${workshopId}`}
                                target="_blank" rel="noopener noreferrer"
                                onClick={(e) => {
                                  e.preventDefault();
                                  const url = `https://steamcommunity.com/sharedfiles/filedetails/?id=${workshopId}`;
                                  openUrl(url).catch(err => {
                                    console.error("Failed to open workshop:", err);
                                    window.open(url, '_blank');
                                  });
                                }}
                                className="p-2 text-[var(--text-muted)] hover:text-[var(--game-accent-ink)] hover:bg-[var(--surface-hover)] rounded-lg transition-colors"
                                title={t('ase.modManager.viewOnWorkshop', 'View on Steam Workshop')}
                              >
                                <ExternalLink className="w-4 h-4" strokeWidth={1.5} />
                              </a>

                              {installed ? (
                                <div className="px-3 h-8 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25 rounded-lg text-xs font-medium flex items-center gap-1.5">
                                  <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.5} /> {t('ase.modManager.installedBadge', 'Installed')}
                                </div>
                              ) : workshopId === '0' ? (
                                <div className="px-3 h-8 bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/25 rounded-lg text-xs font-medium flex items-center gap-1.5">
                                  <AlertCircle className="w-3.5 h-3.5" strokeWidth={1.5} /> Key Required
                                </div>
                              ) : isQueuedOrDownloading && queueItem ? (
                                <div className="px-3 h-8 bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/25 rounded-lg text-xs font-medium flex items-center gap-1.5 tabular-nums">
                                  <RefreshCw className={`w-3.5 h-3.5 ${queueItem.status !== 'queued' && queueItem.status !== 'failed' ? 'animate-spin' : ''}`} strokeWidth={1.5} />
                                  {queueItem.status === 'queued' ? t('ase.modManager.inQueue', 'In Queue') :
                                   queueItem.status === 'downloading' ? (
                                     queueItem.totalBytes && queueItem.totalBytes > 0
                                       ? `${Math.round(queueItem.progress)}% (${((queueItem.downloadedBytes || 0) / 1048576).toFixed(0)} / ${(queueItem.totalBytes / 1048576).toFixed(0)} MB)`
                                       : t('ase.modManager.downloadingPct', { defaultValue: 'Downloading ({{pct}}%)', pct: Math.round(queueItem.progress) })
                                   ) :
                                   queueItem.status === 'extracting' ? t('ase.modManager.extractingPct', { defaultValue: 'Extracting ({{pct}}%)', pct: Math.round(queueItem.progress) }) :
                                   queueItem.status === 'failed' ? t('ase.modManager.failed', 'Failed') : t('ase.modManager.installing', 'Installing')}
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleInstallSingle(workshopId, mod.name, mod.previewUrl)}
                                  className="px-3.5 h-8 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                                  {t('common.install', 'Install')}
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  }))}

                {displayMods.length > visibleModsCount && (
                  <div className="col-span-full flex justify-center mt-4">
                    <button
                      type="button"
                      onClick={() => setVisibleModsCount(prev => prev + 20)}
                      className="px-5 h-10 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] text-[var(--text-primary)] rounded-xl text-xs font-medium transition-colors flex items-center gap-2 cursor-pointer"
                    >
                      <PlusCircle className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                      {t('ase.modManager.viewMore', 'View More Mods')}
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          ) : activeTab === 'installed' ? (
            <motion.div
              key="installed"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: UNSLOP_EASE }}
              className="bg-[var(--surface)] rounded-2xl p-5 border border-[var(--border)] flex flex-col space-y-4"
            >
              {/* Installed Load Order Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--border)]">
                <div>
                  <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                    {t('ase.modManager.loadOrderTitle', 'Active Mod Load Order')}
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-300 font-medium ml-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      {t('ase.modManager.syncedIni', 'Synced with INI')}
                    </span>
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('ase.modManager.loadOrderDesc', 'ASE load order is automatically synced into your GameUserSettings.ini file')}</p>
                </div>

                {installedMods.length > 0 && (
                  <div className="flex items-center gap-2 flex-wrap">
                    {/* Undo / Redo controls */}
                    <div className="flex items-center gap-1 border-r border-[var(--border)] pr-2 mr-1">
                      <button
                        type="button"
                        onClick={handleUndo}
                        disabled={undoHistory.length === 0}
                        className="h-8 w-8 flex items-center justify-center rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] disabled:opacity-30 text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                        title={t('ase.modManager.undoReorder', 'Undo Reorder')}
                      >
                        <Undo className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                      <button
                        type="button"
                        onClick={handleRedo}
                        disabled={redoHistory.length === 0}
                        className="h-8 w-8 flex items-center justify-center rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] disabled:opacity-30 text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                        title={t('ase.modManager.redoReorder', 'Redo Reorder')}
                      >
                        <Redo className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handleValidateSpawns}
                      disabled={isDiagnosing}
                      className="px-3 h-8 bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/25 text-sky-700 dark:text-sky-300 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      {isDiagnosing ? <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} /> : <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.5} />}
                      {t('ase.modManager.validateSpawns', 'Validate Spawns')}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBulkInstalledAction('enable_all')}
                      className="px-3 h-8 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                    >
                      {t('ase.modManager.enableAll', 'Enable All')}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBulkInstalledAction('disable_all')}
                      className="px-3 h-8 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors cursor-pointer"
                    >
                      {t('ase.modManager.disableAll', 'Disable All')}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBulkInstalledAction('uninstall_all')}
                      className="px-3 h-8 bg-rose-500/10 hover:bg-rose-600 hover:text-white border border-rose-500/25 text-rose-700 dark:text-rose-300 rounded-lg text-xs font-medium transition-colors cursor-pointer"
                    >
                      {t('ase.modManager.uninstallAll', 'Uninstall All')}
                    </button>
                  </div>
                )}
              </div>

              {/* Sub-Control bar for Sorting/Searching */}
              <div className="flex flex-col md:flex-row items-center gap-3 bg-[var(--bg-deep)] p-3 rounded-xl border border-[var(--border)]">
                <div className="relative w-full md:flex-1">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                  <input
                    type="text"
                    placeholder={t('ase.modManager.searchLoadOrder', 'Search active load order')}
                    value={installedFilter}
                    onChange={(e) => setInstalledFilter(e.target.value)}
                    className="w-full h-9 pl-9 pr-8 bg-[var(--input-background)] border border-[var(--input-border)] focus:border-[var(--game-accent)] rounded-lg text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none transition-colors"
                  />
                  {installedFilter && (
                    <button
                      type="button"
                      onClick={() => setInstalledFilter('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <X className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0 w-full md:w-auto">
                  <span className="text-xs text-[var(--text-muted)] font-medium shrink-0">{t('ase.modManager.sortBy', 'Sort By')}</span>
                  <div className="flex items-center bg-[var(--surface)] p-1 rounded-lg border border-[var(--border)] w-full md:w-auto justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => setSortOrder('load_order')}
                      className={`px-3 h-7 rounded-md text-xs font-medium transition-colors select-none cursor-pointer ${
                        sortOrder === 'load_order'
                          ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border-hover)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {t('ase.modManager.sortLoadOrder', 'Load Order')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSortOrder('name')}
                      className={`px-3 h-7 rounded-md text-xs font-medium transition-colors select-none cursor-pointer ${
                        sortOrder === 'name'
                          ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border-hover)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {t('ase.modManager.sortName', 'Name')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSortOrder('size')}
                      className={`px-3 h-7 rounded-md text-xs font-medium transition-colors select-none cursor-pointer ${
                        sortOrder === 'size'
                          ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border-hover)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {t('ase.modManager.sortSize', 'Size')}
                    </button>
                  </div>
                </div>
              </div>

              {sortOrder !== 'load_order' && (
                <div className="px-3.5 py-2 bg-amber-500/10 border border-amber-500/25 text-amber-700 dark:text-amber-300 rounded-lg text-xs font-medium flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                  {t('ase.modManager.dragDisabled', 'Drag-and-drop is disabled when custom sorting is active. Switch back to "Load Order" to rearrange mods.')}
                </div>
              )}

              <DragDropContext onDragEnd={onDragEnd}>
                <Droppable droppableId="ase-mod-list" isDropDisabled={sortOrder !== 'load_order'} renderClone={renderClone}>
                  {(provided) => (
                    <div
                      className="max-h-[540px] overflow-y-auto pr-1 custom-scrollbar"
                      {...provided.droppableProps}
                      ref={provided.innerRef}
                    >
                      {filteredInstalledMods.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-20 text-[var(--text-muted)] text-center">
                          <div className="p-3 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl mb-3 shrink-0">
                            <Puzzle className="w-7 h-7 text-[var(--text-muted)]" strokeWidth={1.5} />
                          </div>
                          <p className="font-medium text-sm text-[var(--text-primary)]">
                            {installedMods.length === 0 ? t('ase.modManager.noActiveMods', 'No active mods found') : t('ase.modManager.noMatchingMods', 'No matching active mods')}
                          </p>
                          <p className="text-xs text-[var(--text-muted)] mt-1 max-w-sm leading-relaxed">
                            {installedMods.length === 0
                              ? t('ase.modManager.goDiscover', 'Go to the Discover tab to search and download Steam workshop mods.')
                              : t('ase.modManager.tryClearing', 'Try clearing your filter keyword.')}
                          </p>
                        </div>
                      ) : (
                        filteredInstalledMods.map((mod: any, i: number) => {
                          const isExpanded = expandedModId === mod.workshopId;
                          const resolved = resolveModDetails(mod);

                          return (
                            <Draggable key={mod.workshopId} draggableId={mod.workshopId} index={i} isDragDisabled={sortOrder !== 'load_order'}>
                              {(provided, snapshot) => (
                                <div
                                  ref={provided.innerRef}
                                  {...provided.draggableProps}
                                  style={{ ...provided.draggableProps.style, zIndex: snapshot.isDragging ? 50 : 'auto' }}
                                  className={`bg-[var(--bg-primary)] border rounded-xl overflow-hidden relative group transition-[border-color,background-color,opacity] duration-150 mb-2.5 ${
                                    !mod.enabled ? 'opacity-65 hover:opacity-100' : ''
                                  } ${
                                    snapshot.isDragging
                                      ? 'border-[var(--game-accent)] bg-[var(--surface-active)] shadow-xl'
                                      : 'border-[var(--border)] hover:border-[var(--border-hover)]'
                                  }`}
                                >
                                  {/* Card Header (Summary Row) */}
                                  <div
                                    onClick={() => setExpandedModId(isExpanded ? null : mod.workshopId)}
                                    className="flex flex-col sm:flex-row sm:items-center justify-between p-3.5 cursor-pointer select-none hover:bg-[var(--surface-hover)] transition-colors gap-3.5"
                                  >
                                    <div className="flex items-center gap-3 min-w-0">
                                      {sortOrder === 'load_order' && (
                                        <div
                                          {...provided.dragHandleProps}
                                          className="cursor-grab active:cursor-grabbing p-1.5 text-[var(--text-muted)] hover:text-[var(--game-accent-ink)] hover:bg-[var(--surface)] rounded-lg shrink-0 transition-colors"
                                          onClick={(e) => e.stopPropagation()}
                                          title={t('ase.modManager.dragReorder', 'Drag to Reorder')}
                                        >
                                          <GripVertical className="w-4 h-4" strokeWidth={1.5} />
                                        </div>
                                      )}
                                      <div className="w-8 h-8 flex items-center justify-center bg-[var(--surface)] rounded-lg border border-[var(--border)] text-xs text-[var(--game-accent-ink)] font-mono font-semibold tabular-nums shrink-0">
                                        {i + 1}
                                      </div>
                                      <div className="w-10 h-10 rounded-lg border border-[var(--border)] bg-[var(--bg-deep)] overflow-hidden shrink-0 flex items-center justify-center">
                                        <ModImage mod={resolved} className="w-full h-full object-cover" />
                                      </div>
                                      <div className="min-w-0">
                                        <h4 className="text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--game-accent-ink)] transition-colors truncate pr-4 flex flex-wrap items-center gap-2">
                                          {resolved.name}
                                          {pinnedModIds.includes(mod.workshopId) && (
                                            <span className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-700 dark:text-amber-300 font-medium">{t('ase.modManager.pinned', 'Pinned')}</span>
                                          )}
                                          {!mod.enabled && (
                                            <span className="px-2 py-0.5 rounded bg-[var(--surface)] border border-[var(--border)] text-[11px] text-[var(--text-muted)] font-medium">{t('ase.modManager.disabled', 'Disabled')}</span>
                                          )}
                                          <div onClick={(e) => e.stopPropagation()}>
                                            <ModCategorySelector modId={mod.workshopId} modName={resolved.name} modDescription={resolved.description} />
                                          </div>
                                        </h4>
                                        <p className="text-xs text-[var(--text-muted)] mt-0.5 font-mono tabular-nums flex items-center gap-1.5 flex-wrap">
                                          <span>ID {mod.workshopId}</span>
                                          {mod.version && (
                                            <>
                                              <span className="opacity-40">•</span>
                                              <span className="text-[var(--text-secondary)]">v{mod.version}</span>
                                            </>
                                          )}
                                          {resolved.fileSize > 0 && (
                                            <>
                                              <span className="opacity-40">•</span>
                                              <span className="text-[var(--text-secondary)]">{(resolved.fileSize / (1024 * 1024)).toFixed(1)} MB</span>
                                            </>
                                          )}
                                        </p>
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2.5 z-10 self-end sm:self-center" onClick={e => e.stopPropagation()}>
                                      {/* Pin Toggle Button */}
                                      <button
                                        type="button"
                                        onClick={() => handleTogglePin(mod.workshopId)}
                                        className={`h-8 w-8 flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                                          pinnedModIds.includes(mod.workshopId)
                                            ? 'bg-amber-500/15 border-amber-500/35 text-amber-600 dark:text-amber-400'
                                            : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                        }`}
                                        title={pinnedModIds.includes(mod.workshopId) ? t('ase.modManager.unpin', 'Unpin Mod') : t('ase.modManager.pinTop', 'Pin to Top')}
                                      >
                                        <Pin className={`w-3.5 h-3.5 ${pinnedModIds.includes(mod.workshopId) ? 'fill-current' : ''}`} strokeWidth={1.5} />
                                      </button>

                                      {/* Active / Inactive Switch */}
                                      <div className="flex items-center">
                                        <label className="relative inline-flex items-center cursor-pointer">
                                          <input
                                            type="checkbox"
                                            checked={mod.enabled}
                                            onChange={() => handleToggleModActive(mod.workshopId, mod.enabled)}
                                            className="sr-only peer"
                                          />
                                          <div className="w-10 h-6 bg-[var(--surface-active)] rounded-full relative peer peer-checked:after:translate-x-4 after:content-[''] after:absolute after:top-[3px] after:left-[3px] after:bg-[var(--text-muted)] peer-checked:after:bg-amber-500 after:rounded-full after:h-4 after:w-4 after:transition-transform after:duration-150 transition-colors duration-150 peer-checked:bg-amber-500/20 border border-[var(--border)] peer-checked:border-amber-500/35"></div>
                                        </label>
                                      </div>

                                      {/* Re-order Buttons */}
                                      <div className="flex items-center bg-[var(--surface)] rounded-lg border border-[var(--border)] p-0.5">
                                        <button
                                          type="button"
                                          disabled={i === 0 || sortOrder !== 'load_order'}
                                          onClick={() => handleMoveMod(i, 'up')}
                                          className="p-1.5 hover:text-[var(--game-accent-ink)] disabled:opacity-30 text-[var(--text-muted)] transition-colors rounded cursor-pointer"
                                          title={t('ase.modManager.moveUp', 'Move Up')}
                                        >
                                          <ArrowUp className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        </button>
                                        <button
                                          type="button"
                                          disabled={i === installedMods.length - 1 || sortOrder !== 'load_order'}
                                          onClick={() => handleMoveMod(i, 'down')}
                                          className="p-1.5 hover:text-[var(--game-accent-ink)] disabled:opacity-30 text-[var(--text-muted)] transition-colors rounded cursor-pointer"
                                          title={t('ase.modManager.moveDown', 'Move Down')}
                                        >
                                          <ArrowDown className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        </button>
                                      </div>

                                      {/* Delete Button */}
                                      <button
                                        type="button"
                                        onClick={() => handleRemove(mod.workshopId)}
                                        className="h-8 w-8 flex items-center justify-center text-[var(--text-muted)] hover:text-rose-500 hover:bg-rose-500/10 rounded-lg transition-colors focus:outline-none opacity-70 group-hover:opacity-100 shrink-0 cursor-pointer"
                                        title={t('modManager.uninstallMod', 'Uninstall Mod')}
                                      >
                                        <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                                      </button>

                                      {/* Expand chevron button */}
                                      <button
                                        type="button"
                                        onClick={() => setExpandedModId(isExpanded ? null : mod.workshopId)}
                                        className="h-8 w-8 flex items-center justify-center rounded-lg border bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors shrink-0 cursor-pointer"
                                        title={isExpanded ? t('ase.modManager.collapse', 'Collapse Details') : t('ase.modManager.expand', 'Expand Details')}
                                      >
                                        <ChevronDown className={`w-4 h-4 transition-transform duration-150 ${isExpanded ? 'rotate-180 text-[var(--game-accent-ink)]' : ''}`} strokeWidth={1.5} />
                                      </button>
                                    </div>
                                  </div>

                                  {/* Expandable Sliding Drawer Detail Panel */}
                                  <AnimatePresence>
                                    {isExpanded && (
                                      <motion.div
                                        initial={{ height: 0, opacity: 0 }}
                                        animate={{ height: 'auto', opacity: 1 }}
                                        exit={{ height: 0, opacity: 0 }}
                                        transition={{ duration: 0.18, ease: UNSLOP_EASE }}
                                        className="border-t border-[var(--border)] bg-[var(--bg-deep)] p-5"
                                        onClick={e => e.stopPropagation()}
                                      >
                                        <div className="flex flex-col md:flex-row gap-5">
                                          {/* Left Column: Preview Image */}
                                          <div className="w-full md:w-56 h-36 rounded-xl border border-[var(--border)] overflow-hidden bg-[var(--surface)] shrink-0 relative">
                                            <ModImage mod={resolved} className="w-full h-full object-cover" />
                                          </div>

                                          {/* Right Column: Descriptions & Stats Grid */}
                                          <div className="flex-1 min-w-0 flex flex-col justify-between">
                                            <div>
                                              <p className="text-xs text-[var(--text-secondary)] leading-relaxed line-clamp-4 mb-4 max-w-2xl">
                                                {resolved.description || 'This mod is installed and active on your server. Config files are managed automatically.'}
                                              </p>

                                              {/* Stats Grid */}
                                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[var(--surface)] p-3.5 rounded-xl border border-[var(--border)] max-w-2xl">
                                                <div className="flex items-center gap-2.5">
                                                  <div className="p-2 bg-amber-500/10 rounded-lg text-[var(--game-accent-ink)]">
                                                    <User className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                  </div>
                                                  <div className="min-w-0">
                                                    <p className="text-[11px] text-[var(--text-muted)] font-medium">{t('modManager.author', 'Author')}</p>
                                                    <p className="text-xs text-[var(--text-primary)] font-semibold truncate">
                                                      {resolved.author && isNaN(Number(resolved.author)) ? resolved.author : t('ase.modManager.steamModAuthor', 'Steam Mod Author')}
                                                    </p>
                                                  </div>
                                                </div>

                                                <div className="flex items-center gap-2.5">
                                                  <div className="p-2 bg-amber-500/10 rounded-lg text-[var(--game-accent-ink)]">
                                                    <HardDrive className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                  </div>
                                                  <div>
                                                    <p className="text-[11px] text-[var(--text-muted)] font-medium">{t('ase.modManager.diskSize', 'Disk Size')}</p>
                                                    <p className="text-xs text-[var(--text-primary)] font-mono tabular-nums font-semibold">
                                                      {resolved.fileSize ? `${(resolved.fileSize / (1024 * 1024)).toFixed(1)} MB` : '0.0 MB'}
                                                    </p>
                                                  </div>
                                                </div>

                                                <div className="flex items-center gap-2.5">
                                                  <div className="p-2 bg-sky-500/10 rounded-lg text-sky-500">
                                                    <Users className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                  </div>
                                                  <div>
                                                    <p className="text-[11px] text-[var(--text-muted)] font-medium">{t('ase.modManager.subscribers', 'Subscribers')}</p>
                                                    <p className="text-xs text-[var(--text-primary)] font-mono tabular-nums font-semibold">
                                                      {resolved.subscribers ? resolved.subscribers.toLocaleString() : '0'}
                                                    </p>
                                                  </div>
                                                </div>
                                              </div>
                                            </div>

                                            {/* Badges / Tags */}
                                            {resolved.tags && resolved.tags.length > 0 && (
                                              <div className="flex flex-wrap gap-1.5 mt-3.5">
                                                {resolved.tags.map((tagName: string) => (
                                                  <span key={tagName} className="px-2 py-0.5 rounded-md bg-[var(--surface)] border border-[var(--border)] text-[11px] text-[var(--text-secondary)] font-mono">
                                                    {tagName}
                                                  </span>
                                                ))}
                                              </div>
                                            )}
                                          </div>
                                        </div>

                                        {/* Actions / Recovery Tools Section */}
                                        <div className="flex flex-wrap items-center gap-2.5 mt-4 pt-4 border-t border-[var(--border)]">
                                          <button
                                            type="button"
                                            onClick={() => {
                                              const url = resolved.workshopUrl || `https://steamcommunity.com/sharedfiles/filedetails/?id=${resolved.workshopId}`;
                                              openUrl(url);
                                            }}
                                            className="px-3.5 h-8 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
                                          >
                                            <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
                                            {t('ase.modManager.viewWorkshop', 'View on Workshop')}
                                          </button>

                                          <button
                                            type="button"
                                            onClick={() => handleRepairMod(resolved.workshopId, true)}
                                            disabled={isRepairing}
                                            className="px-3.5 h-8 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] text-[var(--text-primary)] rounded-lg text-xs font-medium disabled:opacity-50 transition-colors flex items-center gap-1.5 cursor-pointer"
                                          >
                                            {isRepairing ? (
                                              <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                            ) : (
                                              <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                                            )}
                                            {t('ase.modManager.forceRedownload', 'Force Redownload')}
                                          </button>

                                          <button
                                            type="button"
                                            onClick={() => handleOpenModFolder(resolved.workshopId)}
                                            className="px-3.5 h-8 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
                                          >
                                            <FolderOpen className="w-3.5 h-3.5" strokeWidth={1.5} />
                                            {t('ase.modManager.openFolder', 'Open Mod Folder')}
                                          </button>
                                        </div>
                                      </motion.div>
                                    )}
                                  </AnimatePresence>
                                </div>
                              )}
                            </Draggable>
                          );
                        })
                      )}
                      {provided.placeholder}
                    </div>
                  )}
                </Droppable>
              </DragDropContext>

              {installedMods.length > 0 && (
                <div className="pt-3 border-t border-[var(--border)] text-xs text-[var(--text-muted)] flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" strokeWidth={1.5} />
                  <span>
                    {t('ase.modManager.loadOrderMatches1', 'Active mods load order matches the')}{' '}
                    <code className="bg-[var(--bg-deep)] border border-[var(--border)] px-1.5 py-0.5 rounded font-mono text-[var(--text-primary)]">ActiveMods=</code>{' '}
                    {t('ase.modManager.loadOrderMatches2', 'line injected into GameUserSettings.ini.')}
                  </span>
                </div>
              )}
            </motion.div>
          ) : (
            <motion.div
              key="logs"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: UNSLOP_EASE }}
              className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-5 flex flex-col space-y-4"
            >
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-[var(--border)]">
                <div>
                  <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                    <Terminal className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                    {t('ase.modManager.logsTitle', 'SteamCMD Mod Downloader Logs')}
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('ase.modManager.logsDesc', 'Real-time console output from SteamCMD workshop downloader wrapper')}</p>
                </div>

                {Object.keys(downloadLogs).length > 0 && (
                  <div className="flex items-center gap-2.5 w-full sm:w-auto">
                    <span className="text-xs text-[var(--text-muted)] font-medium shrink-0">{t('ase.modManager.selectMod', 'Select Mod')}</span>
                    <select
                      value={selectedLogModId}
                      onChange={(e) => setSelectedLogModId(e.target.value)}
                      className="bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3 h-9 text-[var(--text-primary)] text-xs focus:outline-none focus:border-[var(--game-accent)] font-medium transition-colors cursor-pointer w-full sm:w-64"
                    >
                      {Object.keys(downloadLogs).map(id => {
                        const queueItem = installingQueue[id];
                        const label = queueItem ? queueItem.modName : `Workshop Mod #${id}`;
                        return (
                          <option key={id} value={id}>
                            {label} ({id})
                          </option>
                        );
                      })}
                    </select>

                    <button
                      type="button"
                      onClick={() => {
                        if (selectedLogModId) {
                          useAseModStore.getState().clearDownloadLogs(selectedLogModId);
                        }
                      }}
                      className="px-3.5 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors shrink-0 cursor-pointer"
                      title={t('ase.modManager.clearConsole', 'Clear console window')}
                    >
                      {t('common.clear', 'Clear')}
                    </button>
                  </div>
                )}
              </div>

              {/* Console Window */}
              {(!selectedLogModId || !downloadLogs[selectedLogModId] || downloadLogs[selectedLogModId].length === 0) ? (
                <div className="flex flex-col items-center justify-center py-28 text-[var(--text-muted)] text-center border border-dashed border-[var(--border-hover)] rounded-xl bg-[var(--bg-deep)]">
                  <Terminal className="w-10 h-10 text-[var(--text-muted)] opacity-60 mb-3" strokeWidth={1.5} />
                  <p className="font-medium text-sm text-[var(--text-primary)]">{t('ase.modManager.noLogs', 'No active download logs')}</p>
                  <p className="text-xs text-[var(--text-muted)] mt-1 max-w-sm leading-relaxed">
                    {t('ase.modManager.noLogsDesc', 'Start enqueuing or downloading Steam Workshop mods from the Discover tab, and their installation progress console logs will appear here.')}
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between text-xs text-[var(--text-muted)] font-mono tabular-nums">
                    <span>Active Session Log ID {selectedLogModId}</span>
                    <span>{downloadLogs[selectedLogModId].length} lines received</span>
                  </div>

                  <div
                    ref={(el) => {
                      if (el) {
                        el.scrollTop = el.scrollHeight;
                      }
                    }}
                    className="bg-[var(--bg-deep)] rounded-xl p-4 font-mono text-xs h-96 overflow-y-auto border border-[var(--border)] space-y-1.5 custom-scrollbar select-text"
                  >
                    {downloadLogs[selectedLogModId].map((log, index) => {
                      const isError = log.line.toLowerCase().includes('error') || log.line.toLowerCase().includes('failed');
                      const isSuccess = log.line.toLowerCase().includes('success') || log.line.toLowerCase().includes('completed');
                      const isProgress = log.line.includes('progress:');
                      return (
                        <div key={index} className="flex gap-3.5 items-start leading-relaxed">
                          <span className="text-[var(--text-muted)] select-none shrink-0 tabular-nums">{log.timestamp}</span>
                          <span className={`break-all ${
                            isError ? 'text-rose-600 dark:text-rose-400 font-medium' :
                            isSuccess ? 'text-emerald-600 dark:text-emerald-400 font-medium' :
                            isProgress ? 'text-sky-600 dark:text-sky-400' :
                            'text-[var(--text-secondary)]'
                          }`}>
                            {log.line}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Bottom Floating Bulk Installer Bar */}
      <AnimatePresence>
        {selectedModIds.length > 0 && activeTab === 'available' && (
          <motion.div
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ duration: 0.18, ease: UNSLOP_EASE }}
            className="fixed bottom-10 left-1/2 -translate-x-1/2 z-40 bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl p-3.5 shadow-xl flex items-center justify-between gap-5 w-full max-w-xl"
          >
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-amber-500/10 text-[var(--game-accent-ink)]">
                <Layers className="w-4 h-4" strokeWidth={1.5} />
              </div>
              <div>
                <p className="text-xs font-semibold text-[var(--text-primary)] tabular-nums">{selectedModIds.length} Mod(s) Selected</p>
                <p className="text-xs text-[var(--text-secondary)]">{t('ase.modManager.readyQueue', 'Ready to queue for download & extraction')}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSelectAll}
                className="px-3 h-8 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-lg transition-colors cursor-pointer"
              >
                {t('common.selectAll', 'Select All')}
              </button>
              <button
                type="button"
                onClick={() => setSelectedModIds([])}
                className="px-3 h-8 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                {t('common.cancel', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={handleBulkInstall}
                className="px-4 h-8 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                {t('ase.modManager.installSelection', 'Install Selection')}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Collapsible Real-Time Download Queue Drawer */}
      <AnimatePresence>
        {totalInQueue > 0 && (
          <div className="fixed bottom-10 right-6 z-40 w-full max-w-sm px-4 md:px-0">
            {queueState === 'minimized' ? (
              <motion.div
                key="minimized-pill"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 10 }}
                transition={{ duration: 0.18, ease: UNSLOP_EASE }}
                onClick={() => setQueueState('expanded')}
                className="bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl px-4 py-2.5 shadow-xl flex items-center gap-3 cursor-pointer select-none hover:border-[var(--game-accent)] transition-colors"
              >
                {activeDownloadsCount > 0 ? (
                  <Loader2 className="w-4 h-4 text-[var(--game-accent-ink)] animate-spin" strokeWidth={1.5} />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500" strokeWidth={1.5} />
                )}
                <span className="text-xs font-semibold text-[var(--text-primary)] tabular-nums">
                  {t('ase.modManager.modQueue', 'Mod Queue')} ({completedDownloadsCount}/{totalInQueue})
                </span>
                {activeDownloadsCount > 0 && (
                  <span className="text-xs font-semibold font-mono tabular-nums px-1.5 py-0.5 rounded bg-amber-500/10 text-[var(--game-accent-ink)]">
                    {Math.round(activeQueueList.reduce((acc, curr) => acc + curr.progress, 0) / totalInQueue)}%
                  </span>
                )}
              </motion.div>
            ) : (
              <motion.div
                key="queue-window"
                initial={{ y: 16, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: 16, opacity: 0 }}
                transition={{ duration: 0.18, ease: UNSLOP_EASE }}
                className={`bg-[var(--surface)] border rounded-2xl shadow-xl overflow-hidden flex flex-col ${
                  activeDownloadsCount > 0 ? 'border-[var(--game-accent)]' : 'border-[var(--border-hover)]'
                }`}
              >
                {/* Drawer Header */}
                <div
                  className="bg-[var(--bg-deep)] p-3.5 flex items-center justify-between cursor-pointer border-b border-[var(--border)] select-none"
                  onClick={() => setQueueState(queueState === 'expanded' ? 'collapsed' : 'expanded')}
                >
                  <div className="flex items-center gap-2">
                    {activeDownloadsCount > 0 ? (
                      <Loader2 className="w-4 h-4 text-[var(--game-accent-ink)] animate-spin" strokeWidth={1.5} />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500" strokeWidth={1.5} />
                    )}
                    <span className="text-xs font-semibold text-[var(--text-primary)] tabular-nums">
                      {t('ase.modManager.downloaderQueue', 'Mod Downloader Queue')} ({completedDownloadsCount}/{totalInQueue})
                    </span>
                  </div>
                  <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => setQueueState('minimized')}
                      className="p-1.5 hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-md transition-colors flex items-center justify-center cursor-pointer"
                      title={t('dialogs.installServer.minimizeBtn', 'Minimize')}
                    >
                      <span className="block w-2.5 h-[2px] bg-current rounded-full" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setQueueState(queueState === 'expanded' ? 'collapsed' : 'expanded')}
                      className="p-1.5 hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-md transition-colors flex items-center justify-center cursor-pointer"
                      title={queueState === 'expanded' ? 'Collapse' : 'Expand'}
                    >
                      {queueState === 'expanded' ? (
                        <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.5} />
                      ) : (
                        <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.5} />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={clearQueue}
                      className="p-1.5 hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-rose-500 rounded-md transition-colors flex items-center justify-center cursor-pointer"
                      title={t('ase.modManager.clearQueue', 'Clear Queue')}
                    >
                      <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                </div>

                {/* Collapsed / Expanded Content */}
                <AnimatePresence>
                  {queueState === 'expanded' && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.16, ease: UNSLOP_EASE }}
                      className="max-h-64 overflow-y-auto p-4 space-y-3 custom-scrollbar"
                    >
                      {activeQueueList.map((item) => (
                        <div key={item.workshopId} className="space-y-1.5 text-xs border-b border-[var(--border)] pb-2.5 last:border-b-0 last:pb-0">
                          <div className="flex items-center gap-3 justify-between">
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <div className="w-9 h-9 rounded-lg border border-[var(--border)] bg-[var(--bg-deep)] overflow-hidden shrink-0 flex items-center justify-center">
                                <ModImage mod={{ workshopId: item.workshopId, name: item.modName, previewUrl: item.modImage }} className="w-full h-full object-cover" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="font-semibold text-[var(--text-primary)] truncate" title={item.modName}>{item.modName}</p>
                                <p className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums mt-0.5">ID {item.workshopId}</p>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                                item.status === 'queued' ? 'bg-[var(--bg-deep)] text-[var(--text-muted)]' :
                                item.status === 'downloading' ? 'bg-sky-500/10 text-sky-700 dark:text-sky-400' :
                                item.status === 'extracting' ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400' :
                                item.status === 'completed' ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' :
                                'bg-rose-500/10 text-rose-700 dark:text-rose-400'
                              }`}>
                                {item.status}
                              </span>

                              {(item.status === 'queued' || item.status === 'completed' || item.status === 'failed') && (
                                <button
                                  type="button"
                                  onClick={() => removeFromQueue(item.workshopId)}
                                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors p-0.5 cursor-pointer"
                                  title={item.status === 'queued' ? t('ase.modManager.cancelDownload', 'Cancel Download') : undefined}
                                >
                                  <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Progress Line */}
                          <div className="relative h-1.5 bg-[var(--bg-deep)] rounded-full overflow-hidden border border-[var(--border)]">
                            <div
                              className={`h-full rounded-full transition-[width] duration-200 ${
                                item.status === 'queued' ? 'bg-[var(--surface-hover)]' :
                                item.status === 'downloading' ? 'bg-sky-500' :
                                item.status === 'extracting' ? 'bg-amber-500' :
                                item.status === 'completed' ? 'bg-emerald-500' :
                                'bg-rose-500'
                              }`}
                              style={{ width: `${item.progress}%` }}
                            />
                          </div>

                          {/* Download size info */}
                          {item.status === 'downloading' && (item.totalBytes || 0) > 0 && (
                            <p className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums mt-0.5">
                              {((item.downloadedBytes || 0) / 1048576).toFixed(1)} MB / {((item.totalBytes || 0) / 1048576).toFixed(1)} MB
                            </p>
                          )}

                          {item.error && (
                            <div className="flex items-center gap-2 mt-1">
                              <p className="text-[11px] text-rose-600 dark:text-rose-400 leading-normal max-h-12 overflow-y-auto font-mono flex-1">
                                {t('ase.modManager.errorLabel', 'Error:')} {item.error}
                              </p>
                              {item.status === 'failed' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    removeFromQueue(item.workshopId);
                                    addToQueue(item.workshopId, item.modName, item.modImage);
                                    toast.success(t('ase.modManager.requeued', { defaultValue: 'Re-queued "{{name}}" for download', name: item.modName }));
                                  }}
                                  className="px-2 py-0.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-400 border border-amber-500/25 rounded text-[11px] font-medium shrink-0 transition-colors cursor-pointer"
                                >
                                  {t('common.retry', 'Retry')}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Mini Collapsed footer */}
                {queueState === 'collapsed' && (
                  <div
                    onClick={() => setQueueState('expanded')}
                    className="p-3 bg-[var(--bg-deep)] border-t border-[var(--border)] flex items-center justify-between text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] cursor-pointer select-none transition-colors"
                  >
                    <span>
                      {activeDownloadsCount > 0
                        ? t('ase.modManager.currentlyDownloading', 'Currently downloading mod')
                        : t('ase.modManager.allComplete', 'All downloads in queue complete')
                      }
                    </span>
                    <span className="font-mono tabular-nums text-[var(--text-primary)] font-semibold bg-[var(--surface)] px-2 py-0.5 rounded border border-[var(--border)]">
                      {completedDownloadsCount} / {totalInQueue} Done
                    </span>
                  </div>
                )}
              </motion.div>
            )}
          </div>
        )}
      </AnimatePresence>

      {/* Mod Details Modal */}
      <AnimatePresence>
        {selectedModDetail && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75">
            <motion.div
              initial={{ y: 8, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 8, opacity: 0 }}
              transition={{ duration: 0.18, ease: UNSLOP_EASE }}
              className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-2xl max-h-[85vh] overflow-hidden flex flex-col shadow-2xl"
            >
              {/* Hero Banner with Fallback */}
              <div className="relative h-52 shrink-0 bg-[var(--bg-deep)] overflow-hidden">
                <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/45 to-black/25 z-10" />
                {getModImageSrc(selectedModDetail) ? (
                  <img
                    src={getModImageSrc(selectedModDetail)}
                    alt={selectedModDetail.name || 'Mod Detail Header'}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full bg-[var(--bg-deep)] relative flex items-center justify-center overflow-hidden">
                    <Puzzle className="w-12 h-12 text-[var(--text-muted)] opacity-45" strokeWidth={1.5} />
                  </div>
                )}

                {/* Close Button */}
                <button
                  type="button"
                  onClick={() => setSelectedModDetail(null)}
                  className="absolute top-4 right-4 z-20 p-2 bg-black/70 hover:bg-black/85 border border-white/15 rounded-lg text-slate-300 hover:text-white keep-white transition-colors focus:outline-none cursor-pointer"
                >
                  <X className="w-4 h-4" strokeWidth={1.5} />
                </button>

                {/* Title */}
                <div className="absolute bottom-4 left-6 z-20 pr-6">
                  <span className="bg-black/70 text-amber-300 border border-amber-400/30 text-xs font-medium px-2.5 py-0.5 rounded-md keep-white">
                    {t('ase.modManager.workshopMod', 'Steam Workshop Mod')}
                  </span>
                  <h3 className="text-xl font-semibold text-white keep-white mt-2 leading-tight">
                    {selectedModDetail.name}
                  </h3>
                </div>
              </div>

              {/* Scrollable details */}
              <div className="p-5 overflow-y-auto space-y-5 flex-1 custom-scrollbar">
                {/* Metrics Badges */}
                <div className="grid grid-cols-3 gap-3">
                  <div className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl p-3 text-center">
                    <p className="text-xs text-[var(--text-muted)] font-medium">{t('ase.modManager.workshopId', 'Workshop ID')}</p>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(selectedModDetail.workshopId);
                        toast.success(t('ase.modManager.idCopied', 'Mod ID copied to clipboard'));
                      }}
                      className="text-xs text-[var(--game-accent-ink)] font-mono tabular-nums font-semibold mt-1 flex items-center justify-center gap-1.5 w-full cursor-pointer"
                      title={t('ase.modManager.copyId', 'Copy ID')}
                    >
                      {selectedModDetail.workshopId}
                      <Copy className="w-3 h-3 opacity-70" strokeWidth={1.5} />
                    </button>
                  </div>
                  <div className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl p-3 text-center">
                    <p className="text-xs text-[var(--text-muted)] font-medium">{t('ase.modManager.subscribers', 'Subscribers')}</p>
                    <p className="text-xs text-[var(--text-primary)] font-mono tabular-nums font-semibold mt-1">
                      {selectedModDetail.subscriptions ? selectedModDetail.subscriptions.toLocaleString() : selectedModDetail.subscriberCount ? selectedModDetail.subscriberCount.toLocaleString() : 'N/A'}
                    </p>
                  </div>
                  <div className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl p-3 text-center">
                    <p className="text-xs text-[var(--text-muted)] font-medium">{t('modManager.sort.lastUpdated', 'Last Updated')}</p>
                    <p className="text-xs text-[var(--text-primary)] font-semibold mt-1 tabular-nums">
                      {selectedModDetail.lastUpdated || 'N/A'}
                    </p>
                  </div>
                </div>

                {/* Description */}
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-[var(--text-muted)]">{t('ase.modManager.description', 'Mod Description')}</h4>
                  <div className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl p-4 text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed max-h-48 overflow-y-auto whitespace-pre-wrap custom-scrollbar">
                    {selectedModDetail.description || 'No description available on Steam Workshop.'}
                  </div>
                </div>

                {/* Actions Section for Installed Mod */}
                {isInstalled(selectedModDetail.workshopId) && (
                  <div className="flex gap-3 pt-4 border-t border-[var(--border)]">
                    <button
                      type="button"
                      onClick={() => handleRepairMod(selectedModDetail.workshopId, true)}
                      disabled={isRepairing}
                      className="flex-1 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {isRepairing ? <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} /> : <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />}
                      {t('ase.modManager.forceRedownload', 'Force Redownload')}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenModFolder(selectedModDetail.workshopId)}
                      className="flex-1 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" strokeWidth={1.5} />
                      {t('ase.modManager.openFolder', 'Open Mod Folder')}
                    </button>
                  </div>
                )}
              </div>

              {/* Footer Actions */}
              <div className="p-4 border-t border-[var(--border)] bg-[var(--bg-deep)] flex items-center justify-between">
                <a
                  href={`https://steamcommunity.com/sharedfiles/filedetails/?id=${selectedModDetail.workshopId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    e.preventDefault();
                    const url = `https://steamcommunity.com/sharedfiles/filedetails/?id=${selectedModDetail.workshopId}`;
                    openUrl(url).catch(err => {
                      console.error("Failed to open workshop:", err);
                      window.open(url, '_blank');
                    });
                  }}
                  className="flex items-center gap-2 px-4 h-9 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors border border-[var(--border)]"
                >
                  <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} /> {t('ase.modManager.viewWorkshop', 'View on Workshop')}
                </a>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedModDetail(null)}
                    className="px-4 h-9 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                  >
                    {t('common.close', 'Close')}
                  </button>
                  {selectedModDetail.workshopId === '0' ? (
                    <button
                      type="button"
                      disabled
                      className="px-4 h-9 bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/25 rounded-lg text-xs font-medium cursor-not-allowed flex items-center gap-1.5"
                    >
                      <AlertCircle className="w-4 h-4" strokeWidth={1.5} /> API Key Required
                    </button>
                  ) : isInstalled(selectedModDetail.workshopId) ? (
                    <button
                      type="button"
                      onClick={() => {
                        handleRemove(selectedModDetail.workshopId);
                        setSelectedModDetail(null);
                      }}
                      className="px-4 h-9 bg-rose-500/10 hover:bg-rose-600 hover:text-white text-rose-700 dark:text-rose-300 border border-rose-500/25 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} /> {t('modManager.uninstallMod', 'Uninstall Mod')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        handleInstallSingle(selectedModDetail.workshopId, selectedModDetail.name, selectedModDetail.previewUrl || selectedModDetail.cachedImageUrl);
                        setSelectedModDetail(null);
                      }}
                      className="px-5 h-9 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                      {t('ase.modManager.installMod', 'Install Mod')}
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Diagnostics Modal */}
      <AnimatePresence>
        {showDiagnosticModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16, ease: UNSLOP_EASE }}
              className="absolute inset-0 bg-black/75"
              onClick={() => !isDiagnosing && setShowDiagnosticModal(false)}
            />
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.18, ease: UNSLOP_EASE }}
              className="relative w-full max-w-2xl bg-[var(--surface)] border border-[var(--border)] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
            >
              <div className="flex items-center justify-between p-4 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-sky-500/10 border border-sky-500/25 rounded-lg text-sky-500">
                    <ShieldCheck className="w-4 h-4" strokeWidth={1.5} />
                  </div>
                  <div>
                    <h3 className="font-semibold text-sm text-[var(--text-primary)]">{t('ase.modManager.diagTitle', 'Spawn Validation Diagnostics')}</h3>
                    <p className="text-xs text-[var(--text-secondary)]">{t('ase.modManager.diagDesc', 'Checking for modded creature spawn issues')}</p>
                  </div>
                </div>
                {!isDiagnosing && (
                  <button
                    type="button"
                    onClick={() => setShowDiagnosticModal(false)}
                    className="p-1.5 hover:bg-[var(--surface-hover)] rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" strokeWidth={1.5} />
                  </button>
                )}
              </div>

              <div className="p-5 overflow-y-auto custom-scrollbar flex-1">
                {isDiagnosing ? (
                  <div className="flex flex-col items-center justify-center py-12 gap-3">
                    <Loader2 className="w-8 h-8 text-sky-500 animate-spin" strokeWidth={1.5} />
                    <p className="text-[var(--text-muted)] text-xs">{t('ase.modManager.analyzing', 'Analyzing Game.ini configuration')}</p>
                  </div>
                ) : diagnosticResult ? (
                  <div className="space-y-4">
                    <div className={`p-4 rounded-xl border flex gap-3 ${
                      diagnosticResult.issues_found
                        ? 'bg-amber-500/10 border-amber-500/25'
                        : 'bg-emerald-500/10 border-emerald-500/25'
                    }`}>
                      {diagnosticResult.issues_found ? (
                        <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" strokeWidth={1.5} />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" strokeWidth={1.5} />
                      )}
                      <div>
                        <h4 className={`font-semibold text-sm ${diagnosticResult.issues_found ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                          {diagnosticResult.issues_found ? t('ase.modManager.issuesDetected', 'Issues Detected') : t('ase.modManager.noIssues', 'No Issues Found')}
                        </h4>
                        <p className="text-xs sm:text-sm mt-1 text-[var(--text-secondary)]">
                          {diagnosticResult.issues_found
                            ? t('ase.modManager.issuesDesc', 'The server configuration is missing required spawn container entries for some active mods.')
                            : t('ase.modManager.noIssuesDesc', 'All active mods have their spawn containers properly registered in Game.ini.')}
                        </p>
                      </div>
                    </div>

                    {diagnosticResult.missing_spawn_entries && diagnosticResult.missing_spawn_entries.length > 0 && (
                      <div className="bg-[var(--bg-deep)] rounded-xl border border-[var(--border)] overflow-hidden">
                        <div className="px-4 py-2 border-b border-[var(--border)] bg-[var(--surface)]">
                          <h4 className="text-xs font-semibold text-[var(--text-muted)]">{t('ase.modManager.missingEntries', 'Missing Config Entries')}</h4>
                        </div>
                        <ul className="divide-y divide-[var(--border)]">
                          {diagnosticResult.missing_spawn_entries.map((entry: string, idx: number) => (
                            <li key={idx} className="p-3 text-amber-700 dark:text-amber-300 font-mono text-xs break-all">
                              {entry}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-12 gap-3 text-rose-500">
                    <AlertCircle className="w-8 h-8" strokeWidth={1.5} />
                    <p className="text-sm">{t('ase.modManager.diagNoData', 'Failed to retrieve diagnostic data.')}</p>
                  </div>
                )}
              </div>

              <div className="p-4 border-t border-[var(--border)] bg-[var(--bg-deep)] flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowDiagnosticModal(false)}
                  disabled={isDiagnosing}
                  className="px-4 h-9 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] rounded-lg text-xs font-medium transition-colors disabled:opacity-50 border border-[var(--border)] cursor-pointer"
                >
                  {t('common.close', 'Close')}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
