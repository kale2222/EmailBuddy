"""Lightweight thread-safe in-process SSE event bus for real-time silent UI updates."""

from __future__ import annotations

import json
import queue
import threading
from typing import Any, Iterator

from app.db.database import utc_now_iso


class EventBus:
    """Pub/Sub fan-out bus broadcasting lightweight invalidation events to SSE clients."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: list[queue.Queue[dict[str, Any]]] = []

    def publish(self, event_type: str, payload: dict[str, Any] | None = None) -> int:
        msg = {
            "event": event_type,
            "data": {**(payload or {}), "ts": utc_now_iso()},
        }
        with self._lock:
            subs = list(self._subscribers)
        delivered = 0
        for q in subs:
            try:
                q.put_nowait(msg)
                delivered += 1
            except queue.Full:
                pass
        return delivered

    def stream(self, keepalive_seconds: float = 20.0) -> Iterator[str]:
        q: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=64)
        with self._lock:
            self._subscribers.append(q)
        try:
            # Immediate lightweight connected handshake
            yield f"event: connected\ndata: {json.dumps({'ok': True, 'ts': utc_now_iso()})}\n\n"
            while True:
                try:
                    msg = q.get(timeout=keepalive_seconds)
                except queue.Empty:
                    yield ": keep-alive\n\n"
                    continue
                yield f"event: {msg['event']}\ndata: {json.dumps(msg['data'], ensure_ascii=False)}\n\n"
        finally:
            with self._lock:
                if q in self._subscribers:
                    self._subscribers.remove(q)


event_bus = EventBus()
