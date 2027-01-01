import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getVersion } from '@tauri-apps/api/app';
import { relaunch } from '@tauri-apps/plugin-process';
import { openUrl } from '@tauri-apps/plugin-opener';
import { create } from 'zustand';
import { Download, RefreshCw, X, ExternalLink, CheckCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { getUpdateSettings, setUpdateSettings, getReleasesUrl, skipVersion, addUpdateHistory, trackCurrentVersion } from '../utils/updateHistory';

export type UpdatePhase = 'idle' | 'checking' | 'available' | 'downloading' | 'verifying' | 'ready' | 'installing' | 'restart_required' | 'failed' | 'skipped';
export interface UpdateSnapshot {
    revision: number; phase: UpdatePhase; version: string | null; body: string;
    downloaded: number; total: number | null; error: string | null; lastCheck: string | null;
}
export interface UpdateInfo { version: string; body: string; }
export interface UpdateCheckResult { available: boolean; update: UpdateInfo | null; error: string | null; }
export const emptyUpdate: UpdateSnapshot = { revision: -1, phase: 'idle', version: null, body: '', downloaded: 0, total: null, error: null, lastCheck: null };
export function acceptUpdate(previous: UpdateSnapshot, next: UpdateSnapshot): UpdateSnapshot {
    return next.revision >= previous.revision ? next : previous;
}
export function updateProgress(s: UpdateSnapshot): number | null {
    if (['ready','installing','restart_required'].includes(s.phase)) return 100;
    return s.total && s.total > 0 ? Math.min(100, Math.max(0, s.downloaded / s.total * 100)) : null;
}
export function activeUpdate(s: UpdateSnapshot): boolean {
    return !!s.version && !['idle','checking','skipped'].includes(s.phase);
}
interface UpdateStore { snapshot: UpdateSnapshot; apply: (snapshot: UpdateSnapshot) => void; }
export const useAppUpdateStore = create<UpdateStore>((set) => ({
    snapshot: emptyUpdate, apply: (snapshot) => set(s => ({ snapshot: acceptUpdate(s.snapshot, snapshot) })),
}));
const apply = (snapshot: UpdateSnapshot) => {
    useAppUpdateStore.getState().apply(snapshot);
    if (useAppUpdateStore.getState().snapshot.revision === snapshot.revision) {
        setUpdateSettings({ lastError: snapshot.error, ...(snapshot.lastCheck ? { lastCheck: snapshot.lastCheck } : {}) });
    }
};
export async function syncUpdatePreferences(migrateOnly = false) {
    const settings = getUpdateSettings();
    await invoke('configure_app_update', { enabled: settings.autoUpdate, skippedVersions: settings.skippedVersions, migrateOnly });
}
export async function refreshUpdateState() {
    const s = await invoke<UpdateSnapshot>('get_app_update_state');
    apply(s); return s;
}
export async function manualCheckForUpdates(): Promise<UpdateCheckResult> {
    try {
        const snapshot = await invoke<UpdateSnapshot>('check_manager_update');
        apply(snapshot);
        return { available: activeUpdate(snapshot), update: activeUpdate(snapshot) ? { version: snapshot.version!, body: snapshot.body } : null, error: snapshot.error };
    } catch (e) {
        const error = String(e);
        setUpdateSettings({ lastError: error });
        return { available: false, update: null, error };
    }
}
let actionPending = false;
async function perform(action: 'download' | 'install' | 'skip', s: UpdateSnapshot) {
    if (actionPending || !s.version) return;
    actionPending = true;
    try {
        const next = await invoke<UpdateSnapshot>(action + '_manager_update', { version: s.version });
        apply(next);
        if (action === 'skip') {
            skipVersion(s.version);
            addUpdateHistory({ version: s.version, action: 'skipped' });
        }
    } catch (e) {
        toast.error(String(e)); await refreshUpdateState().catch(() => {});
    } finally { actionPending = false; }
}

export function AppUpdateCard({ compact = false, allowCheck = false }: { compact?: boolean; allowCheck?: boolean }) {
    const { t } = useTranslation();
    const s = useAppUpdateStore(x => x.snapshot);
    const [checking, setChecking] = useState(false);
    const percent = updateProgress(s);
    const busy = ['checking','downloading','verifying','installing'].includes(s.phase);
    const status: Record<UpdatePhase,string> = {
        idle: 'No update available', checking: 'Checking for updates…', available: 'Ready to download',
        downloading: 'Downloading update…', verifying: 'Verifying update signature…', ready: 'Verified and ready to install',
        installing: 'Installing update…', restart_required: 'Update installed; restart Manager',
        failed: 'Update operation failed', skipped: 'Version skipped',
    };
    const checkNow = async () => {
        setChecking(true);
        const result = await manualCheckForUpdates();
        if (result.error) toast.error(result.error);
        else if (!result.available) toast.success(t('settings.updatesTab.latestVersion', 'You are on the latest version'));
        setChecking(false);
    };
    const btn = 'px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed';
    return <section className={compact ? 'p-3.5 border-b border-[var(--border)]' : 'space-y-3'} aria-label="Application update" onClick={e => e.stopPropagation()}>
        <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-sky-500/10 text-sky-400 shrink-0">{s.phase === 'ready' ? <CheckCircle className="w-4 h-4"/> : <Download className="w-4 h-4"/>}</div>
            <div className="flex-1 min-w-0 space-y-1">
                <h4 className="text-sm font-semibold text-[var(--text-primary)]">{s.version ? 'ARK Server Manager v' + s.version : 'Application updates'}</h4>
                <p className="text-xs text-[var(--text-secondary)]" role="status">{status[s.phase]}</p>
                {s.body && <div className={compact ? 'text-xs text-[var(--text-secondary)] line-clamp-3 whitespace-pre-wrap' : 'text-xs text-[var(--text-secondary)] max-h-56 overflow-y-auto whitespace-pre-wrap my-2 p-3 bg-[var(--bg-deep)] rounded-lg'}>{s.body}</div>}
            </div>
        </div>
        {['downloading','verifying','ready','installing','restart_required'].includes(s.phase) && <div className="mt-3 space-y-1">
            <div className="flex justify-between text-xs text-[var(--text-secondary)]">
                <span>{(s.downloaded / 1048576).toFixed(1)} MB{s.total ? ' / ' + (s.total / 1048576).toFixed(1) + ' MB' : ''}</span>
                <span>{percent === null ? 'Downloading' : Math.round(percent) + '%'}</span>
            </div>
            <progress className="w-full h-2 accent-sky-500" max={100} {...(percent === null ? {} : { value: percent })} aria-label="Update download progress"/>
        </div>}
        {s.error && <p className="mt-2 text-xs text-red-400 break-words" role="alert">{s.error}</p>}
        <div className="flex flex-wrap gap-2 mt-3">
            {s.version && ['available','failed','skipped'].includes(s.phase) && <button type="button" className={btn + ' bg-sky-500 text-slate-950 flex items-center gap-2'} onClick={() => void perform('download', s)}><Download className="w-3.5 h-3.5"/>{s.phase === 'failed' ? 'Retry download' : 'Download update'}</button>}
            {s.version && s.phase === 'ready' && <button type="button" className={btn + ' bg-[#30a46c] text-slate-950'} onClick={() => void perform('install', s)}>Install update</button>}
            {s.phase === 'restart_required' && <button type="button" className={btn + ' bg-[#30a46c] text-slate-950'} onClick={() => void relaunch().catch(e => toast.error(String(e)))}>Restart now</button>}
            {allowCheck && !busy && s.phase !== 'ready' && s.phase !== 'restart_required' && <button type="button" disabled={checking} className={btn + ' bg-[var(--surface-hover)] text-[var(--text-primary)] flex items-center gap-2'} onClick={() => void checkNow()}><RefreshCw className="w-3.5 h-3.5"/>{checking ? 'Checking…' : 'Check now'}</button>}
            {s.version && ['available','failed'].includes(s.phase) && <button type="button" className={btn + ' bg-[var(--bg-deep)] text-[var(--text-secondary)]'} onClick={() => void perform('skip',s)}>Skip version</button>}
            {s.phase === 'failed' && <button type="button" className={btn + ' bg-[var(--surface-hover)] text-[var(--text-primary)] flex items-center gap-2'} onClick={() => void openUrl(getReleasesUrl()).catch(e => toast.error(String(e)))}><ExternalLink className="w-3.5 h-3.5"/>Release page</button>}
        </div>
    </section>;
}

export function UpdateDialog({ onClose }: { onClose: () => void }) {
    return <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4 bg-black/65" role="dialog" aria-modal="true" aria-label="Application updates">
        <div className="w-full max-w-lg bg-[var(--surface)] border border-[var(--border-hover)] rounded-2xl shadow-xl p-6">
            <div className="flex justify-end mb-2"><button type="button" aria-label="Close update dialog" onClick={onClose} className="p-1 rounded hover:bg-[var(--surface-hover)]"><X className="w-5 h-5"/></button></div>
            <AppUpdateCard allowCheck/>
        </div>
    </div>;
}
export default function UpdateChecker() {
    const [open, setOpen] = useState(false);
    useEffect(() => {
        let disposed = false;
        const cleanups: (() => void)[] = [];
        const keep = (cleanup: () => void) => disposed ? cleanup() : cleanups.push(cleanup);
        const checkOpen = async () => {
            if (await invoke<boolean>('take_app_update_open_request').catch(() => false) && !disposed) setOpen(true);
        };
        const init = async () => {
            try {
                keep(await listen<UpdateSnapshot>('app-update-state', e => { if (!disposed) apply(e.payload); }));
                keep(await listen('app-update-open', () => { void checkOpen(); }));
                if (!disposed) {
                    await syncUpdatePreferences(true);
                    await refreshUpdateState();
                    await checkOpen();
                    getVersion().then(trackCurrentVersion).catch(() => {});
                }
            } catch(e) { console.warn('App updater unavailable:', e); }
        };
        void init();
        const show = () => { setOpen(true); void refreshUpdateState().catch(() => {}); };
        window.addEventListener('show-update-banner', show);
        return () => { disposed = true; cleanups.forEach(fn => fn()); window.removeEventListener('show-update-banner',show); };
    },[]);
    return open ? <UpdateDialog onClose={() => setOpen(false)}/> : null;
}
