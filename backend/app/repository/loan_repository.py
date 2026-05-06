from app.db import DBConnection
from app.constants.enums import LOAN_STATUS
from datetime import date
from typing import Optional

class LoanRepository:
    def __init__(self, conn: DBConnection) -> None:
        self.conn = conn
    
    async def create_loan(
        self,
        customer_id: str,
        loan_amount: float,
        due_date: date,
        external_loan_ref: Optional[str] = None,
    ):
        return await self.conn.fetchrow(
            """
            INSERT INTO loans (customer_id, external_loan_ref, loan_amount, due_date, status)
            VALUES ($1, $2, $3, $4, $5)
            RETURNING id, customer_id, external_loan_ref
            """,
            customer_id, external_loan_ref, loan_amount, due_date, LOAN_STATUS["PENDING"]
        )

    async def get_loan_by_external_ref(self, external_loan_ref: str):
        return await self.conn.fetchrow(
            """
            SELECT id, customer_id, external_loan_ref
            FROM loans
            WHERE external_loan_ref = $1
            """,
            external_loan_ref,
        )

    async def get_loan_for_customer(self, loan_id: str, customer_id: str):
        return await self.conn.fetchrow(
            """
            SELECT
                id, customer_id, external_loan_ref, loan_amount, due_date, status,
                retry_count, max_retries, next_retry_at, last_called_at
            FROM loans
            WHERE id = $1 AND customer_id = $2
            """,
            loan_id, customer_id
        )

    async def get_loan_with_customer(self, loan_id: str):
        return await self.conn.fetchrow(
            """
            SELECT
                l.id, l.customer_id, l.external_loan_ref, l.loan_amount, l.due_date,
                l.status, l.retry_count, l.max_retries, l.next_retry_at,
                l.last_called_at, c.name, c.phone
            FROM loans l
            JOIN customers c ON c.id = l.customer_id
            WHERE l.id = $1
            """,
            loan_id,
        )

    def _build_loan_filters(
        self,
        status: Optional[str],
        retry_due: Optional[bool],
        search: Optional[str],
        callable_only: Optional[bool],
    ):
        conditions = []
        values = []

        if status:
            values.append(status)
            conditions.append(f"l.status = ${len(values)}")

        if retry_due is True:
            conditions.append("l.next_retry_at IS NOT NULL AND l.next_retry_at <= NOW()")
        elif retry_due is False:
            conditions.append("(l.next_retry_at IS NULL OR l.next_retry_at > NOW())")

        if search:
            values.append(f"%{search}%")
            idx = len(values)
            conditions.append(
                f"(c.name ILIKE ${idx} OR c.phone ILIKE ${idx} OR l.external_loan_ref ILIKE ${idx})"
            )

        if callable_only:
            conditions.append("l.status NOT IN ('paid', 'closed')")
            conditions.append("l.retry_count < l.max_retries")
            conditions.append("(l.next_retry_at IS NULL OR l.next_retry_at <= NOW())")

        where_clause = f"WHERE {' AND '.join(conditions)}" if conditions else ""
        return where_clause, values

    async def count_loans(
        self,
        status: Optional[str] = None,
        retry_due: Optional[bool] = None,
        search: Optional[str] = None,
        callable_only: Optional[bool] = None,
    ):
        where_clause, values = self._build_loan_filters(
            status, retry_due, search, callable_only
        )

        return await self.conn.fetchval(
            f"""
            SELECT COUNT(*)::INT
            FROM loans l
            JOIN customers c ON c.id = l.customer_id
            {where_clause}
            """,
            *values,
        )

    async def list_loans(
        self,
        status: Optional[str] = None,
        retry_due: Optional[bool] = None,
        search: Optional[str] = None,
        callable_only: Optional[bool] = None,
        limit: int = 10,
        offset: int = 0,
    ):
        where_clause, values = self._build_loan_filters(
            status, retry_due, search, callable_only
        )
        values.extend([limit, offset])
        limit_param = len(values) - 1
        offset_param = len(values)

        return await self.conn.fetch(
            f"""
            SELECT
                l.id, l.external_loan_ref, l.loan_amount, l.due_date, l.status,
                l.retry_count, l.max_retries, l.next_retry_at, l.last_called_at,
                c.id AS customer_id, c.name, c.phone,
                latest.status AS last_call_status,
                latest.outcome AS last_call_outcome,
                latest.commitment_date AS last_commitment_date
            FROM loans l
            JOIN customers c ON c.id = l.customer_id
            LEFT JOIN LATERAL (
                SELECT status, outcome, commitment_date
                FROM calls
                WHERE loan_id = l.id
                ORDER BY created_at DESC
                LIMIT 1
            ) latest ON TRUE
            {where_clause}
            ORDER BY l.created_at DESC
            LIMIT ${limit_param} OFFSET ${offset_param}
            """,
            *values,
        )

    async def get_dashboard_summary(self):
        return await self.conn.fetchrow(
            """
            SELECT
                COUNT(*)::INT AS total_loans,
                COUNT(*) FILTER (WHERE status = 'pending')::INT AS pending_loans,
                COUNT(*) FILTER (WHERE status = 'committed')::INT AS committed_loans,
                COUNT(*) FILTER (WHERE status = 'paid')::INT AS paid_loans,
                COUNT(*) FILTER (
                    WHERE next_retry_at IS NOT NULL
                    AND next_retry_at <= NOW()
                    AND status NOT IN ('paid', 'closed')
                    AND retry_count < max_retries
                )::INT AS retry_due_loans,
                COUNT(*) FILTER (
                    WHERE retry_count >= max_retries
                    AND status NOT IN ('paid', 'closed')
                )::INT AS max_retry_reached_loans,
                COALESCE(SUM(loan_amount) FILTER (WHERE status = 'paid'), 0)::NUMERIC(12,2)
                    AS total_recovered_amount
            FROM loans
            """
        )
    
    async def update_status(self, loan_id, status):
        return await self.conn.execute(
            """
            UPDATE loans SET status = $1, updated_at = NOW()
            WHERE id = $2
            """,
            status, loan_id
        )

    async def mark_called(self, loan_id):
        return await self.conn.execute(
            """
            UPDATE loans
            SET last_called_at = NOW(), updated_at = NOW()
            WHERE id = $1
            """,
            loan_id,
        )

    async def mark_paid(self, loan_id):
        return await self.conn.execute(
            """
            UPDATE loans
            SET status = $1,
                next_retry_at = NULL,
                updated_at = NOW()
            WHERE id = $2
            """,
            LOAN_STATUS["PAID"], loan_id
        )

    async def mark_committed(self, loan_id, commitment_date):
        return await self.conn.execute(
            """
            UPDATE loans
            SET status = $1,
                next_retry_at = COALESCE($2::timestamp, next_retry_at),
                updated_at = NOW()
            WHERE id = $3
            """,
            LOAN_STATUS["COMMITTED"], commitment_date, loan_id
        )

    async def schedule_retry(self, loan_id):
        return await self.conn.execute(
            """
            UPDATE loans
            SET retry_count = retry_count + 1,
                next_retry_at = NOW() + INTERVAL '1 day',
                updated_at = NOW()
            WHERE id = $1
            AND retry_count < max_retries
            AND status NOT IN ('paid', 'closed')
            """,
            loan_id,
        )
