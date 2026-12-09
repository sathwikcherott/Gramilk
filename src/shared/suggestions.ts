import type { CorrectionResult, WritingContext } from "./types";

export interface Suggestion {
  id: string;
  start: number;
  end: number;
  original: string;
  replacement: string;
  category: "Correctness";
  reason: string;
  beforeEditing?: string;
}

const tokenPattern = /\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;
const MAX_TOKENS = 500;
function tokens(text: string): string[] { return text.match(tokenPattern) ?? []; }
function offsets(parts: string[]): number[] { let position = 0; return parts.map((part) => { const result = position; position += part.length; return result; }); }

/** Derives safe, non-overlapping replacements from an AI's complete corrected text. */
export function suggestionsFromCorrection(original: string, corrected: string): Suggestion[] {
  if (original === corrected) return [];
  const before = tokens(original); const after = tokens(corrected);
  if (before.length > MAX_TOKENS || after.length > MAX_TOKENS) return [{ id: "change-0", start: 0, end: original.length, original, replacement: corrected, category: "Correctness", reason: "Replace with the reviewed wording." }];
  const table = Array.from({ length: before.length + 1 }, () => new Uint16Array(after.length + 1));
  for (let i = before.length - 1; i >= 0; i--) for (let j = after.length - 1; j >= 0; j--) table[i][j] = before[i] === after[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const matches: Array<[number, number]> = [];
  for (let i = 0, j = 0; i < before.length && j < after.length;) { if (before[i] === after[j]) matches.push([i++, j++]); else if (table[i + 1][j] >= table[i][j + 1]) i++; else j++; }
  matches.push([before.length, after.length]);
  const beforeOffsets = offsets(before); const afterOffsets = offsets(after); const result: Suggestion[] = []; let lastBefore = 0; let lastAfter = 0;
  for (const [nextBefore, nextAfter] of matches) {
    if (lastBefore !== nextBefore || lastAfter !== nextAfter) {
      const start = beforeOffsets[lastBefore] ?? original.length; const end = beforeOffsets[nextBefore] ?? original.length;
      const replacementStart = afterOffsets[lastAfter] ?? corrected.length; const replacementEnd = afterOffsets[nextAfter] ?? corrected.length;
      const oldText = original.slice(start, end); const newText = corrected.slice(replacementStart, replacementEnd);
      if (oldText !== newText) result.push({ id: `change-${result.length}`, start, end, original: oldText, replacement: newText, category: "Correctness", reason: "Correct spelling, grammar, or punctuation." });
    }
    lastBefore = nextBefore + 1; lastAfter = nextAfter + 1;
  }
  return result;
}
export function correctionSuggestions(original: string, result: CorrectionResult, context: WritingContext = "prose"): Suggestion[] {
  const reason = result.summary.trim() || "Correct spelling, grammar, or punctuation.";
  const suggestions = suggestionsFromCorrection(original, result.correctedText);
  if (context === "prose") return suggestions.map((suggestion) => ({ ...suggestion, reason }));

  const terminalPunctuation = /[.!?…]+$/u;
  return suggestions.flatMap((suggestion) => {
    let replacement = suggestion.replacement;
    if (suggestion.end === original.trimEnd().length && !terminalPunctuation.test(original.trimEnd())) {
      replacement = replacement.replace(/[.!?…]+(?=\s*$)/u, "");
    }
    if (suggestion.original.toLowerCase() === replacement.toLowerCase()) return [];
    return [{ ...suggestion, replacement, reason: "Correct the wording in this phrase." }];
  });
}
