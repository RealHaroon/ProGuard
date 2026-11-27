import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B0F17] p-6">
          <div className="max-w-lg w-full rounded-xl border border-rose-500/30 bg-white dark:bg-[#111114] p-6 space-y-4">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
              Application State Error
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 font-mono break-all">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-lg pg-btn-primary px-4 py-2 text-sm font-medium "
            >
              Reload ProGuard
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
