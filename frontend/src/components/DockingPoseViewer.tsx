import React, { useEffect, useRef, useState } from "react";

declare global {
  interface Window {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    molstar?: any;
  }
}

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

interface Props {
  receptorPdbqt: string;
  ligandPosePdbqt: string;
  title?: string;
}

export default function DockingPoseViewer({ receptorPdbqt, ligandPosePdbqt, title }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const viewerRef = useRef<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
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

        // Clear previous state if possible
        try { viewerRef.current?.plugin?.clear?.(); } catch { /* ignore */ }

        // Load receptor and pose from in-memory data.
        // Mol* Viewer wrapper supports loadStructureFromData in recent builds.
        if (typeof viewerRef.current.loadStructureFromData === "function") {
          await viewerRef.current.loadStructureFromData(receptorPdbqt, "pdbqt");
          await viewerRef.current.loadStructureFromData(ligandPosePdbqt, "pdbqt");
        } else {
          // Fallback: load as raw PDBQT via internal builders (best-effort)
          const plugin = viewerRef.current.plugin;
          const data1 = await plugin.builders.data.rawData({ data: receptorPdbqt }, { state: { isGhost: true } });
          await plugin.builders.structure.parseTrajectory(data1, "pdbqt");
          const data2 = await plugin.builders.data.rawData({ data: ligandPosePdbqt }, { state: { isGhost: true } });
          await plugin.builders.structure.parseTrajectory(data2, "pdbqt");
        }

        if (!cancelled) setLoading(false);
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Failed to load docking pose");
          setLoading(false);
        }
      }
    })();

    return () => { cancelled = true; };
  }, [receptorPdbqt, ligandPosePdbqt]);

  return (
    <div className="card" style={{ padding: "1rem" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", marginBottom: "0.75rem", flexWrap: "wrap" }}>
        <div>
          <div className="section-label" style={{ margin: 0, marginBottom: "0.1rem" }}>
            {title ?? "Docked pose"}
          </div>
          <div style={{ fontSize: "0.72rem", color: "var(--text-dim)" }}>
            Mol* · receptor + Vina ligand pose (.pdbqt)
          </div>
        </div>
      </div>

      <div id="mol-viewer-container" style={{ position: "relative" }}>
        <div ref={containerRef} style={{ width: "100%", height: "100%" }} />
        {loading && (
          <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", gap: "0.75rem", pointerEvents: "none", background: "rgba(240,240,240,0.8)" }}>
            <div className="spinner" />
            <span style={{ fontSize: "0.82rem", color: "var(--text-dim)" }}>Loading pose…</span>
          </div>
        )}
        {error && !loading && (
          <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", padding: "1rem" }}>
            <div className="error-box" style={{ maxWidth: 620 }}>
              {error}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

