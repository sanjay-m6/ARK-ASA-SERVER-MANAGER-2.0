import { useState } from 'react';
import { X, ArrowRight, Check, Gamepad2, Server, Puzzle, Settings, Database, Rocket } from 'lucide-react';
import { useTranslation } from 'react-i18next';

interface Props {
    onComplete: () => void;
}

export default function OnboardingTour({ onComplete }: Props) {
    const { t } = useTranslation();
    const [step, setStep] = useState(0);

    const TOUR_STEPS = [
        {
            title: t('onboarding.steps.welcome.title'),
            description: t('onboarding.steps.welcome.description'),
            icon: Gamepad2,
        },
        {
            title: t('onboarding.steps.manager.title'),
            description: t('onboarding.steps.manager.description'),
            icon: Server,
        },
        {
            title: t('onboarding.steps.mods.title'),
            description: t('onboarding.steps.mods.description'),
            icon: Puzzle,
        },
        {
            title: t('onboarding.steps.config.title'),
            description: t('onboarding.steps.config.description'),
            icon: Settings,
        },
        {
            title: t('onboarding.steps.backups.title'),
            description: t('onboarding.steps.backups.description'),
            icon: Database,
        },
        {
            title: t('onboarding.steps.ready.title'),
            description: t('onboarding.steps.ready.description'),
            icon: Rocket,
        },
    ];

    const handleNext = () => {
        if (step < TOUR_STEPS.length - 1) {
            setStep(step + 1);
        } else {
            onComplete();
        }
    };

    const handleSkip = () => {
        onComplete();
    };

    const currentStep = TOUR_STEPS[step];
    const StepIcon = currentStep.icon;

    return (
        <div className="fixed inset-0 bg-black/65 flex items-center justify-center z-50 p-4" role="dialog" aria-modal="true">
            <div className="bg-[var(--surface)] border border-[var(--border-hover)] rounded-2xl w-full max-w-lg p-6 shadow-xl">
                {/* Progress */}
                <div className="flex items-center justify-between mb-4">
                    <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
                        {t('onboarding.step', { current: step + 1, total: TOUR_STEPS.length })}
                    </span>
                    <button
                        onClick={handleSkip}
                        className="h-8 w-8 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                        title={t('onboarding.skip')}
                    >
                        <X className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                </div>

                <div className="w-full bg-[var(--bg-deep)] border border-[var(--border)] rounded-full h-1.5 mb-7 overflow-hidden">
                    <div
                        className="bg-sky-500 h-full w-full origin-left rounded-full transition-transform duration-200"
                        style={{ transform: `scaleX(${(step + 1) / TOUR_STEPS.length})` }}
                    />
                </div>

                {/* Content */}
                <div className="text-center mb-7">
                    <div className="w-14 h-14 rounded-2xl bg-sky-500/12 border border-sky-500/25 flex items-center justify-center text-sky-600 dark:text-sky-400 mx-auto mb-4">
                        <StepIcon className="w-7 h-7" strokeWidth={1.5} />
                    </div>
                    <h2 className="text-lg font-semibold text-[var(--text-primary)] mb-2">{currentStep.title}</h2>
                    <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{currentStep.description}</p>
                </div>

                {/* Actions */}
                <div className="flex items-center justify-between pt-4 border-t border-[var(--border)]">
                    {step > 0 ? (
                        <button
                            onClick={() => setStep(step - 1)}
                            className="h-9 px-3.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                        >
                            {t('onboarding.back')}
                        </button>
                    ) : (
                        <button
                            onClick={handleSkip}
                            className="h-9 px-3.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                        >
                            {t('onboarding.skip')}
                        </button>
                    )}

                    <button
                        onClick={handleNext}
                        className="flex items-center gap-2 h-9 px-5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-medium text-xs rounded-lg transition-colors cursor-pointer"
                    >
                        <span>{step === TOUR_STEPS.length - 1 ? t('onboarding.start') : t('onboarding.next')}</span>
                        {step === TOUR_STEPS.length - 1 ? (
                            <Check className="w-4 h-4" strokeWidth={1.5} />
                        ) : (
                            <ArrowRight className="w-4 h-4" strokeWidth={1.5} />
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
}
