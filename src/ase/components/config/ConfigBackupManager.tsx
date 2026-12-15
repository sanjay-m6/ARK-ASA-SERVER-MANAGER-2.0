import { useEffect, useState, useCallback } from 'react';
import {
  listAseConfigBackups,
  createAseConfigBackup,
  restoreAseConfigBackup,
  type AseConfigBackupInfo
} from '../../utils/aseCommands';
import { Archive, Plus, RotateCcw, Loader2, Calendar, HardDrive, ShieldCheck } from 'lucide-react';
import { toast } from 'react-hot-toast';

interface ConfigBackupManagerProps {
  serverId: number | null;
}

export default function ConfigBackupManager({ serverId }: ConfigBackupManagerProps) {
  const [backups, setBackups] = useState<AseConfigBackupInfo[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [restoringFilename, setRestoringFilename] = useState<string | null>(null);

  const fetchBackups = useCallback(async () => {
    if (!serverId) return;
    setIsLoading(true);
    try {
      const data = await listAseConfigBackups(serverId);
      setBackups(data);
    } catch (e) {
      console.error(e);
      toast.error('Failed to load configuration backups');
    } finally {
      setIsLoading(false);
    }
  }, [serverId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchBackups();
  }, [fetchBackups]);

  const handleCreateBackup = async () => {
    if (!serverId) return;
    setIsCreating(true);
    try {
      const filename = await createAseConfigBackup(serverId);
      toast.success(`Backup ${filename} created`);
      fetchBackups();
    } catch (e) {
      toast.error(`Failed to create backup: ${e}`);
    } finally {
      setIsCreating(false);
    }
  };

  const handleRestoreBackup = async (filename: string) => {
    if (!serverId) return;
    if (!confirm(`Are you absolutely sure you want to restore the backup "${filename}"? This will overwrite all your current configurations.`)) {
      return;
    }

    setRestoringFilename(filename);
    try {
      await restoreAseConfigBackup(serverId, filename);
      toast.success('Configuration restored');
      // Proactively trigger app state update or notification
    } catch (e) {
      toast.error(`Failed to restore backup: ${e}`);
    } finally {
      setRestoringFilename(null);
    }
  };

  const formatSize = (bytes: number): string => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const formatDate = (isoString: string): string => {
    if (!isoString) return 'Unknown Date';
    try {
      const d = new Date(isoString);
      return d.toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short'
      });
    } catch {
      return isoString;
    }
  };

  if (!serverId) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-[var(--text-muted)]">
        <Archive className="w-10 h-10 mb-3" strokeWidth={1.5} />
        <p className="text-xs">Select a server to manage config backups</p>
      </div>
    );
  }

  return (
    <div className="theme-ase flex flex-col h-full space-y-4">
      {/* Header and Create Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--border)]">
        <div>
          <h3 className="text-sm font-medium text-[var(--text-primary)]">Config Backup History</h3>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">Restore previously saved configuration bundles</p>
        </div>

        <button
          type="button"
          onClick={handleCreateBackup}
          disabled={isCreating || isLoading}
          className="h-9 px-3.5 bg-[var(--game-accent)] hover:opacity-90 disabled:opacity-40 text-zinc-950 rounded-[8px] text-xs font-medium flex items-center gap-2 transition-opacity duration-150 ease-unslop self-start sm:self-auto cursor-pointer disabled:cursor-not-allowed"
        >
          {isCreating ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
          ) : (
            <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
          )}
          <span>Create Backup</span>
        </button>
      </div>

      {/* Backup List */}
      <div className="flex-1 min-h-[350px] relative overflow-y-auto pr-1 custom-scrollbar">
        {isLoading ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-[var(--text-secondary)] bg-[var(--bg-deep)]/60 rounded-[10px]">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--game-accent-ink)] mb-2" strokeWidth={1.5} />
            <span className="text-xs font-medium">Fetching backups</span>
          </div>
        ) : backups.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-[var(--text-muted)] border border-dashed border-[var(--border)] rounded-[12px]">
            <Archive className="w-8 h-8 mb-2.5" strokeWidth={1.5} />
            <p className="text-xs font-medium text-[var(--text-secondary)]">No configuration backups found</p>
            <p className="text-xs text-[var(--text-muted)] mt-1 max-w-[260px] text-center">
              Create a backup to protect custom difficulty offsets, dino multipliers, and server rules
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {backups.map((backup) => (
              <div
                key={backup.filename}
                className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-4 bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[10px] transition-colors duration-150 ease-unslop"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-mono font-medium text-[var(--text-primary)] truncate max-w-[280px] md:max-w-md">
                      {backup.filename}
                    </span>
                    <span className="px-2 py-0.5 rounded-[4px] bg-[var(--bg-deep)] text-xs font-mono text-[var(--text-secondary)] border border-[var(--border)]">
                      ZIP Archive
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--text-muted)] tabular-nums">
                    <span className="flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                      <span>{formatDate(backup.createdAt)}</span>
                    </span>
                    <span className="flex items-center gap-1.5 font-mono">
                      <HardDrive className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                      <span>{formatSize(backup.sizeBytes)}</span>
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 self-end md:self-auto shrink-0">
                  <button
                    type="button"
                    onClick={() => handleRestoreBackup(backup.filename)}
                    disabled={restoringFilename !== null}
                    className="h-8 px-3 text-[var(--game-accent-ink)] bg-[var(--game-accent-soft)] hover:bg-[var(--game-accent)] hover:text-zinc-950 border border-[var(--game-accent-border)] rounded-[8px] text-xs font-medium transition-colors duration-150 ease-unslop flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {restoringFilename === backup.filename ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                    ) : (
                      <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
                    )}
                    <span>Restore</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Safety Notice */}
      <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[10px] p-3 flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 text-[var(--game-accent-ink)] mt-0.5 shrink-0" strokeWidth={1.5} />
        <div className="space-y-0.5">
          <p className="text-xs font-medium text-[var(--text-primary)]">Configuration Files Only</p>
          <p className="text-xs text-[var(--text-secondary)] leading-5">
            Restoring a backup only replaces INI configuration files without modifying player databases or world saves
          </p>
        </div>
      </div>
    </div>
  );
}
