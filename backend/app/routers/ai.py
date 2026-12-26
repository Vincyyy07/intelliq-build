from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models import User
from app.services.ai_agent import execute_agent_action, plan_agent_turn
from app.services.ai_assistant import answer_assistant_query, get_ai_insights

router = APIRouter(prefix="/api/ai", tags=["AI Assistant & Agent"])


class ChatTurn(BaseModel):
    role: str = Field(..., pattern="^(user|assistant)$")
    content: str = Field(..., max_length=1200)


class AIAssistantRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=600)
    history: list[ChatTurn] = Field(default_factory=list, max_length=20)


class AILink(BaseModel):
    label: str
    to: str


class AIAssistantResponse(BaseModel):
    reply: str
    provider: str
    model: str
    tools_used: list[str] = Field(default_factory=list)
    links: list[AILink]
    context_used: dict


class AgentActionProposal(BaseModel):
    id: str
    action_type: str
    title: str
    description: str
    params: dict
    confirm_label: str
    danger: bool = False


class AIAgentResponse(BaseModel):
    reply: str
    provider: str
    model: str
    trace: list[str]
    proposed_actions: list[AgentActionProposal]
    links: list[AILink]


class AIAgentExecuteRequest(BaseModel):
    action_type: str = Field(..., min_length=2, max_length=60)
    params: dict = Field(default_factory=dict)


class AIAgentExecuteResponse(BaseModel):
    ok: bool
    summary: str
    links: list[AILink] = Field(default_factory=list)
    data: dict = Field(default_factory=dict)


@router.post("/assistant", response_model=AIAssistantResponse)
async def ai_assistant(
    payload: AIAssistantRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    hist = [{"role": t.role, "content": t.content} for t in payload.history]
    return await answer_assistant_query(db, current_user, payload.message, history=hist)


@router.post("/agent", response_model=AIAgentResponse)
async def ai_agent(
    payload: AIAssistantRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return await plan_agent_turn(db, current_user, payload.message)


@router.post("/agent/execute", response_model=AIAgentExecuteResponse)
def ai_agent_execute(
    payload: AIAgentExecuteRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return execute_agent_action(db, current_user, payload.action_type, payload.params)


@router.get("/insights")
def ai_insights(_: User = Depends(get_current_user)):
    return get_ai_insights()

