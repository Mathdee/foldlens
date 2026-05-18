# FoldLens

**AI-powered drug repurposing — Gemma 4 acts as your Lead Medicinal Chemist.**

FoldLens docks 3,000+ FDA-approved drugs against any protein target using physics-based AutoDock Vina, then deploys Gemma 4 locally to explain *why* each hit binds, flag on-target toxicity risks for the new patient population, and propose a specific bioisosteric modification to decouple the drug's original mechanism from its new use. Everything runs on your machine — no cloud, no API keys, no data leaves your network.

> **Validation:** In a blind screen against the SMN Tudor domain (SMA), FoldLens ranked Risdiplam — an FDA-approved SMA drug — in the top 10 out of 3,053 candidates without being given any disease context.

---

## What You Need to Install First

Install all five prerequisites before running anything else. Each one is required.

### 1. Python 3.11+
Download and install from **https://python.org**

> During install, **check "Add Python to PATH"** — this is critical.

Verify:
```
python --version
```

---

### 2. Node.js 18+
Download and install from **https://nodejs.org** (use the LTS version)

Verify:
```
node --version
```

---

### 3. Ollama + Gemma 4
Download and install Ollama from **https://ollama.com**, then pull the model:

```
ollama pull gemma4:latest
```

> This downloads ~9 GB. On a slower machine, use `gemma4:2b` (~1.5 GB) instead — then open `backend/services/context_engine.py` and move `"gemma4:2b"` to the top of the `PREFERRED_MODELS` list.

Make sure Ollama is **running in the background** before starting the backend. On Windows it starts automatically after install. On Mac/Linux run `ollama serve`.

Verify:
```
ollama list
```
You should see `gemma4:latest` in the output.

---

### 4. AutoDock Vina 1.2.7
Download the Windows binary from:
**https://github.com/ccsb-scripps/AutoDock-Vina/releases**

Download `vina_1.2.7_windows_x86_64.exe`, rename it to `vina.exe`, and place it somewhere permanent (e.g. `C:\Tools\vina\vina.exe`).

Then add that folder to your **System PATH**:
> Search "environment variables" in Windows → Edit System Environment Variables → Path → New → paste the folder path (e.g. `C:\Tools\vina`)

Verify:
```
vina --version
```
Expected output: `AutoDock Vina v1.2.7`

---

### 5. Open Babel 3.1.1
Download the Windows installer from:
**https://github.com/openbabel/openbabel/releases/tag/openbabel-3-1-1**

Download `OpenBabel-3.1.1-x64.exe` and run the installer. **Check "Add to PATH"** during install.

Verify:
```
obabel --version
```
Expected output: `Open Babel 3.1.1`

---

## Running FoldLens

Once all five prerequisites are installed and verified, open **two separate terminal windows** (or Command Prompt windows) from the project root folder.

### Terminal 1 — Backend

**Windows:**
```
start-backend.bat
```

**Mac / Linux:**
```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --reload --port 8001
```

Wait until you see:
```
Application startup complete.
```

---

### Terminal 2 — Frontend

**Windows:**
```
start-frontend.bat
```

**Mac / Linux:**
```bash
cd frontend
npm install
npm run dev
```

Wait until you see:
```
Local: http://localhost:5173/
```

---

### Open the app

Go to **http://localhost:5173** in your browser.

The status bar at the top of the page will show green checkmarks for Backend and Ollama when everything is connected correctly.

---

## How to Use

### Step 1 — Load a protein
Enter a UniProt accession in the search bar and press Enter.

| Accession | Gene | Disease |
|-----------|------|---------|
| `Q16637` | SMN1 | Spinal Muscular Atrophy |
| `P00533` | EGFR | Lung / breast cancer |
| `P04637` | TP53 | Pan-cancer |
| `P00441` | SOD1 | ALS |
| `P10636` | MAPT | Alzheimer's |
| `P68871` | HBB  | Sickle cell anemia |

Gemma 4 will generate a citation-grounded protein brief from live UniProt, ClinVar, and ChEMBL data.

### Step 2 — Prepare a receptor
In the **Receptor Preparation** panel, enter a PDB ID (e.g. `1G5V` for SMN) and click **Prepare Receptor**. FoldLens downloads the PDB file, strips it to Model 1 only, removes all non-protein atoms, and converts it to a Vina-ready PDBQT. The binding box is auto-detected from the co-crystallised ligand.

### Step 3 — Run screening
Click **Run Screening**. Results stream live into the leaderboard ranked by binding affinity (ΔG). A full 3,000-compound screen takes ~30–60 minutes depending on your CPU. Use the drug class and MW filters to narrow the results while it runs.

### Step 4 — Generate AI reports
Click **Generate Reports (Top 3)** to send the top filtered hits to Gemma 4. Each report contains:
1. **Structural Binding Hypothesis** — why this scaffold fits the target pocket
2. **On-Target Toxicity Risk** — what the drug's original mechanism does to a patient without the original disease
3. **Hit-to-Lead Optimization** — a specific bioisosteric modification proposal to decouple the original activity from the new binding

### Step 5 — Drill-down safety check
Click any molecule row to load its 3D docked pose in the Mol* viewer and run a plain-language acute toxicity assessment against any disease you specify.

---

## Architecture

```
Browser (React + Vite)       :5173
         │ /api/*
FastAPI + uvicorn             :8001
  ├── Context Engine
  │     UniProt · ClinVar · ChEMBL  →  Gemma 4 (RAG)
  ├── Receptor Prep
  │     PDB download · clean (Model 1 only) · obabel → PDBQT
  └── Screening Engine
        ProcessPoolExecutor (parallel workers)
          RDKit 3D embed · meeko PDBQT · AutoDock Vina
          MapReduce → SSE leaderboard stream
                 │ :11434
               Ollama — gemma4:latest
```

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 18, TypeScript, Vite |
| 3D Viewer | Mol* (molstar) |
| Backend | Python 3.11, FastAPI, uvicorn |
| AI Model | Gemma 4 via Ollama |
| Docking | AutoDock Vina 1.2.7 |
| Ligand prep | RDKit + meeko |
| Molecular filters | RDKit (Lipinski Rule of Five, PAINS) |
| Databases | UniProt REST, NCBI E-utils, ChEMBL REST |

---

## Troubleshooting

**Backend won't start / module not found**
Run `pip install -r requirements.txt` manually from the `backend/` folder.

**Ollama connection error in the UI**
Make sure Ollama is running. On Windows, check the system tray. On Mac/Linux run `ollama serve` in a separate terminal.

**"vina not found" or "obabel not found" errors**
The binaries are not on your PATH. Re-check the PATH setup for each tool and restart your terminal.

**Receptor preparation fails**
The PDB ID may not exist or RCSB may be temporarily unavailable. Try a different PDB ID or wait a moment and retry.

**Gemma 4 takes a long time on the first request**
Normal — the model is loading into memory. Subsequent requests are faster. Consider running `ollama run gemma4:latest "hello"` once before using the app to warm it up.

---

## Privacy

- No cloud inference — Gemma 4 runs entirely on your local machine via Ollama
- No telemetry — the only outbound requests are to public biological databases (UniProt, NCBI, ChEMBL) for the target you query
- Proprietary drug targets and early-stage IP never leave your network
