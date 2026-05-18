"""
FoldLens Backend — FastAPI application entry point.
"""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from routers.protein import router as protein_router
from routers.screening import router as screening_router
from routers.receptor import router as receptor_router
from routers.clinical import router as clinical_router

app = FastAPI(
    title="FoldLens API",
    description="Distributed virtual screening & biological context engine.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(protein_router)
app.include_router(screening_router)
app.include_router(receptor_router)
app.include_router(clinical_router)


@app.get("/api/health")
async def health():
    from services.context_engine import get_available_model
    from services.screening_engine import _find_vina, _find_obabel
    model      = await get_available_model()
    vina_path  = _find_vina()
    obabel_path = _find_obabel()
    return {
        "status":       "ok",
        "ollama_model": model or "unavailable — start Ollama and pull gemma4",
        "vina":         vina_path or "not found — download from github.com/ccsb-scripps/AutoDock-Vina/releases",
        "obabel":       obabel_path or "not found — download from github.com/openbabel/openbabel/releases",
    }
