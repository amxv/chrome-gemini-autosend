# Gemini Auto-Send for Chrome

Send prompts to Gemini directly from your browser's address bar. Type a shortcut, press Space or Tab, enter your prompt, and hit Enter. The extension opens Gemini, selects your preferred model or MCP connector, and sends the prompt automatically.

Works with Chrome and other Chromium browsers, including Dia. No dependencies, API keys, or build step.

## Quick start

```sh
git clone https://github.com/amxv/chrome-gemini-autosend.git
cd chrome-gemini-autosend
cp config.example.json config.json
```

1. Edit `config.json` to match your Google account and any MCP connectors you use.
2. Open `chrome://extensions`, enable **Developer mode**, and click **Load unpacked**. Select the cloned folder.
3. Copy the private shortcut URLs from the extension's setup page.
4. Open `chrome://settings/searchEngines`. Under **Site search**, add each shortcut with its corresponding URL.

You're ready to go. The example configuration includes:

| Shortcut | Opens | Model |
| --- | --- | --- |
| `g` | Gemini | Neon / Medium |
| `gc` | Gemini with Clodex | Neon / High |

Try typing `g`, pressing Space, then entering `Explain how Git worktrees work` and pressing Enter.

## Configuration

Edit `config.json` to customize your shortcuts. This file is ignored by Git, so your settings stay local.

| Setting | Purpose |
| --- | --- |
| `accountIndex` | Google account slot: `0` is the first account, `1` is the second. |
| `normal.shortcut` | Keyword for regular Gemini chat. |
| `normal.model` | Default model and reasoning level. |
| `connectors` | Shortcut-to-MCP-connector mappings, with optional model settings. |

### Add an MCP connector

Add an entry inside the `connectors` object:

```json
"work": {
  "name": "My Work App",
  "model": null
}
```

Use the exact app name shown in Gemini Developer Mode. Set `model` to `null` to keep the current model and reasoning, or use a policy like the one below. Use `{}` for `connectors` if you do not use MCP. Shortcuts must be unique (case-insensitive), 1–32 characters, and contain only letters, digits, underscores or hyphens.

### Choose a model

```json
{
  "name": "Neon",
  "label": "Deeper analysis",
  "subtitle": "4 Neon",
  "effort": "Medium",
  "effortSubtitle": "Balanced depth"
}
```

`name` is the model selector's displayed name. `label` and `subtitle` identify its menu row. Set `effort` to `Low`, `Medium`, `High`, or `null` for model selection only. Match the visible reasoning subtitle in `effortSubtitle`, or use `""` when absent or effort is `null`. Use `model: null` to leave both unchanged.

After editing, reload the extension at `chrome://extensions`. If you change the account slot or shortcut keywords, update the browser's site-search URLs using **Extension options**. Model changes do not require new URLs.

## Privacy and safety

- Only authorized address-bar navigations can trigger auto-send.
- Access is limited to Gemini; there is no external telemetry.
- The extension checks connector and model selection, avoids overwriting unrelated drafts, and never auto-approves MCP tool calls.
- A random per-profile token protects shortcut URLs. **Keep these URLs private and avoid sensitive prompts:** both the prompt and token appear in the URL and may be recorded in browser history or seen by Gemini.

## Updates

Run `git pull` in the extension folder, then reload the extension. Keep your existing `config.json` and do not uninstall the extension, as that may reset your token. Upgrading from v0.3.x? Create `config.json` from the example first, if you do not already have one.

## Development

```sh
node --test tests/*.test.cjs
```

Tests cover navigation authorization, replay protection, model and connector selection, and failure handling using simulated browser fixtures. Gemini's UI can change; the latest Developer Mode handoff has not yet been verified end-to-end in a live browser.

## License

[Apache 2.0](LICENSE)
