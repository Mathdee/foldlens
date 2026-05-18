import React, { useState } from "react";

const EXAMPLES = [
  { id: "P00533", label: "EGFR", note: "Epidermal Growth Factor Receptor" },
  { id: "P04637", label: "TP53", note: "Tumor protein p53" },
  { id: "P00441", label: "SOD1",  note: "Superoxide dismutase (ALS)" },
  { id: "P06213", label: "INSR",  note: "Insulin receptor" },
  { id: "P00734", label: "F2",    note: "Prothrombin / Thrombin" },
];

interface Props {
  onSearch: (accession: string) => void;
  loading: boolean;
}

export default function ProteinSearch({ onSearch, loading }: Props) {
  const [value, setValue] = useState("");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = value.trim().toUpperCase();
    if (clean) onSearch(clean);
  };

  return (
    <div className="card" style={{ marginBottom: "1.5rem" }}>
      <div style={{ marginBottom: "1.25rem" }}>
        <h1 style={{ marginBottom: "0.35rem" }}>Protein Context Engine</h1>
        <p style={{ fontSize: "0.875rem" }}>
          Enter a UniProt accession to fetch biological context from UniProt, ClinVar &amp; ChEMBL,
          then synthesize a citation-grounded brief via local Gemma 4.
        </p>
      </div>

      <form onSubmit={handleSubmit} style={{ display: "flex", gap: "0.75rem", marginBottom: "1rem" }}>
        <input
          className="input"
          type="text"
          placeholder="UniProt accession — e.g. P00533 (EGFR)"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          disabled={loading}
          style={{ flex: 1, textTransform: "uppercase" }}
          spellCheck={false}
        />
        <button className="btn btn-primary" type="submit" disabled={loading || !value.trim()}>
          {loading ? (
            <>
              <div className="spinner" style={{ width: 14, height: 14, borderWidth: 1.5 }} />
              Analyzing…
            </>
          ) : (
            "Analyze →"
          )}
        </button>
      </form>

      {/* Quick-access examples */}
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
        <span style={{ fontSize: "0.72rem", color: "var(--text-dim)", letterSpacing: "0.06em", fontWeight: 500, textTransform: "uppercase" }}>
          Try:
        </span>
        {EXAMPLES.map((ex) => (
          <button
            key={ex.id}
            className="btn btn-ghost btn-sm"
            onClick={() => { setValue(ex.id); onSearch(ex.id); }}
            disabled={loading}
            title={ex.note}
          >
            <span style={{ fontFamily: "var(--font-mono)", fontSize: "0.78rem" }}>{ex.id}</span>
            <span style={{ color: "var(--text-dim)", fontSize: "0.72rem" }}>{ex.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
