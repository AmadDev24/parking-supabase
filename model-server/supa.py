"""Tiny PostgREST client for Supabase (service-role key). Avoids the heavier supabase-py SDK."""
from __future__ import annotations

import os
from typing import Any

import httpx


class Supa:
    def __init__(self, url: str | None = None, key: str | None = None):
        self.url = (url or os.environ["SUPABASE_URL"]).rstrip("/") + "/rest/v1"
        key = key or os.environ.get("SUPABASE_SECRET_KEY") or os.environ["SUPABASE_SERVICE_ROLE_KEY"]
        headers = {"apikey": key, "Content-Type": "application/json"}
        if key.startswith("eyJ"):  # legacy service_role JWT; new sb_secret_ keys go in apikey only
            headers["Authorization"] = f"Bearer {key}"
        self.client = httpx.Client(timeout=20, headers=headers)

    def select(self, table: str, params: dict[str, str]) -> list[dict[str, Any]]:
        r = self.client.get(f"{self.url}/{table}", params=params)
        r.raise_for_status()
        return r.json()

    def count(self, table: str, params: dict[str, str] | list[tuple[str, str]]) -> int:
        r = self.client.get(f"{self.url}/{table}", params=params,
                            headers={"Prefer": "count=exact", "Range": "0-0"})
        r.raise_for_status()
        total = r.headers.get("content-range", "*/0").split("/")[-1]
        return int(total) if total.isdigit() else 0

    def upsert(self, table: str, rows: list[dict[str, Any]] | dict[str, Any], on_conflict: str) -> None:
        r = self.client.post(f"{self.url}/{table}", params={"on_conflict": on_conflict}, json=rows,
                             headers={"Prefer": "resolution=merge-duplicates,return=minimal"})
        r.raise_for_status()

    def delete(self, table: str, params: dict[str, str]) -> None:
        r = self.client.delete(f"{self.url}/{table}", params=params)
        r.raise_for_status()
