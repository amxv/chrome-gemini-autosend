(() => {
  "use strict";
  const initial = new URL(location.href);
  const accountMatch = initial.pathname.match(/^\/u\/(0|[1-9]\d*)\/(app|devmode)$/);
  if (!accountMatch) return;
  const accountIndex = Number(accountMatch[1]);
  const appPath = "/u/" + accountIndex + "/app";
  const devPath = "/u/" + accountIndex + "/devmode";
  const cleanDevEntry = initial.pathname === devPath && !initial.search && !initial.hash;
  // The worker handles dirty developer shortcuts and navigates to a clean page.
  // Manual clean entries request approval but remain untouched without a grant.
  if (!cleanDevEntry && (initial.pathname !== appPath ||
      !/^[0-9a-f]{32}$/.test(initial.searchParams.get("autosend") || ""))) return;
  if (window.__geminiAutosendStarted) return;
  window.__geminiAutosendStarted = true;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const CONTROL = 'button, [role="button"], [role="option"], [role="menuitem"], [role="combobox"], [tabindex="0"]';
  let apps = new Set();
  let modelPolicy = null;
  const escapeRegex = value => value.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
  const normalize = text => (text || "").replace(/\s+/g, " ").trim();
  const text = el => normalize(el?.innerText || el?.textContent);
  const rendered = el => !!el && el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility !== "hidden" && getComputedStyle(el).display !== "none";
  const visible = el => rendered(el) && !el.closest('[aria-hidden="true"], [inert]');
  const enabled = el => visible(el) && !el.disabled && el.getAttribute("aria-disabled") !== "true";
  const exact = (root, selector, label) => [...root.querySelectorAll(selector)].filter(el =>
    visible(el) && (text(el) === label || normalize(el.getAttribute("aria-label")) === label));
  function appName(el) {
    const label = normalize(el.getAttribute("aria-label"));
    if (apps.has(label)) return label;
    const named = label.match(/^Change app: (.+?)(?:, active)?$/i);
    if (named) return [...apps].find(name => name.toLowerCase() === named[1].toLowerCase()) || named[1];
    if (apps.has(text(el))) return text(el);
    const names = [...new Set([...el.querySelectorAll("span,div,p")].filter(visible).map(text).filter(name => apps.has(name)))];
    return names.length === 1 ? names[0] : null;
  }
  const unique = items => items.length === 1 ? items[0] : null;
  function picker() {
    // Prefer the actual dialog, but handle Angular Material's overlay wrapper.
    const dialogs = [...document.querySelectorAll('[role="dialog"], dialog, mat-dialog-container, .cdk-overlay-pane')]
      .filter(el => visible(el) && exact(el, 'h1,h2,h3,[role="heading"],div,span', "Choose an app").length);
    // Nested dialog containers are common: keep only the innermost.
    return unique(dialogs.filter(el => !dialogs.some(other => other !== el && el.contains(other))));
  }
  function pickerOption(root, name) {
    const controls = [...root.querySelectorAll(CONTROL)].filter(el => enabled(el) && appName(el) === name);
    if (controls.length) return unique(controls.filter(el => !controls.some(other => other !== el && el.contains(other))));
    // Some app rows are custom Angular elements with a click handler on a
    // parent rather than a semantic button. Restrict fallback to the dialog.
    const labels = exact(root, 'span,div,p', name).filter(el => ![...el.children].some(child => text(child) === name));
    const label = unique(labels);
    if (!label) return null;
    for (let el = label.parentElement; el && el !== root; el = el.parentElement) {
      if (getComputedStyle(el).cursor === "pointer" && enabled(el)) return el;
    }
    return null;
  }
  function selectedApp() {
    if (picker()) return null;
    // The Dev Mode header has its selected connector next to the title.
    // Never treat a matching word elsewhere (chat transcript, picker, etc.) as selection.
    const titles = exact(document, 'h1,h2,h3,[role="heading"],div,span', "Developer Mode")
      .filter(el => ![...el.children].some(child => text(child) === "Developer Mode"));
    for (const title of titles) {
      if (title.getBoundingClientRect().top > 250) continue;
      for (let parent = title.parentElement, depth = 0; parent && depth < 5; parent = parent.parentElement, depth++) {
        const controls = [...parent.querySelectorAll(CONTROL)].filter(el => visible(el) && appName(el));
        const names = [...new Set(controls.map(appName))];
        if (names.length === 1 && controls.every(el => Math.abs(el.getBoundingClientRect().top - title.getBoundingClientRect().top) < 100)) return names[0];
        if (names.length > 1) break;
      }
    }
    return null;
  }
  function composer() {
    const selectors = ['rich-textarea .ql-editor[contenteditable="true"]', 'rich-textarea [contenteditable="true"]', '.ql-editor[contenteditable="true"][role="textbox"]', '[contenteditable="true"][aria-label="Enter a prompt here"]', 'textarea[aria-label="Enter a prompt here"]', '.ql-editor[contenteditable="true"]', '[contenteditable="true"][aria-label="Ask Gemini"]', '[contenteditable="true"][data-placeholder="Ask Gemini"]', 'textarea[placeholder="Ask Gemini"]', '[contenteditable="true"][aria-label="Enter a prompt for Gemini"]', '[contenteditable="true"][role="textbox"]'];
    for (const selector of selectors) {
      const found = [...document.querySelectorAll(selector)].filter(visible);
      if (found.length) return unique(found);
    }
    return null;
  }
  const promptText = el => (typeof el.value === "string" ? el.value : el.innerText || el.textContent || "").trim();
  function insert(el, query) {
    el.focus();
    if (el instanceof HTMLTextAreaElement) {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, query);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    selection.removeAllRanges();
    selection.addRange(range);
    let inserted = false;
    try { inserted = document.execCommand("insertText", false, query); } catch (_) {}
    if (!inserted) {
      el.textContent = query;
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: query }));
    }
  }
  function sendButton(prompt) {
    const selector = 'button[aria-label="Send message"], button[aria-label="Send prompt"], button[aria-label="Send"], button.send-button, button[data-testid="send-button"], button[data-test-id="send-button"]';
    for (let root = prompt.parentElement, depth = 0; root && depth < 9; root = root.parentElement, depth++) {
      const buttons = [...root.querySelectorAll(selector)].filter(enabled);
      if (buttons.length) return unique(buttons);
    }
    return null;
  }
  // Configured shortcuts can require explicit model + reasoning selection.
  // Prefer the collapsed picker’s explicit effort label when Gemini exposes it.
  const MODEL_LABELS = new Set(["Auto", "Hydrogen", "Neon"]);
  const MODEL_ROWS = '[role="menuitem"], [role="menuitemradio"], [role="option"], [role="radio"], button, [role="button"], [mat-menu-item], [tabindex="0"]';
  function triggerLabel(trigger) {
    if (!trigger) return "";
    const label = text(trigger).replace(/\s*(?:expand_more|expand_less|keyboard_arrow_down|keyboard_arrow_up|arrow_drop_down|arrow_drop_up|chevron_down|chevron_up)\s*$/i, "").trim();
    if (MODEL_LABELS.has(label)) return label;
    const namesPattern = [...MODEL_LABELS].map(escapeRegex).join("|");
    const combined = label.match(new RegExp("^(?:\\d+\\s+)?(" + namesPattern + ")(?:\\s*[:·–-]\\s*|\\s+)(?:Low|Medium|High)(?:\\s+reasoning)?$", "i"));
    if (combined) return [...MODEL_LABELS].find(name => name.toLowerCase() === combined[1].toLowerCase());
    const names = [...new Set([...trigger.querySelectorAll('span,div,p,strong')].filter(visible).map(text).filter(name => MODEL_LABELS.has(name)))];
    return names.length === 1 ? names[0] : "";
  }
  function triggerIsTarget(trigger) { return triggerLabel(trigger) === modelPolicy.name; }
  function triggerEffort(trigger) {
    if (!trigger) return null;
    for (const value of [text(trigger), trigger.getAttribute("aria-label"), trigger.getAttribute("title"),
      trigger.getAttribute("data-tooltip"), trigger.getAttribute("mattooltip"), trigger.getAttribute("data-effort"),
      trigger.getAttribute("data-reasoning")]) {
      const match = normalize(value).match(new RegExp("(?:^|\\b)(?:" + escapeRegex(modelPolicy.name) + "\\s*(?:[:·–-]\\s*)?|reasoning\\s*[:=]?\\s*)(Low|Medium|High)\\b", "i")) ||
        normalize(value).match(/^(Low|Medium|High)$/i);
      if (match) return match[1][0].toUpperCase() + match[1].slice(1).toLowerCase();
    }
    return null;
  }
  function matchingModel(trigger) {
    const actual = triggerEffort(trigger);
    return triggerIsTarget(trigger) && (!modelPolicy.effort || !actual || actual === modelPolicy.effort);
  }
  function modelTrigger(prompt) {
    // Gemini's model button has a "Switch model" tooltip and can live
    // outside the rich-text editor's component subtree.
    const selector = 'button, [role="button"], [role="combobox"], [aria-haspopup="menu"], [aria-haspopup="listbox"], [mattooltip], [data-tooltip], [title], [aria-label]';
    const identifies = el => {
      const hint = ["aria-label", "title", "mattooltip", "data-tooltip", "data-tooltip-text"]
        .map(attr => el.getAttribute(attr) || "").join(" ");
      return /\bswitch model\b|\bopen mode picker\b/i.test(hint) ||
        ['bard-mode-menu-button','model-selector-button','model-picker-button'].includes(el.getAttribute("data-test-id"));
    };
    const innermost = controls => unique(controls.filter(el => !controls.some(other => other !== el && el.contains(other))));
    // Prefer the actual labelled control, including when the toolbar is
    // a sibling of the editor or the button has an unlabeled icon child.
    const named = [...document.querySelectorAll(selector)].filter(el => enabled(el) && identifies(el));
    if (named.length) return innermost(named);
    const candidates = root => [...root.querySelectorAll(selector)].filter(el => enabled(el) && triggerLabel(el));
    for (let root = prompt.parentElement, depth = 0; root && depth < 12; root = root.parentElement, depth++) {
      const controls = candidates(root);
      if (controls.length) {
        const match = innermost(controls);
        if (match) return match;
      }
    }
    // If the composer and toolbar have separate DOM roots, match only
    // a unique button near the composer, never a model name in chat text.
    const bounds = prompt.getBoundingClientRect();
    const near = candidates(document).filter(el => {
      const rect = el.getBoundingClientRect();
      return Math.abs(rect.top - bounds.top) < 160 && rect.left >= bounds.left - 30;
    });
    return innermost(near);
  }
  function modelRow(root, label, subtitle) {
    const matches = [...root.querySelectorAll(MODEL_ROWS)].filter(el => enabled(el) &&
      (text(el) === label || text(el) === label + " " + subtitle ||
        [...el.querySelectorAll('span,div,p')].some(child => visible(child) && text(child) === label)));
    return unique(matches.filter(el => !matches.some(other => other !== el && el.contains(other))));
  }
  function modelMenu() {
    const candidates = [...document.querySelectorAll('[role="menu"], [role="listbox"], .cdk-overlay-pane, mat-menu-panel, .mat-mdc-menu-panel, .mat-menu-panel, [popover]')]
      .filter(el => visible(el) && modelRow(el, modelPolicy.label, modelPolicy.subtitle));
    return unique(candidates.filter(el => !candidates.some(other => other !== el && el.contains(other))));
  }
  function checked(row) {
    if (!row) return false;
    for (const attr of ["aria-checked", "aria-selected", "aria-pressed", "data-selected", "data-checked"]) {
      const value = row.getAttribute(attr);
      if (value === "true") return true;
      if (value === "false") return false;
    }
    if (["checked", "selected"].includes(row.getAttribute("data-state"))) return true;
    // Gemini's menu displays a checkmark beside the selected rows.
    return [...row.querySelectorAll('mat-icon, [data-mat-icon-name], [data-icon], [aria-label], svg, .checkmark, .check-icon, .selected-icon')].some(el =>
      rendered(el) && [text(el), el.getAttribute("data-mat-icon-name"), el.getAttribute("data-icon"),
        el.getAttribute("aria-label"), el.getAttribute("class")].some(value =>
        /^(?:check|checkmark|check_circle|done|selected|check-icon|selected-icon|✓|✔)$/i.test(normalize(value))));
  }
  async function selectModel(prompt, deadline, connector, report) {
    const { effort } = modelPolicy;
    // Selecting the final effort normally closes Gemini's menu automatically.
    // Treat that close as acknowledgement of the exact row click; do not
    // reopen just to verify it. If the collapsed control exposes effort,
    // require it to agree. A still-open menu must show the checked row.
    let lastAction = -Infinity;
    let verified = false;
    let effortClicked = false;
    while (Date.now() < deadline && contextReady(connector)) {
      const trigger = modelTrigger(prompt);
      if (!trigger) { report("model-trigger-not-found"); await sleep(150); continue; }
      const menu = modelMenu();
      if (Date.now() - lastAction < 350) { await sleep(150); continue; }
      if (!menu) {
        if (effortClicked || verified) {
          if (trigger.getAttribute("aria-expanded") !== "true" && matchingModel(trigger)) {
            report("model-verified");
            return true;
          }
          // Wait for the collapsed composer to settle, never toggle it again.
          await sleep(150); continue;
        }
        if (triggerIsTarget(trigger) && (!effort || triggerEffort(trigger) === effort) &&
            trigger.getAttribute("aria-expanded") !== "true") {
          report("model-verified");
          return true;
        }
        if (!verified && trigger.getAttribute("aria-expanded") === "true") {
          report("model-menu-not-found");
          await sleep(150); continue;
        }
        report("opening-model-menu");
        trigger.click();
        lastAction = Date.now();
      } else {
        const target = modelRow(menu, modelPolicy.label, modelPolicy.subtitle);
        const reasoning = effort ? modelRow(menu, effort, modelPolicy.effortSubtitle) : null;
        if (!checked(target)) {
          report(target ? "selecting-model" : "model-row-not-found");
          if (target) { target.click(); lastAction = Date.now(); }
        } else if (effort && !checked(reasoning)) {
          report(reasoning ? "selecting-reasoning" : "reasoning-row-not-found");
          if (reasoning && !effortClicked) { effortClicked = true; reasoning.click(); lastAction = Date.now(); }
        } else {
          report("model-verified");
          verified = true;
          trigger.click();
          lastAction = Date.now();
        }
      }
      await sleep(150);
    }
    return false;
  }
  function exitDevButton() {
    return unique([...document.querySelectorAll('button[aria-label="Exit Developer Mode"]')].filter(enabled));
  }
  async function resetDeveloperMode(deadline) {
    const exit = exitDevButton();
    if (!exit) return false;
    report("resetting-developer-mode");
    exit.click();
    while (Date.now() < deadline) {
      if ((location.pathname === appPath || location.pathname === appPath + "/") && !picker() && !selectedApp() && !exitDevButton()) {
        report("reopening-developer-mode");
        const reply = await chrome.runtime.sendMessage({type: "autosend-restart-devmode"});
        return reply?.ok === true;
      }
      await sleep(150);
    }
    return false;
  }
  function contextReady(connector) {
    return connector ? (location.pathname === devPath || location.pathname === devPath + "/") && selectedApp() === connector :
      !picker() && !selectedApp() && (location.pathname === appPath || location.pathname === appPath + "/");
  }
  // Failure is intentionally visible instead of silently swallowing a search.
  // Record only fixed stage codes; never include the prompt, URL, or token.
  let stage = "requesting-approval";
  function report(next) {
    if (stage === next) return;
    stage = next;
    chrome.runtime.sendMessage({ type: "autosend-diagnostic", stage }).catch(() => {});
  }
  function failed() {
    console.warn("[Gemini Auto-Send] Not sent:", stage);
    if (!document.body) { document.addEventListener?.("DOMContentLoaded", failed, { once: true }); return; }
    if (typeof document.createElement !== "function") return;
    const notice = document.createElement("div");
    notice.setAttribute("role", "status");
    notice.textContent = "Gemini Auto-Send: " + stage + ". Prompt not sent. Click to dismiss.";
    notice.style.cssText = "position:fixed;bottom:20px;right:20px;z-index:2147483647;background:#302b27;color:#fff;border:1px solid #8d7a65;border-radius:10px;padding:12px 16px;font:13px system-ui;cursor:pointer;max-width:340px";
    notice.addEventListener("click", () => notice.remove(), { once: true });
    document.body.append(notice);
  }
  async function run({ query, connector, restartAllowed }) {
    const deadline = Date.now() + 25000;
    let selectedAt = null, clickedPicker = false, inserted = false, modelReady = false, restoredAt = null;
    while (Date.now() < deadline) {
      if (connector) {
        const dialog = picker();
        const selected = selectedApp();
        // A restored app header is not a fresh Developer Mode attachment.
        // Never use it to send. Exit and re-enter once via the worker instead.
        if (!clickedPicker) {
          report("waiting-for-connector");
          const option = dialog && pickerOption(dialog, connector);
          if (option) {
            clickedPicker = true;
            option.click();
          } else if (!dialog && selected) {
            if (restoredAt === null) restoredAt = Date.now();
            if (Date.now() - restoredAt >= 300) {
              if (restartAllowed && await resetDeveloperMode(deadline)) return;
              report("fresh-connector-selection-required");
              break;
            }
          } else {
            restoredAt = null;
          }
          await sleep(150); continue;
        }
        if (selected !== connector || dialog) {
          report("waiting-for-connector");
          selectedAt = null;
          modelReady = false;
          await sleep(150); continue;
        }
        if (selectedAt === null) selectedAt = Date.now();
        if (Date.now() - selectedAt < 800) { await sleep(150); continue; }
      } else if (!contextReady(connector)) {
        report("waiting-for-normal-chat");
        modelReady = false;
        await sleep(150); continue;
      }
      const prompt = composer();
      if (!prompt) { report("composer-not-found"); await sleep(150); continue; }
      const current = promptText(prompt);
      if (current && current !== query) { report("different-draft"); break; }
      if (connector && modelPolicy && !modelReady) {
        if (!await selectModel(prompt, deadline, connector, report)) break;
        modelReady = true;
        continue;
      }
      // Normal chat fills first; connector mode selects the model before typing.
      if (!current) {
        report(inserted ? "waiting-for-draft" : "filling-composer");
        if (!inserted) { inserted = true; insert(prompt, query); }
        await sleep(150); continue;
      }
      if (modelPolicy && !modelReady) {
        if (!await selectModel(prompt, deadline, connector, report)) break;
        modelReady = true;
        continue;
      }
      const send = sendButton(prompt);
      if (send && promptText(prompt) === query && contextReady(connector) &&
          (!modelPolicy || (modelReady && !modelMenu() && matchingModel(modelTrigger(prompt))))) {
        send.click();
        report("send-clicked");
        return;
      }
      report("waiting-for-send");
      await sleep(150);
    }
    failed();
  }
  chrome.runtime.sendMessage({ type: "autosend-approval" }).then(reply => {
    if (reply?.approved !== true || typeof reply.query !== "string" || !reply.query.trim()) {
      if (!cleanDevEntry) { report("navigation-not-approved"); failed(); }
      return;
    }
    if (reply.accountIndex !== accountIndex || !Array.isArray(reply.connectorNames)) return;
    apps = new Set(reply.connectorNames);
    if (reply.connector !== null && !apps.has(reply.connector)) return;
    if (cleanDevEntry ? !apps.has(reply.connector) :
        reply.connector !== null || initial.searchParams.get("q")?.trim() !== reply.query) return;
    modelPolicy = reply.model;
    if (modelPolicy !== null) {
      if (!modelPolicy || typeof modelPolicy.name !== "string") return;
      MODEL_LABELS.add(modelPolicy.name);
    }
    return run(reply);
  }).catch(() => { report("extension-or-ui-error"); failed(); });
})();
