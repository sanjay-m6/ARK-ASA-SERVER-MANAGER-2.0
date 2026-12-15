import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
    FileCode2,
    Layers,
    Download,
    Upload,
    X,
    Search,
    Copy,
    Trash2,
    Pencil,
    Server as ServerIcon,
    ShieldAlert,
    Tag,
    FolderCheck,
    Check,
    CheckCircle2,
    ArrowRight,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { Server } from '../../types';
import {
    ArkServerPreset,
    PresetExportOptions,
    PresetImportOptions,
} from '../../types/preset.types';
import {
    exportServerToPreset,
    savePresetToFile,
    loadPresetFromFile,
    parsePresetJson,
    applyPresetToServer,
    BUILT_IN_STARTER_PRESETS,
    getLocalPresets,
    saveLocalPreset,
    updateLocalPreset,
    deleteLocalPreset,
} from '../../services/presetService';
import { cn } from '../../utils/helpers';

const UNSLOP_EASE = [0.22, 1, 0.36, 1] as const;

interface ServerPresetModalProps {
    isOpen: boolean;
    onClose: () => void;
    servers: Server[];
    initialServerId?: number;
    initialTab?: 'library' | 'export' | 'import';
    onCreateServerFromPreset?: (preset: ArkServerPreset) => void;
}

function formatRateTone(value: number): string {
    if (value > 1) return 'text-[var(--accent)]';
    if (value < 1) return 'text-[var(--warning)]';
    return 'text-[var(--text-primary)]';
}

function getErrorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

export const ServerPresetModal: React.FC<ServerPresetModalProps> = ({
    isOpen,
    onClose,
    servers,
    initialServerId,
    initialTab = 'library',
    onCreateServerFromPreset,
}) => {
    const { t } = useTranslation();

    const isBuiltInPreset = useCallback((p: ArkServerPreset) => BUILT_IN_STARTER_PRESETS.some(b => b.id === p.id), []);
    const presetName = useCallback(
        (p: ArkServerPreset) =>
            isBuiltInPreset(p)
                ? t(`serverPresetModal.builtin.${p.id}.name`, { defaultValue: p.name })
                : p.name,
        [isBuiltInPreset, t]
    );
    const presetDescription = useCallback(
        (p: ArkServerPreset) =>
            isBuiltInPreset(p)
                ? t(`serverPresetModal.builtin.${p.id}.description`, { defaultValue: p.description })
                : p.description,
        [isBuiltInPreset, t]
    );

    // Active Tab (tracks user override scoped to current initialTab prop)
    const [tabOverride, setTabOverride] = useState<{
        base: 'library' | 'export' | 'import';
        value: 'library' | 'export' | 'import';
    } | null>(null);
    const activeTab = tabOverride && tabOverride.base === initialTab ? tabOverride.value : initialTab;
    const setActiveTab = useCallback(
        (tab: 'library' | 'export' | 'import') => setTabOverride({ base: initialTab, value: tab }),
        [initialTab]
    );

    // Filter & Search
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedGameFilter, setSelectedGameFilter] = useState<'ALL' | 'ASA' | 'ASE'>('ALL');

    // Local Presets State
    const [customPresets, setCustomPresets] = useState<ArkServerPreset[]>(() => getLocalPresets());

    // Selected preset in library for quick action bar
    const [selectedLibraryPreset, setSelectedLibraryPreset] = useState<ArkServerPreset | null>(null);

    // Edit Custom Preset Dialog State
    const [editingCustomPreset, setEditingCustomPreset] = useState<ArkServerPreset | null>(null);
    const [editCustomName, setEditCustomName] = useState('');
    const [editCustomDesc, setEditCustomDesc] = useState('');

    // Keep local presets synced across storage events
    useEffect(() => {
        const handleStorage = () => {
            setCustomPresets(getLocalPresets());
        };
        window.addEventListener('storage', handleStorage);
        return () => window.removeEventListener('storage', handleStorage);
    }, []);

    // Close on Escape key
    useEffect(() => {
        if (!isOpen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                if (editingCustomPreset) {
                    setEditingCustomPreset(null);
                } else {
                    onClose();
                }
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isOpen, editingCustomPreset, onClose]);

    // =========================================================================
    // EXPORT TAB STATE
    // =========================================================================
    const buildDefaultExportMetadata = useCallback(
        (server?: Server, tags = 'PvE, Boosted') => {
            if (!server) {
                return { name: '', description: '', author: '', tags };
            }
            return {
                name: t('serverPresetModal.defaults.name', { defaultValue: '{{server}} Template', server: server.name }),
                description: t('serverPresetModal.defaults.description', {
                    defaultValue: 'Complete configuration and modpack preset extracted from {{server}} ({{map}}).',
                    server: server.name,
                    map: server.config?.mapName || t('serverPresetModal.defaults.customMap', 'Custom Map'),
                }),
                author: t('serverPresetModal.defaults.author', 'Server Admin'),
                tags,
            };
        },
        [t]
    );

    const [exportServerId, setExportServerId] = useState<number>(() => {
        if (initialServerId && servers.some(s => s.id === initialServerId)) {
            return initialServerId;
        }
        return servers[0]?.id || 0;
    });

    const [exportMetadata, setExportMetadata] = useState(() => {
        const defaultId =
            initialServerId && servers.some(s => s.id === initialServerId) ? initialServerId : (servers[0]?.id || 0);
        const defaultServer = servers.find(srv => srv.id === defaultId);
        return buildDefaultExportMetadata(defaultServer);
    });

    const [exportOptions, setExportOptions] = useState<PresetExportOptions>({
        includeGameUserSettings: true,
        includeGameIni: true,
        includeMods: true,
        includeLaunchArgs: true,
        includeServerSettings: true,
        includePasswords: false,
    });

    const [isExporting, setIsExporting] = useState(false);

    // =========================================================================
    // IMPORT TAB STATE
    // =========================================================================
    const [importedPreset, setImportedPreset] = useState<ArkServerPreset | null>(null);
    const [rawJsonInput, setRawJsonInput] = useState('');
    const [showJsonInput, setShowJsonInput] = useState(false);
    const [importTargetServerId, setImportTargetServerId] = useState<number>(() => {
        if (initialServerId && servers.some(s => s.id === initialServerId)) {
            return initialServerId;
        }
        return servers[0]?.id || 0;
    });

    const [importOptions, setImportOptions] = useState<PresetImportOptions>({
        applyConfigs: true,
        applyMods: true,
        applyServerSettings: true,
        applyLaunchArgs: true,
        createBackupFirst: true,
    });

    const [isApplying, setIsApplying] = useState(false);

    // =========================================================================
    // ALL PRESETS (Built-in + Local Saved)
    // =========================================================================
    const allPresets = useMemo(() => {
        return [...customPresets, ...BUILT_IN_STARTER_PRESETS];
    }, [customPresets]);

    const filteredPresets = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return allPresets.filter(p => {
            const matchesGame = selectedGameFilter === 'ALL' || p.serverType === selectedGameFilter;
            if (!q) return matchesGame;
            const matchesSearch =
                p.name.toLowerCase().includes(q) ||
                presetName(p).toLowerCase().includes(q) ||
                p.description.toLowerCase().includes(q) ||
                presetDescription(p).toLowerCase().includes(q) ||
                p.tags.some(tag => tag.toLowerCase().includes(q));
            return matchesGame && matchesSearch;
        });
    }, [allPresets, selectedGameFilter, searchQuery, presetName, presetDescription]);

    const activeTargetPreset = activeTab === 'library' ? selectedLibraryPreset : importedPreset;
    const matchingTargetServers = useMemo(() => {
        if (!activeTargetPreset) return servers;
        return servers.filter(s => s.serverType === activeTargetPreset.serverType);
    }, [servers, activeTargetPreset]);

    const resolvedTargetServerId = useMemo(() => {
        if (matchingTargetServers.some(s => s.id === importTargetServerId)) {
            return importTargetServerId;
        }
        return matchingTargetServers[0]?.id ?? 0;
    }, [matchingTargetServers, importTargetServerId]);

    // =========================================================================
    // HANDLERS
    // =========================================================================
    const handleDownloadPreset = async () => {
        const sourceServer = servers.find(s => s.id === exportServerId);
        if (!sourceServer) {
            toast.error(t('serverPresetModal.toasts.selectValidServer', 'Please select a valid server to export'));
            return;
        }

        setIsExporting(true);
        try {
            const parsedTags = exportMetadata.tags
                .split(',')
                .map(tag => tag.trim())
                .filter(Boolean);

            const preset = await exportServerToPreset(sourceServer, exportOptions, {
                name: exportMetadata.name,
                description: exportMetadata.description,
                author: exportMetadata.author,
                tags: parsedTags,
            });

            const saved = await savePresetToFile(preset);
            if (saved) {
                toast.success(t('serverPresetModal.toasts.exported', { defaultValue: 'Preset "{{name}}" exported', name: preset.name }));
                saveLocalPreset(preset);
                setCustomPresets(getLocalPresets());
            }
        } catch (err: unknown) {
            toast.error(t('serverPresetModal.toasts.exportFailed', { defaultValue: 'Export failed: {{error}}', error: getErrorMessage(err) }));
        } finally {
            setIsExporting(false);
        }
    };

    const handleCopyPresetJson = async () => {
        const sourceServer = servers.find(s => s.id === exportServerId);
        if (!sourceServer) return;

        setIsExporting(true);
        try {
            const parsedTags = exportMetadata.tags
                .split(',')
                .map(tag => tag.trim())
                .filter(Boolean);

            const preset = await exportServerToPreset(sourceServer, exportOptions, {
                name: exportMetadata.name,
                description: exportMetadata.description,
                author: exportMetadata.author,
                tags: parsedTags,
            });

            await navigator.clipboard.writeText(JSON.stringify(preset, null, 2));
            toast.success(t('serverPresetModal.toasts.jsonCopied', 'Preset JSON copied to clipboard'));
        } catch (err: unknown) {
            toast.error(t('serverPresetModal.toasts.copyFailed', { defaultValue: 'Failed to copy: {{error}}', error: getErrorMessage(err) }));
        } finally {
            setIsExporting(false);
        }
    };

    const handleSaveToLibraryOnly = async () => {
        const sourceServer = servers.find(s => s.id === exportServerId);
        if (!sourceServer) return;

        setIsExporting(true);
        try {
            const parsedTags = exportMetadata.tags
                .split(',')
                .map(tag => tag.trim())
                .filter(Boolean);

            const preset = await exportServerToPreset(sourceServer, exportOptions, {
                name: exportMetadata.name,
                description: exportMetadata.description,
                author: exportMetadata.author,
                tags: parsedTags,
            });

            saveLocalPreset(preset);
            setCustomPresets(getLocalPresets());
            toast.success(t('serverPresetModal.toasts.savedToLibrary', { defaultValue: 'Saved "{{name}}" to local library', name: preset.name }));
            setActiveTab('library');
        } catch (err: unknown) {
            toast.error(t('serverPresetModal.toasts.saveFailed', { defaultValue: 'Save failed: {{error}}', error: getErrorMessage(err) }));
        } finally {
            setIsExporting(false);
        }
    };

    const handleLoadFile = async () => {
        try {
            const loaded = await loadPresetFromFile();
            if (loaded) {
                setImportedPreset(loaded);
                toast.success(t('serverPresetModal.toasts.loaded', { defaultValue: 'Loaded preset: {{name}}', name: loaded.name }));
            }
        } catch (err: unknown) {
            toast.error(err instanceof Error ? err.message : t('serverPresetModal.toasts.parseFailed', 'Failed to parse preset file'));
        }
    };

    const handleParseRawJson = () => {
        try {
            if (!rawJsonInput.trim()) {
                toast.error(t('serverPresetModal.toasts.pasteFirst', 'Paste preset JSON first'));
                return;
            }
            const parsed = parsePresetJson(rawJsonInput);
            setImportedPreset(parsed);
            setShowJsonInput(false);
            toast.success(t('serverPresetModal.toasts.loaded', { defaultValue: 'Loaded preset: {{name}}', name: parsed.name }));
        } catch (err: unknown) {
            toast.error(err instanceof Error ? err.message : t('serverPresetModal.toasts.invalidJson', 'Invalid JSON format'));
        }
    };

    const handleApplyPreset = async (presetToApply: ArkServerPreset, targetId?: number) => {
        const serverId = targetId || resolvedTargetServerId;
        const targetServer = servers.find(s => s.id === serverId);

        if (!targetServer) {
            toast.error(t('serverPresetModal.toasts.selectTarget', 'Select a target server to apply this template'));
            return;
        }

        setIsApplying(true);
        try {
            const result = await applyPresetToServer(targetServer, presetToApply, importOptions);
            toast.success(
                `${t('serverPresetModal.toasts.applied', { defaultValue: 'Template "{{name}}" applied to {{server}}', name: presetName(presetToApply), server: targetServer.name })} ${
                    result.backupCreated ? t('serverPresetModal.toasts.backupSaved', '(Config backup saved)') : ''
                }`
            );
            onClose();
        } catch (err: unknown) {
            toast.error(t('serverPresetModal.toasts.applyFailed', { defaultValue: 'Failed to apply preset: {{error}}', error: getErrorMessage(err) }));
        } finally {
            setIsApplying(false);
        }
    };

    const handleDeleteCustomPreset = (presetId: string, e: React.MouseEvent) => {
        e.stopPropagation();
        if (confirm(t('serverPresetModal.confirmDelete', 'Delete this template from your local library?'))) {
            deleteLocalPreset(presetId);
            setCustomPresets(getLocalPresets());
            if (selectedLibraryPreset?.id === presetId) {
                setSelectedLibraryPreset(null);
            }
            toast.success(t('serverPresetModal.toasts.removed', 'Template removed from library'));
        }
    };

    const handleSaveCustomPresetEdit = () => {
        if (!editingCustomPreset) return;
        if (!editCustomName.trim()) {
            toast.error(t('serverPresetModal.toasts.enterName', 'Enter a template name'));
            return;
        }
        updateLocalPreset(editingCustomPreset.id, {
            name: editCustomName.trim(),
            description: editCustomDesc.trim(),
        });
        setCustomPresets(getLocalPresets());
        if (selectedLibraryPreset?.id === editingCustomPreset.id) {
            setSelectedLibraryPreset({
                ...selectedLibraryPreset,
                name: editCustomName.trim(),
                description: editCustomDesc.trim(),
            });
        }
        setEditingCustomPreset(null);
        toast.success(t('serverPresetModal.toasts.renamed', { defaultValue: 'Template renamed to "{{name}}"', name: editCustomName.trim() }));
    };

    if (!isOpen) return null;

    const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40';
    const inputClass = cn(
        'w-full h-9 px-3 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors duration-150 ease-unslop focus:outline-none focus:border-[var(--accent)]',
        focusRing
    );

    return createPortal(
        <AnimatePresence>
            <div
                className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
                role="dialog"
                aria-modal="true"
                aria-labelledby="server-preset-modal-title"
            >
                {/* Scrim Backdrop */}
                <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.18, ease: UNSLOP_EASE }}
                    onClick={onClose}
                    className="fixed inset-0 bg-black/75"
                />

                {/* Modal Window */}
                <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                    transition={{ duration: 0.18, ease: UNSLOP_EASE }}
                    className="relative w-full max-w-5xl bg-[var(--bg-primary)] border border-[var(--border)] rounded-[16px] shadow-[0_16px_48px_rgba(0,0,0,0.45)] overflow-hidden flex flex-col max-h-[88vh] z-10"
                >
                    {/* Modal Header */}
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between px-6 py-4 border-b border-[var(--border)] bg-[var(--bg-deep)] gap-4">
                        <div className="flex items-center gap-3 min-w-0">
                            <div className="flex items-center justify-center w-9 h-9 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] text-[var(--text-secondary)] shrink-0">
                                <FileCode2 className="w-4 h-4" strokeWidth={1.5} />
                            </div>
                            <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                    <h2
                                        id="server-preset-modal-title"
                                        className="text-base font-medium tracking-tight text-[var(--text-primary)]"
                                    >
                                        {t('serverPresetModal.title', 'Server Templates & Presets')}
                                    </h2>
                                    <span className="font-mono text-xs font-medium px-2 py-0.5 rounded-[6px] bg-[var(--surface)] border border-[var(--border)] text-[var(--text-secondary)]">
                                        .arkpreset
                                    </span>
                                </div>
                                <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-snug">
                                    {t('serverPresetModal.subtitle', 'Package, share, and apply server rates, INI configurations, and modpacks')}
                                </p>
                            </div>
                        </div>

                        {/* Navigation Tabs + Close */}
                        <div className="flex items-center justify-between lg:justify-end gap-2 shrink-0">
                            <div
                                role="tablist"
                                aria-label={t('serverPresetModal.title', 'Server Templates & Presets')}
                                className="flex items-center gap-1 bg-[var(--bg-primary)] p-1 rounded-[10px] border border-[var(--border)]"
                            >
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={activeTab === 'library'}
                                    onClick={() => setActiveTab('library')}
                                    className={cn(
                                        'h-8 px-3 rounded-[6px] text-xs font-medium transition-colors duration-150 ease-unslop flex items-center gap-2 cursor-pointer tabular-nums',
                                        focusRing,
                                        activeTab === 'library'
                                            ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border-hover)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border border-transparent'
                                    )}
                                >
                                    <Layers className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                    <span>{t('serverPresetModal.tabs.library', { defaultValue: 'Library ({{count}})', count: allPresets.length })}</span>
                                </button>

                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={activeTab === 'export'}
                                    onClick={() => setActiveTab('export')}
                                    className={cn(
                                        'h-8 px-3 rounded-[6px] text-xs font-medium transition-colors duration-150 ease-unslop flex items-center gap-2 cursor-pointer',
                                        focusRing,
                                        activeTab === 'export'
                                            ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border-hover)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border border-transparent'
                                    )}
                                >
                                    <Upload className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                    <span>{t('serverPresetModal.tabs.export', 'Export')}</span>
                                </button>

                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={activeTab === 'import'}
                                    onClick={() => setActiveTab('import')}
                                    className={cn(
                                        'h-8 px-3 rounded-[6px] text-xs font-medium transition-colors duration-150 ease-unslop flex items-center gap-2 cursor-pointer',
                                        focusRing,
                                        activeTab === 'import'
                                            ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border-hover)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border border-transparent'
                                    )}
                                >
                                    <Download className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                    <span>{t('serverPresetModal.tabs.import', 'Import & Apply')}</span>
                                    {importedPreset && (
                                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)] shrink-0" />
                                    )}
                                </button>
                            </div>

                            <button
                                type="button"
                                onClick={onClose}
                                className={cn(
                                    'w-9 h-9 flex items-center justify-center rounded-[8px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors duration-150 ease-unslop cursor-pointer shrink-0',
                                    focusRing
                                )}
                                aria-label={t('common.close', 'Close')}
                            >
                                <X className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                        </div>
                    </div>

                    {/* Modal Body */}
                    <div className="p-6 overflow-y-auto flex-1 space-y-6 custom-scrollbar">
                        {/* =======================================================
                            TAB 1: PRESET LIBRARY
                            ======================================================= */}
                        {activeTab === 'library' && (
                            <div className="space-y-4">
                                {/* Search & Filter Bar */}
                                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-[var(--surface)] p-3 rounded-[12px] border border-[var(--border)]">
                                    <div className="relative flex-1">
                                        <Search
                                            className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none"
                                            strokeWidth={1.5}
                                        />
                                        <input
                                            type="text"
                                            value={searchQuery}
                                            onChange={e => setSearchQuery(e.target.value)}
                                            placeholder={t('serverPresetModal.searchPlaceholder', 'Search templates')}
                                            className={cn(inputClass, 'pl-9 pr-9')}
                                        />
                                        {searchQuery && (
                                            <button
                                                type="button"
                                                onClick={() => setSearchQuery('')}
                                                aria-label={t('common.clear', 'Clear search')}
                                                className={cn(
                                                    'absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer transition-colors duration-150 ease-unslop',
                                                    focusRing
                                                )}
                                            >
                                                <X className="w-4 h-4" strokeWidth={1.5} />
                                            </button>
                                        )}
                                    </div>

                                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                                        <span className="text-xs text-[var(--text-muted)] font-normal hidden md:inline">
                                            {t('serverPresetModal.platform', 'Platform')}
                                        </span>
                                        <div className="flex items-center gap-1 bg-[var(--bg-deep)] p-1 rounded-[8px] border border-[var(--border)]">
                                            {(['ALL', 'ASA', 'ASE'] as const).map(type => (
                                                <button
                                                    key={type}
                                                    type="button"
                                                    onClick={() => setSelectedGameFilter(type)}
                                                    className={cn(
                                                        'h-7 px-3 rounded-[4px] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer',
                                                        focusRing,
                                                        selectedGameFilter === type
                                                            ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border-hover)]'
                                                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
                                                    )}
                                                >
                                                    {type === 'ALL' ? t('serverPresetModal.all', 'All') : type}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                </div>

                                {/* Preset Cards Grid */}
                                {filteredPresets.length === 0 ? (
                                    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[12px] p-10 text-center space-y-3">
                                        <p className="text-sm font-medium text-[var(--text-primary)]">
                                            {t('serverPresetModal.emptySearch', 'No matching templates')}
                                        </p>
                                        <p className="text-xs text-[var(--text-secondary)]">
                                            {t('serverPresetModal.emptySearchDesc', 'Try a different search term or switch the platform filter')}
                                        </p>
                                        {(searchQuery || selectedGameFilter !== 'ALL') && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setSearchQuery('');
                                                    setSelectedGameFilter('ALL');
                                                }}
                                                className={cn(
                                                    'h-9 px-4 rounded-[8px] text-xs font-medium bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] transition-colors duration-150 ease-unslop cursor-pointer',
                                                    focusRing
                                                )}
                                            >
                                                {t('serverPresetModal.clearFilters', 'Reset filters')}
                                            </button>
                                        )}
                                    </div>
                                ) : (
                                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                                        {filteredPresets.map(preset => {
                                            const isBuiltIn = isBuiltInPreset(preset);
                                            const r = preset.ratesSummary;
                                            const isSelected = selectedLibraryPreset?.id === preset.id;

                                            return (
                                                <div
                                                    key={preset.id}
                                                    className={cn(
                                                        'rounded-[12px] p-4 flex flex-col justify-between border transition-colors duration-150 ease-unslop',
                                                        isSelected
                                                            ? 'bg-[var(--surface-hover)] border-[var(--accent)]'
                                                            : 'bg-[var(--surface)] border-[var(--border)] hover:border-[var(--border-hover)]'
                                                    )}
                                                >
                                                    <div>
                                                        {/* Card Header */}
                                                        <div className="flex items-start justify-between gap-2 mb-2">
                                                            <div className="flex-1 min-w-0">
                                                                <h3 className="text-sm font-medium text-[var(--text-primary)] truncate">
                                                                    {presetName(preset)}
                                                                </h3>
                                                                <div className="flex items-center gap-2 mt-2 text-xs">
                                                                    <span className="font-mono text-xs px-2 py-0.5 rounded-[4px] bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-secondary)]">
                                                                        {preset.serverType}
                                                                    </span>
                                                                    <span className="text-[var(--text-muted)]">
                                                                        {isBuiltIn
                                                                            ? t('serverPresetModal.official', 'Official')
                                                                            : t('serverPresetModal.custom', 'Custom')}
                                                                    </span>
                                                                </div>
                                                            </div>

                                                            {!isBuiltIn && (
                                                                <div className="flex items-center gap-1 shrink-0">
                                                                    <button
                                                                        type="button"
                                                                        onClick={e => {
                                                                            e.stopPropagation();
                                                                            setEditingCustomPreset(preset);
                                                                            setEditCustomName(preset.name);
                                                                            setEditCustomDesc(preset.description || '');
                                                                        }}
                                                                        className={cn(
                                                                            'w-8 h-8 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-[6px] transition-colors duration-150 ease-unslop cursor-pointer',
                                                                            focusRing
                                                                        )}
                                                                        title={t('serverPresetModal.renameTemplate', 'Rename template')}
                                                                        aria-label={t('serverPresetModal.renameTemplate', 'Rename template')}
                                                                    >
                                                                        <Pencil className="w-4 h-4" strokeWidth={1.5} />
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={e => handleDeleteCustomPreset(preset.id, e)}
                                                                        className={cn(
                                                                            'w-8 h-8 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--surface-hover)] rounded-[6px] transition-colors duration-150 ease-unslop cursor-pointer',
                                                                            focusRing
                                                                        )}
                                                                        title={t('serverPresetModal.deleteCustom', 'Delete custom preset')}
                                                                        aria-label={t('serverPresetModal.deleteCustom', 'Delete custom preset')}
                                                                    >
                                                                        <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                                                                    </button>
                                                                </div>
                                                            )}
                                                        </div>

                                                        <p className="text-xs text-[var(--text-secondary)] line-clamp-2 leading-5 min-h-[40px] mb-4">
                                                            {presetDescription(preset)}
                                                        </p>

                                                        {/* Telemetry Rate Strip (Signature Moment) */}
                                                        {r && (
                                                            <div className="grid grid-cols-4 divide-x divide-[var(--border)] bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] mb-3">
                                                                <div className="py-2 px-1 text-center">
                                                                    <span className="text-xs text-[var(--text-muted)] block leading-4">XP</span>
                                                                    <span className={cn('text-xs font-mono font-medium tabular-nums block mt-0.5', formatRateTone(r.xpMultiplier))}>
                                                                        {r.xpMultiplier}x
                                                                    </span>
                                                                </div>
                                                                <div className="py-2 px-1 text-center">
                                                                    <span className="text-xs text-[var(--text-muted)] block leading-4">
                                                                        {t('serverPresetModal.rates.tame', 'Tame')}
                                                                    </span>
                                                                    <span className={cn('text-xs font-mono font-medium tabular-nums block mt-0.5', formatRateTone(r.tamingSpeedMultiplier))}>
                                                                        {r.tamingSpeedMultiplier}x
                                                                    </span>
                                                                </div>
                                                                <div className="py-2 px-1 text-center">
                                                                    <span className="text-xs text-[var(--text-muted)] block leading-4">
                                                                        {t('serverPresetModal.rates.harvest', 'Harvest')}
                                                                    </span>
                                                                    <span className={cn('text-xs font-mono font-medium tabular-nums block mt-0.5', formatRateTone(r.harvestAmountMultiplier))}>
                                                                        {r.harvestAmountMultiplier}x
                                                                    </span>
                                                                </div>
                                                                <div className="py-2 px-1 text-center">
                                                                    <span className="text-xs text-[var(--text-muted)] block leading-4">
                                                                        {t('serverPresetModal.rates.mature', 'Mature')}
                                                                    </span>
                                                                    <span className={cn('text-xs font-mono font-medium tabular-nums block mt-0.5', formatRateTone(r.babyMatureSpeedMultiplier))}>
                                                                        {r.babyMatureSpeedMultiplier}x
                                                                    </span>
                                                                </div>
                                                            </div>
                                                        )}

                                                        {/* Meta Row */}
                                                        <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)] mb-3 tabular-nums">
                                                            <span className="truncate">
                                                                {t('serverPresetModal.byAuthor', { defaultValue: 'By {{author}}', author: preset.author })}
                                                            </span>
                                                            <span className="font-mono shrink-0">
                                                                {preset.mods.length > 0
                                                                    ? t('serverPresetModal.modsCount', { defaultValue: '{{count}} Mods', count: preset.mods.length })
                                                                    : t('serverPresetModal.vanilla', 'Vanilla')}
                                                            </span>
                                                        </div>
                                                    </div>

                                                    {/* Card Actions */}
                                                    <div className="flex items-center gap-2 pt-3 border-t border-[var(--border)]">
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setSelectedLibraryPreset(preset);
                                                                setImportedPreset(preset);
                                                            }}
                                                            className={cn(
                                                                'flex-1 h-9 px-3 text-xs font-medium rounded-[8px] flex items-center justify-center gap-2 transition-[background-color,border-color,color] duration-150 ease-unslop cursor-pointer',
                                                                focusRing,
                                                                isSelected
                                                                    ? 'bg-[var(--button-primary)] text-[var(--button-primary-text)] border border-transparent'
                                                                    : 'bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] hover:border-[var(--border-hover)]'
                                                            )}
                                                        >
                                                            {isSelected && <Check className="w-4 h-4 shrink-0" strokeWidth={1.5} />}
                                                            <span>
                                                                {isSelected
                                                                    ? t('serverPresetModal.selected', 'Selected')
                                                                    : t('serverPresetModal.selectTemplate', 'Select Template')}
                                                            </span>
                                                        </button>

                                                        <button
                                                            type="button"
                                                            onClick={() => savePresetToFile(preset)}
                                                            className={cn(
                                                                'w-9 h-9 flex items-center justify-center bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] transition-[background-color,border-color,color] duration-150 ease-unslop cursor-pointer shrink-0',
                                                                focusRing
                                                            )}
                                                            title={t('serverPresetModal.exportFile', 'Export .arkpreset file')}
                                                            aria-label={t('serverPresetModal.exportFile', 'Export .arkpreset file')}
                                                        >
                                                            <Download className="w-4 h-4" strokeWidth={1.5} />
                                                        </button>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}

                                {/* Quick Action Bar when a template is selected */}
                                {selectedLibraryPreset && (
                                    <motion.div
                                        initial={{ opacity: 0, y: 8 }}
                                        animate={{ opacity: 1, y: 0 }}
                                        transition={{ duration: 0.18, ease: UNSLOP_EASE }}
                                        className="sticky bottom-0 bg-[var(--bg-deep)] border border-[var(--accent)]/40 rounded-[12px] p-4 shadow-[var(--shadow)] flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 mt-4"
                                    >
                                        <div className="min-w-0">
                                            <div className="text-xs font-medium text-[var(--text-primary)] flex items-center gap-2 flex-wrap">
                                                <span>
                                                    {t('serverPresetModal.readyToApply', {
                                                        defaultValue: 'Ready to Apply: {{name}}',
                                                        name: presetName(selectedLibraryPreset),
                                                    })}
                                                </span>
                                                <span className="font-mono text-xs px-2 py-0.5 rounded-[4px] bg-[var(--surface)] border border-[var(--border)] text-[var(--text-secondary)]">
                                                    {selectedLibraryPreset.serverType}
                                                </span>
                                            </div>
                                            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                                {t('serverPresetModal.readyToApplyDesc', 'Apply INIs and rules to an existing server, or create a new instance')}
                                            </p>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
                                            {matchingTargetServers.length > 0 && (
                                                <select
                                                    value={resolvedTargetServerId}
                                                    onChange={e => setImportTargetServerId(Number(e.target.value))}
                                                    className={cn(
                                                        'h-9 px-3 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] cursor-pointer max-w-[220px]',
                                                        focusRing
                                                    )}
                                                >
                                                    {matchingTargetServers.map(s => (
                                                        <option key={s.id} value={s.id}>
                                                            {s.name} ({s.status})
                                                        </option>
                                                    ))}
                                                </select>
                                            )}

                                            <button
                                                type="button"
                                                onClick={() => handleApplyPreset(selectedLibraryPreset, resolvedTargetServerId)}
                                                disabled={isApplying || matchingTargetServers.length === 0}
                                                className={cn(
                                                    'h-9 px-4 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] font-medium text-xs rounded-[8px] transition-[background-color,opacity] duration-150 ease-unslop disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2',
                                                    focusRing
                                                )}
                                            >
                                                <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                                <span>
                                                    {isApplying
                                                        ? t('serverPresetModal.applying', 'Applying...')
                                                        : t('serverPresetModal.applyToServer', 'Apply to Server')}
                                                </span>
                                            </button>

                                            {onCreateServerFromPreset && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        onCreateServerFromPreset(selectedLibraryPreset);
                                                        onClose();
                                                    }}
                                                    className={cn(
                                                        'h-9 px-3 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] font-medium text-xs rounded-[8px] transition-[background-color,border-color] duration-150 ease-unslop cursor-pointer flex items-center gap-2',
                                                        focusRing
                                                    )}
                                                >
                                                    <span>{t('serverPresetModal.newServer', 'New Server')}</span>
                                                    <ArrowRight className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                                </button>
                                            )}

                                            <button
                                                type="button"
                                                onClick={() => setActiveTab('import')}
                                                className={cn(
                                                    'h-9 px-3 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 ease-unslop cursor-pointer rounded-[8px]',
                                                    focusRing
                                                )}
                                            >
                                                {t('serverPresetModal.customizeOptions', 'Customize options')}
                                            </button>
                                        </div>
                                    </motion.div>
                                )}
                            </div>
                        )}

                        {/* =======================================================
                            TAB 2: EXPORT SERVER TEMPLATE
                            ======================================================= */}
                        {activeTab === 'export' && (
                            <div className="space-y-6">
                                {/* Server Picker */}
                                <div className="space-y-2">
                                    <label className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-2">
                                        <ServerIcon className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                        <span>{t('serverPresetModal.selectSource', 'Source server')}</span>
                                    </label>
                                    <select
                                        value={exportServerId}
                                        onChange={e => {
                                            const nextId = Number(e.target.value);
                                            setExportServerId(nextId);
                                            const nextServer = servers.find(srv => srv.id === nextId);
                                            if (nextServer) {
                                                setExportMetadata(prev => buildDefaultExportMetadata(nextServer, prev.tags));
                                            }
                                        }}
                                        className={cn(inputClass, 'cursor-pointer')}
                                    >
                                        {servers.map(s => (
                                            <option key={s.id} value={s.id}>
                                                {t('serverPresetModal.serverOption', {
                                                    defaultValue: '{{name}} ({{type}}) — Map: {{map}} [Status: {{status}}]',
                                                    name: s.name,
                                                    type: s.serverType,
                                                    map: s.config?.mapName || t('serverPresetModal.defaultMap', 'Default'),
                                                    status: s.status,
                                                })}
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                {/* Metadata Inputs Grid */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[var(--surface)] p-4 rounded-[12px] border border-[var(--border)]">
                                    <div className="space-y-2">
                                        <label className="text-xs font-medium text-[var(--text-secondary)] block">
                                            {t('serverPresetModal.templateNameLabel', 'Template name')}
                                        </label>
                                        <input
                                            type="text"
                                            value={exportMetadata.name}
                                            onChange={e => setExportMetadata({ ...exportMetadata, name: e.target.value })}
                                            placeholder={t('serverPresetModal.namePlaceholder', 'My Community 5x Small Tribes')}
                                            className={inputClass}
                                        />
                                    </div>

                                    <div className="space-y-2">
                                        <label className="text-xs font-medium text-[var(--text-secondary)] block">
                                            {t('serverPresetModal.authorLabel', 'Author or community')}
                                        </label>
                                        <input
                                            type="text"
                                            value={exportMetadata.author}
                                            onChange={e => setExportMetadata({ ...exportMetadata, author: e.target.value })}
                                            placeholder={t('serverPresetModal.authorPlaceholder', 'ArkAdmin / Apex Gaming')}
                                            className={inputClass}
                                        />
                                    </div>

                                    <div className="sm:col-span-2 space-y-2">
                                        <label className="text-xs font-medium text-[var(--text-secondary)] block">
                                            {t('serverPresetModal.descriptionLabel', 'Description and playstyle notes')}
                                        </label>
                                        <textarea
                                            rows={2}
                                            value={exportMetadata.description}
                                            onChange={e => setExportMetadata({ ...exportMetadata, description: e.target.value })}
                                            placeholder={t('serverPresetModal.descriptionPlaceholder', 'Brief notes on rates, rules, or featured mods')}
                                            className={cn(
                                                'w-full p-3 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] resize-none transition-colors duration-150 ease-unslop',
                                                focusRing
                                            )}
                                        />
                                    </div>

                                    <div className="sm:col-span-2 space-y-2">
                                        <label className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-2">
                                            <Tag className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                            <span>{t('serverPresetModal.tagsLabel', 'Tags')}</span>
                                        </label>
                                        <input
                                            type="text"
                                            value={exportMetadata.tags}
                                            onChange={e => setExportMetadata({ ...exportMetadata, tags: e.target.value })}
                                            placeholder={t('serverPresetModal.tagsPlaceholder', 'PvE, 5x Rates, Fast Breeding, Crossplay')}
                                            className={inputClass}
                                        />
                                    </div>
                                </div>

                                {/* Components Inclusions */}
                                <div className="space-y-3">
                                    <span className="text-xs font-medium text-[var(--text-secondary)] block">
                                        {t('serverPresetModal.componentsLabel', 'Included preset components')}
                                    </span>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        {(
                                            [
                                                {
                                                    key: 'includeGameUserSettings',
                                                    label: 'GameUserSettings.ini',
                                                    desc: t('serverPresetModal.components.gus', 'Difficulty, rates, structure limits, PvP/PvE rules'),
                                                },
                                                {
                                                    key: 'includeGameIni',
                                                    label: 'Game.ini',
                                                    desc: t('serverPresetModal.components.gameIni', 'Breeding speeds, engram unlocks, stat multipliers, dino curves'),
                                                },
                                                {
                                                    key: 'includeMods',
                                                    label: t('serverPresetModal.components.modsLabel', 'Installed Modpack List'),
                                                    desc: t('serverPresetModal.components.mods', 'All active CurseForge / Workshop mod IDs & load order'),
                                                },
                                                {
                                                    key: 'includeLaunchArgs',
                                                    label: t('serverPresetModal.components.launchArgsLabel', 'Launch Flags & Custom Arguments'),
                                                    desc: t('serverPresetModal.components.launchArgs', 'Extra command-line flags and parameters'),
                                                },
                                                {
                                                    key: 'includeServerSettings',
                                                    label: t('serverPresetModal.components.serverSettingsLabel', 'Server Settings'),
                                                    desc: t('serverPresetModal.components.serverSettings', 'Max player count, crossplay, and BattlEye status'),
                                                },
                                                {
                                                    key: 'includePasswords',
                                                    label: t('serverPresetModal.components.passwordsLabel', 'Include Passwords (Private)'),
                                                    desc: t('serverPresetModal.components.passwords', 'Admin and server passwords (OFF by default for sharing)'),
                                                },
                                            ] as Array<{ key: keyof PresetExportOptions; label: string; desc: string }>
                                        ).map(item => (
                                            <label
                                                key={item.key}
                                                className="flex items-start gap-3 p-3 rounded-[10px] bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors duration-150 ease-unslop cursor-pointer"
                                            >
                                                <input
                                                    type="checkbox"
                                                    checked={exportOptions[item.key]}
                                                    onChange={e => setExportOptions({ ...exportOptions, [item.key]: e.target.checked })}
                                                    className="mt-0.5 rounded border-[var(--input-border)] bg-[var(--input-background)] text-[var(--accent)] focus:ring-0 cursor-pointer"
                                                />
                                                <div className="text-left">
                                                    <span className="text-xs font-medium text-[var(--text-primary)] block">
                                                        {item.label}
                                                    </span>
                                                    <span className="text-xs text-[var(--text-muted)] block leading-4 mt-0.5">
                                                        {item.desc}
                                                    </span>
                                                </div>
                                            </label>
                                        ))}
                                    </div>
                                </div>

                                {exportOptions.includePasswords && (
                                    <div className="flex items-center gap-3 p-3 bg-[var(--surface)] border border-[var(--warning)]/40 rounded-[10px] text-[var(--warning)] text-xs">
                                        <ShieldAlert className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                        <span>
                                            {t(
                                                'serverPresetModal.passwordsWarning',
                                                'Warning: "Include Passwords" is enabled. Do not share this file publicly if it contains sensitive administrative credentials.'
                                            )}
                                        </span>
                                    </div>
                                )}

                                {/* Export Action Buttons */}
                                <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-[var(--border)]">
                                    <button
                                        type="button"
                                        onClick={handleDownloadPreset}
                                        disabled={isExporting}
                                        className={cn(
                                            'flex-1 h-9 flex items-center justify-center gap-2 px-4 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] font-medium text-xs rounded-[8px] transition-[background-color,opacity,transform] duration-150 ease-unslop active:scale-[0.98] disabled:opacity-50 cursor-pointer',
                                            focusRing
                                        )}
                                    >
                                        <Download className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                        <span>{t('serverPresetModal.download', 'Download .arkpreset File')}</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={handleSaveToLibraryOnly}
                                        disabled={isExporting}
                                        className={cn(
                                            'h-9 flex items-center justify-center gap-2 px-4 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] font-medium text-xs rounded-[8px] transition-[background-color,border-color,opacity,transform] duration-150 ease-unslop active:scale-[0.98] disabled:opacity-50 cursor-pointer',
                                            focusRing
                                        )}
                                    >
                                        <FolderCheck className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                        <span>{t('serverPresetModal.saveToLibrary', 'Save to Library')}</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={handleCopyPresetJson}
                                        disabled={isExporting}
                                        className={cn(
                                            'h-9 flex items-center justify-center gap-2 px-4 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] font-medium text-xs rounded-[8px] transition-[background-color,border-color,color,opacity,transform] duration-150 ease-unslop active:scale-[0.98] disabled:opacity-50 cursor-pointer',
                                            focusRing
                                        )}
                                    >
                                        <Copy className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                        <span>{t('serverPresetModal.copyJson', 'Copy JSON')}</span>
                                    </button>
                                </div>
                            </div>
                        )}

                        {/* =======================================================
                            TAB 3: IMPORT & APPLY PRESET
                            ======================================================= */}
                        {activeTab === 'import' && (
                            <div className="space-y-5">
                                {!importedPreset ? (
                                    <div className="space-y-4">
                                        <button
                                            type="button"
                                            onClick={handleLoadFile}
                                            className={cn(
                                                'w-full border border-dashed border-[var(--border-hover)] hover:border-[var(--accent)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] rounded-[12px] p-8 flex flex-col items-center justify-center text-center cursor-pointer transition-colors duration-150 ease-unslop',
                                                focusRing
                                            )}
                                        >
                                            <div className="flex items-center justify-center w-10 h-10 rounded-[8px] bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-secondary)] mb-3">
                                                <Upload className="w-4 h-4" strokeWidth={1.5} />
                                            </div>
                                            <span className="text-sm font-medium text-[var(--text-primary)] mb-1">
                                                {t('serverPresetModal.browseFile', 'Select .arkpreset or .json file')}
                                            </span>
                                            <span className="text-xs text-[var(--text-secondary)] max-w-sm">
                                                {t('serverPresetModal.browseFileDesc', 'Choose an exported server preset or community template from disk')}
                                            </span>
                                        </button>

                                        <div className="text-center">
                                            <button
                                                type="button"
                                                onClick={() => setShowJsonInput(!showJsonInput)}
                                                className={cn(
                                                    'text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-medium hover:underline cursor-pointer rounded-[4px] px-2 py-1 transition-colors duration-150 ease-unslop',
                                                    focusRing
                                                )}
                                            >
                                                {showJsonInput
                                                    ? t('serverPresetModal.hideJson', 'Hide Raw JSON Paste')
                                                    : t('serverPresetModal.pasteJson', 'Paste preset JSON')}
                                            </button>
                                        </div>

                                        {showJsonInput && (
                                            <div className="space-y-3">
                                                <textarea
                                                    rows={5}
                                                    value={rawJsonInput}
                                                    onChange={e => setRawJsonInput(e.target.value)}
                                                    placeholder={t('serverPresetModal.jsonPlaceholder', 'Paste preset JSON')}
                                                    className={cn(
                                                        'w-full p-3 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] resize-none transition-colors duration-150 ease-unslop',
                                                        focusRing
                                                    )}
                                                />
                                                <button
                                                    type="button"
                                                    onClick={handleParseRawJson}
                                                    className={cn(
                                                        'w-full h-9 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] font-medium text-xs rounded-[8px] transition-colors duration-150 ease-unslop cursor-pointer',
                                                        focusRing
                                                    )}
                                                >
                                                    {t('serverPresetModal.parseJson', 'Parse & Load JSON')}
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    /* Preset Loaded Preview Screen */
                                    <div className="space-y-5">
                                        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[12px] p-5 space-y-4">
                                            <div className="flex items-start justify-between gap-3">
                                                <div>
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <h3 className="text-base font-medium text-[var(--text-primary)]">
                                                            {presetName(importedPreset)}
                                                        </h3>
                                                        <span className="font-mono text-xs px-2 py-0.5 rounded-[4px] bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-secondary)]">
                                                            {importedPreset.serverType}
                                                        </span>
                                                        {importedPreset.targetMap && (
                                                            <span className="font-mono text-xs px-2 py-0.5 rounded-[4px] bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-secondary)]">
                                                                {importedPreset.targetMap}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <p className="text-xs text-[var(--text-secondary)] mt-1 leading-5">
                                                        {presetDescription(importedPreset) || t('serverPresetModal.noDescription', 'No description provided')}
                                                    </p>
                                                    <span className="text-xs text-[var(--text-muted)] block mt-1">
                                                        {t('serverPresetModal.createdBy', { defaultValue: 'Created by {{author}}', author: importedPreset.author })}
                                                    </span>
                                                </div>

                                                <button
                                                    type="button"
                                                    onClick={() => setImportedPreset(null)}
                                                    className={cn(
                                                        'h-9 px-3 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] transition-colors duration-150 ease-unslop cursor-pointer shrink-0',
                                                        focusRing
                                                    )}
                                                >
                                                    {t('serverPresetModal.changeFile', 'Change File')}
                                                </button>
                                            </div>

                                            {/* Rates Telemetry Strip */}
                                            {importedPreset.ratesSummary && (
                                                <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)] bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px]">
                                                    <div className="p-3 text-center">
                                                        <span className="text-xs text-[var(--text-muted)] block">
                                                            {t('serverPresetModal.rates.xpRate', 'XP Rate')}
                                                        </span>
                                                        <span className={cn('text-sm font-mono font-medium tabular-nums block mt-0.5', formatRateTone(importedPreset.ratesSummary.xpMultiplier))}>
                                                            {importedPreset.ratesSummary.xpMultiplier}x
                                                        </span>
                                                    </div>
                                                    <div className="p-3 text-center">
                                                        <span className="text-xs text-[var(--text-muted)] block">
                                                            {t('serverPresetModal.rates.taming', 'Taming')}
                                                        </span>
                                                        <span className={cn('text-sm font-mono font-medium tabular-nums block mt-0.5', formatRateTone(importedPreset.ratesSummary.tamingSpeedMultiplier))}>
                                                            {importedPreset.ratesSummary.tamingSpeedMultiplier}x
                                                        </span>
                                                    </div>
                                                    <div className="p-3 text-center">
                                                        <span className="text-xs text-[var(--text-muted)] block">
                                                            {t('serverPresetModal.rates.harvest', 'Harvest')}
                                                        </span>
                                                        <span className={cn('text-sm font-mono font-medium tabular-nums block mt-0.5', formatRateTone(importedPreset.ratesSummary.harvestAmountMultiplier))}>
                                                            {importedPreset.ratesSummary.harvestAmountMultiplier}x
                                                        </span>
                                                    </div>
                                                    <div className="p-3 text-center">
                                                        <span className="text-xs text-[var(--text-muted)] block">
                                                            {t('serverPresetModal.rates.breeding', 'Breeding')}
                                                        </span>
                                                        <span className={cn('text-sm font-mono font-medium tabular-nums block mt-0.5', formatRateTone(importedPreset.ratesSummary.babyMatureSpeedMultiplier))}>
                                                            {importedPreset.ratesSummary.babyMatureSpeedMultiplier}x
                                                        </span>
                                                    </div>
                                                </div>
                                            )}

                                            {/* Mod & Config Indicator */}
                                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)] pt-3 border-t border-[var(--border)] tabular-nums">
                                                <span>
                                                    {t('serverPresetModal.includedMods', 'Included mods')}{' '}
                                                    <span className="font-mono font-medium text-[var(--text-primary)]">{importedPreset.mods.length}</span>
                                                </span>
                                                <span className="font-mono text-xs text-[var(--text-muted)]">
                                                    {t('serverPresetModal.configs', 'Configs')}{' '}
                                                    {[
                                                        importedPreset.configs.gameUserSettings ? 'GameUserSettings.ini' : null,
                                                        importedPreset.configs.gameIni ? 'Game.ini' : null,
                                                    ]
                                                        .filter(Boolean)
                                                        .join(' · ') || 'None'}
                                                </span>
                                            </div>
                                        </div>

                                        {/* Apply Target Options */}
                                        <div className="space-y-4 bg-[var(--surface)] p-4 rounded-[12px] border border-[var(--border)]">
                                            <div className="space-y-2">
                                                <label className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-2">
                                                    <ServerIcon className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                                    <span>{t('serverPresetModal.applyToExisting', 'Target server')}</span>
                                                </label>
                                                <select
                                                    value={resolvedTargetServerId}
                                                    onChange={e => setImportTargetServerId(Number(e.target.value))}
                                                    className={cn(inputClass, 'cursor-pointer')}
                                                >
                                                    {matchingTargetServers.map(s => (
                                                        <option key={s.id} value={s.id}>
                                                            {t('serverPresetModal.serverOption', {
                                                                defaultValue: '{{name}} ({{type}}) — Map: {{map}} [Status: {{status}}]',
                                                                name: s.name,
                                                                type: s.serverType,
                                                                map: s.config?.mapName || t('serverPresetModal.defaultMap', 'Default'),
                                                                status: s.status,
                                                            })}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>

                                            {/* Options checklist */}
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                                                <label className="flex items-center gap-3 p-3 rounded-[8px] bg-[var(--bg-deep)] border border-[var(--border)] hover:border-[var(--border-hover)] text-xs text-[var(--text-primary)] cursor-pointer transition-colors duration-150 ease-unslop">
                                                    <input
                                                        type="checkbox"
                                                        checked={importOptions.applyConfigs}
                                                        onChange={e => setImportOptions({ ...importOptions, applyConfigs: e.target.checked })}
                                                        className="rounded border-[var(--input-border)] bg-[var(--input-background)] text-[var(--accent)] focus:ring-0 cursor-pointer"
                                                    />
                                                    <span>{t('serverPresetModal.options.writeIni', 'Write INI Configurations')}</span>
                                                </label>

                                                <label className="flex items-center gap-3 p-3 rounded-[8px] bg-[var(--bg-deep)] border border-[var(--border)] hover:border-[var(--border-hover)] text-xs text-[var(--text-primary)] cursor-pointer transition-colors duration-150 ease-unslop">
                                                    <input
                                                        type="checkbox"
                                                        checked={importOptions.applyMods}
                                                        onChange={e => setImportOptions({ ...importOptions, applyMods: e.target.checked })}
                                                        className="rounded border-[var(--input-border)] bg-[var(--input-background)] text-[var(--accent)] focus:ring-0 cursor-pointer"
                                                    />
                                                    <span>{t('serverPresetModal.options.installMods', 'Queue & Install Missing Mods')}</span>
                                                </label>

                                                <label className="flex items-center gap-3 p-3 rounded-[8px] bg-[var(--bg-deep)] border border-[var(--border)] hover:border-[var(--border-hover)] text-xs text-[var(--text-primary)] cursor-pointer transition-colors duration-150 ease-unslop">
                                                    <input
                                                        type="checkbox"
                                                        checked={importOptions.createBackupFirst}
                                                        onChange={e => setImportOptions({ ...importOptions, createBackupFirst: e.target.checked })}
                                                        className="rounded border-[var(--input-border)] bg-[var(--input-background)] text-[var(--accent)] focus:ring-0 cursor-pointer"
                                                    />
                                                    <span>{t('serverPresetModal.options.backup', 'Automatic INI backup')}</span>
                                                </label>

                                                <label className="flex items-center gap-3 p-3 rounded-[8px] bg-[var(--bg-deep)] border border-[var(--border)] hover:border-[var(--border-hover)] text-xs text-[var(--text-primary)] cursor-pointer transition-colors duration-150 ease-unslop">
                                                    <input
                                                        type="checkbox"
                                                        checked={importOptions.applyServerSettings}
                                                        onChange={e => setImportOptions({ ...importOptions, applyServerSettings: e.target.checked })}
                                                        className="rounded border-[var(--input-border)] bg-[var(--input-background)] text-[var(--accent)] focus:ring-0 cursor-pointer"
                                                    />
                                                    <span>{t('serverPresetModal.options.applyRules', 'Apply Rules & Max Players')}</span>
                                                </label>
                                            </div>

                                            {/* Action Buttons */}
                                            <div className="flex flex-col sm:flex-row items-center gap-3 pt-4 border-t border-[var(--border)]">
                                                <button
                                                    type="button"
                                                    onClick={() => handleApplyPreset(importedPreset)}
                                                    disabled={isApplying || matchingTargetServers.length === 0}
                                                    className={cn(
                                                        'w-full sm:flex-1 h-10 px-4 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] font-medium text-xs rounded-[8px] transition-[background-color,opacity] duration-150 ease-unslop disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2',
                                                        focusRing
                                                    )}
                                                >
                                                    <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                                    <span>
                                                        {isApplying
                                                            ? t('serverPresetModal.applyingConfig', 'Applying Configuration...')
                                                            : t('serverPresetModal.applyTemplate', 'Apply Template to Selected Server')}
                                                    </span>
                                                </button>

                                                {onCreateServerFromPreset && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            onCreateServerFromPreset(importedPreset);
                                                            onClose();
                                                        }}
                                                        className={cn(
                                                            'w-full sm:w-auto h-10 px-4 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] font-medium text-xs rounded-[8px] transition-[background-color,border-color] duration-150 ease-unslop cursor-pointer flex items-center justify-center gap-2',
                                                            focusRing
                                                        )}
                                                    >
                                                        <span>{t('serverPresetModal.createFromTemplate', 'Create New Server from Template')}</span>
                                                        <ArrowRight className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </motion.div>

                {/* Edit Custom Template Dialog */}
                {editingCustomPreset && (
                    <div
                        className="fixed inset-0 z-[100] bg-black/75 flex items-center justify-center p-4"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="rename-preset-title"
                    >
                        <div className="bg-[var(--bg-primary)] border border-[var(--border)] rounded-[16px] p-6 w-full max-w-md shadow-[0_24px_48px_rgba(0,0,0,0.45)] space-y-4">
                            <div className="flex items-center justify-between">
                                <h3
                                    id="rename-preset-title"
                                    className="text-base font-medium text-[var(--text-primary)] flex items-center gap-2"
                                >
                                    <Pencil className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                    <span>{t('serverPresetModal.renameTitle', 'Rename Template')}</span>
                                </h3>
                                <button
                                    type="button"
                                    onClick={() => setEditingCustomPreset(null)}
                                    aria-label={t('common.close', 'Close')}
                                    className={cn(
                                        'w-8 h-8 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-[6px] transition-colors duration-150 ease-unslop cursor-pointer',
                                        focusRing
                                    )}
                                >
                                    <X className="w-4 h-4" strokeWidth={1.5} />
                                </button>
                            </div>
                            <div className="space-y-4">
                                <div className="space-y-2">
                                    <label className="block text-xs font-medium text-[var(--text-secondary)]">
                                        {t('serverPresetModal.templateName', 'Template Name')}
                                    </label>
                                    <input
                                        type="text"
                                        value={editCustomName}
                                        onChange={e => setEditCustomName(e.target.value)}
                                        className={inputClass}
                                        placeholder={t('serverPresetModal.templateName', 'Template Name')}
                                        autoFocus
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label className="block text-xs font-medium text-[var(--text-secondary)]">
                                        {t('common.description', 'Description')}
                                    </label>
                                    <input
                                        type="text"
                                        value={editCustomDesc}
                                        onChange={e => setEditCustomDesc(e.target.value)}
                                        className={inputClass}
                                        placeholder={t('common.description', 'Description')}
                                    />
                                </div>
                                <div className="flex items-center gap-2 pt-2">
                                    <button
                                        type="button"
                                        onClick={() => setEditingCustomPreset(null)}
                                        className={cn(
                                            'flex-1 h-9 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] rounded-[8px] transition-colors duration-150 ease-unslop cursor-pointer',
                                            focusRing
                                        )}
                                    >
                                        {t('common.cancel', 'Cancel')}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleSaveCustomPresetEdit}
                                        className={cn(
                                            'flex-1 h-9 text-xs font-medium text-[var(--button-primary-text)] bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] rounded-[8px] transition-colors duration-150 ease-unslop cursor-pointer',
                                            focusRing
                                        )}
                                    >
                                        {t('common.saveChanges', 'Save Changes')}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </AnimatePresence>,
        document.body
    );
};

export default ServerPresetModal;
