import { memo } from 'react';
import { Layers } from 'lucide-react';
import { cn } from '../../../utils/helpers';
import type { ClusterHealthTone } from './types/cluster';
import { HEALTH_TONE_COLORS } from './utils/clusterStatus';
import { HUB_SIZE } from './utils/clusterLayoutEngine';

interface ClusterHubProps {
    clusterName: string;
    clusterIdLabel: string;
    totalServers: number;
    onlineCount: number;
    offlineCount: number;
    warningCount: number;
    totalPlayers: number | null;
    maxCapacity: number;
    healthTone: ClusterHealthTone;
    healthLabel: string;
    isSelected: boolean;
    onClick: () => void;
}

export const ClusterHub = memo(function ClusterHub({
    clusterName,
    totalServers,
    onlineCount,
    offlineCount,
    warningCount,
    totalPlayers,
    maxCapacity,
    healthTone,
    healthLabel,
    isSelected,
    onClick,
}: ClusterHubProps) {
    const color = HEALTH_TONE_COLORS[healthTone];

    return (
        <button
            type="button"
            onClick={(e) => {
                e.stopPropagation();
                onClick();
            }}
            className={cn(
                'group absolute flex flex-col items-center justify-center rounded-full select-none cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60',
                'transition-transform duration-200 ease-out hover:scale-[1.03]'
            )}
            style={{
                width: HUB_SIZE,
                height: HUB_SIZE,
                left: -HUB_SIZE / 2,
                top: -HUB_SIZE / 2,
                background: 'radial-gradient(circle at 50% 35%, rgba(24, 34, 48, 0.96) 0%, rgba(11, 17, 32, 0.98) 72%)',
                border: `2px solid ${isSelected ? color : `${color}b8`}`,
                boxShadow: isSelected
                    ? `0 0 0 4px ${color}24, 0 0 36px ${color}40, inset 0 1px 0 rgba(255,255,255,0.08)`
                    : `0 0 28px ${color}28, inset 0 1px 0 rgba(255,255,255,0.06)`,
            }}
            title={`${clusterName} — ${healthLabel} (Click for cluster details)`}
            aria-label={`${clusterName}, ${totalServers} servers, ${healthLabel}`}
        >
            {/* Outer subtle decorative ring */}
            <span
                className="pointer-events-none absolute -inset-3 rounded-full border transition-opacity duration-300"
                style={{
                    borderColor: `${color}28`,
                }}
                aria-hidden="true"
            />
            <span
                className="pointer-events-none absolute -inset-6 rounded-full border border-dashed"
                style={{
                    borderColor: `${color}18`,
                }}
                aria-hidden="true"
            />

            {/* Stacked Layers Hub Icon */}
            <div
                className="w-10 h-10 rounded-xl flex items-center justify-center mb-1.5"
                style={{
                    backgroundColor: `${color}1a`,
                    color,
                }}
            >
                <Layers className="w-6 h-6" strokeWidth={1.6} />
            </div>

            {/* Actual configured cluster name */}
            <span className="px-3 text-[12px] font-semibold tracking-tight text-slate-100 leading-tight text-center max-w-[144px] truncate">
                {clusterName}
            </span>

            {/* Concise counts */}
            <span className="mt-1 text-[10px] font-mono tabular-nums text-slate-300/90 leading-none">
                {totalServers} {totalServers === 1 ? 'Server' : 'Servers'}
                {warningCount > 0 ? ` · ${warningCount}!` : ''}
            </span>
            <span className="mt-1 text-[10px] font-mono tabular-nums leading-none flex items-center gap-1.5">
                <span style={{ color: onlineCount > 0 ? '#22C55E' : '#94A3B8' }}>{onlineCount} On</span>
                <span className="text-slate-600">•</span>
                <span className="text-slate-400">{offlineCount} Off</span>
            </span>
            <span className="mt-1 text-[9.5px] font-mono tabular-nums text-slate-400 leading-none">
                {totalPlayers === null ? 'N/A' : totalPlayers} / {maxCapacity} Players
            </span>
        </button>
    );
});
