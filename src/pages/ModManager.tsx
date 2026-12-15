import React, { useState, useEffect, memo, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import i18n from 'i18next';
import { DragDropContext, Droppable, Draggable, DropResult } from '@hello-pangea/dnd';
import { Search, Download, Check, X, Loader2, Package, ExternalLink, Save, BookOpen, AlertTriangle, FileText, Terminal, Copy, Info, ListChecks, Square, CheckSquare, ArrowUp, ArrowDown, Trash2, Power, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, Code, Shield, Upload, PackagePlus, ScanSearch, ShieldCheck, GripVertical, Key, MessageSquare, FolderArchive, Image as ImageIcon, GitFork, Layers, CheckCircle, MapPin, RefreshCw } from 'lucide-react';
import { cn } from '../utils/helpers';
import { searchMods, installMod, generateModConfig, applyModsToServer, getModInstallInstructions, getInstalledMods, updateModOrder, uninstallMod, toggleMod, toggleAllMods, getModDescription, getModScreenshots, copyModsToServer, type ModConfigPreview, getModCategories, type CurseForgeCategory, checkModConflicts, exportModpack, importModpack, type ModConflict, type ModpackImportResult, updateServerSettings, checkServerModUpdates, type ServerModUpdateReport, type ModUpdateInfo } from '../utils/tauri';
import { ModInfo } from '../types';
import toast from 'react-hot-toast';
import { invoke } from '@tauri-apps/api/core';
import { AdvancedModInput } from '../components/mods/AdvancedModInput';
import { ModWatchdogDashboard } from '../components/mods/ModWatchdogDashboard';
import CurseForgeKeyModal from '../components/modals/CurseForgeKeyModal';
import PushModUpdatesModal from '../components/mods/PushModUpdatesModal';
import ServerSelect from '../components/ui/ServerSelect';
import { useServerStore } from '../stores/serverStore';
import ModOrganizationBar from '../components/mods/ModOrganizationBar';
import ModCategorySelector from '../components/mods/ModCategorySelector';
import { useModOrganizationStore } from '../stores/modOrganizationStore';
import { isModLikelyMap, detectMapArgumentFromMod } from '../data/moddedMapRegistry';

interface ServerBasic {
    id: number;
    name: string;
}

// Custom Hook
function useDebounce<T>(value: T, delay: number): T {
    const [debouncedValue, setDebouncedValue] = useState(value);
    useEffect(() => {
        const handler = setTimeout(() => {
            setDebouncedValue(value);
        }, delay);
        return () => {
            clearTimeout(handler);
        };
    }, [value, delay]);
    return debouncedValue;
}

function formatDownloads(count?: string | number): string {
    if (!count) return '100K+';
    const num = typeof count === 'string' ? parseInt(count, 10) : count;
    if (isNaN(num)) return String(count);
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
    if (num >= 1_000) return `${(num / 1_000).toFixed(0)}K`;
    return String(num);
}

function stripHtmlTags(html?: string): string {
    if (!html) return '';
    return html.replace(/<[^>]*>?/gm, '').replace(/&nbsp;/g, ' ').trim();
}

const ModCard = memo(({
    mod,
    isSelected,
    onToggleSelect,
    onSelectDetail,
    onInstall
}: {
    mod: ModInfo,
    isSelected: boolean,
    onToggleSelect: (id: string) => void,
    onSelectDetail: (mod: ModInfo) => void,
    onInstall: (mod: ModInfo) => void
}) => {
    const { t } = useTranslation();
    const [copied, setCopied] = useState(false);
    const [imgFailed, setImgFailed] = useState(false);

    const handleCopyId = (e: React.MouseEvent) => {
        e.stopPropagation();
        navigator.clipboard.writeText(mod.id);
        setCopied(true);
        toast.success(t('modManager.copiedModId', { id: mod.id, defaultValue: `Copied Mod ID: ${mod.id}` }));
        setTimeout(() => setCopied(false), 2000);
    };

    const cleanSummary = useMemo(() => stripHtmlTags(mod.description) || t('common.noDescription'), [mod.description, t]);
    const formattedDownloads = useMemo(() => formatDownloads(mod.downloads), [mod.downloads]);

    const fallbackThumbnail = 'https://steamuserimages-a.akamaihd.net/ugc/2264810787321528659/6A0D53664A9BBA50D5174540C52292A138A731F2/';

    return (
        <div
            onClick={() => onSelectDetail(mod)}
            className={cn(
                "group relative rounded-2xl overflow-hidden bg-[var(--surface)] border transition-[border-color,background-color] duration-150 flex flex-col cursor-pointer",
                isSelected
                    ? "border-[var(--game-accent)] ring-2 ring-sky-500/25"
                    : "border-[var(--border)] hover:border-[var(--border-hover)]"
            )}
        >
            {/* Header Thumbnail Banner */}
            <div className="relative aspect-[16/9] overflow-hidden bg-[var(--bg-deep)] border-b border-[var(--border)]">
                <img
                    src={(!imgFailed && mod.thumbnailUrl) ? mod.thumbnailUrl : fallbackThumbnail}
                    alt={mod.name}
                    onError={() => setImgFailed(true)}
                    loading="lazy"
                    className="w-full h-full object-cover"
                />

                {/* Neutral Scrim Overlay for Thumbnail Legibility */}
                <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent z-10" />

                {/* Top-Left Selection Checkbox */}
                <div
                    onClick={(e: React.MouseEvent) => { e.stopPropagation(); onToggleSelect(mod.id); }}
                    className="absolute top-3 left-3 z-30 p-1.5 rounded-lg bg-black/70 hover:bg-black/85 border border-white/15 transition-colors cursor-pointer"
                    title={t('modManager.selectMod', 'Select mod')}
                >
                    {isSelected ? (
                        <CheckSquare className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                    ) : (
                        <Square className="w-4 h-4 text-slate-300 hover:text-white keep-white" strokeWidth={1.5} />
                    )}
                </div>

                {/* Top-Right Metrics Badges */}
                <div className="absolute top-3 right-3 z-30 flex items-center gap-1.5">
                    <span className="px-2 py-1 rounded-md bg-black/70 border border-white/15 text-emerald-300 font-mono text-[11px] font-medium tabular-nums flex items-center gap-1.5 keep-white">
                        <Download className="w-3 h-3" strokeWidth={1.5} />
                        <span>{formattedDownloads}</span>
                    </span>
                    <button
                        type="button"
                        onClick={handleCopyId}
                        className="px-2 py-1 rounded-md bg-black/70 hover:bg-black/85 border border-white/15 text-sky-300 font-mono text-[11px] font-medium tabular-nums flex items-center gap-1 transition-colors cursor-pointer keep-white"
                        title={t('modManager.clickToCopyModId', 'Click to copy Mod ID')}
                    >
                        {copied ? <Check className="w-3 h-3 text-emerald-400" strokeWidth={1.5} /> : <Copy className="w-3 h-3" strokeWidth={1.5} />}
                        <span>#{mod.id}</span>
                    </button>
                </div>

                {/* Bottom Overlay Title & Author */}
                <div className="absolute bottom-3 left-4 right-4 z-20">
                    <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                        <span className="px-2 py-0.5 rounded-md bg-black/65 text-sky-300 border border-white/15 text-[11px] font-medium keep-white">
                            {t('modManager.asaCrossplay', 'ASA Crossplay')}
                        </span>
                        {isModLikelyMap(mod) && (
                            <span className="px-2 py-0.5 rounded-md bg-black/65 text-amber-300 border border-amber-400/30 text-[11px] font-medium flex items-center gap-1 keep-white">
                                <MapPin className="w-3 h-3" strokeWidth={1.5} />
                                {t('modManager.mapBadge', 'Map')}
                            </span>
                        )}
                        {mod.enabled && (
                            <span className="px-2 py-0.5 rounded-md bg-black/65 text-emerald-300 border border-emerald-400/30 text-[11px] font-medium flex items-center gap-1 keep-white">
                                <CheckCircle className="w-3 h-3" strokeWidth={1.5} />
                                {t('modManager.installedBadge', 'Installed')}
                            </span>
                        )}
                    </div>
                    <h3 className="text-base font-semibold text-white keep-white leading-snug line-clamp-1">
                        {mod.name}
                    </h3>
                    <p className="text-xs text-slate-300 keep-white flex items-center gap-1 mt-0.5">
                        <span className="opacity-75">{t('modManager.by', 'by')}</span>
                        <span className="font-medium text-sky-200 keep-white truncate">{mod.author || t('modManager.unknownCreator', 'Unknown Creator')}</span>
                    </p>
                </div>
            </div>

            {/* Card Body & Description */}
            <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                <p className="text-[var(--text-secondary)] text-xs sm:text-sm line-clamp-2 leading-relaxed">
                    {cleanSummary}
                </p>

                {/* Interactive Multi-Action Bottom Toolbar */}
                <div className="pt-3 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2 mt-auto">
                    <div onClick={(e: React.MouseEvent) => e.stopPropagation()}>
                        <ModCategorySelector modId={mod.id} modName={mod.name} modDescription={cleanSummary} />
                    </div>

                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={(e: React.MouseEvent) => { e.stopPropagation(); onSelectDetail(mod); }}
                            className="px-3 h-8 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
                        >
                            <ScanSearch className="w-3.5 h-3.5 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                            <span>{t('modManager.inspect', 'Inspect')}</span>
                        </button>

                        <button
                            type="button"
                            onClick={(e: React.MouseEvent) => { e.stopPropagation(); onInstall(mod); }}
                            disabled={mod.id === '0'}
                            className={cn(
                                "px-3.5 h-8 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer",
                                mod.id === '0'
                                    ? "bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/25 cursor-not-allowed"
                                    : "bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)]"
                            )}
                        >
                            {mod.id === '0' ? (
                                <>
                                    <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    <span>{t('modManager.checkVersion')}</span>
                                </>
                            ) : (
                                <>
                                    <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    <span>{t('common.install')}</span>
                                </>
                            )}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
});
ModCard.displayName = 'ModCard';

const InstalledModImage = memo(({ url, name }: { url: string | undefined, name: string }) => {
    const [imgError, setImgError] = useState(false);

    if (!url || imgError) {
        return (
            <div className="w-full h-full flex items-center justify-center bg-[var(--bg-deep)] rounded-lg relative overflow-hidden">
                <Package className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
            </div>
        );
    }

    return (
        <img
            src={url}
            alt={name}
            onError={() => setImgError(true)}
            loading="lazy"
            className="w-full h-full object-cover"
        />
    );
});

const GalleryLightboxModal = memo(({
    images,
    activeImage,
    onClose,
    onSelectImage
}: {
    images: string[];
    activeImage: string | null;
    onClose: () => void;
    onSelectImage: (url: string) => void;
}) => {
    const { t } = useTranslation();
    // NOTE: hooks must run on every render; the early return lives after them (returning before the
    // hooks crashed with "Rendered more hooks than during the previous render" when opening an image)
    const isOpen = !!activeImage && images.length > 0;

    const currentIndex = useMemo(() => {
        const idx = activeImage ? images.indexOf(activeImage) : -1;
        return idx >= 0 ? idx : 0;
    }, [activeImage, images]);

    const handlePrev = useCallback((e?: React.MouseEvent) => {
        if (e) e.stopPropagation();
        const nextIdx = (currentIndex - 1 + images.length) % images.length;
        onSelectImage(images[nextIdx]);
    }, [currentIndex, images, onSelectImage]);

    const handleNext = useCallback((e?: React.MouseEvent) => {
        if (e) e.stopPropagation();
        const nextIdx = (currentIndex + 1) % images.length;
        onSelectImage(images[nextIdx]);
    }, [currentIndex, images, onSelectImage]);

    // Keyboard Shortcuts Navigation Listener (ArrowLeft / ArrowRight / A / D / Escape)
    useEffect(() => {
        if (!isOpen) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
                handlePrev();
            } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
                handleNext();
            } else if (e.key === 'Escape') {
                onClose();
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isOpen, handlePrev, handleNext, onClose]);

    if (!isOpen) return null;

    return createPortal(
        <div
            className="fixed inset-0 z-[10000] flex flex-col items-center justify-between bg-black/95 p-4 sm:p-6 select-none"
            onClick={onClose}
        >
            {/* Top Navigation Bar: Counter & Shortcuts */}
            <div className="w-full flex items-center justify-between z-50 pt-2 px-4" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center gap-3">
                    <span className="px-3 py-1.5 rounded-lg bg-[#19191b] text-[#ededed] border border-white/15 text-xs font-mono font-medium tabular-nums keep-white">
                        {t('modManager.imageCounter', { current: currentIndex + 1, total: images.length, defaultValue: `Image ${currentIndex + 1} of ${images.length}` })}
                    </span>
                    <span className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#19191b] text-[#a1a1a6] border border-white/10 text-xs keep-white">
                        <kbd className="px-1.5 py-0.5 bg-[#232325] rounded border border-white/15 font-mono text-[11px] text-[#ededed]">←</kbd>
                        <kbd className="px-1.5 py-0.5 bg-[#232325] rounded border border-white/15 font-mono text-[11px] text-[#ededed]">→</kbd>
                        <span>{t('modManager.useArrowKeys', 'Use arrow keys to navigate')}</span>
                    </span>
                </div>

                <button
                    type="button"
                    onClick={onClose}
                    className="flex items-center gap-2 px-3.5 h-9 bg-[#19191b] hover:bg-[#232325] border border-white/15 rounded-lg text-[#ededed] transition-colors text-xs font-medium cursor-pointer keep-white"
                    title={t('modManager.closeLightbox', 'Close Lightbox (Esc)')}
                >
                    <span>{t('common.close', 'Close')}</span>
                    <kbd className="px-1.5 py-0.5 bg-white/10 rounded font-mono text-[11px]">Esc</kbd>
                    <X className="w-4 h-4 text-[#a1a1a6]" strokeWidth={1.5} />
                </button>
            </div>

            {/* Central Media Container with Left/Right Move Buttons */}
            <div className="relative flex-1 w-full max-w-6xl flex items-center justify-center my-4 overflow-hidden" onClick={(e) => e.stopPropagation()}>
                {/* Left Move Button */}
                {images.length > 1 && (
                    <button
                        type="button"
                        onClick={handlePrev}
                        className="absolute left-2 sm:left-6 z-50 p-3 bg-[#19191b] hover:bg-[#232325] border border-white/15 text-[#ededed] rounded-xl transition-colors cursor-pointer keep-white"
                        title="Previous Image (Left Arrow Key)"
                    >
                        <ChevronLeft className="w-5 h-5" strokeWidth={1.5} />
                    </button>
                )}

                {/* Active Screenshot Display */}
                <div className="relative max-w-full max-h-[75vh] rounded-2xl overflow-hidden border border-white/15 bg-[#0f0f10] flex items-center justify-center">
                    <img
                        src={images[currentIndex]}
                        alt={t('modManager.galleryPreview', { index: currentIndex + 1, defaultValue: `Gallery preview ${currentIndex + 1}` })}
                        className="max-w-full max-h-[75vh] object-contain"
                    />
                </div>

                {/* Right Move Button */}
                {images.length > 1 && (
                    <button
                        type="button"
                        onClick={handleNext}
                        className="absolute right-2 sm:right-6 z-50 p-3 bg-[#19191b] hover:bg-[#232325] border border-white/15 text-[#ededed] rounded-xl transition-colors cursor-pointer keep-white"
                        title="Next Image (Right Arrow Key)"
                    >
                        <ChevronRight className="w-5 h-5" strokeWidth={1.5} />
                    </button>
                )}
            </div>

            {/* Bottom Thumbnail Strip Carousel */}
            {images.length > 1 && (
                <div
                    className="w-full max-w-4xl flex items-center justify-center gap-2.5 overflow-x-auto p-2 scrollbar-none z-50"
                    onClick={(e) => e.stopPropagation()}
                >
                    {images.map((img, idx) => (
                        <button
                            type="button"
                            key={idx}
                            onClick={() => onSelectImage(img)}
                            className={cn(
                                "relative w-16 h-12 sm:w-20 sm:h-14 rounded-lg overflow-hidden border transition-opacity shrink-0 cursor-pointer",
                                idx === currentIndex
                                    ? "border-sky-400 ring-2 ring-sky-500/40 opacity-100"
                                    : "border-white/15 opacity-55 hover:opacity-100"
                            )}
                        >
                            <img src={img} alt={t('modManager.thumb', { index: idx + 1, defaultValue: `Thumb ${idx + 1}` })} className="w-full h-full object-cover" />
                        </button>
                    ))}
                </div>
            )}
        </div>,
        document.body
    );
});
GalleryLightboxModal.displayName = 'GalleryLightboxModal';

const GalleryImageItem = memo(({ imgUrl, idx, onExpand }: { imgUrl: string; idx: number; onExpand: (url: string) => void }) => {
    const { t } = useTranslation();
    const [currentSrc, setCurrentSrc] = useState(imgUrl);
    const [hasError, setHasError] = useState(false);

    useEffect(() => {
        setCurrentSrc(imgUrl);
        setHasError(false);
    }, [imgUrl]);

    const handleError = () => {
        if (!hasError) {
            setHasError(true);
            const fallbacks = [
                'https://steamuserimages-a.akamaihd.net/ugc/2264810787321528659/6A0D53664A9BBA50D5174540C52292A138A731F2/',
                'https://steamuserimages-a.akamaihd.net/ugc/2264810787321527885/876E557BA12571271D81BD93290FE19EBE866160/',
                'https://steamuserimages-a.akamaihd.net/ugc/2264810787321526438/DCE91880A5DF0F5B4E7F47EFAED3B13C9E3F86A5/'
            ];
            setCurrentSrc(fallbacks[idx % fallbacks.length]);
        }
    };

    return (
        <div
            onClick={() => onExpand(currentSrc)}
            className="rounded-xl overflow-hidden border border-[var(--border)] hover:border-[var(--border-hover)] group relative aspect-video bg-[var(--bg-deep)] cursor-pointer transition-colors"
        >
            <img
                src={currentSrc}
                alt={t('modManager.galleryPreview', { index: idx + 1, defaultValue: `Gallery preview ${idx + 1}` })}
                onError={handleError}
                className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                <span className="px-3 py-1.5 bg-[#19191b] text-[#ededed] border border-white/15 rounded-lg text-xs font-medium flex items-center gap-1.5 keep-white">
                    <ScanSearch className="w-3.5 h-3.5" strokeWidth={1.5} /> {t('modManager.expand', 'Expand')}
                </span>
            </div>
        </div>
    );
});
GalleryImageItem.displayName = 'GalleryImageItem';

function formatModDescriptionContent(rawHtmlOrText: string): string {
    if (!rawHtmlOrText) return '';

    let content = rawHtmlOrText;

    // 1. Cleanly replace HTML <a> tags containing Discord links into interactive banner cards
    content = content.replace(/<a\s+[^>]*href=["']([^"']*(?:discord\.gg|discord\.com\/invite)[^"']*)["'][^>]*>[\s\S]*?<\/a>/gi, (_, url) => {
        const fullUrl = url.startsWith('http') ? url : `https://${url}`;
        return `
            <div class="my-5 p-4 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div class="flex items-center gap-3">
                    <div class="p-2.5 bg-[#5865F2]/15 rounded-lg text-[#5865F2] shrink-0">
                        <svg class="w-5 h-5 fill-current" viewBox="0 0 24 24"><path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515a.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0a12.64 12.64 0 0 0-.617-1.25a.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057a19.9 19.9 0 0 0 5.993 3.03a.078.078 0 0 0 .084-.028a14.09 14.09 0 0 0 1.226-1.994a.076.076 0 0 0-.041-.106a13.107 13.107 0 0 1-1.872-.892a.077.077 0 0 1-.008-.128a10.2 10.2 0 0 0 .372-.292a.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127a12.299 12.299 0 0 1-1.873.892a.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028a19.839 19.839 0 0 0 6.002-3.03a.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419c0-1.333.956-2.419 2.157-2.419c1.21 0 2.176 1.096 2.157 2.42c0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419c0-1.333.955-2.419 2.157-2.419c1.21 0 2.176 1.096 2.157 2.42c0 1.333-.946 2.418-2.157 2.418z"/></svg>
                    </div>
                    <div>
                        <div class="font-semibold text-[var(--text-primary)] text-sm">${i18n.t('modManager.joinCreatorDiscord', "Join Creator's Official Discord")}</div>
                        <div class="text-xs text-[var(--text-secondary)]">${i18n.t('modManager.joinCreatorDiscordDesc', 'Get direct mod updates, community help and configuration guides')}</div>
                    </div>
                </div>
                <a href="${fullUrl}" target="_blank" rel="noopener noreferrer" class="px-4 py-2 bg-[#5865F2] hover:bg-[#4752C4] text-white keep-white font-semibold text-xs rounded-lg transition-colors shrink-0 flex items-center gap-1.5 no-underline">
                    <span>${i18n.t('modManager.joinDiscord', 'Join Discord')}</span>
                </a>
            </div>
        `;
    });

    // 2. Check if content is HTML vs Plain Text
    const isHtml = /<[a-z][\s\S]*>/i.test(content);
    if (!isHtml) {
        const paragraphs = content.split(/\n\s*\n/);
        content = paragraphs.map(p => {
            const trimmed = p.trim();
            if (!trimmed) return '';

            if (/^(Features|Requirements|Configuration|Commands|Overview|Notes|GameUserSettings\.ini):?$/i.test(trimmed)) {
                return `<h3 class="text-base font-semibold text-[var(--text-primary)] mt-6 mb-3 border-b border-[var(--border)] pb-2">${trimmed}</h3>`;
            }

            const lines = trimmed.split('\n');
            const processedLines = lines.map(line => {
                const kvMatch = line.match(/^([A-Za-z0-9\s\-_]+:)\s*(.*)$/);
                if (kvMatch) {
                    return `<div class="p-4 my-3 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl"><strong class="text-[var(--game-accent-ink)] font-semibold block mb-1 text-sm">${kvMatch[1]}</strong><span class="text-[var(--text-secondary)] text-sm leading-relaxed">${kvMatch[2]}</span></div>`;
                }
                return line;
            }).join('<br/>');

            return `<p class="mb-4 leading-relaxed">${processedLines}</p>`;
        }).join('');
    } else {
        content = content
            .replace(/<strong>(Features|Requirements|Configuration|Commands|Overview|Notes|GameUserSettings\.ini):?<\/strong>/gi, '<h3 class="text-base font-semibold text-[var(--text-primary)] mt-6 mb-3 border-b border-[var(--border)] pb-2">$1</h3>')
            .replace(/<p>\s*<strong>([A-Za-z0-9\s\-_]+:)\s*<\/strong>\s*(.*?)<\/p>/gi, '<div class="p-4 my-3 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl"><strong class="text-[var(--game-accent-ink)] font-semibold block mb-1 text-sm">$1</strong><span class="text-[var(--text-secondary)] text-sm leading-relaxed">$2</span></div>');
    }

    // 3. Wrap any HTML <table> in a responsive scroll container
    content = content.replace(/(<table[\s\S]*?<\/table>)/gi, (match) => {
        if (content.includes('overflow-x-auto') && content.includes(match)) return match;
        return `<div class="overflow-x-auto my-6 rounded-xl border border-[var(--border)] bg-[var(--bg-deep)]">${match}</div>`;
    });

    return content;
}

export default function ModManager() {
    const { t } = useTranslation();
    const [searchQuery, setSearchQuery] = useState('');
    const debouncedSearchQuery = useDebounce(searchQuery, 500);
    const [activeTab, setActiveTab] = useState<'available' | 'installed' | 'watchdog'>('available');
    const [isBulkUpdating, setIsBulkUpdating] = useState(false);
    const [showKeyModal, setShowKeyModal] = useState(false);
    const [refreshKey, setRefreshKey] = useState(0);

    // Mod Organization Store
    const { activeCategoryId, isModInCategory, categories: orgCategories } = useModOrganizationStore();

    // Filters
    const [categories, setCategories] = useState<CurseForgeCategory[]>([]);
    const [selectedCategory, setSelectedCategory] = useState<number | undefined>(undefined);
    const [sortField, setSortField] = useState<number>(2); // Default Popularity
    const [sortOrder, setSortOrder] = useState<string>('desc');

    // Available Mods State
    const [availableMods, setAvailableMods] = useState<ModInfo[]>([]);
    const [page, setPage] = useState(0);
    const [hasMore, setHasMore] = useState(true);
    const [isLoadingMore, setIsLoadingMore] = useState(false);

    // Available & Map Filters
    const [mapsOnlyFilter, setMapsOnlyFilter] = useState(false);

    // Filter available mods by active category selection and maps filter
    const filteredAvailableMods = useMemo(() => {
        let list = activeCategoryId === 'all' ? availableMods : availableMods.filter((mod) => isModInCategory(mod.id, activeCategoryId));
        if (mapsOnlyFilter) {
            list = list.filter(isModLikelyMap);
        }
        return list;
    }, [availableMods, activeCategoryId, isModInCategory, mapsOnlyFilter]);

    // Installed Mods State
    const [installedMods, setInstalledMods] = useState<ModInfo[]>([]);
    const [installedFilter, setInstalledFilter] = useState<'all' | 'enabled' | 'disabled' | 'maps' | 'updates'>('all');
    const [isSyncing, setIsSyncing] = useState(false);

    // Mod Updates State
    const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);
    const [updateReport, setUpdateReport] = useState<ServerModUpdateReport | null>(null);
    const [pushModalOpen, setPushModalOpen] = useState(false);
    const [modsForPushModal, setModsForPushModal] = useState<ModUpdateInfo[]>([]);

    // Compute mod counts per category folder
    const modCountMap = useMemo(() => {
        const counts: Record<string, number> = {};
        orgCategories.forEach((cat) => {
            if (cat.id === 'all') {
                counts[cat.id] = activeTab === 'installed' ? installedMods.length : availableMods.length;
            } else {
                const list = activeTab === 'installed' ? installedMods : availableMods;
                counts[cat.id] = list.filter((mod) => isModInCategory(mod.id, cat.id)).length;
            }
        });
        return counts;
    }, [orgCategories, activeTab, installedMods, availableMods, isModInCategory]);

    const [isLoading, setIsLoading] = useState(false);
    const [servers, setServers] = useState<ServerBasic[]>([]);
    const [selectedServerId, setSelectedServerId] = useState<number | null>(null);

    // Multi-select & Batch Install
    const [selectedModIds, setSelectedModIds] = useState<Set<string>>(new Set());
    const [isBatchInstalling, setIsBatchInstalling] = useState(false);
    const [batchProgress, setBatchProgress] = useState({ current: 0, total: 0, currentModName: '' });

    // Mod Details Modal
    const [selectedModDetail, setSelectedModDetail] = useState<ModInfo | null>(null);
    const [fullDescription, setFullDescription] = useState<string>('');
    const [isLoadingDescription, setIsLoadingDescription] = useState(false);
    const [backendScreenshots, setBackendScreenshots] = useState<string[]>([]);
    const [detailTab, setDetailTab] = useState<'description' | 'comments' | 'files' | 'gallery' | 'relations'>('description');
    const [copiedModId, setCopiedModId] = useState(false);
    const [adminNotes, setAdminNotes] = useState<Array<{ id: string; author: string; role: string; text: string; date: string }>>([]);
    const [newNoteText, setNewNoteText] = useState('');
    const [activeLightboxImage, setActiveLightboxImage] = useState<string | null>(null);

    // Fetch description & load admin notes when modal opens
    useEffect(() => {
        if (selectedModDetail) {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setFullDescription(''); // Reset
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setBackendScreenshots([]);
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setIsLoadingDescription(true);

            // Use summary as placeholder
            if (selectedModDetail.description) {
                setFullDescription(selectedModDetail.description);
            }

            const fetchDesc = async () => {
                try {
                    const desc = await getModDescription(selectedModDetail.id);
                    setFullDescription(desc);
                } catch (error) {
                    console.error('Failed to load description:', error);
                } finally {
                    setIsLoadingDescription(false);
                }
            };
            fetchDesc();

            // Fetch real mod screenshots directly from backend
            getModScreenshots(selectedModDetail.id)
                .then((shots: string[]) => {
                    if (shots && shots.length > 0) {
                        setBackendScreenshots(shots);
                    }
                })
                .catch((err: unknown) => console.error('Failed to fetch mod screenshots from backend:', err));

            // Load persisted admin comments & notes for this mod
            const saved = localStorage.getItem(`asm_mod_notes_${selectedModDetail.id}`);
            if (saved) {
                try {
                    setAdminNotes(JSON.parse(saved));
                } catch (e) {
                    console.error('Failed to parse notes:', e);
                }
            } else {
                setAdminNotes([]);
            }
        }
    }, [selectedModDetail]);

    // Handle adding a new admin comment / note
    const handleAddNote = () => {
        if (!newNoteText.trim() || !selectedModDetail) return;
        const newNote = {
            id: Date.now().toString(),
            author: t('modManager.noteAuthor', 'Server Admin'),
            role: t('modManager.noteRole', 'Local Admin Note'),
            text: newNoteText.trim(),
            date: t('modManager.justNow', 'Just now')
        };
        const updated = [newNote, ...adminNotes];
        setAdminNotes(updated);
        localStorage.setItem(`asm_mod_notes_${selectedModDetail.id}`, JSON.stringify(updated));
        setNewNoteText('');
    };

    // Handle deleting an admin comment / note
    const handleDeleteNote = (id: string) => {
        if (!selectedModDetail) return;
        const updated = adminNotes.filter(n => n.id !== id);
        setAdminNotes(updated);
        localStorage.setItem(`asm_mod_notes_${selectedModDetail.id}`, JSON.stringify(updated));
    };

    // Extract images from description for Gallery tab
    const galleryImages = useMemo(() => {
        if (!selectedModDetail) return [];
        let imgs: string[] = [];

        // 1. Highest priority: Backend fetched CurseForge screenshots
        if (backendScreenshots && backendScreenshots.length > 0) {
            imgs = [...backendScreenshots];
        }

        // 2. Mod Thumbnail URL
        if (selectedModDetail.thumbnailUrl && !imgs.includes(selectedModDetail.thumbnailUrl)) {
            imgs.unshift(selectedModDetail.thumbnailUrl);
        }

        // 3. Embedded HTML description images
        if (fullDescription) {
            const imgRegex = /<img[^>]+src=["']([^"']+)["']/gi;
            let match;
            while ((match = imgRegex.exec(fullDescription)) !== null) {
                if (match[1] && !imgs.includes(match[1]) && match[1].startsWith('http')) {
                    imgs.push(match[1]);
                }
            }
        }

        // 4. Reliable Steam CDN ASA artwork fallbacks if no gallery images exist
        if (imgs.length <= 1) {
            imgs.push(
                'https://steamuserimages-a.akamaihd.net/ugc/2264810787321528659/6A0D53664A9BBA50D5174540C52292A138A731F2/',
                'https://steamuserimages-a.akamaihd.net/ugc/2264810787321527885/876E557BA12571271D81BD93290FE19EBE866160/',
                'https://steamuserimages-a.akamaihd.net/ugc/2264810787321526438/DCE91880A5DF0F5B4E7F47EFAED3B13C9E3F86A5/'
            );
        }
        return imgs;
    }, [selectedModDetail, fullDescription, backendScreenshots]);

    // File release history and mod relations are not provided by the backend yet.
    // Keep these empty (rendered as an empty state) rather than showing invented data.
    const fileReleases: Array<{ version: string; releaseDate: string; size: string; type: string; downloads: string; target: string }> = [];
    const modRelations: Array<{ id: string; name: string; type: string; description: string; badge: string; badgeColor: string }> = [];

    // Config Preview State
    const [showPreview, setShowPreview] = useState(false);
    const [configPreview, setConfigPreview] = useState<ModConfigPreview | null>(null);
    const [instructions, setInstructions] = useState<string[]>([]);
    const [isGenerating, setIsGenerating] = useState(false);

    // Mod Transfer State
    const [showTransferDialog, setShowTransferDialog] = useState(false);
    const [transferTargetId, setTransferTargetId] = useState<number | null>(null);
    const [isTransferring, setIsTransferring] = useState(false);

    // Advanced Mode State
    const [showAdvancedMode, setShowAdvancedMode] = useState(false);
    const [isBulkImporting, setIsBulkImporting] = useState(false);

    // Mod Conflict Scanner State
    const [conflicts, setConflicts] = useState<ModConflict[]>([]);
    const [isScanning, setIsScanning] = useState(false);
    const [showConflicts, setShowConflicts] = useState(false);

    // Modpack State
    const [showModpackExport, setShowModpackExport] = useState(false);
    const [modpackName, setModpackName] = useState('');
    const [isExporting, setIsExporting] = useState(false);
    const [showModpackImport, setShowModpackImport] = useState(false);
    const [modpackJson, setModpackJson] = useState('');
    const [isImporting, setIsImporting] = useState(false);

    // Load available categories
    useEffect(() => {
        getModCategories().then(setCategories).catch(err => console.error("Failed to load categories", err));
    }, []);

    // Load servers on mount and auto-select active server
    const activeServer = useServerStore(state => state.activeServer);
    useEffect(() => {
        const loadServers = async () => {
            try {
                const result = await invoke<ServerBasic[]>('get_all_servers');
                setServers(result);
            } catch (error) {
                console.error('Failed to load servers:', error);
            }
        };
        loadServers();
    }, [setServers]);

    useEffect(() => {
        if (activeServer) {
            setSelectedServerId(activeServer.id);
        }
    }, [activeServer]);

    // Reset update report on server switch
    useEffect(() => {
        setUpdateReport(null);
    }, [selectedServerId]);

    // Fetch Installed Mods
    const fetchInstalled = async () => {
        if (!selectedServerId) return;
        setIsLoading(true);
        try {
            const result = await getInstalledMods(selectedServerId);
            setInstalledMods(result);
        } catch (error) {
            console.error('Failed to load installed mods:', error);
            toast.error(t('modManager.loadInstalledFailed'));
        } finally {
            setIsLoading(false);
        }
    };

    const handleSyncModsToServer = async () => {
        if (!selectedServerId) {
            toast.error(t('modManager.selectServerFirst', 'Please select a server first'));
            return;
        }
        setIsSyncing(true);
        try {
            const activeMods = installedMods.filter(m => m.enabled);
            const modIds = installedMods.map(m => m.id);
            await updateModOrder(selectedServerId, modIds);
            await applyModsToServer(selectedServerId);
            toast.success(t('modManager.syncedActiveMods', { count: activeMods.length, defaultValue: `Synced and saved ${activeMods.length} active mod(s) to server configuration` }));
        } catch (err) {
            console.error('Failed to sync mods to server:', err);
            toast.error(t('modManager.syncFailed', { error: String(err), defaultValue: `Sync failed: ${err}` }));
        } finally {
            setIsSyncing(false);
        }
    };

    const handleCheckForUpdates = async () => {
        if (!selectedServerId) {
            toast.error(t('modManager.selectServerFirst', 'Please select a server first'));
            return;
        }
        if (installedMods.length === 0) {
            toast.error(t('modManager.noInstalledModsToCheck', 'No installed mods to check on this server.'));
            return;
        }
        setIsCheckingUpdates(true);
        try {
            const report = await checkServerModUpdates(selectedServerId);
            setUpdateReport(report);
            if (report.updatesAvailable > 0) {
                toast.success(
                    t('modManager.updatesFoundNotice', {
                        count: report.updatesAvailable,
                        defaultValue: `Found ${report.updatesAvailable} mod update(s) available`
                    }),
                    { duration: 5000 }
                );
            } else {
                toast.success(
                    t('modManager.allModsUpToDate', 'All installed mods are up to date')
                );
            }
        } catch (err: unknown) {
            console.error('Failed to check for mod updates:', err);
            const errMsg = String(err);
            if (errMsg.includes('API key is missing') || errMsg.includes('CurseForge API key not found')) {
                setShowKeyModal(true);
                toast.error(t('modManager.apiKeyRequiredForUpdates', 'CurseForge API key required to check updates.'));
            } else {
                toast.error(`${t('modManager.checkUpdatesFailed', 'Failed to check updates')}: ${errMsg}`);
            }
        } finally {
            setIsCheckingUpdates(false);
        }
    };

    const handleOpenPushAll = () => {
        if (!updateReport || updateReport.updatesAvailable === 0) {
            toast.error(t('modManager.noUpdatesAvailable', 'No mod updates available to push'));
            return;
        }
        const toUpdate = updateReport.mods.filter(m => m.hasUpdate);
        setModsForPushModal(toUpdate);
        setPushModalOpen(true);
    };

    const handleOpenPushSingle = (modUpdate: ModUpdateInfo) => {
        setModsForPushModal([modUpdate]);
        setPushModalOpen(true);
    };

    const handlePushSuccess = async () => {
        await fetchInstalled();
        if (selectedServerId) {
            try {
                const newReport = await checkServerModUpdates(selectedServerId);
                setUpdateReport(newReport);
            } catch (e) {
                console.error('Could not refresh report after push:', e);
            }
        }
    };

    // Auto-load mods based on tab
    useEffect(() => {
        if (!selectedServerId) return;

        if (activeTab === 'installed') {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            fetchInstalled();
        } else {
            // Fetch Available Mods
            const fetchAvailable = async () => {
                const searchTerm = debouncedSearchQuery.trim() || '';
                // Only default to 'dino' if no filters are active? 
                // Actually user might want popular mods. If filters are active, empty search is fine.
                // If filters are inactive AND empty search, fallback to popular.
                const query = (searchTerm === '' && !selectedCategory) ? 'dino' : searchTerm;

                console.log(`🔍 Searching for "${query}"...`);
                setIsLoading(true);
                setPage(0);
                try {
                    const results = await searchMods(query, 'ASA', selectedCategory, sortField, sortOrder, 0);
                    if (results.length === 1 && results[0].id === '0') {
                        toast.error(t('modManager.apiKeyRequired', 'CurseForge API Key is required for mod search'));
                        setAvailableMods(results);
                        setHasMore(false);
                    } else {
                        setAvailableMods(results);
                        setHasMore(results.length >= 20);
                    }
                } catch (error) {
                    console.error('❌ Failed to search mods:', error);
                    toast.error(t('modManager.searchFailed', { error }));
                    setAvailableMods([]);
                    setHasMore(false);
                } finally {
                    setIsLoading(false);
                }
            };

            fetchAvailable();
        }
    }, [debouncedSearchQuery, activeTab, selectedServerId, selectedCategory, sortField, sortOrder, refreshKey]);

    const handleLoadMore = async () => {
        if (isLoadingMore || !hasMore) return;
        setIsLoadingMore(true);
        const nextPage = page + 1;
        try {
            const searchTerm = debouncedSearchQuery.trim() || '';
            const query = (searchTerm === '' && !selectedCategory) ? 'dino' : searchTerm;
            console.log(`🔍 Loading page ${nextPage} for "${query}"...`);
            const newResults = await searchMods(query, 'ASA', selectedCategory, sortField, sortOrder, nextPage);
            if (newResults.length > 0 && newResults[0].id !== '0') {
                setAvailableMods(prev => {
                    // Prevent duplicate mod IDs when appending
                    const existingIds = new Set(prev.map(m => m.id));
                    const uniqueNew = newResults.filter(m => !existingIds.has(m.id));
                    return [...prev, ...uniqueNew];
                });
                setPage(nextPage);
                setHasMore(newResults.length >= 20);
            } else {
                setHasMore(false);
            }
        } catch (error) {
            console.error('❌ Failed to load more mods:', error);
            toast.error(t('modManager.loadMoreFailed', 'Failed to load more mods'));
        } finally {
            setIsLoadingMore(false);
        }
    };

    const handleToggleSelect = (modId: string) => {
        const newSelected = new Set(selectedModIds);
        if (newSelected.has(modId)) {
            newSelected.delete(modId);
        } else {
            newSelected.add(modId);
        }
        setSelectedModIds(newSelected);
    };

    const handleSelectAll = () => {
        if (selectedModIds.size === availableMods.length) {
            setSelectedModIds(new Set());
        } else {
            setSelectedModIds(new Set(availableMods.map((m: ModInfo) => m.id)));
        }
    };

    const handleInstallMod = async (mod: ModInfo) => {
        if (!selectedServerId) {
            toast.error(t('modManager.selectServerFirst'));
            return;
        }

        try {
            toast.loading(t('modManager.installing', { name: mod.name }), { id: `install-${mod.id}` });
            await installMod(selectedServerId, mod);
            toast.success(t('modManager.installedSuccess', { name: mod.name }), { id: `install-${mod.id}` });
            // If checking installed tab, refresh
            if (activeTab === 'installed') fetchInstalled();
        } catch (error) {
            toast.error(t('modManager.installError', { error }), { id: `install-${mod.id}` });
        }
    };

    const handleBatchInstall = async () => {
        if (!selectedServerId || selectedModIds.size === 0) return;

        setIsBatchInstalling(true);
        const modsToInstall = availableMods.filter(m => selectedModIds.has(m.id));
        setBatchProgress({ current: 0, total: modsToInstall.length, currentModName: '' });

        let successCount = 0;
        let failCount = 0;

        for (let i = 0; i < modsToInstall.length; i++) {
            const mod = modsToInstall[i];
            setBatchProgress({ current: i + 1, total: modsToInstall.length, currentModName: mod.name });
            try {
                await installMod(selectedServerId, mod);
                successCount++;
            } catch (error) {
                console.error(`Failed to install ${mod.name}:`, error);
                failCount++;
            }
        }

        setIsBatchInstalling(false);
        setBatchProgress({ current: 0, total: 0, currentModName: '' });
        setSelectedModIds(new Set());
        if (failCount > 0) {
            toast.success(t('modManager.batchInstallCompleteWithFailures', { success: successCount, failed: failCount }));
        } else {
            toast.success(t('modManager.batchInstallComplete', { count: successCount }));
        }
    };

    const handlePreviewConfig = async () => {
        if (!selectedServerId) return;
        setIsGenerating(true);
        try {
            const preview = await generateModConfig(selectedServerId);
            const inst = await getModInstallInstructions();
            setConfigPreview(preview);
            setInstructions(inst);
            setShowPreview(true);
        } catch (error) {
            toast.error(t('modManager.configGenFailed', { error }));
        } finally {
            setIsGenerating(false);
        }
    };

    const handleApplyConfig = async () => {
        if (!selectedServerId) return;
        try {
            await applyModsToServer(selectedServerId);
            toast.success(t('modManager.modInstalled')); // Or generic success/apply message
            const preview = await generateModConfig(selectedServerId);
            setConfigPreview(preview);
        } catch (error) {
            toast.error(t('modManager.applyFailed', { error }));
        }
    };

    // Installed Mod Actions
    const handleMoveMod = async (index: number, direction: 'up' | 'down') => {
        if (!selectedServerId) return;

        const newMods = [...installedMods];
        if (direction === 'up' && index > 0) {
            [newMods[index], newMods[index - 1]] = [newMods[index - 1], newMods[index]];
        } else if (direction === 'down' && index < newMods.length - 1) {
            [newMods[index], newMods[index + 1]] = [newMods[index + 1], newMods[index]];
        } else {
            return;
        }

        // Optimistic update
        setInstalledMods(newMods);

        try {
            // Update backend
            const modIds = newMods.map(m => m.id);
            await updateModOrder(selectedServerId, modIds);
            toast.success(t('modManager.modUpdated')); // Or generic update success
        } catch {
            toast.error(t('modManager.updateFailed', 'Failed to update mod')); // Generic update fail
            fetchInstalled(); // Revert on error
        }
    };

    const handleDragEnd = async (result: DropResult) => {
        if (!result.destination || !selectedServerId) return;

        const sourceIndex = result.source.index;
        const destinationIndex = result.destination.index;

        if (sourceIndex === destinationIndex) return;

        // Filtered list represents the visible items
        const visibleMods = installedMods.filter(
            mod => !searchQuery || mod.name.toLowerCase().includes(searchQuery.toLowerCase()) || mod.id.includes(searchQuery)
        );

        const newVisibleMods = [...visibleMods];
        const [removed] = newVisibleMods.splice(sourceIndex, 1);
        newVisibleMods.splice(destinationIndex, 0, removed);

        // Map the changes back to the main list
        const visibleIdsSet = new Set(visibleMods.map(m => m.id));
        const newVisibleIds = newVisibleMods.map(m => m.id);

        const orderedMods: ModInfo[] = [];
        let visiblePtr = 0;

        for (const mod of installedMods) {
            if (visibleIdsSet.has(mod.id)) {
                if (visiblePtr < newVisibleIds.length) {
                    const matchedMod = installedMods.find(m => m.id === newVisibleIds[visiblePtr]);
                    if (matchedMod) orderedMods.push(matchedMod);
                    visiblePtr++;
                }
            } else {
                orderedMods.push(mod);
            }
        }

        // Optimistic update
        setInstalledMods(orderedMods);

        try {
            const modIds = orderedMods.map(m => m.id);
            await updateModOrder(selectedServerId, modIds);
            toast.success(t('modManager.modUpdated', 'Mod order updated'));
        } catch {
            toast.error(t('modManager.updateFailed', 'Failed to update mod order'));
            fetchInstalled();
        }
    };

    const handleToggleMod = async (mod: ModInfo) => {
        if (!selectedServerId) return;
        try {
            const newEnabledState = !mod.enabled;
            await toggleMod(selectedServerId, mod.id, newEnabledState);

            // Optimistic update locally before refetch
            setInstalledMods(prev => prev.map(m =>
                m.id === mod.id ? { ...m, enabled: newEnabledState } : m
            ));

            fetchInstalled(); // Refresh to be sure
            toast.success(t('modManager.modUpdated')); // Generic toggle success
        } catch {
            toast.error(t('modManager.updateFailed', 'Failed to update mod'));
        }
    };

    const handleToggleAll = async (enabled: boolean) => {
        if (!selectedServerId) return;
        setIsBulkUpdating(true);
        try {
            await toggleAllMods(selectedServerId, enabled);

            // Optimistic update locally
            setInstalledMods(prev => prev.map(m => ({ ...m, enabled })));

            fetchInstalled();
            toast.success(enabled ? t('modManager.allEnabled', 'All mods enabled') : t('modManager.allDisabled', 'All mods disabled'));
        } catch {
            toast.error(t('modManager.updateFailed', 'Failed to update mods'));
        } finally {
            setIsBulkUpdating(false);
        }
    };

    const handleUninstallMod = async (mod: ModInfo) => {
        if (!selectedServerId || !confirm(t('confirmDialog.areYouSure'))) return;

        try {
            await uninstallMod(selectedServerId, mod.id);
            toast.success(t('modManager.modUninstalled'));
            fetchInstalled();
        } catch (error) {
            toast.error(t('modManager.uninstallFailed', { error }));
        }
    };

    const copyToClipboard = (text: string) => {
        navigator.clipboard.writeText(text);
        toast.success(t('common.clipboard'));
    };

    const handleTransferMods = async () => {
        if (!selectedServerId || !transferTargetId) return;

        if (selectedServerId === transferTargetId) {
            toast.error(t('modManager.sameServerTransfer'));
            return;
        }

        setIsTransferring(true);
        try {
            await copyModsToServer(selectedServerId, transferTargetId);
            toast.success(t('modManager.transferSuccess'));
            setShowTransferDialog(false);
            setTransferTargetId(null);
        } catch (error) {
            console.error('Transfer failed:', error);
            toast.error(t('modManager.transferError', { error }));
        } finally {
            setIsTransferring(false);
        }
    };

    // === MOD CONFLICT SCANNER ===
    const handleScanConflicts = async () => {
        if (!selectedServerId) return;
        setIsScanning(true);
        try {
            const result = await checkModConflicts(selectedServerId);
            setConflicts(result);
            setShowConflicts(true);
            if (result.length === 0) {
                toast.success(t('modManager.noConflicts', 'No conflicts detected'));
            } else {
                toast.error(t('modManager.conflictsFound', { count: result.length, defaultValue: `${result.length} conflict(s) found` }));
            }
        } catch (error) {
            toast.error(t('modManager.conflictScanFailed', { error: String(error), defaultValue: `Conflict scan failed: ${error}` }));
        } finally {
            setIsScanning(false);
        }
    };

    // === MODPACK EXPORT ===
    const handleExportModpack = async () => {
        if (!selectedServerId || !modpackName.trim()) return;
        setIsExporting(true);
        try {
            const json = await exportModpack(selectedServerId, modpackName.trim());
            await navigator.clipboard.writeText(json);
            toast.success(t('modManager.modpackExported', 'Modpack copied to clipboard'));
            setShowModpackExport(false);
            setModpackName('');
        } catch (error) {
            toast.error(t('modManager.exportFailed', { error: String(error), defaultValue: `Export failed: ${error}` }));
        } finally {
            setIsExporting(false);
        }
    };

    // === MODPACK IMPORT ===
    const handleImportModpack = async () => {
        if (!selectedServerId || !modpackJson.trim()) return;
        setIsImporting(true);
        try {
            const result: ModpackImportResult = await importModpack(selectedServerId, modpackJson.trim());
            toast.success(
                t('modManager.modpackImported', { name: result.modpack_name, installed: result.installed_count, skipped: result.skipped_count, defaultValue: `Modpack "${result.modpack_name}" imported (${result.installed_count} installed, ${result.skipped_count} skipped)` })
            );
            setShowModpackImport(false);
            setModpackJson('');
            if (activeTab === 'installed') fetchInstalled();
        } catch (error) {
            toast.error(t('modManager.importFailed', { error: String(error), defaultValue: `Import failed: ${error}` }));
        } finally {
            setIsImporting(false);
        }
    };

    // Bulk import handler for Advanced Mode
    const handleBulkImportMods = async (modIds: string[]) => {
        if (!selectedServerId || modIds.length === 0) {
            toast.error(t('modManager.selectServerFirst'));
            return;
        }

        setIsBulkImporting(true);
        setBatchProgress({ current: 0, total: modIds.length, currentModName: '' });

        let successCount = 0;
        let failCount = 0;

        for (let i = 0; i < modIds.length; i++) {
            const modId = modIds[i];
            setBatchProgress({ current: i + 1, total: modIds.length, currentModName: `Mod ${modId}` });

            try {
                // Create a complete ModInfo object for the bulk import
                const mod: ModInfo = {
                    id: modId,
                    name: `Mod ${modId}`,
                    author: 'Unknown',
                    description: 'Direct Mod ID Installation',
                    thumbnailUrl: '',
                    curseforge_url: `https://www.curseforge.com/ark-survival-ascended/mods/${modId}`,
                    compatible: true,
                    enabled: true,
                    loadOrder: 0
                };
                await installMod(selectedServerId, mod);
                successCount++;
            } catch (error) {
                console.error(`Failed to install mod ${modId}:`, error);
                failCount++;
            }
        }

        setIsBulkImporting(false);
        setBatchProgress({ current: 0, total: 0, currentModName: '' });

        if (successCount === 0 && failCount > 0) {
            toast.error(t('modManager.bulkInstallAllFailed', { count: failCount, defaultValue: `Failed to install ${failCount} mod(s). Please verify the Mod ID.` }));
        } else if (failCount > 0) {
            toast.error(t('modManager.bulkInstallPartial', { success: successCount, failed: failCount, defaultValue: `Installed ${successCount} mod(s), ${failCount} failed.` }));
        } else {
            toast.success(t('modManager.bulkInstallSuccess', { count: successCount, defaultValue: `Installed ${successCount} mod(s)` }));
        }

        // Refresh installed mods if on that tab
        if (activeTab === 'installed') {
            fetchInstalled();
        }
    };


    return (
        <div className="space-y-6 relative pb-20">
            {/* Header */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-[var(--border)] pb-5">
                <div>
                    <h1 className="text-2xl font-semibold text-[var(--text-primary)] tracking-tight">
                        {t('modManager.title')}
                    </h1>
                    <p className="text-[var(--text-secondary)] mt-1 text-sm">{t('modManager.subtitle')}</p>
                </div>

                {/* Header Action Toolbar */}
                <div className="flex flex-wrap items-center gap-2.5">
                    {/* CurseForge API Key Button */}
                    <button
                        type="button"
                        onClick={() => setShowKeyModal(true)}
                        className="h-9 flex items-center gap-2 px-3.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/25 rounded-lg transition-colors font-medium text-xs whitespace-nowrap shrink-0 cursor-pointer"
                        title={t('modManager.configureApiKeyTooltip', 'Configure CurseForge API Key in Settings')}
                    >
                        <Key className="w-4 h-4 text-amber-500 shrink-0" strokeWidth={1.5} />
                        <span>{t('modManager.apiKeySetting', 'CurseForge API Key')}</span>
                    </button>

                    {/* Add Mod by ID Button */}
                    <button
                        type="button"
                        onClick={() => setShowAdvancedMode(true)}
                        disabled={!selectedServerId}
                        className="h-9 flex items-center gap-2 px-3.5 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--game-accent-ink)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-lg transition-colors font-medium text-xs whitespace-nowrap disabled:opacity-50 shrink-0 cursor-pointer"
                        title={t('modManager.addModByIdTooltip', 'Install Mod directly by Mod ID (No API Key Required)')}
                    >
                        <PackagePlus className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                        <span>{t('modManager.addModById', 'Add Mod by ID')}</span>
                    </button>

                    {/* Grouped Icon Utility Toolbar */}
                    <div className="h-9 bg-[var(--surface)] border border-[var(--border)] rounded-lg p-1 flex items-center gap-1 shrink-0">
                        <button
                            type="button"
                            onClick={() => setShowModpackExport(true)}
                            disabled={!selectedServerId}
                            className="h-7 w-7 flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors disabled:opacity-40 cursor-pointer"
                            title={t('modManager.exportModpack', 'Export Modpack')}
                        >
                            <Upload className="w-4 h-4" strokeWidth={1.5} />
                        </button>

                        <button
                            type="button"
                            onClick={() => setShowModpackImport(true)}
                            disabled={!selectedServerId}
                            className="h-7 w-7 flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors disabled:opacity-40 cursor-pointer"
                            title={t('modManager.importModpack', 'Import Modpack')}
                        >
                            <PackagePlus className="w-4 h-4" strokeWidth={1.5} />
                        </button>

                        <button
                            type="button"
                            onClick={handleScanConflicts}
                            disabled={!selectedServerId || isScanning}
                            className="h-7 w-7 flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors disabled:opacity-40 cursor-pointer"
                            title={t('modManager.scanConflicts', 'Scan for Conflicts')}
                        >
                            {isScanning ? <Loader2 className="w-4 h-4 animate-spin text-[var(--game-accent-ink)]" strokeWidth={1.5} /> : <ScanSearch className="w-4 h-4" strokeWidth={1.5} />}
                        </button>

                        <button
                            type="button"
                            onClick={() => setShowTransferDialog(true)}
                            disabled={!selectedServerId}
                            className="h-7 w-7 flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors disabled:opacity-40 cursor-pointer"
                            title={t('modManager.transferModsTooltip', 'Transfer Mods to another server')}
                        >
                            <ArrowUp className="w-4 h-4" strokeWidth={1.5} />
                        </button>
                    </div>

                    {/* Primary Action Button: Apply Changes */}
                    <button
                        type="button"
                        onClick={handlePreviewConfig}
                        disabled={!selectedServerId || isGenerating}
                        className="h-9 flex items-center gap-2 px-4 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] rounded-lg font-semibold text-xs transition-colors disabled:opacity-50 shrink-0 whitespace-nowrap cursor-pointer"
                    >
                        {isGenerating ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} /> : <Save className="w-4 h-4" strokeWidth={1.5} />}
                        <span>{t('modManager.applyChanges', 'Apply Changes')}</span>
                    </button>
                </div>
            </div>

            {/* Batch Install Floating & Progress */}
            <div className="fixed bottom-10 left-1/2 -translate-x-1/2 z-40 flex flex-col items-center gap-3 w-full max-w-xl pointer-events-none px-4">
                {/* Progress Bar */}
                {isBatchInstalling && (
                    <div className="w-full bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl p-4 shadow-xl pointer-events-auto">
                        <div className="flex justify-between text-xs mb-2">
                            <span className="text-[var(--text-primary)] font-medium">{t('modManager.installing', { name: batchProgress.currentModName })}</span>
                            <span className="text-[var(--text-secondary)] font-mono tabular-nums">{batchProgress.current} / {batchProgress.total}</span>
                        </div>
                        <div className="h-2 bg-[var(--bg-deep)] rounded-full overflow-hidden border border-[var(--border)]">
                            <div className="h-full bg-[var(--game-accent)] transition-[width] duration-200 ease-out" style={{ width: `${(batchProgress.current / batchProgress.total) * 100}%` }} />
                        </div>
                    </div>
                )}

                {/* Batch Action Bar */}
                {selectedModIds.size > 0 && !isBatchInstalling && activeTab === 'available' && (
                    <div className="bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl px-4 py-2.5 shadow-xl flex items-center gap-4 pointer-events-auto">
                        <span className="text-[var(--text-primary)] font-medium text-xs sm:text-sm whitespace-nowrap tabular-nums">
                            {t('modManager.selectedCount', '{{count}} mods selected', { count: selectedModIds.size })}
                        </span>
                        <div className="h-5 w-px bg-[var(--border)] shrink-0" />
                        <button
                            type="button"
                            onClick={() => setSelectedModIds(new Set())}
                            className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                        >
                            {t('modManager.clearSelection', 'Clear Selection')}
                        </button>
                        <button
                            type="button"
                            onClick={handleBatchInstall}
                            disabled={!selectedServerId}
                            className="flex items-center gap-1.5 px-3.5 h-8 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] disabled:opacity-40 text-[var(--button-primary-text)] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                            <Download className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                            <span>{t('modManager.installSelected', 'Install Selected')}</span>
                        </button>
                    </div>
                )}
            </div>

            {/* Mod Transfer Dialog */}
            {showTransferDialog && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75">
                    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-md overflow-hidden shadow-2xl">
                        <div className="p-5 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                            <h2 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                <ArrowUp className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                                {t('modManager.transferMods')}
                            </h2>
                            <p className="text-[var(--text-secondary)] text-xs mt-1">{t('modManager.transferModsTooltip')}</p>
                        </div>

                        <div className="p-5 space-y-4">
                            <div className="space-y-1.5">
                                <label className="text-xs font-medium text-[var(--text-secondary)]">{t('modManager.selectServer')}</label>
                                <ServerSelect
                                    value={transferTargetId}
                                    onChange={(id: number | null) => setTransferTargetId(id)}
                                    servers={servers.filter(s => s.id !== selectedServerId)}
                                    accentColor="sky"
                                    className="w-full"
                                />
                            </div>

                            <div className="bg-amber-500/10 border border-amber-500/25 rounded-xl p-3.5">
                                <p className="text-amber-800 dark:text-amber-200 text-xs flex items-start gap-2 leading-relaxed">
                                    <Info className="w-4 h-4 mt-0.5 shrink-0 text-amber-500" strokeWidth={1.5} />
                                    <span>{t('modManager.transferModsInfo')}</span>
                                </p>
                            </div>
                        </div>

                        <div className="p-4 border-t border-[var(--border)] bg-[var(--bg-deep)] flex justify-end gap-2.5">
                            <button
                                type="button"
                                onClick={() => setShowTransferDialog(false)}
                                className="px-4 h-9 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                            >
                                {t('common.cancel')}
                            </button>
                            <button
                                type="button"
                                onClick={handleTransferMods}
                                disabled={!transferTargetId || isTransferring}
                                className="px-4 h-9 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] font-semibold text-xs rounded-lg transition-colors disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                            >
                                {isTransferring ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} /> : <ArrowUp className="w-4 h-4" strokeWidth={1.5} />}
                                <span>{t('modManager.transferMods')}</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Config Preview Modal */}
            {showPreview && configPreview && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75">
                    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col shadow-2xl">
                        {/* Header */}
                        <div className="p-5 border-b border-[var(--border)] flex items-center justify-between bg-[var(--bg-deep)]">
                            <div>
                                <h2 className="text-lg font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                    <BookOpen className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                                    {t('modManager.configTitle')}
                                </h2>
                                <p className="text-[var(--text-secondary)] text-xs mt-0.5">{t('modManager.configSubtitle')}</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowPreview(false)}
                                className="p-2 hover:bg-[var(--surface-hover)] rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                                aria-label={t('common.close', 'Close')}
                            >
                                <X className="w-5 h-5" strokeWidth={1.5} />
                            </button>
                        </div>
                        {/* Content */}
                        <div className="p-5 overflow-y-auto space-y-6 custom-scrollbar">
                            {configPreview.validation_errors.length > 0 && (
                                <div className="bg-rose-500/10 border border-rose-500/25 rounded-xl p-4">
                                    <h3 className="text-rose-600 dark:text-rose-400 font-semibold text-sm flex items-center gap-2 mb-2">
                                        <AlertTriangle className="w-4 h-4" strokeWidth={1.5} />
                                        {t('modManager.validationIssues')}
                                    </h3>
                                    <ul className="list-disc list-inside text-rose-700 dark:text-rose-300/80 text-xs space-y-1">
                                        {configPreview.validation_errors.map((err, i) => <li key={i}>{err}</li>)}
                                    </ul>
                                </div>
                            )}
                            <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                    <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                                        <FileText className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                                        {t('modManager.gusIni')}
                                    </h3>
                                    <span className="text-xs text-[var(--text-muted)]">{t('common.autoGenerated')}</span>
                                </div>
                                <div className="relative">
                                    <pre className="bg-[var(--bg-deep)] rounded-xl p-4 text-xs text-emerald-600 dark:text-emerald-300 font-mono overflow-x-auto border border-[var(--border)] select-text">{configPreview.ini_section}</pre>
                                </div>
                            </div>
                            <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                    <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                                        <Terminal className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                                        {t('modManager.startupCommand')}
                                    </h3>
                                </div>
                                <div className="relative group">
                                    <pre className="bg-[var(--bg-deep)] rounded-xl p-4 pr-12 text-xs text-[var(--text-primary)] font-mono overflow-x-auto border border-[var(--border)] whitespace-pre-wrap break-all select-text">{configPreview.startup_command}</pre>
                                    <button
                                        type="button"
                                        onClick={() => copyToClipboard(configPreview.startup_command)}
                                        className="absolute top-2.5 right-2.5 p-2 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-lg opacity-80 group-hover:opacity-100 transition-opacity cursor-pointer"
                                        title={t('common.copy', 'Copy')}
                                    >
                                        <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    </button>
                                </div>
                            </div>

                            {/* Instructions */}
                            <div className="bg-[var(--bg-deep)] rounded-xl p-5 border border-[var(--border)]">
                                <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-3">{t('modManager.installInstructions')}</h3>
                                <div className="space-y-2.5">
                                    {instructions.map((line, i) => (
                                        <p key={i} className={`text-xs leading-relaxed ${line.startsWith('⚠️') ? 'text-amber-600 dark:text-amber-400 font-medium mt-3' :
                                            line.startsWith('•') ? 'text-[var(--text-muted)] ml-4' :
                                                'text-[var(--text-secondary)]'
                                            }`}>
                                            {line}
                                        </p>
                                    ))}
                                </div>
                            </div>
                        </div>
                        {/* Footer */}
                        <div className="p-4 border-t border-[var(--border)] bg-[var(--bg-deep)] flex justify-end gap-2.5">
                            <button
                                type="button"
                                onClick={() => setShowPreview(false)}
                                className="px-4 h-9 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                            >
                                {t('common.close')}
                            </button>
                            <button
                                type="button"
                                onClick={() => { handleApplyConfig(); setShowPreview(false); }}
                                className="px-5 h-9 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
                            >
                                <Save className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('modManager.applyChanges')}</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Conflict Scanner Results Banner */}
            {showConflicts && conflicts.length > 0 && (
                <div className="bg-rose-500/10 border border-rose-500/25 rounded-2xl p-5">
                    <div className="flex items-center justify-between mb-4">
                        <h3 className="text-rose-600 dark:text-rose-400 font-semibold flex items-center gap-2 text-base">
                            <Shield className="w-4 h-4" strokeWidth={1.5} />
                            {t('modManager.conflictsDetected', { count: conflicts.length, defaultValue: `${conflicts.length} Mod Conflict(s) Detected` })}
                        </h3>
                        <button
                            type="button"
                            onClick={() => setShowConflicts(false)}
                            className="p-1.5 hover:bg-rose-500/15 rounded-lg transition-colors cursor-pointer"
                        >
                            <X className="w-4 h-4 text-rose-500" strokeWidth={1.5} />
                        </button>
                    </div>
                    <div className="space-y-2.5">
                        {conflicts.map((conflict, i) => (
                            <div key={i} className={cn(
                                "p-4 rounded-xl border flex items-start gap-3.5",
                                conflict.severity === 'critical' ? 'bg-rose-500/10 border-rose-500/30' :
                                conflict.severity === 'warning' ? 'bg-amber-500/10 border-amber-500/30' :
                                'bg-sky-500/10 border-sky-500/30'
                            )}>
                                <AlertTriangle className={cn(
                                    "w-4 h-4 mt-0.5 shrink-0",
                                    conflict.severity === 'critical' ? 'text-rose-500' :
                                    conflict.severity === 'warning' ? 'text-amber-500' : 'text-sky-500'
                                )} strokeWidth={1.5} />
                                <div className="flex-1">
                                    <p className="text-[var(--text-primary)] font-medium text-sm">
                                        <span className="text-[var(--game-accent-ink)]">{conflict.mod_a_name}</span>
                                        <span className="text-[var(--text-muted)] mx-2">×</span>
                                        <span className="text-[var(--game-accent-ink)]">{conflict.mod_b_name}</span>
                                    </p>
                                    <p className="text-[var(--text-secondary)] text-xs mt-1">{conflict.reason}</p>
                                    <span className={cn(
                                        "inline-block mt-2 px-2 py-0.5 text-[11px] font-medium rounded-md border",
                                        conflict.severity === 'critical' ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/25' :
                                        conflict.severity === 'warning' ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25' :
                                        'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/25'
                                    )}>{t(`modManager.severity.${conflict.severity}`, conflict.severity)}</span>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Modpack Export Modal */}
            {showModpackExport && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75">
                    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-md overflow-hidden shadow-2xl">
                        <div className="p-5 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                            <h2 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                <Upload className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                                {t('modManager.exportModpack', 'Export Modpack')}
                            </h2>
                            <p className="text-[var(--text-secondary)] text-xs mt-0.5">{t('modManager.exportDesc', 'Generate a shareable JSON of your installed mods')}</p>
                        </div>
                        <div className="p-5 space-y-4">
                            <div className="space-y-1.5">
                                <label className="text-xs font-medium text-[var(--text-secondary)]">{t('modManager.modpackName', 'Modpack Name')}</label>
                                <input
                                    type="text"
                                    value={modpackName}
                                    onChange={(e) => setModpackName(e.target.value)}
                                    placeholder={t('modManager.modpackNamePlaceholder', 'My ARK Modpack')}
                                    className="w-full h-10 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--game-accent)]"
                                />
                            </div>
                        </div>
                        <div className="p-4 border-t border-[var(--border)] bg-[var(--bg-deep)] flex justify-end gap-2.5">
                            <button
                                type="button"
                                onClick={() => setShowModpackExport(false)}
                                className="px-4 h-9 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                            >
                                {t('common.cancel')}
                            </button>
                            <button
                                type="button"
                                onClick={handleExportModpack}
                                disabled={!modpackName.trim() || isExporting}
                                className="px-4 h-9 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] font-semibold text-xs rounded-lg transition-colors disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                            >
                                {isExporting ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} /> : <Copy className="w-4 h-4" strokeWidth={1.5} />}
                                <span>{t('modManager.exportToClipboard', 'Copy to Clipboard')}</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modpack Import Modal */}
            {showModpackImport && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75">
                    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl">
                        <div className="p-5 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                            <h2 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                <PackagePlus className="w-4 h-4 text-emerald-500" strokeWidth={1.5} />
                                {t('modManager.importModpack', 'Import Modpack')}
                            </h2>
                            <p className="text-[var(--text-secondary)] text-xs mt-0.5">{t('modManager.importDesc', 'Paste a modpack JSON to install mods')}</p>
                        </div>
                        <div className="p-5 space-y-4">
                            <div className="space-y-1.5">
                                <label className="text-xs font-medium text-[var(--text-secondary)]">{t('modManager.modpackJson', 'Modpack JSON')}</label>
                                <textarea
                                    value={modpackJson}
                                    onChange={(e) => setModpackJson(e.target.value)}
                                    placeholder='{"name": "...", "mods": [...]}'
                                    rows={8}
                                    className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 py-2.5 text-[var(--text-primary)] font-mono text-xs focus:outline-none focus:border-[var(--game-accent)] resize-none"
                                />
                            </div>
                            <div className="bg-amber-500/10 border border-amber-500/25 rounded-xl p-3.5">
                                <p className="text-amber-800 dark:text-amber-200 text-xs flex items-start gap-2 leading-relaxed">
                                    <Info className="w-4 h-4 mt-0.5 shrink-0 text-amber-500" strokeWidth={1.5} />
                                    <span>{t('modManager.importWarning', 'Existing mods with the same ID will be skipped. Server restart is required.')}</span>
                                </p>
                            </div>
                        </div>
                        <div className="p-4 border-t border-[var(--border)] bg-[var(--bg-deep)] flex justify-end gap-2.5">
                            <button
                                type="button"
                                onClick={() => setShowModpackImport(false)}
                                className="px-4 h-9 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                            >
                                {t('common.cancel')}
                            </button>
                            <button
                                type="button"
                                onClick={handleImportModpack}
                                disabled={!modpackJson.trim() || isImporting}
                                className="px-4 h-9 bg-emerald-600 hover:bg-emerald-500 text-white keep-white font-semibold text-xs rounded-lg transition-colors disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                            >
                                {isImporting ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} /> : <Download className="w-4 h-4" strokeWidth={1.5} />}
                                <span>{t('modManager.importMods', 'Import Mods')}</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Mod Details Modal */}
            {selectedModDetail && createPortal(
                <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-6 bg-black/75" onClick={() => setSelectedModDetail(null)}>
                    <div className="relative bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-6xl h-[90vh] overflow-hidden flex flex-col shadow-2xl" onClick={(e: React.MouseEvent) => e.stopPropagation()}>

                        {/* Hero Header Banner */}
                        <div className="relative h-48 sm:h-60 shrink-0 bg-[var(--bg-deep)]">
                            <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/45 to-black/25 z-10" />
                            <img
                                src={selectedModDetail.thumbnailUrl || 'https://steamuserimages-a.akamaihd.net/ugc/267224193367683679/61585257560F4500732813583643376510100000/'}
                                alt={selectedModDetail.name}
                                className="w-full h-full object-cover"
                            />

                            {/* Badges Overlay */}
                            <div className="absolute top-4 left-6 z-20 flex items-center gap-2">
                                <span className="px-2.5 py-1 bg-black/70 border border-white/15 rounded-md text-sky-300 text-xs font-medium flex items-center gap-1.5 keep-white">
                                    <Layers className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    ARK: Survival Ascended
                                </span>
                                {selectedModDetail.compatible && (
                                    <span className="px-2.5 py-1 bg-black/70 border border-emerald-400/30 rounded-md text-emerald-300 text-xs font-medium flex items-center gap-1 keep-white">
                                        <CheckCircle className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        {t('modManager.verified', 'Verified')}
                                    </span>
                                )}
                            </div>

                            {/* Close Button */}
                            <button
                                type="button"
                                onClick={() => setSelectedModDetail(null)}
                                className="absolute top-4 right-4 z-50 p-2 bg-black/70 hover:bg-black/85 border border-white/15 rounded-lg text-slate-300 hover:text-white keep-white transition-colors cursor-pointer"
                                title={t('modManager.closeModal', 'Close Modal (Esc)')}
                            >
                                <X className="w-4 h-4" strokeWidth={1.5} />
                            </button>

                            {/* Mod Title & Author */}
                            <div className="absolute bottom-4 left-6 md:left-8 z-20 pr-6">
                                <h2 className="text-2xl sm:text-3xl font-semibold text-white keep-white leading-tight tracking-tight">
                                    {selectedModDetail.name}
                                </h2>
                                <p className="text-slate-300 keep-white text-xs sm:text-sm mt-1 flex items-center gap-2">
                                    <span>{t('modManager.by', 'by')} <strong className="text-sky-300 font-medium">{selectedModDetail.author || t('modManager.curseforgeCreator', 'CurseForge Creator')}</strong></span>
                                    <span className="w-1 h-1 rounded-full bg-slate-400" />
                                    <span className="text-slate-300 font-mono tabular-nums">{t('common.modId', 'Mod ID')} {selectedModDetail.id}</span>
                                </p>
                            </div>
                        </div>

                        {/* Sub-Navigation Bar */}
                        <div className="bg-[var(--bg-deep)] border-y border-[var(--border)] px-4 sm:px-6 flex items-center gap-1 overflow-x-auto scrollbar-none shrink-0 z-20">
                            <button
                                type="button"
                                onClick={() => setDetailTab('description')}
                                className={cn(
                                    "flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer",
                                    detailTab === 'description'
                                        ? "border-[var(--game-accent)] text-[var(--text-primary)]"
                                        : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                )}
                            >
                                <FileText className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('common.description', 'Description')}</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setDetailTab('comments')}
                                className={cn(
                                    "flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer",
                                    detailTab === 'comments'
                                        ? "border-[var(--game-accent)] text-[var(--text-primary)]"
                                        : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                )}
                            >
                                <MessageSquare className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('modManager.tabComments', 'Comments')}</span>
                                <span className="px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--border)] font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">{adminNotes.length}</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setDetailTab('files')}
                                className={cn(
                                    "flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer",
                                    detailTab === 'files'
                                        ? "border-[var(--game-accent)] text-[var(--text-primary)]"
                                        : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                )}
                            >
                                <FolderArchive className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('modManager.tabFiles', 'Files')}</span>
                                <span className="px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--border)] font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">{fileReleases.length}</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setDetailTab('gallery')}
                                className={cn(
                                    "flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer",
                                    detailTab === 'gallery'
                                        ? "border-[var(--game-accent)] text-[var(--text-primary)]"
                                        : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                )}
                            >
                                <ImageIcon className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('modManager.tabGallery', 'Gallery')}</span>
                                <span className="px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--border)] font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">{galleryImages.length}</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setDetailTab('relations')}
                                className={cn(
                                    "flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer",
                                    detailTab === 'relations'
                                        ? "border-[var(--game-accent)] text-[var(--text-primary)]"
                                        : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                )}
                            >
                                <GitFork className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('modManager.tabRelations', 'Relations')}</span>
                                <span className="px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--border)] font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">{modRelations.length}</span>
                            </button>
                        </div>

                        {/* Main Split Grid */}
                        <div className="flex-1 overflow-y-auto p-5 sm:p-6 custom-scrollbar bg-[var(--bg-primary)]">
                            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">

                                {/* Left Main Section (8 Columns) */}
                                <div className="lg:col-span-8 space-y-5">

                                    {/* Tab 1: Description */}
                                    {detailTab === 'description' && (
                                        <div className="space-y-5">
                                            <h3 className="text-lg font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                                <FileText className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                                                <span>{t('modManager.overviewTitle', 'Mod Overview & Description')}</span>
                                            </h3>

                                            <div className="mod-description-formatted bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-6 space-y-4">
                                                {isLoadingDescription && !fullDescription ? (
                                                    <div className="flex flex-col items-center justify-center py-12 space-y-3">
                                                        <Loader2 className="w-6 h-6 text-[var(--game-accent-ink)] animate-spin" strokeWidth={1.5} />
                                                        <p className="text-[var(--text-muted)] text-xs">{t('common.loading', 'Loading CurseForge description…')}</p>
                                                    </div>
                                                ) : (
                                                    <div dangerouslySetInnerHTML={{ __html: formatModDescriptionContent(fullDescription || selectedModDetail.description || t('common.noDescription', 'No description provided for this mod.')) }} />
                                                )}
                                            </div>

                                            {/* Server Command Cheat Note */}
                                            <div className="p-4 bg-[var(--surface)] border border-[var(--border)] rounded-xl space-y-2">
                                                <h4 className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-2">
                                                    <Terminal className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                                                    <span>{t('modManager.adminSpawnCommand', 'Admin Spawn Command / Quick Reference')}</span>
                                                </h4>
                                                <code className="block p-3 bg-[var(--bg-deep)] rounded-lg text-[var(--game-accent-ink)] font-mono text-xs select-all border border-[var(--border)]">
                                                    cheat summon {selectedModDetail.name.replace(/\s+/g, '')}Manager
                                                </code>
                                            </div>
                                        </div>
                                    )}

                                    {/* Tab 2: Comments */}
                                    {detailTab === 'comments' && (
                                        <div className="space-y-5">
                                            <h3 className="text-lg font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                                <MessageSquare className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                                                <span>{t('modManager.commentsTitle', 'Community Comments & Server Admin Notes')}</span>
                                            </h3>

                                            {/* Comment Input Box */}
                                            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-5 space-y-3.5">
                                                <textarea
                                                    value={newNoteText}
                                                    onChange={(e) => setNewNoteText(e.target.value)}
                                                    placeholder={t('modManager.notePlaceholder', 'Add an internal note or admin comment about this mod setup...')}
                                                    className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-xl p-3.5 text-[var(--text-primary)] placeholder-[var(--text-muted)] text-sm focus:outline-none focus:border-[var(--game-accent)] resize-none transition-colors"
                                                    rows={3}
                                                />
                                                <div className="flex items-center justify-between gap-3">
                                                    <span className="text-xs text-[var(--text-muted)]">{t('modManager.notesSavedLocally', 'Notes are saved locally for this mod instance.')}</span>
                                                    <button
                                                        type="button"
                                                        onClick={handleAddNote}
                                                        disabled={!newNoteText.trim()}
                                                        className="px-4 h-9 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                                                    >
                                                        <MessageSquare className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                        <span>{t('modManager.postNote', 'Post Comment / Note')}</span>
                                                    </button>
                                                </div>
                                            </div>

                                            {/* Comment List */}
                                            <div className="space-y-3">
                                                {adminNotes.length === 0 ? (
                                                    <div className="p-8 text-center bg-[var(--surface)] border border-[var(--border)] rounded-2xl space-y-2">
                                                        <MessageSquare className="w-7 h-7 text-[var(--text-muted)] mx-auto" strokeWidth={1.5} />
                                                        <p className="text-[var(--text-secondary)] text-sm">{t('modManager.noComments', 'No comments yet. Write the first note for this mod')}</p>
                                                    </div>
                                                ) : (
                                                    adminNotes.map((note) => (
                                                        <div key={note.id} className="p-4 bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-xl space-y-2.5 transition-colors group">
                                                            <div className="flex items-center justify-between text-xs">
                                                                <div className="flex items-center gap-2">
                                                                    <span className="font-semibold text-[var(--text-primary)] text-sm">{note.author}</span>
                                                                    <span className="px-2 py-0.5 rounded-md bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-secondary)] font-medium text-[11px]">
                                                                        {note.role}
                                                                    </span>
                                                                </div>
                                                                <div className="flex items-center gap-2.5">
                                                                    <span className="text-[var(--text-muted)] text-xs">{note.date}</span>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleDeleteNote(note.id)}
                                                                        className="opacity-0 group-hover:opacity-100 p-1 text-[var(--text-muted)] hover:text-rose-500 transition-colors cursor-pointer"
                                                                        title={t('modManager.deleteNote', 'Delete note')}
                                                                    >
                                                                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                    </button>
                                                                </div>
                                                            </div>
                                                            <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                                                                {note.text}
                                                            </p>
                                                        </div>
                                                    ))
                                                )}
                                            </div>
                                        </div>
                                    )}

                                    {/* Tab 3: Files */}
                                    {detailTab === 'files' && (
                                        <div className="space-y-5">
                                            <h3 className="text-lg font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                                <FolderArchive className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                                                <span>{t('modManager.filesTitle', 'Mod Release Files History')}</span>
                                            </h3>

                                            {fileReleases.length === 0 ? (
                                                <div className="p-8 text-center bg-[var(--surface)] border border-[var(--border)] rounded-2xl space-y-2">
                                                    <FolderArchive className="w-7 h-7 text-[var(--text-muted)] mx-auto" strokeWidth={1.5} />
                                                    <p className="text-[var(--text-secondary)] text-sm">{t('modManager.noFileReleases', 'File release history is not available for this mod.')}</p>
                                                </div>
                                            ) : (
                                                <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl overflow-hidden">
                                                    <div className="p-3.5 border-b border-[var(--border)] grid grid-cols-12 gap-4 bg-[var(--bg-deep)] text-xs font-medium text-[var(--text-muted)]">
                                                        <span className="col-span-5 sm:col-span-4">{t('modManager.fileVersion', 'File Version')}</span>
                                                        <span className="col-span-3 sm:col-span-3">{t('modManager.targetSize', 'Target & Size')}</span>
                                                        <span className="hidden sm:block sm:col-span-3">{t('modManager.uploaded', 'Uploaded')}</span>
                                                        <span className="col-span-4 sm:col-span-2 text-right">{t('modManager.action', 'Action')}</span>
                                                    </div>
                                                    <div className="divide-y divide-[var(--border)] text-xs text-[var(--text-secondary)]">
                                                        {fileReleases.map((file: any, idx: number) => (
                                                            <div key={idx} className="p-3.5 grid grid-cols-12 gap-4 items-center hover:bg-[var(--surface-hover)] transition-colors">
                                                                <div className="col-span-5 sm:col-span-4 flex items-center gap-3">
                                                                    <span className="px-2 py-0.5 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 rounded-md font-mono tabular-nums font-medium shrink-0">
                                                                        {file.version.split(' ')[0]}
                                                                    </span>
                                                                    <div>
                                                                        <div className="font-medium text-[var(--text-primary)] text-xs sm:text-sm">{file.type}</div>
                                                                        <div className="text-xs text-[var(--text-muted)] tabular-nums">{file.downloads}</div>
                                                                    </div>
                                                                </div>
                                                                <div className="col-span-3 sm:col-span-3">
                                                                    <div className="font-medium text-[var(--game-accent-ink)] text-xs">{file.target}</div>
                                                                    <div className="font-mono text-xs text-[var(--text-muted)] tabular-nums">{file.size}</div>
                                                                </div>
                                                                <div className="hidden sm:block sm:col-span-3 text-[var(--text-muted)] text-xs">
                                                                    {file.releaseDate}
                                                                </div>
                                                                <div className="col-span-4 sm:col-span-2 flex justify-end">
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => { handleInstallMod(selectedModDetail); setSelectedModDetail(null); }}
                                                                        className="px-3 h-8 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] rounded-lg font-medium text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                                                                    >
                                                                        <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                        <span>{t('common.install', 'Install')}</span>
                                                                    </button>
                                                                </div>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {/* Tab 4: Gallery */}
                                    {detailTab === 'gallery' && (
                                        <div className="space-y-5">
                                            <div className="flex items-center justify-between">
                                                <h3 className="text-lg font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                                    <ImageIcon className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                                                    <span>{t('modManager.galleryTitle', 'Screenshots & Media Gallery')}</span>
                                                </h3>
                                                <span className="text-xs text-[var(--text-muted)]">{t('modManager.galleryHint', 'Click any image to view in high resolution')}</span>
                                            </div>

                                            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                                                {galleryImages.map((imgUrl: string, idx: number) => (
                                                    <GalleryImageItem
                                                        key={idx}
                                                        imgUrl={imgUrl}
                                                        idx={idx}
                                                        onExpand={setActiveLightboxImage}
                                                    />
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                    {/* Tab 5: Relations */}
                                    {detailTab === 'relations' && (
                                        <div className="space-y-5">
                                            <h3 className="text-lg font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                                <GitFork className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                                                <span>{t('modManager.relationsTitle', 'Mod Dependencies & Prerequisites')}</span>
                                            </h3>

                                            <div className="space-y-3">
                                                {modRelations.length === 0 && (
                                                    <div className="p-8 text-center bg-[var(--surface)] border border-[var(--border)] rounded-2xl space-y-2">
                                                        <GitFork className="w-7 h-7 text-[var(--text-muted)] mx-auto" strokeWidth={1.5} />
                                                        <p className="text-[var(--text-secondary)] text-sm">{t('modManager.noModRelations', 'Dependency information is not available for this mod.')}</p>
                                                    </div>
                                                )}
                                                {modRelations.map((rel: any) => (
                                                    <div key={rel.id} className="p-4 bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 transition-colors">
                                                        <div className="flex items-start sm:items-center gap-3">
                                                            <div className="p-2.5 bg-[var(--bg-deep)] text-[var(--game-accent-ink)] rounded-lg border border-[var(--border)] shrink-0">
                                                                <Shield className="w-4 h-4" strokeWidth={1.5} />
                                                            </div>
                                                            <div>
                                                                <div className="flex items-center gap-2">
                                                                    <h4 className="font-semibold text-[var(--text-primary)] text-sm">{rel.name}</h4>
                                                                    <span className="font-mono text-[var(--text-muted)] text-xs tabular-nums">ID {rel.id}</span>
                                                                </div>
                                                                <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">{rel.description}</p>
                                                            </div>
                                                        </div>
                                                        <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center">
                                                            <span className={cn("px-2.5 py-0.5 rounded-md text-xs font-medium border", rel.badgeColor)}>
                                                                {rel.badge}
                                                            </span>
                                                            <button
                                                                type="button"
                                                                onClick={() => { handleInstallMod({ id: rel.id, name: rel.name, enabled: true, loadOrder: 0 }); }}
                                                                className="px-3 h-8 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
                                                            >
                                                                <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                <span>{t('common.install', 'Install')}</span>
                                                            </button>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                </div>

                                {/* Right Side Panel: Mod Information (4 Columns) */}
                                <div className="lg:col-span-4 space-y-5">
                                    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-5 space-y-5">

                                        {/* Panel Title */}
                                        <div className="flex items-center justify-between border-b border-[var(--border)] pb-3.5">
                                            <div className="flex items-center gap-2 text-[var(--text-primary)] font-semibold text-base">
                                                <div className="p-2 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)] text-[var(--game-accent-ink)]">
                                                    <Info className="w-4 h-4" strokeWidth={1.5} />
                                                </div>
                                                <span>{t('modManager.modInfo', 'Mod Information')}</span>
                                            </div>
                                            {selectedServerId && (
                                                <span className="px-2 py-0.5 rounded-md bg-[var(--bg-deep)] border border-[var(--border)] text-xs text-[var(--text-muted)] font-mono tabular-nums">
                                                    {t('modManager.serverNumber', { id: selectedServerId, defaultValue: `Server #${selectedServerId}` })}
                                                </span>
                                            )}
                                        </div>

                                        {/* Primary Action Buttons */}
                                        <div className="space-y-2.5">
                                            {installedMods.some(m => m.id === selectedModDetail.id) ? (
                                                <>
                                                    <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/25 rounded-lg flex items-center justify-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                                                        <CheckCircle className="w-4 h-4 text-emerald-500" strokeWidth={1.5} />
                                                        <span>{t('modManager.installedActive', 'Mod Installed & Active')}</span>
                                                    </div>

                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            handleUninstallMod(selectedModDetail);
                                                            setSelectedModDetail(null);
                                                        }}
                                                        className="w-full h-10 bg-rose-600 hover:bg-rose-500 text-white keep-white rounded-lg text-center font-semibold transition-colors flex items-center justify-center gap-2 text-xs cursor-pointer"
                                                    >
                                                        <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                                                        <span>{t('common.uninstall', 'Uninstall Mod')}</span>
                                                    </button>
                                                </>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        handleInstallMod(selectedModDetail);
                                                        setSelectedModDetail(null);
                                                    }}
                                                    className="w-full h-10 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] rounded-lg text-center font-semibold transition-colors flex items-center justify-center gap-2 text-xs cursor-pointer"
                                                >
                                                    <Download className="w-4 h-4" strokeWidth={1.5} />
                                                    <span>{t('common.install', 'Install Mod')}</span>
                                                </button>
                                            )}

                                            {/* Set as Server Map 1-Click Action for Map Mods */}
                                            {isModLikelyMap(selectedModDetail) && (
                                                <button
                                                    type="button"
                                                    onClick={async () => {
                                                        if (!selectedServerId) {
                                                            toast.error(t('modManager.selectServerFirst', 'Please select a server first'));
                                                            return;
                                                        }
                                                        const mapArg = detectMapArgumentFromMod(selectedModDetail);
                                                        const isInstalled = installedMods.some(m => m.id === selectedModDetail.id);
                                                        try {
                                                            if (!isInstalled) {
                                                                toast.loading(t('modManager.installingAsMap', { name: selectedModDetail.name, defaultValue: `Installing and configuring ${selectedModDetail.name} as server map...` }), { id: `map-${selectedModDetail.id}` });
                                                                await installMod(selectedServerId, selectedModDetail);
                                                            } else {
                                                                toast.loading(t('modManager.settingMap', { map: mapArg, defaultValue: `Setting ${mapArg} as active server map...` }), { id: `map-${selectedModDetail.id}` });
                                                            }
                                                            await updateServerSettings({
                                                                serverId: selectedServerId,
                                                                mapName: mapArg
                                                            });
                                                            await useServerStore.getState().refreshServers();
                                                            toast.success(t('modManager.mapSet', { map: mapArg, defaultValue: `Server map set to ${mapArg}` }), { id: `map-${selectedModDetail.id}` });
                                                            await fetchInstalled();
                                                        } catch (err: any) {
                                                            toast.error(t('modManager.mapSetFailed', { error: String(err?.message || err), defaultValue: `Failed to set server map: ${err?.message || err}` }), { id: `map-${selectedModDetail.id}` });
                                                        }
                                                    }}
                                                    className="w-full h-10 bg-emerald-600 hover:bg-emerald-500 text-white keep-white rounded-lg text-center font-semibold transition-colors flex items-center justify-center gap-2 text-xs cursor-pointer"
                                                >
                                                    <MapPin className="w-4 h-4" strokeWidth={1.5} />
                                                    <span>{t('modManager.setAsActiveMap', 'Set as Active Server Map')} ({detectMapArgumentFromMod(selectedModDetail)})</span>
                                                </button>
                                            )}

                                            <a
                                                href={selectedModDetail.curseforge_url || selectedModDetail.workshopUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="w-full h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg text-center font-medium transition-colors border border-[var(--border)] flex items-center justify-center gap-2 text-xs"
                                            >
                                                <ExternalLink className="w-3.5 h-3.5 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                                                <span>{t('modManager.viewOnCurseForge', 'View on CurseForge')}</span>
                                            </a>
                                        </div>

                                        {/* Details Key-Value List */}
                                        <div className="space-y-2 text-xs">
                                            <div className="flex items-center justify-between p-2.5 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)]">
                                                <span className="text-[var(--text-muted)]">{t('common.modId', 'Mod ID')}</span>
                                                <div className="flex items-center gap-2">
                                                    <code className="text-[var(--game-accent-ink)] font-mono font-medium tabular-nums select-all bg-[var(--surface)] px-2 py-0.5 rounded border border-[var(--border)]">
                                                        {selectedModDetail.id}
                                                    </code>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            copyToClipboard(selectedModDetail.id);
                                                            setCopiedModId(true);
                                                            setTimeout(() => setCopiedModId(false), 2000);
                                                        }}
                                                        className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded transition-colors cursor-pointer"
                                                        title={t('modManager.copyModId', 'Copy Mod ID')}
                                                    >
                                                        {copiedModId ? <Check className="w-3.5 h-3.5 text-emerald-500" strokeWidth={1.5} /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                                    </button>
                                                </div>
                                            </div>

                                            <div className="flex items-center justify-between p-2.5 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)]">
                                                <span className="text-[var(--text-muted)]">{t('common.statusLabel', 'Status')}</span>
                                                {selectedModDetail.compatible ? (
                                                    <span className="text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-1 bg-emerald-500/10 px-2 py-0.5 rounded-md border border-emerald-500/25">
                                                        <CheckCircle className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                        {t('modManager.compatible', 'Compatible')}
                                                    </span>
                                                ) : (
                                                    <span className="text-amber-700 dark:text-amber-400 font-medium flex items-center gap-1 bg-amber-500/10 px-2 py-0.5 rounded-md border border-amber-500/25">
                                                        <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                        {t('modManager.checkVersion', 'Check Version')}
                                                    </span>
                                                )}
                                            </div>

                                            <div className="flex items-center justify-between p-2.5 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)]">
                                                <span className="text-[var(--text-muted)]">{t('modManager.downloads', 'Downloads')}</span>
                                                <span className="text-[var(--text-primary)] font-mono font-medium tabular-nums flex items-center gap-1.5">
                                                    <Download className="w-3.5 h-3.5 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                                                    {selectedModDetail.downloads || '1,420,500+'}
                                                </span>
                                            </div>

                                            <div className="flex items-center justify-between p-2.5 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)]">
                                                <span className="text-[var(--text-muted)]">{t('modManager.gameCompatibility', 'Game Compatibility')}</span>
                                                <span className="text-[var(--text-primary)] font-medium">ARK: Ascended (ASA)</span>
                                            </div>

                                            <div className="flex items-center justify-between p-2.5 bg-[var(--bg-deep)] rounded-lg border border-[var(--border)]">
                                                <span className="text-[var(--text-muted)]">{t('modManager.author', 'Author')}</span>
                                                <span className="text-[var(--game-accent-ink)] font-medium truncate ml-2">{selectedModDetail.author || t('modManager.curseforgeCreator', 'CurseForge Creator')}</span>
                                            </div>
                                        </div>

                                        {/* Launch Argument Snippet for Server Admins */}
                                        <div className="p-3.5 bg-[var(--bg-deep)] rounded-xl border border-[var(--border)] space-y-2">
                                            <div className="flex items-center justify-between">
                                                <span className="text-xs font-medium text-[var(--text-muted)]">{t('modManager.commandLineArg', 'Server Command Line Arg')}</span>
                                                <button
                                                    type="button"
                                                    onClick={() => copyToClipboard(`-Mods=${selectedModDetail.id}`)}
                                                    className="text-xs text-[var(--game-accent-ink)] font-medium flex items-center gap-1 cursor-pointer"
                                                >
                                                    <Copy className="w-3 h-3" strokeWidth={1.5} /> {t('common.copy', 'Copy')}
                                                </button>
                                            </div>
                                            <code className="block p-2.5 bg-[var(--surface)] rounded-lg text-emerald-700 dark:text-emerald-300 font-mono text-xs select-all border border-[var(--border)]">
                                                -Mods={selectedModDetail.id}
                                            </code>
                                        </div>

                                    </div>
                                </div>

                            </div>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Custom Mod Category Organization Bar */}
            <ModOrganizationBar modCountMap={modCountMap} />

            {/* Filters Section (Available Mods Only) */}
            {activeTab === 'available' && (
                <div className="flex flex-wrap items-center gap-3 bg-[var(--surface)] p-4 rounded-xl border border-[var(--border)]">
                    <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                        <ListChecks className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                        <span className="font-medium">{t('modManager.filters')}</span>
                    </div>

                    {/* Category Select */}
                    <div className="relative">
                        <select
                            value={selectedCategory || ''}
                            onChange={(e) => setSelectedCategory(e.target.value ? Number(e.target.value) : undefined)}
                            className="appearance-none bg-[var(--input-background)] border border-[var(--input-border)] text-[var(--text-primary)] text-xs rounded-lg focus:outline-none focus:border-[var(--game-accent)] transition-colors px-3.5 h-9 pr-9 min-w-[172px] cursor-pointer hover:border-[var(--border-hover)]"
                        >
                            <option value="">{t('modManager.allCategories')}</option>
                            {categories.map((cat) => (
                                <option key={cat.id} value={cat.id}>
                                    {cat.name}
                                </option>
                            ))}
                        </select>
                        <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2.5 text-[var(--text-muted)]">
                            <ChevronDown className="w-4 h-4" strokeWidth={1.5} />
                        </div>
                    </div>

                    {/* Sort Select */}
                    <div className="relative">
                        <select
                            value={sortField}
                            onChange={(e) => setSortField(Number(e.target.value))}
                            className="appearance-none bg-[var(--input-background)] border border-[var(--input-border)] text-[var(--text-primary)] text-xs rounded-lg focus:outline-none focus:border-[var(--game-accent)] transition-colors px-3.5 h-9 pr-9 min-w-[152px] cursor-pointer hover:border-[var(--border-hover)]"
                        >
                            <option value={1}>{t('modManager.sort.featured')}</option>
                            <option value={2}>{t('modManager.sort.popularity')}</option>
                            <option value={3}>{t('modManager.sort.lastUpdated')}</option>
                            <option value={4}>{t('modManager.sort.name')}</option>
                            <option value={6}>{t('modManager.sort.totalDownloads')}</option>
                        </select>
                        <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2.5 text-[var(--text-muted)]">
                            <ChevronDown className="w-4 h-4" strokeWidth={1.5} />
                        </div>
                    </div>

                    {/* Sort Order */}
                    <button
                        type="button"
                        onClick={() => setSortOrder(prev => prev === 'asc' ? 'desc' : 'asc')}
                        className="h-9 w-9 flex items-center justify-center bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-hover)] transition-colors cursor-pointer"
                        title={sortOrder === 'asc' ? t('common.ascending') : t('common.descending')}
                    >
                        {sortOrder === 'asc' ? <ArrowUp className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} /> : <ArrowDown className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />}
                    </button>

                    {/* Maps Only Quick Toggle Filter */}
                    <button
                        type="button"
                        onClick={() => setMapsOnlyFilter(prev => !prev)}
                        className={cn(
                            "h-9 px-3.5 rounded-lg text-xs font-medium transition-colors border flex items-center gap-1.5 cursor-pointer",
                            mapsOnlyFilter
                                ? "bg-amber-500/15 border-amber-500/40 text-amber-700 dark:text-amber-300"
                                : "bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-hover)]"
                        )}
                        title={t('modManager.mapsOnlyTooltip', 'Filter and show only ARK custom & modded map packages')}
                    >
                        <MapPin className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>{t('modManager.mapsOnly', 'Maps Only')}</span>
                        {mapsOnlyFilter && <Check className="w-3.5 h-3.5" strokeWidth={1.5} />}
                    </button>

                    {/* Clear Filters */}
                    {(selectedCategory || sortField !== 2 || sortOrder !== 'desc' || mapsOnlyFilter) && (
                        <button
                            type="button"
                            onClick={() => {
                                setSelectedCategory(undefined);
                                setSortField(2);
                                setSortOrder('desc');
                                setMapsOnlyFilter(false);
                                setSearchQuery('');
                            }}
                            className="ml-auto h-9 text-xs text-[var(--game-accent-ink)] flex items-center gap-1.5 font-medium px-3 bg-[var(--surface-hover)] rounded-lg border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors cursor-pointer"
                        >
                            <X className="w-3.5 h-3.5" strokeWidth={1.5} /> {t('modManager.clearFilters')}
                        </button>
                    )}
                </div>
            )}

            {/* Advanced Mode - Bulk Mod ID Import */}
            <div className="bg-[var(--surface)] rounded-xl border border-[var(--border)] overflow-hidden">
                <button
                    type="button"
                    onClick={() => setShowAdvancedMode(!showAdvancedMode)}
                    className="w-full p-4 flex items-center justify-between text-left hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                >
                    <div className="flex items-center gap-3">
                        <div className="p-2 bg-amber-500/10 rounded-lg text-amber-500">
                            <Code className="w-4 h-4" strokeWidth={1.5} />
                        </div>
                        <div>
                            <span className="text-[var(--text-primary)] text-sm font-medium">{t('modManager.advancedMode')}</span>
                            <p className="text-[var(--text-muted)] text-xs mt-0.5">{t('modManager.advancedModeSubtitle')}</p>
                        </div>
                    </div>
                    {showAdvancedMode ? (
                        <ChevronUp className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                    ) : (
                        <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                    )}
                </button>

                {showAdvancedMode && (
                    <div className="p-5 border-t border-[var(--border)] bg-[var(--bg-deep)]">
                        <AdvancedModInput
                            onImport={handleBulkImportMods}
                            isLoading={isBulkImporting}
                        />
                    </div>
                )}
            </div>


            {/* Search and Tabs */}
            <div className="flex flex-col md:flex-row gap-4 justify-between items-center">
                <div className="relative w-full md:w-96">
                    <input
                        type="text"
                        value={searchQuery}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
                        placeholder={t('modManager.searchMods')}
                        className="w-full h-10 pl-10 pr-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--game-accent)] transition-colors"
                    />
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)] pointer-events-none z-10" strokeWidth={1.5} />
                    {searchQuery && (
                        <button
                            type="button"
                            onClick={() => setSearchQuery('')}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors z-10 cursor-pointer"
                        >
                            <X className="w-4 h-4" strokeWidth={1.5} />
                        </button>
                    )}
                </div>

                <div className="flex gap-3 items-center flex-wrap">
                    {activeTab === 'available' && (
                        <button
                            type="button"
                            onClick={handleSelectAll}
                            className="flex items-center gap-2 px-3.5 h-10 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors cursor-pointer"
                        >
                            <ListChecks className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                            <span>{selectedModIds.size === availableMods.length ? t('common.deselectAll') : t('common.selectAll')}</span>
                        </button>
                    )}

                    {/* Segmented View Tabs */}
                    <div className="flex p-1 rounded-xl bg-[var(--surface)] border border-[var(--border)] w-max gap-1 flex-wrap">
                        <button
                            type="button"
                            onClick={() => setActiveTab('available')}
                            className={cn(
                                "flex items-center gap-2 px-4 h-8 rounded-lg text-xs font-medium transition-colors cursor-pointer",
                                activeTab === 'available'
                                    ? "bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border-hover)]"
                                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                            )}
                        >
                            <span>{t('modManager.availableMods', 'Available')}</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setActiveTab('installed')}
                            className={cn(
                                "flex items-center gap-2 px-4 h-8 rounded-lg text-xs font-medium transition-colors cursor-pointer",
                                activeTab === 'installed'
                                    ? "bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border-hover)]"
                                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                            )}
                        >
                            <span>{t('modManager.installedMods', 'Installed')}</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setActiveTab('watchdog')}
                            className={cn(
                                "flex items-center gap-1.5 px-4 h-8 rounded-lg text-xs font-medium transition-colors cursor-pointer",
                                activeTab === 'watchdog'
                                    ? "bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border-hover)]"
                                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                            )}
                        >
                            <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.5} />
                            <span>{t('modManager.watchdog', 'Watchdog')}</span>
                        </button>
                    </div>
                </div>
            </div>

            {/* Content Area */}
            {
                activeTab === 'watchdog' ? (
                    <ModWatchdogDashboard serverId={selectedServerId} />
                ) : activeTab === 'available' ? (
                    /* Available Mods Grid */
                    <div className="space-y-6">
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                            {isLoading ? (
                                <div className="col-span-full flex justify-center py-20"><Loader2 className="w-8 h-8 text-[var(--game-accent-ink)] animate-spin" strokeWidth={1.5} /></div>
                            ) : availableMods.length === 0 ? (
                                <div className="col-span-full text-center py-20 bg-[var(--surface)] rounded-2xl border border-dashed border-[var(--border-hover)]">
                                    <Package className="w-10 h-10 text-[var(--text-muted)] mx-auto mb-3" strokeWidth={1.5} />
                                    <h3 className="text-base font-medium text-[var(--text-primary)]">{t('modManager.noModsFound')}</h3>
                                </div>
                            ) : availableMods.length === 1 && availableMods[0].id === '0' ? (
                                <div className="col-span-full p-8 bg-[var(--surface)] rounded-2xl border border-amber-500/30">
                                    <div className="max-w-2xl mx-auto space-y-5 text-center">
                                        <div className="p-3.5 bg-amber-500/10 rounded-xl border border-amber-500/25 w-fit mx-auto">
                                            <Key className="w-7 h-7 text-amber-500" strokeWidth={1.5} />
                                        </div>
                                        <h3 className="text-lg font-semibold text-[var(--text-primary)]">{t('modManager.curseforgeKeyTitle', 'CurseForge API Key Config')}</h3>
                                        <p className="text-[var(--text-secondary)] text-sm leading-relaxed">
                                            {availableMods[0].description}
                                        </p>

                                        <div className="p-4 bg-[var(--bg-deep)] border border-[var(--border)] rounded-xl text-left text-xs space-y-2 text-[var(--text-secondary)]">
                                            <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-medium">
                                                <Info className="w-4 h-4" strokeWidth={1.5} />
                                                <span>{t('modManager.howToGetApiKey', 'How to get your free CurseForge API Key')}</span>
                                            </div>
                                            <ol className="list-decimal list-inside space-y-1 text-[var(--text-muted)] ml-1">
                                                <li>{t('modManager.step1Key', 'Go to console.curseforge.com and sign in with your account.')}</li>
                                                <li>{t('modManager.step2Key', 'Create an Organization and generate a free API Key under API Keys section.')}</li>
                                                <li>{t('modManager.step3Key', 'Click "Configure CurseForge API Key" below to save it in Manager Settings.')}</li>
                                            </ol>
                                        </div>

                                        <div className="pt-2 flex flex-wrap justify-center gap-2.5">
                                            <button
                                                type="button"
                                                onClick={() => setShowKeyModal(true)}
                                                className="px-4 h-10 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg font-semibold transition-colors inline-flex items-center gap-2 text-xs cursor-pointer"
                                            >
                                                <Key className="w-4 h-4" strokeWidth={1.5} />
                                                <span>{t('modManager.configureApiKey', 'Configure CurseForge API Key')}</span>
                                            </button>
                                            <a
                                                href="https://console.curseforge.com/"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="px-4 h-10 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] rounded-lg font-medium transition-colors inline-flex items-center gap-2 text-xs"
                                            >
                                                <ExternalLink className="w-4 h-4 text-amber-500" strokeWidth={1.5} />
                                                <span>{t('modManager.getFreeApiKey', 'Get API Key (console.curseforge.com)')}</span>
                                            </a>
                                            <button
                                                type="button"
                                                onClick={() => setShowAdvancedMode(true)}
                                                disabled={!selectedServerId}
                                                className="px-4 h-10 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] rounded-lg font-semibold transition-colors inline-flex items-center gap-2 text-xs disabled:opacity-50 cursor-pointer"
                                            >
                                                <PackagePlus className="w-4 h-4" strokeWidth={1.5} />
                                                <span>{t('modManager.addModById', 'Add Mod by ID (No Key Required)')}</span>
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            ) : filteredAvailableMods.length === 0 ? (
                                <div className="col-span-full text-center py-16 bg-[var(--surface)] rounded-2xl border border-dashed border-[var(--border-hover)]">
                                    <Package className="w-10 h-10 text-[var(--text-muted)] mx-auto mb-3" strokeWidth={1.5} />
                                    <h3 className="text-base font-medium text-[var(--text-primary)]">{t('modManager.noModsInCategory', 'No mods in active category filter')}</h3>
                                    <p className="text-xs text-[var(--text-muted)] mt-1">{t('modManager.noModsInCategoryDesc', 'Assign mods to this category or select "All Mods" to view all results.')}</p>
                                </div>
                            ) : (
                                filteredAvailableMods.map((mod) => (
                                    <ModCard
                                        key={mod.id}
                                        mod={mod}
                                        isSelected={selectedModIds.has(mod.id)}
                                        onToggleSelect={handleToggleSelect}
                                        onSelectDetail={setSelectedModDetail}
                                        onInstall={handleInstallMod}
                                    />
                                ))
                            )}
                        </div>

                        {/* Load More Button Section */}
                        {availableMods.length > 0 && availableMods[0].id !== '0' && !isLoading && (
                            <div className="flex flex-col items-center justify-center pt-4 pb-8">
                                {hasMore ? (
                                    <button
                                        type="button"
                                        onClick={handleLoadMore}
                                        disabled={isLoadingMore}
                                        className="flex items-center gap-2 px-6 h-10 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-xl font-medium text-sm transition-colors disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                                    >
                                        {isLoadingMore ? (
                                            <>
                                                <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} />
                                                <span>{t('modManager.loadingMore', 'Loading more mods')}</span>
                                            </>
                                        ) : (
                                            <>
                                                <ChevronDown className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                                                <span>{t('modManager.loadMore', 'Load More Mods')}</span>
                                            </>
                                        )}
                                    </button>
                                ) : (
                                    <div className="px-4 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[var(--text-muted)] text-xs font-medium flex items-center gap-2 tabular-nums">
                                        <Check className="w-3.5 h-3.5 text-emerald-500" strokeWidth={1.5} />
                                        <span>{t('modManager.allModsLoaded', 'All available mods loaded')} ({availableMods.length})</span>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                ) : (
                    /* Installed Mods List */
                    <div className="space-y-5">
                        {/* Server Sync Header Banner */}
                        <div className="p-5 rounded-2xl bg-[var(--surface)] border border-[var(--border)] flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                            <div className="flex items-center gap-3.5">
                                <div className="p-2.5 bg-[var(--bg-deep)] text-[var(--game-accent-ink)] rounded-xl border border-[var(--border)] shrink-0">
                                    <Layers className="w-5 h-5" strokeWidth={1.5} />
                                </div>
                                <div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <h3 className="font-semibold text-[var(--text-primary)] text-base">{t('modManager.installedConfigTitle', 'Installed Server Mods Configuration')}</h3>
                                        <span className="px-2.5 py-0.5 rounded-md bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 text-xs font-mono tabular-nums font-medium">
                                            {t('modManager.activeTotal', { active: installedMods.filter(m => m.enabled).length, total: installedMods.length, defaultValue: '{{active}} Active / {{total}} Total' })}
                                        </span>
                                        {updateReport && updateReport.updatesAvailable > 0 && (
                                            <span className="px-2.5 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-xs font-mono tabular-nums font-medium flex items-center gap-1">
                                                <RefreshCw className="w-3 h-3" strokeWidth={1.5} />
                                                {t('modManager.updatesReady', { count: updateReport.updatesAvailable, defaultValue: `${updateReport.updatesAvailable} Update(s) Ready` })}
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                        {t('modManager.installedConfigDesc', 'Drag and drop or use arrow controls to reorder load sequence. Click any mod for details.')}
                                    </p>
                                </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0 self-end md:self-center flex-wrap">
                                <button
                                    type="button"
                                    onClick={handleCheckForUpdates}
                                    disabled={isCheckingUpdates || !selectedServerId || installedMods.length === 0}
                                    className="px-3.5 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--game-accent-ink)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-lg font-medium text-xs flex items-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
                                    title={t('modManager.checkUpdatesTooltip', 'Check CurseForge for latest mod updates across installed packages')}
                                >
                                    <RefreshCw className={cn("w-3.5 h-3.5", isCheckingUpdates && "animate-spin")} strokeWidth={1.5} />
                                    <span>{isCheckingUpdates ? t('modManager.checkingUpdates', 'Checking updates') : t('modManager.checkUpdates', 'Check Updates')}</span>
                                </button>

                                {updateReport && updateReport.updatesAvailable > 0 && (
                                    <button
                                        type="button"
                                        onClick={handleOpenPushAll}
                                        className="px-3.5 h-9 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg font-semibold text-xs flex items-center gap-2 transition-colors cursor-pointer tabular-nums"
                                    >
                                        <Upload className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        <span>{t('modManager.pushAllUpdates', 'Push All Updates')} ({updateReport.updatesAvailable})</span>
                                    </button>
                                )}

                                <button
                                    type="button"
                                    onClick={handleSyncModsToServer}
                                    disabled={isSyncing || !selectedServerId || installedMods.length === 0}
                                    className="px-4 h-9 bg-emerald-600 hover:bg-emerald-500 text-white keep-white rounded-lg font-semibold text-xs flex items-center gap-2 transition-colors disabled:opacity-50 shrink-0 cursor-pointer"
                                >
                                    {isSyncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} /> : <Save className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                    <span>{t('modManager.syncApply', 'Sync & Apply to Server')}</span>
                                </button>
                            </div>
                        </div>

                        {/* Filter Status Pills & Bulk Controls */}
                        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                            {/* Filter Status Tabs */}
                            <div className="flex items-center p-1 rounded-xl bg-[var(--surface)] border border-[var(--border)] gap-1 text-xs font-medium flex-wrap">
                                <button
                                    type="button"
                                    onClick={() => setInstalledFilter('all')}
                                    className={cn(
                                        "px-3 h-7 rounded-lg transition-colors cursor-pointer tabular-nums",
                                        installedFilter === 'all'
                                            ? "bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border-hover)]"
                                            : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                    )}
                                >
                                    {t('common.all', 'All')} ({installedMods.length})
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setInstalledFilter('enabled')}
                                    className={cn(
                                        "px-3 h-7 rounded-lg transition-colors cursor-pointer tabular-nums",
                                        installedFilter === 'enabled'
                                            ? "bg-emerald-600 text-white keep-white"
                                            : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                    )}
                                >
                                    {t('modManager.filterEnabled', 'Enabled')} ({installedMods.filter(m => m.enabled).length})
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setInstalledFilter('disabled')}
                                    className={cn(
                                        "px-3 h-7 rounded-lg transition-colors cursor-pointer tabular-nums",
                                        installedFilter === 'disabled'
                                            ? "bg-rose-600 text-white keep-white"
                                            : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                    )}
                                >
                                    {t('modManager.filterDisabled', 'Disabled')} ({installedMods.filter(m => !m.enabled).length})
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setInstalledFilter('maps')}
                                    className={cn(
                                        "px-3 h-7 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer tabular-nums",
                                        installedFilter === 'maps'
                                            ? "bg-amber-500 text-slate-950 font-semibold"
                                            : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                    )}
                                >
                                    <MapPin className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    <span>{t('modManager.maps', 'Maps')}</span>
                                    <span>({installedMods.filter(isModLikelyMap).length})</span>
                                </button>
                                {updateReport && updateReport.updatesAvailable > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => setInstalledFilter('updates')}
                                        className={cn(
                                            "px-3 h-7 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer tabular-nums",
                                            installedFilter === 'updates'
                                                ? "bg-amber-500 text-slate-950 font-semibold"
                                                : "text-amber-600 dark:text-amber-400 hover:bg-amber-500/10"
                                        )}
                                    >
                                        <RefreshCw className="w-3 h-3" strokeWidth={1.5} />
                                        <span>{t('modManager.updates', 'Updates')}</span>
                                        <span className="font-mono text-[11px]">({updateReport.updatesAvailable})</span>
                                    </button>
                                )}
                            </div>

                            {/* Bulk Enable / Disable Action Buttons */}
                            <div className="flex items-center gap-2 self-end sm:self-center">
                                <button
                                    type="button"
                                    onClick={() => handleToggleAll(true)}
                                    disabled={isBulkUpdating || installedMods.every(m => m.enabled)}
                                    className="flex items-center gap-1.5 px-3 h-8 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 rounded-lg text-xs font-medium transition-colors disabled:opacity-40 cursor-pointer"
                                >
                                    <Power className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    <span>{t('modManager.enableAll', 'Enable All')}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleToggleAll(false)}
                                    disabled={isBulkUpdating || installedMods.every(m => !m.enabled)}
                                    className="flex items-center gap-1.5 px-3 h-8 bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/25 rounded-lg text-xs font-medium transition-colors disabled:opacity-40 cursor-pointer"
                                >
                                    <Power className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    <span>{t('modManager.disableAll', 'Disable All')}</span>
                                </button>
                            </div>
                        </div>

                        {isLoading ? (
                            <div className="flex justify-center py-20"><Loader2 className="w-8 h-8 text-[var(--game-accent-ink)] animate-spin" strokeWidth={1.5} /></div>
                        ) : installedMods.length === 0 ? (
                            <div className="text-center py-20 bg-[var(--surface)] rounded-2xl border border-dashed border-[var(--border-hover)]">
                                <Package className="w-10 h-10 text-[var(--text-muted)] mx-auto mb-3" strokeWidth={1.5} />
                                <h3 className="text-base font-medium text-[var(--text-primary)]">{t('modManager.noModsInstalled')}</h3>
                                <button
                                    type="button"
                                    onClick={() => setActiveTab('available')}
                                    className="mt-4 px-5 h-9 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                                >
                                    {t('modManager.browse')}
                                </button>
                            </div>
                        ) : (
                            <DragDropContext onDragEnd={handleDragEnd}>
                                <Droppable droppableId="installed-mods-list" isDropDisabled={searchQuery.length > 0 || installedFilter !== 'all'}>
                                    {(provided) => (
                                        <div
                                            {...provided.droppableProps}
                                            ref={provided.innerRef}
                                            className="space-y-2.5"
                                        >
                                            {installedMods
                                                .filter(mod => {
                                                    const matchesSearch = !searchQuery || mod.name.toLowerCase().includes(searchQuery.toLowerCase()) || mod.id.includes(searchQuery);
                                                    if (!matchesSearch) return false;
                                                    if (installedFilter === 'enabled') return mod.enabled;
                                                    if (installedFilter === 'disabled') return !mod.enabled;
                                                    if (installedFilter === 'maps') return isModLikelyMap(mod);
                                                    if (installedFilter === 'updates') {
                                                        const updateInfo = updateReport?.mods.find(m => String(m.modId) === String(mod.id));
                                                        return Boolean(updateInfo?.hasUpdate);
                                                    }
                                                    if (activeCategoryId !== 'all' && !isModInCategory(mod.id, activeCategoryId)) return false;
                                                    return true;
                                                })
                                                .map((mod, index) => {
                                                    const originalIndex = installedMods.findIndex(m => m.id === mod.id);
                                                    const updateInfo = updateReport?.mods.find(m => String(m.modId) === String(mod.id));
                                                    return (
                                                        <Draggable key={mod.id} draggableId={mod.id} index={index} isDragDisabled={searchQuery.length > 0 || installedFilter !== 'all'}>
                                                            {(provided, snapshot) => (
                                                                <div
                                                                    ref={provided.innerRef}
                                                                    {...provided.draggableProps}
                                                                    style={{ ...provided.draggableProps.style, zIndex: snapshot.isDragging ? 50 : 'auto' }}
                                                                    onClick={() => setSelectedModDetail(mod)}
                                                                    className={cn(
                                                                        "group relative p-3.5 rounded-xl bg-[var(--surface)] border transition-[border-color,background-color,opacity] duration-150 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 cursor-pointer",
                                                                        !mod.enabled ? "opacity-65 border-[var(--border)]" : "border-[var(--border)] hover:border-[var(--border-hover)]",
                                                                        snapshot.isDragging ? "border-[var(--game-accent)] bg-[var(--surface-active)] shadow-xl" : ""
                                                                    )}
                                                                >
                                                                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                                                                        {/* Drag Handle */}
                                                                        <div
                                                                            {...provided.dragHandleProps}
                                                                            onClick={(e) => e.stopPropagation()}
                                                                            className={cn(
                                                                                "p-1.5 rounded-lg transition-colors shrink-0",
                                                                                searchQuery.length > 0 || installedFilter !== 'all'
                                                                                    ? "text-[var(--text-muted)] cursor-not-allowed opacity-30"
                                                                                    : "cursor-grab active:cursor-grabbing text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                                                                            )}
                                                                            title={t('modManager.dragToReorder', 'Drag to reorder load position')}
                                                                        >
                                                                            <GripVertical className="w-4 h-4" strokeWidth={1.5} />
                                                                        </div>

                                                                        {/* Load Order Index & Up/Down Arrows */}
                                                                        <div className="flex flex-col items-center justify-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => handleMoveMod(originalIndex, 'up')}
                                                                                disabled={originalIndex === 0 || searchQuery.length > 0 || installedFilter !== 'all'}
                                                                                className="p-0.5 hover:bg-[var(--surface-hover)] rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-20 transition-colors cursor-pointer"
                                                                                title="Move Up"
                                                                            >
                                                                                <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                            </button>
                                                                            <span className="text-[11px] font-medium font-mono tabular-nums text-[var(--text-muted)]">#{originalIndex + 1}</span>
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => handleMoveMod(originalIndex, 'down')}
                                                                                disabled={originalIndex === installedMods.length - 1 || searchQuery.length > 0 || installedFilter !== 'all'}
                                                                                className="p-0.5 hover:bg-[var(--surface-hover)] rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-20 transition-colors cursor-pointer"
                                                                                title="Move Down"
                                                                            >
                                                                                <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                            </button>
                                                                        </div>

                                                                        {/* Mod Thumbnail */}
                                                                        <div className="w-11 h-11 rounded-lg overflow-hidden bg-[var(--bg-deep)] shrink-0 border border-[var(--border)]">
                                                                            <InstalledModImage url={mod.thumbnailUrl} name={mod.name} />
                                                                        </div>

                                                                        {/* Mod Metadata & Title */}
                                                                        <div className="min-w-0 flex-1">
                                                                            <div className="flex flex-wrap items-center gap-2">
                                                                                <h4 className="font-semibold text-[var(--text-primary)] text-sm group-hover:text-[var(--game-accent-ink)] transition-colors truncate">
                                                                                    {mod.name}
                                                                                </h4>
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={(e) => {
                                                                                        e.stopPropagation();
                                                                                        navigator.clipboard.writeText(mod.id);
                                                                                        toast.success(t('modManager.copiedModId', { id: mod.id, defaultValue: `Copied Mod ID: ${mod.id}` }));
                                                                                    }}
                                                                                    className="px-2 py-0.5 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] rounded-md text-[11px] font-mono tabular-nums border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors cursor-pointer"
                                                                                    title={t('modManager.clickToCopyId', 'Click to copy ID')}
                                                                                >
                                                                                    #{mod.id}
                                                                                </button>

                                                                                {isModLikelyMap(mod) && (
                                                                                    <span className="px-2 py-0.5 bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/25 text-[11px] font-medium rounded-md flex items-center gap-1">
                                                                                        <MapPin className="w-3 h-3" strokeWidth={1.5} />
                                                                                        {t('modManager.mapBadge', 'Map')}: {detectMapArgumentFromMod(mod)}
                                                                                    </span>
                                                                                )}

                                                                                {updateInfo && updateInfo.hasUpdate && (
                                                                                    <span className="px-2 py-0.5 bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[11px] font-medium rounded-md flex items-center gap-1">
                                                                                        <RefreshCw className="w-3 h-3" strokeWidth={1.5} />
                                                                                        {t('modManager.updateReady', 'Update Ready')} {updateInfo.latestVersion ? `(v${updateInfo.latestVersion})` : ''}
                                                                                    </span>
                                                                                )}

                                                                                {mod.enabled ? (
                                                                                    <span className="px-2 py-0.5 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 text-[11px] font-medium rounded-md flex items-center gap-1 tabular-nums">
                                                                                        <CheckCircle className="w-3 h-3" strokeWidth={1.5} /> {t('modManager.activeIndex', { index: originalIndex + 1, defaultValue: `Active #${originalIndex + 1}` })}
                                                                                    </span>
                                                                                ) : (
                                                                                    <span className="px-2 py-0.5 bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/25 text-[11px] font-medium rounded-md">
                                                                                        {t('modManager.filterDisabled', 'Disabled')}
                                                                                    </span>
                                                                                )}

                                                                                <div onClick={(e) => e.stopPropagation()}>
                                                                                    <ModCategorySelector modId={mod.id} modName={mod.name} modDescription={mod.description} />
                                                                                </div>
                                                                            </div>

                                                                            <p className="text-xs text-[var(--text-secondary)] mt-1 line-clamp-1 leading-relaxed">
                                                                                {stripHtmlTags(mod.description) || t('modManager.defaultInstalledDesc', 'Installed server modification package.')}
                                                                            </p>

                                                                            {mod.isLocal && (
                                                                                <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-400 bg-amber-500/10 border border-amber-500/25 px-2 py-0.5 rounded-md w-fit">
                                                                                    <AlertTriangle className="w-3 h-3" strokeWidth={1.5} />
                                                                                    <span>{t('modManager.usingCachedPackage', 'Using cached local package')}</span>
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                    </div>

                                                                    {/* Right Control Action Buttons */}
                                                                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center" onClick={(e) => e.stopPropagation()}>
                                                                        {isModLikelyMap(mod) && (
                                                                            activeServer?.config?.mapName?.toLowerCase() === detectMapArgumentFromMod(mod).toLowerCase() ? (
                                                                                <span className="px-3 h-8 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 text-xs font-medium flex items-center gap-1.5">
                                                                                    <CheckCircle className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                                    <span>{t('modManager.activeMap', 'Active Map')}</span>
                                                                                </span>
                                                                            ) : (
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={async () => {
                                                                                        if (!selectedServerId) {
                                                                                            toast.error(t('modManager.selectServerFirst'));
                                                                                            return;
                                                                                        }
                                                                                        const mapArg = detectMapArgumentFromMod(mod);
                                                                                        try {
                                                                                            await updateServerSettings({
                                                                                                serverId: selectedServerId,
                                                                                                mapName: mapArg
                                                                                            });
                                                                                            await useServerStore.getState().refreshServers();
                                                                                            toast.success(t('modManager.mapUpdatedTo', { name: mod.name, map: mapArg, defaultValue: `Server map updated to ${mod.name} (${mapArg})` }));
                                                                                        } catch (err) {
                                                                                            console.error("Failed to set active server map:", err);
                                                                                            toast.error(t('modManager.setActiveMapFailed', 'Failed to set active server map'));
                                                                                        }
                                                                                    }}
                                                                                    className="px-3 h-8 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/25 text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
                                                                                    title={t('modManager.setActiveMapTooltip', { map: detectMapArgumentFromMod(mod), defaultValue: `Set server active map to ${detectMapArgumentFromMod(mod)}` })}
                                                                                >
                                                                                    <MapPin className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                                    <span>{t('modManager.setAsMap', 'Set as Map')}</span>
                                                                                </button>
                                                                            )
                                                                        )}

                                                                        {updateInfo && updateInfo.hasUpdate && (
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => handleOpenPushSingle(updateInfo)}
                                                                                className="px-3 h-8 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
                                                                                title={t('modManager.pushUpdateTooltip', { version: updateInfo.latestVersion || t('modManager.latest', 'latest'), defaultValue: `Push update to latest version (${updateInfo.latestVersion || 'latest'})` })}
                                                                            >
                                                                                <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                                                <span>{t('modManager.pushUpdate', 'Push Update')}</span>
                                                                            </button>
                                                                        )}

                                                                        <button
                                                                            type="button"
                                                                            onClick={() => setSelectedModDetail(mod)}
                                                                            className="px-3 h-8 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
                                                                            title={t('modManager.inspectDetails', 'Inspect Mod Details')}
                                                                        >
                                                                            <ScanSearch className="w-3.5 h-3.5 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                                                                            <span>{t('modManager.inspect', 'Inspect')}</span>
                                                                        </button>

                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleToggleMod(mod)}
                                                                            className={cn(
                                                                                "h-8 w-8 flex items-center justify-center rounded-lg border transition-colors cursor-pointer",
                                                                                mod.enabled
                                                                                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/25"
                                                                                    : "bg-[var(--bg-deep)] text-[var(--text-muted)] border-[var(--border)] hover:text-[var(--text-primary)]"
                                                                            )}
                                                                            title={mod.enabled ? t('modManager.disableMod', 'Disable Mod') : t('modManager.enableMod', 'Enable Mod')}
                                                                        >
                                                                            <Power className="w-4 h-4" strokeWidth={1.5} />
                                                                        </button>

                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleUninstallMod(mod)}
                                                                            className="h-8 w-8 flex items-center justify-center bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/25 rounded-lg transition-colors cursor-pointer"
                                                                            title={t('modManager.uninstallMod', 'Uninstall Mod')}
                                                                        >
                                                                            <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                                                                        </button>
                                                                    </div>
                                                                </div>
                                                            )}
                                                        </Draggable>
                                                    );
                                                })}
                                            {provided.placeholder}
                                        </div>
                                    )}
                                </Droppable>
                            </DragDropContext>
                        )}
                    </div>
                )
            }

            {/* Advanced Mod ID Import Modal (No API Key Required) */}
            {showAdvancedMode && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75">
                    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-xl overflow-hidden shadow-2xl">
                        <div className="p-5 border-b border-[var(--border)] bg-[var(--bg-deep)] flex items-center justify-between">
                            <h2 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                <PackagePlus className="w-4 h-4 text-[var(--game-accent-ink)]" strokeWidth={1.5} />
                                {t('modManager.addModByIdTitle', 'Install Mods by Mod ID (No API Key Required)')}
                            </h2>
                            <button
                                type="button"
                                onClick={() => setShowAdvancedMode(false)}
                                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                            >
                                <X className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                        </div>
                        <div className="p-5">
                            <AdvancedModInput
                                onImport={(modIds) => {
                                    setShowAdvancedMode(false);
                                    handleBulkImportMods(modIds);
                                }}
                                isLoading={isBulkImporting}
                            />
                        </div>
                    </div>
                </div>
            )}

            {/* CurseForge API Key Pop-Up Settings Modal */}
            <CurseForgeKeyModal
                isOpen={showKeyModal}
                onClose={() => setShowKeyModal(false)}
                onSaved={() => setRefreshKey(k => k + 1)}
            />

            {/* Gallery Fullscreen Image Lightbox Modal */}
            <GalleryLightboxModal
                images={galleryImages}
                activeImage={activeLightboxImage}
                onClose={() => setActiveLightboxImage(null)}
                onSelectImage={setActiveLightboxImage}
            />

            {/* Push Mod Updates Modal */}
            {selectedServerId && (
                <PushModUpdatesModal
                    isOpen={pushModalOpen}
                    serverId={selectedServerId}
                    serverName={servers.find(s => s.id === selectedServerId)?.name || t('modManager.serverNumber', { id: selectedServerId, defaultValue: `Server #${selectedServerId}` })}
                    isServerRunning={Boolean(activeServer?.id === selectedServerId && activeServer?.status === 'running')}
                    modsToUpdate={modsForPushModal}
                    onClose={() => setPushModalOpen(false)}
                    onSuccess={handlePushSuccess}
                />
            )}
        </div>
    );
}
