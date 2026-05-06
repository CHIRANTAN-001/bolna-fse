from app.db import database
from app.repository.customer_repository import CustomerRepository
from app.repository.loan_repository import LoanRepository
from app.schema.customer_schema import CreateCustomerRequest
from fastapi import HTTPException

async def create_customer(payload: CreateCustomerRequest):
    async with database.connection() as conn:
        async with conn.transaction():
            customer_repo = CustomerRepository(conn)
            loan_repo = LoanRepository(conn)

            if payload.external_loan_ref:
                existing_loan = await loan_repo.get_loan_by_external_ref(payload.external_loan_ref)
                if existing_loan:
                    raise HTTPException(
                        status_code=409,
                        detail="Loan with this external_loan_ref already exists",
                    )
            
            customer = await customer_repo.create_or_get_customer(
                payload.name, payload.phone
            )
            if not customer:
                raise Exception("Customer creation failed")

            loan = await loan_repo.create_loan(
                customer["id"],
                payload.loan_amount,
                payload.due_date,
                payload.external_loan_ref,
            )
            if not loan:
                raise Exception("Loan creation failed")
            
        return {
            "customer_id": customer["id"], 
            "loan_id": loan["id"],
        }    
