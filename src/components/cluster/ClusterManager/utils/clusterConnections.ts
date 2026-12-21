import type { NodePosition } from '../types/cluster';
import { CARD_HEIGHT, CARD_WIDTH, HUB_RADIUS } from './clusterLayoutEngine';

export interface ConnectionGeometry {
    path: string;
    startX: number;
    startY: number;
    endX: number;
    endY: number;
}

/**
 * Computes exact anchor points on the circular central hub perimeter and the
 * target server card border, linked by a smooth cubic Bezier curve.
 */
export function computeConnectionGeometry(
    cardCenter: NodePosition,
    hubCenter: NodePosition = { x: 0, y: 0 },
    cardWidth = CARD_WIDTH,
    cardHeight = CARD_HEIGHT,
    hubRadius = HUB_RADIUS
): ConnectionGeometry {
    const dx = cardCenter.x - hubCenter.x;
    const dy = cardCenter.y - hubCenter.y;
    const dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist;
    const uy = dy / dist;

    // Hub anchor on outer circle edge
    const startX = hubCenter.x + ux * (hubRadius + 2);
    const startY = hubCenter.y + uy * (hubRadius + 2);

    // Card anchor: intersect ray from card center toward hub with rounded rectangle bounds
    const halfW = cardWidth / 2;
    const halfH = cardHeight / 2;
    const dirToHubX = -ux;
    const dirToHubY = -uy;
    const tX = Math.abs(dirToHubX) > 1e-4 ? halfW / Math.abs(dirToHubX) : Infinity;
    const tY = Math.abs(dirToHubY) > 1e-4 ? halfH / Math.abs(dirToHubY) : Infinity;
    const t = Math.min(tX, tY);

    const endX = cardCenter.x + dirToHubX * t;
    const endY = cardCenter.y + dirToHubY * t;

    const spanX = endX - startX;
    const spanY = endY - startY;
    const spanDist = Math.hypot(spanX, spanY) || 1;
    const pull = Math.min(84, spanDist * 0.42);

    // Subtle organic curve: gently bias tangents horizontally when side-by-side or vertically when stacked
    const horizBias = Math.abs(spanX) >= Math.abs(spanY) * 0.7;
    const cp1X = horizBias ? startX + Math.sign(spanX || 1) * pull * 0.85 : startX;
    const cp1Y = horizBias ? startY : startY + Math.sign(spanY || 1) * pull * 0.85;
    const cp2X = horizBias ? endX - Math.sign(spanX || 1) * pull * 0.65 : endX;
    const cp2Y = horizBias ? endY : endY - Math.sign(spanY || 1) * pull * 0.65;

    const path = `M ${startX.toFixed(1)} ${startY.toFixed(1)} C ${cp1X.toFixed(1)} ${cp1Y.toFixed(1)}, ${cp2X.toFixed(1)} ${cp2Y.toFixed(1)}, ${endX.toFixed(1)} ${endY.toFixed(1)}`;
    return { path, startX, startY, endX, endY };
}
