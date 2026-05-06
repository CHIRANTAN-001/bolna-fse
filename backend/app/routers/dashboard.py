from fastapi import APIRouter

from app.services import loan_service

router = APIRouter()


@router.get("/dashboard/summary")
async def dashboard_summary():
    return await loan_service.dashboard_summary()
