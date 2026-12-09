import { isSensitiveInput, isSensitiveSite } from "../shared/privacy";
import { correctionSuggestions, type Suggestion } from "../shared/suggestions";
import type { CorrectionResult } from "../shared/types";
import { measureFormRanges } from "./form-ranges";
import { richText } from "./rich-text";
import { writingContext } from "../shared/writing-context";
import { wordsCorrected } from "./word-count";
import type { CorrectionScore } from "../shared/correction-score";
import type { Language, WritingPreferences } from "../shared/writing-preferences";

type SupportedEditor = HTMLInputElement | HTMLTextAreaElement | HTMLElement;
type EditorState = { editor: SupportedEditor; snapshot: string; suggestions: Suggestion[]; selected: number; request: number; status?: string; error?: boolean; timer?: number; badge?: HTMLButtonElement; panel?: HTMLElement; settingsOpen?: boolean; suppressAutoOpen?: boolean };
let state: EditorState | null = null;
let applying = false;
let dockSide: "left" | "right" = "right";
const highlightName = "writing-assistant-errors";
let inlineLayer: HTMLDivElement | undefined;
let inlineHits: { index: number; rect: DOMRect }[] = [];
const sitePreferenceKey = `gramilk:check-site:${location.hostname}`;
const pausedMessage = "Writing checks are paused on this site.";
let siteChecksEnabled: boolean | undefined;
let pageWords = 0;
let totalWords: number | undefined;
let writingOptions: { preferences: WritingPreferences; languages: Record<Language, string>; shortcut: string } | undefined;

function supported(element: Element | null): element is SupportedEditor { if (!element || isSensitiveSite(location.hostname) || isSensitiveInput(element)) return false; if (element instanceof HTMLTextAreaElement) return !element.disabled && !element.readOnly; if (element instanceof HTMLInputElement) return ["text", "search"].includes(element.type) && !element.disabled && !element.readOnly; return element instanceof HTMLElement && element.isContentEditable; }
function textOf(editor: SupportedEditor): string {
  return editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement ? editor.value : richText(editor).text;
}
function send(message: unknown): Promise<any> { return chrome.runtime.sendMessage(message); }
function refreshHighlights(current: EditorState): void {
  const { editor, suggestions } = current;
  inlineLayer?.replaceChildren();
  inlineHits = [];
  if (!suggestions.length) {
    CSS.highlights?.delete(highlightName);
    return;
  }
  const formControl = editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement;
  const projection = formControl ? null : richText(editor);
  const ranges = projection ? suggestions.map((item) => projection.range(item.start, item.end)) : [];
  const native = !formControl && typeof Highlight !== "undefined" && Boolean(CSS.highlights);
  if (native) {
    CSS.highlights.set(highlightName, new Highlight(...ranges.filter((range): range is Range => Boolean(range))));
  }
  const groups = formControl ? measureFormRanges(editor, suggestions) : ranges.map((range) => Array.from(range?.getClientRects() ?? []));
  const box = editor.getBoundingClientRect();
  groups.forEach((rects, index) => {
    for (const rect of rects) {
      const left = Math.max(box.left, rect.left);
      const right = Math.min(box.right, Math.max(rect.right, rect.left + 4));
      const top = Math.max(box.top, rect.top);
      const bottom = Math.min(box.bottom, rect.bottom);
      if (right <= left || bottom <= top) continue;
      inlineHits.push({ index, rect: new DOMRect(left, top, right - left, bottom - top) });
      if (native && rect.width) continue;
      const underline = document.createElement("span");
      underline.className = "wa-inline-underline";
      underline.style.left = `${left}px`;
      underline.style.top = `${bottom - 2}px`;
      underline.style.width = `${right - left}px`;
      if (!inlineLayer) {
        inlineLayer = document.createElement("div");
        inlineLayer.setAttribute("aria-hidden", "true");
        document.body.append(inlineLayer);
      }
      inlineLayer.append(underline);
    }
  });
}
const gutter = 8;

function clampPosition(position: number, extent: number, viewport: number): number {
  return Math.max(gutter, Math.min(position, viewport - extent - gutter));
}

function placePanel(current: EditorState): void {
  const { badge, panel } = current;
  if (!badge || !panel?.isConnected) return;
  const anchor = badge.getBoundingClientRect();
  const left = dockSide === "left" ? anchor.left : anchor.right - panel.offsetWidth;
  const below = anchor.bottom + gutter;
  const above = anchor.top - panel.offsetHeight - gutter;
  const top = above >= gutter ? above : below;
  panel.style.left = `${clampPosition(left, panel.offsetWidth, innerWidth)}px`;
  panel.style.top = `${clampPosition(top, panel.offsetHeight, innerHeight)}px`;
}

function placeAssistant(current: EditorState): void {
  const { badge, editor } = current;
  if (!badge || badge.classList.contains("wa-dragging")) return;
  const rect = editor.getBoundingClientRect();
  const width = badge.offsetWidth;
  const inset = Math.min(gutter, Math.max(0, rect.width - width));
  const left = dockSide === "left" ? rect.left + inset : rect.right - width - inset;
  const top = rect.bottom - badge.offsetHeight - Math.min(gutter, Math.max(0, rect.height - badge.offsetHeight));
  badge.style.left = `${clampPosition(left, width, innerWidth)}px`;
  badge.style.top = `${clampPosition(top, badge.offsetHeight, innerHeight)}px`;
  placePanel(current);
}

function enableDockDragging(handle: HTMLElement, current: EditorState): void {
  let pointer: { id: number; x: number; y: number; left: number; top: number } | undefined;
  let tracking: AbortController | undefined;
  let dragged = false;
  handle.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0 || !current.badge) return;
    const rect = current.badge.getBoundingClientRect();
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top };
    dragged = false;
    tracking?.abort();
    tracking = new AbortController();
    const options = { capture: true, signal: tracking.signal };
    window.addEventListener("pointermove", move, options);
    window.addEventListener("pointerup", end, options);
    window.addEventListener("pointercancel", end, options);
    window.addEventListener("blur", cancel, options);
  });
  function move(event: PointerEvent): void {
    const badge = current.badge;
    if (!pointer || pointer.id !== event.pointerId || !badge) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    if (!dragged && Math.hypot(dx, dy) < 6) return;
    dragged = true;
    badge.classList.add("wa-dragging");
    badge.style.left = `${clampPosition(pointer.left + dx, badge.offsetWidth, innerWidth)}px`;
    badge.style.top = `${clampPosition(pointer.top + dy, badge.offsetHeight, innerHeight)}px`;
    placePanel(current);
  }
  function cancel(): void {
    pointer = undefined;
    tracking?.abort();
    current.badge?.classList.remove("wa-dragging");
    if (state === current) placeAssistant(current);
  }
  function end(event: PointerEvent): void {
    if (!pointer || pointer.id !== event.pointerId) return;
    const badge = current.badge;
    if (dragged && badge && event.type === "pointerup") {
      const rect = current.editor.getBoundingClientRect();
      const anchor = badge.getBoundingClientRect();
      dockSide = anchor.left + anchor.width / 2 < rect.left + rect.width / 2 ? "left" : "right";
    }
    cancel();
  }
  handle.addEventListener("click", (event) => {
    if (dragged && event.detail !== 0) event.stopImmediatePropagation();
  }, true);
}
function removeUi(): void {
  state?.badge?.remove();
  state?.panel?.remove();
  inlineLayer?.replaceChildren();
  inlineHits = [];
  CSS.highlights?.delete(highlightName);
}
function invalidate(): void { if (!state) return; window.clearTimeout(state.timer); state.request++; removeUi(); state = null; }
function text(value: string): Text { return document.createTextNode(value); }
function brandMark(className: string): HTMLSpanElement {
  const frame = document.createElement("span");
  frame.className = className;
  frame.setAttribute("aria-hidden", "true");
  const image = document.createElement("img");
  image.alt = "";
  image.draggable = false;
  image.src = chrome.runtime.getURL("icons/gramilk-48.png");
  image.addEventListener("error", () => { frame.textContent = "G"; }, { once: true });
  frame.append(image);
  return frame;
}
function updateUi(current: EditorState): void {
  const wasOpen = current.panel?.isConnected;
  render(current);
  if (wasOpen && !current.settingsOpen) renderPanel(current);
}

function render(current: EditorState): void {
  refreshHighlights(current);
  if (!current.badge) {
    const badge = document.createElement("button");
    badge.type = "button";
    badge.className = "wa-badge";
    const mark = brandMark("wa-badge-mark");
    const count = document.createElement("span");
    count.className = "wa-badge-count";
    badge.append(mark, count);
    badge.addEventListener("mousedown", (event) => event.preventDefault());
    enableDockDragging(badge, current);
    badge.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      dockSide = event.key === "ArrowLeft" ? "left" : "right";
      placeAssistant(current);
    });
    badge.onclick = () => {
      if (current.panel?.isConnected) closePanel(current);
      else renderPanel(current);
    };
    document.body.append(badge);
    current.badge = badge;
  }
  const count = current.badge.lastElementChild as HTMLElement;
  count.hidden = Boolean(current.status);
  count.style.display = current.status ? "none" : "";
  count.textContent = String(current.suggestions.length);
  count.style.background = current.suggestions.length ? "" : "#667085";
  const label = current.status ? `Gramilk: ${current.status}` : `Gramilk: ${current.suggestions.length} writing suggestions`;
  current.badge.setAttribute("aria-label", label);
  current.badge.title = label;
  placeAssistant(current);
}
function closePanel(current: EditorState, returnFocus = false): void {
  current.panel?.remove();
  current.panel = undefined;
  current.settingsOpen = false;
  current.suppressAutoOpen = true;
  if (returnFocus) current.badge?.focus({ preventScroll: true });
}

function openPanel(current: EditorState, label: string): HTMLElement {
  current.panel?.remove();
  const panel = document.createElement("section");
  panel.className = "wa-review";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", label);
  current.panel = panel;
  return panel;
}

function panelButton(label: string, icon: string, action: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "wa-icon";
  button.textContent = icon;
  button.setAttribute("aria-label", label);
  button.title = label;
  button.onclick = action;
  return button;
}

function statsSection(): HTMLElement {
  const section = document.createElement("section");
  section.className = "wa-setting-section";
  const title = document.createElement("h3");
  title.textContent = "Words corrected";
  const scores = document.createElement("div");
  scores.className = "wa-score";
  for (const [label, value] of [["On this page", pageWords], ["In total", totalWords]] as const) {
    const cell = document.createElement("div");
    const number = document.createElement("strong");
    number.textContent = value?.toLocaleString() ?? "—";
    number.dataset.score = label;
    cell.append(text(label), number);
    scores.append(cell);
  }
  section.append(title, scores);
  return section;
}

function updateScoreDisplay(score: CorrectionScore): void {
  if (typeof score.total !== "number") return;
  totalWords = score.total;
  for (const [label, value] of [["On this page", pageWords], ["In total", totalWords]] as const) {
    const entry = state?.panel?.querySelector<HTMLElement>(`[data-score="${label}"]`);
    if (entry) entry.textContent = value.toLocaleString();
  }
}

function recordWords(original: string, replacement: string): void {
  const words = wordsCorrected(original, replacement);
  if (!words) return;
  pageWords += words;
  void send({ type: "recordCorrection", words }).then(updateScoreDisplay).catch(() => undefined);
}

async function writePreference(patch: Partial<WritingPreferences>): Promise<void> {
  const result = await send({ type: "updateWritingOptions", patch });
  if (!result.preferences) throw new Error(result.error || "Couldn’t save this preference.");
  if (writingOptions) writingOptions.preferences = result.preferences;
}

function optionToggle(label: string, checked: boolean, change: (enabled: boolean) => Promise<void>, status: HTMLElement): HTMLElement {
  const row = document.createElement("label");
  row.className = "wa-setting-row";
  const toggle = document.createElement("input");
  toggle.type = "checkbox";
  toggle.className = "wa-site-switch";
  toggle.setAttribute("role", "switch");
  toggle.checked = checked;
  toggle.onchange = async () => {
    const enabled = toggle.checked;
    toggle.disabled = true;
    try {
      await change(enabled);
      status.textContent = "";
    } catch (error) {
      toggle.checked = !enabled;
      status.textContent = error instanceof Error ? error.message : "Couldn’t save this preference.";
    } finally {
      toggle.disabled = false;
    }
  };
  row.append(text(label), toggle);
  return row;
}

function settingSection(title: string, ...children: HTMLElement[]): HTMLElement {
  const section = document.createElement("section");
  section.className = "wa-setting-section";
  const heading = document.createElement("h3");
  heading.textContent = title;
  section.append(heading, ...children);
  return section;
}

function writingSections(message: HTMLElement): HTMLElement[] {
  if (!writingOptions) return [];
  const { preferences, languages, shortcut } = writingOptions;
  const choices = document.createElement("details");
  const summary = document.createElement("summary");
  const updateLabel = () => {
    summary.textContent = `Preferred languages · ${writingOptions?.preferences.languages.map((code) => languages[code]).join(", ")}`;
  };
  updateLabel();
  const list = document.createElement("div");
  list.className = "wa-language-list";
  for (const [code, name] of Object.entries(languages) as [Language, string][]) {
    list.append(optionToggle(name, preferences.languages.includes(code), async (enabled) => {
      const selected = writingOptions!.preferences.languages;
      const next = enabled ? [...selected, code] : selected.filter((lang) => lang !== code);
      if (!next.length) throw new Error("Choose at least one preferred language.");
      await writePreference({ languages: next });
      updateLabel();
    }, message));
  }
  choices.append(summary, list);
  const languagesSection = settingSection("Writing language", choices,
    optionToggle("Automatically detect other languages", preferences.detectLanguages,
      (value) => writePreference({ detectLanguages: value }), message));
  const keys = document.createElement("p");
  keys.textContent = `Open Gramilk · ${shortcut || "Unassigned"}`;
  const edit = panelButton("Edit open shortcut", "Edit in Edge", () => { void send({ type: "openShortcuts" }).catch(() => undefined); });
  edit.className = "wa-settings-link";
  const closeLabel = document.createElement("label");
  closeLabel.className = "wa-setting-row";
  const closeKeys = document.createElement("select");
  closeKeys.append(new Option("Esc", "Escape"), new Option("Shift + Esc", "Shift+Escape"));
  closeKeys.value = preferences.closeShortcut;
  closeKeys.onchange = async () => {
    const closeShortcut = closeKeys.value === "Shift+Escape" ? "Shift+Escape" : "Escape";
    try { await writePreference({ closeShortcut }); }
    catch { closeKeys.value = writingOptions!.preferences.closeShortcut; message.textContent = "Couldn’t save this shortcut."; }
  };
  closeLabel.append(text("Close Gramilk"), closeKeys);
  const shortcuts = settingSection("Keyboard shortcuts", keys, edit, closeLabel);
  const rows = [
    ["selectionTools", "Show tools on text selection"], ["quickReplies", "Show Quick Reply"],
    ["showGlossary", "Show my glossary"], ["dictionary", "Double-click for definitions and synonyms"],
  ] as const;
  const features = settingSection("Writing tools", ...rows.map(([key, label]) =>
    optionToggle(label, preferences[key], (value) => writePreference({ [key]: value }), message)));
  return [languagesSection, shortcuts, features];
}

function showSettings(current: EditorState): void {
  current.settingsOpen = true;
  const panel = openPanel(current, "Gramilk settings");
  panel.classList.add("wa-settings");
  const header = document.createElement("header");
  header.className = "wa-settings-head";
  const back = panelButton("Back to suggestions", "←", () => {
    renderPanel(current);
    current.panel?.querySelector<HTMLButtonElement>('[aria-label="Gramilk settings"]')?.focus();
  });
  const title = document.createElement("h2");
  title.textContent = "Settings";
  header.append(back, title, panelButton("Close settings", "×", () => closePanel(current, true)));

  const content = document.createElement("div");
  content.className = "wa-settings-content";
  const brand = document.createElement("div");
  brand.className = "wa-settings-brand";
  brand.append(brandMark("wa-review-logo"), text("Gramilk"));
  const row = document.createElement("label");
  row.className = "wa-setting-row";
  const description = document.createElement("span");
  const site = document.createElement("small");
  site.textContent = location.hostname;
  description.append(text("Check writing on this site"), site);
  const toggle = document.createElement("input");
  toggle.type = "checkbox";
  toggle.className = "wa-site-switch";
  toggle.setAttribute("role", "switch");
  toggle.checked = siteChecksEnabled === true;
  toggle.disabled = siteChecksEnabled === undefined;
  const message = document.createElement("p");
  message.className = "wa-settings-message";
  message.setAttribute("role", "status");
  toggle.onchange = async () => {
    const enabled = toggle.checked;
    toggle.disabled = true;
    try {
      await chrome.storage.local.set({ [sitePreferenceKey]: enabled });
      applySitePreference(enabled);
    } catch {
      toggle.checked = siteChecksEnabled === true;
      message.textContent = "Couldn’t save this preference.";
    } finally {
      toggle.disabled = false;
    }
  };
  row.append(description, toggle);
  const footer = document.createElement("footer");
  footer.className = "wa-settings-footer";
  const all = document.createElement("button");
  all.type = "button";
  all.className = "wa-accept";
  all.textContent = "All Settings";
  all.onclick = () => {
    void send({ type: "openSettings" }).then((result) => {
      if (result?.error) message.textContent = result.error;
      else if (current.panel === panel) closePanel(current);
    }).catch(() => { message.textContent = "Couldn’t open All Settings."; });
  };
  footer.append(all);
  const sections = document.createElement("div");
  sections.append(...writingSections(message));
  content.append(brand, statsSection(), settingSection("Quick settings", row), sections, message, footer);
  panel.append(header, content);
  document.body.append(panel);
  placePanel(current);
  back.focus({ preventScroll: true });
  void send({ type: "getCorrectionScore" }).then(updateScoreDisplay).catch(() => undefined);
  void loadWritingOptions().then(() => {
    if (current.panel !== panel) return;
    if (!sections.childElementCount) sections.replaceChildren(...writingSections(message));
    placePanel(current);
  }).catch(() => { message.textContent = "Couldn’t load writing preferences."; });
}

function renderPanel(current: EditorState): void {
  current.settingsOpen = false;
  const panel = openPanel(current, "Writing suggestions");
  const head = document.createElement("header");
  head.className = "wa-review-head";
  const brand = document.createElement("div");
  brand.className = "wa-review-brand";
  brand.append(brandMark("wa-review-logo"), text("Gramilk"));
  const tools = document.createElement("div");
  tools.append(
    panelButton("Gramilk settings", "⚙", () => showSettings(current)),
    panelButton("Close suggestions", "×", () => closePanel(current, true)),
  );
  head.append(brand, tools);
  panel.append(head);
  if (current.status) {
    const details = document.createElement("div");
    details.className = "wa-empty";
    const title = document.createElement("h2");
    title.textContent = current.error ? "Couldn’t check your writing" : current.status;
    details.append(title);
    if (current.error) {
      const explanation = document.createElement("p");
      explanation.textContent = current.status;
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "wa-accept";
      retry.style.marginTop = "12px";
      retry.textContent = "Try again";
      retry.onclick = () => check(current.editor, true);
      details.append(explanation, retry);
    }
    panel.append(details);
  } else if (!current.suggestions.length) { const empty = document.createElement("div"); empty.className = "wa-empty"; empty.innerHTML = '<div class="wa-empty-art">✓</div><h2>All caught up</h2><p>There are no more suggestions.</p>'; panel.append(empty); } else { current.selected = Math.min(current.selected, current.suggestions.length - 1); const item = current.suggestions[current.selected]; const body = document.createElement("div"); body.className = "wa-review-body"; const title = document.createElement("h2"); title.className = "wa-title"; title.append(text("Review suggestion"), Object.assign(document.createElement("span"), { className: "wa-count", textContent: String(current.selected + 1) })); const category = document.createElement("div"); category.className = "wa-category"; category.innerHTML = '<span class="wa-shield">✓</span>'; category.append(text(`${item.category} · ${item.reason}`)); const copy = document.createElement("div"); copy.className = "wa-copy"; const old = document.createElement("span"); old.className = "wa-original"; old.textContent = item.original || "(remove)"; const fresh = document.createElement("span"); fresh.className = "wa-replacement"; fresh.textContent = item.replacement || "(remove)"; copy.append(old, text(" "), fresh); const preview = correctionPreview(current, item); const actions = document.createElement("div"); actions.className = "wa-actions"; const accept = document.createElement("button"); accept.className = "wa-accept"; accept.textContent = "Accept"; accept.onclick = () => resolve(current, true); const dismiss = document.createElement("button"); dismiss.className = "wa-dismiss"; dismiss.textContent = "Dismiss"; dismiss.onclick = () => resolve(current, false); const more = document.createElement("button"); more.className = "wa-more"; more.textContent = "•••"; more.title = "Dismiss this suggestion"; more.onclick = () => resolve(current, false); const nav = document.createElement("div"); nav.className = "wa-nav"; const previous = document.createElement("button"); previous.textContent = "‹"; previous.disabled = current.selected === 0; previous.onclick = () => { current.selected--; renderPanel(current); }; const next = document.createElement("button"); next.textContent = "›"; next.disabled = current.selected === current.suggestions.length - 1; next.onclick = () => { current.selected++; renderPanel(current); }; nav.append(previous, next); actions.append(accept, dismiss, more, nav); body.append(title, category, copy, preview, actions); panel.append(body); } const foot = document.createElement("div"); foot.className = "wa-review-foot"; appendWritingTools(current, foot); panel.append(foot); document.body.append(panel); current.panel = panel; placePanel(current); }

function selectedText(editor: SupportedEditor): string {
  if (editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement) {
    return editor.value.slice(editor.selectionStart ?? 0, editor.selectionEnd ?? 0);
  }
  const selection = window.getSelection();
  if (!selection?.anchorNode || !selection.focusNode ||
      !editor.contains(selection.anchorNode) || !editor.contains(selection.focusNode)) return "";
  return selection.toString();
}

function toolButton(label: string, action: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "wa-settings-link";
  button.textContent = label;
  button.onclick = action;
  return button;
}

function appendWritingTools(current: EditorState, footer: HTMLElement): void {
  const prefs = writingOptions?.preferences;
  if (!prefs || siteChecksEnabled !== true) return;
  const selection = selectedText(current.editor).trim();
  const glossary = prefs.showGlossary && Object.hasOwn(prefs.glossary, selection.toLowerCase())
    ? prefs.glossary[selection.toLowerCase()] : "";
  if (glossary) footer.append(toolButton("Glossary", () => showWritingTool(current, "Glossary", selection, undefined, glossary)));
  if (prefs.selectionTools && selection && selection.length <= 3000) {
    footer.append(toolButton("Rewrite selection", () => showWritingTool(current, "Rewrite selection", selection, "rewrite")));
  }
  if (prefs.quickReplies) footer.append(toolButton("Quick Reply", () => showWritingTool(current, "Quick Reply", "", "reply")));
  if (footer.childElementCount) footer.classList.add("wa-tool-footer");
}

function showWritingTool(
  current: EditorState,
  title: string,
  source: string,
  tool?: "definition" | "rewrite" | "reply",
  localResult?: string,
): void {
  current.settingsOpen = true;
  const panel = openPanel(current, title);
  panel.classList.add("wa-settings");
  const header = document.createElement("header");
  header.className = "wa-settings-head";
  const heading = document.createElement("h2");
  heading.textContent = title;
  header.append(panelButton("Back to suggestions", "←", () => renderPanel(current)), heading,
    panelButton("Close writing tool", "×", () => closePanel(current, true)));
  const content = document.createElement("div");
  content.className = "wa-settings-content";
  const result = document.createElement("p");
  result.className = "wa-tool-result";
  result.setAttribute("role", "status");
  const input = document.createElement("textarea");
  input.rows = 4;
  input.maxLength = 3000;
  input.placeholder = "Paste the message or describe what you want to reply.";
  input.setAttribute("aria-label", "Reply context");
  const copy = toolButton("Copy", () => {
    void navigator.clipboard.writeText(result.textContent ?? "").then(() => {
      copy.textContent = "Copied";
    }).catch(() => { copy.textContent = "Select the text to copy"; });
  });
  copy.hidden = true;
  const action = toolButton(tool === "reply" ? "Draft reply" : "Rewrite", () => { void run(input.value || source); });
  action.className = "wa-accept";
  async function run(value: string): Promise<void> {
    result.textContent = "Working…";
    copy.hidden = true;
    action.disabled = true;
    try {
      const response = await send({ type: "writingTool", tool, text: value });
      if (!response.text) throw new Error(response.error || "The provider didn’t return a result.");
      result.textContent = response.text;
      copy.textContent = "Copy";
      copy.hidden = false;
    } catch (error) {
      result.textContent = error instanceof Error ? error.message : "Couldn’t complete this request.";
    } finally {
      action.disabled = false;
      if (current.panel === panel) placePanel(current);
    }
  }
  if (tool === "reply") content.append(input, action);
  if (tool === "rewrite") content.append(action);
  if (localResult) {
    const term = document.createElement("strong");
    term.textContent = source;
    content.append(term);
    result.textContent = localResult;
  }
  content.append(result, copy);
  panel.append(header, content);
  document.body.append(panel);
  placePanel(current);
  if (tool === "definition") void run(source);
  else if (tool === "reply") input.focus({ preventScroll: true });
}
function correctionPreview(current: EditorState, item: Suggestion): HTMLElement {
  const preview = document.createElement("p");
  preview.className = "wa-preview";
  preview.setAttribute("aria-label", "Corrected preview");
  const left = Math.max(0, item.start - 44);
  const right = Math.min(current.snapshot.length, item.end + 44);
  const replacement = document.createElement("strong");
  replacement.textContent = item.replacement;
  preview.append(
    text((left ? "…" : "") + current.snapshot.slice(left, item.start)),
    replacement,
    text(current.snapshot.slice(item.end, right) + (right < current.snapshot.length ? "…" : "")),
  );
  return preview;
}
function replace(editor: SupportedEditor, item: Suggestion): boolean { if (editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement) { editor.focus(); editor.setRangeText(item.replacement, item.start, item.end, "end"); editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: item.replacement })); return true; } const range = richText(editor).range(item.start, item.end); if (!range) return false; editor.focus(); range.deleteContents(); range.insertNode(document.createTextNode(item.replacement)); editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: item.replacement })); return true; }
function resolve(current: EditorState, accept: boolean): void {
  const item = current.suggestions[current.selected];
  if (!item || textOf(current.editor) !== current.snapshot) return invalidate();
  if (accept) {
    applying = true;
    try {
      if (!replace(current.editor, item)) return invalidate();
    } finally {
      applying = false;
    }
  }
  const delta = accept ? item.replacement.length - item.original.length : 0;
  if (accept) recordWords(item.beforeEditing ?? item.original, item.replacement);
  advance(current, current.selected, delta);
}

function advance(current: EditorState, index: number, delta: number): void {
  window.clearTimeout(current.timer);
  const [item] = current.suggestions.splice(index, 1);
  for (const other of current.suggestions) {
    if (other.start >= item.end) {
      other.start += delta;
      other.end += delta;
    }
  }
  current.snapshot = textOf(current.editor);
  current.selected = index < current.suggestions.length ? index : 0;
  updateUi(current);
}

function keepManualCorrection(current: EditorState, value: string): boolean {
  if (value === current.snapshot) return false;
  const index = current.suggestions.findIndex(({ start, end }) =>
    value.length >= start + current.snapshot.length - end &&
    value.startsWith(current.snapshot.slice(0, start)) &&
    value.endsWith(current.snapshot.slice(end)));
  if (index === -1) return false;
  const item = current.suggestions[index];
  const delta = value.length - current.snapshot.length;
  const edited = value.slice(item.start, item.end + delta);
  if (edited === item.replacement) {
    recordWords(item.beforeEditing ?? item.original, item.replacement);
    advance(current, index, delta);
    if (!current.panel?.isConnected) renderPanel(current);
    return true;
  }
  for (let i = index + 1; i < current.suggestions.length; i++) {
    current.suggestions[i].start += delta;
    current.suggestions[i].end += delta;
  }
  item.end += delta;
  item.beforeEditing ??= item.original;
  item.original = edited;
  current.snapshot = value;
  current.selected = index;
  updateUi(current);
  current.timer = window.setTimeout(() => check(current.editor, true), 1100);
  return true;
}
function check(editor: SupportedEditor, retry = false): void {
  if (siteChecksEnabled !== true || state?.editor !== editor || !editor.isConnected || !supported(editor)) return;
  const current = state;
  window.clearTimeout(current.timer);
  const snapshot = textOf(editor);
  if (current.snapshot === snapshot && !retry) return;
  current.snapshot = snapshot;
  current.error = false;
  current.suggestions = [];
  const request = ++current.request;
  if (!snapshot.trim() || snapshot.length > 6000) {
    current.status = snapshot.trim() ? "This draft is too long to check." : "Start typing to check your writing.";
    updateUi(current);
    return;
  }
  current.status = "Checking your writing…";
  updateUi(current);

  function isCurrent(): boolean {
    return state === current && editor.isConnected && request === current.request && textOf(editor) === snapshot;
  }
  function failed(message: string): void {
    if (!isCurrent()) return;
    current.error = true;
    current.status = message;
    updateUi(current);
  }
  const searchField = editor.matches('input[type="search"], [role="searchbox"]') || Boolean(editor.closest('[role="search"]'));
  const context = writingContext(snapshot, searchField);
  send({ type: "correct", text: snapshot, context }).then((result: (CorrectionResult & { error?: string }) | undefined) => {
    if (!isCurrent()) return;
    if (!result || result.error) {
      failed(result?.error || "The writing check returned no response.");
      return;
    }
    const suggestions = correctionSuggestions(snapshot, result, context);
    if (editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement) {
      current.suggestions = suggestions;
    } else {
      const projection = richText(editor);
      current.suggestions = suggestions.filter((item) =>
        !item.replacement.includes("\n") && projection.range(item.start, item.end));
    }
    current.status = undefined;
    updateUi(current);
    if (current.suggestions.length && !current.panel?.isConnected && !current.suppressAutoOpen) renderPanel(current);
  }).catch(() => failed("Reload this tab after updating the extension, then try again."));
}
function track(editor: SupportedEditor): EditorState {
  if (state?.editor !== editor) invalidate();
  if (!state) {
    state = { editor, snapshot: "", suggestions: [], selected: 0, request: 0, status: siteChecksEnabled === false ? pausedMessage : "Start typing to check your writing." };
    render(state);
  }
  return state;
}

function schedule(editor: SupportedEditor): void {
  const current = track(editor);
  if (siteChecksEnabled !== true) return;
  window.clearTimeout(current.timer);
  const snapshot = textOf(editor);
  if (snapshot === current.snapshot && snapshot) return;
  if (keepManualCorrection(current, snapshot)) return;
  current.snapshot = "";
  current.request++;
  current.suppressAutoOpen = false;
  current.suggestions = [];
  current.error = false;
  current.status = snapshot.trim() ? "Waiting to check your writing…" : "Start typing to check your writing.";
  updateUi(current);
  current.timer = window.setTimeout(() => check(editor, true), 1100);
}

function applySitePreference(enabled: boolean): void {
  if (siteChecksEnabled === enabled) return;
  siteChecksEnabled = enabled;
  const current = state;
  if (!current) return;
  const toggle = current.panel?.querySelector<HTMLInputElement>(".wa-site-switch");
  if (toggle) {
    toggle.checked = enabled;
    toggle.disabled = false;
  }
  window.clearTimeout(current.timer);
  current.request++;
  current.snapshot = "";
  current.suggestions = [];
  current.error = false;
  current.status = enabled ? "Start typing to check your writing." : pausedMessage;
  updateUi(current);
  if (enabled) schedule(current.editor);
}

void chrome.storage.local.get(sitePreferenceKey).then((stored) => {
  applySitePreference(stored[sitePreferenceKey] !== false);
}).catch(() => {
  if (state) {
    state.status = "Reload this tab to use Gramilk.";
    updateUi(state);
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && sitePreferenceKey in changes) {
    applySitePreference(changes[sitePreferenceKey].newValue !== false);
  }
});

document.addEventListener("pointerdown", (event) => {
  const current = state;
  if (current?.panel?.isConnected && !event.composedPath().includes(current.panel) &&
      (!current.badge || !event.composedPath().includes(current.badge))) {
    closePanel(current);
  }
}, true);
document.addEventListener("keydown", (event) => {
  const current = state;
  const shift = writingOptions?.preferences.closeShortcut === "Shift+Escape";
  if (event.key === "Escape" && event.shiftKey === shift && !event.ctrlKey && !event.altKey && !event.metaKey && current?.panel?.isConnected) {
    event.preventDefault();
    event.stopPropagation();
    closePanel(current, current.panel.contains(document.activeElement));
  }
}, true);
document.addEventListener("focusin", (event) => {
  const target = event.target as Element;
  if (state?.panel?.contains(target) || state?.badge?.contains(target)) return;
  if (supported(target)) {
    if (!applying) schedule(target);
  }
  else if (!state?.badge?.contains(target) && !state?.panel?.contains(target)) invalidate();
}, true);
document.addEventListener("input", (event) => {
  const target = event.target as Element;
  if (!applying && !state?.panel?.contains(target) && supported(target)) schedule(target);
}, true);
document.addEventListener("dblclick", (event) => {
  const current = state;
  const prefs = writingOptions?.preferences;
  if (!current || siteChecksEnabled !== true || !prefs || !current.editor.contains(event.target as Node)) return;
  const selection = selectedText(current.editor).trim();
  const term = selection.toLowerCase();
  if (prefs.showGlossary && Object.hasOwn(prefs.glossary, term)) {
    showWritingTool(current, "Glossary", selection, undefined, prefs.glossary[term]);
  } else if (prefs.dictionary && /^[\p{L}\p{M}'’-]{1,80}$/u.test(selection)) {
    showWritingTool(current, "Definition & synonyms", selection, "definition");
  }
}, true);
document.addEventListener("click", (event) => {
  const current = state;
  if (!current || !current.editor.contains(event.target as Node)) return;
  const hit = inlineHits.find(({ rect }) => event.clientX >= rect.left && event.clientX <= rect.right &&
    event.clientY >= rect.top && event.clientY <= rect.bottom + 2);
  if (!hit) return;
  current.selected = hit.index;
  renderPanel(current);
}, true);
function reposition(): void {
  if (!state) return;
  const rect = state.editor.getBoundingClientRect();
  if (!state.editor.isConnected || !rect.width || !rect.height) return invalidate();
  if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= innerWidth || rect.top >= innerHeight) {
    state.badge?.style.setProperty("visibility", "hidden");
    state.panel?.style.setProperty("visibility", "hidden");
    return;
  }
  state.badge?.style.removeProperty("visibility");
  state.panel?.style.removeProperty("visibility");
  refreshHighlights(state);
  placeAssistant(state);
}
window.addEventListener("scroll", reposition, true);
window.addEventListener("resize", reposition);
document.addEventListener("pointerup", (event) => {
  const current = state;
  window.requestAnimationFrame(() => {
    reposition();
    if (!current || state !== current || siteChecksEnabled !== true || current.settingsOpen ||
        !current.editor.contains(event.target as Node)) return;
    if (writingOptions?.preferences.selectionTools && selectedText(current.editor).trim()) renderPanel(current);
  });
});
chrome.runtime.onMessage.addListener((message: { type: string }) => {
  if (message.type !== "correctFocused" && message.type !== "toggleGramilk") return;
  if (message.type === "toggleGramilk" && state?.panel?.isConnected) {
    closePanel(state, true);
    return;
  }
  const editor = document.activeElement;
  if (supported(editor)) {
    const current = track(editor);
    if (message.type === "correctFocused") check(editor, Boolean(current.error));
    renderPanel(current);
  } else if (state) renderPanel(state);
});

async function loadWritingOptions(): Promise<void> {
  const response = await send({ type: "writingOptions" });
  if (!response.preferences) throw new Error(response.error || "Couldn’t load writing preferences.");
  writingOptions = response;
}
void loadWritingOptions().catch(() => undefined);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes["gramilk:writing-preferences"]) void loadWritingOptions().catch(() => undefined);
});
if (supported(document.activeElement)) schedule(document.activeElement);
