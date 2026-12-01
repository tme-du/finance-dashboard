from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware

from app.api.v1.router import router as api_router
from app.core.init_db import init_db
from app.core.scheduler import start_scheduler, stop_scheduler

app = FastAPI(title="Mabaje & Co Command API", version="0.1.0")

# CORS must be added BEFORE routers and event handlers
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:8100",
        "http://127.0.0.1:8100",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Reject requests with unexpected Host headers (blocks DNS-rebinding attacks)
app.add_middleware(
    TrustedHostMiddleware,
    allowed_hosts=["localhost", "127.0.0.1"],
)


@app.on_event("startup")
def on_startup():
    init_db()
    start_scheduler()


@app.on_event("shutdown")
def on_shutdown():
    stop_scheduler()

app.include_router(api_router, prefix="/api/v1")


@app.get("/health")
def health_check():
    from app.core.config import settings
    return {"status": "ok", "app": "mabajeco-command", "plaid_env": settings.PLAID_ENV}
