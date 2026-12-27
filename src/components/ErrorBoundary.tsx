import { Component, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}
interface State {
  error: Error | null;
}

/** 渲染期异常兜底：把错误直接显示在窗口里，避免整页白屏无从排查 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // eslint-disable-next-line no-console
    console.error("[ErrorBoundary]", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            padding: 24,
            fontFamily: "monospace",
            fontSize: 13,
            whiteSpace: "pre-wrap",
            color: "#ff6b5a",
            userSelect: "text",
          }}
        >
          {"界面渲染出错："}
          {String(this.state.error.message ?? this.state.error)}
          {"\n\n"}
          {this.state.error.stack ?? ""}
        </div>
      );
    }
    return this.props.children;
  }
}
