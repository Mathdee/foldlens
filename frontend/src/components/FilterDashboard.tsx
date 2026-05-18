/**
 * FilterDashboard — post-screening multi-parameter analytics panel.
 *
 * Filters applied client-side (Array.filter on ~3000 objects ≈ 2 ms):
 *   1. Binding Affinity (ΔG ≤ threshold)
 *   2. Molecular Weight (MW ≤ max)
 *   3. Lipophilicity (logP ≤ max)
 *   4. PAINS exclusion toggle
 *   5. Drug class multi-select
 */
import React, { useMemo, useState } from "react";
import type { DockingResult } from "../api/client";
import Leaderboard from "./Leaderboard";

// ── Drug class taxonomy ───────────────────────────────────────────────────────

const CLASS_KEYWORDS: Record<string, string[]> = {
  Oncology:        ["cancer", "carcinoma", "melanoma", "leukemia", "lymphoma",
                    "tumor", "tumour", "sarcoma", "glioma", "myeloma", "neoplasm",
                    "breast", "lung", "ovarian", "prostate", "colon", "cdk", "kinase inhibitor"],
  Antiviral:       ["hiv", "hepatitis", "influenza", "herpes", "viral", "virus",
                    "covid", "antiretroviral", "aids", "hcv", "rsv"],
  Antibacterial:   ["bacterial", "antibiotic", "infection", "sepsis", "tuberculosis",
                    "pneumonia", "mrsa", "staphylo", "streptoco", "antimicrobial"],
  Cardiovascular:  ["heart", "cardiac", "hypertension", "cholesterol", "atherosclerosis",
                    "thrombosis", "coagulation", "arrhythmia", "coronary", "angina"],
  Neurological:    ["parkinson", "alzheimer", "epilepsy", "seizure", "schizophrenia",
                    "depression", "anxiety", "multiple sclerosis", "neurology", "migraine",
                    "dementia", "psychosis"],
  Inflammatory:    ["arthritis", "inflammation", "autoimmune", "lupus", "crohn",
                    "psoriasis", "colitis", "rheumatoid", "inflammatory"],
  Metabolic:       ["diabetes", "obesity", "metabolic", "thyroid", "insulin",
                    "hyperlipid", "gout"],
  Antimalarial:    ["malaria", "parasite", "plasmodium", "antiparasitic",
                    "antifungal", "fungal", "tropical"],
};

const ALL_CLASSES = Object.keys(CLASS_KEYWORDS);

function classify(indication: string): string {
  if (!indication) return "Other";
  const lower = indication.toLowerCase();
  for (const [cls, kws] of Object.entries(CLASS_KEYWORDS)) {
    if (kws.some((k) => lower.includes(k))) return cls;
  }
  return "Other";
}

// ── Filter state ──────────────────────────────────────────────────────────────

interface Filters {
  maxDeltaG:    number;         // kcal/mol, e.g. -8.0 → show only ΔG ≤ -8.0
  maxMW:        number;         // Da
  maxLogP:      number;
  excludePains: boolean;
  drugClasses:  Set<string>;    // empty = all classes
}

const DEFAULT_FILTERS: Filters = {
  maxDeltaG:    -8.0,
  maxMW:        500,
  maxLogP:      5.0,
  excludePains: true,
  drugClasses:  new Set(),
};

// ── Slider ────────────────────────────────────────────────────────────────────

function Slider({
  label, value, min, max, step, format, onChange,
}: {
  label: string; value: number; min: number; max: number;
  step: number; format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.3rem", flex: "1 1 160px", minWidth: 140 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: "0.68rem", fontWeight: 600, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
          {label}
        </span>
        <span style={{ fontSize: "0.8rem", fontFamily: "var(--font-mono)", color: "var(--text)", fontWeight: 600 }}>
          {format(value)}
        </span>
      </div>
      <div style={{ position: "relative", height: 20, display: "flex", alignItems: "center" }}>
        {/* Track fill */}
        <div style={{
          position: "absolute", left: 0, height: 3, borderRadius: 2,
          width: `${pct}%`, background: "var(--text)", pointerEvents: "none",
        }} />
        <div style={{
          position: "absolute", left: `${pct}%`, right: 0, height: 3, borderRadius: 2,
          background: "var(--border)", pointerEvents: "none",
        }} />
        <input
          type="range"
          min={min} max={max} step={step} value={value}
          onChange={(e) => onChange(parseFloat(e.target.value))}
          style={{ width: "100%", position: "relative", zIndex: 1, accentColor: "var(--text)" }}
        />
      </div>
    </div>
  );
}

function NumberField({ label, value, min, max, suffix, onChange }: {
  label: string; value: number; min: number; max: number;
  suffix: string; onChange: (v: number) => void;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.3rem", flex: "0 0 auto" }}>
      <span style={{ fontSize: "0.68rem", fontWeight: 600, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
        {label}
      </span>
      <div style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
        <input
          type="number"
          value={value}
          min={min} max={max} step={1}
          onChange={(e) => onChange(Math.min(max, Math.max(min, parseFloat(e.target.value) || min)))}
          className="input"
          style={{ width: 80, padding: "0.3rem 0.5rem", fontSize: "0.82rem", fontFamily: "var(--font-mono)" }}
        />
        <span style={{ fontSize: "0.75rem", color: "var(--text-dim)" }}>{suffix}</span>
      </div>
    </div>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div
      style={{ display: "flex", alignItems: "center", gap: "0.6rem", cursor: "pointer", userSelect: "none" }}
      onClick={() => onChange(!checked)}
    >
      <div style={{
        width: 36, height: 20, borderRadius: 10,
        background: checked ? "var(--text)" : "var(--border)",
        position: "relative", transition: "background 150ms",
        flexShrink: 0,
      }}>
        <div style={{
          position: "absolute", top: 3, left: checked ? 19 : 3,
          width: 14, height: 14, borderRadius: "50%",
          background: "var(--surface)", transition: "left 150ms",
        }} />
      </div>
      <span style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>{label}</span>
    </div>
  );
}

// ── Stats pill ────────────────────────────────────────────────────────────────

function StatChip({ label, value, highlight }: { label: string; value: string | number; highlight?: boolean }) {
  return (
    <div style={{
      display: "flex", flexDirection: "column", gap: "0.15rem",
      padding: "0.5rem 0.85rem",
      border: `1px solid ${highlight ? "var(--text)" : "var(--border)"}`,
      borderRadius: "var(--radius)",
      background: highlight ? "var(--text)" : "var(--surface)",
    }}>
      <span style={{ fontSize: "0.62rem", fontWeight: 600, letterSpacing: "0.07em", textTransform: "uppercase", color: highlight ? "var(--surface)" : "var(--text-dim)" }}>
        {label}
      </span>
      <span style={{ fontSize: "1rem", fontWeight: 700, fontFamily: "var(--font-mono)", color: highlight ? "var(--surface)" : "var(--text)" }}>
        {typeof value === "number" ? value.toLocaleString() : value}
      </span>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

interface Props {
  allResults: DockingResult[];
  total:      number;
  method:     string;
}

export default function FilterDashboard({ allResults, total, method }: Props) {
  const [filters, setFilters] = useState<Filters>({ ...DEFAULT_FILTERS, drugClasses: new Set() });

  // Derive the set of drug classes actually present in results
  const availableClasses = useMemo(() => {
    const set = new Set<string>();
    allResults.forEach((r) => set.add(classify(r.indication ?? "")));
    return Array.from(set).sort();
  }, [allResults]);

  // Client-side filtering — runs in <2 ms for 3000 items
  const filtered = useMemo(() => {
    return allResults.filter((r) => {
      if (r.delta_g === null) return false;
      if (r.delta_g > filters.maxDeltaG)             return false;
      if (filters.maxMW   > 0 && (r.mol_weight ?? 0) > filters.maxMW)  return false;
      if (r.logp !== null && r.logp > filters.maxLogP) return false;
      if (filters.excludePains && r.pains_alert)      return false;
      if (filters.drugClasses.size > 0 && !filters.drugClasses.has(classify(r.indication ?? ""))) return false;
      return true;
    });
  }, [allResults, filters]);

  const strongBinders = filtered.filter((r) => (r.delta_g ?? 0) <= -8.0).length;
  const painsCount    = allResults.filter((r) => r.pains_alert).length;

  const setF = <K extends keyof Filters>(key: K, val: Filters[K]) =>
    setFilters((f) => ({ ...f, [key]: val }));

  const toggleClass = (cls: string) =>
    setFilters((f) => {
      const next = new Set(f.drugClasses);
      next.has(cls) ? next.delete(cls) : next.add(cls);
      return { ...f, drugClasses: next };
    });

  const reset = () => setFilters({ ...DEFAULT_FILTERS, drugClasses: new Set() });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>

      {/* ── Filter panel ──────────────────────────────────────────── */}
      <div style={{
        border: "1px solid var(--border)", borderRadius: "var(--radius-lg)",
        background: "var(--surface-2)", overflow: "hidden",
      }}>
        {/* Header */}
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "0.85rem 1.25rem",
          borderBottom: "1px solid var(--border)",
          background: "var(--surface)",
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
            <span style={{ fontSize: "0.72rem", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--text)" }}>
              Analytical Filters
            </span>
            <span style={{ fontSize: "0.68rem", color: "var(--text-dim)" }}>
              Lipinski · PAINS · Drug class
            </span>
          </div>
          <button
            onClick={reset}
            style={{ background: "none", border: "none", cursor: "pointer", fontSize: "0.75rem", color: "var(--text-dim)", fontFamily: "var(--font-sans)" }}
          >
            Reset defaults
          </button>
        </div>

        {/* Stats row */}
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", padding: "1rem 1.25rem", borderBottom: "1px solid var(--border)" }}>
          <StatChip label="Docked"           value={total} />
          <StatChip label="Passing filters"  value={filtered.length} highlight />
          <StatChip label="Strong binders"   value={strongBinders} />
          {painsCount > 0 && <StatChip label="PAINS alerts" value={painsCount} />}
        </div>

        {/* Filter controls */}
        <div style={{ padding: "1rem 1.25rem", display: "flex", flexDirection: "column", gap: "1.1rem" }}>

          {/* Row 1: sliders */}
          <div style={{ display: "flex", gap: "1.5rem", flexWrap: "wrap", alignItems: "flex-end" }}>
            <Slider
              label="Binding Affinity (ΔG)"
              value={filters.maxDeltaG}
              min={-15} max={0} step={0.5}
              format={(v) => `≤ ${v.toFixed(1)} kcal/mol`}
              onChange={(v) => setF("maxDeltaG", v)}
            />
            <Slider
              label="Lipophilicity (logP)"
              value={filters.maxLogP}
              min={-2} max={10} step={0.5}
              format={(v) => `≤ ${v.toFixed(1)}`}
              onChange={(v) => setF("maxLogP", v)}
            />
            <NumberField
              label="Max MW"
              value={filters.maxMW}
              min={0} max={1000} suffix="Da"
              onChange={(v) => setF("maxMW", v)}
            />
            <div style={{ display: "flex", flexDirection: "column", justifyContent: "flex-end", paddingBottom: "0.15rem" }}>
              <Toggle
                label="Exclude PAINS alerts"
                checked={filters.excludePains}
                onChange={(v) => setF("excludePains", v)}
              />
            </div>
          </div>

          {/* Row 2: drug class multi-select */}
          <div>
            <div style={{ fontSize: "0.68rem", fontWeight: 600, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: "0.5rem" }}>
              Drug Class &nbsp;
              <span style={{ fontWeight: 400, textTransform: "none", letterSpacing: 0 }}>
                {filters.drugClasses.size === 0 ? "(all)" : `(${filters.drugClasses.size} selected)`}
              </span>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
              {availableClasses.map((cls) => {
                const active = filters.drugClasses.has(cls) || filters.drugClasses.size === 0;
                const selected = filters.drugClasses.has(cls);
                return (
                  <button
                    key={cls}
                    onClick={() => toggleClass(cls)}
                    style={{
                      padding: "0.3rem 0.75rem",
                      fontSize: "0.75rem",
                      fontFamily: "var(--font-sans)",
                      borderRadius: "var(--radius)",
                      cursor: "pointer",
                      transition: "background 120ms, border-color 120ms",
                      background: selected ? "var(--text)" : active ? "var(--surface)" : "var(--surface-2)",
                      border:     `1px solid ${selected ? "var(--text)" : "var(--border)"}`,
                      color:      selected ? "var(--surface)" : active ? "var(--text-muted)" : "var(--text-dim)",
                      opacity:    !active && !selected ? 0.5 : 1,
                    }}
                  >
                    {cls}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Rule of Five note */}
          <div style={{ fontSize: "0.72rem", color: "var(--text-dim)", display: "flex", gap: "1.5rem", flexWrap: "wrap" }}>
            <span>Lipinski Rule of Five: MW ≤ 500 Da, logP ≤ 5.0</span>
            <span>Strong binder threshold: ΔG ≤ −8.0 kcal/mol</span>
            {painsCount > 0 && <span>PAINS: Pan Assay Interference — reactivity / toxicity alerts</span>}
          </div>
        </div>
      </div>

      {/* ── Filtered leaderboard ──────────────────────────────────── */}
      <Leaderboard
        results={filtered.map((r, i) => ({ ...r, rank: i + 1, viable: (r.delta_g ?? 0) <= -6.0 }))}
        total={total}
        completed={total}
        running={false}
        method={method}
        filteredTotal={filtered.length}
      />
    </div>
  );
}
