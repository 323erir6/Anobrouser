Anobrouser for Windows x64

Extract the entire archive into a folder where you can create files. Open Anobrouser.exe.
The runtime is included. The app needs no installation, administrator rights, or separate Node.js.
The app creates a Data folder next to the executable for its local settings and runtime data.
Keep that folder private if you share the app. To reset the local data, close the app first.

Quiet Help
- Press Right Alt three times to analyze the screen.
- Hold F8 to see the hint; release F8 to hide it.
- Open the regular Anobrouser Settings page and choose Quiet Help to configure every option.
- Optional Debug mode adds an Ask button at the bottom-right and shows the latest AI answer or error there.
- The result hotkey toggles the answer overlay on and off; Windows AltGr shortcuts are normalized to the recorded right-Alt key.
- A separate setting can change the result hotkey from toggle mode to show-only-while-held mode.
- Hint opacity is controlled by a 1–100% slider and applies to both the background and its text; the Debug panel can be dragged by its header or answer area.
- On Windows 10 2004 and newer, capture exclusion omits hint windows while leaving the shared screen visible. Older Windows builds skip capture affinity to prevent a black screen.
- Quiet Help includes an editable system prompt; its technical JSON response protocol remains fixed so visual hints keep working.
- Each time Settings is opened, Quiet Help stays hidden until the Ocean theme tile is clicked seven consecutive times.
- AI captures are cropped to the visible Anobrouser window instead of the whole desktop; temporary network failures are retried and request results are recorded without secrets in Data\quiet-help.log.
- quiet_help_test_suite.html contains twelve offline open, multiple-choice, and matching tasks with revealable expected answers.
- Quiet Help supports up to twelve independently configured API profiles with encrypted keys, enable switches, numeric priorities, and automatic fallback when a key, quota, model, or service fails.
- API keys are supported for OpenAI, Google Gemini, Anthropic Claude, and OpenAI-compatible services such as OpenRouter, Groq, or Mistral. Ollama can use a local server without a key.
- The overlay is click-through. Hiding it from screen-capture APIs is optional and disabled by default because that Windows feature can cause black screenshots on some computers.
- Windows Duplicate display mode sends identical pixels to a projector and cannot be filtered by an app. Use Extend mode when projector privacy is required.
