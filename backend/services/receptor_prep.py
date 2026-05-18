"""
Receptor Preparation Service.

Given a PDB ID this service:
  1. Downloads the PDB file from RCSB
  2. Parses the HETATM records to find the co-crystallised ligand centroid
     — that centroid becomes the centre of the docking search box
  3. Strips all HETATM / water / solvent records, keeping only protein ATOM lines
  4. Converts the cleaned PDB → PDBQT using Open Babel
  5. Saves the PDBQT to backend/receptors/{pdb_id}.pdbqt

No external tools beyond obabel are required.
"""
import os
import subprocess
import tempfile
from collections import defaultdict
from pathlib import Path
from typing import Any
import json

import httpx

RECEPTORS_DIR = Path(__file__).parent.parent / "receptors"
RECEPTORS_DIR.mkdir(exist_ok=True)
_META_SUFFIX = ".meta.json"

# Water / buffer / common solvent residue names to ignore when finding ligand centroid
_SKIP_RESIDUES = {
    "HOH", "WAT", "H2O", "DOD",            # water
    "SO4", "PO4", "GOL", "EDO", "PEG",     # buffer / cryo
    "MPD", "BME", "DTT", "DMS", "ACT",
    "CL",  "NA",  "MG",  "ZN",  "CA",
    "K",   "MN",  "FE",  "CU",  "NI",
    "IOD", "BR",
}


# ---------------------------------------------------------------------------
# PDB download
# ---------------------------------------------------------------------------

async def download_pdb(pdb_id: str) -> str:
    """Fetch the PDB file text from RCSB."""
    url = f"https://files.rcsb.org/download/{pdb_id.upper()}.pdb"
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.get(url)
        resp.raise_for_status()
        return resp.text


# ---------------------------------------------------------------------------
# PDB analysis helpers
# ---------------------------------------------------------------------------

def _parse_hetatm(pdb_text: str) -> dict[str, list[tuple[float, float, float]]]:
    """Return a dict of {residue_key: [(x,y,z), ...]} for all non-solvent HETATM records."""
    ligands: dict[str, list[tuple[float, float, float]]] = defaultdict(list)
    for line in pdb_text.splitlines():
        if not line.startswith("HETATM"):
            continue
        res_name = line[17:20].strip()
        if res_name in _SKIP_RESIDUES:
            continue
        try:
            x = float(line[30:38])
            y = float(line[38:46])
            z = float(line[46:54])
            chain   = line[21:22].strip()
            res_seq = line[22:26].strip()
            key = f"{res_name}_{chain}_{res_seq}"
            ligands[key].append((x, y, z))
        except (ValueError, IndexError):
            continue
    return ligands


def find_ligand_centroid(pdb_text: str) -> tuple[float, float, float, str] | None:
    """
    Return (cx, cy, cz, ligand_name) for the largest non-solvent ligand
    co-crystallised in the structure, or None if no ligand is found.
    """
    ligands = _parse_hetatm(pdb_text)
    if not ligands:
        return None

    # Pick the ligand with the most heavy atoms (most likely the drug-like molecule)
    largest_key = max(ligands, key=lambda k: len(ligands[k]))
    coords = ligands[largest_key]
    cx = sum(c[0] for c in coords) / len(coords)
    cy = sum(c[1] for c in coords) / len(coords)
    cz = sum(c[2] for c in coords) / len(coords)
    ligand_name = largest_key.split("_")[0]
    return round(cx, 2), round(cy, 2), round(cz, 2), ligand_name


def clean_pdb_for_receptor(pdb_text: str) -> str:
    """
    Strip HETATM (ligands, water, ions) and keep only protein ATOM records.
    For NMR structures with multiple MODEL records, only the first model is kept.
    Vina requires a ligand-free, single-model receptor PDBQT.
    """
    kept = []
    in_first_model = True   # True until we hit the first ENDMDL
    has_model_records = any(
        line.startswith("MODEL") for line in pdb_text.splitlines()
    )

    for line in pdb_text.splitlines():
        # Once we hit the end of model 1, stop collecting ATOM records
        if has_model_records and line.startswith("ENDMDL"):
            in_first_model = False
            continue
        if has_model_records and not in_first_model:
            continue

        rec = line[:6].strip()
        if rec in ("ATOM", "TER", "END", "HEADER", "TITLE", "REMARK"):
            kept.append(line)
    return "\n".join(kept)


# ---------------------------------------------------------------------------
# obabel conversion
# ---------------------------------------------------------------------------

def convert_pdb_to_pdbqt(
    pdb_path: str,
    pdbqt_path: str,
    obabel_bin: str,
) -> None:
    """
    Convert a cleaned PDB → Vina-ready PDBQT using Open Babel.

    NOTE: --partialcharge gasteiger is intentionally omitted.
    AutoDock Vina ignores receptor partial charges entirely — it uses
    its own internal scoring function. Calculating Gasteiger charges
    on a full protein takes 2–10 minutes and provides zero benefit.
    A plain format conversion with AD4 atom-type assignment is all Vina needs.
    """
    result = subprocess.run(
        [
            obabel_bin,
            pdb_path,
            "-O", pdbqt_path,
            "-xr",   # rigid receptor — suppresses ROOT/BRANCH/TORSDOF (ligand-only records)
        ],
        capture_output=True, text=True, timeout=300,
    )
    if not os.path.exists(pdbqt_path) or os.path.getsize(pdbqt_path) == 0:
        raise RuntimeError(
            f"obabel failed to produce PDBQT.\n"
            f"stdout: {result.stdout[:300]}\n"
            f"stderr: {result.stderr[:300]}"
        )


# ---------------------------------------------------------------------------
# Main entry point
# ---------------------------------------------------------------------------

async def prepare_receptor(pdb_id: str, obabel_bin: str) -> dict[str, Any]:
    """
    Full pipeline: download → analyse → clean → convert.

    Returns:
        receptor_path  – absolute path to the .pdbqt file
        binding_box    – centre + 25 Å box derived from co-crystallised ligand
        ligand_name    – residue name of the reference ligand (or None)
        pdb_id         – normalised PDB ID used
        message        – human-readable status
    """
    pdb_id = pdb_id.strip().upper()
    out_path = str(RECEPTORS_DIR / f"{pdb_id}.pdbqt")
    meta_path = str(RECEPTORS_DIR / f"{pdb_id}{_META_SUFFIX}")

    # Skip re-preparation if already done
    if os.path.exists(out_path) and os.path.getsize(out_path) > 0:
        return await _cached_result(pdb_id, out_path, meta_path)

    # 1. Download
    pdb_text = await download_pdb(pdb_id)

    # 2. Find ligand centroid before we strip it
    centroid = find_ligand_centroid(pdb_text)
    if centroid:
        cx, cy, cz, ligand_name = centroid
    else:
        # Fallback: centre of all Cα atoms
        cx, cy, cz = _calpha_centroid(pdb_text)
        ligand_name = None

    # 3. Clean PDB (remove HETATM/water for receptor)
    clean_text = clean_pdb_for_receptor(pdb_text)

    with tempfile.TemporaryDirectory() as tmpdir:
        clean_pdb_path = os.path.join(tmpdir, f"{pdb_id}_clean.pdb")
        with open(clean_pdb_path, "w") as f:
            f.write(clean_text)

        # 4. Convert to PDBQT
        convert_pdb_to_pdbqt(clean_pdb_path, out_path, obabel_bin)

    binding_box = {
        "center_x": cx, "center_y": cy, "center_z": cz,
        "size_x": 25.0,  "size_y": 25.0, "size_z": 25.0,
    }

    msg = (
        f"Receptor prepared from {pdb_id}. "
        + (f"Binding box centred on co-crystallised ligand {ligand_name}."
           if ligand_name else "No co-crystallised ligand found; box centred on Cα centroid.")
    )

    return {
        "receptor_path": out_path,
        "binding_box":   binding_box,
        "ligand_name":   ligand_name,
        "pdb_id":        pdb_id,
        "message":       msg,
    }


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _calpha_centroid(pdb_text: str) -> tuple[float, float, float]:
    xs, ys, zs = [], [], []
    for line in pdb_text.splitlines():
        if line.startswith("ATOM") and line[12:16].strip() == "CA":
            try:
                xs.append(float(line[30:38]))
                ys.append(float(line[38:46]))
                zs.append(float(line[46:54]))
            except ValueError:
                continue
    if not xs:
        return 0.0, 0.0, 0.0
    return round(sum(xs)/len(xs), 2), round(sum(ys)/len(ys), 2), round(sum(zs)/len(zs), 2)


def _cached_result(pdb_id: str, out_path: str) -> dict[str, Any]:
    raise NotImplementedError


async def _cached_result(pdb_id: str, out_path: str, meta_path: str) -> dict[str, Any]:
    """
    Return cached receptor result while preserving a correct binding box.

    Priority:
      1) Read stored metadata sidecar if present.
      2) Otherwise re-download PDB and recompute centroid (fast) without reconversion.
    """
    # 1) Sidecar metadata
    try:
        if os.path.exists(meta_path) and os.path.getsize(meta_path) > 0:
            with open(meta_path, "r", encoding="utf-8") as f:
                meta = json.load(f)
            binding_box = meta.get("binding_box")
            ligand_name = meta.get("ligand_name")
            if isinstance(binding_box, dict) and all(k in binding_box for k in ("center_x", "center_y", "center_z", "size_x", "size_y", "size_z")):
                return {
                    "receptor_path": out_path,
                    "binding_box":   binding_box,
                    "ligand_name":   ligand_name,
                    "pdb_id":        pdb_id,
                    "message":       f"Using cached receptor for {pdb_id}. Binding box loaded from metadata.",
                }
    except Exception:
        pass

    # 2) Recompute centroid from PDB (no reconversion needed)
    try:
        pdb_text = await download_pdb(pdb_id)
        centroid = find_ligand_centroid(pdb_text)
        if centroid:
            cx, cy, cz, ligand_name = centroid
            msg = f"Using cached receptor for {pdb_id}. Binding box recomputed from co-crystallised ligand {ligand_name}."
        else:
            cx, cy, cz = _calpha_centroid(pdb_text)
            ligand_name = None
            msg = f"Using cached receptor for {pdb_id}. No co-crystallised ligand found; box centred on Cα centroid."

        binding_box = {
            "center_x": cx, "center_y": cy, "center_z": cz,
            "size_x": 25.0,  "size_y": 25.0, "size_z": 25.0,
        }

        # Best-effort: persist metadata for future fast loads
        try:
            with open(meta_path, "w", encoding="utf-8") as f:
                json.dump({"binding_box": binding_box, "ligand_name": ligand_name}, f)
        except Exception:
            pass

        return {
            "receptor_path": out_path,
            "binding_box":   binding_box,
            "ligand_name":   ligand_name,
            "pdb_id":        pdb_id,
            "message":       msg,
        }
    except Exception:
        # Worst-case fallback: at least don't lie; tell user why box is unknown
        return {
            "receptor_path": out_path,
            "binding_box":   {"center_x": 0.0, "center_y": 0.0, "center_z": 0.0,
                              "size_x": 25.0, "size_y": 25.0, "size_z": 25.0},
            "ligand_name":   None,
            "pdb_id":        pdb_id,
            "message":       f"Using cached receptor for {pdb_id}, but failed to recompute binding box. Try preparing again.",
        }
