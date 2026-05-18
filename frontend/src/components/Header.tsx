import React from "react";

interface HeaderProps {
  health: { status: string; ollama_model: string; vina?: string; obabel?: string } | null;
}

function StatusDot({ ok }: { ok: boolean }) {
  return (
    <div style={{
      width: 6, height: 6, borderRadius: "50%", flexShrink: 0,
      background: ok ? "var(--text)" : "#bbb",
    }} />
  );
}

export default function Header({ health }: HeaderProps) {
  const ollamaOk = !!health && !health.ollama_model?.includes("unavailable");
  const vinaOk   = !!health?.vina && !health.vina?.includes("not found");
  const obabelOk = !!health?.obabel && !health.obabel?.includes("not found");

  return (
    <header style={{
      borderBottom: "1px solid var(--border)",
      padding: "0.75rem 0",
      marginBottom: "2rem",
      position: "sticky",
      top: 0,
      background: "var(--bg)",
      zIndex: 10,
    }}>
      <div className="container" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "1rem" }}>

        {/* Wordmark */}
        <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
          <svg width="20" height="20" viewBox="0 0 22 22" fill="none">
            <circle cx="11" cy="11" r="10" stroke="var(--text)" strokeWidth="1.5" />
            <circle cx="11" cy="11" r="4"  stroke="var(--text)" strokeWidth="1.5" />
            <line x1="11" y1="1" x2="11" y2="21" stroke="var(--text)" strokeWidth="1" strokeDasharray="2 2" />
            <line x1="1"  y1="11" x2="21" y2="11" stroke="var(--text)" strokeWidth="1" strokeDasharray="2 2" />
          </svg>
          <span style={{ fontWeight: 700, fontSize: "1rem", letterSpacing: "-0.02em" }}>FoldLens</span>
          <span style={{ fontSize: "0.65rem", color: "var(--text-dim)", border: "1px solid var(--border)", padding: "0.1rem 0.4rem", borderRadius: "2px", letterSpacing: "0.07em", fontWeight: 600 }}>
            BETA
          </span>
        </div>

        {/* Tool status pills */}
        {health && (
          <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", flexWrap: "wrap" }}>
            {/* Ollama */}
            <div style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
              <StatusDot ok={ollamaOk} />
              <span style={{ fontSize: "0.7rem", color: "var(--text-dim)", fontFamily: "var(--font-mono)" }}>
                {ollamaOk ? (health?.ollama_model ?? "—") : "Ollama offline (run: ollama serve · ollama pull gemma4)"}
              </span>
            </div>

            <span style={{ color: "var(--border-light)", fontSize: "0.7rem" }}>|</span>

            {/* Vina */}
            <div style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
              <StatusDot ok={vinaOk} />
              <span style={{ fontSize: "0.7rem", color: "var(--text-dim)", fontFamily: "var(--font-mono)" }}>
                {vinaOk ? "Vina ✓" : "Vina —"}
              </span>
            </div>

            {/* OpenBabel */}
            <div style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
              <StatusDot ok={obabelOk} />
              <span style={{ fontSize: "0.7rem", color: "var(--text-dim)", fontFamily: "var(--font-mono)" }}>
                {obabelOk ? "obabel ✓" : "obabel —"}
              </span>
            </div>
          </div>
        )}

        <span style={{ color: "var(--text-dim)", fontSize: "0.72rem", marginLeft: "auto" }}>
          Local · Private
        </span>
      </div>
    </header>
  );
}
