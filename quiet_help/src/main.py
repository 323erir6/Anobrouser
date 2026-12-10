from __future__ import annotations

import base64
import ctypes
from ctypes import wintypes
import json
import os
import queue
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import mss
import mss.tools
import tkinter as tk
from tkinter import ttk
from pynput import keyboard


APP_NAME = "Anobrouser Quiet Help"
TRANSPARENT = "#010203"
GREEN = "#62d994"
TEXT = "#edf4ff"
PANEL = "#17202bcc"
WS_EX_TRANSPARENT = 0x20
WS_EX_TOOLWINDOW = 0x80
WS_EX_NOACTIVATE = 0x08000000
GWL_EXSTYLE = -20
GA_ROOT = 2
WDA_EXCLUDEFROMCAPTURE = 0x11
WDA_NONE = 0x00
ERROR_ALREADY_EXISTS = 183
SYNCHRONIZE = 0x00100000
INFINITE = 0xFFFFFFFF
CRYPTPROTECT_UI_FORBIDDEN = 0x01
DEFAULT_SYSTEM_PROMPT = (
    "You are a careful school-task assistant. Solve the task visible in the screenshot correctly. "
    "Follow the user's preferred response style while keeping the answer concise and useful."
)
DEFAULTS = {
    "provider": "openai",
    "openai_model": "gpt-5.4-mini",
    "gemini_model": "gemini-2.5-flash",
    "anthropic_model": "claude-sonnet-4-5",
    "compatible_url": "https://openrouter.ai/api/v1/chat/completions",
    "compatible_model": "openai/gpt-4o-mini",
    "ollama_url": "http://127.0.0.1:11434",
    "ollama_model": "qwen2.5vl:3b",
    "system_prompt": DEFAULT_SYSTEM_PROMPT,
    "trigger_keys": ["alt_r"],
    "trigger_repeats": 3,
    "trigger_reset_ms": 850,
    "hold_keys": ["f8"],
    "hold_to_show": False,
    "opacity": 0.72,
    "point_size": 13,
    "text_position": "right",
    "text_width": 420,
    "timeout_seconds": 45,
    "exclude_from_capture": False,
    "debug_mode": False,
    "api_profiles": [],
}
SECRET_KEYS = ("openai_api_key", "gemini_api_key", "anthropic_api_key", "compatible_api_key")
PROFILE_PROVIDERS = {"openai", "gemini", "anthropic", "compatible", "ollama"}

PROMPT = """Analyze this school-task screenshot. Give a helpful result without extra prose.
Return exactly one JSON object matching one of these forms:
1) Multiple choice: {"type":"choice","point":{"x":0.0,"y":0.0}}
   x and y are the center of the correct visible answer in fractions of the full image.
2) Matching task: {"type":"matching","pairs":[{"left":"a","right":"1"}]}
3) Open question: {"type":"open","answer":"concise but complete answer"}
Never include markdown fences. If the task cannot be read, return
{"type":"error","message":"Не вдалося прочитати завдання"}."""


def app_root() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parents[2]
    return Path(__file__).resolve().parents[3]


DATA_DIR = app_root() / "Data"
CONFIG_FILE = DATA_DIR / "quiet-help.json"
LOG_FILE = DATA_DIR / "quiet-help.log"


class TransientServiceError(RuntimeError):
    """A temporary network or provider failure that is safe to retry."""


def log_event(event: str, **details: Any) -> None:
    """Write small diagnostics without prompts, screenshots, or API keys."""
    try:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        if LOG_FILE.exists() and LOG_FILE.stat().st_size > 512_000:
            LOG_FILE.write_text("", encoding="utf-8")
        record = {
            "time": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "event": event,
            **details,
        }
        with LOG_FILE.open("a", encoding="utf-8") as stream:
            stream.write(json.dumps(record, ensure_ascii=False) + "\n")
    except OSError:
        pass


class DataBlob(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_byte))]


def protect_secret(value: str) -> str:
    if not value:
        return ""
    raw = value.encode("utf-8")
    buffer = ctypes.create_string_buffer(raw)
    source = DataBlob(len(raw), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_byte)))
    output = DataBlob()
    if not ctypes.windll.crypt32.CryptProtectData(
        ctypes.byref(source), None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, ctypes.byref(output),
    ):
        raise OSError("Windows could not protect the API key")
    try:
        encrypted = ctypes.string_at(output.data, output.size)
        return "dpapi:" + base64.b64encode(encrypted).decode("ascii")
    finally:
        ctypes.windll.kernel32.LocalFree(output.data)


def unprotect_secret(value: str) -> str:
    if not value or not value.startswith("dpapi:"):
        return value
    raw = base64.b64decode(value[6:])
    buffer = ctypes.create_string_buffer(raw)
    source = DataBlob(len(raw), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_byte)))
    output = DataBlob()
    if not ctypes.windll.crypt32.CryptUnprotectData(
        ctypes.byref(source), None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, ctypes.byref(output),
    ):
        return ""
    try:
        return ctypes.string_at(output.data, output.size).decode("utf-8")
    finally:
        ctypes.windll.kernel32.LocalFree(output.data)


def legacy_profile(config: dict[str, Any]) -> dict[str, Any]:
    provider = str(config.get("provider", "openai"))
    secret_key = {
        "openai": "openai_api_key", "gemini": "gemini_api_key",
        "anthropic": "anthropic_api_key", "compatible": "compatible_api_key",
    }.get(provider, "")
    return {
        "id": "primary",
        "name": "Основний API",
        "enabled": True,
        "priority": 1,
        "provider": provider,
        "openai_model": str(config.get("openai_model", DEFAULTS["openai_model"])),
        "gemini_model": str(config.get("gemini_model", DEFAULTS["gemini_model"])),
        "anthropic_model": str(config.get("anthropic_model", DEFAULTS["anthropic_model"])),
        "compatible_url": str(config.get("compatible_url", DEFAULTS["compatible_url"])),
        "compatible_model": str(config.get("compatible_model", DEFAULTS["compatible_model"])),
        "ollama_url": str(config.get("ollama_url", DEFAULTS["ollama_url"])),
        "ollama_model": str(config.get("ollama_model", DEFAULTS["ollama_model"])),
        "timeout_seconds": int(config.get("timeout_seconds", DEFAULTS["timeout_seconds"])),
        "api_key": str(config.get(secret_key, "")) if secret_key else "",
    }


def load_profiles(value: dict[str, Any], config: dict[str, Any]) -> list[dict[str, Any]]:
    raw_profiles = value.get("api_profiles")
    if not isinstance(raw_profiles, list) or not raw_profiles:
        return [legacy_profile(config)]
    profiles: list[dict[str, Any]] = []
    for index, raw in enumerate(raw_profiles[:12]):
        if not isinstance(raw, dict):
            continue
        profile = legacy_profile(config)
        profile["id"] = str(raw.get("id") or f"profile-{index + 1}")[:80]
        profile["name"] = str(raw.get("name") or f"API {index + 1}")[:80]
        profile["enabled"] = bool(raw.get("enabled", True))
        try:
            profile["priority"] = max(1, min(999, int(raw.get("priority", index + 1))))
            profile["timeout_seconds"] = max(5, min(180, int(raw.get("timeout_seconds", profile["timeout_seconds"]))))
        except (TypeError, ValueError):
            pass
        provider = str(raw.get("provider", profile["provider"]))
        if provider in PROFILE_PROVIDERS:
            profile["provider"] = provider
        for key in (
            "openai_model", "gemini_model", "anthropic_model", "compatible_url",
            "compatible_model", "ollama_url", "ollama_model",
        ):
            if isinstance(raw.get(key), str) and raw[key].strip():
                profile[key] = raw[key].strip()
        if isinstance(raw.get("api_key"), str):
            profile["api_key"] = unprotect_secret(raw["api_key"])
        profiles.append(profile)
    return profiles or [legacy_profile(config)]


def load_config() -> dict[str, Any]:
    try:
        value = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        value = {}
    config = dict(DEFAULTS)
    if isinstance(value, dict):
        config.update({key: value[key] for key in DEFAULTS if key in value and key != "api_profiles"})
        for key in SECRET_KEYS:
            if isinstance(value.get(key), str):
                config[key] = unprotect_secret(value[key])
        config["api_profiles"] = load_profiles(value, config)
    else:
        config["api_profiles"] = [legacy_profile(config)]
    return config


def save_config(config: dict[str, Any]) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    payload = {key: config.get(key, value) for key, value in DEFAULTS.items() if key != "api_profiles"}
    payload["api_profiles"] = []
    for profile in config.get("api_profiles", []):
        stored = {key: value for key, value in profile.items() if key != "api_key"}
        if profile.get("api_key"):
            stored["api_key"] = protect_secret(str(profile["api_key"]))
        payload["api_profiles"].append(stored)
    for key in SECRET_KEYS:
        if config.get(key):
            payload[key] = protect_secret(config[key])
    temporary = CONFIG_FILE.with_suffix(".tmp")
    temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    temporary.replace(CONFIG_FILE)


def validate_profiles_update(raw_profiles: Any, config: dict[str, Any]) -> list[dict[str, Any]]:
    if not isinstance(raw_profiles, list) or not raw_profiles or len(raw_profiles) > 12:
        raise ValueError("API profiles must contain between 1 and 12 items")
    existing = {
        str(profile.get("id")): profile
        for profile in config.get("api_profiles", [])
        if isinstance(profile, dict) and profile.get("id")
    }
    profiles: list[dict[str, Any]] = []
    identifiers: set[str] = set()
    text_limits = {
        "openai_model": 120, "gemini_model": 120, "anthropic_model": 120,
        "compatible_url": 500, "compatible_model": 200,
        "ollama_url": 300, "ollama_model": 120,
    }
    for index, raw in enumerate(raw_profiles):
        if not isinstance(raw, dict):
            raise ValueError("Invalid API profile")
        identifier = str(raw.get("id", "")).strip()
        if not identifier or len(identifier) > 80 or any(not (char.isalnum() or char in "-_.") for char in identifier):
            raise ValueError("Invalid API profile id")
        if identifier in identifiers:
            raise ValueError("Duplicate API profile id")
        identifiers.add(identifier)
        name = str(raw.get("name", "")).strip()
        if not name or len(name) > 80:
            raise ValueError("Invalid API profile name")
        provider = str(raw.get("provider", ""))
        if provider not in PROFILE_PROVIDERS:
            raise ValueError("Invalid API profile provider")
        if not isinstance(raw.get("enabled", True), bool):
            raise ValueError("Invalid API profile enabled state")
        try:
            priority = int(raw.get("priority", index + 1))
            timeout = int(raw.get("timeout_seconds", DEFAULTS["timeout_seconds"]))
        except (TypeError, ValueError) as error:
            raise ValueError("Invalid API profile number") from error
        if not 1 <= priority <= 999 or not 5 <= timeout <= 180:
            raise ValueError("API profile priority or timeout is out of range")
        base = dict(existing.get(identifier) or legacy_profile(config))
        if identifier not in existing:
            base["api_key"] = ""
        base.update({
            "id": identifier, "name": name, "enabled": raw.get("enabled", True),
            "priority": priority, "provider": provider, "timeout_seconds": timeout,
        })
        for key, limit in text_limits.items():
            value = str(raw.get(key, base.get(key, ""))).strip()
            if not value or len(value) > limit:
                raise ValueError(f"Invalid profile field {key}")
            base[key] = value
        for key in ("compatible_url", "ollama_url"):
            if not base[key].lower().startswith(("http://", "https://")):
                raise ValueError(f"{key} must use HTTP or HTTPS")
        if raw.get("clear_api_key"):
            base["api_key"] = ""
        elif isinstance(raw.get("api_key"), str) and raw["api_key"].strip():
            key_value = raw["api_key"].strip()
            if len(key_value) > 500:
                raise ValueError("API key is too long")
            base["api_key"] = key_value
        profiles.append(base)
    return profiles


def apply_config_update(update: dict[str, Any]) -> dict[str, Any]:
    """Validate a settings-page update and persist it without exposing stored secrets."""
    if not isinstance(update, dict):
        raise ValueError("Invalid configuration update")
    config = load_config()
    provider = update.get("provider", config["provider"])
    if provider not in {"openai", "gemini", "anthropic", "compatible", "ollama"}:
        raise ValueError("Invalid provider")
    config["provider"] = provider

    for key, limit in (
        ("openai_model", 120), ("gemini_model", 120), ("anthropic_model", 120),
        ("compatible_model", 200), ("compatible_url", 500), ("ollama_model", 120), ("ollama_url", 300),
    ):
        if key in update:
            value = str(update[key]).strip()
            if not value or len(value) > limit:
                raise ValueError(f"Invalid {key}")
            config[key] = value
    if "system_prompt" in update:
        value = str(update["system_prompt"])
        if len(value) > 8000:
            raise ValueError("System prompt is too long")
        config["system_prompt"] = value
    if "api_profiles" in update:
        profiles = validate_profiles_update(update["api_profiles"], config)
        config["api_profiles"] = profiles
        primary = min(enumerate(profiles), key=lambda item: (item[1]["priority"], item[0]))[1]
        for key in (
            "provider", "openai_model", "gemini_model", "anthropic_model",
            "compatible_url", "compatible_model", "ollama_url", "ollama_model", "timeout_seconds",
        ):
            config[key] = primary[key]
        primary_secret = {
            "openai": "openai_api_key", "gemini": "gemini_api_key",
            "anthropic": "anthropic_api_key", "compatible": "compatible_api_key",
        }.get(primary["provider"])
        if primary_secret and primary.get("api_key"):
            config[primary_secret] = primary["api_key"]
    for key in ("compatible_url", "ollama_url"):
        if not str(config[key]).lower().startswith(("http://", "https://")):
            raise ValueError(f"{key} must use HTTP or HTTPS")

    for key in ("trigger_keys", "hold_keys"):
        if key in update:
            value = update[key]
            if not isinstance(value, list) or not value or len(value) > 8 or not all(
                isinstance(item, str) and 0 < len(item) <= 32 for item in value
            ):
                raise ValueError(f"Invalid {key}")
            config[key] = sorted(set(value))
    if set(config["trigger_keys"]) == set(config["hold_keys"]):
        raise ValueError("Hotkeys must be different")

    ranges = {
        "trigger_repeats": (1, 6, int),
        "trigger_reset_ms": (250, 3000, int),
        "opacity": (0.01, 1.0, float),
        "point_size": (5, 40, int),
        "text_width": (220, 1200, int),
        "timeout_seconds": (5, 180, int),
    }
    for key, (minimum, maximum, converter) in ranges.items():
        if key in update:
            value = converter(update[key])
            if value < minimum or value > maximum:
                raise ValueError(f"Invalid {key}")
            config[key] = round(value, 2) if key == "opacity" else value
    if "text_position" in update:
        if update["text_position"] not in {"right", "bottom"}:
            raise ValueError("Invalid text position")
        config["text_position"] = update["text_position"]
    if "exclude_from_capture" in update:
        if not isinstance(update["exclude_from_capture"], bool):
            raise ValueError("Invalid capture exclusion setting")
        config["exclude_from_capture"] = update["exclude_from_capture"]
    if "hold_to_show" in update:
        if not isinstance(update["hold_to_show"], bool):
            raise ValueError("Invalid result display mode")
        config["hold_to_show"] = update["hold_to_show"]
    if "debug_mode" in update:
        if not isinstance(update["debug_mode"], bool):
            raise ValueError("Invalid debug mode setting")
        config["debug_mode"] = update["debug_mode"]

    key_provider = update.get("api_key_provider", provider)
    secret_key = {
        "openai": "openai_api_key", "gemini": "gemini_api_key",
        "anthropic": "anthropic_api_key", "compatible": "compatible_api_key",
    }.get(key_provider)
    if secret_key and update.get("clear_api_key"):
        config.pop(secret_key, None)
    elif secret_key and isinstance(update.get("api_key"), str) and update["api_key"].strip():
        config[secret_key] = update["api_key"].strip()
    # Accept the 1.2.1 settings payload while an older renderer is still closing.
    if update.get("clear_openai_api_key"):
        config.pop("openai_api_key", None)
    elif isinstance(update.get("openai_api_key"), str) and update["openai_api_key"].strip():
        config["openai_api_key"] = update["openai_api_key"].strip()
    save_config(config)
    return config


def decode_config_update(value: str) -> dict[str, Any]:
    padding = "=" * (-len(value) % 4)
    return json.loads(base64.urlsafe_b64decode(value + padding).decode("utf-8"))


def key_name(key: keyboard.Key | keyboard.KeyCode) -> str:
    if isinstance(key, keyboard.KeyCode):
        if key.char:
            return key.char.lower()
        return f"vk_{key.vk}"
    name = getattr(key, "name", None)
    normalized = str(name or key).replace("Key.", "").lower()
    # Windows exposes the right Alt key as AltGr to pynput, while the settings
    # page records the physical AltRight key as alt_r. Treat them as one key so
    # a recorded shortcut works on every active keyboard layout.
    return {"alt_gr": "alt_r", "altgraph": "alt_r"}.get(normalized, normalized)


def post_json(url: str, payload: dict[str, Any], headers: dict[str, str], timeout: int) -> dict[str, Any]:
    request = urllib.request.Request(
        url,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json", **headers},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")
        if error.code == 401:
            raise RuntimeError("Ключ не прийнято") from error
        if error.code == 429:
            raise RuntimeError("Ліміт вичерпано") from error
        if error.code in {408, 425, 500, 502, 503, 504}:
            raise TransientServiceError(f"Тимчасова помилка сервісу HTTP {error.code}") from error
        raise RuntimeError(f"Сервіс відповів HTTP {error.code}: {detail[:160]}") from error
    except urllib.error.URLError as error:
        raise TransientServiceError("Немає інтернету або сервіс тимчасово недоступний") from error
    except TimeoutError as error:
        raise TransientServiceError("Час очікування вийшов") from error


def extract_json(text: str, allow_plain_text: bool = False) -> dict[str, Any]:
    text = str(text or "").strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        if allow_plain_text and text:
            return {"type": "open", "answer": text}
        raise ValueError("model did not return JSON")
    try:
        result = json.loads(text[start:end + 1])
    except (TypeError, ValueError, json.JSONDecodeError):
        if allow_plain_text and text:
            return {"type": "open", "answer": text}
        raise
    if not isinstance(result, dict):
        if allow_plain_text and text:
            return {"type": "open", "answer": text}
        raise ValueError("model did not return an object")
    if result.get("type") not in {"choice", "matching", "open", "error"}:
        if allow_plain_text and text:
            return {"type": "open", "answer": text}
        raise ValueError("unknown result type")
    if result["type"] == "choice":
        point = result.get("point", {})
        x, y = float(point.get("x", -1)), float(point.get("y", -1))
        if not (0 <= x <= 1 and 0 <= y <= 1):
            raise ValueError("invalid point")
    elif result["type"] == "matching" and not isinstance(result.get("pairs"), list):
        raise ValueError("invalid pairs")
    elif result["type"] == "open" and not str(result.get("answer", "")).strip():
        raise ValueError("empty answer")
    return result


def ask_openai(image: bytes, config: dict[str, Any], retry: bool = False) -> dict[str, Any]:
    key = config.get("openai_api_key") or os.getenv("OPENAI_API_KEY", "")
    if not key:
        raise RuntimeError("Не вказано ключ OpenAI API")
    prompt = PROMPT + ("\nPrevious output was invalid. Return only valid JSON." if retry else "")
    system_prompt = str(config.get("system_prompt", DEFAULT_SYSTEM_PROMPT)).strip()
    input_items = []
    if system_prompt:
        input_items.append({"role": "system", "content": [{"type": "input_text", "text": system_prompt}]})
    input_items.append({
        "role": "user",
        "content": [
            {"type": "input_text", "text": prompt},
            {"type": "input_image", "detail": "high", "image_url": "data:image/png;base64," + base64.b64encode(image).decode("ascii")},
        ],
    })
    payload = {
        "model": config["openai_model"],
        "store": False,
        "max_output_tokens": 900,
        "input": input_items,
    }
    data = post_json(
        "https://api.openai.com/v1/responses", payload,
        {"Authorization": f"Bearer {key}"}, int(config["timeout_seconds"]),
    )
    text = data.get("output_text", "")
    if not text:
        for item in data.get("output", []):
            for part in item.get("content", []):
                if part.get("type") == "output_text":
                    text += part.get("text", "")
    return extract_json(text, retry)


def ask_gemini(image: bytes, config: dict[str, Any], retry: bool = False) -> dict[str, Any]:
    key = config.get("gemini_api_key") or os.getenv("GEMINI_API_KEY", "")
    if not key:
        raise RuntimeError("Не вказано ключ Gemini API")
    prompt = PROMPT + ("\nPrevious output was invalid. Return only valid JSON." if retry else "")
    payload = {
        "contents": [{"role": "user", "parts": [
            {"inline_data": {"mime_type": "image/png", "data": base64.b64encode(image).decode("ascii")}},
            {"text": prompt},
        ]}],
        "generationConfig": {"responseMimeType": "application/json"},
    }
    system_prompt = str(config.get("system_prompt", DEFAULT_SYSTEM_PROMPT)).strip()
    if system_prompt:
        payload["systemInstruction"] = {"parts": [{"text": system_prompt}]}
    model = urllib.parse.quote(str(config["gemini_model"]), safe="")
    data = post_json(
        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        payload, {"x-goog-api-key": key}, int(config["timeout_seconds"]),
    )
    parts = data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
    return extract_json("".join(str(part.get("text", "")) for part in parts), retry)


def ask_anthropic(image: bytes, config: dict[str, Any], retry: bool = False) -> dict[str, Any]:
    key = config.get("anthropic_api_key") or os.getenv("ANTHROPIC_API_KEY", "")
    if not key:
        raise RuntimeError("Не вказано ключ Anthropic API")
    prompt = PROMPT + ("\nPrevious output was invalid. Return only valid JSON." if retry else "")
    payload = {
        "model": config["anthropic_model"],
        "max_tokens": 900,
        "messages": [{"role": "user", "content": [
            {"type": "image", "source": {
                "type": "base64", "media_type": "image/png", "data": base64.b64encode(image).decode("ascii"),
            }},
            {"type": "text", "text": prompt},
        ]}],
    }
    system_prompt = str(config.get("system_prompt", DEFAULT_SYSTEM_PROMPT)).strip()
    if system_prompt:
        payload["system"] = system_prompt
    data = post_json(
        "https://api.anthropic.com/v1/messages", payload,
        {"x-api-key": key, "anthropic-version": "2023-06-01"}, int(config["timeout_seconds"]),
    )
    return extract_json(
        "".join(str(part.get("text", "")) for part in data.get("content", []) if part.get("type") == "text"),
        retry,
    )


def ask_compatible(image: bytes, config: dict[str, Any], retry: bool = False) -> dict[str, Any]:
    key = config.get("compatible_api_key", "")
    if not key:
        raise RuntimeError("Не вказано API-ключ сумісного сервісу")
    prompt = PROMPT + ("\nPrevious output was invalid. Return only valid JSON." if retry else "")
    system_prompt = str(config.get("system_prompt", DEFAULT_SYSTEM_PROMPT)).strip()
    messages = []
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append({"role": "user", "content": [
        {"type": "text", "text": prompt},
        {"type": "image_url", "image_url": {"url": "data:image/png;base64," + base64.b64encode(image).decode("ascii")}},
    ]})
    payload = {
        "model": config["compatible_model"],
        "messages": messages,
        "max_tokens": 900,
    }
    data = post_json(
        config["compatible_url"], payload,
        {"Authorization": f"Bearer {key}"}, int(config["timeout_seconds"]),
    )
    content = data.get("choices", [{}])[0].get("message", {}).get("content", "")
    if isinstance(content, list):
        content = "".join(str(part.get("text", "")) for part in content)
    return extract_json(str(content), retry)


def ask_ollama(image: bytes, config: dict[str, Any], retry: bool = False) -> dict[str, Any]:
    prompt = PROMPT + ("\nPrevious output was invalid. Return only valid JSON." if retry else "")
    messages = []
    system_prompt = str(config.get("system_prompt", DEFAULT_SYSTEM_PROMPT)).strip()
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append({
        "role": "user",
        "content": prompt,
        "images": [base64.b64encode(image).decode("ascii")],
    })
    payload = {
        "model": config["ollama_model"],
        "stream": False,
        "format": "json",
        "messages": messages,
    }
    url = config["ollama_url"].rstrip("/") + "/api/chat"
    data = post_json(url, payload, {}, int(config["timeout_seconds"]))
    return extract_json(data.get("message", {}).get("content", ""), retry)


def analyze_single(image: bytes, config: dict[str, Any]) -> dict[str, Any]:
    provider = {
        "openai": ask_openai, "gemini": ask_gemini, "anthropic": ask_anthropic,
        "compatible": ask_compatible, "ollama": ask_ollama,
    }.get(config["provider"], ask_openai)
    def request(repair_output: bool) -> dict[str, Any]:
        last_error: Exception | None = None
        for attempt in range(3):
            try:
                return provider(image, config, repair_output)
            except TransientServiceError as error:
                last_error = error
                if attempt == 2:
                    raise
                time.sleep(0.6 * (attempt + 1))
        raise last_error or RuntimeError("Сервіс не відповів")

    try:
        return request(False)
    except (ValueError, json.JSONDecodeError):
        return request(True)


def runtime_config_for_profile(config: dict[str, Any], profile: dict[str, Any]) -> dict[str, Any]:
    runtime = dict(config)
    for key in (
        "provider", "openai_model", "gemini_model", "anthropic_model",
        "compatible_url", "compatible_model", "ollama_url", "ollama_model", "timeout_seconds",
    ):
        runtime[key] = profile[key]
    secret_key = {
        "openai": "openai_api_key", "gemini": "gemini_api_key",
        "anthropic": "anthropic_api_key", "compatible": "compatible_api_key",
    }.get(profile["provider"])
    if secret_key:
        runtime[secret_key] = str(profile.get("api_key", ""))
    return runtime


def analyze(image: bytes, config: dict[str, Any]) -> dict[str, Any]:
    configured_profiles = config.get("api_profiles", [])
    if not isinstance(configured_profiles, list) or not configured_profiles:
        configured_profiles = [legacy_profile(config)]
    profiles = [
        profile for profile in configured_profiles
        if isinstance(profile, dict) and profile.get("enabled", True)
    ]
    if not profiles:
        raise RuntimeError("Немає увімкнених API-профілів")
    ordered = [
        profile for _index, profile in sorted(
            enumerate(profiles), key=lambda item: (int(item[1].get("priority", 999)), item[0]),
        )
    ]
    failures: list[str] = []
    for profile in ordered:
        name = str(profile.get("name") or profile.get("id") or "API")
        runtime = runtime_config_for_profile(config, profile)
        try:
            result = analyze_single(image, runtime)
            if result.get("type") == "error":
                message = str(result.get("message") or "модель не дала відповіді")
                failures.append(f"{name}: {message}")
                log_event("profile_failed", profile=name, provider=profile["provider"], reason=message[:240])
                continue
            result["_profile_name"] = name
            result["_provider"] = profile["provider"]
            result["_model"] = str(profile.get(f"{profile['provider']}_model", ""))
            result["_fallback_count"] = len(failures)
            return result
        except Exception as error:
            message = str(error) or type(error).__name__
            failures.append(f"{name}: {message}")
            log_event("profile_failed", profile=name, provider=profile["provider"], reason=message[:240])
    summary = "; ".join(failures)
    raise RuntimeError("Усі API-профілі не відповіли" + (f": {summary[:500]}" if summary else ""))


@dataclass
class ScreenArea:
    left: int
    top: int
    width: int
    height: int


class QuietHelp:
    def __init__(self) -> None:
        self.config = load_config()
        self.events: queue.Queue[tuple[str, Any]] = queue.Queue()
        self.root = tk.Tk()
        self.root.title(APP_NAME)
        self.root.overrideredirect(True)
        self.root.configure(bg=TRANSPARENT)
        self.root.attributes("-topmost", True)
        self.root.attributes("-transparentcolor", TRANSPARENT)
        self.screen = self.read_screen()
        self.root.geometry(f"{self.screen.width}x{self.screen.height}+{self.screen.left}+{self.screen.top}")
        self.canvas = tk.Canvas(self.root, bg=TRANSPARENT, highlightthickness=0, bd=0)
        self.canvas.pack(fill="both", expand=True)
        self.current: dict[str, Any] | None = None
        self.visible = False
        self.busy = False
        self.settings_open = False
        self.held: set[str] = set()
        self.chord_latched = False
        self.show_chord_active = False
        self.trigger_times: list[float] = []
        self.record_target: str | None = None
        self.record_keys: set[str] = set()
        self.settings_frame: tk.Frame | None = None
        self.vars: dict[str, tk.Variable] = {}
        self.debug_window: tk.Toplevel | None = None
        self.debug_output: tk.StringVar | None = None
        self.debug_button: tk.Button | None = None
        self.debug_drag_offset = (0, 0)
        self.root.update_idletasks()
        widget_hwnd = self.root.winfo_id()
        self.hwnd = ctypes.windll.user32.GetAncestor(widget_hwnd, GA_ROOT) or widget_hwnd
        self.make_passive()
        self.apply_overlay_opacity()
        self.sync_debug_window()
        self.apply_display_affinity()
        self.listener = keyboard.Listener(on_press=self.on_press, on_release=self.on_release)
        self.listener.start()
        self.config_mtime_ns = self.read_config_mtime()
        self.next_config_check = time.monotonic() + 0.5
        self.root.after(25, self.pump)

    @staticmethod
    def read_config_mtime() -> int:
        try:
            return CONFIG_FILE.stat().st_mtime_ns
        except OSError:
            return 0

    def reload_config_if_changed(self) -> None:
        now = time.monotonic()
        if now < self.next_config_check:
            return
        self.next_config_check = now + 0.5
        modified = self.read_config_mtime()
        if modified == self.config_mtime_ns:
            return
        self.config_mtime_ns = modified
        self.config = load_config()
        self.sync_debug_window()
        self.apply_display_affinity()
        self.trigger_times.clear()
        self.chord_latched = False
        self.show_chord_active = False
        self.apply_overlay_opacity()
        if self.visible:
            self.draw()

    @staticmethod
    def capture_exclusion_supported(build: int | None = None) -> bool:
        windows_build = sys.getwindowsversion().build if build is None else int(build)
        return windows_build >= 19041

    def apply_display_affinity(self) -> None:
        handles = [self.hwnd]
        if self.debug_window and self.debug_window.winfo_exists():
            widget = self.debug_window.winfo_id()
            handles.append(ctypes.windll.user32.GetAncestor(widget, GA_ROOT) or widget)
        requested = bool(self.config.get("exclude_from_capture", False))
        affinity = WDA_EXCLUDEFROMCAPTURE if requested and self.capture_exclusion_supported() else WDA_NONE
        for hwnd in handles:
            ctypes.windll.user32.SetWindowDisplayAffinity(hwnd, affinity)

    def apply_overlay_opacity(self) -> None:
        opacity = max(0.01, min(1.0, float(self.config.get("opacity", 0.72))))
        self.root.attributes("-alpha", opacity)

    @staticmethod
    def debug_result_text(result: dict[str, Any] | None) -> str:
        if not result:
            return "Відповіді ще немає."
        result_type = result.get("type")
        if result_type == "choice":
            point = result.get("point", {})
            return f"Відповідь: точка {float(point.get('x', 0)):.1%} × {float(point.get('y', 0)):.1%}"
        if result_type == "matching":
            pairs = result.get("pairs", [])
            return "Відповідь:\n" + "\n".join(
                f"{item.get('left', '')} — {item.get('right', '')}" for item in pairs[:8]
            )
        if result_type == "error":
            return "Помилка: " + str(result.get("message") or "невідома помилка")
        return "Відповідь: " + str(result.get("answer") or result.get("message") or "модель не відповіла")

    def sync_debug_window(self) -> None:
        enabled = bool(self.config.get("debug_mode", False))
        if not enabled:
            if self.debug_window and self.debug_window.winfo_exists():
                self.debug_window.destroy()
            self.debug_window = None
            self.debug_output = None
            self.debug_button = None
            return
        if self.debug_window and self.debug_window.winfo_exists():
            return

        width, height = 430, 178
        x = self.screen.left + self.screen.width - width - 18
        y = self.screen.top + self.screen.height - height - 18
        x_text = f"+{x}" if x >= 0 else str(x)
        y_text = f"+{y}" if y >= 0 else str(y)
        window = tk.Toplevel(self.root)
        window.title("Anobrouser Debug")
        window.overrideredirect(True)
        window.attributes("-topmost", True)
        window.configure(bg="#17202b", highlightbackground="#405064", highlightthickness=1)
        window.geometry(f"{width}x{height}{x_text}{y_text}")
        self.debug_window = window
        initial_text = self.debug_result_text(self.current)
        if self.config.get("exclude_from_capture") and not self.capture_exclusion_supported():
            initial_text = "Приховування з трансляції потребує Windows 10 2004 або новішої."
        self.debug_output = tk.StringVar(value=initial_text)

        header = tk.Label(
            window, text="Debug mode", fg=GREEN, bg="#17202b",
            font=("Segoe UI Semibold", 11), anchor="w",
        )
        header.pack(fill="x", padx=14, pady=(11, 5))
        output = tk.Label(
            window, textvariable=self.debug_output, fg=TEXT, bg="#17202b",
            font=("Segoe UI", 10), justify="left", anchor="nw", wraplength=398,
        )
        output.pack(fill="both", expand=True, padx=14, pady=(0, 8))
        self.debug_button = tk.Button(
            window, text="Запитати", command=lambda: self.events.put(("analyze", None)),
            fg="#07150d", bg=GREEN, activeforeground="#07150d", activebackground="#8be7ae",
            relief="flat", bd=0, padx=16, pady=5, font=("Segoe UI Semibold", 10),
        )
        self.debug_button.pack(anchor="e", padx=12, pady=(0, 11))
        for draggable in (header, output):
            draggable.configure(cursor="fleur")
            draggable.bind("<ButtonPress-1>", self.begin_debug_drag)
            draggable.bind("<B1-Motion>", self.drag_debug_window)
        window.update_idletasks()
        debug_widget = window.winfo_id()
        debug_hwnd = ctypes.windll.user32.GetAncestor(debug_widget, GA_ROOT) or debug_widget
        style = ctypes.windll.user32.GetWindowLongW(debug_hwnd, GWL_EXSTYLE)
        ctypes.windll.user32.SetWindowLongW(debug_hwnd, GWL_EXSTYLE, style | WS_EX_TOOLWINDOW)

    def begin_debug_drag(self, event: tk.Event) -> None:
        if not self.debug_window or not self.debug_window.winfo_exists():
            return
        self.debug_drag_offset = (
            int(event.x_root) - self.debug_window.winfo_x(),
            int(event.y_root) - self.debug_window.winfo_y(),
        )

    def drag_debug_window(self, event: tk.Event) -> None:
        if not self.debug_window or not self.debug_window.winfo_exists():
            return
        offset_x, offset_y = self.debug_drag_offset
        width = self.debug_window.winfo_width()
        height = self.debug_window.winfo_height()
        maximum_x = self.screen.left + self.screen.width - width
        maximum_y = self.screen.top + self.screen.height - height
        x = max(self.screen.left, min(int(event.x_root) - offset_x, maximum_x))
        y = max(self.screen.top, min(int(event.y_root) - offset_y, maximum_y))
        x_text = f"+{x}" if x >= 0 else str(x)
        y_text = f"+{y}" if y >= 0 else str(y)
        self.debug_window.geometry(f"{x_text}{y_text}")

    def update_debug_panel(self, result: dict[str, Any] | None = None, message: str = "") -> None:
        if not self.debug_window or not self.debug_window.winfo_exists():
            return
        if self.debug_output is not None:
            self.debug_output.set(message or self.debug_result_text(result if result is not None else self.current))
        if self.debug_button is not None:
            self.debug_button.configure(text="Запит…" if self.busy else "Запитати", state="disabled" if self.busy else "normal")
        self.debug_window.lift()

    @staticmethod
    def read_screen() -> ScreenArea:
        with mss.mss() as capture:
            monitor = capture.monitors[0]
        return ScreenArea(monitor["left"], monitor["top"], monitor["width"], monitor["height"])

    def read_browser_area(self) -> ScreenArea | None:
        candidates: list[ScreenArea] = []
        callback_type = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

        def inspect(hwnd: int, _parameter: int) -> bool:
            if not ctypes.windll.user32.IsWindowVisible(hwnd) or ctypes.windll.user32.IsIconic(hwnd):
                return True
            length = ctypes.windll.user32.GetWindowTextLengthW(hwnd)
            if length <= 0:
                return True
            title = ctypes.create_unicode_buffer(length + 1)
            ctypes.windll.user32.GetWindowTextW(hwnd, title, length + 1)
            if title.value != "Anobrouser":
                return True
            rect = wintypes.RECT()
            if not ctypes.windll.user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                return True
            left = max(int(rect.left), self.screen.left)
            top = max(int(rect.top), self.screen.top)
            right = min(int(rect.right), self.screen.left + self.screen.width)
            bottom = min(int(rect.bottom), self.screen.top + self.screen.height)
            if right - left >= 320 and bottom - top >= 240:
                candidates.append(ScreenArea(left, top, right - left, bottom - top))
            return True

        ctypes.windll.user32.EnumWindows(callback_type(inspect), 0)
        return max(candidates, key=lambda area: area.width * area.height, default=None)

    def set_clickthrough(self, enabled: bool) -> None:
        style = ctypes.windll.user32.GetWindowLongW(self.hwnd, GWL_EXSTYLE)
        style |= WS_EX_TOOLWINDOW
        if enabled:
            style |= WS_EX_TRANSPARENT | WS_EX_NOACTIVATE
        else:
            style &= ~(WS_EX_TRANSPARENT | WS_EX_NOACTIVATE)
        ctypes.windll.user32.SetWindowLongW(self.hwnd, GWL_EXSTYLE, style)

    def make_passive(self) -> None:
        self.set_clickthrough(True)
        ctypes.windll.user32.ShowWindow(self.hwnd, 4)

    def on_press(self, key: keyboard.Key | keyboard.KeyCode) -> None:
        name = key_name(key)
        first = name not in self.held
        self.held.add(name)
        if not first:
            return
        if self.record_target:
            self.record_keys.add(name)
            return
        if self.matches("hold_keys"):
            if self.config.get("hold_to_show", False):
                if not self.show_chord_active:
                    self.show_chord_active = True
                    self.events.put(("show", None))
            else:
                self.events.put(("toggle", None))
        if self.matches("trigger_keys") and not self.chord_latched:
            self.chord_latched = True
            now = time.monotonic()
            reset = float(self.config["trigger_reset_ms"]) / 1000
            self.trigger_times = [stamp for stamp in self.trigger_times if now - stamp <= reset]
            self.trigger_times.append(now)
            if len(self.trigger_times) >= int(self.config["trigger_repeats"]):
                self.trigger_times.clear()
                self.events.put(("analyze", None))

    def on_release(self, key: keyboard.Key | keyboard.KeyCode) -> None:
        name = key_name(key)
        self.held.discard(name)
        if self.record_target and self.record_keys and not self.held:
            self.events.put(("recorded", (self.record_target, sorted(self.record_keys))))
            self.record_target = None
            self.record_keys.clear()
            return
        if not set(self.config["trigger_keys"]).issubset(self.held):
            self.chord_latched = False
        if (
            self.config.get("hold_to_show", False)
            and self.show_chord_active
            and not set(self.config["hold_keys"]).issubset(self.held)
        ):
            self.show_chord_active = False
            self.events.put(("hide", None))

    def matches(self, config_key: str) -> bool:
        wanted = set(self.config.get(config_key, []))
        return bool(wanted) and wanted.issubset(self.held)

    def pump(self) -> None:
        try:
            while True:
                event, value = self.events.get_nowait()
                if event == "analyze":
                    self.begin_analysis()
                elif event == "result":
                    self.busy = False
                    self.current = value
                    self.update_debug_panel(value)
                    if self.visible:
                        self.draw()
                elif event == "toggle":
                    self.visible = not self.visible
                    if self.visible:
                        self.draw()
                        self.update_debug_panel(self.current)
                    elif not self.settings_open:
                        self.canvas.delete("hint")
                elif event == "show":
                    self.visible = True
                    self.draw()
                    self.update_debug_panel(self.current)
                elif event == "hide":
                    self.visible = False
                    if not self.settings_open:
                        self.canvas.delete("hint")
                elif event == "recorded":
                    self.finish_recording(*value)
        except queue.Empty:
            pass
        self.reload_config_if_changed()
        self.root.after(25, self.pump)

    def capture_png(self) -> tuple[bytes, ScreenArea]:
        self.canvas.delete("hint")
        debug_visible = bool(self.debug_window and self.debug_window.winfo_exists())
        if debug_visible:
            self.debug_window.withdraw()
        try:
            self.root.update_idletasks()
            time.sleep(0.04)
            area = self.read_browser_area() or self.screen
            with mss.mss() as capture:
                shot = capture.grab({
                    "left": area.left, "top": area.top,
                    "width": area.width, "height": area.height,
                })
                return mss.tools.to_png(shot.rgb, shot.size), area
        finally:
            if debug_visible and self.debug_window and self.debug_window.winfo_exists():
                self.debug_window.deiconify()
                self.debug_window.lift()

    def begin_analysis(self) -> None:
        if self.settings_open:
            return
        if self.busy:
            log_event("request_skipped", reason="busy")
            self.update_debug_panel(message="Попередній запит ще виконується…")
            return
        self.busy = True
        self.current = {"type": "open", "answer": "…"}
        self.update_debug_panel(message="Запит до ШІ виконується…")
        if self.visible:
            self.draw()
        try:
            image, capture_area = self.capture_png()
        except Exception as error:
            self.busy = False
            self.current = {"type": "error", "message": str(error) or "Не вдалося зробити знімок"}
            log_event("capture_failed", message=str(error)[:240])
            self.update_debug_panel(self.current)
            return

        config = dict(self.config)
        def worker() -> None:
            started = time.monotonic()
            try:
                result = analyze(image, config)
            except Exception as error:  # Error text is intentionally shown plainly to the user.
                result = {"type": "error", "message": str(error) or "Модель не відповіла"}
            result["_capture_area"] = {
                "left": capture_area.left, "top": capture_area.top,
                "width": capture_area.width, "height": capture_area.height,
            }
            provider = str(result.get("_provider") or config.get("provider", ""))
            model = str(result.get("_model") or config.get(f"{provider}_model", ""))
            log_event(
                "request_finished",
                profile=str(result.get("_profile_name", "")),
                provider=provider,
                model=model,
                fallback_count=int(result.get("_fallback_count", 0)),
                duration_ms=round((time.monotonic() - started) * 1000),
                result_type=str(result.get("type", "")),
                capture_width=capture_area.width,
                capture_height=capture_area.height,
                message=str(result.get("message", ""))[:240] if result.get("type") == "error" else "",
            )
            self.events.put(("result", result))

        threading.Thread(target=worker, daemon=True).start()

    def draw(self) -> None:
        self.canvas.delete("hint")
        if not self.visible or not self.current or self.settings_open:
            return
        self.apply_overlay_opacity()
        result_type = self.current.get("type")
        if result_type == "choice":
            point = self.current["point"]
            area = self.current.get("_capture_area") or {
                "left": self.screen.left, "top": self.screen.top,
                "width": self.screen.width, "height": self.screen.height,
            }
            x = float(area["left"]) - self.screen.left + float(point["x"]) * float(area["width"])
            y = float(area["top"]) - self.screen.top + float(point["y"]) * float(area["height"])
            radius = int(self.config["point_size"])
            self.canvas.create_oval(x-radius, y-radius, x+radius, y+radius, fill=GREEN, outline="", tags="hint")
        elif result_type == "matching":
            pairs = self.current.get("pairs", [])
            text = "\n".join(f"{item.get('left', '')}  –  {item.get('right', '')}" for item in pairs[:16])
            cursor = wintypes.POINT()
            ctypes.windll.user32.GetCursorPos(ctypes.byref(cursor))
            x = min(max(cursor.x - self.screen.left + 22, 12), self.screen.width - 260)
            y = min(max(cursor.y - self.screen.top + 22, 12), self.screen.height - max(80, 26 * len(pairs)))
            self.draw_card(x, y, text, 240)
        else:
            text = str(self.current.get("answer") or self.current.get("message") or "Модель не відповіла")
            width = int(self.config["text_width"])
            position = self.config["text_position"]
            if position == "bottom":
                x, y = 24, self.screen.height - 210
                width = self.screen.width - 48
            else:
                x, y = self.screen.width - width - 24, 90
            self.draw_card(max(12, x), max(12, y), text, max(220, width))

    def draw_card(self, x: int, y: int, text: str, width: int) -> None:
        item = self.canvas.create_text(x + 15, y + 12, text=text, fill=TEXT, font=("Segoe UI", 13), anchor="nw", width=width - 30, tags="hint")
        box = self.canvas.bbox(item)
        if box:
            background = self.canvas.create_rectangle(
                box[0]-12, box[1]-9, box[2]+12, box[3]+9,
                fill="#17202b", outline="#405064", tags="hint",
            )
            self.canvas.tag_lower(background, item)

    def toggle_settings(self) -> None:
        if self.settings_open:
            self.close_settings(save=True)
        else:
            self.open_settings()

    def open_settings(self) -> None:
        self.settings_open = True
        self.visible = False
        self.canvas.delete("hint")
        self.root.attributes("-alpha", 1.0)
        self.set_clickthrough(False)
        self.root.lift()
        self.root.focus_force()
        frame = tk.Frame(self.root, bg="#17202b", padx=22, pady=18, highlightbackground="#405064", highlightthickness=1)
        frame.place(relx=0.5, rely=0.5, anchor="center", width=min(720, self.screen.width-30), height=min(650, self.screen.height-30))
        self.settings_frame = frame
        tk.Label(frame, text="Тиха довідка", fg=TEXT, bg="#17202b", font=("Segoe UI Semibold", 18)).pack(anchor="w", pady=(0, 12))
        body = tk.Frame(frame, bg="#17202b")
        body.pack(fill="both", expand=True)
        self.vars = {
            "provider": tk.StringVar(value=self.config["provider"]),
            "openai_api_key": tk.StringVar(value=self.config.get("openai_api_key", "")),
            "openai_model": tk.StringVar(value=self.config["openai_model"]),
            "ollama_url": tk.StringVar(value=self.config["ollama_url"]),
            "ollama_model": tk.StringVar(value=self.config["ollama_model"]),
            "opacity": tk.DoubleVar(value=self.config["opacity"]),
            "hold_to_show": tk.BooleanVar(value=self.config.get("hold_to_show", False)),
            "point_size": tk.IntVar(value=self.config["point_size"]),
            "text_position": tk.StringVar(value=self.config["text_position"]),
            "trigger_repeats": tk.IntVar(value=self.config["trigger_repeats"]),
            "trigger_reset_ms": tk.IntVar(value=self.config["trigger_reset_ms"]),
        }
        row = 0
        row = self.form_select(body, row, "Модель", "provider", ["openai", "ollama"])
        row = self.form_entry(body, row, "OpenAI API key", "openai_api_key", show="•")
        row = self.form_entry(body, row, "OpenAI model", "openai_model")
        row = self.form_entry(body, row, "Ollama URL", "ollama_url")
        row = self.form_entry(body, row, "Ollama model", "ollama_model")
        row = self.form_hotkey(body, row, "Запуск аналізу", "trigger_keys")
        row = self.form_hotkey(body, row, "Показати або сховати відповідь", "hold_keys")
        row = self.form_check(body, row, "Показувати лише під час утримання", "hold_to_show")
        row = self.form_spin(body, row, "Кількість повторів", "trigger_repeats", 1, 6)
        row = self.form_spin(body, row, "Пауза скидання, мс", "trigger_reset_ms", 250, 3000, 50)
        row = self.form_scale(body, row, "Прозорість", "opacity", 0.01, 1.0, 0.01)
        row = self.form_scale(body, row, "Розмір точки", "point_size", 5, 40, 1)
        self.form_select(body, row, "Позиція тексту", "text_position", ["right", "bottom"])
        buttons = tk.Frame(frame, bg="#17202b")
        buttons.pack(fill="x", pady=(12, 0))
        ttk.Button(buttons, text="Зберегти", command=lambda: self.close_settings(True)).pack(side="right")
        ttk.Button(buttons, text="Скасувати", command=lambda: self.close_settings(False)).pack(side="right", padx=8)

    def label(self, parent: tk.Widget, row: int, text: str) -> None:
        tk.Label(parent, text=text, fg="#b9c7d8", bg="#17202b", anchor="w").grid(row=row, column=0, sticky="w", pady=4)

    def form_entry(self, parent: tk.Widget, row: int, title: str, key: str, show: str = "") -> int:
        self.label(parent, row, title)
        ttk.Entry(parent, textvariable=self.vars[key], show=show).grid(row=row, column=1, sticky="ew", padx=(15, 0), pady=4)
        parent.grid_columnconfigure(1, weight=1)
        return row + 1

    def form_select(self, parent: tk.Widget, row: int, title: str, key: str, values: list[str]) -> int:
        self.label(parent, row, title)
        ttk.Combobox(parent, textvariable=self.vars[key], values=values, state="readonly").grid(row=row, column=1, sticky="ew", padx=(15, 0), pady=4)
        return row + 1

    def form_spin(self, parent: tk.Widget, row: int, title: str, key: str, start: int, end: int, step: int = 1) -> int:
        self.label(parent, row, title)
        ttk.Spinbox(parent, textvariable=self.vars[key], from_=start, to=end, increment=step).grid(row=row, column=1, sticky="ew", padx=(15, 0), pady=4)
        return row + 1

    def form_scale(self, parent: tk.Widget, row: int, title: str, key: str, start: float, end: float, step: float) -> int:
        self.label(parent, row, title)
        ttk.Scale(parent, variable=self.vars[key], from_=start, to=end).grid(row=row, column=1, sticky="ew", padx=(15, 0), pady=4)
        return row + 1

    def form_check(self, parent: tk.Widget, row: int, title: str, key: str) -> int:
        self.label(parent, row, title)
        ttk.Checkbutton(parent, variable=self.vars[key]).grid(row=row, column=1, sticky="w", padx=(15, 0), pady=4)
        return row + 1

    def form_hotkey(self, parent: tk.Widget, row: int, title: str, key: str) -> int:
        self.label(parent, row, title)
        box = tk.Frame(parent, bg="#17202b")
        box.grid(row=row, column=1, sticky="ew", padx=(15, 0), pady=4)
        value = tk.StringVar(value=" + ".join(self.config[key]))
        self.vars[key] = value
        tk.Label(box, textvariable=value, fg=TEXT, bg="#273445", padx=8, pady=3).pack(side="left")
        ttk.Button(box, text="Записати", command=lambda name=key: self.start_recording(name)).pack(side="right")
        return row + 1

    def start_recording(self, key: str) -> None:
        self.record_target = key
        self.record_keys.clear()
        self.vars[key].set("Натисніть комбінацію…")

    def finish_recording(self, key: str, keys: list[str]) -> None:
        conflicts = [name for name in ("trigger_keys", "hold_keys") if name != key and set(self.config[name]) == set(keys)]
        if conflicts:
            self.vars[key].set("Конфлікт — виберіть іншу")
            return
        self.config[key] = keys
        self.vars[key].set(" + ".join(keys))

    def close_settings(self, save: bool) -> None:
        if save:
            for key in ("provider", "openai_api_key", "openai_model", "ollama_url", "ollama_model", "text_position"):
                self.config[key] = self.vars[key].get()
            self.config["trigger_repeats"] = max(1, int(self.vars["trigger_repeats"].get()))
            self.config["trigger_reset_ms"] = max(250, int(self.vars["trigger_reset_ms"].get()))
            self.config["opacity"] = round(float(self.vars["opacity"].get()), 2)
            self.config["hold_to_show"] = bool(self.vars["hold_to_show"].get())
            self.config["point_size"] = int(float(self.vars["point_size"].get()))
            save_config(self.config)
        if self.settings_frame:
            self.settings_frame.destroy()
        self.settings_frame = None
        self.settings_open = False
        self.apply_overlay_opacity()
        self.make_passive()

    def run(self) -> None:
        try:
            self.root.mainloop()
        finally:
            self.listener.stop()


if __name__ == "__main__":
    if os.name != "nt":
        raise SystemExit("Quiet Help supports Windows only")
    if len(sys.argv) > 1 and sys.argv[1] == "--save-config-env":
        try:
            encoded = os.environ.pop("ANOBROUSER_QUIET_HELP_UPDATE", "")
            apply_config_update(decode_config_update(encoded))
        except Exception:
            raise SystemExit(2)
        raise SystemExit(0)
    if len(sys.argv) > 2 and sys.argv[1] == "--save-config":
        try:
            apply_config_update(decode_config_update(sys.argv[2]))
        except Exception:
            raise SystemExit(2)
        raise SystemExit(0)
    mutex = ctypes.windll.kernel32.CreateMutexW(None, False, "Local\\AnobrouserQuietHelp")
    if not mutex or ctypes.windll.kernel32.GetLastError() == ERROR_ALREADY_EXISTS:
        raise SystemExit(0)
    if len(sys.argv) > 1 and sys.argv[1].isdigit():
        parent_handle = ctypes.windll.kernel32.OpenProcess(SYNCHRONIZE, False, int(sys.argv[1]))
        if parent_handle:
            threading.Thread(
                target=lambda: (ctypes.windll.kernel32.WaitForSingleObject(parent_handle, INFINITE), os._exit(0)),
                daemon=True,
            ).start()
    QuietHelp().run()
