"""One explicit configured provider, one request, strict response handling."""
from __future__ import annotations

from dataclasses import dataclass, field
import json
import os
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import httpx

from app.errors import AppError

ENV_PATH = Path(__file__).resolve().parents[2] / ".env"


def configuration_values() -> dict[str, str]:
    values: dict[str, str] = {}
    if ENV_PATH.exists():
        for line in ENV_PATH.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                values[key.strip()] = value.strip().strip("\"'")
    values.update(os.environ)
    return values


def redact(value: object, values: dict[str, str] | None = None) -> object:
    config = configuration_values() if values is None else values
    secrets = [v for k, v in config.items() if v and (
        "API_KEY" in k.upper() or "SECRET" in k.upper() or k.upper().endswith("_TOKEN"))]
    if isinstance(value, str):
        for secret in secrets:
            value = value.replace(secret, "[REDACTED]")
        return value
    if isinstance(value, dict):
        return {k: redact(v, config) for k, v in value.items()}
    if isinstance(value, list):
        return [redact(v, config) for v in value]
    return value


@dataclass(frozen=True)
class LLMConfig:
    provider: str
    base_url: str
    model: str
    api_key: str = field(repr=False)
    timeout_seconds: float = 120.0
    max_completion_tokens: int = 20000

    def public_metadata(self) -> dict:
        metadata = {"provider": self.provider, "base_url": self.base_url, "model": self.model,
                    "timeout_seconds": self.timeout_seconds, "max_completion_tokens": self.max_completion_tokens}
        if self.provider == "deepseek":
            metadata["thinking"] = "disabled"
        return metadata


def load_config() -> LLMConfig:
    values = configuration_values()
    if any(values.get(k, "").strip() for k in ("AZURE_OPENAI_ENDPOINT", "AZURE_OPENAI_API_KEY", "AZURE_OPENAI_MODEL")):
        provider = "azure"
        key = values.get("AZURE_OPENAI_API_KEY", "").strip()
        base = values.get("AZURE_OPENAI_ENDPOINT", "").strip().rstrip("/")
        model = values.get("AZURE_OPENAI_MODEL", "").strip()
    elif any(values.get(k, "").strip() for k in ("OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_MODEL")):
        provider = "openai"
        key = values.get("OPENAI_API_KEY", "").strip()
        base = values.get("OPENAI_BASE_URL", "https://api.openai.com/v1").strip().rstrip("/")
        model = values.get("OPENAI_MODEL", "").strip()
    elif any(values.get(k, "").strip() for k in ("GITHUB_MODELS_TOKEN", "GITHUB_TOKEN", "GITHUB_MODEL_ID")):
        provider = "github"
        key = values.get("GITHUB_MODELS_TOKEN", values.get("GITHUB_TOKEN", "")).strip()
        base = values.get("GITHUB_ENDPOINT", "https://models.github.ai/inference").strip().rstrip("/")
        model = values.get("GITHUB_MODEL_ID", "").strip()
    else:
        raise AppError("llm_configuration_missing", "No model provider has been configured", 503)
    return _validated_config(values, provider, base, model, key)


def _validated_config(values: dict[str, str], provider: str, base: str, model: str, key: str) -> LLMConfig:
    if provider == "azure":
        parsed = urlsplit(base)
        host = parsed.hostname or ""
        if host.endswith((".services.ai.azure.com", ".openai.azure.com")):
            # Project-scoped management URLs are not model inference base URLs.
            if not parsed.path or parsed.path.startswith("/api/projects/"):
                base = urlunsplit((parsed.scheme, parsed.netloc, "/openai/v1", "", ""))
            elif parsed.path != "/openai/v1":
                raise AppError("llm_configuration_invalid", "Azure endpoint must use the v1 model inference route", 503)
    endpoint = urlsplit(base)
    if not key or not base or not model:
        raise AppError("llm_configuration_missing", "Configured provider requires an API key, endpoint and explicit model", 503)
    if endpoint.scheme != "https" or not endpoint.hostname or endpoint.username or endpoint.password or endpoint.query or endpoint.fragment:
        raise AppError("llm_configuration_invalid", "Model endpoint must be an HTTPS URL without credentials or query parameters", 503)
    try:
        timeout = float(values.get("LLM_TIMEOUT_SECONDS", "120"))
        tokens = int(values.get("LLM_MAX_COMPLETION_TOKENS", "20000"))
        if not 0 < timeout <= 600 or tokens <= 0:
            raise ValueError("Invalid request limit")
    except ValueError as exc:
        raise AppError("llm_configuration_invalid", "Invalid model timeout or completion token limit", 503) from exc
    return LLMConfig(provider, base, model, key, timeout, tokens)


def _profile_config(prefix: str, providers: tuple[str, ...]) -> LLMConfig:
    values = configuration_values()
    provider, endpoint, model, key = (
        values.get(prefix + suffix, "").strip() for suffix in ("PROVIDER", "ENDPOINT", "MODEL", "API_KEY")
    )
    if not any((provider, endpoint, model, key)):
        return load_config()
    if provider not in providers:
        raise AppError("llm_configuration_invalid", f"{prefix}PROVIDER must be one of {', '.join(providers)}", 503)
    return _validated_config(values, provider, endpoint.rstrip("/"), model, key)


def load_investigation_config() -> LLMConfig:
    return _profile_config("INVESTIGATION_LLM_", ("azure", "openai", "github", "deepseek"))


def load_judge_config() -> LLMConfig:
    return _profile_config("EVAL_JUDGE_LLM_", ("azure", "openai", "github"))


@dataclass
class LLMReply:
    content: str
    response: dict


@dataclass
class ToolReply(LLMReply):
    message: dict


class LLMFailure(AppError):
    def __init__(self, code: str, message: str, *, response: object = None):
        super().__init__(code, message, 502)
        self.response = response


def structured_request_payload(config: LLMConfig, system_prompt: str,
                               model_input: dict, schema: dict) -> dict:
    """Build the exact provider payload used by calls and observability."""
    return {
        "model": config.model,
        "messages": [{"role": "system", "content": system_prompt},
                     {"role": "user", "content": json.dumps(model_input, ensure_ascii=False)}],
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "logicweaver_extraction", "strict": True, "schema": schema}},
        "max_completion_tokens": config.max_completion_tokens,
    }


async def _post_completion(config: LLMConfig, payload: dict) -> httpx.Response:
    headers = {"Content-Type": "application/json"}
    if config.provider == "azure":
        headers["api-key"] = config.api_key
    else:
        headers["Authorization"] = f"Bearer {config.api_key}"
    if config.provider == "github":
        headers["X-GitHub-Api-Version"] = "2022-11-28"
    try:
        async with httpx.AsyncClient(timeout=config.timeout_seconds, follow_redirects=False) as client:
            response = await client.post(f"{config.base_url}/chat/completions", headers=headers, json=payload)
    except httpx.TimeoutException as exc:
        raise LLMFailure("llm_timeout", "Model request timed out", response={"exception_type": type(exc).__name__}) from exc
    except httpx.HTTPError as exc:
        raise LLMFailure("llm_call_failed", "Model request failed at the transport boundary", response={"exception_type": type(exc).__name__}) from exc
    if response.status_code != 200:
        raise LLMFailure("llm_call_failed", f"Model provider returned HTTP {response.status_code}", response=response.text)
    return response


async def call_structured(config: LLMConfig, system_prompt: str, model_input: dict, schema: dict) -> LLMReply:
    payload = structured_request_payload(config, system_prompt, model_input, schema)
    response = await _post_completion(config, payload)
    try:
        body = response.json()
        if not isinstance(body, dict) or not isinstance(body.get("choices"), list) or len(body["choices"]) != 1:
            raise ValueError("Expected exactly one completion")
        choice = body["choices"][0]
        if not isinstance(choice, dict) or not isinstance(choice.get("message"), dict):
            raise ValueError("Invalid completion message")
        message = choice["message"]
        if message.get("refusal"):
            raise LLMFailure("llm_refused", "Model refused the extraction request", response=body)
        if choice.get("finish_reason") != "stop":
            raise LLMFailure("llm_incomplete", "Model response did not finish normally", response=body)
        content = message["content"]
        if not isinstance(content, str) or not content.strip():
            raise ValueError("Missing model content")
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        raise LLMFailure("llm_response_invalid", "Provider returned an invalid completion envelope", response=response.text) from exc
    return LLMReply(content=content, response=body)


def tool_request_payload(config: LLMConfig, messages: list[dict], tools: list[dict],
                         schema: dict | None = None, *, tool_choice: str = "auto") -> dict:
    if config.provider == "deepseek":
        if schema is not None:
            raise AppError("llm_configuration_invalid", "DeepSeek Chat does not support a JSON Schema response format", 503)
        return {"model": config.model, "messages": messages, "tools": tools, "tool_choice": tool_choice,
                "max_tokens": config.max_completion_tokens, "thinking": {"type": "disabled"}}
    payload = {
        "model": config.model, "messages": messages, "tools": tools,
        "tool_choice": tool_choice, "parallel_tool_calls": False,
        "max_completion_tokens": config.max_completion_tokens,
    }
    if schema is not None:
        payload["response_format"] = {"type": "json_schema", "json_schema": {
            "name": "investigation_result", "strict": True, "schema": schema}}
    return payload


async def call_tools(config: LLMConfig, messages: list[dict], tools: list[dict],
                     schema: dict | None = None, *, tool_choice: str = "auto") -> ToolReply:
    """One native tool turn, sharing authentication/transport with structured calls.

    DeepSeek may return multiple function calls in one turn; other providers remain single-call.
    The optional schema is for callers that still require structured content.
    Argument and final-content validation belong to the case-bound runtime.
    """
    response = await _post_completion(
        config, tool_request_payload(config, messages, tools, schema, tool_choice=tool_choice))
    try:
        body = response.json()
        if not isinstance(body, dict) or not isinstance(body.get("choices"), list) or len(body["choices"]) != 1:
            raise ValueError("Expected exactly one completion")
        choice = body["choices"][0]
        if not isinstance(choice, dict) or not isinstance(choice.get("message"), dict):
            raise ValueError("Invalid completion message")
        message = choice["message"]
        if message.get("refusal"):
            raise LLMFailure("llm_refused", "Model refused the investigation request", response=body)
        finish = choice.get("finish_reason")
        if finish not in {"stop", "tool_calls"}:
            raise LLMFailure("llm_incomplete", "Model response did not finish normally", response=body)
        calls = message.get("tool_calls")
        content = message.get("content")
        if finish == "tool_calls":
            if tool_choice == "none" or not isinstance(calls, list) or not calls:
                raise ValueError("Expected a permitted function call")
            if len(calls) > 1 and config.provider != "deepseek":
                raise ValueError("Expected one permitted function call")
            if content is not None and not isinstance(content, str):
                raise ValueError("Invalid assistant content")
            normalized_calls = []
            for index, call in enumerate(calls, 1):
                function = call.get("function") if isinstance(call, dict) else None
                if (not isinstance(function, dict) or call.get("type") != "function"
                        or not isinstance(call.get("id"), str) or not call["id"].strip()
                        or not isinstance(function.get("name"), str) or not function["name"].strip()
                        or not isinstance(function.get("arguments"), str)):
                    if len(calls) > 1:
                        raise LLMFailure("invalid_tool_batch", f"第 {index} 个工具调用的 ID、名称或参数格式无效。", response=body)
                    raise ValueError("Invalid function call")
                normalized_calls.append({"id": call["id"], "type": "function", "function": {
                    "name": function["name"], "arguments": function["arguments"]}})
            normalized = {"role": "assistant", "content": content, "tool_calls": normalized_calls}
        else:
            if calls or not isinstance(content, str) or not content.strip():
                raise ValueError("Missing final content")
            normalized = {"role": "assistant", "content": content}
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        raise LLMFailure("llm_response_invalid", "Provider returned an invalid tool completion envelope",
                         response=response.text) from exc
    return ToolReply(content=content or "", response=body, message=normalized)
