"""Auth API routes.

Same route-layer pattern as tickets.py: this file ONLY handles HTTP. It reads
the request, calls the SERVICE, and turns service errors into HTTP status codes.
No hashing, no token code, no database code lives here.

  POST /auth/register -> create an employee account
  POST /auth/login    -> check credentials, return a token + the user
  GET  /auth/me       -> return the signed-in user (needs a token)

These are plain `def` routes (not `async def`): password hashing and the
PyMongo driver both block, and FastAPI runs `def` routes in a thread pool so
one slow hash does not freeze other requests.
"""

from fastapi import APIRouter, Depends, HTTPException, status
from pymongo.errors import PyMongoError

from app.api.dependencies import require_any_role
from app.core.security import TokenConfigurationError
from app.models.user import User
from app.schemas.auth import (
    LoginRequest,
    LoginResponse,
    RegisterRequest,
    UserResponse,
)
from app.services import auth_service

router = APIRouter(prefix="/auth", tags=["auth"])

_DB_UNAVAILABLE_MESSAGE = "Registration could not be completed. Please try again later."


def _to_user_response(user: User) -> UserResponse:
    """Build the public view of a user FIELD BY FIELD.

    We never do UserResponse(**user.model_dump()): User contains password_hash,
    and listing the safe fields by hand means a hash can never leak by accident.
    """
    return UserResponse(
        id=str(user.id),
        name=user.name,
        email=user.email,
        role=user.role,
    )


@router.post("/register", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest) -> UserResponse:
    """Create an employee account. 201 = Created.

    The role is always employee (the service enforces it). A duplicate email
    gives 409 Conflict; a database outage gives 503 Service Unavailable.
    """
    try:
        user = auth_service.register_employee(
            name=payload.name,
            email=payload.email,
            password=payload.password,
        )
    except auth_service.EmailAlreadyRegisteredError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This email is already registered.",
        )
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=_DB_UNAVAILABLE_MESSAGE,
        )
    return _to_user_response(user)


@router.post("/login", response_model=LoginResponse)
def login(payload: LoginRequest) -> LoginResponse:
    """Check credentials and return a signed token plus the user.

    Unknown email and wrong password both give the SAME 401 message, so an
    attacker cannot learn which emails have accounts.
    """
    try:
        result = auth_service.login(payload.email, payload.password)
    except auth_service.InvalidCredentialsError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    except TokenConfigurationError:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="The server is misconfigured.",
        )
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=_DB_UNAVAILABLE_MESSAGE,
        )
    return LoginResponse(
        access_token=result.access_token,
        user=_to_user_response(result.user),
    )


@router.get("/me", response_model=UserResponse)
def me(user: User = Depends(require_any_role)) -> UserResponse:
    """Return the signed-in user. The guard already did the 401/403 work."""
    return _to_user_response(user)
