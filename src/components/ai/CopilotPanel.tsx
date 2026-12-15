import { useState, useRef, useEffect, useCallback } from 'react';
import {
    X,
    Send,
    Trash2,
    Loader2,
    Maximize2,
    History,
    Activity,
    Server,
    Terminal,
    Calendar,
    Puzzle,
    Sliders,
    Globe,
    Archive,
    FileText,
    Bot,
    Wrench,
    Cpu,
    MessageSquare,
    Plug,
    Folder,
    Shield,
    Network,
    Settings,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useCrashNotificationStore } from '../../stores/crashNotificationStore';
import { cn } from '../../utils/helpers';
import { useCopilotStore } from '../../stores/copilotStore';
import {
    type AiMessage,
    sendAiMessage,
    generateMessageId,
    TOOL_REGISTRY,
    executeToolCall,
    sanitizeAiModel,
} from '../../utils/aiAgent';
import { getPageConfig, buildCopilotSystemPrompt, type CopilotIconName } from './contexts/pageContexts';
import { buildLiveContext } from './contexts/useCopilotContext';
import { CopilotMessage, CopilotStreamBubble } from './CopilotMessage';
import CopilotSuggestions from './CopilotSuggestions';

function CopilotContextIcon({ name, className }: { name: CopilotIconName; className?: string }) {
    const props = { className: cn('w-4 h-4', className), strokeWidth: 1.5 };
    switch (name) {
        case 'activity': return <Activity {...props} />;
        case 'server': return <Server {...props} />;
        case 'terminal': return <Terminal {...props} />;
        case 'calendar': return <Calendar {...props} />;
        case 'puzzle': return <Puzzle {...props} />;
        case 'sliders': return <Sliders {...props} />;
        case 'globe': return <Globe {...props} />;
        case 'archive': return <Archive {...props} />;
        case 'file-text': return <FileText {...props} />;
        case 'wrench': return <Wrench {...props} />;
        case 'cpu': return <Cpu {...props} />;
        case 'message-square': return <MessageSquare {...props} />;
        case 'plug': return <Plug {...props} />;
        case 'folder': return <Folder {...props} />;
        case 'shield': return <Shield {...props} />;
        case 'network': return <Network {...props} />;
        case 'settings': return <Settings {...props} />;
        default: return <Bot {...props} />;
    }
}

export default function CopilotPanel() {
    const navigate = useNavigate();
    const { t } = useTranslation();
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const [input, setInput] = useState('');

    const {
        isOpen,
        close,
        messages,
        isStreaming,
        streamingContent,
        currentRoute,
        addMessage,
        clearMessages,
        setStreaming,
        setStreamingContent,
        loadHistory,
    } = useCopilotStore();

    const pageConfig = getPageConfig(currentRoute);
    const pageName = t(`copilot.pages.${pageConfig.id}.name`, pageConfig.name);
    const pageSuggestions = pageConfig.suggestions.map((s, i) => t(`copilot.pages.${pageConfig.id}.suggestions.s${i}`, s));

    useEffect(() => {
        loadHistory();
    }, [loadHistory]);

    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages, streamingContent]);

    useEffect(() => {
        if (isOpen) {
            setTimeout(() => inputRef.current?.focus(), 200);
        }
    }, [isOpen]);

    const handleSend = useCallback(async (overrideText?: string) => {
        const trimmed = (overrideText || input).trim();
        if (!trimmed || isStreaming) return;

        const userMsg: AiMessage = {
            id: generateMessageId(),
            role: 'user',
            content: trimmed,
            timestamp: Date.now(),
        };
        addMessage(userMsg);
        if (!overrideText) setInput('');

        const liveContext = buildLiveContext(currentRoute);
        const systemPrompt = buildCopilotSystemPrompt(pageConfig, liveContext);

        const apiMessages = [
            { role: 'system', content: systemPrompt },
            ...useCopilotStore.getState().messages
                .filter(m => m.role === 'user' || m.role === 'assistant')
                .slice(-10)
                .map(m => ({ role: m.role, content: m.content })),
        ];

        setStreaming(true);
        setStreamingContent('');

        try {
            const model = sanitizeAiModel(localStorage.getItem('ai_model'));
            const response = await sendAiMessage(apiMessages, model);

            if (response.tool_calls && response.tool_calls.length > 0) {
                const tc = response.tool_calls[0];
                const tool = TOOL_REGISTRY[tc.name];

                if (response.content) {
                    addMessage({
                        id: generateMessageId(),
                        role: 'assistant',
                        content: response.content,
                        toolCalls: response.tool_calls,
                        timestamp: Date.now(),
                    });
                }

                if (tool?.requiresConfirmation) {
                    addMessage({
                        id: generateMessageId(),
                        role: 'assistant',
                        content: t('copilot.requiresConfirmation', { defaultValue: '**{{tool}}** requires confirmation. Use the full AI Assistant for actions needing approval.\n\n[Open AI Assistant](/tools/ai)', tool: tool.label, interpolation: { escapeValue: false } }),
                        timestamp: Date.now(),
                    });
                } else {
                    const result = await executeToolCall(tc);
                    const followUpMessages = [
                        ...apiMessages,
                        { role: 'assistant', content: `Executing ${tool?.label || tc.name}.` },
                        { role: 'user', content: `Tool "${tc.name}" returned:\n\`\`\`json\n${result.result}\n\`\`\`\n\nProvide a brief summary (2-3 sentences max).` },
                    ];

                    try {
                        const followUp = await sendAiMessage(followUpMessages, model);
                        addMessage({
                            id: generateMessageId(),
                            role: 'assistant',
                            content: followUp.content || (result.success ? t('copilot.toolDone', 'Done.') : t('copilot.toolFailed', 'Failed.')),
                            timestamp: Date.now(),
                        });
                    } catch {
                        addMessage({
                            id: generateMessageId(),
                            role: 'assistant',
                            content: result.success
                                ? t('copilot.toolCompleted', { defaultValue: '**{{tool}}** completed.', tool: tool?.label, interpolation: { escapeValue: false } })
                                : t('copilot.toolFailedNamed', { defaultValue: '**{{tool}}** failed.', tool: tool?.label, interpolation: { escapeValue: false } }),
                            timestamp: Date.now(),
                        });
                    }
                }
            } else {
                addMessage({
                    id: generateMessageId(),
                    role: 'assistant',
                    content: response.content || t('copilot.noResponse', 'No response.'),
                    timestamp: Date.now(),
                });
            }
        } catch (err) {
            const errorMsg = err instanceof Error ? err.message : String(err);
            addMessage({
                id: generateMessageId(),
                role: 'assistant',
                content: errorMsg,
                timestamp: Date.now(),
            });
        } finally {
            setStreaming(false);
            setStreamingContent('');
        }
    }, [input, isStreaming, currentRoute, pageConfig, addMessage, setStreaming, setStreamingContent, t]);

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    };

    const handleSuggestionClick = (suggestion: string) => {
        handleSend(suggestion);
    };

    if (!isOpen) return null;

    return (
        <div className="copilot-panel fixed top-24 right-6 z-[89] w-[348px] h-[520px] flex flex-col rounded-xl bg-[var(--surface)] border border-[var(--border-hover)] shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)] bg-[var(--bg-deep)]">
                <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center text-sky-400 shrink-0">
                        <CopilotContextIcon name={pageConfig.icon} />
                    </div>
                    <div className="min-w-0">
                        <h3 className="text-xs font-semibold text-[var(--text-primary)] truncate">{pageName}</h3>
                        <p className="text-[11px] text-[var(--text-muted)] truncate">{t('copilot.subtitle', 'Infinity AI - Context-aware')}</p>
                    </div>
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                    <button
                        type="button"
                        onClick={() => useCrashNotificationStore.getState().setArchiveOpen(true)}
                        className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-sky-400 hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                        title={t('copilot.viewCrashArchive', 'View crash archive')}
                        aria-label={t('copilot.viewCrashArchive', 'View crash archive')}
                    >
                        <History className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                    <button
                        type="button"
                        onClick={() => navigate('/tools/ai')}
                        className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                        title={t('copilot.openFull', 'Open full AI Assistant')}
                        aria-label={t('copilot.openFull', 'Open full AI Assistant')}
                    >
                        <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                    <button
                        type="button"
                        onClick={clearMessages}
                        className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                        title={t('copilot.clearChat', 'Clear chat')}
                        aria-label={t('copilot.clearChat', 'Clear chat')}
                    >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                    <button
                        type="button"
                        onClick={close}
                        className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                        title={t('common.close', 'Close')}
                        aria-label={t('copilot.closeCopilot', 'Close copilot')}
                    >
                        <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                </div>
            </div>

            {/* Suggestions */}
            {messages.length === 0 && (
                <CopilotSuggestions
                    suggestions={pageSuggestions}
                    onSelect={handleSuggestionClick}
                    disabled={isStreaming}
                />
            )}

            {/* Messages */}
            <div className="flex-1 overflow-y-auto py-2 space-y-0.5 custom-scrollbar">
                {messages.length === 0 && !isStreaming && (
                    <div className="flex flex-col items-center justify-center h-full text-center px-6">
                        <div className="w-10 h-10 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] flex items-center justify-center text-sky-400 mb-3">
                            <CopilotContextIcon name={pageConfig.icon} className="w-5 h-5" />
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] max-w-[220px]">
                            {t('copilot.emptyHint', 'Ask about this page or select a suggestion above.')}
                        </p>
                    </div>
                )}

                {messages.map((msg) => (
                    <CopilotMessage key={msg.id} message={msg} />
                ))}

                {isStreaming && <CopilotStreamBubble content={streamingContent} />}

                <div ref={messagesEndRef} />
            </div>

            {/* Input */}
            <div className="border-t border-[var(--border)] p-2.5 bg-[var(--bg-deep)]">
                <div className="flex items-end gap-2">
                    <textarea
                        ref={inputRef}
                        value={input}
                        onChange={(e) => setInput(e.target.value)}
                        onKeyDown={handleKeyDown}
                        placeholder={t('copilot.placeholder', { defaultValue: 'Ask {{name}}...', name: pageName })}
                        rows={1}
                        className="flex-1 bg-[var(--surface)] border border-[var(--border)] rounded-lg px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] resize-none focus:outline-none focus:border-sky-500/60 transition-colors"
                        style={{ minHeight: '36px', maxHeight: '72px' }}
                        disabled={isStreaming}
                    />
                    <button
                        type="button"
                        onClick={() => handleSend()}
                        disabled={!input.trim() || isStreaming}
                        className={cn(
                            'p-2 rounded-lg transition-colors flex-shrink-0 cursor-pointer',
                            input.trim() && !isStreaming
                                ? 'bg-sky-500 text-slate-950 hover:bg-sky-400'
                                : 'bg-[var(--surface)] border border-[var(--border)] text-[var(--text-muted)] cursor-not-allowed'
                        )}
                        aria-label={t('copilot.send', 'Send message')}
                    >
                        {isStreaming ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} /> : <Send className="w-4 h-4" strokeWidth={1.5} />}
                    </button>
                </div>
                <p className="text-[11px] text-[var(--text-muted)] mt-1.5 text-center">
                    {t('copilot.enterHint', 'Enter to send - Shift+Enter for newline')}
                </p>
            </div>
        </div>
    );
}
