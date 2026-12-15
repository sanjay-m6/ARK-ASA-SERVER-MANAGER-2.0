import React, { useEffect, useState, useMemo } from 'react';
import { useTranslation, Trans } from 'react-i18next';
import {
  Cpu,
  Server,
  Save,
  AlertTriangle,
  Activity,
  Check,
  Copy,
  Sliders,
  RefreshCw,
  Shield,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { getHardwareAllocationKey, useHardwareStore } from '../stores/hardwareStore';
import { useServerStore } from '../stores/serverStore';
import { useAseServerStore } from '../ase/stores/aseServerStore';
import PageHeader from '../components/ui/PageHeader';
import StatusBadge from '../components/ui/StatusBadge';
import { getEngineTheme } from '../utils/gameTheme';
import { cn } from '../utils/helpers';
import type { ServerType } from '../types';

interface HardwareViewProps {
  engine?: ServerType;
}

export function HardwareView({ engine = 'ASA' }: HardwareViewProps) {
  const { t } = useTranslation();
  const asaServers = useServerStore((s) => s.servers);
  const refreshAsaServers = useServerStore((s) => s.refreshServers);
  const aseServers = useAseServerStore((s) => s.servers);
  const refreshAseServers = useAseServerStore((s) => s.refreshServers);

  const isASE = engine === 'ASE';
  const servers = isASE ? aseServers : asaServers;
  const refreshServers = isASE ? refreshAseServers : refreshAsaServers;
  const tokens = getEngineTheme(engine);

  const { cpuTopology, allocations, fetchTopology, fetchAllocation, saveAllocation, loading, error } = useHardwareStore();

  const [selectedServerId, setSelectedServerId] = useState<number | null>(null);
  const [copiedMask, setCopiedMask] = useState(false);
  const [showRealTimeWarning, setShowRealTimeWarning] = useState(false);
  const [pendingPriority, setPendingPriority] = useState<string | null>(null);

  const [localAllocation, setLocalAllocation] = useState<{
    use_all_cores: boolean;
    cpu_affinity: number[];
    process_priority: string;
  }>({
    use_all_cores: true,
    cpu_affinity: [],
    process_priority: 'Normal',
  });

  useEffect(() => {
    refreshServers();
    fetchTopology();
  }, [refreshServers, fetchTopology]);

  useEffect(() => {
    if (servers.length > 0) {
      servers.forEach((s) => fetchAllocation(s.id, engine));
      if (selectedServerId === null || !servers.some((s) => s.id === selectedServerId)) {
        setSelectedServerId(servers[0].id);
      }
    } else {
      setSelectedServerId(null);
    }
  }, [servers, fetchAllocation, selectedServerId, engine]);

  const totalCores = cpuTopology?.logical_cores || 8;
  const physicalCores = cpuTopology?.physical_cores || Math.max(1, Math.floor(totalCores / 2));

  useEffect(() => {
    if (!selectedServerId) return;
    const alloc = allocations[getHardwareAllocationKey(selectedServerId, engine)];
    if (alloc) {
      let parsedAffinity: number[] = [];
      try {
        parsedAffinity = JSON.parse(alloc.cpuAffinity || '[]');
      } catch {
        parsedAffinity = [];
      }
      if (parsedAffinity.length === 0) {
        parsedAffinity = Array.from({ length: totalCores }, (_, i) => i);
      }
      setLocalAllocation({
        use_all_cores: alloc.useAllCores,
        cpu_affinity: parsedAffinity,
        process_priority: alloc.processPriority || 'Normal',
      });
    }
  }, [allocations, selectedServerId, totalCores, engine]);

  const selectedServer = useMemo(
    () => servers.find((s) => s.id === selectedServerId),
    [servers, selectedServerId]
  );

  const handleToggleCore = (coreIndex: number) => {
    if (localAllocation.use_all_cores) return;

    setLocalAllocation((prev) => {
      const exists = prev.cpu_affinity.includes(coreIndex);
      const newAffinity = exists
        ? prev.cpu_affinity.filter((c) => c !== coreIndex)
        : [...prev.cpu_affinity, coreIndex].sort((a, b) => a - b);
      return { ...prev, cpu_affinity: newAffinity };
    });
  };

  const applyPreset = (presetType: 'all' | 'even' | 'odd' | 'skip_os' | 'first_half' | 'second_half' | 'none') => {
    if (presetType === 'all') {
      setLocalAllocation((prev) => ({
        ...prev,
        use_all_cores: true,
        cpu_affinity: Array.from({ length: totalCores }, (_, i) => i),
      }));
      toast.success(t('hardware.assignedAllCores', 'Assigned all logical CPU cores'));
      return;
    }

    let selected: number[] = [];
    switch (presetType) {
      case 'even':
        selected = Array.from({ length: totalCores }, (_, i) => i).filter((i) => i % 2 === 0);
        break;
      case 'odd':
        selected = Array.from({ length: totalCores }, (_, i) => i).filter((i) => i % 2 !== 0);
        break;
      case 'skip_os':
        selected = Array.from({ length: totalCores }, (_, i) => i).filter((i) => i >= 2);
        break;
      case 'first_half':
        selected = Array.from({ length: Math.ceil(totalCores / 2) }, (_, i) => i);
        break;
      case 'second_half':
        selected = Array.from({ length: Math.floor(totalCores / 2) }, (_, i) => i + Math.ceil(totalCores / 2));
        break;
      case 'none':
        selected = [];
        break;
    }

    setLocalAllocation((prev) => ({
      ...prev,
      use_all_cores: false,
      cpu_affinity: selected,
    }));
  };

  const affinityMaskHex = useMemo(() => {
    if (localAllocation.use_all_cores || localAllocation.cpu_affinity.length === 0) {
      const fullMask = (BigInt(1) << BigInt(totalCores)) - BigInt(1);
      return `0x${fullMask.toString(16).toUpperCase().padStart(8, '0')}`;
    }
    let mask = BigInt(0);
    localAllocation.cpu_affinity.forEach((core) => {
      mask |= BigInt(1) << BigInt(core);
    });
    return `0x${mask.toString(16).toUpperCase().padStart(8, '0')}`;
  }, [localAllocation, totalCores]);

  const coreUsageMap = useMemo(() => {
    const map: Record<number, string[]> = {};
    servers.forEach((srv) => {
      if (srv.id === selectedServerId) return;
      const alloc = allocations[getHardwareAllocationKey(srv.id, engine)];
      if (!alloc) return;
      if (alloc.useAllCores) {
        for (let i = 0; i < totalCores; i++) {
          if (!map[i]) map[i] = [];
          map[i].push(srv.name);
        }
      } else {
        try {
          const cores: number[] = JSON.parse(alloc.cpuAffinity || '[]');
          cores.forEach((c) => {
            if (!map[c]) map[c] = [];
            map[c].push(srv.name);
          });
        } catch {
          // ignore invalid JSON
        }
      }
    });
    return map;
  }, [servers, selectedServerId, allocations, totalCores, engine]);

  const handleSelectPriority = (priorityVal: string) => {
    if (priorityVal === 'RealTime') {
      setPendingPriority(priorityVal);
      setShowRealTimeWarning(true);
    } else {
      setLocalAllocation((prev) => ({ ...prev, process_priority: priorityVal }));
    }
  };

  const confirmRealTimePriority = () => {
    if (pendingPriority) {
      setLocalAllocation((prev) => ({ ...prev, process_priority: pendingPriority }));
    }
    setShowRealTimeWarning(false);
    setPendingPriority(null);
  };

  const handleSave = async () => {
    if (!selectedServerId) {
      toast.error(t('hardware.selectServerFirst', 'Select a server first'));
      return;
    }

    let finalUseAllCores = localAllocation.use_all_cores;
    let finalAffinity = localAllocation.cpu_affinity;

    if (!finalUseAllCores && finalAffinity.length === 0) {
      finalUseAllCores = true;
      finalAffinity = Array.from({ length: totalCores }, (_, i) => i);
      setLocalAllocation((prev) => ({
        ...prev,
        use_all_cores: true,
        cpu_affinity: finalAffinity,
      }));
    }

    try {
      await saveAllocation({
        serverId: selectedServerId,
        serverType: engine,
        useAllCores: finalUseAllCores,
        cpuAffinity: JSON.stringify(finalAffinity),
        processPriority: localAllocation.process_priority,
      });
      toast.success(t('hardware.savedSuccess', 'Hardware allocation saved'));
    } catch (e) {
      toast.error(t('hardware.saveFailed', { error: String(e), defaultValue: `Failed to save: ${String(e)}` }));
    }
  };

  const copyMaskToClipboard = () => {
    navigator.clipboard.writeText(affinityMaskHex);
    setCopiedMask(true);
    toast.success(t('hardware.maskCopied', { mask: affinityMaskHex, defaultValue: `Copied affinity mask ${affinityMaskHex}` }));
    setTimeout(() => setCopiedMask(false), 2000);
  };

  const priorities = [
    {
      value: 'Idle',
      label: t('hardware.priorityIdle', 'Idle'),
      desc: t('hardware.priorityIdleDesc', 'Lowest priority. Runs only when host CPU is otherwise idle.'),
      tagTone: 'bg-[var(--bg-deep)] text-[var(--text-muted)] border-[var(--border)]',
    },
    {
      value: 'BelowNormal',
      label: t('hardware.priorityBelowNormal', 'Below Normal'),
      desc: t('hardware.priorityBelowNormalDesc', 'Reduced priority suitable for secondary background nodes.'),
      tagTone: 'bg-[var(--bg-deep)] text-[var(--text-secondary)] border-[var(--border)]',
    },
    {
      value: 'Normal',
      label: t('hardware.priorityNormal', 'Normal'),
      desc: t('hardware.priorityNormalDesc', 'Default Windows scheduling priority.'),
      tagTone: 'bg-[var(--bg-deep)] text-[var(--text-primary)] border-[var(--border)]',
    },
    {
      value: 'AboveNormal',
      label: t('hardware.priorityAboveNormal', 'Above Normal'),
      desc: t('hardware.priorityAboveNormalDesc', 'Schedules server threads ahead of normal desktop apps.'),
      tagTone: cn(tokens.accentSoftBg, tokens.accentText, tokens.accentBorder),
    },
    {
      value: 'High',
      label: t('hardware.priorityHigh', 'High (Recommended)'),
      desc: t('hardware.priorityHighDesc', 'Recommended for active dedicated servers to reduce tick jitter.'),
      tagTone: 'bg-emerald-500/12 text-emerald-600 dark:text-[#4cc38a] border-emerald-500/25',
    },
    {
      value: 'RealTime',
      label: t('hardware.priorityRealTime', 'RealTime (Caution)'),
      desc: t('hardware.priorityRealTimeDesc', 'Preempts OS drivers and I/O. Can lock host responsiveness under heavy load.'),
      tagTone: 'bg-rose-500/12 text-rose-600 dark:text-[#e5484d] border-rose-500/25',
    },
  ];

  const activeCoresCount = localAllocation.use_all_cores
    ? totalCores
    : localAllocation.cpu_affinity.length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={isASE ? t('ase.hardware.title', 'Hardware & CPU Allocation') : t('hardware.title', 'Hardware & CPU Allocation')}
        subtitle={t('hardware.subtitle', 'Isolate logical CPU cores and configure Windows process priority per server instance')}
        icon={Cpu}
        engine={engine}
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="h-9 px-3 rounded-[8px] bg-[var(--bg-deep)] border border-[var(--border)] flex items-center gap-2 text-xs">
              <span className="text-[var(--text-muted)]">{t('hardware.logicalCores', 'Logical')}</span>
              <span className="font-mono font-medium tabular-nums text-[var(--text-primary)]">{totalCores}</span>
              <span className="text-[var(--border-hover)]">/</span>
              <span className="text-[var(--text-muted)]">{t('hardware.physicalCores', 'Physical')}</span>
              <span className="font-mono font-medium tabular-nums text-emerald-600 dark:text-[#4cc38a]">{physicalCores}</span>
            </div>

            <button
              type="button"
              onClick={() => {
                refreshServers();
                fetchTopology();
                if (selectedServerId) fetchAllocation(selectedServerId, engine);
                toast.success(t('hardware.refreshed', 'Refreshed hardware status'));
              }}
              className="w-9 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[8px] transition-colors flex items-center justify-center cursor-pointer"
              title={t('hardware.refreshTelemetry', 'Refresh topology')}
              aria-label={t('hardware.refreshTelemetry', 'Refresh topology')}
            >
              <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} strokeWidth={1.5} />
            </button>
          </div>
        }
      />

      {error && (
        <div className="bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-[#e5484d] p-4 rounded-xl flex items-center gap-3 text-sm">
          <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.5} />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Server List */}
        <div className="lg:col-span-4 bg-[var(--surface)] rounded-xl border border-[var(--border)] p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between pb-3 border-b border-[var(--border)]">
            <h2 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
              <Server className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
              <span>{t('hardware.clusterInstances', 'Cluster instances')}</span>
            </h2>
            <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
              {servers.length}
            </span>
          </div>

          <div className="space-y-2 overflow-y-auto max-h-[600px] pr-0.5 custom-scrollbar">
            {servers.length === 0 ? (
              <div className="text-center py-10 px-4 border border-dashed border-[var(--border)] rounded-xl">
                <Server className="w-8 h-8 text-[var(--text-muted)] mx-auto mb-2 opacity-50" strokeWidth={1.5} />
                <p className="text-xs text-[var(--text-secondary)]">{t('hardware.noServers', 'No servers configured')}</p>
              </div>
            ) : (
              servers.map((server: any) => {
                const isSelected = selectedServerId === server.id;
                const alloc = allocations[getHardwareAllocationKey(server.id, engine)];
                let serverCoresCount = totalCores;
                if (alloc && !alloc.useAllCores) {
                  try {
                    serverCoresCount = JSON.parse(alloc.cpuAffinity || '[]').length;
                  } catch {
                    serverCoresCount = 0;
                  }
                }
                const mapLabel = server.config?.mapName || server.mapName || (isASE ? 'ASE Server' : 'ASA Server');

                return (
                  <button
                    key={server.id}
                    type="button"
                    onClick={() => setSelectedServerId(server.id)}
                    className={cn(
                      'w-full text-left p-3.5 rounded-[10px] transition-colors duration-150 border cursor-pointer relative',
                      isSelected
                        ? tokens.activeRow
                        : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="font-medium text-sm text-[var(--text-primary)] truncate">
                        {server.name}
                      </span>
                      <StatusBadge status={server.status || 'stopped'} />
                    </div>

                    <div className="flex items-center justify-between text-xs text-[var(--text-muted)] pt-2 border-t border-[var(--border)]">
                      <span className="truncate max-w-[150px]">{mapLabel}</span>
                      <span className={cn('font-mono tabular-nums font-medium', tokens.accentText)}>
                        {!alloc || alloc.useAllCores
                          ? t('hardware.presetAll', 'All cores')
                          : t('hardware.coresCount', { count: serverCoresCount, defaultValue: `${serverCoresCount} cores` })}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Column: Core Affinity Matrix & Process Priority */}
        <div className="lg:col-span-8 flex flex-col gap-6">
          {!selectedServerId ? (
            <div className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-12 text-center flex flex-col items-center justify-center">
              <div className="w-10 h-10 rounded-[10px] bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-muted)] flex items-center justify-center mb-3">
                <Sliders className="w-5 h-5" strokeWidth={1.5} />
              </div>
              <h3 className="text-base font-medium text-[var(--text-primary)] mb-1">
                {t('hardware.noInstanceSelected', 'No instance selected')}
              </h3>
              <p className="text-xs text-[var(--text-secondary)] max-w-sm">
                {t('hardware.noInstanceSelectedDesc', 'Select a server from the cluster list to configure CPU affinity and process priority')}
              </p>
            </div>
          ) : (
            <>
              <div className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-xs text-[var(--text-muted)] mb-1">
                    {t('hardware.instanceProfile', 'Instance hardware profile')}
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-lg font-medium text-[var(--text-primary)] truncate">
                      {selectedServer?.name}
                    </h2>
                    <span className="text-xs font-mono tabular-nums px-2 py-0.5 rounded-[4px] bg-[var(--bg-deep)] text-[var(--text-secondary)] border border-[var(--border)]">
                      #{selectedServerId}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleSave}
                  disabled={loading}
                  className={cn(
                    'w-full sm:w-auto px-4 h-9 text-xs rounded-[8px] transition-colors duration-150 flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer',
                    tokens.primaryButton
                  )}
                >
                  <Save className="w-4 h-4" strokeWidth={1.5} />
                  <span>{loading ? t('hardware.saving', 'Saving') : t('hardware.applySave', 'Apply & save')}</span>
                </button>
              </div>

              {/* CPU Core Affinity Matrix */}
              <div className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-5 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                      <Cpu className={cn('w-4 h-4', tokens.accentText)} strokeWidth={1.5} />
                      <span>{t('hardware.affinityMatrix', 'CPU core affinity')}</span>
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                      {t('hardware.affinityMatrixDesc', 'Choose which logical processors this server instance runs on')}
                    </p>
                  </div>

                  <label className="flex items-center gap-2.5 cursor-pointer bg-[var(--bg-deep)] border border-[var(--border)] px-3.5 h-9 rounded-[8px] hover:border-[var(--border-hover)] transition-colors">
                    <input
                      type="checkbox"
                      checked={localAllocation.use_all_cores}
                      onChange={(e) =>
                        setLocalAllocation((prev) => {
                          const isChecked = e.target.checked;
                          const nextAffinity =
                            isChecked || prev.cpu_affinity.length === 0
                              ? Array.from({ length: totalCores }, (_, i) => i)
                              : prev.cpu_affinity;
                          return {
                            ...prev,
                            use_all_cores: isChecked,
                            cpu_affinity: nextAffinity,
                          };
                        })
                      }
                      className="w-4 h-4 rounded accent-sky-500 cursor-pointer"
                    />
                    <span className="text-xs font-medium text-[var(--text-primary)]">{t('hardware.useAllCoresDefault', 'Use all cores')}</span>
                  </label>
                </div>

                {/* Affinity Presets */}
                <div className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-[10px] p-2.5 flex flex-wrap items-center gap-2">
                  <span className="text-xs text-[var(--text-muted)] px-1">
                    {t('hardware.presetsLabel', 'Presets')}
                  </span>
                  <button
                    type="button"
                    onClick={() => applyPreset('all')}
                    className="px-2.5 h-7 rounded-[6px] text-xs font-medium bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] transition-colors cursor-pointer"
                  >
                    {t('hardware.presetAll', 'All cores')}
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('even')}
                    disabled={localAllocation.use_all_cores}
                    className="px-2.5 h-7 rounded-[6px] text-xs font-medium bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] transition-colors disabled:opacity-40 cursor-pointer"
                  >
                    {t('hardware.presetPhysicalEven', 'Physical (even)')}
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('odd')}
                    disabled={localAllocation.use_all_cores}
                    className="px-2.5 h-7 rounded-[6px] text-xs font-medium bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] transition-colors disabled:opacity-40 cursor-pointer"
                  >
                    {t('hardware.presetHyperthreads', 'Threads (odd)')}
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('skip_os')}
                    disabled={localAllocation.use_all_cores}
                    className="px-2.5 h-7 rounded-[6px] text-xs font-medium bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] transition-colors disabled:opacity-40 cursor-pointer"
                  >
                    {t('hardware.presetReserveOs', 'Reserve 0-1 for OS')}
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('first_half')}
                    disabled={localAllocation.use_all_cores}
                    className="px-2.5 h-7 rounded-[6px] text-xs font-medium bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] transition-colors disabled:opacity-40 cursor-pointer"
                  >
                    {t('hardware.presetFirstHalfRange', { end: Math.ceil(totalCores / 2) - 1, defaultValue: `First half (0-${Math.ceil(totalCores / 2) - 1})` })}
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('second_half')}
                    disabled={localAllocation.use_all_cores}
                    className="px-2.5 h-7 rounded-[6px] text-xs font-medium bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] transition-colors disabled:opacity-40 cursor-pointer"
                  >
                    {t('hardware.presetSecondHalfRange', { start: Math.ceil(totalCores / 2), end: totalCores - 1, defaultValue: `Second half (${Math.ceil(totalCores / 2)}-${totalCores - 1})` })}
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('none')}
                    disabled={localAllocation.use_all_cores}
                    className="px-2.5 h-7 rounded-[6px] text-xs font-medium bg-[var(--surface)] hover:bg-rose-500/12 text-[var(--text-muted)] hover:text-rose-500 border border-[var(--border)] transition-colors disabled:opacity-40 ml-auto cursor-pointer"
                  >
                    {t('hardware.clearSelection', 'Clear')}
                  </button>
                </div>

                {/* Core Grid */}
                <div
                  className={cn(
                    'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-3 p-4 bg-[var(--bg-deep)] rounded-xl border border-[var(--border)] transition-opacity duration-150',
                    localAllocation.use_all_cores && 'opacity-70'
                  )}
                >
                  {Array.from({ length: totalCores }).map((_, i) => {
                    const isSelected = localAllocation.use_all_cores || localAllocation.cpu_affinity.includes(i);
                    const isPhysicalPrimary = i % 2 === 0;
                    const activeOtherServers = coreUsageMap[i] || [];

                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => handleToggleCore(i)}
                        disabled={localAllocation.use_all_cores}
                        className={cn(
                          'p-3 rounded-[10px] border text-center transition-colors duration-150 flex flex-col items-center justify-between min-h-[96px]',
                          isSelected
                            ? tokens.activeRow
                            : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-hover)]',
                          localAllocation.use_all_cores ? 'cursor-default' : 'cursor-pointer'
                        )}
                      >
                        <div className="flex items-center justify-between w-full text-xs font-mono tabular-nums gap-1">
                          <span className="font-medium text-[var(--text-primary)]">#{i}</span>
                          <span className="text-xs px-1.5 py-px rounded-[4px] bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-muted)]">
                            {isPhysicalPrimary ? 'P' : 'T'}
                          </span>
                        </div>

                        <Cpu
                          className={cn('w-5 h-5 my-1', isSelected ? tokens.accentText : 'text-[var(--text-muted)]')}
                          strokeWidth={1.5}
                        />

                        <div className="text-xs font-medium text-[var(--text-primary)]">
                          {t('hardware.coreN', { n: i, defaultValue: `Core ${i}` })}
                        </div>

                        {activeOtherServers.length > 0 && (
                          <div
                            className="mt-1.5 w-full text-xs font-mono tabular-nums text-center px-1.5 py-0.5 rounded-[4px] bg-amber-500/12 text-amber-600 dark:text-amber-400 border border-amber-500/25 truncate"
                            title={t('hardware.usedBy', { servers: activeOtherServers.join(', '), defaultValue: `Used by: ${activeOtherServers.join(', ')}` })}
                          >
                            {t('hardware.shared', { count: activeOtherServers.length, defaultValue: `Shared (${activeOtherServers.length})` })}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Affinity Capacity & Hex Bitmask */}
                <div className="bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl p-4 flex flex-col md:flex-row items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className={cn('w-9 h-9 rounded-[8px] border flex items-center justify-center', tokens.accentSoftBg, tokens.accentBorder, tokens.accentText)}>
                      <Activity className="w-4 h-4" strokeWidth={1.5} />
                    </div>
                    <div>
                      <div className="text-xs text-[var(--text-muted)]">{t('hardware.selectedCapacity', 'Allocated capacity')}</div>
                      <div className="text-sm font-medium text-[var(--text-primary)] font-mono tabular-nums">
                        {activeCoresCount} / {totalCores} {t('hardware.logicalUnit', 'cores')} ({Math.round((activeCoresCount / totalCores) * 100)}%)
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 bg-[var(--surface)] border border-[var(--border)] px-3 py-1.5 rounded-[8px]">
                    <span className="text-xs text-[var(--text-muted)]">{t('hardware.affinityMaskLabel', 'Mask')}</span>
                    <code className={cn('text-sm font-mono tabular-nums font-medium', tokens.accentText)}>
                      {affinityMaskHex}
                    </code>
                    <button
                      type="button"
                      onClick={copyMaskToClipboard}
                      className="p-1.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[6px] transition-colors border border-[var(--border)] cursor-pointer"
                      title={t('hardware.copyHexMask', 'Copy hex mask')}
                    >
                      {copiedMask ? <Check className="w-3.5 h-3.5 text-emerald-500" strokeWidth={1.5} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />}
                    </button>
                  </div>
                </div>
              </div>

              {/* Process Priority */}
              <div className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                    <Shield className={cn('w-4 h-4', tokens.accentText)} strokeWidth={1.5} />
                    <span>{t('hardware.priorityLevel', 'Process priority')}</span>
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    {t('hardware.priorityLevelDesc', 'Set OS process scheduling priority for the server executable')}
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {priorities.map((p) => {
                    const isSelected = localAllocation.process_priority === p.value;
                    return (
                      <button
                        type="button"
                        key={p.value}
                        onClick={() => handleSelectPriority(p.value)}
                        className={cn(
                          'text-left p-4 rounded-xl border transition-colors duration-150 flex flex-col justify-between cursor-pointer',
                          isSelected
                            ? tokens.activeRow
                            : 'bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)] hover:bg-[var(--surface-hover)]'
                        )}
                      >
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <span className={cn('text-xs font-medium px-2 py-0.5 rounded-[4px] border', p.tagTone)}>
                            {p.label}
                          </span>
                          {isSelected && <Check className={cn('w-4 h-4', tokens.accentText)} strokeWidth={1.5} />}
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{p.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* RealTime Priority Warning Modal */}
      {showRealTimeWarning && (
        <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-[var(--surface)] border border-rose-500/40 rounded-2xl max-w-md w-full p-6 shadow-xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-rose-500/12 border border-rose-500/25 rounded-[10px] flex items-center justify-center text-rose-500 dark:text-[#e5484d]">
                <AlertTriangle className="w-5 h-5" strokeWidth={1.5} />
              </div>
              <h3 className="text-base font-medium text-[var(--text-primary)]">{t('hardware.rtCautionTitle', 'RealTime priority warning')}</h3>
            </div>
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              <Trans
                i18nKey="hardware.rtCautionDesc"
                defaults="Setting priority to <0>RealTime</0> executes server threads ahead of OS drivers and input devices."
                components={[<strong className="text-rose-500 dark:text-[#e5484d]" />]}
              />
            </p>
            <p className="text-xs text-[var(--text-secondary)] bg-[var(--bg-deep)] p-3 rounded-[8px] border border-[var(--border)]">
              {t('hardware.rtCautionNote', 'High priority is recommended instead to keep the host system responsive under peak CPU load.')}
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowRealTimeWarning(false);
                  setPendingPriority(null);
                }}
                className="px-4 h-9 rounded-[8px] bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] text-xs font-medium transition-colors cursor-pointer"
              >
                {t('hardware.cancel', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={confirmRealTimePriority}
                className="px-4 h-9 rounded-[8px] bg-[#e5484d] hover:bg-rose-500 text-white text-xs font-medium transition-colors cursor-pointer"
              >
                {t('hardware.enableRealTime', 'Enable RealTime')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const Hardware: React.FC = () => <HardwareView engine="ASA" />;

export default Hardware;
