import { useState, Suspense, lazy, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { createBrowserRouter, createRoutesFromElements, Route, RouterProvider, Navigate } from 'react-router-dom';
import AppLayout from './components/layout/AppLayout';
import WelcomeOverlay from './components/layout/WelcomeOverlay';
import UpdateChecker from './components/UpdateChecker';
import DonationAlert from './components/ui/DonationAlert';
import { Loader2 } from 'lucide-react';
import { checkIsAdmin, getSetting } from './utils/tauri';
import { toast } from 'react-hot-toast';
import ErrorBoundary from './components/ErrorBoundary';
import i18n from './i18n'; // Initialize i18n
import { initializeInstallListeners } from './stores/installStore';
import { initializeAseModListeners } from './ase/stores/aseModStore';
import { initializeNotificationListeners } from './stores/notificationStore';
import { useGameStore } from './stores/gameStore';
import { useThemeStore } from './stores/themeStore';


// Lazy load pages for performance optimization
const Dashboard = lazy(() => import('./pages/Dashboard'));
const ServerManager = lazy(() => import('./pages/ServerManager'));
const ModManager = lazy(() => import('./pages/ModManager'));
const ConfigEditor = lazy(() => import('./pages/ConfigEditor'));
const ClusterManager = lazy(() => import('./pages/ClusterManager'));
const Backups = lazy(() => import('./pages/Backups'));
const LogsConsole = lazy(() => import('./pages/LogsConsole'));
const RconConsole = lazy(() => import('./pages/RconConsole'));
const Scheduler = lazy(() => import('./pages/Scheduler'));
const Settings = lazy(() => import('./pages/Settings'));
const DiscordHub = lazy(() => import('./pages/DiscordHub'));
const DiscordControlPanel = lazy(() => import('./pages/DiscordControlPanel'));
const AdvancedPage = lazy(() => import('./pages/tools/AdvancedPage'));
const PluginManager = lazy(() => import('./pages/PluginManager'));
const ChatTranslator = lazy(() => import('./pages/tools/ChatTranslator'));
const FileManager = lazy(() => import('./pages/FileManager'));
const AIAssistant = lazy(() => import('./pages/AIAssistant'));
const TribeLogViewer = lazy(() => import('./pages/tools/TribeLogViewer'));
const ServerOrganization = lazy(() => import('./pages/tools/ServerOrganization'));
const Hardware = lazy(() => import('./pages/Hardware'));
const Wiki = lazy(() => import('./pages/Wiki'));

// ASE Module Pages
const ASEDashboard = lazy(() => import('./ase/pages/ASEDashboard'));
const ASEServerManager = lazy(() => import('./ase/pages/ASEServerManager'));
const ASEModManager = lazy(() => import('./ase/pages/ASEModManager'));
const ASEConfigEditor = lazy(() => import('./ase/pages/ASEConfigEditor'));
const ASEClusterManager = lazy(() => import('./ase/pages/ASEClusterManager'));
const ASEBackups = lazy(() => import('./ase/pages/ASEBackups'));
const ASELogsConsole = lazy(() => import('./ase/pages/ASELogsConsole'));
const ASERconConsole = lazy(() => import('./ase/pages/ASERconConsole'));
const ASEScheduler = lazy(() => import('./ase/pages/ASEScheduler'));
const ASEHardware = lazy(() => import('./ase/pages/ASEHardware'));
const ASEFileManager = lazy(() => import('./ase/pages/ASEFileManager'));
const ASESettings = lazy(() => import('./ase/pages/ASESettings'));
const ASEProfileSync = lazy(() => import('./ase/pages/ASEProfileSync'));
const ASEPlayerManager = lazy(() => import('./ase/pages/ASEPlayerManager'));
const ASEAIAssistant = lazy(() => import('./ase/pages/ASEAIAssistant'));
const ASEAdvancedPage = lazy(() => import('./ase/pages/ASEAdvancedPage'));
const ASEPluginManager = lazy(() => import('./ase/pages/ASEPluginManager'));
const ASETribeLogViewer = lazy(() => import('./ase/pages/ASETribeLogViewer'));
const ASEServerOrganization = lazy(() => import('./ase/pages/tools/ASEServerOrganization'));

// Loading component for Suspense
const PageLoader = () => (
    <div className="flex items-center justify-center h-full w-full min-h-[400px]">
        <Loader2 className="w-8 h-8 text-sky-500 animate-spin" />
    </div>
);

const IndexRedirect = () => {
    const { activeGame } = useGameStore();
    return <Navigate to={activeGame === 'ASE' ? "/ase/dashboard" : "/dashboard"} replace />;
};

/**
 * Root route element: wraps the persistent app shell (`AppLayout`) in an error
 * boundary and a Suspense boundary so lazily-loaded pages show the loader while
 * their chunks download.
 */
const RootLayout = () => (
    <ErrorBoundary>
        <Suspense fallback={<PageLoader />}>
            <AppLayout />
        </Suspense>
    </ErrorBoundary>
);

/**
 * Application data router. A data router (`createBrowserRouter`) is required for
 * `useBlocker`, which the Settings page uses to guard against navigating away
 * with unsaved changes. Holds the full ASA + ASE route tree under `RootLayout`.
 */
const router = createBrowserRouter(
    createRoutesFromElements(
        <Route path="/" element={<RootLayout />}>
            <Route index element={<IndexRedirect />} />
            <Route path="dashboard" element={<Dashboard />} />
            <Route path="servers" element={<ServerManager />} />
            <Route path="discord" element={<DiscordHub />} />
            <Route path="mods" element={<ModManager />} />
            <Route path="config" element={<ConfigEditor />} />
            <Route path="clusters" element={<ClusterManager />} />
            <Route path="backups" element={<Backups />} />
            <Route path="rcon" element={<RconConsole />} />
            <Route path="scheduler" element={<Scheduler />} />
            <Route path="logs" element={<LogsConsole />} />
            <Route path="tools/advanced" element={<AdvancedPage />} />
            <Route path="tools/discord" element={<DiscordHub />} />
            <Route path="tools/discord-control" element={<DiscordControlPanel />} />
            <Route path="tools/plugins" element={<PluginManager />} />
            <Route path="tools/chat-translator" element={<ChatTranslator />} />
            <Route path="tools/files" element={<FileManager />} />
            <Route path="tools/ai" element={<AIAssistant />} />
            <Route path="tools/tribe-logs" element={<TribeLogViewer />} />
            <Route path="tools/organization" element={<ServerOrganization />} />
            <Route path="hardware" element={<Hardware />} />
            <Route path="wiki" element={<Wiki />} />
            <Route path="settings" element={<Settings />} />

            {/* ASE Module Routes */}
            <Route path="ase/dashboard" element={<ASEDashboard />} />
            <Route path="ase/servers" element={<ASEServerManager />} />
            <Route path="ase/discord" element={<DiscordHub />} />
            <Route path="ase/mods" element={<ASEModManager />} />
            <Route path="ase/config" element={<ASEConfigEditor />} />
            <Route path="ase/clusters" element={<ASEClusterManager />} />
            <Route path="ase/backups" element={<ASEBackups />} />
            <Route path="ase/logs" element={<ASELogsConsole />} />
            <Route path="ase/rcon" element={<ASERconConsole />} />
            <Route path="ase/scheduler" element={<ASEScheduler />} />
            <Route path="ase/hardware" element={<ASEHardware />} />
            <Route path="ase/files" element={<ASEFileManager />} />
            <Route path="ase/settings" element={<ASESettings />} />
            <Route path="ase/profile-sync" element={<ASEProfileSync />} />
            <Route path="ase/players" element={<ASEPlayerManager />} />
            <Route path="ase/tools/ai" element={<ASEAIAssistant />} />
            <Route path="ase/tools/advanced" element={<ASEAdvancedPage />} />
            <Route path="ase/tools/plugins" element={<ASEPluginManager />} />
            <Route path="ase/tools/tribe-logs" element={<ASETribeLogViewer />} />
            <Route path="ase/tools/organization" element={<ASEServerOrganization />} />
            <Route path="ase/tools/chat-translator" element={<ChatTranslator />} />
        </Route>
    )
);

let standardUserNoticeShown = false;
let mainReadyReported = false;

function App() {
    // Skip the game picker when the user asked to remember their ASA/ASE choice
    const [appState, setAppState] = useState<'welcome' | 'app'>(() =>
        useGameStore.getState().rememberGame ? 'app' : 'welcome'
    );

    useEffect(() => {
        if (mainReadyReported) return;
        // Set mainReadyReported only when invoking so React StrictMode's dev remount
        // doesn't cancel the first scheduled callback and suppress the ready signal forever.
        // Also pair rAF with a short timeout because Chromium throttles rAF on hidden windows.
        let raf1 = 0;
        let raf2 = 0;
        let fallbackTimer = 0;
        const notifyReady = () => {
            if (mainReadyReported) return;
            mainReadyReported = true;
            if (raf1) cancelAnimationFrame(raf1);
            if (raf2) cancelAnimationFrame(raf2);
            if (fallbackTimer) window.clearTimeout(fallbackTimer);
            void invoke('report_main_ready').catch(() => {});
        };
        raf1 = requestAnimationFrame(() => {
            raf2 = requestAnimationFrame(notifyReady);
        });
        fallbackTimer = window.setTimeout(notifyReady, 150);
        return () => {
            if (raf1) cancelAnimationFrame(raf1);
            if (raf2) cancelAnimationFrame(raf2);
            if (fallbackTimer) window.clearTimeout(fallbackTimer);
        };
    }, []);

    useEffect(() => {
        // Initialize global theme
        useThemeStore.getState().initTheme();

        // Initialize persisted application language
        getSetting('app_language').then(savedLang => {
            if (savedLang && savedLang !== i18n.language) {
                i18n.changeLanguage(savedLang);
            }
        }).catch(() => { });

        // Initialize global Tauri installation & notification event listeners
        initializeInstallListeners();
        initializeAseModListeners();
        initializeNotificationListeners();

        const handleTrayNav = (evt: Event) => {
            const customEvt = evt as CustomEvent<string>;
            if (typeof customEvt.detail === 'string' && customEvt.detail.startsWith('/')) {
                router.navigate(customEvt.detail);
            }
        };
        window.addEventListener('tray-navigate', handleTrayNav);
        return () => window.removeEventListener('tray-navigate', handleTrayNav);
    }, []);

    // Check admin status once after entering app - warning only, never blocking
    useEffect(() => {
        if (appState !== 'app' || standardUserNoticeShown) return;

        let cancelled = false;
        let timerId: ReturnType<typeof setTimeout> | undefined;

        checkIsAdmin()
            .then(isAdmin => {
                if (cancelled || isAdmin || standardUserNoticeShown) return;
                console.warn('[App] Running without Administrator privileges. Some features may not work.');
                timerId = setTimeout(() => {
                    if (cancelled || standardUserNoticeShown) return;
                    standardUserNoticeShown = true;
                    toast('Running as standard user; elevated actions may prompt for permissions', {
                        id: 'standard-user-notice',
                        duration: 5000,
                    });
                }, 1500);
            })
            .catch(err => {
                console.warn('[App] Could not check admin status:', err);
            });

        return () => {
            cancelled = true;
            if (timerId) clearTimeout(timerId);
        };
    }, [appState]);

    if (appState === 'welcome') {
        return <WelcomeOverlay onComplete={() => setAppState('app')} />;
    }

    return (
        <>
            <RouterProvider router={router} />
            <UpdateChecker />
            <DonationAlert />
        </>
    );
}

export default App;
