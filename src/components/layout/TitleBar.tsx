import { useEffect, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getVersion } from '@tauri-apps/api/app';
import { exit } from '@tauri-apps/plugin-process';
import { Minus, Square, Minimize2, X, ArrowUpCircle } from 'lucide-react';
import { useGameStore } from '../../stores/gameStore';
import { useServerStore } from '../../stores/serverStore';
import { useAseServerStore } from '../../ase/stores/aseServerStore';
import asaLogo from '../../assets/asa-icon.png';
import aseLogo from '../../assets/ase-icon.png';
import CloseAppModal from '../modals/CloseAppModal';
import AppUpdateModal from '../modals/AppUpdateModal';
import StatusBadge from '../ui/StatusBadge';
import { cn } from '../../utils/helpers';
import {
  getServerStatusDisplayLabel,
  summarizeServerStatuses,
} from '../../utils/serverStatus';

function LiveClock() {
  const [currentTime, setCurrentTime] = useState(new Date());

  useEffect(() => {
    let timer: ReturnType<typeof setInterval>;

    const startClock = () => {
      setCurrentTime(new Date());
      timer = setInterval(() => setCurrentTime(new Date()), 1000);
    };

    const stopClock = () => clearInterval(timer);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        startClock();
      } else {
        stopClock();
      }
    };

    startClock();
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      stopClock();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return (
    <div className="hidden sm:flex items-center text-xs font-mono tabular-nums text-[var(--text-secondary)]">
      {currentTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })}
    </div>
  );
}

export default function TitleBar() {
  const { t } = useTranslation();
  const { activeGame } = useGameStore();
  const asaServers = useServerStore((s) => s.servers);
  const aseServers = useAseServerStore((s) => s.servers);
  const asaOperationStates = useServerStore((s) => s.operationStates);
  const aseOperationStates = useAseServerStore((s) => s.operationStates);
  const isASE = activeGame === 'ASE';
  const servers = isASE ? aseServers : asaServers;
  const operationStates = isASE ? aseOperationStates : asaOperationStates;

  const [isMaximized, setIsMaximized] = useState(false);
  const [appVersion, setAppVersion] = useState('');
  const [isUpdateModalOpen, setIsUpdateModalOpen] = useState(false);
  const [isCloseModalOpen, setIsCloseModalOpen] = useState(false);

  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  const appWindow = isTauri ? getCurrentWindow() : null;

  const statusSummary = summarizeServerStatuses(servers, operationStates);
  const totalServers = statusSummary.total;
  const titleBarStatus =
    statusSummary.onlineCount > 0
      ? 'online'
      : statusSummary.activeCount > 0 || statusSummary.errorCount > 0
        ? statusSummary.aggregateStatus
        : totalServers > 0
          ? 'stopped'
          : 'offline';
  const titleBarStatusLabel =
    statusSummary.onlineCount > 0
      ? t('titleBar.serversOnlineCount', {
          defaultValue: '{{count}} online',
          count: statusSummary.onlineCount,
        })
      : statusSummary.activeCount > 0
        ? `${statusSummary.activeCount} ${getServerStatusDisplayLabel(t, statusSummary.aggregateStatus).toLowerCase().replace(/\.+$/, '')}`
        : statusSummary.errorCount > 0
          ? `${statusSummary.errorCount} ${getServerStatusDisplayLabel(t, statusSummary.aggregateStatus).toLowerCase().replace(/\.+$/, '')}`
          : totalServers > 0
            ? t('titleBar.serversStandbyCount', { defaultValue: '{{count}} standby', count: totalServers })
            : t('titleBar.serversEmpty', 'No servers');

  useEffect(() => {
    if (!appWindow) return;

    const updateMaximizedStatus = async () => {
      try {
        setIsMaximized(await appWindow.isMaximized());
      } catch (err) {
        console.error('Failed to get window maximize status:', err);
      }
    };

    updateMaximizedStatus();

    let isMounted = true;
    let unlistenResizeFn: (() => void) | null = null;

    appWindow.onResized(() => {
      if (isMounted) updateMaximizedStatus();
    }).then((unsub) => {
      if (isMounted) unlistenResizeFn = unsub;
      else unsub();
    }).catch(err => console.error('Error listening to resize:', err));

    return () => {
      isMounted = false;
      if (unlistenResizeFn) unlistenResizeFn();
    };
  }, [appWindow]);

  useEffect(() => {
    getVersion().then((v) => setAppVersion(v)).catch(() => setAppVersion(''));
  }, []);

  const handleMinimize = useCallback(async () => {
    try {
      if (appWindow) await appWindow.minimize();
    } catch (err) {
      console.error('Failed to minimize window:', err);
    }
  }, [appWindow]);

  const handleMaximizeToggle = useCallback(async () => {
    try {
      if (appWindow) {
        const isMax = await appWindow.isMaximized();
        if (isMax) {
          await appWindow.unmaximize();
          setIsMaximized(false);
        } else {
          await appWindow.maximize();
          setIsMaximized(true);
        }
      }
    } catch (err) {
      console.error('Failed to toggle window maximize:', err);
      try {
        if (appWindow) await appWindow.toggleMaximize();
      } catch (fallbackErr) {
        console.error('Fallback toggleMaximize failed:', fallbackErr);
      }
    }
  }, [appWindow]);

  useEffect(() => {
    if (!appWindow) return;
    let isMounted = true;
    let unlistenCloseFn: (() => void) | null = null;

    appWindow.onCloseRequested(async (event: any) => {
      const remember = localStorage.getItem('rememberCloseAction') === 'true';
      const pref = localStorage.getItem('closeActionPreference');

      if (remember && pref === 'tray') {
        event.preventDefault();
        try {
          await appWindow.hide();
        } catch {
          await appWindow.minimize();
        }
      } else if (remember && pref === 'exit') {
        event.preventDefault();
        try {
          await exit(0);
        } catch (e) {
          console.error('Failed to exit app:', e);
        }
      } else {
        event.preventDefault();
        if (isMounted) setIsCloseModalOpen(true);
      }
    }).then((unsub) => {
      if (isMounted) unlistenCloseFn = unsub;
      else unsub();
    }).catch(err => console.error('Error listening to close request:', err));

    return () => {
      isMounted = false;
      if (unlistenCloseFn) unlistenCloseFn();
    };
  }, [appWindow]);

  const handleClose = useCallback(async () => {
    const remember = localStorage.getItem('rememberCloseAction') === 'true';
    const pref = localStorage.getItem('closeActionPreference');

    if (remember && pref === 'tray') {
      try {
        if (appWindow) await appWindow.hide();
      } catch {
        if (appWindow) await appWindow.minimize();
      }
    } else if (remember && pref === 'exit') {
      try {
        await exit(0);
      } catch {
        if (appWindow) await appWindow.destroy();
      }
    } else {
      setIsCloseModalOpen(true);
    }
  }, [appWindow]);

  return (
    <div
      data-tauri-drag-region
      className="relative flex items-center justify-between w-full h-12 bg-[var(--bg-deep)] text-[var(--text-primary)] border-b border-[var(--border)] select-none z-50 shrink-0 cursor-default px-4"
    >
      {/* Left: Logo + Title + Meta */}
      <div className="flex items-center gap-3 pointer-events-none">
        <div className="flex items-center justify-center w-7 h-7 rounded-[6px] bg-[var(--surface)] border border-[var(--border)] p-1">
          <img
            src={isASE ? aseLogo : asaLogo}
            alt="ARK Server Manager"
            className="w-full h-full object-contain"
          />
        </div>

        <span className="text-sm font-medium text-[var(--text-primary)]">
          ARK Server Manager
        </span>

        <div className="flex items-center gap-1.5 pointer-events-auto">
          <span
            className={cn(
              'text-xs font-mono font-medium px-2 py-0.5 rounded-[4px] border',
              isASE
                ? 'bg-amber-500/12 border-amber-500/25 text-amber-600 dark:text-amber-400'
                : 'bg-sky-500/12 border-sky-500/25 text-sky-600 dark:text-sky-400'
            )}
          >
            {isASE ? 'ASE' : 'ASA'}
          </span>

          {appVersion && (
            <button
              type="button"
              onClick={() => setIsUpdateModalOpen(true)}
              className="text-xs font-mono tabular-nums text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] px-2 py-0.5 rounded-[4px] flex items-center gap-1.5 cursor-pointer transition-colors duration-150"
              title={t('titleBar.checkUpdatesTooltip', 'Check for application updates')}
            >
              <ArrowUpCircle className="w-3.5 h-3.5 text-[var(--text-muted)]" strokeWidth={1.5} />
              <span>v{appVersion}</span>
            </button>
          )}
        </div>
      </div>

      {/* Right: Status + Clock + Window Controls */}
      <div className="flex items-center gap-3 h-full">
        <StatusBadge
          status={titleBarStatus}
          label={titleBarStatusLabel}
          className="hidden md:inline-flex"
        />

        <div className="hidden sm:block w-px h-4 bg-[var(--border)]" />

        <LiveClock />

        <div
          className="flex items-center gap-1 ml-1"
          data-tauri-drag-region="false"
          style={{ WebkitAppRegion: 'no-drag', AppRegion: 'no-drag' } as React.CSSProperties}
        >
          <button
            type="button"
            onClick={handleMinimize}
            data-tauri-drag-region="false"
            style={{ WebkitAppRegion: 'no-drag', AppRegion: 'no-drag' } as React.CSSProperties}
            className="flex items-center justify-center w-8 h-8 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors duration-150 cursor-pointer"
            title={t('titleBar.minimize', 'Minimize')}
            aria-label={t('titleBar.minimize', 'Minimize')}
          >
            <Minus className="w-4 h-4" strokeWidth={1.5} />
          </button>

          <button
            type="button"
            onClick={handleMaximizeToggle}
            data-tauri-drag-region="false"
            style={{ WebkitAppRegion: 'no-drag', AppRegion: 'no-drag' } as React.CSSProperties}
            className="flex items-center justify-center w-8 h-8 rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors duration-150 cursor-pointer"
            title={isMaximized ? t('titleBar.restoreDown', 'Restore') : t('titleBar.maximize', 'Maximize')}
            aria-label={isMaximized ? t('titleBar.restoreDown', 'Restore') : t('titleBar.maximize', 'Maximize')}
          >
            {isMaximized ? (
              <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.5} />
            ) : (
              <Square className="w-3.5 h-3.5" strokeWidth={1.5} />
            )}
          </button>

          <button
            type="button"
            onClick={handleClose}
            data-tauri-drag-region="false"
            style={{ WebkitAppRegion: 'no-drag', AppRegion: 'no-drag' } as React.CSSProperties}
            className="flex items-center justify-center w-8 h-8 rounded-[6px] text-[var(--text-secondary)] hover:text-white hover:bg-[#e5484d] transition-colors duration-150 cursor-pointer"
            title={t('titleBar.close', 'Close')}
            aria-label={t('titleBar.close', 'Close')}
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>
      </div>

      <CloseAppModal
        isOpen={isCloseModalOpen}
        onClose={() => setIsCloseModalOpen(false)}
      />
      <AppUpdateModal
        isOpen={isUpdateModalOpen}
        onClose={() => setIsUpdateModalOpen(false)}
      />
    </div>
  );
}
