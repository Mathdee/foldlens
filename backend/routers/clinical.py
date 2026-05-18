"""
Clinical intelligence router.

Provides two Gemma 4–powered endpoints:
  POST /api/clinical-risk         — acute on-target toxicity assessment
  POST /api/generate-hypothesis   — three-section medicinal chemist analysis
                                    (structural rationale + on-target risk +
                                     hit-to-lead optimization)
"""

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from services.context_engine import generate_clinical_risk_assessment, generate_hypothesis


router = APIRouter(prefix="/api", tags=["clinical"])


class ClinicalRiskRequest(BaseModel):
    drug_name: str = Field(..., min_length=1)
    primary_indication: str = Field("", description="Original approved indication")
    new_indication: str = Field(..., min_length=1, description="Proposed repurposed indication")


@router.post("/clinical-risk")
async def clinical_risk(req: ClinicalRiskRequest):
    try:
        return await generate_clinical_risk_assessment(
            drug_name=req.drug_name,
            primary_indication=req.primary_indication,
            new_indication=req.new_indication,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc))


class HypothesisRequest(BaseModel):
    protein_id: str = Field(..., min_length=1, description="UniProt accession or PDB ID")
    drug_name: str = Field(..., min_length=1)
    original_indication: str = Field("", description="Original approved indication of the drug")
    binding_affinity: float = Field(..., description="Vina ΔG in kcal/mol (negative = better)")


@router.post("/generate-hypothesis")
async def generate_hypothesis_endpoint(req: HypothesisRequest):
    """
    Generate a three-section medicinal chemistry hypothesis for a docking hit:
      1. Structural Binding Hypothesis — why the scaffold fits the pocket
      2. Mechanism-Dependent Risk Assessment — on-target toxicity in new patient
      3. Hit-to-Lead Engineering — bioisosteric modification to decouple activities
    """
    try:
        return await generate_hypothesis(
            protein_id=req.protein_id,
            drug_name=req.drug_name,
            original_indication=req.original_indication,
            binding_affinity=req.binding_affinity,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc))

