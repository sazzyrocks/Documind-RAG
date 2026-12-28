import json
from collections.abc import AsyncIterator

import httpx

from app.core.config import Settings


class LLMError(RuntimeError):
    pass


class OllamaClient:
    """Async HTTP client for local Ollama chat completions (Gemma 3)."""

    def __init__(self, settings: Settings) -> None:
        self.base_url = settings.ollama_base_url.rstrip("/")
        self.default_model = settings.ollama_model
        self.timeout = settings.ollama_timeout_seconds
        self.temperature = settings.ollama_temperature

    async def chat(
        self,
        messages: list[dict[str, str]],
        model: str | None = None,
    ) -> str:
        target_model = model or self.default_model
        payload = {
            "model": target_model,
            "messages": messages,
            "stream": False,
            "options": {"temperature": self.temperature},
        }
        async with httpx.AsyncClient(timeout=self.timeout) as client:
            try:
                resp = await client.post(f"{self.base_url}/api/chat", json=payload)
            except httpx.ConnectError as exc:
                raise LLMError(
                    f"Cannot connect to Ollama at {self.base_url}. "
                    f"Start Ollama and pull '{target_model}'."
                ) from exc

            if resp.status_code >= 400:
                raise LLMError(
                    f"Ollama chat failed ({resp.status_code}): {resp.text}. "
                    f"Try running: ollama pull {target_model}"
                )
            data = resp.json()
            return str(data.get("message", {}).get("content", "")).strip()

    async def stream_chat(
        self,
        messages: list[dict[str, str]],
        model: str | None = None,
    ) -> AsyncIterator[str]:
        target_model = model or self.default_model
        payload = {
            "model": target_model,
            "messages": messages,
            "stream": True,
            "options": {"temperature": self.temperature},
        }
        async with httpx.AsyncClient(timeout=self.timeout) as client:
            try:
                async with client.stream(
                    "POST", f"{self.base_url}/api/chat", json=payload
                ) as resp:
                    if resp.status_code >= 400:
                        body = await resp.aread()
                        raise LLMError(
                            f"Ollama stream failed ({resp.status_code}): {body.decode('utf-8', 'replace')}"
                        )
                    async for line in resp.aiter_lines():
                        if not line.strip():
                            continue
                        chunk = json.loads(line)
                        token = chunk.get("message", {}).get("content", "")
                        if token:
                            yield str(token)
                        if chunk.get("done"):
                            break
            except httpx.ConnectError as exc:
                raise LLMError(
                    f"Cannot connect to Ollama at {self.base_url}. "
                    f"Start Ollama and pull '{target_model}'."
                ) from exc

    async def health(self) -> tuple[bool, str]:
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.get(f"{self.base_url}/api/tags")
                if resp.status_code != 200:
                    return False, f"HTTP {resp.status_code}"
                models = [m.get("name", "") for m in resp.json().get("models", [])]
                if not models:
                    return True, f"running (no models pulled yet; need {self.default_model})"
                return True, f"running ({len(models)} models: {', '.join(models[:4])})"
        except Exception as exc:
            return False, f"unreachable at {self.base_url} ({exc.__class__.__name__})"
