# Gemini Auto-Send for Chrome

A dependency-free Chromium MV3 extension based on the existing ChatGPT Auto-Send design. It uses Gemini's normal composer or Developer Mode with a named MCP connector.

## Install

1. Copy the example configuration: `cp config.example.json config.json`. Edit `config.json` for your Google account and connector names.
2. Open `chrome://extensions` (or the equivalent in another Chromium browser, such as `dia://extensions`). Enable Developer mode and click Load unpacked.
3. Select this directory. The extension's setup page opens automatically. It can also be reopened from Details > Extension options.
4. Open the browser's site search settings (`chrome://settings/searchEngines`, or the Dia equivalent), and add each desired shortcut using the private URL from setup.

The included example preserves the original configuration:

| Shortcut | Mode |
| --- | --- |
| g | Gemini, 4 Neon / Medium |
| gc | Clodex, 4 Neon / High |
| gg | Goldengoose (preserve model) |
| ga | Agentbox (preserve model) |
| go | Origo (preserve model) |

Type a shortcut, Space/Tab, your prompt, Enter. Connector shortcuts transfer the approved query through extension session storage to a clean Developer Mode URL, without shortcut parameters. If Gemini restores a previously selected connector, the extension exits and reopens Developer Mode once, then requires a fresh selection in the app picker. It sets any requested model before filling the original prompt; no app mentions are inserted. Normal chat keeps immediate autofill. The sidebar remains open.

## Configuration

All settings live in `config.json`, a local, Git-ignored text file in the unpacked extension directory. No source edits or build step are needed. The checked-in `config.example.json` is the starting template. The per-profile authorization token remains in browser extension storage, not in the file.

```json
{
  "accountIndex": 1,
  "normal": {
    "shortcut": "g",
    "model": {
      "name": "Neon",
      "label": "Deeper analysis",
      "subtitle": "4 Neon",
      "effort": "Medium",
      "effortSubtitle": "Balanced depth"
    }
  },
  "connectors": {
    "work": {
      "name": "My Work App",
      "model": null
    }
  }
}
```

- `accountIndex`: Google account slot in the Gemini URL (0 = first account, 1 = second).
- `normal.shortcut`: normal Gemini site-search keyword.
- `connectors`: maps site-search keywords to exact Gemini Developer Mode app names and model policies. Use an empty object for no connectors. Keywords must be unique (case-insensitive) and use 1–32 ASCII letters, digits, underscores or hyphens. Multiple keywords may target the same exact app name with different model policies.
- `model`: `null` preserves the current model and reasoning, or specify a policy. `name` is the model name displayed in the collapsed selector; `label` and `subtitle` are the visible model menu row texts. `effort` is Low, Medium, High, or `null` (choose only the model); `effortSubtitle` is the visible reasoning row subtitle, or an empty string if absent or effort is null. These labels must match the Gemini UI; changing them does not unlock unavailable models. If selection cannot be confirmed, the extension stops instead of sending.

After editing the file, reload the unpacked extension from `chrome://extensions` or `dia://extensions`. Open Extension options to see the generated URLs. Update the browser site-search entries if you change the account index or a shortcut keyword; model and connector display-name changes with unchanged keywords do not require new URLs. Existing installations upgrading from 0.3.x should copy the example to config.json before reloading. The original example keeps every old shortcut URL and model preference unchanged, including the stored token. Do not uninstall/reinstall the extension, which may reset the token.

Missing or invalid configuration disables new approvals and displays a setup error. No config file should contain credentials or endpoint URLs.

## Safety

The setup generates a 128-bit random per-profile token. The worker checks the token, exact route, connector allowlist, and genuine browser omnibox transition, excluding redirects. A single-use approval is tied to the exact document and expires after 30 seconds. Connector handoffs are bound to the same tab, the next top-level document, the exact clean URL and a 10-second expiry. A reset requires a document-bound single-use ticket and the tab to have actually exited to the normal app. The content script cannot read the stored token directly. **Never share setup URLs or use these shortcuts for passwords, credentials, or other sensitive prompts.** Both the token and prompt appear in the initial URL, which is visible to the destination site and may be recorded in browser history. The extension has no permissions for other sites and no external telemetry.

The script never overwrites a different draft, sends with an unconfirmed connector, retries a send, or auto-approves tool execution. If Gemini changes its DOM, the extension fails closed, leaves an already-filled draft intact, displays the failing stage in a dismissible notice and logs a warning in the browser console. Restored connector state is never accepted as fresh attachment.

## Verification

`node --test tests/*.test.cjs` checks navigation authorization, replay protection, configurable account/connector/model policies, connector selection and fail-closed behavior using simulated DOM fixtures. The user confirmed regular Gemini auto-send works in signed-in Dia on v0.3.2. Headed browser tests reproduced attachment on clean Developer Mode entry with fresh app selection and synthetic clicks, but not with a restored selection, even after reselecting the same app. The new extension handoff still needs end-to-end verification.
