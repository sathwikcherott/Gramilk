import type { WritingContext } from "./types";

export function writingContext(text: string, searchField: boolean): WritingContext {
  if (searchField) return "query";
  const trimmed = text.trim();
  const words = trimmed.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length > 8 || /[.!?…]["'”’)]?$/.test(trimmed) || /\n\s*\n/.test(trimmed)) return "prose";
  // Short entries without sentence cues are often search terms, headings, or rough notes.
  const sentenceCue = /\b(?:i|you|he|she|it|we|they|who|what|where|when|why|how|is|are|was|were|am|have|has|had|do|does|did|can|could|will|would|should)\b/i;
  return sentenceCue.test(trimmed) ? "prose" : "fragment";
}
