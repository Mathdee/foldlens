"""
Context Engine: RAG pipeline using local Ollama/Gemma to synthesize
fragmented biological data into a citation-grounded Protein Brief.
"""
import json
import re
import httpx
from typing import Any

# On Windows, `localhost` can resolve to IPv6 (::1) first. Ollama commonly binds to 127.0.0.1.
# Use explicit IPv4 loopback to avoid false "offline" detection.
OLLAMA_BASE = "http://127.0.0.1:11434"
# Preferred model order; falls back to next if not found
# NOTE: For hackathon compliance we prefer Gemma 4 when available.
# Ollama model tags vary by installation; we try common naming conventions first.
PREFERRED_MODELS = [
    "gemma4:latest",
    "gemma4:4b",
    "gemma4:3b",
    "gemma4:2b",
    "gemma4",
    # Fallbacks for judges who have older Ollama tags
    "gemma3:latest",
    "gemma3:4b",
    "gemma3:1b",
    "gemma3",
    "gemma2:latest",
    "gemma2:9b",
    "llama3.1:latest",
    "llama3.1:8b",
    "llama3:latest",
    "llama3:8b",
]


def build_hypothesis_prompt(
    *,
    protein_id: str,
    drug_name: str,
    original_indication: str,
    binding_affinity: float,
) -> str:
    return f"""You are the Lead Medicinal Chemist on a drug repurposing team. Your goal is to evaluate a "Hit" surfaced by a physics-based docking engine (AutoDock Vina). You must provide a high-level scientific analysis that bridges the gap between computational docking and clinical reality.

You must output exactly three sections as valid JSON. Use specific chemical and pharmacological language — you are writing for other scientists, not the general public.

INPUT DATA:
Protein Target: {protein_id}
Drug Name: {drug_name}
Original Indication: {original_indication}
Binding Affinity (ΔG): {binding_affinity} kcal/mol

Return ONLY valid JSON in exactly this structure (no markdown, no extra keys):
{{
  "biological_rationale": "SECTION 1 — STRUCTURAL BINDING HYPOTHESIS. Explain why this drug's specific chemical scaffold (name the scaffold class: e.g. phenothiazine, sulfonamide, indane, etc.) logically fits the target protein binding pocket. Reference the likely key pharmacophore interactions (H-bond donors/acceptors, hydrophobic contacts, pi-stacking). Explain what the ΔG value implies about binding quality. 3-5 sentences.",
  "clinical_risk_on_target": "SECTION 2 — MECHANISM-DEPENDENT ON-TARGET TOXICITY. Identify the primary mechanism of action of this drug in its ORIGINAL indication and the physiological change it causes in ALL patients regardless of disease. Explain concretely why this is a contraindication or serious risk for a patient who does NOT have the original disease (e.g. a child with SMA taking a Parkinson's drug). Name the specific receptor, enzyme, or pathway involved. 3-5 sentences.",
  "hit_to_lead_optimization": "SECTION 3 — HIT-TO-LEAD ENGINEERING. Propose ONE specific chemical modification — a named bioisosteric substitution, functional group removal, or scaffold hop — that could decouple the drug's original mechanism-of-action activity from its new binding affinity for this protein target. Name the specific moiety to modify (e.g. 'removal of the propargylamine group', 'replacement of the sulfonamide with a methylsulfonyl bioisostere'). Explain the mechanistic rationale for why this modification would eliminate the old activity while preserving the new binding pose. 3-5 sentences.",
  "risk_level": "low|moderate|high",
  "scaffold_class": "one short phrase naming the chemical scaffold class (e.g. 'phenothiazine antipsychotic', 'SSRI', 'MAO-B inhibitor', 'sulfonamide diuretic')"
}}""".strip()


async def generate_hypothesis(
    *,
    protein_id: str,
    drug_name: str,
    original_indication: str,
    binding_affinity: float,
) -> dict[str, Any]:
    """
    Use local Ollama (Gemma 4) to generate a three-section medicinal chemistry
    hypothesis: structural rationale, on-target toxicity risk, and hit-to-lead
    optimization recommendation.
    """
    model = await get_available_model()
    if not model:
        raise RuntimeError(
            "Gemma 4 is not available in Ollama. "
            "Install Ollama and pull a model: ollama pull gemma4:4b"
        )

    prompt = build_hypothesis_prompt(
        protein_id=protein_id,
        drug_name=drug_name,
        original_indication=original_indication,
        binding_affinity=binding_affinity,
    )
    async with httpx.AsyncClient(timeout=180.0) as client:
        resp = await client.post(
            f"{OLLAMA_BASE}/api/generate",
            json={
                "model": model,
                "prompt": prompt,
                "stream": False,
                "options": {"temperature": 0.25, "num_predict": 1500},
            },
        )
        resp.raise_for_status()
        raw = resp.json().get("response", "")
        if not raw.strip():
            raise RuntimeError(
                "Ollama returned an empty response — the model may be busy or the prompt "
                "exceeded the context window. Wait a moment and try again."
            )
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw.strip())
        result = json.loads(cleaned)
        result["model_used"] = model
        result["ai_generated"] = True
        result["drug_name"] = drug_name
        result["protein_id"] = protein_id
        result["binding_affinity"] = binding_affinity
        return result


def build_clinical_risk_prompt(
    *,
    drug_name: str,
    primary_indication: str,
    new_indication: str,
) -> str:
    return f"""You are a clinical pharmacologist helping a mixed audience (judges, engineers, clinicians).

We are proposing repurposing a drug:
- Drug: {drug_name}
- Original approved indication: {primary_indication}
- Proposed new indication (disease to treat): {new_indication}

Task:
1) Identify the single most severe *acute* risk to a non-target patient taking this drug (e.g., a non-diabetic taking an anti-diabetic).
2) Explain, in plain language, how the drug's primary mechanism causes this risk.
3) Explain how this changes the therapeutic window (why a dose that might be needed for a new effect could be unsafe).

Write for non-scientists: avoid jargon, define any necessary terms briefly, and use short sentences.

Return ONLY valid JSON in exactly this structure (no markdown, no extra keys):
{{
  "most_severe_acute_risk": "short phrase",
  "plain_language_summary": "3-5 sentences that a non-scientist can understand",
  "mechanism_link": "3-5 sentences linking the primary mechanism to the acute risk",
  "therapeutic_window_impact": "3-5 sentences describing how this constrains dosing and monitoring",
  "what_to_monitor": ["3-6 bullet-style items: symptoms, vitals, labs, red flags"],
  "risk_level": "low|moderate|high",
  "contraindication_warning": "single sentence suitable for a red UI warning label"
}}
""".strip()


async def generate_clinical_risk_assessment(
    *,
    drug_name: str,
    primary_indication: str,
    new_indication: str,
) -> dict[str, Any]:
    """
    Use local Ollama (Gemma 4) to generate a clinical risk assessment.
    Real-data-only: if Ollama/Gemma 4 is unavailable, raise.
    """
    model = await get_available_model()

    if not model:
        raise RuntimeError("Gemma 4 is not available in Ollama. Install Ollama and pull a Gemma 4 model (e.g., gemma4:4b).")

    prompt = build_clinical_risk_prompt(
        drug_name=drug_name,
        primary_indication=primary_indication,
        new_indication=new_indication,
    )
    async with httpx.AsyncClient(timeout=120.0) as client:
        resp = await client.post(
            f"{OLLAMA_BASE}/api/generate",
            json={
                "model": model,
                "prompt": prompt,
                "stream": False,
                "options": {"temperature": 0.2, "num_predict": 1500},
            },
        )
        resp.raise_for_status()
        raw = resp.json().get("response", "")
        if not raw.strip():
            raise RuntimeError(
                "Ollama returned an empty response — the model may be busy or the prompt "
                "exceeded the context window. Wait a moment and try again."
            )
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw.strip())
        parsed = json.loads(cleaned)
        parsed["model_used"] = model
        parsed["ai_generated"] = True
        return parsed


async def get_available_model() -> str | None:
    """Return the first available preferred model from the local Ollama instance."""
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(f"{OLLAMA_BASE}/api/tags")
            if resp.status_code == 200:
                data = resp.json()
                available = {m["name"] for m in data.get("models", [])}
                for preferred in PREFERRED_MODELS:
                    if preferred in available:
                        return preferred
    except Exception:
        pass
    return None


def _is_data_sparse(db_data: dict[str, Any]) -> bool:
    """Return True when databases returned minimal information."""
    uniprot = db_data["uniprot"]
    chembl  = db_data["chembl"]
    pubmed  = db_data.get("pubmed", {})
    no_function = "no functional annotation" in uniprot.get("function", "").lower()
    no_chembl   = not chembl.get("chembl_id")
    no_papers   = pubmed.get("total_papers", 0) == 0
    return no_function and no_chembl and no_papers


def build_rag_prompt(db_data: dict[str, Any]) -> str:
    uniprot = db_data["uniprot"]
    clinvar = db_data["clinvar"]
    chembl  = db_data["chembl"]
    pubmed  = db_data.get("pubmed", {})
    sparse  = _is_data_sparse(db_data)

    # ── build context block ───────────────────────────────────────────────────
    clinvar_note = clinvar.get("note", "")
    clinvar_section = f"""
=== SOURCE 2: ClinVar [Gene: {clinvar['gene_name']}] ===
{f'Note: {clinvar_note}' if clinvar_note else f'Total Pathogenic Variants: {clinvar["total_pathogenic_variants"]}'}
Notable Variants: {'; '.join(clinvar['example_variants']) if clinvar['example_variants'] else 'None retrieved'}
Citation: {clinvar['citation_url']}""".strip()

    pubmed_section = ""
    articles = pubmed.get("articles", [])
    if pubmed.get("total_papers", 0) > 0:
        article_lines = []
        for a in articles:
            article_lines.append(
                f"  [{a['year']}] {a['title']} (PMID:{a['pmid']})\n"
                f"  Abstract: {a['abstract']}\n"
                f"  URL: {a['url']}"
            )
        pubmed_section = f"""

=== SOURCE 4: PubMed Literature [{pubmed['total_papers']} papers found] ===
{chr(10).join(article_lines)}
Citation: {pubmed['citation_url']}"""

    context_block = f"""
=== SOURCE 1: UniProt [{uniprot['accession']}] ===
Protein: {uniprot['protein_name']}
Gene: {uniprot['gene_name']}
Organism: {uniprot['organism']}
Function: {uniprot['function']}
Keywords: {', '.join(uniprot['keywords'])}
Citation: {uniprot['citation_url']}

{clinvar_section}

=== SOURCE 3: ChEMBL [Target: {chembl.get('chembl_id', 'N/A')}] ===
Target Type: {chembl.get('target_type', 'N/A')}
Known Therapeutic Interactions: {chembl['total_bioactivities']} bioactivity records
Approved/Investigational Drugs: {', '.join([d['name'] for d in chembl['approved_drugs']]) if chembl['approved_drugs'] else 'None retrieved'}
Citation: {chembl['citation_url']}{pubmed_section}
""".strip()

    # ── choose instruction level based on data richness ───────────────────────
    if sparse:
        knowledge_instruction = (
            "The structured databases returned minimal annotation for this protein. "
            "You MUST draw on your general training knowledge about this organism, protein family, "
            "or related proteins to provide a useful brief. Clearly label any statement that comes "
            "from your training knowledge with '[background knowledge]'. "
            "Still cite the databases where they do provide information."
        )
    else:
        knowledge_instruction = (
            "Primarily use the structured data below. You may add brief contextual background "
            "from your training knowledge when it meaningfully enriches the brief, "
            "labelling such additions with '[background knowledge]'."
        )

    # Build citations list — include PubMed if papers were found
    pubmed_citation = ""
    if pubmed.get("total_papers", 0) > 0:
        pubmed_citation = f',\n    {{"source": "PubMed", "url": "{pubmed["citation_url"]}", "note": "Research literature"}}'

    prompt = f"""You are a computational biology expert writing a research-grade "Protein Brief".

{knowledge_instruction}

Your response MUST be valid JSON in exactly this structure:
{{
  "summary": "2-3 sentence plain-English overview of what this protein is and why it matters",
  "biological_role": "1-2 sentences on its molecular function and pathway involvement",
  "disease_relevance": "1-2 sentences on associated diseases, clinical or public-health significance. Cite [ClinVar] for human variants, [PubMed] for disease links from literature.",
  "suggested_indication": "ONE short label for the disease/condition most relevant to this protein (e.g. 'Malaria', 'Type 2 diabetes', 'Breast cancer', 'Tuberculosis'). If unclear, use 'Unknown'.",
  "suggested_indication_rationale": "1-2 sentences justifying the label using the SOURCE DATA. Keep it simple and judge-friendly.",
  "drug_discovery_context": "1-2 sentences on the therapeutic landscape. Cite [ChEMBL] for drug data, [PubMed] for investigational compounds in literature.",
  "druggability_assessment": "1 sentence assessment of how promising this target is for drug discovery",
  "citations": [
    {{"source": "UniProt", "url": "{uniprot['citation_url']}", "note": "Protein function and annotation"}},
    {{"source": "ClinVar", "url": "{clinvar['citation_url']}", "note": "Pathogenic variant data"}},
    {{"source": "ChEMBL", "url": "{chembl['citation_url']}", "note": "Bioactivity and drug interaction data"}}{pubmed_citation}
  ]
}}

SOURCE DATA:
{context_block}

Respond with ONLY the JSON object. No markdown fences, no extra text."""
    return prompt


async def generate_protein_brief(db_data: dict[str, Any]) -> dict[str, Any]:
    """
    Feed RAG context into local Ollama/Gemma model and return a structured Protein Brief.
    Real-data-only: if Ollama/Gemma 4 is unavailable, raise.
    """
    model = await get_available_model()

    if not model:
        raise RuntimeError("Gemma 4 is not available in Ollama. Install Ollama and pull a Gemma 4 model (e.g., gemma4:4b).")

    prompt = build_rag_prompt(db_data)
    async with httpx.AsyncClient(timeout=180.0) as client:
        resp = await client.post(
            f"{OLLAMA_BASE}/api/generate",
            json={
                "model": model,
                "prompt": prompt,
                "stream": False,
                "options": {"temperature": 0.1, "num_predict": 2000},
            },
        )
        resp.raise_for_status()
        raw = resp.json().get("response", "")
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw.strip())
        brief = json.loads(cleaned)
        brief["model_used"] = model
        brief["ai_generated"] = True
        return brief
