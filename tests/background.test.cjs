const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const SECRET = "abcdef0123456789abcdef0123456789";
const source = readFileSync(join(__dirname, "..", "background.js"), "utf8");

const example = require("../config.example.json");
const defaults = { ...example, connectors: { ...example.connectors, docs: {name:"Docs App",model:null}, notes: {name:"Notes App",model:null}, search: {name:"Search App",model:null} } };
function makeWorker({ secret = SECRET, config = defaults, missingConfig = false } = {}) {
  const local = new Map(secret ? [["autosendSecret", secret]] : []);
  const session = new Map();
  const listeners = {};
  let now = 50000;
  let optionsOpened = 0;
  let localAccessLevel;
  const id = "extension-test";
  const tabUrls = new Map(), documents = new Map(), updates = [];

  function getEntries(store, keys) {
    if (keys === null) return Object.fromEntries(store);
    if (typeof keys === "string") return store.has(keys) ? { [keys]: store.get(keys) } : {};
    return Object.fromEntries(keys.filter((key) => store.has(key)).map((key) => [key, store.get(key)]));
  }

  const chrome = {
    runtime: {
      id,
      getURL: (name) => `chrome-extension://${id}/${name}`,
      openOptionsPage: async () => { optionsOpened++; },
      onInstalled: { addListener: (fn) => { listeners.installed = fn; } },
      onMessage: { addListener: (fn) => { listeners.message = fn; } }
    },
    webNavigation: { getFrame: async ({tabId}) => ({documentId:documents.get(tabId)}), onCommitted: { addListener: (fn) => { listeners.committed = fn; } } },
    tabs: {
      onRemoved: { addListener: (fn) => { listeners.tabRemoved = fn; } },
      update: async (tabId, {url}) => { updates.push({tabId,url}); return {id:tabId,url}; },
      get: async tabId => ({id:tabId,url:tabUrls.get(tabId)})
    },
    storage: {
      local: {
        setAccessLevel: async ({ accessLevel }) => { localAccessLevel = accessLevel; },
        get: async (keys) => getEntries(local, keys),
        set: async (entries) => { Object.entries(entries).forEach(([k, v]) => local.set(k, v)); }
      },
      session: {
        get: async (keys) => getEntries(session, keys),
        set: async (entries) => { Object.entries(entries).forEach(([k, v]) => session.set(k, v)); },
        remove: async (keys) => {
          for (const key of Array.isArray(keys) ? keys : [keys]) session.delete(key);
        }
      }
    }
  };

  vm.runInNewContext(source, {
    chrome,
    crypto: webcrypto,
    fetch: async (url) => {
      assert.equal(url, chrome.runtime.getURL("config.json"));
      return { ok: !missingConfig, json: async () => config };
    },
    URL,
    Uint8Array,
    console: { error() {} },
    Date: class extends Date { static now() { return now; } },
    setTimeout: (callback) => setImmediate(callback)
  });

  const target = ({ q = "test prompt", token = SECRET } = {}) =>
    `https://gemini.google.com/u/1/app?q=${encodeURIComponent(q)}&autosend=${token}`;

  async function nav({
    tabId = 1,
    documentId = "document-a",
    frameId = 0,
    transitionType = "keyword",
    transitionQualifiers = [],
    q = "test prompt",
    token = SECRET,
    url = target({ q, token })
  } = {}) {
    if(frameId===0) {tabUrls.set(tabId,url); documents.set(tabId,documentId);}
    await listeners.committed({ tabId, documentId, frameId, transitionType, transitionQualifiers, url });
  }

  function message({
    type = "autosend-approval",
    tabId = 1,
    documentId = "document-a",
    frameId = 0,
    senderId = id,
    senderUrl = target()
  } = {}) {
    return new Promise((resolve) => {
      const keepAlive = listeners.message(
        { type },
        { id: senderId, tab: { id: tabId }, documentId, frameId, url: senderUrl },
        resolve
      );
      if (!keepAlive) resolve({ approved: false });
    });
  }

  return {
    nav,
    message,
    updates,
    setTabUrl: (tabId,url) => tabUrls.set(tabId,url),
    install: (reason) => listeners.installed({ reason }),
    closeTab: (tabId) => listeners.tabRemoved(tabId),
    advance: (ms) => { now += ms; },
    getSecret: () => local.get("autosendSecret"),
    getOptionsOpened: () => optionsOpened,
    getLocalAccessLevel: () => localAccessLevel,
    getSessionKeys: () => [...session.keys()],
    getSetupUrl: () => message({ type: "autosend-get-setup", senderUrl: chrome.runtime.getURL("options.html") })
  };
}

test("generates a 128-bit secret automatically and opens one-time setup", async () => {
  const worker = makeWorker({ secret: null });
  await worker.install("install");
  assert.match(worker.getSecret(), /^[0-9a-f]{32}$/);
  assert.equal(worker.getOptionsOpened(), 1);
  assert.equal(worker.getLocalAccessLevel(), "TRUSTED_CONTEXTS");

  const setup = await worker.getSetupUrl();
  assert.equal(setup.urls[0].url, `https://gemini.google.com/u/1/app?q=%s&autosend=${worker.getSecret()}`);
});

test("upgrade from autosend=1 opens setup only when a new secret is needed", async () => {
  const worker = makeWorker({ secret: null });
  await worker.install("update");
  assert.equal(worker.getOptionsOpened(), 1);
  await worker.install("update");
  assert.equal(worker.getOptionsOpened(), 1);
});

test("an existing secret survives updates without reopening setup", async () => {
  const worker = makeWorker();
  await worker.install("update");
  assert.equal(worker.getSecret(), SECRET);
  assert.equal(worker.getOptionsOpened(), 0);
});

test("an omnibox keyword navigation is approved exactly once", async () => {
  const worker = makeWorker();
  await worker.nav({ q: "send this" });
  const first = await worker.message();
  const replay = await worker.message();
  assert.equal(first.approved, true);
  assert.equal(first.query, "send this");
  assert.equal(replay.approved, false);
});

test("allows generated omnibox navigations", async () => {
  const worker = makeWorker();
  await worker.nav({ transitionType: "generated" });
  assert.equal((await worker.message()).approved, true);
});

test("allows Dia's typed omnibox site-search navigation", async () => {
  // Dia's recorded history transition: typed + from_address_bar.
  const worker = makeWorker();
  await worker.nav({ transitionType: "typed", transitionQualifiers: ["from_address_bar"], q: "hi" });
  const approved = await worker.message();
  assert.equal(approved.approved, true);
  assert.equal(approved.query, "hi");
  assert.equal((await worker.message()).approved, false);
});

test("does not approve typed navigations without an address-bar qualifier", async () => {
  const worker = makeWorker();
  await worker.nav({ transitionType: "typed" });
  assert.equal((await worker.message()).approved, false);
});

test("rejects redirect navigations even if tagged as typed or keyword", async () => {
  for (const transitionType of ["typed", "keyword", "generated"]) {
    for (const qualifier of ["client_redirect", "server_redirect"]) {
      const worker = makeWorker();
      await worker.nav({
        transitionType,
        transitionQualifiers: transitionType === "typed" ? ["from_address_bar", qualifier] : [qualifier]
      });
      assert.equal((await worker.message()).approved, false, `${transitionType}: ${qualifier}`);
    }
  }
});

test("rejects links, redirects, reloads and non-omnibox navigations even with the secret", async () => {
  for (const transitionType of ["link", "reload", "form_submit", "auto_bookmark", "keyword_generated"]) {
    const worker = makeWorker();
    await worker.nav({ transitionType });
    assert.equal((await worker.message()).approved, false, transitionType);
  }
});

test("rejects missing or incorrect secrets, blank queries and duplicate parameters", async () => {
  const cases = [
    { token: "1" },
    { token: "12345678901234567890123456789012" },
    { q: "   " },
    { url: `https://gemini.google.com/u/1/app?q=hello&autosend=${SECRET}&autosend=${SECRET}` },
    { url: `https://gemini.google.com/u/1/app?q=hello&q=override&autosend=${SECRET}` },
    { url: `https://gemini.google.com/u/1/appc/old?q=hello&autosend=${SECRET}` },
    { url: `http://gemini.google.com/u/1/app?q=hello&autosend=${SECRET}` }
  ];
  for (const config of cases) {
    const worker = makeWorker();
    await worker.nav(config);
    assert.equal((await worker.message()).approved, false, JSON.stringify(config));
  }
});

test("approval cannot be transferred to another document in the same tab", async () => {
  const worker = makeWorker();
  await worker.nav({ documentId: "approved-document" });
  assert.equal((await worker.message({ documentId: "attacker-document" })).approved, false);
  assert.equal((await worker.message({ documentId: "approved-document" })).approved, true);
});

test("approval is never available to subframes, other origins or missing document IDs", async () => {
  const worker = makeWorker();
  await worker.nav();
  assert.equal((await worker.message({ frameId: 1 })).approved, false);
  assert.equal((await worker.message({ senderUrl: "https://example.com/" })).approved, false);
  assert.equal((await worker.message({ senderId: "different-extension" })).approved, false);
  assert.equal((await worker.message({ documentId: null })).approved, false);
  assert.equal((await worker.message()).approved, true);
});

test("parallel requests cannot consume the same approval twice", async () => {
  const worker = makeWorker();
  await worker.nav();
  const results = await Promise.all([worker.message(), worker.message()]);
  assert.equal(results.filter((result) => result.approved).length, 1);
});

test("approvals expire and are removed after 30 seconds", async () => {
  const worker = makeWorker();
  await worker.nav();
  worker.advance(30001);
  assert.equal((await worker.message()).approved, false);
  assert.equal(worker.getSessionKeys().length, 0);
});

test("content script can request authorization before onCommitted finishes", async () => {
  const worker = makeWorker();
  const pending = worker.message();
  await worker.nav();
  assert.equal((await pending).approved, true);
});

test("closing a tab removes only that tab's pending approvals", async () => {
  const worker = makeWorker();
  await worker.nav({ tabId: 1 });
  await worker.nav({ tabId: 2 });
  await worker.closeTab(1);
  assert.equal(worker.getSessionKeys().length, 1);
  assert.equal((await worker.message({ tabId: 1 })).approved, false);
  assert.equal((await worker.message({ tabId: 2 })).approved, true);
});

test("setup secret is never returned to ordinary Gemini content scripts", async () => {
  const worker = makeWorker();
  const attempt = await worker.message({ type: "autosend-get-setup" });
  assert.equal(attempt.urls, undefined);
});

const CLEAN_DEV = "https://gemini.google.com/u/1/devmode";
const CLEAN_APP = "https://gemini.google.com/u/1/app";
const DIRTY_DEV = CLEAN_DEV + `?connector=gc&q=hello&autosend=${SECRET}`;

test("developer shortcut transfers approval only to the next clean document", async () => {
  const worker = makeWorker();
  await worker.nav({ url: DIRTY_DEV });
  assert.deepEqual(worker.updates.map(x => x.url), [CLEAN_DEV]);
  assert.equal((await worker.message()).approved, false);
  await worker.nav({ url: CLEAN_DEV, documentId: "clean", transitionType: "link" });
  const reply = await worker.message({documentId:"clean",senderUrl:CLEAN_DEV});
  assert.equal(reply.approved, true);
  assert.equal(reply.connector, "Clodex");
  assert.equal(reply.query, "hello");
  assert.equal(reply.restartAllowed,true);
  assert.equal((await worker.message({documentId:"clean",senderUrl:CLEAN_DEV})).approved,false);
});

test("clean developer navigation without a shortcut never receives approval", async () => {
  const worker = makeWorker();
  await worker.nav({url:CLEAN_DEV});
  assert.equal((await worker.message({senderUrl:CLEAN_DEV})).approved,false);
  assert.equal(worker.updates.length,0);
});

test("handoff is tab-bound, expires, and is invalidated by an unrelated next document", async () => {
  for (const mode of ["other-tab","expired","unrelated","redirect","dirty"]) {
    const worker=makeWorker();
    await worker.nav({url:DIRTY_DEV});
    if(mode==="expired") worker.advance(10001);
    if(mode==="unrelated") await worker.nav({url:"https://example.com/",documentId:"other",transitionType:"link"});
    await worker.nav({url:mode==="dirty"?CLEAN_DEV+"?extra=1":CLEAN_DEV,documentId:"clean",tabId:mode==="other-tab"?2:1,transitionType:"link",transitionQualifiers:mode==="redirect"?["server_redirect"]:[]});
    assert.equal((await worker.message({documentId:"clean",tabId:mode==="other-tab"?2:1,senderUrl:CLEAN_DEV})).approved,false,mode);
  }
});

test("restored app can request exactly one authorized clean restart after exit", async () => {
  const worker=makeWorker();
  await worker.nav({url:DIRTY_DEV});
  await worker.nav({url:CLEAN_DEV,documentId:"clean",transitionType:"link"});
  assert.equal((await worker.message({documentId:"clean",senderUrl:CLEAN_DEV})).restartAllowed,true);
  worker.setTabUrl(1,CLEAN_APP);
  const restart=await worker.message({type:"autosend-restart-devmode",documentId:"clean",senderUrl:CLEAN_APP});
  assert.equal(restart.ok,true);
  assert.equal((await worker.message({type:"autosend-restart-devmode",documentId:"clean",senderUrl:CLEAN_APP})).ok,false);
  await worker.nav({url:CLEAN_DEV,documentId:"restarted",transitionType:"link"});
  const reply=await worker.message({documentId:"restarted",senderUrl:CLEAN_DEV});
  assert.equal(reply.approved,true);
  assert.equal(reply.query,"hello");
  assert.equal(reply.restartAllowed,false);
  assert.equal(worker.updates.length,2);
});

test("restart is refused before actual exit or without an approved document", async () => {
  const worker=makeWorker();
  await worker.nav({url:DIRTY_DEV});
  await worker.nav({url:CLEAN_DEV,documentId:"clean",transitionType:"link"});
  await worker.message({documentId:"clean",senderUrl:CLEAN_DEV});
  assert.equal((await worker.message({type:"autosend-restart-devmode",documentId:"other",senderUrl:CLEAN_DEV})).ok,false);
  assert.equal((await worker.message({type:"autosend-restart-devmode",documentId:"clean",senderUrl:CLEAN_DEV})).ok,false);
  assert.equal(worker.updates.length,1);
});

test("rejects unknown, missing, duplicate, or misplaced connector parameters", async () => {
  for (const [route, extra] of [["devmode", ""], ["devmode", "&connector=unknown"], ["devmode", "&connector=gc&connector=search"], ["app", "&connector=gc"]]) {
    const worker = makeWorker();
    await worker.nav({ url: `https://gemini.google.com/u/1/${route}?q=hello&autosend=${SECRET}${extra}` });
    assert.equal((await worker.message()).approved, false);
  }
});

test("setup generates five independent site search URLs", async () => {
  const worker = makeWorker();
  const { urls } = await worker.getSetupUrl();
  assert.equal(urls.length, 5);
  assert.equal(urls.map(x => x.shortcut).join(","), "g,gc,docs,notes,search");
  assert.ok(urls.every(x => x.url.includes(`q=%s&autosend=${SECRET}`)));
});

test("custom account, connector and model are authorized through the clean handoff and restart", async () => {
  const model = { name: "Hydrogen", label: "Quick response", subtitle: "4 Hydrogen", effort: null, effortSubtitle: "" };
  const config = { accountIndex: 0, normal: { shortcut: "gem", model: null }, connectors: { work: { name: "My Work App", model } } };
  const worker = makeWorker({ config });
  const setup = await worker.getSetupUrl();
  assert.equal(setup.accountIndex, 0);
  assert.equal(setup.urls.map(x => x.shortcut).join(","), "gem,work");
  assert.ok(setup.urls[0].url.includes("/u/0/app?q=%s&autosend="));
  assert.ok(setup.urls[1].url.includes("/u/0/devmode?connector=work&q=%s&autosend="));
  await worker.nav();
  assert.equal((await worker.message()).approved, false);
  const clean = "https://gemini.google.com/u/0/devmode";
  await worker.nav({url: clean + "?connector=work&q=hello&autosend=" + SECRET});
  assert.equal(worker.updates[0].url, clean);
  await worker.nav({url: clean, documentId:"clean",transitionType:"link"});
  const reply = await worker.message({documentId:"clean",senderUrl:clean});
  assert.equal(reply.accountIndex, 0);
  assert.equal(reply.connector, "My Work App");
  assert.equal(JSON.stringify(reply.model), JSON.stringify(model));
  worker.setTabUrl(1, "https://gemini.google.com/u/0/app");
  assert.equal((await worker.message({type:"autosend-restart-devmode",documentId:"clean",senderUrl:"https://gemini.google.com/u/0/app"})).ok,true);
  await worker.nav({url:clean,documentId:"new",transitionType:"link"});
  const restarted = await worker.message({documentId:"new",senderUrl:clean});
  assert.equal(restarted.restartAllowed,false);
  assert.equal(JSON.stringify(restarted.model), JSON.stringify(model));
});

test("missing or invalid config fails closed and shows an actionable setup error", async () => {
  for (const settings of [{missingConfig:true},{config:{...defaults,accountIndex:-1}},{config:{...defaults,normal:{shortcut:"gc",model:null}}},{config:{...defaults,connectors:{bad:{name:"Bad",model:{name:"Neon"}}}}}]) {
    const worker = makeWorker(settings);
    await worker.nav();
    assert.equal((await worker.message()).approved,false);
    assert.match((await worker.getSetupUrl()).error,/config.json/);
    assert.equal(worker.updates.length,0);
  }
});

test("normal shortcut model policy can preserve the existing selection", async () => {
  const worker=makeWorker({config:{...defaults,normal:{shortcut:"g",model:null}}});
  await worker.nav();
  const reply=await worker.message();
  assert.equal(reply.approved,true);
  assert.equal(reply.model,null);
});

test("configured shortcut URL templates remain byte-for-byte compatible", async () => {
  const worker=makeWorker();
  const {urls}=await worker.getSetupUrl();
  const expected=["https://gemini.google.com/u/1/app?q=%s&autosend="+SECRET,
    ...["gc","docs","notes","search"].map(key=>"https://gemini.google.com/u/1/devmode?connector="+key+"&q=%s&autosend="+SECRET)];
  assert.equal(JSON.stringify(urls.map(x=>x.url)),JSON.stringify(expected));
});
test("aliases can target the same connector with different policies", async () => {
  const worker=makeWorker({config:{...defaults,connectors:{gc:defaults.connectors.gc,fast:{name:"Clodex",model:null}}}});
  const {urls}=await worker.getSetupUrl();
  assert.equal(urls.length,3);
  await worker.nav({url:DIRTY_DEV.replace("connector=gc","connector=fast")});
  await worker.nav({url:CLEAN_DEV,documentId:"clean",transitionType:"link"});
  const reply=await worker.message({documentId:"clean",senderUrl:CLEAN_DEV});
  assert.equal(reply.connector,"Clodex");
  assert.equal(reply.model,null);
});
