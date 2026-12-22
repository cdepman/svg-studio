import { Component, type ErrorInfo, type ReactNode } from "react";

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Radial Repeat Studio crashed:", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash-screen" role="alert">
        <h2>Something went wrong</h2>
        <p>Your saved designs are still on this device. Reloading usually brings everything right back.</p>
        <pre className="crash-msg">{this.state.error.message}</pre>
        <button className="primary" onClick={() => window.location.reload()}>
          Reload app
        </button>
      </div>
    );
  }
}
