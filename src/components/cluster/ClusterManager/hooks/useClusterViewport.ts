import { useState, useCallback } from 'react';
import type { NodePosition } from '../types/cluster';
import { computeFitViewport } from '../utils/clusterLayoutEngine';

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 2.5;

export function useClusterViewport() {
    const [zoom, setZoom] = useState(1);
    const [panX, setPanX] = useState(0);
    const [panY, setPanY] = useState(0);

    const clampZoom = (value: number) =>
        Math.round(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value)) * 100) / 100;

    const zoomIn = useCallback(() => {
        setZoom((z) => clampZoom(z + 0.15));
    }, []);

    const zoomOut = useCallback(() => {
        setZoom((z) => clampZoom(z - 0.15));
    }, []);

    const resetZoom = useCallback(() => {
        setZoom(1);
        setPanX(0);
        setPanY(0);
    }, []);

    const zoomAtCursor = useCallback(
        (deltaY: number, clientX: number, clientY: number, rect: DOMRect) => {
            const factor = deltaY < 0 ? 1.1 : 0.9;
            setZoom((prevZoom) => {
                const nextZoom = clampZoom(prevZoom * factor);
                if (nextZoom === prevZoom) return prevZoom;
                const centerX = rect.left + rect.width / 2;
                const centerY = rect.top + rect.height / 2;
                const dx = clientX - centerX;
                const dy = clientY - centerY;
                const ratio = nextZoom / prevZoom;
                setPanX((px) => dx - (dx - px) * ratio);
                setPanY((py) => dy - (dy - py) * ratio);
                return nextZoom;
            });
        },
        []
    );

    const fitToScreen = useCallback(
        (
            positions: Record<number, NodePosition>,
            serverIds: number[],
            canvasWidth: number,
            canvasHeight: number
        ) => {
            if (canvasWidth < 100 || canvasHeight < 100) return;
            const fit = computeFitViewport(positions, serverIds, canvasWidth, canvasHeight);
            setZoom(fit.zoom);
            setPanX(fit.panX);
            setPanY(fit.panY);
        },
        []
    );

    const applyViewport = useCallback((nextZoom: number, nextPanX: number, nextPanY: number) => {
        setZoom(clampZoom(nextZoom));
        setPanX(nextPanX);
        setPanY(nextPanY);
    }, []);

    return {
        zoom,
        panX,
        panY,
        setPanX,
        setPanY,
        zoomIn,
        zoomOut,
        resetZoom,
        zoomAtCursor,
        fitToScreen,
        applyViewport,
    };
}
