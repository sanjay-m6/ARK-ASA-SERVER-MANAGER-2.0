import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useState, useEffect } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import {
  LayoutDashboard,
  Server,
  Puzzle,
  FileEdit,
  Network,
  Database,
  ScrollText,
  Terminal,
  Clock,
  Settings as SettingsIcon,
  Wrench,
  Cpu,
  Plug,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Folder,
  Bot,
  Wifi,
  FileText,
  RefreshCw,
  Search,
  Languages,
  Users,
  X
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../utils/helpers';
import { useServerStore } from '../../stores/serverStore';
import { useAseServerStore } from '../../ase/stores/aseServerStore';
import { useGameStore } from '../../stores/gameStore';
import asaLogo from '../../assets/ASA.png';
import aseLogo from '../../assets/ASE.png';
import DiscordIcon from '../ui/DiscordIcon';
import { getEngineTheme } from '../../utils/gameTheme';

interface NavigationItem {
  name: string;
  icon: React.ComponentType<{ className?: string }>;
  path?: string;
  children?: {
    name: string;
    path: string;
    icon: React.ComponentType<{ className?: string }>;
  }[];
  _forceOpen?: boolean;
}

export default function Sidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const [appVersion, setAppVersion] = useState<string>('');
  const [openSections, setOpenSections] = useState<string[]>(['Tools']);
  const [searchQuery, setSearchQuery] = useState('');
  const { t } = useTranslation();

  const { activeGame, setActiveGame, isSidebarCollapsed, setSidebarCollapsed, showAseMode, setShowAseMode } = useGameStore();
  const isASE = activeGame === 'ASE';
  const engineTokens = getEngineTheme(isASE);

  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth < 1200) {
        setSidebarCollapsed(true);
      }
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [setSidebarCollapsed]);

  const asaNavigation: NavigationItem[] = [
    { name: t('sidebar.dashboard', 'Dashboard'), path: '/dashboard', icon: LayoutDashboard },
    { name: t('sidebar.serverManager', 'Server Manager'), path: '/servers', icon: Server },
    { name: t('sidebar.rconConsole', 'RCON Console'), path: '/rcon', icon: Terminal },
    { name: t('sidebar.scheduler', 'Scheduler'), path: '/scheduler', icon: Clock },
    { name: t('sidebar.modManager', 'Mod Manager'), path: '/mods', icon: Puzzle },
    { name: t('sidebar.configEditor', 'Config Editor'), path: '/config', icon: FileEdit },
    { name: t('sidebar.clusterManager', 'Cluster Manager'), path: '/clusters', icon: Network },
    { name: t('sidebar.backups', 'Backups & Rollbacks'), path: '/backups', icon: Database },
    { name: t('sidebar.logsConsole', 'Logs Console'), path: '/logs', icon: ScrollText },
    {
      name: t('sidebar.tools', 'Tools'),
      icon: Wrench,
      children: [
        { name: t('sidebar.aiAssistant', 'AI Assistant'), path: '/tools/ai', icon: Bot },
        { name: t('sidebar.advanced', 'Boot Launch Parameter'), path: '/tools/advanced', icon: Cpu },
        { name: t('sidebar.hardware', 'Hardware Allocation'), path: '/hardware', icon: Cpu },
        { name: t('sidebar.discordBot', 'Discord Bot'), path: '/tools/discord', icon: DiscordIcon },
        { name: t('sidebar.discordControl', 'Discord Control'), path: '/tools/discord-control', icon: Server },
        { name: t('sidebar.plugins', 'Plugins'), path: '/tools/plugins', icon: Plug },
        { name: t('sidebar.chatTranslator', 'Chat Translator'), path: '/tools/chat-translator', icon: Languages },
        { name: t('sidebar.fileManager', 'File Manager'), path: '/tools/files', icon: Folder },
        { name: t('sidebar.tribeLogs', 'Tribe Logs'), path: '/tools/tribe-logs', icon: ScrollText },
        { name: t('sidebar.upnp', 'UPnP Ports'), path: '/tools/upnp', icon: Wifi },
        { name: t('sidebar.serverOrganization', 'Server Organization'), path: '/tools/organization', icon: Folder },
      ]
    },
    { name: t('sidebar.wiki', 'Knowledge Base'), path: '/wiki', icon: FileText },
    { name: t('sidebar.settings', 'Settings'), path: '/settings', icon: SettingsIcon },
  ];

  const aseNavigation: NavigationItem[] = [
    { name: t('sidebar.dashboard', 'Dashboard'), path: '/ase/dashboard', icon: LayoutDashboard },
    { name: t('sidebar.serverManager', 'Server Manager'), path: '/ase/servers', icon: Server },
    { name: t('sidebar.rconConsole', 'RCON Console'), path: '/ase/rcon', icon: Terminal },
    { name: t('sidebar.scheduler', 'Scheduler'), path: '/ase/scheduler', icon: Clock },
    { name: t('sidebar.modManager', 'Mod Management'), path: '/ase/mods', icon: Puzzle },
    { name: t('sidebar.playerManager', 'Player Management'), path: '/ase/players', icon: Users },
    { name: t('sidebar.configEditor', 'Server Configuration'), path: '/ase/config', icon: FileEdit },
    { name: t('sidebar.clusterManager', 'Cluster Manager'), path: '/ase/clusters', icon: Network },
    { name: t('sidebar.backups', 'Backups'), path: '/ase/backups', icon: Database },
    { name: t('sidebar.logsConsole', 'Diagnostics & Logs'), path: '/ase/logs', icon: ScrollText },
    {
      name: t('sidebar.tools', 'Server Utilities'),
      icon: Wrench,
      children: [
        { name: t('sidebar.aiAssistant', 'AI Assistant'), path: '/ase/tools/ai', icon: Bot },
        { name: t('sidebar.advanced', 'Boot Launch Parameter'), path: '/ase/tools/advanced', icon: Cpu },
        { name: t('sidebar.hardware', 'Hardware Allocation'), path: '/ase/hardware', icon: Cpu },
        { name: t('sidebar.fileManager', 'File Manager'), path: '/ase/files', icon: Folder },
        { name: t('sidebar.discordBot', 'Discord Bot'), path: '/ase/discord', icon: DiscordIcon },
        { name: t('sidebar.profileSync', 'Profile Sync'), path: '/ase/profile-sync', icon: RefreshCw },
        { name: t('sidebar.plugins', 'Plugins Manager'), path: '/ase/tools/plugins', icon: Plug },
        { name: t('sidebar.chatTranslator', 'Chat Translator'), path: '/ase/tools/chat-translator', icon: Languages },
        { name: t('sidebar.tribeLogs', 'Tribe Logs'), path: '/ase/tools/tribe-logs', icon: ScrollText },
        { name: t('sidebar.upnp', 'UPnP Ports'), path: '/ase/tools/upnp', icon: Wifi },
        { name: t('sidebar.serverOrganization', 'Server Organization'), path: '/ase/tools/organization', icon: Folder },
      ]
    },
    { name: t('sidebar.wiki', 'Knowledge Base'), path: '/wiki', icon: FileText },
    { name: t('sidebar.settings', 'ASE Settings'), path: '/ase/settings', icon: SettingsIcon },
  ];

  const asaServers = useServerStore((state) => state.servers);
  const aseServers = useAseServerStore((state) => state.servers);
  const activeModeServers = isASE ? aseServers : asaServers;
  const hasInstalledServers = activeModeServers.length > 0;

  const rawNavigation = isASE ? aseNavigation : asaNavigation;
  const navigation = hasInstalledServers
    ? rawNavigation
    : rawNavigation.filter(item => {
        const p = item.path || '';
        return p === '/servers' || p === '/ase/servers' || p === '/wiki' || p === '/settings' || p === '/ase/settings';
      });

  const handleGameSwitch = (game: 'ASA' | 'ASE') => {
    setActiveGame(game);
    const targetServers = game === 'ASE' ? aseServers : asaServers;
    if (targetServers.length === 0) {
      navigate(game === 'ASE' ? '/ase/servers' : '/servers');
    } else {
      navigate(game === 'ASE' ? '/ase/dashboard' : '/dashboard');
    }
  };

  const runningServers = activeModeServers.filter((s) =>
    ['running', 'online', 'starting', 'updating', 'restarting', 'stopping'].includes(s.status)
  );
  const isAnyServerRunning = runningServers.length > 0;
  const systemStatus = isAnyServerRunning
    ? t('common.online', 'Online')
    : t('common.offline', 'Offline');

  useEffect(() => {
    getVersion().then(setAppVersion).catch(() => setAppVersion(''));
  }, []);

  const toggleSection = (name: string) => {
    setOpenSections(prev =>
      prev.includes(name)
        ? prev.filter(n => n !== name)
        : [...prev, name]
    );
  };

  const filteredNavigation = navigation.map(item => {
    if (!searchQuery) return item;
    const query = searchQuery.toLowerCase();
    if (item.children) {
      const matchesParent = item.name.toLowerCase().includes(query);
      const matchingChildren = item.children.filter(child => child.name.toLowerCase().includes(query));

      if (matchesParent || matchingChildren.length > 0) {
        return {
          ...item,
          children: matchesParent ? item.children : matchingChildren,
          _forceOpen: true
        };
      }
      return null;
    }

    return item.name.toLowerCase().includes(query) ? item : null;
  }).filter(Boolean) as NavigationItem[];

  return (
    <aside
      className={cn(
        'bg-[var(--sidebar-background)] border-r border-[var(--border)] flex flex-col h-full relative z-40 shrink-0 select-none',
        isSidebarCollapsed ? 'w-16' : 'w-64'
      )}
    >
      {/* Brand Header */}
      <div
        className={cn(
          'shrink-0 border-b border-[var(--border)]',
          isSidebarCollapsed ? 'p-3 flex flex-col items-center gap-2' : 'px-4 py-3.5'
        )}
      >
        <div className={cn('flex items-center w-full', isSidebarCollapsed ? 'flex-col justify-center gap-2' : 'justify-between gap-2')}>
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={isASE ? aseLogo : asaLogo}
              alt="ARK Manager"
              className="w-8 h-8 rounded-[8px] object-contain border border-[var(--border)] bg-[var(--surface)] p-1 shrink-0"
            />

            {!isSidebarCollapsed && (
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[var(--text-primary)] leading-tight truncate">
                  ARK Manager
                </div>
                <div className={cn('text-xs leading-none mt-1', engineTokens.accentText)}>
                  {t('sidebar.commandCenter', 'Command center')}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setSidebarCollapsed(!isSidebarCollapsed)}
            className="w-8 h-8 rounded-[8px] bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer flex items-center justify-center shrink-0"
            title={isSidebarCollapsed ? t('sidebar.expand', 'Expand sidebar') : t('sidebar.collapse', 'Collapse sidebar')}
            aria-label={isSidebarCollapsed ? t('sidebar.expand', 'Expand sidebar') : t('sidebar.collapse', 'Collapse sidebar')}
          >
            {isSidebarCollapsed ? <ChevronRight className="w-4 h-4" strokeWidth={1.5} /> : <ChevronLeft className="w-4 h-4" strokeWidth={1.5} />}
          </button>
        </div>
      </div>

      {/* Game Mode Switcher */}
      {showAseMode && (
        <div className={cn('pt-3 shrink-0', isSidebarCollapsed ? 'px-3' : 'px-4')}>
          {isSidebarCollapsed ? (
            <button
              type="button"
              onClick={() => handleGameSwitch(activeGame === 'ASA' ? 'ASE' : 'ASA')}
              className={cn(
                'w-10 h-8 mx-auto rounded-[8px] flex items-center justify-center text-xs font-mono font-medium border transition-colors duration-150 cursor-pointer',
                isASE
                  ? 'bg-amber-500/12 border-amber-500/30 text-amber-600 dark:text-amber-400'
                  : 'bg-sky-500/12 border-sky-500/30 text-sky-600 dark:text-sky-400'
              )}
              title={t('sidebar.switchGame', { defaultValue: 'Switch to {{game}}', game: activeGame === 'ASA' ? 'ASE' : 'ASA' })}
            >
              {activeGame}
            </button>
          ) : (
            <div className="flex p-1 bg-[var(--bg-primary)] border border-[var(--border)] rounded-[10px]">
              {(['ASA', 'ASE'] as const).map((game) => {
                const isActive = activeGame === game;
                return (
                  <button
                    type="button"
                    key={game}
                    onClick={() => handleGameSwitch(game)}
                    className={cn(
                      'flex-1 h-7 rounded-[6px] text-xs font-mono font-medium transition-colors duration-150 cursor-pointer flex items-center justify-center border',
                      isActive
                        ? game === 'ASE'
                          ? 'bg-amber-500/14 border-amber-500/30 text-amber-600 dark:text-amber-400'
                          : 'bg-sky-500/14 border-sky-500/30 text-sky-600 dark:text-sky-400'
                        : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    )}
                  >
                    {game}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Search */}
      {!isSidebarCollapsed && (
        <div className="px-4 pt-3 pb-1 shrink-0">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)] pointer-events-none" strokeWidth={1.5} />
            <input
              type="text"
              placeholder={t('sidebar.search', 'Search')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-9 bg-[var(--bg-primary)] hover:border-[var(--border-hover)] focus:border-[var(--accent)] border border-[var(--border)] rounded-[8px] pl-9 pr-8 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none transition-colors duration-150"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                title={t('sidebar.clearSearch', 'Clear search')}
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Navigation List */}
      <nav
        className={cn(
          'flex-1 py-2 space-y-1 overflow-y-auto custom-scrollbar',
          isSidebarCollapsed ? 'px-2' : 'px-3'
        )}
      >
        {filteredNavigation.map((item) => {
          if (item.children) {
            const isOpen = !isSidebarCollapsed && (item._forceOpen || openSections.includes(item.name));
            const isChildActive = item.children.some(child => location.pathname === child.path);

            return (
              <div key={item.name} className="pt-2 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    if (isSidebarCollapsed) {
                      setSidebarCollapsed(false);
                      if (!openSections.includes(item.name)) {
                        toggleSection(item.name);
                      }
                    } else {
                      toggleSection(item.name);
                    }
                  }}
                  className={cn(
                    'w-full h-9 flex items-center rounded-[8px] transition-colors duration-150 cursor-pointer border border-transparent',
                    isSidebarCollapsed ? 'justify-center px-0' : 'justify-between px-3',
                    isChildActive || isOpen
                      ? 'text-[var(--text-primary)] bg-[var(--surface)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                  )}
                  title={isSidebarCollapsed ? item.name : undefined}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-4 h-4 flex items-center justify-center shrink-0 [&>svg]:w-4 [&>svg]:h-4 [&>svg]:stroke-[1.5]">
                      <item.icon className={isChildActive || isOpen ? engineTokens.accentText : 'text-[var(--text-muted)]'} />
                    </span>
                    {!isSidebarCollapsed && (
                      <span className="text-[13px] font-medium truncate">{item.name}</span>
                    )}
                  </div>
                  {!isSidebarCollapsed && (
                    <ChevronDown
                      className={cn(
                        'w-3.5 h-3.5 text-[var(--text-muted)] transition-transform duration-150 shrink-0',
                        isOpen && 'rotate-180'
                      )}
                      strokeWidth={1.5}
                    />
                  )}
                </button>

                {isOpen && !isSidebarCollapsed && (
                  <div className="pl-3 space-y-0.5 ml-3 border-l border-[var(--border)]">
                    {item.children.map(child => {
                      const isActive = location.pathname === child.path;
                      return (
                        <Link
                          key={child.path}
                          to={child.path}
                          className={cn(
                            'flex items-center gap-2.5 h-8 px-2.5 rounded-[6px] transition-colors duration-150 relative text-[13px]',
                            isActive
                              ? 'bg-[var(--surface-hover)] text-[var(--text-primary)] font-medium'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface)]'
                          )}
                        >
                          {isActive && (
                            <span className={cn('absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r', engineTokens.accentBg)} aria-hidden="true" />
                          )}
                          <span className="w-4 h-4 flex items-center justify-center shrink-0 [&>svg]:w-4 [&>svg]:h-4 [&>svg]:stroke-[1.5]">
                            <child.icon className={isActive ? engineTokens.accentText : 'text-[var(--text-muted)]'} />
                          </span>
                          <span className="truncate">{child.name}</span>
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          }

          const isActive = location.pathname === item.path;
          return (
            <Link
              key={item.path}
              to={item.path || '#'}
              className={cn(
                'flex items-center h-9 rounded-[8px] transition-colors duration-150 relative text-[13px]',
                isSidebarCollapsed ? 'justify-center px-0' : 'gap-2.5 px-3',
                isActive
                  ? 'bg-[var(--surface)] text-[var(--text-primary)] font-medium border border-[var(--border)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface)] border border-transparent'
              )}
              title={isSidebarCollapsed ? item.name : undefined}
            >
              {isActive && !isSidebarCollapsed && (
                <span className={cn('absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r', engineTokens.accentBg)} aria-hidden="true" />
              )}

              <span className="w-4 h-4 flex items-center justify-center shrink-0 [&>svg]:w-4 [&>svg]:h-4 [&>svg]:stroke-[1.5]">
                <item.icon className={isActive ? engineTokens.accentText : 'text-[var(--text-muted)]'} />
              </span>

              {!isSidebarCollapsed && (
                <span className="truncate">{item.name}</span>
              )}
            </Link>
          );
        })}
      </nav>

      {/* Footer Status Card */}
      <div className={cn('border-t border-[var(--border)] shrink-0', isSidebarCollapsed ? 'p-3' : 'p-4')}>
        {isSidebarCollapsed ? (
          <div className="flex flex-col items-center justify-center gap-2">
            <div
              className={cn(
                'w-2 h-2 rounded-full',
                isAnyServerRunning
                  ? 'bg-[#4cc38a]'
                  : 'bg-[var(--text-muted)]'
              )}
              title={`${t('sidebar.systemStatus', 'System status')}: ${systemStatus}`}
            />
            {appVersion && (
              <span className="text-xs font-mono tabular-nums text-[var(--text-muted)] select-none">
                v{appVersion.split('.')[0]}
              </span>
            )}
          </div>
        ) : (
          <div className="rounded-xl p-3 bg-[var(--surface)] border border-[var(--border)] space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                {t('sidebar.systemStatus', 'System status')}
              </span>
              <span
                className={cn(
                  'text-xs font-medium inline-flex items-center gap-1.5',
                  isAnyServerRunning ? 'text-emerald-600 dark:text-[#4cc38a]' : 'text-[var(--text-muted)]'
                )}
              >
                <span
                  className={cn(
                    'w-1.5 h-1.5 rounded-full',
                    isAnyServerRunning ? 'bg-emerald-500' : 'bg-[var(--text-muted)]'
                  )}
                />
                {systemStatus}
              </span>
            </div>

            <div className="pt-2 border-t border-[var(--border)] flex items-center justify-between gap-2">
              <span className="text-xs text-[var(--text-secondary)] truncate">{t('sidebar.showEvolved', 'Show Evolved (ASE)')}</span>
              <button
                type="button"
                onClick={() => {
                  const newVal = !showAseMode;
                  setShowAseMode(newVal);
                  if (!newVal && activeGame === 'ASE') {
                    handleGameSwitch('ASA');
                  }
                }}
                className={cn(
                  'relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border transition-colors duration-150 focus:outline-none',
                  showAseMode
                    ? isASE
                      ? 'bg-amber-500 border-amber-400/50'
                      : 'bg-sky-500 border-sky-400/50'
                    : 'bg-[var(--bg-deep)] border-[var(--border-hover)]'
                )}
                role="switch"
                aria-checked={showAseMode}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'pointer-events-none inline-block h-4 w-4 m-px rounded-full bg-white transition-transform duration-150',
                    showAseMode ? 'translate-x-4' : 'translate-x-0'
                  )}
                />
              </button>
            </div>

            <div className="pt-2 border-t border-[var(--border)] text-xs text-[var(--text-muted)] flex items-center justify-between">
              <span className="font-mono tabular-nums">
                {appVersion ? `v${appVersion.replace('-0', '-beta')}` : ''}
              </span>
              <span className="flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
                <span className={cn('w-1.5 h-1.5 rounded-full', engineTokens.dot)} />
                {isASE ? 'ASE Manager' : 'ASA Manager'}
              </span>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
