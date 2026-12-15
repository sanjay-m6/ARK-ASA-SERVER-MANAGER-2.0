import React, { useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Pin,
  Star,
  Archive,
  Edit2,
  MoreVertical,
  Minimize2,
  Maximize2,
  Zap,
  Tag,
  FileText,
  Trash2,
  RotateCw,
  Square,
  HardDrive,
  GitBranch,
  Check,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useServerOrganizationStore } from '../../stores/serverOrganizationStore';
import type { Server } from '../../types';
import { cn } from '../../utils/helpers';

interface EnhancedServerCardProps {
  server: Server;
  serverVersion?: string;
  isArchived?: boolean;
  isDragging?: boolean;
  onOpenServer?: (server: Server) => void;
  onStartServer?: (serverId: number) => void;
  onStopServer?: (serverId: number) => void;
  onRestartServer?: (serverId: number) => void;
  onDeleteServer?: (serverId: number) => void;
  onArchive?: (serverId: number) => void;
  onRestore?: (serverId: number) => void;
  onMoveServer?: (server: Server) => void;
}

export const EnhancedServerCard: React.FC<EnhancedServerCardProps> = ({
  server,
  serverVersion,
  isArchived = false,
  isDragging = false,
  onOpenServer,
  onStartServer,
  onStopServer,
  onRestartServer,
  onDeleteServer,
  onArchive,
  onRestore,
  onMoveServer,
}) => {
  const { customizations, updateServerCustomization } = useServerOrganizationStore();
  const customization = customizations.get(server.id);
  
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(customization?.displayName || server.name);
  const [showNotes, setShowNotes] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const displayName = customization?.displayName || server.name;
  const isMinimized = customization?.isMinimized ?? false;
  const isPinned = customization?.isPinned ?? false;
  const isFavorite = customization?.favorite ?? false;
  const tags = customization?.tags ?? [];
  const colorTag = customization?.colorTag;
  const notes = customization?.notes;

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'online':
        return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/25';
      case 'running':
        return 'bg-sky-500/15 text-sky-400 border-sky-500/25';
      case 'starting':
        return 'bg-amber-500/15 text-amber-400 border-amber-500/25';
      case 'stopped':
        return 'bg-[var(--surface-hover)] text-[var(--text-secondary)] border-[var(--border)]';
      case 'crashed':
        return 'bg-rose-500/15 text-rose-400 border-rose-500/25';
      default:
        return 'bg-[var(--surface-hover)] text-[var(--text-secondary)] border-[var(--border)]';
    }
  };

  const handleTogglePin = () => {
    updateServerCustomization({
      ...(customization || {
        serverId: server.id,
        displayName: server.name,
        colorTag: undefined,
        isPinned: false,
        pinOrder: 0,
        isMinimized: false,
        tags: [],
        favorite: false,
        notes: undefined,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
      isPinned: !isPinned,
    });
    toast.success(isPinned ? 'Server unpinned' : 'Server pinned to top');
  };

  const handleToggleFavorite = () => {
    updateServerCustomization({
      ...(customization || {
        serverId: server.id,
        displayName: server.name,
        colorTag: undefined,
        isPinned: false,
        pinOrder: 0,
        isMinimized: false,
        tags: [],
        favorite: false,
        notes: undefined,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
      favorite: !isFavorite,
    });
    toast.success(isFavorite ? 'Removed from favorites' : 'Added to favorites');
  };

  const handleToggleMinimize = () => {
    updateServerCustomization({
      ...(customization || {
        serverId: server.id,
        displayName: server.name,
        colorTag: undefined,
        isPinned: false,
        pinOrder: 0,
        isMinimized: false,
        tags: [],
        favorite: false,
        notes: undefined,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
      isMinimized: !isMinimized,
    });
  };

  const handleRename = () => {
    if (renameValue && renameValue !== customization?.displayName) {
      updateServerCustomization({
        ...(customization || {
          serverId: server.id,
          displayName: renameValue,
          colorTag: undefined,
          isPinned: false,
          pinOrder: 0,
          isMinimized: false,
          tags: [],
          favorite: false,
          notes: undefined,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
        displayName: renameValue,
      });
      toast.success('Server renamed');
    }
    setIsRenaming(false);
  };


  const handleRemoveTag = (tag: string) => {
    const newTags = tags.filter((t) => t !== tag);
    updateServerCustomization({
      ...(customization || {
        serverId: server.id,
        displayName: server.name,
        colorTag: undefined,
        isPinned: false,
        pinOrder: 0,
        isMinimized: false,
        tags: [],
        favorite: false,
        notes: undefined,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
      tags: newTags,
    });
  };

  const cardContent = (
    <motion.div
      layout
      className={cn(
        'group relative rounded-xl border transition-colors',
        isDragging ? 'opacity-50' : 'opacity-100',
        isArchived ? 'border-amber-500/30 bg-amber-500/5' : 'border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-hover)]'
      )}
      style={colorTag ? { borderColor: `${colorTag}66` } : undefined}
    >
      {/* Background Banner */}
      {customization?.customBanner && (
        <div
          className="absolute inset-x-0 top-0 h-24 rounded-t-xl bg-cover bg-center opacity-20"
          style={{ backgroundImage: `url(${customization.customBanner})` }}
        />
      )}

      {/* Pinned Indicator */}
      {isPinned && (
        <div className="absolute -right-2 -top-2 z-10 rounded-full bg-sky-500 p-1.5 shadow-md text-slate-950">
          <Pin className="h-3.5 w-3.5" fill="currentColor" />
        </div>
      )}

      <div className="relative p-4">
        {/* Header Section */}
        <div className="mb-3 flex items-start justify-between gap-2">
          <div className="flex-1 min-w-0">
            {isRenaming ? (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleRename();
                    if (e.key === 'Escape') setIsRenaming(false);
                  }}
                  className="flex-1 rounded-md bg-[var(--input-background)] border border-sky-500/50 px-2 py-1 text-sm text-[var(--text-primary)] outline-none"
                  autoFocus
                />
                <button
                  onClick={handleRename}
                  aria-label="Save name"
                  className="rounded-md p-1.5 text-emerald-400 hover:bg-emerald-500/15 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <h3
                className="truncate text-base font-semibold text-[var(--text-primary)] cursor-pointer hover:text-sky-400 transition-colors"
                onClick={() => isRenaming || onOpenServer?.(server)}
              >
                {displayName}
              </h3>
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
            <button
              onClick={handleToggleFavorite}
              className={cn(
                'p-1.5 rounded-md transition-colors cursor-pointer',
                isFavorite ? 'bg-amber-500/15 text-amber-400' : 'bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              )}
              title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
            >
              <Star className="h-4 w-4" fill={isFavorite ? 'currentColor' : 'none'} />
            </button>

            <button
              onClick={handleToggleMinimize}
              className="p-1.5 rounded-md bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              title={isMinimized ? 'Expand' : 'Minimize'}
            >
              {isMinimized ? <Maximize2 className="h-4 w-4" /> : <Minimize2 className="h-4 w-4" />}
            </button>

            <button
              onClick={handleTogglePin}
              className={cn(
                'p-1.5 rounded-md transition-colors cursor-pointer',
                isPinned ? 'bg-sky-500/15 text-sky-400' : 'bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              )}
              title={isPinned ? 'Unpin' : 'Pin to top'}
            >
              <Pin className="h-4 w-4" fill={isPinned ? 'currentColor' : 'none'} />
            </button>

            <div className="relative" ref={menuRef}>
              <button
                onClick={() => setIsMenuOpen(!isMenuOpen)}
                className="p-1.5 rounded-md bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                <MoreVertical className="h-4 w-4" />
              </button>

              <AnimatePresence>
                {isMenuOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    className="absolute right-0 z-50 w-48 rounded-lg border border-[var(--border)] bg-[var(--surface)] shadow-xl overflow-hidden"
                  >
                    <button
                      onClick={() => {
                        setIsRenaming(true);
                        setIsMenuOpen(false);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                      Quick Rename
                    </button>
                    {!isArchived ? (
                      <button
                        onClick={() => {
                          onArchive?.(server.id);
                          setIsMenuOpen(false);
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-amber-400 transition-colors cursor-pointer"
                      >
                        <Archive className="h-3.5 w-3.5" />
                        Archive Server
                      </button>
                    ) : (
                      <button
                        onClick={() => {
                          onRestore?.(server.id);
                          setIsMenuOpen(false);
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-emerald-400 transition-colors cursor-pointer"
                      >
                        <Archive className="h-3.5 w-3.5" />
                        Restore Server
                      </button>
                    )}
                    <button
                      onClick={() => setIsMenuOpen(false)}
                      className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-sky-400 transition-colors cursor-pointer"
                    >
                      <Tag className="h-3.5 w-3.5" />
                      Add Tags
                    </button>
                    <button
                      onClick={() => {
                        setShowNotes(!showNotes);
                        setIsMenuOpen(false);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-emerald-400 transition-colors cursor-pointer"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      Edit Notes
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onMoveServer?.(server);
                        setIsMenuOpen(false);
                      }}
                      disabled={server.status !== 'stopped' && server.status !== 'crashed'}
                      className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-sky-400 transition-colors disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                    >
                      <HardDrive className="h-3.5 w-3.5" />
                      Move / Rename Folder
                    </button>
                    <div className="my-1 border-t border-[var(--border)]" />
                    <button
                      onClick={() => {
                        onDeleteServer?.(server.id);
                        setIsMenuOpen(false);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete Server
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>

        <AnimatePresence>
          {!isMinimized ? (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="space-y-3"
            >
              {/* Status Badge */}
              <div className="flex items-center justify-between">
                <span className={cn('px-2 py-0.5 rounded-full text-xs font-medium border capitalize', getStatusColor(server.status))}>
                  {server.status}
                </span>
                {isArchived && (
                  <span className="px-2 py-0.5 rounded-full text-xs font-medium border border-amber-500/30 bg-amber-500/10 text-amber-400">
                    Archived
                  </span>
                )}
              </div>

              {/* Server Info Grid */}
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg bg-[var(--bg-primary)] border border-[var(--border)] p-2.5">
                  <p className="text-[var(--text-muted)]">Map</p>
                  <p className="font-medium text-[var(--text-primary)] truncate">{server.config.mapName}</p>
                </div>
                <div className="rounded-lg bg-[var(--bg-primary)] border border-[var(--border)] p-2.5 tabular-nums">
                  <p className="text-[var(--text-muted)]">Players</p>
                  <p className="font-medium text-[var(--text-primary)] font-mono">
                    0/{server.config.maxPlayers}
                  </p>
                </div>
                {serverVersion && (
                  <div className="col-span-2 rounded-lg bg-[var(--bg-primary)] p-2.5 flex items-center justify-between border border-[var(--border)]">
                    <span className="text-[var(--text-secondary)] flex items-center gap-1.5">
                      <GitBranch className="w-3.5 h-3.5 text-sky-400" /> Version
                    </span>
                    <span className="font-mono text-xs font-medium tabular-nums text-sky-400 truncate">{serverVersion}</span>
                  </div>
                )}
              </div>

              {/* Tags */}
              {tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {tags.map((tag) => (
                    <span
                      key={tag}
                      className="flex items-center gap-1 rounded-full bg-sky-500/10 px-2.5 py-0.5 text-xs text-sky-300 border border-sky-500/25 cursor-pointer hover:bg-sky-500/20 transition-colors"
                      onClick={() => handleRemoveTag(tag)}
                    >
                      {tag}
                      <span className="text-sky-400">×</span>
                    </span>
                  ))}
                </div>
              )}

              {/* Notes Section */}
              <AnimatePresence>
                {(showNotes || notes) && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className="rounded-lg bg-[var(--bg-primary)] border border-[var(--border)] p-2.5"
                  >
                    {showNotes && !notes ? (
                      <textarea
                        className="w-full h-20 rounded bg-[var(--input-background)] border border-sky-500/40 text-[var(--text-primary)] text-xs p-2 outline-none"
                        placeholder="Add notes about this server..."
                        defaultValue={notes || ''}
                        onBlur={(e) => {
                          if (e.currentTarget.value !== notes) {
                            updateServerCustomization({
                              ...(customization || {
                                serverId: server.id,
                                displayName: server.name,
                                colorTag: undefined,
                                isPinned: false,
                                pinOrder: 0,
                                isMinimized: false,
                                tags: [],
                                favorite: false,
                                notes: undefined,
                                createdAt: new Date().toISOString(),
                                updatedAt: new Date().toISOString(),
                              }),
                              notes: e.currentTarget.value,
                            });
                            setShowNotes(false);
                          }
                        }}
                      />
                    ) : (
                      <p className="text-xs text-[var(--text-secondary)]">{notes}</p>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Action Buttons */}
              <div className="flex gap-2 pt-1">
                {server.status === 'stopped' && (
                  <button
                    onClick={() => onStartServer?.(server.id)}
                    className="flex-1 flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500/15 py-1.5 text-xs font-medium text-emerald-400 border border-emerald-500/25 hover:bg-emerald-500/25 transition-colors cursor-pointer"
                  >
                    <Zap className="h-3.5 w-3.5" />
                    Start
                  </button>
                )}
                {(server.status === 'running' || server.status === 'online') && (
                  <>
                    <button
                      onClick={() => onRestartServer?.(server.id)}
                      className="flex-1 flex items-center justify-center gap-1.5 rounded-lg bg-amber-500/15 py-1.5 text-xs font-medium text-amber-400 border border-amber-500/25 hover:bg-amber-500/25 transition-colors cursor-pointer"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      Restart
                    </button>
                    <button
                      onClick={() => onStopServer?.(server.id)}
                      className="flex-1 flex items-center justify-center gap-1.5 rounded-lg bg-rose-500/15 py-1.5 text-xs font-medium text-rose-400 border border-rose-500/25 hover:bg-rose-500/25 transition-colors cursor-pointer"
                    >
                      <Square className="h-3.5 w-3.5" />
                      Stop
                    </button>
                  </>
                )}
              </div>
            </motion.div>
          ) : (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex items-center justify-between text-xs"
            >
              <span className={cn('px-2 py-0.5 rounded-full font-medium border capitalize', getStatusColor(server.status))}>
                {server.status}
              </span>
              <span className="text-[var(--text-secondary)]">{server.config.mapName}</span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );

  return cardContent;
};

export default EnhancedServerCard;
