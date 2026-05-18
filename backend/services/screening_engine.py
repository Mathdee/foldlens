"""
Distributed Virtual Screening Engine.

Uses a multiprocessing worker pool to dock small molecules against a target.
When AutoDock Vina is installed and a receptor PDBQT is available, it runs
real docking. Otherwise it uses a physics-inspired scoring simulation that
produces realistic ΔG distributions for demonstration.

MapReduce pattern: map phase runs docking in parallel; reduce phase
aggregates and ranks by binding affinity.
"""
import math
import os
import random
import subprocess
import tempfile
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from multiprocessing import cpu_count
from typing import Any
from pathlib import Path
import re

# ---------------------------------------------------------------------------
# Optional RDKit — PAINS filter
# ---------------------------------------------------------------------------
try:
    from rdkit import Chem
    from rdkit.Chem.FilterCatalog import FilterCatalog, FilterCatalogParams as _FCP
    _pains_params = _FCP()
    _pains_params.AddCatalog(_FCP.FilterCatalogs.PAINS)
    _PAINS_CATALOG: FilterCatalog | None = FilterCatalog(_pains_params)
    RDKIT_AVAILABLE = True
except Exception:
    _PAINS_CATALOG = None
    RDKIT_AVAILABLE = False


def _check_pains(smiles: str) -> bool:
    """Return True if SMILES triggers a PAINS alert (requires RDKit)."""
    if not RDKIT_AVAILABLE or _PAINS_CATALOG is None or not smiles:
        return False
    try:
        mol = Chem.MolFromSmiles(smiles)  # type: ignore[name-defined]
        return mol is not None and _PAINS_CATALOG.HasMatch(mol)
    except Exception:
        return False


# ---------------------------------------------------------------------------
# Real docking only
# ---------------------------------------------------------------------------


# ---------------------------------------------------------------------------
# Docked pose persistence (for 3D visualization)
# ---------------------------------------------------------------------------

DOCKED_POSES_DIR = Path(__file__).parent.parent / "docked_poses"
DOCKED_POSES_DIR.mkdir(exist_ok=True)


def _safe_slug(text: str) -> str:
    t = (text or "").strip().lower()
    t = re.sub(r"[^a-z0-9]+", "-", t)
    return re.sub(r"(^-|-$)", "", t)[:80] or "molecule"


def _dock_single(
    molecule: dict[str, Any],
    protein_accession: str,
    use_vina: bool,
    receptor_path: str | None,
    box: dict | None = None,
    job_id: str | None = None,
) -> dict[str, Any]:
    """Worker function – runs in a separate process."""
    start = time.time()

    vina_bin = _find_vina() if use_vina else None
    if vina_bin and receptor_path and os.path.exists(receptor_path):
        pose_out_path = None
        if job_id:
            job_dir = DOCKED_POSES_DIR / job_id
            job_dir.mkdir(exist_ok=True)
            pose_out_path = str(job_dir / f"{_safe_slug(molecule.get('name', 'molecule'))}.pdbqt")

        score, saved_pose_path, vina_ok, vina_error = _run_real_vina(
            molecule, receptor_path, box, vina_bin, pose_out_path=pose_out_path
        )
    else:
        # Real-data-only: if we cannot run Vina, return an explicit error for this ligand.
        score = None
        saved_pose_path = None
        vina_ok = False
        vina_error = "AutoDock Vina or receptor PDBQT not available."

    elapsed = round(time.time() - start, 3)
    smiles  = molecule.get("smiles", "")
    return {
        "name":             molecule["name"],
        "smiles":           smiles,
        "mol_weight":       molecule.get("mol_weight"),
        "logp":             molecule.get("logp"),
        "rotatable_bonds":  molecule.get("rotatable_bonds"),
        "indication":       molecule.get("indication", ""),
        "chembl_id":        molecule.get("chembl_id", ""),
        "delta_g":          score,
        "elapsed_s":        elapsed,
        "method":           "AutoDock Vina" if vina_ok else "Vina failed",
        "pains_alert":      _check_pains(smiles),
        "pose_path":        saved_pose_path,
        "vina_ok":          vina_ok,
        "vina_error":       vina_error,
    }


def _run_real_vina(
    molecule: dict[str, Any],
    receptor_path: str,
    box: dict | None = None,
    vina_bin: str = "vina",
    *,
    pose_out_path: str | None = None,
) -> tuple[float | None, str | None, bool, str | None]:
    """
    Actual AutoDock Vina docking call.

    Requirements:
      - `vina`   binary on PATH  (AutoDock Vina 1.2+)
      - `obabel` binary on PATH  (Open Babel 3+, for SMILES → PDBQT)

    box dict keys (all in Angstroms):
      center_x, center_y, center_z   – binding site centre
      size_x,   size_y,   size_z     – search box dimensions (default 20×20×20 Å)

    If no box is provided, Vina uses the receptor bounding box (slower, less accurate).
    """
    # Default box: 20 Å cube — adequate for a blind docking run
    b = box or {}
    cx = b.get("center_x", 0.0)
    cy = b.get("center_y", 0.0)
    cz = b.get("center_z", 0.0)
    sx = b.get("size_x", 20.0)
    sy = b.get("size_y", 20.0)
    sz = b.get("size_z", 20.0)

    try:
        with tempfile.TemporaryDirectory() as tmpdir:
            ligand_path = os.path.join(tmpdir, "ligand.pdbqt")
            out_path    = os.path.join(tmpdir, "out.pdbqt")

            # Step 1: SMILES → 3D PDBQT
            # RDKit generates 3D coordinates (bypasses obabel rigid-fragments.txt corruption).
            # obabel then converts the SDF → PDBQT (format-only, no --gen3d needed).
            smiles = molecule.get("smiles") or ""
            if not smiles.strip():
                raise RuntimeError("Missing SMILES for this ligand (cannot generate ligand.pdbqt).")

            try:
                from rdkit import Chem
                from rdkit.Chem import AllChem
                from meeko import MoleculePreparation, PDBQTWriterLegacy

                rdmol = Chem.MolFromSmiles(smiles)
                if rdmol is None:
                    raise RuntimeError(f"RDKit could not parse SMILES: {smiles[:80]}")
                rdmol = Chem.AddHs(rdmol)
                result_embed = AllChem.EmbedMolecule(rdmol, AllChem.ETKDGv3())
                if result_embed != 0:
                    # ETKDGv3 failed — try with random coords as fallback
                    AllChem.EmbedMolecule(rdmol, AllChem.ETKDGv3(), randomSeed=0xDEAD)
                AllChem.MMFFOptimizeMolecule(rdmol, maxIters=2000)

                # meeko writes AutoDock-ready PDBQT directly from the RDKit mol.
                # It correctly merges non-polar Hs into heavy atom radii (exactly
                # as AutoDock/Vina expect) without obabel re-adding all Hs.
                prep = MoleculePreparation()
                setups = prep.prepare(rdmol)
                pdbqt_string, is_ok, err_msg = PDBQTWriterLegacy.write_string(setups[0])
                if not is_ok:
                    raise RuntimeError(f"meeko PDBQT writer error: {err_msg}")
                with open(ligand_path, "w") as fh:
                    fh.write(pdbqt_string)
                rdkit_ok = os.path.exists(ligand_path) and os.path.getsize(ligand_path) > 0
            except Exception as rdkit_exc:
                rdkit_ok = False
                rdkit_exc_msg = str(rdkit_exc)

            if not rdkit_ok:
                # Fallback: obabel SMILES → PDBQT with plain --gen3d (no fragment flags)
                obabel_bin = _find_obabel()
                if not obabel_bin:
                    raise RuntimeError(
                        "Open Babel (obabel) not found. "
                        "Download from https://github.com/openbabel/openbabel/releases"
                    )
                subprocess.run(
                    [obabel_bin, f"-:{smiles}", "-O", ligand_path, "--gen3d"],
                    capture_output=True,
                    check=True,
                    timeout=300,
                )

            if not os.path.exists(ligand_path) or os.path.getsize(ligand_path) == 0:
                raise RuntimeError("Ligand PDBQT generation produced an empty file")

            # Step 2: Vina docking
            vina_cmd = [
                vina_bin,
                "--receptor",       receptor_path,
                "--ligand",         ligand_path,
                "--out",            out_path,
                "--center_x",       str(cx),
                "--center_y",       str(cy),
                "--center_z",       str(cz),
                "--size_x",         str(sx),
                "--size_y",         str(sy),
                "--size_z",         str(sz),
                "--exhaustiveness", "8",   # 8 = good quality; raise to 16 for publication
                "--num_modes",      "5",
                "--energy_range",   "3",
            ]
            result = subprocess.run(
                vina_cmd, capture_output=True, text=True, timeout=300,
            )

            # Step 3: Parse best ΔG — Vina prints a table like:
            #   mode |   affinity | dist from best mode
            #      1 |      -8.5  |        0
            combined = result.stdout + result.stderr
            for line in combined.splitlines():
                stripped = line.strip()
                if stripped.startswith("1 ") or stripped.startswith("1\t"):
                    parts = stripped.split()
                    if len(parts) >= 2:
                        score = float(parts[1])
                        if pose_out_path:
                            try:
                                os.makedirs(os.path.dirname(pose_out_path), exist_ok=True)
                                # Persist the docked pose for visualization (protein+ligand overlay)
                                with open(out_path, "rb") as src, open(pose_out_path, "wb") as dst:
                                    dst.write(src.read())
                                return score, pose_out_path, True, None
                            except Exception:
                                return score, None, True, "Pose copy failed (docking succeeded but pose could not be saved)."
                        return score, None, True, None

            raise RuntimeError(f"Could not parse Vina output:\n{combined}")

    except Exception as exc:
        err = str(exc)
        return None, None, False, err

    return None, None, False, "Unknown Vina failure"


# ---------------------------------------------------------------------------
# MapReduce orchestrator
# ---------------------------------------------------------------------------

def run_screening(
    molecules: list[dict[str, Any]],
    protein_accession: str,
    receptor_path: str | None = None,
    max_workers: int | None = None,
) -> list[dict[str, Any]]:
    """
    Map phase: distribute docking tasks across worker processes.
    Reduce phase: collect, filter (ΔG < −6 kcal/mol = viable), rank.

    Returns ranked list of results sorted by ΔG (most negative = best).
    """
    workers = max_workers or min(cpu_count(), len(molecules), 8)
    use_vina = _check_vina_available()

    results: list[dict[str, Any]] = []

    with ProcessPoolExecutor(max_workers=workers) as executor:
        futures = {
            executor.submit(_dock_single, mol, protein_accession, use_vina, receptor_path): mol
            for mol in molecules
        }
        for future in as_completed(futures):
            try:
                results.append(future.result())
            except Exception as exc:
                mol = futures[future]
                results.append({
                    "name":    mol["name"],
                    "smiles":  mol.get("smiles", ""),
                    "delta_g": None,
                    "error":   str(exc),
                })

    # Reduce: sort by ΔG (ascending = most negative first)
    valid   = [r for r in results if r.get("delta_g") is not None]
    invalid = [r for r in results if r.get("delta_g") is None]
    valid.sort(key=lambda x: x["delta_g"])

    # Annotate rank and viability
    for i, r in enumerate(valid):
        r["rank"] = i + 1
        r["viable"] = r["delta_g"] <= -6.0

    return valid + invalid


# Known fallback locations to check when binaries are not on PATH
_OBABEL_FALLBACK_PATHS = [
    r"C:\Program Files\OpenBabel-3.1.1\obabel.exe",
    r"C:\Program Files (x86)\OpenBabel-3.1.1\obabel.exe",
    r"C:\Tools\openbabel\obabel.exe",
    r"C:\OpenBabel\obabel.exe",
]

_VINA_FALLBACK_PATHS = [
    r"C:\Tools\vina\vina.exe",
    r"C:\tools\vina\vina.exe",
    r"C:\Program Files\Vina\vina.exe",
    r"C:\AutoDock\vina.exe",
]

def _try_run(cmd: str) -> bool:
    """Return True if the binary runs and exits cleanly (returncode 0 or 1 — both mean it exists)."""
    try:
        result = subprocess.run(
            [cmd, "--version"], capture_output=True, timeout=5
        )
        # obabel exits with 0; some tools exit 1 on --version but still work
        return result.returncode in (0, 1)
    except (FileNotFoundError, OSError, subprocess.TimeoutExpired):
        return False


def _find_obabel() -> str | None:
    """Return the obabel executable path, checking PATH then known fallback locations.
    Does NOT use os.path.isfile() — that fails on C:\\Program Files due to Windows ACLs."""
    # Try PATH first (works if user added the folder to PATH)
    if _try_run("obabel"):
        return "obabel"
    # Try hardcoded fallback locations without isfile() check
    for path in _OBABEL_FALLBACK_PATHS:
        if _try_run(path):
            return path
    return None


def _find_vina() -> str | None:
    """Return the vina executable path, checking PATH then known fallback locations.
    Does NOT use os.path.isfile() — that fails on C:\\Program Files due to Windows ACLs."""
    if _try_run("vina"):
        return "vina"
    for path in _VINA_FALLBACK_PATHS:
        if _try_run(path):
            return path
    return None


def _check_vina_available() -> bool:
    return _find_vina() is not None
