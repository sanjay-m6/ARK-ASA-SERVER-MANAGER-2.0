import React from 'react';
import ReactDOM from 'react-dom/client';
import './i18n';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster, ToastBar, toast } from 'react-hot-toast';
import { X, Check, AlertCircle, Info, Loader2 } from 'lucide-react';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import './styles/globals.css';

// Block right-click context menu and developer shortcuts in production
if (import.meta.env?.PROD) {
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('keydown', (e) => {
        if (e.key === 'F12') {
            e.preventDefault();
        }
        if (e.ctrlKey && (
            (e.shiftKey && (e.key === 'I' || e.key === 'C' || e.key === 'J' || e.key === 'i' || e.key === 'c' || e.key === 'j')) || 
            e.key === 'p' || e.key === 'P' || e.key === 's' || e.key === 'S'
        )) {
            e.preventDefault();
        }
        if (e.metaKey && (
            (e.shiftKey && (e.key === 'I' || e.key === 'C' || e.key === 'J' || e.key === 'i' || e.key === 'c' || e.key === 'j')) || 
            e.key === 'p' || e.key === 'P' || e.key === 's' || e.key === 'S'
        )) {
            e.preventDefault();
        }
    });
}

function renderBootFallback(reason: string) {
    // Ensure the native splash never hides a fatal frontend mount error.
    import('@tauri-apps/api/core')
        .then(({ invoke }) => invoke('report_main_ready'))
        .catch(() => {});

    const rootEl = document.getElementById('root');
    if (!rootEl) return;

    rootEl.textContent = '';
    const wrapper = document.createElement('div');
    wrapper.style.cssText =
        'min-height:100vh;background:#0a0d14;color:#e2e8f0;display:flex;align-items:center;justify-content:center;padding:24px;font-family:system-ui,-apple-system,sans-serif;';

    const card = document.createElement('div');
    card.style.cssText =
        'max-width:520px;width:100%;background:#111827;border:1px solid rgba(244,63,94,0.35);border-radius:16px;padding:24px;box-shadow:0 20px 45px rgba(0,0,0,0.6);';

    const title = document.createElement('h1');
    title.textContent = 'ARK Server Manager failed to initialize';
    title.style.cssText = 'margin:0 0 8px 0;font-size:18px;font-weight:700;color:#fff;';

    const desc = document.createElement('p');
    desc.textContent =
        'A graphics or frontend startup error prevented the UI from mounting. Try reloading the window, or relaunch with --safe-mode / --disable-gpu (on Linux Wayland/NVIDIA, WebKit DMA-BUF compositing is disabled automatically).';
    desc.style.cssText = 'margin:0 0 12px 0;font-size:13px;line-height:1.5;color:#94a3b8;';

    const pre = document.createElement('pre');
    pre.textContent = reason;
    pre.style.cssText =
        'margin:0 0 16px 0;padding:10px 12px;background:#090d16;border:1px solid #1e293b;border-radius:8px;font-size:11px;color:#fda4af;white-space:pre-wrap;word-break:break-word;max-height:140px;overflow:auto;';

    const btn = document.createElement('button');
    btn.textContent = 'Reload Window';
    btn.style.cssText =
        'padding:8px 16px;border-radius:8px;border:none;background:#0ea5e9;color:#fff;font-size:13px;font-weight:600;cursor:pointer;';
    btn.onclick = () => window.location.reload();

    card.appendChild(title);
    card.appendChild(desc);
    card.appendChild(pre);
    card.appendChild(btn);
    wrapper.appendChild(card);
    rootEl.appendChild(wrapper);
}

let appMounted = false;
window.addEventListener('error', (event) => {
    if (!appMounted) {
        renderBootFallback(event.error?.stack || event.message || 'Unknown startup error');
    }
});

const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            refetchOnWindowFocus: false,
            retry: 1,
        },
    },
});

try {
    ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <QueryClientProvider client={queryClient}>
            <ErrorBoundary>
                <App />
            </ErrorBoundary>
            <Toaster
                position="top-right"
                containerStyle={{
                    top: 116,
                    right: 24,
                }}
                toastOptions={{
                    duration: 4000,
                    style: {
                        background: 'var(--surface)',
                        color: 'var(--text-primary)',
                        border: '1px solid var(--border-hover)',
                        borderRadius: '12px',
                        boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.22), 0 4px 10px -4px rgba(0, 0, 0, 0.12)',
                        padding: '12px 14px',
                        maxWidth: '420px',
                    },
                }}
            >
                {(t) => (
                    <ToastBar
                        toast={t}
                        style={{
                            ...t.style,
                            background: 'var(--surface)',
                            color: 'var(--text-primary)',
                            border: '1px solid var(--border-hover)',
                            borderRadius: '12px',
                            boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.22), 0 4px 10px -4px rgba(0, 0, 0, 0.12)',
                            padding: '12px 14px',
                        }}
                    >
                        {({ message }) => {
                            const iconColor =
                                t.type === 'success'
                                    ? 'var(--success)'
                                    : t.type === 'error'
                                    ? 'var(--danger)'
                                    : 'var(--info)';

                            const renderIcon = () => {
                                switch (t.type) {
                                    case 'success':
                                        return <Check className="w-4 h-4" strokeWidth={1.5} />;
                                    case 'error':
                                        return <AlertCircle className="w-4 h-4" strokeWidth={1.5} />;
                                    case 'loading':
                                        return <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} />;
                                    default:
                                        return <Info className="w-4 h-4" strokeWidth={1.5} />;
                                }
                            };

                            return (
                                <div className="flex items-center gap-3 text-[13px] font-medium text-[var(--text-primary)] leading-snug">
                                    <div
                                        className="flex items-center justify-center w-7 h-7 rounded-[8px] bg-[var(--bg-deep)] border border-[var(--border)] shrink-0"
                                        style={{ color: iconColor }}
                                    >
                                        {renderIcon()}
                                    </div>
                                    <div className="flex-1 min-w-0 select-none break-words">{message}</div>
                                    {t.type !== 'loading' && (
                                        <button
                                            type="button"
                                            onClick={() => toast.dismiss(t.id)}
                                            className="w-6 h-6 flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors duration-150 focus:outline-none shrink-0 cursor-pointer"
                                            aria-label="Close notification"
                                        >
                                            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                                        </button>
                                    )}
                                </div>
                            );
                        }}
                    </ToastBar>
                )}
            </Toaster>
        </QueryClientProvider>
    </React.StrictMode>
    );
    appMounted = true;
} catch (err) {
    renderBootFallback(err instanceof Error ? (err.stack || err.message) : String(err));
}
