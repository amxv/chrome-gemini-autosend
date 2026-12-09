"use strict";

// Dia reports custom site searches as "typed" (confirmed in its History
// transition records). Other Chromium browsers may use "keyword" or
// "generated". All three mean a browser/omnibox-initiated navigation, not a
// website link or window.open.
const OMNIBOX_TRANSITIONS = new Set(["typed", "keyword", "generated"]);
const APPS = { gc: "Clodex", gg: "Goldengoose", ga: "Agentbox", go: "Origo" };
const APP_ROUTE = "/u/1/app";
const DEV_ROUTE = "/u/1/devmode";
const APPROVAL_TTL_MS = 30000;
const HANDOFF_TTL_MS = 10000;
const CLEAN_DEV_URL = "https://gemini.google.com" + DEV_ROUTE;
const APPROVAL_WAIT_ATTEMPTS = 20;
const APPROVAL_WAIT_MS = 100;
const pendingApprovals = new Set();
const diagnosticStages = new Set(["navigation-not-approved", "waiting-for-connector", "resetting-developer-mode", "reopening-developer-mode", "fresh-connector-selection-required", "waiting-for-normal-chat", "composer-not-found", "different-draft", "waiting-for-draft", "filling-composer", "model-trigger-not-found", "opening-model-menu", "model-menu-not-found", "selecting-neon", "neon-row-not-found", "selecting-reasoning", "reasoning-row-not-found", "model-verified", "waiting-for-send", "send-clicked", "extension-or-ui-error"]);

let secretPromise;
let setupOpened = false;

function getSecret() {
  if (!secretPromise) {
    secretPromise = (async () => {
      // Content scripts must not be able to read the stored secret.
      await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
      const { autosendSecret } = await chrome.storage.local.get("autosendSecret");
      if (typeof autosendSecret === "string" && /^[0-9a-f]{32}$/.test(autosendSecret)) {
        return { secret: autosendSecret, created: false };
      }

      const bytes = crypto.getRandomValues(new Uint8Array(16));
      const secret = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
      await chrome.storage.local.set({ autosendSecret: secret });
      return { secret, created: true };
    })().catch((error) => {
      secretPromise = undefined;
      throw error;
    });
  }
  return secretPromise;
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  try {
    const { created } = await getSecret();
    // First installs and upgrades from autosend=1 require a one-time site-search
    // URL change. Never reopen setup for an ordinary update with a saved secret.
    if ((reason === "install" || created) && !setupOpened) {
      setupOpened = true;
      await chrome.runtime.openOptionsPage();
    }
  } catch (error) {
    console.error("[Gemini Auto-Send] Could not set up the secret:", error);
  }
});

const approvalKey = (tabId, documentId) => `approval:${tabId}:${documentId}`;

const handoffKey = tabId => `dev-handoff:${tabId}`;
const restartKey = (tabId, documentId) => `dev-restart:${tabId}:${documentId}`;
const hasRedirect = details => details.transitionQualifiers?.some(q => q === "server_redirect" || q === "client_redirect");
const fresh = (entry, ttl) => entry && Date.now() - entry.at >= 0 && Date.now() - entry.at <= ttl;

async function navigateClean(tabId, documentId, grant) {
  const frame = await chrome.webNavigation.getFrame({tabId, frameId: 0});
  if (frame?.documentId !== documentId) throw new Error("Navigation document changed");
  const key = handoffKey(tabId);
  await chrome.storage.session.set({ [key]: {
    ...grant, at: Date.now(), fromDocumentId: documentId
  } });
  try {
    await chrome.tabs.update(tabId, { url: CLEAN_DEV_URL });
  } catch (error) {
    await chrome.storage.session.remove(key);
    throw error;
  }
}

chrome.webNavigation.onCommitted.addListener(async (details) => {
  if (details.frameId !== 0 || !details.documentId) return;
  const key = handoffKey(details.tabId);
  // Any next top-level document consumes or invalidates a pending handoff.
  // No URL-supplied query can authorize a clean entry.
  const { [key]: pending } = await chrome.storage.session.get(key);
  if (pending) {
    await chrome.storage.session.remove(key);
    if (details.url === CLEAN_DEV_URL && details.documentId !== pending.fromDocumentId &&
        !hasRedirect(details) && fresh(pending, HANDOFF_TTL_MS)) {
      const grant = { at: Date.now(), query: pending.query, connector: pending.connector,
        restartAllowed: !pending.restarted };
      const entries = { [approvalKey(details.tabId, details.documentId)]: grant };
      if (grant.restartAllowed) entries[restartKey(details.tabId, details.documentId)] = grant;
      await chrome.storage.session.set(entries);
      return;
    }
  }
  if (!OMNIBOX_TRANSITIONS.has(details.transitionType)) return;
  if (details.transitionType === "typed" &&
      !details.transitionQualifiers?.includes("from_address_bar")) return;
  if (hasRedirect(details)) return;

  const url = new URL(details.url);
  if (url.origin !== "https://gemini.google.com" || ![APP_ROUTE, DEV_ROUTE].includes(url.pathname)) return;
  const apps = url.searchParams.getAll("connector");
  const connector = apps[0];
  if (url.pathname === DEV_ROUTE ? (apps.length !== 1 || !Object.hasOwn(APPS, connector)) : apps.length !== 0) return;
  const secrets = url.searchParams.getAll("autosend");
  const queries = url.searchParams.getAll("q");
  if (secrets.length !== 1 || queries.length !== 1 || !queries[0].trim()) return;

  try {
    const { secret } = await getSecret();
    if (secrets[0] !== secret) return;
    const grant = { at: Date.now(), query: queries[0].trim(), connector: connector ? APPS[connector] : null };
    if (grant.connector) {
      // Do not initialize Gemini or send a prompt on the shortcut URL.
      await navigateClean(details.tabId, details.documentId, { ...grant, restarted: false });
    } else {
      await chrome.storage.session.set({ [approvalKey(details.tabId, details.documentId)]: grant });
    }
  } catch (error) {
    console.error("[Gemini Auto-Send] Could not record navigation:", error);
  }
});

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function consumeApproval(tabId, documentId) {
  const key = approvalKey(tabId, documentId);
  // Prevent simultaneous messages for one document from both consuming the
  // same pending storage entry before either remove finishes.
  if (pendingApprovals.has(key)) return null;
  pendingApprovals.add(key);

  try {
    // onCommitted and the document_start content script race. Wait briefly for
    // the navigation event's asynchronous storage write to complete.
    for (let attempt = 0; attempt < APPROVAL_WAIT_ATTEMPTS; attempt++) {
      const { [key]: approval } = await chrome.storage.session.get(key);
      if (approval !== undefined) {
        await chrome.storage.session.remove(key);
        const age = Date.now() - approval?.at;
        if (typeof approval?.query === "string" && approval.query &&
            age >= 0 && age <= APPROVAL_TTL_MS) return { query: approval.query, connector: approval.connector, restartAllowed: approval.restartAllowed === true };
        return null;
      }
      await delay(APPROVAL_WAIT_MS);
    }
    return null;
  } finally {
    pendingApprovals.delete(key);
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type === "autosend-get-setup" &&
      sender.id === chrome.runtime.id &&
      sender.url === chrome.runtime.getURL("options.html")) {
    getSecret()
      .then(({ secret }) => respond({ urls: [
        { name: "Gemini", shortcut: "g", url: `https://gemini.google.com${APP_ROUTE}?q=%s&autosend=${secret}` },
        ...Object.entries(APPS).map(([shortcut, name]) => ({ name: `Gemini + ${name}`, shortcut, url: `https://gemini.google.com${DEV_ROUTE}?connector=${shortcut}&q=%s&autosend=${secret}` }))
      ] }))
      .catch(() => respond({ error: "Could not load the setup URL. Reload this page." }));
    return true;
  }

  if (message?.type === "autosend-restart-devmode" && sender.id === chrome.runtime.id &&
      sender.frameId === 0 && sender.tab && sender.documentId &&
      sender.url?.startsWith("https://gemini.google.com/")) {
    const key = restartKey(sender.tab.id, sender.documentId);
    (async () => {
      if (pendingApprovals.has(key)) return { ok: false };
      pendingApprovals.add(key);
      try {
        const { [key]: grant } = await chrome.storage.session.get(key);
        await chrome.storage.session.remove(key);
        if (!fresh(grant, APPROVAL_TTL_MS) || !grant.restartAllowed || !grant.connector) return { ok: false };
        // The tab must have actually exited Developer Mode before reopening.
        const tab = await chrome.tabs.get(sender.tab.id);
        if (tab.url !== "https://gemini.google.com" + APP_ROUTE) return { ok: false };
        await navigateClean(sender.tab.id, sender.documentId, { query: grant.query, connector: grant.connector, restarted: true });
        return { ok: true };
      } finally { pendingApprovals.delete(key); }
    })().then(respond).catch(() => respond({ ok: false }));
    return true;
  }

  if (message?.type === "autosend-diagnostic" && sender.id === chrome.runtime.id &&
      sender.frameId === 0 && sender.tab && sender.documentId &&
      sender.url?.startsWith("https://gemini.google.com/") && diagnosticStages.has(message.stage)) {
    if (message.stage === "send-clicked") chrome.storage.session.remove(restartKey(sender.tab.id, sender.documentId)).catch(() => {});
    chrome.storage.local.set({ lastDiagnostic: { stage: message.stage, at: Date.now() } })
      .then(() => respond({ ok: true })).catch(() => respond({ ok: false }));
    return true;
  }

  if (message?.type !== "autosend-approval" || sender.id !== chrome.runtime.id ||
      sender.frameId !== 0 || !sender.tab || !sender.documentId ||
      !sender.url?.startsWith("https://gemini.google.com/")) return false;

  consumeApproval(sender.tab.id, sender.documentId)
    .then((query) => respond(query ? { approved: true, ...query } : { approved: false }))
    .catch(() => respond({ approved: false }));
  return true;
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const prefix = `approval:${tabId}:`;
  const entries = await chrome.storage.session.get(null);
  const keys = Object.keys(entries).filter((key) => key.startsWith(prefix) || key === handoffKey(tabId) || key.startsWith(`dev-restart:${tabId}:`));
  if (keys.length) await chrome.storage.session.remove(keys);
});
