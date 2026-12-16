import { X, Folder } from 'lucide-react';
import ServerOrganization from '../../pages/tools/ServerOrganization';

interface Props {
  isOpen: boolean;
  onClose: () => void;
}

export default function ServerOrganizationModal({ isOpen, onClose }: Props) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[999] bg-black/70 flex items-center justify-center p-3 sm:p-6">
      <div className="bg-[var(--surface)] border border-[var(--border-hover)] rounded-2xl w-full max-w-7xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl relative z-[1000]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[var(--border)] flex items-center justify-between bg-[var(--bg-deep)] shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-sky-500/10 border border-sky-500/25 flex items-center justify-center">
              <Folder className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
            </div>
            <h2 className="text-lg font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <span>Server Organization Workspace</span>
              <span className="text-xs px-2 py-0.5 rounded-md bg-sky-500/10 border border-sky-500/25 text-sky-400 font-medium">
                Direct Access
              </span>
            </h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Close Workspace"
            className="p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-lg transition-colors cursor-pointer"
            title="Close Workspace"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        {/* Workspace Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[var(--bg-primary)]">
          <ServerOrganization />
        </div>
      </div>
    </div>
  );
}
