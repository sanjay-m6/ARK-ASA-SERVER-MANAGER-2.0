import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Database, Plus, RotateCcw, Trash2, HardDrive, Loader2 } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { useAseServerStore } from '../stores/aseServerStore';
import { listAseBackups, deleteAseBackup } from '../utils/aseCommands';
import { cn, formatBytes } from '../../utils/helpers';
import type { AseBackup } from '../types/ase.types';
import PageHeader from '../../components/ui/PageHeader';
import ConfirmDialog from '../../components/ui/ConfirmDialog';
import SelectiveRestoreModal from '../../components/backups/SelectiveRestoreModal';
import { getEngineTheme } from '../../utils/gameTheme';

export default function ASEBackups() {
  const { t } = useTranslation();
  const tokens = getEngineTheme('ASE');
  const { activeServer } = useAseServerStore();
  const [selectedServer, setSelectedServer] = useState<number | null>(() => activeServer?.id || null);
  const [backups, setBackups] = useState<AseBackup[]>([]);
  const [isCreating, setIsCreating] = useState(false);
  const [confirmState, setConfirmState] = useState<{ action: 'delete'; id: number } | null>(null);
  const [restoreBackupId, setRestoreBackupId] = useState<number | null>(null);
  const [isConfirmLoading, setIsConfirmLoading] = useState(false);
  const [createOptions, setCreateOptions] = useState({
    includeSaves: true,
    includeConfigs: true,
    includeMods: false,
    includeCluster: false,
  });

  useEffect(() => {
    if (activeServer) {
      setSelectedServer(activeServer.id);
    }
  }, [activeServer]);

  const loadBackups = async (id: number) => {
    try {
      const b = await listAseBackups(id);
      setBackups(b);
    } catch {
      setBackups([]);
    }
  };

  useEffect(() => {
    if (selectedServer) loadBackups(selectedServer);
  }, [selectedServer]);

  const handleCreate = async () => {
    if (!selectedServer) return;
    if (!createOptions.includeSaves && !createOptions.includeConfigs && !createOptions.includeMods && !createOptions.includeCluster) {
      toast.error(t('ase.backups.selectCategory', 'Select at least one backup category'));
      return;
    }
    const opStore = useAseServerStore.getState();
    const acquired = opStore.beginServerOperation(selectedServer, 'backing_up', t('ase.backups.creating', 'Creating backup...'));
    setIsCreating(true);
    try {
      await invoke('create_ase_backup_with_options', {
        serverId: selectedServer,
        options: {
          ...createOptions,
          compressionLevel: 6,
        },
      });
      toast.success(t('ase.backups.created', 'Backup created'));
      loadBackups(selectedServer);
    } catch (e) {
      toast.error(String(e));
    } finally {
      if (acquired) {
        opStore.endServerOperation(selectedServer);
      }
      setIsCreating(false);
    }
  };

  const handleConfirmAction = async () => {
    if (!confirmState || !selectedServer) return;
    setIsConfirmLoading(true);
    try {
      await deleteAseBackup(confirmState.id);
      setBackups(prev => prev.filter(b => b.id !== confirmState.id));
      toast.success(t('ase.backups.deleted', 'Backup deleted'));
      setConfirmState(null);
    } catch (e) {
      toast.error(String(e));
    } finally {
      setIsConfirmLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('ase.backups.title', 'Backups')}
        subtitle={t('ase.backups.subtitle', 'Archive .ark worlds, tribe records, and survivor profiles')}
        icon={Database}
        engine="ASE"
        actions={
          <button
            type="button"
            onClick={handleCreate}
            disabled={isCreating || !selectedServer}
            className={cn('px-4 h-9 rounded-[8px] text-xs flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer', tokens.primaryButton)}
          >
            {isCreating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" strokeWidth={1.5} />}
            <span>{isCreating ? t('ase.backups.creating', 'Creating') : t('ase.backups.create', 'Create backup')}</span>
          </button>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-[var(--surface)] border border-[var(--border)] rounded-xl text-xs text-[var(--text-secondary)]">
        <div className="flex items-center gap-2.5">
          <HardDrive className={cn('w-4 h-4 shrink-0', tokens.accentText)} strokeWidth={1.5} />
          <span>{t('ase.backups.includes', 'Select categories to snapshot independently: saves, configs, mods, or shared cluster data.')}</span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {(
            [
              ['includeSaves', 'Saves'],
              ['includeConfigs', 'Configs'],
              ['includeMods', 'Mods'],
              ['includeCluster', 'Shared Cluster'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={createOptions[key]}
                onChange={(e) => setCreateOptions((prev) => ({ ...prev, [key]: e.target.checked }))}
                className="w-3.5 h-3.5 rounded accent-amber-500 cursor-pointer"
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </div>

      {backups.length === 0 ? (
        <div className="text-center py-12 px-6 border border-dashed border-[var(--border)] rounded-xl bg-[var(--surface)]">
          <Database className="w-8 h-8 text-[var(--text-muted)] mx-auto mb-2 opacity-60" strokeWidth={1.5} />
          <h3 className="text-sm font-medium text-[var(--text-primary)] mb-1">{t('ase.backups.empty', 'No backups')}</h3>
          <p className="text-xs text-[var(--text-secondary)]">{t('ase.backups.emptyDesc', 'Create a backup to snapshot your SavedArks data')}</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {backups.map(b => (
            <div key={b.id} className="bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-xl p-4 flex items-center justify-between gap-4 transition-colors">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className={cn('w-9 h-9 rounded-[8px] border flex items-center justify-center shrink-0', tokens.accentSoftBg, tokens.accentBorder, tokens.accentText)}>
                  <Database className="w-4 h-4" strokeWidth={1.5} />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium font-mono tabular-nums text-[var(--text-primary)]">{new Date(b.createdAt).toLocaleString()}</p>
                  <p className="text-xs font-mono tabular-nums text-[var(--text-muted)] mt-0.5">{formatBytes(b.sizeBytes)}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setRestoreBackupId(b.id)}
                  className={cn('px-3 h-8 border rounded-[6px] text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer', tokens.accentSoftBg, tokens.accentBorder, tokens.accentText)}
                >
                  <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
                  <span>{t('ase.backups.restore', 'Restore')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmState({ action: 'delete', id: b.id })}
                  className="w-8 h-8 flex items-center justify-center rounded-[6px] bg-[var(--bg-deep)] hover:bg-rose-500/12 text-[var(--text-muted)] hover:text-rose-500 border border-[var(--border)] transition-colors cursor-pointer"
                  title={t('common.delete', 'Delete')}
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        isOpen={!!confirmState}
        onClose={() => !isConfirmLoading && setConfirmState(null)}
        onConfirm={handleConfirmAction}
        isLoading={isConfirmLoading}
        title={t('ase.backups.confirmDeleteTitle', 'Delete backup?')}
        message={t('ase.backups.confirmDelete', 'Delete this backup permanently?')}
        variant="danger"
      />

      {selectedServer !== null && restoreBackupId !== null && (
        <SelectiveRestoreModal
          isOpen={restoreBackupId !== null}
          onClose={() => setRestoreBackupId(null)}
          serverId={selectedServer}
          backupId={restoreBackupId}
          isAse={true}
          onRestored={() => loadBackups(selectedServer)}
        />
      )}
    </div>
  );
}
