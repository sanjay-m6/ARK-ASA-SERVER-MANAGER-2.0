import type { NodePosition } from '../types/cluster';

export const HUB_SIZE = 164;
export const HUB_RADIUS = HUB_SIZE / 2;
export const CARD_WIDTH = 224;
export const CARD_HEIGHT = 178;
export const MIN_GAP = 34;

export interface LayoutInput {
    serverIds: number[];
    canvasWidth: number;
    canvasHeight: number;
    cardWidth?: number;
    cardHeight?: number;
    hubRadius?: number;
}

export interface ComputedLayout {
    positions: Record<number, NodePosition>;
    hubCenter: NodePosition;
}

/**
 * Generates collision-aware topology coordinates centered at (0, 0) for the hub.
 * Scales across 1, 2, 3, 4, 5, 6, 7-10, 11-20, and 20+ server clusters using
 * adaptive elliptical radii and concentric rings followed by iterative overlap resolution.
 */
export function computeAutoLayout(input: LayoutInput): ComputedLayout {
    const {
        serverIds,
        canvasWidth,
        canvasHeight,
        cardWidth = CARD_WIDTH,
        cardHeight = CARD_HEIGHT,
        hubRadius = HUB_RADIUS,
    } = input;

    const count = serverIds.length;
    const hubCenter: NodePosition = { x: 0, y: 0 };
    const positions: Record<number, NodePosition> = {};
    if (count === 0) {
        return { positions, hubCenter };
    }

    const safeW = Math.max(canvasWidth, 640);
    const safeH = Math.max(canvasHeight, 460);
    const aspect = Math.min(1.45, Math.max(1.05, safeW / safeH));

    // Base clearance so cards never touch the central hub
    const minRx = hubRadius + cardWidth * 0.5 + 56;
    const minRy = hubRadius + cardHeight * 0.5 + 48;

    const idealRx = Math.max(minRx, safeW * 0.34);
    const idealRy = Math.max(minRy, safeH * 0.33);

    if (count === 1) {
        positions[serverIds[0]] = { x: 0, y: -(hubRadius + cardHeight * 0.5 + 68) };
    } else if (count === 2) {
        const dx = Math.max(minRx + 28, Math.min(idealRx, 320));
        positions[serverIds[0]] = { x: -dx, y: 0 };
        positions[serverIds[1]] = { x: dx, y: 0 };
    } else if (count <= 6) {
        // Balanced polygon layout: 3=triangle, 4=diamond/square, 5=pentagon (top-centered like reference), 6=hexagon
        const baseRadiusX = Math.max(minRx + 20, Math.min(idealRx, count <= 4 ? 300 : 340));
        const baseRadiusY = Math.max(minRy + 12, Math.min(idealRy, count <= 4 ? 225 : 245));
        const startAngle = -Math.PI / 2;

        serverIds.forEach((sid, idx) => {
            const angle = startAngle + (2 * Math.PI * idx) / count;
            positions[sid] = {
                x: Math.round(baseRadiusX * Math.cos(angle)),
                y: Math.round(baseRadiusY * Math.sin(angle)),
            };
        });
    } else {
        // 7-10: expanded single ellipse; 11+: concentric rings
        const ringCapacities = count <= 10 ? [count] : count <= 20 ? [8, count - 8] : splitIntoRings(count);
        let cursor = 0;

        ringCapacities.forEach((ringCount, ringIdx) => {
            const perimeterNeed = ringCount * (cardWidth + MIN_GAP);
            const minCircumferenceRx = perimeterNeed / (2 * Math.PI) * Math.sqrt(aspect);
            const minCircumferenceRy = minCircumferenceRx / aspect;
            const ringStepX = ringIdx * (cardWidth + 56);
            const ringStepY = ringIdx * (cardHeight + 48);

            const rx = Math.max(minRx + 40 + ringStepX, minCircumferenceRx);
            const ry = Math.max(minRy + 32 + ringStepY, minCircumferenceRy);
            const startAngle = -Math.PI / 2 + (ringIdx % 2 === 1 ? Math.PI / ringCount : 0);

            for (let i = 0; i < ringCount && cursor < count; i++) {
                const sid = serverIds[cursor++];
                const angle = startAngle + (2 * Math.PI * i) / ringCount;
                positions[sid] = {
                    x: Math.round(rx * Math.cos(angle)),
                    y: Math.round(ry * Math.sin(angle)),
                };
            }
        });
    }

    resolveCollisions(positions, serverIds, cardWidth, cardHeight, hubRadius);
    return { positions, hubCenter };
}

function splitIntoRings(total: number): number[] {
    const rings: number[] = [];
    let remaining = total;
    let cap = 8;
    while (remaining > 0) {
        const take = Math.min(remaining, cap);
        rings.push(take);
        remaining -= take;
        cap += 6;
    }
    return rings;
}

/**
 * Iterative bounding-box repulsion solver ensuring no server cards overlap
 * each other or the central cluster hub.
 */
export function resolveCollisions(
    positions: Record<number, NodePosition>,
    serverIds: number[],
    cardWidth = CARD_WIDTH,
    cardHeight = CARD_HEIGHT,
    hubRadius = HUB_RADIUS,
    iterations = 18
): void {
    const padX = MIN_GAP;
    const padY = MIN_GAP;
    const halfW = cardWidth / 2;
    const halfH = cardHeight / 2;
    const hubHalfX = hubRadius + 24;
    const hubHalfY = hubRadius + 24;

    for (let iter = 0; iter < iterations; iter++) {
        let moved = false;

        // Card-to-hub separation
        for (const sid of serverIds) {
            const p = positions[sid];
            if (!p) continue;
            const overlapX = halfW + hubHalfX - Math.abs(p.x);
            const overlapY = halfH + hubHalfY - Math.abs(p.y);
            if (overlapX > 0 && overlapY > 0) {
                moved = true;
                const dist = Math.hypot(p.x, p.y) || 1;
                const push = Math.min(overlapX, overlapY) + 4;
                p.x += (p.x / dist) * push;
                p.y += (p.y / dist) * push;
            }
        }

        // Card-to-card separation
        for (let i = 0; i < serverIds.length; i++) {
            const a = positions[serverIds[i]];
            if (!a) continue;
            for (let j = i + 1; j < serverIds.length; j++) {
                const b = positions[serverIds[j]];
                if (!b) continue;
                let dx = b.x - a.x;
                let dy = b.y - a.y;
                if (dx === 0 && dy === 0) {
                    dx = 1;
                    dy = 0.5;
                }
                const overlapX = cardWidth + padX - Math.abs(dx);
                const overlapY = cardHeight + padY - Math.abs(dy);
                if (overlapX > 0 && overlapY > 0) {
                    moved = true;
                    if (overlapX < overlapY) {
                        const shift = (overlapX / 2) * (dx >= 0 ? 1 : -1);
                        a.x -= shift;
                        b.x += shift;
                    } else {
                        const shift = (overlapY / 2) * (dy >= 0 ? 1 : -1);
                        a.y -= shift;
                        b.y += shift;
                    }
                }
            }
        }

        if (!moved) break;
    }

    for (const sid of serverIds) {
        if (positions[sid]) {
            positions[sid].x = Math.round(positions[sid].x);
            positions[sid].y = Math.round(positions[sid].y);
        }
    }
}

export interface ViewportFit {
    zoom: number;
    panX: number;
    panY: number;
}

/**
 * Computes zoom and pan to fit the central hub and every server card comfortably inside the canvas.
 */
export function computeFitViewport(
    positions: Record<number, NodePosition>,
    serverIds: number[],
    canvasWidth: number,
    canvasHeight: number,
    cardWidth = CARD_WIDTH,
    cardHeight = CARD_HEIGHT,
    hubRadius = HUB_RADIUS
): ViewportFit {
    let minX = -hubRadius;
    let maxX = hubRadius;
    let minY = -hubRadius;
    let maxY = hubRadius;

    for (const sid of serverIds) {
        const p = positions[sid];
        if (!p) continue;
        minX = Math.min(minX, p.x - cardWidth / 2);
        maxX = Math.max(maxX, p.x + cardWidth / 2);
        minY = Math.min(minY, p.y - cardHeight / 2);
        maxY = Math.max(maxY, p.y + cardHeight / 2);
    }

    const pad = 56;
    const contentW = maxX - minX + pad * 2;
    const contentH = maxY - minY + pad * 2;
    const scaleX = canvasWidth / Math.max(contentW, 1);
    const scaleY = canvasHeight / Math.max(contentH, 1);
    const zoom = Math.max(0.25, Math.min(1.15, Math.min(scaleX, scaleY)));

    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;

    return {
        zoom: Math.round(zoom * 100) / 100,
        panX: Math.round(-midX * zoom),
        panY: Math.round(-midY * zoom),
    };
}
