export const languageOptions = {
  "en-US": "English (US)", "en-GB": "English (UK)", "en-IN": "English (India)",
  ml: "Malayalam", hi: "Hindi", kn: "Kannada", ta: "Tamil", te: "Telugu",
  bn: "Bengali", mr: "Marathi", gu: "Gujarati", pa: "Punjabi", ur: "Urdu",
  es: "Spanish", fr: "French", de: "German", it: "Italian", pt: "Portuguese",
  ar: "Arabic", ja: "Japanese", ko: "Korean", zh: "Chinese", id: "Indonesian", ru: "Russian",
} as const;

export type Language = keyof typeof languageOptions;
export interface WritingPreferences {
  languages: Language[];
  detectLanguages: boolean;
  selectionTools: boolean;
  quickReplies: boolean;
  showGlossary: boolean;
  dictionary: boolean;
  closeShortcut: "Escape" | "Shift+Escape";
  glossary: Record<string, string>;
}

export const writingPreferencesKey = "gramilk:writing-preferences";
export const defaults: WritingPreferences = {
  languages: ["en-US"], detectLanguages: true, selectionTools: true,
  quickReplies: true, showGlossary: true, dictionary: false, closeShortcut: "Escape", glossary: {},
};

export function normalizePreferences(patch: Partial<WritingPreferences>): WritingPreferences {
  const languages = Array.isArray(patch.languages)
    ? [...new Set(patch.languages.filter((code) => Object.hasOwn(languageOptions, code)))]
    : defaults.languages;
  const prefs = { ...defaults, languages: languages.length ? languages : defaults.languages };
  for (const field of ["detectLanguages", "selectionTools", "quickReplies", "showGlossary", "dictionary"] as const) {
    if (typeof patch[field] === "boolean") prefs[field] = patch[field];
  }
  if (patch.closeShortcut === "Shift+Escape") prefs.closeShortcut = patch.closeShortcut;
  if (patch.glossary && typeof patch.glossary === "object") {
    prefs.glossary = Object.fromEntries(Object.entries(patch.glossary).slice(0, 100)
      .filter(([term, meaning]) => term.trim() && term.length <= 80 && typeof meaning === "string" && meaning.trim() && meaning.length <= 600)
      .map(([term, meaning]) => [term.trim().toLowerCase(), meaning.trim()]));
  }
  return prefs;
}
