import { memo } from 'react';
import {
    LayoutGrid,
    List,
    Lock,
    Maximize2,
    Minus,
    Network,
    Plus,
    RotateCcw,
    Sparkles,
    Unlock,
} from 'lucide-react';
import { cn } from '../../../utils/helpers';
import type { ViewMode } from './types/cluster';

interface ClusterCanvasControlsProps {
    viewMode: ViewMode;
    onViewModeChange: (mode: ViewMode) => void;
    zoom: number;
    locked: boolean;
    onZoomIn: () => void;
    onZoomOut: () => void;
    onResetZoom: () => void;
    onFit: () => void;
    onAutoArrange: () => void;
    onResetLayout: () => void;
    onToggleLock: () => void;
}

export const ClusterCanvasViewToggle = memo(function ClusterCanvasViewToggle({
    viewMode,
    onViewModeChange,
}: Pick<ClusterCanvasControlsProps, 'viewMode' | 'onViewModeChange'>) {
    return (
        <div
            className="inline-flex items-center gap-0.5 p-1 rounded-[10px] bg-[var(--surface)]/95 border border-[var(--border-hover)] shadow-lg backdrop-blur-sm"
            role="tablist"
            aria-label="Topology view mode"
        >
            <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'map'}
                onClick={() => onViewModeChange('map')}
                className={cn(
                    'flex items-center gap-1.5 h-7 px-3 rounded-[7px] text-xs font-medium transition-colors cursor-pointer border',
                    viewMode === 'map'
                        ? 'bg-emerald-500/15 text-emerald-500 dark:text-[#4cc38a] border-emerald-500/35'
                        : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                )}
            >
                <Network className="w-3.5 h-3.5" strokeWidth={1.6} />
                <span>Map</span>
            </button>
            <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'list'}
                onClick={() => onViewModeChange('list')}
                className={cn(
                    'flex items-center gap-1.5 h-7 px-3 rounded-[7px] text-xs font-medium transition-colors cursor-pointer border',
                    viewMode === 'list'
                        ? 'bg-emerald-500/15 text-emerald-500 dark:text-[#4cc38a] border-emerald-500/35'
                        : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                )}
            >
                <List className="w-3.5 h-3.5" strokeWidth={1.6} />
                <span>List</span>
            </button>
        </div>
    );
});

export const ClusterCanvasControls = memo(function ClusterCanvasControls({
    zoom,
    locked,
    onZoomIn,
    onZoomOut,
    onResetZoom,
    onFit,
    onAutoArrange,
    onResetLayout,
    onToggleLock,
}: Omit<ClusterCanvasControlsProps, 'viewMode' | 'onViewModeChange'>) {
    return (
        <div
            className="flex flex-wrap items-center gap-1.5"
            onMouseDown={(e) => e.stopPropagation()}
        >
            {/* Fit */}
            <button
                type="button"
                onClick={onFit}
                className="flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-[var(--surface)]/95 hover:bg-[var(--surface-hover)] border border-[var(--border-hover)] text-xs font-medium text-[var(--text-primary)] transition-colors cursor-pointer shadow-lg backdrop-blur-sm"
                title="Fit topology to screen (F)"
            >
                <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                <span>Fit</span>
            </button>

            {/* Zoom group */}
            <div className="inline-flex items-center h-8 rounded-lg bg-[var(--surface)]/95 border border-[var(--border-hover)] shadow-lg backdrop-blur-sm overflow-hidden">
                <button
                    type="button"
                    onClick={onZoomOut}
                    className="w-8 h-full flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                    title="Zoom out (-)"
                    aria-label="Zoom out"
                >
                    <Minus className="w-3.5 h-3.5" strokeWidth={1.6} />
                </button>
                <button
                    type="button"
                    onClick={onResetZoom}
                    className="px-2 h-full text-xs font-mono tabular-nums text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer border-x border-[var(--border)] min-w-[52px]"
                    title="Reset zoom to 100% (0)"
                >
                    {Math.round(zoom * 100)}%
                </button>
                <button
                    type="button"
                    onClick={onZoomIn}
                    className="w-8 h-full flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                    title="Zoom in (+)"
                    aria-label="Zoom in"
                >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.6} />
                </button>
            </div>

            {/* Layout controls */}
            <button
                type="button"
                onClick={onAutoArrange}
                className="flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-[var(--surface)]/95 hover:bg-[var(--surface-hover)] border border-[var(--border-hover)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer shadow-lg backdrop-blur-sm"
                title="Auto arrange topology"
            >
                <Sparkles className="w-3.5 h-3.5" strokeWidth={1.6} />
                <span className="hidden sm:inline">Auto</span>
            </button>

            <button
                type="button"
                onClick={onResetLayout}
                className="flex items-center justify-center w-8 h-8 rounded-lg bg-[var(--surface)]/95 hover:bg-[var(--surface-hover)] border border-[var(--border-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer shadow-lg backdrop-blur-sm"
                title="Reset layout"
                aria-label="Reset layout"
            >
                <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.6} />
            </button>

            <button
                type="button"
                onClick={onToggleLock}
                className={cn(
                    'flex items-center justify-center w-8 h-8 rounded-lg border transition-colors cursor-pointer shadow-lg backdrop-blur-sm',
                    locked
                        ? 'bg-amber-500/15 border-amber-500/35 text-amber-500 dark:text-amber-400'
                        : 'bg-[var(--surface)]/95 hover:bg-[var(--surface-hover)] border-[var(--border-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                )}
                title={locked ? 'Unlock layout dragging' : 'Lock layout dragging'}
                aria-label={locked ? 'Unlock layout' : 'Lock layout'}
            >
                {locked ? (
                    <Lock className="w-3.5 h-3.5" strokeWidth={1.6} />
                ) : (
                    <Unlock className="w-3.5 h-3.5" strokeWidth={1.6} />
                )}
            </button>

            <span className="hidden xl:inline-flex items-center gap-1 px-2 h-8 rounded-lg text-[10.5px] text-[var(--text-muted)] select-none">
                <LayoutGrid className="w-3 h-3" strokeWidth={1.5} />
                <span>{locked ? 'Locked' : 'Drag nodes or pan'}</span>
            </span>
        </div>
    );
});
