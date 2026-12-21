import { Fragment } from 'react';
import { Menu, Transition } from '@headlessui/react';
import {
    Activity,
    Archive,
    Box,
    ChevronDown,
    Download,
    Globe,
    Maximize2,
    Megaphone,
    Minimize2,
    MoreHorizontal,
    Network,
    Pencil,
    Play,
    Plus,
    RefreshCw,
    RotateCw,
    Server as ServerIcon,
    Sparkles,
    Square,
    Stethoscope,
    Trash2,
    Users,
    Wifi,
    WifiOff,
} from 'lucide-react';
import { cn } from '../../../utils/helpers';
import type { Cluster, ServerType } from '../../../types';
import { getEngineTheme } from '../../../utils/gameTheme';

interface ClusterToolbarProps {
    engine: ServerType;
    clusters: Cluster[];
    selectedCluster: Cluster | null;
    onlineCount: number;
    offlineCount: number;
    totalPlayers: number | null;
    nodeCount: number;
    isFullscreen: boolean;
    busyAction: string | null;
    onSelectCluster: (clusterId: number) => void;
    onCreateCluster: () => void;
    onEditCluster: () => void;
    onDeleteCluster: () => void;
    onAddExistingServer: () => void;
    onCreateNewServer: () => void;
    onStartAll: () => void;
    onStopAll: () => void;
    onRestartAll: () => void;
    onUpdateAll: () => void;
    onBackupAll: () => void;
    onRollingRestart: () => void;
    onBroadcast: () => void;
    onSyncSettings: () => void;
    onValidateCluster: () => void;
    onAutoArrange: () => void;
    onToggleFullscreen: () => void;
    onOpenGuide: () => void;
    onOpenCrossChat?: () => void;
    crossChatEnabled?: boolean;
}

export function ClusterToolbar({
    engine,
    clusters,
    selectedCluster,
    onlineCount,
    offlineCount,
    totalPlayers,
    nodeCount,
    isFullscreen,
    busyAction,
    onSelectCluster,
    onCreateCluster,
    onEditCluster,
    onDeleteCluster,
    onAddExistingServer,
    onCreateNewServer,
    onStartAll,
    onStopAll,
    onRestartAll,
    onUpdateAll,
    onBackupAll,
    onRollingRestart,
    onBroadcast,
    onSyncSettings,
    onValidateCluster,
    onAutoArrange,
    onToggleFullscreen,
    onOpenGuide,
    onOpenCrossChat,
    crossChatEnabled,
}: ClusterToolbarProps) {
    const theme = getEngineTheme(engine);
    const hasCluster = Boolean(selectedCluster);

    return (
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 border-b border-[var(--border)] bg-[var(--surface)] z-30 relative">
            {/* Left: Brand Title + Cluster Selector */}
            <div className="flex items-center gap-3 min-w-0">
                <div className="flex items-center gap-2 shrink-0">
                    <div
                        className={cn(
                            'w-8 h-8 rounded-lg border flex items-center justify-center shrink-0',
                            engine === 'ASE'
                                ? 'bg-amber-500/12 border-amber-500/30 text-amber-400'
                                : 'bg-emerald-500/12 border-emerald-500/30 text-emerald-400'
                        )}
                    >
                        <Network className="w-4 h-4" strokeWidth={1.7} />
                    </div>
                    <span className="text-[15px] font-semibold tracking-tight text-[var(--text-primary)] whitespace-nowrap">
                        Cluster Topology
                    </span>
                </div>

                <span className="hidden sm:block w-px h-5 bg-[var(--border)]" />

                {/* Cluster Selector Dropdown */}
                <Menu as="div" className="relative min-w-0">
                    <Menu.Button className="flex items-center justify-between gap-2.5 h-8 px-3 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border-hover)] text-xs font-medium text-[var(--text-primary)] min-w-[150px] max-w-[240px] cursor-pointer transition-colors">
                        <span className="truncate">
                            {selectedCluster ? selectedCluster.name : 'Select Cluster'}
                        </span>
                        <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                    </Menu.Button>
                    <Transition
                        as={Fragment}
                        enter="transition ease-out duration-100"
                        enterFrom="transform opacity-0 scale-95"
                        enterTo="transform opacity-100 scale-100"
                        leave="transition ease-in duration-75"
                        leaveFrom="transform opacity-100 scale-100"
                        leaveTo="transform opacity-0 scale-95"
                    >
                        <Menu.Items className="absolute left-0 mt-1.5 w-64 rounded-xl bg-[var(--surface)] border border-[var(--border-hover)] shadow-2xl p-1.5 z-50 focus:outline-none">
                            {clusters.length === 0 ? (
                                <div className="px-3 py-2.5 text-xs text-[var(--text-muted)]">
                                    No clusters created yet
                                </div>
                            ) : (
                                clusters.map((c) => (
                                    <Menu.Item key={c.id}>
                                        {({ active }) => (
                                            <button
                                                type="button"
                                                onClick={() => onSelectCluster(c.id)}
                                                className={cn(
                                                    'w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs text-left cursor-pointer transition-colors',
                                                    selectedCluster?.id === c.id
                                                        ? theme.activeRow
                                                        : active
                                                          ? 'bg-[var(--surface-hover)] text-[var(--text-primary)]'
                                                          : 'text-[var(--text-secondary)]'
                                                )}
                                            >
                                                <span className="truncate font-medium">{c.name}</span>
                                                <span className="font-mono tabular-nums text-[10.5px] text-[var(--text-muted)] shrink-0">
                                                    {c.serverIds.length} nodes
                                                </span>
                                            </button>
                                        )}
                                    </Menu.Item>
                                ))
                            )}
                            <div className="my-1 border-t border-[var(--border)]" />
                            <Menu.Item>
                                {({ active }) => (
                                    <button
                                        type="button"
                                        onClick={onCreateCluster}
                                        className={cn(
                                            'w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium cursor-pointer',
                                            active ? 'bg-[var(--surface-hover)]' : '',
                                            theme.accentText
                                        )}
                                    >
                                        <Plus className="w-3.5 h-3.5" />
                                        <span>Create Cluster</span>
                                    </button>
                                )}
                            </Menu.Item>
                        </Menu.Items>
                    </Transition>
                </Menu>
            </div>

            {/* Right: Status Pills + Key Controls + Overflow Actions */}
            <div className="flex flex-wrap items-center gap-1.5">
                {/* Status Pills matching reference */}
                {hasCluster && (
                    <div className="hidden xl:flex items-center gap-1.5 mr-1 tabular-nums">
                        <span className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-emerald-500/12 border border-emerald-500/30 text-xs font-medium text-emerald-500 dark:text-[#4cc38a]">
                            <Wifi className="w-3 h-3" strokeWidth={1.6} />
                            <span>{onlineCount} Online</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-xs font-medium text-[var(--text-secondary)]">
                            <WifiOff className="w-3 h-3" strokeWidth={1.6} />
                            <span>{offlineCount} Offline</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-sky-500/12 border border-sky-500/30 text-xs font-medium text-sky-500 dark:text-sky-400">
                            <Users className="w-3 h-3" strokeWidth={1.6} />
                            <span>{totalPlayers === null ? 'N/A' : totalPlayers} Players</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-xs font-medium text-[var(--text-secondary)]">
                            <Box className="w-3 h-3" strokeWidth={1.6} />
                            <span>{nodeCount} Nodes</span>
                        </span>
                    </div>
                )}

                {/* Primary quick cluster actions */}
                {hasCluster && (
                    <>
                        <button
                            type="button"
                            onClick={onStartAll}
                            disabled={Boolean(busyAction) || nodeCount === 0}
                            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-500 dark:text-[#4cc38a] border border-emerald-500/25 text-xs font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                            title="Start all offline servers in cluster"
                        >
                            <Play className="w-3.5 h-3.5" strokeWidth={1.6} />
                            <span className="hidden lg:inline">Start All</span>
                        </button>
                        <button
                            type="button"
                            onClick={onStopAll}
                            disabled={Boolean(busyAction) || nodeCount === 0}
                            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-rose-500/12 hover:bg-rose-500/20 text-rose-500 dark:text-[#e5484d] border border-rose-500/25 text-xs font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                            title="Stop all running servers in cluster"
                        >
                            <Square className="w-3.5 h-3.5" strokeWidth={1.6} />
                            <span className="hidden lg:inline">Stop All</span>
                        </button>
                        <button
                            type="button"
                            onClick={onValidateCluster}
                            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] text-xs font-medium cursor-pointer transition-colors"
                            title="Run Cluster Health Doctor"
                        >
                            <Stethoscope className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.6} />
                            <span className="hidden md:inline">Validate</span>
                        </button>
                        <button
                            type="button"
                            onClick={onSyncSettings}
                            className="hidden sm:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] text-xs font-medium cursor-pointer transition-colors"
                            title="Synchronize settings & mods across cluster"
                        >
                            <RefreshCw className="w-3.5 h-3.5 text-cyan-400" strokeWidth={1.6} />
                            <span className="hidden lg:inline">Sync</span>
                        </button>
                    </>
                )}

                <button
                    type="button"
                    onClick={onCreateCluster}
                    className={cn(
                        'inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium cursor-pointer transition-colors',
                        theme.primaryButton
                    )}
                >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.8} />
                    <span className="hidden sm:inline">Create</span>
                </button>

                <button
                    type="button"
                    onClick={onToggleFullscreen}
                    className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] cursor-pointer transition-colors"
                    title={isFullscreen ? 'Exit Fullscreen (Esc)' : 'Fullscreen Topology'}
                    aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
                >
                    {isFullscreen ? (
                        <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                    ) : (
                        <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                    )}
                </button>

                {/* Overflow More Actions Menu */}
                <Menu as="div" className="relative">
                    <Menu.Button
                        className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] cursor-pointer transition-colors"
                        title="More cluster actions"
                        aria-label="More cluster actions"
                    >
                        <MoreHorizontal className="w-4 h-4" strokeWidth={1.6} />
                    </Menu.Button>
                    <Transition
                        as={Fragment}
                        enter="transition ease-out duration-100"
                        enterFrom="transform opacity-0 scale-95"
                        enterTo="transform opacity-100 scale-100"
                        leave="transition ease-in duration-75"
                        leaveFrom="transform opacity-100 scale-100"
                        leaveTo="transform opacity-0 scale-95"
                    >
                        <Menu.Items className="absolute right-0 mt-1.5 w-56 rounded-xl bg-[var(--surface)] border border-[var(--border-hover)] shadow-2xl p-1.5 z-50 focus:outline-none text-xs">
                            {hasCluster && (
                                <>
                                    <MenuItemButton icon={Pencil} label="Edit Cluster" onClick={onEditCluster} />
                                    <MenuItemButton icon={Plus} label="Add Existing Server" onClick={onAddExistingServer} />
                                    <MenuItemButton icon={ServerIcon} label="Create New Server" onClick={onCreateNewServer} />
                                    <div className="my-1 border-t border-[var(--border)]" />
                                    <MenuItemButton icon={RotateCw} label="Restart All" onClick={onRestartAll} />
                                    <MenuItemButton icon={Activity} label="Rolling Restart" onClick={onRollingRestart} />
                                    <MenuItemButton icon={Download} label="Update All" onClick={onUpdateAll} />
                                    <MenuItemButton icon={Archive} label="Backup Cluster" onClick={onBackupAll} />
                                    <MenuItemButton icon={Megaphone} label="Broadcast Message" onClick={onBroadcast} />
                                    <div className="my-1 border-t border-[var(--border)]" />
                                    <MenuItemButton icon={RefreshCw} label="Sync Settings & Mods" onClick={onSyncSettings} />
                                    <MenuItemButton icon={Sparkles} label="Auto Arrange" onClick={onAutoArrange} />
                                    {onOpenCrossChat && (
                                        <MenuItemButton
                                            icon={Globe}
                                            label={crossChatEnabled ? 'Cross-Chat (Enabled)' : 'Cross-Chat Setup'}
                                            onClick={onOpenCrossChat}
                                        />
                                    )}
                                </>
                            )}
                            <MenuItemButton icon={Globe} label="Cross-Computer Guide" onClick={onOpenGuide} />
                            {hasCluster && (
                                <>
                                    <div className="my-1 border-t border-[var(--border)]" />
                                    <MenuItemButton
                                        icon={Trash2}
                                        label="Delete Cluster"
                                        danger
                                        onClick={onDeleteCluster}
                                    />
                                </>
                            )}
                        </Menu.Items>
                    </Transition>
                </Menu>
            </div>
        </div>
    );
}

function MenuItemButton({
    icon: Icon,
    label,
    onClick,
    danger,
}: {
    icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
    label: string;
    onClick: () => void;
    danger?: boolean;
}) {
    return (
        <Menu.Item>
            {({ active }) => (
                <button
                    type="button"
                    onClick={onClick}
                    className={cn(
                        'w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left cursor-pointer transition-colors',
                        danger
                            ? active
                                ? 'bg-rose-500/15 text-rose-400'
                                : 'text-rose-400/90'
                            : active
                              ? 'bg-[var(--surface-hover)] text-[var(--text-primary)]'
                              : 'text-[var(--text-secondary)]'
                    )}
                >
                    <Icon className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
                    <span className="truncate">{label}</span>
                </button>
            )}
        </Menu.Item>
    );
}
