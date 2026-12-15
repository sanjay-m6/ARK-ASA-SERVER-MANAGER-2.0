import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from '../../utils/helpers';
import { useTranslation } from 'react-i18next';
import { 
    BookOpen, 
    ChevronRight, 
    Hash, 
    Copy, 
    Check, 
    Info, 
    AlertTriangle, 
    Lightbulb, 
    Clock, 
    FileText,
    ExternalLink
} from 'lucide-react';

interface HelpDocumentationProps {
    content: string;
    className?: string;
    title?: string;
    category?: string;
}

export default function HelpDocumentation({ content, className, title, category }: HelpDocumentationProps) {
    const { t } = useTranslation();
    const [copiedContent, setCopiedContent] = useState(false);

    // Estimate read time (~200 wpm)
    const wordCount = content.split(/\s+/).filter(Boolean).length;
    const readTimeMins = Math.max(1, Math.ceil(wordCount / 200));

    const handleCopyAll = () => {
        navigator.clipboard.writeText(content);
        setCopiedContent(true);
        setTimeout(() => setCopiedContent(false), 2000);
    };

    return (
        <div className={cn("flex flex-col h-full bg-[var(--surface)] rounded-2xl border border-[var(--border)] overflow-hidden shadow-xl", className)}>
            {/* Top Article Header Bar */}
            <div className="px-6 py-5 border-b border-[var(--border)] bg-[var(--bg-deep)] flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                    <div className="p-3 rounded-xl bg-sky-500/10 text-sky-400 border border-sky-500/25">
                        <BookOpen className="w-5 h-5" strokeWidth={1.5} />
                    </div>
                    <div>
                        <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)] mb-0.5">
                            <span>{t('helpDoc.documentation', 'Documentation')}</span>
                            <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                            <span className="text-sky-400 font-semibold">{category || t('sidebar.wiki', 'Knowledge Base')}</span>
                        </div>
                        <h2 className="text-xl font-semibold text-[var(--text-primary)] tracking-tight">{title || t('helpDoc.guide', 'Guide')}</h2>
                    </div>
                </div>

                {/* Article Info & Quick Actions */}
                <div className="flex items-center gap-2.5 self-start md:self-auto text-xs text-[var(--text-secondary)]">
                    <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-primary)] border border-[var(--border)] tabular-nums">
                        <Clock className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
                        <span>{t('helpDoc.readTime', { defaultValue: '{{count}} min read', count: readTimeMins })}</span>
                    </div>

                    <button
                        onClick={handleCopyAll}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                        title={t('helpDoc.copyMarkdown', 'Copy article markdown')}
                    >
                        {copiedContent ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />}
                        <span>{copiedContent ? t('helpDoc.copied', 'Copied') : t('common.copy', 'Copy')}</span>
                    </button>
                </div>
            </div>

            {/* Markdown Body Viewer */}
            <div className="flex-1 overflow-y-auto p-6 md:p-8 theme-scrollbar">
                <div className="max-w-4xl mx-auto">
                    <ReactMarkdown 
                        remarkPlugins={[remarkGfm]}
                        components={{
                            h1: ({ node, ...props }) => (
                                <div className="border-b border-[var(--border)] pb-3.5 mb-6 mt-2">
                                    <h1 className="text-2xl font-semibold text-[var(--text-primary)] tracking-tight flex items-center gap-3" {...props}>
                                        {props.children}
                                    </h1>
                                </div>
                            ),
                            h2: ({ node, ...props }) => {
                                const id = String(props.children || '').toLowerCase().replace(/\s+/g, '-').replace(/[^\w-]/g, '');
                                return (
                                    <h2 id={id} {...props} className="group flex items-center gap-2.5 text-lg font-semibold text-[var(--text-primary)] mt-8 mb-4 border-l-4 border-sky-500 pl-3">
                                        <span>{props.children}</span>
                                        <Hash className="w-4 h-4 text-[var(--text-muted)] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer" />
                                    </h2>
                                );
                            },
                            h3: ({ node, ...props }) => (
                                <h3 className="text-base font-semibold text-sky-400 mt-6 mb-3 flex items-center gap-2" {...props}>
                                    <span className="w-1.5 h-1.5 rounded-full bg-sky-400" />
                                    {props.children}
                                </h3>
                            ),
                            p: ({ node, ...props }) => (
                                <p className="text-[var(--text-secondary)] text-sm leading-relaxed mb-4 font-normal" {...props} />
                            ),
                            strong: ({ node, ...props }) => (
                                <strong className="text-[var(--text-primary)] font-semibold" {...props} />
                            ),
                            ul: ({ node, ...props }) => (
                                <ul className="space-y-2 mb-6 ml-1" {...props} />
                            ),
                            ol: ({ node, ...props }) => (
                                <ol className="space-y-2 mb-6 ml-1 list-decimal list-inside text-[var(--text-secondary)] text-sm" {...props} />
                            ),
                            li: ({ node, ...props }) => (
                                <li className="flex items-start gap-2.5 text-sm text-[var(--text-secondary)] leading-relaxed" {...props}>
                                    <span className="w-1.5 h-1.5 rounded-full bg-sky-400/70 mt-2 flex-shrink-0" />
                                    <span className="flex-1">{props.children}</span>
                                </li>
                            ),
                            blockquote: ({ node, ...props }) => {
                                const childrenText = String(props.children || '');
                                const isWarning = childrenText.toLowerCase().includes('warning') || childrenText.toLowerCase().includes('caution');
                                const isTip = childrenText.toLowerCase().includes('tip') || childrenText.toLowerCase().includes('note');
                                
                                return (
                                    <div className={cn(
                                        "my-5 p-4 rounded-xl border flex items-start gap-3 text-sm leading-relaxed",
                                        isWarning 
                                            ? "bg-amber-500/10 border-amber-500/25 text-amber-200" 
                                            : isTip
                                            ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-200"
                                            : "bg-sky-500/10 border-sky-500/25 text-sky-200"
                                    )}>
                                        {isWarning ? (
                                            <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                                        ) : isTip ? (
                                            <Lightbulb className="w-4 h-4 text-emerald-400 flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                                        ) : (
                                            <Info className="w-4 h-4 text-sky-400 flex-shrink-0 mt-0.5" strokeWidth={1.5} />
                                        )}
                                        <div className="flex-1">{props.children}</div>
                                    </div>
                                );
                            },
                            code: ({ node, className, children, ...props }) => {
                                const match = /language-(\w+)/.exec(className || '');
                                const isInline = !match && !String(children).includes('\n');
                                
                                if (isInline) {
                                    return (
                                        <code className="text-sky-300 bg-sky-500/10 border border-sky-500/25 px-1.5 py-0.5 rounded text-xs font-mono" {...props}>
                                            {children}
                                        </code>
                                    );
                                }

                                const codeString = String(children).replace(/\n$/, '');
                                return <CodeBlock code={codeString} lang={match ? match[1] : 'text'} />;
                            },
                            table: ({ node, ...props }) => (
                                <div className="my-6 overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--bg-deep)]">
                                    <table className="w-full text-left border-collapse text-xs" {...props} />
                                </div>
                            ),
                            th: ({ node, ...props }) => (
                                <th className="px-4 py-2.5 bg-[var(--surface-hover)] text-sky-400 font-semibold border-b border-[var(--border)]" {...props} />
                            ),
                            td: ({ node, ...props }) => (
                                <td className="px-4 py-2.5 text-[var(--text-secondary)] border-b border-[var(--border)] leading-relaxed" {...props} />
                            ),
                            a: ({ node, ...props }) => (
                                <a className="text-sky-400 hover:text-sky-300 underline underline-offset-4 inline-flex items-center gap-1 transition-colors" target="_blank" rel="noopener noreferrer" {...props}>
                                    <span>{props.children}</span>
                                    <ExternalLink className="w-3 h-3" />
                                </a>
                            )
                        }}
                    >
                        {content}
                    </ReactMarkdown>
                </div>
            </div>

            {/* Footer Bar */}
            <div className="px-6 py-3 border-t border-[var(--border)] bg-[var(--bg-deep)] flex flex-wrap justify-between items-center text-xs text-[var(--text-muted)] font-mono gap-2">
                <div className="flex items-center gap-2">
                    <FileText className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>{t('helpDoc.footer', 'ARK Server Manager Documentation')}</span>
                </div>
                <div className="flex items-center gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                    <span>{t('helpDoc.offlineDocs', 'Local Offline Docs • Synchronized')}</span>
                </div>
            </div>
        </div>
    );
}

// Inner Code Block component with Copy button & language tag
function CodeBlock({ code, lang }: { code: string; lang: string }) {
    const { t } = useTranslation();
    const [copied, setCopied] = useState(false);

    const handleCopy = () => {
        navigator.clipboard.writeText(code);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    return (
        <div className="my-5 rounded-xl border border-[var(--border)] bg-[#0f0f10] overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2 bg-[var(--surface)] border-b border-[var(--border)] text-xs font-mono text-[var(--text-secondary)]">
                <span className="font-semibold text-sky-400">{lang}</span>
                <button
                    onClick={handleCopy}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors text-xs font-medium cursor-pointer"
                >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />}
                    <span>{copied ? t('helpDoc.copied', 'Copied') : t('common.copy', 'Copy')}</span>
                </button>
            </div>
            <pre className="p-4 overflow-x-auto text-xs font-mono leading-relaxed text-[var(--text-primary)] select-text">
                <code>{code}</code>
            </pre>
        </div>
    );
}
