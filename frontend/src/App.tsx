import React, { useEffect, useState } from "react";
import Header from "./components/Header";
import ProteinSearch from "./components/ProteinSearch";
import ProteinBrief from "./components/ProteinBrief";
import MolViewer from "./components/MolViewer";
import ScreeningPanel from "./components/ScreeningPanel";
import { fetchProtein } from "./api/client";
import type { ProteinResponse } from "./api/client";

type AppTab = "context" | "screening";

function inferDefaultNewIndication(protein: ProteinResponse): string {
  const label = (protein.brief?.suggested_indication ?? "").trim();
  if (!label || label.toLowerCase() === "unknown") return "";
  return label;
}

export default function App() {
  const [health,    setHealth]    = useState<{ status: string; ollama_model: string; vina?: string; obabel?: string } | null>(null);
  const [loading,   setLoading]   = useState(false);
  const [protein,   setProtein]   = useState<ProteinResponse | null>(null);
  const [error,     setError]     = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>("context");

  // Fetch health on mount
  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => {});
  }, []);

  const handleSearch = async (accession: string) => {
    setLoading(true);
    setError(null);
    setProtein(null);
    setActiveTab("context");
    try {
      const data = await fetchProtein(accession);
      setProtein(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "An unexpected error occurred.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh" }}>
      <Header health={health} />

      <main className="container" style={{ paddingBottom: "4rem" }}>
        {/* Hero — only show when no protein loaded */}
        {!protein && !loading && !error && (
          <div
            style={{
              textAlign: "center",
              padding: "3rem 1rem 2rem",
              marginBottom: "2rem",
            }}
          >
            <div
              style={{
                width: 56, height: 56,
                border: "1.5px solid var(--border-light)",
                borderRadius: "50%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                margin: "0 auto 1.25rem",
              }}
            >
              <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
                <circle cx="14" cy="14" r="12" stroke="var(--text-muted)" strokeWidth="1.5" />
                <circle cx="14" cy="14" r="5"  stroke="var(--text-muted)" strokeWidth="1.5" />
                <circle cx="14" cy="14" r="1.5" fill="var(--text-muted)" />
                <line x1="14" y1="2" x2="14" y2="26" stroke="var(--text-dim)" strokeWidth="1" strokeDasharray="2 2" />
                <line x1="2" y1="14" x2="26" y2="14" stroke="var(--text-dim)" strokeWidth="1" strokeDasharray="2 2" />
              </svg>
            </div>
            <h1 style={{ fontSize: "2rem", marginBottom: "0.75rem" }}>
              Democratizing Drug Discovery
            </h1>
            <p style={{ maxWidth: 540, margin: "0 auto", fontSize: "0.95rem", lineHeight: 1.7 }}>
              From AlphaFold structure to drug candidate in one workflow.
              Context grounded by Gemma 4. Screening powered by distributed AutoDock Vina.
              Entirely local — your data never leaves your machine.
            </p>

            {/* Feature pills */}
            <div
              style={{
                display: "flex",
                gap: "0.75rem",
                justifyContent: "center",
                marginTop: "1.75rem",
                flexWrap: "wrap",
              }}
            >
              {[
                ["UniProt", "Function"],
                ["ClinVar", "Variants"],
                ["ChEMBL", "Therapeutics"],
                ["Gemma 4", "RAG Brief"],
                ["Mol*", "3D Structure"],
                ["AutoDock Vina", "Screening"],
              ].map(([name, role]) => (
                <div
                  key={name}
                  style={{
                    border: "1px solid var(--border)",
                    borderRadius: "var(--radius)",
                    padding: "0.5rem 0.9rem",
                    fontSize: "0.78rem",
                  }}
                >
                  <span style={{ color: "var(--text)", fontWeight: 500 }}>{name}</span>
                  <span style={{ color: "var(--text-dim)", marginLeft: "0.4rem" }}>{role}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Search */}
        <ProteinSearch onSearch={handleSearch} loading={loading} />

        {/* Loading skeleton */}
        {loading && (
          <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
            {[200, 160, 400].map((h, i) => (
              <div
                key={i}
                style={{
                  height: h,
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius-lg)",
                  opacity: 0.6,
                }}
              />
            ))}
            <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", padding: "0.5rem 0" }}>
              <div className="spinner" />
              <span style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>
                Querying UniProt → ClinVar → ChEMBL → Gemma 4…
              </span>
            </div>
          </div>
        )}

        {/* Error */}
        {error && !loading && (
          <div className="error-box" style={{ marginTop: "0.5rem" }}>
            <strong>Error:</strong> {error}
          </div>
        )}

        {/* Results */}
        {protein && !loading && (
          <>
            {/* Section tabs */}
            <div className="tabs" style={{ marginTop: "0.5rem" }}>
              <button
                className={`tab-btn ${activeTab === "context" ? "active" : ""}`}
                onClick={() => setActiveTab("context")}
              >
                Context Engine
              </button>
              <button
                className={`tab-btn ${activeTab === "screening" ? "active" : ""}`}
                onClick={() => setActiveTab("screening")}
              >
                Virtual Screening
              </button>
            </div>

            {activeTab === "context" && (
              <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
                <ProteinBrief data={protein} />
                {protein.pdb_ids.length > 0 && (
                  <MolViewer
                    pdbIds={protein.pdb_ids}
                    proteinName={protein.db_data.uniprot.protein_name}
                  />
                )}
              </div>
            )}

            {activeTab === "screening" && (
              <ScreeningPanel
                proteinAccession={protein.accession}
                pdbIds={protein.pdb_ids}
                defaultNewIndication={inferDefaultNewIndication(protein)}
              />
            )}
          </>
        )}
      </main>

      {/* Footer */}
      <footer
        style={{
          borderTop: "1px solid var(--border)",
          padding: "1.25rem 0",
          textAlign: "center",
        }}
      >
        <div className="container">
          <p style={{ fontSize: "0.75rem", color: "var(--text-dim)" }}>
            FoldLens — All compute runs locally. No data leaves your machine.
            Built with FastAPI · React · Ollama/Gemma · AutoDock Vina · Mol*
          </p>
        </div>
      </footer>
    </div>
  );
}
