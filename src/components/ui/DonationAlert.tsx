import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Heart, X } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import kofiIcon from '../../assets/sponsor/9148201.webp';
import paypalIcon from '../../assets/sponsor/paypal.webp';

interface SupportLink {
    name: string;
    url: string;
    logo: React.ReactNode;
}

const UNSLOP_EASE = [0.22, 1, 0.36, 1] as const;

export default function DonationAlert() {
    const { t } = useTranslation();
    const [isOpen, setIsOpen] = useState(false);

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

    const handleActionClick = async (url: string) => {
        try {
            await invoke('plugin:opener|open_url', { url });
        } catch {
            window.open(url, '_blank');
        }
        handleClose();
    };

    useEffect(() => {
        const triggerTestDonationAlert = () => setIsOpen(true);
        window.addEventListener('test-donation-alert', triggerTestDonationAlert);
        return () => window.removeEventListener('test-donation-alert', triggerTestDonationAlert);
    }, []);

    return (
        <AnimatePresence>
            {isOpen && (
                <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4" role="dialog" aria-modal="true">
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.16, ease: UNSLOP_EASE }}
                        onClick={handleClose}
                        className="fixed inset-0 bg-black/65 cursor-default"
                    />

                    <motion.div
                        initial={{ opacity: 0, scale: 0.98, y: 8 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.98, y: 6 }}
                        transition={{ duration: 0.2, ease: UNSLOP_EASE }}
                        className="relative w-full max-w-md bg-[var(--surface)] border border-[var(--border-hover)] rounded-2xl shadow-xl p-6 text-center z-10"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <button
                            type="button"
                            onClick={handleClose}
                            className="absolute top-4 right-4 p-2 rounded-[8px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors duration-150 cursor-pointer"
                            aria-label={t('common.close', 'Close')}
                        >
                            <X className="w-4 h-4" strokeWidth={1.5} />
                        </button>

                        <div className="mx-auto mt-1 mb-4 flex items-center justify-center w-11 h-11 rounded-xl bg-[var(--surface-hover)] border border-[var(--border)] text-rose-500">
                            <Heart className="w-5 h-5" strokeWidth={1.5} />
                        </div>

                        <h3 className="text-lg font-medium text-[var(--text-primary)]">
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
                                    onClick={() => handleActionClick(link.url)}
                                    className="flex items-center justify-center gap-2 px-3 h-10 rounded-[8px] text-xs font-medium bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border)] transition-colors duration-150 cursor-pointer"
                                >
                                    {link.logo}
                                    <span>{link.name}</span>
                                </button>
                            ))}
                        </div>

                        <button
                            type="button"
                            onClick={handleClose}
                            className="w-full h-9 rounded-[8px] bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] transition-colors duration-150 text-xs font-medium cursor-pointer"
                        >
                            {t('donationAlert.later', 'Remind Me Later')}
                        </button>
                    </motion.div>
                </div>
            )}
        </AnimatePresence>
    );
}
