import type { ServerType } from '../types';

export interface EngineThemeTokens {
    engine: ServerType;
    accentText: string;
    accentBg: string;
    accentSoftBg: string;
    accentBorder: string;
    primaryButton: string;
    activeRow: string;
    focusRing: string;
    dot: string;
    progressBar: string;
}

const ASA_TOKENS: EngineThemeTokens = {
    engine: 'ASA',
    accentText: 'text-sky-600 dark:text-sky-400',
    accentBg: 'bg-sky-500',
    accentSoftBg: 'bg-sky-500/12',
    accentBorder: 'border-sky-500/30',
    primaryButton: 'bg-sky-500 hover:bg-sky-400 text-slate-950 font-medium border border-sky-400/30',
    activeRow: 'bg-sky-500/12 border-sky-500/35 text-[var(--text-primary)]',
    focusRing: 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40',
    dot: 'bg-sky-400',
    progressBar: 'bg-sky-500',
};

const ASE_TOKENS: EngineThemeTokens = {
    engine: 'ASE',
    accentText: 'text-amber-600 dark:text-amber-400',
    accentBg: 'bg-amber-500',
    accentSoftBg: 'bg-amber-500/12',
    accentBorder: 'border-amber-500/30',
    primaryButton: 'bg-amber-500 hover:bg-amber-400 text-slate-950 font-medium border border-amber-400/30',
    activeRow: 'bg-amber-500/12 border-amber-500/35 text-[var(--text-primary)]',
    focusRing: 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40',
    dot: 'bg-amber-400',
    progressBar: 'bg-amber-500',
};

/** Returns unified Graphite + engine-keyed accent tokens for ASA (`sky`) or ASE (`amber`). */
export function getEngineTheme(engine: ServerType | boolean): EngineThemeTokens {
    const isAse = typeof engine === 'boolean' ? engine : engine === 'ASE';
    return isAse ? ASE_TOKENS : ASA_TOKENS;
}
