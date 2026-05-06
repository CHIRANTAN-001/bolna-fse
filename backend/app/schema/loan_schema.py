from pydantic import BaseModel
from typing import Optional


class MarkPaidRequest(BaseModel):
    payment_reference: Optional[str] = None
