import { memo } from 'react';
import { AlertTriangle, Map as MapIcon, MoreVertical } from 'lucide-react';
import { cn } from '../../../utils/helpers';
import type { ClusterNodeData, NodePosition } from './types/cluster';
import { CARD_HEIGHT, CARD_WIDTH } from './utils/clusterLayoutEngine';
import {
    STATUS_COLORS,
    formatPlayerRatio,
    getVisualStatusLabel,
} from './utils/clusterStatus';

interface ClusterServerCardProps {
    node: ClusterNodeData;
    position: NodePosition;
    isSelected: boolean;
    isDimmed: boolean;
    isDragging: boolean;
    locked: boolean;
    onMouseDown: (e: React.MouseEvent, serverId: number) => void;
    onHoverChange: (serverId: number | null) => void;
    onClick: (serverId: number) => void;
    onQuickActionClick?: (e: React.MouseEvent, serverId: number) => void;
}

export const ClusterServerCard = memo(function ClusterServerCard({
    node,
    position,
    isSelected,
    isDimmed,
    isDragging,
    locked,
    onMouseDown,
    onHoverChange,
    onClick,
}: ClusterServerCardProps) {
    const color = STATUS_COLORS[node.visualStatus];
    const statusLabel = getVisualStatusLabel(node.visualStatus, node.statusRaw);
    const hasIssues = node.warningCount > 0 || node.criticalCount > 0;

    return (
        <div
            role="button"
            tabIndex={0}
            data-server-id={node.serverId}
            onMouseDown={(e) => onMouseDown(e, node.serverId)}
            onMouseEnter={() => onHoverChange(node.serverId)}
            onMouseLeave={() => onHoverChange(null)}
            onClick={(e) => {
                e.stopPropagation();
                onClick(node.serverId);
            }}
            onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onClick(node.serverId);
                }
            }}
            className={cn(
                'group absolute rounded-xl overflow-hidden select-none border bg-[var(--surface)] text-left',
                'transition-[border-color,box-shadow,opacity,transform] duration-150 ease-out',
                locked ? 'cursor-pointer' : isDragging ? 'cursor-grabbing z-40' : 'cursor-grab hover:z-30',
                isSelected && 'z-30',
                isDimmed ? 'opacity-45' : 'opacity-100',
                'focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60'
            )}
            style={{
                width: CARD_WIDTH,
                height: CARD_HEIGHT,
                left: position.x - CARD_WIDTH / 2,
                top: position.y - CARD_HEIGHT / 2,
                borderColor: isSelected
                    ? color
                    : node.visualStatus === 'online'
                      ? `${color}70`
                      : 'var(--border-hover)',
                boxShadow: isSelected
                    ? `0 0 0 2px ${color}35, 0 12px 30px rgba(0,0,0,0.42)`
                    : '0 8px 24px rgba(0,0,0,0.28)',
            }}
            title={`${node.name} — ${node.friendlyMapName} (${statusLabel})`}
            aria-label={`${node.name}, map ${node.friendlyMapName}, ${statusLabel}`}
        >
            {/* Map Thumbnail ABOVE server info */}
            <div className="relative h-[108px] w-full overflow-hidden bg-[var(--bg-deep)] border-b border-[var(--border)]">
                {node.thumbnailUrl ? (
                    <img
                        src={node.thumbnailUrl}
                        alt={node.friendlyMapName}
                        draggable={false}
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                    />
                ) : (
                    <div
                        className="w-full h-full flex flex-col items-center justify-center gap-1.5 px-3 text-center"
                        style={{
                            background: `linear-gradient(135deg, ${node.mapAccentColor}22 0%, rgba(15,23,42,0.92) 100%)`,
                        }}
                    >
                        <MapIcon className="w-6 h-6 text-slate-300/80" strokeWidth={1.5} />
                        <span className="text-[11px] font-medium text-slate-200 truncate max-w-full">
                            {node.friendlyMapName}
                        </span>
                        <span className="text-[9px] font-mono text-slate-400">
                            {node.isUnknownMap ? 'Custom / Unknown Map' : 'No Preview'}
                        </span>
                    </div>
                )}

                {/* Subtle bottom scrim for legibility */}
                <div
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/60 to-transparent"
                    aria-hidden="true"
                />

                {/* Top-right warning/outdated indicator */}
                {(hasIssues || node.outdated) && (
                    <div
                        className={cn(
                            'absolute top-2 right-2 flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium border backdrop-blur-sm',
                            node.criticalCount > 0
                                ? 'bg-rose-950/80 border-rose-500/50 text-rose-200'
                                : 'bg-amber-950/80 border-amber-500/50 text-amber-200'
                        )}
                        title={
                            node.criticalCount > 0
                                ? `${node.criticalCount} critical issue(s)`
                                : node.warningCount > 0
                                  ? `${node.warningCount} warning(s)`
                                  : 'Update available'
                        }
                    >
                        <AlertTriangle className="w-3 h-3" strokeWidth={1.75} />
                        <span>{node.criticalCount + node.warningCount || '!'}</span>
                    </div>
                )}

                {/* Top-left quick menu affordance */}
                <div className="pointer-events-none absolute top-2 left-2 opacity-0 group-hover:opacity-100 transition-opacity duration-150">
                    <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-black/55 border border-white/15 text-white/90">
                        <MoreVertical className="w-3.5 h-3.5" strokeWidth={1.6} />
                    </span>
                </div>
            </div>

            {/* Server Info Footer */}
            <div className="h-[70px] px-3 py-2 flex flex-col justify-between bg-[var(--surface)]">
                <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="text-[13px] font-semibold text-[var(--text-primary)] truncate">
                        {node.name}
                    </span>
                    <span
                        className="inline-flex items-center gap-1 text-[10.5px] font-medium shrink-0"
                        style={{ color }}
                    >
                        <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: color }}
                            aria-hidden="true"
                        />
                        <span>{statusLabel}</span>
                    </span>
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] min-w-0">
                    <span className="text-[var(--text-secondary)] truncate">
                        {node.friendlyMapName}
                    </span>
                    <span className="font-mono tabular-nums text-[var(--text-secondary)] shrink-0">
                        {formatPlayerRatio(node.players, node.maxPlayers)}
                    </span>
                </div>
            </div>
        </div>
    );
});
