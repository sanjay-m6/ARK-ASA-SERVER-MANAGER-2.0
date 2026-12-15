import { useEffect } from 'react';
import { useAseConfigStore } from '../../stores/aseConfigStore';
import { Save, RotateCcw, FileText, Loader2, Info } from 'lucide-react';
import { toast } from 'react-hot-toast';

interface RawIniEditorProps {
  serverId: number | null;
}

export default function RawIniEditor({ serverId }: RawIniEditorProps) {
  const {
    rawData,
    activeFile,
    isLoading,
    isDirty,
    setActiveFile,
    loadIni,
    saveIni,
    setRawData,
  } = useAseConfigStore();

  useEffect(() => {
    if (serverId) {
      loadIni(serverId, activeFile);
    }
  }, [serverId, activeFile, loadIni]);

  const handleFileChange = (filename: string) => {
    if (isDirty) {
      if (!confirm('You have unsaved changes. Switch file anyway?')) {
        return;
      }
    }
    setActiveFile(filename);
  };

  const handleSave = async () => {
    if (!serverId) return;
    try {
      await saveIni(serverId, true);
      toast.success(`${activeFile} saved`);
    } catch (e) {
      toast.error(`Failed to save INI: ${e}`);
    }
  };

  const handleReset = async () => {
    if (!serverId) return;
    try {
      await loadIni(serverId, activeFile);
      toast.success('Configuration reloaded from server');
    } catch (e) {
      toast.error(`Failed to reload INI: ${e}`);
    }
  };

  if (!serverId) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-[var(--text-muted)]">
        <FileText className="w-10 h-10 mb-3" strokeWidth={1.5} />
        <p className="text-xs">Select a server to edit configurations</p>
      </div>
    );
  }

  return (
    <div className="theme-ase flex flex-col h-full space-y-4">
      {/* File Selector and Actions Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--border)]">
        <div className="flex items-center gap-1 bg-[var(--bg-deep)] p-1 rounded-[10px] border border-[var(--border)] self-start">
          {['GameUserSettings.ini', 'Game.ini'].map((file) => (
            <button
              key={file}
              type="button"
              onClick={() => handleFileChange(file)}
              className={`h-8 px-3 rounded-[6px] text-xs font-mono font-medium border transition-colors duration-150 ease-unslop cursor-pointer ${
                activeFile === file
                  ? 'bg-[var(--game-accent-soft)] text-[var(--game-accent-ink)] border-[var(--game-accent-border)]'
                  : 'bg-transparent text-[var(--text-secondary)] border-transparent hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
              }`}
            >
              {file}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleReset}
            disabled={isLoading}
            className="h-9 px-3 text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] text-xs font-medium transition-colors duration-150 ease-unslop flex items-center gap-2 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Reload</span>
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={isLoading || !isDirty}
            className="h-9 px-3.5 bg-[var(--game-accent)] hover:opacity-90 disabled:opacity-40 text-zinc-950 rounded-[8px] text-xs font-medium flex items-center gap-2 transition-opacity duration-150 ease-unslop cursor-pointer disabled:cursor-not-allowed"
          >
            <Save className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Save INI</span>
          </button>
        </div>
      </div>

      {/* Editor Textarea */}
      <div className="relative flex-1 min-h-[350px] bg-[var(--input-background)] rounded-[10px] border border-[var(--input-border)] overflow-hidden flex flex-col">
        {isLoading ? (
          <div className="absolute inset-0 bg-[var(--bg-deep)]/90 flex flex-col items-center justify-center text-[var(--text-secondary)] z-10">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--game-accent-ink)] mb-2" strokeWidth={1.5} />
            <span className="text-xs font-medium">Loading raw configuration</span>
          </div>
        ) : null}

        <textarea
          value={rawData ?? ''}
          onChange={(e) => setRawData(e.target.value)}
          spellCheck={false}
          className="w-full flex-1 p-4 bg-transparent text-[var(--text-primary)] font-mono text-xs leading-relaxed resize-none focus:outline-none custom-scrollbar overflow-y-auto placeholder:text-[var(--text-muted)]"
          placeholder="; Add configuration lines here"
        />
      </div>

      {/* Quick Tips */}
      <div className="text-xs text-[var(--text-muted)] flex items-center gap-2 px-1">
        <Info className="w-3.5 h-3.5 text-[var(--game-accent-ink)] shrink-0" strokeWidth={1.5} />
        <span>
          Direct edits override visual controls. Match standard INI syntax:{' '}
          <code className="font-mono text-[var(--text-secondary)]">[SectionName]</code> followed by{' '}
          <code className="font-mono text-[var(--text-secondary)]">Key=Value</code>
        </span>
      </div>
    </div>
  );
}
