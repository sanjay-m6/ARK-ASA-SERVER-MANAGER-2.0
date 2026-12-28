import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { useGameStore } from '../../stores/gameStore';
import { ArrowRight, Check } from 'lucide-react';
import asaLogo from '../../assets/asa-icon.png';
import aseLogo from '../../assets/ase-icon.png';
import { cn } from '../../utils/helpers';

const UNSLOP_EASE = [0.22, 1, 0.36, 1] as const;

interface GameOption {
    id: 'ASE' | 'ASA';
    title: string;
    engineLabel: string;
    description: string;
    logo: string;
    borderHoverClass: string;
    selectedClass: string;
    labelClass: string;
    actionActiveClass: string;
}

export default function WelcomeOverlay({ onComplete }: { onComplete: () => void }) {
    const { t } = useTranslation();
    const { setActiveGame, setShowAseMode, setRememberGame } = useGameStore();
    const [selectedGame, setSelectedGame] = useState<'ASE' | 'ASA' | null>(null);
    const [remember, setRemember] = useState(true);

    const handleSelectGame = (game: 'ASE' | 'ASA') => {
        setSelectedGame(game);
        setActiveGame(game);
        setShowAseMode(game === 'ASE');
        setRememberGame(remember);

        const targetPath = game === 'ASE' ? '/ase/dashboard' : '/dashboard';
        window.history.pushState({}, '', targetPath);

        setTimeout(() => {
            onComplete();
        }, 320);
    };

    const options: GameOption[] = [
        {
            id: 'ASE',
            title: 'ARK: Survival Evolved',
            engineLabel: t('welcome.classicEngine', 'Classic Engine'),
            description: t('welcome.evolvedDesc', 'Manage dedicated ARK: Survival Evolved clusters, mods, backups, and INI configs'),
            logo: aseLogo,
            borderHoverClass: 'hover:border-amber-500/45',
            selectedClass: 'border-amber-500 bg-amber-500/10',
            labelClass: 'text-amber-400',
            actionActiveClass: 'bg-amber-500 text-slate-950 border-amber-400',
        },
        {
            id: 'ASA',
            title: 'ARK: Survival Ascended',
            engineLabel: 'Unreal Engine 5',
            description: t('welcome.ascendedDesc', 'Manage dedicated ARK: Survival Ascended clusters, CurseForge mods, and live telemetry'),
            logo: asaLogo,
            borderHoverClass: 'hover:border-sky-500/45',
            selectedClass: 'border-sky-500 bg-sky-500/10',
            labelClass: 'text-sky-400',
            actionActiveClass: 'bg-sky-500 text-slate-950 border-sky-400',
        },
    ];

    return (
        <AnimatePresence>
            <motion.div
                className="welcome-overlay-container fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#0f0f10] text-[#ededed] overflow-hidden select-none p-6"
                exit={{ opacity: 0 }}
                transition={{ duration: 0.25, ease: UNSLOP_EASE }}
            >
                <div className="relative z-10 flex flex-col items-center w-full max-w-3xl">
                    <motion.div
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.3, ease: UNSLOP_EASE }}
                        className="text-center mb-8"
                    >
                        <h1 className="text-2xl sm:text-3xl font-medium tracking-tight text-[#ededed] mb-2">
                            {t('welcome.headerTitle', 'ARK Server Manager')}
                        </h1>
                        <p className="text-sm text-[#a1a1a6]">
                            {t('welcome.headerSubtitle', 'Select the server workspace to open')}
                        </p>
                    </motion.div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full">
                        {options.map((game) => {
                            const isSelected = selectedGame === game.id;
                            const isOtherSelected = selectedGame !== null && !isSelected;

                            return (
                                <button
                                    key={game.id}
                                    type="button"
                                    onClick={() => !selectedGame && handleSelectGame(game.id)}
                                    disabled={!!selectedGame}
                                    aria-label={t('welcome.selectGameAria', { defaultValue: 'Select {{game}}', game: game.title })}
                                    className={cn(
                                        'welcome-card group flex flex-col justify-between p-6 rounded-2xl border text-left transition-colors duration-150 ease-unslop cursor-pointer',
                                        isSelected
                                            ? game.selectedClass
                                            : isOtherSelected
                                                ? 'bg-[#19191b] border-white/[0.06] opacity-40'
                                                : cn('bg-[#19191b] border-white/[0.08] hover:bg-[#232325]', game.borderHoverClass)
                                    )}
                                >
                                    <div>
                                        <div className="flex items-center gap-4 mb-4">
                                            <div className="w-12 h-12 shrink-0 flex items-center justify-center p-1.5 rounded-[10px] bg-[#0f0f10] border border-white/[0.08]">
                                                <img
                                                    src={game.logo}
                                                    alt={game.title}
                                                    className="w-full h-full object-contain select-none pointer-events-none"
                                                />
                                            </div>
                                            <div className="min-w-0">
                                                <div className={cn('text-xs font-medium mb-0.5', game.labelClass)}>
                                                    {game.engineLabel}
                                                </div>
                                                <h2 className="text-base font-semibold text-[#ededed] leading-tight truncate">
                                                    {game.title}
                                                </h2>
                                            </div>
                                        </div>

                                        <p className="text-sm text-[#a1a1a6] leading-relaxed mb-6">
                                            {game.description}
                                        </p>
                                    </div>

                                    <div
                                        className={cn(
                                            'flex items-center justify-between h-10 px-4 rounded-[8px] text-xs font-medium border transition-colors duration-150',
                                            isSelected
                                                ? game.actionActiveClass
                                                : 'bg-[#232325] text-[#ededed] border-white/[0.08] group-hover:bg-[#2b2b2e]'
                                        )}
                                    >
                                        <span>
                                            {isSelected
                                                ? t('welcome.launching', 'Opening workspace')
                                                : t('welcome.select', 'Open {{game}}', { game: game.id })}
                                        </span>
                                        <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" strokeWidth={1.5} />
                                    </div>
                                </button>
                            );
                        })}
                    </div>

                    <div className="mt-8 flex flex-col items-center gap-3">
                        <label className="flex items-center gap-2 text-xs text-[#a1a1a6] cursor-pointer select-none">
                            <input
                                type="checkbox"
                                checked={remember}
                                onChange={(e) => setRemember(e.target.checked)}
                                disabled={!!selectedGame}
                                className="w-4 h-4 rounded accent-sky-500 cursor-pointer"
                            />
                            <span>{t('welcome.rememberChoice', 'Remember my choice and skip this screen next time')}</span>
                        </label>
                        <div className="flex items-center gap-1.5 text-xs text-[#85858b]">
                            <Check className="w-3.5 h-3.5 text-[#4cc38a]" strokeWidth={1.5} />
                            <span>{t('welcome.systemReady', 'Ready')}</span>
                        </div>
                    </div>
                </div>
            </motion.div>
        </AnimatePresence>
    );
}
