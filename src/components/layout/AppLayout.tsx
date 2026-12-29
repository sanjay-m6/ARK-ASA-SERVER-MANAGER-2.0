import { useEffect, useState, lazy, Suspense } from 'react';
import { useIdleAnimations } from '../../hooks/useIdleAnimations';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import Sidebar from './Sidebar';
import TopBar from './TopBar';
import TitleBar from './TitleBar';
import BottomBar from './BottomBar';
import GameTransitionHero from './GameTransitionHero';
import { getEcoModeState } from '../../utils/tauri';
import { useTauriEvent } from '../../hooks/useTauriEvent';
import FloatingInstallCenter from '../server/FloatingInstallCenter';
import InstallServerDialog from '../server/InstallServerDialog';
import ASEInstallWizard from '../../ase/components/install/ASEInstallWizard';
import { useInstallStore, resolveInstallTask } from '../../stores/installStore';
import { useGameStore } from '../../stores/gameStore';
import { useServerStore } from '../../stores/serverStore';
import { useAseServerStore } from '../../ase/stores/aseServerStore';
import { cn } from '../../utils/helpers';

// Lazy-load copilot to avoid impacting initial page load
const InfinityCopilot = lazy(() => import('../ai/InfinityCopilot'));

export default function AppLayout() {
    useIdleAnimations();
    const location = useLocation();
    const navigate = useNavigate();
    const { activeInstalls, currentlyViewingPath, setViewingPath, isDraftOpen, setDraftOpen, draftSetup } = useInstallStore();
    const viewingTask = resolveInstallTask(activeInstalls, currentlyViewingPath);
    const hasViewingTask = Boolean(viewingTask);
    const isAseTask = viewingTask?.serverType === 'ASE';
    const isAseDraft = isDraftOpen && draftSetup?.formData?.serverType === 'ASE';
    const isAseRestore = isAseTask || isAseDraft;
    const { activeGame } = useGameStore();
    const isASE = activeGame === 'ASE';
    const isFullHeightRoute =
        location.pathname === '/config' ||
        location.pathname === '/ase/config' ||
        location.pathname === '/clusters' ||
        location.pathname === '/ase/clusters';

    const asaServers = useServerStore(state => state.servers);
    const aseServers = useAseServerStore(state => state.servers);
    const currentModeServers = isASE ? aseServers : asaServers;
    const hasInstalledServers = currentModeServers.length > 0;

    // Stores start empty; wait for the first load before deciding there are no servers.
    const [serversLoaded, setServersLoaded] = useState(false);

    useEffect(() => {
        let cancelled = false;
        Promise.allSettled([
            useServerStore.getState().refreshServers(),
            useAseServerStore.getState().refreshServers(),
        ]).then(() => {
            if (!cancelled) setServersLoaded(true);
        });
        return () => { cancelled = true; };
    }, []);

    useEffect(() => {
        if (serversLoaded && !hasInstalledServers) {
            const path = location.pathname;
            const isAllowed = path === '/servers' || path === '/ase/servers' || path === '/settings' || path === '/ase/settings' || path === '/wiki';
            if (!isAllowed) {
                navigate(isASE ? '/ase/servers' : '/servers', { replace: true });
            }
        }
    }, [serversLoaded, hasInstalledServers, isASE, location.pathname, navigate]);

    useEffect(() => {
        let cancelled = false;
        getEcoModeState()
            .then((enabled) => {
                if (!cancelled && typeof document !== 'undefined') {
                    document.documentElement.dataset.ecoMode = enabled ? 'true' : 'false';
                }
            })
            .catch(() => {});
        return () => {
            cancelled = true;
            if (typeof document !== 'undefined') {
                delete document.documentElement.dataset.ecoMode;
                delete document.documentElement.dataset.windowHidden;
            }
        };
    }, []);

    useTauriEvent<{ enabled?: boolean }>('eco-mode-changed', (payload) => {
        if (typeof document !== 'undefined') {
            document.documentElement.dataset.ecoMode = payload?.enabled ? 'true' : 'false';
        }
    });

    useTauriEvent<{ visible?: boolean; minimized?: boolean }>('asm-window-visibility', (payload) => {
        if (typeof document !== 'undefined') {
            const hidden = payload?.visible === false || payload?.minimized === true;
            document.documentElement.dataset.windowHidden = hidden ? 'true' : 'false';
        }
    });

    return (
        <div className={cn("flex flex-col h-screen overflow-hidden bg-[var(--bg-primary)] text-[var(--text-primary)] transition-colors duration-150", isASE ? "theme-ase" : "theme-asa")}>
            <TitleBar />
            <div className="flex flex-1 min-h-0 overflow-hidden">
                <Sidebar />
                <main className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--bg-primary)] relative">
                    <TopBar />
                    <div
                        className={cn(
                            'flex-1 min-h-0 relative',
                            isFullHeightRoute ? 'overflow-hidden flex flex-col' : 'overflow-y-auto theme-scrollbar'
                        )}
                    >
                        <GameTransitionHero />

                        <div
                            className={cn(
                                'mx-auto p-6 max-w-[1440px] w-full relative z-10',
                                isFullHeightRoute && 'flex-1 min-h-0 flex flex-col'
                            )}
                        >
                            <Outlet />
                        </div>
                    </div>
                </main>
            </div>

            <BottomBar />

            {/* Global AI Copilot — floating panel on every page */}
            <Suspense fallback={null}>
                <InfinityCopilot />
            </Suspense>

            {/* Floating concurrent server installation center */}
            <FloatingInstallCenter />

            {/* Global restore dialog when clicking 'View Logs' from background tasks OR setup drafts */}
            {(hasViewingTask || isDraftOpen) && (
                isAseRestore ? (
                    <ASEInstallWizard onClose={() => {
                        setViewingPath(null);
                        setDraftOpen(false);
                    }} />
                ) : (
                    <InstallServerDialog onClose={() => {
                        setViewingPath(null);
                        setDraftOpen(false);
                    }} />
                )
            )}
        </div>
    );
}
