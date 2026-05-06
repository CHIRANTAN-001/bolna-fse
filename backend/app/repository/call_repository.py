from app.db import DBConnection

class CallRepository:
    def __init__(self, conn: DBConnection):
        self.conn = conn
        
    async def get_call(self, call_id: str):
        return await self.conn.fetchrow(
            "SELECT status, loan_id, customer_id FROM calls WHERE call_id = $1",
            call_id
        )

    async def insert_call(self, call_id, customer_id, loan_id, status, transcript, duration, commitment_date):
        return await self.conn.execute(
            """
            INSERT INTO calls (
                call_id, customer_id, loan_id, status, transcript, duration, commitment_date,
                last_called_at, created_at, updated_at
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW(), NOW())
            """,
            call_id, customer_id, loan_id, status, transcript, duration, commitment_date
        )

    async def update_call(self, call_id, status, transcript, duration):
        return await self.conn.execute(
            """
            UPDATE calls
            SET status = $1,
                transcript = COALESCE($2, transcript),
                duration = COALESCE($3, duration),
                last_called_at = NOW(),
                updated_at = NOW()
            WHERE call_id = $4
            """,
            status, transcript, duration, call_id
        )

    async def update_outcome(self, call_id, outcome):
        return await self.conn.execute(
            """
            UPDATE calls
            SET outcome = $1, updated_at = NOW()
            WHERE call_id = $2
            """,
            outcome, call_id
        )

    async def update_commitment_date(self, call_id, commitment_date):
        return await self.conn.execute(
            """
            UPDATE calls
            SET commitment_date = $1, updated_at = NOW()
            WHERE call_id = $2
            """,
            commitment_date, call_id
        )

    async def get_calls(self):
        return await self.conn.fetch(
            """
            SELECT * FROM calls ORDER BY created_at DESC
            """
        )

    async def get_calls_by_loan(self, loan_id: str):
        return await self.conn.fetch(
            """
            SELECT *
            FROM calls
            WHERE loan_id = $1
            ORDER BY created_at DESC
            """,
            loan_id,
        )
    
