"""
Protein context router.
GET /api/protein/{accession}  →  fetches DB data + runs Context Engine.
"""
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import Any
import httpx

from services.database_clients import fetch_all
from services.context_engine import generate_protein_brief

router = APIRouter(prefix="/api/protein", tags=["protein"])


class ProteinResponse(BaseModel):
    accession: str
    db_data: dict[str, Any]
    brief: dict[str, Any]
    pdb_ids: list[str]


async def _fetch_pdb_ids(accession: str) -> list[str]:
    """Resolve UniProt accession → PDB IDs via RCSB search API."""
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            url = f"https://data.rcsb.org/rest/v1/holdings/entry/polymer_entities?query={{\"query\":{{\"type\":\"terminal\",\"service\":\"text\",\"parameters\":{{\"attribute\":\"rcsb_polymer_entity_container_identifiers.uniprot_ids\",\"operator\":\"in\",\"value\":[\"{accession}\"]}}}}}})"
            # Simpler: use UniProt → PDB mapping endpoint
            map_url = f"https://rest.uniprot.org/uniprotkb/{accession}.json"
            resp = await client.get(map_url)
            if resp.status_code == 200:
                data = resp.json()
                pdb_ids: list[str] = []
                for db_ref in data.get("uniProtKBCrossReferences", []):
                    if db_ref.get("database") == "PDB":
                        pdb_ids.append(db_ref["id"])
                return pdb_ids[:5]
    except Exception:
        pass
    return []


@router.get("/{accession}", response_model=ProteinResponse)
async def get_protein_context(accession: str):
    accession = accession.strip().upper()
    if len(accession) < 4 or len(accession) > 10:
        raise HTTPException(status_code=400, detail="Invalid UniProt accession format.")

    try:
        db_data = await fetch_all(accession)
    except httpx.HTTPStatusError as e:
        raise HTTPException(status_code=e.response.status_code, detail=f"Database fetch failed: {e}")
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Upstream API error: {e}")

    try:
        brief = await generate_protein_brief(db_data)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    pdb_ids  = await _fetch_pdb_ids(accession)

    return ProteinResponse(
        accession=accession,
        db_data=db_data,
        brief=brief,
        pdb_ids=pdb_ids,
    )
