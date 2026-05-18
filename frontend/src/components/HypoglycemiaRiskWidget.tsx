import React, { useMemo, useState } from "react";

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Simple interactive visualization: "dose" vs estimated blood glucose.
 * This is an educational widget to communicate therapeutic window collapse
 * for insulin-secretagogues in non-diabetic patients.
 */
export default function HypoglycemiaRiskWidget() {
  const [doseX, setDoseX] = useState(1.0); // relative to typical T2D dose

  const baseline = 95; // mg/dL
  const nadir = useMemo(() => {
    // Nonlinear fall in glucose with dose (illustrative, not clinical guidance)
    const drop = 10 + 55 * (1 - Math.exp(-0.9 * doseX));
    return Math.round(clamp(baseline - drop, 25, baseline));
  }, [doseX]);

  const inDanger = nadir < 70;
  const inSevere = nadir < 54;

  // map to 0..1 for simple SVG chart
  const y = (g: number) => {
    const min = 20, max = 140;
    const t = (clamp(g, min, max) - min) / (max - min);
    return 140 - t * 120; // svg y
  };

  const points = useMemo(() => {
    const xs = Array.from({ length: 41 }, (_, i) => i * 0.1); // 0..4x
    return xs.map((x) => {
      const drop = 10 + 55 * (1 - Math.exp(-0.9 * x));
      const g = clamp(baseline - drop, 25, baseline);
      return { x, g };
    });
  }, []);

  const path = useMemo(() => {
    const xScale = (x: number) => 20 + (x / 4) * 300;
    const d = points.map((p, i) => `${i === 0 ? "M" : "L"} ${xScale(p.x).toFixed(1)} ${y(p.g).toFixed(1)}`).join(" ");
    return d;
  }, [points]);

  const xCursor = 20 + (doseX / 4) * 300;
  const yCursor = y(nadir);

  return (
    <div style={{ border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", padding: "1rem", background: "var(--surface)" }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <div className="section-label" style={{ marginBottom: "0.35rem" }}>Why this warning matters</div>
          <div style={{ fontSize: "0.9rem", color: "var(--text)" }}>
            Dose vs. blood glucose (non-diabetic)
          </div>
          <div style={{ fontSize: "0.78rem", color: "var(--text-dim)" }}>
            Illustrative model to show how on-target toxicity can collapse the therapeutic window.
          </div>
        </div>
        <div style={{ fontFamily: "var(--font-mono)", fontSize: "0.85rem", color: "var(--text)" }}>
          Nadir: <span style={{ fontWeight: 700, color: inSevere ? "#a03030" : inDanger ? "#c0392b" : "var(--text)" }}>{nadir} mg/dL</span>
        </div>
      </div>

      <div style={{ marginTop: "0.9rem" }}>
        <svg width="100%" viewBox="0 0 340 160" style={{ display: "block", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: "var(--radius)" }}>
          {/* risk zones */}
          <rect x="0" y={y(70)} width="340" height={160 - y(70)} fill="#fdf5f5" />
          <rect x="0" y={y(54)} width="340" height={y(70) - y(54)} fill="#fff0f0" />

          {/* axes */}
          <line x1="20" y1="20" x2="20" y2="140" stroke="var(--border-light)" />
          <line x1="20" y1="140" x2="320" y2="140" stroke="var(--border-light)" />

          {/* threshold lines */}
          <line x1="20" y1={y(70)} x2="320" y2={y(70)} stroke="#e8c8c8" strokeDasharray="4 3" />
          <text x="24" y={y(70) - 4} fontSize="10" fill="#a03030">70 mg/dL</text>

          <line x1="20" y1={y(54)} x2="320" y2={y(54)} stroke="#e0a0a0" strokeDasharray="4 3" />
          <text x="24" y={y(54) - 4} fontSize="10" fill="#a03030">54 mg/dL</text>

          {/* curve */}
          <path d={path} fill="none" stroke="var(--text)" strokeWidth="2" />

          {/* cursor */}
          <line x1={xCursor} y1="20" x2={xCursor} y2="140" stroke="var(--text-dim)" strokeDasharray="3 3" />
          <circle cx={xCursor} cy={yCursor} r="4" fill={inSevere ? "#a03030" : inDanger ? "#c0392b" : "var(--text)"} />

          {/* labels */}
          <text x="20" y="154" fontSize="10" fill="var(--text-dim)">0×</text>
          <text x="160" y="154" fontSize="10" fill="var(--text-dim)">2× dose</text>
          <text x="305" y="154" fontSize="10" fill="var(--text-dim)">4×</text>
          <text x="230" y="14" fontSize="10" fill="var(--text-dim)">Blood glucose (mg/dL)</text>
        </svg>
      </div>

      <div style={{ marginTop: "0.9rem", display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
        <div style={{ fontSize: "0.78rem", color: "var(--text-dim)", fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase" }}>
          Dose multiplier
        </div>
        <input
          type="range"
          min={0}
          max={4}
          step={0.05}
          value={doseX}
          onChange={(e) => setDoseX(parseFloat(e.target.value))}
          style={{ flex: 1, minWidth: 220, accentColor: "var(--text)" }}
        />
        <div style={{ fontFamily: "var(--font-mono)", fontSize: "0.82rem", color: "var(--text)" }}>
          {doseX.toFixed(2)}×
        </div>
      </div>

      <div style={{ marginTop: "0.75rem", fontSize: "0.78rem", color: "var(--text-dim)" }}>
        Red zone indicates hypoglycemia thresholds. The key point for repurposing: a strong docking score can still be unsafe if the required exposure overlaps with acute on-target toxicity.
      </div>
    </div>
  );
}

