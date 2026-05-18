import React, { useCallback, useEffect, useRef, useState } from "react";
import type { BindingBox, DockingResult, HypothesisReport, Molecule, ReceptorResult, SyncStatus } from "../api/client";
import {
  fetchClinicalRiskAssessment,
  fetchDockedPosePdbqt,
  fetchHypothesis,
  fetchMolecules,
  fetchReceptorPdbqt,
  fetchSyncStatus,
  prepareReceptor,
  startScreening,
  streamScreening,
  syncMolecules,
} from "../api/client";
import Leaderboard from "./Leaderboard";
import FilterDashboard from "./FilterDashboard";
import DockingPoseViewer from "./DockingPoseViewer";
import HypoglycemiaRiskWidget from "./HypoglycemiaRiskWidget";
import ClinicalReportCard from "./ClinicalReportCard";

interface Props {
  proteinAccession: string;
  pdbIds: string[];
  defaultNewIndication: string;
}

type PrepStatus = "idle" | "loading" | "done" | "error";

// ── helpers ──────────────────────────────────────────────────────────────────

function BoxField({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: "0.2rem", flex: 1, minWidth: 70 }}>
      <span style={{ fontSize: "0.65rem", color: "var(--text-dim)", fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase" }}>{label}</span>
      <input
        type="number"
        value={value}
        step="0.1"
        onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
        className="input"
        style={{ padding: "0.35rem 0.5rem", fontSize: "0.78rem", fontFamily: "var(--font-mono)" }}
      />
    </label>
  );
}

// ── main component ────────────────────────────────────────────────────────────

const PAGE_SIZE = 200;

export default function ScreeningPanel({ proteinAccession, pdbIds, defaultNewIndication }: Props) {
  // molecule library
  const [molecules,     setMolecules]     = useState<Molecule[]>([]);
  const [totalMols,     setTotalMols]     = useState(0);
  const [searchQuery,   setSearchQuery]   = useState("");
  const [page,          setPage]          = useState(0);
  const [loadingMols,   setLoadingMols]   = useState(false);
  const [syncing,       setSyncing]       = useState(false);
  const [syncStatus,    setSyncStatus]    = useState<SyncStatus | null>(null);
  const searchTimer  = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncPollTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastSavedRef  = useRef<number>(0);

  // selection
  const [selected,  setSelected]  = useState<Set<string>>(new Set());
  const [selectAll, setSelectAll] = useState(true);

  // receptor
  const [pdbInput,   setPdbInput]   = useState(pdbIds[0] ?? "");
  const [prepStatus, setPrepStatus] = useState<PrepStatus>("idle");
  const [prepMsg,    setPrepMsg]    = useState<string | null>(null);
  const [receptor,   setReceptor]   = useState<ReceptorResult | null>(null);
  const [box,        setBox]        = useState<BindingBox>({ center_x: 0, center_y: 0, center_z: 0, size_x: 25, size_y: 25, size_z: 25 });
  const [boxOpen,    setBoxOpen]    = useState(false);

  // screening
  const [running,     setRunning]     = useState(false);
  const [completed,   setCompleted]   = useState(0);
  const [total,       setTotal]       = useState(0);
  const [method,      setMethod]      = useState("AutoDock Vina");
  const [leaderboard, setLeaderboard] = useState<DockingResult[]>([]);
  const [allResults,  setAllResults]  = useState<DockingResult[]>([]);
  const [done,        setDone]        = useState(false);
  const [error,       setError]       = useState<string | null>(null);
  const esRef = useRef<EventSource | null>(null);
  const [jobId,       setJobId]       = useState<string | null>(null);
  const [failedCount, setFailedCount] = useState(0);
  const [lastDockError, setLastDockError] = useState<string | null>(null);
  const [failedExamples, setFailedExamples] = useState<{ name?: string; vina_error?: string | null; error?: string | null }[]>([]);
  const [skippedCount, setSkippedCount] = useState(0);
  const [skippedReasons, setSkippedReasons] = useState<Record<string, number>>({});

  // post-run: pose + clinical risk
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [targetIndication, setTargetIndication] = useState(defaultNewIndication);
  const [riskLoading, setRiskLoading] = useState(false);
  const [riskError, setRiskError] = useState<string | null>(null);
  const [risk, setRisk] = useState<Awaited<ReturnType<typeof fetchClinicalRiskAssessment>> | null>(null);
  const [receptorPdbqt, setReceptorPdbqt] = useState<string | null>(null);
  const [posePdbqt, setPosePdbqt] = useState<string | null>(null);
  const [poseError, setPoseError] = useState<string | null>(null);

  // AI Clinical Reports (hypothesis generation for top N hits)
  const TOP_N = 3;
  const [hypotheses, setHypotheses] = useState<(HypothesisReport | null)[]>([]);
  const [hypothesesLoading, setHypothesesLoading] = useState(false);
  const [hypothesesError, setHypothesesError] = useState<string | null>(null);
  const [hypothesesTriggered, setHypothesesTriggered] = useState(false);

  // ── load molecules ──────────────────────────────────────────────────────────

  const loadMolecules = useCallback(
    async (q: string, p: number) => {
      setLoadingMols(true);
      try {
        const data = await fetchMolecules(q, PAGE_SIZE, p * PAGE_SIZE);
        setMolecules(data.molecules);
        setTotalMols(data.total);
      } catch {
        setError("Failed to load molecule library");
      } finally {
        setLoadingMols(false);
      }
    },
    [],
  );

  useEffect(() => { loadMolecules("", 0); }, [loadMolecules]);

  useEffect(() => {
    if (pdbIds.length > 0 && !pdbInput) setPdbInput(pdbIds[0]);
  }, [pdbIds]);

  useEffect(() => {
    // If we can infer it (e.g. Plasmodium targets → Malaria), set a sensible default.
    // Otherwise keep it empty and let the user define the repurposing disease.
    setTargetIndication(defaultNewIndication);
  }, [defaultNewIndication]);

  const handleSearchChange = (q: string) => {
    setSearchQuery(q);
    setPage(0);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => loadMolecules(q, 0), 280);
  };

  // ── sync from ChEMBL ────────────────────────────────────────────────────────

  const startSyncPolling = useCallback(() => {
    if (syncPollTimer.current) clearInterval(syncPollTimer.current);
    lastSavedRef.current = 0;

    syncPollTimer.current = setInterval(async () => {
      try {
        const status = await fetchSyncStatus();
        setSyncStatus(status);

        // Auto-refresh molecule list whenever new molecules have been saved
        if (status.saved > lastSavedRef.current) {
          lastSavedRef.current = status.saved;
          await loadMolecules(searchQuery, 0);
          setPage(0);
        }

        // Stop polling when sync is no longer running
        if (!status.running) {
          clearInterval(syncPollTimer.current!);
          syncPollTimer.current = null;
          setSyncing(false);
        }
      } catch {
        // ignore polling errors
      }
    }, 2000);
  }, [loadMolecules, searchQuery]);

  const handleSync = async () => {
    setSyncing(true);
    setSyncStatus(null);
    try {
      await syncMolecules();
      startSyncPolling();
    } catch (err) {
      setSyncing(false);
      setSyncStatus({ running: false, phase: "error", total: 0, saved: 0, message: err instanceof Error ? err.message : "Sync failed" });
    }
  };

  // ── receptor prep ───────────────────────────────────────────────────────────

  const handlePrepare = async () => {
    if (!pdbInput.trim()) return;
    setPrepStatus("loading");
    setPrepMsg(null);
    setReceptor(null);
    try {
      const result = await prepareReceptor(pdbInput.trim().toUpperCase());
      setReceptor(result);
      setBox(result.binding_box);
      setPrepStatus("done");
      setPrepMsg(result.message);
    } catch (err) {
      setPrepStatus("error");
      setPrepMsg(err instanceof Error ? err.message : "Preparation failed");
    }
  };

  // ── selection ───────────────────────────────────────────────────────────────

  const toggleMol = (name: string) => {
    setSelected((prev) => { const n = new Set(prev); n.has(name) ? n.delete(name) : n.add(name); return n; });
    setSelectAll(false);
  };

  const handleSelectAll = () => {
    setSelectAll((p) => { if (!p) setSelected(new Set()); return !p; });
  };

  // ── screening ───────────────────────────────────────────────────────────────

  const handleStart = async () => {
    if (running) return;
    setRunning(true); setDone(false); setCompleted(0); setLeaderboard([]); setAllResults([]); setError(null);
    setJobId(null);
    setSelectedName(null);
    setRisk(null);
    setRiskError(null);
    setPosePdbqt(null);
    setPoseError(null);
    setFailedCount(0);
    setLastDockError(null);
    setFailedExamples([]);
    setSkippedCount(0);
    setSkippedReasons({});
    setHypotheses([]);
    setHypothesesTriggered(false);
    setHypothesesError(null);
    const names = selectAll ? null : Array.from(selected);
    try {
      const jobId = await startScreening(proteinAccession, names, receptor?.receptor_path, receptor ? box : undefined);
      setJobId(jobId);
      esRef.current?.close();
      esRef.current = streamScreening(
        jobId,
        (ev) => {
          if (ev.event === "started")       {
            setTotal(ev.data.total ?? 0);
            setMethod(ev.data.method ?? "AutoDock Vina");
            if (typeof ev.data.skipped === "number") setSkippedCount(ev.data.skipped);
            if (ev.data.skipped_reasons) setSkippedReasons(ev.data.skipped_reasons);
          }
          else if (ev.event === "result")   {
            setCompleted(ev.data.completed ?? 0);
            if (ev.data.leaderboard) setLeaderboard(ev.data.leaderboard);
            if (typeof ev.data.failed === "number") setFailedCount(ev.data.failed);
            if (ev.data.last_error) setLastDockError(ev.data.last_error);
          }
          else if (ev.event === "complete") {
            setDone(true); setRunning(false);
            const final = ev.data.leaderboard ?? [];
            setLeaderboard(final);
            setAllResults(final);   // store full unfiltered set for FilterDashboard
            if (final.length > 0) setSelectedName(final[0].name);
            if (typeof ev.data.failed === "number") setFailedCount(ev.data.failed);
            if (ev.data.failed_examples) setFailedExamples(ev.data.failed_examples);
            esRef.current?.close();
          }
        },
        () => { setError("Stream error — is the backend running?"); setRunning(false); },
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error");
      setRunning(false);
    }
  };

  // Load receptor pdbqt (once) after preparation succeeds
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!receptor?.pdb_id) return;
      try {
        const txt = await fetchReceptorPdbqt(receptor.pdb_id);
        if (!cancelled) setReceptorPdbqt(txt);
      } catch {
        // ignore viewer-only errors
      }
    })();
    return () => { cancelled = true; };
  }, [receptor?.pdb_id]);

  // Load docked pose for selected molecule (real Vina only)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setPosePdbqt(null);
      setPoseError(null);
      if (!jobId || !selectedName) return;
      if (method.includes("Simulated")) return;
      if (!receptor) return;
      const hit = allResults.find((r) => r.name === selectedName);
      // If the backend didn't save a pose for this ligand, don't request it.
      if (!hit?.pose_path) {
        if (hit?.vina_ok === false && hit?.vina_error) {
          setPoseError(`No pose saved for this ligand: ${hit.vina_error}`);
        } else {
          setPoseError("No pose was saved for this ligand in this job.");
        }
        return;
      }
      try {
        const txt = await fetchDockedPosePdbqt(jobId, selectedName);
        if (!cancelled) setPosePdbqt(txt);
      } catch (e) {
        if (!cancelled) setPoseError(e instanceof Error ? e.message : "Could not fetch pose");
      }
    })();
    return () => { cancelled = true; };
  }, [jobId, selectedName, method, receptor, allResults]);

  // Run Gemma clinical risk assessment for selected molecule
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setRisk(null);
      setRiskError(null);
      if (!done || !selectedName) return;
      const hit = allResults.find((r) => r.name === selectedName);
      if (!hit) return;
      setRiskLoading(true);
      try {
        const r = await fetchClinicalRiskAssessment(hit.name, hit.indication || "", targetIndication);
        if (!cancelled) setRisk(r);
      } catch (e) {
        if (!cancelled) setRiskError(e instanceof Error ? e.message : "Clinical risk assessment failed");
      } finally {
        if (!cancelled) setRiskLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [done, selectedName, allResults, targetIndication]);

  // Generate AI Clinical Reports for the top N hits after screening completes
  const handleGenerateHypotheses = async () => {
    if (hypothesesLoading || allResults.length === 0) return;

    // Top N: exclude PAINS alerts, sort by ΔG ascending (most negative = best)
    const filtered = allResults
      .filter((r) => r.delta_g !== null && !r.pains_alert)
      .sort((a, b) => (a.delta_g ?? 0) - (b.delta_g ?? 0))
      .slice(0, TOP_N);

    if (filtered.length === 0) {
      setHypothesesError("No valid hits after PAINS filter — cannot generate reports.");
      return;
    }

    setHypothesesTriggered(true);
    setHypothesesLoading(true);
    setHypothesesError(null);
    setHypotheses(Array(filtered.length).fill(null));

    const results: (HypothesisReport | null)[] = Array(filtered.length).fill(null);
    let anyError: string | null = null;

    for (let i = 0; i < filtered.length; i++) {
      const hit = filtered[i];
      try {
        const h = await fetchHypothesis(
          proteinAccession,
          hit.name,
          hit.indication || "",
          hit.delta_g!,
        );
        results[i] = h;
        setHypotheses([...results]);
      } catch (e) {
        anyError = e instanceof Error ? e.message : "Hypothesis generation failed";
        results[i] = null;
        setHypotheses([...results]);
      }
    }

    setHypothesesLoading(false);
    if (anyError && results.every((r) => r === null)) {
      setHypothesesError(anyError);
    }
  };

  const activeMolCount = selectAll ? totalMols : selected.size;
  const totalPages = Math.ceil(totalMols / PAGE_SIZE);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>

      {/* ── 1. Receptor Preparation ─────────────────────────────────── */}
      <div className="card">
        <div style={{ marginBottom: "1rem" }}>
          <h2 style={{ marginBottom: "0.25rem" }}>Receptor Preparation</h2>
          <p style={{ fontSize: "0.875rem" }}>
            Enter a PDB ID to automatically download, clean, and convert the protein to a Vina-ready PDBQT.
            The binding site box is auto-detected from the co-crystallised ligand.
          </p>
        </div>

        <div style={{ display: "flex", gap: "0.65rem", alignItems: "flex-end", flexWrap: "wrap", marginBottom: "0.75rem" }}>
          <div style={{ flex: "0 0 auto" }}>
            <div style={{ fontSize: "0.68rem", color: "var(--text-dim)", fontWeight: 600, letterSpacing: "0.07em", textTransform: "uppercase", marginBottom: "0.3rem" }}>PDB ID</div>
            <input
              className="input"
              value={pdbInput}
              onChange={(e) => setPdbInput(e.target.value.toUpperCase())}
              placeholder="e.g. 1IEP"
              maxLength={4}
              disabled={prepStatus === "loading"}
              style={{ width: 90, textTransform: "uppercase", textAlign: "center", letterSpacing: "0.1em" }}
            />
          </div>

          {pdbIds.length > 0 && (
            <div style={{ display: "flex", gap: "0.3rem", flexWrap: "wrap", alignItems: "flex-end", paddingBottom: "0.05rem" }}>
              {pdbIds.slice(0, 5).map((id) => (
                <button
                  key={id}
                  className={`btn btn-ghost btn-sm ${pdbInput === id ? "btn-primary" : ""}`}
                  style={{ fontFamily: "var(--font-mono)" }}
                  onClick={() => setPdbInput(id)}
                >{id}</button>
              ))}
            </div>
          )}

          <button
            className="btn btn-primary"
            onClick={handlePrepare}
            disabled={prepStatus === "loading" || !pdbInput.trim()}
            style={{ alignSelf: "flex-end" }}
          >
            {prepStatus === "loading"
              ? <><div className="spinner" style={{ width: 13, height: 13, borderWidth: 1.5 }} /> Preparing…</>
              : "Prepare Receptor →"}
          </button>
        </div>

        {prepMsg && (
          <div
            className={prepStatus === "error" ? "error-box" : ""}
            style={prepStatus !== "error" ? {
              fontSize: "0.8rem", color: "var(--text-muted)",
              padding: "0.65rem 0.9rem", background: "var(--surface-2)",
              border: "1px solid var(--border)", borderRadius: "var(--radius)",
            } : {}}
          >
            {prepStatus === "done" && <span style={{ marginRight: "0.4rem" }}>✓</span>}
            {prepMsg}
          </div>
        )}

        {receptor && prepStatus === "done" && (
          <div style={{ marginTop: "0.75rem" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "0.5rem" }}>
              <span style={{ fontSize: "0.72rem", fontWeight: 600, color: "var(--text-dim)", letterSpacing: "0.06em", textTransform: "uppercase" }}>Binding Box</span>
              <button
                onClick={() => setBoxOpen((o) => !o)}
                style={{ background: "none", border: "none", fontSize: "0.72rem", color: "var(--text-dim)", cursor: "pointer", fontFamily: "var(--font-sans)" }}
              >{boxOpen ? "▾ hide" : "▸ edit"}</button>
            </div>

            {!boxOpen && (
              <div style={{ fontSize: "0.78rem", fontFamily: "var(--font-mono)", color: "var(--text-muted)", background: "var(--surface-2)", padding: "0.5rem 0.9rem", borderRadius: "var(--radius)", border: "1px solid var(--border)" }}>
                centre ({box.center_x}, {box.center_y}, {box.center_z}) · size {box.size_x}×{box.size_y}×{box.size_z} Å
                {receptor.ligand_name && <span style={{ color: "var(--text-dim)", marginLeft: "0.75rem" }}>ref ligand: {receptor.ligand_name}</span>}
              </div>
            )}

            {boxOpen && (
              <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                <BoxField label="cx" value={box.center_x} onChange={(v) => setBox((b) => ({ ...b, center_x: v }))} />
                <BoxField label="cy" value={box.center_y} onChange={(v) => setBox((b) => ({ ...b, center_y: v }))} />
                <BoxField label="cz" value={box.center_z} onChange={(v) => setBox((b) => ({ ...b, center_z: v }))} />
                <BoxField label="sx" value={box.size_x}   onChange={(v) => setBox((b) => ({ ...b, size_x: v }))} />
                <BoxField label="sy" value={box.size_y}   onChange={(v) => setBox((b) => ({ ...b, size_y: v }))} />
                <BoxField label="sz" value={box.size_z}   onChange={(v) => setBox((b) => ({ ...b, size_z: v }))} />
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── 2. Molecule selector + screening ────────────────────────── */}
      <div className="card">
        <div style={{ marginBottom: "1rem" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", marginBottom: "0.25rem" }}>
            <h2>Virtual Screening</h2>
            {receptor
              ? <span className="tag tag-viable" style={{ fontSize: "0.68rem" }}>Real Vina · {receptor.pdb_id}</span>
              : <span className="tag tag-outline" style={{ fontSize: "0.68rem" }}>No receptor prepared</span>}
          </div>
          <p style={{ fontSize: "0.875rem" }}>
            {receptor
              ? `Docking against prepared receptor ${receptor.pdb_id}. Workers run AutoDock Vina in parallel.`
              : "Prepare a receptor above before running screening. AutoDock Vina and Open Babel must be installed on PATH."}
          </p>
        </div>

        {error && <div className="error-box" style={{ marginBottom: "1rem" }}>{error}</div>}

        {/* Molecule library (hidden while running/done) */}
        {!running && !done && (
          <div style={{ marginBottom: "1.25rem" }}>
            {/* Library header */}
            <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", marginBottom: "0.65rem", flexWrap: "wrap" }}>
              <div className="section-label" style={{ margin: 0 }}>
                Molecule Library
                <span style={{ marginLeft: "0.4rem", fontWeight: 400, color: "var(--text-muted)" }}>
                  {loadingMols ? "…" : `${totalMols.toLocaleString()} approved drugs`}
                </span>
              </div>

              <div style={{ flex: 1 }} />

              {/* Search */}
              <input
                className="input"
                placeholder="Search by name or indication…"
                value={searchQuery}
                onChange={(e) => handleSearchChange(e.target.value)}
                style={{ width: 230, fontSize: "0.8rem", padding: "0.3rem 0.65rem" }}
              />

              {/* Select all */}
              <button className="btn btn-ghost btn-sm" onClick={handleSelectAll}>
                {selectAll ? "Deselect All" : "Select All"}
              </button>

              {/* Sync from ChEMBL */}
              <button
                className="btn btn-ghost btn-sm"
                onClick={handleSync}
                disabled={syncing}
                title="Pull the latest FDA-approved small molecules from ChEMBL"
              >
                {syncing
                  ? <><div className="spinner" style={{ width: 11, height: 11, borderWidth: 1.5 }} /> Syncing…</>
                  : "↻ Sync ChEMBL"}
              </button>
            </div>

            {syncStatus && (
              <div style={{
                fontSize: "0.78rem",
                color: syncStatus.phase === "error" ? "var(--error)" : "var(--text-muted)",
                marginBottom: "0.65rem",
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
              }}>
                {syncStatus.running && (
                  <div className="spinner" style={{ width: 10, height: 10, borderWidth: 1.5, flexShrink: 0 }} />
                )}
                {syncStatus.phase === "fetching"  && `Fetching from ChEMBL… (${syncStatus.total} drugs found)`}
                {syncStatus.phase === "enriching" && `${syncStatus.saved.toLocaleString()} molecules saved — adding indications…`}
                {syncStatus.phase === "done"       && `✓ ${syncStatus.message}`}
                {syncStatus.phase === "error"      && syncStatus.message}
              </div>
            )}

            {/* Molecule grid */}
            <div className="mol-grid">
              {loadingMols
                ? Array.from({ length: 12 }).map((_, i) => (
                    <div key={i} className="mol-item" style={{ opacity: 0.35, pointerEvents: "none" }}>
                      <div className="mol-name" style={{ background: "var(--border)", borderRadius: 3, color: "transparent", width: "70%" }}>…</div>
                      <div className="mol-indication" style={{ marginTop: 4, background: "var(--border)", borderRadius: 3, color: "transparent", width: "50%" }}>…</div>
                    </div>
                  ))
                : molecules.map((mol) => {
                    const active = selectAll || selected.has(mol.name);
                    return (
                      <div
                        key={mol.name}
                        className={`mol-item ${active ? "selected" : ""}`}
                        onClick={() => !selectAll && toggleMol(mol.name)}
                        style={{ opacity: active ? 1 : 0.45 }}
                      >
                        <div className="mol-name">{mol.name}</div>
                        {mol.indication && <div className="mol-indication">{mol.indication}</div>}
                        <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.4rem", fontSize: "0.68rem", fontFamily: "var(--font-mono)", color: "var(--text-dim)" }}>
                          {mol.mol_weight != null && <span>{mol.mol_weight.toFixed(0)} Da</span>}
                          {mol.mol_weight != null && mol.logp != null && <span>·</span>}
                          {mol.logp != null && <span>logP {mol.logp}</span>}
                        </div>
                      </div>
                    );
                  })}
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginTop: "0.75rem", justifyContent: "center" }}>
                <button
                  className="btn btn-ghost btn-sm"
                  disabled={page === 0 || loadingMols}
                  onClick={() => { const p = page - 1; setPage(p); loadMolecules(searchQuery, p); }}
                >← Prev</button>
                <span style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                  {page + 1} / {totalPages} &nbsp;·&nbsp; showing {molecules.length.toLocaleString()} of {totalMols.toLocaleString()}
                </span>
                <button
                  className="btn btn-ghost btn-sm"
                  disabled={page >= totalPages - 1 || loadingMols}
                  onClick={() => { const p = page + 1; setPage(p); loadMolecules(searchQuery, p); }}
                >Next →</button>
              </div>
            )}
          </div>
        )}

        {/* Action row */}
        <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
          {!done ? (
            <>
              <button
                className="btn btn-primary"
                onClick={handleStart}
                disabled={running || activeMolCount === 0}
              >
                {running
                  ? <><div className="spinner" style={{ width: 14, height: 14, borderWidth: 1.5 }} /> Screening…</>
                  : `Run Screening (${activeMolCount.toLocaleString()} compounds) →`}
              </button>
              {running && (
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={() => { esRef.current?.close(); setRunning(false); }}
                >Stop</button>
              )}
            </>
          ) : (
            <button
              className="btn btn-ghost"
              onClick={() => { setDone(false); setLeaderboard([]); setAllResults([]); setCompleted(0); }}
            >← New Screening</button>
          )}
        </div>

        {/* Live leaderboard — shown while running */}
        {(running || (!done && leaderboard.length > 0)) && (
          <div style={{ marginTop: "1.5rem" }}>
            <Leaderboard results={leaderboard} total={total} completed={completed} running={running} method={method} />
            {(failedCount > 0 || lastDockError) && (
              <div style={{ marginTop: "0.75rem", fontSize: "0.78rem", color: "var(--text-dim)" }}>
                {failedCount > 0 && <span>{failedCount} ligands failed to dock. </span>}
                {lastDockError && <span>Latest error: {lastDockError}</span>}
              </div>
            )}
            {skippedCount > 0 && (
              <div style={{ marginTop: "0.35rem", fontSize: "0.78rem", color: "var(--text-dim)" }}>
                {skippedCount} molecules skipped before docking (real-only filter).
              </div>
            )}
          </div>
        )}

        {/* Filter dashboard — shown after completion */}
        {done && allResults.length > 0 && (
          <div style={{ marginTop: "1.5rem" }}>
            <FilterDashboard allResults={allResults} total={total} method={method} />

            {/* ── AI Clinical Reports (Gemma 4 Lead Chemist Analysis) ─────── */}
            <div style={{ marginTop: "1.25rem", display: "flex", flexDirection: "column", gap: "1.25rem" }}>

              {/* ── Section A: hypothesis generation ─────────────────────── */}
              <div className="card" style={{ padding: "1rem" }}>
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap", marginBottom: "0.9rem" }}>
                  <div>
                    <h3 style={{ marginBottom: "0.3rem" }}>AI Clinical Report — Lead Chemist Analysis</h3>
                    <p style={{ fontSize: "0.82rem", maxWidth: 600 }}>
                      Gemma 4 acts as your Lead Medicinal Chemist: for each top hit it explains
                      <strong> why the scaffold fits</strong>,
                      flags <strong>on-target toxicity risks</strong> for the new patient population,
                      and proposes a <strong>bioisosteric modification</strong> to decouple the original
                      mechanism from the new binding affinity.
                    </p>
                  </div>
                  {!hypothesesTriggered && (
                    <button
                      className="btn btn-primary"
                      onClick={handleGenerateHypotheses}
                      disabled={hypothesesLoading || allResults.length === 0}
                      style={{ flexShrink: 0 }}
                    >
                      Generate Reports (Top {TOP_N}) →
                    </button>
                  )}
                </div>

                {hypothesesLoading && hypotheses.every((h) => h === null) && (
                  <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", padding: "0.75rem 0" }}>
                    <div className="spinner" />
                    <span style={{ fontSize: "0.82rem", color: "var(--text-dim)" }}>
                      Gemma 4 is analyzing hits — generating hypotheses sequentially…
                    </span>
                  </div>
                )}

                {hypothesesError && (
                  <div className="error-box">{hypothesesError}</div>
                )}

                {hypotheses.length > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}>
                    {hypotheses.map((h, i) =>
                      h ? (
                        <ClinicalReportCard key={h.drug_name} report={h} rank={i + 1} />
                      ) : hypothesesLoading ? (
                        <div key={i} style={{
                          border: "1px solid var(--border)", borderRadius: "var(--radius)",
                          padding: "0.9rem 1rem", display: "flex", alignItems: "center", gap: "0.75rem",
                          background: "var(--surface-2)",
                        }}>
                          <div className="spinner" style={{ width: 14, height: 14, borderWidth: 1.5 }} />
                          <span style={{ fontSize: "0.8rem", color: "var(--text-dim)" }}>Analyzing hit #{i + 1}…</span>
                        </div>
                      ) : null
                    )}
                    {hypothesesTriggered && !hypothesesLoading && (
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={handleGenerateHypotheses}
                        style={{ alignSelf: "flex-start", marginTop: "0.25rem" }}
                      >
                        ↻ Regenerate Reports
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* ── Section B: drill-down single-molecule safety check ────── */}
              <div className="card" style={{ padding: "1rem" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
                  <div>
                    <h3 style={{ marginBottom: "0.25rem" }}>Drill-Down Safety Check</h3>
                    <p style={{ fontSize: "0.82rem" }}>
                      Select any hit and provide a target disease — Gemma 4 flags acute on-target toxicity.
                    </p>
                  </div>
                  <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
                    <span style={{ fontSize: "0.72rem", fontWeight: 600, color: "var(--text-dim)", letterSpacing: "0.06em", textTransform: "uppercase" }}>
                      Proposed disease to treat
                    </span>
                    <input
                      className="input"
                      value={targetIndication}
                      onChange={(e) => setTargetIndication(e.target.value)}
                      style={{ width: 180, padding: "0.35rem 0.6rem", fontSize: "0.8rem", fontFamily: "var(--font-sans)" }}
                      placeholder="e.g. Spinal Muscular Atrophy"
                    />
                  </div>
                </div>

                <Leaderboard
                  results={allResults.slice(0, 15)}
                  total={total}
                  completed={total}
                  running={false}
                  method={method}
                  filteredTotal={allResults.slice(0, 15).length}
                  selectedName={selectedName ?? undefined}
                  onSelectMolecule={(n) => setSelectedName(n)}
                />

                {riskLoading && (
                  <div style={{ marginTop: "0.9rem", display: "flex", alignItems: "center", gap: "0.75rem" }}>
                    <div className="spinner" />
                    <span style={{ fontSize: "0.82rem", color: "var(--text-dim)" }}>Gemma is assessing clinical risk…</span>
                  </div>
                )}

                {riskError && <div className="error-box" style={{ marginTop: "0.9rem" }}>{riskError}</div>}

                {risk && (
                  <div style={{ marginTop: "0.9rem" }}>
                    {risk.risk_level === "high" && (
                      <div className="error-box" style={{ borderColor: "#e8c8c8" }}>
                        <strong>Clinical Contraindication Warning:</strong> {risk.contraindication_warning}
                        <div style={{ marginTop: "0.4rem", fontSize: "0.78rem", color: "var(--text-dim)" }}>
                          Model: {risk.model_used} {risk.ai_generated ? "(AI)" : ""}
                        </div>
                      </div>
                    )}
                    <div style={{ marginTop: "0.75rem", padding: "0.75rem 0.9rem", border: "1px solid var(--border)", borderRadius: "var(--radius)", background: "var(--surface-2)" }}>
                      <div className="section-label" style={{ marginBottom: "0.35rem" }}>Most severe acute risk</div>
                      <div style={{ fontSize: "0.9rem", color: "var(--text)", fontWeight: 600 }}>{risk.most_severe_acute_risk}</div>
                      <div style={{ marginTop: "0.5rem", fontSize: "0.82rem", color: "var(--text-muted)" }}>{risk.plain_language_summary}</div>
                      <div style={{ marginTop: "0.5rem", fontSize: "0.82rem", color: "var(--text-muted)" }}>
                        <strong>Mechanism:</strong> {risk.mechanism_link}
                      </div>
                      <div style={{ marginTop: "0.5rem", fontSize: "0.82rem", color: "var(--text-muted)" }}>
                        <strong>Therapeutic window:</strong> {risk.therapeutic_window_impact}
                      </div>
                      {risk.what_to_monitor?.length > 0 && (
                        <div style={{ marginTop: "0.6rem" }}>
                          <div className="section-label" style={{ marginBottom: "0.25rem" }}>What to monitor</div>
                          <ul style={{ marginLeft: "1rem", color: "var(--text-muted)", fontSize: "0.82rem", lineHeight: 1.6 }}>
                            {risk.what_to_monitor.slice(0, 8).map((item, i) => (
                              <li key={i}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                    {(risk.most_severe_acute_risk.toLowerCase().includes("hypogly") || risk.contraindication_warning.toLowerCase().includes("hypogly")) && (
                      <div style={{ marginTop: "0.9rem" }}>
                        <HypoglycemiaRiskWidget />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* ── Section C: 3D pose viewer ─────────────────────────────── */}
              {receptorPdbqt && posePdbqt && (
                <DockingPoseViewer
                  receptorPdbqt={receptorPdbqt}
                  ligandPosePdbqt={posePdbqt}
                  title="Binding-site verification (active vs. allosteric)"
                />
              )}

              {poseError && (
                <div className="card" style={{ padding: "1rem" }}>
                  <div className="error-box">
                    {poseError}
                    <div style={{ marginTop: "0.4rem", fontSize: "0.78rem", color: "var(--text-dim)" }}>
                      Pose overlay requires real AutoDock Vina docking (not simulation) and a prepared receptor.
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {done && allResults.length === 0 && failedCount > 0 && (
          <div style={{ marginTop: "1.5rem" }} className="card">
            <h2 style={{ marginBottom: "0.35rem" }}>No successful dockings</h2>
            <p style={{ fontSize: "0.85rem" }}>
              In real-only mode, we only display results when Vina successfully docks a ligand. {failedCount} ligands failed.
            </p>
            {failedExamples.length > 0 && (
              <div style={{ marginTop: "0.75rem" }}>
                <div className="section-label">Examples</div>
                <ul style={{ marginLeft: "1.1rem", color: "var(--text-muted)", fontSize: "0.82rem", lineHeight: 1.6 }}>
                  {failedExamples.map((f, i) => (
                    <li key={i}>
                      <strong>{f.name ?? "unknown"}</strong>: {(f.vina_error || f.error || "Unknown error")}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div style={{ marginTop: "0.75rem", fontSize: "0.82rem", color: "var(--text-dim)" }}>
              Common fixes: choose smaller ligands, increase OpenBabel timeout, or reduce `--best` conformer search for very large molecules.
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
