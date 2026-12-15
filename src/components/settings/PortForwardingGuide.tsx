import { useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, CheckCircle, Copy, Router, Globe, Shield, Settings, Info, Check } from 'lucide-react';
import { cn } from '../../utils/helpers';
import toast from 'react-hot-toast';
import { invoke } from '@tauri-apps/api/core';
import { useTranslation } from 'react-i18next';
import { getEngineTheme } from '../../utils/gameTheme';

interface Step {
    id: number;
    title: string;
    content: React.ReactNode;
    completed: boolean;
}

const ROUTER_BRANDS = [
    { name: 'Netgear', url: 'https://www.netgear.com/support/product/port-forwarding' },
    { name: 'TP-Link', url: 'https://www.tp-link.com/us/support/faq/134/' },
    { name: 'ASUS', url: 'https://www.asus.com/support/FAQ/1037906/' },
    { name: 'Linksys', url: 'https://www.linksys.com/support-article?articleNum=140707' },
    { name: 'D-Link', url: 'https://support.dlink.com/faq/view.asp?prod_id=1354' },
    { name: 'Xfinity', url: 'https://www.xfinity.com/support/articles/port-forwarding-xfinity-xfi' },
];

interface PortForwardingGuideProps {
    serverType?: 'ASA' | 'ASE';
}

export default function PortForwardingGuide({ serverType = 'ASA' }: PortForwardingGuideProps) {
    const { t } = useTranslation();
    const theme = getEngineTheme(serverType);
    const [expandedStep, setExpandedStep] = useState<number | null>(1);
    const [completedSteps, setCompletedSteps] = useState<Set<number>>(new Set());

    const openUrl = async (url: string) => {
        try {
            await invoke('plugin:opener|open_url', { url });
        } catch (error) {
            console.error('Failed to open URL:', error);
            window.open(url, '_blank');
        }
    };

    const copyToClipboard = (text: string) => {
        navigator.clipboard.writeText(text);
        toast.success(t('settings.portForwarding.copied'));
    };

    const toggleStep = (stepId: number) => {
        setExpandedStep(expandedStep === stepId ? null : stepId);
    };

    const markComplete = (stepId: number) => {
        const newCompleted = new Set(completedSteps);
        if (newCompleted.has(stepId)) {
            newCompleted.delete(stepId);
        } else {
            newCompleted.add(stepId);
        }
        setCompletedSteps(newCompleted);
    };

    const steps: Step[] = [
        {
            id: 1,
            title: t('settings.portForwarding.steps.findIp.title'),
            completed: completedSteps.has(1),
            content: (
                <div className="space-y-3">
                    <p className="text-[var(--text-secondary)] text-xs">
                        {t('settings.portForwarding.steps.findIp.intro')} <code className={cn('bg-[var(--bg-deep)] px-1.5 py-0.5 rounded font-mono', theme.accentText)}>192.168.1.1</code> {t('settings.portForwarding.steps.findIp.or')} <code className={cn('bg-[var(--bg-deep)] px-1.5 py-0.5 rounded font-mono', theme.accentText)}>192.168.0.1</code>.
                    </p>
                    <div className="bg-[var(--bg-deep)] rounded-lg p-3.5 border border-[var(--border)]">
                        <p className="text-xs text-[var(--text-muted)] mb-2">{t('settings.portForwarding.steps.findIp.cmdPrompt')}</p>
                        <div className="flex items-center gap-2">
                            <code className="flex-1 bg-[var(--surface)] px-3 py-2 rounded font-mono text-[#4cc38a] text-xs border border-[var(--border)]">
                                ipconfig | findstr "Default Gateway"
                            </code>
                            <button
                                type="button"
                                onClick={() => copyToClipboard('ipconfig | findstr "Default Gateway"')}
                                className="p-2 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] rounded-lg transition-colors cursor-pointer"
                            >
                                <Copy className="w-3.5 h-3.5 text-[var(--text-secondary)]" strokeWidth={1.5} />
                            </button>
                        </div>
                    </div>
                    <p className="text-xs text-[var(--text-muted)]">
                        {t('settings.portForwarding.steps.findIp.findGateway')}
                    </p>
                </div>
            )
        },
        {
            id: 2,
            title: t('settings.portForwarding.steps.login.title'),
            completed: completedSteps.has(2),
            content: (
                <div className="space-y-3">
                    <p className="text-[var(--text-secondary)] text-xs">
                        {t('settings.portForwarding.steps.login.content')}
                    </p>
                    <div className="bg-[var(--bg-deep)] rounded-lg p-3.5 border border-[var(--border)]">
                        <p className="text-xs text-[var(--text-muted)] mb-2">{t('settings.portForwarding.steps.login.credentials')}</p>
                        <div className="grid grid-cols-2 gap-4 text-xs">
                            <div>
                                <span className="text-[var(--text-muted)]">{t('settings.portForwarding.steps.login.username')}</span>
                                <span className="text-[var(--text-primary)] ml-2 font-mono">admin</span>
                            </div>
                            <div>
                                <span className="text-[var(--text-muted)]">{t('settings.portForwarding.steps.login.password')}</span>
                                <span className="text-[var(--text-primary)] ml-2 font-mono">admin</span> {t('settings.portForwarding.steps.login.passwordOr')} <span className="text-[var(--text-primary)] font-mono">password</span>
                            </div>
                        </div>
                    </div>
                    <p className="text-xs text-[var(--text-muted)]">
                        {t('settings.portForwarding.steps.login.tip')}
                    </p>
                </div>
            )
        },
        {
            id: 3,
            title: t('settings.portForwarding.steps.findSettings.title'),
            completed: completedSteps.has(3),
            content: (
                <div className="space-y-3">
                    <p className="text-[var(--text-secondary)] text-xs">
                        {t('settings.portForwarding.steps.findSettings.content')}
                    </p>
                    <div className="bg-[var(--bg-deep)] rounded-lg p-3.5 border border-[var(--border)]">
                        <p className="text-xs text-[var(--text-muted)] mb-2.5">{t('settings.portForwarding.steps.findSettings.locations')}</p>
                        <ul className="space-y-1.5 text-xs">
                            <li className="flex items-center gap-2">
                                <Router className={cn('w-3.5 h-3.5', theme.accentText)} strokeWidth={1.5} />
                                <span className="text-[var(--text-primary)]">Advanced -&gt; Port Forwarding</span>
                            </li>
                            <li className="flex items-center gap-2">
                                <Settings className={cn('w-3.5 h-3.5', theme.accentText)} strokeWidth={1.5} />
                                <span className="text-[var(--text-primary)]">NAT/QoS -&gt; Port Forwarding</span>
                            </li>
                            <li className="flex items-center gap-2">
                                <Shield className={cn('w-3.5 h-3.5', theme.accentText)} strokeWidth={1.5} />
                                <span className="text-[var(--text-primary)]">Firewall -&gt; Port Forwarding</span>
                            </li>
                        </ul>
                    </div>
                </div>
            )
        },
        {
            id: 4,
            title: t('settings.portForwarding.steps.addRules.title'),
            completed: completedSteps.has(4),
            content: (
                <div className="space-y-3">
                    <p className="text-[var(--text-secondary)] text-xs">
                        {t('settings.portForwarding.steps.addRules.content')}
                    </p>
                    <div className="bg-[var(--bg-deep)] rounded-lg border border-[var(--border)] overflow-hidden">
                        <table className="w-full text-xs">
                            <thead className="bg-[var(--surface)] border-b border-[var(--border)]">
                                <tr>
                                    <th className="text-left p-2.5 text-[var(--text-muted)] font-medium">{t('settings.portForwarding.steps.addRules.headers.port')}</th>
                                    <th className="text-left p-2.5 text-[var(--text-muted)] font-medium">{t('settings.portForwarding.steps.addRules.headers.protocol')}</th>
                                    <th className="text-left p-2.5 text-[var(--text-muted)] font-medium">{t('settings.portForwarding.steps.addRules.headers.purpose')}</th>
                                    <th className="text-left p-2.5 text-[var(--text-muted)] font-medium">{t('settings.portForwarding.steps.addRules.headers.required', 'Required')}</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--border)]">
                                <tr>
                                    <td className={cn('p-2.5 font-mono tabular-nums', theme.accentText)}>7777</td>
                                    <td className="p-2.5 text-[var(--text-secondary)] font-mono">UDP</td>
                                    <td className="p-2.5 text-[var(--text-primary)]">{t('settings.portForwarding.steps.addRules.purposes.game')}</td>
                                    <td className="p-2.5">
                                        <span className="inline-flex items-center gap-1 text-[#4cc38a] font-medium">
                                            <Check className="w-3 h-3" strokeWidth={2} /> {serverType}
                                        </span>
                                    </td>
                                </tr>
                                {serverType === 'ASE' && (
                                    <>
                                        <tr>
                                            <td className={cn('p-2.5 font-mono tabular-nums', theme.accentText)}>7778</td>
                                            <td className="p-2.5 text-[var(--text-secondary)] font-mono">UDP</td>
                                            <td className="p-2.5 text-[var(--text-primary)]">{t('settings.portForwarding.steps.addRules.purposes.gamePlus')}</td>
                                            <td className="p-2.5">
                                                <span className="inline-flex items-center gap-1 text-amber-400 font-medium">
                                                    <Check className="w-3 h-3" strokeWidth={2} /> ASE only
                                                </span>
                                            </td>
                                        </tr>
                                        <tr>
                                            <td className={cn('p-2.5 font-mono tabular-nums', theme.accentText)}>27015</td>
                                            <td className="p-2.5 text-[var(--text-secondary)] font-mono">UDP</td>
                                            <td className="p-2.5 text-[var(--text-primary)]">{t('settings.portForwarding.steps.addRules.purposes.query')}</td>
                                            <td className="p-2.5">
                                                <span className="inline-flex items-center gap-1 text-amber-400 font-medium">
                                                    <Check className="w-3 h-3" strokeWidth={2} /> ASE only
                                                </span>
                                            </td>
                                        </tr>
                                    </>
                                )}
                                <tr>
                                    <td className={cn('p-2.5 font-mono tabular-nums', theme.accentText)}>27020</td>
                                    <td className="p-2.5 text-[var(--text-secondary)] font-mono">TCP</td>
                                    <td className="p-2.5 text-[var(--text-primary)]">{t('settings.portForwarding.steps.addRules.purposes.rcon')}</td>
                                    <td className="p-2.5"><span className="text-[var(--text-muted)] font-medium">Optional</span></td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                    {serverType === 'ASA' && (
                        <div className="flex items-start gap-2 bg-sky-500/10 border border-sky-500/20 rounded-lg p-3">
                            <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" strokeWidth={1.5} />
                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                                <strong className="text-sky-400">ASA Note:</strong> ARK: Survival Ascended only requires <strong>port 7777 UDP</strong>.
                                Unlike ASE, ports 7778 (peer) and 27015 (query) are not needed.
                            </p>
                        </div>
                    )}
                    <p className="text-xs text-[var(--text-muted)]">
                        {t('settings.portForwarding.steps.addRules.tip')}
                    </p>
                </div>
            )
        },
        {
            id: 5,
            title: t('settings.portForwarding.steps.save.title'),
            completed: completedSteps.has(5),
            content: (
                <div className="space-y-3">
                    <p className="text-[var(--text-secondary)] text-xs">
                        {t('settings.portForwarding.steps.save.content')}
                    </p>
                    <div className="bg-[#30a46c]/10 border border-[#30a46c]/25 rounded-lg p-3.5">
                        <div className="flex items-center gap-2 text-[#4cc38a] text-xs font-medium">
                            <CheckCircle className="w-4 h-4" strokeWidth={1.5} />
                            <span>{t('settings.portForwarding.steps.save.verify')}</span>
                        </div>
                    </div>
                </div>
            )
        }
    ];

    const progressPct = Math.round((completedSteps.size / steps.length) * 100);

    return (
        <div className="space-y-5">
            {/* Header */}
            <div>
                <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                    <Globe className="w-4 h-4 text-[#4cc38a]" strokeWidth={1.5} />
                    {t('settings.portForwarding.title')}
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-1">
                    {t('settings.portForwarding.description')}
                </p>
            </div>

            {/* Same-PC & Local Loopback Note */}
            <div className="bg-sky-500/10 border border-sky-500/20 rounded-lg p-3.5 space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-sky-400">
                    <Info className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                    <span>{t('settings.portForwarding.samePcTitle', 'Hosting and playing on the same PC?')}</span>
                </div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                    {t(
                        'settings.portForwarding.samePcDesc',
                        'Many consumer routers do not support NAT loopback for your own public IP. To join a local server, open the ARK in-game console (~) on the main menu and run open 127.0.0.1:7777.'
                    )}
                </p>
            </div>

            {/* Quick Links */}
            <div className="bg-[var(--bg-deep)] rounded-lg p-4 border border-[var(--border)]">
                <h4 className="text-xs font-medium text-[var(--text-secondary)] mb-2.5">{t('settings.portForwarding.routerGuides')}</h4>
                <div className="flex flex-wrap gap-2">
                    {ROUTER_BRANDS.map(brand => (
                        <button
                            key={brand.name}
                            type="button"
                            onClick={() => openUrl(brand.url)}
                            className="flex items-center gap-1.5 px-3 h-8 bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg text-xs transition-colors cursor-pointer"
                        >
                            {brand.name}
                            <ExternalLink className="w-3 h-3" strokeWidth={1.5} />
                        </button>
                    ))}
                </div>
            </div>

            {/* Steps Accordion */}
            <div className="space-y-2">
                {steps.map((step) => (
                    <div
                        key={step.id}
                        className={cn(
                            'rounded-lg border transition-colors bg-[var(--bg-deep)]',
                            expandedStep === step.id ? theme.accentBorder : 'border-[var(--border)]',
                            completedSteps.has(step.id) && 'border-[#30a46c]/35 bg-[#30a46c]/5'
                        )}
                    >
                        <div
                            className="flex items-center justify-between p-3.5 cursor-pointer"
                            onClick={() => toggleStep(step.id)}
                        >
                            <div className="flex items-center gap-3">
                                <div className={cn(
                                    'w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold tabular-nums',
                                    completedSteps.has(step.id)
                                        ? 'bg-[#30a46c]/20 text-[#4cc38a]'
                                        : 'bg-[var(--surface)] text-[var(--text-secondary)] border border-[var(--border)]'
                                )}>
                                    {completedSteps.has(step.id) ? (
                                        <CheckCircle className="w-4 h-4" strokeWidth={1.5} />
                                    ) : (
                                        step.id
                                    )}
                                </div>
                                <span className={cn(
                                    'text-sm font-medium',
                                    completedSteps.has(step.id) ? 'text-[#4cc38a]' : 'text-[var(--text-primary)]'
                                )}>
                                    {step.title}
                                </span>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); markComplete(step.id); }}
                                    className={cn(
                                        'px-2.5 h-7 rounded-md text-xs font-medium transition-colors cursor-pointer',
                                        completedSteps.has(step.id)
                                            ? 'bg-[#30a46c]/20 text-[#4cc38a] hover:bg-[#30a46c]/30'
                                            : 'bg-[var(--surface)] text-[var(--text-secondary)] border border-[var(--border)] hover:text-[var(--text-primary)]'
                                    )}
                                >
                                    {completedSteps.has(step.id) ? t('settings.portForwarding.done') : t('settings.portForwarding.markDone')}
                                </button>
                                {expandedStep === step.id ? (
                                    <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                ) : (
                                    <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                                )}
                            </div>
                        </div>
                        {expandedStep === step.id && (
                            <div className="px-4 pb-4 pt-3 border-t border-[var(--border)]">
                                {step.content}
                            </div>
                        )}
                    </div>
                ))}
            </div>

            {/* Progress */}
            <div className="flex items-center gap-3">
                <div className="flex-1 bg-[var(--bg-deep)] border border-[var(--border)] rounded-full h-2 overflow-hidden">
                    <div
                        className="bg-[#30a46c] h-full w-full origin-left transition-transform duration-200"
                        style={{ transform: `scaleX(${progressPct / 100})` }}
                    />
                </div>
                <span className="text-xs text-[var(--text-secondary)] font-mono tabular-nums">
                    {t('settings.portForwarding.progress', { completed: completedSteps.size, total: steps.length })}
                </span>
            </div>
        </div>
    );
}
