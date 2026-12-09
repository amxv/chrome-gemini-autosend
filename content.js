(() => {
  "use strict";
  const initial = new URL(location.href);
  if (!/^[0-9a-f]{32}$/.test(initial.searchParams.get("autosend") || "")) return;
  if (window.__geminiAutosendStarted) return;
  window.__geminiAutosendStarted = true;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const CONTROL = 'button, [role="button"], [role="option"], [role="menuitem"], [role="combobox"], [tabindex="0"]';
  const APPS = new Set(["Clodex", "Goldengoose", "Agentbox", "Origo"]);
  const normalize = text => (text || "").replace(/\s+/g, " ").trim();
  const text = el => normalize(el.innerText || el.textContent);
  const visible = el => !!el && el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility !== "hidden" && getComputedStyle(el).display !== "none" &&
    !el.closest('[aria-hidden="true"], [inert]');
  const enabled = el => visible(el) && !el.disabled && el.getAttribute("aria-disabled") !== "true";
  const exact = (root, selector, label) => [...root.querySelectorAll(selector)].filter(el =>
    visible(el) && (text(el) === label || normalize(el.getAttribute("aria-label")) === label));
  function appName(el) {
    const label = normalize(el.getAttribute("aria-label"));
    if (APPS.has(label)) return label;
    if (APPS.has(text(el))) return text(el);
    const names = [...new Set([...el.querySelectorAll("span,div,p")].filter(visible).map(text).filter(name => APPS.has(name)))];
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
    const selectors = ['rich-textarea .ql-editor[contenteditable="true"]', 'rich-textarea [contenteditable="true"]', '.ql-editor[contenteditable="true"][role="textbox"]', '[contenteditable="true"][aria-label="Enter a prompt here"]', 'textarea[aria-label="Enter a prompt here"]'];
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
    const selector = 'button[aria-label="Send message"], button[aria-label="Send prompt"], button[aria-label="Send"], button.send-button, button[data-testid="send-button"]';
    for (let root = prompt.parentElement, depth = 0; root && depth < 9; root = root.parentElement, depth++) {
      const buttons = [...root.querySelectorAll(selector)].filter(enabled);
      if (buttons.length) return unique(buttons);
    }
    return null;
  }
  // Normal Gemini and Clodex require explicit model + reasoning selection.
  // The collapsed picker shows only the model; verify effort in the open menu.
  const MODEL_LABELS = new Set(["Auto", "Hydrogen", "Neon"]);
  const MODEL_ROWS = '[role="menuitem"], [role="menuitemradio"], [role="option"], [role="radio"], button, [role="button"]';
  function triggerIsNeon(trigger) {
    return !!trigger && (text(trigger) === "Neon" || exact(trigger, 'span,div', "Neon").length > 0);
  }
  function modelTrigger(prompt) {
    for (let root = prompt.parentElement, depth = 0; root && depth < 9; root = root.parentElement, depth++) {
      const controls = [...root.querySelectorAll('button, [role="button"], [role="combobox"]')].filter(el =>
        enabled(el) && (MODEL_LABELS.has(text(el)) ||
          [...el.querySelectorAll('span,div')].some(child => visible(child) && MODEL_LABELS.has(text(child)))));
      if (controls.length) return unique(controls.filter(el => !controls.some(other => other !== el && el.contains(other))));
    }
    return null;
  }
  function modelRow(root, label, subtitle) {
    const matches = [...root.querySelectorAll(MODEL_ROWS)].filter(el => enabled(el) &&
      (text(el) === label || text(el) === label + " " + subtitle ||
        [...el.querySelectorAll('span,div,p')].some(child => visible(child) && text(child) === label)));
    return unique(matches.filter(el => !matches.some(other => other !== el && el.contains(other))));
  }
  function modelMenu() {
    const candidates = [...document.querySelectorAll('[role="menu"], [role="listbox"], .cdk-overlay-pane, mat-menu-panel, .mat-mdc-menu-panel')]
      .filter(el => visible(el) && modelRow(el, "Deeper analysis", "4 Neon"));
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
      visible(el) && [text(el), el.getAttribute("data-mat-icon-name"), el.getAttribute("data-icon"),
        el.getAttribute("aria-label"), el.getAttribute("class")].some(value =>
        /^(?:check|checkmark|check_circle|done|selected|check-icon|selected-icon|✓|✔)$/i.test(normalize(value))));
  }
  async function selectNeon(prompt, deadline, connector, effort) {
    // Some menu choices close the overlay and some leave it open.
    // Reopen as necessary, and require a fresh checked reasoning row after any click.
    let lastAction = -Infinity;
    let verified = false;
    while (Date.now() < deadline && contextReady(connector)) {
      const trigger = modelTrigger(prompt);
      if (!trigger) { await sleep(150); continue; }
      const menu = modelMenu();
      if (Date.now() - lastAction < 350) { await sleep(150); continue; }
      if (!menu) {
        if (verified && triggerIsNeon(trigger)) return true;
        verified = false;
        trigger.click();
        lastAction = Date.now();
      } else {
        const neon = modelRow(menu, "Deeper analysis", "4 Neon");
        const reasoning = modelRow(menu, effort, effort === "High" ? "Extra thorough" : "Balanced depth");
        if (!checked(neon)) {
          if (neon) { neon.click(); lastAction = Date.now(); }
        } else if (!checked(reasoning)) {
          if (reasoning) { reasoning.click(); lastAction = Date.now(); }
        } else {
          verified = true;
          trigger.click();
          lastAction = Date.now();
        }
      }
      await sleep(150);
    }
    return false;
  }
  function contextReady(connector) {
    return connector ? selectedApp() === connector :
      !picker() && !selectedApp() && /^\/u\/1\/app\/?$/.test(location.pathname);
  }
  async function run({ query, connector }) {
    const effort = connector === "Clodex" ? "High" : connector === null ? "Medium" : null;
    const deadline = Date.now() + 25000;
    let selectedAt = null, clickedPicker = false, inserted = false, modelReady = false;
    while (Date.now() < deadline) {
      if (connector) {
        if (selectedApp() !== connector) {
          selectedAt = null;
          modelReady = false;
          const dialog = picker();
          const option = dialog && pickerOption(dialog, connector);
          if (option && !clickedPicker) { clickedPicker = true; option.click(); }
          await sleep(150); continue;
        }
        if (selectedAt === null) selectedAt = Date.now();
        if (Date.now() - selectedAt < 800) { await sleep(150); continue; }
      } else if (!contextReady(connector)) {
        modelReady = false;
        await sleep(150); continue;
      }
      const prompt = composer();
      if (!prompt) { await sleep(150); continue; }
      if (effort && !modelReady) {
        if (!await selectNeon(prompt, deadline, connector, effort)) break;
        modelReady = true;
        continue;
      }
      const current = promptText(prompt);
      if (current && current !== query) break;
      if (!current) {
        if (!inserted) { inserted = true; insert(prompt, query); }
        await sleep(150); continue;
      }
      const send = sendButton(prompt);
      if (send && promptText(prompt) === query && contextReady(connector) &&
          (!effort || (modelReady && !modelMenu() && triggerIsNeon(modelTrigger(prompt))))) {
        send.click(); // exactly one attempt; never retry a possibly successful send
        return;
      }
      await sleep(150);
    }
    console.warn("[Gemini Auto-Send] Not sent: connector, model/reasoning, composer or send control could not be verified.");
  }
  chrome.runtime.sendMessage({ type: "autosend-approval" }).then(reply => {
    if (reply?.approved !== true || typeof reply.query !== "string" || !reply.query.trim()) return;
    if (reply.connector !== null && !APPS.has(reply.connector)) return;
    if (initial.searchParams.get("q")?.trim() !== reply.query) return;
    return run(reply);
  }).catch(() => console.warn("[Gemini Auto-Send] Authorization or UI operation failed; not retrying."));
})();
