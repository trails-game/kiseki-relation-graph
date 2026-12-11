import React from 'react';

let cachedWebGLSupport: boolean | null = null;

export function isWebGLAvailable(): boolean {
  if (cachedWebGLSupport !== null) return cachedWebGLSupport;
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    const gl =
      window.WebGLRenderingContext &&
      (canvas.getContext('webgl2') ||
        canvas.getContext('webgl') ||
        canvas.getContext('experimental-webgl'));
    cachedWebGLSupport = Boolean(gl);
    return cachedWebGLSupport;
  } catch {
    cachedWebGLSupport = false;
    return false;
  }
}

interface GraphErrorBoundaryProps {
  viewKey: string;
  onFallbackTo2D?: () => void;
  onRetry?: () => void;
  children: React.ReactNode;
}

interface GraphErrorBoundaryState {
  error: Error | null;
}

export class GraphErrorBoundary extends React.Component<
  GraphErrorBoundaryProps,
  GraphErrorBoundaryState
> {
  state: GraphErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): GraphErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('[kiseki-relation-graph] View rendering error:', error);
    if (this.props.onFallbackTo2D) {
      this.setState({ error: null });
      this.props.onFallbackTo2D();
    }
  }

  componentDidUpdate(prevProps: GraphErrorBoundaryProps) {
    if (prevProps.viewKey !== this.props.viewKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="kr-loading-overlay error" role="alert">
          <div>
            <div>图谱视图渲染遇到异常：{this.state.error.message}</div>
            {this.props.onRetry && (
              <div style={{ marginTop: '12px' }}>
                <button
                  type="button"
                  className="hud-btn accent-btn"
                  onClick={() => {
                    this.setState({ error: null });
                    this.props.onRetry?.();
                  }}
                >
                  重新加载视图
                </button>
              </div>
            )}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
