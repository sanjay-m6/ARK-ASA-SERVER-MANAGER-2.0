import { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Globe, Languages, Plus, Settings, Users,
  RefreshCw, Search, ShieldAlert, BarChart2, MessageSquare, AlertCircle
} from 'lucide-react';
import { useChatTranslatorStore } from '../../stores/chatTranslatorStore';
import { TranslatorConfig } from '../../types/chat_translator.types';
import { getAllServers } from '../../utils/tauri';
import { getAseServers } from '../../ase/utils/aseCommands';
import { useServerStore } from '../../stores/serverStore';
import { useAseServerStore } from '../../ase/stores/aseServerStore';
import { useGameStore } from '../../stores/gameStore';
import toast from 'react-hot-toast';
import { cn } from '../../utils/helpers';
import { getEngineTheme } from '../../utils/gameTheme';
import PageHeader from '../../components/ui/PageHeader';
import StatTile from '../../components/ui/StatTile';
import FilterTabs from '../../components/ui/FilterTabs';
import ConfirmDialog from '../../components/ui/ConfirmDialog';

interface TranslatorServerOption {
  id: number;
  name: string;
  serverType: 'ASA' | 'ASE';
}

const SUPPORTED_LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'tr', name: 'Turkish (Türkçe)' },
  { code: 'de', name: 'German (Deutsch)' },
  { code: 'fr', name: 'French (Français)' },
  { code: 'es', name: 'Spanish (Español)' },
  { code: 'ru', name: 'Russian (Русский)' },
  { code: 'zh', name: 'Chinese (中文)' },
  { code: 'pt', name: 'Portuguese (Português)' },
  { code: 'it', name: 'Italian (Italiano)' },
  { code: 'pl', name: 'Polish (Polski)' },
  { code: 'ja', name: 'Japanese (日本語)' },
  { code: 'ko', name: 'Korean (한국어)' },
  { code: 'km', name: 'Khmer (ភាសាខ្មែរ)' }
];

export default function ChatTranslator() {
  const { t } = useTranslation();
  const location = useLocation();
  const { activeGame } = useGameStore();
  const isASE = activeGame === 'ASE' || location.pathname.startsWith('/ase');
  const { activeServer: activeAsaServer } = useServerStore();
  const { activeServer: activeAseServer } = useAseServerStore();
  const activeServer = isASE ? activeAseServer : activeAsaServer;
  const [servers, setServers] = useState<TranslatorServerOption[]>([]);
  const [selectedServerId, setSelectedServerId] = useState<number | null>(() => activeServer?.id || null);
  const [activeTab, setActiveTab] = useState<'overview' | 'settings' | 'players'>('overview');

  useEffect(() => {
    if (activeServer) {
      setSelectedServerId(activeServer.id);
    }
  }, [activeServer]);

  // Search / modal state
  const [searchQuery, setSearchQuery] = useState('');
  const [isPrefModalOpen, setIsPrefModalOpen] = useState(false);
  const [editingPref, setEditingPref] = useState<{
    steamId: string;
    playerName: string;
    selectedLanguage: string;
  } | null>(null);
  const [confirmAction, setConfirmAction] = useState<
    | { type: 'uninstall' }
    | { type: 'resetStats' }
    | { type: 'deletePref'; steamId: string }
    | null
  >(null);

  const {
    config,
    playerPrefs,
    stats,
    isLoading,
    fetchConfig,
    saveConfig,
    fetchPlayerPrefs,
    savePlayerPref,
    deletePlayerPref,
    fetchStats,
    resetStats,
    installPlugin,
    uninstallPlugin,
  } = useChatTranslatorStore();

  const selectedServer = servers.find((s) => s.id === selectedServerId);

  // Load servers list on mount or game mode switch
  useEffect(() => {
    let cancelled = false;
    const loader = isASE
      ? getAseServers().then((list) =>
          list.map((s) => ({ id: s.id, name: s.name, serverType: 'ASE' as const }))
        )
      : getAllServers().then((list) =>
          list.map((s) => ({ id: s.id, name: s.name, serverType: (s.serverType || 'ASA') as 'ASA' | 'ASE' }))
        );

    loader
      .then((s) => {
        if (cancelled) return;
        setServers(s);
        if (s.length > 0) {
          setSelectedServerId((prev) => (prev && s.some((item) => item.id === prev) ? prev : s[0].id));
        } else {
          setSelectedServerId(null);
        }
      })
      .catch((err) => console.error('Failed to load servers:', err));

    return () => {
      cancelled = true;
    };
  }, [isASE]);

  // Fetch all configuration, statistics, and preferences for selected server
  const loadServerData = async () => {
    if (!selectedServerId || !selectedServer) return;
    const type = selectedServer.serverType;
    await fetchConfig(selectedServerId, type);
    await fetchStats(selectedServerId, type);
    await fetchPlayerPrefs(selectedServerId, type);
  };

  useEffect(() => {
    if (selectedServerId && selectedServer) {
      loadServerData();
    }
  }, [selectedServerId, selectedServer]);

  // Plugin Installation Hooks
  const handleInstall = async () => {
    if (!selectedServerId || !selectedServer) return;
    try {
      await installPlugin(selectedServerId, selectedServer.serverType);
      toast.success(t('translator.installSuccess', 'Chat Translator plugin installed successfully'));
      loadServerData();
    } catch (err) {
      toast.error(`${t('translator.installError', 'Failed to install plugin')}: ${err}`);
    }
  };

  const executeUninstall = async () => {
    if (!selectedServerId || !selectedServer) return;
    try {
      await uninstallPlugin(selectedServerId, selectedServer.serverType);
      toast.success(t('translator.uninstallSuccess', 'Chat Translator plugin uninstalled.'));
      loadServerData();
    } catch (err) {
      toast.error(`${t('translator.uninstallError', 'Failed to uninstall plugin')}: ${err}`);
    } finally {
      setConfirmAction(null);
    }
  };

  // Config Update Hooks
  const handleSaveConfig = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!config) return;
    try {
      await saveConfig(config);
      toast.success(t('translator.configSaved', 'Translation settings updated successfully'));
    } catch (err) {
      toast.error(`${t('translator.configSaveError', 'Failed to save config')}: ${err}`);
    }
  };

  const updateConfigField = (key: keyof TranslatorConfig, value: any) => {
    if (!config) return;
    useChatTranslatorStore.setState({
      config: { ...config, [key]: value }
    });
  };

  // Preference Handlers
  const handleOpenPrefModal = (pref?: typeof playerPrefs[0]) => {
    if (pref) {
      setEditingPref({
        steamId: pref.steamId,
        playerName: pref.playerName,
        selectedLanguage: pref.selectedLanguage,
      });
    } else {
      setEditingPref({
        steamId: '',
        playerName: '',
        selectedLanguage: 'en',
      });
    }
    setIsPrefModalOpen(true);
  };

  const handleSavePref = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedServerId || !selectedServer || !editingPref) return;
    if (!editingPref.steamId.trim() || !editingPref.playerName.trim()) {
      toast.error(t('translator.fieldsRequired', 'Steam ID and Player Name are required.'));
      return;
    }

    try {
      await savePlayerPref({
        steamId: editingPref.steamId,
        playerName: editingPref.playerName,
        selectedLanguage: editingPref.selectedLanguage,
        serverId: selectedServerId,
        serverType: selectedServer.serverType,
        lastUpdated: new Date().toISOString(),
      });

      toast.success(t('translator.prefSaved', 'Player translation preference updated.'));
      setIsPrefModalOpen(false);
      fetchPlayerPrefs(selectedServerId, selectedServer.serverType);
    } catch (err) {
      toast.error(`${t('translator.prefSaveError', 'Failed to save player preference')}: ${err}`);
    }
  };

  const executeDeletePref = async (steamId: string) => {
    if (!selectedServerId || !selectedServer) return;
    try {
      await deletePlayerPref(steamId, selectedServerId, selectedServer.serverType);
      toast.success(t('translator.prefDeleted', 'Preference removed.'));
      fetchPlayerPrefs(selectedServerId, selectedServer.serverType);
    } catch (err) {
      toast.error(`${t('translator.prefDeleteError', 'Failed to remove preference')}: ${err}`);
    } finally {
      setConfirmAction(null);
    }
  };

  const executeResetStats = async () => {
    if (!selectedServerId || !selectedServer) return;
    try {
      await resetStats(selectedServerId, selectedServer.serverType);
      toast.success(t('translator.statsReset', 'Statistics reset successfully.'));
    } catch (err) {
      toast.error(`${t('translator.statsResetError', 'Failed to reset statistics')}: ${err}`);
    } finally {
      setConfirmAction(null);
    }
  };

  // Filter player mappings
  const filteredPrefs = playerPrefs.filter(
    (p) =>
      p.playerName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.steamId.includes(searchQuery)
  );

  const getLanguageName = (code: string) => {
    const lang = SUPPORTED_LANGUAGES.find((l) => l.code === code);
    return lang ? t(`translator.languages.${lang.code}`, lang.name) : code;
  };

  const cacheRate = stats && stats.totalRequests > 0 
    ? Math.round((stats.cacheHits / stats.totalRequests) * 100) 
    : 0;

  const engine = isASE ? 'ASE' : 'ASA';
  const theme = getEngineTheme(engine);

  return (
    <div className="space-y-6 pb-10">
      <PageHeader
        title={t('translator.title', 'Chat Translator')}
        subtitle={t('translator.subtitle', 'Auto-translate in-game server chat dynamically across players in different languages')}
        icon={Languages}
        engine={engine}
        actions={
          <div className="flex items-center gap-2.5 flex-wrap">
            {servers.length > 1 && (
              <select
                value={selectedServerId ?? ''}
                onChange={(e) => setSelectedServerId(Number(e.target.value))}
                className="h-9 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg px-3 text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)]"
              >
                {servers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
            <button
              onClick={loadServerData}
              disabled={isLoading}
              className={cn(
                'flex items-center gap-2 h-9 px-3.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-50 cursor-pointer',
                theme.primaryButton
              )}
            >
              <RefreshCw className={cn('w-4 h-4', isLoading && 'animate-spin')} strokeWidth={1.5} />
              <span>{t('common.refresh', 'Refresh')}</span>
            </button>
          </div>
        }
      />

      {/* Main UI Panel */}
      {!selectedServerId ? (
        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-12 text-center text-sm text-[var(--text-secondary)]">
          {t('translator.noServers', 'Please select a server to manage.')}
        </div>
      ) : !config ? (
        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-12 text-center space-y-5">
          <div className={cn('w-12 h-12 rounded-xl border flex items-center justify-center mx-auto', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
            <ShieldAlert className="w-6 h-6" strokeWidth={1.5} />
          </div>
          <div className="max-w-md mx-auto space-y-2">
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">
              {t('translator.pluginNotInstalled', 'Translator Plugin Not Installed')}
            </h2>
            <p className="text-sm text-[var(--text-secondary)]">
              {t(
                'translator.pluginDescription',
                'Enable play-to-translate chat mechanics on your server. This hooks directly into game server chat, translating posts into preferred player targets using DeepL/Google API.'
              )}
            </p>
          </div>
          <button
            onClick={handleInstall}
            className={cn('h-10 px-5 rounded-lg text-sm font-medium transition-colors cursor-pointer', theme.primaryButton)}
          >
            {t('translator.installPlugin', 'Install Chat Translator')}
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Stat Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            <StatTile
              label={t('translator.totalTrans', 'Total Characters Translated')}
              value={stats?.totalCharsTranslated || 0}
              tone={isASE ? 'ase' : 'asa'}
            />
            <StatTile
              label={t('translator.apiProvider', 'Translation API')}
              value={config.translationApi}
              tone="neutral"
            />
            <StatTile
              label={t('translator.prefCount', 'Player Preferences')}
              value={playerPrefs.length}
              tone="neutral"
            />
            <StatTile
              label={t('translator.cacheHits', 'Cache Saving Efficiency')}
              value={`${cacheRate}%`}
              tone="positive"
            />
          </div>

          {/* Navigation Tabs */}
          <FilterTabs
            engine={engine}
            value={activeTab}
            onChange={setActiveTab}
            items={[
              { id: 'overview', label: t('translator.tabOverview', 'Overview'), icon: MessageSquare },
              { id: 'settings', label: t('translator.tabSettings', 'API & Settings'), icon: Settings },
              { id: 'players', label: t('translator.tabPlayers', 'Player Language Prefs'), icon: Users, count: playerPrefs.length },
            ]}
          />

          {/* Tab Contents */}
          {activeTab === 'overview' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              {/* Instructions Info Card */}
              <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 lg:col-span-2 space-y-4">
                <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2 border-b border-[var(--border)] pb-3">
                  <MessageSquare className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                  <span>{t('translator.inGameTitle', 'In-Game Usage & Player Commands')}</span>
                </h3>
                <p className="text-[var(--text-secondary)] text-sm">
                  {t('translator.usageInstructions', 'Once installed and enabled, the Chat Translator plugin automatically translates chat messages between survivors in real-time. Players can configure their own settings using custom chat commands:')}
                </p>

                <div className="space-y-3 pt-1">
                  <div className="flex gap-3.5 p-3.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl">
                    <span className={cn('font-mono font-medium px-2.5 py-1 rounded text-xs h-fit border', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                      /lang &lt;code&gt;
                    </span>
                    <div>
                      <p className="text-sm font-medium text-[var(--text-primary)]">{t('translator.cmdLang', 'Set Preferred Language')}</p>
                      <p className="text-xs text-[var(--text-secondary)] mt-1">
                        {t('translator.cmdLangDesc', 'Changes the target language for all incoming translations. E.g. /lang tr sets the player target language to Turkish.')}
                      </p>
                    </div>
                  </div>

                  <div className="flex gap-3.5 p-3.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl">
                    <span className={cn('font-mono font-medium px-2.5 py-1 rounded text-xs h-fit border', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                      /translate &lt;on/off&gt;
                    </span>
                    <div>
                      <p className="text-sm font-medium text-[var(--text-primary)]">{t('translator.cmdTrans', 'Toggle Translations')}</p>
                      <p className="text-xs text-[var(--text-secondary)] mt-1">
                        {t('translator.cmdTransDesc', 'Enables or disables auto-translation for the player. E.g., /translate off will stop translating posts.')}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-[var(--border)] flex justify-between items-center text-xs text-[var(--text-muted)]">
                  <span className="font-mono">{t('translator.pluginVersion', { version: '1.0.0', defaultValue: 'Plugin Version: {{version}}' })}</span>
                  <button
                    onClick={() => setConfirmAction({ type: 'uninstall' })}
                    className="text-rose-600 dark:text-[#e5484d] hover:underline font-medium cursor-pointer"
                  >
                    {t('translator.uninstallPluginBtn', 'Uninstall Chat Translator')}
                  </button>
                </div>
              </div>

              {/* Cache hits details */}
              <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-4 flex flex-col justify-between">
                <div>
                  <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2 border-b border-[var(--border)] pb-3">
                    <BarChart2 className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                    <span>{t('translator.cacheDetails', 'Cache Stats')}</span>
                  </h3>

                  <div className="space-y-3 pt-3 text-sm">
                    <div className="flex justify-between">
                      <span className="text-[var(--text-secondary)]">{t('translator.totalRequests', 'Total API Requests')}</span>
                      <span className="text-[var(--text-primary)] font-mono tabular-nums font-medium">{stats?.totalRequests || 0}</span>
                    </div>

                    <div className="flex justify-between">
                      <span className="text-[var(--text-secondary)]">{t('translator.totalSaved', 'Cached / Saved Requests')}</span>
                      <span className="text-emerald-600 dark:text-[#4cc38a] font-mono tabular-nums font-medium">{stats?.cacheHits || 0}</span>
                    </div>

                    <div className="flex justify-between">
                      <span className="text-[var(--text-secondary)]">{t('translator.activeCache', 'Active Cache Rate')}</span>
                      <span className="text-[var(--text-primary)] font-mono tabular-nums font-medium">{cacheRate}%</span>
                    </div>

                    <div className="p-3 bg-emerald-500/8 border border-emerald-500/20 rounded-xl flex gap-2">
                      <AlertCircle className="w-4 h-4 text-emerald-600 dark:text-[#4cc38a] shrink-0 mt-0.5" strokeWidth={1.5} />
                      <p className="text-xs text-[var(--text-secondary)] leading-normal">
                        {t('translator.cacheNotice', 'Caching translations saves API lookup characters, significantly reducing billing costs if you use commercial translation endpoints (like DeepL Pro).')}
                      </p>
                    </div>
                  </div>
                </div>

                <button
                  onClick={() => setConfirmAction({ type: 'resetStats' })}
                  className="w-full h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-medium rounded-lg transition-colors cursor-pointer"
                >
                  {t('translator.resetStatsBtn', 'Reset Usage Counters')}
                </button>
              </div>
            </div>
          )}

          {activeTab === 'settings' && (
            <form onSubmit={handleSaveConfig} className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-5">
              <div className="flex items-center justify-between border-b border-[var(--border)] pb-4">
                <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                  <Settings className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
                  <span>{t('translator.settingsSetup', 'API Configurations & Translation Prefs')}</span>
                </h3>
                <button
                  type="submit"
                  className={cn('h-9 px-4 rounded-lg text-xs font-medium transition-colors cursor-pointer', theme.primaryButton)}
                >
                  {t('common.save', 'Save Configuration')}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* General Setup */}
                <div className="space-y-4">
                  <h4 className="text-xs font-semibold text-[var(--text-muted)]">
                    {t('translator.generalSettings', 'General Config')}
                  </h4>

                  <div className="flex items-center justify-between p-4 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl">
                    <div>
                      <p className="text-sm font-medium text-[var(--text-primary)]">{t('translator.enablePlugin', 'Enable Translation Service')}</p>
                      <p className="text-xs text-[var(--text-secondary)]">{t('translator.enablePluginDesc', 'Activate auto-translation hooks in chat')}</p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={config.enabled}
                        onChange={(e) => updateConfigField('enabled', e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className={cn('w-10 h-6 bg-[var(--surface-active)] border border-[var(--border)] rounded-full peer peer-checked:after:translate-x-full after:content-[\'\'] after:absolute after:top-[3px] after:left-[3px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform', isASE ? 'peer-checked:bg-amber-500' : 'peer-checked:bg-sky-500')} />
                    </label>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[var(--text-secondary)] block">{t('translator.defaultLang', 'Default Translation Target')}</label>
                    <select
                      value={config.defaultLanguage}
                      onChange={(e) => updateConfigField('defaultLanguage', e.target.value)}
                      className="w-full h-10 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] text-sm"
                    >
                      {SUPPORTED_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {t(`translator.languages.${l.code}`, l.name)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center justify-between p-4 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl">
                    <div>
                      <p className="text-sm font-medium text-[var(--text-primary)]">{t('translator.transSys', 'Translate Alerts / System')}</p>
                      <p className="text-xs text-[var(--text-secondary)]">{t('translator.transSysDesc', 'Process in-game join/leave alerts and server broadcasts')}</p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={config.translateSystemMessages}
                        onChange={(e) => updateConfigField('translateSystemMessages', e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className={cn('w-10 h-6 bg-[var(--surface-active)] border border-[var(--border)] rounded-full peer peer-checked:after:translate-x-full after:content-[\'\'] after:absolute after:top-[3px] after:left-[3px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform', isASE ? 'peer-checked:bg-amber-500' : 'peer-checked:bg-sky-500')} />
                    </label>
                  </div>

                  <div className="flex items-center justify-between p-4 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl">
                    <div>
                      <p className="text-sm font-medium text-[var(--text-primary)]">{t('translator.enableCache', 'Enable Query Cache')}</p>
                      <p className="text-xs text-[var(--text-secondary)]">{t('translator.enableCacheDesc', 'Avoid re-fetching translation api for repeating chat lines')}</p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={config.cacheTranslations}
                        onChange={(e) => updateConfigField('cacheTranslations', e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className={cn('w-10 h-6 bg-[var(--surface-active)] border border-[var(--border)] rounded-full peer peer-checked:after:translate-x-full after:content-[\'\'] after:absolute after:top-[3px] after:left-[3px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-transform', isASE ? 'peer-checked:bg-amber-500' : 'peer-checked:bg-sky-500')} />
                    </label>
                  </div>
                </div>

                {/* API Setup */}
                <div className="space-y-4">
                  <h4 className="text-xs font-semibold text-[var(--text-muted)]">
                    {t('translator.apiSettings', 'Translation API Provider')}
                  </h4>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[var(--text-secondary)] block">{t('translator.apiProviderLabel', 'Provider API Engine')}</label>
                    <select
                      value={config.translationApi}
                      onChange={(e) => updateConfigField('translationApi', e.target.value)}
                      className="w-full h-10 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] text-sm"
                    >
                      <option value="Google">{t('translator.providers.google', 'Google Translate (Free / Web interface)')}</option>
                      <option value="DeepL">{t('translator.providers.deepl', 'DeepL (Requires Auth Key)')}</option>
                      <option value="LibreTranslate">{t('translator.providers.libre', 'LibreTranslate (Self-Hosted / Open-Source)')}</option>
                    </select>
                  </div>

                  {config.translationApi !== 'Google' && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-[var(--text-secondary)] block">
                        {config.translationApi === 'DeepL' ? t('translator.deeplKey', 'DeepL API Auth Key') : t('translator.libreUrl', 'LibreTranslate URL / Key')}
                      </label>
                      <input
                        type="password"
                        value={config.apiKey || ''}
                        onChange={(e) => updateConfigField('apiKey', e.target.value)}
                        placeholder={t('translator.apiKeyPlaceholder', 'Enter API Endpoint Key...')}
                        className="w-full h-10 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] text-sm"
                      />
                    </div>
                  )}
                </div>
              </div>
            </form>
          )}

          {activeTab === 'players' && (
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-5 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <h3 className="text-base font-semibold text-[var(--text-primary)]">{t('translator.playerLanguages', 'Player Language Overrides')}</h3>
                  <button
                    onClick={() => handleOpenPrefModal()}
                    className={cn('flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer', theme.primaryButton)}
                  >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>{t('translator.addPref', 'Add Override')}</span>
                  </button>
                </div>

                <div className="relative md:w-80">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                  <input
                    type="text"
                    placeholder={t('translator.searchPlayers', 'Search Steam ID or name...')}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full h-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg pl-9 pr-3 text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] text-sm"
                  />
                </div>
              </div>

              {filteredPrefs.length === 0 ? (
                <p className="text-sm text-[var(--text-secondary)] text-center py-8">{t('translator.noMatchingPrefs', 'No player preferences stored.')}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[var(--border)] text-[var(--text-muted)] text-xs font-medium">
                        <th className="pb-3">{t('translator.player', 'Player')}</th>
                        <th className="pb-3">{t('translator.steamId', 'Steam ID')}</th>
                        <th className="pb-3">{t('translator.targetLang', 'Target Language')}</th>
                        <th className="pb-3">{t('translator.lastUpdated', 'Last Updated')}</th>
                        <th className="pb-3 text-center">{t('translator.actions', 'Actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {filteredPrefs.map((pref) => (
                        <tr key={pref.steamId} className="text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]">
                          <td className="py-3 font-medium text-[var(--text-primary)]">{pref.playerName}</td>
                          <td className="py-3 font-mono text-xs">{pref.steamId}</td>
                          <td className="py-3">
                            <span className={cn('inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[6px] border text-xs font-medium', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                              <Languages className="w-3 h-3" strokeWidth={1.5} />
                              <span>{getLanguageName(pref.selectedLanguage)}</span>
                            </span>
                          </td>
                          <td className="py-3 text-xs font-mono tabular-nums text-[var(--text-muted)]">{new Date(pref.lastUpdated).toLocaleString()}</td>
                          <td className="py-3">
                            <div className="flex items-center justify-center gap-2">
                              <button
                                onClick={() => handleOpenPrefModal(pref)}
                                className="h-7 px-2.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-active)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-medium rounded-md transition-colors cursor-pointer"
                              >
                                {t('common.edit', 'Edit')}
                              </button>
                              <button
                                onClick={() => setConfirmAction({ type: 'deletePref', steamId: pref.steamId })}
                                className="h-7 px-2.5 bg-rose-500/12 hover:bg-rose-500/20 border border-rose-500/25 text-rose-600 dark:text-[#e5484d] text-xs font-medium rounded-md transition-colors cursor-pointer"
                              >
                                {t('common.delete', 'Delete')}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Preferences Dialog */}
      {isPrefModalOpen && editingPref && (
        <div className="fixed inset-0 bg-black/65 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleSavePref} className="bg-[var(--surface)] border border-[var(--border-hover)] rounded-2xl p-6 w-full max-w-md space-y-4 shadow-xl">
            <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <Globe className={cn('w-4 h-4', theme.accentText)} strokeWidth={1.5} />
              <span>{t('translator.prefDetails', 'Language Override Mapping')}</span>
            </h3>

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--text-secondary)] block">{t('translator.playerSteamId', 'Player Steam ID')}</label>
                <input
                  type="text"
                  required
                  value={editingPref.steamId}
                  onChange={(e) => setEditingPref({ ...editingPref, steamId: e.target.value })}
                  placeholder="e.g. 76561198000000000"
                  className="w-full h-10 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] text-sm font-mono"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--text-secondary)] block">{t('translator.playerNameLabel', 'Player Name')}</label>
                <input
                  type="text"
                  required
                  value={editingPref.playerName}
                  onChange={(e) => setEditingPref({ ...editingPref, playerName: e.target.value })}
                  placeholder="e.g. Survivor"
                  className="w-full h-10 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] text-sm"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--text-secondary)] block">{t('translator.targetLanguage', 'Preferred Language')}</label>
                <select
                  value={editingPref.selectedLanguage}
                  onChange={(e) => setEditingPref({ ...editingPref, selectedLanguage: e.target.value })}
                  className="w-full h-10 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-hover)] text-sm"
                >
                  {SUPPORTED_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {t(`translator.languages.${l.code}`, l.name)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-[var(--border)] pt-4">
              <button
                type="button"
                onClick={() => setIsPrefModalOpen(false)}
                className="h-9 px-4 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] text-xs font-medium rounded-lg transition-colors cursor-pointer"
              >
                {t('common.cancel', 'Cancel')}
              </button>
              <button
                type="submit"
                className={cn('h-9 px-4 rounded-lg text-xs font-medium transition-colors cursor-pointer', theme.primaryButton)}
              >
                {t('common.save', 'Save Override')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Destructive Action Dialog */}
      <ConfirmDialog
        isOpen={confirmAction !== null}
        onClose={() => setConfirmAction(null)}
        onConfirm={() => {
          if (!confirmAction) return;
          if (confirmAction.type === 'uninstall') executeUninstall();
          else if (confirmAction.type === 'resetStats') executeResetStats();
          else if (confirmAction.type === 'deletePref') executeDeletePref(confirmAction.steamId);
        }}
        title={
          confirmAction?.type === 'uninstall'
            ? t('translator.uninstallPluginBtn', 'Uninstall Chat Translator')
            : confirmAction?.type === 'resetStats'
              ? t('translator.resetStatsBtn', 'Reset Usage Counters')
              : t('common.delete', 'Delete')
        }
        message={
          confirmAction?.type === 'uninstall'
            ? t('translator.confirmUninstall', 'Are you sure you want to uninstall Chat Translator? This will delete local configs.')
            : confirmAction?.type === 'resetStats'
              ? t('translator.confirmResetStats', 'Are you sure you want to reset all translation usage counters?')
              : t('translator.confirmDeletePref', 'Are you sure you want to remove this player preference?')
        }
        variant={confirmAction?.type === 'resetStats' ? 'warning' : 'danger'}
      />
    </div>
  );
}
