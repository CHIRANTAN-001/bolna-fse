import csv
import io
from datetime import date, datetime
from decimal import Decimal
from typing import Optional

from fastapi import HTTPException, UploadFile

from app.db import database
from app.constants.enums import LOAN_STATUS
from app.repository.call_repository import CallRepository
from app.repository.customer_repository import CustomerRepository
from app.repository.loan_repository import LoanRepository
from app.services.call_service import invoke_bolna_call_for_loan


def serialize_record(record):
    if record is None:
        return None

    result = {}
    for key, value in dict(record).items():
        if isinstance(value, Decimal):
            result[key] = float(value)
        elif isinstance(value, (date, datetime)):
            result[key] = value.isoformat()
        else:
            result[key] = value
    return result


async def upload_loans_csv(file: UploadFile):
    content = await file.read()
    rows = csv.DictReader(io.StringIO(content.decode("utf-8-sig")))
    required_columns = {"name", "phone", "loan_amount", "due_date"}

    if not rows.fieldnames or not required_columns.issubset(set(rows.fieldnames)):
        raise HTTPException(
            status_code=400,
            detail="CSV must include name, phone, loan_amount, due_date columns",
        )

    imported = []
    errors = []

    async with database.connection() as conn:
        async with conn.transaction():
            customer_repo = CustomerRepository(conn)
            loan_repo = LoanRepository(conn)

            for index, row in enumerate(rows, start=2):
                try:
                    name = (row.get("name") or "").strip()
                    phone = (row.get("phone") or "").strip()
                    loan_amount = float((row.get("loan_amount") or "").strip())
                    due_date = date.fromisoformat((row.get("due_date") or "").strip())
                    external_loan_ref = (row.get("external_loan_ref") or "").strip() or None

                    if not name or not phone:
                        raise ValueError("name and phone are required")

                    if external_loan_ref:
                        existing_loan = await loan_repo.get_loan_by_external_ref(external_loan_ref)
                        if existing_loan:
                            raise ValueError("duplicate external_loan_ref")

                    customer = await customer_repo.create_or_get_customer(name, phone)
                    loan = await loan_repo.create_loan(
                        customer["id"],
                        loan_amount,
                        due_date,
                        external_loan_ref,
                    )

                    imported.append(
                        {
                            "row": index,
                            "customer_id": customer["id"],
                            "loan_id": loan["id"],
                            "external_loan_ref": external_loan_ref,
                        }
                    )
                except Exception as exc:
                    errors.append({"row": index, "error": str(exc)})

    return {
        "imported_count": len(imported),
        "error_count": len(errors),
        "imported": imported,
        "errors": errors,
    }


async def list_loans(
    status: Optional[str] = None,
    retry_due: Optional[bool] = None,
    search: Optional[str] = None,
    callable_only: Optional[bool] = None,
    page: int = 1,
    page_size: int = 10,
):
    page = max(page, 1)
    page_size = min(max(page_size, 1), 100)
    offset = (page - 1) * page_size

    async with database.connection() as conn:
        loan_repo = LoanRepository(conn)
        total = await loan_repo.count_loans(status, retry_due, search, callable_only)
        loans = await loan_repo.list_loans(
            status,
            retry_due,
            search,
            callable_only,
            page_size,
            offset,
        )

    return {
        "items": [serialize_record(loan) for loan in loans],
        "page": page,
        "page_size": page_size,
        "total": total,
        "total_pages": (total + page_size - 1) // page_size if total else 1,
    }


async def dashboard_summary():
    async with database.connection() as conn:
        loan_repo = LoanRepository(conn)
        summary = await loan_repo.get_dashboard_summary()

    return serialize_record(summary)


async def mark_loan_paid(loan_id: str):
    async with database.connection() as conn:
        async with conn.transaction():
            loan_repo = LoanRepository(conn)
            loan = await loan_repo.get_loan_with_customer(loan_id)
            if not loan:
                raise HTTPException(status_code=404, detail="Loan not found")
            # Prevent duplicate mark-paid operations
            if loan['status'] == LOAN_STATUS["PAID"]:
                raise HTTPException(status_code=400, detail="Loan is already marked as paid")
            await loan_repo.mark_paid(loan_id)

    return {"loan_id": loan_id, "status": "paid"}


async def trigger_loan_call(loan_id: str):
    return await invoke_bolna_call_for_loan(loan_id)


async def get_loan_calls(loan_id: str):
    async with database.connection() as conn:
        loan_repo = LoanRepository(conn)
        call_repo = CallRepository(conn)
        loan = await loan_repo.get_loan_with_customer(loan_id)
        if not loan:
            raise HTTPException(status_code=404, detail="Loan not found")
        calls = await call_repo.get_calls_by_loan(loan_id)

    return [serialize_record(call) for call in calls]
