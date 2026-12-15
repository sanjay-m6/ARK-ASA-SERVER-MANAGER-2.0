import { Bot, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { AiMessage } from '../../utils/aiAgent';
import { cn } from '../../utils/helpers';

// Compact markdown components for the copilot panel
const CompactMarkdown: import('react-markdown').Components = {
    p: ({ children }) => <p className="mb-1.5 last:mb-0 leading-relaxed text-[13px]">{children}</p>,
    ul: ({ children }) => <ul className="list-disc pl-4 mb-2 space-y-0.5 text-[13px]">{children}</ul>,
    ol: ({ children }) => <ol className="list-decimal pl-4 mb-2 space-y-0.5 text-[13px]">{children}</ol>,
    li: ({ children }) => <li className="marker:text-sky-500/60">{children}</li>,
    a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer" className="text-sky-400 hover:text-sky-300 underline underline-offset-2">{children}</a>,
    strong: ({ children }) => <strong className="font-semibold text-[var(--text-primary)]">{children}</strong>,
    code: (props: any) => {
        const { className, children } = props;
        const match = /language-(\w+)/.exec(className || '');
        if (!match) {
            return <code className="bg-[var(--bg-deep)] text-sky-300 px-1 py-0.5 rounded text-xs font-mono border border-[var(--border)]">{children}</code>;
        }
        return (
            <div className="my-2 overflow-hidden rounded-lg border border-[var(--border)] bg-[#0f0f10]">
                <div className="bg-[var(--bg-deep)] px-3 py-1 border-b border-[var(--border)] text-[11px] text-[var(--text-muted)] font-mono">{match[1]}</div>
                <div className="overflow-x-auto p-3 text-xs font-mono text-[var(--text-primary)]">
                    <pre><code>{children}</code></pre>
                </div>
            </div>
        );
    },
    h1: ({ children }) => <h1 className="text-sm font-semibold text-[var(--text-primary)] mb-1.5 mt-2">{children}</h1>,
    h2: ({ children }) => <h2 className="text-[13px] font-semibold text-[var(--text-primary)] mb-1 mt-2">{children}</h2>,
    h3: ({ children }) => <h3 className="text-[13px] font-medium text-[var(--text-primary)] mb-1 mt-1.5">{children}</h3>,
    blockquote: ({ children }) => <blockquote className="border-l-2 border-sky-500/50 pl-3 py-0.5 my-2 text-[var(--text-secondary)] italic text-xs">{children}</blockquote>,
};

export function CopilotMessage({ message }: { message: AiMessage }) {
    const { t } = useTranslation();
    const isUser = message.role === 'user';

    if (message.role === 'tool') return null;

    return (
        <div className={cn('flex px-3 py-1', isUser ? 'justify-end' : 'justify-start')}>
            <div className={cn(
                'max-w-[90%] rounded-lg px-3 py-2 text-[13px] leading-relaxed border',
                isUser
                    ? 'bg-sky-500/15 border-sky-500/30 text-[var(--text-primary)]'
                    : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-primary)]'
            )}>
                {!isUser && (
                    <div className="flex items-center gap-1.5 mb-1">
                        <Bot className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                        <span className="text-[11px] font-medium text-sky-400">{t('copilot.aiLabel', 'Assistant')}</span>
                    </div>
                )}
                {isUser ? (
                    <div className="whitespace-pre-wrap break-words">{message.content}</div>
                ) : (
                    <div className="break-words max-w-full overflow-hidden">
                        <ReactMarkdown remarkPlugins={[remarkGfm]} components={CompactMarkdown}>
                            {message.content}
                        </ReactMarkdown>
                    </div>
                )}
                <div className={cn(
                    'text-[10px] mt-1 font-mono tabular-nums',
                    isUser ? 'text-sky-400/60 text-right' : 'text-[var(--text-muted)]'
                )}>
                    {new Date(message.timestamp).toLocaleTimeString()}
                </div>
            </div>
        </div>
    );
}

export function CopilotStreamBubble({ content }: { content: string }) {
    const { t } = useTranslation();
    return (
        <div className="flex justify-start px-3 py-1">
            <div className="max-w-[90%] rounded-lg px-3 py-2 text-[13px] leading-relaxed bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-primary)]">
                <div className="flex items-center gap-1.5 mb-1">
                    <Bot className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                    <span className="text-[11px] font-medium text-sky-400">{t('copilot.aiLabel', 'Assistant')}</span>
                </div>
                {content ? (
                    <div className="break-words max-w-full overflow-hidden">
                        <ReactMarkdown remarkPlugins={[remarkGfm]} components={CompactMarkdown}>
                            {content}
                        </ReactMarkdown>
                    </div>
                ) : (
                    <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" strokeWidth={1.5} />
                        <span className="text-xs">{t('copilot.thinking', 'Thinking...')}</span>
                    </div>
                )}
            </div>
        </div>
    );
}
