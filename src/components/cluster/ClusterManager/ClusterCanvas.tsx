import { useEffect, useRef, useState, useCallback } from 'react';
import { Play, Square, AlertTriangle, Plus, Layers, Map as MapIcon } from 'lucide-react';
import { cn } from '../../../utils/helpers';
import type {
    ClusterHealthTone,
    ClusterNodeData,
    ClusterSelection,
    NodePosition,
    ViewMode,
} from './types/cluster';
import { ClusterConnectionLayer } from './ClusterConnectionLayer';
import { ClusterHub } from './ClusterHub';
import { ClusterServerCard } from './ClusterServerCard';
import { ClusterCanvasControls, ClusterCanvasViewToggle } from './ClusterCanvasControls';
import {
    STATUS_COLORS,
    formatMetricPercent,
    formatPlayerRatio,
    getVisualStatusLabel,
} from './utils/clusterStatus';

interface ClusterCanvasProps {
    clusterName: string;
    clusterIdLabel: string;
    nodes: ClusterNodeData[];
    positions: Record<number, NodePosition>;
    healthTone: ClusterHealthTone;
    healthLabel: string;
    onlineCount: number;
    offlineCount: number;
    warningCount: number;
    totalPlayers: number | null;
    maxCapacity: number;
    viewMode: ViewMode;
    onViewModeChange: (mode: ViewMode) => void;
    zoom: number;
    panX: number;
    panY: number;
    locked: boolean;
    selection: ClusterSelection | null;
    hoveredServerId: number | null;
    onHoverChange: (serverId: number | null) => void;
    onSelectServer: (serverId: number) => void;
    onSelectHub: () => void;
    onClearSelection: () => void;
    onMoveNode: (serverId: number, x: number, y: number) => void;
    onPanChange: (x: number, y: number) => void;
    onWheelZoom: (deltaY: number, clientX: number, clientY: number, rect: DOMRect) => void;
    onZoomIn: () => void;
    onZoomOut: () => void;
    onResetZoom: () => void;
    onFit: () => void;
    onAutoArrange: () => void;
    onResetLayout: () => void;
    onToggleLock: () => void;
    onDimensionsChange: (width: number, height: number) => void;
    onAddServerClick?: () => void;
    onStartServer?: (serverId: number) => void;
    onStopServer?: (serverId: number) => void;
}

export function ClusterCanvas({
    clusterName,
    clusterIdLabel,
    nodes,
    positions,
    healthTone,
    healthLabel,
    onlineCount,
    offlineCount,
    warningCount,
    totalPlayers,
    maxCapacity,
    viewMode,
    onViewModeChange,
    zoom,
    panX,
    panY,
    locked,
    selection,
    hoveredServerId,
    onHoverChange,
    onSelectServer,
    onSelectHub,
    onClearSelection,
    onMoveNode,
    onPanChange,
    onWheelZoom,
    onZoomIn,
    onZoomOut,
    onResetZoom,
    onFit,
    onAutoArrange,
    onResetLayout,
    onToggleLock,
    onDimensionsChange,
    onAddServerClick,
    onStartServer,
    onStopServer,
}: ClusterCanvasProps) {
    const containerRef = useRef<HTMLDivElement>(null);
    const [draggingServerId, setDraggingServerId] = useState<number | null>(null);
    const [isPanning, setIsPanning] = useState(false);

    const dragStateRef = useRef<{
        mode: 'node' | 'pan' | null;
        serverId?: number;
        startClientX: number;
        startClientY: number;
        originX: number;
        originY: number;
        moved: boolean;
    }>({ mode: null, startClientX: 0, startClientY: 0, originX: 0, originY: 0, moved: false });

    // Measure actual canvas dimensions with ResizeObserver
    useEffect(() => {
        const el = containerRef.current;
        if (!el || typeof ResizeObserver === 'undefined') return;
        const obs = new ResizeObserver((entries) => {
            const entry = entries[0];
            if (!entry) return;
            const { width, height } = entry.contentRect;
            if (width > 0 && height > 0) {
                onDimensionsChange(Math.round(width), Math.round(height));
            }
        });
        obs.observe(el);
        return () => obs.disconnect();
    }, [onDimensionsChange]);

    // Cursor-centered mouse wheel zoom (non-passive so scrolling stays inside canvas)
    useEffect(() => {
        const el = containerRef.current;
        if (!el || viewMode !== 'map') return;
        const handleWheel = (e: WheelEvent) => {
            e.preventDefault();
            const rect = el.getBoundingClientRect();
            onWheelZoom(e.deltaY, e.clientX, e.clientY, rect);
        };
        el.addEventListener('wheel', handleWheel, { passive: false });
        return () => el.removeEventListener('wheel', handleWheel);
    }, [onWheelZoom, viewMode]);

    const handleCanvasMouseDown = useCallback(
        (e: React.MouseEvent) => {
            if (e.button !== 0 || viewMode !== 'map') return;
            dragStateRef.current = {
                mode: 'pan',
                startClientX: e.clientX,
                startClientY: e.clientY,
                originX: panX,
                originY: panY,
                moved: false,
            };
            setIsPanning(true);
        },
        [panX, panY, viewMode]
    );

    const handleNodeMouseDown = useCallback(
        (e: React.MouseEvent, serverId: number) => {
            e.stopPropagation();
            if (e.button !== 0 || locked) return;
            const pos = positions[serverId] ?? { x: 0, y: 0 };
            dragStateRef.current = {
                mode: 'node',
                serverId,
                startClientX: e.clientX,
                startClientY: e.clientY,
                originX: pos.x,
                originY: pos.y,
                moved: false,
            };
            setDraggingServerId(serverId);
        },
        [locked, positions]
    );

    const handleMouseMove = useCallback(
        (e: React.MouseEvent) => {
            const st = dragStateRef.current;
            if (!st.mode) return;
            const dx = e.clientX - st.startClientX;
            const dy = e.clientY - st.startClientY;
            if (Math.hypot(dx, dy) > 4) {
                st.moved = true;
            }
            if (st.mode === 'pan') {
                onPanChange(st.originX + dx, st.originY + dy);
            } else if (st.mode === 'node' && st.serverId !== undefined && st.moved) {
                onMoveNode(st.serverId, st.originX + dx / zoom, st.originY + dy / zoom);
            }
        },
        [onMoveNode, onPanChange, zoom]
    );

    const handleMouseUp = useCallback(() => {
        const st = dragStateRef.current;
        if (st.mode === 'pan' && !st.moved) {
            onClearSelection();
        }
        dragStateRef.current.mode = null;
        setDraggingServerId(null);
        setIsPanning(false);
    }, [onClearSelection]);

    const handleNodeClick = useCallback(
        (serverId: number) => {
            if (dragStateRef.current.moved) {
                dragStateRef.current.moved = false;
                return;
            }
            onSelectServer(serverId);
        },
        [onSelectServer]
    );

    const handleKeyDown = useCallback(
        (e: React.KeyboardEvent) => {
            if (viewMode !== 'map') return;
            if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
            if (e.key === '+' || e.key === '=') {
                e.preventDefault();
                onZoomIn();
            } else if (e.key === '-' || e.key === '_') {
                e.preventDefault();
                onZoomOut();
            } else if (e.key === '0') {
                e.preventDefault();
                onResetZoom();
            } else if (e.key.toLowerCase() === 'f') {
                e.preventDefault();
                onFit();
            } else if (e.key === 'Escape') {
                onClearSelection();
            }
        },
        [viewMode, onZoomIn, onZoomOut, onResetZoom, onFit, onClearSelection]
    );

    const selectedServerId = selection?.type === 'server' ? (selection.serverId ?? null) : null;
    const focusServerId = hoveredServerId ?? selectedServerId;

    return (
        <div
            ref={containerRef}
            tabIndex={0}
            onKeyDown={handleKeyDown}
            onMouseDown={handleCanvasMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
            className={cn(
                'relative flex-1 min-w-0 min-h-0 overflow-hidden select-none focus:outline-none',
                'bg-[var(--bg-deep)]',
                viewMode === 'map' && (isPanning ? 'cursor-grabbing' : 'cursor-grab')
            )}
            style={
                viewMode === 'map'
                    ? {
                          backgroundImage:
                              'radial-gradient(circle, rgba(148, 163, 184, 0.16) 1px, transparent 1px)',
                          backgroundSize: '24px 24px',
                      }
                    : undefined
            }
        >
            {/* Top-left Map / List Toggle */}
            <div
                className="absolute top-4 left-4 z-30"
                onMouseDown={(e) => e.stopPropagation()}
            >
                <ClusterCanvasViewToggle viewMode={viewMode} onViewModeChange={onViewModeChange} />
            </div>

            {viewMode === 'map' ? (
                <>
                    {/* Centered transform stage */}
                    <div
                        className="absolute inset-0 flex items-center justify-center pointer-events-none"
                    >
                        <div
                            className="relative pointer-events-auto"
                            style={{
                                width: 0,
                                height: 0,
                                transform: `translate(${panX}px, ${panY}px) scale(${zoom})`,
                                transition:
                                    isPanning || draggingServerId !== null
                                        ? 'none'
                                        : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
                            }}
                        >
                            {/* Animated SVG connections behind cards & hub */}
                            <ClusterConnectionLayer
                                nodes={nodes}
                                positions={positions}
                                hoveredServerId={hoveredServerId}
                                selectedServerId={selectedServerId}
                            />

                            {/* Central Cluster Hub */}
                            <ClusterHub
                                clusterName={clusterName}
                                clusterIdLabel={clusterIdLabel}
                                totalServers={nodes.length}
                                onlineCount={onlineCount}
                                offlineCount={offlineCount}
                                warningCount={warningCount}
                                totalPlayers={totalPlayers}
                                maxCapacity={maxCapacity}
                                healthTone={healthTone}
                                healthLabel={healthLabel}
                                isSelected={selection?.type === 'hub'}
                                onClick={onSelectHub}
                            />

                            {/* Surrounding Map-Image Server Cards */}
                            {nodes.map((node) => {
                                const pos = positions[node.serverId] ?? { x: 0, y: 0 };
                                return (
                                    <ClusterServerCard
                                        key={node.serverId}
                                        node={node}
                                        position={pos}
                                        isSelected={selectedServerId === node.serverId}
                                        isDimmed={
                                            focusServerId !== null && focusServerId !== node.serverId
                                        }
                                        isDragging={draggingServerId === node.serverId}
                                        locked={locked}
                                        onMouseDown={handleNodeMouseDown}
                                        onHoverChange={onHoverChange}
                                        onClick={handleNodeClick}
                                    />
                                );
                            })}
                        </div>
                    </div>

                    {/* Empty cluster CTA overlay (positioned cleanly below hub) */}
                    {nodes.length === 0 && (
                        <div
                            className="absolute inset-x-0 bottom-20 flex flex-col items-center gap-2 z-20 pointer-events-auto"
                            onMouseDown={(e) => e.stopPropagation()}
                        >
                            <p className="text-xs text-[var(--text-secondary)]">
                                No servers linked to this cluster yet.
                            </p>
                            {onAddServerClick && (
                                <button
                                    type="button"
                                    onClick={onAddServerClick}
                                    className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-500 dark:text-[#4cc38a] border border-emerald-500/35 text-xs font-medium transition-colors cursor-pointer"
                                >
                                    <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                                    <span>Add Existing Server</span>
                                </button>
                            )}
                        </div>
                    )}

                    {/* Bottom-left Canvas Navigation Controls */}
                    <div className="absolute bottom-4 left-4 z-30">
                        <ClusterCanvasControls
                            zoom={zoom}
                            locked={locked}
                            onZoomIn={onZoomIn}
                            onZoomOut={onZoomOut}
                            onResetZoom={onResetZoom}
                            onFit={onFit}
                            onAutoArrange={onAutoArrange}
                            onResetLayout={onResetLayout}
                            onToggleLock={onToggleLock}
                        />
                    </div>
                </>
            ) : (
                /* List View */
                <div
                    className="h-full overflow-y-auto pt-16 pb-6 px-5 custom-scrollbar cursor-default"
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <div className="max-w-6xl mx-auto space-y-2.5">
                        {/* Cluster summary strip */}
                        <button
                            type="button"
                            onClick={onSelectHub}
                            className={cn(
                                'w-full flex items-center justify-between gap-4 px-4 py-3 rounded-xl border text-left transition-colors cursor-pointer',
                                selection?.type === 'hub'
                                    ? 'bg-[var(--surface-active)] border-sky-500/40'
                                    : 'bg-[var(--surface)] border-[var(--border)] hover:border-[var(--border-hover)]'
                            )}
                        >
                            <div className="flex items-center gap-3 min-w-0">
                                <div className="w-9 h-9 rounded-lg bg-emerald-500/12 border border-emerald-500/25 flex items-center justify-center text-emerald-400 shrink-0">
                                    <Layers className="w-4 h-4" strokeWidth={1.6} />
                                </div>
                                <div className="min-w-0">
                                    <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                                        {clusterName}
                                    </div>
                                    <div className="text-xs text-[var(--text-secondary)] font-mono truncate">
                                        ID: {clusterIdLabel} · {healthLabel}
                                    </div>
                                </div>
                            </div>
                            <span className="text-xs font-mono tabular-nums text-[var(--text-secondary)] shrink-0">
                                {onlineCount}/{nodes.length} Online · {totalPlayers === null ? 'N/A' : totalPlayers}/{maxCapacity} Players
                            </span>
                        </button>

                        {nodes.length === 0 ? (
                            <div className="rounded-xl border border-dashed border-[var(--border)] p-10 text-center">
                                <p className="text-sm text-[var(--text-secondary)]">
                                    No servers in this cluster yet.
                                </p>
                            </div>
                        ) : (
                            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
                                <table className="w-full text-xs text-left">
                                    <thead>
                                        <tr className="border-b border-[var(--border)] text-[var(--text-muted)] bg-[var(--bg-primary)]">
                                            <th className="py-2.5 px-3 font-medium">Server</th>
                                            <th className="py-2.5 px-3 font-medium">Map</th>
                                            <th className="py-2.5 px-3 font-medium">Status</th>
                                            <th className="py-2.5 px-3 font-medium">Players</th>
                                            <th className="py-2.5 px-3 font-medium hidden md:table-cell">Ports</th>
                                            <th className="py-2.5 px-3 font-medium hidden lg:table-cell">CPU / RAM</th>
                                            <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {nodes.map((node) => {
                                            const color = STATUS_COLORS[node.visualStatus];
                                            const isActive =
                                                node.visualStatus === 'online' ||
                                                node.visualStatus === 'starting' ||
                                                node.visualStatus === 'warning';
                                            return (
                                                <tr
                                                    key={node.serverId}
                                                    onClick={() => onSelectServer(node.serverId)}
                                                    className={cn(
                                                        'border-b last:border-b-0 border-[var(--border)] cursor-pointer transition-colors',
                                                        selectedServerId === node.serverId
                                                            ? 'bg-[var(--surface-active)]'
                                                            : 'hover:bg-[var(--surface-hover)]'
                                                    )}
                                                >
                                                    <td className="py-2.5 px-3">
                                                        <div className="flex items-center gap-2.5 min-w-0">
                                                            <div className="w-12 h-7 rounded overflow-hidden bg-[var(--bg-deep)] border border-[var(--border)] shrink-0 flex items-center justify-center">
                                                                {node.thumbnailUrl ? (
                                                                    <img
                                                                        src={node.thumbnailUrl}
                                                                        alt={node.friendlyMapName}
                                                                        className="w-full h-full object-cover"
                                                                    />
                                                                ) : (
                                                                    <MapIcon className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                                                                )}
                                                            </div>
                                                            <div className="min-w-0">
                                                                <div className="font-medium text-[var(--text-primary)] truncate max-w-[200px]">
                                                                    {node.name}
                                                                </div>
                                                                {(node.warningCount > 0 || node.criticalCount > 0) && (
                                                                    <span className="inline-flex items-center gap-1 text-[10px] text-amber-400">
                                                                        <AlertTriangle className="w-3 h-3" />
                                                                        {node.criticalCount + node.warningCount} issue(s)
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td className="py-2.5 px-3 text-[var(--text-secondary)]">
                                                        <div className="truncate max-w-[140px]">{node.friendlyMapName}</div>
                                                        <div className="text-[10px] font-mono text-[var(--text-muted)] truncate max-w-[140px]">
                                                            {node.mapId}
                                                        </div>
                                                    </td>
                                                    <td className="py-2.5 px-3">
                                                        <span className="inline-flex items-center gap-1.5 font-medium" style={{ color }}>
                                                            <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: color }} />
                                                            {getVisualStatusLabel(node.visualStatus, node.statusRaw)}
                                                        </span>
                                                    </td>
                                                    <td className="py-2.5 px-3 font-mono tabular-nums text-[var(--text-primary)]">
                                                        {formatPlayerRatio(node.players, node.maxPlayers)}
                                                    </td>
                                                    <td className="py-2.5 px-3 font-mono tabular-nums text-[var(--text-secondary)] hidden md:table-cell">
                                                        {node.gamePort} / {node.queryPort}
                                                    </td>
                                                    <td className="py-2.5 px-3 font-mono tabular-nums text-[var(--text-secondary)] hidden lg:table-cell">
                                                        {formatMetricPercent(node.cpuPercent)} / {formatMetricPercent(node.ramPercent)}
                                                    </td>
                                                    <td className="py-2.5 px-3 text-right" onClick={(e) => e.stopPropagation()}>
                                                        {isActive && onStopServer ? (
                                                            <button
                                                                type="button"
                                                                onClick={() => onStopServer(node.serverId)}
                                                                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-rose-500/12 hover:bg-rose-500/20 text-rose-400 border border-rose-500/25 cursor-pointer"
                                                            >
                                                                <Square className="w-3 h-3" />
                                                                <span>Stop</span>
                                                            </button>
                                                        ) : onStartServer ? (
                                                            <button
                                                                type="button"
                                                                onClick={() => onStartServer(node.serverId)}
                                                                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/25 cursor-pointer"
                                                            >
                                                                <Play className="w-3 h-3" />
                                                                <span>Start</span>
                                                            </button>
                                                        ) : null}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
