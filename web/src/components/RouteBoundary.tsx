import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { Icon } from './icons';

interface Props { children: ReactNode; resetKey: string }
interface State { failed: boolean; key: string }

/** Per-route error boundary: a screen that throws shows a small retry card; the shell and tab bar stay usable. */
export class RouteBoundary extends Component<Props, State> {
  static getDerivedStateFromError(): Partial<State> { return { failed: true }; }
  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.key ? { failed: false, key: props.resetKey } : null;
  }
  override state: State = { failed: false, key: this.props.resetKey };
  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Screen crashed', error, info.componentStack);
  }
  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="flex flex-col items-center gap-3 rounded-3xl bg-card p-6 text-center shadow-soft">
        <span className="flex size-16 items-center justify-center rounded-pill bg-sunken text-caution"><Icon name="alert" size={28} /></span>
        <p className="text-base font-semibold">Something went wrong.</p>
        <button type="button" onClick={() => this.setState({ failed: false })} className="min-h-12 rounded-pill border border-border bg-card px-6 text-base font-semibold shadow-soft">Retry</button>
      </div>
    );
  }
}
