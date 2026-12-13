import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from './primitives';
import { IconAlert, IconRefresh } from './icons';

interface Props {
  children: ReactNode;
  /** Changing this value clears a caught error (for example the route path). */
  resetKey?: unknown;
  /** What failed, used in the message: "This page", "The 3D view". */
  label?: string;
  /** Replaces the default panel. */
  fallback?: (reset: () => void, error: Error) => ReactNode;
  onError?: (error: Error) => void;
}

interface State {
  error: Error | null;
}

/** Catches render and lazy-chunk errors so one failed page or the 3D view does not blank the whole app. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ui] render error', error, info.componentStack);
    this.props.onError?.(error);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  reset = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback) return this.props.fallback(this.reset, error);
    const label = this.props.label ?? 'This page';
    return (
      <div role="alert" className="m-6 flex max-w-xl gap-3 rounded-xl border border-status-crit/40 bg-status-crit/10 p-4">
        <IconAlert size={16} className="mt-0.5 shrink-0 text-status-crit" />
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-medium text-graphite-100">{label} could not be shown</p>
          <p className="mt-0.5 text-[13px] break-words text-graphite-300">Something went wrong while loading it. You can try again; other pages still work.</p>
        </div>
        <Button size="sm" onClick={this.reset} icon={<IconRefresh size={13} />}>
          Try again
        </Button>
      </div>
    );
  }
}
