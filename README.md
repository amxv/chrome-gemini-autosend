# Gemini Auto-Send for Dia

A dependency-free Chromium MV3 extension based on the existing ChatGPT Auto-Send design. It uses Gemini's normal composer or Developer Mode with a named MCP connector.

## Install

1. Open `dia://extensions` (or `chrome://extensions`). Enable Developer mode and click Load unpacked.
2. Select this directory. The extension's setup page opens automatically. It can also be reopened from Details > Extension options.
3. Open the browser's site search settings (`chrome://settings/searchEngines`, or the Dia equivalent), and add each desired shortcut using the private URL from setup.

| Shortcut | Mode |
| --- | --- |
| g | Gemini, 4 Neon / Medium |
| gc | Clodex, 4 Neon / High |
| gg | Goldengoose |
| ga | Agentbox |
| go | Origo |

Type a shortcut, Space/Tab, your prompt, Enter. The extension opens account slot 1 (`/u/1/`). Connector shortcuts transfer the approved query through extension session storage to a clean Developer Mode URL, without shortcut parameters. If Gemini restores a previously selected connector, the extension exits and reopens Developer Mode once, then requires a fresh selection in the app picker. It sets the model before filling the original prompt; no app mentions are inserted. Normal chat keeps immediate autofill. For normal Gemini and Clodex, the extension selects Deeper analysis (4 Neon) with Medium and High reasoning respectively and avoids reopening the model menu after effort selection. Other shortcuts preserve the current model and reasoning. The sidebar remains open.

## Safety

The setup generates a 128-bit random per-profile token. The worker checks the token, exact route, connector allowlist, and genuine browser omnibox transition, excluding redirects. A single-use approval is tied to the exact document and expires after 30 seconds. Connector handoffs are bound to the same tab, the next top-level document, the exact clean URL and a 10-second expiry. A reset requires a document-bound single-use ticket and the tab to have actually exited to the normal app. The content script cannot read the stored token directly. Never share the setup URLs. URLs are visible to the destination site and may be recorded in browser history. The extension has no permissions for other sites and no external telemetry.

The script never overwrites a different draft, sends with an unconfirmed connector, retries a send, or auto-approves tool execution. If Gemini changes its DOM, the extension fails closed, leaves an already-filled draft intact, displays the failing stage in a dismissible notice and logs a warning in the browser console. Restored connector state is never accepted as fresh attachment.

## Verification

`node --test tests/*.test.cjs` checks navigation authorization, replay protection, connector selection and fail-closed behavior using simulated DOM fixtures. The user confirmed regular Gemini auto-send works in signed-in Dia on v0.3.2. Headed browser tests reproduced attachment on clean Developer Mode entry with fresh app selection and synthetic clicks, but not with a restored selection, even after reselecting the same app. The new extension handoff still needs end-to-end verification.
