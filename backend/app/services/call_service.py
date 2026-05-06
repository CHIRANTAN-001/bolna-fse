from app.config import settings
from app.db import database
from app.repository.customer_repository import CustomerRepository
from app.repository.loan_repository import LoanRepository
from fastapi import HTTPException
from datetime import datetime, timezone, timedelta
import httpx
import logging

logger = logging.getLogger(__name__)


def format_inr(amount: float) -> str:
    amt = int(amount)
    if amt >= 10000000:
        return f"{amt / 10000000:.2f} crore"
    if amt >= 100000:
        lakhs = amt / 100000
        return f"{lakhs:.2f} lakh".replace(".00", "")
    return f"{amt:,}"


def get_verified_numbers() -> set[str]:
    return {
        phone.strip()
        for phone in settings.bolna_verified_numbers.split(",")
        if phone.strip()
    }


def ensure_call_allowed(customer, loan):
    if customer["phone"] not in get_verified_numbers():
        raise HTTPException(
            status_code=400,
            detail="Bolna trial account can only call verified demo numbers",
        )

    if loan["status"] in ("paid", "closed"):
        raise HTTPException(status_code=400, detail="Loan is already paid or closed")

    if loan["retry_count"] >= loan["max_retries"]:
        raise HTTPException(status_code=400, detail="Maximum retry attempts reached")

    if loan["next_retry_at"] and loan["next_retry_at"] > datetime.now():
        raise HTTPException(
            status_code=400,
            detail=f"Loan is not retryable until {loan['next_retry_at']}",
        )

    # Idempotency cooldown: block a second call if one was triggered < 30 s ago.
    # This is the backend-level guard against double-clicks or concurrent requests
    # that slip past the frontend lock at the same time.
    if loan["last_called_at"]:
        last_called = loan["last_called_at"]
        # Normalise to offset-naive UTC for comparison
        if hasattr(last_called, "tzinfo") and last_called.tzinfo is not None:
            last_called = last_called.astimezone(timezone.utc).replace(tzinfo=None)
        cooldown_seconds = 30
        if datetime.utcnow() - last_called < timedelta(seconds=cooldown_seconds):
            raise HTTPException(
                status_code=409,
                detail=(
                    f"A call for this loan was triggered {cooldown_seconds} seconds ago. "
                    "Please wait before trying again."
                ),
            )


async def invoke_bolna_call_api(customer_id: str, loan_id: str):
    async with database.connection() as conn:
        customer_repo = CustomerRepository(conn)
        loan_repo = LoanRepository(conn)

        customer = await customer_repo.get_customer(customer_id)
        if not customer:
            raise HTTPException(status_code=404, detail="Customer not found")

        loan = await loan_repo.get_loan_for_customer(loan_id, customer_id)
        if not loan:
            raise HTTPException(status_code=404, detail="Loan not found for customer")

        ensure_call_allowed(customer, loan)

    url = settings.bolna_base_url

    payload = {
        "agent_id": settings.bolna_agent_id,
        "recipient_phone_number": customer["phone"],
        "user_data": {
            "customer_id": str(customer["id"]),
            "loan_id": str(loan["id"]),
            "name": customer["name"],
            "loan_amount": format_inr(float(loan["loan_amount"])),
            "due_date": (
                loan["due_date"].strftime("%d %B %Y") if loan["due_date"] else ""
            ),
        },
        "agent_data": {"voice_id": "Zina"},
    }

    headers = {
        "Authorization": f"Bearer {settings.bolna_api_key}",
        "Content-Type": "application/json",
    }

    async with httpx.AsyncClient() as client:
        res = await client.post(url, json=payload, headers=headers)

    res.raise_for_status()
    response_data = res.json()

    async with database.connection() as conn:
        loan_repo = LoanRepository(conn)
        await loan_repo.mark_called(loan["id"])

    logger.info(f"Response: {response_data}")
    return response_data


async def invoke_bolna_call_for_loan(loan_id: str):
    async with database.connection() as conn:
        loan_repo = LoanRepository(conn)
        loan = await loan_repo.get_loan_with_customer(loan_id)
        if not loan:
            raise HTTPException(status_code=404, detail="Loan not found")

    return await invoke_bolna_call_api(str(loan["customer_id"]), loan_id)
