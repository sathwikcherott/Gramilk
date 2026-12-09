import type { Settings } from "./types";

export const DEFAULT_SETTINGS: Settings = {
  provider: "omniroute",
  endpoint: "http://localhost:20128/v1",
  model: "",
  apiKey: "",
  cloudConsent: false
};

export async function getSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get("settings");
  return { ...DEFAULT_SETTINGS, ...(stored.settings as Partial<Settings> | undefined) };
}

export async function saveSettings(settings: Settings): Promise<void> {
  await chrome.storage.local.set({ settings });
}

export function parseEndpoint(endpoint: string): URL {
  try {
    const url = new URL(endpoint);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash) {
      return url;
    }
  } catch {
    // Give the same actionable message for malformed and unsupported URLs.
  }
  throw new Error("Enter an HTTP or HTTPS API base URL without credentials, a query, or a fragment.");
}

export function endpointPermission(url: URL): chrome.permissions.Permissions {
  return { origins: [`${url.protocol}//${url.hostname}/*`] };
}

export function hasBuiltInEndpointPermission(url: URL): boolean {
  return (url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1")) ||
    (url.protocol === "https:" && url.hostname === "openrouter.ai");
}

export function isCloudProvider(settings: Settings): boolean {
  if (settings.provider === "openrouter") return true;
  try {
    const host = parseEndpoint(settings.endpoint).hostname;
    return host !== "localhost" && host !== "127.0.0.1" && host !== "[::1]";
  } catch {
    return true;
  }
}
