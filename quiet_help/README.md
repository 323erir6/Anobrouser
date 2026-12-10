# Anobrouser Quiet Help

Windows-only Python sidecar for the Anobrouser “quiet help” overlay.

- `Right Alt` three times starts screen analysis.
- Hold `F8` to show the result; release it to hide the result.
- Every option is available in the regular Anobrouser Settings page under `Quiet Help`.
- Optional Debug mode shows a clickable `Ask` panel at the bottom-right with the latest answer or error.
- API keys are supported for OpenAI, Google Gemini, Anthropic Claude, and custom OpenAI-compatible Chat Completions endpoints.
- OpenRouter, Groq, Mistral, and similar services can be configured through `Other compatible API` when the selected model supports images.
- Provider keys are stored separately, so switching providers does not overwrite another provider's key.
- Ollama defaults to the local API at `http://127.0.0.1:11434`.
- Hint opacity is controlled by a 1–100% slider and applies to both the background and text.

The overlay is click-through and no-activate while operating. Windows display-affinity exclusion is optional and disabled by default because it can make screenshots black on some computers. A physically mirrored projector receives the same pixels as the laptop display and cannot be selectively filtered by an application; use an extended display rather than Duplicate mode when projector privacy is required.

Configuration is stored in `Data/quiet-help.json`. Request diagnostics without prompts, screenshots, or API keys are written to `Data/quiet-help.log`.
The OpenAI key is never returned to the settings renderer and is stored with Windows DPAPI encryption.
