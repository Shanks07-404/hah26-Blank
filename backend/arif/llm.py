"""LLM providers for Arif: local Ollama (default) or Google Gemini (API key in .env, never committed).

Both expose the same two calls:
  json(system, user, schema) -> dict     structured extraction (temperature 0)
  text(system, user) -> str              short grounded reply
"""
from __future__ import annotations

import json
import re
import time

import httpx

from . import config


class LLMError(RuntimeError):
    pass


def _parse_json(s: str) -> dict:
    s = s.strip()
    s = re.sub(r"^```(?:json)?|```$", "", s, flags=re.M).strip()
    try:
        return json.loads(s)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", s, flags=re.S)
        if not m:
            raise LLMError(f"model did not return JSON: {s[:200]}")
        return json.loads(m.group(0))


class Ollama:
    name = "ollama"

    def __init__(self, model: str | None = None, url: str | None = None):
        self.model = model or config.OLLAMA_MODEL
        self.url = (url or config.OLLAMA_URL).rstrip("/")

    @property
    def label(self) -> str:
        return f"Ollama · {self.model}"

    def status(self) -> dict:
        try:
            r = httpx.get(f"{self.url}/api/tags", timeout=3)
            models = [m["name"] for m in r.json().get("models", [])]
            want = self.model if ":" in self.model else self.model + ":latest"
            ok = want in models or self.model in models
            return {"ok": ok, "detail": "ready" if ok else f"model {self.model} not pulled; have: {', '.join(models[:6])}"}
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "detail": f"Ollama not reachable at {self.url} ({type(e).__name__})"}

    def _chat(self, system: str, user: str, fmt=None) -> str:
        body = {"model": self.model, "stream": False, "options": {"temperature": 0, "num_ctx": 4096},
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]}
        if "qwen3" in self.model or "deepseek-r1" in self.model:
            body["think"] = False            # reasoning models: answer directly (ignored by older Ollama)
        if fmt is not None:
            body["format"] = fmt
        try:
            r = httpx.post(f"{self.url}/api/chat", json=body, timeout=config.LLM_TIMEOUT_S)
            r.raise_for_status()
            content = r.json()["message"]["content"]
            return re.sub(r"<think>.*?</think>", "", content, flags=re.S).strip()
        except Exception as e:  # noqa: BLE001
            raise LLMError(f"Ollama call failed: {e}") from e

    def json(self, system: str, user: str, schema: dict) -> dict:
        return _parse_json(self._chat(system, user, fmt=schema))

    def text(self, system: str, user: str) -> str:
        return self._chat(system, user).strip()


def _gemini_schema(s: dict) -> dict:
    """JSON schema -> Gemini OpenAPI-subset schema."""
    out = {}
    t = s.get("type")
    if isinstance(t, list):
        nn = [x for x in t if x != "null"]
        out["nullable"] = "null" in t
        t = nn[0] if nn else "string"
    if t:
        out["type"] = t.upper()
    if "enum" in s:
        out["enum"] = [e for e in s["enum"] if e is not None]
        if None in s["enum"]:
            out["nullable"] = True
    if "description" in s:
        out["description"] = s["description"]
    if "properties" in s:
        out["properties"] = {k: _gemini_schema(v) for k, v in s["properties"].items()}
    if "required" in s:
        out["required"] = s["required"]
    if "items" in s:
        out["items"] = _gemini_schema(s["items"])
    return out


class Gemini:
    name = "gemini"
    BASE = "https://generativelanguage.googleapis.com/v1beta/models"

    def __init__(self, model: str | None = None, key: str | None = None):
        self.model = model or config.GEMINI_MODEL
        self.key = key if key is not None else config.GEMINI_API_KEY

    @property
    def label(self) -> str:
        return f"Gemini · {self.model}"

    def status(self) -> dict:
        if not self.key:
            return {"ok": False, "detail": "GEMINI_API_KEY is empty in .env"}
        return {"ok": True, "detail": "key configured"}

    def _gen(self, system: str, user: str, schema: dict | None) -> str:
        if not self.key:
            raise LLMError("GEMINI_API_KEY is not set")
        cfg = {}   # Gemini 3.x deprecates sampling parameters; defaults are used
        if schema is not None:
            cfg["responseMimeType"] = "application/json"
            cfg["responseSchema"] = _gemini_schema(schema)
        body = {"systemInstruction": {"parts": [{"text": system}]},
                "contents": [{"role": "user", "parts": [{"text": user}]}],
                "generationConfig": cfg}
        last = None
        for attempt in range(3):
            try:
                r = httpx.post(f"{self.BASE}/{self.model}:generateContent", json=body,
                               headers={"x-goog-api-key": self.key}, timeout=config.LLM_TIMEOUT_S)
                if r.status_code in (429, 500, 503) and attempt < 2:
                    time.sleep(2 * (attempt + 1))
                    continue
                r.raise_for_status()
                parts = r.json()["candidates"][0]["content"]["parts"]
                return "".join(p.get("text", "") for p in parts)
            except Exception as e:  # noqa: BLE001
                last = e
        # never echo the key
        raise LLMError(f"Gemini call failed: {str(last).replace(self.key, '***')}")

    def json(self, system: str, user: str, schema: dict) -> dict:
        return _parse_json(self._gen(system, user, schema))

    def text(self, system: str, user: str) -> str:
        return self._gen(system, user, None).strip()


class NoLLM:
    name = "none"
    label = "No LLM (rule-based fallback)"

    def status(self) -> dict:
        return {"ok": False, "detail": "LLM disabled"}

    def json(self, *a, **k):
        raise LLMError("no LLM configured")

    def text(self, *a, **k):
        raise LLMError("no LLM configured")


def make(provider: str | None = None):
    p = (provider or config.LLM_PROVIDER).lower()
    if p == "gemini":
        return Gemini()
    if p == "ollama":
        return Ollama()
    return NoLLM()
