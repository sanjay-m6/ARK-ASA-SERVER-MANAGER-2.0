
import { useState, useEffect, useMemo, memo, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import {
    Save,
    Loader2,
    Search,
    Sliders,
    ExternalLink,
    FileText,
    Copy,
    Check,
    RotateCcw,
    AlertTriangle,
    GraduationCap,
    BarChart3,
    Shield,
    X,
    ChevronDown,
    ChevronUp,
    ChevronLeft,
    ChevronRight,
    MapPin,
    Compass,
    Clock,
    Globe,
    Package,
    Download,
    Terminal,
    RefreshCw,
    Layers,
    Palette,
    Server as ServerIcon,
    Gamepad2,
    ScrollText,
    MessageSquare,
    Cloud,
    User,
    Dna,
    Egg,
    Home,
    Swords,
    Hammer,
    Pencil,
    Info,
    type LucideIcon,
} from 'lucide-react';
import { cn } from '../utils/helpers';
import { readConfig, saveConfig, updateServerSettings, getInstalledMods, installMod } from '../utils/tauri';
import toast from 'react-hot-toast';
import { useServerStore } from '../stores/serverStore';
import { useLocation } from 'react-router-dom';
import { getAllCategories, CATEGORY_INFO, ConfigField, ConfigGroup, parseIniContent, generateIniContent, CaseInsensitiveMap } from '../data/configMappings';
import { SettingsSlider } from '../components/settings/SettingsSlider';
import { CodeEditor } from '../components/ui/CodeEditor';
import { NumberInput } from '../components/ui/NumberInput';
import { PresetSelector } from '../components/config/PresetSelector';
import { ConfigTooltip } from '../components/config/ConfigTooltip';
import { ArrayEditor } from '../components/config/ArrayEditor';
import { CraftingCostEditor } from '../components/config/CraftingCostEditor';
import { ItemStackEditor } from '../components/config/ItemStackEditor';
import { EngramOverridesEditor } from '../components/config/EngramOverridesEditor';
import { EngramPointsPerLevelEditor } from '../components/config/EngramPointsPerLevelEditor';
import { LootCrateEditor } from '../components/config/LootCrateEditor';
import { DinoSpawnEditor } from '../components/config/DinoSpawnEditor';
import { applyPreset, ConfigPreset, createPresetFromConfig, saveCustomPreset, updateCustomPreset, getCustomPresets } from '../data/presets';
import StatMultiplierEditor from '../components/config/StatMultiplierEditor';
import AntiCheatDashboard from '../components/server/AntiCheatDashboard';
import AdvancedConfigDashboard from '../components/server/AdvancedConfigDashboard';
import { MODDED_MAP_PRESETS, ASA_MODDED_MAP_PRESETS, buildLaunchArgs, getModdedMapByMapArg, isModLikelyMap, detectMapArgumentFromMod, isOfficialMap, type ModdedMapPreset } from '../data/moddedMapRegistry';
import { BUILTIN_OFFICIAL_MAPS } from '../data/officialMapsCatalog';
import { useOfficialMapStore } from '../stores/officialMapStore';
import PlatformSelector from '../components/config/PlatformSelector';
import ServerSelect from '../components/ui/ServerSelect';
import ServerPresetModal from '../components/presets/ServerPresetModal';
import ModMapHubModal from '../components/modals/ModMapHubModal';
import type { ModInfo } from '../types';

// Local mod map artwork
import mapTheIsland from '../assets/maps/the_island.jpg';
import mapScorchedEarth from '../assets/maps/scorched_earth.jpg';
import mapForglar from '../assets/maps/forglar.png';
import mapSvartalfheim from '../assets/maps/svartalfheim.png';
import mapAmissa from '../assets/maps/amissa.png';
import mapInsaluna from '../assets/maps/insaluna.png';
import mapTemptressLagoon from '../assets/maps/temptress_lagoon.png';
import mapReverence from '../assets/maps/reverence.png';
import mapTheVolcano from '../assets/maps/the_volcano.png';
import mapNyrandil from '../assets/maps/nyrandil.png';
import mapBjarnheim from '../assets/maps/bjarnheim.png';

const CATEGORY_ICON_MAP: Record<string, LucideIcon> = {
    server: ServerIcon,
    gameplay: Gamepad2,
    rules: ScrollText,
    chat: MessageSquare,
    transfers: Cloud,
    player: User,
    dino: Dna,
    breeding: Egg,
    structure: Home,
    pvp: Swords,
    advanced: Sliders,
    engrams: Hammer,
    environment: Globe,
};

function CategoryIcon({ category, className }: { category: string; className?: string }) {
    const Icon = CATEGORY_ICON_MAP[category] || Sliders;
    return <Icon className={cn('w-4 h-4 shrink-0', className)} strokeWidth={1.5} />;
}

// Render-time translation helpers for map metadata (keys fall back to the English source text)
const mapDescriptionLabel = (t: any, mapKey: string, description: string) =>
    t(`configEditor.maps.${mapKey}.description`, { defaultValue: description });
const mapDlcLabel = (t: any, dlcType: string) =>
    t(`configEditor.mapDlc.${groupTitleKey(dlcType)}`, { defaultValue: dlcType });
const mapSizeLabel = (t: any, size: string) =>
    size.replace(/^(Large|Medium|Small)/, (m) => t(`configEditor.map.size.${m.toLowerCase()}`, m));

interface MapInfo {
    name: string;
    description: string;
    color: string;
    icon: string;
    size: string;
    image: string;
    dlcType: string;
    author?: string;
}

const MOD_FALLBACK_IMAGES: Record<string, string> = {
    'Forglar_WP': mapForglar,
    'Svartalfheim_WP': mapSvartalfheim,
    'Amissa_WP': mapAmissa,
    'Insaluna_WP': mapInsaluna,
    'TemptressLagoon_WP': mapTemptressLagoon,
    'Reverence_WP': mapReverence,
    'TheVolcano_WP': mapTheVolcano,
    'Nyrandil_WP': mapNyrandil,
    'ScorchedEarthRM_WP': mapScorchedEarth,
    'Bjarnheim_WP': mapBjarnheim,
};

const MAP_METADATA: Record<string, MapInfo> = {
    ...Object.fromEntries(
        BUILTIN_OFFICIAL_MAPS.map(m => [
            m.id,
            {
                name: m.name,
                description: m.description,
                color: m.color,
                icon: m.icon,
                size: m.size,
                image: m.image,
                dlcType: m.dlcType,
            },
        ])
    ),
};

// Add modded map entries to MAP_METADATA dynamically
MODDED_MAP_PRESETS.filter(p => p.serverType === 'ASA').forEach(p => {
    if (!MAP_METADATA[p.mapArgument]) {
        MAP_METADATA[p.mapArgument] = {
            name: p.name,
            description: p.description,
            color: p.color,
            icon: p.icon,
            size: p.size,
            image: MOD_FALLBACK_IMAGES[p.mapArgument] || mapTheIsland,
            dlcType: p.dlcType,
            author: p.author
        };
    }
});

const TextAreaFieldInput = ({
    field,
    value,
    onChange,
    containerClassName,
    labelContent,
    t
}: {
    field: ConfigField,
    value: string,
    onChange: (val: string) => void,
    containerClassName: string,
    labelContent: React.ReactNode,
    t: any
}) => {
    const [customColor, setCustomColor] = useState('#e2a85c');
    const [showGradientBuilder, setShowGradientBuilder] = useState(false);
    const [gradientText, setGradientText] = useState('');
    const [gradColor1, setGradColor1] = useState('#f59e0b');
    const [gradColor2, setGradColor2] = useState('#3b82f6');
    const [gradMode, setGradMode] = useState<'char' | 'word'>('char');

    const hexToArkColor = (hex: string): string => {
        const cleanHex = hex.replace(/^#/, '');
        if (cleanHex.length !== 6) return '1,1,1,1';
        const r = parseInt(cleanHex.substring(0, 2), 16) / 255;
        const g = parseInt(cleanHex.substring(2, 4), 16) / 255;
        const b = parseInt(cleanHex.substring(4, 6), 16) / 255;
        return `${r.toFixed(3)},${g.toFixed(3)},${b.toFixed(3)},1`;
    };

    const interpolateHex = (color1: string, color2: string, ratio: number): string => {
        const c1 = color1.replace('#', '');
        const c2 = color2.replace('#', '');
        const r1 = parseInt(c1.substring(0, 2), 16);
        const g1 = parseInt(c1.substring(2, 4), 16);
        const b1 = parseInt(c1.substring(4, 6), 16);
        const r2 = parseInt(c2.substring(0, 2), 16);
        const g2 = parseInt(c2.substring(2, 4), 16);
        const b2 = parseInt(c2.substring(4, 6), 16);

        const r = Math.round(r1 + (r2 - r1) * ratio);
        const g = Math.round(g1 + (g2 - g1) * ratio);
        const b = Math.round(b1 + (b2 - b1) * ratio);

        return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
    };

    const interpolateColors = (color1: string, color2: string, steps: number): string[] => {
        const c1 = color1.replace('#', '');
        const c2 = color2.replace('#', '');
        const r1 = parseInt(c1.substring(0, 2), 16);
        const g1 = parseInt(c1.substring(2, 4), 16);
        const b1 = parseInt(c1.substring(4, 6), 16);
        const r2 = parseInt(c2.substring(0, 2), 16);
        const g2 = parseInt(c2.substring(2, 4), 16);
        const b2 = parseInt(c2.substring(4, 6), 16);

        const colors = [];
        for (let i = 0; i < steps; i++) {
            const ratio = steps > 1 ? i / (steps - 1) : 0.5;
            const r = (r1 + (r2 - r1) * ratio) / 255;
            const g = (g1 + (g2 - g1) * ratio) / 255;
            const b = (b1 + (b2 - b1) * ratio) / 255;
            colors.push(`${r.toFixed(3)},${g.toFixed(3)},${b.toFixed(3)},1`);
        }
        return colors;
    };

    const insertColorTag = (colorStr: string) => {
        const textarea = document.getElementById(`textarea-asa-${field.key}`) as HTMLTextAreaElement;
        if (!textarea) return;

        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const currentText = String(value);
        const selectedText = currentText.substring(start, end);

        const replacement = `<RichColor Color="${colorStr}">${selectedText || 'Text'}</>`;
        const newText = currentText.substring(0, start) + replacement + currentText.substring(end);

        onChange(newText);

        setTimeout(() => {
            textarea.focus();
            const newCursorPos = start + `<RichColor Color="${colorStr}">`.length + (selectedText ? selectedText.length : 4);
            textarea.setSelectionRange(
                selectedText ? newCursorPos : start + `<RichColor Color="${colorStr}">`.length,
                selectedText ? newCursorPos : start + `<RichColor Color="${colorStr}">`.length + 4
            );
        }, 50);
    };

    const insertNewline = () => {
        const textarea = document.getElementById(`textarea-asa-${field.key}`) as HTMLTextAreaElement;
        if (!textarea) return;

        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const currentText = String(value);

        const newText = currentText.substring(0, start) + '\\n' + currentText.substring(end);
        onChange(newText);

        setTimeout(() => {
            textarea.focus();
            textarea.setSelectionRange(start + 2, start + 2);
        }, 50);
    };

    const generateGradientTags = (): string => {
        if (!gradientText) return '';

        if (gradMode === 'char') {
            const chars = Array.from(gradientText);
            const colors = interpolateColors(gradColor1, gradColor2, chars.length);
            return chars.map((char, i) => {
                if (char === ' ') return ' ';
                return `<RichColor Color="${colors[i]}">${char}</>`;
            }).join('');
        } else {
            const words = gradientText.split(' ');
            const colors = interpolateColors(gradColor1, gradColor2, words.length);
            return words.map((word, i) => {
                return `<RichColor Color="${colors[i]}">${word}</>`;
            }).join(' ');
        }
    };

    const insertGradientTag = () => {
        const generated = generateGradientTags();
        if (!generated) return;

        const textarea = document.getElementById(`textarea-asa-${field.key}`) as HTMLTextAreaElement;
        if (!textarea) {
            onChange(String(value) + generated);
            return;
        }

        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const currentText = String(value);

        const newText = currentText.substring(0, start) + generated + currentText.substring(end);
        onChange(newText);
        setShowGradientBuilder(false);

        setTimeout(() => {
            textarea.focus();
            textarea.setSelectionRange(start + generated.length, start + generated.length);
        }, 50);
    };

    const renderGradPreview = () => {
        if (!gradientText) return null;
        if (gradMode === 'char') {
            const chars = Array.from(gradientText);
            return chars.map((char, i) => {
                const ratio = chars.length > 1 ? i / (chars.length - 1) : 0.5;
                const style = { color: interpolateHex(gradColor1, gradColor2, ratio) };
                return (
                    <span key={i} style={style}>
                        {char}
                    </span>
                );
            });
        } else {
            const words = gradientText.split(' ');
            return words.map((word, i) => {
                const ratio = words.length > 1 ? i / (words.length - 1) : 0.5;
                const style = { color: interpolateHex(gradColor1, gradColor2, ratio) };
                return (
                    <span key={i} style={style} className="mr-1">
                        {word}
                    </span>
                );
            });
        }
    };

    const renderMotdPreview = (text: string) => {
        if (!text) return <span className="text-[var(--text-muted)] text-xs">{t('configEditor.motd.noMessage', 'No message entered')}</span>;

        const lines = text.split('\\n');

        return lines.map((line, lineIdx) => {
            const elements: React.ReactNode[] = [];
            const regex = /<RichColor\s+Color="([^"]+)">([\s\S]*?)<\/>/gi;
            let lastIndex = 0;
            let match;

            while ((match = regex.exec(line)) !== null) {
                const matchIndex = match.index;
                if (matchIndex > lastIndex) {
                    elements.push(<span key={lastIndex}>{line.substring(lastIndex, matchIndex)}</span>);
                }

                const colorParts = match[1].split(',').map(c => parseFloat(c.trim()));
                const textVal = match[2];

                if (colorParts.length >= 3) {
                    const r = Math.round((colorParts[0] || 0) * 255);
                    const g = Math.round((colorParts[1] || 0) * 255);
                    const b = Math.round((colorParts[2] || 0) * 255);
                    const a = colorParts[3] !== undefined ? colorParts[3] : 1;
                    const style = { color: `rgba(${r}, ${g}, ${b}, ${a})` };

                    elements.push(
                        <span key={matchIndex} style={style} className="font-medium">
                            {textVal}
                        </span>
                    );
                } else {
                    elements.push(<span key={matchIndex}>{match[0]}</span>);
                }

                lastIndex = regex.lastIndex;
            }

            if (lastIndex < line.length) {
                elements.push(<span key={lastIndex}>{line.substring(lastIndex)}</span>);
            }

            return (
                <div key={lineIdx} className="min-h-[1.2em]">
                    {elements.length > 0 ? elements : <span className="opacity-0">.</span>}
                </div>
            );
        });
    };

    return (
        <div className="col-span-1 md:col-span-2 lg:col-span-2">
            <div className={containerClassName}>
                {labelContent}
                <div className="w-full flex flex-col gap-2 mt-2">
                    {/* Toolbar */}
                    <div className="flex flex-wrap items-center gap-2 bg-[var(--bg-deep)] p-2.5 rounded-t-[8px] border border-b-0 border-[var(--border)]">
                        <span className="text-xs font-medium text-[var(--text-muted)] select-none mr-1">{t('configEditor.motd.colors', 'Colors')}</span>
                        {[
                            { name: 'Red', label: t('configEditor.motd.colorNames.red', 'Red'), color: '1,0,0,1', bg: 'bg-red-500' },
                            { name: 'Green', label: t('configEditor.motd.colorNames.green', 'Green'), color: '0,1,0,1', bg: 'bg-emerald-500' },
                            { name: 'Blue', label: t('configEditor.motd.colorNames.blue', 'Blue'), color: '0,0.5,1,1', bg: 'bg-blue-500' },
                            { name: 'Yellow', label: t('configEditor.motd.colorNames.yellow', 'Yellow'), color: '1,1,0,1', bg: 'bg-amber-400' },
                            { name: 'Orange', label: t('configEditor.motd.colorNames.orange', 'Orange'), color: '1,0.65,0,1', bg: 'bg-orange-500' },
                            { name: 'Cyan', label: t('configEditor.motd.colorNames.cyan', 'Cyan'), color: '0,1,1,1', bg: 'bg-cyan-400' },
                            { name: 'White', label: t('configEditor.motd.colorNames.white', 'White'), color: '1,1,1,1', bg: 'bg-white' },
                        ].map(c => (
                            <button
                                key={c.name}
                                type="button"
                                onClick={() => insertColorTag(c.color)}
                                className={`w-5 h-5 rounded-full border border-[var(--border-hover)] active:scale-[0.96] transition-transform duration-150 ease-unslop cursor-pointer ${c.bg}`}
                                title={t('configEditor.motd.formatSelection', { defaultValue: 'Format selection to {{color}}', color: c.label })}
                            />
                        ))}

                        {/* Custom Color Picker */}
                        <label
                            className="w-5 h-5 rounded-full border border-[var(--border-hover)] active:scale-[0.96] transition-transform duration-150 ease-unslop cursor-pointer flex items-center justify-center relative"
                            style={{ backgroundColor: customColor }}
                            title={t('configEditor.motd.customColor', 'Choose custom color')}
                        >
                            <input
                                type="color"
                                value={customColor}
                                onChange={(e) => {
                                    const arkColor = hexToArkColor(e.target.value);
                                    insertColorTag(arkColor);
                                    setCustomColor(e.target.value);
                                }}
                                className="sr-only opacity-0 absolute w-0 h-0 cursor-pointer"
                            />
                        </label>

                        <div className="h-4 w-px bg-[var(--border)] mx-1" />

                        <button
                            type="button"
                            onClick={insertNewline}
                            className="h-7 px-2.5 rounded-[6px] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] text-xs font-medium font-mono transition-colors duration-150 ease-unslop cursor-pointer"
                            title={t('configEditor.motd.insertNewlineTitle', 'Insert literal newline \\n tag')}
                        >
                            {t('configEditor.motd.newLine', '+ New Line (\\n)')}
                        </button>

                        <button
                            type="button"
                            onClick={() => {
                                const textarea = document.getElementById(`textarea-asa-${field.key}`) as HTMLTextAreaElement;
                                if (textarea) {
                                    const selected = String(value).substring(textarea.selectionStart, textarea.selectionEnd);
                                    if (selected) {
                                        setGradientText(selected);
                                    }
                                }
                                setShowGradientBuilder(!showGradientBuilder);
                            }}
                            className={cn(
                                'h-7 px-2.5 rounded-[6px] text-xs font-medium border transition-colors duration-150 ease-unslop flex items-center gap-1.5 cursor-pointer',
                                showGradientBuilder
                                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]/40'
                                    : 'bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border)]'
                            )}
                            title={t('configEditor.motd.gradientBuilderTitle', 'Create multi-color gradient text')}
                        >
                            <Palette className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                            <span>{t('configEditor.motd.gradientBuilder', 'Gradient Builder')}</span>
                        </button>
                    </div>

                    {/* Gradient Builder Panel */}
                    {showGradientBuilder && (
                        <div className="flex flex-col gap-3 bg-[var(--bg-deep)] p-4 rounded-[8px] border border-[var(--border)] mb-2 text-left">
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-medium text-[var(--text-primary)]">{t('configEditor.motd.gradientTitle', 'Multi-Color Gradient Builder')}</span>
                                <span className="text-xs text-[var(--text-muted)]">{t('configEditor.motd.gradientSubtitle', 'Generates ArkML color codes')}</span>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                {/* Input Text */}
                                <div className="flex flex-col gap-1.5">
                                    <label className="text-xs font-medium text-[var(--text-secondary)]">{t('configEditor.motd.textToColorize', 'Text to colorize')}</label>
                                    <input
                                        type="text"
                                        value={gradientText}
                                        onChange={e => setGradientText(e.target.value)}
                                        placeholder={t('configEditor.motd.gradientPlaceholder', 'Enter text')}
                                        className="h-9 px-3 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] transition-colors duration-150 ease-unslop"
                                    />
                                </div>

                                {/* Mode & Colors */}
                                <div className="flex items-end gap-3">
                                    {/* Colors */}
                                    <div className="flex flex-col gap-1.5">
                                        <label className="text-xs font-medium text-[var(--text-secondary)]">{t('configEditor.motd.colorsStartEnd', 'Colors')}</label>
                                        <div className="flex items-center gap-2">
                                            <label className="w-9 h-9 rounded-[8px] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors duration-150 ease-unslop cursor-pointer flex items-center justify-center" style={{ backgroundColor: gradColor1 }}>
                                                <input type="color" value={gradColor1} onChange={e => setGradColor1(e.target.value)} className="sr-only opacity-0 absolute w-0 h-0" />
                                            </label>
                                            <span className="text-[var(--text-muted)] text-xs">→</span>
                                            <label className="w-9 h-9 rounded-[8px] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors duration-150 ease-unslop cursor-pointer flex items-center justify-center" style={{ backgroundColor: gradColor2 }}>
                                                <input type="color" value={gradColor2} onChange={e => setGradColor2(e.target.value)} className="sr-only opacity-0 absolute w-0 h-0" />
                                            </label>
                                        </div>
                                    </div>

                                    {/* Mode Toggle */}
                                    <div className="flex flex-col gap-1.5 flex-1">
                                        <label className="text-xs font-medium text-[var(--text-secondary)]">{t('configEditor.motd.spreadMode', 'Spread mode')}</label>
                                        <div className="flex rounded-[8px] overflow-hidden border border-[var(--border)] bg-[var(--input-background)] p-1 gap-1 h-9 items-center">
                                            <button
                                                type="button"
                                                onClick={() => setGradMode('char')}
                                                className={cn(
                                                    'flex-1 h-7 text-xs font-medium rounded-[4px] transition-colors duration-150 ease-unslop cursor-pointer',
                                                    gradMode === 'char'
                                                        ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border-hover)]'
                                                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent'
                                                )}
                                            >
                                                {t('configEditor.motd.smooth', 'Smooth (Letter)')}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setGradMode('word')}
                                                className={cn(
                                                    'flex-1 h-7 text-xs font-medium rounded-[4px] transition-colors duration-150 ease-unslop cursor-pointer',
                                                    gradMode === 'word'
                                                        ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border-hover)]'
                                                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent'
                                                )}
                                            >
                                                {t('configEditor.motd.bold', 'Bold (Word)')}
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Dynamic Preview */}
                            {gradientText && (
                                <div className="flex flex-col gap-1 bg-[var(--input-background)] p-3 rounded-[8px] border border-[var(--border)]">
                                    <span className="text-xs font-medium text-[var(--text-muted)]">{t('configEditor.motd.livePreview', 'Live builder preview')}</span>
                                    <div className="text-sm font-medium flex flex-wrap select-none">
                                        {renderGradPreview()}
                                    </div>
                                </div>
                            )}

                            {/* Action Buttons */}
                            <div className="flex justify-end gap-2 mt-1">
                                <button
                                    type="button"
                                    onClick={() => setShowGradientBuilder(false)}
                                    className="h-8 px-3 rounded-[6px] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-medium transition-colors duration-150 ease-unslop border border-[var(--border)] cursor-pointer"
                                >
                                    {t('common.cancel', 'Cancel')}
                                </button>
                                <button
                                    type="button"
                                    disabled={!gradientText}
                                    onClick={insertGradientTag}
                                    className="h-8 px-3 rounded-[6px] bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] text-xs font-medium transition-colors duration-150 ease-unslop disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                                >
                                    {t('configEditor.motd.insertGradient', 'Insert Gradient')}
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Text Area */}
                    <textarea
                        id={`textarea-asa-${field.key}`}
                        value={value}
                        onChange={(e) => onChange(e.target.value)}
                        placeholder={t('configEditor.placeholders.enterValues')}
                        rows={5}
                        className="w-full bg-[var(--input-background)] border border-[var(--border)] rounded-b-[8px] px-4 py-3 text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] font-mono text-sm min-h-[120px] transition-colors duration-150 ease-unslop placeholder:text-[var(--text-muted)] resize-y"
                    />

                    {/* Real-time Game Preview */}
                    <div className="mt-1 flex flex-col gap-2 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[10px] p-4 text-left">
                        <div className="text-xs font-medium text-[var(--text-secondary)] flex items-center justify-between">
                            <span>{t('configEditor.motd.broadcastPreview', 'In-game broadcast preview')}</span>
                            <span className="font-mono text-xs px-2 py-0.5 rounded-[4px] bg-[var(--surface)] border border-[var(--border)] text-[var(--text-muted)]">
                                {t('configEditor.motd.realTime', 'Live')}
                            </span>
                        </div>
                        <div className="text-sm font-medium leading-relaxed p-3 rounded-[6px] bg-[var(--bg-primary)] border border-[var(--border)] font-sans break-words select-none max-h-[152px] overflow-y-auto custom-scrollbar text-left">
                            {renderMotdPreview(value)}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

const MapSelectorDropdown = ({
    value,
    dropdownValue,
    selectedMapMeta,
    selectedOption,
    groupedOptions,
    handleChange,
    matchedInstalledMod,
    mapMetadata = MAP_METADATA,
}: {
    value: string;
    dropdownValue: string;
    selectedMapMeta: MapInfo | undefined;
    selectedOption: any;
    groupedOptions: Record<string, any[]>;
    handleChange: (val: string) => void;
    matchedInstalledMod?: ModInfo;
    mapMetadata?: Record<string, MapInfo>;
}) => {
    const { t } = useTranslation();
    const [isOpen, setIsOpen] = useState(false);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const mapButtonRef = useRef<HTMLButtonElement>(null);
    const mapListRef = useRef<HTMLDivElement>(null);
    const [mapDropdownPos, setMapDropdownPos] = useState({ top: 0, left: 0, width: 0 });

    // Close dropdown on click outside
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            const target = event.target as Node;
            const insideButton = dropdownRef.current?.contains(target);
            const insideList = mapListRef.current?.contains(target);
            if (!insideButton && !insideList) {
                setIsOpen(false);
            }
        };
        if (isOpen) {
            document.addEventListener('mousedown', handleClickOutside);
        }
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [isOpen]);

    // Recalculate dropdown position whenever isOpen becomes true or window resizes/scrolls
    useEffect(() => {
        if (isOpen && mapButtonRef.current) {
            const updatePosition = () => {
                const rect = mapButtonRef.current!.getBoundingClientRect();
                setMapDropdownPos({
                    top: rect.bottom + 8,
                    left: rect.left,
                    width: rect.width
                });
            };
            updatePosition();
            window.addEventListener('resize', updatePosition);
            window.addEventListener('scroll', updatePosition, true);
            return () => {
                window.removeEventListener('resize', updatePosition);
                window.removeEventListener('scroll', updatePosition, true);
            };
        }
    }, [isOpen]);

    const mapGroups: Array<{ key: 'released' | 'premium' | 'modded' | 'upcoming'; label: string; icon: LucideIcon }> = [
        { key: 'released', label: t('configEditor.map.groups.released', 'Official Release Maps'), icon: Globe },
        { key: 'premium', label: t('configEditor.map.groups.premium', 'Premium Mod Maps'), icon: Layers },
        { key: 'modded', label: t('configEditor.map.groups.modded', 'Modded Expansion Maps'), icon: Compass },
        { key: 'upcoming', label: t('configEditor.map.groups.upcoming', 'Upcoming Maps'), icon: Clock },
    ];

    return (
        <div ref={dropdownRef} className={cn('relative z-20', isOpen ? 'z-30' : 'z-20')}>
            {/* Custom Select Button */}
            <button
                ref={mapButtonRef}
                type="button"
                onClick={() => setIsOpen(!isOpen)}
                className="w-full flex items-center justify-between bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] rounded-[8px] px-3 py-2.5 text-[var(--text-primary)] transition-colors duration-150 ease-unslop focus:outline-none focus:border-[var(--accent)] text-left cursor-pointer"
            >
                <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-[6px] bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center text-[var(--text-secondary)] shrink-0">
                        {matchedInstalledMod ? (
                            <Package className="w-4 h-4 text-[var(--success)]" strokeWidth={1.5} />
                        ) : dropdownValue === '__CUSTOM__' ? (
                            <Pencil className="w-4 h-4" strokeWidth={1.5} />
                        ) : (
                            <MapPin className="w-4 h-4" strokeWidth={1.5} />
                        )}
                    </div>
                    <div className="min-w-0">
                        <div className="text-sm font-medium text-[var(--text-primary)] leading-snug truncate">
                            {matchedInstalledMod
                                ? matchedInstalledMod.name
                                : dropdownValue === '__CUSTOM__'
                                    ? (value || t('configEditor.map.customMap', 'Custom Map'))
                                    : (selectedMapMeta ? selectedMapMeta.name : (selectedOption ? selectedOption.label.replace(/^[^\s]+\s+/, '') : value || t('configEditor.map.customMap', 'Custom Map')))}
                        </div>
                        <div className="text-xs text-[var(--text-muted)] mt-0.5 truncate flex items-center gap-2 tabular-nums">
                            {matchedInstalledMod ? (
                                <span className="text-[var(--success)] flex items-center gap-1.5">
                                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)] shrink-0" />
                                    {t('configEditor.map.installedModMapId', { defaultValue: 'Installed Mod Map · ID {{id}}', id: matchedInstalledMod.id })}
                                </span>
                            ) : dropdownValue === '__CUSTOM__' ? (
                                value ? t('configEditor.map.customModMap', 'Custom Mod Map') : t('configEditor.map.customMapArgument', 'Custom Map Argument')
                            ) : selectedMapMeta ? (
                                selectedMapMeta.author
                                    ? `${mapDlcLabel(t, selectedMapMeta.dlcType)} · ${t('configEditor.map.byAuthor', { defaultValue: 'By {{author}}', author: selectedMapMeta.author })}`
                                    : mapDlcLabel(t, selectedMapMeta.dlcType)
                            ) : (
                                t('configEditor.map.officialMap', 'Official Map')
                            )}
                        </div>
                    </div>
                </div>
                {isOpen ? (
                    <ChevronUp className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                ) : (
                    <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                )}
            </button>

            {/* Grouped Dropdown Options List — fixed so it escapes overflow:hidden/scroll ancestors */}
            {isOpen && createPortal(
                <div
                    ref={mapListRef}
                    className="fixed bg-[var(--bg-primary)] border border-[var(--border-hover)] rounded-[12px] shadow-[0_16px_40px_rgba(0,0,0,0.45)] overflow-hidden max-h-[380px] overflow-y-auto z-[150] custom-scrollbar p-2 space-y-3"
                    style={{ top: mapDropdownPos.top, left: mapDropdownPos.left, width: mapDropdownPos.width }}
                >
                    {/* Installed Mod Maps */}
                    {groupedOptions.installed && groupedOptions.installed.length > 0 && (
                        <div className="space-y-1">
                            <div className="px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-[8px] flex items-center justify-between select-none">
                                <div className="flex items-center gap-2">
                                    <Package className="w-4 h-4 text-[var(--success)] shrink-0" strokeWidth={1.5} />
                                    <span>{t('configEditor.map.groups.installed', 'Installed Mod Maps')}</span>
                                </div>
                                <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
                                    {t('configEditor.map.detected', { defaultValue: '{{count}} detected', count: groupedOptions.installed.length })}
                                </span>
                            </div>
                            <div className="space-y-1">
                                {groupedOptions.installed.map(opt => {
                                    const isSelected = dropdownValue.toLowerCase() === opt.value.toLowerCase() || value.toLowerCase() === opt.value.toLowerCase();
                                    const mod = opt.mod as ModInfo | undefined;
                                    const meta = mapMetadata[opt.value];
                                    const thumbnail = mod?.thumbnailUrl || meta?.image;
                                    return (
                                        <button
                                            key={opt.value}
                                            type="button"
                                            onClick={() => {
                                                handleChange(opt.value);
                                                setIsOpen(false);
                                            }}
                                            className={cn(
                                                'w-full flex items-center justify-between px-2.5 py-2 rounded-[8px] text-left text-sm transition-colors duration-150 ease-unslop border gap-3 cursor-pointer',
                                                isSelected
                                                    ? 'bg-[var(--surface-active)] border-[var(--accent)]/50 text-[var(--text-primary)] font-medium'
                                                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] border-transparent hover:text-[var(--text-primary)]'
                                            )}
                                        >
                                            <div className="flex items-center gap-3 min-w-0">
                                                {thumbnail ? (
                                                    <div className="w-14 h-9 rounded-[6px] overflow-hidden relative border border-[var(--border)] shrink-0 bg-[var(--bg-deep)]">
                                                        <img
                                                            src={thumbnail}
                                                            alt={opt.label}
                                                            className="w-full h-full object-cover"
                                                            onError={(e) => {
                                                                (e.currentTarget as HTMLElement).style.display = 'none';
                                                            }}
                                                        />
                                                    </div>
                                                ) : (
                                                    <div className="w-14 h-9 rounded-[6px] border border-[var(--border)] shrink-0 bg-[var(--bg-deep)] flex items-center justify-center text-[var(--success)]">
                                                        <Package className="w-4 h-4" strokeWidth={1.5} />
                                                    </div>
                                                )}
                                                <div className="min-w-0">
                                                    <div className="font-medium text-[var(--text-primary)] truncate">{opt.label}</div>
                                                    <div className="text-xs text-[var(--text-muted)] truncate mt-0.5 flex items-center gap-1.5 tabular-nums">
                                                        <span className="font-mono text-[var(--success)]">{opt.value}</span>
                                                        {mod?.id && (
                                                            <>
                                                                <span>·</span>
                                                                <span className="font-mono">{mod.id}</span>
                                                            </>
                                                        )}
                                                        {mod?.author && (
                                                            <>
                                                                <span>·</span>
                                                                <span>{t('configEditor.map.byAuthor', { defaultValue: 'By {{author}}', author: mod.author })}</span>
                                                            </>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-2 shrink-0">
                                                <span className="hidden sm:inline-block text-xs px-2 py-0.5 rounded-[4px] bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--success)] font-medium">
                                                    {t('configEditor.map.installed', 'Installed')}
                                                </span>
                                                {isSelected && <Check className="w-4 h-4 text-[var(--accent)] shrink-0" strokeWidth={1.5} />}
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {/* Standard Map Groups (Released, Premium, Modded, Upcoming) */}
                    {mapGroups.map(({ key, label, icon: GroupIcon }) => {
                        const items = groupedOptions[key];
                        if (!items || items.length === 0) return null;
                        return (
                            <div key={key} className="space-y-1">
                                <div className="px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-[8px] flex items-center gap-2 select-none">
                                    <GroupIcon className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                    <span>{label}</span>
                                </div>
                                <div className="space-y-1">
                                    {items.map(opt => {
                                        const isSelected = dropdownValue.toLowerCase() === opt.value.toLowerCase() || value.toLowerCase() === opt.value.toLowerCase();
                                        const meta = mapMetadata[opt.value];
                                        return (
                                            <button
                                                key={opt.value}
                                                type="button"
                                                onClick={() => {
                                                    handleChange(opt.value);
                                                    setIsOpen(false);
                                                }}
                                                className={cn(
                                                    'w-full flex items-center justify-between px-2.5 py-2 rounded-[8px] text-left text-sm transition-colors duration-150 ease-unslop border gap-3 cursor-pointer',
                                                    isSelected
                                                        ? 'bg-[var(--surface-active)] border-[var(--accent)]/50 text-[var(--text-primary)] font-medium'
                                                        : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] border-transparent hover:text-[var(--text-primary)]'
                                                )}
                                            >
                                                <div className="flex items-center gap-3 min-w-0">
                                                    {meta?.image ? (
                                                        <div className="w-14 h-9 rounded-[6px] overflow-hidden relative border border-[var(--border)] shrink-0 bg-[var(--bg-deep)]">
                                                            <img
                                                                src={meta.image}
                                                                alt={meta.name}
                                                                className="w-full h-full object-cover"
                                                            />
                                                        </div>
                                                    ) : (
                                                        <div className="w-14 h-9 rounded-[6px] border border-[var(--border)] shrink-0 bg-[var(--bg-deep)] flex items-center justify-center text-[var(--text-muted)]">
                                                            <GroupIcon className="w-4 h-4" strokeWidth={1.5} />
                                                        </div>
                                                    )}
                                                    <div className="min-w-0">
                                                        <div className="font-medium text-[var(--text-primary)] truncate">
                                                            {meta?.name || opt.label.replace(/^[^\s]+\s+/, '')}
                                                        </div>
                                                        <div className="text-xs text-[var(--text-muted)] truncate mt-0.5 flex items-center gap-1.5 tabular-nums">
                                                            <span>{meta?.size ? mapSizeLabel(t, meta.size) : t('configEditor.map.unknownSize', 'Unknown Size')}</span>
                                                            {meta?.author && (
                                                                <>
                                                                    <span>·</span>
                                                                    <span>{t('configEditor.map.byAuthor', { defaultValue: 'By {{author}}', author: meta.author })}</span>
                                                                </>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="flex items-center gap-2 shrink-0">
                                                    {meta?.dlcType && (
                                                        <span className="hidden sm:inline-block text-xs px-2 py-0.5 rounded-[4px] bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-secondary)]">
                                                            {mapDlcLabel(t, meta.dlcType)}
                                                        </span>
                                                    )}
                                                    {isSelected && <Check className="w-4 h-4 text-[var(--accent)] shrink-0" strokeWidth={1.5} />}
                                                </div>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        );
                    })}

                    {/* Custom option */}
                    {groupedOptions.custom && groupedOptions.custom.length > 0 && (
                        <div className="border-t border-[var(--border)] pt-2">
                            <div className="space-y-1">
                                {groupedOptions.custom.map(opt => {
                                    const isSelected = dropdownValue === '__CUSTOM__';
                                    return (
                                        <button
                                            key={opt.value}
                                            type="button"
                                            onClick={() => {
                                                handleChange('__CUSTOM__');
                                                setIsOpen(false);
                                            }}
                                            className={cn(
                                                'w-full flex items-center justify-between px-2.5 py-2 rounded-[8px] text-left text-sm transition-colors duration-150 ease-unslop border gap-3 cursor-pointer',
                                                isSelected
                                                    ? 'bg-[var(--surface-active)] border-[var(--accent)]/50 text-[var(--text-primary)] font-medium'
                                                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] border-transparent hover:text-[var(--text-primary)]'
                                            )}
                                        >
                                            <div className="flex items-center gap-3 min-w-0">
                                                <div className="w-14 h-9 rounded-[6px] border border-[var(--border)] shrink-0 bg-[var(--bg-deep)] flex items-center justify-center text-[var(--text-muted)]">
                                                    <Pencil className="w-4 h-4" strokeWidth={1.5} />
                                                </div>
                                                <div className="min-w-0">
                                                    <div className="font-medium text-[var(--text-primary)] truncate">
                                                        {t(`configEditor.options.MapName.${opt.value}`, { defaultValue: opt.label })}
                                                    </div>
                                                    <div className="text-xs text-[var(--text-muted)] mt-0.5">
                                                        {t('configEditor.map.specifyCustom', 'Specify a custom map argument')}
                                                    </div>
                                                </div>
                                            </div>
                                            {isSelected && <Check className="w-4 h-4 text-[var(--accent)] shrink-0" strokeWidth={1.5} />}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>,
                document.body
            )}
        </div>
    );
};

// Field Render Component
// Field Render Component - Memoized to prevent re-renders of all fields on single keypress
const NUMERIC = /^-?\d+(\.\d+)?$/;
/** INI values are equal if they match as numbers ("2" == "2.000000") or case-insensitively ("True" == "true") */
export const sameIniValue = (a: string, b: string) => {
    const x = a.trim(), y = b.trim();
    if (NUMERIC.test(x) && NUMERIC.test(y)) return parseFloat(x) === parseFloat(y);
    return x.toLowerCase() === y.toLowerCase();
};

type IniFile = 'GameUserSettings' | 'Game';
type IniMaps = Record<IniFile, Map<string, Map<string, string>> | CaseInsensitiveMap<CaseInsensitiveMap<string>>>;

interface PendingChange {
    file: IniFile;
    section: string;
    key: string;
    /** undefined = key not in the file yet */
    oldValue?: string;
    newValue: string;
}

export const computeConfigChanges = (
    current: IniMaps,
    saved: IniMaps,
    options?: {
        includeDeletions?: boolean;
        rawGusChanged?: boolean;
        rawGameChanged?: boolean;
    }
): PendingChange[] => {
    const includeDeletions = options?.includeDeletions ?? false;
    const changes: PendingChange[] = [];
    for (const file of ['GameUserSettings', 'Game'] as IniFile[]) {
        const fileStartLen = changes.length;
        for (const [section, values] of current[file]) {
            for (const [key, newValue] of values) {
                const isEmpty = newValue === undefined || newValue === null || newValue.trim() === '';
                const oldValue = saved[file].get(section)?.get(key);
                if (isEmpty) {
                    // Only report cleared values if the key previously held a non-empty value on disk during raw edits
                    if (includeDeletions && oldValue !== undefined && oldValue.trim() !== '') {
                        changes.push({ file, section, key, oldValue, newValue: '' });
                    }
                    continue;
                }
                if (oldValue !== undefined && sameIniValue(oldValue, newValue)) continue;
                changes.push({ file, section, key, oldValue, newValue });
            }
        }
        if (includeDeletions) {
            for (const [section, values] of saved[file]) {
                for (const [key, oldValue] of values) {
                    const currentSection = current[file].get(section);
                    if (!currentSection || !currentSection.has(key)) {
                        changes.push({ file, section, key, oldValue, newValue: '' });
                    }
                }
            }
        }
        const rawChanged = file === 'GameUserSettings' ? options?.rawGusChanged : options?.rawGameChanged;
        if (rawChanged && changes.length === fileStartLen) {
            changes.push({
                file,
                section: 'Raw INI',
                key: 'Formatting / Comments',
                oldValue: undefined,
                newValue: 'Modified raw text',
            });
        }
    }
    return changes;
};

// Multi-line (repeated key) values are summarized, long ones truncated
const describeIniValue = (v: string | undefined, entriesLabel: (count: number) => string) => {
    if (v === undefined) return null;
    const lines = v.split('\n').filter(l => l.trim());
    if (lines.length > 1) return entriesLabel(lines.length);
    return v.length > 60 ? `${v.slice(0, 60)}…` : v;
};

function SaveChangesDialog({ changes, onCancel, onConfirm }: { changes: PendingChange[]; onCancel: () => void; onConfirm: () => void }) {
    const { t } = useTranslation();
    const entriesLabel = (count: number) => t('configEditor.saveDialog.entries', { count, defaultValue: '{{count}} entries' });
    const labels = useMemo(() => {
        const map = new Map<string, string>();
        for (const cat of getAllCategories()) for (const g of cat.groups) for (const f of g.fields) {
            map.set(f.key.toLowerCase(), t(`configEditor.fields.${f.key}.label`, { defaultValue: f.label }));
        }
        return map;
    }, [t]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onCancel();
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) onConfirm();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onCancel, onConfirm]);

    const byFile = (['GameUserSettings', 'Game'] as IniFile[])
        .map(file => ({ file, items: changes.filter(c => c.file === file) }))
        .filter(g => g.items.length > 0);

    return (
        <div
            className="fixed inset-0 z-[300] flex items-center justify-center bg-black/75 p-4"
            role="dialog"
            aria-modal="true"
            onMouseDown={e => { if (e.target === e.currentTarget) onCancel(); }}
        >
            <div className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-[16px] border border-[var(--border)] bg-[var(--bg-primary)] shadow-[0_24px_48px_rgba(0,0,0,0.45)] overflow-hidden">
                <div className="px-6 py-4 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                    <h3 className="text-base font-medium text-[var(--text-primary)] flex items-center gap-2">
                        <Save className="w-4 h-4 text-[var(--accent)] shrink-0" strokeWidth={1.5} />
                        <span className="tabular-nums">{t('configEditor.saveDialog.title', { count: changes.length, defaultValue: 'Save {{count}} changes?' })}</span>
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)] mt-1">{t('configEditor.saveDialog.subtitle', 'Review values to be written to the INI files')}</p>
                </div>
                <div className="flex-1 overflow-y-auto p-6 space-y-5 custom-scrollbar">
                    {byFile.map(({ file, items }) => (
                        <div key={file} className="space-y-2">
                            <div className="text-xs font-mono font-medium text-[var(--text-muted)]">{file}.ini</div>
                            <div className="rounded-[10px] border border-[var(--border)] divide-y divide-[var(--border)] overflow-hidden bg-[var(--surface)]">
                                {items.map(c => {
                                    const label = labels.get(c.key.toLowerCase());
                                    const oldText = describeIniValue(c.oldValue, entriesLabel);
                                    return (
                                        <div key={`${c.section}.${c.key}`} className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 px-3.5 py-2.5 hover:bg-[var(--surface-hover)] transition-colors duration-150 ease-unslop">
                                            <div className="flex-1 min-w-0">
                                                <div className="text-sm text-[var(--text-primary)] truncate">{label ?? c.key}</div>
                                                <div className="text-xs font-mono text-[var(--text-muted)] truncate">[{c.section}] {c.key}</div>
                                            </div>
                                            <div className="flex items-center gap-2 text-xs font-mono tabular-nums shrink-0">
                                                {oldText !== null
                                                    ? <span className="text-[var(--danger)] line-through opacity-85">{oldText}</span>
                                                    : <span className="text-[var(--text-muted)]">{t('configEditor.saveDialog.new', 'new')}</span>}
                                                <span className="text-[var(--text-muted)]">→</span>
                                                {c.newValue === ''
                                                    ? <span className="text-[var(--danger)]">{t('configEditor.saveDialog.removed', '(removed)')}</span>
                                                    : <span className="text-[var(--success)]">{describeIniValue(c.newValue, entriesLabel)}</span>}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </div>
                <div className="flex justify-end gap-2 px-6 py-4 border-t border-[var(--border)] bg-[var(--bg-deep)]">
                    <button
                        type="button"
                        onClick={onCancel}
                        className="h-9 px-4 rounded-[8px] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] transition-colors duration-150 ease-unslop cursor-pointer"
                    >
                        {t('common.cancel', 'Cancel')}
                    </button>
                    <button
                        type="button"
                        onClick={onConfirm}
                        autoFocus
                        className="h-9 px-4 rounded-[8px] text-xs font-medium bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] flex items-center gap-2 transition-colors duration-150 ease-unslop cursor-pointer tabular-nums"
                    >
                        <Save className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                        <span>{t('configEditor.saveDialog.confirm', { count: changes.length, defaultValue: 'Save {{count}} changes' })}</span>
                    </button>
                </div>
            </div>
        </div>
    );
}

const ConfigInput = memo(({
    field,
    value,
    source,
    onFieldChange,
    isModified,
    onFieldReset,
    installedMods,
    selectedServerId,
    onOpenMapHub,
    onRefreshInstalledMods,
    fileValue
}: {
    field: ConfigField,
    value: string,
    source: 'GameUserSettings' | 'Game',
    onFieldChange: (source: 'GameUserSettings' | 'Game', section: string, key: string, val: string, defaultValue?: string) => void,
    isModified?: boolean,
    onFieldReset?: (source: 'GameUserSettings' | 'Game', section: string, key: string, defaultValue: string) => void,
    installedMods?: ModInfo[],
    selectedServerId?: number | null,
    onOpenMapHub?: () => void,
    onRefreshInstalledMods?: () => Promise<void> | void
    /** Value saved in the INI file on disk (undefined = key absent) */
    fileValue?: string
}) => {
    const { t } = useTranslation();
    const [isInstallingMap, setIsInstallingMap] = useState(false);
    const liveOfficialMaps = useOfficialMapStore(s => s.maps);
    const syncOfficialMaps = useOfficialMapStore(s => s.syncNow);
    const isSyncingOfficialMaps = useOfficialMapStore(s => s.isSyncing);

    const resolvedMapMetadata = useMemo(() => {
        const next: Record<string, MapInfo> = { ...MAP_METADATA };
        liveOfficialMaps.forEach(m => {
            next[m.id] = {
                name: m.name,
                description: m.description,
                color: m.color,
                icon: m.icon,
                size: m.size,
                image: m.image || m.fallbackImage,
                dlcType: m.dlcType,
            };
        });
        return next;
    }, [liveOfficialMaps]);

    // Edited in the UI but different from what is saved in the file (numbers compared numerically,
    // booleans case-insensitively). A key absent from the file counts as its default value.
    const isUnsaved = !sameIniValue(value, fileValue ?? field.defaultValue ?? "");

    const fieldLabel = t(`configEditor.fields.${field.key}.label`, { defaultValue: field.label });
    const fieldDescription = field.description
        ? t(`configEditor.fields.${field.key}.description`, { defaultValue: field.description })
        : undefined;

    // Stable handlers that call the parent's stable callbacks
    const handleChange = (val: string) => {
        onFieldChange(source, field.section, field.key, val, field.defaultValue);
    };

    const handleReset = () => {
        if (onFieldReset && field.defaultValue) {
            onFieldReset(source, field.section, field.key, field.defaultValue);
        }
    };

    const statusIndicators = (
        <span className="inline-flex items-center gap-1.5 shrink-0">
            {isModified && (
                <span
                    className="w-1.5 h-1.5 rounded-full bg-[var(--warning)]"
                    title={t('configEditor.tooltips.modified')}
                />
            )}
            {isUnsaved && (
                <span
                    className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]"
                    title={t('configEditor.tooltips.unsaved', 'Changed, not saved yet')}
                />
            )}
        </span>
    );

    // Inline label JSX to avoid recreating component on each render
    const labelContent = (
        <ConfigTooltip
            label={fieldLabel}
            description={fieldDescription}
            defaultValue={field.defaultValue}
            currentValue={value}
            wikiLink={field.wikiLink}
            iniFile={`${source}.ini`}
            iniSection={field.section}
            iniKey={field.key}
            fileValue={fileValue}
            isUnsaved={isUnsaved}
        >
            <div className="flex items-center justify-between gap-2 mb-2">
                <div className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2 min-w-0">
                    <span className="truncate">{fieldLabel}</span>
                    {statusIndicators}
                </div>
                {isModified && onFieldReset && (
                    <button
                        type="button"
                        onClick={handleReset}
                        className="w-7 h-7 flex items-center justify-center rounded-[6px] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors duration-150 ease-unslop cursor-pointer shrink-0"
                        title={t('configEditor.tooltips.reset')}
                        aria-label={t('configEditor.tooltips.reset')}
                    >
                        <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                )}
            </div>
        </ConfigTooltip>
    );

    const containerClassName = cn(
        'bg-[var(--surface)] p-4 rounded-[12px] border transition-colors duration-150 ease-unslop group relative overflow-hidden',
        isModified
            ? 'border-[var(--border-hover)] shadow-[inset_2px_0_0_0_var(--warning)]'
            : 'border-[var(--border)] hover:border-[var(--border-hover)]'
    );

    const fieldInputClass =
        'w-full h-10 px-3 bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] rounded-[8px] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] transition-colors duration-150 ease-unslop';

    switch (field.type) {
        case 'slider':
            return (
                <SettingsSlider
                    label={
                        <ConfigTooltip
                            label={fieldLabel}
                            description={fieldDescription}
                            defaultValue={field.defaultValue}
                            currentValue={value}
                            wikiLink={field.wikiLink}
                            iniFile={`${source}.ini`}
                            iniSection={field.section}
                            iniKey={field.key}
                            fileValue={fileValue}
                            isUnsaved={isUnsaved}
                        >
                            <div className="flex items-center gap-2">
                                <span>{fieldLabel}</span>
                                {statusIndicators}
                                {isModified && onFieldReset && (
                                    <button
                                        type="button"
                                        onClick={(e) => { e.stopPropagation(); handleReset(); }}
                                        className="opacity-0 group-hover:opacity-100 transition-opacity duration-150 ease-unslop p-1 rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                        title={t('configEditor.tooltips.reset')}
                                    >
                                        <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
                                    </button>
                                )}
                            </div>
                        </ConfigTooltip>
                    }
                    description={fieldDescription}
                    isModified={isModified}
                    // `|| field.min` used to turn a real 0 into the field minimum
                    value={Number.isFinite(parseFloat(value)) ? parseFloat(value) : (field.min ?? 0)}
                    min={field.min || 0}
                    max={field.max || 100}
                    step={field.step || 1}
                    onChange={(val) => handleChange(val.toString())}
                />
            );
        case 'boolean':
            return (
                <div className={containerClassName}>
                    <div className="flex items-start justify-between gap-4">
                        <div className="flex-1 min-w-0">
                            {labelContent}
                            {fieldDescription && <div className="text-xs text-[var(--text-secondary)] leading-relaxed">{fieldDescription}</div>}
                        </div>
                        <button
                            type="button"
                            role="switch"
                            aria-checked={['true', '1'].includes(value.toLowerCase())}
                            onClick={() => handleChange(['true', '1'].includes(value.toLowerCase()) ? 'False' : 'True')}
                            className={cn(
                                'relative w-11 h-6 rounded-full transition-colors duration-150 ease-unslop focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40 shrink-0 mt-0.5 cursor-pointer border',
                                ['true', '1'].includes(value.toLowerCase())
                                    ? 'bg-[var(--accent)] border-transparent'
                                    : 'bg-[var(--bg-deep)] border-[var(--border-hover)]'
                            )}
                        >
                            <span
                                className={cn(
                                    'block w-4 h-4 rounded-full bg-white transition-transform duration-150 ease-unslop',
                                    ['true', '1'].includes(value.toLowerCase())
                                        ? 'translate-x-6'
                                        : 'translate-x-1'
                                )}
                            />
                        </button>
                    </div>
                </div>
            );
        case 'dropdown': {
            const isMapField = field.key === 'MapName';
            const hasCustomOption = field.options?.some(o => o.value === '__CUSTOM__') ?? false;

            // Collect all known/recognized values for this dropdown (supporting case-insensitivity)
            const allKnownValues = useMemo(() => {
                const values = new Set<string>();
                field.options?.forEach(o => {
                    if (o.value !== '__CUSTOM__') {
                        values.add(o.value.toLowerCase().trim());
                    }
                });
                if (isMapField) {
                    (installedMods || []).forEach(m => {
                        const arg = detectMapArgumentFromMod(m);
                        if (arg) values.add(arg.toLowerCase().trim());
                        if (m.id) values.add(m.id.toLowerCase().trim());
                        if (m.name) values.add(m.name.toLowerCase().trim());
                    });
                    ASA_MODDED_MAP_PRESETS.forEach(p => {
                        if (p.mapArgument) values.add(p.mapArgument.toLowerCase().trim());
                        if (p.mapModId) values.add(p.mapModId.toLowerCase().trim());
                    });
                    Object.keys(resolvedMapMetadata).forEach(k => {
                        values.add(k.toLowerCase().trim());
                    });
                    liveOfficialMaps.forEach(m => {
                        values.add(m.id.toLowerCase().trim());
                        m.aliases.forEach(a => values.add(a.toLowerCase().trim()));
                    });
                }
                return values;
            }, [isMapField, field.options, installedMods, resolvedMapMetadata, liveOfficialMaps]);

            const isValueKnown = useCallback((val: string) => {
                if (!val) return false;
                return allKnownValues.has(val.toLowerCase().trim());
            }, [allKnownValues]);

            const [isCustomMode, setIsCustomMode] = useState<boolean>(() => {
                return hasCustomOption && !isValueKnown(value);
            });

            const lastKnownValueRef = useRef(value);
            useEffect(() => {
                if (hasCustomOption && value !== lastKnownValueRef.current) {
                    lastKnownValueRef.current = value;
                    if (isValueKnown(value)) {
                        setIsCustomMode(false);
                    } else if (value !== '') {
                        setIsCustomMode(true);
                    }
                }
            }, [value, hasCustomOption, isValueKnown]);

            const isCustomValue = hasCustomOption && (isCustomMode || !isValueKnown(value));
            const dropdownValue = isCustomValue ? '__CUSTOM__' : value;

            const handleDropdownSelect = (selectedVal: string) => {
                if (selectedVal === '__CUSTOM__') {
                    setIsCustomMode(true);
                } else {
                    setIsCustomMode(false);
                    handleChange(selectedVal);
                }
            };

            if (field.key === 'MapName') {
                // Filter installed mods that are likely maps
                const installedModMaps = (installedMods || []).filter(isModLikelyMap);

                // Find currently matched installed mod by value or map argument or ID or name
                const matchedInstalledMod = (installedMods || []).find(m =>
                    m.id === value ||
                    detectMapArgumentFromMod(m).toLowerCase() === value.toLowerCase() ||
                    m.name.toLowerCase() === value.toLowerCase()
                );

                // Find currently selected map metadata
                const selectedMapMeta = resolvedMapMetadata[value];
                const selectedOption = field.options?.find(o => o.value === dropdownValue);

                // Group options by their group property for premium organization
                // Groups: installed, released, premium, modded, upcoming, custom
                const groupedOptions: Record<string, any[]> = {
                    installed: [],
                    released: [],
                    premium: [],
                    modded: [],
                    upcoming: [],
                    custom: []
                };

                const officialDynamicIds = liveOfficialMaps
                    .filter(m => m.category !== 'upcoming')
                    .map(m => m.id);
                const liveOfficialStatus = new Map<string, string>();
                liveOfficialMaps.forEach(m => liveOfficialStatus.set(m.id.toLowerCase(), m.category));

                // Add detected installed mod maps to groupedOptions.installed
                const addedInstalledValues = new Set<string>();
                installedModMaps.forEach(mod => {
                    const mapArg = detectMapArgumentFromMod(mod);
                    if (isOfficialMap(mapArg, officialDynamicIds)) return;
                    addedInstalledValues.add(mapArg.toLowerCase());
                    groupedOptions.installed.push({
                        value: mapArg,
                        label: mod.name,
                        group: 'installed',
                        mod: mod
                    });
                });

                const addedOptionValues = new Set<string>();
                field.options?.forEach(opt => {
                    const lowerVal = opt.value.toLowerCase();
                    if (addedInstalledValues.has(lowerVal) && opt.group !== 'custom') {
                        return;
                    }
                    const liveCat = liveOfficialStatus.get(lowerVal);
                    const g = liveCat
                        ? (liveCat === 'upcoming' ? 'upcoming' : 'released')
                        : (opt.group || 'released');
                    addedOptionValues.add(lowerVal);
                    if (groupedOptions[g]) {
                        groupedOptions[g].push({ ...opt, group: g });
                    } else {
                        groupedOptions[g] = [{ ...opt, group: g }];
                    }
                });

                // Inject any dynamically synced official maps discovered via Steam/disk scan
                liveOfficialMaps.forEach(m => {
                    const lowerId = m.id.toLowerCase();
                    if (!addedOptionValues.has(lowerId)) {
                        const targetGroup = m.category === 'upcoming' ? 'upcoming' : 'released';
                        groupedOptions[targetGroup].push({
                            value: m.id,
                            label: m.name,
                            group: targetGroup,
                        });
                        addedOptionValues.add(lowerId);
                    }
                });

                const knownModPreset = ASA_MODDED_MAP_PRESETS.find(
                    (p: ModdedMapPreset) => p.mapArgument.toLowerCase() === value.toLowerCase() || p.mapModId === value
                ) || getModdedMapByMapArg(value, 'ASA');

                const isModdedMapNotInstalled = Boolean(
                    !isOfficialMap(value, officialDynamicIds) && !isOfficialMap(dropdownValue, officialDynamicIds) && knownModPreset && !matchedInstalledMod && (installedMods || []).every(m => m.id !== knownModPreset.mapModId && detectMapArgumentFromMod(m).toLowerCase() !== value.toLowerCase())
                );

                return (
                    <div className={containerClassName}>
                        <div className="flex items-center justify-between gap-3 mb-2">
                            <div className="flex-1 min-w-0">
                                {labelContent}
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                <button
                                    type="button"
                                    onClick={() => syncOfficialMaps(true)}
                                    disabled={isSyncingOfficialMaps}
                                    className="h-8 flex items-center gap-1.5 px-3 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors duration-150 ease-unslop cursor-pointer disabled:opacity-50"
                                    title={t('dialogs.installServer.syncOfficialMapsTooltip', 'Check Steam for newly released official ASA maps and artwork')}
                                >
                                    <RefreshCw className={cn('w-3.5 h-3.5 shrink-0', isSyncingOfficialMaps && 'animate-spin')} strokeWidth={1.5} />
                                    <span className="hidden sm:inline">{t('dialogs.installServer.syncShort', 'Sync')}</span>
                                </button>
                                {onOpenMapHub && (
                                    <button
                                        type="button"
                                        onClick={onOpenMapHub}
                                        className="h-8 flex items-center gap-1.5 px-3 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] text-xs font-medium text-[var(--text-primary)] transition-colors duration-150 ease-unslop cursor-pointer shrink-0"
                                        title={t('configEditor.map.hubTitle', 'Open Curated Modded Maps Hub to browse maps and install')}
                                    >
                                        <Compass className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" strokeWidth={1.5} />
                                        <span>{t('configEditor.map.hub', 'Modded Maps Hub')}</span>
                                    </button>
                                )}
                            </div>
                        </div>

                        <MapSelectorDropdown
                            value={value}
                            dropdownValue={dropdownValue}
                            selectedMapMeta={selectedMapMeta}
                            selectedOption={selectedOption}
                            groupedOptions={groupedOptions}
                            handleChange={handleDropdownSelect}
                            matchedInstalledMod={matchedInstalledMod}
                            mapMetadata={resolvedMapMetadata}
                        />

                        {/* Custom Map Text Input when custom selection or non-predefined map name */}
                        {dropdownValue === '__CUSTOM__' && (
                            <div className="mt-3 space-y-3 relative z-10 bg-[var(--bg-deep)] border border-[var(--warning)]/35 rounded-[10px] p-4">
                                <div className="flex items-center justify-between gap-2">
                                    <label className="text-xs font-medium text-[var(--warning)] flex items-center gap-2">
                                        <Terminal className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                                        <span>{t('configEditor.map.customLaunchArg', 'Custom Map Launch Argument')}</span>
                                    </label>
                                    <span className="text-xs text-[var(--text-muted)] font-mono">{t('configEditor.map.example', 'MapName_WP')}</span>
                                </div>
                                <input
                                    type="text"
                                    value={value}
                                    onChange={(e) => handleChange(e.target.value)}
                                    placeholder={t('configEditor.map.launchArgPlaceholder', 'Enter map launch argument (e.g. ScorchedEarthRM_WP)')}
                                    autoFocus={!value}
                                    className="w-full h-9 px-3 bg-[var(--input-background)] border border-[var(--input-border)] focus:border-[var(--warning)] rounded-[8px] text-[var(--text-primary)] font-mono text-xs transition-colors duration-150 ease-unslop placeholder:text-[var(--text-muted)] focus:outline-none"
                                />
                                <div className="flex flex-wrap items-center justify-between text-xs text-[var(--text-secondary)] gap-2">
                                    <p className="leading-snug">
                                        {t('configEditor.map.exactIdentifier', 'Enter the exact map identifier from the mod (usually ends with')}{' '}
                                        <code className="text-[var(--text-primary)] font-mono">_WP</code>)
                                    </p>
                                    {onOpenMapHub && (
                                        <button
                                            type="button"
                                            onClick={onOpenMapHub}
                                            className="text-[var(--accent)] hover:underline font-medium flex items-center gap-1 cursor-pointer shrink-0"
                                        >
                                            <span>{t('configEditor.map.hub', 'Modded Maps Hub')}</span>
                                        </button>
                                    )}
                                </div>

                                {/* Compact quick-fill chips from installed mods if available */}
                                {installedModMaps.length > 0 && (
                                    <div className="pt-3 border-t border-[var(--border)] flex flex-wrap items-center gap-2">
                                        <span className="text-xs text-[var(--text-muted)] font-medium flex items-center gap-1.5">
                                            <Package className="w-3.5 h-3.5 text-[var(--success)] shrink-0" strokeWidth={1.5} />
                                            <span>{t('configEditor.map.quickFill', 'Installed')}</span>
                                        </span>
                                        {installedModMaps.map(mod => {
                                            const mapArg = detectMapArgumentFromMod(mod);
                                            const isSelected = value.toLowerCase() === mapArg.toLowerCase();
                                            return (
                                                <button
                                                    key={mod.id}
                                                    type="button"
                                                    onClick={() => {
                                                        setIsCustomMode(true);
                                                        handleChange(mapArg);
                                                    }}
                                                    className={cn(
                                                        'text-xs px-2 py-1 rounded-[6px] border font-mono transition-colors duration-150 ease-unslop cursor-pointer flex items-center gap-1.5',
                                                        isSelected
                                                            ? 'bg-[var(--surface-active)] border-[var(--success)]/50 text-[var(--success)] font-medium'
                                                            : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]'
                                                    )}
                                                    title={`Mod: ${mod.name} (ID: ${mod.id})`}
                                                >
                                                    {isSelected && <Check className="w-3 h-3 shrink-0" strokeWidth={1.5} />}
                                                    <span>{mod.name}</span>
                                                    <span className="text-[var(--text-muted)]">({mapArg})</span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Map Preview Card */}
                        <div className="mt-4 relative rounded-[10px] overflow-hidden border border-[var(--border)] bg-[var(--bg-deep)] min-h-[192px] flex flex-col justify-end select-none">
                            {selectedMapMeta || matchedInstalledMod || knownModPreset ? (
                                <>
                                    <img
                                        src={matchedInstalledMod?.thumbnailUrl || selectedMapMeta?.image || mapTheIsland}
                                        alt={matchedInstalledMod?.name || selectedMapMeta?.name || knownModPreset?.name}
                                        className="absolute inset-0 w-full h-full object-cover"
                                        onError={(e) => {
                                            if (selectedMapMeta?.image) {
                                                e.currentTarget.src = selectedMapMeta.image;
                                            }
                                        }}
                                    />
                                    <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/45 to-black/15" />

                                    {/* Header badges */}
                                    <div className="absolute top-3 right-3 flex gap-2 items-center z-10">
                                        {matchedInstalledMod ? (
                                            <span className="text-xs px-2 py-0.5 rounded-[4px] font-medium bg-black/70 border border-emerald-400/40 text-emerald-300">
                                                {t('configEditor.map.installedModMap', 'Installed Mod Map')}
                                            </span>
                                        ) : isModdedMapNotInstalled ? (
                                            <span className="text-xs px-2 py-0.5 rounded-[4px] font-medium bg-black/70 border border-amber-400/40 text-amber-300">
                                                {t('configEditor.map.modNotInstalled', 'Mod Not Installed')}
                                            </span>
                                        ) : (
                                            <span className="text-xs px-2 py-0.5 rounded-[4px] font-medium bg-black/70 border border-white/15 text-neutral-200">
                                                {(selectedMapMeta?.size || knownModPreset?.size) ? mapSizeLabel(t, (selectedMapMeta?.size || knownModPreset?.size) as string) : t('configEditor.map.modMap', 'Mod Map')}
                                            </span>
                                        )}
                                        <span className="text-xs font-mono tabular-nums px-2 py-0.5 rounded-[4px] font-medium bg-black/70 border border-white/15 text-neutral-200">
                                            {matchedInstalledMod
                                                ? t('configEditor.map.modId', { defaultValue: 'ID {{id}}', id: matchedInstalledMod.id })
                                                : knownModPreset
                                                    ? t('configEditor.map.modId', { defaultValue: 'ID {{id}}', id: knownModPreset.mapModId })
                                                    : (selectedMapMeta?.dlcType ? mapDlcLabel(t, selectedMapMeta.dlcType) : '')}
                                        </span>
                                    </div>

                                    {/* Details content */}
                                    <div className="relative p-4 z-10">
                                        <div className="flex items-center gap-2 mb-1">
                                            <h4 className="font-medium text-white text-base leading-tight">
                                                {matchedInstalledMod ? matchedInstalledMod.name : (selectedMapMeta?.name || knownModPreset?.name)}
                                            </h4>
                                        </div>
                                        {(matchedInstalledMod?.author || selectedMapMeta?.author || knownModPreset?.author) && (
                                            <div className="text-xs text-neutral-300 font-medium mb-1">
                                                {t('configEditor.map.byAuthor', { defaultValue: 'By {{author}}', author: matchedInstalledMod?.author || selectedMapMeta?.author || knownModPreset?.author })}
                                            </div>
                                        )}
                                        <p className="text-xs text-neutral-300 leading-relaxed line-clamp-2 mb-2">
                                            {matchedInstalledMod?.description || (selectedMapMeta?.description ? mapDescriptionLabel(t, value, selectedMapMeta.description) : knownModPreset?.description)}
                                        </p>

                                        {/* In-place Install Banner when modded map is selected but not yet installed */}
                                        {isModdedMapNotInstalled && knownModPreset && (
                                            <div className="mt-3 p-3 bg-[var(--bg-primary)]/95 border border-[var(--warning)]/40 rounded-[8px] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                                                <div className="flex items-center gap-3 min-w-0">
                                                    <div className="w-8 h-8 rounded-[6px] bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center shrink-0 text-[var(--warning)]">
                                                        <Download className="w-4 h-4" strokeWidth={1.5} />
                                                    </div>
                                                    <div className="min-w-0">
                                                        <div className="text-xs font-medium text-[var(--text-primary)] truncate flex items-center gap-2">
                                                            <span>{t('configEditor.map.filesNotInstalled', 'Mod map files not installed on server')}</span>
                                                            <span className="text-xs px-2 py-0.5 bg-[var(--surface)] border border-[var(--warning)]/30 rounded-[4px] text-[var(--warning)]">
                                                                {t('configEditor.map.required', 'Required')}
                                                            </span>
                                                        </div>
                                                        <div className="text-xs text-[var(--text-muted)] truncate mt-0.5 font-mono tabular-nums">
                                                            {t('configEditor.map.modIdLabel', 'Mod ID')} {knownModPreset.mapModId} · {t('configEditor.map.creator', { defaultValue: 'Creator: {{author}}', author: knownModPreset.author })}
                                                        </div>
                                                    </div>
                                                </div>
                                                <button
                                                    type="button"
                                                    disabled={isInstallingMap}
                                                    onClick={async () => {
                                                        if (!selectedServerId) {
                                                            toast.error(t('configEditor.toasts.selectServerFirst', 'Select a server first'));
                                                            return;
                                                        }
                                                        try {
                                                            setIsInstallingMap(true);
                                                            toast.loading(t('configEditor.toasts.installingMod', { defaultValue: 'Installing {{name}}...', name: knownModPreset.name }), { id: `install-${knownModPreset.mapModId}` });
                                                            await installMod(selectedServerId, {
                                                                id: knownModPreset.mapModId || '',
                                                                name: knownModPreset.name,
                                                                description: knownModPreset.description,
                                                                author: knownModPreset.author,
                                                            });
                                                            toast.success(t('configEditor.toasts.installedMod', { defaultValue: 'Installed & configured {{name}}', name: knownModPreset.name }), { id: `install-${knownModPreset.mapModId}` });
                                                            if (onRefreshInstalledMods) await onRefreshInstalledMods();
                                                        } catch (err: any) {
                                                            toast.error(t('configEditor.toasts.installFailed', { defaultValue: 'Installation failed: {{error}}', error: err?.message || err }), { id: `install-${knownModPreset.mapModId}` });
                                                        } finally {
                                                            setIsInstallingMap(false);
                                                        }
                                                    }}
                                                    className="w-full sm:w-auto shrink-0 h-8 px-3 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] font-medium text-xs rounded-[6px] transition-colors duration-150 ease-unslop flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                                                >
                                                    {isInstallingMap ? <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} /> : <Download className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                                    <span>{t('configEditor.map.oneClickInstall', 'Install Mod')}</span>
                                                </button>
                                            </div>
                                        )}

                                        {/* Auto-injected indicator */}
                                        {!isOfficialMap(dropdownValue) && ((dropdownValue && getModdedMapByMapArg(dropdownValue, 'ASA')) || matchedInstalledMod) && (
                                            <div className="mt-2 text-xs px-2.5 py-1.5 bg-black/75 border border-emerald-400/30 text-emerald-300 font-medium rounded-[6px] flex items-center gap-2 font-mono tabular-nums">
                                                <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full shrink-0" />
                                                <span className="truncate">
                                                    {t('configEditor.map.autoLaunchConfig', 'Launch configuration set automatically')} (-MapModID={matchedInstalledMod?.id || getModdedMapByMapArg(dropdownValue, 'ASA')?.mapModId})
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                </>
                            ) : (
                                <>
                                    {/* Custom/Fallback Map Card */}
                                    <div className="absolute inset-0 bg-[var(--bg-deep)] flex items-center justify-center">
                                        <MapPin className="w-10 h-10 text-[var(--text-muted)] opacity-30" strokeWidth={1.5} />
                                    </div>

                                    <div className="absolute top-3 right-3 z-10">
                                        <span className="text-xs px-2 py-0.5 rounded-[4px] font-medium bg-[var(--surface)] border border-[var(--border)] text-[var(--warning)]">
                                            {t('configEditor.map.customMap', 'Custom Map')}
                                        </span>
                                    </div>

                                    <div className="relative p-4 z-10">
                                        <div className="flex items-center gap-2 mb-1">
                                            <Pencil className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                                            <h4 className="font-medium text-[var(--text-primary)] text-base leading-tight font-mono">
                                                {value || t('configEditor.map.customMap', 'Custom Map')}
                                            </h4>
                                        </div>
                                        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                            {value
                                                ? t('configEditor.map.customLoaded', 'Custom mod or unofficial map loaded via launch argument')
                                                : t('configEditor.map.selectOrSpecify', 'Select a map or specify a custom map identifier')}
                                        </p>
                                    </div>
                                </>
                            )}
                        </div>

                        {fieldDescription && <div className="mt-3 text-xs text-[var(--text-secondary)]">{fieldDescription}</div>}
                    </div>
                );
            }

            // Normal dropdown rendering for other dropdown fields
            return (
                <div className={containerClassName}>
                    {labelContent}
                    <select
                        value={dropdownValue}
                        onChange={(e) => handleDropdownSelect(e.target.value)}
                        className={cn(fieldInputClass, 'cursor-pointer')}
                    >
                        {field.options?.map(opt => (
                            <option key={opt.value} value={opt.value} className="bg-[var(--card-background)] text-[var(--text-primary)]">
                                {optionLabel(t, field.key, opt)}
                            </option>
                        ))}
                    </select>
                    {dropdownValue === '__CUSTOM__' && (
                        <div className="mt-3 space-y-2">
                            <label className="text-xs font-medium text-[var(--warning)] block">
                                {t('configEditor.customValue', 'Custom value')}
                            </label>
                            <input
                                type="text"
                                value={value}
                                onChange={(e) => handleChange(e.target.value)}
                                className={cn(fieldInputClass, 'font-mono border-[var(--warning)]/40 focus:border-[var(--warning)]')}
                            />
                        </div>
                    )}
                    {fieldDescription && <div className="mt-2 text-xs text-[var(--text-secondary)]">{fieldDescription}</div>}
                </div>
            );
        }
        case 'array':
            return (
                <div className="col-span-1 md:col-span-2 lg:col-span-2">
                    <ArrayEditor
                        label={fieldLabel}
                        value={value as string}
                        onChange={handleChange}
                        template={field.template || {}}
                        fieldKey={field.key}
                    />
                    {fieldDescription && (
                        <div className="mt-2 text-xs text-[var(--text-muted)] px-1">
                            {fieldDescription}
                        </div>
                    )}
                </div>
            );
        case 'loot_crates':
            return (
                <div className="col-span-1 md:col-span-2 lg:col-span-2">
                    <LootCrateEditor
                        value={value as string}
                        onChange={(val: string) => handleChange(val)}
                    />
                    {fieldDescription && (
                        <div className="mt-2 text-xs text-[var(--text-muted)] px-1">
                            {fieldDescription}
                        </div>
                    )}
                </div>
            );
        case 'dino_spawns':
            return (
                <div className="col-span-1 md:col-span-2 lg:col-span-2">
                    <DinoSpawnEditor
                        value={value as string}
                        onChange={(val: string) => handleChange(val)}
                    />
                    {fieldDescription && (
                        <div className="mt-2 text-xs text-[var(--text-muted)] px-1">
                            {fieldDescription}
                        </div>
                    )}
                </div>
            );
        case 'item_stack_overrides':
            return (
                <div className="col-span-1 md:col-span-2 lg:col-span-2">
                    <ItemStackEditor
                        value={value}
                        onChange={(val: string) => handleChange(val)}
                    />
                    {fieldDescription && (
                        <div className="mt-2 text-xs text-[var(--text-muted)] px-1">
                            {fieldDescription}
                        </div>
                    )}
                </div>
            );
        case 'crafting_costs':
            return (
                <div className="col-span-1 md:col-span-2 lg:col-span-2">
                    <CraftingCostEditor
                        value={value}
                        onChange={(val: string) => handleChange(val)}
                    />
                    {fieldDescription && (
                        <div className="mt-2 text-xs text-[var(--text-muted)] px-1">
                            {fieldDescription}
                        </div>
                    )}
                </div>
            );
        case 'engram_entries':
            return (
                <div className="col-span-1 md:col-span-2 lg:col-span-2">
                    <EngramOverridesEditor
                        value={value}
                        onChange={(val: string) => handleChange(val)}
                    />
                    {fieldDescription && (
                        <div className="mt-2 text-xs text-[var(--text-muted)] px-1">
                            {fieldDescription}
                        </div>
                    )}
                </div>
            );
        case 'engram_points_per_level':
            return (
                <div className="col-span-1 md:col-span-2 lg:col-span-2">
                    <EngramPointsPerLevelEditor
                        value={value}
                        onChange={(val: string) => handleChange(val)}
                    />
                    {fieldDescription && (
                        <div className="mt-2 text-xs text-[var(--text-muted)] px-1">
                            {fieldDescription}
                        </div>
                    )}
                </div>
            );
        case 'textarea':
            return (
                <TextAreaFieldInput
                    field={field}
                    value={value}
                    onChange={handleChange}
                    containerClassName={containerClassName}
                    labelContent={labelContent}
                    t={t}
                />
            );
        default:
            return (
                <div className={containerClassName}>
                    {labelContent}
                    {field.type === 'number' ? (
                        <NumberInput
                            value={value}
                            onValueChange={(n) => handleChange(String(n))}
                            className={cn(fieldInputClass, 'font-mono tabular-nums')}
                        />
                    ) : (
                        <input
                            type="text"
                            value={value}
                            onChange={(e) => handleChange(e.target.value)}
                            className={cn(fieldInputClass, 'font-mono')}
                        />
                    )}
                    {fieldDescription && <div className="mt-2 text-xs text-[var(--text-secondary)]">{fieldDescription}</div>}
                </div>
            );
    }
});

// Translated label for a dropdown option (falls back to the English label from configMappings)
const optionLabel = (t: any, fieldKey: string, opt: { value: string; label: string }) =>
    t(`configEditor.options.${fieldKey}.${opt.value || '_default'}`, { defaultValue: opt.label });

const groupTitleKey = (title: string) =>
    title.replace(/[^a-zA-Z0-9\s]/g, ' ').trim().split(/\s+/)
        .map((w, i) => i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase())
        .join('');

// Lowercase + strip accents so searches match regardless of diacritics ("domesticação" ≈ "domesticacao")
const normalizeSearchText = (text: string) =>
    text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

// "TamingSpeedMultiplier" -> "Taming Speed Multiplier", so multi-word queries also match INI keys
const splitCamelCase = (key: string) =>
    key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_.]/g, ' ');

export default function ConfigEditor() {
    const { t, i18n } = useTranslation();
    const location = useLocation();
    const { servers, activeServer } = useServerStore();
    const initOfficialMaps = useOfficialMapStore(s => s.initOfficialMaps);
    useEffect(() => {
        initOfficialMaps();
    }, [initOfficialMaps]);
    const [selectedServerId, setSelectedServerId] = useState<number | null>(() => activeServer?.id || null);

    // Follow the active server only when its *id* changes. Depending on the object itself made the
    // editor jump back to the active server after every refreshServers() (e.g. right after saving),
    // so edits of a non-active server appeared to be wiped.
    const activeServerId = activeServer?.id;
    useEffect(() => {
        if (activeServerId) {
            setSelectedServerId(activeServerId);
        }
    }, [activeServerId]);
    const [isLoading, setIsLoading] = useState(false);
    const [activeCategory, setActiveCategory] = useState<string>('server');
    const [activeFileFilter, setActiveFileFilter] = useState<'GameUserSettings' | 'Game'>('GameUserSettings');
    const [searchQuery, setSearchQuery] = useState('');
    // While searching, clicking a tab in the sidebar narrows the results to that tab
    const [searchScope, setSearchScope] = useState<{ category: string; source: 'GameUserSettings' | 'Game' } | null>(null);
    const [viewMode, setViewMode] = useState<'visual' | 'gus' | 'game' | 'levels' | 'stats' | 'anti-cheat' | 'advanced'>('visual');

    const [customDinoLevel, setCustomDinoLevel] = useState(150);
    const [customPlayerLevel, setCustomPlayerLevel] = useState(105);
    const [copied, setCopied] = useState(false);
    const [sidebarWidth, setSidebarWidth] = useState(256);
    const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
    const [isResizing, setIsResizing] = useState(false);
    const [currentPreset, setCurrentPreset] = useState<string | undefined>();
    const [showPresetHub, setShowPresetHub] = useState(false);
    const [showMapHubModal, setShowMapHubModal] = useState(false);
    const [configReloadTrigger, setConfigReloadTrigger] = useState(0);
    const [modifiedSettings, setModifiedSettings] = useState<Set<string>>(new Set());
    const [installedMods, setInstalledMods] = useState<ModInfo[]>([]);

    // Fetch installed mods for current server to populate modded map options
    useEffect(() => {
        if (!selectedServerId) {
            setInstalledMods([]);
            return;
        }
        let isMounted = true;
        getInstalledMods(selectedServerId)
            .then(mods => {
                if (isMounted) setInstalledMods(mods || []);
            })
            .catch(err => {
                console.error('Failed to load installed mods in ConfigEditor:', err);
                if (isMounted) setInstalledMods([]);
            });
        return () => { isMounted = false; };
    }, [selectedServerId, configReloadTrigger]);

    // Store parsed configs: CaseInsensitiveMap<Section, CaseInsensitiveMap<Key, Value>>
    const [configs, setConfigs] = useState<{
        GameUserSettings: CaseInsensitiveMap<CaseInsensitiveMap<string>> | Map<string, Map<string, string>>,
        Game: CaseInsensitiveMap<CaseInsensitiveMap<string>> | Map<string, Map<string, string>>
    }>({
        GameUserSettings: new CaseInsensitiveMap(),
        Game: new CaseInsensitiveMap()
    });

    // Store raw text for direct editing
    const [rawText, setRawText] = useState({ gus: '', game: '' });

    // INI contents as they are on disk (last load or save) — shown in field tooltips and used to
    // flag fields that were edited but not saved yet
    const [savedConfigs, setSavedConfigs] = useState<{
        GameUserSettings: CaseInsensitiveMap<CaseInsensitiveMap<string>>,
        Game: CaseInsensitiveMap<CaseInsensitiveMap<string>>
    }>({ GameUserSettings: new CaseInsensitiveMap(), Game: new CaseInsensitiveMap() });
    const [savedRawText, setSavedRawText] = useState<{ gus: string; game: string }>({ gus: '', game: '' });

    // Track whether each file was edited via the raw text editor or visual controls so switching
    // between Raw <-> Visual/Levels/Stats tabs never drops pending edits or clobbers comments.
    const rawModifiedRef = useRef<{ gus: boolean; game: boolean }>({ gus: false, game: false });
    const visualModifiedRef = useRef<{ gus: boolean; game: boolean }>({ gus: false, game: false });

    // Initialize from navigation. Runs only when the navigation state changes — not on every
    // server list refresh, which used to override the server the user picked in the selector.
    useEffect(() => {
        if (location.state?.serverId) {
            setSelectedServerId(location.state.serverId);
        }
        if (location.state?.initialMode) {
            // Raw text is filled in by the loader once the INI files have been read
            setViewMode(location.state.initialMode);
            setConfigReloadTrigger(c => c + 1);
        }
    }, [location.state]);

    // Fallback selection when nothing is selected yet
    useEffect(() => {
        if (!selectedServerId && servers.length > 0) {
            setSelectedServerId(activeServerId ?? servers[0].id);
        }
    }, [servers, activeServerId, selectedServerId]);

    // Server whose INI files are currently held in `configs`. Saving is only allowed into this server,
    // so a load that failed or is still in flight can never write one server's settings into another.
    const loadedServerIdRef = useRef<number | null>(null);
    const viewModeRef = useRef(viewMode);
    viewModeRef.current = viewMode;

    // Load configs
    useEffect(() => {
        if (!selectedServerId) return;
        let cancelled = false;
        const load = async () => {
            setIsLoading(true);
            loadedServerIdRef.current = null;
            setConfigs({
                GameUserSettings: new CaseInsensitiveMap(),
                Game: new CaseInsensitiveMap()
            });
            setRawText({ gus: '', game: '' });
            setSavedRawText({ gus: '', game: '' });
            setSavedConfigs({ GameUserSettings: new CaseInsensitiveMap(), Game: new CaseInsensitiveMap() });
            rawModifiedRef.current = { gus: false, game: false };
            visualModifiedRef.current = { gus: false, game: false };
            try {
                const [gusContent, gameContent] = await Promise.all([
                    readConfig(selectedServerId, 'GameUserSettings'),
                    readConfig(selectedServerId, 'Game')
                ]);

                // Untouched copy of the files (before the migrations/back-fills below)
                if (!cancelled) {
                    setSavedConfigs({ GameUserSettings: parseIniContent(gusContent), Game: parseIniContent(gameContent) });
                    setSavedRawText({ gus: gusContent, game: gameContent });
                }
                const parsedGus = parseIniContent(gusContent);
                const parsedGame = parseIniContent(gameContent);

                // Migrate legacy ServerName to SessionName if present
                let serverSettings = parsedGus.get('ServerSettings');
                if (!serverSettings) {
                    serverSettings = new CaseInsensitiveMap<string>();
                    parsedGus.set('ServerSettings', serverSettings);
                }
                if (serverSettings.has('ServerName') && !serverSettings.has('SessionName')) {
                    serverSettings.set('SessionName', serverSettings.get('ServerName')!);
                }

                // Initialize MapName, Port, and QueryPort from current server configuration if missing in INI
                let currentServer = useServerStore.getState().servers.find(s => s.id === selectedServerId);
                if (!currentServer) {
                    await useServerStore.getState().refreshServers();
                    currentServer = useServerStore.getState().servers.find(s => s.id === selectedServerId);
                }
                if (currentServer) {
                    if (!serverSettings.has('MapName') && currentServer.config?.mapName) {
                        serverSettings.set('MapName', currentServer.config.mapName);
                    }
                    if (!serverSettings.has('Port') && currentServer.ports?.gamePort) {
                        serverSettings.set('Port', String(currentServer.ports.gamePort));
                    }
                    if (!serverSettings.has('QueryPort') && currentServer.ports?.queryPort) {
                        serverSettings.set('QueryPort', String(currentServer.ports.queryPort));
                    }
                }

                // Also ensure [URL] section is in sync with ServerSettings if both exist
                const urlSection = parsedGus.get('URL');
                if (urlSection && serverSettings) {
                    if (serverSettings.has('Port')) {
                        urlSection.set('Port', serverSettings.get('Port')!);
                    }
                    if (serverSettings.has('QueryPort')) {
                        urlSection.set('QueryPort', serverSettings.get('QueryPort')!);
                    }
                }

                // A newer load (server switch) superseded this one — drop the stale result
                if (cancelled) return;

                setConfigs({
                    GameUserSettings: parsedGus,
                    Game: parsedGame
                });

                checkModifications({
                    GameUserSettings: parsedGus,
                    Game: parsedGame
                });

                // Preserve exact on-disk raw text so opening or switching to Raw INI tabs never
                // loses comments, blank lines, or unedited formatting.
                setRawText({
                    gus: gusContent,
                    game: gameContent
                });

                loadedServerIdRef.current = selectedServerId;
            } catch (err) {
                console.error(err);
                if (!cancelled) toast.error(t('configEditor.toasts.loadError'));
            } finally {
                if (!cancelled) setIsLoading(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, [selectedServerId, configReloadTrigger]);



    // Check for modifications against defaults
    const checkModifications = (
        currentConfigs: { GameUserSettings: Map<string, Map<string, string>> | CaseInsensitiveMap<CaseInsensitiveMap<string>>, Game: Map<string, Map<string, string>> | CaseInsensitiveMap<CaseInsensitiveMap<string>> }
    ) => {
        const modified = new Set<string>();
        const allCats = getAllCategories();

        allCats.forEach(cat => {
            cat.groups.forEach(group => {
                group.fields.forEach(field => {
                    const sourceMap = currentConfigs[group.source as 'GameUserSettings' | 'Game'];
                    const currentVal = sourceMap?.get(field.section)?.get(field.key);

                    // Normalize for comparison (handle float strings "1.0" == "1")
                    // String comparison fallback if parse fails or distinct string values
                    const isStrictDiff = currentVal !== undefined && currentVal !== field.defaultValue;

                    if (field.type === 'slider' || field.type === 'number') {
                        if (parseFloat(currentVal || '0') !== parseFloat(field.defaultValue || '0')) {
                            modified.add(`${field.section}.${field.key}`);
                        }
                    } else if (isStrictDiff) {
                        modified.add(`${field.section}.${field.key}`);
                    }
                });
            });
        });
        setModifiedSettings(modified);
    };

    // Switch between editor modes, keeping `configs` (structured modes) and `rawText` (raw modes)
    // in sync without discarding raw edits, deletions, comments, or formatting across tab switches.
    const switchViewMode = (target: typeof viewMode) => {
        if (viewMode === target) return;
        const leavingRaw = viewMode === 'gus' || viewMode === 'game';
        const enteringRaw = target === 'gus' || target === 'game';

        if (leavingRaw && !enteringRaw) {
            const parsed = {
                GameUserSettings: parseIniContent(rawText.gus),
                Game: parseIniContent(rawText.game)
            };
            setConfigs(parsed);
            checkModifications(parsed);
        } else if (!leavingRaw && enteringRaw) {
            setRawText(prev => ({
                gus: visualModifiedRef.current.gus ? generateIniContent(configs.GameUserSettings) : prev.gus,
                game: visualModifiedRef.current.game ? generateIniContent(configs.Game) : prev.game
            }));
            visualModifiedRef.current = { gus: false, game: false };
        }
        setViewMode(target);
    };

    const handleUpdate = useCallback((source: 'GameUserSettings' | 'Game', section: string, key: string, val: string, defaultValue?: string) => {
        if (source === 'GameUserSettings') {
            visualModifiedRef.current.gus = true;
            rawModifiedRef.current.gus = false;
        } else {
            visualModifiedRef.current.game = true;
            rawModifiedRef.current.game = false;
        }
        setConfigs(prev => {
            const fileMap = prev[source] || new CaseInsensitiveMap<CaseInsensitiveMap<string>>();
            const newFileMap = fileMap instanceof CaseInsensitiveMap
                ? (fileMap as CaseInsensitiveMap<CaseInsensitiveMap<string>>).clone()
                : new Map(fileMap);
            const existingSection = fileMap.get(section);
            const sectionMap = existingSection instanceof CaseInsensitiveMap
                ? (existingSection as CaseInsensitiveMap<string>).clone()
                : new CaseInsensitiveMap<string>(existingSection || []);
            sectionMap.set(key, val);
            newFileMap.set(section, sectionMap);

            const newConfigs = { ...prev, [source]: newFileMap };

            // Check modification for this specific field
            setModifiedSettings(prevMod => {
                const newMod = new Set(prevMod);
                const uniqueKey = `${section}.${key}`;

                // Simple equality check is usually enough for updates as inputs are controlled
                // But for numbers "1" vs "1.0" could happen
                const isModified = val !== defaultValue &&
                    (isNaN(parseFloat(val)) || parseFloat(val) !== parseFloat(defaultValue || '0'));

                if (isModified) newMod.add(uniqueKey);
                else newMod.delete(uniqueKey);

                return newMod;
            });

            return newConfigs;
        });
    }, []);

    const handleReset = useCallback((source: 'GameUserSettings' | 'Game', section: string, key: string, defaultValue: string) => {
        handleUpdate(source, section, key, defaultValue, defaultValue);
        toast.success(t('configEditor.toasts.resetSuccess'));
    }, [handleUpdate]);

    // Stable callback to refresh installed mods on demand
    const refreshInstalledMods = useCallback(async () => {
        if (!selectedServerId) return;
        try {
            const mods = await getInstalledMods(selectedServerId);
            setInstalledMods(mods || []);
        } catch (err) {
            console.error('Failed to refresh installed mods in ConfigEditor:', err);
        }
    }, [selectedServerId]);

    // Handle 1-click install & activate from ModMapHubModal
    const handleMapInstalledAndSelected = useCallback(async (mapArg: string, _modId?: string) => {
        handleUpdate('GameUserSettings', 'ServerSettings', 'MapName', mapArg);
        await refreshInstalledMods();
        setShowMapHubModal(false);
    }, [handleUpdate, refreshInstalledMods]);

    // Turn the editor state into the INI texts that would be written
    const buildSavePayload = () => {
            const inRawMode = viewMode === 'gus' || viewMode === 'game';
            const overwriteGus = inRawMode || (rawModifiedRef.current.gus && !visualModifiedRef.current.gus);
            const overwriteGame = inRawMode || (rawModifiedRef.current.game && !visualModifiedRef.current.game);

            let gusString = rawText.gus;
            let gameString = rawText.game;
            let parsedGus = overwriteGus ? parseIniContent(rawText.gus) : configs.GameUserSettings;
            let parsedGame = overwriteGame ? parseIniContent(rawText.game) : configs.Game;

            if (!overwriteGus) {
                const srv = configs.GameUserSettings.get('ServerSettings');
                const url = configs.GameUserSettings.get('URL');
                if (srv && url) {
                    if (srv.has('Port')) url.set('Port', srv.get('Port')!);
                    if (srv.has('QueryPort')) url.set('QueryPort', srv.get('QueryPort')!);
                }
                gusString = generateIniContent(configs.GameUserSettings);
                parsedGus = configs.GameUserSettings;
            }

            if (!overwriteGame) {
                gameString = generateIniContent(configs.Game);
                if (!gameString.includes('[/Script/ShooterGame.ShooterGameMode]')) {
                    gameString = '[/Script/ShooterGame.ShooterGameMode]\n' + gameString;
                }
                parsedGame = configs.Game;
            }

            return {
                parsedConfigs: { GameUserSettings: parsedGus, Game: parsedGame },
                gusString,
                gameString,
                overwriteGus,
                overwriteGame,
            };
    };

    // Save is two-step: list what changed and ask for confirmation, then write
    const [pendingSave, setPendingSave] = useState<null | { payload: ReturnType<typeof buildSavePayload>; changes: PendingChange[] }>(null);

    const handleSave = () => {
        if (!selectedServerId) return;
        // Never write settings that were not loaded from this server's files (load failed, still in
        // flight, or the selection changed) — that would replace its INI values with another server's.
        if (loadedServerIdRef.current !== selectedServerId) {
            toast.error(t('configEditor.toasts.notLoaded', 'Configuration is not loaded for this server yet. Reload and try again.'));
            return;
        }
        const payload = buildSavePayload();
        const changes = computeConfigChanges(payload.parsedConfigs, savedConfigs, {
            includeDeletions: payload.overwriteGus || payload.overwriteGame,
            rawGusChanged: payload.overwriteGus && payload.gusString !== savedRawText.gus,
            rawGameChanged: payload.overwriteGame && payload.gameString !== savedRawText.game,
        });
        if (changes.length === 0) {
            toast(t('configEditor.saveDialog.noChanges', 'No changes to save'), {
                icon: <Info className="w-4 h-4 text-[var(--accent)]" strokeWidth={1.5} />,
            });
            return;
        }
        setPendingSave({ payload, changes });
    };

    const performSave = async ({ parsedConfigs, gusString, gameString, overwriteGus, overwriteGame }: ReturnType<typeof buildSavePayload>, changes: PendingChange[]) => {
        if (!selectedServerId) return;
        setPendingSave(null);
        setIsLoading(true);
        try {
            // Only write the files that actually changed
            const gusChanged = changes.some(c => c.file === 'GameUserSettings');
            const gameChanged = changes.some(c => c.file === 'Game');
            await Promise.all([
                gusChanged ? saveConfig(selectedServerId, 'GameUserSettings', gusString, overwriteGus) : Promise.resolve(),
                gameChanged ? saveConfig(selectedServerId, 'Game', gameString, overwriteGame) : Promise.resolve(),
            ]);

            // Re-sync in-memory snapshots so subsequent saves & tab switches reflect what is now on disk
            setSavedConfigs(prev => {
                const merge = (base: CaseInsensitiveMap<CaseInsensitiveMap<string>>, written: string) => {
                    const next = base.clone();
                    for (const [section, values] of parseIniContent(written)) {
                        const sec = (next.get(section) ?? new CaseInsensitiveMap<string>()).clone();
                        for (const [k, v] of values) sec.set(k, v);
                        next.set(section, sec);
                    }
                    return next;
                };
                return {
                    GameUserSettings: gusChanged
                        ? (overwriteGus ? parseIniContent(gusString) : merge(prev.GameUserSettings, gusString))
                        : prev.GameUserSettings,
                    Game: gameChanged
                        ? (overwriteGame ? parseIniContent(gameString) : merge(prev.Game, gameString))
                        : prev.Game,
                };
            });
            setConfigs(parsedConfigs);
            checkModifications(parsedConfigs);
            setSavedRawText(prev => ({
                gus: gusChanged ? gusString : prev.gus,
                game: gameChanged ? gameString : prev.game,
            }));
            setRawText(prev => ({
                gus: gusChanged ? gusString : prev.gus,
                game: gameChanged ? gameString : prev.game,
            }));
            if (gusChanged) {
                rawModifiedRef.current.gus = false;
                visualModifiedRef.current.gus = false;
            }
            if (gameChanged) {
                rawModifiedRef.current.game = false;
                visualModifiedRef.current.game = false;
            }

            // Extract critical settings from the parsed configs and sync to database
            // This ensures settings are always saved even if INI parsing in backend fails
            const serverSettings = parsedConfigs.GameUserSettings.get('ServerSettings');
            const sessionSettings = parsedConfigs.GameUserSettings.get('SessionSettings');
            const urlSettings = parsedConfigs.GameUserSettings.get('URL');
            const gameSessionSettings = parsedConfigs.GameUserSettings.get('/Script/Engine.GameSession');

            const getSetting = (map: Map<string, string> | undefined, key: string): string | undefined => {
                if (!map) return undefined;
                return map.get(key);
            };

            const updateParams: Parameters<typeof updateServerSettings>[0] = {
                serverId: selectedServerId
            };

            // Map name
            const mapName = getSetting(serverSettings, 'MapName') || getSetting(serverSettings, 'ServerMap');
            if (mapName) {
                updateParams.mapName = mapName;

                if (isOfficialMap(mapName)) {
                    // Official map - clean up -MapModID if present
                    const server = useServerStore.getState().servers.find(s => s.id === selectedServerId);
                    const currentCustomArgs = server?.config?.customArgs || server?.config?.custom_args || '';
                    if (/-MapModID=[^\s]+/i.test(currentCustomArgs)) {
                        updateParams.customArgs = currentCustomArgs.replace(/-MapModID=[^\s]+/gi, '').replace(/\s+/g, ' ').trim();
                    }
                } else {
                    // If it is a modded map or installed mod map, auto-inject launch arguments
                    let targetModId: string | undefined = undefined;
                    const moddedPreset = getModdedMapByMapArg(mapName, 'ASA');
                    if (moddedPreset?.mapModId) {
                        targetModId = moddedPreset.mapModId;
                    } else {
                        const matchedMod = installedMods.find(m =>
                            m.id === mapName ||
                            detectMapArgumentFromMod(m).toLowerCase() === mapName.toLowerCase() ||
                            m.name.toLowerCase() === mapName.toLowerCase()
                        );
                        if (matchedMod?.id) {
                            targetModId = matchedMod.id;
                        }
                    }

                    if (targetModId) {
                        const server = useServerStore.getState().servers.find(s => s.id === selectedServerId);
                        const currentCustomArgs = server?.config?.customArgs || server?.config?.custom_args || '';
                        const newCustomArgs = buildLaunchArgs({ mapModId: targetModId }, currentCustomArgs);
                        if (newCustomArgs !== currentCustomArgs) {
                            updateParams.customArgs = newCustomArgs;
                        }
                    }
                }
            }

            // Clean up legacy/incorrect ServerName key in GameUserSettings.ini to avoid conflicts
            if (serverSettings) {
                serverSettings.delete('ServerName');
            }

            // Session name / Server name
            const sessionName = getSetting(sessionSettings, 'SessionName') || 
                                getSetting(serverSettings, 'SessionName') || 
                                getSetting(serverSettings, 'ServerName');
            if (sessionName) updateParams.sessionName = sessionName;

            // Max players
            const maxPlayers = getSetting(serverSettings, 'MaxPlayers') || 
                               getSetting(sessionSettings, 'MaxPlayers') || 
                               getSetting(gameSessionSettings, 'MaxPlayers');
            if (maxPlayers) updateParams.maxPlayers = parseInt(maxPlayers, 10);

            // Passwords
            const serverPassword = getSetting(serverSettings, 'ServerPassword');
            if (serverPassword !== undefined) updateParams.serverPassword = serverPassword;

            const adminPassword = getSetting(serverSettings, 'ServerAdminPassword');
            if (adminPassword) updateParams.adminPassword = adminPassword;

            // Ports from ServerSettings or URL section (prioritize ServerSettings where visual editor fields reside)
            const gamePort = getSetting(serverSettings, 'Port') || getSetting(serverSettings, 'GamePort') || getSetting(urlSettings, 'Port');
            if (gamePort) {
                updateParams.gamePort = parseInt(gamePort, 10);
                if (urlSettings) urlSettings.set('Port', gamePort);
            }

            const queryPort = getSetting(serverSettings, 'QueryPort') || getSetting(urlSettings, 'QueryPort');
            if (queryPort) {
                updateParams.queryPort = parseInt(queryPort, 10);
                if (urlSettings) urlSettings.set('QueryPort', queryPort);
            }

            // RCON port from ServerSettings
            const rconPort = getSetting(serverSettings, 'RCONPort');
            if (rconPort) updateParams.rconPort = parseInt(rconPort, 10);

            // IP Address from ServerSettings
            const ipAddress = getSetting(serverSettings, 'IPAddress') || getSetting(serverSettings, 'MultiHome') || getSetting(urlSettings, 'MultiHome');
            if (ipAddress !== undefined) updateParams.ipAddress = ipAddress;

            // Sync critical settings to database — only the ones that differ from what the DB has,
            // and skip the call entirely when nothing changed (it also re-checks the firewall)
            const current = useServerStore.getState().servers.find(s => s.id === selectedServerId);
            if (current) {
                const known: Partial<Record<keyof typeof updateParams, unknown>> = {
                    mapName: current.config?.mapName,
                    sessionName: current.config?.sessionName,
                    maxPlayers: current.config?.maxPlayers,
                    serverPassword: current.config?.serverPassword ?? '',
                    adminPassword: current.config?.adminPassword,
                    gamePort: current.ports?.gamePort,
                    queryPort: current.ports?.queryPort,
                    rconPort: current.ports?.rconPort,
                    ipAddress: current.ipAddress ?? '',
                    customArgs: current.config?.customArgs ?? current.config?.custom_args ?? '',
                };
                for (const k of Object.keys(updateParams) as (keyof typeof updateParams)[]) {
                    if (k !== 'serverId' && k in known && String(known[k] ?? '') === String(updateParams[k] ?? '')) {
                        delete updateParams[k];
                    }
                }
            }
            if (Object.keys(updateParams).length > 1) {
                await updateServerSettings(updateParams);
                // Refresh servers list to reflect updates in UI
                await useServerStore.getState().refreshServers();
            }

            toast.success(t('configEditor.toasts.saveSuccess'));
            toast((toastItem) => (
                <div className="flex items-center gap-3 w-full">
                    <AlertTriangle className="w-4 h-4 text-[var(--warning)] shrink-0" strokeWidth={1.5} />
                    <span className="font-medium text-xs text-[var(--text-primary)] flex-1">{t('configEditor.toasts.restartRequired')}</span>
                    <button
                        type="button"
                        onClick={() => toast.dismiss(toastItem.id)}
                        className="p-1 hover:bg-[var(--surface-hover)] rounded-[6px] transition-colors shrink-0 cursor-pointer"
                    >
                        <X className="w-4 h-4 text-[var(--text-muted)] hover:text-[var(--text-primary)]" strokeWidth={1.5} />
                    </button>
                </div>
            ), {
                duration: 10000,
                icon: null,
                style: {
                    background: 'var(--surface)',
                    color: 'var(--text-primary)',
                    border: '1px solid var(--warning)',
                    maxWidth: '450px',
                },
            });

        } catch (err) {
            console.error(err);
            toast.error(t('configEditor.toasts.saveError'));
        } finally {
            setIsLoading(false);
        }
    };

    const copyToClipboard = async (text: string) => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
        toast.success(t('configEditor.toasts.copySuccess'));
    };

    const getValue = (source: 'GameUserSettings' | 'Game', section: string, key: string, defaultValue?: string) => {
        const fileMap = configs[source];
        if (!fileMap) return defaultValue ?? '';
        const sectionMap = fileMap.get(section);
        if (!sectionMap) return defaultValue ?? '';
        return sectionMap.get(key) ?? defaultValue ?? '';
    };

    const categories = useMemo(() => getAllCategories(), []);

    // Searchable text for every group/field across ALL tabs and both INI files: INI key (also split
    // into words), section, English + translated label/description, dropdown options, group title and
    // tab name. Accent-insensitive so "domesticacao" finds "Domesticação".
    const searchIndex = useMemo(() => {
        const field = (f: ConfigField) => normalizeSearchText([
            f.key, splitCamelCase(f.key), f.section,
            f.label, t(`configEditor.fields.${f.key}.label`, { defaultValue: f.label }),
            f.description ?? '', f.description ? t(`configEditor.fields.${f.key}.description`, { defaultValue: f.description }) : '',
            ...(f.options ?? []).map(o => `${o.label} ${optionLabel(t, f.key, o)} ${o.value}`)
        ].join(' '));
        return categories.flatMap(({ category, info, groups }) => groups.map(group => ({
            category,
            group,
            groupText: normalizeSearchText([
                group.title,
                t(`configEditor.groups.${groupTitleKey(group.title)}.title`, { defaultValue: group.title }),
                info.label,
                t(`configEditor.categories.${category}`, { defaultValue: info.label })
            ].join(' ')),
            fieldTexts: group.fields.map(field)
        })));
    }, [categories, t, i18n.language]);

    // Search results per tab, keyed by `${category}:${source}` (drives the counts in the sidebar)
    const searchResults = useMemo(() => {
        const terms = normalizeSearchText(searchQuery).split(/\s+/).filter(Boolean);
        if (terms.length === 0) return null;
        const matches = (text: string) => terms.every(term => text.includes(term));

        const results: { category: string; group: ConfigGroup }[] = [];
        const countByTab = new Map<string, number>();
        for (const { category, group, groupText, fieldTexts } of searchIndex) {
            // A matching group/tab name shows the whole group; otherwise only the matching fields
            const fields = matches(groupText)
                ? group.fields
                : group.fields.filter((_, i) => matches(`${groupText} ${fieldTexts[i]}`));
            if (fields.length === 0) continue;
            results.push({ category, group: { ...group, fields } });
            const tabKey = `${category}:${group.source}`;
            countByTab.set(tabKey, (countByTab.get(tabKey) ?? 0) + fields.length);
        }
        return { results, countByTab };
    }, [searchQuery, searchIndex]);

    const filteredGroups = useMemo(() => {
        if (searchResults) {
            return searchResults.results
                .filter(r => !searchScope || (r.category === searchScope.category && r.group.source === searchScope.source))
                .map(r => r.group);
        }
        const groups = categories.find(c => c.category === activeCategory)?.groups || [];
        // Filter groups by activeFileFilter
        return groups.filter(g => g.source === activeFileFilter);
    }, [activeCategory, activeFileFilter, searchResults, searchScope, categories]);

    // Preset handler
    const handleApplyPreset = (preset: ConfigPreset) => {
        const newConfigs = applyPreset(preset, configs);
        setConfigs({
            GameUserSettings: newConfigs.GameUserSettings,
            Game: newConfigs.Game
        });
        visualModifiedRef.current = { gus: true, game: true };
        rawModifiedRef.current = { gus: false, game: false };

        // Keep raw text synchronized with applied preset
        setRawText({
            gus: generateIniContent(newConfigs.GameUserSettings),
            game: generateIniContent(newConfigs.Game)
        });

        setCurrentPreset(preset.id);
        toast.success(t('configEditor.toasts.presetApplied', { name: preset.name }));
        checkModifications(newConfigs);
    };

    const handleSaveCurrentAsPreset = useCallback((name: string, description: string) => {
        const preset = createPresetFromConfig(name, description, configs);
        saveCustomPreset(preset);
        setCurrentPreset(preset.id);
        toast.success(t('configEditor.toasts.presetSaved', 'Preset saved successfully'));
    }, [configs, t]);

    const handleUpdatePresetWithCurrent = useCallback((presetId: string) => {
        const currentPresetObj = getCustomPresets().find(p => p.id === presetId);
        if (!currentPresetObj) return;

        const updatedData = createPresetFromConfig(currentPresetObj.name, currentPresetObj.description, configs);
        updateCustomPreset(presetId, {
            settings: updatedData.settings
        });
        toast.success(t('configEditor.toasts.presetUpdated', { name: currentPresetObj.name, defaultValue: `Preset "${currentPresetObj.name}" updated with current settings` }));
    }, [configs, t]);

    // Custom Level Generator Functions
    const applyDinoLevel = (level: number) => {
        setCustomDinoLevel(level);
        const difficulty = (level / 30).toFixed(1);
        handleUpdate('GameUserSettings', 'ServerSettings', 'OverrideOfficialDifficulty', difficulty);
        handleUpdate('GameUserSettings', 'ServerSettings', 'DifficultyOffset', '1.0');
        toast.success(t('configEditor.toasts.dinoLevelSet', { level }));
    };

    const applyPlayerLevel = (maxLevel: number) => {
        setCustomPlayerLevel(maxLevel);

        // Generate XP ramp using cumulative totals
        const levels = [];
        let total = 0;
        for (let i = 0; i < maxLevel - 1; i++) {
            // i = 0 represents the transition from Level 1 to Level 2.
            const xp = Math.floor(10 * Math.pow(i + 1, 2.2));
            total += xp;
            levels.push(`ExperiencePointsForLevel[${i}]=${total}`);
        }

        const rampString = `(${levels.join(',')})`;

        handleUpdate('Game', '/Script/ShooterGame.ShooterGameMode', 'LevelExperienceRampOverrides', rampString);
        handleUpdate('Game', '/Script/ShooterGame.ShooterGameMode', 'OverrideMaxExperiencePointsPlayer', (total + 1).toString());
        toast.success(t('configEditor.toasts.playerLevelSet', { level: maxLevel }));
    };

    const conflicts = useMemo(() => {
        const issues: { type: 'warning' | 'error', message: string }[] = [];

        // 1. Taming Conflict
        const disableTaming = getValue('Game', '/Script/ShooterGame.ShooterGameMode', 'bDisableDinoTaming');
        const tamingSpeed = getValue('GameUserSettings', 'ServerSettings', 'TamingSpeedMultiplier');
        if (disableTaming === 'True' && parseFloat(tamingSpeed) > 1) {
            issues.push({
                type: 'warning',
                message: t('configEditor.validation.tamingConflict')
            });
        }

        // 2. Friendly Fire Conflict
        const disableFF = getValue('Game', '/Script/ShooterGame.ShooterGameMode', 'bPvEDisableFriendlyFire');
        const ffMult = getValue('Game', '/Script/ShooterGame.ShooterGameMode', 'bPvEFriendlyFireMultiplier');
        if (disableFF === 'True' && parseFloat(ffMult) !== 1) {
            issues.push({
                type: 'warning',
                message: t('configEditor.validation.friendlyFireConflict')
            });
        }

        // 3. Ultra High Rates Warning
        const xpMult = getValue('GameUserSettings', 'ServerSettings', 'XPMultiplier');
        if (parseFloat(xpMult) > 50) {
            issues.push({
                type: 'warning',
                message: t('configEditor.validation.xpWarning')
            });
        }

        // 4. PvE + Offline PvP Conflict
        const pveMode = getValue('GameUserSettings', 'ServerSettings', 'ServerPVE');
        const offlinePvP = getValue('GameUserSettings', 'ServerSettings', 'PreventOfflinePvP');
        if (pveMode === 'True' && offlinePvP === 'True') {
            issues.push({
                type: 'warning',
                message: t('configEditor.validation.pveOfflinePvpConflict', 'PvE Mode is enabled alongside Prevent Offline PvP. Offline PvP protection is redundant in PvE mode — consider disabling it to avoid confusion.')
            });
        }

        // 5. MaxDifficulty vs OverrideOfficialDifficulty Conflict
        const maxDifficulty = getValue('GameUserSettings', 'ServerSettings', 'MaxDifficulty');
        const overrideDiff = parseFloat(getValue('GameUserSettings', 'ServerSettings', 'OverrideOfficialDifficulty'));
        if (maxDifficulty.toLowerCase() === 'true' && !Number.isNaN(overrideDiff) && Math.abs(overrideDiff - 5.0) > 0.001) {
            issues.push({
                type: 'warning',
                message: t(
                    'configEditor.validation.maxDifficultyConflict',
                    'MaxDifficulty is enabled (caps wild dino max level at 150 / difficulty 5.0), overriding OverrideOfficialDifficulty ({{value}}). Disable MaxDifficulty to apply custom max wild dino levels.',
                    { value: overrideDiff }
                )
            });
        }

        return issues;
    }, [configs, t]);

    // Sidebar resize handlers
    const startResizing = (e: React.MouseEvent) => {
        e.preventDefault();
        setIsResizing(true);
    };

    useEffect(() => {
        const handleMouseMove = (e: MouseEvent) => {
            if (!isResizing) return;
            const newWidth = e.clientX;
            if (newWidth >= 200 && newWidth <= 500) {
                setSidebarWidth(newWidth);
            }
        };

        const handleMouseUp = () => {
            setIsResizing(false);
        };

        if (isResizing) {
            document.addEventListener('mousemove', handleMouseMove);
            document.addEventListener('mouseup', handleMouseUp);
        }

        return () => {
            document.removeEventListener('mousemove', handleMouseMove);
            document.removeEventListener('mouseup', handleMouseUp);
        };
    }, [isResizing]);

    const viewTabs: Array<{ id: typeof viewMode; label: string; icon: LucideIcon }> = [
        { id: 'visual', label: t('configEditor.tabs.visual'), icon: Sliders },
        { id: 'gus', label: t('configEditor.tabs.gus'), icon: FileText },
        { id: 'game', label: t('configEditor.tabs.game'), icon: FileText },
        { id: 'levels', label: t('configEditor.tabs.levels'), icon: GraduationCap },
        { id: 'stats', label: t('configEditor.tabs.stats'), icon: BarChart3 },
        { id: 'anti-cheat', label: t('configEditor.tabs.antiCheat'), icon: Shield },
        { id: 'advanced', label: t('configEditor.tabs.advanced'), icon: Sliders },
    ];

    return (
        <div className="h-full min-h-0 flex flex-col rounded-[12px] overflow-hidden border border-[var(--border)] bg-[var(--bg-primary)]">
            {/* Header */}
            <div className="shrink-0 px-6 py-4 border-b border-[var(--border)] flex flex-col gap-4 bg-[var(--bg-deep)]">
                <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3 flex-1 flex-wrap min-w-0">
                        <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center text-[var(--accent)] shrink-0">
                                <Sliders className="w-4 h-4" strokeWidth={1.5} />
                            </div>
                            <h2 className="text-lg font-medium tracking-tight text-[var(--text-primary)]">
                                {t('configEditor.title')}
                            </h2>
                        </div>

                        <div className="w-56">
                            <ServerSelect
                                value={selectedServerId}
                                onChange={(id) => setSelectedServerId(id)}
                                accentColor="sky"
                            />
                        </div>

                        <PresetSelector
                            onApplyPreset={handleApplyPreset}
                            currentPreset={currentPreset}
                            onSaveCurrentAsPreset={handleSaveCurrentAsPreset}
                            onUpdatePresetWithCurrent={handleUpdatePresetWithCurrent}
                        />

                        <button
                            type="button"
                            onClick={() => setShowPresetHub(true)}
                            className="h-9 px-3 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] text-xs font-medium flex items-center gap-2 transition-colors duration-150 ease-unslop cursor-pointer"
                            title={t('configEditor.templateHubTitle', 'Server Templates Hub: Export or import server presets')}
                        >
                            <Layers className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                            <span>{t('configEditor.templateHub', 'Template Hub')}</span>
                        </button>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                        <a
                            href="https://ark.wiki.gg/wiki/Server_configuration"
                            target="_blank"
                            rel="noreferrer"
                            className="h-9 px-3 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-medium flex items-center gap-2 transition-colors duration-150 ease-unslop cursor-pointer"
                        >
                            <ExternalLink className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                            <span>{t('configEditor.buttons.wiki')}</span>
                        </a>
                        <button
                            type="button"
                            onClick={handleSave}
                            disabled={isLoading}
                            className="h-9 flex items-center gap-2 px-4 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] text-xs font-medium rounded-[8px] transition-[background-color,opacity,transform] duration-150 ease-unslop active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                        >
                            {isLoading ? (
                                <Loader2 className="w-4 h-4 animate-spin shrink-0" strokeWidth={1.5} />
                            ) : (
                                <Save className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                            )}
                            <span>{t('configEditor.buttons.save')}</span>
                        </button>
                    </div>
                </div>

                {/* Navigation Tabs */}
                <div
                    role="tablist"
                    aria-label={t('configEditor.title')}
                    className="flex items-center gap-1 bg-[var(--bg-primary)] p-1 rounded-[10px] self-start border border-[var(--border)] max-w-full overflow-x-auto scrollbar-thin"
                >
                    {viewTabs.map(({ id, label, icon: TabIcon }) => {
                        const isActive = viewMode === id;
                        return (
                            <button
                                key={id}
                                type="button"
                                role="tab"
                                aria-selected={isActive}
                                onClick={() => switchViewMode(id)}
                                className={cn(
                                    'h-8 px-3 rounded-[6px] text-xs font-medium transition-colors duration-150 ease-unslop flex items-center gap-2 shrink-0 cursor-pointer border',
                                    isActive
                                        ? 'bg-[var(--surface-active)] text-[var(--text-primary)] border-[var(--border-hover)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border-transparent'
                                )}
                            >
                                <TabIcon className={cn('w-4 h-4 shrink-0', isActive ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]')} strokeWidth={1.5} />
                                <span>{label}</span>
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Validation Banner */}
            {conflicts.length > 0 && viewMode === 'visual' && (
                <div className="shrink-0 bg-[var(--surface)] border-b border-[var(--warning)]/30 px-6 py-3 flex flex-col gap-2">
                    {conflicts.map((issue, idx) => (
                        <div key={idx} className="flex items-start gap-2.5 text-xs">
                            <AlertTriangle className="w-4 h-4 text-[var(--warning)] mt-0.5 shrink-0" strokeWidth={1.5} />
                            <span className="text-[var(--text-primary)] leading-relaxed">{issue.message}</span>
                        </div>
                    ))}
                </div>
            )}

            {/* Main Content */}
            <div className="flex-1 min-h-0 flex overflow-hidden relative">
                {viewMode === 'anti-cheat' ? (
                    <div className="w-full h-full overflow-y-auto bg-[var(--bg-primary)]">
                        <AntiCheatDashboard serverId={selectedServerId} />
                    </div>
                ) : viewMode === 'advanced' ? (
                    <div className="w-full h-full overflow-y-auto bg-[var(--bg-primary)] p-6">
                        <AdvancedConfigDashboard serverId={selectedServerId} />
                    </div>
                ) : viewMode === 'visual' ? (
                    <>
                        {/* Sidebar */}
                        <div
                            className={cn(
                                'bg-[var(--bg-deep)] border-r border-[var(--border)] overflow-hidden h-full min-h-0 shrink-0 relative transition-[width] duration-200 ease-unslop flex flex-col',
                                isSidebarCollapsed && 'w-0 overflow-hidden border-r-0'
                            )}
                            style={{ width: isSidebarCollapsed ? 0 : `${sidebarWidth}px` }}
                        >
                            {!isSidebarCollapsed && (
                                <>
                                    <div className="shrink-0 p-4 border-b border-[var(--border)]">
                                        <div className="relative">
                                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)] pointer-events-none" strokeWidth={1.5} />
                                            <input
                                                type="text"
                                                placeholder={t('configEditor.placeholders.searchSettings')}
                                                value={searchQuery}
                                                onChange={(e) => {
                                                    setSearchQuery(e.target.value);
                                                    setSearchScope(null);
                                                }}
                                                className="w-full h-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] pl-9 pr-8 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] transition-colors duration-150 ease-unslop"
                                            />
                                            {searchQuery && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setSearchQuery('');
                                                        setSearchScope(null);
                                                    }}
                                                    className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors duration-150 ease-unslop"
                                                    title={t('common.clear', 'Clear')}
                                                    aria-label={t('common.clear', 'Clear')}
                                                >
                                                    <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                                                </button>
                                            )}
                                        </div>
                                        {searchResults && (
                                            <p className="text-xs text-[var(--text-muted)] mt-2 px-1 tabular-nums">
                                                {t('configEditor.search.resultsSummary', {
                                                    defaultValue: '{{count}} settings found in {{tabs}} tabs',
                                                    count: searchResults.results.reduce((n, r) => n + r.group.fields.length, 0),
                                                    tabs: searchResults.countByTab.size
                                                })}
                                            </p>
                                        )}
                                    </div>
                                    <div className="p-3 space-y-6 overflow-y-auto flex-1 min-h-0 custom-scrollbar">
                                        {([
                                            { source: 'GameUserSettings' as const, heading: t('configEditor.sidebar.gus', 'GameUserSettings.ini') },
                                            { source: 'Game' as const, heading: t('configEditor.sidebar.gameIni', 'Game.ini') }
                                        ]).map(({ source, heading }) => (
                                            <div key={source} className="flex flex-col gap-0.5 text-left">
                                                <h3 className="text-xs font-medium text-[var(--text-muted)] px-3 mb-2 font-mono">{heading}</h3>
                                                {categories
                                                    .filter(c => c.groups.some(g => g.source === source))
                                                    .map(({ category, info }) => {
                                                        const matchCount = searchResults?.countByTab.get(`${category}:${source}`) ?? 0;
                                                        const isActive = searchResults
                                                            ? searchScope?.category === category && searchScope.source === source
                                                            : activeCategory === category && activeFileFilter === source;
                                                        return (
                                                            <button
                                                                key={`${category}-${source}`}
                                                                type="button"
                                                                disabled={!!searchResults && matchCount === 0}
                                                                onClick={() => {
                                                                    if (searchResults) {
                                                                        setSearchScope(isActive ? null : { category, source });
                                                                        return;
                                                                    }
                                                                    setActiveCategory(category);
                                                                    setActiveFileFilter(source);
                                                                }}
                                                                className={cn(
                                                                    'w-full h-9 flex items-center gap-2.5 px-3 rounded-[8px] text-xs font-medium transition-colors duration-150 ease-unslop border text-left cursor-pointer disabled:opacity-30 disabled:cursor-default',
                                                                    isActive
                                                                        ? 'bg-[var(--surface-active)] border-[var(--border-hover)] text-[var(--text-primary)] shadow-[inset_2px_0_0_0_var(--accent)]'
                                                                        : 'bg-transparent border-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                                                                )}
                                                            >
                                                                <CategoryIcon
                                                                    category={category}
                                                                    className={isActive ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}
                                                                />
                                                                <span className="flex-1 truncate">{t(`configEditor.categories.${category}`, { defaultValue: info.label })}</span>
                                                                {searchResults && matchCount > 0 && (
                                                                    <span className="text-xs font-mono tabular-nums text-[var(--accent)]">{matchCount}</span>
                                                                )}
                                                            </button>
                                                        );
                                                    })
                                                }
                                            </div>
                                        ))}
                                    </div>

                                    {/* Resize Handle */}
                                    <div
                                        className={cn(
                                            'absolute top-0 right-0 w-1 h-full cursor-col-resize hover:bg-[var(--accent)]/40 transition-colors duration-150 z-10',
                                            isResizing && 'bg-[var(--accent)]'
                                        )}
                                        onMouseDown={startResizing}
                                    />
                                </>
                            )}
                        </div>

                        {/* Collapse/Expand Button */}
                        <button
                            type="button"
                            onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
                            aria-label={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                            className="absolute top-16 left-0 z-20 w-6 h-9 bg-[var(--surface)] border border-l-0 border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] transition-colors duration-150 ease-unslop flex items-center justify-center rounded-r-[8px] cursor-pointer"
                            style={{ marginLeft: isSidebarCollapsed ? '0px' : `${sidebarWidth}px` }}
                        >
                            {isSidebarCollapsed ? (
                                <ChevronRight className="w-4 h-4" strokeWidth={1.5} />
                            ) : (
                                <ChevronLeft className="w-4 h-4" strokeWidth={1.5} />
                            )}
                        </button>

                        {/* Editor Area */}
                        <div className="flex-1 min-h-0 overflow-y-auto bg-[var(--bg-primary)] p-6 custom-scrollbar">
                            {isLoading && !configs.GameUserSettings.size ? (
                                <div className="flex items-center justify-center h-full">
                                    <div className="flex flex-col items-center gap-3">
                                        <div className="w-10 h-10 rounded-[10px] bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center text-[var(--accent)]">
                                            <Loader2 className="w-5 h-5 animate-spin" strokeWidth={1.5} />
                                        </div>
                                        <span className="text-[var(--text-secondary)] text-xs font-medium">{t('configEditor.loading')}</span>
                                    </div>
                                </div>
                            ) : filteredGroups.length > 0 ? (
                                <div className="space-y-8 max-w-4xl mx-auto">
                                    {activeCategory === 'server' && activeFileFilter === 'GameUserSettings' && !searchQuery && (
                                        <PlatformSelector serverId={selectedServerId} />
                                    )}
                                    {filteredGroups.map((group, idx) => (
                                        <section key={idx} className="space-y-4">
                                            {/* Section Header */}
                                            <div className="flex items-center justify-between gap-3 pb-3 border-b border-[var(--border)]">
                                                <div className="flex items-center gap-2.5 min-w-0">
                                                    <h3 className="text-base font-medium text-[var(--text-primary)] truncate">
                                                        {t(`configEditor.groups.${groupTitleKey(group.title)}.title`, { defaultValue: group.title })}
                                                    </h3>
                                                </div>
                                                <div className="flex items-center gap-2 shrink-0">
                                                    {searchResults && (
                                                        <span className="text-xs px-2 py-0.5 rounded-[4px] bg-[var(--surface)] border border-[var(--border)] text-[var(--text-secondary)] flex items-center gap-1.5">
                                                            <CategoryIcon category={group.category} className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                                                            <span>{t(`configEditor.categories.${group.category}`, { defaultValue: CATEGORY_INFO[group.category]?.label ?? group.category })}</span>
                                                        </span>
                                                    )}
                                                    <span className="font-mono text-xs px-2 py-0.5 rounded-[4px] bg-[var(--surface)] border border-[var(--border)] text-[var(--text-muted)]">
                                                        {group.source === 'GameUserSettings' ? 'GameUserSettings.ini' : 'Game.ini'}
                                                    </span>
                                                </div>
                                            </div>
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                                                {group.fields.map((field) => (
                                                    <ConfigInput
                                                        key={`${field.section}.${field.key}`}
                                                        field={field}
                                                        value={getValue(group.source as any, field.section, field.key, field.defaultValue)}
                                                        source={group.source as any}
                                                        onFieldChange={handleUpdate}
                                                        isModified={modifiedSettings.has(`${field.section}.${field.key}`)}
                                                        onFieldReset={handleReset}
                                                        installedMods={field.key === 'MapName' ? installedMods : undefined}
                                                        selectedServerId={selectedServerId}
                                                        onOpenMapHub={() => setShowMapHubModal(true)}
                                                        onRefreshInstalledMods={refreshInstalledMods}
                                                        fileValue={savedConfigs[group.source === 'Game' ? 'Game' : 'GameUserSettings'].get(field.section)?.get(field.key)}
                                                    />
                                                ))}
                                            </div>
                                        </section>
                                    ))}
                                </div>
                            ) : (
                                <div className="flex flex-col items-center justify-center h-full text-[var(--text-muted)] space-y-3">
                                    <div className="w-12 h-12 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center">
                                        <Search className="w-5 h-5 text-[var(--text-muted)]" strokeWidth={1.5} />
                                    </div>
                                    <div className="text-center">
                                        <p className="text-sm font-medium text-[var(--text-primary)]">{t('configEditor.emptyState.title')}</p>
                                        <p className="text-xs text-[var(--text-secondary)] mt-1">{t('configEditor.emptyState.description', { query: searchQuery })}</p>
                                    </div>
                                </div>
                            )}
                        </div>
                    </>
                ) : viewMode === 'levels' ? (
                    <div className="flex-1 min-h-0 overflow-y-auto p-6 bg-[var(--bg-primary)] custom-scrollbar">
                        <div className="max-w-3xl mx-auto space-y-6">
                            <div className="bg-[var(--surface)] rounded-[12px] p-6 border border-[var(--border)]">
                                <div className="flex items-center gap-3 mb-2">
                                    <div className="w-9 h-9 rounded-[8px] bg-[var(--bg-deep)] border border-[var(--border)] flex items-center justify-center text-[var(--accent)] shrink-0">
                                        <GraduationCap className="w-4 h-4" strokeWidth={1.5} />
                                    </div>
                                    <div>
                                        <h2 className="text-base font-medium text-[var(--text-primary)]">
                                            {t('configEditor.levelsGenerator.title')}
                                        </h2>
                                        <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                            {t('configEditor.levelsGenerator.subtitle')}
                                        </p>
                                    </div>
                                </div>

                                <div className="grid gap-6 md:grid-cols-2 mt-6">
                                    {/* Dino Levels */}
                                    <div className="space-y-3 bg-[var(--bg-deep)] p-4 rounded-[10px] border border-[var(--border)]">
                                        <label className="block text-xs font-medium text-[var(--text-primary)]">
                                            {t('configEditor.levelsGenerator.dinoLevelLabel')}
                                        </label>
                                        <NumberInput
                                            integer
                                            value={customDinoLevel}
                                            onValueChange={setCustomDinoLevel}
                                            className="w-full h-10 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] px-3 text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none transition-colors duration-150 ease-unslop font-mono text-base tabular-nums"
                                            min={1}
                                        />
                                        <button
                                            type="button"
                                            onClick={() => applyDinoLevel(customDinoLevel)}
                                            className="w-full h-9 px-4 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] rounded-[8px] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer"
                                        >
                                            {t('configEditor.levelsGenerator.applyDinoLevel')}
                                        </button>
                                        <p className="text-xs text-[var(--text-muted)] font-mono tabular-nums">
                                            {t('configEditor.levelsGenerator.dinoLevelReset', { offset: (customDinoLevel / 30).toFixed(1) })}
                                        </p>
                                    </div>

                                    {/* Player Levels */}
                                    <div className="space-y-3 bg-[var(--bg-deep)] p-4 rounded-[10px] border border-[var(--border)]">
                                        <label className="block text-xs font-medium text-[var(--text-primary)]">
                                            {t('configEditor.levelsGenerator.playerLevelLabel')}
                                        </label>
                                        <NumberInput
                                            integer
                                            value={customPlayerLevel}
                                            onValueChange={setCustomPlayerLevel}
                                            min={1}
                                            className="w-full h-10 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] px-3 text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none transition-colors duration-150 ease-unslop font-mono text-base tabular-nums"
                                        />
                                        <button
                                            type="button"
                                            onClick={() => applyPlayerLevel(customPlayerLevel)}
                                            className="w-full h-9 px-4 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-[8px] text-xs font-medium transition-colors duration-150 ease-unslop cursor-pointer"
                                        >
                                            {t('configEditor.levelsGenerator.generateXpRamp')}
                                        </button>
                                        <p className="text-xs text-[var(--text-muted)] tabular-nums">
                                            {t('configEditor.levelsGenerator.playerLevelDescription', { level: customPlayerLevel })}
                                        </p>
                                    </div>
                                </div>
                            </div>

                            {/* Info Section */}
                            <div className="bg-[var(--surface)] rounded-[12px] p-5 border border-[var(--border)]">
                                <h3 className="text-xs font-medium text-[var(--text-primary)] mb-3">
                                    {t('configEditor.levelsGenerator.howItWorks')}
                                </h3>
                                <ul className="text-xs text-[var(--text-secondary)] space-y-2">
                                    <li className="flex items-start gap-2">
                                        <span className="text-[var(--text-muted)]">·</span>
                                        <span>{t('configEditor.levelsGenerator.howItWorksDino')}</span>
                                    </li>
                                    <li className="flex items-start gap-2">
                                        <span className="text-[var(--text-muted)]">·</span>
                                        <span>{t('configEditor.levelsGenerator.howItWorksPlayer')}</span>
                                    </li>
                                    <li className="flex items-start gap-2">
                                        <span className="text-[var(--text-muted)]">·</span>
                                        <span>{t('configEditor.levelsGenerator.howItWorksSave')}</span>
                                    </li>
                                </ul>
                            </div>
                        </div>
                    </div>
                ) : viewMode === 'stats' ? (
                    <div className="flex-1 min-h-0 overflow-y-auto p-6 bg-[var(--bg-primary)] custom-scrollbar">
                        <div className="max-w-4xl mx-auto">
                            <StatMultiplierEditor
                                getValue={getValue}
                                setValue={(source, section, key, value) => handleUpdate(source, section, key, value)}
                            />
                        </div>
                    </div>
                ) : (
                    <div className="flex-1 min-h-0 overflow-hidden relative p-4 bg-[var(--bg-deep)]">
                        <div className="absolute top-6 right-8 z-10">
                            <button
                                type="button"
                                onClick={() => copyToClipboard(viewMode === 'gus' ? rawText.gus : rawText.game)}
                                className="h-8 flex items-center gap-2 px-3 bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[6px] border border-[var(--border)] transition-colors duration-150 ease-unslop text-xs font-medium cursor-pointer"
                            >
                                {copied ? <Check className="w-4 h-4 text-[var(--success)]" strokeWidth={1.5} /> : <Copy className="w-4 h-4" strokeWidth={1.5} />}
                                <span>{t('configEditor.buttons.copy')}</span>
                            </button>
                        </div>
                        <CodeEditor
                            value={viewMode === 'gus' ? rawText.gus : rawText.game}
                            onChange={(val) => {
                                const fileKey = viewMode === 'gus' ? 'gus' : 'game';
                                rawModifiedRef.current[fileKey] = true;
                                visualModifiedRef.current[fileKey] = false;
                                setRawText(prev => ({
                                    ...prev,
                                    [fileKey]: val
                                }));
                            }}
                            className="h-full"
                        />
                    </div>
                )}
            </div>

            {/* Server Preset & Template Hub Modal */}
            <ServerPresetModal
                isOpen={showPresetHub}
                onClose={() => {
                    setShowPresetHub(false);
                    setConfigReloadTrigger(c => c + 1);
                }}
                servers={servers}
                initialServerId={selectedServerId || undefined}
                initialTab="library"
            />

            {/* Save confirmation: list of changed keys */}
            {pendingSave && (
                <SaveChangesDialog
                    changes={pendingSave.changes}
                    onCancel={() => setPendingSave(null)}
                    onConfirm={() => performSave(pendingSave.payload, pendingSave.changes)}
                />
            )}

            {/* Curated Modded Map Hub Modal */}
            <ModMapHubModal
                isOpen={showMapHubModal}
                onClose={() => setShowMapHubModal(false)}
                serverId={selectedServerId || 0}
                currentMapArg={getValue('GameUserSettings', 'ServerSettings', 'MapName', 'TheIsland_WP')}
                installedMods={installedMods}
                onMapInstalledAndSelected={handleMapInstalledAndSelected}
                onRefreshInstalledMods={refreshInstalledMods}
            />
        </div>
    );
}
