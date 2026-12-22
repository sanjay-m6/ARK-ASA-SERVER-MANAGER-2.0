import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Heart, X } from 'lucide-react';
import { openUrl } from '@tauri-apps/plugin-opener';
import kofiIcon from '../../assets/sponsor/9148201.webp';
import paypalIcon from '../../assets/sponsor/paypal.webp';

interface SupportLink {
    name: string;
    url: string;
    logo: React.ReactNode;
}

const SUPPORT_LINKS: SupportLink[] = [
    {
        name: 'Ko-fi',
        url: 'https://ko-fi.com/infinity86',
        logo: <img src={kofiIcon} alt="Ko-fi" className="w-4 h-4 object-contain flex-shrink-0" />,
    },
    {
        name: 'PayPal',
        url: 'https://paypal.me/infinity86s?locale.x=en_GB&country.x=IN',
        logo: <img src={paypalIcon} alt="PayPal" className="w-4 h-4 object-contain flex-shrink-0" />,
    },
    {
        name: 'GitHub',
        url: 'https://github.com/sponsors/sanjay-m6',
        logo: (
            <svg className="w-4 h-4 fill-current flex-shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.477 2 12c0 4.42 2.865 8.166 6.839 9.489.5.092.682-.217.682-.482 0-.237-.008-.866-.013-1.7-2.782.603-3.369-1.34-3.369-1.34-.454-1.156-1.11-1.462-1.11-1.462-.908-.62.069-.608.069-.608 1.003.07 1.531 1.03 1.531 1.03.892 1.529 2.341 1.087 2.91.831.092-.646.35-1.086.636-1.336-2.22-.253-4.555-1.11-4.555-4.943 0-1.091.39-1.984 1.029-2.683-.103-.253-.446-1.27.098-2.647 0 0 .84-.269 2.75 1.025A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.294 2.747-1.025 2.747-1.025.546 1.377.203 2.394.1 2.647.64.699 1.028 1.592 1.028 2.683 0 3.842-2.339 4.687-4.566 4.935.359.309.678.919.678 1.852 0 1.336-.012 2.415-.012 2.743 0 .267.18.577.688.479C19.138 20.162 22 16.418 22 12c0-5.523-4.477-10-10-10z" />
            </svg>
        ),
    },
];

async function openSupportLink(url: string): Promise<void> {
    try {
        await openUrl(url);
    } catch {
        window.open(url, '_blank', 'noopener,noreferrer');
    }
}

export function SupportModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
    const { t } = useTranslation();

    useEffect(() => {
        if (!isOpen) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [isOpen, onClose]);

    if (!isOpen || typeof document === 'undefined') return null;

    const handleActionClick = async (url: string) => {
        await openSupportLink(url);
        onClose();
    };

    return createPortal(
        <div
            className="fixed inset-0 z-[9999] flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="support-dialog-title"
        >
            <div
                onClick={onClose}
                className="fixed inset-0 bg-black/70 cursor-default"
            />

            <div
                className="relative w-full max-w-md bg-[var(--surface)] border border-[var(--border-hover)] rounded-2xl p-6 text-center z-10"
                onClick={(e) => e.stopPropagation()}
            >
                <button
                    type="button"
                    onClick={onClose}
                    className="absolute top-4 right-4 h-8 w-8 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors duration-150 cursor-pointer"
                    aria-label={t('common.close', 'Close')}
                >
                    <X className="w-4 h-4" strokeWidth={1.5} />
                </button>

                <div className="mx-auto mt-1 mb-4 flex items-center justify-center w-10 h-10 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] text-rose-500">
                    <Heart className="w-5 h-5" strokeWidth={1.5} />
                </div>

                <h3 id="support-dialog-title" className="text-lg font-medium text-[var(--text-primary)]">
                    {t('donationAlert.title', 'Support the Development')}
                </h3>
                <p className="text-sm text-[var(--text-secondary)] mt-2 mb-6 leading-relaxed">
                    {t(
                        'donationAlert.description',
                        'This server manager is free and open-source. Consider supporting ongoing development if it helps run your cluster.'
                    )}
                </p>

                <div className="grid grid-cols-3 gap-2 w-full mb-3">
                    {SUPPORT_LINKS.map(link => (
                        <button
                            type="button"
                            key={link.name}
                            onClick={() => void handleActionClick(link.url)}
                            className="flex items-center justify-center gap-2 px-3 h-10 rounded-lg text-xs font-medium bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] transition-colors duration-150 cursor-pointer"
                        >
                            {link.logo}
                            <span>{link.name}</span>
                        </button>
                    ))}
                </div>

                <button
                    type="button"
                    onClick={onClose}
                    className="w-full h-9 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] transition-colors duration-150 text-xs font-medium cursor-pointer"
                >
                    {t('donationAlert.later', 'Remind Me Later')}
                </button>
            </div>
        </div>,
        document.body
    );
}

export default function DonationAlert() {
    const [isOpen, setIsOpen] = useState(false);

    useEffect(() => {
        const checkInterval = 60000;

        const checkTimer = () => {
            const lastTimeStr = localStorage.getItem('lastDonationAlertTime');
            if (!lastTimeStr) {
                localStorage.setItem('lastDonationAlertTime', Date.now().toString());
                return;
            }
            const lastTime = parseInt(lastTimeStr, 10);
            if (isNaN(lastTime)) {
                localStorage.setItem('lastDonationAlertTime', Date.now().toString());
                return;
            }
            if (Date.now() - lastTime >= 3 * 60 * 60 * 1000) {
                setIsOpen(true);
            }
        };

        checkTimer();
        const intervalId = setInterval(checkTimer, checkInterval);
        return () => clearInterval(intervalId);
    }, []);

    const handleClose = () => {
        setIsOpen(false);
        localStorage.setItem('lastDonationAlertTime', Date.now().toString());
    };

    useEffect(() => {
        const openSupportModal = () => setIsOpen(true);
        window.addEventListener('open-support-dialog', openSupportModal);
        window.addEventListener('test-donation-alert', openSupportModal);
        return () => {
            window.removeEventListener('open-support-dialog', openSupportModal);
            window.removeEventListener('test-donation-alert', openSupportModal);
        };
    }, []);

    return <SupportModal isOpen={isOpen} onClose={handleClose} />;
}
