import { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Check } from 'lucide-react';
import { useServerStore } from '../../stores/serverStore';
import { cn } from '../../utils/helpers';
import { useTranslation } from 'react-i18next';

interface ServerSelectProps {
    value: number | null;
    onChange: (id: number) => void;
    servers?: Array<{ id: number; name: string }>;
    accentColor?: 'amber' | 'blue' | 'purple' | 'sky' | 'emerald' | 'cyan';
    className?: string;
}

export default function ServerSelect({
    value,
    onChange,
    servers: customServers,
    accentColor = 'sky',
    className
}: ServerSelectProps) {
    const { t } = useTranslation();
    const { servers: storeServers } = useServerStore();
    const displayServers = customServers || storeServers;
    const [isOpen, setIsOpen] = useState(false);
    const [highlightedIndex, setHighlightedIndex] = useState(0);
    const containerRef = useRef<HTMLDivElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const [coords, setCoords] = useState<{ top: number; left: number; width: number; direction: 'up' | 'down' }>({
        top: 0,
        left: 0,
        width: 0,
        direction: 'down'
    });

    const currentServer = displayServers.find(s => s.id === value);

    const updateCoords = () => {
        if (buttonRef.current) {
            const rect = buttonRef.current.getBoundingClientRect();
            const viewportHeight = window.innerHeight;
            const dropdownHeight = Math.min(288, (displayServers.length * 36) + 12);
            const spaceBelow = viewportHeight - rect.bottom;
            const spaceAbove = rect.top;

            let direction: 'up' | 'down' = 'down';
            if (spaceBelow < dropdownHeight && spaceAbove > spaceBelow) {
                direction = 'up';
            }

            setCoords({
                top: direction === 'down' ? rect.bottom + window.scrollY + 4 : rect.top + window.scrollY - dropdownHeight - 4,
                left: rect.left + window.scrollX,
                width: rect.width,
                direction
            });
        }
    };

    useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            if (
                containerRef.current &&
                !containerRef.current.contains(event.target as Node) &&
                listRef.current &&
                !listRef.current.contains(event.target as Node)
            ) {
                setIsOpen(false);
            }
        }
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    useEffect(() => {
        if (isOpen) {
            updateCoords();
            window.addEventListener('resize', updateCoords);
            window.addEventListener('scroll', updateCoords, true);
        }
        return () => {
            window.removeEventListener('resize', updateCoords);
            window.removeEventListener('scroll', updateCoords, true);
        };
    }, [isOpen, displayServers.length]);

    useEffect(() => {
        if (isOpen) {
            const selectedIdx = displayServers.findIndex(s => s.id === value);
            setHighlightedIndex(selectedIdx >= 0 ? selectedIdx : 0);
        }
    }, [isOpen, value, displayServers]);

    useEffect(() => {
        if (isOpen && listRef.current && highlightedIndex >= 0) {
            const activeElement = listRef.current.children[highlightedIndex] as HTMLElement;
            if (activeElement) {
                activeElement.scrollIntoView({ block: 'nearest' });
            }
        }
    }, [highlightedIndex, isOpen]);

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (!isOpen) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setIsOpen(true);
            }
            return;
        }

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setHighlightedIndex(prev => (prev + 1) % displayServers.length);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlightedIndex(prev => (prev - 1 + displayServers.length) % displayServers.length);
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (displayServers[highlightedIndex]) {
                onChange(displayServers[highlightedIndex].id);
                setIsOpen(false);
            }
        } else if (e.key === 'Escape') {
            e.preventDefault();
            setIsOpen(false);
        }
    };

    const isAmber = accentColor === 'amber';
    const activeStyles = isAmber
        ? {
            border: 'hover:border-amber-500/40 focus-visible:ring-amber-500/35',
            active: 'bg-amber-500/14 text-amber-600 dark:text-amber-400 border-amber-500/25',
            check: 'text-amber-500 dark:text-amber-400',
        }
        : {
            border: 'hover:border-sky-500/40 focus-visible:ring-sky-500/35',
            active: 'bg-sky-500/14 text-sky-600 dark:text-sky-400 border-sky-500/25',
            check: 'text-sky-600 dark:text-sky-400',
        };

    if (displayServers.length === 0) return null;

    return (
        <div ref={containerRef} className={cn('relative flex-shrink-0', className)}>
            <button
                ref={buttonRef}
                type="button"
                onClick={() => setIsOpen(!isOpen)}
                onKeyDown={handleKeyDown}
                className={cn(
                    'flex items-center justify-between gap-3 px-3.5 h-10 bg-[var(--surface)] border border-[var(--border)] rounded-[10px] text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-hover)] focus-visible:outline-none focus-visible:ring-2 transition-colors duration-150 min-w-[180px] cursor-pointer select-none',
                    activeStyles.border
                )}
            >
                <span className="truncate">{currentServer ? currentServer.name : t('serverSelect.placeholder', 'Select server')}</span>
                <ChevronDown className={cn('w-4 h-4 text-[var(--text-muted)] transition-transform duration-150 flex-shrink-0', isOpen && 'rotate-180')} strokeWidth={1.5} />
            </button>

            {isOpen && createPortal(
                <div
                    ref={listRef}
                    style={{
                        position: 'absolute',
                        top: coords.top,
                        left: coords.left,
                        width: coords.width,
                        zIndex: 9999,
                    }}
                    className="bg-[var(--surface)] border border-[var(--border-hover)] rounded-[10px] shadow-lg p-1 overflow-y-auto max-h-72 select-none"
                >
                    {displayServers.map((server, idx) => {
                        const isSelected = server.id === value;
                        const isHighlighted = idx === highlightedIndex;
                        return (
                            <button
                                type="button"
                                key={server.id}
                                onClick={() => {
                                    onChange(server.id);
                                    setIsOpen(false);
                                }}
                                onMouseEnter={() => setHighlightedIndex(idx)}
                                className={cn(
                                    'w-full text-left px-3 h-9 rounded-[6px] text-xs font-medium transition-colors duration-150 flex items-center justify-between cursor-pointer select-none border border-transparent',
                                    isSelected
                                        ? activeStyles.active
                                        : isHighlighted
                                            ? 'text-[var(--text-primary)] bg-[var(--surface-active)]'
                                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                                )}
                            >
                                <span className="truncate mr-2">{server.name}</span>
                                {isSelected && <Check className={cn('w-4 h-4 flex-shrink-0', activeStyles.check)} strokeWidth={1.5} />}
                            </button>
                        );
                    })}
                </div>,
                document.body
            )}
        </div>
    );
}
