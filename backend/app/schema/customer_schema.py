from pydantic import BaseModel, Field
from datetime import date
from typing import Optional

class CreateCustomerRequest(BaseModel):
    name: str = Field(..., min_length=1)
    phone: str = Field(..., min_length=10)
    loan_amount: float = Field(..., gt=0)
    due_date: date
    external_loan_ref: Optional[str] = None


class TriggerCallRequest(BaseModel):
    customer_id: str = Field(..., min_length=1)
    loan_id: str = Field(..., min_length=1)
