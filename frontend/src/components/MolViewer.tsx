import React, { useEffect, useMemo, useRef, useState } from "react";

interface Props {
  pdbIds: string[];
  proteinName: string;
}

declare global {
  interface Window {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    molstar?: any;
  }
}

type MolStarViewerInstance = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  loadPdb: (id: string) => Promise<any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dispose?: () => void;
};

const MOLSTAR_VERSION = "5.7.0";

let molstarPromise: Promise<void> | null = null;
function loadMolstar(): Promise<void> {
  if (molstarPromise) return molstarPromise;
  molstarPromise = new Promise((resolve, reject) => {
    if (window.molstar?.Viewer) { resolve(); return; }

    const existingCss = document.querySelector<HTMLLinkElement>('link[data-molstar="css"]');
    if (!existingCss) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = `https://cdn.jsdelivr.net/npm/molstar@${MOLSTAR_VERSION}/build/viewer/molstar.css`;
      link.setAttribute("data-molstar", "css");
      document.head.appendChild(link);
    }

    const s = document.createElement("script");
    s.src = `https://cdn.jsdelivr.net/npm/molstar@${MOLSTAR_VERSION}/build/viewer/molstar.js`;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Failed to load Mol* (molstar) viewer"));
    document.head.appendChild(s);
  });
  return molstarPromise;
}

export default function MolViewer({ pdbIds, proteinName }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<MolStarViewerInstance | null>(null);

  const [activePdb, setActivePdb] = useState<string>(pdbIds[0] ?? "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pdbChoices = useMemo(() => pdbIds.slice(0, 5), [pdbIds]);

  useEffect(() => {
    if (!activePdb) return;
    let cancelled = false;

    (async () => {
      try {
        setError(null);
        setLoading(true);
        await loadMolstar();
        if (cancelled || !containerRef.current) return;

        if (!viewerRef.current) {
          containerRef.current.innerHTML = "";
          viewerRef.current = await window.molstar.Viewer.create(containerRef.current, {
            layoutIsExpanded: false,
            layoutShowControls: false,
            layoutShowRemoteState: false,
            layoutShowSequence: true,
            layoutShowLog: false,
            layoutShowLeftPanel: false,
            layoutShowRightPanel: false,
          });
        }

        const viewer = viewerRef.current;
        if (!viewer) throw new Error("Mol* viewer not initialized");
        await viewer.loadPdb(activePdb);
        if (!cancelled) setLoading(false);
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Failed to load structure");
          setLoading(false);
        }
      }
    })();

    return () => { cancelled = true; };
  }, [activePdb]);

  if (pdbIds.length === 0) {
    return (
      <div className="card" style={{ height: 260, display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: "0.75rem" }}>
        <svg width="40" height="40" viewBox="0 0 40 40" fill="none" opacity={0.25}>
          <circle cx="20" cy="20" r="18" stroke="var(--text)" strokeWidth="2" />
          <circle cx="20" cy="20" r="8" stroke="var(--text)" strokeWidth="2" />
          <circle cx="20" cy="20" r="2" fill="var(--text)" />
        </svg>
        <p style={{ textAlign: "center", fontSize: "0.82rem" }}>
          No PDB structures found for {proteinName}
        </p>
      </div>
    );
  }

  return (
    <div className="card" style={{ padding: "1rem" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.75rem" }}>
        <div>
          <div className="section-label" style={{ margin: 0, marginBottom: "0.1rem" }}>3D Structure</div>
          <div style={{ fontSize: "0.72rem", color: "var(--text-dim)" }}>
            Mol* · RCSB PDB
          </div>
        </div>
        <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", alignItems: "center" }}>
          {pdbChoices.map((id) => (
            <button
              key={id}
              onClick={() => setActivePdb(id)}
              title={`Load ${id}`}
              style={{
                padding: "0.25rem 0.6rem",
                fontSize: "0.72rem",
                fontFamily: "var(--font-mono)",
                fontWeight: activePdb === id ? 600 : 400,
                background: activePdb === id ? "var(--text)" : "transparent",
                color: activePdb === id ? "var(--bg)" : "var(--text-muted)",
                border: "1px solid " + (activePdb === id ? "var(--text)" : "var(--border)"),
                borderRadius: "var(--radius)",
                cursor: "pointer",
              }}
            >
              {id}
            </button>
          ))}
          <a
            href={`https://www.rcsb.org/structure/${activePdb}`}
            target="_blank"
            rel="noopener noreferrer"
            title="Open on RCSB PDB"
            style={{
              padding: "0.25rem 0.6rem",
              fontSize: "0.72rem",
              color: "var(--text-muted)",
              textDecoration: "none",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              fontFamily: "var(--font-mono)",
            }}
          >
            RCSB ↗
          </a>
        </div>
      </div>

      <div id="mol-viewer-container" style={{ position: "relative" }}>
        <div ref={containerRef} style={{ width: "100%", height: "100%" }} />
        {loading && (
          <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", gap: "0.75rem", pointerEvents: "none", background: "rgba(240,240,240,0.8)" }}>
            <div className="spinner" />
            <span style={{ fontSize: "0.82rem", color: "var(--text-dim)" }}>Loading {activePdb}…</span>
          </div>
        )}
        {error && !loading && (
          <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", padding: "1rem" }}>
            <div className="error-box" style={{ maxWidth: 520 }}>
              Could not load {activePdb}: {error}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
