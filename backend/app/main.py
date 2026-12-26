import asyncio
import logging
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.config import get_settings
from app.database import SessionLocal
from app.routers import (
    admin,
    ai,
    analytics,
    appointments,
    auth,
    counters,
    notifications,
    predictions,
    queue,
    staff,
    users,
    ws,
)
from app.services.no_show_engine import no_show_monitor_loop

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("intelliq")
settings = get_settings()


@asynccontextmanager
async def lifespan(_: FastAPI):
    logger.info("IntelliQ API starting in %s environment", settings.ENVIRONMENT)
    no_show_task = asyncio.create_task(no_show_monitor_loop(interval_seconds=10))
    try:
        yield
    finally:
        no_show_task.cancel()
        with suppress(asyncio.CancelledError):
            await no_show_task
        logger.info("IntelliQ API shutting down")


app = FastAPI(
    title=settings.APP_NAME,
    version=settings.APP_VERSION,
    lifespan=lifespan,
    docs_url="/docs",
    redoc_url="/redoc",
)

origins = [o.strip() for o in settings.FRONTEND_ORIGIN.split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins or ["http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(HTTPException)
async def http_exception_handler(_: Request, exc: HTTPException):
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_: Request, exc: RequestValidationError):
    return JSONResponse(
        status_code=422,
        content={"detail": "Validation error", "errors": exc.errors()},
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled server error: %s", exc)
    headers: dict[str, str] = {}
    origin = request.headers.get("origin")
    allowed = origins or ["http://localhost:5173"]
    if origin and (origin in allowed or "*" in allowed):
        headers["Access-Control-Allow-Origin"] = origin
        headers["Access-Control-Allow-Credentials"] = "true"
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error."},
        headers=headers,
    )


@app.get("/api/health", tags=["Health"])
def health_check():
    db_status = "ok"
    try:
        with SessionLocal() as db:
            db.execute(text("SELECT 1"))
    except Exception as exc:
        logger.warning("Database health check failed: %s", exc)
        db_status = "unavailable"
    return {
        "status": "ok" if db_status == "ok" else "degraded",
        "database": db_status,
        "version": settings.APP_VERSION,
    }


app.include_router(auth.router)
app.include_router(users.router)
app.include_router(counters.router)
app.include_router(queue.router)
app.include_router(staff.router)
app.include_router(predictions.router)
app.include_router(notifications.router)
app.include_router(appointments.router)
app.include_router(admin.router)
app.include_router(analytics.router)
app.include_router(ai.router)
app.include_router(ws.router)
