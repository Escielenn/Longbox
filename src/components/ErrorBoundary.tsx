/**
 * A part of the app that fails shows what happened and a way out, instead of
 * taking the whole page down to a blank screen.
 */
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reloadSafely } from '../lib/appUpdate';
import { recordError } from '../lib/diagnostics';

interface Props {
  children: ReactNode;
  /** Where this boundary sits, for the error log. */
  where: string;
  /** What to show instead; defaults to a full-screen notice. */
  fallback?: (error: Error) => ReactNode;
  /** Changing this (the page address, say) tries the children again. */
  resetKey?: unknown;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    recordError(this.props.where, error);
    console.error(`Longbox (${this.props.where}):`, error, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return this.props.fallback ? this.props.fallback(error) : <CrashNotice error={error} />;
  }
}

/** What a failed part of the app shows. `page` keeps the app around it and offers a way Home. */
export function CrashNotice({ error, page = false, children }: { error: Error; page?: boolean; children?: ReactNode }) {
  return (
    <div className={page ? 'crash crash-page' : 'crash'} role="alert">
      <h1>Something went wrong</h1>
      <p>Longbox hit a problem it couldn’t get past{page ? ' on this page' : ''}. Reloading usually clears it, and saves anything you changed first.</p>
      {error.message ? (
        <p className="crash-detail">
          <code>{error.message}</code>
        </p>
      ) : null}
      <div className="button-row">
        <button type="button" className="button button-primary" onClick={() => void reloadSafely()}>
          Reload
        </button>
        {page ? (
          <a className="button" href="#/">
            Go to Home
          </a>
        ) : null}
        {children}
      </div>
    </div>
  );
}
