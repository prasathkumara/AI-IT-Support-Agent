"""Application entry point for the Backend_App (the FastAPI app).

This is the file that "starts" the backend. It creates the application object
and attaches the pieces that make up the API.

PHASE 2 ADDITION: connection lifecycle with "lifespan"
------------------------------------------------------
NEW CONCEPT: lifespan
    A web app needs to do some setup when it STARTS (open the database
    connection) and some cleanup when it STOPS (close that connection).
    FastAPI's "lifespan" is a single place to put both. The code before the
    `yield` runs at startup; the code after `yield` runs at shutdown.

CORS (so the browser frontend can call this API)
------------------------------------------------
NEW CONCEPT: CORS middleware
    The browser blocks a page served from one origin (e.g. the Next.js app on
    http://localhost:3000) from calling an API on a different origin (this API
    on :8000) unless the API returns headers saying that origin is allowed.
    CORSMiddleware adds those headers to every response. The allowed origins
    come from config (CORS_ALLOW_ORIGINS), so we don't hardcode URLs here.

How to run it locally (from the `backend/` folder):

    uvicorn app.main:app --reload
"""

from contextlib import asynccontextmanager
from collections.abc import AsyncIterator

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes import auth, conversations, health, knowledge, tickets
from app.core.config import get_settings, require_startup_secrets
from app.db.mongodb import close_mongo_connection, connect_to_mongo
from app.repositories import user_repository
from app.services import auth_service


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    # --- startup: runs once, before the app serves any request ---
    startup_settings = get_settings()
    # Fail fast (before touching the database) if JWT_SECRET is missing.
    require_startup_secrets(startup_settings)
    connect_to_mongo()
    try:
        user_repository.ensure_indexes()
        auth_service.seed_admin(startup_settings)
    except Exception as exc:
        close_mongo_connection()
        # Only the exception TYPE is reported: a Mongo error message can
        # contain the connection string (with credentials). `from None`
        # also stops Python from printing the original message in the
        # traceback.
        raise RuntimeError(f"Admin seeding failed: {type(exc).__name__}") from None
    yield
    # --- shutdown: runs once, as the app stops ---
    close_mongo_connection()


# Create the FastAPI application object and register the lifespan so the
# MongoDB connection opens at startup and closes at shutdown.
app = FastAPI(title="AI IT Support Platform", lifespan=lifespan)


@app.exception_handler(RequestValidationError)
async def validation_error_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    """Return 422 errors WITHOUT the submitted input (e.g. a password).

    FastAPI's default body includes `input` and `ctx`, which could echo a
    rejected password back to the caller. We keep only loc, msg and type.
    """
    errors = []
    for error in exc.errors():
        msg = str(error.get("msg", ""))
        if msg.startswith("Value error, "):
            msg = msg[len("Value error, "):]
        errors.append(
            {
                # loc items are str or int already; anything else becomes str.
                "loc": [
                    part if isinstance(part, (str, int)) else str(part)
                    for part in error.get("loc", ())
                ],
                "msg": msg,
                "type": str(error.get("type", "")),
            }
        )
    return JSONResponse(status_code=422, content={"detail": errors})

# --- CORS ------------------------------------------------------------------
# Allow the frontend origin(s) listed in config to call this API from a browser.
# allow_credentials/allow_methods/allow_headers are permissive for local dev;
# tighten them for production if needed.
settings = get_settings()
# NOTE: the CORS spec forbids pairing allow_credentials=True with "*" for
# methods/headers - browsers reject such responses (curl does not, which is why
# a wildcard can "work" in curl but fail in the browser). We list the methods
# and headers explicitly so credentialed browser requests are accepted.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)

# Attach the routers. Each include_router line plugs in one feature's routes.
app.include_router(health.router)
app.include_router(auth.router)
app.include_router(conversations.router)
app.include_router(knowledge.router)
app.include_router(tickets.router)
