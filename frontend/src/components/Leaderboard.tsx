import React from "react";
import type { DockingResult } from "../api/client";

interface Props {
  results:       DockingResult[];
  total:         number;
  completed:     number;
  running:       boolean;
  method:        string;
  filteredTotal?: number;   // when FilterDashboard is active
  selectedName?: string;
  onSelectMolecule?: (name: string) => void;
}

function AffinityBar({ value }: { value: number }) {
  const pct = Math.min(100, Math.max(0, ((Math.abs(value) - 3) / 10) * 100));
  const color = value <= -8 ? "var(--viable)" : value <= -6 ? "#aaa" : "#ddd";
  return (
    <div style={{ display: "flex", alignItems: "center", minWidth: 120 }}>
      <div style={{ flex: 1, height: 4, background: "var(--border)", borderRadius: 2, overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${pct}%`, background: color, borderRadius: 2, transition: "width 400ms ease" }} />
      </div>
    </div>
  );
}

export default function Leaderboard({ results, total, completed, running, method, filteredTotal, selectedName, onSelectMolecule }: Props) {
  const viable    = results.filter((r) => r.viable);
  const nonViable = results.filter((r) => !r.viable && r.delta_g !== null);
  const isFiltered = filteredTotal !== undefined && filteredTotal !== total;

  return (
    <div>
      {/* Status bar */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "1rem", flexWrap: "wrap", gap: "0.5rem" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
          {running && <div className="live-dot" />}
          <span style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
            {running
              ? `Docking ${completed}/${total} molecules…`
              : isFiltered
                ? `${filteredTotal?.toLocaleString()} of ${total.toLocaleString()} shown · ${viable.length} viable · ${nonViable.length} weak`
                : `${results.length} molecules docked · ${viable.length} viable hits`}
          </span>
          <span style={{ fontSize: "0.72rem", color: "var(--text-dim)", fontFamily: "var(--font-mono)" }}>
            [{method}]
          </span>
        </div>
        {running && (
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", minWidth: 200 }}>
            <div className="progress-bar" style={{ flex: 1 }}>
              <div className="progress-fill" style={{ width: total > 0 ? `${(completed / total) * 100}%` : "0%" }} />
            </div>
            <span style={{ fontSize: "0.72rem", color: "var(--text-dim)", fontFamily: "var(--font-mono)", minWidth: 32 }}>
              {total > 0 ? Math.round((completed / total) * 100) : 0}%
            </span>
          </div>
        )}
      </div>

      {results.length === 0 && running && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: 120, gap: "0.75rem" }}>
          <div className="spinner" />
          <span style={{ fontSize: "0.82rem", color: "var(--text-dim)" }}>Workers initializing…</span>
        </div>
      )}

      {results.length === 0 && !running && filteredTotal !== undefined && (
        <div style={{ textAlign: "center", padding: "2rem", color: "var(--text-dim)", fontSize: "0.85rem" }}>
          No molecules match the current filters. Try relaxing the thresholds.
        </div>
      )}

      {results.length > 0 && (
        <div style={{ overflowX: "auto" }}>
          <table className="lb-table">
            <thead>
              <tr>
                <th style={{ width: 40 }}>#</th>
                <th>Molecule</th>
                <th>Indication</th>
                <th>ΔG (kcal/mol)</th>
                <th>Affinity</th>
                <th>MW</th>
                <th>logP</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {results.map((r, idx) => (
                <tr
                  key={r.name + idx}
                  className={r.viable ? "viable" : ""}
                  onClick={() => onSelectMolecule?.(r.name)}
                  style={{
                    cursor: onSelectMolecule ? "pointer" : undefined,
                    outline: selectedName === r.name ? "2px solid var(--text)" : undefined,
                    outlineOffset: selectedName === r.name ? "-2px" : undefined,
                  }}
                  title={onSelectMolecule ? "Click to inspect this molecule" : undefined}
                >
                  <td>{r.rank ?? idx + 1}</td>
                  <td>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
                      <span style={{ color: "var(--text)", fontWeight: 500, fontSize: "0.85rem" }}>
                        {r.name}
                      </span>
                      {r.pains_alert && (
                        <span
                          title="PAINS alert — may be a pan-assay interference compound"
                          style={{
                            fontSize: "0.6rem", fontWeight: 700,
                            padding: "0.1rem 0.35rem",
                            borderRadius: "var(--radius)",
                            border: "1px solid #c0392b",
                            color: "#c0392b",
                            letterSpacing: "0.05em",
                            flexShrink: 0,
                          }}
                        >
                          ⚠ PAINS
                        </span>
                      )}
                    </div>
                  </td>
                  <td style={{ maxWidth: 200, fontSize: "0.78rem", color: "var(--text-dim)" }}>
                    {r.indication || "—"}
                  </td>
                  <td className="dg-value">
                    {r.delta_g !== null ? r.delta_g.toFixed(2) : "error"}
                  </td>
                  <td>{r.delta_g !== null && <AffinityBar value={r.delta_g} />}</td>
                  <td style={{ fontFamily: "var(--font-mono)", fontSize: "0.78rem" }}>
                    {r.mol_weight?.toFixed(0) ?? "—"}
                  </td>
                  <td style={{ fontFamily: "var(--font-mono)", fontSize: "0.78rem" }}>
                    {r.logp?.toFixed(2) ?? "—"}
                  </td>
                  <td>
                    {r.viable ? (
                      <span className="tag tag-viable">Viable</span>
                    ) : r.delta_g !== null ? (
                      <span className="tag tag-outline">Weak</span>
                    ) : (
                      <span style={{ fontSize: "0.72rem", color: "var(--text-dim)" }}>Error</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div style={{ marginTop: "0.75rem", display: "flex", gap: "1.25rem", flexWrap: "wrap" }}>
            <span style={{ fontSize: "0.72rem", color: "var(--text-dim)" }}>Viable: ΔG ≤ −6.0 kcal/mol</span>
            <span style={{ fontSize: "0.72rem", color: "var(--text-dim)" }}>Strong binder: ΔG ≤ −8.0 kcal/mol</span>
            <span style={{ fontSize: "0.72rem", color: "var(--text-dim)" }}>
              {method.includes("Simulated") ? "⚠ Simulated scoring — install AutoDock Vina for real docking" : "✓ AutoDock Vina docking"}
            </span>
            {onSelectMolecule && <span style={{ fontSize: "0.72rem", color: "var(--text-dim)" }}>Tip: click a row to load pose & clinical risk</span>}
          </div>
        </div>
      )}
    </div>
  );
}
