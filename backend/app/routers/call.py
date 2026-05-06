from fastapi import APIRouter
from app.schema.customer_schema import TriggerCallRequest
from app.services import call_service

router = APIRouter()

@router.post("/call")
async def trigger_call(payload: TriggerCallRequest):
    return await call_service.invoke_bolna_call_api(payload.customer_id, payload.loan_id)
