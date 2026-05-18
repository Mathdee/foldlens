"""
Receptor preparation router.

POST /api/receptor/prepare   →  download PDB, strip ligands, run obabel → PDBQT
GET  /api/receptor/list      →  list already-prepared receptors
"""
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel
from typing import Any
import os

from services.receptor_prep import prepare_receptor, RECEPTORS_DIR
from services.screening_engine import _find_obabel

router = APIRouter(prefix="/api/receptor", tags=["receptor"])


class PrepareRequest(BaseModel):
    pdb_id: str


class PrepareResponse(BaseModel):
    receptor_path: str
    binding_box: dict[str, float]
    ligand_name: str | None
    pdb_id: str
    message: str


@router.post("/prepare", response_model=PrepareResponse)
async def prepare(req: PrepareRequest):
    obabel = _find_obabel()
    if not obabel:
        raise HTTPException(
            status_code=503,
            detail=(
                "Open Babel (obabel) not found. "
                "Download from https://github.com/openbabel/openbabel/releases "
                "and install with default settings."
            ),
        )

    pdb_id = req.pdb_id.strip().upper()
    if len(pdb_id) != 4 or not pdb_id.isalnum():
        raise HTTPException(status_code=400, detail="PDB IDs are exactly 4 alphanumeric characters (e.g. 1IEP).")

    try:
        result = await prepare_receptor(pdb_id, obabel)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Receptor preparation failed: {exc}")

    return PrepareResponse(**result)


@router.get("/list")
async def list_receptors() -> dict[str, Any]:
    files = [
        {
            "pdb_id":   f.stem,
            "path":     str(f),
            "size_kb":  round(f.stat().st_size / 1024, 1),
        }
        for f in RECEPTORS_DIR.glob("*.pdbqt")
        if f.stat().st_size > 0
    ]
    return {"receptors": files, "count": len(files)}


@router.get("/pdbqt")
async def get_receptor_pdbqt(pdb_id: str = Query(..., min_length=4, max_length=4)):
    """
    Fetch a prepared receptor .pdbqt file as text for frontend visualization.
    """
    pid = pdb_id.strip().upper()
    path = RECEPTORS_DIR / f"{pid}.pdbqt"
    if not path.exists() or path.stat().st_size == 0:
        raise HTTPException(status_code=404, detail="Receptor PDBQT not found. Prepare it first.")
    return PlainTextResponse(path.read_text(encoding="utf-8", errors="ignore"), media_type="chemical/x-pdbqt")
