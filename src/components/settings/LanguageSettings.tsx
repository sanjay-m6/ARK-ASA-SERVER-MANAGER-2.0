import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Globe, Check, Search, Info } from 'lucide-react';
import { supportedLanguages } from '../../i18n';
import { cn } from '../../utils/helpers';
import { setSetting } from '../../utils/tauri';
import toast from 'react-hot-toast';
import PageHeader from '../ui/PageHeader';

export default function LanguageSettings() {
    const { t, i18n } = useTranslation();
    const [searchQuery, setSearchQuery] = useState('');

    const currentLangCode = i18n.language || 'en';

    const handleSelectLanguage = async (code: string, nativeName: string) => {
        try {
            await i18n.changeLanguage(code);
            localStorage.setItem('ark_sm_language', code);
            setSetting('app_language', code).catch(() => {});

            toast.success(
                t('settings.language.languageChanged', {
                    defaultValue: 'Language changed to {{language}}',
                    language: nativeName,
                }),
                { id: 'lang-toast' }
            );
        } catch (err) {
            console.error('Failed to change language:', err);
            toast.error(t('settings.language.changeFailed', 'Failed to change application language'));
        }
    };

    const filteredLanguages = supportedLanguages.filter((lang) => {
        const query = searchQuery.toLowerCase().trim();
        if (!query) return true;
        return (
            lang.name.toLowerCase().includes(query) ||
            lang.nativeName.toLowerCase().includes(query) ||
            lang.code.toLowerCase().includes(query)
        );
    });

    const activeLanguageObj = supportedLanguages.find(
        (l) => l.code === currentLangCode || currentLangCode.startsWith(l.code)
    ) || supportedLanguages[0];

    return (
        <div className="space-y-6">
            <PageHeader
                title={t('settings.language.title', 'Application language')}
                subtitle={t('settings.language.description', 'Select the interface language for labels, config controls, and system logs')}
                icon={Globe}
                meta={
                    <span className="text-xs font-mono tabular-nums px-2 py-0.5 rounded-[6px] bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-secondary)]">
                        {supportedLanguages.length}
                    </span>
                }
                actions={
                    <div className="flex items-center gap-2.5 bg-[var(--bg-deep)] px-3 py-1.5 rounded-[8px] border border-[var(--border)]">
                        <span className="inline-flex items-center justify-center w-7 h-5 rounded-[4px] border border-[var(--border)] bg-[var(--surface)] font-mono text-xs text-[var(--text-secondary)]">
                            {activeLanguageObj.flag}
                        </span>
                        <div>
                            <div className="text-xs font-medium text-[var(--text-primary)] leading-tight">
                                {activeLanguageObj.nativeName}
                            </div>
                            <div className="text-xs text-[var(--text-muted)] leading-tight">
                                {activeLanguageObj.name}
                            </div>
                        </div>
                    </div>
                }
            />

            <div className="bg-[var(--surface)] p-5 rounded-xl border border-[var(--border)] space-y-5">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                    <div className="relative flex-1">
                        <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.5} />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder={t('settings.language.searchPlaceholder', 'Search')}
                            className="w-full pl-9 pr-4 h-9 bg-[var(--input-background)] border border-[var(--input-border)] rounded-[8px] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-sky-500 transition-colors"
                        />
                    </div>
                    <span className="text-xs text-[var(--text-muted)]">
                        {t('settings.language.instantTranslation', 'Applies immediately')}
                    </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                    {filteredLanguages.map((lang) => {
                        const isSelected = currentLangCode === lang.code || currentLangCode.startsWith(lang.code + '-');

                        return (
                            <button
                                key={lang.code}
                                type="button"
                                onClick={() => handleSelectLanguage(lang.code, lang.nativeName)}
                                className={cn(
                                    'p-3.5 rounded-xl border text-left transition-colors duration-150 flex items-center justify-between gap-3 cursor-pointer',
                                    isSelected
                                        ? 'bg-sky-500/12 border-sky-500/35 text-[var(--text-primary)]'
                                        : 'bg-[var(--bg-deep)] border-[var(--border)] hover:border-[var(--border-hover)] hover:bg-[var(--surface-hover)]'
                                )}
                            >
                                <div className="flex items-center gap-3 overflow-hidden">
                                    <span className="inline-flex items-center justify-center w-8 h-6 rounded-[4px] border border-[var(--border)] bg-[var(--surface)] font-mono text-xs text-[var(--text-secondary)] shrink-0">
                                        {lang.flag}
                                    </span>
                                    <div className="overflow-hidden">
                                        <p className={cn(
                                            'text-sm font-medium truncate',
                                            isSelected ? 'text-sky-600 dark:text-sky-400' : 'text-[var(--text-primary)]'
                                        )}>
                                            {lang.nativeName}
                                        </p>
                                        <p className="text-xs text-[var(--text-muted)] truncate">
                                            {lang.name}
                                        </p>
                                    </div>
                                </div>

                                {isSelected && (
                                    <div className="w-6 h-6 rounded-[6px] bg-sky-500 text-slate-950 flex items-center justify-center shrink-0">
                                        <Check className="w-3.5 h-3.5" strokeWidth={2} />
                                    </div>
                                )}
                            </button>
                        );
                    })}
                </div>

                {filteredLanguages.length === 0 && (
                    <div className="p-8 text-center text-[var(--text-muted)] space-y-2">
                        <Globe className="w-6 h-6 opacity-40 mx-auto" strokeWidth={1.5} />
                        <p className="text-sm font-medium text-[var(--text-primary)]">
                            {t('common.noResults', 'No matching languages')}
                        </p>
                        <button
                            type="button"
                            onClick={() => setSearchQuery('')}
                            className="text-xs text-sky-500 hover:underline cursor-pointer"
                        >
                            {t('settings.language.clearSearch', 'Clear filter')}
                        </button>
                    </div>
                )}

                <div className="p-3.5 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] flex items-center gap-2.5 text-xs text-[var(--text-secondary)]">
                    <Info className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                    <p>
                        {t('settings.language.restartNote', 'Language changes take effect across navigation, configuration forms, and logs without restarting.')}
                    </p>
                </div>
            </div>
        </div>
    );
}
