import { emptyScore, scoreKey, type CorrectionScore } from "../shared/correction-score";
import { normalizePreferences, writingPreferencesKey, type WritingPreferences } from "../shared/writing-preferences";

export const syncStatusKey = "gramilk:device-sync-status";
const syncConfigKey = "gramilk:device-sync-config";
const prefsPrefix = "gramilk:v1:pref:";
const glossaryPrefix = "gramilk:v1:term:";
const scorePrefix = "gramilk:v1:score:";
export const syncAlarm = "gramilk:sync";
const recentDays = 120;

type SharedOptions = Omit<WritingPreferences, "glossary">;
interface SyncConfig {
  enabled: boolean;
  id: string;
  seedPending?: boolean;
  pendingOptions?: Partial<SharedOptions>;
  pendingTerms?: Record<string, string | null>;
}
export interface DeviceSyncStatus { enabled: boolean; savedAt?: number; error?: string }

function sharedOptions(prefs: WritingPreferences): SharedOptions {
  // Use an explicit allowlist. Provider configuration and site permissions never enter sync storage.
  const { languages, detectLanguages, selectionTools, quickReplies, showGlossary, dictionary, closeShortcut } = prefs;
  return { languages, detectLanguages, selectionTools, quickReplies, showGlossary, dictionary, closeShortcut };
}

async function config(): Promise<SyncConfig | undefined> {
  return (await chrome.storage.local.get(syncConfigKey))[syncConfigKey];
}

function decodeTerm(key: string): string | undefined {
  if (!key.startsWith(glossaryPrefix)) return undefined;
  try { return decodeURIComponent(key.slice(glossaryPrefix.length)); } catch { return undefined; }
}

export function combineScores(scores: CorrectionScore[]): CorrectionScore {
  const sum: CorrectionScore = { total: 0, days: {} };
  for (const score of scores) {
    if (!score || !Number.isSafeInteger(score.total) || score.total < 0) continue;
    sum.total += score.total;
    for (const [day, words] of Object.entries(score.days ?? {})) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isSafeInteger(words) && words > 0) {
        sum.days[day] = (sum.days[day] ?? 0) + words;
      }
    }
  }
  return sum;
}

export async function visibleScore(local: CorrectionScore): Promise<CorrectionScore> {
  try {
    const device = await config();
    if (!device?.enabled) return local;
    const entries = await chrome.storage.sync.get(null);
    const others = Object.entries(entries).filter(([key]) => key.startsWith(scorePrefix) && key !== scorePrefix + device.id);
    return combineScores([local, ...others.map(([, score]) => score as CorrectionScore)]);
  } catch {
    return local;
  }
}

export async function syncStatus(): Promise<DeviceSyncStatus> {
  const local = await chrome.storage.local.get([syncConfigKey, syncStatusKey]);
  return { ...local[syncStatusKey], enabled: local[syncConfigKey]?.enabled === true };
}

export async function ensureSyncAlarm(): Promise<void> {
  if ((await config())?.enabled && !await chrome.alarms.get(syncAlarm)) {
    await chrome.alarms.create(syncAlarm, { periodInMinutes: 1 });
  }
}

export async function setDeviceSync(enabled: boolean): Promise<DeviceSyncStatus> {
  const previous = await config();
  const device = { ...(previous ?? { id: crypto.randomUUID() }), enabled, seedPending: enabled };
  await chrome.storage.local.set({ [syncConfigKey]: device, [syncStatusKey]: { enabled } });
  if (!enabled) {
    await chrome.alarms.clear(syncAlarm);
    return { enabled };
  }
  await ensureSyncAlarm();
  return flushDeviceSync();
}

export async function recordPreferenceChanges(
  before: WritingPreferences,
  after: WritingPreferences,
): Promise<void> {
  const device = await config();
  if (device?.enabled) {
    const pendingOptions = { ...device.pendingOptions };
    const sharedBefore = sharedOptions(before);
    const sharedAfter = sharedOptions(after);
    for (const name of Object.keys(sharedAfter) as (keyof SharedOptions)[]) {
      if (JSON.stringify(sharedBefore[name]) !== JSON.stringify(sharedAfter[name])) {
        Object.assign(pendingOptions, { [name]: sharedAfter[name] });
      }
    }
    const pendingTerms = new Map(Object.entries(device.pendingTerms ?? {}));
    for (const term of new Set([...Object.keys(before.glossary), ...Object.keys(after.glossary)])) {
      const prior = Object.hasOwn(before.glossary, term) ? before.glossary[term] : null;
      const next = Object.hasOwn(after.glossary, term) ? after.glossary[term] : null;
      if (prior !== next) pendingTerms.set(term, next);
    }
    await chrome.storage.local.set({
      [writingPreferencesKey]: after,
      [syncConfigKey]: { ...device, pendingOptions, pendingTerms: Object.fromEntries(pendingTerms) },
    });
    await flushDeviceSync();
  } else {
    await chrome.storage.local.set({ [writingPreferencesKey]: after });
  }
}

export async function flushDeviceSync(): Promise<DeviceSyncStatus> {
  const device = await config();
  if (!device?.enabled) return { enabled: false };
  try {
    const local = await chrome.storage.local.get([writingPreferencesKey, scoreKey]);
    const preferences = normalizePreferences(local[writingPreferencesKey] ?? {});
    const remote = await chrome.storage.sync.get(null);
    const score = (local[scoreKey] ?? emptyScore) as CorrectionScore;
    const updates: Record<string, unknown> = {};
    const deletions: string[] = [];

    const options = sharedOptions(preferences);
    for (const field of Object.keys(options) as (keyof SharedOptions)[]) {
      const key = prefsPrefix + field;
      if (Object.hasOwn(device.pendingOptions ?? {}, field)) updates[key] = device.pendingOptions![field];
      else if (device.seedPending && local[writingPreferencesKey] && !Object.hasOwn(remote, key)) updates[key] = options[field];
    }
    if (device.seedPending) {
      for (const [term, definition] of Object.entries(preferences.glossary)) {
        const key = glossaryPrefix + encodeURIComponent(term);
        if (!Object.hasOwn(remote, key)) updates[key] = definition;
      }
    }
    for (const [term, definition] of Object.entries(device.pendingTerms ?? {})) {
      const key = glossaryPrefix + encodeURIComponent(term);
      if (definition === null) {
        deletions.push(key);
        delete updates[key];
      } else {
        updates[key] = definition;
      }
    }
    const scoreEntry = scorePrefix + device.id;
    if (score.total && remote[scoreEntry]?.total !== score.total) {
      const recent = Object.entries(score.days).sort(([a], [b]) => b.localeCompare(a)).slice(0, recentDays);
      updates[scoreEntry] = { total: score.total, days: Object.fromEntries(recent) };
    }
    if (deletions.length) await chrome.storage.sync.remove(deletions);
    if (Object.keys(updates).length) await chrome.storage.sync.set(updates);

    const refreshed = await chrome.storage.sync.get(null);
    const glossary = Object.fromEntries(Object.entries(refreshed).flatMap(([key, definition]) => {
      const term = decodeTerm(key);
      return term !== undefined && typeof definition === "string" ? [[term, definition]] : [];
    }));
    for (const field of Object.keys(options)) {
      const key = prefsPrefix + field;
      if (Object.hasOwn(refreshed, key)) Object.assign(options, { [field]: refreshed[key] });
    }
    const merged = normalizePreferences({ ...options, glossary });
    const status = { enabled: true, savedAt: Date.now() };
    await chrome.storage.local.set({
      [syncConfigKey]: { enabled: true, id: device.id },
      [syncStatusKey]: status,
      ...(JSON.stringify(merged) !== JSON.stringify(preferences) ? { [writingPreferencesKey]: merged } : {}),
    });
    return status;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const status = { enabled: true, error: /quota/i.test(detail)
      ? "Browser sync is full. Your changes are still saved on this device."
      : "Browser sync couldn’t save right now. Changes on this device are safe." };
    await chrome.storage.local.set({ [syncStatusKey]: status });
    return status;
  }
}
