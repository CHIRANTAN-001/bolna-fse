from app.db import database
import logging
from app.repository.call_repository import CallRepository
from app.repository.loan_repository import LoanRepository
from app.constants.enums import CALL_STATUS, CALL_OUTCOME, LOAN_STATUS
from app.constants.priority import STATE_PRIORITY
from datetime import date
import re

logger = logging.getLogger(__name__)



def classify_outcome(transcript: str | None):
    if not transcript:
        return CALL_OUTCOME["NO_ANSWER"]

    t = transcript.lower().strip()

    # normalize text (remove punctuation noise)
    t = re.sub(r"[^\w\s']", " ", t)

    # ---- HIGH PRIORITY (must come first) ----
    already_paid_patterns = [
        r"\balready paid\b",
        r"\bpaid already\b",
        r"\bi have paid\b",
        r"\bi've paid\b",
        r"\bpayment done\b",
        r"\bpaid the amount\b",
        r"\bjust paid\b"
    ]
    if any(re.search(p, t) for p in already_paid_patterns):
        return CALL_OUTCOME["ALREADY_PAID"]

    # ---- COMMITTED ----
    committed_patterns = [
        r"\bwill pay\b",
        r"\bpay soon\b",
        r"\bpay within\b",
        r"\bplanning to pay\b",
        r"\bi will clear\b",
        r"\bi can pay\b",
        r"\bi'll pay\b"
    ]
    if any(re.search(p, t) for p in committed_patterns):
        return CALL_OUTCOME["COMMITTED"]

    # ---- DECLINED ----
    declined_patterns = [
        r"\bcan't pay\b",
        r"\bcannot pay\b",
        r"\bwon't pay\b",
        r"\bnot paying\b",
        r"\bno money\b",
        r"\bunable to pay\b"
    ]
    if any(re.search(p, t) for p in declined_patterns):
        return CALL_OUTCOME["DECLINED"]

    return CALL_OUTCOME["INCONCLUSIVE"]

def get_recipient_data(payload: dict):
    context_details = payload.get("context_details") or {}
    return context_details.get("recipient_data") or {}


def get_commitment_date(payload: dict):
    extracted_data = payload.get("extracted_data") or {}
    commitment_root = extracted_data.get("commitment_date") or {}
    commitment_data = commitment_root.get("commitment_date") or {}
    commitment_value = commitment_data.get("subjective") or commitment_data.get("objective")

    if not commitment_value:
        return None

    try:
        return date.fromisoformat(commitment_value)
    except ValueError:
        logger.warning(f"Invalid commitment_date format received: {commitment_value}")
        return None


async def handle_webhook(payload: dict):
    call_id = payload.get("id") or payload.get("call_id")
    status = payload.get("status") or None
    transcript = payload.get("transcript", "")
    duration = payload.get("conversation_duration", 0)
    recipient_data = get_recipient_data(payload)
    customer_id = payload.get("customer_id") or recipient_data.get("customer_id")
    loan_id = payload.get("loan_id") or recipient_data.get("loan_id")
    commitment_date = get_commitment_date(payload)

    
    logger.info(f"Received webhook for call_id: {call_id}, status: {status}, transcript: {transcript}, duration: {duration}")

    if not call_id:
        logger.warning("Webhook received without call_id")
        return
    
    async with database.connection() as conn:
        async with conn.transaction():
            call_repo = CallRepository(conn)
            loan_repo = LoanRepository(conn)
            
            existing_call = await call_repo.get_call(call_id=call_id)
            
            if existing_call:
                target_call = existing_call
            
            else:
                if customer_id and loan_id:
                    await call_repo.insert_call(
                        call_id,
                        customer_id,
                        loan_id,
                        status,
                        transcript,
                        duration,
                        commitment_date,
                    )
                    target_call = {
                        "status": status,
                        "loan_id": loan_id,
                        "customer_id": customer_id,
                    }
                else:
                    logger.warning(
                        f"Missing customer_id/loan_id in webhook payload for call_id: {call_id}"
                    )
                    return

            if not status:
                if not existing_call:
                    return
            
            current_priority = STATE_PRIORITY.get(target_call["status"], 0)
            new_priority = STATE_PRIORITY.get(status, 0) # type: ignore
            
            if new_priority < current_priority:
                return

            await call_repo.update_call(call_id, status, transcript, duration)

            if commitment_date:
                await call_repo.update_commitment_date(call_id, commitment_date)
            
            if status in (
                CALL_STATUS["COMPLETED"],
                CALL_STATUS["CALL_DISCONNECTED"],
                CALL_STATUS["FAILED"],
            ):
                outcome = classify_outcome(transcript)
                await call_repo.update_outcome(call_id, outcome)

                if outcome == CALL_OUTCOME["COMMITTED"]:
                    await loan_repo.mark_committed(target_call["loan_id"], commitment_date)
                elif outcome == CALL_OUTCOME["ALREADY_PAID"]:
                    await loan_repo.mark_paid(target_call["loan_id"])
                elif outcome in (
                    CALL_OUTCOME["NO_ANSWER"],
                    CALL_OUTCOME["DECLINED"],
                    CALL_OUTCOME["INCONCLUSIVE"],
                ):
                    await loan_repo.schedule_retry(target_call["loan_id"])
