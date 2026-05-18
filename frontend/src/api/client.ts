const BASE = "/api";

export interface UniProtData {
  source: string;
  accession: string;
  gene_name: string;
  protein_name: string;
  organism: string;
  function: string;
  keywords: string[];
  citation_url: string;
}

export interface ClinVarData {
  source: string;
  gene_name: string;
  total_pathogenic_variants: number;
  example_variants: string[];
  citation_url: string;
}

export interface ChEMBLData {
  source: string;
  chembl_id: string | null;
  target_type: string | null;
  approved_drugs: { name: string; chembl_id: string }[];
  total_bioactivities: number;
  citation_url: string;
}

export interface Citation {
  source: string;
  url: string;
  note: string;
}

export interface ProteinBrief {
  summary: string;
  biological_role: string;
  disease_relevance: string;
  suggested_indication: string;
  suggested_indication_rationale: string;
  drug_discovery_context: string;
  druggability_assessment: string;
  citations: Citation[];
  model_used: string;
  ai_generated: boolean;
}

export interface ProteinResponse {
  accession: string;
  db_data: {
    uniprot: UniProtData;
    clinvar: ClinVarData;
    chembl: ChEMBLData;
  };
  brief: ProteinBrief;
  pdb_ids: string[];
}

export interface Molecule {
  name: string;
  smiles: string;
  mol_weight: number;
  logp: number;
  rotatable_bonds: number;
  indication: string;
}

export interface DockingResult {
  name:             string;
  smiles:           string;
  mol_weight:       number | null;
  logp:             number | null;
  rotatable_bonds?: number | null;
  indication:       string;
  chembl_id?:       string;
  delta_g:          number | null;
  elapsed_s:        number;
  method:           string;
  pains_alert?:     boolean;
  pose_path?:       string | null;
  vina_ok?:         boolean;
  vina_error?:      string | null;
  rank?:            number;
  viable?:          boolean;
  error?:           string;
}

export interface ScreenEvent {
  event: string;
  data: {
    total?: number;
    workers?: number;
    method?: string;
    skipped?: number;
    skipped_reasons?: Record<string, number>;
    latest?: DockingResult;
    completed?: number;
    leaderboard?: DockingResult[];
    total_docked?: number;
    viable_hits?: number;
    job_id?: string;
    failed?: number;
    last_error?: string | null;
    failed_examples?: { name?: string; vina_error?: string | null; error?: string | null }[];
  };
}

export async function fetchProtein(accession: string): Promise<ProteinResponse> {
  const resp = await fetch(`${BASE}/protein/${accession}`);
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: resp.statusText }));
    throw new Error(err.detail ?? "Failed to fetch protein data");
  }
  return resp.json();
}

export interface MoleculeListResponse {
  molecules: Molecule[];
  count: number;
  total: number;
}

export async function fetchMolecules(
  search = "",
  limit  = 200,
  offset = 0,
): Promise<MoleculeListResponse> {
  const params = new URLSearchParams({
    search,
    limit:  String(limit),
    offset: String(offset),
  });
  const resp = await fetch(`${BASE}/molecules?${params}`);
  if (!resp.ok) throw new Error("Failed to fetch molecules");
  return resp.json();
}

export async function syncMolecules(): Promise<{ message: string }> {
  const resp = await fetch(`${BASE}/molecules/sync`, { method: "POST" });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: resp.statusText }));
    throw new Error(err.detail ?? "Sync failed");
  }
  return resp.json();
}

export interface SyncStatus {
  running: boolean;
  phase: "idle" | "fetching" | "enriching" | "done" | "error";
  total: number;
  saved: number;
  message: string;
}

export async function fetchSyncStatus(): Promise<SyncStatus> {
  const resp = await fetch(`${BASE}/molecules/sync-status`);
  if (!resp.ok) throw new Error("Failed to fetch sync status");
  return resp.json();
}

export async function startScreening(
  protein_accession: string,
  molecule_names: string[] | null,
  receptor_path?: string,
  binding_box?: BindingBox,
): Promise<string> {
  const resp = await fetch(`${BASE}/screen`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ protein_accession, molecule_names, receptor_path, binding_box, max_mw: 650 }),
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: resp.statusText }));
    throw new Error(err.detail ?? "Failed to start screening job");
  }
  const data = await resp.json();
  return data.job_id;
}

export interface BindingBox {
  center_x: number; center_y: number; center_z: number;
  size_x: number;   size_y: number;   size_z: number;
}

export interface ReceptorResult {
  receptor_path: string;
  binding_box: BindingBox;
  ligand_name: string | null;
  pdb_id: string;
  message: string;
}

export async function prepareReceptor(pdbId: string): Promise<ReceptorResult> {
  const resp = await fetch(`${BASE}/receptor/prepare`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pdb_id: pdbId }),
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: resp.statusText }));
    throw new Error(err.detail ?? "Receptor preparation failed");
  }
  return resp.json();
}

export function streamScreening(
  jobId: string,
  onEvent: (ev: ScreenEvent) => void,
  onError: (err: Event) => void
): EventSource {
  const es = new EventSource(`${BASE}/screen/${jobId}/stream`);

  const handleEvent = (type: string) => (e: MessageEvent) => {
    onEvent({ event: type, data: JSON.parse(e.data) });
  };

  es.addEventListener("started",  handleEvent("started"));
  es.addEventListener("result",   handleEvent("result"));
  es.addEventListener("complete", handleEvent("complete"));
  es.onerror = onError;

  return es;
}


export interface ClinicalRiskAssessment {
  most_severe_acute_risk: string;
  plain_language_summary: string;
  mechanism_link: string;
  therapeutic_window_impact: string;
  what_to_monitor: string[];
  risk_level: "low" | "moderate" | "high";
  contraindication_warning: string;
  model_used: string;
  ai_generated: boolean;
}

export async function fetchClinicalRiskAssessment(
  drug_name: string,
  primary_indication: string,
  new_indication: string,
): Promise<ClinicalRiskAssessment> {
  const resp = await fetch(`${BASE}/clinical-risk`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ drug_name, primary_indication, new_indication }),
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: resp.statusText }));
    throw new Error(err.detail ?? "Failed to generate clinical risk assessment");
  }
  return resp.json();
}

export interface HypothesisReport {
  biological_rationale: string;
  clinical_risk_on_target: string;
  hit_to_lead_optimization: string;
  risk_level: "low" | "moderate" | "high";
  scaffold_class: string;
  drug_name: string;
  protein_id: string;
  binding_affinity: number;
  model_used: string;
  ai_generated: boolean;
}

export async function fetchHypothesis(
  protein_id: string,
  drug_name: string,
  original_indication: string,
  binding_affinity: number,
): Promise<HypothesisReport> {
  const resp = await fetch(`${BASE}/generate-hypothesis`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ protein_id, drug_name, original_indication, binding_affinity }),
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: resp.statusText }));
    throw new Error(err.detail ?? "Failed to generate hypothesis");
  }
  return resp.json();
}

export async function fetchReceptorPdbqt(pdb_id: string): Promise<string> {
  const params = new URLSearchParams({ pdb_id });
  const resp = await fetch(`${BASE}/receptor/pdbqt?${params}`);
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: resp.statusText }));
    throw new Error(err.detail ?? "Failed to fetch receptor PDBQT");
  }
  return resp.text();
}

export async function fetchDockedPosePdbqt(job_id: string, molecule: string): Promise<string> {
  const params = new URLSearchParams({ molecule });
  const resp = await fetch(`${BASE}/screen/${job_id}/pose?${params}`);
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ detail: resp.statusText }));
    throw new Error(err.detail ?? "Failed to fetch docked pose PDBQT");
  }
  return resp.text();
}
