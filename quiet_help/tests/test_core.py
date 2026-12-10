import base64
import json
import queue
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
import main  # noqa: E402


def test_extract_modes():
    choice = main.extract_json('{"type":"choice","point":{"x":0.25,"y":0.75}}')
    assert choice["point"]["x"] == 0.25
    matching = main.extract_json('```json\n{"type":"matching","pairs":[{"left":"a","right":"2"}]}\n```')
    assert matching["pairs"][0]["right"] == "2"
    opened = main.extract_json('{"type":"open","answer":"42"}')
    assert opened["answer"] == "42"


def test_plain_text_is_used_after_retry():
    try:
        main.extract_json("The answer is 42")
    except ValueError:
        pass
    else:
        raise AssertionError("Plain text bypassed the structured-response retry")
    fallback = main.extract_json("The answer is 42", allow_plain_text=True)
    assert fallback == {"type": "open", "answer": "The answer is 42"}


def test_transient_provider_failures_are_retried():
    calls = 0
    original_provider = main.ask_compatible
    original_sleep = main.time.sleep
    try:
        def fake_provider(image, config, retry=False):
            nonlocal calls
            calls += 1
            if calls < 3:
                raise main.TransientServiceError("temporary")
            return {"type": "open", "answer": "ok"}

        main.ask_compatible = fake_provider
        main.time.sleep = lambda _seconds: None
        result = main.analyze(b"png", {**main.DEFAULTS, "provider": "compatible"})
    finally:
        main.ask_compatible = original_provider
        main.time.sleep = original_sleep
    assert calls == 3
    assert result["type"] == "open"
    assert result["answer"] == "ok"


def test_api_profile_priority_and_fallback():
    calls = []
    original_provider = main.ask_compatible
    try:
        def fake_provider(image, config, retry=False):
            calls.append(config["compatible_model"])
            if config["compatible_model"] == "first-model":
                raise RuntimeError("limit reached")
            return {"type": "open", "answer": "fallback worked"}

        main.ask_compatible = fake_provider
        first = {**main.legacy_profile(main.DEFAULTS), "id": "first", "name": "First", "priority": 1,
                 "provider": "compatible", "compatible_model": "first-model", "api_key": "one"}
        second = {**main.legacy_profile(main.DEFAULTS), "id": "second", "name": "Second", "priority": 2,
                  "provider": "compatible", "compatible_model": "second-model", "api_key": "two"}
        result = main.analyze(b"png", {**main.DEFAULTS, "api_profiles": [second, first]})
    finally:
        main.ask_compatible = original_provider
    assert calls == ["first-model", "second-model"]
    assert result["answer"] == "fallback worked"
    assert result["_profile_name"] == "Second"
    assert result["_fallback_count"] == 1


def test_altgr_trigger_and_toggle_hotkey_events():
    assert main.key_name(main.keyboard.Key.alt_gr) == "alt_r"
    helper = object.__new__(main.QuietHelp)
    helper.events = queue.Queue()
    helper.held = set()
    helper.record_target = None
    helper.record_keys = set()
    helper.chord_latched = False
    helper.show_chord_active = False
    helper.trigger_times = []
    helper.config = {
        "trigger_keys": ["ctrl_l", "alt_r"], "trigger_repeats": 1,
        "trigger_reset_ms": 850, "hold_keys": ["\\"], "hold_to_show": False,
    }
    helper.on_press(main.keyboard.Key.ctrl_l)
    helper.on_press(main.keyboard.Key.alt_gr)
    assert helper.events.get_nowait()[0] == "analyze"
    helper.on_release(main.keyboard.Key.alt_gr)
    helper.on_release(main.keyboard.Key.ctrl_l)
    helper.on_press(main.keyboard.KeyCode.from_char("\\"))
    assert helper.events.get_nowait()[0] == "toggle"
    helper.on_release(main.keyboard.KeyCode.from_char("\\"))
    assert helper.events.empty()
    helper.config["hold_to_show"] = True
    helper.on_press(main.keyboard.KeyCode.from_char("\\"))
    assert helper.events.get_nowait()[0] == "show"
    helper.on_release(main.keyboard.KeyCode.from_char("\\"))
    assert helper.events.get_nowait()[0] == "hide"


def test_secret_round_trip():
    encrypted = main.protect_secret("test-secret")
    assert encrypted.startswith("dpapi:")
    assert "test-secret" not in encrypted
    assert main.unprotect_secret(encrypted) == "test-secret"


def test_openai_request_shape():
    seen = {}
    original = main.post_json
    try:
        def fake(url, payload, headers, timeout):
            seen.update(url=url, payload=payload, headers=headers, timeout=timeout)
            return {"output_text": '{"type":"open","answer":"ok"}'}

        main.post_json = fake
        result = main.ask_openai(b"png", {**main.DEFAULTS, "openai_api_key": "test"})
    finally:
        main.post_json = original
    assert result["answer"] == "ok"
    assert seen["url"].endswith("/responses")
    assert seen["headers"]["Authorization"] == "Bearer test"
    assert seen["payload"]["input"][0] == {
        "role": "system", "content": [{"type": "input_text", "text": main.DEFAULT_SYSTEM_PROMPT}],
    }
    image = seen["payload"]["input"][1]["content"][1]["image_url"]
    assert base64.b64decode(image.split(",", 1)[1]) == b"png"


def test_ollama_request_shape():
    seen = {}
    original = main.post_json
    try:
        def fake(url, payload, headers, timeout):
            seen.update(url=url, payload=payload)
            return {"message": {"content": json.dumps({"type": "matching", "pairs": []})}}

        main.post_json = fake
        result = main.ask_ollama(b"png", dict(main.DEFAULTS))
    finally:
        main.post_json = original
    assert result["type"] == "matching"
    assert seen["url"].endswith("/api/chat")
    assert seen["payload"]["stream"] is False
    assert seen["payload"]["format"] == "json"
    assert seen["payload"]["messages"][0] == {"role": "system", "content": main.DEFAULT_SYSTEM_PROMPT}
    assert base64.b64decode(seen["payload"]["messages"][1]["images"][0]) == b"png"


def test_gemini_request_shape():
    seen = {}
    original = main.post_json
    try:
        def fake(url, payload, headers, timeout):
            seen.update(url=url, payload=payload, headers=headers)
            return {"candidates": [{"content": {"parts": [{"text": '{"type":"open","answer":"ok"}'}]}}]}

        main.post_json = fake
        result = main.ask_gemini(b"png", {**main.DEFAULTS, "gemini_api_key": "gemini-test"})
    finally:
        main.post_json = original
    assert result["answer"] == "ok"
    assert seen["url"].endswith(":generateContent")
    assert seen["headers"]["x-goog-api-key"] == "gemini-test"
    assert seen["payload"]["systemInstruction"]["parts"][0]["text"] == main.DEFAULT_SYSTEM_PROMPT
    assert base64.b64decode(seen["payload"]["contents"][0]["parts"][0]["inline_data"]["data"]) == b"png"


def test_anthropic_request_shape():
    seen = {}
    original = main.post_json
    try:
        def fake(url, payload, headers, timeout):
            seen.update(url=url, payload=payload, headers=headers)
            return {"content": [{"type": "text", "text": '{"type":"open","answer":"ok"}'}]}

        main.post_json = fake
        result = main.ask_anthropic(b"png", {**main.DEFAULTS, "anthropic_api_key": "claude-test"})
    finally:
        main.post_json = original
    assert result["answer"] == "ok"
    assert seen["url"].endswith("/v1/messages")
    assert seen["headers"]["x-api-key"] == "claude-test"
    assert seen["payload"]["system"] == main.DEFAULT_SYSTEM_PROMPT
    source = seen["payload"]["messages"][0]["content"][0]["source"]
    assert base64.b64decode(source["data"]) == b"png"


def test_compatible_request_shape():
    seen = {}
    original = main.post_json
    try:
        def fake(url, payload, headers, timeout):
            seen.update(url=url, payload=payload, headers=headers)
            return {"choices": [{"message": {"content": '{"type":"open","answer":"ok"}'}}]}

        main.post_json = fake
        result = main.ask_compatible(b"png", {**main.DEFAULTS, "compatible_api_key": "other-test"})
    finally:
        main.post_json = original
    assert result["answer"] == "ok"
    assert seen["headers"]["Authorization"] == "Bearer other-test"
    assert seen["payload"]["messages"][0] == {"role": "system", "content": main.DEFAULT_SYSTEM_PROMPT}
    image_url = seen["payload"]["messages"][1]["content"][1]["image_url"]["url"]
    assert base64.b64decode(image_url.split(",", 1)[1]) == b"png"


def test_settings_page_update_preserves_secret():
    original_data = main.DATA_DIR
    original_file = main.CONFIG_FILE
    try:
        with tempfile.TemporaryDirectory() as folder:
            main.DATA_DIR = Path(folder)
            main.CONFIG_FILE = main.DATA_DIR / "quiet-help.json"
            main.save_config({**main.DEFAULTS, "openai_api_key": "preserved", "gemini_api_key": "gemini-secret"})
            result = main.apply_config_update({
                "provider": "ollama", "trigger_keys": ["f6"], "hold_keys": ["f7"],
                "opacity": 0.55, "text_width": 500, "timeout_seconds": 30,
                "exclude_from_capture": True, "hold_to_show": True, "debug_mode": True,
                "system_prompt": "Answer in Ukrainian and use one short sentence.",
            })
            assert result["openai_api_key"] == "preserved"
            assert result["gemini_api_key"] == "gemini-secret"
            assert result["exclude_from_capture"] is True
            assert result["hold_to_show"] is True
            assert result["debug_mode"] is True
            assert result["system_prompt"] == "Answer in Ukrainian and use one short sentence."
            assert main.load_config()["provider"] == "ollama"
            raw = main.CONFIG_FILE.read_text(encoding="utf-8")
            assert "preserved" not in raw
            assert "gemini-secret" not in raw
            assert "settings_keys" not in raw
            main.apply_config_update({
                "provider": "gemini", "api_key_provider": "gemini", "api_key": "replacement-key",
            })
            updated = main.load_config()
            assert updated["gemini_api_key"] == "replacement-key"
            assert updated["openai_api_key"] == "preserved"
            main.apply_config_update({
                "provider": "gemini", "api_key_provider": "gemini", "clear_api_key": True,
            })
            assert "gemini_api_key" not in main.load_config()
    finally:
        main.DATA_DIR = original_data
        main.CONFIG_FILE = original_file


def test_settings_page_rejects_hotkey_conflict():
    try:
        main.apply_config_update({"trigger_keys": ["f8"], "hold_keys": ["f8"]})
    except ValueError:
        pass
    else:
        raise AssertionError("Hotkey conflict was accepted")


def test_multiple_profile_keys_are_encrypted_and_preserved():
    original_data = main.DATA_DIR
    original_file = main.CONFIG_FILE
    try:
        with tempfile.TemporaryDirectory() as folder:
            main.DATA_DIR = Path(folder)
            main.CONFIG_FILE = main.DATA_DIR / "quiet-help.json"
            main.save_config({
                **main.DEFAULTS, "provider": "compatible", "compatible_api_key": "first-secret",
            })
            current = main.load_config()
            first = {key: value for key, value in current["api_profiles"][0].items() if key != "api_key"}
            second = {
                **first, "id": "backup", "name": "Backup", "priority": 2,
                "api_key": "second-secret",
            }
            main.apply_config_update({"api_profiles": [first, second]})
            raw = main.CONFIG_FILE.read_text(encoding="utf-8")
            assert "first-secret" not in raw
            assert "second-secret" not in raw
            loaded = main.load_config()["api_profiles"]
            assert loaded[0]["api_key"] == "first-secret"
            assert loaded[1]["api_key"] == "second-secret"
    finally:
        main.DATA_DIR = original_data
        main.CONFIG_FILE = original_file


def test_capture_exclusion_is_off_by_default():
    assert main.DEFAULTS["exclude_from_capture"] is False
    assert main.QuietHelp.capture_exclusion_supported(17763) is False
    assert main.QuietHelp.capture_exclusion_supported(19041) is True


def test_toggle_display_mode_is_default():
    assert main.DEFAULTS["hold_to_show"] is False


def test_opacity_accepts_one_percent_and_rejects_zero():
    try:
        original_data = main.DATA_DIR
        original_file = main.CONFIG_FILE
        with tempfile.TemporaryDirectory() as folder:
            main.DATA_DIR = Path(folder)
            main.CONFIG_FILE = main.DATA_DIR / "quiet-help.json"
            assert main.apply_config_update({"opacity": 0.01})["opacity"] == 0.01
            try:
                main.apply_config_update({"opacity": 0})
            except ValueError:
                pass
            else:
                raise AssertionError("Zero opacity was accepted")
    finally:
        main.DATA_DIR = original_data
        main.CONFIG_FILE = original_file


def test_debug_mode_is_off_by_default_and_formats_results():
    assert main.DEFAULTS["debug_mode"] is False
    assert "42" in main.QuietHelp.debug_result_text({"type": "open", "answer": "42"})
    assert "Помилка" in main.QuietHelp.debug_result_text({"type": "error", "message": "bad"})
    assert "a — 1" in main.QuietHelp.debug_result_text({
        "type": "matching", "pairs": [{"left": "a", "right": "1"}],
    })


if __name__ == "__main__":
    test_extract_modes()
    test_plain_text_is_used_after_retry()
    test_transient_provider_failures_are_retried()
    test_api_profile_priority_and_fallback()
    test_altgr_trigger_and_toggle_hotkey_events()
    test_secret_round_trip()
    test_openai_request_shape()
    test_ollama_request_shape()
    test_gemini_request_shape()
    test_anthropic_request_shape()
    test_compatible_request_shape()
    test_settings_page_update_preserves_secret()
    test_settings_page_rejects_hotkey_conflict()
    test_multiple_profile_keys_are_encrypted_and_preserved()
    test_capture_exclusion_is_off_by_default()
    test_toggle_display_mode_is_default()
    test_opacity_accepts_one_percent_and_rejects_zero()
    test_debug_mode_is_off_by_default_and_formats_results()
    print("quiet-help core tests passed")
