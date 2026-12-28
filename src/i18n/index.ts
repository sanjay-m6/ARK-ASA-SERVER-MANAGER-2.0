import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';

import en from './locales/en.json';

export const supportedLanguages = [
    { code: 'en', name: 'English', nativeName: 'English', flag: 'EN' },
    { code: 'de', name: 'German', nativeName: 'Deutsch', flag: 'DE' },
    { code: 'fr', name: 'French', nativeName: 'Français', flag: 'FR' },
    { code: 'es', name: 'Spanish', nativeName: 'Español', flag: 'ES' },
    { code: 'it', name: 'Italian', nativeName: 'Italiano', flag: 'IT' },
    { code: 'pt-BR', name: 'Portuguese (Brazil)', nativeName: 'Português (Brasil)', flag: 'PT' },
    { code: 'ru', name: 'Russian', nativeName: 'Русский', flag: 'RU' },
    { code: 'tr', name: 'Turkish', nativeName: 'Türkçe', flag: 'TR' },
    { code: 'ja', name: 'Japanese', nativeName: '日本語', flag: 'JA' },
    { code: 'ko', name: 'Korean', nativeName: '한국어', flag: 'KO' },
    { code: 'zh-CN', name: 'Simplified Chinese', nativeName: '简体中文', flag: 'ZH' },
    { code: 'zh-TW', name: 'Traditional Chinese', nativeName: '繁體中文', flag: 'TW' },
    { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', flag: 'TA' },
    { code: 'km', name: 'Khmer', nativeName: 'ភាសាខ្មែរ', flag: 'KM' },
] as const;

export type LanguageCode = typeof supportedLanguages[number]['code'];

const localeLoaders: Partial<Record<LanguageCode, () => Promise<{ default: Record<string, unknown> }>>> = {
    de: () => import('./locales/de.json'),
    fr: () => import('./locales/fr.json'),
    es: () => import('./locales/es.json'),
    it: () => import('./locales/it.json'),
    'pt-BR': () => import('./locales/pt-BR.json'),
    ru: () => import('./locales/ru.json'),
    tr: () => import('./locales/tr.json'),
    ja: () => import('./locales/ja.json'),
    ko: () => import('./locales/ko.json'),
    'zh-CN': () => import('./locales/zh-CN.json'),
    'zh-TW': () => import('./locales/zh-TW.json'),
    ta: () => import('./locales/ta.json'),
    km: () => import('./locales/km.json'),
};

const pendingLocaleLoads = new Map<string, Promise<void>>();

/**
 * Lazily loads non-English translation bundles on demand so unused locales
 * are never parsed into WebView2's V8 heap at startup.
 * Returns `true` only when a new bundle was actually added.
 */
export function ensureLocaleLoaded(lng?: string): Promise<boolean> {
    if (!lng || lng === 'en') return Promise.resolve(false);
    const exact = supportedLanguages.find((l) => l.code.toLowerCase() === lng.toLowerCase())?.code;
    const base = lng.split('-')[0].toLowerCase();
    const target: LanguageCode | undefined =
        exact ?? supportedLanguages.find((l) => l.code.toLowerCase() === base)?.code;

    if (!target || target === 'en') return Promise.resolve(false);
    if (i18n.hasResourceBundle(target, 'translation')) return Promise.resolve(false);

    const existing = pendingLocaleLoads.get(target);
    if (existing) return existing.then(() => false);

    const loader = localeLoaders[target];
    if (!loader) return Promise.resolve(false);

    const task = loader()
        .then((mod) => {
            i18n.addResourceBundle(target, 'translation', mod.default, true, true);
        })
        .catch((err) => {
            console.warn(`[i18n] Failed to load locale "${target}":`, err);
        })
        .finally(() => {
            pendingLocaleLoads.delete(target);
        });
    pendingLocaleLoads.set(target, task);
    return task.then(() => i18n.hasResourceBundle(target, 'translation'));
}

i18n
    .use(LanguageDetector)
    .use(initReactI18next)
    .init({
        resources: {
            en: { translation: en },
        },
        fallbackLng: 'en',
        interpolation: {
            escapeValue: false, // React already escapes
        },
        detection: {
            order: ['localStorage', 'navigator'],
            lookupLocalStorage: 'ark_sm_language',
            caches: ['localStorage'],
        },
        saveMissing: false,
    });

const applyDocumentLanguage = (lng?: string) => {
    if (typeof document === 'undefined') return;
    const raw = lng || i18n.language || 'en';
    const baseCode = raw.split('-')[0].toLowerCase();
    const bcp47 = raw === 'zh-CN' ? 'zh-Hans' : raw === 'zh-TW' ? 'zh-Hant' : raw;
    const isCjk = baseCode === 'ja' || baseCode === 'ko' || baseCode === 'zh';

    document.documentElement.lang = bcp47;
    document.documentElement.setAttribute('data-lang', raw);
    document.documentElement.classList.toggle('lang-km', baseCode === 'km');
    document.documentElement.classList.toggle('lang-ja', baseCode === 'ja');
    document.documentElement.classList.toggle('lang-ko', baseCode === 'ko');
    document.documentElement.classList.toggle('lang-zh', baseCode === 'zh');
    document.documentElement.classList.toggle('lang-cjk', isCjk);
};

// Automatically lazy-load any non-English locale requested at runtime or detected on boot.
const originalChangeLanguage = i18n.changeLanguage.bind(i18n);
i18n.changeLanguage = ((lng?: string, callback?: Parameters<typeof originalChangeLanguage>[1]) => {
    if (lng && lng !== 'en' && !i18n.hasResourceBundle(lng, 'translation')) {
        return ensureLocaleLoaded(lng).then(() => originalChangeLanguage(lng, callback));
    }
    return originalChangeLanguage(lng, callback);
}) as typeof i18n.changeLanguage;

i18n.on('languageChanged', (lng) => {
    applyDocumentLanguage(lng);
    if (lng && lng !== 'en') {
        void ensureLocaleLoaded(lng).then((added) => {
            if (added && i18n.language === lng) {
                i18n.emit('languageChanged', lng);
            }
        });
    }
});

if (i18n.language && i18n.language !== 'en') {
    void ensureLocaleLoaded(i18n.language).then((added) => {
        applyDocumentLanguage(i18n.language);
        if (added) {
            i18n.emit('languageChanged', i18n.language);
        }
    });
} else {
    applyDocumentLanguage(i18n.language);
}

export default i18n;
