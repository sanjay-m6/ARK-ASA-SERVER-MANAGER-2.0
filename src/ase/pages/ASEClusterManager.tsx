import { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { getAseClusters } from '../../utils/tauri';
import { useAseServerStore } from '../stores/aseServerStore';
import type { Cluster, Server } from '../../types';
import { ClusterManagerPage } from '../../components/cluster/ClusterManager/ClusterManagerPage';

export default function ASEClusterManager() {
    const { t } = useTranslation();
    const [clusters, setClusters] = useState<Cluster[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const servers = useAseServerStore((s) => s.servers);
    const refreshServers = useAseServerStore((s) => s.refreshServers);
    const serverVersions = useAseServerStore((s) => s.serverVersions);
    const isServerOutdated = useAseServerStore((s) => s.isServerOutdated);

    const fetchClusters = useCallback(async () => {
        setIsLoading(true);
        try {
            const data = await getAseClusters();
            setClusters(data);
        } catch (error) {
            console.error('Failed to fetch ASE clusters:', error);
            toast.error(t('clusterManager.fetchFailed', 'Failed to fetch clusters'));
        } finally {
            setIsLoading(false);
        }
    }, [t]);

    useEffect(() => {
        fetchClusters();
    }, [fetchClusters]);

    return (
        <ClusterManagerPage
            engine="ASE"
            servers={servers as unknown as Server[]}
            onRefreshServers={refreshServers}
            clusters={clusters}
            isLoadingClusters={isLoading}
            onRefreshClusters={fetchClusters}
            serverVersions={serverVersions}
            isServerOutdated={isServerOutdated}
        />
    );
}
