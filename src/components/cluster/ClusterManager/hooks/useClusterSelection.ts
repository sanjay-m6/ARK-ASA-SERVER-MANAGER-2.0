import { useState, useCallback } from 'react';
import type { ClusterSelection } from '../types/cluster';

export function useClusterSelection() {
    const [selection, setSelection] = useState<ClusterSelection | null>(null);
    const [hoveredServerId, setHoveredServerId] = useState<number | null>(null);

    const selectServer = useCallback((serverId: number) => {
        setSelection({ type: 'server', serverId });
    }, []);

    const selectHub = useCallback(() => {
        setSelection({ type: 'hub' });
    }, []);

    const clearSelection = useCallback(() => {
        setSelection(null);
    }, []);

    return {
        selection,
        hoveredServerId,
        setHoveredServerId,
        selectServer,
        selectHub,
        clearSelection,
    };
}
