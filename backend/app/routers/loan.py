from typing import Optional

from fastapi import APIRouter, File, Query, UploadFile

from app.schema.loan_schema import MarkPaidRequest
from app.services import loan_service

router = APIRouter()


@router.post("/loans/upload")
async def upload_loans(file: UploadFile = File(...)):
    return await loan_service.upload_loans_csv(file)


@router.get("/loans")
async def list_loans(
    status: Optional[str] = Query(default=None),
    retry_due: Optional[bool] = Query(default=None),
    search: Optional[str] = Query(default=None),
    callable_only: Optional[bool] = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
):
    return await loan_service.list_loans(
        status,
        retry_due,
        search,
        callable_only,
        page,
        page_size,
    )


@router.post("/loans/{loan_id}/call")
async def trigger_loan_call(loan_id: str):
    return await loan_service.trigger_loan_call(loan_id)


@router.patch("/loans/{loan_id}/mark-paid")
async def mark_loan_paid(loan_id: str, payload: MarkPaidRequest | None = None):
    return await loan_service.mark_loan_paid(loan_id)


@router.get("/loans/{loan_id}/calls")
async def get_loan_calls(loan_id: str):
    return await loan_service.get_loan_calls(loan_id)
