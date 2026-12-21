import { memo, useMemo } from 'react';
import type { ClusterNodeData, NodePosition } from './types/cluster';
import { computeConnectionGeometry } from './utils/clusterConnections';
import { STATUS_COLORS } from './utils/clusterStatus';

interface ClusterConnectionLayerProps {
    nodes: ClusterNodeData[];
    positions: Record<number, NodePosition>;
    hoveredServerId: number | null;
    selectedServerId: number | null;
    hubRadius?: number;
}

const ACTIVE_DASH_STYLES = `
@keyframes clusterFlowForward {
  from { stroke-dashoffset: 36; }
  to { stroke-dashoffset: 0; }
}
@keyframes clusterPulseSlow {
  0%, 100% { opacity: 0.45; }
  50% { opacity: 0.95; }
}
.cluster-conn-flow {
  animation: clusterFlowForward 2.6s linear infinite;
}
.cluster-conn-flow-fast {
  animation: clusterFlowForward 1.9s linear infinite;
}
.cluster-conn-pulse {
  animation: clusterPulseSlow 2.6s ease-in-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  .cluster-conn-flow,
  .cluster-conn-flow-fast,
  .cluster-conn-pulse {
    animation: none !important;
  }
}
`;

export const ClusterConnectionLayer = memo(function ClusterConnectionLayer({
    nodes,
    positions,
    hoveredServerId,
    selectedServerId,
    hubRadius,
}: ClusterConnectionLayerProps) {
    const focusId = hoveredServerId ?? selectedServerId;

    const links = useMemo(() => {
        return nodes
            .map((node) => {
                const pos = positions[node.serverId];
                if (!pos) return null;
                const geom = computeConnectionGeometry(pos, { x: 0, y: 0 }, undefined, undefined, hubRadius);
                return { node, geom };
            })
            .filter((x): x is { node: ClusterNodeData; geom: ReturnType<typeof computeConnectionGeometry> } => x !== null);
    }, [nodes, positions, hubRadius]);

    return (
        <>
            <style>{ACTIVE_DASH_STYLES}</style>
            <svg
                className="pointer-events-none absolute overflow-visible"
                style={{ left: 0, top: 0, width: 1, height: 1 }}
                aria-hidden="true"
            >
                <defs>
                    <filter id="clusterConnGlow" x="-40%" y="-40%" width="180%" height="180%">
                        <feGaussianBlur stdDeviation="2.5" result="blur" />
                        <feMerge>
                            <feMergeNode in="blur" />
                            <feMergeNode in="SourceGraphic" />
                        </feMerge>
                    </filter>
                </defs>

                {links.map(({ node, geom }) => {
                    const color = STATUS_COLORS[node.visualStatus];
                    const isFocused = focusId === node.serverId;
                    const isDimmed = focusId !== null && !isFocused;
                    const status = node.visualStatus;

                    const baseOpacity = isDimmed ? 0.16 : isFocused ? 0.55 : status === 'offline' || status === 'unknown' ? 0.42 : 0.35;
                    const fgOpacity = isDimmed ? 0.2 : 0.95;

                    const animClass =
                        status === 'online' || status === 'warning'
                            ? 'cluster-conn-flow'
                            : status === 'updating'
                              ? 'cluster-conn-flow-fast'
                              : status === 'starting' || status === 'crashed'
                                ? 'cluster-conn-pulse'
                                : '';

                    const dashArray =
                        status === 'offline'
                            ? '5 7'
                            : status === 'unknown'
                              ? '3 6'
                              : status === 'online'
                                ? '6 12'
                                : status === 'updating'
                                  ? '8 10'
                                  : status === 'warning'
                                    ? '5 9'
                                    : undefined;

                    return (
                        <g
                            key={node.serverId}
                            style={{ transition: 'opacity 180ms ease' }}
                        >
                            {/* Soft track */}
                            <path
                                d={geom.path}
                                fill="none"
                                stroke={color}
                                strokeWidth={isFocused ? 3.5 : 2.25}
                                strokeOpacity={baseOpacity}
                                strokeLinecap="round"
                            />
                            {/* Animated / styled overlay */}
                            <path
                                d={geom.path}
                                fill="none"
                                stroke={color}
                                strokeWidth={isFocused ? 2.4 : 1.75}
                                strokeOpacity={fgOpacity}
                                strokeLinecap="round"
                                strokeDasharray={dashArray}
                                className={animClass}
                                filter={isFocused || status === 'online' || status === 'updating' ? 'url(#clusterConnGlow)' : undefined}
                            />
                            {/* Anchor dots at hub and card boundary */}
                            <circle
                                cx={geom.startX}
                                cy={geom.startY}
                                r={isFocused ? 4 : 3}
                                fill={color}
                                fillOpacity={isDimmed ? 0.25 : 0.95}
                            />
                            <circle
                                cx={geom.endX}
                                cy={geom.endY}
                                r={isFocused ? 4 : 3}
                                fill={color}
                                fillOpacity={isDimmed ? 0.25 : 0.95}
                            />
                        </g>
                    );
                })}
            </svg>
        </>
    );
});
