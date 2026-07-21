"use client";

import { Component, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    console.error("FadeGuard demo crashed:", error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          data-testid="fatal-error"
          className="rounded-lg border border-red-500/40 bg-red-950/40 p-6 text-red-200"
        >
          Something went wrong rendering the demo. Reload the page to try again.
        </div>
      );
    }
    return this.props.children;
  }
}
