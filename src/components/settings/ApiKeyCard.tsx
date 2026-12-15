import { useState } from 'react';
import { Lock, Eye, EyeOff, ExternalLink, CheckCircle, AlertCircle, HelpCircle, ChevronDown, ChevronUp, Loader2 } from 'lucide-react';
import { cn } from '../../utils/helpers';

interface ApiKeyCardProps {
    title: string;
    description: string;
    icon: React.ReactNode;
    color: 'sky' | 'violet';
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    isVerified?: boolean;
    onVerify?: () => Promise<void>;
    verifyButtonText?: string;
    helpContent?: React.ReactNode;
    links?: {
        label: string;
        url: string;
        icon?: React.ReactNode;
    }[];
    statusMessage?: {
        type: 'success' | 'warning' | 'error' | 'info';
        text: string;
    } | null;
}

export default function ApiKeyCard({
    title,
    description,
    icon,
    color,
    value,
    onChange,
    placeholder,
    isVerified,
    onVerify,
    verifyButtonText = 'Verify key',
    helpContent,
    links,
    statusMessage
}: ApiKeyCardProps) {
    const [showKey, setShowKey] = useState(false);
    const [showHelp, setShowHelp] = useState(false);
    const [isVerifying, setIsVerifying] = useState(false);

    const themeColors = {
        sky: {
            bg: 'bg-sky-500/10',
            border: 'border-sky-500/25',
            text: 'text-sky-400',
            focus: 'focus:border-sky-500/60',
        },
        violet: {
            bg: 'bg-amber-500/10',
            border: 'border-amber-500/25',
            text: 'text-amber-400',
            focus: 'focus:border-amber-500/60',
        },
    };

    const styles = themeColors[color];

    const handleVerifyClick = async () => {
        if (!onVerify) return;
        setIsVerifying(true);
        try {
            await onVerify();
        } finally {
            setIsVerifying(false);
        }
    };

    return (
        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6">
            {/* Header */}
            <div className="flex items-start gap-4 mb-5">
                <div className={cn('p-2.5 rounded-lg border shrink-0 bg-[var(--bg-deep)]', styles.border)}>
                    <div className={cn('w-6 h-6', styles.text)}>
                        {icon}
                    </div>
                </div>
                <div className="flex-1">
                    <h2 className="text-lg font-semibold text-[var(--text-primary)] mb-1">{title}</h2>
                    <p className="text-[var(--text-secondary)] text-sm leading-relaxed max-w-2xl">
                        {description}
                    </p>
                </div>
            </div>

            {/* Input Section */}
            <div className="space-y-4">
                <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                        API key configuration
                    </label>
                    <div className="relative">
                        <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]">
                            <Lock className="w-4 h-4" strokeWidth={1.5} />
                        </div>
                        <input
                            type={showKey ? 'text' : 'password'}
                            value={value}
                            onChange={(e) => onChange(e.target.value)}
                            placeholder={placeholder}
                            className={cn(
                                'w-full pl-10 pr-12 h-10 bg-[var(--bg-deep)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] placeholder-[var(--text-muted)] font-mono text-xs transition-colors focus:outline-none',
                                styles.focus
                            )}
                        />
                        <button
                            type="button"
                            onClick={() => setShowKey(!showKey)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors p-1 rounded-md hover:bg-[var(--surface-hover)] cursor-pointer"
                        >
                            {showKey ? <EyeOff className="w-4 h-4" strokeWidth={1.5} /> : <Eye className="w-4 h-4" strokeWidth={1.5} />}
                        </button>
                    </div>
                </div>

                {/* Actions & Status */}
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 w-full sm:w-auto flex-wrap">
                        {onVerify && (
                            <button
                                type="button"
                                onClick={handleVerifyClick}
                                disabled={!value || isVerifying}
                                className={cn(
                                    'flex items-center justify-center gap-2 px-4 h-9 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed w-full sm:w-auto cursor-pointer',
                                    isVerified
                                        ? 'bg-[#30a46c] hover:bg-[#38b87b] text-slate-950'
                                        : 'bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)]'
                                )}
                            >
                                {isVerifying ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                                ) : isVerified ? (
                                    <CheckCircle className="w-3.5 h-3.5" strokeWidth={1.5} />
                                ) : (
                                    <CheckCircle className="w-3.5 h-3.5 opacity-60" strokeWidth={1.5} />
                                )}
                                <span>{isVerified ? 'Verified' : isVerifying ? 'Verifying...' : verifyButtonText}</span>
                            </button>
                        )}

                        {links?.map((link, idx) => (
                            <a
                                key={idx}
                                href={link.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center justify-center gap-2 px-4 h-9 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] rounded-lg transition-colors font-medium w-full sm:w-auto text-xs"
                            >
                                {link.icon || <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />}
                                <span>{link.label}</span>
                            </a>
                        ))}
                    </div>

                    {statusMessage && (
                        <div className={cn(
                            'flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium w-full sm:w-auto justify-center sm:justify-end border',
                            statusMessage.type === 'success' && 'bg-[#30a46c]/15 text-[#4cc38a] border-[#30a46c]/30',
                            statusMessage.type === 'warning' && 'bg-[#e5933a]/15 text-[#e5933a] border-[#e5933a]/30',
                            statusMessage.type === 'error' && 'bg-red-500/15 text-red-400 border-red-500/30',
                            statusMessage.type === 'info' && 'bg-[var(--bg-deep)] text-[var(--text-secondary)] border-[var(--border)]',
                        )}>
                            {statusMessage.type === 'success' && <CheckCircle className="w-3.5 h-3.5" strokeWidth={1.5} />}
                            {statusMessage.type === 'warning' && <AlertCircle className="w-3.5 h-3.5" strokeWidth={1.5} />}
                            {statusMessage.type === 'error' && <AlertCircle className="w-3.5 h-3.5" strokeWidth={1.5} />}
                            <span>{statusMessage.text}</span>
                        </div>
                    )}
                </div>

                {/* Collapsible Help */}
                {helpContent && (
                    <div className="border-t border-[var(--border)] pt-3.5">
                        <button
                            type="button"
                            onClick={() => setShowHelp(!showHelp)}
                            className="flex items-center gap-2 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                        >
                            <HelpCircle className="w-4 h-4" strokeWidth={1.5} />
                            <span>How do I get this key?</span>
                            {showHelp ? <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.5} /> : <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.5} />}
                        </button>

                        {showHelp && (
                            <div className="pt-3 text-xs text-[var(--text-secondary)] space-y-2 pl-4 border-l border-[var(--border)] ml-2 mt-2">
                                {helpContent}
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
