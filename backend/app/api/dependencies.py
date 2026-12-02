"""Route guards: who is calling (get_current_user) and are they allowed (require_role).

NEW CONCEPT: FastAPI dependency.
    A dependency is a function FastAPI runs BEFORE your route handler and whose
    return value it passes in. If it raises HTTPException, the handler never runs.
    Think of it like Express middleware, but attached per route or per router.

The role used for authorization always comes from the database user loaded by
auth_service.get_user_from_token, never from the role stored inside the token.
"""

from collections.abc import Callable

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pymongo.errors import PyMongoError

from app.core.security import TokenConfigurationError
from app.models.user import User, UserRole
from app.services import auth_service

# auto_error=False: we build our own 401 so every failure has the same body/header.
_bearer = HTTPBearer(auto_error=False)


def _unauthorized() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Not authenticated",
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> User:
    """Return the signed-in user, or raise 401 / 500 / 503.

    One identical 401 for: missing header, wrong scheme, blank token, invalid or
    expired token, and a user that no longer exists. This avoids telling an
    attacker which check failed.
    """
    if credentials is None or not credentials.credentials.strip():
        raise _unauthorized()

    try:
        return auth_service.get_user_from_token(credentials.credentials.strip())
    except auth_service.AuthenticationError:
        raise _unauthorized() from None
    except TokenConfigurationError:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="The server is misconfigured.",
        ) from None
    except PyMongoError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The service is temporarily unavailable. Please try again.",
        ) from None


def require_role(*allowed: UserRole) -> Callable[..., User]:
    """Build a dependency that only lets users with one of the `allowed` roles through."""

    def checker(user: User = Depends(get_current_user)) -> User:
        if user.role not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to perform this action.",
            )
        return user

    return checker


# Module-level singletons: FastAPI caches a dependency per request, so reusing
# the same function on a router and a route runs the guard only once.
require_admin = require_role(UserRole.ADMIN)
require_any_role = require_role(UserRole.EMPLOYEE, UserRole.ADMIN)
