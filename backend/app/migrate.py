import os
from pathlib import Path
from .db import database

MIGRATIONS_DIR = Path("app/migrations")

async def run_migrations():
    async with database.connection() as conn:
        # create migration table
        await conn.execute(
            """
            CREATE TABLE IF NOT EXISTS migrations (
                id UUID PRIMARY KEY DEFAULT uuidv7(),
                name VARCHAR(255) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            """
        )
        
        migrations = await conn.fetch("SELECT name FROM migrations;")
        migrations_set = {migration["name"] for migration in migrations}
        
        for file in sorted(MIGRATIONS_DIR.glob("*.sql")):
            if file.name in migrations_set:
                continue
            
            sql = file.read_text()
            
            print(f"Running migration: {file.name}")
            async with conn.transaction():
                await conn.execute(sql)
                await conn.execute(
                    "INSERT INTO migrations (name) VALUES ($1)",
                    file.name,
                )