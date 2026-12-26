import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import require_roles
from app.models import PriorityRule, User, UserRole
from app.schemas.admin import (
    AllocationRecommendation,
    PriorityRuleCreateRequest,
    PriorityRuleResponse,
)
from app.services.allocation_engine import generate_allocation_recommendations
from app.services.auth_service import record_audit

router = APIRouter(prefix="/api/admin", tags=["Admin"])


@router.get("/priority-rules", response_model=list[PriorityRuleResponse])
def list_priority_rules(
    _: User = Depends(require_roles(UserRole.STAFF, UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    rules = db.scalars(
        select(PriorityRule).order_by(PriorityRule.weight.desc())
    ).all()
    return [PriorityRuleResponse.model_validate(r) for r in rules]


@router.post("/priority-rules", response_model=PriorityRuleResponse, status_code=201)
def create_priority_rule(
    payload: PriorityRuleCreateRequest,
    admin_user: User = Depends(require_roles(UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    code_norm = payload.code.strip().upper()
    if db.scalar(select(PriorityRule).where(PriorityRule.code == code_norm)):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Priority rule code already exists.",
        )
    rule = PriorityRule(
        code=code_norm,
        name=payload.name.strip(),
        weight=payload.weight,
        aging_minutes=payload.aging_minutes,
        aging_boost=payload.aging_boost,
        requires_verification=payload.requires_verification,
        is_active=payload.is_active,
    )
    db.add(rule)
    db.flush()
    record_audit(db, admin_user.id, "PRIORITY_RULE_CREATED", "priority_rule", str(rule.id))
    db.commit()
    db.refresh(rule)
    return PriorityRuleResponse.model_validate(rule)


@router.put("/priority-rules/{rule_id}", response_model=PriorityRuleResponse)
def update_priority_rule(
    rule_id: uuid.UUID,
    payload: PriorityRuleCreateRequest,
    admin_user: User = Depends(require_roles(UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    rule = db.get(PriorityRule, rule_id)
    if rule is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Priority rule not found."
        )
    rule.code = payload.code.strip().upper()
    rule.name = payload.name.strip()
    rule.weight = payload.weight
    rule.aging_minutes = payload.aging_minutes
    rule.aging_boost = payload.aging_boost
    rule.requires_verification = payload.requires_verification
    rule.is_active = payload.is_active
    record_audit(db, admin_user.id, "PRIORITY_RULE_UPDATED", "priority_rule", str(rule.id))
    db.commit()
    db.refresh(rule)
    return PriorityRuleResponse.model_validate(rule)


@router.get(
    "/allocation-recommendations", response_model=list[AllocationRecommendation]
)
def allocation_recommendations(
    _: User = Depends(require_roles(UserRole.ADMIN)),
    db: Session = Depends(get_db),
):
    return generate_allocation_recommendations(db)
