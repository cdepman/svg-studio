import { Component, type ErrorInfo, type ReactNode } from "react";
import { forgetCurrent } from "../io/persist";
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";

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

  /** Leave the open design, which may be what crashed, and restart the app on the gallery. */
  private toGallery = () => {
    forgetCurrent();
    useDocStore.getState().newDocument();
    const ui = useUiStore.getState();
    ui.setAnchors([]);
    ui.togglePanel("galleryOpen", true);
    this.setState({ error: null });
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash-screen" role="alert">
        <h2>Something went wrong</h2>
        <p>Your saved designs are still on this device. Reloading usually brings everything right back. If this keeps happening, the open design may be the cause: go to the gallery and open another one.</p>
        <pre className="crash-msg">{this.state.error.message}</pre>
        <div className="crash-actions">
          <button className="primary" onClick={() => window.location.reload()}>
            Reload app
          </button>
          <button className="text-btn" onClick={this.toGallery}>
            Go to gallery
          </button>
        </div>
      </div>
    );
  }
}
