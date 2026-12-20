"""Verifies the Express-issued JWT (shared HS256 secret) and checks role permissions."""

from __future__ import annotations

import os

import jwt
from fastapi import Depends, Header, HTTPException

from . import db

ANALYTICS_ROLES = {"ADMIN", "PROCUREMENT_OFFICER", "PRODUCTION_PLANNER", "FINANCE_OFFICER"}
MRP_ROLES = {"ADMIN", "PROCUREMENT_OFFICER", "PRODUCTION_PLANNER"}


def current_user(authorization: str | None = Header(default=None)) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, detail={"code": "UNAUTHENTICATED", "message": "Missing bearer token"})
    try:
        payload = jwt.decode(authorization[7:], os.environ["JWT_ACCESS_SECRET"], algorithms=["HS256"])
    except (jwt.PyJWTError, KeyError):
        raise HTTPException(401, detail={"code": "INVALID_TOKEN", "message": "Access token is invalid or expired"}) from None
    found = db.rows('SELECT id, role, active FROM "User" WHERE id = %(id)s', {"id": payload.get("sub")})
    if not found or not found[0]["active"]:
        raise HTTPException(401, detail={"code": "INVALID_TOKEN", "message": "User inactive"})
    return found[0]


def require(roles: set[str]):
    def dep(user: dict = Depends(current_user)) -> dict:
        if user["role"] not in roles:
            raise HTTPException(403, detail={"code": "FORBIDDEN", "message": "You do not have permission for this action"})
        return user
    return dep
