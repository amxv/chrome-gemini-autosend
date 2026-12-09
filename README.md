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

Type a shortcut, Space/Tab, your prompt, Enter. The extension opens account slot 1 (`/u/1/`), selects the exact app in Developer Mode when requested, waits for the header to confirm the selection, applies any requested model settings, then fills the composer and clicks Send once. Clodex additionally types @Clodex and selects the app mention from autocomplete if offered; otherwise it tests the literal @Clodex prefix. It appends the query without replacing the mention chip. The previous schema-panel waiting experiment was removed because it did not fix attachment. Normal chat keeps immediate autofill. For normal Gemini and Clodex, the extension selects Deeper analysis (4 Neon) with Medium and High reasoning respectively, checks the model and effort in the menu or collapsed composer, and avoids reopening the menu after an effort selection closes it. When the collapsed button only displays Neon, the automatic close following the exact effort-row click is treated as acknowledgement; an explicit contradictory effort or an unchecked row in a still-open menu prevents sending. Other shortcuts preserve the current model and reasoning. The sidebar remains open. Regular Gemini does not select an app.

## Safety

The setup generates a 128-bit random per-profile token. The worker checks the token, exact route, connector allowlist, and genuine browser omnibox transition, excluding redirects. A single-use approval is tied to the exact document and expires after 30 seconds. The content script cannot read the stored token directly. Never share the setup URLs. URLs are visible to the destination site and may be recorded in browser history. The extension has no permissions for other sites and no external telemetry.

The script never overwrites a different draft, sends with an unconfirmed connector, retries a send, or auto-approves tool execution. If Gemini changes its DOM, the extension fails closed, leaves an already-filled draft intact, displays the failing stage in a dismissible notice and logs a warning in the browser console. It does not switch to another app if a different connector is already selected and no app picker is shown.

## Verification

`node --test tests/*.test.cjs` checks navigation authorization, replay protection, connector selection and fail-closed behavior using simulated DOM fixtures. The user confirmed regular Gemini auto-send works in signed-in Dia on v0.3.2. The single-open optimization and connector shortcuts still require live verification. The DOM selectors are inferred from the provided screenshots and common Gemini composer selectors.
