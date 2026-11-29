import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * Catches a page that fails while drawing, so the rest of the app (the
 * sidebar, the other pages) keeps working. It resets when the page changes.
 */
export class PageErrorBoundary extends Component<{ resetKey: string; children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Page failed to draw', error, info.componentStack);
  }

  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="mx-auto mt-10 max-w-xl rounded-xl border border-bad/40 bg-bad/5 p-5">
        <h1 className="text-lg font-semibold text-ink">This page hit an error</h1>
        <p className="mt-1 text-sm text-dim">The rest of ScopeLace still works: pick another page in the sidebar, or reload this one. Nothing was lost; your data is stored on the server.</p>
        <pre className="mt-3 max-h-40 overflow-auto rounded-lg border border-line bg-raised p-2 font-mono text-xs text-dim">{this.state.error.message}</pre>
        <button type="button" onClick={() => window.location.reload()} className="mt-3 rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:border-line-hot">Reload the page</button>
      </div>
    );
  }
}
