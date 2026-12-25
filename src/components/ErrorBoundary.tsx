import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ShieldAlert, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
  detail: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '', detail: '' };

  static getDerivedStateFromError(error: Error): State {
    let message = 'Something went wrong while loading this view.';
    let detail = error.message;
    try {
      const parsed = JSON.parse(error.message) as {
        error?: string;
        operationType?: string;
        path?: string;
      };
      if (parsed.error && parsed.operationType) {
        message = 'A database access error occurred.';
        detail = `${parsed.operationType.toUpperCase()} ${parsed.path ?? ''}: ${parsed.error}`;
      }
    } catch {
      // Plain error message
    }
    return { hasError: true, message, detail };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ErrorBoundary caught:', error, info);
  }

  handleReset = () => {
    this.setState({ hasError: false, message: '', detail: '' });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-[#07111F] text-[#F1F5F9] flex items-center justify-center p-6">
        <div className="w-full max-w-lg rounded-xl bg-[#0D1B2A] border border-[#1E3249] p-6">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <h1 className="text-lg font-semibold text-[#F1F5F9]">{this.state.message}</h1>
              <p className="mt-2 text-sm text-[#94A3B8] break-words font-mono">{this.state.detail}</p>
              <button
                type="button"
                onClick={this.handleReset}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04130E] text-sm font-semibold transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Try again
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
