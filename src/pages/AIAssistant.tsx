import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Bot, Send, Trash2, Loader2, CheckCircle, XCircle, AlertTriangle, ChevronDown, Wrench, Zap, Server, Shield, Rocket, Radio, FileText, Database, Users, Calendar, Search, Save, Navigation, ChevronRight, Brain, Plus, MessageSquare, Pin, PanelLeftClose, PanelLeftOpen, Clock, MemoryStick, Edit3, X, Activity, Lock, Sliders } from 'lucide-react';
import { useTauriEvent } from '../hooks/useTauriEvent';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from '../utils/helpers';
import { getEngineTheme } from '../utils/gameTheme';
import { useAiStore } from '../stores/aiStore';
import {
    type AiMessage,
    type AiToolCall,
    AI_MODELS,
    TOOL_REGISTRY,
    MAX_TOOL_TURNS,
    buildSystemPrompt,
    sendAiMessage,
    executeToolCall,
    generateMessageId,
} from '../utils/aiAgent';
import { getAllMacros, type AiMacro } from '../utils/aiMacros';
import { type ChatSession, formatSessionTime } from '../utils/aiChatSessions';
import { loadMemory } from '../utils/aiMemory';

// ── Tool Execution Step Config ─────────────────────────────────────────

interface ExecutionStep {
    label: string;
    icon: React.ReactNode;
    status: 'pending' | 'active' | 'done' | 'error';
}

const TOOL_STEPS: Record<string, string[]> = {
    install_server: ['Validating parameters', 'Creating directory', 'Registering server', 'Configuring ports', 'Finalizing setup'],
    start_server: ['Pre-flight checks', 'Launching process', 'Verifying startup'],
    stop_server: ['Sending shutdown signal', 'Saving world data', 'Terminating process'],
    restart_server: ['Stopping server', 'Waiting for cleanup', 'Restarting process'],
    update_server: ['Checking SteamCMD', 'Downloading update', 'Applying patches', 'Verifying files'],
    create_backup: ['Locating save files', 'Compressing data', 'Writing backup'],
    rcon_command: ['Connecting RCON', 'Sending command', 'Awaiting response'],
    broadcast_message: ['Connecting RCON', 'Broadcasting message'],
    read_ini_config: ['Locating file', 'Reading contents'],
    save_ini_config: ['Validating content', 'Merging config', 'Writing file'],
    load_server_config: ['Reading database', 'Parsing INI files', 'Merging values'],
    backup_ini_config: ['Locating config', 'Creating backup copy'],
    list_backups: ['Querying database', 'Sorting results'],
    restore_backup: ['Validating backup', 'Extracting files', 'Applying restore'],
    delete_backup: ['Locating backup', 'Removing files', 'Cleaning database'],
    cleanup_old_backups: ['Listing backups', 'Identifying old', 'Removing files'],
    list_players: ['Connecting RCON', 'Fetching player list'],
    kick_player: ['Connecting RCON', 'Sending kick command'],
    ban_player: ['Connecting RCON', 'Sending ban command'],
    create_scheduled_task: ['Validating schedule', 'Creating task entry'],
    delete_scheduled_task: ['Finding task', 'Removing entry'],
    navigate_to_page: ['Navigating'],
    search_mods: ['Searching catalog', 'Fetching results'],
    get_installed_mods: ['Reading mod list'],
    save_world: ['Connecting RCON', 'Sending SaveWorld', 'Confirming save'],
    analyze_crash_log: ['Scanning logs', 'Analyzing patterns', 'Building report'],
    get_server_status: ['Querying servers'],
    get_system_info: ['Reading system metrics'],
    get_server_logs: ['Fetching log entries'],
    get_scheduled_tasks: ['Loading schedule'],
};

const TOOL_ICONS: Record<string, React.ReactNode> = {
    install_server: <Rocket className="w-5 h-5" />,
    start_server: <Zap className="w-5 h-5" />,
    stop_server: <Shield className="w-5 h-5" />,
    restart_server: <Radio className="w-5 h-5" />,
    update_server: <Server className="w-5 h-5" />,
    create_backup: <Database className="w-5 h-5" />,
    read_ini_config: <FileText className="w-5 h-5" />,
    save_ini_config: <Save className="w-5 h-5" />,
    load_server_config: <FileText className="w-5 h-5" />,
    backup_ini_config: <Database className="w-5 h-5" />,
    list_backups: <Database className="w-5 h-5" />,
    restore_backup: <Database className="w-5 h-5" />,
    list_players: <Users className="w-5 h-5" />,
    kick_player: <Users className="w-5 h-5" />,
    ban_player: <Shield className="w-5 h-5" />,
    create_scheduled_task: <Calendar className="w-5 h-5" />,
    delete_scheduled_task: <Calendar className="w-5 h-5" />,
    navigate_to_page: <Navigation className="w-5 h-5" />,
    search_mods: <Search className="w-5 h-5" />,
    get_installed_mods: <Search className="w-5 h-5" />,
    save_world: <Save className="w-5 h-5" />,
    analyze_crash_log: <AlertTriangle className="w-5 h-5" />,
};

// ── Live Execution Progress Card ───────────────────────────────────────

interface ExecutingToolState {
    name: string;
    label: string;
    steps: ExecutionStep[];
    currentStep: number;
    startTime: number;
    done: boolean;
    success?: boolean;
}

function ToolProgressCard({ state }: { state: ExecutingToolState }) {
    const { t } = useTranslation();
    const [elapsed, setElapsed] = useState(0);

    useEffect(() => {
        if (state.done) return;
        const interval = setInterval(() => {
            setElapsed(Math.floor((Date.now() - state.startTime) / 1000));
        }, 100);
        return () => clearInterval(interval);
    }, [state.done, state.startTime]);

    const icon = TOOL_ICONS[state.name] || <Wrench className="w-4 h-4" strokeWidth={1.5} />;
    const progress = state.done ? 1 : Math.min(0.95, state.currentStep / Math.max(1, state.steps.length));

    return (
        <div className="mx-4 my-2.5">
            <div className={cn(
                'rounded-xl overflow-hidden border bg-[var(--surface)] transition-colors',
                state.done
                    ? state.success
                        ? 'border-emerald-500/30'
                        : 'border-rose-500/30'
                    : 'border-sky-500/30'
            )}>
                {/* Header */}
                <div className="px-4 py-3.5 flex items-center gap-3">
                    <div className={cn(
                        'w-9 h-9 rounded-lg border flex items-center justify-center shrink-0',
                        state.done
                            ? state.success
                                ? 'bg-emerald-500/12 border-emerald-500/25 text-emerald-600 dark:text-[#4cc38a]'
                                : 'bg-rose-500/12 border-rose-500/25 text-rose-600 dark:text-[#e5484d]'
                            : 'bg-sky-500/12 border-sky-500/25 text-sky-600 dark:text-sky-400'
                    )}>
                        {state.done ? (state.success ? <CheckCircle className="w-4 h-4" strokeWidth={1.5} /> : <XCircle className="w-4 h-4" strokeWidth={1.5} />) : icon}
                    </div>
                    <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                            <h4 className="text-sm font-semibold text-[var(--text-primary)]">{state.label}</h4>
                            {!state.done && (
                                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[6px] bg-sky-500/10 border border-sky-500/25 text-xs font-medium text-sky-600 dark:text-sky-400">
                                    <Loader2 className="w-3 h-3 animate-spin" strokeWidth={1.5} />
                                    <span>{t('aiAssistant.live', 'Live')}</span>
                                </span>
                            )}
                            {state.done && state.success && (
                                <span className="px-2 py-0.5 rounded-[6px] bg-emerald-500/10 border border-emerald-500/25 text-xs font-medium text-emerald-600 dark:text-[#4cc38a]">
                                    {t('aiAssistant.complete', 'Complete')}
                                </span>
                            )}
                            {state.done && !state.success && (
                                <span className="px-2 py-0.5 rounded-[6px] bg-rose-500/10 border border-rose-500/25 text-xs font-medium text-rose-600 dark:text-[#e5484d]">
                                    {t('aiAssistant.failedBadge', 'Failed')}
                                </span>
                            )}
                        </div>
                        <p className="text-xs text-[var(--text-muted)] mt-0.5 font-mono tabular-nums">
                            {t('aiAssistant.elapsed', { seconds: elapsed, defaultValue: `${elapsed}s elapsed` })}
                        </p>
                    </div>
                </div>

                {/* Progress Bar */}
                <div className="px-4 pb-2.5">
                    <div className="w-full h-1 rounded-full bg-[var(--bg-deep)] overflow-hidden">
                        <div
                            className={cn(
                                'h-full w-full origin-left rounded-full transition-transform duration-300',
                                state.done
                                    ? state.success ? 'bg-emerald-500' : 'bg-rose-500'
                                    : 'bg-sky-500'
                            )}
                            style={{ transform: `scaleX(${progress})` }}
                        />
                    </div>
                </div>

                {/* Steps */}
                <div className="px-4 pb-3.5 space-y-1.5">
                    {state.steps.map((step, i) => (
                        <div
                            key={i}
                            className={cn(
                                'flex items-center gap-2 py-0.5 text-xs',
                                step.status === 'pending' && 'opacity-45'
                            )}
                        >
                            {step.status === 'done' && <CheckCircle className="w-3.5 h-3.5 text-emerald-500 shrink-0" strokeWidth={1.5} />}
                            {step.status === 'active' && <Loader2 className="w-3.5 h-3.5 text-sky-500 animate-spin shrink-0" strokeWidth={1.5} />}
                            {step.status === 'error' && <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" strokeWidth={1.5} />}
                            {step.status === 'pending' && <div className="w-3.5 h-3.5 rounded-full border border-[var(--border-hover)] shrink-0" />}
                            <span className={cn(
                                step.status === 'done' && 'text-emerald-600 dark:text-[#4cc38a]',
                                step.status === 'active' && 'text-[var(--text-primary)] font-medium',
                                step.status === 'error' && 'text-rose-600 dark:text-[#e5484d]',
                                step.status === 'pending' && 'text-[var(--text-muted)]'
                            )}>
                                {step.label}
                            </span>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}

// ── Tool Confirmation Banner ───────────────────────────────────────────

function ToolConfirmation({
    toolCall,
    onConfirm,
    onDeny,
}: {
    toolCall: AiToolCall;
    onConfirm: () => void;
    onDeny: () => void;
}) {
    const { t } = useTranslation();
    const tool = TOOL_REGISTRY[toolCall.name];
    let parsedArgs: Record<string, unknown> = {};
    try { parsedArgs = JSON.parse(toolCall.arguments || '{}'); } catch { /* empty */ }
    const icon = TOOL_ICONS[toolCall.name] || <Wrench className="w-4 h-4" strokeWidth={1.5} />;

    return (
        <div className="mx-4 my-2.5">
            <div className="rounded-xl overflow-hidden border border-amber-500/30 bg-[var(--surface)]">
                <div className="px-4 py-3.5 flex items-center gap-3">
                    <div className="w-9 h-9 rounded-lg bg-amber-500/12 border border-amber-500/25 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                        {icon}
                    </div>
                    <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                            <h4 className="text-sm font-semibold text-[var(--text-primary)]">
                                {t(`aiAssistant.tools.${toolCall.name}`, tool?.label || toolCall.name)}
                            </h4>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-amber-500/10 border border-amber-500/25 text-xs font-medium text-amber-600 dark:text-amber-400">
                                <AlertTriangle className="w-3 h-3" strokeWidth={1.5} />
                                <span>{t('aiAssistant.confirmBadge', 'Confirm')}</span>
                            </span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                            {t('aiAssistant.requiresApproval', 'This action requires your approval to execute')}
                        </p>
                    </div>
                </div>

                {/* Parameters */}
                {Object.keys(parsedArgs).length > 0 && (
                    <div className="px-4 pb-3">
                        <div className="rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] p-3 space-y-1">
                            {Object.entries(parsedArgs).map(([k, v]) => (
                                <div key={k} className="flex items-center justify-between text-xs gap-4">
                                    <span className="text-[var(--text-muted)] font-mono">{k}</span>
                                    <span className="text-amber-600 dark:text-amber-400 font-mono truncate">{String(v)}</span>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Action Buttons */}
                <div className="px-4 pb-3.5 flex gap-2">
                    <button
                        onClick={onConfirm}
                        className="flex-1 flex items-center justify-center gap-2 h-9 px-4 text-xs font-medium rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-[#4cc38a] hover:bg-emerald-500/20 border border-emerald-500/25 transition-colors cursor-pointer"
                    >
                        <Zap className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>{t('aiAssistant.approveExecute', 'Approve & Execute')}</span>
                    </button>
                    <button
                        onClick={onDeny}
                        className="h-9 px-4 text-xs font-medium rounded-lg bg-[var(--bg-deep)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] border border-[var(--border)] transition-colors cursor-pointer"
                    >
                        {t('aiAssistant.deny', 'Deny')}
                    </button>
                </div>
            </div>
        </div>
    );
}

// ── Tool Result Display ────────────────────────────────────────────────

function ToolResultBadge({ success, name }: { success: boolean; name: string }) {
    const { t } = useTranslation();
    const tool = TOOL_REGISTRY[name];
    return (
        <div className={cn(
            'inline-flex items-center gap-2 px-3 py-1 rounded-lg text-xs font-medium border',
            success
                ? 'bg-emerald-500/10 text-emerald-600 dark:text-[#4cc38a] border-emerald-500/25'
                : 'bg-rose-500/10 text-rose-600 dark:text-[#e5484d] border-rose-500/25'
        )}>
            {success ? <CheckCircle className="w-3.5 h-3.5" strokeWidth={1.5} /> : <XCircle className="w-3.5 h-3.5" strokeWidth={1.5} />}
            <Wrench className="w-3 h-3" strokeWidth={1.5} />
            <span>{t(`aiAssistant.tools.${name}`, tool?.label || name)}</span>
            {success && <span className="opacity-60">•</span>}
            {success && <span className="opacity-80">{t('aiAssistant.executed', 'executed')}</span>}
        </div>
    );
}

// ── Markdown Components ────────────────────────────────────────────────

const MarkdownComponents: import('react-markdown').Components = {
    p: ({ children }) => <p className="mb-2 last:mb-0 leading-relaxed">{children}</p>,
    ul: ({ children }) => <ul className="list-disc pl-5 mb-3 space-y-1">{children}</ul>,
    ol: ({ children }) => <ol className="list-decimal pl-5 mb-3 space-y-1">{children}</ol>,
    li: ({ children }) => <li className="marker:text-sky-500/60">{children}</li>,
    a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer" className="text-sky-600 dark:text-sky-400 hover:underline underline-offset-2">{children}</a>,
    strong: ({ children }) => <strong className="font-semibold text-[var(--text-primary)]">{children}</strong>,
    code: (props: any) => {
        const { className, children } = props;
        const match = /language-(\w+)/.exec(className || '');
        if (!match) {
            return <code className="bg-[var(--bg-deep)] text-sky-600 dark:text-sky-300 px-1.5 py-0.5 rounded text-xs font-mono border border-[var(--border)]">{children}</code>;
        }
        return (
            <div className="my-3 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-deep)]">
                <div className="bg-[var(--surface)] px-3.5 py-1.5 border-b border-[var(--border)] text-xs text-[var(--text-muted)] font-mono flex items-center">
                    {match[1]}
                </div>
                <div className="overflow-x-auto p-3.5 text-xs font-mono text-[var(--text-primary)]">
                    <pre><code>{children}</code></pre>
                </div>
            </div>
        );
    },
    table: ({ children }) => (
        <div className="my-4 overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--bg-deep)]">
            <table className="w-full text-left text-sm whitespace-nowrap">{children}</table>
        </div>
    ),
    thead: ({ children }) => <thead className="bg-[var(--surface)] text-[var(--text-primary)] font-semibold">{children}</thead>,
    tbody: ({ children }) => <tbody className="divide-y divide-[var(--border)]">{children}</tbody>,
    tr: ({ children }) => <tr className="hover:bg-[var(--surface-hover)] transition-colors">{children}</tr>,
    th: ({ children }) => <th className="px-4 py-2.5 border-b border-[var(--border)]">{children}</th>,
    td: ({ children }) => <td className="px-4 py-2.5">{children}</td>,
    blockquote: ({ children }) => <blockquote className="border-l-2 border-sky-500/50 pl-4 py-1 my-3 text-[var(--text-secondary)] italic bg-sky-500/5 rounded-r-lg">{children}</blockquote>,
    h1: ({ children }) => React.createElement('h1', { className: 'text-lg font-semibold text-[var(--text-primary)] mb-2.5 mt-4' }, children),
    h2: ({ children }) => <h2 className="text-base font-semibold text-[var(--text-primary)] mb-2 mt-4">{children}</h2>,
    h3: ({ children }) => <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-1.5 mt-3">{children}</h3>,
};

// ── Chat Message Bubble ────────────────────────────────────────────────

function MessageBubble({ message }: { message: AiMessage }) {
    const isUser = message.role === 'user';
    const isTool = message.role === 'tool';

    if (isTool) {
        let parsed: { success?: boolean; toolName?: string } = {};
        try { parsed = JSON.parse(message.content); } catch { /* empty */ }
        return (
            <div className="flex justify-start px-5 py-1">
                <ToolResultBadge success={parsed.success !== false} name={parsed.toolName || 'unknown'} />
            </div>
        );
    }

    return (
        <div className={cn('flex px-5 py-2', isUser ? 'justify-end' : 'justify-start')}>
            <div className={cn(
                'max-w-[75%] rounded-xl px-4 py-3 text-sm leading-relaxed border',
                isUser
                    ? 'bg-sky-500/12 border-sky-500/30 text-[var(--text-primary)]'
                    : 'bg-[var(--bg-deep)] border-[var(--border)] text-[var(--text-primary)]'
            )}>
                {!isUser && (
                    <div className="flex items-center gap-1.5 mb-1.5">
                        <Bot className="w-3.5 h-3.5 text-sky-500" strokeWidth={1.5} />
                        <span className="text-xs font-medium text-sky-600 dark:text-sky-400">Infinity AI</span>
                    </div>
                )}
                {isUser ? (
                    <div className="whitespace-pre-wrap break-words">{message.content}</div>
                ) : (
                    <div className="break-words max-w-full overflow-hidden">
                        <ReactMarkdown remarkPlugins={[remarkGfm]} components={MarkdownComponents}>
                            {message.content}
                        </ReactMarkdown>
                    </div>
                )}
                <div className={cn(
                    'text-[11px] mt-1.5 font-mono tabular-nums text-[var(--text-muted)]',
                    isUser && 'text-right'
                )}>
                    {new Date(message.timestamp).toLocaleTimeString()}
                </div>
            </div>
        </div>
    );
}

// ── Thinking Indicator (Reasoning Phase) ───────────────────────────────

const THINKING_PHRASES = [
    'Analyzing request...',
    'Reasoning through options...',
    'Processing context...',
    'Evaluating approach...',
    'Formulating response...',
    'Cross-referencing data...',
    'Building analysis...',
    'Synthesizing information...',
];

function ThinkingBubble() {
    const { t } = useTranslation();
    const [phraseIndex, setPhraseIndex] = useState(0);

    useEffect(() => {
        const phraseTimer = setInterval(() => {
            setPhraseIndex(i => (i + 1) % THINKING_PHRASES.length);
        }, 2400);
        return () => clearInterval(phraseTimer);
    }, []);

    return (
        <div className="flex justify-start px-5 py-2">
            <div className="max-w-[75%] rounded-xl px-4 py-3 text-sm bg-[var(--bg-deep)] border border-[var(--border)]">
                <div className="flex items-center gap-1.5 mb-2">
                    <Bot className="w-3.5 h-3.5 text-sky-500" strokeWidth={1.5} />
                    <span className="text-xs font-medium text-sky-600 dark:text-sky-400">Infinity AI</span>
                </div>

                <div className="flex items-center gap-2.5">
                    <Brain className="w-4 h-4 text-sky-500 shrink-0" strokeWidth={1.5} />
                    <span className="text-xs text-[var(--text-secondary)] font-medium">
                        {t(`aiAssistant.thinking.${phraseIndex}`, THINKING_PHRASES[phraseIndex])}
                    </span>
                    <Loader2 className="w-3.5 h-3.5 text-sky-500 animate-spin shrink-0" strokeWidth={1.5} />
                </div>
            </div>
        </div>
    );
}

// ── Typewriter Bubble (Word-by-word reveal) ──────────────────────────────

function TypewriterBubble({ content, isComplete }: { content: string; isComplete: boolean }) {
    const { t } = useTranslation();
    return (
        <div className="flex justify-start px-5 py-2">
            <div className="max-w-[75%] rounded-xl px-4 py-3 text-sm leading-relaxed bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-primary)]">
                <div className="flex items-center gap-1.5 mb-1.5">
                    <Bot className="w-3.5 h-3.5 text-sky-500" strokeWidth={1.5} />
                    <span className="text-xs font-medium text-sky-600 dark:text-sky-400">Infinity AI</span>
                    {!isComplete && (
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-sky-500/10 border border-sky-500/20 text-[11px] font-medium text-sky-600 dark:text-sky-400">
                            {t('aiAssistant.typing', 'Typing')}
                        </span>
                    )}
                </div>
                <div className="break-words max-w-full overflow-hidden">
                    <ReactMarkdown remarkPlugins={[remarkGfm]} components={MarkdownComponents}>
                        {content}
                    </ReactMarkdown>
                    {!isComplete && (
                        <span className="inline-block w-0.5 h-4 bg-sky-500 ml-0.5 align-middle" />
                    )}
                </div>
            </div>
        </div>
    );
}

function MacroIcon({ macroId }: { macroId: string }) {
    switch (macroId) {
        case 'health_report':
            return <Activity className="w-3.5 h-3.5" strokeWidth={1.5} />;
        case 'morning_routine':
            return <Clock className="w-3.5 h-3.5" strokeWidth={1.5} />;
        case 'lockdown':
            return <Lock className="w-3.5 h-3.5" strokeWidth={1.5} />;
        case 'event_mode':
            return <Sliders className="w-3.5 h-3.5" strokeWidth={1.5} />;
        case 'cleanup':
            return <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />;
        case 'crash_investigation':
            return <Search className="w-3.5 h-3.5" strokeWidth={1.5} />;
        default:
            return <Zap className="w-3.5 h-3.5" strokeWidth={1.5} />;
    }
}

// ── Main Page ──────────────────────────────────────────────────────────

export default function AIAssistant() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const [input, setInput] = useState('');
    const [modelOpen, setModelOpen] = useState(false);
    const [executingTool, setExecutingTool] = useState<ExecutingToolState | null>(null);
    const [agentTurnCount, setAgentTurnCount] = useState(0);
    const [showMacros, setShowMacros] = useState(false);
    const macros = getAllMacros();

    // Typewriter state
    const [isThinking, setIsThinking] = useState(false);
    const [typewriterText, setTypewriterText] = useState('');
    const [typewriterFullText, setTypewriterFullText] = useState('');
    const [isTyping, setIsTyping] = useState(false);
    const typewriterRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Sidebar + session state
    const [renamingId, setRenamingId] = useState<string | null>(null);
    const [renameValue, setRenameValue] = useState('');
    const memory = loadMemory();
    const memoryCount = memory.facts.length + Object.keys(memory.preferences).length;

    const {
        messages,
        isStreaming,
        streamingContent,
        pendingToolCall,
        model,
        sessions,
        activeSessionId,
        sidebarOpen,
        addMessage,
        clearMessages,
        setStreaming,
        setStreamingContent,
        appendStreamingContent,
        setPendingToolCall,
        setModel,
        loadHistory,
        createNewChat,
        switchSession,
        deleteChat,
        renameChat,
        pinChat,
        toggleSidebar,

    } = useAiStore();

    // Simulate step-by-step progress for tool execution
    const animateToolExecution = useCallback((toolName: string, toolLabel: string): Promise<void> => {
        const stepKey = TOOL_STEPS[toolName] ? toolName : 'default';
        const stepLabels = TOOL_STEPS[toolName] || ['Processing', 'Executing', 'Completing'];
        const steps: ExecutionStep[] = stepLabels.map((label, i) => ({
            label: t(`aiAssistant.steps.${stepKey}.${i}`, label),
            icon: null,
            status: 'pending' as const,
        }));

        const state: ExecutingToolState = {
            name: toolName,
            label: toolLabel,
            steps,
            currentStep: 0,
            startTime: Date.now(),
            done: false,
        };

        setExecutingTool({ ...state });

        return new Promise(resolve => {
            let step = 0;
            const advance = () => {
                if (step < steps.length) {
                    const updated = { ...state };
                    updated.steps = steps.map((s, i) => ({
                        ...s,
                        status: i < step ? 'done' : i === step ? 'active' : 'pending',
                    }));
                    updated.currentStep = step;
                    setExecutingTool({ ...updated });
                    step++;
                    // Variable timing for realistic feel
                    const delay = 400 + Math.random() * 600;
                    setTimeout(advance, delay);
                } else {
                    resolve();
                }
            };
            // Start first step after a brief delay
            setTimeout(advance, 200);
        });
    }, []);

    // Load history on mount
    useEffect(() => {
        loadHistory();
    }, [loadHistory]);

    // Auto-scroll to bottom
    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages, streamingContent, pendingToolCall, typewriterText, isThinking]);

    // Typewriter word-by-word reveal effect
    useEffect(() => {
        if (!typewriterFullText || !isTyping) return;

        // Split into tokens: words + whitespace/punctuation groups for smooth reveal
        const tokens = typewriterFullText.match(/\S+\s*/g) || [];
        let currentIndex = 0;
        let revealed = '';

        const tick = () => {
            if (currentIndex < tokens.length) {
                revealed += tokens[currentIndex];
                setTypewriterText(revealed);
                currentIndex++;

                // Variable speed: faster for short words/punct, slower for long words
                const word = tokens[currentIndex - 1] || '';
                const isCodeOrTable = word.includes('|') || word.includes('`') || word.includes('#');
                const delay = isCodeOrTable ? 8 : Math.min(50, Math.max(15, 20 + word.length * 2));
                typewriterRef.current = setTimeout(tick, delay);
            } else {
                // Done typing — commit to messages
                setIsTyping(false);
                setTypewriterText('');
                setTypewriterFullText('');
                addMessage({
                    id: generateMessageId(),
                    role: 'assistant',
                    content: typewriterFullText,
                    timestamp: Date.now(),
                });
            }
        };

        typewriterRef.current = setTimeout(tick, 80);

        return () => {
            if (typewriterRef.current) clearTimeout(typewriterRef.current);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [typewriterFullText, isTyping]);

    // Helper: start typewriter effect with text
    const startTypewriter = useCallback((text: string) => {
        setIsThinking(false);
        setTypewriterText('');
        setTypewriterFullText(text);
        setIsTyping(true);
    }, []);

    // Listen for stream chunks safely
    useTauriEvent<{ content: string; done: boolean }>(
        'ai-stream-chunk',
        useCallback((payload) => {
            if (payload.done) {
                const finalContent = useAiStore.getState().streamingContent;
                if (finalContent) {
                    addMessage({
                        id: generateMessageId(),
                        role: 'assistant',
                        content: finalContent,
                        timestamp: Date.now(),
                    });
                }
                setStreaming(false);
                setStreamingContent('');
            } else {
                appendStreamingContent(payload.content);
            }
        }, [addMessage, setStreaming, setStreamingContent, appendStreamingContent])
    );

    // Safety fallback: Automatically unlock loading state if stuck for > 40 seconds
    useEffect(() => {
        if (!isStreaming && !isThinking) return;

        const safetyTimer = setTimeout(() => {
            console.warn('⚠️ AI streaming/thinking exceeded 40s safety limit. Force-resetting state.');
            setStreaming(false);
            setStreamingContent('');
            setIsThinking(false);
            setExecutingTool(null);
            setAgentTurnCount(0);
        }, 40000);

        return () => clearTimeout(safetyTimer);
    }, [isStreaming, isThinking, streamingContent, setStreaming, setStreamingContent]);

    // Send message handler
    const handleSend = useCallback(async () => {
        const trimmed = input.trim();
        if (!trimmed || isStreaming) return;

        const userMsg: AiMessage = {
            id: generateMessageId(),
            role: 'user',
            content: trimmed,
            timestamp: Date.now(),
        };
        addMessage(userMsg);
        setInput('');

        // Build messages for API (without tool result messages, keep it simple)
        const apiMessages = [
            { role: 'system', content: buildSystemPrompt() },
            ...useAiStore.getState().messages
                .filter(m => m.role === 'user' || m.role === 'assistant')
                .map(m => ({ role: m.role, content: m.content })),
        ];

        setStreaming(true);
        setStreamingContent('');
        setIsThinking(true);

        try {
            // Try non-streaming first (for tool calls)
            const response = await sendAiMessage(apiMessages, model);

            // Handle tool calls
            if (response.tool_calls && response.tool_calls.length > 0) {
                const tc = response.tool_calls[0];
                const tool = TOOL_REGISTRY[tc.name];

                // Add AI's explanation if present (instant for tool calls)
                if (response.content) {
                    setIsThinking(false);
                    addMessage({
                        id: generateMessageId(),
                        role: 'assistant',
                        content: response.content,
                        toolCalls: response.tool_calls,
                        timestamp: Date.now(),
                    });
                }

                if (tool?.requiresConfirmation) {
                    setPendingToolCall({ ...tc, messageId: generateMessageId() });
                    setStreaming(false);
                    setStreamingContent('');
                    setIsThinking(false);
                } else {
                    // Auto-execute safe tools
                    setStreaming(false);
                    setStreamingContent('');
                    setIsThinking(false);
                    await executeAndReport(tc, apiMessages);
                }
            } else {
                // Regular text response → typewriter effect
                setStreaming(false);
                setStreamingContent('');
                startTypewriter(response.content || t('aiAssistant.noResponse', 'No response from AI.'));
            }
        } catch (err) {
            const errorMsg = err instanceof Error ? err.message : String(err);
            setIsThinking(false);
            addMessage({
                id: generateMessageId(),
                role: 'assistant',
                content: `**${t('aiAssistant.errorLabel', 'Error')}**: ${errorMsg}`,
                timestamp: Date.now(),
            });
            setStreaming(false);
            setStreamingContent('');
        }
    }, [input, isStreaming, model, addMessage, setStreaming, setStreamingContent, setPendingToolCall]);

    // Execute tool and send result back to AI — with agentic multi-turn loop
    const executeAndReport = async (tc: AiToolCall, apiMessages: { role: string; content: string }[], turnNumber = 1) => {
        setStreaming(true);
        setIsThinking(false);
        setAgentTurnCount(turnNumber);
        const toolLabel = TOOL_REGISTRY[tc.name]?.label || tc.name;

        // Handle navigation tool specially
        if (tc.name === 'navigate_to_page') {
            try {
                const args = JSON.parse(tc.arguments || '{}');
                navigate(args.path || '/dashboard');
                addMessage({
                    id: generateMessageId(),
                    role: 'tool',
                    content: JSON.stringify({ success: true, toolName: tc.name }),
                    toolCallId: tc.id,
                    timestamp: Date.now(),
                });
                addMessage({
                    id: generateMessageId(),
                    role: 'assistant',
                    content: `${t('aiAssistant.navigatedTo', { path: `**${args.path}**`, defaultValue: `Navigated to **${args.path}**`, interpolation: { escapeValue: false } })}`,
                    timestamp: Date.now(),
                });
            } catch { /* ignore */ }
            setStreaming(false);
            setStreamingContent('');
            setAgentTurnCount(0);
            return;
        }

        // Start the animated progress card and actual execution in parallel
        const [result] = await Promise.all([
            executeToolCall(tc),
            animateToolExecution(tc.name, t(`aiAssistant.tools.${tc.name}`, toolLabel)),
        ]);

        // Mark progress card as complete
        setExecutingTool(prev => prev ? {
            ...prev,
            done: true,
            success: result.success,
            steps: prev.steps.map(s => ({ ...s, status: result.success ? 'done' as const : (s.status === 'active' ? 'error' as const : s.status) })),
        } : null);

        // Hold the completion state briefly so user sees it
        await new Promise(r => setTimeout(r, 800));
        setExecutingTool(null);

        // Add tool result as a message
        addMessage({
            id: generateMessageId(),
            role: 'tool',
            content: JSON.stringify({ success: result.success, toolName: tc.name }),
            toolCallId: tc.id,
            timestamp: Date.now(),
        });

        // Send result back to AI — it may decide to call another tool (agentic loop)
        const followUpMessages = [
            ...apiMessages,
            { role: 'assistant', content: `I'll execute ${toolLabel} now.` },
            { role: 'user', content: `Tool "${tc.name}" returned:\n\`\`\`json\n${result.result}\n\`\`\`\n\nIf the user's original request needs more steps, call the next tool. Otherwise summarize the result.` },
        ];

        try {
            const followUp = await sendAiMessage(followUpMessages, model);

            // Agentic loop — if AI wants another tool and we haven't exceeded the limit
            if (followUp.tool_calls && followUp.tool_calls.length > 0 && turnNumber < MAX_TOOL_TURNS) {
                const nextTc = followUp.tool_calls[0];
                const nextTool = TOOL_REGISTRY[nextTc.name];

                // Add interim explanation if present
                if (followUp.content) {
                    addMessage({
                        id: generateMessageId(),
                        role: 'assistant',
                        content: followUp.content,
                        timestamp: Date.now(),
                    });
                }

                if (nextTool?.requiresConfirmation) {
                    // Pause the loop for confirmation
                    setPendingToolCall({ ...nextTc, messageId: generateMessageId() });
                    setStreaming(false);
                    setStreamingContent('');
                    setAgentTurnCount(0);
                } else {
                    // Continue the agentic loop
                    await executeAndReport(nextTc, followUpMessages, turnNumber + 1);
                }
                return;
            }

            // No more tools — typewriter the final summary
            setStreaming(false);
            setStreamingContent('');
            setAgentTurnCount(0);
            startTypewriter(followUp.content || (result.success ? 'Action completed successfully.' : 'Action failed.'));
            return;
        } catch (err) {
            const errorMsg = err instanceof Error ? err.message : String(err);
            addMessage({
                id: generateMessageId(),
                role: 'assistant',
                content: result.success
                    ? `${t('aiAssistant.toolCompleted', { tool: `**${t(`aiAssistant.tools.${tc.name}`, toolLabel)}**`, defaultValue: `**${toolLabel}** completed successfully.`, interpolation: { escapeValue: false } })}`
                    : `${t('aiAssistant.toolFailed', { tool: `**${t(`aiAssistant.tools.${tc.name}`, toolLabel)}**`, error: errorMsg, defaultValue: `**${toolLabel}** failed (${errorMsg})`, interpolation: { escapeValue: false } })}: ${result.result}`,
                timestamp: Date.now(),
            });
        } finally {
            setIsThinking(false);
            setStreaming(false);
            setStreamingContent('');
            setAgentTurnCount(0);
        }
    };

    // Confirm pending tool call
    const handleConfirmTool = async () => {
        if (!pendingToolCall) return;
        const tc: AiToolCall = { id: pendingToolCall.id, name: pendingToolCall.name, arguments: pendingToolCall.arguments };
        setPendingToolCall(null);

        const apiMessages = [
            { role: 'system', content: buildSystemPrompt() },
            ...messages
                .filter(m => m.role === 'user' || m.role === 'assistant')
                .map(m => ({ role: m.role, content: m.content })),
        ];

        await executeAndReport(tc, apiMessages);
    };

    // Deny pending tool call
    const handleDenyTool = () => {
        if (!pendingToolCall) return;
        addMessage({
            id: generateMessageId(),
            role: 'assistant',
            content: `${t('aiAssistant.actionDenied', { tool: `**${t(`aiAssistant.tools.${pendingToolCall.name}`, TOOL_REGISTRY[pendingToolCall.name]?.label || pendingToolCall.name)}**`, defaultValue: `Action **${TOOL_REGISTRY[pendingToolCall.name]?.label || pendingToolCall.name}** was denied by user.`, interpolation: { escapeValue: false } })}`,
            timestamp: Date.now(),
        });
        setPendingToolCall(null);
    };

    // Handle Enter key
    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    };

    // Handle session rename submit
    const handleRenameSubmit = (id: string) => {
        if (renameValue.trim()) {
            renameChat(id, renameValue.trim());
        }
        setRenamingId(null);
        setRenameValue('');
    };

    const theme = getEngineTheme('ASA');

    return (
        <div className="flex h-[calc(100vh-140px)] gap-0">

            {/* History Sidebar */}
            <div className={cn(
                'flex-shrink-0 flex flex-col rounded-xl bg-[var(--surface)] border border-[var(--border)] overflow-hidden transition-[width,opacity,margin] duration-200',
                sidebarOpen ? 'w-72 mr-4 opacity-100' : 'w-0 mr-0 opacity-0 border-0'
            )}>
                {sidebarOpen && (
                    <>
                        {/* Sidebar Header */}
                        <div className="p-3.5 border-b border-[var(--border)]">
                            <div className="flex items-center justify-between mb-2.5">
                                <span className="text-xs font-semibold text-[var(--text-muted)]">{t('aiAssistant.chatHistory', 'Chat History')}</span>
                                <button
                                    onClick={toggleSidebar}
                                    className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                                    title={t('aiAssistant.closeSidebar', 'Close sidebar')}
                                >
                                    <PanelLeftClose className="w-4 h-4" strokeWidth={1.5} />
                                </button>
                            </div>
                            <button
                                onClick={createNewChat}
                                className={cn('w-full flex items-center justify-center gap-2 h-9 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer', theme.primaryButton)}
                            >
                                <Plus className="w-4 h-4" strokeWidth={1.5} />
                                <span>{t('aiAssistant.newChat', 'New Chat')}</span>
                            </button>
                        </div>

                        {/* Memory Badge */}
                        {memoryCount > 0 && (
                            <div className={cn('mx-3.5 mt-3 flex items-center gap-2 px-3 py-2 rounded-lg border', theme.accentSoftBg, theme.accentBorder)}>
                                <MemoryStick className={cn('w-3.5 h-3.5', theme.accentText)} strokeWidth={1.5} />
                                <span className={cn('text-xs font-medium font-mono tabular-nums', theme.accentText)}>
                                    {t('aiAssistant.memories', { count: memoryCount, defaultValue: `${memoryCount} memories` })}
                                </span>
                            </div>
                        )}

                        {/* Session List */}
                        <div className="flex-1 overflow-y-auto py-2 space-y-0.5 theme-scrollbar">
                            {sessions.length === 0 && (
                                <div className="text-center py-8 text-[var(--text-muted)] text-xs">{t('aiAssistant.noChats', 'No chats yet')}</div>
                            )}
                            {sessions.map((session: ChatSession) => (
                                <div
                                    key={session.id}
                                    className={cn(
                                        'group mx-2 rounded-lg transition-colors cursor-pointer border',
                                        session.id === activeSessionId
                                            ? theme.activeRow
                                            : 'hover:bg-[var(--surface-hover)] border-transparent'
                                    )}
                                >
                                    <div
                                        className="flex items-start gap-2.5 px-3 py-2"
                                        onClick={() => switchSession(session.id)}
                                    >
                                        <MessageSquare className={cn(
                                            'w-4 h-4 flex-shrink-0 mt-0.5',
                                            session.id === activeSessionId ? theme.accentText : 'text-[var(--text-muted)]'
                                        )} strokeWidth={1.5} />
                                        <div className="flex-1 min-w-0">
                                            {renamingId === session.id ? (
                                                <input
                                                    autoFocus
                                                    value={renameValue}
                                                    onChange={(e) => setRenameValue(e.target.value)}
                                                    onBlur={() => handleRenameSubmit(session.id)}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter') handleRenameSubmit(session.id);
                                                        if (e.key === 'Escape') { setRenamingId(null); setRenameValue(''); }
                                                    }}
                                                    className="w-full bg-[var(--bg-deep)] border border-sky-500/40 rounded px-1.5 py-0.5 text-xs text-[var(--text-primary)] focus:outline-none"
                                                    onClick={(e) => e.stopPropagation()}
                                                />
                                            ) : (
                                                <p className={cn(
                                                    'text-xs font-medium truncate',
                                                    session.id === activeSessionId ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
                                                )}>
                                                    {session.pinned && <Pin className="w-2.5 h-2.5 inline mr-1 text-amber-500" strokeWidth={1.5} />}
                                                    {session.title}
                                                </p>
                                            )}
                                            <div className="flex items-center gap-1.5 mt-0.5">
                                                <Clock className="w-2.5 h-2.5 text-[var(--text-muted)]" strokeWidth={1.5} />
                                                <span className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums">
                                                    {formatSessionTime(session.updatedAt)}
                                                </span>
                                                {session.messageCount > 0 && (
                                                    <span className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums">
                                                        · {t('aiAssistant.msgs', { count: session.messageCount, defaultValue: `${session.messageCount} msgs` })}
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        {/* Actions */}
                                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                                            <button
                                                onClick={(e) => { e.stopPropagation(); setRenamingId(session.id); setRenameValue(session.title); }}
                                                className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-active)] transition-colors cursor-pointer"
                                                title={t('aiAssistant.rename', 'Rename')}
                                            >
                                                <Edit3 className="w-3 h-3" strokeWidth={1.5} />
                                            </button>
                                            <button
                                                onClick={(e) => { e.stopPropagation(); pinChat(session.id); }}
                                                className={cn('p-1 rounded transition-colors cursor-pointer', session.pinned ? 'text-amber-500' : 'text-[var(--text-muted)] hover:text-amber-500 hover:bg-[var(--surface-active)]')}
                                                title={session.pinned ? t('aiAssistant.unpin', 'Unpin') : t('aiAssistant.pin', 'Pin')}
                                            >
                                                <Pin className="w-3 h-3" strokeWidth={1.5} />
                                            </button>
                                            <button
                                                onClick={(e) => { e.stopPropagation(); deleteChat(session.id); }}
                                                className="p-1 rounded text-[var(--text-muted)] hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                                                title={t('common.delete', 'Delete')}
                                            >
                                                <X className="w-3 h-3" strokeWidth={1.5} />
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </>
                )}
            </div>

            {/* Main Chat Column */}
            <div className="flex-1 flex flex-col min-w-0">

                {/* Header */}
                <div className="flex items-center justify-between gap-3 px-4 py-3.5 mb-3 rounded-xl bg-[var(--surface)] border border-[var(--border)]">
                    <div className="flex items-center gap-3">
                        <button
                            onClick={toggleSidebar}
                            className="h-9 w-9 flex items-center justify-center rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                            title={sidebarOpen ? t('aiAssistant.closeHistory', 'Close history') : t('aiAssistant.openHistory', 'Open history')}
                        >
                            {sidebarOpen ? <PanelLeftClose className="w-4 h-4" strokeWidth={1.5} /> : <PanelLeftOpen className="w-4 h-4" strokeWidth={1.5} />}
                        </button>

                        <div className={cn('w-9 h-9 rounded-lg border flex items-center justify-center shrink-0', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                            <Bot className="w-5 h-5" strokeWidth={1.5} />
                        </div>
                        <div>
                            <h1 className="text-base font-semibold text-[var(--text-primary)] tracking-tight">{t('aiAssistant.title', 'Infinity AI')}</h1>
                            <p className="text-xs text-[var(--text-secondary)]">{t('aiAssistant.subtitle', 'Autonomous server management assistant')}</p>
                        </div>
                    </div>

                    <div className="flex items-center gap-2">
                        <button
                            onClick={createNewChat}
                            className={cn('flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer border', theme.accentSoftBg, theme.accentBorder, theme.accentText)}
                            title={t('aiAssistant.newChat', 'New Chat')}
                        >
                            <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                            <span className="hidden sm:inline">{t('aiAssistant.newChat', 'New Chat')}</span>
                        </button>

                        {/* Model Selector */}
                        <div className="relative">
                            <button
                                onClick={() => setModelOpen(!modelOpen)}
                                className="flex items-center gap-2 h-9 px-3 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-xs text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                            >
                                <span className="font-mono">{AI_MODELS.find(m => m.id === model)?.name || t('aiAssistant.model', 'Model')}</span>
                                <ChevronDown className={cn('w-3.5 h-3.5 transition-transform', modelOpen && 'rotate-180')} strokeWidth={1.5} />
                            </button>
                            {modelOpen && (
                                <div className="absolute right-0 top-full mt-1.5 w-72 rounded-xl bg-[var(--surface)] border border-[var(--border-hover)] shadow-xl z-50 overflow-hidden">
                                    {AI_MODELS.map((m) => (
                                        <button
                                            key={m.id}
                                            onClick={() => { setModel(m.id); setModelOpen(false); }}
                                            className={cn(
                                                'w-full text-left px-3.5 py-2.5 hover:bg-[var(--surface-hover)] transition-colors border-b border-[var(--border)] last:border-0 cursor-pointer',
                                                model === m.id && theme.accentSoftBg
                                            )}
                                        >
                                            <div className="text-xs font-semibold text-[var(--text-primary)]">{m.name}</div>
                                            <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">{m.description}</div>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>

                        {/* Clear Chat */}
                        <button
                            onClick={clearMessages}
                            className="h-9 w-9 flex items-center justify-center rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-[var(--text-muted)] hover:text-rose-500 hover:bg-rose-500/10 hover:border-rose-500/25 transition-colors cursor-pointer"
                            title={t('aiAssistant.clearChat', 'Clear chat')}
                        >
                            <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                        </button>
                    </div>
                </div>

                {/* Chat Area */}
                <div className="flex-1 rounded-xl bg-[var(--surface)] border border-[var(--border)] overflow-hidden flex flex-col">

                    {/* Messages */}
                    <div className="flex-1 overflow-y-auto py-4 space-y-1 theme-scrollbar">
                        {messages.length === 0 && !isStreaming && (
                            <div className="flex flex-col items-center justify-center h-full text-center px-8">
                                <div className={cn('w-12 h-12 rounded-xl border flex items-center justify-center mb-4', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                                    <Bot className="w-6 h-6" strokeWidth={1.5} />
                                </div>
                                <h3 className="text-base font-semibold text-[var(--text-primary)] mb-1.5">{t('aiAssistant.welcomeTitle', 'Welcome to Infinity AI')}</h3>
                                <p className="text-sm text-[var(--text-secondary)] max-w-md mb-6">
                                    {t('aiAssistant.welcomeDesc', 'Your autonomous ARK server management assistant. Ask me to check server status, start or stop servers, create backups, run RCON commands, and more.')}
                                </p>
                                <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5 max-w-3xl w-full">
                                    {[
                                        t('aiAssistant.suggestions.0', 'Show all server status'),
                                        t('aiAssistant.suggestions.1', 'What is the system health?'),
                                        t('aiAssistant.suggestions.2', 'Create a backup for server 1'),
                                        t('aiAssistant.suggestions.3', 'Show scheduled tasks'),
                                        t('aiAssistant.suggestions.4', 'Check server logs for crashes'),
                                        t('aiAssistant.suggestions.5', 'Broadcast a message to all players'),
                                        t('aiAssistant.suggestions.6', 'Optimize my GameUserSettings.ini'),
                                        t('aiAssistant.suggestions.7', 'Explain breeding multipliers'),
                                        t('aiAssistant.suggestions.8', 'Check for server updates')
                                    ].map((prompt) => (
                                        <button
                                            key={prompt}
                                            onClick={() => { setInput(prompt); inputRef.current?.focus(); }}
                                            className="text-left px-3.5 py-2.5 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-hover)] transition-colors line-clamp-2 cursor-pointer"
                                        >
                                            {prompt}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}

                        {messages.map((msg) => (
                            <MessageBubble key={msg.id} message={msg} />
                        ))}

                        {isStreaming && !executingTool && !isTyping && <ThinkingBubble />}

                        {/* Typewriter text reveal */}
                        {isTyping && typewriterText && (
                            <TypewriterBubble content={typewriterText} isComplete={false} />
                        )}

                        {executingTool && (
                            <div className="relative">
                                {agentTurnCount > 1 && (
                                    <div className="flex items-center gap-2 px-5 py-1">
                                        <span className={cn('flex items-center gap-1 px-2 py-0.5 rounded-[6px] border text-xs font-medium font-mono tabular-nums', theme.accentSoftBg, theme.accentBorder, theme.accentText)}>
                                            <ChevronRight className="w-3 h-3" strokeWidth={1.5} />
                                            <span>{t('aiAssistant.stepBadge', { step: agentTurnCount, max: MAX_TOOL_TURNS, defaultValue: `Step ${agentTurnCount}/${MAX_TOOL_TURNS}` })}</span>
                                        </span>
                                    </div>
                                )}
                                <ToolProgressCard state={executingTool} />
                            </div>
                        )}

                        {pendingToolCall && (
                            <ToolConfirmation
                                toolCall={pendingToolCall}
                                onConfirm={handleConfirmTool}
                                onDeny={handleDenyTool}
                            />
                        )}

                        <div ref={messagesEndRef} />
                    </div>

                    {/* Macro Bar + Input */}
                    <div className="border-t border-[var(--border)] p-4 bg-[var(--surface)]">
                        {/* Macro Quick Actions */}
                        <div className="mb-2.5">
                            <button
                                onClick={() => setShowMacros(!showMacros)}
                                className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors mb-2 cursor-pointer"
                            >
                                <Zap className={cn('w-3.5 h-3.5', theme.accentText)} strokeWidth={1.5} />
                                <span>{t('aiAssistant.quickActions', 'Quick Actions')}</span>
                                <ChevronDown className={cn('w-3.5 h-3.5 transition-transform', showMacros && 'rotate-180')} strokeWidth={1.5} />
                            </button>
                            {showMacros && (
                                <div className="flex flex-wrap gap-2">
                                    {macros.map((macro: AiMacro) => (
                                        <button
                                            key={macro.id}
                                            onClick={() => { setInput(macro.prompt); setShowMacros(false); inputRef.current?.focus(); }}
                                            disabled={isStreaming}
                                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-deep)] border border-[var(--border)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-hover)] transition-colors disabled:opacity-40 cursor-pointer"
                                            title={macro.description}
                                        >
                                            <MacroIcon macroId={macro.id} />
                                            <span>{macro.name}</span>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div className="flex items-end gap-2.5">
                            <textarea
                                ref={inputRef}
                                value={input}
                                onChange={(e) => setInput(e.target.value)}
                                onKeyDown={handleKeyDown}
                                placeholder={t('aiAssistant.placeholder', 'Ask Infinity AI...')}
                                rows={1}
                                className="flex-1 bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] resize-none focus:outline-none focus:border-[var(--border-hover)] transition-colors"
                                style={{ minHeight: '42px', maxHeight: '120px' }}
                                disabled={isStreaming}
                            />
                            <button
                                onClick={handleSend}
                                disabled={!input.trim() || isStreaming}
                                className={cn(
                                    'h-[42px] w-[42px] flex items-center justify-center rounded-lg transition-colors flex-shrink-0 cursor-pointer',
                                    input.trim() && !isStreaming
                                        ? theme.primaryButton
                                        : 'bg-[var(--bg-deep)] text-[var(--text-muted)] cursor-not-allowed border border-[var(--border)]'
                                )}
                            >
                                {isStreaming ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} /> : <Send className="w-4 h-4" strokeWidth={1.5} />}
                            </button>
                        </div>
                        <p className="text-[11px] text-[var(--text-muted)] mt-2 text-center">
                            {t('aiAssistant.inputHint', 'Press Enter to send · Shift+Enter for new line')} · {agentTurnCount > 0 ? t('aiAssistant.agentLoop', { step: agentTurnCount, max: MAX_TOOL_TURNS, defaultValue: `Agent loop: step ${agentTurnCount}/${MAX_TOOL_TURNS}` }) : t('aiAssistant.poweredBy', 'Powered by NVIDIA AI')}
                        </p>
                    </div>
                </div>
            </div>
        </div>
    );
}
