import asyncio
import logging
import uuid
from collections import defaultdict
from typing import Any

from fastapi import WebSocket

logger = logging.getLogger("intelliq.ws")


class ConnectionManager:
    """Manages authenticated WebSocket connections per user and role."""

    def __init__(self) -> None:
        self._by_user: dict[str, set[WebSocket]] = defaultdict(set)
        self._roles: dict[WebSocket, str] = {}
        self._loop: asyncio.AbstractEventLoop | None = None

    async def connect(
        self, websocket: WebSocket, user_id: uuid.UUID, role: str
    ) -> None:
        await websocket.accept()
        self._loop = asyncio.get_running_loop()
        uid = str(user_id)
        self._by_user[uid].add(websocket)
        self._roles[websocket] = role
        logger.info("WS connected user=%s role=%s", uid, role)

    def disconnect(self, websocket: WebSocket, user_id: uuid.UUID) -> None:
        uid = str(user_id)
        if uid in self._by_user:
            self._by_user[uid].discard(websocket)
            if not self._by_user[uid]:
                del self._by_user[uid]
        self._roles.pop(websocket, None)
        logger.info("WS disconnected user=%s", uid)

    async def send_to_user(self, user_id: uuid.UUID | str, payload: dict[str, Any]) -> None:
        uid = str(user_id)
        sockets = list(self._by_user.get(uid, ()))
        for ws in sockets:
            try:
                await ws.send_json(payload)
            except Exception:
                self._by_user[uid].discard(ws)
                self._roles.pop(ws, None)

    async def broadcast_all(self, payload: dict[str, Any]) -> None:
        all_sockets = [
            (uid, ws)
            for uid, group in list(self._by_user.items())
            for ws in list(group)
        ]
        for uid, ws in all_sockets:
            try:
                await ws.send_json(payload)
            except Exception:
                self._by_user[uid].discard(ws)
                self._roles.pop(ws, None)

    def emit_sync(self, coro) -> None:
        """Schedule an async broadcast safely from sync FastAPI threadpool routes."""
        try:
            loop = asyncio.get_running_loop()
            loop.create_task(coro)
            return
        except RuntimeError:
            pass
        if self._loop is not None and self._loop.is_running():
            asyncio.run_coroutine_threadsafe(coro, self._loop)
        else:
            coro.close()


ws_manager = ConnectionManager()
