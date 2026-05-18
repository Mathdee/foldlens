"""
Concurrent REST API clients for UniProt, ClinVar, ChEMBL, and PubMed.
Each client returns structured data plus a source citation URL.
"""
import asyncio
import html
import re
import httpx
from typing import Any

UNIPROT_BASE = "https://rest.uniprot.org/uniprotkb"
CHEMBL_BASE  = "https://www.ebi.ac.uk/chembl/api/data"
NCBI_BASE    = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils"

TIMEOUT = httpx.Timeout(20.0)

# Organisms where ClinVar is meaningful (human & close relatives)
_HUMAN_ORGANISMS = {
    "homo sapiens", "mus musculus", "rattus norvegicus",
    "macaca mulatta", "pan troglodytes",
}


async def fetch_uniprot(accession: str, client: httpx.AsyncClient) -> dict[str, Any]:
    url = f"{UNIPROT_BASE}/{accession}.json"
    resp = await client.get(url, timeout=TIMEOUT)
    resp.raise_for_status()
    data = resp.json()

    entry = data
    gene_names = [g.get("value", "") for g in entry.get("genes", [{}])[0].get("geneName", {}) if isinstance(g, dict)] if entry.get("genes") else []
    gene_name = entry.get("genes", [{}])[0].get("geneName", {}).get("value", accession) if entry.get("genes") else accession

    function_comments = [
        c["texts"][0]["value"]
        for c in entry.get("comments", [])
        if c.get("commentType") == "FUNCTION" and c.get("texts")
    ]

    keywords = [kw.get("name", "") for kw in entry.get("keywords", [])]
    organism = entry.get("organism", {}).get("scientificName", "Unknown")
    protein_name = entry.get("proteinDescription", {}).get("recommendedName", {}).get("fullName", {}).get("value", accession)

    return {
        "source": "UniProt",
        "accession": accession,
        "gene_name": gene_name,
        "protein_name": protein_name,
        "organism": organism,
        "function": function_comments[0] if function_comments else "No functional annotation available.",
        "keywords": keywords[:10],
        "citation_url": f"https://www.uniprot.org/uniprotkb/{accession}/entry",
    }


async def fetch_clinvar(gene_name: str, client: httpx.AsyncClient) -> dict[str, Any]:
    search_url = f"{NCBI_BASE}/esearch.fcgi"
    params = {
        "db": "clinvar",
        "term": f"{gene_name}[gene] AND clinsig_pathogenic[prop]",
        "retmode": "json",
        "retmax": 5,
    }
    resp = await client.get(search_url, params=params, timeout=TIMEOUT)
    resp.raise_for_status()
    search_data = resp.json()

    ids = search_data.get("esearchresult", {}).get("idlist", [])
    total_variants = int(search_data.get("esearchresult", {}).get("count", 0))

    variant_summaries: list[str] = []
    if ids:
        summary_url = f"{NCBI_BASE}/esummary.fcgi"
        sum_params = {"db": "clinvar", "id": ",".join(ids[:3]), "retmode": "json"}
        sum_resp = await client.get(summary_url, params=sum_params, timeout=TIMEOUT)
        if sum_resp.status_code == 200:
            sum_data = sum_resp.json()
            result = sum_data.get("result", {})
            for vid in ids[:3]:
                entry = result.get(str(vid), {})
                title = entry.get("title", "")
                sig = entry.get("clinical_significance", {})
                description = sig.get("description", "") if isinstance(sig, dict) else str(sig)
                if title:
                    variant_summaries.append(f"{title} ({description})")

    return {
        "source": "ClinVar",
        "gene_name": gene_name,
        "total_pathogenic_variants": total_variants,
        "example_variants": variant_summaries,
        "citation_url": f"https://www.ncbi.nlm.nih.gov/clinvar/?term={gene_name}[gene]",
    }


async def fetch_chembl(uniprot_accession: str, client: httpx.AsyncClient) -> dict[str, Any]:
    target_url = f"{CHEMBL_BASE}/target.json"
    params = {
        "target_components__accession": uniprot_accession,
        "format": "json",
        "limit": 1,
    }
    resp = await client.get(target_url, params=params, timeout=TIMEOUT)
    resp.raise_for_status()
    target_data = resp.json()

    targets = target_data.get("targets", [])
    if not targets:
        return {
            "source": "ChEMBL",
            "chembl_id": None,
            "target_type": None,
            "approved_drugs": [],
            "total_bioactivities": 0,
            "citation_url": f"https://www.ebi.ac.uk/chembl/target_report_card/",
        }

    target = targets[0]
    chembl_id = target.get("target_chembl_id", "")
    target_type = target.get("target_type", "")

    # Fetch approved drug count
    activity_url = f"{CHEMBL_BASE}/drug_indication.json"
    act_params = {
        "target_chembl_id": chembl_id,
        "format": "json",
        "limit": 5,
    }
    drugs: list[dict] = []
    try:
        act_resp = await client.get(activity_url, params=act_params, timeout=TIMEOUT)
        if act_resp.status_code == 200:
            act_data = act_resp.json()
            for ind in act_data.get("drug_indications", [])[:5]:
                mol_name = ind.get("molecule_name", "")
                if mol_name:
                    drugs.append({"name": mol_name, "chembl_id": ind.get("molecule_chembl_id", "")})
    except Exception:
        pass

    # Fetch bioactivity count
    bio_url = f"{CHEMBL_BASE}/activity.json"
    bio_params = {"target_chembl_id": chembl_id, "format": "json", "limit": 1}
    total_bio = 0
    try:
        bio_resp = await client.get(bio_url, params=bio_params, timeout=TIMEOUT)
        if bio_resp.status_code == 200:
            bio_data = bio_resp.json()
            total_bio = bio_data.get("page_meta", {}).get("total_count", 0)
    except Exception:
        pass

    return {
        "source": "ChEMBL",
        "chembl_id": chembl_id,
        "target_type": target_type,
        "approved_drugs": drugs,
        "total_bioactivities": total_bio,
        "citation_url": f"https://www.ebi.ac.uk/chembl/target_report_card/{chembl_id}/",
    }


async def fetch_pubmed(
    accession: str,
    gene_name: str,
    organism: str,
    client: httpx.AsyncClient,
) -> dict[str, Any]:
    """Search PubMed for research literature about this protein/gene."""
    # Build a targeted query: accession OR gene+organism
    org_short = organism.split()[0] if organism and organism != "Unknown" else ""
    query_parts = [f'"{accession}"[All Fields]']
    if gene_name and gene_name != accession:
        if org_short:
            query_parts.append(f'("{gene_name}"[Gene Name] AND "{org_short}"[Organism])')
        else:
            query_parts.append(f'"{gene_name}"[Gene Name]')
    query = " OR ".join(query_parts)

    search_params = {
        "db":      "pubmed",
        "term":    query,
        "retmode": "json",
        "retmax":  5,
        "sort":    "relevance",
    }
    try:
        search_resp = await client.get(f"{NCBI_BASE}/esearch.fcgi", params=search_params, timeout=TIMEOUT)
        search_resp.raise_for_status()
        ids = search_resp.json().get("esearchresult", {}).get("idlist", [])
        total = int(search_resp.json().get("esearchresult", {}).get("count", 0))
    except Exception:
        return _empty_pubmed(accession)

    if not ids:
        return _empty_pubmed(accession)

    # Fetch abstracts — stagger slightly so ClinVar and PubMed don't both
    # hit NCBI at the same instant (free tier: 3 req/s limit).
    await asyncio.sleep(0.4)
    fetch_params = {
        "db":      "pubmed",
        "id":      ",".join(ids[:4]),
        "retmode": "xml",
        "rettype": "abstract",
    }
    abstracts: list[dict[str, str]] = []
    for attempt in range(2):
        try:
            fetch_resp = await client.get(f"{NCBI_BASE}/efetch.fcgi", params=fetch_params, timeout=TIMEOUT)
            if fetch_resp.status_code == 200:
                abstracts = _parse_pubmed_xml(fetch_resp.text)
                break
            if fetch_resp.status_code == 429 and attempt == 0:
                await asyncio.sleep(1.5)
        except Exception:
            if attempt == 0:
                await asyncio.sleep(1.0)

    return {
        "source":       "PubMed",
        "total_papers": total,
        "articles":     abstracts,
        "citation_url": f"https://pubmed.ncbi.nlm.nih.gov/?term={accession}",
    }


def _empty_pubmed(accession: str) -> dict[str, Any]:
    return {
        "source":       "PubMed",
        "total_papers": 0,
        "articles":     [],
        "citation_url": f"https://pubmed.ncbi.nlm.nih.gov/?term={accession}",
    }


def _parse_pubmed_xml(xml_text: str) -> list[dict[str, str]]:
    """Extract titles and abstracts from PubMed efetch XML."""
    articles: list[dict[str, str]] = []

    # Simple regex extraction — avoids lxml dependency
    article_blocks = re.findall(r"<PubmedArticle>(.*?)</PubmedArticle>", xml_text, re.DOTALL)
    for block in article_blocks[:4]:
        pmid_m    = re.search(r"<PMID[^>]*>(\d+)</PMID>", block)
        title_m   = re.search(r"<ArticleTitle>(.*?)</ArticleTitle>", block, re.DOTALL)
        year_m    = re.search(r"<PubDate>.*?<Year>(\d{4})</Year>", block, re.DOTALL)
        abstract_parts = re.findall(r"<AbstractText[^>]*>(.*?)</AbstractText>", block, re.DOTALL)

        pmid     = pmid_m.group(1) if pmid_m else ""
        title    = html.unescape(re.sub(r"<[^>]+>", "", title_m.group(1))) if title_m else ""
        year     = year_m.group(1) if year_m else ""
        abstract = " ".join(
            html.unescape(re.sub(r"<[^>]+>", "", p)) for p in abstract_parts
        ).strip()

        if title:
            articles.append({
                "pmid":     pmid,
                "title":    title.strip(),
                "year":     year,
                "abstract": abstract[:600] + ("…" if len(abstract) > 600 else ""),
                "url":      f"https://pubmed.ncbi.nlm.nih.gov/{pmid}/",
            })
    return articles


async def fetch_all(accession: str) -> dict[str, Any]:
    """Concurrently fetch UniProt, ClinVar, ChEMBL, and PubMed data."""
    async with httpx.AsyncClient() as client:
        # UniProt first to get gene name + organism
        uniprot_data = await fetch_uniprot(accession, client)
        gene_name = uniprot_data.get("gene_name", accession)
        organism  = uniprot_data.get("organism", "").lower()

        # Run remaining sources concurrently
        # Skip ClinVar for non-human organisms (it will always be empty)
        is_human = any(h in organism for h in _HUMAN_ORGANISMS)
        clinvar_coro = fetch_clinvar(gene_name, client) if is_human else _empty_clinvar(gene_name)

        clinvar_data, chembl_data, pubmed_data = await asyncio.gather(
            clinvar_coro,
            fetch_chembl(accession, client),
            fetch_pubmed(accession, gene_name, uniprot_data.get("organism", ""), client),
        )

    return {
        "uniprot": uniprot_data,
        "clinvar": clinvar_data,
        "chembl":  chembl_data,
        "pubmed":  pubmed_data,
    }


async def _empty_clinvar(gene_name: str) -> dict[str, Any]:
    return {
        "source":                    "ClinVar",
        "gene_name":                 gene_name,
        "total_pathogenic_variants": 0,
        "example_variants":          [],
        "citation_url":              f"https://www.ncbi.nlm.nih.gov/clinvar/?term={gene_name}[gene]",
        "note":                      "ClinVar only indexes human genetic variants — not applicable for this organism.",
    }
