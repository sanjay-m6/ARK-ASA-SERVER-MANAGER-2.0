import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Palette, Check, Sliders, RefreshCw, Copy, CheckCheck,
    Upload, Sun, Moon, Zap, Layers, Eye, Flame, Compass
} from 'lucide-react';
import { useThemeStore, AVAILABLE_THEMES, AppTheme, CustomThemeConfig } from '../../stores/themeStore';
import { cn } from '../../utils/helpers';
import toast from 'react-hot-toast';

const QUICK_INSPIRATION_PRESETS: Array<{
    name: string;
    config: CustomThemeConfig;
}> = [
    {
        name: 'Cyberpunk Neon',
        config: {
            baseMode: 'oled',
            primaryAccent: '#00f0ff',
            secondaryAccent: '#f43f5e',
            backgroundTint: '#030508',
            surfaceStyle: 'glass',
            glowIntensity: 'vibrant',
            borderRadius: 'rounded',
        }
    },
    {
        name: 'Toxic Mint',
        config: {
            baseMode: 'dark',
            primaryAccent: '#10b981',
            secondaryAccent: '#84cc16',
            backgroundTint: '#05130b',
            surfaceStyle: 'glass',
            glowIntensity: 'subtle',
            borderRadius: 'rounded',
        }
    },
    {
        name: 'Crimson Blood',
        config: {
            baseMode: 'oled',
            primaryAccent: '#ef4444',
            secondaryAccent: '#f97316',
            backgroundTint: '#120707',
            surfaceStyle: 'glass',
            glowIntensity: 'vibrant',
            borderRadius: 'rounded',
        }
    },
    {
        name: 'Royal Amethyst',
        config: {
            baseMode: 'dark',
            primaryAccent: '#a855f7',
            secondaryAccent: '#ec4899',
            backgroundTint: '#0d0818',
            surfaceStyle: 'glass',
            glowIntensity: 'vibrant',
            borderRadius: 'rounded',
        }
    },
    {
        name: 'Solar Flare',
        config: {
            baseMode: 'dark',
            primaryAccent: '#f59e0b',
            secondaryAccent: '#fbbf24',
            backgroundTint: '#130e06',
            surfaceStyle: 'glass',
            glowIntensity: 'subtle',
            borderRadius: 'rounded',
        }
    },
    {
        name: 'Deep Oceanic',
        config: {
            baseMode: 'dark',
            primaryAccent: '#0284c7',
            secondaryAccent: '#38bdf8',
            backgroundTint: '#061224',
            surfaceStyle: 'glass',
            glowIntensity: 'subtle',
            borderRadius: 'rounded',
        }
    },
    {
        name: 'Sakura Pink',
        config: {
            baseMode: 'dark',
            primaryAccent: '#f472b6',
            secondaryAccent: '#fb7185',
            backgroundTint: '#160814',
            surfaceStyle: 'glass',
            glowIntensity: 'vibrant',
            borderRadius: 'rounded',
        }
    },
    {
        name: 'Pure Stealth OLED',
        config: {
            baseMode: 'oled',
            primaryAccent: '#38bdf8',
            secondaryAccent: '#64748b',
            backgroundTint: '#000000',
            surfaceStyle: 'solid',
            glowIntensity: 'none',
            borderRadius: 'medium',
        }
    },
];

const ACCENT_COLOR_SWATCHES = [
    { id: 'cyan', label: 'Cyan', hex: '#00f0ff' },
    { id: 'skyBlue', label: 'Sky Blue', hex: '#0ea5e9' },
    { id: 'royalBlue', label: 'Royal Blue', hex: '#2563eb' },
    { id: 'indigo', label: 'Indigo', hex: '#6366f1' },
    { id: 'purple', label: 'Purple', hex: '#a855f7' },
    { id: 'pink', label: 'Pink', hex: '#ec4899' },
    { id: 'rose', label: 'Rose', hex: '#f43f5e' },
    { id: 'red', label: 'Red', hex: '#ef4444' },
    { id: 'orange', label: 'Orange', hex: '#f97316' },
    { id: 'amber', label: 'Amber', hex: '#f59e0b' },
    { id: 'lime', label: 'Lime', hex: '#84cc16' },
    { id: 'emerald', label: 'Emerald', hex: '#10b981' },
];

const BACKGROUND_SWATCHES = [
    { id: 'charcoalSlate', label: 'Charcoal Slate', hex: '#0a0d14' },
    { id: 'midnightNavy', label: 'Midnight Navy', hex: '#070d1d' },
    { id: 'oledPitchBlack', label: 'OLED Pitch Black', hex: '#000000' },
    { id: 'deepAmethyst', label: 'Deep Amethyst', hex: '#0d0818' },
    { id: 'volcanicDark', label: 'Volcanic Dark', hex: '#120707' },
    { id: 'forestPine', label: 'Forest Pine', hex: '#05130b' },
    { id: 'darkMocha', label: 'Dark Mocha', hex: '#140e0a' },
    { id: 'deepOcean', label: 'Deep Ocean', hex: '#061224' },
];

export default function AppearanceSettings() {
    const { t } = useTranslation();
    const { theme: activeTheme, customConfig, setTheme, setCustomConfig, resetCustomTheme } = useThemeStore();
    const [activeTab, setActiveTab] = useState<'presets' | 'studio'>('presets');
    const [selectedCategory, setSelectedCategory] = useState<'all' | 'dark' | 'special' | 'light'>('all');
    const [copiedJson, setCopiedJson] = useState(false);

    const handleSelectTheme = (themeId: AppTheme) => {
        if (themeId === activeTheme) return;
        setTheme(themeId);
        toast.success(
            t('settings.appearance.themeApplied', 'Applied {{name}} theme', {
                name: AVAILABLE_THEMES.find(t => t.id === themeId)?.name || themeId
            }),
            { id: 'theme-switch-toast' }
        );
    };

    const handleApplyCustomTheme = () => {
        setTheme('custom');
        toast.success(t('settings.appearance.customApplied', 'Applied your Custom Theme configuration'), { id: 'theme-switch-toast' });
    };

    const handleCopyConfig = () => {
        navigator.clipboard.writeText(JSON.stringify(customConfig, null, 2));
        setCopiedJson(true);
        toast.success(t('settings.appearance.configCopied', 'Custom theme config copied to clipboard'));
        setTimeout(() => setCopiedJson(false), 2000);
    };

    const handleImportConfig = () => {
        const input = prompt(t('settings.appearance.pasteConfigPrompt', 'Paste your theme configuration JSON here:'));
        if (!input) return;
        try {
            const parsed = JSON.parse(input);
            setCustomConfig(parsed);
            if (activeTheme !== 'custom') {
                setTheme('custom');
            }
            toast.success(t('settings.appearance.configImported', 'Successfully imported custom theme config'));
        } catch {
            toast.error(t('settings.appearance.invalidConfig', 'Invalid theme configuration JSON format.'));
        }
    };

    const filteredThemes = AVAILABLE_THEMES.filter(theme => {
        if (selectedCategory === 'all') return true;
        return theme.category === selectedCategory;
    });

    const isCustomActive = activeTheme === 'custom';

    return (
        <div className="space-y-6">
            {/* Header Banner */}
            <div className="rounded-xl p-6 bg-[var(--surface)] border border-[var(--border)]">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div className="flex items-start gap-3.5">
                        <div className="w-10 h-10 rounded-lg bg-sky-500/12 border border-sky-500/25 flex items-center justify-center text-sky-600 dark:text-sky-400 shrink-0">
                            <Palette className="w-5 h-5" strokeWidth={1.5} />
                        </div>
                        <div>
                            <div className="flex items-center gap-2.5 flex-wrap">
                                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                                    {t('settings.appearance.title', 'Application Theme & Visual Style')}
                                </h2>
                                <span className="px-2 py-0.5 rounded-[6px] text-xs font-medium bg-sky-500/12 text-sky-600 dark:text-sky-400 border border-sky-500/25">
                                    {t('settings.appearance.stylesBadge', '10 Styles + Custom')}
                                </span>
                            </div>
                            <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                                {t('settings.appearance.description', 'Customize the visual atmosphere of ARK Server Manager. Changes apply globally in real-time across all panels, dashboards, terminals, and modals.')}
                            </p>
                        </div>
                    </div>

                    {/* Mode Navigation Tabs */}
                    <div className="inline-flex items-center gap-1 p-1 rounded-[10px] bg-[var(--bg-deep)] border border-[var(--border)] shrink-0 self-stretch sm:self-auto">
                        <button
                            type="button"
                            onClick={() => setActiveTab('presets')}
                            className={cn(
                                'flex-1 sm:flex-initial flex items-center justify-center gap-2 h-8 px-3 rounded-[6px] text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap',
                                activeTab === 'presets'
                                    ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30'
                                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                            )}
                        >
                            <Compass className="w-4 h-4" strokeWidth={1.5} />
                            <span>{t('settings.appearance.presetsTab', { defaultValue: 'Presets ({{count}})', count: AVAILABLE_THEMES.length })}</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setActiveTab('studio')}
                            className={cn(
                                'flex-1 sm:flex-initial flex items-center justify-center gap-2 h-8 px-3 rounded-[6px] text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap',
                                activeTab === 'studio'
                                    ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30'
                                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                            )}
                        >
                            <Sliders className="w-4 h-4" strokeWidth={1.5} />
                            <span>{t('settings.appearance.studioTab', 'Custom UI Studio')}</span>
                            {isCustomActive && (
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
                            )}
                        </button>
                    </div>
                </div>
            </div>

            {/* TAB 1: PRESET THEMES */}
            {activeTab === 'presets' && (
                <div className="space-y-5">
                    {/* Category Filter Pills */}
                    <div className="flex items-center gap-2 flex-wrap">
                        {[
                            { id: 'all', label: t('settings.appearance.categories.all', 'All Themes'), count: AVAILABLE_THEMES.length },
                            { id: 'dark', label: t('settings.appearance.categories.dark', 'Dark Charcoal'), count: AVAILABLE_THEMES.filter(t => t.category === 'dark').length },
                            { id: 'special', label: t('settings.appearance.categories.special', 'Cyberpunk & Vibrant'), count: AVAILABLE_THEMES.filter(t => t.category === 'special').length },
                            { id: 'light', label: t('settings.appearance.categories.light', 'Light Mode'), count: AVAILABLE_THEMES.filter(t => t.category === 'light').length },
                        ].map((cat) => (
                            <button
                                key={cat.id}
                                type="button"
                                onClick={() => setSelectedCategory(cat.id as any)}
                                className={cn(
                                    'h-8 px-3 rounded-lg text-xs font-medium transition-colors border cursor-pointer',
                                    selectedCategory === cat.id
                                        ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/35'
                                        : 'bg-[var(--surface)] text-[var(--text-secondary)] border-[var(--border)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]'
                                )}
                            >
                                {cat.label} <span className="font-mono tabular-nums text-[var(--text-muted)] ml-1">({cat.count})</span>
                            </button>
                        ))}
                    </div>

                    {/* Theme Selector Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        {filteredThemes.map((themeItem) => {
                            const isSelected = activeTheme === themeItem.id;
                            const { id, name, description, category, badge, colors } = themeItem;

                            return (
                                <div
                                    key={id}
                                    onClick={() => handleSelectTheme(id)}
                                    className={cn(
                                        'group relative rounded-xl p-5 transition-colors duration-150 cursor-pointer border flex flex-col justify-between bg-[var(--surface)]',
                                        isSelected
                                            ? 'border-sky-500/60 bg-sky-500/5'
                                            : 'border-[var(--border)] hover:border-[var(--border-hover)]'
                                    )}
                                >
                                    {/* Miniature Desktop UI Simulator Preview */}
                                    <div
                                        className="w-full h-32 rounded-lg mb-4 overflow-hidden border border-[var(--border)] relative p-2.5 flex flex-col justify-between select-none"
                                        style={{ backgroundColor: colors.background }}
                                    >
                                        {/* Top mini titlebar */}
                                        <div 
                                            className="flex items-center justify-between px-2 py-1 rounded-lg border border-black/5 dark:border-white/5"
                                            style={{ backgroundColor: colors.card }}
                                        >
                                            <div className="flex items-center gap-1.5">
                                                <div className="w-2 h-2 rounded-full" style={{ backgroundColor: colors.accent }} />
                                                <div className="w-12 h-1.5 rounded-full opacity-40" style={{ backgroundColor: colors.textPrimary || '#888888' }} />
                                            </div>
                                            <div className="flex items-center gap-1 opacity-40">
                                                <div className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: colors.textPrimary || '#888888' }} />
                                                <div className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: colors.textPrimary || '#888888' }} />
                                                <div className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: colors.textPrimary || '#888888' }} />
                                            </div>
                                        </div>

                                        {/* Body with mock sidebar and content */}
                                        <div className="flex-1 flex gap-2 pt-2">
                                            {/* Mini sidebar */}
                                            <div 
                                                className="w-8 rounded-lg flex flex-col gap-1.5 p-1 border border-black/5 dark:border-white/5"
                                                style={{ backgroundColor: colors.card }}
                                            >
                                                <div className="w-full h-2 rounded" style={{ backgroundColor: colors.accent }} />
                                                <div className="w-full h-1.5 rounded opacity-30" style={{ backgroundColor: colors.textPrimary || '#888888' }} />
                                                <div className="w-full h-1.5 rounded opacity-30" style={{ backgroundColor: colors.textPrimary || '#888888' }} />
                                            </div>

                                            {/* Mini dashboard cards */}
                                            <div className="flex-1 grid grid-cols-2 gap-1.5">
                                                <div 
                                                    className="rounded-lg p-1.5 border border-black/5 dark:border-white/5 flex flex-col justify-between"
                                                    style={{ backgroundColor: colors.card }}
                                                >
                                                    <div className="flex items-center gap-1">
                                                        <div className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: colors.statusSuccess }} />
                                                        <div className="w-8 h-1.5 rounded opacity-40" style={{ backgroundColor: colors.textPrimary || '#888888' }} />
                                                    </div>
                                                    <div className="w-10 h-2 rounded" style={{ backgroundColor: colors.accent }} />
                                                </div>
                                                <div 
                                                    className="rounded-lg p-1.5 border border-black/5 dark:border-white/5 flex flex-col justify-between"
                                                    style={{ backgroundColor: colors.card }}
                                                >
                                                    <div className="w-6 h-1.5 rounded opacity-30" style={{ backgroundColor: colors.textPrimary || '#888888' }} />
                                                    <div className="w-8 h-1.5 rounded opacity-50" style={{ backgroundColor: colors.accentSecondary || colors.accent }} />
                                                </div>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Theme Details & Palette Swatches */}
                                    <div className="space-y-3">
                                        <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-2">
                                                <h3 className="text-base font-semibold text-[var(--text-primary)] group-hover:text-sky-400 transition-colors">
                                                    {name}
                                                </h3>
                                                {badge && (
                                                    <span className={cn(
                                                        "px-2 py-0.5 rounded-md text-[11px] font-medium",
                                                        category === 'dark' ? "bg-[var(--bg-deep)] text-[var(--text-secondary)] border border-[var(--border)]" :
                                                        category === 'special' ? "bg-amber-500/15 text-amber-400 border border-amber-500/30" :
                                                        "bg-sky-500/15 text-sky-400 border border-sky-500/30"
                                                    )}>
                                                        {t(`settings.appearance.themes.${id}.badge`, badge)}
                                                    </span>
                                                )}
                                            </div>

                                            {/* Active Radio Pill */}
                                            <div className={cn(
                                                "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium transition-colors",
                                                isSelected
                                                    ? "bg-sky-500 text-slate-950"
                                                    : "bg-[var(--surface-hover)] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]"
                                            )}>
                                                {isSelected ? (
                                                    <>
                                                        <Check className="w-3.5 h-3.5" strokeWidth={2} />
                                                        <span>{t('common.active', 'Active')}</span>
                                                    </>
                                                ) : (
                                                    <span>{t('settings.appearance.select', 'Select')}</span>
                                                )}
                                            </div>
                                        </div>

                                        <p className="text-xs text-[var(--text-secondary)] leading-relaxed min-h-[36px]">
                                            {t(`settings.appearance.themes.${id}.description`, description)}
                                        </p>

                                        {/* Color Swatches */}
                                        <div className="pt-2 border-t border-[var(--border)] flex items-center justify-between text-xs text-[var(--text-secondary)]">
                                            <span className="font-medium">{t('settings.appearance.palette', 'Palette swatches')}</span>
                                            <div className="flex items-center gap-1.5">
                                                <span className="w-3.5 h-3.5 rounded-full border border-[var(--border)]" style={{ backgroundColor: colors.background }} title="Background" />
                                                <span className="w-3.5 h-3.5 rounded-full border border-[var(--border)]" style={{ backgroundColor: colors.card }} title="Card/Surface" />
                                                <span className="w-3.5 h-3.5 rounded-full border border-[var(--border)]" style={{ backgroundColor: colors.accent }} title="Primary Accent" />
                                                {colors.accentSecondary && (
                                                    <span className="w-3.5 h-3.5 rounded-full border border-[var(--border)]" style={{ backgroundColor: colors.accentSecondary }} title="Secondary Accent" />
                                                )}
                                                <span className="w-3.5 h-3.5 rounded-full border border-[var(--border)]" style={{ backgroundColor: colors.statusSuccess }} title="Status Indicator" />
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* TAB 2: CUSTOM THEME STUDIO */}
            {activeTab === 'studio' && (
                <div className="space-y-6">
                    {/* Studio Intro & Quick Apply Bar */}
                    <div className="bg-[var(--surface)] p-5 rounded-xl border border-[var(--border)] flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                        <div className="flex items-center gap-3.5">
                            <div className="p-2.5 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-sky-400 shrink-0">
                                <Sliders className="w-5 h-5" strokeWidth={1.5} />
                            </div>
                            <div>
                                <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2 flex-wrap">
                                    <span>{t('settings.appearance.studioTitle', 'Personalize the ARK Server Manager UI')}</span>
                                    {isCustomActive && (
                                        <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#30a46c]/15 text-[#4cc38a] border border-[#30a46c]/30">
                                            {t('settings.appearance.currentlyActive', 'Active')}
                                        </span>
                                    )}
                                </h3>
                                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                                    {t('settings.appearance.studioDescription', 'Pick custom accents, background tones, and surface styles. Changes preview live.')}
                                </p>
                            </div>
                        </div>

                        <div className="flex items-center gap-2 w-full md:w-auto">
                            {!isCustomActive && (
                                <button
                                    type="button"
                                    onClick={handleApplyCustomTheme}
                                    className="flex-1 md:flex-initial flex items-center justify-center gap-2 px-4 h-9 bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg font-semibold text-xs transition-colors cursor-pointer"
                                >
                                    <Check className="w-3.5 h-3.5" strokeWidth={2} />
                                    <span>{t('settings.appearance.activateCustom', 'Activate custom theme')}</span>
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={handleCopyConfig}
                                className="p-2 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg border border-[var(--border)] transition-colors cursor-pointer"
                                title={t('settings.appearance.copyJson', 'Copy theme JSON')}
                            >
                                {copiedJson ? <CheckCheck className="w-4 h-4 text-[#4cc38a]" strokeWidth={1.5} /> : <Copy className="w-4 h-4" strokeWidth={1.5} />}
                            </button>
                            <button
                                type="button"
                                onClick={handleImportConfig}
                                className="p-2 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg border border-[var(--border)] transition-colors cursor-pointer"
                                title={t('settings.appearance.importJson', 'Import theme JSON')}
                            >
                                <Upload className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                            <button
                                type="button"
                                onClick={resetCustomTheme}
                                className="p-2 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-red-400 rounded-lg border border-[var(--border)] transition-colors cursor-pointer"
                                title={t('settings.appearance.resetDefaults', 'Reset to defaults')}
                            >
                                <RefreshCw className="w-4 h-4" strokeWidth={1.5} />
                            </button>
                        </div>
                    </div>

                    {/* Quick Inspiration Preset Badges */}
                    <div className="bg-[var(--surface)] p-5 rounded-xl border border-[var(--border)] space-y-3">
                        <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-[var(--text-secondary)]">
                                {t('settings.appearance.quickInspiration', 'Quick palette inspiration')}
                            </span>
                            <span className="text-xs text-[var(--text-muted)]">{t('settings.appearance.clickCardHint', 'Click any preset to load into studio')}</span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                            {QUICK_INSPIRATION_PRESETS.map((preset) => (
                                <button
                                    key={preset.name}
                                    type="button"
                                    onClick={() => {
                                        setCustomConfig(preset.config);
                                        toast.success(t('settings.appearance.presetLoaded', { defaultValue: 'Loaded "{{name}}" preset', name: preset.name }));
                                    }}
                                    className="flex items-center gap-2.5 p-3 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] hover:border-[var(--border-hover)] text-left transition-colors group cursor-pointer"
                                >
                                    <div className="w-7 h-7 rounded-md border border-[var(--border)] flex items-center justify-center shrink-0" style={{ backgroundColor: preset.config.backgroundTint }}>
                                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: preset.config.primaryAccent }} />
                                    </div>
                                    <div className="overflow-hidden">
                                        <p className="text-xs font-medium text-[var(--text-primary)] truncate">
                                            {preset.name}
                                        </p>
                                        <div className="flex items-center gap-1 mt-1">
                                            <span className="w-2 h-2 rounded-full border border-[var(--border)]" style={{ backgroundColor: preset.config.primaryAccent }} />
                                            <span className="w-2 h-2 rounded-full border border-[var(--border)]" style={{ backgroundColor: preset.config.secondaryAccent }} />
                                            <span className="w-2 h-2 rounded-full border border-[var(--border)]" style={{ backgroundColor: preset.config.backgroundTint }} />
                                        </div>
                                    </div>
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Interactive Customizer Grid */}
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                        {/* Column 1 & 2: Controls */}
                        <div className="lg:col-span-2 space-y-5">
                            {/* Base Mode */}
                            <div className="bg-[var(--surface)] p-5 rounded-xl border border-[var(--border)] space-y-3.5">
                                <h4 className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-2">
                                    <Sun className="w-4 h-4 text-[#e5933a]" strokeWidth={1.5} />
                                    <span>{t('settings.appearance.baseMode', '1. Base theme mode')}</span>
                                </h4>
                                <div className="grid grid-cols-3 gap-2.5">
                                    {[
                                        { id: 'dark', label: t('settings.appearance.modes.dark', 'Dark Graphite'), desc: t('settings.appearance.modes.darkDesc', 'Balanced dark surfaces'), icon: Moon },
                                        { id: 'oled', label: t('settings.appearance.modes.oled', 'Pitch Black (OLED)'), desc: t('settings.appearance.modes.oledDesc', 'True #000000 black'), icon: Zap },
                                        { id: 'light', label: t('settings.appearance.modes.light', 'Clean Light'), desc: t('settings.appearance.modes.lightDesc', 'High-contrast light'), icon: Sun },
                                    ].map((mode) => {
                                        const Icon = mode.icon;
                                        const isSelected = customConfig.baseMode === mode.id;
                                        return (
                                            <button
                                                key={mode.id}
                                                type="button"
                                                onClick={() => setCustomConfig({ baseMode: mode.id as any })}
                                                className={cn(
                                                    "p-3.5 rounded-lg border text-left transition-colors flex flex-col justify-between gap-2.5 cursor-pointer",
                                                    isSelected
                                                        ? "bg-sky-500/10 border-sky-500/50"
                                                        : "bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)]"
                                                )}
                                            >
                                                <div className="flex items-center justify-between">
                                                    <Icon className={cn("w-4 h-4", isSelected ? "text-sky-400" : "text-[var(--text-muted)]")} strokeWidth={1.5} />
                                                    {isSelected && <Check className="w-3.5 h-3.5 text-sky-400" strokeWidth={2} />}
                                                </div>
                                                <div>
                                                    <p className="font-medium text-xs text-[var(--text-primary)]">{mode.label}</p>
                                                    <p className="text-[11px] text-[var(--text-muted)] mt-0.5">{mode.desc}</p>
                                                </div>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Primary Accent Color */}
                            <div className="bg-[var(--surface)] p-5 rounded-xl border border-[var(--border)] space-y-3.5">
                                <div className="flex items-center justify-between">
                                    <h4 className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-2">
                                        <Flame className="w-4 h-4 text-[#e5933a]" strokeWidth={1.5} />
                                        <span>{t('settings.appearance.primaryAccent', '2. Primary accent color')}</span>
                                    </h4>
                                    <div className="flex items-center gap-2">
                                        <input
                                            type="color"
                                            value={customConfig.primaryAccent}
                                            onChange={(e) => setCustomConfig({ primaryAccent: e.target.value })}
                                            className="w-7 h-7 rounded cursor-pointer bg-transparent border-0"
                                            title={t('settings.appearance.pickColor', 'Pick color')}
                                        />
                                        <input
                                            type="text"
                                            value={customConfig.primaryAccent}
                                            onChange={(e) => setCustomConfig({ primaryAccent: e.target.value })}
                                            className="w-24 bg-[var(--bg-deep)] border border-[var(--border)] px-2.5 h-8 rounded-lg text-xs font-mono text-[var(--text-primary)]"
                                        />
                                    </div>
                                </div>

                                <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
                                    {ACCENT_COLOR_SWATCHES.map((swatch) => {
                                        const isSelected = customConfig.primaryAccent.toLowerCase() === swatch.hex.toLowerCase();
                                        return (
                                            <button
                                                key={swatch.hex}
                                                type="button"
                                                onClick={() => setCustomConfig({ primaryAccent: swatch.hex })}
                                                className={cn(
                                                    "p-2 rounded-lg border flex items-center gap-2 transition-colors cursor-pointer",
                                                    isSelected
                                                        ? "bg-[var(--bg-deep)] border-[var(--text-primary)]"
                                                        : "bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)]"
                                                )}
                                            >
                                                <span className="w-3.5 h-3.5 rounded-full border border-[var(--border)] shrink-0" style={{ backgroundColor: swatch.hex }} />
                                                <span className="text-[11px] font-medium text-[var(--text-secondary)] truncate">{t(`settings.appearance.colors.${swatch.id}`, swatch.label)}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Secondary Accent Color & Background Tint */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                {/* Secondary Accent */}
                                <div className="bg-[var(--surface)] p-5 rounded-xl border border-[var(--border)] space-y-3.5">
                                    <div className="flex items-center justify-between">
                                        <h4 className="text-xs font-semibold text-[var(--text-secondary)]">
                                            {t('settings.appearance.secondaryAccent', 'Secondary accent')}
                                        </h4>
                                        <div className="flex items-center gap-1.5">
                                            <input
                                                type="color"
                                                value={customConfig.secondaryAccent}
                                                onChange={(e) => setCustomConfig({ secondaryAccent: e.target.value })}
                                                className="w-6 h-6 rounded cursor-pointer bg-transparent border-0"
                                            />
                                            <input
                                                type="text"
                                                value={customConfig.secondaryAccent}
                                                onChange={(e) => setCustomConfig({ secondaryAccent: e.target.value })}
                                                className="w-20 bg-[var(--bg-deep)] border border-[var(--border)] px-2 h-7 rounded-md text-xs font-mono text-[var(--text-primary)]"
                                            />
                                        </div>
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                        {ACCENT_COLOR_SWATCHES.slice(0, 8).map((swatch) => (
                                            <button
                                                key={swatch.hex}
                                                type="button"
                                                onClick={() => setCustomConfig({ secondaryAccent: swatch.hex })}
                                                className={cn(
                                                    "w-6 h-6 rounded-full border transition-colors cursor-pointer",
                                                    customConfig.secondaryAccent.toLowerCase() === swatch.hex.toLowerCase()
                                                        ? "ring-2 ring-[var(--text-primary)] border-transparent"
                                                        : "border-[var(--border)] hover:border-[var(--text-secondary)]"
                                                )}
                                                style={{ backgroundColor: swatch.hex }}
                                                title={t(`settings.appearance.colors.${swatch.id}`, swatch.label)}
                                            />
                                        ))}
                                    </div>
                                </div>

                                {/* Background Tint */}
                                <div className="bg-[var(--surface)] p-5 rounded-xl border border-[var(--border)] space-y-3.5">
                                    <div className="flex items-center justify-between">
                                        <h4 className="text-xs font-semibold text-[var(--text-secondary)]">
                                            {t('settings.appearance.backgroundTone', 'Background tone')}
                                        </h4>
                                        <div className="flex items-center gap-1.5">
                                            <input
                                                type="color"
                                                value={customConfig.backgroundTint}
                                                onChange={(e) => setCustomConfig({ backgroundTint: e.target.value })}
                                                className="w-6 h-6 rounded cursor-pointer bg-transparent border-0"
                                            />
                                            <input
                                                type="text"
                                                value={customConfig.backgroundTint}
                                                onChange={(e) => setCustomConfig({ backgroundTint: e.target.value })}
                                                className="w-20 bg-[var(--bg-deep)] border border-[var(--border)] px-2 h-7 rounded-md text-xs font-mono text-[var(--text-primary)]"
                                            />
                                        </div>
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                        {BACKGROUND_SWATCHES.map((swatch) => (
                                            <button
                                                key={swatch.hex}
                                                type="button"
                                                onClick={() => setCustomConfig({ backgroundTint: swatch.hex })}
                                                className={cn(
                                                    "w-6 h-6 rounded-full border transition-colors cursor-pointer",
                                                    customConfig.backgroundTint.toLowerCase() === swatch.hex.toLowerCase()
                                                        ? "ring-2 ring-[var(--text-primary)] border-transparent"
                                                        : "border-[var(--border)] hover:border-[var(--text-secondary)]"
                                                )}
                                                style={{ backgroundColor: swatch.hex }}
                                                title={t(`settings.appearance.colors.${swatch.id}`, swatch.label)}
                                            />
                                        ))}
                                    </div>
                                </div>
                            </div>

                            {/* Surface Style & Glow Intensity */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                {/* Surface Style */}
                                <div className="bg-[var(--surface)] p-5 rounded-xl border border-[var(--border)] space-y-3">
                                    <h4 className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-2">
                                        <Layers className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                                        <span>{t('settings.appearance.surfaceStyle', 'Surface style')}</span>
                                    </h4>
                                    <div className="grid grid-cols-3 gap-2">
                                        {[
                                            { id: 'glass', label: t('settings.appearance.surface.glass', 'Translucent') },
                                            { id: 'frosted', label: t('settings.appearance.surface.frosted', 'Frosted') },
                                            { id: 'solid', label: t('settings.appearance.surface.solid', 'Solid') },
                                        ].map((item) => (
                                            <button
                                                key={item.id}
                                                type="button"
                                                onClick={() => setCustomConfig({ surfaceStyle: item.id as any })}
                                                className={cn(
                                                    "py-2 px-3 rounded-lg border text-xs font-medium transition-colors text-center cursor-pointer",
                                                    customConfig.surfaceStyle === item.id
                                                        ? "bg-sky-500/15 text-sky-400 border-sky-500/40"
                                                        : "bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                                )}
                                            >
                                                {item.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {/* Border Accent */}
                                <div className="bg-[var(--surface)] p-5 rounded-xl border border-[var(--border)] space-y-3">
                                    <h4 className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-2">
                                        <Zap className="w-4 h-4 text-[#e5933a]" strokeWidth={1.5} />
                                        <span>{t('settings.appearance.glowIntensity', 'Border accent')}</span>
                                    </h4>
                                    <div className="grid grid-cols-3 gap-2">
                                        {[
                                            { id: 'none', label: t('common.none', 'None') },
                                            { id: 'subtle', label: t('settings.appearance.glow.subtle', 'Subtle') },
                                            { id: 'vibrant', label: t('settings.appearance.glow.vibrant', 'Accent') },
                                        ].map((item) => (
                                            <button
                                                key={item.id}
                                                type="button"
                                                onClick={() => setCustomConfig({ glowIntensity: item.id as any })}
                                                className={cn(
                                                    "py-2 px-3 rounded-lg border text-xs font-medium transition-colors text-center cursor-pointer",
                                                    customConfig.glowIntensity === item.id
                                                        ? "bg-[#e5933a]/15 text-[#e5933a] border-[#e5933a]/40"
                                                        : "bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                                )}
                                            >
                                                {item.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Column 3: Live Real-Time Interactive Preview Card */}
                        <div className="space-y-5">
                            <div className="bg-[var(--surface)] p-5 rounded-xl border border-[var(--border)] sticky top-6 space-y-4">
                                <div className="flex items-center justify-between">
                                    <h4 className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-2">
                                        <Eye className="w-4 h-4 text-[#4cc38a]" strokeWidth={1.5} />
                                        <span>{t('settings.appearance.livePreview', 'Live UI preview')}</span>
                                    </h4>
                                    <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#30a46c]/15 text-[#4cc38a] border border-[#30a46c]/30">
                                        {t('settings.appearance.realtime', 'Live')}
                                    </span>
                                </div>

                                {/* Simulated Application Window */}
                                <div 
                                    className="w-full rounded-lg border p-3.5 select-none flex flex-col gap-2.5 transition-colors duration-200"
                                    style={{ 
                                        backgroundColor: customConfig.baseMode === 'oled' ? '#000000' : customConfig.backgroundTint,
                                        borderColor: customConfig.primaryAccent + '40',
                                    }}
                                >
                                    {/* Mock Title Bar */}
                                    <div 
                                        className="flex items-center justify-between p-2 rounded-md border"
                                        style={{ 
                                            backgroundColor: customConfig.baseMode === 'light' ? 'rgba(255,255,255,0.9)' : 'rgba(25,25,27,0.9)',
                                            borderColor: customConfig.primaryAccent + '25'
                                        }}
                                    >
                                        <div className="flex items-center gap-2">
                                            <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: customConfig.primaryAccent }} />
                                            <span className="text-xs font-semibold" style={{ color: customConfig.baseMode === 'light' ? '#111827' : '#ffffff' }}>
                                                ARK Server Manager
                                            </span>
                                        </div>
                                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded" style={{ backgroundColor: customConfig.primaryAccent + '20', color: customConfig.primaryAccent }}>
                                            v4.6.15
                                        </span>
                                    </div>

                                    {/* Mock Server Card */}
                                    <div 
                                        className="p-3.5 rounded-md border flex flex-col gap-2"
                                        style={{ 
                                            backgroundColor: customConfig.baseMode === 'light' ? 'rgba(255,255,255,0.95)' : 'rgba(20,20,21,0.95)',
                                            borderColor: customConfig.primaryAccent + '30'
                                        }}
                                    >
                                        <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-2">
                                                <div className="w-2 h-2 rounded-full bg-[#30a46c]" />
                                                <span className="text-xs font-semibold" style={{ color: customConfig.baseMode === 'light' ? '#111827' : '#ffffff' }}>
                                                    {t('settings.appearance.mockServerName', 'The Island PvP Server')}
                                                </span>
                                            </div>
                                            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full" style={{ backgroundColor: '#30a46c25', color: '#4cc38a' }}>
                                                {t('common.online', 'Online')}
                                            </span>
                                        </div>

                                        <div className="grid grid-cols-2 gap-2 text-[11px] pt-2 border-t tabular-nums" style={{ borderColor: customConfig.primaryAccent + '20' }}>
                                            <div>
                                                <span className="block opacity-70 text-[10px]" style={{ color: customConfig.baseMode === 'light' ? '#64748b' : '#94a3b8' }}>{t('common.players', 'Players')}</span>
                                                <span className="font-semibold font-mono" style={{ color: customConfig.baseMode === 'light' ? '#111827' : '#ffffff' }}>24 / 70</span>
                                            </div>
                                            <div>
                                                <span className="block opacity-70 text-[10px]" style={{ color: customConfig.baseMode === 'light' ? '#64748b' : '#94a3b8' }}>{t('settings.appearance.memory', 'Memory')}</span>
                                                <span className="font-semibold font-mono" style={{ color: customConfig.baseMode === 'light' ? '#111827' : '#ffffff' }}>4.8 GB</span>
                                            </div>
                                        </div>

                                        {/* Action buttons inside mock */}
                                        <div className="flex gap-2 pt-1">
                                            <button 
                                                type="button" 
                                                className="flex-1 py-1.5 rounded-md text-slate-950 font-semibold text-[11px]"
                                                style={{ backgroundColor: customConfig.primaryAccent }}
                                            >
                                                {t('settings.appearance.startServer', 'Start server')}
                                            </button>
                                            <button 
                                                type="button" 
                                                className="px-3 py-1.5 rounded-md font-semibold text-[11px] border"
                                                style={{ 
                                                    backgroundColor: customConfig.secondaryAccent + '20',
                                                    borderColor: customConfig.secondaryAccent + '40',
                                                    color: customConfig.secondaryAccent
                                                }}
                                            >
                                                RCON
                                            </button>
                                        </div>
                                    </div>

                                    {/* Mock Terminal Stream */}
                                    <div 
                                        className="p-2.5 rounded-md border font-mono text-[10px] space-y-1 tabular-nums"
                                        style={{ 
                                            backgroundColor: customConfig.baseMode === 'light' ? '#f1f5f9' : '#0f0f10',
                                            borderColor: customConfig.primaryAccent + '25',
                                            color: customConfig.primaryAccent
                                        }}
                                    >
                                        <div className="flex items-center gap-1.5">
                                            <span className="opacity-50">[12:45:00]</span>
                                            <span>{t('settings.appearance.mockLog1', '[RCON] Server auto-save complete.')}</span>
                                        </div>
                                        <div className="flex items-center gap-1.5 opacity-80" style={{ color: customConfig.secondaryAccent }}>
                                            <span className="opacity-50">[12:45:05]</span>
                                            <span>{t('settings.appearance.mockLog2', '[Watchdog] Heartbeat OK. Ping: 24ms')}</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Apply CTA Button */}
                                <button
                                    type="button"
                                    onClick={handleApplyCustomTheme}
                                    className="w-full h-10 bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg font-semibold text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer"
                                >
                                    <Check className="w-4 h-4" strokeWidth={2} />
                                    <span>{t('settings.appearance.applyCustomNow', 'Apply custom theme')}</span>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
