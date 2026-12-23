import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../utils/helpers';

interface ActionDropdownProps {
    trigger: (helpers: { isOpen: boolean; toggle: () => void; open: () => void }) => React.ReactNode;
    children: (helpers: { close: () => void }) => React.ReactNode;
    align?: 'left' | 'right';
    preferredDirection?: 'down' | 'up';
    className?: string;
}

/**
 * Portal-rendered hover/click dropdown menu immune to parent stacking contexts
 * (e.g. sticky headers, bulk action bars, or drag-and-drop card z-indices).
 */
export default function ActionDropdown({
    trigger,
    children,
    align = 'right',
    preferredDirection = 'down',
    className,
}: ActionDropdownProps) {
    const triggerRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);

    const [isOpen, setIsOpen] = useState(false);
    const [hoverClosePending, setHoverClosePending] = useState(false);
    const [coords, setCoords] = useState<{ top: number; left: number; ready: boolean }>({
        top: 0,
        left: 0,
        ready: false,
    });

    useEffect(() => {
        if (!hoverClosePending) return;
        const timer = setTimeout(() => {
            setIsOpen(false);
            setHoverClosePending(false);
        }, 140);
        return () => clearTimeout(timer);
    }, [hoverClosePending]);

    const openNow = useCallback(() => {
        setHoverClosePending(false);
        setIsOpen(true);
    }, []);

    const scheduleClose = useCallback(() => {
        setHoverClosePending(true);
    }, []);

    const closeNow = useCallback(() => {
        setHoverClosePending(false);
        setIsOpen(false);
    }, []);

    const toggle = useCallback(() => {
        setHoverClosePending(false);
        setIsOpen((prev) => !prev);
    }, []);

    const updatePosition = useCallback(() => {
        const triggerEl = triggerRef.current;
        const panelEl = panelRef.current;
        if (!triggerEl || !panelEl) return;

        const rect = triggerEl.getBoundingClientRect();
        const panelWidth = panelEl.offsetWidth || 224;
        const panelHeight = panelEl.offsetHeight || 220;
        const gap = 6;
        const pad = 12;

        const spaceBelow = window.innerHeight - rect.bottom - pad;
        const spaceAbove = rect.top - pad;
        const shouldOpenUp =
            preferredDirection === 'up'
                ? spaceAbove >= panelHeight || spaceAbove > spaceBelow
                : spaceBelow < panelHeight + gap && spaceAbove > spaceBelow;

        const rawTop = shouldOpenUp ? rect.top - panelHeight - gap : rect.bottom + gap;
        const top = Math.max(pad, Math.min(rawTop, window.innerHeight - panelHeight - pad));

        const rawLeft = align === 'left' ? rect.left : rect.right - panelWidth;
        const left = Math.max(pad, Math.min(rawLeft, window.innerWidth - panelWidth - pad));

        setCoords({ top, left, ready: true });
    }, [align, preferredDirection]);

    useLayoutEffect(() => {
        if (isOpen) {
            updatePosition();
        }
    }, [isOpen, updatePosition]);

    useEffect(() => {
        if (!isOpen) return;

        const handleOutside = (e: MouseEvent) => {
            const target = e.target as Node;
            if (
                triggerRef.current?.contains(target) ||
                panelRef.current?.contains(target)
            ) {
                return;
            }
            closeNow();
        };

        const handleKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                closeNow();
            }
        };

        const handleScrollOrResize = () => {
            updatePosition();
        };

        document.addEventListener('mousedown', handleOutside);
        document.addEventListener('keydown', handleKey);
        window.addEventListener('scroll', handleScrollOrResize, true);
        window.addEventListener('resize', handleScrollOrResize);
        return () => {
            document.removeEventListener('mousedown', handleOutside);
            document.removeEventListener('keydown', handleKey);
            window.removeEventListener('scroll', handleScrollOrResize, true);
            window.removeEventListener('resize', handleScrollOrResize);
        };
    }, [isOpen, closeNow, updatePosition]);

    return (
        <div
            ref={triggerRef}
            onMouseEnter={openNow}
            onMouseLeave={scheduleClose}
            className={cn('relative inline-flex', className)}
        >
            {trigger({ isOpen, toggle, open: openNow })}

            {isOpen &&
                createPortal(
                    <div
                        ref={panelRef}
                        onMouseEnter={openNow}
                        onMouseLeave={scheduleClose}
                        onClick={(e) => e.stopPropagation()}
                        style={{
                            position: 'fixed',
                            top: `${coords.top}px`,
                            left: `${coords.left}px`,
                            zIndex: 9999,
                            opacity: coords.ready ? 1 : 0,
                        }}
                        className="transition-opacity duration-100"
                    >
                        {children({ close: closeNow })}
                    </div>,
                    document.body
                )}
        </div>
    );
}
