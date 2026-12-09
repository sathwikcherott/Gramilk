import { DEFAULT_SETTINGS, endpointPermission, getSettings, hasBuiltInEndpointPermission, parseEndpoint, saveSettings } from "../shared/settings";
import type { Settings } from "../shared/types";
import type { CorrectionScore } from "../shared/correction-score";
import type { DeviceSyncStatus } from "../background/device-sync";

const form = document.querySelector<HTMLFormElement>("#settings-form")!;
const result = document.querySelector<HTMLElement>("#result")!;
const fields = form.elements as unknown as Record<string, HTMLInputElement | HTMLSelectElement>;
function read(): Settings { return { provider: fields.provider.value as Settings["provider"], endpoint: fields.endpoint.value.trim(), model: fields.model.value.trim(), apiKey: fields.apiKey.value, cloudConsent: (fields.cloudConsent as HTMLInputElement).checked }; }
function display(settings: Settings): void { fields.provider.value = settings.provider; fields.endpoint.value = settings.endpoint; fields.model.value = settings.model; fields.apiKey.value = settings.apiKey; (fields.cloudConsent as HTMLInputElement).checked = settings.cloudConsent; }
async function respond(message: { type: "testConnection"; settings: Settings }): Promise<{ message?: string; error?: string }> { return chrome.runtime.sendMessage(message); }
async function ensureEndpointPermission(settings: Settings): Promise<boolean> {
  const url = parseEndpoint(settings.endpoint);
  return hasBuiltInEndpointPermission(url) || chrome.permissions.request(endpointPermission(url));
}
void getSettings().then(display).catch(() => display(DEFAULT_SETTINGS));
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const settings = read();
  try {
    if (!(await ensureEndpointPermission(settings))) {
      result.textContent = "Permission was not granted for this endpoint.";
      return;
    }
    await saveSettings(settings);
    result.textContent = "Settings saved locally.";
  } catch (error) {
    result.textContent = error instanceof Error ? error.message : "Couldn’t save settings.";
  }
});
document.querySelector<HTMLButtonElement>("#test")!.addEventListener("click", async () => {
  result.textContent = "Testing…";
  const settings = read();
  try {
    if (!(await ensureEndpointPermission(settings))) {
      result.textContent = "Permission was not granted for this endpoint.";
      return;
    }
    const response = await respond({ type: "testConnection", settings });
    result.textContent = response.error ?? response.message ?? "No response.";
  } catch (error) {
    result.textContent = error instanceof Error ? error.message : "Couldn’t test this connection.";
  }
});

const historyTotal = document.querySelector<HTMLElement>("#history-total")!;
const historyList = document.querySelector<HTMLElement>("#history-days")!;
const historyMessage = document.querySelector<HTMLElement>("#history-message")!;
function showHistory(score: CorrectionScore): void {
  if (typeof score.total !== "number") return;
  historyTotal.textContent = score.total.toLocaleString();
  const days = Object.entries(score.days).sort(([a], [b]) => b.localeCompare(a)).slice(0, 30);
  historyMessage.textContent = days.length ? "" : "No words corrected yet.";
  historyList.replaceChildren(...days.map(([day, count]) => {
    const row = document.createElement("li");
    const date = document.createElement("time");
    date.dateTime = day;
    date.textContent = new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
    const total = document.createElement("strong");
    total.textContent = count.toLocaleString();
    row.append(date, total);
    return row;
  }));
}
function refreshHistory(): void {
  void chrome.runtime.sendMessage({ type: "getCorrectionScore" }).then(showHistory)
    .catch(() => { historyMessage.textContent = "Couldn’t load the correction history."; });
}
refreshHistory();
chrome.storage.onChanged.addListener((changes, area) => {
  if ((area === "local" && changes["gramilk:correction-score"]) ||
      (area === "sync" && Object.keys(changes).some((key) => key.startsWith("gramilk:v1:score:")))) {
    refreshHistory();
  }
});

const syncToggle = document.querySelector<HTMLInputElement>("#device-sync")!;
const syncNow = document.querySelector<HTMLButtonElement>("#sync-now")!;
const syncMessage = document.querySelector<HTMLElement>("#sync-message")!;
let syncBusy = false;
let syncEnabled = false;
function showSync(status: DeviceSyncStatus): void {
  syncToggle.checked = syncEnabled = status.enabled;
  syncToggle.disabled = syncBusy;
  syncNow.disabled = syncBusy || !status.enabled;
  syncMessage.textContent = status.error || (status.enabled
    ? "On. Edge handles transfer between signed-in devices."
    : "Off on this device.");
}
async function refreshSyncStatus(): Promise<void> {
  try {
    const status = await chrome.runtime.sendMessage({ type: "getDeviceSyncStatus" });
    if (typeof status?.enabled !== "boolean") throw new Error();
    if (!syncBusy) showSync(status);
  } catch {
    syncMessage.textContent = "Couldn’t load device sync.";
  }
}
async function changeSync(message: { type: "setDeviceSync"; enabled: boolean } | { type: "syncDevicesNow" }): Promise<void> {
  syncBusy = true;
  syncToggle.disabled = syncNow.disabled = true;
  syncMessage.textContent = "Updating browser sync…";
  try {
    const status = await chrome.runtime.sendMessage(message);
    if (typeof status?.enabled !== "boolean") throw new Error();
    syncBusy = false;
    showSync(status);
    refreshHistory();
  } catch {
    syncBusy = false;
    showSync({ enabled: syncEnabled, error: "Couldn’t update device sync." });
    await refreshSyncStatus();
  }
}
syncToggle.onchange = () => { void changeSync({ type: "setDeviceSync", enabled: syncToggle.checked }); };
syncNow.onclick = () => { void changeSync({ type: "syncDevicesNow" }); };
void refreshSyncStatus();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes["gramilk:device-sync-status"] && !syncBusy) void refreshSyncStatus();
});

const glossaryForm = document.querySelector<HTMLFormElement>("#glossary-form")!;
const glossaryInput = document.querySelector<HTMLTextAreaElement>("#glossary")!;
const glossaryResult = document.querySelector<HTMLElement>("#glossary-result")!;
let glossaryDirty = false;
glossaryInput.addEventListener("input", () => { glossaryDirty = true; });
function refreshGlossary(): void {
  void chrome.runtime.sendMessage({ type: "writingOptions" }).then(({ preferences }) => {
    if (preferences?.glossary && !glossaryDirty) {
      glossaryInput.value = Object.entries(preferences.glossary).map(([term, meaning]) => `${term} = ${meaning}`).join("\n");
    }
  }).catch(() => { glossaryResult.textContent = "Couldn’t load the glossary."; });
}
refreshGlossary();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes["gramilk:writing-preferences"] && !glossaryDirty) refreshGlossary();
});
glossaryForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const entries: [string, string][] = [];
  for (const line of glossaryInput.value.split("\n")) {
    if (!line.trim()) continue;
    const separator = line.indexOf("=");
    const term = line.slice(0, separator).trim();
    const meaning = line.slice(separator + 1).trim();
    if (separator < 1 || !term || term.length > 80 || !meaning || meaning.length > 600) {
      glossaryResult.textContent = "Use term = definition on every nonempty line.";
      return;
    }
    entries.push([term, meaning]);
  }
  if (entries.length > 100) {
    glossaryResult.textContent = "Keep the glossary to 100 terms or fewer.";
    return;
  }
  try {
    const submitted = glossaryInput.value;
    const response = await chrome.runtime.sendMessage({
      type: "updateWritingOptions", patch: { glossary: Object.fromEntries(entries) },
    });
    glossaryResult.textContent = response.error ?? "Glossary saved.";
    if (!response.error && glossaryInput.value === submitted) {
      glossaryDirty = false;
      refreshGlossary();
    }
  } catch {
    glossaryResult.textContent = "Couldn’t save the glossary.";
  }
});
