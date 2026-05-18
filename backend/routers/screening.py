"""
Virtual screening router.

POST /api/screen           →  start a screening job (returns job_id)
GET  /api/screen/{id}      →  Server-Sent Events stream of live results
GET  /api/molecules        →  list available molecules (supports ?search=, ?limit=)
POST /api/molecules/sync   →  fetch all FDA-approved molecules from ChEMBL
"""
import asyncio
import json
import os
import uuid
from concurrent.futures import ProcessPoolExecutor, as_completed
from multiprocessing import cpu_count
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query, BackgroundTasks
from fastapi.responses import StreamingResponse, PlainTextResponse
from pydantic import BaseModel

from services.screening_engine import _dock_single, _check_vina_available, _find_obabel
from services.molecule_sync import sync_fda_molecules, sync_state
from services.screening_engine import DOCKED_POSES_DIR, _safe_slug

router = APIRouter(prefix="/api", tags=["screening"])

DATA_DIR = Path(__file__).parent.parent / "data"

# In-memory job store (use Redis for production)
_jobs: dict[str, dict[str, Any]] = {}


def _load_molecules() -> list[dict[str, Any]]:
    path = DATA_DIR / "fda_molecules.json"
    with open(path) as f:
        return json.load(f)


class BindingBox(BaseModel):
    center_x: float
    center_y: float
    center_z: float
    size_x: float = 20.0
    size_y: float = 20.0
    size_z: float = 20.0

class ScreenRequest(BaseModel):
    protein_accession: str
    molecule_names: list[str] | None = None   # None = use all
    receptor_path: str | None = None
    binding_box: BindingBox | None = None     # optional docking grid box
    max_mw: float | None = None               # optional prefilter for tractability (real-only)


class ScreenJobResponse(BaseModel):
    job_id: str
    total_molecules: int
    message: str


_sync_running = False


@router.get("/molecules")
async def list_molecules(
    search: str = Query("", description="Filter by name or indication (case-insensitive)"),
    limit:  int = Query(200, ge=1, le=5000, description="Max results to return"),
    offset: int = Query(0,   ge=0, description="Pagination offset"),
):
    mols = _load_molecules()
    if search:
        q = search.lower()
        mols = [
            m for m in mols
            if q in m.get("name", "").lower()
            or q in m.get("indication", "").lower()
        ]
    total = len(mols)
    page  = mols[offset : offset + limit]
    return {"molecules": page, "count": len(page), "total": total}


@router.post("/molecules/sync")
async def sync_molecules(background_tasks: BackgroundTasks):
    global _sync_running
    if _sync_running:
        raise HTTPException(status_code=409, detail="Sync already in progress.")
    _sync_running = True

    async def _run():
        global _sync_running
        try:
            await sync_fda_molecules()
        finally:
            _sync_running = False

    background_tasks.add_task(_run)
    return {"message": "ChEMBL sync started. Full library available in ~10 s, indications in ~20 s."}


@router.get("/molecules/sync-status")
async def sync_status():
    return dict(sync_state)


@router.post("/screen", response_model=ScreenJobResponse)
async def start_screening(req: ScreenRequest):
    # Real-data-only: require Vina + OpenBabel + prepared receptor
    if not _check_vina_available():
        raise HTTPException(status_code=503, detail="AutoDock Vina not found. Install Vina to run real docking (simulation disabled).")
    if not _find_obabel():
        raise HTTPException(status_code=503, detail="Open Babel (obabel) not found. Install Open Babel to generate ligand PDBQT (simulation disabled).")
    if not req.receptor_path:
        raise HTTPException(status_code=400, detail="Receptor path is required for real docking. Prepare a receptor first.")

    all_mols = _load_molecules()
    if req.molecule_names:
        mols = [m for m in all_mols if m["name"] in req.molecule_names]
    else:
        mols = all_mols

    # Real-data-only hygiene: drop molecules we cannot dock (missing SMILES)
    skipped = 0
    skipped_reasons: dict[str, int] = {}
    filtered: list[dict[str, Any]] = []
    for m in mols:
        smiles = (m.get("smiles") or "").strip()
        if not smiles:
            skipped += 1
            skipped_reasons["missing_smiles"] = skipped_reasons.get("missing_smiles", 0) + 1
            continue
        if req.max_mw is not None and m.get("mol_weight") is not None and float(m["mol_weight"]) > float(req.max_mw):
            skipped += 1
            skipped_reasons["mw_above_limit"] = skipped_reasons.get("mw_above_limit", 0) + 1
            continue
        filtered.append(m)
    mols = filtered

    if not mols:
        raise HTTPException(status_code=400, detail=f"No dockable molecules found after filtering (skipped={skipped}, reasons={skipped_reasons}).")

    job_id = str(uuid.uuid4())
    _jobs[job_id] = {
        "status":             "pending",
        "molecules":          mols,
        "protein_accession":  req.protein_accession,
        "receptor_path":      req.receptor_path,
        "binding_box":        req.binding_box.model_dump() if req.binding_box else None,
        "results":            [],
        "skipped":            skipped,
        "skipped_reasons":    skipped_reasons,
    }

    return ScreenJobResponse(
        job_id=job_id,
        total_molecules=len(mols),
        message=f"Job queued. Stream results at /api/screen/{job_id}/stream (skipped={skipped})",
    )


@router.get("/screen/{job_id}/stream")
async def stream_screening(job_id: str):
    if job_id not in _jobs:
        raise HTTPException(status_code=404, detail="Job not found.")

    job = _jobs[job_id]
    if job["status"] == "running":
        raise HTTPException(status_code=409, detail="Job already running.")

    job["status"] = "running"

    async def event_generator():
        mols      = job["molecules"]
        accession = job["protein_accession"]
        rec_path  = job["receptor_path"]
        box       = job.get("binding_box")
        use_vina  = _check_vina_available()
        workers   = min(cpu_count(), len(mols), 6)

        results: list[dict[str, Any]] = []
        loop = asyncio.get_event_loop()

        yield _sse("started", {
            "total": len(mols),
            "workers": workers,
            "method": "AutoDock Vina",
            "skipped": job.get("skipped", 0),
            "skipped_reasons": job.get("skipped_reasons", {}),
        })

        with ProcessPoolExecutor(max_workers=workers) as executor:
            futures = {
                executor.submit(_dock_single, mol, accession, use_vina, rec_path, box, job_id): mol
                for mol in mols
            }
            completed = 0
            for future in as_completed(futures):
                try:
                    result = await loop.run_in_executor(None, future.result)
                except Exception as exc:
                    mol = futures[future]
                    result = {"name": mol["name"], "delta_g": None, "error": str(exc)}

                results.append(result)
                completed += 1

                # Live leaderboard: top-5 sorted by delta_g
                valid = sorted(
                    [r for r in results if r.get("delta_g") is not None],
                    key=lambda x: x["delta_g"]
                )
                failed = [r for r in results if r.get("delta_g") is None]
                for i, r in enumerate(valid):
                    r["rank"] = i + 1
                    r["viable"] = r["delta_g"] <= -6.0

                yield _sse("result", {
                    "latest":      result,
                    "completed":   completed,
                    "total":       len(mols),
                    "leaderboard": valid[:10],
                    "failed":      len(failed),
                    "last_error":  (result.get("vina_error") or result.get("error")) if result.get("delta_g") is None else None,
                })
                await asyncio.sleep(0)  # yield control

        # Final reduce
        valid = sorted(
            [r for r in results if r.get("delta_g") is not None],
            key=lambda x: x["delta_g"]
        )
        failed = [r for r in results if r.get("delta_g") is None]
        for i, r in enumerate(valid):
            r["rank"] = i + 1
            r["viable"] = r["delta_g"] <= -6.0

        job["status"]  = "complete"
        job["results"] = valid

        yield _sse("complete", {
            "total_docked": len(results),
            "viable_hits":  sum(1 for r in valid if r.get("viable")),
            "leaderboard":  valid,
            "job_id":       job_id,
            "failed":       len(failed),
            "failed_examples": [
                {
                    "name": f.get("name"),
                    "vina_error": f.get("vina_error"),
                    "error": f.get("error"),
                }
                for f in failed[:5]
            ],
        })

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control":               "no-cache",
            "X-Accel-Buffering":           "no",
            "Access-Control-Allow-Origin": "*",
        },
    )


@router.get("/screen/{job_id}/results")
async def get_results(job_id: str):
    if job_id not in _jobs:
        raise HTTPException(status_code=404, detail="Job not found.")
    job = _jobs[job_id]
    return {"status": job["status"], "results": job.get("results", [])}


@router.get("/screen/{job_id}/pose")
async def get_docked_pose(job_id: str, molecule: str = Query(..., description="Molecule name")):
    """
    Return the persisted docked ligand pose (.pdbqt) produced by AutoDock Vina.
    Only available when Vina is installed and the screening ran in real docking mode.
    """
    job_dir = DOCKED_POSES_DIR / job_id
    if not job_dir.exists():
        raise HTTPException(status_code=404, detail="No poses found for this job.")

    path = job_dir / f"{_safe_slug(molecule)}.pdbqt"
    if not path.exists() or path.stat().st_size == 0:
        raise HTTPException(status_code=404, detail="Pose file not found for this molecule/job.")

    return PlainTextResponse(path.read_text(encoding="utf-8", errors="ignore"), media_type="chemical/x-pdbqt")


def _sse(event: str, data: Any) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"
