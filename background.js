"use strict";

// Dia reports custom site searches as "typed" (confirmed in its History
// transition records). Other Chromium browsers may use "keyword" or
// "generated". All three mean a browser/omnibox-initiated navigation, not a
// website link or window.open.
const OMNIBOX_TRANSITIONS = new Set(["typed", "keyword", "generated"]);
const GEMINI_ORIGIN = "https://gemini.google.com";
const APPROVAL_TTL_MS = 30000;
const HANDOFF_TTL_MS = 10000;
const APPROVAL_WAIT_ATTEMPTS = 20;
const APPROVAL_WAIT_MS = 100;
const pendingApprovals = new Set();
const diagnosticStages = new Set(["navigation-not-approved", "waiting-for-connector", "resetting-developer-mode", "reopening-developer-mode", "fresh-connector-selection-required", "waiting-for-normal-chat", "composer-not-found", "different-draft", "waiting-for-draft", "filling-composer", "model-trigger-not-found", "opening-model-menu", "model-menu-not-found", "selecting-model", "model-row-not-found", "selecting-reasoning", "reasoning-row-not-found", "model-verified", "waiting-for-send", "send-clicked", "extension-or-ui-error"]);

let configPromise;
function loadConfig() {
  if (!configPromise) configPromise = (async () => {
    const response = await fetch(chrome.runtime.getURL("config.json"), { cache: "no-store" });
    if (!response.ok) throw new Error("Missing config.json; copy config.example.json first");
    return validateConfig(await response.json());
  })();
  return configPromise;
}
function validateConfig(raw) {
  const nonempty = value => typeof value === "string" && value.length > 0 && value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);
  const shortcut = value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,32}$/.test(value);
  const model = value => {
    if (value === null) return null;
    if (!value || !nonempty(value.name) || !nonempty(value.label) ||
        typeof value.subtitle !== "string" || (value.subtitle && !nonempty(value.subtitle)) ||
        !["Low", "Medium", "High", null].includes(value.effort) ||
        typeof value.effortSubtitle !== "string" ||
        (value.effortSubtitle && !nonempty(value.effortSubtitle)) ||
        (value.effort === null && value.effortSubtitle)) throw new Error("Invalid model policy");
    return { name: value.name, label: value.label, subtitle: value.subtitle,
      effort: value.effort, effortSubtitle: value.effortSubtitle };
  };
  if (!raw || !Number.isSafeInteger(raw.accountIndex) || raw.accountIndex < 0 ||
      !raw.normal || !shortcut(raw.normal.shortcut) ||
      !raw.connectors || typeof raw.connectors !== "object" || Array.isArray(raw.connectors))
    throw new Error("Invalid account, normal shortcut or connectors");
  const connectors = Object.create(null), keywords = new Set([raw.normal.shortcut.toLowerCase()]), names = new Map();
  for (const [key, entry] of Object.entries(raw.connectors)) {
    if (!shortcut(key) || keywords.has(key.toLowerCase()) || !entry || !nonempty(entry.name) ||
        (names.has(entry.name.toLowerCase()) && names.get(entry.name.toLowerCase()) !== entry.name))
      throw new Error("Invalid or ambiguous connector shortcut/name");
    keywords.add(key.toLowerCase());
    names.set(entry.name.toLowerCase(), entry.name);
    connectors[key] = { name: entry.name, model: model(entry.model) };
  }
  return { accountIndex: raw.accountIndex, normal: { shortcut: raw.normal.shortcut, model: model(raw.normal.model) }, connectors };
}
const appRoute = accountIndex => "/u/" + accountIndex + "/app";
const devRoute = accountIndex => "/u/" + accountIndex + "/devmode";
const cleanDevUrl = accountIndex => GEMINI_ORIGIN + devRoute(accountIndex);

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
    await chrome.tabs.update(tabId, { url: cleanDevUrl(grant.accountIndex) });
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
    if (details.url === cleanDevUrl(pending.accountIndex) && details.documentId !== pending.fromDocumentId &&
        !hasRedirect(details) && fresh(pending, HANDOFF_TTL_MS)) {
      const grant = { at: Date.now(), query: pending.query, connector: pending.connector,
        accountIndex: pending.accountIndex, model: pending.model, connectorNames: pending.connectorNames,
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
  if (url.origin !== GEMINI_ORIGIN) return;
  const secrets = url.searchParams.getAll("autosend");
  const queries = url.searchParams.getAll("q");
  if (secrets.length !== 1 || queries.length !== 1 || !queries[0].trim()) return;

  try {
    const [config, { secret }] = await Promise.all([loadConfig(), getSecret()]);
    if (secrets[0] !== secret) return;
    const { accountIndex, connectors } = config;
    const isDev = url.pathname === devRoute(accountIndex);
    if (!isDev && url.pathname !== appRoute(accountIndex)) return;
    const apps = url.searchParams.getAll("connector");
    if (isDev ? (apps.length !== 1 || !Object.hasOwn(connectors, apps[0])) : apps.length !== 0) return;
    const entry = isDev ? connectors[apps[0]] : config.normal;
    const grant = { at: Date.now(), query: queries[0].trim(), connector: isDev ? entry.name : null,
      accountIndex, model: entry.model, connectorNames: Object.values(connectors).map(item => item.name) };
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
            age >= 0 && age <= APPROVAL_TTL_MS) return { query: approval.query, connector: approval.connector, accountIndex: approval.accountIndex,
              model: approval.model, connectorNames: approval.connectorNames, restartAllowed: approval.restartAllowed === true };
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
    Promise.all([loadConfig(), getSecret()])
      .then(([config, { secret }]) => respond({ accountIndex: config.accountIndex, urls: [
        { name: "Gemini", shortcut: config.normal.shortcut, url: GEMINI_ORIGIN + appRoute(config.accountIndex) + "?q=%s&autosend=" + secret },
        ...Object.entries(config.connectors).map(([shortcut, entry]) => ({
          name: "Gemini + " + entry.name, shortcut,
          url: cleanDevUrl(config.accountIndex) + "?connector=" + shortcut + "&q=%s&autosend=" + secret
        }))
      ] }))
      .catch(() => respond({ error: "Could not load config.json or setup token. Check the config file and reload the extension." }));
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
        if (tab.url !== GEMINI_ORIGIN + appRoute(grant.accountIndex)) return { ok: false };
        await navigateClean(sender.tab.id, sender.documentId, { ...grant, restarted: true });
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
