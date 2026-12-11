"use strict";
const status = document.querySelector("#status");
chrome.runtime.sendMessage({ type: "autosend-get-setup" }).then(reply => {
  if (!Array.isArray(reply?.urls)) throw new Error(reply?.error || "No setup URLs");
  for (const { name, shortcut, url } of reply.urls) {
    const label = document.createElement("label");
    label.htmlFor = shortcut; label.textContent = `${name} (${shortcut})`;
    const row = document.createElement("div"); row.className = "row";
    const input = document.createElement("input"); input.id = shortcut; input.readOnly = true; input.value = url;
    const button = document.createElement("button"); button.textContent = "Copy URL";
    button.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(url); status.textContent = `Copied ${shortcut}.`; }
      catch (_) { input.focus(); input.select(); status.textContent = "Copy the selected URL."; }
    });
    row.append(input, button); document.querySelector("#urls").append(label, row);
  }
  status.textContent = "Google account slot " + reply.accountIndex + ". Add the shortcuts you want, then type a shortcut + Space + your prompt.";
}).catch(error => { status.textContent = error.message || "Could not generate setup. Check config.json and reload the extension."; });
