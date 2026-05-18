import React, { useState } from "react";
import type { HypothesisReport } from "../api/client";

interface Props {
  report: HypothesisReport;
  rank: number;
}

const RISK_COLOR: Record<string, string> = {
  high:     "var(--error)",
  moderate: "#c97d10",
  low:      "#2a9d5c",
};

const RISK_BG: Record<string, string> = {
  high:     "rgba(220,53,69,0.07)",
  moderate: "rgba(201,125,16,0.07)",
  low:      "rgba(42,157,92,0.07)",
};

interface SectionProps {
  number: string;
  label: string;
  accentColor: string;
  accentBg: string;
  content: string;
}

function ReportSection({ number, label, accentColor, accentBg, content }: SectionProps) {
  return (
    <div style={{
      borderRadius: "var(--radius)",
      border: `1px solid ${accentColor}33`,
      background: accentBg,
      padding: "1rem 1.1rem",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", marginBottom: "0.6rem" }}>
        <div style={{
          width: 22, height: 22,
          borderRadius: "50%",
          background: accentColor,
          color: "#fff",
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: "0.68rem", fontWeight: 800, flexShrink: 0,
          fontFamily: "var(--font-mono)",
        }}>{number}</div>
        <span style={{
          fontSize: "0.68rem", fontWeight: 700,
          color: accentColor,
          letterSpacing: "0.08em", textTransform: "uppercase",
        }}>{label}</span>
      </div>
      <p style={{
        margin: 0,
        fontSize: "0.85rem",
        color: "var(--text)",
        lineHeight: 1.65,
      }}>{content}</p>
    </div>
  );
}

export default function ClinicalReportCard({ report, rank }: Props) {
  const [expanded, setExpanded] = useState(rank <= 1);
  const riskColor = RISK_COLOR[report.risk_level] ?? RISK_COLOR.moderate;
  const riskBg    = RISK_BG[report.risk_level]    ?? RISK_BG.moderate;

  return (
    <div style={{
      border: "1px solid var(--border)",
      borderRadius: "var(--radius)",
      overflow: "hidden",
      background: "var(--surface)",
    }}>
      {/* Header row — always visible */}
      <button
        onClick={() => setExpanded((e) => !e)}
        style={{
          width: "100%",
          background: "var(--surface-2)",
          border: "none",
          borderBottom: expanded ? "1px solid var(--border)" : "none",
          padding: "0.75rem 1rem",
          display: "flex",
          alignItems: "center",
          gap: "0.75rem",
          cursor: "pointer",
          textAlign: "left",
          fontFamily: "var(--font-sans)",
        }}
      >
        {/* Rank badge */}
        <div style={{
          width: 26, height: 26,
          borderRadius: "50%",
          background: rank === 1 ? "var(--primary)" : "var(--surface)",
          border: "1px solid var(--border)",
          color: rank === 1 ? "#fff" : "var(--text-muted)",
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: "0.72rem", fontWeight: 700, flexShrink: 0,
          fontFamily: "var(--font-mono)",
        }}>#{rank}</div>

        {/* Drug name + scaffold */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: "0.92rem", fontWeight: 700, color: "var(--text)", fontFamily: "var(--font-mono)" }}>
            {report.drug_name}
          </div>
          {report.scaffold_class && (
            <div style={{ fontSize: "0.72rem", color: "var(--text-dim)", marginTop: "0.1rem" }}>
              {report.scaffold_class}
            </div>
          )}
        </div>

        {/* ΔG */}
        <div style={{ textAlign: "right", flexShrink: 0 }}>
          <div style={{ fontSize: "0.82rem", fontWeight: 700, fontFamily: "var(--font-mono)", color: "var(--primary)" }}>
            {report.binding_affinity.toFixed(1)} kcal/mol
          </div>
          <div style={{ fontSize: "0.65rem", color: "var(--text-dim)", marginTop: "0.1rem" }}>ΔG (Vina)</div>
        </div>

        {/* Risk badge */}
        <div style={{
          padding: "0.2rem 0.55rem",
          borderRadius: 99,
          background: riskBg,
          border: `1px solid ${riskColor}44`,
          fontSize: "0.65rem",
          fontWeight: 700,
          color: riskColor,
          letterSpacing: "0.06em",
          textTransform: "uppercase",
          flexShrink: 0,
        }}>{report.risk_level} risk</div>

        {/* Expand chevron */}
        <span style={{ color: "var(--text-dim)", fontSize: "0.75rem", flexShrink: 0 }}>
          {expanded ? "▲" : "▼"}
        </span>
      </button>

      {/* Expanded body */}
      {expanded && (
        <div style={{ padding: "1rem", display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          <ReportSection
            number="1"
            label="Structural Binding Hypothesis"
            accentColor="#2a7bbf"
            accentBg="rgba(42,123,191,0.06)"
            content={report.biological_rationale}
          />
          <ReportSection
            number="2"
            label="On-Target Toxicity Risk"
            accentColor={riskColor}
            accentBg={riskBg}
            content={report.clinical_risk_on_target}
          />
          <ReportSection
            number="3"
            label="Hit-to-Lead Optimization"
            accentColor="#2a9d5c"
            accentBg="rgba(42,157,92,0.06)"
            content={report.hit_to_lead_optimization}
          />

          {/* Footer */}
          <div style={{
            display: "flex", alignItems: "center", justifyContent: "flex-end",
            gap: "0.5rem", paddingTop: "0.25rem",
          }}>
            <span className="tag tag-ai" style={{ fontSize: "0.65rem" }}>
              {report.model_used}
            </span>
            {report.ai_generated && (
              <span style={{ fontSize: "0.65rem", color: "var(--text-dim)" }}>AI-generated · not clinical advice</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
