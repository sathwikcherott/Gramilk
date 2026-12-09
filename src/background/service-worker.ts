import { parseCorrectionResponse } from "../shared/correction";
import { endpointPermission, getSettings, isCloudProvider, parseEndpoint } from "../shared/settings";
import type { CorrectionResult, Message, Settings, WritingContext } from "../shared/types";
import { languageOptions, normalizePreferences, writingPreferencesKey, type WritingPreferences } from "../shared/writing-preferences";
import { emptyScore, localDay, scoreKey, type CorrectionScore } from "../shared/correction-score";
import { ensureSyncAlarm, flushDeviceSync, recordPreferenceChanges, setDeviceSync, syncAlarm, syncStatus, visibleScore } from "./device-sync";

const prompt = [
  'Proofread the entire supplied text as one piece. Return only JSON with string fields "correctedText" and "summary".',
  "Read whole sentences and adjacent paragraphs before deciding a change. Use normal sentence case in prose. Never turn a sentence or a line into title case.",
  "Correct only clear spelling, grammar, punctuation, or sentence-case errors. Preserve the author's meaning, register, names, URLs, code, and exact line breaks.",
  "Treat keyword lists, search queries, subjects, and unfinished phrases as intentional fragments. Keep their casing and refrain from adding terminal punctuation or filling in missing words.",
  'If there is no clear error, return the text unchanged. For example, "amazon echo dot gen 1" is a valid keyword phrase and stays as typed.',
].join("\n");

const guidance: Record<WritingContext, string> = {
  query: "The field is a search query. Preserve its casing, punctuation style and keyword order. Fix only unmistakable typos.",
  fragment: "The field appears to be a short fragment. Preserve the existing casing and punctuation style. Fix only clear errors.",
  prose: "The field appears to contain prose. Proofread in sentence and paragraph context, applying sentence case where needed.",
};

async function validateSettings(settings: Settings): Promise<string> {
  if (!settings.model.trim()) throw new Error("Choose a model first.");
  const url = parseEndpoint(settings.endpoint);
  if ((settings.provider === "openrouter" || url.hostname === "openrouter.ai") && !settings.model.trim().endsWith(":free")) {
    throw new Error("OpenRouter is limited to a model ID ending in :free.");
  }
  if (isCloudProvider(settings) && !settings.cloudConsent) {
    throw new Error("Enable cloud consent in Settings before sending text to a cloud provider.");
  }
  if (!(await chrome.permissions.contains(endpointPermission(url)))) {
    throw new Error("Grant Edge permission for this server in Gramilk Settings, then try again.");
  }
  return url.href.replace(/\/+$/, "");
}

async function getPreferences(): Promise<WritingPreferences> {
  const stored = await chrome.storage.local.get(writingPreferencesKey);
  return normalizePreferences(stored[writingPreferencesKey] ?? {});
}

function languagePrompt(prefs: WritingPreferences): string {
  const languages = prefs.languages.map((lang) => languageOptions[lang]).join(", ");
  const detection = prefs.detectLanguages
    ? "Detect the language of each passage, including other languages and mixed-language text."
    : "Use the preferred languages only. Leave passages in other languages unchanged.";
  return `Preferred writing languages: ${languages}. ${detection} Preserve each passage's language and script. Never translate or transliterate unless explicitly asked.`;
}

async function complete(text: string, system: string): Promise<string> {
  const settings = await getSettings();
  const endpoint = await validateSettings(settings);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (settings.apiKey.trim()) headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
  const response = await fetch(`${endpoint}/chat/completions`, {
    method: "POST", headers, redirect: "error",
    body: JSON.stringify({
      model: settings.model.trim(),
      temperature: 0,
      messages: [{ role: "system", content: system }, { role: "user", content: text }],
    }),
  });
  if (!response.ok) throw new Error(`Provider returned ${response.status}.`);
  const data = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error("Provider returned no text response.");
  return content;
}

async function requestCorrection(text: string, context: WritingContext): Promise<CorrectionResult> {
  const prefs = await getPreferences();
  const response = await complete(text, `${prompt}\n${guidance[context] ?? guidance.prose}\n${languagePrompt(prefs)}`);
  return parseCorrectionResponse(response, text);
}

const toolPrompts = {
  definition: "Provide a brief definition and up to four synonyms for this word in its language. If uncertain, say so. Return only plain text.",
  rewrite: "Rewrite the selected text for clarity and concision. Preserve its meaning, language, and tone. Return only the replacement text.",
  reply: "Draft one concise, friendly reply using only the provided context. Do not invent commitments, facts, or names. Return only the reply text.",
};

async function writingTool(tool: keyof typeof toolPrompts, text: string): Promise<{ text: string }> {
  const maxLength = tool === "definition" ? 80 : 3000;
  if (!text.trim() || text.length > maxLength) throw new Error("Select or enter a shorter passage.");
  const prefs = await getPreferences();
  if ((tool === "definition" && !prefs.dictionary) || (tool === "rewrite" && !prefs.selectionTools) ||
      (tool === "reply" && !prefs.quickReplies)) throw new Error("This writing tool is disabled.");
  const result = await complete(text, `${toolPrompts[tool]}\n${languagePrompt(prefs)}`);
  if (!result.trim() || result.length > 6000) throw new Error("The provider returned an invalid response.");
  return { text: result.trim() };
}

let storageQueue = Promise.resolve();
function serialize<T>(task: () => Promise<T>): Promise<T> {
  const next = storageQueue.then(task);
  storageQueue = next.then(() => undefined, () => undefined);
  return next;
}

async function getScore(): Promise<CorrectionScore> {
  const stored = await chrome.storage.local.get(scoreKey);
  return stored[scoreKey] ?? emptyScore;
}

function recordCorrection(words: number): Promise<CorrectionScore> {
  return serialize(async () => {
    const score = await getScore();
    if (!Number.isInteger(words) || words <= 0 || words > 6000) return score;
    const day = localDay();
    const next = { total: score.total + words, days: { ...score.days, [day]: (score.days[day] ?? 0) + words } };
    await chrome.storage.local.set({ [scoreKey]: next });
    return visibleScore(next);
  });
}

async function testConnection(settings: Settings): Promise<string> {
  const endpoint = await validateSettings(settings);
  const headers: Record<string, string> = {};
  if (settings.apiKey.trim()) headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
  const response = await fetch(`${endpoint}/models`, { headers, redirect: "error" });
  if (!response.ok) throw new Error(`Provider returned ${response.status}.`);
  const data = await response.json() as { data?: Array<{ id?: string }> };
  const models = data.data?.map((item) => item.id).filter(Boolean) ?? [];
  return models.length ? `Connected. ${models.length} model(s) found: ${models.slice(0, 5).join(", ")}` : "Connected, but the server listed no models.";
}

chrome.runtime.onMessage.addListener((message: Message, _sender, sendResponse) => {
  if (message.type === "correct") requestCorrection(message.text, message.context).then(sendResponse).catch((error: Error) => sendResponse({ error: error.message }));
  if (message.type === "testConnection") testConnection(message.settings).then((message) => sendResponse({ message })).catch((error: Error) => sendResponse({ error: error.message }));
  if (message.type === "openSettings") {
    chrome.runtime.openOptionsPage().then(() => sendResponse({})).catch(() => {
      sendResponse({ error: "Couldn’t open All Settings." });
    });
  }
  const respond = (promise: Promise<unknown>) =>
    void promise.then(sendResponse).catch((error: Error) => sendResponse({ error: error.message }));
  if (message.type === "writingOptions") respond(Promise.all([getPreferences(), chrome.commands.getAll()]).then(([preferences, commands]) => ({
    preferences, languages: languageOptions, shortcut: commands.find(({ name }) => name === "open-gramilk")?.shortcut || "",
  })));
  if (message.type === "updateWritingOptions") {
    respond(serialize(async () => {
      const before = await getPreferences();
      const after = normalizePreferences({ ...before, ...message.patch });
      await recordPreferenceChanges(before, after);
      return { preferences: await getPreferences() };
    }));
  }
  if (message.type === "getCorrectionScore") respond(serialize(async () => visibleScore(await getScore())));
  if (message.type === "getDeviceSyncStatus") respond(serialize(syncStatus));
  if (message.type === "setDeviceSync") respond(serialize(() => setDeviceSync(message.enabled === true)));
  if (message.type === "syncDevicesNow") respond(serialize(flushDeviceSync));
  if (message.type === "recordCorrection") respond(recordCorrection(message.words));
  if (message.type === "openShortcuts") respond(chrome.tabs.create({ url: "edge://extensions/shortcuts" }).then(() => ({})));
  if (message.type === "writingTool") respond(writingTool(message.tool, message.text));
  return true;
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === syncAlarm) void serialize(flushDeviceSync).catch(() => undefined);
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && Object.keys(changes).some((key) => key.startsWith("gramilk:v1:"))) {
    void serialize(flushDeviceSync).catch(() => undefined);
  }
});
void ensureSyncAlarm().catch(() => undefined);

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "open-gramilk" && tab?.id !== undefined) {
    void chrome.tabs.sendMessage(tab.id, { type: "toggleGramilk" }).catch(() => undefined);
  }
});
