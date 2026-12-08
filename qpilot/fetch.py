"""HTTP layer with a fixture mode, a disk cache and a request counter.

Fixture mode maps URL -> local file through fixtures/index.json so the whole
pipeline runs offline and reproducibly. Live mode uses requests with a polite delay.
"""
from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path

import requests

UA = "soc2-signal-pipeline/0.1 (research; contact: set QPILOT_CONTACT)"


class Fetcher:
    def __init__(self, fixtures_dir: str | None = None, cache_dir: str = ".cache", delay: float = 0.5, timeout: int = 15):
        self.fixtures_dir = Path(fixtures_dir) if fixtures_dir else None
        self.index = {}
        if self.fixtures_dir:
            self.index = json.loads((self.fixtures_dir / "index.json").read_text())
        self.cache = Path(cache_dir)
        if not self.fixtures_dir:
            self.cache.mkdir(exist_ok=True)
        self.delay, self.timeout = delay, timeout
        self.requests_made = 0
        self.errors: list[tuple[str, str]] = []

    def get(self, url: str) -> str | None:
        """Return body text or None. Never raises on network errors; records them."""
        if self.fixtures_dir is not None:
            self.requests_made += 1
            rel = self.index.get(url)
            return (self.fixtures_dir / rel).read_text() if rel else None
        key = self.cache / hashlib.sha1(url.encode()).hexdigest()
        if key.exists():
            return key.read_text()
        self.requests_made += 1
        try:
            r = requests.get(url, headers={"User-Agent": UA}, timeout=self.timeout)
            time.sleep(self.delay)
            if r.status_code != 200:
                self.errors.append((url, f"HTTP {r.status_code}"))
                return None
            key.write_text(r.text)
            return r.text
        except requests.RequestException as e:
            self.errors.append((url, type(e).__name__))
            return None

    def get_json(self, url: str):
        body = self.get(url)
        if body is None:
            return None
        try:
            return json.loads(body)
        except json.JSONDecodeError:
            self.errors.append((url, "bad JSON"))
            return None
