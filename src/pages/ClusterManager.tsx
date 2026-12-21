import { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { getClusters } from '../utils/tauri';
import { useServerStore } from '../stores/serverStore';
import type { Cluster } from '../types';
import { ClusterManagerPage } from '../components/cluster/ClusterManager/ClusterManagerPage';

export default function ClusterManager() {
    const { t } = useTranslation();
    const [clusters, setClusters] = useState<Cluster[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const servers = useServerStore((s) => s.servers);
    const refreshServers = useServerStore((s) => s.refreshServers);
    const serverVersions = useServerStore((s) => s.serverVersions);
    const isServerOutdated = useServerStore((s) => s.isServerOutdated);

    const fetchClusters = useCallback(async () => {
        setIsLoading(true);
        try {
            const data = await getClusters();
            setClusters(data);
        } catch (error) {
            console.error('Failed to fetch clusters:', error);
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
            engine="ASA"
            servers={servers}
            onRefreshServers={refreshServers}
            clusters={clusters}
            isLoadingClusters={isLoading}
            onRefreshClusters={fetchClusters}
            serverVersions={serverVersions}
            isServerOutdated={isServerOutdated}
        />
    );
}
