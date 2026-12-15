import { Component, ErrorInfo, ReactNode } from 'react';
import { withTranslation, WithTranslation } from 'react-i18next';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface Props extends WithTranslation {
    children?: ReactNode;
}

interface State {
    hasError: boolean;
    error: Error | null;
    errorInfo: ErrorInfo | null;
}

class ErrorBoundary extends Component<Props, State> {
    public state: State = {
        hasError: false,
        error: null,
        errorInfo: null
    };

    public static getDerivedStateFromError(error: Error): State {
        // Update state so the next render will show the fallback UI.
        return { hasError: true, error, errorInfo: null };
    }

    public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
        console.error("Uncaught error:", error, errorInfo);
        this.setState({ error, errorInfo });
    }

    public render() {
        const t = (this.props.t && typeof this.props.t === 'function')
            ? this.props.t
            : (key: string, fallback?: string) => fallback || key;

        if (this.state.hasError) {
            return (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-deep)] text-[var(--text-primary)] p-6">
                    <div className="max-w-2xl w-full bg-[var(--surface)] border border-[var(--border-hover)] rounded-2xl shadow-xl p-6 space-y-5">
                        <div className="flex items-center gap-4 border-b border-[var(--border)] pb-5">
                            <div className="w-11 h-11 rounded-xl bg-rose-500/12 border border-rose-500/25 flex items-center justify-center shrink-0">
                                <AlertTriangle className="h-5 w-5 text-rose-600 dark:text-[#e5484d]" strokeWidth={1.5} />
                            </div>
                            <div className="min-w-0">
                                <h1 className="text-lg font-semibold text-[var(--text-primary)]">{t('errorBoundary.title') || 'Application Error'}</h1>
                                <p className="text-sm text-[var(--text-secondary)] mt-0.5">
                                    {t('errorBoundary.subtitle') || 'Something went wrong and the application could not render.'}
                                </p>
                            </div>
                        </div>

                        <div className="bg-[var(--bg-deep)] rounded-xl p-4 font-mono text-xs text-rose-600 dark:text-[#e5484d] overflow-auto max-h-64 border border-[var(--border)]">
                            <p className="font-semibold mb-2">{this.state.error?.toString()}</p>
                            <pre className="whitespace-pre-wrap text-[var(--text-secondary)]">
                                {this.state.errorInfo?.componentStack}
                            </pre>
                        </div>

                        <div className="flex items-center justify-end gap-3 pt-4 border-t border-[var(--border)]">
                            <button
                                onClick={() => window.location.reload()}
                                className="inline-flex items-center gap-2 h-9 px-4 bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] text-xs font-medium rounded-lg transition-colors cursor-pointer"
                            >
                                <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                                <span>{t('errorBoundary.reload') || 'Reload Application'}</span>
                            </button>
                        </div>
                    </div>
                </div>
            );
        }

        return this.props.children;
    }
}

export default withTranslation()(ErrorBoundary);
