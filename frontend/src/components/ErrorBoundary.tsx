import React from "react";

interface State { error: Error | null }

export default class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override render() {
    if (this.state.error) {
      return (
        <div style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#f5f5f5",
          padding: "2rem",
        }}>
          <div style={{
            maxWidth: 540,
            border: "1px solid #e8c8c8",
            borderRadius: 8,
            background: "#fdf5f5",
            padding: "2rem",
          }}>
            <div style={{ fontWeight: 700, fontSize: "1rem", color: "#a03030", marginBottom: "0.75rem" }}>
              FoldLens encountered an error
            </div>
            <pre style={{
              fontFamily: "monospace",
              fontSize: "0.78rem",
              color: "#666",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              marginBottom: "1.25rem",
            }}>
              {this.state.error.message}
              {"\n\n"}
              {this.state.error.stack?.split("\n").slice(0, 6).join("\n")}
            </pre>
            <button
              onClick={() => { this.setState({ error: null }); window.location.reload(); }}
              style={{
                padding: "0.5rem 1.1rem",
                background: "#0a0a0a",
                color: "#fff",
                border: "none",
                borderRadius: 4,
                cursor: "pointer",
                fontSize: "0.85rem",
              }}
            >
              Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
