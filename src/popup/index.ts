const correct = document.querySelector<HTMLButtonElement>("#correct")!;
const statusBadge = document.querySelector<HTMLElement>("#status")!;
const state = document.querySelector<HTMLElement>("#page-state")!;

async function init(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url?.startsWith("http")) { state.textContent = "Open a regular website with a text field."; statusBadge.textContent = "Unavailable"; return; }
  state.textContent = "Focus a supported text field, then correct it."; statusBadge.textContent = "Ready"; correct.disabled = false;
  correct.onclick = async () => { await chrome.tabs.sendMessage(tab.id!, { type: "correctFocused" }).catch(() => undefined); window.close(); };
}
void init();
