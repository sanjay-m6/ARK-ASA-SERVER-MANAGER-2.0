import { useTranslation } from 'react-i18next';
import { Heart } from 'lucide-react';
import { cn } from '../../utils/helpers';
import { invoke } from '@tauri-apps/api/core';
import kofiIcon from '../../assets/sponsor/9148201.webp';
import paypalIcon from '../../assets/sponsor/paypal.webp';

const SUPPORT_LINKS = [
    {
        name: 'Ko-fi',
        url: 'https://ko-fi.com/infinity86',
        logo: <img src={kofiIcon} alt="Ko-fi" className="w-4 h-4 object-contain flex-shrink-0" />,
        colorClass: 'bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border)]',
    },
    {
        name: 'PayPal',
        url: 'https://paypal.me/infinity86s?locale.x=en_GB&country.x=IN',
        logo: <img src={paypalIcon} alt="PayPal" className="w-4 h-4 object-contain flex-shrink-0" />,
        colorClass: 'bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border)]',
    },
    {
        name: 'GitHub',
        url: 'https://github.com/sponsors/sanjay-m6',
        logo: (
            <svg className="w-4 h-4 fill-current flex-shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.477 2 12c0 4.42 2.865 8.166 6.839 9.489.5.092.682-.217.682-.482 0-.237-.008-.866-.013-1.7-2.782.603-3.369-1.34-3.369-1.34-.454-1.156-1.11-1.462-1.11-1.462-.908-.62.069-.608.069-.608 1.003.07 1.531 1.03 1.531 1.03.892 1.529 2.341 1.087 2.91.831.092-.646.35-1.086.636-1.336-2.22-.253-4.555-1.11-4.555-4.943 0-1.091.39-1.984 1.029-2.683-.103-.253-.446-1.27.098-2.647 0 0 .84-.269 2.75 1.025A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.294 2.747-1.025 2.747-1.025.546 1.377.203 2.394.1 2.647.64.699 1.028 1.592 1.028 2.683 0 3.842-2.339 4.687-4.566 4.935.359.309.678.919.678 1.852 0 1.336-.012 2.415-.012 2.743 0 .267.18.577.688.479C19.138 20.162 22 16.418 22 12c0-5.523-4.477-10-10-10z" />
            </svg>
        ),
        colorClass: 'bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border)]',
    },
];

export default function SponsorBanner() {
    const { t } = useTranslation();

    const openUrl = async (url: string) => {
        try {
            await invoke('plugin:opener|open_url', { url });
        } catch {
            window.open(url, '_blank');
        }
    };

    return (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4 p-4 rounded-xl bg-[var(--surface)] border border-[var(--border)]">
            <div className="flex items-center gap-3 w-full sm:w-auto">
                <div className="flex-shrink-0 flex items-center justify-center w-9 h-9 rounded-[8px] bg-[var(--surface-hover)] border border-[var(--border)] text-rose-500">
                    <Heart className="w-4 h-4" strokeWidth={1.5} />
                </div>
                <div className="flex flex-col">
                    <span className="text-sm font-medium text-[var(--text-primary)]">
                        {t('sponsorBanner.title', 'Support the Development')}
                    </span>
                    <span className="text-xs text-[var(--text-secondary)] mt-0.5">
                        {t('sponsorBanner.subtitle', 'Help keep ASA & ASE Server Manager maintained')}
                    </span>
                </div>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto overflow-x-auto">
                {SUPPORT_LINKS.map(link => (
                    <button
                        key={link.name}
                        type="button"
                        onClick={() => openUrl(link.url)}
                        className={cn(
                            'flex items-center justify-center gap-2 px-3.5 h-9 rounded-[8px] text-xs font-medium transition-colors duration-150 flex-shrink-0 cursor-pointer',
                            link.colorClass
                        )}
                    >
                        {link.logo}
                        <span>{link.name}</span>
                    </button>
                ))}
            </div>
        </div>
    );
}
