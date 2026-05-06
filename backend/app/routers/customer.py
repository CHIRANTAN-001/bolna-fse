from fastapi import APIRouter
from app.schema.customer_schema import CreateCustomerRequest
from app.services import customer_service

router = APIRouter()

@router.post("/customers")
async def create_customer(payload: CreateCustomerRequest):
    return await customer_service.create_customer(payload)