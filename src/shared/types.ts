export type Provider = "omniroute" | "openrouter" | "ollama" | "custom";

export interface Settings {
  provider: Provider;
  endpoint: string;
  model: string;
  apiKey: string;
  cloudConsent: boolean;
}

export interface CorrectionResult {
  correctedText: string;
  summary: string;
}

export type WritingContext = "query" | "fragment" | "prose";

export type Message =
  | { type: "correct"; text: string; context: WritingContext }
  | { type: "testConnection"; settings: Settings }
  | { type: "openSettings" }
  | { type: "writingOptions" }
  | { type: "updateWritingOptions"; patch: Partial<import("./writing-preferences").WritingPreferences> }
  | { type: "getCorrectionScore" }
  | { type: "getDeviceSyncStatus" }
  | { type: "setDeviceSync"; enabled: boolean }
  | { type: "syncDevicesNow" }
  | { type: "recordCorrection"; words: number }
  | { type: "openShortcuts" }
  | { type: "writingTool"; tool: "definition" | "rewrite" | "reply"; text: string };
