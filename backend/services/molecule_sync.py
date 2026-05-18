"""
Molecule library sync service.

Fetches all FDA-approved (max_phase=4) small molecules from ChEMBL,
filters for drug-likeness, and saves to data/fda_molecules.json.

Key design decisions:
  1. Saves the file immediately after parsing/filtering so molecules are
     available to the screening engine right away (~5-10 s after start).
  2. Runs indication enrichment batches concurrently (semaphore-limited)
     so the second save with indications completes in ~10-15 s, not ~60 s.
  3. Exposes sync_state dict so the /api/molecules/sync-status endpoint
     can report progress to the frontend.
"""
import asyncio
import json
import re
from pathlib import Path
from typing import Any

import httpx

DATA_FILE   = Path(__file__).parent.parent / "data" / "fda_molecules.json"
CHEMBL_BASE = "https://www.ebi.ac.uk/chembl/api/data"
TIMEOUT     = httpx.Timeout(30.0)

# ---------------------------------------------------------------------------
# Shared sync state (read by the status endpoint)
# ---------------------------------------------------------------------------
sync_state: dict[str, Any] = {
    "running":  False,
    "phase":    "idle",   # idle | fetching | enriching | done | error
    "total":    0,
    "saved":    0,
    "message":  "",
}


# ---------------------------------------------------------------------------
# Fetch molecules
# ---------------------------------------------------------------------------

async def _fetch_page(
    client: httpx.AsyncClient,
    offset: int,
    limit: int = 1000,
) -> tuple[list[dict[str, Any]], int]:
    params = {
        "max_phase":     "4",
        "molecule_type": "Small molecule",
        "limit":         str(limit),
        "offset":        str(offset),
        "format":        "json",
    }
    resp = await client.get(f"{CHEMBL_BASE}/molecule.json", params=params, timeout=TIMEOUT)
    resp.raise_for_status()
    data = resp.json()
    total = data.get("page_meta", {}).get("total_count", 0)
    return data.get("molecules", []), total


def _parse_molecule(raw: dict[str, Any]) -> dict[str, Any] | None:
    name   = (raw.get("pref_name") or "").strip()
    chembl = raw.get("molecule_chembl_id", "")
    if not name:
        name = chembl

    structs = raw.get("molecule_structures") or {}
    smiles  = (structs.get("canonical_smiles") or "").strip()
    if not smiles:
        return None

    props = raw.get("molecule_properties") or {}
    mw    = props.get("full_mwt")
    logp  = props.get("alogp")
    rtb   = props.get("rtb")

    try:
        if mw and float(mw) > 1000:
            return None
    except (ValueError, TypeError):
        pass

    return {
        "name":            name,
        "smiles":          smiles,
        "mol_weight":      _to_float(mw),
        "logp":            _to_float(logp),
        "rotatable_bonds": _to_int(rtb),
        "indication":      "",
        "chembl_id":       chembl,
    }


# ---------------------------------------------------------------------------
# Concurrent indication enrichment
# ---------------------------------------------------------------------------

async def _enrich_indications(
    client: httpx.AsyncClient,
    molecules: list[dict[str, Any]],
) -> None:
    """Fill in indication text from ChEMBL drug_indication endpoint.

    All batches run concurrently (semaphore-limited to 10 in-flight) so
    enrichment completes in ~10-15 s instead of ~60 s.
    """
    lookup = {m["chembl_id"]: m for m in molecules if m.get("chembl_id")}
    ids    = list(lookup.keys())
    sem    = asyncio.Semaphore(10)

    async def _fetch_batch(batch: list[str]) -> None:
        async with sem:
            try:
                params = {
                    "molecule_chembl_id__in": ",".join(batch),
                    "format": "json",
                    "limit":  str(len(batch) * 5),
                }
                resp = await client.get(
                    f"{CHEMBL_BASE}/drug_indication.json",
                    params=params,
                    timeout=TIMEOUT,
                )
                if resp.status_code != 200:
                    return
                for ind in resp.json().get("drug_indications", []):
                    cid  = ind.get("molecule_chembl_id", "")
                    mesh = (
                        ind.get("mesh_heading", "")
                        or (ind.get("indication_refs") or [{}])[0].get("ref_id", "")
                    )
                    if cid in lookup and mesh and not lookup[cid]["indication"]:
                        lookup[cid]["indication"] = _clean_mesh(mesh)
            except Exception:
                pass  # best-effort

    batch_size = 50
    batches    = [ids[i : i + batch_size] for i in range(0, len(ids), batch_size)]
    await asyncio.gather(*[_fetch_batch(b) for b in batches])


def _clean_mesh(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().title()


# ---------------------------------------------------------------------------
# Main sync entry point
# ---------------------------------------------------------------------------

async def sync_fda_molecules() -> dict[str, Any]:
    """
    Fetch all FDA-approved small molecules from ChEMBL and save to disk.

    Phase 1 (fast): fetch + parse + filter → save immediately so screening
                    can use the full library right away.
    Phase 2 (fast): concurrent indication enrichment → save again.
    """
    sync_state.update({"running": True, "phase": "fetching", "message": "Contacting ChEMBL…"})

    try:
        async with httpx.AsyncClient() as client:
            # ── phase 1: fetch ──────────────────────────────────────────
            first_page, total = await _fetch_page(client, 0, limit=1)
            sync_state.update({"total": total, "message": f"Fetching {total} records from ChEMBL…"})
            print(f"[sync] ChEMBL reports {total} approved small molecules")

            limit   = 1000
            offsets = list(range(0, total + limit, limit))
            pages   = await asyncio.gather(
                *[_fetch_page(client, off, limit) for off in offsets],
                return_exceptions=True,
            )

            raw_all: list[dict] = []
            for page in pages:
                if isinstance(page, Exception):
                    continue
                raws, _ = page
                raw_all.extend(raws)

            print(f"[sync] Downloaded {len(raw_all)} raw records")

            # ── parse + deduplicate ─────────────────────────────────────
            molecules: list[dict[str, Any]] = []
            seen_smiles: set[str] = set()
            for raw in raw_all:
                mol = _parse_molecule(raw)
                if not mol:
                    continue
                if mol["smiles"] in seen_smiles:
                    continue
                seen_smiles.add(mol["smiles"])
                molecules.append(mol)

            molecules.sort(key=lambda m: m["name"].lower())
            count = len(molecules)
            print(f"[sync] {count} unique drug-like molecules after filtering")

            # ── SAVE NOW so screening engine sees the full library ──────
            DATA_FILE.write_text(json.dumps(molecules, indent=2))
            sync_state.update({
                "saved":   count,
                "phase":   "enriching",
                "message": f"{count} molecules saved — enriching indications…",
            })
            print(f"[sync] Saved {count} molecules (pre-enrichment)")

            # ── phase 2: concurrent indication enrichment ───────────────
            await _enrich_indications(client, molecules)

            # ── SAVE AGAIN with indications ─────────────────────────────
            molecules.sort(key=lambda m: m["name"].lower())
            DATA_FILE.write_text(json.dumps(molecules, indent=2))
            print(f"[sync] Saved {count} molecules (with indications)")

        sync_state.update({
            "running": False,
            "phase":   "done",
            "saved":   count,
            "message": f"Synced {count} FDA-approved small molecules from ChEMBL",
        })
        return {"total": count, "message": sync_state["message"]}

    except Exception as exc:
        msg = f"Sync failed: {exc}"
        sync_state.update({"running": False, "phase": "error", "message": msg})
        print(f"[sync] ERROR: {exc}")
        raise


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _to_float(v: Any) -> float | None:
    try:    return round(float(v), 3)
    except: return None

def _to_int(v: Any) -> int | None:
    try:    return int(v)
    except: return None


if __name__ == "__main__":
    asyncio.run(sync_fda_molecules())
