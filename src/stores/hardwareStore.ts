import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import type { ServerType } from '../types';

export interface CpuTopology {
  logical_cores: number;
  physical_cores: number;
}

export interface HardwareAllocation {
  serverId: number;
  serverType?: ServerType;
  useAllCores: boolean;
  cpuAffinity: string; // JSON array string
  processPriority: string; // 'Normal', 'AboveNormal', 'High', 'RealTime', 'BelowNormal', 'Idle'
}

export const getHardwareAllocationKey = (serverId: number, serverType: ServerType = 'ASA') =>
  `${serverType}:${serverId}`;

interface HardwareState {
  cpuTopology: CpuTopology | null;
  allocations: Record<string, HardwareAllocation>;
  loading: boolean;
  error: string | null;

  fetchTopology: () => Promise<void>;
  fetchAllocation: (serverId: number, serverType?: ServerType) => Promise<void>;
  saveAllocation: (allocation: HardwareAllocation) => Promise<void>;
}

export const useHardwareStore = create<HardwareState>((set) => ({
  cpuTopology: null,
  allocations: {},
  loading: false,
  error: null,

  fetchTopology: async () => {
    try {
      set({ loading: true, error: null });
      const topology = await invoke<CpuTopology>('get_cpu_topology');
      set({ cpuTopology: topology, loading: false });
    } catch (e) {
      set({ error: String(e), loading: false });
    }
  },

  fetchAllocation: async (serverId: number, serverType: ServerType = 'ASA') => {
    try {
      set({ loading: true, error: null });
      const allocation = await invoke<HardwareAllocation>('get_hardware_allocation', {
        serverId,
        serverType,
      });
      const key = getHardwareAllocationKey(serverId, serverType);
      set((state) => ({
        allocations: {
          ...state.allocations,
          [key]: { ...allocation, serverId, serverType },
        },
        loading: false,
      }));
    } catch (e) {
      set({ error: String(e), loading: false });
    }
  },

  saveAllocation: async (allocation: HardwareAllocation) => {
    const serverType = allocation.serverType || 'ASA';
    try {
      set({ loading: true, error: null });
      await invoke('save_hardware_allocation', {
        allocation: { ...allocation, serverType },
      });
      const key = getHardwareAllocationKey(allocation.serverId, serverType);
      set((state) => ({
        allocations: {
          ...state.allocations,
          [key]: { ...allocation, serverType },
        },
        loading: false,
      }));
    } catch (e) {
      set({ error: String(e), loading: false });
      throw e;
    }
  },
}));
