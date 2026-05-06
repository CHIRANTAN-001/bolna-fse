from app.db import DBConnection


class CustomerRepository:
    def __init__(self, conn: DBConnection) -> None:
        self.conn = conn

    async def create_customer(self, name: str, phone: str):
        return await self.conn.fetchrow(
            """
            INSERT INTO customers (name, phone)
            VALUES ($1, $2)
            RETURNING id
            """,
            name,
            phone,
        )

    async def create_or_get_customer(self, name: str, phone: str):
        return await self.conn.fetchrow(
            """
            INSERT INTO customers (name, phone)
            VALUES ($1, $2)
            ON CONFLICT (phone) DO UPDATE
            SET updated_at = NOW()
            RETURNING id, name, phone
            """,
            name,
            phone,
        )

    async def get_customer_by_phone(self, phone: str):
        return await self.conn.fetchrow(
            """
            SELECT id, name, phone
            FROM customers
            WHERE phone = $1
            """,
            phone,
        )

    async def get_customer(self, customer_id: str):
        return await self.conn.fetchrow(
            """
            SELECT id, name, phone
            FROM customers
            WHERE id = $1
            """,
            customer_id,
        )
