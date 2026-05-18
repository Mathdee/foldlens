import React, { useState } from "react";
import type { ProteinResponse } from "../api/client";

interface Props {
  data: ProteinResponse;
}

function BriefSection({ title, content }: { title: string; content: string }) {
  return (
    <div className="brief-section">
      <h3>{title}</h3>
      <p>{content}</p>
    </div>
  );
}

function StatPill({ label, value }: { label: string; value: string | number }) {
  return (
    <div
      style={{
        border: "1px solid var(--border)",
        borderRadius: "var(--radius)",
        padding: "0.65rem 1rem",
        minWidth: 110,
        flex: "1 1 110px",
      }}
    >
      <div style={{ fontSize: "0.68rem", color: "var(--text-dim)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.07em", marginBottom: "0.3rem" }}>
        {label}
      </div>
      <div style={{ fontSize: "0.95rem", color: "var(--text)", fontWeight: 600, fontFamily: "var(--font-mono)" }}>
        {value}
      </div>
    </div>
  );
}

export default function ProteinBrief({ data }: Props) {
  const [tab, setTab] = useState<"brief" | "literature" | "raw">("brief");
  const { brief, db_data, accession, pdb_ids } = data;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { uniprot, clinvar, chembl, pubmed } = db_data as any;

  return (
    <div className="card">
      {/* Header */}
      <div style={{ marginBottom: "1.25rem" }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", marginBottom: "0.3rem" }}>
              <h2 style={{ fontSize: "1.2rem" }}>{uniprot.protein_name}</h2>
              {brief.ai_generated && (
                <span className="tag tag-ai">Gemma · {brief.model_used}</span>
              )}
              {!brief.ai_generated && (
                <span className="tag tag-outline">Deterministic</span>
              )}
            </div>
            <div style={{ display: "flex", gap: "0.75rem", fontSize: "0.8rem", color: "var(--text-dim)", flexWrap: "wrap" }}>
              <span className="mono">{accession}</span>
              <span>·</span>
              <span style={{ fontFamily: "var(--font-mono)" }}>{uniprot.gene_name}</span>
              <span>·</span>
              <span style={{ fontStyle: "italic" }}>{uniprot.organism}</span>
              {pdb_ids.length > 0 && (
                <>
                  <span>·</span>
                  <span>{pdb_ids.length} PDB structure{pdb_ids.length !== 1 ? "s" : ""}</span>
                </>
              )}
            </div>
          </div>

          {/* Keywords */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem", justifyContent: "flex-end" }}>
            {uniprot.keywords.slice(0, 6).map((kw: string) => (
              <span key={kw} className="tag tag-outline">{kw}</span>
            ))}
          </div>
        </div>
      </div>

      {/* Stats row */}
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "1.25rem" }}>
        {clinvar.total_pathogenic_variants > 0 && (
          <StatPill label="Pathogenic Variants" value={clinvar.total_pathogenic_variants.toLocaleString()} />
        )}
        {clinvar.note && (
          <div style={{ display: "flex", alignItems: "center", padding: "0.65rem 1rem", border: "1px solid var(--border)", borderRadius: "var(--radius)", fontSize: "0.75rem", color: "var(--text-dim)", flex: "1 1 200px" }}>
            {clinvar.note}
          </div>
        )}
        <StatPill label="Bioactivities" value={chembl.total_bioactivities.toLocaleString()} />
        <StatPill label="ChEMBL ID" value={chembl.chembl_id ?? "—"} />
        {pubmed?.total_papers > 0 && (
          <StatPill label="PubMed Papers" value={pubmed.total_papers.toLocaleString()} />
        )}
      </div>

      {/* Tabs */}
      <div className="tabs">
        <button className={`tab-btn ${tab === "brief" ? "active" : ""}`} onClick={() => setTab("brief")}>
          Protein Brief
        </button>
        {pubmed?.total_papers > 0 && (
          <button className={`tab-btn ${tab === "literature" ? "active" : ""}`} onClick={() => setTab("literature")}>
            Literature ({pubmed.total_papers})
          </button>
        )}
        <button className={`tab-btn ${tab === "raw" ? "active" : ""}`} onClick={() => setTab("raw")}>
          Raw Data
        </button>
      </div>

      {tab === "brief" && (
        <>
          <BriefSection title="Overview" content={brief.summary} />
          <BriefSection title="Biological Role" content={brief.biological_role} />
          <BriefSection title="Disease Relevance" content={brief.disease_relevance} />
          {brief.suggested_indication && brief.suggested_indication.toLowerCase() !== "unknown" && (
            <div className="brief-section">
              <h3>Suggested Indication</h3>
              <p>
                <strong>{brief.suggested_indication}</strong>
                {brief.suggested_indication_rationale ? ` — ${brief.suggested_indication_rationale}` : ""}
              </p>
            </div>
          )}
          <BriefSection title="Drug Discovery Context" content={brief.drug_discovery_context} />
          <BriefSection title="Druggability Assessment" content={brief.druggability_assessment} />

          {/* Citations */}
          <div style={{ marginTop: "1rem" }}>
            <div className="section-label">Sources</div>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
              {brief.citations.map((cit) => (
                <div key={cit.source} style={{ display: "flex", alignItems: "center", gap: "0.65rem" }}>
                  <span className="source-badge">{cit.source}</span>
                  <a
                    href={cit.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="citation-link"
                  >
                    {cit.url}
                  </a>
                  <span style={{ fontSize: "0.72rem", color: "var(--text-dim)" }}>— {cit.note}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {tab === "literature" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem", marginTop: "0.5rem" }}>
          {pubmed?.articles?.length > 0 ? (
            <>
              <p style={{ fontSize: "0.82rem", color: "var(--text-dim)", margin: 0 }}>
                Top {pubmed.articles.length} results from PubMed — used as RAG context for the Protein Brief.
              </p>
              {pubmed.articles.map((a: { pmid: string; title: string; year: string; abstract: string; url: string }) => (
                <div key={a.pmid} style={{ border: "1px solid var(--border)", borderRadius: "var(--radius)", padding: "1rem" }}>
                  <div style={{ display: "flex", gap: "0.65rem", alignItems: "baseline", marginBottom: "0.4rem", flexWrap: "wrap" }}>
                    <a href={a.url} target="_blank" rel="noopener noreferrer" className="citation-link" style={{ fontWeight: 600, fontSize: "0.88rem" }}>
                      {a.title}
                    </a>
                    <span className="tag tag-outline" style={{ fontSize: "0.65rem", flexShrink: 0 }}>{a.year}</span>
                    <span style={{ fontSize: "0.68rem", color: "var(--text-dim)", fontFamily: "var(--font-mono)" }}>PMID:{a.pmid}</span>
                  </div>
                  {a.abstract && (
                    <p style={{ fontSize: "0.78rem", color: "var(--text-muted)", margin: 0, lineHeight: 1.6 }}>
                      {a.abstract}
                    </p>
                  )}
                </div>
              ))}
            </>
          ) : (
            <p style={{ fontSize: "0.82rem", color: "var(--text-dim)", margin: 0 }}>
              PubMed found {pubmed?.total_papers ?? 0} papers but abstracts could not be loaded (NCBI rate limit).
            </p>
          )}
          {pubmed?.citation_url && (
            <a href={pubmed.citation_url} target="_blank" rel="noopener noreferrer" className="citation-link" style={{ fontSize: "0.78rem" }}>
              View all {pubmed?.total_papers ?? 0} results on PubMed →
            </a>
          )}
        </div>
      )}

      {tab === "raw" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          <RawSection title="UniProt" data={uniprot} />
          <RawSection title="ClinVar" data={clinvar} />
          <RawSection title="ChEMBL" data={chembl} />
          {pubmed && <RawSection title="PubMed" data={pubmed} />}
        </div>
      )}
    </div>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function RawSection({ title, data }: { title: string; data: any }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ border: "1px solid var(--border)", borderRadius: "var(--radius)", overflow: "hidden" }}>
      <button
        onClick={() => setOpen((o) => !o)}
        style={{
          width: "100%",
          background: "var(--surface-2)",
          border: "none",
          borderBottom: open ? "1px solid var(--border)" : "none",
          padding: "0.65rem 1rem",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          cursor: "pointer",
          color: "var(--text-muted)",
          fontSize: "0.82rem",
          fontFamily: "var(--font-sans)",
        }}
      >
        <span style={{ fontFamily: "var(--font-mono)", fontSize: "0.78rem" }}>{title}</span>
        <span style={{ color: "var(--text-dim)" }}>{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <pre
          style={{
            padding: "1rem",
            fontSize: "0.72rem",
            fontFamily: "var(--font-mono)",
            color: "var(--text-muted)",
            overflowX: "auto",
            lineHeight: 1.6,
            margin: 0,
          }}
        >
          {JSON.stringify(data, null, 2)}
        </pre>
      )}
    </div>
  );
}
