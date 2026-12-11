"""Small in-memory rate limits to protect the model quota on a public demo.

State lives in the server process, so limits reset on restart and apply per
worker. That is fine for a single-process demo.
"""

import os
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timezone

from fastapi import HTTPException, Request


def client_ip(request: Request) -> str:
    """The caller's IP. Behind a reverse proxy (set TRUST_PROXY=1) the proxy
    appends the real address to X-Forwarded-For, so the LAST entry is the one
    to trust; earlier entries can be forged by the client."""
    if os.getenv("TRUST_PROXY") == "1":
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            return forwarded.split(",")[-1].strip()
    return request.client.host if request.client else "unknown"


class RateLimiter:
    """At most `limit` hits per `window` seconds for each key (sliding window)."""

    def __init__(self, limit: int, window: int):
        self.limit = limit
        self.window = window
        self._hits: dict[str, deque] = defaultdict(deque)
        self._lock = threading.Lock()
        self._last_prune = time.monotonic()

    def check(self, key: str) -> None:
        now = time.monotonic()
        with self._lock:
            if now - self._last_prune > self.window:  # drop idle keys
                for k in [k for k, q in self._hits.items() if not q or q[-1] <= now - self.window]:
                    del self._hits[k]
                self._last_prune = now
            hits = self._hits[key]
            while hits and hits[0] <= now - self.window:
                hits.popleft()
            if len(hits) >= self.limit:
                retry = int(hits[0] + self.window - now) + 1
                raise HTTPException(
                    429,
                    f"Too many requests. Please try again in {retry} seconds.",
                    headers={"Retry-After": str(retry)},
                )
            hits.append(now)


class DailyTokens:
    """Running total of model tokens used per UTC day (for logs only, it never
    blocks anyone). Lets you see how close you are to the provider's quota."""

    def __init__(self):
        self._day = ""
        self._total = 0
        self._lock = threading.Lock()

    def add(self, tokens: int) -> int:
        """Record tokens and return today's total so far."""
        today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        with self._lock:
            if today != self._day:
                self._day, self._total = today, 0
            self._total += tokens
            return self._total


class DailyCap:
    """Total hits per UTC day across all users."""

    def __init__(self, limit: int):
        self.limit = limit
        self._day = ""
        self._count = 0
        self._lock = threading.Lock()

    def check(self) -> None:
        today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        with self._lock:
            if today != self._day:
                self._day, self._count = today, 0
            if self._count >= self.limit:
                raise HTTPException(
                    429, "This demo has reached its daily message limit. Please come back tomorrow."
                )
            self._count += 1
