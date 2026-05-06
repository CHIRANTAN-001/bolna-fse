import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware


from .db import connect_db, disconnect_db
from .migrate import run_migrations
from app.routers.webhook import router as webhook_router
from app.routers.call import router as call_router
from app.routers.customer import router as customer_router
from app.routers.loan import router as loan_router
from app.routers.dashboard import router as dashboard_router

# Logging Configuration
logging.basicConfig(
    level=getattr(logging, "INFO", logging.INFO),
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    
    logger.info("Starting database pool")
    await connect_db()
    
    logger.info("Running migrations")
    await run_migrations()
    try:
        yield
    finally:
        logger.info("Closing database pool")
        await disconnect_db()


# FastAPI Config
app =FastAPI(
    title="Loan Recovery System",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/health")
async def health_check():
    return {"status": "ok"}

app.include_router(webhook_router, prefix="/api")
app.include_router(call_router, prefix="/api")
app.include_router(customer_router, prefix="/api")
app.include_router(loan_router, prefix="/api")
app.include_router(dashboard_router, prefix="/api")
