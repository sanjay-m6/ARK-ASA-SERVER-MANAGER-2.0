import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';

interface Props<T> {
    rows: T[];
    follow: boolean;
    onPause: () => void;
    className: string;
    empty: ReactNode;
    children: (row: T, index: number) => ReactNode;
}

export function VirtualLogRows<T>({ rows, follow, onPause, className, empty, children }: Props<T>) {
    const container = useRef<HTMLDivElement>(null);
    const virtual = useVirtualizer({
        count: rows.length,
        getScrollElement: () => container.current,
        estimateSize: () => 24,
        overscan: 10,
    });
    const total = virtual.getTotalSize();
    const lastTop = useRef(0);
    useLayoutEffect(() => {
        const el = container.current;
        if (el && follow) {
            el.scrollTop = el.scrollHeight;
            lastTop.current = el.scrollTop;
        }
    }, [follow, rows, total]);

    return (
        <div ref={container} className={className} onScroll={event => {
            const el = event.currentTarget;
            if (follow && el.scrollTop < lastTop.current && el.scrollHeight - el.scrollTop - el.clientHeight > 8) {
                onPause();
            }
            lastTop.current = el.scrollTop;
        }}>
            {!rows.length ? empty : (
                <div className="relative w-full" style={{ height: total }}>
                    {virtual.getVirtualItems().map(item => (
                        <div key={item.key} ref={virtual.measureElement} data-index={item.index}
                            className="absolute top-0 left-0 w-full pb-0.5"
                            style={{ transform: `translateY(${item.start}px)` }}>
                            {children(rows[item.index], item.index)}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
